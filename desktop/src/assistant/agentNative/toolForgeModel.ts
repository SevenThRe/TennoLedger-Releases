import { z } from 'zod';
import { stripJsCommentsForSecurityScan } from './jsScanModel.ts';
import type { AssistantToolRunRecord } from '../../assistantConfigModel.ts';
import type { AssistantContext } from '../../assistantModel.ts';
import {
  type CapabilityExecutionContext,
  type CapabilityExecutionResult,
  type CapabilityRegistry,
  type CapabilitySafetyTier,
  type OrdisCapabilityDescriptor,
} from '../capabilityRegistryModel.ts';
import {
  ORDIS_AGENT_NATIVE_SDK_VERSION,
  STANDING_WATCHER_EVENT_KINDS,
  type CustomOrdisToolRecord,
  type OrdisStandingWatcherRecord,
  type SandboxAuditTrace,
  type SandboxDatasetName,
  type SandboxErrorDetail,
  type SandboxExecutionResult,
  type StandingWatcherEvaluationValue,
  type StandingWatcherEventKind,
  type ToolVerificationAssertion,
  type ToolVerificationCase,
  type ToolVerificationCaseOutcome,
  type ToolVerificationReport,
} from './contractsModel.ts';

export const MIN_STANDING_WATCHER_COOLDOWN_MS = 60_000;
export const MAX_SANDBOX_CODE_LENGTH = 64_000;
export const ORDIS_CUSTOM_TOOL_PACK_FORMAT = 'tennoledger.ordis.tool_pack.v1' as const;

export const RESERVED_ORDIS_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
  'search_catalog',
  'query_account',
  'query_world',
  'plan_farming_and_mastery',
  'plan_relics_and_economy',
  'resolve_wiki',
  'web_search',
  'market_read',
  'propose_market_orders',
  'propose_build_loadout',
  'prepare_missing_purchases',
  'manage_loadouts',
  'compare_riven_rolls',
  'manage_todos',
  'app_control',
  'manage_arbitrations',
  'manage_alerts_and_snipers',
  'propose_app_actions',
  'manage_memory',
  'manage_goals',
  'search_past_sessions',
  'inspect_game_screen',
  'ordis_perform',
  'sandbox_exec',
  'tool_forge',
  'standing_watchers',
  'semantic_ui',
  'widget_sandbox',
  'delegate_subtask',
]);

export type SandboxExecutionEnvironment = 'live_context' | 'empty_account_resilience';

export type SandboxExecutorFn = (params: {
  code: string;
  args: Record<string, unknown>;
  environment: SandboxExecutionEnvironment;
  assistantCtx?: AssistantContext;
  accountScope?: string;
  abortSignal?: AbortSignal;
  eventKind?: StandingWatcherEventKind;
}) => Promise<SandboxExecutionResult>;

export type ToolNameValidationResult =
  | { ok: true; toolName: string }
  | { ok: false; error: string };

export type WatcherNameValidationResult =
  | { ok: true; watcherName: string }
  | { ok: false; error: string };

export type JsonSchemaValidationResult =
  | { ok: true; normalizedSchema: Record<string, unknown> }
  | { ok: false; errors: string[] };

export type JsonSchemaArgsValidationResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; errors: string[] };

export type CandidateToolInput = {
  toolName: string;
  titleZh: string;
  titleEn: string;
  description: string;
  inputSchema: unknown;
  sandboxCode: string;
  verificationCases: readonly ToolVerificationCase[];
  taintedByExternalData?: boolean;
  explicitUserApproval?: boolean;
  nowMs?: number;
  sdkVersion?: string;
};

export type CandidateWatcherInput = {
  watcherName: string;
  titleZh: string;
  titleEn: string;
  description: string;
  triggerEvents: readonly StandingWatcherEventKind[] | unknown;
  conditionCode: string;
  cooldownMs: number;
  verificationCases?: readonly ToolVerificationCase[];
  taintedByExternalData?: boolean;
  explicitUserApproval?: boolean;
  nowMs?: number;
  sdkVersion?: string;
};

export type ExportedCustomToolItem = {
  toolName: string;
  titleZh: string;
  titleEn: string;
  description: string;
  inputSchema: Record<string, unknown>;
  sandboxCode: string;
  verificationCases: ToolVerificationCase[];
  sdkVersion: string;
  version: number;
  pinnedToPalette: boolean;
};

export type ExportedStandingWatcherItem = {
  watcherName: string;
  titleZh: string;
  titleEn: string;
  description: string;
  triggerEvents: StandingWatcherEventKind[];
  conditionCode: string;
  verificationCases: ToolVerificationCase[];
  cooldownMs: number;
  sdkVersion: string;
};

export type CustomOrdisToolPack = {
  format: typeof ORDIS_CUSTOM_TOOL_PACK_FORMAT;
  sdkVersion: string;
  exportedAtMs: number;
  tools: ExportedCustomToolItem[];
  watchers: ExportedStandingWatcherItem[];
};

export type ParsedCustomToolPackResult =
  | {
      ok: true;
      tools: CustomOrdisToolRecord[];
      watchers: OrdisStandingWatcherRecord[];
      warnings: string[];
    }
  | {
      ok: false;
      error: string;
    };

const CUSTOM_TOOL_NAME_RE = /^custom_[a-z0-9_]{3,48}$/;
const WATCHER_NAME_RE = /^watcher_[a-z0-9_]{3,48}$/;
const ALLOWED_JSON_SCHEMA_TYPES = new Set([
  'string',
  'number',
  'integer',
  'boolean',
  'array',
  'object',
]);
const STANDING_EVENT_SET: ReadonlySet<string> = new Set<string>(STANDING_WATCHER_EVENT_KINDS);

type ForbiddenConstructRule = {
  pattern: RegExp;
  label: string;
  scanRawStrings?: boolean;
};

