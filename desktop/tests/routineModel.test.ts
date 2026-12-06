import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CRYOTIC_ITEM_ID,
  WARFRAME_QUEST_KEYS,
  buildTodayRecommendation,
  computeCryoticNeed,
  defaultRoutineAdvisorPreferences,
  evaluateCircuitTrackProgress,
  evaluateRoutineTasks,
  evaluateRoutineUnlocks,
  importPreferencesFromSubscriptions,
  isStandingPoolActionable,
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

test('MR 11 early-game account gates uncompleted quest tasks, Simaris daily, zero-vendor exchanges, and Steel Path fissures', () => {
  const world: WorldStatus = {
    ...emptyWorld(),
    fissures: [
      makeFissure({ id: 'axi-sp', missionType: 'Extermination', tier: 'Axi', steelPath: true, node: 'Oxomoco' }),
      makeFissure({ id: 'lith-n', missionType: 'Extermination', tier: 'Lith', steelPath: false, node: 'E Prime' }),
    ],
  };
  const inventory = {
    capturedAt: '2026-12-02T09:00:00.000Z',
    masteryRank: 11,
    counts: { [CRYOTIC_ITEM_ID]: 50000 },
    ranks: {},
    standing: {
      capturedAt: '2026-12-02T09:00:00.000Z',
      affiliations: [],
      dailyRemaining: { DailyAffiliation: 12000 },
    },
    activity: {
      capturedAt: '2026-12-02T09:00:00.000Z',
      questsKnown: true,
      completedQuests: [
        WARFRAME_QUEST_KEYS.theSecondDream,
        WARFRAME_QUEST_KEYS.stolenDreams,
      ],
      steelPathUnlocked: false,
      dailyFocusRemaining: 305000,
      simarisDailyAvailable: { scansRequired: 3, rewardStanding: 7500 },
    },
  };

  const unlocks = evaluateRoutineUnlocks(inventory);
  assert.equal(unlocks.questsKnown, true);
  assert.equal(unlocks.steelPathUnlocked, false);
  assert.equal(unlocks.tasks.simaris, false);
  assert.equal(unlocks.tasks.sortie, false);
  assert.equal(unlocks.tasks.steelIncursions, false);
  assert.equal(unlocks.tasks.focus, true);
  assert.equal(unlocks.tasks.maroo, true);
  assert.equal(unlocks.tasks.netracells, false);
  assert.equal(unlocks.tasks.archon, false);
  assert.equal(unlocks.tasks.circuit, false);
  assert.equal(unlocks.tasks.calendar, false);
  assert.equal(unlocks.tasks.vendors, false);
  assert.deepEqual(unlocks.vendors, []);

  const rec = buildTodayRecommendation({
    inventory,
    catalog: SAMPLE_CATALOG,
    world,
    prefs: defaultRoutineAdvisorPreferences(),
    now: NOW,
    en: false,
  });

  const ids = rec.tasks.map(t => t.id);
  assert.deepEqual(ids, ['daily:standing', 'daily:focus', 'weekly:maroo']);
  assert.equal(rec.unfinishedDailyCount, 2);
  assert.equal(rec.unfinishedWeeklyCount, 1);
  assert.ok(rec.fissures.items.length > 0);
  assert.ok(rec.fissures.items.every(i => !i.event.steelPath));
  assert.equal(rec.fissures.items[0]?.event.id, 'lith-n');
  assert.doesNotMatch(rec.headlineZh, /西玛里斯|衰退室|突击|钢铁/);
  assert.ok(rec.quickActions.every(a => a.id !== 'daily:simaris' && a.id !== 'weekly:netracells' && a.id !== 'fissure:axi-sp'));

  // Subscriptions mode also skips Steel Path fissures when Steel Path is locked
  const subWorld: WorldStatus = {
    ...world,
    subscriptions: {
      ...defaultSubscriptions(),
      fissureEnabled: true,
      fissureRules: [
        { id: 'sp-only', type: 'all', mode: 'Extermination', location: 'all', steelPath: 'steelPath' },
      ],
    },
  };
  const subFissures = recommendFissures({
    world: subWorld,
    prefs: { ...defaultRoutineAdvisorPreferences(), fissureSource: 'subscriptions' },
    cryotic: rec.cryotic,
    now: NOW,
    en: false,
    steelPathUnlocked: false,
  });
  assert.equal(subFissures.items.length, 0);
});

