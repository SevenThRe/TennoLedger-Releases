#!/usr/bin/env node
/**
 * Zero-cost static data feed builder for TennoLedger ($0 GitHub/GitLab Releases pipeline).
 *
 * Produces gzipped static snapshots + rolling 365-day OHLCV candles + hot-reload refpack deltas
 * without requiring any always-on server, database, or pay-as-you-go cloud account.
 *
 * Usage:
 *   node tools/build-static-data-feed.mjs --mode=all --out dist-feed \
 *     [--prev-history prev/market-history.json.gz] \
 *     [--prev-refpack prev/refpack-snapshot.json.gz] \
 *     [--fixture path/to/fixture.json] [--max-items 120] [--delay-ms 420]
 */
import { createHash, createPrivateKey, createPublicKey, sign as cryptoSign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

import {
  ML_DSA_65_RAW_PUB_BYTES,
  calculateOrderbookQuote,
  classifyCatalogTier,
  computeAntiManipulationStats,
  computePqcKeyId,
  normalizeWfmOrders,
  rankDucatArbitrage,
  signFeedPayloadPqc,
} from '../services/market-edge/model.mjs';
import {
  buildDeltaManifest,
  canonicalJson,
  computeCatalogDiff,
  signManifestPayload,
} from '../services/refpack-pipeline/model.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_USER_AGENT = 'TennoLedger-StaticDataFeed/1.0 (+https://github.com/SevenThRe/TennoLedger-Releases)';
const WFM_ITEMS_URL = 'https://api.warframe.market/v2/items';
const WFM_ORDERS_TOP_URL = (slug, meta = null) => {
  const base = `https://api.warframe.market/v2/orders/item/${encodeURIComponent(slug)}/top`;
  const params = new URLSearchParams();
  if (meta && meta.maxRank !== null && meta.maxRank !== undefined) {
    params.set('rank', '0');
  }
  if (meta && meta.hasIntact) {
    params.set('subtype', 'intact');
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
};
const MAX_HISTORY_DAYS = 365;
const MAX_PREV_SNAPSHOT_ITEM_AGE_MS = 24 * 3_600_000;

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function readGzipJson(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  const raw = readFileSync(filePath);
  const text = filePath.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8');
  return JSON.parse(text);
}

function writeBufferAtomic(filePath, buf) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmpPath, buf);
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup errors
    }
    throw err;
  }
}

function encodeGzipJson(payload) {
  const jsonBuf = Buffer.from(JSON.stringify(payload) + '\n', 'utf8');
  const gzBuf = gzipSync(jsonBuf, { level: 9 });
  return { gzBuf, rawBytes: jsonBuf.length, gzBytes: gzBuf.length, sha256: sha256Buffer(gzBuf) };
}

