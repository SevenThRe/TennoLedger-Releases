import { invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import {
  availableMonitors,
  getCurrentWindow,
  LogicalSize,
  PhysicalPosition,
} from '@tauri-apps/api/window';
import {
  ChevronDown,
  ChevronRight,
  Contrast,
  GripVertical,
  Pin,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useAccounts } from './AccountProvider';
import { native } from './api';
import { restoreMiniPosition } from './arbitrationWindowModel';
import {
  isTodoWindowUrgent,
  resolveRoutineActionVisual,
  resolveTodoTriggerIcon,
  resolveTodoWindowProgressRatio,
  splitTodoTitle,
  stripDuplicateTriggerPrefix,
} from './todoHudDisplayModel';
import type { EvaluatedTodo } from './todoModel';
import { hideTodoHud, subscribeTodoHudState } from './todoRuntime';
import { useRoutineAdvisor } from './useRoutineAdvisor';
import { useTodos } from './useTodos';
import './todoHud.css';

const HUD_WIDTH = 360;
const HUD_COLLAPSED_HEIGHT = 44;
const HUD_MAX_HEIGHT = 560;
const HUD_MAX_ROUTINE_PICKS = 3;
const HUD_STATE_KEY = 'tennoledger.todo-hud.state.v1';
const HUD_POS_KEY = 'tennoledger.todo-hud.position.v1';
const OPACITY_STEPS = [0.92, 0.76, 0.6] as const;

type HudPrefs = {
  pinned: boolean;
  collapsed: boolean;
  waitingOpen: boolean;
  routineOpen: boolean;
  opacityIdx: number;
};

type HudTooltipState = {
  text: string;
  top: number;
  left: number;
};

function loadHudPrefs(): HudPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(HUD_STATE_KEY) ?? '{}');
    const idx =
      typeof raw.opacityIdx === 'number' && raw.opacityIdx >= 0 && raw.opacityIdx < OPACITY_STEPS.length
        ? raw.opacityIdx
        : 0;
    return {
      pinned: raw.pinned !== false,
      collapsed: raw.collapsed === true,
      waitingOpen: raw.waitingOpen === true,
      routineOpen: raw.routineOpen !== false,
      opacityIdx: idx,
    };
  } catch {
    return { pinned: true, collapsed: false, waitingOpen: false, routineOpen: true, opacityIdx: 0 };
  }
}

async function clampHudToMonitors(onError?: (msg: string) => void) {
  if (!native) return;
  try {
    const raw = localStorage.getItem(HUD_POS_KEY);
    if (!raw) return;
    let saved: { x: number; y: number } | undefined;
    try {
      saved = JSON.parse(raw);
    } catch {
      localStorage.removeItem(HUD_POS_KEY);
    }
    if (!saved) return;
    const monitors = await availableMonitors();
    const point = restoreMiniPosition(
      saved,
      monitors.map(m => ({
        x: m.workArea.position.x,
        y: m.workArea.position.y,
        width: m.workArea.size.width,
        height: m.workArea.size.height,
        scale: m.scaleFactor,
      })),
    );
    if (point) {
      await getCurrentWindow().setPosition(new PhysicalPosition(point.x, point.y));
    }
  } catch (err) {
    onError?.(err instanceof Error ? err.message : String(err));
  }
}

export function computeHudHeight(
  collapsed: boolean,
  spotlightCount: number,
  drawerCount: number,
  waitingOpen: boolean,
  routineOpen: boolean,
  visibleRoutineCount = 0,
  hasRoutineOverflow = false,
  quickAddOpen = false,
): number {
  if (collapsed) return HUD_COLLAPSED_HEIGHT;
  const headerH = 38;
  const quickAddH = quickAddOpen ? 40 : 0;
  const spotlightH =
    spotlightCount > 0 ? 28 + Math.min(spotlightCount, 4) * 58 + 10 : 58;
  const pickCount = Math.max(0, Math.min(visibleRoutineCount, HUD_MAX_ROUTINE_PICKS));
  const routineH = !routineOpen
    ? 32
    : pickCount === 0
      ? 70
      : 40 + pickCount * 42 + Math.max(0, pickCount - 1) * 6 + (hasRoutineOverflow ? 28 : 0);
  const drawerBarH = drawerCount > 0 ? 32 : 0;
  const drawerListH =
    drawerCount > 0 && waitingOpen ? Math.min(drawerCount, 5) * 34 + 12 : 0;
  const footerHintH = 26;
  return Math.max(
    180,
    Math.min(
      HUD_MAX_HEIGHT,
      headerH + quickAddH + spotlightH + routineH + drawerBarH + drawerListH + footerHintH,
    ),
  );
}

