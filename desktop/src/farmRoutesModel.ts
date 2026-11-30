export type FarmDropRecord = {
  location: string;
  chance: number | null;
  reward?: string | null;
  rotation?: string | null;
  relicName?: string | null;
};

export type FarmItemKind = 'mod' | 'resource' | 'arcane' | 'item';

export type FarmSourceKind = 'activity' | 'relic' | 'region' | 'other';

export type FarmCatalogItem = {
  id: string;
  name: string;
  zh?: string;
  kind: FarmItemKind;
  category: string;
  drops: readonly FarmDropRecord[];
};

export type FarmGoalInput = {
  id: string;
  quantity: number;
  paused?: boolean;
  fromFavorites?: boolean;
  fromUnowned?: boolean;
};

export type FarmInventoryInput = {
  complete?: boolean;
  counts?: Readonly<Record<string, number>>;
  upgradeCountsByRank?: Readonly<Record<string, Readonly<Record<string, number>> | null>> | null;
  favorites?: readonly string[];
} | null;

export type FarmResolvedTarget = {
  id: string;
  name: string;
  zh?: string;
  kind: FarmItemKind;
  category: string;
  owned: number | null;
  known: boolean;
  quantity: number;
  missing: number;
  paused: boolean;
  fromFavorites: boolean;
  fromUnowned: boolean;
  sourceCount: number;
};

export type FarmRouteRate = {
  reward: string;
  chance: number | null;
  amount: number;
  expectedLoops: number | null;
  relicName: string | null;
};

export type FarmRouteReward = {
  itemId: string;
  name: string;
  zh?: string;
  kind: FarmItemKind;
  missing: number;
  known: boolean;
  bestChance: number | null;
  expectedLoops: number | null;
  rates: FarmRouteRate[];
};

export type FarmRoute = {
  key: string;
  location: string;
  rotation: string | null;
  sourceKind: FarmSourceKind;
  targetCount: number;
  combinedChance: number | null;
  score: number;
  rewards: FarmRouteReward[];
};

export type FarmRoutesOrdering = 'overlap' | 'chance' | 'name';

export type FarmRoutesResult = {
  inventoryKnown: boolean;
  targets: FarmResolvedTarget[];
  activeTargetIds: string[];
  uncoveredTargetIds: string[];
  routes: FarmRoute[];
  suggestedStopKeys: string[];
};

const REGION_NAMES = new Set([
  'earth',
  'venus',
  'mercury',
  'mars',
  'phobos',
  'ceres',
  'jupiter',
  'europa',
  'saturn',
  'uranus',
  'neptune',
  'pluto',
  'sedna',
  'eris',
  'void',
  'deimos',
  'lua',
  'kuva fortress',
  'zariman',
  'duviri',
  'hollvania',
]);

const ACTIVITY_HINT =
  /\((?:[^)]+)\)|bounty|sanctuary onslaught|arbitration|circuit|duviri|skirmish|sortie|archon|netracell|deep archimedea|temporal archimedea|alchemy|conjunction|void cascade|void flood|void armageddon|disruption|defense|survival|interception|excavation|spy|sabotage|capture|exterminate|mobile defense|assassination|defection|infested salvage|hijack|rescue|rush|pursuit/i;

const RELIC_LOCATION = /^(.+?\bRelic)(?:\s*\((?:Intact|Exceptional|Flawless|Radiant)\))?$/i;

export function parseRewardAmount(label?: string | null): number {
  if (!label) return 1;
  const match = label.trim().match(/^([\d,]+)\s*[x×]\s+/i);
  if (!match) return 1;
  const amount = Number(match[1].replace(/,/g, ''));
  return Number.isSafeInteger(amount) && amount > 0 ? amount : 1;
}

