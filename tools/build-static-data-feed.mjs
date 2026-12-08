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
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

import {
  computeAntiManipulationStats,
  normalizeWfmOrders,
  rankDucatArbitrage,
} from '../services/market-edge/model.mjs';
import {
  buildDeltaManifest,
  computeCatalogDiff,
  signManifestPayload,
} from '../services/refpack-pipeline/model.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_USER_AGENT = 'TennoLedger-StaticDataFeed/1.0 (+https://github.com/SevenThRe/TennoLedger-Releases)';
const WFM_ITEMS_URL = 'https://api.warframe.market/v2/items';
const WFM_ORDERS_TOP_URL = slug => `https://api.warframe.market/v2/orders/item/${encodeURIComponent(slug)}/top`;
const MAX_HISTORY_DAYS = 365;

function sha256Buffer(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function readGzipJson(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  const raw = readFileSync(filePath);
  const text = filePath.endsWith('.gz') ? gunzipSync(raw).toString('utf8') : raw.toString('utf8');
  return JSON.parse(text);
}

export function writeGzipJson(filePath, payload) {
  const jsonBuf = Buffer.from(JSON.stringify(payload) + '\n', 'utf8');
  const gzBuf = gzipSync(jsonBuf, { level: 9 });
  writeFileSync(filePath, gzBuf);
  return { rawBytes: jsonBuf.length, gzBytes: gzBuf.length, sha256: sha256Buffer(gzBuf) };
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
 * Pure static market snapshot compiler from normalized WFM orders + optional item metadata.
 */
export function buildMarketStaticFeed({ ordersBySlug, itemsMeta = {}, prevHistory = null, nowIso = new Date().toISOString() }) {
  const items = {};
  const arbitrageCandidates = [];

  for (const slug of Object.keys(ordersBySlug).sort()) {
    const rawOrders = ordersBySlug[slug];
    const normalized = normalizeWfmOrders(
      (Array.isArray(rawOrders) ? rawOrders : []).map(o => ({ ...o, slug: o.slug ?? slug })),
    );
    const sellPrices = normalized.filter(o => o.orderType === 'sell').map(o => o.platinum);
    const buyPrices = normalized.filter(o => o.orderType === 'buy').map(o => o.platinum);
    const sellStats = computeAntiManipulationStats(sellPrices);
    const buyStats = computeAntiManipulationStats(buyPrices);
    if (sellStats.median === null && buyStats.median === null) continue;

    const meta = itemsMeta[slug] ?? {};
    const medianPlat = sellStats.median ?? buyStats.median;
    const lowestAsk = sellStats.min;
    const highestBid = buyStats.max;
    const spread =
      lowestAsk !== null && highestBid !== null ? Number((lowestAsk - highestBid).toFixed(2)) : null;

    items[slug] = {
      slug,
      name: meta.name ?? slug,
      ducats: parseOptionalFiniteNumber(meta.ducats),
      medianPlat,
      meanPlat: sellStats.mean ?? buyStats.mean,
      lowestAsk,
      highestBid,
      spread,
      sellCount: sellPrices.length,
      buyCount: buyPrices.length,
      outliersRemoved: sellStats.outliersRemoved,
      manipulationRisk: sellStats.manipulationRisk,
      updatedAt: nowIso,
    };

    if (items[slug].ducats && items[slug].ducats >= 15 && medianPlat !== null) {
      arbitrageCandidates.push({
        slug,
        name: items[slug].name,
        ducats: items[slug].ducats,
        medianPlat,
        volume: Math.max(1, sellPrices.length),
      });
    }
  }

  const ducatArbitrage = rankDucatArbitrage(arbitrageCandidates, {
    minDucats: 15,
    maxPlat: 500,
    limit: 50,
  });

  const snapshot = {
    schemaVersion: 1,
    source: 'wfm-v2-static-feed',
    generatedAt: nowIso,
    itemCount: Object.keys(items).length,
    items,
    ducatArbitrage,
  };

  const history = mergeRollingMarketHistory(prevHistory, items, nowIso);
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

export async function fetchLiveWfmBatch({
  maxItems = 120,
  delayMs = 420,
  fetchImpl = globalThis.fetch,
  logger = console,
} = {}) {
  const catalogResp = await fetchJsonWithTimeout(WFM_ITEMS_URL, { fetchImpl });
  const rawList = Array.isArray(catalogResp?.data) ? catalogResp.data : [];
  const itemsMeta = {};
  const prioritized = [];

  for (const item of rawList) {
    const slug = String(item?.slug ?? '').trim();
    if (!slug) continue;
    const name = item?.i18n?.en?.name ?? slug;
    const ducats = parseOptionalFiniteNumber(item?.ducats);
    const tags = Array.isArray(item?.tags) ? item.tags : [];
    itemsMeta[slug] = { name, ducats, tags };

    const isHighSignal =
      tags.includes('prime') ||
      tags.includes('arcane_enhancement') ||
      tags.includes('set') ||
      (ducats !== null && ducats >= 15);
    if (isHighSignal) prioritized.push(slug);
  }

  const selected = prioritized.slice(0, Math.max(1, Math.min(maxItems, 400)));
  const ordersBySlug = {};
  let rateLimited = 0;

  for (let i = 0; i < selected.length; i++) {
    const slug = selected[i];
    if (i > 0 && delayMs > 0) await sleep(delayMs);
    try {
      const resp = await fetchJsonWithTimeout(WFM_ORDERS_TOP_URL(slug), { fetchImpl });
      const sell = Array.isArray(resp?.data?.sell) ? resp.data.sell : [];
      const buy = Array.isArray(resp?.data?.buy) ? resp.data.buy : [];
      ordersBySlug[slug] = [
        ...sell.map(o => ({
          slug,
          platinum: o.platinum,
          quantity: o.quantity ?? 1,
          orderType: 'sell',
          userStatus: o.user?.status ?? 'ingame',
          ts: o.updatedAt ?? o.createdAt,
        })),
        ...buy.map(o => ({
          slug,
          platinum: o.platinum,
          quantity: o.quantity ?? 1,
          orderType: 'buy',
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

export async function writeStaticFeedBundle({
  mode = 'all',
  outDir,
  prevHistoryPath = null,
  prevRefpackPath = null,
  fixturePath = null,
  maxItems = 120,
  delayMs = 420,
  signingKeyPem = process.env.DATA_FEED_SIGNING_KEY_PEM || '',
  nowIso = new Date().toISOString(),
  fetchImpl = globalThis.fetch,
  logger = console,
}) {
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
    marketBuilt = buildMarketStaticFeed({
      ordersBySlug: fixture?.ordersBySlug ?? liveBatch?.ordersBySlug ?? {},
      itemsMeta: fixture?.itemsMeta ?? liveBatch?.itemsMeta ?? {},
      prevHistory,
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

  mkdirSync(outDir, { recursive: true });

  if (marketBuilt) {
    const { snapshot, history } = marketBuilt;
    const snapInfo = writeGzipJson(path.join(outDir, 'market-snapshot.json.gz'), snapshot);
    const histInfo = writeGzipJson(path.join(outDir, 'market-history.json.gz'), history);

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
    const marketEnvelope = signingKeyPem.trim()
      ? {
          manifest: marketManifest,
          signature: signManifestPayload(marketManifest, signingKeyPem.trim()),
        }
      : { manifest: marketManifest, signature: null };
    const manifestBuf = Buffer.from(JSON.stringify(marketEnvelope, null, 2) + '\n', 'utf8');
    writeFileSync(path.join(outDir, 'market-manifest.json'), manifestBuf);

    checksums.push([snapInfo.sha256, 'market-snapshot.json.gz']);
    checksums.push([histInfo.sha256, 'market-history.json.gz']);
    checksums.push([sha256Buffer(manifestBuf), 'market-manifest.json']);
    summary.files.market = { itemCount: snapshot.itemCount, historyItemCount: history.itemCount };
  }

  if (refpackBuilt) {
    const { snapshot, delta, diff, fromVersion, version, channel, source } = refpackBuilt;
    const snapInfo = writeGzipJson(path.join(outDir, 'refpack-snapshot.json.gz'), snapshot);
    const deltaInfo = writeGzipJson(path.join(outDir, 'refpack-delta.json.gz'), delta);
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
    writeFileSync(path.join(outDir, 'refpack-manifest.json'), manifestBuf);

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
  const sumsText = checksums.map(([h, name]) => `${h}  ${name}`).join('\n') + '\n';
  writeFileSync(path.join(outDir, 'DATA_SHA256SUMS.txt'), sumsText, 'utf8');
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
    prevHistory: null,
    prevRefpack: null,
    fixture: null,
    maxItems: 120,
    delayMs: 420,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--mode=')) args.mode = token.slice(7);
    else if (token === '--mode' && argv[i + 1]) args.mode = argv[++i];
    else if (token.startsWith('--out=')) args.out = path.resolve(token.slice(6));
    else if (token === '--out' && argv[i + 1]) args.out = path.resolve(argv[++i]);
    else if (token.startsWith('--prev-history=')) args.prevHistory = path.resolve(token.slice(15));
    else if (token === '--prev-history' && argv[i + 1]) args.prevHistory = path.resolve(argv[++i]);
    else if (token.startsWith('--prev-refpack=')) args.prevRefpack = path.resolve(token.slice(15));
    else if (token === '--prev-refpack' && argv[i + 1]) args.prevRefpack = path.resolve(argv[++i]);
    else if (token.startsWith('--fixture=')) args.fixture = path.resolve(token.slice(10));
    else if (token === '--fixture' && argv[i + 1]) args.fixture = path.resolve(argv[++i]);
    else if (token.startsWith('--max-items=')) args.maxItems = Number(token.slice(12)) || 120;
    else if (token === '--max-items' && argv[i + 1]) args.maxItems = Number(argv[++i]) || 120;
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
    prevHistoryPath: args.prevHistory,
    prevRefpackPath: args.prevRefpack,
    fixturePath: args.fixture,
    maxItems: args.maxItems,
    delayMs: args.delayMs,
  });
  console.log(JSON.stringify(result, null, 2));
}
