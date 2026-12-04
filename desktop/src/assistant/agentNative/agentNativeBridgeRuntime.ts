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

export function buildBatchMarketQuotesAdapter(
  liveCtx: AssistantContext,
  hooks?: AssistantToolHooks,
): (slugs: string[]) => Promise<Record<string, unknown>> {
  return async (slugs: string[]) => {
    const out: Record<string, unknown> = {};
    const unique = [...new Set(slugs.map(s => s.trim()).filter(Boolean))].slice(0, 15);
    for (const slug of unique) {
      let localPrice: number | null = null;
      for (const [itemId, mappedSlug] of Object.entries(liveCtx.tradableSlugs ?? {})) {
        if (mappedSlug === slug) {
          const p = liveCtx.marketPrices?.[itemId];
          if (typeof p === 'number' && Number.isFinite(p)) {
            localPrice = p;
            break;
          }
        }
      }
      if (hooks?.market?.getSession && hooks?.market?.getBook) {
        try {
          const session = await hooks.market.getSession();
          const orders = await hooks.market.getBook(session, slug);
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
        } catch {
          // Fall back to cached local reference price below.
        }
      }
      out[slug] = {
        slug,
        referencePrice: localPrice,
      };
    }
    return out;
  };
}

export function createTurnSandboxExecutor(
  baseCtx: AssistantContext,
  hooks?: AssistantToolHooks,
): SandboxExecutorFn {
  return async ({ code, args, environment }) => {
    const targetCtx =
      environment === 'empty_account_resilience'
        ? createEmptyResilienceContext(baseCtx)
        : baseCtx;
    return executeAgentSandbox({
      code,
      args,
      ctx: targetCtx,
      batchMarketQuotes:
        environment === 'empty_account_resilience'
          ? async slugs =>
              Object.fromEntries(slugs.slice(0, 15).map(s => [s, { slug: s, referencePrice: null }]))
          : buildBatchMarketQuotesAdapter(targetCtx, hooks),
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
      const params = new URLSearchParams(window.location.search);
      if (
        params.get('ordisFloat') === '1' ||
        params.get('window') === 'ordis-float' ||
        window.location.pathname.includes('float')
      ) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return explicitSurface === 'floating' && typeof document === 'undefined';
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
  const normalizedName = normalizeCustomToolName(String(rawArgs.toolName ?? 'custom_draft_tool'));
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
  const watcherName = normalizeWatcherName(String(rawArgs.watcherName ?? 'watcher_draft'));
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
  } = params;

  const executeSandbox = async (req: {
    code: string;
    args?: Record<string, unknown>;
    timeoutCpuMs?: number;
  }) => {
    return executeAgentSandbox({
      code: req.code,
      args: req.args,
      ctx: liveCtx,
      timeoutCpuMs: req.timeoutCpuMs,
      batchMarketQuotes: buildBatchMarketQuotesAdapter(liveCtx, hooks),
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
          taintedByExternalData: false,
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
    }

    if (action === 'create_or_update_watcher') {
      const candidate = buildPendingWatcherCandidateSnapshot(raw, activeModelId);
      const triggerEvents = Array.isArray(raw.triggerEvents)
        ? (raw.triggerEvents as StandingWatcherEventKind[])
        : (['world_tick'] as StandingWatcherEventKind[]);
      const cases = Array.isArray(raw.verificationCases)
        ? (raw.verificationCases as ToolVerificationCase[])
        : [];
      let outcome: Awaited<ReturnType<typeof verifyAndSaveStandingWatcher>>;
      try {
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
    const candidate = buildPendingToolCandidateSnapshot(raw, activeModelId);
    const cases = Array.isArray(raw.verificationCases)
      ? (raw.verificationCases as ToolVerificationCase[])
      : [];
    let outcome: Awaited<ReturnType<typeof verifyAndSaveCustomTool>>;
    try {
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
      const snapshot = inFloat
        ? await requestMainWindowSemanticUiFromFloat({ kind: 'snapshot', maxControls: 100 }).catch(
            () =>
              captureSemanticUiSnapshot({
                activePage,
                activeSubView,
                accountScope,
                maxControls: 100,
              }),
          )
        : captureSemanticUiSnapshot({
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

    const interruptibility = await queryInterruptibilitySafe();
    const actRes = inFloat
      ? await requestMainWindowSemanticUiFromFloat({ kind: 'act', request: actReq }).catch(() =>
          executeSemanticUiAction(actReq, {
            accountScope,
            interruptibility,
            navigate: route => {
              void hooks?.navigateApp?.({
                page: route.page as AssistantAppPage,
                ...(route.view ? { view: route.view } : {}),
              });
            },
          }),
        )
      : await executeSemanticUiAction(actReq, {
          accountScope,
          interruptibility,
          navigate: route => {
            void hooks?.navigateApp?.({
              page: route.page as AssistantAppPage,
              ...(route.view ? { view: route.view } : {}),
            });
          },
        });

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
