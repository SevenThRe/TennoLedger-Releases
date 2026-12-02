import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CRYOTIC_ITEM_ID,
  buildTodayRecommendation,
  computeCryoticNeed,
  defaultRoutineAdvisorPreferences,
  evaluateRoutineTasks,
  importPreferencesFromSubscriptions,
  parseRoutineAdvisorPreferences,
  recommendFissures,
  type RoutineCatalogItem,
} from '../src/routineModel.ts';
import { defaultSubscriptions, emptyWorld, type WorldEvent, type WorldStatus } from '../src/worldModel.ts';

const NOW = Date.parse('2026-12-02T10:00:00.000Z');
const FUTURE = new Date(NOW + 3600_000).toISOString();
const PAST = new Date(NOW - 1800_000).toISOString();

function makeFissure(overrides: Partial<WorldEvent>): WorldEvent {
  return {
    id: overrides.id ?? 'f-1',
    kind: 'fissure',
    nodeId: overrides.nodeId ?? 'SolNode1',
    node: overrides.node ?? 'E Prime',
    planet: overrides.planet ?? 'Earth',
    missionType: overrides.missionType ?? 'Extermination',
    faction: overrides.faction ?? 'Grineer',
    tier: overrides.tier ?? 'Lith',
    steelPath: overrides.steelPath ?? false,
    voidStorm: overrides.voidStorm ?? false,
    activation: PAST,
    expiry: FUTURE,
    rewards: [],
    predicted: false,
  };
}

const SAMPLE_CATALOG: RoutineCatalogItem[] = [
  {
    id: '/Lotus/Weapons/Sibear',
    name: 'Sibear',
    zh: '西伯利亚冰锤',
    category: 'melee',
    maxRank: 30,
    recipe: {
      output: 1,
      parts: [{ itemId: CRYOTIC_ITEM_ID, quantity: 30000 }],
    },
  },
  {
    id: '/Lotus/Powersuits/VaubanPrime',
    name: 'Vauban Prime',
    zh: '工程统帅 Prime',
    category: 'warframe',
    maxRank: 30,
    recipe: {
      output: 1,
      parts: [{ itemId: '/Lotus/Parts/VaubanPrimeChassis', quantity: 1 }],
    },
  },
  {
    id: '/Lotus/Parts/VaubanPrimeChassis',
    name: 'Vauban Prime Chassis',
    category: 'component',
    recipe: {
      output: 1,
      parts: [{ itemId: CRYOTIC_ITEM_ID, quantity: 9000 }],
    },
  },
];

test('computeCryoticNeed recursively sums unmastered gear and skips mastered or owned items', () => {
  const deficit = computeCryoticNeed(SAMPLE_CATALOG, {
    counts: { [CRYOTIC_ITEM_ID]: 5000 },
    ranks: {},
  });
  assert.equal(deficit.known, true);
  assert.equal(deficit.totalNeeded, 39000);
  assert.equal(deficit.owned, 5000);
  assert.equal(deficit.deficit, 34000);
  assert.equal(deficit.insufficient, true);
  assert.equal(deficit.topItems[0]?.name, 'Sibear');

  const mastered = computeCryoticNeed(SAMPLE_CATALOG, {
    counts: { [CRYOTIC_ITEM_ID]: 10000 },
    ranks: { '/Lotus/Weapons/Sibear': 30 },
  });
  assert.equal(mastered.totalNeeded, 9000);
  assert.equal(mastered.deficit, 0);
  assert.equal(mastered.insufficient, false);
});

