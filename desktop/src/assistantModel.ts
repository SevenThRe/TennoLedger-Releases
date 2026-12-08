import type { AppCapabilitiesHooks } from './assistant/appCapabilitiesModel.ts';
import {
  queryAssistantData,
  runAssistantPlanner,
  type AyaExchangePlanResult,
  type BaroValuePlanResult,
  type MiningPlanSummaryResult,
  type ModsEndoPlanResult,
  type PlannerDomain,
  type QueryDataDataset,
  type QueryDataInput,
  type QueryDataResult,
  type QueryDataWhere,
  type RunPlannerGoalInput,
  type RunPlannerInput,
  type RunPlannerResult,
} from './assistantDataModel.ts';
import type { ShardFrame } from './archonModel.ts';
import type { PlannerMod } from './modPlannerModel.ts';
import type { DemandCatalog } from './resourceDemand.ts';
import type { Riven, RivenCatalog, Auction } from './rivenModel.ts';
import type { VendorItem } from './vendorCatalogModel.ts';
import type { PendingRecipeEntry } from './pendingFoundryModel.ts';
import type { VendorSnapshot } from './vendorModel.ts';
import {
  arbitrationFactionZh,
  arbitrationPreferences,
  arbitrationSummary,
  blankArbitrationPreferences,
  duviriCycle,
} from './arbitrationModel.ts';
import {
  analyzeMyOrders,
  buildMarketOrderActionPlan,
  MAX_MARKET_PLAN_OPS,
  MAX_UNDERCUT_CHECKS,
  resolveWfmItem,
  summarizeMarketBook,
  type AssistantMarketProvider,
  type MarketBookSummary,
  type MarketOrderActionPlan,
  type MarketOrderOperationKind,
  type MyOrdersAnalysis,
  type RawMarketOrderOperationInput,
  type WfmItemRecord,
  type WfmOrderRecord,
  type WfmSessionInfo,
} from './assistantMarketModel.ts';
import {
  BOUNTY_SYNDICATE_ORDER,
  isBountyActive,
} from './bountyModel.ts';
import {
  circuitWarframeStatus,
  installedCircuitIncarnon,
} from './circuitStatus.ts';
import { buildParentIndex } from './craftingUpstreamModel.ts';
import {
  buildFarmRoutes,
  resolveOwnedCount,
  type FarmCatalogItem,
  type FarmGoalInput,
  type FarmInventoryInput,
  type FarmSourceKind,
} from './farmRoutesModel.ts';
import { itemName } from './itemNames.ts';
import {
  inventorySetState,
  type InventorySet,
  type InventorySetSnapshot,
} from './inventorySetsModel.ts';
import {
  orderOwned,
  orderQuoteKey,
} from './marketModel.ts';
import { defaultMarketExtras } from './marketSpecial.ts';
import {
  candidates as masteryCandidates,
  progress as masteryProgress,
  recommend as masteryRecommend,
  summary as masterySummary,
  type MasteryAccount,
  type MasteryItem,
  type MasterySnapshot,
  type PlayerProfile,
  type Sources,
} from './masteryModel.ts';
import {
  navigationChildren,
  navigationLabels,
} from './navigationModel.ts';
import {
  mergeRelicAliases,
  relicOwned,
} from './relicAliases.ts';
import {
  expectedBest,
  rewardParentState,
} from './relicExtrasModel.ts';
import {
  groupRelics,
  type Inventory as RelicInventory,
  type Relic,
} from './relicModel.ts';
import { relicDucatValues } from './relicOverviewModel.ts';
import {
  recommendationRows,
  type RecommendationRow,
} from './relicRecommendationsModel.ts';
import { planResources, type ResourceGoal, type ResourceRecipe } from './resourcePlan.ts';
import { inventoryEstimate } from './saleValuation.ts';
import { evaluateItemLiquidity, isIlliquidAssessment } from './marketLiquidityModel.ts';
import { searchText } from './searchText.ts';
import {
  dailyIsCurrent,
  dailyRemaining,
  nextDailyReset,
  type StandingSnapshot,
  type SyndicateMeta,
} from './standingModel.ts';
import {
  buildTodayRecommendation,
  defaultRoutineAdvisorPreferences,
  evaluateCircuitTrackProgress,
  evaluateRoutineUnlocks,
  isStandingPoolActionable,
  type ActivityProgressSnapshot,
  type RoutineAdvisorPreferences,
  type RoutineInventoryInput,
} from './routineModel.ts';
import {
  applyTodoScheduledResets,
  createTodoItem,
  evaluateTodoAvailability,
  moveTodoToIndex,
  normalizeTodoPriorities,
  sanitizeTodoTrigger,
  sortTodosForHud,
  stepTodoProgress,
  toggleTodoComplete,
  TODO_CATEGORIES,
  TODO_CYCLE_IDS,
  TODO_RESET_POLICIES,
  type TodoCategory,
  type TodoEvaluation,
  type TodoItem,
  type TodoResetPolicy,
  type TodoTrigger,
} from './todoModel.ts';
import {
  isComponentOrBlueprint,
  isSupportedWikiUrl,
  resolveWikiLinks,
  resolveWikiParent,
  resolveWikiTarget,
  validateWikiUrl,
  type ResolvedWikiLink,
  type WikiCatalogItem,
  type WikiLanguage,
} from './wiki.ts';
import {
  active,
  activeReward,
  countdown,
  fissureTierLabel,
  highValue,
  missionZh,
  rewardDisplayName,
  stateZh,
  type WorldEvent,
  type WorldStatus,
} from './worldModel.ts';

export type AssistantCatalogRecipe = {
  output: number;
  credits?: number;
  seconds?: number;
  parts: { itemId: string; quantity: number; reusable?: boolean }[];
};

export type AssistantCatalogItem = {
  id: string;
  name: string;
  zh?: string;
  category?: string;
  prime?: boolean;
  masteryReq?: number;
  maxRank?: number;
  xpPerRank?: number;
  vaulted?: boolean | null;
  image?: string;
  imageUrl?: string;
  recipe?: AssistantCatalogRecipe;
  displayParts?: readonly { itemId: string; quantity: number }[];
  detail?: { wiki?: string };
  mod?: {
    rarity?: string;
    polarity?: string;
    baseDrain?: number;
    fusionLimit?: number;
    compatName?: string;
    type?: string;
    cardImage?: string;
    isExilus?: boolean;
    isAugment?: boolean;
    isPrime?: boolean;
    levelStats?: readonly { stats?: readonly string[] }[];
    levelStatsZh?: readonly { stats?: readonly string[] }[];
  };
  arcane?: {
    rarity?: string;
    maximumRank?: number;
    category?: string;
    levelStats?: readonly { stats?: readonly string[] }[];
    levelStatsZh?: readonly { stats?: readonly string[] }[];
  };
};

export type AssistantItemDetail = {
  description?: string;
  passive?: string;
  abilities?: readonly { name: string; description: string }[];
  wiki?: string;
  stats?: Readonly<Record<string, number>>;
  drops?: readonly { location: string; chance: number; type?: string; rarity?: string }[];
  components?: readonly string[];
};

export type AssistantInventorySetPart = {
  itemId: string;
  quantity: number;
  slug?: string;
  ducats?: number | null;
  countPolicy?: 'count' | 'unranked-instance';
  name?: string | null;
};

export type AssistantInventorySet = {
  id: string;
  slug?: string;
  parentId?: string | null;
  name?: string;
  zh?: string;
  parts: readonly AssistantInventorySetPart[] | null;
  unverifiedReason?: string | null;
};

export type AssistantLedgerTrade = {
  id: string;
  ts: string;
  itemId: string;
  name: string;
  side: 'purchase' | 'sale';
  quantity: number;
  platinum: number;
  partner: string;
  category: string;
};

export type AssistantLedgerAnalyticsItem = {
  itemId: string;
  name: string;
  bought: number;
  sold: number;
  spent: number;
  received: number;
};

export type AssistantLedgerAnalytics = {
  revenue: number;
  expenses: number;
  netFlow: number;
  count: number;
  items: readonly AssistantLedgerAnalyticsItem[];
};

export type AssistantLedgerSnapshot = {
  data: {
    trades: readonly AssistantLedgerTrade[];
  };
  stats: AssistantLedgerAnalytics;
};

export type AssistantInventorySnapshot = {
  complete?: boolean;
  missingOwnedGroups?: readonly string[] | null;
  counts?: Readonly<Record<string, number>>;
  pending?: Readonly<Record<string, number>>;
  pendingEntries?: readonly PendingRecipeEntry[] | null;
  vendors?: readonly VendorSnapshot[] | null;
  upgradeCountsByRank?: Readonly<Record<string, Readonly<Record<string, number>> | null>> | null;
  looseUnrankedMods?: Readonly<Record<string, number | null>> | null;
  unrankedEquipmentCounts?: Readonly<Record<string, number | null>> | null;
  favorites?: readonly string[];
  ranks?: Readonly<Record<string, number>>;
  helminth?: readonly string[] | null;
  incarnonInstalled?: readonly string[] | null;
  archonShardFrames?: readonly ShardFrame[] | null;
  rivens?: readonly Riven[] | null;
  masteryRank?: number | null;
  credits?: number | null;
  playerProfile?: PlayerProfile | null;
  masteryAccount?: MasteryAccount | null;
  activity?: ActivityProgressSnapshot | null;
};

export type AssistantMarketQuoteRow = {
  slug?: string | null;
  gameRef?: string | null;
  unitPrice?: number | null;
  volume?: number | null;
  maximumBuy?: number | null;
  insta?: number | null;
};

export type AssistantContext = {
  catalog: readonly AssistantCatalogItem[];
  officialWikis?: Readonly<Record<string, string>>;
  farmCatalog?: readonly FarmCatalogItem[];
  itemDetails?: Readonly<Record<string, AssistantItemDetail>>;
  relics?: readonly Relic[];
  masterySources?: Sources | null;
  marketPrices?: Readonly<Record<string, number>>;
  marketVolumes?: Readonly<Record<string, number>>;
  marketQuoteRows?: readonly AssistantMarketQuoteRow[];
  tradableSlugs?: Readonly<Record<string, string>>;
  inventorySets?: readonly AssistantInventorySet[];
  plannerMods?: readonly PlannerMod[];
  demandCatalog?: DemandCatalog | null;
  rivenCatalog?: RivenCatalog | null;
  vendorCatalog?: readonly VendorItem[];
  inventory?: AssistantInventorySnapshot | null;
  world?: WorldStatus | null;
  standing?: StandingSnapshot | null;
  syndicates?: readonly SyndicateMeta[];
  routinePrefs?: RoutineAdvisorPreferences | null;
  todos?: readonly TodoItem[];
  ledger?: AssistantLedgerSnapshot | null;
  defaultLang?: WikiLanguage;
  huijiMap?: Readonly<Record<string, string>>;
};

export type SearchItemsInput = {
  queries: readonly string[];
  categories?: readonly string[];
  limit?: number;
  includeComponents?: boolean;
};

export type SearchItemMatch = {
  id: string;
  name: string;
  zh?: string;
  category?: string;
  prime?: boolean;
  owned: number | null;
  favorite: boolean;
  wikiUrl: string;
};

export type SearchItemsResult = {
  queryList: string[];
  totalMatched: number;
  items: SearchItemMatch[];
};

export type PlanFarmingGoalInput = {
  itemId: string;
  quantity?: number;
};

export type PlanFarmingInput = {
  itemIds?: readonly string[];
  goals?: readonly PlanFarmingGoalInput[];
  useFavoritesIfEmpty?: boolean;
  lang?: WikiLanguage;
  maxMaterials?: number;
  maxRoutes?: number;
};

export type PlanFarmingGoalSummary = {
  itemId: string;
  name: string;
  zh?: string;
  quantity: number;
  owned: number;
  pending: number;
  toCraft: number;
  missingCount: number;
  unknown: boolean;
};

export type PlanFarmingMaterial = {
  itemId: string;
  name: string;
  zh?: string;
  needed: number;
  owned: number;
  pending: number;
  missing: number;
  usedByNames: string[];
};

export type PlanFarmingRouteReward = {
  itemId: string;
  name: string;
  zh?: string;
  missing: number;
  bestChance: number | null;
  expectedLoops: number | null;
};

export type PlanFarmingRoute = {
  key: string;
  location: string;
  rotation: string | null;
  sourceKind: FarmSourceKind;
  targetCount: number;
  combinedChance: number | null;
  suggested: boolean;
  rewards: PlanFarmingRouteReward[];
};

export type PlanFarmingUncoveredTarget = {
  itemId: string;
  name: string;
  zh?: string;
  missing: number;
};

export type PlanFarmingResult = {
  inventoryKnown: boolean;
  goals: PlanFarmingGoalSummary[];
  missingMaterials: PlanFarmingMaterial[];
  recommendedRoutes: PlanFarmingRoute[];
  uncoveredTargets: PlanFarmingUncoveredTarget[];
};

export type GetDailySnapshotInput = {
  lang?: WikiLanguage;
  now?: number;
  maxFissures?: number;
  maxBounties?: number;
  maxArbitrations?: number;
};

export type DailyCycleSummary = {
  id: string;
  name: string;
  state: string;
  stateKey: string;
  nextState: string;
  expiry: string;
  remaining: string;
};

export type DailyArbitrationEntry = {
  id: string;
  node: string;
  planet: string;
  missionType: string;
  missionLabel: string;
  faction: string;
  factionLabel: string;
  rating: string | null;
  highValue: boolean;
  activation: string;
  expiry: string;
  remaining: string;
};

export type DailyFissureEntry = {
  id: string;
  tier: string | null;
  tierLabel: string;
  node: string;
  planet: string;
  missionType: string;
  missionLabel: string;
  steelPath: boolean;
  voidStorm: boolean;
  expiry: string;
  remaining: string;
};

export type DailyRewardMissionEntry = {
  id: string;
  kind: 'invasion' | 'alert' | 'event';
  node: string;
  planet: string;
  missionType: string;
  missionLabel: string;
  faction: string;
  expiry: string | null;
  remaining: string | null;
  progressPercent: number | null;
  highValueCategories: string[];
  rewards: { id: string; name: string; quantity: number; category: string }[];
};

export type DailyBountySummary = {
  tag: string;
  name: string;
  hub: string;
  rotation: string | null;
  vaultRotation: string | null;
  expiry: string;
  remaining: string;
  activeJobCount: number;
  topTier: {
    tierKey: string;
    tierLabel: string;
    standingTotal: number;
    isSteelPath: boolean;
  } | null;
};

export type DailyVoidTraderSummary = {
  present: boolean;
  node: string;
  activation: string;
  expiry: string;
  remaining: string;
  manifestCount: number;
};

export type DailyCircuitSummary = {
  expiry: string;
  remaining: string;
  normalTrackCompleted: boolean;
  steelPathUnlocked: boolean;
  steelPathTrackCompleted: boolean;
  normalWarframes: {
    name: string;
    zh?: string;
    itemId?: string;
    mastered: boolean;
    subsumed: boolean;
    complete: boolean;
  }[];
  steelPathIncarnons: {
    name: string;
    zh?: string;
    itemId?: string;
    installed: boolean;
    owned: boolean;
  }[];
};

export type DailyStandingPool = {
  dailyKey: string;
  name: string;
  tags: string[];
  remaining: number;
  rank: number | null;
};

export type DailyPriority = {
  kind:
    | 'reward_mission'
    | 'arbitration'
    | 'void_trader'
    | 'cycle'
    | 'standing'
    | 'circuit'
    | 'favorites';
  urgency: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
};

export type DailySnapshotResult = {
  generatedAt: string;
  nextDailyReset: string;
  worldUpdatedAt: string | null;
  worldStale: boolean;
  cycles: DailyCycleSummary[];
  arbitration: {
    current: DailyArbitrationEntry | null;
    next: DailyArbitrationEntry | null;
    nextHighValue: DailyArbitrationEntry | null;
    upcoming: DailyArbitrationEntry[];
  };
  fissures: DailyFissureEntry[];
  rewardMissions: DailyRewardMissionEntry[];
  bounties: DailyBountySummary[];
  voidTrader: DailyVoidTraderSummary | null;
  circuit: DailyCircuitSummary | null;
  standing: {
    current: boolean;
    capturedAt: string | null;
    remainingPools: DailyStandingPool[];
  };
  accountSummary: {
    favoritesCount: number;
    pendingCraftsCount: number;
    topFavorites: {
      id: string;
      name: string;
      zh?: string;
      category?: string;
      owned: number | null;
    }[];
  };
  suggestedPriorities: DailyPriority[];
  todayOneLiner?: string;
  cryoticNeed?: {
    known: boolean;
    owned: number;
    totalNeeded: number;
    deficit: number;
    insufficient: boolean;
    topItems: { name: string; cryotic: number }[];
  };
  routineSummary?: {
    unfinishedDailyCount: number;
    unfinishedWeeklyCount: number;
    unfinishedTasks: {
      id: string;
      period: 'daily' | 'weekly';
      title: string;
      summary: string;
      current: number;
      target: number;
      status: string;
    }[];
  };
  recommendedFissures?: {
    tierLabel: string;
    missionLabel: string;
    node: string;
    planet: string;
    steelPath: boolean;
    remaining: string;
    reason: string;
    matchedSubscription: boolean;
  }[];
};

export type ResolveWikiActionInput = {
  itemId?: string;
  query?: string;
  lang?: 'auto' | WikiLanguage;
  openBrowser?: boolean;
};

export type ResolveWikiActionResult = {
  language: WikiLanguage;
  primary: ResolvedWikiLink;
  alternate: ResolvedWikiLink;
  matchedItem?: {
    id: string;
    name: string;
    zh?: string;
    category?: string;
  };
  openRequested: boolean;
  openAllowed: boolean;
  opened: boolean;
  openError?: string;
};

export type InspectItemInput = {
  itemId?: string;
  query?: string;
  lang?: 'auto' | WikiLanguage;
};

export type InspectItemRelicSource = {
  base: string;
  era: string;
  vaulted: boolean | null;
  rewardItemId: string;
  rewardName: string;
  rewardZh?: string;
  intactChance: number | null;
  radiantChance: number | null;
  ownedTotal: number | null;
  ownedByRefinement: Record<string, number>;
};

export type InspectItemResult = {
  found: boolean;
  query?: string;
  itemId?: string;
  suggestions?: SearchItemMatch[];
  item?: {
    id: string;
    name: string;
    zh?: string;
    category?: string;
    prime?: boolean;
    masteryReq?: number;
    maxRank?: number;
    vaulted?: boolean | null;
    ownership: {
      inventoryKnown: boolean;
      owned: number | null;
      rank: number | null;
      mastered: boolean | null;
      pending: number;
      favorite: boolean;
    };
    detail: {
      description?: string;
      passive?: string;
      abilities?: { name: string; description: string }[];
      stats?: Record<string, number>;
    };
    recipe: {
      output: number;
      credits?: number;
      seconds?: number;
      parts: {
        itemId: string;
        name: string;
        zh?: string;
        quantity: number;
        owned: number | null;
        missing: number | null;
        reusable?: boolean;
      }[];
    } | null;
    usedIn: {
      itemId: string;
      name: string;
      zh?: string;
      category?: string;
      quantity: number;
    }[];
    drops: {
      location: string;
      chance: number;
      type?: string;
      rarity?: string;
    }[];
    relics: InspectItemRelicSource[];
    market: {
      slug: string | null;
      price: number | null;
      tradable: boolean;
    };
    wiki: {
      primary: ResolvedWikiLink;
      alternate: ResolvedWikiLink;
    };
  };
};

export type AnalyzeMasteryInput = {
  mode?: 'all' | 'ready' | 'relics' | 'cheapest';
  category?: string;
  includeForma?: boolean;
  limit?: number;
  lang?: WikiLanguage;
};

export type MasteryRecommendationEntry = {
  itemId: string;
  name: string;
  zh?: string;
  category: string;
  prime: boolean;
  rank: number;
  maxRank: number;
  potentialXp: number;
  owned: boolean;
  ready: boolean;
  probability: number | null;
  cost: number | null;
  xpPerPlat: number | null;
  missingPartsCount: number | null;
  masteryReq?: number;
  masteryBlocked: boolean | null;
};

export type AnalyzeMasteryResult = {
  inventoryKnown: boolean;
  masteryRank: number | null;
  nextRankProgress: {
    current: number;
    needed: number;
    remaining: number;
    percent: number;
    approximate: boolean;
  } | null;
  categoryBreakdown: {
    group: string;
    label: string;
    current: number;
    max: number;
    known: boolean;
    percent: number | null;
  }[];
  primeCompletionPercent: number | null;
  totalCandidates: number;
  ready: MasteryRecommendationEntry[];
  relics: MasteryRecommendationEntry[];
  cheapest: MasteryRecommendationEntry[];
};

export type PlanRelicsInput = {
  era?: 'Lith' | 'Meso' | 'Neo' | 'Axi' | 'Requiem';
  vaulted?: 'all' | 'yes' | 'no';
  ownedOnly?: boolean;
  targetItemId?: string;
  targetQuery?: string;
  sortBy?: 'platinum' | 'ducats' | 'owned' | 'missing_favorites';
  limit?: number;
  lang?: WikiLanguage;
};

export type PlanRelicTargetEntry = {
  base: string;
  era: string;
  vaulted: boolean | null;
  ownedTotal: number | null;
  ownedByRefinement: Record<string, number>;
  matchingRewards: {
    itemId: string;
    name: string;
    zh?: string;
    intactChance: number | null;
    radiantChance: number | null;
    ducats: number | null;
    price: number | null;
  }[];
  drops: { location: string; chance: number }[];
};

export type PlanRelicAdviceEntry = {
  id: string;
  base: string;
  name: string;
  era: string;
  refinement: string;
  vaulted: boolean | null;
  owned: number | null;
  expectedPlatinum: number | null;
  expectedDucats: number | null;
  missingRewardsCount: number | null;
  favoriteMatch: boolean;
  topRewards: {
    itemId: string;
    name: string;
    zh?: string;
    chance: number;
    price: number | null;
    ducats: number | null;
    owned: number | null;
  }[];
};

export type PlanRelicsResult = {
  workflow: 'target_lookup' | 'cracking_advisor';
  inventoryKnown: boolean;
  target?: {
    query?: string;
    itemId?: string;
    name?: string;
    zh?: string;
  };
  totalMatched: number;
  targetRelics: PlanRelicTargetEntry[];
  recommendedRelics: PlanRelicAdviceEntry[];
};

export type AnalyzeInventoryValueInput = {
  mode?: 'overview' | 'sets' | 'items';
  category?: string;
  minPrice?: number;
  limit?: number;
  lang?: WikiLanguage;
};

export type SellableSetEntry = {
  setId: string;
  slug: string | null;
  parentId: string | null;
  name: string;
  zh?: string;
  category?: string;
  readyCount: number;
  unitPrice: number | null;
  totalPrice: number | null;
  ducatsEach: number | null;
  vaulted?: boolean | null;
};

export type SellableItemEntry = {
  itemId: string;
  slug: string | null;
  name: string;
  zh?: string;
  category?: string;
  owned: number;
  isDuplicate: boolean;
  spareQuantity: number;
  unitPrice: number;
  totalValue: number;
  spareValue: number;
};

export type AnalyzeInventoryValueResult = {
  inventoryKnown: boolean;
  balances: {
    platinum: number | null;
    credits: number | null;
    endo: number | null;
    ducats: number | null;
  };
  completeSellableSets: SellableSetEntry[];
  topSellableItems: SellableItemEntry[];
  estimatedLiquidPlatinum: {
    completeSetsTotal: number | null;
    sellableItemsTotal: number | null;
    duplicatesOnlyTotal: number | null;
    unpricedSetsCount: number;
    unpricedItemsCount: number;
    excludedIlliquidItemsCount?: number;
  };
};

export type ManageFavoritesInput = {
  action: 'list' | 'add' | 'remove';
  itemIds?: readonly string[];
  queries?: readonly string[];
  limit?: number;
};

export type FavoriteItemEntry = {
  id: string;
  name: string;
  zh?: string;
  category?: string;
  owned: number | null;
};

export type ManageFavoritesResult = {
  action: 'list' | 'add' | 'remove';
  totalFavorites?: number;
  items?: FavoriteItemEntry[];
  updated: { id: string; name: string; zh?: string }[];
  skipped: { id?: string; input?: string; name?: string; reason: string }[];
  failed: { id?: string; input?: string; reason: string }[];
};

export type AssistantAppPage =
  | 'foundry'
  | 'mastery'
  | 'inventory'
  | 'relic'
  | 'resources'
  | 'planner'
  | 'rivens'
  | 'market'
  | 'analytics'
  | 'routine'
  | 'arbitrations'
  | 'bounties'
  | 'overview'
  | 'world'
  | 'settings'
  | 'help';

export type AssistantNavigateTarget = {
  page: AssistantAppPage;
  view?: string;
};

export type AssistantMarketTradeTarget = {
  id: string;
  slug: string;
  name: string;
  englishName: string;
};

export type NavigateAppInput = {
  page?: AssistantAppPage;
  view?: string;
  openMarketItemId?: string;
  openMarketQuery?: string;
};

export type NavigateAppResult = {
  page: AssistantAppPage | null;
  view: string | null;
  pageLabelZh?: string;
  pageLabelEn?: string;
  viewLabelZh?: string;
  viewLabelEn?: string;
  navigated: boolean;
  navigateError?: string;
  marketTarget?: AssistantMarketTradeTarget;
  marketOpened: boolean;
  marketError?: string;
};

export type ManageTodosAction =
  | 'list'
  | 'add'
  | 'update'
  | 'increment'
  | 'complete'
  | 'remove'
  | 'reorder';

export type ManageTodosInput = {
  action: ManageTodosAction;
  todoId?: string;
  title?: string;
  notes?: string;
  category?: TodoCategory;
  priority?: number;
  target?: number;
  current?: number;
  delta?: number;
  completed?: boolean;
  resetPolicy?: TodoResetPolicy;
  notifyEnabled?: boolean;
  linkedItemId?: string;
  trigger?: TodoTrigger;
  targetIndex?: number;
  lang?: WikiLanguage;
  now?: number;
};

export type ManageTodosItemView = {
  todo: TodoItem;
  evaluation: TodoEvaluation;
};

export type ManageTodosResult = {
  action: ManageTodosAction;
  saved: boolean;
  saveError?: string;
  totalCount: number;
  readyNowCount: number;
  triggeredNowCount: number;
  waitingCount: number;
  completedCount: number;
  affectedTodo?: ManageTodosItemView;
  items: ManageTodosItemView[];
};

export type QueryMarketBookInput = {
  query?: string;
  slug?: string;
  itemId?: string;
  rank?: number;
  subtype?: string;
  lang?: WikiLanguage;
};

export type QueryMarketBookResult = {
  available: boolean;
  found: boolean;
  platform: string;
  authenticated: boolean;
  error?: string;
  item?: {
    wfmItemId: string;
    slug: string;
    lotusItemId: string | null;
    nameZh: string;
    nameEn: string;
    maxRank: number | null;
    subtypes: string[];
    bulkTradable: boolean;
    owned: number | null;
  };
  filter?: {
    rank?: number;
    subtype?: string;
  };
  book?: MarketBookSummary;
};

export type GetMyMarketOrdersInput = {
  orderType?: 'all' | 'sell' | 'buy';
  checkUndercuts?: boolean;
  maxUndercutChecks?: number;
  lang?: WikiLanguage;
};

