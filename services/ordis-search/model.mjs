/**
 * Pure model for TennoLedger's optional Ordis Web Search Relay (`services/ordis-search`).
 * Zero runtime dependencies — handles Warframe query validation, cache key normalization,
 * domain allowlisting, and upstream search provider request/response adapters.
 */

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

export function isAllowedResultUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return ALLOWED_WARFRAME_DOMAINS.some(d => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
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
    if (restrictToAllowlist && !isAllowedResultUrl(item.url)) continue;
    const key = item.url.toLowerCase().replace(/\/+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    let source = 'web';
    try {
      source = new URL(item.url).hostname.replace(/^www\./, '');
    } catch {
      // ignore
    }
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

export class MemoryTtlCache {
  constructor(ttlMs = 24 * 60 * 60 * 1000, maxEntries = 2000) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.map = new Map();
  }

  get(key, now = Date.now()) {
    const entry = this.map.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= now) {
      this.map.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key, value, now = Date.now()) {
    if (this.map.size >= this.maxEntries && !this.map.has(key)) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) this.map.delete(oldestKey);
    }
    this.map.set(key, { value, expiresAt: now + this.ttlMs });
  }
}

export class IpRateLimiter {
  constructor(maxRequests = 30, windowMs = 60 * 60 * 1000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.buckets = new Map();
  }

  allow(ip, now = Date.now()) {
    const key = String(ip || 'unknown');
    const list = (this.buckets.get(key) ?? []).filter(ts => now - ts < this.windowMs);
    if (list.length >= this.maxRequests) {
      this.buckets.set(key, list);
      return { allowed: false, remaining: 0 };
    }
    list.push(now);
    this.buckets.set(key, list);
    return { allowed: true, remaining: this.maxRequests - list.length };
  }
}
