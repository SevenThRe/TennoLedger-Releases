import {
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Flame,
  ListChecks,
  MessageSquare,
  PictureInPicture2,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccounts } from './AccountProvider';
import { native } from './api';
import { showInfoToast, showSuccessToast } from './appToast';
import { useEscapeHandler } from './escapeStack';
import { popoverMotionProps, TabPill, useMotion } from './MotionProvider';
import OrdisAvatar from './OrdisAvatar';
import { ORDIS_OPEN_WITH_PROMPT_EVENT } from './ordisModel';
import {
  ROUTINE_FISSURE_MODE_OPTIONS,
  type FissureRecommendationSource,
  type RecommendedFissure,
  type RoutineTask,
  type TodayQuickAction,
} from './routineModel';
import { nextDailyReset } from './standingModel';
import { openTodoHud } from './todoRuntime';
import { useWorldNodes } from './useArbitrations';
import { useOrdisAppearance } from './useOrdisAppearance';
import { useRoutineAdvisor } from './useRoutineAdvisor';
import { useTodos } from './useTodos';
import { countdown, missionZh } from './worldModel';
import { worldResetTimes } from './worldRailModel';
import './routinePanel.css';

type TaskFilterTab = 'unfinished' | 'daily' | 'weekly' | 'done' | 'all';

type RoutinePanelProps = {
  onNavigate?: (page: string) => void;
};

const FILTER_TAB_ORDER: readonly TaskFilterTab[] = ['unfinished', 'daily', 'weekly', 'done', 'all'];
const SOURCE_MODE_ORDER: readonly FissureRecommendationSource[] = ['smart', 'subscriptions'];
const KNOWN_TIER_ICONS = new Set(['lith', 'meso', 'neo', 'axi', 'requiem']);

function fissureTierIconSrc(tier?: string | null): string | null {
  const key = (tier ?? '').toLowerCase();
  if (key === 'omnia') return '/reference/ui/multiRelic2.png';
  if (KNOWN_TIER_ICONS.has(key)) return `/reference/ui/fissure-tier-${key}.png`;
  return null;
}

