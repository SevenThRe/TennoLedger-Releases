import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFarmCatalog,
  buildFarmRoutes,
  collectAutoGoals,
  estimateExpectedLoops,
  filterAndSortFarmRoutes,
  normalizeDropLocation,
  parseRewardAmount,
  suggestFarmStops,
  type FarmCatalogItem,
} from '../src/farmRoutesModel.ts';

const sampleCatalog: FarmCatalogItem[] = [
  {
    id: '/Lotus/Mods/ConditionOverload',
    name: 'Condition Overload',
    zh: '异况超量',
    kind: 'mod',
    category: 'Melee Mod',
    drops: [
      { location: 'Uranus/Ophelia (Survival), Rotation C', chance: 10 },
      { location: 'Deimos/Cambion Drift (Level 40 - 60 Bounty), Rotation A', chance: 15 },
    ],
  },
  {
    id: '/Lotus/Resources/Tellurium',
    name: 'Tellurium',
    zh: '碲',
    kind: 'resource',
    category: 'resource',
    drops: [
      { location: 'Uranus/Ophelia (Survival)', rotation: 'C', chance: 12, reward: '2X Tellurium' },
      { location: 'Planet: Uranus', chance: 4 },
    ],
  },
  {
    id: '/Lotus/Mods/BloodRush',
    name: 'Blood Rush',
    zh: '急进猛突',
    kind: 'mod',
    category: 'Melee Mod',
    drops: [
      { location: 'Deimos/Cambion Drift (Level 40 - 60 Bounty), Rotation A', chance: 20 },
      { location: 'Lua/Pavlov (Spy), Rotation A', chance: 12.18 },
    ],
  },
  {
    id: '/Lotus/Items/NoDropItem',
    name: 'Quest Only Item',
    zh: '任务专属物品',
    kind: 'item',
    category: 'warframe',
    drops: [],
  },
];

test('normalizeDropLocation extracts rotations, normalizes relic variants, and classifies sources', () => {
  const a = normalizeDropLocation('Uranus/Ophelia (Survival), Rotation C');
  const b = normalizeDropLocation('Uranus/Ophelia (Survival)', 'c');
  assert.equal(a.key, b.key);
  assert.equal(a.location, 'Uranus/Ophelia (Survival)');
  assert.equal(a.rotation, 'C');
  assert.equal(a.sourceKind, 'activity');

  const region = normalizeDropLocation('Planet: Ceres');
  assert.equal(region.sourceKind, 'region');
  assert.equal(region.location, 'Ceres');

  const relic = normalizeDropLocation('Neo D6 Relic (Radiant)');
  assert.equal(relic.sourceKind, 'relic');
  assert.equal(relic.location, 'Neo D6 Relic');

  const enemy = normalizeDropLocation('Corrupted Heavy Gunner');
  assert.equal(enemy.sourceKind, 'other');
});

test('parseRewardAmount and estimateExpectedLoops calculate expected attempts accurately', () => {
  assert.equal(parseRewardAmount('15X Gorgaricus Spore'), 15);
  assert.equal(parseRewardAmount('2× Tellurium'), 2);
  assert.equal(parseRewardAmount('1,000x Credits'), 1000);
  assert.equal(parseRewardAmount('Condition Overload'), 1);

  assert.equal(estimateExpectedLoops(25, 1, 1), 4);
  assert.equal(estimateExpectedLoops(10, 5, 2), 30); // ceil(5/2)=3 bundles / 0.10 = 30
  assert.equal(estimateExpectedLoops(0, 5, 1), null);
  assert.equal(estimateExpectedLoops(null, 5, 1), null);
});

test('buildFarmRoutes aggregates overlapping nodes across items, scores by target count then combined chance, and flags uncovered targets', () => {
  const result = buildFarmRoutes(
    sampleCatalog,
    {
      complete: true,
      counts: { '/Lotus/Resources/Tellurium': 1 },
      upgradeCountsByRank: {},
    },
    [
      { id: '/Lotus/Mods/ConditionOverload', quantity: 1 },
      { id: '/Lotus/Resources/Tellurium', quantity: 5 },
      { id: '/Lotus/Mods/BloodRush', quantity: 1 },
      { id: '/Lotus/Items/NoDropItem', quantity: 1 },
    ],
  );

  assert.equal(result.inventoryKnown, true);
  assert.deepEqual(result.uncoveredTargetIds, ['/Lotus/Items/NoDropItem']);

  // Both Deimos Bounty Rot A (CO 15% + BR 20% => combined 32%) and Uranus/Ophelia Rot C (CO 10% + Tellurium 12% => combined 20.8%) cover 2 targets.
  // Deimos Bounty has higher combined drop probability so it ranks #1.
  assert.equal(result.routes[0].targetCount, 2);
  assert.equal(result.routes[0].location, 'Deimos/Cambion Drift (Level 40 - 60 Bounty)');
  assert.equal(result.routes[0].combinedChance, 32);

  assert.equal(result.routes[1].targetCount, 2);
  assert.equal(result.routes[1].location, 'Uranus/Ophelia (Survival)');
  assert.equal(result.routes[1].rotation, 'C');
  assert.equal(result.routes[1].combinedChance, 20.8);

  const telluriumReward = result.routes[1].rewards.find(
    reward => reward.itemId === '/Lotus/Resources/Tellurium',
  );
  assert.ok(telluriumReward);
  assert.equal(telluriumReward.missing, 4);
  assert.equal(telluriumReward.rates[0].amount, 2);
  assert.equal(telluriumReward.expectedLoops, 16.7); // ceil(4/2)=2 / 0.12 = 16.666 -> 16.7
});

