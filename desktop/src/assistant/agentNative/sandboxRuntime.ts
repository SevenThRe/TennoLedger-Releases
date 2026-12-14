import type { AssistantContext } from '../../assistantModel.ts';
import type { SandboxExecutionResult, SandboxRpcCallRecord } from './contractsModel.ts';
import {
  createEmptyResilienceContext,
  createInitialAuditTrace,
  createSameSourceSandboxApi,
  deepCloneValue,
  DEFAULT_SANDBOX_CPU_TIMEOUT_MS,
  DEFAULT_SANDBOX_MAX_WALL_MS,
  DEFAULT_SANDBOX_RPC_TIMEOUT_MS,
  inspectSandboxCodeSafety,
  MAX_SANDBOX_MARKET_SLUGS,
  SANDBOX_SDK_DTS_SPEC,
} from './sandboxModel.ts';
import {
  evaluateSandboxLocally,
  SandboxIsolationUnavailableError,
  SandboxSecurityViolationError,
  SandboxTimeoutError,
  type SandboxHostToWorkerMessage,
  type SandboxWorkerToHostMessage,
} from './sandboxWorker.ts';

export {
  createEmptyResilienceContext,
  createSameSourceSandboxApi,
  DEFAULT_SANDBOX_CPU_TIMEOUT_MS,
  DEFAULT_SANDBOX_MAX_WALL_MS,
  DEFAULT_SANDBOX_RPC_TIMEOUT_MS,
  inspectSandboxCodeSafety,
  MAX_SANDBOX_MARKET_SLUGS,
  SANDBOX_SDK_DTS_SPEC,
};

export type SandboxWorkerClientLike = {
  postMessage: (message: SandboxHostToWorkerMessage) => void;
  terminate: () => void;
  addEventListener: {
    (type: 'message', listener: (event: { data: SandboxWorkerToHostMessage }) => void): void;
    (type: 'error', listener: (event: { message?: string; error?: unknown }) => void): void;
    (type: 'messageerror', listener: () => void): void;
  };
};

export type ExecuteAgentSandboxParams = {
  code: string;
  args?: Record<string, unknown>;
  ctx: AssistantContext;
  timeoutCpuMs?: number;
  rpcTimeoutMs?: number;
  maxWallTimeoutMs?: number;
  abortSignal?: AbortSignal;
  maxMarketSlugs?: number;
  batchMarketQuotes?: (slugs: string[], signal?: AbortSignal) => Promise<Record<string, unknown>>;
  preferInProcess?: boolean;
  workerFactory?: () => SandboxWorkerClientLike;
};

let workerRunSequence = 0;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function resolveFallbackMarketQuotes(
  ctx: AssistantContext,
  slugs: readonly string[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const slug of slugs) {
    const unitPrice = ctx.marketPrices?.[slug] ?? null;
    result[slug] = { slug, unitPrice };
  }
  return result;
}

