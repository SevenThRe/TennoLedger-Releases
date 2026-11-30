import {
  arbitrationFactionZh,
  arbitrationPreferences,
  arbitrationSummary,
  blankArbitrationPreferences,
  duviriCycle,
} from './arbitrationModel.ts';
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
import { planResources, type ResourceGoal, type ResourceRecipe } from './resourcePlan.ts';
import { searchText } from './searchText.ts';
import {
  dailyIsCurrent,
  dailyRemaining,
  nextDailyReset,
  type StandingSnapshot,
  type SyndicateMeta,
} from './standingModel.ts';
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
  maxRank?: number;
  recipe?: AssistantCatalogRecipe;
  displayParts?: readonly { itemId: string; quantity: number }[];
  detail?: { wiki?: string };
};

export type AssistantInventorySnapshot = {
  complete?: boolean;
  counts?: Readonly<Record<string, number>>;
  pending?: Readonly<Record<string, number>>;
  upgradeCountsByRank?: Readonly<Record<string, Readonly<Record<string, number>> | null>> | null;
  favorites?: readonly string[];
  ranks?: Readonly<Record<string, number>>;
  helminth?: readonly string[] | null;
  incarnonInstalled?: readonly string[] | null;
};

export type AssistantContext = {
  catalog: readonly AssistantCatalogItem[];
  officialWikis?: Readonly<Record<string, string>>;
  farmCatalog?: readonly FarmCatalogItem[];
  inventory?: AssistantInventorySnapshot | null;
  world?: WorldStatus | null;
  standing?: StandingSnapshot | null;
  syndicates?: readonly SyndicateMeta[];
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

export type AssistantToolName =
  | 'search_items'
  | 'plan_farming'
  | 'get_daily_snapshot'
  | 'resolve_and_open_wiki';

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
};

