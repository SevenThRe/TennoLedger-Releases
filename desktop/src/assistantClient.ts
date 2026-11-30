import { invoke } from '@tauri-apps/api/core';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText, stepCountIs, tool, type LanguageModel } from 'ai';
import { z } from 'zod';
import { native } from './api.ts';
import {
  ASSISTANT_SAVED_KEY_SENTINEL,
  buildAssistantSystemPrompt,
  extractAssistantCardsFromToolResults,
  isLoopbackBaseUrl,
  validateAssistantConfig,
  type AssistantConfig,
  type AssistantResultCard,
  type AssistantToolRunRecord,
} from './assistantConfigModel.ts';
import {
  executeAssistantTool,
  type AssistantContext,
  type AssistantToolHooks,
  type AssistantToolName,
} from './assistantModel.ts';
import type { WikiLanguage } from './wiki.ts';

type AssistantHttpResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

export type AssistantChatMessage = {
  role: 'user' | 'assistant';
  content: string;
};

export type AssistantToolActivity = {
  tool: AssistantToolName;
  status: 'running' | 'done' | 'error';
};

export type AssistantTurnResult = {
  text: string;
  toolRuns: AssistantToolRunRecord[];
  cards: AssistantResultCard[];
  finishReason: string;
};

export type AssistantConnectionTestResult = {
  ok: true;
  latencyMs: number;
  reply: string;
};

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Request aborted', 'AbortError');
  }
  const err = new Error('Request aborted');
  err.name = 'AbortError';
  return err;
}

function collectHeaders(
  input: RequestInfo | URL,
  init?: RequestInit,
): Record<string, string> {
  const merged = new Headers();
  if (typeof Request !== 'undefined' && input instanceof Request) {
    input.headers.forEach((value, key) => merged.set(key, value));
  }
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => merged.set(key, value));
  }
  const out: Record<string, string> = {};
  merged.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

async function extractBodyText(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<string | undefined> {
  const rawBody = init?.body;
  if (rawBody !== undefined && rawBody !== null) {
    if (typeof rawBody === 'string') return rawBody;
    if (rawBody instanceof URLSearchParams) return rawBody.toString();
    if (rawBody instanceof ArrayBuffer) {
      return new TextDecoder().decode(new Uint8Array(rawBody));
    }
    if (ArrayBuffer.isView(rawBody)) {
      return new TextDecoder().decode(
        new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength),
      );
    }
    if (typeof Blob !== 'undefined' && rawBody instanceof Blob) {
      return await rawBody.text();
    }
    return String(rawBody);
  }
  if (typeof Request !== 'undefined' && input instanceof Request) {
    const method = (init?.method ?? input.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      const text = await input.clone().text();
      return text || undefined;
    }
  }
  return undefined;
}

/**
 * Custom fetch adapter for Vercel AI SDK:
 * - In Tauri desktop (`native === true`), proxies requests through Rust `assistant_http_request`
 *   to avoid WebView CORS blocks and inject DPAPI-stored API keys without exposing them to JS.
 * - In non-native browser preview, falls back to standard `globalThis.fetch`.
 */
export function createAssistantFetch(options: { timeoutMs?: number } = {}): typeof fetch {
  if (!native) {
    return globalThis.fetch.bind(globalThis);
  }

  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const signal = init?.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined);
    if (signal?.aborted) {
      throw createAbortError();
    }

    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (
      init?.method ??
      (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const headers = collectHeaders(input, init);
    const body = await extractBodyText(input, init);

    const requestPromise = invoke<AssistantHttpResponse>('assistant_http_request', {
      request: {
        url,
        method,
        headers,
        body,
        timeoutMs: options.timeoutMs,
      },
    });

    let responseData: AssistantHttpResponse;
    if (signal) {
      responseData = await new Promise<AssistantHttpResponse>((resolve, reject) => {
        const onAbort = () => reject(createAbortError());
        signal.addEventListener('abort', onAbort, { once: true });
        requestPromise.then(
          value => {
            signal.removeEventListener('abort', onAbort);
            resolve(value);
          },
          err => {
            signal.removeEventListener('abort', onAbort);
            reject(err instanceof Error ? err : new Error(String(err)));
          },
        );
      });
    } else {
      responseData = await requestPromise.catch(err => {
        throw err instanceof Error ? err : new Error(String(err));
      });
    }

    const responseHeaders = new Headers();
    for (const [key, value] of Object.entries(responseData.headers ?? {})) {
      if (key.toLowerCase() === 'content-encoding' || key.toLowerCase() === 'content-length') {
        continue;
      }
      responseHeaders.set(key, value);
    }

    const responseBody = NULL_BODY_STATUSES.has(responseData.status) ? null : responseData.body;
    return new Response(responseBody, {
      status: responseData.status,
      headers: responseHeaders,
    });
  }) as typeof fetch;
}