export type GetMyMarketOrdersResult = {
  available: boolean;
  authenticated: boolean;
  verified: boolean;
  needsLogin?: boolean;
  error?: string;
  session: WfmSessionInfo;
  undercutsChecked: number;
  undercutsCapped: boolean;
  analysis?: MyOrdersAnalysis;
};

export type ManageMarketOrdersInput = {
  operations: readonly RawMarketOrderOperationInput[];
  lang?: WikiLanguage;
};

export type ManageMarketOrdersResult = {
  available: boolean;
  authenticated: boolean;
  verified: boolean;
  needsLogin?: boolean;
  requiresConfirmation: true;
  executed: false;
  error?: string;
  session: WfmSessionInfo;
  plan?: MarketOrderActionPlan;
};

export type {
  AyaExchangePlanResult,
  BaroValuePlanResult,
  MiningPlanSummaryResult,
  ModsEndoPlanResult,
  PlannerDomain,
  QueryDataDataset,
  QueryDataInput,
  QueryDataResult,
  QueryDataWhere,
  RunPlannerGoalInput,
  RunPlannerInput,
  RunPlannerResult,
};

export const CANONICAL_ASSISTANT_TOOL_NAMES = [
  'query_data',
  'run_planner',
  'market_read',
  'propose_market_orders',
  'app_action',
  'resolve_wiki',
] as const;

export type AssistantToolName = (typeof CANONICAL_ASSISTANT_TOOL_NAMES)[number];

export type RivenSearchInput = {
  weapon?: string;
  query?: string;
  positiveStats?: readonly string[];
  negativeStats?: readonly string[];
  masteryRankMin?: number;
  masteryRankMax?: number;
  reRollsMin?: number;
  reRollsMax?: number;
  polarity?: 'madurai' | 'vazarin' | 'naramon' | 'zenurik' | 'unairu' | 'penjaga';
  buyoutPolicy?: 'direct' | 'with' | 'without';
  sortBy?: 'price_asc' | 'price_desc';
  limit?: number;
  lang?: WikiLanguage;
};

export type FormattedRivenAuction = {
  id: string;
  rivenName: string;
  weaponSlug: string;
  startingPrice: number;
  buyoutPrice: number | null;
  visible: boolean;
  closed: boolean;
  rank: number;
  masteryLevel: number;
  rerolls: number;
  polarity: string;
  attributes: { slug: string; name: string; value: number; positive: boolean }[];
  ownerIngameName?: string;
  ownerStatus?: string;
  note?: string;
};

export type RivenSearchResult = {
  available: boolean;
  found: boolean;
  platform: string;
  weaponSlug: string | null;
  weaponName?: string;
  totalCount: number;
  minBuyout: number | null;
  medianBuyout: number | null;
  auctions: FormattedRivenAuction[];
  error?: string;
};

export type MyAuctionsResult = {
  available: boolean;
  authenticated: boolean;
  verified: boolean;
  needsLogin?: boolean;
  error?: string;
  session: WfmSessionInfo;
  totalAuctions: number;
  openCount: number;
  closedCount: number;
  visibleCount: number;
  auctions: FormattedRivenAuction[];
};

export type SetMarketStatusInput = {
  status: 'ingame' | 'online' | 'invisible' | 'auto';
  lang?: WikiLanguage;
};

export type SetMarketStatusResult = {
  available: boolean;
  authenticated: boolean;
  verified: boolean;
  needsLogin?: boolean;
  requestedStatus: 'ingame' | 'online' | 'invisible' | 'auto';
  applied: boolean;
  currentStatus?: string | null;
  autoMode?: boolean;
  connected?: boolean;
  ready?: boolean;
  error?: string;
};

export type MarketReadResult =
  | { kind: 'book'; result: QueryMarketBookResult }
  | { kind: 'my_orders'; result: GetMyMarketOrdersResult }
  | { kind: 'riven_search'; result: RivenSearchResult }
  | { kind: 'my_auctions'; result: MyAuctionsResult };

export type AppActionResult =
  | { kind: 'favorite'; result: ManageFavoritesResult }
  | { kind: 'todo'; result: ManageTodosResult }
  | { kind: 'navigate'; result: NavigateAppResult }
  | { kind: 'set_market_status'; result: SetMarketStatusResult };

export type AssistantToolDefinition = {
  name: AssistantToolName;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: readonly string[];
    additionalProperties?: boolean;
  };
};

export type AssistantToolHooks = {
  openWikiUrl?: (url: string) => void | Promise<void>;
  setFavorite?: (itemId: string, enabled: boolean) => Promise<void> | void;
  navigateApp?: (target: AssistantNavigateTarget) => Promise<void> | void;
  openMarketTrade?: (target: AssistantMarketTradeTarget) => Promise<void> | void;
  saveTodos?: (nextTodos: TodoItem[]) => Promise<void> | void;
  market?: AssistantMarketProvider;
  searchRivenAuctions?: (params: {
    weaponSlug: string;
    positiveStats?: readonly string[];
    negativeStats?: readonly string[];
    masteryRankMin?: number;
    masteryRankMax?: number;
    reRollsMin?: number;
    reRollsMax?: number;
    polarity?: string;
    buyoutPolicy?: 'direct' | 'with' | 'without';
    sortBy?: 'price_asc' | 'price_desc';
    platform?: string;
  }) => Promise<Auction[]>;
  getMyAuctions?: (session: WfmSessionInfo) => Promise<Auction[]>;
  setMarketStatus?: (input: SetMarketStatusInput) => Promise<SetMarketStatusResult>;
  capabilities?: AppCapabilitiesHooks;
};

export type AssistantToolResultMap = {
  query_data: QueryDataResult;
  run_planner: RunPlannerResult;
  market_read: MarketReadResult;
  propose_market_orders: ManageMarketOrdersResult;
  app_action: AppActionResult;
  resolve_wiki: ResolveWikiActionResult;
};

export type AssistantToolSuccess<K extends AssistantToolName = AssistantToolName> = K extends AssistantToolName
  ? {
      ok: true;
      tool: K;
      data: AssistantToolResultMap[K];
    }
  : never;

export type AssistantToolFailure = {
  ok: false;
  tool: string;
  error: string;
};

export type AssistantToolResponse = AssistantToolSuccess | AssistantToolFailure;

const COMPONENT_QUERY_HINT =
  /\b(?:blueprint|chassis|neuroptics|systems|barrel|receiver|stock|blade|handle|link|string|grip|gauntlet|hilt|guard|carapace|cerebrum|harness|wings|avionics|engines|fuselage)\b|蓝图|总图|机体|头部神经光元|系统|枪管|枪机|枪托|刀刃|握柄|连接件/i;

const FISSURE_TIER_SCORE: Readonly<Record<string, number>> = {
  omnia: 25,
  axi: 12,
  neo: 8,
  meso: 6,
  lith: 4,
  requiem: 2,
};

const FISSURE_MODE_SCORE: Readonly<Record<string, number>> = {
  capture: 20,
  extermination: 18,
  'void cascade': 16,
  disruption: 14,
  rescue: 12,
  sabotage: 10,
  survival: 8,
  alchemy: 8,
};

const REWARD_CATEGORY_WEIGHT: Readonly<Record<string, number>> = {
  catalyst: 100,
  reactor: 95,
  exilus: 80,
  weapon: 60,
  other: 10,
};

function cleanZh(zh?: string | null): string | undefined {
  const value = (zh ?? '').trim();
  if (!value || value.includes('\uFFFD')) return undefined;
  return value;
}

function normalizeQuery(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function compactNormalize(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function displayItemName(
  item: { name: string; zh?: string } | undefined,
  fallbackId: string,
  lang: WikiLanguage,
): string {
  if (!item) return fallbackId.split('/').at(-1) ?? fallbackId;
  return itemName(item, lang === 'en');
}

function getOfficialWiki(
  ctx: AssistantContext,
  id: string,
  item?: Pick<AssistantCatalogItem, 'detail'>,
): string | undefined {
  return ctx.officialWikis?.[id] ?? item?.detail?.wiki;
}

function isInventoryKnown(inventory: AssistantInventorySnapshot | null | undefined): boolean {
  if (!inventory) return false;
  if (inventory.complete === true) return true;
  if (inventory.upgradeCountsByRank != null) return true;
  if (inventory.counts && Object.keys(inventory.counts).length > 0) return true;
  if (inventory.pending && Object.keys(inventory.pending).length > 0) return true;
  return false;
}

function resolveCatalogOwned(
  item: Pick<AssistantCatalogItem, 'id' | 'category'>,
  inventory: AssistantInventorySnapshot | null | undefined,
): number | null {
  if (!inventory) return null;
  if (item.category === 'mod' || item.category === 'arcane') {
    const rankMap = inventory.upgradeCountsByRank?.[item.id];
    if (rankMap && typeof rankMap === 'object') {
      let total = 0;
      for (const value of Object.values(rankMap)) {
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
          total += value;
        }
      }
      return total;
    }
  }
  const count = inventory.counts?.[item.id];
  if (typeof count === 'number' && Number.isFinite(count) && count >= 0) {
    return count;
  }
  if (inventory.complete === true) return 0;
  return null;
}

function sanitizeCountMap(
  source: Readonly<Record<string, number>> | null | undefined,
): Record<string, number> {
  const result: Record<string, number> = {};
  if (!source) return result;
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
      result[key] = value;
    }
  }
  return result;
}

function toFarmInventory(
  inventory: AssistantInventorySnapshot | null | undefined,
): FarmInventoryInput {
  if (!inventory) return null;
  return {
    complete: inventory.complete,
    counts: inventory.counts,
    upgradeCountsByRank: inventory.upgradeCountsByRank,
    favorites: inventory.favorites,
  };
}

export function detectAssistantLanguage(
  text: string | null | undefined,
  fallback: WikiLanguage = 'zh',
): WikiLanguage {
  const value = (text ?? '').trim();
  if (!value) return fallback;
  if (/\p{Script=Han}/u.test(value)) return 'zh';
  if (/[A-Za-z]/.test(value)) return 'en';
  return fallback;
}

type RankedCatalogEntry = {
  item: AssistantCatalogItem;
  score: number;
  baseScore: number;
  isComponent: boolean;
  explicitComponent: boolean;
  matchedQueryCount: number;
};

function scoreItemAgainstQuery(
  item: AssistantCatalogItem,
  queryRaw: string,
): { score: number; explicitComponent: boolean } {
  const qNorm = normalizeQuery(queryRaw);
  if (!qNorm) return { score: 0, explicitComponent: false };

  const idNorm = item.id.trim().toLowerCase();
  const qCompact = compactNormalize(queryRaw);
  const nameNorm = normalizeQuery(item.name);
  const zhClean = cleanZh(item.zh) ?? '';
  const zhNorm = zhClean ? normalizeQuery(zhClean) : '';
  const nameCompact = compactNormalize(item.name);
  const zhCompact = zhClean ? compactNormalize(zhClean) : '';
  const queryHintsComponent = COMPONENT_QUERY_HINT.test(queryRaw);

  if (idNorm === queryRaw.trim().toLowerCase()) {
    return { score: 1000, explicitComponent: true };
  }

  if (nameNorm === qNorm || (zhNorm !== '' && zhNorm === qNorm)) {
    return { score: 920, explicitComponent: true };
  }

  if (
    qCompact.length >= 2 &&
    (nameCompact === qCompact || (zhCompact !== '' && zhCompact === qCompact))
  ) {
    return { score: 900, explicitComponent: true };
  }

  if (nameNorm.startsWith(qNorm) || (zhNorm !== '' && zhNorm.startsWith(qNorm))) {
    const targetLen = nameNorm.startsWith(qNorm) ? nameNorm.length : zhNorm.length;
    const tightness = Math.max(0, 40 - Math.min(40, targetLen - qNorm.length));
    return { score: 700 + tightness, explicitComponent: queryHintsComponent };
  }

  if (
    qCompact.length >= 2 &&
    (nameCompact.startsWith(qCompact) || (zhCompact !== '' && zhCompact.startsWith(qCompact)))
  ) {
    const targetLen = nameCompact.startsWith(qCompact) ? nameCompact.length : zhCompact.length;
    const tightness = Math.max(0, 30 - Math.min(30, targetLen - qCompact.length));
    return { score: 660 + tightness, explicitComponent: queryHintsComponent };
  }

  if (nameNorm.includes(qNorm) || (zhNorm !== '' && zhNorm.includes(qNorm))) {
    return { score: 520, explicitComponent: queryHintsComponent };
  }

  if (searchText(queryRaw, item.name, zhClean, item.id)) {
    return { score: 420, explicitComponent: queryHintsComponent };
  }

  return { score: 0, explicitComponent: false };
}

const CATALOG_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  warframe: 'warframe',
  warframes: 'warframe',
  primary: 'primary',
  primaries: 'primary',
  secondary: 'secondary',
  secondaries: 'secondary',
  melee: 'melee',
  melees: 'melee',
  amp: 'amp',
  amps: 'amp',
  mod: 'mod',
  mods: 'mod',
  arcane: 'arcane',
  arcanes: 'arcane',
  resource: 'resource',
  resources: 'resource',
  component: 'component',
  components: 'component',
  blueprint: 'component',
  blueprints: 'component',
  pet: 'pet',
  pets: 'pet',
  companion: 'pet',
  companions: 'pet',
  sentinel: 'sentinel',
  sentinels: 'sentinel',
  archwing: 'archwing',
  archwings: 'archwing',
  necramech: 'necramech',
  necramechs: 'necramech',
  relic: 'relic',
  relics: 'relic',
};

export function normalizeCatalogCategory(raw: string | undefined): string {
  const key = (raw ?? '').trim().toLowerCase();
  if (!key) return '';
  return CATALOG_CATEGORY_ALIASES[key] ?? key;
}

function rankCatalogItems(
  catalog: readonly AssistantCatalogItem[],
  queries: readonly string[],
  options: {
    categories?: readonly string[];
    includeComponents?: boolean;
    favoriteSet?: ReadonlySet<string>;
  } = {},
): RankedCatalogEntry[] {
  const categoryFilter = options.categories?.length
    ? new Set(
        options.categories
          .map(c => normalizeCatalogCategory(c))
          .filter(Boolean),
      )
    : null;
  const includeComponents =
    Boolean(options.includeComponents) || Boolean(categoryFilter?.has('component'));
  const favoriteSet = options.favoriteSet ?? new Set<string>();
  const ranked: RankedCatalogEntry[] = [];

  for (const item of catalog) {
    if (categoryFilter && !categoryFilter.has(normalizeCatalogCategory(item.category))) {
      continue;
    }

    let bestScore = 0;
    let matchedQueryCount = 0;
    let explicitComponent = false;

    for (const q of queries) {
      const hit = scoreItemAgainstQuery(item, q);
      if (hit.score > 0) {
        matchedQueryCount++;
        if (hit.score > bestScore) bestScore = hit.score;
        if (hit.explicitComponent) explicitComponent = true;
      }
    }

    if (bestScore <= 0) continue;

    const isComponent = isComponentOrBlueprint(item);
    const multiQueryBonus = Math.min(20, Math.max(0, matchedQueryCount - 1) * 10);
    const componentPenalty = !includeComponents && isComponent && !explicitComponent ? -380 : 0;
    const score = bestScore + multiQueryBonus + componentPenalty;

    ranked.push({
      item,
      score,
      baseScore: bestScore,
      isComponent,
      explicitComponent,
      matchedQueryCount,
    });
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (!includeComponents && a.isComponent !== b.isComponent) {
      return Number(a.isComponent) - Number(b.isComponent);
    }
    const aFav = favoriteSet.has(a.item.id) ? 1 : 0;
    const bFav = favoriteSet.has(b.item.id) ? 1 : 0;
    if (bFav !== aFav) return bFav - aFav;
    if (a.item.name.length !== b.item.name.length) {
      return a.item.name.length - b.item.name.length;
    }
    return a.item.name.localeCompare(b.item.name) || a.item.id.localeCompare(b.item.id);
  });

  return ranked;
}

function normalizeQueryList(queries: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of queries) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = normalizeQuery(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/**
 * Tool 1: Search catalog items using one or more candidate queries (EN/ZH/pinyin/ID).
 */
export function searchItems(ctx: AssistantContext, input: SearchItemsInput): SearchItemsResult {
  const queryList = normalizeQueryList(input.queries ?? []);
  const limit = clampInt(input.limit, 8, 1, 20);
  if (queryList.length === 0) {
    return { queryList: [], totalMatched: 0, items: [] };
  }

  const favoriteSet = new Set(ctx.inventory?.favorites ?? []);
  const ranked = rankCatalogItems(ctx.catalog, queryList, {
    categories: input.categories,
    includeComponents: input.includeComponents,
    favoriteSet,
  });

  const top = ranked.slice(0, limit);
  const lang = detectAssistantLanguage(queryList.join(' '), ctx.defaultLang ?? 'zh');
  const needsParentIndex = top.some(entry => entry.isComponent);
  const parentIndex = needsParentIndex ? buildParentIndex(ctx.catalog) : null;
  const catalogMap = needsParentIndex
    ? new Map<string, WikiCatalogItem>(ctx.catalog.map(item => [item.id, item]))
    : null;

  const items: SearchItemMatch[] = top.map(({ item, isComponent }) => {
    const parent =
      isComponent && parentIndex && catalogMap
        ? resolveWikiParent(item.id, catalogMap, parentIndex, id => getOfficialWiki(ctx, id))
        : undefined;
    const wiki = resolveWikiTarget(
      {
        id: item.id,
        name: item.name,
        zh: cleanZh(item.zh),
        category: item.category,
        officialWiki: getOfficialWiki(ctx, item.id, item),
        parent,
        huijiMap: ctx.huijiMap,
      },
      lang,
    );

    const match: SearchItemMatch = {
      id: item.id,
      name: item.name,
      owned: resolveCatalogOwned(item, ctx.inventory),
      favorite: favoriteSet.has(item.id),
      wikiUrl: wiki.url,
    };
    const zh = cleanZh(item.zh);
    if (zh) match.zh = zh;
    if (item.category) match.category = item.category;
    if (item.prime !== undefined) match.prime = item.prime;
    return match;
  });

  return {
    queryList,
    totalMatched: ranked.length,
    items,
  };
}

/**
 * Tool 2: Compute recipe crafting requirements and overlapping farm routes for target items.
 */
export function planFarming(ctx: AssistantContext, input: PlanFarmingInput = {}): PlanFarmingResult {
  const lang = input.lang ?? ctx.defaultLang ?? 'zh';
  const maxMaterials = clampInt(input.maxMaterials, 15, 1, 30);
  const maxRoutes = clampInt(input.maxRoutes, 8, 1, 15);
  const maxUncovered = 20;

  const catalogById = new Map(ctx.catalog.map(item => [item.id, item]));
  const farmById = new Map((ctx.farmCatalog ?? []).map(item => [item.id, item]));

  const goalQtyById = new Map<string, number>();
  for (const goal of input.goals ?? []) {
    if (!goal || typeof goal.itemId !== 'string') continue;
    const itemId = goal.itemId.trim();
    if (!itemId) continue;
    const qty = clampInt(goal.quantity, 1, 1, 10000);
    goalQtyById.set(itemId, (goalQtyById.get(itemId) ?? 0) + qty);
  }
  for (const rawId of input.itemIds ?? []) {
    if (typeof rawId !== 'string') continue;
    const itemId = rawId.trim();
    if (!itemId) continue;
    if (!goalQtyById.has(itemId)) {
      goalQtyById.set(itemId, 1);
    }
  }

  const hasExplicitInput =
    (input.goals !== undefined && input.goals.length > 0) ||
    (input.itemIds !== undefined && input.itemIds.length > 0);
  const useFavorites = input.useFavoritesIfEmpty ?? !hasExplicitInput;
  if (goalQtyById.size === 0 && useFavorites && ctx.inventory?.favorites?.length) {
    for (const favId of ctx.inventory.favorites) {
      if (typeof favId !== 'string' || !favId.trim()) continue;
      if (!goalQtyById.has(favId)) {
        goalQtyById.set(favId, 1);
      }
    }
  }

  const inventoryKnown = isInventoryKnown(ctx.inventory);
  if (goalQtyById.size === 0) {
    return {
      inventoryKnown,
      goals: [],
      missingMaterials: [],
      recommendedRoutes: [],
      uncoveredTargets: [],
    };
  }

  const recipes: Record<string, ResourceRecipe> = {};
  for (const item of ctx.catalog) {
    if (
      item.recipe &&
      Number.isSafeInteger(item.recipe.output) &&
      item.recipe.output >= 1 &&
      Array.isArray(item.recipe.parts) &&
      item.recipe.parts.length > 0
    ) {
      recipes[item.id] = {
        output: item.recipe.output,
        credits: item.recipe.credits,
        parts: item.recipe.parts.map(part => ({
          itemId: part.itemId,
          quantity: part.quantity,
          reusable: part.reusable,
        })),
      };
    }
  }

  const counts = inventoryKnown ? sanitizeCountMap(ctx.inventory?.counts) : {};
  const pending = inventoryKnown ? sanitizeCountMap(ctx.inventory?.pending) : {};

  // Ensure mods/arcanes tracked only via upgradeCountsByRank also expose owned counts to planResources.
  if (inventoryKnown && ctx.inventory?.upgradeCountsByRank) {
    for (const [id, rankMap] of Object.entries(ctx.inventory.upgradeCountsByRank)) {
      if (Object.hasOwn(counts, id) || !rankMap || typeof rankMap !== 'object') continue;
      let total = 0;
      for (const value of Object.values(rankMap)) {
        if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
          total += value;
        }
      }
      counts[id] = total;
    }
  }

  const resourceGoals: ResourceGoal[] = [...goalQtyById.entries()].map(([itemId, quantity]) => ({
    itemId,
    quantity,
  }));

  // Pass inventoryKnown=true into planResources so recipe trees still expand when inventory is unknown
  // (using empty counts/pending), while reporting the true `inventoryKnown` flag in the response.
  const plan = planResources(resourceGoals, recipes, counts, pending, true);

  const directMissingById = new Map<string, number>();
  const goalSummaries: PlanFarmingGoalSummary[] = plan.goals.map(g => {
    const catItem = catalogById.get(g.itemId);
    const farmItem = farmById.get(g.itemId);
    const hasRecipe = Boolean(recipes[g.itemId]);
    const nonCreditMissing = g.missing.filter(id => id !== 'credits');
    const knownDirectTarget = !hasRecipe && Boolean(catItem || farmItem);

    if (knownDirectTarget && g.toCraft > 0) {
      directMissingById.set(g.itemId, (directMissingById.get(g.itemId) ?? 0) + g.toCraft);
    }

    const summary: PlanFarmingGoalSummary = {
      itemId: g.itemId,
      name: catItem?.name ?? farmItem?.name ?? g.itemId.split('/').at(-1) ?? g.itemId,
      quantity: g.quantity,
      owned: g.owned,
      pending: g.pending,
      toCraft: g.toCraft,
      missingCount: hasRecipe ? nonCreditMissing.length : g.toCraft > 0 ? 1 : 0,
      unknown: hasRecipe ? g.unknown : !knownDirectTarget,
    };
    const zh = cleanZh(catItem?.zh) ?? cleanZh(farmItem?.zh);
    if (zh) summary.zh = zh;
    return summary;
  });

  const allMissingMaterials: PlanFarmingMaterial[] = [];
  const demandForFarming = new Map<string, number>();

  for (const [matId, req] of Object.entries(plan.requirements)) {
    if (matId === 'credits' || req.missing <= 0) continue;
    demandForFarming.set(matId, (demandForFarming.get(matId) ?? 0) + req.missing);

    const catItem = catalogById.get(matId);
    const farmItem = farmById.get(matId);
    const usedByNames = req.usedBy
      .slice(0, 6)
      .map(ownerId => displayItemName(catalogById.get(ownerId) ?? farmById.get(ownerId), ownerId, lang));

    const material: PlanFarmingMaterial = {
      itemId: matId,
      name: catItem?.name ?? farmItem?.name ?? matId.split('/').at(-1) ?? matId,
      needed: req.needed,
      owned: req.owned,
      pending: req.pending,
      missing: req.missing,
      usedByNames,
    };
    const zh = cleanZh(catItem?.zh) ?? cleanZh(farmItem?.zh);
    if (zh) material.zh = zh;
    allMissingMaterials.push(material);
  }

  for (const [directId, missingQty] of directMissingById.entries()) {
    demandForFarming.set(directId, Math.max(demandForFarming.get(directId) ?? 0, missingQty));
  }

  allMissingMaterials.sort(
    (a, b) =>
      b.missing - a.missing ||
      b.needed - a.needed ||
      b.usedByNames.length - a.usedByNames.length ||
      a.name.localeCompare(b.name) ||
      a.itemId.localeCompare(b.itemId),
  );

  const missingMaterials = allMissingMaterials.slice(0, maxMaterials);

  let recommendedRoutes: PlanFarmingRoute[] = [];
  const uncoveredMap = new Map<string, PlanFarmingUncoveredTarget>();

  const registerUncovered = (id: string, missing: number) => {
    if (uncoveredMap.has(id)) return;
    const catItem = catalogById.get(id);
    const farmItem = farmById.get(id);
    const entry: PlanFarmingUncoveredTarget = {
      itemId: id,
      name: catItem?.name ?? farmItem?.name ?? id.split('/').at(-1) ?? id,
      missing,
    };
    const zh = cleanZh(catItem?.zh) ?? cleanZh(farmItem?.zh);
    if (zh) entry.zh = zh;
    uncoveredMap.set(id, entry);
  };

  if (ctx.farmCatalog && ctx.farmCatalog.length > 0 && demandForFarming.size > 0) {
    const farmInventory = inventoryKnown ? toFarmInventory(ctx.inventory) : null;
    const farmGoals: FarmGoalInput[] = [];

    for (const [targetId, missingQty] of demandForFarming.entries()) {
      const farmItem = farmById.get(targetId);
      if (!farmItem) {
        registerUncovered(targetId, missingQty);
        continue;
      }
      const { owned } = resolveOwnedCount(farmItem, farmInventory);
      farmGoals.push({
        id: targetId,
        quantity: (owned ?? 0) + Math.ceil(missingQty),
      });
    }

    if (farmGoals.length > 0) {
      const farmResult = buildFarmRoutes(ctx.farmCatalog, farmInventory, farmGoals, {
        maxSuggestedStops: maxRoutes,
      });
      const suggestedSet = new Set(farmResult.suggestedStopKeys);
      const orderedRoutes = [
        ...farmResult.routes.filter(r => suggestedSet.has(r.key)),
        ...farmResult.routes.filter(r => !suggestedSet.has(r.key)),
      ];

      recommendedRoutes = orderedRoutes.slice(0, maxRoutes).map(route => ({
        key: route.key,
        location: route.location,
        rotation: route.rotation,
        sourceKind: route.sourceKind,
        targetCount: route.targetCount,
        combinedChance: route.combinedChance,
        suggested: suggestedSet.has(route.key),
        rewards: route.rewards.slice(0, 8).map(reward => {
          const entry: PlanFarmingRouteReward = {
            itemId: reward.itemId,
            name: reward.name,
            missing: reward.missing,
            bestChance: reward.bestChance,
            expectedLoops: reward.expectedLoops,
          };
          const zh = cleanZh(reward.zh);
          if (zh) entry.zh = zh;
          return entry;
        }),
      }));

      for (const uncoveredId of farmResult.uncoveredTargetIds) {
        registerUncovered(uncoveredId, demandForFarming.get(uncoveredId) ?? 1);
      }
    }
  } else {
    for (const [targetId, missingQty] of demandForFarming.entries()) {
      registerUncovered(targetId, missingQty);
    }
  }

  const uncoveredTargets = [...uncoveredMap.values()]
    .sort((a, b) => b.missing - a.missing || a.name.localeCompare(b.name))
    .slice(0, maxUncovered);

  return {
    inventoryKnown,
    goals: goalSummaries,
    missingMaterials,
    recommendedRoutes,
    uncoveredTargets,
  };
}