test('mid-game account unlocks completed quest routines and scopes weekly vendors to unlocked merchants only', () => {
  const world: WorldStatus = {
    ...emptyWorld(),
    fissures: [
      makeFissure({ id: 'axi-sp', missionType: 'Capture', tier: 'Axi', steelPath: true, node: 'Hepit' }),
      makeFissure({ id: 'meso-n', missionType: 'Capture', tier: 'Meso', steelPath: false, node: 'Ukko' }),
    ],
  };
  const inventory = {
    capturedAt: '2026-12-02T09:00:00.000Z',
    masteryRank: 16,
    counts: { [CRYOTIC_ITEM_ID]: 50000 },
    ranks: {},
    activity: {
      capturedAt: '2026-12-02T09:00:00.000Z',
      questsKnown: true,
      completedQuests: [
        WARFRAME_QUEST_KEYS.theNewStrange,
        WARFRAME_QUEST_KEYS.stolenDreams,
        WARFRAME_QUEST_KEYS.theSecondDream,
        WARFRAME_QUEST_KEYS.theWarWithin,
        WARFRAME_QUEST_KEYS.chainsOfHarrow,
        WARFRAME_QUEST_KEYS.angelsOfTheZariman,
        WARFRAME_QUEST_KEYS.theDuviriParadox,
      ],
      steelPathUnlocked: false,
      dailyFocusRemaining: 100000,
      simarisDailyAvailable: { scansRequired: 3, rewardStanding: 7500 },
      recentVendorPurchases: [
        { vendorType: '/Lotus/Types/StoreItems/TeshinHardMode', itemId: 'UmbraForma', numPurchased: 1 },
        { vendorType: '/Lotus/Types/StoreItems/IronWakePalladino', itemId: 'RivenMod', numPurchased: 1 },
      ],
    },
  };

  const rec = buildTodayRecommendation({
    inventory,
    catalog: SAMPLE_CATALOG,
    world,
    prefs: defaultRoutineAdvisorPreferences(),
    now: NOW,
    en: false,
  });

  const ids = new Set(rec.tasks.map(t => t.id));
  assert.equal(ids.has('daily:sortie'), true);
  assert.equal(ids.has('daily:standing'), true);
  assert.equal(ids.has('daily:focus'), true);
  assert.equal(ids.has('daily:simaris'), true);
  assert.equal(ids.has('daily:steel-incursions'), false);
  assert.equal(ids.has('weekly:circuit'), true);
  assert.equal(ids.has('weekly:maroo'), true);
  assert.equal(ids.has('weekly:vendors'), true);
  assert.equal(ids.has('weekly:netracells'), false);
  assert.equal(ids.has('weekly:archon'), false);
  assert.equal(ids.has('weekly:calendar'), false);

  assert.deepEqual(rec.unlocks.vendors, ['palladino', 'yonta']);
  const vendorsTask = rec.tasks.find(t => t.id === 'weekly:vendors')!;
  assert.equal(vendorsTask.current, 1);
  assert.equal(vendorsTask.target, 2);
  assert.match(vendorsTask.summaryZh, /钢铁守望/);
  assert.doesNotMatch(vendorsTask.summaryZh, /Teshin|鸟三/);
  assert.equal(vendorsTask.todoTemplate.notes, '钢铁守望 · Yonta');
  assert.ok(rec.fissures.items.every(i => !i.event.steelPath));

  // Without purchases, default vendor summary lists only unlocked vendors
  const noPurchaseTasks = evaluateRoutineTasks({
    inventory: {
      ...inventory,
      activity: { ...inventory.activity, recentVendorPurchases: [] },
    },
    world,
    now: NOW,
    en: false,
  });
  const idleVendors = noPurchaseTasks.find(t => t.id === 'weekly:vendors')!;
  assert.equal(idleVendors.summaryZh, '钢铁守望裂罅/赤毒 · Yonta 赤毒');
  assert.equal(idleVendors.summaryEn, 'Iron Wake Riven/Kuva · Yonta Kuva');
});

