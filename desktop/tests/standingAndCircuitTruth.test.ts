import assert from 'node:assert/strict';
import test from 'node:test';
import { getDailySnapshot, type AssistantCatalogItem, type AssistantContext } from '../src/assistantModel.ts';
import {
  WARFRAME_QUEST_KEYS,
  evaluateCircuitTrackProgress,
  evaluateRoutineTasks,
  evaluateRoutineUnlocks,
  isStandingPoolActionable,
} from '../src/routineModel.ts';
import type { StandingSnapshot, SyndicateMeta } from '../src/standingModel.ts';
import { emptyWorld, type WorldStatus } from '../src/worldModel.ts';

const NOW = Date.parse('2026-12-02T10:00:00.000Z');
const CAPTURED_AT = '2026-12-02T09:00:00.000Z';
const CIRCUIT_ACTIVATION_MS = Date.parse('2026-11-30T00:00:00.000Z');
const CIRCUIT_EXPIRY_MS = Date.parse('2026-12-07T00:00:00.000Z');
const CIRCUIT_EXPIRY_ISO = new Date(CIRCUIT_EXPIRY_MS).toISOString();

const FULL_SYNDICATES: SyndicateMeta[] = [
  { tag: 'SteelMeridianSyndicate', zh: '钢铁防线', name: 'Steel Meridian', image: '', dailyKey: 'DailyAffiliation', group: 'pledge', weekly: false, titles: [] },
  { tag: 'RedVeilSyndicate', zh: '血色面纱', name: 'Red Veil', image: '', dailyKey: 'DailyAffiliation', group: 'pledge', weekly: false, titles: [] },
  { tag: 'CetusSyndicate', zh: 'Ostron', name: 'Ostron', image: '', dailyKey: 'DailyAffiliationCetus', group: 'openWorld', weekly: false, titles: [] },
  { tag: 'QuillsSyndicate', zh: '夜羽', name: 'The Quills', image: '', dailyKey: 'DailyAffiliationQuills', group: 'openWorld', weekly: false, titles: [] },
  { tag: 'SolarisSyndicate', zh: '索拉里斯联盟', name: 'Solaris United', image: '', dailyKey: 'DailyAffiliationSolaris', group: 'openWorld', weekly: false, titles: [] },
  { tag: 'VoxSyndicate', zh: '索拉里斯之声', name: 'Vox Solaris', image: '', dailyKey: 'DailyAffiliationVox', group: 'openWorld', weekly: false, titles: [] },
  { tag: 'VentKidsSyndicate', zh: '通风小子', name: 'Ventkids', image: '', dailyKey: 'DailyAffiliationVentkids', group: 'openWorld', weekly: false, titles: [] },
  { tag: 'EntratiSyndicate', zh: '英择谛', name: 'Entrati', image: '', dailyKey: 'DailyAffiliationEntrati', group: 'openWorld', weekly: false, titles: [] },
  { tag: 'NecraloidSyndicate', zh: '殁世械灵', name: 'Necraloid', image: '', dailyKey: 'DailyAffiliationNecraloid', group: 'openWorld', weekly: false, titles: [] },
  { tag: 'ZarimanSyndicate', zh: '坚守者', name: 'The Holdfasts', image: '', dailyKey: 'DailyAffiliationZariman', group: 'openWorld', weekly: false, titles: [] },
  { tag: 'EntratiLabSyndicate', zh: '科维兽', name: 'Cavia', image: '', dailyKey: 'DailyAffiliationCavia', group: 'openWorld', weekly: false, titles: [] },
  { tag: 'HexSyndicate', zh: '六人组', name: 'The Hex', image: '', dailyKey: 'DailyAffiliationHex', group: 'openWorld', weekly: false, titles: [] },
  { tag: 'LibrarySyndicate', zh: '中枢 Simaris', name: 'Cephalon Simaris', image: '', dailyKey: 'DailyAffiliationLibrary', group: 'other', weekly: false, titles: [] },
  { tag: 'ConclaveSyndicate', zh: '武形秘仪', name: 'Conclave', image: '', dailyKey: 'DailyAffiliationPvp', group: 'other', weekly: false, titles: [] },
  { tag: 'KahlSyndicate', zh: '卡尔驻军', name: "Kahl's Garrison", image: '', dailyKey: null, group: 'other', weekly: true, titles: [] },
];

