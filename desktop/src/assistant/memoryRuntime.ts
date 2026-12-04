/**
 * Runtime persistence & cross-window synchronization for Ordis Long-Term Memory,
 * Post-Turn Automatic Consolidation, Auto-Learn preferences, and Stateful Emotion Engine
 * (SQLite via Tauri in desktop mode, localStorage fallback in browser).
 */
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from '../api.ts';
import {
  ASSISTANT_SAVED_KEY_SENTINEL,
  buildProfileKeySentinel,
  isLoopbackBaseUrl,
  type AssistantConfig,
} from '../assistantConfigModel.ts';
import type {
  MultilingualMirrorSource,
  MultilingualModelStatus,
} from '../desktopEnvironmentModel.ts';
import {
  applyEmotionEvent,
  clampAffinity,
  clampEnergy,
  clampValence,
  defaultOrdisEmotionState,
  normalizeEmotionMood,
  normalizeGlitchIntensity,
  type OrdisEmotionEvent,
  type OrdisEmotionState,
} from '../ordisEmotionModel.ts';
import type { WikiLanguage } from '../wiki.ts';
import type {
  HabitWorkflowActionSample,
  LocalHabitProfile,
  ProceduralHabitSignal,
} from './habitProfilerModel.ts';
import {
  consolidateMemoryCandidates,
  containsSensitiveSecret,
  createMemoryEntryId,
  extractCoreMemorySlotMarker,
  extractMemoryEntitiesAndRelations,
  extractTurnMemoryCandidates,
  guardExternalConsolidationOps,
  inferTopicKeyFromContent,
  isAutoMemorySource,
  isCoreMemoryTopicKey,
  isMemoryEntryExpired,
  isProtectedFromAutoConsolidation,
  normalizeMemoryCategory,
  normalizeMemoryConfidence,
  normalizeMemoryContent,
  normalizeMemoryImportance,
  normalizeMemoryRecallCount,
  normalizeMemorySeenCount,
  normalizeMemoryTopicKey,
  normalizeMemoryType,
  parseMemoryEntitiesJson,
  parseMemoryRelationsJson,
  pruneStaleAutoMemories,
  rankMemoriesHybridLocal,
  serializeMemoryEntitiesJson,
  serializeMemoryRelationsJson,
  type MemoryConsolidationOp,
  type MemoryRelationEdge,
  type OrdisEpisodeEntry,
  type OrdisEpisodeKind,
  type OrdisMemoryCategory,
  type OrdisMemoryEntry,
  type OrdisMemoryType,
} from './memoryModel.ts';
import {
  buildDeterministicSleepTimeReflection,
  buildSleepTimeReflectionPrompt,
  parseSleepTimeReflectionJson,
  type OrbiterShipLogBrief,
  type SleepTimeReflectionStats,
} from './memoryReflectionModel.ts';
import {
  LOCAL_EMBED_DIM,
  LOCAL_EMBED_MODEL_ID,
  isValidEmbeddingVector,
  normalizeVector,
  rankEpisodesHybridLocal,
  type HybridMatchSource,
} from './semanticVectorModel.ts';

export const ORDIS_MEMORY_UPDATED_EVENT = 'tennoledger-ordis-memory-updated';
export const NATIVE_ORDIS_MEMORY_UPDATED_EVENT = 'ordis-memory-updated';
export const ORDIS_EMOTION_UPDATED_EVENT = 'tennoledger-ordis-emotion-updated';
export const NATIVE_ORDIS_EMOTION_UPDATED_EVENT = 'ordis-emotion-updated';
export const ORDIS_AUTO_LEARN_UPDATED_EVENT = 'tennoledger-ordis-auto-learn-updated';

const MEMORY_STORAGE_PREFIX = 'tennoledger.ordis-memories.v1';
const MEMORY_META_STORAGE_PREFIX = 'tennoledger.ordis-memory-meta.v1';
const EPISODE_STORAGE_PREFIX = 'tennoledger.ordis-episodes.v1';
const SHIPLOG_STORAGE_PREFIX = 'tennoledger.ordis-shiplog.v1';
const AUTO_SLEEP_REFLECT_STORAGE_PREFIX = 'tennoledger.ordis-auto-sleep-reflect.v1';
const WORKFLOW_ACTIONS_STORAGE_PREFIX = 'tennoledger.ordis-workflow-actions.v1';
const AUTO_LEARN_STORAGE_PREFIX = 'tennoledger.ordis-auto-learn.v1';
const RECENT_QUERIES_STORAGE_PREFIX = 'tennoledger.ordis-recent-queries.v1';
const EMOTION_STORAGE_PREFIX = 'tennoledger.ordis-emotion.v1';
const MAX_LOCAL_MEMORIES = 200;
const MAX_LOCAL_EPISODES = 500;
const DEFAULT_MAX_AUTO_PRUNE_CAP = 80;
const MAX_RECENT_QUERIES = 24;

const emotionEventQueues = new Map<string, Promise<void>>();

export type OrdisMemorySearchHit = {
  record: OrdisMemoryEntry;
  hybridScore: number;
  lexicalRank: number | null;
  vectorScore: number;
  matchSource: HybridMatchSource;
};

export type OrdisEpisodeSearchHit = {
  episode: OrdisEpisodeEntry;
  hybridScore: number;
  vectorScore: number;
  matchSource: HybridMatchSource;
};

export type OrdisEmbeddingRuntimeConfig = {
  config: AssistantConfig;
  profileId?: string;
  hasSavedKey: boolean;
  inlineApiKey?: string;
};

export type OrdisSleepReflectionResult = {
  applied: MemoryConsolidationOp[];
  prunedIds: string[];
  shipLog: OrbiterShipLogBrief;
  stats: SleepTimeReflectionStats;
  addedCount: number;
  updatedCount: number;
  supersededCount: number;
  prunedCount: number;
};

type StoredMemoryMeta = {
  topicKey?: string;
  confidence?: number;
  seenCount?: number;
};

function scopeKey(prefix: string, accountScope?: string | null): string {
  const clean = (accountScope ?? '').trim() || 'default';
  return `${prefix}:${clean}`;
}

function broadcastWindow(eventName: string, detail?: unknown): void {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  }
}

const MEMORY_META_MIGRATED_PREFIX = 'tennoledger.ordis-memory-meta-migrated.v2';
const migratedMetaScopesInSession = new Set<string>();

function readMemoryMetaMap(accountScope?: string | null): Record<string, StoredMemoryMeta> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(scopeKey(MEMORY_META_STORAGE_PREFIX, accountScope));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, StoredMemoryMeta>;
  } catch {
    return {};
  }
}

function clearLegacyMemoryMetaMap(accountScope?: string | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(scopeKey(MEMORY_META_STORAGE_PREFIX, accountScope));
    localStorage.setItem(scopeKey(MEMORY_META_MIGRATED_PREFIX, accountScope), '1');
  } catch {
    // ignore storage errors
  }
}

function isLegacyMetaMigrated(accountScope?: string | null): boolean {
  const key = scopeKey(MEMORY_META_MIGRATED_PREFIX, accountScope);
  if (migratedMetaScopesInSession.has(key)) return true;
  if (typeof localStorage === 'undefined') return true;
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeMemoryMetaMap(
  accountScope: string | null | undefined,
  metaMap: Record<string, StoredMemoryMeta>,
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      scopeKey(MEMORY_META_STORAGE_PREFIX, accountScope),
      JSON.stringify(metaMap),
    );
  } catch {
    // ignore storage quota errors
  }
}

function pruneOrphanedMemoryMeta(
  accountScope: string | null | undefined,
  liveEntries: readonly OrdisMemoryEntry[],
): void {
  const metaMap = readMemoryMetaMap(accountScope);
  const existingKeys = Object.keys(metaMap);
  if (existingKeys.length === 0) return;
  const liveIds = new Set(liveEntries.map(e => e.id));
  let removed = false;
  for (const id of existingKeys) {
    if (!liveIds.has(id)) {
      delete metaMap[id];
      removed = true;
    }
  }
  if (removed) {
    writeMemoryMetaMap(accountScope, metaMap);
  }
}

function hydrateEntryMeta(
  entry: OrdisMemoryEntry,
  metaMap: Record<string, StoredMemoryMeta>,
): OrdisMemoryEntry {
  const meta = metaMap[entry.id];
  const topicKey =
    normalizeMemoryTopicKey(entry.topicKey ?? meta?.topicKey) ??
    inferTopicKeyFromContent(entry.content, entry.category);
  const confidence =
    entry.confidence !== undefined
      ? normalizeMemoryConfidence(entry.confidence)
      : meta?.confidence !== undefined
        ? normalizeMemoryConfidence(meta.confidence)
        : undefined;
  const seenCount =
    entry.seenCount !== undefined
      ? normalizeMemorySeenCount(entry.seenCount)
      : meta?.seenCount !== undefined
        ? normalizeMemorySeenCount(meta.seenCount)
        : undefined;

  return {
    ...entry,
    ...(topicKey ? { topicKey } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(seenCount !== undefined ? { seenCount } : {}),
  };
}

export function getOrdisAutoLearnEnabled(accountScope?: string | null): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    const raw = localStorage.getItem(scopeKey(AUTO_LEARN_STORAGE_PREFIX, accountScope));
    if (raw === null) return true;
    return raw !== 'false' && raw !== '0';
  } catch {
    return true;
  }
}

