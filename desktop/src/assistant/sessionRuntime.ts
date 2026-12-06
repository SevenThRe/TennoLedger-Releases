/**
 * Scoped AI conversation persistence bridge:
 * - Tauri desktop (`native === true`): isolated SQLite WAL database (`assistant-sessions.sqlite3`)
 * - Browser preview: scoped `localStorage` fallback (up to 12 sessions per accountScope)
 */
import { invoke } from '@tauri-apps/api/core';
import { native } from '../api.ts';
import type {
  AssistantToolActivity,
  AssistantTurnTelemetry,
} from '../assistantClient.ts';
import type { AssistantResultCard } from '../assistantConfigModel.ts';
import type { TurnWorkingMemory } from './contextWindowModel.ts';
import type { ClassifiedAssistantError } from './errorModel.ts';
import {
  rankSessionsHybridLocal,
  type HybridMatchSource,
} from './semanticVectorModel.ts';
import type { FollowUpChip } from './suggestionsModel.ts';

export type AssistantSessionSearchHit = {
  sessionId: string;
  title: string;
  updatedAtMs: number;
  messageCount: number;
  snippet: string;
  hybridScore: number;
  vectorScore: number;
  matchSource: HybridMatchSource | string;
};

export type AssistantSessionSummary = {
  id: string;
  accountScope: string;
  title: string;
  pinned: boolean;
  messageCount: number;
  createdAtMs: number;
  updatedAtMs: number;
};

export type StoredUiMessage = {
  id: string;
  seq: number;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  error?: boolean;
  errorInfo?: ClassifiedAssistantError;
  tools?: AssistantToolActivity[];
  cards?: AssistantResultCard[];
  memory?: TurnWorkingMemory;
  followUps?: FollowUpChip[];
  telemetry?: AssistantTurnTelemetry;
  elapsedMs?: number;
  stopped?: boolean;
  hitStepLimit?: boolean;
  createdAtMs: number;
};

export type AssistantSessionDetail = {
  id: string;
  accountScope: string;
  title: string;
  pinned: boolean;
  rollingSummary?: string | null;
  summaryUptoSeq: number;
  createdAtMs: number;
  updatedAtMs: number;
  messages: StoredUiMessage[];
};

type RawRustMessage = {
  id: string;
  seq: number;
  role: string;
  content: string;
  reasoning?: string | null;
  errorJson?: string | null;
  toolsJson?: string | null;
  cardsJson?: string | null;
  memoryJson?: string | null;
  telemetryJson?: string | null;
  createdAtMs: number;
};

type RawRustSessionDetail = {
  id: string;
  accountScope: string;
  title: string;
  pinned: boolean;
  rollingSummary?: string | null;
  summaryUptoSeq: number;
  createdAtMs: number;
  updatedAtMs: number;
  messages: RawRustMessage[];
};

export type SessionBranchSnapshot = {
  id: string;
  forkSeq: number;
  createdAtMs: number;
  label: string;
  messages: StoredUiMessage[];
};

export type SessionBranchGroup = {
  activeIndex: number;
  branches: SessionBranchSnapshot[];
};

export type SessionBranchMap = Record<number, SessionBranchGroup>;

const BROWSER_SESSIONS_PREFIX = 'tennoledger.assistant.sessions.v1:';
const SESSION_BRANCHES_PREFIX = 'tennoledger.assistant.branches.v1:';
const MAX_BROWSER_SESSIONS = 12;
const MAX_BRANCHES_PER_FORK = 8;

function sanitizeScope(scope?: string | null): string {
  if (!scope) return 'default';
  const cleaned = scope.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 96);
  return cleaned || 'default';
}

function browserKey(scope?: string | null): string {
  return `${BROWSER_SESSIONS_PREFIX}${sanitizeScope(scope)}`;
}

