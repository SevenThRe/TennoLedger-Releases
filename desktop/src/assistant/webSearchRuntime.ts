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
  detectSearchSourcePayloadError,
  extractReadableExcerptFromHtmlOrJson,
  interleaveSearchResults,
  isAllowedExcerptUrl,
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

export type NativeWebSearchTransport = {
  forceNative?: boolean;
  invokeImpl?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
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

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Request aborted', 'AbortError');
  }
  const err = new Error('Request aborted');
  err.name = 'AbortError';
  return err;
}

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ws-req-${crypto.randomUUID()}`;
  }
  return `ws-req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function invokeNativeHttpRequest(
  request: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
  },
  abortSignal?: AbortSignal,
  transport?: NativeWebSearchTransport,
): Promise<AssistantHttpResponse> {
  if (abortSignal?.aborted) {
    throw createAbortError();
  }
  const invokeFn =
    transport?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));
  const requestId = generateRequestId();
  const requestPromise = invokeFn<AssistantHttpResponse>('assistant_http_request', {
    requestId,
    request,
  });
  if (!abortSignal) {
    return await requestPromise;
  }
  return await new Promise<AssistantHttpResponse>((resolve, reject) => {
    const onAbort = () => {
      void invokeFn('assistant_http_cancel', { requestId }).catch(() => {});
      reject(createAbortError());
    };
    abortSignal.addEventListener('abort', onAbort, { once: true });
    requestPromise.then(
      value => {
        abortSignal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      err => {
        abortSignal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

async function runPreparedHttpSearch(
  req: PreparedHttpSearchRequest,
  abortSignal?: AbortSignal,
  transport?: NativeWebSearchTransport,
): Promise<{ status: WebSearchSourceStatus; items: WebSearchResultItem[] }> {
  if (abortSignal?.aborted) {
    return {
      status: { id: req.id, region: req.region, ok: false, count: 0, errorKind: 'timeout' },
      items: [],
    };
  }
  try {
    let statusCode = 0;
    let bodyText = '';
    const useNative = transport?.forceNative ?? native;

    if (useNative) {
      const res = await invokeNativeHttpRequest(
        {
          url: req.url,
          method: req.method,
          headers: req.headers,
          ...(req.body !== undefined ? { body: req.body } : {}),
          timeoutMs: req.timeoutMs,
        },
        abortSignal,
        transport,
      );
      statusCode = res.status;
      bodyText = res.body;
    } else {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), req.timeoutMs);
      const onExternalAbort = () => ctrl.abort();
      abortSignal?.addEventListener('abort', onExternalAbort, { once: true });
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
        abortSignal?.removeEventListener('abort', onExternalAbort);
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

    const payloadError = detectSearchSourcePayloadError(req.parser, parsed);
    if (payloadError) {
      return {
        status: { id: req.id, region: req.region, ok: false, count: 0, errorKind: payloadError },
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

function resolveExcerptFetchUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (
      (host === 'reddit.com' || host.endsWith('.reddit.com')) &&
      /\/comments\//i.test(parsed.pathname) &&
      !parsed.pathname.endsWith('.json')
    ) {
      parsed.pathname = `${parsed.pathname.replace(/\/+$/, '')}.json`;
      parsed.search = '?limit=8&depth=2&raw_json=1';
      return parsed.toString();
    }
  } catch {
    // Fall through to raw URL
  }
  return rawUrl.trim();
}

export async function fetchWebPageExcerpt(
  url: string,
  timeoutMs = 6_000,
  abortSignal?: AbortSignal,
  transport?: NativeWebSearchTransport,
): Promise<string | null> {
  if (abortSignal?.aborted) return null;
  if (!isAllowedExcerptUrl(url)) return null;
  const fetchUrl = resolveExcerptFetchUrl(url);
  const clampedTimeout = Math.max(1_000, Math.min(15_000, Math.round(timeoutMs)));
  const headers: Record<string, string> = {
    Accept: 'application/json, text/html;q=0.9, */*;q=0.5',
    'User-Agent': 'TennoLedgerDesktop/0.1 (Warframe Companion)',
  };

  try {
    let statusCode = 0;
    let bodyText = '';
    const useNative = transport?.forceNative ?? native;

    if (useNative) {
      const res = await invokeNativeHttpRequest(
        {
          url: fetchUrl,
          method: 'GET',
          headers,
          timeoutMs: clampedTimeout,
        },
        abortSignal,
        transport,
      );
      statusCode = res.status;
      bodyText = res.body;
    } else {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), clampedTimeout);
      const onExternalAbort = () => ctrl.abort();
      abortSignal?.addEventListener('abort', onExternalAbort, { once: true });
      try {
        const res = await fetch(fetchUrl, {
          method: 'GET',
          headers,
          signal: ctrl.signal,
        });
        statusCode = res.status;
        bodyText = await res.text();
      } finally {
        clearTimeout(timer);
        abortSignal?.removeEventListener('abort', onExternalAbort);
      }
    }

    if (statusCode < 200 || statusCode >= 300 || !bodyText.trim()) return null;
    const excerpt = extractReadableExcerptFromHtmlOrJson(fetchUrl, bodyText, 1800);
    return excerpt || null;
  } catch {
    return null;
  }
}

async function enrichTopAllowlistedResults(
  items: WebSearchResultItem[],
  forceAllAllowlisted: boolean,
  abortSignal?: AbortSignal,
  transport?: NativeWebSearchTransport,
): Promise<WebSearchResultItem[]> {
  if (abortSignal?.aborted) return items;
  const candidateIndices: number[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!isAllowedExcerptUrl(item.url)) continue;
    if (!forceAllAllowlisted && item.snippet.trim().length >= 220) continue;
    candidateIndices.push(i);
    if (candidateIndices.length >= 2) break;
  }
  if (candidateIndices.length === 0) return items;

  const excerpts = await Promise.all(
    candidateIndices.map(idx =>
      fetchWebPageExcerpt(items[idx].url, 6_000, abortSignal, transport).catch(() => null),
    ),
  );

  const next = [...items];
  for (let k = 0; k < candidateIndices.length; k++) {
    const excerpt = excerpts[k];
    if (!excerpt) continue;
    const idx = candidateIndices[k];
    const orig = next[idx];
    const updatedSnippet =
      orig.snippet.trim().length < 220 && excerpt.length > orig.snippet.trim().length
        ? excerpt.slice(0, 480)
        : orig.snippet;
    next[idx] = {
      ...orig,
      snippet: updatedSnippet,
      excerpt,
    };
  }
  return next;
}

export async function executeWebSearch(params: {
  query: string;
  siteFocus?: WebSearchSiteFocus;
  maxResults?: number;
  lang?: 'zh' | 'en';
  configOverride?: WebSearchConfig;
  fetchTopPages?: boolean;
  abortSignal?: AbortSignal;
  nativeTransport?: NativeWebSearchTransport;
}): Promise<WebSearchResponse> {
  const query = params.query.trim();
  const siteFocus: WebSearchSiteFocus = params.siteFocus ?? 'all';
  const maxResults = Math.max(1, Math.min(10, Math.round(params.maxResults ?? 6)));
  const lang = params.lang ?? 'zh';
  const config = params.configOverride ?? loadStoredWebSearchConfig();
  const { abortSignal, nativeTransport } = params;

  const cancelledResponse = (sources: WebSearchSourceStatus[] = []): WebSearchResponse => ({
    ok: false,
    query,
    siteFocus,
    usedLayer: 'none',
    results: [],
    sources,
    error: lang === 'en' ? 'Search cancelled.' : '搜索已取消。',
  });

  if (abortSignal?.aborted) {
    return cancelledResponse();
  }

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
      const relayRes = await runPreparedHttpSearch(relayReq, abortSignal, nativeTransport);
      allStatuses.push(relayRes.status);
      if (abortSignal?.aborted) return cancelledResponse(allStatuses);
      if (relayRes.status.ok && relayRes.items.length > 0) {
        const deduped = dedupeResults(relayRes.items, maxResults);
        const results =
          params.fetchTopPages === true
            ? await enrichTopAllowlistedResults(deduped, true, abortSignal, nativeTransport)
            : deduped;
        return {
          ok: true,
          query,
          siteFocus,
          usedLayer: 'relay',
          results,
          sources: allStatuses,
        };
      }
    }
  }

  // Layer 2: Optional advanced BYO search provider (Tavily / Bocha / Brave / Serper / SearXNG)
  if (config.advancedProvider !== 'none') {
    if (abortSignal?.aborted) return cancelledResponse(allStatuses);
    let apiKeyToken: string | undefined;
    let canRun = true;
    if (config.advancedProvider !== 'searxng') {
      const saved: string[] = await listSavedWebSearchProviders().catch((): string[] => []);
      if (abortSignal?.aborted) return cancelledResponse(allStatuses);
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
        const advRes = await runPreparedHttpSearch(advReq, abortSignal, nativeTransport);
        allStatuses.push(advRes.status);
        if (abortSignal?.aborted) return cancelledResponse(allStatuses);
        if (advRes.status.ok && advRes.items.length > 0) {
          const deduped = dedupeResults(advRes.items, maxResults);
          const results =
            params.fetchTopPages === true
              ? await enrichTopAllowlistedResults(deduped, true, abortSignal, nativeTransport)
              : deduped;
          return {
            ok: true,
            query,
            siteFocus,
            usedLayer: 'advanced',
            results,
            sources: allStatuses,
          };
        }
      }
    }
  }

  if (abortSignal?.aborted) return cancelledResponse(allStatuses);

  // Layer 3: Built-in zero-key public JSON sources (Huiji Wiki, Official Wiki, r/Warframe, Bilibili)
  const builtinReqs = buildBuiltinPublicSearchRequests({ query, siteFocus, maxResults });
  const settled = await Promise.all(
    builtinReqs.map(req => runPreparedHttpSearch(req, abortSignal, nativeTransport)),
  );
  const perSourceBuckets: WebSearchResultItem[][] = [];
  for (const entry of settled) {
    allStatuses.push(entry.status);
    perSourceBuckets.push(entry.items);
  }
  if (abortSignal?.aborted) return cancelledResponse(allStatuses);

  const interleaved = interleaveSearchResults(perSourceBuckets);
  const deduped = dedupeResults(interleaved, maxResults);
  const results =
    params.fetchTopPages === false
      ? deduped
      : await enrichTopAllowlistedResults(deduped, params.fetchTopPages === true, abortSignal, nativeTransport);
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

  const unsupportedSiteFocus: 'overframe' | 'youtube' | undefined =
    siteFocus === 'overframe' || siteFocus === 'youtube' ? siteFocus : undefined;
  const degradedNote = unsupportedSiteFocus
    ? lang === 'en'
      ? `Zero-key built-in search cannot query ${unsupportedSiteFocus === 'overframe' ? 'Overframe' : 'YouTube'} directly; fell back to community sources (Wiki, r/Warframe, Bilibili). Configure a Relay or BYO Search provider in Settings to search it directly.`
      : `内置免密源无法直接检索 ${unsupportedSiteFocus === 'overframe' ? 'Overframe' : 'YouTube'}，已回退至公开社区源（Wiki、r/Warframe、Bilibili）；如需直搜该站点请在设置中配置中转源或高级搜索 Key。`
    : undefined;

  return {
    ok: results.length > 0 || allStatuses.some(s => s.ok),
    query,
    siteFocus,
    usedLayer: 'builtin_public',
    results,
    sources: allStatuses,
    ...(proxyHint ? { proxyHint } : {}),
    ...(unsupportedSiteFocus ? { unsupportedSiteFocus } : {}),
    ...(degradedNote ? { degradedNote } : {}),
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
