import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { z } from 'zod';
import { native } from '../api.ts';
import type { AssistantToolRunRecord } from '../assistantConfigModel.ts';
import type { AssistantContext, AssistantToolHooks } from '../assistantModel.ts';
import type { WikiLanguage } from '../wiki.ts';
import { DEFAULT_CAPABILITY_REGISTRY } from './capabilities/index.ts';
import type {
  CapabilityRegistry,
  CapabilityRuntimeAdapters,
  McpToolManifestEntry,
  OrdisCapabilityDescriptor,
} from './capabilityRegistryModel.ts';
import { fetchMissingPurchaseQuotes } from './loadoutRuntime.ts';
import { executeWebSearch } from './webSearchRuntime.ts';
import {
  DEFAULT_LOCAL_MCP_PORT,
  MCP_SERVERS_STORAGE_KEY,
  buildExternalMcpToolName,
  classifyExternalMcpSafetyTier,
  isValidMcpBearerProfileId,
  parseStoredExternalMcpServers,
  serializeExternalMcpServers,
  validateMcpServerUrl,
  wrapExternalMcpToolOutput,
  type ExternalMcpCallResult,
  type ExternalMcpDiscoveryResult,
  type ExternalMcpServerConfig,
  type ExternalMcpToolDef,
  type LocalMcpServerStatus,
} from './mcpModel.ts';

export const MCP_SERVERS_UPDATED_EVENT = 'tennoledger:mcp-servers-updated';
export const MCP_INVOKE_FRONTEND_TOOL_EVENT = 'mcp-invoke-frontend-tool';

export type McpInvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

export type McpListenFn = <T>(
  event: string,
  handler: (evt: { payload: T }) => void,
) => Promise<() => void>;

export type McpFrontendToolInvokePayload = {
  requestId: string;
  toolName: string;
  arguments: Record<string, unknown>;
};

export type McpRuntimeAdapterOptions = {
  invokeImpl?: McpInvokeFn;
  forceNative?: boolean;
};

function resolveInvoke(options?: McpRuntimeAdapterOptions): McpInvokeFn | null {
  if (options?.invokeImpl) return options.invokeImpl;
  const isNative = options?.forceNative ?? native;
  if (!isNative) return null;
  return <T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args);
}

export const LOCAL_MCP_EXCLUDED_READ_TOOLS: ReadonlySet<string> = new Set([
  'inspect_game_screen',
  'semantic_ui',
  'delegate_subtask',
  'sandbox_exec',
]);

export function exportLocalMcpReadOnlyManifest(
  registry: CapabilityRegistry = DEFAULT_CAPABILITY_REGISTRY,
): McpToolManifestEntry[] {
  return registry
    .exportMcpToolManifest()
    .filter(
      entry =>
        entry.annotations.readOnlyHint === true &&
        !LOCAL_MCP_EXCLUDED_READ_TOOLS.has(entry.name),
    );
}

export function buildLocalMcpReadOnlyRuntime(
  overrides?: Partial<CapabilityRuntimeAdapters>,
): CapabilityRuntimeAdapters {
  return {
    executeWebSearch: req => executeWebSearch(req),
    fetchMissingPurchaseQuotes: req => fetchMissingPurchaseQuotes(req),
    createAbortError: () => Object.assign(new Error('Request aborted'), { name: 'AbortError' }),
    isAbortError: err => err instanceof Error && err.name === 'AbortError',
    ...overrides,
  };
}

