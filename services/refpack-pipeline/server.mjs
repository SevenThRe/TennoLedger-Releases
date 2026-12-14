/**
 * TennoLedger Reference Pack Pipeline (`services/refpack-pipeline`).
 *
 * Node 24 built-in `node:http` + `node:sqlite` (WAL mode), zero external dependencies.
 * Ingests PublicExport / browse.wf / WFM catalog snapshots, computes minimal diffs,
 * builds signed hot-reload delta manifests (Ed25519 minisign-ready), and serves deltas.
 */
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import {
  SlidingWindowRateLimiter,
  buildDeltaManifest,
  computeCatalogDiff,
  extractClientIp,
  generateEd25519Keypair,
  isAuthorizedBearer,
  normalizeChannel,
  normalizeVersion,
  parsePositiveInt,
  sanitizeCatalogRecords,
  sha256Hex,
  signManifestPayload,
  verifyManifestSignature,
} from './model.mjs';

const MAX_BODY_BYTES = 10 * 1024 * 1024;

function defaultLogger(entry) {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

function openRefpackDb(dbPath) {
  if (dbPath && dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath || ':memory:');
  if (dbPath && dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS releases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL,
      version TEXT NOT NULL,
      from_version TEXT,
      source TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      delta_json TEXT NOT NULL,
      manifest_json TEXT NOT NULL,
      signature_json TEXT NOT NULL,
      published_at TEXT NOT NULL,
      UNIQUE(channel, version)
    );
    CREATE INDEX IF NOT EXISTS idx_releases_channel_id ON releases(channel, id DESC);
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

export function createRefpackServer(options = {}) {
  const adminToken = String(options.adminToken ?? process.env.REFPACK_ADMIN_TOKEN ?? '').trim();
  const dbPath = String(options.dbPath ?? process.env.REFPACK_DB_PATH ?? '').trim();
  const providedPrivateKey =
    options.signingPrivateKeyPem || process.env.REFPACK_SIGNING_PRIVATE_KEY_PEM;
  const keypair = providedPrivateKey
    ? {
        privateKeyPem: providedPrivateKey,
        publicKeyPem:
          options.signingPublicKeyPem ||
          process.env.REFPACK_SIGNING_PUBLIC_KEY_PEM ||
          createPublicKey(createPrivateKey(providedPrivateKey))
            .export({ type: 'spki', format: 'pem' })
            .toString(),
      }
    : generateEd25519Keypair();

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
    120,
  );
  const corsOrigin = String(options.corsOrigin ?? process.env.CORS_ORIGIN ?? '*').trim() || '*';
  const nowFn = options.now ?? Date.now;
  const logger = options.logger === undefined ? defaultLogger : options.logger;

  const db = openRefpackDb(dbPath);
  const limiter = new SlidingWindowRateLimiter(rateLimitPerMin, 60_000);

  const latestByChannelStmt = db.prepare(
    'SELECT channel, version, from_version AS fromVersion, source, snapshot_json AS snapshotJson, delta_json AS deltaJson, manifest_json AS manifestJson, signature_json AS signatureJson, published_at AS publishedAt FROM releases WHERE channel = ? ORDER BY id DESC LIMIT 1',
  );
  const byVersionStmt = db.prepare(
    'SELECT channel, version, from_version AS fromVersion, source, snapshot_json AS snapshotJson, delta_json AS deltaJson, manifest_json AS manifestJson, signature_json AS signatureJson, published_at AS publishedAt FROM releases WHERE channel = ? AND version = ?',
  );
  const insertReleaseStmt = db.prepare(
    'INSERT INTO releases (channel, version, from_version, source, snapshot_json, delta_json, manifest_json, signature_json, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const listReleasesStmt = db.prepare(
    'SELECT channel, version, from_version AS fromVersion, source, manifest_json AS manifestJson, published_at AS publishedAt FROM releases WHERE channel = ? ORDER BY id DESC LIMIT ?',
  );

  const respond = (req, res, startedAt, status, body, extraHeaders = {}) => {
    if (!res.writableEnded) {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        ...extraHeaders,
      });
      res.end(body === null ? '' : JSON.stringify(body));
    }
    if (typeof logger === 'function') {
      logger({
        ts: new Date(nowFn()).toISOString(),
        level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
        service: 'refpack-pipeline',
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
          service: 'refpack-pipeline',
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

      if (req.method === 'POST' && url.pathname === '/api/v1/ingest/snapshot') {
        if (!isAuthorizedBearer(req.headers.authorization, adminToken)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const body = await readJsonBody(req);
        const channel = normalizeChannel(body.channel ?? 'stable');
        const version = normalizeVersion(body.version);
        const source = String(body.source ?? 'merged').trim().toLowerCase();
        const records = body.records;
        if (!records || typeof records !== 'object' || Array.isArray(records)) {
          respond(req, res, startedAt, 400, { ok: false, error: 'records must be an object map' });
          return;
        }
        const cleanRecords = sanitizeCatalogRecords(records);
        const publishedAt = new Date(nowFn()).toISOString();
        let manifest;
        let signature;
        db.exec('BEGIN IMMEDIATE');
        try {
          if (byVersionStmt.get(channel, version)) {
            db.exec('ROLLBACK');
            respond(req, res, startedAt, 409, {
              ok: false,
              error: `Version ${version} already exists on channel ${channel}`,
            });
            return;
          }

          const prev = latestByChannelStmt.get(channel);
          const prevRecords = prev ? sanitizeCatalogRecords(JSON.parse(prev.snapshotJson)) : {};
          const diff = computeCatalogDiff(prevRecords, cleanRecords);
          const deltaJson = JSON.stringify(diff.patch);
          const deltaPath = `/api/v1/delta?channel=${encodeURIComponent(channel)}&from=${encodeURIComponent(prev?.version ?? '')}&to=${encodeURIComponent(version)}`;

          manifest = buildDeltaManifest({
            channel,
            version,
            fromVersion: prev?.version ?? null,
            source,
            snapshotSha256: sha256Hex(cleanRecords),
            deltaSha256: diff.patchSha256,
            deltaByteSize: Buffer.byteLength(deltaJson, 'utf8'),
            counts: diff.counts,
            publishedAt,
            deltaPath,
          });
          signature = signManifestPayload(manifest, keypair.privateKeyPem);

          insertReleaseStmt.run(
            channel,
            version,
            prev?.version ?? null,
            manifest.source,
            JSON.stringify(cleanRecords),
            deltaJson,
            JSON.stringify(manifest),
            JSON.stringify(signature),
            publishedAt,
          );
          db.exec('COMMIT');
        } catch (err) {
          try {
            db.exec('ROLLBACK');
          } catch {
            // ignore rollback errors
          }
          if (String(err?.message ?? '').includes('UNIQUE constraint failed')) {
            respond(req, res, startedAt, 409, {
              ok: false,
              error: `Version ${version} already exists on channel ${channel}`,
            });
            return;
          }
          throw err;
        }

        respond(req, res, startedAt, 201, {
          ok: true,
          manifest,
          signature,
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/manifest/latest') {
        const channel = normalizeChannel(url.searchParams.get('channel') ?? 'stable');
        const row = latestByChannelStmt.get(channel);
        if (!row) {
          respond(req, res, startedAt, 404, { ok: false, error: 'No release found for channel' });
          return;
        }
        respond(req, res, startedAt, 200, {
          ok: true,
          manifest: JSON.parse(row.manifestJson),
          signature: JSON.parse(row.signatureJson),
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/delta') {
        const channel = normalizeChannel(url.searchParams.get('channel') ?? 'stable');
        const fromVersion = url.searchParams.get('from') || '';
        const toVersion = url.searchParams.get('to') || '';
        const target = toVersion
          ? byVersionStmt.get(channel, normalizeVersion(toVersion))
          : latestByChannelStmt.get(channel);
        if (!target) {
          respond(req, res, startedAt, 404, { ok: false, error: 'Target version not found' });
          return;
        }

        let patch;
        let patchSha256;
        if (!fromVersion || target.fromVersion === fromVersion) {
          patch = JSON.parse(target.deltaJson);
          patchSha256 = sha256Hex(patch);
        } else {
          const base = byVersionStmt.get(channel, normalizeVersion(fromVersion));
          if (!base) {
            respond(req, res, startedAt, 404, { ok: false, error: 'Base version not found' });
            return;
          }
          const recomputed = computeCatalogDiff(
            JSON.parse(base.snapshotJson),
            JSON.parse(target.snapshotJson),
          );
          patch = recomputed.patch;
          patchSha256 = recomputed.patchSha256;
        }

        respond(req, res, startedAt, 200, {
          ok: true,
          channel,
          fromVersion: fromVersion || target.fromVersion,
          toVersion: target.version,
          deltaSha256: patchSha256,
          patch,
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/manifest/verify') {
        const body = await readJsonBody(req);
        const result = verifyManifestSignature(
          body.manifest,
          body.signature,
          keypair.publicKeyPem,
        );
        respond(req, res, startedAt, result.valid ? 200 : 400, {
          ok: result.valid,
          ...result,
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/releases') {
        const channel = normalizeChannel(url.searchParams.get('channel') ?? 'stable');
        const limit = parsePositiveInt(url.searchParams.get('limit'), 20, { min: 1, max: 100 });
        const rows = listReleasesStmt.all(channel, limit);
        respond(req, res, startedAt, 200, {
          ok: true,
          channel,
          releases: rows.map(r => JSON.parse(r.manifestJson)),
        });
        return;
      }

      respond(req, res, startedAt, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      const known = ['Invalid channel', 'Invalid version', 'Invalid JSON', 'Payload too large'];
      const status =
        err?.statusCode === 413
          ? 413
          : err?.statusCode === 400 || known.includes(err?.message)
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
  const host = process.env.HOST ?? '127.0.0.1';
  const port = parsePositiveInt(process.env.PORT, 8792, { min: 1, max: 65535 });
  const server = createRefpackServer({
    dbPath: resolve(process.env.REFPACK_DB_PATH ?? './data/refpack.sqlite'),
  });
  const shutdown = signal => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'refpack-pipeline', event: 'shutdown', signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  server.listen(port, host, () => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'refpack-pipeline', event: 'listening', host, port });
  });
}
