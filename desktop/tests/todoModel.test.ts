import test from 'node:test';
import assert from 'node:assert/strict';
import { duviriCycle } from '../src/arbitrationModel.ts';
import {
  TODO_QUICK_PRESETS,
  applyTodoScheduledResets,
  collectTriggeredTodoNotices,
  createTodoItem,
  evaluateTodoAvailability,
  moveTodoToIndex,
  parseTodoList,
  reorderTodos,
  serializeTodoList,
  sortTodosForHud,
  stepTodoProgress,
  todoResetKeyForPolicy,
  toggleTodoComplete,
  type TodoItem,
} from '../src/todoModel.ts';
import { emptyWorld, type WorldStatus } from '../src/worldModel.ts';

const NOW_MS = Date.parse('2026-11-30T15:00:00.000Z'); // Monday UTC
const NOW_ISO = new Date(NOW_MS).toISOString();

function makeWorld(overrides: Partial<WorldStatus> = {}): WorldStatus {
  const base = emptyWorld();
  return {
    ...base,
    updatedAt: NOW_ISO,
    stale: false,
    cycles: [
      {
        id: 'cetus',
        name: 'Plains of Eidolon',
        state: 'night',
        nextState: 'day',
        expiry: new Date(NOW_MS + 30 * 60_000).toISOString(),
      },
      {
        id: 'vallis',
        name: 'Orb Vallis',
        state: 'cold',
        nextState: 'warm',
        expiry: new Date(NOW_MS + 12 * 60_000).toISOString(),
      },
      {
        id: 'cambion',
        name: 'Cambion Drift',
        state: 'fass',
        nextState: 'vome',
        expiry: new Date(NOW_MS + 45 * 60_000).toISOString(),
      },
    ],
    bounties: [
      {
        tag: 'CetusSyndicate',
        nameZh: '希图斯',
        nameEn: 'Ostrons',
        hubZh: '夜灵平野',
        hubEn: 'Plains of Eidolon',
        rotatesRewards: true,
        rotation: 'A',
        vaultRotation: null,
        activation: new Date(NOW_MS - 30 * 60_000).toISOString(),
        expiry: new Date(NOW_MS + 60 * 60_000).toISOString(),
        jobs: [
          {
            id: 'cetus-t5-job',
            syndicate: 'CetusSyndicate',
            jobType: 'Assassinate',
            titleZh: '刺杀指挥官',
            titleEn: 'Assassinate Commander',
            tierKey: 'tier5',
            tierIndex: 5,
            tierLabelZh: '5级',
            tierLabelEn: 'T5',
            minLevel: 40,
            maxLevel: 60,
            masteryReq: 0,
            standingStages: [1000, 1000],
            standingTotal: 4500,
            rewardDeck: 'deck-a',
            rotation: 'A',
            isSteelPath: false,
            isNarmer: false,
            isVault: false,
            isEndless: false,
            nodeId: null,
            nodeZh: null,
            nodeEn: null,
            missionType: null,
            challengeId: null,
            challengeZh: null,
            challengeEn: null,
            allyZh: null,
            allyEn: null,
            activation: new Date(NOW_MS - 30 * 60_000).toISOString(),
            expiry: new Date(NOW_MS + 60 * 60_000).toISOString(),
            rewards: [
              {
                itemId: '/Lotus/Types/Items/MiscItems/SchismKey',
                zh: '阿耶精华',
                en: 'Aya',
                quantity: 1,
                rarity: 'uncommon',
                chance: 25.5,
                finalChance: 38.0,
                category: 'aya',
              },
              {
                itemId: '/Lotus/Upgrades/Mods/Sets/Augur/AugurSecretsMod',
                zh: '预言 秘密',
                en: 'Augur Secrets',
                quantity: 1,
                rarity: 'rare',
                chance: 10.0,
                finalChance: 15.0,
                category: 'mod',
              },
            ],
          },
        ],
      },
    ],
    arbitrations: [
      {
        id: 'arb-seimeni-1',
        kind: 'arbitration',
        nodeId: 'SolNode107',
        node: 'Seimeni',
        planet: 'Ceres',
        missionType: 'Defense',
        faction: 'Infested',
        tier: null,
        steelPath: false,
        activation: new Date(NOW_MS - 15 * 60_000).toISOString(),
        expiry: new Date(NOW_MS + 45 * 60_000).toISOString(),
        rewards: [],
        rating: 'S',
        predicted: false,
      },
      {
        id: 'arb-hydron-2',
        kind: 'arbitration',
        nodeId: 'SolNode195',
        node: 'Hydron',
        planet: 'Sedna',
        missionType: 'Defense',
        faction: 'Grineer',
        tier: null,
        steelPath: false,
        activation: new Date(NOW_MS + 45 * 60_000).toISOString(),
        expiry: new Date(NOW_MS + 105 * 60_000).toISOString(),
        rewards: [],
        rating: 'A',
        predicted: true,
      },
    ],
    fissures: [
      {
        id: 'fissure-omnia-sp',
        kind: 'fissure',
        nodeId: 'SolNode232',
        node: 'Tuvul Commons',
        planet: 'Zariman',
        missionType: 'Void Cascade',
        faction: 'Grineer',
        tier: 'Omnia',
        steelPath: true,
        activation: new Date(NOW_MS - 10 * 60_000).toISOString(),
        expiry: new Date(NOW_MS + 50 * 60_000).toISOString(),
        rewards: [],
        rating: null,
        predicted: false,
      },
    ],
    rewardMissions: [
      {
        id: 'inv-catalyst-1',
        kind: 'invasion',
        nodeId: 'SolNode50',
        node: 'Helene',
        planet: 'Saturn',
        missionType: 'Defense',
        activation: new Date(NOW_MS - 20 * 60_000).toISOString(),
        expiry: new Date(NOW_MS + 180 * 60_000).toISOString(),
        side: 'attacker',
        faction: 'Grineer',
        progressPercent: 42,
        requiredCompletions: 3,
        eventTarget: null,
        rewards: [
          {
            id: '/Lotus/Types/Recipes/Components/OrokinCatalystBlueprint',
            name: 'Orokin Catalyst Blueprint',
            quantity: 1,
            category: 'catalyst',
          },
        ],
      },
    ],
    ...overrides,
  };
}