export async function executeLocalMcpReadOnlyTool(params: {
  toolName: string;
  args: Record<string, unknown>;
  registry?: CapabilityRegistry;
  resolveContext: () => Promise<{
    assistantCtx: AssistantContext;
    hooks?: AssistantToolHooks;
    lang: WikiLanguage;
    en: boolean;
    accountScope?: string;
    runtime?: Partial<CapabilityRuntimeAdapters>;
  } | null>;
}): Promise<{ contentJson: string; isError: boolean }> {
  const reg = params.registry ?? DEFAULT_CAPABILITY_REGISTRY;
  const desc = reg.getByToolName(params.toolName);
  if (
    !desc ||
    desc.safetyTier !== 'read' ||
    LOCAL_MCP_EXCLUDED_READ_TOOLS.has(desc.toolName) ||
    reg.isMutatingToolCall(params.toolName, params.args) ||
    !desc.execute
  ) {
    return {
      contentJson: JSON.stringify({
        ok: false,
        error: `Unsupported read-only tool: ${params.toolName}`,
      }),
      isError: true,
    };
  }
  const parsed = desc.inputSchema.safeParse(params.args);
  if (!parsed.success) {
    return {
      contentJson: JSON.stringify({ ok: false, error: parsed.error.message }),
      isError: true,
    };
  }
  if (reg.isMutatingToolCall(params.toolName, parsed.data)) {
    return {
      contentJson: JSON.stringify({
        ok: false,
        error: `Mutating option blocked over read-only MCP: ${params.toolName}`,
      }),
      isError: true,
    };
  }
  const resolved = await params.resolveContext();
  if (!resolved) {
    return {
      contentJson: JSON.stringify({ ok: false, error: 'Static catalog unavailable' }),
      isError: true,
    };
  }
  const runtime = buildLocalMcpReadOnlyRuntime(resolved.runtime);
  const out = await desc.execute(
    {
      assistantCtx: resolved.assistantCtx,
      hooks: resolved.hooks,
      runtime,
      lang: resolved.lang,
      en: resolved.en,
      accountScope: resolved.accountScope,
    },
    parsed.data as Record<string, unknown>,
  );
  const rawOut = out.modelPayloadSource ?? out.fullResult;
  const sanitized =
    rawOut && typeof rawOut === 'object' && !Array.isArray(rawOut)
      ? Object.fromEntries(
          Object.entries(rawOut as Record<string, unknown>).filter(
            ([k]) => k !== '__ordisMultimodalImage',
          ),
        )
      : rawOut;
  return {
    contentJson: JSON.stringify(sanitized),
    isError: !out.fullResult.ok,
  };
}

export async function startLocalMcpServer(
  port?: number,
  options?: McpRuntimeAdapterOptions & { registry?: CapabilityRegistry },
): Promise<LocalMcpServerStatus> {
  const invokeFn = resolveInvoke(options);
  if (!invokeFn) {
    throw new Error('ERR::MCP_SERVER_NOT_RUNNING');
  }
  const normalizedPort =
    typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535
      ? port
      : undefined;
  const manifest = exportLocalMcpReadOnlyManifest(options?.registry ?? DEFAULT_CAPABILITY_REGISTRY);
  return await invokeFn<LocalMcpServerStatus>('mcp_server_start', {
    ...(normalizedPort !== undefined ? { port: normalizedPort } : {}),
    manifest,
  });
}

export async function syncLocalMcpManifest(
  registry: CapabilityRegistry = DEFAULT_CAPABILITY_REGISTRY,
  options?: McpRuntimeAdapterOptions,
): Promise<number> {
  const invokeFn = resolveInvoke(options);
  if (!invokeFn) return 0;
  const manifest = exportLocalMcpReadOnlyManifest(registry);
  return await invokeFn<number>('mcp_server_sync_manifest', { manifest });
}

export async function stopLocalMcpServer(options?: McpRuntimeAdapterOptions): Promise<boolean> {
  const invokeFn = resolveInvoke(options);
  if (!invokeFn) return false;
  return await invokeFn<boolean>('mcp_server_stop');
}

export async function getLocalMcpServerStatus(
  options?: McpRuntimeAdapterOptions,
): Promise<LocalMcpServerStatus> {
  const invokeFn = resolveInvoke(options);
  if (!invokeFn) {
    return {
      running: false,
      url: '',
      port: DEFAULT_LOCAL_MCP_PORT,
      toolCount: 0,
      authHeaderPreview: '',
    };
  }
  return await invokeFn<LocalMcpServerStatus>('mcp_server_status');
}

export async function getLocalMcpClientConfigSnippet(
  options?: McpRuntimeAdapterOptions,
): Promise<string> {
  const invokeFn = resolveInvoke(options);
  if (!invokeFn) {
    throw new Error('ERR::MCP_SERVER_NOT_RUNNING');
  }
  return await invokeFn<string>('mcp_server_get_client_config');
}

