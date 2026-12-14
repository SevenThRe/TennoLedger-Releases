import type { AssistantContext } from '../../assistantModel.ts';
import type { SandboxExecutionResult } from './contractsModel.ts';
import {
  createInitialAuditTrace,
  createSameSourceSandboxApi,
  deepCloneValue,
  DEFAULT_SANDBOX_CPU_TIMEOUT_MS,
  DEFAULT_SANDBOX_MAX_WALL_MS,
  DEFAULT_SANDBOX_RPC_TIMEOUT_MS,
  extractSandboxErrorDetail,
  inspectSandboxCodeSafety,
  lockSandboxConstructorChains,
  MAX_SANDBOX_MARKET_SLUGS,
} from './sandboxModel.ts';

export type SandboxWorkerRunRequest = {
  kind: 'sandbox_run';
  runId: string;
  code: string;
  args?: Record<string, unknown>;
  ctx: AssistantContext;
  timeoutCpuMs?: number;
  rpcTimeoutMs?: number;
  maxWallTimeoutMs?: number;
  maxMarketSlugs?: number;
};

export type SandboxWorkerRpcResponse = {
  kind: 'sandbox_rpc_response';
  runId: string;
  callId: string;
  ok: boolean;
  payload?: Record<string, unknown>;
  error?: string;
};

export type SandboxHostToWorkerMessage = SandboxWorkerRunRequest | SandboxWorkerRpcResponse;

export type SandboxWorkerRpcRequest = {
  kind: 'sandbox_rpc_request';
  runId: string;
  callId: string;
  method: 'market.batchQuotes';
  slugs: string[];
};

export type SandboxWorkerResultMessage = {
  kind: 'sandbox_result';
  runId: string;
  result: SandboxExecutionResult;
};

export type SandboxWorkerToHostMessage = SandboxWorkerRpcRequest | SandboxWorkerResultMessage;

export type SandboxWorkerScopeLike = {
  postMessage: (message: SandboxWorkerToHostMessage) => void;
  addEventListener: (
    type: 'message',
    listener: (event: { data: SandboxHostToWorkerMessage }) => void,
  ) => void;
  [key: string]: unknown;
};

const CALLABLE_BLOCKED_GLOBALS = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'importScripts',
  'Worker',
  'SharedWorker',
  'Blob',
  'URL',
  'webkitURL',
  'BroadcastChannel',
  'MessageChannel',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'postMessage',
  'addEventListener',
  'removeEventListener',
  'dispatchEvent',
  'queueMicrotask',
  'reportError',
  'close',
  'eval',
  'Function',
  'SharedArrayBuffer',
] as const;

const OBJECT_BLOCKED_GLOBALS = [
  'navigator',
  'caches',
  'indexedDB',
  'performance',
  'Atomics',
  'WebAssembly',
  'globalThis',
  'self',
  'window',
  'document',
  'parent',
  'top',
  'frames',
  'location',
  'origin',
  'localStorage',
  'sessionStorage',
  'process',
  'onmessage',
  'onmessageerror',
  'onerror',
  'crypto',
  'Proxy',
  'Reflect',
] as const;

const SHADOWED_GLOBALS = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'importScripts',
  'Worker',
  'SharedWorker',
  'Blob',
  'URL',
  'webkitURL',
  'navigator',
  'BroadcastChannel',
  'MessageChannel',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'caches',
  'indexedDB',
  'performance',
  'Atomics',
  'SharedArrayBuffer',
  'globalThis',
  'self',
  'window',
  'document',
  'parent',
  'top',
  'frames',
  'location',
  'origin',
  'postMessage',
  'addEventListener',
  'removeEventListener',
  'dispatchEvent',
  'queueMicrotask',
  'reportError',
  'onmessage',
  'onmessageerror',
  'onerror',
  'crypto',
  'close',
  'Function',
  'Proxy',
  'Reflect',
  'WebAssembly',
  'localStorage',
  'sessionStorage',
  'process',
] as const;

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

type NodeVmScriptLike = {
  runInContext: (context: object, options?: { timeout?: number }) => unknown;
};

type NodeVmModuleLike = {
  createContext: (
    contextObject?: object,
    options?: { codeGeneration?: { strings?: boolean; wasm?: boolean } },
  ) => object;
  Script: new (
    code: string,
    options?: { filename?: string; lineOffset?: number },
  ) => NodeVmScriptLike;
};

function loadNodeVmModule(): NodeVmModuleLike | null {
  try {
    const proc = (
      globalThis as {
        process?: {
          versions?: { node?: string };
          getBuiltinModule?: (id: string) => unknown;
        };
      }
    ).process;
    if (typeof proc?.versions?.node !== 'string') return null;
    if (typeof proc.getBuiltinModule !== 'function') return null;
    const mod = proc.getBuiltinModule('node:vm') as Partial<NodeVmModuleLike> | undefined;
    if (mod && typeof mod.createContext === 'function' && typeof mod.Script === 'function') {
      return mod as NodeVmModuleLike;
    }
    return null;
  } catch {
    return null;
  }
}

