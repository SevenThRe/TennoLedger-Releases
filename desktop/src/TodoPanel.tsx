import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS as DndCSS } from '@dnd-kit/utilities';
import {
  Bell,
  BellOff,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  GripVertical,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { showSuccessToast } from './appToast';
import { MOTION_DURATIONS, MOTION_EASE, MOTION_SPRINGS } from './motionModel';
import { popoverMotionProps, TabPill, useMotion } from './MotionProvider';
import {
  TODO_CYCLE_IDS,
  TODO_CYCLE_LABELS,
  TODO_CYCLE_STATES,
  type EvaluatedTodo,
  type TodoCategory,
  type TodoCycleId,
  type TodoItem,
  type TodoResetPolicy,
  type TodoRewardCategory,
  type TodoTrigger,
} from './todoModel';
import { useEscapeHandler } from './escapeStack';
import type { TodayQuickAction } from './routineModel';
import { useRoutineAdvisor } from './useRoutineAdvisor';
import ThemeSelect from './ThemeSelect';
import type { UseTodosResult } from './useTodos';
import './todoPanel.css';

const TODO_ROUTINE_OPEN_STORAGE_KEY = 'tennoledger.todoRoutineOpen.v1';
const MAX_PANEL_ROUTINE_PICKS = 3;

type RoutinePickTag = {
  zh: string;
  en: string;
  tone: 'is-fissure' | 'is-daily' | 'is-weekly' | 'is-accent';
};

function getRoutinePickTag(action: TodayQuickAction): RoutinePickTag {
  if (action.kind === 'fissure') {
    return { zh: '裂缝', en: 'Fissure', tone: 'is-fissure' };
  }
  if (action.kind === 'arbitration') {
    return { zh: '仲裁', en: 'Arb', tone: 'is-accent' };
  }
  if (action.kind === 'reward') {
    return { zh: '奖励', en: 'Reward', tone: 'is-accent' };
  }
  const isWeekly =
    action.id.startsWith('weekly:') ||
    action.todoTemplate.resetPolicy === 'weekly' ||
    action.badgeEn === 'Weekly';
  return isWeekly
    ? { zh: '周常', en: 'Weekly', tone: 'is-weekly' }
    : { zh: '日常', en: 'Daily', tone: 'is-daily' };
}

export type TodoFilter = 'all' | 'ready' | 'waiting' | 'completed';

type TodoPanelProps = {
  todosState: UseTodosResult;
  en: boolean;
  filter?: TodoFilter;
  onFilterChange?: (filter: TodoFilter) => void;
  onNavigate?: (page: string) => void;
  highlightTodoId?: string | null;
};

type TriggerDraft = {
  kind: TodoTrigger['kind'];
  cycleId: TodoCycleId;
  targetState: string;
  bountyQuery: string;
  bountySyndicate: string;
  arbTiers: string[];
  arbNodeQuery: string;
  fissureTier: string;
  fissureSteelPath: 'any' | 'normal' | 'steel';
  fissureMission: string;
  rewardCategory: TodoRewardCategory;
  rewardQuery: string;
};

const CYCLE_STATE_ZH: Record<string, string> = {
  night: '夜晚',
  day: '白天',
  warm: '温暖',
  cold: '寒冷',
  fass: 'Fass',
  vome: 'Vome',
  corpus: 'Corpus',
  grineer: 'Grineer',
  joy: '喜悦',
  fear: '恐惧',
  anger: '愤怒',
  envy: '嫉妒',
  sorrow: '悲伤',
};

const CYCLE_STATE_EN: Record<string, string> = {
  night: 'Night',
  day: 'Day',
  warm: 'Warm',
  cold: 'Cold',
  fass: 'Fass',
  vome: 'Vome',
  corpus: 'Corpus',
  grineer: 'Grineer',
  joy: 'Joy',
  fear: 'Fear',
  anger: 'Anger',
  envy: 'Envy',
  sorrow: 'Sorrow',
};

const BOUNTY_SYNDICATES = [
  { id: 'all', zh: '全部平原/势力', en: 'Any Syndicate' },
  { id: 'CetusSyndicate', zh: '希图斯 · 欧斯托隆', en: 'Cetus · Ostron' },
  { id: 'SolarisSyndicate', zh: '福尔图娜 · 索拉里斯', en: 'Fortuna · Solaris' },
  { id: 'EntratiSyndicate', zh: '殁世幽都 · 英择谛', en: 'Necralisk · Entrati' },
  { id: 'ZarimanSyndicate', zh: '扎里曼 · 坚守者', en: 'Zariman · Holdfasts' },
  { id: 'EntratiLabSyndicate', zh: '解剖圣所 · 科维兽', en: 'Sanctum · Cavia' },
  { id: 'HexSyndicate', zh: '霍瓦尼亚 · 六人组', en: 'Höllvania · The Hex' },
  { id: 'TauFornaxCasino', zh: '终绽休息室 · 熔城联盟', en: 'Lastbloom Lounge · Fornax' },
  { id: 'TauFornaxDocks', zh: '万生巢 90-BF · 熔城联盟', en: 'Manifold 90-BF · Fornax' },
  { id: 'TauFornaxJunkyard', zh: '长者锈园 · 熔城联盟', en: 'Elder Rustgarden · Fornax' },
] as const;

const FISSURE_TIERS = [
  { id: 'all', zh: '任意纪元', en: 'Any Era' },
  { id: 'Lith', zh: '古纪 Lith', en: 'Lith' },
  { id: 'Meso', zh: '前纪 Meso', en: 'Meso' },
  { id: 'Neo', zh: '中纪 Neo', en: 'Neo' },
  { id: 'Axi', zh: '后纪 Axi', en: 'Axi' },
  { id: 'Requiem', zh: '安魂 Requiem', en: 'Requiem' },
  { id: 'Omnia', zh: '全能 Omnia', en: 'Omnia' },
] as const;

const REWARD_CATEGORIES: { id: TodoRewardCategory; zh: string; en: string }[] = [
  { id: 'any', zh: '任意高价值', en: 'Any Valuable' },
  { id: 'catalyst', zh: '蓝土豆·催化剂', en: 'Catalyst' },
  { id: 'reactor', zh: '金土豆·反应堆', en: 'Reactor' },
  { id: 'exilus', zh: '特殊功能槽', en: 'Exilus' },
  { id: 'weapon', zh: '武器部件', en: 'Weapon Part' },
];

function defaultTriggerDraft(): TriggerDraft {
  return {
    kind: 'always',
    cycleId: 'cetus',
    targetState: 'night',
    bountyQuery: '',
    bountySyndicate: 'all',
    arbTiers: ['S', 'A'],
    arbNodeQuery: '',
    fissureTier: 'all',
    fissureSteelPath: 'any',
    fissureMission: '',
    rewardCategory: 'any',
    rewardQuery: '',
  };
}

function triggerToDraft(trigger: TodoTrigger): TriggerDraft {
  const base = defaultTriggerDraft();
  switch (trigger.kind) {
    case 'always':
      return { ...base, kind: 'always' };
    case 'cycle':
      return {
        ...base,
        kind: 'cycle',
        cycleId: trigger.cycleId,
        targetState: trigger.targetState,
      };
    case 'bounty_reward':
      return {
        ...base,
        kind: 'bounty_reward',
        bountyQuery: trigger.query ?? '',
        bountySyndicate: trigger.syndicateTag ?? 'all',
      };
    case 'arbitration':
      return {
        ...base,
        kind: 'arbitration',
        arbTiers: trigger.tiers ? [...trigger.tiers] : [],
        arbNodeQuery: trigger.nodeQuery ?? '',
      };
    case 'fissure':
      return {
        ...base,
        kind: 'fissure',
        fissureTier: trigger.tier ?? 'all',
        fissureSteelPath:
          trigger.steelPath === true ? 'steel' : trigger.steelPath === false ? 'normal' : 'any',
        fissureMission: trigger.missionType ?? '',
      };
    case 'reward_mission':
      return {
        ...base,
        kind: 'reward_mission',
        rewardCategory: trigger.rewardCategory ?? 'any',
        rewardQuery: trigger.query ?? '',
      };
  }
}

function draftToTrigger(draft: TriggerDraft): TodoTrigger {
  switch (draft.kind) {
    case 'always':
      return { kind: 'always' };
    case 'cycle':
      return {
        kind: 'cycle',
        cycleId: draft.cycleId,
        targetState: draft.targetState || TODO_CYCLE_STATES[draft.cycleId][0],
      };
    case 'bounty_reward': {
      const q = draft.bountyQuery.trim();
      const syn = draft.bountySyndicate !== 'all' ? draft.bountySyndicate : undefined;
      if (!q && !syn) return { kind: 'bounty_reward', query: '阿耶精华' };
      return {
        kind: 'bounty_reward',
        query: q,
        ...(syn ? { syndicateTag: syn } : {}),
      };
    }
    case 'arbitration':
      return {
        kind: 'arbitration',
        ...(draft.arbTiers.length > 0 ? { tiers: draft.arbTiers } : {}),
        ...(draft.arbNodeQuery.trim() ? { nodeQuery: draft.arbNodeQuery.trim() } : {}),
      };
    case 'fissure':
      return {
        kind: 'fissure',
        ...(draft.fissureTier !== 'all' ? { tier: draft.fissureTier } : {}),
        ...(draft.fissureSteelPath === 'steel'
          ? { steelPath: true }
          : draft.fissureSteelPath === 'normal'
            ? { steelPath: false }
            : {}),
        ...(draft.fissureMission.trim() ? { missionType: draft.fissureMission.trim() } : {}),
      };
    case 'reward_mission':
      return {
        kind: 'reward_mission',
        rewardCategory: draft.rewardCategory,
        ...(draft.rewardQuery.trim() ? { query: draft.rewardQuery.trim() } : {}),
      };
  }
}

function inferCategoryFromTrigger(kind: TodoTrigger['kind']): TodoCategory {
  switch (kind) {
    case 'cycle':
      return 'eidolon';
    case 'bounty_reward':
      return 'bounty';
    case 'arbitration':
      return 'arbitration';
    case 'fissure':
      return 'relic';
    case 'reward_mission':
      return 'daily';
    default:
      return 'custom';
  }
}

function isUrgentWindow(expiresAt: string | null, nowMs: number): boolean {
  if (!expiresAt) return false;
  const end = Date.parse(expiresAt);
  if (!Number.isFinite(end)) return false;
  const diff = end - nowMs;
  return diff > 0 && diff <= 10 * 60_000;
}

function triggerAssetSrc(trigger: TodoTrigger): string {
  switch (trigger.kind) {
    case 'cycle':
      if (trigger.cycleId === 'cetus' || trigger.cycleId === 'earth') return '/reference/ui/earth.png';
      if (trigger.cycleId === 'vallis') return '/reference/ui/venus.png';
      if (trigger.cycleId === 'cambion') return '/reference/ui/deimos.png';
      if (trigger.cycleId === 'zariman') return '/syndicates/ZarimanSyndicate.png';
      return '/reference/ui/duviriExperience.png';
    case 'bounty_reward':
      return '/reference/bounties/bounty.png';
    case 'arbitration':
      return '/reference/ui/Elitium.png';
    case 'fissure':
      return '/reference/ui/fissure.webp';
    case 'reward_mission':
      return '/reference/ui/treasure.png';
    case 'always':
    default:
      return '/reference/ui/Sortie_b.webp';
  }
}

function TriggerIcon({ trigger, size = 12 }: { trigger: TodoTrigger; size?: number }) {
  return (
    <img
      className="todoAssetIcon"
      src={triggerAssetSrc(trigger)}
      alt=""
      style={{ width: size, height: size }}
    />
  );
}

function TriggerFieldsEditor({
  draft,
  onChange,
  en,
}: {
  draft: TriggerDraft;
  onChange: (next: TriggerDraft) => void;
  en: boolean;
}) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const triggerKinds: { id: TodoTrigger['kind']; zh: string; en: string }[] = [
    { id: 'always', zh: '随时可做', en: 'Anytime' },
    { id: 'cycle', zh: '世界周期', en: 'World Cycle' },
    { id: 'bounty_reward', zh: '赏金奖励', en: 'Bounty Drop' },
    { id: 'arbitration', zh: '仲裁等级', en: 'Arbitration' },
    { id: 'fissure', zh: '虚空裂缝', en: 'Void Fissure' },
    { id: 'reward_mission', zh: '土豆/警报', en: 'Reward Mission' },
  ];

  const cycleStates = TODO_CYCLE_STATES[draft.cycleId];

  return (
    <div className="todoTriggerEditor">
      <div className="todoKindPills" role="radiogroup" aria-label={L('触发条件类型', 'Trigger type')}>
        {triggerKinds.map(k => (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={draft.kind === k.id}
            className={'todoSubChip' + (draft.kind === k.id ? ' is-active' : '')}
            onClick={() => onChange({ ...draft, kind: k.id })}
          >
            {en ? k.en : k.zh}
          </button>
        ))}
      </div>

      {draft.kind === 'cycle' && (
        <div className="todoParamRow">
          <ThemeSelect
            label={L('世界区域', 'World cycle')}
            value={draft.cycleId}
            options={TODO_CYCLE_IDS.map(
              cid => [cid, en ? TODO_CYCLE_LABELS[cid].en : TODO_CYCLE_LABELS[cid].zh] as const,
            )}
            onChange={value => {
              const nextCycle = value as TodoCycleId;
              const nextStates = TODO_CYCLE_STATES[nextCycle];
              onChange({
                ...draft,
                cycleId: nextCycle,
                targetState: nextStates[0],
              });
            }}
          />

          <div className="todoInlineChips">
            {cycleStates.map(state => (
              <button
                key={state}
                type="button"
                className={'todoSubChip' + (draft.targetState === state ? ' is-active-gold' : '')}
                onClick={() => onChange({ ...draft, targetState: state })}
              >
                {en ? CYCLE_STATE_EN[state] ?? state : CYCLE_STATE_ZH[state] ?? state}
              </button>
            ))}
          </div>
        </div>
      )}

      {draft.kind === 'bounty_reward' && (
        <div className="todoParamRow">
          <input
            type="text"
            className="todoCompactInput"
            placeholder={L('奖励关键词，如 阿耶精华 / 蓄力装填 / 遗物', 'Reward keyword (e.g. Aya, Lith...)')}
            value={draft.bountyQuery}
            onChange={e => onChange({ ...draft, bountyQuery: e.target.value })}
          />
          <ThemeSelect
            label={L('限定势力', 'Syndicate filter')}
            value={draft.bountySyndicate}
            options={BOUNTY_SYNDICATES.map(syn => [syn.id, en ? syn.en : syn.zh] as const)}
            onChange={value => onChange({ ...draft, bountySyndicate: value })}
          />
        </div>
      )}

      {draft.kind === 'arbitration' && (
        <div className="todoParamRow">
          <div className="todoInlineChips">
            {(['S', 'A', 'B', 'C', 'D'] as const).map(tier => {
              const active = draft.arbTiers.includes(tier);
              return (
                <button
                  key={tier}
                  type="button"
                  aria-pressed={active}
                  className={'todoSubChip' + (active ? ' is-active-gold' : '')}
                  onClick={() => {
                    const next = active
                      ? draft.arbTiers.filter(t => t !== tier)
                      : [...draft.arbTiers, tier];
                    onChange({ ...draft, arbTiers: next });
                  }}
                >
                  {tier}
                </button>
              );
            })}
            {draft.arbTiers.length === 0 && (
              <span className="todoSubChip is-active">{L('任意等级', 'Any tier')}</span>
            )}
          </div>
          <input
            type="text"
            className="todoCompactInput"
            placeholder={L('可选节点/任务类型，如 拦截 / 防御', 'Optional node or mode')}
            value={draft.arbNodeQuery}
            onChange={e => onChange({ ...draft, arbNodeQuery: e.target.value })}
          />
        </div>
      )}

      {draft.kind === 'fissure' && (
        <div className="todoParamRow todoParamWrap">
          <ThemeSelect
            label={L('遗物纪元', 'Relic era')}
            value={draft.fissureTier}
            options={FISSURE_TIERS.map(t => [t.id, en ? t.en : t.zh] as const)}
            onChange={value => onChange({ ...draft, fissureTier: value })}
          />

          <div className="todoMiniSeg" role="radiogroup" aria-label={L('钢铁之路', 'Steel Path')}>
            {(
              [
                ['any', L('任意', 'Any')],
                ['normal', L('普通', 'Normal')],
                ['steel', L('钢铁', 'SP')],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                role="radio"
                aria-checked={draft.fissureSteelPath === val}
                className={draft.fissureSteelPath === val ? 'is-active' : undefined}
                onClick={() => onChange({ ...draft, fissureSteelPath: val })}
              >
                {label}
              </button>
            ))}
          </div>

          <input
            type="text"
            className="todoCompactInput"
            placeholder={L('任务类型，如 捕获 / 歼灭 / 中断', 'Mission type (e.g. Capture, Cascade)')}
            value={draft.fissureMission}
            onChange={e => onChange({ ...draft, fissureMission: e.target.value })}
          />
        </div>
      )}

      {draft.kind === 'reward_mission' && (
        <div className="todoParamRow todoParamWrap">
          <div className="todoInlineChips">
            {REWARD_CATEGORIES.map(cat => (
              <button
                key={cat.id}
                type="button"
                className={'todoSubChip' + (draft.rewardCategory === cat.id ? ' is-active-gold' : '')}
                onClick={() => onChange({ ...draft, rewardCategory: cat.id })}
              >
                {en ? cat.en : cat.zh}
              </button>
            ))}
          </div>
          <input
            type="text"
            className="todoCompactInput"
            placeholder={L('可选关键词（如 灵枢 / 形式）', 'Optional keyword')}
            value={draft.rewardQuery}
            onChange={e => onChange({ ...draft, rewardQuery: e.target.value })}
          />
        </div>
      )}
    </div>
  );
}

