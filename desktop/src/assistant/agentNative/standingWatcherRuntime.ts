import { emit, listen } from '@tauri-apps/api/event';
import { native } from '../../api.ts';
import {
  ORDIS_AGENT_NATIVE_EVENTS,
  ORDIS_AGENT_NATIVE_SDK_VERSION,
  type OrdisStandingWatcherRecord,
  type StandingWatcherEvaluationValue,
  type StandingWatcherEventKind,
} from './contractsModel.ts';
import {
  MAX_SANDBOX_CODE_LENGTH,
  MIN_STANDING_WATCHER_COOLDOWN_MS,
  createEmptySandboxTrace,
  scanForbiddenSandboxConstructs,
  validateStandingWatcherEvaluationShape,
  validateStandingWatcherTriggerEvents,
  type SandboxExecutorFn,
} from './toolForgeModel.ts';
import {
  getDefaultSandboxExecutor,
  listStandingWatchers,
  recordStandingWatcherEvaluation,
  type ToolForgeRuntimeAdapter,
} from './toolForgeRuntime.ts';

export const DEFAULT_WATCHER_DEBOUNCE_MS = 250;

export const CLIENT_EVENT_TO_WATCHER_KIND: Readonly<Record<string, StandingWatcherEventKind>> = {
  world_tick: 'world_tick',
  'world-updated': 'world_tick',
  inventory_sync: 'inventory_sync',
  'myframe-collection-updated': 'inventory_sync',
  'collection-updated': 'inventory_sync',
  market_tick: 'market_tick',
  'market-prices-updated': 'market_tick',
  'market-orders-updated': 'market_tick',
  ledger_sync: 'ledger_sync',
  'trades-updated': 'ledger_sync',
  'ledger-updated': 'ledger_sync',
  arbitration_tick: 'arbitration_tick',
  'arbitration-updated': 'arbitration_tick',
};

const NATIVE_TAURI_WATCHER_EVENTS: readonly string[] = [
  'world_tick',
  'world-updated',
  'inventory_sync',
  'collection-updated',
  'market_tick',
  'market-prices-updated',
  'market-orders-updated',
  'ledger_sync',
  'ledger-updated',
  'arbitration_tick',
  'arbitration-updated',
];

export type StandingWatcherFiredPayload = {
  watcher: OrdisStandingWatcherRecord;
  evaluation: StandingWatcherEvaluationValue;
  firedAtMs: number;
  eventKind: StandingWatcherEventKind;
};

export type StandingWatcherTickSummary = {
  eventKind: StandingWatcherEventKind;
  evaluatedCount: number;
  skippedNonMatchingCount: number;
  skippedCooldownCount: number;
  failedCount: number;
  fired: StandingWatcherFiredPayload[];
};

export type MinimalDomEventTarget = {
  addEventListener: (type: string, listener: (evt: Event) => void) => void;
  removeEventListener: (type: string, listener: (evt: Event) => void) => void;
  dispatchEvent: (evt: Event) => boolean;
};

export type StandingWatcherLoopOptions = {
  accountScope?: string | null | (() => string | null | undefined);
  debounceMs?: number;
  now?: () => number;
  sandboxExecutor?: SandboxExecutorFn;
  adapter?: ToolForgeRuntimeAdapter;
  eventTarget?: MinimalDomEventTarget | null;
  onWatcherFired?: (payload: StandingWatcherFiredPayload) => void;
};

export type StandingWatcherLoopController = {
  start: () => void;
  stop: () => void;
  isRunning: () => boolean;
  triggerEvent: (
    eventKind: StandingWatcherEventKind,
    eventDetail?: unknown,
    nowMsOverride?: number,
  ) => Promise<StandingWatcherTickSummary>;
  flushPending: () => Promise<StandingWatcherTickSummary[]>;
};

function resolveScopeValue(
  scopeOpt?: string | null | (() => string | null | undefined),
): string | null | undefined {
  if (typeof scopeOpt === 'function') {
    return scopeOpt();
  }
  return scopeOpt;
}

