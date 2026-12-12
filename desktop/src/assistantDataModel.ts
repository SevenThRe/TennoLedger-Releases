import {
  archonOverview,
  shardColors,
  stelaId,
  type ShardSnapshot,
} from './archonModel.ts';
import {
  analyzeInventoryValue,
  analyzeMastery,
  getDailySnapshot,
  inspectItem,
  manageTodos,
  normalizeCatalogCategory,
  planFarming,
  planRelics,
  searchItems,
  type AnalyzeInventoryValueResult,
  type AnalyzeMasteryResult,
  type AssistantCatalogItem,
  type AssistantContext,
  type AssistantInventorySnapshot,
  type DailySnapshotResult,
  type InspectItemResult,
  type ManageTodosResult,
  type PlanFarmingResult,
  type PlanRelicsResult,
} from './assistantModel.ts';
import { itemName } from './itemNames.ts';
import { buildEndoRows } from './endoModel.ts';
import {
  MINING_ALT_SOURCE_LABELS,
  MINING_VENDOR_LABELS,
  MINING_ZONE_LABELS,
  OPEN_WORLD_ZONES,
  type OpenWorldZone,
} from './miningCatalogModel.ts';
import {
  buildMiningPlan,
  type MiningPlannerItem,
  type MiningTargetScope,
} from './miningPlannerModel.ts';
import {
  buildModPlan,
  visiblePlannerMods,
  type ModGoal,
  type ModPlannerSnapshot,
} from './modPlannerModel.ts';
import { modRankOwnership } from './modUpgradePlan.ts';
import { mergeRelicAliases, relicOwned } from './relicAliases.ts';
import { groupRelics, type Inventory as RelicInventory, type Relic } from './relicModel.ts';
import {
  activeResurgence,
  resurgenceOffers,
  rotationCountdown,
} from './resurgenceModel.ts';
import {
  formatAttribute,
  type Riven,
  type RivenCatalog,
} from './rivenModel.ts';
import {
  gradeLabel,
  rivenGrade,
  rivenLetterGrade,
  rivenPerfectness,
  type RivenGrade,
} from './rivenQuality.ts';
import { searchText } from './searchText.ts';
import { formatCraftRemaining, normalizePendingEntries } from './pendingFoundryModel.ts';
import { affordable, currencyIds, steelRotation, steelWeek, vendorExpired } from './vendorModel.ts';
import { vendorGroup, vendorId, type VendorItem } from './vendorCatalogModel.ts';
import type { WikiLanguage } from './wiki.ts';
import { countdown, type VoidTrader } from './worldModel.ts';

function sumUpgradeRankCounts(
  rankMap: Record<string, number> | null | undefined,
): number {
  if (!rankMap || typeof rankMap !== 'object') return 0;
  let total = 0;
  for (const value of Object.values(rankMap)) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      total += value;
    }
  }
  return total;
}

function resolveCatalogOwned(
  item: Pick<AssistantCatalogItem, 'id' | 'category'>,
  inventory: AssistantInventorySnapshot | null | undefined,
  invKnown: boolean,
): number | null {
  if (!invKnown || !inventory) return null;
  const rawCount = inventory.counts?.[item.id];
  const count = typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0 ? rawCount : 0;
  const normalizedCat = normalizeCatalogCategory(item.category);
  const rankMap = inventory.upgradeCountsByRank?.[item.id];
  if (normalizedCat === 'mod' || normalizedCat === 'arcane' || rankMap) {
    const rankTotal = sumUpgradeRankCounts(rankMap);
    return Math.max(rankTotal, count);
  }
  return count;
}

function compareNullableNumber(
  a: number | null | undefined,
  b: number | null | undefined,
  sortDir: 1 | -1,
): number {
  const aValid = typeof a === 'number' && Number.isFinite(a);
  const bValid = typeof b === 'number' && Number.isFinite(b);
  if (!aValid && !bValid) return 0;
  if (!aValid) return 1;
  if (!bValid) return -1;
  return sortDir * (a - b);
}

export const AYA_ITEM_ID = '/Lotus/Types/Items/MiscItems/SchismKey';
export const VOID_TRACES_ITEM_ID = '/Lotus/Types/Items/MiscItems/VoidTearDrop';
export const STELA_ITEM_ID = stelaId;
const FORMA_BLUEPRINT_ID = '/Lotus/Types/Recipes/Components/FormaBlueprint';

export const QUERY_DATA_DATASETS = [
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
] as const;

export type QueryDataDataset = (typeof QUERY_DATA_DATASETS)[number];

export const PLANNER_DOMAINS = [
  'farming',
  'mastery',
  'relics',
  'aya_exchange',
  'baro_value',
  'inventory_value',
  'mining',
  'mods_endo',
] as const;

export type PlannerDomain = (typeof PLANNER_DOMAINS)[number];

export type QueryDataWhere = {
  category?: string;
  ownedOnly?: boolean;
  favoriteOnly?: boolean;
  unmasteredOnly?: boolean;
  vaulted?: 'all' | 'yes' | 'no';
  era?: string;
  veiled?: boolean;
  tradeableOnly?: boolean;
  summaryOnly?: boolean;
  minPrice?: number;
  maxPrice?: number;
  status?: string;
  days?: number;
  since?: string;
  until?: string;
};

export type QueryDataInput = {
  dataset: QueryDataDataset;
  itemId?: string;
  queries?: readonly string[];
  where?: QueryDataWhere;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  limit?: number;
  detail?: boolean;
  lang?: 'auto' | WikiLanguage;
  now?: number;
};

export type RunPlannerGoalInput = {
  itemId: string;
  quantity?: number;
  targetRank?: number;
};

export type RunPlannerInput = {
  domain: PlannerDomain;
  itemIds?: readonly string[];
  goals?: readonly RunPlannerGoalInput[];
  useFavoritesIfEmpty?: boolean;
  mode?: string;
  era?: 'Lith' | 'Meso' | 'Neo' | 'Axi' | 'Requiem';
  vaulted?: 'all' | 'yes' | 'no';
  ownedOnly?: boolean;
  targetItemId?: string;
  targetQuery?: string;
  sortBy?: string;
  keepDuplicates?: number;
  protectFavorites?: boolean;
  includeForma?: boolean;
  category?: string;
  minPrice?: number;
  limit?: number;
  lang?: WikiLanguage;
  now?: number;
};

export type AyaExchangeRelicStrategy =
  | 'radshare'
  | 'direct_sell'
  | 'intact_share'
  | 'hold_for_next_rotation';

export type AyaExchangeRewardEntry = {
  itemId: string;
  name: string;
  zh?: string;
  rarityTier: 'common' | 'uncommon' | 'rare';
  intactChance: number;
  radiantChance: number;
  price: number | null;
  ducats: number | null;
  missingFavorite: boolean;
  unmasteredPrime: boolean;
};

export type AyaExchangeRelicOption = {
  offerId: string;
  relicBase: string;
  era: string;
  section: 'Manifest' | 'EvergreenManifest' | 'PrimeLegendsManifest';
  ayaCost: number;
  relicSlug: string | null;
  ownedIntact: number | null;
  ownedRadiant: number | null;
  intactSoloPlatPerAya: number;
  radiantSoloPlatPerAya: number;
  intact4ManPlatPerAya: number;
  radiantRadsharePlatPerAya: number;
  directRelicSellPlatPerAya: number | null;
  intactDucatsPerAya: number;
  radiantRadshareDucatsPerAya: number;
  bestPlatPerAya: number;
  bestStrategy: AyaExchangeRelicStrategy;
  strategyReason: string;
  missingFavoriteParts: string[];
  unmasteredPrimeParts: string[];
  pricedRewardCoverage: number;
  rewards: AyaExchangeRewardEntry[];
};

export type AyaExchangePlanResult = {
  active: boolean;
  inventoryKnown: boolean;
  node: string | null;
  activation: string | null;
  expiry: string | null;
  rotationCountdown: string;
  totalAya: number | null;
  voidTraces: number | null;
  maxRefinableRadiants: number | null;
  maxRelicsAffordable: number | null;
  bestTotalEstimatedPlatinum: number | null;
  refinableNowEstimatedPlatinum: number | null;
  totalRelicOffers: number;
  recommendedRelics: AyaExchangeRelicOption[];
  summaryNote: string;
};

export type BaroValueOfferEntry = {
  itemId: string;
  name: string;
  zh?: string;
  group: 'mods' | 'weapons' | 'cosmetics' | 'other';
  ducats: number;
  credits: number;
  owned: number | null;
  mastered: boolean | null;
  marketPrice: number | null;
  marketSlug: string | null;
  platPer100Ducats: number | null;
  affordable: boolean | null;
};

export type BaroValuePlanResult = {
  available: boolean;
  present: boolean;
  inventoryKnown: boolean;
  node: string | null;
  activation: string | null;
  expiry: string | null;
  countdown: string;
  ducatsBalance: number | null;
  creditsBalance: number | null;
  totalOffers: number;
  unownedCount: number;
  unmasteredCount: number;
  bestValueItems: BaroValueOfferEntry[];
};

export type MiningPlanSummaryResult = {
  available: boolean;
  inventoryKnown: boolean;
  scope: MiningTargetScope;
  totalGoals: number;
  goalsUsingMining: number;
  miningOnlyGoalsCount: number;
  totalPotentialXp: number;
  zones: {
    zone: OpenWorldZone;
    zoneName: string;
    oreColor: 'red' | 'yellow';
    vendorName: string;
    missingCount: number;
    totalMissingUnits: number;
    needsSunpointDrill: boolean;
    miningOnlyGoalsCount: number;
    potentialXp: number;
    missingBlueprintsCount: number;
  }[];
  topMissingMinerals: {
    itemId: string;
    name: string;
    zh?: string;
    zone: OpenWorldZone;
    zoneName: string;
    vein: 'ore' | 'gem';
    veinColor: 'red' | 'yellow' | 'blue';
    rarity: string;
    drillTier: 'any' | 'sunpoint';
    altSources: string[];
    needed: number;
    owned: number;
    missing: number;
    usedByGoals: string[];
    readyAfterMiningCount: number;
  }[];
  missingBlueprints: {
    blueprintId: string;
    blueprintName: string;
    refinedId: string;
    refinedName: string;
    zone: OpenWorldZone;
    zoneName: string;
    vendorName: string;
    craftsNeeded: number;
    neededUnits: number;
  }[];
};

export type ModsEndoPlanResult = {
  available: boolean;
  mode: 'both' | 'upgrade' | 'dissolve';
  balances: {
    endo: number | null;
    credits: number | null;
  };
  upgradePlan: {
    inventoryKnown: boolean;
    totalGoals: number;
    readyCount: number;
    completedCount: number;
    notOwnedCount: number;
    totalEndoNeeded: number;
    totalCreditsNeeded: number;
    missingEndo: number | null;
    missingCredits: number | null;
    goals: {
      itemId: string;
      name: string;
      zh?: string;
      rarity?: string;
      currentRank: number;
      targetRank: number;
      maximumRank: number;
      status: string;
      endo: number | null;
      credits: number | null;
      missingEndo: number | null;
      missingCredits: number | null;
    }[];
  } | null;
  dissolvePlan: {
    inventoryAvailable: boolean;
    unknownCount: number;
    keepDuplicates: number;
    protectFavorites: boolean;
    totalRecoverableEndo: number;
    totalDissolvableDuplicates: number;
    topCandidates: {
      itemId: string;
      name: string;
      zh?: string;
      rarity: string;
      owned: number;
      kept: number;
      duplicates: number;
      endoEach: number;
      endo: number;
      marketPrice: number | null;
      favorite: boolean;
    }[];
  } | null;
};

export type QueryDataResult =
  | {
      dataset: 'schema';
      datasets: {
        name: QueryDataDataset;
        available: boolean;
        count: number | null;
        summary: string;
        filters: string[];
      }[];
      planners: {
        domain: PlannerDomain;
        available: boolean;
        summary: string;
      }[];
    }
  | {
      dataset: 'catalog';
      mode: 'detail';
      detail: InspectItemResult;
    }
  | {
      dataset: 'catalog';
      mode: 'list';
      totalMatched: number;
      items: {
        id: string;
        name: string;
        zh?: string;
        category?: string;
        prime?: boolean;
        vaulted?: boolean | null;
        owned: number | null;
        mastered: boolean | null;
        favorite: boolean;
        price: number | null;
        slug: string | null;
      }[];
    }
  | {
      dataset: 'inventory';
      inventoryKnown: boolean;
      masteryRank: number | null;
      balances: {
        platinum: number | null;
        credits: number | null;
        endo: number | null;
        ducats: number | null;
        aya: number | null;
        voidTraces: number | null;
        stela: number | null;
      };
      favoritesCount: number;
      pendingCraftCounts?: {
        total: number;
        claimable: number;
        crafting: number;
      };
      pendingCrafts: {
        itemId: string;
        outputItemId?: string;
        name: string;
        zh?: string;
        quantity: number;
        phase?: 'claimable' | 'crafting' | 'unknown';
        completionAt?: string | null;
        remainingMs?: number | null;
        remainingText?: string | null;
      }[];
      totalMatched: number;
      items: {
        id: string;
        name: string;
        zh?: string;
        category?: string;
        owned: number;
        favorite: boolean;
        price: number | null;
      }[];
    }
  | {
      dataset: 'foundry';
      inventoryKnown: boolean;
      hasTimestamps: boolean;
      totalJobs: number;
      claimableCount: number;
      craftingCount: number;
      unknownCount: number;
      nextCompletionAt: string | null;
      nextRemainingText: string | null;
      jobs: {
        itemId: string;
        outputItemId?: string;
        name: string;
        zh?: string;
        quantity: number;
        phase: 'claimable' | 'crafting' | 'unknown';
        completionAt: string | null;
        remainingMs: number | null;
        remainingText: string | null;
      }[];
    }
  | {
      dataset: 'vendors';
      inventoryKnown: boolean;
      steelPathWeekly: {
        weekIndex: number;
        currentName: string;
        currentZh: string;
        cost: number;
        nextName: string;
        nextZh: string;
        expiry: string;
        remaining: string;
        steelEssenceOwned: number | null;
        affordable: boolean | null;
      };
      vendors: {
        id: string;
        label: string;
        capturedAt: string;
        expiry: string | null;
        expired: boolean;
        remaining: string;
        error: string | null;
        totalOffers: number;
        offers: {
          itemId: string;
          name: string;
          zh?: string;
          quantity: number;
          expiry: string;
          expired: boolean;
          owned: number | null;
          affordable: boolean | null;
          element: string | null;
          bonusPercent: number | null;
          prices: { itemId: string; currency: string; quantity: number }[];
        }[];
      }[];
      weeklyChecklist: {
        id: string;
        label: string;
        status: string;
      }[];
    }
  | {
      dataset: 'world';
      snapshot: DailySnapshotResult;
      resurgenceSummary: {
        active: boolean;
        countdown: string;
        totalOffers: number;
        ayaRelicCount: number;
      };
    }
  | {
      dataset: 'resurgence';
      active: boolean;
      node: string | null;
      activation: string | null;
      expiry: string | null;
      countdown: string;
      playerBudget: {
        aya: number | null;
        voidTraces: number | null;
        maxRefinableRadiants: number | null;
      };
      totalOffers: number;
      relicOffersCount: number;
      offers: {
        id: string;
        name: string;
        zh?: string;
        section: 'Manifest' | 'EvergreenManifest' | 'PrimeLegendsManifest';
        ayaCost: number | null;
        regalAyaCost: number | null;
        owned: number | null;
        mastered: boolean | null;
        isRelic: boolean;
        relicBase: string | null;
        relicEra: string | null;
        relicSlug: string | null;
      }[];
    }
  | {
      dataset: 'baro';
      available: boolean;
      present: boolean;
      node: string | null;
      activation: string | null;
      expiry: string | null;
      countdown: string;
      playerBudget: {
        ducats: number | null;
        credits: number | null;
      };
      totalOffers: number;
      items: BaroValueOfferEntry[];
    }
  | {
      dataset: 'relics';
      mode: 'target_lookup';
      plan: PlanRelicsResult;
    }
  | {
      dataset: 'relics';
      mode: 'list';
      inventoryKnown: boolean;
      totalMatched: number;
      relics: {
        base: string;
        era: string;
        vaulted: boolean | null;
        marketSlug: string | null;
        directPrice: number | null;
        ownedTotal: number | null;
        ownedByRefinement: Record<string, number>;
        radsharePlat: number | null;
        intactSoloPlat: number | null;
        rewards: {
          itemId: string;
          name: string;
          zh?: string;
          intactChance: number;
          radiantChance: number;
          ducats: number | null;
          price: number | null;
        }[];
      }[];
    }
  | {
      dataset: 'prices';
      totalMatched: number;
      items: {
        id: string;
        name: string;
        zh?: string;
        category?: string;
        slug: string | null;
        price: number;
        owned: number | null;
      }[];
    }
  | {
      dataset: 'rivens';
      available: boolean;
      totalCount: number;
      veiledCount: number;
      unveiledCount: number;
      totalMatched: number;
      rivens: {
        id: string;
        name: string;
        weaponName: string | null;
        weaponZh?: string;
        weaponSlug: string | null;
        category: string | null;
        veiled: boolean;
        rank: number;
        maxRank: number;
        masteryLevel: number;
        rerolls: number;
        polarity: string;
        tradeable: boolean;
        blockedReason: string | null;
        disposition: number | null;
        grade: RivenGrade;
        gradeZh: string;
        perfectness: number | null;
        letterGrade: string;
        attributes: {
          slug: string;
          name: string;
          formatted: string;
          positive: boolean;
          rollQuality: number | null;
        }[];
        goodRollsHint: {
          mandatorySets: string[][];
          acceptedBadAttrs: string[];
        } | null;
        challenge: {
          description: string;
          progress: number | null;
          required: number | null;
        } | null;
      }[];
    }
  | {
      dataset: 'shards';
      inventoryKnown: boolean;
      rosterKnown: boolean;
      stela: number | null;
      colors: {
        key: string;
        name: string;
        zh: string;
        available: number | null;
        availableTau: number | null;
        equipped: number | null;
        equippedTau: number | null;
      }[];
      fusionCapacities: {
        id: string;
        kind: 'ascent' | 'coalescent';
        color: string;
        tau: boolean;
        stelaCost: number;
        capacity: number | null;
      }[];
      totalFrames: number;
      frames: {
        itemId: string;
        name: string;
        zh?: string;
        instanceId: string;
        favorite: boolean;
        equipped: number | null;
        tauforged: number | null;
        shards: {
          color: string | null;
          tau: boolean;
          effectId: string;
        }[];
      }[];
    }
  | {
      dataset: 'mods';
      available: boolean;
      inventoryKnown: boolean;
      endoBalance: number | null;
      totalCatalogMods: number;
      ownedTypes: number | null;
      maxedTypes: number | null;
      totalMatched: number;
      mods: {
        id: string;
        name: string;
        zh?: string;
        category: string;
        rarity: string;
        maximumRank: number;
        owned: number | null;
        highestRank: number | null;
        maxed: number | null;
        looseUnranked: number | null;
        favorite: boolean;
        topSources: string[];
      }[];
    }
  | {
      dataset: 'ledger';
      available: boolean;
      summary: {
        revenue: number;
        expenses: number;
        netFlow: number;
        tradeCount: number;
      };
      filteredSummary: {
        revenue: number;
        expenses: number;
        netFlow: number;
        tradeCount: number;
        purchaseCount: number;
        saleCount: number;
        days?: number;
        since?: string;
        until?: string;
      };
      topProfitableItems: {
        itemId: string;
        name: string;
        zh?: string;
        bought: number;
        sold: number;
        spent: number;
        received: number;
        netProfit: number;
      }[];
      totalMatchedTrades: number;
      recentTrades: {
        id: string;
        ts: string;
        itemId: string;
        name: string;
        zh?: string;
        side: 'purchase' | 'sale';
        quantity: number;
        platinum: number;
        partner: string;
        category: string;
      }[];
    }
  | {
      dataset: 'todos';
      result: ManageTodosResult;
    };

