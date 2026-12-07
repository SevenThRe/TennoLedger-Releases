import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import { ArrowUpRight, Bell, Check, CheckCheck, Copy, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  appToastStore,
  clearAppToastHistory,
  isWindowForeground,
  markAppToastHistoryItemsRead,
  markAppToastHistoryRead,
  removeAppToastHistoryItem,
} from './appToast';
import { useWorld } from './WorldProvider';
import {
  MAX_PERSISTED_ITEMS,
  MAX_TRACKED_IDS,
  mergeNotificationInbox,
  type PersistedInboxItem,
} from './notificationCenterModel';
import { useEscapeHandler } from './escapeStack';
import { popoverMotionProps, TabPill, useMotion } from './MotionProvider';
import { useCopyFeedback } from './useCopyFeedback';
import { useFocusTrap } from './useFocusTrap';

type FilterTab = 'all' | 'error' | 'world';

const INBOX_STORAGE_KEY = 'tennoledger.notifications.inbox.v1';
const INBOX_READ_KEY = 'tennoledger.notifications.readIds.v1';
const INBOX_DISMISSED_KEY = 'tennoledger.notifications.dismissedIds.v1';
const INBOX_READ_BEFORE_KEY = 'tennoledger.notifications.readBefore.v1';
const INBOX_CLEARED_BEFORE_KEY = 'tennoledger.notifications.clearedBefore.v1';
const EXPIRY_TICK_MS = 5 * 60 * 1000;

function readStoredList<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeStoredList(key: string, items: readonly unknown[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors.
  }
}

function readStoredTimestamp(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeStoredTimestamp(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(Math.max(0, Math.floor(value))));
  } catch {
    // Ignore storage quota errors.
  }
}

