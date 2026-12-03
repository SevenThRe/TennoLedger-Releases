/**
 * Pure domain model for Ordis real-time Foundry completion reminders.
 * Strictly ignores items that were already finished before app startup,
 * and supports master disable, category filtering, and explicit item whitelist.
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import type { PendingRecipeEntry, PendingRecipeMeta } from './pendingFoundryModel.ts';

export const ORDIS_FOUNDRY_PREFS_KEY = 'tennoledger.ordis-foundry-reminders.v1';
export const ORDIS_FOUNDRY_PREFS_EVENT = 'tennoledger-ordis-foundry-prefs';
export const NATIVE_ORDIS_FOUNDRY_PREFS_EVENT = 'ordis-foundry-prefs-sync';
export const ORDIS_FOUNDRY_PREVIEW_EVENT = 'tennoledger-ordis-foundry-preview';

export const ORDIS_FOUNDRY_CATEGORIES = [
  'warframe',
  'weapon',
  'companion',
  'upgrade',
  'component',
  'misc',
] as const;

export type OrdisFoundryCategory = (typeof ORDIS_FOUNDRY_CATEGORIES)[number];

export type OrdisFoundryFilterMode = 'categories' | 'whitelist';

export type OrdisFoundryPreferences = {
  enabled: boolean;
  mode: OrdisFoundryFilterMode;
  categories: Record<OrdisFoundryCategory, boolean>;
  whitelistIds: string[];
};

export type FoundryCatalogItemLike = {
  id: string;
  name: string;
  zh?: string | null;
  category?: string | null;
  image?: string | null;
  imageUrl?: string | null;
  recipe?: {
    parts?: readonly { itemId: string }[];
  } | null;
};

export type OrdisFoundryReadyNotice = {
  id: string;
  itemId: string;
  itemType: string;
  nameEn: string;
  nameZh: string;
  foundryCategory: OrdisFoundryCategory;
  catalogCategory?: string;
  image?: string;
  imageUrl?: string;
  completedAtMs: number;
};

export type FoundryWatcherState = {
  scope: string;
  hydratedAtMs: number;
  /** Job keys (`itemType@completionMs`) that were already done before startup or already notified. */
  suppressedKeys: ReadonlySet<string>;
  /** Job keys currently observed in-progress (completionMs > last check) so clock ticks catch completion. */
  trackedJobs: ReadonlyMap<string, { itemType: string; completionMs: number }>;
};

const UPGRADE_RE =
  /forma|orokin\s*(catalyst|reactor)|exilus|arcane\s*adapter|gravimag|umbra|aura\s*forma|stance\s*forma|omni\s*forma/i;

export function defaultOrdisFoundryPreferences(): OrdisFoundryPreferences {
  return {
    enabled: true,
    mode: 'categories',
    categories: {
      warframe: true,
      weapon: true,
      companion: true,
      upgrade: true,
      component: true,
      misc: true,
    },
    whitelistIds: [],
  };
}

export function normalizeOrdisFoundryPreferences(
  input: Partial<OrdisFoundryPreferences> | null | undefined,
): OrdisFoundryPreferences {
  const defaults = defaultOrdisFoundryPreferences();
  if (!input || typeof input !== 'object') return defaults;

  const rawCats =
    input.categories && typeof input.categories === 'object' ? input.categories : undefined;
  const categories: Record<OrdisFoundryCategory, boolean> = {
    warframe:
      typeof rawCats?.warframe === 'boolean' ? rawCats.warframe : defaults.categories.warframe,
    weapon: typeof rawCats?.weapon === 'boolean' ? rawCats.weapon : defaults.categories.weapon,
    companion:
      typeof rawCats?.companion === 'boolean' ? rawCats.companion : defaults.categories.companion,
    upgrade: typeof rawCats?.upgrade === 'boolean' ? rawCats.upgrade : defaults.categories.upgrade,
    component:
      typeof rawCats?.component === 'boolean' ? rawCats.component : defaults.categories.component,
    misc: typeof rawCats?.misc === 'boolean' ? rawCats.misc : defaults.categories.misc,
  };

  const seen = new Set<string>();
  const whitelistIds: string[] = [];
  if (Array.isArray(input.whitelistIds)) {
    for (const rawId of input.whitelistIds) {
      if (typeof rawId !== 'string') continue;
      const trimmed = rawId.trim();
      if (!trimmed || trimmed.length > 180 || seen.has(trimmed)) continue;
      seen.add(trimmed);
      whitelistIds.push(trimmed);
      if (whitelistIds.length >= 200) break;
    }
  }

  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : defaults.enabled,
    mode: input.mode === 'whitelist' ? 'whitelist' : 'categories',
    categories,
    whitelistIds,
  };
}

