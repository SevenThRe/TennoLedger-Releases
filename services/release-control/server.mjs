/**
 * TennoLedger Release Control Plane (`services/release-control`).
 *
 * Node 24 built-in `node:http` + `node:sqlite` (WAL mode), zero external dependencies.
 * Provides staged `canary`/`beta`/`stable` percentage rollouts, automatic crash-rate
 * kill-switch halting, Ed25519-signed remote feature flags & endpoint overrides, and
 * privacy-scrubbed crash report ingestion.
 */
import { createPrivateKey, createPublicKey, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import {
  BadRequestError,
  SlidingWindowRateLimiter,
  compareSemver,
  computeRolloutBucket,
  evaluateKillSwitch,
  extractClientIp,
  generateControlKeypair,
  isAuthorizedBearer,
  normalizeChannel,
  parsePositiveInt,
  sanitizeCrashReport,
  signControlPayload,
  validateReleaseSubmission,
  validateRemoteConfig,
} from './model.mjs';

const MAX_BODY_BYTES = 512 * 1024;

function defaultLogger(entry) {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

function openControlDb(dbPath) {
  if (dbPath && dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath || ':memory:');
  if (dbPath && dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS releases (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      version TEXT NOT NULL,
      rollout_percent INTEGER NOT NULL,
      download_url TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      signature TEXT NOT NULL,
      notes TEXT NOT NULL,
      min_sessions INTEGER NOT NULL,
      max_crash_rate REAL NOT NULL,
      halted INTEGER NOT NULL DEFAULT 0,
      halt_reason TEXT NOT NULL DEFAULT '',
      sessions INTEGER NOT NULL DEFAULT 0,
      crashes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(channel, version)
    );

    CREATE TABLE IF NOT EXISTS remote_config (
      channel TEXT PRIMARY KEY,
      feature_flags_json TEXT NOT NULL,
      endpoint_overrides_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS crash_reports (
      id TEXT PRIMARY KEY,
      channel TEXT NOT NULL,
      version TEXT NOT NULL,
      platform TEXT NOT NULL,
      error_code TEXT NOT NULL,
      fingerprint TEXT NOT NULL,
      message TEXT NOT NULL,
      stack_trace TEXT NOT NULL,
      received_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_crash_reports_cv ON crash_reports(channel, version);
  `);
  return db;
}

async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const err = new Error('Payload too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    const err = new Error('Invalid JSON');
    err.statusCode = 400;
    throw err;
  }
}

export function createReleaseControlServer(options = {}) {
  const adminToken = String(options.adminToken ?? process.env.RELEASE_ADMIN_TOKEN ?? '').trim();
  const telemetryToken = String(
    options.telemetryToken ?? process.env.RELEASE_TELEMETRY_TOKEN ?? '',
  ).trim();
  const isTelemetryAuthorized = header =>
    isAuthorizedBearer(header, telemetryToken) || isAuthorizedBearer(header, adminToken);
  const dbPath = String(options.dbPath ?? process.env.RELEASE_CONTROL_DB_PATH ?? '').trim();
  const providedPrivateKey =
    options.signingPrivateKeyPem || process.env.CONTROL_SIGNING_PRIVATE_KEY_PEM;
  const keypair = providedPrivateKey
    ? {
        privateKeyPem: providedPrivateKey,
        publicKeyPem:
          options.signingPublicKeyPem ||
          process.env.CONTROL_SIGNING_PUBLIC_KEY_PEM ||
          createPublicKey(createPrivateKey(providedPrivateKey))
            .export({ type: 'spki', format: 'pem' })
            .toString(),
      }
    : generateControlKeypair();

  const trustProxy =
    options.trustProxy !== undefined
      ? Boolean(options.trustProxy)
      : String(process.env.TRUST_PROXY ?? 'false').toLowerCase() === 'true';
  const trustedProxyHops = parsePositiveInt(
    options.trustedProxyHops ?? process.env.TRUSTED_PROXY_HOPS,
    1,
    { min: 1, max: 16 },
  );
  const rateLimitPerMin = parsePositiveInt(
    options.rateLimitPerMin ?? process.env.RATE_LIMIT_PER_MIN,
    180,
  );
  const corsOrigin = String(options.corsOrigin ?? process.env.CORS_ORIGIN ?? '*').trim() || '*';
  const nowFn = options.now ?? Date.now;
  const logger = options.logger === undefined ? defaultLogger : options.logger;

  const db = openControlDb(dbPath);
  const limiter = new SlidingWindowRateLimiter(rateLimitPerMin, 60_000);

  const upsertReleaseStmt = db.prepare(`
    INSERT INTO releases (
      id, channel, version, rollout_percent, download_url, sha256, signature, notes,
      min_sessions, max_crash_rate, halted, halt_reason, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(channel, version) DO UPDATE SET
      rollout_percent=excluded.rollout_percent,
      download_url=excluded.download_url,
      sha256=excluded.sha256,
      signature=excluded.signature,
      notes=excluded.notes,
      min_sessions=excluded.min_sessions,
      max_crash_rate=excluded.max_crash_rate,
      halted=excluded.halted,
      halt_reason=excluded.halt_reason,
      updated_at=excluded.updated_at
  `);
  const getReleaseByCvStmt = db.prepare(
    'SELECT * FROM releases WHERE channel = ? AND version = ?',
  );
  const getReleaseByIdStmt = db.prepare('SELECT * FROM releases WHERE id = ?');
  const listChannelReleasesStmt = db.prepare(
    'SELECT * FROM releases WHERE channel = ? ORDER BY created_at DESC',
  );
  const setHaltStmt = db.prepare(
    'UPDATE releases SET halted = ?, halt_reason = ?, updated_at = ? WHERE id = ?',
  );
  const bumpSessionsStmt = db.prepare(
    'UPDATE releases SET sessions = sessions + ?, updated_at = ? WHERE channel = ? AND version = ?',
  );
  const bumpCrashesStmt = db.prepare(
    'UPDATE releases SET crashes = crashes + 1, updated_at = ? WHERE channel = ? AND version = ?',
  );
  const upsertConfigStmt = db.prepare(`
    INSERT INTO remote_config (channel, feature_flags_json, endpoint_overrides_json, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(channel) DO UPDATE SET
      feature_flags_json=excluded.feature_flags_json,
      endpoint_overrides_json=excluded.endpoint_overrides_json,
      updated_at=excluded.updated_at
  `);
  const getConfigStmt = db.prepare('SELECT * FROM remote_config WHERE channel = ?');
  const insertCrashStmt = db.prepare(`
    INSERT INTO crash_reports (id, channel, version, platform, error_code, fingerprint, message, stack_trace, received_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const listCrashesStmt = db.prepare(
    'SELECT id, channel, version, platform, error_code AS errorCode, fingerprint, message, stack_trace AS stackTrace, received_at AS receivedAt FROM crash_reports ORDER BY received_at DESC LIMIT ?',
  );

  const formatRelease = row => {
    const ks = evaluateKillSwitch({
      sessions: row.sessions,
      crashes: row.crashes,
      minSessions: row.min_sessions,
      maxCrashRate: row.max_crash_rate,
    });
    return {
      id: row.id,
      channel: row.channel,
      version: row.version,
      rolloutPercent: Number(row.rollout_percent),
      downloadUrl: row.download_url,
      sha256: row.sha256,
      signature: row.signature,
      notes: row.notes,
      halted: row.halted === 1,
      haltReason: row.halt_reason,
      killSwitch: ks,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  };

  const getSignedConfig = channel => {
    const row = getConfigStmt.get(channel);
    const payload = row
      ? {
          channel,
          featureFlags: JSON.parse(row.feature_flags_json),
          endpointOverrides: JSON.parse(row.endpoint_overrides_json),
          updatedAt: row.updated_at,
        }
      : {
          channel,
          featureFlags: {},
          endpointOverrides: {},
          updatedAt: new Date(nowFn()).toISOString(),
        };
    return {
      config: payload,
      signature: signControlPayload(payload, keypair.privateKeyPem),
    };
  };

  const respond = (req, res, startedAt, status, body, extraHeaders = {}) => {
    if (!res.writableEnded) {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        ...extraHeaders,
      });
      res.end(body === null ? '' : JSON.stringify(body));
    }
    if (typeof logger === 'function') {
      logger({
        ts: new Date(nowFn()).toISOString(),
        level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
        service: 'release-control',
        method: req.method,
        path: req.url,
        status,
        durationMs: Math.max(0, nowFn() - startedAt),
      });
    }
  };

  const server = http.createServer(async (req, res) => {
    const startedAt = nowFn();
    try {
      if (req.method === 'OPTIONS') {
        respond(req, res, startedAt, 204, null);
        return;
      }

      const url = new URL(req.url || '/', 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/health') {
        respond(req, res, startedAt, 200, {
          ok: true,
          service: 'release-control',
          storage: dbPath && dbPath !== ':memory:' ? 'sqlite-wal' : 'sqlite-memory',
          signingReady: Boolean(keypair.privateKeyPem),
        });
        return;
      }

      const ip = extractClientIp(
        {
          xForwardedFor: req.headers['x-forwarded-for'],
          remoteAddress: req.socket?.remoteAddress,
        },
        { trustProxy, trustedProxyHops },
      );
      const rate = limiter.allow(ip, nowFn());
      if (!rate.allowed) {
        respond(
          req,
          res,
          startedAt,
          429,
          { ok: false, error: 'Rate limit exceeded' },
          { 'Retry-After': String(rate.retryAfterSec) },
        );
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/admin/releases') {
        if (!isAuthorizedBearer(req.headers.authorization, adminToken)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const body = await readJsonBody(req);
        const rel = validateReleaseSubmission(body);
        const nowIso = new Date(nowFn()).toISOString();
        const explicitHalted = Object.hasOwn(body, 'halted') && typeof body.halted === 'boolean';
        let existing;
        let saved;
        db.exec('BEGIN IMMEDIATE');
        try {
          existing = getReleaseByCvStmt.get(rel.channel, rel.version);
          const id = existing ? existing.id : randomUUID();
          let halted = explicitHalted
            ? rel.halted
            : Boolean(existing && existing.halted === 1);
          let haltReason = explicitHalted
            ? rel.haltReason
            : existing && existing.halted === 1
              ? String(existing.halt_reason ?? '')
              : '';
          if (!halted && !explicitHalted && existing) {
            const ks = evaluateKillSwitch({
              sessions: existing.sessions,
              crashes: existing.crashes,
              minSessions: rel.minSessions,
              maxCrashRate: rel.maxCrashRate,
            });
            if (ks.triggered) {
              halted = true;
              haltReason = `auto_crash_rate_exceeded (${(ks.crashRate * 100).toFixed(2)}% > ${(ks.maxCrashRate * 100).toFixed(2)}%)`;
            }
          }

          upsertReleaseStmt.run(
            id,
            rel.channel,
            rel.version,
            rel.rolloutPercent,
            rel.downloadUrl,
            rel.sha256,
            rel.signature,
            rel.notes,
            rel.minSessions,
            rel.maxCrashRate,
            halted ? 1 : 0,
            haltReason,
            existing ? existing.created_at : nowIso,
            nowIso,
          );
          saved = formatRelease(getReleaseByIdStmt.get(id));
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        respond(req, res, startedAt, existing ? 200 : 201, { ok: true, release: saved });
        return;
      }

      const haltMatch = url.pathname.match(/^\/api\/v1\/admin\/releases\/([a-f0-9-]{36})\/halt$/);
      if (req.method === 'POST' && haltMatch) {
        if (!isAuthorizedBearer(req.headers.authorization, adminToken)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const existing = getReleaseByIdStmt.get(haltMatch[1]);
        if (!existing) {
          respond(req, res, startedAt, 404, { ok: false, error: 'Release not found' });
          return;
        }
        const body = await readJsonBody(req);
        const halted = body?.halted !== false;
        const reason = halted ? String(body?.reason ?? 'manual_kill_switch').slice(0, 160) : '';
        setHaltStmt.run(halted ? 1 : 0, reason, new Date(nowFn()).toISOString(), existing.id);
        respond(req, res, startedAt, 200, {
          ok: true,
          release: formatRelease(getReleaseByIdStmt.get(existing.id)),
        });
        return;
      }

      if (req.method === 'PUT' && url.pathname === '/api/v1/admin/config') {
        if (!isAuthorizedBearer(req.headers.authorization, adminToken)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const cfg = validateRemoteConfig(await readJsonBody(req));
        const nowIso = new Date(nowFn()).toISOString();
        upsertConfigStmt.run(
          cfg.channel,
          JSON.stringify(cfg.featureFlags),
          JSON.stringify(cfg.endpointOverrides),
          nowIso,
        );
        respond(req, res, startedAt, 200, { ok: true, ...getSignedConfig(cfg.channel) });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/config') {
        const channel = normalizeChannel(url.searchParams.get('channel') ?? 'stable');
        respond(req, res, startedAt, 200, { ok: true, ...getSignedConfig(channel) });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/check-update') {
        const channel = normalizeChannel(url.searchParams.get('channel') ?? 'stable');
        const currentVersion = String(url.searchParams.get('currentVersion') ?? '0.0.0').trim();
        const deviceId = String(url.searchParams.get('deviceId') ?? 'anonymous').trim().slice(0, 96);

        const candidates = listChannelReleasesStmt
          .all(channel)
          .sort(
            (a, b) =>
              compareSemver(b.version, a.version) ||
              String(b.created_at).localeCompare(String(a.created_at)),
          );
        let selected = null;
        let blockedByKillSwitch = false;
        let bucket = null;

        for (const row of candidates) {
          if (compareSemver(row.version, currentVersion) <= 0) continue;
          if (row.halted === 1) {
            blockedByKillSwitch = true;
            continue;
          }
          const b = computeRolloutBucket(deviceId, row.version);
          if (b < Number(row.rollout_percent)) {
            selected = formatRelease(row);
            bucket = b;
            break;
          }
        }

        const signedConfig = getSignedConfig(channel);
        const manifest = selected
          ? {
              channel: selected.channel,
              version: selected.version,
              downloadUrl: selected.downloadUrl,
              sha256: selected.sha256,
              signature: selected.signature,
              notes: selected.notes,
            }
          : null;
        const manifestEnvelope = manifest
          ? {
              manifest,
              controlSignature: signControlPayload(manifest, keypair.privateKeyPem),
            }
          : null;

        respond(req, res, startedAt, 200, {
          ok: true,
          channel,
          updateAvailable: Boolean(selected),
          blockedByKillSwitch: !selected && blockedByKillSwitch,
          rolloutBucket: bucket,
          update: manifestEnvelope,
          remoteConfig: signedConfig,
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/telemetry/session') {
        if (!isTelemetryAuthorized(req.headers.authorization)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const body = await readJsonBody(req);
        const channel = normalizeChannel(body?.channel ?? 'stable');
        const version = String(body?.version ?? '').trim();
        const count = parsePositiveInt(body?.count, 1, { min: 1, max: 10_000 });
        const info = bumpSessionsStmt.run(count, new Date(nowFn()).toISOString(), channel, version);
        if (info.changes === 0) {
          respond(req, res, startedAt, 404, { ok: false, error: 'Release not found' });
          return;
        }
        respond(req, res, startedAt, 200, {
          ok: true,
          release: formatRelease(getReleaseByCvStmt.get(channel, version)),
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/crash-reports') {
        if (!isTelemetryAuthorized(req.headers.authorization)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const clean = sanitizeCrashReport(await readJsonBody(req));
        const reportId = randomUUID();
        const receivedAt = new Date(nowFn()).toISOString();
        let autoHalted = false;

        db.exec('BEGIN IMMEDIATE');
        try {
          insertCrashStmt.run(
            reportId,
            clean.channel,
            clean.version,
            clean.platform,
            clean.errorCode,
            clean.fingerprint,
            clean.message,
            clean.stackTrace,
            receivedAt,
          );
          bumpCrashesStmt.run(receivedAt, clean.channel, clean.version);
          const rel = getReleaseByCvStmt.get(clean.channel, clean.version);
          if (rel && rel.halted === 0) {
            const ks = evaluateKillSwitch({
              sessions: rel.sessions,
              crashes: rel.crashes,
              minSessions: rel.min_sessions,
              maxCrashRate: rel.max_crash_rate,
            });
            if (ks.triggered) {
              setHaltStmt.run(
                1,
                `auto_crash_rate_exceeded (${(ks.crashRate * 100).toFixed(2)}% > ${(ks.maxCrashRate * 100).toFixed(2)}%)`,
                receivedAt,
                rel.id,
              );
              autoHalted = true;
            }
          }
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }

        respond(req, res, startedAt, 201, {
          ok: true,
          reportId,
          fingerprint: clean.fingerprint,
          autoHalted,
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/admin/crash-reports') {
        if (!isAuthorizedBearer(req.headers.authorization, adminToken)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const limit = parsePositiveInt(url.searchParams.get('limit'), 30, { min: 1, max: 200 });
        respond(req, res, startedAt, 200, {
          ok: true,
          reports: listCrashesStmt.all(limit),
        });
        return;
      }

      respond(req, res, startedAt, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      const status =
        err?.statusCode === 413
          ? 413
          : err?.statusCode === 400 || err instanceof BadRequestError
            ? 400
            : 500;
      respond(req, res, startedAt, status, {
        ok: false,
        error: status < 500 ? err.message : 'Internal server error',
      });
    }
  });

  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.on('close', () => {
    try {
      db.close();
    } catch {
      // already closed
    }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const cliAdminToken = String(process.env.RELEASE_ADMIN_TOKEN ?? '').trim();
  if (cliAdminToken.length < 32) {
    process.stderr.write(
      '[release-control] RELEASE_ADMIN_TOKEN must be at least 32 characters in CLI mode.\n',
    );
    process.exit(1);
  }
  const cliSigningPem = String(process.env.CONTROL_SIGNING_PRIVATE_KEY_PEM ?? '').trim();
  if (!cliSigningPem) {
    process.stderr.write(
      '[release-control] CONTROL_SIGNING_PRIVATE_KEY_PEM is required in CLI mode.\n',
    );
    process.exit(1);
  }
  const host = process.env.HOST ?? '127.0.0.1';
  const port = parsePositiveInt(process.env.PORT, 8797, { min: 1, max: 65535 });
  const server = createReleaseControlServer({
    dbPath: resolve(process.env.RELEASE_CONTROL_DB_PATH ?? './data/release-control.sqlite'),
  });
  const shutdown = signal => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'release-control', event: 'shutdown', signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  server.listen(port, host, () => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'release-control', event: 'listening', host, port });
  });
}