export type RunPlannerResult =
  | { domain: 'farming'; result: PlanFarmingResult }
  | { domain: 'mastery'; result: AnalyzeMasteryResult }
  | { domain: 'relics'; result: PlanRelicsResult }
  | { domain: 'aya_exchange'; result: AyaExchangePlanResult }
  | { domain: 'baro_value'; result: BaroValuePlanResult }
  | { domain: 'inventory_value'; result: AnalyzeInventoryValueResult }
  | { domain: 'mining'; result: MiningPlanSummaryResult }
  | { domain: 'mods_endo'; result: ModsEndoPlanResult };

function cleanZh(zh?: string | null): string | undefined {
  const value = (zh ?? '').trim();
  if (!value || value.includes('\uFFFD')) return undefined;
  return value;
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const DAY_MS = 86_400_000;

function parseLedgerDateBound(raw: string | undefined, isEnd: boolean): number | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const ms = Date.parse(`${trimmed}${isEnd ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`);
    return Number.isFinite(ms) ? ms : null;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : null;
}

type PendingFoundryJobRow = {
  itemId: string;
  outputItemId?: string;
  name: string;
  zh?: string;
  quantity: number;
  phase: 'claimable' | 'crafting' | 'unknown';
  completionAt: string | null;
  remainingMs: number | null;
  remainingText: string | null;
};

