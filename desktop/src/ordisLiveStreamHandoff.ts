import { emit, listen } from '@tauri-apps/api/event';
import { native } from './api.ts';
import type { AssistantToolActivity } from './assistantClient.ts';
import type { AssistantResultCard } from './assistantConfigModel.ts';

export const ORDIS_STREAM_HANDOFF_CHANNEL = 'tennoledger-ordis-stream-handoff-v1';
export const ORDIS_STREAM_HANDOFF_EVENT = 'tennoledger:ordis-stream-handoff';
export const NATIVE_STREAM_HANDOFF_EVENT = 'ordis-stream-handoff';

const STORAGE_HANDOFF_KEY = 'tennoledger.ordis.streamHandoff.active.v1';
const HANDOFF_TTL_MS = 10 * 60_000;
const MAX_TRACKED_HANDOFFS = 16;

export type LiveStreamHandoffSnapshot = {
  handoffId: string;
  sessionId: string;
  accountScope: string;
  startedAtMs: number;
  status: 'streaming' | 'done' | 'error' | 'aborted';
  userPrompt: string;
  assistantContent: string;
  reasoningContent: string;
  toolLabel: string | null;
  tools: AssistantToolActivity[];
  cards: AssistantResultCard[];
  errorDetail?: string | null;
};

type HandoffRecord = {
  snapshot: LiveStreamHandoffSnapshot;
  consumed: boolean;
  recordedAtMs: number;
  seq: number;
  rev: number;
};

type HandoffWireMessage =
  | { kind: 'begin'; originId: string; rev?: number; snapshot: LiveStreamHandoffSnapshot }
  | {
      kind: 'patch';
      originId: string;
      handoffId: string;
      rev?: number;
      snapshot: LiveStreamHandoffSnapshot;
    }
  | { kind: 'consumed'; originId: string; handoffId: string }
  | { kind: 'abort'; originId: string; handoffId: string; rev?: number };

