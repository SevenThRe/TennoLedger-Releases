import { arbitrationFactionZh, duviriCycle } from './arbitrationModel.ts';
import { isBountyActive, syndicateLabel } from './bountyModel.ts';
import { searchText } from './searchText.ts';
import {
  active,
  activeReward,
  countdown,
  fissureTierLabel,
  missionZh,
  rewardDisplayName,
  stateZh,
  type Cycle,
  type RewardMission,
  type WorldEvent,
  type WorldReward,
  type WorldStatus,
} from './worldModel.ts';

export type TodoEvalWorldNode = {
  name?: string;
  zh?: string;
  planet?: string;
  planetZh?: string;
};

export type TodoEvalCatalogItem = {
  id: string;
  name: string;
  zh?: string;
  category?: string;
};

export type TodoEvalContext = {
  worldNodes?: Readonly<Record<string, TodoEvalWorldNode>>;
  catalogById?: ReadonlyMap<string, TodoEvalCatalogItem>;
  catalogParentsByPartId?: ReadonlyMap<string, readonly { name: string; zh?: string }[]>;
};

const PLANET_ZH_FALLBACK: Readonly<Record<string, string>> = {
  Mercury: '水星',
  Venus: '金星',
  Earth: '地球',
  Mars: '火星',
  Phobos: '火卫一',
  Deimos: '火卫二',
  Ceres: '谷神星',
  Jupiter: '木星',
  Europa: '木卫二',
  Saturn: '土星',
  Uranus: '天王星',
  Neptune: '海王星',
  Pluto: '冥王星',
  Sedna: '赛德娜',
  Eris: '阋神星',
  Void: '虚空',
  Lua: '月球',
  'Kuva Fortress': '赤毒要塞',
  Zariman: '扎里曼',
  Duviri: '双衍王境',
  Veil: '面纱比邻星',
  'Höllvania': '霍瓦尼亚',
  Sanctuary: '圣殿',
  'Dark Refractory, Deimos': '深溯池，火卫二',
  'Earth Proxima': '地球比邻星域',
  'Venus Proxima': '金星比邻星域',
  'Saturn Proxima': '土星比邻星域',
  'Neptune Proxima': '海王星比邻星域',
  'Pluto Proxima': '冥王星比邻星域',
  'Uranus Proxima': '天王星比邻星域',
  'Veil Proxima': '面纱比邻星域',
};

const CJK_NODE_EN_FALLBACK: Readonly<Record<string, string>> = {
  SolNode11: 'Tharsis', SolNode12: 'Elion', SolNode14: 'Ultor', SolNode16: 'Augustus',
  SolNode30: 'Olympus', SolNode36: 'Martialis', SolNode41: 'Arval', SolNode45: 'Ara',
  SolNode46: 'Spear', SolNode58: 'Hellas', SolNode65: 'Gradivus', SolNode68: 'Vallis',
  SolNode94: 'Apollodorus', SolNode99: 'War', SolNode106: 'Alator', SolNode108: 'Tolstoj',
  SolNode113: 'Ares', SolNode119: 'Caloris', SolNode129: 'Orb Vallis', SolNode130: 'Lares',
  SolNode223: 'Boethius', SolNode224: 'Odin', SolNode225: 'Suisei', SolNode226: 'Pantheon',
  SolNode228: 'Plains Of Eidolon', SolNode229: 'Cambion Drift', SolNode230: 'Everview Arc',
  SolNode231: 'Halako Perimeter', SolNode232: 'Tuvul Commons', SolNode233: 'Oro Works',
  SolNode234: 'Dormizone', SolNode235: 'The Greenway', SolNode236: 'The Duviri Experience',
  SolNode237: 'The Lone Story', SolNode238: 'The Circuit', SolNode239: 'Vesper Relay',
  ZarimanHub: 'Chrysalith', SolNode400: 'Teshub', SolNode401: 'Hepit', SolNode402: 'Taranis',
  SolNode403: 'Tiwaz', SolNode404: 'Stribog', SolNode405: 'Ani', SolNode406: 'Ukko',
  SolNode407: 'Oxomoco', SolNode408: 'Belenus', SolNode409: 'Mot', SolNode410: 'Aten',
  SolNode411: 'Marduk', SolNode412: 'Mithra', DeimosHub: 'Necralisk',
  SolNode714: 'Sanctum Anatomica', SolNode715: 'Effervo', SolNode716: 'Nex',
  SolNode717: 'Persto', SolNode718: 'Cambire', SolNode719: 'Munio', SolNode720: 'Testudo',
  SolNode721: 'Armatus', SolNode251: 'Recall: Dactolyst', SolNode740: 'The Ropalolyst',
  SolNode904: 'Syrtis', MercuryHUB: 'Larunda Relay', VenusHUB: 'Vesper Relay',
  EarthHUB: 'Strata Relay', SaturnHUB: 'Kronia Relay', PlutoHUB: 'Orcus Relay',
  TradeHUB1: "Maroo's Bazaar", EventNode763: 'The Index Endurance',
  ClanNode8: 'Kadesh', ClanNode9: 'Wahiba', SolNode723: 'Brutus',
  SolarisUnitedHub1: 'Fortuna', SolNode856: 'Assassinate: H-09 Tank', SolNode253: 'Descend',
  SolNode853: 'Exterminate: Scaldra', SolNode854: 'Exterminate: Techrot',
  SolNode857: 'Faceoff: Single Squad', SolNode855: 'Faceoff: Squad Vs Squad',
  SolNode851: 'Hell-Scrub: Scaldra', SolNode852: 'Hell-Scrub: Techrot',
  SolNode850: 'Legacyte Harvest', SolNode250: 'Recall: Hunhullus', SolNode252: 'Recall: Vanguard',
  SolNode256: "Roathe's Oblivion", SolNode451: "Saya's Visions", SolNode858: 'Solstice Square',
  SolNode257: 'The Guilty', SolNode801: 'Sanctuary Onslaught', SolNode802: 'Elite Sanctuary Onslaught',
  NokkoColony: 'Deepmines', CetusHub4: 'Cetus', IronwakeHUB3: 'Iron Wake',
  EntratiLabHub: 'Sanctum Anatomica', SolNode701: 'Jordas Golem Assassinate',
  SolNode705: 'Mutalist Alad V Assassinate', '1999Hub': 'Höllvania Central Mall',
};

const HAS_CJK_RE = /[\u4e00-\u9fff]/;

function humanizeItemLeaf(id: string): string {
  const leaf = id.split('/').at(-1) ?? id;
  return leaf
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .trim();
}

function resolveNodeLabels(
  nodeId: string,
  rawNode: string,
  rawPlanet: string,
  context?: TodoEvalContext,
): { nodeZh: string; nodeEn: string; planetZh: string; planetEn: string } {
  const meta = context?.worldNodes && Object.hasOwn(context.worldNodes, nodeId)
    ? context.worldNodes[nodeId]
    : undefined;
  const fallbackNodeEn = Object.hasOwn(CJK_NODE_EN_FALLBACK, nodeId)
    ? CJK_NODE_EN_FALLBACK[nodeId]
    : undefined;
  const nodeZh = meta?.zh || rawNode || meta?.name || nodeId;
  const nodeEn =
    meta?.name ||
    fallbackNodeEn ||
    (rawNode && !HAS_CJK_RE.test(rawNode) ? rawNode : nodeId);
  const planetEn = meta?.planet || rawPlanet || '';
  const planetZh =
    meta?.planetZh ||
    (planetEn && Object.hasOwn(PLANET_ZH_FALLBACK, planetEn) ? PLANET_ZH_FALLBACK[planetEn] : rawPlanet) ||
    '';
  return { nodeZh, nodeEn, planetZh, planetEn };
}

