import type { AppToastHistoryItem } from './appToast.ts';
import { notificationStateHint, type WorldNotice } from './worldModel.ts';

export const INBOX_RETENTION_MS = 24 * 60 * 60 * 1000;
export const MAX_PERSISTED_ITEMS = 60;
export const MAX_TRACKED_IDS = 200;

export type PersistedInboxItem = AppToastHistoryItem & {
  worldKind?: string;
  hint?: string;
};

export function shouldRetainInboxItem(
  item: Pick<PersistedInboxItem, 'source' | 'tone' | 'updatedAt' | 'retained'>,
  now: number,
  retentionMs = INBOX_RETENTION_MS,
): boolean {
  if (!Number.isFinite(item.updatedAt)) return false;
  if (now - item.updatedAt > retentionMs) return false;
  if (item.source === 'world') return true;
  if (item.tone === 'warning' || item.tone === 'error') return true;
  return item.retained === true;
}

export function isWorldNoticeAlreadyDisplayed(notice: Pick<WorldNotice, 'systemState'>): boolean {
  return notice.systemState === 'ordis-takeover';
}

export type MergeNotificationInboxInput = {
  persisted: readonly PersistedInboxItem[];
  worldNotices: readonly WorldNotice[];
  liveHistory: readonly AppToastHistoryItem[];
  readIds: ReadonlySet<string>;
  dismissedIds: ReadonlySet<string>;
  readBefore: number;
  clearedBefore: number;
  sessionStartedAt: number;
  now: number;
  en: boolean;
  retentionMs?: number;
  maxItems?: number;
};

export function mergeNotificationInbox(input: MergeNotificationInboxInput): PersistedInboxItem[] {
  const {
    persisted,
    worldNotices,
    liveHistory,
    readIds,
    dismissedIds,
    readBefore,
    clearedBefore,
    sessionStartedAt,
    now,
    en,
  } = input;
  const retentionMs = input.retentionMs ?? INBOX_RETENTION_MS;
  const maxItems = input.maxItems ?? MAX_PERSISTED_ITEMS;
  const cutoff = now - retentionMs;

  const map = new Map<string, PersistedInboxItem>();
  const liveHistoryIds = new Set(liveHistory.map((item) => item.id));

  for (const item of persisted) {
    if (dismissedIds.has(item.id)) continue;
    if (item.updatedAt <= clearedBefore) continue;
    if (!shouldRetainInboxItem(item, now, retentionMs)) continue;
    map.set(item.id, {
      ...item,
      read: Boolean(item.read || readIds.has(item.id) || item.updatedAt <= readBefore),
    });
  }

  for (const item of liveHistory) {
    if (dismissedIds.has(item.id)) continue;
    if (item.updatedAt <= clearedBefore) continue;
    if (!shouldRetainInboxItem(item, now, retentionMs)) continue;
    const existing = map.get(item.id);
    const isFreshRepeat =
      !item.read && existing !== undefined && item.count > existing.count && item.updatedAt > readBefore;
    const read = isFreshRepeat
      ? false
      : Boolean(existing?.read || item.read || readIds.has(item.id) || item.updatedAt <= readBefore);
    map.set(item.id, {
      ...existing,
      ...item,
      worldKind: item.source === 'world' ? item.meta || existing?.worldKind : existing?.worldKind,
      read,
    });
  }

  for (const notice of worldNotices.slice(0, 50)) {
    const id = `world:${notice.id}`;
    if (dismissedIds.has(id)) continue;
    const parsedTs = Date.parse(notice.createdAt);
    const ts = Number.isFinite(parsedTs) ? parsedTs : now;
    if (ts <= clearedBefore || ts < cutoff) continue;
    const existing = map.get(id);
    const hint = notice.deliveryError || notificationStateHint(notice.systemState, en) || existing?.hint || undefined;
    const legacyHistorical = !existing && !liveHistoryIds.has(id) && ts < sessionStartedAt;
    const read = Boolean(
      existing?.read ||
        readIds.has(id) ||
        ts <= readBefore ||
        isWorldNoticeAlreadyDisplayed(notice) ||
        legacyHistorical,
    );
    map.set(id, {
      id,
      tone: notice.deliveryError ? 'warning' : 'info',
      title: notice.title,
      message: notice.body,
      count: existing?.count ?? 1,
      createdAt: existing?.createdAt ?? ts,
      updatedAt: Math.max(existing?.updatedAt ?? 0, ts),
      read,
      source: 'world',
      meta: notice.kind,
      worldKind: notice.kind,
      hint,
    });
  }

  return [...map.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, maxItems);
}