test('recommendFissures prioritizes Excavation when Cryotic is insufficient, and falls back to preferred modes when covered', () => {
  const world: WorldStatus = {
    ...emptyWorld(),
    fissures: [
      makeFissure({ id: 'exc-sp', missionType: 'Excavation', tier: 'Lith', steelPath: true, node: 'Everest' }),
      makeFissure({ id: 'ext-sp', missionType: 'Extermination', tier: 'Axi', steelPath: true, node: 'Oxomoco' }),
      makeFissure({ id: 'def-n', missionType: 'Defense', tier: 'Meso', steelPath: false, node: 'Helene' }),
      makeFissure({ id: 'surv-n', missionType: 'Survival', tier: 'Neo', steelPath: false, node: 'Mot' }),
      makeFissure({ id: 'spy-n', missionType: 'Spy', tier: 'Lith', steelPath: false, node: 'Cambria' }),
    ],
  };

  const prefs = defaultRoutineAdvisorPreferences();
  assert.equal(prefs.includeNormal, true);
  assert.equal(prefs.includeSteelPath, true);

  // Cryotic insufficient -> Excavation wins #1
  const cryoticDeficit = computeCryoticNeed(SAMPLE_CATALOG, {
    counts: { [CRYOTIC_ITEM_ID]: 1000 },
    ranks: {},
  });
  const recDeficit = recommendFissures({
    world,
    prefs,
    cryotic: cryoticDeficit,
    now: NOW,
    en: false,
  });
  assert.equal(recDeficit.strategy, 'cryotic_excavation');
  assert.equal(recDeficit.items[0]?.event.id, 'exc-sp');
  assert.equal(recDeficit.items[0]?.reason, 'cryotic_excavation');

  // Cryotic covered -> Extermination / Defense / Survival preferred, Spy excluded
  const cryoticCovered = computeCryoticNeed(SAMPLE_CATALOG, {
    counts: { [CRYOTIC_ITEM_ID]: 50000 },
    ranks: {},
  });
  const recCovered = recommendFissures({
    world,
    prefs,
    cryotic: cryoticCovered,
    now: NOW,
    en: false,
  });
  assert.equal(recCovered.strategy, 'preferred_modes');
  assert.equal(recCovered.items[0]?.event.id, 'ext-sp');
  assert.equal(recCovered.items.some(i => i.event.missionType === 'Spy'), false);

  // Disable Steel Path -> only Normal fissures returned
  const normalOnly = recommendFissures({
    world,
    prefs: { ...prefs, includeSteelPath: false },
    cryotic: cryoticCovered,
    now: NOW,
    en: false,
  });
  assert.ok(normalOnly.items.length > 0);
  assert.ok(normalOnly.items.every(i => !i.event.steelPath));
});

test('notification subscription bridge supports both boosting in smart mode and strict subscription-only reuse', () => {
  const subs = {
    ...defaultSubscriptions(),
    fissureEnabled: true,
    fissureRules: [
      { id: 'r1', type: 'all', mode: 'Disruption', location: 'all', steelPath: 'steelPath' },
    ],
  };
  const world: WorldStatus = {
    ...emptyWorld(),
    subscriptions: subs,
    fissures: [
      makeFissure({ id: 'dis-sp', missionType: 'Disruption', tier: 'Axi', steelPath: true, node: 'Apollo' }),
      makeFissure({ id: 'ext-n', missionType: 'Extermination', tier: 'Lith', steelPath: false, node: 'E Prime' }),
    ],
  };
  const cryoticCovered = computeCryoticNeed(SAMPLE_CATALOG, {
    counts: { [CRYOTIC_ITEM_ID]: 50000 },
    ranks: {},
  });

  // Smart mode with subscription boost surfaces Disruption at top with matchedSubscription=true
  const smartBoosted = recommendFissures({
    world,
    prefs: defaultRoutineAdvisorPreferences(),
    cryotic: cryoticCovered,
    now: NOW,
    en: false,
  });
  assert.equal(smartBoosted.items[0]?.event.id, 'dis-sp');
  assert.equal(smartBoosted.items[0]?.matchedSubscription, true);

  // Strict subscriptions mode filters exclusively to subscribed rules
  const strictSubs = recommendFissures({
    world,
    prefs: { ...defaultRoutineAdvisorPreferences(), fissureSource: 'subscriptions' },
    cryotic: cryoticCovered,
    now: NOW,
    en: false,
  });
  assert.equal(strictSubs.strategy, 'subscriptions');
  assert.equal(strictSubs.items.length, 1);
  assert.equal(strictSubs.items[0]?.event.id, 'dis-sp');

  // One-click import from subscriptions copies difficulty and mode
  const imported = importPreferencesFromSubscriptions(defaultRoutineAdvisorPreferences(), subs);
  assert.equal(imported.includeNormal, false);
  assert.equal(imported.includeSteelPath, true);
  assert.deepEqual(imported.preferredFastModes, ['Disruption']);
});

