import { stripJsCommentsForSecurityScan } from './jsScanModel.ts';
import {
  archonOverview,
  stelaId,
  type ShardSnapshot,
} from '../../archonModel.ts';
import type {
  AssistantCatalogItem,
  AssistantContext,
  AssistantInventorySet,
  AssistantInventorySnapshot,
  AssistantItemDetail,
  AssistantLedgerSnapshot,
} from '../../assistantModel.ts';
import { buildEndoRows } from '../../endoModel.ts';
import {
  inventorySetState,
  type InventorySet,
  type InventorySetSnapshot,
} from '../../inventorySetsModel.ts';
import {
  candidates as masteryCandidates,
  progress as masteryProgress,
  recommend as masteryRecommend,
  summary as masterySummary,
  type MasteryItem,
  type MasterySnapshot,
  type Recommendation,
  type Sources,
} from '../../masteryModel.ts';
import {
  OPEN_WORLD_ZONES,
  ZONE_VENDOR,
  type OpenWorldZone,
} from '../../miningCatalogModel.ts';
import {
  buildMiningPlan,
  type MiningPlanResult,
  type MiningPlannerItem,
  type MiningPlannerOptions,
  type ZoneMiningPlan,
} from '../../miningPlannerModel.ts';
import type { ModPlannerSnapshot, PlannerMod } from '../../modPlannerModel.ts';
import { AYA_ITEM_ID, KUVA_ITEM_ID } from '../../ordisReactionModel.ts';
import { normalizePendingEntries } from '../../pendingFoundryModel.ts';
import type { Relic } from '../../relicModel.ts';
import type { DemandCatalog, DemandSnapshot } from '../../resourceDemand.ts';
import type { Riven, RivenCatalog } from '../../rivenModel.ts';
import {
  rivenGrade,
  rivenLetterGrade,
  rivenPerfectness,
  type RivenGrade,
} from '../../rivenQuality.ts';
import { searchText } from '../../searchText.ts';
import type { SyndicateMeta } from '../../standingModel.ts';
import type { TodoItem } from '../../todoModel.ts';
import { vendorId, type VendorItem } from '../../vendorCatalogModel.ts';
import type { WorldStatus } from '../../worldModel.ts';
import {
  ORDIS_AGENT_NATIVE_SDK_VERSION,
  type SandboxAuditTrace,
  type SandboxDatasetName,
  type SandboxErrorDetail,
  type SandboxLogEntry,
  type SandboxRpcCallRecord,
  type StagedActionRiskTier,
  type StagedUiOrAppAction,
  type WidgetSandboxSpec,
} from './contractsModel.ts';

export const VOID_TRACES_ITEM_ID = '/Lotus/Types/Items/MiscItems/VoidTearDrop';
export const STELA_ITEM_ID = stelaId;

export const DEFAULT_SANDBOX_CPU_TIMEOUT_MS = 2000;
export const DEFAULT_SANDBOX_RPC_TIMEOUT_MS = 10_000;
export const DEFAULT_SANDBOX_MAX_WALL_MS = 30_000;
export const MAX_SANDBOX_MARKET_SLUGS = 15;
export const MAX_SANDBOX_WIDGETS = 3;
export const MAX_SANDBOX_STAGED_ACTIONS = 20;
export const MAX_SANDBOX_LOG_ENTRIES = 50;
export const MAX_SANDBOX_LOG_CHARS = 500;
export const MAX_SANDBOX_CODE_CHARS = 65_536;
export const MAX_WIDGET_HTML_CHARS = 131_072;

export type SandboxSafetyCheckResult = {
  ok: boolean;
  violations: string[];
};

export type SandboxAccountSummary = {
  synced: boolean;
  masteryRank: number | null;
  platinum: number | null;
  credits: number | null;
  endo: number | null;
  ducats: number | null;
  aya: number | null;
  voidTraces: number | null;
  kuva: number | null;
  stela: number | null;
  ownedItemCount: number;
  rivenCount: number;
  pendingCraftCount: number;
};

export type SandboxResolvedItem = {
  id: string;
  name: string;
  zh?: string;
  category?: string;
  prime: boolean;
  vaulted: boolean | null;
  masteryReq?: number;
  maxRank?: number;
  tradableSlug: string | null;
  marketPrice: number | null;
  ownedCount: number | null;
  rank: number | null;
  mastered: boolean | null;
  favorite: boolean;
};

export type SandboxWidgetInput = Omit<WidgetSandboxSpec, 'id'> & { id?: string };

export type SandboxHostCallbacks = {
  maxMarketSlugs?: number;
  maxWidgets?: number;
  maxStagedActions?: number;
  batchMarketQuotes?: (slugs: string[]) => Promise<Record<string, unknown>>;
  onBeforeHostCall?: () => void;
  onRpcWaitDelta?: (waitMs: number) => void;
};

type RivenWeapon = RivenCatalog['weapons'][number];

export type SandboxDatasetsApi = {
  catalog: () => AssistantCatalogItem[];
  itemDetails: () => Record<string, AssistantItemDetail>;
  relics: () => Relic[];
  plannerMods: () => PlannerMod[];
  rivenCatalog: () => RivenCatalog | null;
  vendorCatalog: () => VendorItem[];
  inventorySets: () => AssistantInventorySet[];
  syndicates: () => SyndicateMeta[];
  demandCatalog: () => DemandCatalog | null;
  marketPrices: () => Record<string, number>;
  tradableSlugs: () => Record<string, string>;
  collection: () => AssistantInventorySnapshot | null;
  ledger: () => AssistantLedgerSnapshot | null;
  worldStatus: () => WorldStatus | null;
  todos: () => TodoItem[];
};

export type SandboxDomainApi = {
  rivenQuality: {
    rivenGrade: (riven: Riven, weapon?: RivenWeapon) => RivenGrade;
    rivenLetterGrade: (quality?: number | null) => string;
    rivenPerfectness: (riven: Riven) => number | null;
  };
  inventorySets: {
    inventorySetState: (
      set: AssistantInventorySet | InventorySet,
      snapshot?: InventorySetSnapshot | AssistantInventorySnapshot | null,
    ) => ReturnType<typeof inventorySetState>;
  };
  endo: {
    buildEndoRows: (
      catalog?: readonly PlannerMod[],
      snapshot?: ModPlannerSnapshot | AssistantInventorySnapshot | null,
      keep?: number,
      protectFavorites?: boolean,
    ) => ReturnType<typeof buildEndoRows>;
  };
  mastery: {
    progress: (
      snapshot?: MasterySnapshot | AssistantInventorySnapshot | null,
    ) => ReturnType<typeof masteryProgress>;
    candidates: (
      items?: readonly (MasteryItem | AssistantCatalogItem)[],
      snapshot?: MasterySnapshot | AssistantInventorySnapshot | null,
      sources?: Sources,
      quotes?: Record<string, number>,
    ) => Recommendation[];
    recommend: (
      all?: Recommendation[],
      mode?: string,
      includeForma?: boolean,
    ) => Recommendation[];
    summary: (
      items?: readonly (MasteryItem | AssistantCatalogItem)[],
      snapshot?: MasterySnapshot | AssistantInventorySnapshot | null,
      hideFounders?: boolean,
    ) => ReturnType<typeof masterySummary>;
  };
  archon: {
    archonOverview: (
      snapshot?: ShardSnapshot | AssistantInventorySnapshot | null,
    ) => ReturnType<typeof archonOverview>;
  };
  mining: {
    buildMiningPlan: (
      catalog?: DemandCatalog | Partial<MiningPlannerOptions> | null,
      snapshot?: DemandSnapshot | AssistantInventorySnapshot | null,
      items?: ReadonlyMap<string, MiningPlannerItem> | readonly MiningPlannerItem[],
      options?: Partial<MiningPlannerOptions>,
    ) => MiningPlanResult;
  };
};

export type TennoSandboxSdk = {
  readonly sdkVersion: typeof ORDIS_AGENT_NATIVE_SDK_VERSION;
  readonly datasets: SandboxDatasetsApi;
  accountSummary: () => SandboxAccountSummary;
  resolveItem: (queryOrId: string) => SandboxResolvedItem | null;
  searchCatalog: (query: string, limit?: number) => SandboxResolvedItem[];
  readonly domain: SandboxDomainApi;
  readonly market: {
    batchQuotes: (slugs: string[]) => Promise<Record<string, unknown>>;
  };
  readonly ui: {
    renderWidget: (spec: SandboxWidgetInput) => WidgetSandboxSpec;
  };
  readonly actions: {
    stage: (action: StagedUiOrAppAction) => StagedUiOrAppAction;
  };
};

