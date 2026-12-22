import {
  Check,
  ChevronDown,
  MessageSquare,
  PictureInPicture2,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  X,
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
import WeeklyBriefingBoard from './WeeklyBriefingBoard';
import { formatWeeklyDateRange } from './weeklyBriefingModel';
import { countdown, missionZh } from './worldModel';
import { useWorld } from './WorldProvider';
import { worldResetTimes } from './worldRailModel';
import './routinePanel.css';

type RoutineViewMode = 'briefing' | 'checklist';
type TaskFilterTab = 'unfinished' | 'daily' | 'weekly' | 'done';

type RoutinePanelProps = {
  onNavigate?: (page: string) => void;
};

const FILTER_TAB_ORDER: readonly TaskFilterTab[] = ['unfinished', 'daily', 'weekly', 'done'];
const SOURCE_MODE_ORDER: readonly FissureRecommendationSource[] = ['smart', 'subscriptions'];
const KNOWN_TIER_ICONS = new Set(['lith', 'meso', 'neo', 'axi', 'requiem']);

function fissureTierIconSrc(tier?: string | null): string | null {
  const key = (tier ?? '').toLowerCase();
  if (key === 'omnia') return '/reference/ui/multiRelic2.png';
  if (KNOWN_TIER_ICONS.has(key)) return `/reference/ui/fissure-tier-${key}.png`;
  return null;
}

function getTaskInlineCue(task: RoutineTask, en: boolean): string | null {
  if (task.status === 'done') return null;
  const summary = en ? task.summaryEn : task.summaryZh;
  const detail = en ? task.detailEn : task.detailZh;

  switch (task.id) {
    case 'daily:sortie':
    case 'weekly:archon': {
      if (!detail) return null;
      const stripped = detail.replace(/^(?:当前首领：|本周目标：|Boss:\s*|Target:\s*)/, '').trim();
      return stripped || null;
    }
    case 'daily:standing':
      return task.status !== 'unknown' ? summary : null;
    case 'daily:focus':
      if (task.status === 'unknown' || task.target <= 1) return null;
      return en
        ? `${Math.max(0, task.target - task.current).toLocaleString()} left`
        : `剩 ${Math.max(0, task.target - task.current).toLocaleString()}`;
    case 'daily:simaris':
      return summary;
    case 'weekly:netracells':
      if (task.status === 'unknown') return null;
      return en
        ? `${Math.max(0, task.target - task.current)} left`
        : `剩 ${Math.max(0, task.target - task.current)} 脉冲`;
    case 'weekly:circuit':
      if (task.status === 'unknown') return null;
      if (summary.includes('尚未开始') || summary.includes('Not started')) return null;
      return summary;
    case 'weekly:calendar':
      return task.status === 'in_progress' ? summary : null;
    case 'weekly:vendors':
      return task.status === 'in_progress'
        ? en
          ? `${task.current}/${task.target} done`
          : `已兑 ${task.current}/${task.target}`
        : null;
    default:
      return null;
  }
}

function getTaskExpandableDetail(task: RoutineTask, en: boolean): string | null {
  switch (task.id) {
    case 'daily:standing':
      return (en ? task.detailEn : task.detailZh) ?? null;
    case 'weekly:netracells':
      return (en ? task.detailEn : task.detailZh) ?? null;
    case 'weekly:vendors':
      return task.status === 'done' ? null : en ? task.summaryEn : task.summaryZh;
    case 'weekly:maroo':
    case 'weekly:calendar':
    case 'weekly:circuit':
    case 'weekly:nightwave':
      return task.status === 'unknown' ? (en ? task.summaryEn : task.summaryZh) : null;
    case 'daily:steel-incursions':
      return task.status === 'done'
        ? null
        : en
          ? '+5 Steel Essence each (up to +25/day)'
          : '每个 +5 钢铁精华（每日最多 +25）';
    default:
      return null;
  }
}

function formatCompactCount(n: number): string {
  if (n >= 10_000) {
    const k = n / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return n.toLocaleString();
}

function formatCompactProgress(current: number, target: number): string {
  if (target >= 10_000) {
    return `${formatCompactCount(current)}/${formatCompactCount(target)}`;
  }
  return `${current.toLocaleString()}/${target.toLocaleString()}`;
}

export default function RoutinePanel({ onNavigate }: RoutinePanelProps) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);
  const motion = useMotion(); const { reduced } = motion;
  const { scope } = useAccounts();
  const { status: worldStatus } = useWorld();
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

  const [viewMode, setViewMode] = useState<RoutineViewMode>('briefing');
  const [tab, setTab] = useState<TaskFilterTab>('unfinished');
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [fissuresExpanded, setFissuresExpanded] = useState(false);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());

  const tabRefs = useRef<Partial<Record<TaskFilterTab, HTMLButtonElement | null>>>({});
  const sourceRefs = useRef<Partial<Record<FissureRecommendationSource, HTMLButtonElement | null>>>({});

  useEscapeHandler(prefsOpen, () => setPrefsOpen(false));

  const toggleExpanded = (id: string) => {
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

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
    const list = recommendation.tasks.filter(task => {
      if (tab === 'unfinished') return task.status !== 'done';
      if (tab === 'daily') return task.period === 'daily';
      if (tab === 'weekly') return task.period === 'weekly';
      return task.status === 'done';
    });
    if (tab === 'daily' || tab === 'weekly') {
      return [...list].sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done'));
    }
    return list;
  }, [recommendation.tasks, tab]);

  const { dailyTasks, weeklyTasks, showGroupHeadings } = useMemo(() => {
    if (tab !== 'unfinished' && tab !== 'done') {
      return { dailyTasks: filteredTasks, weeklyTasks: [] as RoutineTask[], showGroupHeadings: false };
    }
    const daily = filteredTasks.filter(t => t.period === 'daily');
    const weekly = filteredTasks.filter(t => t.period === 'weekly');
    return {
      dailyTasks: daily,
      weeklyTasks: weekly,
      showGroupHeadings: daily.length > 0 && weekly.length > 0,
    };
  }, [filteredTasks, tab]);

  const counts = useMemo(() => {
    const all = recommendation.tasks;
    const daily = all.filter(t => t.period === 'daily');
    const weekly = all.filter(t => t.period === 'weekly');
    return {
      unfinished: all.filter(t => t.status !== 'done').length,
      dailyUnfinished: daily.filter(t => t.status !== 'done').length,
      dailyTotal: daily.length,
      weeklyUnfinished: weekly.filter(t => t.status !== 'done').length,
      weeklyTotal: weekly.length,
      done: all.filter(t => t.status === 'done').length,
    };
  }, [recommendation.tasks]);

  const { cryotic, fissures, unlocks } = recommendation;
  const steelPathLocked = unlocks.steelPathUnlocked === false;
  const topFissure = fissures.items[0] ?? null;
  const focusActions = recommendation.quickActions.slice(0, 3);
  const visibleFissures = fissuresExpanded ? fissures.items : fissures.items.slice(0, 3);
  const hasAnyUnsyncedUnfinished = recommendation.tasks.some(
    t => t.source === 'none' && t.status !== 'done',
  );

  const strategyBadge =
    prefs.fissureSource === 'subscriptions'
      ? L('仅订阅', 'Subs')
      : fissures.cryoticExcavationActive
        ? L('挖掘', 'Exc')
        : null;

  const fissureStrategyLabel =
    fissures.strategy === 'subscriptions'
      ? L('仅订阅', 'Subscriptions')
      : fissures.cryoticExcavationActive
        ? fissures.noExcavationAvailable
          ? L('缺永冻 · 暂无挖掘', 'Cryotic · Fallback')
          : L('缺永冻 · 挖掘优先', 'Cryotic · Excavation')
        : null;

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
      weekRange: formatWeeklyDateRange(now, en),
    };
  }, [now, en]);

  const renderTaskRow = (task: RoutineTask) => {
    const pct = task.target > 0 ? Math.min(100, Math.round((task.current / task.target) * 100)) : 0;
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

    const inlineCue = getTaskInlineCue(task, en);
    const extraDetail = getTaskExpandableDetail(task, en);
    const isExpanded = extraDetail !== null && expandedIds.has(task.id);
    const showProgress =
      task.target > 1 && (task.status !== 'unknown' || task.current > 0);
    const title = en ? task.titleEn : task.titleZh;

    const headlineContent = (
      <div className="routineTaskHeadline">
        <h3>{title}</h3>
        {inlineCue && <span className="routineTaskCue">{inlineCue}</span>}
        {(task.source === 'inventory' || task.source === 'session_log') && (
          <span
            className={'routineSourceDot ' + (task.source === 'inventory' ? 'is-synced' : 'is-log')}
            title={
              task.source === 'inventory'
                ? L('已由库存同步', 'Synced from inventory')
                : L('已由本会话日志识别', 'Detected from EE.log')
            }
          />
        )}
        {hasDistinctReset && (
          <span
            className="routineTaskTimer cmdTabular"
            title={L('独立重置倒计时', 'Custom reset timer')}
          >
            <img className="routineAssetIcon is-xs" src="/reference/ui/time.png" alt="" />
            {task.countdownText}
          </span>
        )}
        {extraDetail && (
          <ChevronDown
            size={13}
            className={'routineTaskChevron' + (isExpanded ? ' is-open' : '')}
            aria-hidden="true"
          />
        )}
      </div>
    );

    return (
      <article key={task.id} className={'routineTaskCard' + statusCls}>
        <div className="routineTaskRow">
          {isVerifiedDone ? (
            <span
              className="routineCheckToggle is-verified"
              title={L('已由库存同步确认为完成', 'Verified complete via inventory sync')}
              aria-label={L(`${title} 已同步完成`, `${title} verified done`)}
            >
              <Check size={12} aria-hidden="true" />
            </span>
          ) : (
            <button
              type="button"
              className={'routineCheckToggle' + (task.status === 'done' ? ' is-checked' : '')}
              aria-pressed={task.status === 'done'}
              aria-label={
                task.status === 'done'
                  ? L(`取消标记「${title}」`, `Unmark ${title}`)
                  : L(`标记完成「${title}」`, `Mark ${title} done`)
              }
              title={
                task.status === 'done'
                  ? L('点击取消打卡', 'Click to undo')
                  : L('标记完成（重置后自动清零）', 'Mark done (resets automatically)')
              }
              onClick={() => toggleManualCheck(task.id, task.resetKey)}
            >
              {task.status === 'done' && <Check size={12} aria-hidden="true" />}
            </button>
          )}

          {extraDetail ? (
            <button
              type="button"
              className="routineTaskMain routineTaskMainBtn"
              aria-expanded={isExpanded}
              onClick={() => toggleExpanded(task.id)}
            >
              {headlineContent}
            </button>
          ) : (
            <div className="routineTaskMain">{headlineContent}</div>
          )}

          <div className="routineTaskRight">
            {showProgress && (
              <div
                className="routineMiniProgressWrap"
                title={`${task.current.toLocaleString()} / ${task.target.toLocaleString()}`}
              >
                <div
                  className="routineMiniProgressTrack"
                  role="progressbar"
                  aria-valuenow={task.current}
                  aria-valuemin={0}
                  aria-valuemax={task.target}
                  aria-label={title}
                >
                  <div
                    className="routineMiniProgressFill"
                    style={{ transform: `scaleX(${pct / 100})` }}
                  />
                </div>
                <span className="routineMiniProgressText cmdTabular">
                  {formatCompactProgress(task.current, task.target)}
                </span>
              </div>
            )}
            <button
              type="button"
              className={'routineIconActionBtn' + (inTodo ? ' is-added' : '')}
              onClick={() => handleAddTaskToTodo(task)}
              aria-label={
                inTodo
                  ? L(`${title} 已在目标清单`, `${title} in Todo`)
                  : L(`将「${title}」加入目标清单`, `Add ${title} to Todo`)
              }
              title={inTodo ? L('已在目标清单', 'In Todo') : L('加入目标清单', 'Add to Todo')}
            >
              {inTodo ? <Check size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
            </button>
          </div>
        </div>

        {isExpanded && <p className="routineTaskExpanded">{extraDetail}</p>}
      </article>
    );
  };

  return (
    <section className="routinePage" aria-label={L('日常与周常总览', 'Daily & Weekly Routines')}>
      <header className="routineHeader">
        <div className="routineHeaderLeft">
          <div className="routineViewSwitch" role="tablist" aria-label={L('视图切换', 'View switch')}>
            {(
              [
                ['briefing', L('每周简报', 'Weekly Briefing')],
                ['checklist', L('每日与清单', 'Daily & Checklist')],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={viewMode === mode}
                className={'routineViewBtn motionTabBtn' + (viewMode === mode ? ' is-active' : '')}
                onClick={() => setViewMode(mode)}
              >
                {viewMode === mode && <TabPill layoutId="routine-view-switch" />}
                <span className="motionTabLabel">{label}</span>
              </button>
            ))}
          </div>

          <span className="routineProgressPill cmdTabular">
            {L(
              `已打卡 ${counts.done} / ${recommendation.tasks.length}`,
              `${counts.done} / ${recommendation.tasks.length} done`,
            )}
          </span>

          <span className="routineDateRangePill cmdTabular">
            <img className="routineAssetIcon is-xs" src="/reference/ui/time.png" alt="" />
            <span>{standardResets.weekRange}</span>
          </span>

          {viewMode === 'checklist' && (
            <div className="routineResetInline">
              <span title={L('每日重置倒计时 (UTC 00:00)', 'Daily reset (00:00 UTC)')}>
                {L('日更', 'Daily')}{' '}
                <b className="cmdTabular">{standardResets.dailyText}</b>
              </span>
              <span className="routineResetDot" aria-hidden="true">·</span>
              <span title={L('每周重置倒计时 (周一 UTC 00:00)', 'Weekly reset (Mon 00:00 UTC)')}>
                {L('周更', 'Weekly')}{' '}
                <b className="cmdTabular">{standardResets.weeklyText}</b>
              </span>
            </div>
          )}

          {cryotic.known && cryotic.insufficient && (
            <span className="routineStatPill is-gold" title={cryoticTooltip}>
              <img className="routineAssetIcon is-xs" src="/reference/ui/treasure.png" alt="" />
              <span>{L('缺永冻', 'Cryotic')}</span>
              <b className="cmdTabular">{cryotic.deficit.toLocaleString()}</b>
            </span>
          )}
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
            <span>{L('偏好', 'Prefs')}</span>
            {strategyBadge && <span className="routinePrefsBadge">{strategyBadge}</span>}
          </button>
          <button
            type="button"
            className="routineBtn"
            onClick={handleOpenTodoHud}
            title={L('打开置顶目标浮窗 (Alt+Shift+T)', 'Open Pinned Todo HUD (Alt+Shift+T)')}
          >
            <PictureInPicture2 size={14} aria-hidden="true" />
            <span>{L('浮窗', 'HUD')}</span>
          </button>
          <button type="button" className="routineBtn is-primary" onClick={handleAskOrdis}>
            <MessageSquare size={14} aria-hidden="true" />
            <span>{L('问 Ordis', 'Ask Ordis')}</span>
          </button>
        </div>
      </header>

      {/* Compact Ordis Focus Strip (checklist mode) */}
      {viewMode === 'checklist' && (
      <div
        className="routineHero"
        title={en ? recommendation.headlineEn : recommendation.headlineZh}
      >
        <div className="routineHeroAvatar">
          <OrdisAvatar
            size={28}
            mood={counts.unfinished > 0 ? 'ready' : 'idle'}
            appearance={ordisAppearance}
            reduced={reduced}
          />
        </div>
        <div className="routineFocusLabel">
          <img className="routineAssetIcon is-xs" src="/reference/ui/star2.png" alt="" />
          <span>{L('今日优先', "Today's Focus")}</span>
        </div>
        {focusActions.length > 0 ? (
          <div className="routineFocusChips">
            {focusActions.map(action => {
              const inTodo = isQuickActionInTodo(action);
              const isMatchedTopFissure =
                action.kind === 'fissure' &&
                topFissure !== null &&
                action.id === `fissure:${topFissure.event.id}`;
              const isHighlight =
                isMatchedTopFissure &&
                fissures.cryoticExcavationActive &&
                topFissure.reason === 'cryotic_excavation';
              let chipLabel = en ? action.titleEn : action.titleZh;
              if (isMatchedTopFissure) {
                const suffix = topFissure.event.voidStorm
                  ? L('·九重天', '·RJ')
                  : topFissure.event.steelPath
                    ? L('·钢铁', '·SP')
                    : '';
                chipLabel = `${topFissure.tierLabel}·${topFissure.missionLabel}${suffix}`;
              }
              const fullTitle = en ? action.titleEn : action.titleZh;
              const fullSubtitle = en ? action.subtitleEn : action.subtitleZh;
              return (
                <button
                  key={action.id}
                  type="button"
                  className={
                    'routineFocusChip' +
                    (inTodo ? ' is-added' : '') +
                    (isHighlight ? ' is-highlight' : '')
                  }
                  onClick={() => handleAddQuickActionToTodo(action)}
                  title={`${fullTitle} — ${fullSubtitle}`}
                >
                  {inTodo ? <Check size={12} aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
                  <span>{chipLabel}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="routineFocusEmpty">
            {en ? recommendation.headlineEn : recommendation.headlineZh}
          </p>
        )}
      </div>
      )}

      {/* Expandable Recommendation Preferences */}
      <AnimatePresence initial={false}>
        {prefsOpen && (
          <m.section
            id="routine-prefs-panel"
            key="routine-prefs"
            className="routinePrefsPanel"
            aria-label={L('今日推荐与裂缝偏好设置', 'Recommendation & Fissure Preferences')}
            {...popoverMotionProps(motion, 'bottom')}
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
                        <span>
                          {steelPathLocked
                            ? L('推荐钢铁裂缝（当前账号未解锁）', 'Steel Path Fissures (locked)')
                            : L('推荐钢铁裂缝', 'Steel Path Fissures')}
                        </span>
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

      {viewMode === 'briefing' ? (
        <WeeklyBriefingBoard
          status={worldStatus}
          nodes={nodes}
          tasks={recommendation.tasks}
          now={now}
          en={en}
          onToggleTaskCheck={toggleManualCheck}
        />
      ) : (
        <>
      {/* Recommended Fissures Strip */}
      <section className="routineSection">
        <div className="routineSectionHeader">
          <div className="routineSectionTitle">
            <img className="routineAssetIcon is-md" src="/reference/ui/fissure.webp" alt="" />
            <h2>{L('推荐裂缝', 'Fissures')}</h2>
            {fissureStrategyLabel && (
              <span className="routineStrategyTag">{fissureStrategyLabel}</span>
            )}
          </div>
          <div className="routineSectionActions">
            {fissures.items.length > 3 && (
              <button
                type="button"
                className="routineLinkBtn is-muted"
                onClick={() => setFissuresExpanded(v => !v)}
                aria-expanded={fissuresExpanded}
              >
                {fissuresExpanded
                  ? L('收起', 'Show less')
                  : L(`更多 +${fissures.items.length - 3}`, `+${fissures.items.length - 3} more`)}
              </button>
            )}
            {onNavigate && (
              <button type="button" className="routineLinkBtn" onClick={() => onNavigate('world')}>
                {L('全部 →', 'All →')}
              </button>
            )}
          </div>
        </div>

        {visibleFissures.length > 0 ? (
          <div className="routineFissureGrid">
            {visibleFissures.map(item => {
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
                  title={en ? item.reasonEn : item.reasonZh}
                >
                  <div className="routineFissureTop">
                    <div className="routineFissurePrimary">
                      {tierIcon && <img className="routineTierIcon" src={tierIcon} alt="" />}
                      <span className="routineFissureTitle">
                        {item.tierLabel} · {item.missionLabel}
                      </span>
                      {item.event.steelPath && (
                        <span className="routineModTag is-sp" title={L('钢铁之路', 'Steel Path')}>
                          <img className="routineSpIcon" src="/reference/ui/expert.png" alt="" />
                          <span>{L('钢铁', 'SP')}</span>
                        </span>
                      )}
                      {item.event.voidStorm && (
                        <span className="routineModTag is-storm">{L('九重天', 'RJ')}</span>
                      )}
                      {item.reason === 'cryotic_excavation' && (
                        <span className="routineModTag is-cryo">{L('永冻', 'Cryo')}</span>
                      )}
                      {item.matchedSubscription && (
                        <span
                          className="routineSubBell"
                          title={L('命中裂缝通知订阅规则', 'Matches a fissure alert rule')}
                        >
                          <img className="routineAssetIcon is-xs" src="/reference/ui/notification.png" alt="" />
                        </span>
                      )}
                    </div>
                    <span className={'routineCountdown cmdTabular' + (isSoon ? ' is-soon' : '')}>
                      {item.remaining}
                    </span>
                  </div>
                  <div className="routineFissureBottom">
                    <div
                      className="routineFissureNode"
                      title={planetLabel ? `${nodeLabel}, ${planetLabel}` : nodeLabel}
                    >
                      <strong>{nodeLabel}</strong>
                      {planetLabel && <span>{planetLabel}</span>}
                    </div>
                    <button
                      type="button"
                      className={'routineIconActionBtn' + (inTodo ? ' is-added' : '')}
                      onClick={() => handleAddFissureToTodo(item)}
                      aria-label={
                        inTodo
                          ? L('已在目标清单', 'In Todo')
                          : L(`加入目标清单：${item.tierLabel} ${item.missionLabel}`, `Add ${item.tierLabel} ${item.missionLabel} to Todo`)
                      }
                      title={inTodo ? L('已在目标清单', 'In Todo') : L('加入目标清单', 'Add to Todo')}
                    >
                      {inTodo ? <Check size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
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
                  '当前没有命中通知订阅规则的活跃裂缝。可在「偏好」切换为智能偏好或调整裂缝订阅规则。',
                  'No active fissures match your notification subscriptions. Switch to Smart Adaptive or edit rules.',
                )
              : !prefs.includeNormal && !prefs.includeSteelPath && !prefs.includeVoidStorm
                ? L('你已关闭所有裂缝难度/风暴范围，请在「偏好」至少开启一项。', 'All fissure difficulty scopes are disabled in preferences.')
                : !prefs.includeNormal && !prefs.includeVoidStorm && steelPathLocked
                  ? L('当前账号尚未解锁钢铁之路，已自动跳过钢铁裂缝。请在「偏好」开启普通裂缝。', 'Steel Path is not unlocked on this account yet. Enable Normal Fissures in Prefs.')
                  : L('当前没有符合偏好条件的活跃裂缝。', 'No active fissures match your current preferences.')}
          </div>
        )}
      </section>

      {/* Daily & Weekly Checklist */}
      <section className="routineSection">
        <div className="routineSectionHeader">
          <div className="routineSectionTitle">
            <img className="routineAssetIcon is-md" src="/reference/ui/Sortie_b.webp" alt="" />
            <h2>{L('任务清单', 'Checklist')}</h2>
            {hasAnyUnsyncedUnfinished && (
              <span className="routineSyncHint">
                {L('未同步项可直接勾选', 'Click checkboxes to track manually')}
              </span>
            )}
          </div>
          <div className="routineChecklistControls">
            <div className="routineFilterTabs" role="tablist" aria-label={L('任务筛选', 'Task filter')}>
              {(
                [
                  ['unfinished', L(`未做 ${counts.unfinished}`, `Left ${counts.unfinished}`)],
                  [
                    'daily',
                    L(
                      `每日 ${counts.dailyUnfinished}/${counts.dailyTotal}`,
                      `Daily ${counts.dailyUnfinished}/${counts.dailyTotal}`,
                    ),
                  ],
                  [
                    'weekly',
                    L(
                      `每周 ${counts.weeklyUnfinished}/${counts.weeklyTotal}`,
                      `Weekly ${counts.weeklyUnfinished}/${counts.weeklyTotal}`,
                    ),
                  ],
                  ['done', L(`已完成 ${counts.done}`, `Done ${counts.done}`)],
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
            <button
              type="button"
              className="routineBtn is-sm is-ghost"
              onClick={handleAddAllUnfinishedToTodo}
              disabled={counts.unfinished === 0}
              title={L('将已确认未做的任务一键加入目标清单', 'Add verified unfinished tasks to Todo')}
            >
              <img className="routineAssetIcon is-xs" src="/reference/ui/tick.png" alt="" />
              <span>{L('全部入清单', 'Add all')}</span>
            </button>
          </div>
        </div>

        <div
          id="routine-task-panel"
          role="tabpanel"
          aria-labelledby={`routine-tab-${tab}`}
        >
          {filteredTasks.length > 0 ? (
            showGroupHeadings ? (
              <div className="routineTaskGroups">
                <div className="routineTaskGroup">
                  <div className="routineGroupHeading">
                    <span>{L('每日', 'Daily')}</span>
                    <span className="cmdTabular">{dailyTasks.length}</span>
                  </div>
                  <div className="routineTaskList">{dailyTasks.map(renderTaskRow)}</div>
                </div>
                <div className="routineTaskGroup">
                  <div className="routineGroupHeading">
                    <span>{L('每周', 'Weekly')}</span>
                    <span className="cmdTabular">{weeklyTasks.length}</span>
                  </div>
                  <div className="routineTaskList">{weeklyTasks.map(renderTaskRow)}</div>
                </div>
              </div>
            ) : (
              <div className="routineTaskList">{filteredTasks.map(renderTaskRow)}</div>
            )
          ) : (
            <div className="routineEmptyBox">
              {tab === 'unfinished'
                ? L('当前所有已追踪的每日与每周任务均已完成。', 'All tracked daily & weekly tasks are done!')
                : L('该分类下暂无任务。', 'No tasks in this filter.')}
            </div>
          )}
        </div>
      </section>
        </>
      )}
    </section>
  );
}
