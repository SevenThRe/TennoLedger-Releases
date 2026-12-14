import {
  active,
  activeReward,
  countdown,
  fissureTierLabel,
  highValue,
  matchesFissure,
  missionZh,
  type Subscriptions,
  type WorldEvent,
  type WorldStatus,
} from './worldModel.ts';
import { dailyIsCurrent, dailyRemaining, nextDailyReset, type StandingSnapshot, type SyndicateMeta } from './standingModel.ts';
import { worldResetTimes } from './worldRailModel.ts';
import type { CreateTodoInput } from './todoModel.ts';

export const CRYOTIC_ITEM_ID = '/Lotus/Types/Items/MiscItems/Cryotic';

export type PeriodicCompletion = {
  tag: string;
  completedAt: string;
};

export type EndlessXpProgress = {
  category: string;
  earn: number;
  claim: number;
  expiry?: string | null;
  tierCount: number;
  completedTiers: number;
};

export type SimarisDailyTask = {
  scansRequired: number;
  rewardStanding: number;
};

export type VendorPurchaseRecord = {
  vendorType: string;
  itemId: string;
  numPurchased: number;
  expiry?: string | null;
};

export type ActivityProgressSnapshot = {
  capturedAt: string;
  dailyFocusRemaining?: number | null;
  completedSorties?: string[];
  lastSortieRewardId?: string | null;
  lastSortieRewardAt?: string | null;
  completedLiteSorties?: string[];
  lastLiteSortieRewardId?: string | null;
  lastLiteSortieRewardAt?: string | null;
  periodicCompletions?: PeriodicCompletion[];
  entratiVaultCount?: number | null;
  entratiVaultResetAt?: string | null;
  conquestCompleted?: string[];
  endlessXp?: EndlessXpProgress[];
  calendarSeason?: string | null;
  calendarCompletedDay?: number | null;
  calendarCompletedChallengeDay?: number | null;
  completedSeasonChallenges?: string[];
  completedSeasonChallengeIds?: string[];
  simarisDailyAvailable?: SimarisDailyTask | null;
  recentVendorPurchases?: VendorPurchaseRecord[];
  questsKnown?: boolean;
  completedQuests?: string[];
  steelPathUnlocked?: boolean | null;
};

export const WARFRAME_QUEST_KEYS = {
  theNewStrange: '/Lotus/Types/Keys/DragonQuest/DragonQuestKeyChain',
  stolenDreams: '/Lotus/Types/Keys/SpyQuestKeyChain/SpyQuestKeyChain',
  theSecondDream: '/Lotus/Types/Keys/OrokinMoonQuest/OrokinMoonQuestKeyChain',
  theWarWithin: '/Lotus/Types/Keys/WarWithinQuest/WarWithinQuestKeyChain',
  chainsOfHarrow: '/Lotus/Types/Keys/PriestFrameQuest/PriestQuestKeyChain',
  veilbreaker: '/Lotus/Types/Keys/KahlQuest/KahlQuestKeyChain',
  angelsOfTheZariman: '/Lotus/Types/Keys/ZarimanQuest/ZarimanQuestKeyChain',
  theDuviriParadox: '/Lotus/Types/Keys/DuviriQuest/DuviriQuestKeyChain',
  whispersInTheWalls: '/Lotus/Types/Keys/EntratiLab/EntratiQuestKeyChain',
  theHex: '/Lotus/Types/Keys/1999Quest/1999QuestKeyChain',
  voxSolaris: '/Lotus/Types/Keys/SolarisQuest/SolarisQuestKeyChain',
  heartOfDeimos: '/Lotus/Types/Keys/InfestedMicroplanetQuest/InfestedMicroplanetQuestKeyChain',
} as const;

export type WeeklyVendorId = 'teshin' | 'bird3' | 'palladino' | 'yonta';

export type SessionActivityCompletions = {
  dayKey: string;
  weekKey?: string | null;
  sortieKey?: string | null;
  sortieStages: number[];
  archonKey?: string | null;
  archonStages?: number[];
  hardDailyTags: string[];
  updatedAt: string | null;
};

export type RoutineWorldNodeMap = Readonly<
  Record<string, { name?: string; zh?: string; planet?: string; planetZh?: string }>
>;

const SORTIE_BOSS_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  SORTIE_BOSS_VOR: { zh: '沃尔上尉', en: 'Captain Vor' },
  SORTIE_BOSS_KRIL: { zh: '雷克·克里尔中尉', en: 'Lt. Lech Kril' },
  SORTIE_BOSS_RUK: { zh: '萨加斯·鲁克将军', en: 'General Sargas Ruk' },
  SORTIE_BOSS_VAY_HEK: { zh: 'Vay Hek 议员', en: 'Councilor Vay Hek' },
  SORTIE_BOSS_TYL_REGOR: { zh: '泰尔·雷格', en: 'Tyl Regor' },
  SORTIE_BOSS_KELA: { zh: '凯拉·德·塞姆', en: 'Kela De Thaym' },
  SORTIE_BOSS_ALAD: { zh: '阿拉德五世', en: 'Alad V' },
  SORTIE_BOSS_INFALAD: { zh: '异融阿拉德五世', en: 'Mutalist Alad V' },
  SORTIE_BOSS_NEF: { zh: '军士', en: 'The Sergeant' },
  SORTIE_BOSS_JACKAL: { zh: '豺狼', en: 'Jackal' },
  SORTIE_BOSS_HYENA: { zh: '鬣狗群', en: 'Hyena Pack' },
  SORTIE_BOSS_RAPTOR: { zh: '猛禽', en: 'Raptor' },
  SORTIE_BOSS_AMBULAS: { zh: '安布拉斯', en: 'Ambulas' },
  SORTIE_BOSS_PHORID: { zh: '弗里德', en: 'Phorid' },
  SORTIE_BOSS_LEPHANTIS: { zh: '勒潘提斯', en: 'Lephantis' },
  SORTIE_BOSS_CORRUPTED_VOR: { zh: '堕落沃尔', en: 'Corrupted Vor' },
  SORTIE_BOSS_BOREAL: { zh: '执刑官·波瑞尔', en: 'Archon Boreal' },
  SORTIE_BOSS_AMAR: { zh: '执刑官·阿玛尔', en: 'Archon Amar' },
  SORTIE_BOSS_NIRA: { zh: '执刑官·妮拉', en: 'Archon Nira' },
};

function formatBossLabel(raw: string | null | undefined, en: boolean): string {
  if (!raw) return '';
  const known = SORTIE_BOSS_LABELS[raw];
  if (known) return en ? known.en : known.zh;
  return raw
    .replace(/^SORTIE_BOSS_/, '')
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

const STANDING_KEY_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  DailyAffiliation: { zh: '六大集团', en: 'Pledge' },
  DailyAffiliationCetus: { zh: '希图斯·欧斯托隆', en: 'Ostron' },
  DailyAffiliationOstron: { zh: '希图斯·欧斯托隆', en: 'Ostron' },
  DailyAffiliationQuills: { zh: '夜羽', en: 'The Quills' },
  DailyAffiliationSolaris: { zh: '福尔图娜·索拉里斯', en: 'Solaris United' },
  DailyAffiliationVox: { zh: '索拉里斯之声', en: 'Vox Solaris' },
  DailyAffiliationEntrati: { zh: '英择谛', en: 'Entrati' },
  DailyAffiliationNecraloid: { zh: '殁世械灵', en: 'Necraloid' },
  DailyAffiliationZariman: { zh: '坚守者', en: 'The Holdfasts' },
  DailyAffiliationCavia: { zh: '科维兽', en: 'Cavia' },
  DailyAffiliationHex: { zh: '六人组', en: 'The Hex' },
  DailyAffiliationLibrary: { zh: '中枢西玛里斯', en: 'Cephalon Simaris' },
  DailyAffiliationSimaris: { zh: '中枢西玛里斯', en: 'Cephalon Simaris' },
  DailyAffiliationKahl: { zh: '卡尔驻军', en: "Kahl's Garrison" },
};

const EXCLUDED_STANDING_DAILY_KEYS = new Set<string>([
  'DailyAffiliationPvp',
  'DailyAffiliationVentkids',
]);

const STANDING_DAILY_KEY_QUESTS: Readonly<Record<string, readonly string[]>> = {
  DailyAffiliationCavia: [WARFRAME_QUEST_KEYS.whispersInTheWalls],
  DailyAffiliationHex: [WARFRAME_QUEST_KEYS.theHex],
  DailyAffiliationZariman: [WARFRAME_QUEST_KEYS.angelsOfTheZariman],
  DailyAffiliationKahl: [WARFRAME_QUEST_KEYS.veilbreaker],
  DailyAffiliationQuills: [WARFRAME_QUEST_KEYS.theWarWithin],
  DailyAffiliationEntrati: [WARFRAME_QUEST_KEYS.heartOfDeimos],
  DailyAffiliationNecraloid: [WARFRAME_QUEST_KEYS.heartOfDeimos, WARFRAME_QUEST_KEYS.theWarWithin],
  DailyAffiliationSolaris: [WARFRAME_QUEST_KEYS.voxSolaris],
  DailyAffiliationVox: [WARFRAME_QUEST_KEYS.voxSolaris, WARFRAME_QUEST_KEYS.theWarWithin],
  DailyAffiliationLibrary: [WARFRAME_QUEST_KEYS.theNewStrange],
  DailyAffiliationSimaris: [WARFRAME_QUEST_KEYS.theNewStrange],
};

const DEFAULT_STANDING_KEY_TAGS: Readonly<Record<string, readonly string[]>> = {
  DailyAffiliation: [
    'SteelMeridianSyndicate',
    'ArbitersSyndicate',
    'CephalonSudaSyndicate',
    'PerrinSyndicate',
    'RedVeilSyndicate',
    'NewLokaSyndicate',
  ],
  DailyAffiliationCetus: ['CetusSyndicate'],
  DailyAffiliationOstron: ['CetusSyndicate'],
  DailyAffiliationQuills: ['QuillsSyndicate'],
  DailyAffiliationSolaris: ['SolarisSyndicate'],
  DailyAffiliationVox: ['VoxSyndicate'],
  DailyAffiliationEntrati: ['EntratiSyndicate'],
  DailyAffiliationNecraloid: ['NecraloidSyndicate'],
  DailyAffiliationZariman: ['ZarimanSyndicate'],
  DailyAffiliationCavia: ['EntratiLabSyndicate'],
  DailyAffiliationHex: ['HexSyndicate'],
  DailyAffiliationTauFornax: ['TauFornaxSyndicate'],
  DailyAffiliationHighMoon: ['HighMoonSyndicate'],
  DailyAffiliationLibrary: ['LibrarySyndicate'],
  DailyAffiliationSimaris: ['LibrarySyndicate'],
  DailyAffiliationKahl: ['KahlSyndicate'],
};

const WEEKLY_VENDOR_MATCHERS: readonly {
  id: WeeklyVendorId;
  pattern: RegExp;
  zh: string;
  en: string;
  summaryZh: string;
  summaryEn: string;
}[] = [
  {
    id: 'teshin',
    pattern: /teshin|steelpath|hardmode/i,
    zh: 'Teshin',
    en: 'Teshin',
    summaryZh: 'Teshin 钢铁周常',
    summaryEn: 'Teshin weekly',
  },
  {
    id: 'bird3',
    pattern: /bird3|entratilab|cavia|sanctum/i,
    zh: '鸟三',
    en: 'Bird 3',
    summaryZh: '鸟三源力石',
    summaryEn: 'Bird 3 Shard',
  },
  {
    id: 'palladino',
    pattern: /palladino|ironwake|redveil/i,
    zh: '钢铁守望',
    en: 'Iron Wake',
    summaryZh: '钢铁守望裂罅/赤毒',
    summaryEn: 'Iron Wake Riven/Kuva',
  },
  {
    id: 'yonta',
    pattern: /yonta|zariman|archimedean/i,
    zh: 'Yonta',
    en: 'Yonta',
    summaryZh: 'Yonta 赤毒',
    summaryEn: 'Yonta Kuva',
  },
];