export function estimateExpectedLoops(
  chance: number | null,
  missing: number,
  amount = 1,
): number | null {
  if (
    chance === null ||
    !Number.isFinite(chance) ||
    chance <= 0 ||
    chance > 100 ||
    !Number.isFinite(missing) ||
    missing <= 0 ||
    !Number.isSafeInteger(amount) ||
    amount <= 0
  ) {
    return null;
  }
  const loops = Math.ceil(missing / amount) / (chance / 100);
  return Number.isFinite(loops) ? Math.round(loops * 10) / 10 : null;
}

export function normalizeDropLocation(
  rawLocation: string,
  explicitRotation?: string | null,
  relicName?: string | null,
): { key: string; location: string; rotation: string | null; sourceKind: FarmSourceKind } {
  let location = rawLocation.trim().replace(/\s+/g, ' ');
  let rotation = explicitRotation?.trim().toUpperCase() || null;

  const rotMatch = location.match(/,\s*Rotation\s+([A-Z0-9]+)\s*$/i);
  if (rotMatch) {
    if (!rotation) rotation = rotMatch[1].toUpperCase();
    location = location.slice(0, rotMatch.index).trim();
  }

  let sourceKind: FarmSourceKind;
  const relicMatch = location.match(RELIC_LOCATION);
  if (relicMatch && !relicName) {
    location = relicMatch[1].trim();
    sourceKind = 'relic';
  } else if (/^Planet:\s*/i.test(location) || REGION_NAMES.has(location.toLowerCase())) {
    location = location.replace(/^Planet:\s*/i, '').trim();
    sourceKind = 'region';
  } else if (location.includes('/') || rotation !== null || ACTIVITY_HINT.test(location)) {
    sourceKind = 'activity';
  } else {
    sourceKind = 'other';
  }

  const key = `${sourceKind}|${location.toLowerCase()}|${rotation ?? ''}`;
  return { key, location, rotation, sourceKind };
}

export function resolveOwnedCount(
  item: Pick<FarmCatalogItem, 'id' | 'kind'>,
  inventory: FarmInventoryInput,
): { owned: number | null; known: boolean } {
  if (!inventory) return { owned: null, known: false };

  if (item.kind === 'mod' || item.kind === 'arcane') {
    const rankMap = inventory.upgradeCountsByRank?.[item.id];
    if (rankMap && typeof rankMap === 'object') {
      let total = 0;
      for (const value of Object.values(rankMap)) {
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
          total += value;
        }
      }
      return { owned: total, known: true };
    }
    if (inventory.upgradeCountsByRank != null && rankMap === undefined) {
      const fallback = inventory.counts?.[item.id];
      if (typeof fallback === 'number' && Number.isFinite(fallback) && fallback >= 0) {
        return { owned: fallback, known: true };
      }
      return { owned: 0, known: true };
    }
  }

  const count = inventory.counts?.[item.id];
  if (typeof count === 'number' && Number.isFinite(count) && count >= 0) {
    return { owned: count, known: true };
  }
  if (inventory.complete === true) {
    return { owned: 0, known: true };
  }
  return { owned: null, known: false };
}

function sanitizeChance(chance: number | null | undefined): number | null {
  if (typeof chance !== 'number' || !Number.isFinite(chance) || chance < 0 || chance > 100) {
    return null;
  }
  return Math.round(chance * 100) / 100;
}

