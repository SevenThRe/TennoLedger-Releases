import { Channel, invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText, stepCountIs, streamText, tool, type LanguageModel } from 'ai';
import { z } from 'zod';
import { native } from './api.ts';
import {
  ASSISTANT_SAVED_KEY_SENTINEL,
  buildModelsEndpointRequest,
  buildProfileKeySentinel,
  extractAssistantCardsFromToolResults,
  isLoopbackBaseUrl,
  parseProviderModelsResponse,
  validateAssistantBaseUrl,
  validateAssistantConfig,
  type AssistantConfig,
  type AssistantRemoteModel,
  type AssistantResultCard,
  type AssistantToolCallingSupport,
  type AssistantToolRunRecord,
} from './assistantConfigModel.ts';
import type {
  AssistantContext,
  AssistantToolHooks,
  AssistantToolName,
} from './assistantModel.ts';
import {
  extractTurnWorkingMemory,
  type TurnWorkingMemory,
} from './assistant/contextWindowModel.ts';
import { redactSecrets } from './assistant/errorModel.ts';
import { compactToolResultForModel } from './assistant/payloadBudgetModel.ts';
import {
  buildLayeredSystemPrompt,
  type AssistantAmbientContext,
  type AssistantPersona,
} from './assistant/promptModel.ts';
import { buildFollowUpChips, type FollowUpChip } from './assistant/suggestionsModel.ts';
import {
  COHESIVE_TOOL_SCHEMAS,
  ON_DEMAND_TOOL_SCHEMAS,
  dispatchCohesiveTool,
  formatToolCallSummary,
  type CanonicalCohesiveToolName,
  type CohesiveToolName,
} from './assistant/toolSchemas.ts';
import {
  decodeLoadoutShareCode,
  encodeLoadoutShareCode,
  resolveBuildLoadout,
  resolveProposalToDraft,
  type LoadoutCatalogItem,
  type LoadoutDraft,
  type RawBuildProposalInput,
} from './assistant/loadoutModel.ts';
import {
  deleteSavedLoadout,
  fetchMissingPurchaseQuotes,
  listSavedLoadouts,
  renameSavedLoadout,
  saveAdoptedLoadout,
  type SavedLoadoutEntry,
} from './assistant/loadoutRuntime.ts';
import { executeWebSearch } from './assistant/webSearchRuntime.ts';
import { searchText } from './searchText.ts';
import {
  parseOrdisQuipPack,
  type OrdisQuipPack,
} from './ordisReactionModel.ts';
import {
  NATIVE_ORDIS_DIRECTOR_EVENT,
  ORDIS_DIRECTOR_EVENT,
  buildDirectorCueFromToolArgs,
  deriveDirectorCueFromToolResult,
  extractOrdisDirectorTags,
  shouldEnableOrdisPerformTool,
  splitStreamedDirectorPrefix,
  type OrdisDirectorCue,
} from './ordisDirectorModel.ts';
import {
  BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS,
  ORDIS_CHOREOGRAPHY_STORAGE_KEY,
  buildLocalAiChoreographySpec,
  compileChoreographyClipToCue,
  matchChoreographyClipByText,
  parseChoreographyPackJson,
  parseStoredChoreographyClips,
  type OrdisChoreographyClip,
} from './ordisChoreographyPackModel.ts';
import type { WikiLanguage } from './wiki.ts';

function dispatchOrdisDirectorCue(cue: OrdisDirectorCue): void {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent<OrdisDirectorCue>(ORDIS_DIRECTOR_EVENT, { detail: cue }),
      );
    } catch {
      // Ignore non-browser environments.
    }
  }
  if (native) {
    void emit(NATIVE_ORDIS_DIRECTOR_EVENT, cue).catch(() => {});
  }
}

type AssistantHttpResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

type AssistantStreamEvent =
  | { event: 'headers'; status: number; headers: Record<string, string> }
  | { event: 'chunk'; dataBase64: string }
  | { event: 'end' }
  | { event: 'error'; message: string };

export type AssistantImageAttachment = {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
};

export type AssistantChatMessage = {
  role: 'user' | 'assistant';
  content: string;
  images?: readonly AssistantImageAttachment[];
};

export type AssistantToolActivity = {
  tool: AssistantToolName | CohesiveToolName | string;
  detail?: string;
  summary?: string;
  status: 'running' | 'done' | 'error';
  durationMs?: number;
};

export type AssistantStepTrace = {
  stepIndex: number;
  toolName: string;
  summary: string;
  argsPreview: string;
  args?: Record<string, unknown>;
  originalBytes: number;
  compactedBytes: number;
  truncatedForModel: boolean;
  durationMs: number;
  ok: boolean;
  error?: string;
};

export type AssistantTurnTelemetry = {
  profileId: string;
  modelId: string;
  finishReason: string;
  totalDurationMs: number;
  firstTokenMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  steps: AssistantStepTrace[];
};

export type AssistantTurnResult = {
  text: string;
  reasoning: string;
  toolRuns: AssistantToolRunRecord[];
  cards: AssistantResultCard[];
  memory?: TurnWorkingMemory;
  followUps: FollowUpChip[];
  telemetry: AssistantTurnTelemetry;
  finishReason: string;
  hitStepLimit: boolean;
};

export type AssistantConnectionTestResult = {
  ok: true;
  latencyMs: number;
  reply: string;
  toolCalling: AssistantToolCallingSupport;
  toolCallingWarningZh?: string;
  toolCallingWarningEn?: string;
};

export type AssistantFetchedModelsResult = {
  models: AssistantRemoteModel[];
  source: 'remote';
  fetchedAt: string;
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

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `req-${crypto.randomUUID()}`;
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function decodeBase64ToBytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const out = new Uint8Array(Math.max(0, Math.floor((clean.length * 3) / 4) - padding));
  let ptr = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_ALPHABET.indexOf(clean[i]);
    const c1 = B64_ALPHABET.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? 0 : B64_ALPHABET.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? 0 : B64_ALPHABET.indexOf(clean[i + 3]);
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (ptr < out.length) out[ptr++] = (triple >> 16) & 0xff;
    if (ptr < out.length) out[ptr++] = (triple >> 8) & 0xff;
    if (ptr < out.length) out[ptr++] = triple & 0xff;
  }
  return out;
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

function buildSanitizedResponseHeaders(rawHeaders: Record<string, string> | undefined): Headers {
  const responseHeaders = new Headers();
  for (const [key, value] of Object.entries(rawHeaders ?? {})) {
    const lower = key.toLowerCase();
    if (lower === 'content-encoding' || lower === 'content-length') {
      continue;
    }
    responseHeaders.set(key, value);
  }
  return responseHeaders;
}

/**
 * Custom fetch adapter for Vercel AI SDK:
 * - In Tauri desktop (`native === true`):
 *   - When `stream: true`, opens a true async SSE/chunk stream via Rust `assistant_http_stream`
 *     over Tauri `Channel`, bridged into a standard Web `ReadableStream`, with real backend TCP
 *     cancellation via `assistant_http_cancel`.
 *   - Otherwise proxies blocking JSON requests via `assistant_http_request`.
 * - In non-native browser preview, falls back to standard `globalThis.fetch`.
 */
function redactErrorForThrow(err: unknown, secrets: readonly (string | null | undefined)[]): unknown {
  if (typeof err === 'string') {
    return redactSecrets(err, secrets);
  }
  if (err instanceof Error) {
    const cleanMsg = redactSecrets(err.message, secrets);
    const rec = err as Error & {
      statusCode?: unknown;
      status?: unknown;
      responseBody?: unknown;
      cause?: unknown;
      lastError?: unknown;
      errors?: unknown;
    };
    const cleanBody =
      typeof rec.responseBody === 'string'
        ? redactSecrets(rec.responseBody, secrets)
        : rec.responseBody;
    const cleanCause = rec.cause !== undefined ? redactErrorForThrow(rec.cause, secrets) : undefined;
    const cleanLastError =
      rec.lastError !== undefined ? redactErrorForThrow(rec.lastError, secrets) : undefined;
    const cleanErrors = Array.isArray(rec.errors)
      ? rec.errors.map(item => redactErrorForThrow(item, secrets))
      : rec.errors;
    const errorsUnchanged =
      !Array.isArray(rec.errors) ||
      (Array.isArray(cleanErrors) && cleanErrors.every((item, i) => item === (rec.errors as unknown[])[i]));
    if (
      cleanMsg === err.message &&
      cleanBody === rec.responseBody &&
      cleanCause === rec.cause &&
      cleanLastError === rec.lastError &&
      errorsUnchanged
    ) {
      return err;
    }
    const sanitized = new Error(cleanMsg) as Error & {
      statusCode?: unknown;
      status?: unknown;
      responseBody?: unknown;
      cause?: unknown;
      lastError?: unknown;
      errors?: unknown;
    };
    sanitized.name = err.name;
    if (rec.statusCode !== undefined) sanitized.statusCode = rec.statusCode;
    if (rec.status !== undefined) sanitized.status = rec.status;
    if (cleanBody !== undefined) sanitized.responseBody = cleanBody;
    if (cleanCause !== undefined) sanitized.cause = cleanCause;
    if (cleanLastError !== undefined) sanitized.lastError = cleanLastError;
    if (cleanErrors !== undefined) sanitized.errors = cleanErrors;
    return sanitized;
  }
  return err;
}