export function setOrdisAutoLearnEnabled(
  accountScope: string | null | undefined,
  enabled: boolean,
): boolean {
  const next = Boolean(enabled);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(
        scopeKey(AUTO_LEARN_STORAGE_PREFIX, accountScope),
        next ? 'true' : 'false',
      );
    } catch {
      // ignore storage errors
    }
  }
  broadcastWindow(ORDIS_AUTO_LEARN_UPDATED_EVENT, {
    accountScope: (accountScope ?? '').trim() || 'default',
    enabled: next,
  });
  return next;
}

export function listOrdisRecentQueries(accountScope?: string | null): string[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(scopeKey(RECENT_QUERIES_STORAGE_PREFIX, accountScope));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === 'string')
      .map(s => s.trim())
      .filter(s => s.length >= 2 && !containsSensitiveSecret(s))
      .slice(0, MAX_RECENT_QUERIES);
  } catch {
    return [];
  }
}

export function recordOrdisRecentQuery(
  accountScope: string | null | undefined,
  query: string,
): void {
  if (typeof localStorage === 'undefined') return;
  const clean = normalizeMemoryContent(query).slice(0, 140);
  if (clean.length < 2 || containsSensitiveSecret(clean)) return;
  try {
    const prev = listOrdisRecentQueries(accountScope);
    const next = [clean, ...prev.filter(item => item !== clean)].slice(0, MAX_RECENT_QUERIES);
    localStorage.setItem(
      scopeKey(RECENT_QUERIES_STORAGE_PREFIX, accountScope),
      JSON.stringify(next),
    );
  } catch {
    // ignore storage errors
  }
}

export function listOrdisWorkflowActions(accountScope?: string | null): HabitWorkflowActionSample[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(scopeKey(WORKFLOW_ACTIONS_STORAGE_PREFIX, accountScope));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
      .map(rec => ({
        action: typeof rec.action === 'string' ? rec.action.trim().slice(0, 48) : '',
        count:
          typeof rec.count === 'number' && Number.isFinite(rec.count)
            ? Math.max(1, Math.min(999, Math.round(rec.count)))
            : 1,
      }))
      .filter(item => item.action.length > 0);
  } catch {
    return [];
  }
}

export function recordOrdisWorkflowActions(
  accountScope: string | null | undefined,
  samples: readonly HabitWorkflowActionSample[],
): void {
  if (typeof localStorage === 'undefined' || !Array.isArray(samples) || samples.length === 0) {
    return;
  }
  try {
    const map = new Map<string, number>();
    for (const existing of listOrdisWorkflowActions(accountScope)) {
      map.set(existing.action, existing.count ?? 1);
    }
    for (const sample of samples) {
      const act = typeof sample.action === 'string' ? sample.action.trim().slice(0, 48) : '';
      if (!act) continue;
      const inc =
        typeof sample.count === 'number' && Number.isFinite(sample.count)
          ? Math.max(1, Math.round(sample.count))
          : 1;
      map.set(act, Math.min(999, (map.get(act) ?? 0) + inc));
    }
    const next = [...map.entries()]
      .map(([action, count]) => ({ action, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 24);
    localStorage.setItem(
      scopeKey(WORKFLOW_ACTIONS_STORAGE_PREFIX, accountScope),
      JSON.stringify(next),
    );
  } catch {
    // ignore storage errors
  }
}

export function getLastAutoSleepReflectionAt(accountScope?: string | null): number {
  if (typeof localStorage === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(scopeKey(AUTO_SLEEP_REFLECT_STORAGE_PREFIX, accountScope));
    if (!raw) return 0;
    const ts = Number(raw);
    return Number.isFinite(ts) && ts > 0 ? ts : 0;
  } catch {
    return 0;
  }
}

export function setLastAutoSleepReflectionAt(
  accountScope: string | null | undefined,
  tsMs: number,
): void {
  if (typeof localStorage === 'undefined' || !Number.isFinite(tsMs) || tsMs <= 0) return;
  try {
    localStorage.setItem(
      scopeKey(AUTO_SLEEP_REFLECT_STORAGE_PREFIX, accountScope),
      String(Math.round(tsMs)),
    );
  } catch {
    // ignore storage errors
  }
}

function defaultMultilingualModelStatus(): MultilingualModelStatus {
  return {
    installed: false,
    activeModelId: LOCAL_EMBED_MODEL_ID,
    modelName: 'potion-multilingual-128M',
    dimensions: LOCAL_EMBED_DIM,
    totalBytes: 0,
    downloading: false,
    progressPct: 0,
    error: null,
  };
}

function sanitizeMultilingualStatus(raw: unknown): MultilingualModelStatus {
  const fallback = defaultMultilingualModelStatus();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback;
  const rec = raw as Record<string, unknown>;
  const installed = Boolean(rec.installed);
  return {
    installed,
    activeModelId:
      typeof rec.activeModelId === 'string' && rec.activeModelId.trim()
        ? rec.activeModelId.trim()
        : installed
          ? 'potion-multilingual-128M'
          : fallback.activeModelId,
    modelName:
      typeof rec.modelName === 'string' && rec.modelName.trim()
        ? rec.modelName.trim()
        : fallback.modelName,
    dimensions:
      typeof rec.dimensions === 'number' && Number.isFinite(rec.dimensions) && rec.dimensions > 0
        ? Math.round(rec.dimensions)
        : fallback.dimensions,
    totalBytes:
      typeof rec.totalBytes === 'number' && Number.isFinite(rec.totalBytes) && rec.totalBytes >= 0
        ? Math.round(rec.totalBytes)
        : 0,
    downloading: Boolean(rec.downloading),
    progressPct:
      typeof rec.progressPct === 'number' && Number.isFinite(rec.progressPct)
        ? Math.max(0, Math.min(100, Math.round(rec.progressPct * 10) / 10))
        : 0,
    error: typeof rec.error === 'string' && rec.error.trim() ? rec.error.trim() : null,
  };
}

export async function getMultilingualModelStatus(): Promise<MultilingualModelStatus> {
  if (!native) {
    return defaultMultilingualModelStatus();
  }
  try {
    const status = await invoke<unknown>('ordis_multilingual_model_status');
    return sanitizeMultilingualStatus(status);
  } catch {
    return defaultMultilingualModelStatus();
  }
}

export async function downloadMultilingualModel(
  mirror: MultilingualMirrorSource = 'hf_mirror',
): Promise<MultilingualModelStatus> {
  if (!native) {
    return {
      ...defaultMultilingualModelStatus(),
      error: 'Multilingual neural model download requires TennoLedger desktop runtime.',
    };
  }
  const status = await invoke<unknown>('ordis_multilingual_model_download', { mirror });
  return sanitizeMultilingualStatus(status);
}

export async function removeMultilingualModel(): Promise<MultilingualModelStatus> {
  if (!native) {
    return defaultMultilingualModelStatus();
  }
  const status = await invoke<unknown>('ordis_multilingual_model_remove');
  return sanitizeMultilingualStatus(status);
}

export function normalizeRawMemory(
  raw: Record<string, unknown>,
  metaMap: Record<string, StoredMemoryMeta> = {},
  allowGeneratedId = false,
): OrdisMemoryEntry | null {
  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : allowGeneratedId
        ? createMemoryEntryId()
        : '';
  const content = normalizeMemoryContent(typeof raw.content === 'string' ? raw.content : '');
  if (!id || !content) return null;
  const category = normalizeMemoryCategory(raw.category);

  const hasExplicitEntities = raw.entities !== undefined || raw.entitiesJson !== undefined;
  const hasExplicitRelations = raw.relations !== undefined || raw.relationsJson !== undefined;
  const fallbackGraph =
    !hasExplicitEntities || !hasExplicitRelations
      ? extractMemoryEntitiesAndRelations(content, category)
      : null;

  const entities = hasExplicitEntities
    ? parseMemoryEntitiesJson(raw.entities ?? raw.entitiesJson)
    : (fallbackGraph?.entities ?? []);
  const relations = hasExplicitRelations
    ? parseMemoryRelationsJson(raw.relations ?? raw.relationsJson)
    : (fallbackGraph?.relations ?? []);

  const base: OrdisMemoryEntry = {
    id,
    accountScope: typeof raw.accountScope === 'string' ? raw.accountScope : undefined,
    category,
    content,
    importance: normalizeMemoryImportance(raw.importance),
    pinned: Boolean(raw.pinned),
    source: typeof raw.source === 'string' && raw.source ? raw.source : 'manual',
    ...(typeof raw.topicKey === 'string' && raw.topicKey.trim()
      ? { topicKey: normalizeMemoryTopicKey(raw.topicKey) }
      : {}),
    ...(typeof raw.confidence === 'number' && Number.isFinite(raw.confidence)
      ? { confidence: normalizeMemoryConfidence(raw.confidence) }
      : {}),
    ...(typeof raw.seenCount === 'number' && Number.isFinite(raw.seenCount)
      ? { seenCount: normalizeMemorySeenCount(raw.seenCount) }
      : {}),
    ...(typeof raw.memoryType === 'string' && raw.memoryType.trim()
      ? { memoryType: normalizeMemoryType(raw.memoryType) }
      : {}),
    ...(typeof raw.validUntilMs === 'number' && Number.isFinite(raw.validUntilMs)
      ? { validUntilMs: raw.validUntilMs }
      : {}),
    ...(typeof raw.supersededBy === 'string' && raw.supersededBy.trim()
      ? { supersededBy: raw.supersededBy.trim() }
      : {}),
    ...(typeof raw.recallCount === 'number' && Number.isFinite(raw.recallCount)
      ? { recallCount: normalizeMemoryRecallCount(raw.recallCount) }
      : {}),
    entities,
    relations,
    createdAtMs: typeof raw.createdAtMs === 'number' ? raw.createdAtMs : Date.now(),
    updatedAtMs: typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : Date.now(),
    lastUsedAtMs: typeof raw.lastUsedAtMs === 'number' ? raw.lastUsedAtMs : Date.now(),
  };
  return hydrateEntryMeta(base, metaMap);
}

function readLocalMemories(accountScope?: string | null): OrdisMemoryEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(scopeKey(MEMORY_STORAGE_PREFIX, accountScope));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const metaMap = readMemoryMetaMap(accountScope);
    return parsed
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .map(r => normalizeRawMemory(r, metaMap, true))
      .filter((e): e is OrdisMemoryEntry => e !== null && e.content.length > 0);
  } catch {
    return [];
  }
}