type AsyncFnConstructor = new (...args: string[]) => (...callArgs: unknown[]) => Promise<unknown>;

const AsyncFunctionCtor = Object.getPrototypeOf(async function () {}).constructor as AsyncFnConstructor;
const GeneratorFunctionCtor = Object.getPrototypeOf(function* () {}).constructor as Function;
const AsyncGeneratorFunctionCtor = Object.getPrototypeOf(async function* () {}).constructor as Function;

const capturedPerformanceNow: (() => number) | null =
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now.bind(performance)
    : null;

const capturedSetTimeout: typeof setTimeout =
  typeof globalThis.setTimeout === 'function'
    ? globalThis.setTimeout.bind(globalThis)
    : setTimeout;

const capturedClearTimeout: typeof clearTimeout =
  typeof globalThis.clearTimeout === 'function'
    ? globalThis.clearTimeout.bind(globalThis)
    : clearTimeout;

let baseAsyncHeaderOffset = 3;

function calibrateHeaderLineOffset(): void {
  try {
    const probe = new AsyncFunctionCtor(
      'tenno',
      'args',
      'console',
      ...SHADOWED_GLOBALS,
      '"use strict";\nreturn new Error().stack;',
    );
    void probe(undefined, undefined, undefined).then(raw => {
      if (typeof raw !== 'string') return;
      const m =
        raw.match(/<anonymous>:(\d+):\d+/) ??
        raw.match(/Function:(\d+):\d+/) ??
        raw.match(/eval:(\d+):\d+/);
      if (m) {
        const lineOne = Number.parseInt(m[1], 10);
        if (Number.isFinite(lineOne) && lineOne >= 1) {
          baseAsyncHeaderOffset = lineOne - 1;
        }
      }
    });
  } catch {
    baseAsyncHeaderOffset = 3;
  }
}

calibrateHeaderLineOffset();

function nowMs(): number {
  return capturedPerformanceNow ? capturedPerformanceNow() : Date.now();
}

export class SandboxTimeoutError extends Error {
  constructor(limitMs: number, message?: string) {
    super(message ?? `Sandbox CPU execution exceeded ${limitMs}ms budget`);
    this.name = 'SandboxTimeoutError';
  }
}

function createSandboxAbortError(): Error {
  const err = new Error('Sandbox execution aborted');
  err.name = 'AbortError';
  return err;
}

export class SandboxSecurityViolationError extends Error {
  readonly violations: string[];

  constructor(violations: string[]) {
    super(`Blocked unsafe sandbox code constructs: ${violations.join(', ')}`);
    this.name = 'SandboxSecurityViolationError';
    this.violations = violations;
  }
}

export class SandboxIsolationUnavailableError extends Error {
  constructor(
    message = 'Isolated Web Worker sandbox is required in browser/WebView environments; in-process fallback execution is disabled.',
  ) {
    super(message);
    this.name = 'SandboxIsolationUnavailableError';
  }
}

