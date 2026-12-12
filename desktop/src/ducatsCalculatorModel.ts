export type WmDucatsWindow = 'hour' | 'day';

export interface WmDucatsRawEntry {
  item?: string;
  ducats?: number;
  ducats_per_platinum?: number;
  ducats_per_platinum_wa?: number;
  median?: number;
  wa_price?: number;
  volume?: number;
  plat_worth?: number;
  position_change_day?: number;
  position_change_week?: number;
  position_change_month?: number;
  datetime?: string;
}

export interface WmDucatsPayload {
  previous_hour?: WmDucatsRawEntry[];
  previous_day?: WmDucatsRawEntry[];
}

export interface WmMarketItemRef {
  id: string;
  slug?: string;
  gameRef?: string;
  ducats?: number;
}

export interface WmDucatsEntry {
  wmItemId: string;
  slug: string | null;
  gameRef: string | null;
  ducats: number;
  ducatsPerPlatWa: number | null;
  ducatsPerPlatMedian: number | null;
  waPrice: number | null;
  medianPrice: number | null;
  volume: number | null;
  positionChangeDay: number | null;
  wmRank: number;
  datetime: string | null;
}

export type DucatsReserveReason =
  | 'crafting'
  | 'listed'
  | 'favorite'
  | 'completeSet'
  | 'vaulted'
  | 'minKeep'
  | 'priceCap';

export type DucatsSortKey =
  | 'recommended'
  | 'ducatsPerPlat'
  | 'totalDucats'
  | 'unitDucats'
  | 'unitPlat'
  | 'sellable';

export type DucatsEfficiencyTier = 'best' | 'good' | 'fair' | 'keep';

export interface DucatsCalculatorOptions {
  window: WmDucatsWindow;
  keepCrafting: boolean;
  keepListed: boolean;
  keepFavorites: boolean;
  keepCompleteSets: boolean;
  keepVaulted: boolean;
  minKeep: number;
  maxUnitPlat: number | null;
  targetDucats: number | null;
  sort: DucatsSortKey;
  descending: boolean;
}

export const defaultDucatsOptions: DucatsCalculatorOptions = {
  window: 'hour',
  keepCrafting: true,
  keepListed: true,
  keepFavorites: true,
  keepCompleteSets: true,
  keepVaulted: false,
  minKeep: 0,
  maxUnitPlat: null,
  targetDucats: null,
  sort: 'recommended',
  descending: true,
};

export const DUCATS_PREFERENCES_KEY = 'tennoledger.inventory.ducats-calculator.v1';

export function readDucatsOptions(raw: string | null): DucatsCalculatorOptions {
  try {
    const v = JSON.parse(raw ?? 'null');
    if (!v || typeof v !== 'object') return { ...defaultDucatsOptions };
    const sortKeys: DucatsSortKey[] = [
      'recommended',
      'ducatsPerPlat',
      'totalDucats',
      'unitDucats',
      'unitPlat',
      'sellable',
    ];
    return {
      window: v.window === 'day' ? 'day' : 'hour',
      keepCrafting: typeof v.keepCrafting === 'boolean' ? v.keepCrafting : true,
      keepListed: typeof v.keepListed === 'boolean' ? v.keepListed : true,
      keepFavorites: typeof v.keepFavorites === 'boolean' ? v.keepFavorites : true,
      keepCompleteSets: typeof v.keepCompleteSets === 'boolean' ? v.keepCompleteSets : true,
      keepVaulted: typeof v.keepVaulted === 'boolean' ? v.keepVaulted : false,
      minKeep: Number.isInteger(v.minKeep) && v.minKeep >= 0 && v.minKeep <= 10 ? v.minKeep : 0,
      maxUnitPlat:
        typeof v.maxUnitPlat === 'number' && Number.isFinite(v.maxUnitPlat) && v.maxUnitPlat > 0
          ? Math.round(v.maxUnitPlat)
          : null,
      targetDucats:
        typeof v.targetDucats === 'number' && Number.isFinite(v.targetDucats) && v.targetDucats > 0
          ? Math.round(v.targetDucats)
          : null,
      sort: sortKeys.includes(v.sort) ? v.sort : 'recommended',
      descending: typeof v.descending === 'boolean' ? v.descending : true,
    };
  } catch {
    return { ...defaultDucatsOptions };
  }
}

