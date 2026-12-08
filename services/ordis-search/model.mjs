/**
 * Pure model for TennoLedger's optional Ordis Web Search Relay (`services/ordis-search`).
 * Zero runtime dependencies — handles Warframe query validation, cache key normalization,
 * Bearer auth verification, spoof-resistant XFF extraction, true-LRU TTL caching,
 * domain allowlisting, and upstream search provider request/response adapters.
 */
import { timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

let persistTmpSeq = 0;

export const ALLOWED_WARFRAME_DOMAINS = Object.freeze([
  'overframe.gg',
  'bilibili.com',
  'youtube.com',
  'youtu.be',
  'wiki.warframe.com',
  'warframe.huijiwiki.com',
  'reddit.com',
  'forums.warframe.com',
  'warframe.market',
]);

export const VALID_SITE_FOCUS = new Set([
  'all',
  'builds',
  'overframe',
  'bilibili',
  'youtube',
  'wiki',
]);

export function focusDomains(siteFocus) {
  switch (siteFocus) {
    case 'overframe':
      return ['overframe.gg'];
    case 'bilibili':
      return ['bilibili.com'];
    case 'youtube':
      return ['youtube.com', 'youtu.be'];
    case 'wiki':
      return ['wiki.warframe.com', 'warframe.huijiwiki.com'];
    case 'builds':
      return ['overframe.gg', 'bilibili.com', 'youtube.com', 'reddit.com', 'wiki.warframe.com'];
    case 'all':
    default:
      return [...ALLOWED_WARFRAME_DOMAINS];
  }
}

export function normalizeSearchInput(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid JSON request body' };
  }
  const query = typeof raw.query === 'string' ? raw.query.trim().replace(/\s+/g, ' ') : '';
  if (!query) {
    return { ok: false, error: 'query is required' };
  }
  if (query.length > 200) {
    return { ok: false, error: 'query exceeds 200 characters' };
  }
  const siteFocus =
    typeof raw.siteFocus === 'string' && VALID_SITE_FOCUS.has(raw.siteFocus)
      ? raw.siteFocus
      : 'all';
  const maxResultsRaw = Number(raw.maxResults ?? 6);
  const maxResults = Number.isFinite(maxResultsRaw)
    ? Math.max(1, Math.min(10, Math.round(maxResultsRaw)))
    : 6;
  const lang = raw.lang === 'en' ? 'en' : 'zh';
  return { ok: true, value: { query, siteFocus, maxResults, lang } };
}

export function cacheKeyForQuery(input) {
  return `${input.siteFocus}|${input.lang}|${input.maxResults}|${input.query.toLowerCase()}`;
}

export function parsePositiveInt(raw, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const text = typeof raw === 'string' ? raw.trim() : String(raw);
  if (!/^\d+$/.test(text)) return fallback;
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function isAuthorizedBearer(authHeader, expectedKey) {
  if (!expectedKey) return true;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) return false;
  const provided = authHeader.slice(7).trim();
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(String(expectedKey), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Extracts client IP using the rightmost untrusted hop in X-Forwarded-For so
 * callers cannot spoof their rate-limit bucket by prepending fake IPs.
 */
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
      const hopCount = parsePositiveInt(trustedProxyHops, 1, { min: 1, max: 16 });
      const idx = Math.max(0, hops.length - hopCount);
      return hops[idx];
    }
  }
  return remoteAddress || 'unknown';
}

export function isSafeHttpUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    return Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isAllowedResultUrl(urlString) {
  if (!isSafeHttpUrl(urlString)) return false;
  const host = new URL(urlString).hostname.toLowerCase().replace(/^www\./, '');
  return ALLOWED_WARFRAME_DOMAINS.some(d => host === d || host.endsWith(`.${d}`));
}

export function stripHtml(text) {
  return String(text ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildUpstreamRequest(provider, apiKey, input) {
  const domains = focusDomains(input.siteFocus);
  const baseQuery = /warframe|星际战甲|战甲|配卡|overframe/i.test(input.query)
    ? input.query
    : `Warframe ${input.query}`;
  const siteClause =
    domains.length > 0 && domains.length <= 5
      ? ` (${domains.map(d => `site:${d}`).join(' OR ')})`
      : '';

  switch (provider) {
    case 'tavily':
      return {
        url: 'https://api.tavily.com/search',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          query: baseQuery,
          search_depth: 'basic',
          max_results: input.maxResults,
          include_domains: domains,
          include_answer: false,
        }),
      };
    case 'bocha':
      return {
        url: 'https://api.bochaai.com/v1/web-search',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          query: `${baseQuery}${siteClause}`,
          summary: true,
          count: input.maxResults,
        }),
      };
    case 'brave':
      return {
        url: `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(`${baseQuery}${siteClause}`)}&count=${input.maxResults}`,
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'X-Subscription-Token': apiKey,
        },
      };
    case 'serper':
      return {
        url: 'https://google.serper.dev/search',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-KEY': apiKey,
        },
        body: JSON.stringify({
          q: `${baseQuery}${siteClause}`,
          num: input.maxResults,
        }),
      };
    default:
      return null;
  }
}