test('evaluateRoutineTasks and buildTodayRecommendation track daily/weekly completion from inventory and EE.log fallback', () => {
  const world: WorldStatus = {
    ...emptyWorld(),
    sortie: {
      id: 'sortie-today',
      activation: '2026-12-01T17:00:00.000Z',
      expiry: '2026-12-02T17:00:00.000Z',
      boss: 'SORTIE_BOSS_ALAD',
      missions: [
        { node: 'SolNode49', missionType: 'MT_TERRITORY' },
        { node: 'SolNode104', missionType: 'MT_INTEL' },
        { node: 'SolNode53', missionType: 'MT_ASSASSINATION' },
      ],
    },
    fissures: [
      makeFissure({ id: 'exc-1', missionType: 'Excavation', tier: 'Lith', steelPath: false, node: 'Everest' }),
    ],
  };

  const rec = buildTodayRecommendation({
    inventory: {
      capturedAt: '2026-12-02T09:00:00.000Z',
      masteryRank: 20,
      counts: { [CRYOTIC_ITEM_ID]: 2000 },
      ranks: {},
      standing: {
        capturedAt: '2026-12-02T09:00:00.000Z',
        affiliations: [],
        dailyRemaining: { DailyAffiliation: 0, DailyAffiliationCavia: 12000 },
      },
      activity: {
        capturedAt: '2026-12-02T09:00:00.000Z',
        dailyFocusRemaining: 0,
        completedSorties: ['SolNode49'],
        periodicCompletions: [
          { tag: 'HardDaily1', completedAt: '2026-12-02T08:00:00.000Z' },
          { tag: 'HardDaily2', completedAt: '2026-12-02T08:30:00.000Z' },
          { tag: 'TreasureHuntB', completedAt: '2026-12-01T12:00:00.000Z' },
        ],
        entratiVaultCount: 2,
      },
    },
    catalog: SAMPLE_CATALOG,
    world,
    prefs: defaultRoutineAdvisorPreferences(),
    now: NOW,
    en: false,
  });

  const byId = new Map(rec.tasks.map(t => [t.id, t]));
  assert.equal(byId.get('daily:sortie')?.current, 1);
  assert.equal(byId.get('daily:sortie')?.status, 'in_progress');
  assert.equal(byId.get('daily:steel-incursions')?.current, 2);
  assert.equal(byId.get('daily:focus')?.status, 'done');
  assert.equal(byId.get('daily:standing')?.status, 'in_progress');
  assert.equal(byId.get('weekly:netracells')?.current, 2);
  assert.equal(byId.get('weekly:maroo')?.status, 'done');
  assert.match(rec.headlineZh, /永冻/);
  assert.match(rec.headlineZh, /挖掘/);
  assert.ok(rec.quickActions.length > 0);

  // EE.log session fallback when inventory is absent
  const fallbackTasks = evaluateRoutineTasks({
    inventory: null,
    world,
    sessionActivity: {
      dayKey: '2026-12-02',
      sortieStages: [1, 2, 3],
      hardDailyTags: ['HardDaily1'],
      updatedAt: '2026-12-02T09:30:00.000Z',
    },
    now: NOW,
    en: false,
  });
  const sortieFallback = fallbackTasks.find(t => t.id === 'daily:sortie');
  assert.equal(sortieFallback?.status, 'done');
  assert.equal(sortieFallback?.source, 'session_log');
});

test('parseRoutineAdvisorPreferences safely ignores malformed input', () => {
  const parsed = parseRoutineAdvisorPreferences({
    fissureSource: 'invalid',
    includeNormal: false,
    preferredFastModes: ['Extermination', 'NotAMode', 123],
  });
  assert.equal(parsed.fissureSource, 'smart');
  assert.equal(parsed.includeNormal, false);
  assert.equal(parsed.includeSteelPath, true);
  assert.deepEqual(parsed.preferredFastModes, ['Extermination']);
});