export default function RoutinePanel({ onNavigate }: RoutinePanelProps) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const { scope } = useAccounts();
  const nodes = useWorldNodes();
  const [ordisAppearance] = useOrdisAppearance();
  const {
    recommendation,
    prefs,
    updatePrefs,
    resetPrefs,
    syncFromSubscriptions,
    toggleManualCheck,
    now,
  } = useRoutineAdvisor(en);
  const todosState = useTodos(scope);

  const [tab, setTab] = useState<TaskFilterTab>('unfinished');
  const [prefsOpen, setPrefsOpen] = useState(false);

  const tabRefs = useRef<Partial<Record<TaskFilterTab, HTMLButtonElement | null>>>({});
  const sourceRefs = useRef<Partial<Record<FissureRecommendationSource, HTMLButtonElement | null>>>({});

  useEscapeHandler(prefsOpen, () => setPrefsOpen(false));

  const existingRoutineKeys = useMemo(
    () =>
      new Set(
        todosState.todos
          .filter(t => !t.completed && t.routineKey)
          .map(t => t.routineKey as string),
      ),
    [todosState.todos],
  );

  const existingTitles = useMemo(
    () => new Set(todosState.todos.filter(t => !t.completed).map(t => t.title.trim().toLowerCase())),
    [todosState.todos],
  );

  const isTaskInTodo = (task: RoutineTask) =>
    existingRoutineKeys.has(task.id) ||
    existingTitles.has((en ? task.titleEn : task.titleZh).trim().toLowerCase()) ||
    existingTitles.has(task.todoTemplate.title.trim().toLowerCase());

  const isFissureInTodo = (f: RecommendedFissure) =>
    existingTitles.has(f.todoTemplate.title.trim().toLowerCase());

  const isQuickActionInTodo = (action: TodayQuickAction) =>
    (action.todoTemplate.routineKey ? existingRoutineKeys.has(action.todoTemplate.routineKey) : false) ||
    existingTitles.has(action.todoTemplate.title.trim().toLowerCase());

  const handleAddTaskToTodo = (task: RoutineTask) => {
    if (isTaskInTodo(task)) {
      showInfoToast(L('该任务已在目标清单中', 'Already in your Todo list'));
      return;
    }
    todosState.addTodo(task.todoTemplate);
    showSuccessToast(
      L(`已加入目标清单：${task.titleZh}`, `Added to Todo: ${task.titleEn}`),
    );
  };

  const handleAddFissureToTodo = (f: RecommendedFissure) => {
    if (isFissureInTodo(f)) {
      showInfoToast(L('该裂缝已在目标清单中', 'Already in your Todo list'));
      return;
    }
    todosState.addTodo(f.todoTemplate);
    showSuccessToast(
      L(`已加入目标清单：${f.tierLabel} ${f.missionLabel}`, `Added to Todo: ${f.tierLabel} ${f.missionLabel}`),
    );
  };

  const handleAddQuickActionToTodo = (action: TodayQuickAction) => {
    if (isQuickActionInTodo(action)) {
      showInfoToast(L('该推荐已在目标清单中', 'Already in your Todo list'));
      return;
    }
    todosState.addTodo(action.todoTemplate);
    showSuccessToast(
      L(`已加入目标清单：${action.titleZh}`, `Added to Todo: ${action.titleEn}`),
    );
  };

  const handleAddAllUnfinishedToTodo = () => {
    const verifiedUnfinished = recommendation.tasks.filter(
      task => task.status === 'todo' || task.status === 'in_progress',
    );
    if (verifiedUnfinished.length === 0) {
      const hasUnknown = recommendation.tasks.some(task => task.status === 'unknown');
      showInfoToast(
        hasUnknown
          ? L('尚未同步今日库存，请先同步游戏数据，或单独将需要的任务加入目标清单', 'Inventory not synced today — sync game data first or add individual goals')
          : L('所有任务均已完成', 'All tracked tasks are complete'),
      );
      return;
    }
    let added = 0;
    for (const task of verifiedUnfinished) {
      if (isTaskInTodo(task)) continue;
      todosState.addTodo(task.todoTemplate);
      added += 1;
    }
    if (added > 0) {
      showSuccessToast(
        L(`已将 ${added} 项已确认未做任务加入目标清单`, `Added ${added} unfinished task(s) to Todo`),
      );
    } else {
      showInfoToast(L('所有已确认未做任务均已在目标清单中', 'All verified unfinished tasks are already in Todo'));
    }
  };

  const handleOpenTodoHud = () => {
    if (!native) {
      showInfoToast(L('置顶目标浮窗仅在桌面端可用', 'Pinned Todo HUD is available in the desktop app'));
      return;
    }
    void openTodoHud().catch(() => {});
  };

  const handleAskOrdis = () => {
    window.dispatchEvent(
      new CustomEvent(ORDIS_OPEN_WITH_PROMPT_EVENT, {
        detail: {
          prompt: en
            ? 'Give me a concise action plan for today based on my unfinished daily/weekly tasks, Cryotic needs, and active fissures.'
            : '请结合我今天未做的日常/周常任务、永冻晶矿缺口和当前推荐裂缝，给我一份一句话总结和执行顺序建议。',
          autoSend: true,
        },
      }),
    );
  };

  const togglePreferredMode = (mode: string) => {
    const exists = prefs.preferredFastModes.includes(mode);
    const next = exists
      ? prefs.preferredFastModes.filter(item => item !== mode)
      : [...prefs.preferredFastModes, mode];
    updatePrefs({ preferredFastModes: next });
  };

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, current: TaskFilterTab) => {
    const idx = FILTER_TAB_ORDER.indexOf(current);
    let nextIdx = -1;
    if (event.key === 'ArrowRight') nextIdx = (idx + 1) % FILTER_TAB_ORDER.length;
    else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + FILTER_TAB_ORDER.length) % FILTER_TAB_ORDER.length;
    else if (event.key === 'Home') nextIdx = 0;
    else if (event.key === 'End') nextIdx = FILTER_TAB_ORDER.length - 1;
    if (nextIdx >= 0) {
      event.preventDefault();
      const nextTab = FILTER_TAB_ORDER[nextIdx];
      setTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  };

  const handleSourceKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    current: FissureRecommendationSource,
  ) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const idx = SOURCE_MODE_ORDER.indexOf(current);
    const nextMode = SOURCE_MODE_ORDER[(idx + 1) % SOURCE_MODE_ORDER.length];
    updatePrefs({ fissureSource: nextMode });
    sourceRefs.current[nextMode]?.focus();
  };

  const filteredTasks = useMemo(() => {
    return recommendation.tasks.filter(task => {
      if (tab === 'unfinished') return task.status !== 'done';
      if (tab === 'daily') return task.period === 'daily';
      if (tab === 'weekly') return task.period === 'weekly';
      if (tab === 'done') return task.status === 'done';
      return true;
    });
  }, [recommendation.tasks, tab]);

  const counts = useMemo(() => {
    const all = recommendation.tasks;
    return {
      unfinished: all.filter(t => t.status !== 'done').length,
      daily: all.filter(t => t.period === 'daily').length,
      dailyUnfinished: all.filter(t => t.period === 'daily' && t.status !== 'done').length,
      weekly: all.filter(t => t.period === 'weekly').length,
      weeklyUnfinished: all.filter(t => t.period === 'weekly' && t.status !== 'done').length,
      done: all.filter(t => t.status === 'done').length,
      all: all.length,
    };
  }, [recommendation.tasks]);

  const { cryotic, fissures } = recommendation;
  const topQuickAction = recommendation.quickActions[0] ?? null;
  const topQuickInTodo = topQuickAction ? isQuickActionInTodo(topQuickAction) : false;

  const strategyBadge =
    prefs.fissureSource === 'subscriptions'
      ? L('仅订阅', 'Subs')
      : fissures.cryoticExcavationActive
        ? L('智能·挖掘', 'Smart·Exc')
        : L('智能', 'Smart');

  const fissureStrategyLabel =
    fissures.strategy === 'subscriptions'
      ? L('来源：通知订阅规则', 'Source: Subscriptions')
      : fissures.cryoticExcavationActive
        ? fissures.noExcavationAvailable
          ? L('缺永冻 · 无挖掘，已回退偏好', 'Cryotic needed · Fallback')
          : L('缺永冻 · 挖掘优先', 'Cryotic · Excavation priority')
        : !cryotic.known
          ? L('待同步库存 · 偏好快速模式', 'Unsynced · Preferred modes')
          : cryotic.insufficient && !prefs.autoExcavationForCryotic
            ? L('已关闭挖掘优先 · 偏好快速模式', 'Excavation priority off · Preferred')
            : L('永冻充裕 · 偏好快速模式', 'Cryotic covered · Fast modes');

  const cryoticTooltip = useMemo(() => {
    if (!cryotic.known) {
      return L('同步库存后可自动计算未毕业装备所需永冻晶矿', 'Sync inventory to calculate remaining Cryotic needs');
    }
    const base = L(
      `库存 ${cryotic.owned.toLocaleString()} / 剩余需求 ${cryotic.totalNeeded.toLocaleString()}`,
      `Owned ${cryotic.owned.toLocaleString()} / Needed ${cryotic.totalNeeded.toLocaleString()}`,
    );
    if (cryotic.topItems.length === 0) return base;
    const topStr = cryotic.topItems
      .slice(0, 4)
      .map(item => `${en ? item.name : item.zh || item.name} (${item.cryotic.toLocaleString()})`)
      .join(' · ');
    return `${base} — ${L('主要需求：', 'Top needs: ')}${topStr}`;
  }, [cryotic, en]);

  const standardResets = useMemo(() => {
    const resets = worldResetTimes(now);
    const dailyIso = nextDailyReset(now);
    const weeklyIso = new Date(resets.weekly).toISOString();
    return {
      dailyMs: Date.parse(dailyIso),
      weeklyMs: resets.weekly,
      dailyText: countdown(dailyIso, now, en),
      weeklyText: countdown(weeklyIso, now, en),
    };
  }, [now, en]);

  const sourceBadge = (source: RoutineTask['source']) => {
    if (source === 'inventory') return { label: L('库存同步', 'Synced'), cls: 'is-synced' };
    if (source === 'session_log') return { label: L('本会话日志', 'EE.log'), cls: 'is-log' };
    if (source === 'manual') return { label: L('手动打卡', 'Manual'), cls: 'is-manual' };
    return { label: L('待同步', 'Unsynced'), cls: 'is-none' };
  };

  return (
    <section className="routinePage" aria-label={L('日常与周常总览', 'Daily & Weekly Routines')}>
      <header className="routineHeader">
        <div className="routineHeaderLeft">
          <h1>{L('日常 / 周常推荐', 'Daily & Weekly Routine')}</h1>
          <div className="routineStatPills">
            <span className={'routineStatPill' + (counts.dailyUnfinished > 0 ? ' is-accent' : ' is-done')}>
              <span>{L('未做日常', 'Daily')}</span>
              <b className="cmdTabular">{counts.dailyUnfinished}</b>
            </span>
            <span className={'routineStatPill' + (counts.weeklyUnfinished > 0 ? ' is-gold' : ' is-done')}>
              <span>{L('未做周常', 'Weekly')}</span>
              <b className="cmdTabular">{counts.weeklyUnfinished}</b>
            </span>
            {cryotic.known && (
              <span
                className={'routineStatPill ' + (cryotic.insufficient ? 'is-gold' : 'is-mint')}
                title={cryoticTooltip}
              >
                <Snowflake size={12} aria-hidden="true" />
                {cryotic.insufficient ? (
                  <>
                    <span>{L('缺永冻', 'Cryotic')}</span>
                    <b className="cmdTabular">{cryotic.deficit.toLocaleString()}</b>
                  </>
                ) : (
                  <span>{L('永冻充裕', 'Cryotic OK')}</span>
                )}
              </span>
            )}
          </div>
        </div>
        <div className="routineHeaderActions">
          <button
            type="button"
            className={'routineBtn' + (prefsOpen ? ' is-active' : '')}
            onClick={() => setPrefsOpen(v => !v)}
            aria-expanded={prefsOpen}
            aria-controls="routine-prefs-panel"
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>{L('推荐偏好', 'Preferences')}</span>
            <span className="routinePrefsBadge">{strategyBadge}</span>
          </button>
          <button
            type="button"
            className="routineBtn"
            onClick={handleAddAllUnfinishedToTodo}
            disabled={counts.unfinished === 0}
          >
            <ListChecks size={14} aria-hidden="true" />
            <span>{L('未做入清单', 'Add Unfinished')}</span>
          </button>
          <button
            type="button"
            className="routineBtn"
            onClick={handleOpenTodoHud}
            title={L('打开置顶目标浮窗 (Alt+Shift+T)', 'Open Pinned Todo HUD (Alt+Shift+T)')}
          >
            <PictureInPicture2 size={14} aria-hidden="true" />
            <span>{L('目标浮窗', 'Todo HUD')}</span>
          </button>
          <button type="button" className="routineBtn is-primary" onClick={handleAskOrdis}>
            <MessageSquare size={14} aria-hidden="true" />
            <span>{L('问 Ordis', 'Ask Ordis')}</span>
          </button>
        </div>
      </header>

      {/* Compact Ordis One-Line Recommendation Hero */}
      <div className="routineHero">
        <div className="routineHeroAvatar">
          <OrdisAvatar
            size={36}
            mood={counts.unfinished > 0 ? 'ready' : 'idle'}
            appearance={ordisAppearance}
            reduced={reduced}
          />
        </div>
        <div className="routineHeroBody">
          <div className="routineHeroEyebrow">
            <Sparkles size={12} aria-hidden="true" />
            <span>{L('Ordis 今日建议', "Ordis Today's Pick")}</span>
            <span
              className={
                'routineCryoticPill ' +
                (cryotic.known
                  ? cryotic.insufficient
                    ? 'is-deficit'
                    : 'is-covered'
                  : 'is-unknown')
              }
              title={cryoticTooltip}
            >
              <Snowflake size={11} aria-hidden="true" />
              {!cryotic.known
                ? L('永冻待同步', 'Cryotic unsynced')
                : cryotic.insufficient
                  ? L(
                      `永冻缺口 ${cryotic.deficit.toLocaleString()} · 挖掘优先`,
                      `-${cryotic.deficit.toLocaleString()} Cryotic · Excavation`,
                    )
                  : L(
                      `库存 ${cryotic.owned.toLocaleString()} 永冻 · 充裕`,
                      `${cryotic.owned.toLocaleString()} Cryotic · Covered`,
                    )}
            </span>
          </div>
          <p className="routineHeroHeadline">
            {en ? recommendation.headlineEn : recommendation.headlineZh}
          </p>
        </div>
        {topQuickAction && (
          <button
            type="button"
            className={'routineHeroQuickBtn' + (topQuickInTodo ? ' is-added' : '')}
            onClick={() => handleAddQuickActionToTodo(topQuickAction)}
            title={
              en
                ? `${topQuickAction.titleEn} — ${topQuickAction.subtitleEn}`
                : `${topQuickAction.titleZh} — ${topQuickAction.subtitleZh}`
            }
          >
            {topQuickInTodo ? <Check size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
            <span className="routineHeroQuickLabel">
              {topQuickInTodo
                ? L('首推已在清单', 'Top Pick in Todo')
                : L(`首推：${topQuickAction.titleZh}`, `Add: ${topQuickAction.titleEn}`)}
            </span>
          </button>
        )}
      </div>

      {/* Expandable Recommendation Preferences */}
      <AnimatePresence initial={false}>
        {prefsOpen && (
          <m.section
            id="routine-prefs-panel"
            key="routine-prefs"
            className="routinePrefsPanel"
            aria-label={L('今日推荐与裂缝偏好设置', 'Recommendation & Fissure Preferences')}
            {...popoverMotionProps(reduced, 'bottom')}
          >
            <div className="routinePrefsHeader">
              <div>
                <h2>{L('推荐偏好与裂缝策略', 'Recommendation & Fissure Preferences')}</h2>
                <p>
                  {L(
                    '通知订阅用于高优先级打断提醒；推荐偏好用于主动排序「现在打什么」，默认互不干扰。',
                    'Notification subscriptions alert you; recommendation preferences rank what to play now.',
                  )}
                </p>
              </div>
              <div className="routinePrefsActions">
                <button
                  type="button"
                  className="routineBtn is-sm"
                  onClick={() => {
                    resetPrefs();
                    showInfoToast(L('已恢复默认推荐偏好', 'Preferences reset to defaults'));
                  }}
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  <span>{L('恢复默认', 'Reset')}</span>
                </button>
                <button
                  type="button"
                  className="routineIconBtn"
                  aria-label={L('关闭推荐偏好', 'Close preferences')}
                  onClick={() => setPrefsOpen(false)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="routinePrefsBody">
              <div className="routinePrefGroup">
                <span className="routinePrefLabel" id="routine-source-label">
                  {L('裂缝推荐策略', 'Fissure Source Mode')}
                </span>
                <div className="routineStrategyRow">
                  <div
                    className="routineSegControl"
                    role="radiogroup"
                    aria-labelledby="routine-source-label"
                  >
                    <button
                      ref={el => {
                        sourceRefs.current.smart = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={prefs.fissureSource === 'smart'}
                      tabIndex={prefs.fissureSource === 'smart' ? 0 : -1}
                      className={'motionTabBtn' + (prefs.fissureSource === 'smart' ? ' active' : '')}
                      onClick={() => updatePrefs({ fissureSource: 'smart' })}
                      onKeyDown={e => handleSourceKeyDown(e, 'smart')}
                    >
                      {prefs.fissureSource === 'smart' && <TabPill layoutId="routine-fissure-source" />}
                      <span className="motionTabLabel">{L('智能偏好', 'Smart')}</span>
                    </button>
                    <button
                      ref={el => {
                        sourceRefs.current.subscriptions = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={prefs.fissureSource === 'subscriptions'}
                      tabIndex={prefs.fissureSource === 'subscriptions' ? 0 : -1}
                      className={'motionTabBtn' + (prefs.fissureSource === 'subscriptions' ? ' active' : '')}
                      onClick={() => updatePrefs({ fissureSource: 'subscriptions' })}
                      onKeyDown={e => handleSourceKeyDown(e, 'subscriptions')}
                    >
                      {prefs.fissureSource === 'subscriptions' && <TabPill layoutId="routine-fissure-source" />}
                      <span className="motionTabLabel">{L('复用通知订阅', 'Subscriptions')}</span>
                    </button>
                  </div>
                  {prefs.fissureSource === 'smart' && (
                    <button
                      type="button"
                      className="routineBtn is-sm"
                      onClick={() => {
                        syncFromSubscriptions();
                        showSuccessToast(
                          L('已从裂缝通知订阅导入难度与任务类型偏好', 'Imported fissure preferences from notification rules'),
                        );
                      }}
                    >
                      <RefreshCw size={12} aria-hidden="true" />
                      <span>{L('从通知订阅导入', 'Import from Subscriptions')}</span>
                    </button>
                  )}
                </div>
                {prefs.fissureSource === 'subscriptions' && (
                  <p className="routinePrefNote">
                    {L(
                      '当前将完全按照「世界状态 → 裂缝提醒」里的订阅规则筛选推荐裂缝。',
                      'Using rules configured under World Timers → Fissure notifications.',
                    )}
                    {onNavigate && (
                      <button
                        type="button"
                        className="routineLinkBtn"
                        onClick={() => onNavigate('world')}
                      >
                        {L('前往调整订阅', 'Edit subscriptions')}
                      </button>
                    )}
                  </p>
                )}
              </div>

              {prefs.fissureSource === 'smart' && (
                <>
                  <div className="routinePrefGroup">
                    <span className="routinePrefLabel">{L('难度范围与智能联动', 'Difficulty & Smart Rules')}</span>
                    <div className="routineSwitchGrid">
                      <label className="routineSwitchItem">
                        <span>{L('推荐普通裂缝', 'Normal Fissures')}</span>
                        <input
                          type="checkbox"
                          role="switch"
                          checked={prefs.includeNormal}
                          onChange={e => updatePrefs({ includeNormal: e.target.checked })}
                        />
                      </label>
                      <label className="routineSwitchItem">
                        <span>{L('推荐钢铁裂缝', 'Steel Path Fissures')}</span>
                        <input
                          type="checkbox"
                          role="switch"
                          checked={prefs.includeSteelPath}
                          onChange={e => updatePrefs({ includeSteelPath: e.target.checked })}
                        />
                      </label>
                      <label className="routineSwitchItem">
                        <span>{L('包含九重天虚空风暴', 'Include Void Storms')}</span>
                        <input
                          type="checkbox"
                          role="switch"
                          checked={prefs.includeVoidStorm}
                          onChange={e => updatePrefs({ includeVoidStorm: e.target.checked })}
                        />
                      </label>
                      <label className="routineSwitchItem">
                        <span>{L('缺永冻时自动优先挖掘裂缝', 'Auto-prioritize Excavation for Cryotic')}</span>
                        <input
                          type="checkbox"
                          role="switch"
                          checked={prefs.autoExcavationForCryotic}
                          onChange={e => updatePrefs({ autoExcavationForCryotic: e.target.checked })}
                        />
                      </label>
                      <label className="routineSwitchItem">
                        <span>{L('命中通知订阅自动置顶加权', 'Boost subscribed fissures')}</span>
                        <input
                          type="checkbox"
                          role="switch"
                          checked={prefs.boostSubscribedFissures}
                          onChange={e => updatePrefs({ boostSubscribedFissures: e.target.checked })}
                        />
                      </label>
                    </div>
                  </div>

                  <div className="routinePrefGroup">
                    <span className="routinePrefLabel">
                      {L(
                        '永冻充裕时的偏好裂缝任务类型（默认：捕获 / 歼灭 / 防御 / 生存）',
                        'Preferred fissure modes when Cryotic is covered',
                      )}
                    </span>
                    <div className="routineModeChips">
                      {ROUTINE_FISSURE_MODE_OPTIONS.map(mode => {
                        const selected = prefs.preferredFastModes.includes(mode);
                        return (
                          <button
                            key={mode}
                            type="button"
                            className={'routineModeChip' + (selected ? ' is-selected' : '')}
                            aria-pressed={selected}
                            onClick={() => togglePreferredMode(mode)}
                          >
                            {selected && <Check size={11} aria-hidden="true" />}
                            <span>{en ? mode : (missionZh[mode] ?? mode)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              <div className="routinePrefGroup">
                <span className="routinePrefLabel">{L('一句话推荐内容范围', 'One-Liner Scope')}</span>
                <div className="routineSwitchGrid">
                  <label className="routineSwitchItem">
                    <span>{L('汇总未做每日任务', 'Include unfinished dailies')}</span>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={prefs.includeDailyInSummary}
                      onChange={e => updatePrefs({ includeDailyInSummary: e.target.checked })}
                    />
                  </label>
                  <label className="routineSwitchItem">
                    <span>{L('汇总未做每周任务', 'Include unfinished weeklies')}</span>
                    <input
                      type="checkbox"
                      role="switch"
                      checked={prefs.includeWeeklyInSummary}
                      onChange={e => updatePrefs({ includeWeeklyInSummary: e.target.checked })}
                    />
                  </label>
                </div>
              </div>
            </div>
          </m.section>
        )}
      </AnimatePresence>

      {/* Recommended Fissures Strip */}
      <section className="routineSection">
        <div className="routineSectionHeader">
          <div className="routineSectionTitle">
            <Flame size={15} className="routineSectionIcon" aria-hidden="true" />
            <h2>{L('当前智能推荐裂缝', 'Recommended Fissures Right Now')}</h2>
            <span className="routineStrategyTag">{fissureStrategyLabel}</span>
          </div>
          {onNavigate && (
            <button type="button" className="routineLinkBtn" onClick={() => onNavigate('world')}>
              {L('全部裂缝与订阅 →', 'All fissures & alerts →')}
            </button>
          )}
        </div>

        {fissures.items.length > 0 ? (
          <div className="routineFissureGrid">
            {fissures.items.map(item => {
              const inTodo = isFissureInTodo(item);
              const tierIcon = fissureTierIconSrc(item.event.tier);
              const nodeMeta = nodes[item.event.nodeId];
              const nodeLabel = en ? nodeMeta?.name || item.event.node : nodeMeta?.zh || item.event.node;
              const planetLabel = en ? item.event.planet : nodeMeta?.planetZh || item.event.planet;
              const isSoon = Date.parse(item.event.expiry) - now < 300_000;
              return (
                <article
                  key={item.event.id}
                  className={
                    'routineFissureCard' +
                    (item.reason === 'cryotic_excavation' ? ' is-cryotic' : '') +
                    (item.matchedSubscription ? ' is-subscribed' : '')
                  }
                >
                  <div className="routineFissureTop">
                    <div className="routineFissureBadges">
                      <span className="routineTag is-tier">
                        {tierIcon && <img className="routineTierIcon" src={tierIcon} alt="" />}
                        <span>{item.tierLabel}</span>
                      </span>
                      <span className="routineTag is-mode">{item.missionLabel}</span>
                      {item.event.steelPath && (
                        <span className="routineTag is-sp" title={L('钢铁之路', 'Steel Path')}>
                          <img className="routineSpIcon" src="/reference/ui/expert.png" alt="" />
                          <span>{L('钢铁', 'Steel Path')}</span>
                        </span>
                      )}
                      {item.event.voidStorm && (
                        <span className="routineTag is-storm">{L('九重天', 'Railjack')}</span>
                      )}
                      {item.matchedSubscription && (
                        <span
                          className="routineTag is-sub"
                          title={L('命中裂缝通知订阅规则', 'Matches a fissure alert rule')}
                        >
                          <Bell size={10} aria-hidden="true" />
                          <span>{L('已订阅', 'Sub')}</span>
                        </span>
                      )}
                    </div>
                    <span className={'routineCountdown' + (isSoon ? ' is-soon' : '')}>
                      <Clock size={11} aria-hidden="true" />
                      {item.remaining}
                    </span>
                  </div>
                  <div className="routineFissureNode" title={planetLabel ? `${nodeLabel}, ${planetLabel}` : nodeLabel}>
                    <strong>{nodeLabel}</strong>
                    {planetLabel && <span>{planetLabel}</span>}
                  </div>
                  <div className="routineFissureFooter">
                    <span className="routineReason" title={en ? item.reasonEn : item.reasonZh}>
                      {en ? item.reasonEn : item.reasonZh}
                    </span>
                    <button
                      type="button"
                      className={'routineAddBtn' + (inTodo ? ' is-added' : '')}
                      onClick={() => handleAddFissureToTodo(item)}
                    >
                      {inTodo ? <Check size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
                      <span>{inTodo ? L('已在清单', 'In Todo') : L('加入清单', 'Add')}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="routineEmptyBox">
            {prefs.fissureSource === 'subscriptions'
              ? L(
                  '当前没有命中通知订阅规则的活跃裂缝。可在「推荐偏好」切换为智能偏好或调整裂缝订阅规则。',
                  'No active fissures match your notification subscriptions. Switch to Smart Adaptive or edit rules.',
                )
              : !prefs.includeNormal && !prefs.includeSteelPath && !prefs.includeVoidStorm
                ? L('你已关闭所有裂缝难度/风暴范围，请在「推荐偏好」至少开启一项。', 'All fissure difficulty scopes are disabled in preferences.')
                : L('当前没有符合偏好条件的活跃裂缝。', 'No active fissures match your current preferences.')}
          </div>
        )}
      </section>

      {/* Daily & Weekly Tasks Board */}
      <section className="routineSection">
        <div className="routineSectionHeader">
          <div className="routineSectionTitle">
            <Zap size={15} className="routineSectionIcon" aria-hidden="true" />
            <h2>{L('每日 / 每周任务清单', 'Daily & Weekly Checklist')}</h2>
            <div className="routineResetStrip">
              <span className="routineResetPill" title={L('每日重置倒计时 (UTC 00:00)', 'Daily reset (00:00 UTC)')}>
                <Clock size={11} aria-hidden="true" />
                <span>{L('日更', 'Daily')}</span>
                <b className="cmdTabular">{standardResets.dailyText}</b>
              </span>
              <span className="routineResetPill" title={L('每周重置倒计时 (周一 UTC 00:00)', 'Weekly reset (Mon 00:00 UTC)')}>
                <Clock size={11} aria-hidden="true" />
                <span>{L('周更', 'Weekly')}</span>
                <b className="cmdTabular">{standardResets.weeklyText}</b>
              </span>
            </div>
          </div>
          <div className="routineFilterTabs" role="tablist" aria-label={L('任务筛选', 'Task filter')}>
            {(
              [
                ['unfinished', L(`未做 ${counts.unfinished}`, `Left ${counts.unfinished}`)],
                ['daily', L(`每日 · 剩 ${counts.dailyUnfinished}`, `Daily · ${counts.dailyUnfinished} left`)],
                ['weekly', L(`每周 · 剩 ${counts.weeklyUnfinished}`, `Weekly · ${counts.weeklyUnfinished} left`)],
                ['done', L(`已完成 ${counts.done}`, `Done ${counts.done}`)],
                ['all', L(`全部 ${counts.all}`, `All ${counts.all}`)],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                ref={el => {
                  tabRefs.current[key] = el;
                }}
                id={`routine-tab-${key}`}
                type="button"
                role="tab"
                aria-selected={tab === key}
                aria-controls="routine-task-panel"
                tabIndex={tab === key ? 0 : -1}
                className={'routineTabBtn motionTabBtn' + (tab === key ? ' is-active' : '')}
                onClick={() => setTab(key)}
                onKeyDown={e => handleTabKeyDown(e, key)}
              >
                {tab === key && <TabPill layoutId="routine-filter-tabs" />}
                <span className="motionTabLabel cmdTabular">{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div
          id="routine-task-panel"
          role="tabpanel"
          aria-labelledby={`routine-tab-${tab}`}
        >
          <div className="routineTaskGrid">
            {filteredTasks.map(task => {
              const pct = task.target > 0 ? Math.min(100, Math.round((task.current / task.target) * 100)) : 0;
              const badge = sourceBadge(task.source);
              const inTodo = isTaskInTodo(task);
              const isVerifiedDone = task.source === 'inventory' && task.status === 'done';
              const statusCls =
                task.status === 'done'
                  ? ' is-done'
                  : task.status === 'in_progress'
                    ? ' is-progress'
                    : task.status === 'unknown'
                      ? ' is-unknown'
                      : ' is-todo';
              const expectedResetMs =
                task.period === 'daily' ? standardResets.dailyMs : standardResets.weeklyMs;
              const taskResetMs = Date.parse(task.resetAt);
              const hasDistinctReset =
                Number.isFinite(taskResetMs) && Math.abs(taskResetMs - expectedResetMs) > 60_000;

              return (
                <article key={task.id} className={'routineTaskCard' + statusCls}>
                  <div className="routineTaskTop">
                    <div className="routineTaskMeta">
                      <span className={'routinePeriodTag ' + (task.period === 'daily' ? 'is-daily' : 'is-weekly')}>
                        {task.period === 'daily' ? L('每日', 'Daily') : L('每周', 'Weekly')}
                      </span>
                      <span className={'routineSourceTag ' + badge.cls}>{badge.label}</span>
                    </div>
                    {hasDistinctReset && (
                      <span className="routineCountdown" title={L('独立重置倒计时', 'Custom reset timer')}>
                        <Clock size={11} aria-hidden="true" />
                        {task.countdownText}
                      </span>
                    )}
                  </div>

                  <div className="routineTaskBody">
                    <h3>{en ? task.titleEn : task.titleZh}</h3>
                    <p className="routineTaskSummary">{en ? task.summaryEn : task.summaryZh}</p>
                    {(en ? task.detailEn : task.detailZh) && (
                      <p className="routineTaskDetail">{en ? task.detailEn : task.detailZh}</p>
                    )}
                  </div>

                  {task.target > 1 && (
                    <div className="routineTaskProgress">
                      <div
                        className="routineProgressTrack"
                        role="progressbar"
                        aria-valuenow={task.current}
                        aria-valuemin={0}
                        aria-valuemax={task.target}
                        aria-label={en ? task.titleEn : task.titleZh}
                      >
                        <div
                          className="routineProgressFill"
                          style={{ transform: `scaleX(${pct / 100})` }}
                        />
                      </div>
                      <span className="routineProgressText">
                        {task.current.toLocaleString()} / {task.target.toLocaleString()}
                      </span>
                    </div>
                  )}

                  <div className="routineTaskActions">
                    {isVerifiedDone ? (
                      <span
                        className="routineVerifiedBadge"
                        title={L('已由库存同步确认为完成', 'Verified complete via inventory sync')}
                      >
                        <CheckCircle2 size={13} aria-hidden="true" />
                        <span>{L('已同步完成', 'Synced Done')}</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={'routineCheckBtn' + (task.status === 'done' ? ' is-checked' : '')}
                        onClick={() => toggleManualCheck(task.id, task.resetKey)}
                        title={
                          task.status === 'done'
                            ? L('点击取消手动打卡', 'Click to undo manual check')
                            : L('手动标记完成（重置后自动清零）', 'Mark done manually (resets automatically)')
                        }
                      >
                        <CheckCircle2 size={13} aria-hidden="true" />
                        {task.status === 'done' ? (
                          <>
                            <span className="routineCheckDefault">{L('已打卡', 'Checked')}</span>
                            <span className="routineCheckHover">{L('取消打卡', 'Undo')}</span>
                          </>
                        ) : (
                          <span>{L('手动打卡', 'Mark Done')}</span>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      className={'routineAddBtn' + (inTodo ? ' is-added' : '')}
                      onClick={() => handleAddTaskToTodo(task)}
                    >
                      {inTodo ? <Check size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
                      <span>{inTodo ? L('已在清单', 'In Todo') : L('加入清单', 'Add')}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {filteredTasks.length === 0 && (
            <div className="routineEmptyBox">
              {tab === 'unfinished'
                ? L('太棒了！当前所有已追踪的每日与每周任务均已完成。', 'All tracked daily & weekly tasks are done!')
                : L('该分类下暂无任务。', 'No tasks in this filter.')}
            </div>
          )}
        </div>
      </section>
    </section>
  );
}