type TodoCardProps = {
  entry: EvaluatedTodo;
  en: boolean;
  nowMs: number;
  highlighted?: boolean;
  isDragging?: boolean;
  isOverlay?: boolean;
  draggable?: boolean;
  dragHandleProps?: Record<string, unknown>;
  onToggle: () => void;
  onStep: (delta: number) => void;
  onToggleNotify: () => void;
  onDelete: () => void;
  onUpdate: (patch: Parameters<UseTodosResult['updateTodo']>[1]) => void;
};

function TodoCardView({
  entry,
  en,
  nowMs,
  highlighted = false,
  isDragging = false,
  isOverlay = false,
  draggable = true,
  dragHandleProps,
  onToggle,
  onStep,
  onToggleNotify,
  onDelete,
  onUpdate,
}: TodoCardProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const motion = useMotion(); const { reduced } = motion;
  const { todo, eval: ev } = entry;
  const [editing, setEditing] = useState(false);

  const prevCurrentRef = useRef(todo.current);
  const [stepBump, setStepBump] = useState<{ seq: number; dir: 1 | -1 }>({ seq: 0, dir: 1 });

  useEffect(() => {
    if (prevCurrentRef.current !== todo.current) {
      const dir: 1 | -1 = todo.current > prevCurrentRef.current ? 1 : -1;
      prevCurrentRef.current = todo.current;
      setStepBump(prev => ({ seq: prev.seq + 1, dir }));
    }
  }, [todo.current]);

  useEscapeHandler(editing, () => {
    setEditing(false);
    return true;
  });

  const [editTitle, setEditTitle] = useState(todo.title);
  const [editNotes, setEditNotes] = useState(todo.notes ?? '');
  const [editTarget, setEditTarget] = useState(String(todo.target));
  const [editReset, setEditReset] = useState<TodoResetPolicy>(todo.resetPolicy);
  const [editNotify, setEditNotify] = useState(todo.notifyEnabled);
  const [editTrigger, setEditTrigger] = useState<TriggerDraft>(() => triggerToDraft(todo.trigger));

  const startEdit = () => {
    setEditTitle(todo.title);
    setEditNotes(todo.notes ?? '');
    setEditTarget(String(todo.target));
    setEditReset(todo.resetPolicy);
    setEditNotify(todo.notifyEnabled);
    setEditTrigger(triggerToDraft(todo.trigger));
    setEditing(true);
  };

  const commitEdit = () => {
    const parsedTarget = Math.max(1, Math.min(9999, Number.parseInt(editTarget, 10) || 1));
    const trigger = draftToTrigger(editTrigger);
    onUpdate({
      title: editTitle.trim() || todo.title,
      notes: editNotes,
      target: parsedTarget,
      resetPolicy: editReset,
      notifyEnabled: editNotify,
      trigger,
      category: inferCategoryFromTrigger(trigger.kind),
    });
    setEditing(false);
  };

  const urgent = ev.status === 'ready' && ev.isTriggeredWindow && isUrgentWindow(ev.expiresAt, nowMs);
  const toneClass =
    ev.status === 'completed'
      ? 'is-done'
      : ev.status === 'ready' && ev.isTriggeredWindow
        ? urgent
          ? 'is-urgent'
          : 'is-triggered'
        : ev.status === 'ready'
          ? 'is-anytime'
          : 'is-waiting';

  const badgeText = en ? ev.badgeEn : ev.badgeZh;
  const countdownText = en ? ev.countdownEn : ev.countdownZh;
  const detailText = en ? ev.detailEn : ev.detailZh;

  const progressPct =
    todo.target > 1 ? Math.min(100, Math.round((todo.current / Math.max(1, todo.target)) * 100)) : 0;

  return (
    <article
      className={
        `todoCard ${toneClass}` +
        (highlighted ? ' is-highlighted motionFocusPulse' : '') +
        (isDragging ? ' is-dragging' : '') +
        (isOverlay ? ' is-overlay' : '')
      }
      data-todo-id={todo.id}
    >
      <div className="todoCardEdge" aria-hidden="true" />

      <div className="todoCardMain">
        <div className="todoCardTopRow">
          {draggable ? (
            <button
              type="button"
              className="todoDragHandle"
              aria-label={L('拖动排序', 'Drag to reorder')}
              title={L('拖动调整优先级', 'Drag to reorder priority')}
              {...dragHandleProps}
            >
              <GripVertical size={14} />
            </button>
          ) : (
            <span className="todoDragSpacer" aria-hidden="true" />
          )}

          <m.button
            type="button"
            className={'todoCheckBtn' + (todo.completed ? ' is-checked' : '')}
            role="checkbox"
            aria-checked={todo.completed}
            aria-label={todo.completed ? L('取消完成', 'Mark incomplete') : L('标记完成', 'Mark complete')}
            onClick={onToggle}
            initial={false}
            animate={
              reduced || isOverlay
                ? { scale: 1 }
                : todo.completed
                  ? { scale: [0.85, 1.18, 1] }
                  : { scale: 1 }
            }
            whileTap={reduced || isOverlay ? undefined : { scale: 0.88 }}
            transition={
              reduced || isOverlay
                ? { duration: 0 }
                : todo.completed
                  ? { duration: 0.28, times: [0, 0.52, 1], ease: MOTION_EASE.outExpo }
                  : MOTION_SPRINGS.tactile
            }
          >
            <AnimatePresence initial={false}>
              {todo.completed && (
                <svg
                  key="todo-check-mark"
                  className="todoCheckSvg"
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  aria-hidden="true"
                >
                  <m.path
                    d="M2.25 6.3L4.75 8.8L9.75 3.4"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    initial={
                      reduced || isOverlay
                        ? { pathLength: 1, opacity: 1 }
                        : { pathLength: 0, opacity: 0.4 }
                    }
                    animate={{ pathLength: 1, opacity: 1 }}
                    exit={reduced ? { opacity: 0 } : { pathLength: 0, opacity: 0 }}
                    transition={
                      reduced || isOverlay
                        ? { duration: 0 }
                        : { duration: 0.2, ease: MOTION_EASE.outExpo }
                    }
                  />
                </svg>
              )}
            </AnimatePresence>
          </m.button>

          <div className="todoTitleWrap">
            <span className="todoTitle">{todo.title}</span>
            {todo.notes && !editing && <span className="todoNoteLine">{todo.notes}</span>}
          </div>

          <div className="todoRightControls">
            {todo.target > 1 && (
              <div className="todoStepper" aria-label={L('进度计数', 'Progress counter')}>
                <m.button
                  type="button"
                  className="todoStepBtn"
                  disabled={todo.current <= 0}
                  aria-label={L('减少一次', 'Decrement')}
                  whileTap={reduced || isOverlay || todo.current <= 0 ? undefined : { scale: 0.88 }}
                  transition={MOTION_SPRINGS.tactile}
                  onClick={() => onStep(-1)}
                >
                  <Minus size={11} strokeWidth={2.4} />
                </m.button>
                <span className="todoStepCount cmdTabular">
                  <m.span
                    key={stepBump.seq}
                    className="todoStepCountValue"
                    initial={
                      reduced || isOverlay || stepBump.seq === 0
                        ? false
                        : { y: stepBump.dir > 0 ? 4 : -4, scale: 1.16, opacity: 0.65 }
                    }
                    animate={{ y: 0, scale: 1, opacity: 1 }}
                    transition={reduced || isOverlay ? { duration: 0 } : MOTION_SPRINGS.tactile}
                  >
                    {todo.current}
                  </m.span>
                  /{todo.target}
                </span>
                <m.button
                  type="button"
                  className="todoStepBtn is-plus"
                  disabled={todo.current >= todo.target}
                  aria-label={L('增加一次', 'Increment')}
                  whileTap={
                    reduced || isOverlay || todo.current >= todo.target ? undefined : { scale: 0.88 }
                  }
                  transition={MOTION_SPRINGS.tactile}
                  onClick={() => onStep(1)}
                >
                  <Plus size={11} strokeWidth={2.4} />
                </m.button>
              </div>
            )}

            {todo.trigger.kind !== 'always' && !todo.completed && (
              <button
                type="button"
                className={'todoMiniIconBtn' + (todo.notifyEnabled ? ' is-bell-on' : '')}
                aria-pressed={todo.notifyEnabled}
                aria-label={todo.notifyEnabled ? L('关闭触发提醒', 'Disable alert') : L('开启触发提醒', 'Enable alert')}
                title={
                  todo.notifyEnabled
                    ? L('窗口开启时提醒：已开启', 'Window alert: ON')
                    : L('窗口开启时提醒：已关闭', 'Window alert: OFF')
                }
                onClick={onToggleNotify}
              >
                {todo.notifyEnabled ? <Bell size={13} /> : <BellOff size={13} />}
              </button>
            )}
          </div>
        </div>

        <div className="todoCardMetaRow">
          <div className="todoMetaPills">
            {todo.trigger.kind !== 'always' ? (
              <span
                className={`todoTriggerPill ${toneClass}`}
                title={detailText}
              >
                <TriggerIcon trigger={todo.trigger} size={11} />
                <span>{badgeText}</span>
                {countdownText && ev.status !== 'completed' && (
                  <span className="todoPillTime cmdTabular">
                    {ev.status === 'ready'
                      ? L(`剩 ${countdownText}`, `${countdownText}`)
                      : L(`${countdownText}后`, `in ${countdownText}`)}
                  </span>
                )}
              </span>
            ) : (
              <span className="todoTriggerPill is-anytime">
                <img className="todoAssetIcon is-xs" src="/reference/ui/Sortie_b.webp" alt="" />
                <span>{badgeText}</span>
              </span>
            )}

            {todo.resetPolicy !== 'none' && (
              <span
                className="todoMicroMeta"
                title={
                  todo.resetPolicy === 'daily'
                    ? L('UTC 00:00 自动重置', 'Resets daily at 00:00 UTC')
                    : L('每周一 UTC 00:00 自动重置', 'Resets weekly Monday 00:00 UTC')
                }
              >
                <RotateCcw size={10} />
                {todo.resetPolicy === 'daily' ? L('每日', 'Daily') : L('每周', 'Weekly')}
              </span>
            )}

            {todo.source === 'ai' && (
              <span className="todoAiTag" title={L('由 Ordis 创建', 'Created by Ordis')}>
                <img className="todoAssetIcon is-xs" src="/reference/ui/prime.png" alt="" />
                Ordis
              </span>
            )}

            {ev.status !== 'completed' && todo.trigger.kind !== 'always' && detailText && (
              <span className="todoDetailHint" title={detailText}>
                {detailText}
              </span>
            )}
          </div>

          <div className="todoHoverActions">
            <button
              type="button"
              className="todoMiniIconBtn"
              aria-label={L('编辑目标', 'Edit goal')}
              title={L('编辑', 'Edit')}
              onClick={() => (editing ? setEditing(false) : startEdit())}
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              className="todoMiniIconBtn is-danger"
              aria-label={L('删除目标', 'Delete goal')}
              title={L('删除', 'Delete')}
              onClick={onDelete}
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {editing && (
            <m.div
              key="todo-inline-edit"
              className="todoInlineEdit"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: -6, scaleY: 0.96 }}
              animate={{ opacity: 1, y: 0, scaleY: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4, scaleY: 0.97 }}
              transition={
                reduced
                  ? { duration: 0.09, ease: 'easeOut' }
                  : { duration: MOTION_DURATIONS.t2Enter, ease: MOTION_EASE.outExpo }
              }
              style={{ transformOrigin: 'top center' }}
            >
            <div className="todoParamRow">
              <input
                type="text"
                className="todoCompactInput"
                value={editTitle}
                maxLength={120}
                placeholder={L('目标标题', 'Goal title')}
                onChange={e => setEditTitle(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitEdit();
                  }
                }}
              />
            </div>

            <input
              type="text"
              className="todoCompactInput"
              value={editNotes}
              maxLength={400}
              placeholder={L('备注（可选）', 'Notes (optional)')}
              onChange={e => setEditNotes(e.target.value)}
            />

            <TriggerFieldsEditor draft={editTrigger} onChange={setEditTrigger} en={en} />

            <div className="todoBuilderFooterRow">
              <label className="todoCountLabel">
                <span>{L('目标次数', 'Target')}</span>
                <input
                  type="number"
                  min={1}
                  max={9999}
                  className="todoCountInput cmdTabular"
                  value={editTarget}
                  onChange={e => setEditTarget(e.target.value)}
                />
              </label>

              <div className="todoMiniSeg" role="radiogroup" aria-label={L('重置周期', 'Reset policy')}>
                {(
                  [
                    ['none', L('不重置', 'None')],
                    ['daily', L('每日', 'Daily')],
                    ['weekly', L('每周', 'Weekly')],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    role="radio"
                    aria-checked={editReset === val}
                    className={editReset === val ? 'is-active' : undefined}
                    onClick={() => setEditReset(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                className={'todoSubChip' + (editNotify ? ' is-active-gold' : '')}
                aria-pressed={editNotify}
                onClick={() => setEditNotify(v => !v)}
              >
                {editNotify ? <Bell size={11} /> : <BellOff size={11} />}
                <span>{L('提醒', 'Alert')}</span>
              </button>

              <div className="todoEditCommitBtns">
                <button
                  type="button"
                  className="todoGhostBtn"
                  onClick={() => setEditing(false)}
                >
                  {L('取消', 'Cancel')}
                </button>
                <button
                  type="button"
                  className="todoPrimaryMiniBtn"
                  onClick={commitEdit}
                >
                  {L('保存', 'Save')}
                </button>
              </div>
            </div>
            </m.div>
          )}
        </AnimatePresence>
      </div>

      {todo.target > 1 && (
        <div className="todoProgressTrack" aria-hidden="true">
          <div
            className="todoProgressFill"
            style={{ transform: `scaleX(${progressPct / 100})` }}
          />
        </div>
      )}
    </article>
  );
}

function SortableTodoRow(props: Omit<TodoCardProps, 'isDragging' | 'dragHandleProps'>) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.entry.todo.id,
    disabled: !props.draggable,
  });

  const style: CSSProperties = {
    transform: DndCSS.Transform.toString(transform),
    transition,
  };

  return (
    <div ref={setNodeRef} style={style} className="todoSortableWrap">
      <TodoCardView
        {...props}
        isDragging={isDragging}
        dragHandleProps={{ ...attributes, ...listeners }}
      />
    </div>
  );
}