function formatArbitrationEntry(
  event: WorldEvent,
  now: number,
  en: boolean,
): DailyArbitrationEntry {
  const isActive = Date.parse(event.activation) <= now;
  return {
    id: event.id,
    node: event.node,
    planet: event.planet,
    missionType: event.missionType,
    missionLabel: en ? event.missionType : (missionZh[event.missionType] ?? event.missionType),
    faction: event.faction,
    factionLabel: en ? event.faction : arbitrationFactionZh(event.faction),
    rating: event.rating ?? null,
    highValue: highValue(event),
    activation: event.activation,
    expiry: event.expiry,
    remaining: countdown(isActive ? event.expiry : event.activation, now, en),
  };
}

function scoreFissure(event: WorldEvent): number {
  const tierKey = (event.tier ?? '').toLowerCase();
  const modeKey = event.missionType.toLowerCase();
  return (
    (event.steelPath ? 30 : 0) +
    (FISSURE_TIER_SCORE[tierKey] ?? 0) +
    (FISSURE_MODE_SCORE[modeKey] ?? 0) +
    (event.voidStorm ? 0 : 4)
  );
}

function parseMongoMs(value?: { $date?: { $numberLong?: string } }): number {
  return Number(value?.$date?.$numberLong);
}

/**
 * Tool 3: Build a concise, token-budgeted daily Warframe status and priority snapshot.
 */
export function getDailySnapshot(
  ctx: AssistantContext,
  input: GetDailySnapshotInput = {},
): DailySnapshotResult {
  const lang = input.lang ?? ctx.defaultLang ?? 'zh';
  const en = lang === 'en';
  const now =
    typeof input.now === 'number' && Number.isFinite(input.now) ? input.now : Date.now();
  const maxFissures = clampInt(input.maxFissures, 8, 1, 20);
  const maxBounties = clampInt(input.maxBounties, 6, 1, 12);
  const maxArbitrations = clampInt(input.maxArbitrations, 5, 1, 15);

  const world = ctx.world ?? null;
  const catalogById = new Map(ctx.catalog.map(item => [item.id, item]));

  // 1. Cycles (+ Duviri mood cycle)
  const cycles: DailyCycleSummary[] = [];
  const seenCycleIds = new Set<string>();
  for (const cycle of world?.cycles ?? []) {
    const idLower = cycle.id.toLowerCase();
    seenCycleIds.add(idLower);
    const stateKey = cycle.state.toLowerCase();
    const nextKey = cycle.nextState.toLowerCase();
    cycles.push({
      id: cycle.id,
      name: cycle.name,
      state: en ? cycle.state : (stateZh[stateKey] ?? cycle.state),
      stateKey,
      nextState: en ? cycle.nextState : (stateZh[nextKey] ?? cycle.nextState),
      expiry: cycle.expiry,
      remaining: countdown(cycle.expiry, now, en),
    });
  }
  if (!seenCycleIds.has('duviri')) {
    const duv = duviriCycle(now);
    cycles.push({
      id: 'duviri',
      name: en ? 'Duviri' : '双衍王境',
      state: en ? duv.state : (stateZh[duv.state] ?? duv.state),
      stateKey: duv.state,
      nextState: en ? duv.nextState : (stateZh[duv.nextState] ?? duv.nextState),
      expiry: duv.expiry,
      remaining: countdown(duv.expiry, now, en),
    });
  }

  // 2. Arbitrations
  const arbyPrefs = world?.subscriptions
    ? arbitrationPreferences(world.subscriptions)
    : blankArbitrationPreferences();
  const arbySummary = arbitrationSummary(
    world?.arbitrations ?? [],
    arbyPrefs,
    now,
    Boolean(world?.subscriptions?.arbitrationEnabled),
  );
  const upcomingArbys = arbySummary.schedule.filter(e => Date.parse(e.activation) > now);
  const nextHighValueEvent = upcomingArbys.find(e => highValue(e));
  const arbitration = {
    current: arbySummary.current ? formatArbitrationEntry(arbySummary.current, now, en) : null,
    next: arbySummary.next ? formatArbitrationEntry(arbySummary.next, now, en) : null,
    nextHighValue: nextHighValueEvent ? formatArbitrationEntry(nextHighValueEvent, now, en) : null,
    upcoming: upcomingArbys.slice(0, maxArbitrations).map(e => formatArbitrationEntry(e, now, en)),
  };

  // 3. Fissures
  const activeFissures = (world?.fissures ?? [])
    .filter(e => active(e, now))
    .sort((a, b) => {
      const scoreDiff = scoreFissure(b) - scoreFissure(a);
      if (scoreDiff !== 0) return scoreDiff;
      const expiryDiff = Date.parse(b.expiry) - Date.parse(a.expiry);
      if (expiryDiff !== 0) return expiryDiff;
      return a.node.localeCompare(b.node);
    })
    .slice(0, maxFissures)
    .map<DailyFissureEntry>(e => ({
      id: e.id,
      tier: e.tier ?? null,
      tierLabel: e.tier ? fissureTierLabel(e.tier, en) : '',
      node: e.node,
      planet: e.planet,
      missionType: e.missionType,
      missionLabel: en ? e.missionType : (missionZh[e.missionType] ?? e.missionType),
      steelPath: e.steelPath,
      voidStorm: Boolean(e.voidStorm),
      expiry: e.expiry,
      remaining: countdown(e.expiry, now, en),
    }));

  // 4. High-value reward missions (invasions / alerts / events)
  const rawActiveRewards = (world?.rewardMissions ?? []).filter(row => activeReward(row, now));
  const hasHighValueCategory = (cats: string[]) =>
    cats.some(c => c === 'catalyst' || c === 'reactor' || c === 'exilus' || c === 'weapon');
  const needsParentForRewards = rawActiveRewards.some(row =>
    row.rewards.some(r => r.category === 'weapon' || catalogById.get(r.id)?.category === 'component'),
  );
  const rewardParentIndex = needsParentForRewards ? buildParentIndex(ctx.catalog) : null;

  const scoredRewardMissions = rawActiveRewards
    .map(row => {
      const highValueCategories = [
        ...new Set(
          row.rewards
            .map(r => r.category)
            .filter(c => c === 'catalyst' || c === 'reactor' || c === 'exilus' || c === 'weapon'),
        ),
      ];
      const topWeight = Math.max(
        0,
        ...row.rewards.map(r => REWARD_CATEGORY_WEIGHT[r.category] ?? 0),
      );
      return { row, highValueCategories, topWeight };
    })
    .filter(item => hasHighValueCategory(item.highValueCategories))
    .sort((a, b) => b.topWeight - a.topWeight || a.row.node.localeCompare(b.row.node))
    .slice(0, 10)
    .map<DailyRewardMissionEntry>(({ row, highValueCategories }) => ({
      id: row.id,
      kind: row.kind,
      node: row.node,
      planet: row.planet,
      missionType: row.missionType,
      missionLabel: en ? row.missionType : (missionZh[row.missionType] ?? row.missionType),
      faction: row.faction,
      expiry: row.expiry,
      remaining: row.expiry ? countdown(row.expiry, now, en) : null,
      progressPercent: row.progressPercent,
      highValueCategories,
      rewards: row.rewards.map(reward => {
        const catItem = catalogById.get(reward.id);
        const parents = (rewardParentIndex?.get(reward.id) ?? [])
          .map(edge => catalogById.get(edge.itemId))
          .filter((item): item is AssistantCatalogItem => Boolean(item));
        return {
          id: reward.id,
          name: rewardDisplayName(reward, catItem, parents, en),
          quantity: reward.quantity,
          category: reward.category,
        };
      }),
    }));

  // 5. Bounties
  const bountyOrder = new Map<string, number>(
    BOUNTY_SYNDICATE_ORDER.map((tag, idx) => [tag, idx]),
  );
  const bounties: DailyBountySummary[] = (world?.bounties ?? [])
    .map(syn => {
      const activeJobs = syn.jobs.filter(job => isBountyActive(job.activation, job.expiry, now));
      const synActive = isBountyActive(syn.activation, syn.expiry, now) || activeJobs.length > 0;
      return { syn, activeJobs, synActive };
    })
    .filter(item => item.synActive)
    .sort((a, b) => {
      const orderA = bountyOrder.get(a.syn.tag) ?? 99;
      const orderB = bountyOrder.get(b.syn.tag) ?? 99;
      if (orderA !== orderB) return orderA - orderB;
      return a.syn.tag.localeCompare(b.syn.tag);
    })
    .slice(0, maxBounties)
    .map(({ syn, activeJobs }) => {
      const sortedJobs = [...activeJobs].sort(
        (a, b) => b.standingTotal - a.standingTotal || b.tierIndex - a.tierIndex,
      );
      const top = sortedJobs[0];
      return {
        tag: syn.tag,
        name: en ? syn.nameEn : syn.nameZh,
        hub: en ? syn.hubEn : syn.hubZh,
        rotation: syn.rotation,
        vaultRotation: syn.vaultRotation,
        expiry: syn.expiry,
        remaining: countdown(syn.expiry, now, en),
        activeJobCount: activeJobs.length,
        topTier: top
          ? {
              tierKey: top.tierKey,
              tierLabel: en ? top.tierLabelEn : top.tierLabelZh,
              standingTotal: top.standingTotal,
              isSteelPath: top.isSteelPath,
            }
          : null,
      };
    });

  // 6. Void Trader (Baro Ki'Teer)
  const upcomingTrader = (world?.voidTraders ?? [])
    .filter(t => {
      const exp = parseMongoMs(t.Expiry);
      return Number.isFinite(exp) && exp > now;
    })
    .sort((a, b) => parseMongoMs(a.Activation) - parseMongoMs(b.Activation))[0];
  let voidTrader: DailyVoidTraderSummary | null = null;
  if (upcomingTrader) {
    const actMs = parseMongoMs(upcomingTrader.Activation);
    const expMs = parseMongoMs(upcomingTrader.Expiry);
    const present = Number.isFinite(actMs) && actMs <= now;
    const activation = Number.isFinite(actMs) ? new Date(actMs).toISOString() : '';
    const expiry = new Date(expMs).toISOString();
    voidTrader = {
      present,
      node: upcomingTrader.Node,
      activation,
      expiry,
      remaining: countdown(present ? expiry : activation, now, en),
      manifestCount: present ? (upcomingTrader.Manifest?.length ?? 0) : 0,
    };
  }

  const routineInventoryInput: RoutineInventoryInput | null = ctx.inventory
    ? {
        complete: ctx.inventory.complete,
        masteryRank: ctx.inventory.masteryRank ?? null,
        masteryAccount: ctx.inventory.masteryAccount ?? null,
        counts: ctx.inventory.counts ?? {},
        ranks: ctx.inventory.ranks,
        pendingRecipes: ctx.inventory.pending ?? null,
        standing: ctx.standing ?? null,
        activity: ctx.inventory.activity ?? null,
      }
    : null;
  const routineUnlocks = evaluateRoutineUnlocks(routineInventoryInput);
  const circuitProgress = evaluateCircuitTrackProgress(
    ctx.inventory?.activity ?? null,
    routineUnlocks,
    now,
  );

  // 7. Weekly Circuit
  const activeCircuit = (world?.circuit ?? []).find(schedule => {
    const actMs = parseMongoMs(schedule.Activation);
    const expMs = parseMongoMs(schedule.Expiry);
    return Number.isFinite(actMs) && Number.isFinite(expMs) && actMs <= now && expMs > now;
  });
  let circuit: DailyCircuitSummary | null = null;
  if (activeCircuit) {
    const expIso = new Date(parseMongoMs(activeCircuit.Expiry)).toISOString();
    const catalogByLowerName = new Map<string, AssistantCatalogItem>();
    for (const item of ctx.catalog) {
      const key = item.name.toLowerCase();
      if (!catalogByLowerName.has(key)) catalogByLowerName.set(key, item);
    }
    const circuitSnapshot = ctx.inventory
      ? {
          ranks: ctx.inventory.ranks ? { ...ctx.inventory.ranks } : undefined,
          helminth: ctx.inventory.helminth ? [...ctx.inventory.helminth] : null,
        }
      : null;
    const incarnonList = ctx.inventory?.incarnonInstalled
      ? [...ctx.inventory.incarnonInstalled]
      : null;
    const circuitItems = ctx.catalog.map(i => ({ id: i.id, name: i.name }));

    const normalCategory = activeCircuit.CategoryChoices.find(c => c.Category === 'EXC_NORMAL');
    const hardCategory = activeCircuit.CategoryChoices.find(c => c.Category === 'EXC_HARD');

    const normalWarframes = (normalCategory?.Choices ?? []).map(choiceName => {
      const item = catalogByLowerName.get(choiceName.toLowerCase());
      const wfStatus = circuitWarframeStatus(
        circuitSnapshot,
        item ? { id: item.id, maxRank: item.maxRank ?? 30 } : undefined,
      );
      const entry: DailyCircuitSummary['normalWarframes'][number] = {
        name: choiceName,
        mastered: wfStatus.mastered,
        subsumed: wfStatus.subsumed,
        complete: wfStatus.complete,
      };
      const zh = cleanZh(item?.zh);
      if (zh) entry.zh = zh;
      if (item?.id) entry.itemId = item.id;
      return entry;
    });

    const steelPathIncarnons = (hardCategory?.Choices ?? []).map(choiceName => {
      const item = catalogByLowerName.get(choiceName.toLowerCase());
      const installed = installedCircuitIncarnon(incarnonList, choiceName, circuitItems);
      const owned = installed || (item ? (resolveCatalogOwned(item, ctx.inventory) ?? 0) > 0 : false);
      const entry: DailyCircuitSummary['steelPathIncarnons'][number] = {
        name: choiceName,
        installed,
        owned,
      };
      const zh = cleanZh(item?.zh);
      if (zh) entry.zh = zh;
      if (item?.id) entry.itemId = item.id;
      return entry;
    });

    circuit = {
      expiry: expIso,
      remaining: countdown(expIso, now, en),
      normalTrackCompleted: circuitProgress.normal.completed,
      steelPathUnlocked: circuitProgress.steelPathUnlocked,
      steelPathTrackCompleted: circuitProgress.steelPath.completed,
      normalWarframes,
      steelPathIncarnons,
    };
  }

  // 8. Daily Standing Remaining
  const standingSnapshot = ctx.standing ?? null;
  const standingCurrent = Boolean(
    standingSnapshot && dailyIsCurrent(standingSnapshot.capturedAt, now),
  );
  const remainingPools: DailyStandingPool[] = [];
  if (standingCurrent && standingSnapshot) {
    const affiliationByTag = new Map(
      standingSnapshot.affiliations.map(aff => [aff.tag, aff]),
    );
    const seenKeys = new Set<string>();
    const metasByKey = new Map<string, SyndicateMeta[]>();

    for (const meta of ctx.syndicates ?? []) {
      if (!meta.dailyKey) continue;
      const list = metasByKey.get(meta.dailyKey) ?? [];
      list.push(meta);
      metasByKey.set(meta.dailyKey, list);
    }

    for (const [dailyKey, metas] of metasByKey.entries()) {
      seenKeys.add(dailyKey);
      const tags = metas.map(m => m.tag);
      if (!isStandingPoolActionable(dailyKey, tags, routineInventoryInput, standingSnapshot)) {
        continue;
      }
      const rem = dailyRemaining(standingSnapshot, dailyKey, now);
      if (rem === null || rem <= 0) continue;
      const isSharedPledge = metas.length > 1 && metas.every(m => m.group === 'pledge');
      const primary = metas[0];
      const aff = metas.length === 1 ? affiliationByTag.get(primary.tag) : undefined;
      remainingPools.push({
        dailyKey,
        name: isSharedPledge
          ? en
            ? 'Pledge Syndicates'
            : '六大宣誓集团'
          : en
            ? primary.name
            : cleanZh(primary.zh) ?? primary.name,
        tags,
        remaining: rem,
        rank: aff?.rank ?? null,
      });
    }

    for (const key of Object.keys(standingSnapshot.dailyRemaining)) {
      if (seenKeys.has(key)) continue;
      if (!isStandingPoolActionable(key, [], routineInventoryInput, standingSnapshot)) {
        continue;
      }
      const rem = dailyRemaining(standingSnapshot, key, now);
      if (rem === null || rem <= 0) continue;
      remainingPools.push({
        dailyKey: key,
        name: key,
        tags: [],
        remaining: rem,
        rank: null,
      });
    }

    remainingPools.sort((a, b) => b.remaining - a.remaining || a.name.localeCompare(b.name));
  }

  // 9. Account Summary
  const favoriteIds = ctx.inventory?.favorites ?? [];
  const pendingCraftsCount = Object.values(ctx.inventory?.pending ?? {}).reduce(
    (sum, value) => sum + (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0),
    0,
  );
  const topFavorites = favoriteIds.slice(0, 8).map(id => {
    const item = catalogById.get(id);
    const entry: DailySnapshotResult['accountSummary']['topFavorites'][number] = {
      id,
      name: item?.name ?? id.split('/').at(-1) ?? id,
      owned: item ? resolveCatalogOwned(item, ctx.inventory) : (ctx.inventory?.counts?.[id] ?? null),
    };
    const zh = cleanZh(item?.zh);
    if (zh) entry.zh = zh;
    if (item?.category) entry.category = item.category;
    return entry;
  });

  // 10. Deterministic Suggested Priorities
  const suggestedPriorities: DailyPriority[] = [];

  for (const mission of scoredRewardMissions) {
    if (
      mission.highValueCategories.includes('catalyst') ||
      mission.highValueCategories.includes('reactor') ||
      mission.highValueCategories.includes('exilus')
    ) {
      const rewardLabels = mission.rewards.map(r => r.name).join(' / ');
      suggestedPriorities.push({
        kind: 'reward_mission',
        urgency: 'high',
        title: en ? `High-value reward: ${rewardLabels}` : `高价值奖励：${rewardLabels}`,
        detail: `${mission.node} (${mission.planet}) · ${mission.missionLabel}${mission.remaining ? ` · ${mission.remaining}` : ''}`,
      });
    }
  }

  if (arbitration.current?.highValue) {
    const cur = arbitration.current;
    suggestedPriorities.push({
      kind: 'arbitration',
      urgency: 'high',
      title: en
        ? `Active ${cur.rating}-tier Arbitration: ${cur.node}`
        : `当前 ${cur.rating} 级仲裁：${cur.node}`,
      detail: `${cur.planet} · ${cur.missionLabel} · ${cur.factionLabel} · ${cur.remaining}`,
    });
  } else if (arbitration.nextHighValue) {
    const nextHv = arbitration.nextHighValue;
    const startsInMs = Date.parse(nextHv.activation) - now;
    if (Number.isFinite(startsInMs) && startsInMs <= 2 * 3600_000) {
      suggestedPriorities.push({
        kind: 'arbitration',
        urgency: 'medium',
        title: en
          ? `Upcoming ${nextHv.rating}-tier Arbitration in ${nextHv.remaining}`
          : `即将开启 ${nextHv.rating} 级仲裁（${nextHv.remaining}后）`,
        detail: `${nextHv.node} (${nextHv.planet}) · ${nextHv.missionLabel}`,
      });
    }
  }

  if (voidTrader?.present) {
    suggestedPriorities.push({
      kind: 'void_trader',
      urgency: 'medium',
      title: en ? `Baro Ki'Teer is present` : `虚空商人已抵达`,
      detail: `${voidTrader.node} · ${en ? 'Leaves in' : '距离离开'} ${voidTrader.remaining}`,
    });
  }

  const cetusNight = cycles.find(
    c => (c.id.toLowerCase().includes('cetus') || c.id.toLowerCase().includes('earth')) && c.stateKey === 'night',
  );
  if (cetusNight) {
    suggestedPriorities.push({
      kind: 'cycle',
      urgency: 'medium',
      title: en ? `Cetus Night active (${cetusNight.remaining})` : `夜灵平野夜晚中（剩余 ${cetusNight.remaining}）`,
      detail: en ? 'Good window for Eidolon hunts.' : '适合进行夜灵狩猎。',
    });
  }

  if (remainingPools.length > 0) {
    const totalRemaining = remainingPools.reduce((sum, p) => sum + p.remaining, 0);
    const preview = remainingPools
      .slice(0, 3)
      .map(p => `${p.name} ${p.remaining.toLocaleString()}`)
      .join(' · ');
    suggestedPriorities.push({
      kind: 'standing',
      urgency: 'medium',
      title: en
        ? `Daily standing remaining across ${remainingPools.length} pool(s)`
        : `${remainingPools.length} 个集团尚有每日声望额度`,
      detail: `${preview} (${en ? 'Total' : '总计'} ${totalRemaining.toLocaleString()})`,
    });
  }

  if (circuit && circuitProgress.duviriUnlocked) {
    const incompleteWf = circuit.normalWarframes.filter(w => !w.complete);
    const unownedIncarnons = circuit.steelPathIncarnons.filter(i => !i.owned && !i.installed);
    const needNormal = !circuitProgress.normal.completed && incompleteWf.length > 0;
    const needSteel =
      circuitProgress.steelPathUnlocked &&
      !circuitProgress.steelPath.completed &&
      unownedIncarnons.length > 0;
    if (needNormal || needSteel) {
      const detailParts: string[] = [];
      if (needNormal) {
        detailParts.push(
          en
            ? `Normal Circuit: ${incompleteWf.length} uncompleted Warframe(s) (pick 1 track/week)`
            : `普通回廊可选 ${incompleteWf.length} 个未精通战甲（本周限选 1 条）`,
        );
      }
      if (needSteel) {
        detailParts.push(
          en
            ? `Steel Path Circuit: ${unownedIncarnons.length} unowned Incarnon(s)`
            : `钢铁回廊可选 ${unownedIncarnons.length} 个未拥有灵化`,
        );
      }
      suggestedPriorities.push({
        kind: 'circuit',
        urgency: 'medium',
        title: en ? `Weekly Circuit ends in ${circuit.remaining}` : `本周回廊剩余 ${circuit.remaining}`,
        detail: detailParts.join(' · '),
      });
    }
  }

  const unownedFavorites = topFavorites.filter(f => f.owned === 0 || f.owned === null);
  if (unownedFavorites.length > 0) {
    const names = unownedFavorites
      .slice(0, 3)
      .map(f => itemName(f, en))
      .join('、');
    suggestedPriorities.push({
      kind: 'favorites',
      urgency: 'low',
      title: en
        ? `${unownedFavorites.length} favorite goal(s) still uncompleted`
        : `${unownedFavorites.length} 个收藏目标尚未完成`,
      detail: names,
    });
  }

  const routineRec = buildTodayRecommendation({
    inventory: routineInventoryInput,
    catalog: ctx.catalog,
    world,
    syndicates: ctx.syndicates,
    prefs: ctx.routinePrefs ?? defaultRoutineAdvisorPreferences(),
    now,
    en,
  });

  return {
    generatedAt: new Date(now).toISOString(),
    nextDailyReset: nextDailyReset(now),
    worldUpdatedAt: world?.updatedAt ?? null,
    worldStale: world ? Boolean(world.stale) : true,
    cycles,
    arbitration,
    fissures: activeFissures,
    rewardMissions: scoredRewardMissions,
    bounties,
    voidTrader,
    circuit,
    standing: {
      current: standingCurrent,
      capturedAt: standingSnapshot?.capturedAt ?? null,
      remainingPools,
    },
    accountSummary: {
      favoritesCount: favoriteIds.length,
      pendingCraftsCount,
      topFavorites,
    },
    suggestedPriorities: suggestedPriorities.slice(0, 8),
    todayOneLiner: en ? routineRec.headlineEn : routineRec.headlineZh,
    cryoticNeed: {
      known: routineRec.cryotic.known,
      owned: routineRec.cryotic.owned,
      totalNeeded: routineRec.cryotic.totalNeeded,
      deficit: routineRec.cryotic.deficit,
      insufficient: routineRec.cryotic.insufficient,
      topItems: routineRec.cryotic.topItems.slice(0, 3).map(item => ({
        name: itemName(item, en),
        cryotic: item.cryotic,
      })),
    },
    routineSummary: {
      unfinishedDailyCount: routineRec.unfinishedDailyCount,
      unfinishedWeeklyCount: routineRec.unfinishedWeeklyCount,
      unfinishedTasks: routineRec.tasks
        .filter(t => t.status !== 'done')
        .slice(0, 10)
        .map(t => ({
          id: t.id,
          period: t.period,
          title: en ? t.titleEn : t.titleZh,
          summary: en ? t.summaryEn : t.summaryZh,
          current: t.current,
          target: t.target,
          status: t.status,
        })),
    },
    recommendedFissures: routineRec.fissures.items.slice(0, 5).map(item => ({
      tierLabel: item.tierLabel,
      missionLabel: item.missionLabel,
      node: item.event.node,
      planet: item.event.planet,
      steelPath: item.event.steelPath,
      remaining: item.remaining,
      reason: en ? item.reasonEn : item.reasonZh,
      matchedSubscription: item.matchedSubscription,
    })),
  };
}

/**
 * Tool 4: Resolve primary & alternate Wiki links safely (pure; never invokes browser directly).
 */
export function resolveWikiAction(
  ctx: AssistantContext,
  input: ResolveWikiActionInput,
): ResolveWikiActionResult {
  const itemId = input.itemId?.trim() ?? '';
  const query = input.query?.trim() ?? '';
  const fallbackLang = ctx.defaultLang ?? 'zh';
  const resolvedLang: WikiLanguage =
    input.lang === 'zh' || input.lang === 'en'
      ? input.lang
      : query
        ? detectAssistantLanguage(query, fallbackLang)
        : fallbackLang;

  const catalogById = new Map(ctx.catalog.map(item => [item.id, item]));
  let matchedItem: AssistantCatalogItem | undefined;

  if (itemId) {
    matchedItem = catalogById.get(itemId);
  }
  if (!matchedItem && query) {
    const ranked = rankCatalogItems(ctx.catalog, [query], {
      includeComponents: COMPONENT_QUERY_HINT.test(query),
    });
    const best = ranked[0];
    if (best && (best.baseScore >= 660 || ranked.length === 1 || (best.baseScore >= 420 && best.score - (ranked[1]?.score ?? 0) >= 60))) {
      matchedItem = best.item;
    }
  }

  let primary: ResolvedWikiLink;
  let alternate: ResolvedWikiLink;

  if (matchedItem) {
    const parent = isComponentOrBlueprint(matchedItem)
      ? resolveWikiParent(
          matchedItem.id,
          new Map<string, WikiCatalogItem>(ctx.catalog.map(item => [item.id, item])),
          buildParentIndex(ctx.catalog),
          id => getOfficialWiki(ctx, id),
        )
      : undefined;

    [primary, alternate] = resolveWikiLinks(
      {
        id: matchedItem.id,
        name: matchedItem.name,
        zh: cleanZh(matchedItem.zh),
        category: matchedItem.category,
        officialWiki: getOfficialWiki(ctx, matchedItem.id, matchedItem),
        parent,
        huijiMap: ctx.huijiMap,
      },
      resolvedLang,
    );
  } else {
    const fallbackTerm = query || itemId.split('/').at(-1) || itemId;
    const isZhTerm = detectAssistantLanguage(fallbackTerm, resolvedLang) === 'zh';
    [primary, alternate] = resolveWikiLinks(
      {
        id: itemId || undefined,
        name: fallbackTerm,
        zh: isZhTerm ? fallbackTerm : undefined,
        huijiMap: ctx.huijiMap,
      },
      resolvedLang,
    );
  }

  const openAllowed =
    validateWikiUrl(primary.url, primary.provider) !== null && isSupportedWikiUrl(primary.url);

  const result: ResolveWikiActionResult = {
    language: resolvedLang,
    primary,
    alternate,
    openRequested: Boolean(input.openBrowser),
    openAllowed,
    opened: false,
  };

  if (matchedItem) {
    result.matchedItem = {
      id: matchedItem.id,
      name: matchedItem.name,
      ...(cleanZh(matchedItem.zh) ? { zh: cleanZh(matchedItem.zh) } : {}),
      ...(matchedItem.category ? { category: matchedItem.category } : {}),
    };
  }

  return result;
}

