/**
 * Declarative Agent-Native 2.0 capability descriptors:
 * - `sandbox_exec`: Zero-wrapper same-source programmatic execution + micro-app widget rendering
 * - `tool_forge`: AI self-authored tools & standing watchers with mandatory 4-stage self-verification
 * - `semantic_ui`: 100%-coverage in-app semantic UI tree inspection & CAS-guarded actuation
 * - `delegate_subtask`: Isolated persona-free analytical sub-agent fork for multi-domain tasks
 *
 * Pure module (ARCH001: zero React/Tauri/DOM/localStorage dependencies;
 * zero CJK or full-width characters in English descriptions/summaries).
 */
import { z } from 'zod';
import type { AssistantToolRunRecord } from '../../assistantConfigModel.ts';
import {
  STANDING_WATCHER_EVENT_KINDS,
  type ToolVerificationCase,
} from '../agentNative/contractsModel.ts';
import {
  SANDBOX_SDK_DTS_SPEC,
  createSameSourceSandboxApi,
  deepCloneValue,
  extractSandboxErrorDetail,
  inspectSandboxCodeSafety,
} from '../agentNative/sandboxModel.ts';
import type {
  CapabilityExecutionContext,
  CapabilityExecutionResult,
  OrdisCapabilityDescriptor,
} from '../capabilityRegistryModel.ts';

const verificationAssertionSchema = z.object({
  expectType: z.enum(['object', 'array', 'number', 'string', 'boolean']).optional(),
  requiredKeys: z.array(z.string()).optional(),
  minLength: z.number().int().min(0).optional(),
  nonNull: z.boolean().optional(),
  predicateExpr: z
    .string()
    .max(500)
    .optional()
    .describe('Optional boolean expression over (result, args), e.g. result.total >= 0'),
});

const verificationCaseSchema = z.object({
  name: z.string().min(1).max(80),
  args: z
    .record(z.string(), z.unknown())
    .default({})
    .describe('Input arguments object passed to the custom tool for this verification case'),
  assertions: verificationAssertionSchema,
  checkEmptyAccountResilience: z
    .boolean()
    .optional()
    .describe('Default true: also runs against an unsynced empty account to prove null safety'),
});

export const sandboxExecSchema = z.object({
  purpose: z
    .string()
    .min(2)
    .max(120)
    .describe('Short summary of the computation or interactive widget being executed'),
  code: z
    .string()
    .min(1)
    .max(64_000)
    .describe('Async JS body returning a JSON-serializable result using the global `tenno` SDK and `args`'),
  args: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('Optional JSON-serializable arguments object exposed to sandbox code as `args`'),
  timeoutCpuMs: z.number().int().min(200).max(5000).optional(),
});

export const toolForgeSchema = z.object({
  action: z.enum([
    'create_or_update_tool',
    'verify_only',
    'list',
    'delete_tool',
    'toggle_pin',
    'create_or_update_watcher',
    'delete_watcher',
  ]),
  toolName: z
    .string()
    .max(64)
    .optional()
    .describe('Custom tool identifier prefixed with custom_ (e.g. custom_prime_set_arbitrage)'),
  watcherName: z
    .string()
    .max(64)
    .optional()
    .describe('Standing watcher identifier prefixed with watcher_ (e.g. watcher_steel_fissure_alert)'),
  titleZh: z.string().max(120).optional(),
  titleEn: z.string().max(120).optional(),
  description: z.string().max(600).optional(),
  inputSchema: z
    .record(z.string(), z.unknown())
    .optional()
    .describe('JSON Schema object ({ type: "object", properties: {...}, required: [...] })'),
  sandboxCode: z
    .string()
    .max(64_000)
    .optional()
    .describe('Async JS body for custom tool execution against `tenno` SDK and `args`'),
  conditionCode: z
    .string()
    .max(64_000)
    .optional()
    .describe('Async JS body for standing watcher returning { matched: boolean, titleZh?, titleEn?, summaryZh?, summaryEn? }'),
  triggerEvents: z.array(z.enum(STANDING_WATCHER_EVENT_KINDS)).optional(),
  cooldownMs: z.number().int().min(60_000).max(86_400_000).optional(),
  verificationCases: z
    .array(verificationCaseSchema)
    .optional()
    .describe('Mandatory >= 1 test cases with assertions required to prove correctness before saving'),
  pinnedToPalette: z
    .boolean()
    .optional()
    .describe('When true, mounts this verified tool directly into the Ctrl+K Command Palette for 0-token execution'),
  enabled: z.boolean().optional(),
});

