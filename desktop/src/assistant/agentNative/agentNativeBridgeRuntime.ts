import { invoke } from '@tauri-apps/api/core';
import { native } from '../../api.ts';
import type { AssistantToolRunRecord } from '../../assistantConfigModel.ts';
import { summarizeMarketBook } from '../../assistantMarketModel.ts';
import type {
  AssistantAppPage,
  AssistantContext,
  AssistantToolHooks,
} from '../../assistantModel.ts';
import type { CapabilityRegistry } from '../capabilityRegistryModel.ts';
import {
  ORDIS_AGENT_NATIVE_SDK_VERSION,
  type CustomOrdisToolUpsertInput,
  type OrdisStandingWatcherUpsertInput,
  type SemanticUiActRequest,
  type SemanticUiActResult,
  type StandingWatcherEventKind,
  type ToolVerificationCase,
} from './contractsModel.ts';
import {
  createEmptyResilienceContext,
  executeAgentSandbox,
} from './sandboxRuntime.ts';
import {
  captureSemanticUiSnapshot,
  executeSemanticUiAction,
  requestMainWindowSemanticUiFromFloat,
  type SemanticUiRpcClientOptions,
} from './semanticUiRuntime.ts';
import {
  MIN_STANDING_WATCHER_COOLDOWN_MS,
  buildRegistryWithCustomTools,
  createCustomToolId,
  createStandingWatcherId,
  normalizeCustomToolName,
  normalizeWatcherName,
  parseAndValidateJsonSchemaJson,
  validateJsonSchemaSubset,
  validateStandingWatcherTriggerEvents,
  verifyCandidateTool,
  type SandboxExecutorFn,
} from './toolForgeModel.ts';
import {
  deleteCustomTool,
  deleteStandingWatcher,
  listCustomTools,
  listStandingWatchers,
  registerDefaultSandboxExecutor,
  setCustomToolFlags,
  verifyAndSaveCustomTool,
  verifyAndSaveStandingWatcher,
} from './toolForgeRuntime.ts';

let latestLiveAssistantContext: AssistantContext | null = null;
let latestLiveAssistantHooks: AssistantToolHooks | undefined;

export const DEFAULT_MARKET_RPC_TIMEOUT_MS = 8_000;

function createBridgeAbortError(): Error {
  const err = new Error('Sandbox RPC aborted');
  err.name = 'AbortError';
  return err;
}

function isBridgeAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function raceWithTimeoutAndAbort<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
  label = 'market RPC',
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(createBridgeAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createBridgeAbortError());
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      const err = new Error(`${label} exceeded ${timeoutMs}ms timeout`);
      err.name = 'SandboxTimeoutError';
      reject(err);
    }, Math.max(1, Math.ceil(timeoutMs)));
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      val => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(val);
      },
      err => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