export function normalizeSandboxReturnValue(value: unknown, depth = 0, seen?: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'bigint') {
    const asNum = Number(value);
    return Number.isSafeInteger(asNum) ? asNum : value.toString();
  }
  if (typeof value === 'function' || typeof value === 'symbol') {
    return undefined;
  }
  const tag = Object.prototype.toString.call(value);
  if (value instanceof Date || tag === '[object Date]') {
    const t = (value as Date).getTime();
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  if (depth > 24) {
    return '[MaxDepth]';
  }

  const visited = seen ?? new WeakSet<object>();
  if (typeof value === 'object') {
    if (visited.has(value)) {
      return '[Circular]';
    }
    visited.add(value);

    if (Array.isArray(value)) {
      const arr = new Array<unknown>(value.length);
      for (let i = 0; i < value.length; i += 1) {
        arr[i] = normalizeSandboxReturnValue(value[i], depth + 1, visited);
      }
      return arr;
    }
    if (value instanceof Set || tag === '[object Set]') {
      const arr: unknown[] = [];
      for (const item of value as Set<unknown>) {
        arr.push(normalizeSandboxReturnValue(item, depth + 1, visited));
      }
      return arr;
    }
    if (value instanceof Map || tag === '[object Map]') {
      const obj: Record<string, unknown> = {};
      for (const [k, v] of (value as Map<unknown, unknown>).entries()) {
        const key = String(k);
        if (FORBIDDEN_OBJECT_KEYS.has(key)) continue;
        Object.defineProperty(obj, key, {
          value: normalizeSandboxReturnValue(v, depth + 1, visited),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
      return obj;
    }

    const out: Record<string, unknown> = {};
    const src = value as Record<string, unknown>;
    for (const k of Object.keys(src)) {
      if (FORBIDDEN_OBJECT_KEYS.has(k)) continue;
      if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
      const v = src[k];
      if (typeof v === 'function' || typeof v === 'symbol') continue;
      Object.defineProperty(out, k, {
        value: normalizeSandboxReturnValue(v, depth + 1, visited),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }

  return String(value);
}

function compileUserSandboxFunction(code: string): {
  fn: (...callArgs: unknown[]) => Promise<unknown>;
  lineOffset: number;
} {
  const hasReturnKeyword = /\breturn\b/.test(code);
  if (!hasReturnKeyword) {
    try {
      const exprFn = new AsyncFunctionCtor(
        'tenno',
        'args',
        'console',
        ...SHADOWED_GLOBALS,
        `"use strict";\nreturn (\n${code}\n);`,
      );
      return { fn: exprFn, lineOffset: baseAsyncHeaderOffset + 1 };
    } catch {
      // Multi-statement script without return falls through to standard body compilation.
    }
  }

  const bodyFn = new AsyncFunctionCtor(
    'tenno',
    'args',
    'console',
    ...SHADOWED_GLOBALS,
    `"use strict";\n${code}`,
  );
  return { fn: bodyFn, lineOffset: baseAsyncHeaderOffset };
}

const NODE_VM_BOOTSTRAP_SOURCE = `(function() {
  "use strict";
  const AsyncFn = Object.getPrototypeOf(async function(){}).constructor;
  const GenFn = Object.getPrototypeOf(function*(){}).constructor;
  const AsyncGenFn = Object.getPrototypeOf(async function*(){}).constructor;
  const deny = (name) => () => {
    throw new Error("API '" + name + "' is disabled inside Ordis Sandbox Worker");
  };
  for (const proto of [Function.prototype, AsyncFn.prototype, GenFn.prototype, AsyncGenFn.prototype]) {
    try {
      Object.defineProperty(proto, "constructor", {
        value: deny("Function"),
        writable: false,
        configurable: false,
      });
    } catch {}
  }
  const FORBIDDEN = Object.create(null);
  FORBIDDEN.__proto__ = 1;
  FORBIDDEN.constructor = 1;
  FORBIDDEN.prototype = 1;
  function toVmError(err) {
    const name = err && typeof err.name === "string" ? err.name : "Error";
    const msg = err && typeof err.message === "string" ? err.message : String(err);
    const Ctor =
      name === "TypeError" ? TypeError :
      name === "RangeError" ? RangeError :
      name === "SyntaxError" ? SyntaxError :
      name === "ReferenceError" ? ReferenceError :
      name === "EvalError" ? EvalError :
      Error;
    const out = new Ctor(msg);
    out.name = name;
    return out;
  }
  function toVm(val, depth) {
    if (val === null || val === undefined || typeof val !== "object" || depth > 24) return val;
    if (Array.isArray(val)) {
      const len = val.length;
      const arr = new Array(len);
      for (let i = 0; i < len; i += 1) arr[i] = toVm(val[i], depth + 1);
      return arr;
    }
    const tag = Object.prototype.toString.call(val);
    if (tag === "[object Date]") return new Date(val.getTime());
    const out = {};
    const keys = Object.keys(val);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (FORBIDDEN[k] === 1) continue;
      Object.defineProperty(out, k, {
        value: toVm(val[k], depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  function toPlainJsonValue(val, depth, seen) {
    if (val === null || val === undefined) return val;
    const t = typeof val;
    if (t === "string" || t === "boolean") return val;
    if (t === "number") return Number.isFinite(val) ? val : null;
    if (t === "bigint") {
      const asNum = Number(val);
      return Number.isSafeInteger(asNum) ? asNum : val.toString();
    }
    if (t === "function" || t === "symbol") return undefined;
    if (depth > 24) return "[MaxDepth]";
    if (seen.has(val)) return "[Circular]";
    seen.add(val);
    if (Array.isArray(val)) {
      const len = val.length;
      const arr = new Array(len);
      for (let i = 0; i < len; i += 1) {
        const desc = Object.getOwnPropertyDescriptor(val, i);
        arr[i] = desc && "value" in desc ? toPlainJsonValue(desc.value, depth + 1, seen) : null;
      }
      return arr;
    }
    const tag = Object.prototype.toString.call(val);
    if (tag === "[object Date]") {
      const ms = Date.prototype.getTime.call(val);
      return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
    }
    if (tag === "[object Set]") {
      const arr = [];
      for (const item of val) arr.push(toPlainJsonValue(item, depth + 1, seen));
      return arr;
    }
    if (tag === "[object Map]") {
      const obj = {};
      for (const entry of val.entries()) {
        const key = String(entry[0]);
        if (FORBIDDEN[key] === 1) continue;
        obj[key] = toPlainJsonValue(entry[1], depth + 1, seen);
      }
      return obj;
    }
    const out = {};
    const keys = Object.keys(val);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (FORBIDDEN[k] === 1) continue;
      const desc = Object.getOwnPropertyDescriptor(val, k);
      if (!desc || !("value" in desc)) continue;
      const converted = toPlainJsonValue(desc.value, depth + 1, seen);
      if (converted !== undefined) {
        Object.defineProperty(out, k, {
          value: converted,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    }
    return out;
  }
  function encodeCallArgs(callArgs) {
    const encoded = new Array(callArgs.length);
    for (let i = 0; i < callArgs.length; i += 1) {
      const arg = callArgs[i];
      if (arg === undefined) {
        encoded[i] = { u: 1 };
      } else {
        const plain = toPlainJsonValue(arg, 0, new WeakSet());
        encoded[i] = plain === undefined ? { u: 1 } : { v: plain };
      }
    }
    return JSON.stringify(encoded);
  }
  function wrapObject(obj, callHost) {
    if (obj === null || obj === undefined || typeof obj !== "object") return obj;
    const out = {};
    const keys = Object.keys(obj);
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      if (FORBIDDEN[k] === 1) continue;
      const v = obj[k];
      if (typeof v === "function") {
        Object.defineProperty(out, k, {
          value: function(...callArgs) {
            try {
              const argsJson = encodeCallArgs(callArgs);
              const res = callHost(v, argsJson);
              if (res && typeof res === "object" && typeof res.then === "function") {
                return Promise.resolve(res).then(
                  resolved => toVm(resolved, 0),
                  err => { throw toVmError(err); }
                );
              }
              return toVm(res, 0);
            } catch (err) {
              throw toVmError(err);
            }
          },
          enumerable: true,
          writable: false,
          configurable: false,
        });
      } else if (v && typeof v === "object") {
        Object.defineProperty(out, k, {
          value: wrapObject(v, callHost),
          enumerable: true,
          writable: false,
          configurable: false,
        });
      } else {
        Object.defineProperty(out, k, {
          value: v,
          enumerable: true,
          writable: false,
          configurable: false,
        });
      }
    }
    return Object.freeze(out);
  }
  return { wrapObject, toVm };
})()`;

function deserializeHostArgsFromVm(argsJson: string): unknown[] {
  if (typeof argsJson !== 'string') return [];
  const parsed = JSON.parse(argsJson) as Array<{ u?: 1; v?: unknown }>;
  if (!Array.isArray(parsed)) return [];
  const out = new Array<unknown>(parsed.length);
  for (let i = 0; i < parsed.length; i += 1) {
    const item = parsed[i];
    out[i] = item && item.u === 1 ? undefined : item?.v;
  }
  return out;
}

function compileAndInvokeInNodeVm(params: {
  vmMod: NodeVmModuleLike;
  code: string;
  tenno: unknown;
  safeArgs: Record<string, unknown>;
  sandboxConsole: Record<string, unknown>;
  timeoutCpuMs: number;
}): {
  promise: Promise<unknown>;
  lineOffset: number;
} {
  const { vmMod, code, tenno, safeArgs, sandboxConsole, timeoutCpuMs } = params;
  const vmContext = vmMod.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
  });

  const bootstrap = new vmMod.Script(NODE_VM_BOOTSTRAP_SOURCE, {
    filename: '<sandbox-bootstrap>',
  }).runInContext(vmContext) as {
    wrapObject: (
      obj: unknown,
      callHost: (fn: (...fnArgs: unknown[]) => unknown, argsJson: string) => unknown,
    ) => unknown;
    toVm: (val: unknown, depth: number) => unknown;
  };

  const callHost = (fn: (...fnArgs: unknown[]) => unknown, argsJson: string): unknown => {
    const hostArgs = deserializeHostArgsFromVm(argsJson);
    return fn(...hostArgs);
  };

  const vmTenno = bootstrap.wrapObject(tenno, callHost);
  const vmArgs = Object.freeze(bootstrap.toVm(safeArgs, 0));
  const vmConsole = bootstrap.wrapObject(sandboxConsole, callHost);
  const shadowedParams = SHADOWED_GLOBALS.join(', ');

  let script: NodeVmScriptLike | null = null;
  const hasReturnKeyword = /\breturn\b/.test(code);
  if (!hasReturnKeyword) {
    try {
      script = new vmMod.Script(
        `(async function(tenno, args, console, ${shadowedParams}) {\n"use strict";\nreturn (\n${code}\n);\n})`,
        { filename: '<sandbox>', lineOffset: -3 },
      );
    } catch {
      script = null;
    }
  }
  if (!script) {
    script = new vmMod.Script(
      `(async function(tenno, args, console, ${shadowedParams}) {\n"use strict";\n${code}\n})`,
      { filename: '<sandbox>', lineOffset: -2 },
    );
  }

  const syncTimeout = Math.max(50, Math.ceil(timeoutCpuMs));
  const runner = script.runInContext(vmContext, { timeout: syncTimeout }) as (
    ...callArgs: unknown[]
  ) => Promise<unknown>;

  const shadowedUndefined = new Array<undefined>(SHADOWED_GLOBALS.length).fill(undefined);
  const vmContextRec = vmContext as Record<string, unknown>;
  vmContextRec.__ordisInvoke = () => {
    delete vmContextRec.__ordisInvoke;
    return runner(vmTenno, vmArgs, vmConsole, ...shadowedUndefined);
  };
  let invokedPromise: Promise<unknown>;
  try {
    invokedPromise = Promise.resolve(
      new vmMod.Script('__ordisInvoke()', {
        filename: '<sandbox-entry>',
      }).runInContext(vmContext, { timeout: syncTimeout }),
    );
  } finally {
    delete vmContextRec.__ordisInvoke;
  }

  const resultPromise = invokedPromise.then(
    async rawVal => {
      if (typeof rawVal === 'function') {
        vmContextRec.__ordisInvokeReturned = () => {
          delete vmContextRec.__ordisInvokeReturned;
          return (rawVal as (t: unknown, a: unknown) => unknown)(vmTenno, vmArgs);
        };
        try {
          return await Promise.resolve(
            new vmMod.Script('__ordisInvokeReturned()', {
              filename: '<sandbox-entry>',
            }).runInContext(vmContext, { timeout: syncTimeout }),
          );
        } finally {
          delete vmContextRec.__ordisInvokeReturned;
        }
      }
      return rawVal;
    },
  );
  return { promise: resultPromise, lineOffset: 0 };
}

export async function evaluateSandboxLocally(params: {
  code: string;
  args?: Record<string, unknown>;
  ctx: AssistantContext;
  timeoutCpuMs?: number;
  rpcTimeoutMs?: number;
  maxWallTimeoutMs?: number;
  abortSignal?: AbortSignal;
  maxMarketSlugs?: number;
  batchMarketQuotes?: (slugs: string[], signal?: AbortSignal) => Promise<Record<string, unknown>>;
}): Promise<SandboxExecutionResult> {
  const code = typeof params.code === 'string' ? params.code : '';
  if (params.abortSignal?.aborted) {
    const abortErr = createSandboxAbortError();
    return {
      ok: false,
      error: {
        name: abortErr.name,
        message: abortErr.message,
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

  if (!isDedicatedWorkerRuntime && typeof window !== 'undefined') {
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

  const nodeVm = !isDedicatedWorkerRuntime ? loadNodeVmModule() : null;
  if (!isDedicatedWorkerRuntime && !nodeVm) {
    const err = new SandboxIsolationUnavailableError(
      'Sandbox execution requires a dedicated Web Worker or isolated Node VM runtime.',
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

  const timeoutCpuMs =
    typeof params.timeoutCpuMs === 'number' && Number.isFinite(params.timeoutCpuMs) && params.timeoutCpuMs > 0
      ? params.timeoutCpuMs
      : DEFAULT_SANDBOX_CPU_TIMEOUT_MS;
  const rpcTimeoutMs =
    typeof params.rpcTimeoutMs === 'number' && Number.isFinite(params.rpcTimeoutMs) && params.rpcTimeoutMs > 0
      ? params.rpcTimeoutMs
      : DEFAULT_SANDBOX_RPC_TIMEOUT_MS;
  const maxWallTimeoutMs =
    typeof params.maxWallTimeoutMs === 'number' &&
    Number.isFinite(params.maxWallTimeoutMs) &&
    params.maxWallTimeoutMs > 0
      ? params.maxWallTimeoutMs
      : Math.max(DEFAULT_SANDBOX_MAX_WALL_MS, timeoutCpuMs + rpcTimeoutMs);
  const maxMarketSlugs = params.maxMarketSlugs ?? MAX_SANDBOX_MARKET_SLUGS;

  const startWallMs = nowMs();
  let totalRpcWaitMs = 0;
  let inFlightRpcCount = 0;
  let rpcPauseStartedAtMs: number | null = null;
  let rpcSeq = 0;
  let settled = false;

  const currentCpuMs = (): number => {
    const now = nowMs();
    const currentPause =
      rpcPauseStartedAtMs !== null ? Math.max(0, now - rpcPauseStartedAtMs) : 0;
    return Math.max(0, now - startWallMs - totalRpcWaitMs - currentPause);
  };

  let cpuTimer: ReturnType<typeof setTimeout> | null = null;
  let rpcLeaseTimer: ReturnType<typeof setTimeout> | null = null;
  let wallCeilingTimer: ReturnType<typeof setTimeout> | null = null;
  let rejectByTimeout: ((err: Error) => void) | null = null;
  const activeRpcControllers = new Set<AbortController>();
  const activeRpcDeadlines = new Map<string, number>();

  const clearAllTimers = () => {
    if (cpuTimer !== null) {
      capturedClearTimeout(cpuTimer);
      cpuTimer = null;
    }
    if (rpcLeaseTimer !== null) {
      capturedClearTimeout(rpcLeaseTimer);
      rpcLeaseTimer = null;
    }
    if (wallCeilingTimer !== null) {
      capturedClearTimeout(wallCeilingTimer);
      wallCeilingTimer = null;
    }
  };

  const abortActiveRpcs = () => {
    for (const ctrl of activeRpcControllers) {
      ctrl.abort();
    }
    activeRpcControllers.clear();
  };

  const onAbortSignal = () => {
    if (settled) return;
    abortActiveRpcs();
    rejectByTimeout?.(createSandboxAbortError());
  };
  params.abortSignal?.addEventListener('abort', onAbortSignal, { once: true });

  const cleanupExecutionResources = () => {
    settled = true;
    clearAllTimers();
    abortActiveRpcs();
    activeRpcDeadlines.clear();
    params.abortSignal?.removeEventListener('abort', onAbortSignal);
  };

  const armWallCeilingTimer = () => {
    if (settled || wallCeilingTimer !== null) return;
    wallCeilingTimer = capturedSetTimeout(() => {
      wallCeilingTimer = null;
      if (settled) return;
      abortActiveRpcs();
      rejectByTimeout?.(
        new SandboxTimeoutError(
          maxWallTimeoutMs,
          `Sandbox total execution exceeded ${maxWallTimeoutMs}ms wall-clock ceiling`,
        ),
      );
    }, Math.max(1, Math.ceil(maxWallTimeoutMs)));
  };

  const armRpcLeaseTimer = () => {
    if (rpcLeaseTimer !== null) {
      capturedClearTimeout(rpcLeaseTimer);
      rpcLeaseTimer = null;
    }
    if (settled || activeRpcDeadlines.size === 0) return;
    let earliestDeadline = Number.POSITIVE_INFINITY;
    for (const deadline of activeRpcDeadlines.values()) {
      if (deadline < earliestDeadline) earliestDeadline = deadline;
    }
    const remaining = earliestDeadline - nowMs();
    if (remaining <= 0) {
      abortActiveRpcs();
      rejectByTimeout?.(
        new SandboxTimeoutError(
          rpcTimeoutMs,
          `Sandbox RPC exceeded ${rpcTimeoutMs}ms wall-clock lease`,
        ),
      );
      return;
    }
    rpcLeaseTimer = capturedSetTimeout(() => {
      rpcLeaseTimer = null;
      if (settled || activeRpcDeadlines.size === 0) return;
      abortActiveRpcs();
      rejectByTimeout?.(
        new SandboxTimeoutError(
          rpcTimeoutMs,
          `Sandbox RPC exceeded ${rpcTimeoutMs}ms wall-clock lease`,
        ),
      );
    }, Math.max(1, Math.ceil(remaining)));
  };

  const scheduleCpuTimer = () => {
    if (settled || inFlightRpcCount > 0) return;
    if (cpuTimer !== null) {
      capturedClearTimeout(cpuTimer);
      cpuTimer = null;
    }
    const remaining = timeoutCpuMs - currentCpuMs();
    if (remaining <= 0) {
      rejectByTimeout?.(new SandboxTimeoutError(timeoutCpuMs));
      return;
    }
    cpuTimer = capturedSetTimeout(() => {
      cpuTimer = null;
      if (!settled && inFlightRpcCount === 0 && currentCpuMs() >= timeoutCpuMs - 1) {
        rejectByTimeout?.(new SandboxTimeoutError(timeoutCpuMs));
      } else if (!settled && inFlightRpcCount === 0) {
        scheduleCpuTimer();
      }
    }, Math.max(1, Math.ceil(remaining)));
  };

  const pauseCpuTimerForRpc = (callId: string) => {
    inFlightRpcCount += 1;
    activeRpcDeadlines.set(callId, nowMs() + rpcTimeoutMs);
    if (inFlightRpcCount === 1) {
      rpcPauseStartedAtMs = nowMs();
      if (cpuTimer !== null) {
        capturedClearTimeout(cpuTimer);
        cpuTimer = null;
      }
    }
    armRpcLeaseTimer();
  };

  const resumeCpuTimerAfterRpc = (callId: string) => {
    activeRpcDeadlines.delete(callId);
    if (inFlightRpcCount > 0) {
      inFlightRpcCount -= 1;
    }
    if (inFlightRpcCount === 0) {
      if (rpcPauseStartedAtMs !== null) {
        totalRpcWaitMs += Math.max(0, nowMs() - rpcPauseStartedAtMs);
        rpcPauseStartedAtMs = null;
      }
      if (rpcLeaseTimer !== null) {
        capturedClearTimeout(rpcLeaseTimer);
        rpcLeaseTimer = null;
      }
      scheduleCpuTimer();
    } else {
      armRpcLeaseTimer();
    }
  };

  const wrappedBatchQuotes = params.batchMarketQuotes
    ? async (slugs: string[]): Promise<Record<string, unknown>> => {
        if (params.abortSignal?.aborted) {
          throw createSandboxAbortError();
        }
        const callId = `local-rpc-${++rpcSeq}`;
        const rpcCtrl = new AbortController();
        activeRpcControllers.add(rpcCtrl);
        pauseCpuTimerForRpc(callId);
        try {
          return await params.batchMarketQuotes!(slugs, rpcCtrl.signal);
        } finally {
          activeRpcControllers.delete(rpcCtrl);
          resumeCpuTimerAfterRpc(callId);
        }
      }
    : undefined;

  const binding = createSameSourceSandboxApi(params.ctx, {
    maxMarketSlugs,
    batchMarketQuotes: wrappedBatchQuotes,
    onBeforeHostCall: () => {
      if (currentCpuMs() > timeoutCpuMs) {
        throw new SandboxTimeoutError(timeoutCpuMs);
      }
    },
    onRpcWaitDelta: waitMs => {
      if (!wrappedBatchQuotes) {
        totalRpcWaitMs += Math.max(0, waitMs);
      }
    },
  });

  const sandboxConsole = Object.freeze({
    log: (...vals: unknown[]) => binding.appendLog('log', vals),
    info: (...vals: unknown[]) => binding.appendLog('log', vals),
    debug: (...vals: unknown[]) => binding.appendLog('log', vals),
    warn: (...vals: unknown[]) => binding.appendLog('warn', vals),
    error: (...vals: unknown[]) => binding.appendLog('error', vals),
  });

  const safeArgs = Object.freeze(deepCloneValue(params.args ?? {}));

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    rejectByTimeout = reject;
  });

  if (nodeVm) {
    let vmRun: { promise: Promise<unknown>; lineOffset: number };
    try {
      armWallCeilingTimer();
      scheduleCpuTimer();
      vmRun = compileAndInvokeInNodeVm({
        vmMod: nodeVm,
        code,
        tenno: binding.tenno,
        safeArgs,
        sandboxConsole,
        timeoutCpuMs,
      });
    } catch (compileErr) {
      cleanupExecutionResources();
      const totalMs = Math.max(0, nowMs() - startWallMs);
      return {
        ok: false,
        error: extractSandboxErrorDetail(compileErr, 0),
        trace: binding.getTraceSnapshot({
          executedCode: code,
          cpuDurationMs: totalMs,
          totalDurationMs: totalMs,
        }),
      };
    }

    try {
      const rawValue = await Promise.race([vmRun.promise, timeoutPromise]);
      const totalMs = Math.max(0, nowMs() - startWallMs);
      const cpuMs = currentCpuMs();
      if (cpuMs > timeoutCpuMs) {
        throw new SandboxTimeoutError(timeoutCpuMs);
      }
      return {
        ok: true,
        value: normalizeSandboxReturnValue(rawValue),
        trace: binding.getTraceSnapshot({
          executedCode: code,
          cpuDurationMs: cpuMs,
          totalDurationMs: totalMs,
        }),
      };
    } catch (runErr) {
      const totalMs = Math.max(0, nowMs() - startWallMs);
      const cpuMs = currentCpuMs();
      return {
        ok: false,
        error: extractSandboxErrorDetail(runErr, vmRun.lineOffset),
        trace: binding.getTraceSnapshot({
          executedCode: code,
          cpuDurationMs: cpuMs,
          totalDurationMs: totalMs,
        }),
      };
    } finally {
      cleanupExecutionResources();
    }
  }

  let compiled: { fn: (...callArgs: unknown[]) => Promise<unknown>; lineOffset: number };
  try {
    compiled = compileUserSandboxFunction(code);
  } catch (compileErr) {
    cleanupExecutionResources();
    const totalMs = Math.max(0, nowMs() - startWallMs);
    return {
      ok: false,
      error: extractSandboxErrorDetail(compileErr, baseAsyncHeaderOffset),
      trace: binding.getTraceSnapshot({
        executedCode: code,
        cpuDurationMs: totalMs,
        totalDurationMs: totalMs,
      }),
    };
  }

  armWallCeilingTimer();
  scheduleCpuTimer();

  try {
    const shadowedUndefined = new Array<undefined>(SHADOWED_GLOBALS.length).fill(undefined);
    let rawValue = await Promise.race([
      compiled.fn(binding.tenno, safeArgs, sandboxConsole, ...shadowedUndefined),
      timeoutPromise,
    ]);

    if (typeof rawValue === 'function') {
      rawValue = await Promise.race([
        Promise.resolve((rawValue as (t: unknown, a: unknown) => unknown)(binding.tenno, safeArgs)),
        timeoutPromise,
      ]);
    }

    const totalMs = Math.max(0, nowMs() - startWallMs);
    const cpuMs = currentCpuMs();
    if (cpuMs > timeoutCpuMs) {
      throw new SandboxTimeoutError(timeoutCpuMs);
    }

    return {
      ok: true,
      value: normalizeSandboxReturnValue(rawValue),
      trace: binding.getTraceSnapshot({
        executedCode: code,
        cpuDurationMs: cpuMs,
        totalDurationMs: totalMs,
      }),
    };
  } catch (runErr) {
    const totalMs = Math.max(0, nowMs() - startWallMs);
    const cpuMs = currentCpuMs();
    return {
      ok: false,
      error: extractSandboxErrorDetail(runErr, compiled.lineOffset),
      trace: binding.getTraceSnapshot({
        executedCode: code,
        cpuDurationMs: cpuMs,
        totalDurationMs: totalMs,
      }),
    };
  } finally {
    cleanupExecutionResources();
  }
}

function lockWorkerFunctionPrototypes(): void {
  const deny = () => {
    throw new Error("Dynamic code constructor 'Function' is disabled inside Ordis Sandbox Worker");
  };
  const protos = [
    Function.prototype,
    AsyncFunctionCtor.prototype,
    GeneratorFunctionCtor.prototype,
    AsyncGeneratorFunctionCtor.prototype,
  ];
  for (const proto of protos) {
    try {
      Object.defineProperty(proto, 'constructor', {
        value: deny,
        writable: false,
        configurable: false,
      });
    } catch {
      // Ignore already locked prototypes.
    }
  }
}

function neutralizeTargetGlobals(target: Record<string, unknown>, ownOnly: boolean): void {
  for (const key of CALLABLE_BLOCKED_GLOBALS) {
    if (ownOnly && !Object.prototype.hasOwnProperty.call(target, key)) continue;
    const deny = () => {
      throw new Error(`API '${key}' is disabled inside Ordis Sandbox Worker`);
    };
    try {
      Object.defineProperty(target, key, {
        value: deny,
        writable: false,
        configurable: false,
      });
    } catch {
      try {
        target[key] = deny;
      } catch {
        // Ignore non-configurable read-only properties on synthetic test scopes.
      }
    }
  }

  for (const key of OBJECT_BLOCKED_GLOBALS) {
    if (ownOnly && !Object.prototype.hasOwnProperty.call(target, key)) continue;
    try {
      Object.defineProperty(target, key, {
        value: undefined,
        writable: false,
        configurable: false,
      });
    } catch {
      try {
        target[key] = undefined;
      } catch {
        // Ignore non-configurable read-only properties on synthetic test scopes.
      }
    }
  }
}

export function neutralizeWorkerScopeGlobals(
  scope: Record<string, unknown>,
  options?: { lockFunctionPrototypes?: boolean },
): void {
  neutralizeTargetGlobals(scope, false);

  let proto = Object.getPrototypeOf(scope) as Record<string, unknown> | null;
  while (proto && proto !== Object.prototype) {
    neutralizeTargetGlobals(proto, true);
    proto = Object.getPrototypeOf(proto) as Record<string, unknown> | null;
  }

  if (options?.lockFunctionPrototypes) {
    lockWorkerFunctionPrototypes();
    lockSandboxConstructorChains();
  }
}

export function attachSandboxWorkerHost(scope: SandboxWorkerScopeLike): void {
  const _postMessage = scope.postMessage.bind(scope);
  const _addEventListener = scope.addEventListener.bind(scope);
  neutralizeWorkerScopeGlobals(scope, {
    lockFunctionPrototypes: isDedicatedWorkerRuntime && scope === (globalThis as unknown),
  });

  let rpcSeq = 0;
  const pendingRpc = new Map<
    string,
    {
      resolve: (payload: Record<string, unknown>) => void;
      reject: (err: Error) => void;
    }
  >();

  _addEventListener('message', event => {
    const msg = event?.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.kind === 'sandbox_rpc_response') {
      const waiter = pendingRpc.get(msg.callId);
      if (!waiter) return;
      pendingRpc.delete(msg.callId);
      if (msg.ok) {
        waiter.resolve(msg.payload ?? {});
      } else {
        waiter.reject(new Error(msg.error ?? 'Host RPC failed'));
      }
      return;
    }

    if (msg.kind === 'sandbox_run') {
      const { runId, code, args, ctx, timeoutCpuMs, rpcTimeoutMs, maxWallTimeoutMs, maxMarketSlugs } = msg;
      const rpcBridge = (
        slugs: string[],
        signal?: AbortSignal,
      ): Promise<Record<string, unknown>> =>
        new Promise<Record<string, unknown>>((resolve, reject) => {
          if (signal?.aborted) {
            reject(createSandboxAbortError());
            return;
          }
          rpcSeq += 1;
          const callId = `${runId}:rpc:${rpcSeq}`;
          const onAbort = () => {
            if (pendingRpc.delete(callId)) {
              reject(createSandboxAbortError());
            }
          };
          const cleanup = () => {
            signal?.removeEventListener('abort', onAbort);
          };
          signal?.addEventListener('abort', onAbort, { once: true });
          pendingRpc.set(callId, {
            resolve: payload => {
              cleanup();
              resolve(payload);
            },
            reject: err => {
              cleanup();
              reject(err);
            },
          });
          _postMessage({
            kind: 'sandbox_rpc_request',
            runId,
            callId,
            method: 'market.batchQuotes',
            slugs,
          });
        });

      void evaluateSandboxLocally({
        code,
        args,
        ctx,
        timeoutCpuMs,
        rpcTimeoutMs,
        maxWallTimeoutMs,
        maxMarketSlugs,
        batchMarketQuotes: rpcBridge,
      }).then(result => {
        _postMessage({
          kind: 'sandbox_result',
          runId,
          result,
        });
      });
    }
  });
}

const isDedicatedWorkerRuntime =
  typeof self !== 'undefined' &&
  typeof postMessage === 'function' &&
  typeof (globalThis as { Window?: unknown }).Window === 'undefined' &&
  typeof (globalThis as { process?: { versions?: { node?: string } } }).process?.versions?.node ===
    'undefined';

if (isDedicatedWorkerRuntime) {
  attachSandboxWorkerHost(self as unknown as SandboxWorkerScopeLike);
}
