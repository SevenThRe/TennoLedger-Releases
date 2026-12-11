/**
 * Pure domain model for TennoLedger Market Edge Aggregator (`services/market-edge`).
 * Replaces external AlecaFrame & riven.market dependencies with:
 *   - Anti-manipulation Tukey IQR outlier filtering & weighted median pricing
 *   - OHLCV 30d / 90d / 365d daily candle aggregation
 *   - Ducat/Platinum arbitrage ranking
 *   - Independent Riven valuation model fusing stat synergy, disposition, rolls, and auction comps
 */
import * as nodeCrypto from 'node:crypto';

const {
  createCipheriv,
  createDecipheriv,
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign: cryptoSign,
  timingSafeEqual,
  verify: cryptoVerify,
} = nodeCrypto;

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
  return constantTimeTokenEquals(provided, expectedToken);
}

export function constantTimeTokenEquals(provided, expectedToken) {
  if (!expectedToken || typeof provided !== 'string' || !provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(String(expectedToken), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function generateStrongFeedKey() {
  return `tlk_${randomBytes(32).toString('base64url')}`;
}

export function encodePairingCode({ url, authKey, caCertDer = null }) {
  const cleanUrl = String(url ?? '').trim();
  const cleanKey = String(authKey ?? '').trim();
  if (!cleanUrl.startsWith('https://') || cleanKey.length < 32) {
    throw new Error('Pairing code requires an https:// URL and a >=32-char key');
  }
  const payload = {
    v: 1,
    u: cleanUrl,
    k: cleanKey,
  };
  if (caCertDer && Buffer.from(caCertDer).length > 0) {
    payload.ca = Buffer.from(caCertDer).toString('base64');
  }
  return `tlpair1_${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}`;
}

export function decodePairingCode(rawCode) {
  const trimmed = String(rawCode ?? '').trim();
  if (!trimmed.startsWith('tlpair1_')) {
    throw new Error('Invalid pairing code prefix');
  }
  const parsed = JSON.parse(Buffer.from(trimmed.slice(8), 'base64url').toString('utf8'));
  if (
    !parsed ||
    parsed.v !== 1 ||
    typeof parsed.u !== 'string' ||
    !parsed.u.startsWith('https://') ||
    typeof parsed.k !== 'string' ||
    parsed.k.length < 32
  ) {
    throw new Error('Malformed pairing code payload');
  }
  return {
    url: parsed.u,
    authKey: parsed.k,
    caCertDer: typeof parsed.ca === 'string' && parsed.ca ? Buffer.from(parsed.ca, 'base64') : null,
  };
}

export const ML_KEM_768_RAW_PUB_BYTES = 1184;
export const ML_KEM_768_CIPHERTEXT_BYTES = 1088;
export const ML_DSA_65_RAW_PUB_BYTES = 1952;
export const ML_DSA_65_SIGNATURE_BYTES = 3309;

const ML_KEM_768_SPKI_PREFIX = Buffer.from(
  '308204b2300b0609608648016503040402038204a100',
  'hex',
);
const ML_DSA_65_SPKI_PREFIX = Buffer.from(
  '308207b2300b0609608648016503040312038207a100',
  'hex',
);

export function computePqcKeyId(dsaRawPubBuf) {
  return `pqc_${createHash('sha256').update(dsaRawPubBuf).digest('hex').slice(0, 16)}`;
}

function extractRawSpkiKey(spkiDer, expectedPrefix, expectedRawLen, label) {
  const buf = Buffer.from(spkiDer);
  if (
    buf.length !== expectedPrefix.length + expectedRawLen ||
    !buf.subarray(0, expectedPrefix.length).equals(expectedPrefix)
  ) {
    throw new Error(`Unexpected ${label} SPKI layout`);
  }
  return buf.subarray(expectedPrefix.length);
}

export function mlKem768PublicKeyFromRaw(rawPubBuf) {
  const raw = Buffer.from(rawPubBuf);
  if (raw.length !== ML_KEM_768_RAW_PUB_BYTES) {
    throw new Error('Invalid ML-KEM-768 public key length');
  }
  return createPublicKey({
    key: Buffer.concat([ML_KEM_768_SPKI_PREFIX, raw]),
    format: 'der',
    type: 'spki',
  });
}

export function mlDsa65PublicKeyFromRaw(rawPubBuf) {
  const raw = Buffer.from(rawPubBuf);
  if (raw.length !== ML_DSA_65_RAW_PUB_BYTES) {
    throw new Error('Invalid ML-DSA-65 public key length');
  }
  return createPublicKey({
    key: Buffer.concat([ML_DSA_65_SPKI_PREFIX, raw]),
    format: 'der',
    type: 'spki',
  });
}

export function generatePqcIdentity() {
  const dsa = generateKeyPairSync('ml-dsa-65');
  const kem = generateKeyPairSync('ml-kem-768');
  const dsaSpki = dsa.publicKey.export({ type: 'spki', format: 'der' });
  const kemSpki = kem.publicKey.export({ type: 'spki', format: 'der' });
  const dsaRawPub = extractRawSpkiKey(
    dsaSpki,
    ML_DSA_65_SPKI_PREFIX,
    ML_DSA_65_RAW_PUB_BYTES,
    'ML-DSA-65',
  );
  const kemRawPub = extractRawSpkiKey(
    kemSpki,
    ML_KEM_768_SPKI_PREFIX,
    ML_KEM_768_RAW_PUB_BYTES,
    'ML-KEM-768',
  );
  const keyId = computePqcKeyId(dsaRawPub);
  const dsaPublicKeyB64 = dsaRawPub.toString('base64');
  const kemPublicKeyB64 = kemRawPub.toString('base64');
  const bindMsg = Buffer.from(`TL-PQC-KEM-V1|${keyId}|${kemPublicKeyB64}`, 'utf8');
  const kemSignatureB64 = cryptoSign(null, bindMsg, dsa.privateKey).toString('base64');

  return {
    keyId,
    dsaPublicKeyB64,
    dsaPrivateKeyPem: dsa.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    kemPublicKeyB64,
    kemPrivateKeyPem: kem.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    kemSignatureB64,
  };
}

export function verifyPqcPublicIdentity(pqcMeta) {
  if (!pqcMeta || typeof pqcMeta !== 'object') return false;
  try {
    const dsaRaw = Buffer.from(String(pqcMeta.dsaPublicKeyB64 || ''), 'base64');
    const kemRaw = Buffer.from(String(pqcMeta.kemPublicKeyB64 || ''), 'base64');
    const sig = Buffer.from(String(pqcMeta.kemSignatureB64 || ''), 'base64');
    if (
      dsaRaw.length !== ML_DSA_65_RAW_PUB_BYTES ||
      kemRaw.length !== ML_KEM_768_RAW_PUB_BYTES ||
      sig.length !== ML_DSA_65_SIGNATURE_BYTES
    ) {
      return false;
    }
    const expectedKeyId = computePqcKeyId(dsaRaw);
    if (pqcMeta.keyId !== expectedKeyId) return false;
    const dsaPub = mlDsa65PublicKeyFromRaw(dsaRaw);
    const bindMsg = Buffer.from(`TL-PQC-KEM-V1|${expectedKeyId}|${pqcMeta.kemPublicKeyB64}`, 'utf8');
    return cryptoVerify(null, bindMsg, dsaPub, sig);
  } catch {
    return false;
  }
}

export function computeCanonicalFeedItemsDigest(itemsObj) {
  const hash = createHash('sha256');
  const src = itemsObj && typeof itemsObj === 'object' ? itemsObj : {};
  const slugs = Object.keys(src).sort();
  for (const slug of slugs) {
    const entry = src[slug];
    if (!entry || typeof entry !== 'object') continue;
    const updatedAt = String(entry.updatedAt ?? '');
    const priceRaw = entry?.quote?.price ?? entry?.medianPlat ?? null;
    const priceCents =
      typeof priceRaw === 'number' && Number.isFinite(priceRaw)
        ? String(Math.round(priceRaw * 100))
        : 'null';
    const sampleCount = String(
      Math.max(0, Math.trunc(Number(entry?.quote?.sampleCount ?? entry?.sellCount ?? 0) || 0)),
    );
    hash.update(`${slug}|${updatedAt}|${priceCents}|${sampleCount}\n`, 'utf8');
  }
  return hash.digest('hex');
}

export function signFeedPayloadPqc({ platform, revision, generatedAt, items }, pqcIdentity) {
  const itemsSha256 = computeCanonicalFeedItemsDigest(items);
  const msg = Buffer.from(
    `TL-FEED-V2|${platform}|${revision}|${generatedAt}|${itemsSha256}`,
    'utf8',
  );
  const dsaPriv =
    pqcIdentity._dsaPrivKeyObj ?? createPrivateKey(pqcIdentity.dsaPrivateKeyPem);
  const sig = cryptoSign(null, msg, dsaPriv);
  return {
    alg: 'ML-DSA-65',
    keyId: pqcIdentity.keyId,
    dsaPublicKeyB64: pqcIdentity.dsaPublicKeyB64,
    itemsSha256,
    signatureB64: sig.toString('base64'),
  };
}

export function verifyFeedPayloadPqc(payload, pinnedDsaPublicKeyB64 = null) {
  if (!payload || typeof payload !== 'object' || !payload.pqc) return false;
  try {
    const { pqc } = payload;
    if (pqc.alg !== 'ML-DSA-65') return false;
    const dsaB64 = String(pinnedDsaPublicKeyB64 ?? pqc.dsaPublicKeyB64 ?? '');
    const dsaRaw = Buffer.from(dsaB64, 'base64');
    const sig = Buffer.from(String(pqc.signatureB64 ?? ''), 'base64');
    if (dsaRaw.length !== ML_DSA_65_RAW_PUB_BYTES || sig.length !== ML_DSA_65_SIGNATURE_BYTES) {
      return false;
    }
    if (pqc.keyId !== computePqcKeyId(dsaRaw)) return false;
    const actualDigest = computeCanonicalFeedItemsDigest(payload.items);
    if (actualDigest !== pqc.itemsSha256) return false;
    const msg = Buffer.from(
      `TL-FEED-V2|${payload.platform}|${payload.revision}|${payload.generatedAt}|${actualDigest}`,
      'utf8',
    );
    return cryptoVerify(null, msg, mlDsa65PublicKeyFromRaw(dsaRaw), sig);
  } catch {
    return false;
  }
}

export function encapsulatePqcEnvelope(plaintextObj, { keyId, kemPublicKeyB64 }) {
  if (typeof nodeCrypto.encapsulate !== 'function') {
    throw new Error('Node.js >= 24.7 with ML-KEM support is required for encapsulate');
  }
  const kemRaw = Buffer.from(String(kemPublicKeyB64 ?? ''), 'base64');
  const kemPub = mlKem768PublicKeyFromRaw(kemRaw);
  const { ciphertext, sharedKey } = nodeCrypto.encapsulate(kemPub);
  const iv = randomBytes(12);
  const aesKey = Buffer.from(
    hkdfSync(
      'sha256',
      sharedKey,
      iv,
      Buffer.from(`TL-PQC-ENVELOPE-V1|${keyId}`, 'utf8'),
      32,
    ),
  );
  const cipher = createCipheriv('aes-256-gcm', aesKey, iv);
  cipher.setAAD(Buffer.from(`TL-PQC-AAD-V1|${keyId}`, 'utf8'));
  const ptBuf = Buffer.from(JSON.stringify(plaintextObj), 'utf8');
  const encrypted = Buffer.concat([cipher.update(ptBuf), cipher.final(), cipher.getAuthTag()]);
  return {
    v: 1,
    suite: 'ML-KEM-768+AES-256-GCM',
    keyId,
    kemCtB64: Buffer.from(ciphertext).toString('base64'),
    ivB64: iv.toString('base64'),
    ctB64: encrypted.toString('base64'),
  };
}

export function decapsulatePqcEnvelope(envelope, pqcIdentity) {
  if (typeof nodeCrypto.decapsulate !== 'function') {
    throw new Error('Node.js >= 24.7 with ML-KEM support is required for decapsulate');
  }
  if (!envelope || typeof envelope !== 'object') {
    throw new Error('Invalid PQC envelope');
  }
  if (envelope.v !== 1 || envelope.suite !== 'ML-KEM-768+AES-256-GCM') {
    throw new Error('Unsupported PQC envelope suite');
  }
  if (envelope.keyId !== pqcIdentity.keyId) {
    throw new Error('PQC keyId mismatch');
  }
  const kemCt = Buffer.from(String(envelope.kemCtB64 ?? ''), 'base64');
  const iv = Buffer.from(String(envelope.ivB64 ?? ''), 'base64');
  const ctAndTag = Buffer.from(String(envelope.ctB64 ?? ''), 'base64');
  if (kemCt.length !== ML_KEM_768_CIPHERTEXT_BYTES || iv.length !== 12 || ctAndTag.length < 18) {
    throw new Error('Malformed PQC envelope buffers');
  }
  const kemPriv =
    pqcIdentity._kemPrivKeyObj ?? createPrivateKey(pqcIdentity.kemPrivateKeyPem);
  const sharedKey = nodeCrypto.decapsulate(kemPriv, kemCt);
  const aesKey = Buffer.from(
    hkdfSync(
      'sha256',
      sharedKey,
      iv,
      Buffer.from(`TL-PQC-ENVELOPE-V1|${pqcIdentity.keyId}`, 'utf8'),
      32,
    ),
  );
  const ct = ctAndTag.subarray(0, ctAndTag.length - 16);
  const tag = ctAndTag.subarray(ctAndTag.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', aesKey, iv);
  decipher.setAAD(Buffer.from(`TL-PQC-AAD-V1|${pqcIdentity.keyId}`, 'utf8'));
  decipher.setAuthTag(tag);
  const ptBuf = Buffer.concat([decipher.update(ct), decipher.final()]);
  return JSON.parse(ptBuf.toString('utf8'));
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

function isZeroOrUnset(val) {
  if (val === undefined || val === null) return true;
  if (typeof val === 'boolean') return false;
  const text = typeof val === 'string' ? val.trim() : String(val);
  if (text === '') return false;
  const num = Number(text);
  return Number.isInteger(num) && num === 0;
}

function isBaseSubtype(val) {
  if (val === undefined || val === null) return true;
  if (typeof val !== 'string') return false;
  const clean = val.trim().toLowerCase();
  return clean === '' || clean === 'intact';
}

function isBaseCharges(val) {
  if (val === undefined || val === null) return true;
  if (typeof val === 'boolean') return false;
  const text = typeof val === 'string' ? val.trim() : String(val);
  if (text === '') return false;
  const num = Number(text);
  return Number.isInteger(num) && num === 3;
}

export function isBaseVariantOrder(order) {
  if (!order || typeof order !== 'object') return false;
  if (order.visible === false) return false;
  if (!isZeroOrUnset(order.rank)) return false;
  if (!isZeroOrUnset(order.amberStars)) return false;
  if (!isZeroOrUnset(order.cyanStars)) return false;
  if (!isBaseSubtype(order.subtype)) return false;
  if (!isBaseCharges(order.charges)) return false;
  return true;
}

export function normalizeWfmOrders(orders) {
  if (!Array.isArray(orders)) return [];
  const out = [];
  for (const order of orders) {
    if (!isBaseVariantOrder(order)) continue;
    const slug = normalizeSlug(order.slug ?? order.itemSlug ?? order.item_slug);
    const rawPlat = Number(order.packPlatinum ?? order.platinum ?? order.price);
    const quantity = parsePositiveInt(order.quantity ?? 1, 0, { min: 1, max: 99_999 });
    const perTrade = parsePositiveInt(order.perTrade ?? 1, 0, { min: 1, max: 6 });
    const orderType = String(
      order.type ?? order.orderType ?? order.order_type ?? 'sell',
    ).toLowerCase();
    const rawStatus = String(
      order.user?.status ?? order.userStatus ?? order.status ?? 'ingame',
    )
      .trim()
      .toLowerCase();
    const userStatus = rawStatus === 'in_game' ? 'ingame' : rawStatus;
    if (!slug || !Number.isFinite(rawPlat) || rawPlat <= 0 || rawPlat > 1_000_000) continue;
    if (!quantity || !perTrade || perTrade > quantity) continue;
    if (orderType !== 'sell' && orderType !== 'buy') continue;
    if (userStatus !== 'ingame' && userStatus !== 'online') continue;
    const unitPrice = rawPlat / perTrade;
    const tsRaw = order.ts ?? order.updatedAt ?? order.createdAt;
    const tsMs = tsRaw ? Date.parse(tsRaw) : Date.now();
    const rawSeller =
      typeof order.user?.id === 'string' && order.user.id.trim()
        ? order.user.id.trim()
        : typeof order.sellerId === 'string' && order.sellerId.trim()
          ? order.sellerId.trim()
          : typeof order.userId === 'string' && order.userId.trim()
            ? order.userId.trim()
            : undefined;
    const normalized = {
      slug,
      platinum: Number(unitPrice.toFixed(2)),
      unitPrice,
      packPlatinum: rawPlat,
      quantity,
      perTrade,
      orderType,
      userStatus,
      ts: Number.isFinite(tsMs) ? new Date(tsMs).toISOString() : new Date().toISOString(),
    };
    if (rawSeller !== undefined) {
      normalized.sellerId = rawSeller;
    }
    out.push(normalized);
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

export const SUPPORTED_PLATFORMS = Object.freeze(['pc', 'ps4', 'xbox', 'switch', 'mobile']);

export function normalizePlatform(raw) {
  const p = typeof raw === 'string' ? raw.trim().toLowerCase() : 'pc';
  return SUPPORTED_PLATFORMS.includes(p) ? p : '';
}

function anonymizeSellerId(rawId, fallbackIdx) {
  const clean = typeof rawId === 'string' && rawId.trim() ? rawId.trim() : `anon_${fallbackIdx}`;
  if (/^s_[0-9a-f]{10}$/.test(clean)) return clean;
  const digest = createHash('sha256').update(clean).digest('hex').slice(0, 10);
  return `s_${digest}`;
}

function roundPlat(v) {
  return Math.round(v * 100) / 100;
}

function isIsolatedLowballBaitPairs(pairs) {
  if (pairs.length < 3) return false;
  const [p0, t0] = pairs[0];
  const [p1] = pairs[1];
  const [p2] = pairs[2];
  if ((p0 <= p1 * 0.65 && p1 - p0 >= 4.0) || (p0 <= p1 * 0.5 && p1 - p0 >= 3.0)) {
    return true;
  }
  if (t0 < 3 && p2 <= p1 * 1.08 + 2.0) {
    if (
      (p1 >= 45.0 && p1 - p0 >= 10.0 && p0 <= p1 * 0.84) ||
      (p1 >= 140.0 && p1 - p0 >= 22.0 && p0 <= p1 * 0.88)
    ) {
      return true;
    }
  }
  return false;
}

function trimUpperSampleOutliers(samples) {
  const out = [...samples];
  if (out.length <= 1) return out;
  for (let i = 2; i < out.length; i += 1) {
    const prev = out[i - 1].unitPrice;
    const curr = out[i].unitPrice;
    if (curr >= prev * 2.0 && curr - prev >= 8.0) {
      return out.slice(0, i);
    }
  }
  if (out.length === 2 && out[1].unitPrice >= out[0].unitPrice * 2.0 && out[1].unitPrice - out[0].unitPrice >= 8.0) {
    return out.slice(0, 1);
  }
  return out;
}

function clearingPriceFromPairs(pairs) {
  const effective = pairs.length >= 3 && isIsolatedLowballBaitPairs(pairs) ? pairs.slice(1) : pairs;
  if (effective.length === 0) return null;
  if (effective.length === 1) return effective[0][0];
  if (effective.length === 2) {
    return effective[0][1] >= 3 ? effective[0][0] : (effective[0][0] + effective[1][0]) / 2;
  }
  return effective[0][1] >= 3 ? effective[0][0] : effective[1][0];
}

function credibleTopBidFromBuys(rawBuys, clearingAsk) {
  if (!rawBuys.length) return null;
  let sorted = [...rawBuys].sort((a, b) => b - a);
  if (clearingAsk !== null && Number.isFinite(clearingAsk)) {
    const nonInverted = sorted.filter(b => b <= clearingAsk * 1.05 + 1.0);
    if (nonInverted.length > 0) sorted = nonInverted;
  }
  if (sorted.length >= 3 && sorted[0] >= sorted[1] * 1.45 && sorted[0] - sorted[1] >= 4.0) {
    return roundPlat(sorted[1]);
  }
  return roundPlat(sorted[0]);
}

/**
 * Computes a Rust `price_engine::calculate` compatible quote object (with anonymized seller evidence)
 * from either a WFM v2 `/top` object (`{ sell, buy }`), a WFM v2 order array, or simplified fixture ticks.
 */
export function calculateOrderbookQuote(
  rawInput,
  {
    algorithm = 'median-online-sell-v1',
    source = 'warframe.market / median-online-sell-v1',
  } = {},
) {
  let rawOrders = [];
  if (Array.isArray(rawInput)) {
    rawOrders = rawInput;
  } else if (rawInput && typeof rawInput === 'object') {
    const sell = Array.isArray(rawInput.sell) ? rawInput.sell.map(o => ({ ...o, type: 'sell' })) : [];
    const buy = Array.isArray(rawInput.buy) ? rawInput.buy.map(o => ({ ...o, type: 'buy' })) : [];
    rawOrders = [...sell, ...buy];
  }

  const ingameSell = new Map();
  const onlineSell = new Map();
  const buys = [];

  const upsertSample = (book, sellerKey, sample) => {
    const cur = book.get(sellerKey);
    if (!cur || sample.unitPrice + 1e-9 < cur.unitPrice) {
      book.set(sellerKey, { ...sample, evidence: { ...sample.evidence } });
    } else if (Math.abs(sample.unitPrice - cur.unitPrice) <= 1e-9) {
      cur.trades += sample.trades;
      cur.quantity += sample.quantity;
      cur.evidence.trades = cur.trades;
      cur.evidence.quantity = cur.quantity;
    }
  };

  for (let idx = 0; idx < rawOrders.length; idx += 1) {
    const o = rawOrders[idx];
    if (!isBaseVariantOrder(o)) continue;

    const rawStatus = String(o.user?.status ?? o.userStatus ?? o.status ?? 'ingame')
      .trim()
      .toLowerCase();
    const isIngame = rawStatus === 'ingame' || rawStatus === 'in_game';
    const isOnline = rawStatus === 'online';
    if (!isIngame && !isOnline) continue;

    const qty = parsePositiveInt(o.quantity ?? 1, 0, { min: 1, max: 99999 });
    const perTrade = parsePositiveInt(o.perTrade ?? 1, 0, { min: 1, max: 6 });
    if (!qty || !perTrade || perTrade > qty) continue;

    const plat = Number(o.packPlatinum ?? o.platinum ?? o.price);
    if (!Number.isFinite(plat) || plat <= 0 || plat > 900_000) continue;

    const unitPrice = plat / perTrade;
    const trades = Math.max(1, Math.floor(qty / perTrade));
    const side = String(o.type ?? o.orderType ?? o.order_type ?? 'sell').toLowerCase();
    if (side === 'buy') {
      buys.push(unitPrice);
      continue;
    }
    if (side !== 'sell') continue;

    const sellerId = anonymizeSellerId(o.user?.id ?? o.sellerId ?? o.userId ?? `idx_${idx}`, idx);
    const status = isIngame ? 'ingame' : 'online';
    const sample = {
      sellerId,
      unitPrice,
      trades,
      quantity: qty,
      evidence: {
        sellerId,
        unitPrice,
        platinum: plat,
        perTrade,
        quantity: qty,
        trades,
        status,
      },
    };
    if (isIngame) upsertSample(ingameSell, sellerId, sample);
    else upsertSample(onlineSell, sellerId, sample);
  }

  const activeBook = new Map(ingameSell);
  const mergeOnline = (() => {
    if (ingameSell.size >= 2 && onlineSell.size > 0) {
      const igPrices = [...ingameSell.values()].map(s => s.unitPrice).sort((a, b) => a - b);
      const onPrices = [...onlineSell.values()].map(s => s.unitPrice).sort((a, b) => a - b);
      if (onPrices.length >= 2 && igPrices[1] >= onPrices[1] * 1.8 && igPrices[1] - onPrices[1] >= 6.0) {
        return true;
      }
      return false;
    }
    return ingameSell.size < 2;
  })();

  if (mergeOnline) {
    for (const [sellerKey, sample] of onlineSell.entries()) {
      upsertSample(activeBook, sellerKey, sample);
    }
  }

  const sortedSamples = [...activeBook.values()]
    .sort((a, b) => a.unitPrice - b.unitPrice || b.trades - a.trades)
    .slice(0, 5);
  const keptSamples = trimUpperSampleOutliers(sortedSamples);
  const pairs = keptSamples.map(s => [s.unitPrice, s.trades]);
  const rawPrice = clearingPriceFromPairs(pairs);
  const price = rawPrice !== null ? roundPlat(rawPrice) : null;
  const effectivePrices =
    pairs.length >= 3 && isIsolatedLowballBaitPairs(pairs)
      ? pairs.slice(1).map(p => p[0])
      : pairs.map(p => p[0]);
  const fairRaw = effectivePrices.length > 0 ? quantile(effectivePrices, 0.5) : rawPrice;
  const fairPrice = fairRaw !== null ? roundPlat(fairRaw) : null;
  const minimumSell = keptSamples.length > 0 ? roundPlat(keptSamples[0].unitPrice) : null;
  const maximumBuy = buys.length > 0 ? roundPlat(Math.max(...buys)) : null;
  const credibleTopBid = credibleTopBidFromBuys(buys, price);
  const anchor = effectivePrices[0] ?? null;
  const supplyDepth =
    anchor !== null
      ? keptSamples
          .filter(s => s.unitPrice >= anchor - 1e-9 && s.unitPrice <= anchor * 1.15 + 3.0)
          .reduce((acc, s) => acc + s.trades, 0)
      : 0;
  const confidence =
    keptSamples.length >= 4 &&
    effectivePrices.length >= 2 &&
    effectivePrices[0] > 0 &&
    (effectivePrices[effectivePrices.length - 1] - effectivePrices[0]) / effectivePrices[0] <= 0.45
      ? 'high'
      : keptSamples.length >= 2
        ? 'medium'
        : 'low';

  return {
    price,
    fairPrice,
    minimumSell,
    maximumBuy,
    credibleTopBid,
    sampleCount: keptSamples.length,
    supplyDepth,
    confidence,
    samples: keptSamples.map(s => s.evidence),
    algorithm,
    source,
  };
}

/**
 * Classifies catalog items into 3 polling priority tiers to keep WFM request load minimal:
 * - Tier 0: Hot active items (arcane enhancements, Prime sets, >=45 ducat relic parts)
 * - Tier 1: Remaining relic rewards, Prime parts, syndicate gear
 * - Tier 2: Long-tail mods, scenes, components
 */
export function classifyCatalogTier(itemMeta = {}, requiredSlugs = null) {
  const slug = normalizeSlug(itemMeta?.slug ?? '');
  const tags = Array.isArray(itemMeta?.tags) ? itemMeta.tags : [];
  const ducats = Number(itemMeta?.ducats);
  const isRequired = requiredSlugs instanceof Set ? requiredSlugs.has(slug) : false;

  if (
    tags.includes('arcane_enhancement') ||
    (tags.includes('prime') && tags.includes('set')) ||
    (isRequired && Number.isFinite(ducats) && ducats >= 45)
  ) {
    return 0;
  }
  if (
    isRequired ||
    tags.includes('prime') ||
    tags.includes('set') ||
    tags.includes('syndicate') ||
    (Number.isFinite(ducats) && ducats >= 15)
  ) {
    return 1;
  }
  return 2;
}

export function nextAdaptivePollDelaySeconds(tier, priceChanged) {
  if (tier === 0) return priceChanged ? 1200 : 3600;
  if (tier === 1) return priceChanged ? 2400 : 7200;
  return priceChanged ? 7200 : 21600;
}