export function buildBatchMarketQuotesAdapter(
  liveCtx: AssistantContext,
  hooks?: AssistantToolHooks,
  options?: { abortSignal?: AbortSignal; rpcTimeoutMs?: number },
): (slugs: string[], callSignal?: AbortSignal) => Promise<Record<string, unknown>> {
  const rpcTimeoutMs =
    typeof options?.rpcTimeoutMs === 'number' &&
    Number.isFinite(options.rpcTimeoutMs) &&
    options.rpcTimeoutMs > 0
      ? options.rpcTimeoutMs
      : DEFAULT_MARKET_RPC_TIMEOUT_MS;

  return async (slugs: string[], callSignal?: AbortSignal) => {
    const linkedCtrl = new AbortController();
    const onLinkedAbort = () => linkedCtrl.abort();
    if (options?.abortSignal?.aborted || callSignal?.aborted) {
      throw createBridgeAbortError();
    }
    options?.abortSignal?.addEventListener('abort', onLinkedAbort, { once: true });
    callSignal?.addEventListener('abort', onLinkedAbort, { once: true });
    const effectiveSignal = linkedCtrl.signal;

    try {
      const out: Record<string, unknown> = {};
      const unique = [...new Set(slugs.map(s => s.trim()).filter(Boolean))].slice(0, 15);
      if (unique.length === 0) return out;

      const localPriceBySlug = new Map<string, number>();
      for (const [itemId, mappedSlug] of Object.entries(liveCtx.tradableSlugs ?? {})) {
        if (!mappedSlug || localPriceBySlug.has(mappedSlug)) continue;
        const p = liveCtx.marketPrices?.[itemId];
        if (typeof p === 'number' && Number.isFinite(p)) {
          localPriceBySlug.set(mappedSlug, p);
        }
      }

      let marketSession: Awaited<ReturnType<NonNullable<NonNullable<AssistantToolHooks['market']>['getSession']>>> | null = null;
      const canFetchLive = Boolean(hooks?.market?.getSession && hooks?.market?.getBook);
      if (canFetchLive) {
        try {
          marketSession = await raceWithTimeoutAndAbort(
            hooks!.market!.getSession!(),
            rpcTimeoutMs,
            effectiveSignal,
            'market.getSession',
          );
        } catch (err) {
          if (effectiveSignal.aborted || isBridgeAbortError(err)) {
            throw createBridgeAbortError();
          }
          marketSession = null;
        }
      }

      const concurrency = Math.min(3, unique.length);
      let cursor = 0;
      const worker = async () => {
        while (cursor < unique.length) {
          if (effectiveSignal.aborted) {
            throw createBridgeAbortError();
          }
          const slug = unique[cursor++];
          const localPrice = localPriceBySlug.get(slug) ?? null;
          if (marketSession && hooks?.market?.getBook) {
            try {
              const orders = await raceWithTimeoutAndAbort(
                hooks.market.getBook(marketSession, slug),
                rpcTimeoutMs,
                effectiveSignal,
                `market.getBook(${slug})`,
              );
              const summary = summarizeMarketBook(orders);
              out[slug] = {
                slug,
                referencePrice: localPrice,
                lowestIngameSell: summary.lowestIngameSell,
                highestIngameBuy: summary.highestIngameBuy,
                spread: summary.spread,
                totalIngameSellers: summary.totalIngameSellers,
                totalIngameBuyers: summary.totalIngameBuyers,
                topSellers: summary.topIngameSells.slice(0, 5),
                topBuyers: summary.topIngameBuys.slice(0, 5),
              };
              continue;
            } catch (err) {
              if (effectiveSignal.aborted || isBridgeAbortError(err)) {
                throw createBridgeAbortError();
              }
            }
          }
          out[slug] = {
            slug,
            referencePrice: localPrice,
          };
        }
      };

      await Promise.all(Array.from({ length: concurrency }, () => worker()));
      return out;
    } finally {
      options?.abortSignal?.removeEventListener('abort', onLinkedAbort);
      callSignal?.removeEventListener('abort', onLinkedAbort);
    }
  };
}

export function createTurnSandboxExecutor(
  baseCtx: AssistantContext,
  hooks?: AssistantToolHooks,
): SandboxExecutorFn {
  return async ({ code, args, environment, abortSignal }) => {
    const targetCtx =
      environment === 'empty_account_resilience'
        ? createEmptyResilienceContext(baseCtx)
        : baseCtx;
    return executeAgentSandbox({
      code,
      args,
      ctx: targetCtx,
      abortSignal,
      batchMarketQuotes:
        environment === 'empty_account_resilience'
          ? async slugs =>
              Object.fromEntries(slugs.slice(0, 15).map(s => [s, { slug: s, referencePrice: null }]))
          : buildBatchMarketQuotesAdapter(targetCtx, hooks, { abortSignal }),
    });
  };
}

export function bindLiveContextToDefaultSandboxExecutor(
  ctx: AssistantContext,
  hooks?: AssistantToolHooks,
): SandboxExecutorFn {
  latestLiveAssistantContext = ctx;
  latestLiveAssistantHooks = hooks;
  const dynamicDefaultExecutor: SandboxExecutorFn = async params => {
    const activeCtx = params.assistantCtx ?? latestLiveAssistantContext ?? ctx;
    const executor = createTurnSandboxExecutor(activeCtx, latestLiveAssistantHooks);
    return executor(params);
  };
  registerDefaultSandboxExecutor(dynamicDefaultExecutor);
  return createTurnSandboxExecutor(ctx, hooks);
}