const CIRCUIT_CATALOG: AssistantCatalogItem[] = [
  { id: '/Lotus/Powersuits/Ninja/Ninja', name: 'Ash', zh: 'Ash', category: 'warframe', maxRank: 30 },
  { id: '/Lotus/Powersuits/Frost/Frost', name: 'Frost', zh: 'Frost', category: 'warframe', maxRank: 30 },
  { id: '/Lotus/Powersuits/Trinity/Trinity', name: 'Trinity', zh: 'Trinity', category: 'warframe', maxRank: 30 },
  { id: '/Lotus/Weapons/Tenno/Rifle/Braton', name: 'Braton', zh: '布莱顿', category: 'primary' },
  { id: '/Lotus/Weapons/Infested/Rifle/Torid', name: 'Torid', zh: '托里德', category: 'primary' },
  { id: '/Lotus/Weapons/Tenno/Pistol/Lato', name: 'Lato', zh: '拉托', category: 'secondary' },
  { id: '/Lotus/Weapons/Tenno/Melee/Skana', name: 'Skana', zh: '空刃', category: 'melee' },
];

function makeCircuitWorld(): WorldStatus {
  return {
    ...emptyWorld(),
    updatedAt: CAPTURED_AT,
    stale: false,
    circuit: [
      {
        Activation: { $date: { $numberLong: String(CIRCUIT_ACTIVATION_MS) } },
        Expiry: { $date: { $numberLong: String(CIRCUIT_EXPIRY_MS) } },
        CategoryChoices: [
          { Category: 'EXC_NORMAL', Choices: ['Ash', 'Frost', 'Trinity'] },
          { Category: 'EXC_HARD', Choices: ['Braton', 'Torid', 'Lato', 'Skana'] },
        ],
      },
    ],
  };
}