function resolveRewardLabels(
  reward: Pick<WorldReward, 'id' | 'name' | 'category'>,
  context?: TodoEvalContext,
): { zh: string; en: string } {
  const catalogItem = context?.catalogById?.get(reward.id);
  const parents = context?.catalogParentsByPartId?.get(reward.id) ?? [];
  const zh = rewardDisplayName(reward, catalogItem, parents, false);
  let en = rewardDisplayName(reward, catalogItem, parents, true);
  if (HAS_CJK_RE.test(en) && reward.id.startsWith('/')) {
    en = humanizeItemLeaf(reward.id);
  }
  return { zh, en };
}

export type TodoCategory =
  | 'eidolon'
  | 'bounty'
  | 'arbitration'
  | 'farming'
  | 'mastery'
  | 'relic'
  | 'daily'
  | 'custom';

export type TodoResetPolicy = 'none' | 'daily' | 'weekly';

export type TodoCycleId = 'cetus' | 'earth' | 'vallis' | 'cambion' | 'zariman' | 'duviri';

export type TodoRewardCategory = 'catalyst' | 'reactor' | 'exilus' | 'weapon' | 'any';

export type TodoTrigger =
  | { kind: 'always' }
  | { kind: 'cycle'; cycleId: TodoCycleId; targetState: string }
  | { kind: 'bounty_reward'; query: string; itemId?: string; syndicateTag?: string }
  | { kind: 'arbitration'; tiers?: string[]; nodeQuery?: string }
  | { kind: 'fissure'; tier?: string; steelPath?: boolean; missionType?: string }
  | { kind: 'reward_mission'; rewardCategory?: TodoRewardCategory; query?: string };

export type TodoItem = {
  id: string;
  title: string;
  notes?: string;
  category: TodoCategory;
  priority: number;
  current: number;
  target: number;
  completed: boolean;
  resetPolicy: TodoResetPolicy;
  lastResetKey?: string;
  notifyEnabled: boolean;
  linkedItemId?: string;
  routineKey?: string;
  source: 'user' | 'ai';
  trigger: TodoTrigger;
  createdAt: string;
  updatedAt: string;
};

export type TodoEvaluation = {
  status: 'ready' | 'waiting' | 'completed';
  isTriggeredWindow: boolean;
  windowKey: string | null;
  badgeZh: string;
  badgeEn: string;
  detailZh: string;
  detailEn: string;
  expiresAt: string | null;
  countdownZh: string | null;
  countdownEn: string | null;
};

export type EvaluatedTodo = {
  todo: TodoItem;
  eval: TodoEvaluation;
};

export type TriggeredTodoNotice = {
  noticeId: string;
  windowKey: string;
  todoId: string;
  title: string;
  body: string;
};

export type CreateTodoInput = {
  id?: string;
  title: string;
  notes?: string;
  category?: TodoCategory;
  priority?: number;
  current?: number;
  target?: number;
  completed?: boolean;
  resetPolicy?: TodoResetPolicy;
  lastResetKey?: string;
  notifyEnabled?: boolean;
  linkedItemId?: string;
  routineKey?: string;
  source?: 'user' | 'ai';
  trigger?: TodoTrigger;
  createdAt?: string;
  updatedAt?: string;
};

export type TodoQuickPreset = {
  id: string;
  labelZh: string;
  labelEn: string;
  descriptionZh: string;
  descriptionEn: string;
  template: {
    titleZh: string;
    titleEn: string;
    notesZh?: string;
    notesEn?: string;
    category: TodoCategory;
    target: number;
    resetPolicy: TodoResetPolicy;
    notifyEnabled: boolean;
    trigger: TodoTrigger;
  };
};

export const TODO_CATEGORIES: readonly TodoCategory[] = [
  'eidolon',
  'bounty',
  'arbitration',
  'farming',
  'mastery',
  'relic',
  'daily',
  'custom',
] as const;

export const TODO_RESET_POLICIES: readonly TodoResetPolicy[] = [
  'none',
  'daily',
  'weekly',
] as const;

export const TODO_CYCLE_IDS: readonly TodoCycleId[] = [
  'cetus',
  'earth',
  'vallis',
  'cambion',
  'zariman',
  'duviri',
] as const;

export const TODO_CYCLE_LABELS: Readonly<Record<TodoCycleId, { zh: string; en: string }>> = {
  cetus: { zh: '夜灵平野', en: 'Plains of Eidolon' },
  earth: { zh: '地球', en: 'Earth' },
  vallis: { zh: '奥布山谷', en: 'Orb Vallis' },
  cambion: { zh: '魔胎之境', en: 'Cambion Drift' },
  zariman: { zh: '扎里曼', en: 'Zariman' },
  duviri: { zh: '双衍王境', en: 'Duviri' },
};

export const TODO_CYCLE_STATES: Readonly<Record<TodoCycleId, readonly string[]>> = {
  cetus: ['night', 'day'],
  earth: ['night', 'day'],
  vallis: ['warm', 'cold'],
  cambion: ['fass', 'vome'],
  zariman: ['corpus', 'grineer'],
  duviri: ['joy', 'fear', 'anger', 'envy', 'sorrow'],
};

const VALID_CATEGORIES = new Set<string>(TODO_CATEGORIES);
const VALID_RESET_POLICIES = new Set<string>(TODO_RESET_POLICIES);
const VALID_CYCLE_IDS = new Set<string>(TODO_CYCLE_IDS);
const VALID_REWARD_CATEGORIES = new Set<string>(['catalyst', 'reactor', 'exilus', 'weapon', 'any']);

const MAX_TODO_COUNT = 200;
const MAX_TITLE_LEN = 120;
const MAX_NOTES_LEN = 400;
const MAX_TARGET = 9999;

const STATE_LABEL_EN: Readonly<Record<string, string>> = {
  day: 'Day',
  night: 'Night',
  warm: 'Warm',
  cold: 'Cold',
  fass: 'Fass',
  vome: 'Vome',
  corpus: 'Corpus',
  grineer: 'Grineer',
  fear: 'Fear',
  joy: 'Joy',
  anger: 'Anger',
  envy: 'Envy',
  sorrow: 'Sorrow',
};

const STATE_LABEL_ZH: Readonly<Record<string, string>> = {
  ...stateZh,
  day: '白天',
  night: '夜晚',
  warm: '温暖',
  cold: '寒冷',
};

const REWARD_CATEGORY_LABEL: Readonly<Record<TodoRewardCategory, { zh: string; en: string }>> = {
  catalyst: { zh: '奥罗金催化剂', en: 'Orokin Catalyst' },
  reactor: { zh: '奥罗金反应堆', en: 'Orokin Reactor' },
  exilus: { zh: '特殊功能槽', en: 'Exilus Adapter' },
  weapon: { zh: '武器部件', en: 'Weapon Part' },
  any: { zh: '高价值奖励任务', en: 'Reward Mission' },
};

