/**
 * Runtime executor for Ordis layered Web Search.
 * Uses Tauri `assistant_http_request` in desktop (inheriting Windows system HTTPS proxy
 * and resolving DPAPI `websearch_<provider>` key sentinels cleanly in Rust), with browser
 * `fetch` fallback during web preview.
 */
import { invoke } from '@tauri-apps/api/core';
import { native } from '../api.ts';
import {
  listSavedAssistantKeyProfiles,
  saveAssistantProfileKey,
  clearAssistantProfileKey,
} from '../assistantRuntime.ts';
import {
  WEB_SEARCH_CONFIG_STORAGE_KEY,
  buildAdvancedProviderRequest,
  buildBuiltinPublicSearchRequests,
  buildRelaySearchRequest,
  classifyProxyHint,
  defaultWebSearchConfig,
  parseSearchSourcePayload,
  parseStoredWebSearchConfig,
  serializeWebSearchConfig,
  webSearchKeySentinel,
  webSearchProfileKeyId,
  type PreparedHttpSearchRequest,
  type WebSearchAdvancedProviderId,
  type WebSearchConfig,
  type WebSearchResponse,
  type WebSearchResultItem,
  type WebSearchSiteFocus,
  type WebSearchSourceStatus,
} from './webSearchModel.ts';

type AssistantHttpResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

export function loadStoredWebSearchConfig(): WebSearchConfig {
  if (typeof localStorage === 'undefined') return defaultWebSearchConfig();
  try {
    return parseStoredWebSearchConfig(localStorage.getItem(WEB_SEARCH_CONFIG_STORAGE_KEY));
  } catch {
    return defaultWebSearchConfig();
  }
}

export function saveStoredWebSearchConfig(config: WebSearchConfig): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(WEB_SEARCH_CONFIG_STORAGE_KEY, serializeWebSearchConfig(config));
  } catch {
    // Ignore storage quota errors
  }
}

export async function saveWebSearchProviderKey(
  provider: Exclude<WebSearchAdvancedProviderId, 'none' | 'searxng'>,
  key: string,
): Promise<void> {
  await saveAssistantProfileKey(webSearchProfileKeyId(provider), key);
}

export async function clearWebSearchProviderKey(
  provider: Exclude<WebSearchAdvancedProviderId, 'none' | 'searxng'>,
): Promise<void> {
  await clearAssistantProfileKey(webSearchProfileKeyId(provider));
}

export async function listSavedWebSearchProviders(): Promise<string[]> {
  const all = await listSavedAssistantKeyProfiles();
  return all
    .filter(id => id.startsWith('websearch_'))
    .map(id => id.slice('websearch_'.length));
}

function classifyNetworkError(err: unknown): 'timeout' | 'network' | 'other' {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const lower = msg.toLowerCase();
  if (/timed?\s*out|timeout|deadline|etimedout|aborted/.test(lower)) return 'timeout';
  if (/connect|dns|lookup|network|reset|tls|ssl|handshake|unreachable|refused|socket|fetch/.test(lower)) {
    return 'network';
  }
  return 'other';
}

async function runPreparedHttpSearch(
  req: PreparedHttpSearchRequest,
): Promise<{ status: WebSearchSourceStatus; items: WebSearchResultItem[] }> {
  try {
    let statusCode = 0;
    let bodyText = '';

    if (native) {
      const res = await invoke<AssistantHttpResponse>('assistant_http_request', {
        request: {
          url: req.url,
          method: req.method,
          headers: req.headers,
          ...(req.body !== undefined ? { body: req.body } : {}),
          timeoutMs: req.timeoutMs,
        },
      });
      statusCode = res.status;
      bodyText = res.body;
    } else {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), req.timeoutMs);
      try {
        const res = await fetch(req.url, {
          method: req.method,
          headers: req.headers,
          ...(req.body !== undefined ? { body: req.body } : {}),
          signal: ctrl.signal,
        });
        statusCode = res.status;
        bodyText = await res.text();
      } finally {
        clearTimeout(timer);
      }
    }

    if (statusCode < 200 || statusCode >= 300) {
      return {
        status: { id: req.id, region: req.region, ok: false, count: 0, errorKind: 'http' },
        items: [],
      };
    }

    let parsed: unknown = null;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      return {
        status: { id: req.id, region: req.region, ok: false, count: 0, errorKind: 'other' },
        items: [],
      };
    }

    const items = parseSearchSourcePayload(req.parser, parsed);
    return {
      status: { id: req.id, region: req.region, ok: true, count: items.length },
      items,
    };
  } catch (err) {
    return {
      status: {
        id: req.id,
        region: req.region,
        ok: false,
        count: 0,
        errorKind: classifyNetworkError(err),
      },
      items: [],
    };
  }
}

