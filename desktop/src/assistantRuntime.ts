import { invoke } from '@tauri-apps/api/core';
import { native } from './api.ts';
import { createAppCapabilitiesHooks } from './assistant/appHooksRuntime.ts';
import {
  createTauriMarketProvider,
  fetchAssistantMarketSession,
} from './assistantMarketRuntime.ts';
import type { WfmSessionInfo } from './assistantMarketModel.ts';
import { parseMarketPresence } from './marketPresenceModel.ts';
import { marketAutoKey } from './marketPreferencesModel.ts';
import type {
  AssistantCatalogItem,
  AssistantContext,
  AssistantInventorySet,
  AssistantInventorySnapshot,
  AssistantItemDetail,
  AssistantLedgerSnapshot,
  AssistantMarketTradeTarget,
  AssistantNavigateTarget,
  AssistantToolHooks,
  SetMarketStatusResult,
} from './assistantModel.ts';
import { buildFarmCatalog, type FarmCatalogItem } from './farmRoutesModel.ts';
import { inventoryTradeTarget, openInventoryTrade } from './inventoryTrade.ts';
import type { Sources } from './masteryModel.ts';
import type { PlannerMod } from './modPlannerModel.ts';
import type { Relic } from './relicModel.ts';
import type { DemandCatalog } from './resourceDemand.ts';
import type { RivenCatalog, Auction } from './rivenModel.ts';
import type { SyndicateMeta } from './standingModel.ts';
import {
  ROUTINE_PREFS_STORAGE_KEY,
  defaultRoutineAdvisorPreferences,
  parseRoutineAdvisorPreferences,
  type RoutineAdvisorPreferences,
} from './routineModel.ts';
import type { TodoItem } from './todoModel.ts';
import { saveTodos as persistTodos } from './todoRuntime.ts';
import type { LiveCollection } from './useCollectionSnapshot.ts';
import type { VendorItem } from './vendorCatalogModel.ts';
import { isSupportedWikiUrl, validateWikiUrl, type WikiLanguage } from './wiki.ts';
import type { WorldStatus } from './worldModel.ts';

export type AssistantStaticData = {
  catalog: readonly AssistantCatalogItem[];
  officialWikis: Readonly<Record<string, string>>;
  farmCatalog: readonly FarmCatalogItem[];
  itemDetails: Readonly<Record<string, AssistantItemDetail>>;
  relics: readonly Relic[];
  masterySources: Sources | null;
  marketPrices: Readonly<Record<string, number>>;
  tradableSlugs: Readonly<Record<string, string>>;
  inventorySets: readonly AssistantInventorySet[];
  syndicates: readonly SyndicateMeta[];
  plannerMods: readonly PlannerMod[];
  demandCatalog: DemandCatalog | null;
  rivenCatalog: RivenCatalog | null;
  vendorCatalog: readonly VendorItem[];
};

export type LiveCollectionWithUpgrades = LiveCollection & {
  upgradeCountsByRank?: AssistantInventorySnapshot['upgradeCountsByRank'];
  looseUnrankedMods?: AssistantInventorySnapshot['looseUnrankedMods'];
  rivens?: AssistantInventorySnapshot['rivens'];
  pendingEntries?: AssistantInventorySnapshot['pendingEntries'];
  pending?: AssistantInventorySnapshot['pending'];
};

export type LiveMarketPriceRow = {
  slug?: string | null;
  gameRef?: string | null;
  unitPrice?: number | null;
};

type ItemDetailsFile = {
  items?: Record<
    string,
    {
      description?: unknown;
      passive?: unknown;
      abilities?: unknown;
      wiki?: unknown;
      stats?: unknown;
      damageBreakdown?: unknown;
      trigger?: unknown;
      fireModes?: unknown;
      exalted?: unknown;
      drops?: { location: string; chance: number; type?: string; rarity?: string }[];
      components?: unknown;
    }
  >;
};

type PriceRowsFile = {
  rows?: LiveMarketPriceRow[];
};

let cachedStaticData: AssistantStaticData | null = null;
let pendingStaticData: Promise<AssistantStaticData> | null = null;