test('veteran account, Steel Path progress overrides, and legacy snapshots without QuestKeys behave correctly', () => {
  const world: WorldStatus = {
    ...emptyWorld(),
    fissures: [
      makeFissure({ id: 'axi-sp', missionType: 'Extermination', tier: 'Axi', steelPath: true, node: 'Oxomoco' }),
      makeFissure({ id: 'lith-n', missionType: 'Extermination', tier: 'Lith', steelPath: false, node: 'E Prime' }),
    ],
  };

  const veteranInventory = {
    capturedAt: '2026-12-02T09:00:00.000Z',
    masteryRank: 30,
    counts: { [CRYOTIC_ITEM_ID]: 50000 },
    ranks: {},
    activity: {
      capturedAt: '2026-12-02T09:00:00.000Z',
      questsKnown: true,
      completedQuests: Object.values(WARFRAME_QUEST_KEYS),
      steelPathUnlocked: true,
      simarisDailyAvailable: { scansRequired: 4, rewardStanding: 10000 },
    },
  };
  const vetRec = buildTodayRecommendation({
    inventory: veteranInventory,
    catalog: SAMPLE_CATALOG,
    world,
    prefs: defaultRoutineAdvisorPreferences(),
    now: NOW,
    en: false,
  });
  const vetIds = new Set(vetRec.tasks.map(t => t.id));
  for (const id of [
    'daily:sortie',
    'daily:standing',
    'daily:steel-incursions',
    'daily:focus',
    'daily:simaris',
    'weekly:netracells',
    'weekly:archon',
    'weekly:circuit',
    'weekly:maroo',
    'weekly:calendar',
    'weekly:vendors',
  ]) {
    assert.equal(vetIds.has(id), true, `expected ${id} unlocked for veteran`);
  }
  assert.deepEqual(vetRec.unlocks.vendors, ['teshin', 'bird3', 'palladino', 'yonta']);
  assert.equal(vetRec.fissures.items[0]?.event.id, 'axi-sp');

  // starSteel progress overrides steelPathUnlocked=false
  const starSteelOverride = evaluateRoutineUnlocks({
    counts: {},
    masteryAccount: { starSteel: { current: 12, max: 230 } },
    activity: { capturedAt: '2026-12-02T09:00:00.000Z', steelPathUnlocked: false },
  });
  assert.equal(starSteelOverride.steelPathUnlocked, true);
  assert.equal(starSteelOverride.tasks.steelIncursions, true);
  assert.ok(starSteelOverride.vendors.includes('teshin'));

  // Legacy snapshot without QuestKeys or steelPathUnlocked stays backwards compatible
  const legacyUnlocks = evaluateRoutineUnlocks({
    counts: {},
    activity: { capturedAt: '2026-12-02T09:00:00.000Z' },
  });
  assert.equal(legacyUnlocks.questsKnown, false);
  assert.equal(legacyUnlocks.steelPathUnlocked, null);
  assert.equal(legacyUnlocks.tasks.simaris, true);
  assert.equal(legacyUnlocks.tasks.netracells, true);
  assert.equal(legacyUnlocks.tasks.steelIncursions, true);
  assert.deepEqual(legacyUnlocks.vendors, ['teshin', 'bird3', 'palladino', 'yonta']);
});

