import { invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import {
  availableMonitors,
  getCurrentWindow,
  LogicalSize,
  PhysicalPosition,
} from '@tauri-apps/api/window';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Contrast,
  ExternalLink,
  Gift,
  GripVertical,
  ListChecks,
  Moon,
  Orbit,
  Pin,
  Sun,
  Target,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccounts } from './AccountProvider';
import { native } from './api';
import { restoreMiniPosition } from './arbitrationWindowModel';
import type { EvaluatedTodo, TodoTrigger } from './todoModel';
import { hideTodoHud, subscribeTodoHudState } from './todoRuntime';
import { useTodos } from './useTodos';
import './todoHud.css';

const HUD_WIDTH = 356;
const HUD_COLLAPSED_HEIGHT = 42;
const HUD_MAX_HEIGHT = 520;
const HUD_STATE_KEY = 'tennoledger.todo-hud.state.v1';
const HUD_POS_KEY = 'tennoledger.todo-hud.position.v1';
const OPACITY_STEPS = [0.92, 0.76, 0.6] as const;

type HudPrefs = {
  pinned: boolean;
  collapsed: boolean;
  waitingOpen: boolean;
  opacityIdx: number;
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
      opacityIdx: idx,
    };
  } catch {
    return { pinned: true, collapsed: false, waitingOpen: false, opacityIdx: 0 };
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

function isUrgent(expiresAt: string | null, nowMs: number): boolean {
  if (!expiresAt) return false;
  const end = Date.parse(expiresAt);
  if (!Number.isFinite(end)) return false;
  const diff = end - nowMs;
  return diff > 0 && diff <= 10 * 60_000;
}

function HudTriggerIcon({ trigger }: { trigger: TodoTrigger }) {
  switch (trigger.kind) {
    case 'cycle':
      return trigger.targetState === 'day' || trigger.targetState === 'warm' ? (
        <Sun size={11} />
      ) : (
        <Moon size={11} />
      );
    case 'bounty_reward':
      return <Target size={11} />;
    case 'arbitration':
      return <Zap size={11} />;
    case 'fissure':
      return <Orbit size={11} />;
    case 'reward_mission':
      return <Gift size={11} />;
    default:
      return <ListChecks size={11} />;
  }
}

function computeHudHeight(
  collapsed: boolean,
  spotlightCount: number,
  drawerCount: number,
  waitingOpen: boolean,
): number {
  if (collapsed) return HUD_COLLAPSED_HEIGHT;
  const headerH = 38;
  const footerHintH = 26;
  const spotlightH =
    spotlightCount > 0 ? 28 + Math.min(spotlightCount, 4) * 62 + 12 : 66;
  const drawerBarH = drawerCount > 0 ? 33 : 0;
  const drawerListH =
    drawerCount > 0 && waitingOpen ? Math.min(drawerCount, 5) * 37 + 14 : 0;
  return Math.max(150, Math.min(HUD_MAX_HEIGHT, headerH + spotlightH + drawerBarH + drawerListH + footerHintH));
}

export default function TodoHud() {
  const { scope } = useAccounts();
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);

  const todosState = useTodos(scope);
  const [prefs, setPrefs] = useState<HudPrefs>(loadHudPrefs);
  const [wakePulse, setWakePulse] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [windowError, setWindowError] = useState('');

  const pinnedRef = useRef(prefs.pinned);
  pinnedRef.current = prefs.pinned;

  // Persist HUD prefs cleanly.
  useEffect(() => {
    try {
      localStorage.setItem(HUD_STATE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage failures.
    }
  }, [prefs]);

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

    // Spotlight shows all triggered windows; if none are triggered, promote top anytime goals into drawer or spotlight cleanly.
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

  const desiredHeight = computeHudHeight(
    prefs.collapsed,
    spotlightItems.length,
    drawerItems.length,
    prefs.waitingOpen,
  );

  // Sync window always-on-top, position clamping, and position persistence.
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

  // Dynamically resize window height cleanly when content/collapsed/drawer changes.
  useEffect(() => {
    if (!native) return;
    void getCurrentWindow()
      .setSize(new LogicalSize(HUD_WIDTH, desiredHeight))
      .catch(err => setWindowError(err instanceof Error ? err.message : String(err)));
  }, [desiredHeight]);

  // Trigger Mint wake-pulse whenever Alt+Shift+T / main window opens the HUD.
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
      await emit('todo-hud-open-main', { tab: 'todo' });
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
  const collapsedTicker = topSpotlight
    ? `${topSpotlight.todo.title}${topSpotlight.todo.target > 1 ? ` ${topSpotlight.todo.current}/${topSpotlight.todo.target}` : ''}${
        (en ? topSpotlight.eval.countdownEn : topSpotlight.eval.countdownZh)
          ? ` · ${en ? topSpotlight.eval.countdownEn : topSpotlight.eval.countdownZh}`
          : ''
      }`
    : nextUpcoming
      ? `${L('下个窗口', 'Next')}: ${en ? nextUpcoming.eval.countdownEn : nextUpcoming.eval.countdownZh}`
      : L('全部待命', 'All clear');

  const readyCount = todosState.counts.readyNowCount;
  const triggeredCount = todosState.counts.triggeredNowCount;

  return (
    <section
      className={
        'todoHudRoot' +
        (wakePulse ? ' todoHudWakePulse' : '') +
        (prefs.collapsed ? ' is-collapsed' : '')
      }
      style={{ '--hud-bg-alpha': String(opacityValue) } as React.CSSProperties}
      aria-label={L('战术目标置顶 HUD', 'Tactical Todo HUD')}
    >
      {/* Slim 38px Draggable Header */}
      <header className="todoHudHeader">
        <button
          type="button"
          className="todoHudDragRegion"
          data-tauri-drag-region
          aria-label={L('按住拖动浮窗', 'Drag HUD window')}
          title={L('按住拖动战术目标浮窗', 'Drag Tactical Todo HUD')}
          onMouseDown={e => {
            if (native && e.button === 0) {
              void getCurrentWindow()
                .startDragging()
                .catch(err => setWindowError(err instanceof Error ? err.message : String(err)));
            }
          }}
        >
          <GripVertical size={13} className="todoHudGrip" />
          <span className={'todoHudStatusPill' + (readyCount > 0 ? ' is-live' : '')}>
            <i className={'todoHudDot' + (triggeredCount > 0 ? ' is-mint' : readyCount > 0 ? ' is-gold' : '')} />
            <span className="cmdTabular">
              {triggeredCount > 0
                ? L(`${triggeredCount} 触发`, `${triggeredCount} Live`)
                : readyCount > 0
                  ? L(`${readyCount} 可做`, `${readyCount} Ready`)
                  : L('待命', 'Idle')}
            </span>
          </span>
          {!prefs.collapsed ? (
            <strong className="todoHudTitle">{L('战术目标', 'Tactical Goals')}</strong>
          ) : (
            <span className="todoHudTicker" title={collapsedTicker}>
              {collapsedTicker}
            </span>
          )}
        </button>

        <div className="todoHudHeaderActions">
          <button
            type="button"
            className="todoHudIconBtn"
            aria-label={L(`切换透明度 (${opacityPct}%)`, `Cycle opacity (${opacityPct}%)`)}
            title={L(`透明度 ${opacityPct}%（点击切换 92% / 76% / 60%）`, `Opacity ${opacityPct}% (click to cycle)`)}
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
            title={prefs.pinned ? L('已置顶（点击取消）', 'Pinned on top') : L('点击置顶', 'Pin on top')}
            onClick={() => void handleTogglePin()}
          >
            <Pin size={13} />
          </button>

          <button
            type="button"
            className="todoHudIconBtn"
            aria-expanded={!prefs.collapsed}
            aria-label={prefs.collapsed ? L('展开浮窗', 'Expand HUD') : L('收起为状态条', 'Collapse to bar')}
            title={prefs.collapsed ? L('展开', 'Expand') : L('收起为单行状态条', 'Collapse to ticker bar')}
            onClick={() => setPrefs(p => ({ ...p, collapsed: !p.collapsed }))}
          >
            <ChevronDown size={14} className={prefs.collapsed ? 'cmdRot180' : undefined} />
          </button>

          <button
            type="button"
            className="todoHudIconBtn"
            aria-label={L('打开主指挥台', 'Open Command Center')}
            title={L('打开主窗口战术指挥台', 'Open Command Center in main window')}
            onClick={() => void handleOpenMainCommandCenter()}
          >
            <ExternalLink size={13} />
          </button>

          <button
            type="button"
            className="todoHudIconBtn"
            aria-label={L('隐藏浮窗', 'Hide HUD')}
            title={L('隐藏 (Alt+Shift+T 随时呼出)', 'Hide (Alt+Shift+T to toggle)')}
            onClick={handleHide}
          >
            <X size={14} />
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
          {/* READY NOW Spotlight Section */}
          <div className="todoHudSpotlight">
            <div className="todoHudSectionLabel">
              <span>
                {triggeredCount > 0
                  ? L('READY NOW · 窗口触发中', 'READY NOW · LIVE WINDOWS')
                  : L('READY NOW · 当前可做', 'READY NOW')}
              </span>
              <span className="cmdTabular">{spotlightItems.length}</span>
            </div>

            {spotlightItems.length > 0 ? (
              <div className="todoHudCardList">
                {spotlightItems.map(entry => {
                  const { todo, eval: ev } = entry;
                  const urgent = ev.isTriggeredWindow && isUrgent(ev.expiresAt, todosState.nowMs);
                  const badge = en ? ev.badgeEn : ev.badgeZh;
                  const timeLeft = en ? ev.countdownEn : ev.countdownZh;
                  const pct =
                    todo.target > 1
                      ? Math.min(100, Math.round((todo.current / Math.max(1, todo.target)) * 100))
                      : 0;
                  return (
                    <article
                      key={todo.id}
                      className={
                        'todoHudCard' +
                        (ev.isTriggeredWindow ? (urgent ? ' is-urgent' : ' is-triggered') : ' is-anytime') +
                        (flashId === todo.id ? ' is-flash' : '')
                      }
                    >
                      <div className="todoHudCardEdge" aria-hidden="true" />
                      <div className="todoHudCardContent">
                        <div className="todoHudCardLeft">
                          <strong className="todoHudCardTitle" title={todo.title}>
                            {todo.title}
                          </strong>
                          <div className="todoHudCardBadgeRow">
                            <span
                              className={
                                'todoHudTriggerTag' +
                                (ev.isTriggeredWindow ? (urgent ? ' is-urgent' : ' is-mint') : '')
                              }
                            >
                              <HudTriggerIcon trigger={todo.trigger} />
                              <span>{badge}</span>
                              {timeLeft && (
                                <span className="todoHudTagTime cmdTabular">
                                  {L(`剩 ${timeLeft}`, timeLeft)}
                                </span>
                              )}
                            </span>
                          </div>
                        </div>

                        <div className="todoHudCardRight">
                          {todo.target > 1 && (
                            <span className="todoHudFraction cmdTabular">
                              {todo.current}/{todo.target}
                            </span>
                          )}
                          <button
                            type="button"
                            className="todoHudHitBtn"
                            aria-label={
                              todo.target > 1
                                ? L(`${todo.title} 进度加一`, `Increment ${todo.title}`)
                                : L(`完成 ${todo.title}`, `Complete ${todo.title}`)
                            }
                            onClick={() => handleQuickAction(entry)}
                          >
                            {todo.target > 1 ? '+1' : <Check size={14} strokeWidth={2.6} />}
                          </button>
                        </div>
                      </div>

                      {todo.target > 1 && (
                        <div className="todoHudProgressTrack" aria-hidden="true">
                          <div className="todoHudProgressFill" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="todoHudCalmEmpty">
                <span className="todoHudCalmTitle">{L('当前无触发中目标', 'No active triggers right now')}</span>
                <span className="todoHudCalmSub cmdTabular">
                  {nextUpcoming
                    ? L(
                        `下个窗口：${nextUpcoming.eval.badgeZh} · ${nextUpcoming.eval.countdownZh ?? ''} 后`,
                        `Next: ${nextUpcoming.eval.badgeEn} in ${nextUpcoming.eval.countdownEn ?? ''}`,
                      )
                    : L('在主窗口指挥台添加带世界条件的战术目标', 'Add triggered goals in the Command Center')}
                </span>
              </div>
            )}
          </div>

          {/* Collapsible Waiting / Anytime Drawer */}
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
                    {L(`等待与随时目标 (${drawerItems.length})`, `Waiting & Anytime (${drawerItems.length})`)}
                  </span>
                </span>
                {nextUpcoming && (en ? nextUpcoming.eval.countdownEn : nextUpcoming.eval.countdownZh) && (
                  <span className="todoHudDrawerHint cmdTabular">
                    {L(
                      `下个窗口 ${nextUpcoming.eval.countdownZh} 后`,
                      `Next in ${nextUpcoming.eval.countdownEn}`,
                    )}
                  </span>
                )}
              </button>

              {prefs.waitingOpen && (
                <div className="todoHudDrawerList">
                  {drawerItems.map(entry => {
                    const { todo, eval: ev } = entry;
                    const timeStr = en ? ev.countdownEn : ev.countdownZh;
                    return (
                      <div key={todo.id} className="todoHudDenseRow">
                        <span className="todoHudDenseTitle" title={todo.title}>
                          {todo.title}
                        </span>
                        <span className="todoHudDenseMeta cmdTabular">
                          {ev.status === 'waiting' ? (
                            <>
                              <Clock size={10} />
                              {timeStr ? L(`${timeStr}后`, `in ${timeStr}`) : L('等待', 'Wait')}
                            </>
                          ) : (
                            L('随时', 'Any')
                          )}
                        </span>
                        <button
                          type="button"
                          className="todoHudDenseBtn"
                          title={todo.target > 1 ? `${todo.current}/${todo.target} (+1)` : L('标记完成', 'Complete')}
                          onClick={() => handleQuickAction(entry)}
                        >
                          {todo.target > 1 ? '+1' : <Check size={11} strokeWidth={2.5} />}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Quick Footer Hint */}
          <footer className="todoHudFooter">
            <span className="todoHudShortcutHint">
              <kbd>Alt+Shift+T</kbd> {L('呼出/隐藏', 'Toggle')} · {opacityPct}%
            </span>
            <button type="button" className="todoHudFooterHide" onClick={handleHide}>
              {L('隐藏', 'Hide')}
            </button>
          </footer>
        </>
      )}
    </section>
  );
}
