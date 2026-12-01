import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import { Bell, Check, CheckCheck, Copy, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  appToastStore,
  clearAppToastHistory,
  markAppToastHistoryRead,
  removeAppToastHistoryItem,
  type AppToastHistoryItem,
} from './appToast';
import { useEscapeHandler } from './escapeStack';
import { popoverMotionProps, TabPill, useMotion } from './MotionProvider';
import { useCopyFeedback } from './useCopyFeedback';
import { useFocusTrap } from './useFocusTrap';

type FilterTab = 'all' | 'error' | 'world';

function formatRelativeTime(ts: number, en: boolean): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 15) return en ? 'Just now' : '刚刚';
  if (diffSec < 60) return en ? `${diffSec}s ago` : `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return en ? `${diffMin}m ago` : `${diffMin} 分钟前`;
  const date = new Date(ts);
  return date.toLocaleTimeString(en ? 'en' : 'zh-CN', { hour: '2-digit', minute: '2-digit' });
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
  const { reduced } = useMotion();

  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = typeof controlledOpen === 'boolean';
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = (next: boolean) => {
    if (!isControlled) setInternalOpen(next);
    onOpenChange?.(next);
  };

  const [tab, setTab] = useState<FilterTab>('all');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const { isCopied, markCopied } = useCopyFeedback(1400);

  const history = useSyncExternalStore(
    appToastStore.subscribe,
    appToastStore.getHistory,
    appToastStore.getHistory,
  );
  const unreadCount = useSyncExternalStore(
    appToastStore.subscribe,
    appToastStore.getUnreadCount,
    appToastStore.getUnreadCount,
  );

  const hasUnreadError = useMemo(
    () => history.some((item) => !item.read && item.tone === 'error'),
    [history],
  );

  const errorCount = useMemo(
    () => history.filter((item) => item.tone === 'error' || item.tone === 'warning').length,
    [history],
  );
  const worldCount = useMemo(
    () => history.filter((item) => item.source === 'world').length,
    [history],
  );

  const filtered = useMemo(() => {
    if (tab === 'error') {
      return history.filter((item) => item.tone === 'error' || item.tone === 'warning');
    }
    if (tab === 'world') {
      return history.filter((item) => item.source === 'world');
    }
    return history;
  }, [history, tab]);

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

  useEffect(() => {
    if (open && unreadCount > 0) {
      markAppToastHistoryRead();
    }
  }, [open, unreadCount]);

  const copyEntry = (item: AppToastHistoryItem) => {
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
            {unreadCount > 9 ? '9+' : unreadCount}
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
                {...popoverMotionProps(reduced, 'bottom')}
              >
                <header className="notifCenterHeader">
                  <h3>{L('通知历史', 'Notification History')}</h3>
                  <div className="notifCenterHeaderActions">
                    <button
                      type="button"
                      disabled={unreadCount === 0}
                      onClick={() => markAppToastHistoryRead()}
                      title={L('全部标记已读', 'Mark all as read')}
                    >
                      <CheckCheck size={13} aria-hidden="true" />
                      <span>{L('全部已读', 'Read all')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={history.length === 0}
                      onClick={() => clearAppToastHistory()}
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
                      ['all', L('全部', 'All'), history.length],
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
                      return (
                        <article
                          key={item.id}
                          className={`notifCenterItem tone-${item.tone}${item.read ? '' : ' is-unread'}`}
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
                          </div>
                          <div className="notifCenterItemBtns">
                            <button
                              type="button"
                              className={'motionCopyBtn' + (copied ? ' is-copied' : '')}
                              aria-label={copied ? L('已复制', 'Copied') : L('复制内容', 'Copy message')}
                              title={copied ? L('已复制', 'Copied') : L('复制内容', 'Copy message')}
                              onClick={() => copyEntry(item)}
                            >
                              {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                            </button>
                            <button
                              type="button"
                              aria-label={L('移除此条记录', 'Remove entry')}
                              title={L('移除此条记录', 'Remove entry')}
                              onClick={() => removeAppToastHistoryItem(item.id)}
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