export function parseOrdisFoundryPreferences(
  raw: string | null | undefined,
): OrdisFoundryPreferences {
  if (!raw || typeof raw !== 'string') return defaultOrdisFoundryPreferences();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaultOrdisFoundryPreferences();
    }
    return normalizeOrdisFoundryPreferences(parsed as Partial<OrdisFoundryPreferences>);
  } catch {
    return defaultOrdisFoundryPreferences();
  }
}

export function serializeOrdisFoundryPreferences(prefs: OrdisFoundryPreferences): string {
  return JSON.stringify(normalizeOrdisFoundryPreferences(prefs));
}

export function classifyFoundryCategory(input: {
  itemId: string;
  itemType?: string;
  name?: string;
  catalogCategory?: string | null;
}): OrdisFoundryCategory {
  const cat = (input.catalogCategory ?? '').trim().toLowerCase();
  const combined = `${input.itemId} ${input.itemType ?? ''} ${input.name ?? ''}`;

  if (UPGRADE_RE.test(combined)) {
    return 'upgrade';
  }
  if (cat === 'warframe' || cat === 'archwing' || cat === 'necramech') {
    return 'warframe';
  }
  if (
    cat === 'primary' ||
    cat === 'secondary' ||
    cat === 'melee' ||
    cat === 'archgun' ||
    cat === 'archmelee' ||
    cat === 'sentinelweapon'
  ) {
    return 'weapon';
  }
  if (cat === 'sentinel' || cat === 'pet' || cat === 'companion') {
    return 'companion';
  }
  if (
    cat === 'component' ||
    /(Chassis|Helmet|Neuroptics|Systems|Blueprint)(Component)?$/i.test(input.itemId)
  ) {
    return 'component';
  }
  return 'misc';
}

export function shouldNotifyFoundryItem(
  prefs: OrdisFoundryPreferences,
  itemId: string,
  itemType: string,
  foundryCategory: OrdisFoundryCategory,
): boolean {
  if (!prefs.enabled) return false;
  const whitelisted =
    prefs.whitelistIds.includes(itemId) || prefs.whitelistIds.includes(itemType);
  if (whitelisted) return true;
  if (prefs.mode === 'whitelist') return false;
  return Boolean(prefs.categories[foundryCategory]);
}

function buildBlueprintToOutputMap(
  catalog: readonly FoundryCatalogItemLike[],
  extraMeta?: PendingRecipeMeta,
): Map<string, string> {
  const bpCandidates = new Map<string, Set<string>>();
  const bpSet = new Set(extraMeta?.blueprintIds ?? []);

  for (const item of catalog) {
    const parts = item.recipe?.parts;
    if (!parts?.length) continue;
    for (const part of parts) {
      if (/Blueprint$/i.test(part.itemId) || bpSet.has(part.itemId)) {
        let targets = bpCandidates.get(part.itemId);
        if (!targets) {
          targets = new Set<string>();
          bpCandidates.set(part.itemId, targets);
        }
        targets.add(item.id);
      }
    }
  }

  const out = new Map<string, string>();
  for (const [bpId, targets] of bpCandidates.entries()) {
    if (targets.size === 1) {
      out.set(bpId, targets.values().next().value!);
    }
  }
  if (extraMeta?.pendingRecipeOutputs) {
    for (const [bpId, meta] of Object.entries(extraMeta.pendingRecipeOutputs)) {
      if (!out.has(bpId) && meta?.itemId) {
        out.set(bpId, meta.itemId);
      }
    }
  }
  return out;
}