export const semanticUiSchema = z
  .object({
    action: z.enum(['inspect', 'click', 'fill', 'select', 'toggle', 'navigate']),
    targetUid: z
      .string()
      .max(120)
      .optional()
      .describe('Exact uid from semantic_ui(action:"inspect")'),
    labelMatch: z
      .string()
      .max(120)
      .optional()
      .describe('Visible button/tab/input label substring when targetUid is omitted'),
    value: z
      .union([z.string(), z.boolean(), z.number()])
      .optional()
      .describe('Target scalar value for fill, select, or toggle actions (string, boolean, or number)'),
    route: z
      .object({
        page: z.string().min(1).max(48),
        view: z.string().max(48).optional(),
      })
      .optional(),
    expectedStateRev: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        'State revision from semantic_ui(action:"inspect"); required for click, fill, select, and toggle actions',
      ),
  })
  .superRefine((data, ctx) => {
    if (
      data.action !== 'inspect' &&
      data.action !== 'navigate' &&
      (typeof data.expectedStateRev !== 'number' ||
        !Number.isInteger(data.expectedStateRev) ||
        data.expectedStateRev < 0)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expectedStateRev'],
        message:
          'missing_expected_state_rev: expectedStateRev from semantic_ui(action:"inspect") is required for element-mutating actions.',
      });
    }
  });

export const delegateSubtaskSchema = z.object({
  objective: z
    .string()
    .min(6)
    .max(1200)
    .describe('Self-contained analytical or multi-dataset research task to run in an isolated sub-context'),
  contextNotes: z
    .string()
    .max(2000)
    .optional()
    .describe('Relevant IDs, constraints, or user preferences needed by the isolated sub-agent'),
});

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

