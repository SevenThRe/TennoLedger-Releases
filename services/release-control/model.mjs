/**
 * Pure domain model for TennoLedger Release Control Plane (`services/release-control`).
 *
 * Implements:
 *   - Deterministic SHA-256 percentage bucketing for `canary` / `beta` / `stable` staged rollouts
 *   - Crash-rate auto-halt kill-switch evaluator
 *   - Ed25519 signing & verification for remote feature flags, endpoint overrides, and manifests
 *   - Privacy-scrubbing sanitizer for ingested crash reports (strips usernames, tokens, IPs, emails)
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

export const ALLOWED_CHANNELS = new Set(['canary', 'beta', 'stable']);

export class BadRequestError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BadRequestError';
    this.statusCode = 400;
  }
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
  constructor(maxRequests = 180, windowMs = 60_000, maxBuckets = 10_000) {
    this.maxRequests = parsePositiveInt(maxRequests, 180);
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

export function sha256Hex(value) {
  return createHash('sha256')
    .update(typeof value === 'string' || Buffer.isBuffer(value) ? value : canonicalJson(value))
    .digest('hex');
}

export function generateControlKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const keyId = sha256Hex(publicKeyPem).slice(0, 16).toUpperCase();
  return { keyId, publicKeyPem, privateKeyPem };
}

export function signControlPayload(payload, privateKeyPem) {
  const keyObj = createPrivateKey(privateKeyPem);
  const publicKeyPem = createPublicKey(keyObj).export({ type: 'spki', format: 'pem' }).toString();
  const keyId = sha256Hex(publicKeyPem).slice(0, 16).toUpperCase();
  const signatureB64 = cryptoSign(null, Buffer.from(canonicalJson(payload), 'utf8'), keyObj).toString(
    'base64',
  );
  return {
    algorithm: 'ed25519-v1',
    keyId,
    signatureB64,
    publicKeyPem,
  };
}

export function verifyControlPayload(payload, signature, expectedPublicKeyPem) {
  if (!payload || !signature || signature.algorithm !== 'ed25519-v1') return false;
  const pubPem = typeof expectedPublicKeyPem === 'string' ? expectedPublicKeyPem.trim() : '';
  if (!pubPem) return false;
  try {
    return cryptoVerify(
      null,
      Buffer.from(canonicalJson(payload), 'utf8'),
      createPublicKey(pubPem),
      Buffer.from(String(signature.signatureB64 ?? ''), 'base64'),
    );
  } catch {
    return false;
  }
}

export function normalizeChannel(raw) {
  const ch = String(raw ?? 'stable').trim().toLowerCase();
  if (!ALLOWED_CHANNELS.has(ch)) throw new BadRequestError('Invalid channel');
  return ch;
}

function parseSemverParts(raw) {
  const noBuild = String(raw ?? '').trim().split('+')[0];
  const dashIdx = noBuild.indexOf('-');
  const coreStr = dashIdx === -1 ? noBuild : noBuild.slice(0, dashIdx);
  const preStr = dashIdx === -1 ? '' : noBuild.slice(dashIdx + 1);
  const core = coreStr.split('.').map(part => {
    const n = Number(part);
    return Number.isFinite(n) ? n : 0;
  });
  const prerelease = preStr ? preStr.split('.') : [];
  return { core, prerelease };
}

export function compareSemver(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  const coreLen = Math.max(pa.core.length, pb.core.length);
  for (let i = 0; i < coreLen; i += 1) {
    const diff = (pa.core[i] ?? 0) - (pb.core[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }

  const aPre = pa.prerelease;
  const bPre = pb.prerelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const minLen = Math.min(aPre.length, bPre.length);
  for (let i = 0; i < minLen; i += 1) {
    const ai = aPre[i];
    const bi = bPre[i];
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) {
      const diff = Number(ai) - Number(bi);
      if (diff !== 0) return diff > 0 ? 1 : -1;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else {
      return ai < bi ? -1 : 1;
    }
  }
  if (aPre.length !== bPre.length) {
    return aPre.length > bPre.length ? 1 : -1;
  }
  return 0;
}

/**
 * Deterministic rollout bucket 0..99 from (deviceId, version).
 */
export function computeRolloutBucket(deviceId, version) {
  const digest = createHash('sha256')
    .update(`${String(deviceId || 'anonymous')}:${String(version || '')}`)
    .digest();
  return digest.readUInt32BE(0) % 100;
}

export function evaluateKillSwitch({ sessions, crashes, minSessions = 20, maxCrashRate = 0.05 }) {
  const s = Math.max(0, Number(sessions) || 0);
  const c = Math.max(0, Number(crashes) || 0);
  const rate = s > 0 ? Number((c / s).toFixed(4)) : 0;
  const triggered = s >= minSessions && rate > maxCrashRate;
  return {
    sessions: s,
    crashes: c,
    crashRate: rate,
    minSessions,
    maxCrashRate,
    triggered,
  };
}