test('daily:standing gates locked/unjoined pools and weekly:circuit scopes completion when Steel Path is locked', () => {
  const standing = {
    capturedAt: '2026-12-02T09:00:00.000Z',
    affiliations: [{ tag: 'CetusSyndicate', rank: 3, standing: 75000 }],
    dailyRemaining: {
      DailyAffiliationCetus: 0,
      DailyAffiliationCavia: 21000,
      DailyAffiliationSolaris: 21000,
      DailyAffiliationPvp: 21000,
      DailyAffiliationVentkids: 21000,
    },
  };
  const inventory = {
    capturedAt: '2026-12-02T09:00:00.000Z',
    masteryRank: 11,
    counts: {},
    standing,
    activity: {
      capturedAt: '2026-12-02T09:00:00.000Z',
      questsKnown: true,
      completedQuests: [WARFRAME_QUEST_KEYS.theDuviriParadox],
      steelPathUnlocked: false,
      endlessXp: [
        {
          category: 'EXC_NORMAL',
          earn: 5000,
          claim: 5000,
          expiry: '2026-12-07T00:00:00.000Z',
          tierCount: 10,
          completedTiers: 10,
        },
      ],
    },
  };

  assert.equal(isStandingPoolActionable('DailyAffiliationCetus', ['CetusSyndicate'], inventory, standing), true);
  assert.equal(isStandingPoolActionable('DailyAffiliationCavia', ['EntratiLabSyndicate'], inventory, standing), false);
  assert.equal(isStandingPoolActionable('DailyAffiliationSolaris', ['SolarisSyndicate'], inventory, standing), false);

  const unlocks = evaluateRoutineUnlocks(inventory);
  const circuitProgress = evaluateCircuitTrackProgress(inventory.activity, unlocks, NOW);
  assert.equal(circuitProgress.steelPathUnlocked, false);
  assert.equal(circuitProgress.normal.completed, true);

  const tasks = evaluateRoutineTasks({ inventory, world: emptyWorld(), now: NOW, en: false });
  assert.equal(tasks.find(t => t.id === 'daily:standing')?.status, 'done');
  const circuitTask = tasks.find(t => t.id === 'weekly:circuit');
  assert.equal(circuitTask?.status, 'done');
  assert.equal(circuitTask?.summaryZh, '本周普通回廊（10/10）已完成');
});

test('daily:sortie auto-detects CompletedSorties and LastSortieReward WorldState IDs, rejects rollover mismatches, and preserves EE.log partial stages', () => {
  const sortieId = '692db09000000000000000a1';
  const prevSortieId = '692c5f100000000000000099';
  const world: WorldStatus = {
    ...emptyWorld(),
    sortie: {
      id: sortieId,
      activation: '2026-12-01T17:00:00.000Z',
      expiry: '2026-12-02T17:00:00.000Z',
      boss: 'SORTIE_BOSS_VOR',
      missions: [
        { node: 'SolNode49', missionType: 'MT_TERRITORY' },
        { node: 'SolNode104', missionType: 'MT_INTEL' },
        { node: 'SolNode53', missionType: 'MT_ASSASSINATION' },
      ],
    },
  };

  // 1. CompletedSorties 24-hex WorldState ID match (case-insensitive) -> 3/3 done
  const byCompletedId = evaluateRoutineTasks({
    inventory: {
      capturedAt: '2026-12-01T18:30:00.000Z',
      counts: {},
      activity: {
        capturedAt: '2026-12-01T18:30:00.000Z',
        completedSorties: [prevSortieId, sortieId.toUpperCase()],
      },
    },
    world,
    now: NOW,
    en: false,
  }).find(t => t.id === 'daily:sortie')!;
  assert.equal(byCompletedId.current, 3);
  assert.equal(byCompletedId.status, 'done');
  assert.equal(byCompletedId.source, 'inventory');

  // 2. LastSortieReward SortieId match -> 3/3 done
  const byRewardId = evaluateRoutineTasks({
    inventory: {
      capturedAt: '2026-12-02T08:00:00.000Z',
      counts: {},
      activity: {
        capturedAt: '2026-12-02T08:00:00.000Z',
        completedSorties: [],
        lastSortieRewardId: sortieId,
        lastSortieRewardAt: '2026-12-01T17:00:00.000Z',
      },
    },
    world,
    now: NOW,
    en: false,
  }).find(t => t.id === 'daily:sortie')!;
  assert.equal(byRewardId.current, 3);
  assert.equal(byRewardId.status, 'done');
  assert.equal(byRewardId.source, 'inventory');

  // 3. Rollover mismatch rejection: inventory captured right after 17:00 UTC reset still holds previous Sortie reward ID
  const afterRolloverNow = Date.parse('2026-12-02T18:00:00.000Z');
  const nextSortieWorld: WorldStatus = {
    ...emptyWorld(),
    sortie: {
      id: '692f021000000000000000b2',
      activation: '2026-12-02T17:00:00.000Z',
      expiry: '2026-12-03T17:00:00.000Z',
      boss: 'SORTIE_BOSS_JACKAL',
      missions: [
        { node: 'SolNode1', missionType: 'MT_EXTERMINATE' },
        { node: 'SolNode2', missionType: 'MT_MOBILE_DEFENSE' },
        { node: 'SolNode3', missionType: 'MT_ASSASSINATION' },
      ],
    },
  };
  const rolloverMismatch = evaluateRoutineTasks({
    inventory: {
      capturedAt: '2026-12-02T17:45:00.000Z',
      counts: {},
      activity: {
        capturedAt: '2026-12-02T17:45:00.000Z',
        completedSorties: [sortieId],
        lastSortieRewardId: sortieId,
        lastSortieRewardAt: '2026-12-02T16:20:00.000Z',
      },
    },
    world: nextSortieWorld,
    now: afterRolloverNow,
    en: false,
  }).find(t => t.id === 'daily:sortie')!;
  assert.equal(rolloverMismatch.current, 0);
  assert.equal(rolloverMismatch.status, 'todo');

  // 4. EE.log partial stage progression (1/3 -> 2/3) overrides 0/3 synced inventory
  const partialStages = evaluateRoutineTasks({
    inventory: {
      capturedAt: '2026-12-02T08:00:00.000Z',
      counts: {},
      activity: {
        capturedAt: '2026-12-02T08:00:00.000Z',
        completedSorties: [prevSortieId],
      },
    },
    world,
    sessionActivity: {
      dayKey: '2026-12-02',
      sortieKey: sortieId,
      sortieStages: [1, 2],
      hardDailyTags: [],
      updatedAt: '2026-12-02T09:15:00.000Z',
    },
    now: NOW,
    en: false,
  }).find(t => t.id === 'daily:sortie')!;
  assert.equal(partialStages.current, 2);
  assert.equal(partialStages.status, 'in_progress');
  assert.equal(partialStages.source, 'session_log');
});