function buildPendingFoundrySummary(
  ctx: AssistantContext,
  catalogById: ReadonlyMap<string, AssistantCatalogItem>,
  now: number,
  en: boolean,
): {
  hasTimestamps: boolean;
  totalJobs: number;
  claimableCount: number;
  craftingCount: number;
  unknownCount: number;
  nextCompletionAt: string | null;
  nextRemainingText: string | null;
  jobs: PendingFoundryJobRow[];
} {
  const pendingMap = sanitizeCountMap(ctx.inventory?.pending);
  const rawEntries = ctx.inventory?.pendingEntries;
  const useEntries =
    Array.isArray(rawEntries) && (rawEntries.length > 0 || Object.keys(pendingMap).length === 0);
  const normalized = normalizePendingEntries({
    pendingRecipes: Object.keys(pendingMap).length > 0 ? pendingMap : null,
    ...(useEntries ? { pendingRecipeEntries: [...rawEntries] } : {}),
  });

  if (!normalized) {
    return {
      hasTimestamps: false,
      totalJobs: 0,
      claimableCount: 0,
      craftingCount: 0,
      unknownCount: 0,
      nextCompletionAt: null,
      nextRemainingText: null,
      jobs: [],
    };
  }

  const pendingOutputs = ctx.demandCatalog?.pendingRecipeOutputs;
  const grouped = new Map<string, PendingFoundryJobRow>();
  let claimableCount = 0;
  let craftingCount = 0;
  let unknownCount = 0;
  let soonestMs: number | null = null;

  for (const entry of normalized.entries) {
    if (!entry || typeof entry.itemType !== 'string' || !entry.itemType) continue;
    const itemType = entry.itemType;
    const completionAt =
      typeof entry.completionAt === 'string' && entry.completionAt.trim()
        ? entry.completionAt.trim()
        : null;
    const parsedMs = completionAt ? Date.parse(completionAt) : Number.NaN;
    const completionMs = Number.isFinite(parsedMs) ? parsedMs : null;
    const phase: 'claimable' | 'crafting' | 'unknown' =
      completionMs === null ? 'unknown' : completionMs <= now ? 'claimable' : 'crafting';

    if (phase === 'claimable') claimableCount += 1;
    else if (phase === 'crafting') {
      craftingCount += 1;
      if (completionMs !== null && (soonestMs === null || completionMs < soonestMs)) {
        soonestMs = completionMs;
      }
    } else {
      unknownCount += 1;
    }

    const remainingMs =
      phase === 'crafting' && completionMs !== null
        ? Math.max(0, completionMs - now)
        : phase === 'claimable'
          ? 0
          : null;
    const remainingText =
      phase === 'crafting' && completionMs !== null
        ? formatCraftRemaining(completionMs, now, en)
        : phase === 'claimable'
          ? en
            ? 'Ready to claim'
            : '可领取'
          : null;

    const key = `${itemType}|${phase}|${completionAt ?? ''}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.quantity += 1;
      continue;
    }

    const outputId = pendingOutputs?.[itemType]?.itemId;
    const cat =
      catalogById.get(itemType) ?? (outputId ? catalogById.get(outputId) : undefined);
    const zh = cleanZh(cat?.zh);
    grouped.set(key, {
      itemId: itemType,
      ...(outputId && outputId !== itemType ? { outputItemId: outputId } : {}),
      name: cat?.name ?? itemType.split('/').at(-1) ?? itemType,
      ...(zh ? { zh } : {}),
      quantity: 1,
      phase,
      completionAt,
      remainingMs,
      remainingText,
    });
  }

  const phaseOrder: Record<'claimable' | 'crafting' | 'unknown', number> = {
    claimable: 0,
    crafting: 1,
    unknown: 2,
  };
  const jobs = [...grouped.values()].sort((a, b) => {
    const pDiff = phaseOrder[a.phase] - phaseOrder[b.phase];
    if (pDiff !== 0) return pDiff;
    if (a.remainingMs !== null && b.remainingMs !== null && a.remainingMs !== b.remainingMs) {
      return a.remainingMs - b.remainingMs;
    }
    return a.name.localeCompare(b.name);
  });

  return {
    hasTimestamps: normalized.hasTimestamps,
    totalJobs: claimableCount + craftingCount + unknownCount,
    claimableCount,
    craftingCount,
    unknownCount,
    nextCompletionAt: soonestMs !== null ? new Date(soonestMs).toISOString() : null,
    nextRemainingText:
      soonestMs !== null ? formatCraftRemaining(soonestMs, now, en) : null,
    jobs,
  };
}

const VENDOR_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  teshin: { zh: 'Teshin · 钢铁之路', en: 'Teshin · Steel Path' },
  tenet: { zh: 'Ergo Glast · 信条武器', en: 'Ergo Glast · Tenet Weapons' },
  coda: { zh: 'Eleanor · 终幕武器', en: 'Eleanor · Coda Weapons' },
  acrithis: { zh: 'Acrithis · 双衍王境', en: 'Acrithis · Duviri' },
  bird3: { zh: '鸟三 · 圣所', en: 'Bird 3 · Sanctum' },
  palladino: { zh: 'Palladino · 钢铁守望', en: 'Palladino · Iron Wake' },
};

const WEEKLY_VENDOR_NAMES: Readonly<Record<string, [string, string]>> = {
  EvergreenLoginRewardFusionBundle: ['30,000 Endo', '30,000 内融核心'],
  RawModularPistolRandomMod: ['Kitgun Riven Mod', '组合枪紫卡'],
  RawModularMeleeRandomMod: ['Zaw Riven Mod', 'Zaw 紫卡'],
  RawRifleRandomMod: ['Rifle Riven Mod', '步枪紫卡'],
  RawShotgunRandomMod: ['Shotgun Riven Mod', '霰弹枪紫卡'],
};

function isInventoryKnown(inv?: AssistantInventorySnapshot | null): boolean {
  if (!inv) return false;
  if (inv.complete) return true;
  if (inv.counts && Object.keys(inv.counts).length > 0) return true;
  return false;
}

function sanitizeCountMap(
  raw?: Readonly<Record<string, number>> | null,
): Record<string, number> {
  if (!raw) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      out[k] = Math.floor(v);
    }
  }
  return out;
}

function readBalanceCount(
  inv: AssistantInventorySnapshot | null | undefined,
  itemId: string,
): number | null {
  if (!inv) return null;
  const raw = inv.counts?.[itemId];
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.floor(raw);
  }
  return inv.complete ? 0 : null;
}

function lookupPrice(
  ctx: AssistantContext,
  itemId: string,
  slug?: string | null,
): number | null {
  const prices = ctx.marketPrices;
  if (!prices) return null;
  const direct = prices[itemId];
  if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) {
    return direct;
  }
  const resolvedSlug = (slug ?? ctx.tradableSlugs?.[itemId] ?? '').trim().toLowerCase();
  if (resolvedSlug) {
    const bySlug = prices[resolvedSlug];
    if (typeof bySlug === 'number' && Number.isFinite(bySlug) && bySlug > 0) {
      return bySlug;
    }
  }
  return null;
}

function isMastered(
  item: AssistantCatalogItem | undefined,
  inv: AssistantInventorySnapshot | null | undefined,
): boolean | null {
  if (!item || !item.maxRank || item.maxRank <= 0) return null;
  if (!inv) return null;
  const rank = inv.ranks?.[item.id];
  if (typeof rank === 'number' && Number.isFinite(rank)) {
    return rank >= item.maxRank;
  }
  return inv.masteryAccount?.ranksComplete === true ? false : null;
}

function toRelicInv(inv?: AssistantInventorySnapshot | null): RelicInventory | null {
  if (!inv) return null;
  return {
    complete: Boolean(inv.complete),
    counts: sanitizeCountMap(inv.counts),
    favorites: inv.favorites ? [...inv.favorites] : undefined,
    ranks: inv.ranks ? sanitizeCountMap(inv.ranks) : undefined,
    masteryAccount: inv.masteryAccount ?? null,
  };
}

function matchesAnyQuery(
  queries: readonly string[] | undefined,
  ...haystackParts: (string | undefined | null)[]
): boolean {
  if (!queries || queries.length === 0) return true;
  const cleanQueries = queries.map(q => q.trim()).filter(Boolean);
  if (cleanQueries.length === 0) return true;
  const cleanHay = haystackParts.filter((s): s is string => typeof s === 'string' && s.length > 0);
  return cleanQueries.some(q => searchText(q, ...cleanHay));
}

function normalizeRelicProjectionKey(id: string): string {
  return vendorId(id)
    .trim()
    .replace(/(?:Bronze|Silver|Gold|Platinum|Intact|Exceptional|Flawless|Radiant)$/i, '')
    .toLowerCase();
}

/**
 * Exact expected maximum of `players` independent draws from a discrete reward table:
 *   E[max(X_1, ..., X_k)] = sum_i v_(i) * (F(i)^k - F(i-1)^k)
 * where rewards are sorted by value ascending and F(i) is the normalized CDF.
 */
export function computeExpectedMaxRewardValue(
  rewards: readonly { chance: number; value: number }[],
  players: number,
): number {
  const valid = rewards
    .filter(r => Number.isFinite(r.chance) && r.chance > 0 && Number.isFinite(r.value) && r.value >= 0)
    .map(r => ({ p: r.chance, v: r.value }));
  const totalWeight = valid.reduce((sum, r) => sum + r.p, 0);
  if (totalWeight <= 0) return 0;

  const normalized = valid
    .map(r => ({ p: r.p / totalWeight, v: r.v }))
    .sort((a, b) => a.v - b.v);

  let cumulative = 0;
  let expected = 0;
  for (let i = 0; i < normalized.length; i++) {
    const before = cumulative;
    cumulative = i === normalized.length - 1 ? 1 : Math.min(1, cumulative + normalized[i].p);
    expected += normalized[i].v * (cumulative ** players - before ** players);
  }
  return expected;
}

function buildRelicGroupLookup(relics: readonly Relic[] | undefined) {
  const merged = mergeRelicAliases(relics ?? []);
  const grouped = groupRelics(merged);
  const byExactId = new Map<string, { base: string; variants: Relic[] }>();
  const byProjectionKey = new Map<string, { base: string; variants: Relic[] }>();
  const byBaseLower = new Map<string, { base: string; variants: Relic[] }>();

  for (const group of grouped) {
    byBaseLower.set(group.base.toLowerCase(), group);
    for (const v of group.variants) {
      byExactId.set(v.id, group);
      byProjectionKey.set(normalizeRelicProjectionKey(v.id), group);
      for (const alias of v.aliases ?? []) {
        byExactId.set(alias, group);
        byProjectionKey.set(normalizeRelicProjectionKey(alias), group);
      }
    }
  }

  const resolve = (rawId: string): { base: string; variants: Relic[] } | undefined => {
    const clean = vendorId(rawId).trim();
    return (
      byExactId.get(clean) ??
      byExactId.get(`${clean}Bronze`) ??
      byProjectionKey.get(normalizeRelicProjectionKey(clean))
    );
  };

  return { merged, grouped, resolve, byBaseLower };
}

function buildParentMapForRewards(ctx: AssistantContext): Map<string, AssistantCatalogItem[]> {
  const parentsByReward = new Map<string, AssistantCatalogItem[]>();
  for (const item of ctx.catalog) {
    if (!item.maxRank || item.maxRank <= 0) continue;
    const partIds = new Set<string>([
      item.id,
      ...(ctx.masterySources?.items?.[item.id]?.parts ?? []).flatMap(p =>
        [p.itemId, p.ownedItemId].filter((x): x is string => Boolean(x)),
      ),
      ...(item.recipe?.parts ?? []).map(p => p.itemId),
      ...(item.displayParts ?? []).map(p => p.itemId),
    ]);
    for (const pid of partIds) {
      const list = parentsByReward.get(pid) ?? [];
      list.push(item);
      parentsByReward.set(pid, list);
    }
  }
  return parentsByReward;
}

function resolveActiveBaro(traders: readonly VoidTrader[] | undefined, now: number) {
  const list = Array.isArray(traders) ? traders : [];
  const timeOf = (v?: { $date?: { $numberLong?: string } }) => Number(v?.$date?.$numberLong);
  const candidate = list
    .filter(t => Number.isFinite(timeOf(t.Expiry)) && timeOf(t.Expiry) > now)
    .sort((a, b) => timeOf(a.Activation) - timeOf(b.Activation))[0];
  if (!candidate) {
    return { trader: null, present: false, activationMs: NaN, expiryMs: NaN };
  }
  const activationMs = timeOf(candidate.Activation);
  const expiryMs = timeOf(candidate.Expiry);
  const present = Number.isFinite(activationMs) && activationMs <= now && expiryMs > now;
  return { trader: candidate, present, activationMs, expiryMs };
}

function buildBaroOffers(
  ctx: AssistantContext,
  trader: VoidTrader | null,
  present: boolean,
  ducatsBalance: number | null,
  creditsBalance: number | null,
): BaroValueOfferEntry[] {
  if (!trader || !present) return [];
  const vendorById = new Map<string, VendorItem>((ctx.vendorCatalog ?? []).map(v => [v.id, v]));
  const catalogById = new Map(ctx.catalog.map(c => [c.id, c]));
  const invKnown = isInventoryKnown(ctx.inventory);

  return (trader.Manifest ?? []).map(row => {
    const id = vendorId(row.ItemType);
    const vItem = vendorById.get(id);
    const cItem = catalogById.get(id);
    const name = cItem?.name ?? vItem?.name ?? id.split('/').at(-1) ?? id;
    const zh = cleanZh(cItem?.zh) ?? cleanZh(vItem?.zh);
    const group = vendorGroup(vItem, id) as BaroValueOfferEntry['group'];
    const ducats = typeof row.PrimePrice === 'number' && Number.isFinite(row.PrimePrice) ? row.PrimePrice : 0;
    const credits = typeof row.RegularPrice === 'number' && Number.isFinite(row.RegularPrice) ? row.RegularPrice : 0;
    const owned = resolveCatalogOwned(
      { id, category: cItem?.category ?? group },
      ctx.inventory,
      invKnown,
    );
    const mastered = isMastered(cItem, ctx.inventory);
    const slug = ctx.tradableSlugs?.[id] ?? null;
    const marketPrice = lookupPrice(ctx, id, slug);
    const platPer100Ducats =
      ducats > 0 && marketPrice !== null ? round2((marketPrice / ducats) * 100) : null;
    const affordable =
      ducatsBalance !== null && creditsBalance !== null
        ? ducatsBalance >= ducats && creditsBalance >= credits
        : null;

    return {
      itemId: id,
      name,
      ...(zh ? { zh } : {}),
      group,
      ducats,
      credits,
      owned,
      mastered,
      marketPrice,
      marketSlug: slug,
      platPer100Ducats,
      affordable,
    };
  });
}

// ---------------------------------------------------------------------------
// Planner Domain: Aya -> Prime Resurgence Relic Optimizer
// ---------------------------------------------------------------------------

export function planAyaExchange(
  ctx: AssistantContext,
  options: {
    era?: string;
    sortBy?: string;
    limit?: number;
    lang?: WikiLanguage;
    now?: number;
  } = {},
): AyaExchangePlanResult {
  const now = options.now ?? Date.now();
  const lang = options.lang ?? ctx.defaultLang ?? 'zh';
  const en = lang === 'en';
  const limit = clampInt(options.limit, 12, 1, 30);
  const invKnown = isInventoryKnown(ctx.inventory);

  const totalAya = readBalanceCount(ctx.inventory, AYA_ITEM_ID);
  const voidTraces = readBalanceCount(ctx.inventory, VOID_TRACES_ITEM_ID);
  const maxRefinableRadiants = voidTraces !== null ? Math.floor(voidTraces / 100) : null;

  const trader = activeResurgence([...(ctx.world?.primeVaultTraders ?? [])], now);
  if (!trader) {
    return {
      active: false,
      inventoryKnown: invKnown,
      node: null,
      activation: null,
      expiry: null,
      rotationCountdown: '—',
      totalAya,
      voidTraces,
      maxRefinableRadiants,
      maxRelicsAffordable: null,
      bestTotalEstimatedPlatinum: null,
      refinableNowEstimatedPlatinum: null,
      totalRelicOffers: 0,
      recommendedRelics: [],
      summaryNote: en
        ? 'No active Prime Resurgence rotation found in current world state.'
        : '当前世界状态中暂无生效中的 Prime 重生轮换数据。',
    };
  }

  const activationMs = Number(trader.Activation?.$date?.$numberLong);
  const expiryMs = Number(trader.Expiry?.$date?.$numberLong);
  const activation = Number.isFinite(activationMs) ? new Date(activationMs).toISOString() : null;
  const expiry = Number.isFinite(expiryMs) ? new Date(expiryMs).toISOString() : null;
  const rotCountdown = rotationCountdown(expiryMs, now, en);

  const offers = resurgenceOffers(trader);
  const relicLookup = buildRelicGroupLookup(ctx.relics);
  const relicInv = toRelicInv(ctx.inventory);
  const catalogById = new Map(ctx.catalog.map(c => [c.id, c]));
  const favoriteSet = new Set(ctx.inventory?.favorites ?? []);
  const parentsByReward = buildParentMapForRewards(ctx);

  const eraFilter = (options.era ?? '').trim().toLowerCase();
  const seenBase = new Set<string>();
  const evaluated: AyaExchangeRelicOption[] = [];

  for (const offer of offers) {
    const ayaCost =
      typeof offer.RegularPrice === 'number' && Number.isFinite(offer.RegularPrice) && offer.RegularPrice > 0
        ? offer.RegularPrice
        : 0;
    if (ayaCost <= 0) continue;

    const group = relicLookup.resolve(offer.ItemType);
    if (!group) continue;
    if (seenBase.has(group.base)) continue;
    seenBase.add(group.base);

    const intact = group.variants.find(v => v.refinement === 'Intact') ?? group.variants[0];
    const radiant = group.variants.find(v => v.refinement === 'Radiant') ?? intact;
    if (!intact) continue;

    if (eraFilter && intact.era.toLowerCase() !== eraFilter) continue;

    const intactRewardById = new Map(intact.rewards.map(r => [r.id, r]));
    const radiantRewardById = new Map(radiant.rewards.map(r => [r.id, r]));
    const allRewardIds = [...new Set([...intact.rewards.map(r => r.id), ...radiant.rewards.map(r => r.id)])];

    const missingFavoriteParts: string[] = [];
    const unmasteredPrimeParts: string[] = [];
    let pricedWeight = 0;
    let totalWeight = 0;

    const intactPlatDist: { chance: number; value: number }[] = [];
    const radiantPlatDist: { chance: number; value: number }[] = [];
    const intactDucatDist: { chance: number; value: number }[] = [];
    const radiantDucatDist: { chance: number; value: number }[] = [];
    const rewards: AyaExchangeRewardEntry[] = [];

    for (const rid of allRewardIds) {
      const ir = intactRewardById.get(rid);
      const rr = radiantRewardById.get(rid);
      const anyR = ir ?? rr!;
      const cat = catalogById.get(rid);
      const zh = cleanZh(cat?.zh);
      const displayName = itemName({ name: cat?.name ?? anyR.name, zh: cat?.zh }, en);

      const intactChance = ir?.chance ?? 0;
      const radiantChance = rr?.chance ?? intactChance;
      const rarityTier: 'common' | 'uncommon' | 'rare' =
        intactChance >= 20 ? 'common' : intactChance >= 10 ? 'uncommon' : 'rare';

      const isForma = rid === FORMA_BLUEPRINT_ID;
      const price = isForma ? 0 : lookupPrice(ctx, rid, anyR.marketSlug);
      const effectivePlat = price ?? 0;
      const ducats = isForma ? 0 : (anyR.ducats ?? 0);

      if (radiantChance > 0) {
        totalWeight += radiantChance;
        if (isForma || price !== null) {
          pricedWeight += radiantChance;
        }
      }

      if (intactChance > 0) {
        intactPlatDist.push({ chance: intactChance, value: effectivePlat });
        intactDucatDist.push({ chance: intactChance, value: ducats });
      }
      if (radiantChance > 0) {
        radiantPlatDist.push({ chance: radiantChance, value: effectivePlat });
        radiantDucatDist.push({ chance: radiantChance, value: ducats });
      }

      const parents = parentsByReward.get(rid) ?? [];
      const partOwned = invKnown ? (ctx.inventory?.counts?.[rid] ?? 0) : 0;
      const anyParentOwnedOrMastered =
        invKnown &&
        parents.some(p => (ctx.inventory?.counts?.[p.id] ?? 0) > 0 || isMastered(p, ctx.inventory) === true);

      const missingFavorite =
        !isForma &&
        (favoriteSet.has(rid) || parents.some(p => favoriteSet.has(p.id))) &&
        (!invKnown || (partOwned <= 0 && !anyParentOwnedOrMastered));

      const unmasteredPrime =
        !isForma &&
        parents.some(p => p.prime && isMastered(p, ctx.inventory) === false && (ctx.inventory?.counts?.[p.id] ?? 0) <= 0);

      if (missingFavorite) missingFavoriteParts.push(displayName);
      if (unmasteredPrime) unmasteredPrimeParts.push(displayName);

      rewards.push({
        itemId: rid,
        name: cat?.name ?? anyR.name,
        ...(zh ? { zh } : {}),
        rarityTier,
        intactChance,
        radiantChance,
        price: isForma ? 0 : price,
        ducats: isForma ? 0 : (anyR.ducats ?? null),
        missingFavorite,
        unmasteredPrime,
      });
    }

    rewards.sort((a, b) => (b.price ?? -1) - (a.price ?? -1) || a.intactChance - b.intactChance);

    const intactSoloPlatPerAya = round2(computeExpectedMaxRewardValue(intactPlatDist, 1) / ayaCost);
    const radiantSoloPlatPerAya = round2(computeExpectedMaxRewardValue(radiantPlatDist, 1) / ayaCost);
    const intact4ManPlatPerAya = round2(computeExpectedMaxRewardValue(intactPlatDist, 4) / ayaCost);
    const radiantRadsharePlatPerAya = round2(computeExpectedMaxRewardValue(radiantPlatDist, 4) / ayaCost);
    const intactDucatsPerAya = round2(computeExpectedMaxRewardValue(intactDucatDist, 1) / ayaCost);
    const radiantRadshareDucatsPerAya = round2(computeExpectedMaxRewardValue(radiantDucatDist, 4) / ayaCost);

    const relicSlug = intact.marketSlug ?? null;
    const directRelicPrice =
      lookupPrice(ctx, intact.id, relicSlug) ?? lookupPrice(ctx, offer.id, relicSlug);
    const directRelicSellPlatPerAya =
      directRelicPrice !== null ? round2(directRelicPrice / ayaCost) : null;

    const candidates: { strategy: AyaExchangeRelicStrategy; value: number }[] = [
      { strategy: 'radshare', value: radiantRadsharePlatPerAya },
      { strategy: 'intact_share', value: intact4ManPlatPerAya },
    ];
    if (directRelicSellPlatPerAya !== null) {
      candidates.push({ strategy: 'direct_sell', value: directRelicSellPlatPerAya });
    }
    candidates.sort((a, b) => b.value - a.value);

    let bestStrategy: AyaExchangeRelicStrategy = candidates[0]?.strategy ?? 'hold_for_next_rotation';
    const bestPlatPerAya = candidates[0]?.value ?? 0;

    if (bestPlatPerAya < 5 && missingFavoriteParts.length === 0) {
      bestStrategy = 'hold_for_next_rotation';
    }

    let strategyReason: string;
    if (bestStrategy === 'radshare') {
      const traceNote =
        maxRefinableRadiants !== null && maxRefinableRadiants <= 0
          ? en
            ? ' (requires 100 Void Traces per relic; farm traces first or consider direct sell/intact share)'
            : '（每颗需 100 虚空光体精炼；当前光体不足，可先刷光体或改直卖/4人完整车）'
          : '';
      strategyReason = en
        ? `4-player Radiant share yields ${radiantRadsharePlatPerAya}p/Aya vs ${intact4ManPlatPerAya}p intact 4-man${directRelicSellPlatPerAya !== null ? ` and ${directRelicSellPlatPerAya}p direct sell` : ''}${traceNote}.`
        : `4人光辉车期望 ${radiantRadsharePlatPerAya} 白金/阿耶，高于4人完整车（${intact4ManPlatPerAya}p）${directRelicSellPlatPerAya !== null ? `与直卖核桃（${directRelicSellPlatPerAya}p）` : ''}${traceNote}。`;
    } else if (bestStrategy === 'direct_sell') {
      strategyReason = en
        ? `Selling sealed relic directly (${directRelicSellPlatPerAya}p/Aya) beats opening in a 4-player Radshare (${radiantRadsharePlatPerAya}p/Aya) with zero Void Trace cost.`
        : `直接出售未开封核桃（${directRelicSellPlatPerAya} 白金/阿耶）高于4人光辉车期望（${radiantRadsharePlatPerAya}p），且零光体消耗。`;
    } else if (bestStrategy === 'intact_share') {
      strategyReason = en
        ? `4-player Intact share (${intact4ManPlatPerAya}p/Aya) matches or beats Radshare (${radiantRadsharePlatPerAya}p/Aya) without spending Void Traces.`
        : `4人完整车期望（${intact4ManPlatPerAya} 白金/阿耶）不逊于光辉车（${radiantRadsharePlatPerAya}p）且省去虚空光体消耗。`;
    } else {
      strategyReason = en
        ? `Low expected return (${bestPlatPerAya}p/Aya) and no tracked favorite drops; consider saving Aya for the next rotation.`
        : `当前期望收益偏低（${bestPlatPerAya} 白金/阿耶）且无收藏目标缺件，建议保留阿耶等下期轮换。`;
    }

    evaluated.push({
      offerId: offer.id,
      relicBase: group.base,
      era: intact.era,
      section: offer.section,
      ayaCost,
      relicSlug,
      ownedIntact: relicOwned(relicInv, intact),
      ownedRadiant: radiant.id !== intact.id ? relicOwned(relicInv, radiant) : null,
      intactSoloPlatPerAya,
      radiantSoloPlatPerAya,
      intact4ManPlatPerAya,
      radiantRadsharePlatPerAya,
      directRelicSellPlatPerAya,
      intactDucatsPerAya,
      radiantRadshareDucatsPerAya,
      bestPlatPerAya,
      bestStrategy,
      strategyReason,
      missingFavoriteParts,
      unmasteredPrimeParts,
      pricedRewardCoverage: totalWeight > 0 ? round2((pricedWeight / totalWeight) * 100) : 0,
      rewards,
    });
  }

  const sortBy = (options.sortBy ?? 'best').toLowerCase();
  evaluated.sort((a, b) => {
    if (sortBy === 'radshare') return b.radiantRadsharePlatPerAya - a.radiantRadsharePlatPerAya;
    if (sortBy === 'direct_sell') return (b.directRelicSellPlatPerAya ?? -1) - (a.directRelicSellPlatPerAya ?? -1);
    if (sortBy === 'ducats') return b.radiantRadshareDucatsPerAya - a.radiantRadshareDucatsPerAya;
    if (sortBy === 'favorites') {
      return (
        b.missingFavoriteParts.length - a.missingFavoriteParts.length ||
        b.unmasteredPrimeParts.length - a.unmasteredPrimeParts.length ||
        b.bestPlatPerAya - a.bestPlatPerAya
      );
    }
    return (
      b.bestPlatPerAya - a.bestPlatPerAya ||
      b.radiantRadsharePlatPerAya - a.radiantRadsharePlatPerAya ||
      b.missingFavoriteParts.length - a.missingFavoriteParts.length
    );
  });

  const minAyaCost = evaluated.length > 0 ? Math.min(...evaluated.map(e => e.ayaCost)) : 1;
  const maxRelicsAffordable = totalAya !== null && minAyaCost > 0 ? Math.floor(totalAya / minAyaCost) : null;
  const top = evaluated[0];
  const bestTotalEstimatedPlatinum =
    totalAya !== null && top ? round2(totalAya * top.bestPlatPerAya) : null;

  let refinableNowEstimatedPlatinum: number | null = null;
  if (totalAya !== null && top) {
    if (top.bestStrategy === 'radshare' && maxRefinableRadiants !== null) {
      const affordableCount = Math.floor(totalAya / top.ayaCost);
      const radNow = Math.min(affordableCount, maxRefinableRadiants);
      const rest = Math.max(0, affordableCount - radNow);
      const restRate = Math.max(top.directRelicSellPlatPerAya ?? 0, top.intact4ManPlatPerAya);
      refinableNowEstimatedPlatinum = round2(
        radNow * top.radiantRadsharePlatPerAya * top.ayaCost + rest * restRate * top.ayaCost,
      );
    } else {
      refinableNowEstimatedPlatinum = bestTotalEstimatedPlatinum;
    }
  }

  const summaryNote =
    evaluated.length === 0
      ? en
        ? 'No Aya-purchasable relics matched the local relic catalog for this rotation.'
        : '当期 Prime 重生中未匹配到本地遗物目录的可兑换核桃。'
      : en
        ? `Top pick: ${top.relicBase} (${top.bestPlatPerAya}p/Aya via ${top.bestStrategy}). Rotation ends in ${rotCountdown}.`
        : `当期最高收益：${top.relicBase}（${top.bestPlatPerAya} 白金/阿耶，推荐策略：${top.bestStrategy === 'radshare' ? '4人光辉车' : top.bestStrategy === 'direct_sell' ? '直卖核桃' : top.bestStrategy === 'intact_share' ? '4人完整车' : '留阿耶观望'}），轮换剩余 ${rotCountdown}。`;

  return {
    active: true,
    inventoryKnown: invKnown,
    node: trader.Node ?? null,
    activation,
    expiry,
    rotationCountdown: rotCountdown,
    totalAya,
    voidTraces,
    maxRefinableRadiants,
    maxRelicsAffordable,
    bestTotalEstimatedPlatinum,
    refinableNowEstimatedPlatinum,
    totalRelicOffers: evaluated.length,
    recommendedRelics: evaluated.slice(0, limit),
    summaryNote,
  };
}

// ---------------------------------------------------------------------------
// Planner Domain: Baro Ki'Teer Value Optimizer
// ---------------------------------------------------------------------------

function normalizeBaroCategory(raw: string | undefined): string {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (cleaned === 'mod') return 'mods';
  if (cleaned === 'weapon') return 'weapons';
  if (cleaned === 'cosmetic') return 'cosmetics';
  return cleaned;
}

export function planBaroValue(
  ctx: AssistantContext,
  options: {
    category?: string;
    sortBy?: string;
    limit?: number;
    lang?: WikiLanguage;
    now?: number;
  } = {},
): BaroValuePlanResult {
  const now = options.now ?? Date.now();
  const en = (options.lang ?? ctx.defaultLang ?? 'zh') === 'en';
  const limit = clampInt(options.limit, 15, 1, 30);
  const invKnown = isInventoryKnown(ctx.inventory);
  const ducatsBalance = ctx.inventory?.playerProfile?.ducats ?? null;
  const creditsBalance = ctx.inventory?.credits ?? null;

  const { trader, present, activationMs, expiryMs } = resolveActiveBaro(ctx.world?.voidTraders, now);
  if (!trader) {
    return {
      available: false,
      present: false,
      inventoryKnown: invKnown,
      node: null,
      activation: null,
      expiry: null,
      countdown: '—',
      ducatsBalance,
      creditsBalance,
      totalOffers: 0,
      unownedCount: 0,
      unmasteredCount: 0,
      bestValueItems: [],
    };
  }

  const activation = Number.isFinite(activationMs) ? new Date(activationMs).toISOString() : null;
  const expiry = Number.isFinite(expiryMs) ? new Date(expiryMs).toISOString() : null;
  const targetIso = present ? expiry : activation;
  const cd = targetIso ? countdown(targetIso, now, en) : '—';

  const allOffers = buildBaroOffers(ctx, trader, present, ducatsBalance, creditsBalance);
  const unownedCount = allOffers.filter(o => o.owned === 0).length;
  const unmasteredCount = allOffers.filter(o => o.mastered === false).length;

  const catFilter = normalizeBaroCategory(options.category);
  const filtered = catFilter
    ? allOffers.filter(o => o.group.toLowerCase() === catFilter)
    : allOffers;

  const sortBy = (options.sortBy ?? 'plat_per_ducat').toLowerCase();
  filtered.sort((a, b) => {
    if (sortBy === 'price') return (b.marketPrice ?? -1) - (a.marketPrice ?? -1);
    if (sortBy === 'ducats') return a.ducats - b.ducats;
    if (sortBy === 'unowned') {
      return (
        Number(b.owned === 0) - Number(a.owned === 0) ||
        Number(b.mastered === false) - Number(a.mastered === false) ||
        (b.platPer100Ducats ?? -1) - (a.platPer100Ducats ?? -1)
      );
    }
    return (
      (b.platPer100Ducats ?? -1) - (a.platPer100Ducats ?? -1) ||
      (b.marketPrice ?? -1) - (a.marketPrice ?? -1) ||
      a.ducats - b.ducats
    );
  });

  return {
    available: true,
    present,
    inventoryKnown: invKnown,
    node: trader.Node ?? null,
    activation,
    expiry,
    countdown: cd,
    ducatsBalance,
    creditsBalance,
    totalOffers: allOffers.length,
    unownedCount,
    unmasteredCount,
    bestValueItems: filtered.slice(0, limit),
  };
}

// ---------------------------------------------------------------------------
// Planner Domain: Open-World Mining Planner
// ---------------------------------------------------------------------------

export function planMiningSummary(
  ctx: AssistantContext,
  options: {
    mode?: string;
    limit?: number;
    lang?: WikiLanguage;
  } = {},
): MiningPlanSummaryResult {
  const en = (options.lang ?? ctx.defaultLang ?? 'zh') === 'en';
  const limit = clampInt(options.limit, 12, 1, 30);

  const rawMode =
    options.mode === 'unmastered'
      ? 'unmastered_weapons'
      : options.mode === 'all'
        ? 'unmastered_all'
        : options.mode;
  const scope: MiningTargetScope =
    rawMode === 'favorites' ||
    rawMode === 'unmastered_weapons' ||
    rawMode === 'unmastered_all'
      ? rawMode
      : (ctx.inventory?.favorites?.length ?? 0) > 0
        ? 'favorites'
        : 'unmastered_weapons';

  if (!ctx.demandCatalog) {
    return {
      available: false,
      inventoryKnown: isInventoryKnown(ctx.inventory),
      scope,
      totalGoals: 0,
      goalsUsingMining: 0,
      miningOnlyGoalsCount: 0,
      totalPotentialXp: 0,
      zones: [],
      topMissingMinerals: [],
      missingBlueprints: [],
    };
  }

  const itemMap = new Map<string, MiningPlannerItem>(
    ctx.catalog.map(c => [
      c.id,
      {
        id: c.id,
        name: c.name,
        zh: cleanZh(c.zh),
        category: c.category,
        maxRank: c.maxRank,
        xpPerRank: c.xpPerRank,
        masteryReq: c.masteryReq,
        prime: c.prime,
      },
    ]),
  );

  const demandSnap = ctx.inventory
    ? {
        complete: Boolean(ctx.inventory.complete),
        missingOwnedGroups: ctx.inventory.missingOwnedGroups
          ? [...ctx.inventory.missingOwnedGroups]
          : null,
        counts: sanitizeCountMap(ctx.inventory.counts),
        masteryRank: ctx.inventory.masteryRank ?? null,
        credits: ctx.inventory.credits ?? null,
        pendingRecipes: ctx.inventory.pending ? sanitizeCountMap(ctx.inventory.pending) : null,
        favorites: ctx.inventory.favorites ? [...ctx.inventory.favorites] : undefined,
        ranks: ctx.inventory.ranks ? sanitizeCountMap(ctx.inventory.ranks) : undefined,
        masteryAccount: ctx.inventory.masteryAccount ?? null,
      }
    : null;

  const plan = buildMiningPlan(ctx.demandCatalog, demandSnap, itemMap, {
    scope,
    mrEligibleOnly: false,
    expandRefined: true,
    hideFounders: true,
  });

  const nameOf = (id: string) => {
    const item = itemMap.get(id);
    if (!item) return id.split('/').at(-1) ?? id;
    return itemName(item, en);
  };

  const zones = OPEN_WORLD_ZONES.map(zoneKey => {
    const z = plan.zones[zoneKey];
    const zLabel = MINING_ZONE_LABELS[zoneKey];
    const vLabel = MINING_VENDOR_LABELS[z.vendor];
    return {
      zone: zoneKey,
      zoneName: en ? zLabel.en : zLabel.zh,
      oreColor: zLabel.oreColor,
      vendorName: en ? vLabel.en : vLabel.zh,
      missingCount: z.missingCount,
      totalMissingUnits: z.totalMissingUnits,
      needsSunpointDrill: z.needsSunpointDrill,
      miningOnlyGoalsCount: z.miningOnlyGoalIds.length,
      potentialXp: z.potentialXp,
      missingBlueprintsCount: z.missingBlueprints.length,
    };
  });

  const allMissingMinerals = OPEN_WORLD_ZONES.flatMap(zoneKey => [
    ...plan.zones[zoneKey].ores,
    ...plan.zones[zoneKey].gems,
  ])
    .filter(m => m.missing > 0)
    .sort(
      (a, b) =>
        b.readyAfterMiningGoals.length - a.readyAfterMiningGoals.length ||
        b.usedByGoals.length - a.usedByGoals.length ||
        b.missing - a.missing,
    );

  const topMissingMinerals = allMissingMinerals.slice(0, limit).map(m => {
    const zLabel = MINING_ZONE_LABELS[m.meta.zone];
    const item = itemMap.get(m.id);
    return {
      itemId: m.id,
      name: item?.name ?? m.id.split('/').at(-1) ?? m.id,
      ...(item?.zh ? { zh: item.zh } : {}),
      zone: m.meta.zone,
      zoneName: en ? zLabel.en : zLabel.zh,
      vein: m.meta.vein,
      veinColor: (m.meta.vein === 'gem' ? 'blue' : zLabel.oreColor) as 'red' | 'yellow' | 'blue',
      rarity: m.meta.rarity,
      drillTier: m.meta.drillTier,
      altSources: m.meta.altSources.map(s => (en ? MINING_ALT_SOURCE_LABELS[s].en : MINING_ALT_SOURCE_LABELS[s].zh)),
      needed: m.needed,
      owned: m.owned,
      missing: m.missing,
      usedByGoals: m.usedByGoals.slice(0, 6).map(nameOf),
      readyAfterMiningCount: m.readyAfterMiningGoals.length,
    };
  });

  const missingBlueprints = plan.allMissingBlueprints.slice(0, limit).map(bp => {
    const zLabel = MINING_ZONE_LABELS[bp.zone];
    const vLabel = MINING_VENDOR_LABELS[bp.vendor];
    return {
      blueprintId: bp.blueprintId,
      blueprintName: nameOf(bp.blueprintId),
      refinedId: bp.refinedId,
      refinedName: nameOf(bp.refinedId),
      zone: bp.zone,
      zoneName: en ? zLabel.en : zLabel.zh,
      vendorName: en ? vLabel.en : vLabel.zh,
      craftsNeeded: bp.craftsNeeded,
      neededUnits: bp.neededUnits,
    };
  });

  return {
    available: true,
    inventoryKnown: plan.inventoryKnown,
    scope: plan.scope,
    totalGoals: plan.totalGoals,
    goalsUsingMining: plan.goalsUsingMining,
    miningOnlyGoalsCount: plan.miningOnlyGoalsCount,
    totalPotentialXp: plan.totalPotentialXp,
    zones,
    topMissingMinerals,
    missingBlueprints,
  };
}

// ---------------------------------------------------------------------------
// Planner Domain: Mods & Endo Planner
// ---------------------------------------------------------------------------

function toModPlannerSnapshot(
  inv: AssistantInventorySnapshot | null | undefined,
): ModPlannerSnapshot | null {
  if (!inv) return null;
  let upgradeCountsByRank: Record<string, Record<string, number> | null> | null | undefined;
  if (inv.upgradeCountsByRank != null) {
    upgradeCountsByRank = {};
    for (const [k, v] of Object.entries(inv.upgradeCountsByRank)) {
      upgradeCountsByRank[k] = v ? { ...v } : null;
    }
  } else {
    upgradeCountsByRank = inv.upgradeCountsByRank;
  }

  let looseUnrankedMods: Record<string, number | null> | null | undefined;
  if (inv.looseUnrankedMods != null) {
    looseUnrankedMods = { ...inv.looseUnrankedMods };
  } else {
    looseUnrankedMods = inv.looseUnrankedMods;
  }

  return {
    upgradeCountsByRank,
    looseUnrankedMods,
    favorites: inv.favorites ? [...inv.favorites] : undefined,
    credits: inv.credits ?? null,
    playerProfile: inv.playerProfile ?? null,
  };
}

export function planModsAndEndo(
  ctx: AssistantContext,
  options: {
    mode?: string;
    itemIds?: readonly string[];
    goals?: readonly RunPlannerGoalInput[];
    useFavoritesIfEmpty?: boolean;
    keepDuplicates?: number;
    protectFavorites?: boolean;
    limit?: number;
    lang?: WikiLanguage;
  } = {},
): ModsEndoPlanResult {
  const normalizedMode = options.mode === 'budget' ? 'upgrade' : options.mode;
  const mode: 'both' | 'upgrade' | 'dissolve' =
    normalizedMode === 'upgrade' || normalizedMode === 'dissolve' ? normalizedMode : 'both';
  const limit = clampInt(options.limit, 12, 1, 30);
  const keepDuplicates = clampInt(options.keepDuplicates, 1, 1, 100);
  const protectFavorites = options.protectFavorites !== false;
  const balances = {
    endo: ctx.inventory?.playerProfile?.endo ?? null,
    credits: ctx.inventory?.credits ?? null,
  };

  if (!ctx.plannerMods || ctx.plannerMods.length === 0) {
    return {
      available: false,
      mode,
      balances,
      upgradePlan: null,
      dissolvePlan: null,
    };
  }

  const modSnap = toModPlannerSnapshot(ctx.inventory);
  const catalogById = new Map(ctx.catalog.map(c => [c.id, c]));
  const plannerById = new Map(ctx.plannerMods.map(m => [m.id, m]));
  const nameMap = new Map(ctx.catalog.map(c => [c.id, c.name]));

  let upgradePlan: ModsEndoPlanResult['upgradePlan'] = null;
  if (mode === 'both' || mode === 'upgrade') {
    const explicitGoals: ModGoal[] = [];
    for (const g of options.goals ?? []) {
      const pm = plannerById.get(g.itemId);
      if (!pm) continue;
      explicitGoals.push({
        id: g.itemId,
        targetRank:
          typeof g.targetRank === 'number' && Number.isInteger(g.targetRank)
            ? Math.max(0, Math.min(pm.maximumRank, g.targetRank))
            : pm.maximumRank,
      });
    }
    for (const id of options.itemIds ?? []) {
      if (explicitGoals.some(g => g.id === id)) continue;
      const pm = plannerById.get(id);
      if (!pm) continue;
      explicitGoals.push({ id, targetRank: pm.maximumRank });
    }

    const useFavorites =
      explicitGoals.length === 0 && (options.useFavoritesIfEmpty ?? true);

    const built = buildModPlan(
      ctx.plannerMods,
      modSnap,
      { useFavorites, goals: explicitGoals.slice(0, 100) },
      nameMap,
    );

    upgradePlan = {
      inventoryKnown: built.inventoryKnown,
      totalGoals: built.plan.goals.length,
      readyCount: built.plan.ready,
      completedCount: built.plan.completed,
      notOwnedCount: built.plan.notOwned,
      totalEndoNeeded: built.plan.totalEndo,
      totalCreditsNeeded: built.plan.totalCredits,
      missingEndo: built.plan.missingEndo,
      missingCredits: built.plan.missingCredits,
      goals: built.plan.goals.slice(0, limit).map(g => {
        const cat = catalogById.get(g.id);
        const pm = plannerById.get(g.id);
        const zh = cleanZh(cat?.zh);
        return {
          itemId: g.id,
          name: cat?.name ?? g.id.split('/').at(-1) ?? g.id,
          ...(zh ? { zh } : {}),
          ...(pm?.rarity ? { rarity: pm.rarity } : {}),
          currentRank: g.currentRank,
          targetRank: g.targetRank,
          maximumRank: g.maximumRank,
          status: g.status,
          endo: g.endo,
          credits: g.credits,
          missingEndo: g.missingEndo,
          missingCredits: g.missingCredits,
        };
      }),
    };
  }

  let dissolvePlan: ModsEndoPlanResult['dissolvePlan'] = null;
  if (mode === 'both' || mode === 'dissolve') {
    const built = buildEndoRows(ctx.plannerMods, modSnap, keepDuplicates, protectFavorites);
    const sorted = [...built.rows].sort((a, b) => b.endo - a.endo || b.duplicates - a.duplicates);
    const totalRecoverableEndo = sorted.reduce((sum, r) => sum + r.endo, 0);
    const totalDissolvableDuplicates = sorted.reduce((sum, r) => sum + r.duplicates, 0);

    dissolvePlan = {
      inventoryAvailable: built.inventoryAvailable,
      unknownCount: built.unknown,
      keepDuplicates,
      protectFavorites,
      totalRecoverableEndo,
      totalDissolvableDuplicates,
      topCandidates: sorted.slice(0, limit).map(r => {
        const cat = catalogById.get(r.id);
        const zh = cleanZh(cat?.zh);
        return {
          itemId: r.id,
          name: cat?.name ?? r.id.split('/').at(-1) ?? r.id,
          ...(zh ? { zh } : {}),
          rarity: r.rarity,
          owned: r.owned,
          kept: r.kept,
          duplicates: r.duplicates,
          endoEach: r.endoEach,
          endo: r.endo,
          marketPrice: lookupPrice(ctx, r.id),
          favorite: r.favorite,
        };
      }),
    };
  }

  return {
    available: true,
    mode,
    balances,
    upgradePlan,
    dissolvePlan,
  };
}

// ---------------------------------------------------------------------------
// Primitive 1: query_data (13 Datasets)
// ---------------------------------------------------------------------------

export function queryAssistantData(
  ctx: AssistantContext,
  input: QueryDataInput,
): QueryDataResult {
  const now = input.now ?? Date.now();
  const effectiveLang: WikiLanguage =
    input.lang === 'zh' || input.lang === 'en' ? input.lang : (ctx.defaultLang ?? 'zh');
  const en = effectiveLang === 'en';
  const limit = clampInt(input.limit, 12, 1, 30);
  const where = input.where ?? {};
  const normalizedWhereCategory = normalizeCatalogCategory(where.category);
  const normalizedBaroCategory = normalizeBaroCategory(where.category);
  const sortDir = input.sortDir === 'asc' ? 1 : -1;
  const invKnown = isInventoryKnown(ctx.inventory);
  const catalogById = new Map(ctx.catalog.map(c => [c.id, c]));
  const favoriteSet = new Set(ctx.inventory?.favorites ?? []);

  switch (input.dataset) {
    case 'schema': {
      const activeVarzia = activeResurgence([...(ctx.world?.primeVaultTraders ?? [])], now);
      const baro = resolveActiveBaro(ctx.world?.voidTraders, now);
      const shardFrames = ctx.inventory?.archonShardFrames;
      return {
        dataset: 'schema',
        datasets: [
          {
            name: 'schema',
            available: true,
            count: QUERY_DATA_DATASETS.length,
            summary: 'List all TennoLedger datasets, row counts, and available planners.',
            filters: [],
          },
          {
            name: 'catalog',
            available: ctx.catalog.length > 0,
            count: ctx.catalog.length,
            summary: 'Warframes, weapons, mods, arcanes, resources; pass itemId or detail:true for deep inspectItem.',
            filters: ['itemId', 'queries', 'detail', 'where.category', 'where.ownedOnly', 'where.favoriteOnly', 'where.unmasteredOnly', 'where.vaulted', 'where.tradeableOnly', 'where.minPrice', 'where.maxPrice'],
          },
          {
            name: 'inventory',
            available: invKnown,
            count: ctx.inventory?.counts ? Object.keys(ctx.inventory.counts).length : null,
            summary: 'Balances (Platinum, Credits, Endo, Ducats, Aya, Void Traces, Stela), MR, pending crafts with timers, owned stock.',
            filters: ['queries', 'where.category', 'where.favoriteOnly', 'where.tradeableOnly', 'where.minPrice', 'where.maxPrice'],
          },
          {
            name: 'foundry',
            available: invKnown || Boolean(ctx.inventory?.pendingEntries?.length || ctx.inventory?.pending),
            count: Array.isArray(ctx.inventory?.pendingEntries)
              ? ctx.inventory.pendingEntries.length
              : ctx.inventory?.pending
                ? Object.values(ctx.inventory.pending).reduce((a, b) => a + b, 0)
                : null,
            summary: 'Foundry active/claimable crafting queue with completion timestamps and remaining duration.',
            filters: ['queries', 'where.status'],
          },
          {
            name: 'vendors',
            available: Array.isArray(ctx.inventory?.vendors) && ctx.inventory.vendors.length > 0,
            count: ctx.inventory?.vendors?.length ?? 0,
            summary: 'Live weekly & rotating vendor inventories (Teshin, Acrithis, Bird 3, Palladino, Tenet, Coda) plus Steel Path weekly rotation.',
            filters: ['queries'],
          },
          {
            name: 'world',
            available: Boolean(ctx.world),
            count: ctx.world ? (ctx.world.fissures.length + ctx.world.cycles.length) : null,
            summary: 'Live world snapshot: cycles, Duviri, arbitrations, fissures, reward missions, bounties, Baro, Resurgence, Circuit, standing.',
            filters: ['lang'],
          },
          {
            name: 'resurgence',
            available: Boolean(activeVarzia),
            count: activeVarzia ? resurgenceOffers(activeVarzia).length : 0,
            summary: 'Live Varzia Prime Resurgence rotation, countdown, player Aya & Void Traces, and every offered relic/item.',
            filters: ['queries', 'where.era', 'where.ownedOnly'],
          },
          {
            name: 'baro',
            available: Boolean(baro.trader),
            count: baro.present ? (baro.trader?.Manifest?.length ?? 0) : 0,
            summary: 'Baro Ki’Teer schedule & active manifest with Ducat/Credit prices, owned/mastered status, and WM Plat value.',
            filters: ['queries', 'where.category', 'where.ownedOnly', 'where.unmasteredOnly'],
          },
          {
            name: 'relics',
            available: (ctx.relics?.length ?? 0) > 0,
            count: ctx.relics?.length ?? 0,
            summary: 'Void Relic catalog with owned counts, vaulted status, rewards, and target item reverse-lookup.',
            filters: ['itemId', 'queries', 'detail', 'where.era', 'where.vaulted', 'where.ownedOnly'],
          },
          {
            name: 'prices',
            available: Boolean(ctx.marketPrices && Object.keys(ctx.marketPrices).length > 0),
            count: ctx.marketPrices ? Object.keys(ctx.marketPrices).length : 0,
            summary: 'Cached/live Warframe.market Platinum prices & slugs across catalog items and Prime sets.',
            filters: ['itemId', 'queries', 'where.category', 'where.ownedOnly', 'where.minPrice', 'where.maxPrice'],
          },
          {
            name: 'rivens',
            available: Array.isArray(ctx.inventory?.rivens),
            count: ctx.inventory?.rivens?.length ?? null,
            summary: 'Player veiled & unveiled Rivens enriched with weapon disposition, good-roll grade, perfectness, and attributes.',
            filters: ['queries', 'where.veiled', 'where.tradeableOnly', 'where.category'],
          },
          {
            name: 'shards',
            available: invKnown || Array.isArray(shardFrames),
            count: shardFrames?.length ?? null,
            summary: 'Archon Shards stock (regular & Tauforged), Stela, Ascent/Coalescent fusion capacities, and per-Warframe loadouts.',
            filters: ['queries', 'where.favoriteOnly'],
          },
          {
            name: 'mods',
            available: (ctx.plannerMods?.length ?? 0) > 0,
            count: ctx.plannerMods?.length ?? 0,
            summary: 'Mod collection with rank breakdown, max rank, loose unranked duplicate counts, and drop sources.',
            filters: ['queries', 'where.category', 'where.ownedOnly', 'where.favoriteOnly', 'where.status'],
          },
          {
            name: 'ledger',
            available: Boolean(ctx.ledger),
            count: ctx.ledger?.stats.count ?? null,
            summary: 'Player trade history analytics (revenue, expenses, net Platinum flow), date-range filtering, top profitable items, and recent trades.',
            filters: ['queries', 'where.category', 'where.status', 'where.days', 'where.since', 'where.until'],
          },
          {
            name: 'todos',
            available: true,
            count: ctx.todos?.length ?? 0,
            summary: 'Live-evaluated Tactical TodoList tasks sorted by active world trigger readiness.',
            filters: ['queries', 'where.status'],
          },
        ],
        planners: [
          { domain: 'farming', available: true, summary: 'Missing crafting materials & overlapping farm routes.' },
          { domain: 'mastery', available: true, summary: 'MR progress & fastest XP recommendations.' },
          { domain: 'relics', available: (ctx.relics?.length ?? 0) > 0, summary: 'Relic reverse-lookup or cracking advisor.' },
          { domain: 'aya_exchange', available: Boolean(activeVarzia), summary: 'Exact Aya → Prime Resurgence Relic profit optimizer (4-man Radshare E[max] vs Intact vs Direct Sell).' },
          { domain: 'baro_value', available: Boolean(baro.trader), summary: 'Baro Ki’Teer Ducat-to-Platinum efficiency ranking.' },
          { domain: 'inventory_value', available: true, summary: 'Complete sellable Prime sets & duplicate liquid Platinum audit.' },
          { domain: 'mining', available: Boolean(ctx.demandCatalog), summary: 'Open-world mining route & missing mineral/blueprint planner.' },
          { domain: 'mods_endo', available: (ctx.plannerMods?.length ?? 0) > 0, summary: 'Mod upgrade Endo/Credit budget & duplicate Mod dissolve Endo calculator.' },
        ],
      };
    }

    case 'catalog': {
      const exactId = input.itemId?.trim() ?? '';
      const cleanQueries = (input.queries ?? []).map(q => q.trim()).filter(Boolean);
      if (exactId || (input.detail === true && cleanQueries.length === 1)) {
        const detail = inspectItem(ctx, {
          ...(exactId ? { itemId: exactId } : {}),
          ...(cleanQueries.length === 1 ? { query: cleanQueries[0] } : {}),
          lang: input.lang ?? 'auto',
        });
        return { dataset: 'catalog', mode: 'detail', detail };
      }

      let pool: AssistantCatalogItem[];
      if (cleanQueries.length > 0) {
        const matched = searchItems(ctx, {
          queries: cleanQueries,
          ...(normalizedWhereCategory ? { categories: [normalizedWhereCategory] } : {}),
          limit: 60,
          includeComponents: true,
        });
        pool = matched.items
          .map(m => catalogById.get(m.id))
          .filter((x): x is AssistantCatalogItem => Boolean(x));
      } else {
        pool = [...ctx.catalog];
      }

      const filtered = pool
        .map(item => {
          const owned = resolveCatalogOwned(item, ctx.inventory, invKnown);
          const mastered = isMastered(item, ctx.inventory);
          const favorite = favoriteSet.has(item.id);
          const slug = ctx.tradableSlugs?.[item.id] ?? null;
          const price = lookupPrice(ctx, item.id, slug);
          return { item, owned, mastered, favorite, slug, price };
        })
        .filter(row => {
          if (normalizedWhereCategory && normalizeCatalogCategory(row.item.category) !== normalizedWhereCategory) {
            return false;
          }
          if (where.ownedOnly && !(row.owned !== null && row.owned > 0)) return false;
          if (where.favoriteOnly && !row.favorite) return false;
          if (where.unmasteredOnly && row.mastered !== false) return false;
          if (where.vaulted === 'yes' && row.item.vaulted !== true) return false;
          if (where.vaulted === 'no' && row.item.vaulted !== false) return false;
          if (where.tradeableOnly && !row.slug) return false;
          if (where.minPrice !== undefined && (row.price === null || row.price < where.minPrice)) return false;
          if (where.maxPrice !== undefined && (row.price === null || row.price > where.maxPrice)) return false;
          return true;
        });

      if (input.sortBy) {
        const key = input.sortBy.toLowerCase();
        filtered.sort((a, b) => {
          if (key === 'price') return compareNullableNumber(a.price, b.price, sortDir);
          if (key === 'owned') return compareNullableNumber(a.owned, b.owned, sortDir);
          return sortDir * a.item.name.localeCompare(b.item.name);
        });
      }

      return {
        dataset: 'catalog',
        mode: 'list',
        totalMatched: filtered.length,
        items: filtered.slice(0, limit).map(r => {
          const zh = cleanZh(r.item.zh);
          return {
            id: r.item.id,
            name: r.item.name,
            ...(zh ? { zh } : {}),
            ...(r.item.category ? { category: r.item.category } : {}),
            ...(r.item.prime !== undefined ? { prime: r.item.prime } : {}),
            ...(r.item.vaulted !== undefined ? { vaulted: r.item.vaulted } : {}),
            owned: r.owned,
            mastered: r.mastered,
            favorite: r.favorite,
            price: r.price,
            slug: r.slug,
          };
        }),
      };
    }

    case 'inventory': {
      const counts = sanitizeCountMap(ctx.inventory?.counts);
      const foundrySummary = buildPendingFoundrySummary(ctx, catalogById, now, en);
      const pendingCrafts = foundrySummary.jobs;
      const hasStockFilters = Boolean(
        input.itemId ||
          (input.queries && input.queries.length > 0) ||
          normalizedWhereCategory ||
          where.favoriteOnly ||
          where.unmasteredOnly ||
          where.tradeableOnly ||
          where.minPrice !== undefined ||
          where.maxPrice !== undefined,
      );

      if (where.summaryOnly && !hasStockFilters) {
        return {
          dataset: 'inventory',
          inventoryKnown: invKnown,
          masteryRank: ctx.inventory?.masteryRank ?? null,
          balances: {
            platinum: ctx.inventory?.playerProfile?.platinum ?? null,
            credits: ctx.inventory?.credits ?? null,
            endo: ctx.inventory?.playerProfile?.endo ?? null,
            ducats: ctx.inventory?.playerProfile?.ducats ?? null,
            aya: readBalanceCount(ctx.inventory, AYA_ITEM_ID),
            voidTraces: readBalanceCount(ctx.inventory, VOID_TRACES_ITEM_ID),
            stela: readBalanceCount(ctx.inventory, STELA_ITEM_ID),
          },
          favoritesCount: favoriteSet.size,
          pendingCraftCounts: {
            total: foundrySummary.totalJobs,
            claimable: foundrySummary.claimableCount,
            crafting: foundrySummary.craftingCount,
          },
          pendingCrafts: [],
          totalMatched: (() => {
            const mergedIds = new Set<string>(Object.keys(counts));
            for (const id of Object.keys(ctx.inventory?.upgradeCountsByRank ?? {})) {
              mergedIds.add(id);
            }
            let matched = 0;
            for (const id of mergedIds) {
              const qty = Math.max(
                typeof counts[id] === 'number' && Number.isFinite(counts[id]) && counts[id] > 0 ? counts[id] : 0,
                sumUpgradeRankCounts(ctx.inventory?.upgradeCountsByRank?.[id]),
              );
              if (qty > 0) matched += 1;
            }
            return matched;
          })(),
          items: [],
        };
      }

      const mergedOwned = new Map<string, number>();
      for (const [id, qty] of Object.entries(counts)) {
        if (typeof qty === 'number' && Number.isFinite(qty) && qty > 0) {
          mergedOwned.set(id, qty);
        }
      }
      for (const [id, rankMap] of Object.entries(ctx.inventory?.upgradeCountsByRank ?? {})) {
        const rankTotal = sumUpgradeRankCounts(rankMap);
        if (rankTotal > 0) {
          mergedOwned.set(id, Math.max(mergedOwned.get(id) ?? 0, rankTotal));
        }
      }

      const rows = [...mergedOwned.entries()]
        .map(([id, owned]) => {
          const cat = catalogById.get(id);
          const zh = cleanZh(cat?.zh);
          const slug = ctx.tradableSlugs?.[id] ?? null;
          const price = lookupPrice(ctx, id, slug);
          const mastered = cat ? isMastered(cat, ctx.inventory) : null;
          return {
            id,
            name: cat?.name ?? id.split('/').at(-1) ?? id,
            ...(zh ? { zh } : {}),
            ...(cat?.category ? { category: cat.category } : {}),
            owned,
            mastered,
            favorite: favoriteSet.has(id),
            slug,
            price,
          };
        })
        .filter(r => {
          if (input.itemId && r.id !== input.itemId) return false;
          if (!matchesAnyQuery(input.queries, r.name, r.zh, r.id)) return false;
          if (normalizedWhereCategory && normalizeCatalogCategory(r.category) !== normalizedWhereCategory) {
            return false;
          }
          if (where.favoriteOnly && !r.favorite) return false;
          if (where.unmasteredOnly && r.mastered !== false) return false;
          if (where.tradeableOnly && !r.slug) return false;
          if (where.minPrice !== undefined && (r.price === null || r.price < where.minPrice)) return false;
          if (where.maxPrice !== undefined && (r.price === null || r.price > where.maxPrice)) return false;
          return true;
        });

      const sortKey = (input.sortBy ?? 'owned').toLowerCase();
      rows.sort((a, b) => {
        if (sortKey === 'price') return compareNullableNumber(a.price, b.price, sortDir);
        if (sortKey === 'name') return sortDir * a.name.localeCompare(b.name);
        return sortDir * (a.owned - b.owned) || a.name.localeCompare(b.name);
      });

      return {
        dataset: 'inventory',
        inventoryKnown: invKnown,
        masteryRank: ctx.inventory?.masteryRank ?? null,
        balances: {
          platinum: ctx.inventory?.playerProfile?.platinum ?? null,
          credits: ctx.inventory?.credits ?? null,
          endo: ctx.inventory?.playerProfile?.endo ?? null,
          ducats: ctx.inventory?.playerProfile?.ducats ?? null,
          aya: readBalanceCount(ctx.inventory, AYA_ITEM_ID),
          voidTraces: readBalanceCount(ctx.inventory, VOID_TRACES_ITEM_ID),
          stela: readBalanceCount(ctx.inventory, STELA_ITEM_ID),
        },
        favoritesCount: favoriteSet.size,
        pendingCrafts,
        totalMatched: rows.length,
        items: rows.slice(0, limit).map(({ slug: _slug, mastered: _mastered, ...rest }) => rest),
      };
    }

    case 'foundry': {
      const foundryLimit = clampInt(input.limit, 50, 1, 100);
      const summary = buildPendingFoundrySummary(ctx, catalogById, now, en);
      const statusFilter = (where.status ?? '').trim().toLowerCase();
      const filteredJobs = summary.jobs.filter(job => {
        if (input.itemId && job.itemId !== input.itemId && job.outputItemId !== input.itemId) {
          return false;
        }
        if (statusFilter && job.phase !== statusFilter) return false;
        if (!matchesAnyQuery(input.queries, job.name, job.zh, job.itemId, job.outputItemId)) {
          return false;
        }
        return true;
      });
      return {
        dataset: 'foundry',
        inventoryKnown: invKnown,
        hasTimestamps: summary.hasTimestamps,
        totalJobs: summary.totalJobs,
        claimableCount: summary.claimableCount,
        craftingCount: summary.craftingCount,
        unknownCount: summary.unknownCount,
        nextCompletionAt: summary.nextCompletionAt,
        nextRemainingText: summary.nextRemainingText,
        jobs: filteredJobs.slice(0, foundryLimit),
      };
    }

    case 'vendors': {
      const vendorLimit = clampInt(input.limit, 40, 1, 100);
      const vendorById = new Map((ctx.vendorCatalog ?? []).map(v => [v.id, v]));
      const invCounts = sanitizeCountMap(ctx.inventory?.counts);
      const invSnapshot = invKnown
        ? { complete: Boolean(ctx.inventory?.complete), counts: invCounts }
        : null;

      const resolveVendorItemNames = (rawId: string): { name: string; zh?: string } => {
        const tail = rawId.split('/').at(-1) ?? rawId;
        const weeklyOverride = WEEKLY_VENDOR_NAMES[tail];
        if (weeklyOverride) {
          return { name: weeklyOverride[0], zh: weeklyOverride[1] };
        }
        const normalizedId = vendorId(rawId);
        const cat = catalogById.get(rawId) ?? catalogById.get(normalizedId);
        const vItem = vendorById.get(rawId) ?? vendorById.get(normalizedId);
        const name = cat?.name ?? vItem?.name ?? tail;
        const zh = cleanZh(cat?.zh) ?? cleanZh(vItem?.zh);
        return { name, ...(zh ? { zh } : {}) };
      };

      const resolveCurrencyLabel = (id: string): string => {
        if (id === currencyIds.steel) return en ? 'Steel Essence' : '钢铁精华';
        if (id === currencyIds.holokey) return en ? 'Corrupted Holokeys' : '堕落全息密钥';
        if (id === currencyIds.coda) return en ? 'Live Heartcells' : '活体心肌';
        const resolved = resolveVendorItemNames(id);
        return itemName(resolved, en);
      };

      const week = steelWeek(now);
      const currentSteel = steelRotation[week.index];
      const nextSteel = steelRotation[(week.index + 1) % steelRotation.length];
      const steelEssenceOwned = invKnown ? (invCounts[currencyIds.steel] ?? 0) : null;

      const rawVendors = ctx.inventory?.vendors ?? [];
      const vendors = rawVendors
        .map(v => {
          const labelMeta = VENDOR_LABELS[v.id.toLowerCase()];
          const label = labelMeta ? (en ? labelMeta.en : labelMeta.zh) : v.id;
          const expired = vendorExpired(v, now);
          const offers = v.offers
            .map(offer => {
              const names = resolveVendorItemNames(offer.itemId);
              const normalizedId = vendorId(offer.itemId);
              const owned = invKnown
                ? (invCounts[offer.itemId] ?? invCounts[normalizedId] ?? 0)
                : null;
              const offerExpired =
                expired || (Number.isFinite(Date.parse(offer.expiry)) && Date.parse(offer.expiry) <= now);
              return {
                itemId: offer.itemId,
                name: names.name,
                ...(names.zh ? { zh: names.zh } : {}),
                quantity: offer.quantity,
                expiry: offer.expiry,
                expired: offerExpired,
                owned,
                affordable: affordable(offer, invSnapshot),
                element: offer.element,
                bonusPercent: offer.bonusPercent,
                prices: offer.prices.map(p => ({
                  itemId: p.itemId,
                  currency: resolveCurrencyLabel(p.itemId),
                  quantity: p.quantity,
                })),
              };
            })
            .filter(offer =>
              matchesAnyQuery(input.queries, label, v.id, offer.name, offer.zh, offer.itemId),
            );
          return {
            id: v.id,
            label,
            capturedAt: v.capturedAt,
            expiry: v.expiry,
            expired,
            remaining: v.expiry && !expired ? countdown(v.expiry, now, en) : '—',
            error: v.error,
            totalOffers: v.offers.length,
            offers: offers.slice(0, vendorLimit),
          };
        })
        .filter(
          v =>
            !input.queries?.length ||
            v.offers.length > 0 ||
            matchesAnyQuery(input.queries, v.label, v.id),
        );

      const recentPurchases = (ctx.inventory?.activity?.recentVendorPurchases ?? []).filter(
        p => !p.expiry || (Number.isFinite(Date.parse(p.expiry)) && Date.parse(p.expiry) > now),
      );
      const hasPurchase = (pattern: RegExp) =>
        recentPurchases.some(p => pattern.test(`${p.vendorType} ${p.itemId}`));

      const weeklyChecklist = [
        {
          id: 'teshin',
          label: en ? 'Teshin Steel Path Weekly' : 'Teshin 钢铁周常',
          status: hasPurchase(/teshin|steelpath|hardmode/i)
            ? en
              ? 'purchased'
              : '本周已兑换'
            : en
              ? 'pending'
              : '未记录兑换',
        },
        {
          id: 'bird3',
          label: en ? 'Bird 3 Archon Shard' : '鸟三执刑官源力石',
          status: hasPurchase(/bird3|entratilab|cavia|sanctum/i)
            ? en
              ? 'purchased'
              : '本周已兑换'
            : en
              ? 'pending'
              : '未记录兑换',
        },
        {
          id: 'palladino',
          label: en ? 'Palladino Iron Wake Riven/Kuva' : '钢铁守望裂罅/赤毒',
          status: hasPurchase(/palladino|ironwake|redveil/i)
            ? en
              ? 'purchased'
              : '本周已兑换'
            : en
              ? 'pending'
              : '未记录兑换',
        },
        {
          id: 'acrithis',
          label: en ? 'Acrithis Duviri Weekly' : 'Acrithis 双衍王境周常',
          status: vendors.some(v => v.id === 'acrithis')
            ? en
              ? 'snapshot synced'
              : '已同步商店'
            : hasPurchase(/acrithis|duviri/i)
              ? en
                ? 'purchased'
                : '本周已兑换'
              : en
                ? 'check Duviri'
                : '请游戏内查看',
        },
      ];

      return {
        dataset: 'vendors',
        inventoryKnown: invKnown,
        steelPathWeekly: {
          weekIndex: week.index,
          currentName: currentSteel.name,
          currentZh: currentSteel.zh,
          cost: currentSteel.cost,
          nextName: nextSteel.name,
          nextZh: nextSteel.zh,
          expiry: week.expiry,
          remaining: countdown(week.expiry, now, en),
          steelEssenceOwned,
          affordable:
            steelEssenceOwned !== null ? steelEssenceOwned >= currentSteel.cost : null,
        },
        vendors,
        weeklyChecklist,
      };
    }

    case 'world': {
      const snapshot = getDailySnapshot(ctx, { lang: effectiveLang, now });
      const activeVarzia = activeResurgence([...(ctx.world?.primeVaultTraders ?? [])], now);
      const offers = activeVarzia ? resurgenceOffers(activeVarzia) : [];
      const relicLookup = buildRelicGroupLookup(ctx.relics);
      const ayaRelicCount = offers.filter(
        o => (o.RegularPrice ?? 0) > 0 && Boolean(relicLookup.resolve(o.ItemType)),
      ).length;
      const expiryMs = activeVarzia ? Number(activeVarzia.Expiry?.$date?.$numberLong) : NaN;
      return {
        dataset: 'world',
        snapshot,
        resurgenceSummary: {
          active: Boolean(activeVarzia),
          countdown: activeVarzia ? rotationCountdown(expiryMs, now, en) : '—',
          totalOffers: offers.length,
          ayaRelicCount,
        },
      };
    }

    case 'resurgence': {
      const aya = readBalanceCount(ctx.inventory, AYA_ITEM_ID);
      const voidTraces = readBalanceCount(ctx.inventory, VOID_TRACES_ITEM_ID);
      const trader = activeResurgence([...(ctx.world?.primeVaultTraders ?? [])], now);
      if (!trader) {
        return {
          dataset: 'resurgence',
          active: false,
          node: null,
          activation: null,
          expiry: null,
          countdown: '—',
          playerBudget: {
            aya,
            voidTraces,
            maxRefinableRadiants: voidTraces !== null ? Math.floor(voidTraces / 100) : null,
          },
          totalOffers: 0,
          relicOffersCount: 0,
          offers: [],
        };
      }

      const activationMs = Number(trader.Activation?.$date?.$numberLong);
      const expiryMs = Number(trader.Expiry?.$date?.$numberLong);
      const vendorById = new Map((ctx.vendorCatalog ?? []).map(v => [v.id, v]));
      const relicLookup = buildRelicGroupLookup(ctx.relics);
      const relicInv = toRelicInv(ctx.inventory);

      const allOffers = resurgenceOffers(trader).map(offer => {
        const cItem = catalogById.get(offer.id);
        const vItem = vendorById.get(offer.id);
        const relicGroup = relicLookup.resolve(offer.ItemType);
        const intact = relicGroup?.variants.find(v => v.refinement === 'Intact') ?? relicGroup?.variants[0];
        const name = intact?.base ?? cItem?.name ?? vItem?.name ?? offer.id.split('/').at(-1) ?? offer.id;
        const zh = cleanZh(cItem?.zh) ?? cleanZh(vItem?.zh);
        const owned = intact
          ? relicOwned(relicInv, intact)
          : invKnown
            ? (ctx.inventory?.counts?.[offer.id] ?? 0)
            : null;
        return {
          id: offer.id,
          name,
          ...(zh ? { zh } : {}),
          section: offer.section,
          ayaCost: typeof offer.RegularPrice === 'number' && offer.RegularPrice > 0 ? offer.RegularPrice : null,
          regalAyaCost: typeof offer.PrimePrice === 'number' && offer.PrimePrice > 0 ? offer.PrimePrice : null,
          owned,
          mastered: isMastered(cItem, ctx.inventory),
          isRelic: Boolean(intact),
          relicBase: relicGroup?.base ?? null,
          relicEra: intact?.era ?? null,
          relicSlug: intact?.marketSlug ?? null,
        };
      });

      const relicOffersCount = allOffers.filter(o => o.isRelic).length;
      const filtered = allOffers.filter(o => {
        if (input.itemId && o.id !== input.itemId) return false;
        if (!matchesAnyQuery(input.queries, o.name, o.zh, o.relicBase, o.id)) return false;
        if (where.era && (o.relicEra ?? '').toLowerCase() !== where.era.toLowerCase()) return false;
        if (where.ownedOnly && !(o.owned !== null && o.owned > 0)) return false;
        return true;
      });

      return {
        dataset: 'resurgence',
        active: true,
        node: trader.Node ?? null,
        activation: Number.isFinite(activationMs) ? new Date(activationMs).toISOString() : null,
        expiry: Number.isFinite(expiryMs) ? new Date(expiryMs).toISOString() : null,
        countdown: rotationCountdown(expiryMs, now, en),
        playerBudget: {
          aya,
          voidTraces,
          maxRefinableRadiants: voidTraces !== null ? Math.floor(voidTraces / 100) : null,
        },
        totalOffers: allOffers.length,
        relicOffersCount,
        offers: filtered.slice(0, limit),
      };
    }

    case 'baro': {
      const ducats = ctx.inventory?.playerProfile?.ducats ?? null;
      const credits = ctx.inventory?.credits ?? null;
      const { trader, present, activationMs, expiryMs } = resolveActiveBaro(ctx.world?.voidTraders, now);
      if (!trader) {
        return {
          dataset: 'baro',
          available: false,
          present: false,
          node: null,
          activation: null,
          expiry: null,
          countdown: '—',
          playerBudget: { ducats, credits },
          totalOffers: 0,
          items: [],
        };
      }
      const activation = Number.isFinite(activationMs) ? new Date(activationMs).toISOString() : null;
      const expiry = Number.isFinite(expiryMs) ? new Date(expiryMs).toISOString() : null;
      const targetIso = present ? expiry : activation;
      const allItems = buildBaroOffers(ctx, trader, present, ducats, credits);
      const filtered = allItems.filter(o => {
        if (input.itemId && o.itemId !== input.itemId) return false;
        if (!matchesAnyQuery(input.queries, o.name, o.zh, o.itemId)) return false;
        if (normalizedBaroCategory && o.group.toLowerCase() !== normalizedBaroCategory) return false;
        if (where.ownedOnly && !(o.owned !== null && o.owned > 0)) return false;
        if (where.unmasteredOnly && o.mastered !== false) return false;
        return true;
      });
      const sortKey = (input.sortBy ?? 'plat_per_ducat').toLowerCase();
      filtered.sort((a, b) => {
        if (sortKey === 'ducats') return sortDir * (a.ducats - b.ducats);
        if (sortKey === 'price') return compareNullableNumber(a.marketPrice, b.marketPrice, sortDir);
        return compareNullableNumber(a.platPer100Ducats, b.platPer100Ducats, sortDir);
      });
      return {
        dataset: 'baro',
        available: true,
        present,
        node: trader.Node ?? null,
        activation,
        expiry,
        countdown: targetIso ? countdown(targetIso, now, en) : '—',
        playerBudget: { ducats, credits },
        totalOffers: allItems.length,
        items: filtered.slice(0, limit),
      };
    }

    case 'relics': {
      const exactId = input.itemId?.trim() ?? '';
      const cleanQueries = (input.queries ?? []).map(q => q.trim()).filter(Boolean);
      const isProjectionId = exactId.includes('/Projections/');
      const eraVal = where.era as 'Lith' | 'Meso' | 'Neo' | 'Axi' | 'Requiem' | undefined;

      if ((exactId && !isProjectionId) || (input.detail === true && cleanQueries.length === 1)) {
        const plan = planRelics(ctx, {
          ...(exactId ? { targetItemId: exactId } : {}),
          ...(cleanQueries.length === 1 ? { targetQuery: cleanQueries[0] } : {}),
          ...(eraVal ? { era: eraVal } : {}),
          ...(where.vaulted ? { vaulted: where.vaulted } : {}),
          ...(where.ownedOnly !== undefined ? { ownedOnly: where.ownedOnly } : {}),
          limit: Math.min(limit, 25),
          lang: effectiveLang,
        });
        return { dataset: 'relics', mode: 'target_lookup', plan };
      }

      const { grouped } = buildRelicGroupLookup(ctx.relics);
      const relicInv = toRelicInv(ctx.inventory);

      const rows = grouped
        .map(group => {
          const intact = group.variants.find(v => v.refinement === 'Intact') ?? group.variants[0];
          const radiant = group.variants.find(v => v.refinement === 'Radiant') ?? intact;
          const ownedByRefinement: Record<string, number> = {};
          let ownedTotal: number | null = invKnown ? 0 : null;
          for (const v of group.variants) {
            const count = relicOwned(relicInv, v);
            if (count !== null) {
              if (count > 0) ownedByRefinement[v.refinement] = count;
              ownedTotal = (ownedTotal ?? 0) + count;
            }
          }

          const intactDist = intact.rewards.map(r => ({
            chance: r.chance,
            value: r.id === FORMA_BLUEPRINT_ID ? 0 : (lookupPrice(ctx, r.id, r.marketSlug) ?? 0),
          }));
          const radDist = radiant.rewards.map(r => ({
            chance: r.chance,
            value: r.id === FORMA_BLUEPRINT_ID ? 0 : (lookupPrice(ctx, r.id, r.marketSlug) ?? 0),
          }));
          const hasAnyPrice = intactDist.some(d => d.value > 0);
          const intactSoloPlat = hasAnyPrice ? round2(computeExpectedMaxRewardValue(intactDist, 1)) : null;
          const radsharePlat = hasAnyPrice ? round2(computeExpectedMaxRewardValue(radDist, 4)) : null;

          const rewards = intact.rewards.map(r => {
            const rr = radiant.rewards.find(x => x.id === r.id);
            const cat = catalogById.get(r.id);
            const zh = cleanZh(cat?.zh);
            return {
              itemId: r.id,
              name: cat?.name ?? r.name,
              ...(zh ? { zh } : {}),
              intactChance: r.chance,
              radiantChance: rr?.chance ?? r.chance,
              ducats: r.ducats ?? null,
              price: r.id === FORMA_BLUEPRINT_ID ? 0 : lookupPrice(ctx, r.id, r.marketSlug),
            };
          });

          return {
            base: group.base,
            era: intact.era,
            vaulted: intact.vaulted,
            marketSlug: intact.marketSlug ?? null,
            directPrice: lookupPrice(ctx, intact.id, intact.marketSlug),
            ownedTotal,
            ownedByRefinement,
            radsharePlat,
            intactSoloPlat,
            rewards,
            ids: group.variants.flatMap(v => [v.id, ...(v.aliases ?? [])]),
          };
        })
        .filter(r => {
          if (exactId && !r.ids.includes(exactId)) return false;
          if (where.era && r.era.toLowerCase() !== where.era.toLowerCase()) return false;
          if (where.vaulted === 'yes' && r.vaulted !== true) return false;
          if (where.vaulted === 'no' && r.vaulted !== false) return false;
          if (where.ownedOnly && !(r.ownedTotal !== null && r.ownedTotal > 0)) return false;
          if (
            !matchesAnyQuery(
              cleanQueries,
              r.base,
              r.era,
              ...r.rewards.flatMap(rw => [rw.name, rw.zh ?? '']),
            )
          ) {
            return false;
          }
          return true;
        });

      const sortKey = (input.sortBy ?? 'platinum').toLowerCase();
      rows.sort((a, b) => {
        if (sortKey === 'owned') return compareNullableNumber(a.ownedTotal, b.ownedTotal, sortDir);
        if (sortKey === 'name') return sortDir * a.base.localeCompare(b.base, undefined, { numeric: true });
        return compareNullableNumber(a.radsharePlat, b.radsharePlat, sortDir);
      });

      return {
        dataset: 'relics',
        mode: 'list',
        inventoryKnown: invKnown,
        totalMatched: rows.length,
        relics: rows.slice(0, limit).map(({ ids: _ids, ...rest }) => rest),
      };
    }

    case 'prices': {
      const seen = new Set<string>();
      const entries: {
        id: string;
        name: string;
        zh?: string;
        category?: string;
        slug: string | null;
        price: number;
        owned: number | null;
      }[] = [];

      for (const item of ctx.catalog) {
        const slug = ctx.tradableSlugs?.[item.id] ?? null;
        const price = lookupPrice(ctx, item.id, slug);
        if (price === null) continue;
        seen.add(item.id);
        const zh = cleanZh(item.zh);
        entries.push({
          id: item.id,
          name: item.name,
          ...(zh ? { zh } : {}),
          ...(item.category ? { category: item.category } : {}),
          slug,
          price,
          owned: resolveCatalogOwned(item, ctx.inventory, invKnown),
        });
      }

      for (const set of ctx.inventorySets ?? []) {
        if (seen.has(set.id)) continue;
        const price = lookupPrice(ctx, set.id, set.slug);
        if (price === null) continue;
        seen.add(set.id);
        const zh = cleanZh(set.zh);
        entries.push({
          id: set.id,
          name: set.name ?? set.slug ?? set.id,
          ...(zh ? { zh } : {}),
          category: 'set',
          slug: set.slug ?? null,
          price,
          owned: null,
        });
      }

      const filtered = entries.filter(e => {
        if (input.itemId && e.id !== input.itemId && e.slug !== input.itemId.toLowerCase()) return false;
        if (!matchesAnyQuery(input.queries, e.name, e.zh, e.slug, e.id)) return false;
        if (normalizedWhereCategory && normalizeCatalogCategory(e.category) !== normalizedWhereCategory) return false;
        if (where.ownedOnly && !(e.owned !== null && e.owned > 0)) return false;
        if (where.minPrice !== undefined && e.price < where.minPrice) return false;
        if (where.maxPrice !== undefined && e.price > where.maxPrice) return false;
        return true;
      });

      const sortKey = (input.sortBy ?? 'price').toLowerCase();
      filtered.sort((a, b) => {
        if (sortKey === 'name') return sortDir * a.name.localeCompare(b.name);
        if (sortKey === 'owned') return compareNullableNumber(a.owned, b.owned, sortDir);
        return sortDir * (a.price - b.price);
      });

      return {
        dataset: 'prices',
        totalMatched: filtered.length,
        items: filtered.slice(0, limit),
      };
    }

    case 'rivens': {
      if (!ctx.inventory?.rivens) {
        return {
          dataset: 'rivens',
          available: false,
          totalCount: 0,
          veiledCount: 0,
          unveiledCount: 0,
          totalMatched: 0,
          rivens: [],
        };
      }
      const rawRivens: readonly Riven[] = ctx.inventory.rivens;

      const rivenCatalog: RivenCatalog = ctx.rivenCatalog ?? { weapons: [], attributes: [] };
      const weaponBySlug = new Map(
        rivenCatalog.weapons.filter(w => w.slug).map(w => [w.slug!, w]),
      );
      const weaponByNameLower = new Map(
        rivenCatalog.weapons.map(w => [w.name.toLowerCase(), w]),
      );
      const attrUnit = new Map(rivenCatalog.attributes.map(a => [a.slug, a.displayUnit ?? '']));
      const catByNameLower = new Map(ctx.catalog.map(c => [c.name.toLowerCase(), c]));

      const enriched = rawRivens.map(r => {
        const weapon =
          (r.weaponSlug ? weaponBySlug.get(r.weaponSlug) : undefined) ??
          (r.weaponName ? weaponByNameLower.get(r.weaponName.toLowerCase()) : undefined);
        const catWeapon =
          (weapon?.id ? catalogById.get(weapon.id) : undefined) ??
          (r.weaponName ? catByNameLower.get(r.weaponName.toLowerCase()) : undefined);
        const weaponZh = cleanZh(catWeapon?.zh);
        const grade = rivenGrade(r, weapon);
        const perfectness = rivenPerfectness(r);
        const letterGrade = rivenLetterGrade(perfectness);

        return {
          id: r.id,
          name: r.name,
          weaponName: r.weaponName ?? weapon?.name ?? null,
          ...(weaponZh ? { weaponZh } : {}),
          weaponSlug: r.weaponSlug ?? weapon?.slug ?? null,
          category: r.category ?? weapon?.category ?? null,
          veiled: r.veiled,
          rank: r.rank,
          maxRank: r.maxRank,
          masteryLevel: r.masteryLevel,
          rerolls: r.rerolls,
          polarity: r.polarity,
          tradeable: r.tradeable,
          blockedReason: r.blockedReason ?? null,
          disposition: typeof weapon?.omegaAtt === 'number' ? round2(weapon.omegaAtt) : null,
          grade,
          gradeZh: gradeLabel[grade],
          perfectness: perfectness !== null ? round2(perfectness * 100) : null,
          letterGrade,
          attributes: r.attributes.map(a => ({
            slug: a.slug,
            name: a.name,
            formatted: formatAttribute(a, attrUnit.get(a.slug) ?? ''),
            positive: a.positive,
            rollQuality: typeof a.rollQuality === 'number' ? round2(a.rollQuality * 100) : null,
          })),
          goodRollsHint: weapon?.goodRolls
            ? {
                mandatorySets: weapon.goodRolls.goodAttrs.map(g => [...g.mandatory]),
                acceptedBadAttrs: [...weapon.goodRolls.acceptedBadAttrs],
              }
            : null,
          challenge: r.challenge
            ? {
                description: r.challenge.description,
                progress: r.challenge.progress,
                required: r.challenge.required,
              }
            : null,
        };
      });

      const veiledCount = enriched.filter(r => r.veiled).length;
      const unveiledCount = enriched.length - veiledCount;

      const filtered = enriched.filter(r => {
        if (input.itemId && r.id !== input.itemId && r.weaponSlug !== input.itemId) return false;
        if (where.veiled !== undefined && r.veiled !== where.veiled) return false;
        if (where.tradeableOnly && !r.tradeable) return false;
        if (normalizedWhereCategory && normalizeCatalogCategory(r.category ?? undefined) !== normalizedWhereCategory) return false;
        if (
          !matchesAnyQuery(
            input.queries,
            r.name,
            r.weaponName,
            r.weaponZh,
            r.weaponSlug,
            r.category,
            ...r.attributes.map(a => a.name),
          )
        ) {
          return false;
        }
        return true;
      });

      const gradeRank: Record<RivenGrade, number> = {
        Perfect: 4,
        Good: 3,
        HasPotential: 2,
        Bad: 1,
        Unknown: 0,
      };
      const sortKey = (input.sortBy ?? 'grade').toLowerCase();
      filtered.sort((a, b) => {
        if (sortKey === 'disposition') return compareNullableNumber(a.disposition, b.disposition, sortDir);
        if (sortKey === 'perfectness') return compareNullableNumber(a.perfectness, b.perfectness, sortDir);
        if (sortKey === 'rerolls') return sortDir * (a.rerolls - b.rerolls);
        if (sortKey === 'mastery') return sortDir * (a.masteryLevel - b.masteryLevel);
        if (sortKey === 'name') return sortDir * (a.weaponName ?? a.name).localeCompare(b.weaponName ?? b.name);
        return (
          sortDir * (gradeRank[a.grade] - gradeRank[b.grade]) ||
          compareNullableNumber(a.perfectness, b.perfectness, sortDir)
        );
      });

      return {
        dataset: 'rivens',
        available: true,
        totalCount: enriched.length,
        veiledCount,
        unveiledCount,
        totalMatched: filtered.length,
        rivens: filtered.slice(0, limit),
      };
    }

    case 'shards': {
      const shardSnap: ShardSnapshot | null = ctx.inventory
        ? {
            complete: Boolean(ctx.inventory.complete),
            missingOwnedGroups: ctx.inventory.missingOwnedGroups
              ? [...ctx.inventory.missingOwnedGroups]
              : null,
            counts: sanitizeCountMap(ctx.inventory.counts),
            favorites: ctx.inventory.favorites ? [...ctx.inventory.favorites] : undefined,
            archonShardFrames: ctx.inventory.archonShardFrames
              ? ctx.inventory.archonShardFrames.map(f => ({
                  itemId: f.itemId,
                  instanceId: f.instanceId,
                  slots: f.slots ? [...f.slots] : null,
                }))
              : null,
          }
        : null;

      const overview = archonOverview(shardSnap);
      const framesEnriched = overview.frames
        .map(frame => {
          const cat = catalogById.get(frame.itemId);
          const zh = cleanZh(cat?.zh);
          const installed = (frame.slots ?? [])
            .filter(s => s.installed)
            .map(s => ({
              color: s.color,
              tau: s.tau,
              effectId: s.effectId,
            }));
          return {
            itemId: frame.itemId,
            name: cat?.name ?? frame.itemId.split('/').at(-1) ?? frame.itemId,
            ...(zh ? { zh } : {}),
            instanceId: frame.instanceId,
            favorite: frame.favorite,
            equipped: frame.equipped,
            tauforged: frame.tauforged,
            shards: installed,
          };
        })
        .filter(f => {
          if (input.itemId && f.itemId !== input.itemId) return false;
          if (where.favoriteOnly && !f.favorite) return false;
          if (!matchesAnyQuery(input.queries, f.name, f.zh, f.itemId)) return false;
          return true;
        });

      framesEnriched.sort(
        (a, b) =>
          (b.equipped ?? -1) - (a.equipped ?? -1) ||
          (b.tauforged ?? -1) - (a.tauforged ?? -1) ||
          a.name.localeCompare(b.name),
      );

      return {
        dataset: 'shards',
        inventoryKnown: invKnown,
        rosterKnown: overview.rosterKnown,
        stela: overview.stela,
        colors: overview.colors.map(c => ({
          key: c.key,
          name: c.name,
          zh: c.zh,
          available: c.available,
          availableTau: c.availableTau,
          equipped: c.equipped,
          equippedTau: c.equippedTau,
        })),
        fusionCapacities: overview.recipes.map(r => ({
          id: r.id,
          kind: r.kind,
          color: shardColors.find(c => c.key === r.color)?.[en ? 'name' : 'zh'] ?? r.color,
          tau: r.tau,
          stelaCost: r.stela,
          capacity: r.capacity,
        })),
        totalFrames: overview.frames.length,
        frames: framesEnriched.slice(0, limit),
      };
    }

    case 'mods': {
      const plannerMods = ctx.plannerMods ?? [];
      if (plannerMods.length === 0) {
        return {
          dataset: 'mods',
          available: false,
          inventoryKnown: false,
          endoBalance: ctx.inventory?.playerProfile?.endo ?? null,
          totalCatalogMods: 0,
          ownedTypes: null,
          maxedTypes: null,
          totalMatched: 0,
          mods: [],
        };
      }

      const rankInv = toModPlannerSnapshot(ctx.inventory)?.upgradeCountsByRank ?? null;
      const loose = ctx.inventory?.looseUnrankedMods ?? null;
      const modInvKnown = rankInv != null;

      const enriched = plannerMods.map(mod => {
        const own = modRankOwnership(rankInv, mod.id, mod.maximumRank);
        const cat = catalogById.get(mod.id);
        const zh = cleanZh(cat?.zh);
        const looseCount =
          loose == null ? null : loose[mod.id] === undefined ? 0 : loose[mod.id];
        return {
          ...mod,
          name: cat?.name ?? mod.id.split('/').at(-1) ?? mod.id,
          zh,
          owned: own.owned,
          highestRank: own.highestRank,
          maxed: own.maxed,
          known: own.known,
          looseUnranked: looseCount,
          favorite: favoriteSet.has(mod.id),
        };
      });

      const visible = visiblePlannerMods(enriched, false);
      const ownedTypes = modInvKnown ? visible.filter(m => (m.owned ?? 0) > 0).length : null;
      const maxedTypes = modInvKnown ? visible.filter(m => (m.maxed ?? 0) > 0).length : null;

      const statusFilter = (where.status ?? '').trim().toLowerCase();
      const filtered = visible.filter(m => {
        if (input.itemId && m.id !== input.itemId) return false;
        if (!matchesAnyQuery(input.queries, m.name, m.zh, m.category, m.id)) return false;
        if (normalizedWhereCategory && normalizeCatalogCategory(m.category) !== normalizedWhereCategory) return false;
        if (where.ownedOnly && !(m.owned !== null && m.owned > 0)) return false;
        if (where.favoriteOnly && !m.favorite) return false;
        if (statusFilter === 'maxed' && !(m.maxed !== null && m.maxed > 0)) return false;
        if (statusFilter === 'unmaxed' && !(m.owned !== null && m.owned > 0 && (m.maxed ?? 0) === 0)) {
          return false;
        }
        if (statusFilter === 'missing' && m.owned !== 0) return false;
        return true;
      });

      const sortKey = (input.sortBy ?? 'owned').toLowerCase();
      filtered.sort((a, b) => {
        if (sortKey === 'duplicates') {
          return compareNullableNumber(a.looseUnranked, b.looseUnranked, sortDir);
        }
        if (sortKey === 'name') return sortDir * a.name.localeCompare(b.name);
        return (
          Number(b.favorite) - Number(a.favorite) ||
          compareNullableNumber(a.owned, b.owned, sortDir) ||
          a.name.localeCompare(b.name)
        );
      });

      return {
        dataset: 'mods',
        available: true,
        inventoryKnown: modInvKnown,
        endoBalance: ctx.inventory?.playerProfile?.endo ?? null,
        totalCatalogMods: visible.length,
        ownedTypes,
        maxedTypes,
        totalMatched: filtered.length,
        mods: filtered.slice(0, limit).map(m => ({
          id: m.id,
          name: m.name,
          ...(m.zh ? { zh: m.zh } : {}),
          category: m.category,
          rarity: m.rarity,
          maximumRank: m.maximumRank,
          owned: m.owned,
          highestRank: m.highestRank,
          maxed: m.maxed,
          looseUnranked: m.looseUnranked,
          favorite: m.favorite,
          topSources: m.sources
            .slice(0, 3)
            .map(s => `${s.location}${s.chance != null ? ` (${s.chance}%)` : ''}`),
        })),
      };
    }

    case 'ledger': {
      const ledgerLimit = clampInt(input.limit, 20, 1, 100);
      const ledger = ctx.ledger;
      if (!ledger) {
        return {
          dataset: 'ledger',
          available: false,
          summary: { revenue: 0, expenses: 0, netFlow: 0, tradeCount: 0 },
          filteredSummary: {
            revenue: 0,
            expenses: 0,
            netFlow: 0,
            tradeCount: 0,
            purchaseCount: 0,
            saleCount: 0,
          },
          topProfitableItems: [],
          totalMatchedTrades: 0,
          recentTrades: [],
        };
      }

      const explicitSinceMs = parseLedgerDateBound(where.since, false);
      const explicitUntilMs = parseLedgerDateBound(where.until, true);
      const daysVal =
        typeof where.days === 'number' && Number.isFinite(where.days) && where.days > 0
          ? Math.min(3650, Math.floor(where.days))
          : undefined;
      const daysSinceMs = daysVal !== undefined ? now - daysVal * DAY_MS : null;
      const effectiveSinceMs =
        explicitSinceMs !== null && daysSinceMs !== null
          ? Math.max(explicitSinceMs, daysSinceMs)
          : explicitSinceMs ?? daysSinceMs;

      const statusSide = (where.status ?? '').trim().toLowerCase();
      const ledgerSortKey = (input.sortBy ?? 'ts').trim().toLowerCase();
      const trades = ledger.data.trades
        .map(t => {
          const cat = catalogById.get(t.itemId);
          const zh = cleanZh(cat?.zh);
          return { ...t, ...(zh ? { zh } : {}) };
        })
        .filter(t => {
          if (input.itemId && t.itemId !== input.itemId) return false;
          if (!matchesAnyQuery(input.queries, t.name, t.zh, t.partner, t.category, t.itemId)) {
            return false;
          }
          if (normalizedWhereCategory && normalizeCatalogCategory(t.category) !== normalizedWhereCategory) return false;
          if ((statusSide === 'sale' || statusSide === 'purchase') && t.side !== statusSide) return false;
          if (effectiveSinceMs !== null || explicitUntilMs !== null) {
            const tsMs = Date.parse(t.ts);
            if (!Number.isFinite(tsMs)) return false;
            if (effectiveSinceMs !== null && tsMs < effectiveSinceMs) return false;
            if (explicitUntilMs !== null && tsMs > explicitUntilMs) return false;
          }
          return true;
        })
        .sort((a, b) => {
          if (ledgerSortKey === 'platinum' || ledgerSortKey === 'price') {
            return sortDir * (a.platinum - b.platinum) || b.ts.localeCompare(a.ts);
          }
          if (ledgerSortKey === 'quantity' || ledgerSortKey === 'qty') {
            return sortDir * (a.quantity - b.quantity) || b.ts.localeCompare(a.ts);
          }
          if (ledgerSortKey === 'name') {
            return sortDir * a.name.localeCompare(b.name) || b.ts.localeCompare(a.ts);
          }
          return sortDir * a.ts.localeCompare(b.ts);
        });

      let filteredRevenue = 0;
      let filteredExpenses = 0;
      let saleCount = 0;
      let purchaseCount = 0;
      const itemAgg = new Map<
        string,
        { itemId: string; name: string; zh?: string; bought: number; sold: number; spent: number; received: number }
      >();
      for (const t of trades) {
        const qty = Number.isFinite(t.quantity) ? t.quantity : 0;
        const plat = Number.isFinite(t.platinum) ? t.platinum : 0;
        let agg = itemAgg.get(t.itemId);
        if (!agg) {
          agg = {
            itemId: t.itemId,
            name: t.name,
            ...(t.zh ? { zh: t.zh } : {}),
            bought: 0,
            sold: 0,
            spent: 0,
            received: 0,
          };
          itemAgg.set(t.itemId, agg);
        }
        if (t.side === 'sale') {
          filteredRevenue += plat;
          saleCount += 1;
          agg.sold += qty;
          agg.received += plat;
        } else {
          filteredExpenses += plat;
          purchaseCount += 1;
          agg.bought += qty;
          agg.spent += plat;
        }
      }

      const hasQueryFilter = (input.queries ?? []).some(q => q.trim().length > 0);
      const hasDateOrSideFilter =
        effectiveSinceMs !== null ||
        explicitUntilMs !== null ||
        Boolean(where.category) ||
        statusSide === 'sale' ||
        statusSide === 'purchase' ||
        Boolean(input.itemId) ||
        hasQueryFilter;

      const topProfitableItems = (
        hasDateOrSideFilter
          ? [...itemAgg.values()].map(it => ({
              ...it,
              netProfit: it.received - it.spent,
            }))
          : ledger.stats.items
              .map(it => {
                const cat = catalogById.get(it.itemId);
                const zh = cleanZh(cat?.zh);
                return {
                  itemId: it.itemId,
                  name: it.name,
                  ...(zh ? { zh } : {}),
                  bought: it.bought,
                  sold: it.sold,
                  spent: it.spent,
                  received: it.received,
                  netProfit: it.received - it.spent,
                };
              })
              .filter(it => matchesAnyQuery(input.queries, it.name, it.zh, it.itemId))
      )
        .sort((a, b) => b.netProfit - a.netProfit || b.received - a.received)
        .slice(0, Math.min(ledgerLimit, 10));

      return {
        dataset: 'ledger',
        available: true,
        summary: {
          revenue: ledger.stats.revenue,
          expenses: ledger.stats.expenses,
          netFlow: ledger.stats.netFlow,
          tradeCount: ledger.stats.count,
        },
        filteredSummary: {
          revenue: filteredRevenue,
          expenses: filteredExpenses,
          netFlow: filteredRevenue - filteredExpenses,
          tradeCount: trades.length,
          purchaseCount,
          saleCount,
          ...(daysVal !== undefined ? { days: daysVal } : {}),
          ...(where.since?.trim() ? { since: where.since.trim() } : {}),
          ...(where.until?.trim() ? { until: where.until.trim() } : {}),
        },
        topProfitableItems,
        totalMatchedTrades: trades.length,
        recentTrades: trades.slice(0, ledgerLimit),
      };
    }

    case 'todos': {
      const listed = manageTodos(ctx, { action: 'list', lang: effectiveLang, now });
      if (!listed.ok) {
        return {
          dataset: 'todos',
          result: {
            action: 'list',
            saved: false,
            totalCount: 0,
            readyNowCount: 0,
            triggeredNowCount: 0,
            waitingCount: 0,
            completedCount: 0,
            items: [],
          },
        };
      }
      const statusFilter = (where.status ?? '').trim().toLowerCase();
      const filteredItems = listed.data.items.filter(entry => {
        if (input.itemId && entry.todo.id !== input.itemId && entry.todo.linkedItemId !== input.itemId) {
          return false;
        }
        if (statusFilter && entry.evaluation.status !== statusFilter) return false;
        if (!matchesAnyQuery(input.queries, entry.todo.title, entry.todo.notes, entry.todo.category)) {
          return false;
        }
        return true;
      });
      return {
        dataset: 'todos',
        result: {
          ...listed.data,
          items: filteredItems.slice(0, limit),
        },
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Primitive 2: run_planner (8 Domains)
// ---------------------------------------------------------------------------

export function runAssistantPlanner(
  ctx: AssistantContext,
  input: RunPlannerInput,
): RunPlannerResult {
  const lang = input.lang ?? ctx.defaultLang ?? 'zh';

  switch (input.domain) {
    case 'farming':
      return {
        domain: 'farming',
        result: planFarming(ctx, {
          itemIds: input.itemIds,
          goals: input.goals?.map(g => ({ itemId: g.itemId, quantity: g.quantity })),
          useFavoritesIfEmpty: input.useFavoritesIfEmpty,
          lang,
          maxRoutes: input.limit ? Math.min(15, input.limit) : undefined,
        }),
      };

    case 'mastery':
      return {
        domain: 'mastery',
        result: analyzeMastery(ctx, {
          mode:
            input.mode === 'ready' || input.mode === 'relics' || input.mode === 'cheapest'
              ? input.mode
              : 'all',
          category: input.category,
          includeForma: input.includeForma,
          limit: input.limit ? Math.min(20, input.limit) : undefined,
          lang,
        }),
      };

    case 'relics':
      return {
        domain: 'relics',
        result: planRelics(ctx, {
          era: input.era,
          vaulted: input.vaulted,
          ownedOnly: input.ownedOnly,
          targetItemId: input.targetItemId,
          targetQuery: input.targetQuery,
          sortBy:
            input.sortBy === 'ducats' ||
            input.sortBy === 'owned' ||
            input.sortBy === 'missing_favorites'
              ? input.sortBy
              : 'platinum',
          limit: input.limit ? Math.min(25, input.limit) : undefined,
          lang,
        }),
      };

    case 'aya_exchange':
      return {
        domain: 'aya_exchange',
        result: planAyaExchange(ctx, {
          era: input.era,
          sortBy: input.sortBy,
          limit: input.limit,
          lang,
          now: input.now,
        }),
      };

    case 'baro_value':
      return {
        domain: 'baro_value',
        result: planBaroValue(ctx, {
          category: input.category,
          sortBy: input.sortBy,
          limit: input.limit,
          lang,
          now: input.now,
        }),
      };

    case 'inventory_value':
      return {
        domain: 'inventory_value',
        result: analyzeInventoryValue(ctx, {
          mode: input.mode === 'sets' || input.mode === 'items' ? input.mode : 'overview',
          category: input.category,
          minPrice: input.minPrice,
          limit: input.limit ? Math.min(30, input.limit) : undefined,
          lang,
        }),
      };

    case 'mining':
      return {
        domain: 'mining',
        result: planMiningSummary(ctx, {
          mode: input.mode,
          limit: input.limit,
          lang,
        }),
      };

    case 'mods_endo':
      return {
        domain: 'mods_endo',
        result: planModsAndEndo(ctx, {
          mode: input.mode,
          itemIds: input.itemIds,
          goals: input.goals,
          useFavoritesIfEmpty: input.useFavoritesIfEmpty,
          keepDuplicates: input.keepDuplicates,
          protectFavorites: input.protectFavorites,
          limit: input.limit,
          lang,
        }),
      };
  }
}