export interface DucatsCandidateInput {
  id: string;
  name: string;
  zhName?: string;
  englishName: string;
  slug: string | null;
  parentId: string | null;
  owned: number;
  ducats: number;
  vaulted: boolean | null;
  favorite: boolean;
  keepForCrafting: number;
  listedForSale: number;
  completeSetReserve: number;
  localPrice: number | null;
}

export interface DucatsRow {
  id: string;
  name: string;
  zhName: string;
  englishName: string;
  slug: string | null;
  parentId: string | null;
  owned: number;
  reserved: number;
  sellable: number;
  recommendedQty: number;
  planQty: number;
  manualOverride: boolean;
  unitDucats: number;
  unitPlat: number | null;
  priceSource: 'wm_ducats' | 'local' | 'none';
  ducatsPerPlat: number | null;
  wmRank: number | null;
  volume: number | null;
  positionChangeDay: number | null;
  vaulted: boolean | null;
  favorite: boolean;
  reserveReasons: DucatsReserveReason[];
  blockedByPriceCap: boolean;
  tier: DucatsEfficiencyTier;
  planDucats: number;
  planPlat: number | null;
}

export interface DucatsPlanResult {
  rows: DucatsRow[];
  totalOwnedDucats: number;
  totalSellableDucats: number;
  planDucats: number;
  planPlat: number;
  planUnpricedItems: number;
  planCount: number;
  planKinds: number;
  averageDucatsPerPlat: number | null;
  targetReached: boolean;
  targetShortfall: number;
}

const finitePositive = (n: unknown): number | null =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;

const finiteNumber = (n: unknown): number | null =>
  typeof n === 'number' && Number.isFinite(n) ? n : null;

export function normalizeGameRef(ref?: string | null): string | null {
  if (!ref || typeof ref !== 'string') return null;
  const trimmed = ref.trim();
  if (!trimmed) return null;
  return trimmed.replace(/^\/Lotus\/StoreItems\//, '/Lotus/');
}

export function buildWmDucatsIndex(
  payload: WmDucatsPayload | null | undefined,
  marketItems: readonly WmMarketItemRef[] | null | undefined,
  window: WmDucatsWindow,
): {
  byGameRef: Map<string, WmDucatsEntry>;
  bySlug: Map<string, WmDucatsEntry>;
  latestDatetime: string | null;
} {
  const byGameRef = new Map<string, WmDucatsEntry>();
  const bySlug = new Map<string, WmDucatsEntry>();
  const rawList = window === 'day' ? payload?.previous_day : payload?.previous_hour;
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return { byGameRef, bySlug, latestDatetime: null };
  }

  const itemById = new Map<string, WmMarketItemRef>();
  for (const m of marketItems ?? []) {
    if (m?.id) itemById.set(m.id, m);
  }

  const parsed: Omit<WmDucatsEntry, 'wmRank'>[] = [];
  let latestDatetime: string | null = null;

  for (const raw of rawList) {
    if (!raw?.item) continue;
    const ducats = finitePositive(raw.ducats);
    if (!ducats) continue;
    const ref = itemById.get(raw.item);
    const waPrice = finitePositive(raw.wa_price);
    const medianPrice = finitePositive(raw.median);
    const ducatsPerPlatWa =
      finitePositive(raw.ducats_per_platinum_wa) ??
      (waPrice ? ducats / waPrice : null);
    const ducatsPerPlatMedian =
      finitePositive(raw.ducats_per_platinum) ??
      (medianPrice ? ducats / medianPrice : null);
    const dt = typeof raw.datetime === 'string' && raw.datetime ? raw.datetime : null;
    if (dt && (!latestDatetime || dt > latestDatetime)) latestDatetime = dt;
    parsed.push({
      wmItemId: raw.item,
      slug: ref?.slug?.trim().toLowerCase() || null,
      gameRef: normalizeGameRef(ref?.gameRef),
      ducats,
      ducatsPerPlatWa,
      ducatsPerPlatMedian,
      waPrice,
      medianPrice,
      volume: finiteNumber(raw.volume),
      positionChangeDay: finiteNumber(raw.position_change_day),
      datetime: dt,
    });
  }

  parsed.sort((a, b) => {
    const ra = a.ducatsPerPlatWa ?? a.ducatsPerPlatMedian ?? -1;
    const rb = b.ducatsPerPlatWa ?? b.ducatsPerPlatMedian ?? -1;
    if (rb !== ra) return rb - ra;
    if (b.ducats !== a.ducats) return b.ducats - a.ducats;
    return (b.volume ?? 0) - (a.volume ?? 0);
  });

  parsed.forEach((entry, index) => {
    const ranked: WmDucatsEntry = { ...entry, wmRank: index + 1 };
    if (ranked.gameRef && !byGameRef.has(ranked.gameRef)) {
      byGameRef.set(ranked.gameRef, ranked);
    }
    if (ranked.slug && !bySlug.has(ranked.slug)) {
      bySlug.set(ranked.slug, ranked);
    }
  });

  return { byGameRef, bySlug, latestDatetime };
}