test('headline never falsely claims all complete when summary toggles are off or filters exclude fissures', () => {
  const world: WorldStatus = {
    ...emptyWorld(),
    fissures: [makeFissure({ id: 'ext-n', missionType: 'Extermination', steelPath: false })],
  };
  const rec = buildTodayRecommendation({
    inventory: {
      capturedAt: '2026-12-02T09:00:00.000Z',
      counts: { [CRYOTIC_ITEM_ID]: 50000 },
      ranks: {},
      activity: {
        capturedAt: '2026-12-02T09:00:00.000Z',
        dailyFocusRemaining: 100000,
      },
    },
    catalog: SAMPLE_CATALOG,
    world,
    prefs: {
      ...defaultRoutineAdvisorPreferences(),
      includeNormal: false,
      includeSteelPath: false,
      includeVoidStorm: false,
      includeDailyInSummary: false,
      includeWeeklyInSummary: false,
    },
    now: NOW,
    en: false,
  });
  assert.doesNotMatch(rec.headlineZh, /都已清完/);
  assert.match(rec.headlineZh, /汇总开关/);
  assert.doesNotMatch(rec.headlineEn, /routines are complete/i);
});

test('preferred fissure reason never says No Excavation up when Excavation is active, and Void Storms work independently of includeNormal', () => {
  const subsDisabled = {
    ...defaultSubscriptions(),
    fissureEnabled: false,
    fissureRules: [{ id: 'r1', type: 'all', mode: 'Survival', location: 'all', steelPath: 'all' }],
  };
  const world: WorldStatus = {
    ...emptyWorld(),
    subscriptions: subsDisabled,
    fissures: [
      makeFissure({ id: 'exc-1', missionType: 'Excavation', tier: 'Lith', steelPath: false, node: 'Everest' }),
      makeFissure({ id: 'cap-1', missionType: 'Capture', tier: 'Axi', steelPath: false, node: 'Hepit' }),
      makeFissure({ id: 'storm-1', missionType: 'Survival', tier: 'Neo', steelPath: false, voidStorm: true, node: 'Lu-Yan' }),
    ],
  };
  const cryoticDeficit = computeCryoticNeed(SAMPLE_CATALOG, {
    counts: { [CRYOTIC_ITEM_ID]: 1000 },
    ranks: {},
  });

  const rec = recommendFissures({
    world,
    prefs: defaultRoutineAdvisorPreferences(),
    cryotic: cryoticDeficit,
    now: NOW,
    en: false,
  });
  assert.equal(rec.noExcavationAvailable, false);
  const captureCard = rec.items.find(i => i.event.id === 'cap-1');
  assert.ok(captureCard);
  assert.doesNotMatch(captureCard.reasonZh, /当前无挖掘/);
  assert.doesNotMatch(captureCard.reasonEn, /No Excavation up/);

  // Void Storm alone when includeNormal & includeSteelPath are off
  const stormOnly = recommendFissures({
    world,
    prefs: {
      ...defaultRoutineAdvisorPreferences(),
      includeNormal: false,
      includeSteelPath: false,
      includeVoidStorm: true,
    },
    cryotic: cryoticDeficit,
    now: NOW,
    en: false,
  });
  assert.equal(stormOnly.items.length, 1);
  assert.equal(stormOnly.items[0]?.event.id, 'storm-1');
  assert.match(stormOnly.items[0]?.todoTemplate.title ?? '', /九重天/);

  // Subscriptions mode marks matchedSubscription consistently even when fissureEnabled is false
  const subOnly = recommendFissures({
    world,
    prefs: { ...defaultRoutineAdvisorPreferences(), fissureSource: 'subscriptions' },
    cryotic: cryoticDeficit,
    now: NOW,
    en: false,
  });
  assert.equal(subOnly.items.length, 1);
  assert.equal(subOnly.items[0]?.matchedSubscription, true);
});

