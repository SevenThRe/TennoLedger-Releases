/**
 * Pure Web Search configuration, multi-source request builders, and response parsers for Ordis.
 * Layered zero-extra-key architecture:
 *   1) Optional self-hosted/shared relay (`services/ordis-search` or SearXNG) — zero key in client
 *   2) Built-in key-free public JSON sources (Huiji Wiki API + Official Warframe Wiki API + r/Warframe JSON + Bilibili public video search)
 *   3) Optional advanced BYO API providers (Tavily / Bocha / Brave / Serper via isolated DPAPI keys)
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import {
  buildProfileKeySentinel,
  validateAssistantBaseUrl,
} from '../assistantConfigModel.ts';

export const WEB_SEARCH_CONFIG_STORAGE_KEY = 'tennoledger.assistant.websearch.v1';

export type WebSearchAdvancedProviderId =
  | 'none'
  | 'tavily'
  | 'bocha'
  | 'brave'
  | 'serper'
  | 'searxng';

export type WebSearchSiteFocus =
  | 'all'
  | 'builds'
  | 'overframe'
  | 'bilibili'
  | 'youtube'
  | 'wiki';

export type WebSearchConfig = {
  enabled: boolean;
  relayUrl: string;
  advancedProvider: WebSearchAdvancedProviderId;
  searxngUrl: string;
};

export type WebSearchResultItem = {
  title: string;
  url: string;
  snippet: string;
  source: string;
  publishedAt?: string;
  excerpt?: string;
};

export type WebSearchSourceStatus = {
  id: string;
  region: 'domestic' | 'international' | 'relay';
  ok: boolean;
  count: number;
  errorKind?: 'timeout' | 'network' | 'http' | 'other';
};

export type WebSearchResponse = {
  ok: boolean;
  query: string;
  siteFocus: WebSearchSiteFocus;
  usedLayer: 'relay' | 'advanced' | 'builtin_public' | 'none';
  results: WebSearchResultItem[];
  sources: WebSearchSourceStatus[];
  proxyHint?: 'international_unreachable';
  unsupportedSiteFocus?: 'overframe' | 'youtube';
  degradedNote?: string;
  noticeZh?: string;
  noticeEn?: string;
  error?: string;
};

export const WEB_SEARCH_ADVANCED_PROVIDERS: readonly {
  id: WebSearchAdvancedProviderId;
  nameZh: string;
  nameEn: string;
  requiresApiKey: boolean;
}[] = [
  { id: 'none', nameZh: '不使用（仅内置免费源 / 中转）', nameEn: 'None (Built-in / Relay only)', requiresApiKey: false },
  { id: 'bocha', nameZh: '博查 AI 搜索（国内/B站快）', nameEn: 'Bocha AI Search', requiresApiKey: true },
  { id: 'tavily', nameZh: 'Tavily AI Search', nameEn: 'Tavily AI Search', requiresApiKey: true },
  { id: 'brave', nameZh: 'Brave Search API', nameEn: 'Brave Search API', requiresApiKey: true },
  { id: 'serper', nameZh: 'Serper (Google)', nameEn: 'Serper (Google)', requiresApiKey: true },
  { id: 'searxng', nameZh: 'SearXNG（本地/自托管）', nameEn: 'SearXNG (Self-hosted)', requiresApiKey: false },
] as const;

const VALID_ADV_IDS = new Set<string>(WEB_SEARCH_ADVANCED_PROVIDERS.map(p => p.id));

export function webSearchProfileKeyId(provider: Exclude<WebSearchAdvancedProviderId, 'none' | 'searxng'>): string {
  return `websearch_${provider}`;
}

export function webSearchKeySentinel(provider: Exclude<WebSearchAdvancedProviderId, 'none' | 'searxng'>): string {
  return buildProfileKeySentinel(webSearchProfileKeyId(provider));
}

export function defaultWebSearchConfig(): WebSearchConfig {
  return {
    enabled: true,
    relayUrl: '',
    advancedProvider: 'none',
    searxngUrl: 'http://127.0.0.1:8080',
  };
}

export function parseStoredWebSearchConfig(raw: string | null | undefined): WebSearchConfig {
  const fallback = defaultWebSearchConfig();
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
    const obj = parsed as Record<string, unknown>;
    const advancedProvider =
      typeof obj.advancedProvider === 'string' && VALID_ADV_IDS.has(obj.advancedProvider)
        ? (obj.advancedProvider as WebSearchAdvancedProviderId)
        : fallback.advancedProvider;
    return {
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true,
      relayUrl: typeof obj.relayUrl === 'string' ? obj.relayUrl.trim().slice(0, 512) : '',
      advancedProvider,
      searxngUrl:
        typeof obj.searxngUrl === 'string' && obj.searxngUrl.trim()
          ? obj.searxngUrl.trim().slice(0, 512)
          : fallback.searxngUrl,
    };
  } catch {
    return fallback;
  }
}

export function serializeWebSearchConfig(config: WebSearchConfig): string {
  return JSON.stringify({
    enabled: Boolean(config.enabled),
    relayUrl: config.relayUrl.trim().slice(0, 512),
    advancedProvider: VALID_ADV_IDS.has(config.advancedProvider) ? config.advancedProvider : 'none',
    searxngUrl: config.searxngUrl.trim().slice(0, 512),
  });
}

export function focusDomainsForSite(focus: WebSearchSiteFocus): string[] {
  switch (focus) {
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
      return [];
  }
}

export function buildScopedSearchQuery(
  rawQuery: string,
  focus: WebSearchSiteFocus,
  useSiteOperator: boolean,
): string {
  const clean = rawQuery.trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  const hasWarframe = /warframe|星际战甲|战甲|配卡|overframe/i.test(clean);
  const base = hasWarframe ? clean : `Warframe ${clean}`;
  if (!useSiteOperator) return base;
  const domains = focusDomainsForSite(focus);
  if (domains.length === 0) return base;
  if (domains.length === 1) return `${base} site:${domains[0]}`;
  return `${base} (${domains.map(d => `site:${d}`).join(' OR ')})`;
}

export type PreparedHttpSearchRequest = {
  id: string;
  region: 'domestic' | 'international' | 'relay';
  parser:
    | 'relay'
    | 'huiji_wiki'
    | 'official_wiki'
    | 'reddit_warframe'
    | 'bilibili_public'
    | 'tavily'
    | 'bocha'
    | 'brave'
    | 'serper'
    | 'searxng';
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
};

export function buildRelaySearchRequest(params: {
  relayUrl: string;
  query: string;
  siteFocus: WebSearchSiteFocus;
  maxResults: number;
  lang: 'zh' | 'en';
}): PreparedHttpSearchRequest | null {
  const check = validateAssistantBaseUrl(params.relayUrl, { allowPrivateNetwork: true });
  if (!check.ok) return null;
  const endpoint = check.normalizedUrl.endsWith('/api/search')
    ? check.normalizedUrl
    : `${check.normalizedUrl}/api/search`;
  return {
    id: 'ordis_relay',
    region: 'relay',
    parser: 'relay',
    url: endpoint,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: params.query.trim(),
      siteFocus: params.siteFocus,
      maxResults: Math.max(1, Math.min(10, Math.round(params.maxResults))),
      lang: params.lang,
    }),
    timeoutMs: 12_000,
  };
}

export function buildBuiltinPublicSearchRequests(params: {
  query: string;
  siteFocus: WebSearchSiteFocus;
  maxResults: number;
}): PreparedHttpSearchRequest[] {
  const cleanWikiTerm =
    params.query
      .replace(/\b(warframe|build|builds|overframe|bilibili|youtube|reddit|steel\s*path)\b/gi, '')
      .replace(/配卡|攻略|教程|怎么配|钢铁|推荐/g, '')
      .trim() || params.query.trim();
  const limit = Math.max(2, Math.min(6, Math.round(params.maxResults)));

  const huijiReq: PreparedHttpSearchRequest = {
    id: 'huiji_wiki',
    region: 'domestic',
    parser: 'huiji_wiki',
    url: `https://warframe.huijiwiki.com/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanWikiTerm)}&srlimit=${limit}&utf8=1&format=json`,
    method: 'GET',
    headers: { Accept: 'application/json' },
    timeoutMs: 8_000,
  };
  const officialReq: PreparedHttpSearchRequest = {
    id: 'official_wiki',
    region: 'international',
    parser: 'official_wiki',
    url: `https://wiki.warframe.com/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanWikiTerm)}&srlimit=${limit}&utf8=1&format=json`,
    method: 'GET',
    headers: { Accept: 'application/json' },
    timeoutMs: 8_000,
  };

  if (params.siteFocus === 'wiki') {
    return [huijiReq, officialReq];
  }

  const isBuildIntent =
    params.siteFocus === 'builds' ||
    params.siteFocus === 'overframe' ||
    /\b(build|builds|mod|mods|modding|loadout|steel\s*path|arcane|archon|helminth|forma)\b|配卡|配装|MOD|赋能|钢铁/i.test(
      params.query,
    );
  const redditQ =
    isBuildIntent && !/\bbuild\b/i.test(cleanWikiTerm)
      ? `${cleanWikiTerm} build`.trim()
      : cleanWikiTerm;
  const redditReq: PreparedHttpSearchRequest = {
    id: 'reddit_warframe',
    region: 'international',
    parser: 'reddit_warframe',
    url: `https://www.reddit.com/r/Warframe/search.json?q=${encodeURIComponent(redditQ)}&restrict_sr=1&sort=relevance&t=year&limit=${limit}`,
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': 'TennoLedgerDesktop/0.1 (Warframe Companion)',
    },
    timeoutMs: 8_000,
  };

  const biliBase = /warframe|星际战甲/i.test(cleanWikiTerm)
    ? cleanWikiTerm
    : `Warframe ${cleanWikiTerm}`;
  const term =
    (params.siteFocus === 'builds' || params.siteFocus === 'overframe' || /配卡|攻略|build/i.test(params.query)) &&
    !/配卡/i.test(biliBase)
      ? `${biliBase} 配卡`
      : biliBase;
  const bilibiliReq: PreparedHttpSearchRequest = {
    id: 'bilibili_public',
    region: 'domestic',
    parser: 'bilibili_public',
    url: `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(term)}&page_size=${limit}`,
    method: 'GET',
    headers: {
      Accept: 'application/json',
      Referer: 'https://www.bilibili.com/',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    },
    timeoutMs: 8_000,
  };

  switch (params.siteFocus) {
    case 'bilibili':
      return [bilibiliReq, huijiReq, officialReq, redditReq];
    case 'builds':
    case 'overframe':
    case 'youtube':
      return [redditReq, bilibiliReq, huijiReq, officialReq];
    case 'all':
    default:
      return [huijiReq, officialReq, redditReq, bilibiliReq];
  }
}

export function buildAdvancedProviderRequest(params: {
  config: WebSearchConfig;
  query: string;
  siteFocus: WebSearchSiteFocus;
  maxResults: number;
  apiKeyToken?: string;
}): PreparedHttpSearchRequest | null {
  const { config, query, siteFocus, maxResults, apiKeyToken } = params;
  const count = Math.max(1, Math.min(10, Math.round(maxResults)));
  const domains = focusDomainsForSite(siteFocus);

  switch (config.advancedProvider) {
    case 'tavily':
      return {
        id: 'tavily',
        region: 'international',
        parser: 'tavily',
        url: 'https://api.tavily.com/search',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKeyToken ? { Authorization: `Bearer ${apiKeyToken}` } : {}),
        },
        body: JSON.stringify({
          query: buildScopedSearchQuery(query, siteFocus, false),
          search_depth: 'basic',
          max_results: count,
          include_answer: false,
          ...(domains.length > 0 ? { include_domains: domains } : {}),
        }),
        timeoutMs: 15_000,
      };

    case 'bocha':
      return {
        id: 'bocha',
        region: 'domestic',
        parser: 'bocha',
        url: 'https://api.bochaai.com/v1/web-search',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKeyToken ? { Authorization: `Bearer ${apiKeyToken}` } : {}),
        },
        body: JSON.stringify({
          query: buildScopedSearchQuery(query, siteFocus, true),
          summary: true,
          count,
        }),
        timeoutMs: 15_000,
      };

    case 'brave':
      return {
        id: 'brave',
        region: 'international',
        parser: 'brave',
        url: `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(buildScopedSearchQuery(query, siteFocus, true))}&count=${count}`,
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(apiKeyToken ? { 'X-Subscription-Token': apiKeyToken } : {}),
        },
        timeoutMs: 15_000,
      };

    case 'serper':
      return {
        id: 'serper',
        region: 'international',
        parser: 'serper',
        url: 'https://google.serper.dev/search',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKeyToken ? { 'X-API-KEY': apiKeyToken } : {}),
        },
        body: JSON.stringify({
          q: buildScopedSearchQuery(query, siteFocus, true),
          num: count,
        }),
        timeoutMs: 15_000,
      };

    case 'searxng': {
      const check = validateAssistantBaseUrl(config.searxngUrl, { allowPrivateNetwork: true });
      if (!check.ok) return null;
      return {
        id: 'searxng',
        region: 'relay',
        parser: 'searxng',
        url: `${check.normalizedUrl}/search?q=${encodeURIComponent(buildScopedSearchQuery(query, siteFocus, true))}&format=json`,
        method: 'GET',
        headers: { Accept: 'application/json' },
        timeoutMs: 15_000,
      };
    }

    case 'none':
    default:
      return null;
  }
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

function stripHtml(text: string): string {
  return decodeHtmlEntities(text.replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

export function sanitizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function detectSearchSourcePayloadError(
  parser: PreparedHttpSearchRequest['parser'],
  payload: unknown,
): WebSearchSourceStatus['errorKind'] | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'other';
  }
  const obj = payload as Record<string, unknown>;
  if (parser === 'bilibili_public') {
    if (obj.code !== undefined && obj.code !== null) {
      const numericCode = typeof obj.code === 'number' ? obj.code : Number(obj.code);
      if (!Number.isFinite(numericCode) || numericCode !== 0) {
        return 'http';
      }
    }
  }
  return null;
}

export function interleaveSearchResults(
  buckets: readonly (readonly WebSearchResultItem[])[],
): WebSearchResultItem[] {
  const out: WebSearchResultItem[] = [];
  let maxLen = 0;
  for (const bucket of buckets) {
    if (bucket.length > maxLen) maxLen = bucket.length;
  }
  for (let i = 0; i < maxLen; i++) {
    for (const bucket of buckets) {
      if (i < bucket.length) {
        out.push(bucket[i]);
      }
    }
  }
  return out;
}

function formatEpochSecIsoDate(sec: unknown): string | null {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec <= 0 || sec > 8.64e12) {
    return null;
  }
  const date = new Date(sec * 1000);
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return null;
  return date.toISOString().slice(0, 10);
}

export function parseSearchSourcePayload(
  parser: PreparedHttpSearchRequest['parser'],
  payload: unknown,
): WebSearchResultItem[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as Record<string, unknown>;
  const out: WebSearchResultItem[] = [];

  if (parser === 'relay' && Array.isArray(obj.results)) {
    for (const item of obj.results) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const url = sanitizeHttpUrl(r.url);
      if (!url) continue;
      const title = typeof r.title === 'string' && r.title.trim() ? r.title.trim() : url;
      const snippet = typeof r.snippet === 'string' ? stripHtml(r.snippet) : '';
      out.push({
        title,
        url,
        snippet: snippet.slice(0, 480),
        source: typeof r.source === 'string' && r.source.trim() ? r.source.trim() : domainOf(url),
        ...(typeof r.publishedAt === 'string' ? { publishedAt: r.publishedAt } : {}),
      });
    }
    return out;
  }

  if (parser === 'huiji_wiki' || parser === 'official_wiki') {
    const qObj = obj.query as Record<string, unknown> | undefined;
    const list = Array.isArray(qObj?.search) ? qObj.search : [];
    const baseWiki =
      parser === 'huiji_wiki'
        ? 'https://warframe.huijiwiki.com/wiki/'
        : 'https://wiki.warframe.com/w/';
    const srcLabel = parser === 'huiji_wiki' ? 'warframe.huijiwiki.com' : 'wiki.warframe.com';
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const title = typeof r.title === 'string' ? r.title.trim() : '';
      if (!title) continue;
      out.push({
        title,
        url: `${baseWiki}${encodeURIComponent(title.replace(/ /g, '_'))}`,
        snippet: typeof r.snippet === 'string' ? stripHtml(r.snippet).slice(0, 420) : '',
        source: srcLabel,
      });
    }
    return out;
  }

  if (parser === 'reddit_warframe') {
    const data = obj.data as Record<string, unknown> | undefined;
    const children = Array.isArray(data?.children) ? data.children : [];
    for (const child of children) {
      const rec = (child as { data?: Record<string, unknown> })?.data;
      if (!rec) continue;
      const title = typeof rec.title === 'string' ? rec.title.trim() : '';
      const permalink = typeof rec.permalink === 'string' ? rec.permalink.trim() : '';
      const selftext = typeof rec.selftext === 'string' ? stripHtml(rec.selftext) : '';
      if (!title || !permalink || !permalink.startsWith('/') || permalink.startsWith('//')) continue;
      const url = sanitizeHttpUrl(`https://www.reddit.com${permalink}`);
      if (!url) continue;
      const redditPublishedAt = formatEpochSecIsoDate(rec.created_utc);
      out.push({
        title,
        url,
        snippet: (selftext || title).slice(0, 520),
        source: 'reddit.com/r/Warframe',
        ...(redditPublishedAt ? { publishedAt: redditPublishedAt } : {}),
      });
    }
    return out;
  }

  if (parser === 'bilibili_public') {
    if (detectSearchSourcePayloadError('bilibili_public', obj) !== null) {
      return out;
    }
    const data = obj.data as Record<string, unknown> | undefined;
    const list = Array.isArray(data?.result) ? data.result : [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const bvid = typeof r.bvid === 'string' ? r.bvid.trim() : '';
      if (!bvid || !/^[A-Za-z0-9_-]+$/.test(bvid)) continue;
      const title = typeof r.title === 'string' ? stripHtml(r.title) : '';
      const description = typeof r.description === 'string' ? stripHtml(r.description) : '';
      const author = typeof r.author === 'string' ? stripHtml(r.author) : '';
      const finalTitle = title || bvid;
      const snippet = (description || (author ? `UP: ${author} · ${finalTitle}` : finalTitle)).slice(0, 480);
      const biliPublishedAt = formatEpochSecIsoDate(r.pubdate);
      out.push({
        title: finalTitle,
        url: `https://www.bilibili.com/video/${bvid}`,
        snippet,
        source: 'bilibili.com',
        ...(biliPublishedAt ? { publishedAt: biliPublishedAt } : {}),
      });
    }
    return out;
  }

  if (parser === 'tavily' && Array.isArray(obj.results)) {
    for (const item of obj.results) {
      const r = item as Record<string, unknown>;
      const url = sanitizeHttpUrl(r?.url);
      if (!url) continue;
      out.push({
        title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : url,
        url,
        snippet: typeof r.content === 'string' ? stripHtml(r.content).slice(0, 480) : '',
        source: domainOf(url),
        ...(typeof r.published_date === 'string' ? { publishedAt: r.published_date } : {}),
      });
    }
    return out;
  }

  if (parser === 'bocha') {
    const webPages = (obj.data as { webPages?: { value?: unknown[] } } | undefined)?.webPages;
    for (const item of Array.isArray(webPages?.value) ? webPages.value : []) {
      const r = item as Record<string, unknown>;
      const url = sanitizeHttpUrl(r?.url);
      if (!url) continue;
      const snippet =
        typeof r.summary === 'string' && r.summary.trim()
          ? stripHtml(r.summary)
          : typeof r.snippet === 'string'
            ? stripHtml(r.snippet)
            : '';
      out.push({
        title: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : url,
        url,
        snippet: snippet.slice(0, 480),
        source: typeof r.siteName === 'string' && r.siteName.trim() ? r.siteName.trim() : domainOf(url),
        ...(typeof r.datePublished === 'string' ? { publishedAt: r.datePublished } : {}),
      });
    }
    return out;
  }

  if (parser === 'brave') {
    const list = (obj.web as { results?: unknown[] } | undefined)?.results;
    for (const item of Array.isArray(list) ? list : []) {
      const r = item as Record<string, unknown>;
      const url = sanitizeHttpUrl(r?.url);
      if (!url) continue;
      out.push({
        title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : url,
        url,
        snippet: typeof r.description === 'string' ? stripHtml(r.description).slice(0, 480) : '',
        source: domainOf(url),
      });
    }
    return out;
  }

  if (parser === 'serper' && Array.isArray(obj.organic)) {
    for (const item of obj.organic) {
      const r = item as Record<string, unknown>;
      const url = sanitizeHttpUrl(r?.link);
      if (!url) continue;
      out.push({
        title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : url,
        url,
        snippet: typeof r.snippet === 'string' ? stripHtml(r.snippet).slice(0, 480) : '',
        source: domainOf(url),
      });
    }
    return out;
  }

  if (parser === 'searxng' && Array.isArray(obj.results)) {
    for (const item of obj.results) {
      const r = item as Record<string, unknown>;
      const url = sanitizeHttpUrl(r?.url);
      if (!url) continue;
      out.push({
        title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : url,
        url,
        snippet: typeof r.content === 'string' ? stripHtml(r.content).slice(0, 480) : '',
        source: domainOf(url),
      });
    }
    return out;
  }

  return out;
}

export function classifyProxyHint(
  sources: readonly WebSearchSourceStatus[],
): 'international_unreachable' | undefined {
  const intl = sources.filter(s => s.region === 'international');
  if (intl.length === 0) return undefined;
  const allIntlNetworkFailed = intl.every(
    s => !s.ok && (s.errorKind === 'timeout' || s.errorKind === 'network'),
  );
  return allIntlNetworkFailed ? 'international_unreachable' : undefined;
}

const ALLOWED_EXCERPT_DOMAINS = [
  'warframe.huijiwiki.com',
  'wiki.warframe.com',
  'overframe.gg',
  'reddit.com',
  'forums.warframe.com',
] as const;

const ALLOWED_EXTERNAL_COMMUNITY_DOMAINS = [
  'overframe.gg',
  'bilibili.com',
  'reddit.com',
  'youtube.com',
  'youtu.be',
  'forums.warframe.com',
] as const;

function parseSafeHttpsHost(url: string): { parsed: URL; host: string } | null {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (!host) return null;
    return { parsed, host };
  } catch {
    return null;
  }
}

export function isAllowedExcerptUrl(url: string): boolean {
  const info = parseSafeHttpsHost(url);
  if (!info) return false;
  return ALLOWED_EXCERPT_DOMAINS.some(d => info.host === d || info.host.endsWith(`.${d}`));
}

export function isAllowedExternalCommunityUrl(url: string): boolean {
  const info = parseSafeHttpsHost(url);
  if (!info) return false;
  return ALLOWED_EXTERNAL_COMMUNITY_DOMAINS.some(d => info.host === d || info.host.endsWith(`.${d}`));
}

export function extractWebSearchDomainBadge(url: string): string {
  const info = parseSafeHttpsHost(url);
  return info ? info.host : domainOf(url);
}

function extractRedditJsonExcerpt(payload: unknown, limit: number): string {
  const sections: string[] = [];

  if (Array.isArray(payload)) {
    const postData = (
      payload[0] as { data?: { children?: { data?: Record<string, unknown> }[] } } | undefined
    )?.data?.children?.[0]?.data;
    if (postData) {
      const title = typeof postData.title === 'string' ? stripHtml(postData.title) : '';
      const selftext = typeof postData.selftext === 'string' ? stripHtml(postData.selftext) : '';
      if (title) sections.push(title);
      if (selftext) sections.push(selftext);
    }

    const commentChildren = (
      payload[1] as { data?: { children?: { data?: Record<string, unknown> }[] } } | undefined
    )?.data?.children;
    if (Array.isArray(commentChildren)) {
      const comments: string[] = [];
      for (const child of commentChildren) {
        const rec = child?.data;
        if (!rec || typeof rec.body !== 'string') continue;
        const author = typeof rec.author === 'string' ? rec.author.trim() : '';
        if (author.toLowerCase() === 'automoderator') continue;
        const text = stripHtml(rec.body);
        if (!text || text === '[deleted]' || text === '[removed]') continue;
        comments.push(`- ${text.slice(0, 420)}`);
        if (comments.length >= 6) break;
      }
      if (comments.length > 0) {
        sections.push(comments.join('\n'));
      }
    }
    return sections.join('\n\n').trim().slice(0, limit);
  }

  if (payload && typeof payload === 'object') {
    const children = (
      payload as { data?: { children?: { data?: Record<string, unknown> }[] } }
    )?.data?.children;
    if (Array.isArray(children)) {
      for (const child of children.slice(0, 5)) {
        const rec = child?.data;
        if (!rec) continue;
        const title = typeof rec.title === 'string' ? stripHtml(rec.title) : '';
        const text =
          typeof rec.selftext === 'string'
            ? stripHtml(rec.selftext)
            : typeof rec.body === 'string'
              ? stripHtml(rec.body)
              : '';
        const line = [title, text].filter(Boolean).join(': ');
        if (line) sections.push(line);
      }
      return sections.join('\n').trim().slice(0, limit);
    }
  }

  return '';
}

export function extractReadableExcerptFromHtmlOrJson(
  url: string,
  body: string,
  maxChars = 1800,
): string {
  if (!body || typeof body !== 'string') return '';
  const limit = Math.max(100, Math.min(8000, Math.round(maxChars)));
  const trimmed = body.trim();
  if (!trimmed) return '';

  const isReddit = /reddit\.com/i.test(url);
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (isReddit || Array.isArray(parsed)) {
        const redditText = extractRedditJsonExcerpt(parsed, limit);
        if (redditText) return redditText;
      }
    } catch {
      // Not valid JSON; continue to HTML cleaning below.
    }
  }

  const cleaned = trimmed
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(?:p|div|li|tr|section|article|h[1-6]|blockquote)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');

  const decoded = decodeHtmlEntities(cleaned);
  const lines = decoded
    .split(/\r?\n/)
    .map(line => line.replace(/[ \t\f\v]+/g, ' ').trim())
    .filter(Boolean);

  return lines.join('\n').slice(0, limit).trim();
}