export async function augmentRegistryWithVerifiedCustomTools(params: {
  baseRegistry: CapabilityRegistry;
  accountScope?: string | null;
  sandboxExecutor: SandboxExecutorFn;
}): Promise<CapabilityRegistry> {
  const customTools = await listCustomTools({
    accountScope: params.accountScope,
    onlyVerifiedEnabled: true,
  }).catch(() => []);
  if (customTools.length === 0) {
    return params.baseRegistry;
  }
  return buildRegistryWithCustomTools(params.baseRegistry, customTools, {
    sandboxExecutor: params.sandboxExecutor,
  });
}

function isRunningInsideFloatWindow(explicitSurface?: 'drawer' | 'floating'): boolean {
  if (typeof window !== 'undefined') {
    try {
      const search = window.location?.search ?? '';
      const pathname = window.location?.pathname ?? '';
      const hash = window.location?.hash ?? '';
      const params = new URLSearchParams(search);
      if (
        params.get('ordisFloat') === '1' ||
        params.get('window') === 'ordis-float' ||
        pathname.includes('float') ||
        hash.includes('ordis-float')
      ) {
        return true;
      }
    } catch {
      return false;
    }
  }
  if (typeof document !== 'undefined') {
    try {
      if (document.documentElement?.dataset?.ordisFloat === 'true') {
        return true;
      }
    } catch {
      // Ignore non-standard document mocks.
    }
  }
  return explicitSurface === 'floating' && typeof document === 'undefined';
}

function buildMainWindowUiUnavailableResult(
  err: unknown,
  en: boolean,
): {
  fullResult: AssistantToolRunRecord['result'];
  modelPayloadSource: Record<string, unknown>;
} {
  const detail = err instanceof Error ? err.message : String(err ?? '');
  const summaryEn = detail
    ? `main_window_ui_unavailable: Main window Semantic UI bridge failed: ${detail}`
    : 'main_window_ui_unavailable: Main window Semantic UI is unavailable from the floating companion.';
  const summaryZh = detail
    ? `main_window_ui_unavailable: 主窗口语义 UI 当前不可用，浮窗已安全中止操作：${detail}`
    : 'main_window_ui_unavailable: 主窗口语义 UI 当前不可用，浮窗已安全中止操作。';
  return {
    fullResult: {
      ok: false,
      tool: 'semantic_ui',
      error: en ? summaryEn : summaryZh,
    },
    modelPayloadSource: {
      ok: false,
      code: 'main_window_ui_unavailable',
      blockedReason: 'main_window_ui_unavailable',
      summaryEn,
      summaryZh,
      error: en ? summaryEn : summaryZh,
    },
  };
}

async function queryInterruptibilitySafe(): Promise<
  { gameForeground?: boolean; exclusiveFullscreen?: boolean } | undefined
> {
  if (!native) return undefined;
  try {
    const raw = await invoke<{
      gameForeground?: boolean;
      exclusiveFullscreen?: boolean;
    }>('ordis_desktop_interruptibility');
    return raw ?? undefined;
  } catch {
    return undefined;
  }
}

