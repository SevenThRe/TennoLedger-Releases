import {
 estimateCraftProgress,
 formatCraftRemaining,
 type FoundryCraftIndex,
 type FoundryCraftPhase,
} from './pendingFoundryModel.ts';

export type CircuitCatalogItem = {
 id: string;
 name: string;
 zh?: string;
 category?: string;
 maxRank: number;
 image?: string;
 imageUrl?: string;
 recipe?: {
  seconds?: number;
  parts?: readonly { itemId: string; count?: number }[];
 } | null;
};

export type CircuitSnapshotLike = {
 counts?: Record<string, number>;
 ranks?: Record<string, number>;
 helminth?: string[] | null;
 incarnon?: string[] | null;
} | null;

export type CircuitPartKind = 'blueprint' | 'neuroptics' | 'chassis' | 'systems' | 'component';
export type CircuitPartState = 'built' | 'claimable' | 'crafting' | 'blueprint' | 'missing';

export type CircuitPartDetail = {
 id: string;
 blueprintId: string | null;
 kind: CircuitPartKind;
 name: string;
 zh: string;
 state: CircuitPartState;
 builtCount: number;
 blueprintCount: number;
 craftCount: number;
 remainingText: string | null;
 completionMs: number | null;
};

export type CircuitWarframeProgress = {
 mastered: boolean;
 subsumed: boolean;
 complete: boolean;
 owned: boolean;
 ownedCount: number;
 craftPhase: FoundryCraftPhase | null;
 craftRemainingText: string | null;
 craftCompletionMs: number | null;
 craftPercent: number | null;
 partClaimable: boolean;
 partActivelyCrafting: boolean;
 partCrafting: boolean;
 parts: CircuitPartDetail[];
 ownedPartsCount: number;
 totalPartsCount: number;
 fillPercent: number;
 tone: 'complete' | 'owned' | 'crafting' | 'claimable' | 'ready' | 'partial' | 'none';
};

export type CircuitIncarnonVariant = {
 id: string;
 name: string;
 zh: string;
 installed: boolean;
 owned: boolean;
 mastered: boolean;
 craftPhase: FoundryCraftPhase | null;
 craftRemainingText: string | null;
};

export type CircuitIncarnonProgress = {
 installed: boolean;
 adapterOwned: boolean;
 adapterCount: number;
 weaponOwned: boolean;
 weaponCrafting: boolean;
 variants: CircuitIncarnonVariant[];
 fillPercent: number;
 tone: 'complete' | 'owned' | 'crafting' | 'partial' | 'none';
};

export function normalizeCircuitKey(name: string): string {
 return name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
}

export function circuitWeaponFamilyKey(name: string): string {
 const lower = name.toLowerCase().trim();
 if (lower === 'dex furis') return 'dexfuris';
 const stripped = lower
  .replace(/^(mk1-|kuva |tenet |prisma |sancti |vaykor |telos |synoid |rakta |secura |coda |dex |carmine |mara )/, '')
  .replace(/ (prime|wraith|vandal)$/, '')
  .trim();
 return normalizeCircuitKey(stripped);
}

const WEAPON_CATEGORIES = new Set(['primary', 'secondary', 'melee']);

export function resolveCircuitCatalogItem<T extends Pick<CircuitCatalogItem, 'id' | 'name' | 'category'>>(
 items: readonly T[],
 name: string,
 isSteelPath: boolean,
): T | undefined {
 const target = normalizeCircuitKey(name);
 if (!target) return undefined;
 const matches = items.filter(item => normalizeCircuitKey(item.name) === target);
 if (matches.length <= 1) return matches[0];
 if (isSteelPath) {
  return matches.find(item => item.category != null && WEAPON_CATEGORIES.has(item.category)) ?? matches[0];
 }
 return matches.find(item => item.category === 'warframe') ?? matches[0];
}