const INSTANCE_ORIGIN_ID = `ordis-handoff-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;

const handoffRecords = new Map<string, HandoffRecord>();
const subscribersById = new Map<string, Set<(snap: LiveStreamHandoffSnapshot) => void>>();
const abortCallbacksById = new Map<string, Set<() => void>>();

let sequenceCounter = 0;
let transportInitialized = false;
let broadcastChannel: BroadcastChannel | null = null;

function cloneSnapshot(snap: LiveStreamHandoffSnapshot): LiveStreamHandoffSnapshot {
  return {
    handoffId: snap.handoffId,
    sessionId: snap.sessionId,
    accountScope: snap.accountScope,
    startedAtMs: snap.startedAtMs,
    status: snap.status,
    userPrompt: snap.userPrompt,
    assistantContent: snap.assistantContent,
    reasoningContent: snap.reasoningContent,
    toolLabel: snap.toolLabel,
    tools: Array.isArray(snap.tools) ? snap.tools.map(item => ({ ...item })) : [],
    cards: Array.isArray(snap.cards) ? [...snap.cards] : [],
    ...(snap.errorDetail !== undefined ? { errorDetail: snap.errorDetail } : {}),
  };
}

function isValidSnapshotShape(value: unknown): value is LiveStreamHandoffSnapshot {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.handoffId === 'string' &&
    candidate.handoffId.length > 0 &&
    typeof candidate.sessionId === 'string' &&
    typeof candidate.accountScope === 'string' &&
    typeof candidate.startedAtMs === 'number' &&
    (candidate.status === 'streaming' ||
      candidate.status === 'done' ||
      candidate.status === 'error' ||
      candidate.status === 'aborted') &&
    typeof candidate.userPrompt === 'string' &&
    typeof candidate.assistantContent === 'string' &&
    typeof candidate.reasoningContent === 'string' &&
    Array.isArray(candidate.tools) &&
    Array.isArray(candidate.cards)
  );
}

function persistStorageSnapshot(record: HandoffRecord | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!record || record.consumed || record.snapshot.status === 'aborted') {
      localStorage.removeItem(STORAGE_HANDOFF_KEY);
      return;
    }
    localStorage.setItem(
      STORAGE_HANDOFF_KEY,
      JSON.stringify({
        snapshot: record.snapshot,
        consumed: record.consumed,
        recordedAtMs: record.recordedAtMs,
      }),
    );
  } catch {
    // Ignore storage quota or sandbox restrictions
  }
}

function hydrateFromStorageIfNeeded(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const raw = localStorage.getItem(STORAGE_HANDOFF_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as {
      snapshot?: unknown;
      consumed?: boolean;
      recordedAtMs?: number;
    };
    if (!isValidSnapshotShape(parsed?.snapshot)) return;
    const recordedAtMs =
      typeof parsed.recordedAtMs === 'number' && Number.isFinite(parsed.recordedAtMs)
        ? parsed.recordedAtMs
        : Date.now();
    if (Date.now() - recordedAtMs > HANDOFF_TTL_MS) {
      localStorage.removeItem(STORAGE_HANDOFF_KEY);
      return;
    }
    if (!handoffRecords.has(parsed.snapshot.handoffId)) {
      sequenceCounter += 1;
      handoffRecords.set(parsed.snapshot.handoffId, {
        snapshot: cloneSnapshot(parsed.snapshot),
        consumed: Boolean(parsed.consumed),
        recordedAtMs,
        seq: sequenceCounter,
        rev: 1,
      });
    }
  } catch {
    // Ignore malformed storage data
  }
}

function pruneExpiredHandoffs(): void {
  const now = Date.now();
  for (const [id, rec] of handoffRecords) {
    if (now - rec.recordedAtMs > HANDOFF_TTL_MS) {
      handoffRecords.delete(id);
      subscribersById.delete(id);
      abortCallbacksById.delete(id);
    }
  }
  while (handoffRecords.size > MAX_TRACKED_HANDOFFS) {
    const oldestKey = handoffRecords.keys().next().value;
    if (!oldestKey) break;
    handoffRecords.delete(oldestKey);
  }
}

function notifySubscribers(handoffId: string, snap: LiveStreamHandoffSnapshot): void {
  const listeners = subscribersById.get(handoffId);
  if (!listeners || listeners.size === 0) return;
  const copy = cloneSnapshot(snap);
  for (const listener of [...listeners]) {
    try {
      listener(cloneSnapshot(copy));
    } catch {
      // Isolate subscriber errors
    }
  }
}

function fireAbortCallbacks(handoffId: string): void {
  const callbacks = abortCallbacksById.get(handoffId);
  if (!callbacks || callbacks.size === 0) return;
  abortCallbacksById.delete(handoffId);
  for (const cb of [...callbacks]) {
    try {
      cb();
    } catch {
      // Isolate abort callback errors
    }
  }
}

function applyIncomingWireMessage(msg: unknown): void {
  if (!msg || typeof msg !== 'object') return;
  const envelope = msg as Partial<HandoffWireMessage>;
  if (!envelope.originId || envelope.originId === INSTANCE_ORIGIN_ID) return;

  if (envelope.kind === 'begin' && isValidSnapshotShape(envelope.snapshot)) {
    pruneExpiredHandoffs();
    const existing = handoffRecords.get(envelope.snapshot.handoffId);
    const incomingRev = typeof envelope.rev === 'number' && Number.isFinite(envelope.rev) ? envelope.rev : 1;
    if (existing) {
      if (existing.snapshot.status !== 'streaming') return;
      if (incomingRev <= existing.rev) return;
    }
    sequenceCounter += 1;
    const snap = cloneSnapshot(envelope.snapshot);
    handoffRecords.set(snap.handoffId, {
      snapshot: snap,
      consumed: existing?.consumed ?? false,
      recordedAtMs: Date.now(),
      seq: existing?.seq ?? sequenceCounter,
      rev: incomingRev,
    });
    notifySubscribers(snap.handoffId, snap);
    return;
  }

  if (
    envelope.kind === 'patch' &&
    typeof envelope.handoffId === 'string' &&
    isValidSnapshotShape(envelope.snapshot)
  ) {
    const existing = handoffRecords.get(envelope.handoffId);
    if (existing) {
      if (existing.snapshot.status === 'aborted') {
        return;
      }
      if (
        (existing.snapshot.status === 'done' || existing.snapshot.status === 'error') &&
        envelope.snapshot.status === 'streaming'
      ) {
        return;
      }
      if (typeof envelope.rev === 'number' && Number.isFinite(envelope.rev) && envelope.rev <= existing.rev) {
        return;
      }
    }
    const snap = cloneSnapshot(envelope.snapshot);
    sequenceCounter += 1;
    const nextRev =
      typeof envelope.rev === 'number' && Number.isFinite(envelope.rev)
        ? envelope.rev
        : (existing?.rev ?? 0) + 1;
    handoffRecords.set(envelope.handoffId, {
      snapshot: snap,
      consumed: existing?.consumed ?? false,
      recordedAtMs: Date.now(),
      seq: existing?.seq ?? sequenceCounter,
      rev: nextRev,
    });
    notifySubscribers(envelope.handoffId, snap);
    return;
  }

  if (envelope.kind === 'consumed' && typeof envelope.handoffId === 'string') {
    const existing = handoffRecords.get(envelope.handoffId);
    if (existing) {
      existing.consumed = true;
    }
    return;
  }

  if (envelope.kind === 'abort' && typeof envelope.handoffId === 'string') {
    const existing = handoffRecords.get(envelope.handoffId);
    if (existing && existing.snapshot.status !== 'aborted') {
      existing.snapshot = {
        ...existing.snapshot,
        status: 'aborted',
      };
      existing.consumed = true;
      notifySubscribers(envelope.handoffId, existing.snapshot);
    }
    fireAbortCallbacks(envelope.handoffId);
  }
}

function ensureTransportsInitialized(): void {
  if (transportInitialized) return;
  transportInitialized = true;

  if (typeof BroadcastChannel === 'function') {
    try {
      const channel = new BroadcastChannel(ORDIS_STREAM_HANDOFF_CHANNEL);
      channel.onmessage = (event: MessageEvent<unknown>) => {
        applyIncomingWireMessage(event.data);
      };
      const maybeNodeChannel = channel as BroadcastChannel & { unref?: () => void };
      if (typeof maybeNodeChannel.unref === 'function') {
        maybeNodeChannel.unref();
      }
      broadcastChannel = channel;
    } catch {
      broadcastChannel = null;
    }
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(ORDIS_STREAM_HANDOFF_EVENT, (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      applyIncomingWireMessage(detail);
    });
  }

  if (native) {
    void listen<unknown>(NATIVE_STREAM_HANDOFF_EVENT, event => {
      applyIncomingWireMessage(event.payload);
    }).catch(() => {});
  }
}

function broadcastWireMessage(message: HandoffWireMessage): void {
  ensureTransportsInitialized();

  if (broadcastChannel) {
    try {
      broadcastChannel.postMessage(message);
    } catch {
      // Ignore closed channel errors
    }
  }

  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent<HandoffWireMessage>(ORDIS_STREAM_HANDOFF_EVENT, { detail: message }),
      );
    } catch {
      // Ignore non-DOM environments
    }
  }

  if (native) {
    void emit(NATIVE_STREAM_HANDOFF_EVENT, message).catch(() => {});
  }
}

export function beginLiveStreamHandoff(initial: LiveStreamHandoffSnapshot): void {
  if (!initial || !initial.handoffId) return;
  ensureTransportsInitialized();
  pruneExpiredHandoffs();

  const snapshot = cloneSnapshot(initial);
  sequenceCounter += 1;
  const record: HandoffRecord = {
    snapshot,
    consumed: false,
    recordedAtMs: Date.now(),
    seq: sequenceCounter,
    rev: 1,
  };
  handoffRecords.set(snapshot.handoffId, record);
  persistStorageSnapshot(record);
  notifySubscribers(snapshot.handoffId, snapshot);
  broadcastWireMessage({
    kind: 'begin',
    originId: INSTANCE_ORIGIN_ID,
    rev: record.rev,
    snapshot: cloneSnapshot(snapshot),
  });
}

export function publishLiveStreamHandoffPatch(
  handoffId: string,
  patch: Partial<LiveStreamHandoffSnapshot>,
): LiveStreamHandoffSnapshot | null {
  if (!handoffId) return null;
  ensureTransportsInitialized();
  hydrateFromStorageIfNeeded();

  const record = handoffRecords.get(handoffId);
  if (!record) return null;

  const current = record.snapshot;
  if (current.status === 'aborted') {
    return cloneSnapshot(current);
  }
  if ((current.status === 'done' || current.status === 'error') && patch.status === 'streaming') {
    return cloneSnapshot(current);
  }

  const merged: LiveStreamHandoffSnapshot = cloneSnapshot({
    ...current,
    ...patch,
    handoffId: current.handoffId,
  });

  record.snapshot = merged;
  record.recordedAtMs = Date.now();
  record.rev += 1;
  if (!record.consumed && merged.status !== 'aborted') {
    persistStorageSnapshot(record);
  } else if (merged.status === 'aborted') {
    persistStorageSnapshot(null);
  }

  notifySubscribers(handoffId, merged);
  broadcastWireMessage({
    kind: 'patch',
    originId: INSTANCE_ORIGIN_ID,
    handoffId,
    rev: record.rev,
    snapshot: cloneSnapshot(merged),
  });

  if (merged.status === 'aborted') {
    fireAbortCallbacks(handoffId);
  }

  return cloneSnapshot(merged);
}

export function peekActiveLiveStreamHandoff(
  accountScope?: string | null,
): LiveStreamHandoffSnapshot | null {
  ensureTransportsInitialized();
  hydrateFromStorageIfNeeded();
  pruneExpiredHandoffs();

  const targetScope = typeof accountScope === 'string' ? accountScope.trim() : '';
  let best: HandoffRecord | null = null;
  for (const record of handoffRecords.values()) {
    if (record.consumed || record.snapshot.status === 'aborted') continue;
    if (targetScope && record.snapshot.accountScope !== targetScope) continue;
    if (!best || record.seq > best.seq) {
      best = record;
    }
  }
  return best ? cloneSnapshot(best.snapshot) : null;
}

export function consumeActiveLiveStreamHandoff(
  accountScope?: string | null,
): LiveStreamHandoffSnapshot | null {
  ensureTransportsInitialized();
  hydrateFromStorageIfNeeded();
  pruneExpiredHandoffs();

  const targetScope = typeof accountScope === 'string' ? accountScope.trim() : '';
  let best: HandoffRecord | null = null;
  for (const record of handoffRecords.values()) {
    if (record.consumed || record.snapshot.status === 'aborted') continue;
    if (targetScope && record.snapshot.accountScope !== targetScope) continue;
    if (!best || record.seq > best.seq) {
      best = record;
    }
  }
  if (!best) return null;

  best.consumed = true;
  persistStorageSnapshot(null);
  broadcastWireMessage({
    kind: 'consumed',
    originId: INSTANCE_ORIGIN_ID,
    handoffId: best.snapshot.handoffId,
  });

  return cloneSnapshot(best.snapshot);
}

export function getLiveStreamHandoffSnapshot(handoffId: string): LiveStreamHandoffSnapshot | null {
  if (!handoffId) return null;
  ensureTransportsInitialized();
  hydrateFromStorageIfNeeded();
  const record = handoffRecords.get(handoffId);
  return record ? cloneSnapshot(record.snapshot) : null;
}

export function subscribeLiveStreamHandoff(
  handoffId: string,
  onUpdate: (snap: LiveStreamHandoffSnapshot) => void,
): () => void {
  if (!handoffId) return () => {};
  ensureTransportsInitialized();
  let set = subscribersById.get(handoffId);
  if (!set) {
    set = new Set();
    subscribersById.set(handoffId, set);
  }
  set.add(onUpdate);
  return () => {
    const currentSet = subscribersById.get(handoffId);
    if (!currentSet) return;
    currentSet.delete(onUpdate);
    if (currentSet.size === 0) {
      subscribersById.delete(handoffId);
    }
  };
}

export function onLiveStreamHandoffAbort(handoffId: string, onAbort: () => void): () => void {
  if (!handoffId) return () => {};
  ensureTransportsInitialized();
  const existing = handoffRecords.get(handoffId);
  if (existing?.snapshot.status === 'aborted') {
    onAbort();
    return () => {};
  }
  let set = abortCallbacksById.get(handoffId);
  if (!set) {
    set = new Set();
    abortCallbacksById.set(handoffId, set);
  }
  set.add(onAbort);
  return () => {
    const currentSet = abortCallbacksById.get(handoffId);
    if (!currentSet) return;
    currentSet.delete(onAbort);
    if (currentSet.size === 0) {
      abortCallbacksById.delete(handoffId);
    }
  };
}

export function requestAbortLiveStreamHandoff(
  handoffId: string,
  onAbortRequested?: () => void,
): void {
  if (!handoffId) return;
  ensureTransportsInitialized();
  hydrateFromStorageIfNeeded();

  const record = handoffRecords.get(handoffId);
  if (record && record.snapshot.status !== 'aborted') {
    record.snapshot = {
      ...record.snapshot,
      status: 'aborted',
    };
    record.consumed = true;
    record.recordedAtMs = Date.now();
    persistStorageSnapshot(null);
    notifySubscribers(handoffId, record.snapshot);
  } else {
    persistStorageSnapshot(null);
  }

  fireAbortCallbacks(handoffId);
  onAbortRequested?.();

  broadcastWireMessage({
    kind: 'abort',
    originId: INSTANCE_ORIGIN_ID,
    handoffId,
  });
}

export function resetLiveStreamHandoffStoreForTests(): void {
  handoffRecords.clear();
  subscribersById.clear();
  abortCallbacksById.clear();
  sequenceCounter = 0;
  persistStorageSnapshot(null);
}