const FORMA_BLUEPRINT_ID = '/Lotus/Types/Recipes/Components/FormaBlueprint';
const MAX_FAVORITE_BATCH = 10;
const VALID_SLUG_RE = /^[a-z0-9_]+$/;

const VALID_APP_PAGES: ReadonlySet<AssistantAppPage> = new Set<AssistantAppPage>([
  'foundry',
  'mastery',
  'inventory',
  'relic',
  'resources',
  'planner',
  'rivens',
  'market',
  'analytics',
  'routine',
  'arbitrations',
  'bounties',
  'overview',
  'world',
  'settings',
  'help',
]);

const EXTRA_PAGE_VIEWS: Readonly<Record<string, readonly { view: string; zh: string; en: string }[]>> = {
  arbitrations: [
    { view: 'schedule', zh: '排期', en: 'Schedule' },
    { view: 'history', zh: '历史记录', en: 'History' },
    { view: 'preferences', zh: '偏好设置', en: 'Preferences' },
  ],
  planner: [{ view: 'farm-routes', zh: '刷图路线', en: 'Farm Routes' }],
  rivens: [{ view: 'mine', zh: '我的合约', en: 'My contracts' }],
  settings: [
    { view: 'general', zh: '常规', en: 'General' },
    { view: 'overlays', zh: '游戏内浮窗', en: 'Overlays' },
    { view: 'notifications', zh: '提醒订阅', en: 'Notifications' },
    { view: 'ordis', zh: 'Ordis 设置', en: 'Ordis' },
    { view: 'themes', zh: '主题工坊', en: 'Themes' },
    { view: 'premium', zh: '数据与账户', en: 'Data & Accounts' },
  ],
};

const EXTRA_PAGE_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  world: { zh: '世界状态', en: 'World State' },
  settings: { zh: '全局设置', en: 'Settings' },
};

const VALID_RELIC_ERAS: ReadonlySet<string> = new Set(['Lith', 'Meso', 'Neo', 'Axi', 'Requiem']);

function stripRichTags(text: string | undefined, maxLen = 360): string | undefined {
  if (!text || typeof text !== 'string') return undefined;
  const cleaned = text
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function lookupMarketSlug(
  ctx: AssistantContext,
  itemId: string,
  explicitSlug?: string | null,
): string | null {
  const candidates = [
    explicitSlug,
    ctx.tradableSlugs?.[itemId],
    ctx.masterySources?.marketSlugs?.[itemId],
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim().toLowerCase();
      if (trimmed && VALID_SLUG_RE.test(trimmed)) return trimmed;
    }
  }
  return null;
}

function lookupMarketPrice(
  ctx: AssistantContext,
  itemId: string,
  explicitSlug?: string | null,
): number | null {
  const prices = ctx.marketPrices;
  if (!prices) return null;
  const direct = prices[itemId];
  if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) return direct;
  const slug = lookupMarketSlug(ctx, itemId, explicitSlug);
  if (slug) {
    const bySlug = prices[slug];
    if (typeof bySlug === 'number' && Number.isFinite(bySlug) && bySlug > 0) return bySlug;
  }
  return null;
}

function resolveCatalogItemByIdOrQuery(
  ctx: AssistantContext,
  itemId?: string,
  query?: string,
): { item?: AssistantCatalogItem; suggestions: SearchItemMatch[] } {
  const trimmedId = itemId?.trim() ?? '';
  const trimmedQuery = query?.trim() ?? '';
  if (trimmedId) {
    const exact = ctx.catalog.find(entry => entry.id === trimmedId);
    if (exact) return { item: exact, suggestions: [] };
  }
  if (!trimmedQuery) {
    return { suggestions: [] };
  }
  const ranked = rankCatalogItems(ctx.catalog, [trimmedQuery], {
    includeComponents: COMPONENT_QUERY_HINT.test(trimmedQuery),
  });
  const best = ranked[0];
  if (
    best &&
    (best.baseScore >= 660 ||
      ranked.length === 1 ||
      (best.baseScore >= 420 && best.score - (ranked[1]?.score ?? 0) >= 60))
  ) {
    return { item: best.item, suggestions: [] };
  }
  const suggestions = searchItems(ctx, { queries: [trimmedQuery], limit: 5 }).items;
  return { suggestions };
}

function collectRelatedRewardIds(
  ctx: AssistantContext,
  item: AssistantCatalogItem,
): Set<string> {
  const ids = new Set<string>([item.id]);
  for (const part of item.recipe?.parts ?? []) {
    ids.add(part.itemId);
  }
  for (const part of item.displayParts ?? []) {
    ids.add(part.itemId);
  }
  const source = ctx.masterySources?.items?.[item.id];
  for (const part of source?.parts ?? []) {
    ids.add(part.itemId);
    if (part.ownedItemId) ids.add(part.ownedItemId);
  }
  // If inspecting a built component (ownedItemId), include its blueprint itemId too.
  for (const parentSource of Object.values(ctx.masterySources?.items ?? {})) {
    for (const part of parentSource.parts) {
      if (part.ownedItemId === item.id) {
        ids.add(part.itemId);
      }
    }
  }
  // Also expand one hop into component sub-recipes (e.g. ChassisComponent -> ChassisBlueprint).
  const catalogById = new Map(ctx.catalog.map(c => [c.id, c]));
  for (const candidateId of [...ids]) {
    const sub = catalogById.get(candidateId);
    for (const subPart of sub?.recipe?.parts ?? []) {
      if (isComponentOrBlueprint(catalogById.get(subPart.itemId) ?? { id: subPart.itemId, name: subPart.itemId })) {
        ids.add(subPart.itemId);
      }
    }
  }
  return ids;
}

function toRelicInventory(
  inventory: AssistantInventorySnapshot | null | undefined,
): RelicInventory | null {
  if (!inventory) return null;
  return {
    complete: Boolean(inventory.complete),
    counts: sanitizeCountMap(inventory.counts),
    favorites: inventory.favorites ? [...inventory.favorites] : undefined,
    ranks: inventory.ranks ? sanitizeCountMap(inventory.ranks) : undefined,
    masteryAccount: inventory.masteryAccount ?? null,
  };
}

function toMasterySnapshot(
  inventory: AssistantInventorySnapshot | null | undefined,
): MasterySnapshot | null {
  if (!inventory) return null;
  return {
    masteryRank: inventory.masteryRank ?? null,
    credits: inventory.credits ?? null,
    complete: Boolean(inventory.complete),
    counts: sanitizeCountMap(inventory.counts),
    ranks: sanitizeCountMap(inventory.ranks),
    favorites: [...(inventory.favorites ?? [])],
    pendingRecipes: inventory.pending ? sanitizeCountMap(inventory.pending) : null,
    playerProfile: inventory.playerProfile ?? null,
    masteryAccount: inventory.masteryAccount ?? null,
  };
}

function toMasteryItem(item: AssistantCatalogItem): MasteryItem {
  const cat = (item.category ?? '').toLowerCase();
  const defaultXpPerRank =
    cat === 'warframe' || cat === 'archwing' || cat === 'pet' || cat === 'sentinel' ? 200 : 100;
  return {
    id: item.id,
    name: item.name,
    zh: cleanZh(item.zh) ?? '',
    category: item.category ?? '',
    maxRank: item.maxRank ?? 0,
    xpPerRank: item.xpPerRank ?? defaultXpPerRank,
    prime: Boolean(item.prime),
    masteryReq: item.masteryReq,
    displayParts: item.displayParts
      ? item.displayParts.map(p => ({ itemId: p.itemId, quantity: p.quantity }))
      : undefined,
    recipe: item.recipe
      ? {
          parts: item.recipe.parts.map(p => ({
            itemId: p.itemId,
            quantity: p.quantity,
            reusable: p.reusable,
          })),
        }
      : undefined,
  };
}

function computeRelicExpectedPlatinum(
  ctx: AssistantContext,
  relic: Relic,
  players = 4,
): number | null {
  const prices: Record<string, number | null> = {};
  let pricedWeight = 0;
  let weightedSum = 0;
  let anyPositivePrice = false;

  for (const reward of relic.rewards) {
    if (reward.id === FORMA_BLUEPRINT_ID) {
      prices[reward.id] = 0;
      continue;
    }
    const price = lookupMarketPrice(ctx, reward.id, reward.marketSlug);
    if (price !== null) {
      prices[reward.id] = price;
      anyPositivePrice = true;
      pricedWeight += reward.chance;
      weightedSum += (reward.chance / 100) * price;
    } else if (!reward.marketSlug && !lookupMarketSlug(ctx, reward.id)) {
      prices[reward.id] = 0;
    } else {
      prices[reward.id] = null;
    }
  }

  const exact = expectedBest(relic, prices, players);
  if (exact !== null) return round1(exact);
  if (anyPositivePrice && pricedWeight > 0) {
    return round1(weightedSum);
  }
  return null;
}

function computeRelicExpectedDucats(relic: Relic, players = 4): number | null {
  const values = relicDucatValues(relic);
  const exact = expectedBest(relic, values, players);
  if (exact !== null) return round1(exact);
  let sum = 0;
  let hasAny = false;
  for (const reward of relic.rewards) {
    const ducats = values[reward.id];
    if (typeof ducats === 'number' && Number.isFinite(ducats) && ducats >= 0) {
      hasAny = true;
      sum += (reward.chance / 100) * ducats;
    }
  }
  return hasAny ? round1(sum) : null;
}

/**
 * Tool 5: Inspect a single item in depth (stats, recipe, upstream uses, drops, relics, price, wiki).
 */
export function inspectItem(
  ctx: AssistantContext,
  input: InspectItemInput,
): InspectItemResult {
  const trimmedId = input.itemId?.trim() ?? '';
  const trimmedQuery = input.query?.trim() ?? '';
  const fallbackLang = ctx.defaultLang ?? 'zh';
  const resolvedLang: WikiLanguage =
    input.lang === 'zh' || input.lang === 'en'
      ? input.lang
      : trimmedQuery
        ? detectAssistantLanguage(trimmedQuery, fallbackLang)
        : fallbackLang;

  const { item, suggestions } = resolveCatalogItemByIdOrQuery(ctx, trimmedId, trimmedQuery);
  if (!item) {
    return {
      found: false,
      ...(trimmedId ? { itemId: trimmedId } : {}),
      ...(trimmedQuery ? { query: trimmedQuery } : {}),
      suggestions,
    };
  }

  const catalogById = new Map(ctx.catalog.map(c => [c.id, c]));
  const invKnown = isInventoryKnown(ctx.inventory);
  const favoriteSet = new Set(ctx.inventory?.favorites ?? []);
  const ownedCount = resolveCatalogOwned(item, ctx.inventory);
  const rankRaw = ctx.inventory?.ranks?.[item.id];
  const rank =
    typeof rankRaw === 'number' && Number.isFinite(rankRaw) && rankRaw >= 0
      ? rankRaw
      : ctx.inventory?.masteryAccount?.ranksComplete
        ? 0
        : null;
  const mastered =
    item.maxRank && item.maxRank > 0 && rank !== null ? rank >= item.maxRank : null;
  const pendingRaw = ctx.inventory?.pending?.[item.id];
  const pending =
    typeof pendingRaw === 'number' && Number.isFinite(pendingRaw) && pendingRaw > 0
      ? Math.floor(pendingRaw)
      : 0;

  // Detail (description, passive, abilities, stats)
  const rawDetail = ctx.itemDetails?.[item.id];
  const detail: NonNullable<InspectItemResult['item']>['detail'] = {};
  const description = stripRichTags(rawDetail?.description, 400);
  if (description) detail.description = description;
  const passive = stripRichTags(rawDetail?.passive, 260);
  if (passive) detail.passive = passive;
  if (Array.isArray(rawDetail?.abilities) && rawDetail.abilities.length > 0) {
    detail.abilities = rawDetail.abilities.slice(0, 6).map(ab => ({
      name: ab.name,
      description: stripRichTags(ab.description, 220) ?? ab.description,
    }));
  }
  if (rawDetail?.stats && typeof rawDetail.stats === 'object') {
    const cleanStats: Record<string, number> = {};
    for (const [k, v] of Object.entries(rawDetail.stats)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        cleanStats[k] = v;
      }
    }
    if (Object.keys(cleanStats).length > 0) detail.stats = cleanStats;
  }

  // Recipe parts (recipe or displayParts fallback)
  let recipe: NonNullable<InspectItemResult['item']>['recipe'] = null;
  const recipePartsSource =
    item.recipe && item.recipe.parts.length > 0
      ? {
          output: item.recipe.output,
          credits: item.recipe.credits,
          seconds: item.recipe.seconds,
          parts: item.recipe.parts,
        }
      : item.displayParts && item.displayParts.length > 0
        ? {
            output: 1,
            credits: undefined,
            seconds: undefined,
            parts: item.displayParts.map(p => ({ itemId: p.itemId, quantity: p.quantity, reusable: undefined })),
          }
        : null;

  if (recipePartsSource) {
    recipe = {
      output: recipePartsSource.output,
      ...(recipePartsSource.credits !== undefined ? { credits: recipePartsSource.credits } : {}),
      ...(recipePartsSource.seconds !== undefined ? { seconds: recipePartsSource.seconds } : {}),
      parts: recipePartsSource.parts.map(part => {
        const partItem = catalogById.get(part.itemId);
        const partOwned = partItem
          ? resolveCatalogOwned(partItem, ctx.inventory)
          : invKnown
            ? (ctx.inventory?.counts?.[part.itemId] ?? 0)
            : null;
        const missing = partOwned !== null ? Math.max(0, part.quantity - partOwned) : null;
        const entry: NonNullable<NonNullable<InspectItemResult['item']>['recipe']>['parts'][number] = {
          itemId: part.itemId,
          name: partItem?.name ?? part.itemId.split('/').at(-1) ?? part.itemId,
          quantity: part.quantity,
          owned: partOwned,
          missing,
        };
        const zh = cleanZh(partItem?.zh);
        if (zh) entry.zh = zh;
        if (part.reusable) entry.reusable = true;
        return entry;
      }),
    };
  }

  // Upstream "used to craft" consumers
  const parentIndex = buildParentIndex(ctx.catalog);
  const usedIn = (parentIndex.get(item.id) ?? [])
    .map(edge => {
      const parent = catalogById.get(edge.itemId);
      const entry: NonNullable<InspectItemResult['item']>['usedIn'][number] = {
        itemId: edge.itemId,
        name: parent?.name ?? edge.itemId.split('/').at(-1) ?? edge.itemId,
        quantity: edge.quantity,
      };
      const zh = cleanZh(parent?.zh);
      if (zh) entry.zh = zh;
      if (parent?.category) entry.category = parent.category;
      return entry;
    })
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 10);

  // Direct drops (itemDetails + farmCatalog direct drops)
  const dropMap = new Map<string, { location: string; chance: number; type?: string; rarity?: string }>();
  for (const drop of rawDetail?.drops ?? []) {
    if (!drop?.location || typeof drop.chance !== 'number' || !Number.isFinite(drop.chance)) continue;
    const key = `${drop.location}|${drop.type ?? ''}`;
    const existing = dropMap.get(key);
    if (!existing || drop.chance > existing.chance) {
      dropMap.set(key, {
        location: drop.location,
        chance: drop.chance,
        ...(drop.type ? { type: drop.type } : {}),
        ...(drop.rarity ? { rarity: drop.rarity } : {}),
      });
    }
  }
  const farmEntry = (ctx.farmCatalog ?? []).find(entry => entry.id === item.id);
  for (const drop of farmEntry?.drops ?? []) {
    if (drop.relicName || !drop.location) continue;
    const chance = typeof drop.chance === 'number' && Number.isFinite(drop.chance) ? drop.chance : 0;
    const key = `${drop.location}|${drop.reward ?? ''}`;
    const existing = dropMap.get(key);
    if (!existing || chance > existing.chance) {
      dropMap.set(key, {
        location: drop.rotation ? `${drop.location}, Rotation ${drop.rotation}` : drop.location,
        chance,
        ...(drop.reward ? { type: drop.reward } : {}),
      });
    }
  }
  const drops = [...dropMap.values()]
    .sort((a, b) => b.chance - a.chance || a.location.localeCompare(b.location))
    .slice(0, 10);

  // Relics containing this item or its component parts
  const targetRewardIds = collectRelatedRewardIds(ctx, item);
  const relicInv = toRelicInventory(ctx.inventory);
  const mergedRelics = mergeRelicAliases(ctx.relics ?? []);
  const matchingRelics = mergedRelics.filter(relic =>
    relic.rewards.some(reward => targetRewardIds.has(reward.id)),
  );
  const relicGroups = groupRelics(matchingRelics);
  const relics: InspectItemRelicSource[] = [];

  for (const group of relicGroups) {
    const sample = group.variants[0];
    const ownedByRefinement: Record<string, number> = {};
    let ownedTotal: number | null = invKnown ? 0 : null;
    for (const variant of group.variants) {
      const count = relicOwned(relicInv, variant);
      if (count !== null) {
        if (count > 0) ownedByRefinement[variant.refinement] = count;
        ownedTotal = (ownedTotal ?? 0) + count;
      }
    }

    const rewardIdsInGroup = new Set<string>();
    for (const variant of group.variants) {
      for (const reward of variant.rewards) {
        if (targetRewardIds.has(reward.id)) rewardIdsInGroup.add(reward.id);
      }
    }

    const intactVariant = group.variants.find(v => v.refinement === 'Intact') ?? sample;
    const radiantVariant = group.variants.find(v => v.refinement === 'Radiant') ?? sample;

    for (const rewardId of rewardIdsInGroup) {
      const intactReward = intactVariant.rewards.find(r => r.id === rewardId);
      const radiantReward = radiantVariant.rewards.find(r => r.id === rewardId);
      const anyReward = intactReward ?? radiantReward;
      if (!anyReward) continue;
      const rewardCatalog = catalogById.get(rewardId);
      const entry: InspectItemRelicSource = {
        base: group.base,
        era: sample.era,
        vaulted: sample.vaulted,
        rewardItemId: rewardId,
        rewardName: rewardCatalog?.name ?? anyReward.name,
        intactChance: intactReward ? intactReward.chance : null,
        radiantChance: radiantReward ? radiantReward.chance : null,
        ownedTotal,
        ownedByRefinement,
      };
      const zh = cleanZh(rewardCatalog?.zh);
      if (zh) entry.rewardZh = zh;
      relics.push(entry);
    }
  }

  relics.sort((a, b) => {
    const ownedDiff = (b.ownedTotal ?? -1) - (a.ownedTotal ?? -1);
    if (ownedDiff !== 0) return ownedDiff;
    const vaultA = a.vaulted === false ? 0 : a.vaulted === null ? 1 : 2;
    const vaultB = b.vaulted === false ? 0 : b.vaulted === null ? 1 : 2;
    if (vaultA !== vaultB) return vaultA - vaultB;
    const chanceDiff = (b.radiantChance ?? 0) - (a.radiantChance ?? 0);
    if (chanceDiff !== 0) return chanceDiff;
    return a.base.localeCompare(b.base, undefined, { numeric: true });
  });

  // Market info (also check set slug if item is a Prime parent with a matching inventory set)
  const matchingSet = (ctx.inventorySets ?? []).find(s => s.parentId === item.id);
  const slug = lookupMarketSlug(ctx, item.id, matchingSet?.slug);
  const price = lookupMarketPrice(ctx, item.id, slug);

  // Wiki links
  const parent = isComponentOrBlueprint(item)
    ? resolveWikiParent(
        item.id,
        new Map<string, WikiCatalogItem>(ctx.catalog.map(c => [c.id, c])),
        parentIndex,
        id => getOfficialWiki(ctx, id),
      )
    : undefined;
  const [primary, alternate] = resolveWikiLinks(
    {
      id: item.id,
      name: item.name,
      zh: cleanZh(item.zh),
      category: item.category,
      officialWiki: getOfficialWiki(ctx, item.id, item),
      parent,
      huijiMap: ctx.huijiMap,
    },
    resolvedLang,
  );

  const zh = cleanZh(item.zh);
  return {
    found: true,
    item: {
      id: item.id,
      name: item.name,
      ...(zh ? { zh } : {}),
      ...(item.category ? { category: item.category } : {}),
      ...(item.prime !== undefined ? { prime: item.prime } : {}),
      ...(item.masteryReq !== undefined ? { masteryReq: item.masteryReq } : {}),
      ...(item.maxRank !== undefined ? { maxRank: item.maxRank } : {}),
      ...(item.vaulted !== undefined ? { vaulted: item.vaulted } : {}),
      ownership: {
        inventoryKnown: invKnown,
        owned: ownedCount,
        rank,
        mastered,
        pending,
        favorite: favoriteSet.has(item.id),
      },
      detail,
      recipe,
      usedIn,
      drops,
      relics: relics.slice(0, 12),
      market: {
        slug,
        price,
        tradable: Boolean(slug),
      },
      wiki: {
        primary,
        alternate,
      },
    },
  };
}

/**
 * Tool 6: Analyze Mastery Rank progress and recommend fastest / relic / cheapest XP gains.
 */
export function analyzeMastery(
  ctx: AssistantContext,
  input: AnalyzeMasteryInput = {},
): AnalyzeMasteryResult {
  const lang = input.lang ?? ctx.defaultLang ?? 'zh';
  const en = lang === 'en';
  const mode = input.mode ?? 'all';
  const includeForma = Boolean(input.includeForma);
  const limit = clampInt(input.limit, 8, 1, 20);
  const invKnown = isInventoryKnown(ctx.inventory);

  const snapshot = toMasterySnapshot(ctx.inventory);
  const masteryItems = ctx.catalog.map(toMasteryItem);
  const sources: Sources = ctx.masterySources ?? { items: {}, marketSlugs: {} };

  // Build quotes map keyed by part itemId (as expected by masteryModel.candidates)
  const quotesByItemId: Record<string, number> = {};
  const partIds = new Set<string>();
  for (const item of masteryItems) {
    partIds.add(item.id);
    for (const p of item.recipe?.parts ?? []) partIds.add(p.itemId);
    for (const p of item.displayParts ?? []) partIds.add(p.itemId);
  }
  for (const entry of Object.values(sources.items)) {
    for (const p of entry.parts) {
      partIds.add(p.itemId);
      if (p.ownedItemId) partIds.add(p.ownedItemId);
    }
  }
  for (const partId of partIds) {
    const price = lookupMarketPrice(ctx, partId);
    if (price !== null) quotesByItemId[partId] = price;
  }

  const nextRankProgress = masteryProgress(snapshot);
  const sum = masterySummary(masteryItems, snapshot);
  const groupMeta = [
    { group: 'warframes', zh: '战甲与曲翼', en: 'Warframes & Archwings' },
    { group: 'weapons', zh: '武器', en: 'Weapons' },
    { group: 'companions', zh: '同伴与守护', en: 'Companions & Sentinels' },
  ];
  const categoryBreakdown = sum.content.map((bucket, idx) => ({
    group: groupMeta[idx]?.group ?? `group_${idx}`,
    label: en ? (groupMeta[idx]?.en ?? `Group ${idx}`) : (groupMeta[idx]?.zh ?? `分组 ${idx}`),
    current: bucket.current,
    max: bucket.max,
    known: bucket.known,
    percent: bucket.max > 0 ? Math.floor((100 * bucket.current) / bucket.max) : null,
  }));

  let allCandidates = masteryCandidates(masteryItems, snapshot, sources, quotesByItemId);

  const rawCategory = input.category?.trim().toLowerCase();
  if (rawCategory) {
    const groupCategories: Record<string, readonly string[]> = {
      warframes: ['warframe', 'archwing'],
      weapons: ['primary', 'secondary', 'melee', 'archgun', 'archmelee', 'amp'],
      weapon: ['primary', 'secondary', 'melee', 'archgun', 'archmelee', 'amp'],
      companions: ['pet', 'sentinel', 'sentinelweapon'],
      companion: ['pet', 'sentinel', 'sentinelweapon'],
    };
    const allowed = groupCategories[rawCategory] ?? [rawCategory];
    allCandidates = allCandidates.filter(c => allowed.includes(c.item.category.toLowerCase()));
  }

  const mapEntry = (rec: ReturnType<typeof masteryRecommend>[number]): MasteryRecommendationEntry => {
    const entry: MasteryRecommendationEntry = {
      itemId: rec.item.id,
      name: rec.item.name,
      category: rec.item.category,
      prime: rec.item.prime,
      rank: rec.rank,
      maxRank: rec.item.maxRank,
      potentialXp: rec.xp,
      owned: rec.owned,
      ready: rec.ready,
      probability: rec.probability !== null ? Math.round(rec.probability * 1000) / 1000 : null,
      cost: rec.cost !== null ? round1(rec.cost) : null,
      xpPerPlat: rec.cost !== null && rec.cost > 0 ? round1(rec.xp / rec.cost) : null,
      missingPartsCount: rec.missing ? rec.missing.length : null,
      masteryBlocked: rec.masteryBlocked ?? null,
    };
    const zh = cleanZh(rec.item.zh);
    if (zh) entry.zh = zh;
    if (rec.item.masteryReq !== undefined) entry.masteryReq = rec.item.masteryReq;
    return entry;
  };

  const ready =
    mode === 'all' || mode === 'ready'
      ? masteryRecommend(allCandidates, 'normal', includeForma).slice(0, limit).map(mapEntry)
      : [];
  const relics =
    mode === 'all' || mode === 'relics'
      ? masteryRecommend(allCandidates, 'relics', includeForma).slice(0, limit).map(mapEntry)
      : [];
  const cheapest =
    mode === 'all' || mode === 'cheapest'
      ? masteryRecommend(allCandidates, 'cheap', includeForma).slice(0, limit).map(mapEntry)
      : [];

  return {
    inventoryKnown: invKnown,
    masteryRank: ctx.inventory?.masteryRank ?? null,
    nextRankProgress,
    categoryBreakdown,
    primeCompletionPercent: sum.prime,
    totalCandidates: allCandidates.length,
    ready,
    relics,
    cheapest,
  };
}