async function executeInWorkerClient(
  worker: SandboxWorkerClientLike,
  params: ExecuteAgentSandboxParams,
  startupGraceMs: number,
): Promise<SandboxExecutionResult> {
  workerRunSequence += 1;
  const runId = `ordis-sbx-${workerRunSequence}-${Date.now()}`;
  const timeoutCpuMs =
    typeof params.timeoutCpuMs === 'number' &&
    Number.isFinite(params.timeoutCpuMs) &&
    params.timeoutCpuMs > 0
      ? params.timeoutCpuMs
      : DEFAULT_SANDBOX_CPU_TIMEOUT_MS;
  const rpcTimeoutMs =
    typeof params.rpcTimeoutMs === 'number' &&
    Number.isFinite(params.rpcTimeoutMs) &&
    params.rpcTimeoutMs > 0
      ? params.rpcTimeoutMs
      : DEFAULT_SANDBOX_RPC_TIMEOUT_MS;
  const maxWallTimeoutMs =
    typeof params.maxWallTimeoutMs === 'number' &&
    Number.isFinite(params.maxWallTimeoutMs) &&
    params.maxWallTimeoutMs > 0
      ? params.maxWallTimeoutMs
      : Math.max(DEFAULT_SANDBOX_MAX_WALL_MS, timeoutCpuMs + startupGraceMs + rpcTimeoutMs);
  const maxMarketSlugs = params.maxMarketSlugs ?? MAX_SANDBOX_MARKET_SLUGS;

  const startWallMs = nowMs();
  let totalRpcWaitMs = 0;
  let inFlightRpcCount = 0;
  let rpcPauseStartedAtMs: number | null = null;
  const hostRpcRecords: SandboxRpcCallRecord[] = [];
  const hostRequestedSlugs = new Set<string>();
  const maxMarketBatchCalls = Math.max(4, maxMarketSlugs);
  let hostBatchCalls = 0;
  const activeRpcDeadlines = new Map<string, number>();
  const activeRpcControllers = new Set<AbortController>();
  let finished = false;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
  let rpcLeaseTimer: ReturnType<typeof setTimeout> | null = null;
  let wallCeilingTimer: ReturnType<typeof setTimeout> | null = null;

  const currentCpuElapsedMs = (): number => {
    const now = nowMs();
    const currentPause =
      rpcPauseStartedAtMs !== null ? Math.max(0, now - rpcPauseStartedAtMs) : 0;
    return Math.max(0, now - startWallMs - totalRpcWaitMs - currentPause);
  };

  return new Promise<SandboxExecutionResult>(resolve => {
    const buildTimeoutFailure = (name: string, message: string): SandboxExecutionResult => {
      const totalMs = Math.max(0, nowMs() - startWallMs);
      const currentPause =
        rpcPauseStartedAtMs !== null ? Math.max(0, nowMs() - rpcPauseStartedAtMs) : 0;
      const cpuMs = Math.max(0, totalMs - totalRpcWaitMs - currentPause);
      const trace = createInitialAuditTrace(params.code);
      trace.cpuDurationMs = Math.round(cpuMs * 100) / 100;
      trace.totalDurationMs = Math.round(totalMs * 100) / 100;
      trace.rpcCalls = deepCloneValue(hostRpcRecords);
      return {
        ok: false,
        error: { name, message },
        trace,
      };
    };

    const onAbort = () => {
      finish(buildTimeoutFailure('AbortError', 'Sandbox execution aborted'));
    };

    const finish = (result: SandboxExecutionResult) => {
      if (finished) return;
      finished = true;
      if (watchdogTimer !== null) {
        clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
      if (rpcLeaseTimer !== null) {
        clearTimeout(rpcLeaseTimer);
        rpcLeaseTimer = null;
      }
      if (wallCeilingTimer !== null) {
        clearTimeout(wallCeilingTimer);
        wallCeilingTimer = null;
      }
      for (const ctrl of activeRpcControllers) {
        ctrl.abort();
      }
      activeRpcControllers.clear();
      activeRpcDeadlines.clear();
      params.abortSignal?.removeEventListener('abort', onAbort);
      try {
        worker.terminate();
      } catch {
        // Ignore post-termination cleanup errors.
      }
      resolve(result);
    };

    const armRpcLeaseTimer = () => {
      if (rpcLeaseTimer !== null) {
        clearTimeout(rpcLeaseTimer);
        rpcLeaseTimer = null;
      }
      if (finished || activeRpcDeadlines.size === 0) return;
      let earliestDeadline = Number.POSITIVE_INFINITY;
      for (const deadline of activeRpcDeadlines.values()) {
        if (deadline < earliestDeadline) earliestDeadline = deadline;
      }
      const remaining = earliestDeadline - nowMs();
      if (remaining <= 0) {
        const timeoutErr = new SandboxTimeoutError(
          rpcTimeoutMs,
          `Sandbox RPC exceeded ${rpcTimeoutMs}ms wall-clock lease`,
        );
        finish(buildTimeoutFailure(timeoutErr.name, timeoutErr.message));
        return;
      }
      rpcLeaseTimer = setTimeout(() => {
        rpcLeaseTimer = null;
        if (finished || activeRpcDeadlines.size === 0) return;
        const timeoutErr = new SandboxTimeoutError(
          rpcTimeoutMs,
          `Sandbox RPC exceeded ${rpcTimeoutMs}ms wall-clock lease`,
        );
        finish(buildTimeoutFailure(timeoutErr.name, timeoutErr.message));
      }, Math.max(1, Math.ceil(remaining)));
    };

    const armWallCeilingTimer = () => {
      if (finished || wallCeilingTimer !== null) return;
      wallCeilingTimer = setTimeout(() => {
        wallCeilingTimer = null;
        if (finished) return;
        const timeoutErr = new SandboxTimeoutError(
          maxWallTimeoutMs,
          `Sandbox total execution exceeded ${maxWallTimeoutMs}ms wall-clock ceiling`,
        );
        finish(buildTimeoutFailure(timeoutErr.name, timeoutErr.message));
      }, Math.max(1, Math.ceil(maxWallTimeoutMs)));
    };

    const armWatchdog = () => {
      if (finished || inFlightRpcCount > 0) return;
      if (watchdogTimer !== null) {
        clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
      const budgetWithGrace = timeoutCpuMs + startupGraceMs;
      const remaining = budgetWithGrace - currentCpuElapsedMs();
      watchdogTimer = setTimeout(() => {
        watchdogTimer = null;
        if (finished || inFlightRpcCount > 0) return;
        const timeoutErr = new SandboxTimeoutError(timeoutCpuMs);
        finish(buildTimeoutFailure(timeoutErr.name, timeoutErr.message));
      }, Math.max(1, Math.ceil(remaining)));
    };

    const pauseWatchdogForRpc = (callId: string) => {
      inFlightRpcCount += 1;
      activeRpcDeadlines.set(callId, nowMs() + rpcTimeoutMs);
      if (inFlightRpcCount === 1) {
        rpcPauseStartedAtMs = nowMs();
        if (watchdogTimer !== null) {
          clearTimeout(watchdogTimer);
          watchdogTimer = null;
        }
      }
      armRpcLeaseTimer();
    };

    const resumeWatchdogAfterRpc = (callId: string) => {
      activeRpcDeadlines.delete(callId);
      if (inFlightRpcCount > 0) {
        inFlightRpcCount -= 1;
      }
      if (inFlightRpcCount === 0 && rpcPauseStartedAtMs !== null) {
        totalRpcWaitMs += Math.max(0, nowMs() - rpcPauseStartedAtMs);
        rpcPauseStartedAtMs = null;
        if (rpcLeaseTimer !== null) {
          clearTimeout(rpcLeaseTimer);
          rpcLeaseTimer = null;
        }
        armWatchdog();
      } else {
        armRpcLeaseTimer();
      }
    };

    if (params.abortSignal?.aborted) {
      finish(buildTimeoutFailure('AbortError', 'Sandbox execution aborted'));
      return;
    }
    params.abortSignal?.addEventListener('abort', onAbort, { once: true });

    worker.addEventListener('message', event => {
      const msg = event?.data;
      if (!msg || typeof msg !== 'object' || msg.runId !== runId) return;

      if (msg.kind === 'sandbox_result') {
        finish(msg.result);
        return;
      }

      if (msg.kind === 'sandbox_rpc_request' && msg.method === 'market.batchQuotes') {
        if (typeof msg.callId !== 'string' || !msg.callId.trim() || activeRpcDeadlines.has(msg.callId)) {
          return;
        }
        const rejectHostRpc = (reason: string) => {
          if (finished) return;
          hostRpcRecords.push({
            method: 'market.batchQuotes',
            durationMs: 0,
            ok: false,
            detail: reason,
          });
          worker.postMessage({
            kind: 'sandbox_rpc_response',
            runId,
            callId: msg.callId,
            ok: false,
            error: reason,
          });
        };
        if (!Array.isArray(msg.slugs)) {
          rejectHostRpc('market.batchQuotes expects an array of slug strings');
          return;
        }
        const normalizedSlugs: string[] = [];
        const callSet = new Set<string>();
        for (const raw of msg.slugs) {
          if (typeof raw !== 'string') continue;
          const clean = raw.trim().toLowerCase();
          if (!clean || callSet.has(clean)) continue;
          callSet.add(clean);
          normalizedSlugs.push(clean);
        }
        const projectedTotal = new Set([...hostRequestedSlugs, ...normalizedSlugs]).size;
        if (normalizedSlugs.length > maxMarketSlugs || projectedTotal > maxMarketSlugs) {
          rejectHostRpc(
            `Market batch quote cap exceeded: requested ${projectedTotal} unique slugs (max ${maxMarketSlugs} per execution)`,
          );
          return;
        }
        if (hostBatchCalls >= maxMarketBatchCalls) {
          rejectHostRpc(
            `Market batch quote call cap exceeded (max ${maxMarketBatchCalls} live calls per execution)`,
          );
          return;
        }
        hostBatchCalls += 1;
        for (const slug of normalizedSlugs) {
          hostRequestedSlugs.add(slug);
        }

        const rpcCtrl = new AbortController();
        activeRpcControllers.add(rpcCtrl);
        pauseWatchdogForRpc(msg.callId);
        const rpcStart = nowMs();
        const provider = params.batchMarketQuotes
          ? params.batchMarketQuotes(normalizedSlugs, rpcCtrl.signal)
          : Promise.resolve(resolveFallbackMarketQuotes(params.ctx, normalizedSlugs));

        void provider
          .then(payload => {
            activeRpcControllers.delete(rpcCtrl);
            if (finished) return;
            const dur = Math.max(0, nowMs() - rpcStart);
            hostRpcRecords.push({
              method: 'market.batchQuotes',
              durationMs: Math.round(dur * 100) / 100,
              ok: true,
              detail: `${normalizedSlugs.length} slug(s)`,
            });
            resumeWatchdogAfterRpc(msg.callId);
            if (!finished) {
              worker.postMessage({
                kind: 'sandbox_rpc_response',
                runId,
                callId: msg.callId,
                ok: true,
                payload: deepCloneValue(payload),
              });
            }
          })
          .catch(err => {
            activeRpcControllers.delete(rpcCtrl);
            if (finished) return;
            const dur = Math.max(0, nowMs() - rpcStart);
            const message = err instanceof Error ? err.message : String(err);
            hostRpcRecords.push({
              method: 'market.batchQuotes',
              durationMs: Math.round(dur * 100) / 100,
              ok: false,
              detail: message,
            });
            resumeWatchdogAfterRpc(msg.callId);
            if (!finished) {
              worker.postMessage({
                kind: 'sandbox_rpc_response',
                runId,
                callId: msg.callId,
                ok: false,
                error: message,
              });
            }
          });
      }
    });

    worker.addEventListener('error', event => {
      const totalMs = Math.max(0, nowMs() - startWallMs);
      const cpuMs = Math.max(0, totalMs - totalRpcWaitMs);
      const trace = createInitialAuditTrace(params.code);
      trace.cpuDurationMs = Math.round(cpuMs * 100) / 100;
      trace.totalDurationMs = Math.round(totalMs * 100) / 100;
      trace.rpcCalls = deepCloneValue(hostRpcRecords);
      finish({
        ok: false,
        error: {
          name: 'WorkerRuntimeError',
          message: event?.message || 'Sandbox Web Worker crashed unexpectedly',
        },
        trace,
      });
    });

    worker.addEventListener('messageerror', () => {
      const totalMs = Math.max(0, nowMs() - startWallMs);
      const cpuMs = Math.max(0, totalMs - totalRpcWaitMs);
      const trace = createInitialAuditTrace(params.code);
      trace.cpuDurationMs = Math.round(cpuMs * 100) / 100;
      trace.totalDurationMs = Math.round(totalMs * 100) / 100;
      trace.rpcCalls = deepCloneValue(hostRpcRecords);
      finish({
        ok: false,
        error: {
          name: 'DataCloneError',
          message: 'Sandbox result could not be structured-cloned across Worker boundary',
        },
        trace,
      });
    });

    armWallCeilingTimer();
    armWatchdog();
    worker.postMessage({
      kind: 'sandbox_run',
      runId,
      code: params.code,
      args: params.args,
      ctx: params.ctx,
      timeoutCpuMs,
      rpcTimeoutMs,
      maxWallTimeoutMs,
      maxMarketSlugs,
    });
  });
}

export async function executeAgentSandbox(
  params: ExecuteAgentSandboxParams,
): Promise<SandboxExecutionResult> {
  const code = typeof params.code === 'string' ? params.code : '';
  if (params.abortSignal?.aborted) {
    return {
      ok: false,
      error: {
        name: 'AbortError',
        message: 'Sandbox execution aborted',
      },
      trace: createInitialAuditTrace(code),
    };
  }
  const safety = inspectSandboxCodeSafety(code);
  if (!safety.ok) {
    const err = new SandboxSecurityViolationError(safety.violations);
    return {
      ok: false,
      error: {
        name: err.name,
        message: err.message,
      },
      trace: createInitialAuditTrace(code),
    };
  }

  if (params.workerFactory && !params.preferInProcess) {
    let customWorker: SandboxWorkerClientLike | null = null;
    try {
      customWorker = params.workerFactory();
    } catch (workerErr) {
      if (typeof window !== 'undefined') {
        const err = new SandboxIsolationUnavailableError(
          `Failed to initialize sandbox Web Worker: ${
            workerErr instanceof Error ? workerErr.message : String(workerErr)
          }`,
        );
        return {
          ok: false,
          error: {
            name: err.name,
            message: err.message,
          },
          trace: createInitialAuditTrace(code),
        };
      }
      throw workerErr;
    }
    return executeInWorkerClient(customWorker, params, 25);
  }

  if (!params.preferInProcess && typeof Worker !== 'undefined') {
    let browserWorker: SandboxWorkerClientLike | null = null;
    try {
      browserWorker = new Worker(new URL('./sandboxWorker.ts', import.meta.url), {
        type: 'module',
      }) as unknown as SandboxWorkerClientLike;
    } catch {
      browserWorker = null;
    }
    if (browserWorker) {
      return executeInWorkerClient(browserWorker, params, 150);
    }
  }

  if (typeof window !== 'undefined') {
    const err = new SandboxIsolationUnavailableError();
    return {
      ok: false,
      error: {
        name: err.name,
        message: err.message,
      },
      trace: createInitialAuditTrace(code),
    };
  }

  return evaluateSandboxLocally({
    code: params.code,
    args: params.args,
    ctx: params.ctx,
    timeoutCpuMs: params.timeoutCpuMs,
    rpcTimeoutMs: params.rpcTimeoutMs,
    maxWallTimeoutMs: params.maxWallTimeoutMs,
    abortSignal: params.abortSignal,
    maxMarketSlugs: params.maxMarketSlugs,
    batchMarketQuotes: params.batchMarketQuotes,
  });
}
