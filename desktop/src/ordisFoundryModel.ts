/**
 * Pure domain model for Ordis real-time Foundry completion reminders.
 * Strictly ignores items that were already finished before app startup,
 * and supports master disable, category filtering, and explicit item whitelist.
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import {
  parseCompanionAppearance,
  type OrdisAppearance,
} from './companionPetRegistryModel.ts';
import { craftingNames } from './itemNames.ts';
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

export const GENERIC_BLUEPRINT_ARTWORK = '/reference/artwork/7103cbbb3146baadbd3ca506.png';

export type FoundryOfficialNameEntry = {
  en: string;
  zh: string;
};

export type FoundryItemMeta = {
  en?: string;
  zh?: string;
  image?: string;
  imageUrl?: string;
};

export type FoundryExtraMeta =
  | (NonNullable<PendingRecipeMeta> & {
      items?: readonly FoundryCatalogItemLike[];
      foundryItems?: Readonly<Record<string, FoundryItemMeta>>;
    })
  | null
  | undefined;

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
  displayParts?: readonly { itemId: string }[];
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
  /\bforma(?:blueprint)?\b|orokin\s*(catalyst|reactor)|exilus|arcane\s*adapter|gravimag|umbra\s*forma|aura\s*forma|stance\s*forma|omni\s*forma/i;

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

  if (cat === 'warframe' || cat === 'archwing' || cat === 'necramech') {
    return 'warframe';
  }
  if (
    cat === 'primary' ||
    cat === 'secondary' ||
    cat === 'melee' ||
    cat === 'amp' ||
    cat === 'archgun' ||
    cat === 'archmelee' ||
    cat === 'sentinelweapon'
  ) {
    return 'weapon';
  }
  if (cat === 'sentinel' || cat === 'pet' || cat === 'companion') {
    return 'companion';
  }
  if (UPGRADE_RE.test(combined)) {
    return 'upgrade';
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

function canonicalLotusId(id: string): string {
  return id.replace(/^\/Lotus\/StoreItems\//, '/Lotus/');
}

export function buildFoundryOfficialNameMap(
  rows: readonly (readonly [string, string, string])[],
): Map<string, FoundryOfficialNameEntry> {
  const out = new Map<string, FoundryOfficialNameEntry>();
  for (const [id, en, zh] of rows) {
    if (typeof id !== 'string' || !id) continue;
    const entry = { en: (en ?? '').trim(), zh: (zh ?? '').trim() };
    const canon = canonicalLotusId(id);
    if (!out.has(canon)) out.set(canon, entry);
    if (canon !== id && !out.has(id)) out.set(id, entry);
  }
  return out;
}

const GENERIC_BLUEPRINT_RE = /^(?:blueprint|蓝图|设计图)$/i;
const BARE_GENERIC_PART_RE =
  /^(?:Blueprint|Chassis|Neuroptics|Systems|Barrel|Barrels|Receiver|Receivers|Stock|Stocks|Blade|Blades|Handle|Hilt|Guard|Disc|Chain|Carapace|Cerebrum|Link|String|Grip|Upper\s*Limb|Lower\s*Limb|Limbs|Ornament|Pouch|Stars|Boot|Gauntlet|Head|Parts|蓝图|设计图|机体|头部神经光元|系统|枪管|枪机|枪托|刀刃|爪刃|握柄|护手|圆盘|链条|外壳|头部|连接器|弓弦|握把|上弓臂|下弓臂|弓臂|饰物|袋|镖星|靴|拳套|部件)$/i;

function isGenericBlueprintLabel(val: string | null | undefined): boolean {
  const trimmed = (val ?? '').trim();
  return !trimmed || GENERIC_BLUEPRINT_RE.test(trimmed);
}

function isBareGenericPartLabel(val: string | null | undefined): boolean {
  const trimmed = (val ?? '').trim();
  return !trimmed || BARE_GENERIC_PART_RE.test(trimmed);
}

function lookupOfficialName(
  officialNames: ReadonlyMap<string, FoundryOfficialNameEntry> | undefined,
  outputId: string,
  jobItemType: string,
): FoundryOfficialNameEntry | undefined {
  if (!officialNames || officialNames.size === 0) return undefined;
  const canonOut = canonicalLotusId(outputId);
  const canonJob = canonicalLotusId(jobItemType);
  const candidates = [
    outputId,
    canonOut,
    jobItemType,
    canonJob,
    canonOut.replace(/Blueprint$/i, ''),
    canonJob.replace(/Blueprint$/i, ''),
  ];
  let fallback: FoundryOfficialNameEntry | undefined;
  for (const key of candidates) {
    if (!key) continue;
    const hit = officialNames.get(key);
    if (!hit) continue;
    if (!isGenericBlueprintLabel(hit.en) || !isGenericBlueprintLabel(hit.zh)) {
      return hit;
    }
    if (!fallback) fallback = hit;
  }
  return fallback;
}

function lookupFoundryItemMeta(
  foundryItems: Readonly<Record<string, FoundryItemMeta>> | undefined,
  outputId: string,
  jobItemType: string,
): FoundryItemMeta | undefined {
  if (!foundryItems) return undefined;
  const canonOut = canonicalLotusId(outputId);
  const canonJob = canonicalLotusId(jobItemType);
  const candidates = [
    outputId,
    canonOut,
    jobItemType,
    canonJob,
    canonOut.replace(/Blueprint$/i, ''),
    canonJob.replace(/Blueprint$/i, ''),
  ];
  for (const key of candidates) {
    if (!key) continue;
    const hit = foundryItems[key];
    if (hit) return hit;
  }
  return undefined;
}

function fallbackDisplayName(itemId: string): string {
  const tail = itemId.split('/').pop() ?? itemId;
  const stripped = tail
    .replace(/Blueprint$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
  if (stripped && !isGenericBlueprintLabel(stripped)) {
    return stripped;
  }
  return tail || itemId;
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
  extraMeta?: FoundryExtraMeta;
  officialNames?: ReadonlyMap<string, FoundryOfficialNameEntry>;
  prefs: OrdisFoundryPreferences;
  nowMs: number;
}): {
  nextState: FoundryWatcherState | null;
  completedNotices: OrdisFoundryReadyNotice[];
} {
  const { prevState, scope, entries, catalog, extraMeta, officialNames, prefs, nowMs } = params;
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
  const extraItemsById = new Map<string, FoundryCatalogItemLike>();
  if (Array.isArray(extraMeta?.items)) {
    for (const item of extraMeta.items) {
      if (!item?.id) continue;
      extraItemsById.set(item.id, item);
      const canon = canonicalLotusId(item.id);
      if (canon !== item.id && !extraItemsById.has(canon)) {
        extraItemsById.set(canon, item);
      }
    }
  }
  const namingMap = new Map(
    catalog.map(item => [
      item.id,
      {
        id: item.id,
        name: item.name,
        ...(item.zh ? { zh: item.zh } : {}),
        ...(item.recipe?.parts ? { recipe: { parts: [...item.recipe.parts] } } : {}),
        ...(item.displayParts ? { displayParts: [...item.displayParts] } : {}),
      },
    ]),
  );
  const qualifyEn = craftingNames(namingMap, true);
  const qualifyZh = craftingNames(namingMap, false);
  const completedNotices: OrdisFoundryReadyNotice[] = [];

  for (const [key, job] of trackedJobs.entries()) {
    if (job.completionMs > safeNow) continue;
    trackedJobs.delete(key);
    if (suppressedKeys.has(key)) continue;
    suppressedKeys.add(key);

    const outputId = bpToOutput.get(job.itemType) ?? job.itemType;
    const catOutput = catalogById.get(outputId);
    const catItem = catOutput ?? catalogById.get(job.itemType);
    const extraItem =
      extraItemsById.get(outputId) ??
      extraItemsById.get(canonicalLotusId(outputId)) ??
      extraItemsById.get(job.itemType);
    const foundryMeta = lookupFoundryItemMeta(extraMeta?.foundryItems, outputId, job.itemType);
    const official = lookupOfficialName(officialNames, outputId, job.itemType);

    let nameEn = '';
    if (catOutput && !isGenericBlueprintLabel(catOutput.name)) {
      const qEn = qualifyEn(outputId);
      if (isBareGenericPartLabel(qEn) && official?.en && !isGenericBlueprintLabel(official.en)) {
        nameEn = official.en;
      } else {
        nameEn = qEn;
      }
    } else if (foundryMeta?.en && !isGenericBlueprintLabel(foundryMeta.en)) {
      nameEn = foundryMeta.en;
    } else if (official?.en && !isGenericBlueprintLabel(official.en)) {
      nameEn = official.en;
    } else if (extraItem?.name?.trim() && !isGenericBlueprintLabel(extraItem.name)) {
      nameEn = extraItem.name.trim();
    } else if (catItem?.name?.trim() && !isGenericBlueprintLabel(catItem.name)) {
      nameEn = qualifyEn(catItem.id);
    } else {
      nameEn = fallbackDisplayName(outputId);
    }

    const qZh = catOutput ? qualifyZh(outputId) : '';
    const bestOfficialZh =
      (official?.zh && !isGenericBlueprintLabel(official.zh) ? official.zh : '') ||
      (foundryMeta?.zh && !isGenericBlueprintLabel(foundryMeta.zh) ? foundryMeta.zh : '');
    const preferOfficialZh =
      Boolean(bestOfficialZh) &&
      (!catOutput ||
        isGenericBlueprintLabel(catOutput.name) ||
        isBareGenericPartLabel(qZh) ||
        qZh === catOutput.name ||
        !catOutput.zh?.trim());

    let nameZh = '';
    if (preferOfficialZh && bestOfficialZh) {
      nameZh = bestOfficialZh;
    } else if (catOutput && qZh && !isGenericBlueprintLabel(qZh)) {
      nameZh = qZh;
    } else if (bestOfficialZh) {
      nameZh = bestOfficialZh;
    } else if (extraItem?.zh?.trim() && !isGenericBlueprintLabel(extraItem.zh)) {
      nameZh = extraItem.zh.trim();
    } else if (catItem?.zh?.trim() && !isGenericBlueprintLabel(catItem.zh)) {
      nameZh = qualifyZh(catItem.id);
    } else {
      nameZh = nameEn;
    }

    const foundryCategory = classifyFoundryCategory({
      itemId: outputId,
      itemType: job.itemType,
      name: nameEn,
      catalogCategory: catItem?.category ?? extraItem?.category,
    });

    if (!shouldNotifyFoundryItem(prefs, outputId, job.itemType, foundryCategory)) {
      continue;
    }

    const catImg = catItem?.image?.trim() || '';
    const resolvedImage =
      (catImg && catImg !== GENERIC_BLUEPRINT_ARTWORK ? catImg : '') ||
      foundryMeta?.image?.trim() ||
      extraItem?.image?.trim() ||
      catImg;
    const resolvedImageUrl =
      (catImg && catImg !== GENERIC_BLUEPRINT_ARTWORK ? catItem?.imageUrl?.trim() : '') ||
      foundryMeta?.imageUrl?.trim() ||
      extraItem?.imageUrl?.trim() ||
      catItem?.imageUrl?.trim() ||
      '';

    completedNotices.push({
      id: `foundry-${key}`,
      itemId: outputId,
      itemType: job.itemType,
      nameEn,
      nameZh,
      foundryCategory,
      ...(catItem?.category
        ? { catalogCategory: catItem.category }
        : extraItem?.category
          ? { catalogCategory: extraItem.category }
          : {}),
      ...(resolvedImage ? { image: resolvedImage } : {}),
      ...(resolvedImageUrl ? { imageUrl: resolvedImageUrl } : {}),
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

export type FoundryPreviewSelection = {
  items: OrdisFoundryReadyNotice[];
  totalCount: number;
  overflowCount: number;
};

export type FoundryCardFanPose = {
  tx: number;
  ty: number;
  rotDeg: number;
  scale: number;
  zIndex: number;
  hoverTx: number;
  hoverTy: number;
  hoverRotDeg: number;
};

function hasNonGenericFoundryArtwork(notice: OrdisFoundryReadyNotice): boolean {
  const img = notice.image?.trim();
  if (img && img !== GENERIC_BLUEPRINT_ARTWORK) return true;
  const url = notice.imageUrl?.trim();
  return Boolean(url && url !== GENERIC_BLUEPRINT_ARTWORK);
}

export function selectPrimaryFoundryNotice(
  notices: readonly OrdisFoundryReadyNotice[],
): OrdisFoundryReadyNotice {
  return (
    notices.find(n => {
      const img = n.image?.trim();
      return Boolean(img) && img !== GENERIC_BLUEPRINT_ARTWORK;
    }) ?? notices[0]
  );
}

export function selectFoundryPreviewNotices(
  notices: readonly OrdisFoundryReadyNotice[],
  maxCount = 3,
): FoundryPreviewSelection {
  if (notices.length === 0) {
    return { items: [], totalCount: 0, overflowCount: 0 };
  }

  const limit = Number.isFinite(maxCount) ? Math.min(3, Math.max(1, Math.floor(maxCount))) : 3;
  const uniqueByKey = new Map<string, OrdisFoundryReadyNotice>();

  for (let i = 0; i < notices.length; i += 1) {
    const notice = notices[i];
    const key = notice.itemId.trim() || notice.id || `notice-${i}`;
    const existing = uniqueByKey.get(key);
    if (!existing) {
      uniqueByKey.set(key, notice);
    } else if (!hasNonGenericFoundryArtwork(existing) && hasNonGenericFoundryArtwork(notice)) {
      uniqueByKey.set(key, notice);
    }
  }

  const withArtwork: OrdisFoundryReadyNotice[] = [];
  const fallback: OrdisFoundryReadyNotice[] = [];
  for (const notice of uniqueByKey.values()) {
    if (hasNonGenericFoundryArtwork(notice)) {
      withArtwork.push(notice);
    } else {
      fallback.push(notice);
    }
  }

  const items = [...withArtwork, ...fallback].slice(0, limit);
  return {
    items,
    totalCount: notices.length,
    overflowCount: Math.max(0, notices.length - items.length),
  };
}

export function computeFoundryCardFan(count: number): FoundryCardFanPose[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const clamped = Math.floor(count);
  if (clamped === 1) {
    return [
      {
        tx: 0,
        ty: 0,
        rotDeg: 0,
        scale: 1,
        zIndex: 1,
        hoverTx: 0,
        hoverTy: 0,
        hoverRotDeg: 0,
      },
    ];
  }
  if (clamped === 2) {
    return [
      {
        tx: -9,
        ty: 2,
        rotDeg: -10,
        scale: 0.88,
        zIndex: 1,
        hoverTx: -12,
        hoverTy: 2,
        hoverRotDeg: -13,
      },
      {
        tx: 8,
        ty: -1,
        rotDeg: 7,
        scale: 0.94,
        zIndex: 2,
        hoverTx: 11,
        hoverTy: -2,
        hoverRotDeg: 10,
      },
    ];
  }
  return [
    {
      tx: 0,
      ty: -2,
      rotDeg: 0,
      scale: 0.92,
      zIndex: 3,
      hoverTx: 0,
      hoverTy: -4,
      hoverRotDeg: 0,
    },
    {
      tx: -14,
      ty: 4,
      rotDeg: -14,
      scale: 0.82,
      zIndex: 1,
      hoverTx: -18,
      hoverTy: 5,
      hoverRotDeg: -18,
    },
    {
      tx: 14,
      ty: 4,
      rotDeg: 14,
      scale: 0.82,
      zIndex: 2,
      hoverTx: 18,
      hoverTy: 5,
      hoverRotDeg: 18,
    },
  ];
}

function pickFoundryVariant<T>(variants: readonly T[], seed?: number): T {
  if (seed === undefined || !Number.isFinite(seed)) {
    return variants[0];
  }
  const idx = ((Math.trunc(seed) % variants.length) + variants.length) % variants.length;
  return variants[idx];
}

export function formatFoundryReadyMessage(
  notice: OrdisFoundryReadyNotice,
  en: boolean,
  appearance?: OrdisAppearance,
  seed = 0,
): string {
  const itemName = en ? notice.nameEn : notice.nameZh || notice.nameEn;
  const effective = appearance !== undefined ? parseCompanionAppearance(appearance) : 'sentinel';
  if (effective === 'daklo') {
    return en
      ? `"${itemName}" has concluded fabrication in the Foundry, Tenno—ready for archival inspection and claim.`
      : `「${itemName}」已于铸造厂竣工，腾诺，烦请移步核验领取。`;
  }
  if (effective === 'cephalon') {
    return pickFoundryVariant(
      en
        ? [
            `Operator, Ordis has finished fabricating "${itemName}"—please claim it in the Foundry!`,
            `Operator! "${itemName}" is ready and waiting in the Foundry!`,
            `Operator, Ordis has completed the "${itemName}" blueprint—ready to claim now!`,
          ]
        : [
            `指挥官，奥迪斯已为您完成「${itemName}」的制造——请前往铸造厂领取！`,
            `指挥官！铸造厂里的「${itemName}」已经就绪，去铸造厂看看吧！`,
            `指挥官，奥迪斯完成了一份「${itemName}」的蓝图，现已备妥待领！`,
          ],
      seed,
    );
  }
  if (effective === 'dafeiyu') {
    return en
      ? `Ding! "${itemName}" is fresh out of the Foundry like steamed white rice—come claim it!`
      : `叮咚！「${itemName}」像热腾腾的白饭一样出锅啦，主人快来铸造厂端走吧～`;
  }
  return pickFoundryVariant(
    en
      ? [
          `Ordis has completed the "${itemName}" blueprint. Check the Foundry!`,
          `Operator, the Foundry has finished crafting "${itemName}". Check the Foundry!`,
          `The Foundry has "${itemName}" ready for you, Operator!`,
          `Foundry construction complete: "${itemName}" is ready to claim. Check the Foundry!`,
        ]
      : [
          `中枢奥迪斯完成了「${itemName}」的蓝图。去铸造厂看看吧！`,
          `指挥官，铸造厂已完成「${itemName}」的制造。去铸造厂看看吧！`,
          `铸造厂为您准备好了「${itemName}」，指挥官。快去领取吧！`,
          `中枢奥迪斯向您汇报：「${itemName}」已经造好了。去铸造厂看看吧！`,
        ],
    seed,
  );
}

export function formatFoundryReadyBatchMessage(
  notices: readonly OrdisFoundryReadyNotice[],
  en: boolean,
  appearance?: OrdisAppearance,
  seed = 0,
): string {
  if (notices.length === 0) return '';
  if (notices.length === 1) return formatFoundryReadyMessage(notices[0], en, appearance, seed);

  const effective = appearance !== undefined ? parseCompanionAppearance(appearance) : 'sentinel';
  const labels = notices.map(n => (en ? n.nameEn : n.nameZh || n.nameEn));
  if (notices.length <= 3) {
    if (!en) {
      const joined = labels.map(l => `「${l}」`).join('、');
      if (effective === 'daklo') {
        return `${joined}均已在铸造厂竣工，腾诺，请按序清点领取。`;
      }
      if (effective === 'cephalon') {
        return pickFoundryVariant(
          [
            `指挥官，奥迪斯已为您完成${joined}的制造——请前往铸造厂领取！`,
            `指挥官！铸造厂里的${joined}已经就绪，去铸造厂看看吧！`,
            `指挥官，奥迪斯完成了${joined}的蓝图，现已备妥待领！`,
          ],
          seed,
        );
      }
      if (effective === 'dafeiyu') {
        return `${joined}都热腾腾出锅啦！主人快来铸造厂开饭领取～`;
      }
      return pickFoundryVariant(
        [
          `中枢奥迪斯完成了${joined}的蓝图。去铸造厂看看吧！`,
          `指挥官，铸造厂已完成${joined}的制造。去铸造厂看看吧！`,
          `铸造厂为您准备好了${joined}，指挥官。快去领取吧！`,
          `中枢奥迪斯向您汇报：${joined}都已经造好了。去铸造厂看看吧！`,
        ],
        seed,
      );
    }
    const enList =
      labels.length === 2
        ? `"${labels[0]}" and "${labels[1]}"`
        : `"${labels[0]}", "${labels[1]}", and "${labels[2]}"`;
    if (effective === 'daklo') {
      return `${enList} have concluded fabrication in the Foundry, Tenno—ready for claim.`;
    }
    if (effective === 'cephalon') {
      return pickFoundryVariant(
        [
          `Operator, Ordis has finished fabricating ${enList}—please claim them in the Foundry!`,
          `Operator! ${enList} are ready and waiting in the Foundry!`,
          `Operator, Ordis has completed the ${enList} blueprints—ready to claim now!`,
        ],
        seed,
      );
    }
    if (effective === 'dafeiyu') {
      return `Ding! ${enList} just came out of the Foundry piping hot—come claim them!`;
    }
    return pickFoundryVariant(
      [
        `Ordis has completed the ${enList} blueprints. Check the Foundry!`,
        `Operator, the Foundry has finished crafting ${enList}. Check the Foundry!`,
        `The Foundry has ${enList} ready for you, Operator!`,
        `Foundry construction complete: ${enList} are ready to claim. Check the Foundry!`,
      ],
      seed,
    );
  }

  if (!en) {
    const head = labels
      .slice(0, 3)
      .map(l => `「${l}」`)
      .join('、');
    if (effective === 'daklo') {
      return `${head}等 ${notices.length} 件造物已于铸造厂竣工，腾诺，请移步清点领取。`;
    }
    if (effective === 'cephalon') {
      return pickFoundryVariant(
        [
          `指挥官，奥迪斯已为您完成${head}等 ${notices.length} 份蓝图——请前往铸造厂领取！`,
          `指挥官！铸造厂里的${head}等 ${notices.length} 件物品已经就绪，去铸造厂看看吧！`,
          `指挥官，奥迪斯完成了${head}等 ${notices.length} 件物品的制造，现已备妥待领！`,
        ],
        seed,
      );
    }
    if (effective === 'dafeiyu') {
      return `${head}等 ${notices.length} 件好东西都出锅啦！主人快来铸造厂收菜吧～`;
    }
    return pickFoundryVariant(
      [
        `中枢奥迪斯完成了${head}等 ${notices.length} 份蓝图。去铸造厂看看吧！`,
        `指挥官，铸造厂已完成${head}等 ${notices.length} 件物品的制造。去铸造厂看看吧！`,
        `铸造厂为您准备好了${head}等 ${notices.length} 件物品，指挥官。快去领取吧！`,
        `中枢奥迪斯向您汇报：${head}等 ${notices.length} 份蓝图都已经造好了。去铸造厂看看吧！`,
      ],
      seed,
    );
  }
  const headEn = `"${labels[0]}", "${labels[1]}", "${labels[2]}"`;
  const rest = notices.length - 3;
  const moreLabel = `${rest} more ${rest === 1 ? 'item' : 'items'}`;
  if (effective === 'daklo') {
    return `${headEn} and ${moreLabel} have concluded fabrication in the Foundry, Tenno—ready for claim.`;
  }
  if (effective === 'cephalon') {
    return pickFoundryVariant(
      [
        `Operator, Ordis has finished fabricating ${headEn} and ${moreLabel}—please claim them in the Foundry!`,
        `Operator! ${headEn} and ${moreLabel} are ready and waiting in the Foundry!`,
        `Operator, Ordis has completed ${headEn} and ${moreLabel}—ready to claim now!`,
      ],
      seed,
    );
  }
  if (effective === 'dafeiyu') {
    return `${headEn} and ${moreLabel} are piping hot out of the Foundry—come claim them!`;
  }
  return pickFoundryVariant(
    [
      `Ordis has completed ${headEn} and ${moreLabel}. Check the Foundry!`,
      `Operator, the Foundry has finished crafting ${headEn} and ${moreLabel}. Check the Foundry!`,
      `The Foundry has ${headEn} and ${moreLabel} ready for you, Operator!`,
      `Foundry construction complete: ${headEn} and ${moreLabel} are ready to claim. Check the Foundry!`,
    ],
    seed,
  );
}