/**
 * Runtime hook bridge for executing assistant side-effects (opening validated Wiki URLs,
 * toggling favorites, navigating TennoLedger views, and opening Warframe.market trade modals).
 * Kept outside `*Model.ts` to preserve pure-model architectural boundaries.
 */
export function createTauriAssistantHooks(options: {
  accountScope?: string;
  onNavigate?: (target: AssistantNavigateTarget) => void;
  onSaveTodos?: (nextTodos: TodoItem[]) => Promise<void> | void;
} = {}): AssistantToolHooks {
  return {
    async openWikiUrl(url: string): Promise<void> {
      const safeUrl = validateWikiUrl(url);
      if (!safeUrl || !isSupportedWikiUrl(safeUrl)) {
        throw new Error('Refused to open unsupported or untrusted Wiki URL');
      }
      if (native) {
        await invoke('open_wiki', { url: safeUrl });
        return;
      }
      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(safeUrl, '_blank', 'noopener,noreferrer');
        return;
      }
      throw new Error('Browser open is unavailable in this environment');
    },

    async setFavorite(itemId: string, enabled: boolean): Promise<void> {
      if (!native) {
        throw new Error('收藏同步仅在桌面客户端中可用');
      }
      await invoke('set_collection_favorite', {
        id: itemId,
        enabled,
        ...(options.accountScope ? { expectedScope: options.accountScope } : {}),
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('myframe-collection-updated'));
      }
    },

    async navigateApp(target: AssistantNavigateTarget): Promise<void> {
      if (!options.onNavigate) {
        throw new Error('Navigation handler is unavailable');
      }
      options.onNavigate(target);
    },

    async openMarketTrade(target: AssistantMarketTradeTarget): Promise<void> {
      const valid = inventoryTradeTarget(target);
      if (!valid) {
        throw new Error('Invalid Warframe.market trade target');
      }
      if (typeof window === 'undefined') {
        throw new Error('Market trade modal is unavailable in this environment');
      }
      // Dispatch app-level event so main.tsx switches to inventory page when needed and opens trade modal.
      window.dispatchEvent(new CustomEvent('myframe-open-market', { detail: valid }));
      if (!options.onNavigate) {
        openInventoryTrade(valid);
      }
    },

    async saveTodos(nextTodos: TodoItem[]): Promise<void> {
      await persistTodos(options.accountScope, nextTodos);
      await options.onSaveTodos?.(nextTodos);
    },

    market: createTauriMarketProvider(),

    async searchRivenAuctions(params): Promise<Auction[]> {
      if (!native) {
        throw new Error('Warframe.market 紫卡搜索仅在桌面客户端中可用');
      }
      const body: Record<string, unknown> = {
        sort_by: params.sortBy ?? 'price_asc',
      };
      if (params.positiveStats?.length) body.positive_stats = [...params.positiveStats];
      if (params.negativeStats?.length) body.negative_stats = [...params.negativeStats];
      if (params.masteryRankMin !== undefined) body.mastery_rank_min = params.masteryRankMin;
      if (params.masteryRankMax !== undefined) body.mastery_rank_max = params.masteryRankMax;
      if (params.reRollsMin !== undefined) body.re_rolls_min = params.reRollsMin;
      if (params.reRollsMax !== undefined) body.re_rolls_max = params.reRollsMax;
      if (params.polarity) body.polarity = params.polarity;
      if (params.buyoutPolicy) body.buyout_policy = params.buyoutPolicy;

      const res = await invoke<{ data?: unknown }>('market_request', {
        action: 'rivens',
        key: params.weaponSlug,
        platform: params.platform || 'pc',
        token: '',
        body,
      });
      return Array.isArray(res?.data) ? (res.data as Auction[]) : [];
    },

    async getMyAuctions(session: WfmSessionInfo): Promise<Auction[]> {
      if (!native) {
        throw new Error('Warframe.market 紫卡合约仅在桌面客户端中可用');
      }
      if (!session.connected || !session.accountId) {
        throw new Error('尚未登录 Warframe.market 账号');
      }
      if (session.verified !== true) {
        throw new Error('当前 Warframe.market 账号尚未完成游戏内验证');
      }
      const platform = session.platform || 'pc';
      const res = await invoke<{ data?: unknown }>('market_request_scoped', {
        action: 'auctions_mine',
        key: '',
        platform,
        body: {},
        expectedAccount: session.accountId,
        expectedPlatform: platform,
        ...(session.sessionGeneration != null
          ? { expectedGeneration: session.sessionGeneration }
          : {}),
        forceRefresh: true,
      });
      return Array.isArray(res?.data) ? (res.data as Auction[]) : [];
    },

    async setMarketStatus({ status }): Promise<SetMarketStatusResult> {
      if (!native) {
        return {
          available: false,
          authenticated: false,
          verified: false,
          requestedStatus: status,
          applied: false,
          error: 'Warframe.market 在线状态控制仅在桌面客户端中可用',
        };
      }

      const session = await fetchAssistantMarketSession();
      if (!session.connected || !session.accountId) {
        return {
          available: true,
          authenticated: false,
          verified: false,
          needsLogin: true,
          requestedStatus: status,
          applied: false,
          error: '尚未登录 Warframe.market 账号，请先在市场页面登录后再切换状态',
        };
      }
      if (session.verified !== true) {
        return {
          available: true,
          authenticated: true,
          verified: false,
          requestedStatus: status,
          applied: false,
          error: '当前 Warframe.market 账号尚未完成游戏内验证',
        };
      }

      const account = session.accountId;
      const platform = session.platform || 'pc';
      const expectedEpoch = session.sessionGeneration ?? null;

      const checkEpochUnchanged = async (): Promise<boolean> => {
        const fresh = await fetchAssistantMarketSession();
        if (!fresh.connected || fresh.accountId !== account || fresh.platform !== platform) {
          return false;
        }
        if (expectedEpoch !== null && fresh.sessionGeneration !== expectedEpoch) {
          return false;
        }
        return true;
      };

      const callPresence = async (action: string, nextStatus: string | null = null) =>
        parseMarketPresence(
          await invoke('market_presence', {
            action,
            status: nextStatus,
            expectedAccount: account,
            expectedPlatform: platform,
          }),
          account,
          platform,
        );

      let view = await callPresence('state');
      if (!view.ready || !view.authenticated) {
        if (!(await checkEpochUnchanged())) {
          return {
            available: true,
            authenticated: true,
            verified: true,
            requestedStatus: status,
            applied: false,
            error: '市场登录会话已变化，已中止状态切换',
          };
        }
        view = await callPresence('connect');
        for (let i = 0; i < 16 && (!view.ready || !view.authenticated) && !view.error; i++) {
          await new Promise(resolve => setTimeout(resolve, 250));
          if (!(await checkEpochUnchanged())) {
            return {
              available: true,
              authenticated: true,
              verified: true,
              requestedStatus: status,
              applied: false,
              error: '市场登录会话已变化，已中止状态切换',
            };
          }
          view = await callPresence('state');
        }
      }

      if (view.error) {
        return {
          available: true,
          authenticated: true,
          verified: true,
          requestedStatus: status,
          applied: false,
          connected: view.connected,
          ready: view.ready,
          currentStatus: view.status,
          autoMode: view.autoMode,
          error: view.error,
        };
      }

      if (!view.ready || !view.authenticated) {
        return {
          available: true,
          authenticated: true,
          verified: true,
          requestedStatus: status,
          applied: false,
          connected: view.connected,
          ready: view.ready,
          currentStatus: view.status,
          autoMode: view.autoMode,
          error: 'Warframe.market 状态长连接尚未就绪，请稍后重试或打开市场页重连',
        };
      }

      if (!(await checkEpochUnchanged())) {
        return {
          available: true,
          authenticated: true,
          verified: true,
          requestedStatus: status,
          applied: false,
          error: '市场登录会话已变化，已中止状态切换',
        };
      }

      view =
        status === 'auto'
          ? await callPresence('auto', 'true')
          : await callPresence('set', status);
      try {
        localStorage.setItem(marketAutoKey(account, platform), status === 'auto' ? 'true' : 'false');
      } catch {}

      return {
        available: true,
        authenticated: true,
        verified: true,
        requestedStatus: status,
        applied: !view.error,
        currentStatus: view.status,
        autoMode: view.autoMode,
        connected: view.connected,
        ready: view.ready,
        ...(view.error ? { error: view.error } : {}),
      };
    },

    capabilities: createAppCapabilitiesHooks({ accountScope: options.accountScope }),
  };
}

