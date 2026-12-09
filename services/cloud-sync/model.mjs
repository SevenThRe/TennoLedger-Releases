/**
 * Pure domain model for TennoLedger Zero-Knowledge E2EE Cloud Sync (`services/cloud-sync`).
 *
 * Implements:
 *   - Client crypto specification (`XChaCha20-Poly1305` + `Argon2id` + HKDF key separation)
 *   - Opaque ciphertext envelope validation (server never sees plaintext or encryption key)
 *   - Vector-clock comparison, merging, and deterministic LWW conflict resolution
 *   - Constant-time auth token hashing & sliding-window rate limiting
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export class BadRequestError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BadRequestError';
    this.statusCode = 400;
  }
}

export const CLIENT_CRYPTO_SPEC = Object.freeze({
  specVersion: 1,
  kdf: Object.freeze({
    algorithm: 'Argon2id',
    memoryKiB: 65536,
    iterations: 3,
    parallelism: 4,
    saltBytes: 16,
    outputKeyBytes: 32,
  }),
  keySeparation: Object.freeze({
    hkdf: 'HKDF-SHA256',
    encryptionKeyInfo: 'tennoledger-sync-enc-v1',
    authTokenInfo: 'tennoledger-sync-auth-v1',
    note: 'Server receives only authToken (and persists only SHA-256(authToken)); encryptionKey never leaves the device.',
  }),
  aead: Object.freeze({
    cipher: 'XChaCha20-Poly1305',
    nonceBytes: 24,
    tagBytes: 16,
    aadFormat: 'vaultId|recordKey|schemaVersion',
  }),
});

export const MAX_CIPHERTEXT_BYTES = 4 * 1024 * 1024;
const FORBIDDEN_CLOCK_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function readClockTick(clock, key) {
  if (!clock || typeof clock !== 'object' || FORBIDDEN_CLOCK_KEYS.has(key) || !Object.hasOwn(clock, key)) {
    return 0;
  }
  const tick = Number(clock[key]);
  return Number.isSafeInteger(tick) && tick > 0 ? tick : 0;
}

export function parsePositiveInt(raw, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const text = typeof raw === 'string' ? raw.trim() : String(raw);
  if (!/^\d+$/.test(text)) return fallback;
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function constantTimeHashMatch(candidateRaw, expectedSha256Hex) {
  if (typeof candidateRaw !== 'string' || !candidateRaw || typeof expectedSha256Hex !== 'string') {
    return false;
  }
  const actual = Buffer.from(sha256Hex(candidateRaw), 'hex');
  const expected = Buffer.from(expectedSha256Hex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function extractBearerToken(authHeader) {
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) return '';
  return authHeader.slice(7).trim();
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

export function validateVaultId(raw) {
  const id = String(raw ?? '').trim();
  if (!/^[a-zA-Z0-9_-]{12,80}$/.test(id)) {
    throw new BadRequestError('Invalid vaultId');
  }
  return id;
}

const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function decodeStrictBase64(raw, fieldName) {
  const text = String(raw ?? '').trim();
  if (!text || text.length % 4 !== 0 || !STRICT_BASE64_RE.test(text)) {
    throw new BadRequestError(`Invalid ${fieldName}`);
  }
  const bytes = Buffer.from(text, 'base64');
  if (bytes.toString('base64') !== text) {
    throw new BadRequestError(`Invalid ${fieldName}`);
  }
  return { text, bytes };
}

export function validateVaultRegistration(body) {
  if (!body || typeof body !== 'object') {
    throw new BadRequestError('Invalid vault registration');
  }
  const vaultId = validateVaultId(body.vaultId);
  const authToken = String(body.authToken ?? '').trim();
  if (authToken.length < 32 || authToken.length > 512) {
    throw new BadRequestError('authToken must be 32-512 characters');
  }
  const { text: kdfSaltB64, bytes: saltBytes } = decodeStrictBase64(body.kdfSaltB64, 'kdfSaltB64');
  if (saltBytes.length < 16 || saltBytes.length > 64) {
    throw new BadRequestError('kdfSaltB64 must decode to 16-64 bytes');
  }
  const kdfParams = {
    algorithm: 'Argon2id',
    memoryKiB: parsePositiveInt(body.kdfParams?.memoryKiB, 65536, { min: 16384, max: 524288 }),
    iterations: parsePositiveInt(body.kdfParams?.iterations, 3, { min: 2, max: 20 }),
    parallelism: parsePositiveInt(body.kdfParams?.parallelism, 4, { min: 1, max: 16 }),
  };
  return {
    vaultId,
    authHash: sha256Hex(authToken),
    kdfSaltB64,
    kdfParams,
  };
}

export function validateVectorClock(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestError('Invalid vectorClock');
  }
  const keys = Object.keys(raw);
  if (keys.length === 0 || keys.length > 64) {
    throw new BadRequestError('vectorClock must contain 1-64 device entries');
  }
  const clean = Object.create(null);
  for (const device of keys) {
    if (FORBIDDEN_CLOCK_KEYS.has(device) || !/^[a-zA-Z0-9._-]{3,64}$/.test(device)) {
      throw new BadRequestError('Invalid device id in vectorClock');
    }
    const tick = Number(raw[device]);
    if (!Number.isSafeInteger(tick) || tick < 1) {
      throw new BadRequestError('vectorClock counter must be a positive safe integer');
    }
    clean[device] = tick;
  }
  return Object.assign({}, clean);
}

export function compareVectorClocks(a, b) {
  const keys = new Set([
    ...Object.keys(a && typeof a === 'object' ? a : {}).filter(k => !FORBIDDEN_CLOCK_KEYS.has(k)),
    ...Object.keys(b && typeof b === 'object' ? b : {}).filter(k => !FORBIDDEN_CLOCK_KEYS.has(k)),
  ]);
  let aGreater = false;
  let bGreater = false;
  for (const key of keys) {
    const av = readClockTick(a, key);
    const bv = readClockTick(b, key);
    if (av > bv) aGreater = true;
    else if (bv > av) bGreater = true;
  }
  if (!aGreater && !bGreater) return 'equal';
  if (aGreater && !bGreater) return 'after';
  if (!aGreater && bGreater) return 'before';
  return 'concurrent';
}

export function mergeVectorClocks(a, b) {
  const merged = Object.create(null);
  if (a && typeof a === 'object') {
    for (const k of Object.keys(a)) {
      if (FORBIDDEN_CLOCK_KEYS.has(k)) continue;
      const v = readClockTick(a, k);
      if (v > 0) merged[k] = v;
    }
  }
  if (b && typeof b === 'object') {
    for (const k of Object.keys(b)) {
      if (FORBIDDEN_CLOCK_KEYS.has(k)) continue;
      const v = readClockTick(b, k);
      if (v > 0) merged[k] = Math.max(merged[k] ?? 0, v);
    }
  }
  return Object.assign({}, merged);
}

export function validateCiphertextDelta(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new BadRequestError('Invalid delta item');
  }
  const recordKey = String(raw.recordKey ?? '').trim();
  if (!/^[a-zA-Z0-9._:/-]{1,128}$/.test(recordKey)) {
    throw new BadRequestError('Invalid recordKey');
  }
  const deviceId = String(raw.deviceId ?? '').trim();
  if (FORBIDDEN_CLOCK_KEYS.has(deviceId) || !/^[a-zA-Z0-9._-]{3,64}$/.test(deviceId)) {
    throw new BadRequestError('Invalid deviceId');
  }
  const cipher = String(raw.cipher ?? 'xchacha20-poly1305').trim().toLowerCase();
  if (cipher !== 'xchacha20-poly1305') {
    throw new BadRequestError('Unsupported cipher (must be xchacha20-poly1305)');
  }
  const { text: nonceB64, bytes: nonceBytes } = decodeStrictBase64(raw.nonceB64, 'nonceB64');
  if (nonceBytes.length !== 24) {
    throw new BadRequestError('XChaCha20-Poly1305 nonce must be exactly 24 bytes');
  }
  const { text: ciphertextB64, bytes: ctBytes } = decodeStrictBase64(
    raw.ciphertextB64,
    'ciphertextB64',
  );
  if (ctBytes.length < 16 || ctBytes.length > MAX_CIPHERTEXT_BYTES) {
    throw new BadRequestError('Invalid ciphertext size');
  }
  const updatedAtMs = Number(raw.updatedAtMs);
  if (!Number.isSafeInteger(updatedAtMs) || updatedAtMs <= 0) {
    throw new BadRequestError('updatedAtMs must be a positive integer timestamp');
  }
  const vectorClock = validateVectorClock(raw.vectorClock);
  const deleted = raw.deleted === true;

  return {
    recordKey,
    deviceId,
    cipher,
    nonceB64,
    ciphertextB64,
    ciphertextSha256: sha256Hex(ctBytes),
    updatedAtMs,
    vectorClock,
    deleted,
  };
}

/**
 * Resolves incoming E2EE delta against an existing stored record using vector clocks
 * with deterministic Last-Write-Wins (LWW) tie-breaking for concurrent edits.
 */