export function computeCompleteSetReserves(
  sets: readonly { parts?: readonly { itemId: string; quantity: number }[] | null }[],
  counts: Readonly<Record<string, number>> | null | undefined,
): Map<string, number> {
  const reserves = new Map<string, number>();
  if (!counts) return reserves;
  for (const set of sets) {
    if (!set.parts?.length) continue;
    let completeSets = Number.POSITIVE_INFINITY;
    for (const part of set.parts) {
      if (!part.itemId || part.quantity <= 0) {
        completeSets = 0;
        break;
      }
      const owned = counts[part.itemId] ?? 0;
      const possible = Math.floor(owned / part.quantity);
      if (possible < completeSets) completeSets = possible;
    }
    if (!Number.isFinite(completeSets) || completeSets <= 0) continue;
    for (const part of set.parts) {
      const needed = completeSets * part.quantity;
      const prev = reserves.get(part.itemId) ?? 0;
      if (needed > prev) reserves.set(part.itemId, needed);
    }
  }
  return reserves;
}

export function classifyDucatsTier(ducatsPerPlat: number | null): DucatsEfficiencyTier {
  if (ducatsPerPlat === null) return 'fair';
  if (ducatsPerPlat >= 10) return 'best';
  if (ducatsPerPlat >= 6) return 'good';
  if (ducatsPerPlat >= 3) return 'fair';
  return 'keep';
}

const NAME_COLLATOR = new Intl.Collator(undefined, { numeric: true });

function compareByRecommended(a: DucatsRow, b: DucatsRow): number {
  const actionableA = a.sellable > 0 && !a.blockedByPriceCap ? 1 : 0;
  const actionableB = b.sellable > 0 && !b.blockedByPriceCap ? 1 : 0;
  if (actionableB !== actionableA) return actionableB - actionableA;

  const rA = a.ducatsPerPlat;
  const rB = b.ducatsPerPlat;
  if (rA !== null && rB !== null) {
    if (Math.abs(rB - rA) > 0.001) return rB - rA;
  } else if (rA !== null || rB !== null) {
    return rA !== null ? -1 : 1;
  }

  const vaultA = a.vaulted === true ? 1 : 0;
  const vaultB = b.vaulted === true ? 1 : 0;
  if (vaultA !== vaultB) return vaultA - vaultB;

  if (b.unitDucats !== a.unitDucats) return b.unitDucats - a.unitDucats;
  const volDiff = (b.volume ?? -1) - (a.volume ?? -1);
  if (volDiff !== 0) return volDiff;
  return NAME_COLLATOR.compare(a.name, b.name) || a.id.localeCompare(b.id);
}