export type AssistantToolResultMap = {
  search_items: SearchItemsResult;
  plan_farming: PlanFarmingResult;
  get_daily_snapshot: DailySnapshotResult;
  resolve_and_open_wiki: ResolveWikiActionResult;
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
  if (lang === 'en') return item.name;
  return cleanZh(item.zh) ?? item.name;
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
          .map(c => c.trim().toLowerCase())
          .filter(Boolean),
      )
    : null;
  const includeComponents =
    Boolean(options.includeComponents) || Boolean(categoryFilter?.has('component'));
  const favoriteSet = options.favoriteSet ?? new Set<string>();
  const ranked: RankedCatalogEntry[] = [];

  for (const item of catalog) {
    if (categoryFilter && !categoryFilter.has((item.category ?? '').toLowerCase())) {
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
    const zh = cleanZh(catItem?.zh ?? farmItem?.zh);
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
    const zh = cleanZh(catItem?.zh ?? farmItem?.zh);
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
    const zh = cleanZh(catItem?.zh ?? farmItem?.zh);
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
        tags: metas.map(m => m.tag),
        remaining: rem,
        rank: aff?.rank ?? null,
      });
    }

    for (const key of Object.keys(standingSnapshot.dailyRemaining)) {
      if (seenKeys.has(key)) continue;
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

  if (circuit) {
    const incompleteWf = circuit.normalWarframes.filter(w => !w.complete);
    const unownedIncarnons = circuit.steelPathIncarnons.filter(i => !i.owned && !i.installed);
    if (incompleteWf.length > 0 || unownedIncarnons.length > 0) {
      suggestedPriorities.push({
        kind: 'circuit',
        urgency: 'medium',
        title: en ? `Weekly Circuit ends in ${circuit.remaining}` : `本周回廊剩余 ${circuit.remaining}`,
        detail: en
          ? `${incompleteWf.length} uncompleted Warframe(s), ${unownedIncarnons.length} unowned Incarnon(s)`
          : `未完成战甲 ${incompleteWf.length} 个 · 未拥有灵化 ${unownedIncarnons.length} 个`,
      });
    }
  }

  const unownedFavorites = topFavorites.filter(f => f.owned === 0 || f.owned === null);
  if (unownedFavorites.length > 0) {
    const names = unownedFavorites
      .slice(0, 3)
      .map(f => (en ? f.name : f.zh ?? f.name))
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

export const ASSISTANT_TOOL_DEFINITIONS: readonly AssistantToolDefinition[] = [
  {
    name: 'search_items',
    description:
      'Search Warframe catalog items across English names, Chinese names, pinyin, or item IDs. Pass multiple candidate spellings/translations in `queries` to deduplicate and rank top matches with ownership, favorite status, and resolved Wiki link.',
    inputSchema: {
      type: 'object',
      properties: {
        queries: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description:
            'Candidate search strings (e.g. ["Gauss Prime", "高斯 Prime"] or pinyin).',
        },
        categories: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional category filter (e.g. ["warframe", "primary", "mod", "resource"]).',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          description: 'Maximum results to return (default 8, max 20).',
        },
        includeComponents: {
          type: 'boolean',
          description:
            'Set true to rank component/blueprint parts equally alongside finished items.',
        },
      },
      required: ['queries'],
      additionalProperties: false,
    },
  },
  {
    name: 'plan_farming',
    description:
      'Plan crafting requirements and overlapping farming routes for one or more Warframe item goals (or current favorites if empty). Accounts for owned inventory stock and pending foundry crafts.',
    inputSchema: {
      type: 'object',
      properties: {
        itemIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Catalog item IDs to craft or farm (quantity 1 each).',
        },
        goals: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              itemId: { type: 'string' },
              quantity: { type: 'integer', minimum: 1 },
            },
            required: ['itemId'],
            additionalProperties: false,
          },
          description: 'Explicit goals with itemId and optional target quantity.',
        },
        useFavoritesIfEmpty: {
          type: 'boolean',
          description:
            'When no itemIds/goals are provided, fall back to the user favorites list (defaults to true).',
        },
        lang: {
          type: 'string',
          enum: ['zh', 'en'],
          description: 'Preferred language for display labels.',
        },
        maxMaterials: {
          type: 'integer',
          minimum: 1,
          maximum: 30,
          description: 'Cap on returned missing materials (default 15, max 30).',
        },
        maxRoutes: {
          type: 'integer',
          minimum: 1,
          maximum: 15,
          description: 'Cap on recommended farming routes (default 8, max 15).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_daily_snapshot',
    description:
      'Get a concise snapshot of current Warframe world state and daily priorities: open-world & Duviri cycles, Arbitration schedule, top Void Fissures, high-value reward missions, active bounties, Baro Ki’Teer, weekly Circuit progress, remaining daily syndicate standing, and prioritized action highlights.',
    inputSchema: {
      type: 'object',
      properties: {
        lang: {
          type: 'string',
          enum: ['zh', 'en'],
          description: 'Language for localized labels and suggested priorities.',
        },
        now: {
          type: 'number',
          description: 'Optional Unix epoch milliseconds timestamp override.',
        },
        maxFissures: {
          type: 'integer',
          minimum: 1,
          maximum: 20,
          description: 'Max active fissures to include (default 8, max 20).',
        },
        maxBounties: {
          type: 'integer',
          minimum: 1,
          maximum: 12,
          description: 'Max active bounty syndicates to include (default 6, max 12).',
        },
        maxArbitrations: {
          type: 'integer',
          minimum: 1,
          maximum: 15,
          description: 'Max upcoming arbitration slots to include (default 5, max 15).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'resolve_and_open_wiki',
    description:
      'Resolve verified Warframe Wiki links (Huiji Wiki for Chinese, Official Warframe Wiki for English) for an item ID or search query, optionally opening the primary validated link in the user browser.',
    inputSchema: {
      type: 'object',
      properties: {
        itemId: {
          type: 'string',
          description: 'Exact catalog item ID if known.',
        },
        query: {
          type: 'string',
          description: 'Item name or topic query in Chinese or English.',
        },
        lang: {
          type: 'string',
          enum: ['auto', 'zh', 'en'],
          description:
            'Wiki language preference: "auto" detects Chinese vs English from query (default), or force "zh"/"en".',
        },
        openBrowser: {
          type: 'boolean',
          description:
            'If true, open the resolved primary Wiki URL in the browser (only when validated against whitelisted hosts).',
        },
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
    case 'search_items': {
      if (!isStringArray(rawArgs.queries)) {
        return {
          ok: false,
          tool: name,
          error: '`queries` must be a non-empty array of strings',
        };
      }
      const normalized = normalizeQueryList(rawArgs.queries);
      if (normalized.length === 0) {
        return {
          ok: false,
          tool: name,
          error: '`queries` must contain at least one non-empty string',
        };
      }
      if (rawArgs.categories !== undefined && !isStringArray(rawArgs.categories)) {
        return {
          ok: false,
          tool: name,
          error: '`categories` must be an array of strings',
        };
      }
      if (rawArgs.limit !== undefined && (typeof rawArgs.limit !== 'number' || !Number.isFinite(rawArgs.limit))) {
        return {
          ok: false,
          tool: name,
          error: '`limit` must be a finite number',
        };
      }
      if (rawArgs.includeComponents !== undefined && typeof rawArgs.includeComponents !== 'boolean') {
        return {
          ok: false,
          tool: name,
          error: '`includeComponents` must be a boolean',
        };
      }
      const data = searchItems(ctx, {
        queries: normalized,
        categories: rawArgs.categories,
        limit: rawArgs.limit,
        includeComponents: rawArgs.includeComponents,
      });
      return { ok: true, tool: name, data };
    }

    case 'plan_farming': {
      if (rawArgs.itemIds !== undefined && !isStringArray(rawArgs.itemIds)) {
        return {
          ok: false,
          tool: name,
          error: '`itemIds` must be an array of strings',
        };
      }
      let goals: PlanFarmingGoalInput[] | undefined;
      if (rawArgs.goals !== undefined) {
        if (!Array.isArray(rawArgs.goals)) {
          return {
            ok: false,
            tool: name,
            error: '`goals` must be an array of { itemId, quantity? } objects',
          };
        }
        goals = [];
        for (const entry of rawArgs.goals) {
          if (!isPlainObject(entry) || typeof entry.itemId !== 'string' || !entry.itemId.trim()) {
            return {
              ok: false,
              tool: name,
              error: 'Each entry in `goals` must have a non-empty string `itemId`',
            };
          }
          if (
            entry.quantity !== undefined &&
            (typeof entry.quantity !== 'number' || !Number.isFinite(entry.quantity) || entry.quantity < 1)
          ) {
            return {
              ok: false,
              tool: name,
              error: 'Each goal `quantity` must be a positive number',
            };
          }
          goals.push({
            itemId: entry.itemId,
            quantity: entry.quantity,
          });
        }
      }
      if (rawArgs.useFavoritesIfEmpty !== undefined && typeof rawArgs.useFavoritesIfEmpty !== 'boolean') {
        return {
          ok: false,
          tool: name,
          error: '`useFavoritesIfEmpty` must be a boolean',
        };
      }
      if (rawArgs.lang !== undefined && !isValidLang(rawArgs.lang)) {
        return {
          ok: false,
          tool: name,
          error: '`lang` must be "zh" or "en"',
        };
      }
      const data = planFarming(ctx, {
        itemIds: rawArgs.itemIds,
        goals,
        useFavoritesIfEmpty: rawArgs.useFavoritesIfEmpty,
        lang: rawArgs.lang,
        maxMaterials: typeof rawArgs.maxMaterials === 'number' ? rawArgs.maxMaterials : undefined,
        maxRoutes: typeof rawArgs.maxRoutes === 'number' ? rawArgs.maxRoutes : undefined,
      });
      return { ok: true, tool: name, data };
    }

    case 'get_daily_snapshot': {
      if (rawArgs.lang !== undefined && !isValidLang(rawArgs.lang)) {
        return {
          ok: false,
          tool: name,
          error: '`lang` must be "zh" or "en"',
        };
      }
      if (rawArgs.now !== undefined && (typeof rawArgs.now !== 'number' || !Number.isFinite(rawArgs.now))) {
        return {
          ok: false,
          tool: name,
          error: '`now` must be a finite timestamp in milliseconds',
        };
      }
      const data = getDailySnapshot(ctx, {
        lang: rawArgs.lang,
        now: rawArgs.now,
        maxFissures: typeof rawArgs.maxFissures === 'number' ? rawArgs.maxFissures : undefined,
        maxBounties: typeof rawArgs.maxBounties === 'number' ? rawArgs.maxBounties : undefined,
        maxArbitrations:
          typeof rawArgs.maxArbitrations === 'number' ? rawArgs.maxArbitrations : undefined,
      });
      return { ok: true, tool: name, data };
    }

    case 'resolve_and_open_wiki': {
      if (rawArgs.itemId !== undefined && typeof rawArgs.itemId !== 'string') {
        return {
          ok: false,
          tool: name,
          error: '`itemId` must be a string',
        };
      }
      if (rawArgs.query !== undefined && typeof rawArgs.query !== 'string') {
        return {
          ok: false,
          tool: name,
          error: '`query` must be a string',
        };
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
        return {
          ok: false,
          tool: name,
          error: '`lang` must be "auto", "zh", or "en"',
        };
      }
      if (rawArgs.openBrowser !== undefined && typeof rawArgs.openBrowser !== 'boolean') {
        return {
          ok: false,
          tool: name,
          error: '`openBrowser` must be a boolean',
        };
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