function parseJsonSafe<T>(raw: string | null | undefined): T | undefined {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

function serializeMessageForRust(msg: StoredUiMessage): RawRustMessage {
  const hasMeta =
    msg.error ||
    msg.errorInfo ||
    msg.stopped ||
    msg.hitStepLimit ||
    (msg.followUps && msg.followUps.length > 0);
  const errorPayload = hasMeta
    ? JSON.stringify({
        ...(msg.error ? { error: true } : {}),
        ...(msg.errorInfo ? { errorInfo: msg.errorInfo } : {}),
        ...(msg.stopped ? { stopped: true } : {}),
        ...(msg.hitStepLimit ? { hitStepLimit: true } : {}),
        ...(msg.followUps && msg.followUps.length > 0 ? { followUps: msg.followUps } : {}),
      })
    : null;

  return {
    id: msg.id,
    seq: msg.seq,
    role: msg.role,
    content: msg.content,
    reasoning: msg.reasoning ?? null,
    errorJson: errorPayload,
    toolsJson: msg.tools && msg.tools.length > 0 ? JSON.stringify(msg.tools) : null,
    cardsJson: msg.cards && msg.cards.length > 0 ? JSON.stringify(msg.cards) : null,
    memoryJson: msg.memory ? JSON.stringify(msg.memory) : null,
    telemetryJson: msg.telemetry
      ? JSON.stringify(msg.telemetry)
      : msg.elapsedMs !== undefined
        ? JSON.stringify({ totalDurationMs: msg.elapsedMs })
        : null,
    createdAtMs: msg.createdAtMs,
  };
}

function deserializeMessageFromRust(raw: RawRustMessage): StoredUiMessage {
  const errMeta = parseJsonSafe<{
    error?: boolean;
    errorInfo?: ClassifiedAssistantError;
    stopped?: boolean;
    hitStepLimit?: boolean;
    followUps?: FollowUpChip[];
  }>(raw.errorJson);
  const tools = parseJsonSafe<AssistantToolActivity[]>(raw.toolsJson);
  const cards = parseJsonSafe<AssistantResultCard[]>(raw.cardsJson);
  const memory = parseJsonSafe<TurnWorkingMemory>(raw.memoryJson);
  const telemetry = parseJsonSafe<AssistantTurnTelemetry>(raw.telemetryJson);

  return {
    id: raw.id,
    seq: raw.seq,
    role: raw.role === 'user' ? 'user' : 'assistant',
    content: raw.content,
    ...(raw.reasoning ? { reasoning: raw.reasoning } : {}),
    ...(errMeta?.error ? { error: true } : {}),
    ...(errMeta?.errorInfo ? { errorInfo: errMeta.errorInfo } : {}),
    ...(errMeta?.stopped ? { stopped: true } : {}),
    ...(errMeta?.hitStepLimit ? { hitStepLimit: true } : {}),
    ...(errMeta?.followUps ? { followUps: errMeta.followUps } : {}),
    ...(tools && tools.length > 0 ? { tools } : {}),
    ...(cards && cards.length > 0 ? { cards } : {}),
    ...(memory ? { memory } : {}),
    ...(telemetry && telemetry.modelId ? { telemetry } : {}),
    ...(telemetry?.totalDurationMs !== undefined ? { elapsedMs: telemetry.totalDurationMs } : {}),
    createdAtMs: raw.createdAtMs,
  };
}

function readBrowserSessions(scope?: string | null): AssistantSessionDetail[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(browserKey(scope));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AssistantSessionDetail[]) : [];
  } catch {
    return [];
  }
}

function writeBrowserSessions(scope: string | null | undefined, sessions: AssistantSessionDetail[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const sorted = [...sessions]
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAtMs - a.updatedAtMs)
      .slice(0, MAX_BROWSER_SESSIONS);
    localStorage.setItem(browserKey(scope), JSON.stringify(sorted));
  } catch {
    // Ignore quota errors in browser preview
  }
}

export function deriveSessionTitle(prompt: string, fallback = '新对话'): string {
  const cleaned = prompt.replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > 36 ? `${cleaned.slice(0, 36)}…` : cleaned;
}