function buildPendingToolCandidateSnapshot(
  rawArgs: Record<string, unknown>,
  createdByModel: string,
): CustomOrdisToolUpsertInput {
  const nowMs = Date.now();
  const rawName = String(rawArgs.toolName ?? 'custom_draft_tool').trim() || 'custom_draft_tool';
  let normalizedName = rawName;
  try {
    normalizedName = normalizeCustomToolName(rawName);
  } catch {
    normalizedName = rawName;
  }
  const schemaCheck =
    typeof rawArgs.inputSchema === 'string'
      ? parseAndValidateJsonSchemaJson(rawArgs.inputSchema)
      : validateJsonSchemaSubset(rawArgs.inputSchema ?? { type: 'object', properties: {} });
  return {
    id: createCustomToolId(nowMs),
    toolName: normalizedName,
    titleZh: String(rawArgs.titleZh ?? normalizedName).trim() || normalizedName,
    titleEn: String(rawArgs.titleEn ?? normalizedName).trim() || normalizedName,
    description: String(rawArgs.description ?? '').trim(),
    inputSchemaJson: JSON.stringify(
      schemaCheck.ok ? schemaCheck.normalizedSchema : { type: 'object', properties: {} },
    ),
    sandboxCode: String(rawArgs.sandboxCode ?? ''),
    verificationCasesJson: JSON.stringify(
      Array.isArray(rawArgs.verificationCases) ? rawArgs.verificationCases : [],
    ),
    sdkVersion: ORDIS_AGENT_NATIVE_SDK_VERSION,
    version: 1,
    enabled: rawArgs.enabled !== false,
    pinnedToPalette: rawArgs.pinnedToPalette !== false,
    createdByModel,
    lastVerifyStatus: 'unverified',
    lastVerifyReportJson: '{}',
    lastVerifiedAtMs: nowMs,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
}

function buildPendingWatcherCandidateSnapshot(
  rawArgs: Record<string, unknown>,
  createdByModel: string,
): OrdisStandingWatcherUpsertInput {
  const nowMs = Date.now();
  const rawName = String(rawArgs.watcherName ?? 'watcher_draft').trim() || 'watcher_draft';
  let watcherName = rawName;
  try {
    watcherName = normalizeWatcherName(rawName);
  } catch {
    watcherName = rawName;
  }
  const triggerCheck = validateStandingWatcherTriggerEvents(rawArgs.triggerEvents);
  return {
    id: createStandingWatcherId(nowMs),
    watcherName,
    titleZh: String(rawArgs.titleZh ?? watcherName).trim() || watcherName,
    titleEn: String(rawArgs.titleEn ?? watcherName).trim() || watcherName,
    description: String(rawArgs.description ?? '').trim(),
    triggerEventsJson: JSON.stringify(triggerCheck.ok ? triggerCheck.events : ['world_tick']),
    conditionCode: String(rawArgs.conditionCode ?? ''),
    verificationCasesJson: JSON.stringify(
      Array.isArray(rawArgs.verificationCases) ? rawArgs.verificationCases : [],
    ),
    cooldownMs:
      typeof rawArgs.cooldownMs === 'number' && Number.isFinite(rawArgs.cooldownMs)
        ? Math.max(MIN_STANDING_WATCHER_COOLDOWN_MS, Math.round(rawArgs.cooldownMs))
        : MIN_STANDING_WATCHER_COOLDOWN_MS,
    enabled: rawArgs.enabled !== false,
    sdkVersion: ORDIS_AGENT_NATIVE_SDK_VERSION,
    createdByModel,
    lastVerifyStatus: 'unverified',
    lastEvaluatedAtMs: 0,
    lastTriggeredAtMs: 0,
    lastTriggerSummary: '',
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
}

export function createAgentNativeToolHandlers(params: {
  liveCtx: AssistantContext;
  hooks?: AssistantToolHooks;
  accountScope?: string;
  activeModelId: string;
  en: boolean;
  surface?: 'drawer' | 'floating';
  activePage?: string;
  activeSubView?: string;
  sandboxExecutor: SandboxExecutorFn;
  semanticUiRpcOptions?: SemanticUiRpcClientOptions;
  requestMainWindowSemanticUi?: typeof requestMainWindowSemanticUiFromFloat;
}) {
  const {
    liveCtx,
    hooks,
    accountScope,
    activeModelId,
    en,
    surface,
    activePage,
    activeSubView,
    sandboxExecutor,
    semanticUiRpcOptions,
    requestMainWindowSemanticUi = requestMainWindowSemanticUiFromFloat,
  } = params;

  const executeSandbox = async (req: {
    code: string;
    args?: Record<string, unknown>;
    timeoutCpuMs?: number;
    abortSignal?: AbortSignal;
  }) => {
    return executeAgentSandbox({
      code: req.code,
      args: req.args,
      ctx: liveCtx,
      timeoutCpuMs: req.timeoutCpuMs,
      abortSignal: req.abortSignal,
      batchMarketQuotes: buildBatchMarketQuotesAdapter(liveCtx, hooks, {
        abortSignal: req.abortSignal,
      }),
    });
  };

  const executeToolForge = async (req: {
    rawArgs: Record<string, unknown>;
    taintedByExternalData: boolean;
  }): Promise<{
    fullResult: AssistantToolRunRecord['result'];
    modelPayloadSource?: unknown;
  }> => {
    const raw = req.rawArgs;
    const action = typeof raw.action === 'string' ? raw.action : 'list';

    if (action === 'list') {
      const [tools, watchers] = await Promise.all([
        listCustomTools({ accountScope }),
        listStandingWatchers({ accountScope }),
      ]);
      const fullResult: AssistantToolRunRecord['result'] = {
        ok: true,
        tool: 'tool_forge',
        data: { action: 'list', tools, watchers },
      };
      return {
        fullResult,
        modelPayloadSource: {
          ok: true,
          action: 'list',
          tools: tools.map(t => ({
            id: t.id,
            toolName: t.toolName,
            titleZh: t.titleZh,
            titleEn: t.titleEn,
            description: t.description,
            version: t.version,
            enabled: t.enabled,
            pinnedToPalette: t.pinnedToPalette,
            lastVerifyStatus: t.lastVerifyStatus,
          })),
          watchers: watchers.map(w => ({
            id: w.id,
            watcherName: w.watcherName,
            titleZh: w.titleZh,
            titleEn: w.titleEn,
            enabled: w.enabled,
            cooldownMs: w.cooldownMs,
            lastVerifyStatus: w.lastVerifyStatus,
          })),
        },
      };
    }

    if (
      req.taintedByExternalData &&
      (action === 'delete_tool' || action === 'delete_watcher' || action === 'toggle_pin')
    ) {
      const msg = en
        ? 'Blocked mutating existing custom tools in a turn tainted by untrusted external data.'
        : '本轮包含不可信外部数据，已阻止删除或修改既有自创工具。';
      return {
        fullResult: { ok: false, tool: 'tool_forge', error: msg },
      };
    }

    if (action === 'delete_tool') {
      const targetId = String(raw.toolName ?? '').trim();
      try {
        const deleted = await deleteCustomTool({ accountScope, id: targetId });
        const fullResult: AssistantToolRunRecord['result'] = {
          ok: true,
          tool: 'tool_forge',
          data: { action, deleted },
        };
        return { fullResult };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          fullResult: { ok: false, tool: 'tool_forge', error: message },
          modelPayloadSource: { ok: false, action, deleted: false, error: message },
        };
      }
    }

    if (action === 'delete_watcher') {
      const targetId = String(raw.watcherName ?? '').trim();
      try {
        const deleted = await deleteStandingWatcher({ accountScope, id: targetId });
        const fullResult: AssistantToolRunRecord['result'] = {
          ok: true,
          tool: 'tool_forge',
          data: { action, deleted },
        };
        return { fullResult };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          fullResult: { ok: false, tool: 'tool_forge', error: message },
          modelPayloadSource: { ok: false, action, deleted: false, error: message },
        };
      }
    }

    if (action === 'toggle_pin') {
      const targetId = String(raw.toolName ?? '').trim();
      try {
        const updated = await setCustomToolFlags({
          accountScope,
          id: targetId,
          pinnedToPalette: typeof raw.pinnedToPalette === 'boolean' ? raw.pinnedToPalette : true,
          ...(typeof raw.enabled === 'boolean' ? { enabled: raw.enabled } : {}),
        });
        if (!updated) {
          return {
            fullResult: {
              ok: false,
              tool: 'tool_forge',
              error: en ? `Custom tool "${targetId}" not found.` : `未找到自创工具「${targetId}」。`,
            },
          };
        }
        return {
          fullResult: {
            ok: true,
            tool: 'tool_forge',
            data: { action, saved: true, toolRecord: updated },
          },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          fullResult: { ok: false, tool: 'tool_forge', error: message },
          modelPayloadSource: { ok: false, action, saved: false, error: message },
        };
      }
    }

    if (action === 'verify_only') {
      try {
        const candidate = buildPendingToolCandidateSnapshot(raw, activeModelId);
        const cases = Array.isArray(raw.verificationCases)
          ? (raw.verificationCases as ToolVerificationCase[])
          : [];
        const report = await verifyCandidateTool(
          {
            toolName: String(raw.toolName ?? candidate.toolName),
            titleZh: candidate.titleZh,
            titleEn: candidate.titleEn,
            description: candidate.description,
            inputSchema: raw.inputSchema ?? { type: 'object', properties: {} },
            sandboxCode: candidate.sandboxCode,
            verificationCases: cases,
            taintedByExternalData: req.taintedByExternalData,
            sdkVersion: ORDIS_AGENT_NATIVE_SDK_VERSION,
          },
          sandboxExecutor,
        );
        if (!report.passed) {
          return {
            fullResult: {
              ok: false,
              tool: 'tool_forge',
              error: report.repairGuidance || 'Tool verification failed.',
              verificationReport: report,
            },
            modelPayloadSource: {
              ok: false,
              action: 'verify_only',
              passed: false,
              verificationReport: report,
            },
          };
        }
        return {
          fullResult: {
            ok: true,
            tool: 'tool_forge',
            data: {
              action: 'verify_only',
              saved: false,
              pendingToolCandidate: { ...candidate, lastVerifyStatus: 'verified' },
              verificationReport: report,
            },
          },
          modelPayloadSource: {
            ok: true,
            action: 'verify_only',
            passed: true,
            verificationReport: report,
          },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          fullResult: { ok: false, tool: 'tool_forge', error: message },
          modelPayloadSource: { ok: false, action: 'verify_only', passed: false, error: message },
        };
      }
    }

    if (action === 'create_or_update_watcher') {
      let candidate: OrdisStandingWatcherUpsertInput;
      let outcome: Awaited<ReturnType<typeof verifyAndSaveStandingWatcher>>;
      try {
        candidate = buildPendingWatcherCandidateSnapshot(raw, activeModelId);
        const triggerEvents = Array.isArray(raw.triggerEvents)
          ? (raw.triggerEvents as StandingWatcherEventKind[])
          : (['world_tick'] as StandingWatcherEventKind[]);
        const cases = Array.isArray(raw.verificationCases)
          ? (raw.verificationCases as ToolVerificationCase[])
          : [];
        outcome = await verifyAndSaveStandingWatcher({
          accountScope,
          watcherName: String(raw.watcherName ?? candidate.watcherName),
          titleZh: candidate.titleZh,
          titleEn: candidate.titleEn,
          description: candidate.description,
          triggerEvents,
          conditionCode: candidate.conditionCode,
          cooldownMs: candidate.cooldownMs,
          verificationCases: cases,
          enabled: raw.enabled !== false,
          createdByModel: activeModelId,
          taintedByExternalData: req.taintedByExternalData,
          sandboxExecutor,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
          fullResult: { ok: false, tool: 'tool_forge', error: message },
          modelPayloadSource: { ok: false, action, saved: false, error: message },
        };
      }
      if (!outcome.saved) {
        return {
          fullResult: {
            ok: false,
            tool: 'tool_forge',
            error: outcome.report.repairGuidance || 'Standing watcher verification failed.',
            verificationReport: outcome.report,
            ...(outcome.report.taintBlocked
              ? { pendingWatcherCandidate: candidate, rawCandidateArgs: raw }
              : {}),
          },
          modelPayloadSource: {
            ok: false,
            action,
            saved: false,
            verificationReport: outcome.report,
          },
        };
      }
      return {
        fullResult: {
          ok: true,
          tool: 'tool_forge',
          data: {
            action,
            saved: true,
            watcherRecord: outcome.record,
            verificationReport: outcome.report,
            rawCandidateArgs: raw,
          },
        },
        modelPayloadSource: {
          ok: true,
          action,
          saved: true,
          watcherName: outcome.record?.watcherName,
          verificationReport: outcome.report,
        },
      };
    }

    // Default: 'create_or_update_tool'
    let candidate: CustomOrdisToolUpsertInput;
    let outcome: Awaited<ReturnType<typeof verifyAndSaveCustomTool>>;
    try {
      candidate = buildPendingToolCandidateSnapshot(raw, activeModelId);
      const cases = Array.isArray(raw.verificationCases)
        ? (raw.verificationCases as ToolVerificationCase[])
        : [];
      outcome = await verifyAndSaveCustomTool({
        accountScope,
        toolName: String(raw.toolName ?? candidate.toolName),
        titleZh: candidate.titleZh,
        titleEn: candidate.titleEn,
        description: candidate.description,
        inputSchema: raw.inputSchema ?? { type: 'object', properties: {} },
        sandboxCode: candidate.sandboxCode,
        verificationCases: cases,
        enabled: raw.enabled !== false,
        pinnedToPalette: raw.pinnedToPalette !== false,
        createdByModel: activeModelId,
        taintedByExternalData: req.taintedByExternalData,
        sandboxExecutor,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        fullResult: { ok: false, tool: 'tool_forge', error: message },
        modelPayloadSource: { ok: false, action, saved: false, error: message },
      };
    }

    if (!outcome.saved) {
      return {
        fullResult: {
          ok: false,
          tool: 'tool_forge',
          error: outcome.report.repairGuidance || 'Custom tool verification failed.',
          verificationReport: outcome.report,
          ...(outcome.report.taintBlocked
            ? { pendingToolCandidate: candidate, rawCandidateArgs: raw }
            : {}),
        },
        modelPayloadSource: {
          ok: false,
          action,
          saved: false,
          verificationReport: outcome.report,
        },
      };
    }

    return {
      fullResult: {
        ok: true,
        tool: 'tool_forge',
        data: {
          action,
          saved: true,
          toolRecord: outcome.record,
          verificationReport: outcome.report,
          rawCandidateArgs: raw,
        },
      },
      modelPayloadSource: {
        ok: true,
        action,
        saved: true,
        toolName: outcome.record?.toolName,
        version: outcome.record?.version,
        pinnedToPalette: outcome.record?.pinnedToPalette,
        verificationReport: outcome.report,
      },
    };
  };

  const executeSemanticUi = async (req: {
    rawArgs: Record<string, unknown>;
  }): Promise<{
    fullResult: AssistantToolRunRecord['result'];
    modelPayloadSource?: unknown;
  }> => {
    const raw = req.rawArgs;
    const action = typeof raw.action === 'string' ? raw.action : 'inspect';
    const inFloat = isRunningInsideFloatWindow(surface);

    if (action === 'inspect') {
      if (inFloat) {
        try {
          const snapshot = await requestMainWindowSemanticUi(
            { kind: 'snapshot', maxControls: 100 },
            semanticUiRpcOptions,
          );
          return {
            fullResult: {
              ok: true,
              tool: 'semantic_ui',
              data: snapshot as unknown as Record<string, unknown>,
            },
            modelPayloadSource: snapshot,
          };
        } catch (err) {
          return buildMainWindowUiUnavailableResult(err, en);
        }
      }
      const snapshot = captureSemanticUiSnapshot({
        activePage,
        activeSubView,
        accountScope,
        maxControls: 100,
      });
      return {
        fullResult: {
          ok: true,
          tool: 'semantic_ui',
          data: snapshot as unknown as Record<string, unknown>,
        },
        modelPayloadSource: snapshot,
      };
    }

    const actReq: SemanticUiActRequest = {
      action: action as SemanticUiActRequest['action'],
      ...(typeof raw.targetUid === 'string' ? { targetUid: raw.targetUid } : {}),
      ...(typeof raw.labelMatch === 'string' ? { labelMatch: raw.labelMatch } : {}),
      ...(raw.value !== undefined ? { value: raw.value as string | number | boolean } : {}),
      ...(raw.route && typeof raw.route === 'object'
        ? { route: raw.route as { page: string; view?: string } }
        : {}),
      ...(typeof raw.expectedStateRev === 'number'
        ? { expectedStateRev: raw.expectedStateRev }
        : {}),
      ...(accountScope ? { expectedAccountScope: accountScope } : {}),
    };

    let actRes: SemanticUiActResult;
    if (inFloat) {
      try {
        actRes = await requestMainWindowSemanticUi(
          { kind: 'act', request: actReq },
          semanticUiRpcOptions,
        );
      } catch (err) {
        return buildMainWindowUiUnavailableResult(err, en);
      }
    } else {
      const interruptibility = await queryInterruptibilitySafe();
      actRes = await executeSemanticUiAction(actReq, {
        accountScope,
        interruptibility,
        navigate: route => {
          void hooks?.navigateApp?.({
            page: route.page as AssistantAppPage,
            ...(route.view ? { view: route.view } : {}),
          });
        },
      });
    }

    if (!actRes.ok) {
      return {
        fullResult: {
          ok: false,
          tool: 'semantic_ui',
          error: en ? actRes.summaryEn : actRes.summaryZh,
        },
        modelPayloadSource: actRes,
      };
    }

    return {
      fullResult: {
        ok: true,
        tool: 'semantic_ui',
        data: actRes as unknown as Record<string, unknown>,
      },
      modelPayloadSource: actRes,
    };
  };

  return {
    executeSandbox,
    executeToolForge,
    executeSemanticUi,
  };
}