function resolveExecutor(
  explicit?: SandboxExecutorFn,
  adapter?: ToolForgeRuntimeAdapter,
): SandboxExecutorFn {
  if (explicit) return explicit;
  if (adapter?.sandboxExecutor) return adapter.sandboxExecutor;
  const globalExec = getDefaultSandboxExecutor();
  if (globalExec) return globalExec;
  return async ({ code }) => ({
    ok: false,
    error: {
      name: 'SandboxUnavailableError',
      message: 'No SandboxExecutorFn configured for standing watchers.',
    },
    trace: createEmptySandboxTrace(code),
  });
}

function resolveDomEventTarget(
  explicit?: MinimalDomEventTarget | null,
): MinimalDomEventTarget | null {
  if (explicit !== undefined) return explicit;
  if (
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function' &&
    typeof window.removeEventListener === 'function' &&
    typeof window.dispatchEvent === 'function'
  ) {
    return window;
  }
  return null;
}

function buildTriggerSummaryText(
  watcher: OrdisStandingWatcherRecord,
  evaluation: StandingWatcherEvaluationValue,
): string {
  return (
    evaluation.summaryZh?.trim() ||
    evaluation.summaryEn?.trim() ||
    evaluation.titleZh?.trim() ||
    evaluation.titleEn?.trim() ||
    watcher.titleZh ||
    watcher.titleEn
  ).slice(0, 300);
}

function emitWatcherFiredEvent(
  payload: StandingWatcherFiredPayload,
  domTarget: MinimalDomEventTarget | null,
  adapter?: ToolForgeRuntimeAdapter,
  onWatcherFired?: (payload: StandingWatcherFiredPayload) => void,
): void {
  if (domTarget && typeof CustomEvent === 'function') {
    try {
      domTarget.dispatchEvent(
        new CustomEvent(ORDIS_AGENT_NATIVE_EVENTS.standingWatcherFired, {
          detail: payload,
        }),
      );
    } catch {
      // Ignore synthetic target errors in headless environments.
    }
  }
  const isNative = adapter?.forceNative ?? native;
  if (isNative) {
    const emitFn = adapter?.emitImpl ?? ((ev: string, data?: unknown) => emit(ev, data));
    void emitFn(ORDIS_AGENT_NATIVE_EVENTS.standingWatcherFired, payload).catch(() => {});
  }
  if (onWatcherFired) {
    onWatcherFired(payload);
  }
}

