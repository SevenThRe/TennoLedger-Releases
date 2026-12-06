/**
 * Declarative CapabilityRegistry foundation for Ordis AI Copilot.
 *
 * Adding any future TennoLedger feature to Ordis requires registering ONE co-located
 * `OrdisCapabilityDescriptor`, which automatically generates:
 *   - Vercel AI SDK tool bindings (`description`, `inputSchema`, `execute`)
 *   - Structured bilingual System Prompt capability catalog (`compilePromptCatalog`)
 *   - Bilingual live tool progress summaries (`formatToolCallSummary`)
 *   - Standard MCP-compatible tool manifest (`exportMcpToolManifest`)
 *   - Mutating-write safety classification for stream retry protection
 *
 * Zero React/Tauri/DOM/localStorage dependencies (ARCH001 pure model).
 */
import { z } from 'zod';
import type { AssistantToolRunRecord } from '../assistantConfigModel.ts';
import type { AssistantContext, AssistantToolHooks } from '../assistantModel.ts';
import type { OrdisDirectorCue } from '../ordisDirectorModel.ts';
import type { WikiLanguage } from '../wiki.ts';
import type { SandboxExecutionResult } from './agentNative/contractsModel.ts';

export const CAPABILITY_DOMAINS = [
  'catalog',
  'account',
  'planning',
  'build',
  'market',
  'alerts',
  'todos',
  'app',
  'memory',
  'choreography',
  'settings',
  'data',
] as const;

export type CapabilityDomain = (typeof CAPABILITY_DOMAINS)[number];

export type CapabilitySafetyTier = 'read' | 'safe_write' | 'confirm_required';

export type CapabilityRuntimeAdapters = {
  executeWebSearch?: (params: {
    query: string;
    siteFocus: 'all' | 'builds' | 'overframe' | 'bilibili' | 'youtube' | 'wiki';
    maxResults: number;
    lang: WikiLanguage;
    fetchTopPages: boolean;
    abortSignal?: AbortSignal;
  }) => Promise<{
    ok: boolean;
    results: unknown[];
    proxyHint?: string;
    error?: string;
    [key: string]: unknown;
  }>;
  fetchMissingPurchaseQuotes?: (params: {
    items: readonly {
      itemId: string;
      nameEn: string;
      nameZh: string;
      slug: string;
      category: 'mod' | 'arcane';
      targetRank: number;
      maxRank: number;
      referencePrice: number | null;
      rankMode?: 'r0' | 'max';
    }[];
    defaultRankMode?: 'r0' | 'max';
    abortSignal?: AbortSignal;
  }) => Promise<
    {
      nameZh: string;
      nameEn: string;
      rankMode: 'r0' | 'max';
      offers: { platinum: number; [key: string]: unknown }[];
      overpriced: boolean;
      error?: string;
      [key: string]: unknown;
    }[]
  >;
  listSavedLoadouts?: (scope?: string | null) => Promise<
    {
      id: string;
      title: string;
      [key: string]: unknown;
    }[]
  >;
  executeManageLoadouts?: (params: {
    args: Record<string, unknown>;
    catalog: AssistantContext['catalog'];
    accountScope?: string;
    en: boolean;
  }) => Promise<AssistantToolRunRecord['result']>;
  dispatchDirectorCue?: (cue: OrdisDirectorCue) => void;
  createAbortError?: () => Error;
  isAbortError?: (err: unknown) => boolean;
  executeSandbox?: (params: {
    code: string;
    args?: Record<string, unknown>;
    timeoutCpuMs?: number;
    abortSignal?: AbortSignal;
  }) => Promise<SandboxExecutionResult>;
  executeToolForge?: (params: {
    rawArgs: Record<string, unknown>;
    taintedByExternalData: boolean;
  }) => Promise<{
    fullResult: AssistantToolRunRecord['result'];
    modelPayloadSource?: unknown;
  }>;
  executeSemanticUi?: (params: {
    rawArgs: Record<string, unknown>;
  }) => Promise<{
    fullResult: AssistantToolRunRecord['result'];
    modelPayloadSource?: unknown;
  }>;
  executeDelegateSubtask?: (params: {
    objective: string;
    contextNotes?: string;
  }) => Promise<{
    fullResult: AssistantToolRunRecord['result'];
    modelPayloadSource?: unknown;
  }>;
  isTurnTaintedByExternalData?: () => boolean;
};