export function writeGzipJson(filePath, payload) {
  const { gzBuf, rawBytes, gzBytes, sha256 } = encodeGzipJson(payload);
  writeBufferAtomic(filePath, gzBuf);
  return { rawBytes, gzBytes, sha256 };
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchJsonWithTimeout(url, { timeoutMs = 15_000, headers = {}, fetchImpl = globalThis.fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json',
        Platform: 'pc',
        Language: 'en',
        ...headers,
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} for ${url}`);
      err.status = res.status;
      throw err;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function parseOptionalFiniteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Pure rolling 365-day OHLCV merger: merges today's stabilized median quotes into prior daily candles
 * so historical charts accumulate indefinitely on static GitHub/GitLab Releases with zero database.
 */
export function mergeRollingMarketHistory(prevHistory, latestItems, nowIso) {
  const day = String(nowIso).slice(0, 10);
  const cutoffMs = Date.parse(nowIso) - MAX_HISTORY_DAYS * 86_400_000;
  const prevCandles =
    prevHistory && typeof prevHistory === 'object' && prevHistory.candles && typeof prevHistory.candles === 'object'
      ? prevHistory.candles
      : {};
  const nextCandles = {};

  for (const [slug, rows] of Object.entries(prevCandles)) {
    if (!Array.isArray(rows)) continue;
    const kept = rows.filter(r => r && typeof r.day === 'string' && Date.parse(`${r.day}T00:00:00Z`) >= cutoffMs);
    if (kept.length > 0) nextCandles[slug] = kept;
  }

  for (const [slug, item] of Object.entries(latestItems)) {
    const price = item?.medianPlat;
    if (!Number.isFinite(price) || price <= 0) continue;
    const vol = Number.isFinite(item?.sellCount) ? Math.max(1, Math.floor(item.sellCount)) : 1;
    const existing = [...(nextCandles[slug] ?? [])];
    const idx = existing.findIndex(r => r.day === day);
    if (idx >= 0) {
      const prev = existing[idx];
      const prevSamples =
        Number.isFinite(prev.samples) && prev.samples >= 1 ? Math.floor(prev.samples) : 1;
      existing[idx] = {
        day,
        open: prev.open,
        high: Number(Math.max(prev.high, price).toFixed(2)),
        low: Number(Math.min(prev.low, price).toFixed(2)),
        close: Number(price.toFixed(2)),
        median: Number((((prev.median * prevSamples) + price) / (prevSamples + 1)).toFixed(2)),
        volume: Math.max(prev.volume, vol),
        samples: prevSamples + 1,
      };
    } else {
      existing.push({
        day,
        open: Number(price.toFixed(2)),
        high: Number(price.toFixed(2)),
        low: Number(price.toFixed(2)),
        close: Number(price.toFixed(2)),
        median: Number(price.toFixed(2)),
        volume: vol,
        samples: 1,
      });
    }
    existing.sort((a, b) => a.day.localeCompare(b.day));
    nextCandles[slug] = existing.slice(-MAX_HISTORY_DAYS);
  }

  return {
    schemaVersion: 1,
    generatedAt: nowIso,
    retentionDays: MAX_HISTORY_DAYS,
    itemCount: Object.keys(nextCandles).length,
    candles: nextCandles,
  };
}

/**
 * Pure static market snapshot compiler from normalized WFM orders + optional item metadata + prior rolling snapshot.
 */
export function buildMarketStaticFeed({
  ordersBySlug,
  itemsMeta = {},
  prevHistory = null,
  prevSnapshot = null,
  nowIso = new Date().toISOString(),
}) {
  const items = {};
  const freshItems = {};
  const arbitrageCandidates = [];
  const nowMs = Date.parse(nowIso);

  if (prevSnapshot && typeof prevSnapshot === 'object' && prevSnapshot.items && typeof prevSnapshot.items === 'object') {
    for (const [slug, prevItem] of Object.entries(prevSnapshot.items)) {
      if (!prevItem || typeof prevItem !== 'object') continue;
      const updatedMs = Date.parse(prevItem.updatedAt ?? prevSnapshot.generatedAt ?? '');
      if (Number.isFinite(nowMs) && Number.isFinite(updatedMs) && nowMs - updatedMs <= MAX_PREV_SNAPSHOT_ITEM_AGE_MS) {
        items[slug] = prevItem;
      }
    }
  }

  for (const slug of Object.keys(ordersBySlug).sort()) {
    const rawOrders = ordersBySlug[slug];
    const normalized = normalizeWfmOrders(
      (Array.isArray(rawOrders) ? rawOrders : []).map(o => ({ ...o, slug: o.slug ?? slug })),
    );
    const sellPrices = normalized.filter(o => o.orderType === 'sell').map(o => o.platinum);
    const buyPrices = normalized.filter(o => o.orderType === 'buy').map(o => o.platinum);
    const sellStats = computeAntiManipulationStats(sellPrices);
    const buyStats = computeAntiManipulationStats(buyPrices);
    const quote = calculateOrderbookQuote(rawOrders);
    if (quote.price === null || !(quote.sampleCount > 0)) continue;

    const meta = itemsMeta[slug] ?? {};
    const medianPlat = quote.fairPrice ?? quote.price;
    const lowestAsk = quote.minimumSell;
    const highestBid = quote.credibleTopBid ?? quote.maximumBuy;
    const spread =
      lowestAsk !== null && highestBid !== null ? Number((lowestAsk - highestBid).toFixed(2)) : null;

    items[slug] = {
      slug,
      name: meta.name ?? items[slug]?.name ?? slug,
      ducats: parseOptionalFiniteNumber(meta.ducats) ?? parseOptionalFiniteNumber(items[slug]?.ducats),
      medianPlat,
      meanPlat: quote.price,
      lowestAsk,
      highestBid,
      spread,
      sellCount: quote.sampleCount,
      buyCount: buyPrices.length,
      outliersRemoved: sellStats.outliersRemoved,
      manipulationRisk: sellStats.manipulationRisk,
      updatedAt: nowIso,
      quote,
    };
    freshItems[slug] = items[slug];
  }

  for (const [slug, entry] of Object.entries(items)) {
    if (entry?.ducats && entry.ducats >= 15 && entry.medianPlat !== null && Number.isFinite(entry.medianPlat)) {
      arbitrageCandidates.push({
        slug,
        name: entry.name ?? slug,
        ducats: entry.ducats,
        medianPlat: entry.medianPlat,
        volume: Math.max(1, entry.sellCount || 1),
      });
    }
  }

  const ducatArbitrage = rankDucatArbitrage(arbitrageCandidates, {
    minDucats: 15,
    maxPlat: 500,
    limit: 50,
  });

  const revision = Number.isFinite(nowMs) && nowMs > 0 ? Math.floor(nowMs / 1000) : 1;
  const snapshot = {
    schemaVersion: 2,
    revision,
    platform: 'pc',
    algorithm: 'median-online-sell-v1',
    source: 'wfm-v2-static-feed',
    generatedAt: nowIso,
    itemCount: Object.keys(items).length,
    items,
    ducatArbitrage,
  };

  const history = mergeRollingMarketHistory(prevHistory, freshItems, nowIso);
  return { snapshot, history };
}

/**
 * Pure hot-reload reference pack snapshot + delta compiler.
 */
export function buildRefpackStaticFeed({
  catalogItems,
  prevSnapshot = null,
  channel = 'stable',
  source = 'merged',
  version,
  nowIso = new Date().toISOString(),
}) {
  const nextMap = {};
  for (const item of Array.isArray(catalogItems) ? catalogItems : []) {
    if (!item || typeof item !== 'object') continue;
    const key = String(item.id ?? item.uniqueName ?? item.slug ?? '').trim();
    if (!key) continue;
    nextMap[key] = {
      id: key,
      name: item.name ?? '',
      zh: item.zh ?? '',
      category: item.category ?? 'misc',
      prime: Boolean(item.prime),
      vaulted: item.vaulted ?? null,
      masteryReq: parseOptionalFiniteNumber(item.masteryReq) ?? 0,
      ducats: parseOptionalFiniteNumber(item.ducats),
    };
  }

  const prevMap =
    prevSnapshot && typeof prevSnapshot === 'object' && prevSnapshot.records && typeof prevSnapshot.records === 'object'
      ? prevSnapshot.records
      : {};
  const fromVersion =
    prevSnapshot && typeof prevSnapshot.version === 'string' ? prevSnapshot.version : null;
  const resolvedVersion = version || nowIso.slice(0, 10).replace(/-/g, '.') + '.' + nowIso.slice(11, 13);

  const diff = computeCatalogDiff(prevMap, nextMap);
  const snapshot = {
    schemaVersion: 1,
    version: resolvedVersion,
    generatedAt: nowIso,
    source,
    recordCount: Object.keys(nextMap).length,
    records: nextMap,
  };
  const delta = {
    schemaVersion: 1,
    fromVersion,
    toVersion: resolvedVersion,
    generatedAt: nowIso,
    counts: diff.counts,
    patch: diff.patch,
  };
  return { snapshot, delta, diff, fromVersion, version: resolvedVersion, channel, source };
}

function loadRequiredRelicSlugs() {
  const relicPath = path.join(ROOT, 'desktop', 'public', 'relic-catalog.json');
  if (!existsSync(relicPath)) return new Set();
  try {
    const parsed = JSON.parse(readFileSync(relicPath, 'utf8'));
    const out = new Set();
    for (const relic of Array.isArray(parsed?.items) ? parsed.items : []) {
      for (const reward of Array.isArray(relic?.rewards) ? relic.rewards : []) {
        if (typeof reward?.marketSlug === 'string' && reward.marketSlug) {
          out.add(reward.marketSlug);
        }
      }
    }
    return out;
  } catch {
    return new Set();
  }
}

function selectRotatingSlice(list, count, shardSlot) {
  if (count <= 0 || list.length === 0) return [];
  if (count >= list.length) return [...list];
  const offset = (Math.abs(shardSlot) * count) % list.length;
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push(list[(offset + i) % list.length]);
  }
  return out;
}

export async function fetchLiveWfmBatch({
  maxItems = 400,
  delayMs = 500,
  shardSlot = Math.floor(Date.now() / 3_600_000),
  fetchImpl = globalThis.fetch,
  logger = console,
} = {}) {
  const catalogResp = await fetchJsonWithTimeout(WFM_ITEMS_URL, { fetchImpl });
  const rawList = Array.isArray(catalogResp?.data) ? catalogResp.data : [];
  const requiredSlugs = loadRequiredRelicSlugs();
  const itemsMeta = {};
  const tier0 = [];
  const tier1 = [];
  const tier2 = [];

  for (const item of rawList) {
    const slug = String(item?.slug ?? '').trim();
    if (!slug) continue;
    const name = item?.i18n?.en?.name ?? slug;
    const ducats = parseOptionalFiniteNumber(item?.ducats);
    const tags = Array.isArray(item?.tags) ? item.tags : [];
    const maxRank = Number.isInteger(item?.maxRank) ? item.maxRank : null;
    const hasIntact =
      Array.isArray(item?.subtypes) &&
      item.subtypes.some(s => String(s).trim().toLowerCase() === 'intact');
    itemsMeta[slug] = { name, ducats, tags, maxRank, hasIntact };
    const tier = classifyCatalogTier({ slug, ducats, tags }, requiredSlugs);
    if (tier === 0) tier0.push(slug);
    else if (tier === 1) tier1.push(slug);
    else tier2.push(slug);
  }

  tier0.sort();
  tier1.sort();
  tier2.sort();

  const budget = Math.max(1, Math.min(maxItems, 900));
  const hotQuota = Math.min(tier0.length, Math.max(1, Math.floor(budget * 0.45)));
  const midQuota = Math.min(tier1.length, Math.max(0, Math.floor((budget - hotQuota) * 0.7)));
  const tailQuota = Math.min(tier2.length, Math.max(0, budget - hotQuota - midQuota));

  const selected = [
    ...selectRotatingSlice(tier0, hotQuota, shardSlot),
    ...selectRotatingSlice(tier1, midQuota, shardSlot),
    ...selectRotatingSlice(tier2, tailQuota, shardSlot),
  ];
  const ordersBySlug = {};
  let rateLimited = 0;

  for (let i = 0; i < selected.length; i++) {
    const slug = selected[i];
    if (i > 0 && delayMs > 0) await sleep(delayMs);
    try {
      const resp = await fetchJsonWithTimeout(WFM_ORDERS_TOP_URL(slug, itemsMeta[slug]), { fetchImpl });
      const sell = Array.isArray(resp?.data?.sell) ? resp.data.sell : [];
      const buy = Array.isArray(resp?.data?.buy) ? resp.data.buy : [];
      ordersBySlug[slug] = [
        ...sell.map((o, idx) => ({
          slug,
          platinum: o.platinum,
          quantity: o.quantity ?? 1,
          perTrade: o.perTrade ?? 1,
          rank: o.rank ?? null,
          subtype: o.subtype ?? null,
          charges: o.charges ?? null,
          amberStars: o.amberStars ?? null,
          cyanStars: o.cyanStars ?? null,
          visible: o.visible !== false,
          orderType: 'sell',
          type: 'sell',
          sellerId: o.user?.id ?? `s_${idx}`,
          userStatus: o.user?.status ?? 'ingame',
          ts: o.updatedAt ?? o.createdAt,
        })),
        ...buy.map((o, idx) => ({
          slug,
          platinum: o.platinum,
          quantity: o.quantity ?? 1,
          perTrade: o.perTrade ?? 1,
          rank: o.rank ?? null,
          subtype: o.subtype ?? null,
          charges: o.charges ?? null,
          amberStars: o.amberStars ?? null,
          cyanStars: o.cyanStars ?? null,
          visible: o.visible !== false,
          orderType: 'buy',
          type: 'buy',
          sellerId: o.user?.id ?? `b_${idx}`,
          userStatus: o.user?.status ?? 'ingame',
          ts: o.updatedAt ?? o.createdAt,
        })),
      ];
    } catch (err) {
      if (err && err.status === 429) {
        rateLimited += 1;
        if (rateLimited >= 3) break;
        await sleep(Math.max(2000, delayMs * 5));
      } else {
        logger?.warn?.(`[build-static-data-feed] WFM order fetch failed for ${slug}: ${err?.message ?? err}`);
      }
    }
  }

  return { ordersBySlug, itemsMeta, catalogList: rawList };
}

function loadLocalCatalogItems() {
  const catalogPath = path.join(ROOT, 'desktop', 'public', 'catalog.json');
  if (!existsSync(catalogPath)) return [];
  const parsed = JSON.parse(readFileSync(catalogPath, 'utf8'));
  return Array.isArray(parsed?.items) ? parsed.items : [];
}

function signManifestPayloadPqc(manifestObj, pqcSigningKeyPem) {
  const privKey = createPrivateKey(pqcSigningKeyPem);
  const pubSpki = createPublicKey(privKey).export({ type: 'spki', format: 'der' });
  const rawPub = Buffer.from(pubSpki).subarray(pubSpki.length - ML_DSA_65_RAW_PUB_BYTES);
  const keyId = computePqcKeyId(rawPub);
  const canonical = canonicalJson(manifestObj);
  const msg = Buffer.from(`TL-MANIFEST-PQC-V1|${canonical}`, 'utf8');
  const sig = cryptoSign(null, msg, privKey);
  return {
    alg: 'ML-DSA-65',
    keyId,
    dsaPublicKeyB64: rawPub.toString('base64'),
    signatureB64: sig.toString('base64'),
  };
}

export async function writeStaticFeedBundle({
  mode = 'all',
  outDir,
  prevSnapshotPath = null,
  prevHistoryPath = null,
  prevRefpackPath = null,
  fixturePath = null,
  maxItems = 400,
  delayMs = 500,
  signingKeyPem = process.env.DATA_FEED_SIGNING_KEY_PEM || '',
  pqcSigningKeyPem = process.env.DATA_FEED_PQC_SIGNING_KEY_PEM || '',
  nowIso = new Date().toISOString(),
  fetchImpl = globalThis.fetch,
  logger = console,
}) {
  if (mode !== 'all' && mode !== 'market' && mode !== 'refpack') {
    throw new Error(`Invalid static data feed mode: ${mode}`);
  }

  const checksums = [];
  const summary = { mode, generatedAt: nowIso, files: {} };
  const fixture = fixturePath ? JSON.parse(readFileSync(fixturePath, 'utf8')) : null;

  const includeMarket = mode === 'all' || mode === 'market';
  const includeRefpack = mode === 'all' || mode === 'refpack';

  let marketBuilt = null;
  if (includeMarket) {
    const liveBatch = !fixture
      ? await fetchLiveWfmBatch({ maxItems, delayMs, fetchImpl, logger })
      : null;
    const prevHistory = readGzipJson(prevHistoryPath);
    const prevMarketSnapshot = readGzipJson(prevSnapshotPath);
    marketBuilt = buildMarketStaticFeed({
      ordersBySlug: fixture?.ordersBySlug ?? liveBatch?.ordersBySlug ?? {},
      itemsMeta: fixture?.itemsMeta ?? liveBatch?.itemsMeta ?? {},
      prevHistory,
      prevSnapshot: prevMarketSnapshot,
      nowIso,
    });
    if (!fixture && marketBuilt.snapshot.itemCount === 0) {
      throw new Error('Empty live market snapshot: refusing to overwrite feed with 0 items');
    }
  }

  let refpackBuilt = null;
  if (includeRefpack) {
    const prevSnapshot = readGzipJson(prevRefpackPath);
    const catalogItems = fixture?.catalogItems ?? loadLocalCatalogItems();
    if (!Array.isArray(catalogItems) || catalogItems.length === 0) {
      throw new Error('Empty refpack catalog: refusing to overwrite feed with 0 catalog items');
    }
    refpackBuilt = buildRefpackStaticFeed({
      catalogItems,
      prevSnapshot,
      nowIso,
    });
    if (refpackBuilt.snapshot.recordCount === 0) {
      throw new Error('Empty refpack snapshot: refusing to overwrite feed with 0 valid records');
    }
  }

  // Build and sign every artifact in memory first so signing/serialization errors
  // never leave outDir partially overwritten.
  const pendingWrites = [];

  if (marketBuilt) {
    const { snapshot, history } = marketBuilt;
    if (pqcSigningKeyPem.trim()) {
      const privKey = createPrivateKey(pqcSigningKeyPem.trim());
      const pubSpki = createPublicKey(privKey).export({ type: 'spki', format: 'der' });
      const rawPub = Buffer.from(pubSpki).subarray(pubSpki.length - ML_DSA_65_RAW_PUB_BYTES);
      snapshot.pqc = signFeedPayloadPqc(
        {
          platform: snapshot.platform,
          revision: snapshot.revision,
          generatedAt: snapshot.generatedAt,
          items: snapshot.items,
        },
        {
          keyId: computePqcKeyId(rawPub),
          dsaPublicKeyB64: rawPub.toString('base64'),
          _dsaPrivKeyObj: privKey,
        },
      );
    }
    const snapEncoded = encodeGzipJson(snapshot);
    const histEncoded = encodeGzipJson(history);
    const snapInfo = { rawBytes: snapEncoded.rawBytes, gzBytes: snapEncoded.gzBytes, sha256: snapEncoded.sha256 };
    const histInfo = { rawBytes: histEncoded.rawBytes, gzBytes: histEncoded.gzBytes, sha256: histEncoded.sha256 };

    const marketManifest = {
      schemaVersion: 1,
      channel: 'stable',
      version: nowIso.slice(0, 10).replace(/-/g, '.') + '.' + nowIso.slice(11, 13),
      generatedAt: nowIso,
      itemCount: snapshot.itemCount,
      arbitrageCount: snapshot.ducatArbitrage.length,
      historyItemCount: history.itemCount,
      files: {
        snapshot: { file: 'market-snapshot.json.gz', ...snapInfo },
        history: { file: 'market-history.json.gz', ...histInfo },
      },
    };
    const marketEnvelope = {
      manifest: marketManifest,
      signature: signingKeyPem.trim()
        ? signManifestPayload(marketManifest, signingKeyPem.trim())
        : null,
      pqcSignature: pqcSigningKeyPem.trim()
        ? signManifestPayloadPqc(marketManifest, pqcSigningKeyPem.trim())
        : null,
    };
    const manifestBuf = Buffer.from(JSON.stringify(marketEnvelope, null, 2) + '\n', 'utf8');

    pendingWrites.push(['market-snapshot.json.gz', snapEncoded.gzBuf]);
    pendingWrites.push(['market-history.json.gz', histEncoded.gzBuf]);
    pendingWrites.push(['market-manifest.json', manifestBuf]);

    checksums.push([snapInfo.sha256, 'market-snapshot.json.gz']);
    checksums.push([histInfo.sha256, 'market-history.json.gz']);
    checksums.push([sha256Buffer(manifestBuf), 'market-manifest.json']);
    summary.files.market = { itemCount: snapshot.itemCount, historyItemCount: history.itemCount };
  }

  if (refpackBuilt) {
    const { snapshot, delta, diff, fromVersion, version, channel, source } = refpackBuilt;
    const snapEncoded = encodeGzipJson(snapshot);
    const deltaEncoded = encodeGzipJson(delta);
    const snapInfo = { rawBytes: snapEncoded.rawBytes, gzBytes: snapEncoded.gzBytes, sha256: snapEncoded.sha256 };
    const deltaInfo = { rawBytes: deltaEncoded.rawBytes, gzBytes: deltaEncoded.gzBytes, sha256: deltaEncoded.sha256 };
    const refManifest = buildDeltaManifest({
      channel,
      version,
      fromVersion,
      source,
      snapshotSha256: snapInfo.sha256,
      deltaSha256: deltaInfo.sha256,
      deltaByteSize: deltaInfo.gzBytes,
      counts: diff.counts,
      publishedAt: nowIso,
      deltaPath: 'refpack-delta.json.gz',
    });
    const refEnvelope = signingKeyPem.trim()
      ? {
          manifest: refManifest,
          signature: signManifestPayload(refManifest, signingKeyPem.trim()),
        }
      : { manifest: refManifest, signature: null };
    const manifestBuf = Buffer.from(JSON.stringify(refEnvelope, null, 2) + '\n', 'utf8');

    pendingWrites.push(['refpack-snapshot.json.gz', snapEncoded.gzBuf]);
    pendingWrites.push(['refpack-delta.json.gz', deltaEncoded.gzBuf]);
    pendingWrites.push(['refpack-manifest.json', manifestBuf]);

    checksums.push([snapInfo.sha256, 'refpack-snapshot.json.gz']);
    checksums.push([deltaInfo.sha256, 'refpack-delta.json.gz']);
    checksums.push([sha256Buffer(manifestBuf), 'refpack-manifest.json']);
    summary.files.refpack = {
      version,
      counts: diff.counts,
      snapshotBytes: snapInfo.gzBytes,
      deltaBytes: deltaInfo.gzBytes,
    };
  }

  checksums.sort((a, b) => a[1].localeCompare(b[1]));
  const sumsBuf = Buffer.from(checksums.map(([h, name]) => `${h}  ${name}`).join('\n') + '\n', 'utf8');
  pendingWrites.push(['DATA_SHA256SUMS.txt', sumsBuf]);

  mkdirSync(outDir, { recursive: true });
  for (const [name, buf] of pendingWrites) {
    writeBufferAtomic(path.join(outDir, name), buf);
  }
  return summary;
}

function parseDelayMs(raw, fallback = 420) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function parseArgs(argv) {
  const args = {
    mode: 'all',
    out: path.join(ROOT, 'builds', 'static-data-feed'),
    prevSnapshot: null,
    prevHistory: null,
    prevRefpack: null,
    fixture: null,
    maxItems: 400,
    delayMs: 420,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--mode=')) args.mode = token.slice(7);
    else if (token === '--mode' && argv[i + 1]) args.mode = argv[++i];
    else if (token.startsWith('--out=')) args.out = path.resolve(token.slice(6));
    else if (token === '--out' && argv[i + 1]) args.out = path.resolve(argv[++i]);
    else if (token.startsWith('--prev-snapshot=')) args.prevSnapshot = path.resolve(token.slice(16));
    else if (token === '--prev-snapshot' && argv[i + 1]) args.prevSnapshot = path.resolve(argv[++i]);
    else if (token.startsWith('--prev-history=')) args.prevHistory = path.resolve(token.slice(15));
    else if (token === '--prev-history' && argv[i + 1]) args.prevHistory = path.resolve(argv[++i]);
    else if (token.startsWith('--prev-refpack=')) args.prevRefpack = path.resolve(token.slice(15));
    else if (token === '--prev-refpack' && argv[i + 1]) args.prevRefpack = path.resolve(argv[++i]);
    else if (token.startsWith('--fixture=')) args.fixture = path.resolve(token.slice(10));
    else if (token === '--fixture' && argv[i + 1]) args.fixture = path.resolve(argv[++i]);
    else if (token.startsWith('--max-items=')) args.maxItems = Number(token.slice(12)) || 400;
    else if (token === '--max-items' && argv[i + 1]) args.maxItems = Number(argv[++i]) || 400;
    else if (token.startsWith('--delay-ms=')) args.delayMs = parseDelayMs(token.slice(11), 420);
    else if (token === '--delay-ms' && argv[i + 1] !== undefined) args.delayMs = parseDelayMs(argv[++i], 420);
  }
  return args;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const result = await writeStaticFeedBundle({
    mode: args.mode,
    outDir: args.out,
    prevSnapshotPath: args.prevSnapshot,
    prevHistoryPath: args.prevHistory,
    prevRefpackPath: args.prevRefpack,
    fixturePath: args.fixture,
    maxItems: args.maxItems,
    delayMs: args.delayMs,
  });
  console.log(JSON.stringify(result, null, 2));
}