test('cycle triggers evaluate Cetus night/day and compute live Duviri mood without world.cycles entry', () => {
  const world = makeWorld();
  const nightTodo = createTodoItem(
    {
      id: 'eidolon-1',
      title: '今日三傻',
      category: 'eidolon',
      target: 3,
      trigger: { kind: 'cycle', cycleId: 'cetus', targetState: 'night' },
    },
    0,
    NOW_ISO,
  );

  const liveEval = evaluateTodoAvailability(nightTodo, world, NOW_MS);
  assert.equal(liveEval.status, 'ready');
  assert.equal(liveEval.isTriggeredWindow, true);
  assert.ok(liveEval.windowKey?.startsWith('cycle:cetus:night:'));
  assert.equal(liveEval.badgeZh, '夜灵平野·夜晚');
  assert.ok(liveEval.countdownZh);

  // Switch Cetus to day -> waiting
  const dayWorld = makeWorld({
    cycles: [
      {
        id: 'cetus',
        name: 'Plains of Eidolon',
        state: 'day',
        nextState: 'night',
        expiry: new Date(NOW_MS + 50 * 60_000).toISOString(),
      },
    ],
  });
  const dayEval = evaluateTodoAvailability(nightTodo, dayWorld, NOW_MS);
  assert.equal(dayEval.status, 'waiting');
  assert.equal(dayEval.isTriggeredWindow, false);
  assert.equal(dayEval.windowKey, null);
  assert.equal(dayEval.badgeZh, '等待夜晚');

  // Duviri computed live even when world.cycles has no Duviri entry
  const expectedDuviri = duviriCycle(NOW_MS);
  const duviriTodo = createTodoItem(
    {
      id: 'duviri-mood',
      title: '双衍王境指定螺旋',
      trigger: { kind: 'cycle', cycleId: 'duviri', targetState: expectedDuviri.state },
    },
    1,
    NOW_ISO,
  );
  const duviriEval = evaluateTodoAvailability(duviriTodo, world, NOW_MS);
  assert.equal(duviriEval.status, 'ready');
  assert.equal(duviriEval.isTriggeredWindow, true);
  assert.equal(duviriEval.windowKey, `cycle:duviri:${expectedDuviri.state}:${expectedDuviri.expiry}`);

  // Different Duviri mood -> waiting
  const duviriOther = createTodoItem(
    {
      id: 'duviri-other',
      title: '等待下个螺旋',
      trigger: { kind: 'cycle', cycleId: 'duviri', targetState: expectedDuviri.nextState },
    },
    2,
    NOW_ISO,
  );
  const otherEval = evaluateTodoAvailability(duviriOther, world, NOW_MS);
  assert.equal(otherEval.status, 'waiting');
  assert.equal(otherEval.isTriggeredWindow, false);
});

