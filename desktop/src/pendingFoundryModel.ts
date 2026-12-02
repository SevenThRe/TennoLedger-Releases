export type PendingRecipeEntry = {
 itemType: string;
 completionAt?: string | null;
};

export type PendingSnapshotLike = {
 pendingRecipes?: Record<string, number> | null;
 pendingRecipeEntries?: PendingRecipeEntry[] | null;
} | null | undefined;

export type CraftItemLike = {
 id: string;
 maxRank?: number;
 recipe?: {
  parts?: readonly { itemId: string }[];
 } | null;
};

export type PendingRecipeMeta = {
 pendingRecipeOutputs?: Record<string, { itemId: string; output: number; reusable: boolean }>;
 blueprintIds?: readonly string[];
} | null | undefined;

export type FoundryCraftPhase = 'claimable' | 'crafting' | 'unknown';

export type ItemCraftStatus = {
 directClaimable: number;
 directCrafting: number;
 directUnknown: number;
 directNextCompletionMs: number | null;
 partClaimable: number;
 partCrafting: number;
 partUnknown: number;
 partNextCompletionMs: number | null;
 partItemIds: {
  claimable: string[];
  crafting: string[];
  unknown: string[];
 };
};

export type FoundryCraftIndex = {
 byItemId: Map<string, ItemCraftStatus>;
 byBlueprintId: Map<string, ItemCraftStatus>;
 hasTimestamps: boolean;
 hasTimedCrafting: boolean;
};

export type CraftBadgeInfo = {
 phase: FoundryCraftPhase;
 count: number;
 remainingText: string | null;
};

function createEmptyStatus(): ItemCraftStatus {
 return {
  directClaimable: 0,
  directCrafting: 0,
  directUnknown: 0,
  directNextCompletionMs: null,
  partClaimable: 0,
  partCrafting: 0,
  partUnknown: 0,
  partNextCompletionMs: null,
  partItemIds: {
   claimable: [],
   crafting: [],
   unknown: [],
  },
 };
}

function getOrCreateStatus(map: Map<string, ItemCraftStatus>, id: string): ItemCraftStatus {
 let status = map.get(id);
 if (!status) {
  status = createEmptyStatus();
  map.set(id, status);
 }
 return status;
}

function addDirectJob(status: ItemCraftStatus, phase: FoundryCraftPhase, completionMs: number | null): void {
 if (phase === 'claimable') {
  status.directClaimable += 1;
 } else if (phase === 'crafting') {
  status.directCrafting += 1;
  if (completionMs !== null && (status.directNextCompletionMs === null || completionMs < status.directNextCompletionMs)) {
   status.directNextCompletionMs = completionMs;
  }
 } else {
  status.directUnknown += 1;
 }
}

function addPartJob(status: ItemCraftStatus, partItemId: string, phase: FoundryCraftPhase, completionMs: number | null): void {
 if (phase === 'claimable') {
  status.partClaimable += 1;
  if (!status.partItemIds.claimable.includes(partItemId)) {
   status.partItemIds.claimable.push(partItemId);
  }
 } else if (phase === 'crafting') {
  status.partCrafting += 1;
  if (completionMs !== null && (status.partNextCompletionMs === null || completionMs < status.partNextCompletionMs)) {
   status.partNextCompletionMs = completionMs;
  }
  if (!status.partItemIds.crafting.includes(partItemId)) {
   status.partItemIds.crafting.push(partItemId);
  }
 } else {
  status.partUnknown += 1;
  if (!status.partItemIds.unknown.includes(partItemId)) {
   status.partItemIds.unknown.push(partItemId);
  }
 }
}

export function normalizePendingEntries(
 snapshot: PendingSnapshotLike
): { entries: PendingRecipeEntry[]; hasTimestamps: boolean } | null {
 if (!snapshot || typeof snapshot !== 'object') return null;
 if (Array.isArray(snapshot.pendingRecipeEntries)) {
  return { entries: snapshot.pendingRecipeEntries, hasTimestamps: true };
 }
 if (snapshot.pendingRecipes && typeof snapshot.pendingRecipes === 'object') {
  const entries: PendingRecipeEntry[] = [];
  for (const [itemType, rawCount] of Object.entries(snapshot.pendingRecipes)) {
   if (!Number.isSafeInteger(rawCount) || rawCount < 1) continue;
   const count = Math.min(rawCount, 10_000);
   for (let n = 0; n < count; n += 1) {
    entries.push({ itemType, completionAt: null });
   }
  }
  return { entries, hasTimestamps: false };
 }
 return null;
}

