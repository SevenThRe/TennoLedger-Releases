/**
 * TennoLedger Market Edge Aggregator (`services/market-edge`).
 *
 * Node 24 built-in `node:http` + `node:sqlite` (WAL mode), zero external dependencies.
 * Aggregates WFM v2 orderbook snapshots, OHLCV 30d/90d/365d candles, Ducat/Plat
 * arbitrage rankings, and independent Riven valuations.
 */
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import {
  ALLOWED_RANGES,
  SlidingWindowRateLimiter,
  aggregateOhlcvCandles,
  computeAntiManipulationStats,
  evaluateRiven,
  extractClientIp,
  isAuthorizedBearer,
  normalizeSlug,
  normalizeWfmOrders,
  parsePositiveInt,
  rankDucatArbitrage,
} from './model.mjs';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function decodePathSegment(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    const err = new Error('Invalid URL encoding');
    err.statusCode = 400;
    throw err;
  }
}

function defaultLogger(entry) {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

function openMarketDb(dbPath) {
  if (dbPath && dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath || ':memory:');
  if (dbPath && dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS item_ticks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL,
      order_type TEXT NOT NULL,
      platinum REAL NOT NULL,
      quantity INTEGER NOT NULL,
      ts TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_item_ticks_slug_ts ON item_ticks(slug, ts);

    CREATE TABLE IF NOT EXISTS ducat_catalog (
      slug TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ducats INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS riven_auctions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      weapon_slug TEXT NOT NULL,
      buyout_plat REAL NOT NULL,
      rolls INTEGER NOT NULL DEFAULT 0,
      positives_json TEXT NOT NULL,
      negative TEXT,
      ts TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_riven_auctions_weapon ON riven_auctions(weapon_slug, ts);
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

export function createMarketEdgeServer(options = {}) {
  const adminToken = String(options.adminToken ?? process.env.MARKET_ADMIN_TOKEN ?? '').trim();
  const dbPath = String(options.dbPath ?? process.env.MARKET_DB_PATH ?? '').trim();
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

  const db = openMarketDb(dbPath);
  const limiter = new SlidingWindowRateLimiter(rateLimitPerMin, 60_000);

  const insertTickStmt = db.prepare(
    'INSERT INTO item_ticks (slug, order_type, platinum, quantity, ts) VALUES (?, ?, ?, ?, ?)',
  );
  const upsertDucatStmt = db.prepare(
    'INSERT INTO ducat_catalog (slug, name, ducats) VALUES (?, ?, ?) ON CONFLICT(slug) DO UPDATE SET name=excluded.name, ducats=excluded.ducats',
  );
  const insertRivenStmt = db.prepare(
    'INSERT INTO riven_auctions (weapon_slug, buyout_plat, rolls, positives_json, negative, ts) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const getTicksStmt = db.prepare(
    'SELECT slug, order_type AS orderType, platinum, quantity, ts FROM item_ticks WHERE slug = ? AND ts >= ? ORDER BY ts ASC',
  );
  const listDucatItemsStmt = db.prepare('SELECT slug, name, ducats FROM ducat_catalog');
  const getSellPricesStmt = db.prepare(
    "SELECT platinum, quantity FROM item_ticks WHERE slug = ? AND order_type = 'sell' AND ts >= ?",
  );
  const getRivenCompsStmt = db.prepare(
    'SELECT buyout_plat AS buyoutPlat, rolls, positives_json AS positivesJson, negative, ts FROM riven_auctions WHERE weapon_slug = ? ORDER BY ts DESC LIMIT 200',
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
        service: 'market-edge',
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
          service: 'market-edge',
          storage: dbPath && dbPath !== ':memory:' ? 'sqlite-wal' : 'sqlite-memory',
          authConfigured: Boolean(adminToken),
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

      if (req.method === 'POST' && url.pathname === '/api/v1/ingest/wfm') {
        if (!isAuthorizedBearer(req.headers.authorization, adminToken)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const body = await readJsonBody(req);
        const orders = normalizeWfmOrders(body.orders ?? []);
        const ducatEntries = Array.isArray(body.ducatItems) ? body.ducatItems : [];

        db.exec('BEGIN IMMEDIATE');
        try {
          for (const order of orders) {
            insertTickStmt.run(
              order.slug,
              order.orderType,
              order.platinum,
              order.quantity,
              order.ts,
            );
          }
          let ducatUpserts = 0;
          for (const entry of ducatEntries) {
            const slug = normalizeSlug(entry?.slug);
            const ducats = parsePositiveInt(entry?.ducats, 0, { min: 1, max: 500 });
            if (!slug || !ducats) continue;
            upsertDucatStmt.run(slug, String(entry.name || slug).slice(0, 120), ducats);
            ducatUpserts += 1;
          }
          db.exec('COMMIT');
          respond(req, res, startedAt, 201, {
            ok: true,
            ingestedOrders: orders.length,
            ducatUpserts,
          });
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/ingest/rivens') {
        if (!isAuthorizedBearer(req.headers.authorization, adminToken)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const body = await readJsonBody(req);
        const auctions = Array.isArray(body.auctions) ? body.auctions : [];
        let ingested = 0;
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const auction of auctions) {
            const weaponSlug = normalizeSlug(auction?.weaponSlug ?? auction?.weapon);
            const plat = Number(auction?.buyoutPlat ?? auction?.price);
            if (!weaponSlug || !Number.isFinite(plat) || plat <= 0) continue;
            const rolls = Math.max(0, Math.floor(Number(auction.rolls ?? 0) || 0));
            const positives = Array.isArray(auction.positives)
              ? auction.positives.map(s => normalizeSlug(String(s))).filter(Boolean)
              : [];
            const negative = auction.negative ? normalizeSlug(String(auction.negative)) : null;
            const ts = auction.ts && Number.isFinite(Date.parse(auction.ts))
              ? new Date(auction.ts).toISOString()
              : new Date(nowFn()).toISOString();
            insertRivenStmt.run(
              weaponSlug,
              Number(plat.toFixed(2)),
              rolls,
              JSON.stringify(positives),
              negative,
              ts,
            );
            ingested += 1;
          }
          db.exec('COMMIT');
          respond(req, res, startedAt, 201, { ok: true, ingestedAuctions: ingested });
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        return;
      }

      const summaryMatch = url.pathname.match(/^\/api\/v1\/items\/([^/]+)\/summary$/);
      if (req.method === 'GET' && summaryMatch) {
        const slug = normalizeSlug(decodePathSegment(summaryMatch[1]));
        if (!slug) {
          respond(req, res, startedAt, 400, { ok: false, error: 'Invalid item slug' });
          return;
        }
        const cutoffIso = new Date(nowFn() - 7 * 86_400_000).toISOString();
        const ticks = getTicksStmt.all(slug, cutoffIso);
        const sellPrices = ticks.filter(t => t.orderType === 'sell').map(t => Number(t.platinum));
        const buyPrices = ticks.filter(t => t.orderType === 'buy').map(t => Number(t.platinum));
        const sellStats = computeAntiManipulationStats(sellPrices);
        const buyStats = computeAntiManipulationStats(buyPrices);
        const volume = ticks.reduce((acc, t) => acc + Number(t.quantity || 1), 0);

        respond(req, res, startedAt, 200, {
          ok: true,
          slug,
          sell: sellStats,
          buy: buyStats,
          bestAsk: sellStats.min,
          bestBid: buyStats.max,
          spreadPlat:
            sellStats.min !== null && buyStats.max !== null
              ? Number((sellStats.min - buyStats.max).toFixed(2))
              : null,
          volume,
        });
        return;
      }

      const candlesMatch = url.pathname.match(/^\/api\/v1\/items\/([^/]+)\/candles$/);
      if (req.method === 'GET' && candlesMatch) {
        const slug = normalizeSlug(decodePathSegment(candlesMatch[1]));
        if (!slug) {
          respond(req, res, startedAt, 400, { ok: false, error: 'Invalid item slug' });
          return;
        }
        const range = url.searchParams.get('range') || '30d';
        if (!Object.hasOwn(ALLOWED_RANGES, range)) {
          respond(req, res, startedAt, 400, {
            ok: false,
            error: 'range must be one of 30d, 90d, 365d',
          });
          return;
        }
        const cutoffIso = new Date(nowFn() - ALLOWED_RANGES[range] * 86_400_000).toISOString();
        const ticks = getTicksStmt.all(slug, cutoffIso);
        const candles = aggregateOhlcvCandles(ticks, range, nowFn());
        respond(req, res, startedAt, 200, {
          ok: true,
          slug,
          range,
          candles,
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/arbitrage/ducats') {
        const limit = parsePositiveInt(url.searchParams.get('limit'), 25, { min: 1, max: 100 });
        const minDucats = parsePositiveInt(url.searchParams.get('minDucats'), 15, { min: 1, max: 500 });
        const maxPlat = parsePositiveInt(url.searchParams.get('maxPlat'), 500, { min: 1, max: 10000 });
        const cutoffIso = new Date(nowFn() - 7 * 86_400_000).toISOString();
        const catalog = listDucatItemsStmt.all();
        const priced = [];
        for (const row of catalog) {
          const sellRows = getSellPricesStmt.all(row.slug, cutoffIso);
          if (!sellRows.length) continue;
          const stats = computeAntiManipulationStats(sellRows.map(r => Number(r.platinum)));
          if (stats.median === null) continue;
          const volume = sellRows.reduce((acc, r) => acc + Number(r.quantity || 1), 0);
          priced.push({
            slug: row.slug,
            name: row.name,
            ducats: Number(row.ducats),
            medianPlat: stats.median,
            volume,
          });
        }
        const items = rankDucatArbitrage(priced, { minDucats, maxPlat, limit });
        respond(req, res, startedAt, 200, { ok: true, items });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/rivens/evaluate') {
        const body = await readJsonBody(req);
        const weaponSlug = normalizeSlug(body?.weaponSlug ?? body?.weapon);
        if (!weaponSlug) {
          respond(req, res, startedAt, 400, { ok: false, error: 'weaponSlug is required' });
          return;
        }
        const comps = getRivenCompsStmt.all(weaponSlug);
        const valuation = evaluateRiven(body, comps);
        respond(req, res, startedAt, 200, { ok: true, valuation });
        return;
      }

      respond(req, res, startedAt, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      const status = err?.statusCode === 413 ? 413 : err?.statusCode === 400 ? 400 : 500;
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
  const port = parsePositiveInt(process.env.PORT, 8791, { min: 1, max: 65535 });
  const server = createMarketEdgeServer({
    dbPath: resolve(process.env.MARKET_DB_PATH ?? './data/market-edge.sqlite'),
  });
  const shutdown = signal => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'market-edge', event: 'shutdown', signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  server.listen(port, host, () => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'market-edge', event: 'listening', host, port });
  });
}
