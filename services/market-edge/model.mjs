/**
 * Pure domain model for TennoLedger Market Edge Aggregator (`services/market-edge`).
 * Replaces external AlecaFrame & riven.market dependencies with:
 *   - Anti-manipulation Tukey IQR outlier filtering & weighted median pricing
 *   - OHLCV 30d / 90d / 365d daily candle aggregation
 *   - Ducat/Platinum arbitrage ranking
 *   - Independent Riven valuation model fusing stat synergy, disposition, rolls, and auction comps
 */
import { timingSafeEqual } from 'node:crypto';

export const ALLOWED_RANGES = Object.freeze(
  Object.assign(Object.create(null), {
    '30d': 30,
    '90d': 90,
    '365d': 365,
  }),
);

const POSITIVE_STAT_WEIGHTS = Object.freeze(
  Object.assign(Object.create(null), {
    multishot: 1.35,
    critical_chance: 1.3,
    critical_damage: 1.35,
    damage: 1.0,
    toxin: 1.1,
    cold: 0.95,
    heat: 1.0,
    electricity: 0.95,
    status_chance: 0.9,
    status_damage: 0.85,
    fire_rate: 1.05,
    attack_speed: 1.15,
    range: 1.1,
    reload_speed: 0.65,
    punch_through: 0.75,
    faction_grineer: 0.85,
    faction_corpus: 0.7,
    faction_infested: 0.55,
    faction_orokin: 0.75,
    slash: 0.85,
    impact: 0.25,
    puncture: 0.3,
    weak_point_critical_chance: 0.9,
    weak_point_damage: 0.9,
    combo_duration: 0.55,
    magazine_capacity: 0.5,
    projectile_speed: 0.5,
    slide_crit: 0.45,
    zoom: -0.15,
    recoil: -0.1,
  }),
);

const RIVEN_STAT_ALIASES = Object.freeze(
  Object.assign(Object.create(null), {
    base_damage_melee_damage: 'damage',
    base_damage: 'damage',
    melee_damage: 'damage',
    toxin_damage: 'toxin',
    cold_damage: 'cold',
    heat_damage: 'heat',
    electric_damage: 'electricity',
    electricity_damage: 'electricity',
    fire_rate_attack_speed: 'fire_rate',
    slash_damage: 'slash',
    impact_damage: 'impact',
    puncture_damage: 'puncture',
    damage_vs_grineer: 'faction_grineer',
    damage_vs_corpus: 'faction_corpus',
    damage_vs_infested: 'faction_infested',
    infested_damage: 'faction_infested',
    damage_to_orokin: 'faction_orokin',
    critical_chance_on_slide_attack: 'slide_crit',
  }),
);

const HARMLESS_NEGATIVES = new Set([
  'zoom',
  'impact',
  'puncture',
  'ammo_maximum',
  'faction_infested',
  'recoil',
  'slide_crit',
  'finisher_damage',
]);

const HARMFUL_NEGATIVES = new Set([
  'multishot',
  'damage',
  'critical_chance',
  'critical_damage',
  'fire_rate',
  'attack_speed',
  'status_duration',
]);

export function normalizeRivenStatSlug(raw) {
  const slug = normalizeSlug(raw).replace(/_+/g, '_');
  if (!slug) return '';
  return Object.hasOwn(RIVEN_STAT_ALIASES, slug) ? RIVEN_STAT_ALIASES[slug] : slug;
}