export {
  clearAssistantApiKey,
  clearAssistantProfileKey,
  hasSavedAssistantApiKey,
  listEnvAssistantKeyProfiles,
  listSavedAssistantKeyProfiles,
  migrateLegacyAssistantKey,
  saveAssistantApiKey,
  saveAssistantProfileKey,
} from './assistantKeyProfiles.ts';

async function fetchJsonSafe<T>(url: string): Promise<T | null> {
  if (typeof fetch !== 'function') return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function mergePriceRows(
  target: Record<string, number>,
  rows: readonly LiveMarketPriceRow[] | null | undefined,
): void {
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    if (!row || typeof row.unitPrice !== 'number' || !Number.isFinite(row.unitPrice) || row.unitPrice <= 0) {
      continue;
    }
    if (typeof row.slug === 'string' && row.slug.trim()) {
      target[row.slug.trim().toLowerCase()] = row.unitPrice;
    }
    if (typeof row.gameRef === 'string' && row.gameRef.trim()) {
      target[row.gameRef.trim()] = row.unitPrice;
    }
  }
}

function parseItemDetailEntry(
  raw: NonNullable<ItemDetailsFile['items']>[string],
): AssistantItemDetail {
  const detail: AssistantItemDetail = {};
  if (typeof raw.description === 'string' && raw.description.trim()) {
    detail.description = raw.description.trim();
  }
  if (typeof raw.passive === 'string' && raw.passive.trim()) {
    detail.passive = raw.passive.trim();
  }
  if (typeof raw.wiki === 'string' && raw.wiki.trim()) {
    detail.wiki = raw.wiki.trim();
  }
  if (Array.isArray(raw.abilities) && raw.abilities.length > 0) {
    const abilities = raw.abilities
      .filter(
        (a): a is { name: string; description: string; image?: unknown; energyCost?: unknown } =>
          Boolean(a) &&
          typeof a === 'object' &&
          typeof (a as { name?: unknown }).name === 'string' &&
          typeof (a as { description?: unknown }).description === 'string',
      )
      .map(a => ({
        name: a.name,
        description: a.description,
        ...(typeof a.image === 'string' && a.image.trim() ? { image: a.image.trim() } : {}),
        ...(typeof a.energyCost === 'number' && Number.isFinite(a.energyCost)
          ? { energyCost: a.energyCost }
          : {}),
      }));
    if (abilities.length > 0) detail.abilities = abilities;
  }
  if (raw.stats && typeof raw.stats === 'object' && !Array.isArray(raw.stats)) {
    const stats: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw.stats as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v)) stats[k] = v;
    }
    if (Object.keys(stats).length > 0) detail.stats = stats;
  }
  if (raw.damageBreakdown && typeof raw.damageBreakdown === 'object' && !Array.isArray(raw.damageBreakdown)) {
    const breakdown: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw.damageBreakdown as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) breakdown[k] = v;
    }
    if (Object.keys(breakdown).length > 0) detail.damageBreakdown = breakdown;
  }
  if (typeof raw.trigger === 'string' && raw.trigger.trim()) {
    detail.trigger = raw.trigger.trim();
  }
  if (Array.isArray(raw.fireModes) && raw.fireModes.length > 0) {
    const modes: NonNullable<AssistantItemDetail['fireModes']> extends readonly (infer M)[] ? M[] : never = [];
    for (const rawMode of raw.fireModes) {
      if (!rawMode || typeof rawMode !== 'object') continue;
      const m = rawMode as Record<string, unknown>;
      if (typeof m.name !== 'string' || typeof m.totalDamage !== 'number' || !Number.isFinite(m.totalDamage)) {
        continue;
      }
      const modeBreakdown: Record<string, number> = {};
      if (m.damageBreakdown && typeof m.damageBreakdown === 'object' && !Array.isArray(m.damageBreakdown)) {
        for (const [dk, dv] of Object.entries(m.damageBreakdown as Record<string, unknown>)) {
          if (typeof dv === 'number' && Number.isFinite(dv) && dv > 0) modeBreakdown[dk] = dv;
        }
      }
      modes.push({
        name: m.name,
        ...(typeof m.nameZh === 'string' && m.nameZh.trim() ? { nameZh: m.nameZh.trim() } : {}),
        totalDamage: m.totalDamage,
        damageBreakdown: modeBreakdown,
        ...(typeof m.procChance === 'number' && Number.isFinite(m.procChance) ? { procChance: m.procChance } : {}),
        ...(typeof m.criticalChance === 'number' && Number.isFinite(m.criticalChance) ? { criticalChance: m.criticalChance } : {}),
        ...(typeof m.criticalMultiplier === 'number' && Number.isFinite(m.criticalMultiplier) ? { criticalMultiplier: m.criticalMultiplier } : {}),
        ...(typeof m.burstCount === 'number' && Number.isFinite(m.burstCount) ? { burstCount: m.burstCount } : {}),
        ...(typeof m.multishot === 'number' && Number.isFinite(m.multishot) ? { multishot: m.multishot } : {}),
      });
    }
    if (modes.length > 0) detail.fireModes = modes;
  }
  if (Array.isArray(raw.exalted)) {
    const exalted = raw.exalted.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
    if (exalted.length > 0) detail.exalted = exalted;
  }
  if (Array.isArray(raw.drops) && raw.drops.length > 0) {
    detail.drops = raw.drops;
  }
  if (Array.isArray(raw.components)) {
    const comps = raw.components.filter((c): c is string => typeof c === 'string');
    if (comps.length > 0) detail.components = comps;
  }
  return detail;
}

