/**
 * TennoLedger Zero-Knowledge E2EE Cloud Sync Service (`services/cloud-sync`).
 *
 * Node 24 built-in `node:http` + `node:sqlite` (WAL mode), zero external dependencies.
 * Stores strictly opaque XChaCha20-Poly1305 ciphertext blobs with vector-clock + LWW
 * conflict resolution. Server never receives plaintext data or encryption keys.
 */
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import {
  BadRequestError,
  CLIENT_CRYPTO_SPEC,
  SlidingWindowRateLimiter,
  constantTimeHashMatch,
  extractBearerToken,
  extractClientIp,
  parsePositiveInt,
  resolveDeltaConflict,
  validateCiphertextDelta,
  validateVaultId,
  validateVaultRegistration,
} from './model.mjs';

const MAX_BODY_BYTES = 10 * 1024 * 1024;
const KNOWN_BAD_REQUESTS = new Set([
  'Invalid vaultId',
  'Invalid vault registration',
  'authToken must be 32-512 characters',
  'kdfSaltB64 must decode to 16-64 bytes',
  'Invalid vectorClock',
  'vectorClock must contain 1-64 device entries',
  'Invalid device id in vectorClock',
  'vectorClock counter must be a positive safe integer',
  'Invalid delta item',
  'Invalid recordKey',
  'Invalid deviceId',
  'Unsupported cipher (must be xchacha20-poly1305)',
  'XChaCha20-Poly1305 nonce must be exactly 24 bytes',
  'ciphertextB64 is required',
  'Invalid ciphertext size',
  'updatedAtMs must be a positive integer timestamp',
  'Invalid JSON',
]);