test('evaluateRoutineTasks localizes bosses, adds Simaris daily, fixes Calendar/Netracells/Focus/Incursions/Stale snapshots, and localizes headlines', () => {
  const world: WorldStatus = {
    ...emptyWorld(),
    sortie: {
      id: 'sortie-2026-12-02',
      activation: '2026-12-01T17:00:00.000Z',
      expiry: '2026-12-02T17:00:00.000Z',
      boss: 'SORTIE_BOSS_ALAD',
      missions: [
        { node: 'SolNode49', missionType: 'MT_TERRITORY' },
        { node: 'SolNode104', missionType: 'MT_INTEL' },
        { node: 'SolNode53', missionType: 'MT_ASSASSINATION' },
      ],
    },
    archonHunt: {
      id: 'archon-w1',
      activation: '2026-11-30T00:00:00.000Z',
      expiry: '2026-12-07T00:00:00.000Z',
      boss: 'SORTIE_BOSS_BOREAL',
      missions: [
        { node: 'SolNode1', missionType: 'MT_MOBILE_DEFENSE' },
        { node: 'SolNode2', missionType: 'MT_DEFENSE' },
        { node: 'SolNode3', missionType: 'MT_ASSASSINATION' },
      ],
    },
    fissures: [
      makeFissure({ id: 'exc-zh', nodeId: 'SolNode1', node: 'Everest', missionType: 'Excavation', tier: 'Lith' }),
    ],
  };

  const rec = buildTodayRecommendation({
    inventory: {
      capturedAt: '2026-12-02T09:00:00.000Z',
      masteryRank: 20,
      counts: { [CRYOTIC_ITEM_ID]: 1000 },
      ranks: {},
      standing: {
        capturedAt: '2026-12-02T09:00:00.000Z',
        affiliations: [],
        dailyRemaining: {},
      },
      activity: {
        capturedAt: '2026-12-02T09:00:00.000Z',
        dailyFocusRemaining: 100000,
        simarisDailyAvailable: { scansRequired: 3, rewardStanding: 7500 },
        periodicCompletions: [
          { tag: 'HardDaily1', completedAt: '2026-12-02T08:00:00.000Z' },
          { tag: 'HardDaily2', completedAt: '2026-12-02T08:30:00.000Z' },
        ],
        entratiVaultCount: 0,
        conquestCompleted: ['EntratiLabM1', 'EntratiLabM2', 'EntratiLabM3'],
        calendarSeason: 'Winter',
        calendarCompletedDay: 14,
        calendarCompletedChallengeDay: 10,
        recentVendorPurchases: [
          { vendorType: '/Lotus/Types/StoreItems/TeshinHardMode', itemId: 'UmbraForma', numPurchased: 1 },
          { vendorType: '/Lotus/Types/StoreItems/BaroKiteer', itemId: 'PrimedMod', numPurchased: 1 },
        ],
      },
    },
    catalog: SAMPLE_CATALOG,
    world,
    worldNodes: { SolNode1: { name: 'Everest', zh: '珠穆朗玛', planetZh: '地球' } },
    prefs: defaultRoutineAdvisorPreferences(),
    sessionActivity: {
      dayKey: '2026-12-02',
      sortieKey: 'sortie-2026-12-02',
      sortieStages: [1],
      hardDailyTags: ['HardDaily3'],
      updatedAt: '2026-12-02T09:30:00.000Z',
    },
    now: NOW,
    en: false,
  });

  const byId = new Map(rec.tasks.map(t => [t.id, t]));
  assert.match(byId.get('daily:sortie')?.detailZh ?? '', /阿拉德五世/);
  assert.match(byId.get('weekly:archon')?.detailZh ?? '', /执刑官·波瑞尔/);
  assert.equal(byId.get('daily:simaris')?.status, 'todo');
  assert.equal(byId.get('daily:standing')?.status, 'unknown');
  assert.equal(byId.get('daily:steel-incursions')?.current, 3);
  assert.equal(byId.get('daily:focus')?.target, 350000);
  assert.equal(byId.get('daily:focus')?.current, 250000);
  assert.equal(byId.get('weekly:netracells')?.current, 2);
  assert.equal(byId.get('weekly:calendar')?.status, 'in_progress');
  assert.equal(byId.get('weekly:vendors')?.current, 1);
  assert.match(byId.get('weekly:vendors')?.summaryZh ?? '', /Teshin/);
  assert.match(rec.headlineZh, /珠穆朗玛/);
  assert.doesNotMatch(rec.headlineZh, /推荐刷 /);

  // Stale snapshot from 3 days ago should mark Sortie as unknown instead of Synced 0/3
  const staleTasks = evaluateRoutineTasks({
    inventory: {
      capturedAt: '2026-11-29T08:00:00.000Z',
      counts: {},
      activity: {
        capturedAt: '2026-11-29T08:00:00.000Z',
        completedSorties: [],
      },
    },
    world,
    now: NOW,
    en: false,
  });
  assert.equal(staleTasks.find(t => t.id === 'daily:sortie')?.status, 'unknown');
});
