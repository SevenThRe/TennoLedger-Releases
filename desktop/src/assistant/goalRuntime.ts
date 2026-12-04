/**
 * Runtime persistence & live evaluation loop for Ordis persistent cross-time goals.
 * Uses Rust SQLite commands in desktop mode and localStorage mirror in browser/tests.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { native } from '../api.ts';
import {
  DEFAULT_GOAL_NOTIFY_COOLDOWN_MS,
  createOrdisGoalId,
  evaluateGoalAgainstLiveData,
  normalizeGoalStatus,
  normalizeGoalType,
  serializeGoalTarget,
  type GoalEvaluationResult,
  type GoalLiveCollection,
  type GoalLiveMarketRow,
  type OrdisGoalRecord,
  type OrdisGoalStatus,
  type OrdisGoalTarget,
  type OrdisGoalType,
  type OrdisGoalUpsertInput,
} from '../ordisGoalModel.ts';

export const ORDIS_GOALS_UPDATED_EVENT = 'tennoledger-ordis-goals-updated';
export const NATIVE_ORDIS_GOALS_UPDATED_EVENT = 'ordis-goals-updated';

const GOALS_STORAGE_PREFIX = 'tennoledger.ordis-goals.v1';
const MAX_LOCAL_GOALS = 60;

function scopeKey(accountScope?: string | null): string {
  const clean = (accountScope ?? '').trim() || 'default';
  return `${GOALS_STORAGE_PREFIX}:${clean}`;
}

function broadcastGoalsUpdated(accountScope?: string | null): void {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent(ORDIS_GOALS_UPDATED_EVENT, {
        detail: { accountScope: (accountScope ?? '').trim() || 'default' },
      }),
    );
  }
}

function normalizeRawGoalRecord(raw: Record<string, unknown>): OrdisGoalRecord | null {
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '';
  if (!id || !title) return null;
  const nowMs = Date.now();
  return {
    id,
    accountScope: typeof raw.accountScope === 'string' ? raw.accountScope : undefined,
    title: title.slice(0, 160),
    goalType: normalizeGoalType(raw.goalType),
    targetJson: typeof raw.targetJson === 'string' && raw.targetJson.trim() ? raw.targetJson : '{}',
    status: normalizeGoalStatus(raw.status),
    progressSummary: typeof raw.progressSummary === 'string' ? raw.progressSummary.slice(0, 240) : '',
    lastCheckedMs: typeof raw.lastCheckedMs === 'number' && Number.isFinite(raw.lastCheckedMs) ? raw.lastCheckedMs : 0,
    lastNotifiedMs:
      typeof raw.lastNotifiedMs === 'number' && Number.isFinite(raw.lastNotifiedMs) ? raw.lastNotifiedMs : 0,
    createdAtMs: typeof raw.createdAtMs === 'number' && Number.isFinite(raw.createdAtMs) ? raw.createdAtMs : nowMs,
    updatedAtMs: typeof raw.updatedAtMs === 'number' && Number.isFinite(raw.updatedAtMs) ? raw.updatedAtMs : nowMs,
  };
}

function readLocalGoals(accountScope?: string | null): OrdisGoalRecord[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(scopeKey(accountScope));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
      .map(normalizeRawGoalRecord)
      .filter((x): x is OrdisGoalRecord => x !== null)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch {
    return [];
  }
}

function writeLocalGoals(
  accountScope: string | null | undefined,
  goals: readonly OrdisGoalRecord[],
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const sorted = [...goals]
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      .slice(0, MAX_LOCAL_GOALS);
    localStorage.setItem(scopeKey(accountScope), JSON.stringify(sorted));
  } catch {
    // Ignore storage quota errors
  }
}

export type GoalRuntimeAdapter = {
  forceNative?: boolean;
  invokeImpl?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
};

export async function listOrdisGoals(options: {
  accountScope?: string | null;
  status?: OrdisGoalStatus;
  limit?: number;
  adapter?: GoalRuntimeAdapter;
}): Promise<OrdisGoalRecord[]> {
  const limit = Math.max(1, Math.min(MAX_LOCAL_GOALS, options.limit ?? MAX_LOCAL_GOALS));
  const isNative = options.adapter?.forceNative ?? native;
  const invokeFn =
    options.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  if (isNative) {
    try {
      const rows = await invokeFn<Record<string, unknown>[]>('assistant_goal_list', {
        scope: options.accountScope ?? null,
        status: options.status ?? null,
        limit,
      });
      if (Array.isArray(rows)) {
        const normalized = rows
          .map(normalizeRawGoalRecord)
          .filter((x): x is OrdisGoalRecord => x !== null);
        if (!options.status && limit >= MAX_LOCAL_GOALS) {
          writeLocalGoals(options.accountScope, normalized);
        }
        return normalized;
      }
    } catch {
      // Fall through to local mirror
    }
  }

  let items = readLocalGoals(options.accountScope);
  if (options.status) {
    items = items.filter(g => g.status === options.status);
  }
  return items.slice(0, limit);
}

export async function upsertOrdisGoal(options: {
  accountScope?: string | null;
  id?: string;
  title: string;
  goalType?: OrdisGoalType | string;
  target?: OrdisGoalTarget | string;
  status?: OrdisGoalStatus | string;
  progressSummary?: string;
  lastCheckedMs?: number;
  lastNotifiedMs?: number;
  adapter?: GoalRuntimeAdapter;
}): Promise<OrdisGoalRecord> {
  const title = options.title.trim().slice(0, 160);
  if (!title) {
    throw new Error('Goal title cannot be empty');
  }
  const nowMs = Date.now();
  const existing = readLocalGoals(options.accountScope);
  const existingItem = options.id ? existing.find(g => g.id === options.id) : undefined;
  const targetJson =
    typeof options.target === 'string'
      ? options.target.trim() || '{}'
      : options.target !== undefined
        ? serializeGoalTarget(options.target)
        : (existingItem?.targetJson ?? '{}');

  const input: OrdisGoalUpsertInput = {
    id: options.id?.trim() || createOrdisGoalId(nowMs),
    title,
    goalType: normalizeGoalType(options.goalType ?? existingItem?.goalType),
    targetJson,
    status: normalizeGoalStatus(options.status ?? existingItem?.status ?? 'active'),
    progressSummary: (options.progressSummary ?? existingItem?.progressSummary ?? '').slice(0, 240),
    lastCheckedMs: options.lastCheckedMs ?? existingItem?.lastCheckedMs ?? 0,
    lastNotifiedMs: options.lastNotifiedMs ?? existingItem?.lastNotifiedMs ?? 0,
    createdAtMs: existingItem?.createdAtMs ?? nowMs,
    updatedAtMs: nowMs,
  };

  const isNative = options.adapter?.forceNative ?? native;
  const invokeFn =
    options.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  let saved: OrdisGoalRecord = {
    ...input,
    accountScope: options.accountScope ?? undefined,
  };

  if (isNative) {
    const raw = await invokeFn<Record<string, unknown>>('assistant_goal_upsert', {
      scope: options.accountScope ?? null,
      goal: input,
    });
    const normalized = raw ? normalizeRawGoalRecord(raw) : null;
    if (normalized) saved = normalized;
  }

  writeLocalGoals(options.accountScope, [saved, ...existing.filter(g => g.id !== saved.id)]);
  broadcastGoalsUpdated(options.accountScope);
  return saved;
}

export async function updateOrdisGoalStatus(options: {
  accountScope?: string | null;
  id: string;
  status: OrdisGoalStatus;
  progressSummary?: string;
  lastCheckedMs?: number;
  lastNotifiedMs?: number;
  adapter?: GoalRuntimeAdapter;
}): Promise<boolean> {
  const id = options.id.trim();
  if (!id) return false;
  const status = normalizeGoalStatus(options.status);
  const isNative = options.adapter?.forceNative ?? native;
  const invokeFn =
    options.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  let updated = false;
  if (isNative) {
    updated = await invokeFn<boolean>('assistant_goal_update_status', {
      scope: options.accountScope ?? null,
      id,
      status,
      ...(options.progressSummary !== undefined
        ? { progressSummary: options.progressSummary.slice(0, 240) }
        : {}),
      ...(options.lastCheckedMs !== undefined ? { lastCheckedMs: options.lastCheckedMs } : {}),
      ...(options.lastNotifiedMs !== undefined ? { lastNotifiedMs: options.lastNotifiedMs } : {}),
    });
  }

  const existing = readLocalGoals(options.accountScope);
  const idx = existing.findIndex(g => g.id === id);
  if (idx >= 0) {
    existing[idx] = {
      ...existing[idx],
      status,
      ...(options.progressSummary !== undefined
        ? { progressSummary: options.progressSummary.slice(0, 240) }
        : {}),
      ...(options.lastCheckedMs !== undefined ? { lastCheckedMs: options.lastCheckedMs } : {}),
      ...(options.lastNotifiedMs !== undefined ? { lastNotifiedMs: options.lastNotifiedMs } : {}),
      updatedAtMs: Date.now(),
    };
    writeLocalGoals(options.accountScope, existing);
    if (!isNative) updated = true;
  }

  if (updated) {
    broadcastGoalsUpdated(options.accountScope);
  }
  return updated;
}

export async function deleteOrdisGoal(options: {
  accountScope?: string | null;
  id: string;
  adapter?: GoalRuntimeAdapter;
}): Promise<boolean> {
  const id = options.id.trim();
  if (!id) return false;
  const isNative = options.adapter?.forceNative ?? native;
  const invokeFn =
    options.adapter?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));

  let deleted = false;
  if (isNative) {
    deleted = await invokeFn<boolean>('assistant_goal_delete', {
      scope: options.accountScope ?? null,
      id,
    });
  }

  const existing = readLocalGoals(options.accountScope);
  const filtered = existing.filter(g => g.id !== id);
  if (filtered.length !== existing.length) {
    writeLocalGoals(options.accountScope, filtered);
    if (!isNative) deleted = true;
  }

  if (deleted) {
    broadcastGoalsUpdated(options.accountScope);
  }
  return deleted;
}

export function subscribeOrdisGoals(options: {
  accountScope?: string | null;
  onChange: () => void;
}): () => void {
  const expectedScope =
    options.accountScope !== undefined ? (options.accountScope ?? '').trim() || 'default' : null;
  const scopeMatches = (incomingScope: unknown): boolean => {
    if (!expectedScope || typeof incomingScope !== 'string' || !incomingScope.trim()) return true;
    return incomingScope.trim() === expectedScope;
  };

  const onWindowEvent = (e: Event) => {
    const detail = (e as CustomEvent<{ accountScope?: string } | undefined>).detail;
    if (!scopeMatches(detail?.accountScope)) return;
    options.onChange();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(ORDIS_GOALS_UPDATED_EVENT, onWindowEvent);
  }

  let disposed = false;
  const offNative = native
    ? listen<{ accountScope?: string } | undefined>(NATIVE_ORDIS_GOALS_UPDATED_EVENT, evt => {
        if (disposed || !scopeMatches(evt.payload?.accountScope)) return;
        options.onChange();
      })
    : null;

  return () => {
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener(ORDIS_GOALS_UPDATED_EVENT, onWindowEvent);
    }
    void offNative?.then(fn => fn()).catch(() => {});
  };
}

export type ActiveGoalTriggerItem = {
  goal: OrdisGoalRecord;
  evaluation: GoalEvaluationResult;
};

export async function evaluateAndNotifyActiveGoals(options: {
  accountScope?: string | null;
  marketRows?: readonly GoalLiveMarketRow[] | null;
  collection?: GoalLiveCollection | null;
  lang: 'zh' | 'en';
  nowMs?: number;
  notifyCooldownMs?: number;
  adapter?: GoalRuntimeAdapter;
}): Promise<{
  evaluated: number;
  triggered: ActiveGoalTriggerItem[];
}> {
  const nowMs = options.nowMs ?? Date.now();
  const activeGoals = await listOrdisGoals({
    accountScope: options.accountScope,
    status: 'active',
    limit: MAX_LOCAL_GOALS,
    adapter: options.adapter,
  });

  const triggered: ActiveGoalTriggerItem[] = [];

  for (const goal of activeGoals) {
    const evaluation = evaluateGoalAgainstLiveData(goal, {
      marketRows: options.marketRows,
      collection: options.collection,
      nowMs,
      notifyCooldownMs: options.notifyCooldownMs ?? DEFAULT_GOAL_NOTIFY_COOLDOWN_MS,
    });
    const nextProgress =
      options.lang === 'en' ? evaluation.progressSummaryEn : evaluation.progressSummaryZh;
    const nextStatus: OrdisGoalStatus = evaluation.completed ? 'completed' : goal.status;
    const progressChanged = nextProgress !== goal.progressSummary;
    const statusChanged = nextStatus !== goal.status;

    let persisted = true;
    if (evaluation.shouldNotify || progressChanged || statusChanged) {
      persisted = await updateOrdisGoalStatus({
        accountScope: options.accountScope,
        id: goal.id,
        status: nextStatus,
        progressSummary: nextProgress,
        lastCheckedMs: nowMs,
        ...(evaluation.shouldNotify ? { lastNotifiedMs: nowMs } : {}),
        adapter: options.adapter,
      }).catch(() => false);
    }

    if (evaluation.shouldNotify && persisted) {
      triggered.push({
        goal: {
          ...goal,
          status: nextStatus,
          progressSummary: nextProgress,
          lastCheckedMs: nowMs,
          lastNotifiedMs: nowMs,
        },
        evaluation,
      });
    }
  }

  return {
    evaluated: activeGoals.length,
    triggered,
  };
}