function defaultLogger(entry) {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

function openSyncDb(dbPath) {
  if (dbPath && dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath || ':memory:');
  if (dbPath && dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS vaults (
      vault_id TEXT PRIMARY KEY,
      auth_hash TEXT NOT NULL,
      kdf_salt_b64 TEXT NOT NULL,
      kdf_params_json TEXT NOT NULL,
      head_seq INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS records (
      vault_id TEXT NOT NULL,
      record_key TEXT NOT NULL,
      seq INTEGER NOT NULL,
      device_id TEXT NOT NULL,
      cipher TEXT NOT NULL,
      nonce_b64 TEXT NOT NULL,
      ciphertext_b64 TEXT NOT NULL,
      ciphertext_sha256 TEXT NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      vector_clock_json TEXT NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0,
      server_received_at TEXT NOT NULL,
      PRIMARY KEY (vault_id, record_key)
    );
    CREATE INDEX IF NOT EXISTS idx_records_vault_seq ON records(vault_id, seq ASC);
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

export function createCloudSyncServer(options = {}) {
  const dbPath = String(options.dbPath ?? process.env.CLOUD_SYNC_DB_PATH ?? '').trim();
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

  const db = openSyncDb(dbPath);
  const limiter = new SlidingWindowRateLimiter(rateLimitPerMin, 60_000);

  const getVaultStmt = db.prepare(
    'SELECT vault_id AS vaultId, auth_hash AS authHash, kdf_salt_b64 AS kdfSaltB64, kdf_params_json AS kdfParamsJson, head_seq AS headSeq, created_at AS createdAt FROM vaults WHERE vault_id = ?',
  );
  const insertVaultStmt = db.prepare(
    'INSERT INTO vaults (vault_id, auth_hash, kdf_salt_b64, kdf_params_json, head_seq, created_at) VALUES (?, ?, ?, ?, 0, ?)',
  );
  const bumpVaultSeqStmt = db.prepare('UPDATE vaults SET head_seq = ? WHERE vault_id = ?');
  const getRecordStmt = db.prepare(
    'SELECT record_key AS recordKey, seq, device_id AS deviceId, cipher, nonce_b64 AS nonceB64, ciphertext_b64 AS ciphertextB64, ciphertext_sha256 AS ciphertextSha256, updated_at_ms AS updatedAtMs, vector_clock_json AS vectorClockJson, deleted, server_received_at AS serverReceivedAt FROM records WHERE vault_id = ? AND record_key = ?',
  );
  const upsertRecordStmt = db.prepare(`
    INSERT INTO records (
      vault_id, record_key, seq, device_id, cipher, nonce_b64, ciphertext_b64,
      ciphertext_sha256, updated_at_ms, vector_clock_json, deleted, server_received_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(vault_id, record_key) DO UPDATE SET
      seq=excluded.seq,
      device_id=excluded.device_id,
      cipher=excluded.cipher,
      nonce_b64=excluded.nonce_b64,
      ciphertext_b64=excluded.ciphertext_b64,
      ciphertext_sha256=excluded.ciphertext_sha256,
      updated_at_ms=excluded.updated_at_ms,
      vector_clock_json=excluded.vector_clock_json,
      deleted=excluded.deleted,
      server_received_at=excluded.server_received_at
  `);
  const pullRecordsStmt = db.prepare(
    'SELECT record_key AS recordKey, seq, device_id AS deviceId, cipher, nonce_b64 AS nonceB64, ciphertext_b64 AS ciphertextB64, ciphertext_sha256 AS ciphertextSha256, updated_at_ms AS updatedAtMs, vector_clock_json AS vectorClockJson, deleted, server_received_at AS serverReceivedAt FROM records WHERE vault_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?',
  );
  const deleteVaultRecordsStmt = db.prepare('DELETE FROM records WHERE vault_id = ?');
  const deleteVaultStmt = db.prepare('DELETE FROM vaults WHERE vault_id = ?');

  const respond = (req, res, startedAt, status, body, extraHeaders = {}) => {
    if (!res.writableEnded) {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        ...extraHeaders,
      });
      res.end(body === null ? '' : JSON.stringify(body));
    }
    if (typeof logger === 'function') {
      logger({
        ts: new Date(nowFn()).toISOString(),
        level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
        service: 'cloud-sync',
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
          service: 'cloud-sync',
          zeroKnowledge: true,
          storage: dbPath && dbPath !== ':memory:' ? 'sqlite-wal' : 'sqlite-memory',
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/crypto-spec') {
        respond(req, res, startedAt, 200, { ok: true, spec: CLIENT_CRYPTO_SPEC });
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

      if (req.method === 'POST' && url.pathname === '/api/v1/vaults') {
        const reg = validateVaultRegistration(await readJsonBody(req));
        if (getVaultStmt.get(reg.vaultId)) {
          respond(req, res, startedAt, 409, { ok: false, error: 'Vault already exists' });
          return;
        }
        const createdAt = new Date(nowFn()).toISOString();
        try {
          insertVaultStmt.run(
            reg.vaultId,
            reg.authHash,
            reg.kdfSaltB64,
            JSON.stringify(reg.kdfParams),
            createdAt,
          );
        } catch (err) {
          if (String(err?.message ?? '').includes('UNIQUE constraint failed')) {
            respond(req, res, startedAt, 409, { ok: false, error: 'Vault already exists' });
            return;
          }
          throw err;
        }
        respond(req, res, startedAt, 201, {
          ok: true,
          vaultId: reg.vaultId,
          kdfSaltB64: reg.kdfSaltB64,
          kdfParams: reg.kdfParams,
          headSeq: 0,
          createdAt,
        });
        return;
      }

      const vaultActionMatch = url.pathname.match(/^\/api\/v1\/vaults\/([^/]+)(?:\/(push|pull))?$/);
      if (vaultActionMatch) {
        let decodedVaultId;
        try {
          decodedVaultId = decodeURIComponent(vaultActionMatch[1]);
        } catch {
          const err = new Error('Invalid vaultId encoding');
          err.statusCode = 400;
          throw err;
        }
        const vaultId = validateVaultId(decodedVaultId);
        const action = vaultActionMatch[2] || '';
        const vault = getVaultStmt.get(vaultId);
        const token = extractBearerToken(req.headers.authorization);
        if (!vault || !constantTimeHashMatch(token, vault.authHash)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }

        if (req.method === 'POST' && action === 'push') {
          const body = await readJsonBody(req);
          if (!Array.isArray(body.deltas) || body.deltas.length === 0 || body.deltas.length > 500) {
            respond(req, res, startedAt, 400, {
              ok: false,
              error: 'deltas must be a non-empty array (max 500)',
            });
            return;
          }
          const validated = body.deltas.map(validateCiphertextDelta);
          const accepted = [];
          const conflicts = [];
          const rejectedStale = [];
          const receivedAt = new Date(nowFn()).toISOString();

          db.exec('BEGIN IMMEDIATE');
          try {
            const currentVault = getVaultStmt.get(vaultId);
            if (!currentVault) {
              db.exec('ROLLBACK');
              respond(req, res, startedAt, 404, { ok: false, error: 'Vault not found' });
              return;
            }
            if (!constantTimeHashMatch(token, currentVault.authHash)) {
              db.exec('ROLLBACK');
              respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
              return;
            }
            let headSeq = Number(currentVault.headSeq);
            for (const incoming of validated) {
              const row = getRecordStmt.get(vaultId, incoming.recordKey);
              const existing = row
                ? {
                    recordKey: row.recordKey,
                    deviceId: row.deviceId,
                    updatedAtMs: Number(row.updatedAtMs),
                    ciphertextSha256: row.ciphertextSha256,
                    vectorClock: JSON.parse(row.vectorClockJson),
                  }
                : null;
              const resolution = resolveDeltaConflict(existing, incoming);
              if (resolution.action === 'accept') {
                headSeq += 1;
                const w = resolution.winner;
                upsertRecordStmt.run(
                  vaultId,
                  w.recordKey,
                  headSeq,
                  w.deviceId,
                  w.cipher,
                  w.nonceB64,
                  w.ciphertextB64,
                  w.ciphertextSha256,
                  w.updatedAtMs,
                  JSON.stringify(resolution.mergedClock),
                  w.deleted ? 1 : 0,
                  receivedAt,
                );
                accepted.push({
                  recordKey: w.recordKey,
                  seq: headSeq,
                  vectorClock: resolution.mergedClock,
                });
                if (resolution.conflict) {
                  conflicts.push({
                    recordKey: w.recordKey,
                    resolvedBy: 'lww_incoming_won',
                    mergedClock: resolution.mergedClock,
                  });
                }
              } else if (resolution.action === 'reject_stale') {
                rejectedStale.push({
                  recordKey: incoming.recordKey,
                  conflict: resolution.conflict,
                  serverClock: existing?.vectorClock,
                });
              }
            }
            bumpVaultSeqStmt.run(headSeq, vaultId);
            db.exec('COMMIT');
            respond(req, res, startedAt, 200, {
              ok: true,
              headSeq,
              accepted,
              conflicts,
              rejectedStale,
            });
          } catch (err) {
            db.exec('ROLLBACK');
            throw err;
          }
          return;
        }

        if (req.method === 'GET' && action === 'pull') {
          const sinceSeq = parsePositiveInt(url.searchParams.get('sinceSeq'), 0, { min: 0 });
          const limit = parsePositiveInt(url.searchParams.get('limit'), 100, { min: 1, max: 500 });
          let snapVault;
          let rowsPlusOne;
          db.exec('BEGIN');
          try {
            snapVault = getVaultStmt.get(vaultId);
            if (!snapVault || !constantTimeHashMatch(token, snapVault.authHash)) {
              db.exec('ROLLBACK');
              respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
              return;
            }
            rowsPlusOne = pullRecordsStmt.all(vaultId, sinceSeq, limit + 1);
            db.exec('COMMIT');
          } catch (err) {
            db.exec('ROLLBACK');
            throw err;
          }
          const hasMore = rowsPlusOne.length > limit;
          const rows = hasMore ? rowsPlusOne.slice(0, limit) : rowsPlusOne;
          const nextSinceSeq = rows.length > 0 ? Number(rows[rows.length - 1].seq) : sinceSeq;
          respond(req, res, startedAt, 200, {
            ok: true,
            vaultId,
            headSeq: Number(snapVault.headSeq),
            kdfSaltB64: snapVault.kdfSaltB64,
            kdfParams: JSON.parse(snapVault.kdfParamsJson),
            hasMore,
            nextSinceSeq,
            deltas: rows.map(r => ({
              recordKey: r.recordKey,
              seq: Number(r.seq),
              deviceId: r.deviceId,
              cipher: r.cipher,
              nonceB64: r.nonceB64,
              ciphertextB64: r.ciphertextB64,
              ciphertextSha256: r.ciphertextSha256,
              updatedAtMs: Number(r.updatedAtMs),
              vectorClock: JSON.parse(r.vectorClockJson),
              deleted: r.deleted === 1,
              serverReceivedAt: r.serverReceivedAt,
            })),
          });
          return;
        }

        if (req.method === 'DELETE' && action === '') {
          db.exec('BEGIN IMMEDIATE');
          try {
            const currentVault = getVaultStmt.get(vaultId);
            if (!currentVault || !constantTimeHashMatch(token, currentVault.authHash)) {
              db.exec('ROLLBACK');
              respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
              return;
            }
            deleteVaultRecordsStmt.run(vaultId);
            deleteVaultStmt.run(vaultId);
            db.exec('COMMIT');
          } catch (err) {
            db.exec('ROLLBACK');
            throw err;
          }
          respond(req, res, startedAt, 200, { ok: true, deletedVaultId: vaultId });
          return;
        }
      }

      respond(req, res, startedAt, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      const status =
        err?.statusCode === 413
          ? 413
          : err?.statusCode === 400 ||
              err instanceof BadRequestError ||
              KNOWN_BAD_REQUESTS.has(err?.message)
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
  const port = parsePositiveInt(process.env.PORT, 8793, { min: 1, max: 65535 });
  const server = createCloudSyncServer({
    dbPath: resolve(process.env.CLOUD_SYNC_DB_PATH ?? './data/cloud-sync.sqlite'),
  });
  const shutdown = signal => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'cloud-sync', event: 'shutdown', signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  server.listen(port, host, () => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'cloud-sync', event: 'listening', host, port });
  });
}