test('suggestFarmStops greedily covers all coverable targets with minimal stops and respects existing stops', () => {
  const result = buildFarmRoutes(
    sampleCatalog,
    { complete: true, counts: {}, upgradeCountsByRank: {} },
    [
      { id: '/Lotus/Mods/ConditionOverload', quantity: 1 },
      { id: '/Lotus/Resources/Tellurium', quantity: 2 },
      { id: '/Lotus/Mods/BloodRush', quantity: 1 },
    ],
  );

  // Two stops cover all 3 targets: Deimos Bounty (CO + Blood Rush) + Uranus/Ophelia Rot C (Tellurium + CO)
  assert.equal(result.suggestedStopKeys.length, 2);
  assert.equal(result.suggestedStopKeys[0], result.routes[0].key);
  assert.equal(result.suggestedStopKeys[1], result.routes[1].key);

  // If Deimos Bounty is already saved, suggestFarmStops only adds Uranus/Ophelia Rot C
  const additions = suggestFarmStops(result.routes, [result.routes[0].key], 12);
  assert.deepEqual(additions, [result.routes[1].key]);
});

test('collectAutoGoals includes favorited items and unowned mods without duplicating', () => {
  const goals = collectAutoGoals(
    sampleCatalog,
    {
      complete: true,
      counts: { '/Lotus/Resources/Tellurium': 3 },
      upgradeCountsByRank: { '/Lotus/Mods/BloodRush': { '0': 1 } },
      favorites: ['/Lotus/Mods/ConditionOverload', '/Lotus/Resources/Tellurium'],
    },
    {
      includeFavorites: true,
      includeUnownedMods: true,
    },
  );

  const byId = new Map(goals.map(g => [g.id, g]));
  assert.equal(byId.get('/Lotus/Mods/ConditionOverload')?.fromFavorites, true);
  assert.equal(byId.get('/Lotus/Mods/ConditionOverload')?.fromUnowned, true);
  assert.equal(byId.get('/Lotus/Resources/Tellurium')?.quantity, 4);
  assert.equal(byId.has('/Lotus/Mods/BloodRush'), false);
});

test('filterAndSortFarmRoutes filters by sourceKind, focusedTargetId, and search query', () => {
  const result = buildFarmRoutes(
    sampleCatalog,
    { complete: true, counts: {}, upgradeCountsByRank: {} },
    [
      { id: '/Lotus/Mods/ConditionOverload', quantity: 1 },
      { id: '/Lotus/Resources/Tellurium', quantity: 2 },
      { id: '/Lotus/Mods/BloodRush', quantity: 1 },
    ],
  );

  const regionOnly = filterAndSortFarmRoutes(result.routes, { sourceKind: 'region' });
  assert.equal(regionOnly.length, 1);
  assert.equal(regionOnly[0].location, 'Uranus');

  const focused = filterAndSortFarmRoutes(result.routes, {
    focusedTargetId: '/Lotus/Mods/BloodRush',
  });
  assert.equal(focused.length, 2);
  assert.ok(focused.every(route => route.rewards.some(r => r.itemId === '/Lotus/Mods/BloodRush')));

  const byName = filterAndSortFarmRoutes(result.routes, {
    search: 'ophelia',
    ordering: 'name',
  });
  assert.equal(byName.length, 1);
  assert.equal(byName[0].location, 'Uranus/Ophelia (Survival)');
});

test('buildFarmCatalog merges mods, resources, item details, and unvaulted relic drops', () => {
  const catalog = buildFarmCatalog({
    mods: [
      {
        id: '/Lotus/Mods/Flow',
        category: 'Warframe Mod',
        sources: [{ location: 'Earth/Lith (Defense), Rotation C', chance: 7.5 }],
      },
    ],
    items: [
      { id: '/Lotus/Mods/Flow', name: 'Flow', zh: '川流不息', category: 'mod' },
      { id: '/Lotus/Parts/PrimeChassis', name: 'Ash Prime Chassis', zh: 'Ash Prime 机体', category: 'component' },
    ],
    relics: [
      {
        base: 'Lith A1',
        refinement: 'Intact',
        vaulted: false,
        rewards: [{ id: '/Lotus/Parts/PrimeChassis', chance: 11 }],
        drops: [{ location: 'Earth/Lith (Defense), Rotation C', chance: 14.29 }],
      },
      {
        base: 'Lith V9',
        refinement: 'Intact',
        vaulted: true,
        rewards: [{ id: '/Lotus/Parts/PrimeChassis', chance: 11 }],
        drops: [{ location: 'Mars/Olympus (Disruption), Rotation A', chance: 14.29 }],
      },
    ],
  });

  const plan = buildFarmRoutes(
    catalog,
    { complete: true, counts: {}, upgradeCountsByRank: {} },
    [
      { id: '/Lotus/Mods/Flow', quantity: 1 },
      { id: '/Lotus/Parts/PrimeChassis', quantity: 1 },
    ],
  );

  assert.equal(plan.routes.length, 1);
  assert.equal(plan.routes[0].location, 'Earth/Lith (Defense)');
  assert.equal(plan.routes[0].targetCount, 2);
  const primeReward = plan.routes[0].rewards.find(r => r.itemId === '/Lotus/Parts/PrimeChassis');
  assert.equal(primeReward?.rates[0].relicName, 'Lith A1 Relic');
});