test('bounty_reward trigger matches by Chinese query, English query, itemId, and syndicateTag filter', () => {
  const world = makeWorld();

  const byZh = createTodoItem(
    {
      title: '刷阿耶精华',
      category: 'bounty',
      trigger: { kind: 'bounty_reward', query: '阿耶精华' },
    },
    0,
    NOW_ISO,
  );
  const evZh = evaluateTodoAvailability(byZh, world, NOW_MS);
  assert.equal(evZh.status, 'ready');
  assert.equal(evZh.isTriggeredWindow, true);
  assert.ok(evZh.windowKey?.startsWith('bounty:cetus-t5-job:'));
  assert.equal(evZh.badgeZh, '赏金已刷出');

  const byEnAndSyn = createTodoItem(
    {
      title: 'Farm Augur Secrets',
      category: 'bounty',
      trigger: { kind: 'bounty_reward', query: 'Augur Secrets', syndicateTag: 'CetusSyndicate' },
    },
    1,
    NOW_ISO,
  );
  assert.equal(evaluateTodoAvailability(byEnAndSyn, world, NOW_MS).isTriggeredWindow, true);

  const byItemId = createTodoItem(
    {
      title: 'By Item ID',
      category: 'bounty',
      trigger: {
        kind: 'bounty_reward',
        query: '',
        itemId: '/Lotus/Upgrades/Mods/Sets/Augur/AugurSecretsMod',
      },
    },
    2,
    NOW_ISO,
  );
  assert.equal(evaluateTodoAvailability(byItemId, world, NOW_MS).isTriggeredWindow, true);

  const wrongSyn = createTodoItem(
    {
      title: 'Wrong Syndicate',
      category: 'bounty',
      trigger: { kind: 'bounty_reward', query: 'Augur Secrets', syndicateTag: 'SolarisSyndicate' },
    },
    3,
    NOW_ISO,
  );
  const evWrongSyn = evaluateTodoAvailability(wrongSyn, world, NOW_MS);
  assert.equal(evWrongSyn.status, 'waiting');
  assert.equal(evWrongSyn.isTriggeredWindow, false);
});