function localizeNodeName(
  nodeId: string | undefined,
  fallbackNode: string,
  worldNodes: RoutineWorldNodeMap | undefined,
  en: boolean,
): string {
  const entry = nodeId ? worldNodes?.[nodeId] : undefined;
  if (!en && entry?.zh) return entry.zh;
  if (en && entry?.name) return entry.name;
  return fallbackNode;
}

export type ManualRoutineChecks = Readonly<Record<string, string>>;

export type RoutineCatalogRecipePart = {
  itemId: string;
  quantity: number;
  reusable?: boolean;
};

export type RoutineCatalogItem = {
  id: string;
  name: string;
  zh?: string;
  category?: string;
  maxRank?: number;
  recipe?: {
    output?: number;
    parts?: readonly RoutineCatalogRecipePart[];
  } | null;
};

export type RoutineInventoryInput = {
  capturedAt?: string;
  complete?: boolean;
  masteryRank?: number | null;
  masteryAccount?: {
    starSteel?: { current: number; max: number } | null;
    steelJunctions?: { current: number; max: number } | null;
  } | null;
  counts: Readonly<Record<string, number>>;
  ranks?: Readonly<Record<string, number>>;
  pendingRecipes?: Readonly<Record<string, number>> | null;
  standing?: StandingSnapshot | null;
  activity?: ActivityProgressSnapshot | null;
};

export type RoutineUnlockState = {
  questsKnown: boolean;
  steelPathUnlocked: boolean | null;
  tasks: {
    sortie: boolean;
    focus: boolean;
    simaris: boolean;
    steelIncursions: boolean;
    netracells: boolean;
    archon: boolean;
    circuit: boolean;
    maroo: boolean;
    calendar: boolean;
    vendors: boolean;
  };
  vendors: readonly WeeklyVendorId[];
};

export function evaluateRoutineUnlocks(
  inventory: RoutineInventoryInput | null | undefined,
): RoutineUnlockState {
  const activity = inventory?.activity ?? null;
  const questsKnown = activity?.questsKnown === true;
  const completed = new Set(activity?.completedQuests ?? []);
  const hasQuest = (key: string) => !questsKnown || completed.has(key);

  const hasHardDaily = (activity?.periodicCompletions ?? []).some(p =>
    p.tag.startsWith('HardDaily'),
  );
  const hasSteelStarProgress =
    (inventory?.masteryAccount?.starSteel?.current ?? 0) > 0 ||
    (inventory?.masteryAccount?.steelJunctions?.current ?? 0) > 0;
  const steelPathUnlocked: boolean | null =
    activity?.steelPathUnlocked === true || hasSteelStarProgress || hasHardDaily
      ? true
      : activity?.steelPathUnlocked === false
        ? false
        : null;

  const steelPathAllowed = steelPathUnlocked !== false;
  const vendors: WeeklyVendorId[] = [];
  if (steelPathAllowed) vendors.push('teshin');
  if (hasQuest(WARFRAME_QUEST_KEYS.whispersInTheWalls)) vendors.push('bird3');
  if (hasQuest(WARFRAME_QUEST_KEYS.chainsOfHarrow)) vendors.push('palladino');
  if (hasQuest(WARFRAME_QUEST_KEYS.angelsOfTheZariman)) vendors.push('yonta');

  return {
    questsKnown,
    steelPathUnlocked,
    tasks: {
      sortie: hasQuest(WARFRAME_QUEST_KEYS.theWarWithin),
      focus: hasQuest(WARFRAME_QUEST_KEYS.theSecondDream),
      simaris: hasQuest(WARFRAME_QUEST_KEYS.theNewStrange),
      steelIncursions: steelPathAllowed,
      netracells: hasQuest(WARFRAME_QUEST_KEYS.whispersInTheWalls),
      archon: hasQuest(WARFRAME_QUEST_KEYS.veilbreaker),
      circuit: hasQuest(WARFRAME_QUEST_KEYS.theDuviriParadox),
      maroo: hasQuest(WARFRAME_QUEST_KEYS.stolenDreams),
      calendar: hasQuest(WARFRAME_QUEST_KEYS.theHex),
      vendors: vendors.length > 0,
    },
    vendors,
  };
}

export function isStandingPoolActionable(
  dailyKey: string,
  tags: readonly string[],
  inventory: RoutineInventoryInput | null | undefined,
  standing: StandingSnapshot | null | undefined,
): boolean {
  if (EXCLUDED_STANDING_DAILY_KEYS.has(dailyKey)) return false;

  if (inventory?.activity?.questsKnown === true) {
    const requiredQuests = STANDING_DAILY_KEY_QUESTS[dailyKey];
    if (requiredQuests && requiredQuests.length > 0) {
      const completed = new Set(inventory.activity.completedQuests ?? []);
      if (!requiredQuests.every(questKey => completed.has(questKey))) return false;
    }
  }

  const effectiveStanding = standing ?? inventory?.standing ?? null;
  if (effectiveStanding?.affiliations && effectiveStanding.affiliations.length > 0) {
    const effectiveTags = tags.length > 0 ? tags : (DEFAULT_STANDING_KEY_TAGS[dailyKey] ?? []);
    if (effectiveTags.length > 0) {
      const joinedTags = new Set(effectiveStanding.affiliations.map(aff => aff.tag));
      if (!effectiveTags.some(tag => joinedTags.has(tag))) return false;
    }
  }

  return true;
}

export type CircuitTrackState = {
  known: boolean;
  completed: boolean;
  completedTiers: number;
  tierCount: number;
};

export type CircuitTrackProgress = {
  duviriUnlocked: boolean;
  steelPathUnlocked: boolean;
  normal: CircuitTrackState;
  steelPath: CircuitTrackState;
};

export function evaluateCircuitTrackProgress(
  activity: ActivityProgressSnapshot | null | undefined,
  unlocks: RoutineUnlockState,
  now: number,
): CircuitTrackProgress {
  const activityCurrentWeekly = Boolean(activity && isInCurrentUtcWeek(activity.capturedAt, now));
  const activeEntries = (activity?.endlessXp ?? []).filter(entry => {
    if (entry.expiry) {
      const expMs = Date.parse(entry.expiry);
      if (Number.isFinite(expMs)) return expMs > now;
    }
    return activityCurrentWeekly;
  });

  const buildTrack = (category: 'EXC_NORMAL' | 'EXC_HARD'): CircuitTrackState => {
    const matched = activeEntries.filter(entry => entry.category === category);
    if (matched.length === 0) {
      return { known: false, completed: false, completedTiers: 0, tierCount: 10 };
    }
    let best = matched[0];
    for (let i = 1; i < matched.length; i += 1) {
      if (matched[i].completedTiers > best.completedTiers) best = matched[i];
    }
    const tierCount = Math.max(1, best.tierCount > 0 ? best.tierCount : 10);
    const completedTiers = Math.max(0, best.completedTiers);
    return {
      known: true,
      completed: completedTiers >= tierCount,
      completedTiers,
      tierCount,
    };
  };

  return {
    duviriUnlocked: unlocks.tasks.circuit,
    steelPathUnlocked: unlocks.steelPathUnlocked !== false,
    normal: buildTrack('EXC_NORMAL'),
    steelPath: buildTrack('EXC_HARD'),
  };
}

export type CryoticNeedItem = {
  id: string;
  name: string;
  zh?: string;
  cryotic: number;
};

export type CryoticNeedSummary = {
  known: boolean;
  owned: number;
  totalNeeded: number;
  deficit: number;
  insufficient: boolean;
  remainingGearCount: number;
  topItems: CryoticNeedItem[];
};

export type FissureRecommendationSource = 'smart' | 'subscriptions';

export type RoutineAdvisorPreferences = {
  fissureSource: FissureRecommendationSource;
  includeNormal: boolean;
  includeSteelPath: boolean;
  includeVoidStorm: boolean;
  autoExcavationForCryotic: boolean;
  preferredFastModes: string[];
  boostSubscribedFissures: boolean;
  includeDailyInSummary: boolean;
  includeWeeklyInSummary: boolean;
};

export const ROUTINE_FISSURE_MODE_OPTIONS = [
  'Capture',
  'Extermination',
  'Defense',
  'Survival',
  'Excavation',
  'Disruption',
  'Void Cascade',
  'Void Flood',
  'Mobile Defense',
  'Sabotage',
  'Rescue',
  'Spy',
  'Interception',
  'Alchemy',
] as const;

export const DEFAULT_PREFERRED_FAST_MODES: readonly string[] = [
  'Capture',
  'Extermination',
  'Defense',
  'Survival',
];

export const ROUTINE_PREFS_STORAGE_KEY = 'tennoledger.routineAdvisorPrefs.v1';
export const ROUTINE_MANUAL_CHECKS_KEY = 'tennoledger.routineManualChecks.v1';

export function defaultRoutineAdvisorPreferences(): RoutineAdvisorPreferences {
  return {
    fissureSource: 'smart',
    includeNormal: true,
    includeSteelPath: true,
    includeVoidStorm: false,
    autoExcavationForCryotic: true,
    preferredFastModes: [...DEFAULT_PREFERRED_FAST_MODES],
    boostSubscribedFissures: true,
    includeDailyInSummary: true,
    includeWeeklyInSummary: true,
  };
}

export function parseRoutineAdvisorPreferences(value: unknown): RoutineAdvisorPreferences {
  const base = defaultRoutineAdvisorPreferences();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return base;
  const raw = value as Record<string, unknown>;
  if (raw.fissureSource === 'smart' || raw.fissureSource === 'subscriptions') {
    base.fissureSource = raw.fissureSource;
  }
  for (const key of [
    'includeNormal',
    'includeSteelPath',
    'includeVoidStorm',
    'autoExcavationForCryotic',
    'boostSubscribedFissures',
    'includeDailyInSummary',
    'includeWeeklyInSummary',
  ] as const) {
    if (typeof raw[key] === 'boolean') base[key] = raw[key];
  }
  if (Array.isArray(raw.preferredFastModes)) {
    const valid = new Set<string>(ROUTINE_FISSURE_MODE_OPTIONS);
    const cleaned = raw.preferredFastModes.filter(
      (item): item is string => typeof item === 'string' && valid.has(item),
    );
    base.preferredFastModes = [...new Set(cleaned)];
  }
  return base;
}

export function importPreferencesFromSubscriptions(
  base: RoutineAdvisorPreferences,
  subscriptions: Subscriptions | null | undefined,
): RoutineAdvisorPreferences {
  if (!subscriptions) return base;
  const rules = subscriptions.fissureRules ?? [];
  if (subscriptions.fissureAll || rules.length === 0) {
    return {
      ...base,
      includeNormal: true,
      includeSteelPath: true,
      boostSubscribedFissures: true,
    };
  }
  let includeNormal = false;
  let includeSteelPath = false;
  const validModes = new Set<string>(ROUTINE_FISSURE_MODE_OPTIONS);
  const modes = new Set<string>();
  for (const rule of rules) {
    if (rule.steelPath === 'all') {
      includeNormal = true;
      includeSteelPath = true;
    } else if (rule.steelPath === 'normal') {
      includeNormal = true;
    } else if (rule.steelPath === 'steelPath') {
      includeSteelPath = true;
    }
    if (rule.mode !== 'all' && validModes.has(rule.mode)) {
      modes.add(rule.mode);
    }
  }
  return {
    ...base,
    includeNormal: includeNormal || (!includeNormal && !includeSteelPath),
    includeSteelPath: includeSteelPath || (!includeNormal && !includeSteelPath),
    preferredFastModes: modes.size > 0 ? [...modes] : base.preferredFastModes,
    boostSubscribedFissures: true,
  };
}