export function compareDucatsRows(
  a: DucatsRow,
  b: DucatsRow,
  sort: DucatsSortKey,
  descending: boolean,
): number {
  if (sort === 'recommended') {
    const cmp = compareByRecommended(a, b);
    return descending ? cmp : -cmp;
  }

  const metric = (row: DucatsRow): number | null => {
    switch (sort) {
      case 'ducatsPerPlat':
        return row.ducatsPerPlat;
      case 'totalDucats':
        return row.sellable * row.unitDucats;
      case 'unitDucats':
        return row.unitDucats;
      case 'unitPlat':
        return row.unitPlat;
      case 'sellable':
        return row.sellable;
    }
  };

  const av = metric(a);
  const bv = metric(b);
  if (av === null && bv === null) {
    return NAME_COLLATOR.compare(a.name, b.name) || a.id.localeCompare(b.id);
  }
  if (av === null) return 1;
  if (bv === null) return -1;
  const diff = descending ? bv - av : av - bv;
  if (Math.abs(diff) > 0.0001) return diff;
  return compareByRecommended(a, b);
}

export function buildDucatsPlan(
  candidates: readonly DucatsCandidateInput[],
  wmIndex: { byGameRef: ReadonlyMap<string, WmDucatsEntry>; bySlug: ReadonlyMap<string, WmDucatsEntry> },
  options: DucatsCalculatorOptions,
  overrides: Readonly<Record<string, number>> = {},
): DucatsPlanResult {
  const baseRows: DucatsRow[] = [];

  for (const item of candidates) {
    if (item.owned <= 0) continue;
    const wm =
      wmIndex.byGameRef.get(normalizeGameRef(item.id) ?? item.id) ??
      (item.slug ? wmIndex.bySlug.get(item.slug.toLowerCase()) : undefined);

    const unitDucats = wm?.ducats ?? item.ducats;
    if (!unitDucats || unitDucats <= 0) continue;

    const unitPlat = wm?.waPrice ?? wm?.medianPrice ?? finitePositive(item.localPrice);
    const priceSource: DucatsRow['priceSource'] =
      wm?.waPrice || wm?.medianPrice ? 'wm_ducats' : finitePositive(item.localPrice) ? 'local' : 'none';
    const ducatsPerPlat =
      wm?.ducatsPerPlatWa ??
      wm?.ducatsPerPlatMedian ??
      (unitPlat ? unitDucats / unitPlat : null);

    const reasons: DucatsReserveReason[] = [];
    let reserved = 0;

    if (options.keepCrafting && item.keepForCrafting > 0) {
      reserved += item.keepForCrafting;
      reasons.push('crafting');
    }
    if (options.keepListed && item.listedForSale > 0) {
      reserved += item.listedForSale;
      reasons.push('listed');
    }
    if (options.keepCompleteSets && item.completeSetReserve > 0) {
      if (item.completeSetReserve > reserved) {
        reserved = item.completeSetReserve;
      }
      reasons.push('completeSet');
    }
    if (options.minKeep > 0) {
      if (options.minKeep > reserved) {
        reserved = options.minKeep;
      }
      reasons.push('minKeep');
    }
    if (options.keepFavorites && item.favorite) {
      reserved = item.owned;
      reasons.push('favorite');
    }
    if (options.keepVaulted && item.vaulted === true) {
      reserved = item.owned;
      reasons.push('vaulted');
    }

    reserved = Math.min(item.owned, Math.max(0, reserved));
    const sellable = Math.max(0, item.owned - reserved);
    const blockedByPriceCap =
      options.maxUnitPlat !== null &&
      options.maxUnitPlat > 0 &&
      unitPlat !== null &&
      unitPlat > options.maxUnitPlat;
    if (blockedByPriceCap) {
      reasons.push('priceCap');
    }

    baseRows.push({
      id: item.id,
      name: item.name,
      zhName: item.zhName ?? item.name,
      englishName: item.englishName,
      slug: item.slug,
      parentId: item.parentId,
      owned: item.owned,
      reserved,
      sellable,
      recommendedQty: 0,
      planQty: 0,
      manualOverride: false,
      unitDucats,
      unitPlat,
      priceSource,
      ducatsPerPlat,
      wmRank: wm?.wmRank ?? null,
      volume: wm?.volume ?? null,
      positionChangeDay: wm?.positionChangeDay ?? null,
      vaulted: item.vaulted,
      favorite: item.favorite,
      reserveReasons: reasons,
      blockedByPriceCap,
      tier: classifyDucatsTier(ducatsPerPlat),
      planDucats: 0,
      planPlat: null,
    });
  }

  // Always allocate target ducats in priority-recommended order first.
  const priorityOrder = [...baseRows].sort(compareByRecommended);
  const target =
    options.targetDucats !== null && Number.isFinite(options.targetDucats) && options.targetDucats > 0
      ? Math.round(options.targetDucats)
      : null;

  if (target === null) {
    for (const row of priorityOrder) {
      row.recommendedQty = row.blockedByPriceCap ? 0 : row.sellable;
    }
  } else {
    let remaining = target;
    // Pass 1: greedy whole units in priority order without overshooting.
    for (const row of priorityOrder) {
      if (remaining <= 0) break;
      if (row.sellable <= 0 || row.blockedByPriceCap) continue;
      const take = Math.min(row.sellable, Math.floor(remaining / row.unitDucats));
      if (take > 0) {
        row.recommendedQty = take;
        remaining -= take * row.unitDucats;
      }
    }
    // Pass 2: cover final remainder with minimum platinum cost (or minimum overshoot).
    while (remaining > 0) {
      let bestRow: DucatsRow | null = null;
      let bestCost = Number.POSITIVE_INFINITY;
      let bestOvershoot = Number.POSITIVE_INFINITY;
      for (const row of priorityOrder) {
        const left = row.blockedByPriceCap ? 0 : row.sellable - row.recommendedQty;
        if (left <= 0) continue;
        const cost = row.unitPlat ?? Number.POSITIVE_INFINITY;
        const overshoot = row.unitDucats >= remaining ? row.unitDucats - remaining : Number.POSITIVE_INFINITY;
        const better =
          bestRow === null ||
          (cost < bestCost - 0.001) ||
          (Math.abs(cost - bestCost) <= 0.001 && overshoot < bestOvershoot);
        if (better) {
          bestRow = row;
          bestCost = cost;
          bestOvershoot = overshoot;
        }
      }
      if (!bestRow) break;
      bestRow.recommendedQty += 1;
      remaining -= bestRow.unitDucats;
    }
  }

  for (const row of baseRows) {
    const hasOverride = Object.prototype.hasOwnProperty.call(overrides, row.id);
    if (hasOverride) {
      const clamped = Math.max(0, Math.min(row.owned, Math.floor(overrides[row.id] ?? 0)));
      row.planQty = clamped;
      row.manualOverride = clamped !== row.recommendedQty;
    } else {
      row.planQty = row.recommendedQty;
      row.manualOverride = false;
    }
    row.planDucats = row.planQty * row.unitDucats;
    row.planPlat = row.unitPlat !== null ? row.planQty * row.unitPlat : null;
  }

  baseRows.sort((a, b) => compareDucatsRows(a, b, options.sort, options.descending));

  let totalOwnedDucats = 0;
  let totalSellableDucats = 0;
  let planDucats = 0;
  let planPlat = 0;
  let planUnpricedItems = 0;
  let planCount = 0;
  let planKinds = 0;

  for (const row of baseRows) {
    totalOwnedDucats += row.owned * row.unitDucats;
    if (!row.blockedByPriceCap) {
      totalSellableDucats += row.sellable * row.unitDucats;
    }
    if (row.planQty > 0) {
      planDucats += row.planDucats;
      planCount += row.planQty;
      planKinds += 1;
      if (row.planPlat !== null) {
        planPlat += row.planPlat;
      } else {
        planUnpricedItems += row.planQty;
      }
    }
  }

  const averageDucatsPerPlat = planPlat > 0 ? planDucats / planPlat : null;
  const targetShortfall = target !== null ? Math.max(0, target - planDucats) : 0;

  return {
    rows: baseRows,
    totalOwnedDucats,
    totalSellableDucats,
    planDucats,
    planPlat,
    planUnpricedItems,
    planCount,
    planKinds,
    averageDucatsPerPlat,
    targetReached: target === null || planDucats >= target,
    targetShortfall,
  };
}