export function collectAutoGoals(
  catalog: readonly FarmCatalogItem[],
  inventory: FarmInventoryInput,
  options: {
    includeFavorites?: boolean;
    includeUnownedMods?: boolean;
    extraDemandMissing?: Readonly<Record<string, number>>;
  },
): FarmGoalInput[] {
  const byId = new Map<string, FarmGoalInput>();
  const favoriteSet = new Set(inventory?.favorites ?? []);

  const upsert = (goal: FarmGoalInput) => {
    const existing = byId.get(goal.id);
    if (!existing) {
      byId.set(goal.id, { ...goal });
      return;
    }
    existing.quantity = Math.max(existing.quantity, goal.quantity);
    existing.fromFavorites = Boolean(existing.fromFavorites || goal.fromFavorites);
    existing.fromUnowned = Boolean(existing.fromUnowned || goal.fromUnowned);
  };

  if (options.includeFavorites) {
    for (const item of catalog) {
      if (favoriteSet.has(item.id)) {
        const { owned } = resolveOwnedCount(item, inventory);
        const desired = item.kind === 'resource' ? Math.max(1, (owned ?? 0) + 1) : 1;
        upsert({ id: item.id, quantity: desired, fromFavorites: true });
      }
    }
    if (options.extraDemandMissing) {
      for (const [id, missing] of Object.entries(options.extraDemandMissing)) {
        if (!Number.isFinite(missing) || missing <= 0) continue;
        const item = catalog.find(entry => entry.id === id);
        if (!item) continue;
        const { owned } = resolveOwnedCount(item, inventory);
        upsert({
          id,
          quantity: (owned ?? 0) + Math.ceil(missing),
          fromFavorites: true,
        });
      }
    }
  }

  if (options.includeUnownedMods) {
    for (const item of catalog) {
      if (item.kind !== 'mod' || item.drops.length === 0) continue;
      const { owned, known } = resolveOwnedCount(item, inventory);
      if (known && owned === 0) {
        upsert({ id: item.id, quantity: 1, fromUnowned: true });
      }
    }
  }

  return [...byId.values()];
}

export function suggestFarmStops(
  routes: readonly FarmRoute[],
  existingStopKeys: readonly string[] = [],
  maxStops = 12,
): string[] {
  const cap = Math.max(0, Math.min(24, maxStops));
  const byKey = new Map(routes.map(route => [route.key, route]));
  const chosen: string[] = [];
  const chosenSet = new Set<string>();
  const covered = new Set<string>();

  for (const key of existingStopKeys) {
    if (chosenSet.has(key) || chosen.length >= cap) continue;
    chosenSet.add(key);
    const route = byKey.get(key);
    if (route) {
      for (const reward of route.rewards) covered.add(reward.itemId);
    }
  }

  while (chosenSet.size < cap) {
    let bestRoute: FarmRoute | null = null;
    let bestGain = 0;

    for (const route of routes) {
      if (chosenSet.has(route.key)) continue;
      let gain = 0;
      for (const reward of route.rewards) {
        if (!covered.has(reward.itemId)) gain++;
      }
      if (gain === 0) continue;

      if (
        !bestRoute ||
        gain > bestGain ||
        (gain === bestGain && route.score > bestRoute.score) ||
        (gain === bestGain &&
          route.score === bestRoute.score &&
          route.location.localeCompare(bestRoute.location) < 0)
      ) {
        bestRoute = route;
        bestGain = gain;
      }
    }

    if (!bestRoute) break;
    chosen.push(bestRoute.key);
    chosenSet.add(bestRoute.key);
    for (const reward of bestRoute.rewards) covered.add(reward.itemId);
  }

  return chosen;
}