const MASTERY_GEAR_CATEGORIES = new Set<string>([
  'warframe',
  'primary',
  'secondary',
  'melee',
  'archwing',
  'archgun',
  'archmelee',
  'sentinel',
  'sentinelweapon',
  'companion',
  'kubrow',
  'kavat',
  'moa',
  'hound',
  'necramech',
  'kdrive',
  'amp',
]);

export function computeCryoticNeed(
  catalog: readonly RoutineCatalogItem[],
  inventory: RoutineInventoryInput | null | undefined,
): CryoticNeedSummary {
  if (!inventory || catalog.length === 0) {
    return {
      known: false,
      owned: 0,
      totalNeeded: 0,
      deficit: 0,
      insufficient: false,
      remainingGearCount: 0,
      topItems: [],
    };
  }
  const counts = inventory.counts ?? {};
  const ranks = inventory.ranks ?? {};
  const pending = inventory.pendingRecipes ?? {};
  const owned = Math.max(0, Math.floor(counts[CRYOTIC_ITEM_ID] ?? 0));

  const byId = new Map<string, RoutineCatalogItem>();
  for (const item of catalog) byId.set(item.id, item);

  const pendingOutputIds = new Set<string>();
  for (const [k, qty] of Object.entries(pending)) {
    if ((qty ?? 0) > 0) pendingOutputIds.add(k);
  }
  for (const item of catalog) {
    const parts = item.recipe?.parts;
    if (!parts) continue;
    for (const part of parts) {
      if (
        part?.itemId &&
        /Blueprint$/i.test(part.itemId) &&
        (pending[part.itemId] ?? 0) > 0
      ) {
        pendingOutputIds.add(item.id);
      }
    }
  }
  const isPending = (id: string) => (pending[id] ?? 0) > 0 || pendingOutputIds.has(id);

  const cryoticPerUnit = (
    itemId: string,
    qty: number,
    path: Set<string>,
    skipOwnedCheck: boolean,
  ): number => {
    if (qty <= 0 || path.size > 16) return 0;
    if (itemId === CRYOTIC_ITEM_ID) return qty;
    if (!skipOwnedCheck && ((counts[itemId] ?? 0) > 0 || isPending(itemId))) {
      return 0;
    }
    const item = byId.get(itemId);
    const parts = item?.recipe?.parts;
    if (!parts || parts.length === 0) return 0;
    if (path.has(itemId)) return 0;
    const output = Math.max(1, item?.recipe?.output ?? 1);
    const runs = Math.ceil(qty / output);
    const nextPath = new Set(path);
    nextPath.add(itemId);
    let total = 0;
    for (const part of parts) {
      if (!part || !part.itemId || part.quantity <= 0) continue;
      const partQty = part.reusable ? part.quantity : part.quantity * runs;
      total += cryoticPerUnit(part.itemId, partQty, nextPath, false);
    }
    return total;
  };

  let totalNeeded = 0;
  const needItems: CryoticNeedItem[] = [];

  for (const item of catalog) {
    if (!item.category || !MASTERY_GEAR_CATEGORIES.has(item.category)) continue;
    if (!item.recipe?.parts?.length) continue;
    const maxRank = item.maxRank && item.maxRank > 0 ? item.maxRank : 30;
    const rank = ranks[item.id] ?? 0;
    if (rank >= maxRank) continue;
    if ((counts[item.id] ?? 0) > 0 || isPending(item.id)) continue;

    const cryotic = cryoticPerUnit(item.id, 1, new Set(), true);
    if (cryotic > 0) {
      totalNeeded += cryotic;
      needItems.push({
        id: item.id,
        name: item.name,
        zh: item.zh,
        cryotic,
      });
    }
  }

  needItems.sort((a, b) => b.cryotic - a.cryotic || a.name.localeCompare(b.name));
  const deficit = Math.max(0, totalNeeded - owned);
  return {
    known: true,
    owned,
    totalNeeded,
    deficit,
    insufficient: deficit > 0,
    remainingGearCount: needItems.length,
    topItems: needItems.slice(0, 5),
  };
}

export type FissureReasonKind =
  | 'cryotic_excavation'
  | 'subscribed'
  | 'preferred_mode'
  | 'fallback_fast';

export type RecommendedFissure = {
  event: WorldEvent;
  tierLabel: string;
  missionLabel: string;
  remaining: string;
  score: number;
  reason: FissureReasonKind;
  reasonZh: string;
  reasonEn: string;
  matchedSubscription: boolean;
  todoTemplate: CreateTodoInput;
};

export type FissureRecommendationResult = {
  strategy: 'cryotic_excavation' | 'preferred_modes' | 'subscriptions';
  cryoticExcavationActive: boolean;
  noExcavationAvailable: boolean;
  items: RecommendedFissure[];
};

const FISSURE_TIER_WEIGHT: Record<string, number> = {
  omnia: 24,
  axi: 18,
  neo: 14,
  meso: 10,
  lith: 8,
  requiem: 4,
};

const FAST_MODE_BASE_WEIGHT: Record<string, number> = {
  Capture: 34,
  Extermination: 32,
  Excavation: 24,
  Defense: 22,
  Survival: 20,
  'Void Cascade': 24,
  Disruption: 20,
  'Void Flood': 18,
  Rescue: 16,
  Sabotage: 14,
  Alchemy: 14,
  'Mobile Defense': 10,
  Spy: 8,
  Interception: 8,
};

export function recommendFissures(options: {
  world: WorldStatus | null | undefined;
  prefs: RoutineAdvisorPreferences;
  cryotic: CryoticNeedSummary;
  worldNodes?: RoutineWorldNodeMap;
  now: number;
  en: boolean;
  limit?: number;
  steelPathUnlocked?: boolean | null;
}): FissureRecommendationResult {
  const { world, prefs, cryotic, worldNodes, now, en, limit = 6, steelPathUnlocked } = options;
  const steelPathAllowed = steelPathUnlocked !== false;
  const effectiveIncludeSteelPath = prefs.includeSteelPath && steelPathAllowed;
  const activeFissures = (world?.fissures ?? []).filter(e => active(e, now));
  const subs = world?.subscriptions;
  const hasDefinedRules = Boolean(subs && (subs.fissureAll || subs.fissureRules.length > 0));
  const hasEnabledSubRules = Boolean(subs && subs.fissureEnabled && hasDefinedRules);
  const matchesSub = (event: WorldEvent) =>
    Boolean(
      subs &&
        (subs.fissureAll || subs.fissureRules.some(rule => matchesFissure(event, rule))),
    );

  const cryoticExcavationActive =
    prefs.fissureSource === 'smart' &&
    prefs.autoExcavationForCryotic &&
    cryotic.insufficient;

  let candidates = activeFissures.filter(e => {
    if (e.steelPath && !steelPathAllowed) return false;
    if (prefs.fissureSource === 'subscriptions') {
      if (!hasDefinedRules) return false;
      return matchesSub(e);
    }
    if (e.voidStorm) {
      if (!prefs.includeVoidStorm) return false;
      if (e.steelPath && !effectiveIncludeSteelPath) return false;
      return true;
    }
    if (e.steelPath && !effectiveIncludeSteelPath) return false;
    if (!e.steelPath && !prefs.includeNormal) return false;
    return true;
  });

  const preferredSet = new Set(prefs.preferredFastModes);
  const hasActiveExcavation = candidates.some(e => e.missionType === 'Excavation');
  const noExcavationAvailable = cryoticExcavationActive && !hasActiveExcavation;

  if (prefs.fissureSource === 'smart') {
    const filtered = candidates.filter(e => {
      if (cryoticExcavationActive && e.missionType === 'Excavation') return true;
      if (prefs.boostSubscribedFissures && hasEnabledSubRules && matchesSub(e)) return true;
      if (preferredSet.size > 0) return preferredSet.has(e.missionType);
      return true;
    });
    if (filtered.length > 0) {
      candidates = filtered;
    }
  }

  const scored: RecommendedFissure[] = candidates.map(event => {
    const tierKey = (event.tier ?? '').toLowerCase();
    const matchedSubscription =
      (prefs.fissureSource === 'subscriptions' ? hasDefinedRules : hasEnabledSubRules) &&
      matchesSub(event);
    const isExcavation = event.missionType === 'Excavation';
    const isPreferred = preferredSet.has(event.missionType);

    let score =
      (FISSURE_TIER_WEIGHT[tierKey] ?? 0) +
      (FAST_MODE_BASE_WEIGHT[event.missionType] ?? 6) +
      (event.steelPath ? 12 : 4) +
      (event.voidStorm ? -6 : 4);

    let reason: FissureReasonKind = 'fallback_fast';
    let reasonZh = '当前可选快速裂缝';
    let reasonEn = 'Available quick fissure';

    if (prefs.fissureSource === 'subscriptions') {
      score += 50;
      reason = 'subscribed';
      reasonZh = '命中通知订阅规则';
      reasonEn = 'Matches notification subscription';
    } else if (cryoticExcavationActive && isExcavation) {
      score += 120;
      reason = 'cryotic_excavation';
      reasonZh = `毕业装备缺 ${cryotic.deficit.toLocaleString()} 永冻 · 优先挖掘开遗物`;
      reasonEn = `Need ${cryotic.deficit.toLocaleString()} Cryotic · Excavation priority`;
    } else if (matchedSubscription && prefs.boostSubscribedFissures) {
      score += 55;
      reason = 'subscribed';
      reasonZh = '命中通知订阅 · 优先推荐';
      reasonEn = 'Matches subscribed fissure rule';
    } else if (isPreferred) {
      score += 30;
      reason = 'preferred_mode';
      reasonZh = noExcavationAvailable
        ? '当前无挖掘裂缝 · 备选偏好模式'
        : cryoticExcavationActive
          ? '其他偏好快速裂缝'
          : cryotic.known && !cryotic.insufficient
            ? '永冻充裕 · 符合偏好模式'
            : '符合偏好裂缝模式';
      reasonEn = noExcavationAvailable
        ? 'No Excavation up · Preferred fallback'
        : cryoticExcavationActive
          ? 'Other preferred fast mode'
          : cryotic.known && !cryotic.insufficient
            ? 'Cryotic sufficient · Preferred mode'
            : 'Matches preferred mode';
    }

    if (matchedSubscription && prefs.boostSubscribedFissures && reason !== 'subscribed') {
      score += 25;
    }

    const tierLabel = event.tier ? fissureTierLabel(event.tier, en) : '';
    const missionLabel = en
      ? event.missionType
      : (missionZh[event.missionType] ?? event.missionType);
    const diffZh = event.voidStorm
      ? event.steelPath
        ? '钢铁·九重天'
        : '九重天'
      : event.steelPath
        ? '钢铁'
        : '普通';
    const diffEn = event.voidStorm
      ? event.steelPath
        ? 'Steel Path · Railjack'
        : 'Railjack'
      : event.steelPath
        ? 'Steel Path'
        : 'Normal';
    const nodeLabel = localizeNodeName(event.nodeId, event.node, worldNodes, en);

    const todoTemplate: CreateTodoInput = {
      title: en
        ? `${tierLabel} ${missionLabel} (${diffEn}) — ${nodeLabel}`
        : `${tierLabel} ${missionLabel}（${diffZh}）· ${nodeLabel}`,
      notes: en ? reasonEn : reasonZh,
      category: 'relic',
      target: 1,
      resetPolicy: 'none',
      notifyEnabled: false,
      trigger: {
        kind: 'fissure',
        tier: event.tier ?? undefined,
        steelPath: event.steelPath,
        missionType: event.missionType,
      },
    };

    return {
      event,
      tierLabel,
      missionLabel,
      remaining: countdown(event.expiry, now, en),
      score,
      reason,
      reasonZh,
      reasonEn,
      matchedSubscription,
      todoTemplate,
    };
  });

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      Date.parse(b.event.expiry) - Date.parse(a.event.expiry) ||
      a.event.node.localeCompare(b.event.node),
  );

  return {
    strategy:
      prefs.fissureSource === 'subscriptions'
        ? 'subscriptions'
        : cryoticExcavationActive
          ? 'cryotic_excavation'
          : 'preferred_modes',
    cryoticExcavationActive,
    noExcavationAvailable,
    items: scored.slice(0, limit),
  };
}