test('weekly:archon auto-detects CompletedLiteSorties, LastLiteSortieReward, PeriodicMissionCompletions, and EE.log archonStages while rejecting stale weeks', () => {
  const archonId = '692baec000000000000000c1';
  const lastWeekArchonId = '6922744000000000000000c0';
  const world: WorldStatus = {
    ...emptyWorld(),
    archonHunt: {
      id: archonId,
      activation: '2026-11-30T00:00:00.000Z',
      expiry: '2026-12-07T00:00:00.000Z',
      boss: 'SORTIE_BOSS_AMAR',
      missions: [
        { node: 'SolNode11', missionType: 'MT_EXTERMINATE' },
        { node: 'SolNode12', missionType: 'MT_DEFENSE' },
        { node: 'SolNode13', missionType: 'MT_ASSASSINATION' },
      ],
    },
  };

  // 1. CompletedLiteSorties WorldState ID match -> 3/3 done
  const byLiteSortieId = evaluateRoutineTasks({
    inventory: {
      capturedAt: '2026-12-02T08:00:00.000Z',
      counts: {},
      activity: {
        capturedAt: '2026-12-02T08:00:00.000Z',
        completedLiteSorties: [lastWeekArchonId, archonId.toUpperCase()],
      },
    },
    world,
    now: NOW,
    en: false,
  }).find(t => t.id === 'weekly:archon')!;
  assert.equal(byLiteSortieId.current, 3);
  assert.equal(byLiteSortieId.status, 'done');
  assert.equal(byLiteSortieId.source, 'inventory');

  // 2. LastLiteSortieReward ID match -> 3/3 done
  const byLiteRewardId = evaluateRoutineTasks({
    inventory: {
      capturedAt: '2026-12-02T08:00:00.000Z',
      counts: {},
      activity: {
        capturedAt: '2026-12-02T08:00:00.000Z',
        completedLiteSorties: [],
        lastLiteSortieRewardId: archonId,
      },
    },
    world,
    now: NOW,
    en: false,
  }).find(t => t.id === 'weekly:archon')!;
  assert.equal(byLiteRewardId.current, 3);
  assert.equal(byLiteRewardId.status, 'done');
  assert.equal(byLiteRewardId.source, 'inventory');

  // 3. PeriodicMissionCompletions LiteSortie stage & reward tags
  const byPeriodicStage = evaluateRoutineTasks({
    inventory: {
      capturedAt: '2026-12-02T08:00:00.000Z',
      counts: {},
      activity: {
        capturedAt: '2026-12-02T08:00:00.000Z',
        periodicCompletions: [{ tag: 'LiteSortieMission2', completedAt: '2026-12-01T14:00:00.000Z' }],
      },
    },
    world,
    now: NOW,
    en: false,
  }).find(t => t.id === 'weekly:archon')!;
  assert.equal(byPeriodicStage.current, 2);
  assert.equal(byPeriodicStage.status, 'in_progress');

  // 4. Stale-week rejection: last week's LiteSortie ID & reward ID stay 0/3 todo; snapshot from previous week becomes unknown
  const staleRewardThisWeekSync = evaluateRoutineTasks({
    inventory: {
      capturedAt: '2026-12-02T08:00:00.000Z',
      counts: {},
      activity: {
        capturedAt: '2026-12-02T08:00:00.000Z',
        completedLiteSorties: [lastWeekArchonId],
        lastLiteSortieRewardId: lastWeekArchonId,
        lastLiteSortieRewardAt: '2026-11-28T12:00:00.000Z',
      },
    },
    world,
    now: NOW,
    en: false,
  }).find(t => t.id === 'weekly:archon')!;
  assert.equal(staleRewardThisWeekSync.current, 0);
  assert.equal(staleRewardThisWeekSync.status, 'todo');

  const stalePrevWeekSnapshot = evaluateRoutineTasks({
    inventory: {
      capturedAt: '2026-11-28T12:00:00.000Z',
      counts: {},
      activity: {
        capturedAt: '2026-11-28T12:00:00.000Z',
        completedLiteSorties: [lastWeekArchonId],
      },
    },
    world,
    now: NOW,
    en: false,
  }).find(t => t.id === 'weekly:archon')!;
  assert.equal(stalePrevWeekSnapshot.status, 'unknown');

  // 5. EE.log sessionActivity archonStages partial (1/3, 2/3) & full (3/3) progression + stale archonKey rejection
  const archonPartial = evaluateRoutineTasks({
    inventory: null,
    world,
    sessionActivity: {
      dayKey: '2026-12-02',
      weekKey: '2026-11-30',
      sortieStages: [],
      archonKey: archonId,
      archonStages: [1, 2],
      hardDailyTags: [],
      updatedAt: '2026-12-02T09:20:00.000Z',
    },
    now: NOW,
    en: false,
  }).find(t => t.id === 'weekly:archon')!;
  assert.equal(archonPartial.current, 2);
  assert.equal(archonPartial.status, 'in_progress');
  assert.equal(archonPartial.source, 'session_log');

  const archonSessionDone = evaluateRoutineTasks({
    inventory: null,
    world,
    sessionActivity: {
      dayKey: '2026-12-02',
      weekKey: '2026-11-30',
      sortieStages: [],
      archonKey: archonId,
      archonStages: [1, 2, 3],
      hardDailyTags: [],
      updatedAt: '2026-12-02T09:40:00.000Z',
    },
    now: NOW,
    en: false,
  }).find(t => t.id === 'weekly:archon')!;
  assert.equal(archonSessionDone.current, 3);
  assert.equal(archonSessionDone.status, 'done');
  assert.equal(archonSessionDone.source, 'session_log');

  const archonSessionStaleKey = evaluateRoutineTasks({
    inventory: null,
    world,
    sessionActivity: {
      dayKey: '2026-12-02',
      weekKey: '2026-11-30',
      sortieStages: [],
      archonKey: lastWeekArchonId,
      archonStages: [1, 2, 3],
      hardDailyTags: [],
      updatedAt: '2026-12-02T09:40:00.000Z',
    },
    now: NOW,
    en: false,
  }).find(t => t.id === 'weekly:archon')!;
  assert.equal(archonSessionStaleKey.current, 0);
  assert.equal(archonSessionStaleKey.status, 'unknown');
});

