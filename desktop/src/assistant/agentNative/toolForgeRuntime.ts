import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from '../../api.ts';
import type { AssistantContext } from '../../assistantModel.ts';
import {
  ORDIS_AGENT_NATIVE_EVENTS,
  ORDIS_AGENT_NATIVE_SDK_VERSION,
  ORDIS_CUSTOM_TOOL_IPC,
  SANDBOX_DATASET_NAMES,
  type CustomOrdisToolRecord,
  type CustomOrdisToolUpsertInput,
  type OrdisStandingWatcherRecord,
  type OrdisStandingWatcherUpsertInput,
  type SandboxDatasetName,
  type SandboxExecutionResult,
  type StagedUiOrAppAction,
  type StandingWatcherEventKind,
  type ToolVerificationCase,
  type ToolVerificationReport,
  type ToolVerifyStatus,
  type WidgetSandboxSpec,
} from './contractsModel.ts';
import {
  createEmptyResilienceContext,
  createSameSourceSandboxApi,
  DEFAULT_SANDBOX_CPU_TIMEOUT_MS,
  type SandboxWidgetInput,
} from './sandboxModel.ts';
import {
  MAX_SANDBOX_CODE_LENGTH,
  MIN_STANDING_WATCHER_COOLDOWN_MS,
  createCustomToolId,
  createEmptySandboxTrace,
  createStandingWatcherId,
  formatSandboxError,
  normalizeCustomToolName,
  normalizeWatcherName,
  parseAndValidateJsonSchemaJson,
  parseCustomToolPackJson,
  scanForbiddenSandboxConstructs,
  validateArgsAgainstJsonSchema,
  validateCustomToolName,
  validateJsonSchemaSubset,
  validateStandingWatcherTriggerEvents,
  validateWatcherName,
  verifyCandidateTool,
  verifyCandidateWatcher,
  type LightweightTestSandboxOptions,
  type SandboxExecutorFn,
} from './toolForgeModel.ts';

export const CUSTOM_TOOLS_STORAGE_PREFIX = 'tennoledger.ordis-custom-tools.v1';
export const STANDING_WATCHERS_STORAGE_PREFIX = 'tennoledger.ordis-standing-watchers.v1';

const MAX_STORED_CUSTOM_TOOLS = 120;
const MAX_STORED_STANDING_WATCHERS = 80;

const inMemoryFallbackStorage = new Map<string, string>();
let registeredDefaultSandboxExecutor: SandboxExecutorFn | null = null;

export type ToolForgeRuntimeAdapter = {
  forceNative?: boolean;
  invokeImpl?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  emitImpl?: (event: string, payload?: unknown) => Promise<void>;
  sandboxExecutor?: SandboxExecutorFn;
};

export function registerDefaultSandboxExecutor(executor: SandboxExecutorFn | null): void {
  registeredDefaultSandboxExecutor = executor;
}

export function getDefaultSandboxExecutor(): SandboxExecutorFn | null {
  return registeredDefaultSandboxExecutor;
}

export function clearToolForgeFallbackStore(): void {
  inMemoryFallbackStorage.clear();
}

function normalizeScope(accountScope?: string | null): string {
  const clean = (accountScope ?? '').trim();
  return clean || 'default';
}

function scopeKey(prefix: string, accountScope?: string | null): string {
  return `${prefix}:${normalizeScope(accountScope)}`;
}

function readStorageItem(key: string): string | null {
  if (typeof localStorage !== 'undefined') {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }
  return inMemoryFallbackStorage.get(key) ?? null;
}

function writeStorageItem(key: string, value: string): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, value);
      return;
    } catch {
      // Fall back to in-memory map if web storage quota is unavailable.
    }
  }
  inMemoryFallbackStorage.set(key, value);
}

function dispatchMutationEvent(
  eventName: string,
  detail: Record<string, unknown>,
  adapter?: ToolForgeRuntimeAdapter,
): void {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(eventName, { detail }));
    } catch {
      // Ignore headless test window mocks without full EventTarget support.
    }
  }
  const isNative = adapter?.forceNative ?? native;
  if (isNative) {
    const emitFn = adapter?.emitImpl ?? ((ev: string, payload?: unknown) => emit(ev, payload));
    void emitFn(eventName, detail).catch(() => {});
  }
}