function writeLocalMemories(accountScope: string | null | undefined, items: OrdisMemoryEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(scopeKey(MEMORY_STORAGE_PREFIX, accountScope), JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

function sortMemories(entries: OrdisMemoryEntry[]): OrdisMemoryEntry[] {
  return [...entries].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (b.importance !== a.importance) return b.importance - a.importance;
    return b.updatedAtMs - a.updatedAtMs;
  });
}

function fromRustMemoryRecord(
  raw: Record<string, unknown>,
  metaMap: Record<string, StoredMemoryMeta>,
): OrdisMemoryEntry | null {
  return normalizeRawMemory(raw, metaMap, false);
}

async function migrateLegacyMetaToSqliteOnce(
  accountScope: string | null | undefined,
  rawRows: readonly Record<string, unknown>[],
  legacyMetaMap: Record<string, StoredMemoryMeta>,
): Promise<void> {
  const migKey = scopeKey(MEMORY_META_MIGRATED_PREFIX, accountScope);
  if (migratedMetaScopesInSession.has(migKey)) return;
  migratedMetaScopesInSession.add(migKey);
  const legacyKeys = Object.keys(legacyMetaMap);
  if (legacyKeys.length === 0) {
    clearLegacyMemoryMetaMap(accountScope);
    return;
  }
  let failed = false;
  for (const raw of rawRows) {
    const id = typeof raw.id === 'string' ? raw.id : '';
    const meta = id ? legacyMetaMap[id] : undefined;
    if (!meta) continue;
    const needsTopic = !raw.topicKey && Boolean(meta.topicKey);
    const needsConf = raw.confidence === undefined && meta.confidence !== undefined;
    const needsSeen = raw.seenCount === undefined && meta.seenCount !== undefined;
    if (!needsTopic && !needsConf && !needsSeen) continue;
    try {
      await invoke('assistant_memory_upsert', {
        scope: accountScope ?? null,
        memory: {
          id,
          category: normalizeMemoryCategory(raw.category),
          content: normalizeMemoryContent(typeof raw.content === 'string' ? raw.content : ''),
          importance: normalizeMemoryImportance(raw.importance),
          pinned: Boolean(raw.pinned),
          source: typeof raw.source === 'string' ? raw.source : 'manual',
          topicKey: normalizeMemoryTopicKey(
            typeof raw.topicKey === 'string' ? raw.topicKey : meta.topicKey,
          ) ?? null,
          confidence:
            typeof raw.confidence === 'number'
              ? normalizeMemoryConfidence(raw.confidence)
              : meta.confidence !== undefined
                ? normalizeMemoryConfidence(meta.confidence)
                : null,
          seenCount:
            typeof raw.seenCount === 'number'
              ? normalizeMemorySeenCount(raw.seenCount)
              : meta.seenCount !== undefined
                ? normalizeMemorySeenCount(meta.seenCount)
                : null,
          createdAtMs: typeof raw.createdAtMs === 'number' ? raw.createdAtMs : Date.now(),
          updatedAtMs: typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : Date.now(),
          lastUsedAtMs: typeof raw.lastUsedAtMs === 'number' ? raw.lastUsedAtMs : Date.now(),
        },
      });
    } catch {
      failed = true;
    }
  }
  if (failed) {
    migratedMetaScopesInSession.delete(migKey);
    return;
  }
  clearLegacyMemoryMetaMap(accountScope);
}

export async function listOrdisMemories(options: {
  accountScope?: string | null;
  limit?: number;
  query?: string;
  includeExpired?: boolean;
}): Promise<OrdisMemoryEntry[]> {
  const limit = Math.max(1, Math.min(200, options.limit ?? 100));
  const query = options.query?.trim() || undefined;
  const includeExpired = Boolean(options.includeExpired);
  const nowMs = Date.now();

  if (native) {
    try {
      const rows = await invoke<Record<string, unknown>[]>('assistant_memory_list', {
        scope: options.accountScope ?? null,
        limit,
        query: query ?? null,
      });
      const safeRows = Array.isArray(rows) ? rows : [];
      const legacyMetaMap = isLegacyMetaMigrated(options.accountScope)
        ? {}
        : readMemoryMetaMap(options.accountScope);
      if (!query && !isLegacyMetaMigrated(options.accountScope)) {
        void migrateLegacyMetaToSqliteOnce(options.accountScope, safeRows, legacyMetaMap).catch(() => {});
      }
      const normalized = safeRows
        .map(row => fromRustMemoryRecord(row, legacyMetaMap))
        .filter((x): x is OrdisMemoryEntry => x !== null);
      if (!query && limit >= 100) {
        writeLocalMemories(options.accountScope, normalized);
        pruneOrphanedMemoryMeta(options.accountScope, normalized);
      }
      return includeExpired
        ? normalized
        : normalized.filter(item => !isMemoryEntryExpired(item, nowMs));
    } catch {
      // fall through to local mirror if Tauri command fails
    }
  }

  let items = sortMemories(readLocalMemories(options.accountScope));
  if (!query && limit >= 100) {
    pruneOrphanedMemoryMeta(options.accountScope, items);
  }
  if (!includeExpired) {
    items = items.filter(item => !isMemoryEntryExpired(item, nowMs));
  }
  if (query) {
    const q = query.toLowerCase();
    items = items.filter(
      item =>
        item.content.toLowerCase().includes(q) || item.category.toLowerCase().includes(q),
    );
  }
  return items.slice(0, limit);
}