test('MR 11 player with cleared unlocked syndicates ignores locked/unjoined 21,000 daily pools everywhere', () => {
  const standing: StandingSnapshot = {
    capturedAt: CAPTURED_AT,
    affiliations: [
      { tag: 'SteelMeridianSyndicate', rank: 2, standing: 35000 },
      { tag: 'CetusSyndicate', rank: 3, standing: 80000 },
      { tag: 'SolarisSyndicate', rank: 2, standing: 42000 },
    ],
    dailyRemaining: {
      DailyAffiliation: 0,
      DailyAffiliationCetus: 0,
      DailyAffiliationSolaris: 0,
      DailyAffiliationCavia: 21000,
      DailyAffiliationNecraloid: 21000,
      DailyAffiliationVox: 21000,
      DailyAffiliationHex: 21000,
      DailyAffiliationZariman: 21000,
      DailyAffiliationQuills: 21000,
      DailyAffiliationEntrati: 21000,
      DailyAffiliationLibrary: 21000,
      DailyAffiliationKahl: 21000,
      DailyAffiliationVentkids: 21000,
      DailyAffiliationPvp: 21000,
    },
  };

  const activity = {
    capturedAt: CAPTURED_AT,
    questsKnown: true,
    completedQuests: [
      WARFRAME_QUEST_KEYS.theSecondDream,
      WARFRAME_QUEST_KEYS.voxSolaris,
      WARFRAME_QUEST_KEYS.theDuviriParadox,
    ],
    steelPathUnlocked: false,
  };

  const ctx: AssistantContext = {
    catalog: CIRCUIT_CATALOG,
    world: emptyWorld(),
    syndicates: FULL_SYNDICATES,
    standing,
    inventory: {
      complete: true,
      masteryRank: 11,
      counts: {},
      ranks: {},
      activity,
    },
  };

  const snap = getDailySnapshot(ctx, { lang: 'zh', now: NOW });
  assert.equal(snap.standing.current, true);
  assert.deepEqual(snap.standing.remainingPools, []);
  assert.equal(snap.suggestedPriorities.some(p => p.kind === 'standing'), false);

  const routineInventory = {
    capturedAt: CAPTURED_AT,
    masteryRank: 11,
    counts: {},
    ranks: {},
    standing,
    activity,
  };

  const tasksWithMeta = evaluateRoutineTasks({
    inventory: routineInventory,
    world: emptyWorld(),
    syndicates: FULL_SYNDICATES,
    now: NOW,
    en: false,
  });
  const standingTask = tasksWithMeta.find(t => t.id === 'daily:standing');
  assert.ok(standingTask);
  assert.equal(standingTask.status, 'done');
  assert.equal(standingTask.current, 3);
  assert.equal(standingTask.target, 3);

  const tasksWithoutMeta = evaluateRoutineTasks({
    inventory: routineInventory,
    world: emptyWorld(),
    now: NOW,
    en: false,
  });
  const standingTaskNoMeta = tasksWithoutMeta.find(t => t.id === 'daily:standing');
  assert.equal(standingTaskNoMeta?.status, 'done');

  // Even when a prerequisite quest is completed, an unjoined syndicate absent from Affiliations is excluded
  const completedQuestsInventory = {
    ...routineInventory,
    activity: {
      ...activity,
      completedQuests: [
        WARFRAME_QUEST_KEYS.theWarWithin,
        WARFRAME_QUEST_KEYS.heartOfDeimos,
        WARFRAME_QUEST_KEYS.voxSolaris,
        WARFRAME_QUEST_KEYS.theNewStrange,
      ],
    },
  };
  assert.equal(isStandingPoolActionable('DailyAffiliationQuills', ['QuillsSyndicate'], completedQuestsInventory, standing), false);
  assert.equal(isStandingPoolActionable('DailyAffiliationNecraloid', ['NecraloidSyndicate'], completedQuestsInventory, standing), false);
  assert.equal(isStandingPoolActionable('DailyAffiliationVox', ['VoxSyndicate'], completedQuestsInventory, standing), false);
  assert.equal(isStandingPoolActionable('DailyAffiliationPvp', [], completedQuestsInventory, standing), false);
  assert.equal(isStandingPoolActionable('DailyAffiliationVentkids', [], completedQuestsInventory, standing), false);
  assert.equal(isStandingPoolActionable('DailyAffiliationSolaris', ['SolarisSyndicate'], completedQuestsInventory, standing), true);
});