function loadNodeVmForPureTest(): NodeVmModuleLike | null {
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

const FALLBACK_VM_BOOTSTRAP = `(function() {
  "use strict";
  const AsyncFn = Object.getPrototypeOf(async function(){}).constructor;
  const GenFn = Object.getPrototypeOf(function*(){}).constructor;
  const AsyncGenFn = Object.getPrototypeOf(async function*(){}).constructor;
  const deny = () => { throw new Error("Dynamic code constructor is disabled inside Ordis Sandbox"); };
  for (const proto of [Function.prototype, AsyncFn.prototype, GenFn.prototype, AsyncGenFn.prototype]) {
    try {
      Object.defineProperty(proto, "constructor", { value: deny, writable: false, configurable: false });
    } catch {}
  }
  const FORBIDDEN = Object.create(null);
  FORBIDDEN.__proto__ = 1;
  FORBIDDEN.constructor = 1;
  FORBIDDEN.prototype = 1;
  function toVmError(err) {
    const name = err && typeof err.name === "string" ? err.name : "Error";
    const msg = err && typeof err.message === "string" ? err.message : String(err);
    const out = new Error(msg);
    out.name = name;
    return out;
  }
  function toVm(val, depth) {
    if (val === null || val === undefined || typeof val !== "object" || depth > 24) return val;
    if (Array.isArray(val)) return val.map(item => toVm(item, depth + 1));
    if (Object.prototype.toString.call(val) === "[object Date]") return new Date(val.getTime());
    const out = {};
    for (const k of Object.keys(val)) {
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
  function wrapObject(obj) {
    if (obj === null || obj === undefined || typeof obj !== "object") return obj;
    const out = {};
    for (const k of Object.keys(obj)) {
      if (FORBIDDEN[k] === 1) continue;
      const v = obj[k];
      if (typeof v === "function") {
        Object.defineProperty(out, k, {
          value: function(...callArgs) {
            try {
              const res = v(...callArgs);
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
          value: wrapObject(v),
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

async function runFallbackPureSandbox(
  ctx: CapabilityExecutionContext,
  code: string,
  args: Record<string, unknown>,
) {
  const startedAt = Date.now();
  const safety = inspectSandboxCodeSafety(code);
  const binding = createSameSourceSandboxApi(ctx.assistantCtx);
  if (!safety.ok) {
    return {
      ok: false,
      error: {
        name: 'SandboxSecurityViolationError',
        message: `Forbidden sandbox constructs: ${safety.violations.join(', ')}`,
      },
      trace: binding.getTraceSnapshot({
        executedCode: code,
        cpuDurationMs: 0,
        totalDurationMs: 0,
      }),
    };
  }
  if (typeof window !== 'undefined') {
    return {
      ok: false,
      error: {
        name: 'SandboxIsolationUnavailableError',
        message:
          'Sandbox execution requires an isolated Web Worker runtime in browser/WebView environments.',
      },
      trace: binding.getTraceSnapshot({
        executedCode: code,
        cpuDurationMs: 0,
        totalDurationMs: 0,
      }),
    };
  }
  const vmMod = loadNodeVmForPureTest();
  if (!vmMod) {
    return {
      ok: false,
      error: {
        name: 'SandboxIsolationUnavailableError',
        message: 'No isolated sandbox runtime is available to execute code.',
      },
      trace: binding.getTraceSnapshot({
        executedCode: code,
        cpuDurationMs: 0,
        totalDurationMs: 0,
      }),
    };
  }
  try {
    const vmContext = vmMod.createContext(Object.create(null), {
      codeGeneration: { strings: false, wasm: false },
    });
    const bootstrap = new vmMod.Script(FALLBACK_VM_BOOTSTRAP, {
      filename: '<sandbox-bootstrap>',
    }).runInContext(vmContext) as {
      wrapObject: (obj: unknown) => unknown;
      toVm: (val: unknown, depth: number) => unknown;
    };
    const script = new vmMod.Script(
      `(async function(tenno, args) {\n"use strict";\n${code}\n})`,
      { filename: '<sandbox>', lineOffset: -2 },
    );
    const fn = script.runInContext(vmContext, { timeout: 2000 }) as (
      tennoArg: unknown,
      inputArgs: unknown,
    ) => Promise<unknown>;
    const rawValue = await fn(
      bootstrap.wrapObject(binding.tenno),
      Object.freeze(bootstrap.toVm(args, 0)),
    );
    const value = deepCloneValue(rawValue);
    const elapsed = Math.max(1, Date.now() - startedAt);
    return {
      ok: true,
      value,
      trace: binding.getTraceSnapshot({
        executedCode: code,
        cpuDurationMs: elapsed,
        totalDurationMs: elapsed,
      }),
    };
  } catch (err) {
    const elapsed = Math.max(1, Date.now() - startedAt);
    return {
      ok: false,
      error: extractSandboxErrorDetail(err, 0),
      trace: binding.getTraceSnapshot({
        executedCode: code,
        cpuDurationMs: elapsed,
        totalDurationMs: elapsed,
      }),
    };
  }
}

export const AGENT_NATIVE_CAPABILITY_DESCRIPTORS: readonly OrdisCapabilityDescriptor<any, any>[] = [
  {
    id: 'agent_native.sandbox_exec',
    toolName: 'sandbox_exec',
    domain: 'app',
    safetyTier: 'read',
    alwaysOn: true,
    mutating: false,
    description: [
      'Execute custom async JavaScript in an isolated zero-trust sandbox with full untruncated read access to all TennoLedger datasets (catalog, inventory, mods, rivens, relics, shards, ledger trades, world status, WFM prices), same-source pure domain calculators, staged actions, and live interactive micro-app widget rendering (`tenno.ui.renderWidget`).',
      'Prefer `sandbox_exec` whenever answering custom cross-dataset joins, full-inventory arbitrage scans, custom scoring formulas, or building interactive simulators/charts beyond fixed presets.',
      SANDBOX_SDK_DTS_SPEC,
    ].join('\n\n'),
    promptSummaryEn:
      'Run custom async JS over full untruncated catalog/inventory/ledger/market data, same-source domain math, and interactive `renderWidget` micro-apps.',
    promptSummaryZh:
      '在零信任沙箱内运行自定义异步 JS，直接跨全量不截断目录/仓库/紫卡/历史账目与同源领域公式计算，或通过 `tenno.ui.renderWidget` 现场生成交互式微应用面板。',
    inputSchema: sandboxExecSchema,
    formatCallSummary: (args, en) => {
      const purpose = typeof args.purpose === 'string' && args.purpose.trim() ? args.purpose.trim() : '';
      if (en) {
        return purpose ? `Run sandbox computation: ${purpose}` : 'Run sandbox computation';
      }
      return purpose ? `沙箱计算与编排：${purpose}` : '执行本地沙箱计算';
    },
    execute: async (
      ctx: CapabilityExecutionContext,
      rawArgs: z.infer<typeof sandboxExecSchema>,
    ): Promise<CapabilityExecutionResult> => {
      const parsed = sandboxExecSchema.parse(rawArgs);
      const execResult = ctx.runtime?.executeSandbox
        ? await ctx.runtime.executeSandbox({
            code: parsed.code,
            args: parsed.args,
            timeoutCpuMs: parsed.timeoutCpuMs,
            ...(ctx.abortSignal ? { abortSignal: ctx.abortSignal } : {}),
          })
        : await runFallbackPureSandbox(ctx, parsed.code, parsed.args ?? {});

      if (!execResult.ok) {
        const errMsg = execResult.error
          ? `${execResult.error.name}: ${execResult.error.message}${
              execResult.error.line ? ` (line ${execResult.error.line})` : ''
            }`
          : 'Sandbox execution failed';
        const failRes: AssistantToolRunRecord['result'] = {
          ok: false,
          tool: 'sandbox_exec',
          error: errMsg,
        };
        return {
          fullResult: failRes,
          modelPayloadSource: {
            ok: false,
            error: execResult.error,
            logs: execResult.trace.logs,
          },
          recordedToolName: 'sandbox_exec',
          recordedArgs: { purpose: parsed.purpose },
        };
      }

      const fullResult: AssistantToolRunRecord['result'] = {
        ok: true,
        tool: 'sandbox_exec',
        data: {
          purpose: parsed.purpose,
          value: execResult.value,
          trace: execResult.trace,
        },
      };
      return {
        fullResult,
        modelPayloadSource: {
          ok: true,
          purpose: parsed.purpose,
          value: execResult.value,
          logs: execResult.trace.logs,
          datasetsRead: execResult.trace.datasetsRead,
          emittedWidgetsCount: execResult.trace.emittedWidgets.length,
          stagedActionsCount: execResult.trace.stagedActions.length,
          cpuDurationMs: execResult.trace.cpuDurationMs,
        },
        recordedToolName: 'sandbox_exec',
        recordedArgs: { purpose: parsed.purpose },
      };
    },
  },
  {
    id: 'agent_native.tool_forge',
    toolName: 'tool_forge',
    domain: 'app',
    safetyTier: 'safe_write',
    alwaysOn: true,
    isMutatingCall: args => {
      const act = typeof args.action === 'string' ? args.action : '';
      return act !== 'list' && act !== 'verify_only';
    },
    description:
      'Create, self-verify, list, pin, or delete persistent AI-authored custom tools (`custom_*`) and 0-token event-driven background standing watchers (`watcher_*`). Every `create_or_update_tool` or `verify_only` call MUST include `verificationCases` (>= 1 executable test cases with assertions); the runtime automatically runs a 4-stage verification gate (static safety, taint guard, live-context assertions, and empty-account null-safety resilience) before saving. If verification fails, read `repairGuidance`, fix the code, and re-verify.',
    promptSummaryEn:
      'Author, self-verify (4-stage test harness + empty-account null-safety), and persist reusable `custom_*` tools (pinned to Ctrl+K) or 0-token `watcher_*` event triggers.',
    promptSummaryZh:
      '创建并强制通过 4 阶段自验证（含真实断言与空仓库防崩测试）的持久化自定义工具（可挂载至 Ctrl+K 零 Token 复用）或常驻事件触发器（Standing Watchers）。',
    inputSchema: toolForgeSchema,
    formatCallSummary: (args, en) => {
      const action = typeof args.action === 'string' ? args.action : 'list';
      const target =
        (typeof args.toolName === 'string' && args.toolName.trim()) ||
        (typeof args.watcherName === 'string' && args.watcherName.trim()) ||
        '';
      if (en) {
        return target ? `Tool Forge (${action}): ${target}` : `Tool Forge (${action})`;
      }
      const labelMap: Record<string, string> = {
        create_or_update_tool: '锻造并自验证工具',
        verify_only: '沙箱自验证工具',
        list: '查看自创工具与触发器',
        delete_tool: '删除自创工具',
        toggle_pin: '切换 Ctrl+K 快捷挂载',
        create_or_update_watcher: '创建并验证事件触发器',
        delete_watcher: '删除事件触发器',
      };
      const zhLabel = labelMap[action] ?? action;
      return target ? `${zhLabel}：${target}` : zhLabel;
    },
    execute: async (
      ctx: CapabilityExecutionContext,
      rawArgs: z.infer<typeof toolForgeSchema>,
    ): Promise<CapabilityExecutionResult> => {
      const parsed = toolForgeSchema.parse(rawArgs) as Record<string, unknown> & {
        verificationCases?: ToolVerificationCase[];
      };
      if (!ctx.runtime?.executeToolForge) {
        const unavailable: AssistantToolRunRecord['result'] = {
          ok: false,
          tool: 'tool_forge',
          error: ctx.en
            ? 'Tool Forge runtime adapter is unavailable.'
            : 'Tool Forge 运行时适配器不可用。',
        };
        return { fullResult: unavailable };
      }
      const tainted = Boolean(ctx.runtime.isTurnTaintedByExternalData?.());
      const out = await ctx.runtime.executeToolForge({
        rawArgs: parsed,
        taintedByExternalData: tainted,
      });
      return {
        fullResult: out.fullResult,
        modelPayloadSource: out.modelPayloadSource ?? out.fullResult,
        recordedToolName: 'tool_forge',
        recordedArgs: parsed,
      };
    },
  },
  {
    id: 'agent_native.semantic_ui',
    toolName: 'semantic_ui',
    domain: 'app',
    safetyTier: 'safe_write',
    alwaysOn: true,
    isMutatingCall: args => args.action !== 'inspect',
    description:
      'Universal 100%-coverage in-app UI inspector and safe actuator across all TennoLedger screens. Call `action:"inspect"` first to read the live semantic control tree (`stateRev`, active route, visible buttons/tabs/inputs/selects/filters, modal dialogs, and table previews), then `click`, `fill`, `select`, `toggle`, or `navigate` passing `expectedStateRev` to avoid overwriting concurrent human edits. Credential, consent, and update controls are protected by a non-delegable security denylist.',
    promptSummaryEn:
      'Inspect live TennoLedger screen controls/tables (`inspect`) and safely click/fill/select/toggle/navigate any visible UI element with `stateRev` concurrency protection.',
    promptSummaryZh:
      '读取当前界面实时语义控件树与表格预览（`inspect`），并在 `stateRev` 并发保护与安全黑名单门禁下点击、输入、切换任意可见 UI 控件。',
    inputSchema: semanticUiSchema,
    formatCallSummary: (args, en) => {
      const action = typeof args.action === 'string' ? args.action : 'inspect';
      const target =
        (typeof args.labelMatch === 'string' && args.labelMatch.trim()) ||
        (typeof args.targetUid === 'string' && args.targetUid.trim()) ||
        '';
      if (en) {
        return action === 'inspect'
          ? 'Inspect live UI control tree'
          : `UI ${action}${target ? `: ${target}` : ''}`;
      }
      return action === 'inspect'
        ? '读取当前界面语义控件树'
        : `操控界面控件（${action}${target ? ` · ${target}` : ''}）`;
    },
    execute: async (
      ctx: CapabilityExecutionContext,
      rawArgs: z.infer<typeof semanticUiSchema>,
    ): Promise<CapabilityExecutionResult> => {
      const parsed = semanticUiSchema.parse(rawArgs);
      if (!ctx.runtime?.executeSemanticUi) {
        const unavailable: AssistantToolRunRecord['result'] = {
          ok: false,
          tool: 'semantic_ui',
          error: ctx.en
            ? 'Semantic UI runtime bridge is unavailable.'
            : '语义 UI 运行时桥接不可用。',
        };
        return { fullResult: unavailable };
      }
      const out = await ctx.runtime.executeSemanticUi({ rawArgs: parsed });
      return {
        fullResult: out.fullResult,
        modelPayloadSource: out.modelPayloadSource ?? out.fullResult,
        recordedToolName: 'semantic_ui',
        recordedArgs: parsed,
      };
    },
  },
  {
    id: 'agent_native.delegate_subtask',
    toolName: 'delegate_subtask',
    domain: 'planning',
    safetyTier: 'read',
    alwaysOn: true,
    mutating: false,
    description:
      'Delegate a heavy multi-dataset analytical or research sub-problem to an isolated, persona-free sub-agent context equipped with `sandbox_exec` and read-only tools. Returns only a concise structured conclusion so intermediate exploration does not bloat the main conversation context.',
    promptSummaryEn:
      'Run a heavy analytical or multi-domain research sub-task in an isolated sub-context and return distilled findings.',
    promptSummaryZh:
      '将跨模块重度分析或检索子任务委派至独立子上下文执行，仅汇回精炼结论以保持主上下文干净。',
    inputSchema: delegateSubtaskSchema,
    formatCallSummary: (args, en) => {
      const obj =
        typeof args.objective === 'string' ? args.objective.trim().slice(0, 48) : '';
      if (en) {
        return obj ? `Delegate sub-task: ${obj}` : 'Delegate analytical sub-task';
      }
      return obj ? `委派独立子任务：${obj}` : '委派独立分析子任务';
    },
    execute: async (
      ctx: CapabilityExecutionContext,
      rawArgs: z.infer<typeof delegateSubtaskSchema>,
    ): Promise<CapabilityExecutionResult> => {
      const parsed = delegateSubtaskSchema.parse(rawArgs);
      if (!ctx.runtime?.executeDelegateSubtask) {
        const unavailable: AssistantToolRunRecord['result'] = {
          ok: false,
          tool: 'delegate_subtask',
          error: ctx.en
            ? 'Sub-task delegation is unavailable in this turn.'
            : '当前轮次未启用子任务委派执行器。',
        };
        return { fullResult: unavailable };
      }
      const out = await ctx.runtime.executeDelegateSubtask(parsed);
      return {
        fullResult: out.fullResult,
        modelPayloadSource: out.modelPayloadSource ?? out.fullResult,
        recordedToolName: 'delegate_subtask',
        recordedArgs: parsed,
      };
    },
  },
];