export async function upsertOrdisMemory(options: {
  accountScope?: string | null;
  id?: string;
  category?: OrdisMemoryCategory | string;
  content: string;
  importance?: number;
  pinned?: boolean;
  source?: string;
  topicKey?: string | null;
  confidence?: number;
  seenCount?: number;
  memoryType?: OrdisMemoryType;
  validUntilMs?: number | null;
  supersededBy?: string | null;
  recallCount?: number;
  entities?: readonly string[];
  relations?: readonly MemoryRelationEdge[];
  entitiesJson?: string;
  relationsJson?: string;
  embeddingConfig?: OrdisEmbeddingRuntimeConfig;
}): Promise<OrdisMemoryEntry> {
  const nowMs = Date.now();
  const coreMarker = extractCoreMemorySlotMarker(options.content);
  const cleanContent = normalizeMemoryContent(coreMarker.content);
  if (!cleanContent) {
    throw new Error('Memory content cannot be empty');
  }
  let existing = readLocalMemories(options.accountScope);
  const prelimCategory = normalizeMemoryCategory(options.category);
  const prelimTopicKey =
    coreMarker.topicKey ??
    (options.topicKey === null
      ? inferTopicKeyFromContent(cleanContent, prelimCategory)
      : normalizeMemoryTopicKey(options.topicKey) ??
        inferTopicKeyFromContent(cleanContent, prelimCategory));
  const normalizedPrelimCoreKey =
    isCoreMemoryTopicKey(prelimTopicKey) && prelimTopicKey
      ? prelimTopicKey.toLowerCase()
      : null;
  if (native && normalizedPrelimCoreKey) {
    existing = await listOrdisMemories({
      accountScope: options.accountScope,
      limit: 200,
      includeExpired: true,
    }).catch(() => existing);
  }
  const existingCoreSlotItem =
    !options.id && normalizedPrelimCoreKey
      ? existing.find(
          e =>
            !isMemoryEntryExpired(e, nowMs) &&
            typeof e.topicKey === 'string' &&
            e.topicKey.toLowerCase() === normalizedPrelimCoreKey,
        )
      : undefined;
  const existingItem = options.id
    ? existing.find(e => e.id === options.id)
    : existingCoreSlotItem;
  const category = normalizeMemoryCategory(options.category ?? existingItem?.category);
  const topicKey =
    coreMarker.topicKey ??
    (options.topicKey === null
      ? inferTopicKeyFromContent(cleanContent, category)
      : normalizeMemoryTopicKey(options.topicKey ?? existingItem?.topicKey) ??
        inferTopicKeyFromContent(cleanContent, category));
  const confidence =
    options.confidence !== undefined
      ? normalizeMemoryConfidence(options.confidence)
      : existingItem?.confidence;
  const seenCount =
    options.seenCount !== undefined
      ? normalizeMemorySeenCount(options.seenCount)
      : existingItem?.seenCount;
  const memoryType = normalizeMemoryType(
    options.memoryType ?? existingItem?.memoryType,
    'semantic',
  );
  const validUntilMs =
    options.validUntilMs !== undefined
      ? options.validUntilMs
      : (existingItem?.validUntilMs ?? null);
  const supersededBy =
    options.supersededBy !== undefined
      ? options.supersededBy
      : (existingItem?.supersededBy ?? null);
  const recallCount =
    options.recallCount !== undefined
      ? normalizeMemoryRecallCount(options.recallCount)
      : normalizeMemoryRecallCount(existingItem?.recallCount, 0);

  const extractedGraph = extractMemoryEntitiesAndRelations(cleanContent, category);
  const entities =
    options.entities !== undefined
      ? parseMemoryEntitiesJson(options.entities)
      : options.entitiesJson !== undefined
        ? parseMemoryEntitiesJson(options.entitiesJson)
        : extractedGraph.entities;
  const relations =
    options.relations !== undefined
      ? parseMemoryRelationsJson(options.relations)
      : options.relationsJson !== undefined
        ? parseMemoryRelationsJson(options.relationsJson)
        : extractedGraph.relations;
  const entitiesJson = serializeMemoryEntitiesJson(entities);
  const relationsJson = serializeMemoryRelationsJson(relations);

  const entry: OrdisMemoryEntry = {
    id: options.id?.trim() || existingCoreSlotItem?.id || createMemoryEntryId(nowMs),
    accountScope: options.accountScope ?? undefined,
    category,
    content: cleanContent,
    importance: normalizeMemoryImportance(options.importance ?? existingItem?.importance),
    pinned: options.pinned !== undefined ? Boolean(options.pinned) : Boolean(existingItem?.pinned),
    source: options.source?.trim() || existingItem?.source || 'manual',
    ...(topicKey ? { topicKey } : {}),
    ...(confidence !== undefined ? { confidence } : {}),
    ...(seenCount !== undefined ? { seenCount } : {}),
    memoryType,
    ...(validUntilMs !== null ? { validUntilMs } : {}),
    ...(supersededBy ? { supersededBy } : {}),
    recallCount,
    entities,
    relations,
    createdAtMs: existingItem?.createdAtMs ?? nowMs,
    updatedAtMs: nowMs,
    lastUsedAtMs: existingItem?.lastUsedAtMs ?? nowMs,
  };

  if (native) {
    await invoke('assistant_memory_upsert', {
      scope: options.accountScope ?? null,
      memory: {
        id: entry.id,
        category: entry.category,
        content: entry.content,
        importance: entry.importance,
        pinned: entry.pinned,
        source: entry.source,
        topicKey: entry.topicKey ?? null,
        confidence: entry.confidence ?? null,
        seenCount: entry.seenCount ?? null,
        memoryType: entry.memoryType ?? 'semantic',
        validUntilMs: entry.validUntilMs ?? null,
        supersededBy: entry.supersededBy ?? null,
        recallCount: entry.recallCount ?? 0,
        entitiesJson,
        relationsJson,
        createdAtMs: entry.createdAtMs,
        updatedAtMs: entry.updatedAtMs,
        lastUsedAtMs: entry.lastUsedAtMs,
      },
    });
  } else {
    const metaMap = readMemoryMetaMap(options.accountScope);
    if (entry.topicKey || entry.confidence !== undefined || entry.seenCount !== undefined) {
      metaMap[entry.id] = {
        ...(entry.topicKey ? { topicKey: entry.topicKey } : {}),
        ...(entry.confidence !== undefined ? { confidence: entry.confidence } : {}),
        ...(entry.seenCount !== undefined ? { seenCount: entry.seenCount } : {}),
      };
      writeMemoryMetaMap(options.accountScope, metaMap);
    } else if (entry.id in metaMap) {
      delete metaMap[entry.id];
      writeMemoryMetaMap(options.accountScope, metaMap);
    }
  }

  const normalizedEntryCoreKey =
    isCoreMemoryTopicKey(entry.topicKey) && entry.topicKey ? entry.topicKey.toLowerCase() : null;
  const filteredExisting = existing.filter(
    e =>
      e.id !== entry.id &&
      !(
        normalizedEntryCoreKey &&
        typeof e.topicKey === 'string' &&
        e.topicKey.toLowerCase() === normalizedEntryCoreKey
      ),
  );
  const next = sortMemories([entry, ...filteredExisting]);
  const pinned = next.filter(e => e.pinned);
  const unpinned = next.filter(e => !e.pinned).slice(0, MAX_LOCAL_MEMORIES);
  const kept = sortMemories([...pinned, ...unpinned]);
  writeLocalMemories(options.accountScope, kept);
  pruneOrphanedMemoryMeta(options.accountScope, kept);

  if (options.embeddingConfig?.config.embeddingMode === 'api_hybrid') {
    await syncRemoteVectorIfEnabled(options.accountScope, entry, options.embeddingConfig);
  }

  broadcastWindow(ORDIS_MEMORY_UPDATED_EVENT, { accountScope: options.accountScope ?? 'default' });
  return entry;
}

export async function supersedeOrdisMemory(options: {
  accountScope?: string | null;
  oldId: string;
  newId: string;
  nowMs?: number;
}): Promise<boolean> {
  const nowMs = options.nowMs ?? Date.now();
  let updated = false;
  let nativeAnswered = false;
  if (native) {
    try {
      updated = await invoke<boolean>('assistant_memory_supersede', {
        scope: options.accountScope ?? null,
        oldId: options.oldId,
        newId: options.newId,
        nowMs,
      });
      nativeAnswered = true;
    } catch {
      // fall through to local mirror
    }
  }

  const existing = readLocalMemories(options.accountScope);
  const idx = existing.findIndex(e => e.id === options.oldId);
  if (idx >= 0) {
    existing[idx] = {
      ...existing[idx],
      validUntilMs: nowMs,
      supersededBy: options.newId,
      updatedAtMs: nowMs,
    };
    writeLocalMemories(options.accountScope, existing);
    if (!nativeAnswered) updated = true;
  }
  if (updated) {
    broadcastWindow(ORDIS_MEMORY_UPDATED_EVENT, { accountScope: options.accountScope ?? 'default' });
  }
  return updated;
}

export async function touchOrdisMemoriesUsed(options: {
  accountScope?: string | null;
  ids: readonly string[];
  nowMs?: number;
}): Promise<number> {
  const cleanIds = [...new Set(options.ids.map(id => id.trim()).filter(Boolean))];
  if (cleanIds.length === 0) return 0;
  const nowMs = options.nowMs ?? Date.now();

  let touched = 0;
  if (native) {
    try {
      touched = await invoke<number>('assistant_memory_touch', {
        scope: options.accountScope ?? null,
        ids: cleanIds,
        nowMs,
      });
    } catch {
      // fall through to local mirror
    }
  }

  const idSet = new Set(cleanIds);
  const existing = readLocalMemories(options.accountScope);
  let localTouched = 0;
  for (let i = 0; i < existing.length; i += 1) {
    if (idSet.has(existing[i].id)) {
      existing[i] = {
        ...existing[i],
        lastUsedAtMs: nowMs,
        recallCount: normalizeMemoryRecallCount((existing[i].recallCount ?? 0) + 1),
      };
      localTouched += 1;
    }
  }
  if (localTouched > 0) {
    writeLocalMemories(options.accountScope, existing);
  }
  return Math.max(touched, localTouched);
}

const VALID_MODEL_ID_RE = /^[A-Za-z0-9._:/-]{1,96}$/;
const localVectorsByScope = new Map<string, Map<string, number[]>>();

function getLocalVectorMap(accountScope?: string | null): Map<string, number[]> {
  const key = scopeKey('vec', accountScope);
  let map = localVectorsByScope.get(key);
  if (!map) {
    map = new Map<string, number[]>();
    localVectorsByScope.set(key, map);
  }
  return map;
}

export async function storeOrdisMemoryVector(options: {
  accountScope?: string | null;
  memoryId: string;
  modelId: string;
  vector: readonly number[];
}): Promise<boolean> {
  const memoryId = options.memoryId.trim();
  const modelId = options.modelId.trim();
  if (!memoryId || !VALID_MODEL_ID_RE.test(modelId) || !isValidEmbeddingVector(options.vector)) {
    return false;
  }
  const normalizedVec = normalizeVector(options.vector);
  getLocalVectorMap(options.accountScope).set(memoryId, normalizedVec);
  if (!native) return true;
  try {
    return await invoke<boolean>('assistant_memory_store_vector', {
      scope: options.accountScope ?? null,
      memoryId,
      modelId,
      vector: normalizedVec,
    });
  } catch {
    return false;
  }
}

