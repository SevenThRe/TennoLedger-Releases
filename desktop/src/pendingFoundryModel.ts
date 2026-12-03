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
 completionMs?: number | null;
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

export function formatCraftCountdownClock(
 completionMs: number,
 nowMs: number,
 en: boolean
): string | null {
 const remainingMs = completionMs - nowMs;
 if (!Number.isFinite(remainingMs) || remainingMs <= 0) return null;
 const totalSeconds = Math.ceil(remainingMs / 1000);
 const days = Math.floor(totalSeconds / 86_400);
 const hours = Math.floor((totalSeconds % 86_400) / 3600);
 const minutes = Math.floor((totalSeconds % 3600) / 60);
 const seconds = totalSeconds % 60;
 const pad = (n: number) => String(n).padStart(2, '0');

 if (days > 0) {
  return en
   ? `${days}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`
   : `${days}天 ${pad(hours)}时 ${pad(minutes)}分 ${pad(seconds)}秒`;
 }
 if (hours > 0) {
  return en
   ? `${hours}h ${pad(minutes)}m ${pad(seconds)}s`
   : `${hours}小时 ${pad(minutes)}分 ${pad(seconds)}秒`;
 }
 if (minutes > 0) {
  return en
   ? `${minutes}m ${pad(seconds)}s`
   : `${minutes}分 ${pad(seconds)}秒`;
 }
 return en ? `${seconds}s` : `${seconds}秒`;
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
  return status.directNextCompletionMs !== null
   ? {
      phase: 'crafting',
      count: status.directCrafting,
      remainingText,
      completionMs: status.directNextCompletionMs,
     }
   : { phase: 'crafting', count: status.directCrafting, remainingText };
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
  return status.directNextCompletionMs !== null
   ? {
      phase: 'crafting',
      count: status.directCrafting,
      remainingText,
      completionMs: status.directNextCompletionMs,
     }
   : { phase: 'crafting', count: status.directCrafting, remainingText };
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

export type CraftProgressInfo = {
 phase: 'crafting' | 'claimable';
 percent: number;
 remainingText: string | null;
 totalSeconds: number;
 isPart: boolean;
};

const FALLBACK_BUILD_SECONDS = [60, 3600, 21_600, 43_200, 86_400, 259_200, 302_400] as const;

function resolveBuildDurationSeconds(
 recipeSeconds: number | null | undefined,
 remainingSeconds: number,
 category?: string | null,
 isPart = false
): number {
 if (typeof recipeSeconds === 'number' && Number.isFinite(recipeSeconds) && recipeSeconds > 0) {
  return Math.max(recipeSeconds, remainingSeconds);
 }
 if (isPart && remainingSeconds <= 43_200) {
  return 43_200;
 }
 if (!isPart && (category === 'warframe' || category === 'necramech' || category === 'archwing') && remainingSeconds <= 259_200) {
  return 259_200;
 }
 if (!isPart && (category === 'sentinel' || category === 'companion') && remainingSeconds <= 86_400) {
  return 86_400;
 }
 for (const bracket of FALLBACK_BUILD_SECONDS) {
  if (remainingSeconds <= bracket) return bracket;
 }
 return Math.max(remainingSeconds, 86_400);
}

export function estimateCraftProgress(params: {
 status: ItemCraftStatus | undefined;
 nowMs: number;
 en: boolean;
 recipeSeconds?: number | null;
 partRecipeSeconds?: number | null;
 category?: string | null;
}): CraftProgressInfo | null {
 const { status, nowMs, en, recipeSeconds, partRecipeSeconds, category } = params;
 if (!status) return null;
 if (status.directClaimable > 0) {
  return {
   phase: 'claimable',
   percent: 100,
   remainingText: null,
   totalSeconds: recipeSeconds && recipeSeconds > 0 ? recipeSeconds : 0,
   isPart: false,
  };
 }
 if (status.directCrafting > 0 && status.directNextCompletionMs !== null) {
  const remainingMs = Math.max(0, status.directNextCompletionMs - nowMs);
  if (remainingMs <= 0) {
   return {
    phase: 'claimable',
    percent: 100,
    remainingText: null,
    totalSeconds: recipeSeconds && recipeSeconds > 0 ? recipeSeconds : 0,
    isPart: false,
   };
  }
  const remainingSeconds = remainingMs / 1000;
  const totalSeconds = resolveBuildDurationSeconds(recipeSeconds, remainingSeconds, category, false);
  const ratio = Math.min(1, Math.max(0, (totalSeconds - remainingSeconds) / totalSeconds));
  return {
   phase: 'crafting',
   percent: Math.min(99, Math.max(0, Math.floor(ratio * 100))),
   remainingText: formatCraftRemaining(status.directNextCompletionMs, nowMs, en),
   totalSeconds,
   isPart: false,
  };
 }
 if (status.partClaimable > 0) {
  return {
   phase: 'claimable',
   percent: 100,
   remainingText: null,
   totalSeconds: partRecipeSeconds && partRecipeSeconds > 0 ? partRecipeSeconds : 0,
   isPart: true,
  };
 }
 if (status.partCrafting > 0 && status.partNextCompletionMs !== null) {
  const remainingMs = Math.max(0, status.partNextCompletionMs - nowMs);
  if (remainingMs <= 0) {
   return {
    phase: 'claimable',
    percent: 100,
    remainingText: null,
    totalSeconds: partRecipeSeconds && partRecipeSeconds > 0 ? partRecipeSeconds : 0,
    isPart: true,
   };
  }
  const remainingSeconds = remainingMs / 1000;
  const totalSeconds = resolveBuildDurationSeconds(partRecipeSeconds, remainingSeconds, category, true);
  const ratio = Math.min(1, Math.max(0, (totalSeconds - remainingSeconds) / totalSeconds));
  return {
   phase: 'crafting',
   percent: Math.min(99, Math.max(0, Math.floor(ratio * 100))),
   remainingText: formatCraftRemaining(status.partNextCompletionMs, nowMs, en),
   totalSeconds,
   isPart: true,
  };
 }
 return null;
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