export function resolveDeltaConflict(existing, incoming) {
  if (!existing) {
    return {
      action: 'accept',
      conflict: false,
      winner: incoming,
      mergedClock: incoming.vectorClock,
    };
  }

  const relation = compareVectorClocks(incoming.vectorClock, existing.vectorClock);
  if (relation === 'equal') {
    if (incoming.ciphertextSha256 === existing.ciphertextSha256) {
      return {
        action: 'noop',
        conflict: false,
        winner: existing,
        mergedClock: existing.vectorClock,
      };
    }
    return {
      action: 'reject_stale',
      conflict: true,
      winner: existing,
      mergedClock: existing.vectorClock,
    };
  }
  if (relation === 'after') {
    return {
      action: 'accept',
      conflict: false,
      winner: incoming,
      mergedClock: mergeVectorClocks(existing.vectorClock, incoming.vectorClock),
    };
  }
  if (relation === 'before') {
    return {
      action: 'reject_stale',
      conflict: false,
      winner: existing,
      mergedClock: existing.vectorClock,
    };
  }

  // Concurrent edit: deterministic LWW (higher updatedAtMs -> higher deviceId -> higher digest)
  const mergedClock = mergeVectorClocks(existing.vectorClock, incoming.vectorClock);
  const incomingWins =
    incoming.updatedAtMs > existing.updatedAtMs ||
    (incoming.updatedAtMs === existing.updatedAtMs && incoming.deviceId > existing.deviceId) ||
    (incoming.updatedAtMs === existing.updatedAtMs &&
      incoming.deviceId === existing.deviceId &&
      incoming.ciphertextSha256 > existing.ciphertextSha256);

  return {
    action: incomingWins ? 'accept' : 'reject_stale',
    conflict: true,
    winner: incomingWins ? { ...incoming, vectorClock: mergedClock } : existing,
    mergedClock,
  };
}