export async function fetchRemoteEmbedding(params: {
  config: AssistantConfig;
  profileId?: string;
  hasSavedKey: boolean;
  inlineApiKey?: string;
  input: string;
  timeoutMs?: number;
}): Promise<{ vector: number[]; modelId: string } | null> {
  if (params.config.embeddingMode !== 'api_hybrid') return null;
  const text = normalizeMemoryContent(params.input);
  if (!text) return null;

  const baseUrl = params.config.baseUrl.trim().replace(/\/+$/, '');
  if (!baseUrl) return null;
  if (params.config.protocol === 'anthropic') return null;
  if (
    /(?:^|\/\/|\.)deepseek\.com(?:\/|$)/i.test(baseUrl) ||
    (params.config.presetId === 'deepseek' && !params.config.embeddingModelId?.trim())
  ) {
    return null;
  }

  const modelId =
    params.config.embeddingModelId?.trim() || 'text-embedding-3-small';
  if (!VALID_MODEL_ID_RE.test(modelId)) return null;

  const inline = params.inlineApiKey?.trim() ?? '';
  const resolvedKey = inline
    ? inline
    : params.hasSavedKey && native
      ? params.profileId
        ? buildProfileKeySentinel(params.profileId)
        : ASSISTANT_SAVED_KEY_SENTINEL
      : undefined;

  if (!resolvedKey && params.config.requiresApiKey && !isLoopbackBaseUrl(baseUrl)) {
    return null;
  }

  const url = `${baseUrl}/embeddings`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(resolvedKey ? { Authorization: `Bearer ${resolvedKey}` } : {}),
  };
  const body = JSON.stringify({ model: modelId, input: text });

  try {
    let status = 0;
    let responseText = '';
    if (native) {
      const resp = await invoke<{ status: number; body: string }>('assistant_http_request', {
        request: {
          url,
          method: 'POST',
          headers,
          body,
          timeoutMs: params.timeoutMs ?? 6000,
          proxyMode: params.config.proxyMode ?? 'auto',
          proxyUrl:
            params.config.proxyMode === 'custom' && params.config.proxyUrl?.trim()
              ? params.config.proxyUrl.trim()
              : undefined,
          allowPrivateNetwork: Boolean(params.config.allowPrivateNetwork),
        },
      });
      status = resp.status;
      responseText = resp.body;
    } else if (typeof fetch === 'function') {
      const resp = await fetch(url, {
        method: 'POST',
        headers,
        body,
      });
      status = resp.status;
      responseText = await resp.text();
    } else {
      return null;
    }

    if (status < 200 || status >= 300 || !responseText) return null;
    const parsed = JSON.parse(responseText) as {
      data?: Array<{ embedding?: unknown }>;
      embedding?: unknown;
    };
    const rawVec = parsed?.data?.[0]?.embedding ?? parsed?.embedding;
    if (!isValidEmbeddingVector(rawVec)) return null;
    return {
      vector: normalizeVector(rawVec),
      modelId,
    };
  } catch {
    return null;
  }
}

function normalizeMatchSource(raw: unknown): HybridMatchSource {
  if (raw === 'hybrid' || raw === 'vector' || raw === 'lexical' || raw === 'fallback') {
    return raw;
  }
  return 'fallback';
}

export async function searchOrdisMemoriesHybrid(options: {
  accountScope?: string | null;
  query: string;
  limit?: number;
  includeExpired?: boolean;
  touchRecalled?: boolean;
  embeddingConfig?: OrdisEmbeddingRuntimeConfig;
  nowMs?: number;
}): Promise<OrdisMemorySearchHit[]> {
  const limit = Math.max(1, Math.min(200, options.limit ?? 8));
  const query = options.query.trim();
  const includeExpired = Boolean(options.includeExpired);
  const touchRecalled = Boolean(options.touchRecalled);
  const nowMs = options.nowMs ?? Date.now();

  let remoteQueryVec: number[] | undefined;
  let remoteModelId: string | undefined;
  if (query && options.embeddingConfig?.config.embeddingMode === 'api_hybrid') {
    const remote = await fetchRemoteEmbedding({
      ...options.embeddingConfig,
      input: query,
    }).catch(() => null);
    if (remote) {
      remoteQueryVec = remote.vector;
      remoteModelId = remote.modelId;
    }
  }

  if (native) {
    try {
      const rawHits = await invoke<
        Array<{
          record: Record<string, unknown>;
          hybridScore: number;
          lexicalRank: number | null;
          vectorScore: number;
          matchSource: string;
        }>
      >('assistant_memory_search_hybrid', {
        scope: options.accountScope ?? null,
        query,
        ...(remoteQueryVec ? { queryVector: remoteQueryVec } : {}),
        ...(remoteModelId ? { modelId: remoteModelId } : {}),
        limit,
        includeExpired,
        touchRecalled,
      });
      if (Array.isArray(rawHits)) {
        const legacyMetaMap = isLegacyMetaMigrated(options.accountScope)
          ? {}
          : readMemoryMetaMap(options.accountScope);
        const hits: OrdisMemorySearchHit[] = [];
        for (const h of rawHits) {
          const rec = fromRustMemoryRecord(h.record, legacyMetaMap);
          if (!rec) continue;
          hits.push({
            record: rec,
            hybridScore: typeof h.hybridScore === 'number' ? h.hybridScore : 0,
            lexicalRank: typeof h.lexicalRank === 'number' ? h.lexicalRank : null,
            vectorScore: typeof h.vectorScore === 'number' ? h.vectorScore : 0,
            matchSource: normalizeMatchSource(h.matchSource),
          });
        }
        return hits;
      }
    } catch {
      // fall through to local hybrid ranker
    }
  }

  const allEntries = await listOrdisMemories({
    accountScope: options.accountScope,
    limit: 200,
    includeExpired,
  }).catch(() => readLocalMemories(options.accountScope));

  const localVectors = getLocalVectorMap(options.accountScope);
  const hits = rankMemoriesHybridLocal(allEntries, query, {
    limit,
    includeExpired,
    nowMs,
    ...(remoteQueryVec ? { queryVector: remoteQueryVec } : {}),
    ...(localVectors.size > 0 ? { vectorsById: localVectors } : {}),
  });

  if (touchRecalled && hits.length > 0) {
    const ids = hits.map(h => h.record.id);
    await touchOrdisMemoriesUsed({
      accountScope: options.accountScope,
      ids,
      nowMs,
    }).catch(() => 0);
    for (const hit of hits) {
      hit.record = {
        ...hit.record,
        lastUsedAtMs: nowMs,
        recallCount: normalizeMemoryRecallCount((hit.record.recallCount ?? 0) + 1),
      };
    }
  }

  return hits;
}

export async function deleteOrdisMemory(options: {
  accountScope?: string | null;
  id: string;
}): Promise<boolean> {
  let deleted = false;
  if (native) {
    deleted = await invoke<boolean>('assistant_memory_delete', {
      scope: options.accountScope ?? null,
      id: options.id,
    });
  }
  const existing = readLocalMemories(options.accountScope);
  const filtered = existing.filter(e => e.id !== options.id);
  if (filtered.length !== existing.length) {
    if (!native) deleted = true;
    writeLocalMemories(options.accountScope, filtered);
  }
  const metaMap = readMemoryMetaMap(options.accountScope);
  if (options.id in metaMap) {
    delete metaMap[options.id];
    writeMemoryMetaMap(options.accountScope, metaMap);
  }
  getLocalVectorMap(options.accountScope).delete(options.id);
  if (deleted) {
    broadcastWindow(ORDIS_MEMORY_UPDATED_EVENT, { accountScope: options.accountScope ?? 'default' });
  }
  return deleted;
}

export async function clearOrdisMemories(options: {
  accountScope?: string | null;
}): Promise<number> {
  let count = 0;
  if (native) {
    count = await invoke<number>('assistant_memory_clear', {
      scope: options.accountScope ?? null,
    });
  }
  const existing = readLocalMemories(options.accountScope);
  if (existing.length > 0) {
    count = Math.max(count, existing.length);
    writeLocalMemories(options.accountScope, []);
  }
  writeMemoryMetaMap(options.accountScope, {});
  getLocalVectorMap(options.accountScope).clear();
  broadcastWindow(ORDIS_MEMORY_UPDATED_EVENT, { accountScope: options.accountScope ?? 'default' });
  return count;
}

export async function clearAutoLearnedOrdisMemories(options: {
  accountScope?: string | null;
}): Promise<number> {
  const all = await listOrdisMemories({ accountScope: options.accountScope, limit: 200 });
  const targets = all.filter(entry => !entry.pinned && isAutoMemorySource(entry.source));
  let deletedCount = 0;
  for (const target of targets) {
    const ok = await deleteOrdisMemory({
      accountScope: options.accountScope,
      id: target.id,
    }).catch(() => false);
    if (ok) deletedCount += 1;
  }
  return deletedCount;
}

async function syncRemoteVectorIfEnabled(
  accountScope: string | null | undefined,
  entry: OrdisMemoryEntry,
  embeddingConfig?: OrdisEmbeddingRuntimeConfig,
): Promise<void> {
  if (!embeddingConfig || embeddingConfig.config.embeddingMode !== 'api_hybrid') return;
  const remote = await fetchRemoteEmbedding({
    ...embeddingConfig,
    input: `${entry.category} ${entry.topicKey ?? ''} ${entry.content}`,
  }).catch(() => null);
  if (!remote) return;
  await storeOrdisMemoryVector({
    accountScope,
    memoryId: entry.id,
    modelId: remote.modelId,
    vector: remote.vector,
  }).catch(() => false);
}