test('arbitration, fissure, and reward_mission triggers evaluate accurately', () => {
  const world = makeWorld();

  // Arbitration tier match
  const arbSA = createTodoItem(
    {
      title: '高价值仲裁',
      category: 'arbitration',
      trigger: { kind: 'arbitration', tiers: ['S', 'A'] },
    },
    0,
    NOW_ISO,
  );
  const arbEv = evaluateTodoAvailability(arbSA, world, NOW_MS);
  assert.equal(arbEv.status, 'ready');
  assert.equal(arbEv.isTriggeredWindow, true);
  assert.equal(arbEv.windowKey, 'arb:arb-seimeni-1');
  assert.equal(arbEv.badgeZh, '仲裁·S级');

  // Arbitration nodeQuery waiting for next scheduled match (Hydron)
  const arbHydron = createTodoItem(
    {
      title: '只打塞德娜防御仲裁',
      category: 'arbitration',
      trigger: { kind: 'arbitration', nodeQuery: 'Hydron' },
    },
    1,
    NOW_ISO,
  );
  const hydronEv = evaluateTodoAvailability(arbHydron, world, NOW_MS);
  assert.equal(hydronEv.status, 'waiting');
  assert.equal(hydronEv.isTriggeredWindow, false);
  assert.ok(hydronEv.detailZh.includes('Hydron'));

  // Fissure match (Omnia + Steel Path + Void Cascade)
  const fissureTodo = createTodoItem(
    {
      title: '钢铁全能覆涌开核',
      category: 'relic',
      trigger: { kind: 'fissure', tier: 'Omnia', steelPath: true, missionType: 'Void Cascade' },
    },
    2,
    NOW_ISO,
  );
  const fissureEv = evaluateTodoAvailability(fissureTodo, world, NOW_MS);
  assert.equal(fissureEv.status, 'ready');
  assert.equal(fissureEv.isTriggeredWindow, true);
  assert.ok(fissureEv.windowKey?.startsWith('fissure:fissure-omnia-sp:'));

  // Fissure mismatch (non-Steel Path)
  const normalFissure = createTodoItem(
    {
      title: '普通全能裂缝',
      category: 'relic',
      trigger: { kind: 'fissure', tier: 'Omnia', steelPath: false },
    },
    3,
    NOW_ISO,
  );
  assert.equal(evaluateTodoAvailability(normalFissure, world, NOW_MS).status, 'waiting');

  // Reward mission match (Catalyst)
  const catalystTodo = createTodoItem(
    {
      title: '土豆入侵提醒',
      category: 'farming',
      trigger: { kind: 'reward_mission', rewardCategory: 'catalyst' },
    },
    4,
    NOW_ISO,
  );
  const rewardEv = evaluateTodoAvailability(catalystTodo, world, NOW_MS);
  assert.equal(rewardEv.status, 'ready');
  assert.equal(rewardEv.isTriggeredWindow, true);
  assert.ok(rewardEv.windowKey?.startsWith('reward:inv-catalyst-1:'));

  const reactorTodo = createTodoItem(
    {
      title: '金土豆提醒',
      category: 'farming',
      trigger: { kind: 'reward_mission', rewardCategory: 'reactor' },
    },
    5,
    NOW_ISO,
  );
  assert.equal(evaluateTodoAvailability(reactorTodo, world, NOW_MS).status, 'waiting');
});

test('collectTriggeredTodoNotices deduplicates per windowKey, skips completed/muted, and re-fires on new expiry', () => {
  const world = makeWorld();
  const eidolon = createTodoItem(
    {
      id: 't-eidolon',
      title: '三傻',
      category: 'eidolon',
      target: 3,
      notifyEnabled: true,
      trigger: { kind: 'cycle', cycleId: 'cetus', targetState: 'night' },
    },
    0,
    NOW_ISO,
  );
  const muted = createTodoItem(
    {
      id: 't-muted',
      title: '静音仲裁',
      category: 'arbitration',
      notifyEnabled: false,
      trigger: { kind: 'arbitration', tiers: ['S'] },
    },
    1,
    NOW_ISO,
  );
  const done = createTodoItem(
    {
      id: 't-done',
      title: '已完成赏金',
      category: 'bounty',
      completed: true,
      notifyEnabled: true,
      trigger: { kind: 'bounty_reward', query: '阿耶精华' },
    },
    2,
    NOW_ISO,
  );
  const alwaysReady = createTodoItem(
    {
      id: 't-always',
      title: '普通任务',
      notifyEnabled: true,
      trigger: { kind: 'always' },
    },
    3,
    NOW_ISO,
  );

  const todos = [eidolon, muted, done, alwaysReady];
  const seen = new Set<string>();

  const first = collectTriggeredTodoNotices(todos, world, seen, NOW_MS, false);
  assert.equal(first.length, 1);
  assert.equal(first[0].todoId, 't-eidolon');
  assert.ok(first[0].title.includes('三傻'));

  // Recording windowKey suppresses repeat notifications in the same window
  seen.add(first[0].windowKey);
  const second = collectTriggeredTodoNotices(todos, world, seen, NOW_MS + 60_000, false);
  assert.equal(second.length, 0);

  // Next Cetus Night window with a brand-new expiry fires again!
  const nextNightMs = NOW_MS + 150 * 60_000;
  const nextNightWorld = makeWorld({
    cycles: [
      {
        id: 'cetus',
        name: 'Plains of Eidolon',
        state: 'night',
        nextState: 'day',
        expiry: new Date(nextNightMs + 50 * 60_000).toISOString(),
      },
    ],
  });
  const third = collectTriggeredTodoNotices(todos, nextNightWorld, seen, nextNightMs, false);
  assert.equal(third.length, 1);
  assert.notEqual(third[0].windowKey, first[0].windowKey);
});