function formatRelativeTime(ts: number, en: boolean): string {
  const now = Date.now();
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 15) return en ? 'Just now' : '刚刚';
  if (diffSec < 60) return en ? `${diffSec}s ago` : `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return en ? `${diffMin}m ago` : `${diffMin} 分钟前`;
  const date = new Date(ts);
  const today = new Date(now);
  const timeText = date.toLocaleTimeString(en ? 'en' : 'zh-CN', { hour: '2-digit', minute: '2-digit' });
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  return sameDay ? timeText : en ? `Yesterday ${timeText}` : `昨天 ${timeText}`;
}

export default function NotificationCenter({
  open: controlledOpen,
  onOpenChange,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);
  const motion = useMotion(); const { reduced } = motion;
  const world = useWorld();

  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = typeof controlledOpen === 'boolean';
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = (next: boolean) => {
    if (!isControlled) setInternalOpen(next);
    onOpenChange?.(next);
  };

  const sessionStartedAtRef = useRef(Date.now());
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [windowForeground, setWindowForeground] = useState(() => isWindowForeground());
  const [tab, setTab] = useState<FilterTab>('all');
  const [persisted, setPersisted] = useState<PersistedInboxItem[]>(() =>
    readStoredList<PersistedInboxItem>(INBOX_STORAGE_KEY).slice(0, MAX_PERSISTED_ITEMS),
  );
  const [readIds, setReadIds] = useState<Set<string>>(
    () => new Set(readStoredList<string>(INBOX_READ_KEY).slice(-MAX_TRACKED_IDS)),
  );
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(
    () => new Set(readStoredList<string>(INBOX_DISMISSED_KEY).slice(-MAX_TRACKED_IDS)),
  );
  const [readBefore, setReadBefore] = useState<number>(() => readStoredTimestamp(INBOX_READ_BEFORE_KEY));
  const [clearedBefore, setClearedBefore] = useState<number>(() => readStoredTimestamp(INBOX_CLEARED_BEFORE_KEY));

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const { isCopied, markCopied } = useCopyFeedback(1400);

  const liveHistory = useSyncExternalStore(
    appToastStore.subscribe,
    appToastStore.getHistory,
    appToastStore.getHistory,
  );

  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), EXPIRY_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!open) return;
    setNowTick(Date.now());
    const syncForeground = () => setWindowForeground(isWindowForeground());
    syncForeground();
    document.addEventListener('visibilitychange', syncForeground);
    window.addEventListener('focus', syncForeground);
    window.addEventListener('blur', syncForeground);
    return () => {
      document.removeEventListener('visibilitychange', syncForeground);
      window.removeEventListener('focus', syncForeground);
      window.removeEventListener('blur', syncForeground);
    };
  }, [open]);

  const mergedHistory = useMemo<PersistedInboxItem[]>(
    () =>
      mergeNotificationInbox({
        persisted,
        worldNotices: world.status.notifications,
        liveHistory,
        readIds,
        dismissedIds,
        readBefore,
        clearedBefore,
        sessionStartedAt: sessionStartedAtRef.current,
        now: nowTick,
        en,
      }),
    [persisted, world.status.notifications, liveHistory, readIds, dismissedIds, readBefore, clearedBefore, nowTick, en],
  );

  useEffect(() => {
    writeStoredList(INBOX_STORAGE_KEY, mergedHistory);
  }, [mergedHistory]);

  const unreadCount = useMemo(
    () => mergedHistory.reduce((sum, item) => sum + (item.read ? 0 : 1), 0),
    [mergedHistory],
  );

  const hasUnreadError = useMemo(
    () => mergedHistory.some((item) => !item.read && item.tone === 'error'),
    [mergedHistory],
  );

  const errorCount = useMemo(
    () => mergedHistory.filter((item) => item.tone === 'error' || item.tone === 'warning').length,
    [mergedHistory],
  );
  const worldCount = useMemo(
    () => mergedHistory.filter((item) => item.source === 'world').length,
    [mergedHistory],
  );

  const filtered = useMemo(() => {
    if (tab === 'error') {
      return mergedHistory.filter((item) => item.tone === 'error' || item.tone === 'warning');
    }
    if (tab === 'world') {
      return mergedHistory.filter((item) => item.source === 'world');
    }
    return mergedHistory;
  }, [mergedHistory, tab]);

  useEscapeHandler(open, () => setOpen(false));
  useFocusTrap(open, panelRef, { autoFocus: true, restoreFocus: true });

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const markReadByIds = (ids: readonly string[]) => {
    if (!ids.length) return;
    markAppToastHistoryItemsRead(ids);
    const idSet = new Set(ids);
    setReadIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      const bounded = [...next].slice(-MAX_TRACKED_IDS);
      writeStoredList(INBOX_READ_KEY, bounded);
      return new Set(bounded);
    });
    setPersisted((prev) => prev.map((item) => (idSet.has(item.id) ? { ...item, read: true } : item)));
  };

  useEffect(() => {
    if (!open || !windowForeground) return;
    const unreadItems = mergedHistory.filter((item) => !item.read);
    if (!unreadItems.length) return;
    if (tab !== 'all') {
      const hasOutsideTab = unreadItems.some((item) =>
        tab === 'error' ? item.tone !== 'error' && item.tone !== 'warning' : item.source !== 'world',
      );
      if (hasOutsideTab) setTab('all');
    }
    const unreadIds = unreadItems.map((item) => item.id);
    const maxUpdatedAt = unreadItems.reduce((max, item) => Math.max(max, item.updatedAt), 0);
    markAppToastHistoryItemsRead(unreadIds);
    setReadBefore((prev) => {
      const next = Math.max(prev, maxUpdatedAt);
      if (next !== prev) writeStoredTimestamp(INBOX_READ_BEFORE_KEY, next);
      return next;
    });
    setReadIds((prev) => {
      const next = new Set(prev);
      for (const id of unreadIds) next.add(id);
      const bounded = [...next].slice(-MAX_TRACKED_IDS);
      writeStoredList(INBOX_READ_KEY, bounded);
      return new Set(bounded);
    });
    setPersisted((prev) => {
      const idSet = new Set(unreadIds);
      return prev.map((item) => (idSet.has(item.id) ? { ...item, read: true } : item));
    });
  }, [open, windowForeground, mergedHistory, tab]);

  const handleMarkAllRead = () => {
    const markedAt = Math.max(
      Date.now(),
      mergedHistory.reduce((max, item) => Math.max(max, item.updatedAt), 0),
    );
    markAppToastHistoryRead();
    setReadBefore((prev) => {
      const next = Math.max(prev, markedAt);
      writeStoredTimestamp(INBOX_READ_BEFORE_KEY, next);
      return next;
    });
    markReadByIds(mergedHistory.map((item) => item.id));
  };

  const handleClearAll = () => {
    const clearedAt = Math.max(
      Date.now(),
      mergedHistory.reduce((max, item) => Math.max(max, item.updatedAt), 0),
    );
    const allIds = mergedHistory.map((item) => item.id);
    clearAppToastHistory();
    setPersisted([]);
    writeStoredList(INBOX_STORAGE_KEY, []);
    setClearedBefore((prev) => {
      const next = Math.max(prev, clearedAt);
      writeStoredTimestamp(INBOX_CLEARED_BEFORE_KEY, next);
      return next;
    });
    setDismissedIds((prev) => {
      const next = new Set(prev);
      for (const id of allIds) next.add(id);
      const bounded = [...next].slice(-MAX_TRACKED_IDS);
      writeStoredList(INBOX_DISMISSED_KEY, bounded);
      return new Set(bounded);
    });
  };

  const handleRemoveItem = (id: string) => {
    removeAppToastHistoryItem(id);
    setPersisted((prev) => prev.filter((item) => item.id !== id));
    setDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      const bounded = [...next].slice(-MAX_TRACKED_IDS);
      writeStoredList(INBOX_DISMISSED_KEY, bounded);
      return new Set(bounded);
    });
  };

  const handleNavigateItem = (item: PersistedInboxItem) => {
    markReadByIds([item.id]);
    const kind = item.worldKind || item.meta || '';
    if (item.source === 'world' && kind && kind !== 'test') {
      window.dispatchEvent(new CustomEvent('tennoledger-world-notice-open', { detail: { kind } }));
      setOpen(false);
    }
  };

  const copyEntry = (item: PersistedInboxItem) => {
    const text = item.title ? `${item.title}\n${item.message}` : item.message;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => markCopied(item.id)).catch(() => {});
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="notifCenterTrigger"
        aria-label={L('通知历史', 'Notification history')}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={L('通知历史', 'Notification history')}
        onClick={() => setOpen(!open)}
      >
        <Bell size={15} strokeWidth={1.8} aria-hidden="true" />
        {unreadCount > 0 && (
          <span className={'notifCenterBadge' + (hasUnreadError ? ' has-error' : '')}>
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <m.section
                ref={panelRef}
                key="notif-center-panel"
                role="dialog"
                aria-modal="true"
                aria-label={L('通知历史', 'Notification history')}
                className="notifCenterPanel"
                tabIndex={-1}
                {...popoverMotionProps(motion, 'bottom')}
              >
                <header className="notifCenterHeader">
                  <h3>
                    {L('通知中心', 'Notifications')}
                    {unreadCount > 0 && <small className="notifCenterUnreadPill">{unreadCount}</small>}
                  </h3>
                  <div className="notifCenterHeaderActions">
                    <button
                      type="button"
                      disabled={unreadCount === 0}
                      onClick={handleMarkAllRead}
                      title={L('全部标记已读', 'Mark all as read')}
                    >
                      <CheckCheck size={13} aria-hidden="true" />
                      <span>{L('全部已读', 'Read all')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={mergedHistory.length === 0}
                      onClick={handleClearAll}
                      title={L('清空历史记录', 'Clear history')}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      <span>{L('清空', 'Clear')}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={L('关闭通知历史', 'Close notification history')}
                      onClick={() => setOpen(false)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </div>
                </header>

                <div className="notifCenterTabs" role="tablist" aria-label={L('消息筛选', 'Filter notifications')}>
                  {(
                    [
                      ['all', L('全部', 'All'), mergedHistory.length],
                      ['error', L('警告/错误', 'Issues'), errorCount],
                      ['world', L('世界提醒', 'World'), worldCount],
                    ] as const
                  ).map(([id, label, count]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      className="motionTabBtn"
                      aria-selected={tab === id}
                      onClick={() => setTab(id)}
                    >
                      {tab === id && <TabPill layoutId="notif-center-tab" className="motionTabPill" />}
                      <span className="motionTabLabel">{label}</span>
                      {count > 0 && <small>{count}</small>}
                    </button>
                  ))}
                </div>

                <div className="notifCenterList">
                  {filtered.length === 0 ? (
                    <div className="notifCenterEmpty">
                      {tab === 'error'
                        ? L('暂无警告或错误记录', 'No recent warnings or errors')
                        : tab === 'world'
                          ? L('暂无世界提醒记录', 'No recent world alerts')
                          : L('暂无近期消息', 'No recent notifications')}
                    </div>
                  ) : (
                    filtered.map((item) => {
                      const copied = isCopied(item.id);
                      const canNavigate =
                        item.source === 'world' && Boolean(item.worldKind || item.meta) && (item.worldKind || item.meta) !== 'test';
                      return (
                        <article
                          key={item.id}
                          className={`notifCenterItem tone-${item.tone}${item.read ? '' : ' is-unread'}${canNavigate ? ' is-actionable' : ''}`}
                          onClick={() => {
                            if (!item.read) markReadByIds([item.id]);
                          }}
                        >
                          <span className="notifCenterDot" aria-hidden="true" />
                          <div className="notifCenterContent">
                            <div className="notifCenterMeta">
                              <span>
                                {item.source === 'world'
                                  ? L('世界提醒', 'World')
                                  : item.tone === 'error'
                                    ? L('错误', 'Error')
                                    : item.tone === 'warning'
                                      ? L('警告', 'Warning')
                                      : item.tone === 'success'
                                        ? L('完成', 'Success')
                                        : L('提示', 'Info')}
                              </span>
                              <span>·</span>
                              <time>{formatRelativeTime(item.updatedAt, en)}</time>
                              {item.count > 1 && <span className="appToastCount">×{item.count}</span>}
                            </div>
                            {item.title && <strong>{item.title}</strong>}
                            <p>{item.message}</p>
                            {item.hint && <small className="notifCenterHint">{item.hint}</small>}
                            {canNavigate && (
                              <button
                                type="button"
                                className="notifCenterJumpBtn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleNavigateItem(item);
                                }}
                              >
                                <span>{L('前往查看', 'Open view')}</span>
                                <ArrowUpRight size={12} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                          <div className="notifCenterItemBtns">
                            <button
                              type="button"
                              className={'motionCopyBtn' + (copied ? ' is-copied' : '')}
                              aria-label={copied ? L('已复制', 'Copied') : L('复制内容', 'Copy message')}
                              title={copied ? L('已复制', 'Copied') : L('复制内容', 'Copy message')}
                              onClick={(e) => {
                                e.stopPropagation();
                                copyEntry(item);
                              }}
                            >
                              {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                            </button>
                            <button
                              type="button"
                              aria-label={L('移除此条记录', 'Remove entry')}
                              title={L('移除此条记录', 'Remove entry')}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRemoveItem(item.id);
                              }}
                            >
                              <X size={13} aria-hidden="true" />
                            </button>
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </m.section>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