export function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sess-${crypto.randomUUID()}`;
  }
  return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function listAssistantSessions(
  scope?: string | null,
  limit = 50,
  query?: string,
): Promise<AssistantSessionSummary[]> {
  const safeScope = sanitizeScope(scope);
  const trimmedQuery = query?.trim() ?? '';
  if (native) {
    return invoke<AssistantSessionSummary[]>('assistant_session_list', {
      scope: safeScope,
      limit,
      ...(trimmedQuery ? { query: trimmedQuery } : {}),
    });
  }
  const needle = trimmedQuery.toLowerCase();
  const list = readBrowserSessions(safeScope);
  const matched = needle
    ? list.filter(
        s =>
          s.title.toLowerCase().includes(needle) ||
          s.messages.some(m => m.content.toLowerCase().includes(needle)),
      )
    : list;
  return matched
    .slice(0, limit)
    .map(s => ({
      id: s.id,
      accountScope: s.accountScope,
      title: s.title,
      pinned: s.pinned,
      messageCount: s.messages.length,
      createdAtMs: s.createdAtMs,
      updatedAtMs: s.updatedAtMs,
    }));
}

export async function updateAssistantMessageCards(
  scope: string | null | undefined,
  sessionId: string,
  messageId: string,
  cards: readonly AssistantResultCard[],
): Promise<boolean> {
  const safeScope = sanitizeScope(scope);
  if (native) {
    return invoke<boolean>('assistant_session_update_cards', {
      scope: safeScope,
      sessionId,
      messageId,
      cardsJson: JSON.stringify(cards),
    });
  }
  const all = readBrowserSessions(safeScope);
  const targetSession = all.find(s => s.id === sessionId);
  if (!targetSession) return false;
  const targetMsg = targetSession.messages.find(m => m.id === messageId);
  if (!targetMsg) return false;
  targetMsg.cards = [...cards];
  writeBrowserSessions(safeScope, all);
  return true;
}

export async function loadAssistantSession(
  scope: string | null | undefined,
  sessionId: string,
): Promise<AssistantSessionDetail | null> {
  const safeScope = sanitizeScope(scope);
  if (native) {
    const raw = await invoke<RawRustSessionDetail | null>('assistant_session_load', {
      scope: safeScope,
      sessionId,
    });
    if (!raw) return null;
    return {
      ...raw,
      messages: raw.messages.map(deserializeMessageFromRust),
    };
  }
  return readBrowserSessions(safeScope).find(s => s.id === sessionId) ?? null;
}

export async function saveAssistantTurn(
  scope: string | null | undefined,
  session: {
    id: string;
    title: string;
    pinned?: boolean;
    rollingSummary?: string | null;
    summaryUptoSeq?: number;
    createdAtMs: number;
    updatedAtMs: number;
  },
  messages: readonly StoredUiMessage[],
): Promise<void> {
  const safeScope = sanitizeScope(scope);
  if (native) {
    await invoke('assistant_session_upsert_turn', {
      scope: safeScope,
      session: {
        id: session.id,
        title: session.title,
        ...(session.pinned !== undefined ? { pinned: session.pinned } : {}),
        ...(session.rollingSummary !== undefined ? { rollingSummary: session.rollingSummary } : {}),
        ...(session.summaryUptoSeq !== undefined ? { summaryUptoSeq: session.summaryUptoSeq } : {}),
        createdAtMs: session.createdAtMs,
        updatedAtMs: session.updatedAtMs,
      },
      messages: messages.map(serializeMessageForRust),
    });
    return;
  }

  const all = readBrowserSessions(safeScope);
  const existingIdx = all.findIndex(s => s.id === session.id);
  if (existingIdx >= 0) {
    const existing = all[existingIdx];
    const msgMap = new Map(existing.messages.map(m => [m.id, m]));
    for (const m of messages) msgMap.set(m.id, m);
    all[existingIdx] = {
      ...existing,
      title: session.title || existing.title,
      pinned: session.pinned ?? existing.pinned,
      rollingSummary:
        session.rollingSummary !== undefined ? session.rollingSummary : existing.rollingSummary,
      summaryUptoSeq:
        session.summaryUptoSeq !== undefined
          ? Math.max(existing.summaryUptoSeq, session.summaryUptoSeq)
          : existing.summaryUptoSeq,
      updatedAtMs: session.updatedAtMs,
      messages: [...msgMap.values()].sort((a, b) => a.seq - b.seq),
    };
  } else {
    all.unshift({
      id: session.id,
      accountScope: safeScope,
      title: session.title,
      pinned: session.pinned ?? false,
      rollingSummary: session.rollingSummary ?? null,
      summaryUptoSeq: session.summaryUptoSeq ?? 0,
      createdAtMs: session.createdAtMs,
      updatedAtMs: session.updatedAtMs,
      messages: [...messages].sort((a, b) => a.seq - b.seq),
    });
  }
  writeBrowserSessions(safeScope, all);
}

export async function renameAssistantSession(
  scope: string | null | undefined,
  sessionId: string,
  title: string,
): Promise<void> {
  const safeScope = sanitizeScope(scope);
  if (native) {
    await invoke('assistant_session_rename', { scope: safeScope, sessionId, title });
    return;
  }
  const all = readBrowserSessions(safeScope);
  const target = all.find(s => s.id === sessionId);
  if (target) {
    target.title = title.trim() || target.title;
    writeBrowserSessions(safeScope, all);
  }
}

export async function pinAssistantSession(
  scope: string | null | undefined,
  sessionId: string,
  pinned: boolean,
): Promise<void> {
  const safeScope = sanitizeScope(scope);
  if (native) {
    await invoke('assistant_session_pin', { scope: safeScope, sessionId, pinned });
    return;
  }
  const all = readBrowserSessions(safeScope);
  const target = all.find(s => s.id === sessionId);
  if (target) {
    target.pinned = pinned;
    writeBrowserSessions(safeScope, all);
  }
}

export async function deleteAssistantSession(
  scope: string | null | undefined,
  sessionId: string,
): Promise<void> {
  const safeScope = sanitizeScope(scope);
  clearSessionBranches(safeScope, sessionId);
  if (native) {
    await invoke('assistant_session_delete', { scope: safeScope, sessionId });
    return;
  }
  const next = readBrowserSessions(safeScope).filter(s => s.id !== sessionId);
  writeBrowserSessions(safeScope, next);
}

function branchesKey(scope: string | null | undefined, sessionId: string): string {
  return `${SESSION_BRANCHES_PREFIX}${sanitizeScope(scope)}:${sessionId.trim()}`;
}

export function loadSessionBranches(
  scope: string | null | undefined,
  sessionId: string | null | undefined,
): SessionBranchMap {
  if (!sessionId || typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(branchesKey(scope, sessionId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: SessionBranchMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const seq = Number(k);
      if (!Number.isFinite(seq) || seq < 1 || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const rec = v as Record<string, unknown>;
      const branches = Array.isArray(rec.branches)
        ? (rec.branches as SessionBranchSnapshot[]).filter(
            b => b && typeof b.id === 'string' && Array.isArray(b.messages),
          )
        : [];
      if (branches.length === 0) continue;
      const activeIndex =
        typeof rec.activeIndex === 'number' && Number.isFinite(rec.activeIndex)
          ? Math.max(0, Math.min(branches.length - 1, Math.round(rec.activeIndex)))
          : branches.length - 1;
      out[seq] = { activeIndex, branches };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveSessionBranches(
  scope: string | null | undefined,
  sessionId: string | null | undefined,
  map: SessionBranchMap,
): void {
  if (!sessionId || typeof localStorage === 'undefined') return;
  try {
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(branchesKey(scope, sessionId));
      return;
    }
    localStorage.setItem(branchesKey(scope, sessionId), JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function clearSessionBranches(
  scope: string | null | undefined,
  sessionId: string | null | undefined,
): void {
  if (!sessionId || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(branchesKey(scope, sessionId));
  } catch {
    // ignore storage errors
  }
}

function makeBranchLabel(tail: readonly StoredUiMessage[]): string {
  const firstUser = tail.find(m => m.role === 'user');
  const raw = (firstUser?.content ?? tail[0]?.content ?? '').replace(/\s+/g, ' ').trim();
  return raw.length > 42 ? `${raw.slice(0, 42)}…` : raw || 'Branch';
}

export function snapshotBranchBeforeFork(
  map: SessionBranchMap,
  currentMessages: readonly StoredUiMessage[],
  forkSeq: number,
  nowMs = Date.now(),
): SessionBranchMap {
  const tail = currentMessages.filter(m => m.seq >= forkSeq);
  if (tail.length === 0) return map;
  const existing = map[forkSeq];
  const snapshot: SessionBranchSnapshot = {
    id: `br-${forkSeq}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
    forkSeq,
    createdAtMs: nowMs,
    label: makeBranchLabel(tail),
    messages: tail.map(m => ({ ...m })),
  };
  if (!existing || existing.branches.length === 0) {
    return {
      ...map,
      [forkSeq]: {
        activeIndex: 0,
        branches: [snapshot],
      },
    };
  }
  const nextBranches = existing.branches.map((b, idx) =>
    idx === existing.activeIndex
      ? { ...b, label: snapshot.label, messages: snapshot.messages }
      : b,
  );
  return {
    ...map,
    [forkSeq]: {
      activeIndex: existing.activeIndex,
      branches: nextBranches.slice(-MAX_BRANCHES_PER_FORK),
    },
  };
}