function dedupeResults(items: WebSearchResultItem[], limit: number): WebSearchResultItem[] {
  const seen = new Set<string>();
  const out: WebSearchResultItem[] = [];
  for (const item of items) {
    const key = item.url.trim().toLowerCase().replace(/\/+$/, '');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

export async function executeWebSearch(params: {
  query: string;
  siteFocus?: WebSearchSiteFocus;
  maxResults?: number;
  lang?: 'zh' | 'en';
  configOverride?: WebSearchConfig;
}): Promise<WebSearchResponse> {
  const query = params.query.trim();
  const siteFocus: WebSearchSiteFocus = params.siteFocus ?? 'all';
  const maxResults = Math.max(1, Math.min(10, Math.round(params.maxResults ?? 6)));
  const lang = params.lang ?? 'zh';
  const config = params.configOverride ?? loadStoredWebSearchConfig();

  if (!config.enabled) {
    return {
      ok: false,
      query,
      siteFocus,
      usedLayer: 'none',
      results: [],
      sources: [],
      error: lang === 'en' ? 'Web Search is disabled in Settings.' : '已在设置中关闭联网搜索功能。',
    };
  }

  if (!query) {
    return {
      ok: false,
      query,
      siteFocus,
      usedLayer: 'none',
      results: [],
      sources: [],
      error: lang === 'en' ? 'Empty search query.' : '搜索关键词不能为空。',
    };
  }

  const allStatuses: WebSearchSourceStatus[] = [];

  // Layer 1: Optional configured relay (services/ordis-search)
  if (config.relayUrl.trim()) {
    const relayReq = buildRelaySearchRequest({
      relayUrl: config.relayUrl,
      query,
      siteFocus,
      maxResults,
      lang,
    });
    if (relayReq) {
      const relayRes = await runPreparedHttpSearch(relayReq);
      allStatuses.push(relayRes.status);
      if (relayRes.status.ok && relayRes.items.length > 0) {
        return {
          ok: true,
          query,
          siteFocus,
          usedLayer: 'relay',
          results: dedupeResults(relayRes.items, maxResults),
          sources: allStatuses,
        };
      }
    }
  }

  // Layer 2: Optional advanced BYO search provider (Tavily / Bocha / Brave / Serper / SearXNG)
  if (config.advancedProvider !== 'none') {
    let apiKeyToken: string | undefined;
    let canRun = true;
    if (config.advancedProvider !== 'searxng') {
      const saved: string[] = await listSavedWebSearchProviders().catch((): string[] => []);
      if (saved.includes(config.advancedProvider)) {
        apiKeyToken = webSearchKeySentinel(config.advancedProvider);
      } else {
        canRun = false;
      }
    }
    if (canRun) {
      const advReq = buildAdvancedProviderRequest({
        config,
        query,
        siteFocus,
        maxResults,
        apiKeyToken,
      });
      if (advReq) {
        const advRes = await runPreparedHttpSearch(advReq);
        allStatuses.push(advRes.status);
        if (advRes.status.ok && advRes.items.length > 0) {
          return {
            ok: true,
            query,
            siteFocus,
            usedLayer: 'advanced',
            results: dedupeResults(advRes.items, maxResults),
            sources: allStatuses,
          };
        }
      }
    }
  }

  // Layer 3: Built-in zero-key public JSON sources (Huiji Wiki, Official Wiki, r/Warframe)
  const builtinReqs = buildBuiltinPublicSearchRequests({ query, siteFocus, maxResults });
  const settled = await Promise.all(builtinReqs.map(req => runPreparedHttpSearch(req)));
  const collected: WebSearchResultItem[] = [];
  for (const entry of settled) {
    allStatuses.push(entry.status);
    collected.push(...entry.items);
  }

  const results = dedupeResults(collected, maxResults);
  const proxyHint = classifyProxyHint(allStatuses);

  let noticeZh: string | undefined;
  let noticeEn: string | undefined;
  if (proxyHint === 'international_unreachable') {
    if (results.length > 0) {
      noticeZh =
        '已返回国内源检索结果（海外社区源超时）。若需检索更多海外配卡讨论，开启系统代理后 Ordis 会自动增强搜索。';
      noticeEn =
        'Returned domestic results (international sources timed out). Enable your system proxy to unlock international build sources.';
    } else {
      noticeZh =
        '当前网络无法直连海外配卡源，且未检索到足够资料。若已开启系统代理可重试，或直接粘贴配卡截图/文字给 Ordis。';
      noticeEn =
        'International sources timed out and no sufficient public results were found. Retry with a system proxy, or paste a build screenshot/text directly.';
    }
  }

  return {
    ok: results.length > 0 || allStatuses.some(s => s.ok),
    query,
    siteFocus,
    usedLayer: 'builtin_public',
    results,
    sources: allStatuses,
    ...(proxyHint ? { proxyHint } : {}),
    ...(noticeZh ? { noticeZh } : {}),
    ...(noticeEn ? { noticeEn } : {}),
  };
}

export type WebSearchConnectivityReport = {
  domesticOk: boolean;
  internationalOk: boolean;
  relayOk: boolean | null;
  advancedOk: boolean | null;
  sources: WebSearchSourceStatus[];
  proxyHint?: 'international_unreachable';
};

export async function testWebSearchConnectivity(
  configOverride?: WebSearchConfig,
): Promise<WebSearchConnectivityReport> {
  const config = configOverride ?? loadStoredWebSearchConfig();
  const sources: WebSearchSourceStatus[] = [];

  let relayOk: boolean | null = null;
  if (config.relayUrl.trim()) {
    const relayReq = buildRelaySearchRequest({
      relayUrl: config.relayUrl,
      query: 'Torid',
      siteFocus: 'builds',
      maxResults: 2,
      lang: 'zh',
    });
    if (relayReq) {
      const r = await runPreparedHttpSearch(relayReq);
      sources.push(r.status);
      relayOk = r.status.ok;
    } else {
      relayOk = false;
    }
  }

  let advancedOk: boolean | null = null;
  if (config.advancedProvider !== 'none') {
    let apiKeyToken: string | undefined;
    if (config.advancedProvider !== 'searxng') {
      const saved: string[] = await listSavedWebSearchProviders().catch((): string[] => []);
      if (saved.includes(config.advancedProvider)) {
        apiKeyToken = webSearchKeySentinel(config.advancedProvider);
      }
    }
    if (config.advancedProvider === 'searxng' || apiKeyToken) {
      const advReq = buildAdvancedProviderRequest({
        config,
        query: 'Torid build',
        siteFocus: 'builds',
        maxResults: 2,
        apiKeyToken,
      });
      if (advReq) {
        const r = await runPreparedHttpSearch(advReq);
        sources.push(r.status);
        advancedOk = r.status.ok;
      } else {
        advancedOk = false;
      }
    }
  }

  const builtin = buildBuiltinPublicSearchRequests({
    query: 'Torid',
    siteFocus: 'builds',
    maxResults: 2,
  });
  const settled = await Promise.all(builtin.map(req => runPreparedHttpSearch(req)));
  for (const s of settled) {
    sources.push(s.status);
  }

  const domesticOk = sources.some(s => s.region === 'domestic' && s.ok);
  const internationalOk = sources.some(s => s.region === 'international' && s.ok);
  const proxyHint = classifyProxyHint(sources);

  return {
    domesticOk,
    internationalOk,
    relayOk,
    advancedOk,
    sources,
    ...(proxyHint ? { proxyHint } : {}),
  };
}
