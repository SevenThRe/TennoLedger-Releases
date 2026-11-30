import { invoke } from '@tauri-apps/api/core';
import { native } from './api.ts';
import type {
  AssistantCatalogItem,
  AssistantContext,
  AssistantInventorySnapshot,
  AssistantToolHooks,
} from './assistantModel.ts';
import { buildFarmCatalog, type FarmCatalogItem } from './farmRoutesModel.ts';
import type { PlannerMod } from './modPlannerModel.ts';
import type { Relic } from './relicModel.ts';
import type { DemandCatalog } from './resourceDemand.ts';
import type { SyndicateMeta } from './standingModel.ts';
import type { LiveCollection } from './useCollectionSnapshot.ts';
import { isSupportedWikiUrl, validateWikiUrl, type WikiLanguage } from './wiki.ts';
import type { WorldStatus } from './worldModel.ts';

export type AssistantStaticData = {
  catalog: readonly AssistantCatalogItem[];
  officialWikis: Readonly<Record<string, string>>;
  farmCatalog: readonly FarmCatalogItem[];
  syndicates: readonly SyndicateMeta[];
};

export type LiveCollectionWithUpgrades = LiveCollection & {
  upgradeCountsByRank?: AssistantInventorySnapshot['upgradeCountsByRank'];
};

type ItemDetailsFile = {
  items?: Record<
    string,
    {
      wiki?: unknown;
      drops?: { location: string; chance: number; type?: string }[];
    }
  >;
};

let cachedStaticData: AssistantStaticData | null = null;
let pendingStaticData: Promise<AssistantStaticData> | null = null;

/**
 * Runtime hook bridge for executing assistant side-effects (opening validated Wiki URLs).
 * Kept outside `*Model.ts` to preserve pure-model architectural boundaries.
 */
export function createTauriAssistantHooks(): AssistantToolHooks {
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
  };
}

export async function saveAssistantApiKey(key: string): Promise<void> {
  if (!native) {
    throw new Error('安全密钥存储仅在桌面客户端中可用（浏览器预览可直接临时填入当前会话使用）');
  }
  await invoke('assistant_save_api_key', { key });
}

export async function hasSavedAssistantApiKey(): Promise<boolean> {
  if (!native) return false;
  return invoke<boolean>('assistant_has_api_key');
}

export async function clearAssistantApiKey(): Promise<void> {
  if (!native) return;
  await invoke('assistant_clear_api_key');
}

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

/**
 * Lazily loads static catalog, item details, drop tables, relics, mods, and syndicates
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
    ])
      .then(([catalogJson, detailsJson, resourceIndex, relicsJson, modsJson, syndicatesJson]) => {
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
        const itemDetailsForFarm: Record<
          string,
          { drops?: { location: string; chance: number; type?: string }[] }
        > = {};

        if (detailsJson?.items && typeof detailsJson.items === 'object') {
          for (const [id, entry] of Object.entries(detailsJson.items)) {
            if (!entry || typeof entry !== 'object') continue;
            if (typeof entry.wiki === 'string' && entry.wiki.trim()) {
              officialWikis[id] = entry.wiki.trim();
            }
            if (Array.isArray(entry.drops) && entry.drops.length > 0) {
              itemDetailsForFarm[id] = { drops: entry.drops };
            }
          }
        }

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
          relics: Array.isArray(relicsJson?.items) ? relicsJson.items : [],
        });

        const syndicates = Array.isArray(syndicatesJson?.items) ? syndicatesJson.items : [];

        const data: AssistantStaticData = {
          catalog,
          officialWikis,
          farmCatalog,
          syndicates,
        };
        if (catalog.length > 0) {
          cachedStaticData = data;
        } else {
          pendingStaticData = null;
        }
        return data;
      })
      .catch(err => {
        pendingStaticData = null;
        throw err;
      });
  }
  return pendingStaticData;
}

export function buildLiveAssistantContext(
  staticData: AssistantStaticData,
  snapshot: LiveCollectionWithUpgrades | null,
  worldStatus: WorldStatus | null,
  defaultLang: WikiLanguage,
): AssistantContext {
  const inventory: AssistantInventorySnapshot | null = snapshot
    ? {
        complete: snapshot.complete,
        counts: snapshot.counts,
        pending: snapshot.pendingRecipes ?? undefined,
        upgradeCountsByRank: snapshot.upgradeCountsByRank ?? undefined,
        favorites: snapshot.favorites,
        ranks: snapshot.ranks,
        helminth: snapshot.helminth,
        incarnonInstalled: snapshot.incarnon,
      }
    : null;

  return {
    catalog: staticData.catalog,
    officialWikis: staticData.officialWikis,
    farmCatalog: staticData.farmCatalog,
    inventory,
    world: worldStatus,
    standing: snapshot?.standing ?? null,
    syndicates: staticData.syndicates,
    defaultLang,
  };
}