export type RoutinePeriod = 'daily' | 'weekly';
export type RoutineStatus = 'todo' | 'in_progress' | 'done' | 'unknown';
export type RoutineEvidenceSource = 'inventory' | 'session_log' | 'manual' | 'none';

export type RoutineTask = {
  id: string;
  period: RoutinePeriod;
  titleZh: string;
  titleEn: string;
  summaryZh: string;
  summaryEn: string;
  detailZh?: string;
  detailEn?: string;
  status: RoutineStatus;
  current: number;
  target: number;
  unitLabelZh?: string;
  unitLabelEn?: string;
  source: RoutineEvidenceSource;
  resetAt: string;
  resetKey: string;
  countdownText: string;
  priority: number;
  todoTemplate: CreateTodoInput;
};

export function utcDayKey(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function utcWeekStartMs(now: number): number {
  const d = new Date(now);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const daysSinceMonday = (d.getUTCDay() + 6) % 7;
  return midnight - daysSinceMonday * 86_400_000;
}

export function utcWeekKey(now: number): string {
  return new Date(utcWeekStartMs(now)).toISOString().slice(0, 10);
}

function isInCurrentUtcDay(iso: string | null | undefined, now: number): boolean {
  if (!iso) return false;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) && Math.floor(ts / 86_400_000) === Math.floor(now / 86_400_000);
}

function isInCurrentUtcWeek(iso: string | null | undefined, now: number): boolean {
  if (!iso) return false;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return false;
  const start = utcWeekStartMs(now);
  return ts >= start && ts < start + 7 * 86_400_000;
}

function isInCurrentUtcWeekResetDeadline(iso: string | null | undefined, now: number): boolean {
  if (!iso) return false;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return false;
  const start = utcWeekStartMs(now);
  return ts > start && ts <= start + 7 * 86_400_000 && ts > now;
}

function isInWindow(iso: string | null | undefined, activation: string, expiry: string): boolean {
  if (!iso) return false;
  const ts = Date.parse(iso);
  const start = Date.parse(activation);
  const end = Date.parse(expiry);
  return Number.isFinite(ts) && Number.isFinite(start) && Number.isFinite(end) && ts >= start && ts <= end;
}

function normalizeActivityId(raw: string | null | undefined): string {
  return (raw ?? '').trim().toLowerCase();
}

function activityIdsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeActivityId(a);
  const nb = normalizeActivityId(b);
  return na.length > 0 && na === nb;
}

function completedIdsContain(
  list: readonly string[] | undefined,
  targetId: string | null | undefined,
): boolean {
  const target = normalizeActivityId(targetId);
  if (!target || !list || list.length === 0) return false;
  return list.some(entry => normalizeActivityId(entry) === target);
}

function oidTimestampMs(raw: string | null | undefined): number | null {
  const clean = (raw ?? '').trim();
  if (!/^[0-9a-fA-F]{24}$/.test(clean)) return null;
  const seconds = Number.parseInt(clean.slice(0, 8), 16);
  if (!Number.isFinite(seconds) || seconds < 1_356_998_400 || seconds > 4_102_444_800) return null;
  return seconds * 1000;
}

function isInSortieResetWindow(iso: string | null | undefined, sortieResetMs: number): boolean {
  if (!iso || !Number.isFinite(sortieResetMs)) return false;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) && ts >= sortieResetMs - 86_400_000 && ts <= sortieResetMs;
}