async function applyRuntimeMemoryOps(options: {
  accountScope?: string | null;
  ops: readonly MemoryConsolidationOp[];
  existingById: Map<string, OrdisMemoryEntry>;
  defaultSource: string;
  embeddingConfig?: OrdisEmbeddingRuntimeConfig;
  nowMs: number;
}): Promise<{
  applied: MemoryConsolidationOp[];
  addedCount: number;
  updatedCount: number;
  supersededCount: number;
  touchedIds: string[];
}> {
  const { accountScope, ops, existingById, defaultSource, embeddingConfig, nowMs } = options;
  const applied: MemoryConsolidationOp[] = [];
  const touchedIds: string[] = [];
  let addedCount = 0;
  let updatedCount = 0;
  let supersededCount = 0;

  for (const op of ops) {
    if (op.action === 'NOOP') continue;
    if (op.action === 'DELETE') {
      if (!op.targetId) continue;
      const target = existingById.get(op.targetId);
      if (!target || isProtectedFromAutoConsolidation(target)) continue;
      const deleted = await deleteOrdisMemory({
        accountScope,
        id: op.targetId,
      }).catch(() => false);
      if (deleted) {
        existingById.delete(op.targetId);
        applied.push(op);
      }
      continue;
    }

    if (op.action === 'UPDATE') {
      if (!op.targetId) continue;
      const prev = existingById.get(op.targetId);
      if (!prev || isProtectedFromAutoConsolidation(prev)) continue;
      const clean = normalizeMemoryContent(op.content);
      if (!clean || containsSensitiveSecret(clean)) continue;

      const isExclusiveSupersede =
        Boolean(op.supersedeTargetId === prev.id) ||
        op.reason === 'exclusive_topic_replacement' ||
        op.reason === 'exclusive_topic_supersede';

      if (isExclusiveSupersede && clean.toLowerCase() !== prev.content.toLowerCase()) {
        const saved = await upsertOrdisMemory({
          accountScope,
          category: op.category ?? prev.category,
          content: clean,
          importance: op.importance ?? prev.importance,
          pinned: false,
          source: prev.source || defaultSource,
          topicKey: op.topicKey ?? prev.topicKey,
          confidence:
            op.confidence ??
            Math.min(0.98, normalizeMemoryConfidence(prev.confidence, 0.7) + 0.08),
          seenCount: normalizeMemorySeenCount((prev.seenCount ?? 1) + 1),
          memoryType: op.memoryType ?? prev.memoryType ?? 'semantic',
        }).catch(() => null);
        if (saved) {
          await supersedeOrdisMemory({
            accountScope,
            oldId: prev.id,
            newId: saved.id,
            nowMs,
          }).catch(() => false);
          existingById.delete(prev.id);
          existingById.set(saved.id, saved);
          applied.push(op);
          touchedIds.push(saved.id);
          supersededCount += 1;
          void syncRemoteVectorIfEnabled(accountScope, saved, embeddingConfig);
        }
        continue;
      }

      const saved = await upsertOrdisMemory({
        accountScope,
        id: prev.id,
        category: op.category ?? prev.category,
        content: clean,
        importance: op.importance ?? prev.importance,
        pinned: prev.pinned,
        source: prev.source,
        topicKey: op.topicKey ?? prev.topicKey,
        confidence:
          op.confidence ??
          Math.min(0.98, normalizeMemoryConfidence(prev.confidence, 0.7) + 0.08),
        seenCount: normalizeMemorySeenCount((prev.seenCount ?? 1) + 1),
        memoryType: op.memoryType ?? prev.memoryType ?? 'semantic',
      }).catch(() => null);
      if (saved) {
        existingById.set(saved.id, saved);
        applied.push(op);
        touchedIds.push(saved.id);
        updatedCount += 1;
        void syncRemoteVectorIfEnabled(accountScope, saved, embeddingConfig);
      }
      continue;
    }

    if (op.action === 'ADD') {
      const clean = normalizeMemoryContent(op.content);
      if (!clean || containsSensitiveSecret(clean)) continue;
      const saved = await upsertOrdisMemory({
        accountScope,
        category: op.category,
        content: clean,
        importance: op.importance ?? 3,
        pinned: false,
        source: op.memoryType === 'procedural' ? 'procedural_habit' : defaultSource,
        topicKey: op.topicKey,
        confidence: op.confidence ?? 0.78,
        seenCount: 1,
        memoryType: op.memoryType ?? 'semantic',
      }).catch(() => null);
      if (saved) {
        existingById.set(saved.id, saved);
        applied.push(op);
        touchedIds.push(saved.id);
        addedCount += 1;
        void syncRemoteVectorIfEnabled(accountScope, saved, embeddingConfig);
      }
    }
  }

  return { applied, addedCount, updatedCount, supersededCount, touchedIds };
}

export async function runPostTurnMemoryConsolidation(options: {
  accountScope?: string | null;
  userText: string;
  assistantText: string;
  lang: WikiLanguage;
  extraOps?: readonly MemoryConsolidationOp[];
  embeddingConfig?: OrdisEmbeddingRuntimeConfig;
  maxEntries?: number;
  nowMs?: number;
}): Promise<{ applied: MemoryConsolidationOp[]; prunedIds: string[] }> {
  if (!getOrdisAutoLearnEnabled(options.accountScope)) {
    return { applied: [], prunedIds: [] };
  }

  const nowMs = options.nowMs ?? Date.now();
  const candidates = extractTurnMemoryCandidates(
    options.userText,
    options.assistantText,
    options.lang,
  );
  const rawExtraOps = Array.isArray(options.extraOps) ? options.extraOps : [];
  if (candidates.length === 0 && rawExtraOps.length === 0) {
    return { applied: [], prunedIds: [] };
  }

  const existing = await listOrdisMemories({
    accountScope: options.accountScope,
    limit: 200,
    includeExpired: false,
  }).catch(() => [] as OrdisMemoryEntry[]);

  const deterministicOps = consolidateMemoryCandidates(existing, candidates, nowMs);
  const existingById = new Map(existing.map(item => [item.id, item]));

  const detResult = await applyRuntimeMemoryOps({
    accountScope: options.accountScope,
    ops: deterministicOps,
    existingById,
    defaultSource: 'auto_extracted',
    embeddingConfig: options.embeddingConfig,
    nowMs,
  });

  const guardedExtraOps =
    rawExtraOps.length > 0
      ? guardExternalConsolidationOps([...existingById.values()], rawExtraOps, nowMs)
      : [];

  const extraResult =
    guardedExtraOps.length > 0
      ? await applyRuntimeMemoryOps({
          accountScope: options.accountScope,
          ops: guardedExtraOps,
          existingById,
          defaultSource: 'auto_extracted',
          embeddingConfig: options.embeddingConfig,
          nowMs,
        })
      : { applied: [], addedCount: 0, updatedCount: 0, supersededCount: 0, touchedIds: [] };

  const applied = [...detResult.applied, ...extraResult.applied];

  const cap = options.maxEntries ?? DEFAULT_MAX_AUTO_PRUNE_CAP;
  const prunedIds: string[] = [];
  if (applied.length > 0 && existingById.size > cap) {
    const pruneResult = pruneStaleAutoMemories([...existingById.values()], cap, nowMs);
    for (const id of pruneResult.prunedIds) {
      const ok = await deleteOrdisMemory({
        accountScope: options.accountScope,
        id,
      }).catch(() => false);
      if (ok) prunedIds.push(id);
    }
  }

  return { applied, prunedIds };
}

export function createEpisodeEntryId(nowMs = Date.now(), suffix?: string): string {
  const rand = suffix ?? Math.random().toString(36).slice(2, 8);
  return `ep-${nowMs}-${rand}`.slice(0, 128);
}

function readLocalEpisodes(accountScope?: string | null): OrdisEpisodeEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(scopeKey(EPISODE_STORAGE_PREFIX, accountScope));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .map(fromRustEpisodeRecord)
      .filter((x): x is OrdisEpisodeEntry => x !== null);
  } catch {
    return [];
  }
}

function writeLocalEpisodes(
  accountScope: string | null | undefined,
  episodes: readonly OrdisEpisodeEntry[],
): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    const trimmed = [...episodes]
      .sort((a, b) => b.occurredAtMs - a.occurredAtMs)
      .slice(0, MAX_LOCAL_EPISODES);
    localStorage.setItem(scopeKey(EPISODE_STORAGE_PREFIX, accountScope), JSON.stringify(trimmed));
    return true;
  } catch {
    return false;
  }
}

function fromRustEpisodeRecord(raw: Record<string, unknown>): OrdisEpisodeEntry | null {
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const title = normalizeMemoryContent(typeof raw.title === 'string' ? raw.title : '');
  const summary = normalizeMemoryContent(typeof raw.summary === 'string' ? raw.summary : '');
  if (!id || (!title && !summary)) return null;
  const entities = Array.isArray(raw.entities)
    ? raw.entities
        .filter((x): x is string => typeof x === 'string')
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 24)
    : [];
  const occurredAtMs =
    typeof raw.occurredAtMs === 'number' && Number.isFinite(raw.occurredAtMs)
      ? raw.occurredAtMs
      : Date.now();
  const createdAtMs =
    typeof raw.createdAtMs === 'number' && Number.isFinite(raw.createdAtMs)
      ? raw.createdAtMs
      : occurredAtMs;
  return {
    id,
    accountScope: typeof raw.accountScope === 'string' ? raw.accountScope : undefined,
    kind: (typeof raw.kind === 'string' && raw.kind.trim() ? raw.kind.trim() : 'chat_turn') as OrdisEpisodeKind,
    title: title || summary.slice(0, 64),
    summary: summary || title,
    entities,
    importance: normalizeMemoryImportance(raw.importance),
    occurredAtMs,
    createdAtMs,
  };
}