function fallbackDisplayName(itemId: string): string {
  const tail = itemId.split('/').pop() ?? itemId;
  return tail
    .replace(/Blueprint$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim() || itemId;
}

function makeJobKey(itemType: string, completionMs: number): string {
  // Round to nearest second so minor serializer drift never re-triggers the same build.
  return `${itemType}@${Math.round(completionMs / 1000)}`;
}

export function reconcileFoundryCompletions(params: {
  prevState: FoundryWatcherState | null;
  scope: string;
  entries: readonly PendingRecipeEntry[] | null | undefined;
  catalog: readonly FoundryCatalogItemLike[];
  extraMeta?: PendingRecipeMeta;
  prefs: OrdisFoundryPreferences;
  nowMs: number;
}): {
  nextState: FoundryWatcherState | null;
  completedNotices: OrdisFoundryReadyNotice[];
} {
  const { prevState, scope, entries, catalog, extraMeta, prefs, nowMs } = params;
  const safeScope = scope.trim() || 'default';
  const safeNow = Number.isFinite(nowMs) ? Math.round(nowMs) : 0;

  if (!Array.isArray(entries)) {
    return { nextState: prevState, completedNotices: [] };
  }

  // First observation for this app session / account scope:
  // record ALL pre-existing already-finished items into suppressedKeys and NEVER notify them!
  if (!prevState || prevState.scope !== safeScope) {
    const suppressedKeys = new Set<string>();
    const trackedJobs = new Map<string, { itemType: string; completionMs: number }>();

    for (const entry of entries) {
      if (!entry || typeof entry.itemType !== 'string' || !entry.itemType) continue;
      const parsedMs = entry.completionAt ? Date.parse(entry.completionAt) : Number.NaN;
      if (!Number.isFinite(parsedMs)) continue;
      const key = makeJobKey(entry.itemType, parsedMs);
      if (parsedMs <= safeNow) {
        suppressedKeys.add(key);
      } else {
        trackedJobs.set(key, { itemType: entry.itemType, completionMs: parsedMs });
      }
    }

    return {
      nextState: {
        scope: safeScope,
        hydratedAtMs: safeNow,
        suppressedKeys,
        trackedJobs,
      },
      completedNotices: [],
    };
  }

  const suppressedKeys = new Set(prevState.suppressedKeys);
  const trackedJobs = new Map(prevState.trackedJobs);
  const activeSnapshotKeys = new Set<string>();

  for (const entry of entries) {
    if (!entry || typeof entry.itemType !== 'string' || !entry.itemType) continue;
    const parsedMs = entry.completionAt ? Date.parse(entry.completionAt) : Number.NaN;
    if (!Number.isFinite(parsedMs)) continue;
    const key = makeJobKey(entry.itemType, parsedMs);
    activeSnapshotKeys.add(key);

    if (suppressedKeys.has(key)) continue;

    if (parsedMs > safeNow) {
      trackedJobs.set(key, { itemType: entry.itemType, completionMs: parsedMs });
    } else if (parsedMs > prevState.hydratedAtMs) {
      // Newly started and finished between two snapshots while app was running.
      trackedJobs.set(key, { itemType: entry.itemType, completionMs: parsedMs });
    } else {
      // Finished before app opened (e.g. first snapshot lacked timestamps): suppress forever.
      suppressedKeys.add(key);
    }
  }

  // Drop claimed/cancelled jobs that are no longer in the latest snapshot unless already finished now.
  for (const [key, job] of trackedJobs.entries()) {
    if (!activeSnapshotKeys.has(key) && job.completionMs > safeNow) {
      trackedJobs.delete(key);
    }
  }

  const bpToOutput = buildBlueprintToOutputMap(catalog, extraMeta);
  const catalogById = new Map(catalog.map(item => [item.id, item]));
  const completedNotices: OrdisFoundryReadyNotice[] = [];

  for (const [key, job] of trackedJobs.entries()) {
    if (job.completionMs > safeNow) continue;
    trackedJobs.delete(key);
    if (suppressedKeys.has(key)) continue;
    suppressedKeys.add(key);

    const outputId = bpToOutput.get(job.itemType) ?? job.itemType;
    const catItem = catalogById.get(outputId) ?? catalogById.get(job.itemType);
    const nameEn = catItem?.name?.trim() || fallbackDisplayName(outputId);
    const nameZh = catItem?.zh?.trim() || nameEn;
    const foundryCategory = classifyFoundryCategory({
      itemId: outputId,
      itemType: job.itemType,
      name: nameEn,
      catalogCategory: catItem?.category,
    });

    if (!shouldNotifyFoundryItem(prefs, outputId, job.itemType, foundryCategory)) {
      continue;
    }

    completedNotices.push({
      id: `foundry-${key}`,
      itemId: outputId,
      itemType: job.itemType,
      nameEn,
      nameZh,
      foundryCategory,
      ...(catItem?.category ? { catalogCategory: catItem.category } : {}),
      ...(catItem?.image ? { image: catItem.image } : {}),
      ...(catItem?.imageUrl ? { imageUrl: catItem.imageUrl } : {}),
      completedAtMs: job.completionMs,
    });
  }

  return {
    nextState: {
      scope: safeScope,
      hydratedAtMs: prevState.hydratedAtMs,
      suppressedKeys,
      trackedJobs,
    },
    completedNotices,
  };
}

export function formatFoundryReadyMessage(
  notice: OrdisFoundryReadyNotice,
  en: boolean,
): string {
  const itemName = en ? notice.nameEn : notice.nameZh || notice.nameEn;
  return en
    ? `Operator, "${itemName}" has finished crafting in the Foundry—don't forget to claim it!`
    : `指挥官，「${itemName}」已经锻造完成，不要忘记去领取喔！`;
}