test('MR 11 player with Normal Circuit 10/10 and Steel Path locked shows weekly:circuit done and no Circuit priority card', () => {
  const world = makeCircuitWorld();
  const activity = {
    capturedAt: CAPTURED_AT,
    questsKnown: true,
    completedQuests: [WARFRAME_QUEST_KEYS.theDuviriParadox],
    steelPathUnlocked: false,
    endlessXp: [
      {
        category: 'EXC_NORMAL',
        earn: 5000,
        claim: 5000,
        expiry: CIRCUIT_EXPIRY_ISO,
        tierCount: 10,
        completedTiers: 10,
      },
    ],
  };

  const inventory = {
    complete: true,
    masteryRank: 11,
    counts: {},
    ranks: { '/Lotus/Powersuits/Ninja/Ninja': 30 },
    helminth: ['/Lotus/Powersuits/Ninja/Ninja'],
    incarnonInstalled: [],
    activity,
  };

  const unlocks = evaluateRoutineUnlocks(inventory);
  const progress = evaluateCircuitTrackProgress(activity, unlocks, NOW);
  assert.equal(progress.duviriUnlocked, true);
  assert.equal(progress.steelPathUnlocked, false);
  assert.deepEqual(progress.normal, { known: true, completed: true, completedTiers: 10, tierCount: 10 });
  assert.deepEqual(progress.steelPath, { known: false, completed: false, completedTiers: 0, tierCount: 10 });

  const tasks = evaluateRoutineTasks({ inventory, world, now: NOW, en: false });
  const circuitTask = tasks.find(t => t.id === 'weekly:circuit');
  assert.ok(circuitTask);
  assert.equal(circuitTask.status, 'done');
  assert.equal(circuitTask.summaryZh, '本周普通回廊（10/10）已完成');

  const snap = getDailySnapshot(
    {
      catalog: CIRCUIT_CATALOG,
      world,
      inventory,
    },
    { lang: 'zh', now: NOW },
  );
  assert.ok(snap.circuit);
  assert.equal(snap.circuit.normalTrackCompleted, true);
  assert.equal(snap.circuit.steelPathUnlocked, false);
  assert.equal(snap.circuit.steelPathTrackCompleted, false);
  assert.equal(snap.suggestedPriorities.some(p => p.kind === 'circuit'), false);
  assert.equal(
    snap.suggestedPriorities.some(p => p.title.includes('回廊') || p.detail.includes('灵化')),
    false,
  );

  // Normal Circuit still in progress (4/10) with Steel Path locked -> mentions only Normal Warframes, never Incarnons
  const inProgressSnap = getDailySnapshot(
    {
      catalog: CIRCUIT_CATALOG,
      world,
      inventory: {
        ...inventory,
        activity: {
          ...activity,
          endlessXp: [
            {
              category: 'EXC_NORMAL',
              earn: 1800,
              claim: 1500,
              expiry: CIRCUIT_EXPIRY_ISO,
              tierCount: 10,
              completedTiers: 4,
            },
          ],
        },
      },
    },
    { lang: 'zh', now: NOW },
  );
  const normalOnlyPriority = inProgressSnap.suggestedPriorities.find(p => p.kind === 'circuit');
  assert.ok(normalOnlyPriority);
  assert.match(normalOnlyPriority.detail, /普通回廊可选 2 个未精通战甲（本周限选 1 条）/);
  assert.doesNotMatch(normalOnlyPriority.detail, /灵化/);

  // Duviri quest not completed -> no Circuit priority card
  const lockedDuviriSnap = getDailySnapshot(
    {
      catalog: CIRCUIT_CATALOG,
      world,
      inventory: {
        ...inventory,
        activity: {
          capturedAt: CAPTURED_AT,
          questsKnown: true,
          completedQuests: [],
          steelPathUnlocked: false,
        },
      },
    },
    { lang: 'zh', now: NOW },
  );
  assert.equal(lockedDuviriSnap.suggestedPriorities.some(p => p.kind === 'circuit'), false);
});