export function installedCircuitIncarnon(
 installed: string[] | null | undefined,
 name: string,
 items: readonly { id: string; name: string }[],
): boolean {
 if (!installed?.length) return false;
 const target = circuitWeaponFamilyKey(name);
 if (!target) return false;
 return items.some(item => circuitWeaponFamilyKey(item.name) === target && installed.includes(item.id));
}

export function circuitWarframeStatus(
 snapshot: { ranks?: Record<string, number>; helminth?: string[] | null } | null,
 item: { id: string; maxRank: number } | undefined,
) {
 const mastered = !!item && item.maxRank > 0 && (snapshot?.ranks?.[item.id] ?? -1) >= item.maxRank;
 const subsumed = !!item && !!snapshot?.helminth?.includes(item.id);
 return { mastered, subsumed, complete: mastered || subsumed };
}

function classifyPartKind(partId: string, partName: string): CircuitPartKind {
 const lowerName = partName.toLowerCase();
 const tail = (partId.split('/').at(-1) ?? '').toLowerCase();
 if (lowerName === 'blueprint' || (tail.endsWith('blueprint') && !tail.includes('helmet') && !tail.includes('neuroptics') && !tail.includes('chassis') && !tail.includes('systems'))) {
  return 'blueprint';
 }
 if (lowerName.includes('neuroptics') || tail.includes('helmet') || tail.includes('neuroptics')) {
  return 'neuroptics';
 }
 if (lowerName.includes('chassis') || tail.includes('chassis')) {
  return 'chassis';
 }
 if (lowerName.includes('systems') || tail.includes('systems')) {
  return 'systems';
 }
 return 'component';
}

const PART_KIND_ORDER: Record<CircuitPartKind, number> = {
 blueprint: 0,
 neuroptics: 1,
 chassis: 2,
 systems: 3,
 component: 4,
};

const PART_LABELS: Record<CircuitPartKind, { name: string; zh: string }> = {
 blueprint: { name: 'Blueprint', zh: '总图' },
 neuroptics: { name: 'Neuroptics', zh: '头部神经光元' },
 chassis: { name: 'Chassis', zh: '机体' },
 systems: { name: 'Systems', zh: '系统' },
 component: { name: 'Component', zh: '部件' },
};