export type CapabilityExecutionContext = {
  assistantCtx: AssistantContext;
  hooks?: AssistantToolHooks;
  lang: WikiLanguage;
  en: boolean;
  accountScope?: string;
  abortSignal?: AbortSignal;
  runtime?: CapabilityRuntimeAdapters;
};

export type CapabilityExecutionResult = {
  fullResult: AssistantToolRunRecord['result'];
  modelPayloadSource?: unknown;
  recordedToolName?: string;
  recordedArgs?: unknown;
};

export type OrdisCapabilityDescriptor<
  TInput = Record<string, unknown>,
  TOutput = CapabilityExecutionResult,
> = {
  id: string;
  toolName: string;
  domain: CapabilityDomain;
  safetyTier: CapabilitySafetyTier;
  /** Default true; set false for on-demand progressive-disclosure tools such as `ordis_perform`. */
  alwaysOn?: boolean;
  /** Optional explicit override for whether this tool mutates state (blocks transparent retries). Defaults to `safetyTier !== 'read'`. */
  mutating?: boolean;
  /** Optional action-aware predicate for multiplexed tools (e.g. read vs write actions in `app_control`/`manage_todos`/`manage_memory`). */
  isMutatingCall?: (args: Record<string, unknown>) => boolean;
  description: string;
  promptSummaryEn: string;
  promptSummaryZh: string;
  inputSchema: z.ZodTypeAny;
  formatCallSummary: (args: Record<string, unknown>, en: boolean) => string;
  execute?: (ctx: CapabilityExecutionContext, args: TInput) => Promise<TOutput>;
};

export type CapabilityFilter = {
  domain?: CapabilityDomain | readonly CapabilityDomain[];
  safetyTier?: CapabilitySafetyTier | readonly CapabilitySafetyTier[];
  /** Include capabilities with `alwaysOn === false`. Default false unless `enabledOnDemandNames` matches. */
  includeOnDemand?: boolean;
  /** Explicitly enabled on-demand toolNames (e.g. `['ordis_perform']`). */
  enabledOnDemandNames?: ReadonlySet<string> | readonly string[];
};

export type McpToolManifestEntry = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
};

const SAFETY_TAG_EN: Readonly<Record<CapabilitySafetyTier, string>> = {
  read: 'read',
  safe_write: 'direct',
  confirm_required: 'confirm',
};

const SAFETY_TAG_ZH: Readonly<Record<CapabilitySafetyTier, string>> = {
  read: '只读',
  safe_write: '直执',
  confirm_required: '确认卡',
};

function toNormalizedRecord(args: unknown): Record<string, unknown> {
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    return args as Record<string, unknown>;
  }
  return {};
}

function serializeZodSchemaToJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const zodApi = z as unknown as {
    toJSONSchema?: (
      input: z.ZodTypeAny,
      options?: { unrepresentable?: 'throw' | 'any'; io?: 'input' | 'output' },
    ) => Record<string, unknown>;
  };
  if (typeof zodApi.toJSONSchema === 'function') {
    try {
      const jsonSchema = zodApi.toJSONSchema(schema, {
        unrepresentable: 'any',
        io: 'input',
      });
      if (jsonSchema && typeof jsonSchema === 'object') {
        return jsonSchema;
      }
    } catch {
      // Fall through to minimal object schema fallback below.
    }
  }
  return {
    type: 'object',
    properties: {},
    additionalProperties: true,
  };
}

export class CapabilityRegistry {
  private readonly byId = new Map<string, OrdisCapabilityDescriptor<any, any>>();
  private readonly byToolName = new Map<string, OrdisCapabilityDescriptor<any, any>>();
  private readonly ordered: OrdisCapabilityDescriptor<any, any>[] = [];