export function parseUpstreamResponse(provider, payload, maxResults, restrictToAllowlist = true) {
  if (!payload || typeof payload !== 'object') return [];
  const raw = [];

  if (provider === 'tavily' && Array.isArray(payload.results)) {
    for (const r of payload.results) {
      raw.push({
        title: String(r?.title ?? r?.url ?? '').trim(),
        url: String(r?.url ?? '').trim(),
        snippet: stripHtml(r?.content ?? '').slice(0, 480),
        publishedAt: typeof r?.published_date === 'string' ? r.published_date : undefined,
      });
    }
  } else if (provider === 'bocha') {
    const list = payload?.data?.webPages?.value ?? [];
    for (const r of list) {
      raw.push({
        title: String(r?.name ?? r?.url ?? '').trim(),
        url: String(r?.url ?? '').trim(),
        snippet: stripHtml(r?.summary || r?.snippet || '').slice(0, 480),
        publishedAt: typeof r?.datePublished === 'string' ? r.datePublished : undefined,
      });
    }
  } else if (provider === 'brave') {
    const list = payload?.web?.results ?? [];
    for (const r of list) {
      raw.push({
        title: String(r?.title ?? r?.url ?? '').trim(),
        url: String(r?.url ?? '').trim(),
        snippet: stripHtml(r?.description ?? '').slice(0, 480),
      });
    }
  } else if (provider === 'serper' && Array.isArray(payload.organic)) {
    for (const r of payload.organic) {
      raw.push({
        title: String(r?.title ?? r?.link ?? '').trim(),
        url: String(r?.link ?? '').trim(),
        snippet: stripHtml(r?.snippet ?? '').slice(0, 480),
      });
    }
  }

  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item.url) continue;
    if (!isSafeHttpUrl(item.url)) continue;
    if (restrictToAllowlist && !isAllowedResultUrl(item.url)) continue;
    const key = item.url.toLowerCase().replace(/\/+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    const source = new URL(item.url).hostname.replace(/^www\./, '') || 'web';
    out.push({
      title: item.title || item.url,
      url: item.url,
      snippet: item.snippet,
      source,
      ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
    });
    if (out.length >= maxResults) break;
  }
  return out;
}

/**
 * True LRU + TTL cache with optional atomic JSON disk persistence.
 */
export class MemoryTtlCache {
  constructor(
    ttlMs = 24 * 60 * 60 * 1000,
    maxEntries = 2000,
    { persistPath = '', now = Date.now, persistDebounceMs = 0 } = {},
  ) {
    this.ttlMs = Number.isFinite(ttlMs) && ttlMs > 0 ? Math.floor(ttlMs) : 24 * 60 * 60 * 1000;
    this.maxEntries = Number.isFinite(maxEntries) && maxEntries >= 1 ? Math.floor(maxEntries) : 2000;
    this.persistPath = typeof persistPath === 'string' ? persistPath.trim() : '';
    this.nowFn = typeof now === 'function' ? now : Date.now;
    this.persistDebounceMs =
      Number.isFinite(persistDebounceMs) && persistDebounceMs > 0 ? Math.floor(persistDebounceMs) : 0;
    this.persistTimer = null;
    this.persistInFlight = null;
    this.persistDirty = false;
    this.map = new Map();
    if (this.persistPath) {
      this.loadFromDisk(this.nowFn());
    }
  }

  get size() {
    return this.map.size;
  }