export function buildFoundryCraftIndex(
 items: readonly CraftItemLike[],
 snapshot: PendingSnapshotLike,
 nowMs: number,
 extraMeta?: PendingRecipeMeta
): FoundryCraftIndex | null {
 const normalized = normalizePendingEntries(snapshot);
 if (!normalized) return null;

 const blueprintIdSet = new Set(extraMeta?.blueprintIds ?? []);
 const bpCandidates = new Map<string, Set<string>>();
 const parentMap = new Map<string, string[]>();
 const byId = new Map<string, CraftItemLike>();

 for (const item of items) {
  byId.set(item.id, item);
  const parts = item.recipe?.parts;
  if (!parts?.length) continue;
  const seenParts = new Set<string>();
  for (const part of parts) {
   if (!seenParts.has(part.itemId)) {
    seenParts.add(part.itemId);
    const parents = parentMap.get(part.itemId);
    if (parents) parents.push(item.id);
    else parentMap.set(part.itemId, [item.id]);
   }
   if (/Blueprint$/i.test(part.itemId) || blueprintIdSet.has(part.itemId)) {
    let targets = bpCandidates.get(part.itemId);
    if (!targets) {
     targets = new Set<string>();
     bpCandidates.set(part.itemId, targets);
    }
    targets.add(item.id);
   }
  }
 }

 const bpToOutput = new Map<string, string>();
 for (const [bpId, targets] of bpCandidates.entries()) {
  if (targets.size === 1) {
   bpToOutput.set(bpId, targets.values().next().value!);
  }
 }
 if (extraMeta?.pendingRecipeOutputs) {
  for (const [bpId, meta] of Object.entries(extraMeta.pendingRecipeOutputs)) {
   if (!bpCandidates.has(bpId) && meta?.itemId) {
    bpToOutput.set(bpId, meta.itemId);
   }
  }
 }

 const byItemId = new Map<string, ItemCraftStatus>();
 const byBlueprintId = new Map<string, ItemCraftStatus>();
 let hasTimedCrafting = false;

 for (const entry of normalized.entries) {
  if (!entry || typeof entry.itemType !== 'string' || !entry.itemType) continue;
  const parsedMs = entry.completionAt ? Date.parse(entry.completionAt) : Number.NaN;
  const completionMs = Number.isFinite(parsedMs) ? parsedMs : null;
  const phase: FoundryCraftPhase =
   completionMs === null ? 'unknown' : completionMs <= nowMs ? 'claimable' : 'crafting';

  if (phase === 'crafting') {
   hasTimedCrafting = true;
  }

  addDirectJob(getOrCreateStatus(byBlueprintId, entry.itemType), phase, completionMs);

  const targetItemId = bpToOutput.get(entry.itemType) ?? entry.itemType;
  addDirectJob(getOrCreateStatus(byItemId, targetItemId), phase, completionMs);

  let cur = targetItemId;
  const visited = new Set<string>([cur]);
  for (let depth = 0; depth < 4; depth += 1) {
   if ((byId.get(cur)?.maxRank ?? 0) > 0) break;
   const parents = parentMap.get(cur);
   if (!parents || parents.length !== 1) break;
   const parentId = parents[0];
   if (visited.has(parentId)) break;
   visited.add(parentId);
   addPartJob(getOrCreateStatus(byItemId, parentId), cur, phase, completionMs);
   cur = parentId;
  }
 }

 return {
  byItemId,
  byBlueprintId,
  hasTimestamps: normalized.hasTimestamps,
  hasTimedCrafting,
 };
}

