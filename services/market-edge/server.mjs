/**
 * TennoLedger Market Edge Aggregator (`services/market-edge`).
 *
 * Node 24 built-in `node:http` + `node:sqlite` (WAL mode), zero external dependencies.
 * Aggregates WFM v2 orderbook snapshots, OHLCV 30d/90d/365d candles, Ducat/Plat
 * arbitrage rankings, and independent Riven valuations.
 */
import { X509Certificate, createHash, createPrivateKey, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  ALLOWED_RANGES,
  SlidingWindowRateLimiter,
  aggregateOhlcvCandles,
  calculateOrderbookQuote,
  classifyCatalogTier,
  computeAntiManipulationStats,
  constantTimeTokenEquals,
  decapsulatePqcEnvelope,
  encodePairingCode,
  evaluateRiven,
  extractClientIp,
  generatePqcIdentity,
  generateStrongFeedKey,
  isAuthorizedBearer,
  nextAdaptivePollDelaySeconds,
  normalizePlatform,
  normalizeSlug,
  normalizeWfmOrders,
  parsePositiveInt,
  rankDucatArbitrage,
  signFeedPayloadPqc,
  verifyPqcPublicIdentity,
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

    CREATE TABLE IF NOT EXISTS item_quotes (
      slug TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'pc',
      revision INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      quote_json TEXT NOT NULL,
      item_json TEXT NOT NULL,
      PRIMARY KEY (slug, platform)
    );
    CREATE INDEX IF NOT EXISTS idx_item_quotes_plat_rev ON item_quotes(platform, revision);

    CREATE TABLE IF NOT EXISTS poll_schedule (
      slug TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'pc',
      tier INTEGER NOT NULL DEFAULT 2,
      next_due_ms INTEGER NOT NULL DEFAULT 0,
      last_price REAL,
      PRIMARY KEY (slug, platform)
    );
    CREATE INDEX IF NOT EXISTS idx_poll_schedule_due ON poll_schedule(platform, next_due_ms, tier);
    CREATE INDEX IF NOT EXISTS idx_poll_schedule_all_due ON poll_schedule(tier, next_due_ms);

    CREATE TABLE IF NOT EXISTS catalog_meta (
      slug TEXT PRIMARY KEY,
      max_rank INTEGER,
      has_intact INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS server_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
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

function writeSecretFile(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Windows ACL fallback ignores POSIX chmod
  }
}

export function loadOrBootstrapContributeKey(keyFilePath) {
  if (existsSync(keyFilePath)) {
    const existing = readFileSync(keyFilePath, 'utf8').trim();
    if (existing.length >= 32) {
      return { key: existing, created: false, keyFilePath };
    }
  }
  const fresh = generateStrongFeedKey();
  writeSecretFile(keyFilePath, `${fresh}\n`);
  return { key: fresh, created: true, keyFilePath };
}

function loadOrCreatePqcKeyring(pqcFilePath) {
  if (pqcFilePath && existsSync(pqcFilePath)) {
    try {
      const parsed = JSON.parse(readFileSync(pqcFilePath, 'utf8'));
      if (
        parsed &&
        typeof parsed.dsaPrivateKeyPem === 'string' &&
        typeof parsed.kemPrivateKeyPem === 'string' &&
        verifyPqcPublicIdentity(parsed)
      ) {
        return {
          ...parsed,
          _dsaPrivKeyObj: createPrivateKey(parsed.dsaPrivateKeyPem),
          _kemPrivKeyObj: createPrivateKey(parsed.kemPrivateKeyPem),
        };
      }
    } catch {
      // regenerate corrupted PQC keyring
    }
  }
  const generated = generatePqcIdentity();
  if (pqcFilePath) {
    writeSecretFile(pqcFilePath, `${JSON.stringify(generated, null, 2)}\n`);
  }
  return {
    ...generated,
    _dsaPrivKeyObj: createPrivateKey(generated.dsaPrivateKeyPem),
    _kemPrivKeyObj: createPrivateKey(generated.kemPrivateKeyPem),
  };
}

export function createMarketEdgeServer(options = {}) {
  const MIN_FEED_TOKEN_LEN = 32;
  const dbPath = String(options.dbPath ?? process.env.MARKET_DB_PATH ?? '').trim();
  const isPersistentDb = Boolean(dbPath && dbPath !== ':memory:');
  const adminToken = String(options.adminToken ?? process.env.MARKET_ADMIN_TOKEN ?? '').trim();
  const rawReadToken = String(options.readToken ?? process.env.MARKET_READ_TOKEN ?? '').trim();
  if (rawReadToken && rawReadToken.length < MIN_FEED_TOKEN_LEN) {
    throw new Error('MARKET_READ_TOKEN must be at least 32 characters');
  }
  const readToken = rawReadToken;
  const explicitContribute = String(
    options.contributeToken ?? process.env.MARKET_CONTRIBUTE_TOKEN ?? '',
  ).trim();
  if (explicitContribute && explicitContribute.length < MIN_FEED_TOKEN_LEN) {
    throw new Error('MARKET_CONTRIBUTE_TOKEN must be at least 32 characters');
  }
  const autoBootstrapKey =
    options.autoBootstrapKey !== undefined
      ? Boolean(options.autoBootstrapKey)
      : String(process.env.MARKET_AUTO_BOOTSTRAP_KEY ?? 'false').toLowerCase() === 'true';
  const keyFilePath =
    options.keyFilePath ??
    process.env.MARKET_KEY_FILE ??
    (isPersistentDb ? join(dirname(dbPath), 'market-edge.key') : '');
  let bootstrappedKeyInfo = null;
  let contributeToken = explicitContribute;
  if (!contributeToken && autoBootstrapKey && keyFilePath) {
    bootstrappedKeyInfo = loadOrBootstrapContributeKey(resolve(keyFilePath));
    contributeToken = bootstrappedKeyInfo.key;
  }
  if (!contributeToken && adminToken.length >= MIN_FEED_TOKEN_LEN) {
    contributeToken = adminToken;
  }
  const pqcFilePath =
    options.pqcKeyFilePath ??
    process.env.MARKET_PQC_KEY_FILE ??
    (isPersistentDb ? join(dirname(dbPath), 'market-edge-pqc.json') : '');
  const pqcKeyring = loadOrCreatePqcKeyring(pqcFilePath ? resolve(pqcFilePath) : '');
  const pqcPublicIdentity = Object.freeze({
    suite: 'ML-KEM-768+ML-DSA-65+AES-256-GCM',
    keyId: pqcKeyring.keyId,
    dsaPublicKeyB64: pqcKeyring.dsaPublicKeyB64,
    kemPublicKeyB64: pqcKeyring.kemPublicKeyB64,
    kemSignatureB64: pqcKeyring.kemSignatureB64,
  });
  const enablePoller =
    options.enablePoller !== undefined
      ? Boolean(options.enablePoller)
      : String(process.env.ENABLE_WFM_POLLER ?? 'false').toLowerCase() === 'true';
  const pollIntervalMs = parsePositiveInt(
    options.pollIntervalMs ?? process.env.WFM_POLL_INTERVAL_MS,
    600,
    { min: 380, max: 60_000 },
  );
  const idlePauseMs = parsePositiveInt(
    options.idlePauseMs ?? process.env.WFM_POLL_IDLE_PAUSE_MS,
    30 * 60_000,
    { min: 60_000, max: 24 * 3600_000 },
  );
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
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
  // Closed by default: native desktop clients do not need browser CORS; prevents local port probing from web pages.
  const corsOrigin = String(options.corsOrigin ?? process.env.CORS_ORIGIN ?? '').trim();
  const tlsCertFile = String(options.tlsCertFile ?? process.env.MARKET_TLS_CERT_FILE ?? '').trim();
  const tlsKeyFile = String(options.tlsKeyFile ?? process.env.MARKET_TLS_KEY_FILE ?? '').trim();
  const tlsCertPem =
    options.tlsCertPem ?? (tlsCertFile ? readFileSync(resolve(tlsCertFile), 'utf8') : '');
  const tlsKeyPem =
    options.tlsKeyPem ?? (tlsKeyFile ? readFileSync(resolve(tlsKeyFile), 'utf8') : '');
  if (Boolean(tlsCertPem) !== Boolean(tlsKeyPem)) {
    throw new Error('Both MARKET_TLS_CERT_FILE and MARKET_TLS_KEY_FILE must be provided together');
  }
  const isTlsEnabled = Boolean(tlsCertPem && tlsKeyPem);
  const nowFn = options.now ?? Date.now;
  const maxSeenPqcJti = parsePositiveInt(options.maxSeenPqcJti, 20_000, { min: 1, max: 100_000 });
  const logger = options.logger === undefined ? defaultLogger : options.logger;

  const pollPlatformsRaw = Array.isArray(options.pollPlatforms)
    ? options.pollPlatforms
    : String(process.env.WFM_POLL_PLATFORMS ?? 'pc')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
  const pollPlatforms = [...new Set(pollPlatformsRaw.map(p => normalizePlatform(p)).filter(Boolean))];
  if (pollPlatforms.length === 0) pollPlatforms.push('pc');

  const db = openMarketDb(dbPath);
  const limiter = new SlidingWindowRateLimiter(rateLimitPerMin, 60_000);
  const authFailLimiter = new SlidingWindowRateLimiter(10, 60_000);
  const snapshotCache = new Map();
  const seenPqcJti = new Map();
  const existingInstanceRow = db.prepare("SELECT value FROM server_meta WHERE key = 'instance_id'").get();
  const instanceId =
    existingInstanceRow && typeof existingInstanceRow.value === 'string' && existingInstanceRow.value.trim()
      ? existingInstanceRow.value.trim()
      : (() => {
          const id = randomBytes(12).toString('hex');
          db.prepare("INSERT OR REPLACE INTO server_meta (key, value) VALUES ('instance_id', ?)").run(id);
          return id;
        })();
  let lastClientActivityMs = nowFn();
  let lastTickPruneMs = 0;

  let currentRevision = Number(
    db.prepare('SELECT COALESCE(MAX(revision), 0) AS rev FROM item_quotes').get()?.rev ?? 0,
  );
  const minTrackedRevision = new Map();
  if (options.minTrackedRevision && typeof options.minTrackedRevision === 'object') {
    for (const [plat, rev] of Object.entries(options.minTrackedRevision)) {
      const p = normalizePlatform(plat);
      const r = Number(rev);
      if (p && Number.isSafeInteger(r) && r > 0) {
        minTrackedRevision.set(p, r);
      }
    }
  }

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
  const getDucatMetaStmt = db.prepare('SELECT name, ducats FROM ducat_catalog WHERE slug = ?');
  const getSellPricesStmt = db.prepare(
    "SELECT platinum, quantity FROM item_ticks WHERE slug = ? AND order_type = 'sell' AND ts >= ?",
  );
  const getRivenCompsStmt = db.prepare(
    'SELECT buyout_plat AS buyoutPlat, rolls, positives_json AS positivesJson, negative, ts FROM riven_auctions WHERE weapon_slug = ? ORDER BY ts DESC LIMIT 200',
  );
  const getQuoteStmt = db.prepare(
    'SELECT revision, updated_at AS updatedAt, quote_json AS quoteJson, item_json AS itemJson FROM item_quotes WHERE slug = ? AND platform = ?',
  );
  const upsertQuoteStmt = db.prepare(
    `INSERT INTO item_quotes (slug, platform, revision, updated_at, quote_json, item_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(slug, platform) DO UPDATE SET
       revision = excluded.revision,
       updated_at = excluded.updated_at,
       quote_json = excluded.quote_json,
       item_json = excluded.item_json`,
  );
  const listPlatformQuotesStmt = db.prepare(
    'SELECT slug, revision, updated_at AS updatedAt, item_json AS itemJson FROM item_quotes WHERE platform = ? ORDER BY slug ASC',
  );
  const listDeltaQuotesStmt = db.prepare(
    'SELECT slug, revision, updated_at AS updatedAt, item_json AS itemJson FROM item_quotes WHERE platform = ? AND revision > ? ORDER BY slug ASC',
  );
  const countPlatformQuotesStmt = db.prepare(
    'SELECT COUNT(*) AS total, SUM(CASE WHEN updated_at >= ? THEN 1 ELSE 0 END) AS fresh FROM item_quotes WHERE platform = ?',
  );
  const upsertPollScheduleStmt = db.prepare(
    `INSERT INTO poll_schedule (slug, platform, tier, next_due_ms, last_price)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(slug, platform) DO UPDATE SET
       tier = MIN(poll_schedule.tier, excluded.tier),
       next_due_ms = excluded.next_due_ms,
       last_price = COALESCE(excluded.last_price, poll_schedule.last_price)`,
  );
  const nextDuePollStmt = db.prepare(
    'SELECT slug, platform, tier, last_price AS lastPrice FROM poll_schedule WHERE next_due_ms <= ? ORDER BY tier ASC, next_due_ms ASC LIMIT 1',
  );
  const upsertCatalogMetaStmt = db.prepare(
    `INSERT INTO catalog_meta (slug, max_rank, has_intact)
     VALUES (?, ?, ?)
     ON CONFLICT(slug) DO UPDATE SET
       max_rank = excluded.max_rank,
       has_intact = excluded.has_intact`,
  );
  const getCatalogMetaStmt = db.prepare(
    'SELECT max_rank AS maxRank, has_intact AS hasIntact FROM catalog_meta WHERE slug = ?',
  );

  const checkPqcReplayAndDecrypt = (envelopeObj, expectedPurpose, expectedToken) => {
    if (typeof expectedPurpose !== 'string' || !expectedPurpose.trim()) {
      const err = new Error('Expected PQC purpose is required');
      err.statusCode = 401;
      throw err;
    }
    const inner = decapsulatePqcEnvelope(envelopeObj, pqcKeyring);
    if (!inner || typeof inner !== 'object') {
      const err = new Error('Invalid PQC inner payload');
      err.statusCode = 401;
      throw err;
    }
    if (typeof inner.purpose !== 'string' || inner.purpose !== expectedPurpose) {
      const err = new Error('PQC envelope purpose mismatch');
      err.statusCode = 401;
      throw err;
    }
    const nowMs = nowFn();
    const tsMs = Number(inner.tsMs);
    if (!Number.isFinite(tsMs) || Math.abs(nowMs - tsMs) > 120_000) {
      const err = new Error('PQC envelope timestamp out of window');
      err.statusCode = 401;
      throw err;
    }
    const jti = typeof inner.jti === 'string' ? inner.jti.trim() : '';
    if (jti.length < 16 || jti.length > 96 || /[\x00-\x20\x7f]/.test(jti)) {
      const err = new Error('Invalid PQC envelope jti');
      err.statusCode = 401;
      throw err;
    }
    const providedAuthKey = typeof inner.authKey === 'string' ? inner.authKey.trim() : '';
    const allowedTokens = Array.isArray(expectedToken) ? expectedToken : [expectedToken];
    const authorized = allowedTokens.some(
      tok => typeof tok === 'string' && tok.length > 0 && constantTimeTokenEquals(providedAuthKey, tok),
    );
    if (!authorized) {
      const err = new Error('Unauthorized PQC authKey');
      err.statusCode = 401;
      throw err;
    }
    for (const [seenKey, seenTs] of seenPqcJti.entries()) {
      if (nowMs - seenTs > 240_000) {
        seenPqcJti.delete(seenKey);
      } else {
        break;
      }
    }
    if (seenPqcJti.has(jti)) {
      const err = new Error('Replayed PQC envelope');
      err.statusCode = 401;
      throw err;
    }
    if (seenPqcJti.size >= maxSeenPqcJti) {
      const err = new Error('PQC replay protection cache saturated; retry shortly');
      err.statusCode = 503;
      throw err;
    }
    seenPqcJti.set(jti, nowMs);
    return inner;
  };

  const extractHeaderPqcAuthKey = (req, expectedPurpose, expectedToken) => {
    const rawHeader = req.headers['x-tl-pqc-envelope'];
    if (rawHeader === undefined) return null;
    if (typeof rawHeader !== 'string' || !rawHeader.trim()) return '';
    try {
      const envJson = JSON.parse(Buffer.from(rawHeader.trim(), 'base64').toString('utf8'));
      const inner = checkPqcReplayAndDecrypt(envJson, expectedPurpose, expectedToken);
      return typeof inner.authKey === 'string' ? inner.authKey.trim() : '';
    } catch (err) {
      if (err?.statusCode === 503 || err?.statusCode === 429) {
        throw err;
      }
      return '';
    }
  };

  const checkReadAuth = (req, preverifiedAuthKey = null) => {
    if (!readToken) {
      if (preverifiedAuthKey !== null) {
        return Boolean(preverifiedAuthKey);
      }
      if (req.headers['x-tl-pqc-envelope'] !== undefined) {
        const pqcKey = extractHeaderPqcAuthKey(req, 'feed-read', contributeToken);
        return Boolean(pqcKey);
      }
      return true;
    }
    const pqcKey = preverifiedAuthKey ?? extractHeaderPqcAuthKey(req, 'feed-read', readToken);
    if (pqcKey !== null) {
      return constantTimeTokenEquals(pqcKey, readToken);
    }
    return isAuthorizedBearer(req.headers.authorization, readToken);
  };

  const checkContributeAuth = (req, preverifiedAuthKey = null) => {
    if (!contributeToken) return false;
    const pqcKey = preverifiedAuthKey ?? extractHeaderPqcAuthKey(req, 'feed-contribute', contributeToken);
    if (pqcKey !== null) {
      return constantTimeTokenEquals(pqcKey, contributeToken);
    }
    return isAuthorizedBearer(req.headers.authorization, contributeToken);
  };

  const pruneOldTicksIfNeeded = nowMs => {
    if (nowMs - lastTickPruneMs < 3_600_000) return;
    lastTickPruneMs = nowMs;
    try {
      const cutoff = new Date(nowMs - 365 * 86_400_000).toISOString();
      db.prepare('DELETE FROM item_ticks WHERE ts < ?').run(cutoff);
      db.prepare(
        'DELETE FROM item_ticks WHERE id NOT IN (SELECT id FROM item_ticks ORDER BY id DESC LIMIT 200000)',
      ).run();
    } catch {
      // non-fatal maintenance cleanup
    }
  };

  const ingestCalculatedQuote = ({ slug, platform, quote, ordersForTicks = [], tsIso, sourceKind }) => {
    const existingRow = getQuoteStmt.get(slug, platform);
    if (existingRow) {
      const existingAgeMs = Date.parse(tsIso) - Date.parse(existingRow.updatedAt);
      let existingQuote = null;
      try {
        existingQuote = JSON.parse(existingRow.quoteJson);
      } catch {
        existingQuote = null;
      }
      if (sourceKind === 'contribute' && Number.isFinite(existingAgeMs) && existingAgeMs < 45_000) {
        return { accepted: false, reason: 'recent_fresh_quote' };
      }
      // Anti-poisoning guard against isolated single-sample outliers overriding healthy liquid quotes
      const prevPrice = Number(existingQuote?.price);
      const prevCount = Number(existingQuote?.sampleCount ?? 0);
      const nextPrice = Number(quote?.price);
      const nextCount = Number(quote?.sampleCount ?? 0);
      if (
        sourceKind === 'contribute' &&
        Number.isFinite(prevPrice) &&
        prevPrice > 0 &&
        prevCount >= 3 &&
        Number.isFinite(existingAgeMs) &&
        existingAgeMs < 1_800_000 &&
        Number.isFinite(nextPrice) &&
        nextPrice > 0 &&
        nextCount <= 1
      ) {
        const ratio = Math.max(nextPrice / prevPrice, prevPrice / nextPrice);
        const diff = Math.abs(nextPrice - prevPrice);
        if (ratio >= 3.2 && diff >= 15) {
          return { accepted: false, reason: 'outlier_guard' };
        }
      }
    }

    const ducatMeta = getDucatMetaStmt.get(slug);
    const medianPlat = quote.fairPrice ?? quote.price;
    const lowestAsk = quote.minimumSell;
    const highestBid = quote.credibleTopBid ?? quote.maximumBuy;
    const spread =
      lowestAsk !== null && highestBid !== null ? Number((lowestAsk - highestBid).toFixed(2)) : null;

    const itemEntry = {
      slug,
      name: ducatMeta?.name ?? slug,
      ducats: ducatMeta?.ducats ?? null,
      medianPlat,
      meanPlat: quote.price,
      lowestAsk,
      highestBid,
      spread,
      sellCount: quote.sampleCount ?? 0,
      buyCount: highestBid !== null ? 1 : 0,
      outliersRemoved: 0,
      manipulationRisk: quote.confidence === 'high' ? 'low' : quote.confidence === 'medium' ? 'medium' : 'high',
      updatedAt: tsIso,
      quote,
    };

    currentRevision += 1;
    if (!minTrackedRevision.has(platform)) {
      minTrackedRevision.set(platform, Math.max(0, currentRevision - 1));
    }
    upsertQuoteStmt.run(
      slug,
      platform,
      currentRevision,
      tsIso,
      JSON.stringify(quote),
      JSON.stringify(itemEntry),
    );
    snapshotCache.delete(platform);

    for (const o of ordersForTicks) {
      if (o && Number.isFinite(o.platinum) && o.platinum > 0) {
        insertTickStmt.run(slug, o.orderType, o.platinum, o.quantity ?? 1, tsIso);
      }
    }

    return { accepted: true, revision: currentRevision, price: quote.price };
  };

  const buildPlatformSnapshotBundle = platform => {
    const cached = snapshotCache.get(platform);
    if (cached && cached.revision === currentRevision) {
      return cached;
    }
    const rows = listPlatformQuotesStmt.all(platform);
    const items = {};
    const arbCandidates = [];
    let maxRev = 0;
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.itemJson);
        items[row.slug] = parsed;
        if (row.revision > maxRev) maxRev = row.revision;
        if (parsed.ducats && parsed.ducats >= 15 && Number.isFinite(parsed.medianPlat) && parsed.medianPlat > 0) {
          arbCandidates.push({
            slug: row.slug,
            name: parsed.name ?? row.slug,
            ducats: parsed.ducats,
            medianPlat: parsed.medianPlat,
            volume: Math.max(1, parsed.sellCount || 1),
          });
        }
      } catch {
        // ignore corrupted row
      }
    }
    const nowIso = new Date(nowFn()).toISOString();
    const rev = maxRev || currentRevision;
    const payload = {
      schemaVersion: 2,
      revision: rev,
      instanceId,
      minTrackedRevision: minTrackedRevision.get(platform) ?? 0,
      platform,
      algorithm: 'median-online-sell-v1',
      source: 'tennoledger-market-edge-v2',
      generatedAt: nowIso,
      itemCount: Object.keys(items).length,
      items,
      ducatArbitrage: rankDucatArbitrage(arbCandidates, { minDucats: 15, maxPlat: 500, limit: 50 }),
      pqc: signFeedPayloadPqc(
        { platform, revision: rev, generatedAt: nowIso, items },
        pqcKeyring,
      ),
    };
    const jsonBuf = Buffer.from(JSON.stringify(payload) + '\n', 'utf8');
    const gzBuf = gzipSync(jsonBuf, { level: 6 });
    const etag = `"rev-${payload.revision}-${createHash('sha256').update(gzBuf).digest('hex').slice(0, 16)}"`;
    const bundle = { revision: currentRevision, payload, gzBuf, etag };
    snapshotCache.set(platform, bundle);
    return bundle;
  };

  const respond = (req, res, startedAt, status, body, extraHeaders = {}) => {
    if (!res.writableEnded) {
      const corsHeaders = corsOrigin
        ? {
            'Access-Control-Allow-Origin': corsOrigin,
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers':
              'Content-Type, Authorization, If-None-Match, X-TL-PQC-Envelope',
            'Access-Control-Expose-Headers': 'ETag',
          }
        : {};
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        ...corsHeaders,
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

  const requestListener = async (req, res) => {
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
          const ordersBySlug = new Map();
          for (const order of orders) {
            insertTickStmt.run(
              order.slug,
              order.orderType,
              order.platinum,
              order.quantity,
              order.ts,
            );
            const bucket = ordersBySlug.get(order.slug) ?? [];
            bucket.push(order);
            ordersBySlug.set(order.slug, bucket);
          }
          let ducatUpserts = 0;
          for (const entry of ducatEntries) {
            const slug = normalizeSlug(entry?.slug);
            const ducats = parsePositiveInt(entry?.ducats, 0, { min: 1, max: 500 });
            if (!slug || !ducats) continue;
            upsertDucatStmt.run(slug, String(entry.name || slug).slice(0, 120), ducats);
            ducatUpserts += 1;
          }
          const platform = normalizePlatform(body.platform || 'pc') || 'pc';
          const tsIso = new Date(nowFn()).toISOString();
          for (const [slug, slugOrders] of ordersBySlug.entries()) {
            const quote = calculateOrderbookQuote(slugOrders);
            ingestCalculatedQuote({
              slug,
              platform,
              quote,
              ordersForTicks: [],
              tsIso,
              sourceKind: 'admin_ingest',
            });
          }
          db.exec('COMMIT');
          respond(req, res, startedAt, 201, {
            ok: true,
            ingestedOrders: orders.length,
            ducatUpserts,
            revision: currentRevision,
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

      if (req.method === 'GET' && url.pathname === '/api/v1/feed/pqc-keys') {
        respond(req, res, startedAt, 200, {
          ok: true,
          service: 'market-edge',
          readAuthRequired: Boolean(readToken),
          contributeAuthRequired: Boolean(contributeToken),
          pqc: pqcPublicIdentity,
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/feed/status') {
        const expectedStatusTokens = readToken ? [readToken] : contributeToken ? [contributeToken] : [];
        const pqcHeaderKey = extractHeaderPqcAuthKey(req, 'feed-read', expectedStatusTokens);
        if (!checkReadAuth(req, pqcHeaderKey)) {
          const authRate = authFailLimiter.allow(ip, nowFn());
          respond(
            req,
            res,
            startedAt,
            authRate.allowed ? 401 : 429,
            {
              ok: false,
              error: authRate.allowed ? 'Unauthorized' : 'Too many auth failures',
              pqc: pqcPublicIdentity,
            },
            authRate.allowed ? {} : { 'Retry-After': String(authRate.retryAfterSec) },
          );
          return;
        }
        const platform = normalizePlatform(url.searchParams.get('platform') || 'pc');
        if (!platform) {
          respond(req, res, startedAt, 400, { ok: false, error: 'Invalid platform' });
          return;
        }
        lastClientActivityMs = nowFn();
        const hasAuthAttempt =
          pqcHeaderKey !== null ||
          (typeof req.headers.authorization === 'string' &&
            req.headers.authorization.startsWith('Bearer '));
        let canContribute = false;
        if (hasAuthAttempt) {
          if (checkContributeAuth(req, pqcHeaderKey)) {
            canContribute = true;
          } else if (!readToken) {
            const authRate = authFailLimiter.allow(ip, nowFn());
            if (!authRate.allowed) {
              respond(
                req,
                res,
                startedAt,
                429,
                { ok: false, error: 'Too many auth failures' },
                { 'Retry-After': String(authRate.retryAfterSec) },
              );
              return;
            }
          }
        }
        const freshCutoff = new Date(nowFn() - 3600_000).toISOString();
        const stats = countPlatformQuotesStmt.get(freshCutoff, platform) ?? { total: 0, fresh: 0 };
        respond(req, res, startedAt, 200, {
          ok: true,
          service: 'market-edge',
          schemaVersion: 2,
          platform,
          revision: currentRevision,
          minTrackedRevision: minTrackedRevision.get(platform) ?? 0,
          instanceId,
          itemCount: Number(stats.total ?? 0),
          freshCount: Number(stats.fresh ?? 0),
          readAuthRequired: Boolean(readToken),
          contributeAuthRequired: Boolean(contributeToken),
          canContribute,
          pollerEnabled: enablePoller,
          pqc: pqcPublicIdentity,
          generatedAt: new Date(nowFn()).toISOString(),
        });
        return;
      }

      if (
        req.method === 'GET' &&
        (url.pathname === '/api/v1/feed/snapshot.json.gz' || url.pathname === '/api/v1/feed/snapshot')
      ) {
        if (!checkReadAuth(req)) {
          const authRate = authFailLimiter.allow(ip, nowFn());
          respond(
            req,
            res,
            startedAt,
            authRate.allowed ? 401 : 429,
            { ok: false, error: authRate.allowed ? 'Unauthorized' : 'Too many auth failures' },
            authRate.allowed ? {} : { 'Retry-After': String(authRate.retryAfterSec) },
          );
          return;
        }
        const platform = normalizePlatform(url.searchParams.get('platform') || 'pc');
        if (!platform) {
          respond(req, res, startedAt, 400, { ok: false, error: 'Invalid platform' });
          return;
        }
        lastClientActivityMs = nowFn();
        const bundle = buildPlatformSnapshotBundle(platform);
        const ifNoneMatch = String(req.headers['if-none-match'] ?? '').trim();
        if (ifNoneMatch && ifNoneMatch === bundle.etag) {
          respond(req, res, startedAt, 304, null, { ETag: bundle.etag });
          return;
        }
        if (url.pathname.endsWith('.gz')) {
          if (!res.writableEnded) {
            const gzCorsHeaders = corsOrigin
              ? { 'Access-Control-Allow-Origin': corsOrigin, 'Access-Control-Expose-Headers': 'ETag' }
              : {};
            const cacheControl = readToken ? 'private, no-store' : 'public, max-age=30';
            const varyHeader = readToken ? { Vary: 'Authorization, X-TL-PQC-Envelope' } : {};
            res.writeHead(200, {
              'Content-Type': 'application/gzip',
              'Content-Length': String(bundle.gzBuf.length),
              ETag: bundle.etag,
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': cacheControl,
              ...varyHeader,
              ...gzCorsHeaders,
            });
            res.end(bundle.gzBuf);
          }
          if (typeof logger === 'function') {
            logger({
              ts: new Date(nowFn()).toISOString(),
              level: 'info',
              service: 'market-edge',
              method: req.method,
              path: req.url,
              status: 200,
              durationMs: Math.max(0, nowFn() - startedAt),
            });
          }
          return;
        }
        respond(req, res, startedAt, 200, bundle.payload, { ETag: bundle.etag });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/feed/delta') {
        if (!checkReadAuth(req)) {
          const authRate = authFailLimiter.allow(ip, nowFn());
          respond(
            req,
            res,
            startedAt,
            authRate.allowed ? 401 : 429,
            { ok: false, error: authRate.allowed ? 'Unauthorized' : 'Too many auth failures' },
            authRate.allowed ? {} : { 'Retry-After': String(authRate.retryAfterSec) },
          );
          return;
        }
        const platform = normalizePlatform(url.searchParams.get('platform') || 'pc');
        if (!platform) {
          respond(req, res, startedAt, 400, { ok: false, error: 'Invalid platform' });
          return;
        }
        lastClientActivityMs = nowFn();
        const sinceRaw = url.searchParams.get('since');
        const since = parsePositiveInt(sinceRaw, 0, { min: 0, max: Number.MAX_SAFE_INTEGER });
        const clientPqcKeyId = String(url.searchParams.get('pqcKeyId') ?? '').trim();
        const clientInstanceId = String(url.searchParams.get('instanceId') ?? '').trim();
        const platformMinRev = minTrackedRevision.get(platform) ?? 0;
        const pqcMismatch = Boolean(clientPqcKeyId && clientPqcKeyId !== pqcPublicIdentity.keyId);
        const instanceMismatch = Boolean(clientInstanceId && clientInstanceId !== instanceId);
        const belowMinTracked = platformMinRev > 0 && since < platformMinRev;
        const staleAboveHead = since > currentRevision;
        if (since <= 0 || staleAboveHead || belowMinTracked || pqcMismatch || instanceMismatch) {
          const generatedAt = new Date(nowFn()).toISOString();
          respond(req, res, startedAt, 200, {
            ok: true,
            schemaVersion: 2,
            platform,
            fromRevision: since,
            revision: currentRevision,
            minTrackedRevision: platformMinRev,
            instanceId,
            fullResetRequired:
              currentRevision > 0 ||
              staleAboveHead ||
              belowMinTracked ||
              pqcMismatch ||
              instanceMismatch,
            itemCount: 0,
            generatedAt,
            items: {},
            pqc: signFeedPayloadPqc(
              { platform, revision: currentRevision, generatedAt, items: {} },
              pqcKeyring,
            ),
          });
          return;
        }
        const rows = listDeltaQuotesStmt.all(platform, since);
        const items = {};
        for (const row of rows) {
          try {
            items[row.slug] = JSON.parse(row.itemJson);
          } catch {
            // ignore corrupted row
          }
        }
        const generatedAt = new Date(nowFn()).toISOString();
        respond(req, res, startedAt, 200, {
          ok: true,
          schemaVersion: 2,
          platform,
          fromRevision: since,
          revision: currentRevision,
          minTrackedRevision: platformMinRev,
          instanceId,
          fullResetRequired: false,
          itemCount: Object.keys(items).length,
          generatedAt,
          items,
          pqc: signFeedPayloadPqc(
            { platform, revision: currentRevision, generatedAt, items },
            pqcKeyring,
          ),
        });
        return;
      }

      const scheduleObservationHints = (platform, rawList) => {
        const list = rawList.slice(0, 50);
        if (list.length === 0) {
          const err = new Error('slugs array is required');
          err.statusCode = 400;
          throw err;
        }
        let queued = 0;
        let rejected = 0;
        const nowMs = nowFn();
        lastClientActivityMs = nowMs;

        db.exec('BEGIN IMMEDIATE');
        try {
          const seen = new Set();
          for (const entry of list) {
            const slug = normalizeSlug(typeof entry === 'string' ? entry : entry?.slug);
            if (!slug || seen.has(slug)) {
              rejected += 1;
              continue;
            }
            seen.add(slug);
            const existingRow = getQuoteStmt.get(slug, platform);
            const existingAgeMs = existingRow ? nowMs - Date.parse(existingRow.updatedAt) : Infinity;
            if (Number.isFinite(existingAgeMs) && existingAgeMs < 120_000) {
              rejected += 1;
              continue;
            }
            upsertPollScheduleStmt.run(slug, platform, 0, nowMs, null);
            queued += 1;
          }
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        return { queued, rejected };
      };

      if (req.method === 'POST' && url.pathname === '/api/v1/feed/pqc-observations') {
        if (!contributeToken) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const body = await readJsonBody(req, 64 * 1024);
        const envelopeObj = body?.envelope && typeof body.envelope === 'object' ? body.envelope : body;
        let inner;
        try {
          inner = checkPqcReplayAndDecrypt(envelopeObj, 'feed-contribute', contributeToken);
        } catch (err) {
          if (err?.statusCode === 503 || err?.statusCode === 429) {
            respond(
              req,
              res,
              startedAt,
              err.statusCode,
              { ok: false, error: err.message },
              { 'Retry-After': '5' },
            );
            return;
          }
          const authRate = authFailLimiter.allow(ip, nowFn());
          respond(
            req,
            res,
            startedAt,
            authRate.allowed ? 401 : 429,
            { ok: false, error: authRate.allowed ? 'Invalid PQC envelope' : 'Too many auth failures' },
            authRate.allowed ? {} : { 'Retry-After': String(authRate.retryAfterSec) },
          );
          return;
        }
        const platform = normalizePlatform(inner.platform || 'pc');
        if (!platform) {
          respond(req, res, startedAt, 400, { ok: false, error: 'Invalid platform' });
          return;
        }
        const rawList = Array.isArray(inner.slugs) ? inner.slugs : [];
        const { queued, rejected } = scheduleObservationHints(platform, rawList);
        respond(req, res, startedAt, 202, {
          ok: true,
          pqcProtected: true,
          queued,
          accepted: queued,
          rejected,
          revision: currentRevision,
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/feed/observations') {
        if (!checkContributeAuth(req)) {
          const authRate = authFailLimiter.allow(ip, nowFn());
          respond(
            req,
            res,
            startedAt,
            authRate.allowed ? 401 : 429,
            { ok: false, error: authRate.allowed ? 'Unauthorized' : 'Too many auth failures' },
            authRate.allowed ? {} : { 'Retry-After': String(authRate.retryAfterSec) },
          );
          return;
        }
        const body = await readJsonBody(req, 64 * 1024);
        const platform = normalizePlatform(body?.platform || 'pc');
        if (!platform) {
          respond(req, res, startedAt, 400, { ok: false, error: 'Invalid platform' });
          return;
        }
        const rawList = Array.isArray(body?.slugs)
          ? body.slugs.map(s => ({ slug: s }))
          : Array.isArray(body?.observations)
            ? body.observations
            : [];
        const { queued, rejected } = scheduleObservationHints(platform, rawList);
        respond(req, res, startedAt, 202, {
          ok: true,
          queued,
          accepted: queued,
          rejected,
          revision: currentRevision,
        });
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
      const status =
        err?.statusCode === 413 ||
        err?.statusCode === 400 ||
        err?.statusCode === 429 ||
        err?.statusCode === 503
          ? err.statusCode
          : 500;
      const extraHeaders = status === 503 || status === 429 ? { 'Retry-After': '5' } : {};
      respond(
        req,
        res,
        startedAt,
        status,
        {
          ok: false,
          error: status < 500 || status === 503 ? err.message : 'Internal server error',
        },
        extraHeaders,
      );
    }
  };

  const server = isTlsEnabled
    ? https.createServer(
        {
          cert: tlsCertPem,
          key: tlsKeyPem,
          minVersion: 'TLSv1.3',
        },
        requestListener,
      )
    : http.createServer(requestListener);
  server.tlsEnabled = isTlsEnabled;

  let pollerStopped = false;
  let pollerTimer = null;

  const startAdaptivePoller = () => {
    if (!enablePoller || typeof fetchImpl !== 'function') return;
    let catalogInitialized = false;
    let backoffUntilMs = 0;

    const step = async () => {
      if (pollerStopped) return;
      const nowMs = nowFn();
      pruneOldTicksIfNeeded(nowMs);
      if (nowMs - lastClientActivityMs > idlePauseMs) {
        pollerTimer = setTimeout(step, 5000);
        pollerTimer.unref?.();
        return;
      }
      if (nowMs < backoffUntilMs) {
        pollerTimer = setTimeout(step, Math.min(5000, backoffUntilMs - nowMs));
        pollerTimer.unref?.();
        return;
      }
      try {
        if (!catalogInitialized) {
          const catRes = await fetchImpl('https://api.warframe.market/v2/items', {
            headers: {
              'User-Agent': 'TennoLedger-MarketEdge/2.0 (self-hosted gentle cache)',
              Accept: 'application/json',
              Language: 'en',
            },
          });
          if (catRes.status === 429) {
            const retrySec = Number(catRes.headers?.get?.('retry-after') ?? 60) || 60;
            backoffUntilMs = nowFn() + retrySec * 1000;
          } else if (catRes.ok) {
            const catJson = await catRes.json();
            const items = Array.isArray(catJson?.data) ? catJson.data : [];
            if (items.length > 0) {
              db.exec('BEGIN IMMEDIATE');
              try {
                for (let i = 0; i < items.length; i += 1) {
                  const it = items[i];
                  const slug = normalizeSlug(it?.slug);
                  if (!slug) continue;
                  const ducats = parsePositiveInt(it?.ducats, 0, { min: 1, max: 500 });
                  const name = String(it?.i18n?.en?.name ?? slug).slice(0, 120);
                  if (ducats > 0) upsertDucatStmt.run(slug, name, ducats);
                  const maxRank = Number.isInteger(it?.maxRank) ? it.maxRank : null;
                  const hasIntact =
                    Array.isArray(it?.subtypes) &&
                    it.subtypes.some(s => String(s).trim().toLowerCase() === 'intact')
                      ? 1
                      : 0;
                  upsertCatalogMetaStmt.run(slug, maxRank, hasIntact);
                  const tier = classifyCatalogTier({ slug, tags: it?.tags, ducats });
                  // Stagger initial poll window gently across 60 minutes so startup never bursts WFM
                  const jitterMs = (i % 1200) * 3000;
                  for (const plat of pollPlatforms) {
                    upsertPollScheduleStmt.run(slug, plat, tier, nowMs + jitterMs, null);
                  }
                }
                db.exec('COMMIT');
                catalogInitialized = true;
              } catch (e) {
                db.exec('ROLLBACK');
                throw e;
              }
            }
          }
        } else {
          const job = nextDuePollStmt.get(nowMs);
          if (job) {
            const jobPlatform = normalizePlatform(job.platform || 'pc') || 'pc';
            const meta = getCatalogMetaStmt.get(job.slug);
            const params = new URLSearchParams();
            if (meta && meta.maxRank !== null && meta.maxRank !== undefined) {
              params.set('rank', '0');
            }
            if (meta && meta.hasIntact) {
              params.set('subtype', 'intact');
            }
            const qs = params.toString();
            const topRes = await fetchImpl(
              `https://api.warframe.market/v2/orders/item/${encodeURIComponent(job.slug)}/top${qs ? `?${qs}` : ''}`,
              {
                headers: {
                  'User-Agent': 'TennoLedger-MarketEdge/2.0 (self-hosted gentle cache)',
                  Accept: 'application/json',
                  Platform: jobPlatform,
                  Crossplay: 'true',
                  Language: 'en',
                },
              },
            );
            if (topRes.status === 429) {
              const retrySec = Number(topRes.headers?.get?.('retry-after') ?? 60) || 60;
              backoffUntilMs = nowFn() + retrySec * 1000;
            } else if (topRes.ok) {
              const topJson = await topRes.json();
              const quote = calculateOrderbookQuote(topJson?.data ?? {});
              const tsIso = new Date(nowFn()).toISOString();
              const prevPrice = job.lastPrice !== null && job.lastPrice !== undefined ? Number(job.lastPrice) : null;
              const priceChanged =
                prevPrice === null ||
                quote.price === null ||
                Math.abs(quote.price - prevPrice) >= Math.max(1, prevPrice * 0.03);
              const delaySec = nextAdaptivePollDelaySeconds(Number(job.tier ?? 2), priceChanged);
              db.exec('BEGIN IMMEDIATE');
              try {
                if (quote.price !== null || quote.maximumBuy !== null) {
                  ingestCalculatedQuote({
                    slug: job.slug,
                    platform: jobPlatform,
                    quote,
                    ordersForTicks:
                      quote.price !== null
                        ? [{ slug: job.slug, orderType: 'sell', platinum: quote.price, quantity: 1 }]
                        : [],
                    tsIso,
                    sourceKind: 'poller',
                  });
                }
                upsertPollScheduleStmt.run(
                  job.slug,
                  jobPlatform,
                  Number(job.tier ?? 2),
                  nowFn() + delaySec * 1000,
                  quote.price,
                );
                db.exec('COMMIT');
              } catch (e) {
                db.exec('ROLLBACK');
                throw e;
              }
            } else {
              upsertPollScheduleStmt.run(
                job.slug,
                jobPlatform,
                Number(job.tier ?? 2),
                nowFn() + 3600_000,
                job.lastPrice,
              );
            }
          }
        }
      } catch {
        // swallow transient network error and retry next tick
      }
      if (!pollerStopped) {
        pollerTimer = setTimeout(step, pollIntervalMs);
        pollerTimer.unref?.();
      }
    };

    pollerTimer = setTimeout(step, 50);
    pollerTimer.unref?.();
  };

  startAdaptivePoller();

  server.pqcPublicIdentity = pqcPublicIdentity;
  server.instanceId = instanceId;
  server.bootstrappedKeyInfo = bootstrappedKeyInfo ? { keyFilePath: bootstrappedKeyInfo.keyFilePath, created: bootstrappedKeyInfo.created } : null;
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.on('close', () => {
    pollerStopped = true;
    if (pollerTimer) clearTimeout(pollerTimer);
    try {
      db.close();
    } catch {
      // already closed
    }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const cliArgs = new Set(process.argv.slice(2));
  if (cliArgs.has('--generate-key')) {
    process.stdout.write(`${generateStrongFeedKey()}\n`);
    process.exit(0);
  }
  const resolvedDbPath = resolve(process.env.MARKET_DB_PATH ?? './data/market-edge.sqlite');
  const resolvedKeyPath = resolve(
    process.env.MARKET_KEY_FILE ?? join(dirname(resolvedDbPath), 'market-edge.key'),
  );
  if (cliArgs.has('--print-key')) {
    const explicitEnv = String(process.env.MARKET_CONTRIBUTE_TOKEN ?? '').trim();
    if (explicitEnv.length >= 32) {
      process.stdout.write(`${explicitEnv}\n`);
    } else {
      const info = loadOrBootstrapContributeKey(resolvedKeyPath);
      process.stdout.write(`${info.key}\n`);
    }
    process.exit(0);
  }
  const pairingIdx = process.argv.indexOf('--pairing-code');
  if (pairingIdx !== -1) {
    const targetUrl = String(process.argv[pairingIdx + 1] ?? '').trim();
    const caPathArg = String(process.argv[pairingIdx + 2] ?? '').trim();
    const explicitEnv = String(process.env.MARKET_CONTRIBUTE_TOKEN ?? '').trim();
    const authKey =
      explicitEnv.length >= 32 ? explicitEnv : loadOrBootstrapContributeKey(resolvedKeyPath).key;
    let caCertDer = null;
    if (caPathArg && existsSync(resolve(caPathArg))) {
      const x509 = new X509Certificate(readFileSync(resolve(caPathArg)));
      caCertDer = x509.raw;
    }
    process.stdout.write(`${encodePairingCode({ url: targetUrl, authKey, caCertDer })}\n`);
    process.exit(0);
  }

  const host = process.env.HOST ?? '127.0.0.1';
  const port = parsePositiveInt(process.env.PORT, 8791, { min: 1, max: 65535 });
  const server = createMarketEdgeServer({
    dbPath: resolvedDbPath,
    keyFilePath: resolvedKeyPath,
    autoBootstrapKey: true,
  });
  const shutdown = signal => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'market-edge', event: 'shutdown', signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  server.listen(port, host, () => {
    defaultLogger({
      ts: new Date().toISOString(),
      level: 'info',
      service: 'market-edge',
      event: 'listening',
      host,
      port,
      tls: Boolean(server.tlsEnabled),
      pqcKeyId: server.pqcPublicIdentity?.keyId,
      keyBootstrapped: Boolean(server.bootstrappedKeyInfo),
      keyFile: server.bootstrappedKeyInfo?.keyFilePath ?? null,
    });
  });
}