export function buildFarmRoutes(
  catalog: readonly FarmCatalogItem[],
  inventory: FarmInventoryInput,
  goals: readonly FarmGoalInput[],
  options: { maxSuggestedStops?: number } = {},
): FarmRoutesResult {
  const itemById = new Map(catalog.map(item => [item.id, item]));
  const mergedGoals = new Map<string, FarmGoalInput>();

  for (const goal of goals) {
    if (!goal.id || !Number.isFinite(goal.quantity) || goal.quantity < 1) continue;
    const quantity = Math.min(1_000_000_000, Math.floor(goal.quantity));
    const prev = mergedGoals.get(goal.id);
    if (!prev) {
      mergedGoals.set(goal.id, {
        id: goal.id,
        quantity,
        paused: Boolean(goal.paused),
        fromFavorites: Boolean(goal.fromFavorites),
        fromUnowned: Boolean(goal.fromUnowned),
      });
    } else {
      prev.quantity = Math.max(prev.quantity, quantity);
      prev.paused = Boolean(prev.paused && goal.paused);
      prev.fromFavorites = Boolean(prev.fromFavorites || goal.fromFavorites);
      prev.fromUnowned = Boolean(prev.fromUnowned || goal.fromUnowned);
    }
  }

  const targets: FarmResolvedTarget[] = [];
  for (const goal of mergedGoals.values()) {
    const item = itemById.get(goal.id);
    if (!item) continue;
    const { owned, known } = resolveOwnedCount(item, inventory);
    const missing = known && owned !== null ? Math.max(0, goal.quantity - owned) : goal.quantity;
    targets.push({
      id: item.id,
      name: item.name,
      zh: item.zh,
      kind: item.kind,
      category: item.category,
      owned,
      known,
      quantity: goal.quantity,
      missing,
      paused: Boolean(goal.paused),
      fromFavorites: Boolean(goal.fromFavorites),
      fromUnowned: Boolean(goal.fromUnowned),
      sourceCount: item.drops.length,
    });
  }

  targets.sort(
    (a, b) =>
      Number(a.paused) - Number(b.paused) ||
      Number(b.missing > 0) - Number(a.missing > 0) ||
      a.name.localeCompare(b.name),
  );

  const activeTargets = targets.filter(target => !target.paused && target.missing > 0);
  const routeMap = new Map<
    string,
    {
      key: string;
      location: string;
      rotation: string | null;
      sourceKind: FarmSourceKind;
      rewards: Map<
        string,
        {
          target: FarmResolvedTarget;
          rates: Map<string, FarmRouteRate>;
        }
      >;
    }
  >();

  const coveredIds = new Set<string>();

  for (const target of activeTargets) {
    const item = itemById.get(target.id);
    if (!item) continue;
    for (const drop of item.drops) {
      if (!drop.location || !drop.location.trim()) continue;
      const normalized = normalizeDropLocation(drop.location, drop.rotation, drop.relicName);
      if (!normalized.location) continue;

      let route = routeMap.get(normalized.key);
      if (!route) {
        route = {
          key: normalized.key,
          location: normalized.location,
          rotation: normalized.rotation,
          sourceKind: normalized.sourceKind,
          rewards: new Map(),
        };
        routeMap.set(normalized.key, route);
      }

      let rewardEntry = route.rewards.get(target.id);
      if (!rewardEntry) {
        rewardEntry = { target, rates: new Map() };
        route.rewards.set(target.id, rewardEntry);
      }

      const chance = sanitizeChance(drop.chance);
      const rewardLabel = (drop.reward && drop.reward.trim()) || target.name;
      const amount = drop.relicName ? 1 : parseRewardAmount(drop.reward);
      const expectedLoops = estimateExpectedLoops(
        chance,
        drop.relicName ? 1 : target.missing,
        amount,
      );
      const relicName = drop.relicName?.trim() || null;
      const rateKey = `${rewardLabel.toLowerCase()}|${chance ?? ''}|${relicName ?? ''}`;
      if (!rewardEntry.rates.has(rateKey)) {
        rewardEntry.rates.set(rateKey, {
          reward: rewardLabel,
          chance,
          amount,
          expectedLoops,
          relicName,
        });
      }
      coveredIds.add(target.id);
    }
  }

  const routes: FarmRoute[] = [];
  for (const acc of routeMap.values()) {
    const rewards: FarmRouteReward[] = [];
    let missProduct = 1;
    let hasChance = false;

    for (const entry of acc.rewards.values()) {
      const rates = [...entry.rates.values()].sort(
        (a, b) => (b.chance ?? -1) - (a.chance ?? -1) || a.reward.localeCompare(b.reward),
      );
      const finiteChances = rates
        .map(rate => rate.chance)
        .filter((value): value is number => value !== null);
      const bestChance = finiteChances.length > 0 ? Math.max(...finiteChances) : null;
      const finiteLoops = rates
        .map(rate => rate.expectedLoops)
        .filter((value): value is number => value !== null);
      const expectedLoops = finiteLoops.length > 0 ? Math.min(...finiteLoops) : null;

      if (bestChance !== null && bestChance > 0) {
        hasChance = true;
        missProduct *= 1 - Math.min(100, bestChance) / 100;
      }

      rewards.push({
        itemId: entry.target.id,
        name: entry.target.name,
        zh: entry.target.zh,
        kind: entry.target.kind,
        missing: entry.target.missing,
        known: entry.target.known,
        bestChance,
        expectedLoops,
        rates,
      });
    }

    rewards.sort(
      (a, b) => (b.bestChance ?? -1) - (a.bestChance ?? -1) || a.name.localeCompare(b.name),
    );

    const combinedChance = hasChance
      ? Math.round((1 - missProduct) * 10000) / 100
      : null;
    const targetCount = rewards.length;
    const score = Math.round((targetCount * 100 + (combinedChance ?? 0)) * 100) / 100;

    routes.push({
      key: acc.key,
      location: acc.location,
      rotation: acc.rotation,
      sourceKind: acc.sourceKind,
      targetCount,
      combinedChance,
      score,
      rewards,
    });
  }

  routes.sort(
    (a, b) =>
      b.targetCount - a.targetCount ||
      b.score - a.score ||
      a.location.localeCompare(b.location) ||
      (a.rotation ?? '').localeCompare(b.rotation ?? ''),
  );

  const inventoryKnown = Boolean(
    inventory &&
      (inventory.complete === true ||
        inventory.upgradeCountsByRank != null ||
        (inventory.counts && Object.keys(inventory.counts).length > 0)),
  );

  const activeTargetIds = activeTargets.map(target => target.id);
  const uncoveredTargetIds = activeTargetIds.filter(id => !coveredIds.has(id));
  const suggestedStopKeys = suggestFarmStops(routes, [], options.maxSuggestedStops ?? 12);

  return {
    inventoryKnown,
    targets,
    activeTargetIds,
    uncoveredTargetIds,
    routes,
    suggestedStopKeys,
  };
}