/**
 * Tool 7: Plan relic farming (target lookup) or recommend best relics to crack.
 */
export function planRelics(
  ctx: AssistantContext,
  input: PlanRelicsInput = {},
): PlanRelicsResult {
  const invKnown = isInventoryKnown(ctx.inventory);
  const limit = clampInt(input.limit, 10, 1, 25);
  const eraFilter = input.era?.trim() || '';
  const vaultedFilter = input.vaulted ?? 'all';
  const mergedRelics = mergeRelicAliases(ctx.relics ?? []);
  const relicInv = toRelicInventory(ctx.inventory);
  const catalogById = new Map(ctx.catalog.map(c => [c.id, c]));

  const targetItemId = input.targetItemId?.trim() ?? '';
  const targetQuery = input.targetQuery?.trim() ?? '';

  // Workflow 1: Target lookup
  if (targetItemId || targetQuery) {
    const ownedOnly = input.ownedOnly ?? false;
    const { item: resolvedItem } = resolveCatalogItemByIdOrQuery(ctx, targetItemId, targetQuery);
    const targetIds = new Set<string>();
    if (resolvedItem) {
      for (const id of collectRelatedRewardIds(ctx, resolvedItem)) {
        targetIds.add(id);
      }
    } else if (targetItemId) {
      targetIds.add(targetItemId);
    }

    const qNorm = targetQuery ? normalizeQuery(targetQuery) : '';
    const matchesReward = (reward: Relic['rewards'][number]): boolean => {
      if (targetIds.size > 0 && targetIds.has(reward.id)) return true;
      if (qNorm && !resolvedItem) {
        const rewardCat = catalogById.get(reward.id);
        const hay = `${reward.name} ${cleanZh(rewardCat?.zh) ?? ''}`.toLowerCase();
        if (hay.includes(qNorm) || searchText(targetQuery, reward.name, cleanZh(rewardCat?.zh) ?? '')) {
          return true;
        }
      }
      return false;
    };

    const filteredRelics = mergedRelics.filter(relic => {
      if (eraFilter && relic.era.toLowerCase() !== eraFilter.toLowerCase()) return false;
      if (vaultedFilter === 'yes' && relic.vaulted !== true) return false;
      if (vaultedFilter === 'no' && relic.vaulted !== false) return false;
      return relic.rewards.some(matchesReward);
    });

    const grouped = groupRelics(filteredRelics);
    const entries: PlanRelicTargetEntry[] = [];

    for (const group of grouped) {
      const sample = group.variants[0];
      const ownedByRefinement: Record<string, number> = {};
      let ownedTotal: number | null = invKnown ? 0 : null;
      for (const variant of group.variants) {
        const count = relicOwned(relicInv, variant);
        if (count !== null) {
          if (count > 0) ownedByRefinement[variant.refinement] = count;
          ownedTotal = (ownedTotal ?? 0) + count;
        }
      }
      if (ownedOnly && !(ownedTotal !== null && ownedTotal > 0)) continue;

      const intactVariant = group.variants.find(v => v.refinement === 'Intact') ?? sample;
      const radiantVariant = group.variants.find(v => v.refinement === 'Radiant') ?? sample;
      const matchedRewardIds = new Set<string>();
      for (const variant of group.variants) {
        for (const r of variant.rewards) {
          if (matchesReward(r)) matchedRewardIds.add(r.id);
        }
      }

      const matchingRewards = [...matchedRewardIds].map(rewardId => {
        const intactR = intactVariant.rewards.find(r => r.id === rewardId);
        const radiantR = radiantVariant.rewards.find(r => r.id === rewardId);
        const anyR = intactR ?? radiantR!;
        const cat = catalogById.get(rewardId);
        const zh = cleanZh(cat?.zh);
        return {
          itemId: rewardId,
          name: cat?.name ?? anyR.name,
          ...(zh ? { zh } : {}),
          intactChance: intactR ? intactR.chance : null,
          radiantChance: radiantR ? radiantR.chance : null,
          ducats: anyR.ducats ?? null,
          price: lookupMarketPrice(ctx, rewardId, anyR.marketSlug),
        };
      });

      const drops = (sample.drops ?? [])
        .slice()
        .sort((a, b) => b.chance - a.chance)
        .slice(0, 3)
        .map(d => ({ location: d.location, chance: d.chance }));

      entries.push({
        base: group.base,
        era: sample.era,
        vaulted: sample.vaulted,
        ownedTotal,
        ownedByRefinement,
        matchingRewards,
        drops,
      });
    }

    entries.sort((a, b) => {
      const ownedDiff = (b.ownedTotal ?? -1) - (a.ownedTotal ?? -1);
      if (ownedDiff !== 0) return ownedDiff;
      const vaultA = a.vaulted === false ? 0 : a.vaulted === null ? 1 : 2;
      const vaultB = b.vaulted === false ? 0 : b.vaulted === null ? 1 : 2;
      if (vaultA !== vaultB) return vaultA - vaultB;
      const maxRadA = Math.max(0, ...a.matchingRewards.map(r => r.radiantChance ?? 0));
      const maxRadB = Math.max(0, ...b.matchingRewards.map(r => r.radiantChance ?? 0));
      if (maxRadB !== maxRadA) return maxRadB - maxRadA;
      return a.base.localeCompare(b.base, undefined, { numeric: true });
    });

    const zh = cleanZh(resolvedItem?.zh);
    return {
      workflow: 'target_lookup',
      inventoryKnown: invKnown,
      target: {
        ...(targetQuery ? { query: targetQuery } : {}),
        ...(resolvedItem ? { itemId: resolvedItem.id, name: resolvedItem.name } : targetItemId ? { itemId: targetItemId } : {}),
        ...(zh ? { zh } : {}),
      },
      totalMatched: entries.length,
      targetRelics: entries.slice(0, limit),
      recommendedRelics: [],
    };
  }

  // Workflow 2: Relic cracking advisor
  const ownedOnly = input.ownedOnly ?? invKnown;
  const sortBy = input.sortBy ?? 'platinum';
  const favoriteSet = new Set(ctx.inventory?.favorites ?? []);
  const masteryItems = ctx.catalog.map(toMasteryItem);
  const parentsByReward = new Map<string, MasteryItem[]>();
  for (const item of masteryItems) {
    if (item.maxRank <= 0) continue;
    const partIds = new Set<string>([
      item.id,
      ...(ctx.masterySources?.items?.[item.id]?.parts ?? []).flatMap(p =>
        [p.itemId, p.ownedItemId].filter((x): x is string => Boolean(x)),
      ),
      ...(item.recipe?.parts ?? []).map(p => p.itemId),
      ...(item.displayParts ?? []).map(p => p.itemId),
    ]);
    for (const partId of partIds) {
      const list = parentsByReward.get(partId) ?? [];
      list.push(item);
      parentsByReward.set(partId, list);
    }
  }

  const allRows: RecommendationRow[] = mergedRelics.map(relic => {
    const amount = relicOwned(relicInv, relic);
    const platinum = computeRelicExpectedPlatinum(ctx, relic, 4);
    const ducats = computeRelicExpectedDucats(relic, 4);
    const favorite =
      favoriteSet.has(relic.id) ||
      relic.rewards.some(
        r =>
          favoriteSet.has(r.id) ||
          (parentsByReward.get(r.id) ?? []).some(p => favoriteSet.has(p.id)),
      );

    let missingCount: number | null = invKnown ? 0 : null;
    if (invKnown) {
      let count = 0;
      for (const reward of relic.rewards) {
        if (reward.id === FORMA_BLUEPRINT_ID) continue;
        const ownQty = ctx.inventory?.counts?.[reward.id] ?? 0;
        const parentState = rewardParentState(parentsByReward.get(reward.id) ?? [], relicInv);
        const alreadyHaveParent = parentState === 'mastered' || parentState === 'owned';
        if (ownQty <= 0 && !alreadyHaveParent) {
          count++;
        }
      }
      missingCount = count;
    }

    return {
      relic,
      amount,
      platinum,
      ducats,
      favorite,
      missing: missingCount,
    };
  });

  const recSortKey =
    sortBy === 'ducats'
      ? 'ducats'
      : sortBy === 'owned'
        ? 'quantity'
        : sortBy === 'missing_favorites'
          ? 'missing'
          : 'platinum';

  let rankedRows: RecommendationRow[];
  if (ownedOnly) {
    rankedRows = recommendationRows(allRows, {
      era: eraFilter,
      refinement: '',
      vault: vaultedFilter,
      favorites: false,
      sort: recSortKey,
      descending: true,
      favoriteFirst: sortBy === 'missing_favorites',
    });
  } else {
    const getVal = (row: RecommendationRow): number | null => {
      if (sortBy === 'ducats') return row.ducats;
      if (sortBy === 'owned') return row.amount;
      if (sortBy === 'missing_favorites') return row.missing ?? null;
      return row.platinum;
    };
    rankedRows = allRows
      .filter(
        r =>
          (!eraFilter || r.relic.era.toLowerCase() === eraFilter.toLowerCase()) &&
          (vaultedFilter === 'all' || r.relic.vaulted === (vaultedFilter === 'yes')),
      )
      .sort((a, b) => {
        if (sortBy === 'missing_favorites' && a.favorite !== b.favorite) {
          return Number(b.favorite) - Number(a.favorite);
        }
        const av = getVal(a);
        const bv = getVal(b);
        if (av === null && bv === null) return a.relic.name.localeCompare(b.relic.name, undefined, { numeric: true });
        if (av === null) return 1;
        if (bv === null) return -1;
        return bv - av || a.relic.name.localeCompare(b.relic.name, undefined, { numeric: true });
      });
  }

  const recommendedRelics: PlanRelicAdviceEntry[] = rankedRows.slice(0, limit).map(row => {
    const topRewards = row.relic.rewards
      .filter(r => r.id !== FORMA_BLUEPRINT_ID)
      .map(reward => {
        const cat = catalogById.get(reward.id);
        const zh = cleanZh(cat?.zh);
        const price = lookupMarketPrice(ctx, reward.id, reward.marketSlug);
        const own = invKnown ? (ctx.inventory?.counts?.[reward.id] ?? 0) : null;
        return {
          itemId: reward.id,
          name: cat?.name ?? reward.name,
          ...(zh ? { zh } : {}),
          chance: reward.chance,
          price,
          ducats: reward.ducats ?? null,
          owned: own,
        };
      })
      .sort((a, b) => (b.price ?? -1) - (a.price ?? -1) || (b.ducats ?? -1) - (a.ducats ?? -1) || a.chance - b.chance)
      .slice(0, 3);

    return {
      id: row.relic.id,
      base: row.relic.base,
      name: row.relic.name,
      era: row.relic.era,
      refinement: row.relic.refinement,
      vaulted: row.relic.vaulted,
      owned: row.amount,
      expectedPlatinum: row.platinum,
      expectedDucats: row.ducats,
      missingRewardsCount: row.missing ?? null,
      favoriteMatch: row.favorite,
      topRewards,
    };
  });

  return {
    workflow: 'cracking_advisor',
    inventoryKnown: invKnown,
    totalMatched: rankedRows.length,
    targetRelics: [],
    recommendedRelics,
  };
}

/**
 * Tool 8: Analyze sellable Prime sets, valuable tradable items/duplicates, and liquid Platinum.
 */
export function analyzeInventoryValue(
  ctx: AssistantContext,
  input: AnalyzeInventoryValueInput = {},
): AnalyzeInventoryValueResult {
  const mode = input.mode ?? 'overview';
  const minPrice =
    typeof input.minPrice === 'number' && Number.isFinite(input.minPrice) && input.minPrice > 0
      ? input.minPrice
      : 0;
  const limit = clampInt(input.limit, 10, 1, 30);
  const categoryFilter = input.category?.trim().toLowerCase() || '';
  const invKnown = isInventoryKnown(ctx.inventory);
  const catalogById = new Map(ctx.catalog.map(c => [c.id, c]));

  const balances = {
    platinum: ctx.inventory?.playerProfile?.platinum ?? null,
    credits: ctx.inventory?.credits ?? null,
    endo: ctx.inventory?.playerProfile?.endo ?? null,
    ducats: ctx.inventory?.playerProfile?.ducats ?? null,
  };

  // 1. Complete sellable sets
  const setSnapshot: InventorySetSnapshot | null = ctx.inventory
    ? {
        complete: Boolean(ctx.inventory.complete),
        counts: sanitizeCountMap(ctx.inventory.counts),
        unrankedEquipmentCounts: ctx.inventory.unrankedEquipmentCounts
          ? { ...ctx.inventory.unrankedEquipmentCounts }
          : undefined,
      }
    : null;

  const canonicalMarketRef = (id: string) => id.replace(/^\/Lotus\/StoreItems\//, '/Lotus/');
  const quoteRowById = new Map<string, AssistantMarketQuoteRow>();
  const quoteRowBySlug = new Map<string, AssistantMarketQuoteRow>();
  for (const row of ctx.marketQuoteRows ?? []) {
    if (!row || typeof row !== 'object') continue;
    if (typeof row.gameRef === 'string' && row.gameRef.trim()) {
      const ref = row.gameRef.trim();
      quoteRowById.set(ref, row);
      quoteRowById.set(canonicalMarketRef(ref), row);
    }
    if (typeof row.slug === 'string' && row.slug.trim()) {
      quoteRowBySlug.set(row.slug.trim().toLowerCase(), row);
    }
  }
  const lookupQuoteRow = (
    itemId: string,
    slug: string | null,
  ): AssistantMarketQuoteRow | undefined =>
    quoteRowById.get(itemId) ??
    quoteRowById.get(canonicalMarketRef(itemId)) ??
    (slug ? quoteRowBySlug.get(slug) : undefined);
  const lookupVolume = (
    itemId: string,
    slug: string | null,
    row?: AssistantMarketQuoteRow,
  ): number | null => {
    const direct =
      ctx.marketVolumes?.[itemId] ?? ctx.marketVolumes?.[canonicalMarketRef(itemId)];
    if (typeof direct === 'number' && Number.isFinite(direct) && direct >= 0) return direct;
    if (slug) {
      const bySlug = ctx.marketVolumes?.[slug];
      if (typeof bySlug === 'number' && Number.isFinite(bySlug) && bySlug >= 0) return bySlug;
    }
    if (row && typeof row.volume === 'number' && Number.isFinite(row.volume) && row.volume >= 0) {
      return row.volume;
    }
    return null;
  };

  const allReadySets: SellableSetEntry[] = [];
  const setValuationRows: { quantity: number; price: number | null; illiquid?: boolean }[] = [];
  for (const rawSet of ctx.inventorySets ?? []) {
    if (!rawSet || !Array.isArray(rawSet.parts) || rawSet.parts.length === 0) continue;
    const normalizedSet: InventorySet = {
      id: rawSet.id,
      slug: rawSet.slug ?? rawSet.id,
      parentId: rawSet.parentId ?? null,
      name: rawSet.name ?? rawSet.id,
      parts: rawSet.parts.map(p => ({
        itemId: p.itemId,
        quantity: p.quantity,
        slug: p.slug ?? '',
        ducats: p.ducats ?? null,
        countPolicy: p.countPolicy ?? 'count',
        name: p.name ?? null,
      })),
      unverifiedReason: rawSet.unverifiedReason ?? null,
    };
    const state = inventorySetState(normalizedSet, setSnapshot);
    if (state.ready === null || state.ready <= 0) continue;

    const parent = rawSet.parentId ? catalogById.get(rawSet.parentId) : undefined;
    if (categoryFilter && (parent?.category ?? '').toLowerCase() !== categoryFilter) continue;

    const setLookupId = rawSet.parentId ?? rawSet.id;
    const slug = rawSet.slug ?? lookupMarketSlug(ctx, setLookupId);
    const quoteRow = lookupQuoteRow(setLookupId, slug);
    const rowUnitPrice =
      typeof quoteRow?.unitPrice === 'number' &&
      Number.isFinite(quoteRow.unitPrice) &&
      quoteRow.unitPrice > 0
        ? quoteRow.unitPrice
        : null;
    const unitPrice = lookupMarketPrice(ctx, setLookupId, slug) ?? rowUnitPrice;
    const volume = lookupVolume(setLookupId, slug, quoteRow);
    if (volume !== null && unitPrice !== null) {
      const assessment = evaluateItemLiquidity({
        sellPrice: unitPrice,
        buyPrice: quoteRow?.maximumBuy ?? quoteRow?.insta ?? null,
        volume,
        category: 'set',
      });
      if (isIlliquidAssessment(assessment)) {
        setValuationRows.push({ quantity: state.ready, price: null, illiquid: true });
        continue;
      }
    }
    if (minPrice > 0 && (unitPrice === null || unitPrice < minPrice)) continue;

    setValuationRows.push({ quantity: state.ready, price: unitPrice });
    const zh = cleanZh(rawSet.zh) ?? cleanZh(parent?.zh);
    allReadySets.push({
      setId: rawSet.id,
      slug,
      parentId: rawSet.parentId ?? null,
      name: rawSet.name ?? (parent ? `${parent.name} Set` : rawSet.id),
      ...(zh ? { zh } : {}),
      ...(parent?.category ? { category: parent.category } : {}),
      readyCount: state.ready,
      unitPrice,
      totalPrice: unitPrice !== null ? round1(unitPrice * state.ready) : null,
      ducatsEach: state.ducats,
      ...(parent?.vaulted !== undefined ? { vaulted: parent.vaulted } : {}),
    });
  }

  allReadySets.sort(
    (a, b) =>
      (b.totalPrice ?? -1) - (a.totalPrice ?? -1) ||
      (b.unitPrice ?? -1) - (a.unitPrice ?? -1) ||
      b.readyCount - a.readyCount ||
      a.name.localeCompare(b.name),
  );

  // 2. Owned tradable individual items
  const ownedTotals = new Map<string, number>();
  for (const [id, count] of Object.entries(ctx.inventory?.counts ?? {})) {
    if (typeof count === 'number' && Number.isSafeInteger(count) && count > 0) {
      ownedTotals.set(id, count);
    }
  }
  for (const [id, rankMap] of Object.entries(ctx.inventory?.upgradeCountsByRank ?? {})) {
    if (!rankMap || typeof rankMap !== 'object') continue;
    let total = 0;
    for (const value of Object.values(rankMap)) {
      if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
        total += value;
      }
    }
    if (total > 0) {
      ownedTotals.set(id, Math.max(ownedTotals.get(id) ?? 0, total));
    }
  }

  const allSellableItems: SellableItemEntry[] = [];
  const itemValuationRows: { quantity: number; price: number | null; illiquid?: boolean }[] = [];
  const duplicateValuationRows: { quantity: number; price: number | null; illiquid?: boolean }[] = [];

  for (const [itemId, owned] of ownedTotals.entries()) {
    const slug = lookupMarketSlug(ctx, itemId);
    const quoteRow = lookupQuoteRow(itemId, slug);
    const directPrice = ctx.marketPrices?.[itemId];
    const hasDirectPrice = typeof directPrice === 'number' && Number.isFinite(directPrice) && directPrice > 0;
    const rowUnitPrice =
      typeof quoteRow?.unitPrice === 'number' &&
      Number.isFinite(quoteRow.unitPrice) &&
      quoteRow.unitPrice > 0
        ? quoteRow.unitPrice
        : null;
    if (!slug && !hasDirectPrice && rowUnitPrice === null) continue;

    const catItem = catalogById.get(itemId);
    if (categoryFilter && (catItem?.category ?? '').toLowerCase() !== categoryFilter) continue;

    const unitPrice = lookupMarketPrice(ctx, itemId, slug) ?? rowUnitPrice;
    const spareQuantity = Math.max(0, owned - 1);
    const volume = lookupVolume(itemId, slug, quoteRow);
    if (volume !== null && unitPrice !== null) {
      const assessment = evaluateItemLiquidity({
        sellPrice: unitPrice,
        buyPrice: quoteRow?.maximumBuy ?? quoteRow?.insta ?? null,
        volume,
        category: catItem?.category,
      });
      if (isIlliquidAssessment(assessment)) {
        itemValuationRows.push({ quantity: owned, price: null, illiquid: true });
        if (spareQuantity > 0) {
          duplicateValuationRows.push({ quantity: spareQuantity, price: null, illiquid: true });
        }
        continue;
      }
    }

    itemValuationRows.push({ quantity: owned, price: unitPrice });
    if (spareQuantity > 0) {
      duplicateValuationRows.push({ quantity: spareQuantity, price: unitPrice });
    }

    if (unitPrice === null || unitPrice < minPrice) continue;

    const zh = cleanZh(catItem?.zh);
    allSellableItems.push({
      itemId,
      slug,
      name: catItem?.name ?? itemId.split('/').at(-1) ?? itemId,
      ...(zh ? { zh } : {}),
      ...(catItem?.category ? { category: catItem.category } : {}),
      owned,
      isDuplicate: owned > 1,
      spareQuantity,
      unitPrice,
      totalValue: round1(unitPrice * owned),
      spareValue: round1(unitPrice * spareQuantity),
    });
  }

  allSellableItems.sort(
    (a, b) =>
      b.totalValue - a.totalValue ||
      b.unitPrice - a.unitPrice ||
      b.owned - a.owned ||
      a.name.localeCompare(b.name),
  );

  const setsEstimate = inventoryEstimate(setValuationRows);
  const itemsEstimate = inventoryEstimate(itemValuationRows);
  const duplicatesEstimate = inventoryEstimate(duplicateValuationRows);

  return {
    inventoryKnown: invKnown,
    balances,
    completeSellableSets: mode === 'items' ? [] : allReadySets.slice(0, limit),
    topSellableItems: mode === 'sets' ? [] : allSellableItems.slice(0, limit),
    estimatedLiquidPlatinum: {
      completeSetsTotal: setsEstimate.total,
      sellableItemsTotal: itemsEstimate.total,
      duplicatesOnlyTotal: duplicatesEstimate.total,
      unpricedSetsCount: setsEstimate.unknown,
      unpricedItemsCount: itemsEstimate.unknown,
      ...(itemsEstimate.illiquidCount > 0
        ? { excludedIlliquidItemsCount: itemsEstimate.illiquidCount }
        : {}),
    },
  };
}

type PlannedFavoriteChanges = {
  candidates: { id: string; name: string; zh?: string }[];
  skipped: ManageFavoritesResult['skipped'];
  failed: ManageFavoritesResult['failed'];
};

function planFavoriteChanges(
  ctx: AssistantContext,
  action: 'add' | 'remove',
  itemIds: readonly string[],
  queries: readonly string[],
): PlannedFavoriteChanges {
  const catalogById = new Map(ctx.catalog.map(c => [c.id, c]));
  const currentFavorites = ctx.inventory?.favorites ? new Set(ctx.inventory.favorites) : null;
  const seenResolvedIds = new Set<string>();
  const candidates: { id: string; name: string; zh?: string }[] = [];
  const skipped: ManageFavoritesResult['skipped'] = [];
  const failed: ManageFavoritesResult['failed'] = [];

  const enqueueItem = (item: AssistantCatalogItem) => {
    if (seenResolvedIds.has(item.id)) return;
    seenResolvedIds.add(item.id);
    const zh = cleanZh(item.zh);
    if (currentFavorites) {
      if (action === 'add' && currentFavorites.has(item.id)) {
        skipped.push({ id: item.id, name: item.name, reason: 'already_favorited' });
        return;
      }
      if (action === 'remove' && !currentFavorites.has(item.id)) {
        skipped.push({ id: item.id, name: item.name, reason: 'not_favorited' });
        return;
      }
    }
    if (candidates.length >= MAX_FAVORITE_BATCH) {
      skipped.push({ id: item.id, name: item.name, reason: 'batch_limit_exceeded' });
      return;
    }
    candidates.push({ id: item.id, name: item.name, ...(zh ? { zh } : {}) });
  };

  for (const rawId of itemIds) {
    const id = rawId.trim();
    if (!id) continue;
    const item = catalogById.get(id);
    if (!item) {
      failed.push({ id, reason: 'unknown_item_id' });
      continue;
    }
    enqueueItem(item);
  }

  for (const rawQuery of queries) {
    const q = rawQuery.trim();
    if (!q) continue;
    const { item } = resolveCatalogItemByIdOrQuery(ctx, undefined, q);
    if (!item) {
      failed.push({ input: q, reason: 'no_confident_match' });
      continue;
    }
    enqueueItem(item);
  }

  return { candidates, skipped, failed };
}

/**
 * Tool 9 (pure planner / list): List or resolve favorite additions/removals.
 */
export function manageFavorites(
  ctx: AssistantContext,
  input: ManageFavoritesInput,
): ManageFavoritesResult {
  const catalogById = new Map(ctx.catalog.map(c => [c.id, c]));
  if (input.action === 'list') {
    const limit = clampInt(input.limit, 30, 1, 100);
    const favIds = ctx.inventory?.favorites ?? [];
    const items: FavoriteItemEntry[] = favIds.slice(0, limit).map(id => {
      const catItem = catalogById.get(id);
      const zh = cleanZh(catItem?.zh);
      return {
        id,
        name: catItem?.name ?? id.split('/').at(-1) ?? id,
        ...(zh ? { zh } : {}),
        ...(catItem?.category ? { category: catItem.category } : {}),
        owned: catItem ? resolveCatalogOwned(catItem, ctx.inventory) : (ctx.inventory?.counts?.[id] ?? null),
      };
    });
    return {
      action: 'list',
      totalFavorites: favIds.length,
      items,
      updated: [],
      skipped: [],
      failed: [],
    };
  }

  const planned = planFavoriteChanges(
    ctx,
    input.action,
    input.itemIds ?? [],
    input.queries ?? [],
  );
  return {
    action: input.action,
    updated: planned.candidates,
    skipped: planned.skipped,
    failed: planned.failed,
  };
}

function getValidViewsForPage(
  page: AssistantAppPage,
): { view: string; zh: string; en: string }[] {
  const fromNav = (navigationChildren[page] ?? []).map(c => ({
    view: String(c.detail.view),
    zh: c.zh,
    en: c.en,
  }));
  const extra = EXTRA_PAGE_VIEWS[page] ?? [];
  const seen = new Set<string>(fromNav.map(v => v.view));
  return [...fromNav, ...extra.filter(v => !seen.has(v.view))];
}

/**
 * Tool 10 (pure resolver): Validate in-app navigation route and/or Warframe.market trade target.
 */