export type KioskSearchLang = 'zh' | 'en';

export interface DucatsKioskItem {
  id: string;
  name: string;
  englishName: string;
  parentId: string | null;
  image: string;
  imageUrl: string;
  unitDucats: number;
  planQty: number;
  baselineOwned: number;
  done: boolean;
}

export interface DucatsKioskSession {
  sessionId: string;
  createdAt: string;
  targetDucats: number | null;
  cursor: number;
  searchLang: KioskSearchLang;
  items: DucatsKioskItem[];
}

export function formatKioskSearchTerm(
  name: string,
  englishName: string,
  searchLang: KioskSearchLang,
): string {
  const raw = searchLang === 'en' ? englishName || name : name || englishName;
  return raw.replace(/\s+/g, ' ').trim();
}

export function kioskItemSearchTerm(
  item: Pick<DucatsKioskItem, 'name' | 'englishName'>,
  searchLang: KioskSearchLang,
): string {
  return formatKioskSearchTerm(item.name, item.englishName, searchLang);
}

export function createDucatsKioskSession(
  plan: DucatsPlanResult,
  lookup: ReadonlyMap<string, { image: string; imageUrl: string }>,
  searchLang: KioskSearchLang,
  sessionId = `kiosk-${Date.now()}`,
  createdAt = new Date().toISOString(),
): DucatsKioskSession {
  const items: DucatsKioskItem[] = plan.rows
    .filter((r) => r.planQty > 0)
    .map((row) => {
      const artSource =
        (row.parentId ? lookup.get(row.parentId) : undefined) ?? lookup.get(row.id);
      return {
        id: row.id,
        name: row.zhName || row.name,
        englishName: row.englishName,
        parentId: row.parentId,
        image: artSource?.image ?? '',
        imageUrl: artSource?.imageUrl ?? '',
        unitDucats: row.unitDucats,
        planQty: row.planQty,
        baselineOwned: row.owned,
        done: false,
      };
    });

  return {
    sessionId,
    createdAt,
    targetDucats: plan.planDucats > 0 ? plan.planDucats : null,
    cursor: 0,
    searchLang,
    items,
  };
}

