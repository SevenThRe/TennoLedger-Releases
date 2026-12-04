import type { AssistantContext } from '../../assistantModel.ts';
import type { SandboxExecutionResult, SandboxRpcCallRecord } from './contractsModel.ts';
import {
  createEmptyResilienceContext,
  createInitialAuditTrace,
  createSameSourceSandboxApi,
  deepCloneValue,
  DEFAULT_SANDBOX_CPU_TIMEOUT_MS,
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
  maxMarketSlugs?: number;
  batchMarketQuotes?: (slugs: string[]) => Promise<Record<string, unknown>>;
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
  const maxMarketSlugs = params.maxMarketSlugs ?? MAX_SANDBOX_MARKET_SLUGS;

  const startWallMs = nowMs();
  let totalRpcWaitMs = 0;
  let inFlightRpcCount = 0;
  let rpcPauseStartedAtMs: number | null = null;
  const hostRpcRecords: SandboxRpcCallRecord[] = [];
  let finished = false;
  let watchdogTimer: ReturnType<typeof setTimeout> | null = null;

  const currentCpuElapsedMs = (): number => {
    const now = nowMs();
    const currentPause =
      rpcPauseStartedAtMs !== null ? Math.max(0, now - rpcPauseStartedAtMs) : 0;
    return Math.max(0, now - startWallMs - totalRpcWaitMs - currentPause);
  };

  return new Promise<SandboxExecutionResult>(resolve => {
    const finish = (result: SandboxExecutionResult) => {
      if (finished) return;
      finished = true;
      if (watchdogTimer !== null) {
        clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
      try {
        worker.terminate();
      } catch {
        // Ignore post-termination cleanup errors.
      }
      resolve(result);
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
        const totalMs = Math.max(0, nowMs() - startWallMs);
        const cpuMs = Math.max(0, totalMs - totalRpcWaitMs);
        const timeoutErr = new SandboxTimeoutError(timeoutCpuMs);
        const trace = createInitialAuditTrace(params.code);
        trace.cpuDurationMs = Math.round(cpuMs * 100) / 100;
        trace.totalDurationMs = Math.round(totalMs * 100) / 100;
        trace.rpcCalls = deepCloneValue(hostRpcRecords);
        finish({
          ok: false,
          error: {
            name: timeoutErr.name,
            message: timeoutErr.message,
          },
          trace,
        });
      }, Math.max(1, Math.ceil(remaining)));
    };

    const pauseWatchdogForRpc = () => {
      inFlightRpcCount += 1;
      if (inFlightRpcCount === 1) {
        rpcPauseStartedAtMs = nowMs();
        if (watchdogTimer !== null) {
          clearTimeout(watchdogTimer);
          watchdogTimer = null;
        }
      }
    };

    const resumeWatchdogAfterRpc = () => {
      if (inFlightRpcCount > 0) {
        inFlightRpcCount -= 1;
      }
      if (inFlightRpcCount === 0 && rpcPauseStartedAtMs !== null) {
        totalRpcWaitMs += Math.max(0, nowMs() - rpcPauseStartedAtMs);
        rpcPauseStartedAtMs = null;
        armWatchdog();
      }
    };

    worker.addEventListener('message', event => {
      const msg = event?.data;
      if (!msg || typeof msg !== 'object' || msg.runId !== runId) return;

      if (msg.kind === 'sandbox_result') {
        finish(msg.result);
        return;
      }

      if (msg.kind === 'sandbox_rpc_request' && msg.method === 'market.batchQuotes') {
        pauseWatchdogForRpc();
        const rpcStart = nowMs();
        const provider = params.batchMarketQuotes
          ? params.batchMarketQuotes(msg.slugs)
          : Promise.resolve(resolveFallbackMarketQuotes(params.ctx, msg.slugs));

        void provider
          .then(payload => {
            const dur = Math.max(0, nowMs() - rpcStart);
            hostRpcRecords.push({
              method: 'market.batchQuotes',
              durationMs: Math.round(dur * 100) / 100,
              ok: true,
              detail: `${msg.slugs.length} slug(s)`,
            });
            resumeWatchdogAfterRpc();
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
            const dur = Math.max(0, nowMs() - rpcStart);
            const message = err instanceof Error ? err.message : String(err);
            hostRpcRecords.push({
              method: 'market.batchQuotes',
              durationMs: Math.round(dur * 100) / 100,
              ok: false,
              detail: message,
            });
            resumeWatchdogAfterRpc();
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

    armWatchdog();
    worker.postMessage({
      kind: 'sandbox_run',
      runId,
      code: params.code,
      args: params.args,
      ctx: params.ctx,
      timeoutCpuMs,
      maxMarketSlugs,
    });
  });
}

export async function executeAgentSandbox(
  params: ExecuteAgentSandboxParams,
): Promise<SandboxExecutionResult> {
  const code = typeof params.code === 'string' ? params.code : '';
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
    maxMarketSlugs: params.maxMarketSlugs,
    batchMarketQuotes: params.batchMarketQuotes,
  });
}
