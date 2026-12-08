/**
 * Pure domain model for TennoLedger Reference Pack Pipeline (`services/refpack-pipeline`).
 * Handles PublicExport / browse.wf / WFM snapshot diffing, canonical hashing,
 * hot-reload delta manifest construction, and Ed25519 minisign-compatible signing & verification.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
} from 'node:crypto';

export const ALLOWED_CHANNELS = new Set(['stable', 'beta', 'canary']);
export const ALLOWED_SOURCES = new Set(['public-export', 'browse-wf', 'wfm-v2', 'merged']);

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
      .map(s => s.trim())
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
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((this.windowMs - (now - list[0])) / 1000)),
      };
    }
    list.push(now);
    this.buckets.set(key, list);
    return { allowed: true, remaining: this.maxRequests - list.length, retryAfterSec: 0 };
  }
}

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value
      .map(item =>
        item === undefined || typeof item === 'function' || typeof item === 'symbol'
          ? 'null'
          : canonicalJson(item),
      )
      .join(',')}]`;
  }
  const keys = Object.keys(value)
    .filter(k => {
      const v = value[k];
      return v !== undefined && typeof v !== 'function' && typeof v !== 'symbol';
    })
    .sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function sha256Hex(data) {
  return createHash('sha256')
    .update(typeof data === 'string' || Buffer.isBuffer(data) ? data : canonicalJson(data))
    .digest('hex');
}

export function normalizeChannel(raw) {
  const ch = String(raw ?? 'stable').trim().toLowerCase();
  if (!ALLOWED_CHANNELS.has(ch)) {
    throw Error('Invalid channel');
  }
  return ch;
}

export function normalizeVersion(raw) {
  const version = String(raw ?? '').trim();
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(version)) {
    throw Error('Invalid version');
  }
  return version;
}

const FORBIDDEN_CATALOG_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeJsonValue(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sanitizeJsonValue);
  const clean = Object.create(null);
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_CATALOG_KEYS.has(key)) continue;
    clean[key] = sanitizeJsonValue(value[key]);
  }
  return Object.assign({}, clean);
}

export function sanitizeCatalogRecords(rawRecords) {
  if (!rawRecords || typeof rawRecords !== 'object' || Array.isArray(rawRecords)) {
    return Object.create(null);
  }
  const clean = Object.create(null);
  for (const key of Object.keys(rawRecords)) {
    if (FORBIDDEN_CATALOG_KEYS.has(key)) continue;
    clean[key] = sanitizeJsonValue(rawRecords[key]);
  }
  return Object.assign({}, clean);
}

/**
 * Computes deterministic diff between two key-value Warframe reference maps
 * (e.g., PublicExport uniqueName -> record or WFM slug -> item metadata).
 */
export function computeCatalogDiff(prevMap = {}, nextMap = {}) {
  const prev =
    prevMap && typeof prevMap === 'object' && !Array.isArray(prevMap) ? prevMap : Object.create(null);
  const next =
    nextMap && typeof nextMap === 'object' && !Array.isArray(nextMap) ? nextMap : Object.create(null);
  const added = Object.create(null);
  const updated = Object.create(null);
  const removed = [];

  const nextKeys = Object.keys(next)
    .filter(k => !FORBIDDEN_CATALOG_KEYS.has(k))
    .sort();
  const prevKeys = Object.keys(prev)
    .filter(k => !FORBIDDEN_CATALOG_KEYS.has(k))
    .sort();

  for (const key of nextKeys) {
    if (!Object.hasOwn(prev, key)) {
      added[key] = next[key];
    } else if (canonicalJson(prev[key]) !== canonicalJson(next[key])) {
      updated[key] = next[key];
    }
  }
  for (const key of prevKeys) {
    if (!Object.hasOwn(next, key)) {
      removed.push(key);
    }
  }

  const patch = { added, updated, removed };
  return {
    patch,
    counts: {
      added: Object.keys(added).length,
      updated: Object.keys(updated).length,
      removed: removed.length,
      totalRecords: nextKeys.length,
    },
    patchSha256: sha256Hex(patch),
  };
}

/**
 * Generates an Ed25519 keypair in PEM format + 16-char keyId fingerprint compatible
 * with minisign-style detached manifest signing.
 */
export function generateEd25519Keypair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const keyId = sha256Hex(publicKeyPem).slice(0, 16).toUpperCase();
  return { keyId, publicKeyPem, privateKeyPem };
}

export function signManifestPayload(manifest, privateKeyPem, { keyId } = {}) {
  const canonical = canonicalJson(manifest);
  const keyObj = createPrivateKey(privateKeyPem);
  const pubPem = createPublicKey(keyObj).export({ type: 'spki', format: 'pem' }).toString();
  const resolvedKeyId = keyId || sha256Hex(pubPem).slice(0, 16).toUpperCase();
  const trustedComment = `timestamp:${Math.floor(Date.now() / 1000)}\tversion:${manifest.version}\tchannel:${manifest.channel}`;
  const signingInput = Buffer.from(`${canonical}\n${trustedComment}`, 'utf8');
  const signatureB64 = cryptoSign(null, signingInput, keyObj).toString('base64');
  return {
    algorithm: 'ed25519-minisign-v1',
    keyId: resolvedKeyId,
    trustedComment,
    signatureB64,
    publicKeyPem: pubPem,
  };
}

export function verifyManifestSignature(manifest, signatureEnvelope, expectedPublicKeyPem) {
  if (!manifest || !signatureEnvelope || typeof signatureEnvelope !== 'object') {
    return { valid: false, reason: 'Missing manifest or signature envelope' };
  }
  if (signatureEnvelope.algorithm !== 'ed25519-minisign-v1') {
    return { valid: false, reason: 'Unsupported signature algorithm' };
  }
  const pubPem = typeof expectedPublicKeyPem === 'string' ? expectedPublicKeyPem.trim() : '';
  if (!pubPem) {
    return { valid: false, reason: 'Pinned public key is required' };
  }
  try {
    const canonical = canonicalJson(manifest);
    const signingInput = Buffer.from(
      `${canonical}\n${signatureEnvelope.trustedComment ?? ''}`,
      'utf8',
    );
    const sigBuf = Buffer.from(String(signatureEnvelope.signatureB64 ?? ''), 'base64');
    const ok = cryptoVerify(null, signingInput, createPublicKey(pubPem), sigBuf);
    return ok ? { valid: true, keyId: signatureEnvelope.keyId } : { valid: false, reason: 'Signature mismatch' };
  } catch (err) {
    return { valid: false, reason: err instanceof Error ? err.message : 'Verification failed' };
  }
}

export function buildDeltaManifest({
  channel,
  version,
  fromVersion,
  source,
  snapshotSha256,
  deltaSha256,
  deltaByteSize,
  counts,
  publishedAt,
  deltaPath,
}) {
  return {
    schemaVersion: 1,
    channel,
    version,
    fromVersion: fromVersion ?? null,
    source: ALLOWED_SOURCES.has(source) ? source : 'merged',
    snapshotSha256,
    deltaSha256,
    deltaByteSize,
    counts,
    hotReloadable: true,
    deltaPath,
    publishedAt,
  };
}