export async function evaluateStandingWatchersForEvent(params: {
  eventKind: StandingWatcherEventKind;
  eventDetail?: unknown;
  accountScope?: string | null;
  nowMs?: number;
  lastFiredByWatcherId?: Map<string, number>;
  inFlightWatcherIds?: Set<string>;
  sandboxExecutor?: SandboxExecutorFn;
  adapter?: ToolForgeRuntimeAdapter;
  eventTarget?: MinimalDomEventTarget | null;
  onWatcherFired?: (payload: StandingWatcherFiredPayload) => void;
}): Promise<StandingWatcherTickSummary> {
  const nowMs = params.nowMs ?? Date.now();
  const executor = resolveExecutor(params.sandboxExecutor, params.adapter);
  const domTarget = resolveDomEventTarget(params.eventTarget);
  const watchers = await listStandingWatchers({
    accountScope: params.accountScope,
    onlyActiveVerified: true,
    adapter: params.adapter,
  });

  let evaluatedCount = 0;
  let skippedNonMatchingCount = 0;
  let skippedCooldownCount = 0;
  let failedCount = 0;
  const fired: StandingWatcherFiredPayload[] = [];

  for (const watcher of watchers) {
    const eventsCheck = validateStandingWatcherTriggerEvents(watcher.triggerEventsJson);
    if (!eventsCheck.ok || !eventsCheck.events.includes(params.eventKind)) {
      skippedNonMatchingCount += 1;
      continue;
    }

    if (params.inFlightWatcherIds?.has(watcher.id)) {
      continue;
    }

    const effectiveCooldownMs = Math.max(
      MIN_STANDING_WATCHER_COOLDOWN_MS,
      watcher.cooldownMs,
    );
    const inMemLastFired = params.lastFiredByWatcherId?.get(watcher.id) ?? 0;
    const lastFiredMs = Math.max(watcher.lastTriggeredAtMs || 0, inMemLastFired);
    if (lastFiredMs > 0 && nowMs - lastFiredMs < effectiveCooldownMs) {
      skippedCooldownCount += 1;
      continue;
    }

    let countedFailure = false;
    params.inFlightWatcherIds?.add(watcher.id);
    try {
      evaluatedCount += 1;
      if (
        watcher.sdkVersion !== ORDIS_AGENT_NATIVE_SDK_VERSION ||
        watcher.conditionCode.length > MAX_SANDBOX_CODE_LENGTH
      ) {
        failedCount += 1;
        countedFailure = true;
        await recordStandingWatcherEvaluation({
          accountScope: params.accountScope,
          id: watcher.id,
          evaluatedAtMs: nowMs,
          triggered: false,
          adapter: params.adapter,
        });
        continue;
      }
      const forbiddenHits = scanForbiddenSandboxConstructs(watcher.conditionCode);
      if (forbiddenHits.length > 0) {
        failedCount += 1;
        countedFailure = true;
        await recordStandingWatcherEvaluation({
          accountScope: params.accountScope,
          id: watcher.id,
          evaluatedAtMs: nowMs,
          triggered: false,
          adapter: params.adapter,
        });
        continue;
      }
      const scopeStr = (params.accountScope ?? watcher.accountScope ?? '').trim() || 'default';
      const execResult = await executor({
        code: watcher.conditionCode,
        args: {
          eventKind: params.eventKind,
          eventDetail: params.eventDetail ?? null,
          nowMs,
        },
        environment: 'live_context',
        accountScope: scopeStr,
        eventKind: params.eventKind,
      });

      if (!execResult.ok) {
        failedCount += 1;
        countedFailure = true;
        await recordStandingWatcherEvaluation({
          accountScope: params.accountScope,
          id: watcher.id,
          evaluatedAtMs: nowMs,
          triggered: false,
          adapter: params.adapter,
        });
        continue;
      }

      const shapeCheck = validateStandingWatcherEvaluationShape(execResult.value);
      if (!shapeCheck.ok) {
        failedCount += 1;
        countedFailure = true;
        await recordStandingWatcherEvaluation({
          accountScope: params.accountScope,
          id: watcher.id,
          evaluatedAtMs: nowMs,
          triggered: false,
          adapter: params.adapter,
        });
        continue;
      }

      const evaluation = shapeCheck.evaluation;
      if (!evaluation.matched) {
        await recordStandingWatcherEvaluation({
          accountScope: params.accountScope,
          id: watcher.id,
          evaluatedAtMs: nowMs,
          triggered: false,
          adapter: params.adapter,
        });
        continue;
      }

      const summaryText = buildTriggerSummaryText(watcher, evaluation);
      const updatedRecord = await recordStandingWatcherEvaluation({
        accountScope: params.accountScope,
        id: watcher.id,
        evaluatedAtMs: nowMs,
        triggered: true,
        triggeredAtMs: nowMs,
        triggerSummary: summaryText,
        adapter: params.adapter,
      });
      params.lastFiredByWatcherId?.set(watcher.id, nowMs);

      const payload: StandingWatcherFiredPayload = {
        watcher: updatedRecord ?? {
          ...watcher,
          lastEvaluatedAtMs: nowMs,
          lastTriggeredAtMs: nowMs,
          lastTriggerSummary: summaryText,
          updatedAtMs: nowMs,
        },
        evaluation,
        firedAtMs: nowMs,
        eventKind: params.eventKind,
      };
      fired.push(payload);
      emitWatcherFiredEvent(payload, domTarget, params.adapter, params.onWatcherFired);
    } catch {
      if (!countedFailure) {
        failedCount += 1;
      }
    } finally {
      params.inFlightWatcherIds?.delete(watcher.id);
    }
  }

  return {
    eventKind: params.eventKind,
    evaluatedCount,
    skippedNonMatchingCount,
    skippedCooldownCount,
    failedCount,
    fired,
  };
}