test('applyTodoScheduledResets resets daily tasks at UTC midnight and weekly tasks at UTC Monday 00:00', () => {
  const sundayLateMs = Date.parse('2026-11-29T23:55:00.000Z');
  const sundayIso = new Date(sundayLateMs).toISOString();

  const daily = createTodoItem(
    {
      id: 'daily-1',
      title: '每日突击',
      target: 3,
      current: 3,
      completed: true,
      resetPolicy: 'daily',
    },
    0,
    sundayIso,
  );
  const weekly = createTodoItem(
    {
      id: 'weekly-1',
      title: '执刑官猎杀',
      target: 1,
      current: 1,
      completed: true,
      resetPolicy: 'weekly',
    },
    1,
    sundayIso,
  );
  const permanent = createTodoItem(
    {
      id: 'perm-1',
      title: '永久任务',
      target: 1,
      current: 1,
      completed: true,
      resetPolicy: 'none',
    },
    2,
    sundayIso,
  );

  assert.equal(daily.lastResetKey, '2026-11-29');
  assert.equal(weekly.lastResetKey, todoResetKeyForPolicy('weekly', sundayLateMs));

  // Same UTC day -> no reset
  const sameDay = applyTodoScheduledResets([daily, weekly, permanent], sundayLateMs + 60_000);
  assert.equal(sameDay.changed, false);
  assert.equal(sameDay.todos[0].completed, true);
  assert.equal(sameDay.todos[1].completed, true);

  // Crosses UTC Monday 00:00 -> BOTH daily and weekly reset, permanent stays completed
  const mondayEarlyMs = Date.parse('2026-11-30T00:01:00.000Z');
  const crossedMonday = applyTodoScheduledResets([daily, weekly, permanent], mondayEarlyMs);
  assert.equal(crossedMonday.changed, true);
  assert.equal(crossedMonday.todos[0].completed, false);
  assert.equal(crossedMonday.todos[0].current, 0);
  assert.equal(crossedMonday.todos[0].lastResetKey, '2026-11-30');
  assert.equal(crossedMonday.todos[1].completed, false);
  assert.equal(crossedMonday.todos[1].current, 0);
  assert.notEqual(crossedMonday.todos[1].lastResetKey, weekly.lastResetKey);
  assert.equal(crossedMonday.todos[2].completed, true);

  // Tuesday UTC -> daily resets again, weekly stays completed
  const mondayCompletedWeekly = toggleTodoComplete(crossedMonday.todos[1], true, new Date(mondayEarlyMs).toISOString());
  const mondayCompletedDaily = toggleTodoComplete(crossedMonday.todos[0], true, new Date(mondayEarlyMs).toISOString());
  const tuesdayMs = Date.parse('2026-12-01T00:05:00.000Z');
  const crossedTuesday = applyTodoScheduledResets([mondayCompletedDaily, mondayCompletedWeekly], tuesdayMs);
  assert.equal(crossedTuesday.changed, true);
  assert.equal(crossedTuesday.todos[0].completed, false);
  assert.equal(crossedTuesday.todos[1].completed, true);
});