export function resolveApiKeyForRequest(
  config: AssistantConfig,
  hasSavedKey: boolean,
  inlineApiKey = '',
): string | undefined {
  const inline = inlineApiKey.trim();
  if (inline) return inline;
  if (hasSavedKey && native) return ASSISTANT_SAVED_KEY_SENTINEL;
  if (!config.requiresApiKey || isLoopbackBaseUrl(config.baseUrl)) {
    return undefined;
  }
  return undefined;
}

export function createLanguageModel(
  config: AssistantConfig,
  resolvedApiKey: string | undefined,
  customFetch: typeof fetch,
): LanguageModel {
  const baseURL = config.baseUrl.trim().replace(/\/+$/, '');
  const modelId = config.model.trim();
  const apiKey = resolvedApiKey?.trim() || undefined;

  switch (config.protocol) {
    case 'openai': {
      const provider = createOpenAI({
        baseURL,
        apiKey: apiKey ?? 'local-no-key',
        fetch: customFetch,
      });
      return provider.chat(modelId);
    }
    case 'anthropic': {
      const provider = createAnthropic({
        baseURL,
        apiKey: apiKey ?? 'local-no-key',
        fetch: customFetch,
      });
      return provider(modelId);
    }
    case 'google': {
      const provider = createGoogleGenerativeAI({
        baseURL,
        apiKey: apiKey ?? 'local-no-key',
        fetch: customFetch,
      });
      return provider(modelId);
    }
    case 'openai-compatible':
    default: {
      const provider = createOpenAICompatible({
        name: config.presetId || 'custom',
        baseURL,
        apiKey,
        fetch: customFetch,
      });
      return provider.chatModel(modelId);
    }
  }
}

function buildSdkTools(
  ctx: AssistantContext,
  hooks: AssistantToolHooks | undefined,
  toolRuns: AssistantToolRunRecord[],
  onToolActivity?: (activity: AssistantToolActivity) => void,
) {
  const runTool = async (name: AssistantToolName, args: unknown) => {
    onToolActivity?.({ tool: name, status: 'running' });
    const result = await executeAssistantTool(ctx, name, args, hooks);
    toolRuns.push({ tool: name, args, result });
    onToolActivity?.({ tool: name, status: result.ok ? 'done' : 'error' });
    return result;
  };

  return {
    search_items: tool({
      description:
        'Search TennoLedger Warframe catalog items by English name, Chinese name, pinyin, or item ID. Returns matched item IDs, ownership counts, favorite flags, and verified Wiki URLs.',
      inputSchema: z.object({
        queries: z
          .array(z.string().min(1))
          .min(1)
          .describe('One or more search terms (e.g. ["奥罗金电池", "Orokin Cell"]).'),
        categories: z
          .array(z.string())
          .optional()
          .describe('Optional category filter (e.g. warframe, primary, mod, arcane, resource).'),
        limit: z.number().int().min(1).max(20).optional(),
        includeComponents: z.boolean().optional(),
      }),
      execute: async args => runTool('search_items', args),
    }),

    plan_farming: tool({
      description:
        'Compute missing crafting materials and overlapping Warframe farming routes for target item IDs (or the user’s current favorites when no targets are supplied).',
      inputSchema: z.object({
        itemIds: z
          .array(z.string().min(1))
          .optional()
          .describe('Target catalog item IDs resolved from search_items.'),
        goals: z
          .array(
            z.object({
              itemId: z.string().min(1),
              quantity: z.number().int().min(1).optional(),
            }),
          )
          .optional(),
        useFavoritesIfEmpty: z.boolean().optional(),
        lang: z.enum(['zh', 'en']).optional(),
        maxMaterials: z.number().int().min(1).max(30).optional(),
        maxRoutes: z.number().int().min(1).max(15).optional(),
      }),
      execute: async args => runTool('plan_farming', args),
    }),

    get_daily_snapshot: tool({
      description:
        'Get current Warframe world state and daily priorities: open-world & Duviri cycles, Arbitration schedule, top Void Fissures, high-value reward missions, active bounties, Baro Ki’Teer, weekly Circuit progress, and remaining daily Syndicate standing.',
      inputSchema: z.object({
        lang: z.enum(['zh', 'en']).optional(),
        maxFissures: z.number().int().min(1).max(20).optional(),
        maxBounties: z.number().int().min(1).max(12).optional(),
        maxArbitrations: z.number().int().min(1).max(15).optional(),
      }),
      execute: async args => runTool('get_daily_snapshot', args),
    }),

    resolve_and_open_wiki: tool({
      description:
        'Resolve verified Warframe Wiki links (Huiji Wiki for Chinese, Official Warframe Wiki for English) for an item ID or query, optionally opening the primary link in the browser.',
      inputSchema: z.object({
        itemId: z.string().optional(),
        query: z.string().optional(),
        lang: z.enum(['auto', 'zh', 'en']).optional(),
        openBrowser: z
          .boolean()
          .optional()
          .describe('Only set true when the user explicitly asks to open the page in their browser.'),
      }),
      execute: async args => runTool('resolve_and_open_wiki', args),
    }),
  };
}