function resolveSandboxExecutor(
  explicit?: SandboxExecutorFn,
  adapter?: ToolForgeRuntimeAdapter,
): SandboxExecutorFn {
  if (explicit) return explicit;
  if (adapter?.sandboxExecutor) return adapter.sandboxExecutor;
  if (registeredDefaultSandboxExecutor) return registeredDefaultSandboxExecutor;
  return async ({ code }) => ({
    ok: false,
    error: {
      name: 'SandboxUnavailableError',
      message: 'No SandboxExecutorFn configured. Register or pass a sandboxExecutor.',
    },
    trace: createEmptySandboxTrace(code),
  });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeVerifyStatus(raw: unknown): ToolVerifyStatus {
  if (raw === 'verified' || raw === 'needs_repair' || raw === 'unverified') {
    return raw;
  }
  return 'unverified';
}

function normalizeCustomToolRecord(
  raw: unknown,
  fallbackScope: string,
): CustomOrdisToolRecord | null {
  if (!isPlainRecord(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const nameCheck = validateCustomToolName(typeof raw.toolName === 'string' ? raw.toolName : '');
  if (!id || !nameCheck.ok) return null;
  const nowMs = Date.now();
  return {
    id,
    accountScope:
      typeof raw.accountScope === 'string' && raw.accountScope.trim()
        ? raw.accountScope.trim()
        : fallbackScope,
    toolName: nameCheck.toolName,
    titleZh: typeof raw.titleZh === 'string' && raw.titleZh.trim() ? raw.titleZh.trim() : nameCheck.toolName,
    titleEn: typeof raw.titleEn === 'string' && raw.titleEn.trim() ? raw.titleEn.trim() : nameCheck.toolName,
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    inputSchemaJson:
      typeof raw.inputSchemaJson === 'string' && raw.inputSchemaJson.trim()
        ? raw.inputSchemaJson
        : '{"type":"object","properties":{}}',
    sandboxCode: typeof raw.sandboxCode === 'string' ? raw.sandboxCode : '',
    verificationCasesJson:
      typeof raw.verificationCasesJson === 'string' && raw.verificationCasesJson.trim()
        ? raw.verificationCasesJson
        : '[]',
    sdkVersion:
      typeof raw.sdkVersion === 'string' && raw.sdkVersion.trim()
        ? raw.sdkVersion.trim()
        : ORDIS_AGENT_NATIVE_SDK_VERSION,
    version:
      typeof raw.version === 'number' && Number.isInteger(raw.version) && raw.version > 0
        ? raw.version
        : 1,
    enabled: Boolean(raw.enabled),
    pinnedToPalette: Boolean(raw.pinnedToPalette),
    createdByModel:
      typeof raw.createdByModel === 'string' && raw.createdByModel.trim()
        ? raw.createdByModel.trim()
        : 'unknown',
    lastVerifyStatus: normalizeVerifyStatus(raw.lastVerifyStatus),
    lastVerifyReportJson:
      typeof raw.lastVerifyReportJson === 'string' ? raw.lastVerifyReportJson : '',
    lastVerifiedAtMs:
      typeof raw.lastVerifiedAtMs === 'number' && Number.isFinite(raw.lastVerifiedAtMs)
        ? raw.lastVerifiedAtMs
        : 0,
    createdAtMs:
      typeof raw.createdAtMs === 'number' && Number.isFinite(raw.createdAtMs)
        ? raw.createdAtMs
        : nowMs,
    updatedAtMs:
      typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs)
        ? raw.updatedAtMs
        : nowMs,
  };
}

function normalizeStandingWatcherRecord(
  raw: unknown,
  fallbackScope: string,
): OrdisStandingWatcherRecord | null {
  if (!isPlainRecord(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const nameCheck = validateWatcherName(typeof raw.watcherName === 'string' ? raw.watcherName : '');
  if (!id || !nameCheck.ok) return null;
  const eventsCheck = validateStandingWatcherTriggerEvents(raw.triggerEventsJson);
  if (!eventsCheck.ok) return null;
  const nowMs = Date.now();
  return {
    id,
    accountScope:
      typeof raw.accountScope === 'string' && raw.accountScope.trim()
        ? raw.accountScope.trim()
        : fallbackScope,
    watcherName: nameCheck.watcherName,
    titleZh:
      typeof raw.titleZh === 'string' && raw.titleZh.trim()
        ? raw.titleZh.trim()
        : nameCheck.watcherName,
    titleEn:
      typeof raw.titleEn === 'string' && raw.titleEn.trim()
        ? raw.titleEn.trim()
        : nameCheck.watcherName,
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    triggerEventsJson: JSON.stringify(eventsCheck.events),
    conditionCode: typeof raw.conditionCode === 'string' ? raw.conditionCode : '',
    verificationCasesJson:
      typeof raw.verificationCasesJson === 'string' && raw.verificationCasesJson.trim()
        ? raw.verificationCasesJson
        : '[]',
    cooldownMs:
      typeof raw.cooldownMs === 'number' && Number.isFinite(raw.cooldownMs)
        ? Math.max(MIN_STANDING_WATCHER_COOLDOWN_MS, Math.round(raw.cooldownMs))
        : MIN_STANDING_WATCHER_COOLDOWN_MS,
    enabled: Boolean(raw.enabled),
    sdkVersion:
      typeof raw.sdkVersion === 'string' && raw.sdkVersion.trim()
        ? raw.sdkVersion.trim()
        : ORDIS_AGENT_NATIVE_SDK_VERSION,
    createdByModel:
      typeof raw.createdByModel === 'string' && raw.createdByModel.trim()
        ? raw.createdByModel.trim()
        : 'unknown',
    lastVerifyStatus: normalizeVerifyStatus(raw.lastVerifyStatus),
    lastEvaluatedAtMs:
      typeof raw.lastEvaluatedAtMs === 'number' && Number.isFinite(raw.lastEvaluatedAtMs)
        ? raw.lastEvaluatedAtMs
        : 0,
    lastTriggeredAtMs:
      typeof raw.lastTriggeredAtMs === 'number' && Number.isFinite(raw.lastTriggeredAtMs)
        ? raw.lastTriggeredAtMs
        : 0,
    lastTriggerSummary:
      typeof raw.lastTriggerSummary === 'string' ? raw.lastTriggerSummary : '',
    createdAtMs:
      typeof raw.createdAtMs === 'number' && Number.isFinite(raw.createdAtMs)
        ? raw.createdAtMs
        : nowMs,
    updatedAtMs:
      typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs)
        ? raw.updatedAtMs
        : nowMs,
  };
}

function readLocalCustomTools(accountScope?: string | null): CustomOrdisToolRecord[] {
  const scope = normalizeScope(accountScope);
  const raw = readStorageItem(scopeKey(CUSTOM_TOOLS_STORAGE_PREFIX, scope));
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(item => normalizeCustomToolRecord(item, scope))
      .filter((x): x is CustomOrdisToolRecord => x !== null)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch {
    return [];
  }
}

function writeLocalCustomTools(
  accountScope: string | null | undefined,
  tools: readonly CustomOrdisToolRecord[],
): void {
  const scope = normalizeScope(accountScope);
  const sorted = [...tools]
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    .slice(0, MAX_STORED_CUSTOM_TOOLS);
  writeStorageItem(scopeKey(CUSTOM_TOOLS_STORAGE_PREFIX, scope), JSON.stringify(sorted));
}

function readLocalStandingWatchers(accountScope?: string | null): OrdisStandingWatcherRecord[] {
  const scope = normalizeScope(accountScope);
  const raw = readStorageItem(scopeKey(STANDING_WATCHERS_STORAGE_PREFIX, scope));
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(item => normalizeStandingWatcherRecord(item, scope))
      .filter((x): x is OrdisStandingWatcherRecord => x !== null)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch {
    return [];
  }
}

function writeLocalStandingWatchers(
  accountScope: string | null | undefined,
  watchers: readonly OrdisStandingWatcherRecord[],
): void {
  const scope = normalizeScope(accountScope);
  const sorted = [...watchers]
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    .slice(0, MAX_STORED_STANDING_WATCHERS);
  writeStorageItem(scopeKey(STANDING_WATCHERS_STORAGE_PREFIX, scope), JSON.stringify(sorted));
}

function parseStoredVerificationCases(rawJson: string): ToolVerificationCase[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (tc): tc is ToolVerificationCase =>
        isPlainRecord(tc) &&
        typeof tc.name === 'string' &&
        isPlainRecord(tc.args) &&
        isPlainRecord(tc.assertions),
    );
  } catch {
    return [];
  }
}

export async function listCustomTools(options?: {
  accountScope?: string | null;
  onlyVerifiedEnabled?: boolean;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<CustomOrdisToolRecord[]> {
  const scope = normalizeScope(options?.accountScope);
  const isNative = options?.adapter?.forceNative ?? native;
  const invokeFn =
    options?.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  let items: CustomOrdisToolRecord[] | null = null;
  if (isNative) {
    try {
      const rows = await invokeFn<unknown[]>(ORDIS_CUSTOM_TOOL_IPC.listTools, {
        accountScope: options?.accountScope ?? null,
        scope: options?.accountScope ?? null,
      });
      if (Array.isArray(rows)) {
        items = rows
          .map(r => normalizeCustomToolRecord(r, scope))
          .filter((x): x is CustomOrdisToolRecord => x !== null)
          .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        writeLocalCustomTools(scope, items);
      }
    } catch {
      items = null;
    }
  }

  const resolved = items ?? readLocalCustomTools(scope);
  if (options?.onlyVerifiedEnabled) {
    return resolved.filter(t => t.enabled && t.lastVerifyStatus === 'verified');
  }
  return resolved;
}

export async function listPalettePinnedCustomTools(
  accountScope?: string | null,
  adapter?: ToolForgeRuntimeAdapter,
): Promise<CustomOrdisToolRecord[]> {
  const tools = await listCustomTools({
    accountScope,
    onlyVerifiedEnabled: true,
    adapter,
  });
  return tools.filter(t => t.pinnedToPalette === true);
}

export async function verifyAndSaveCustomTool(params: {
  accountScope?: string | null;
  id?: string;
  toolName: string;
  titleZh: string;
  titleEn: string;
  description: string;
  inputSchema: unknown;
  sandboxCode: string;
  verificationCases: readonly ToolVerificationCase[];
  enabled?: boolean;
  pinnedToPalette?: boolean;
  createdByModel?: string;
  taintedByExternalData?: boolean;
  explicitUserApproval?: boolean;
  nowMs?: number;
  sandboxExecutor?: SandboxExecutorFn;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<{
  saved: boolean;
  record?: CustomOrdisToolRecord;
  report: ToolVerificationReport;
}> {
  const executor = resolveSandboxExecutor(params.sandboxExecutor, params.adapter);
  const nowMs = params.nowMs ?? Date.now();
  const report = await verifyCandidateTool(
    {
      toolName: params.toolName,
      titleZh: params.titleZh,
      titleEn: params.titleEn,
      description: params.description,
      inputSchema: params.inputSchema,
      sandboxCode: params.sandboxCode,
      verificationCases: params.verificationCases,
      taintedByExternalData: params.taintedByExternalData,
      explicitUserApproval: params.explicitUserApproval,
      nowMs,
      sdkVersion: ORDIS_AGENT_NATIVE_SDK_VERSION,
    },
    executor,
  );

  if (!report.passed) {
    return { saved: false, report };
  }

  const normalizedToolName = normalizeCustomToolName(params.toolName);
  const schemaObj =
    typeof params.inputSchema === 'string'
      ? parseAndValidateJsonSchemaJson(params.inputSchema)
      : validateJsonSchemaSubset(params.inputSchema);
  const inputSchemaJson = JSON.stringify(
    schemaObj.ok ? schemaObj.normalizedSchema : { type: 'object', properties: {} },
  );

  const scope = normalizeScope(params.accountScope);
  const existingList = await listCustomTools({
    accountScope: params.accountScope,
    adapter: params.adapter,
  });
  const existing = existingList.find(
    item =>
      (params.id && item.id === params.id) || item.toolName === normalizedToolName,
  );

  const upsertInput: CustomOrdisToolUpsertInput = {
    id: existing?.id ?? params.id?.trim() ?? createCustomToolId(nowMs),
    toolName: normalizedToolName,
    titleZh: params.titleZh.trim(),
    titleEn: params.titleEn.trim(),
    description: params.description.trim(),
    inputSchemaJson,
    sandboxCode: params.sandboxCode,
    verificationCasesJson: JSON.stringify(params.verificationCases),
    sdkVersion: ORDIS_AGENT_NATIVE_SDK_VERSION,
    version: existing ? existing.version + 1 : 1,
    enabled: params.enabled ?? existing?.enabled ?? true,
    pinnedToPalette: params.pinnedToPalette ?? existing?.pinnedToPalette ?? true,
    createdByModel: params.createdByModel?.trim() || existing?.createdByModel || 'ordis',
    lastVerifyStatus: 'verified',
    lastVerifyReportJson: JSON.stringify(report),
    lastVerifiedAtMs: report.verifiedAtMs,
    createdAtMs: existing?.createdAtMs ?? nowMs,
    updatedAtMs: nowMs,
  };

  let savedRecord: CustomOrdisToolRecord = {
    ...upsertInput,
    accountScope: scope,
  };

  const isNative = params.adapter?.forceNative ?? native;
  const invokeFn =
    params.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  if (isNative) {
    const rawSaved = await invokeFn<unknown>(ORDIS_CUSTOM_TOOL_IPC.upsertTool, {
      accountScope: params.accountScope ?? null,
      scope: params.accountScope ?? null,
      input: upsertInput,
      tool: upsertInput,
    });
    const normalizedSaved = normalizeCustomToolRecord(rawSaved, scope);
    if (!normalizedSaved) {
      throw new Error('Native custom tool persistence returned an invalid record.');
    }
    savedRecord = normalizedSaved;
  }

  const nextList = [
    savedRecord,
    ...existingList.filter(
      item => item.id !== savedRecord.id && item.toolName !== savedRecord.toolName,
    ),
  ];
  writeLocalCustomTools(scope, nextList);
  dispatchMutationEvent(
    ORDIS_AGENT_NATIVE_EVENTS.customToolsUpdated,
    { accountScope: scope, toolName: savedRecord.toolName, action: 'upsert' },
    params.adapter,
  );

  return {
    saved: true,
    record: savedRecord,
    report,
  };
}

export async function setCustomToolFlags(params: {
  accountScope?: string | null;
  id: string;
  enabled?: boolean;
  pinnedToPalette?: boolean;
  lastVerifyStatus?: ToolVerifyStatus;
  lastVerifyReportJson?: string;
  lastVerifiedAtMs?: number;
  sdkVersion?: string;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<CustomOrdisToolRecord | null> {
  const cleanId = params.id.trim();
  if (!cleanId) return null;
  const scope = normalizeScope(params.accountScope);
  const existingList = await listCustomTools({
    accountScope: params.accountScope,
    adapter: params.adapter,
  });
  const idx = existingList.findIndex(t => t.id === cleanId || t.toolName === cleanId);
  if (idx < 0) return null;

  const current = existingList[idx];
  const updated: CustomOrdisToolRecord = {
    ...current,
    enabled: params.enabled ?? current.enabled,
    pinnedToPalette: params.pinnedToPalette ?? current.pinnedToPalette,
    lastVerifyStatus: params.lastVerifyStatus ?? current.lastVerifyStatus,
    lastVerifyReportJson: params.lastVerifyReportJson ?? current.lastVerifyReportJson,
    lastVerifiedAtMs: params.lastVerifiedAtMs ?? current.lastVerifiedAtMs,
    sdkVersion: params.sdkVersion ?? current.sdkVersion,
    updatedAtMs: Date.now(),
  };

  const isNative = params.adapter?.forceNative ?? native;
  const invokeFn =
    params.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  let finalUpdated: CustomOrdisToolRecord = updated;
  if (isNative) {
    const rawUpdated = await invokeFn<unknown>(ORDIS_CUSTOM_TOOL_IPC.setToolFlags, {
      accountScope: params.accountScope ?? null,
      scope: params.accountScope ?? null,
      idOrName: current.id,
      id: current.id,
      enabled: updated.enabled,
      pinnedToPalette: updated.pinnedToPalette,
      lastVerifyStatus: updated.lastVerifyStatus,
      lastVerifyReportJson: updated.lastVerifyReportJson,
      lastVerifiedAtMs: updated.lastVerifiedAtMs,
      sdkVersion: updated.sdkVersion,
    });
    if (rawUpdated === null || rawUpdated === false) {
      return null;
    }
    const normalizedUpdated = normalizeCustomToolRecord(rawUpdated, scope);
    if (normalizedUpdated) {
      finalUpdated = {
        ...normalizedUpdated,
        sdkVersion: params.sdkVersion ?? normalizedUpdated.sdkVersion,
      };
    }
  }

  const nextList = [...existingList];
  nextList[idx] = finalUpdated;
  writeLocalCustomTools(scope, nextList);
  dispatchMutationEvent(
    ORDIS_AGENT_NATIVE_EVENTS.customToolsUpdated,
    { accountScope: scope, toolName: finalUpdated.toolName, action: 'flags' },
    params.adapter,
  );
  return finalUpdated;
}

export async function deleteCustomTool(params: {
  accountScope?: string | null;
  id: string;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<boolean> {
  const cleanId = params.id.trim();
  if (!cleanId) return false;
  const scope = normalizeScope(params.accountScope);
  const existingList = await listCustomTools({
    accountScope: params.accountScope,
    adapter: params.adapter,
  });
  const target = existingList.find(t => t.id === cleanId || t.toolName === cleanId);
  const targetId = target?.id ?? cleanId;

  const isNative = params.adapter?.forceNative ?? native;
  const invokeFn =
    params.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  let nativeDeleted = false;
  if (isNative) {
    nativeDeleted = Boolean(
      await invokeFn<boolean>(ORDIS_CUSTOM_TOOL_IPC.deleteTool, {
        accountScope: params.accountScope ?? null,
        scope: params.accountScope ?? null,
        idOrName: targetId,
        id: targetId,
      }),
    );
  }

  const filtered = existingList.filter(t => t.id !== targetId);
  const removedLocally = filtered.length !== existingList.length;
  const didDelete = isNative ? nativeDeleted : removedLocally;
  if (didDelete && removedLocally) {
    writeLocalCustomTools(scope, filtered);
  }
  if (didDelete) {
    dispatchMutationEvent(
      ORDIS_AGENT_NATIVE_EVENTS.customToolsUpdated,
      { accountScope: scope, id: targetId, action: 'delete' },
      params.adapter,
    );
    return true;
  }
  return false;
}

export async function runSavedCustomTool(params: {
  accountScope?: string | null;
  idOrToolName: string;
  args?: Record<string, unknown>;
  assistantCtx?: AssistantContext;
  abortSignal?: AbortSignal;
  sandboxExecutor?: SandboxExecutorFn;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<{
  ok: boolean;
  tool?: CustomOrdisToolRecord;
  result?: SandboxExecutionResult;
  error?: string;
  validationErrors?: string[];
}> {
  const key = params.idOrToolName.trim();
  if (!key) {
    return { ok: false, error: 'Custom tool id or toolName is required.' };
  }
  const normalizedNameCheck = validateCustomToolName(key);
  const candidateName = normalizedNameCheck.ok ? normalizedNameCheck.toolName : key;
  const tools = await listCustomTools({
    accountScope: params.accountScope,
    adapter: params.adapter,
  });
  const found = tools.find(t => t.id === key || t.toolName === candidateName);
  if (!found) {
    return { ok: false, error: `Custom tool "${key}" not found.` };
  }
  if (!found.enabled) {
    return { ok: false, tool: found, error: `Custom tool "${found.toolName}" is disabled.` };
  }
  if (found.lastVerifyStatus !== 'verified') {
    return {
      ok: false,
      tool: found,
      error: `Custom tool "${found.toolName}" is marked "${found.lastVerifyStatus}" and cannot run until verified.`,
    };
  }
  if (found.sdkVersion !== ORDIS_AGENT_NATIVE_SDK_VERSION) {
    return {
      ok: false,
      tool: found,
      error: `Custom tool "${found.toolName}" targets outdated SDK version "${found.sdkVersion}" (expected "${ORDIS_AGENT_NATIVE_SDK_VERSION}") and must be re-verified.`,
    };
  }
  if (found.sandboxCode.length > MAX_SANDBOX_CODE_LENGTH) {
    return {
      ok: false,
      tool: found,
      error: `Custom tool "${found.toolName}" code exceeds max length (${found.sandboxCode.length} > ${MAX_SANDBOX_CODE_LENGTH}).`,
    };
  }
  const runtimeStaticViolations = scanForbiddenSandboxConstructs(found.sandboxCode);
  if (runtimeStaticViolations.length > 0) {
    return {
      ok: false,
      tool: found,
      error: `Custom tool "${found.toolName}" blocked by static security re-check: ${runtimeStaticViolations.join('; ')}`,
    };
  }

  const schemaCheck = parseAndValidateJsonSchemaJson(found.inputSchemaJson);
  if (!schemaCheck.ok) {
    return {
      ok: false,
      tool: found,
      error: `Saved schema for "${found.toolName}" is invalid.`,
      validationErrors: schemaCheck.errors,
    };
  }

  const argCheck = validateArgsAgainstJsonSchema(schemaCheck.normalizedSchema, params.args ?? {});
  if (!argCheck.ok) {
    return {
      ok: false,
      tool: found,
      error: `Argument validation failed for "${found.toolName}": ${argCheck.errors.join('; ')}`,
      validationErrors: argCheck.errors,
    };
  }

  const executor = resolveSandboxExecutor(params.sandboxExecutor, params.adapter);
  const execResult = await executor({
    code: found.sandboxCode,
    args: argCheck.value,
    environment: 'live_context',
    assistantCtx: params.assistantCtx,
    accountScope: normalizeScope(params.accountScope),
    abortSignal: params.abortSignal,
  });

  if (!execResult.ok) {
    return {
      ok: false,
      tool: found,
      result: execResult,
      error: formatSandboxError(execResult.error),
    };
  }
  return {
    ok: true,
    tool: found,
    result: execResult,
  };
}

async function persistStandingWatcherVerifyStatus(params: {
  accountScope?: string | null;
  watcher: OrdisStandingWatcherRecord;
  lastVerifyStatus: ToolVerifyStatus;
  sdkVersion: string;
  nowMs: number;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<OrdisStandingWatcherRecord> {
  const scope = normalizeScope(params.accountScope);
  const existingList = await listStandingWatchers({
    accountScope: params.accountScope,
    adapter: params.adapter,
  });
  const upsertInput: OrdisStandingWatcherUpsertInput = {
    id: params.watcher.id,
    watcherName: params.watcher.watcherName,
    titleZh: params.watcher.titleZh,
    titleEn: params.watcher.titleEn,
    description: params.watcher.description,
    triggerEventsJson: params.watcher.triggerEventsJson,
    conditionCode: params.watcher.conditionCode,
    verificationCasesJson: params.watcher.verificationCasesJson,
    cooldownMs: params.watcher.cooldownMs,
    enabled: params.watcher.enabled,
    sdkVersion: params.sdkVersion,
    createdByModel: params.watcher.createdByModel,
    lastVerifyStatus: params.lastVerifyStatus,
    lastEvaluatedAtMs: params.watcher.lastEvaluatedAtMs,
    lastTriggeredAtMs: params.watcher.lastTriggeredAtMs,
    lastTriggerSummary: params.watcher.lastTriggerSummary,
    createdAtMs: params.watcher.createdAtMs,
    updatedAtMs: params.nowMs,
  };

  let persisted: OrdisStandingWatcherRecord = {
    ...params.watcher,
    sdkVersion: params.sdkVersion,
    lastVerifyStatus: params.lastVerifyStatus,
    updatedAtMs: params.nowMs,
  };

  const isNative = params.adapter?.forceNative ?? native;
  const invokeFn =
    params.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  if (isNative) {
    const rawSaved = await invokeFn<unknown>(ORDIS_CUSTOM_TOOL_IPC.upsertWatcher, {
      accountScope: params.accountScope ?? null,
      scope: params.accountScope ?? null,
      input: upsertInput,
      watcher: upsertInput,
    });
    const normalizedSaved = normalizeStandingWatcherRecord(rawSaved, scope);
    if (!normalizedSaved) {
      throw new Error('Native standing watcher persistence returned an invalid record.');
    }
    persisted = normalizedSaved;
  }

  const nextList = [
    persisted,
    ...existingList.filter(
      w => w.id !== persisted.id && w.watcherName !== persisted.watcherName,
    ),
  ];
  writeLocalStandingWatchers(scope, nextList);
  dispatchMutationEvent(
    ORDIS_AGENT_NATIVE_EVENTS.standingWatchersUpdated,
    { accountScope: scope, watcherName: persisted.watcherName, action: 'reverify' },
    params.adapter,
  );
  return persisted;
}

export async function reverifyCustomTool(params: {
  accountScope?: string | null;
  tool: CustomOrdisToolRecord | CustomOrdisToolUpsertInput;
  currentSdkVersion?: string;
  nowMs?: number;
  sandboxExecutor?: SandboxExecutorFn;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<{
  report: ToolVerificationReport;
  record: CustomOrdisToolRecord | CustomOrdisToolUpsertInput;
}> {
  const targetSdkVersion = params.currentSdkVersion ?? ORDIS_AGENT_NATIVE_SDK_VERSION;
  const executor = resolveSandboxExecutor(params.sandboxExecutor, params.adapter);
  const nowMs = params.nowMs ?? Date.now();
  const existingTools = await listCustomTools({
    accountScope: params.accountScope,
    adapter: params.adapter,
  });
  const stored = existingTools.find(
    t => t.id === params.tool.id || t.toolName === params.tool.toolName,
  );
  const source = stored ?? params.tool;
  const cases = parseStoredVerificationCases(source.verificationCasesJson);
  const report = await verifyCandidateTool(
    {
      toolName: source.toolName,
      titleZh: source.titleZh,
      titleEn: source.titleEn,
      description: source.description,
      inputSchema: source.inputSchemaJson,
      sandboxCode: source.sandboxCode,
      verificationCases: cases,
      nowMs,
      sdkVersion: targetSdkVersion,
    },
    executor,
  );
  const nextStatus: ToolVerifyStatus = report.passed ? 'verified' : 'needs_repair';
  if (stored) {
    const updated = await setCustomToolFlags({
      accountScope: params.accountScope,
      id: stored.id,
      lastVerifyStatus: nextStatus,
      lastVerifyReportJson: JSON.stringify(report),
      lastVerifiedAtMs: nowMs,
      sdkVersion: targetSdkVersion,
      adapter: params.adapter,
    });
    if (updated) {
      return { report, record: updated };
    }
  }
  return {
    report,
    record: {
      ...source,
      lastVerifyStatus: nextStatus,
      lastVerifyReportJson: JSON.stringify(report),
      lastVerifiedAtMs: nowMs,
      sdkVersion: targetSdkVersion,
      updatedAtMs: nowMs,
    },
  };
}

export async function reverifyStandingWatcher(params: {
  accountScope?: string | null;
  watcher: OrdisStandingWatcherRecord | OrdisStandingWatcherUpsertInput;
  currentSdkVersion?: string;
  nowMs?: number;
  sandboxExecutor?: SandboxExecutorFn;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<{
  report: ToolVerificationReport;
  record: OrdisStandingWatcherRecord | OrdisStandingWatcherUpsertInput;
}> {
  const targetSdkVersion = params.currentSdkVersion ?? ORDIS_AGENT_NATIVE_SDK_VERSION;
  const executor = resolveSandboxExecutor(params.sandboxExecutor, params.adapter);
  const nowMs = params.nowMs ?? Date.now();
  const existingWatchers = await listStandingWatchers({
    accountScope: params.accountScope,
    adapter: params.adapter,
  });
  const stored = existingWatchers.find(
    w => w.id === params.watcher.id || w.watcherName === params.watcher.watcherName,
  );
  const source = stored ?? params.watcher;
  const eventsCheck = validateStandingWatcherTriggerEvents(source.triggerEventsJson);
  const cases = parseStoredVerificationCases(source.verificationCasesJson);
  const report = await verifyCandidateWatcher(
    {
      watcherName: source.watcherName,
      titleZh: source.titleZh,
      titleEn: source.titleEn,
      description: source.description,
      triggerEvents: eventsCheck.ok ? eventsCheck.events : [],
      conditionCode: source.conditionCode,
      cooldownMs: source.cooldownMs,
      verificationCases: cases.length > 0 ? cases : undefined,
      nowMs,
      sdkVersion: targetSdkVersion,
    },
    executor,
  );
  const nextStatus: ToolVerifyStatus = report.passed ? 'verified' : 'needs_repair';
  if (stored) {
    const persisted = await persistStandingWatcherVerifyStatus({
      accountScope: params.accountScope,
      watcher: stored,
      lastVerifyStatus: nextStatus,
      sdkVersion: targetSdkVersion,
      nowMs,
      adapter: params.adapter,
    });
    return { report, record: persisted };
  }
  return {
    report,
    record: {
      ...source,
      lastVerifyStatus: nextStatus,
      sdkVersion: targetSdkVersion,
      updatedAtMs: nowMs,
    },
  };
}

export async function runStartupSdkCheckOnce(params: {
  checkedKeys: Set<string>;
  accountScope?: string | null;
  currentSdkVersion?: string;
  sandboxExecutor?: SandboxExecutorFn;
  adapter?: ToolForgeRuntimeAdapter;
  reverifyImpl?: typeof reverifyAllToolsOnSdkCheck;
}): Promise<boolean> {
  const scope = normalizeScope(params.accountScope);
  const sdkVersion = params.currentSdkVersion ?? ORDIS_AGENT_NATIVE_SDK_VERSION;
  const checkKey = `${scope}::${sdkVersion}`;
  if (params.checkedKeys.has(checkKey)) {
    return false;
  }
  params.checkedKeys.add(checkKey);
  const runReverify = params.reverifyImpl ?? reverifyAllToolsOnSdkCheck;
  try {
    await runReverify({
      accountScope: params.accountScope,
      currentSdkVersion: sdkVersion,
      onlyOnSdkMismatch: true,
      ...(params.sandboxExecutor ? { sandboxExecutor: params.sandboxExecutor } : {}),
      ...(params.adapter ? { adapter: params.adapter } : {}),
    });
    return true;
  } catch {
    params.checkedKeys.delete(checkKey);
    return false;
  }
}

export async function reverifyAllToolsOnSdkCheck(params?: {
  accountScope?: string | null;
  currentSdkVersion?: string;
  onlyOnSdkMismatch?: boolean;
  nowMs?: number;
  sandboxExecutor?: SandboxExecutorFn;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<{
  checkedCount: number;
  verifiedCount: number;
  needsRepairTools: CustomOrdisToolRecord[];
  reportsByToolName: Record<string, ToolVerificationReport>;
  checkedWatchersCount: number;
  verifiedWatchersCount: number;
  needsRepairWatchers: OrdisStandingWatcherRecord[];
  reportsByWatcherName: Record<string, ToolVerificationReport>;
}> {
  const targetSdkVersion = params?.currentSdkVersion ?? ORDIS_AGENT_NATIVE_SDK_VERSION;
  const executor = resolveSandboxExecutor(params?.sandboxExecutor, params?.adapter);
  const nowMs = params?.nowMs ?? Date.now();
  const [tools, watchers] = await Promise.all([
    listCustomTools({
      accountScope: params?.accountScope,
      adapter: params?.adapter,
    }),
    listStandingWatchers({
      accountScope: params?.accountScope,
      adapter: params?.adapter,
    }),
  ]);

  let checkedCount = 0;
  let verifiedCount = 0;
  const needsRepairTools: CustomOrdisToolRecord[] = [];
  const reportsByToolName: Record<string, ToolVerificationReport> = {};

  for (const tool of tools) {
    if (
      params?.onlyOnSdkMismatch === true &&
      tool.sdkVersion === targetSdkVersion &&
      tool.lastVerifyStatus === 'verified'
    ) {
      continue;
    }
    checkedCount += 1;
    const cases = parseStoredVerificationCases(tool.verificationCasesJson);
    const report = await verifyCandidateTool(
      {
        toolName: tool.toolName,
        titleZh: tool.titleZh,
        titleEn: tool.titleEn,
        description: tool.description,
        inputSchema: tool.inputSchemaJson,
        sandboxCode: tool.sandboxCode,
        verificationCases: cases,
        nowMs,
        sdkVersion: targetSdkVersion,
      },
      executor,
    );
    reportsByToolName[tool.toolName] = report;

    const nextStatus: ToolVerifyStatus = report.passed ? 'verified' : 'needs_repair';
    const updated = await setCustomToolFlags({
      accountScope: params?.accountScope,
      id: tool.id,
      lastVerifyStatus: nextStatus,
      lastVerifyReportJson: JSON.stringify(report),
      lastVerifiedAtMs: nowMs,
      sdkVersion: targetSdkVersion,
      adapter: params?.adapter,
    });
    if (report.passed) {
      verifiedCount += 1;
    } else if (updated) {
      needsRepairTools.push(updated);
    }
  }

  let checkedWatchersCount = 0;
  let verifiedWatchersCount = 0;
  const needsRepairWatchers: OrdisStandingWatcherRecord[] = [];
  const reportsByWatcherName: Record<string, ToolVerificationReport> = {};

  for (const watcher of watchers) {
    if (
      params?.onlyOnSdkMismatch === true &&
      watcher.sdkVersion === targetSdkVersion &&
      watcher.lastVerifyStatus === 'verified'
    ) {
      continue;
    }
    checkedWatchersCount += 1;
    const eventsCheck = validateStandingWatcherTriggerEvents(watcher.triggerEventsJson);
    const cases = parseStoredVerificationCases(watcher.verificationCasesJson);
    const report = await verifyCandidateWatcher(
      {
        watcherName: watcher.watcherName,
        titleZh: watcher.titleZh,
        titleEn: watcher.titleEn,
        description: watcher.description,
        triggerEvents: eventsCheck.ok ? eventsCheck.events : [],
        conditionCode: watcher.conditionCode,
        cooldownMs: watcher.cooldownMs,
        verificationCases: cases.length > 0 ? cases : undefined,
        nowMs,
        sdkVersion: targetSdkVersion,
      },
      executor,
    );
    reportsByWatcherName[watcher.watcherName] = report;

    const nextStatus: ToolVerifyStatus = report.passed ? 'verified' : 'needs_repair';
    const updatedWatcher = await persistStandingWatcherVerifyStatus({
      accountScope: params?.accountScope,
      watcher,
      lastVerifyStatus: nextStatus,
      sdkVersion: targetSdkVersion,
      nowMs,
      adapter: params?.adapter,
    });
    if (report.passed) {
      verifiedWatchersCount += 1;
    } else {
      needsRepairWatchers.push(updatedWatcher);
    }
  }

  return {
    checkedCount,
    verifiedCount,
    needsRepairTools,
    reportsByToolName,
    checkedWatchersCount,
    verifiedWatchersCount,
    needsRepairWatchers,
    reportsByWatcherName,
  };
}

export async function listStandingWatchers(options?: {
  accountScope?: string | null;
  onlyActiveVerified?: boolean;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<OrdisStandingWatcherRecord[]> {
  const scope = normalizeScope(options?.accountScope);
  const isNative = options?.adapter?.forceNative ?? native;
  const invokeFn =
    options?.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  let items: OrdisStandingWatcherRecord[] | null = null;
  if (isNative) {
    try {
      const rows = await invokeFn<unknown[]>(ORDIS_CUSTOM_TOOL_IPC.listWatchers, {
        accountScope: options?.accountScope ?? null,
        scope: options?.accountScope ?? null,
      });
      if (Array.isArray(rows)) {
        items = rows
          .map(r => normalizeStandingWatcherRecord(r, scope))
          .filter((x): x is OrdisStandingWatcherRecord => x !== null)
          .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        writeLocalStandingWatchers(scope, items);
      }
    } catch {
      items = null;
    }
  }

  const resolved = items ?? readLocalStandingWatchers(scope);
  if (options?.onlyActiveVerified) {
    return resolved.filter(w => w.enabled && w.lastVerifyStatus === 'verified');
  }
  return resolved;
}

export async function verifyAndSaveStandingWatcher(params: {
  accountScope?: string | null;
  id?: string;
  watcherName: string;
  titleZh: string;
  titleEn: string;
  description: string;
  triggerEvents: readonly StandingWatcherEventKind[];
  conditionCode: string;
  cooldownMs?: number;
  verificationCases?: readonly ToolVerificationCase[];
  enabled?: boolean;
  createdByModel?: string;
  taintedByExternalData?: boolean;
  explicitUserApproval?: boolean;
  nowMs?: number;
  sandboxExecutor?: SandboxExecutorFn;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<{
  saved: boolean;
  record?: OrdisStandingWatcherRecord;
  report: ToolVerificationReport;
}> {
  const executor = resolveSandboxExecutor(params.sandboxExecutor, params.adapter);
  const nowMs = params.nowMs ?? Date.now();
  const cooldownMs = params.cooldownMs ?? MIN_STANDING_WATCHER_COOLDOWN_MS;
  const report = await verifyCandidateWatcher(
    {
      watcherName: params.watcherName,
      titleZh: params.titleZh,
      titleEn: params.titleEn,
      description: params.description,
      triggerEvents: params.triggerEvents,
      conditionCode: params.conditionCode,
      cooldownMs,
      verificationCases: params.verificationCases,
      taintedByExternalData: params.taintedByExternalData,
      explicitUserApproval: params.explicitUserApproval,
      nowMs,
      sdkVersion: ORDIS_AGENT_NATIVE_SDK_VERSION,
    },
    executor,
  );

  if (!report.passed) {
    return { saved: false, report };
  }

  const normalizedWatcherName = normalizeWatcherName(params.watcherName);
  const triggerCheck = validateStandingWatcherTriggerEvents(params.triggerEvents);
  const scope = normalizeScope(params.accountScope);
  const existingList = await listStandingWatchers({
    accountScope: params.accountScope,
    adapter: params.adapter,
  });
  const existing = existingList.find(
    w =>
      (params.id && w.id === params.id) || w.watcherName === normalizedWatcherName,
  );

  const upsertInput: OrdisStandingWatcherUpsertInput = {
    id: existing?.id ?? params.id?.trim() ?? createStandingWatcherId(nowMs),
    watcherName: normalizedWatcherName,
    titleZh: params.titleZh.trim(),
    titleEn: params.titleEn.trim(),
    description: params.description.trim(),
    triggerEventsJson: JSON.stringify(triggerCheck.ok ? triggerCheck.events : params.triggerEvents),
    conditionCode: params.conditionCode,
    verificationCasesJson: JSON.stringify(params.verificationCases ?? []),
    cooldownMs: Math.round(cooldownMs),
    enabled: params.enabled ?? existing?.enabled ?? true,
    sdkVersion: ORDIS_AGENT_NATIVE_SDK_VERSION,
    createdByModel: params.createdByModel?.trim() || existing?.createdByModel || 'ordis',
    lastVerifyStatus: 'verified',
    lastEvaluatedAtMs: existing?.lastEvaluatedAtMs ?? 0,
    lastTriggeredAtMs: existing?.lastTriggeredAtMs ?? 0,
    lastTriggerSummary: existing?.lastTriggerSummary ?? '',
    createdAtMs: existing?.createdAtMs ?? nowMs,
    updatedAtMs: nowMs,
  };

  let savedWatcher: OrdisStandingWatcherRecord = {
    ...upsertInput,
    accountScope: scope,
  };

  const isNative = params.adapter?.forceNative ?? native;
  const invokeFn =
    params.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  if (isNative) {
    const rawSaved = await invokeFn<unknown>(ORDIS_CUSTOM_TOOL_IPC.upsertWatcher, {
      accountScope: params.accountScope ?? null,
      scope: params.accountScope ?? null,
      input: upsertInput,
      watcher: upsertInput,
    });
    const normalizedSaved = normalizeStandingWatcherRecord(rawSaved, scope);
    if (!normalizedSaved) {
      throw new Error('Native standing watcher persistence returned an invalid record.');
    }
    savedWatcher = normalizedSaved;
  }

  const nextList = [
    savedWatcher,
    ...existingList.filter(
      w => w.id !== savedWatcher.id && w.watcherName !== savedWatcher.watcherName,
    ),
  ];
  writeLocalStandingWatchers(scope, nextList);
  dispatchMutationEvent(
    ORDIS_AGENT_NATIVE_EVENTS.standingWatchersUpdated,
    { accountScope: scope, watcherName: savedWatcher.watcherName, action: 'upsert' },
    params.adapter,
  );

  return {
    saved: true,
    record: savedWatcher,
    report,
  };
}

export async function deleteStandingWatcher(params: {
  accountScope?: string | null;
  id: string;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<boolean> {
  const cleanId = params.id.trim();
  if (!cleanId) return false;
  const scope = normalizeScope(params.accountScope);
  const existingList = await listStandingWatchers({
    accountScope: params.accountScope,
    adapter: params.adapter,
  });
  const target = existingList.find(w => w.id === cleanId || w.watcherName === cleanId);
  const targetId = target?.id ?? cleanId;

  const isNative = params.adapter?.forceNative ?? native;
  const invokeFn =
    params.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  let nativeDeleted = false;
  if (isNative) {
    nativeDeleted = Boolean(
      await invokeFn<boolean>(ORDIS_CUSTOM_TOOL_IPC.deleteWatcher, {
        accountScope: params.accountScope ?? null,
        scope: params.accountScope ?? null,
        idOrName: targetId,
        id: targetId,
      }),
    );
  }

  const filtered = existingList.filter(w => w.id !== targetId);
  const removedLocally = filtered.length !== existingList.length;
  const didDelete = isNative ? nativeDeleted : removedLocally;
  if (didDelete && removedLocally) {
    writeLocalStandingWatchers(scope, filtered);
  }
  if (didDelete) {
    dispatchMutationEvent(
      ORDIS_AGENT_NATIVE_EVENTS.standingWatchersUpdated,
      { accountScope: scope, id: targetId, action: 'delete' },
      params.adapter,
    );
    return true;
  }
  return false;
}

export async function recordStandingWatcherEvaluation(params: {
  accountScope?: string | null;
  id: string;
  evaluatedAtMs: number;
  triggered: boolean;
  triggeredAtMs?: number;
  triggerSummary?: string;
  lastVerifyStatus?: ToolVerifyStatus;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<OrdisStandingWatcherRecord | null> {
  const cleanId = params.id.trim();
  if (!cleanId) return null;
  const scope = normalizeScope(params.accountScope);
  const isNative = params.adapter?.forceNative ?? native;
  const invokeFn =
    params.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  let nativeUpdated: OrdisStandingWatcherRecord | null = null;
  if (isNative) {
    const rawUpdated = await invokeFn<unknown>(ORDIS_CUSTOM_TOOL_IPC.recordWatcherEval, {
      accountScope: params.accountScope ?? null,
      scope: params.accountScope ?? null,
      idOrName: cleanId,
      id: cleanId,
      evaluatedAtMs: params.evaluatedAtMs,
      triggered: params.triggered,
      ...(params.triggered
        ? {
            triggeredAtMs: params.triggeredAtMs ?? params.evaluatedAtMs,
            triggerSummary: params.triggerSummary ?? '',
          }
        : {}),
      ...(params.lastVerifyStatus ? { lastVerifyStatus: params.lastVerifyStatus } : {}),
    });
    if (rawUpdated === null || rawUpdated === false) {
      return null;
    }
    nativeUpdated = normalizeStandingWatcherRecord(rawUpdated, scope);
  }

  const existingList = readLocalStandingWatchers(scope);
  const idx = existingList.findIndex(w => w.id === cleanId || w.watcherName === cleanId);
  if (idx < 0) {
    if (nativeUpdated) {
      writeLocalStandingWatchers(scope, [nativeUpdated, ...existingList]);
      return nativeUpdated;
    }
    return null;
  }

  const current = existingList[idx];
  const updated: OrdisStandingWatcherRecord = nativeUpdated ?? {
    ...current,
    lastEvaluatedAtMs: params.evaluatedAtMs,
    ...(params.triggered
      ? {
          lastTriggeredAtMs: params.triggeredAtMs ?? params.evaluatedAtMs,
          lastTriggerSummary: (params.triggerSummary ?? '').slice(0, 300),
        }
      : {}),
    ...(params.lastVerifyStatus ? { lastVerifyStatus: params.lastVerifyStatus } : {}),
    updatedAtMs: params.evaluatedAtMs,
  };
  const nextList = [...existingList];
  nextList[idx] = updated;
  writeLocalStandingWatchers(scope, nextList);
  return updated;
}

export async function importAndVerifyCustomToolPack(params: {
  rawJson: string;
  accountScope?: string | null;
  sandboxExecutor?: SandboxExecutorFn;
  adapter?: ToolForgeRuntimeAdapter;
}): Promise<{
  ok: boolean;
  error?: string;
  savedTools: CustomOrdisToolRecord[];
  rejectedTools: Array<{ toolName: string; report: ToolVerificationReport }>;
  savedWatchers: OrdisStandingWatcherRecord[];
  rejectedWatchers: Array<{ watcherName: string; report: ToolVerificationReport }>;
}> {
  const parsed = parseCustomToolPackJson(params.rawJson, {
    accountScope: normalizeScope(params.accountScope),
  });
  if (!parsed.ok) {
    return {
      ok: false,
      error: parsed.error,
      savedTools: [],
      rejectedTools: [],
      savedWatchers: [],
      rejectedWatchers: [],
    };
  }

  const savedTools: CustomOrdisToolRecord[] = [];
  const rejectedTools: Array<{ toolName: string; report: ToolVerificationReport }> = [];
  for (const unverifiedTool of parsed.tools) {
    const cases = parseStoredVerificationCases(unverifiedTool.verificationCasesJson);
    const res = await verifyAndSaveCustomTool({
      accountScope: params.accountScope,
      toolName: unverifiedTool.toolName,
      titleZh: unverifiedTool.titleZh,
      titleEn: unverifiedTool.titleEn,
      description: unverifiedTool.description,
      inputSchema: unverifiedTool.inputSchemaJson,
      sandboxCode: unverifiedTool.sandboxCode,
      verificationCases: cases,
      enabled: true,
      pinnedToPalette: unverifiedTool.pinnedToPalette,
      createdByModel: 'imported_pack',
      sandboxExecutor: params.sandboxExecutor,
      adapter: params.adapter,
    });
    if (res.saved && res.record) {
      savedTools.push(res.record);
    } else {
      rejectedTools.push({ toolName: unverifiedTool.toolName, report: res.report });
    }
  }

  const savedWatchers: OrdisStandingWatcherRecord[] = [];
  const rejectedWatchers: Array<{ watcherName: string; report: ToolVerificationReport }> = [];
  for (const unverifiedWatcher of parsed.watchers) {
    const eventsCheck = validateStandingWatcherTriggerEvents(unverifiedWatcher.triggerEventsJson);
    const cases = parseStoredVerificationCases(unverifiedWatcher.verificationCasesJson);
    const res = await verifyAndSaveStandingWatcher({
      accountScope: params.accountScope,
      watcherName: unverifiedWatcher.watcherName,
      titleZh: unverifiedWatcher.titleZh,
      titleEn: unverifiedWatcher.titleEn,
      description: unverifiedWatcher.description,
      triggerEvents: eventsCheck.ok ? eventsCheck.events : [],
      conditionCode: unverifiedWatcher.conditionCode,
      cooldownMs: unverifiedWatcher.cooldownMs,
      verificationCases: cases.length > 0 ? cases : undefined,
      enabled: true,
      createdByModel: 'imported_pack',
      sandboxExecutor: params.sandboxExecutor,
      adapter: params.adapter,
    });
    if (res.saved && res.record) {
      savedWatchers.push(res.record);
    } else {
      rejectedWatchers.push({ watcherName: unverifiedWatcher.watcherName, report: res.report });
    }
  }

  return {
    ok: true,
    savedTools,
    rejectedTools,
    savedWatchers,
    rejectedWatchers,
  };
}

export function subscribeCustomTools(options: {
  accountScope?: string | null;
  onChange: () => void;
}): () => void {
  const expectedScope =
    options.accountScope !== undefined ? normalizeScope(options.accountScope) : null;
  const matches = (incoming: unknown): boolean => {
    if (!expectedScope || typeof incoming !== 'string' || !incoming.trim()) return true;
    return incoming.trim() === expectedScope;
  };
  const onDom = (e: Event) => {
    const detail = (e as CustomEvent<{ accountScope?: string } | undefined>).detail;
    if (!matches(detail?.accountScope)) return;
    options.onChange();
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(ORDIS_AGENT_NATIVE_EVENTS.customToolsUpdated, onDom);
  }
  let disposed = false;
  const offNative = native
    ? listen<{ accountScope?: string } | undefined>(
        ORDIS_AGENT_NATIVE_EVENTS.customToolsUpdated,
        evt => {
          if (disposed || !matches(evt.payload?.accountScope)) return;
          options.onChange();
        },
      )
    : null;
  return () => {
    disposed = true;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener(ORDIS_AGENT_NATIVE_EVENTS.customToolsUpdated, onDom);
    }
    void offNative?.then(fn => fn()).catch(() => {});
  };
}

export function subscribeStandingWatchers(options: {
  accountScope?: string | null;
  onChange: () => void;
}): () => void {
  const expectedScope =
    options.accountScope !== undefined ? normalizeScope(options.accountScope) : null;
  const matches = (incoming: unknown): boolean => {
    if (!expectedScope || typeof incoming !== 'string' || !incoming.trim()) return true;
    return incoming.trim() === expectedScope;
  };
  const onDom = (e: Event) => {
    const detail = (e as CustomEvent<{ accountScope?: string } | undefined>).detail;
    if (!matches(detail?.accountScope)) return;
    options.onChange();
  };
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(ORDIS_AGENT_NATIVE_EVENTS.standingWatchersUpdated, onDom);
  }
  let disposed = false;
  const offNative = native
    ? listen<{ accountScope?: string } | undefined>(
        ORDIS_AGENT_NATIVE_EVENTS.standingWatchersUpdated,
        evt => {
          if (disposed || !matches(evt.payload?.accountScope)) return;
          options.onChange();
        },
      )
    : null;
  return () => {
    disposed = true;
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener(ORDIS_AGENT_NATIVE_EVENTS.standingWatchersUpdated, onDom);
    }
    void offNative?.then(fn => fn()).catch(() => {});
  };
}

const DEFAULT_EMPTY_DATASETS: Readonly<Record<SandboxDatasetName, unknown>> = {
  catalog: [],
  itemDetails: {},
  relics: [],
  plannerMods: [],
  rivenCatalog: [],
  vendorCatalog: [],
  inventorySets: [],
  syndicates: [],
  demandCatalog: {},
  marketPrices: {},
  tradableSlugs: [],
  collection: null,
  ledger: null,
  worldStatus: null,
  todos: null,
};

type LightweightNodeVmScriptLike = {
  runInContext: (context: object, options?: { timeout?: number }) => unknown;
};

type LightweightNodeVmLike = {
  createContext: (
    contextObject?: object,
    options?: { codeGeneration?: { strings?: boolean; wasm?: boolean } },
  ) => object;
  Script: new (
    code: string,
    options?: { filename?: string; lineOffset?: number },
  ) => LightweightNodeVmScriptLike;
};

function loadLightweightNodeVm(): LightweightNodeVmLike | null {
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
    const mod = proc.getBuiltinModule('node:vm') as Partial<LightweightNodeVmLike> | undefined;
    if (mod && typeof mod.createContext === 'function' && typeof mod.Script === 'function') {
      return mod as LightweightNodeVmLike;
    }
    return null;
  } catch {
    return null;
  }
}

const LIGHTWEIGHT_FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeLightweightOutput(value: unknown, depth = 0, seen?: WeakSet<object>): unknown {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (depth > 24) return '[MaxDepth]';
  const visited = seen ?? new WeakSet<object>();
  if (visited.has(value)) return '[Circular]';
  visited.add(value);
  if (Array.isArray(value)) {
    const arr = new Array<unknown>(value.length);
    for (let i = 0; i < value.length; i += 1) {
      arr[i] = sanitizeLightweightOutput(value[i], depth + 1, visited);
    }
    return arr;
  }
  const tag = Object.prototype.toString.call(value);
  if (value instanceof Date || tag === '[object Date]') {
    const t = (value as Date).getTime();
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  const out: Record<string, unknown> = {};
  const src = value as Record<string, unknown>;
  for (const k of Object.keys(src)) {
    if (LIGHTWEIGHT_FORBIDDEN_KEYS.has(k)) continue;
    if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
    const v = src[k];
    if (typeof v === 'function' || typeof v === 'symbol') continue;
    Object.defineProperty(out, k, {
      value: sanitizeLightweightOutput(v, depth + 1, visited),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

const LIGHTWEIGHT_VM_BOOTSTRAP = `(function() {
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
    if (Array.isArray(val)) {
      const len = val.length;
      const arr = new Array(len);
      for (let i = 0; i < len; i += 1) arr[i] = toVm(val[i], depth + 1);
      return arr;
    }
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
  function createDatasetHost(readDataset) {
    const out = {};
    return new Proxy(out, {
      get(_target, prop) {
        if (typeof prop !== "string" || FORBIDDEN[prop] === 1) return undefined;
        try {
          return toVm(readDataset(prop), 0);
        } catch (err) {
          throw toVmError(err);
        }
      },
    });
  }
  function wrapHostFn(fn, callHost) {
    return function(...callArgs) {
      try {
        const argsJson = encodeCallArgs(callArgs);
        const res = callHost(fn, argsJson);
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
    };
  }
  function createHelpersHost(getHelper, callHost) {
    const out = {};
    return new Proxy(out, {
      get(_target, prop) {
        if (typeof prop !== "string" || FORBIDDEN[prop] === 1) return undefined;
        const fn = getHelper(prop);
        return typeof fn === "function" ? wrapHostFn(fn, callHost) : undefined;
      },
    });
  }
  function wrapObject(obj, callHost) {
    if (obj === null || obj === undefined || typeof obj !== "object") return obj;
    const out = {};
    for (const k of Object.keys(obj)) {
      if (FORBIDDEN[k] === 1) continue;
      const v = obj[k];
      if (typeof v === "function") {
        Object.defineProperty(out, k, {
          value: wrapHostFn(v, callHost),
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
  return { toVm, createDatasetHost, createHelpersHost, wrapHostFn, wrapObject };
})()`;

function deserializeLightweightHostArgs(argsJson: string): unknown[] {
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

const LIGHTWEIGHT_SHADOWED_GLOBALS = [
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
  'Proxy',
  'Reflect',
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
  'WebAssembly',
  'localStorage',
  'sessionStorage',
  'process',
] as const;

function extractUserErrorLine(stack: string | undefined, wrapperHeaderLines: number): number | undefined {
  if (!stack) return undefined;
  const sandboxMatches = [...stack.matchAll(/<sandbox>:(\d+):(\d+)/g)];
  for (const m of sandboxMatches) {
    const rawLine = Number(m[1]);
    if (Number.isInteger(rawLine) && rawLine > 0) {
      return rawLine;
    }
  }
  const matches = [...stack.matchAll(/<anonymous>:(\d+):(\d+)/g)];
  for (const m of matches) {
    const rawLine = Number(m[1]);
    if (Number.isInteger(rawLine) && rawLine > wrapperHeaderLines) {
      return rawLine - wrapperHeaderLines;
    }
  }
  return undefined;
}

export function createLightweightSandboxExecutor(
  options?: LightweightTestSandboxOptions,
): SandboxExecutorFn {
  return async params => {
    const startedAt = Date.now();
    const trace = createEmptySandboxTrace(params.code);

    if (params.abortSignal?.aborted) {
      return {
        ok: false,
        error: {
          name: 'AbortError',
          message: 'Sandbox execution aborted',
        },
        trace,
      };
    }

    const staticViolations = scanForbiddenSandboxConstructs(params.code);
    if (staticViolations.length > 0) {
      return {
        ok: false,
        error: {
          name: 'SandboxSecurityError',
          message: staticViolations.join('; '),
        },
        trace,
      };
    }

    if (typeof window !== 'undefined' && !options?.allowNodeVmWithMockWindow) {
      return {
        ok: false,
        error: {
          name: 'SandboxIsolationUnavailableError',
          message:
            'In-process lightweight sandbox execution is disabled in browser/WebView environments; a dedicated Web Worker is required.',
        },
        trace,
      };
    }

    const vmMod = loadLightweightNodeVm();
    if (!vmMod) {
      return {
        ok: false,
        error: {
          name: 'SandboxIsolationUnavailableError',
          message:
            'Lightweight sandbox executor requires isolated Node VM test runtime and cannot run inside WebView.',
        },
        trace,
      };
    }

    const timeoutCpuMs =
      typeof options?.timeoutCpuMs === 'number' &&
      Number.isFinite(options.timeoutCpuMs) &&
      options.timeoutCpuMs > 0
        ? options.timeoutCpuMs
        : DEFAULT_SANDBOX_CPU_TIMEOUT_MS;

    const baseCtx: AssistantContext = params.assistantCtx
      ? params.environment === 'empty_account_resilience'
        ? createEmptyResilienceContext(params.assistantCtx)
        : params.assistantCtx
      : { catalog: [] };
    const canonicalBinding = createSameSourceSandboxApi(baseCtx);

    const hasLiveOverride = Boolean(options?.liveDatasets);
    const liveOverrides = options?.liveDatasets ?? {};
    const baseLive: Record<SandboxDatasetName, unknown> = {
      ...DEFAULT_EMPTY_DATASETS,
      collection: { items: [], credits: 0, platinum: 0 },
      ledger: { trades: [], generalDataPoints: [] },
      worldStatus: { fissures: [], cycles: {}, voidTrader: null },
      todos: [],
      ...liveOverrides,
    };

    const activeDatasets: Record<SandboxDatasetName, unknown> =
      params.environment === 'empty_account_resilience'
        ? {
            ...baseLive,
            collection: null,
            ledger: null,
            todos: null,
            marketPrices: {},
          }
        : baseLive;

    const readSet = new Set<SandboxDatasetName>();
    const readDataset = (prop: string): unknown => {
      if ((SANDBOX_DATASET_NAMES as readonly string[]).includes(prop)) {
        const dsName = prop as SandboxDatasetName;
        readSet.add(dsName);
        if (
          params.assistantCtx &&
          (!hasLiveOverride || !Object.prototype.hasOwnProperty.call(liveOverrides, dsName))
        ) {
          return canonicalBinding.tenno.datasets[dsName]();
        }
        return activeDatasets[dsName];
      }
      return undefined;
    };

    const helpersUsed = new Set<string>();
    const domainHelpers = options?.domainHelpers ?? {};
    const getHelper = (prop: string): ((...fnArgs: unknown[]) => unknown) | undefined => {
      if (Object.prototype.hasOwnProperty.call(domainHelpers, prop)) {
        helpersUsed.add(prop);
        return domainHelpers[prop];
      }
      return undefined;
    };

    const sandboxConsoleLog = (...items: unknown[]) => {
      canonicalBinding.appendLog('log', items);
    };
    const sandboxConsoleWarn = (...items: unknown[]) => {
      canonicalBinding.appendLog('warn', items);
    };
    const sandboxConsoleError = (...items: unknown[]) => {
      canonicalBinding.appendLog('error', items);
    };

    const emitWidget = (spec: SandboxWidgetInput | WidgetSandboxSpec): WidgetSandboxSpec =>
      canonicalBinding.tenno.ui.renderWidget(spec);
    const stageAction = (action: StagedUiOrAppAction): StagedUiOrAppAction =>
      canonicalBinding.tenno.actions.stage(action);

    const canonicalDatasetFns = Object.fromEntries(
      SANDBOX_DATASET_NAMES.map(dsName => [dsName, () => readDataset(dsName)]),
    );

    const tennoSdk = {
      sdkVersion: canonicalBinding.tenno.sdkVersion,
      datasets: canonicalDatasetFns,
      accountSummary: () => {
        readSet.add('collection');
        return canonicalBinding.tenno.accountSummary();
      },
      resolveItem: (queryOrId: string) => canonicalBinding.tenno.resolveItem(queryOrId),
      searchCatalog: (query: string, limit?: number) =>
        canonicalBinding.tenno.searchCatalog(query, limit),
      domain: canonicalBinding.tenno.domain,
      market: canonicalBinding.tenno.market,
      ui: {
        renderWidget: emitWidget,
      },
      actions: {
        stage: stageAction,
      },
    };

    const referencedDatasets = SANDBOX_DATASET_NAMES.filter(ds => {
      if (!new RegExp(`\\b${ds}\\b`).test(params.code)) return false;
      if (new RegExp(`\\b(?:const|let|var|function)\\s+${ds}\\b`).test(params.code)) return false;
      if (new RegExp(`\\btenno\\s*\\.\\s*datasets\\s*\\.\\s*${ds}\\b`).test(params.code)) {
        return false;
      }
      return true;
    });
    const datasetBindings = referencedDatasets
      .map(ds => `const ${ds} = __datasets.${ds};`)
      .join(' ');
    const shadowedParams = LIGHTWEIGHT_SHADOWED_GLOBALS.join(', ');
    const headerLines = 4;
    const wrappedScript = `(async function(tenno, args, __datasets, helpers, console, emitWidget, stageAction, environment, ${shadowedParams}) {\n"use strict";\nconst datasets = __datasets;\n${datasetBindings}\n${params.code}\n})`;

    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let onAbort: (() => void) | null = null;

    const finalizeTrace = (elapsedMs: number) => {
      const snap = canonicalBinding.getTraceSnapshot({
        executedCode: params.code,
        cpuDurationMs: elapsedMs,
        totalDurationMs: elapsedMs,
      });
      const mergedDatasets = new Set<SandboxDatasetName>([...snap.datasetsRead, ...readSet]);
      const mergedHelpers = new Set<string>([...snap.domainHelpersUsed, ...helpersUsed]);
      snap.datasetsRead = [...mergedDatasets];
      snap.domainHelpersUsed = [...mergedHelpers];
      return snap;
    };

    try {
      const vmContext = vmMod.createContext(Object.create(null), {
        codeGeneration: { strings: false, wasm: false },
      });
      const bootstrap = new vmMod.Script(LIGHTWEIGHT_VM_BOOTSTRAP, {
        filename: '<sandbox-bootstrap>',
      }).runInContext(vmContext) as {
        toVm: (val: unknown, depth: number) => unknown;
        createDatasetHost: (reader: (prop: string) => unknown) => unknown;
        createHelpersHost: (
          getter: (prop: string) => ((...fnArgs: unknown[]) => unknown) | undefined,
          callHost: (fn: (...fnArgs: unknown[]) => unknown, argsJson: string) => unknown,
        ) => unknown;
        wrapHostFn: (
          fn: (...fnArgs: unknown[]) => unknown,
          callHost: (fn: (...fnArgs: unknown[]) => unknown, argsJson: string) => unknown,
        ) => unknown;
        wrapObject: (
          obj: unknown,
          callHost: (fn: (...fnArgs: unknown[]) => unknown, argsJson: string) => unknown,
        ) => unknown;
      };
      const callHost = (fn: (...fnArgs: unknown[]) => unknown, argsJson: string): unknown => {
        const hostArgs = deserializeLightweightHostArgs(argsJson);
        return fn(...hostArgs);
      };
      const vmConsole = Object.freeze({
        log: bootstrap.wrapHostFn(sandboxConsoleLog, callHost),
        warn: bootstrap.wrapHostFn(sandboxConsoleWarn, callHost),
        error: bootstrap.wrapHostFn(sandboxConsoleError, callHost),
      });
      const vmTenno = bootstrap.wrapObject(tennoSdk, callHost);
      const vmArgs = Object.freeze(bootstrap.toVm(params.args, 0));
      const vmDatasets = bootstrap.createDatasetHost(readDataset);
      const vmHelpers = bootstrap.createHelpersHost(getHelper, callHost);
      const vmEmitWidget = bootstrap.wrapHostFn(
        emitWidget as (...fnArgs: unknown[]) => unknown,
        callHost,
      );
      const vmStageAction = bootstrap.wrapHostFn(
        stageAction as (...fnArgs: unknown[]) => unknown,
        callHost,
      );
      const shadowedUndefined = new Array<undefined>(LIGHTWEIGHT_SHADOWED_GLOBALS.length).fill(
        undefined,
      );

      const syncTimeout = Math.max(50, Math.ceil(timeoutCpuMs));
      const script = new vmMod.Script(wrappedScript, {
        filename: '<sandbox>',
        lineOffset: -headerLines,
      });
      const fn = script.runInContext(vmContext, { timeout: syncTimeout }) as (
        ...callArgs: unknown[]
      ) => Promise<unknown>;

      const vmContextRec = vmContext as Record<string, unknown>;
      vmContextRec.__ordisInvoke = () => {
        delete vmContextRec.__ordisInvoke;
        return fn(
          vmTenno,
          vmArgs,
          vmDatasets,
          vmHelpers,
          vmConsole,
          vmEmitWidget,
          vmStageAction,
          params.environment,
          ...shadowedUndefined,
        );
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

      const deadlinePromise = new Promise<never>((_resolve, reject) => {
        timeoutTimer = setTimeout(() => {
          const err = new Error(`Sandbox CPU execution exceeded ${timeoutCpuMs}ms budget`);
          err.name = 'SandboxTimeoutError';
          reject(err);
        }, Math.max(1, Math.ceil(timeoutCpuMs)));
        if (params.abortSignal) {
          onAbort = () => {
            const err = new Error('Sandbox execution aborted');
            err.name = 'AbortError';
            reject(err);
          };
          params.abortSignal.addEventListener('abort', onAbort, { once: true });
        }
      });

      const rawValue = await Promise.race([invokedPromise, deadlinePromise]);
      const elapsed = Math.max(1, Date.now() - startedAt);
      return {
        ok: true,
        value: sanitizeLightweightOutput(rawValue),
        trace: finalizeTrace(elapsed),
      };
    } catch (err) {
      const elapsed = Math.max(1, Date.now() - startedAt);
      const errObj =
        err && typeof err === 'object'
          ? (err as { name?: unknown; message?: unknown; stack?: unknown })
          : null;
      const stack = typeof errObj?.stack === 'string' ? errObj.stack : undefined;
      const line = extractUserErrorLine(stack, headerLines);
      return {
        ok: false,
        error: {
          name: typeof errObj?.name === 'string' && errObj.name ? errObj.name : 'Error',
          message: typeof errObj?.message === 'string' ? errObj.message : String(err),
          ...(typeof line === 'number' ? { line } : {}),
          ...(stack ? { stack } : {}),
        },
        trace: finalizeTrace(elapsed),
      };
    } finally {
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      if (onAbort && params.abortSignal) {
        params.abortSignal.removeEventListener('abort', onAbort);
      }
    }
  };
}