export function summarizeDucatsKioskSession(session: DucatsKioskSession): {
  totalItems: number;
  doneItems: number;
  totalDucats: number;
  doneDucats: number;
  allDone: boolean;
  activeItem: DucatsKioskItem | null;
} {
  let doneItems = 0;
  let totalDucats = 0;
  let doneDucats = 0;
  for (const item of session.items) {
    const sub = item.unitDucats * item.planQty;
    totalDucats += sub;
    if (item.done) {
      doneItems += 1;
      doneDucats += sub;
    }
  }
  const allDone = session.items.length > 0 && doneItems === session.items.length;
  const activeItem =
    session.cursor >= 0 && session.cursor < session.items.length
      ? session.items[session.cursor]
      : null;
  return {
    totalItems: session.items.length,
    doneItems,
    totalDucats,
    doneDucats,
    allDone,
    activeItem,
  };
}

function nextPendingIndex(items: readonly DucatsKioskItem[], fromIndex: number): number {
  const n = items.length;
  if (n === 0) return 0;
  for (let offset = 1; offset <= n; offset++) {
    const idx = (fromIndex + offset) % n;
    if (!items[idx].done) return idx;
  }
  return Math.min(Math.max(0, fromIndex), n - 1);
}

export function advanceDucatsKioskCursor(
  session: DucatsKioskSession,
  markCurrentDone = true,
): { session: DucatsKioskSession; nextSearchTerm: string | null } {
  if (session.items.length === 0) {
    return { session, nextSearchTerm: null };
  }
  const currentIdx = Math.min(Math.max(0, session.cursor), session.items.length - 1);
  const nextItems = session.items.map((item, idx) =>
    idx === currentIdx && markCurrentDone ? { ...item, done: true } : item,
  );
  const allDone = nextItems.every((i) => i.done);
  const nextCursor = allDone ? currentIdx : nextPendingIndex(nextItems, currentIdx);
  const nextSession: DucatsKioskSession = {
    ...session,
    cursor: nextCursor,
    items: nextItems,
  };
  const nextSearchTerm = allDone
    ? null
    : kioskItemSearchTerm(nextItems[nextCursor], session.searchLang);
  return { session: nextSession, nextSearchTerm };
}