export function filterAndSortFarmRoutes(
  routes: readonly FarmRoute[],
  options: {
    search?: string;
    sourceKind?: '' | FarmSourceKind;
    focusedTargetId?: string;
    ordering?: FarmRoutesOrdering;
    translateLocation?: (location: string) => string;
  },
): FarmRoute[] {
  const words = (options.search ?? '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const ordering = options.ordering ?? 'overlap';
  const translate = options.translateLocation;

  const filtered = routes.filter(route => {
    if (options.sourceKind && route.sourceKind !== options.sourceKind) return false;
    if (
      options.focusedTargetId &&
      !route.rewards.some(reward => reward.itemId === options.focusedTargetId)
    ) {
      return false;
    }
    if (words.length > 0) {
      const hayParts = [
        route.location,
        translate ? translate(route.location) : '',
        route.rotation ? `rotation ${route.rotation}` : '',
        ...route.rewards.flatMap(reward => [
          reward.name,
          reward.zh ?? '',
          ...reward.rates.map(rate => rate.reward),
        ]),
      ];
      const haystack = hayParts.join(' ').toLowerCase();
      if (!words.every(word => haystack.includes(word))) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (ordering === 'name') {
      return (
        a.location.localeCompare(b.location) ||
        (a.rotation ?? '').localeCompare(b.rotation ?? '')
      );
    }
    if (ordering === 'chance') {
      return (
        (b.combinedChance ?? -1) - (a.combinedChance ?? -1) ||
        b.targetCount - a.targetCount ||
        a.location.localeCompare(b.location)
      );
    }
    return (
      b.targetCount - a.targetCount ||
      b.score - a.score ||
      a.location.localeCompare(b.location) ||
      (a.rotation ?? '').localeCompare(b.rotation ?? '')
    );
  });
}

export type FarmCatalogSourcesInput = {
  mods?: readonly {
    id: string;
    category: string;
    sources?: readonly {
      location: string;
      chance: number | null;
      reward?: string | null;
      rotation?: string | null;
    }[];
  }[];
  items?: readonly {
    id: string;
    name: string;
    zh?: string;
    category: string;
  }[];
  itemDetails?: Readonly<
    Record<
      string,
      {
        drops?: readonly { location: string; chance: number; type?: string }[];
      }
    >
  >;
  resourceDropSources?: Readonly<
    Record<
      string,
      readonly {
        location: string;
        chance: number | null;
        reward?: string;
        rotation?: string;
      }[]
    >
  >;
  relics?: readonly {
    base: string;
    refinement: string;
    vaulted: boolean | null;
    rewards: readonly { id: string; chance: number }[];
    drops?: readonly { location: string; chance: number }[];
  }[];
};

function inferKind(category: string, isMod: boolean, isResource: boolean): FarmItemKind {
  if (isMod || category === 'mod') return 'mod';
  if (category === 'arcane') return 'arcane';
  if (isResource || category === 'resource') return 'resource';
  return 'item';
}

export function buildFarmCatalog(sources: FarmCatalogSourcesInput): FarmCatalogItem[] {
  const metaById = new Map<string, { name: string; zh?: string; category: string }>();
  for (const item of sources.items ?? []) {
    metaById.set(item.id, { name: item.name, zh: item.zh, category: item.category });
  }

  const dropsById = new Map<string, FarmDropRecord[]>();
  const modIds = new Set<string>();
  const resourceIds = new Set<string>();

  const pushDrop = (id: string, drop: FarmDropRecord) => {
    if (!drop.location || !drop.location.trim()) return;
    const list = dropsById.get(id) ?? [];
    list.push(drop);
    dropsById.set(id, list);
  };

  for (const mod of sources.mods ?? []) {
    modIds.add(mod.id);
    if (!metaById.has(mod.id)) {
      metaById.set(mod.id, {
        name: mod.id.split('/').at(-1) ?? mod.id,
        category: mod.category || 'mod',
      });
    }
    for (const src of mod.sources ?? []) {
      pushDrop(mod.id, {
        location: src.location,
        chance: src.chance,
        reward: src.reward ?? null,
        rotation: src.rotation ?? null,
      });
    }
  }

  for (const [id, drops] of Object.entries(sources.resourceDropSources ?? {})) {
    resourceIds.add(id);
    for (const drop of drops) {
      pushDrop(id, {
        location: drop.location,
        chance: drop.chance,
        reward: drop.reward ?? null,
        rotation: drop.rotation ?? null,
      });
    }
  }

  for (const [id, detail] of Object.entries(sources.itemDetails ?? {})) {
    for (const drop of detail.drops ?? []) {
      pushDrop(id, {
        location: drop.location,
        chance: drop.chance,
        reward: drop.type ?? null,
        rotation: null,
      });
    }
  }

  const seenRelicBase = new Set<string>();
  for (const relic of sources.relics ?? []) {
    if (relic.refinement !== 'Intact' || seenRelicBase.has(relic.base)) continue;
    seenRelicBase.add(relic.base);
    if (relic.vaulted === true || !relic.drops?.length) continue;
    for (const reward of relic.rewards) {
      for (const drop of relic.drops) {
        pushDrop(reward.id, {
          location: drop.location,
          chance: drop.chance,
          reward: `${relic.base} Relic`,
          rotation: null,
          relicName: `${relic.base} Relic`,
        });
      }
    }
  }

  const allIds = new Set<string>([...metaById.keys(), ...dropsById.keys()]);
  const result: FarmCatalogItem[] = [];
  for (const id of allIds) {
    const meta = metaById.get(id);
    const drops = dropsById.get(id) ?? [];
    if (!meta && drops.length === 0) continue;
    const category = meta?.category ?? (resourceIds.has(id) ? 'resource' : 'item');
    result.push({
      id,
      name: meta?.name ?? id.split('/').at(-1) ?? id,
      zh: meta?.zh,
      kind: inferKind(category, modIds.has(id), resourceIds.has(id)),
      category,
      drops,
    });
  }

  return result.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
