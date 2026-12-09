/**
 * TennoLedger Community Hub Registry (`services/community-hub`).
 *
 * Node 24 built-in `node:http` + `node:sqlite` (WAL mode), zero external dependencies.
 * Moderated registry for `.alecatheme` themes, Ordis choreography/voice presets,
 * build loadouts, and Bayesian community ratings.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import {
  BadRequestError,
  MODERATION_STATUSES,
  PACKAGE_KINDS,
  SlidingWindowRateLimiter,
  computeBayesianRating,
  extractClientIp,
  isAuthorizedBearer,
  parsePositiveInt,
  validatePackageSubmission,
} from './model.mjs';

const MAX_BODY_BYTES = 512 * 1024;

function escapeLikePattern(raw) {
  return raw.replace(/[\\%_]/g, ch => `\\${ch}`);
}

function defaultLogger(entry) {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

function openHubDb(dbPath) {
  if (dbPath && dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath || ':memory:');
  if (dbPath && dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS packages (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      slug TEXT NOT NULL,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      version TEXT NOT NULL,
      description TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      payload_sha256 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      moderation_note TEXT NOT NULL DEFAULT '',
      downloads INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_packages_active_slug
      ON packages(slug) WHERE status != 'rejected';
    CREATE INDEX IF NOT EXISTS idx_packages_status_kind ON packages(status, kind);

    CREATE TABLE IF NOT EXISTS ratings (
      package_id TEXT NOT NULL,
      voter_id TEXT NOT NULL,
      stars INTEGER NOT NULL,
      comment TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (package_id, voter_id)
    );
  `);

  const hasLegacyUniqueSlug = db
    .prepare("PRAGMA index_list('packages')")
    .all()
    .some(idx => {
      if (idx.origin !== 'u' || !idx.unique) return false;
      const safeName = String(idx.name).replace(/'/g, "''");
      const cols = db.prepare(`PRAGMA index_info('${safeName}')`).all();
      return cols.length === 1 && cols[0].name === 'slug';
    });
  if (hasLegacyUniqueSlug) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE TABLE packages_migrated (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          slug TEXT NOT NULL,
          title TEXT NOT NULL,
          author TEXT NOT NULL,
          version TEXT NOT NULL,
          description TEXT NOT NULL,
          tags_json TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          payload_sha256 TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          moderation_note TEXT NOT NULL DEFAULT '',
          downloads INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        INSERT INTO packages_migrated (
          id, kind, slug, title, author, version, description, tags_json,
          payload_json, payload_sha256, status, moderation_note, downloads, created_at, updated_at
        )
        SELECT
          id, kind, slug, title, author, version, description, tags_json,
          payload_json, payload_sha256, status, moderation_note, downloads, created_at, updated_at
        FROM packages;
        DROP TABLE packages;
        ALTER TABLE packages_migrated RENAME TO packages;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_packages_active_slug
          ON packages(slug) WHERE status != 'rejected';
        CREATE INDEX IF NOT EXISTS idx_packages_status_kind ON packages(status, kind);
      `);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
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

export function createCommunityHubServer(options = {}) {
  const moderatorToken = String(
    options.moderatorToken ?? process.env.HUB_MODERATOR_TOKEN ?? '',
  ).trim();
  const dbPath = String(options.dbPath ?? process.env.COMMUNITY_HUB_DB_PATH ?? '').trim();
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
    90,
  );
  const corsOrigin = String(options.corsOrigin ?? process.env.CORS_ORIGIN ?? '*').trim() || '*';
  const nowFn = options.now ?? Date.now;
  const logger = options.logger === undefined ? defaultLogger : options.logger;

  const db = openHubDb(dbPath);
  const limiter = new SlidingWindowRateLimiter(rateLimitPerMin, 60_000);

  const insertPkgStmt = db.prepare(`
    INSERT INTO packages (
      id, kind, slug, title, author, version, description, tags_json,
      payload_json, payload_sha256, status, moderation_note, downloads, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0, ?, ?)
  `);
  const getPkgByIdStmt = db.prepare(`
    SELECT
      p.*,
      COALESCE(SUM(r.stars), 0) AS sum_stars,
      COUNT(r.voter_id) AS vote_count
    FROM packages p
    LEFT JOIN ratings r ON r.package_id = p.id
    WHERE p.id = ?
    GROUP BY p.id
  `);
  const getPkgBySlugStmt = db.prepare(
    "SELECT id FROM packages WHERE slug = ? AND status != 'rejected'",
  );
  const moderateStmt = db.prepare(
    'UPDATE packages SET status = ?, moderation_note = ?, updated_at = ? WHERE id = ?',
  );
  const bumpDownloadsStmt = db.prepare(
    'UPDATE packages SET downloads = downloads + 1 WHERE id = ? AND status = \'approved\'',
  );
  const upsertRatingStmt = db.prepare(`
    INSERT INTO ratings (package_id, voter_id, stars, comment, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(package_id, voter_id) DO UPDATE SET
      stars=excluded.stars,
      comment=excluded.comment,
      updated_at=excluded.updated_at
  `);

  const hydratePackage = row => ({
    id: row.id,
    kind: row.kind,
    slug: row.slug,
    title: row.title,
    author: row.author,
    version: row.version,
    description: row.description,
    tags: JSON.parse(row.tags_json),
    payload: JSON.parse(row.payload_json),
    payloadSha256: row.payload_sha256,
    status: row.status,
    moderationNote: row.moderation_note,
    downloads: Number(row.downloads),
    rating: computeBayesianRating(row.sum_stars ?? 0, row.vote_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });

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
        service: 'community-hub',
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
          service: 'community-hub',
          storage: dbPath && dbPath !== ':memory:' ? 'sqlite-wal' : 'sqlite-memory',
          moderationEnabled: Boolean(moderatorToken),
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

      if (req.method === 'GET' && url.pathname === '/api/v1/packages') {
        const kind = url.searchParams.get('kind') || '';
        const query = (url.searchParams.get('q') || '').trim().toLowerCase();
        const limit = parsePositiveInt(url.searchParams.get('limit'), 30, { min: 1, max: 100 });
        const includePending =
          url.searchParams.get('includePending') === 'true' &&
          moderatorToken &&
          isAuthorizedBearer(req.headers.authorization, moderatorToken);

        const clauses = [];
        const params = [];
        if (!includePending) {
          clauses.push("p.status = 'approved'");
        }
        if (kind && PACKAGE_KINDS.has(kind)) {
          clauses.push('p.kind = ?');
          params.push(kind);
        }
        if (query) {
          const like = `%${escapeLikePattern(query)}%`;
          clauses.push(
            "(LOWER(p.title) LIKE ? ESCAPE '\\' OR LOWER(p.slug) LIKE ? ESCAPE '\\' OR LOWER(p.description) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM json_each(p.tags_json) WHERE LOWER(value) LIKE ? ESCAPE '\\'))",
          );
          params.push(like, like, like, like);
        }
        const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const rows = db
          .prepare(`
            SELECT
              p.*,
              COALESCE(SUM(r.stars), 0) AS sum_stars,
              COUNT(r.voter_id) AS vote_count
            FROM packages p
            LEFT JOIN ratings r ON r.package_id = p.id
            ${where}
            GROUP BY p.id
            ORDER BY
              CASE WHEN COUNT(r.voter_id) = 0 THEN 0.0
                   ELSE ROUND((11.4 + COALESCE(SUM(r.stars), 0)) / (3.0 + COUNT(r.voter_id)), 2)
              END DESC,
              p.downloads DESC,
              p.created_at DESC
            LIMIT ?
          `)
          .all(...params, limit);

        const items = rows.map(hydratePackage);
        respond(req, res, startedAt, 200, { ok: true, packages: items });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/packages') {
        const clean = validatePackageSubmission(await readJsonBody(req));
        if (getPkgBySlugStmt.get(clean.slug)) {
          respond(req, res, startedAt, 409, { ok: false, error: 'Package slug already exists' });
          return;
        }
        const id = randomUUID();
        const nowIso = new Date(nowFn()).toISOString();
        const initialStatus =
          moderatorToken && isAuthorizedBearer(req.headers.authorization, moderatorToken)
            ? 'approved'
            : 'pending';

        try {
          insertPkgStmt.run(
            id,
            clean.kind,
            clean.slug,
            clean.title,
            clean.author,
            clean.version,
            clean.description,
            JSON.stringify(clean.tags),
            JSON.stringify(clean.payload),
            clean.payloadSha256,
            initialStatus,
            nowIso,
            nowIso,
          );
        } catch (err) {
          if (String(err?.message ?? '').includes('UNIQUE constraint failed')) {
            respond(req, res, startedAt, 409, { ok: false, error: 'Package slug already exists' });
            return;
          }
          throw err;
        }
        const created = hydratePackage(getPkgByIdStmt.get(id));
        respond(req, res, startedAt, 201, { ok: true, package: created });
        return;
      }

      const modMatch = url.pathname.match(/^\/api\/v1\/admin\/packages\/([a-f0-9-]{36})\/moderate$/);
      if (req.method === 'POST' && modMatch) {
        if (!isAuthorizedBearer(req.headers.authorization, moderatorToken)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const id = modMatch[1];
        const existing = getPkgByIdStmt.get(id);
        if (!existing) {
          respond(req, res, startedAt, 404, { ok: false, error: 'Package not found' });
          return;
        }
        const body = await readJsonBody(req);
        const status = String(body?.status ?? '').trim().toLowerCase();
        if (!MODERATION_STATUSES.has(status)) {
          respond(req, res, startedAt, 400, { ok: false, error: 'Invalid moderation status' });
          return;
        }
        const note = String(body?.note ?? '').trim().slice(0, 240);
        if (status !== 'rejected') {
          const activeConflict = getPkgBySlugStmt.get(existing.slug);
          if (activeConflict && activeConflict.id !== id) {
            respond(req, res, startedAt, 409, {
              ok: false,
              error: 'Package slug already exists',
            });
            return;
          }
        }
        try {
          moderateStmt.run(status, note, new Date(nowFn()).toISOString(), id);
        } catch (err) {
          if (String(err?.message ?? '').includes('UNIQUE constraint failed')) {
            respond(req, res, startedAt, 409, {
              ok: false,
              error: 'Package slug already exists',
            });
            return;
          }
          throw err;
        }
        respond(req, res, startedAt, 200, {
          ok: true,
          package: hydratePackage(getPkgByIdStmt.get(id)),
        });
        return;
      }

      const rateMatch = url.pathname.match(/^\/api\/v1\/packages\/([a-f0-9-]{36})\/rate$/);
      if (req.method === 'POST' && rateMatch) {
        const id = rateMatch[1];
        const existing = getPkgByIdStmt.get(id);
        if (!existing || existing.status !== 'approved') {
          respond(req, res, startedAt, 404, { ok: false, error: 'Approved package not found' });
          return;
        }
        const body = await readJsonBody(req);
        const voterId = String(body?.voterId ?? '').trim();
        const stars = Number(body?.stars);
        if (!/^[a-zA-Z0-9._-]{3,64}$/.test(voterId)) {
          respond(req, res, startedAt, 400, { ok: false, error: 'Invalid voterId' });
          return;
        }
        if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
          respond(req, res, startedAt, 400, { ok: false, error: 'stars must be an integer 1-5' });
          return;
        }
        const comment = String(body?.comment ?? '').trim().slice(0, 300);
        upsertRatingStmt.run(id, voterId, stars, comment, new Date(nowFn()).toISOString());
        const updated = hydratePackage(getPkgByIdStmt.get(id));
        respond(req, res, startedAt, 200, { ok: true, rating: updated.rating });
        return;
      }

      const dlMatch = url.pathname.match(/^\/api\/v1\/packages\/([a-f0-9-]{36})\/download$/);
      if (req.method === 'POST' && dlMatch) {
        const id = dlMatch[1];
        const existing = getPkgByIdStmt.get(id);
        if (!existing || existing.status !== 'approved') {
          respond(req, res, startedAt, 404, { ok: false, error: 'Approved package not found' });
          return;
        }
        bumpDownloadsStmt.run(id);
        const updated = hydratePackage(getPkgByIdStmt.get(id));
        respond(req, res, startedAt, 200, { ok: true, package: updated });
        return;
      }

      const getOneMatch = url.pathname.match(/^\/api\/v1\/packages\/([a-f0-9-]{36})$/);
      if (req.method === 'GET' && getOneMatch) {
        const existing = getPkgByIdStmt.get(getOneMatch[1]);
        const isMod = moderatorToken && isAuthorizedBearer(req.headers.authorization, moderatorToken);
        if (!existing || (existing.status !== 'approved' && !isMod)) {
          respond(req, res, startedAt, 404, { ok: false, error: 'Package not found' });
          return;
        }
        respond(req, res, startedAt, 200, { ok: true, package: hydratePackage(existing) });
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
  const host = process.env.HOST ?? '127.0.0.1';
  const port = parsePositiveInt(process.env.PORT, 8795, { min: 1, max: 65535 });
  const server = createCommunityHubServer({
    dbPath: resolve(process.env.COMMUNITY_HUB_DB_PATH ?? './data/community-hub.sqlite'),
  });
  const shutdown = signal => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'community-hub', event: 'shutdown', signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  server.listen(port, host, () => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'community-hub', event: 'listening', host, port });
  });
}