test('Steel Path player with Normal 10/10 and Steel Path 3/10 gets priority for Steel Path Incarnons only', () => {
  const world = makeCircuitWorld();
  const activity = {
    capturedAt: CAPTURED_AT,
    questsKnown: true,
    completedQuests: Object.values(WARFRAME_QUEST_KEYS),
    steelPathUnlocked: true,
    endlessXp: [
      {
        category: 'EXC_NORMAL',
        earn: 5000,
        claim: 5000,
        expiry: CIRCUIT_EXPIRY_ISO,
        tierCount: 10,
        completedTiers: 10,
      },
      {
        category: 'EXC_HARD',
        earn: 2400,
        claim: 2000,
        expiry: CIRCUIT_EXPIRY_ISO,
        tierCount: 10,
        completedTiers: 3,
      },
    ],
  };

  const inventory = {
    complete: true,
    masteryRank: 24,
    counts: { '/Lotus/Weapons/Tenno/Rifle/Braton': 1 },
    ranks: { '/Lotus/Powersuits/Ninja/Ninja': 30 },
    helminth: ['/Lotus/Powersuits/Ninja/Ninja'],
    incarnonInstalled: [],
    activity,
  };

  const tasks = evaluateRoutineTasks({ inventory, world, now: NOW, en: false });
  const circuitTask = tasks.find(t => t.id === 'weekly:circuit');
  assert.ok(circuitTask);
  assert.equal(circuitTask.status, 'in_progress');
  assert.equal(circuitTask.current, 13);
  assert.equal(circuitTask.target, 20);
  assert.equal(circuitTask.summaryZh, '普通 10/10 · 钢铁 3/10');

  const snap = getDailySnapshot(
    {
      catalog: CIRCUIT_CATALOG,
      world,
      inventory,
    },
    { lang: 'zh', now: NOW },
  );
  assert.ok(snap.circuit);
  assert.equal(snap.circuit.normalTrackCompleted, true);
  assert.equal(snap.circuit.steelPathUnlocked, true);
  assert.equal(snap.circuit.steelPathTrackCompleted, false);

  const circuitPriority = snap.suggestedPriorities.find(p => p.kind === 'circuit');
  assert.ok(circuitPriority);
  assert.match(circuitPriority.detail, /钢铁回廊可选 3 个未拥有灵化/);
  assert.doesNotMatch(circuitPriority.detail, /战甲/);

  // Both Normal 10/10 and Steel Path 10/10 completed -> done and no priority card
  const allDoneInventory = {
    ...inventory,
    activity: {
      ...activity,
      endlessXp: [
        activity.endlessXp[0],
        {
          category: 'EXC_HARD',
          earn: 10000,
          claim: 10000,
          expiry: CIRCUIT_EXPIRY_ISO,
          tierCount: 10,
          completedTiers: 10,
        },
      ],
    },
  };
  const allDoneTasks = evaluateRoutineTasks({ inventory: allDoneInventory, world, now: NOW, en: false });
  assert.equal(allDoneTasks.find(t => t.id === 'weekly:circuit')?.status, 'done');

  const allDoneSnap = getDailySnapshot(
    {
      catalog: CIRCUIT_CATALOG,
      world,
      inventory: allDoneInventory,
    },
    { lang: 'zh', now: NOW },
  );
  assert.equal(allDoneSnap.circuit?.steelPathTrackCompleted, true);
  assert.equal(allDoneSnap.suggestedPriorities.some(p => p.kind === 'circuit'), false);
});

test('legacy snapshot without QuestKeys and Affiliations preserves backwards compatibility and ignores expired EndlessXP', () => {
  const world = makeCircuitWorld();
  const standing: StandingSnapshot = {
    capturedAt: CAPTURED_AT,
    affiliations: [],
    dailyRemaining: {
      DailyAffiliation: 12000,
      DailyAffiliationCavia: 8000,
      DailyAffiliationPvp: 21000,
      DailyAffiliationVentkids: 21000,
    },
  };

  const snap = getDailySnapshot(
    {
      catalog: CIRCUIT_CATALOG,
      world,
      syndicates: FULL_SYNDICATES,
      standing,
      inventory: {
        complete: true,
        counts: {},
        ranks: {},
        activity: {
          capturedAt: CAPTURED_AT,
          endlessXp: [
            {
              category: 'EXC_NORMAL',
              earn: 5000,
              claim: 5000,
              expiry: '2026-11-30T00:00:00.000Z',
              tierCount: 10,
              completedTiers: 10,
            },
          ],
        },
      },
    },
    { lang: 'zh', now: NOW },
  );

  assert.deepEqual(
    snap.standing.remainingPools.map(p => p.dailyKey),
    ['DailyAffiliation', 'DailyAffiliationCavia'],
  );
  assert.equal(snap.suggestedPriorities.some(p => p.kind === 'standing'), true);

  assert.ok(snap.circuit);
  assert.equal(snap.circuit.normalTrackCompleted, false);
  assert.equal(snap.circuit.steelPathUnlocked, true);
  assert.equal(snap.circuit.steelPathTrackCompleted, false);

  const circuitPriority = snap.suggestedPriorities.find(p => p.kind === 'circuit');
  assert.ok(circuitPriority);
  assert.match(circuitPriority.detail, /普通回廊可选 3 个未精通战甲/);
  assert.match(circuitPriority.detail, /钢铁回廊可选 4 个未拥有灵化/);
});
