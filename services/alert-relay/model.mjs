/**
 * Pure domain model for TennoLedger Always-On Alert Relay (`services/alert-relay`).
 *
 * Implements:
 *   - SSRF-safe notification target validation for Discord, Telegram, Bark, and Web Push
 *   - Price target (`price_below`, `price_above`) and WorldState (`fissure`, `arbitration`,
 *     `baro`, `invasion`, `archon_hunt`) rule matching with cooldown deduplication
 *   - Channel-specific outbound dispatch request builders
 */
import { timingSafeEqual } from 'node:crypto';

export const ALLOWED_CHANNELS = new Set(['discord', 'telegram', 'bark', 'webpush']);

export class BadRequestError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BadRequestError';
    this.statusCode = 400;
  }
}
export const ALLOWED_RULE_TYPES = new Set([
  'price_below',
  'price_above',
  'fissure',
  'arbitration',
  'baro',
  'invasion',
  'archon_hunt',
]);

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

export function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;
  if (ip === '::' || ip === '::1') return true;

  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice(7);
    if (tail.includes('.')) return isPrivateOrReservedIp(tail);
    const hexParts = tail.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const mapped = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isPrivateOrReservedIp(mapped);
      }
    }
    return true;
  }

  if (ip.includes(':')) {
    if (
      /^f[cd][0-9a-f]{2}:/.test(ip) ||
      /^fe[89ab][0-9a-f]:/.test(ip) ||
      /^fe[cdef][0-9a-f]:/.test(ip) ||
      /^ff[0-9a-f]{2}:/.test(ip) ||
      ip.startsWith('64:ff9b:') ||
      ip.startsWith('::')
    ) {
      return true;
    }
    return false;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!ipv4Match) return false;
  const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

export function isPublicHttpsUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^\d+$/.test(host) ||
      isPrivateOrReservedIp(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function validateDeliveryTarget(channel, target) {
  if (!ALLOWED_CHANNELS.has(channel)) {
    throw new BadRequestError('Unsupported notification channel');
  }
  if (!target || typeof target !== 'object') {
    throw new BadRequestError('Delivery target is required');
  }

  if (channel === 'discord') {
    const webhookUrl = String(target.webhookUrl ?? '').trim();
    if (!isPublicHttpsUrl(webhookUrl)) {
      throw new BadRequestError('Discord webhookUrl must be a public HTTPS URL');
    }
    const parsed = new URL(webhookUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      (host !== 'discord.com' && host !== 'discordapp.com' && !host.endsWith('.discord.com')) ||
      !parsed.pathname.startsWith('/api/webhooks/')
    ) {
      throw new BadRequestError('Discord webhookUrl must point to discord.com/api/webhooks/...');
    }
    return { webhookUrl };
  }

  if (channel === 'telegram') {
    const botToken = String(target.botToken ?? '').trim();
    const chatId = String(target.chatId ?? '').trim();
    if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(botToken)) {
      throw new BadRequestError('Invalid Telegram botToken format');
    }
    if (!/^-?\d{3,20}$/.test(chatId) && !/^@[a-zA-Z0-9_]{4,32}$/.test(chatId)) {
      throw new BadRequestError('Invalid Telegram chatId');
    }
    return { botToken, chatId };
  }

  if (channel === 'bark') {
    const endpointUrl = String(target.endpointUrl ?? '').trim();
    if (!isPublicHttpsUrl(endpointUrl)) {
      throw new BadRequestError('Bark endpointUrl must be a public HTTPS URL');
    }
    return { endpointUrl: endpointUrl.replace(/\/+$/, '') };
  }

  // webpush
  const endpoint = String(target.endpoint ?? '').trim();
  const p256dh = String(target.keys?.p256dh ?? target.p256dh ?? '').trim();
  const auth = String(target.keys?.auth ?? target.auth ?? '').trim();
  if (!isPublicHttpsUrl(endpoint)) {
    throw new BadRequestError('Web Push endpoint must be a public HTTPS URL');
  }
  if (p256dh.length < 16 || auth.length < 8) {
    throw new BadRequestError('Web Push keys.p256dh and keys.auth are required');
  }
  return { endpoint, keys: { p256dh, auth } };
}