test('reorderTodos, stepTodoProgress, toggleTodoComplete, sortTodosForHud, and parse/serialize roundtrip work cleanly', () => {
  const a = createTodoItem({ id: 'a', title: 'Task A', target: 3 }, 0, NOW_ISO);
  const b = createTodoItem({ id: 'b', title: 'Task B', target: 1 }, 1, NOW_ISO);
  const c = createTodoItem({ id: 'c', title: 'Task C', target: 1 }, 2, NOW_ISO);

  // Reorder C above A
  const reordered = reorderTodos([a, b, c], 'c', 'a');
  assert.deepEqual(
    reordered.map(t => [t.id, t.priority]),
    [
      ['c', 0],
      ['a', 1],
      ['b', 2],
    ],
  );

  // Move B to index 0
  const moved = moveTodoToIndex(reordered, 'b', 0);
  assert.deepEqual(
    moved.map(t => t.id),
    ['b', 'c', 'a'],
  );

  // Progress stepping clamps 0..target and auto-completes at target
  let stepped = stepTodoProgress(a, 1, NOW_ISO);
  assert.equal(stepped.current, 1);
  assert.equal(stepped.completed, false);
  stepped = stepTodoProgress(stepped, 5, NOW_ISO);
  assert.equal(stepped.current, 3);
  assert.equal(stepped.completed, true);
  stepped = stepTodoProgress(stepped, -1, NOW_ISO);
  assert.equal(stepped.current, 2);
  assert.equal(stepped.completed, false);
  stepped = stepTodoProgress(stepped, -99, NOW_ISO);
  assert.equal(stepped.current, 0);

  // Toggle complete sets current = target; unchecking reduces countable current below target
  const checked = toggleTodoComplete(a, true, NOW_ISO);
  assert.equal(checked.completed, true);
  assert.equal(checked.current, 3);
  const unchecked = toggleTodoComplete(checked, false, NOW_ISO);
  assert.equal(unchecked.completed, false);
  assert.equal(unchecked.current, 2);

  // HUD sorting order: Triggered Ready -> Always Ready -> Waiting -> Completed
  const world = makeWorld();
  const list: TodoItem[] = [
    createTodoItem({ id: 'done', title: 'Done', completed: true, priority: 0 }, 0, NOW_ISO),
    createTodoItem(
      { id: 'wait', title: 'Waiting', priority: 1, trigger: { kind: 'cycle', cycleId: 'vallis', targetState: 'warm' } },
      1,
      NOW_ISO,
    ),
    createTodoItem({ id: 'always', title: 'Always', priority: 2, trigger: { kind: 'always' } }, 2, NOW_ISO),
    createTodoItem(
      { id: 'live', title: 'Triggered', priority: 3, trigger: { kind: 'cycle', cycleId: 'cetus', targetState: 'night' } },
      3,
      NOW_ISO,
    ),
  ];
  const sorted = sortTodosForHud(
    list.map(todo => ({ todo, eval: evaluateTodoAvailability(todo, world, NOW_MS) })),
  );
  assert.deepEqual(
    sorted.map(x => x.todo.id),
    ['live', 'always', 'wait', 'done'],
  );

  // Serialize + parse roundtrip & corruption safety
  const json = serializeTodoList(list);
  const parsed = parseTodoList(json);
  assert.equal(parsed.length, 4);
  assert.deepEqual(parseTodoList('not-valid-json'), []);
  assert.deepEqual(parseTodoList({ notAnArray: true }), []);
  assert.ok(TODO_QUICK_PRESETS.length >= 4);
});

test('expired cached non-Duviri cycles stay waiting without notices and policy-mismatched reset keys preserve progress', () => {
  const expiredWorld = makeWorld({
    cycles: [
      {
        id: 'cetus',
        name: 'Plains of Eidolon',
        state: 'night',
        nextState: 'day',
        expiry: new Date(NOW_MS - 30 * 60_000).toISOString(),
      },
    ],
  });
  const nightTodo = createTodoItem(
    {
      id: 'expired-cetus',
      title: '三傻',
      notifyEnabled: true,
      trigger: { kind: 'cycle', cycleId: 'cetus', targetState: 'night' },
    },
    0,
    NOW_ISO,
  );
  const ev = evaluateTodoAvailability(nightTodo, expiredWorld, NOW_MS, false);
  assert.equal(ev.status, 'waiting');
  assert.equal(ev.isTriggeredWindow, false);
  assert.equal(ev.expiresAt, null);
  assert.equal(ev.countdownZh, null);
  assert.equal(ev.countdownEn, null);
  assert.equal(collectTriggeredTodoNotices([nightTodo], expiredWorld, new Set(), NOW_MS, false).length, 0);

  let switched = createTodoItem(
    { id: 'switch-policy', title: '切换重置周期', target: 5, resetPolicy: 'daily' },
    0,
    NOW_ISO,
  );
  switched = stepTodoProgress(switched, 3, new Date(NOW_MS + 10_000).toISOString());
  const withStaleDailyKey: TodoItem = {
    ...switched,
    resetPolicy: 'weekly',
    updatedAt: new Date(NOW_MS + 20_000).toISOString(),
  };
  const checked = applyTodoScheduledResets([withStaleDailyKey], NOW_MS + 80_000);
  assert.equal(checked.todos[0].current, 3);
  assert.equal(checked.todos[0].lastResetKey, todoResetKeyForPolicy('weekly', NOW_MS + 80_000));
});