export async function recordOrdisEpisode(options: {
  accountScope?: string | null;
  episode: {
    id?: string;
    kind: OrdisEpisodeKind;
    title: string;
    summary: string;
    entities?: readonly string[];
    importance?: number;
    occurredAtMs?: number;
    createdAtMs?: number;
  };
}): Promise<boolean> {
  const nowMs = Date.now();
  const title = normalizeMemoryContent(options.episode.title).slice(0, 120);
  const summary = normalizeMemoryContent(options.episode.summary).slice(0, 320);
  if ((!title && !summary) || containsSensitiveSecret(title) || containsSensitiveSecret(summary)) {
    return false;
  }
  const entities = (options.episode.entities ?? [])
    .map(e => normalizeMemoryContent(String(e ?? '')).slice(0, 48))
    .filter(e => e.length >= 2 && !containsSensitiveSecret(e))
    .slice(0, 16);

  const entry: OrdisEpisodeEntry = {
    id: options.episode.id?.trim() || createEpisodeEntryId(nowMs),
    accountScope: options.accountScope ?? undefined,
    kind: options.episode.kind || 'chat_turn',
    title: title || summary.slice(0, 64),
    summary: summary || title,
    entities,
    importance: normalizeMemoryImportance(options.episode.importance),
    occurredAtMs: options.episode.occurredAtMs ?? nowMs,
    createdAtMs: options.episode.createdAtMs ?? nowMs,
  };

  let savedNative = false;
  if (native) {
    try {
      savedNative = await invoke<boolean>('assistant_episode_record', {
        scope: options.accountScope ?? null,
        episode: {
          id: entry.id,
          kind: entry.kind,
          title: entry.title,
          summary: entry.summary,
          entities: entry.entities,
          importance: entry.importance,
          occurredAtMs: entry.occurredAtMs,
          createdAtMs: entry.createdAtMs,
        },
      });
    } catch {
      // fall back to local mirror
    }
  }

  const prev = readLocalEpisodes(options.accountScope);
  const wroteLocal = writeLocalEpisodes(options.accountScope, [
    entry,
    ...prev.filter(e => e.id !== entry.id),
  ]);
  return savedNative || wroteLocal;
}

export async function listOrdisEpisodes(options: {
  accountScope?: string | null;
  limit?: number;
  sinceMs?: number;
  kind?: string;
}): Promise<OrdisEpisodeEntry[]> {
  const limit = Math.max(1, Math.min(200, options.limit ?? 30));
  if (native) {
    try {
      const rows = await invoke<Record<string, unknown>[]>('assistant_episode_list', {
        scope: options.accountScope ?? null,
        limit,
        ...(typeof options.sinceMs === 'number' ? { sinceMs: options.sinceMs } : {}),
        ...(options.kind ? { kind: options.kind } : {}),
      });
      if (Array.isArray(rows)) {
        const normalized = rows
          .map(fromRustEpisodeRecord)
          .filter((x): x is OrdisEpisodeEntry => x !== null);
        if (!options.kind && options.sinceMs === undefined && limit >= 30) {
          writeLocalEpisodes(options.accountScope, normalized);
        }
        return normalized;
      }
    } catch {
      // fall through to local mirror
    }
  }

  let items = readLocalEpisodes(options.accountScope);
  if (typeof options.sinceMs === 'number') {
    items = items.filter(e => e.occurredAtMs >= options.sinceMs!);
  }
  if (options.kind) {
    items = items.filter(e => e.kind === options.kind);
  }
  return items.sort((a, b) => b.occurredAtMs - a.occurredAtMs).slice(0, limit);
}

export async function searchOrdisEpisodes(options: {
  accountScope?: string | null;
  query: string;
  limit?: number;
}): Promise<OrdisEpisodeSearchHit[]> {
  const limit = Math.max(1, Math.min(50, options.limit ?? 5));
  const query = options.query.trim();

  if (native && query) {
    try {
      const rows = await invoke<
        Array<{
          episode: Record<string, unknown>;
          hybridScore: number;
          vectorScore: number;
          matchSource?: string;
        }>
      >('assistant_episode_search', {
        scope: options.accountScope ?? null,
        query,
        limit,
      });
      if (Array.isArray(rows)) {
        const hits: OrdisEpisodeSearchHit[] = [];
        for (const r of rows) {
          const ep = fromRustEpisodeRecord(r.episode);
          if (!ep) continue;
          hits.push({
            episode: ep,
            hybridScore: typeof r.hybridScore === 'number' ? r.hybridScore : 0,
            vectorScore: typeof r.vectorScore === 'number' ? r.vectorScore : 0,
            matchSource: normalizeMatchSource(r.matchSource),
          });
        }
        return hits;
      }
    } catch {
      // fall through to local ranker
    }
  }

  const all = await listOrdisEpisodes({ accountScope: options.accountScope, limit: 120 }).catch(
    () => readLocalEpisodes(options.accountScope),
  );
  return rankEpisodesHybridLocal(all, query, { limit });
}

export async function clearOrdisEpisodes(options: {
  accountScope?: string | null;
}): Promise<number> {
  let count = 0;
  if (native) {
    try {
      count = await invoke<number>('assistant_episode_clear', {
        scope: options.accountScope ?? null,
      });
    } catch {
      // fall through
    }
  }
  const prev = readLocalEpisodes(options.accountScope);
  if (prev.length > 0) {
    count = Math.max(count, prev.length);
    writeLocalEpisodes(options.accountScope, []);
  }
  return count;
}

export function getLastOrbiterShipLog(accountScope?: string | null): OrbiterShipLogBrief | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(scopeKey(SHIPLOG_STORAGE_PREFIX, accountScope));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OrbiterShipLogBrief;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.headlineZh !== 'string') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export const getLastShipLog = getLastOrbiterShipLog;

function saveLastOrbiterShipLog(
  accountScope: string | null | undefined,
  shipLog: OrbiterShipLogBrief,
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(scopeKey(SHIPLOG_STORAGE_PREFIX, accountScope), JSON.stringify(shipLog));
  } catch {
    // ignore storage quota errors
  }
}

export async function runOrdisSleepTimeReflection(options: {
  accountScope?: string | null;
  lang: WikiLanguage;
  proceduralSignals?: readonly ProceduralHabitSignal[];
  habitProfile?: LocalHabitProfile | null;
  embeddingConfig?: OrdisEmbeddingRuntimeConfig;
  llmReflector?: (prompt: { system: string; prompt: string }) => Promise<string>;
  maxAutoEntries?: number;
  forceManual?: boolean;
  nowMs?: number;
}): Promise<OrdisSleepReflectionResult> {
  const nowMs = options.nowMs ?? Date.now();
  const learnEnabled =
    options.forceManual === true || getOrdisAutoLearnEnabled(options.accountScope);
  const [existingMemories, episodes] = await Promise.all([
    listOrdisMemories({
      accountScope: options.accountScope,
      limit: 200,
      includeExpired: false,
    }).catch(() => [] as OrdisMemoryEntry[]),
    listOrdisEpisodes({
      accountScope: options.accountScope,
      limit: 60,
    }).catch(() => [] as OrdisEpisodeEntry[]),
  ]);

  const plan = buildDeterministicSleepTimeReflection({
    existingMemories,
    episodes,
    proceduralSignals: options.proceduralSignals,
    habitProfile: options.habitProfile,
    lang: options.lang,
    maxAutoEntries: options.maxAutoEntries,
    nowMs,
  });

  const existingById = new Map(existingMemories.map(m => [m.id, m]));
  const emptyApplied = {
    applied: [] as MemoryConsolidationOp[],
    addedCount: 0,
    updatedCount: 0,
    supersededCount: 0,
    touchedIds: [] as string[],
  };
  const detApplied = learnEnabled
    ? await applyRuntimeMemoryOps({
        accountScope: options.accountScope,
        ops: plan.ops,
        existingById,
        defaultSource: 'sleep_reflection',
        embeddingConfig: options.embeddingConfig,
        nowMs,
      })
    : emptyApplied;

  let llmApplied = emptyApplied;
  let shipLog = plan.shipLog;

  if (learnEnabled && options.llmReflector) {
    try {
      const promptInput = buildSleepTimeReflectionPrompt({
        existingMemories: [...existingById.values()],
        episodes,
        proceduralSignals:
          options.proceduralSignals ?? options.habitProfile?.proceduralSignals ?? [],
        lang: options.lang,
      });
      const rawText = await options.llmReflector(promptInput);
      const parsed = parseSleepTimeReflectionJson(rawText);
      const guardedLlmOps = guardExternalConsolidationOps(
        [...existingById.values()],
        parsed.ops,
        nowMs,
      );
      if (guardedLlmOps.length > 0) {
        llmApplied = await applyRuntimeMemoryOps({
          accountScope: options.accountScope,
          ops: guardedLlmOps,
          existingById,
          defaultSource: 'sleep_reflection',
          embeddingConfig: options.embeddingConfig,
          nowMs,
        });
      }
      if (parsed.shipLogSummary) {
        shipLog = {
          ...shipLog,
          ...(options.lang === 'en'
            ? {
                bulletsEn: [parsed.shipLogSummary, ...shipLog.bulletsEn].slice(0, 5),
                greetingHintEn: `Welcome back to the Orbiter, Operator! ${parsed.shipLogSummary}`,
              }
            : {
                bulletsZh: [parsed.shipLogSummary, ...shipLog.bulletsZh].slice(0, 5),
                greetingHintZh: `欢迎回到轨道飞行器，指挥官！${parsed.shipLogSummary}`,
              }),
        };
      }
    } catch {
      // Deterministic reflection already completed safely
    }
  }

  const prunedIds: string[] = [];
  if (learnEnabled) {
    const touched = new Set([...detApplied.touchedIds, ...llmApplied.touchedIds]);
    const cap = Math.max(10, options.maxAutoEntries ?? DEFAULT_MAX_AUTO_PRUNE_CAP);
    const pruneCandidates = pruneStaleAutoMemories([...existingById.values()], cap, nowMs)
      .prunedIds.filter(id => !touched.has(id));
    for (const id of pruneCandidates) {
      const ok = await deleteOrdisMemory({
        accountScope: options.accountScope,
        id,
      }).catch(() => false);
      if (ok) prunedIds.push(id);
    }
  }

  saveLastOrbiterShipLog(options.accountScope, shipLog);

  const applied = [...detApplied.applied, ...llmApplied.applied];
  return {
    applied,
    prunedIds,
    shipLog,
    stats: {
      ...plan.stats,
      proposedAdds: detApplied.addedCount + llmApplied.addedCount,
      proposedUpdates: detApplied.updatedCount + llmApplied.updatedCount,
      proposedPrunes: prunedIds.length,
    },
    addedCount: detApplied.addedCount + llmApplied.addedCount,
    updatedCount: detApplied.updatedCount + llmApplied.updatedCount,
    supersededCount: detApplied.supersededCount + llmApplied.supersededCount,
    prunedCount: prunedIds.length,
  };
}