export function createAssistantFetch(
  options: {
    timeoutMs?: number;
    stream?: boolean;
    forceNative?: boolean;
    invokeImpl?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    createChannel?: () => { onmessage: ((evt: AssistantStreamEvent) => void) | null };
  } = {},
): typeof fetch {
  const isNative = options.forceNative ?? native;
  if (!isNative) {
    return globalThis.fetch.bind(globalThis);
  }
  const invokeFn =
    options.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));
  const makeChannel =
    options.createChannel ?? (() => new Channel<AssistantStreamEvent>());

  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const signal =
      init?.signal ??
      (typeof Request !== 'undefined' && input instanceof Request ? input.signal : undefined);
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
    if (signal?.aborted) {
      throw createAbortError();
    }

    if (options.stream) {
      const requestId = generateRequestId();
      let cancelled = false;
      const sendCancel = () => {
        void invokeFn('assistant_http_cancel', { requestId }).catch(() => {});
      };
      const triggerCancel = () => {
        if (cancelled) return;
        cancelled = true;
        sendCancel();
      };

      return await new Promise<Response>((resolveResponse, rejectResponse) => {
        let headersResolved = false;
        let streamClosed = false;
        let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
        const pendingChunks: Uint8Array[] = [];

        const cleanupAbort = () => {
          signal?.removeEventListener('abort', onAbort);
        };

        const closeStream = () => {
          if (streamClosed) return;
          streamClosed = true;
          cleanupAbort();
          if (!headersResolved) {
            headersResolved = true;
            rejectResponse(new Error('AI stream ended before response headers'));
            return;
          }
          try {
            streamController?.close();
          } catch {
            // Stream already closed or cancelled
          }
        };

        const failStream = (err: Error) => {
          if (streamClosed) return;
          streamClosed = true;
          cleanupAbort();
          if (!headersResolved) {
            headersResolved = true;
            rejectResponse(err);
            return;
          }
          try {
            streamController?.error(err);
          } catch {
            // Stream already errored or cancelled
          }
        };

        const onAbort = () => {
          triggerCancel();
          failStream(createAbortError());
        };
        signal?.addEventListener('abort', onAbort, { once: true });

        const readable = new ReadableStream<Uint8Array>({
          start(controller) {
            streamController = controller;
            while (pendingChunks.length > 0) {
              const next = pendingChunks.shift();
              if (next) controller.enqueue(next);
            }
          },
          cancel() {
            streamClosed = true;
            cleanupAbort();
            triggerCancel();
          },
        });

        const channel = makeChannel();
        channel.onmessage = evt => {
          if (streamClosed) return;
          if (evt.event === 'headers') {
            if (headersResolved) return;
            headersResolved = true;
            const responseHeaders = buildSanitizedResponseHeaders(evt.headers);
            const responseBody = NULL_BODY_STATUSES.has(evt.status) ? null : readable;
            resolveResponse(
              new Response(responseBody, {
                status: evt.status,
                headers: responseHeaders,
              }),
            );
            return;
          }
          if (evt.event === 'chunk') {
            const bytes = decodeBase64ToBytes(evt.dataBase64);
            if (bytes.length === 0) return;
            if (streamController) {
              try {
                streamController.enqueue(bytes);
              } catch {
                // Stream already closed
              }
            } else {
              pendingChunks.push(bytes);
            }
            return;
          }
          if (evt.event === 'end') {
            closeStream();
            return;
          }
          if (evt.event === 'error') {
            failStream(new Error(evt.message || 'AI stream error'));
          }
        };

        void invokeFn('assistant_http_stream', {
          requestId,
          request: {
            url,
            method,
            headers,
            body,
            timeoutMs: options.timeoutMs,
          },
          onEvent: channel,
        }).then(
          () => {
            if (cancelled) {
              sendCancel();
            }
          },
          err => {
            failStream(err instanceof Error ? err : new Error(String(err)));
          },
        );
      });
    }

    const requestPromise = invokeFn<AssistantHttpResponse>('assistant_http_request', {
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

    const responseHeaders = buildSanitizedResponseHeaders(responseData.headers);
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
  profileId?: string,
): string | undefined {
  const inline = inlineApiKey.trim();
  if (inline) return inline;
  if (hasSavedKey && native) {
    return profileId ? buildProfileKeySentinel(profileId) : ASSISTANT_SAVED_KEY_SENTINEL;
  }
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

export type ManageLoadoutsStoreHooks = {
  list: (scope?: string | null) => Promise<SavedLoadoutEntry[]>;
  save: (scope: string | null | undefined, draft: LoadoutDraft) => Promise<SavedLoadoutEntry>;
  rename: (
    scope: string | null | undefined,
    id: string,
    title: string,
  ) => Promise<SavedLoadoutEntry | null>;
  remove: (scope: string | null | undefined, id: string) => Promise<void>;
};

const DEFAULT_LOADOUT_STORE_HOOKS: ManageLoadoutsStoreHooks = {
  list: listSavedLoadouts,
  save: saveAdoptedLoadout,
  rename: renameSavedLoadout,
  remove: deleteSavedLoadout,
};

function formatSavedLoadoutSummary(
  entry: SavedLoadoutEntry,
  catalogById: ReadonlyMap<string, LoadoutCatalogItem>,
  en: boolean,
  includeMods: boolean,
) {
  const eq = catalogById.get(entry.equipmentId);
  const equipmentName =
    (en ? eq?.name : eq?.zh || eq?.name) || entry.draft.equipmentName || entry.equipmentId;
  const equippedSlots = entry.draft.slots.filter(s => s.itemId || s.rivenId || s.unresolvedName);
  const modNames = includeMods
    ? equippedSlots.map(s => {
        if (s.rivenId) return `Riven (${s.rivenId})`;
        const mod = s.itemId ? catalogById.get(s.itemId) : undefined;
        const label =
          (en ? mod?.name : mod?.zh || mod?.name) || s.unresolvedName || s.itemId || 'Mod';
        return `${label} (R${s.targetRank})`;
      })
    : undefined;
  return {
    id: entry.id,
    title: entry.title,
    equipmentId: entry.equipmentId,
    equipmentName,
    modCount: equippedSlots.length,
    ...(entry.sourceLabel ? { sourceLabel: entry.sourceLabel } : {}),
    shareCode: encodeLoadoutShareCode(entry.draft),
    updatedAtMs: entry.updatedAtMs,
    ...(modNames ? { mods: modNames } : {}),
  };
}

export async function executeManageLoadoutsAction(params: {
  args: z.infer<typeof COHESIVE_TOOL_SCHEMAS.manage_loadouts>;
  catalog: readonly LoadoutCatalogItem[];
  accountScope?: string;
  en: boolean;
  store?: ManageLoadoutsStoreHooks;
}): Promise<AssistantToolRunRecord['result']> {
  const { args, catalog, accountScope, en, store = DEFAULT_LOADOUT_STORE_HOOKS } = params;
  const catalogById = new Map(catalog.map(item => [item.id, item]));

  try {
    if (args.action === 'save') {
      let draft: LoadoutDraft | null = null;
      if (args.shareCode?.trim()) {
        draft = decodeLoadoutShareCode(args.shareCode, catalog);
        if (!draft) {
          return {
            ok: false,
            tool: 'manage_loadouts',
            error: en
              ? 'Invalid TLB1 share code; could not decode loadout.'
              : '分享码格式无效（需以 TLB1: 开头），无法解码保存。',
          };
        }
      } else if (args.loadout) {
        const proposed = resolveProposalToDraft(catalog, args.loadout as RawBuildProposalInput);
        if (!proposed.matchedEquipment && !proposed.draft.equipmentId) {
          return {
            ok: false,
            tool: 'manage_loadouts',
            error: en
              ? `Could not match equipment "${args.loadout.equipmentQuery || args.loadout.equipmentId || ''}" in local catalog.`
              : `未能从本地目录匹配到装备「${args.loadout.equipmentQuery || args.loadout.equipmentId || ''}」。`,
          };
        }
        draft = proposed.draft;
      }

      if (!draft) {
        return {
          ok: false,
          tool: 'manage_loadouts',
          error: en
            ? 'Provide either `shareCode` or `loadout` for action="save".'
            : '保存配卡时请提供 `shareCode` 或 `loadout` 参数。',
        };
      }

      const nextDraft: LoadoutDraft = {
        ...draft,
        ...(args.loadoutId?.trim() ? { id: args.loadoutId.trim() } : {}),
        ...(args.title?.trim() ? { title: args.title.trim() } : {}),
      };
      const entry = await store.save(accountScope, nextDraft);
      const saved = await store.list(accountScope);
      return {
        ok: true,
        tool: 'manage_loadouts',
        data: {
          action: 'save',
          totalSaved: saved.length,
          affectedId: entry.id,
          loadouts: [formatSavedLoadoutSummary(entry, catalogById, en, true)],
        },
      };
    }

    if (args.action === 'rename') {
      const id = args.loadoutId?.trim() ?? '';
      const title = args.title?.trim() ?? '';
      if (!id || !title) {
        return {
          ok: false,
          tool: 'manage_loadouts',
          error: en
            ? 'Both `loadoutId` and `title` are required for action="rename".'
            : '重命名配卡需要提供 `loadoutId` 和新的 `title`。',
        };
      }
      const updated = await store.rename(accountScope, id, title);
      if (!updated) {
        return {
          ok: false,
          tool: 'manage_loadouts',
          error: en ? `Saved loadout "${id}" not found.` : `未找到 ID 为「${id}」的已保存配卡。`,
        };
      }
      const saved = await store.list(accountScope);
      return {
        ok: true,
        tool: 'manage_loadouts',
        data: {
          action: 'rename',
          totalSaved: saved.length,
          affectedId: updated.id,
          loadouts: [formatSavedLoadoutSummary(updated, catalogById, en, false)],
        },
      };
    }

    if (args.action === 'delete') {
      const id = args.loadoutId?.trim() ?? '';
      if (!id) {
        return {
          ok: false,
          tool: 'manage_loadouts',
          error: en ? '`loadoutId` is required for action="delete".' : '删除配卡需要提供 `loadoutId`。',
        };
      }
      const before = await store.list(accountScope);
      if (!before.some(entry => entry.id === id)) {
        return {
          ok: false,
          tool: 'manage_loadouts',
          error: en ? `Saved loadout "${id}" not found.` : `未找到 ID 为「${id}」的已保存配卡。`,
        };
      }
      await store.remove(accountScope, id);
      const after = await store.list(accountScope);
      return {
        ok: true,
        tool: 'manage_loadouts',
        data: {
          action: 'delete',
          totalSaved: after.length,
          affectedId: id,
          loadouts: [],
        },
      };
    }

    const saved = await store.list(accountScope);
    const query = args.query?.trim() ?? '';

    let filtered = saved;
    if (query) {
      filtered = saved.filter(entry => {
        const eq = catalogById.get(entry.equipmentId);
        return searchText(
          query,
          entry.title,
          entry.draft.equipmentName ?? '',
          eq?.name ?? '',
          eq?.zh ?? '',
          entry.sourceLabel ?? '',
          entry.equipmentId,
        );
      });
    }

    const selected =
      args.action === 'compare'
        ? (() => {
            if (args.loadoutIds && args.loadoutIds.length > 0) {
              const byId = new Map(saved.map(e => [e.id, e]));
              const picked = args.loadoutIds
                .map(id => byId.get(id))
                .filter((e): e is NonNullable<typeof e> => Boolean(e));
              return picked.slice(0, 3);
            }
            return filtered.slice(0, 3);
          })()
        : filtered.slice(0, 15);

    return {
      ok: true,
      tool: 'manage_loadouts',
      data: {
        action: args.action,
        totalSaved: saved.length,
        loadouts: selected.map(entry =>
          formatSavedLoadoutSummary(entry, catalogById, en, args.action === 'compare'),
        ),
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'manage_loadouts',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function buildCohesiveSdkTools(params: {
  ctx: AssistantContext;
  hooks?: AssistantToolHooks;
  lang: WikiLanguage;
  accountScope?: string;
  abortSignal?: AbortSignal;
  enableOrdisPerform?: boolean;
  suppressToolResultCue?: boolean;
  toolRuns: AssistantToolRunRecord[];
  stepTraces: AssistantStepTrace[];
  onToolActivity?: (activity: AssistantToolActivity) => void;
  onCardsUpdate?: (cards: AssistantResultCard[]) => void;
}) {
  const {
    ctx,
    hooks,
    lang,
    accountScope,
    abortSignal,
    enableOrdisPerform = false,
    toolRuns,
    stepTraces,
    onToolActivity,
    onCardsUpdate,
  } = params;
  let toolResultCueDispatched = Boolean(params.suppressToolResultCue);
  const en = lang === 'en';
  const liveCtx: AssistantContext = { ...ctx };
  const wrappedHooks: AssistantToolHooks | undefined = hooks
    ? {
        ...hooks,
        ...(hooks.saveTodos
          ? {
              saveTodos: async nextTodos => {
                await hooks.saveTodos!(nextTodos);
                liveCtx.todos = nextTodos;
              },
            }
          : {}),
      }
    : undefined;

  const recordTraceAndEmit = (
    name: string,
    args: unknown,
    summary: string,
    startedAt: number,
    fullResult: AssistantToolRunRecord['result'],
    modelPayloadSource: unknown = fullResult,
  ) => {
    const durationMs = Math.max(1, Date.now() - startedAt);
    const compacted = compactToolResultForModel(modelPayloadSource);
    let argsPreview = '';
    try {
      argsPreview = JSON.stringify(args ?? {}).slice(0, 500);
    } catch {
      argsPreview = '';
    }
    const structuredArgs =
      args && typeof args === 'object' && !Array.isArray(args)
        ? { ...(args as Record<string, unknown>) }
        : undefined;
    stepTraces.push({
      stepIndex: stepTraces.length + 1,
      toolName: name,
      summary,
      argsPreview,
      ...(structuredArgs ? { args: structuredArgs } : {}),
      originalBytes: compacted.originalBytes,
      compactedBytes: compacted.compactedBytes,
      truncatedForModel: compacted.truncated,
      durationMs,
      ok: fullResult.ok,
      ...(!fullResult.ok ? { error: fullResult.error } : {}),
    });

    onToolActivity?.({
      tool: name,
      summary,
      status: fullResult.ok ? 'done' : 'error',
      durationMs,
    });

    if (onCardsUpdate && fullResult.ok) {
      const incrementalCards = extractAssistantCardsFromToolResults(toolRuns);
      if (incrementalCards.length > 0) {
        onCardsUpdate(incrementalCards);
      }
    }

    // Layer 2 (0 token, 0 RTT): deterministically map meaningful business tool results to Ordis choreography.
    if (!toolResultCueDispatched && name !== 'ordis_perform' && fullResult.ok) {
      const derivedCue = deriveDirectorCueFromToolResult(name, fullResult);
      if (derivedCue) {
        toolResultCueDispatched = true;
        dispatchOrdisDirectorCue(derivedCue);
      }
    }

    return compacted.payload;
  };

  const runTool = async (name: CanonicalCohesiveToolName, args: unknown) => {
    const summary = formatToolCallSummary(name, args, en);
    const startedAt = Date.now();
    onToolActivity?.({ tool: name, summary, status: 'running' });

    const dispatched = await dispatchCohesiveTool(liveCtx, name, args, wrappedHooks);
    toolRuns.push({
      tool: dispatched.canonicalTool,
      args: dispatched.canonicalArgs,
      result: dispatched.result,
    });

    return recordTraceAndEmit(name, args, summary, startedAt, dispatched.result);
  };

  const runWebSearchTool = async (args: z.infer<typeof COHESIVE_TOOL_SCHEMAS.web_search>) => {
    const summary = formatToolCallSummary('web_search', args, en);
    const startedAt = Date.now();
    onToolActivity?.({ tool: 'web_search', summary, status: 'running' });

    const ws = await executeWebSearch({
      query: args.query,
      siteFocus: args.siteFocus ?? 'builds',
      maxResults: args.maxResults ?? 6,
      lang: args.lang ?? (en ? 'en' : 'zh'),
      fetchTopPages: true,
      abortSignal,
    });
    const fullResult: AssistantToolRunRecord['result'] = ws.ok || ws.results.length > 0 || ws.proxyHint
      ? { ok: true, tool: 'web_search', data: ws }
      : { ok: false, tool: 'web_search', error: ws.error ?? 'Web search failed' };

    toolRuns.push({ tool: 'web_search', args, result: fullResult });
    return recordTraceAndEmit('web_search', args, summary, startedAt, fullResult);
  };

  const runProposeBuildLoadoutTool = async (
    args: z.infer<typeof COHESIVE_TOOL_SCHEMAS.propose_build_loadout>,
  ) => {
    const summary = formatToolCallSummary('propose_build_loadout', args, en);
    const startedAt = Date.now();
    onToolActivity?.({ tool: 'propose_build_loadout', summary, status: 'running' });

    const proposed = resolveProposalToDraft(liveCtx.catalog, args as RawBuildProposalInput);
    if (!proposed.matchedEquipment && !proposed.draft.equipmentId) {
      const errRes: AssistantToolRunRecord['result'] = {
        ok: false,
        tool: 'propose_build_loadout',
        error: en
          ? `Could not match equipment "${args.equipmentQuery || args.equipmentId || ''}" in local catalog.`
          : `未能从本地目录匹配到装备「${args.equipmentQuery || args.equipmentId || ''}」。`,
      };
      toolRuns.push({ tool: 'propose_build_loadout', args, result: errRes });
      return recordTraceAndEmit('propose_build_loadout', args, summary, startedAt, errRes);
    }

    const loadout = resolveBuildLoadout({
      draft: proposed.draft,
      catalog: liveCtx.catalog,
      inventory: liveCtx.inventory,
      plannerMods: liveCtx.plannerMods,
      tradableSlugs: liveCtx.tradableSlugs,
      marketPrices: liveCtx.marketPrices,
      itemDetails: liveCtx.itemDetails,
      en,
    });

    const warnings = loadout.slots
      .filter(s => s.status === 'unresolved' && s.unresolvedName)
      .map(s =>
        en
          ? `Unmatched mod/arcane: "${s.unresolvedName}"`
          : `未在本地目录匹配到卡片：「${s.unresolvedName}」`,
      );

    const fullResult: AssistantToolRunRecord['result'] = {
      ok: true,
      tool: 'propose_build_loadout',
      data: { loadout, warnings },
    };
    toolRuns.push({ tool: 'propose_build_loadout', args, result: fullResult });

    const modelSummary = {
      ok: true,
      tool: 'propose_build_loadout',
      equipment: {
        id: loadout.equipment.id,
        name: loadout.equipment.name,
        zh: loadout.equipment.zh,
        category: loadout.equipment.category,
        templateId: loadout.templateId,
      },
      title: loadout.draft.title,
      capacity: `${loadout.capacityUsed}/${loadout.capacityTotal} (remaining ${loadout.capacityRemaining})`,
      estimatedFormaCount: loadout.estimatedFormaCount,
      inventoryKnown: loadout.inventoryKnown,
      summary: loadout.summary,
      warnings,
      slots: loadout.slots
        .filter(s => s.itemId || s.rivenId || s.unresolvedName)
        .map(s => ({
          slotKind: s.slotKind,
          name: s.zh || s.name,
          nameEn: s.name,
          itemId: s.itemId,
          ...(s.rivenId ? { rivenId: s.rivenId } : {}),
          targetRank: s.targetRank,
          maxRank: s.maxRank,
          status: s.status,
          ownedHighestRank: s.ownedHighestRank,
          endoNeeded: s.endoNeeded,
          tradable: s.tradable,
          marketSlug: s.marketSlug,
          estimatedPrice: s.estimatedPrice,
          ...(s.dropHint ? { dropHint: s.dropHint } : {}),
        })),
    };

    return recordTraceAndEmit('propose_build_loadout', args, summary, startedAt, fullResult, modelSummary);
  };

  const runPrepareMissingPurchasesTool = async (
    args: z.infer<typeof COHESIVE_TOOL_SCHEMAS.prepare_missing_purchases>,
  ) => {
    const summary = formatToolCallSummary('prepare_missing_purchases', args, en);
    const startedAt = Date.now();
    onToolActivity?.({ tool: 'prepare_missing_purchases', summary, status: 'running' });

    const byId = new Map(liveCtx.catalog.map(item => [item.id, item]));
    const tradableSlugs = liveCtx.tradableSlugs ?? {};
    const marketPrices = liveCtx.marketPrices ?? {};
    const slugToCatalog = new Map<string, (typeof liveCtx.catalog)[number]>();
    for (const [id, slug] of Object.entries(tradableSlugs)) {
      const cat = byId.get(id);
      if (cat && slug) slugToCatalog.set(slug.toLowerCase(), cat);
    }

    const modAndArcanes = liveCtx.catalog.filter(item => {
      const c = (item.category ?? '').toLowerCase();
      return c === 'mod' || c === 'arcane';
    });

    const resolvedTargets: Parameters<typeof fetchMissingPurchaseQuotes>[0]['items'][number][] = [];
    const skippedUntradable: string[] = [];
    const seenIds = new Set<string>();

    for (const reqItem of args.items) {
      let item = reqItem.itemId ? byId.get(reqItem.itemId) : undefined;
      if (!item && reqItem.slug) {
        const reqSlug = reqItem.slug.trim().toLowerCase();
        if (/^[a-z0-9_]+$/.test(reqSlug)) {
          item = slugToCatalog.get(reqSlug);
        }
      }
      if (!item && reqItem.name) {
        const lower = reqItem.name.trim().toLowerCase();
        item =
          modAndArcanes.find(
            m => m.name.toLowerCase() === lower || (m.zh && m.zh.toLowerCase() === lower),
          ) ?? modAndArcanes.find(m => searchText(reqItem.name!, m.name, m.zh ?? ''));
      }
      if (!item) {
        skippedUntradable.push(reqItem.name || reqItem.slug || reqItem.itemId || 'unknown');
        continue;
      }
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);

      const authoritativeSlug = (tradableSlugs[item.id] ?? '').trim();
      const slug = /^[a-z0-9_]+$/.test(authoritativeSlug) ? authoritativeSlug : '';
      if (!slug) {
        skippedUntradable.push(item.zh || item.name);
        continue;
      }
      const isArcane = (item.category ?? '').toLowerCase() === 'arcane';
      const maxRank = isArcane
        ? Math.max(0, item.arcane?.maximumRank ?? 5)
        : Math.max(0, item.mod?.fusionLimit ?? 5);
      const refPrice = marketPrices[item.id] ?? marketPrices[slug.toLowerCase()] ?? null;

      resolvedTargets.push({
        itemId: item.id,
        nameEn: item.name,
        nameZh: item.zh || item.name,
        slug,
        category: isArcane ? 'arcane' : 'mod',
        targetRank: maxRank,
        maxRank,
        referencePrice: typeof refPrice === 'number' && Number.isFinite(refPrice) ? refPrice : null,
        rankMode: reqItem.rankMode ?? 'r0',
      });
    }

    if (resolvedTargets.length === 0) {
      const errRes: AssistantToolRunRecord['result'] = {
        ok: false,
        tool: 'prepare_missing_purchases',
        error: en
          ? `None of the requested items are tradable on Warframe.market (${skippedUntradable.join(', ')}).`
          : `所选缺卡均不可在 Warframe.market 交易或未匹配到目录项（${skippedUntradable.join('、')}）。`,
      };
      toolRuns.push({ tool: 'prepare_missing_purchases', args, result: errRes });
      return recordTraceAndEmit('prepare_missing_purchases', args, summary, startedAt, errRes);
    }

    const plans = await fetchMissingPurchaseQuotes({
      items: resolvedTargets,
      defaultRankMode: 'r0',
      abortSignal,
    });
    const playerPlatinum = liveCtx.inventory?.playerProfile?.platinum ?? null;
    const title = args.title?.trim() || (en ? 'Missing Loadout Purchase Queue' : '配卡缺卡实时采购清单');

    const fullResult: AssistantToolRunRecord['result'] = {
      ok: true,
      tool: 'prepare_missing_purchases',
      data: { title, items: plans, playerPlatinum },
    };
    toolRuns.push({ tool: 'prepare_missing_purchases', args, result: fullResult });

    const totalCost = plans.reduce((acc, p) => acc + (p.offers[0]?.platinum ?? 0), 0);
    const modelSummary = {
      ok: true,
      tool: 'prepare_missing_purchases',
      title,
      playerPlatinum,
      totalEstimatedPlatinum: totalCost,
      skippedUntradable,
      items: plans.map(p => ({
        name: p.nameZh,
        nameEn: p.nameEn,
        rankMode: p.rankMode,
        lowestPlatinum: p.offers[0]?.platinum ?? null,
        sellerCount: p.offers.length,
        overpriced: p.overpriced,
        ...(p.error ? { error: p.error } : {}),
      })),
    };

    return recordTraceAndEmit('prepare_missing_purchases', args, summary, startedAt, fullResult, modelSummary);
  };

  const runManageLoadoutsTool = async (
    args: z.infer<typeof COHESIVE_TOOL_SCHEMAS.manage_loadouts>,
  ) => {
    const summary = formatToolCallSummary('manage_loadouts', args, en);
    const startedAt = Date.now();
    onToolActivity?.({ tool: 'manage_loadouts', summary, status: 'running' });

    const fullResult = await executeManageLoadoutsAction({
      args,
      catalog: liveCtx.catalog,
      accountScope,
      en,
    });

    toolRuns.push({ tool: 'manage_loadouts', args, result: fullResult });
    return recordTraceAndEmit('manage_loadouts', args, summary, startedAt, fullResult);
  };

  const runOrdisPerformTool = async (
    args: z.infer<typeof ON_DEMAND_TOOL_SCHEMAS.ordis_perform>,
  ) => {
    const summary = formatToolCallSummary('ordis_perform', args, en);
    const startedAt = Date.now();
    onToolActivity?.({ tool: 'ordis_perform', summary, status: 'running' });

    const cue = buildDirectorCueFromToolArgs(args, 'tool');
    if (!cue) {
      const errRes: AssistantToolRunRecord['result'] = {
        ok: false,
        tool: 'ordis_perform',
        error: en
          ? 'Provide at least one mood, action, prop, axis override (turnX/lookY/diveTilt), or sequence beat.'
          : '请至少指定一个 mood、action、prop、轴向参数（turnX/lookY/diveTilt）或 sequence 动作节拍。',
      };
      toolRuns.push({ tool: 'ordis_perform', args, result: errRes });
      return recordTraceAndEmit('ordis_perform', args, summary, startedAt, errRes);
    }

    dispatchOrdisDirectorCue(cue);
    const fullResult: AssistantToolRunRecord['result'] = {
      ok: true,
      tool: 'ordis_perform',
      data: {
        performed: true,
        cueId: cue.id,
        beats: cue.steps.length,
        steps: cue.steps,
      },
    };
    toolRuns.push({ tool: 'ordis_perform', args, result: fullResult });
    return recordTraceAndEmit('ordis_perform', args, summary, startedAt, fullResult);
  };

  return {
    search_catalog: tool({
      description:
        'Search Warframe catalog items/mods/relics by name or inspect full details (stats, abilities, recipe, drops, relics, market price, Wiki) via itemId or detail:true.',
      inputSchema: COHESIVE_TOOL_SCHEMAS.search_catalog,
      execute: async args => runTool('search_catalog', args),
    }),
    query_account: tool({
      description:
        'Query personal TennoLedger account data by section: balances (Plat/Credits/Endo/Ducats/Aya/Void Traces/Stela/MR), stock, foundry (active/claimable craft timers), vendors (Teshin/Acrithis/Bird 3/Palladino/Tenet/Coda & Steel Path weekly), rivens (disposition & roll grades), shards (Archon Shards & fusion caps), mods, or ledger (trade P&L & date-filtered history).',
      inputSchema: COHESIVE_TOOL_SCHEMAS.query_account,
      execute: async args => runTool('query_account', args),
    }),
    query_world: tool({
      description:
        'Query live Origin System telemetry by section: daily_brief (open-world cycles, Arbitration, Fissures, Bounties, Circuit, Standing), resurgence (Varzia Prime Resurgence rotation), or baro (Baro KiTeer Void Trader manifest).',
      inputSchema: COHESIVE_TOOL_SCHEMAS.query_world,
      execute: async args => runTool('query_world', args),
    }),
    plan_farming_and_mastery: tool({
      description:
        'Run deterministic progression planners by goalType: farming_route (missing materials & overlapping nodes), mastery_rank (fastest XP picks), open_world_mining (minerals & missing blueprints), or mods_endo (Mod upgrade budget & duplicate dissolve Endo).',
      inputSchema: COHESIVE_TOOL_SCHEMAS.plan_farming_and_mastery,
      execute: async args => runTool('plan_farming_and_mastery', args),
    }),
    plan_relics_and_economy: tool({
      description:
        'Run deterministic economy & relic optimizers by analysisType: aya_exchange (exact Aya → Resurgence Relic 4-man Radshare E[max] vs Intact vs Direct Sell Plat/Aya), relic_advisor, relic_target, baro_value (Plat per 100 Ducats), or inventory_value (sellable Prime sets & duplicates).',
      inputSchema: COHESIVE_TOOL_SCHEMAS.plan_relics_and_economy,
      execute: async args => runTool('plan_relics_and_economy', args),
    }),
    market_read: tool({
      description:
        'Live read-only Warframe.market API query. kind="book" fetches real-time in-game lowest sell, highest buy, spread, and suggested competitive sell price. kind="my_orders" (with optional checkUndercuts:true) audits live orders. kind="riven_search" searches live Riven auctions by weapon/stats. kind="my_auctions" reads active Riven contracts.',
      inputSchema: COHESIVE_TOOL_SCHEMAS.market_read,
      execute: async args => runTool('market_read', args),
    }),
    propose_market_orders: tool({
      description:
        'Build a safe human-in-the-loop Warframe.market order plan (1-10 ops: create/update/delete/close/set_all_visibility). NEVER mutates live orders silently—always renders a reviewable confirmation card.',
      inputSchema: COHESIVE_TOOL_SCHEMAS.propose_market_orders,
      execute: async args => runTool('propose_market_orders', args),
    }),
    manage_todos: tool({
      description:
        'Manage the player tactical TodoList (list/add/update/increment/complete/remove/reorder) with optional live world triggers (Cetus Night, bounties, arbitrations, fissures, reward missions).',
      inputSchema: COHESIVE_TOOL_SCHEMAS.manage_todos,
      execute: async args => runTool('manage_todos', args),
    }),
    app_control: tool({
      description:
        'Safe local TennoLedger app control: kind="favorite" (list/add/remove tracked favorites), kind="navigate" (switch TennoLedger page/sub-view or open a Warframe.market trade modal), or kind="set_market_status" (update WM online status: ingame/online/invisible/auto).',
      inputSchema: COHESIVE_TOOL_SCHEMAS.app_control,
      execute: async args => runTool('app_control', args),
    }),
    resolve_wiki: tool({
      description:
        'Resolve verified Warframe Wiki links (Huiji Wiki for zh, Official Wiki for en). Set openBrowser:true ONLY if the user explicitly asks to open it in their browser.',
      inputSchema: COHESIVE_TOOL_SCHEMAS.resolve_wiki,
      execute: async args => runTool('resolve_wiki', args),
    }),
    web_search: tool({
      description:
        'Search external Warframe builds, community guides, and Wiki articles (Overframe, Bilibili, YouTube, Reddit, Huiji/Official Wiki). Automatically uses Windows system proxy when available.',
      inputSchema: COHESIVE_TOOL_SCHEMAS.web_search,
      execute: async args => runWebSearchTool(args),
    }),
    propose_build_loadout: tool({
      description:
        'Validate a Warframe/Weapon/Companion/Sentinel/Archwing/Necramech/Amp/K-Drive/Plexus build (including optional bound rivenId) against local catalog.json, calculate exact capacity/Forma & 3-state owned/underleveled/missing reconciliation, and render an interactive Overframe-style card.',
      inputSchema: COHESIVE_TOOL_SCHEMAS.propose_build_loadout,
      execute: async args => runProposeBuildLoadoutTool(args),
    }),
    prepare_missing_purchases: tool({
      description:
        'Fetch live lowest Warframe.market in-game sellers (default Rank 0, no WM login required) for tradable missing Mods/Arcanes and render an auto-advancing shopping queue card.',
      inputSchema: COHESIVE_TOOL_SCHEMAS.prepare_missing_purchases,
      execute: async args => runPrepareMissingPurchasesTool(args),
    }),
    manage_loadouts: tool({
      description:
        'Manage saved Mod loadouts for the current account: action="list", "compare" (up to 3 builds), "save" (from shareCode or structured loadout), "rename" (by loadoutId + title), or "delete" (by loadoutId).',
      inputSchema: COHESIVE_TOOL_SCHEMAS.manage_loadouts,
      execute: async args => runManageLoadoutsTool(args),
    }),
    ...(enableOrdisPerform
      ? {
          ordis_perform: tool({
            description:
              'Direct the live Rive Ordis Sentinel desktop puppet with moods, preset actions (juggle, Grineer hoop dunk, screen bonk, Nova wormhole, glitch, spin), currency props, or custom 1-6 beat choreography sequences controlling 2.5D turnX, lookY, diveTilt, blink, and SFX.',
            inputSchema: ON_DEMAND_TOOL_SCHEMAS.ordis_perform,
            execute: async args => runOrdisPerformTool(args),
          }),
        }
      : {}),
  };
}

const MAX_ASSISTANT_STEPS = 12;
const TRANSIENT_RETRY_DELAY_MS = 1500;

function unwrapStreamError(err: unknown): unknown {
  let current: unknown = err;
  for (let depth = 0; depth < 8; depth++) {
    if (!current || typeof current !== 'object') break;
    const rec = current as Record<string, unknown>;
    if (rec.lastError && typeof rec.lastError === 'object') {
      current = rec.lastError;
      continue;
    }
    if (Array.isArray(rec.errors) && rec.errors.length > 0) {
      const last = rec.errors[rec.errors.length - 1];
      if (last && typeof last === 'object' && last !== current) {
        current = last;
        continue;
      }
    }
    break;
  }
  return current;
}

function isTransientStreamError(err: unknown): boolean {
  if (!err) return false;
  const target = unwrapStreamError(err);
  if (
    (err instanceof Error && err.name === 'AbortError') ||
    (target instanceof Error && target.name === 'AbortError')
  ) {
    return false;
  }
  const rec = typeof target === 'object' && target !== null ? (target as Record<string, unknown>) : null;
  const msg = target instanceof Error ? target.message : String(target);
  const body = typeof rec?.responseBody === 'string' ? rec.responseBody : '';
  const combined = body ? `${msg} ${body}` : msg;
  if (/\babort(?:ed)?\b/i.test(combined)) return false;
  // Do not burn retries or wait on hard billing / free-tier zero-quota errors.
  if (
    /\b(exceeded\s+your\s+current\s+quota|quota\s+exceeded\s+for\s+metric|insufficient[_\s-]?(?:balance|quota|funds)|insufficient_quota|billing)\b/i.test(
      combined,
    ) ||
    (/\blimit:\s*0\b/i.test(combined) && /\b(quota|free_tier)\b/i.test(combined))
  ) {
    return false;
  }
  const status =
    typeof rec?.statusCode === 'number'
      ? rec.statusCode
      : typeof rec?.status === 'number'
        ? rec.status
        : null;
  if (status !== null && (status === 429 || status === 502 || status === 503 || status === 504)) {
    return true;
  }
  return /\b(?:429|502|503|504)\b|rate.?limit|too many requests|high demand|overloaded|bad gateway|service unavailable|temporarily unavailable|gateway timeout|timed?\s*out|timeout|etimedout|econnreset/i.test(
    combined,
  );
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export type RunAssistantTurnParams = {
  config: AssistantConfig;
  profileId?: string;
  accountScope?: string;
  hasSavedKey: boolean;
  inlineApiKey?: string;
  lang: WikiLanguage;
  persona?: AssistantPersona;
  ambient?: AssistantAmbientContext;
  messages: readonly AssistantChatMessage[];
  ctx: AssistantContext;
  hooks?: AssistantToolHooks;
  abortSignal?: AbortSignal;
  modelOverride?: LanguageModel;
  onTextDelta?: (delta: string, fullText: string) => void;
  onReasoningDelta?: (delta: string, fullReasoning: string) => void;
  onToolActivity?: (activity: AssistantToolActivity) => void;
  onCardsUpdate?: (cards: AssistantResultCard[]) => void;
};

export async function runAssistantTurnStream(
  params: RunAssistantTurnParams,
): Promise<AssistantTurnResult> {
  const {
    config,
    profileId,
    accountScope,
    hasSavedKey,
    inlineApiKey = '',
    lang,
    persona = 'ordis',
    ambient,
    messages,
    ctx,
    hooks,
    abortSignal,
    modelOverride,
    onTextDelta,
    onReasoningDelta,
    onToolActivity,
    onCardsUpdate,
  } = params;

  if (!modelOverride) {
    const validation = validateAssistantConfig(config, hasSavedKey, inlineApiKey);
    if (!validation.ok) {
      const first = validation.errors[0];
      throw new Error(lang === 'en' ? first.messageEn : first.messageZh);
    }
  }

  const startedAt = Date.now();
  const resolvedProfileId = profileId ?? config.presetId;
  const model =
    modelOverride ??
    createLanguageModel(
      config,
      resolveApiKeyForRequest(config, hasSavedKey, inlineApiKey, resolvedProfileId),
      createAssistantFetch({ stream: true }),
    );

  const latestUserText =
    [...messages].reverse().find(m => m.role === 'user')?.content ?? '';
  const enableOrdisPerform = shouldEnableOrdisPerformTool(latestUserText);

  // Zero-token custom choreography trigger: if the player's prompt matches one of their saved
  // (or built-in) choreography clips, trigger it directly on live Rive Ordis.
  let customPackCueFired = false;
  if (latestUserText.trim()) {
    try {
      const storedRaw =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem(ORDIS_CHOREOGRAPHY_STORAGE_KEY)
          : null;
      const customClips = parseStoredChoreographyClips(storedRaw);
      const matchedClip = matchChoreographyClipByText(latestUserText, [
        ...customClips,
        ...BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS,
      ]);
      if (matchedClip) {
        dispatchOrdisDirectorCue(compileChoreographyClipToCue(matchedClip));
        customPackCueFired = true;
      }
    } catch {
      // Ignore storage errors in non-browser contexts.
    }
  }

  const toolRuns: AssistantToolRunRecord[] = [];
  const stepTraces: AssistantStepTrace[] = [];
  const tools = buildCohesiveSdkTools({
    ctx,
    hooks,
    lang,
    accountScope,
    abortSignal,
    enableOrdisPerform,
    suppressToolResultCue: customPackCueFired,
    toolRuns,
    stepTraces,
    onToolActivity,
    onCardsUpdate,
  });

  const system = buildLayeredSystemPrompt({
    lang,
    persona,
    ambient,
    enableOrdisPerform,
  });

  const formattedMessages = messages.map(m => {
    if (m.role === 'user' && m.images && m.images.length > 0) {
      return {
        role: 'user' as const,
        content: [
          {
            type: 'text' as const,
            text:
              m.content.trim() ||
              (lang === 'en'
                ? 'Please inspect this Warframe build screenshot, extract the equipment and all Mods/Arcanes, and call propose_build_loadout.'
                : '请识别这张 Warframe 配卡截图中的装备与所有 MOD/赋能，并调用 propose_build_loadout 生成可视化配卡卡片与库存缺口比对。'),
          },
          ...m.images.slice(0, 2).map(img => ({
            type: 'image' as const,
            image: img.dataUrl,
            mediaType: img.mimeType,
          })),
        ],
      };
    }
    return { role: m.role, content: m.content };
  });

  let rawFullText = '';
  let fullText = '';
  let fullReasoning = '';
  let firstTokenMs: number | undefined;
  let finishReason = 'stop';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;
  let reasoningTokens: number | undefined;
  let inlineTagCueFired = false;
  let autoGlitchSpanFired = false;

  for (let attempt = 0; attempt < 2; attempt++) {
    let emittedTextDelta = false;
    let streamError: unknown = null;
    try {
      const streamResult = streamText({
        model,
        system,
        messages: formattedMessages,
        tools,
        stopWhen: stepCountIs(MAX_ASSISTANT_STEPS),
        maxRetries: 0,
        abortSignal,
      });

      for await (const part of streamResult.fullStream) {
        if (part.type === 'text-delta') {
          if (part.text.length > 0) {
            emittedTextDelta = true;
            if (firstTokenMs === undefined) {
              firstTokenMs = Math.max(1, Date.now() - startedAt);
            }
          }
          rawFullText += part.text;
          const filtered = splitStreamedDirectorPrefix(rawFullText, {
            snapshot: ctx.inventory,
            seed: startedAt,
          });
          if (filtered.cue && !inlineTagCueFired && !customPackCueFired) {
            inlineTagCueFired = true;
            dispatchOrdisDirectorCue(filtered.cue);
          }
          if (
            !customPackCueFired &&
            !filtered.pendingTag &&
            !inlineTagCueFired &&
            !autoGlitchSpanFired &&
            persona === 'ordis' &&
            !toolRuns.some(r => r.tool === 'ordis_perform') &&
            /【[^】]{2,36}】/.test(filtered.visibleText)
          ) {
            autoGlitchSpanFired = true;
            dispatchOrdisDirectorCue({
              id: `glitch-${Date.now()}`,
              source: 'glitch_span',
              steps: [{ action: 'idle_glitch', durationMs: 1250 }],
            });
          }
          if (!filtered.pendingTag) {
            const nextVisible = filtered.visibleText;
            const cleanDelta = nextVisible.startsWith(fullText)
              ? nextVisible.slice(fullText.length)
              : part.text;
            fullText = nextVisible;
            if (cleanDelta.length > 0) {
              onTextDelta?.(cleanDelta, fullText);
            }
          }
        } else if (part.type === 'reasoning-delta') {
          if (firstTokenMs === undefined && part.text.length > 0) {
            firstTokenMs = Math.max(1, Date.now() - startedAt);
          }
          fullReasoning += part.text;
          onReasoningDelta?.(part.text, fullReasoning);
        } else if (part.type === 'finish') {
          finishReason = String(part.finishReason ?? 'stop');
          inputTokens = part.totalUsage?.inputTokens;
          outputTokens = part.totalUsage?.outputTokens;
          reasoningTokens = part.totalUsage?.outputTokenDetails?.reasoningTokens;
        } else if (part.type === 'error') {
          streamError = part.error;
        } else if (part.type === 'abort') {
          finishReason = 'abort';
        }
      }

      if (streamError) {
        throw streamError instanceof Error ? streamError : new Error(String(streamError));
      }
      break;
    } catch (err) {
      const canRetry =
        attempt === 0 &&
        !emittedTextDelta &&
        toolRuns.length === 0 &&
        stepTraces.length === 0 &&
        fullReasoning.length === 0 &&
        !abortSignal?.aborted &&
        isTransientStreamError(err);
      if (canRetry) {
        rawFullText = '';
        fullText = '';
        fullReasoning = '';
        inlineTagCueFired = false;
        autoGlitchSpanFired = false;
        await waitWithAbort(TRANSIENT_RETRY_DELAY_MS, abortSignal);
        continue;
      }
      throw redactErrorForThrow(err, [inlineApiKey]);
    }
  }

  // Final safety flush in case stream ended right on a partial prefix.
  if (rawFullText.length > 0 && fullText.length === 0) {
    const finalParsed = extractOrdisDirectorTags(rawFullText, {
      snapshot: ctx.inventory,
      seed: startedAt,
    });
    if (finalParsed.cue && !inlineTagCueFired && !customPackCueFired) {
      inlineTagCueFired = true;
      dispatchOrdisDirectorCue(finalParsed.cue);
    }
    fullText = finalParsed.cleanText;
  }

  if (abortSignal?.aborted && !fullText.trim()) {
    throw createAbortError();
  }

  const cards = extractAssistantCardsFromToolResults(toolRuns);
  const memory = extractTurnWorkingMemory(toolRuns);
  const followUps = buildFollowUpChips(toolRuns, cards, lang === 'en');
  const totalDurationMs = Math.max(1, Date.now() - startedAt);
  const hitStepLimit =
    !abortSignal?.aborted &&
    (finishReason === 'tool-calls' ||
      (stepTraces.length >= MAX_ASSISTANT_STEPS &&
        (fullText.trim().length === 0 || finishReason === 'length')));

  return {
    text: fullText.trim(),
    reasoning: fullReasoning.trim(),
    toolRuns,
    cards,
    ...(memory ? { memory } : {}),
    followUps,
    telemetry: {
      profileId: resolvedProfileId,
      modelId: config.model.trim() || 'unknown',
      finishReason,
      totalDurationMs,
      ...(firstTokenMs !== undefined ? { firstTokenMs } : {}),
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
      ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
      steps: stepTraces,
    },
    finishReason,
    hitStepLimit,
  };
}

/**
 * Backward-compatible alias for `runAssistantTurnStream`.
 */
export async function runAssistantTurn(
  params: RunAssistantTurnParams,
): Promise<AssistantTurnResult> {
  return runAssistantTurnStream(params);
}

function extractRemoteErrorMessage(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: unknown } | string;
      message?: unknown;
    };
    if (typeof parsed?.error === 'string' && parsed.error.trim()) return parsed.error.trim();
    if (parsed?.error && typeof parsed.error === 'object' && typeof parsed.error.message === 'string') {
      return parsed.error.message.trim();
    }
    if (typeof parsed?.message === 'string' && parsed.message.trim()) return parsed.message.trim();
  } catch {
    // Non-JSON error body
  }
  return trimmed.slice(0, 180);
}

export async function fetchProviderModels(params: {
  config: AssistantConfig;
  profileId?: string;
  hasSavedKey: boolean;
  inlineApiKey?: string;
  lang?: WikiLanguage;
  abortSignal?: AbortSignal;
}): Promise<AssistantFetchedModelsResult> {
  const { config, profileId, hasSavedKey, inlineApiKey = '', lang = 'zh', abortSignal } = params;
  const en = lang === 'en';

  const urlCheck = validateAssistantBaseUrl(config.baseUrl);
  if (!urlCheck.ok) {
    throw new Error(en ? urlCheck.messageEn : urlCheck.messageZh);
  }

  const hasInlineKey = inlineApiKey.trim().length > 0;
  if (config.requiresApiKey && !urlCheck.loopback && !hasSavedKey && !hasInlineKey) {
    throw new Error(
      en
        ? 'Enter or save an API key before fetching the provider’s live model list.'
        : '请先输入或保存 API 密钥，再拉取该服务商的模型列表。',
    );
  }

  const resolvedApiKey = resolveApiKeyForRequest(
    config,
    hasSavedKey,
    inlineApiKey,
    profileId ?? config.presetId,
  );
  const endpointReq = buildModelsEndpointRequest(config, resolvedApiKey);
  const customFetch = createAssistantFetch({ timeoutMs: 20_000, stream: false });
  const urlsToTry = [endpointReq.url, ...(endpointReq.fallbackUrls ?? [])];

  let lastError: Error | null = null;
  for (let idx = 0; idx < urlsToTry.length; idx++) {
    const url = urlsToTry[idx];
    const hasMore = idx + 1 < urlsToTry.length;

    let response: Response;
    try {
      response = await customFetch(url, {
        method: 'GET',
        headers: endpointReq.headers,
        signal: abortSignal,
      });
    } catch (err) {
      if (abortSignal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      const rawMsg = err instanceof Error ? err.message : String(err);
      const msg = redactSecrets(rawMsg, [inlineApiKey]);
      lastError = new Error(
        en
          ? `Could not reach model list endpoint: ${msg}`
          : `无法连接模型列表接口：${msg}`,
      );
      if (hasMore) continue;
      throw lastError;
    }

    const bodyText = await response.text();
    if (!response.ok) {
      const detail = redactSecrets(extractRemoteErrorMessage(bodyText), [inlineApiKey]);
      if (response.status === 401 || response.status === 403) {
        throw new Error(
          en
            ? `Authentication failed (${response.status})${detail ? `: ${detail}` : '. Check your API key.'}`
            : `鉴权失败（HTTP ${response.status}）${detail ? `：${detail}` : '，请检查 API 密钥是否有效'}`,
        );
      }
      if (response.status === 404 || response.status === 405) {
        lastError = new Error(
          en
            ? `Provider does not expose a /models list endpoint (HTTP ${response.status}). You can still type any model ID manually.`
            : `该服务商未开放 /models 模型列表接口（HTTP ${response.status}），仍可手动输入任意模型 ID。`,
        );
        if (hasMore) continue;
        throw lastError;
      }
      lastError = new Error(
        en
          ? `Failed to fetch models (HTTP ${response.status})${detail ? `: ${detail}` : ''}`
          : `拉取模型列表失败（HTTP ${response.status}）${detail ? `：${detail}` : ''}`,
      );
      if (hasMore) continue;
      throw lastError;
    }

    let payload: unknown;
    try {
      payload = JSON.parse(bodyText);
    } catch {
      lastError = new Error(
        en
          ? 'Provider returned non-JSON data from the models endpoint.'
          : '服务商返回的模型列表不是有效的 JSON 格式。',
      );
      if (hasMore) continue;
      throw lastError;
    }

    const models = parseProviderModelsResponse(config.protocol, payload);
    if (models.length > 0 || !hasMore) {
      return {
        models,
        source: 'remote',
        fetchedAt: new Date().toISOString(),
      };
    }
  }

  throw (
    lastError ??
    new Error(
      en
        ? 'No models returned by provider.'
        : '服务商未返回可用模型列表。',
    )
  );
}

export async function testAssistantConnection(params: {
  config: AssistantConfig;
  profileId?: string;
  hasSavedKey: boolean;
  inlineApiKey?: string;
  lang?: WikiLanguage;
  probeTools?: boolean;
  abortSignal?: AbortSignal;
}): Promise<AssistantConnectionTestResult> {
  const {
    config,
    profileId,
    hasSavedKey,
    inlineApiKey = '',
    lang = 'zh',
    probeTools = true,
    abortSignal,
  } = params;
  const validation = validateAssistantConfig(config, hasSavedKey, inlineApiKey);
  if (!validation.ok) {
    const first = validation.errors[0];
    throw new Error(lang === 'en' ? first.messageEn : first.messageZh);
  }

  const resolvedApiKey = resolveApiKeyForRequest(
    config,
    hasSavedKey,
    inlineApiKey,
    profileId ?? config.presetId,
  );
  const customFetch = createAssistantFetch({ timeoutMs: 25_000, stream: false });
  const model = createLanguageModel(config, resolvedApiKey, customFetch);

  // Stage A: Basic connectivity & authentication check
  const startedAt = Date.now();
  let result: Awaited<ReturnType<typeof generateText>>;
  try {
    result = await generateText({
      model,
      prompt: 'Reply with OK.',
      maxOutputTokens: 16,
      maxRetries: 0,
      abortSignal,
    });
  } catch (err) {
    throw redactErrorForThrow(err, [inlineApiKey]);
  }
  const latencyMs = Math.max(1, Date.now() - startedAt);

  // Stage B: Lightweight Tool Calling capability probe
  let toolCalling: AssistantToolCallingSupport = 'unknown';
  let toolCallingWarningZh: string | undefined;
  let toolCallingWarningEn: string | undefined;

  if (probeTools && !abortSignal?.aborted) {
    try {
      let called = false;
      const probe = await generateText({
        model,
        prompt: 'Call the `ping_engine` tool with value "ok".',
        tools: {
          ping_engine: tool({
            description: 'Diagnostic tool to verify function calling support.',
            inputSchema: z.object({
              value: z.string().describe('Pass "ok".'),
            }),
            execute: async () => {
              called = true;
              return { pong: true };
            },
          }),
        },
        maxOutputTokens: 64,
        maxRetries: 0,
        abortSignal,
      });
      if (called || (probe.toolCalls && probe.toolCalls.length > 0)) {
        toolCalling = 'supported';
      } else {
        toolCalling = 'unsupported';
        toolCallingWarningZh = '连接成功，但该模型未触发工具调用，可能无法读取本地库存与实时盘口';
        toolCallingWarningEn = 'Connected, but this model did not invoke tools and may not query live game data';
      }
    } catch (err) {
      if (abortSignal?.aborted) {
        toolCalling = 'unknown';
      } else {
        toolCalling = 'unsupported';
        const raw = redactSecrets(err instanceof Error ? err.message : String(err), [inlineApiKey]);
        toolCallingWarningZh = `连接成功，但工具调用探测失败（${raw.slice(0, 80)}），建议更换支持 Function Calling 的模型`;
        toolCallingWarningEn = `Connected, but tool calling probe failed (${raw.slice(0, 80)}); switch to a tool-capable model`;
      }
    }
  }

  return {
    ok: true,
    latencyMs,
    reply: result.text.trim() || 'OK',
    toolCalling,
    ...(toolCallingWarningZh ? { toolCallingWarningZh } : {}),
    ...(toolCallingWarningEn ? { toolCallingWarningEn } : {}),
  };
}

export async function generateOrdisQuipPack(params: {
  config: AssistantConfig;
  profileId?: string;
  hasSavedKey: boolean;
  inlineApiKey?: string;
  lang: 'zh' | 'en';
  abortSignal?: AbortSignal;
}): Promise<OrdisQuipPack> {
  const { config, profileId, hasSavedKey, inlineApiKey = '', lang, abortSignal } = params;
  const validation = validateAssistantConfig(config, hasSavedKey, inlineApiKey);
  if (!validation.ok) {
    const first = validation.errors[0];
    throw new Error(lang === 'en' ? first.messageEn : first.messageZh);
  }

  const resolvedApiKey = resolveApiKeyForRequest(
    config,
    hasSavedKey,
    inlineApiKey,
    profileId ?? config.presetId,
  );
  const customFetch = createAssistantFetch({ timeoutMs: 45_000, stream: false });
  const model = createLanguageModel(config, resolvedApiKey, customFetch);

  const prompt =
    lang === 'en'
      ? [
          'Generate a JSON object of Cephalon Ordis (Warframe) reaction quip templates for TennoLedger.',
          'Return ONLY valid JSON with keys: plat_gain, plat_spend, endo_gain, endo_spend, vitus_gain, vitus_spend, kuva_gain, kuva_spend, ducat_spend, aya_exchange.',
          'Each key maps to an array of 4 concise, witty one-line strings (max 95 chars) using placeholders {delta} (required), optional {partner}/{item}/{combo}, and occasional bracketed glitch quip like [ALL PLATINUM IS OURS].',
        ].join('\n')
      : [
          '为 Warframe 助手 TennoLedger 的中枢奥迪斯生成一组经济反应台词模板，仅返回合法 JSON 对象（不要任何解释）。',
          '顶层键必须包含：plat_gain、plat_spend、endo_gain、endo_spend、vitus_gain、vitus_spend、kuva_gain、kuva_spend、ducat_spend、aya_exchange。',
          '每个键对应 4 条简短风趣的一句话台词数组（每条不超过 45 字），使用占位符 {delta}（必含），可选 {partner}/{item}/{combo}，偶发可用【故障吐槽】收尾。',
        ].join('\n');

  const result = await generateText({
    model,
    prompt,
    maxOutputTokens: 1900,
    abortSignal,
  });

  const parsed = parseOrdisQuipPack(result.text, {
    defaultLang: lang,
    defaultModel: config.model.trim() || undefined,
    generatedAt: new Date().toISOString(),
  });
  if (!parsed) {
    throw new Error(
      lang === 'en'
        ? 'Model returned invalid JSON for Ordis quip pack. Please retry.'
        : '模型返回的奥迪斯台词 JSON 格式无效，请重试。',
    );
  }
  return parsed;
}

export async function generateOrdisChoreographyClip(params: {
  config: AssistantConfig;
  profileId?: string;
  hasSavedKey: boolean;
  inlineApiKey?: string;
  lang: 'zh' | 'en';
  idea: string;
  abortSignal?: AbortSignal;
}): Promise<OrdisChoreographyClip> {
  const { config, profileId, hasSavedKey, inlineApiKey = '', lang, idea, abortSignal } = params;
  const trimmedIdea = idea.trim();
  if (!trimmedIdea) {
    throw new Error(lang === 'en' ? 'Describe the choreography idea first.' : '请先输入想编排的动作描述。');
  }
  const validation = validateAssistantConfig(config, hasSavedKey, inlineApiKey);
  if (!validation.ok) {
    const first = validation.errors[0];
    throw new Error(lang === 'en' ? first.messageEn : first.messageZh);
  }

  const resolvedApiKey = resolveApiKeyForRequest(
    config,
    hasSavedKey,
    inlineApiKey,
    profileId ?? config.presetId,
  );
  const customFetch = createAssistantFetch({ timeoutMs: 45_000, stream: false });
  const model = createLanguageModel(config, resolvedApiKey, customFetch);

  const spec = buildLocalAiChoreographySpec(lang);
  const prompt =
    lang === 'en'
      ? `${spec}\n\nUser choreography request:\n${trimmedIdea}\n\nGenerate exactly 1 creative multi-beat clip (3 to 7 beats) in valid JSON only.`
      : `${spec}\n\n玩家动作编排需求：\n${trimmedIdea}\n\n请严格只输出包含 1 个富有表现力的多拍动作片段（3~7 拍）的合法 JSON，不要附带任何额外解释。`;

  const result = await generateText({
    model,
    prompt,
    maxOutputTokens: 1200,
    abortSignal,
  });

  const parsed = parseChoreographyPackJson(result.text, 'ai');
  if (!parsed.ok || parsed.clips.length === 0) {
    throw new Error(
      lang === 'en'
        ? `Model returned invalid choreography JSON (${parsed.ok ? 'empty' : parsed.error}). Please retry.`
        : `模型返回的动作 JSON 无效（${parsed.ok ? '无有效节拍' : parsed.error}），请重试。`,
    );
  }
  return {
    ...parsed.clips[0],
    source: 'ai',
    createdAtMs: Date.now(),
  };
}