export default function TodoHud() {
  const { scope } = useAccounts();
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);

  const todosState = useTodos(scope);
  const { recommendation: routineRec } = useRoutineAdvisor(en);
  const [prefs, setPrefs] = useState<HudPrefs>(loadHudPrefs);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickTitle, setQuickTitle] = useState('');
  const [wakePulse, setWakePulse] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [windowError, setWindowError] = useState('');
  const [tooltip, setTooltip] = useState<HudTooltipState | null>(null);

  const quickInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.documentElement.dataset.todoHud = 'true';
    return () => {
      delete document.documentElement.dataset.todoHud;
    };
  }, []);

  const pinnedRef = useRef(prefs.pinned);
  pinnedRef.current = prefs.pinned;

  useEffect(() => {
    try {
      localStorage.setItem(HUD_STATE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage failures.
    }
  }, [prefs]);

  useEffect(() => {
    if (quickAddOpen && !prefs.collapsed) {
      quickInputRef.current?.focus();
    }
  }, [quickAddOpen, prefs.collapsed]);

  useEffect(() => {
    if (prefs.collapsed) {
      setTooltip(null);
      setQuickAddOpen(false);
    }
  }, [prefs.collapsed]);

  const { spotlightItems, drawerItems, nextUpcoming } = useMemo(() => {
    const triggered: EvaluatedTodo[] = [];
    const anytime: EvaluatedTodo[] = [];
    const waiting: EvaluatedTodo[] = [];

    for (const entry of todosState.sortedForHud) {
      if (entry.eval.status === 'completed') continue;
      if (entry.eval.status === 'ready' && entry.eval.isTriggeredWindow) {
        triggered.push(entry);
      } else if (entry.eval.status === 'ready') {
        anytime.push(entry);
      } else {
        waiting.push(entry);
      }
    }

    const spotlight = triggered.length > 0 ? triggered : anytime.slice(0, 3);
    const drawer = triggered.length > 0 ? [...waiting, ...anytime] : [...waiting, ...anytime.slice(3)];

    const upcomingWaiting = waiting
      .filter(e => e.eval.expiresAt && Number.isFinite(Date.parse(e.eval.expiresAt)))
      .sort((a, b) => Date.parse(a.eval.expiresAt!) - Date.parse(b.eval.expiresAt!))[0] ?? null;

    return {
      spotlightItems: spotlight,
      drawerItems: drawer,
      nextUpcoming: upcomingWaiting,
    };
  }, [todosState.sortedForHud]);

  const taskById = useMemo(
    () => new Map(routineRec.tasks.map(t => [t.id, t])),
    [routineRec.tasks],
  );

  const visibleRoutineActions = useMemo(
    () => routineRec.quickActions.slice(0, HUD_MAX_ROUTINE_PICKS),
    [routineRec.quickActions],
  );
  const hiddenRoutineCount = Math.max(0, routineRec.quickActions.length - visibleRoutineActions.length);
  const routineAllCleared =
    routineRec.tasks.length > 0 &&
    routineRec.unfinishedDailyCount === 0 &&
    routineRec.unfinishedWeeklyCount === 0;

  const desiredHeight = computeHudHeight(
    prefs.collapsed,
    spotlightItems.length,
    drawerItems.length,
    prefs.waitingOpen,
    prefs.routineOpen,
    visibleRoutineActions.length,
    hiddenRoutineCount > 0,
    quickAddOpen,
  );

  const existingRoutineKeys = useMemo(
    () =>
      new Set(
        todosState.todos
          .filter(t => !t.completed && t.routineKey)
          .map(t => t.routineKey as string),
      ),
    [todosState.todos],
  );
  const existingTodoTitles = useMemo(
    () => new Set(todosState.todos.filter(t => !t.completed).map(t => t.title.trim().toLowerCase())),
    [todosState.todos],
  );

  useEffect(() => {
    if (!native) return;
    let disposed = false;
    let unlistenMove: (() => void) | undefined;
    const win = getCurrentWindow();

    void (async () => {
      await win.setAlwaysOnTop(prefs.pinned);
      await clampHudToMonitors(msg => {
        if (!disposed) setWindowError(msg);
      });
      if (disposed) return;
      unlistenMove = await win.onMoved(({ payload }) => {
        try {
          localStorage.setItem(HUD_POS_KEY, JSON.stringify({ x: payload.x, y: payload.y }));
        } catch {
          // Ignore storage failures.
        }
      });
      if (disposed) unlistenMove();
    })().catch(err => {
      if (!disposed) setWindowError(err instanceof Error ? err.message : String(err));
    });

    return () => {
      disposed = true;
      unlistenMove?.();
    };
  }, []);

  useEffect(() => {
    if (!native) return;
    void getCurrentWindow()
      .setSize(new LogicalSize(HUD_WIDTH, desiredHeight))
      .catch(err => setWindowError(err instanceof Error ? err.message : String(err)));
  }, [desiredHeight]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsub = subscribeTodoHudState(isOpen => {
      if (!isOpen) return;
      setWakePulse(true);
      clearTimeout(timer);
      timer = setTimeout(() => setWakePulse(false), 700);
      if (native) {
        void clampHudToMonitors();
        void getCurrentWindow().setAlwaysOnTop(pinnedRef.current).catch(() => {});
      }
    });
    return () => {
      clearTimeout(timer);
      unsub();
    };
  }, []);

  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) clearTimeout(flashTimerRef.current);
    };
  }, []);

  const triggerHitFlash = useCallback((todoId: string) => {
    setFlashId(todoId);
    if (flashTimerRef.current !== null) clearTimeout(flashTimerRef.current);
    flashTimerRef.current = setTimeout(() => {
      flashTimerRef.current = null;
      setFlashId(curr => (curr === todoId ? null : curr));
    }, 320);
  }, []);

  const handleQuickAction = useCallback(
    (entry: EvaluatedTodo) => {
      triggerHitFlash(entry.todo.id);
      if (entry.todo.target > 1) {
        todosState.stepTodo(entry.todo.id, 1);
      } else {
        todosState.toggleTodo(entry.todo.id, true);
      }
    },
    [todosState, triggerHitFlash],
  );

  const handleQuickAdd = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = quickTitle.trim();
      if (!trimmed) return;
      const created = todosState.addTodo({
        title: trimmed,
        trigger: { kind: 'always' },
        target: 1,
        source: 'user',
      });
      setQuickTitle('');
      setQuickAddOpen(false);
      triggerHitFlash(created.id);
    },
    [quickTitle, todosState, triggerHitFlash],
  );

  const showRowTooltip = useCallback((text: string, el: HTMLElement | null) => {
    if (!text.trim() || !el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const estTop = rect.bottom + 4;
    const maxTop = Math.max(8, window.innerHeight - 46);
    const top = estTop <= maxTop ? estTop : Math.max(8, rect.top - 34);
    const left = Math.max(8, Math.min(rect.left + 8, Math.max(8, window.innerWidth - 260)));
    setTooltip({ text, top, left });
  }, []);

  const hideRowTooltip = useCallback(() => {
    setTooltip(null);
  }, []);

  const handleTogglePin = async () => {
    const nextPinned = !prefs.pinned;
    if (native) {
      try {
        await getCurrentWindow().setAlwaysOnTop(nextPinned);
      } catch (err) {
        setWindowError(err instanceof Error ? err.message : String(err));
        return;
      }
    }
    setPrefs(p => ({ ...p, pinned: nextPinned }));
  };

  const handleOpenMainCommandCenter = async () => {
    if (!native) return;
    try {
      await emit('todo-hud-open-main', { tab: 'copilot' });
      await invoke('app_focus_main_window');
    } catch {
      // Ignore if main window is unavailable.
    }
  };

  const handleOpenRoutinePage = async () => {
    if (!native) return;
    try {
      await emit('todo-hud-open-main', { page: 'routine' });
      await invoke('app_focus_main_window');
    } catch {
      // Ignore if main window is unavailable.
    }
  };

  const handleHide = () => {
    if (!native) return;
    void hideTodoHud().catch(() => getCurrentWindow().hide());
  };

  const opacityValue = OPACITY_STEPS[prefs.opacityIdx] ?? 0.92;
  const opacityPct = Math.round(opacityValue * 100);
  const topSpotlight = spotlightItems[0] ?? null;
  const readyCount = todosState.counts.readyNowCount;
  const triggeredCount = todosState.counts.triggeredNowCount;
  const hasActive = triggeredCount > 0 || readyCount > 0;
  const topPrimary = topSpotlight ? splitTodoTitle(topSpotlight.todo.title).primary : '';
  const collapsedTicker = topSpotlight
    ? `${topPrimary}${topSpotlight.todo.target > 1 ? ` ${topSpotlight.todo.current}/${topSpotlight.todo.target}` : ''}${
        (en ? topSpotlight.eval.countdownEn : topSpotlight.eval.countdownZh)
          ? ` · ${en ? topSpotlight.eval.countdownEn : topSpotlight.eval.countdownZh}`
          : ''
      }`
    : nextUpcoming
      ? `${L('下个窗口', 'Next')} ${en ? nextUpcoming.eval.countdownEn : nextUpcoming.eval.countdownZh}`
      : '';

  return (
    <section
      className={
        'todoHudRoot' +
        (wakePulse ? ' todoHudWakePulse' : '') +
        (prefs.collapsed ? ' is-collapsed' : '')
      }
      style={{ '--hud-bg-alpha': String(opacityValue) } as React.CSSProperties}
      aria-label={L('目标浮窗', 'Todo HUD')}
    >
      <header className="todoHudHeader">
        <button
          type="button"
          className="todoHudDragRegion"
          data-tauri-drag-region
          aria-label={L('按住拖动浮窗', 'Drag HUD window')}
          title={L('按住拖动目标浮窗', 'Drag Todo HUD')}
          onMouseDown={e => {
            if (native && e.button === 0) {
              void getCurrentWindow()
                .startDragging()
                .catch(err => setWindowError(err instanceof Error ? err.message : String(err)));
            }
          }}
        >
          <GripVertical size={13} className="todoHudGrip" />
          <i
            className={
              'todoHudDot' +
              (triggeredCount > 0 ? ' is-mint' : readyCount > 0 ? ' is-cyan' : '')
            }
            aria-hidden="true"
          />
          {!prefs.collapsed ? (
            <>
              <strong className="todoHudTitle">{L('目标', 'Goals')}</strong>
              <span
                className={
                  'todoHudStatusPill' +
                  (triggeredCount > 0 ? ' is-live' : readyCount > 0 ? ' is-ready' : '')
                }
              >
                <span className="cmdTabular">
                  {triggeredCount > 0
                    ? L(`${triggeredCount} 触发`, `${triggeredCount} Live`)
                    : readyCount > 0
                      ? L(`${readyCount} 可做`, `${readyCount} Ready`)
                      : L('待命', 'Idle')}
                </span>
              </span>
            </>
          ) : hasActive ? (
            <>
              <span
                className={
                  'todoHudStatusPill' + (triggeredCount > 0 ? ' is-live' : ' is-ready')
                }
              >
                <span className="cmdTabular">
                  {triggeredCount > 0
                    ? L(`${triggeredCount} 触发`, `${triggeredCount} Live`)
                    : L(`${readyCount} 可做`, `${readyCount} Ready`)}
                </span>
              </span>
              <span className="todoHudTicker">{collapsedTicker}</span>
            </>
          ) : (
            <>
              <strong className="todoHudTitle">{L('目标', 'Goals')}</strong>
              <span className="todoHudTicker is-muted">
                {collapsedTicker || L('待命', 'Standby')}
              </span>
            </>
          )}
        </button>

        <div className="todoHudHeaderActions">
          {!prefs.collapsed && (
            <button
              type="button"
              className={'todoHudIconBtn' + (quickAddOpen ? ' is-pinned' : '')}
              aria-expanded={quickAddOpen}
              aria-label={L('快速添加目标', 'Quick add goal')}
              title={L('快速添加目标', 'Quick add goal')}
              onClick={() => setQuickAddOpen(v => !v)}
            >
              <img className="todoHudAssetIcon is-sm" src="/reference/ui/plus.png" alt="" />
            </button>
          )}

          <button
            type="button"
            className="todoHudIconBtn"
            aria-label={L(`切换透明度 (${opacityPct}%)`, `Cycle opacity (${opacityPct}%)`)}
            title={L(`透明度 ${opacityPct}%`, `Opacity ${opacityPct}%`)}
            onClick={() =>
              setPrefs(p => ({ ...p, opacityIdx: (p.opacityIdx + 1) % OPACITY_STEPS.length }))
            }
          >
            <Contrast size={13} />
          </button>

          <button
            type="button"
            className={'todoHudIconBtn' + (prefs.pinned ? ' is-pinned' : '')}
            aria-pressed={prefs.pinned}
            aria-label={prefs.pinned ? L('取消置顶', 'Unpin window') : L('窗口置顶', 'Pin on top')}
            title={prefs.pinned ? L('已置顶', 'Pinned') : L('置顶', 'Pin on top')}
            onClick={() => void handleTogglePin()}
          >
            <Pin size={13} />
          </button>

          <button
            type="button"
            className="todoHudIconBtn"
            aria-expanded={!prefs.collapsed}
            aria-label={prefs.collapsed ? L('展开浮窗', 'Expand HUD') : L('收起为状态条', 'Collapse to bar')}
            title={prefs.collapsed ? L('展开', 'Expand') : L('收起', 'Collapse')}
            onClick={() => setPrefs(p => ({ ...p, collapsed: !p.collapsed }))}
          >
            <ChevronDown size={14} className={prefs.collapsed ? 'cmdRot180' : undefined} />
          </button>

          <button
            type="button"
            className="todoHudIconBtn"
            aria-label={L('打开 Ordis', 'Open Ordis')}
            title={L('打开 Ordis', 'Open Ordis')}
            onClick={() => void handleOpenMainCommandCenter()}
          >
            <img className="todoHudAssetIcon is-sm" src="/reference/ui/expand.png" alt="" />
          </button>

          <button
            type="button"
            className="todoHudIconBtn"
            aria-label={L('隐藏浮窗', 'Hide HUD')}
            title={L('隐藏 (Alt+Shift+T)', 'Hide (Alt+Shift+T)')}
            onClick={handleHide}
          >
            <img className="todoHudAssetIcon is-sm" src="/reference/ui/close.png" alt="" />
          </button>
        </div>
      </header>

      {windowError && (
        <div className="todoHudError" role="alert">
          {windowError}
        </div>
      )}

      {!prefs.collapsed && (
        <>
          {quickAddOpen && (
            <form className="todoHudQuickAddForm" onSubmit={handleQuickAdd}>
              <input
                ref={quickInputRef}
                type="text"
                className="todoHudQuickInput"
                value={quickTitle}
                maxLength={120}
                placeholder={L('快速添加待办，回车创建…', 'Quick add goal, press Enter…')}
                aria-label={L('快速添加待办目标', 'Quick add todo goal')}
                onChange={e => setQuickTitle(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setQuickAddOpen(false);
                  }
                }}
              />
              <button
                type="submit"
                className={'todoHudQuickAddBtn' + (quickTitle.trim() ? ' is-active' : '')}
                disabled={!quickTitle.trim()}
                aria-label={L('添加目标', 'Add goal')}
              >
                <img className="todoHudAssetIcon is-sm" src="/reference/ui/plus.png" alt="" />
              </button>
            </form>
          )}

          <div className="todoHudBodyScroll">
            {/* Priority Section: Live Triggered / Ready Goals AT TOP */}
            <div className="todoHudSpotlight">
              <div className="todoHudSectionLabel">
                <span className="todoHudSectionHeadLeft">
                  <i
                    className={'todoHudSectionDot' + (triggeredCount > 0 ? ' is-live' : ' is-ready')}
                    aria-hidden="true"
                  />
                  <span>
                    {triggeredCount > 0
                      ? L('触发中', 'Live Windows')
                      : L('当前可做', 'Ready Now')}
                  </span>
                </span>
                <span className="cmdTabular">{spotlightItems.length}</span>
              </div>

              {spotlightItems.length > 0 ? (
                <div className="todoHudCardList">
                  {spotlightItems.map(entry => {
                    const { todo, eval: ev } = entry;
                    const urgent = ev.isTriggeredWindow && isTodoWindowUrgent(ev.expiresAt, todosState.nowMs);
                    const iconSpec = resolveTodoTriggerIcon(todo.trigger, todo.title);
                    const { primary, subtitle } = splitTodoTitle(todo.title);
                    const rawBadge = en ? ev.badgeEn : ev.badgeZh;
                    const dedupBadge = stripDuplicateTriggerPrefix(rawBadge, primary);
                    const timeLeft = en ? ev.countdownEn : ev.countdownZh;
                    const ratio = resolveTodoWindowProgressRatio(entry, undefined, todosState.nowMs);
                    const fullTip = [todo.title, todo.notes, ev.isTriggeredWindow ? rawBadge : '']
                      .filter(Boolean)
                      .join(' · ');

                    return (
                      <article
                        key={todo.id}
                        className={
                          'todoHudCard' +
                          (ev.isTriggeredWindow ? (urgent ? ' is-urgent' : ' is-triggered') : ' is-anytime') +
                          (flashId === todo.id ? ' is-flash' : '')
                        }
                        onMouseEnter={e => showRowTooltip(fullTip, e.currentTarget)}
                        onMouseLeave={hideRowTooltip}
                      >
                        <div className="todoHudCardEdge" aria-hidden="true" />
                        <div className="todoHudCardContent">
                          <span className="todoHudIconTile" aria-hidden="true">
                            <img className="todoHudTileImg" src={iconSpec.primary} alt="" />
                            {iconSpec.subBadge && (
                              <img className="todoHudTileSub" src={iconSpec.subBadge} alt="" />
                            )}
                          </span>

                          <div className="todoHudCardLeft">
                            <strong className="todoHudCardTitle">{primary}</strong>
                            {(subtitle || dedupBadge || timeLeft || todo.target > 1) && (
                              <div className="todoHudCardSubRow">
                                {subtitle && <span className="todoHudCardSubText">{subtitle}</span>}
                                {!subtitle && dedupBadge && (
                                  <span className="todoHudCardSubText">{dedupBadge}</span>
                                )}
                                {timeLeft && (
                                  <span
                                    className={
                                      'todoHudTimeChip cmdTabular' +
                                      (urgent ? ' is-urgent' : ev.isTriggeredWindow ? ' is-live' : '')
                                    }
                                  >
                                    {L(`剩 ${timeLeft}`, timeLeft)}
                                  </span>
                                )}
                                {todo.target > 1 && (
                                  <span className="todoHudFraction cmdTabular">
                                    {todo.current}/{todo.target}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="todoHudCardRight">
                            <button
                              type="button"
                              className="todoHudRowDeleteBtn"
                              aria-label={L(`删除 ${primary}`, `Delete ${primary}`)}
                              onClick={() => todosState.removeTodo(todo.id)}
                            >
                              <img className="todoHudAssetIcon is-sm" src="/reference/ui/delete.png" alt="" />
                            </button>
                            <button
                              type="button"
                              className="todoHudHitBtn"
                              aria-label={
                                todo.target > 1
                                  ? L(`${primary} 进度加一`, `Increment ${primary}`)
                                  : L(`完成 ${primary}`, `Complete ${primary}`)
                              }
                              onClick={() => handleQuickAction(entry)}
                            >
                              {todo.target > 1 ? (
                                '+1'
                              ) : (
                                <img className="todoHudAssetIcon is-sm" src="/reference/ui/tick.png" alt="" />
                              )}
                            </button>
                          </div>
                        </div>

                        {ratio !== null && (
                          <div className="todoHudProgressTrack" aria-hidden="true">
                            <div
                              className="todoHudProgressFill"
                              style={{ transform: `scaleX(${ratio})` }}
                            />
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              ) : (
                <div className="todoHudCalmEmpty">
                  <span className="todoHudCalmTitle">{L('当前无进行中的目标', 'No active goals right now')}</span>
                  <span className="todoHudCalmSub cmdTabular">
                    {nextUpcoming
                      ? L(
                          `下个窗口：${nextUpcoming.eval.badgeZh} · ${nextUpcoming.eval.countdownZh ?? ''} 后`,
                          `Next: ${nextUpcoming.eval.badgeEn} in ${nextUpcoming.eval.countdownEn ?? ''}`,
                        )
                      : L('点击右上角 + 添加，或由 Ordis 编排', 'Click + above to add, or ask Ordis')}
                  </span>
                </div>
              )}
            </div>

            {/* Secondary Section: Graphics-First Today's Routine Strip */}
            <div className="todoHudRoutineStrip">
              <div className="todoHudRoutineBar">
                <button
                  type="button"
                  className="todoHudRoutineToggle"
                  aria-expanded={prefs.routineOpen}
                  onClick={() => setPrefs(p => ({ ...p, routineOpen: !p.routineOpen }))}
                >
                  <img className="todoHudAssetIcon is-sm todoHudRoutineSpark" src="/reference/ui/star2.png" alt="" />
                  <span className="todoHudRoutineLabel">{L('今日推荐', "Today's Picks")}</span>
                  <span className="todoHudRoutineCounts cmdTabular">
                    {L(
                      `日 ${routineRec.unfinishedDailyCount} · 周 ${routineRec.unfinishedWeeklyCount}`,
                      `D:${routineRec.unfinishedDailyCount} · W:${routineRec.unfinishedWeeklyCount}`,
                    )}
                  </span>
                  {prefs.routineOpen ? (
                    <ChevronDown size={12} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={12} aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  className="todoHudRoutineOpenBtn"
                  aria-label={L('在主窗口打开日常/周常页', 'Open Routine page in main window')}
                  title={L('打开日常页', 'Open Routine page')}
                  onClick={() => void handleOpenRoutinePage()}
                >
                  <img className="todoHudAssetIcon is-md" src="/reference/ui/Sortie_b.webp" alt="" />
                </button>
              </div>

              {prefs.routineOpen && (
                <div className="todoHudRoutineBody">
                  {visibleRoutineActions.length > 0 ? (
                    <>
                      <div className="todoHudRoutineList">
                        {visibleRoutineActions.map(action => {
                          const rk = action.todoTemplate.routineKey;
                          const added =
                            (rk ? existingRoutineKeys.has(rk) : false) ||
                            existingTodoTitles.has(action.todoTemplate.title.trim().toLowerCase());
                          const visual = resolveRoutineActionVisual(action, {
                            task: taskById.get(action.id) ?? null,
                            cryoticDeficit: routineRec.cryotic.insufficient
                              ? routineRec.cryotic.deficit
                              : 0,
                            en,
                          });
                          return (
                            <div
                              key={action.id}
                              className={
                                'todoHudRoutineRow' +
                                ` is-${visual.accentKind}` +
                                (added ? ' is-added' : '')
                              }
                              onMouseEnter={e => showRowTooltip(visual.fullTooltip, e.currentTarget)}
                              onMouseLeave={hideRowTooltip}
                            >
                              <span className="todoHudIconTile is-sm" aria-hidden="true">
                                <img className="todoHudTileImg" src={visual.icon} alt="" />
                                {visual.subBadge && (
                                  <img className="todoHudTileSub" src={visual.subBadge} alt="" />
                                )}
                              </span>

                              <div className="todoHudRoutineRowMain">
                                <div className="todoHudRoutineRowTop">
                                  <span className="todoHudRoutineRowTitle">{visual.primaryTitle}</span>
                                  {visual.subtitle && (
                                    <span className="todoHudRoutineSubChip">{visual.subtitle}</span>
                                  )}
                                </div>

                                {visual.visualKind === 'pips' ? (
                                  <div className="todoHudRoutineGaugeRow">
                                    <span className="todoHudPipStrip" aria-hidden="true">
                                      {Array.from({ length: Math.min(5, visual.target) }).map((_, idx) => (
                                        <i
                                          key={idx}
                                          className={'todoHudPip' + (idx < visual.current ? ' is-used' : '')}
                                        />
                                      ))}
                                    </span>
                                    <span className="todoHudRoutineMetric cmdTabular">{visual.metricText}</span>
                                  </div>
                                ) : visual.visualKind === 'bar' ? (
                                  <div className="todoHudRoutineGaugeRow">
                                    <div className="todoHudMiniTrack" aria-hidden="true">
                                      <div
                                        className="todoHudMiniFill"
                                        style={{ transform: `scaleX(${Math.max(0.03, visual.ratio)})` }}
                                      />
                                    </div>
                                    <span className="todoHudRoutineMetric cmdTabular">{visual.metricText}</span>
                                  </div>
                                ) : (
                                  <span className="todoHudRoutineRowSub cmdTabular">{visual.metricText}</span>
                                )}
                              </div>

                              <button
                                type="button"
                                className={'todoHudRoutineAddBtn' + (added ? ' is-added' : '')}
                                disabled={added}
                                aria-label={
                                  added
                                    ? L(`已加入：${visual.primaryTitle}`, `Added: ${visual.primaryTitle}`)
                                    : L(`加入待办：${visual.primaryTitle}`, `Add to Todo: ${visual.primaryTitle}`)
                                }
                                onClick={() => todosState.addTodo(action.todoTemplate)}
                              >
                                <img
                                  className="todoHudAssetIcon is-sm"
                                  src={added ? '/reference/ui/tick.png' : '/reference/ui/plus.png'}
                                  alt=""
                                />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                      {hiddenRoutineCount > 0 && (
                        <button
                          type="button"
                          className="todoHudRoutineMoreBtn"
                          onClick={() => void handleOpenRoutinePage()}
                        >
                          {L(
                            `还有 ${hiddenRoutineCount} 项 · 打开日常页 →`,
                            `+${hiddenRoutineCount} more · Open Routine →`,
                          )}
                        </button>
                      )}
                    </>
                  ) : (
                    <div className="todoHudRoutineEmpty">
                      {routineAllCleared
                        ? L('今日日常与周常已清完', 'Daily & weekly routines cleared')
                        : L('同步库存后生成今日推荐', "Sync inventory to generate today's picks")}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Bottom Section: Collapsible Waiting / Anytime Drawer */}
            {drawerItems.length > 0 && (
              <div className="todoHudDrawer">
                <button
                  type="button"
                  className="todoHudDrawerToggle"
                  aria-expanded={prefs.waitingOpen}
                  onClick={() => setPrefs(p => ({ ...p, waitingOpen: !p.waitingOpen }))}
                >
                  <span className="todoHudDrawerLeft">
                    <ChevronRight
                      size={13}
                      className={prefs.waitingOpen ? 'todoHudRot90' : undefined}
                    />
                    <span>
                      {L(`等待中 (${drawerItems.length})`, `Waiting (${drawerItems.length})`)}
                    </span>
                  </span>
                  {nextUpcoming && (en ? nextUpcoming.eval.countdownEn : nextUpcoming.eval.countdownZh) && (
                    <span className="todoHudDrawerHint cmdTabular">
                      {L(
                        `下个 ${nextUpcoming.eval.countdownZh} 后`,
                        `Next ${nextUpcoming.eval.countdownEn}`,
                      )}
                    </span>
                  )}
                </button>

                {prefs.waitingOpen && (
                  <div className="todoHudDrawerList">
                    {drawerItems.map(entry => {
                      const { todo, eval: ev } = entry;
                      const iconSpec = resolveTodoTriggerIcon(todo.trigger, todo.title);
                      const { primary } = splitTodoTitle(todo.title);
                      const timeStr = en ? ev.countdownEn : ev.countdownZh;
                      return (
                        <div
                          key={todo.id}
                          className="todoHudDenseRow"
                          onMouseEnter={e => showRowTooltip(todo.title, e.currentTarget)}
                          onMouseLeave={hideRowTooltip}
                        >
                          <img className="todoHudAssetIcon is-md" src={iconSpec.primary} alt="" />
                          <span className="todoHudDenseTitle">{primary}</span>
                          <span className="todoHudDenseMeta cmdTabular">
                            {ev.status === 'waiting' ? (
                              <>
                                <img className="todoHudAssetIcon is-xs" src="/reference/ui/time.png" alt="" />
                                {timeStr ? L(`${timeStr}后`, `in ${timeStr}`) : L('等待', 'Wait')}
                              </>
                            ) : (
                              L('随时', 'Any')
                            )}
                          </span>
                          <button
                            type="button"
                            className="todoHudRowDeleteBtn is-dense"
                            aria-label={L(`删除 ${primary}`, `Delete ${primary}`)}
                            onClick={() => todosState.removeTodo(todo.id)}
                          >
                            <img className="todoHudAssetIcon is-xs" src="/reference/ui/delete.png" alt="" />
                          </button>
                          <button
                            type="button"
                            className="todoHudDenseBtn"
                            aria-label={
                              todo.target > 1
                                ? L(`${primary} 进度加一`, `Increment ${primary}`)
                                : L(`完成 ${primary}`, `Complete ${primary}`)
                            }
                            onClick={() => handleQuickAction(entry)}
                          >
                            {todo.target > 1 ? (
                              '+1'
                            ) : (
                              <img className="todoHudAssetIcon is-xs" src="/reference/ui/tick.png" alt="" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <footer className="todoHudFooter">
            <span className="todoHudShortcutHint">
              <kbd>Alt+Shift+T</kbd> · {opacityPct}%
            </span>
            <button type="button" className="todoHudFooterHide" onClick={handleHide}>
              {L('隐藏', 'Hide')}
            </button>
          </footer>
        </>
      )}

      {!prefs.collapsed &&
        tooltip &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="todoHudPortalTooltip"
            role="tooltip"
            style={{ top: `${tooltip.top}px`, left: `${tooltip.left}px` }}
          >
            {tooltip.text}
          </div>,
          document.body,
        )}
    </section>
  );
}