function isWarframeCorePart(partId: string, partItem: CircuitCatalogItem | undefined): boolean {
 if (/\/WarframeRecipes\//i.test(partId)) return true;
 if (/Blueprint$/i.test(partId)) return true;
 const name = partItem?.name ?? '';
 return ['Blueprint', 'Neuroptics', 'Chassis', 'Systems'].includes(name);
}

export function circuitWarframeProgress(
 snapshot: CircuitSnapshotLike,
 item: CircuitCatalogItem | undefined,
 byId: ReadonlyMap<string, CircuitCatalogItem>,
 craftIndex: FoundryCraftIndex | null,
 nowMs: number,
 en: boolean,
): CircuitWarframeProgress {
 const base = circuitWarframeStatus(snapshot, item);
 const ownedCount = item ? (snapshot?.counts?.[item.id] ?? 0) : 0;
 const owned = ownedCount > 0;

 const directStatus = item ? craftIndex?.byItemId.get(item.id) : undefined;
 const directCraftPhase: FoundryCraftPhase | null = directStatus
  ? directStatus.directClaimable > 0
   ? 'claimable'
   : directStatus.directCrafting > 0
    ? 'crafting'
    : directStatus.directUnknown > 0
     ? 'unknown'
     : null
  : null;
 const directCraftEst = directStatus
  ? estimateCraftProgress({
    status: directStatus,
    nowMs,
    en,
    recipeSeconds: item?.recipe?.seconds ?? null,
    category: 'warframe',
   })
  : null;
 const craftCompletionMs = directStatus?.directNextCompletionMs ?? null;
 const craftRemainingText =
  directCraftPhase === 'crafting' && craftCompletionMs !== null
   ? formatCraftRemaining(craftCompletionMs, nowMs, en)
   : null;

 let rawParts = (item?.recipe?.parts ?? []).filter(part => isWarframeCorePart(part.itemId, byId.get(part.itemId)));
 if (item && rawParts.length > 4) {
  const wfKey = normalizeCircuitKey(item.name);
  const matchingOwn = rawParts.filter(part => normalizeCircuitKey(part.itemId.split('/').at(-1) ?? '').includes(wfKey));
  if (matchingOwn.length >= 4) rawParts = matchingOwn;
 }

 const parts: CircuitPartDetail[] = rawParts
  .map(part => {
   const partItem = byId.get(part.itemId);
   const kind = classifyPartKind(part.itemId, partItem?.name ?? '');
   const fallbackLabel = PART_LABELS[kind];
   const name = partItem?.name && partItem.name !== 'Blueprint' ? partItem.name : fallbackLabel.name;
   const zh = partItem?.zh && !partItem.zh.includes('\uFFFD') ? partItem.zh : fallbackLabel.zh;

   if (kind === 'blueprint') {
    const blueprintCount = snapshot?.counts?.[part.itemId] ?? 0;
    return {
     id: part.itemId,
     blueprintId: part.itemId,
     kind,
     name,
     zh,
     state: (blueprintCount > 0 ? 'blueprint' : 'missing') as CircuitPartState,
     builtCount: 0,
     blueprintCount,
     craftCount: 0,
     remainingText: null,
     completionMs: null,
    };
   }

   const subBpId = partItem?.recipe?.parts?.find(sp => /Blueprint$/i.test(sp.itemId))?.itemId ?? null;
   const builtCount = snapshot?.counts?.[part.itemId] ?? 0;
   const blueprintCount = subBpId ? (snapshot?.counts?.[subBpId] ?? 0) : 0;
   const partCraft = craftIndex?.byItemId.get(part.itemId);
   const partClaimable = partCraft?.directClaimable ?? 0;
   const partCrafting = partCraft?.directCrafting ?? 0;
   const partUnknown = partCraft?.directUnknown ?? 0;
   const partCompletionMs = partCraft?.directNextCompletionMs ?? null;
   const partRemaining =
    partCrafting > 0 && partCompletionMs !== null
     ? formatCraftRemaining(partCompletionMs, nowMs, en)
     : null;

   let state: CircuitPartState = 'missing';
   if (builtCount > 0) state = 'built';
   else if (partClaimable > 0) state = 'claimable';
   else if (partCrafting > 0 || partUnknown > 0) state = 'crafting';
   else if (blueprintCount > 0) state = 'blueprint';

   return {
    id: part.itemId,
    blueprintId: subBpId,
    kind,
    name,
    zh,
    state,
    builtCount,
    blueprintCount,
    craftCount: partClaimable + partCrafting + partUnknown,
    remainingText: partRemaining,
    completionMs: partCompletionMs,
   };
  })
  .sort((a, b) => PART_KIND_ORDER[a.kind] - PART_KIND_ORDER[b.kind]);

 const totalPartsCount = parts.length;
 const ownedPartsCount = parts.filter(part => part.state !== 'missing').length;
 const partsPercent = totalPartsCount > 0 ? Math.round((ownedPartsCount / totalPartsCount) * 100) : 0;
 const anyPartClaimable = parts.some(part => part.state === 'claimable');
 const anyPartCrafting = parts.some(part => part.state === 'crafting');
 const partCrafting = anyPartClaimable || anyPartCrafting;

 let tone: CircuitWarframeProgress['tone'] = 'none';
 let fillPercent = 0;

 if (base.complete) {
  tone = 'complete';
  fillPercent = 100;
 } else if (owned) {
  tone = 'owned';
  fillPercent = 100;
 } else if (directCraftPhase === 'claimable') {
  tone = 'claimable';
  fillPercent = 100;
 } else if (directCraftPhase === 'crafting' || directCraftPhase === 'unknown') {
  tone = 'crafting';
  fillPercent = directCraftEst && !directCraftEst.isPart ? Math.max(20, directCraftEst.percent) : 55;
 } else if (anyPartClaimable) {
  tone = 'claimable';
  fillPercent = Math.max(partsPercent, 25);
 } else if (anyPartCrafting) {
  tone = 'crafting';
  fillPercent = Math.max(partsPercent, 25);
 } else if (totalPartsCount > 0 && ownedPartsCount === totalPartsCount) {
  tone = 'ready';
  fillPercent = 100;
 } else if (ownedPartsCount > 0) {
  tone = 'partial';
  fillPercent = partsPercent;
 }

 return {
  ...base,
  owned,
  ownedCount,
  craftPhase: directCraftPhase,
  craftRemainingText,
  craftCompletionMs,
  craftPercent: directCraftEst && !directCraftEst.isPart ? directCraftEst.percent : null,
  partClaimable: anyPartClaimable,
  partActivelyCrafting: anyPartCrafting,
  partCrafting,
  parts,
  ownedPartsCount,
  totalPartsCount,
  fillPercent,
  tone,
 };
}

export function circuitIncarnonProgress(
 snapshot: CircuitSnapshotLike,
 name: string,
 items: readonly CircuitCatalogItem[],
 craftIndex: FoundryCraftIndex | null,
 nowMs: number,
 en: boolean,
): CircuitIncarnonProgress {
 const familyKey = circuitWeaponFamilyKey(name);
 const adapterKey = normalizeCircuitKey(name) + 'incarnonunlocker';

 let adapterCount = 0;
 if (snapshot?.counts) {
  for (const [id, count] of Object.entries(snapshot.counts)) {
   if (count > 0 && id.includes('/IncarnonAdapters/') && id.split('/').at(-1)?.toLowerCase() === adapterKey) {
    adapterCount += count;
   }
  }
 }

 const familyItems = items.filter(
  item =>
   (item.category == null || WEAPON_CATEGORIES.has(item.category))
   && circuitWeaponFamilyKey(item.name) === familyKey,
 );

 const variants: CircuitIncarnonVariant[] = familyItems.map(item => {
  const installed = !!snapshot?.incarnon?.includes(item.id);
  const owned = (snapshot?.counts?.[item.id] ?? 0) > 0;
  const mastered = item.maxRank > 0 && (snapshot?.ranks?.[item.id] ?? -1) >= item.maxRank;
  const status = craftIndex?.byItemId.get(item.id);
  const craftPhase: FoundryCraftPhase | null = status
   ? status.directClaimable > 0
    ? 'claimable'
    : status.directCrafting > 0
     ? 'crafting'
     : status.directUnknown > 0
      ? 'unknown'
      : null
   : null;
  const craftRemainingText =
   craftPhase === 'crafting' && status?.directNextCompletionMs != null
    ? formatCraftRemaining(status.directNextCompletionMs, nowMs, en)
    : null;
  return {
   id: item.id,
   name: item.name,
   zh: item.zh && !item.zh.includes('\uFFFD') ? item.zh : item.name,
   installed,
   owned,
   mastered,
   craftPhase,
   craftRemainingText,
  };
 });

 const installed = variants.some(v => v.installed);
 const adapterOwned = adapterCount > 0;
 const weaponOwned = variants.some(v => v.owned);
 const weaponCrafting = variants.some(v => v.craftPhase !== null);

 let tone: CircuitIncarnonProgress['tone'] = 'none';
 let fillPercent = 0;
 if (installed) {
  tone = 'complete';
  fillPercent = 100;
 } else if (adapterOwned) {
  tone = 'owned';
  fillPercent = 100;
 } else if (weaponCrafting) {
  tone = 'crafting';
  fillPercent = 40;
 } else if (weaponOwned) {
  tone = 'partial';
  fillPercent = 30;
 }

 return {
  installed,
  adapterOwned,
  adapterCount,
  weaponOwned,
  weaponCrafting,
  variants,
  fillPercent,
  tone,
 };
}