  get(key, now = Date.now()) {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      this.map.delete(key);
      return null;
    }
    // Promote to most-recently-used position.
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  set(key, value, now = Date.now()) {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      this.pruneExpired(now);
      while (this.map.size >= this.maxEntries) {
        const lruKey = this.map.keys().next().value;
        if (lruKey === undefined) break;
        this.map.delete(lruKey);
      }
    }
    this.map.set(key, { value, expiresAt: now + this.ttlMs });
    if (this.persistPath) {
      if (this.persistDebounceMs > 0) {
        this.schedulePersist();
      } else {
        this.saveToDisk(now);
      }
    }
  }

  cancelScheduledPersist() {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
  }

  schedulePersist() {
    if (!this.persistPath) return;
    this.persistDirty = true;
    this.cancelScheduledPersist();
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.flushAsync(this.nowFn());
    }, this.persistDebounceMs);
    if (typeof this.persistTimer.unref === 'function') {
      this.persistTimer.unref();
    }
  }

  async flushAsync(now) {
    if (!this.persistPath) return false;
    this.cancelScheduledPersist();
    let lastOk = true;
    while (this.persistInFlight || this.persistDirty) {
      if (this.persistInFlight) {
        lastOk = await this.persistInFlight;
        continue;
      }
      this.persistDirty = false;
      const flushNow = Number.isFinite(now) ? now : this.nowFn();
      const run = this.saveToDiskAsync(flushNow);
      this.persistInFlight = run;
      try {
        lastOk = await run;
      } finally {
        if (this.persistInFlight === run) {
          this.persistInFlight = null;
        }
      }
    }
    return lastOk;
  }

  pruneExpired(now = Date.now()) {
    for (const [key, entry] of this.map) {
      if (entry.expiresAt <= now) {
        this.map.delete(key);
      }
    }
  }

  loadFromDisk(now = Date.now()) {
    if (!this.persistPath) return 0;
    try {
      const raw = readFileSync(this.persistPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.entries)) {
        return 0;
      }
      this.map.clear();
      let loaded = 0;
      for (const item of parsed.entries) {
        if (!item || typeof item.key !== 'string' || typeof item.expiresAt !== 'number') continue;
        if (item.expiresAt <= now) continue;
        if (this.map.size >= this.maxEntries) {
          const oldest = this.map.keys().next().value;
          if (oldest !== undefined) this.map.delete(oldest);
        }
        this.map.set(item.key, { value: item.value, expiresAt: item.expiresAt });
        loaded += 1;
      }
      return loaded;
    } catch {
      return 0;
    }
  }

  saveToDisk(now = Date.now()) {
    if (!this.persistPath) return false;
    this.cancelScheduledPersist();
    this.persistDirty = false;
    this.pruneExpired(now);
    const entries = [];
    for (const [key, entry] of this.map) {
      entries.push({ key, value: entry.value, expiresAt: entry.expiresAt });
    }
    persistTmpSeq += 1;
    const tmp = `${this.persistPath}.${process.pid}.${Date.now()}.${persistTmpSeq}.tmp`;
    try {
      mkdirSync(dirname(this.persistPath), { recursive: true });
      writeFileSync(tmp, JSON.stringify({ schemaVersion: 1, entries }), 'utf8');
      renameSync(tmp, this.persistPath);
      return true;
    } catch {
      try {
        unlinkSync(tmp);
      } catch {
        // ignore missing tmp
      }
      return false;
    }
  }

  async saveToDiskAsync(now = Date.now()) {
    if (!this.persistPath) return false;
    this.pruneExpired(now);
    const entries = [];
    for (const [key, entry] of this.map) {
      entries.push({ key, value: entry.value, expiresAt: entry.expiresAt });
    }
    persistTmpSeq += 1;
    const tmp = `${this.persistPath}.${process.pid}.${Date.now()}.${persistTmpSeq}.tmp`;
    try {
      await mkdir(dirname(this.persistPath), { recursive: true });
      await writeFile(tmp, JSON.stringify({ schemaVersion: 1, entries }), 'utf8');
      await rename(tmp, this.persistPath);
      return true;
    } catch {
      await unlink(tmp).catch(() => {});
      return false;
    }
  }
}

export class IpRateLimiter {
  constructor(maxRequests = 30, windowMs = 60 * 60 * 1000, maxBuckets = 10_000) {
    this.maxRequests = Number.isFinite(maxRequests) && maxRequests >= 1 ? Math.floor(maxRequests) : 30;
    this.windowMs = Number.isFinite(windowMs) && windowMs >= 1 ? Math.floor(windowMs) : 60 * 60 * 1000;
    this.maxBuckets = Number.isFinite(maxBuckets) && maxBuckets >= 1 ? Math.floor(maxBuckets) : 10_000;
    this.buckets = new Map();
  }

  prune(now = Date.now()) {
    for (const [key, list] of this.buckets) {
      const active = list.filter(ts => now - ts < this.windowMs);
      if (active.length === 0) {
        this.buckets.delete(key);
      } else if (active.length !== list.length) {
        this.buckets.set(key, active);
      }
    }
  }

  allow(ip, now = Date.now()) {
    const key = String(ip || 'unknown');
    const existing = this.buckets.get(key);
    const list = (existing ?? []).filter(ts => now - ts < this.windowMs);
    if (existing !== undefined) {
      this.buckets.delete(key);
    } else if (this.buckets.size >= this.maxBuckets) {
      this.prune(now);
      while (this.buckets.size >= this.maxBuckets) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey === undefined) break;
        this.buckets.delete(oldestKey);
      }
    }
    if (list.length >= this.maxRequests) {
      this.buckets.set(key, list);
      const retryAfterMs = Math.max(1000, this.windowMs - (now - list[0]));
      return { allowed: false, remaining: 0, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
    }
    list.push(now);
    this.buckets.set(key, list);
    return { allowed: true, remaining: this.maxRequests - list.length, retryAfterSec: 0 };
  }
}