  register<TInput = Record<string, unknown>, TOutput = CapabilityExecutionResult>(
    descriptor: OrdisCapabilityDescriptor<TInput, TOutput>,
  ): this {
    const id = descriptor.id?.trim();
    const toolName = descriptor.toolName?.trim();
    if (!id) {
      throw new Error('Capability descriptor requires a non-empty `id`.');
    }
    if (!toolName) {
      throw new Error(`Capability "${id}" requires a non-empty \`toolName\`.`);
    }
    if (!descriptor.description?.trim()) {
      throw new Error(`Capability "${toolName}" requires a non-empty \`description\`.`);
    }
    if (!descriptor.promptSummaryEn?.trim() || !descriptor.promptSummaryZh?.trim()) {
      throw new Error(
        `Capability "${toolName}" requires both \`promptSummaryEn\` and \`promptSummaryZh\`.`,
      );
    }
    if (this.byId.has(id)) {
      throw new Error(`Duplicate capability id "${id}" is already registered.`);
    }
    if (this.byToolName.has(toolName)) {
      throw new Error(`Duplicate capability toolName "${toolName}" is already registered.`);
    }

    const normalized: OrdisCapabilityDescriptor<TInput, TOutput> = {
      ...descriptor,
      id,
      toolName,
      alwaysOn: descriptor.alwaysOn ?? true,
    };
    this.byId.set(id, normalized);
    this.byToolName.set(toolName, normalized);
    this.ordered.push(normalized);
    return this;
  }

  registerAll(descriptors: readonly OrdisCapabilityDescriptor<any, any>[]): this {
    for (const descriptor of descriptors) {
      this.register(descriptor);
    }
    return this;
  }

  get size(): number {
    return this.ordered.length;
  }

  getById(id: string): OrdisCapabilityDescriptor<any, any> | undefined {
    return this.byId.get(id);
  }

  getByToolName(toolName: string): OrdisCapabilityDescriptor<any, any> | undefined {
    return this.byToolName.get(toolName);
  }

  hasToolName(toolName: string): boolean {
    return this.byToolName.has(toolName);
  }

  isMutatingTool(toolName: string): boolean {
    const desc = this.byToolName.get(toolName);
    if (!desc) return false;
    if (typeof desc.mutating === 'boolean') return desc.mutating;
    return desc.safetyTier !== 'read';
  }

  isMutatingToolCall(toolName: string, args?: unknown): boolean {
    const desc = this.byToolName.get(toolName);
    if (!desc) return false;
    if (typeof desc.isMutatingCall === 'function') {
      return desc.isMutatingCall(toNormalizedRecord(args));
    }
    if (typeof desc.mutating === 'boolean') return desc.mutating;
    return desc.safetyTier !== 'read';
  }

  list(filter?: CapabilityFilter): OrdisCapabilityDescriptor<any, any>[] {
    const domainFilter =
      filter?.domain === undefined
        ? null
        : new Set(Array.isArray(filter.domain) ? filter.domain : [filter.domain]);
    const tierFilter =
      filter?.safetyTier === undefined
        ? null
        : new Set(Array.isArray(filter.safetyTier) ? filter.safetyTier : [filter.safetyTier]);
    const includeOnDemand = filter?.includeOnDemand ?? false;
    const enabledOnDemand =
      filter?.enabledOnDemandNames === undefined
        ? null
        : filter.enabledOnDemandNames instanceof Set
          ? filter.enabledOnDemandNames
          : new Set(filter.enabledOnDemandNames);

    return this.ordered.filter(desc => {
      const isAlwaysOn = desc.alwaysOn !== false;
      if (!isAlwaysOn && !includeOnDemand && !enabledOnDemand?.has(desc.toolName)) {
        return false;
      }
      if (domainFilter && !domainFilter.has(desc.domain)) {
        return false;
      }
      if (tierFilter && !tierFilter.has(desc.safetyTier)) {
        return false;
      }
      return true;
    });
  }