export function validateReleaseSubmission(body) {
  if (!body || typeof body !== 'object') throw new BadRequestError('Invalid release payload');
  const channel = normalizeChannel(body.channel ?? 'stable');
  const version = String(body.version ?? '').trim();
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$/.test(version)) {
    throw new BadRequestError('Invalid semver version');
  }
  const rolloutPercent = Number(body.rolloutPercent ?? 100);
  if (!Number.isInteger(rolloutPercent) || rolloutPercent < 0 || rolloutPercent > 100) {
    throw new BadRequestError('rolloutPercent must be an integer 0-100');
  }
  const downloadUrl = String(body.downloadUrl ?? '').trim();
  let parsedUrl;
  try {
    parsedUrl = new URL(downloadUrl);
  } catch {
    throw new BadRequestError('Invalid downloadUrl');
  }
  if (parsedUrl.protocol !== 'https:' || parsedUrl.username || parsedUrl.password) {
    throw new BadRequestError('downloadUrl must be a credential-free https:// URL');
  }
  const sha256 = String(body.sha256 ?? '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sha256)) {
    throw new BadRequestError('sha256 must be a 64-character hex digest');
  }
  const minSessions = parsePositiveInt(body.minSessions, 20, { min: 1, max: 100_000 });
  const maxCrashRate = Number(body.maxCrashRate ?? 0.05);
  if (!Number.isFinite(maxCrashRate) || maxCrashRate <= 0 || maxCrashRate > 1) {
    throw new BadRequestError('maxCrashRate must be between 0 and 1');
  }

  return {
    channel,
    version,
    rolloutPercent,
    downloadUrl,
    sha256,
    signature: String(body.signature ?? '').trim().slice(0, 1024),
    notes: String(body.notes ?? '').trim().slice(0, 2000),
    minSessions,
    maxCrashRate: Number(maxCrashRate.toFixed(4)),
    halted: body.halted === true,
    haltReason: body.halted === true ? String(body.haltReason ?? 'manual_halt').slice(0, 160) : '',
  };
}

export function validateRemoteConfig(body) {
  if (!body || typeof body !== 'object') throw new BadRequestError('Invalid remote config payload');
  const channel = normalizeChannel(body.channel ?? 'stable');
  const featureFlags = {};
  if (body.featureFlags && typeof body.featureFlags === 'object' && !Array.isArray(body.featureFlags)) {
    for (const [k, v] of Object.entries(body.featureFlags)) {
      if (!/^[a-zA-Z0-9_.-]{2,64}$/.test(k)) throw new BadRequestError(`Invalid feature flag key: ${k}`);
      if (typeof v !== 'boolean' && typeof v !== 'number' && typeof v !== 'string') {
        throw new BadRequestError(`Invalid feature flag value for ${k}`);
      }
      featureFlags[k] = v;
    }
  }
  const endpointOverrides = {};
  if (
    body.endpointOverrides &&
    typeof body.endpointOverrides === 'object' &&
    !Array.isArray(body.endpointOverrides)
  ) {
    for (const [k, v] of Object.entries(body.endpointOverrides)) {
      if (!/^[a-zA-Z0-9_.-]{2,64}$/.test(k)) throw new BadRequestError(`Invalid endpoint key: ${k}`);
      let u;
      try {
        u = new URL(String(v));
      } catch {
        throw new BadRequestError(`Invalid URL for endpoint override ${k}`);
      }
      if (u.protocol !== 'https:' || u.username || u.password) {
        throw new BadRequestError(`Endpoint override ${k} must be credential-free https:// URL`);
      }
      endpointOverrides[k] = u.toString();
    }
  }
  return {
    channel,
    featureFlags,
    endpointOverrides,
  };
}

/**
 * Privacy-scrubs crash reports before persistence: redacts OS usernames in paths,
 * Bearer/JWT/API tokens, email addresses, and IPv4 addresses.
 */
export function scrubPrivacyText(text) {
  return String(text ?? '')
    .replace(/([A-Za-z]:\\Users\\)[^\\\s"']+/gi, '$1<REDACTED>')
    .replace(/(\/(?:home|Users)\/)[^/\s"']+/g, '$1<REDACTED>')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer <REDACTED>')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '<REDACTED_JWT>')
    .replace(/\b(?:sk|pk|ghp|pat)-[A-Za-z0-9_-]{12,}\b/g, '<REDACTED_KEY>')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '<REDACTED_EMAIL>')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<REDACTED_IP>');
}

export function sanitizeCrashReport(body) {
  if (!body || typeof body !== 'object') throw new BadRequestError('Invalid crash report');
  const channel = normalizeChannel(body.channel ?? 'stable');
  const version = String(body.version ?? '').trim();
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$/.test(version)) {
    throw new BadRequestError('Invalid version');
  }
  const platform = String(body.platform ?? 'windows').trim().toLowerCase().slice(0, 32);
  const errorCode = String(body.errorCode ?? 'UNHANDLED_PANIC').trim().slice(0, 64);
  const message = scrubPrivacyText(body.message ?? '').slice(0, 1000);
  const stackTrace = scrubPrivacyText(body.stackTrace ?? '').slice(0, 8000);
  const fingerprint = sha256Hex(`${version}|${errorCode}|${stackTrace.split('\n').slice(0, 3).join('\n')}`).slice(0, 16);

  return {
    channel,
    version,
    platform,
    errorCode,
    message,
    stackTrace,
    fingerprint,
  };
}
