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
import type { FollowUpChip } from './suggestionsModel.ts';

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

const BROWSER_SESSIONS_PREFIX = 'tennoledger.assistant.sessions.v1:';
const MAX_BROWSER_SESSIONS = 12;

function sanitizeScope(scope?: string | null): string {
  if (!scope) return 'default';
  const cleaned = scope.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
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
  if (native) {
    await invoke('assistant_session_delete', { scope: safeScope, sessionId });
    return;
  }
  const next = readBrowserSessions(safeScope).filter(s => s.id !== sessionId);
  writeBrowserSessions(safeScope, next);
}

export async function truncateAssistantSessionFrom(
  scope: string | null | undefined,
  sessionId: string,
  fromSeq: number,
): Promise<void> {
  const safeScope = sanitizeScope(scope);
  if (native) {
    await invoke('assistant_session_truncate_from', { scope: safeScope, sessionId, fromSeq });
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
}