export default function TodoPanel({
  todosState,
  en,
  filter: controlledFilter,
  onFilterChange,
  onNavigate,
  highlightTodoId,
}: TodoPanelProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const motion = useMotion(); const { reduced } = motion;
  const [internalFilter, setInternalFilter] = useState<TodoFilter>('all');
  const activeFilter = controlledFilter ?? internalFilter;
  const setFilter = (next: TodoFilter) => {
    setInternalFilter(next);
    onFilterChange?.(next);
  };

  const [titleInput, setTitleInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [builderOpen, setBuilderOpen] = useState(false);
  const [triggerDraft, setTriggerDraft] = useState<TriggerDraft>(defaultTriggerDraft);
  const [targetCount, setTargetCount] = useState<number>(1);
  const [targetCountDraft, setTargetCountDraft] = useState<string>('1');
  const [resetPolicy, setResetPolicy] = useState<TodoResetPolicy>('none');
  const [notifyEnabled, setNotifyEnabled] = useState<boolean>(true);
  const [completedExpanded, setCompletedExpanded] = useState(false);
  const [routineStripOpen, setRoutineStripOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(TODO_ROUTINE_OPEN_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const toggleRoutineStrip = () => {
    setRoutineStripOpen(prev => {
      const next = !prev;
      try {
        localStorage.setItem(TODO_ROUTINE_OPEN_STORAGE_KEY, String(next));
      } catch {
        // ignore storage error
      }
      return next;
    });
  };
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const { recommendation } = useRoutineAdvisor(en);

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
  const visibleRoutineActions = useMemo(
    () => recommendation.quickActions.slice(0, MAX_PANEL_ROUTINE_PICKS),
    [recommendation.quickActions],
  );
  const hiddenRoutineCount = Math.max(0, recommendation.quickActions.length - visibleRoutineActions.length);
  const routineAllCleared =
    recommendation.tasks.length > 0 &&
    recommendation.unfinishedDailyCount === 0 &&
    recommendation.unfinishedWeeklyCount === 0;

  const titleInputRef = useRef<HTMLInputElement>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Scroll highlighted todo into view briefly when navigated from Copilot card.
  useEffect(() => {
    if (!highlightTodoId) return;
    const safeId =
      typeof globalThis.CSS?.escape === 'function'
        ? globalThis.CSS.escape(highlightTodoId)
        : highlightTodoId.replace(/["\\]/g, '\\$&');
    const node = document.querySelector<HTMLElement>(`.todoPanel [data-todo-id="${safeId}"]`);
    if (node) {
      node.scrollIntoView({ block: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
    }
  }, [highlightTodoId, reduced]);

  const hasCustomBuilderConfig =
    triggerDraft.kind !== 'always' || targetCount > 1 || resetPolicy !== 'none';

  const resetBuilder = () => {
    setTitleInput('');
    setNotesInput('');
    setTriggerDraft(defaultTriggerDraft());
    setTargetCount(1);
    setTargetCountDraft('1');
    setResetPolicy('none');
    setNotifyEnabled(true);
    setBuilderOpen(false);
  };

  const handleCreate = () => {
    const cleanedTitle = titleInput.trim();
    if (!cleanedTitle) return;
    const trigger = draftToTrigger(triggerDraft);
    todosState.addTodo({
      title: cleanedTitle,
      notes: notesInput.trim() || undefined,
      category: inferCategoryFromTrigger(trigger.kind),
      target: Math.max(1, Math.min(9999, targetCount)),
      resetPolicy,
      notifyEnabled: trigger.kind === 'always' ? false : notifyEnabled,
      source: 'user',
      trigger,
    });
    resetBuilder();
    titleInputRef.current?.focus();
  };

  const applyQuickPreset = (presetId: 'eidolon' | 'bounty' | 'arb' | 'fissure' | 'always') => {
    const setPresetTarget = (nextTarget: number) => {
      setTargetCount(nextTarget);
      setTargetCountDraft(String(nextTarget));
    };
    if (presetId === 'eidolon') {
      setTitleInput(prev => prev.trim() || L('今日三傻狩猎', 'Eidolon Hunt'));
      setTriggerDraft({ ...defaultTriggerDraft(), kind: 'cycle', cycleId: 'cetus', targetState: 'night' });
      setPresetTarget(targetCount > 1 ? targetCount : 3);
      setResetPolicy('daily');
      setNotifyEnabled(true);
      setBuilderOpen(true);
    } else if (presetId === 'bounty') {
      setTitleInput(prev => prev.trim() || L('刷取赏金目标奖励', 'Farm Target Bounty Drop'));
      setTriggerDraft({ ...defaultTriggerDraft(), kind: 'bounty_reward', bountyQuery: L('阿耶精华', 'Aya') });
      setPresetTarget(1);
      setResetPolicy('none');
      setNotifyEnabled(true);
      setBuilderOpen(true);
    } else if (presetId === 'arb') {
      setTitleInput(prev => prev.trim() || L('高价值 S/A 仲裁刷生息精华', 'High-Value S/A Arbitration'));
      setTriggerDraft({ ...defaultTriggerDraft(), kind: 'arbitration', arbTiers: ['S', 'A'] });
      setPresetTarget(1);
      setResetPolicy('none');
      setNotifyEnabled(true);
      setBuilderOpen(true);
    } else if (presetId === 'fissure') {
      setTitleInput(prev => prev.trim() || L('虚空裂缝开核', 'Crack Void Relics'));
      setTriggerDraft({ ...defaultTriggerDraft(), kind: 'fissure', fissureTier: 'all', fissureSteelPath: 'steel' });
      setPresetTarget(5);
      setResetPolicy('none');
      setNotifyEnabled(true);
      setBuilderOpen(true);
    } else {
      setTriggerDraft(defaultTriggerDraft());
      setPresetTarget(1);
      setResetPolicy('none');
      setNotifyEnabled(false);
    }
    setTimeout(() => titleInputRef.current?.focus(), 20);
  };

  const { triggeredReady, priorityQueue, completedItems, filteredList } = useMemo(() => {
    const triggered: EvaluatedTodo[] = [];
    const queue: EvaluatedTodo[] = [];
    const done: EvaluatedTodo[] = [];

    for (const entry of todosState.evaluatedTodos) {
      if (entry.eval.status === 'completed') {
        done.push(entry);
      } else if (entry.eval.status === 'ready' && entry.eval.isTriggeredWindow) {
        triggered.push(entry);
      } else {
        queue.push(entry);
      }
    }

    let list: EvaluatedTodo[] = [];
    if (activeFilter === 'ready') {
      list = [
        ...triggered,
        ...queue.filter(e => e.eval.status === 'ready'),
      ];
    } else if (activeFilter === 'waiting') {
      list = queue.filter(e => e.eval.status === 'waiting');
    } else if (activeFilter === 'completed') {
      list = done;
    }

    return {
      triggeredReady: triggered,
      priorityQueue: queue,
      completedItems: done,
      filteredList: list,
    };
  }, [todosState.evaluatedTodos, activeFilter]);

  const activeDragEntry = useMemo(
    () => (activeDragId ? todosState.evaluatedTodos.find(e => e.todo.id === activeDragId) ?? null : null),
    [activeDragId, todosState.evaluatedTodos],
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveDragId(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveDragId(null);
    if (over && active.id !== over.id) {
      todosState.reorderTodoList(String(active.id), String(over.id));
    }
  };

  const renderRow = (entry: EvaluatedTodo, draggable = true) => (
    <SortableTodoRow
      key={entry.todo.id}
      entry={entry}
      en={en}
      nowMs={todosState.nowMs}
      highlighted={highlightTodoId === entry.todo.id}
      draggable={draggable}
      onToggle={() => todosState.toggleTodo(entry.todo.id)}
      onStep={delta => todosState.stepTodo(entry.todo.id, delta)}
      onToggleNotify={() =>
        todosState.updateTodo(entry.todo.id, { notifyEnabled: !entry.todo.notifyEnabled })
      }
      onDelete={() => todosState.removeTodo(entry.todo.id)}
      onUpdate={patch => todosState.updateTodo(entry.todo.id, patch)}
    />
  );

  const { counts } = todosState;

  return (
    <div className={'todoPanel' + (activeDragId ? ' is-drag-active' : '')}>
      {/* 1. Live Status Summary & Filter Bar */}
      <div className="todoFilterBar" role="tablist" aria-label={L('目标筛选', 'Filter goals')}>
        <button
          type="button"
          role="tab"
          aria-selected={activeFilter === 'all'}
          className={'todoFilterChip motionTabBtn' + (activeFilter === 'all' ? ' is-active' : '')}
          onClick={() => setFilter('all')}
        >
          {activeFilter === 'all' && <TabPill layoutId="todo-filter-pill" />}
          <span>{L('全部', 'All')}</span>
          <span className="todoFilterCount cmdTabular">{counts.totalCount}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeFilter === 'ready'}
          className={
            'todoFilterChip motionTabBtn is-ready' +
            (activeFilter === 'ready' ? ' is-active' : '') +
            (counts.triggeredNowCount > 0 ? ' has-triggered' : '')
          }
          onClick={() => setFilter('ready')}
        >
          {activeFilter === 'ready' && <TabPill layoutId="todo-filter-pill" />}
          {counts.readyNowCount > 0 && <i className="cmdPulseDot" aria-hidden="true" />}
          <span>{L('当前可做', 'Ready')}</span>
          <span className="todoFilterCount cmdTabular">{counts.readyNowCount}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeFilter === 'waiting'}
          className={'todoFilterChip motionTabBtn' + (activeFilter === 'waiting' ? ' is-active' : '')}
          onClick={() => setFilter('waiting')}
        >
          {activeFilter === 'waiting' && <TabPill layoutId="todo-filter-pill" />}
          <Clock size={11} />
          <span>{L('等待窗口', 'Waiting')}</span>
          <span className="todoFilterCount cmdTabular">{counts.waitingCount}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeFilter === 'completed'}
          className={'todoFilterChip motionTabBtn' + (activeFilter === 'completed' ? ' is-active' : '')}
          onClick={() => setFilter('completed')}
        >
          {activeFilter === 'completed' && <TabPill layoutId="todo-filter-pill" />}
          <Check size={11} />
          <span>{L('已完成', 'Done')}</span>
          <span className="todoFilterCount cmdTabular">{counts.completedCount}</span>
        </button>
      </div>

      {/* 1.5 Today's Routine & Smart Fissure Quick-Add Strip */}
      <div className="todoRoutineBox">
        <button
          type="button"
          className="todoRoutineToggle"
          aria-expanded={routineStripOpen}
          onClick={toggleRoutineStrip}
        >
          <img className="todoAssetIcon todoRoutineSpark" src="/reference/ui/star2.png" alt="" />
          <span className="todoRoutineTitle">{L('今日推荐', "Today's Picks")}</span>
          <span className="todoRoutineCounts cmdTabular">
            {L(
              `日常 ${recommendation.unfinishedDailyCount} · 周常 ${recommendation.unfinishedWeeklyCount}`,
              `D:${recommendation.unfinishedDailyCount} · W:${recommendation.unfinishedWeeklyCount}`,
            )}
          </span>
          {routineStripOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>

        <AnimatePresence initial={false}>
          {routineStripOpen && (
            <m.div
              key="todo-routine-content"
              className="todoRoutineContent"
              {...popoverMotionProps(motion, 'bottom')}
            >
              {(recommendation.cryotic.insufficient || onNavigate || visibleRoutineActions.length > 0) && (
                <div className="todoRoutineHeaderRow">
                  {recommendation.cryotic.insufficient ? (
                    <span className="todoRoutineCryoticPill cmdTabular">
                      {L(
                        `缺 ${recommendation.cryotic.deficit.toLocaleString()} 永冻`,
                        `Need ${recommendation.cryotic.deficit.toLocaleString()} Cryotic`,
                      )}
                    </span>
                  ) : hiddenRoutineCount > 0 ? (
                    <span className="todoRoutineHeaderHint cmdTabular">
                      {L(
                        `精选前 ${MAX_PANEL_ROUTINE_PICKS} 项 · 另有 ${hiddenRoutineCount} 项`,
                        `Top ${MAX_PANEL_ROUTINE_PICKS} · +${hiddenRoutineCount} more`,
                      )}
                    </span>
                  ) : visibleRoutineActions.length > 0 ? (
                    <span className="todoRoutineHeaderHint">
                      {L('快捷加入待办', 'Quick add to Todo')}
                    </span>
                  ) : null}
                  {onNavigate && (
                    <button
                      type="button"
                      className="todoRoutineOpenBtn"
                      onClick={() => onNavigate('routine')}
                    >
                      {L('全部日常 →', 'Full Routine →')}
                    </button>
                  )}
                </div>
              )}

              {visibleRoutineActions.length > 0 ? (
                <div className="todoRoutineList">
                  {visibleRoutineActions.map(action => {
                    const routineKey = action.todoTemplate.routineKey;
                    const added =
                      (routineKey ? existingRoutineKeys.has(routineKey) : false) ||
                      existingTodoTitles.has(action.todoTemplate.title.trim().toLowerCase());
                    const tag = getRoutinePickTag(action);
                    const title = en ? action.titleEn : action.titleZh;
                    const subtitle = (en ? action.subtitleEn : action.subtitleZh).trim();
                    return (
                      <div
                        key={action.id}
                        className={'todoRoutineRow' + (added ? ' is-added' : '')}
                      >
                        <div className="todoRoutineRowMain">
                          <div className="todoRoutineRowTop">
                            <span className={`todoRoutineTag ${tag.tone}`}>
                              {en ? tag.en : tag.zh}
                            </span>
                            <span className="todoRoutineRowTitle" title={title}>
                              {title}
                            </span>
                          </div>
                          {subtitle && (
                            <span className="todoRoutineRowSub" title={subtitle}>
                              {subtitle}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          className={'todoRoutineAddBtn' + (added ? ' is-added' : '')}
                          disabled={added}
                          title={added ? L('已在待办中', 'Already in Todo') : L('加入待办', 'Add to Todo')}
                          onClick={() => {
                            todosState.addTodo(action.todoTemplate);
                            showSuccessToast(
                              L(`已加入 Todo：${action.titleZh}`, `Added to Todo: ${action.titleEn}`),
                            );
                          }}
                        >
                          {added ? (
                            <>
                              <Check size={11} aria-hidden="true" />
                              <span>{L('已加入', 'Added')}</span>
                            </>
                          ) : (
                            <>
                              <Plus size={11} aria-hidden="true" />
                              <span>{L('加入', 'Add')}</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="todoRoutineEmpty">
                  {routineAllCleared
                    ? L('今日日常与周常已清完', 'Daily & weekly routines cleared')
                    : L('同步库存后生成今日推荐', "Sync inventory to generate today's picks")}
                </div>
              )}
            </m.div>
          )}
        </AnimatePresence>
      </div>

      {/* 2. Quick-Add Bar + Preset Strip + Expandable Tactical Trigger Builder */}
      <div className="todoComposerWrap">
        <div className="todoQuickAddRow">
          <Plus size={15} className="todoQuickPlusIcon" />
          <input
            ref={titleInputRef}
            type="text"
            className="todoQuickInput"
            maxLength={120}
            placeholder={L('添加战术目标（回车添加，如“今日打 10 次三傻”）…', 'Add tactical goal (Enter to add)…')}
            value={titleInput}
            onChange={e => setTitleInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                handleCreate();
              }
            }}
          />

          <button
            type="button"
            className={
              'todoBuilderToggle' +
              (builderOpen || hasCustomBuilderConfig ? ' is-configured' : '')
            }
            aria-expanded={builderOpen}
            title={L('配置世界触发条件、目标次数与自动重置', 'Configure trigger, target count & reset')}
            onClick={() => setBuilderOpen(v => !v)}
          >
            <SlidersHorizontal size={12} />
            <span>{L('触发/计数', 'Trigger')}</span>
          </button>

          <button
            type="button"
            className="todoAddSubmitBtn"
            disabled={!titleInput.trim()}
            aria-label={L('添加目标', 'Add goal')}
            title={L('添加目标 (Enter)', 'Add goal (Enter)')}
            onClick={handleCreate}
          >
            <Plus size={15} strokeWidth={2.4} />
          </button>
        </div>

        <div className="todoPresetStrip" aria-label={L('快捷触发预设', 'Quick trigger presets')}>
          <button type="button" className="todoPresetPill" onClick={() => applyQuickPreset('eidolon')}>
            <img className="todoAssetIcon is-xs" src="/reference/ui/earth.png" alt="" />
            <span>{L('地球夜晚·三傻', 'Cetus Night')}</span>
          </button>
          <button type="button" className="todoPresetPill" onClick={() => applyQuickPreset('bounty')}>
            <img className="todoAssetIcon is-xs" src="/reference/bounties/bounty.png" alt="" />
            <span>{L('赏金奖励', 'Bounty Drop')}</span>
          </button>
          <button type="button" className="todoPresetPill" onClick={() => applyQuickPreset('arb')}>
            <img className="todoAssetIcon is-xs" src="/reference/ui/Elitium.png" alt="" />
            <span>{L('S/A 仲裁', 'S/A Arb')}</span>
          </button>
          <button type="button" className="todoPresetPill" onClick={() => applyQuickPreset('fissure')}>
            <img className="todoAssetIcon is-xs" src="/reference/ui/fissure.webp" alt="" />
            <span>{L('虚空裂隙', 'Fissure')}</span>
          </button>
          <button type="button" className="todoPresetPill" onClick={() => applyQuickPreset('always')}>
            <img className="todoAssetIcon is-xs" src="/reference/ui/Sortie_b.webp" alt="" />
            <span>{L('随时可做', 'Anytime')}</span>
          </button>
        </div>

        <AnimatePresence initial={false}>
          {builderOpen && (
            <m.div
              key="todo-builder-card"
              className="todoBuilderCard"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: -6, scaleY: 0.96 }}
              animate={{ opacity: 1, y: 0, scaleY: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4, scaleY: 0.97 }}
              transition={
                reduced
                  ? { duration: 0.09, ease: 'easeOut' }
                  : { duration: MOTION_DURATIONS.t2Enter, ease: MOTION_EASE.outExpo }
              }
              style={{ transformOrigin: 'top center' }}
            >
            <div className="todoBuilderTop">
              <span className="todoBuilderHeading">{L('战术触发与进度配置', 'Trigger & Progress Configuration')}</span>
              <button
                type="button"
                className="todoMiniIconBtn"
                aria-label={L('收起配置', 'Collapse builder')}
                onClick={() => setBuilderOpen(false)}
              >
                <X size={13} />
              </button>
            </div>

            <TriggerFieldsEditor draft={triggerDraft} onChange={setTriggerDraft} en={en} />

            <div className="todoBuilderFooterRow">
              <div className="todoCountGroup">
                <span className="todoBuilderSubLabel">{L('目标次数', 'Count')}</span>
                <div className="todoInlineChips">
                  {[1, 3, 5, 10].map(n => (
                    <button
                      key={n}
                      type="button"
                      className={'todoSubChip cmdTabular' + (targetCount === n ? ' is-active-gold' : '')}
                      onClick={() => {
                        setTargetCount(n);
                        setTargetCountDraft(String(n));
                      }}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={1}
                  max={9999}
                  aria-label={L('自定义目标次数', 'Custom target count')}
                  className="todoCountInput cmdTabular"
                  value={targetCountDraft}
                  onChange={e => {
                    const raw = e.target.value;
                    setTargetCountDraft(raw);
                    const parsed = Number.parseInt(raw, 10);
                    if (Number.isFinite(parsed) && parsed >= 1) {
                      setTargetCount(Math.min(9999, parsed));
                    }
                  }}
                  onBlur={() => {
                    const parsed = Number.parseInt(targetCountDraft, 10);
                    const clamped = Number.isFinite(parsed) ? Math.max(1, Math.min(9999, parsed)) : 1;
                    setTargetCount(clamped);
                    setTargetCountDraft(String(clamped));
                  }}
                />
              </div>

              <div className="todoMiniSeg" role="radiogroup" aria-label={L('重置周期', 'Reset policy')}>
                {(
                  [
                    ['none', L('不重置', 'None')],
                    ['daily', L('每日 UTC', 'Daily')],
                    ['weekly', L('每周 UTC', 'Weekly')],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    role="radio"
                    aria-checked={resetPolicy === val}
                    className={resetPolicy === val ? 'is-active' : undefined}
                    onClick={() => setResetPolicy(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {triggerDraft.kind !== 'always' && (
                <button
                  type="button"
                  className={'todoSubChip' + (notifyEnabled ? ' is-active-gold' : '')}
                  aria-pressed={notifyEnabled}
                  onClick={() => setNotifyEnabled(v => !v)}
                >
                  {notifyEnabled ? <Bell size={11} /> : <BellOff size={11} />}
                  <span>{L('就绪提醒', 'Notify')}</span>
                </button>
              )}
            </div>

            <input
              type="text"
              className="todoCompactInput"
              maxLength={400}
              placeholder={L('战术备注（可选，如配装 / 遗物型号 / 目标部件）', 'Optional tactical notes…')}
              value={notesInput}
              onChange={e => setNotesInput(e.target.value)}
            />
            </m.div>
          )}
        </AnimatePresence>
      </div>

      {todosState.error && (
        <div className="todoErrorBanner" role="alert">
          {todosState.error}
        </div>
      )}

      {/* 3. Drag-and-Drop Priority List */}
      <div className="todoScrollList">
        {todosState.todos.length === 0 ? (
          <div className="todoEmptyState">
            <div className="todoEmptyIcon">
              <img className="todoAssetIcon is-lg" src="/reference/ui/Sortie_b.webp" alt="" />
            </div>
            <h4>{L('暂无目标清单', 'No goals yet')}</h4>
            <p>
              {L(
                '添加带世界条件触发器的目标（如地球夜晚打三傻、赏金刷新、S/A 仲裁），条件满足时自动置顶并弹窗提醒；也可以直接让 Ordis 帮你规划写入。',
                'Create goals with live world triggers (Cetus Night, Bounty drops, S/A Arbitrations) to get spotlighted and alerted automatically—or ask Ordis to build your plan.',
              )}
            </p>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDragCancel={() => setActiveDragId(null)}
          >
            {activeFilter === 'all' ? (
              <>
                {triggeredReady.length > 0 && (
                  <section className="todoSection">
                    <header className="todoSectionHeader is-mint">
                      <span className="todoSectionTitle">
                        <i className="cmdPulseDot" aria-hidden="true" />
                        {L('窗口已开启 · TRIGGERED NOW', 'TRIGGERED NOW')}
                      </span>
                      <span className="todoSectionCount cmdTabular">{triggeredReady.length}</span>
                    </header>
                    <SortableContext
                      items={triggeredReady.map(e => e.todo.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="todoCardStack">
                        {triggeredReady.map(e => renderRow(e, true))}
                      </div>
                    </SortableContext>
                  </section>
                )}

                {priorityQueue.length > 0 && (
                  <section className="todoSection">
                    <header className="todoSectionHeader">
                      <span className="todoSectionTitle">
                        {L('优先级队列 · 拖动排序', 'PRIORITY QUEUE · DRAG TO ORDER')}
                      </span>
                      <span className="todoSectionCount cmdTabular">{priorityQueue.length}</span>
                    </header>
                    <SortableContext
                      items={priorityQueue.map(e => e.todo.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="todoCardStack">
                        {priorityQueue.map(e => renderRow(e, true))}
                      </div>
                    </SortableContext>
                  </section>
                )}

                {completedItems.length > 0 && (
                  <section className="todoSection todoCompletedSection">
                    <div className="todoCompletedBar">
                      <button
                        type="button"
                        className="todoCompletedToggle"
                        aria-expanded={completedExpanded}
                        onClick={() => setCompletedExpanded(v => !v)}
                      >
                        {completedExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span>{L('已完成', 'Completed')}</span>
                        <span className="todoSectionCount cmdTabular">{completedItems.length}</span>
                      </button>

                      <button
                        type="button"
                        className="todoClearDoneBtn"
                        onClick={() => todosState.clearCompleted()}
                      >
                        {L('清空已完成', 'Clear done')}
                      </button>
                    </div>

                    {completedExpanded && (
                      <div className="todoCardStack">
                        {completedItems.map(e => renderRow(e, false))}
                      </div>
                    )}
                  </section>
                )}
              </>
            ) : filteredList.length === 0 ? (
              <div className="todoFilterEmpty">
                {activeFilter === 'ready'
                  ? L('当前没有处于可做状态的目标', 'No goals are ready right now')
                  : activeFilter === 'waiting'
                    ? L('没有正在等待世界窗口的目标', 'No goals waiting for a world window')
                    : L('还没有已完成的目标', 'No completed goals yet')}
              </div>
            ) : (
              <section className="todoSection">
                {activeFilter === 'completed' && completedItems.length > 0 && (
                  <div className="todoCompletedBar">
                    <span className="todoSectionTitle">{L('已完成目标', 'COMPLETED GOALS')}</span>
                    <button
                      type="button"
                      className="todoClearDoneBtn"
                      onClick={() => todosState.clearCompleted()}
                    >
                      {L('清空已完成', 'Clear done')}
                    </button>
                  </div>
                )}
                <SortableContext
                  items={filteredList.map(e => e.todo.id)}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="todoCardStack">
                    {filteredList.map(e => renderRow(e, activeFilter !== 'completed'))}
                  </div>
                </SortableContext>
              </section>
            )}

            <DragOverlay
              dropAnimation={
                reduced
                  ? null
                  : { duration: 160, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
              }
            >
              {activeDragEntry ? (
                <TodoCardView
                  entry={activeDragEntry}
                  en={en}
                  nowMs={todosState.nowMs}
                  isOverlay
                  draggable
                  onToggle={() => {}}
                  onStep={() => {}}
                  onToggleNotify={() => {}}
                  onDelete={() => {}}
                  onUpdate={() => {}}
                />
              ) : null}
            </DragOverlay>
          </DndContext>
        )}
      </div>
    </div>
  );
}
