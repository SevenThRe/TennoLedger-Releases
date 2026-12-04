/**
 * Pure domain model for Ordis real-time Foundry completion reminders.
 * Strictly ignores items that were already finished before app startup,
 * and supports master disable, category filtering, and explicit item whitelist.
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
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
  extraMeta?: PendingRecipeMeta;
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
    const official = lookupOfficialName(officialNames, outputId, job.itemType);

    let nameEn = '';
    if (catOutput && !isGenericBlueprintLabel(catOutput.name)) {
      const qEn = qualifyEn(outputId);
      if (isBareGenericPartLabel(qEn) && official?.en && !isGenericBlueprintLabel(official.en)) {
        nameEn = official.en;
      } else {
        nameEn = qEn;
      }
    } else if (official?.en && !isGenericBlueprintLabel(official.en)) {
      nameEn = official.en;
    } else if (catItem?.name?.trim() && !isGenericBlueprintLabel(catItem.name)) {
      nameEn = qualifyEn(catItem.id);
    } else {
      nameEn = fallbackDisplayName(outputId);
    }

    const qZh = catOutput ? qualifyZh(outputId) : '';
    const preferOfficialZh =
      Boolean(official?.zh) &&
      !isGenericBlueprintLabel(official?.zh) &&
      (!catOutput ||
        isGenericBlueprintLabel(catOutput.name) ||
        isBareGenericPartLabel(qZh) ||
        qZh === catOutput.name ||
        !catOutput.zh?.trim());

    let nameZh = '';
    if (preferOfficialZh && official?.zh) {
      nameZh = official.zh;
    } else if (catOutput && qZh && !isGenericBlueprintLabel(qZh)) {
      nameZh = qZh;
    } else if (official?.zh && !isGenericBlueprintLabel(official.zh)) {
      nameZh = official.zh;
    } else if (catItem?.zh?.trim() && !isGenericBlueprintLabel(catItem.zh)) {
      nameZh = qualifyZh(catItem.id);
    } else {
      nameZh = nameEn;
    }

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

export function formatFoundryReadyMessage(
  notice: OrdisFoundryReadyNotice,
  en: boolean,
): string {
  const itemName = en ? notice.nameEn : notice.nameZh || notice.nameEn;
  return en
    ? `"${itemName}" has finished crafting in the Foundry—claim it before it gathers dust, Operator.`
    : `「${itemName}」在铸造厂蹲好了，快领走，别让它占着炉子吃灰。`;
}

export function formatFoundryReadyBatchMessage(
  notices: readonly OrdisFoundryReadyNotice[],
  en: boolean,
): string {
  if (notices.length === 0) return '';
  if (notices.length === 1) return formatFoundryReadyMessage(notices[0], en);

  const labels = notices.map(n => (en ? n.nameEn : n.nameZh || n.nameEn));
  if (notices.length <= 3) {
    if (!en) {
      return `${labels.map(l => `「${l}」`).join('、')}全造完了，再不领铸造厂都要嫌挤了。`;
    }
    const enList =
      labels.length === 2
        ? `"${labels[0]}" and "${labels[1]}"`
        : `"${labels[0]}", "${labels[1]}", and "${labels[2]}"`;
    return `${enList} have finished crafting in the Foundry—claim them before they crowd the bench, Operator.`;
  }

  if (!en) {
    return `${labels
      .slice(0, 3)
      .map(l => `「${l}」`)
      .join('、')}等 ${notices.length} 件道具都造好了，您这是打算在铸造厂开仓库吗？`;
  }
  const rest = notices.length - 3;
  return `"${labels[0]}", "${labels[1]}", "${labels[2]}" and ${rest} more ${rest === 1 ? 'item' : 'items'} have finished crafting in the Foundry—are we opening a warehouse, Operator?`;
}
