import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Cross2Icon,
  DragHandleDots2Icon,
  Half2Icon,
  ReloadIcon,
} from '@radix-ui/react-icons';
import { getCurrentWindow, LogicalSize } from '@tauri-apps/api/window';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { native } from './api';
import Artwork from './Artwork';
import { copyTextWithFallback } from './InventoryCard';
import { useCollectionSnapshot } from './useCollectionSnapshot';
import {
  advanceDucatsKioskCursor,
  kioskItemSearchTerm,
  reconcileDucatsKioskWithCounts,
  selectDucatsKioskIndex,
  summarizeDucatsKioskSession,
  toggleDucatsKioskItemDone,
  type DucatsKioskSession,
  type KioskSearchLang,
} from './ducatsCalculatorModel';
import {
  hideDucatsKioskHud,
  loadDucatsKioskSession,
  saveDucatsKioskSession,
  subscribeDucatsKioskSession,
} from './ducatsKioskRuntime';
import './ducatsKioskHud.css';

const HUD_WIDTH = 356;
const HUD_COLLAPSED_HEIGHT = 40;
const HUD_EXPANDED_HEIGHT = 312;
const OPACITY_STEPS = [0.94, 0.8, 0.66] as const;

export default function DucatsKioskHud({ inlineFloating = false }: { inlineFloating?: boolean }) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);
  const snapshot = useCollectionSnapshot();

  const [session, setSession] = useState<DucatsKioskSession | null>(() => loadDucatsKioskSession());
  const [collapsed, setCollapsed] = useState(false);
  const [opacityIdx, setOpacityIdx] = useState(0);
  const [copiedTerm, setCopiedTerm] = useState<string>('');
  const [copyFlash, setCopyFlash] = useState(false);
  const [floatingOffset, setFloatingOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStartRef = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialAutoCopiedIdRef = useRef<string>('');

  useEffect(() => {
    if (!inlineFloating) {
      document.documentElement.dataset.ducatsHud = 'true';
      return () => {
        delete document.documentElement.dataset.ducatsHud;
      };
    }
  }, [inlineFloating]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    return subscribeDucatsKioskSession((next) => {
      setSession(next);
    });
  }, []);

  const copySearch = useCallback(async (term: string) => {
    if (!term) return;
    const ok = await copyTextWithFallback(term);
    if (!ok) return;
    setCopiedTerm(term);
    setCopyFlash(true);
    if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopyFlash(false);
    }, 1400);
  }, []);

  useEffect(() => {
    if (!session || session.items.length === 0) return;
    if (initialAutoCopiedIdRef.current === session.sessionId) return;
    initialAutoCopiedIdRef.current = session.sessionId;
    const active = session.items[session.cursor] ?? session.items[0];
    if (active && !active.done) {
      void copySearch(kioskItemSearchTerm(active, session.searchLang));
    }
  }, [session, copySearch]);

  useEffect(() => {
    if (!session || !snapshot?.counts) return;
    const result = reconcileDucatsKioskWithCounts(session, snapshot.counts);
    if (!result.changed) return;
    setSession(result.session);
    saveDucatsKioskSession(result.session);
    if (result.nextSearchTerm) {
      void copySearch(result.nextSearchTerm);
    }
  }, [session, snapshot?.counts, copySearch]);

  const toggleCollapse = () => {
    const next = !collapsed;
    setCollapsed(next);
    if (native && !inlineFloating) {
      void getCurrentWindow()
        .setSize(new LogicalSize(HUD_WIDTH, next ? HUD_COLLAPSED_HEIGHT : HUD_EXPANDED_HEIGHT))
        .catch(() => {});
    }
  };

  const handleClose = () => {
    void hideDucatsKioskHud();
  };

  const handleHeaderDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    if (e.button !== 0) return;
    if (!inlineFloating && native) {
      void getCurrentWindow().startDragging().catch(() => {});
      return;
    }
    if (inlineFloating) {
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStartRef.current = {
        px: e.clientX,
        py: e.clientY,
        ox: floatingOffset.x,
        oy: floatingOffset.y,
      };
    }
  };

  const handleHeaderMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.px;
    const dy = e.clientY - dragStartRef.current.py;
    setFloatingOffset({
      x: dragStartRef.current.ox + dx,
      y: dragStartRef.current.oy + dy,
    });
  };

  const handleHeaderEnd = () => {
    dragStartRef.current = null;
  };

  const commitSession = (next: DucatsKioskSession, autoCopyTerm?: string | null) => {
    setSession(next);
    saveDucatsKioskSession(next);
    if (autoCopyTerm) {
      void copySearch(autoCopyTerm);
    }
  };

  const switchSearchLang = (lang: KioskSearchLang) => {
    if (!session || session.searchLang === lang) return;
    const next: DucatsKioskSession = { ...session, searchLang: lang };
    const active = next.items[next.cursor];
    commitSession(next, active ? kioskItemSearchTerm(active, lang) : null);
  };

  const handleAdvance = () => {
    if (!session) return;
    const { session: next, nextSearchTerm } = advanceDucatsKioskCursor(session, true);
    commitSession(next, nextSearchTerm);
  };

  const handlePrev = () => {
    if (!session || session.items.length === 0) return;
    const prevIdx = (session.cursor - 1 + session.items.length) % session.items.length;
    const { session: next, searchTerm } = selectDucatsKioskIndex(session, prevIdx);
    commitSession(next, searchTerm);
  };

  const handleJump = (idx: number) => {
    if (!session) return;
    const { session: next, searchTerm } = selectDucatsKioskIndex(session, idx);
    commitSession(next, searchTerm);
  };

  const handleToggleDone = (idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!session) return;
    const next = toggleDucatsKioskItemDone(session, idx);
    commitSession(next, null);
  };

  const handleResetProgress = () => {
    if (!session) return;
    const next: DucatsKioskSession = {
      ...session,
      cursor: 0,
      items: session.items.map((item) => ({ ...item, done: false })),
    };
    const first = next.items[0];
    commitSession(next, first ? kioskItemSearchTerm(first, next.searchLang) : null);
  };

  const summary = useMemo(
    () => (session ? summarizeDucatsKioskSession(session) : null),
    [session],
  );

  const activeItem = summary?.activeItem ?? null;
  const activeSearchTerm =
    session && activeItem ? kioskItemSearchTerm(activeItem, session.searchLang) : '';
  const pendingRemaining = summary ? summary.totalItems - summary.doneItems : 0;
  const progressPct =
    summary && summary.totalDucats > 0
      ? Math.min(100, Math.round((summary.doneDucats / summary.totalDucats) * 100))
      : 0;
  const alpha = OPACITY_STEPS[opacityIdx];

  return (
    <aside
      className={
        'ducatsKioskHud' +
        (inlineFloating ? ' is-inline-floating' : ' is-subwindow') +
        (collapsed ? ' is-collapsed' : '') +
        (summary?.allDone ? ' is-complete' : '')
      }
      style={
        {
          '--dk-alpha': alpha,
          ...(inlineFloating && (floatingOffset.x !== 0 || floatingOffset.y !== 0)
            ? { transform: `translate3d(${floatingOffset.x}px, ${floatingOffset.y}px, 0)` }
            : {}),
        } as React.CSSProperties
      }
      role="region"
      aria-label={L('杜卡德兑换小窗', 'Ducats Kiosk HUD')}
    >
      <header
        className="dkHeader"
        onPointerDown={handleHeaderDrag}
        onPointerMove={inlineFloating ? handleHeaderMove : undefined}
        onPointerUp={inlineFloating ? handleHeaderEnd : undefined}
        onPointerCancel={inlineFloating ? handleHeaderEnd : undefined}
        onLostPointerCapture={inlineFloating ? handleHeaderEnd : undefined}
      >
        <div className="dkDragLead">
          <DragHandleDots2Icon className="dkGrip" aria-hidden="true" />
          <span className={'dkLiveDot' + (summary?.allDone ? ' is-done' : '')} aria-hidden="true" />
          <strong className="dkBrandTitle">{L('兑换助手', 'Kiosk HUD')}</strong>
          {summary && summary.totalItems > 0 && (
            <span className="dkProgressChip">
              {summary.doneItems}/{summary.totalItems}
            </span>
          )}
          {collapsed && summary && (
            <span className="dkCollapsedTicker">
              {summary.doneDucats.toLocaleString()}/{summary.totalDucats.toLocaleString()}D
            </span>
          )}
        </div>

        <div className="dkHeaderActions">
          {session && (
            <div
              className="dkLangPill"
              role="group"
              aria-label={L('搜索词语言', 'Search keyword language')}
            >
              {(['zh', 'en'] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  aria-pressed={session.searchLang === lang}
                  onClick={() => switchSearchLang(lang)}
                  title={
                    lang === 'zh'
                      ? L('复制中文游戏内搜索名', 'Copy Chinese in-game search name')
                      : L('复制英文游戏内搜索名', 'Copy English in-game search name')
                  }
                >
                  {lang === 'zh' ? '中' : 'EN'}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            className="dkCtrlBtn"
            title={L(`透明度 ${Math.round(alpha * 100)}%`, `Opacity ${Math.round(alpha * 100)}%`)}
            aria-label={L('切换透明度', 'Cycle opacity')}
            onClick={() => setOpacityIdx((i) => (i + 1) % OPACITY_STEPS.length)}
          >
            <Half2Icon />
          </button>
          <button
            type="button"
            className="dkCtrlBtn"
            aria-label={collapsed ? L('展开小窗', 'Expand HUD') : L('折叠小窗', 'Collapse HUD')}
            onClick={toggleCollapse}
          >
            <ChevronDownIcon className={collapsed ? 'dkRot180' : undefined} />
          </button>
          <button
            type="button"
            className="dkCtrlBtn is-close"
            aria-label={L('关闭兑换小窗', 'Close Kiosk HUD')}
            onClick={handleClose}
          >
            <Cross2Icon />
          </button>
        </div>
      </header>

      {!collapsed && (
        <>
          <div className="dkMeterBar">
            <div className="dkMeterMeta">
              <span className="dkMeterLabel">
                <img src="/reference/ui/ducats.png" alt="" />
                <strong>{summary ? summary.doneDucats.toLocaleString() : 0}</strong>
                <small>/ {summary ? summary.totalDucats.toLocaleString() : 0}</small>
              </span>
              <span className="dkMeterPct">{progressPct}%</span>
            </div>
            <div className="dkMeterTrack" aria-hidden="true">
              <span className="dkMeterFill" style={{ width: `${progressPct}%` }} />
            </div>
          </div>

          <div className="dkBody">
            {!session || session.items.length === 0 ? (
              <div className="dkEmpty">
                <p>{L('当前暂无待兑换部件', 'No parts queued for Kiosk')}</p>
              </div>
            ) : summary?.allDone ? (
              <div className="dkDoneCard">
                <div className="dkDoneBadge">
                  <img src="/reference/ui/tick.png" alt="" />
                </div>
                <strong>
                  {L(
                    `全部已选完 · +${summary.totalDucats.toLocaleString()} 杜卡德`,
                    `All picked · +${summary.totalDucats.toLocaleString()} Ducats`,
                  )}
                </strong>
                <div className="dkDoneActions">
                  <button type="button" className="dkSecondaryBtn" onClick={handleResetProgress}>
                    <ReloadIcon />
                    <span>{L('重新核对', 'Restart')}</span>
                  </button>
                  <button type="button" className="dkActionBtn" onClick={handleClose}>
                    <span>{L('完成关闭', 'Done')}</span>
                  </button>
                </div>
              </div>
            ) : (
              activeItem && (
                <div className="dkHeroCard">
                  <div className="dkHeroTop">
                    <div className="dkHeroArt">
                      <Artwork
                        item={{
                          id: activeItem.parentId ?? activeItem.id,
                          category: 'component',
                          image: activeItem.image,
                          imageUrl: activeItem.imageUrl,
                        }}
                      />
                    </div>
                    <div className="dkHeroText">
                      <strong className="dkHeroName" title={activeSearchTerm}>
                        {activeSearchTerm}
                      </strong>
                      <button
                        type="button"
                        className={'dkClipChip' + (copyFlash ? ' is-copied' : '')}
                        onClick={() => void copySearch(activeSearchTerm)}
                        title={activeSearchTerm}
                      >
                        <img
                          src={copyFlash ? '/reference/ui/tick.png' : '/reference/ui/copy.png'}
                          alt=""
                        />
                        <span>
                          {copyFlash || copiedTerm === activeSearchTerm
                            ? L('已复制搜索词 · Ctrl+V', 'Search copied · Ctrl+V')
                            : L('点击复制搜索词', 'Click to copy search')}
                        </span>
                      </button>
                    </div>
                  </div>

                  <div className="dkHeroFooter">
                    <div className="dkCountBadge">
                      <span className="dkCountQty">×{activeItem.planQty}</span>
                      <span className="dkCountDucats">
                        <img src="/reference/ui/ducats.png" alt="" />
                        +{(activeItem.planQty * activeItem.unitDucats).toLocaleString()}
                      </span>
                    </div>

                    <div className="dkStepControls">
                      <button
                        type="button"
                        className="dkPrevBtn"
                        disabled={session.items.length <= 1}
                        aria-label={L('上一项', 'Previous item')}
                        onClick={handlePrev}
                      >
                        <ChevronLeftIcon />
                      </button>
                      <button type="button" className="dkActionBtn" onClick={handleAdvance}>
                        <span>
                          {pendingRemaining <= 1 && !activeItem.done
                            ? L('完成最后一项', 'Finish last')
                            : L('已选，下一项', 'Picked, next')}
                        </span>
                        <ChevronRightIcon />
                      </button>
                    </div>
                  </div>
                </div>
              )
            )}

            {session && session.items.length > 0 && (
              <div className="dkQueue" role="list">
                {session.items.map((item, idx) => {
                  const isCurrent = idx === session.cursor && !summary?.allDone;
                  const rowName = session.searchLang === 'en' ? item.englishName : item.name;
                  return (
                    <div
                      key={item.id}
                      role="listitem"
                      className={
                        'dkQueueItem' +
                        (isCurrent ? ' is-current' : '') +
                        (item.done ? ' is-done' : '')
                      }
                      onClick={() => handleJump(idx)}
                    >
                      <button
                        type="button"
                        className={'dkStepCircle' + (item.done ? ' is-checked' : '')}
                        aria-label={
                          item.done
                            ? L('取消完成标记', 'Mark incomplete')
                            : L('标记为已选', 'Mark picked')
                        }
                        onClick={(e) => handleToggleDone(idx, e)}
                      >
                        {item.done ? '✓' : idx + 1}
                      </button>
                      <span className="dkQueueLabel" title={rowName}>
                        {rowName}
                      </span>
                      <span className="dkQueueMeta">
                        <b>×{item.planQty}</b>
                        <small>{item.planQty * item.unitDucats}D</small>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
}