/**
 * Lazily loads static catalog, item details, drop tables, relics, mastery sources,
 * inventory sets, tradables, static price baselines, mods, and syndicates
 * ONLY when the AI Assistant Drawer is opened for the first time (zero app-startup impact).
 */
export function loadAssistantStaticData(): Promise<AssistantStaticData> {
  if (cachedStaticData) return Promise.resolve(cachedStaticData);
  if (!pendingStaticData) {
    pendingStaticData = Promise.all([
      fetchJsonSafe<{ items?: AssistantCatalogItem[] }>('/catalog.json'),
      fetchJsonSafe<ItemDetailsFile>('/item-details.json'),
      fetchJsonSafe<DemandCatalog & { items?: AssistantCatalogItem[] }>('/resource-index.json'),
      fetchJsonSafe<{ items?: Relic[] }>('/relic-catalog.json'),
      fetchJsonSafe<{ items?: PlannerMod[] }>('/mod-planner-index.json'),
      fetchJsonSafe<{ items?: SyndicateMeta[] }>('/syndicate-catalog.json'),
      fetchJsonSafe<Sources>('/mastery-sources.json'),
      fetchJsonSafe<{ sets?: AssistantInventorySet[] }>('/inventory-sets.json'),
      fetchJsonSafe<Record<string, string>>('/inventory-tradables.json'),
      fetchJsonSafe<PriceRowsFile>('/wm-prices.json'),
      fetchJsonSafe<RivenCatalog>('/riven-catalog.json'),
      fetchJsonSafe<{ items?: VendorItem[] }>('/vendor-catalog.json'),
    ])
      .then(
        ([
          catalogJson,
          detailsJson,
          resourceIndex,
          relicsJson,
          modsJson,
          syndicatesJson,
          masterySourcesJson,
          inventorySetsJson,
          tradablesJson,
          wmPricesJson,
          rivenCatalogJson,
          vendorCatalogJson,
        ]) => {
          const mergedMap = new Map<string, AssistantCatalogItem>();
          for (const item of catalogJson?.items ?? []) {
            if (item && typeof item.id === 'string') {
              mergedMap.set(item.id, item);
            }
          }
          for (const item of resourceIndex?.items ?? []) {
            if (item && typeof item.id === 'string' && !mergedMap.has(item.id)) {
              mergedMap.set(item.id, item);
            }
          }
          const catalog = [...mergedMap.values()];

          const officialWikis: Record<string, string> = {};
          const itemDetails: Record<string, AssistantItemDetail> = {};
          const itemDetailsForFarm: Record<
            string,
            { drops?: { location: string; chance: number; type?: string }[] }
          > = {};

          if (detailsJson?.items && typeof detailsJson.items === 'object') {
            for (const [id, entry] of Object.entries(detailsJson.items)) {
              if (!entry || typeof entry !== 'object') continue;
              const parsed = parseItemDetailEntry(entry);
              itemDetails[id] = parsed;
              if (parsed.wiki) {
                officialWikis[id] = parsed.wiki;
              }
              if (Array.isArray(entry.drops) && entry.drops.length > 0) {
                itemDetailsForFarm[id] = { drops: entry.drops };
              }
            }
          }

          const relics = Array.isArray(relicsJson?.items) ? relicsJson.items : [];
          const farmCatalog = buildFarmCatalog({
            mods: Array.isArray(modsJson?.items) ? modsJson.items : [],
            items: catalog.map(item => ({
              id: item.id,
              name: item.name,
              zh: item.zh,
              category: item.category ?? '',
            })),
            itemDetails: itemDetailsForFarm,
            resourceDropSources: resourceIndex?.dropSources,
            relics,
          });

          const syndicates = Array.isArray(syndicatesJson?.items) ? syndicatesJson.items : [];
          const masterySources: Sources | null =
            masterySourcesJson &&
            typeof masterySourcesJson === 'object' &&
            masterySourcesJson.items &&
            typeof masterySourcesJson.items === 'object'
              ? {
                  items: masterySourcesJson.items,
                  marketSlugs:
                    masterySourcesJson.marketSlugs && typeof masterySourcesJson.marketSlugs === 'object'
                      ? masterySourcesJson.marketSlugs
                      : {},
                }
              : null;

          const tradableSlugs: Record<string, string> = {};
          if (masterySources?.marketSlugs) {
            for (const [id, slug] of Object.entries(masterySources.marketSlugs)) {
              if (typeof slug === 'string' && slug.trim()) {
                tradableSlugs[id] = slug.trim().toLowerCase();
              }
            }
          }
          if (tradablesJson && typeof tradablesJson === 'object' && !Array.isArray(tradablesJson)) {
            for (const [id, slug] of Object.entries(tradablesJson)) {
              if (typeof slug === 'string' && slug.trim()) {
                tradableSlugs[id] = slug.trim().toLowerCase();
              }
            }
          }

          const marketPrices: Record<string, number> = {};
          mergePriceRows(marketPrices, wmPricesJson?.rows);

          const inventorySets = Array.isArray(inventorySetsJson?.sets) ? inventorySetsJson.sets : [];
          const plannerMods = Array.isArray(modsJson?.items) ? modsJson.items : [];
          const demandCatalog: DemandCatalog | null =
            resourceIndex &&
            typeof resourceIndex === 'object' &&
            Array.isArray(resourceIndex.ids) &&
            Array.isArray(resourceIndex.blueprintIds) &&
            Array.isArray(resourceIndex.goalIds) &&
            resourceIndex.recipes &&
            typeof resourceIndex.recipes === 'object'
              ? {
                  descriptionsZh: resourceIndex.descriptionsZh,
                  dropSources: resourceIndex.dropSources,
                  ids: resourceIndex.ids,
                  resourceIds: resourceIndex.resourceIds,
                  blueprintIds: resourceIndex.blueprintIds,
                  goalIds: resourceIndex.goalIds,
                  recipes: resourceIndex.recipes,
                  pendingRecipeOutputs: resourceIndex.pendingRecipeOutputs,
                }
              : null;
          const rivenCatalog: RivenCatalog | null =
            rivenCatalogJson &&
            typeof rivenCatalogJson === 'object' &&
            Array.isArray(rivenCatalogJson.weapons) &&
            Array.isArray(rivenCatalogJson.attributes)
              ? rivenCatalogJson
              : null;
          const vendorCatalog = Array.isArray(vendorCatalogJson?.items) ? vendorCatalogJson.items : [];

          const data: AssistantStaticData = {
            catalog,
            officialWikis,
            farmCatalog,
            itemDetails,
            relics,
            masterySources,
            marketPrices,
            tradableSlugs,
            inventorySets,
            syndicates,
            plannerMods,
            demandCatalog,
            rivenCatalog,
            vendorCatalog,
          };
          if (catalog.length > 0) {
            cachedStaticData = data;
          } else {
            pendingStaticData = null;
          }
          return data;
        },
      )
      .catch(err => {
        pendingStaticData = null;
        throw err;
      });
  }
  return pendingStaticData;
}