export function formatCraftRemaining(
 completionMs: number,
 nowMs: number,
 en: boolean,
 compact = false
): string | null {
 const remainingMs = completionMs - nowMs;
 if (!Number.isFinite(remainingMs) || remainingMs <= 0) return null;
 if (remainingMs < 60_000) {
  return en ? '<1m' : '<1分';
 }
 const totalMinutes = Math.ceil(remainingMs / 60_000);
 const days = Math.floor(totalMinutes / 1440);
 const hours = Math.floor((totalMinutes % 1440) / 60);
 const minutes = totalMinutes % 60;

 if (compact) {
  if (days > 0) return en ? `${days}d` : `${days}天`;
  if (hours > 0) return en ? `${hours}h` : `${hours}时`;
  return en ? `${minutes}m` : `${minutes}分`;
 }

 if (days > 0) {
  if (en) return `${days}d${hours ? ` ${hours}h` : ''}`;
  return `${days}天${hours ? `${hours}时` : ''}`;
 }
 if (hours > 0) {
  if (en) return `${hours}h${minutes ? ` ${minutes}m` : ''}`;
  return `${hours}时${minutes ? `${minutes}分` : ''}`;
 }
 return en ? `${minutes}m` : `${minutes}分`;
}

export function foundryFilterFacts(
 craftIndex: FoundryCraftIndex | null,
 itemId: string
): { claimable: boolean | null; crafting: boolean | null } {
 if (craftIndex === null) {
  return { claimable: null, crafting: null };
 }
 const status = craftIndex.byItemId.get(itemId);
 if (!status) {
  return { claimable: false, crafting: false };
 }
 const claimableTotal = status.directClaimable + status.partClaimable;
 const craftingTotal = status.directCrafting + status.partCrafting;
 const unknownTotal = status.directUnknown + status.partUnknown;
 const claimable = claimableTotal > 0 ? true : unknownTotal > 0 ? null : false;
 const crafting = craftingTotal + unknownTotal > 0;
 return { claimable, crafting };
}

function directCraftBadge(
 status: ItemCraftStatus | undefined,
 nowMs: number,
 en: boolean
): CraftBadgeInfo | null {
 if (!status) return null;
 if (status.directClaimable > 0) {
  return { phase: 'claimable', count: status.directClaimable, remainingText: null };
 }
 if (status.directCrafting > 0) {
  const remainingText =
   status.directNextCompletionMs !== null
    ? formatCraftRemaining(status.directNextCompletionMs, nowMs, en)
    : null;
  return { phase: 'crafting', count: status.directCrafting, remainingText };
 }
 if (status.directUnknown > 0) {
  return { phase: 'unknown', count: status.directUnknown, remainingText: null };
 }
 return null;
}

export function getComponentCraftBadge(
 craftIndex: FoundryCraftIndex | null,
 partId: string,
 nowMs: number,
 en: boolean,
 compact = false
): CraftBadgeInfo | null {
 if (!craftIndex) return null;
 const status = craftIndex.byItemId.get(partId);
 if (!status) return null;
 if (status.directClaimable > 0) {
  return { phase: 'claimable', count: status.directClaimable, remainingText: null };
 }
 if (status.directCrafting > 0) {
  const remainingText =
   status.directNextCompletionMs !== null
    ? formatCraftRemaining(status.directNextCompletionMs, nowMs, en, compact)
    : null;
  return { phase: 'crafting', count: status.directCrafting, remainingText };
 }
 if (status.directUnknown > 0) {
  return { phase: 'unknown', count: status.directUnknown, remainingText: null };
 }
 return null;
}

export function getInventoryCraftBadge(
 craftIndex: FoundryCraftIndex | null,
 itemId: string,
 nowMs: number,
 en: boolean
): CraftBadgeInfo | null {
 if (!craftIndex) return null;
 const status = craftIndex.byItemId.get(itemId) ?? craftIndex.byBlueprintId.get(itemId);
 return directCraftBadge(status, nowMs, en);
}

export function inventoryFoundryFilterState(
 craftIndex: FoundryCraftIndex | null,
 itemId: string
): 'claimable' | 'crafting' | 'none' | null {
 if (!craftIndex) return null;
 const status = craftIndex.byItemId.get(itemId) ?? craftIndex.byBlueprintId.get(itemId);
 if (!status) return 'none';
 if (status.directClaimable > 0) return 'claimable';
 if (status.directCrafting > 0) return 'crafting';
 if (status.directUnknown > 0) return craftIndex.hasTimestamps ? 'crafting' : null;
 return 'none';
}