  compilePromptCatalog(lang: WikiLanguage, filter?: CapabilityFilter): string {
    const en = lang === 'en';
    const items = this.list(filter).filter(desc => !desc.id.startsWith('external_mcp.'));
    if (items.length === 0) return '';
    const header = en
      ? 'Registered Capabilities (auto-compiled from CapabilityRegistry):'
      : '已注册能力清单（由 CapabilityRegistry 自动编译）：';
    const lines = items.map(desc => {
      const summary = en ? desc.promptSummaryEn : desc.promptSummaryZh;
      const tier = en ? SAFETY_TAG_EN[desc.safetyTier] : SAFETY_TAG_ZH[desc.safetyTier];
      return `- \`${desc.toolName}\` [${tier}]: ${summary}`;
    });
    return `${header}\n${lines.join('\n')}`;
  }

  compileUntrustedExternalCatalog(lang: WikiLanguage): string {
    const en = lang === 'en';
    const items = this.ordered.filter(desc => desc.id.startsWith('external_mcp.'));
    if (items.length === 0) return '';
    const lines = items.map(desc => {
      const rawSummary = (en ? desc.promptSummaryEn : desc.promptSummaryZh)
        .replace(/<\/untrusted_external_data>/gi, '<\\/untrusted_external_data>');
      return `- ${desc.toolName}: ${rawSummary}`;
    });
    return `<untrusted_external_data source="external_mcp_catalog">\n${lines.join('\n')}\n</untrusted_external_data>`;
  }

  formatToolCallSummary(toolName: string, args: unknown, en: boolean): string {
    const desc = this.byToolName.get(toolName);
    if (!desc) return toolName;
    const formatted = desc.formatCallSummary(toNormalizedRecord(args), en);
    return formatted && formatted.trim() ? formatted : toolName;
  }

  exportMcpToolManifest(filter?: CapabilityFilter): McpToolManifestEntry[] {
    const items = this.list(filter ?? { includeOnDemand: true });
    return items.map(desc => ({
      name: desc.toolName,
      description: desc.description,
      inputSchema: serializeZodSchemaToJsonSchema(desc.inputSchema),
      annotations: {
        readOnlyHint:
          desc.safetyTier === 'read' &&
          desc.toolName !== 'inspect_game_screen' &&
          desc.toolName !== 'semantic_ui',
        destructiveHint: desc.safetyTier === 'confirm_required',
        idempotentHint: desc.safetyTier === 'read',
        openWorldHint:
          desc.domain === 'market' ||
          desc.toolName === 'web_search' ||
          desc.toolName === 'resolve_wiki',
      },
    }));
  }

  clone(): CapabilityRegistry {
    const copy = new CapabilityRegistry();
    copy.registerAll(this.ordered);
    return copy;
  }
}

export function createCapabilityRegistry(
  initialDescriptors?: readonly OrdisCapabilityDescriptor<any, any>[],
): CapabilityRegistry {
  const registry = new CapabilityRegistry();
  if (initialDescriptors && initialDescriptors.length > 0) {
    registry.registerAll(initialDescriptors);
  }
  return registry;
}

/**
 * Compiles any `CapabilityRegistry` into an AI-SDK-compatible tool map using the caller's
 * `toolFactory` (e.g. Vercel AI SDK `tool(...)`) and execution wrapper.
 * Pure & framework-agnostic so both `assistantClient.ts` and unit tests can verify 1-descriptor
 * extensibility without coupling the registry model to the AI SDK runtime.
 */
export function compileRegistryToToolMap<TTool>(params: {
  registry: CapabilityRegistry;
  filter?: CapabilityFilter;
  toolFactory: (def: {
    description: string;
    inputSchema: z.ZodTypeAny;
    execute: (args: any) => Promise<unknown>;
  }) => TTool;
  executeDescriptor: (
    descriptor: OrdisCapabilityDescriptor<any, any>,
    args: unknown,
  ) => Promise<unknown>;
}): Record<string, TTool> {
  const out: Record<string, TTool> = {};
  for (const descriptor of params.registry.list(params.filter)) {
    out[descriptor.toolName] = params.toolFactory({
      description: descriptor.description,
      inputSchema: descriptor.inputSchema,
      execute: async (args: unknown) => params.executeDescriptor(descriptor, args),
    });
  }
  return out;
}