export function validateAlertRule(body) {
  if (!body || typeof body !== 'object') {
    throw new BadRequestError('Invalid rule payload');
  }
  const ownerId = String(body.ownerId ?? '').trim();
  if (!/^[a-zA-Z0-9._-]{3,64}$/.test(ownerId)) {
    throw new BadRequestError('Invalid ownerId');
  }
  const ruleType = String(body.ruleType ?? '').trim().toLowerCase();
  if (!ALLOWED_RULE_TYPES.has(ruleType)) {
    throw new BadRequestError('Invalid ruleType');
  }
  const channel = String(body.channel ?? '').trim().toLowerCase();
  const target = validateDeliveryTarget(channel, body.target);
  const cooldownSec = parsePositiveInt(body.cooldownSec, 900, { min: 30, max: 86_400 });

  const cond = body.condition && typeof body.condition === 'object' ? body.condition : {};
  let condition;
  if (ruleType === 'price_below' || ruleType === 'price_above') {
    const itemSlug = String(cond.itemSlug ?? '').trim().toLowerCase();
    const targetPlat = Number(cond.targetPlat);
    if (!/^[a-z0-9_-]{2,96}$/.test(itemSlug)) {
      throw new BadRequestError('condition.itemSlug is required for price rules');
    }
    if (!Number.isFinite(targetPlat) || targetPlat <= 0 || targetPlat > 1_000_000) {
      throw new BadRequestError('condition.targetPlat must be a positive number');
    }
    condition = { itemSlug, targetPlat: Number(targetPlat.toFixed(2)) };
  } else {
    condition = {
      tier: cond.tier ? String(cond.tier).trim().toLowerCase().slice(0, 32) : '',
      missionType: cond.missionType ? String(cond.missionType).trim().toLowerCase().slice(0, 48) : '',
      steelPathOnly: cond.steelPathOnly === true,
      keyword: cond.keyword ? String(cond.keyword).trim().toLowerCase().slice(0, 64) : '',
    };
  }

  return {
    ownerId,
    label: String(body.label ?? `${ruleType}:${channel}`).trim().slice(0, 80),
    ruleType,
    channel,
    target,
    condition,
    cooldownSec,
  };
}

export function matchRuleAgainstEvent(rule, event, nowMs = Date.now()) {
  if (!rule || !event || typeof event !== 'object') return null;
  if (rule.lastTriggeredAtMs && nowMs - rule.lastTriggeredAtMs < rule.cooldownSec * 1000) {
    return null;
  }

  if (event.kind === 'price_tick' && (rule.ruleType === 'price_below' || rule.ruleType === 'price_above')) {
    const slug = String(event.itemSlug ?? '').trim().toLowerCase();
    const plat = Number(event.platinum);
    if (slug !== rule.condition.itemSlug || !Number.isFinite(plat) || plat <= 0) return null;
    const hit =
      rule.ruleType === 'price_below'
        ? plat <= rule.condition.targetPlat
        : plat >= rule.condition.targetPlat;
    if (!hit) return null;
    return {
      title: `TennoLedger Price Alert: ${slug}`,
      body: `${slug} is now ${plat}p (${rule.ruleType === 'price_below' ? '<=' : '>='} ${rule.condition.targetPlat}p)`,
    };
  }

  if (event.kind === 'worldstate' && event.eventType === rule.ruleType) {
    const c = rule.condition;
    if (c.steelPathOnly && event.steelPath !== true) return null;
    if (c.tier && String(event.tier ?? '').toLowerCase() !== c.tier) return null;
    if (c.missionType && String(event.missionType ?? '').toLowerCase() !== c.missionType) {
      return null;
    }
    if (c.keyword) {
      const hay = `${event.title ?? ''} ${event.summary ?? ''} ${event.node ?? ''} ${event.reward ?? ''}`.toLowerCase();
      if (!hay.includes(c.keyword)) return null;
    }
    return {
      title: String(event.title || `Warframe ${rule.ruleType} Alert`).slice(0, 120),
      body: String(event.summary || event.node || event.reward || 'Triggered by WorldState update').slice(0, 400),
    };
  }

  return null;
}

export function buildChannelDispatchRequest(channel, target, alert) {
  if (channel === 'discord') {
    return {
      url: target.webhookUrl,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'TennoLedger Ordis',
        embeds: [
          {
            title: alert.title,
            description: alert.body,
            color: 0x38bdf8,
          },
        ],
      }),
    };
  }
  if (channel === 'telegram') {
    return {
      url: `https://api.telegram.org/bot${target.botToken}/sendMessage`,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: target.chatId,
        text: `${alert.title}\n${alert.body}`,
      }),
    };
  }
  if (channel === 'bark') {
    return {
      url: target.endpointUrl,
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: alert.title,
        body: alert.body,
        group: 'TennoLedger',
      }),
    };
  }
  // webpush
  return {
    url: target.endpoint,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      TTL: '300',
      'X-TennoLedger-Push-Key': target.keys.p256dh,
    },
    body: JSON.stringify({
      title: alert.title,
      body: alert.body,
    }),
  };
}