export function selectDucatsKioskIndex(
  session: DucatsKioskSession,
  index: number,
): { session: DucatsKioskSession; searchTerm: string | null } {
  if (index < 0 || index >= session.items.length) {
    return { session, searchTerm: null };
  }
  const nextSession: DucatsKioskSession = { ...session, cursor: index };
  return {
    session: nextSession,
    searchTerm: kioskItemSearchTerm(session.items[index], session.searchLang),
  };
}

export function toggleDucatsKioskItemDone(
  session: DucatsKioskSession,
  index: number,
): DucatsKioskSession {
  if (index < 0 || index >= session.items.length) return session;
  const nextItems = session.items.map((item, idx) =>
    idx === index ? { ...item, done: !item.done } : item,
  );
  return { ...session, items: nextItems };
}

export function reconcileDucatsKioskWithCounts(
  session: DucatsKioskSession,
  liveCounts: Readonly<Record<string, number>> | null | undefined,
): { session: DucatsKioskSession; changed: boolean; nextSearchTerm: string | null } {
  if (!liveCounts || session.items.length === 0) {
    return { session, changed: false, nextSearchTerm: null };
  }
  let changed = false;
  const nextItems = session.items.map((item) => {
    if (item.done) return item;
    const live = liveCounts[item.id] ?? 0;
    if (item.baselineOwned - live >= item.planQty) {
      changed = true;
      return { ...item, done: true };
    }
    return item;
  });
  if (!changed) {
    return { session, changed: false, nextSearchTerm: null };
  }
  const currentIdx = Math.min(Math.max(0, session.cursor), nextItems.length - 1);
  const allDone = nextItems.every((i) => i.done);
  const nextCursor =
    !allDone && nextItems[currentIdx].done
      ? nextPendingIndex(nextItems, currentIdx)
      : currentIdx;
  const nextSession: DucatsKioskSession = {
    ...session,
    cursor: nextCursor,
    items: nextItems,
  };
  const nextSearchTerm =
    !allDone && nextCursor !== currentIdx
      ? kioskItemSearchTerm(nextItems[nextCursor], session.searchLang)
      : null;
  return { session: nextSession, changed: true, nextSearchTerm };
}

export interface BaroManifestCandidate {
  key: string;
  itemId: string;
  name: string;
  ducatsCost: number;
  creditsCost: number;
  ownedCount: number | null;
  owned: boolean;
}

export interface BaroDeficitSummary {
  selectedCount: number;
  unownedCount: number;
  selectedDucats: number;
  selectedCredits: number;
  currentDucats: number;
  deficitDucats: number;
}

export function computeBaroDeficit(
  items: readonly BaroManifestCandidate[],
  selectedKeys: ReadonlySet<string>,
  currentDucats: number | null | undefined,
): BaroDeficitSummary {
  let selectedCount = 0;
  let unownedCount = 0;
  let selectedDucats = 0;
  let selectedCredits = 0;
  for (const item of items) {
    if (!item.owned) unownedCount += 1;
    if (selectedKeys.has(item.key)) {
      selectedCount += 1;
      selectedDucats += Math.max(0, item.ducatsCost);
      selectedCredits += Math.max(0, item.creditsCost);
    }
  }
  const held =
    typeof currentDucats === 'number' && Number.isFinite(currentDucats) && currentDucats > 0
      ? Math.floor(currentDucats)
      : 0;
  return {
    selectedCount,
    unownedCount,
    selectedDucats,
    selectedCredits,
    currentDucats: held,
    deficitDucats: Math.max(0, selectedDucats - held),
  };
}