export function createStandingWatcherLoop(
  options?: StandingWatcherLoopOptions,
): StandingWatcherLoopController {
  const debounceMs = Math.max(0, options?.debounceMs ?? DEFAULT_WATCHER_DEBOUNCE_MS);
  const nowFn = options?.now ?? (() => Date.now());
  const lastFiredByWatcherId = new Map<string, number>();
  const inFlightWatcherIds = new Set<string>();
  const pendingTimers = new Map<StandingWatcherEventKind, ReturnType<typeof setTimeout>>();
  const pendingDetails = new Map<StandingWatcherEventKind, unknown>();
  const activeRuns = new Set<Promise<StandingWatcherTickSummary>>();

  let running = false;
  let domCleanups: Array<() => void> = [];
  let nativeUnlisteners: Array<Promise<() => void>> = [];

  const runImmediate = (
    eventKind: StandingWatcherEventKind,
    eventDetail?: unknown,
    nowMsOverride?: number,
  ): Promise<StandingWatcherTickSummary> => {
    const p = evaluateStandingWatchersForEvent({
      eventKind,
      eventDetail,
      accountScope: resolveScopeValue(options?.accountScope),
      nowMs: nowMsOverride ?? nowFn(),
      lastFiredByWatcherId,
      inFlightWatcherIds,
      sandboxExecutor: options?.sandboxExecutor,
      adapter: options?.adapter,
      eventTarget: options?.eventTarget,
      onWatcherFired: options?.onWatcherFired,
    }).finally(() => {
      activeRuns.delete(p);
    });
    activeRuns.add(p);
    return p;
  };

  const scheduleDebounced = (eventKind: StandingWatcherEventKind, detail?: unknown): void => {
    if (!running) return;
    pendingDetails.set(eventKind, detail);
    const prevTimer = pendingTimers.get(eventKind);
    if (prevTimer !== undefined) {
      clearTimeout(prevTimer);
    }
    const timer = setTimeout(() => {
      pendingTimers.delete(eventKind);
      const latestDetail = pendingDetails.get(eventKind);
      pendingDetails.delete(eventKind);
      if (!running) return;
      void runImmediate(eventKind, latestDetail).catch(() => {});
    }, debounceMs);
    pendingTimers.set(eventKind, timer);
  };

  return {
    start() {
      if (running) return;
      running = true;
      const domTarget = resolveDomEventTarget(options?.eventTarget);
      if (domTarget) {
        for (const [clientEventName, mappedKind] of Object.entries(CLIENT_EVENT_TO_WATCHER_KIND)) {
          const handler = (evt: Event) => {
            const detail = (evt as CustomEvent<unknown>).detail;
            scheduleDebounced(mappedKind, detail);
          };
          domTarget.addEventListener(clientEventName, handler);
          domCleanups.push(() => domTarget.removeEventListener(clientEventName, handler));
        }
      }
      const isNative = options?.adapter?.forceNative ?? native;
      if (isNative && native) {
        for (const nativeEventName of NATIVE_TAURI_WATCHER_EVENTS) {
          const mappedKind = CLIENT_EVENT_TO_WATCHER_KIND[nativeEventName];
          if (!mappedKind) continue;
          const unlistenPromise = listen<unknown>(nativeEventName, evt => {
            if (!running) return;
            scheduleDebounced(mappedKind, evt.payload);
          });
          nativeUnlisteners.push(unlistenPromise);
        }
      }
    },

    stop() {
      if (!running) return;
      running = false;
      for (const timer of pendingTimers.values()) {
        clearTimeout(timer);
      }
      pendingTimers.clear();
      pendingDetails.clear();
      for (const cleanup of domCleanups) {
        cleanup();
      }
      domCleanups = [];
      for (const p of nativeUnlisteners) {
        void p.then(fn => fn()).catch(() => {});
      }
      nativeUnlisteners = [];
    },

    isRunning() {
      return running;
    },

    triggerEvent(eventKind, eventDetail, nowMsOverride) {
      return runImmediate(eventKind, eventDetail, nowMsOverride);
    },

    async flushPending() {
      const kindsToFlush = [...pendingTimers.keys()];
      const results: StandingWatcherTickSummary[] = [];
      for (const kind of kindsToFlush) {
        const timer = pendingTimers.get(kind);
        if (timer !== undefined) clearTimeout(timer);
        pendingTimers.delete(kind);
        const detail = pendingDetails.get(kind);
        pendingDetails.delete(kind);
        results.push(await runImmediate(kind, detail));
      }
      if (activeRuns.size > 0) {
        await Promise.allSettled([...activeRuns]);
      }
      return results;
    },
  };
}