export function resetAssistantStaticDataCache(): void {
  cachedStaticData = null;
  pendingStaticData = null;
}

export function buildLiveAssistantContext(
  staticData: AssistantStaticData,
  snapshot: LiveCollectionWithUpgrades | null,
  worldStatus: WorldStatus | null,
  defaultLang: WikiLanguage,
  liveMarketRows?: readonly LiveMarketPriceRow[] | null,
  todos?: readonly TodoItem[],
  ledger?: AssistantLedgerSnapshot | null,
): AssistantContext {
  const inventory: AssistantInventorySnapshot | null = snapshot
    ? {
        complete: snapshot.complete,
        missingOwnedGroups: snapshot.missingOwnedGroups ?? undefined,
        counts: snapshot.counts,
        pending: snapshot.pendingRecipes ?? undefined,
        pendingEntries: snapshot.pendingRecipeEntries ?? undefined,
        vendors: snapshot.vendors ?? undefined,
        upgradeCountsByRank: snapshot.upgradeCountsByRank ?? undefined,
        looseUnrankedMods: snapshot.looseUnrankedMods ?? undefined,
        unrankedEquipmentCounts: snapshot.unrankedEquipmentCounts ?? undefined,
        favorites: snapshot.favorites,
        ranks: snapshot.ranks,
        helminth: snapshot.helminth,
        incarnonInstalled: snapshot.incarnon,
        archonShardFrames: snapshot.archonShardFrames ?? undefined,
        rivens: snapshot.rivens ?? undefined,
        masteryRank: snapshot.masteryRank ?? null,
        credits: snapshot.credits ?? null,
        playerProfile: snapshot.playerProfile ?? null,
        masteryAccount: snapshot.masteryAccount ?? null,
        activity: snapshot.activity ?? null,
      }
    : null;

  let routinePrefs: RoutineAdvisorPreferences = defaultRoutineAdvisorPreferences();
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ROUTINE_PREFS_STORAGE_KEY) : null;
    if (raw) routinePrefs = parseRoutineAdvisorPreferences(JSON.parse(raw));
  } catch {
    // ignore storage errors
  }

  let mergedPrices: Readonly<Record<string, number>> = staticData.marketPrices;
  if (Array.isArray(liveMarketRows) && liveMarketRows.length > 0) {
    const nextPrices: Record<string, number> = { ...staticData.marketPrices };
    mergePriceRows(nextPrices, liveMarketRows);
    mergedPrices = nextPrices;
  }

  return {
    catalog: staticData.catalog,
    officialWikis: staticData.officialWikis,
    farmCatalog: staticData.farmCatalog,
    itemDetails: staticData.itemDetails,
    relics: staticData.relics,
    masterySources: staticData.masterySources,
    marketPrices: mergedPrices,
    tradableSlugs: staticData.tradableSlugs,
    inventorySets: staticData.inventorySets,
    plannerMods: staticData.plannerMods,
    demandCatalog: staticData.demandCatalog,
    rivenCatalog: staticData.rivenCatalog,
    vendorCatalog: staticData.vendorCatalog,
    inventory,
    world: worldStatus,
    standing: snapshot?.standing ?? null,
    syndicates: staticData.syndicates,
    routinePrefs,
    ...(todos ? { todos } : {}),
    ...(ledger !== undefined ? { ledger } : {}),
    defaultLang,
  };
}