function normalizeStoredEmotion(raw: Record<string, unknown> | null | undefined, nowMs: number): OrdisEmotionState {
  if (!raw || typeof raw !== 'object') return defaultOrdisEmotionState(nowMs);
  return {
    mood: normalizeEmotionMood(raw.mood),
    valence: clampValence(typeof raw.valence === 'number' ? raw.valence : 0.2),
    energy: clampEnergy(typeof raw.energy === 'number' ? raw.energy : 0.55),
    affinity: clampAffinity(typeof raw.affinity === 'number' ? raw.affinity : 50),
    totalTurns: typeof raw.totalTurns === 'number' && raw.totalTurns >= 0 ? Math.round(raw.totalTurns) : 0,
    streakDays: typeof raw.streakDays === 'number' && raw.streakDays >= 0 ? Math.round(raw.streakDays) : 0,
    lastInteractionDay: typeof raw.lastInteractionDay === 'string' ? raw.lastInteractionDay : null,
    lastInteractionMs: typeof raw.lastInteractionMs === 'number' ? raw.lastInteractionMs : nowMs,
    glitchIntensity: normalizeGlitchIntensity(raw.glitchIntensity),
    updatedAtMs: typeof raw.updatedAtMs === 'number' ? raw.updatedAtMs : nowMs,
  };
}

function readLocalEmotion(accountScope?: string | null): OrdisEmotionState | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(scopeKey(EMOTION_STORAGE_PREFIX, accountScope));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return normalizeStoredEmotion(parsed as Record<string, unknown>, Date.now());
  } catch {
    return null;
  }
}

function writeLocalEmotion(accountScope: string | null | undefined, state: OrdisEmotionState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(scopeKey(EMOTION_STORAGE_PREFIX, accountScope), JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export async function loadOrdisEmotionState(
  accountScope?: string | null,
): Promise<OrdisEmotionState> {
  const nowMs = Date.now();
  if (native) {
    try {
      const record = await invoke<Record<string, unknown> | null>('ordis_emotion_get', {
        scope: accountScope ?? null,
      });
      if (record) {
        const normalized = normalizeStoredEmotion(record, nowMs);
        writeLocalEmotion(accountScope, normalized);
        return normalized;
      }
    } catch {
      // fall through
    }
  }
  return readLocalEmotion(accountScope) ?? defaultOrdisEmotionState(nowMs);
}

export async function saveOrdisEmotionState(
  accountScope: string | null | undefined,
  state: OrdisEmotionState,
): Promise<OrdisEmotionState> {
  const clean = normalizeStoredEmotion(state as unknown as Record<string, unknown>, Date.now());
  writeLocalEmotion(accountScope, clean);
  const targetScope = (accountScope ?? '').trim() || 'default';
  if (native) {
    try {
      const saved = await invoke<Record<string, unknown>>('ordis_emotion_save', {
        scope: accountScope ?? null,
        state: {
          mood: clean.mood,
          valence: clean.valence,
          energy: clean.energy,
          affinity: clean.affinity,
          totalTurns: clean.totalTurns,
          streakDays: clean.streakDays,
          lastInteractionDay: clean.lastInteractionDay,
          lastInteractionMs: clean.lastInteractionMs,
          glitchIntensity: clean.glitchIntensity,
          updatedAtMs: clean.updatedAtMs,
        },
      });
      const normalized = normalizeStoredEmotion(saved, Date.now());
      writeLocalEmotion(accountScope, normalized);
      broadcastWindow(ORDIS_EMOTION_UPDATED_EVENT, { accountScope: targetScope, state: normalized });
      return normalized;
    } catch {
      // keep local copy if backend unavailable
    }
  }
  broadcastWindow(ORDIS_EMOTION_UPDATED_EVENT, { accountScope: targetScope, state: clean });
  if (native) {
    void emit(NATIVE_ORDIS_EMOTION_UPDATED_EVENT, {
      accountScope: targetScope,
      ...clean,
    }).catch(() => {});
  }
  return clean;
}

export async function recordOrdisEmotionEvent(
  accountScope: string | null | undefined,
  event: OrdisEmotionEvent,
): Promise<OrdisEmotionState> {
  const key = (accountScope ?? '').trim() || 'default';
  const prev = emotionEventQueues.get(key) ?? Promise.resolve();
  const run = prev.then(async () => {
    const current = await loadOrdisEmotionState(accountScope);
    const next = applyEmotionEvent(current, event, Date.now());
    return saveOrdisEmotionState(accountScope, next);
  });
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  emotionEventQueues.set(key, tail);
  void tail.then(() => {
    if (emotionEventQueues.get(key) === tail) emotionEventQueues.delete(key);
  });
  return run;
}

export function subscribeOrdisMemoryAndEmotion(options: {
  accountScope?: string | null;
  onMemoryChange?: () => void;
  onEmotionChange?: (state?: OrdisEmotionState) => void;
  onAutoLearnChange?: (enabled: boolean) => void;
}): () => void {
  const expectedScope = options.accountScope !== undefined ? (options.accountScope ?? '').trim() || 'default' : null;
  const scopeMatches = (incomingScope: unknown): boolean => {
    if (!expectedScope || typeof incomingScope !== 'string' || !incomingScope.trim()) return true;
    return incomingScope.trim() === expectedScope;
  };

  const onMem = (e: Event) => {
    const detail = (e as CustomEvent<{ accountScope?: string } | undefined>).detail;
    if (!scopeMatches(detail?.accountScope)) return;
    options.onMemoryChange?.();
  };
  const onEmo = (e: Event) => {
    const detail = (e as CustomEvent<{ accountScope?: string; state?: OrdisEmotionState } | OrdisEmotionState | undefined>).detail;
    if (!detail) {
      options.onEmotionChange?.(undefined);
      return;
    }
    if ('state' in detail && detail.state) {
      if (!scopeMatches(detail.accountScope)) return;
      options.onEmotionChange?.(detail.state);
      return;
    }
    options.onEmotionChange?.(detail as OrdisEmotionState);
  };
  const onAutoLearn = (e: Event) => {
    const detail = (e as CustomEvent<{ accountScope?: string; enabled?: boolean } | undefined>).detail;
    if (!scopeMatches(detail?.accountScope)) return;
    if (typeof detail?.enabled === 'boolean') {
      options.onAutoLearnChange?.(detail.enabled);
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(ORDIS_MEMORY_UPDATED_EVENT, onMem);
    window.addEventListener(ORDIS_EMOTION_UPDATED_EVENT, onEmo);
    window.addEventListener(ORDIS_AUTO_LEARN_UPDATED_EVENT, onAutoLearn);
  }

  let disposed = false;
  const offNativeMem = native
    ? listen<{ accountScope?: string } | undefined>(NATIVE_ORDIS_MEMORY_UPDATED_EVENT, evt => {
        if (disposed || !scopeMatches(evt.payload?.accountScope)) return;
        options.onMemoryChange?.();
      })
    : null;
  const offNativeEmo = native
    ? listen<Record<string, unknown>>(NATIVE_ORDIS_EMOTION_UPDATED_EVENT, evt => {
        if (disposed || !scopeMatches(evt.payload?.accountScope)) return;
        options.onEmotionChange?.(normalizeStoredEmotion(evt.payload, Date.now()));
      })
    : null;

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(ORDIS_MEMORY_UPDATED_EVENT, onMem);
      window.removeEventListener(ORDIS_EMOTION_UPDATED_EVENT, onEmo);
      window.removeEventListener(ORDIS_AUTO_LEARN_UPDATED_EVENT, onAutoLearn);
    }
    void offNativeMem?.then(fn => fn()).catch(() => {});
    void offNativeEmo?.then(fn => fn()).catch(() => {});
  };
}
