/**
 * TennoLedger Statistics Share Service (`services/stats-share`).
 *
 * Uses Node 24 built-in `node:sqlite` (`DatabaseSync` in WAL mode) for O(1) atomic
 * grant mutations instead of rewriting whole JSON files, with per-IP sliding-window
 * rate limiting, structured JSON logging, and graceful shutdown.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  BadRequestError,
  SlidingWindowRateLimiter,
  authorized,
  digest,
  extractClientIp,
  filterSnapshot,
  newToken,
  parsePositiveInt,
  validateCreation,
} from './model.mjs';

const directory = dirname(fileURLToPath(import.meta.url));
const MAX_SHARES = 1000;
const MAX_BODY_BYTES = 20 * 1024 * 1024;

function defaultLogger(entry) {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

function openGrantStore(storagePath, nowFn) {
  let legacyGrants = [];
  let dbTarget = ':memory:';

  if (storagePath) {
    mkdirSync(dirname(storagePath), { recursive: true });
    if (existsSync(storagePath)) {
      // Detect legacy JSON share database and migrate atomically to SQLite.
      const head = readFileSync(storagePath).subarray(0, 16);
      const isSqlite = head.subarray(0, 15).toString('ascii') === 'SQLite format 3';
      if (!isSqlite) {
        const raw = readFileSync(storagePath, 'utf8');
        let stored;
        try {
          stored = JSON.parse(raw);
        } catch {
          throw Error('Invalid grant database');
        }
        if (
          !stored ||
          stored.schemaVersion !== 1 ||
          !Array.isArray(stored.grants) ||
          stored.grants.length > MAX_SHARES
        ) {
          throw Error('Invalid grant database');
        }
        legacyGrants = stored.grants.map(g => {
          if (
            !/^[a-f0-9-]{36}$/.test(g.id) ||
            !/^[a-f0-9]{64}$/.test(g.tokenHash) ||
            !Number.isFinite(Date.parse(g.updatedAt)) ||
            typeof g.revoked !== 'boolean'
          ) {
            throw Error('Invalid grant database');
          }
          const validated = validateCreation(
            {
              ...g,
              expiresAt: new Date(nowFn() + 86400000).toISOString(),
              snapshot: g.revoked ? { generalDataPoints: [] } : g.snapshot,
            },
            nowFn(),
          );
          if (!Number.isFinite(Date.parse(g.expiresAt))) {
            throw Error('Invalid grant database');
          }
          return {
            ...validated,
            expiresAt: g.expiresAt,
            id: g.id,
            tokenHash: g.tokenHash,
            updatedAt: g.updatedAt,
            revoked: g.revoked,
            snapshot: g.revoked ? null : validated.snapshot,
          };
        });
        renameSync(storagePath, `${storagePath}.legacy.bak`);
      }
    }
    dbTarget = storagePath;
  }

  const db = new DatabaseSync(dbTarget);
  if (dbTarget !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS grants (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      client_tag TEXT NOT NULL,
      title TEXT NOT NULL,
      fields_json TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      snapshot_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_grants_token_hash ON grants(token_hash);
  `);

  const insertStmt = db.prepare(`
    INSERT INTO grants (id, token_hash, client_tag, title, fields_json, expires_at, updated_at, revoked, snapshot_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  if (legacyGrants.length > 0) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const g of legacyGrants) {
        insertStmt.run(
          g.id,
          g.tokenHash,
          g.clientTag,
          g.title,
          JSON.stringify(g.fields),
          g.expiresAt,
          g.updatedAt,
          g.revoked ? 1 : 0,
          g.snapshot ? JSON.stringify(g.snapshot) : null,
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const activeCountStmt = db.prepare(
    'SELECT COUNT(*) AS count FROM grants WHERE revoked = 0 AND expires_at > ?',
  );
  const listStmt = db.prepare(
    'SELECT id, client_tag, title, fields_json, expires_at, updated_at, revoked FROM grants ORDER BY rowid ASC',
  );
  const byTokenHashStmt = db.prepare(
    'SELECT id, client_tag, title, fields_json, expires_at, updated_at, revoked, snapshot_json FROM grants WHERE token_hash = ?',
  );
  const byIdStmt = db.prepare(
    'SELECT id, client_tag, title, fields_json, expires_at, updated_at, revoked FROM grants WHERE id = ?',
  );
  const revokeStmt = db.prepare(
    'UPDATE grants SET revoked = 1, snapshot_json = NULL, updated_at = ? WHERE id = ?',
  );
  const updateSnapshotStmt = db.prepare(
    'UPDATE grants SET snapshot_json = ?, updated_at = ? WHERE id = ?',
  );

  const toMetadata = row => ({
    id: row.id,
    clientTag: row.client_tag,
    title: row.title,
    fields: JSON.parse(row.fields_json),
    expiresAt: row.expires_at,
    updatedAt: row.updated_at,
    revoked: row.revoked === 1,
  });

  return {
    db,
    listMetadata() {
      return listStmt.all().map(toMetadata);
    },
    findByTokenHash(tokenHash) {
      const row = byTokenHashStmt.get(tokenHash);
      if (!row) return null;
      return {
        ...toMetadata(row),
        snapshot: row.snapshot_json ? JSON.parse(row.snapshot_json) : null,
      };
    },
    createGrant({ id, tokenHash, clientTag, title, fields, expiresAt, updatedAt, snapshot }) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const current = Number(activeCountStmt.get(new Date(nowFn()).toISOString())?.count ?? 0);
        if (current >= MAX_SHARES) {
          throw new BadRequestError('Share limit reached');
        }
        insertStmt.run(
          id,
          tokenHash,
          clientTag,
          title,
          JSON.stringify(fields),
          expiresAt,
          updatedAt,
          0,
          JSON.stringify(snapshot),
        );
        db.exec('COMMIT');
        return {
          id,
          clientTag,
          title,
          fields,
          expiresAt,
          updatedAt,
          revoked: false,
        };
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore rollback errors if not in transaction
        }
        throw err;
      }
    },
    revokeGrant(id, updatedAt) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = byIdStmt.get(id);
        if (!existing) throw new BadRequestError('Unknown share');
        revokeStmt.run(updatedAt, id);
        db.exec('COMMIT');
        return toMetadata({ ...existing, revoked: 1, updated_at: updatedAt });
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    },
    updateGrantSnapshot(id, rawSnapshot, nowMs) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = byIdStmt.get(id);
        if (!existing || existing.revoked === 1 || Date.parse(existing.expires_at) <= nowMs) {
          throw new BadRequestError('Share unavailable');
        }
        const selectedFields = JSON.parse(existing.fields_json);
        const filtered = filterSnapshot(rawSnapshot, selectedFields);
        const updatedAt = new Date(nowMs).toISOString();
        updateSnapshotStmt.run(JSON.stringify(filtered), updatedAt, id);
        db.exec('COMMIT');
        return toMetadata({ ...existing, updated_at: updatedAt });
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    },
    close() {
      try {
        db.close();
      } catch {
        // already closed
      }
    },
  };
}

export async function createShareServer({
  adminToken,
  storagePath,
  publicBaseUrl = '',
  now = Date.now,
  trustProxy = String(process.env.TRUST_PROXY ?? 'false').toLowerCase() === 'true',
  trustedProxyHops = parsePositiveInt(process.env.TRUSTED_PROXY_HOPS, 1, { min: 1, max: 16 }),
  statsRateLimitPerMin = parsePositiveInt(process.env.STATS_RATE_LIMIT_PER_MIN, 120),
  adminRateLimitPerMin = parsePositiveInt(process.env.ADMIN_RATE_LIMIT_PER_MIN, 60),
  rateLimitWindowMs = 60_000,
  maxBodyBytes = MAX_BODY_BYTES,
  logger = defaultLogger,
} = {}) {
  if (
    typeof adminToken !== 'string' ||
    adminToken.length < 32 ||
    adminToken.length > 512 ||
    !/^[\x21-\x7e]+$/.test(adminToken)
  ) {
    throw Error('Set a random admin token of at least 32 characters');
  }

  let normalizedPublicBaseUrl = '';
  if (publicBaseUrl) {
    const parsed = new URL(publicBaseUrl);
    if (
      (parsed.protocol !== 'https:' &&
        !(parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname))) ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      parsed.pathname !== '/'
    ) {
      throw Error('Invalid public URL');
    }
    normalizedPublicBaseUrl = parsed.origin;
  }

  const store = openGrantStore(storagePath, now);
  const statsLimiter = new SlidingWindowRateLimiter(statsRateLimitPerMin, rateLimitWindowMs);
  const adminLimiter = new SlidingWindowRateLimiter(adminRateLimitPerMin, rateLimitWindowMs);

  const securityHeaders = {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy':
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  };

  const logRequest = (req, status, startedAt, extra = {}) => {
    if (typeof logger !== 'function') return;
    logger({
      ts: new Date(now()).toISOString(),
      level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
      service: 'stats-share',
      method: req.method,
      path: req.url,
      status,
      durationMs: Math.max(0, now() - startedAt),
      ip: extractClientIp(
        {
          xForwardedFor: req.headers['x-forwarded-for'],
          remoteAddress: req.socket?.remoteAddress,
        },
        { trustProxy, trustedProxyHops },
      ),
      ...extra,
    });
  };

  const send = (req, res, startedAt, status, value, { type = 'application/json; charset=utf-8', extraHeaders = {} } = {}) => {
    if (!res.writableEnded) {
      res.writeHead(status, {
        'Content-Type': type,
        ...securityHeaders,
        ...extraHeaders,
      });
      res.end(typeof value === 'string' ? value : JSON.stringify(value));
    }
    logRequest(req, status, startedAt);
  };

  const readBody = async req => {
    let length = 0;
    const chunks = [];
    for await (const chunk of req) {
      length += chunk.length;
      if (length > maxBodyBytes) {
        const err = new Error('Body too large');
        err.statusCode = 413;
        throw err;
      }
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      throw new BadRequestError('Invalid JSON');
    }
  };

  const server = http.createServer(async (req, res) => {
    const startedAt = now();
    const clientIp = extractClientIp(
      {
        xForwardedFor: req.headers['x-forwarded-for'],
        remoteAddress: req.socket?.remoteAddress,
      },
      { trustProxy, trustedProxyHops },
    );

    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.search) {
        return send(req, res, startedAt, 400, { error: 'Query parameters are unsupported' });
      }

      if (
        req.method === 'GET' &&
        ['/', '/s', '/stats.js', '/stats-model.mjs', '/stats.css'].includes(url.pathname)
      ) {
        const fileName =
          url.pathname === '/stats-model.mjs'
            ? 'stats-model.mjs'
            : url.pathname.endsWith('.js')
              ? 'stats.js'
              : url.pathname.endsWith('.css')
                ? 'stats.css'
                : 'stats.html';
        const contentType = /\.m?js$/.test(fileName)
          ? 'text/javascript; charset=utf-8'
          : fileName.endsWith('.css')
            ? 'text/css; charset=utf-8'
            : 'text/html; charset=utf-8';
        const content = await readFile(resolve(directory, 'public', fileName), 'utf8');
        return send(req, res, startedAt, 200, content, { type: contentType });
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        return send(req, res, startedAt, 200, {
          status: 'ok',
          service: 'stats-share',
          storage: storagePath ? 'sqlite-wal' : 'sqlite-memory',
        });
      }

      if (url.pathname === '/api/stats' && req.method === 'GET') {
        const rate = statsLimiter.allow(clientIp, now());
        if (!rate.allowed) {
          return send(
            req,
            res,
            startedAt,
            429,
            { error: 'Rate limit exceeded' },
            { extraHeaders: { 'Retry-After': String(rate.retryAfterSec) } },
          );
        }

        const token = req.headers.authorization?.startsWith('Bearer ')
          ? req.headers.authorization.slice(7)
          : '';
        const grant = token ? store.findByTokenHash(digest(token)) : null;
        if (!grant || grant.revoked || Date.parse(grant.expiresAt) <= now() || !grant.snapshot) {
          return send(req, res, startedAt, 404, { error: 'Link expired or revoked' });
        }
        return send(req, res, startedAt, 200, {
          title: grant.title,
          updatedAt: grant.updatedAt,
          expiresAt: grant.expiresAt,
          ...grant.snapshot,
        });
      }

      if (!url.pathname.startsWith('/api/admin/')) {
        return send(req, res, startedAt, 404, { error: 'Not found' });
      }

      const adminRate = adminLimiter.allow(clientIp, now());
      if (!adminRate.allowed) {
        return send(
          req,
          res,
          startedAt,
          429,
          { error: 'Rate limit exceeded' },
          { extraHeaders: { 'Retry-After': String(adminRate.retryAfterSec) } },
        );
      }

      if (!authorized(req.headers.authorization, adminToken)) {
        return send(req, res, startedAt, 401, { error: 'Unauthorized' });
      }

      if (url.pathname === '/api/admin/shares' && req.method === 'GET') {
        return send(req, res, startedAt, 200, { shares: store.listMetadata() });
      }

      if (url.pathname === '/api/admin/shares' && req.method === 'POST') {
        const payload = validateCreation(await readBody(req), now());
        const token = newToken();
        const created = store.createGrant({
          ...payload,
          id: randomUUID(),
          tokenHash: digest(token),
          updatedAt: new Date(now()).toISOString(),
        });
        const link = normalizedPublicBaseUrl
          ? `${normalizedPublicBaseUrl.replace(/\/$/, '')}/s#${token}`
          : `/s#${token}`;
        return send(req, res, startedAt, 201, {
          ...created,
          readToken: token,
          link,
        });
      }

      const match = url.pathname.match(/^\/api\/admin\/shares\/([a-z0-9-]{36})$/);
      if (!match) {
        return send(req, res, startedAt, 404, { error: 'Not found' });
      }
      const id = match[1];

      if (req.method === 'DELETE') {
        const revoked = store.revokeGrant(id, new Date(now()).toISOString());
        return send(req, res, startedAt, 200, revoked);
      }

      if (req.method === 'PUT') {
        const payload = await readBody(req);
        const updated = store.updateGrantSnapshot(id, payload?.snapshot, now());
        return send(req, res, startedAt, 200, updated);
      }

      return send(req, res, startedAt, 405, { error: 'Method not allowed' });
    } catch (err) {
      const status =
        err?.statusCode === 413
          ? 413
          : err?.statusCode === 400 || err instanceof BadRequestError
            ? 400
            : 500;
      const message = status < 500 ? err.message : 'Internal server error';
      return send(req, res, startedAt, status, { error: message });
    }
  });

  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.maxHeadersCount = 30;
  server.on('close', () => store.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.includes('--generate-key')) {
    process.stdout.write(`${newToken()}\n`);
  } else {
    const host = process.env.HOST ?? '127.0.0.1';
    const port = parsePositiveInt(process.env.PORT, 4389, { min: 1, max: 65535 });
    const storagePath = resolve(process.env.MYFRAME_SHARE_STORAGE ?? './data/shares.sqlite');
    const server = await createShareServer({
      adminToken: process.env.MYFRAME_SHARE_ADMIN_TOKEN,
      storagePath,
      publicBaseUrl: process.env.MYFRAME_SHARE_PUBLIC_URL ?? '',
    });

    const shutdown = signal => {
      defaultLogger({
        ts: new Date().toISOString(),
        level: 'info',
        service: 'stats-share',
        event: 'shutdown',
        signal,
      });
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(1), 5000).unref();
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

    server.listen(port, host, () => {
      defaultLogger({
        ts: new Date().toISOString(),
        level: 'info',
        service: 'stats-share',
        event: 'listening',
        host,
        port,
        storagePath,
      });
    });
  }
}