export async function runAssistantTurn(params: {
  config: AssistantConfig;
  hasSavedKey: boolean;
  inlineApiKey?: string;
  lang: WikiLanguage;
  messages: readonly AssistantChatMessage[];
  ctx: AssistantContext;
  hooks?: AssistantToolHooks;
  abortSignal?: AbortSignal;
  onToolActivity?: (activity: AssistantToolActivity) => void;
}): Promise<AssistantTurnResult> {
  const {
    config,
    hasSavedKey,
    inlineApiKey = '',
    lang,
    messages,
    ctx,
    hooks,
    abortSignal,
    onToolActivity,
  } = params;

  const validation = validateAssistantConfig(config, hasSavedKey, inlineApiKey);
  if (!validation.ok) {
    const first = validation.errors[0];
    throw new Error(lang === 'en' ? first.messageEn : first.messageZh);
  }

  const resolvedApiKey = resolveApiKeyForRequest(config, hasSavedKey, inlineApiKey);
  const customFetch = createAssistantFetch({ timeoutMs: 90_000 });
  const model = createLanguageModel(config, resolvedApiKey, customFetch);
  const toolRuns: AssistantToolRunRecord[] = [];
  const tools = buildSdkTools(ctx, hooks, toolRuns, onToolActivity);

  const result = await generateText({
    model,
    system: buildAssistantSystemPrompt(lang),
    messages: messages.map(m => ({ role: m.role, content: m.content })),
    tools,
    stopWhen: stepCountIs(6),
    abortSignal,
  });

  const cards = extractAssistantCardsFromToolResults(toolRuns);
  return {
    text: result.text.trim(),
    toolRuns,
    cards,
    finishReason: String(result.finishReason ?? 'stop'),
  };
}

export async function testAssistantConnection(params: {
  config: AssistantConfig;
  hasSavedKey: boolean;
  inlineApiKey?: string;
  lang?: WikiLanguage;
  abortSignal?: AbortSignal;
}): Promise<AssistantConnectionTestResult> {
  const { config, hasSavedKey, inlineApiKey = '', lang = 'zh', abortSignal } = params;
  const validation = validateAssistantConfig(config, hasSavedKey, inlineApiKey);
  if (!validation.ok) {
    const first = validation.errors[0];
    throw new Error(lang === 'en' ? first.messageEn : first.messageZh);
  }

  const resolvedApiKey = resolveApiKeyForRequest(config, hasSavedKey, inlineApiKey);
  const customFetch = createAssistantFetch({ timeoutMs: 25_000 });
  const model = createLanguageModel(config, resolvedApiKey, customFetch);

  const startedAt = Date.now();
  const result = await generateText({
    model,
    prompt: 'Reply with OK.',
    maxOutputTokens: 16,
    abortSignal,
  });

  return {
    ok: true,
    latencyMs: Math.max(1, Date.now() - startedAt),
    reply: result.text.trim() || 'OK',
  };
}