export const TODO_QUICK_PRESETS: readonly TodoQuickPreset[] = [
  {
    id: 'eidolon-night',
    labelZh: '今日三傻（地球夜晚）',
    labelEn: 'Eidolon Hunt (Cetus Night)',
    descriptionZh: '夜灵平野进入夜晚时自动置顶并提醒',
    descriptionEn: 'Highlights and notifies whenever Plains of Eidolon enters Night',
    template: {
      titleZh: '今日三傻狩猎',
      titleEn: 'Eidolon Hunt',
      notesZh: '夜灵平野夜晚刷取赋能与碎片',
      notesEn: 'Hunt Tridolon during Cetus Night',
      category: 'eidolon',
      target: 3,
      resetPolicy: 'daily',
      notifyEnabled: true,
      trigger: { kind: 'cycle', cycleId: 'cetus', targetState: 'night' },
    },
  },
  {
    id: 'bounty-reward',
    labelZh: '赏金目标奖励',
    labelEn: 'Bounty Reward Watch',
    descriptionZh: '当指定赏金奖励（如阿耶檀识/阿耶精华/MOD）刷新时立即提醒',
    descriptionEn: 'Notifies when a target bounty reward rotates into active bounties',
    template: {
      titleZh: '刷取赏金目标奖励',
      titleEn: 'Farm Target Bounty Reward',
      notesZh: '可在编辑中修改关键词或限定平原势力',
      notesEn: 'Edit query or syndicate filter to match your target drop',
      category: 'bounty',
      target: 1,
      resetPolicy: 'none',
      notifyEnabled: true,
      trigger: { kind: 'bounty_reward', query: '阿耶精华' },
    },
  },
  {
    id: 'arbitration-sa',
    labelZh: '高价值仲裁（S/A）',
    labelEn: 'High-Value Arbitration (S/A)',
    descriptionZh: '出现 S 级或 A 级仲裁时置顶并弹窗提醒',
    descriptionEn: 'Highlights and notifies when an S- or A-tier Arbitration is live',
    template: {
      titleZh: '高价值仲裁刷生息精华',
      titleEn: 'High-Value Arbitration Run',
      notesZh: '仅匹配 S / A 级高效率节点',
      notesEn: 'Matches S and A tier Arbitration nodes',
      category: 'arbitration',
      target: 1,
      resetPolicy: 'none',
      notifyEnabled: true,
      trigger: { kind: 'arbitration', tiers: ['S', 'A'] },
    },
  },
  {
    id: 'custom-daily',
    labelZh: '自定义每日任务',
    labelEn: 'Custom Daily Task',
    descriptionZh: 'UTC 零点自动重置的日常待办（突击、执刑官、声望等）',
    descriptionEn: 'Everyday checklist item that resets automatically at 00:00 UTC',
    template: {
      titleZh: '每日突击与声望',
      titleEn: 'Daily Sortie & Standing',
      category: 'daily',
      target: 1,
      resetPolicy: 'daily',
      notifyEnabled: false,
      trigger: { kind: 'always' },
    },
  },
] as const;

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function sanitizeOptionalText(value: unknown, maxLen: number): string | undefined {
  const cleaned = sanitizeText(value, maxLen);
  return cleaned.length > 0 ? cleaned : undefined;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function generateTodoId(nowMs: number, seed: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `todo-${crypto.randomUUID()}`;
  }
  const timePart = Math.max(0, Math.floor(nowMs)).toString(36);
  const randPart = Math.random().toString(36).slice(2, 8);
  return `todo-${timePart}-${seed.toString(36)}-${randPart}`;
}