test('daily Sortie, daily Nightwave, repeated Nightmare act IDs, Netracell week boundary, and SP Circuit guardrails never falsely mark weeklies done', () => {
  // 1. Completing a Daily Sortie on a shared node must not advance Weekly Archon Hunt
  const worldSharedNode: WorldStatus = {
    ...emptyWorld(),
    sortie: {
      id: 'sortie-shared',
      activation: '2026-12-01T17:00:00.000Z',
      expiry: '2026-12-02T17:00:00.000Z',
      boss: 'SORTIE_BOSS_VOR',
      missions: [{ node: 'SolNode49', missionType: 'MT_EXTERMINATE' }],
    },
    archonHunt: {
      id: '692baec000000000000000c9',
      activation: '2026-11-30T00:00:00.000Z',
      expiry: '2026-12-07T00:00:00.000Z',
      boss: 'SORTIE_BOSS_AMAR',
      missions: [
        { node: 'SolNode49', missionType: 'MT_EXTERMINATE' },
        { node: 'SolNode50', missionType: 'MT_DEFENSE' },
        { node: 'SolNode51', missionType: 'MT_ASSASSINATION' },
      ],
    },
    nightwave: {
      season: 15,
      activation: '2026-10-01T00:00:00.000Z',
      expiry: '2027-01-01T00:00:00.000Z',
      activeChallenges: [
        {
          id: 'nw-this-week-nightmare-id',
          challenge: '/Lotus/Types/Challenges/Seasons/Weekly/SeasonWeeklyCompleteNightmareMissions',
          activation: '2026-11-30T00:00:00.000Z',
          expiry: '2026-12-07T00:00:00.000Z',
          daily: false,
        },
        {
          id: 'nw-daily-unmarked-path',
          challenge: '/Lotus/Types/Challenges/Seasons/Daily/DailyCompleteMission',
          activation: '2026-12-01T00:00:00.000Z',
          expiry: '2026-12-04T00:00:00.000Z',
          daily: false,
        },
      ],
    },
  };

  const mondayWeekEnd = '2026-12-07T00:00:00.000Z';
  const tasks = evaluateRoutineTasks({
    inventory: {
      capturedAt: '2026-12-02T09:00:00.000Z',
      counts: {},
      activity: {
        capturedAt: '2026-12-02T09:00:00.000Z',
        steelPathUnlocked: true,
        completedSorties: ['SolNode49'],
        completedLiteSorties: [],
        completedSeasonChallenges: [
          '/Lotus/Types/Challenges/Seasons/Weekly/SeasonWeeklyCompleteNightmareMissions',
          '/Lotus/Types/Challenges/Seasons/Daily/DailyCompleteMission',
        ],
        // Earlier week's instance ID for the same Nightmare weekly template must not mark this week done
        completedSeasonChallengeIds: ['nw-prev-week-nightmare-id'],
        entratiVaultCount: 3,
        entratiVaultResetAt: mondayWeekEnd,
        endlessXp: [
          {
            category: 'EXC_NORMAL',
            earn: 5000,
            claim: 5000,
            expiry: mondayWeekEnd,
            tierCount: 10,
            completedTiers: 10,
          },
        ],
      },
    },
    world: worldSharedNode,
    now: NOW,
    en: false,
  });

  const archon = tasks.find(t => t.id === 'weekly:archon')!;
  assert.equal(archon.current, 0);
  assert.equal(archon.status, 'todo');

  const nw = tasks.find(t => t.id === 'weekly:nightwave')!;
  assert.equal(nw.target, 1);
  assert.equal(nw.current, 0);
  assert.equal(nw.status, 'todo');

  const netra = tasks.find(t => t.id === 'weekly:netracells')!;
  assert.equal(netra.current, 3);
  assert.equal(netra.status, 'in_progress');

  const circuit = tasks.find(t => t.id === 'weekly:circuit')!;
  assert.equal(circuit.status, 'in_progress');
  assert.equal(circuit.current, 10);
  assert.equal(circuit.target, 20);
});