const FORBIDDEN_CODE_RULES: readonly ForbiddenConstructRule[] = [
  { pattern: /\beval\b/, label: 'Forbidden dynamic evaluation: eval' },
  { pattern: /['"]eval['"]/, label: 'Forbidden dynamic evaluation: eval', scanRawStrings: true },
  { pattern: /\bFunction\b/, label: 'Forbidden dynamic constructor: Function(' },
  { pattern: /['"]Function['"]/, label: 'Forbidden dynamic constructor: Function(', scanRawStrings: true },
  { pattern: /\bimport\s*\(/, label: 'Forbidden dynamic import: import(' },
  { pattern: /\bimport\s*\.\s*meta\b/, label: 'Forbidden module metadata access: import.meta' },
  { pattern: /\bwith\s*\(/, label: 'Forbidden scope statement: with(' },
  { pattern: /\bfetch\b/, label: 'Forbidden network API: fetch(' },
  { pattern: /\bXMLHttpRequest\b/, label: 'Forbidden network API: XMLHttpRequest' },
  { pattern: /\bWebSocket\b/, label: 'Forbidden network API: WebSocket' },
  { pattern: /\bEventSource\b/, label: 'Forbidden network API: EventSource' },
  { pattern: /__TAURI/, label: 'Forbidden native bridge symbol: __TAURI', scanRawStrings: true },
  { pattern: /\blocalStorage\b/, label: 'Forbidden web storage symbol: localStorage' },
  { pattern: /\bsessionStorage\b/, label: 'Forbidden web storage symbol: sessionStorage' },
  { pattern: /\bindexedDB\b/, label: 'Forbidden web storage symbol: indexedDB' },
  { pattern: /\bdocument\b/, label: 'Forbidden DOM global access: document' },
  { pattern: /\bwindow\b/, label: 'Forbidden browser global access: window' },
  { pattern: /\bglobalThis\b/, label: 'Forbidden global scope access: globalThis' },
  { pattern: /\bself\b/, label: 'Forbidden worker scope access: self' },
  { pattern: /\btop\b/, label: 'Forbidden global scope access: top' },
  { pattern: /\bparent\b/, label: 'Forbidden global scope access: parent' },
  { pattern: /\bframes\b/, label: 'Forbidden global scope access: frames' },
  { pattern: /\bprocess\b/, label: 'Forbidden host process access: process' },
  { pattern: /(?:\?\.|\.)\s*constructor\b/, label: 'Forbidden prototype escape: .constructor' },
  {
    pattern: /\{\s*[^}]*\bconstructor\b/,
    label: 'Forbidden prototype escape: { constructor }',
  },
  { pattern: /\bconstructor\b/, label: 'Forbidden prototype escape: constructor' },
  { pattern: /\bprototype\b/, label: 'Forbidden prototype access: prototype' },
  {
    pattern: /\[\s*['"`]constructor['"`]\s*\]/,
    label: 'Forbidden prototype escape: ["constructor"]',
    scanRawStrings: true,
  },
  { pattern: /\b__proto__\b/, label: 'Forbidden prototype access: __proto__' },
  {
    pattern: /\[\s*['"`]__proto__['"`]\s*\]/,
    label: 'Forbidden prototype access: ["__proto__"]',
    scanRawStrings: true,
  },
  {
    pattern: /(?:constructor|__proto__)/,
    label: 'Forbidden prototype token in literal/code: constructor/__proto__',
    scanRawStrings: true,
  },
  {
    pattern: /\bString\s*(?:\?\.\s*|\.\s*)(?:fromCharCode|fromCodePoint)\b|\b(?:fromCharCode|fromCodePoint)\b/,
    label: 'Forbidden dynamic string builder: String.fromCharCode/fromCodePoint',
  },
  {
    pattern: /\bString\s*(?:\?\.\s*)?\[\s*['"`](?:fromCharCode|fromCodePoint)['"`]\s*\]/,
    label: 'Forbidden dynamic string builder: String["fromCharCode"/"fromCodePoint"]',
    scanRawStrings: true,
  },
  {
    pattern:
      /\bObject\s*(?:\?\.\s*|\.\s*)(?:getPrototypeOf|setPrototypeOf|defineProperty|defineProperties|getOwnPropertyDescriptors?)\b|\b(?:getPrototypeOf|setPrototypeOf|defineProperty|defineProperties|getOwnPropertyDescriptors?)\b/,
    label: 'Forbidden prototype/property reflection API: Object.*',
  },
  {
    pattern:
      /\bObject\s*(?:\?\.\s*)?\[\s*['"`](?:getPrototypeOf|setPrototypeOf|defineProperty|defineProperties|getOwnPropertyDescriptors?)['"`]\s*\]/,
    label: 'Forbidden prototype/property reflection API: Object["*"]',
    scanRawStrings: true,
  },
  { pattern: /\bimportScripts\b/, label: 'Forbidden worker loader: importScripts(' },
  { pattern: /\bWorker\b/, label: 'Forbidden worker API: Worker' },
  { pattern: /\bSharedWorker\b/, label: 'Forbidden worker API: SharedWorker' },
  { pattern: /\bBroadcastChannel\b/, label: 'Forbidden channel API: BroadcastChannel' },
  { pattern: /\bBlob\b/, label: 'Forbidden binary API: Blob' },
  { pattern: /\b(?:URL|webkitURL)\b/, label: 'Forbidden URL API: URL' },
  { pattern: /\bReflect\b/, label: 'Forbidden meta-programming API: Reflect' },
  { pattern: /\bProxy\b/, label: 'Forbidden meta-programming API: Proxy' },
  { pattern: /\bWebAssembly\b/, label: 'Forbidden binary runtime: WebAssembly' },
  { pattern: /\bAtomics\b/, label: 'Forbidden shared memory API: Atomics' },
  { pattern: /\bSharedArrayBuffer\b/, label: 'Forbidden shared memory API: SharedArrayBuffer' },
  { pattern: /\bnavigator\b/, label: 'Forbidden browser API: navigator' },
  { pattern: /\bcaches\b/, label: 'Forbidden cache API: caches' },
  { pattern: /\bpostMessage\b/, label: 'Forbidden messaging API: postMessage' },
  { pattern: /\baddEventListener\b/, label: 'Forbidden worker event API: addEventListener' },
  { pattern: /\bremoveEventListener\b/, label: 'Forbidden worker event API: removeEventListener' },
  { pattern: /\bdispatchEvent\b/, label: 'Forbidden worker event API: dispatchEvent' },
  { pattern: /\bonmessage\b/, label: 'Forbidden worker event handler: onmessage' },
  { pattern: /\bonerror\b/, label: 'Forbidden worker event handler: onerror' },
];

const STAGED_ACTION_HINT_RE =
  /\b(?:stageAction|stageUiAction|stageAppAction|proposeAction|stagedActions)\b|\bactions\s*(?:(?:\?\.|\.)\s*stage\b|(?:\?\.)?\s*\[)|\btenno\s*(?:\?\.|\.)\s*actions\b|\{\s*[^}]*\bactions\b[^}]*\}\s*=\s*tenno\b/;
const STAGED_ACTION_RAW_HINT_RE = /\[\s*['"`](?:actions|stage)['"`]\s*\]/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function createEmptySandboxTrace(executedCode = ''): SandboxAuditTrace {
  return {
    executedCode,
    cpuDurationMs: 0,
    totalDurationMs: 0,
    datasetsRead: [],
    domainHelpersUsed: [],
    rpcCalls: [],
    logs: [],
    emittedWidgets: [],
    stagedActions: [],
  };
}

export function createCustomToolId(nowMs = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `ctool-${Math.round(nowMs)}-${rand}`;
}

export function createStandingWatcherId(nowMs = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `cwatch-${Math.round(nowMs)}-${rand}`;
}

export function validateCustomToolName(raw: string): ToolNameValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Tool name must be a string.' };
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return { ok: false, error: 'Tool name must not be empty.' };
  }
  if (trimmed.startsWith('mcp__')) {
    return { ok: false, error: `Tool name "${trimmed}" uses reserved MCP namespace.` };
  }
  if (!/^[a-z0-9_-]+$/.test(trimmed)) {
    return {
      ok: false,
      error: `Tool name "${raw}" contains invalid characters; only [a-z0-9_] are allowed.`,
    };
  }
  const normalizedChars = trimmed.replace(/-/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (RESERVED_ORDIS_TOOL_NAMES.has(normalizedChars)) {
    return {
      ok: false,
      error: `Tool name "${normalizedChars}" is a reserved built-in Ordis capability.`,
    };
  }
  const withPrefix = normalizedChars.startsWith('custom_')
    ? normalizedChars
    : `custom_${normalizedChars}`;
  const suffix = withPrefix.slice('custom_'.length);
  if (RESERVED_ORDIS_TOOL_NAMES.has(suffix)) {
    return {
      ok: false,
      error: `Tool name "${withPrefix}" shadows reserved built-in capability "${suffix}".`,
    };
  }
  if (!CUSTOM_TOOL_NAME_RE.test(withPrefix)) {
    return {
      ok: false,
      error: `Normalized tool name "${withPrefix}" must match ^custom_[a-z0-9_]{3,48}$.`,
    };
  }
  return { ok: true, toolName: withPrefix };
}

export function normalizeCustomToolName(raw: string): string {
  const res = validateCustomToolName(raw);
  if (!res.ok) {
    throw new Error(res.error);
  }
  return res.toolName;
}

export function validateWatcherName(raw: string): WatcherNameValidationResult {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Watcher name must be a string.' };
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return { ok: false, error: 'Watcher name must not be empty.' };
  }
  if (!/^[a-z0-9_-]+$/.test(trimmed)) {
    return {
      ok: false,
      error: `Watcher name "${raw}" contains invalid characters; only [a-z0-9_] are allowed.`,
    };
  }
  const normalizedChars = trimmed.replace(/-/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (RESERVED_ORDIS_TOOL_NAMES.has(normalizedChars)) {
    return {
      ok: false,
      error: `Watcher name "${normalizedChars}" conflicts with a reserved Ordis capability.`,
    };
  }
  const withPrefix = normalizedChars.startsWith('watcher_')
    ? normalizedChars
    : `watcher_${normalizedChars}`;
  if (!WATCHER_NAME_RE.test(withPrefix)) {
    return {
      ok: false,
      error: `Normalized watcher name "${withPrefix}" must match ^watcher_[a-z0-9_]{3,48}$.`,
    };
  }
  return { ok: true, watcherName: withPrefix };
}

export function normalizeWatcherName(raw: string): string {
  const res = validateWatcherName(raw);
  if (!res.ok) {
    throw new Error(res.error);
  }
  return res.watcherName;
}

function findForbiddenSchemaDefaultKey(
  value: unknown,
  depth = 0,
): string | null {
  if (value === null || typeof value !== 'object') {
    return null;
  }
  if (depth > 8) {
    return '__max_depth_exceeded__';
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenSchemaDefaultKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return key;
    }
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (desc && 'value' in desc) {
      const hit = findForbiddenSchemaDefaultKey(desc.value, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

function validatePropertySchema(
  propSchema: unknown,
  path: string,
  depth: number,
  errors: string[],
): Record<string, unknown> | null {
  if (depth > 4) {
    errors.push(`${path}: nested schema depth exceeds maximum of 4.`);
    return null;
  }
  if (!isPlainRecord(propSchema)) {
    errors.push(`${path}: property schema must be an object.`);
    return null;
  }
  const rawType = propSchema.type;
  const hasEnum = Array.isArray(propSchema.enum);
  if (rawType !== undefined) {
    if (typeof rawType !== 'string' || !ALLOWED_JSON_SCHEMA_TYPES.has(rawType)) {
      errors.push(
        `${path}.type: must be one of string, number, integer, boolean, array, object.`,
      );
      return null;
    }
  } else if (!hasEnum) {
    errors.push(`${path}: must specify "type" or a non-empty "enum" array.`);
    return null;
  }

  const normalized: Record<string, unknown> = {};
  if (typeof rawType === 'string') {
    normalized.type = rawType;
  }
  if (typeof propSchema.description === 'string' && propSchema.description.trim()) {
    normalized.description = propSchema.description.trim().slice(0, 300);
  }

  if (hasEnum) {
    const enumArr = propSchema.enum as unknown[];
    if (enumArr.length === 0) {
      errors.push(`${path}.enum: must not be empty.`);
    } else {
      for (let i = 0; i < enumArr.length; i++) {
        const item = enumArr[i];
        const validPrimitive =
          typeof item === 'string' ||
          (typeof item === 'number' && Number.isFinite(item)) ||
          typeof item === 'boolean';
        if (!validPrimitive) {
          errors.push(`${path}.enum[${i}]: enum values must be finite numbers, strings, or booleans.`);
          continue;
        }
        if (rawType === 'string' && typeof item !== 'string') {
          errors.push(`${path}.enum[${i}]: expected string to match type "string".`);
        } else if (rawType === 'number' && typeof item !== 'number') {
          errors.push(`${path}.enum[${i}]: expected number to match type "number".`);
        } else if (rawType === 'integer' && (typeof item !== 'number' || !Number.isInteger(item))) {
          errors.push(`${path}.enum[${i}]: expected integer to match type "integer".`);
        } else if (rawType === 'boolean' && typeof item !== 'boolean') {
          errors.push(`${path}.enum[${i}]: expected boolean to match type "boolean".`);
        }
      }
      normalized.enum = [...enumArr];
    }
  }

  if (rawType === 'number' || rawType === 'integer') {
    if (propSchema.minimum !== undefined) {
      if (typeof propSchema.minimum !== 'number' || !Number.isFinite(propSchema.minimum)) {
        errors.push(`${path}.minimum: must be a finite number.`);
      } else {
        normalized.minimum = propSchema.minimum;
      }
    }
    if (propSchema.maximum !== undefined) {
      if (typeof propSchema.maximum !== 'number' || !Number.isFinite(propSchema.maximum)) {
        errors.push(`${path}.maximum: must be a finite number.`);
      } else {
        normalized.maximum = propSchema.maximum;
      }
    }
  }

  if (rawType === 'string') {
    if (propSchema.minLength !== undefined) {
      if (typeof propSchema.minLength !== 'number' || !Number.isInteger(propSchema.minLength) || propSchema.minLength < 0) {
        errors.push(`${path}.minLength: must be a non-negative integer.`);
      } else {
        normalized.minLength = propSchema.minLength;
      }
    }
    if (propSchema.maxLength !== undefined) {
      if (typeof propSchema.maxLength !== 'number' || !Number.isInteger(propSchema.maxLength) || propSchema.maxLength < 0) {
        errors.push(`${path}.maxLength: must be a non-negative integer.`);
      } else {
        normalized.maxLength = propSchema.maxLength;
      }
    }
  }

  if (rawType === 'array') {
    if (propSchema.minItems !== undefined) {
      if (typeof propSchema.minItems !== 'number' || !Number.isInteger(propSchema.minItems) || propSchema.minItems < 0) {
        errors.push(`${path}.minItems: must be a non-negative integer.`);
      } else {
        normalized.minItems = propSchema.minItems;
      }
    }
    if (propSchema.maxItems !== undefined) {
      if (typeof propSchema.maxItems !== 'number' || !Number.isInteger(propSchema.maxItems) || propSchema.maxItems < 0) {
        errors.push(`${path}.maxItems: must be a non-negative integer.`);
      } else {
        normalized.maxItems = propSchema.maxItems;
      }
    }
    if (propSchema.items !== undefined) {
      const itemNorm = validatePropertySchema(propSchema.items, `${path}.items`, depth + 1, errors);
      if (itemNorm) {
        normalized.items = itemNorm;
      }
    }
  } else if (propSchema.items !== undefined) {
    errors.push(`${path}.items: only allowed when type is "array".`);
  }

  if (rawType === 'object') {
    const nested = validateObjectSchemaNode(propSchema, path, depth + 1, errors);
    if (nested) {
      Object.assign(normalized, nested);
    }
  }

  if (propSchema.default !== undefined) {
    const defaultErrCountBefore = errors.length;
    const forbiddenKey = findForbiddenSchemaDefaultKey(propSchema.default);
    if (forbiddenKey) {
      errors.push(`${path}.default: forbidden prototype key "${forbiddenKey}".`);
    }
    validateValueAgainstPropertySchema(normalized, propSchema.default, `${path}.default`, errors);
    if (errors.length === defaultErrCountBefore) {
      normalized.default = propSchema.default;
    }
  }

  return normalized;
}

function validateObjectSchemaNode(
  schemaNode: Record<string, unknown>,
  path: string,
  depth: number,
  errors: string[],
): Record<string, unknown> | null {
  if (schemaNode.type !== 'object') {
    errors.push(`${path}.type: root/object schema must have type "object".`);
    return null;
  }
  const cleanPropertiesMap = Object.create(null) as Record<string, Record<string, unknown>>;
  if (schemaNode.properties !== undefined) {
    if (!isPlainRecord(schemaNode.properties)) {
      errors.push(`${path}.properties: must be a plain object.`);
      return null;
    }
    const entries = Object.entries(schemaNode.properties);
    if (entries.length > 64) {
      errors.push(`${path}.properties: exceeds maximum of 64 properties.`);
      return null;
    }
    for (const [key, propVal] of entries) {
      if (!key.trim()) {
        errors.push(`${path}.properties: property key must not be empty.`);
        continue;
      }
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        errors.push(`${path}.properties.${key}: forbidden prototype property key "${key}".`);
        continue;
      }
      const cleanProp = validatePropertySchema(
        propVal,
        `${path}.properties.${key}`,
        depth + 1,
        errors,
      );
      if (cleanProp) {
        Object.defineProperty(cleanPropertiesMap, key, {
          value: cleanProp,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    }
  }

  const normalizedRequired: string[] = [];
  if (schemaNode.required !== undefined) {
    if (!Array.isArray(schemaNode.required)) {
      errors.push(`${path}.required: must be an array of property names.`);
    } else {
      const seen = new Set<string>();
      for (let i = 0; i < schemaNode.required.length; i++) {
        const reqKey = schemaNode.required[i];
        if (typeof reqKey !== 'string' || !reqKey.trim()) {
          errors.push(`${path}.required[${i}]: must be a non-empty string.`);
          continue;
        }
        if (reqKey === '__proto__' || reqKey === 'constructor' || reqKey === 'prototype') {
          errors.push(`${path}.required[${i}]: forbidden prototype property key "${reqKey}".`);
          continue;
        }
        if (seen.has(reqKey)) continue;
        seen.add(reqKey);
        if (
          schemaNode.properties !== undefined &&
          !Object.prototype.hasOwnProperty.call(cleanPropertiesMap, reqKey)
        ) {
          errors.push(
            `${path}.required: key "${reqKey}" is not declared in ${path}.properties.`,
          );
        }
        normalizedRequired.push(reqKey);
      }
    }
  }

  const normalizedProperties: Record<string, Record<string, unknown>> = {};
  for (const key of Object.keys(cleanPropertiesMap)) {
    Object.defineProperty(normalizedProperties, key, {
      value: cleanPropertiesMap[key],
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }

  const out: Record<string, unknown> = {
    type: 'object',
    properties: normalizedProperties,
  };
  if (normalizedRequired.length > 0) {
    out.required = normalizedRequired;
  }
  if (schemaNode.additionalProperties !== undefined) {
    if (typeof schemaNode.additionalProperties !== 'boolean') {
      errors.push(`${path}.additionalProperties: must be a boolean when provided.`);
    } else {
      out.additionalProperties = schemaNode.additionalProperties;
    }
  }
  return out;
}

export function validateJsonSchemaSubset(schemaObj: unknown): JsonSchemaValidationResult {
  if (!isPlainRecord(schemaObj)) {
    return { ok: false, errors: ['schema: must be a plain JSON object with type "object".'] };
  }
  const errors: string[] = [];
  const normalized = validateObjectSchemaNode(schemaObj, 'schema', 0, errors);
  if (!normalized || errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, normalizedSchema: normalized };
}

export function parseAndValidateJsonSchemaJson(inputSchemaJson: string): JsonSchemaValidationResult {
  if (typeof inputSchemaJson !== 'string' || !inputSchemaJson.trim()) {
    return { ok: false, errors: ['inputSchemaJson must be a non-empty JSON string.'] };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(inputSchemaJson);
  } catch (err) {
    return {
      ok: false,
      errors: [`inputSchemaJson is not valid JSON: ${err instanceof Error ? err.message : String(err)}`],
    };
  }
  return validateJsonSchemaSubset(parsed);
}

function describeValueType(val: unknown): string {
  if (val === null) return 'null';
  if (Array.isArray(val)) return 'array';
  if (typeof val === 'number' && Number.isNaN(val)) return 'NaN';
  return typeof val;
}

function validateValueAgainstPropertySchema(
  propSchema: Record<string, unknown>,
  val: unknown,
  path: string,
  errors: string[],
): void {
  const expectedType = propSchema.type;
  if (expectedType === 'string') {
    if (typeof val !== 'string') {
      errors.push(`${path}: expected string, got ${describeValueType(val)}.`);
      return;
    }
    if (typeof propSchema.minLength === 'number' && val.length < propSchema.minLength) {
      errors.push(`${path}: length ${val.length} is less than minLength ${propSchema.minLength}.`);
    }
    if (typeof propSchema.maxLength === 'number' && val.length > propSchema.maxLength) {
      errors.push(`${path}: length ${val.length} exceeds maxLength ${propSchema.maxLength}.`);
    }
  } else if (expectedType === 'number') {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      errors.push(`${path}: expected finite number, got ${describeValueType(val)}.`);
      return;
    }
    if (typeof propSchema.minimum === 'number' && val < propSchema.minimum) {
      errors.push(`${path}: ${val} is less than minimum ${propSchema.minimum}.`);
    }
    if (typeof propSchema.maximum === 'number' && val > propSchema.maximum) {
      errors.push(`${path}: ${val} exceeds maximum ${propSchema.maximum}.`);
    }
  } else if (expectedType === 'integer') {
    if (typeof val !== 'number' || !Number.isInteger(val)) {
      errors.push(`${path}: expected integer, got ${describeValueType(val)}.`);
      return;
    }
    if (typeof propSchema.minimum === 'number' && val < propSchema.minimum) {
      errors.push(`${path}: ${val} is less than minimum ${propSchema.minimum}.`);
    }
    if (typeof propSchema.maximum === 'number' && val > propSchema.maximum) {
      errors.push(`${path}: ${val} exceeds maximum ${propSchema.maximum}.`);
    }
  } else if (expectedType === 'boolean') {
    if (typeof val !== 'boolean') {
      errors.push(`${path}: expected boolean, got ${describeValueType(val)}.`);
      return;
    }
  } else if (expectedType === 'array') {
    if (!Array.isArray(val)) {
      errors.push(`${path}: expected array, got ${describeValueType(val)}.`);
      return;
    }
    if (typeof propSchema.minItems === 'number' && val.length < propSchema.minItems) {
      errors.push(`${path}: array length ${val.length} is less than minItems ${propSchema.minItems}.`);
    }
    if (typeof propSchema.maxItems === 'number' && val.length > propSchema.maxItems) {
      errors.push(`${path}: array length ${val.length} exceeds maxItems ${propSchema.maxItems}.`);
    }
    if (isPlainRecord(propSchema.items)) {
      for (let i = 0; i < val.length; i++) {
        validateValueAgainstPropertySchema(propSchema.items, val[i], `${path}[${i}]`, errors);
      }
    }
  } else if (expectedType === 'object') {
    if (!isPlainRecord(val)) {
      errors.push(`${path}: expected object, got ${describeValueType(val)}.`);
      return;
    }
    validateRecordAgainstObjectSchema(propSchema, val, path, errors);
  }

  if (Array.isArray(propSchema.enum)) {
    const allowed = propSchema.enum;
    if (!allowed.includes(val)) {
      errors.push(
        `${path}: value ${JSON.stringify(val)} is not in allowed enum [${allowed.map(item => JSON.stringify(item)).join(', ')}].`,
      );
    }
  }
}

function validateRecordAgainstObjectSchema(
  schemaNode: Record<string, unknown>,
  record: Record<string, unknown>,
  path: string,
  errors: string[],
): void {
  const props = isPlainRecord(schemaNode.properties)
    ? (schemaNode.properties as Record<string, Record<string, unknown>>)
    : {};
  const required = Array.isArray(schemaNode.required)
    ? (schemaNode.required as string[])
    : [];

  for (const reqKey of required) {
    if (!Object.prototype.hasOwnProperty.call(record, reqKey) || record[reqKey] === undefined) {
      errors.push(`${path}.${reqKey}: missing required property.`);
    }
  }

  if (schemaNode.additionalProperties === false) {
    for (const key of Object.keys(record)) {
      if (!Object.prototype.hasOwnProperty.call(props, key)) {
        errors.push(`${path}.${key}: unexpected property not allowed by schema.`);
      }
    }
  }

  for (const [key, val] of Object.entries(record)) {
    if (val === undefined) continue;
    if (!Object.prototype.hasOwnProperty.call(props, key)) continue;
    const propSchema = props[key];
    if (!propSchema) continue;
    validateValueAgainstPropertySchema(propSchema, val, `${path}.${key}`, errors);
  }
}

export function validateArgsAgainstJsonSchema(
  schemaObj: unknown,
  args: unknown,
): JsonSchemaArgsValidationResult {
  const schemaCheck = validateJsonSchemaSubset(schemaObj);
  if (!schemaCheck.ok) {
    return { ok: false, errors: schemaCheck.errors };
  }
  if (!isPlainRecord(args)) {
    return {
      ok: false,
      errors: [`args: expected plain object, got ${describeValueType(args)}.`],
    };
  }
  const errors: string[] = [];
  validateRecordAgainstObjectSchema(schemaCheck.normalizedSchema, args, 'args', errors);
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value: args };
}

export function scanForbiddenSandboxConstructs(code: string): string[] {
  const { rawStrings, maskedStrings, hasUnicodeIdentEscape } = stripJsCommentsForSecurityScan(code);
  const violations: string[] = [];
  if (hasUnicodeIdentEscape) {
    violations.push('Forbidden unicode identifier escape');
  }
  for (const rule of FORBIDDEN_CODE_RULES) {
    const target = rule.scanRawStrings ? rawStrings : maskedStrings;
    if (rule.pattern.test(target) && !violations.includes(rule.label)) {
      violations.push(rule.label);
    }
  }
  return violations;
}

const BLOCKED_MEMBER_NAMES = new Set(['__proto__', 'prototype', 'constructor']);

type LexItem =
  | { kind: 'num'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'ident'; value: string }
  | { kind: 'op'; value: string }
  | { kind: 'punc'; value: string };

function lexPredicateExpr(expr: string): LexItem[] {
  const items: LexItem[] = [];
  let i = 0;
  const n = expr.length;
  const multiOps = ['===', '!==', '==', '!=', '<=', '>=', '&&', '||', '??', '=>', '?.'];

  while (i < n) {
    if (items.length > 512) {
      throw new Error('predicateExpr exceeds 512 lexical items.');
    }
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      let s = '';
      while (i < n && expr[i] !== q) {
        if (expr[i] === '\\' && i + 1 < n) {
          const esc = expr[i + 1];
          s += esc === 'n' ? '\n' : esc === 't' ? '\t' : esc;
          i += 2;
          continue;
        }
        s += expr[i];
        i += 1;
      }
      if (i >= n) {
        throw new Error('Unterminated string literal in predicateExpr.');
      }
      i += 1;
      items.push({ kind: 'str', value: s });
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < n && /[0-9]/.test(expr[i + 1]))) {
      const m = /^[0-9]+(?:\.[0-9]+)?/.exec(expr.slice(i));
      if (!m) {
        throw new Error(`Invalid number in predicateExpr near "${expr.slice(i, i + 12)}".`);
      }
      items.push({ kind: 'num', value: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(expr.slice(i));
      const word = m ? m[0] : ch;
      if (word === 'in' || word === 'typeof') {
        items.push({ kind: 'op', value: word });
      } else {
        items.push({ kind: 'ident', value: word });
      }
      i += word.length;
      continue;
    }
    const matchedMulti = multiOps.find(op => expr.startsWith(op, i));
    if (matchedMulti) {
      items.push({ kind: 'op', value: matchedMulti });
      i += matchedMulti.length;
      continue;
    }
    if ('+-*/%<>!?'.includes(ch)) {
      items.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }
    if ('()[].,:'.includes(ch)) {
      items.push({ kind: 'punc', value: ch });
      i += 1;
      continue;
    }
    throw new Error(`Unsupported character "${ch}" in predicateExpr.`);
  }

  return items;
}

const SAFE_PREDICATE_GLOBALS: Record<string, unknown> = {
  Array: { isArray: Array.isArray },
  Number: {
    isFinite: Number.isFinite,
    isInteger: Number.isInteger,
    isNaN: Number.isNaN,
  },
  Math: {
    abs: Math.abs,
    min: Math.min,
    max: Math.max,
    round: Math.round,
    floor: Math.floor,
    ceil: Math.ceil,
  },
  Object: {
    keys: (obj: unknown) => (isPlainRecord(obj) ? Object.keys(obj) : []),
    values: (obj: unknown) => (isPlainRecord(obj) ? Object.values(obj) : []),
    entries: (obj: unknown) => (isPlainRecord(obj) ? Object.entries(obj) : []),
  },
};

function invokeSafeMemberMethod(
  receiver: unknown,
  prop: string,
  callArgs: unknown[],
): unknown {
  if (receiver === SAFE_PREDICATE_GLOBALS.Array && prop === 'isArray') {
    return Array.isArray(callArgs[0]);
  }
  if (receiver === SAFE_PREDICATE_GLOBALS.Number) {
    if (prop === 'isFinite') return Number.isFinite(callArgs[0]);
    if (prop === 'isInteger') return Number.isInteger(callArgs[0]);
    if (prop === 'isNaN') return Number.isNaN(callArgs[0]);
  }
  if (receiver === SAFE_PREDICATE_GLOBALS.Math) {
    const fn = (SAFE_PREDICATE_GLOBALS.Math as Record<string, (...nums: number[]) => number>)[prop];
    if (typeof fn === 'function') {
      return fn(...callArgs.map(v => Number(v)));
    }
  }
  if (receiver === SAFE_PREDICATE_GLOBALS.Object) {
    const fn = (SAFE_PREDICATE_GLOBALS.Object as Record<string, (arg: unknown) => unknown>)[prop];
    if (typeof fn === 'function') {
      return fn(callArgs[0]);
    }
  }
  if (typeof receiver === 'string') {
    if (prop === 'includes') return receiver.includes(String(callArgs[0] ?? ''));
    if (prop === 'startsWith') return receiver.startsWith(String(callArgs[0] ?? ''));
    if (prop === 'endsWith') return receiver.endsWith(String(callArgs[0] ?? ''));
    if (prop === 'trim') return receiver.trim();
    if (prop === 'toLowerCase') return receiver.toLowerCase();
    if (prop === 'toUpperCase') return receiver.toUpperCase();
  }
  if (Array.isArray(receiver)) {
    if (prop === 'includes') return receiver.includes(callArgs[0]);
    if (prop === 'every' && typeof callArgs[0] === 'function') {
      const cb = callArgs[0] as (item: unknown, idx: number) => unknown;
      return receiver.every((item, idx) => Boolean(cb(item, idx)));
    }
    if (prop === 'some' && typeof callArgs[0] === 'function') {
      const cb = callArgs[0] as (item: unknown, idx: number) => unknown;
      return receiver.some((item, idx) => Boolean(cb(item, idx)));
    }
    if (prop === 'filter' && typeof callArgs[0] === 'function') {
      const cb = callArgs[0] as (item: unknown, idx: number) => unknown;
      return receiver.filter((item, idx) => Boolean(cb(item, idx)));
    }
    if (prop === 'map' && typeof callArgs[0] === 'function') {
      const cb = callArgs[0] as (item: unknown, idx: number) => unknown;
      return receiver.map((item, idx) => cb(item, idx));
    }
  }
  throw new Error(`Unsupported method call ".${prop}()" in predicateExpr.`);
}

export function evaluateSafePredicateExpr(
  predicateExpr: string,
  resultValue: unknown,
  argsValue: Record<string, unknown>,
): { ok: true; passed: boolean } | { ok: false; error: string } {
  const forbidden = scanForbiddenSandboxConstructs(predicateExpr);
  if (forbidden.length > 0) {
    return { ok: false, error: forbidden.join('; ') };
  }
  try {
    const lexItems = lexPredicateExpr(predicateExpr);
    if (lexItems.length === 0) {
      return { ok: false, error: 'predicateExpr must not be empty.' };
    }
    let pos = 0;

    const peek = (offset = 0): LexItem | undefined => lexItems[pos + offset];
    const consume = (): LexItem => {
      const item = lexItems[pos];
      if (!item) throw new Error('Unexpected end of predicateExpr.');
      pos += 1;
      return item;
    };
    const matchOp = (val: string): boolean => {
      const cur = peek();
      if (cur && cur.kind === 'op' && cur.value === val) {
        pos += 1;
        return true;
      }
      return false;
    };
    const matchPunc = (val: string): boolean => {
      const cur = peek();
      if (cur && cur.kind === 'punc' && cur.value === val) {
        pos += 1;
        return true;
      }
      return false;
    };
    const expectPunc = (val: string): void => {
      if (!matchPunc(val)) {
        throw new Error(`Expected "${val}" in predicateExpr.`);
      }
    };

    const parseArrowIfPresent = (
      scope: Record<string, unknown>,
      depth: number,
    ): ((...cbArgs: unknown[]) => unknown) | null => {
      const saved = pos;
      const cur = peek();
      const next = peek(1);
      if (cur?.kind === 'ident' && next?.kind === 'op' && next.value === '=>') {
        const paramName = cur.value;
        pos += 2;
        const bodyStart = pos;
        parseTernary(
          { ...scope, [paramName]: undefined },
          depth + 1,
          true,
        );
        const bodyEnd = pos;
        return (firstArg: unknown) => {
          const resumePos = pos;
          pos = bodyStart;
          try {
            const val = parseTernary({ ...scope, [paramName]: firstArg }, depth + 1, false);
            if (pos !== bodyEnd) {
              throw new Error('Arrow body parse mismatch.');
            }
            return val;
          } finally {
            pos = resumePos;
          }
        };
      }
      if (cur?.kind === 'punc' && cur.value === '(') {
        let scan = pos + 1;
        const paramNames: string[] = [];
        let validParams = true;
        while (scan < lexItems.length) {
          const it = lexItems[scan];
          if (it.kind === 'punc' && it.value === ')') {
            scan += 1;
            break;
          }
          if (it.kind === 'ident') {
            paramNames.push(it.value);
            scan += 1;
            const sep = lexItems[scan];
            if (sep?.kind === 'punc' && sep.value === ',') {
              scan += 1;
            } else if (!(sep?.kind === 'punc' && sep.value === ')')) {
              validParams = false;
              break;
            }
          } else {
            validParams = false;
            break;
          }
        }
        if (validParams && lexItems[scan]?.kind === 'op' && lexItems[scan].value === '=>') {
          pos = scan + 1;
          const bodyStart = pos;
          const dryBindings: Record<string, unknown> = { ...scope };
          for (const p of paramNames) dryBindings[p] = undefined;
          parseTernary(dryBindings, depth + 1, true);
          const bodyEnd = pos;
          return (...cbArgs: unknown[]) => {
            const resumePos = pos;
            pos = bodyStart;
            try {
              const callBindings: Record<string, unknown> = { ...scope };
              paramNames.forEach((p, idx) => {
                callBindings[p] = cbArgs[idx];
              });
              const val = parseTernary(callBindings, depth + 1, false);
              if (pos !== bodyEnd) {
                throw new Error('Arrow body parse mismatch.');
              }
              return val;
            } finally {
              pos = resumePos;
            }
          };
        }
      }
      pos = saved;
      return null;
    };

    const parsePrimary = (
      scope: Record<string, unknown>,
      depth: number,
      dryRun: boolean,
    ): unknown => {
      if (depth > 24) throw new Error('predicateExpr recursion limit exceeded.');
      const arrowFn = parseArrowIfPresent(scope, depth);
      if (arrowFn) return arrowFn;

      const item = consume();
      if (item.kind === 'num' || item.kind === 'str') {
        return item.value;
      }
      if (item.kind === 'ident') {
        if (item.value === 'true') return true;
        if (item.value === 'false') return false;
        if (item.value === 'null') return null;
        if (item.value === 'undefined') return undefined;
        if (Object.prototype.hasOwnProperty.call(scope, item.value)) {
          return scope[item.value];
        }
        if (Object.prototype.hasOwnProperty.call(SAFE_PREDICATE_GLOBALS, item.value)) {
          return SAFE_PREDICATE_GLOBALS[item.value];
        }
        throw new Error(`Unknown identifier "${item.value}" in predicateExpr.`);
      }
      if (item.kind === 'punc' && item.value === '(') {
        const inner = parseTernary(scope, depth + 1, dryRun);
        expectPunc(')');
        return inner;
      }
      if (item.kind === 'punc' && item.value === '[') {
        const arr: unknown[] = [];
        if (!matchPunc(']')) {
          do {
            arr.push(parseTernary(scope, depth + 1, dryRun));
          } while (matchPunc(','));
          expectPunc(']');
        }
        return arr;
      }
      throw new Error(`Unexpected item "${item.value}" in predicateExpr.`);
    };

    const readSafeProperty = (target: unknown, propKey: unknown): unknown => {
      const keyStr = String(propKey);
      if (BLOCKED_MEMBER_NAMES.has(keyStr)) {
        throw new Error(`Blocked prototype property "${keyStr}" in predicateExpr.`);
      }
      if (target === null || target === undefined) {
        throw new Error(`Cannot read property "${keyStr}" of ${String(target)}.`);
      }
      if (Array.isArray(target) || typeof target === 'string') {
        if (keyStr === 'length') return target.length;
        const idx = Number(keyStr);
        if (Number.isInteger(idx)) return target[idx];
      }
      if (typeof target === 'object') {
        if (Object.prototype.hasOwnProperty.call(target, keyStr)) {
          return (target as Record<string, unknown>)[keyStr];
        }
        return undefined;
      }
      return undefined;
    };

    const parseMemberAndCall = (
      scope: Record<string, unknown>,
      depth: number,
      dryRun: boolean,
    ): unknown => {
      let curVal = parsePrimary(scope, depth, dryRun);
      while (true) {
        const optionalDot = matchOp('?.');
        const normalDot = !optionalDot && matchPunc('.');
        if (optionalDot || normalDot) {
          const propTok = consume();
          if (propTok.kind !== 'ident') {
            throw new Error('Expected identifier after "." in predicateExpr.');
          }
          if (BLOCKED_MEMBER_NAMES.has(propTok.value)) {
            throw new Error(`Blocked property "${propTok.value}" in predicateExpr.`);
          }
          if (matchPunc('(')) {
            const callArgs: unknown[] = [];
            if (!matchPunc(')')) {
              do {
                callArgs.push(parseTernary(scope, depth + 1, dryRun));
              } while (matchPunc(','));
              expectPunc(')');
            }
            if (dryRun || (optionalDot && (curVal === null || curVal === undefined))) {
              curVal = undefined;
            } else {
              curVal = invokeSafeMemberMethod(curVal, propTok.value, callArgs);
            }
          } else if (dryRun || (optionalDot && (curVal === null || curVal === undefined))) {
            curVal = undefined;
          } else {
            curVal = readSafeProperty(curVal, propTok.value);
          }
          continue;
        }
        if (matchPunc('[')) {
          const indexVal = parseTernary(scope, depth + 1, dryRun);
          expectPunc(']');
          curVal = dryRun ? undefined : readSafeProperty(curVal, indexVal);
          continue;
        }
        break;
      }
      return curVal;
    };

    const parseUnary = (
      scope: Record<string, unknown>,
      depth: number,
      dryRun: boolean,
    ): unknown => {
      if (matchOp('!')) {
        const v = parseUnary(scope, depth + 1, dryRun);
        return dryRun ? false : !v;
      }
      if (matchOp('typeof')) {
        const v = parseUnary(scope, depth + 1, dryRun);
        return dryRun ? 'undefined' : typeof v;
      }
      if (matchOp('-')) {
        const v = parseUnary(scope, depth + 1, dryRun);
        return dryRun ? 0 : -Number(v);
      }
      if (matchOp('+')) {
        const v = parseUnary(scope, depth + 1, dryRun);
        return dryRun ? 0 : +Number(v);
      }
      return parseMemberAndCall(scope, depth, dryRun);
    };

    const parseMultiplicative = (
      scope: Record<string, unknown>,
      depth: number,
      dryRun: boolean,
    ): unknown => {
      let left = parseUnary(scope, depth, dryRun);
      while (true) {
        if (matchOp('*')) {
          const right = parseUnary(scope, depth, dryRun);
          left = dryRun ? 0 : Number(left) * Number(right);
        } else if (matchOp('/')) {
          const right = parseUnary(scope, depth, dryRun);
          left = dryRun ? 0 : Number(left) / Number(right);
        } else if (matchOp('%')) {
          const right = parseUnary(scope, depth, dryRun);
          left = dryRun ? 0 : Number(left) % Number(right);
        } else {
          break;
        }
      }
      return left;
    };

    const parseAdditive = (
      scope: Record<string, unknown>,
      depth: number,
      dryRun: boolean,
    ): unknown => {
      let left = parseMultiplicative(scope, depth, dryRun);
      while (true) {
        if (matchOp('+')) {
          const right = parseMultiplicative(scope, depth, dryRun);
          left =
            dryRun
              ? 0
              : typeof left === 'string' || typeof right === 'string'
                ? String(left) + String(right)
                : Number(left) + Number(right);
        } else if (matchOp('-')) {
          const right = parseMultiplicative(scope, depth, dryRun);
          left = dryRun ? 0 : Number(left) - Number(right);
        } else {
          break;
        }
      }
      return left;
    };

    const parseRelational = (
      scope: Record<string, unknown>,
      depth: number,
      dryRun: boolean,
    ): unknown => {
      let left = parseAdditive(scope, depth, dryRun);
      while (true) {
        if (matchOp('<')) {
          const right = parseAdditive(scope, depth, dryRun);
          left = dryRun ? false : (left as number) < (right as number);
        } else if (matchOp('<=')) {
          const right = parseAdditive(scope, depth, dryRun);
          left = dryRun ? false : (left as number) <= (right as number);
        } else if (matchOp('>')) {
          const right = parseAdditive(scope, depth, dryRun);
          left = dryRun ? false : (left as number) > (right as number);
        } else if (matchOp('>=')) {
          const right = parseAdditive(scope, depth, dryRun);
          left = dryRun ? false : (left as number) >= (right as number);
        } else if (matchOp('in')) {
          const right = parseAdditive(scope, depth, dryRun);
          if (dryRun) {
            left = false;
          } else {
            const key = String(left);
            if (BLOCKED_MEMBER_NAMES.has(key) || !right || typeof right !== 'object') {
              left = false;
            } else {
              left = Object.prototype.hasOwnProperty.call(right, key);
            }
          }
        } else {
          break;
        }
      }
      return left;
    };

    const parseEquality = (
      scope: Record<string, unknown>,
      depth: number,
      dryRun: boolean,
    ): unknown => {
      let left = parseRelational(scope, depth, dryRun);
      while (true) {
        if (matchOp('===')) {
          const right = parseRelational(scope, depth, dryRun);
          left = dryRun ? false : left === right;
        } else if (matchOp('==')) {
          const right = parseRelational(scope, depth, dryRun);
          // eslint-disable-next-line eqeqeq
          left = dryRun ? false : left == right;
        } else if (matchOp('!==')) {
          const right = parseRelational(scope, depth, dryRun);
          left = dryRun ? false : left !== right;
        } else if (matchOp('!=')) {
          const right = parseRelational(scope, depth, dryRun);
          // eslint-disable-next-line eqeqeq
          left = dryRun ? false : left != right;
        } else {
          break;
        }
      }
      return left;
    };

    const parseNullishAndLogical = (
      scope: Record<string, unknown>,
      depth: number,
      dryRun: boolean,
    ): unknown => {
      const parseAnd = (d: boolean): unknown => {
        let left = parseEquality(scope, depth, d);
        while (matchOp('&&')) {
          const skipRight = d || !left;
          const right = parseEquality(scope, depth, skipRight);
          left = d ? false : left && right;
        }
        return left;
      };
      let left = parseAnd(dryRun);
      while (true) {
        if (matchOp('||')) {
          const skipRight = dryRun || Boolean(left);
          const right = parseAnd(skipRight);
          left = dryRun ? false : left || right;
        } else if (matchOp('??')) {
          const skipRight = dryRun || (left !== null && left !== undefined);
          const right = parseAnd(skipRight);
          left = dryRun ? undefined : left ?? right;
        } else {
          break;
        }
      }
      return left;
    };

    const parseTernary = (
      scope: Record<string, unknown>,
      depth: number,
      dryRun: boolean,
    ): unknown => {
      const cond = parseNullishAndLogical(scope, depth, dryRun);
      if (matchOp('?')) {
        const truthy = Boolean(cond);
        const whenTrue = parseTernary(scope, depth + 1, dryRun || !truthy);
        expectPunc(':');
        const whenFalse = parseTernary(scope, depth + 1, dryRun || truthy);
        return dryRun ? undefined : truthy ? whenTrue : whenFalse;
      }
      return cond;
    };

    const out = parseTernary({ result: resultValue, args: argsValue }, 0, false);
    if (pos !== lexItems.length) {
      throw new Error(`Unexpected trailing syntax near "${lexItems[pos]?.value ?? ''}".`);
    }
    return { ok: true, passed: Boolean(out) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function formatSandboxError(error?: SandboxErrorDetail): string {
  if (!error) return 'Sandbox execution failed without error details.';
  const loc =
    typeof error.line === 'number'
      ? typeof error.column === 'number'
        ? ` at line ${error.line}:${error.column}`
        : ` at line ${error.line}`
      : '';
  return `${error.name || 'Error'}${loc}: ${error.message || 'Unknown error'}`;
}

function serializeOutputPreview(value: unknown): {
  serializable: boolean;
  preview?: string;
  error?: string;
} {
  try {
    const raw = JSON.stringify(value);
    if (raw === undefined) {
      return {
        serializable: false,
        error: 'Return value serialized to undefined; return a JSON-serializable object, array, number, string, boolean, or null.',
      };
    }
    return {
      serializable: true,
      preview: raw.length > 260 ? `${raw.slice(0, 257)}...` : raw,
    };
  } catch (err) {
    return {
      serializable: false,
      error: `Return value is not JSON-serializable: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function checkCaseAssertions(
  value: unknown,
  args: Record<string, unknown>,
  assertions: ToolVerificationAssertion,
): string | null {
  if (assertions.nonNull === true && (value === null || value === undefined)) {
    return 'Assertion failed: expected non-null return value, got null/undefined.';
  }
  if (assertions.expectType !== undefined) {
    const expected = assertions.expectType;
    let matches = false;
    if (expected === 'array') {
      matches = Array.isArray(value);
    } else if (expected === 'object') {
      matches = isPlainRecord(value);
    } else if (expected === 'number') {
      matches = typeof value === 'number' && Number.isFinite(value);
    } else if (expected === 'string') {
      matches = typeof value === 'string';
    } else if (expected === 'boolean') {
      matches = typeof value === 'boolean';
    }
    if (!matches) {
      return `Assertion failed: expected return type "${expected}", got "${describeValueType(value)}".`;
    }
  }
  if (assertions.requiredKeys && assertions.requiredKeys.length > 0) {
    if (!isPlainRecord(value)) {
      return `Assertion failed: requiredKeys [${assertions.requiredKeys.join(', ')}] requires a plain object return value, got "${describeValueType(value)}".`;
    }
    const missing = assertions.requiredKeys.filter(
      k => !Object.prototype.hasOwnProperty.call(value, k) || value[k] === undefined,
    );
    if (missing.length > 0) {
      return `Assertion failed: missing requiredKeys [${missing.join(', ')}] on returned object.`;
    }
  }
  if (typeof assertions.minLength === 'number') {
    if (!Array.isArray(value) && typeof value !== 'string') {
      return `Assertion failed: minLength (${assertions.minLength}) requires array or string return value, got "${describeValueType(value)}".`;
    }
    if (value.length < assertions.minLength) {
      return `Assertion failed: expected length >= ${assertions.minLength}, got ${value.length}.`;
    }
  }
  if (typeof assertions.predicateExpr === 'string' && assertions.predicateExpr.trim()) {
    const pred = evaluateSafePredicateExpr(assertions.predicateExpr.trim(), value, args);
    if (!pred.ok) {
      return `Assertion predicateExpr error ("${assertions.predicateExpr}"): ${pred.error}`;
    }
    if (!pred.passed) {
      return `Assertion failed: predicateExpr (${assertions.predicateExpr}) evaluated to false.`;
    }
  }
  return null;
}

function buildTaintRepairGuidance(kindLabelEn: string, kindLabelZh: string): string {
  return [
    `[Stage 2: Taint Guard Blocked] Cannot silently persist ${kindLabelEn} during a turn that ingested untrusted external data (web_search, resolve_wiki, or external MCP) without explicit Operator confirmation.`,
    `Action required: Summarize what this ${kindLabelEn} does, ask the Operator for explicit confirmation, and re-invoke only after explicitUserApproval is true.`,
    `【阶段 2：外部数据污染防护拦截】当前回合读取了不可信外部数据，未获指挥官明确确认前禁止静默持久化${kindLabelZh}。请先向指挥官展示逻辑摘要并征求明确同意后再提交。`,
  ].join('\n');
}

function buildFailureRepairGuidance(params: {
  targetLabel: string;
  staticViolations: readonly string[];
  caseOutcomes: readonly ToolVerificationCaseOutcome[];
}): string {
  const lines: string[] = [
    `Self-Verification FAILED for ${params.targetLabel}. Fix every issue below before calling tool_forge / standing_watchers again:`,
  ];
  if (params.staticViolations.length > 0) {
    lines.push('[Stage 1: Static & Contract Violations]');
    for (const violation of params.staticViolations) {
      lines.push(`- ${violation}`);
    }
  }
  const failedLive = params.caseOutcomes.filter(
    c => !c.passed && c.environment === 'live_context',
  );
  if (failedLive.length > 0) {
    lines.push('[Stage 3: Live Context Execution & Assertion Failures]');
    for (const outcome of failedLive) {
      const lineHint = typeof outcome.errorLine === 'number' ? ` (line ${outcome.errorLine})` : '';
      lines.push(
        `- Case "${outcome.caseName}" [live_context]${lineHint}: ${outcome.failureReason ?? 'Failed'}`,
      );
    }
  }
  const failedEmpty = params.caseOutcomes.filter(
    c => !c.passed && c.environment === 'empty_account_resilience',
  );
  if (failedEmpty.length > 0) {
    lines.push('[Stage 4: Empty-Account Null-Safety Resilience Failures]');
    for (const outcome of failedEmpty) {
      const lineHint = typeof outcome.errorLine === 'number' ? ` (line ${outcome.errorLine})` : '';
      lines.push(
        `- Case "${outcome.caseName}" [empty_account_resilience]${lineHint}: ${outcome.failureReason ?? 'Crashed on empty account'}`,
      );
    }
    lines.push(
      'Null-safety fix hint: Guard all nullable account datasets (e.g. `collection?.items ?? []`, `ledger?.trades ?? []`, `todos ?? []`) and return a JSON-serializable empty/zero summary when no account snapshot is loaded.',
    );
  }
  return lines.join('\n');
}

async function safeInvokeSandbox(
  executor: SandboxExecutorFn,
  params: Parameters<SandboxExecutorFn>[0],
): Promise<{ result: SandboxExecutionResult; durationMs: number }> {
  const startedAt = Date.now();
  try {
    const result = await executor(params);
    const durationMs =
      typeof result.trace?.totalDurationMs === 'number' && result.trace.totalDurationMs > 0
        ? result.trace.totalDurationMs
        : Math.max(0, Date.now() - startedAt);
    return { result, durationMs };
  } catch (err) {
    const durationMs = Math.max(0, Date.now() - startedAt);
    const errorObj: SandboxErrorDetail = {
      name: err instanceof Error ? err.name || 'SandboxError' : 'SandboxError',
      message: err instanceof Error ? err.message : String(err),
      ...(err instanceof Error && typeof err.stack === 'string' ? { stack: err.stack } : {}),
    };
    return {
      result: {
        ok: false,
        error: errorObj,
        trace: createEmptySandboxTrace(params.code),
      },
      durationMs,
    };
  }
}

export async function verifyCandidateTool(
  candidate: CandidateToolInput,
  executor: SandboxExecutorFn,
): Promise<ToolVerificationReport> {
  const verifiedAtMs = candidate.nowMs ?? Date.now();
  const sdkVersion = candidate.sdkVersion ?? ORDIS_AGENT_NATIVE_SDK_VERSION;
  const staticViolations: string[] = [];

  const nameCheck = validateCustomToolName(candidate.toolName);
  if (!nameCheck.ok) {
    staticViolations.push(`Invalid toolName: ${nameCheck.error}`);
  }
  if (typeof candidate.titleZh !== 'string' || !candidate.titleZh.trim()) {
    staticViolations.push('titleZh must be a non-empty string.');
  }
  if (typeof candidate.titleEn !== 'string' || !candidate.titleEn.trim()) {
    staticViolations.push('titleEn must be a non-empty string.');
  }
  if (typeof candidate.description !== 'string' || !candidate.description.trim()) {
    staticViolations.push('description must be a non-empty string.');
  }
  if (typeof candidate.sandboxCode !== 'string' || !candidate.sandboxCode.trim()) {
    staticViolations.push('sandboxCode must be a non-empty string.');
  } else if (candidate.sandboxCode.length > MAX_SANDBOX_CODE_LENGTH) {
    staticViolations.push(`sandboxCode exceeds maximum length (${MAX_SANDBOX_CODE_LENGTH} chars).`);
  } else {
    staticViolations.push(...scanForbiddenSandboxConstructs(candidate.sandboxCode));
  }

  let normalizedSchema: Record<string, unknown> | null = null;
  if (typeof candidate.inputSchema === 'string') {
    const parsedSchema = parseAndValidateJsonSchemaJson(candidate.inputSchema);
    if (!parsedSchema.ok) {
      staticViolations.push(...parsedSchema.errors);
    } else {
      normalizedSchema = parsedSchema.normalizedSchema;
    }
  } else {
    const validatedSchema = validateJsonSchemaSubset(candidate.inputSchema);
    if (!validatedSchema.ok) {
      staticViolations.push(...validatedSchema.errors);
    } else {
      normalizedSchema = validatedSchema.normalizedSchema;
    }
  }

  if (!Array.isArray(candidate.verificationCases) || candidate.verificationCases.length === 0) {
    staticViolations.push(
      'At least 1 ToolVerificationCase is mandatory; unverified tools without test cases are rejected.',
    );
  } else {
    candidate.verificationCases.forEach((tc, idx) => {
      if (!tc || typeof tc !== 'object') {
        staticViolations.push(`verificationCases[${idx}]: must be an object.`);
        return;
      }
      if (typeof tc.name !== 'string' || !tc.name.trim()) {
        staticViolations.push(`verificationCases[${idx}].name: must be a non-empty string.`);
      }
      if (!isPlainRecord(tc.args)) {
        staticViolations.push(`verificationCases[${idx}].args: must be a plain object.`);
      } else if (normalizedSchema) {
        const argCheck = validateArgsAgainstJsonSchema(normalizedSchema, tc.args);
        if (!argCheck.ok) {
          staticViolations.push(
            `verificationCases[${idx}] ("${tc.name}") args do not match inputSchema: ${argCheck.errors.join('; ')}`,
          );
        }
      }
      if (!isPlainRecord(tc.assertions)) {
        staticViolations.push(`verificationCases[${idx}].assertions: must be an object.`);
      } else if (typeof tc.assertions.predicateExpr === 'string' && tc.assertions.predicateExpr.trim()) {
        const predViolations = scanForbiddenSandboxConstructs(tc.assertions.predicateExpr);
        for (const v of predViolations) {
          staticViolations.push(`verificationCases[${idx}].assertions.predicateExpr: ${v}`);
        }
      }
    });
  }

  const staticCheckPassed = staticViolations.length === 0;

  if (candidate.taintedByExternalData === true && candidate.explicitUserApproval !== true) {
    return {
      passed: false,
      verifiedAtMs,
      sdkVersion,
      staticCheckPassed,
      staticViolations,
      taintBlocked: true,
      caseOutcomes: [],
      repairGuidance: buildTaintRepairGuidance(
        `custom tool "${nameCheck.ok ? nameCheck.toolName : candidate.toolName}"`,
        `自定义工具「${candidate.titleZh || candidate.toolName}」`,
      ),
    };
  }

  if (!staticCheckPassed) {
    return {
      passed: false,
      verifiedAtMs,
      sdkVersion,
      staticCheckPassed: false,
      staticViolations,
      taintBlocked: false,
      caseOutcomes: [],
      repairGuidance: buildFailureRepairGuidance({
        targetLabel: `tool "${nameCheck.ok ? nameCheck.toolName : candidate.toolName}"`,
        staticViolations,
        caseOutcomes: [],
      }),
    };
  }

  const caseOutcomes: ToolVerificationCaseOutcome[] = [];

  for (const tc of candidate.verificationCases) {
    const liveRun = await safeInvokeSandbox(executor, {
      code: candidate.sandboxCode,
      args: tc.args,
      environment: 'live_context',
    });

    if (!liveRun.result.ok) {
      caseOutcomes.push({
        caseName: tc.name,
        environment: 'live_context',
        passed: false,
        durationMs: liveRun.durationMs,
        failureReason: formatSandboxError(liveRun.result.error),
        errorLine: liveRun.result.error?.line,
      });
    } else {
      const serialized = serializeOutputPreview(liveRun.result.value);
      if (!serialized.serializable) {
        caseOutcomes.push({
          caseName: tc.name,
          environment: 'live_context',
          passed: false,
          durationMs: liveRun.durationMs,
          failureReason: serialized.error,
        });
      } else {
        const assertionError = checkCaseAssertions(liveRun.result.value, tc.args, tc.assertions);
        caseOutcomes.push({
          caseName: tc.name,
          environment: 'live_context',
          passed: assertionError === null,
          durationMs: liveRun.durationMs,
          outputPreview: serialized.preview,
          ...(assertionError ? { failureReason: assertionError } : {}),
        });
      }
    }

    if (tc.checkEmptyAccountResilience !== false) {
      const emptyRun = await safeInvokeSandbox(executor, {
        code: candidate.sandboxCode,
        args: tc.args,
        environment: 'empty_account_resilience',
      });
      if (!emptyRun.result.ok) {
        caseOutcomes.push({
          caseName: tc.name,
          environment: 'empty_account_resilience',
          passed: false,
          durationMs: emptyRun.durationMs,
          failureReason: formatSandboxError(emptyRun.result.error),
          errorLine: emptyRun.result.error?.line,
        });
      } else {
        const serializedEmpty = serializeOutputPreview(emptyRun.result.value);
        caseOutcomes.push({
          caseName: tc.name,
          environment: 'empty_account_resilience',
          passed: serializedEmpty.serializable,
          durationMs: emptyRun.durationMs,
          outputPreview: serializedEmpty.preview,
          ...(!serializedEmpty.serializable ? { failureReason: serializedEmpty.error } : {}),
        });
      }
    }
  }

  const allCasesPassed = caseOutcomes.length > 0 && caseOutcomes.every(c => c.passed);
  return {
    passed: allCasesPassed,
    verifiedAtMs,
    sdkVersion,
    staticCheckPassed: true,
    staticViolations: [],
    taintBlocked: false,
    caseOutcomes,
    ...(!allCasesPassed
      ? {
          repairGuidance: buildFailureRepairGuidance({
            targetLabel: `tool "${nameCheck.ok ? nameCheck.toolName : candidate.toolName}"`,
            staticViolations: [],
            caseOutcomes,
          }),
        }
      : {}),
  };
}

export function validateStandingWatcherTriggerEvents(
  rawEvents: unknown,
): { ok: true; events: StandingWatcherEventKind[] } | { ok: false; error: string } {
  let arr: unknown = rawEvents;
  if (typeof rawEvents === 'string') {
    try {
      arr = JSON.parse(rawEvents);
    } catch {
      return { ok: false, error: 'triggerEventsJson is not valid JSON.' };
    }
  }
  if (!Array.isArray(arr) || arr.length === 0) {
    return {
      ok: false,
      error: `triggerEvents must be a non-empty array of [${STANDING_WATCHER_EVENT_KINDS.join(', ')}].`,
    };
  }
  const seen = new Set<StandingWatcherEventKind>();
  const events: StandingWatcherEventKind[] = [];
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i];
    if (typeof item !== 'string' || !STANDING_EVENT_SET.has(item)) {
      return {
        ok: false,
        error: `triggerEvents[${i}] ("${String(item)}") is invalid; allowed: [${STANDING_WATCHER_EVENT_KINDS.join(', ')}].`,
      };
    }
    const kind = item as StandingWatcherEventKind;
    if (!seen.has(kind)) {
      seen.add(kind);
      events.push(kind);
    }
  }
  return { ok: true, events };
}

export function validateStandingWatcherEvaluationShape(
  value: unknown,
): { ok: true; evaluation: StandingWatcherEvaluationValue } | { ok: false; error: string } {
  if (!isPlainRecord(value)) {
    return {
      ok: false,
      error: `Watcher conditionCode must return a plain object { matched: boolean, titleZh?, titleEn?, summaryZh?, summaryEn? }, got ${describeValueType(value)}.`,
    };
  }
  if (typeof value.matched !== 'boolean') {
    return {
      ok: false,
      error: `Watcher return object requires boolean "matched", got ${describeValueType(value.matched)}.`,
    };
  }
  const optionalStringKeys = [
    'titleZh',
    'titleEn',
    'summaryZh',
    'summaryEn',
    'suggestedFollowUpPrompt',
  ] as const;
  for (const key of optionalStringKeys) {
    if (value[key] !== undefined && typeof value[key] !== 'string') {
      return {
        ok: false,
        error: `Watcher return field "${key}" must be a string when defined, got ${describeValueType(value[key])}.`,
      };
    }
  }
  if (value.notifyDesktop !== undefined && typeof value.notifyDesktop !== 'boolean') {
    return {
      ok: false,
      error: `Watcher return field "notifyDesktop" must be a boolean when defined, got ${describeValueType(value.notifyDesktop)}.`,
    };
  }
  const ser = serializeOutputPreview(value);
  if (!ser.serializable) {
    return { ok: false, error: ser.error ?? 'Watcher return value is not JSON-serializable.' };
  }
  return {
    ok: true,
    evaluation: {
      matched: value.matched,
      ...(typeof value.titleZh === 'string' ? { titleZh: value.titleZh } : {}),
      ...(typeof value.titleEn === 'string' ? { titleEn: value.titleEn } : {}),
      ...(typeof value.summaryZh === 'string' ? { summaryZh: value.summaryZh } : {}),
      ...(typeof value.summaryEn === 'string' ? { summaryEn: value.summaryEn } : {}),
      ...(typeof value.suggestedFollowUpPrompt === 'string'
        ? { suggestedFollowUpPrompt: value.suggestedFollowUpPrompt }
        : {}),
      ...(typeof value.notifyDesktop === 'boolean' ? { notifyDesktop: value.notifyDesktop } : {}),
      ...(value.data !== undefined ? { data: value.data } : {}),
    },
  };
}

export async function verifyCandidateWatcher(
  candidate: CandidateWatcherInput,
  executor: SandboxExecutorFn,
): Promise<ToolVerificationReport> {
  const verifiedAtMs = candidate.nowMs ?? Date.now();
  const sdkVersion = candidate.sdkVersion ?? ORDIS_AGENT_NATIVE_SDK_VERSION;
  const staticViolations: string[] = [];

  const nameCheck = validateWatcherName(candidate.watcherName);
  if (!nameCheck.ok) {
    staticViolations.push(`Invalid watcherName: ${nameCheck.error}`);
  }
  if (typeof candidate.titleZh !== 'string' || !candidate.titleZh.trim()) {
    staticViolations.push('titleZh must be a non-empty string.');
  }
  if (typeof candidate.titleEn !== 'string' || !candidate.titleEn.trim()) {
    staticViolations.push('titleEn must be a non-empty string.');
  }
  if (typeof candidate.description !== 'string' || !candidate.description.trim()) {
    staticViolations.push('description must be a non-empty string.');
  }
  const triggerCheck = validateStandingWatcherTriggerEvents(candidate.triggerEvents);
  if (!triggerCheck.ok) {
    staticViolations.push(triggerCheck.error);
  }
  if (
    typeof candidate.cooldownMs !== 'number' ||
    !Number.isFinite(candidate.cooldownMs) ||
    candidate.cooldownMs < MIN_STANDING_WATCHER_COOLDOWN_MS
  ) {
    staticViolations.push(
      `cooldownMs must be >= ${MIN_STANDING_WATCHER_COOLDOWN_MS} (60s), got ${String(candidate.cooldownMs)}.`,
    );
  }
  if (typeof candidate.conditionCode !== 'string' || !candidate.conditionCode.trim()) {
    staticViolations.push('conditionCode must be a non-empty string.');
  } else if (candidate.conditionCode.length > MAX_SANDBOX_CODE_LENGTH) {
    staticViolations.push(`conditionCode exceeds maximum length (${MAX_SANDBOX_CODE_LENGTH} chars).`);
  } else {
    staticViolations.push(...scanForbiddenSandboxConstructs(candidate.conditionCode));
  }

  const casesToRun: ToolVerificationCase[] =
    Array.isArray(candidate.verificationCases) && candidate.verificationCases.length > 0
      ? [...candidate.verificationCases]
      : [
          {
            name: 'default_watcher_eval',
            args: {},
            assertions: { expectType: 'object', requiredKeys: ['matched'], nonNull: true },
            checkEmptyAccountResilience: true,
          },
        ];

  casesToRun.forEach((tc, idx) => {
    if (!tc || typeof tc !== 'object' || typeof tc.name !== 'string' || !tc.name.trim()) {
      staticViolations.push(`verificationCases[${idx}]: requires a non-empty name.`);
    }
    if (!isPlainRecord(tc?.args)) {
      staticViolations.push(`verificationCases[${idx}].args: must be a plain object.`);
    }
    if (tc?.assertions?.predicateExpr) {
      for (const v of scanForbiddenSandboxConstructs(tc.assertions.predicateExpr)) {
        staticViolations.push(`verificationCases[${idx}].assertions.predicateExpr: ${v}`);
      }
    }
  });

  const staticCheckPassed = staticViolations.length === 0;

  if (candidate.taintedByExternalData === true && candidate.explicitUserApproval !== true) {
    return {
      passed: false,
      verifiedAtMs,
      sdkVersion,
      staticCheckPassed,
      staticViolations,
      taintBlocked: true,
      caseOutcomes: [],
      repairGuidance: buildTaintRepairGuidance(
        `standing watcher "${nameCheck.ok ? nameCheck.watcherName : candidate.watcherName}"`,
        `常驻观察器「${candidate.titleZh || candidate.watcherName}」`,
      ),
    };
  }

  if (!staticCheckPassed) {
    return {
      passed: false,
      verifiedAtMs,
      sdkVersion,
      staticCheckPassed: false,
      staticViolations,
      taintBlocked: false,
      caseOutcomes: [],
      repairGuidance: buildFailureRepairGuidance({
        targetLabel: `watcher "${nameCheck.ok ? nameCheck.watcherName : candidate.watcherName}"`,
        staticViolations,
        caseOutcomes: [],
      }),
    };
  }

  const primaryEvent = triggerCheck.ok ? triggerCheck.events[0] : 'world_tick';
  const caseOutcomes: ToolVerificationCaseOutcome[] = [];

  for (const tc of casesToRun) {
    const liveRun = await safeInvokeSandbox(executor, {
      code: candidate.conditionCode,
      args: { eventKind: primaryEvent, ...tc.args },
      environment: 'live_context',
      eventKind: primaryEvent,
    });
    if (!liveRun.result.ok) {
      caseOutcomes.push({
        caseName: tc.name,
        environment: 'live_context',
        passed: false,
        durationMs: liveRun.durationMs,
        failureReason: formatSandboxError(liveRun.result.error),
        errorLine: liveRun.result.error?.line,
      });
    } else {
      const shapeCheck = validateStandingWatcherEvaluationShape(liveRun.result.value);
      const assertionErr = shapeCheck.ok
        ? checkCaseAssertions(liveRun.result.value, tc.args, tc.assertions ?? {})
        : shapeCheck.error;
      const preview = serializeOutputPreview(liveRun.result.value).preview;
      caseOutcomes.push({
        caseName: tc.name,
        environment: 'live_context',
        passed: assertionErr === null,
        durationMs: liveRun.durationMs,
        outputPreview: preview,
        ...(assertionErr ? { failureReason: assertionErr } : {}),
      });
    }

    if (tc.checkEmptyAccountResilience !== false) {
      const emptyRun = await safeInvokeSandbox(executor, {
        code: candidate.conditionCode,
        args: { eventKind: primaryEvent, ...tc.args },
        environment: 'empty_account_resilience',
        eventKind: primaryEvent,
      });
      if (!emptyRun.result.ok) {
        caseOutcomes.push({
          caseName: tc.name,
          environment: 'empty_account_resilience',
          passed: false,
          durationMs: emptyRun.durationMs,
          failureReason: formatSandboxError(emptyRun.result.error),
          errorLine: emptyRun.result.error?.line,
        });
      } else {
        const emptyShape = validateStandingWatcherEvaluationShape(emptyRun.result.value);
        const preview = serializeOutputPreview(emptyRun.result.value).preview;
        caseOutcomes.push({
          caseName: tc.name,
          environment: 'empty_account_resilience',
          passed: emptyShape.ok,
          durationMs: emptyRun.durationMs,
          outputPreview: preview,
          ...(!emptyShape.ok ? { failureReason: emptyShape.error } : {}),
        });
      }
    }
  }

  const passed = caseOutcomes.length > 0 && caseOutcomes.every(c => c.passed);
  return {
    passed,
    verifiedAtMs,
    sdkVersion,
    staticCheckPassed: true,
    staticViolations: [],
    taintBlocked: false,
    caseOutcomes,
    ...(!passed
      ? {
          repairGuidance: buildFailureRepairGuidance({
            targetLabel: `watcher "${nameCheck.ok ? nameCheck.watcherName : candidate.watcherName}"`,
            staticViolations: [],
            caseOutcomes,
          }),
        }
      : {}),
  };
}

export function buildZodValidatorFromJsonSchema(
  normalizedSchema: Record<string, unknown>,
): z.ZodTypeAny {
  const rawProps = isPlainRecord(normalizedSchema.properties)
    ? (normalizedSchema.properties as Record<string, Record<string, unknown>>)
    : null;

  let baseZod: z.ZodTypeAny;
  if (!rawProps || Object.keys(rawProps).length === 0) {
    baseZod = z.record(z.string(), z.unknown());
  } else {
    const requiredSet = new Set(
      Array.isArray(normalizedSchema.required)
        ? normalizedSchema.required.filter((k): k is string => typeof k === 'string')
        : [],
    );
    const shape: Record<string, z.ZodTypeAny> = {};
    for (const [key, fieldObj] of Object.entries(rawProps)) {
      let fieldSchema: z.ZodTypeAny;
      if (
        Array.isArray(fieldObj.enum) &&
        fieldObj.enum.length > 0 &&
        fieldObj.enum.every((item): item is string => typeof item === 'string')
      ) {
        fieldSchema = z.enum(fieldObj.enum as [string, ...string[]]);
      } else {
        switch (fieldObj.type) {
          case 'string':
            fieldSchema = z.string();
            break;
          case 'integer':
            fieldSchema = z.number().int();
            break;
          case 'number':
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
      }
      if (typeof fieldObj.description === 'string' && fieldObj.description.trim()) {
        fieldSchema = fieldSchema.describe(fieldObj.description.trim());
      }
      if (!requiredSet.has(key)) {
        fieldSchema = fieldSchema.optional();
      }
      shape[key] = fieldSchema;
    }
    baseZod =
      normalizedSchema.additionalProperties === false
        ? z.strictObject(shape)
        : z.looseObject(shape);
  }

  return baseZod.superRefine((val, ctx) => {
    const check = validateArgsAgainstJsonSchema(normalizedSchema, val);
    if (!check.ok) {
      for (const message of check.errors) {
        ctx.addIssue({ code: 'custom', message });
      }
    }
  });
}

export function classifyCustomToolSafetyTier(record: {
  sandboxCode: string;
  lastVerifyReportJson?: string;
}): CapabilitySafetyTier {
  const scanned = stripJsCommentsForSecurityScan(record.sandboxCode);
  if (
    STAGED_ACTION_HINT_RE.test(scanned.maskedStrings) ||
    STAGED_ACTION_RAW_HINT_RE.test(scanned.rawStrings)
  ) {
    return 'safe_write';
  }
  return 'read';
}

function stripAsciiControlAndCjkForEn(text: string, fallback: string): string {
  const cleaned = text
    .replace(/[\u3400-\u9FFF\u3000-\u303F\uFF00-\uFFEF]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

export function compileCustomToolsToDescriptors(
  records: readonly CustomOrdisToolRecord[],
  options: {
    sandboxExecutor: SandboxExecutorFn;
  },
): OrdisCapabilityDescriptor<Record<string, unknown>, CapabilityExecutionResult>[] {
  const sorted = [...records].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  const seenToolNames = new Set<string>();
  const descriptors: OrdisCapabilityDescriptor<
    Record<string, unknown>,
    CapabilityExecutionResult
  >[] = [];

  for (const record of sorted) {
    if (!record.enabled || record.lastVerifyStatus !== 'verified') {
      continue;
    }
    const nameCheck = validateCustomToolName(record.toolName);
    if (!nameCheck.ok || seenToolNames.has(nameCheck.toolName)) {
      continue;
    }
    const schemaCheck = parseAndValidateJsonSchemaJson(record.inputSchemaJson);
    if (!schemaCheck.ok) {
      continue;
    }
    seenToolNames.add(nameCheck.toolName);

    const mountedToolName = nameCheck.toolName;
    const safetyTier = classifyCustomToolSafetyTier(record);
    const inputSchema = buildZodValidatorFromJsonSchema(schemaCheck.normalizedSchema);
    const safeTitleEn = stripAsciiControlAndCjkForEn(record.titleEn, mountedToolName);
    const safeTitleZh = record.titleZh.trim() || mountedToolName;
    const cleanDesc = record.description.trim() || safeTitleEn;

    descriptors.push({
      id: `custom_tool.${mountedToolName}`,
      toolName: mountedToolName,
      domain: 'app',
      safetyTier,
      alwaysOn: true,
      mutating: safetyTier !== 'read',
      description: `[Custom Tool v${record.version}] ${cleanDesc}`,
      promptSummaryEn: `Custom verified tool "${safeTitleEn}": ${stripAsciiControlAndCjkForEn(cleanDesc, safeTitleEn)}`,
      promptSummaryZh: `自定义已验证工具「${safeTitleZh}」：${cleanDesc}`,
      inputSchema,
      formatCallSummary: (_args: Record<string, unknown>, en: boolean) =>
        en ? `Run custom tool: ${safeTitleEn}` : `运行自定义工具：${safeTitleZh}`,
      execute: async (
        ctx: CapabilityExecutionContext,
        rawArgs: Record<string, unknown>,
      ): Promise<CapabilityExecutionResult> => {
        const normalizedArgs = isPlainRecord(rawArgs) ? rawArgs : {};
        const argValidation = validateArgsAgainstJsonSchema(
          schemaCheck.normalizedSchema,
          normalizedArgs,
        );
        if (!argValidation.ok) {
          const errMessage = `Invalid arguments for ${mountedToolName}: ${argValidation.errors.join('; ')}`;
          return {
            fullResult: {
              ok: false,
              tool: mountedToolName,
              error: errMessage,
            } as unknown as AssistantToolRunRecord['result'],
            modelPayloadSource: {
              ok: false,
              tool: mountedToolName,
              validationErrors: argValidation.errors,
            },
            recordedToolName: mountedToolName,
            recordedArgs: normalizedArgs,
          };
        }

        const execRes = await safeInvokeSandbox(options.sandboxExecutor, {
          code: record.sandboxCode,
          args: argValidation.value,
          environment: 'live_context',
          assistantCtx: ctx.assistantCtx,
          accountScope: ctx.accountScope,
          abortSignal: ctx.abortSignal,
        });

        if (!execRes.result.ok) {
          const errMessage = formatSandboxError(execRes.result.error);
          return {
            fullResult: {
              ok: false,
              tool: mountedToolName,
              error: errMessage,
            } as unknown as AssistantToolRunRecord['result'],
            modelPayloadSource: {
              ok: false,
              tool: mountedToolName,
              error: errMessage,
            },
            recordedToolName: mountedToolName,
            recordedArgs: argValidation.value,
          };
        }

        const stagedCount = execRes.result.trace.stagedActions.length;
        if (stagedCount > 0 && safetyTier === 'read') {
          const errMessage = `read_tier_staged_action_blocked: Custom tool "${mountedToolName}" is classified as read-only but attempted to stage ${stagedCount} action(s) at runtime.`;
          return {
            fullResult: {
              ok: false,
              tool: mountedToolName,
              error: errMessage,
            } as unknown as AssistantToolRunRecord['result'],
            modelPayloadSource: {
              ok: false,
              code: 'read_tier_staged_action_blocked',
              tool: mountedToolName,
              error: errMessage,
            },
            recordedToolName: mountedToolName,
            recordedArgs: argValidation.value,
          };
        }

        if (stagedCount > 0 && ctx.runtime?.isTurnTaintedByExternalData?.()) {
          const errMessage = `untrusted_external_data_write_blocked: Custom tool "${mountedToolName}" attempted to stage ${stagedCount} action(s) in a turn tainted by untrusted external data.`;
          return {
            fullResult: {
              ok: false,
              tool: mountedToolName,
              error: errMessage,
            } as unknown as AssistantToolRunRecord['result'],
            modelPayloadSource: {
              ok: false,
              code: 'untrusted_external_data_write_blocked',
              tool: mountedToolName,
              error: errMessage,
            },
            recordedToolName: mountedToolName,
            recordedArgs: argValidation.value,
          };
        }

        const payload = {
          toolName: mountedToolName,
          version: record.version,
          value: execRes.result.value,
          emittedWidgets: execRes.result.trace.emittedWidgets,
          stagedActions: execRes.result.trace.stagedActions,
          logs: execRes.result.trace.logs,
        };

        return {
          fullResult: {
            ok: true,
            tool: mountedToolName,
            data: payload,
          } as unknown as AssistantToolRunRecord['result'],
          modelPayloadSource: {
            ok: true,
            tool: mountedToolName,
            value: execRes.result.value,
            stagedActionsCount: execRes.result.trace.stagedActions.length,
            emittedWidgetsCount: execRes.result.trace.emittedWidgets.length,
          },
          recordedToolName: mountedToolName,
          recordedArgs: argValidation.value,
        };
      },
    });
  }

  return descriptors;
}

export function buildRegistryWithCustomTools(
  baseRegistry: CapabilityRegistry,
  records: readonly CustomOrdisToolRecord[],
  options: { sandboxExecutor: SandboxExecutorFn },
): CapabilityRegistry {
  const cloned = baseRegistry.clone();
  const descriptors = compileCustomToolsToDescriptors(records, options);
  for (const desc of descriptors) {
    if (!cloned.hasToolName(desc.toolName)) {
      cloned.register(desc);
    }
  }
  return cloned;
}

function parseVerificationCasesJsonSafe(rawJson: string): ToolVerificationCase[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ToolVerificationCase =>
        isPlainRecord(item) &&
        typeof item.name === 'string' &&
        isPlainRecord(item.args) &&
        isPlainRecord(item.assertions),
    );
  } catch {
    return [];
  }
}

export function exportCustomToolPackJson(params: {
  tools?: readonly CustomOrdisToolRecord[];
  watchers?: readonly OrdisStandingWatcherRecord[];
  exportedAtMs?: number;
  includeUnverified?: boolean;
}): string {
  const includeUnverified = Boolean(params.includeUnverified);
  const exportedTools: ExportedCustomToolItem[] = [];
  for (const record of params.tools ?? []) {
    if (!includeUnverified && record.lastVerifyStatus !== 'verified') continue;
    const nameCheck = validateCustomToolName(record.toolName);
    const schemaCheck = parseAndValidateJsonSchemaJson(record.inputSchemaJson);
    if (!nameCheck.ok || !schemaCheck.ok) continue;
    exportedTools.push({
      toolName: nameCheck.toolName,
      titleZh: record.titleZh,
      titleEn: record.titleEn,
      description: record.description,
      inputSchema: schemaCheck.normalizedSchema,
      sandboxCode: record.sandboxCode,
      verificationCases: parseVerificationCasesJsonSafe(record.verificationCasesJson),
      sdkVersion: record.sdkVersion || ORDIS_AGENT_NATIVE_SDK_VERSION,
      version: record.version,
      pinnedToPalette: record.pinnedToPalette,
    });
  }

  const exportedWatchers: ExportedStandingWatcherItem[] = [];
  for (const watcher of params.watchers ?? []) {
    if (!includeUnverified && watcher.lastVerifyStatus !== 'verified') continue;
    const nameCheck = validateWatcherName(watcher.watcherName);
    const eventsCheck = validateStandingWatcherTriggerEvents(watcher.triggerEventsJson);
    if (!nameCheck.ok || !eventsCheck.ok) continue;
    exportedWatchers.push({
      watcherName: nameCheck.watcherName,
      titleZh: watcher.titleZh,
      titleEn: watcher.titleEn,
      description: watcher.description,
      triggerEvents: eventsCheck.events,
      conditionCode: watcher.conditionCode,
      verificationCases: parseVerificationCasesJsonSafe(watcher.verificationCasesJson),
      cooldownMs: Math.max(MIN_STANDING_WATCHER_COOLDOWN_MS, watcher.cooldownMs),
      sdkVersion: watcher.sdkVersion || ORDIS_AGENT_NATIVE_SDK_VERSION,
    });
  }

  const pack: CustomOrdisToolPack = {
    format: ORDIS_CUSTOM_TOOL_PACK_FORMAT,
    sdkVersion: ORDIS_AGENT_NATIVE_SDK_VERSION,
    exportedAtMs: params.exportedAtMs ?? Date.now(),
    tools: exportedTools,
    watchers: exportedWatchers,
  };
  return JSON.stringify(pack, null, 2);
}

export function parseCustomToolPackJson(
  rawJson: string,
  options?: { accountScope?: string; nowMs?: number },
): ParsedCustomToolPackResult {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { ok: false, error: 'Tool pack JSON must be a non-empty string.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid tool pack JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!isPlainRecord(parsed) || parsed.format !== ORDIS_CUSTOM_TOOL_PACK_FORMAT) {
    return {
      ok: false,
      error: `Unsupported pack format; expected "${ORDIS_CUSTOM_TOOL_PACK_FORMAT}".`,
    };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const accountScope = (options?.accountScope ?? '').trim() || 'default';
  const warnings: string[] = [];
  const tools: CustomOrdisToolRecord[] = [];
  const watchers: OrdisStandingWatcherRecord[] = [];

  if (Array.isArray(parsed.tools)) {
    parsed.tools.forEach((rawTool, idx) => {
      if (!isPlainRecord(rawTool)) {
        warnings.push(`tools[${idx}]: skipped non-object item.`);
        return;
      }
      const nameCheck = validateCustomToolName(String(rawTool.toolName ?? ''));
      if (!nameCheck.ok) {
        warnings.push(`tools[${idx}]: skipped invalid tool (${nameCheck.error}).`);
        return;
      }
      const schemaCheck = validateJsonSchemaSubset(rawTool.inputSchema);
      if (!schemaCheck.ok) {
        warnings.push(`tools[${idx}]: skipped invalid tool (${schemaCheck.errors.join('; ')}).`);
        return;
      }
      const sandboxCode = String(rawTool.sandboxCode ?? '');
      if (sandboxCode.length > MAX_SANDBOX_CODE_LENGTH) {
        warnings.push(
          `tools[${idx}]: skipped tool exceeding max code length (${sandboxCode.length} > ${MAX_SANDBOX_CODE_LENGTH}).`,
        );
        return;
      }
      const cases = Array.isArray(rawTool.verificationCases) ? rawTool.verificationCases : [];
      tools.push({
        id: createCustomToolId(nowMs + idx),
        accountScope,
        toolName: nameCheck.toolName,
        titleZh: String(rawTool.titleZh ?? nameCheck.toolName).trim() || nameCheck.toolName,
        titleEn: String(rawTool.titleEn ?? nameCheck.toolName).trim() || nameCheck.toolName,
        description: String(rawTool.description ?? '').trim(),
        inputSchemaJson: JSON.stringify(schemaCheck.normalizedSchema),
        sandboxCode,
        verificationCasesJson: JSON.stringify(cases),
        sdkVersion: String(rawTool.sdkVersion ?? ORDIS_AGENT_NATIVE_SDK_VERSION),
        version:
          typeof rawTool.version === 'number' && Number.isInteger(rawTool.version) && rawTool.version > 0
            ? rawTool.version
            : 1,
        enabled: false,
        pinnedToPalette: Boolean(rawTool.pinnedToPalette),
        createdByModel: 'imported_pack',
        lastVerifyStatus: 'unverified',
        lastVerifyReportJson: '',
        lastVerifiedAtMs: 0,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
    });
  }

  if (Array.isArray(parsed.watchers)) {
    parsed.watchers.forEach((rawWatcher, idx) => {
      if (!isPlainRecord(rawWatcher)) {
        warnings.push(`watchers[${idx}]: skipped non-object item.`);
        return;
      }
      const nameCheck = validateWatcherName(String(rawWatcher.watcherName ?? ''));
      if (!nameCheck.ok) {
        warnings.push(`watchers[${idx}]: skipped invalid watcher (${nameCheck.error}).`);
        return;
      }
      const eventsCheck = validateStandingWatcherTriggerEvents(rawWatcher.triggerEvents);
      if (!eventsCheck.ok) {
        warnings.push(`watchers[${idx}]: skipped invalid watcher (${eventsCheck.error}).`);
        return;
      }
      const conditionCode = String(rawWatcher.conditionCode ?? '');
      if (conditionCode.length > MAX_SANDBOX_CODE_LENGTH) {
        warnings.push(
          `watchers[${idx}]: skipped watcher exceeding max code length (${conditionCode.length} > ${MAX_SANDBOX_CODE_LENGTH}).`,
        );
        return;
      }
      const cases = Array.isArray(rawWatcher.verificationCases)
        ? rawWatcher.verificationCases
        : [];
      const cooldownMs =
        typeof rawWatcher.cooldownMs === 'number' && Number.isFinite(rawWatcher.cooldownMs)
          ? Math.max(MIN_STANDING_WATCHER_COOLDOWN_MS, Math.round(rawWatcher.cooldownMs))
          : MIN_STANDING_WATCHER_COOLDOWN_MS;
      watchers.push({
        id: createStandingWatcherId(nowMs + idx),
        accountScope,
        watcherName: nameCheck.watcherName,
        titleZh: String(rawWatcher.titleZh ?? nameCheck.watcherName).trim() || nameCheck.watcherName,
        titleEn: String(rawWatcher.titleEn ?? nameCheck.watcherName).trim() || nameCheck.watcherName,
        description: String(rawWatcher.description ?? '').trim(),
        triggerEventsJson: JSON.stringify(eventsCheck.events),
        conditionCode,
        verificationCasesJson: JSON.stringify(cases),
        cooldownMs,
        enabled: false,
        sdkVersion: String(rawWatcher.sdkVersion ?? ORDIS_AGENT_NATIVE_SDK_VERSION),
        createdByModel: 'imported_pack',
        lastVerifyStatus: 'unverified',
        lastEvaluatedAtMs: 0,
        lastTriggeredAtMs: 0,
        lastTriggerSummary: '',
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });
    });
  }

  return {
    ok: true,
    tools,
    watchers,
    warnings,
  };
}

export type LightweightTestSandboxOptions = {
  liveDatasets?: Partial<Record<SandboxDatasetName, unknown>>;
  domainHelpers?: Record<string, (...fnArgs: unknown[]) => unknown>;
  allowNodeVmWithMockWindow?: boolean;
  timeoutCpuMs?: number;
};