export function parsePositiveInt(raw, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const text = typeof raw === 'string' ? raw.trim() : String(raw);
  if (!/^\d+$/.test(text)) return fallback;
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function isAuthorizedBearer(header, expectedToken) {
  if (!expectedToken) return false;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const provided = header.slice(7).trim();
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(String(expectedToken), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function extractClientIp(
  { xForwardedFor, remoteAddress },
  { trustProxy = false, trustedProxyHops = 1 } = {},
) {
  if (trustProxy && typeof xForwardedFor === 'string' && xForwardedFor.trim()) {
    const hops = xForwardedFor
      .split(',')
      .map(part => part.trim())
      .filter(Boolean);
    if (hops.length > 0) {
      const offset = parsePositiveInt(trustedProxyHops, 1, { min: 1, max: 16 });
      return hops[Math.max(0, hops.length - offset)];
    }
  }
  return remoteAddress || 'unknown';
}

export class SlidingWindowRateLimiter {
  constructor(maxRequests = 120, windowMs = 60_000, maxBuckets = 10_000) {
    this.maxRequests = parsePositiveInt(maxRequests, 120);
    this.windowMs = parsePositiveInt(windowMs, 60_000);
    this.maxBuckets = parsePositiveInt(maxBuckets, 10_000);
    this.buckets = new Map();
  }

  allow(ip, now = Date.now()) {
    const key = String(ip || 'unknown');
    const list = (this.buckets.get(key) ?? []).filter(ts => now - ts < this.windowMs);
    this.buckets.delete(key);
    if (this.buckets.size >= this.maxBuckets) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined) this.buckets.delete(oldest);
    }
    if (list.length >= this.maxRequests) {
      this.buckets.set(key, list);
      const retryAfterSec = Math.max(1, Math.ceil((this.windowMs - (now - list[0])) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    list.push(now);
    this.buckets.set(key, list);
    return { allowed: true, remaining: this.maxRequests - list.length, retryAfterSec: 0 };
  }
}

export function normalizeSlug(raw) {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned || cleaned.length > 96) return '';
  return cleaned;
}

function quantile(sorted, q) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sorted[base + 1] ?? sorted[base];
  return sorted[base] + rest * (next - sorted[base]);
}

function computeTukeyFences(sortedValid) {
  const q1 = quantile(sortedValid, 0.25);
  const q3 = quantile(sortedValid, 0.75);
  const iqr = q3 - q1;
  if (iqr > 0) {
    return {
      q1,
      q3,
      lowFence: Math.max(1, q1 - 1.5 * iqr),
      highFence: q3 + 1.5 * iqr,
    };
  }
  const median = quantile(sortedValid, 0.5);
  const absDevs = sortedValid.map(p => Math.abs(p - median)).sort((a, b) => a - b);
  const mad = quantile(absDevs, 0.5);
  if (mad > 0) {
    const spread = 3 * 1.4826 * mad;
    return {
      q1,
      q3,
      lowFence: Math.max(1, median - spread),
      highFence: median + spread,
    };
  }
  return {
    q1,
    q3,
    lowFence: Math.max(1, median * 0.5),
    highFence: Math.max(median + 5, median * 2.0),
  };
}

function filterChronologicalInliers(rawPrices) {
  const validChrono = (Array.isArray(rawPrices) ? rawPrices : [])
    .map(Number)
    .filter(n => Number.isFinite(n) && n > 0 && n <= 1_000_000);
  if (validChrono.length < 4) return validChrono;
  const sorted = [...validChrono].sort((a, b) => a - b);
  const { lowFence, highFence } = computeTukeyFences(sorted);
  const kept = validChrono.filter(p => p >= lowFence && p <= highFence);
  return kept.length > 0 ? kept : validChrono;
}

/**
 * Anti-manipulation price estimator using Tukey IQR fences to discard wash-trade
 * and price-fixing outliers before computing median, mean, and risk level.
 */
export function computeAntiManipulationStats(rawPrices) {
  const valid = (Array.isArray(rawPrices) ? rawPrices : [])
    .map(Number)
    .filter(n => Number.isFinite(n) && n > 0 && n <= 1_000_000)
    .sort((a, b) => a - b);

  if (valid.length === 0) {
    return {
      sampleCount: 0,
      keptCount: 0,
      outliersRemoved: 0,
      median: null,
      mean: null,
      min: null,
      max: null,
      q1: null,
      q3: null,
      manipulationRisk: 'unknown',
    };
  }

  const { q1, q3, lowFence, highFence } = computeTukeyFences(valid);

  const kept =
    valid.length >= 4 ? valid.filter(p => p >= lowFence && p <= highFence) : [...valid];
  const effective = kept.length > 0 ? kept : valid;
  const outliersRemoved = valid.length - effective.length;
  const median = Number(quantile(effective, 0.5).toFixed(2));
  const mean = Number(
    (effective.reduce((sum, p) => sum + p, 0) / effective.length).toFixed(2),
  );
  const outlierRatio = outliersRemoved / valid.length;
  const spreadRatio = median > 0 ? (effective[effective.length - 1] - effective[0]) / median : 0;

  let manipulationRisk = 'low';
  if (effective.length < 3 || outlierRatio >= 0.3 || spreadRatio > 1.5) {
    manipulationRisk = 'high';
  } else if (outlierRatio >= 0.15 || spreadRatio > 0.75) {
    manipulationRisk = 'medium';
  }

  return {
    sampleCount: valid.length,
    keptCount: effective.length,
    outliersRemoved,
    median,
    mean,
    min: effective[0],
    max: effective[effective.length - 1],
    q1: Number(q1.toFixed(2)),
    q3: Number(q3.toFixed(2)),
    manipulationRisk,
  };
}

export function normalizeWfmOrders(orders) {
  if (!Array.isArray(orders)) return [];
  const out = [];
  for (const order of orders) {
    if (!order || typeof order !== 'object') continue;
    const slug = normalizeSlug(order.slug ?? order.itemSlug ?? order.item_slug);
    const platinum = Number(order.platinum ?? order.price);
    const quantity = parsePositiveInt(order.quantity ?? 1, 1, { min: 1, max: 10_000 });
    const orderType = String(order.orderType ?? order.order_type ?? 'sell').toLowerCase();
    const userStatus = String(order.userStatus ?? order.status ?? 'ingame').toLowerCase();
    if (!slug || !Number.isFinite(platinum) || platinum <= 0 || platinum > 1_000_000) continue;
    if (orderType !== 'sell' && orderType !== 'buy') continue;
    if (userStatus === 'offline') continue;
    const tsMs = order.ts ? Date.parse(order.ts) : Date.now();
    out.push({
      slug,
      platinum: Number(platinum.toFixed(2)),
      quantity,
      orderType,
      userStatus,
      ts: Number.isFinite(tsMs) ? new Date(tsMs).toISOString() : new Date().toISOString(),
    });
  }
  return out;
}

export function aggregateOhlcvCandles(ticks, rangeKey = '30d', nowMs = Date.now()) {
  const days = Object.hasOwn(ALLOWED_RANGES, rangeKey)
    ? ALLOWED_RANGES[rangeKey]
    : ALLOWED_RANGES['30d'];
  const cutoff = nowMs - days * 86_400_000;
  const byDay = new Map();

  const sortedTicks = [...(Array.isArray(ticks) ? ticks : [])]
    .filter(t => t && Number.isFinite(Date.parse(t.ts)) && Date.parse(t.ts) >= cutoff)
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));

  for (const tick of sortedTicks) {
    const price = Number(tick.platinum ?? tick.price);
    if (!Number.isFinite(price) || price <= 0 || price > 1_000_000) continue;
    const vol = parsePositiveInt(tick.quantity ?? tick.volume ?? 1, 1);
    const day = new Date(tick.ts).toISOString().slice(0, 10);
    const bucket = byDay.get(day) ?? { prices: [], volume: 0 };
    bucket.prices.push(price);
    bucket.volume += vol;
    byDay.set(day, bucket);
  }

  const candles = [];
  for (const [day, bucket] of [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const stats = computeAntiManipulationStats(bucket.prices);
    const inliers = filterChronologicalInliers(bucket.prices);
    if (inliers.length === 0) continue;
    let high = inliers[0];
    let low = inliers[0];
    for (let i = 1; i < inliers.length; i += 1) {
      const p = inliers[i];
      if (p > high) high = p;
      if (p < low) low = p;
    }
    candles.push({
      day,
      open: inliers[0],
      high,
      low,
      close: inliers[inliers.length - 1],
      median: stats.median,
      volume: bucket.volume,
      outliersRemoved: stats.outliersRemoved,
    });
  }
  return candles;
}

export function rankDucatArbitrage(
  items,
  { minDucats = 15, maxPlat = 500, limit = 25 } = {},
) {
  const ranked = [];
  for (const item of Array.isArray(items) ? items : []) {
    const ducats = Number(item.ducats);
    const plat = Number(item.medianPlat ?? item.platinum);
    const volume = Number(item.volume ?? 1);
    if (!Number.isFinite(ducats) || ducats < minDucats) continue;
    if (!Number.isFinite(plat) || plat <= 0 || plat > maxPlat) continue;
    const ducatsPerPlat = Number((ducats / plat).toFixed(2));
    const liquidityFactor = Math.min(1, Math.log10(Math.max(1, volume) + 1) / 2);
    const arbitrageScore = Number((ducatsPerPlat * (0.7 + 0.3 * liquidityFactor)).toFixed(2));
    ranked.push({
      slug: item.slug,
      name: item.name ?? item.slug,
      ducats,
      medianPlat: Number(plat.toFixed(2)),
      ducatsPerPlat,
      volume,
      arbitrageScore,
    });
  }
  return ranked
    .sort((a, b) => b.arbitrageScore - a.arbitrageScore || b.ducatsPerPlat - a.ducatsPerPlat)
    .slice(0, parsePositiveInt(limit, 25, { min: 1, max: 200 }));
}

export function evaluateRiven(input, comparableAuctions = []) {
  if (!input || typeof input !== 'object') {
    throw Error('Invalid riven payload');
  }
  const weaponSlug = normalizeSlug(input.weaponSlug ?? input.weapon);
  if (!weaponSlug) {
    throw Error('weaponSlug is required');
  }

  const positives = Array.isArray(input.positives)
    ? [...new Set(input.positives.map(s => normalizeRivenStatSlug(String(s))).filter(Boolean))].slice(0, 3)
    : [];
  const rawNegative = input.negative ? normalizeRivenStatSlug(String(input.negative)) : null;
  const posSet = new Set(positives);
  const negative = rawNegative && !posSet.has(rawNegative) ? rawNegative : null;
  const dispositionRaw = Number(input.disposition ?? 1.0);
  const disposition = Number.isFinite(dispositionRaw)
    ? Math.max(0.5, Math.min(1.55, dispositionRaw))
    : 1.0;
  const rolls = Math.max(0, Math.min(9999, Math.floor(Number(input.rolls ?? 0) || 0)));

  let synergy = 0;
  for (const stat of positives) {
    synergy += Object.hasOwn(POSITIVE_STAT_WEIGHTS, stat) ? POSITIVE_STAT_WEIGHTS[stat] : 0.45;
  }

  if (posSet.has('critical_chance') && posSet.has('critical_damage')) {
    synergy += 0.65;
  }
  if (posSet.has('multishot') && (posSet.has('critical_damage') || posSet.has('critical_chance'))) {
    synergy += 0.45;
  }

  let negativeModifier = 1.0;
  let negativeAssessment = 'none';
  if (negative) {
    if (HARMLESS_NEGATIVES.has(negative)) {
      negativeModifier = 1.28;
      negativeAssessment = 'harmless_boost';
    } else if (HARMFUL_NEGATIVES.has(negative)) {
      negativeModifier = 0.55;
      negativeAssessment = 'harmful_curse';
    } else {
      negativeModifier = 0.92;
      negativeAssessment = 'neutral';
    }
  }

  const normalizedSynergy = Number(Math.max(0.2, Math.min(5.0, synergy * negativeModifier)).toFixed(2));
  const compPrices = comparableAuctions
    .map(a => Number(a.buyoutPlat ?? a.startingPlat ?? a.price))
    .filter(p => Number.isFinite(p) && p > 0);
  const compStats = computeAntiManipulationStats(compPrices);

  // Baseline weapon floor: derived from live comps when available, otherwise disposition model
  const baseline = compStats.median ?? Math.round(90 * Math.pow(disposition, 1.35));
  const unrolledMultiplier = rolls === 0 ? 1.15 : rolls <= 10 ? 1.0 : 0.94;
  const statMultiplier = Number((0.45 + normalizedSynergy * 0.55).toFixed(3));
  const estimatedMedian = Math.max(
    15,
    Math.round(baseline * statMultiplier * (0.75 + 0.25 * disposition) * unrolledMultiplier),
  );
  const spreadPct = compStats.keptCount >= 5 ? 0.18 : 0.28;
  const estimatedMin = Math.max(10, Math.round(estimatedMedian * (1 - spreadPct)));
  const estimatedMax = Math.round(estimatedMedian * (1 + spreadPct));

  let grade = 'C';
  if (normalizedSynergy >= 4.2) grade = 'S+';
  else if (normalizedSynergy >= 3.3) grade = 'S';
  else if (normalizedSynergy >= 2.4) grade = 'A';
  else if (normalizedSynergy >= 1.5) grade = 'B';

  const confidence =
    compStats.keptCount >= 8 ? 'high' : compStats.keptCount >= 3 ? 'medium' : 'model_only';

  return {
    weaponSlug,
    grade,
    synergyScore: normalizedSynergy,
    estimatedMin,
    estimatedMedian,
    estimatedMax,
    confidence,
    matchedAuctions: compStats.keptCount,
    breakdown: {
      baselinePlat: baseline,
      disposition,
      rolls,
      statMultiplier,
      negativeAssessment,
      unrolledMultiplier,
    },
  };
}
