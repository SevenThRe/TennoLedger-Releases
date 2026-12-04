/**
 * Pure domain model for TennoLedger Community Hub (`services/community-hub`).
 *
 * Moderated, schema-validated registry for:
 *   - `.alecatheme` color themes (strict CSS token sanitization, zero injection)
 *   - Ordis choreography / voice preset packs
 *   - Warframe / Weapon build loadouts
 *   - Bayesian community ratings & moderation workflow
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export const PACKAGE_KINDS = new Set(['theme', 'ordis_preset', 'build_loadout']);
export const MODERATION_STATUSES = new Set(['pending', 'approved', 'rejected']);

export class BadRequestError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BadRequestError';
    this.statusCode = 400;
  }
}

const SAFE_COLOR_RE =
  /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|hsla?\(\s*\d{1,3}\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;
const FORBIDDEN_CSS_RE = /(?:url\s*\(|@import|expression\s*\(|javascript:|<script|<\/style)/i;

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
  constructor(maxRequests = 90, windowMs = 60_000, maxBuckets = 10_000) {
    this.maxRequests = parsePositiveInt(maxRequests, 90);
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

export function sha256Hex(value) {
  return createHash('sha256')
    .update(typeof value === 'string' ? value : JSON.stringify(value))
    .digest('hex');
}

export function validateThemePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new BadRequestError('Invalid theme payload');
  }
  const format = String(payload.format ?? 'alecatheme').trim().toLowerCase();
  if (format !== 'alecatheme' && format !== 'tennoledger-theme-v1') {
    throw new BadRequestError('Unsupported theme format');
  }
  const tokens = payload.tokens;
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) {
    throw new BadRequestError('Theme tokens map is required');
  }
  const entries = Object.entries(tokens);
  if (entries.length === 0 || entries.length > 80) {
    throw new BadRequestError('Theme must define 1-80 color tokens');
  }
  const cleanTokens = {};
  for (const [key, val] of entries) {
    if (!/^--?[a-zA-Z0-9_-]{2,48}$/.test(key)) {
      throw new BadRequestError(`Invalid theme token key: ${key}`);
    }
    const strVal = String(val ?? '').trim();
    if (FORBIDDEN_CSS_RE.test(strVal) || !SAFE_COLOR_RE.test(strVal)) {
      throw new BadRequestError(`Unsafe or invalid CSS color value for token ${key}`);
    }
    cleanTokens[key] = strVal;
  }
  return {
    format,
    mode: payload.mode === 'light' ? 'light' : 'dark',
    tokens: cleanTokens,
  };
}

export function validateOrdisPresetPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new BadRequestError('Invalid Ordis preset payload');
  }
  const voicePreset = String(payload.voicePreset ?? 'cephalon-standard').trim();
  if (!/^[a-zA-Z0-9_-]{2,48}$/.test(voicePreset)) {
    throw new BadRequestError('Invalid voicePreset identifier');
  }
  const glitchRatio = Number(payload.glitchRatio ?? 0.25);
  if (!Number.isFinite(glitchRatio) || glitchRatio < 0 || glitchRatio > 1) {
    throw new BadRequestError('glitchRatio must be between 0 and 1');
  }
  const actions = Array.isArray(payload.actions) ? payload.actions : [];
  if (actions.length === 0 || actions.length > 32) {
    throw new BadRequestError('Ordis preset must define 1-32 choreography actions');
  }
  const cleanActions = actions.map(a => {
    const trigger = String(a?.trigger ?? '').trim();
    const cue = String(a?.cue ?? '').trim();
    if (!/^[a-zA-Z0-9_.:-]{2,48}$/.test(trigger) || !/^[a-zA-Z0-9_.-]{2,48}$/.test(cue)) {
      throw new BadRequestError('Invalid choreography action trigger or cue');
    }
    return {
      trigger,
      cue,
      sfx: typeof a?.sfx === 'string' ? a.sfx.trim().slice(0, 48) : '',
    };
  });
  return {
    voicePreset,
    glitchRatio: Number(glitchRatio.toFixed(3)),
    actions: cleanActions,
  };
}

export function validateBuildLoadoutPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new BadRequestError('Invalid build loadout payload');
  }
  const targetItem = String(payload.targetItem ?? '').trim();
  if (!targetItem || targetItem.length > 80) {
    throw new BadRequestError('targetItem is required');
  }
  const formaCount = Number(payload.formaCount ?? 0);
  if (!Number.isInteger(formaCount) || formaCount < 0 || formaCount > 20) {
    throw new BadRequestError('formaCount must be an integer 0-20');
  }
  const mods = Array.isArray(payload.mods) ? payload.mods : [];
  if (mods.length === 0 || mods.length > 12) {
    throw new BadRequestError('Build loadout must list 1-12 mods');
  }
  const cleanMods = mods.map(m => {
    const name = String(typeof m === 'string' ? m : m?.name ?? '').trim();
    if (!name || name.length > 80) throw new BadRequestError('Invalid mod name');
    const rank = typeof m === 'object' && m?.rank !== undefined ? Number(m.rank) : 10;
    if (!Number.isInteger(rank) || rank < 0 || rank > 10) throw new BadRequestError('Invalid mod rank');
    return { name, rank };
  });
  const arcanes = Array.isArray(payload.arcanes)
    ? payload.arcanes.map(a => String(a).trim().slice(0, 64)).filter(Boolean).slice(0, 2)
    : [];
  return {
    targetItem,
    formaCount,
    mods: cleanMods,
    arcanes,
    steelPathViable: payload.steelPathViable === true,
    notes: String(payload.notes ?? '').trim().slice(0, 1000),
  };
}

export function validatePackageSubmission(body) {
  if (!body || typeof body !== 'object') {
    throw new BadRequestError('Invalid submission');
  }
  const kind = String(body.kind ?? '').trim().toLowerCase();
  if (!PACKAGE_KINDS.has(kind)) {
    throw new BadRequestError('kind must be theme, ordis_preset, or build_loadout');
  }
  const slug = String(body.slug ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug || slug.length < 3 || slug.length > 64) {
    throw new BadRequestError('Invalid package slug');
  }
  const title = String(body.title ?? '').trim();
  if (!title || title.length > 80 || /[\x00-\x1f]/.test(title)) {
    throw new BadRequestError('Invalid title');
  }
  const author = String(body.author ?? '').trim();
  if (!author || author.length > 48 || /[\x00-\x1f]/.test(author)) {
    throw new BadRequestError('Invalid author');
  }
  const version = String(body.version ?? '1.0.0').trim();
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$/.test(version)) {
    throw new BadRequestError('Invalid semver version');
  }
  const description = String(body.description ?? '').trim().slice(0, 400);
  const tags = Array.isArray(body.tags)
    ? [...new Set(body.tags.map(t => String(t).trim().toLowerCase().slice(0, 24)).filter(Boolean))].slice(0, 8)
    : [];

  let payload;
  if (kind === 'theme') payload = validateThemePayload(body.payload);
  else if (kind === 'ordis_preset') payload = validateOrdisPresetPayload(body.payload);
  else payload = validateBuildLoadoutPayload(body.payload);

  return {
    kind,
    slug,
    title,
    author,
    version,
    description,
    tags,
    payload,
    payloadSha256: sha256Hex(payload),
  };
}

export function computeBayesianRating(sumStars, voteCount, priorMean = 3.8, priorWeight = 3) {
  const n = Math.max(0, Number(voteCount) || 0);
  const sum = Math.max(0, Number(sumStars) || 0);
  if (n === 0) return { average: 0, bayesian: 0, votes: 0 };
  const average = Number((sum / n).toFixed(2));
  const bayesian = Number(((priorWeight * priorMean + sum) / (priorWeight + n)).toFixed(2));
  return { average, bayesian, votes: n };
}