export function commitActiveBranchTail(
  map: SessionBranchMap,
  currentMessages: readonly StoredUiMessage[],
  forkSeq: number,
  options?: { appendNew?: boolean; nowMs?: number },
): SessionBranchMap {
  const tail = currentMessages.filter(m => m.seq >= forkSeq);
  if (tail.length === 0) return map;
  const nowMs = options?.nowMs ?? Date.now();
  const existing = map[forkSeq];
  const snapshot: SessionBranchSnapshot = {
    id: `br-${forkSeq}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
    forkSeq,
    createdAtMs: nowMs,
    label: makeBranchLabel(tail),
    messages: tail.map(m => ({ ...m })),
  };
  if (!existing || existing.branches.length === 0) {
    return {
      ...map,
      [forkSeq]: {
        activeIndex: 0,
        branches: [snapshot],
      },
    };
  }
  if (options?.appendNew) {
    const appended = [...existing.branches, snapshot].slice(-MAX_BRANCHES_PER_FORK);
    return {
      ...map,
      [forkSeq]: {
        activeIndex: appended.length - 1,
        branches: appended,
      },
    };
  }
  const updated = existing.branches.map((b, idx) =>
    idx === existing.activeIndex
      ? { ...b, label: snapshot.label, messages: snapshot.messages }
      : b,
  );
  return {
    ...map,
    [forkSeq]: {
      activeIndex: existing.activeIndex,
      branches: updated,
    },
  };
}

export function selectBranchAtFork(
  map: SessionBranchMap,
  currentMessages: readonly StoredUiMessage[],
  forkSeq: number,
  nextIndex: number,
): { map: SessionBranchMap; messages: StoredUiMessage[] } {
  const group = map[forkSeq];
  if (!group || group.branches.length === 0) {
    return { map, messages: [...currentMessages] };
  }
  const clamped = Math.max(0, Math.min(group.branches.length - 1, Math.round(nextIndex)));
  const savedMap = commitActiveBranchTail(map, currentMessages, forkSeq, { appendNew: false });
  const updatedGroup = savedMap[forkSeq]!;
  const chosen = updatedGroup.branches[clamped];
  const prefix = currentMessages.filter(m => m.seq < forkSeq);
  const nextMap: SessionBranchMap = {
    ...savedMap,
    [forkSeq]: {
      ...updatedGroup,
      activeIndex: clamped,
    },
  };
  return {
    map: nextMap,
    messages: [...prefix, ...chosen.messages.map(m => ({ ...m }))],
  };
}

export async function searchAssistantSessionsHybrid(
  scope: string | null | undefined,
  query: string,
  options?: {
    limit?: number;
    queryVector?: readonly number[];
    modelId?: string;
  },
): Promise<AssistantSessionSearchHit[]> {
  const safeScope = sanitizeScope(scope);
  const trimmedQuery = query.trim();
  const limit = Math.max(1, Math.min(20, options?.limit ?? 6));
  if (!trimmedQuery) return [];

  if (native) {
    try {
      const rows = await invoke<AssistantSessionSearchHit[]>('assistant_session_search_hybrid', {
        scope: safeScope,
        query: trimmedQuery,
        ...(options?.queryVector ? { queryVector: [...options.queryVector] } : {}),
        ...(options?.modelId ? { modelId: options.modelId } : {}),
        limit,
      });
      if (Array.isArray(rows)) {
        return rows.slice(0, limit).map(hit => ({
          sessionId: String(hit.sessionId ?? ''),
          title: String(hit.title ?? ''),
          updatedAtMs: typeof hit.updatedAtMs === 'number' ? hit.updatedAtMs : 0,
          messageCount: typeof hit.messageCount === 'number' ? hit.messageCount : 0,
          snippet: String(hit.snippet ?? ''),
          hybridScore: typeof hit.hybridScore === 'number' ? hit.hybridScore : 0,
          vectorScore: typeof hit.vectorScore === 'number' ? hit.vectorScore : 0,
          matchSource: typeof hit.matchSource === 'string' ? hit.matchSource : 'fallback',
        }));
      }
    } catch {
      // fall through to local hybrid ranker
    }
  }

  const sessions = readBrowserSessions(safeScope);
  return rankSessionsHybridLocal(sessions, trimmedQuery, {
    limit,
    queryVector: options?.queryVector,
  });
}

export type TruncateAssistantSessionOptions = {
  preserveForkSeq?: number;
};

export function pruneSessionBranchesFrom(
  map: SessionBranchMap,
  fromSeq: number,
  options?: TruncateAssistantSessionOptions,
): SessionBranchMap {
  const preserveSeq =
    typeof options?.preserveForkSeq === 'number' && Number.isFinite(options.preserveForkSeq)
      ? options.preserveForkSeq
      : null;
  const next: SessionBranchMap = {};
  for (const [rawKey, group] of Object.entries(map)) {
    const seq = Number(rawKey);
    if (!Number.isFinite(seq) || seq < 1) continue;
    if (seq >= fromSeq && seq !== preserveSeq) continue;
    next[seq] = group;
  }
  return next;
}

function pruneStoredSessionBranchesFrom(
  scope: string | null | undefined,
  sessionId: string,
  fromSeq: number,
  options?: TruncateAssistantSessionOptions,
): void {
  const existing = loadSessionBranches(scope, sessionId);
  const existingCount = Object.keys(existing).length;
  if (existingCount === 0) return;
  const pruned = pruneSessionBranchesFrom(existing, fromSeq, options);
  if (Object.keys(pruned).length !== existingCount) {
    saveSessionBranches(scope, sessionId, pruned);
  }
}

export async function truncateAssistantSessionFrom(
  scope: string | null | undefined,
  sessionId: string,
  fromSeq: number,
  options?: TruncateAssistantSessionOptions,
): Promise<void> {
  const safeScope = sanitizeScope(scope);
  if (native) {
    await invoke('assistant_session_truncate_from', { scope: safeScope, sessionId, fromSeq });
    pruneStoredSessionBranchesFrom(safeScope, sessionId, fromSeq, options);
    return;
  }
  const all = readBrowserSessions(safeScope);
  const target = all.find(s => s.id === sessionId);
  if (target) {
    target.messages = target.messages.filter(m => m.seq < fromSeq);
    if ((target.summaryUptoSeq ?? 0) >= fromSeq || target.messages.length === 0) {
      target.rollingSummary = null;
      target.summaryUptoSeq = 0;
    }
    writeBrowserSessions(safeScope, all);
  }
  pruneStoredSessionBranchesFrom(safeScope, sessionId, fromSeq, options);
}