export function navigateApp(
  ctx: AssistantContext,
  input: NavigateAppInput,
): { ok: true; data: NavigateAppResult } | { ok: false; error: string } {
  const pageRaw = input.page?.trim();
  const viewRaw = input.view?.trim();
  const openMarketItemId = input.openMarketItemId?.trim() ?? '';
  const openMarketQuery = input.openMarketQuery?.trim() ?? '';

  if (!pageRaw && !openMarketItemId && !openMarketQuery) {
    return {
      ok: false,
      error: 'At least one of `page`, `openMarketItemId`, or `openMarketQuery` must be provided',
    };
  }

  let validatedPage: AssistantAppPage | null = null;
  let validatedView: string | null = null;
  let pageLabelZh: string | undefined;
  let pageLabelEn: string | undefined;
  let viewLabelZh: string | undefined;
  let viewLabelEn: string | undefined;

  if (pageRaw) {
    if (!VALID_APP_PAGES.has(pageRaw as AssistantAppPage)) {
      return {
        ok: false,
        error: `Unsupported app page: ${pageRaw}. Valid pages: ${[...VALID_APP_PAGES].join(', ')}`,
      };
    }
    validatedPage = pageRaw as AssistantAppPage;
    const labels = navigationLabels[validatedPage] ?? EXTRA_PAGE_LABELS[validatedPage];
    pageLabelZh = labels?.zh;
    pageLabelEn = labels?.en;

    if (viewRaw) {
      const validViews = getValidViewsForPage(validatedPage);
      const matchedView = validViews.find(v => v.view === viewRaw);
      if (!matchedView) {
        const hint = validViews.length
          ? `Valid views for "${validatedPage}": ${validViews.map(v => v.view).join(', ')}`
          : `Page "${validatedPage}" does not accept sub-views`;
        return {
          ok: false,
          error: `Unsupported view "${viewRaw}" for page "${validatedPage}". ${hint}`,
        };
      }
      validatedView = matchedView.view;
      viewLabelZh = matchedView.zh;
      viewLabelEn = matchedView.en;
    }
  } else if (viewRaw) {
    return {
      ok: false,
      error: '`view` requires `page` to be specified',
    };
  }

  let marketTarget: AssistantMarketTradeTarget | undefined;
  let marketError: string | undefined;

  if (openMarketItemId || openMarketQuery) {
    const lang = ctx.defaultLang ?? 'zh';
    const { item } = resolveCatalogItemByIdOrQuery(ctx, openMarketItemId, openMarketQuery);
    if (item) {
      const matchingSet = (ctx.inventorySets ?? []).find(s => s.parentId === item.id);
      const slug = lookupMarketSlug(ctx, item.id, matchingSet?.slug);
      if (slug) {
        const isSetFallback = !lookupMarketSlug(ctx, item.id) && Boolean(matchingSet?.slug);
        const localized = itemName(item, lang === 'en');
        marketTarget = {
          id: item.id,
          slug,
          name: isSetFallback ? `${localized}${lang === 'en' ? ' Set' : ' 套装'}` : localized,
          englishName: isSetFallback ? `${item.name} Set` : item.name,
        };
      } else {
        marketError = `Item "${item.name}" is not tradable on Warframe.market`;
      }
    } else if (openMarketQuery || openMarketItemId) {
      const qNorm = normalizeQuery(openMarketQuery || openMarketItemId);
      const matchedSet = (ctx.inventorySets ?? []).find(
        s =>
          s.id === openMarketItemId ||
          s.slug === qNorm ||
          (s.name && normalizeQuery(s.name) === qNorm) ||
          (s.zh && normalizeQuery(s.zh) === qNorm),
      );
      if (matchedSet?.slug && VALID_SLUG_RE.test(matchedSet.slug)) {
        const name = matchedSet.name ?? matchedSet.slug;
        marketTarget = {
          id: matchedSet.parentId ?? matchedSet.id,
          slug: matchedSet.slug,
          name: cleanZh(matchedSet.zh) ?? name,
          englishName: name,
        };
      } else {
        marketError = `Could not resolve tradable Warframe.market item for "${openMarketItemId || openMarketQuery}"`;
      }
    }
  }

  return {
    ok: true,
    data: {
      page: validatedPage,
      view: validatedView,
      ...(pageLabelZh ? { pageLabelZh } : {}),
      ...(pageLabelEn ? { pageLabelEn } : {}),
      ...(viewLabelZh ? { viewLabelZh } : {}),
      ...(viewLabelEn ? { viewLabelEn } : {}),
      navigated: false,
      ...(marketTarget ? { marketTarget } : {}),
      marketOpened: false,
      ...(marketError ? { marketError } : {}),
    },
  };
}

const VALID_MANAGE_TODO_ACTIONS = new Set<ManageTodosAction>([
  'list',
  'add',
  'update',
  'increment',
  'complete',
  'remove',
  'reorder',
]);

export function manageTodos(
  ctx: AssistantContext,
  input: ManageTodosInput,
):
  | { ok: true; data: ManageTodosResult; nextTodos: TodoItem[]; mutated: boolean }
  | { ok: false; error: string } {
  const nowMs = typeof input.now === 'number' && Number.isFinite(input.now) ? input.now : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const en = (input.lang ?? ctx.defaultLang ?? 'zh') === 'en';

  const baseNormalized = normalizeTodoPriorities(ctx.todos ?? []);
  const resetRes = applyTodoScheduledResets(baseNormalized, nowMs);
  let nextTodos = resetRes.todos;
  let mutated = false;
  let affectedId: string | null = null;
  let removedSnapshot: ManageTodosItemView | undefined;

  const evaluateAll = (list: readonly TodoItem[]) => {
    const evaluated = list.map(todo => ({
      todo,
      eval: evaluateTodoAvailability(todo, ctx.world, nowMs, en),
    }));
    const sorted = sortTodosForHud(evaluated);
    let readyNowCount = 0;
    let triggeredNowCount = 0;
    let waitingCount = 0;
    let completedCount = 0;
    for (const entry of sorted) {
      if (entry.eval.status === 'completed') {
        completedCount++;
      } else if (entry.eval.status === 'ready') {
        readyNowCount++;
        if (entry.eval.isTriggeredWindow) triggeredNowCount++;
      } else {
        waitingCount++;
      }
    }
    const items: ManageTodosItemView[] = sorted.map(entry => ({
      todo: entry.todo,
      evaluation: entry.eval,
    }));
    return { items, readyNowCount, triggeredNowCount, waitingCount, completedCount };
  };

  switch (input.action) {
    case 'list': {
      break;
    }

    case 'add': {
      const title = (input.title ?? '').trim();
      if (!title) {
        return { ok: false, error: '`title` must be a non-empty string for action "add"' };
      }
      const created = createTodoItem(
        {
          title,
          notes: input.notes,
          category: input.category,
          priority: input.priority,
          current: input.current,
          target: input.target,
          completed: input.completed,
          resetPolicy: input.resetPolicy,
          notifyEnabled: input.notifyEnabled,
          linkedItemId: input.linkedItemId,
          source: 'ai',
          trigger: input.trigger,
        },
        nextTodos.length,
        nowIso,
      );
      const insertAt =
        typeof input.priority === 'number' && Number.isFinite(input.priority)
          ? Math.max(0, Math.min(nextTodos.length, Math.floor(input.priority)))
          : nextTodos.length;
      const inserted = [...nextTodos];
      inserted.splice(insertAt, 0, created);
      nextTodos = normalizeTodoPriorities(inserted);
      affectedId = created.id;
      mutated = true;
      break;
    }

    case 'update': {
      const todoId = (input.todoId ?? '').trim();
      if (!todoId) {
        return { ok: false, error: '`todoId` is required for action "update"' };
      }
      const idx = nextTodos.findIndex(t => t.id === todoId);
      if (idx === -1) {
        return { ok: false, error: `Todo not found: ${todoId}` };
      }
      const existing = nextTodos[idx];
      const nextTarget =
        typeof input.target === 'number' && Number.isFinite(input.target)
          ? Math.max(1, Math.min(9999, Math.floor(input.target)))
          : existing.target;
      const rawCurrent =
        typeof input.current === 'number' && Number.isFinite(input.current)
          ? Math.max(0, Math.min(nextTarget, Math.floor(input.current)))
          : Math.min(existing.current, nextTarget);
      const nextCompleted =
        typeof input.completed === 'boolean' ? input.completed : rawCurrent >= nextTarget;
      const finalCurrent = nextCompleted && rawCurrent < nextTarget ? nextTarget : rawCurrent;
      const updated = createTodoItem(
        {
          ...existing,
          ...(input.title !== undefined && input.title.trim() ? { title: input.title } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.category !== undefined ? { category: input.category } : {}),
          target: nextTarget,
          current: finalCurrent,
          completed: nextCompleted,
          ...(input.resetPolicy !== undefined ? { resetPolicy: input.resetPolicy } : {}),
          ...(input.notifyEnabled !== undefined ? { notifyEnabled: input.notifyEnabled } : {}),
          ...(input.linkedItemId !== undefined ? { linkedItemId: input.linkedItemId } : {}),
          ...(input.trigger !== undefined ? { trigger: sanitizeTodoTrigger(input.trigger) } : {}),
          createdAt: existing.createdAt,
          updatedAt: nowIso,
        },
        idx,
        nowIso,
      );
      const copy = [...nextTodos];
      copy[idx] = updated;
      if (typeof input.priority === 'number' && Number.isFinite(input.priority)) {
        nextTodos = moveTodoToIndex(copy, updated.id, input.priority);
      } else {
        nextTodos = normalizeTodoPriorities(copy);
      }
      affectedId = updated.id;
      mutated = true;
      break;
    }

    case 'increment': {
      const todoId = (input.todoId ?? '').trim();
      if (!todoId) {
        return { ok: false, error: '`todoId` is required for action "increment"' };
      }
      const idx = nextTodos.findIndex(t => t.id === todoId);
      if (idx === -1) {
        return { ok: false, error: `Todo not found: ${todoId}` };
      }
      const delta = typeof input.delta === 'number' && Number.isFinite(input.delta) ? input.delta : 1;
      const copy = [...nextTodos];
      copy[idx] = stepTodoProgress(copy[idx], delta, nowIso);
      nextTodos = normalizeTodoPriorities(copy);
      affectedId = todoId;
      mutated = true;
      break;
    }

    case 'complete': {
      const todoId = (input.todoId ?? '').trim();
      if (!todoId) {
        return { ok: false, error: '`todoId` is required for action "complete"' };
      }
      const idx = nextTodos.findIndex(t => t.id === todoId);
      if (idx === -1) {
        return { ok: false, error: `Todo not found: ${todoId}` };
      }
      const completed = typeof input.completed === 'boolean' ? input.completed : true;
      const copy = [...nextTodos];
      copy[idx] = toggleTodoComplete(copy[idx], completed, nowIso);
      nextTodos = normalizeTodoPriorities(copy);
      affectedId = todoId;
      mutated = true;
      break;
    }

    case 'remove': {
      const todoId = (input.todoId ?? '').trim();
      if (!todoId) {
        return { ok: false, error: '`todoId` is required for action "remove"' };
      }
      const existing = nextTodos.find(t => t.id === todoId);
      if (!existing) {
        return { ok: false, error: `Todo not found: ${todoId}` };
      }
      removedSnapshot = {
        todo: existing,
        evaluation: evaluateTodoAvailability(existing, ctx.world, nowMs, en),
      };
      nextTodos = normalizeTodoPriorities(nextTodos.filter(t => t.id !== todoId));
      mutated = true;
      break;
    }

    case 'reorder': {
      const todoId = (input.todoId ?? '').trim();
      if (!todoId) {
        return { ok: false, error: '`todoId` is required for action "reorder"' };
      }
      if (typeof input.targetIndex !== 'number' || !Number.isFinite(input.targetIndex)) {
        return { ok: false, error: '`targetIndex` must be a finite integer for action "reorder"' };
      }
      if (!nextTodos.some(t => t.id === todoId)) {
        return { ok: false, error: `Todo not found: ${todoId}` };
      }
      nextTodos = moveTodoToIndex(nextTodos, todoId, input.targetIndex);
      affectedId = todoId;
      mutated = true;
      break;
    }
  }

  const summary = evaluateAll(nextTodos);
  const affectedTodo =
    removedSnapshot ?? (affectedId ? summary.items.find(item => item.todo.id === affectedId) : undefined);

  return {
    ok: true,
    nextTodos,
    mutated,
    data: {
      action: input.action,
      saved: false,
      totalCount: summary.items.length,
      readyNowCount: summary.readyNowCount,
      triggeredNowCount: summary.triggeredNowCount,
      waitingCount: summary.waitingCount,
      completedCount: summary.completedCount,
      ...(affectedTodo ? { affectedTodo } : {}),
      items: summary.items,
    },
  };
}

const VALID_MARKET_ORDER_KINDS: ReadonlySet<MarketOrderOperationKind> = new Set([
  'create',
  'update',
  'delete',
  'close',
  'set_all_visibility',
]);