export function evaluateRoutineTasks(options: {
  inventory: RoutineInventoryInput | null | undefined;
  world: WorldStatus | null | undefined;
  syndicates?: readonly SyndicateMeta[];
  sessionActivity?: SessionActivityCompletions | null;
  manualChecks?: ManualRoutineChecks;
  now: number;
  en: boolean;
}): RoutineTask[] {
  const { inventory, world, syndicates = [], sessionActivity, manualChecks = {}, now, en } = options;
  const resets = worldResetTimes(now);
  const dailyResetIso = nextDailyReset(now);
  const weeklyResetIso = new Date(resets.weekly).toISOString();
  const sortieResetIso = world?.sortie?.expiry ?? new Date(resets.sortie).toISOString();
  const archonResetIso = world?.archonHunt?.expiry ?? weeklyResetIso;
  const dayKey = utcDayKey(now);
  const weekKey = utcWeekKey(now);
  const sortieKey = world?.sortie?.id || `sortie-${sortieResetIso.slice(0, 10)}`;
  const archonKey = world?.archonHunt?.id || `archon-${weekKey}`;

  const activity = inventory?.activity ?? null;
  const unlocks = evaluateRoutineUnlocks(inventory);
  const activityCurrentDaily = Boolean(activity && isInCurrentUtcDay(activity.capturedAt, now));
  const activityCurrentWeekly = Boolean(activity && isInCurrentUtcWeek(activity.capturedAt, now));
  const sessionToday = Boolean(sessionActivity && sessionActivity.dayKey === dayKey);

  const tasks: RoutineTask[] = [];
  const manualDone = (id: string, key: string) => manualChecks[id] === key;

  // 1. Daily Sortie
  if (unlocks.tasks.sortie) {
    const id = 'daily:sortie';
    const sortie = world?.sortie ?? null;
    const sortieNodes = sortie?.missions.map(m => m.node) ?? [];
    let stagesDone = 0;
    let source: RoutineEvidenceSource = 'none';
    const sortieIdMatched = Boolean(
      activity &&
        sortie?.id &&
        (completedIdsContain(activity.completedSorties, sortie.id) ||
          activityIdsMatch(activity.lastSortieRewardId, sortie.id)),
    );
    const sortieSnapshotFresh = Boolean(
      activity &&
        (sortieIdMatched ||
          (sortie
            ? isInWindow(activity.capturedAt, sortie.activation, sortie.expiry)
            : isInSortieResetWindow(activity.capturedAt, resets.sortie))),
    );

    if (sortieSnapshotFresh && activity) {
      source = 'inventory';
      const rewardIdContradictsSortie = Boolean(
        sortie?.id &&
          activity.lastSortieRewardId &&
          !activityIdsMatch(activity.lastSortieRewardId, sortie.id),
      );
      if (sortieIdMatched) {
        stagesDone = 3;
      } else {
        for (const p of activity.periodicCompletions ?? []) {
          const inCurrentSortie = sortie
            ? isInWindow(p.completedAt, sortie.activation, sortie.expiry)
            : isInSortieResetWindow(p.completedAt, resets.sortie);
          if (!inCurrentSortie) continue;
          const stageMatch = /^(?:Daily)?Sortie(?:Reward|Mission([123])|Stage([123]))?$/i.exec(p.tag);
          if (stageMatch) {
            const stageNum = Number(stageMatch[1] || stageMatch[2] || 3);
            if (stageNum > stagesDone) stagesDone = Math.min(3, stageNum);
          }
        }
        if (stagesDone < 3 && !rewardIdContradictsSortie) {
          if (sortie && isInWindow(activity.lastSortieRewardAt, sortie.activation, sortie.expiry)) {
            stagesDone = 3;
          } else if (!sortie && isInSortieResetWindow(activity.lastSortieRewardAt, resets.sortie)) {
            stagesDone = 3;
          } else if (!sortie) {
            const recentOidHit = (activity.completedSorties ?? []).some(entry => {
              const ts = oidTimestampMs(entry);
              return ts !== null && ts >= resets.sortie - 86_400_000 && ts <= resets.sortie;
            });
            if (recentOidHit) stagesDone = 3;
          }
        }
        if (stagesDone < 3 && sortie && sortieNodes.length > 0) {
          const completedSet = new Set(activity.completedSorties ?? []);
          const nodeStages = sortieNodes.filter(
            n => completedSet.has(n) || completedSet.has(`${n}_${sortie.id}`),
          ).length;
          if (nodeStages > stagesDone) stagesDone = nodeStages;
        }
      }
    }
    const sessionMatchesSortie = Boolean(
      sessionActivity &&
        sessionActivity.sortieStages.length > 0 &&
        (sessionActivity.sortieKey ? sessionActivity.sortieKey === sortieKey : sessionToday),
    );
    if (stagesDone < 3 && sessionMatchesSortie && sessionActivity) {
      const maxStage = Math.max(...sessionActivity.sortieStages);
      if (maxStage > stagesDone) {
        stagesDone = Math.min(3, maxStage);
        source = 'session_log';
      }
    }
    if (stagesDone < 3 && manualDone(id, sortieKey)) {
      stagesDone = 3;
      source = 'manual';
    }
    const status: RoutineStatus =
      stagesDone >= 3
        ? 'done'
        : stagesDone > 0
          ? 'in_progress'
          : source === 'none'
            ? 'unknown'
            : 'todo';
    const bossLabel = formatBossLabel(sortie?.boss, en);
    const staleHintZh = activity && !sortieSnapshotFresh ? '库存快照已过期，请同步今日数据' : '未同步库存（可手动勾选或开启同步）';
    const staleHintEn = activity && !sortieSnapshotFresh ? 'Inventory snapshot is stale — sync today' : 'Inventory not synced (manual check available)';
    tasks.push({
      id,
      period: 'daily',
      titleZh: '每日突击',
      titleEn: 'Daily Sortie',
      summaryZh:
        status === 'done'
          ? '今日三阶段已全部完成'
          : status === 'unknown'
            ? staleHintZh
            : `进度 ${stagesDone} / 3 阶段`,
      summaryEn:
        status === 'done'
          ? 'All 3 stages completed today'
          : status === 'unknown'
            ? staleHintEn
            : `Progress ${stagesDone} / 3 stages`,
      detailZh: bossLabel ? `当前首领：${bossLabel}` : undefined,
      detailEn: bossLabel ? `Boss: ${bossLabel}` : undefined,
      status,
      current: stagesDone,
      target: 3,
      source,
      resetAt: sortieResetIso,
      resetKey: sortieKey,
      countdownText: countdown(sortieResetIso, now, en),
      priority: 95,
      todoTemplate: {
        title: en ? 'Daily Sortie' : '每日突击',
        notes: bossLabel ? (en ? `Boss: ${bossLabel}` : `首领：${bossLabel}`) : undefined,
        category: 'daily',
        current: stagesDone,
        target: 3,
        completed: status === 'done',
        resetPolicy: 'daily',
        notifyEnabled: false,
        routineKey: id,
        trigger: { kind: 'always' },
      },
    });
  }

  // 2. Daily Syndicate Standing
  {
    const id = 'daily:standing';
    const standing = inventory?.standing ?? null;
    const standingCurrent = Boolean(standing && dailyIsCurrent(standing.capturedAt, now));
    const pools: { key: string; name: string; remaining: number }[] = [];
    let totalPools = 0;
    if (standingCurrent && standing) {
      const metasByKey = new Map<string, SyndicateMeta[]>();
      for (const meta of syndicates) {
        if (!meta.dailyKey) continue;
        const arr = metasByKey.get(meta.dailyKey) ?? [];
        arr.push(meta);
        metasByKey.set(meta.dailyKey, arr);
      }
      const seen = new Set<string>();
      for (const [key, metas] of metasByKey.entries()) {
        seen.add(key);
        const tags = metas.map(m => m.tag);
        if (!isStandingPoolActionable(key, tags, inventory, standing)) continue;
        const rem = dailyRemaining(standing, key, now);
        if (rem === null) continue;
        totalPools += 1;
        if (rem > 0) {
          const isPledge = metas.length > 1 && metas.every(m => m.group === 'pledge');
          pools.push({
            key,
            name: isPledge
              ? en
                ? 'Pledge'
                : '六大集团'
              : en
                ? metas[0].name
                : metas[0].zh || metas[0].name,
            remaining: rem,
          });
        }
      }
      for (const key of Object.keys(standing.dailyRemaining)) {
        if (seen.has(key)) continue;
        if (!isStandingPoolActionable(key, [], inventory, standing)) continue;
        const rem = dailyRemaining(standing, key, now);
        if (rem === null) continue;
        totalPools += 1;
        if (rem > 0) {
          const fallbackLabel = STANDING_KEY_LABELS[key];
          const displayName = fallbackLabel
            ? en
              ? fallbackLabel.en
              : fallbackLabel.zh
            : key.replace(/^DailyAffiliation/, '') || (en ? 'Pledge' : '六大集团');
          pools.push({ key, name: displayName, remaining: rem });
        }
      }
      pools.sort((a, b) => b.remaining - a.remaining);
    }

    const hasStandingData = standingCurrent && totalPools > 0;
    const donePools = Math.max(0, totalPools - pools.length);
    const totalRemaining = pools.reduce((sum, p) => sum + p.remaining, 0);
    let source: RoutineEvidenceSource = hasStandingData ? 'inventory' : 'none';
    let status: RoutineStatus = !hasStandingData
      ? 'unknown'
      : pools.length === 0
        ? 'done'
        : donePools > 0
          ? 'in_progress'
          : 'todo';
    if (status !== 'done' && manualDone(id, dayKey)) {
      status = 'done';
      source = 'manual';
    }
    const preview = pools
      .slice(0, 3)
      .map(p => `${p.name} ${p.remaining.toLocaleString()}`)
      .join(' · ');
    const staleStanding = Boolean(standing && !standingCurrent);

    tasks.push({
      id,
      period: 'daily',
      titleZh: '集团每日声望',
      titleEn: 'Daily Syndicate Standing',
      summaryZh:
        status === 'done'
          ? '今日主要集团声望已刷满'
          : status === 'unknown'
            ? staleStanding
              ? '声望快照来自昨日或更早，请同步今日数据'
              : '等待今日库存同步以读取剩余声望'
            : `${pools.length} 个声望池未满（剩余 ${totalRemaining.toLocaleString()}）`,
      summaryEn:
        status === 'done'
          ? 'Daily standing pools capped'
          : status === 'unknown'
            ? staleStanding
              ? 'Standing snapshot is stale — sync today'
              : 'Sync inventory today to read remaining standing'
            : `${pools.length} pool(s) remaining (${totalRemaining.toLocaleString()} left)`,
      detailZh: preview || undefined,
      detailEn: preview || undefined,
      status,
      current: status === 'done' ? Math.max(1, totalPools) : donePools,
      target: Math.max(1, totalPools),
      source,
      resetAt: dailyResetIso,
      resetKey: dayKey,
      countdownText: countdown(dailyResetIso, now, en),
      priority: 90,
      todoTemplate: {
        title: en ? 'Daily Syndicate Standing' : '集团每日声望',
        notes: preview || undefined,
        category: 'daily',
        current: status === 'done' ? Math.max(1, totalPools) : donePools,
        target: Math.max(1, totalPools),
        completed: status === 'done',
        resetPolicy: 'daily',
        notifyEnabled: false,
        routineKey: id,
        trigger: { kind: 'always' },
      },
    });
  }

  // 3. Steel Path Daily Incursions (5/day)
  if (unlocks.tasks.steelIncursions) {
    const id = 'daily:steel-incursions';
    const tagUnion = new Set<string>();
    let source: RoutineEvidenceSource = 'none';
    if (activityCurrentDaily && activity) {
      source = 'inventory';
      for (const p of activity.periodicCompletions ?? []) {
        if (p.tag.startsWith('HardDaily') && isInCurrentUtcDay(p.completedAt, now)) {
          tagUnion.add(p.tag);
        }
      }
    }
    if (sessionToday && sessionActivity && sessionActivity.hardDailyTags.length > 0) {
      for (const tag of sessionActivity.hardDailyTags) {
        if (tag) tagUnion.add(tag);
      }
      if (source === 'none') source = 'session_log';
    }
    let count = Math.min(5, tagUnion.size);
    if (count < 5 && manualDone(id, dayKey)) {
      count = 5;
      source = 'manual';
    }
    const status: RoutineStatus =
      count >= 5 ? 'done' : count > 0 ? 'in_progress' : source === 'none' ? 'unknown' : 'todo';
    tasks.push({
      id,
      period: 'daily',
      titleZh: '钢铁之路每日入侵',
      titleEn: 'Steel Path Incursions',
      summaryZh:
        status === 'done'
          ? '今日 5 个钢铁入侵已全部完成（+25 钢铁精华）'
          : status === 'unknown'
            ? '未同步今日库存'
            : `已完成 ${count} / 5（每个 +5 钢铁精华）`,
      summaryEn:
        status === 'done'
          ? 'All 5 Steel Path Incursions done (+25 Steel Essence)'
          : status === 'unknown'
            ? 'Not synced today'
            : `${count} / 5 completed (+5 Steel Essence each)`,
      status,
      current: count,
      target: 5,
      source,
      resetAt: dailyResetIso,
      resetKey: dayKey,
      countdownText: countdown(dailyResetIso, now, en),
      priority: 76,
      todoTemplate: {
        title: en ? 'Steel Path Incursions' : '钢铁之路每日入侵',
        category: 'daily',
        current: count,
        target: 5,
        completed: status === 'done',
        resetPolicy: 'daily',
        notifyEnabled: false,
        routineKey: id,
        trigger: { kind: 'always' },
      },
    });
  }

  // 4. Daily Focus Cap
  if (unlocks.tasks.focus) {
    const id = 'daily:focus';
    const mr = inventory?.masteryRank ?? 0;
    const dailyCap = 250_000 + Math.max(0, mr) * 5_000;
    const focusRem = activityCurrentDaily ? activity?.dailyFocusRemaining ?? null : null;
    let source: RoutineEvidenceSource = focusRem !== null ? 'inventory' : 'none';
    let earned = focusRem !== null ? Math.max(0, dailyCap - focusRem) : 0;
    let status: RoutineStatus =
      focusRem === null ? 'unknown' : focusRem === 0 ? 'done' : earned > 0 ? 'in_progress' : 'todo';
    if (status !== 'done' && manualDone(id, dayKey)) {
      status = 'done';
      earned = dailyCap;
      source = 'manual';
    }
    const hasProgress = focusRem !== null;
    tasks.push({
      id,
      period: 'daily',
      titleZh: '每日专精上限',
      titleEn: 'Daily Focus Cap',
      summaryZh:
        status === 'done'
          ? '今日专精已刷满'
          : focusRem !== null
            ? `已刷 ${earned.toLocaleString()} / ${dailyCap.toLocaleString()}（剩余 ${focusRem.toLocaleString()}）`
            : '等待今日库存同步',
      summaryEn:
        status === 'done'
          ? 'Daily Focus cap reached'
          : focusRem !== null
            ? `${earned.toLocaleString()} / ${dailyCap.toLocaleString()} earned (${focusRem.toLocaleString()} left)`
            : 'Sync inventory today',
      status,
      current: hasProgress ? (status === 'done' ? dailyCap : earned) : status === 'done' ? 1 : 0,
      target: hasProgress ? dailyCap : 1,
      source,
      resetAt: dailyResetIso,
      resetKey: dayKey,
      countdownText: countdown(dailyResetIso, now, en),
      priority: 55,
      todoTemplate: {
        title: en ? 'Daily Focus Cap' : '每日专精上限',
        category: 'daily',
        current: status === 'done' ? 1 : 0,
        target: 1,
        completed: status === 'done',
        resetPolicy: 'daily',
        notifyEnabled: false,
        routineKey: id,
        trigger: { kind: 'always' },
      },
    });
  }

  // 4b. Simaris Daily Synthesis (when available in fresh snapshot)
  if (unlocks.tasks.simaris && activityCurrentDaily && activity?.simarisDailyAvailable) {
    const id = 'daily:simaris';
    const simaris = activity.simarisDailyAvailable;
    const done = manualDone(id, dayKey);
    const source: RoutineEvidenceSource = done ? 'manual' : 'inventory';
    const status: RoutineStatus = done ? 'done' : 'todo';
    tasks.push({
      id,
      period: 'daily',
      titleZh: '西玛里斯每日结合仪式',
      titleEn: 'Simaris Daily Synthesis',
      summaryZh: done
        ? '今日结合仪式目标已完成'
        : `需扫描 ${simaris.scansRequired} 次目标（奖励 ${simaris.rewardStanding.toLocaleString()} 声望）`,
      summaryEn: done
        ? 'Daily Synthesis target completed'
        : `${simaris.scansRequired} scan(s) required (+${simaris.rewardStanding.toLocaleString()} standing)`,
      status,
      current: done ? 1 : 0,
      target: 1,
      source,
      resetAt: dailyResetIso,
      resetKey: dayKey,
      countdownText: countdown(dailyResetIso, now, en),
      priority: 60,
      todoTemplate: {
        title: en ? 'Simaris Daily Synthesis' : '西玛里斯每日结合仪式',
        notes: en
          ? `${simaris.scansRequired} scans · +${simaris.rewardStanding.toLocaleString()} standing`
          : `扫描 ${simaris.scansRequired} 次 · 奖励 ${simaris.rewardStanding.toLocaleString()} 声望`,
        category: 'daily',
        current: done ? 1 : 0,
        target: 1,
        completed: done,
        resetPolicy: 'daily',
        notifyEnabled: false,
        routineKey: id,
        trigger: { kind: 'always' },
      },
    });
  }

  // 5. Weekly Netracells / Search Pulses (5/week shared with Deep & Temporal Archimedea)
  if (unlocks.tasks.netracells) {
    const id = 'weekly:netracells';
    let used = 0;
    let source: RoutineEvidenceSource = 'none';
    const archimedeaLabels: string[] = [];
    if (activityCurrentWeekly && activity) {
      source = 'inventory';
      const resetCurrent =
        !activity.entratiVaultResetAt || isInCurrentUtcWeekResetDeadline(activity.entratiVaultResetAt, now);
      const vaultUsed =
        resetCurrent && typeof activity.entratiVaultCount === 'number'
          ? Math.max(0, activity.entratiVaultCount)
          : 0;
      const conquestTags = activity.conquestCompleted ?? [];
      let archimedeaModes = 0;
      if (conquestTags.length > 0) {
        const hasDeep = conquestTags.some(t => /entrati|deep|lab/i.test(t));
        const hasTemporal = conquestTags.some(t => /hex|temporal|1999/i.test(t));
        if (hasDeep) {
          archimedeaModes += 1;
          archimedeaLabels.push(en ? 'Deep Archimedea' : '深层科研');
        }
        if (hasTemporal) {
          archimedeaModes += 1;
          archimedeaLabels.push(en ? 'Temporal Archimedea' : '时光科研');
        }
        if (archimedeaModes === 0) {
          archimedeaModes = 1;
          archimedeaLabels.push(en ? 'Archimedea' : '科研已解锁');
        }
      }
      // entratiVaultCount already includes Archimedea unlocks when present; only fall back to mode count * 2 when vaultUsed is 0.
      used = Math.min(5, vaultUsed > 0 ? vaultUsed : archimedeaModes * 2);
    }
    if (used < 5 && manualDone(id, weekKey)) {
      used = 5;
      source = 'manual';
    }
    const remaining = Math.max(0, 5 - used);
    const status: RoutineStatus =
      used >= 5 ? 'done' : used > 0 ? 'in_progress' : source === 'none' ? 'unknown' : 'todo';
    tasks.push({
      id,
      period: 'weekly',
      titleZh: '衰退室 / 搜索脉冲',
      titleEn: 'Netracells / Search Pulses',
      summaryZh:
        status === 'done'
          ? '本周 5 次搜索脉冲已用完'
          : status === 'unknown'
            ? '本周上限 5 次（与深层/时光科研共用脉冲）'
            : `已用 ${used} / 5，剩余 ${remaining} 次脉冲`,
      summaryEn:
        status === 'done'
          ? 'All 5 weekly Search Pulses used'
          : status === 'unknown'
            ? '5 weekly pulses (shared with Deep / Temporal Archimedea)'
            : `${used} / 5 used (${remaining} pulse(s) left)`,
      detailZh:
        archimedeaLabels.length > 0
          ? `本周科研：${archimedeaLabels.join('、')} · 衰退室 1 脉冲 / 科研解锁 2 脉冲`
          : '衰退室每次消耗 1 脉冲，深层/时光科研解锁各消耗 2 脉冲',
      detailEn:
        archimedeaLabels.length > 0
          ? `Active: ${archimedeaLabels.join(', ')} · Netracell 1 / Archimedea 2 pulses`
          : 'Netracell costs 1 pulse; Deep/Temporal Archimedea unlock costs 2 each',
      status,
      current: used,
      target: 5,
      source,
      resetAt: weeklyResetIso,
      resetKey: weekKey,
      countdownText: countdown(weeklyResetIso, now, en),
      priority: 98,
      todoTemplate: {
        title: en ? 'Netracells / Search Pulses' : '衰退室 / 搜索脉冲',
        notes: en
          ? '5 weekly Search Pulses shared across Netracells & Archimedea'
          : '每周 5 次搜索脉冲（衰退室 + 深层/时光科研共用）',
        category: 'daily',
        current: used,
        target: 5,
        completed: status === 'done',
        resetPolicy: 'weekly',
        notifyEnabled: false,
        routineKey: id,
        trigger: { kind: 'always' },
      },
    });
  }

  // 6. Weekly Archon Hunt
  if (unlocks.tasks.archon) {
    const id = 'weekly:archon';
    const archon = world?.archonHunt ?? null;
    const archonNodes = archon?.missions.map(m => m.node) ?? [];
    let stages = 0;
    let source: RoutineEvidenceSource = 'none';
    const archonIdMatched = Boolean(
      activity &&
        archon?.id &&
        (completedIdsContain(activity.completedLiteSorties, archon.id) ||
          activityIdsMatch(activity.lastLiteSortieRewardId, archon.id) ||
          completedIdsContain(activity.completedSorties, archon.id)),
    );
    const archonSnapshotFresh = Boolean(
      activity &&
        (archonIdMatched ||
          activityCurrentWeekly ||
          (archon && isInWindow(activity.capturedAt, archon.activation, archon.expiry))),
    );
    if (archonSnapshotFresh && activity) {
      source = 'inventory';
      const rewardIdContradictsArchon = Boolean(
        archon?.id &&
          activity.lastLiteSortieRewardId &&
          !activityIdsMatch(activity.lastLiteSortieRewardId, archon.id),
      );
      if (archonIdMatched) {
        stages = 3;
      } else {
        for (const p of activity.periodicCompletions ?? []) {
          const inCurrentArchon = archon
            ? isInWindow(p.completedAt, archon.activation, archon.expiry)
            : isInCurrentUtcWeek(p.completedAt, now);
          if (!inCurrentArchon) continue;
          const archonTagMatch = /^(?:LiteSortie|NarmerSortie|ArchonHunt)(?:Reward|(?:Mission|Stage)?([123]))?$/i.exec(
            p.tag,
          );
          if (archonTagMatch) {
            const stageNum = archonTagMatch[1] ? Number(archonTagMatch[1]) : 3;
            if (stageNum > stages) stages = Math.min(3, stageNum);
          }
        }
        if (stages < 3 && !rewardIdContradictsArchon) {
          if (archon && isInWindow(activity.lastLiteSortieRewardAt, archon.activation, archon.expiry)) {
            stages = 3;
          } else if (!archon && isInCurrentUtcWeek(activity.lastLiteSortieRewardAt, now)) {
            stages = 3;
          } else if (!archon) {
            const weekStart = utcWeekStartMs(now);
            const weekEnd = weekStart + 7 * 86_400_000;
            const recentOidHit = (activity.completedLiteSorties ?? []).some(entry => {
              const ts = oidTimestampMs(entry);
              return ts !== null && ts >= weekStart && ts < weekEnd;
            });
            if (recentOidHit) stages = 3;
          }
        }
        if (stages < 3 && archon && archonNodes.length > 0) {
          const liteSet = new Set(activity.completedLiteSorties ?? []);
          const combinedSet = new Set([
            ...(activity.completedLiteSorties ?? []),
            ...(activity.completedSorties ?? []),
          ]);
          const nodeStages = archonNodes.filter(
            n => liteSet.has(n) || combinedSet.has(`${n}_${archon.id}`),
          ).length;
          if (nodeStages > stages) stages = nodeStages;
          if (
            stages === 0 &&
            !rewardIdContradictsArchon &&
            !activity.lastLiteSortieRewardId &&
            activity.lastLiteSortieRewardAt &&
            isInCurrentUtcWeek(activity.lastLiteSortieRewardAt, now)
          ) {
            stages = 3;
          }
        }
      }
    }
    const sessionThisWeek = Boolean(
      sessionActivity &&
        (sessionActivity.weekKey
          ? sessionActivity.weekKey === weekKey
          : sessionActivity.updatedAt
            ? isInCurrentUtcWeek(sessionActivity.updatedAt, now)
            : sessionToday),
    );
    const archonStageList = sessionActivity?.archonStages ?? [];
    const sessionMatchesArchon = Boolean(
      sessionActivity &&
        archonStageList.length > 0 &&
        (sessionActivity.archonKey ? sessionActivity.archonKey === archonKey : sessionThisWeek),
    );
    if (stages < 3 && sessionMatchesArchon) {
      const maxStage = Math.max(...archonStageList);
      if (maxStage > stages) {
        stages = Math.min(3, maxStage);
        source = 'session_log';
      }
    }
    if (stages < 3 && manualDone(id, archonKey)) {
      stages = 3;
      source = 'manual';
    }
    const status: RoutineStatus =
      stages >= 3 ? 'done' : stages > 0 ? 'in_progress' : source === 'none' ? 'unknown' : 'todo';
    const boss = formatBossLabel(archon?.boss, en);
    const staleArchonHintZh =
      activity && !archonSnapshotFresh ? '库存快照已过期，请同步本周数据' : '本周执刑官源力石奖励';
    const staleArchonHintEn =
      activity && !archonSnapshotFresh ? 'Inventory snapshot is stale — sync this week' : 'Weekly Archon Shard reward';
    tasks.push({
      id,
      period: 'weekly',
      titleZh: '执刑官猎杀',
      titleEn: 'Archon Hunt',
      summaryZh:
        status === 'done'
          ? '本周执刑官猎杀已完成'
          : status === 'unknown'
            ? staleArchonHintZh
            : `进度 ${stages} / 3 阶段`,
      summaryEn:
        status === 'done'
          ? 'Weekly Archon Hunt completed'
          : status === 'unknown'
            ? staleArchonHintEn
            : `Progress ${stages} / 3 stages`,
      detailZh: boss ? `本周目标：${boss}` : undefined,
      detailEn: boss ? `Target: ${boss}` : undefined,
      status,
      current: stages,
      target: 3,
      source,
      resetAt: archonResetIso,
      resetKey: archonKey,
      countdownText: countdown(archonResetIso, now, en),
      priority: 94,
      todoTemplate: {
        title: en ? 'Archon Hunt' : '执刑官猎杀',
        notes: boss ? (en ? `Target: ${boss}` : `执刑官：${boss}`) : undefined,
        category: 'daily',
        current: stages,
        target: 3,
        completed: status === 'done',
        resetPolicy: 'weekly',
        notifyEnabled: false,
        routineKey: id,
        trigger: { kind: 'always' },
      },
    });
  }

  // 7. Weekly Circuit (Duviri Endless XP)
  if (unlocks.tasks.circuit) {
    const id = 'weekly:circuit';
    const progress = evaluateCircuitTrackProgress(activity, unlocks, now);
    let source: RoutineEvidenceSource;
    let current: number;
    let target: number;
    let status: RoutineStatus;
    let summaryZh: string;
    let summaryEn: string;
    let trackSummary: string;

    if (!progress.steelPathUnlocked) {
      target = progress.normal.tierCount;
      current = Math.min(progress.normal.completedTiers, target);
      source = activityCurrentWeekly || progress.normal.known ? 'inventory' : 'none';
      if (current < target && manualDone(id, weekKey)) {
        current = target;
        source = 'manual';
      }
      status =
        current >= target
          ? 'done'
          : current > 0
            ? 'in_progress'
            : source === 'none'
              ? 'unknown'
              : 'todo';
      trackSummary = progress.normal.known
        ? `${en ? 'Normal' : '普通'} ${progress.normal.completedTiers}/${target}`
        : '';
      summaryZh =
        status === 'done'
          ? `本周普通回廊（${current}/${target}）已完成`
          : trackSummary || (status === 'unknown' ? '每周普通回廊战甲轮换' : '本周尚未开始（0 / 10 级）');
      summaryEn =
        status === 'done'
          ? `Weekly Normal Circuit (${current}/${target}) completed`
          : trackSummary || (status === 'unknown' ? 'Weekly Normal Circuit rotation' : 'Not started this week (0 / 10)');
    } else {
      const activeTracks: { labelZh: string; labelEn: string; state: CircuitTrackState }[] = [];
      if (progress.normal.known) {
        activeTracks.push({ labelZh: '普通', labelEn: 'Normal', state: progress.normal });
      }
      activeTracks.push({ labelZh: '钢铁', labelEn: 'Steel Path', state: progress.steelPath });
      target = activeTracks.reduce((sum, track) => sum + track.state.tierCount, 0);
      current = activeTracks.reduce(
        (sum, track) => sum + Math.min(track.state.completedTiers, track.state.tierCount),
        0,
      );
      const anyTrackKnown = progress.normal.known || progress.steelPath.known;
      source = activityCurrentWeekly || anyTrackKnown ? 'inventory' : 'none';
      let done =
        progress.steelPath.known &&
        progress.steelPath.completed &&
        (!progress.normal.known || progress.normal.completed);
      if (!done && manualDone(id, weekKey)) {
        current = target;
        done = true;
        source = 'manual';
      }
      status = done
        ? 'done'
        : current > 0
          ? 'in_progress'
          : source === 'none'
            ? 'unknown'
            : 'todo';
      trackSummary = activeTracks
        .map(track => `${en ? track.labelEn : track.labelZh} ${track.state.completedTiers}/${track.state.tierCount}`)
        .join(' · ');
      summaryZh =
        status === 'done'
          ? '本周回廊奖励等级已完成'
          : trackSummary || (status === 'unknown' ? '每周战甲 / 灵化之源轮换' : '本周尚未开始（0 / 10 级）');
      summaryEn =
        status === 'done'
          ? 'Weekly Circuit reward track completed'
          : trackSummary || (status === 'unknown' ? 'Weekly Warframe / Incarnon rotation' : 'Not started this week (0 / 10)');
    }

    tasks.push({
      id,
      period: 'weekly',
      titleZh: '双衍王境无尽回廊',
      titleEn: 'Duviri Circuit',
      summaryZh,
      summaryEn,
      status,
      current,
      target,
      source,
      resetAt: weeklyResetIso,
      resetKey: weekKey,
      countdownText: countdown(weeklyResetIso, now, en),
      priority: 86,
      todoTemplate: {
        title: en ? 'Duviri Circuit' : '双衍王境无尽回廊',
        notes: trackSummary || undefined,
        category: 'daily',
        current,
        target,
        completed: status === 'done',
        resetPolicy: 'weekly',
        notifyEnabled: false,
        routineKey: id,
        trigger: { kind: 'always' },
      },
    });
  }

  // 8. Weekly Maroo's Ayatan Treasure Hunt
  if (unlocks.tasks.maroo) {
    const id = 'weekly:maroo';
    let done = false;
    let source: RoutineEvidenceSource = 'none';
    if (activityCurrentWeekly && activity) {
      source = 'inventory';
      done = (activity.periodicCompletions ?? []).some(
        p => p.tag.startsWith('TreasureHunt') && isInCurrentUtcWeek(p.completedAt, now),
      );
    }
    if (!done && manualDone(id, weekKey)) {
      done = true;
      source = 'manual';
    }
    const status: RoutineStatus = done ? 'done' : source === 'none' ? 'unknown' : 'todo';
    tasks.push({
      id,
      period: 'weekly',
      titleZh: '玛古阿耶檀识寻宝',
      titleEn: "Maroo's Ayatan Hunt",
      summaryZh: done ? '本周阿耶檀识塑像已领取' : '每周 1 次免费阿耶檀识塑像',
      summaryEn: done ? 'Weekly Ayatan Sculpture claimed' : '1 free Ayatan Sculpture per week',
      status,
      current: done ? 1 : 0,
      target: 1,
      source,
      resetAt: weeklyResetIso,
      resetKey: weekKey,
      countdownText: countdown(weeklyResetIso, now, en),
      priority: 62,
      todoTemplate: {
        title: en ? "Maroo's Ayatan Hunt" : '玛古阿耶檀识寻宝',
        category: 'daily',
        current: done ? 1 : 0,
        target: 1,
        completed: done,
        resetPolicy: 'weekly',
        notifyEnabled: false,
        routineKey: id,
        trigger: { kind: 'always' },
      },
    });
  }

  // 9. Weekly 1999 Calendar
  if (unlocks.tasks.calendar) {
    const id = 'weekly:calendar';
    let source: RoutineEvidenceSource = 'none';
    let done = false;
    let inProgress = false;
    let progressNoteZh: string | undefined;
    let progressNoteEn: string | undefined;
    if (activityCurrentWeekly && activity && activity.calendarSeason) {
      source = 'inventory';
      const dayIdx = activity.calendarCompletedDay ?? -1;
      const chIdx = activity.calendarCompletedChallengeDay ?? -1;
      done = dayIdx >= 90;
      inProgress = !done && dayIdx >= 0;
      progressNoteZh =
        dayIdx >= 0
          ? `本季日历已推进至第 ${dayIdx + 1} 天${chIdx >= 0 ? `（挑战已过第 ${chIdx + 1} 天）` : ''}`
          : '本季日历尚未推进';
      progressNoteEn =
        dayIdx >= 0
          ? `Season calendar day ${dayIdx + 1}${chIdx >= 0 ? ` (challenge day ${chIdx + 1})` : ''}`
          : 'Not started this season';
    }
    if (!done && manualDone(id, weekKey)) {
      done = true;
      inProgress = false;
      source = 'manual';
    }
    const status: RoutineStatus = done
      ? 'done'
      : inProgress
        ? 'in_progress'
        : source === 'none'
          ? 'unknown'
          : 'todo';
    tasks.push({
      id,
      period: 'weekly',
      titleZh: '1999 季节日历',
      titleEn: '1999 Calendar',
      summaryZh: done ? '本季日历目标已完成' : progressNoteZh ?? '霍瓦尼亚季节日历奖励与增益',
      summaryEn: done ? 'Season Calendar completed' : progressNoteEn ?? 'Höllvania season calendar rewards',
      status,
      current: done ? 1 : 0,
      target: 1,
      source,
      resetAt: weeklyResetIso,
      resetKey: weekKey,
      countdownText: countdown(weeklyResetIso, now, en),
      priority: 74,
      todoTemplate: {
        title: en ? '1999 Calendar' : '1999 季节日历',
        category: 'daily',
        current: done ? 1 : 0,
        target: 1,
        completed: done,
        resetPolicy: 'weekly',
        notifyEnabled: false,
        routineKey: id,
        trigger: { kind: 'always' },
      },
    });
  }

  // 10. Weekly Nightwave Acts
  if (world?.nightwave && world.nightwave.activeChallenges.length > 0) {
    const id = 'weekly:nightwave';
    const activeActs = world.nightwave.activeChallenges.filter(
      c => Date.parse(c.activation) <= now && Date.parse(c.expiry) > now,
    );
    const weeklyActs = activeActs.filter(c => !c.daily && !/\/daily\//i.test(c.challenge));
    if (weeklyActs.length > 0) {
      const completedSet = new Set(activity?.completedSeasonChallenges ?? []);
      const completedIdSet = new Set(
        (activity?.completedSeasonChallengeIds ?? [])
          .map(entry => normalizeActivityId(entry))
          .filter(Boolean),
      );
      const useInstanceIds = completedIdSet.size > 0;
      let completedCount = 0;
      let source: RoutineEvidenceSource = 'none';
      if (activityCurrentWeekly && activity) {
        source = 'inventory';
        completedCount = weeklyActs.filter(c => {
          const normId = normalizeActivityId(c.id);
          if (useInstanceIds) {
            return Boolean(normId && completedIdSet.has(normId));
          }
          if (/\/daily\//i.test(c.challenge)) return false;
          const leaf = c.challenge.split('/').at(-1) ?? c.challenge;
          return completedSet.has(c.challenge) || completedSet.has(leaf);
        }).length;
      }
      const target = weeklyActs.length;
      if (completedCount < target && manualDone(id, weekKey)) {
        completedCount = target;
        source = 'manual';
      }
      const status: RoutineStatus =
        completedCount >= target
          ? 'done'
          : completedCount > 0
            ? 'in_progress'
            : source === 'none'
              ? 'unknown'
              : 'todo';
      tasks.push({
        id,
        period: 'weekly',
        titleZh: '午夜电波周常行动',
        titleEn: 'Nightwave Weekly Acts',
        summaryZh:
          status === 'done'
            ? '本周电波行动已全部完成'
            : status === 'unknown'
              ? `本周共 ${target} 项电波行动（待同步本周数据）`
              : `已完成 ${completedCount} / ${target} 项`,
        summaryEn:
          status === 'done'
            ? 'All weekly Nightwave acts done'
            : status === 'unknown'
              ? `${target} active weekly acts (sync this week)`
              : `${completedCount} / ${target} acts completed`,
        status,
        current: completedCount,
        target,
        source,
        resetAt: weeklyResetIso,
        resetKey: weekKey,
        countdownText: countdown(weeklyResetIso, now, en),
        priority: 68,
        todoTemplate: {
          title: en ? 'Nightwave Weekly Acts' : '午夜电波周常行动',
          category: 'daily',
          current: completedCount,
          target,
          completed: status === 'done',
          resetPolicy: 'weekly',
          notifyEnabled: false,
          routineKey: id,
          trigger: { kind: 'always' },
        },
      });
    }
  }

  // 11. Weekly Vendor Exchanges (Teshin / Bird 3 / Iron Wake / Yonta)
  if (unlocks.tasks.vendors) {
    const id = 'weekly:vendors';
    const unlockedVendorSet = new Set<WeeklyVendorId>(unlocks.vendors);
    const activeMatchers = WEEKLY_VENDOR_MATCHERS.filter(m => unlockedVendorSet.has(m.id));
    const totalVendors = activeMatchers.length;
    const purchases = activityCurrentWeekly ? (activity?.recentVendorPurchases ?? []) : [];
    const activePurchases = purchases.filter(p => !p.expiry || Date.parse(p.expiry) > now);
    const matchedVendorIds = new Set<WeeklyVendorId>();
    for (const p of activePurchases) {
      const key = `${p.vendorType} ${p.itemId}`;
      for (const matcher of activeMatchers) {
        if (matcher.pattern.test(key)) {
          matchedVendorIds.add(matcher.id);
        }
      }
    }
    const matchedVendorNames = activeMatchers
      .filter(m => matchedVendorIds.has(m.id))
      .map(m => (en ? m.en : m.zh));
    const activeVendorCount = matchedVendorIds.size;
    let source: RoutineEvidenceSource = activityCurrentWeekly ? 'inventory' : 'none';
    const done = manualDone(id, weekKey);
    if (done) source = 'manual';
    const status: RoutineStatus = done
      ? 'done'
      : activeVendorCount > 0
        ? 'in_progress'
        : source === 'none'
          ? 'unknown'
          : 'todo';
    const defaultSummaryZh = activeMatchers.map(m => m.summaryZh).join(' · ');
    const defaultSummaryEn = activeMatchers.map(m => m.summaryEn).join(' · ');
    const vendorNamesNote = activeMatchers.map(m => (en ? m.en : m.zh)).join(' · ');
    tasks.push({
      id,
      period: 'weekly',
      titleZh: '周常限购兑换',
      titleEn: 'Weekly Vendor Exchanges',
      summaryZh: done
        ? '本周限购兑换已确认完成'
        : activeVendorCount > 0
          ? `本周已兑换：${matchedVendorNames.join('、')}（${activeVendorCount} / ${totalVendors}）`
          : defaultSummaryZh,
      summaryEn: done
        ? 'Weekly vendor exchanges marked done'
        : activeVendorCount > 0
          ? `Purchased: ${matchedVendorNames.join(', ')} (${activeVendorCount} / ${totalVendors})`
          : defaultSummaryEn,
      status,
      current: done ? totalVendors : activeVendorCount,
      target: activeVendorCount > 0 || done ? totalVendors : 1,
      source,
      resetAt: weeklyResetIso,
      resetKey: weekKey,
      countdownText: countdown(weeklyResetIso, now, en),
      priority: 72,
      todoTemplate: {
        title: en ? 'Weekly Vendor Exchanges' : '周常限购兑换',
        notes: vendorNamesNote,
        category: 'daily',
        current: done ? 1 : 0,
        target: 1,
        completed: done,
        resetPolicy: 'weekly',
        notifyEnabled: false,
        routineKey: id,
        trigger: { kind: 'always' },
      },
    });
  }

  return tasks;
}

export type TodayQuickAction = {
  id: string;
  kind: 'routine' | 'fissure' | 'arbitration' | 'reward';
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  badgeZh: string;
  badgeEn: string;
  todoTemplate: CreateTodoInput;
};

export type TodayRecommendation = {
  headlineZh: string;
  headlineEn: string;
  unlocks: RoutineUnlockState;
  cryotic: CryoticNeedSummary;
  fissures: FissureRecommendationResult;
  tasks: RoutineTask[];
  unfinishedDailyCount: number;
  unfinishedWeeklyCount: number;
  quickActions: TodayQuickAction[];
};

export function buildTodayRecommendation(options: {
  inventory: RoutineInventoryInput | null | undefined;
  catalog: readonly RoutineCatalogItem[];
  world: WorldStatus | null | undefined;
  syndicates?: readonly SyndicateMeta[];
  worldNodes?: RoutineWorldNodeMap;
  prefs: RoutineAdvisorPreferences;
  sessionActivity?: SessionActivityCompletions | null;
  manualChecks?: ManualRoutineChecks;
  now: number;
  en: boolean;
}): TodayRecommendation {
  const { inventory, catalog, world, syndicates, worldNodes, prefs, sessionActivity, manualChecks, now, en } = options;
  const unlocks = evaluateRoutineUnlocks(inventory);
  const cryotic = computeCryoticNeed(catalog, inventory);
  const fissures = recommendFissures({
    world,
    prefs,
    cryotic,
    worldNodes,
    now,
    en,
    limit: 6,
    steelPathUnlocked: unlocks.steelPathUnlocked,
  });
  const tasks = evaluateRoutineTasks({
    inventory,
    world,
    syndicates,
    sessionActivity,
    manualChecks,
    now,
    en,
  });

  const unfinishedDaily = tasks
    .filter(t => t.period === 'daily' && t.status !== 'done')
    .sort((a, b) => b.priority - a.priority);
  const unfinishedWeekly = tasks
    .filter(t => t.period === 'weekly' && t.status !== 'done')
    .sort((a, b) => b.priority - a.priority);

  const highValueReward = (world?.rewardMissions ?? []).find(
    m =>
      activeReward(m, now) &&
      m.rewards.some(r => r.category === 'catalyst' || r.category === 'reactor' || r.category === 'exilus'),
  );
  const liveHighArby = (world?.arbitrations ?? []).find(e => active(e, now) && highValue(e));

  const partsZh: string[] = [];
  const partsEn: string[] = [];
  const pushClause = (zhText: string, enText: string) => {
    if (partsZh.length >= 3) return;
    partsZh.push(zhText);
    partsEn.push(enText);
  };

  if (highValueReward) {
    const rewardNodeZh = localizeNodeName(highValueReward.nodeId, highValueReward.node, worldNodes, false);
    const rewardNodeEn = localizeNodeName(highValueReward.nodeId, highValueReward.node, worldNodes, true);
    pushClause(`先拿高价值奖励（${rewardNodeZh}）`, `Grab the high-value reward at ${rewardNodeEn}`);
  } else if (liveHighArby) {
    const arbyNodeZh = localizeNodeName(liveHighArby.nodeId, liveHighArby.node, worldNodes, false);
    const arbyNodeEn = localizeNodeName(liveHighArby.nodeId, liveHighArby.node, worldNodes, true);
    pushClause(`刷当前 ${liveHighArby.rating} 级仲裁（${arbyNodeZh}）`, `Run ${liveHighArby.rating}-tier Arbitration (${arbyNodeEn})`);
  }

  if (prefs.includeDailyInSummary && unfinishedDaily.length > 0) {
    const topDailyZh = unfinishedDaily.slice(0, 2).map(t => t.titleZh).join('、');
    const topDailyEn = unfinishedDaily.slice(0, 2).map(t => t.titleEn).join(' & ');
    pushClause(`清日常（${topDailyZh}）`, `Clear dailies (${topDailyEn})`);
  }

  const topFissure = fissures.items[0];
  const topFissureTierZh = topFissure
    ? (topFissure.event.tier ? fissureTierLabel(topFissure.event.tier, false) : '裂缝')
    : '';
  const topFissureTierEn = topFissure
    ? (topFissure.event.tier ? fissureTierLabel(topFissure.event.tier, true) : 'Fissure')
    : '';
  const topFissureMissionZh = topFissure
    ? (missionZh[topFissure.event.missionType] ?? topFissure.event.missionType)
    : '';
  const topFissureMissionEn = topFissure ? topFissure.event.missionType : '';
  if (topFissure) {
    const fNodeZh = localizeNodeName(topFissure.event.nodeId, topFissure.event.node, worldNodes, false);
    const fNodeEn = localizeNodeName(topFissure.event.nodeId, topFissure.event.node, worldNodes, true);
    const diffZh = topFissure.event.voidStorm
      ? topFissure.event.steelPath
        ? '钢铁·九重天'
        : '九重天'
      : topFissure.event.steelPath
        ? '钢铁'
        : '普通';
    const diffEn = topFissure.event.voidStorm
      ? topFissure.event.steelPath
        ? 'SP Railjack'
        : 'Railjack'
      : topFissure.event.steelPath
        ? 'Steel Path'
        : 'Normal';
    if (fissures.cryoticExcavationActive && topFissure.reason === 'cryotic_excavation') {
      pushClause(
        `毕业缺 ${cryotic.deficit.toLocaleString()} 永冻，优先刷${topFissureTierZh}${topFissureMissionZh}（${diffZh}·${fNodeZh}）`,
        `Farm ${topFissureTierEn} ${topFissureMissionEn} (${diffEn} · ${fNodeEn}) for ${cryotic.deficit.toLocaleString()} Cryotic`,
      );
    } else if (fissures.cryoticExcavationActive && fissures.noExcavationAvailable) {
      pushClause(
        `缺 ${cryotic.deficit.toLocaleString()} 永冻（暂无挖掘），先开${topFissureTierZh}${topFissureMissionZh}（${diffZh}）`,
        `No Excavation for ${cryotic.deficit.toLocaleString()} Cryotic — run ${topFissureTierEn} ${topFissureMissionEn} (${diffEn})`,
      );
    } else {
      pushClause(
        `推荐开核桃：${topFissureTierZh}${topFissureMissionZh}（${diffZh}·${fNodeZh}）`,
        `Crack ${topFissureTierEn} ${topFissureMissionEn} (${diffEn} · ${fNodeEn})`,
      );
    }
  }

  if (prefs.includeWeeklyInSummary && unfinishedWeekly.length > 0 && partsZh.length < 3) {
    const topWeekly = unfinishedWeekly[0];
    pushClause(
      `周常优先「${topWeekly.titleZh}」等 ${unfinishedWeekly.length} 项`,
      `Finish ${unfinishedWeekly.length} weekly task(s) (start with ${topWeekly.titleEn})`,
    );
  }

  const allDone = unfinishedDaily.length === 0 && unfinishedWeekly.length === 0;
  const allUnknown = tasks.length > 0 && tasks.every(t => t.status === 'unknown');
  const summaryHidden = !prefs.includeDailyInSummary && !prefs.includeWeeklyInSummary;

  let headlineZh: string;
  let headlineEn: string;
  if (partsZh.length > 0) {
    headlineZh = `今日建议：${partsZh.join('；')}。`;
    headlineEn = `Today's plan: ${partsEn.join('; ')}.`;
  } else if (allDone) {
    if (cryotic.insufficient) {
      headlineZh = `日常与周常已清完；毕业装备仍缺 ${cryotic.deficit.toLocaleString()} 永冻，可调整裂缝偏好或等待挖掘裂缝。`;
      headlineEn = `Dailies & weeklies done; still need ${cryotic.deficit.toLocaleString()} Cryotic — adjust fissure filters or wait for Excavation.`;
    } else {
      headlineZh = '今日核心日常与周常都已清完，指挥官可以自由刷图或整理交易！';
      headlineEn = 'All tracked daily and weekly routines are complete — free to farm or trade!';
    }
  } else if (allUnknown) {
    headlineZh = `尚未同步今日库存（${unfinishedDaily.length} 项日常、${unfinishedWeekly.length} 项周常待确认），请同步游戏数据或手动打卡。`;
    headlineEn = `Inventory not synced today (${unfinishedDaily.length} daily, ${unfinishedWeekly.length} weekly unverified) — sync game data or check off manually.`;
  } else if (summaryHidden) {
    headlineZh = `已关闭日常/周常汇总开关；当前仍有 ${unfinishedDaily.length} 项日常与 ${unfinishedWeekly.length} 项周常未完成。`;
    headlineEn = `Daily & weekly summary toggles are off; ${unfinishedDaily.length} daily and ${unfinishedWeekly.length} weekly task(s) remain.`;
  } else {
    headlineZh = `仍有 ${unfinishedDaily.length} 项日常与 ${unfinishedWeekly.length} 项周常未完成；当前裂缝筛选暂无匹配项。`;
    headlineEn = `${unfinishedDaily.length} daily and ${unfinishedWeekly.length} weekly task(s) remain; no active fissures match your filters.`;
  }

  const quickActions: TodayQuickAction[] = [];
  if (topFissure) {
    const fNodeZh = localizeNodeName(topFissure.event.nodeId, topFissure.event.node, worldNodes, false);
    const fNodeEn = localizeNodeName(topFissure.event.nodeId, topFissure.event.node, worldNodes, true);
    const diffZh = topFissure.event.voidStorm
      ? topFissure.event.steelPath
        ? '钢铁·九重天'
        : '九重天'
      : topFissure.event.steelPath
        ? '钢铁'
        : '普通';
    const diffEn = topFissure.event.voidStorm
      ? topFissure.event.steelPath
        ? 'SP Railjack'
        : 'Railjack'
      : topFissure.event.steelPath
        ? 'Steel Path'
        : 'Normal';
    quickActions.push({
      id: `fissure:${topFissure.event.id}`,
      kind: 'fissure',
      titleZh: `${topFissureTierZh} ${topFissureMissionZh}（${diffZh}）`,
      titleEn: `${topFissureTierEn} ${topFissureMissionEn} (${diffEn})`,
      subtitleZh: `${fNodeZh} · ${topFissure.reasonZh}`,
      subtitleEn: `${fNodeEn} · ${topFissure.reasonEn}`,
      badgeZh: topFissure.reason === 'cryotic_excavation' ? '缺永冻优先' : topFissure.matchedSubscription ? '已订阅' : '推荐裂缝',
      badgeEn: topFissure.reason === 'cryotic_excavation' ? 'Cryotic' : topFissure.matchedSubscription ? 'Subscribed' : 'Fissure',
      todoTemplate: topFissure.todoTemplate,
    });
  }
  for (const task of [...unfinishedDaily.slice(0, 2), ...unfinishedWeekly.slice(0, 2)]) {
    quickActions.push({
      id: task.id,
      kind: 'routine',
      titleZh: task.titleZh,
      titleEn: task.titleEn,
      subtitleZh: task.summaryZh,
      subtitleEn: task.summaryEn,
      badgeZh: task.period === 'daily' ? '每日未做' : '每周未做',
      badgeEn: task.period === 'daily' ? 'Daily' : 'Weekly',
      todoTemplate: task.todoTemplate,
    });
  }

  return {
    headlineZh,
    headlineEn,
    unlocks,
    cryotic,
    fissures,
    tasks,
    unfinishedDailyCount: unfinishedDaily.length,
    unfinishedWeeklyCount: unfinishedWeekly.length,
    quickActions: quickActions.slice(0, 5),
  };
}