export type SameSourceSandboxBinding = {
  tenno: TennoSandboxSdk;
  appendLog: (level: SandboxLogEntry['level'], values: readonly unknown[]) => void;
  recordRpcCall: (record: SandboxRpcCallRecord) => void;
  getTraceSnapshot: (timing: {
    executedCode: string;
    cpuDurationMs: number;
    totalDurationMs: number;
  }) => SandboxAuditTrace;
};

export const SANDBOX_SDK_DTS_SPEC = `// TennoLedger Sandbox SDK v1.0 (async body; return JSON-serializable value)
declare const args: Readonly<Record<string, unknown>>;
interface SandboxAccountSummary {
  synced: boolean; masteryRank: number | null; platinum: number | null; credits: number | null;
  endo: number | null; ducats: number | null; aya: number | null; voidTraces: number | null;
  kuva: number | null; stela: number | null; ownedItemCount: number; rivenCount: number; pendingCraftCount: number;
}
interface SandboxResolvedItem {
  id: string; name: string; zh?: string; category?: string; prime: boolean; vaulted: boolean | null;
  masteryReq?: number; maxRank?: number; tradableSlug: string | null; marketPrice: number | null;
  ownedCount: number | null; rank: number | null; mastered: boolean | null; favorite: boolean;
}
declare const tenno: {
  readonly sdkVersion: '1.0';
  accountSummary(): SandboxAccountSummary;
  resolveItem(queryOrId: string): SandboxResolvedItem | null;
  searchCatalog(query: string, limit?: number): SandboxResolvedItem[];
  readonly datasets: {
    catalog(): AssistantCatalogItem[];
    itemDetails(): Record<string, AssistantItemDetail>;
    relics(): Relic[];
    plannerMods(): PlannerMod[];
    rivenCatalog(): RivenCatalog | null;
    vendorCatalog(): VendorItem[];
    inventorySets(): AssistantInventorySet[];
    syndicates(): SyndicateMeta[];
    demandCatalog(): DemandCatalog | null;
    marketPrices(): Record<string, number>;
    tradableSlugs(): Record<string, string>;
    collection(): AssistantInventorySnapshot | null; // null when unsynced; guard null
    ledger(): AssistantLedgerSnapshot | null;
    worldStatus(): WorldStatus | null;
    todos(): TodoItem[];
  };
  readonly domain: {
    rivenQuality: {
      rivenGrade(riven: Riven, weapon?: RivenWeapon): 'Perfect' | 'Good' | 'HasPotential' | 'Bad' | 'Unknown';
      rivenLetterGrade(quality?: number | null): string;
      rivenPerfectness(riven: Riven): number | null;
    };
    inventorySets: { inventorySetState(set: AssistantInventorySet, snapshot?: InventorySetSnapshot | null): { parts: { id: string; quantity: number; owned: number | null; ducats: number | null }[]; ready: number | null; completion: number | null; ducats: number | null } };
    endo: { buildEndoRows(catalog?: PlannerMod[], snapshot?: ModPlannerSnapshot | null, keep?: number, protectFavorites?: boolean): { inventoryAvailable: boolean; unknown: number; rows: (PlannerMod & { owned: number; duplicates: number; endo: number; endoEach: number; favorite: boolean })[] } };
    mastery: {
      progress(snapshot?: MasterySnapshot | null): { current: number; needed: number; remaining: number; percent: number; approximate: boolean } | null;
      candidates(items?: AssistantCatalogItem[], snapshot?: MasterySnapshot | null, sources?: Sources, quotes?: Record<string, number>): Recommendation[];
      recommend(all?: Recommendation[], mode?: 'normal' | 'relics' | 'cheap', includeForma?: boolean): Recommendation[];
      summary(items?: AssistantCatalogItem[], snapshot?: MasterySnapshot | null, hideFounders?: boolean): { content: { current: number; max: number; known: boolean }[]; prime: number | null };
    };
    archon: { archonOverview(snapshot?: ShardSnapshot | null): ReturnType<typeof archonOverview> };
    mining: { buildMiningPlan(catalog?: DemandCatalog | Partial<MiningPlannerOptions> | null, snapshot?: DemandSnapshot | null, items?: ReadonlyMap<string, MiningPlannerItem>, options?: Partial<MiningPlannerOptions>): MiningPlanResult };
  };
  readonly market: { batchQuotes(slugs: string[]): Promise<Record<string, unknown>> }; // max 15 slugs/run
  readonly ui: { renderWidget(spec: { id?: string; titleZh: string; titleEn: string; subtitleZh?: string; subtitleEn?: string; html: string; css?: string; initialData?: unknown; preferredHeight?: number }): WidgetSandboxSpec }; // max 3/run; use data-tenno-* attrs
  readonly actions: { stage(action: { actionId: string; labelZh: string; labelEn: string; riskTier: 'ui_ephemeral' | 'local_reversible' | 'external_side_effect' | 'destructive'; payload: Record<string, unknown>; expectedStateRev?: number }): StagedUiOrAppAction }; // max 20/run
};`;

type ForbiddenCodeRule = {
  label: string;
  pattern: RegExp;
  scanRawStrings?: boolean;
};

export const SANDBOX_WORKER_CSP = "default-src 'none'; connect-src 'none';" as const;

export const SANDBOX_BLOCKED_CONSTRUCTOR_CHAIN_NAMES = [
  'Function',
  'AsyncFunction',
  'GeneratorFunction',
  'AsyncGeneratorFunction',
] as const;

