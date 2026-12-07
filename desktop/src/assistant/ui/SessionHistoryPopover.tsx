import {
  Check,
  History,
  MessageSquare,
  Pencil,
  Pin,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { popoverMotionProps, useMotion } from '../../MotionProvider';
import type { AssistantSessionSummary } from '../sessionRuntime';

function formatRelativeTime(tsMs: number, en: boolean): string {
  const diffMin = Math.max(0, Math.round((Date.now() - tsMs) / 60_000));
  if (diffMin < 1) return en ? 'now' : '刚刚';
  if (diffMin < 60) return en ? `${diffMin}m` : `${diffMin}分钟前`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return en ? `${diffH}h` : `${diffH}小时前`;
  const diffD = Math.round(diffH / 24);
  return en ? `${diffD}d` : `${diffD}天前`;
}

export default function SessionHistoryPopover({
  open,
  en,
  sessions,
  activeSessionId,
  disabled,
  variant = 'popover',
  onClose,
  onSelect,
  onNewSession,
  onRename,
  onTogglePin,
  onDelete,
  onSearch,
}: {
  open: boolean;
  en: boolean;
  sessions: readonly AssistantSessionSummary[];
  activeSessionId: string | null;
  disabled: boolean;
  variant?: 'popover' | 'sidebar';
  onClose: () => void;
  onSelect: (sessionId: string) => void;
  onNewSession: () => void;
  onRename: (sessionId: string, nextTitle: string) => void;
  onTogglePin: (sessionId: string, pinned: boolean) => void;
  onDelete: (sessionId: string) => void;
  onSearch?: (query: string) => void;
}) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const motion = useMotion(); const { reduced } = motion;
  const [filter, setFilter] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);
  const lastDispatchedQueryRef = useRef('');
  const isSidebar = variant === 'sidebar';

  useEffect(() => {
    if (!open) {
      setEditingId(null);
      setFilter('');
      if (lastDispatchedQueryRef.current !== '') {
        lastDispatchedQueryRef.current = '';
        onSearch?.('');
      }
      return;
    }
    if (isSidebar) return;
    const onPointerDown = (e: PointerEvent) => {
      if (boxRef.current && e.target instanceof Node && boxRef.current.contains(e.target)) {
        return;
      }
      onClose();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, [open, isSidebar, onClose, onSearch]);

  useEffect(() => {
    if (!open || !onSearch) return;
    const trimmed = filter.trim();
    if (trimmed === lastDispatchedQueryRef.current) return;
    const timer = setTimeout(() => {
      lastDispatchedQueryRef.current = trimmed;
      onSearch(trimmed);
    }, 220);
    return () => clearTimeout(timer);
  }, [open, filter, onSearch]);

  const filtered = useMemo(() => {
    if (onSearch) return sessions;
    const q = filter.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(s => s.title.toLowerCase().includes(q));
  }, [sessions, filter, onSearch]);

  return (
    <AnimatePresence>
      {open && (
        <m.div
          key={isSidebar ? 'session-history-sidebar' : 'session-history-popover'}
          ref={boxRef}
          className={isSidebar ? 'cmdSessionSidebar' : 'cmdSessionPopover'}
          role={isSidebar ? 'complementary' : 'dialog'}
          aria-label={L('历史会话', 'Session History')}
          {...popoverMotionProps(motion, isSidebar ? 'right' : 'bottom')}
        >
      <div className="cmdSessionPopHead">
        <div className="cmdSessionPopTitle">
          <History size={13} />
          <span>{L('历史对话', 'Conversations')}</span>
        </div>
        <button
          type="button"
          className="cmdNewSessionBtn"
          disabled={disabled}
          onClick={() => {
            onNewSession();
            if (!isSidebar) onClose();
          }}
        >
          <Plus size={12} />
          <span>{L('新对话', 'New')}</span>
        </button>
      </div>

      {(sessions.length > 0 || filter.length > 0) && (
        <div className="cmdSessionSearch">
          <Search size={12} />
          <input
            type="text"
            value={filter}
            placeholder={L('搜索会话标题或聊天内容…', 'Search titles & messages…')}
            onChange={e => setFilter(e.target.value)}
          />
          {filter && (
            <button type="button" className="cmdMiniClearBtn" onClick={() => setFilter('')}>
              <X size={11} />
            </button>
          )}
        </div>
      )}

      <div className="cmdSessionList">
        {filtered.length === 0 ? (
          <div className="cmdSessionEmpty">
            {L('暂无历史会话，开始提问后将自动按账号保存', 'No saved sessions yet; chats save automatically per account.')}
          </div>
        ) : (
          filtered.map(s => {
            const active = s.id === activeSessionId;
            const isEditing = editingId === s.id;
            return (
              <div
                key={s.id}
                className={'cmdSessionItem' + (active ? ' is-active' : '')}
              >
                {isEditing ? (
                  <div className="cmdSessionEditRow">
                    <input
                      type="text"
                      className="cmdSessionEditInput"
                      value={draftTitle}
                      autoFocus
                      onChange={e => setDraftTitle(e.target.value)}
                      onKeyDown={e => {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          onRename(s.id, draftTitle);
                          setEditingId(null);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setEditingId(null);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="cmdMiniClearBtn"
                      onClick={() => {
                        onRename(s.id, draftTitle);
                        setEditingId(null);
                      }}
                    >
                      <Check size={12} className="cmdMintIcon" />
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      className="cmdSessionSelectBtn"
                      disabled={disabled}
                      onClick={() => {
                        onSelect(s.id);
                        if (!isSidebar) onClose();
                      }}
                    >
                      <div className="cmdSessionTitleRow">
                        {s.pinned && <Pin size={11} className="cmdAccentIcon" />}
                        <span className="cmdSessionName">{s.title}</span>
                      </div>
                      <span className="cmdSessionMeta cmdTabular">
                        <MessageSquare size={10} /> {s.messageCount} · {formatRelativeTime(s.updatedAtMs, en)}
                      </span>
                    </button>

                    <div className="cmdSessionRowActions">
                      <button
                        type="button"
                        className={'cmdMiniClearBtn' + (s.pinned ? ' is-active' : '')}
                        title={s.pinned ? L('取消置顶', 'Unpin') : L('置顶', 'Pin')}
                        disabled={disabled}
                        onClick={() => onTogglePin(s.id, !s.pinned)}
                      >
                        <Pin size={11} />
                      </button>
                      <button
                        type="button"
                        className="cmdMiniClearBtn"
                        title={L('重命名', 'Rename')}
                        disabled={disabled}
                        onClick={() => {
                          setEditingId(s.id);
                          setDraftTitle(s.title);
                        }}
                      >
                        <Pencil size={11} />
                      </button>
                      <button
                        type="button"
                        className="cmdMiniClearBtn"
                        title={L('删除', 'Delete')}
                        disabled={disabled}
                        onClick={() => onDelete(s.id)}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