export function todoResetKeyForPolicy(policy: TodoResetPolicy, nowMs: number): string | undefined {
  if (policy === 'none') return undefined;
  const safeMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const d = new Date(safeMs);
  if (policy === 'daily') {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  // ISO 8601 week in UTC (Monday 00:00 UTC boundary)
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

export function sanitizeTodoTrigger(raw: unknown): TodoTrigger {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { kind: 'always' };
  }
  const obj = raw as Record<string, unknown>;
  switch (obj.kind) {
    case 'always':
      return { kind: 'always' };

    case 'cycle': {
      const rawCycleId = typeof obj.cycleId === 'string' ? obj.cycleId.trim().toLowerCase() : '';
      const cycleId: TodoCycleId = VALID_CYCLE_IDS.has(rawCycleId)
        ? (rawCycleId as TodoCycleId)
        : 'cetus';
      const defaultState = TODO_CYCLE_STATES[cycleId][0];
      const targetState =
        typeof obj.targetState === 'string' && obj.targetState.trim()
          ? obj.targetState.trim().toLowerCase().slice(0, 32)
          : defaultState;
      return { kind: 'cycle', cycleId, targetState };
    }

    case 'bounty_reward': {
      const query = sanitizeText(obj.query, 100);
      const itemId = sanitizeOptionalText(obj.itemId, 180);
      const rawSyndicateTag = sanitizeOptionalText(obj.syndicateTag, 64);
      const syndicateTag =
        !rawSyndicateTag || rawSyndicateTag.toLowerCase() === 'all'
          ? undefined
          : rawSyndicateTag.toLowerCase() === 'ostronsyndicate'
            ? 'CetusSyndicate'
            : rawSyndicateTag;
      if (!query && !itemId && !syndicateTag) {
        return { kind: 'always' };
      }
      return {
        kind: 'bounty_reward',
        query,
        ...(itemId ? { itemId } : {}),
        ...(syndicateTag ? { syndicateTag } : {}),
      };
    }

    case 'arbitration': {
      const tiers = Array.isArray(obj.tiers)
        ? [
            ...new Set(
              obj.tiers
                .filter((t): t is string => typeof t === 'string')
                .map(t => t.trim().toUpperCase())
                .filter(Boolean)
                .slice(0, 8),
            ),
          ]
        : undefined;
      const nodeQuery = sanitizeOptionalText(obj.nodeQuery, 100);
      return {
        kind: 'arbitration',
        ...(tiers && tiers.length > 0 ? { tiers } : {}),
        ...(nodeQuery ? { nodeQuery } : {}),
      };
    }

    case 'fissure': {
      const tierRaw = sanitizeOptionalText(obj.tier, 24);
      const tier = tierRaw && tierRaw.toLowerCase() !== 'all' ? tierRaw : undefined;
      const steelPath = typeof obj.steelPath === 'boolean' ? obj.steelPath : undefined;
      const missionRaw = sanitizeOptionalText(obj.missionType, 48);
      const missionType = missionRaw && missionRaw.toLowerCase() !== 'all' ? missionRaw : undefined;
      return {
        kind: 'fissure',
        ...(tier ? { tier } : {}),
        ...(steelPath !== undefined ? { steelPath } : {}),
        ...(missionType ? { missionType } : {}),
      };
    }

    case 'reward_mission': {
      const catRaw =
        typeof obj.rewardCategory === 'string' ? obj.rewardCategory.trim().toLowerCase() : '';
      const rewardCategory: TodoRewardCategory | undefined = VALID_REWARD_CATEGORIES.has(catRaw)
        ? (catRaw as TodoRewardCategory)
        : undefined;
      const query = sanitizeOptionalText(obj.query, 100);
      return {
        kind: 'reward_mission',
        ...(rewardCategory ? { rewardCategory } : {}),
        ...(query ? { query } : {}),
      };
    }

    default:
      return { kind: 'always' };
  }
}

export function normalizeTodoPriorities(todos: readonly TodoItem[]): TodoItem[] {
  return todos.map((item, idx) =>
    item.priority === idx ? item : { ...item, priority: idx },
  );
}

export function createTodoItem(
  input: CreateTodoInput,
  existingCount = 0,
  nowIso = new Date().toISOString(),
): TodoItem {
  const parsedNow = Date.parse(nowIso);
  const safeNowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now();
  const safeNowIso = Number.isFinite(parsedNow) ? new Date(parsedNow).toISOString() : new Date(safeNowMs).toISOString();

  const title = sanitizeText(input.title, MAX_TITLE_LEN) || 'Untitled Task';
  const notes = sanitizeOptionalText(input.notes, MAX_NOTES_LEN);
  const category: TodoCategory =
    typeof input.category === 'string' && VALID_CATEGORIES.has(input.category)
      ? (input.category as TodoCategory)
      : 'custom';
  const target = clampInt(input.target, 1, 1, MAX_TARGET);
  const rawCurrent = clampInt(input.current, input.completed ? target : 0, 0, target);
  const completed = typeof input.completed === 'boolean' ? input.completed : rawCurrent >= target;
  const current = completed && rawCurrent < target ? target : rawCurrent;
  const resetPolicy: TodoResetPolicy =
    typeof input.resetPolicy === 'string' && VALID_RESET_POLICIES.has(input.resetPolicy)
      ? (input.resetPolicy as TodoResetPolicy)
      : 'none';
  const parsedCreatedAt =
    typeof input.createdAt === 'string' ? Date.parse(input.createdAt) : NaN;
  const parsedUpdatedAt =
    typeof input.updatedAt === 'string' ? Date.parse(input.updatedAt) : NaN;
  const createdAt = Number.isFinite(parsedCreatedAt)
    ? new Date(parsedCreatedAt).toISOString()
    : safeNowIso;
  const updatedAt = Number.isFinite(parsedUpdatedAt)
    ? new Date(parsedUpdatedAt).toISOString()
    : safeNowIso;
  const fallbackResetMs = Number.isFinite(parsedUpdatedAt)
    ? parsedUpdatedAt
    : Number.isFinite(parsedCreatedAt)
      ? parsedCreatedAt
      : safeNowMs;
  const lastResetKey =
    resetPolicy === 'none'
      ? undefined
      : sanitizeOptionalText(input.lastResetKey, 24) ??
        todoResetKeyForPolicy(resetPolicy, fallbackResetMs);
  const trigger = sanitizeTodoTrigger(input.trigger);
  const notifyEnabled =
    typeof input.notifyEnabled === 'boolean' ? input.notifyEnabled : trigger.kind !== 'always';
  const linkedItemId = sanitizeOptionalText(input.linkedItemId, 200);
  const routineKey = sanitizeOptionalText(input.routineKey, 96);
  const source: 'user' | 'ai' = input.source === 'ai' ? 'ai' : 'user';
  const priority = clampInt(input.priority, Math.max(0, existingCount), 0, MAX_TODO_COUNT);
  const id = sanitizeOptionalText(input.id, 96) ?? generateTodoId(safeNowMs, existingCount);

  return {
    id,
    title,
    ...(notes ? { notes } : {}),
    category,
    priority,
    current,
    target,
    completed,
    resetPolicy,
    ...(lastResetKey ? { lastResetKey } : {}),
    notifyEnabled,
    ...(linkedItemId ? { linkedItemId } : {}),
    ...(routineKey ? { routineKey } : {}),
    source,
    trigger,
    createdAt,
    updatedAt,
  };
}

export function parseTodoList(raw: unknown): TodoItem[] {
  let value: unknown = raw;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      value = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];

  const seenIds = new Set<string>();
  const parsed: TodoItem[] = [];
  for (let i = 0; i < value.length && parsed.length < MAX_TODO_COUNT; i++) {
    const entry = value[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const title = sanitizeText(rec.title, MAX_TITLE_LEN);
    if (!title) continue;

    const item = createTodoItem(
      {
        id: typeof rec.id === 'string' ? rec.id : undefined,
        title,
        notes: typeof rec.notes === 'string' ? rec.notes : undefined,
        category: rec.category as TodoCategory | undefined,
        priority: typeof rec.priority === 'number' ? rec.priority : parsed.length,
        current: typeof rec.current === 'number' ? rec.current : undefined,
        target: typeof rec.target === 'number' ? rec.target : undefined,
        completed: typeof rec.completed === 'boolean' ? rec.completed : undefined,
        resetPolicy: rec.resetPolicy as TodoResetPolicy | undefined,
        lastResetKey: typeof rec.lastResetKey === 'string' ? rec.lastResetKey : undefined,
        notifyEnabled: typeof rec.notifyEnabled === 'boolean' ? rec.notifyEnabled : undefined,
        linkedItemId: typeof rec.linkedItemId === 'string' ? rec.linkedItemId : undefined,
        routineKey: typeof rec.routineKey === 'string' ? rec.routineKey : undefined,
        source: rec.source === 'ai' ? 'ai' : 'user',
        trigger: rec.trigger as TodoTrigger | undefined,
        createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : undefined,
        updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : undefined,
      },
      parsed.length,
    );

    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    parsed.push(item);
  }

  parsed.sort((a, b) => a.priority - b.priority);
  return normalizeTodoPriorities(parsed);
}

export function serializeTodoList(todos: readonly TodoItem[]): string {
  const normalized = normalizeTodoPriorities(todos.slice(0, MAX_TODO_COUNT));
  return JSON.stringify(normalized);
}

export function reorderTodos(
  todos: readonly TodoItem[],
  activeId: string,
  overId: string,
): TodoItem[] {
  if (activeId === overId) return normalizeTodoPriorities(todos);
  const fromIndex = todos.findIndex(t => t.id === activeId);
  const toIndex = todos.findIndex(t => t.id === overId);
  if (fromIndex === -1 || toIndex === -1) return normalizeTodoPriorities(todos);

  const next = [...todos];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return normalizeTodoPriorities(next);
}

export function moveTodoToIndex(
  todos: readonly TodoItem[],
  todoId: string,
  targetIndex: number,
): TodoItem[] {
  const fromIndex = todos.findIndex(t => t.id === todoId);
  if (fromIndex === -1) return normalizeTodoPriorities(todos);
  const clampedTarget = Math.max(0, Math.min(todos.length - 1, Math.floor(targetIndex)));
  if (fromIndex === clampedTarget) return normalizeTodoPriorities(todos);

  const next = [...todos];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(clampedTarget, 0, moved);
  return normalizeTodoPriorities(next);
}

export function stepTodoProgress(
  todo: TodoItem,
  delta: number,
  nowIso = new Date().toISOString(),
): TodoItem {
  const safeDelta = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  const target = Math.max(1, todo.target);
  const nextCurrent = Math.max(0, Math.min(target, todo.current + safeDelta));
  const nextCompleted = nextCurrent >= target;
  if (nextCurrent === todo.current && nextCompleted === todo.completed) {
    return todo;
  }
  return {
    ...todo,
    current: nextCurrent,
    completed: nextCompleted,
    updatedAt: nowIso,
  };
}

export function toggleTodoComplete(
  todo: TodoItem,
  completed: boolean,
  nowIso = new Date().toISOString(),
): TodoItem {
  const target = Math.max(1, todo.target);
  const nextCurrent = completed ? target : Math.min(todo.current, Math.max(0, target - 1));
  if (todo.completed === completed && todo.current === nextCurrent) {
    return todo;
  }
  return {
    ...todo,
    completed,
    current: nextCurrent,
    updatedAt: nowIso,
  };
}

function isResetKeyCompatible(policy: TodoResetPolicy, key: string | undefined): boolean {
  if (!key) return false;
  if (policy === 'daily') return /^\d{4}-\d{2}-\d{2}$/.test(key);
  if (policy === 'weekly') return /^\d{4}-W\d{2}$/.test(key);
  return false;
}

export function applyTodoScheduledResets(
  todos: readonly TodoItem[],
  nowMs = Date.now(),
): { todos: TodoItem[]; changed: boolean } {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const nowIso = new Date(safeNowMs).toISOString();
  let changed = false;

  const next = todos.map(todo => {
    if (todo.resetPolicy === 'none') return todo;
    const currentKey = todoResetKeyForPolicy(todo.resetPolicy, safeNowMs);
    if (!currentKey) return todo;

    const compatibleLastKey = isResetKeyCompatible(todo.resetPolicy, todo.lastResetKey)
      ? todo.lastResetKey
      : undefined;
    const priorKey =
      compatibleLastKey ??
      todoResetKeyForPolicy(
        todo.resetPolicy,
        Number.isFinite(Date.parse(todo.updatedAt))
          ? Date.parse(todo.updatedAt)
          : Date.parse(todo.createdAt),
      );

    if (priorKey && priorKey !== currentKey) {
      changed = true;
      return {
        ...todo,
        current: 0,
        completed: false,
        lastResetKey: currentKey,
        updatedAt: nowIso,
      };
    }

    if (todo.lastResetKey !== currentKey) {
      changed = true;
      return {
        ...todo,
        lastResetKey: currentKey,
      };
    }

    return todo;
  });

  return { todos: changed ? next : [...todos], changed };
}

function formatStateZh(state: string): string {
  const lower = state.toLowerCase();
  return STATE_LABEL_ZH[lower] ?? state;
}

function formatStateEn(state: string): string {
  const lower = state.toLowerCase();
  return STATE_LABEL_EN[lower] ?? (state ? state[0].toUpperCase() + state.slice(1) : state);
}

function buildCountdownPair(
  expiry: string | null | undefined,
  nowMs: number,
): { expiresAt: string | null; countdownZh: string | null; countdownEn: string | null } {
  const expiryMs = expiry ? Date.parse(expiry) : NaN;
  if (!expiry || !Number.isFinite(expiryMs) || expiryMs <= nowMs) {
    return { expiresAt: null, countdownZh: null, countdownEn: null };
  }
  return {
    expiresAt: expiry,
    countdownZh: countdown(expiry, nowMs, false),
    countdownEn: countdown(expiry, nowMs, true),
  };
}

function findMatchingCycle(
  world: WorldStatus | null | undefined,
  cycleId: TodoCycleId,
  nowMs: number,
): { state: string; nextState: string; expiry: string } | null {
  if (cycleId === 'duviri') {
    const fromWorld = world?.cycles.find(c => {
      const id = c.id.toLowerCase();
      const name = c.name.toLowerCase();
      return id === 'duviri' || name.includes('duviri') || name.includes('双衍');
    });
    if (fromWorld && Number.isFinite(Date.parse(fromWorld.expiry)) && Date.parse(fromWorld.expiry) > nowMs) {
      return {
        state: fromWorld.state,
        nextState: fromWorld.nextState,
        expiry: fromWorld.expiry,
      };
    }
    return duviriCycle(nowMs);
  }

  const cycles: readonly Cycle[] = world?.cycles ?? [];
  const match = cycles.find(c => {
    const id = c.id.trim().toLowerCase();
    const name = c.name.trim().toLowerCase();
    if (id === cycleId) return true;
    switch (cycleId) {
      case 'cetus':
        return id.includes('cetus') || name.includes('cetus') || name.includes('eidolon') || name.includes('夜灵');
      case 'earth':
        return (id === 'earth' || name === 'earth' || name === '地球') && !id.includes('cetus');
      case 'vallis':
        return id.includes('vallis') || name.includes('vallis') || name.includes('奥布');
      case 'cambion':
        return id.includes('cambion') || name.includes('cambion') || name.includes('魔胎');
      case 'zariman':
        return id.includes('zariman') || name.includes('zariman') || name.includes('扎里曼');
      default:
        return false;
    }
  });

  if (!match) return null;
  const expiryMs = Date.parse(match.expiry);
  if (!Number.isFinite(expiryMs) || expiryMs <= nowMs) return null;
  return {
    state: match.state,
    nextState: match.nextState,
    expiry: match.expiry,
  };
}

function evaluateCycleTrigger(
  trigger: Extract<TodoTrigger, { kind: 'cycle' }>,
  world: WorldStatus | null | undefined,
  nowMs: number,
): TodoEvaluation {
  const cycleInfo = TODO_CYCLE_LABELS[trigger.cycleId];
  const targetLower = trigger.targetState.trim().toLowerCase();
  const targetZh = formatStateZh(targetLower);
  const targetEn = formatStateEn(targetLower);
  const live = findMatchingCycle(world, trigger.cycleId, nowMs);

  if (!live) {
    return {
      status: 'waiting',
      isTriggeredWindow: false,
      windowKey: null,
      badgeZh: `等待${targetZh}`,
      badgeEn: `Waiting for ${targetEn}`,
      detailZh: `正在等待 ${cycleInfo.zh} 周期数据`,
      detailEn: `Waiting for ${cycleInfo.en} cycle state`,
      expiresAt: null,
      countdownZh: null,
      countdownEn: null,
    };
  }

  const currentLower = live.state.trim().toLowerCase();
  const currentZh = formatStateZh(currentLower);
  const currentEn = formatStateEn(currentLower);
  const timing = buildCountdownPair(live.expiry, nowMs);

  if (currentLower === targetLower) {
    return {
      status: 'ready',
      isTriggeredWindow: true,
      windowKey: `cycle:${trigger.cycleId}:${targetLower}:${live.expiry}`,
      badgeZh: `${cycleInfo.zh}·${targetZh}`,
      badgeEn: `${cycleInfo.en} · ${targetEn}`,
      detailZh: timing.countdownZh
        ? `${cycleInfo.zh}当前为${targetZh}，剩余 ${timing.countdownZh}`
        : `${cycleInfo.zh}当前为${targetZh}`,
      detailEn: timing.countdownEn
        ? `${cycleInfo.en} is ${targetEn} (${timing.countdownEn} left)`
        : `${cycleInfo.en} is ${targetEn}`,
      ...timing,
    };
  }

  return {
    status: 'waiting',
    isTriggeredWindow: false,
    windowKey: null,
    badgeZh: `等待${targetZh}`,
    badgeEn: `Waiting for ${targetEn}`,
    detailZh: timing.countdownZh
      ? `${cycleInfo.zh}当前${currentZh}，约 ${timing.countdownZh} 后切换`
      : `${cycleInfo.zh}当前为${currentZh}`,
    detailEn: timing.countdownEn
      ? `${cycleInfo.en} is ${currentEn} (${timing.countdownEn} until change)`
      : `${cycleInfo.en} is ${currentEn}`,
    ...timing,
  };
}

function evaluateBountyRewardTrigger(
  trigger: Extract<TodoTrigger, { kind: 'bounty_reward' }>,
  world: WorldStatus | null | undefined,
  nowMs: number,
): TodoEvaluation {
  const bounties = world?.bounties ?? [];
  const wantedSyndicate = trigger.syndicateTag?.trim().toLowerCase();
  const wantedItemId = trigger.itemId?.trim().toLowerCase();
  const query = trigger.query.trim();

  type Match = {
    syndicateTag: string;
    hubZh: string;
    hubEn: string;
    jobId: string;
    tierLabelZh: string;
    tierLabelEn: string;
    expiry: string;
    rewardZh: string;
    rewardEn: string;
  };

  const matches: Match[] = [];
  for (const syn of bounties) {
    if (
      wantedSyndicate &&
      wantedSyndicate !== 'all' &&
      syn.tag.toLowerCase() !== wantedSyndicate &&
      !(wantedSyndicate === 'taufornaxsyndicate' && syn.tag.toLowerCase().startsWith('taufornax')) &&
      !searchText(trigger.syndicateTag!, syn.tag, syn.nameZh, syn.nameEn, syn.hubZh, syn.hubEn)
    ) {
      continue;
    }
    for (const job of syn.jobs) {
      const jobActive = job.activation
        ? isBountyActive(job.activation, job.expiry, nowMs)
        : Number.isFinite(Date.parse(job.expiry)) && Date.parse(job.expiry) > nowMs;
      if (!jobActive) continue;

      const hitReward = job.rewards.find(reward => {
        if (wantedItemId && reward.itemId.toLowerCase() === wantedItemId) return true;
        if (query && searchText(query, reward.zh, reward.en, reward.itemId)) return true;
        return !wantedItemId && !query;
      });
      if (!hitReward) continue;

      matches.push({
        syndicateTag: syn.tag,
        hubZh: syn.hubZh || syndicateLabel(syn.tag, null, false),
        hubEn: syn.hubEn || syndicateLabel(syn.tag, null, true),
        jobId: job.id,
        tierLabelZh: job.tierLabelZh || job.titleZh,
        tierLabelEn: job.tierLabelEn || job.titleEn,
        expiry: job.expiry,
        rewardZh: hitReward.zh || hitReward.en,
        rewardEn: hitReward.en || hitReward.zh,
      });
    }
  }

  if (matches.length > 0) {
    matches.sort((a, b) => a.jobId.localeCompare(b.jobId));
    const best = matches[0];
    const timing = buildCountdownPair(best.expiry, nowMs);
    const extraZh = matches.length > 1 ? `（共 ${matches.length} 项赏金）` : '';
    const extraEn = matches.length > 1 ? ` (+${matches.length - 1} more)` : '';
    return {
      status: 'ready',
      isTriggeredWindow: true,
      windowKey: `bounty:${best.jobId}:${best.expiry}`,
      badgeZh: '赏金已刷出',
      badgeEn: 'Bounty Live',
      detailZh: `${best.hubZh} · ${best.tierLabelZh}：${best.rewardZh}${extraZh}`,
      detailEn: `${best.hubEn} · ${best.tierLabelEn}: ${best.rewardEn}${extraEn}`,
      ...timing,
    };
  }

  const label = query || trigger.itemId || (trigger.syndicateTag ? syndicateLabel(trigger.syndicateTag, null, false) : '');
  const labelEn = query || trigger.itemId || (trigger.syndicateTag ? syndicateLabel(trigger.syndicateTag, null, true) : '');
  const earliestExpiry = bounties
    .map(b => b.expiry)
    .filter(e => Number.isFinite(Date.parse(e)) && Date.parse(e) > nowMs)
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const timing = buildCountdownPair(earliestExpiry, nowMs);

  return {
    status: 'waiting',
    isTriggeredWindow: false,
    windowKey: null,
    badgeZh: '等待赏金刷新',
    badgeEn: 'Waiting Bounty',
    detailZh: label ? `当前轮换未刷出“${label}”` : '当前轮换无匹配赏金',
    detailEn: labelEn ? `"${labelEn}" not in current bounty rotation` : 'No matching active bounty',
    ...timing,
  };
}

function evaluateArbitrationTrigger(
  trigger: Extract<TodoTrigger, { kind: 'arbitration' }>,
  world: WorldStatus | null | undefined,
  nowMs: number,
  context?: TodoEvalContext,
): TodoEvaluation {
  const arbs = world?.arbitrations ?? [];
  const wantedTiers = trigger.tiers?.length
    ? new Set(trigger.tiers.map(t => t.trim().toUpperCase()))
    : null;
  const nodeQuery = trigger.nodeQuery?.trim() ?? '';

  const matchesEvent = (ev: WorldEvent): boolean => {
    if (wantedTiers) {
      const rating = (ev.rating ?? 'Unrated').trim().toUpperCase();
      if (!wantedTiers.has(rating)) return false;
    }
    if (nodeQuery) {
      const mZh = missionZh[ev.missionType] ?? ev.missionType;
      const fZh = arbitrationFactionZh(ev.faction);
      const loc = resolveNodeLabels(ev.nodeId, ev.node, ev.planet, context);
      if (
        !searchText(
          nodeQuery,
          ev.node,
          loc.nodeZh,
          loc.nodeEn,
          ev.planet,
          loc.planetZh,
          loc.planetEn,
          ev.missionType,
          mZh,
          ev.faction,
          fZh,
          ev.nodeId,
        )
      ) {
        return false;
      }
    }
    return true;
  };

  const activeArbs = arbs.filter(ev => active(ev, nowMs));
  const hit = activeArbs.find(matchesEvent);

  if (hit) {
    const timing = buildCountdownPair(hit.expiry, nowMs);
    const tierTag = hit.rating ? `${hit.rating}级` : '';
    const tierTagEn = hit.rating ? `Tier ${hit.rating}` : '';
    const mZh = missionZh[hit.missionType] ?? hit.missionType;
    const loc = resolveNodeLabels(hit.nodeId, hit.node, hit.planet, context);
    return {
      status: 'ready',
      isTriggeredWindow: true,
      windowKey: `arb:${hit.id}`,
      badgeZh: tierTag ? `仲裁·${tierTag}` : '仲裁进行中',
      badgeEn: tierTagEn ? `Arb · ${tierTagEn}` : 'Arbitration Live',
      detailZh: `${loc.nodeZh} (${loc.planetZh}) · ${mZh}${timing.countdownZh ? ` · 剩 ${timing.countdownZh}` : ''}`,
      detailEn: `${loc.nodeEn} (${loc.planetEn}) · ${hit.missionType}${timing.countdownEn ? ` · ${timing.countdownEn}` : ''}`,
      ...timing,
    };
  }

  const nextMatch = arbs
    .filter(ev => Date.parse(ev.activation) > nowMs && matchesEvent(ev))
    .sort((a, b) => Date.parse(a.activation) - Date.parse(b.activation))[0];

  if (nextMatch) {
    const waitTiming = buildCountdownPair(nextMatch.activation, nowMs);
    const mZh = missionZh[nextMatch.missionType] ?? nextMatch.missionType;
    const loc = resolveNodeLabels(nextMatch.nodeId, nextMatch.node, nextMatch.planet, context);
    return {
      status: 'waiting',
      isTriggeredWindow: false,
      windowKey: null,
      badgeZh: '等待目标仲裁',
      badgeEn: 'Waiting Arb',
      detailZh: `下场匹配：${loc.nodeZh} · ${mZh}${nextMatch.rating ? ` (${nextMatch.rating})` : ''}${waitTiming.countdownZh ? ` · ${waitTiming.countdownZh}后` : ''}`,
      detailEn: `Next match: ${loc.nodeEn} · ${nextMatch.missionType}${nextMatch.rating ? ` (${nextMatch.rating})` : ''}${waitTiming.countdownEn ? ` in ${waitTiming.countdownEn}` : ''}`,
      ...waitTiming,
    };
  }

  const current = activeArbs[0];
  const timing = buildCountdownPair(current?.expiry, nowMs);
  const currentLoc = current ? resolveNodeLabels(current.nodeId, current.node, current.planet, context) : null;
  return {
    status: 'waiting',
    isTriggeredWindow: false,
    windowKey: null,
    badgeZh: '等待目标仲裁',
    badgeEn: 'Waiting Arb',
    detailZh: current && currentLoc
      ? `当前仲裁为 ${currentLoc.nodeZh}${current.rating ? ` (${current.rating})` : ''}，未满足条件`
      : '当前暂无匹配仲裁',
    detailEn: current && currentLoc
      ? `Current arbitration is ${currentLoc.nodeEn}${current.rating ? ` (${current.rating})` : ''}`
      : 'No matching arbitration active',
    ...timing,
  };
}

function evaluateFissureTrigger(
  trigger: Extract<TodoTrigger, { kind: 'fissure' }>,
  world: WorldStatus | null | undefined,
  nowMs: number,
  context?: TodoEvalContext,
): TodoEvaluation {
  const fissures = (world?.fissures ?? []).filter(ev => active(ev, nowMs));
  const wantedTier = trigger.tier?.trim().toLowerCase();
  const wantedMission = trigger.missionType?.trim();

  const matches = fissures.filter(ev => {
    if (wantedTier && wantedTier !== 'all' && (ev.tier ?? '').trim().toLowerCase() !== wantedTier) {
      return false;
    }
    if (typeof trigger.steelPath === 'boolean' && ev.steelPath !== trigger.steelPath) {
      return false;
    }
    if (wantedMission && wantedMission.toLowerCase() !== 'all') {
      const mZh = missionZh[ev.missionType] ?? ev.missionType;
      if (
        ev.missionType.toLowerCase() !== wantedMission.toLowerCase() &&
        !searchText(wantedMission, ev.missionType, mZh)
      ) {
        return false;
      }
    }
    return true;
  });

  if (matches.length > 0) {
    matches.sort((a, b) => Date.parse(b.expiry) - Date.parse(a.expiry) || a.id.localeCompare(b.id));
    const best = matches[0];
    const timing = buildCountdownPair(best.expiry, nowMs);
    const tierZh = best.tier ? fissureTierLabel(best.tier, false) : '裂缝';
    const tierEn = best.tier ? fissureTierLabel(best.tier, true) : 'Fissure';
    const mZh = missionZh[best.missionType] ?? best.missionType;
    const spZh = best.steelPath ? '钢铁 ' : '';
    const spEn = best.steelPath ? 'SP ' : '';
    const loc = resolveNodeLabels(best.nodeId, best.node, best.planet, context);
    return {
      status: 'ready',
      isTriggeredWindow: true,
      windowKey: `fissure:${best.id}:${best.expiry}`,
      badgeZh: `${spZh}${tierZh}裂缝`,
      badgeEn: `${spEn}${tierEn} Fissure`,
      detailZh: `${loc.nodeZh} (${loc.planetZh}) · ${mZh}${matches.length > 1 ? ` 等 ${matches.length} 处` : ''}`,
      detailEn: `${loc.nodeEn} (${loc.planetEn}) · ${best.missionType}${matches.length > 1 ? ` (+${matches.length - 1})` : ''}`,
      ...timing,
    };
  }

  const descPartsZh: string[] = [];
  const descPartsEn: string[] = [];
  if (trigger.steelPath === true) {
    descPartsZh.push('钢铁');
    descPartsEn.push('Steel Path');
  } else if (trigger.steelPath === false) {
    descPartsZh.push('普通');
    descPartsEn.push('Normal');
  }
  if (wantedTier) {
    descPartsZh.push(fissureTierLabel(wantedTier, false));
    descPartsEn.push(fissureTierLabel(wantedTier, true));
  }
  if (wantedMission) {
    descPartsZh.push(missionZh[wantedMission] ?? wantedMission);
    descPartsEn.push(wantedMission);
  }

  return {
    status: 'waiting',
    isTriggeredWindow: false,
    windowKey: null,
    badgeZh: '等待目标裂缝',
    badgeEn: 'Waiting Fissure',
    detailZh: descPartsZh.length ? `暂无 ${descPartsZh.join('·')} 裂缝` : '当前暂无匹配裂缝',
    detailEn: descPartsEn.length ? `No active ${descPartsEn.join(' ')} fissure` : 'No matching active fissure',
    expiresAt: null,
    countdownZh: null,
    countdownEn: null,
  };
}

function evaluateRewardMissionTrigger(
  trigger: Extract<TodoTrigger, { kind: 'reward_mission' }>,
  world: WorldStatus | null | undefined,
  nowMs: number,
  context?: TodoEvalContext,
): TodoEvaluation {
  const rows: readonly RewardMission[] = (world?.rewardMissions ?? []).filter(r => activeReward(r, nowMs));
  const wantedCategory: TodoRewardCategory = trigger.rewardCategory ?? 'any';
  const query = trigger.query?.trim() ?? '';

  type Hit = {
    mission: RewardMission;
    rewardZh: string;
    rewardEn: string;
    nodeZh: string;
    nodeEn: string;
    planetZh: string;
    planetEn: string;
    priority: number;
  };

  const categoryWeight: Record<string, number> = {
    catalyst: 0,
    reactor: 1,
    exilus: 2,
    weapon: 3,
    other: 4,
  };

  const hits: Hit[] = [];
  for (const row of rows) {
    const mZh = missionZh[row.missionType] ?? row.missionType;
    const loc = resolveNodeLabels(row.nodeId, row.node, row.planet, context);
    let matchedLabels: { zh: string; en: string } | null = null;
    const matchedReward = row.rewards.find(reward => {
      if (wantedCategory !== 'any' && reward.category !== wantedCategory) return false;
      if (wantedCategory === 'any' && !query && reward.category === 'other') return false;
      const labels = resolveRewardLabels(reward, context);
      if (query) {
        const matched = searchText(
          query,
          reward.name,
          labels.zh,
          labels.en,
          reward.id,
          row.node,
          loc.nodeZh,
          loc.nodeEn,
          row.planet,
          loc.planetZh,
          loc.planetEn,
          row.missionType,
          mZh,
        );
        if (matched) matchedLabels = labels;
        return matched;
      }
      matchedLabels = labels;
      return true;
    });
    if (!matchedReward || !matchedLabels) continue;
    const labels: { zh: string; en: string } = matchedLabels;
    hits.push({
      mission: row,
      rewardZh: labels.zh,
      rewardEn: labels.en,
      nodeZh: loc.nodeZh,
      nodeEn: loc.nodeEn,
      planetZh: loc.planetZh,
      planetEn: loc.planetEn,
      priority: categoryWeight[matchedReward.category] ?? 5,
    });
  }

  if (hits.length > 0) {
    hits.sort((a, b) => a.priority - b.priority || a.mission.id.localeCompare(b.mission.id));
    const best = hits[0];
    const timing = buildCountdownPair(best.mission.expiry, nowMs);
    return {
      status: 'ready',
      isTriggeredWindow: true,
      windowKey: `reward:${best.mission.id}:${best.mission.expiry ?? best.mission.activation}`,
      badgeZh: '奖励任务已刷出',
      badgeEn: 'Reward Live',
      detailZh: `${best.rewardZh} · ${best.nodeZh} (${best.planetZh})`,
      detailEn: `${best.rewardEn} · ${best.nodeEn} (${best.planetEn})`,
      ...timing,
    };
  }

  const label = REWARD_CATEGORY_LABEL[wantedCategory];
  return {
    status: 'waiting',
    isTriggeredWindow: false,
    windowKey: null,
    badgeZh: '等待奖励任务',
    badgeEn: 'Waiting Reward',
    detailZh: query ? `当前无包含“${query}”的奖励任务` : `当前无${label.zh}入侵或警报`,
    detailEn: query ? `No active reward mission matching "${query}"` : `No active ${label.en} alert or invasion`,
    expiresAt: null,
    countdownZh: null,
    countdownEn: null,
  };
}

export function evaluateTodoAvailability(
  todo: TodoItem,
  world: WorldStatus | null | undefined,
  nowMs = Date.now(),
  _en = false,
  context?: TodoEvalContext,
): TodoEvaluation {
  const safeNowMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  if (todo.completed || todo.current >= Math.max(1, todo.target)) {
    return {
      status: 'completed',
      isTriggeredWindow: false,
      windowKey: null,
      badgeZh: '已完成',
      badgeEn: 'Completed',
      detailZh: todo.target > 1 ? `已完成 ${todo.current}/${todo.target}` : '已完成',
      detailEn: todo.target > 1 ? `Completed ${todo.current}/${todo.target}` : 'Completed',
      expiresAt: null,
      countdownZh: null,
      countdownEn: null,
    };
  }

  switch (todo.trigger.kind) {
    case 'always':
      return {
        status: 'ready',
        isTriggeredWindow: false,
        windowKey: null,
        badgeZh: '随时可做',
        badgeEn: 'Anytime',
        detailZh: todo.notes || (todo.target > 1 ? `进度 ${todo.current}/${todo.target}` : '无时间窗口限制'),
        detailEn: todo.notes || (todo.target > 1 ? `Progress ${todo.current}/${todo.target}` : 'Ready anytime'),
        expiresAt: null,
        countdownZh: null,
        countdownEn: null,
      };
    case 'cycle':
      return evaluateCycleTrigger(todo.trigger, world, safeNowMs);
    case 'bounty_reward':
      return evaluateBountyRewardTrigger(todo.trigger, world, safeNowMs);
    case 'arbitration':
      return evaluateArbitrationTrigger(todo.trigger, world, safeNowMs, context);
    case 'fissure':
      return evaluateFissureTrigger(todo.trigger, world, safeNowMs, context);
    case 'reward_mission':
      return evaluateRewardMissionTrigger(todo.trigger, world, safeNowMs, context);
  }
}

function hudSortBucket(entry: EvaluatedTodo): number {
  if (entry.eval.status === 'completed') return 3;
  if (entry.eval.status === 'ready' && entry.eval.isTriggeredWindow) return 0;
  if (entry.eval.status === 'ready') return 1;
  return 2;
}

export function sortTodosForHud(evaluated: readonly EvaluatedTodo[]): EvaluatedTodo[] {
  return [...evaluated].sort((a, b) => {
    const bucketDiff = hudSortBucket(a) - hudSortBucket(b);
    if (bucketDiff !== 0) return bucketDiff;
    if (a.todo.priority !== b.todo.priority) return a.todo.priority - b.todo.priority;
    return a.todo.createdAt.localeCompare(b.todo.createdAt);
  });
}

export function collectTriggeredTodoNotices(
  todos: readonly TodoItem[],
  world: WorldStatus | null | undefined,
  seenWindowKeys: ReadonlySet<string>,
  nowMs = Date.now(),
  en = false,
  context?: TodoEvalContext,
): TriggeredTodoNotice[] {
  const notices: TriggeredTodoNotice[] = [];
  const emittedThisBatch = new Set<string>();

  for (const todo of todos) {
    if (todo.completed || todo.current >= Math.max(1, todo.target)) continue;
    if (!todo.notifyEnabled) continue;

    const evaluation = evaluateTodoAvailability(todo, world, nowMs, en, context);
    if (!evaluation.isTriggeredWindow || !evaluation.windowKey) continue;

    const scopedWindowKey = `${todo.id}:${evaluation.windowKey}`;
    if (
      seenWindowKeys.has(scopedWindowKey) ||
      seenWindowKeys.has(evaluation.windowKey) ||
      emittedThisBatch.has(scopedWindowKey)
    ) {
      continue;
    }
    emittedThisBatch.add(scopedWindowKey);

    const badge = en ? evaluation.badgeEn : evaluation.badgeZh;
    const detail = en ? evaluation.detailEn : evaluation.detailZh;
    const progressSuffix =
      todo.target > 1 ? ` (${todo.current}/${todo.target})` : '';
    const title = en
      ? `Todo Ready · ${todo.title}`
      : `待办窗口开启 · ${todo.title}`;
    const body = `${badge} · ${detail}${progressSuffix}`;
    const safeId = `todo:${scopedWindowKey}`
      .replace(/[\r\n\t\x00-\x1f]/g, '')
      .slice(0, 128);

    notices.push({
      noticeId: safeId,
      windowKey: scopedWindowKey,
      todoId: todo.id,
      title: title.slice(0, 140),
      body: body.slice(0, 320),
    });
  }

  return notices;
}