export const SANDBOX_LOCKDOWN_SHADOW_GLOBALS = [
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

export function lockSandboxConstructorChains(
  extraPrototypes: readonly object[] = [],
): void {
  const deny = () => {
    throw new Error("Dynamic code constructor 'Function' is disabled inside Ordis Sandbox Worker");
  };
  const asyncFnProto = Object.getPrototypeOf(async function () {}) as object;
  const genFnProto = Object.getPrototypeOf(function* () {}) as object;
  const asyncGenFnProto = Object.getPrototypeOf(async function* () {}) as object;
  const protos = [
    Function.prototype,
    asyncFnProto,
    genFnProto,
    asyncGenFnProto,
    ...extraPrototypes,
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

export function lockdownWorkerScopeRealm(
  scope: Record<string, unknown>,
  options?: { lockConstructorChains?: boolean; freezeScope?: boolean },
): void {
  const deny = (name: string) => () => {
    throw new Error(`API '${name}' is disabled inside Ordis Sandbox Worker`);
  };
  const lockTarget = (target: Record<string, unknown>, ownOnly: boolean) => {
    for (const key of SANDBOX_LOCKDOWN_SHADOW_GLOBALS) {
      if (ownOnly && !Object.prototype.hasOwnProperty.call(target, key)) continue;
      const isCallable =
        key === 'fetch' ||
        key === 'XMLHttpRequest' ||
        key === 'WebSocket' ||
        key === 'EventSource' ||
        key === 'importScripts' ||
        key === 'Worker' ||
        key === 'SharedWorker' ||
        key === 'Blob' ||
        key === 'URL' ||
        key === 'webkitURL' ||
        key === 'BroadcastChannel' ||
        key === 'MessageChannel' ||
        key === 'setTimeout' ||
        key === 'setInterval' ||
        key === 'clearTimeout' ||
        key === 'clearInterval' ||
        key === 'postMessage' ||
        key === 'addEventListener' ||
        key === 'removeEventListener' ||
        key === 'dispatchEvent' ||
        key === 'queueMicrotask' ||
        key === 'reportError' ||
        key === 'close' ||
        key === 'Function' ||
        key === 'Proxy' ||
        key === 'SharedArrayBuffer';
      const lockedValue = isCallable ? deny(key) : undefined;
      try {
        Object.defineProperty(target, key, {
          value: lockedValue,
          writable: false,
          configurable: false,
        });
      } catch {
        try {
          target[key] = lockedValue;
        } catch {
          // Ignore non-configurable read-only properties on host/synthetic scopes.
        }
      }
    }
  };
  lockTarget(scope, false);
  let proto = Object.getPrototypeOf(scope) as Record<string, unknown> | null;
  while (proto && proto !== Object.prototype) {
    lockTarget(proto, true);
    proto = Object.getPrototypeOf(proto) as Record<string, unknown> | null;
  }
  if (options?.lockConstructorChains) {
    lockSandboxConstructorChains();
  }
  if (options?.freezeScope) {
    try {
      Object.freeze(scope);
    } catch {
      // Ignore synthetic proxies/host objects that disallow freeze.
    }
  }
}

const FORBIDDEN_CODE_PATTERNS: readonly ForbiddenCodeRule[] = [
  { label: 'eval', pattern: /\beval\b/ },
  { label: 'eval(string)', pattern: /['"]eval['"]/, scanRawStrings: true },
  { label: 'Function', pattern: /\bFunction\b/ },
  { label: 'Function(string)', pattern: /['"]Function['"]/, scanRawStrings: true },
  { label: 'import()', pattern: /\bimport\s*\(/ },
  { label: 'import.meta', pattern: /\bimport\s*\.\s*meta\b/ },
  { label: 'with', pattern: /\bwith\s*\(/ },
  { label: 'fetch', pattern: /\bfetch\b/ },
  { label: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/ },
  { label: 'WebSocket', pattern: /\bWebSocket\b/ },
  { label: 'EventSource', pattern: /\bEventSource\b/ },
  { label: 'importScripts', pattern: /\bimportScripts\b/ },
  { label: '__TAURI', pattern: /__TAURI/, scanRawStrings: true },
  { label: 'localStorage', pattern: /\blocalStorage\b/ },
  { label: 'sessionStorage', pattern: /\bsessionStorage\b/ },
  { label: 'indexedDB', pattern: /\bindexedDB\b/ },
  { label: 'document', pattern: /\bdocument\b/ },
  { label: 'window', pattern: /\bwindow\b/ },
  { label: 'globalThis', pattern: /\bglobalThis\b/ },
  { label: 'self', pattern: /\bself\b/ },
  { label: 'top', pattern: /\btop\b/ },
  { label: 'parent', pattern: /\bparent\b/ },
  { label: 'frames', pattern: /\bframes\b/ },
  { label: 'process', pattern: /\bprocess\s*(?:\?\.|\.|\[)/ },
  { label: 'prototype.constructor', pattern: /(?:\?\.|\.)\s*constructor\b/ },
  { label: 'destructure.constructor', pattern: /\{\s*[^}]*\bconstructor\b/ },
  { label: 'constructor', pattern: /\bconstructor\b/ },
  { label: 'prototype', pattern: /\bprototype\b/ },
  { label: 'bracket.constructor', pattern: /\[\s*['"`]constructor['"`]\s*\]/, scanRawStrings: true },
  { label: '__proto__', pattern: /\b__proto__\b/ },
  { label: 'bracket.__proto__', pattern: /\[\s*['"`]__proto__['"`]\s*\]/, scanRawStrings: true },
  {
    label: 'String.fromCharCode/fromCodePoint',
    pattern: /\bString\s*(?:\?\.\s*|\.\s*)(?:fromCharCode|fromCodePoint)\b|\b(?:fromCharCode|fromCodePoint)\b/,
  },
  {
    label: 'bracket.fromCharCode/fromCodePoint',
    pattern: /\bString\s*(?:\?\.\s*)?\[\s*['"`](?:fromCharCode|fromCodePoint)['"`]\s*\]/,
    scanRawStrings: true,
  },
  {
    label: 'Object.prototype_reflection',
    pattern:
      /\bObject\s*(?:\?\.\s*|\.\s*)(?:getPrototypeOf|setPrototypeOf|defineProperty|defineProperties|getOwnPropertyDescriptors?)\b|\b(?:getPrototypeOf|setPrototypeOf|defineProperty|defineProperties|getOwnPropertyDescriptors?)\b/,
  },
  {
    label: 'bracket.Object.prototype_reflection',
    pattern:
      /\bObject\s*(?:\?\.\s*)?\[\s*['"`](?:getPrototypeOf|setPrototypeOf|defineProperty|defineProperties|getOwnPropertyDescriptors?)['"`]\s*\]/,
    scanRawStrings: true,
  },
  { label: 'Worker', pattern: /\bWorker\b/ },
  { label: 'SharedWorker', pattern: /\bSharedWorker\b/ },
  { label: 'BroadcastChannel', pattern: /\bBroadcastChannel\b/ },
  { label: 'Blob', pattern: /\bBlob\b/ },
  { label: 'URL', pattern: /\b(?:URL|webkitURL)\b/ },
  { label: 'Reflect', pattern: /\bReflect\b/ },
  { label: 'Proxy', pattern: /\bProxy\b/ },
  { label: 'WebAssembly', pattern: /\bWebAssembly\b/ },
  { label: 'Atomics', pattern: /\bAtomics\b/ },
  { label: 'SharedArrayBuffer', pattern: /\bSharedArrayBuffer\b/ },
  { label: 'navigator', pattern: /\bnavigator\b/ },
  { label: 'caches', pattern: /\bcaches\b/ },
  { label: 'postMessage', pattern: /\bpostMessage\b/ },
  { label: 'addEventListener', pattern: /\baddEventListener\b/ },
  { label: 'removeEventListener', pattern: /\bremoveEventListener\b/ },
  { label: 'dispatchEvent', pattern: /\bdispatchEvent\b/ },
  { label: 'onmessage', pattern: /\bonmessage\b/ },
  { label: 'onerror', pattern: /\bonerror\b/ },
];

const FORBIDDEN_CLONE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const VALID_RISK_TIERS = new Set<StagedActionRiskTier>([
  'ui_ephemeral',
  'local_reversible',
  'external_side_effect',
  'destructive',
]);

export function inspectSandboxCodeSafety(code: string): SandboxSafetyCheckResult {
  if (typeof code !== 'string' || code.trim().length === 0) {
    return { ok: false, violations: ['empty_code'] };
  }
  if (code.length > MAX_SANDBOX_CODE_CHARS) {
    return { ok: false, violations: ['code_too_large'] };
  }

  const { rawStrings, maskedStrings, hasUnicodeIdentEscape } = stripJsCommentsForSecurityScan(code);
  const violations: string[] = [];
  if (hasUnicodeIdentEscape) {
    violations.push('unicode_identifier_escape');
  }
  for (const rule of FORBIDDEN_CODE_PATTERNS) {
    const target = rule.scanRawStrings ? rawStrings : maskedStrings;
    if (rule.pattern.test(target)) {
      violations.push(rule.label);
    }
  }
  return {
    ok: violations.length === 0,
    violations,
  };
}

export function deepCloneValue<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    const arr = new Array<unknown>(value.length);
    for (let i = 0; i < value.length; i += 1) {
      arr[i] = deepCloneValue(value[i]);
    }
    return arr as T;
  }
  if (value instanceof Date || Object.prototype.toString.call(value) === '[object Date]') {
    return new Date((value as unknown as Date).getTime()) as T;
  }
  const out: Record<string, unknown> = {};
  const src = value as Record<string, unknown>;
  for (const k of Object.keys(src)) {
    if (FORBIDDEN_CLONE_KEYS.has(k)) continue;
    if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
    Object.defineProperty(out, k, {
      value: deepCloneValue(src[k]),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out as T;
}

function cleanZh(zh?: string | null): string | undefined {
  const value = (zh ?? '').trim();
  if (!value || value.includes('\uFFFD')) return undefined;
  return value;
}

function sanitizeCountMap(raw?: Readonly<Record<string, number>> | null): Record<string, number> {
  if (!raw) return {};
  const out: Record<string, number> = {};
  for (const k of Object.keys(raw)) {
    if (FORBIDDEN_CLONE_KEYS.has(k)) continue;
    if (!Object.prototype.hasOwnProperty.call(raw, k)) continue;
    const v = raw[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      Object.defineProperty(out, k, {
        value: Math.floor(v),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return out;
}

function isInventorySynced(inv?: AssistantInventorySnapshot | null): boolean {
  if (!inv) return false;
  if (inv.complete) return true;
  if (inv.counts && Object.keys(inv.counts).length > 0) return true;
  if (inv.masteryRank != null || inv.playerProfile != null) return true;
  return false;
}

function readBalanceCount(
  inv: AssistantInventorySnapshot | null | undefined,
  itemId: string,
): number | null {
  if (!inv) return null;
  const raw = inv.counts?.[itemId];
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.floor(raw);
  }
  return inv.complete ? 0 : null;
}

function lookupMarketPrice(
  ctx: AssistantContext,
  itemId: string,
  slug?: string | null,
): number | null {
  const prices = ctx.marketPrices;
  if (!prices) return null;
  const direct = prices[itemId];
  if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) {
    return direct;
  }
  const resolvedSlug = (slug ?? ctx.tradableSlugs?.[itemId] ?? '').trim().toLowerCase();
  if (resolvedSlug) {
    const bySlug = prices[resolvedSlug];
    if (typeof bySlug === 'number' && Number.isFinite(bySlug) && bySlug > 0) {
      return bySlug;
    }
  }
  return null;
}

function toMasterySnapshotFromInput(
  snapshot: MasterySnapshot | AssistantInventorySnapshot | null | undefined,
): MasterySnapshot | null {
  if (!snapshot) return null;
  const maybeAssistant = snapshot as AssistantInventorySnapshot & Partial<MasterySnapshot>;
  const pendingSource =
    maybeAssistant.pendingRecipes !== undefined
      ? maybeAssistant.pendingRecipes
      : maybeAssistant.pending
        ? sanitizeCountMap(maybeAssistant.pending)
        : null;
  return {
    masteryRank: snapshot.masteryRank ?? null,
    credits: snapshot.credits ?? null,
    complete: Boolean(snapshot.complete),
    missingOwnedGroups: snapshot.missingOwnedGroups ? [...snapshot.missingOwnedGroups] : null,
    counts: sanitizeCountMap(snapshot.counts),
    ranks: sanitizeCountMap(snapshot.ranks),
    favorites: [...(snapshot.favorites ?? [])],
    pendingRecipes: pendingSource ? sanitizeCountMap(pendingSource) : null,
    playerProfile: snapshot.playerProfile ?? null,
    masteryAccount: snapshot.masteryAccount ?? null,
  };
}

function mapArrayPlain<T, R>(input: readonly T[] | null | undefined, fn: (item: T) => R): R[] {
  if (!Array.isArray(input)) return [];
  const out: R[] = [];
  for (let i = 0; i < input.length; i += 1) {
    out.push(fn(input[i]));
  }
  return out;
}

function copyStringArrayPlain(input: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const v = input[i];
    if (typeof v === 'string') out.push(v);
  }
  return out;
}

function toMasteryItemFromInput(item: MasteryItem | AssistantCatalogItem): MasteryItem {
  const cat = (item.category ?? '').toLowerCase();
  const defaultXpPerRank =
    cat === 'warframe' || cat === 'archwing' || cat === 'pet' || cat === 'sentinel' ? 200 : 100;
  return {
    id: item.id,
    name: item.name,
    zh: cleanZh(item.zh) ?? '',
    category: item.category ?? '',
    maxRank: item.maxRank ?? 0,
    xpPerRank: item.xpPerRank ?? defaultXpPerRank,
    prime: Boolean(item.prime),
    ...(item.masteryReq !== undefined ? { masteryReq: item.masteryReq } : {}),
    ...(item.image !== undefined ? { image: item.image } : {}),
    ...(item.imageUrl !== undefined ? { imageUrl: item.imageUrl } : {}),
    ...(Array.isArray(item.displayParts)
      ? {
          displayParts: mapArrayPlain(item.displayParts, p => ({ itemId: p.itemId, quantity: p.quantity })),
        }
      : {}),
    ...(item.recipe !== undefined && Array.isArray(item.recipe.parts)
      ? {
          recipe: {
            parts: mapArrayPlain(item.recipe.parts, p => ({
              itemId: p.itemId,
              quantity: p.quantity,
              ...(p.reusable !== undefined ? { reusable: p.reusable } : {}),
            })),
          },
        }
      : {}),
  };
}

function buildQuotesByItemId(
  ctx: AssistantContext,
  items: readonly MasteryItem[],
  sources: Sources,
): Record<string, number> {
  const quotesByItemId: Record<string, number> = {};
  const partIds = new Set<string>();
  for (const item of items) {
    partIds.add(item.id);
    for (const p of item.recipe?.parts ?? []) partIds.add(p.itemId);
    for (const p of item.displayParts ?? []) partIds.add(p.itemId);
  }
  for (const entry of Object.values(sources.items)) {
    for (const p of entry.parts) {
      partIds.add(p.itemId);
      if (p.ownedItemId) partIds.add(p.ownedItemId);
    }
  }
  for (const partId of partIds) {
    const price = lookupMarketPrice(ctx, partId, sources.marketSlugs?.[partId]);
    if (price !== null) quotesByItemId[partId] = price;
  }
  return quotesByItemId;
}

function toInventorySetFromInput(rawSet: AssistantInventorySet | InventorySet): InventorySet {
  return {
    id: rawSet.id,
    slug: rawSet.slug ?? rawSet.id,
    parentId: rawSet.parentId ?? null,
    name: rawSet.name ?? rawSet.id,
    parts: Array.isArray(rawSet.parts)
      ? mapArrayPlain(rawSet.parts, p => ({
          itemId: p.itemId,
          quantity: p.quantity,
          slug: p.slug ?? '',
          ducats: p.ducats ?? null,
          countPolicy: p.countPolicy ?? 'count',
          name: p.name ?? null,
        }))
      : null,
    unverifiedReason: rawSet.unverifiedReason ?? null,
  };
}

function toInventorySetSnapshotFromInput(
  snapshot: InventorySetSnapshot | AssistantInventorySnapshot | null | undefined,
): InventorySetSnapshot | null {
  if (!snapshot) return null;
  const counts: Record<string, number | null> = {};
  for (const [k, v] of Object.entries(snapshot.counts ?? {})) {
    counts[k] = typeof v === 'number' && Number.isFinite(v) ? v : v === null ? null : null;
  }
  return {
    complete: Boolean(snapshot.complete),
    counts,
    unrankedEquipmentCounts: snapshot.unrankedEquipmentCounts
      ? { ...snapshot.unrankedEquipmentCounts }
      : snapshot.unrankedEquipmentCounts === null
        ? null
        : undefined,
  };
}

function toModPlannerSnapshotFromInput(
  inv: ModPlannerSnapshot | AssistantInventorySnapshot | null | undefined,
): ModPlannerSnapshot | null {
  if (!inv) return null;
  let upgradeCountsByRank: Record<string, Record<string, number> | null> | null | undefined;
  if (inv.upgradeCountsByRank != null) {
    upgradeCountsByRank = {};
    for (const [k, v] of Object.entries(inv.upgradeCountsByRank)) {
      upgradeCountsByRank[k] = v ? { ...v } : null;
    }
  } else {
    upgradeCountsByRank = inv.upgradeCountsByRank;
  }

  const looseUnrankedMods =
    inv.looseUnrankedMods != null ? { ...inv.looseUnrankedMods } : inv.looseUnrankedMods;

  return {
    upgradeCountsByRank,
    looseUnrankedMods,
    favorites: Array.isArray(inv.favorites) ? copyStringArrayPlain(inv.favorites) : undefined,
    credits: inv.credits ?? null,
    playerProfile: inv.playerProfile ? { endo: inv.playerProfile.endo ?? null } : null,
  };
}

function toShardSnapshotFromInput(
  inv: ShardSnapshot | AssistantInventorySnapshot | null | undefined,
): ShardSnapshot | null {
  if (!inv) return null;
  return {
    complete: Boolean(inv.complete),
    missingOwnedGroups: Array.isArray(inv.missingOwnedGroups)
      ? copyStringArrayPlain(inv.missingOwnedGroups)
      : null,
    counts: sanitizeCountMap(inv.counts),
    favorites: Array.isArray(inv.favorites) ? copyStringArrayPlain(inv.favorites) : undefined,
    archonShardFrames: Array.isArray(inv.archonShardFrames)
      ? mapArrayPlain(inv.archonShardFrames, f => ({
          itemId: f.itemId,
          instanceId: f.instanceId,
          slots: Array.isArray(f.slots)
            ? mapArrayPlain(f.slots, s => (s ? { ...s } : null))
            : null,
        }))
      : inv.archonShardFrames === null
        ? null
        : undefined,
  };
}

function toDemandSnapshotFromInput(
  inv: DemandSnapshot | AssistantInventorySnapshot | null | undefined,
): DemandSnapshot | null {
  if (!inv) return null;
  const maybeAssistant = inv as AssistantInventorySnapshot & Partial<DemandSnapshot>;
  const pendingSource =
    maybeAssistant.pendingRecipes !== undefined
      ? maybeAssistant.pendingRecipes
      : maybeAssistant.pending
        ? sanitizeCountMap(maybeAssistant.pending)
        : null;
  return {
    complete: Boolean(inv.complete),
    missingOwnedGroups: inv.missingOwnedGroups ? [...inv.missingOwnedGroups] : null,
    counts: sanitizeCountMap(inv.counts),
    masteryRank: inv.masteryRank ?? null,
    credits: inv.credits ?? null,
    pendingRecipes: pendingSource ? sanitizeCountMap(pendingSource) : null,
    favorites: inv.favorites ? [...inv.favorites] : undefined,
    ranks: inv.ranks ? sanitizeCountMap(inv.ranks) : undefined,
    masteryAccount: inv.masteryAccount ?? null,
  };
}

function createEmptyMiningPlan(scope: MiningPlannerOptions['scope']): MiningPlanResult {
  const zones = {} as Record<OpenWorldZone, ZoneMiningPlan>;
  for (const zone of OPEN_WORLD_ZONES) {
    zones[zone] = {
      zone,
      vendor: ZONE_VENDOR[zone],
      ores: [],
      gems: [],
      missingCount: 0,
      totalMissingUnits: 0,
      needsSunpointDrill: false,
      missingBlueprints: [],
      goalIds: [],
      allGoalIds: [],
      miningOnlyGoalIds: [],
      potentialXp: 0,
      allPotentialXp: 0,
      miningOnlyXp: 0,
    };
  }
  return {
    inventoryKnown: false,
    pendingQueueKnown: false,
    incomplete: false,
    scope,
    totalGoals: 0,
    goalsUsingMining: 0,
    allMiningGoalsCount: 0,
    coveredMiningGoalsCount: 0,
    miningOnlyGoalsCount: 0,
    totalPotentialXp: 0,
    allMiningPotentialXp: 0,
    miningOnlyXp: 0,
    zones,
    goalsById: {},
    allMissingBlueprints: [],
  };
}

function isDemandCatalog(val: unknown): val is DemandCatalog {
  return Boolean(
    val &&
      typeof val === 'object' &&
      'recipes' in (val as Record<string, unknown>) &&
      'blueprintIds' in (val as Record<string, unknown>),
  );
}

function buildResolvedItem(
  ctx: AssistantContext,
  item: AssistantCatalogItem,
  invSynced: boolean,
  favoriteSet: ReadonlySet<string>,
): SandboxResolvedItem {
  const slug = ctx.tradableSlugs?.[item.id] ?? null;
  const marketPrice = lookupMarketPrice(ctx, item.id, slug);
  const rawOwned = ctx.inventory?.counts?.[item.id];
  const ownedCount = invSynced
    ? typeof rawOwned === 'number' && Number.isFinite(rawOwned) && rawOwned >= 0
      ? Math.floor(rawOwned)
      : 0
    : null;
  const rawRank = ctx.inventory?.ranks?.[item.id];
  const rank =
    typeof rawRank === 'number' && Number.isFinite(rawRank)
      ? Math.floor(rawRank)
      : ctx.inventory?.masteryAccount?.ranksComplete === true && (item.maxRank ?? 0) > 0
        ? 0
        : null;
  const mastered =
    item.maxRank && item.maxRank > 0
      ? rank !== null
        ? rank >= item.maxRank
        : null
      : null;
  const zh = cleanZh(item.zh);
  return {
    id: item.id,
    name: item.name,
    ...(zh ? { zh } : {}),
    ...(item.category ? { category: item.category } : {}),
    prime: Boolean(item.prime),
    vaulted: item.vaulted ?? null,
    ...(item.masteryReq !== undefined ? { masteryReq: item.masteryReq } : {}),
    ...(item.maxRank !== undefined ? { maxRank: item.maxRank } : {}),
    tradableSlug: slug,
    marketPrice,
    ownedCount,
    rank,
    mastered,
    favorite: favoriteSet.has(item.id),
  };
}

function isComponentLikeName(name: string): boolean {
  return /\b(?:blueprint|chassis|neuroptics|systems|barrel|receiver|stock|blade|handle|hilt|pouch|stars|gauntlet|disc|ornament|link|carapace|cerebrum)\b/i.test(
    name,
  );
}

function nowPerfMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function formatSandboxLogArgs(values: readonly unknown[]): string {
  const parts = values.map(v => {
    if (typeof v === 'string') return v;
    if (v === undefined) return 'undefined';
    if (v === null) return 'null';
    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') {
      return String(v);
    }
    if (v instanceof Error) {
      return `${v.name}: ${v.message}`;
    }
    try {
      return JSON.stringify(v);
    } catch {
      return Object.prototype.toString.call(v);
    }
  });
  const joined = parts.join(' ');
  return joined.length > MAX_SANDBOX_LOG_CHARS
    ? `${joined.slice(0, MAX_SANDBOX_LOG_CHARS - 3)}...`
    : joined;
}

export function createInitialAuditTrace(executedCode: string): SandboxAuditTrace {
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

export function extractSandboxErrorDetail(
  err: unknown,
  headerLineOffset = 3,
): SandboxErrorDetail {
  const isErrorLike =
    err instanceof Error ||
    (err !== null &&
      typeof err === 'object' &&
      typeof (err as { message?: unknown }).message === 'string' &&
      typeof (err as { name?: unknown }).name === 'string');

  if (!isErrorLike) {
    return {
      name: 'SandboxError',
      message: typeof err === 'string' ? err : JSON.stringify(err ?? 'Unknown sandbox failure'),
    };
  }

  const errObj = err as { name?: string; message?: string; stack?: unknown };
  const rawStack = typeof errObj.stack === 'string' ? errObj.stack : '';
  let parsedLine: number | undefined;
  let parsedColumn: number | undefined;

  const sandboxMatch = rawStack.match(/<sandbox>:(\d+):(\d+)/);
  if (sandboxMatch) {
    const rawLine = Number.parseInt(sandboxMatch[1], 10);
    const rawCol = Number.parseInt(sandboxMatch[2], 10);
    if (Number.isFinite(rawLine) && rawLine > 0) {
      parsedLine = rawLine;
    }
    if (Number.isFinite(rawCol) && rawCol > 0) {
      parsedColumn = rawCol;
    }
  } else {
    const anonMatch =
      rawStack.match(/<anonymous>:(\d+):(\d+)/) ??
      rawStack.match(/Function:(\d+):(\d+)/) ??
      rawStack.match(/eval:(\d+):(\d+)/);

    if (anonMatch) {
      const rawLine = Number.parseInt(anonMatch[1], 10);
      const rawCol = Number.parseInt(anonMatch[2], 10);
      if (Number.isFinite(rawLine) && rawLine > headerLineOffset) {
        parsedLine = rawLine - headerLineOffset;
      }
      if (Number.isFinite(rawCol) && rawCol > 0) {
        parsedColumn = rawCol;
      }
    }
  }

  const redactedLines: string[] = [];
  for (const line of rawStack.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (/node:internal|node_modules/.test(line)) continue;
    const rewritten = line
      .replace(/<anonymous>:(\d+):(\d+)/g, (_m, lStr: string, cStr: string) => {
        const lNum = Number.parseInt(lStr, 10);
        const userLine = Number.isFinite(lNum) && lNum > headerLineOffset ? lNum - headerLineOffset : lNum;
        return `<sandbox>:${userLine}:${cStr}`;
      })
      .replace(/(?:file:\/\/\/|[A-Za-z]:\\|https?:\/\/)[^\s)]+/g, '<host>');
    redactedLines.push(rewritten);
    if (redactedLines.length >= 8) break;
  }

  return {
    name: errObj.name || 'Error',
    message: errObj.message || String(err),
    ...(parsedLine !== undefined ? { line: parsedLine } : {}),
    ...(parsedColumn !== undefined ? { column: parsedColumn } : {}),
    ...(redactedLines.length > 0 ? { stack: redactedLines.join('\n') } : {}),
  };
}

export function createEmptyResilienceContext(baseCtx: AssistantContext): AssistantContext {
  const emptyLedger: AssistantLedgerSnapshot = {
    data: { trades: [] },
    stats: {
      revenue: 0,
      expenses: 0,
      netFlow: 0,
      count: 0,
      items: [],
    },
  };
  return {
    ...baseCtx,
    catalog: [...baseCtx.catalog],
    inventory: null,
    standing: null,
    ledger: emptyLedger,
    todos: [],
  };
}

export function createSameSourceSandboxApi(
  ctx: AssistantContext,
  hooks: SandboxHostCallbacks = {},
): SameSourceSandboxBinding {
  const maxMarketSlugs = hooks.maxMarketSlugs ?? MAX_SANDBOX_MARKET_SLUGS;
  const maxWidgets = hooks.maxWidgets ?? MAX_SANDBOX_WIDGETS;
  const maxStagedActions = hooks.maxStagedActions ?? MAX_SANDBOX_STAGED_ACTIONS;

  const datasetsReadSet = new Set<SandboxDatasetName>();
  const domainHelpersSet = new Set<string>();
  const rpcCalls: SandboxRpcCallRecord[] = [];
  const logs: SandboxLogEntry[] = [];
  const emittedWidgets: WidgetSandboxSpec[] = [];
  const stagedActions: StagedUiOrAppAction[] = [];
  const requestedMarketSlugs = new Set<string>();
  const marketQuoteCache = new Map<string, unknown>();
  let liveMarketBatchCalls = 0;
  const maxMarketBatchCalls = Math.max(4, maxMarketSlugs);

  const datasetCloneCache = new Map<SandboxDatasetName, unknown>();

  let catalogByIdCache: Map<string, AssistantCatalogItem> | null = null;
  let itemBySlugCache: Map<string, AssistantCatalogItem> | null = null;
  let rivenWeaponBySlugCache: Map<string, RivenWeapon> | null = null;

  const guardHostCall = () => {
    hooks.onBeforeHostCall?.();
  };

  const markDataset = (name: SandboxDatasetName) => {
    datasetsReadSet.add(name);
  };

  const markDomainHelper = (name: string) => {
    domainHelpersSet.add(name);
  };

  const getCatalogById = (): Map<string, AssistantCatalogItem> => {
    if (!catalogByIdCache) {
      catalogByIdCache = new Map<string, AssistantCatalogItem>();
      for (const item of ctx.catalog) {
        catalogByIdCache.set(item.id, item);
      }
    }
    return catalogByIdCache;
  };

  const getItemBySlug = (): Map<string, AssistantCatalogItem> => {
    if (!itemBySlugCache) {
      itemBySlugCache = new Map<string, AssistantCatalogItem>();
      const byId = getCatalogById();
      for (const [id, slug] of Object.entries(ctx.tradableSlugs ?? {})) {
        const cleanSlug = slug.trim().toLowerCase();
        const item = byId.get(id);
        if (cleanSlug && item && !itemBySlugCache.has(cleanSlug)) {
          itemBySlugCache.set(cleanSlug, item);
        }
      }
    }
    return itemBySlugCache;
  };

  const getRivenWeaponBySlug = (): Map<string, RivenWeapon> => {
    if (!rivenWeaponBySlugCache) {
      rivenWeaponBySlugCache = new Map<string, RivenWeapon>();
      for (const w of ctx.rivenCatalog?.weapons ?? []) {
        if (w.slug) {
          rivenWeaponBySlugCache.set(w.slug, w);
        }
      }
    }
    return rivenWeaponBySlugCache;
  };

  const readClonedDataset = <T>(name: SandboxDatasetName, computeRaw: () => T): T => {
    guardHostCall();
    markDataset(name);
    if (!datasetCloneCache.has(name)) {
      datasetCloneCache.set(name, deepCloneValue(computeRaw()));
    }
    return deepCloneValue(datasetCloneCache.get(name) as T);
  };

  const datasets: SandboxDatasetsApi = {
    catalog: () => readClonedDataset('catalog', () => [...(ctx.catalog ?? [])]),
    itemDetails: () => readClonedDataset('itemDetails', () => ({ ...(ctx.itemDetails ?? {}) })),
    relics: () => readClonedDataset('relics', () => [...(ctx.relics ?? [])]),
    plannerMods: () => readClonedDataset('plannerMods', () => [...(ctx.plannerMods ?? [])]),
    rivenCatalog: () => readClonedDataset('rivenCatalog', () => ctx.rivenCatalog ?? null),
    vendorCatalog: () => readClonedDataset('vendorCatalog', () => [...(ctx.vendorCatalog ?? [])]),
    inventorySets: () => readClonedDataset('inventorySets', () => [...(ctx.inventorySets ?? [])]),
    syndicates: () => readClonedDataset('syndicates', () => [...(ctx.syndicates ?? [])]),
    demandCatalog: () => readClonedDataset('demandCatalog', () => ctx.demandCatalog ?? null),
    marketPrices: () => readClonedDataset('marketPrices', () => ({ ...(ctx.marketPrices ?? {}) })),
    tradableSlugs: () => readClonedDataset('tradableSlugs', () => ({ ...(ctx.tradableSlugs ?? {}) })),
    collection: () => readClonedDataset('collection', () => ctx.inventory ?? null),
    ledger: () => readClonedDataset('ledger', () => ctx.ledger ?? null),
    worldStatus: () => readClonedDataset('worldStatus', () => ctx.world ?? null),
    todos: () => readClonedDataset('todos', () => [...(ctx.todos ?? [])]),
  };

  const accountSummary = (): SandboxAccountSummary => {
    guardHostCall();
    markDataset('collection');
    const inv = ctx.inventory ?? null;
    const synced = isInventorySynced(inv);
    const counts = inv?.counts ?? {};
    let ownedItemCount = 0;
    for (const qty of Object.values(counts)) {
      if (typeof qty === 'number' && Number.isFinite(qty) && qty > 0) {
        ownedItemCount += 1;
      }
    }
    const pendingMap = sanitizeCountMap(inv?.pending);
    const rawEntries = inv?.pendingEntries;
    const useEntries =
      Array.isArray(rawEntries) && (rawEntries.length > 0 || Object.keys(pendingMap).length === 0);
    const normalizedPending = normalizePendingEntries({
      pendingRecipes: Object.keys(pendingMap).length > 0 ? pendingMap : null,
      ...(useEntries ? { pendingRecipeEntries: [...rawEntries] } : {}),
    });

    return {
      synced,
      masteryRank: inv?.masteryRank ?? null,
      platinum: inv?.playerProfile?.platinum ?? null,
      credits: inv?.credits ?? null,
      endo: inv?.playerProfile?.endo ?? null,
      ducats: inv?.playerProfile?.ducats ?? null,
      aya: readBalanceCount(inv, AYA_ITEM_ID),
      voidTraces: readBalanceCount(inv, VOID_TRACES_ITEM_ID),
      kuva: readBalanceCount(inv, KUVA_ITEM_ID),
      stela: readBalanceCount(inv, STELA_ITEM_ID),
      ownedItemCount,
      rivenCount: Array.isArray(inv?.rivens) ? inv.rivens.length : 0,
      pendingCraftCount: normalizedPending ? normalizedPending.entries.length : 0,
    };
  };

  const searchCatalog = (query: string, limit = 25): SandboxResolvedItem[] => {
    guardHostCall();
    markDataset('catalog');
    if (ctx.inventory !== undefined) markDataset('collection');
    if (ctx.marketPrices !== undefined) markDataset('marketPrices');
    if (ctx.tradableSlugs !== undefined) markDataset('tradableSlugs');

    const safeLimit =
      typeof limit === 'number' && Number.isFinite(limit)
        ? Math.max(1, Math.min(500, Math.floor(limit)))
        : 25;
    const q = typeof query === 'string' ? query.trim() : '';
    const invSynced = isInventorySynced(ctx.inventory);
    const favoriteSet = new Set(ctx.inventory?.favorites ?? []);

    if (!q) {
      return [...ctx.catalog]
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, safeLimit)
        .map(item => buildResolvedItem(ctx, item, invSynced, favoriteSet));
    }

    const qLower = q.toLowerCase();
    const wantsComponent = isComponentLikeName(qLower) || /蓝图|机体|头部神经光元|系统|枪机|枪管|枪托/.test(qLower);

    const scored: { item: AssistantCatalogItem; score: number }[] = [];
    for (const item of ctx.catalog) {
      const slug = ctx.tradableSlugs?.[item.id] ?? '';
      const zh = cleanZh(item.zh) ?? '';
      if (!searchText(q, item.name, zh, slug, item.id)) {
        continue;
      }
      const nameLower = item.name.toLowerCase();
      const zhLower = zh.toLowerCase();
      const idLower = item.id.toLowerCase();
      const slugLower = slug.toLowerCase();

      let score = 100;
      if (idLower === qLower || slugLower === qLower) score = 0;
      else if (nameLower === qLower || (zhLower && zhLower === qLower)) score = 1;
      else if (nameLower.startsWith(qLower) || (zhLower && zhLower.startsWith(qLower))) score = 10;
      else if (nameLower.includes(qLower) || (zhLower && zhLower.includes(qLower))) score = 20;

      if (!wantsComponent && isComponentLikeName(item.name)) {
        score += 15;
      }
      score += Math.min(30, item.name.length * 0.25);
      scored.push({ item, score });
    }

    scored.sort((a, b) => a.score - b.score || a.item.name.localeCompare(b.item.name));
    return scored
      .slice(0, safeLimit)
      .map(entry => buildResolvedItem(ctx, entry.item, invSynced, favoriteSet));
  };

  const resolveItem = (queryOrId: string): SandboxResolvedItem | null => {
    guardHostCall();
    if (typeof queryOrId !== 'string') return null;
    const trimmed = queryOrId.trim();
    if (!trimmed) return null;

    markDataset('catalog');
    if (ctx.inventory !== undefined) markDataset('collection');
    if (ctx.marketPrices !== undefined) markDataset('marketPrices');
    if (ctx.tradableSlugs !== undefined) markDataset('tradableSlugs');

    const byId = getCatalogById();
    const invSynced = isInventorySynced(ctx.inventory);
    const favoriteSet = new Set(ctx.inventory?.favorites ?? []);

    const direct = byId.get(trimmed) ?? byId.get(vendorId(trimmed));
    if (direct) {
      return buildResolvedItem(ctx, direct, invSynced, favoriteSet);
    }

    const bySlug = getItemBySlug().get(trimmed.toLowerCase());
    if (bySlug) {
      return buildResolvedItem(ctx, bySlug, invSynced, favoriteSet);
    }

    const matches = searchCatalog(trimmed, 1);
    return matches[0] ?? null;
  };

  const domain: SandboxDomainApi = {
    rivenQuality: {
      rivenGrade(riven: Riven, weapon?: RivenWeapon): RivenGrade {
        guardHostCall();
        markDomainHelper('rivenQuality.rivenGrade');
        if (arguments.length >= 2) {
          return rivenGrade(riven, weapon);
        }
        markDataset('rivenCatalog');
        const resolvedWeapon = getRivenWeaponBySlug().get(riven.weaponSlug ?? '');
        return rivenGrade(riven, resolvedWeapon);
      },
      rivenLetterGrade(quality?: number | null): string {
        guardHostCall();
        markDomainHelper('rivenQuality.rivenLetterGrade');
        return rivenLetterGrade(quality);
      },
      rivenPerfectness(riven: Riven): number | null {
        guardHostCall();
        markDomainHelper('rivenQuality.rivenPerfectness');
        return rivenPerfectness(riven);
      },
    },
    inventorySets: {
      inventorySetState(
        set: AssistantInventorySet | InventorySet,
        snapshot?: InventorySetSnapshot | AssistantInventorySnapshot | null,
      ) {
        guardHostCall();
        markDomainHelper('inventorySets.inventorySetState');
        const resolvedSnapshot =
          arguments.length >= 2
            ? toInventorySetSnapshotFromInput(snapshot)
            : (markDataset('collection'), toInventorySetSnapshotFromInput(ctx.inventory));
        return deepCloneValue(inventorySetState(toInventorySetFromInput(set), resolvedSnapshot));
      },
    },
    endo: {
      buildEndoRows(
        catalog?: readonly PlannerMod[],
        snapshot?: ModPlannerSnapshot | AssistantInventorySnapshot | null,
        keep = 1,
        protectFavorites = true,
      ) {
        guardHostCall();
        markDomainHelper('endo.buildEndoRows');
        const resolvedCatalog =
          catalog !== undefined ? catalog : (markDataset('plannerMods'), ctx.plannerMods ?? []);
        const resolvedSnapshot =
          arguments.length >= 2
            ? toModPlannerSnapshotFromInput(snapshot)
            : (markDataset('collection'), toModPlannerSnapshotFromInput(ctx.inventory));
        return deepCloneValue(
          buildEndoRows(resolvedCatalog, resolvedSnapshot, keep, protectFavorites),
        );
      },
    },
    mastery: {
      progress(snapshot?: MasterySnapshot | AssistantInventorySnapshot | null) {
        guardHostCall();
        markDomainHelper('mastery.progress');
        const resolvedSnapshot =
          arguments.length >= 1
            ? toMasterySnapshotFromInput(snapshot)
            : (markDataset('collection'), toMasterySnapshotFromInput(ctx.inventory));
        return deepCloneValue(masteryProgress(resolvedSnapshot));
      },
      candidates(
        items?: readonly (MasteryItem | AssistantCatalogItem)[],
        snapshot?: MasterySnapshot | AssistantInventorySnapshot | null,
        sources?: Sources,
        quotes?: Record<string, number>,
      ): Recommendation[] {
        guardHostCall();
        markDomainHelper('mastery.candidates');
        const resolvedItems =
          items !== undefined
            ? mapArrayPlain(items, toMasteryItemFromInput)
            : (markDataset('catalog'), mapArrayPlain(ctx.catalog, toMasteryItemFromInput));
        const resolvedSnapshot =
          arguments.length >= 2
            ? toMasterySnapshotFromInput(snapshot)
            : (markDataset('collection'), toMasterySnapshotFromInput(ctx.inventory));
        const resolvedSources: Sources = sources ?? ctx.masterySources ?? { items: {}, marketSlugs: {} };
        const resolvedQuotes =
          quotes ??
          (markDataset('marketPrices'), buildQuotesByItemId(ctx, resolvedItems, resolvedSources));
        return deepCloneValue(
          masteryCandidates(resolvedItems, resolvedSnapshot, resolvedSources, resolvedQuotes),
        );
      },
      recommend(
        all?: Recommendation[],
        mode = 'normal',
        includeForma = false,
      ): Recommendation[] {
        guardHostCall();
        markDomainHelper('mastery.recommend');
        const candidateList = Array.isArray(all) ? all : domain.mastery.candidates();
        return deepCloneValue(masteryRecommend(candidateList, mode, includeForma));
      },
      summary(
        items?: readonly (MasteryItem | AssistantCatalogItem)[],
        snapshot?: MasterySnapshot | AssistantInventorySnapshot | null,
        hideFounders = false,
      ) {
        guardHostCall();
        markDomainHelper('mastery.summary');
        const resolvedItems =
          items !== undefined
            ? mapArrayPlain(items, toMasteryItemFromInput)
            : (markDataset('catalog'), mapArrayPlain(ctx.catalog, toMasteryItemFromInput));
        const resolvedSnapshot =
          arguments.length >= 2
            ? toMasterySnapshotFromInput(snapshot)
            : (markDataset('collection'), toMasterySnapshotFromInput(ctx.inventory));
        return deepCloneValue(masterySummary(resolvedItems, resolvedSnapshot, hideFounders));
      },
    },
    archon: {
      archonOverview(snapshot?: ShardSnapshot | AssistantInventorySnapshot | null) {
        guardHostCall();
        markDomainHelper('archon.archonOverview');
        const resolvedSnapshot =
          arguments.length >= 1
            ? toShardSnapshotFromInput(snapshot)
            : (markDataset('collection'), toShardSnapshotFromInput(ctx.inventory));
        return deepCloneValue(archonOverview(resolvedSnapshot));
      },
    },
    mining: {
      buildMiningPlan(
        catalog?: DemandCatalog | Partial<MiningPlannerOptions> | null,
        snapshot?: DemandSnapshot | AssistantInventorySnapshot | null,
        items?: ReadonlyMap<string, MiningPlannerItem> | readonly MiningPlannerItem[],
        options?: Partial<MiningPlannerOptions>,
      ): MiningPlanResult {
        guardHostCall();
        markDomainHelper('mining.buildMiningPlan');

        let resolvedCatalog: DemandCatalog | null;
        let optionsInput: Partial<MiningPlannerOptions> | undefined = options;
        if (catalog === undefined) {
          markDataset('demandCatalog');
          resolvedCatalog = ctx.demandCatalog ?? null;
        } else if (catalog === null || isDemandCatalog(catalog)) {
          resolvedCatalog = catalog;
        } else {
          markDataset('demandCatalog');
          resolvedCatalog = ctx.demandCatalog ?? null;
          optionsInput = catalog;
        }

        const mergedOptions: MiningPlannerOptions = {
          scope: optionsInput?.scope ?? 'unmastered_all',
          mrEligibleOnly: optionsInput?.mrEligibleOnly ?? false,
          expandRefined: optionsInput?.expandRefined ?? true,
          hideFounders: optionsInput?.hideFounders ?? true,
        };

        if (!resolvedCatalog) {
          return createEmptyMiningPlan(mergedOptions.scope);
        }

        const resolvedSnapshot =
          arguments.length >= 2 && (catalog === null || isDemandCatalog(catalog))
            ? toDemandSnapshotFromInput(snapshot)
            : (markDataset('collection'), toDemandSnapshotFromInput(ctx.inventory));

        let resolvedItemsMap: ReadonlyMap<string, MiningPlannerItem>;
        if (items instanceof Map) {
          resolvedItemsMap = items;
        } else if (Array.isArray(items)) {
          const map = new Map<string, MiningPlannerItem>();
          for (let i = 0; i < items.length; i += 1) {
            const it = items[i];
            if (it && typeof it.id === 'string') map.set(it.id, it);
          }
          resolvedItemsMap = map;
        } else {
          markDataset('catalog');
          resolvedItemsMap = new Map(
            ctx.catalog.map(c => [
              c.id,
              {
                id: c.id,
                name: c.name,
                zh: cleanZh(c.zh),
                category: c.category,
                maxRank: c.maxRank,
                xpPerRank: c.xpPerRank,
                masteryReq: c.masteryReq,
                prime: c.prime,
              },
            ]),
          );
        }

        return deepCloneValue(
          buildMiningPlan(resolvedCatalog, resolvedSnapshot, resolvedItemsMap, mergedOptions),
        );
      },
    },
  };

  const batchQuotes = async (slugs: string[]): Promise<Record<string, unknown>> => {
    guardHostCall();
    if (!Array.isArray(slugs)) {
      throw new TypeError('tenno.market.batchQuotes expects an array of slug strings');
    }

    const normalized: string[] = [];
    const callSet = new Set<string>();
    for (const raw of slugs) {
      if (typeof raw !== 'string') continue;
      const clean = raw.trim().toLowerCase();
      if (!clean || callSet.has(clean)) continue;
      callSet.add(clean);
      normalized.push(clean);
    }

    const projectedTotal = new Set([...requestedMarketSlugs, ...normalized]).size;
    if (normalized.length > maxMarketSlugs || projectedTotal > maxMarketSlugs) {
      throw new RangeError(
        `Market batch quote cap exceeded: requested ${projectedTotal} unique slugs (max ${maxMarketSlugs} per execution)`,
      );
    }
    for (const s of normalized) {
      requestedMarketSlugs.add(s);
    }

    if (normalized.length === 0) {
      return {};
    }

    const uncached = normalized.filter(slug => !marketQuoteCache.has(slug));
    if (uncached.length === 0) {
      const cachedOut: Record<string, unknown> = {};
      for (const slug of normalized) {
        cachedOut[slug] = marketQuoteCache.get(slug);
      }
      return deepCloneValue(cachedOut);
    }
    if (liveMarketBatchCalls >= maxMarketBatchCalls) {
      throw new RangeError(
        `Market batch quote call cap exceeded (max ${maxMarketBatchCalls} live calls per execution)`,
      );
    }
    liveMarketBatchCalls += 1;

    const rpcStart = nowPerfMs();
    try {
      let fetched: Record<string, unknown>;
      if (hooks.batchMarketQuotes) {
        fetched = await hooks.batchMarketQuotes(uncached);
      } else {
        markDataset('marketPrices');
        fetched = {};
        for (const slug of uncached) {
          const unitPrice = ctx.marketPrices?.[slug] ?? null;
          fetched[slug] = { slug, unitPrice };
        }
      }
      for (const slug of uncached) {
        marketQuoteCache.set(slug, fetched[slug] ?? { slug, unitPrice: null });
      }
      const payload: Record<string, unknown> = {};
      for (const slug of normalized) {
        payload[slug] = marketQuoteCache.get(slug);
      }
      const rpcDuration = Math.max(0, nowPerfMs() - rpcStart);
      hooks.onRpcWaitDelta?.(rpcDuration);
      rpcCalls.push({
        method: 'market.batchQuotes',
        durationMs: Math.round(rpcDuration * 100) / 100,
        ok: true,
        detail: `${uncached.length} slug(s)`,
      });
      return deepCloneValue(payload);
    } catch (err) {
      const rpcDuration = Math.max(0, nowPerfMs() - rpcStart);
      hooks.onRpcWaitDelta?.(rpcDuration);
      rpcCalls.push({
        method: 'market.batchQuotes',
        durationMs: Math.round(rpcDuration * 100) / 100,
        ok: false,
        detail: err instanceof Error ? err.message : String(err),
      });
      throw err;
    }
  };

  const renderWidget = (spec: SandboxWidgetInput): WidgetSandboxSpec => {
    guardHostCall();
    if (!spec || typeof spec !== 'object') {
      throw new TypeError('tenno.ui.renderWidget requires a specification object');
    }
    if (emittedWidgets.length >= maxWidgets) {
      throw new RangeError(`Maximum ${maxWidgets} widgets per sandbox execution exceeded`);
    }
    const titleZh = typeof spec.titleZh === 'string' ? spec.titleZh.trim() : '';
    const titleEn = typeof spec.titleEn === 'string' ? spec.titleEn.trim() : '';
    const html = typeof spec.html === 'string' ? spec.html : '';
    if (!titleZh || !titleEn) {
      throw new TypeError('WidgetSandboxSpec requires non-empty titleZh and titleEn');
    }
    if (!html.trim()) {
      throw new TypeError('WidgetSandboxSpec requires non-empty html');
    }
    if (html.length > MAX_WIDGET_HTML_CHARS) {
      throw new RangeError('WidgetSandboxSpec html exceeds size limit');
    }

    const widgetId =
      typeof spec.id === 'string' && spec.id.trim()
        ? spec.id.trim()
        : `ordis-widget-${emittedWidgets.length + 1}`;

    const validated: WidgetSandboxSpec = {
      id: widgetId,
      titleZh,
      titleEn,
      ...(typeof spec.subtitleZh === 'string' && spec.subtitleZh.trim()
        ? { subtitleZh: spec.subtitleZh.trim() }
        : {}),
      ...(typeof spec.subtitleEn === 'string' && spec.subtitleEn.trim()
        ? { subtitleEn: spec.subtitleEn.trim() }
        : {}),
      html,
      ...(typeof spec.css === 'string' ? { css: spec.css } : {}),
      ...(spec.initialData !== undefined ? { initialData: deepCloneValue(spec.initialData) } : {}),
      ...(typeof spec.preferredHeight === 'number' && Number.isFinite(spec.preferredHeight)
        ? { preferredHeight: Math.max(120, Math.min(1200, Math.round(spec.preferredHeight))) }
        : {}),
      ...(typeof spec.sourceToolName === 'string' ? { sourceToolName: spec.sourceToolName } : {}),
      ...(typeof spec.sourceCode === 'string' ? { sourceCode: spec.sourceCode } : {}),
      ...(typeof spec.verified === 'boolean' ? { verified: spec.verified } : {}),
    };

    emittedWidgets.push(validated);
    return deepCloneValue(validated);
  };

  const stageAction = (action: StagedUiOrAppAction): StagedUiOrAppAction => {
    guardHostCall();
    if (!action || typeof action !== 'object') {
      throw new TypeError('tenno.actions.stage requires an action object');
    }
    if (stagedActions.length >= maxStagedActions) {
      throw new RangeError(
        `Maximum ${maxStagedActions} staged actions per sandbox execution exceeded`,
      );
    }
    const actionId = typeof action.actionId === 'string' ? action.actionId.trim() : '';
    const labelZh = typeof action.labelZh === 'string' ? action.labelZh.trim() : '';
    const labelEn = typeof action.labelEn === 'string' ? action.labelEn.trim() : '';
    if (!actionId || !labelZh || !labelEn) {
      throw new TypeError('StagedUiOrAppAction requires non-empty actionId, labelZh, and labelEn');
    }
    if (!VALID_RISK_TIERS.has(action.riskTier)) {
      throw new TypeError(`Invalid staged action riskTier: ${String(action.riskTier)}`);
    }
    if (
      !action.payload ||
      typeof action.payload !== 'object' ||
      Array.isArray(action.payload)
    ) {
      throw new TypeError('StagedUiOrAppAction payload must be a plain object');
    }

    const validated: StagedUiOrAppAction = {
      actionId,
      labelZh,
      labelEn,
      riskTier: action.riskTier,
      payload: deepCloneValue(action.payload),
      ...(typeof action.expectedStateRev === 'number' && Number.isFinite(action.expectedStateRev)
        ? { expectedStateRev: Math.trunc(action.expectedStateRev) }
        : {}),
    };

    stagedActions.push(validated);
    return deepCloneValue(validated);
  };

  const appendLog = (level: SandboxLogEntry['level'], values: readonly unknown[]) => {
    guardHostCall();
    if (logs.length >= MAX_SANDBOX_LOG_ENTRIES) return;
    logs.push({
      level,
      message: formatSandboxLogArgs(values),
    });
  };

  const recordRpcCall = (record: SandboxRpcCallRecord) => {
    rpcCalls.push({ ...record });
  };

  const getTraceSnapshot = (timing: {
    executedCode: string;
    cpuDurationMs: number;
    totalDurationMs: number;
  }): SandboxAuditTrace => ({
    executedCode: timing.executedCode,
    cpuDurationMs: Math.max(0, Math.round(timing.cpuDurationMs * 100) / 100),
    totalDurationMs: Math.max(0, Math.round(timing.totalDurationMs * 100) / 100),
    datasetsRead: [...datasetsReadSet],
    domainHelpersUsed: [...domainHelpersSet],
    rpcCalls: deepCloneValue(rpcCalls),
    logs: deepCloneValue(logs),
    emittedWidgets: deepCloneValue(emittedWidgets),
    stagedActions: deepCloneValue(stagedActions),
  });

  const tenno: TennoSandboxSdk = {
    sdkVersion: ORDIS_AGENT_NATIVE_SDK_VERSION,
    datasets,
    accountSummary,
    resolveItem,
    searchCatalog,
    domain,
    market: {
      batchQuotes,
    },
    ui: {
      renderWidget,
    },
    actions: {
      stage: stageAction,
    },
  };

  return {
    tenno,
    appendLog,
    recordRpcCall,
    getTraceSnapshot,
  };
}