export async function queryMarketBook(
  ctx: AssistantContext,
  input: QueryMarketBookInput,
  market?: AssistantMarketProvider,
): Promise<QueryMarketBookResult> {
  const lang = input.lang ?? ctx.defaultLang ?? 'zh';
  const lookup =
    (input.slug ?? '').trim() ||
    (input.itemId ?? '').trim() ||
    (input.query ?? '').trim();

  if (!market) {
    return {
      available: false,
      found: false,
      platform: 'pc',
      authenticated: false,
      error:
        lang === 'en'
          ? 'Live Warframe.market quotes are only available in the desktop app.'
          : 'Warframe.market 实时报价仅在桌面客户端中可用。',
    };
  }

  let session: WfmSessionInfo;
  try {
    session = await market.getSession();
  } catch (err) {
    return {
      available: false,
      found: false,
      platform: 'pc',
      authenticated: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  let wfmItems: WfmItemRecord[];
  try {
    wfmItems = await market.getItems(session);
  } catch (err) {
    return {
      available: true,
      found: false,
      platform: session.platform || 'pc',
      authenticated: session.connected,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const resolved = resolveWfmItem(lookup, wfmItems, ctx.catalog, ctx.tradableSlugs);
  if (!resolved) {
    return {
      available: true,
      found: false,
      platform: session.platform || 'pc',
      authenticated: session.connected,
      error:
        lang === 'en'
          ? `Could not find "${lookup}" in the Warframe.market item catalog.`
          : `在 Warframe.market 目录中未找到「${lookup}」，请尝试英文名、slug 或补充「套装 / Set」。`,
    };
  }

  const { wfmItem, catalogItem, nameZh, nameEn } = resolved;
  const targetRank =
    input.rank !== undefined
      ? input.rank
      : wfmItem.maxRank != null
        ? 0
        : undefined;
  const targetSubtype =
    input.subtype !== undefined
      ? input.subtype
      : wfmItem.subtypes?.length
        ? wfmItem.subtypes[0]
        : undefined;

  if (
    targetRank !== undefined &&
    wfmItem.maxRank != null &&
    (!Number.isInteger(targetRank) || targetRank < 0 || targetRank > wfmItem.maxRank)
  ) {
    return {
      available: true,
      found: true,
      platform: session.platform || 'pc',
      authenticated: session.connected,
      error:
        lang === 'en'
          ? `Rank for ${nameEn} must be an integer between 0 and ${wfmItem.maxRank}.`
          : `${nameZh} 的等级须为 0–${wfmItem.maxRank} 的整数。`,
    };
  }
  if (
    targetSubtype !== undefined &&
    wfmItem.subtypes?.length &&
    !wfmItem.subtypes.includes(targetSubtype)
  ) {
    return {
      available: true,
      found: true,
      platform: session.platform || 'pc',
      authenticated: session.connected,
      error:
        lang === 'en'
          ? `Invalid subtype "${targetSubtype}" for ${nameEn}. Valid options: ${wfmItem.subtypes.join(', ')}.`
          : `${nameZh} 的类型「${targetSubtype}」无效，可选值：${wfmItem.subtypes.join(', ')}。`,
    };
  }

  let rows: WfmOrderRecord[];
  try {
    rows = await market.getBook(session, wfmItem.slug);
  } catch (err) {
    return {
      available: true,
      found: true,
      platform: session.platform || 'pc',
      authenticated: session.connected,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const target = {
    ...(targetRank !== undefined ? { rank: targetRank } : {}),
    ...(targetSubtype ? { subtype: targetSubtype } : {}),
  };
  const book = summarizeMarketBook(rows, target, session.connected ? session.accountId : null);
  const owned = ctx.inventory
    ? orderOwned(
        wfmItem,
        catalogItem as Record<string, unknown> | undefined,
        ctx.inventory as Record<string, unknown>,
        ctx.masterySources as Record<string, unknown> | null,
        target,
      )
    : null;

  return {
    available: true,
    found: true,
    platform: session.platform || 'pc',
    authenticated: session.connected,
    item: {
      wfmItemId: wfmItem.id,
      slug: wfmItem.slug,
      lotusItemId: wfmItem.gameRef ?? catalogItem?.id ?? null,
      nameZh,
      nameEn,
      maxRank: wfmItem.maxRank ?? null,
      subtypes: wfmItem.subtypes ?? [],
      bulkTradable: Boolean(wfmItem.bulkTradable),
      owned,
    },
    ...(targetRank !== undefined || targetSubtype ? { filter: target } : {}),
    book,
  };
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const cap = Math.max(1, Math.min(items.length, Math.floor(concurrency)));
  const results = new Array<R>(items.length);
  let cursor = 0;

  const runWorker = async () => {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: cap }, () => runWorker()));
  return results;
}

function formatRivenAuctionEntry(
  a: Auction,
  attrNames: ReadonlyMap<string, string>,
): FormattedRivenAuction {
  return {
    id: a.id,
    rivenName: a.item.name,
    weaponSlug: a.item.weapon_url_name,
    startingPrice: a.starting_price,
    buyoutPrice: a.buyout_price ?? null,
    visible: a.visible !== false,
    closed: Boolean(a.closed),
    rank: a.item.mod_rank,
    masteryLevel: a.item.mastery_level,
    rerolls: a.item.re_rolls,
    polarity: a.item.polarity,
    attributes: (a.item.attributes ?? []).map(attr => ({
      slug: attr.url_name,
      name: attrNames.get(attr.url_name) ?? attr.url_name,
      value: attr.value,
      positive: attr.positive,
    })),
    ...(a.owner?.ingame_name ? { ownerIngameName: a.owner.ingame_name } : {}),
    ...(a.owner?.status ? { ownerStatus: a.owner.status } : {}),
    ...(a.note ? { note: a.note } : {}),
  };
}

function resolveRivenWeaponSlug(
  ctx: AssistantContext,
  rawWeapon?: string,
  rawQuery?: string,
): { slug: string; name?: string } | null {
  const input = (rawWeapon ?? rawQuery ?? '').trim();
  if (!input) return null;
  const lower = input.toLowerCase();
  const weapons = ctx.rivenCatalog?.weapons ?? [];
  const exactSlug = weapons.find(w => w.slug && w.slug.toLowerCase() === lower);
  if (exactSlug?.slug) return { slug: exactSlug.slug, name: exactSlug.name };

  const catMatch = ctx.catalog.find(
    c => c.name.toLowerCase() === lower || (c.zh && c.zh.toLowerCase() === lower),
  );
  if (catMatch) {
    const byId = weapons.find(w => w.id && w.id === catMatch.id && w.slug);
    if (byId?.slug) return { slug: byId.slug, name: itemName(catMatch, false) };
    const byName = weapons.find(w => w.name.toLowerCase() === catMatch.name.toLowerCase() && w.slug);
    if (byName?.slug) return { slug: byName.slug, name: itemName(catMatch, false) };
  }

  const fuzzyWeapon = weapons.find(w => w.slug && searchText(input, w.name, w.slug));
  if (fuzzyWeapon?.slug) return { slug: fuzzyWeapon.slug, name: fuzzyWeapon.name };

  const slugCandidate = lower.replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (slugCandidate && /^[a-z0-9_]+$/.test(slugCandidate)) {
    return { slug: slugCandidate };
  }
  return null;
}

function resolveRivenAttributeSlugs(
  ctx: AssistantContext,
  rawStats?: readonly string[],
): string[] | undefined {
  if (!Array.isArray(rawStats) || rawStats.length === 0) return undefined;
  const attrs = ctx.rivenCatalog?.attributes ?? [];
  const resolved: string[] = [];
  for (const raw of rawStats.slice(0, 3)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    const exact = attrs.find(a => a.slug.toLowerCase() === lower);
    if (exact) {
      resolved.push(exact.slug);
      continue;
    }
    const fuzzy = attrs.find(a => searchText(trimmed, a.name, a.slug));
    if (fuzzy) {
      resolved.push(fuzzy.slug);
      continue;
    }
    const cleanSlug = lower.replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    if (cleanSlug) resolved.push(cleanSlug);
  }
  return resolved.length > 0 ? resolved : undefined;
}

export async function searchMarketRivens(
  ctx: AssistantContext,
  input: RivenSearchInput,
  hooks?: Pick<AssistantToolHooks, 'market' | 'searchRivenAuctions'>,
): Promise<RivenSearchResult> {
  const lang = input.lang ?? ctx.defaultLang ?? 'zh';
  const limit = clampInt(input.limit, 10, 1, 20);
  if (!hooks?.searchRivenAuctions) {
    return {
      available: false,
      found: false,
      platform: 'pc',
      weaponSlug: null,
      totalCount: 0,
      minBuyout: null,
      medianBuyout: null,
      auctions: [],
      error:
        lang === 'en'
          ? 'Live Riven auction search is only available in the desktop app.'
          : 'Warframe.market 紫卡实时搜索仅在桌面客户端中可用。',
    };
  }

  let platform = 'pc';
  try {
    if (hooks.market) {
      const s = await hooks.market.getSession();
      if (s?.platform) platform = s.platform;
    }
  } catch {
    // Default to pc when session check fails
  }

  const weapon = resolveRivenWeaponSlug(ctx, input.weapon, input.query);
  if (!weapon) {
    return {
      available: true,
      found: false,
      platform,
      weaponSlug: null,
      totalCount: 0,
      minBuyout: null,
      medianBuyout: null,
      auctions: [],
      error:
        lang === 'en'
          ? 'Please specify a valid Riven weapon name or slug (e.g. "Torid" or "torid").'
          : '请提供有效的紫卡武器名称或标识（例如「托里德」或 "torid"）。',
    };
  }

  const positiveStats = resolveRivenAttributeSlugs(ctx, input.positiveStats);
  const negativeStats = resolveRivenAttributeSlugs(ctx, input.negativeStats);

  try {
    const rawAuctions = await hooks.searchRivenAuctions({
      weaponSlug: weapon.slug,
      ...(positiveStats ? { positiveStats } : {}),
      ...(negativeStats ? { negativeStats } : {}),
      ...(input.masteryRankMin !== undefined ? { masteryRankMin: input.masteryRankMin } : {}),
      ...(input.masteryRankMax !== undefined ? { masteryRankMax: input.masteryRankMax } : {}),
      ...(input.reRollsMin !== undefined ? { reRollsMin: input.reRollsMin } : {}),
      ...(input.reRollsMax !== undefined ? { reRollsMax: input.reRollsMax } : {}),
      ...(input.polarity ? { polarity: input.polarity } : {}),
      ...(input.buyoutPolicy ? { buyoutPolicy: input.buyoutPolicy } : {}),
      ...(input.sortBy ? { sortBy: input.sortBy } : {}),
      platform,
    });

    const active = rawAuctions.filter(a => a && a.item?.type === 'riven' && !a.closed && a.visible !== false);
    const prices = active
      .map(a => a.buyout_price)
      .filter((p): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0)
      .sort((a, b) => a - b);
    const minBuyout = prices.length > 0 ? prices[0] : null;
    const medianBuyout =
      prices.length > 0
        ? prices.length % 2 === 1
          ? prices[(prices.length - 1) / 2]
          : (prices[prices.length / 2 - 1] + prices[prices.length / 2]) / 2
        : null;

    const attrNames = new Map((ctx.rivenCatalog?.attributes ?? []).map(a => [a.slug, a.name]));
    return {
      available: true,
      found: active.length > 0,
      platform,
      weaponSlug: weapon.slug,
      ...(weapon.name ? { weaponName: weapon.name } : {}),
      totalCount: active.length,
      minBuyout,
      medianBuyout,
      auctions: active.slice(0, limit).map(a => formatRivenAuctionEntry(a, attrNames)),
    };
  } catch (err) {
    return {
      available: true,
      found: false,
      platform,
      weaponSlug: weapon.slug,
      ...(weapon.name ? { weaponName: weapon.name } : {}),
      totalCount: 0,
      minBuyout: null,
      medianBuyout: null,
      auctions: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function getMyMarketAuctions(
  ctx: AssistantContext,
  input: { limit?: number; lang?: WikiLanguage },
  hooks?: Pick<AssistantToolHooks, 'market' | 'getMyAuctions'>,
): Promise<MyAuctionsResult> {
  const lang = input.lang ?? ctx.defaultLang ?? 'zh';
  const fallbackSession: WfmSessionInfo = { connected: false, platform: 'pc' };
  const limit = clampInt(input.limit, 20, 1, 50);

  if (!hooks?.market || !hooks?.getMyAuctions) {
    return {
      available: false,
      authenticated: false,
      verified: false,
      needsLogin: false,
      session: fallbackSession,
      totalAuctions: 0,
      openCount: 0,
      closedCount: 0,
      visibleCount: 0,
      auctions: [],
      error:
        lang === 'en'
          ? 'Warframe.market contracts query is only available in the desktop app.'
          : 'Warframe.market 紫卡合约查询仅在桌面客户端中可用。',
    };
  }

  let session: WfmSessionInfo;
  try {
    session = await hooks.market.getSession();
  } catch (err) {
    return {
      available: false,
      authenticated: false,
      verified: false,
      needsLogin: false,
      session: fallbackSession,
      totalAuctions: 0,
      openCount: 0,
      closedCount: 0,
      visibleCount: 0,
      auctions: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (!session.connected) {
    return {
      available: true,
      authenticated: false,
      verified: false,
      needsLogin: true,
      session,
      totalAuctions: 0,
      openCount: 0,
      closedCount: 0,
      visibleCount: 0,
      auctions: [],
      error:
        lang === 'en'
          ? 'Not signed in to Warframe.market yet. Please sign in on the Market page first.'
          : '尚未登录 Warframe.market 账号，请先在软件的「市场」页面登录后再查看紫卡合约。',
    };
  }

  if (session.verified !== true) {
    return {
      available: true,
      authenticated: true,
      verified: false,
      needsLogin: false,
      session,
      totalAuctions: 0,
      openCount: 0,
      closedCount: 0,
      visibleCount: 0,
      auctions: [],
      error:
        lang === 'en'
          ? 'Your Warframe.market account is not verified yet.'
          : '当前 Warframe.market 账号尚未完成游戏内验证。',
    };
  }

  try {
    const raw = await hooks.getMyAuctions(session);
    const attrNames = new Map((ctx.rivenCatalog?.attributes ?? []).map(a => [a.slug, a.name]));
    const formatted = raw.map(a => formatRivenAuctionEntry(a, attrNames));
    const openCount = formatted.filter(a => !a.closed).length;
    const visibleCount = formatted.filter(a => !a.closed && a.visible).length;
    return {
      available: true,
      authenticated: true,
      verified: true,
      session,
      totalAuctions: formatted.length,
      openCount,
      closedCount: formatted.length - openCount,
      visibleCount,
      auctions: formatted.slice(0, limit),
    };
  } catch (err) {
    return {
      available: true,
      authenticated: true,
      verified: true,
      session,
      totalAuctions: 0,
      openCount: 0,
      closedCount: 0,
      visibleCount: 0,
      auctions: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function getMyMarketOrders(
  ctx: AssistantContext,
  input: GetMyMarketOrdersInput,
  market?: AssistantMarketProvider,
): Promise<GetMyMarketOrdersResult> {
  const lang = input.lang ?? ctx.defaultLang ?? 'zh';
  const fallbackSession: WfmSessionInfo = { connected: false, platform: 'pc' };

  if (!market) {
    return {
      available: false,
      authenticated: false,
      verified: false,
      needsLogin: false,
      session: fallbackSession,
      undercutsChecked: 0,
      undercutsCapped: false,
      error:
        lang === 'en'
          ? 'Warframe.market order management is only available in the desktop app.'
          : 'Warframe.market 订单查询与管理仅在桌面客户端中可用。',
    };
  }

  let session: WfmSessionInfo;
  try {
    session = await market.getSession();
  } catch (err) {
    return {
      available: false,
      authenticated: false,
      verified: false,
      needsLogin: false,
      session: fallbackSession,
      undercutsChecked: 0,
      undercutsCapped: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (!session.connected) {
    return {
      available: true,
      authenticated: false,
      verified: false,
      needsLogin: true,
      session,
      undercutsChecked: 0,
      undercutsCapped: false,
      error:
        lang === 'en'
          ? 'Not signed in to Warframe.market yet. Please sign in on the Market page first.'
          : '尚未登录 Warframe.market 账号，请先在软件的「市场」页面登录后再查看或管理订单。',
    };
  }

  if (session.verified !== true) {
    return {
      available: true,
      authenticated: true,
      verified: false,
      needsLogin: false,
      session,
      undercutsChecked: 0,
      undercutsCapped: false,
      error:
        lang === 'en'
          ? 'Your Warframe.market account is not verified yet. Verify your in-game account on warframe.market first.'
          : '当前 Warframe.market 账号尚未完成游戏内验证，请先前往 warframe.market 完成验证。',
    };
  }

  let wfmItems: WfmItemRecord[];
  let myOrders: WfmOrderRecord[];
  try {
    [wfmItems, myOrders] = await Promise.all([
      market.getItems(session),
      market.getMyOrders(session),
    ]);
  } catch (err) {
    return {
      available: true,
      authenticated: true,
      verified: true,
      session,
      undercutsChecked: 0,
      undercutsCapped: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const orderType = input.orderType ?? 'all';
  const filtered =
    orderType === 'all' ? myOrders : myOrders.filter(o => o.type === orderType);

  const lowestByOrderKey: Record<string, number | null> = {};
  let undercutsChecked = 0;
  let undercutsCapped = false;

  if (input.checkUndercuts === true) {
    const byWfmId = new Map(wfmItems.map(item => [item.id, item]));
    const checkLimit = clampInt(
      input.maxUndercutChecks,
      MAX_UNDERCUT_CHECKS,
      1,
      MAX_UNDERCUT_CHECKS,
    );
    const sellOrders = filtered.filter(o => o.type === 'sell' && o.visible !== false);
    if (sellOrders.length > checkLimit) undercutsCapped = true;

    const toCheck = sellOrders.slice(0, checkLimit);
    const bookCache = new Map<string, WfmOrderRecord[]>();

    const uniqueSlugs: string[] = [];
    const seenSlugs = new Set<string>();
    for (const order of toCheck) {
      const wfmItem = byWfmId.get(order.itemId);
      if (!wfmItem?.slug || seenSlugs.has(wfmItem.slug)) continue;
      seenSlugs.add(wfmItem.slug);
      uniqueSlugs.push(wfmItem.slug);
    }

    await mapWithConcurrency(uniqueSlugs, 3, async slug => {
      try {
        const book = await market.getBook(session, slug);
        bookCache.set(slug, book);
      } catch {
        // Skip failed quote lookup
      }
    });

    for (const order of toCheck) {
      const wfmItem = byWfmId.get(order.itemId);
      if (!wfmItem?.slug) continue;
      const book = bookCache.get(wfmItem.slug);
      if (!book) continue;
      const summary = summarizeMarketBook(book, order, session.accountId);
      lowestByOrderKey[orderQuoteKey(order)] = summary.lowestIngameSell;
      undercutsChecked += 1;
    }
  }

  const analysis = analyzeMyOrders(
    filtered,
    wfmItems,
    ctx.catalog,
    lowestByOrderKey,
    lang,
    ctx.tradableSlugs,
  );

  return {
    available: true,
    authenticated: true,
    verified: true,
    session,
    undercutsChecked,
    undercutsCapped,
    analysis,
  };
}

export async function proposeMarketOrders(
  ctx: AssistantContext,
  input: ManageMarketOrdersInput,
  market?: AssistantMarketProvider,
): Promise<ManageMarketOrdersResult> {
  const lang = input.lang ?? ctx.defaultLang ?? 'zh';
  const fallbackSession: WfmSessionInfo = { connected: false, platform: 'pc' };

  if (!market) {
    return {
      available: false,
      authenticated: false,
      verified: false,
      needsLogin: false,
      requiresConfirmation: true,
      executed: false,
      session: fallbackSession,
      error:
        lang === 'en'
          ? 'Warframe.market order management is only available in the desktop app.'
          : 'Warframe.market 挂单管理仅在桌面客户端中可用。',
    };
  }

  let session: WfmSessionInfo;
  try {
    session = await market.getSession();
  } catch (err) {
    return {
      available: false,
      authenticated: false,
      verified: false,
      needsLogin: false,
      requiresConfirmation: true,
      executed: false,
      session: fallbackSession,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  if (!session.connected) {
    return {
      available: true,
      authenticated: false,
      verified: false,
      needsLogin: true,
      requiresConfirmation: true,
      executed: false,
      session,
      error:
        lang === 'en'
          ? 'Please sign in to Warframe.market before creating or editing orders.'
          : '请先登录 Warframe.market 账号后再生成或提交挂单方案。',
    };
  }

  if (session.verified !== true) {
    return {
      available: true,
      authenticated: true,
      verified: false,
      needsLogin: false,
      requiresConfirmation: true,
      executed: false,
      session,
      error:
        lang === 'en'
          ? 'Your Warframe.market account must be verified in-game before modifying orders.'
          : '当前 Warframe.market 账号尚未完成游戏内验证，暂无法挂单或改价。',
    };
  }

  let wfmItems: WfmItemRecord[];
  let myOrders: WfmOrderRecord[];
  try {
    [wfmItems, myOrders] = await Promise.all([
      market.getItems(session),
      market.getMyOrders(session),
    ]);
  } catch (err) {
    return {
      available: true,
      authenticated: true,
      verified: true,
      requiresConfirmation: true,
      executed: false,
      session,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  // Fetch live lowest sell prices for up to MAX_UNDERCUT_CHECKS unique slugs referenced by create/update ops
  // so price anomaly warnings are always grounded in real live in-game prices.
  const byWfmId = new Map(wfmItems.map(item => [item.id, item]));
  const myOrderById = new Map(myOrders.map(order => [order.id, order]));
  const lowestSellByQuoteKey: Record<string, number | null> = {};
  const lowestSellBySlug: Record<string, number | null> = {};
  const bookCache = new Map<string, WfmOrderRecord[]>();

  const ops = input.operations.slice(0, MAX_MARKET_PLAN_OPS);
  type PreparedPlanLookup =
    | {
        kind: 'create';
        op: (typeof ops)[number];
        resolved: NonNullable<ReturnType<typeof resolveWfmItem>>;
      }
    | {
        kind: 'update';
        existing: WfmOrderRecord;
        slug: string;
      };

  const prepared: PreparedPlanLookup[] = [];
  const uniqueSlugs: string[] = [];
  const queuedSlugs = new Set<string>();

  const queueSlug = (slug: string) => {
    if (!slug || queuedSlugs.has(slug) || uniqueSlugs.length >= MAX_UNDERCUT_CHECKS) return;
    queuedSlugs.add(slug);
    uniqueSlugs.push(slug);
  };

  for (const op of ops) {
    if (op.kind === 'create') {
      const lookup =
        (op.wfmItemId ?? '').trim() ||
        (op.slug ?? '').trim() ||
        (op.lotusItemId ?? '').trim() ||
        (op.query ?? '').trim();
      if (!lookup) continue;
      const resolved = resolveWfmItem(lookup, wfmItems, ctx.catalog, ctx.tradableSlugs);
      if (!resolved) continue;
      queueSlug(resolved.wfmItem.slug);
      prepared.push({ kind: 'create', op, resolved });
    } else if (op.kind === 'update' && op.orderId) {
      const existing = myOrderById.get(op.orderId.trim());
      if (!existing) continue;
      const wfmItem = byWfmId.get(existing.itemId);
      if (!wfmItem?.slug) continue;
      queueSlug(wfmItem.slug);
      prepared.push({ kind: 'update', existing, slug: wfmItem.slug });
    }
  }

  await mapWithConcurrency(uniqueSlugs, 3, async slug => {
    try {
      const book = await market.getBook(session, slug);
      bookCache.set(slug, book);
    } catch {
      // Skip failed quote lookup
    }
  });

  for (const entry of prepared) {
    if (entry.kind === 'create') {
      const { op, resolved } = entry;
      const book = bookCache.get(resolved.wfmItem.slug);
      if (!book) continue;
      const defaultExtras = defaultMarketExtras({
        maxRank: resolved.wfmItem.maxRank ?? undefined,
        subtypes: resolved.wfmItem.subtypes,
        maxCharges: resolved.wfmItem.maxCharges ?? undefined,
        maxAmberStars: resolved.wfmItem.maxAmberStars ?? undefined,
        maxCyanStars: resolved.wfmItem.maxCyanStars ?? undefined,
        bulkTradable: resolved.wfmItem.bulkTradable,
      });
      const target = {
        ...(op.rank !== undefined
          ? { rank: op.rank }
          : resolved.wfmItem.maxRank != null
            ? { rank: 0 }
            : {}),
        ...(defaultExtras.subtype !== undefined ? { subtype: defaultExtras.subtype } : {}),
        ...(defaultExtras.charges !== undefined ? { charges: defaultExtras.charges } : {}),
        ...(defaultExtras.amberStars !== undefined
          ? { amberStars: defaultExtras.amberStars }
          : {}),
        ...(defaultExtras.cyanStars !== undefined
          ? { cyanStars: defaultExtras.cyanStars }
          : {}),
        ...(op.subtype ? { subtype: op.subtype } : {}),
        ...(op.charges !== undefined ? { charges: op.charges } : {}),
        ...(op.amberStars !== undefined ? { amberStars: op.amberStars } : {}),
        ...(op.cyanStars !== undefined ? { cyanStars: op.cyanStars } : {}),
      };
      const summary = summarizeMarketBook(book, target, session.accountId);
      const key = orderQuoteKey({ itemId: resolved.wfmItem.id, ...target });
      lowestSellByQuoteKey[key] = summary.lowestIngameSell;
      lowestSellBySlug[resolved.wfmItem.slug] = summary.lowestIngameSell;
    } else {
      const book = bookCache.get(entry.slug);
      if (!book) continue;
      const summary = summarizeMarketBook(book, entry.existing, session.accountId);
      lowestSellByQuoteKey[orderQuoteKey(entry.existing)] = summary.lowestIngameSell;
      lowestSellBySlug[entry.slug] = summary.lowestIngameSell;
    }
  }

  const plan = buildMarketOrderActionPlan({
    session,
    operations: input.operations,
    wfmItems,
    myOrders,
    catalog: ctx.catalog,
    tradableSlugs: ctx.tradableSlugs,
    inventory: (ctx.inventory as Record<string, unknown> | null) ?? null,
    masterySources: (ctx.masterySources as Record<string, unknown> | null) ?? null,
    lowestSellByQuoteKey,
    lowestSellBySlug,
  });

  return {
    available: true,
    authenticated: true,
    verified: true,
    requiresConfirmation: true,
    executed: false,
    session,
    plan,
  };
}

const VALID_QUERY_DATASETS = new Set<QueryDataDataset>([
  'schema',
  'catalog',
  'inventory',
  'foundry',
  'vendors',
  'world',
  'resurgence',
  'baro',
  'relics',
  'prices',
  'rivens',
  'shards',
  'mods',
  'ledger',
  'todos',
]);

const VALID_PLANNER_DOMAINS = new Set<PlannerDomain>([
  'farming',
  'mastery',
  'relics',
  'aya_exchange',
  'baro_value',
  'inventory_value',
  'mining',
  'mods_endo',
]);

export const ASSISTANT_TOOL_DEFINITIONS: readonly AssistantToolDefinition[] = [
  {
    name: 'query_data',
    description:
      'Read-only structured query across ALL TennoLedger datasets: schema, catalog (pass itemId or detail:true for deep stats/abilities/recipe/drops/relics/price/wiki), inventory (balances incl. Aya/Void Traces/Stela, MR, stock), world (live daily snapshot), resurgence (Varzia rotation & Aya offers), baro (Void Trader manifest), relics, prices, rivens (disposition & good-roll grades), shards (Archon Shards & fusion capacities), mods, ledger (trade P&L & history), and todos.',
    inputSchema: {
      type: 'object',
      properties: {
        dataset: {
          type: 'string',
          enum: [
            'schema',
            'catalog',
            'inventory',
            'foundry',
            'vendors',
            'world',
            'resurgence',
            'baro',
            'relics',
            'prices',
            'rivens',
            'shards',
            'mods',
            'ledger',
            'todos',
          ],
          description: 'Target dataset to query.',
        },
        itemId: {
          type: 'string',
          description: 'Exact catalog/relic/riven/todo ID (on catalog returns full deep inspection).',
        },
        queries: {
          type: 'array',
          items: { type: 'string' },
          description: 'Multi-candidate EN/ZH/pinyin search terms.',
        },
        where: {
          type: 'object',
          properties: {
            category: { type: 'string' },
            ownedOnly: { type: 'boolean' },
            favoriteOnly: { type: 'boolean' },
            unmasteredOnly: { type: 'boolean' },
            vaulted: { type: 'string', enum: ['all', 'yes', 'no'] },
            era: { type: 'string' },
            veiled: { type: 'boolean' },
            tradeableOnly: { type: 'boolean' },
            minPrice: { type: 'number', minimum: 0 },
            maxPrice: { type: 'number', minimum: 0 },
            status: { type: 'string' },
            days: { type: 'integer', minimum: 1, maximum: 3650 },
            since: { type: 'string' },
            until: { type: 'string' },
          },
          additionalProperties: false,
        },
        sortBy: { type: 'string' },
        sortDir: { type: 'string', enum: ['asc', 'desc'] },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        detail: {
          type: 'boolean',
          description: 'When true on catalog/relics with a single query, returns deep item inspection or target relic lookup.',
        },
        lang: { type: 'string', enum: ['auto', 'zh', 'en'] },
        now: { type: 'number' },
      },
      required: ['dataset'],
      additionalProperties: false,
    },
  },
  {
    name: 'run_planner',
    description:
      'Run TennoLedger’s deterministic math & optimization engines: farming (missing crafting materials & overlapping farm routes), mastery (MR progress & fastest XP targets), relics (relic reverse-lookup or cracking advisor), aya_exchange (exact Aya → Prime Resurgence Relic 4-man Radshare E[max] vs Intact vs Direct Sell profit optimizer), baro_value (Ducat-to-Plat ranking), inventory_value (complete Prime sets & liquid Plat audit), mining (open-world ore/gem routes & missing blueprints), mods_endo (Mod upgrade Endo/Credit budget & duplicate Mod dissolve Endo calculator).',
    inputSchema: {
      type: 'object',
      properties: {
        domain: {
          type: 'string',
          enum: [
            'farming',
            'mastery',
            'relics',
            'aya_exchange',
            'baro_value',
            'inventory_value',
            'mining',
            'mods_endo',
          ],
          description: 'Deterministic planner engine to run.',
        },
        itemIds: { type: 'array', items: { type: 'string' } },
        goals: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              itemId: { type: 'string' },
              quantity: { type: 'integer', minimum: 1 },
              targetRank: { type: 'integer', minimum: 0, maximum: 20 },
            },
            required: ['itemId'],
            additionalProperties: false,
          },
        },
        useFavoritesIfEmpty: { type: 'boolean' },
        mode: { type: 'string' },
        era: { type: 'string', enum: ['Lith', 'Meso', 'Neo', 'Axi', 'Requiem'] },
        vaulted: { type: 'string', enum: ['all', 'yes', 'no'] },
        ownedOnly: { type: 'boolean' },
        targetItemId: { type: 'string' },
        targetQuery: { type: 'string' },
        sortBy: { type: 'string' },
        keepDuplicates: { type: 'integer', minimum: 1, maximum: 100 },
        protectFavorites: { type: 'boolean' },
        includeForma: { type: 'boolean' },
        category: { type: 'string' },
        minPrice: { type: 'number', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 30 },
        lang: { type: 'string', enum: ['zh', 'en'] },
        now: { type: 'number' },
      },
      required: ['domain'],
      additionalProperties: false,
    },
  },
  {
    name: 'market_read',
    description:
      'Live read-only Warframe.market API query. Use kind="book" to fetch live in-game lowest sell, highest buy, spread, and suggested competitive sell price for an item. Use kind="my_orders" (optionally checkUndercuts:true) to inspect active WM orders. Use kind="riven_search" to search live WM Riven auctions by weapon/stats, and kind="my_auctions" to inspect the user’s active Riven contracts.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['book', 'my_orders', 'riven_search', 'my_auctions'] },
        query: { type: 'string' },
        slug: { type: 'string' },
        itemId: { type: 'string' },
        rank: { type: 'integer', minimum: 0, maximum: 100 },
        subtype: { type: 'string' },
        orderType: { type: 'string', enum: ['all', 'sell', 'buy'] },
        checkUndercuts: { type: 'boolean' },
        maxUndercutChecks: { type: 'integer', minimum: 1, maximum: MAX_UNDERCUT_CHECKS },
        weapon: { type: 'string' },
        positiveStats: { type: 'array', items: { type: 'string' } },
        negativeStats: { type: 'array', items: { type: 'string' } },
        masteryRankMin: { type: 'integer', minimum: 0, maximum: 18 },
        masteryRankMax: { type: 'integer', minimum: 0, maximum: 18 },
        reRollsMin: { type: 'integer', minimum: 0, maximum: 999999 },
        reRollsMax: { type: 'integer', minimum: 0, maximum: 999999 },
        polarity: { type: 'string', enum: ['madurai', 'vazarin', 'naramon', 'zenurik', 'unairu', 'penjaga'] },
        buyoutPolicy: { type: 'string', enum: ['direct', 'with', 'without'] },
        sortBy: { type: 'string', enum: ['price_asc', 'price_desc'] },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        lang: { type: 'string', enum: ['zh', 'en'] },
      },
      required: ['kind'],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_market_orders',
    description:
      'Build a safe, human-in-the-loop Warframe.market order action plan (create, update, delete, close, or set_all_visibility; up to 10 ops). NEVER mutates live orders directly—emits an interactive confirmation card for the user to review and click Confirm.',
    inputSchema: {
      type: 'object',
      properties: {
        operations: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_MARKET_PLAN_OPS,
          items: {
            type: 'object',
            properties: {
              kind: {
                type: 'string',
                enum: ['create', 'update', 'delete', 'close', 'set_all_visibility'],
              },
              orderId: { type: 'string' },
              wfmItemId: { type: 'string' },
              slug: { type: 'string' },
              lotusItemId: { type: 'string' },
              query: { type: 'string' },
              orderType: { type: 'string', enum: ['sell', 'buy'] },
              platinum: { type: 'integer', minimum: 1, maximum: 800000 },
              quantity: { type: 'integer', minimum: 1, maximum: 9998 },
              visible: { type: 'boolean' },
              rank: { type: 'integer', minimum: 0, maximum: 100 },
              subtype: { type: 'string' },
              charges: { type: 'integer', minimum: 0, maximum: 100 },
              amberStars: { type: 'integer', minimum: 0, maximum: 100 },
              cyanStars: { type: 'integer', minimum: 0, maximum: 100 },
              perTrade: { type: 'integer', minimum: 1, maximum: 6 },
              reason: { type: 'string' },
            },
            required: ['kind'],
          },
        },
        lang: { type: 'string', enum: ['zh', 'en'] },
      },
      required: ['operations'],
      additionalProperties: false,
    },
  },
  {
    name: 'app_action',
    description:
      'Safe local TennoLedger app control: kind="favorite" (list/add/remove tracked favorites), kind="todo" (list/add/update/increment/complete/remove/reorder tactical TodoList tasks), kind="navigate" (switch TennoLedger page/sub-view or open a Warframe.market trade modal), or kind="set_market_status" (update WM online status: ingame/online/invisible/auto).',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['favorite', 'todo', 'navigate', 'set_market_status'] },
        status: { type: 'string', enum: ['ingame', 'online', 'invisible', 'auto'] },
        action: { type: 'string' },
        itemIds: { type: 'array', items: { type: 'string' } },
        queries: { type: 'array', items: { type: 'string' } },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        todoId: { type: 'string' },
        title: { type: 'string' },
        notes: { type: 'string' },
        category: { type: 'string', enum: [...TODO_CATEGORIES] },
        priority: { type: 'integer', minimum: 0, maximum: 200 },
        target: { type: 'integer', minimum: 1, maximum: 9999 },
        current: { type: 'integer', minimum: 0, maximum: 9999 },
        delta: { type: 'integer' },
        completed: { type: 'boolean' },
        resetPolicy: { type: 'string', enum: [...TODO_RESET_POLICIES] },
        notifyEnabled: { type: 'boolean' },
        linkedItemId: { type: 'string' },
        trigger: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['always', 'cycle', 'bounty_reward', 'arbitration', 'fissure', 'reward_mission'],
            },
            cycleId: { type: 'string', enum: [...TODO_CYCLE_IDS] },
            targetState: { type: 'string' },
            query: { type: 'string' },
            itemId: { type: 'string' },
            syndicateTag: { type: 'string' },
            tiers: { type: 'array', items: { type: 'string' } },
            nodeQuery: { type: 'string' },
            tier: { type: 'string' },
            steelPath: { type: 'boolean' },
            missionType: { type: 'string' },
            rewardCategory: {
              type: 'string',
              enum: ['catalyst', 'reactor', 'exilus', 'weapon', 'any'],
            },
          },
          required: ['kind'],
        },
        targetIndex: { type: 'integer', minimum: 0, maximum: 200 },
        page: {
          type: 'string',
          enum: [
            'foundry',
            'mastery',
            'inventory',
            'relic',
            'resources',
            'planner',
            'rivens',
            'market',
            'analytics',
            'arbitrations',
            'bounties',
            'overview',
            'world',
            'help',
          ],
        },
        view: { type: 'string' },
        openMarketItemId: { type: 'string' },
        openMarketQuery: { type: 'string' },
        lang: { type: 'string', enum: ['zh', 'en'] },
        now: { type: 'number' },
      },
      required: ['kind'],
      additionalProperties: false,
    },
  },
  {
    name: 'resolve_wiki',
    description:
      'Resolve verified Warframe Wiki links (Huiji Wiki for Chinese, Official Warframe Wiki for English) for an item ID or search query. Only set openBrowser:true when the user explicitly asks to open the page in their browser.',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: { type: 'string' },
        query: { type: 'string' },
        lang: { type: 'string', enum: ['auto', 'zh', 'en'] },
        openBrowser: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string');
}

function isValidLang(value: unknown): value is WikiLanguage {
  return value === 'zh' || value === 'en';
}

export async function executeAssistantTool(
  ctx: AssistantContext,
  name: string,
  args: unknown,
  hooks?: AssistantToolHooks,
): Promise<AssistantToolResponse> {
  const rawArgs = args === undefined || args === null ? {} : args;
  if (!isPlainObject(rawArgs)) {
    return {
      ok: false,
      tool: String(name),
      error: 'Tool arguments must be a JSON object',
    };
  }

  switch (name) {
    case 'query_data': {
      if (
        typeof rawArgs.dataset !== 'string' ||
        !VALID_QUERY_DATASETS.has(rawArgs.dataset as QueryDataDataset)
      ) {
        return {
          ok: false,
          tool: name,
          error:
            '`dataset` must be one of schema, catalog, inventory, foundry, vendors, world, resurgence, baro, relics, prices, rivens, shards, mods, ledger, todos',
        };
      }
      if (rawArgs.itemId !== undefined && typeof rawArgs.itemId !== 'string') {
        return { ok: false, tool: name, error: '`itemId` must be a string' };
      }
      if (rawArgs.queries !== undefined && !isStringArray(rawArgs.queries)) {
        return { ok: false, tool: name, error: '`queries` must be an array of strings' };
      }
      if (rawArgs.where !== undefined && !isPlainObject(rawArgs.where)) {
        return { ok: false, tool: name, error: '`where` must be an object' };
      }
      if (rawArgs.sortBy !== undefined && typeof rawArgs.sortBy !== 'string') {
        return { ok: false, tool: name, error: '`sortBy` must be a string' };
      }
      if (rawArgs.sortDir !== undefined && rawArgs.sortDir !== 'asc' && rawArgs.sortDir !== 'desc') {
        return { ok: false, tool: name, error: '`sortDir` must be "asc" or "desc"' };
      }
      if (rawArgs.limit !== undefined && (typeof rawArgs.limit !== 'number' || !Number.isFinite(rawArgs.limit))) {
        return { ok: false, tool: name, error: '`limit` must be a finite number' };
      }
      if (rawArgs.detail !== undefined && typeof rawArgs.detail !== 'boolean') {
        return { ok: false, tool: name, error: '`detail` must be a boolean' };
      }
      if (
        rawArgs.lang !== undefined &&
        rawArgs.lang !== 'auto' &&
        rawArgs.lang !== 'zh' &&
        rawArgs.lang !== 'en'
      ) {
        return { ok: false, tool: name, error: '`lang` must be "auto", "zh", or "en"' };
      }
      if (rawArgs.now !== undefined && (typeof rawArgs.now !== 'number' || !Number.isFinite(rawArgs.now))) {
        return { ok: false, tool: name, error: '`now` must be a finite timestamp in milliseconds' };
      }

      const rawWhere = isPlainObject(rawArgs.where) ? rawArgs.where : undefined;
      const where: QueryDataWhere | undefined = rawWhere
        ? {
            ...(typeof rawWhere.category === 'string' ? { category: rawWhere.category } : {}),
            ...(typeof rawWhere.ownedOnly === 'boolean' ? { ownedOnly: rawWhere.ownedOnly } : {}),
            ...(typeof rawWhere.favoriteOnly === 'boolean' ? { favoriteOnly: rawWhere.favoriteOnly } : {}),
            ...(typeof rawWhere.unmasteredOnly === 'boolean' ? { unmasteredOnly: rawWhere.unmasteredOnly } : {}),
            ...(rawWhere.vaulted === 'all' || rawWhere.vaulted === 'yes' || rawWhere.vaulted === 'no'
              ? { vaulted: rawWhere.vaulted }
              : {}),
            ...(typeof rawWhere.era === 'string' ? { era: rawWhere.era } : {}),
            ...(typeof rawWhere.veiled === 'boolean' ? { veiled: rawWhere.veiled } : {}),
            ...(typeof rawWhere.tradeableOnly === 'boolean' ? { tradeableOnly: rawWhere.tradeableOnly } : {}),
            ...(typeof rawWhere.minPrice === 'number' && Number.isFinite(rawWhere.minPrice) && rawWhere.minPrice >= 0
              ? { minPrice: rawWhere.minPrice }
              : {}),
            ...(typeof rawWhere.maxPrice === 'number' && Number.isFinite(rawWhere.maxPrice) && rawWhere.maxPrice >= 0
              ? { maxPrice: rawWhere.maxPrice }
              : {}),
            ...(typeof rawWhere.status === 'string' ? { status: rawWhere.status } : {}),
            ...(typeof rawWhere.days === 'number' && Number.isFinite(rawWhere.days) && rawWhere.days >= 1
              ? { days: rawWhere.days }
              : {}),
            ...(typeof rawWhere.since === 'string' ? { since: rawWhere.since } : {}),
            ...(typeof rawWhere.until === 'string' ? { until: rawWhere.until } : {}),
            ...(typeof rawWhere.summaryOnly === 'boolean' ? { summaryOnly: rawWhere.summaryOnly } : {}),
          }
        : undefined;

      const data = queryAssistantData(ctx, {
        dataset: rawArgs.dataset as QueryDataDataset,
        itemId: rawArgs.itemId,
        queries: rawArgs.queries,
        where,
        sortBy: rawArgs.sortBy,
        sortDir: rawArgs.sortDir,
        limit: rawArgs.limit,
        detail: rawArgs.detail,
        lang: rawArgs.lang,
        now: rawArgs.now,
      });
      return { ok: true, tool: name, data };
    }

    case 'run_planner': {
      if (
        typeof rawArgs.domain !== 'string' ||
        !VALID_PLANNER_DOMAINS.has(rawArgs.domain as PlannerDomain)
      ) {
        return {
          ok: false,
          tool: name,
          error:
            '`domain` must be one of farming, mastery, relics, aya_exchange, baro_value, inventory_value, mining, mods_endo',
        };
      }
      if (rawArgs.itemIds !== undefined && !isStringArray(rawArgs.itemIds)) {
        return { ok: false, tool: name, error: '`itemIds` must be an array of strings' };
      }
      let goals: RunPlannerGoalInput[] | undefined;
      if (rawArgs.goals !== undefined) {
        if (!Array.isArray(rawArgs.goals)) {
          return { ok: false, tool: name, error: '`goals` must be an array of { itemId, quantity?, targetRank? }' };
        }
        goals = [];
        for (const entry of rawArgs.goals) {
          if (!isPlainObject(entry) || typeof entry.itemId !== 'string' || !entry.itemId.trim()) {
            return { ok: false, tool: name, error: 'Each entry in `goals` must have a non-empty string `itemId`' };
          }
          if (
            entry.quantity !== undefined &&
            (typeof entry.quantity !== 'number' || !Number.isFinite(entry.quantity) || entry.quantity < 1)
          ) {
            return { ok: false, tool: name, error: 'Each goal `quantity` must be a positive number' };
          }
          if (
            entry.targetRank !== undefined &&
            (typeof entry.targetRank !== 'number' || !Number.isInteger(entry.targetRank) || entry.targetRank < 0)
          ) {
            return { ok: false, tool: name, error: 'Each goal `targetRank` must be a non-negative integer' };
          }
          goals.push({
            itemId: entry.itemId,
            ...(entry.quantity !== undefined ? { quantity: entry.quantity } : {}),
            ...(entry.targetRank !== undefined ? { targetRank: entry.targetRank } : {}),
          });
        }
      }
      if (rawArgs.era !== undefined) {
        if (typeof rawArgs.era !== 'string' || !VALID_RELIC_ERAS.has(rawArgs.era)) {
          return { ok: false, tool: name, error: '`era` must be one of Lith, Meso, Neo, Axi, Requiem' };
        }
      }
      if (
        rawArgs.vaulted !== undefined &&
        rawArgs.vaulted !== 'all' &&
        rawArgs.vaulted !== 'yes' &&
        rawArgs.vaulted !== 'no'
      ) {
        return { ok: false, tool: name, error: '`vaulted` must be "all", "yes", or "no"' };
      }
      if (rawArgs.lang !== undefined && !isValidLang(rawArgs.lang)) {
        return { ok: false, tool: name, error: '`lang` must be "zh" or "en"' };
      }
      if (rawArgs.limit !== undefined && (typeof rawArgs.limit !== 'number' || !Number.isFinite(rawArgs.limit))) {
        return { ok: false, tool: name, error: '`limit` must be a finite number' };
      }
      if (rawArgs.now !== undefined && (typeof rawArgs.now !== 'number' || !Number.isFinite(rawArgs.now))) {
        return { ok: false, tool: name, error: '`now` must be a finite timestamp in milliseconds' };
      }

      const data = runAssistantPlanner(ctx, {
        domain: rawArgs.domain as PlannerDomain,
        itemIds: rawArgs.itemIds,
        goals,
        useFavoritesIfEmpty: typeof rawArgs.useFavoritesIfEmpty === 'boolean' ? rawArgs.useFavoritesIfEmpty : undefined,
        mode: typeof rawArgs.mode === 'string' ? rawArgs.mode : undefined,
        era: rawArgs.era as RunPlannerInput['era'],
        vaulted: rawArgs.vaulted,
        ownedOnly: typeof rawArgs.ownedOnly === 'boolean' ? rawArgs.ownedOnly : undefined,
        targetItemId: typeof rawArgs.targetItemId === 'string' ? rawArgs.targetItemId : undefined,
        targetQuery: typeof rawArgs.targetQuery === 'string' ? rawArgs.targetQuery : undefined,
        sortBy: typeof rawArgs.sortBy === 'string' ? rawArgs.sortBy : undefined,
        keepDuplicates: typeof rawArgs.keepDuplicates === 'number' ? rawArgs.keepDuplicates : undefined,
        protectFavorites: typeof rawArgs.protectFavorites === 'boolean' ? rawArgs.protectFavorites : undefined,
        includeForma: typeof rawArgs.includeForma === 'boolean' ? rawArgs.includeForma : undefined,
        category: typeof rawArgs.category === 'string' ? rawArgs.category : undefined,
        minPrice: typeof rawArgs.minPrice === 'number' && rawArgs.minPrice >= 0 ? rawArgs.minPrice : undefined,
        limit: rawArgs.limit,
        lang: rawArgs.lang,
        now: rawArgs.now,
      });
      return { ok: true, tool: name, data };
    }

    case 'market_read': {
      if (
        rawArgs.kind !== 'book' &&
        rawArgs.kind !== 'my_orders' &&
        rawArgs.kind !== 'riven_search' &&
        rawArgs.kind !== 'my_auctions'
      ) {
        return {
          ok: false,
          tool: name,
          error: '`kind` must be "book", "my_orders", "riven_search", or "my_auctions"',
        };
      }
      if (rawArgs.lang !== undefined && !isValidLang(rawArgs.lang)) {
        return { ok: false, tool: name, error: '`lang` must be "zh" or "en"' };
      }

      if (rawArgs.kind === 'riven_search') {
        if (rawArgs.weapon !== undefined && typeof rawArgs.weapon !== 'string') {
          return { ok: false, tool: name, error: '`weapon` must be a string' };
        }
        if (rawArgs.query !== undefined && typeof rawArgs.query !== 'string') {
          return { ok: false, tool: name, error: '`query` must be a string' };
        }
        if (rawArgs.positiveStats !== undefined && !isStringArray(rawArgs.positiveStats)) {
          return { ok: false, tool: name, error: '`positiveStats` must be an array of strings' };
        }
        if (rawArgs.negativeStats !== undefined && !isStringArray(rawArgs.negativeStats)) {
          return { ok: false, tool: name, error: '`negativeStats` must be an array of strings' };
        }
        const result = await searchMarketRivens(
          ctx,
          {
            weapon: rawArgs.weapon,
            query: rawArgs.query,
            positiveStats: rawArgs.positiveStats,
            negativeStats: rawArgs.negativeStats,
            masteryRankMin:
              typeof rawArgs.masteryRankMin === 'number' ? rawArgs.masteryRankMin : undefined,
            masteryRankMax:
              typeof rawArgs.masteryRankMax === 'number' ? rawArgs.masteryRankMax : undefined,
            reRollsMin: typeof rawArgs.reRollsMin === 'number' ? rawArgs.reRollsMin : undefined,
            reRollsMax: typeof rawArgs.reRollsMax === 'number' ? rawArgs.reRollsMax : undefined,
            polarity:
              typeof rawArgs.polarity === 'string'
                ? (rawArgs.polarity as RivenSearchInput['polarity'])
                : undefined,
            buyoutPolicy:
              rawArgs.buyoutPolicy === 'direct' ||
              rawArgs.buyoutPolicy === 'with' ||
              rawArgs.buyoutPolicy === 'without'
                ? rawArgs.buyoutPolicy
                : undefined,
            sortBy:
              rawArgs.sortBy === 'price_asc' || rawArgs.sortBy === 'price_desc'
                ? rawArgs.sortBy
                : undefined,
            limit: typeof rawArgs.limit === 'number' ? rawArgs.limit : undefined,
            lang: rawArgs.lang,
          },
          hooks,
        );
        return { ok: true, tool: name, data: { kind: 'riven_search', result } };
      }

      if (rawArgs.kind === 'my_auctions') {
        const result = await getMyMarketAuctions(
          ctx,
          {
            limit: typeof rawArgs.limit === 'number' ? rawArgs.limit : undefined,
            lang: rawArgs.lang,
          },
          hooks,
        );
        return { ok: true, tool: name, data: { kind: 'my_auctions', result } };
      }

      if (rawArgs.kind === 'book') {
        if (rawArgs.query !== undefined && typeof rawArgs.query !== 'string') {
          return { ok: false, tool: name, error: '`query` must be a string' };
        }
        if (rawArgs.slug !== undefined && typeof rawArgs.slug !== 'string') {
          return { ok: false, tool: name, error: '`slug` must be a string' };
        }
        if (rawArgs.itemId !== undefined && typeof rawArgs.itemId !== 'string') {
          return { ok: false, tool: name, error: '`itemId` must be a string' };
        }
        const hasLookup =
          (typeof rawArgs.query === 'string' && rawArgs.query.trim().length > 0) ||
          (typeof rawArgs.slug === 'string' && rawArgs.slug.trim().length > 0) ||
          (typeof rawArgs.itemId === 'string' && rawArgs.itemId.trim().length > 0);
        if (!hasLookup) {
          return {
            ok: false,
            tool: name,
            error: 'At least one of `query`, `slug`, or `itemId` must be a non-empty string for kind="book"',
          };
        }
        if (
          rawArgs.rank !== undefined &&
          (typeof rawArgs.rank !== 'number' || !Number.isInteger(rawArgs.rank) || rawArgs.rank < 0)
        ) {
          return { ok: false, tool: name, error: '`rank` must be a non-negative integer' };
        }
        if (rawArgs.subtype !== undefined && typeof rawArgs.subtype !== 'string') {
          return { ok: false, tool: name, error: '`subtype` must be a string' };
        }
        const result = await queryMarketBook(
          ctx,
          {
            query: rawArgs.query,
            slug: rawArgs.slug,
            itemId: rawArgs.itemId,
            rank: rawArgs.rank,
            subtype: rawArgs.subtype,
            lang: rawArgs.lang,
          },
          hooks?.market,
        );
        return { ok: true, tool: name, data: { kind: 'book', result } };
      }

      if (
        rawArgs.orderType !== undefined &&
        rawArgs.orderType !== 'all' &&
        rawArgs.orderType !== 'sell' &&
        rawArgs.orderType !== 'buy'
      ) {
        return { ok: false, tool: name, error: '`orderType` must be "all", "sell", or "buy"' };
      }
      if (rawArgs.checkUndercuts !== undefined && typeof rawArgs.checkUndercuts !== 'boolean') {
        return { ok: false, tool: name, error: '`checkUndercuts` must be a boolean' };
      }
      if (
        rawArgs.maxUndercutChecks !== undefined &&
        (typeof rawArgs.maxUndercutChecks !== 'number' ||
          !Number.isFinite(rawArgs.maxUndercutChecks) ||
          rawArgs.maxUndercutChecks < 1)
      ) {
        return { ok: false, tool: name, error: '`maxUndercutChecks` must be a positive integer' };
      }
      const result = await getMyMarketOrders(
        ctx,
        {
          orderType: rawArgs.orderType,
          checkUndercuts: rawArgs.checkUndercuts,
          maxUndercutChecks: rawArgs.maxUndercutChecks,
          lang: rawArgs.lang,
        },
        hooks?.market,
      );
      return { ok: true, tool: name, data: { kind: 'my_orders', result } };
    }

    case 'propose_market_orders': {
      if (!Array.isArray(rawArgs.operations) || rawArgs.operations.length === 0) {
        return {
          ok: false,
          tool: name,
          error: '`operations` must be a non-empty array of market order operations',
        };
      }
      if (rawArgs.lang !== undefined && !isValidLang(rawArgs.lang)) {
        return { ok: false, tool: name, error: '`lang` must be "zh" or "en"' };
      }

      const sanitizedOps: RawMarketOrderOperationInput[] = [];
      for (const entry of rawArgs.operations) {
        if (
          !isPlainObject(entry) ||
          typeof entry.kind !== 'string' ||
          !VALID_MARKET_ORDER_KINDS.has(entry.kind as MarketOrderOperationKind)
        ) {
          return {
            ok: false,
            tool: name,
            error:
              'Each operation must have `kind` in create, update, delete, close, or set_all_visibility',
          };
        }
        sanitizedOps.push({
          kind: entry.kind as MarketOrderOperationKind,
          ...(typeof entry.orderId === 'string' ? { orderId: entry.orderId } : {}),
          ...(typeof entry.wfmItemId === 'string' ? { wfmItemId: entry.wfmItemId } : {}),
          ...(typeof entry.slug === 'string' ? { slug: entry.slug } : {}),
          ...(typeof entry.lotusItemId === 'string' ? { lotusItemId: entry.lotusItemId } : {}),
          ...(typeof entry.query === 'string' ? { query: entry.query } : {}),
          ...(entry.orderType === 'sell' || entry.orderType === 'buy'
            ? { orderType: entry.orderType }
            : {}),
          ...(typeof entry.platinum === 'number' && Number.isFinite(entry.platinum)
            ? { platinum: entry.platinum }
            : {}),
          ...(typeof entry.quantity === 'number' && Number.isFinite(entry.quantity)
            ? { quantity: entry.quantity }
            : {}),
          ...(typeof entry.visible === 'boolean' ? { visible: entry.visible } : {}),
          ...(typeof entry.rank === 'number' && Number.isFinite(entry.rank)
            ? { rank: entry.rank }
            : {}),
          ...(typeof entry.subtype === 'string' ? { subtype: entry.subtype } : {}),
          ...(typeof entry.charges === 'number' && Number.isFinite(entry.charges)
            ? { charges: entry.charges }
            : {}),
          ...(typeof entry.amberStars === 'number' && Number.isFinite(entry.amberStars)
            ? { amberStars: entry.amberStars }
            : {}),
          ...(typeof entry.cyanStars === 'number' && Number.isFinite(entry.cyanStars)
            ? { cyanStars: entry.cyanStars }
            : {}),
          ...(typeof entry.perTrade === 'number' && Number.isFinite(entry.perTrade)
            ? { perTrade: entry.perTrade }
            : {}),
          ...(typeof entry.reason === 'string' ? { reason: entry.reason } : {}),
        });
      }

      const data = await proposeMarketOrders(
        ctx,
        {
          operations: sanitizedOps,
          lang: rawArgs.lang,
        },
        hooks?.market,
      );
      return { ok: true, tool: name, data };
    }

    case 'app_action': {
      if (
        rawArgs.kind !== 'favorite' &&
        rawArgs.kind !== 'todo' &&
        rawArgs.kind !== 'navigate' &&
        rawArgs.kind !== 'set_market_status'
      ) {
        return {
          ok: false,
          tool: name,
          error: '`kind` must be "favorite", "todo", "navigate", or "set_market_status"',
        };
      }

      if (rawArgs.kind === 'set_market_status') {
        const status = rawArgs.status;
        if (
          status !== 'ingame' &&
          status !== 'online' &&
          status !== 'invisible' &&
          status !== 'auto'
        ) {
          return {
            ok: false,
            tool: name,
            error: '`status` must be "ingame", "online", "invisible", or "auto"',
          };
        }
        if (rawArgs.lang !== undefined && !isValidLang(rawArgs.lang)) {
          return { ok: false, tool: name, error: '`lang` must be "zh" or "en"' };
        }
        if (!hooks?.setMarketStatus) {
          return {
            ok: true,
            tool: name,
            data: {
              kind: 'set_market_status',
              result: {
                available: false,
                authenticated: false,
                verified: false,
                requestedStatus: status,
                applied: false,
                error:
                  rawArgs.lang === 'en'
                    ? 'Warframe.market status control is only available in the desktop app.'
                    : 'Warframe.market 在线状态切换仅在桌面客户端中可用。',
              },
            },
          };
        }
        const result = await hooks.setMarketStatus({
          status,
          lang: rawArgs.lang,
        });
        return { ok: true, tool: name, data: { kind: 'set_market_status', result } };
      }

      if (rawArgs.kind === 'favorite') {
        if (rawArgs.action !== 'list' && rawArgs.action !== 'add' && rawArgs.action !== 'remove') {
          return { ok: false, tool: name, error: '`action` must be "list", "add", or "remove"' };
        }
        if (rawArgs.itemIds !== undefined && !isStringArray(rawArgs.itemIds)) {
          return { ok: false, tool: name, error: '`itemIds` must be an array of strings' };
        }
        if (rawArgs.queries !== undefined && !isStringArray(rawArgs.queries)) {
          return { ok: false, tool: name, error: '`queries` must be an array of strings' };
        }
        if (rawArgs.limit !== undefined && (typeof rawArgs.limit !== 'number' || !Number.isFinite(rawArgs.limit))) {
          return { ok: false, tool: name, error: '`limit` must be a finite number' };
        }

        if (rawArgs.action === 'list') {
          const result = manageFavorites(ctx, { action: 'list', limit: rawArgs.limit });
          return { ok: true, tool: name, data: { kind: 'favorite', result } };
        }

        const itemIds = rawArgs.itemIds ?? [];
        const queries = rawArgs.queries ?? [];
        if (itemIds.length === 0 && queries.length === 0) {
          return {
            ok: false,
            tool: name,
            error: 'At least one of `itemIds` or `queries` must be provided for add/remove',
          };
        }

        const planned = planFavoriteChanges(ctx, rawArgs.action, itemIds, queries);
        const updated: ManageFavoritesResult['updated'] = [];
        const failed: ManageFavoritesResult['failed'] = [...planned.failed];
        const enabled = rawArgs.action === 'add';

        if (planned.candidates.length > 0 && !hooks?.setFavorite) {
          for (const candidate of planned.candidates) {
            failed.push({ id: candidate.id, reason: 'favorite_hook_unavailable' });
          }
        } else if (hooks?.setFavorite) {
          for (const candidate of planned.candidates) {
            try {
              await hooks.setFavorite(candidate.id, enabled);
              updated.push(candidate);
            } catch (err) {
              failed.push({
                id: candidate.id,
                reason: err instanceof Error ? err.message : String(err),
              });
            }
          }
        }

        return {
          ok: true,
          tool: name,
          data: {
            kind: 'favorite',
            result: {
              action: rawArgs.action,
              updated,
              skipped: planned.skipped,
              failed,
            },
          },
        };
      }

      if (rawArgs.kind === 'navigate') {
        if (rawArgs.page !== undefined && typeof rawArgs.page !== 'string') {
          return { ok: false, tool: name, error: '`page` must be a string' };
        }
        if (rawArgs.view !== undefined && typeof rawArgs.view !== 'string') {
          return { ok: false, tool: name, error: '`view` must be a string' };
        }
        if (rawArgs.openMarketItemId !== undefined && typeof rawArgs.openMarketItemId !== 'string') {
          return { ok: false, tool: name, error: '`openMarketItemId` must be a string' };
        }
        if (rawArgs.openMarketQuery !== undefined && typeof rawArgs.openMarketQuery !== 'string') {
          return { ok: false, tool: name, error: '`openMarketQuery` must be a string' };
        }

        const resolved = navigateApp(ctx, {
          page: rawArgs.page as AssistantAppPage | undefined,
          view: rawArgs.view,
          openMarketItemId: rawArgs.openMarketItemId,
          openMarketQuery: rawArgs.openMarketQuery,
        });
        if (!resolved.ok) {
          return { ok: false, tool: name, error: resolved.error };
        }

        const result = resolved.data;
        if (result.page && hooks?.navigateApp) {
          try {
            await hooks.navigateApp({
              page: result.page,
              ...(result.view ? { view: result.view } : {}),
            });
            result.navigated = true;
          } catch (err) {
            result.navigated = false;
            result.navigateError = err instanceof Error ? err.message : String(err);
          }
        }
        if (result.marketTarget && hooks?.openMarketTrade) {
          try {
            await hooks.openMarketTrade(result.marketTarget);
            result.marketOpened = true;
          } catch (err) {
            result.marketOpened = false;
            result.marketError = err instanceof Error ? err.message : String(err);
          }
        }

        return { ok: true, tool: name, data: { kind: 'navigate', result } };
      }

      // kind === 'todo'
      if (
        typeof rawArgs.action !== 'string' ||
        !VALID_MANAGE_TODO_ACTIONS.has(rawArgs.action as ManageTodosAction)
      ) {
        return {
          ok: false,
          tool: name,
          error: '`action` must be one of list, add, update, increment, complete, remove, reorder',
        };
      }
      if (rawArgs.todoId !== undefined && typeof rawArgs.todoId !== 'string') {
        return { ok: false, tool: name, error: '`todoId` must be a string' };
      }
      if (rawArgs.title !== undefined && typeof rawArgs.title !== 'string') {
        return { ok: false, tool: name, error: '`title` must be a string' };
      }
      if (rawArgs.notes !== undefined && typeof rawArgs.notes !== 'string') {
        return { ok: false, tool: name, error: '`notes` must be a string' };
      }
      if (rawArgs.category !== undefined && typeof rawArgs.category !== 'string') {
        return { ok: false, tool: name, error: '`category` must be a string' };
      }
      if (rawArgs.priority !== undefined && (typeof rawArgs.priority !== 'number' || !Number.isFinite(rawArgs.priority))) {
        return { ok: false, tool: name, error: '`priority` must be a finite number' };
      }
      if (rawArgs.target !== undefined && (typeof rawArgs.target !== 'number' || !Number.isFinite(rawArgs.target) || rawArgs.target < 1)) {
        return { ok: false, tool: name, error: '`target` must be a positive integer' };
      }
      if (rawArgs.current !== undefined && (typeof rawArgs.current !== 'number' || !Number.isFinite(rawArgs.current) || rawArgs.current < 0)) {
        return { ok: false, tool: name, error: '`current` must be a non-negative integer' };
      }
      if (rawArgs.delta !== undefined && (typeof rawArgs.delta !== 'number' || !Number.isFinite(rawArgs.delta))) {
        return { ok: false, tool: name, error: '`delta` must be a finite number' };
      }
      if (rawArgs.completed !== undefined && typeof rawArgs.completed !== 'boolean') {
        return { ok: false, tool: name, error: '`completed` must be a boolean' };
      }
      if (rawArgs.resetPolicy !== undefined && typeof rawArgs.resetPolicy !== 'string') {
        return { ok: false, tool: name, error: '`resetPolicy` must be a string' };
      }
      if (rawArgs.notifyEnabled !== undefined && typeof rawArgs.notifyEnabled !== 'boolean') {
        return { ok: false, tool: name, error: '`notifyEnabled` must be a boolean' };
      }
      if (rawArgs.linkedItemId !== undefined && typeof rawArgs.linkedItemId !== 'string') {
        return { ok: false, tool: name, error: '`linkedItemId` must be a string' };
      }
      if (rawArgs.trigger !== undefined && !isPlainObject(rawArgs.trigger)) {
        return { ok: false, tool: name, error: '`trigger` must be an object' };
      }
      if (rawArgs.targetIndex !== undefined && (typeof rawArgs.targetIndex !== 'number' || !Number.isFinite(rawArgs.targetIndex))) {
        return { ok: false, tool: name, error: '`targetIndex` must be a finite number' };
      }
      if (rawArgs.lang !== undefined && !isValidLang(rawArgs.lang)) {
        return { ok: false, tool: name, error: '`lang` must be "zh" or "en"' };
      }
      if (rawArgs.now !== undefined && (typeof rawArgs.now !== 'number' || !Number.isFinite(rawArgs.now))) {
        return { ok: false, tool: name, error: '`now` must be a finite timestamp in milliseconds' };
      }

      const planned = manageTodos(ctx, {
        action: rawArgs.action as ManageTodosAction,
        todoId: rawArgs.todoId,
        title: rawArgs.title,
        notes: rawArgs.notes,
        category: rawArgs.category as TodoCategory | undefined,
        priority: rawArgs.priority,
        target: rawArgs.target,
        current: rawArgs.current,
        delta: rawArgs.delta,
        completed: rawArgs.completed,
        resetPolicy: rawArgs.resetPolicy as TodoResetPolicy | undefined,
        notifyEnabled: rawArgs.notifyEnabled,
        linkedItemId: rawArgs.linkedItemId,
        trigger: rawArgs.trigger ? sanitizeTodoTrigger(rawArgs.trigger) : undefined,
        targetIndex: rawArgs.targetIndex,
        lang: rawArgs.lang,
        now: rawArgs.now,
      });

      if (!planned.ok) {
        return { ok: false, tool: name, error: planned.error };
      }

      const result = planned.data;
      if (planned.mutated) {
        if (!hooks?.saveTodos) {
          result.saved = false;
          result.saveError = 'todo_save_hook_unavailable';
        } else {
          try {
            await hooks.saveTodos(planned.nextTodos);
            result.saved = true;
          } catch (err) {
            result.saved = false;
            result.saveError = err instanceof Error ? err.message : String(err);
          }
        }
      }

      return { ok: true, tool: name, data: { kind: 'todo', result } };
    }

    case 'resolve_wiki': {
      if (rawArgs.itemId !== undefined && typeof rawArgs.itemId !== 'string') {
        return { ok: false, tool: name, error: '`itemId` must be a string' };
      }
      if (rawArgs.query !== undefined && typeof rawArgs.query !== 'string') {
        return { ok: false, tool: name, error: '`query` must be a string' };
      }
      const hasItemId = typeof rawArgs.itemId === 'string' && rawArgs.itemId.trim().length > 0;
      const hasQuery = typeof rawArgs.query === 'string' && rawArgs.query.trim().length > 0;
      if (!hasItemId && !hasQuery) {
        return {
          ok: false,
          tool: name,
          error: 'At least one of `itemId` or `query` must be a non-empty string',
        };
      }
      if (
        rawArgs.lang !== undefined &&
        rawArgs.lang !== 'auto' &&
        rawArgs.lang !== 'zh' &&
        rawArgs.lang !== 'en'
      ) {
        return { ok: false, tool: name, error: '`lang` must be "auto", "zh", or "en"' };
      }
      if (rawArgs.openBrowser !== undefined && typeof rawArgs.openBrowser !== 'boolean') {
        return { ok: false, tool: name, error: '`openBrowser` must be a boolean' };
      }

      const data = resolveWikiAction(ctx, {
        itemId: rawArgs.itemId,
        query: rawArgs.query,
        lang: rawArgs.lang,
        openBrowser: rawArgs.openBrowser,
      });

      if (data.openRequested && data.openAllowed && hooks?.openWikiUrl && isSupportedWikiUrl(data.primary.url)) {
        try {
          await hooks.openWikiUrl(data.primary.url);
          data.opened = true;
        } catch (err) {
          data.opened = false;
          data.openError = err instanceof Error ? err.message : String(err);
        }
      }

      return { ok: true, tool: name, data };
    }

    default:
      return {
        ok: false,
        tool: String(name),
        error: `Unknown assistant tool: ${String(name)}`,
      };
  }
}
