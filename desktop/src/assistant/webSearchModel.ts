/**
 * Pure Web Search configuration, multi-source request builders, and response parsers for Ordis.
 * Layered zero-extra-key architecture:
 *   1) Optional self-hosted/shared relay (`services/ordis-search` or SearXNG) — zero key in client
 *   2) Built-in key-free public JSON sources (Huiji Wiki API + Official Warframe Wiki API + r/Warframe JSON)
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
  parser: 'relay' | 'huiji_wiki' | 'official_wiki' | 'reddit_warframe' | 'tavily' | 'bocha' | 'brave' | 'serper' | 'searxng';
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
  const check = validateAssistantBaseUrl(params.relayUrl);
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

  const requests: PreparedHttpSearchRequest[] = [
    {
      id: 'huiji_wiki',
      region: 'domestic',
      parser: 'huiji_wiki',
      url: `https://warframe.huijiwiki.com/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanWikiTerm)}&srlimit=${limit}&utf8=1&format=json`,
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: 8_000,
    },
    {
      id: 'official_wiki',
      region: 'international',
      parser: 'official_wiki',
      url: `https://wiki.warframe.com/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanWikiTerm)}&srlimit=${limit}&utf8=1&format=json`,
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: 8_000,
    },
  ];

  if (params.siteFocus !== 'wiki') {
    const redditQ = `${cleanWikiTerm} build`.trim();
    requests.push({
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
    });
  }

  return requests;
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
      const check = validateAssistantBaseUrl(config.searxngUrl);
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

function stripHtml(text: string): string {
  return text
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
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
      const url = typeof r.url === 'string' ? r.url.trim() : '';
      const title = typeof r.title === 'string' ? r.title.trim() : url;
      const snippet = typeof r.snippet === 'string' ? stripHtml(r.snippet) : '';
      if (!url) continue;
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
      if (!title || !permalink) continue;
      out.push({
        title,
        url: `https://www.reddit.com${permalink}`,
        snippet: (selftext || title).slice(0, 520),
        source: 'reddit.com/r/Warframe',
        ...(typeof rec.created_utc === 'number'
          ? { publishedAt: new Date(rec.created_utc * 1000).toISOString().slice(0, 10) }
          : {}),
      });
    }
    return out;
  }

  if (parser === 'tavily' && Array.isArray(obj.results)) {
    for (const item of obj.results) {
      const r = item as Record<string, unknown>;
      const url = typeof r?.url === 'string' ? r.url.trim() : '';
      if (!url) continue;
      out.push({
        title: typeof r.title === 'string' ? r.title.trim() : url,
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
      const url = typeof r?.url === 'string' ? r.url.trim() : '';
      if (!url) continue;
      const snippet =
        typeof r.summary === 'string' && r.summary.trim()
          ? stripHtml(r.summary)
          : typeof r.snippet === 'string'
            ? stripHtml(r.snippet)
            : '';
      out.push({
        title: typeof r.name === 'string' ? r.name.trim() : url,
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
      const url = typeof r?.url === 'string' ? r.url.trim() : '';
      if (!url) continue;
      out.push({
        title: typeof r.title === 'string' ? r.title.trim() : url,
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
      const url = typeof r?.link === 'string' ? r.link.trim() : '';
      if (!url) continue;
      out.push({
        title: typeof r.title === 'string' ? r.title.trim() : url,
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
      const url = typeof r?.url === 'string' ? r.url.trim() : '';
      if (!url) continue;
      out.push({
        title: typeof r.title === 'string' ? r.title.trim() : url,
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