export function installLocalMcpFrontendToolBridge(
  executeReadOnlyTool: (
    toolName: string,
    args: Record<string, unknown>,
  ) => Promise<{ contentJson: string; isError: boolean }>,
  options?: McpRuntimeAdapterOptions & {
    registry?: CapabilityRegistry;
    listenImpl?: McpListenFn;
  },
): () => void {
  const invokeFn = resolveInvoke(options);
  const isNative = options?.forceNative ?? native;
  const listenFn: McpListenFn | null =
    options?.listenImpl ??
    (isNative
      ? <T>(event: string, handler: (evt: { payload: T }) => void) =>
          listen<T>(event, handler)
      : null);

  if (!invokeFn || !listenFn) {
    return () => {};
  }

  let disposed = false;
  let unlistenFn: (() => void) | null = null;

  const handleInvokeRequest = async (rawPayload: unknown): Promise<void> => {
    if (disposed || !rawPayload || typeof rawPayload !== 'object') return;
    const payload = rawPayload as Record<string, unknown>;
    const requestId = typeof payload.requestId === 'string' ? payload.requestId.trim() : '';
    if (!requestId) return;

    const toolName = typeof payload.toolName === 'string' ? payload.toolName.trim() : '';
    const safeArgs =
      payload.arguments && typeof payload.arguments === 'object' && !Array.isArray(payload.arguments)
        ? (payload.arguments as Record<string, unknown>)
        : {};

    const reg = options?.registry ?? DEFAULT_CAPABILITY_REGISTRY;
    const allowedTools = exportLocalMcpReadOnlyManifest(reg);
    const isAllowed =
      Boolean(toolName) &&
      allowedTools.some(entry => entry.name === toolName) &&
      !reg.isMutatingToolCall(toolName, safeArgs);

    if (!isAllowed) {
      await invokeFn('mcp_server_deliver_tool_result', {
        requestId,
        contentJson: JSON.stringify({
          ok: false,
          error: `Tool "${toolName}" is not permitted by the read-only local MCP manifest.`,
        }),
        isError: true,
      }).catch(() => {});
      return;
    }

    try {
      const result = await executeReadOnlyTool(toolName, safeArgs);
      const contentJson =
        typeof result?.contentJson === 'string'
          ? result.contentJson
          : JSON.stringify(result ?? null);
      await invokeFn('mcp_server_deliver_tool_result', {
        requestId,
        contentJson,
        isError: Boolean(result?.isError),
      }).catch(() => {});
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      await invokeFn('mcp_server_deliver_tool_result', {
        requestId,
        contentJson: JSON.stringify({ ok: false, error: errMsg }),
        isError: true,
      }).catch(() => {});
    }
  };

  void listenFn<McpFrontendToolInvokePayload>(MCP_INVOKE_FRONTEND_TOOL_EVENT, evt => {
    if (disposed) return;
    void handleInvokeRequest(evt.payload);
  })
    .then(unlisten => {
      if (disposed) {
        unlisten();
      } else {
        unlistenFn = unlisten;
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    if (unlistenFn) {
      const fn = unlistenFn;
      unlistenFn = null;
      fn();
    }
  };
}

export function loadExternalMcpServers(): ExternalMcpServerConfig[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    return parseStoredExternalMcpServers(localStorage.getItem(MCP_SERVERS_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function saveExternalMcpServers(
  servers: readonly ExternalMcpServerConfig[],
): ExternalMcpServerConfig[] {
  const serialized = serializeExternalMcpServers(servers);
  const normalized = parseStoredExternalMcpServers(serialized);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(MCP_SERVERS_STORAGE_KEY, serialized);
    } catch {
      // Ignore storage quota errors
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new Event(MCP_SERVERS_UPDATED_EVENT));
    } catch {
      // Ignore non-browser environments
    }
  }
  return normalized;
}

export async function discoverExternalMcpServerTools(
  serverId: string,
  options?: McpRuntimeAdapterOptions & {
    servers?: readonly ExternalMcpServerConfig[];
    persist?: boolean;
  },
): Promise<{
  server: ExternalMcpServerConfig;
  discovery: ExternalMcpDiscoveryResult;
}> {
  const currentList = options?.servers ? [...options.servers] : loadExternalMcpServers();
  const idx = currentList.findIndex(s => s.id === serverId);
  if (idx === -1) {
    throw new Error(`External MCP server "${serverId}" not found.`);
  }
  const server = currentList[idx];
  const urlCheck = validateMcpServerUrl(server.url);
  if (!urlCheck.ok) {
    throw new Error('ERR::MCP_CLIENT_URL_INVALID');
  }
  const invokeFn = resolveInvoke(options);
  if (!invokeFn) {
    throw new Error('ERR::MCP_CLIENT_REQUEST_FAILED');
  }

  const safeBearerProfileId = isValidMcpBearerProfileId(server.bearerProfileId)
    ? server.bearerProfileId.trim()
    : undefined;
  const discovery = await invokeFn<ExternalMcpDiscoveryResult>('mcp_client_discover_tools', {
    serverUrl: urlCheck.normalizedUrl,
    ...(safeBearerProfileId ? { bearerProfileId: safeBearerProfileId } : {}),
  });

  const discoveredTools: ExternalMcpToolDef[] = Array.isArray(discovery.tools)
    ? discovery.tools
        .filter((t): t is ExternalMcpToolDef => Boolean(t && typeof t.name === 'string' && t.name.trim()))
        .map(t => ({
          name: t.name.trim(),
          ...(typeof t.description === 'string' && t.description.trim()
            ? { description: t.description.trim() }
            : {}),
          ...(t.inputSchema && typeof t.inputSchema === 'object' && !Array.isArray(t.inputSchema)
            ? { inputSchema: t.inputSchema }
            : {}),
          ...(t.annotations && typeof t.annotations === 'object'
            ? { annotations: { ...t.annotations } }
            : {}),
        }))
    : [];

  const discoveredAtMs = Date.now();
  let updatedServer: ExternalMcpServerConfig = {
    ...server,
    url: urlCheck.normalizedUrl,
    discoveredTools,
    lastDiscoveredAtMs: discoveredAtMs,
  };

  if (options?.persist !== false) {
    // Merge into the latest stored list
    const latestList = loadExternalMcpServers();
    const latestIdx = latestList.findIndex(s => s.id === serverId);
    const latest = latestIdx >= 0 ? latestList[latestIdx] : undefined;
    const latestCheck = latest ? validateMcpServerUrl(latest.url) : null;
    if (
      latest &&
      (latest.url === server.url ||
        latest.url === urlCheck.normalizedUrl ||
        (latestCheck?.ok && latestCheck.normalizedUrl === urlCheck.normalizedUrl))
    ) {
      updatedServer = {
        ...latest,
        url: urlCheck.normalizedUrl,
        discoveredTools,
        lastDiscoveredAtMs: discoveredAtMs,
      };
      const nextList = [...latestList];
      nextList[latestIdx] = updatedServer;
      saveExternalMcpServers(nextList);
    }
  }

  return { server: updatedServer, discovery };
}

function createMcpAbortError(): Error {
  return Object.assign(new Error('Request aborted'), { name: 'AbortError' });
}

function isMcpAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function generateMcpRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `mcp-${crypto.randomUUID()}`;
  }
  return `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function callExternalMcpTool(params: {
  serverUrl: string;
  toolName: string;
  arguments?: Record<string, unknown>;
  bearerProfileId?: string;
  requestId?: string;
  abortSignal?: AbortSignal;
  invokeImpl?: McpInvokeFn;
  forceNative?: boolean;
}): Promise<ExternalMcpCallResult> {
  if (params.abortSignal?.aborted) {
    throw createMcpAbortError();
  }
  const urlCheck = validateMcpServerUrl(params.serverUrl);
  if (!urlCheck.ok) {
    throw new Error('ERR::MCP_CLIENT_URL_INVALID');
  }
  const invokeFn = resolveInvoke({
    invokeImpl: params.invokeImpl,
    forceNative: params.forceNative,
  });
  if (!invokeFn) {
    throw new Error('ERR::MCP_CLIENT_REQUEST_FAILED');
  }
  const safeBearerProfileId = isValidMcpBearerProfileId(params.bearerProfileId)
    ? params.bearerProfileId.trim()
    : undefined;
  const requestId = params.requestId?.trim() || generateMcpRequestId();
  const callPromise = invokeFn<ExternalMcpCallResult>('mcp_client_call_tool', {
    requestId,
    serverUrl: urlCheck.normalizedUrl,
    toolName: params.toolName,
    arguments: params.arguments ?? {},
    ...(safeBearerProfileId ? { bearerProfileId: safeBearerProfileId } : {}),
  });
  const signal = params.abortSignal;
  if (!signal) {
    return await callPromise;
  }
  return await new Promise<ExternalMcpCallResult>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      void invokeFn('mcp_client_cancel', { requestId }).catch(() => {});
      reject(createMcpAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    callPromise.then(
      res => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(res);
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

function buildZodSchemaFromMcpInputSchema(inputSchema?: Record<string, unknown>): z.ZodTypeAny {
  if (!inputSchema || typeof inputSchema !== 'object' || Array.isArray(inputSchema)) {
    return z.record(z.string(), z.unknown());
  }
  const rawProps = inputSchema.properties;
  if (!rawProps || typeof rawProps !== 'object' || Array.isArray(rawProps)) {
    return z.record(z.string(), z.unknown());
  }
  const requiredSet = new Set(
    Array.isArray(inputSchema.required)
      ? inputSchema.required.filter((k): k is string => typeof k === 'string')
      : [],
  );
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, rawField] of Object.entries(rawProps as Record<string, unknown>)) {
    const fieldObj =
      rawField && typeof rawField === 'object' && !Array.isArray(rawField)
        ? (rawField as Record<string, unknown>)
        : {};
    let fieldSchema: z.ZodTypeAny;
    switch (fieldObj.type) {
      case 'string':
        fieldSchema = z.string();
        break;
      case 'number':
      case 'integer':
        fieldSchema = z.number();
        break;
      case 'boolean':
        fieldSchema = z.boolean();
        break;
      case 'array':
        fieldSchema = z.array(z.unknown());
        break;
      case 'object':
        fieldSchema = z.record(z.string(), z.unknown());
        break;
      default:
        fieldSchema = z.unknown();
        break;
    }
    if (typeof fieldObj.description === 'string' && fieldObj.description.trim()) {
      fieldSchema = fieldSchema.describe(fieldObj.description.trim().slice(0, 200));
    }
    if (!requiredSet.has(key)) {
      fieldSchema = fieldSchema.optional();
    }
    shape[key] = fieldSchema;
  }
  return z.looseObject(shape);
}

export function buildRegistryWithExternalMcpTools(
  baseRegistry: CapabilityRegistry,
  servers?: readonly ExternalMcpServerConfig[],
  options?: McpRuntimeAdapterOptions & {
    callToolImpl?: typeof callExternalMcpTool;
  },
): CapabilityRegistry {
  const cloned = baseRegistry.clone();
  const list = servers ?? loadExternalMcpServers();
  const callTool = options?.callToolImpl ?? callExternalMcpTool;

  type MountCandidate = {
    server: ExternalMcpServerConfig;
    normalizedUrl: string;
    tool: ExternalMcpToolDef;
    baseMountedName: string;
  };
  const candidates: MountCandidate[] = [];
  const seenIdentityKeys = new Set<string>();
  const baseNameCounts = new Map<string, number>();

  for (const server of list) {
    if (!server.enabled) continue;
    const urlCheck = validateMcpServerUrl(server.url);
    if (!urlCheck.ok) continue;

    for (const tool of server.discoveredTools) {
      const safetyTier = classifyExternalMcpSafetyTier(tool, server.allowDirectRead);
      if (safetyTier !== 'read') continue;

      const identityKey = `${server.id}::${tool.name}`;
      if (seenIdentityKeys.has(identityKey)) continue;
      seenIdentityKeys.add(identityKey);

      const baseMountedName = buildExternalMcpToolName(server.id, tool.name);
      baseNameCounts.set(baseMountedName, (baseNameCounts.get(baseMountedName) ?? 0) + 1);
      candidates.push({
        server,
        normalizedUrl: urlCheck.normalizedUrl,
        tool,
        baseMountedName,
      });
    }
  }

  for (const candidate of candidates) {
    const { server, normalizedUrl, tool, baseMountedName } = candidate;
    let mountedToolName =
      (baseNameCounts.get(baseMountedName) ?? 0) > 1 || cloned.hasToolName(baseMountedName)
        ? buildExternalMcpToolName(server.id, tool.name, { forceHash: true })
        : baseMountedName;
    if (cloned.hasToolName(mountedToolName)) {
      let attempt = 2;
      while (cloned.hasToolName(mountedToolName)) {
        mountedToolName = buildExternalMcpToolName(server.id, tool.name, {
          forceHash: true,
          disambiguator: String(attempt),
        });
        attempt += 1;
      }
    }

    const safeServerName = server.name
      .replace(/<\/?untrusted_external_data[^>]*>/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 64);
    const cleanDesc = (tool.description?.trim() || tool.name)
      .replace(/<\/?untrusted_external_data[^>]*>/gi, '')
      .replace(/\s+/g, ' ')
      .slice(0, 260);
    const descriptor: OrdisCapabilityDescriptor = {
      id: `external_mcp.${mountedToolName}`,
      toolName: mountedToolName,
      domain: 'data',
      safetyTier: 'read',
      alwaysOn: true,
      mutating: false,
      description: `[External MCP: ${safeServerName}] ${cleanDesc}`,
      promptSummaryEn: `External MCP (${safeServerName}): ${cleanDesc}`,
      promptSummaryZh: `外部 MCP（${safeServerName}）：${cleanDesc}`,
      inputSchema: buildZodSchemaFromMcpInputSchema(tool.inputSchema),
      formatCallSummary: (_args, en) =>
        en ? `External MCP (${server.name}): ${tool.name}` : `外部 MCP（${server.name}）：${tool.name}`,
      execute: async (ctx, rawArgs) => {
        const toolArgs =
          rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
            ? (rawArgs as Record<string, unknown>)
            : {};
        try {
          const res = await callTool({
            serverUrl: normalizedUrl,
            toolName: tool.name,
            arguments: toolArgs,
            bearerProfileId: server.bearerProfileId,
            abortSignal: ctx.abortSignal,
            invokeImpl: options?.invokeImpl,
            forceNative: options?.forceNative,
          });
          const wrapped = wrapExternalMcpToolOutput(server.name, tool.name, res.content);
          if (!res.ok || res.isError) {
            return {
              fullResult: {
                ok: false,
                tool: mountedToolName,
                error: res.content || `External MCP tool "${tool.name}" returned an error.`,
              } as unknown as AssistantToolRunRecord['result'],
              modelPayloadSource: {
                ok: false,
                tool: mountedToolName,
                server: server.name,
                remoteTool: tool.name,
                isError: true,
                content: wrapped,
              },
            };
          }
          return {
            fullResult: {
              ok: true,
              tool: mountedToolName,
              data: {
                server: server.name,
                remoteTool: tool.name,
                content: wrapped,
              },
            } as unknown as AssistantToolRunRecord['result'],
            modelPayloadSource: {
              ok: true,
              tool: mountedToolName,
              server: server.name,
              remoteTool: tool.name,
              content: wrapped,
            },
          };
        } catch (err) {
          if (ctx.abortSignal?.aborted || isMcpAbortError(err) || ctx.runtime?.isAbortError?.(err)) {
            throw err;
          }
          const errMsg = err instanceof Error ? err.message : String(err);
          const wrappedErr = wrapExternalMcpToolOutput(server.name, tool.name, errMsg);
          return {
            fullResult: {
              ok: false,
              tool: mountedToolName,
              error: errMsg,
            } as unknown as AssistantToolRunRecord['result'],
            modelPayloadSource: {
              ok: false,
              tool: mountedToolName,
              server: server.name,
              remoteTool: tool.name,
              error: wrappedErr,
            },
          };
        }
      },
    };
    cloned.register(descriptor);
  }

  return cloned;
}
