import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getLocalDirectStarterPrompts,
  planLocalDirectIntent,
  runLocalDirectOrdisTurn,
} from '../src/assistant/localDirectModel.ts';
import type { AssistantContext, AssistantToolHooks } from '../src/assistantModel.ts';
import { defaultSubscriptions, type WorldStatus } from '../src/worldModel.ts';

function makeMinimalAssistantContext(): AssistantContext {
  return {
    catalog: [
      {
        id: '/Lotus/Powersuits/Wisp/WispPrime',
        name: 'Wisp Prime',
        zh: 'Wisp Prime',
        cat: 'Warframes',
        prime: true,
        vaulted: false,
        slug: 'wisp_prime_set',
        tradable: true,
        price: 55,
      },
      {
        id: '/Lotus/Weapons/Tenno/Rifle/Torid',
        name: 'Torid',
        zh: '托里德',
        cat: 'Primary',
        prime: false,
        tradable: false,
      },
    ],
    relics: [],
    defaultLang: 'zh',
    collection: null,
    world: null,
    prices: new Map([['wisp_prime_set', { price: 55, avg: 58, volume: 120 }]]),
    todos: [],
    ledger: null,
  } as unknown as AssistantContext;
}

test('planLocalDirectIntent routes core CN/EN Warframe intents cleanly without an LLM', () => {
  assert.equal(planLocalDirectIntent('你好', 'zh').kind, 'greeting');
  assert.equal(planLocalDirectIntent('/help', 'en').kind, 'help');
  assert.equal(planLocalDirectIntent('看下这张配卡图', 'zh', true).kind, 'vision_unavailable');

  const nav = planLocalDirectIntent('打开市场', 'zh');
  assert.equal(nav.kind, 'navigate');
  assert.equal(nav.targetPage, 'market');
  assert.equal(nav.calls[0]?.tool, 'app_action');

  const addTodo = planLocalDirectIntent('添加待办 刷仲裁精华', 'zh');
  assert.equal(addTodo.kind, 'todo_add');
  assert.equal(addTodo.query, '刷仲裁精华');

  const listTodo = planLocalDirectIntent('查看我的待办清单', 'zh');
  assert.equal(listTodo.kind, 'todo_list');

  const book = planLocalDirectIntent('查 Wisp Prime 价格', 'zh');
  assert.equal(book.kind, 'market_book');
  assert.equal(book.query, 'Wisp Prime');
  assert.equal(book.calls[0]?.tool, 'market_read');

  const myOrders = planLocalDirectIntent('检查我的挂单有没有被压价', 'zh');
  assert.equal(myOrders.kind, 'market_my_orders');

  assert.equal(planLocalDirectIntent('查一下我库存值多少白金', 'zh').kind, 'valuation');
  assert.equal(planLocalDirectIntent('Check my mastery progress', 'en').kind, 'mastery');
  assert.equal(planLocalDirectIntent('阿耶换什么遗物最赚', 'zh').kind, 'aya_exchange');

  const axiRelic = planLocalDirectIntent('后纪开什么核桃最赚', 'zh');
  assert.equal(axiRelic.kind, 'relics');
  assert.equal(axiRelic.era, 'Axi');

  assert.equal(planLocalDirectIntent('巴罗来了吗', 'zh').kind, 'baro');
  assert.equal(planLocalDirectIntent('现在希图斯白天还是黑夜', 'zh').kind, 'world_daily');
  assert.equal(planLocalDirectIntent('百科 托里德', 'zh').kind, 'wiki');
  assert.equal(planLocalDirectIntent('托里德', 'zh').kind, 'item_lookup');

  const complex = planLocalDirectIntent('帮我写一套钢铁之路托里德病毒切极限输出配卡并分析伤害乘区', 'zh');
  assert.equal(complex.kind, 'llm_needed');
});

test('runLocalDirectOrdisTurn executes local tools, streams text, extracts cards, and reports zero cost', async () => {
  const ctx = makeMinimalAssistantContext();
  let navigatedTo: unknown = null;
  let streamedText = '';
  const activities: string[] = [];

  const navTurn = await runLocalDirectOrdisTurn({
    prompt: '打开铸造厂',
    lang: 'zh',
    persona: 'ordis',
    ctx,
    hooks: {
      navigateApp: async target => {
        navigatedTo = target;
      },
    },
    onTextDelta: (_delta, full) => {
      streamedText = full;
    },
    onToolActivity: act => {
      activities.push(`${act.tool}:${act.status}`);
    },
  });

  assert.deepEqual(navigatedTo, { page: 'foundry' });
  assert.equal(navTurn.telemetry.modelId, 'local-direct');
  assert.equal(navTurn.telemetry.estimatedCostUsd, 0);
  assert.equal(navTurn.telemetry.inputTokens, 0);
  assert.ok(streamedText.length > 0);
  assert.deepEqual(activities, ['app_action:running', 'app_action:done']);

  const wikiTurn = await runLocalDirectOrdisTurn({
    prompt: 'wiki Torid',
    lang: 'en',
    persona: 'ordis',
    ctx,
  });
  assert.ok(wikiTurn.cards.some(c => c.kind === 'wiki'));
  assert.equal(wikiTurn.telemetry.estimatedCostUsd, 0);

  const visionTurn = await runLocalDirectOrdisTurn({
    prompt: '看图配卡',
    lang: 'zh',
    persona: 'ordis',
    hasImages: true,
    ctx,
  });
  assert.match(visionTurn.text, /本地模式/);
  assert.ok(visionTurn.followUps.length > 0);

  assert.equal(getLocalDirectStarterPrompts('zh').length, 6);
  assert.equal(getLocalDirectStarterPrompts('en').length, 6);
});

function makeRichLocalDirectContext(): AssistantContext {
  const now = Date.now();
  const inTwoHours = String(now + 2 * 3600_000);
  const inOneHour = String(now + 3600_000);
  const world: WorldStatus = {
    updatedAt: new Date(now).toISOString(),
    error: null,
    stale: false,
    cycles: [
      { id: 'cetus', name: 'Cetus', state: 'night', nextState: 'day', expiry: new Date(now + 32 * 60_000).toISOString() },
      { id: 'vallis', name: 'Orb Vallis', state: 'warm', nextState: 'cold', expiry: new Date(now + 12 * 60_000).toISOString() },
      { id: 'cambion', name: 'Cambion Drift', state: 'fass', nextState: 'vome', expiry: new Date(now + 45 * 60_000).toISOString() },
    ],
    voidTraders: [
      {
        Activation: { $date: { $numberLong: String(now - 3600_000) } },
        Expiry: { $date: { $numberLong: inTwoHours } },
        Node: 'Larunda Relay (Mercury)',
        Manifest: [
          { ItemType: '/Lotus/Upgrades/Mods/Warframe/Expert/AvatarAbilityDurationModExpert', PrimePrice: 350, RegularPrice: 100000 },
        ],
      },
    ],
    fissures: [],
    alerts: [],
    arbitrations: [],
    bounties: [],
    rewardMissions: [],
    primeVaultTraders: [],
    subscriptions: defaultSubscriptions(),
    notifications: [],
    sources: [],
  };

  return {
    catalog: [
      {
        id: '/Lotus/Powersuits/Wisp/WispPrime',
        name: 'Wisp Prime',
        zh: 'Wisp Prime',
        category: 'warframe',
        prime: true,
        vaulted: false,
      },
      {
        id: '/Lotus/Weapons/Tenno/Rifle/Torid',
        name: 'Torid',
        zh: '托里德',
        category: 'primary',
        prime: false,
        vaulted: false,
      },
      {
        id: '/Lotus/Powersuits/Khora/Khora',
        name: 'Khora',
        zh: 'Khora',
        category: 'warframe',
        prime: false,
        vaulted: false,
      },
      {
        id: '/Lotus/Upgrades/Mods/Warframe/Expert/AvatarAbilityDurationModExpert',
        name: 'Primed Continuity',
        zh: '持久力 Prime',
        category: 'mod',
        prime: true,
        vaulted: false,
      },
    ],
    officialWikis: {},
    farmCatalog: [
      {
        id: '/Lotus/Powersuits/Khora/Khora',
        name: 'Khora',
        zh: 'Khora',
        category: 'warframe',
        drops: [
          { location: 'Sanctuary Onslaught', rotation: 'C', chance: 11.28, sourceKind: 'mission' },
        ],
      } as never,
      {
        id: '/Lotus/Weapons/Tenno/Rifle/Torid',
        name: 'Torid',
        zh: '托里德',
        category: 'primary',
        drops: [
          { location: 'Bio Lab (Dojo)', rotation: null, chance: 100, sourceKind: 'mission' },
        ],
      } as never,
    ],
    itemDetails: {
      '/Lotus/Powersuits/Wisp/WispPrime': { description: 'Wisp Prime warframe', drops: [] },
      '/Lotus/Weapons/Tenno/Rifle/Torid': { description: 'Torid launcher', drops: [] },
      '/Lotus/Powersuits/Khora/Khora': {
        description: 'Khora warframe',
        drops: [{ location: 'Sanctuary Onslaught', chance: 0.1128 }],
      },
    },
    relics: [],
    masterySources: null,
    marketPrices: {
      '/Lotus/Powersuits/Wisp/WispPrime': 65,
      wisp_prime_set: 65,
      '/Lotus/Upgrades/Mods/Warframe/Expert/AvatarAbilityDurationModExpert': 140,
    },
    tradableSlugs: {
      '/Lotus/Powersuits/Wisp/WispPrime': 'wisp_prime_set',
    },
    inventorySets: [],
    plannerMods: [],
    demandCatalog: null,
    rivenCatalog: null,
    vendorCatalog: [],
    inventory: {
      complete: true,
      counts: {
        '/Lotus/Powersuits/Wisp/WispPrime': 1,
        '/Lotus/Weapons/Tenno/Rifle/Torid': 1,
      },
      pending: {
        '/Lotus/Types/Recipes/Components/FormaBlueprint': 2,
      },
      pendingEntries: [
        {
          itemType: '/Lotus/Types/Recipes/Components/FormaBlueprint',
          completionAt: new Date(Number(inOneHour)).toISOString(),
        },
      ],
      favorites: ['/Lotus/Weapons/Tenno/Rifle/Torid'],
      rivens: [
        {
          id: 'riven-1',
          itemType: '/Lotus/Upgrades/Mods/Randomized/LotusRifleRandomModRare',
          weaponName: 'Torid',
          name: 'Torid Crita-satiata',
          rerolls: 12,
          masteryLevel: 14,
          polarity: 'AP_ATTACK',
          rank: 8,
          maxRank: 8,
          veiled: false,
          tradeable: true,
          attributes: [],
        } as never,
      ],
      archonShardFrames: [],
      playerProfile: { platinum: 500, endo: 25000, ducats: 400 },
      credits: 1000000,
      masteryRank: 24,
    },
    world,
    todos: [
      {
        id: 'todo-arb-1',
        title: '刷仲裁',
        category: 'arbitration',
        priority: 1,
        current: 0,
        target: 1,
        completed: false,
        resetPolicy: 'none',
        notifyEnabled: false,
        trigger: { kind: 'always' },
        createdAt: '2026-06-01T00:00:00Z',
        updatedAt: '2026-06-01T00:00:00Z',
      } as never,
    ],
    defaultLang: 'zh',
  };
}

test('ORDIS-03/04: world cycles unwrap snapshot and item_lookup queries catalog with detail', async () => {
  const ctx = makeRichLocalDirectContext();

  const worldTurn = await runLocalDirectOrdisTurn({
    prompt: 'Check live world cycles and daily status',
    lang: 'en',
    ctx,
  });
  assert.doesNotMatch(worldTurn.text, /has not finished syncing yet/);
  assert.match(worldTurn.text, /Cetus|Orb Vallis|Cambion/i);
  assert.match(worldTurn.text, /Larunda Relay/i);

  const ownedTurn = await runLocalDirectOrdisTurn({
    prompt: 'Wisp Prime',
    lang: 'en',
    ctx,
  });
  assert.equal((ownedTurn.toolRuns[0]?.args as Record<string, unknown>).dataset, 'catalog');
  assert.ok(ownedTurn.cards.some(c => c.kind === 'item_inspect'));

  const unownedTurn = await runLocalDirectOrdisTurn({
    prompt: 'Khora',
    lang: 'en',
    ctx,
  });
  assert.ok(unownedTurn.cards.some(c => c.kind === 'item_inspect'));
});

test('ORDIS-05: todo_complete resolves matching incomplete todoId and reports clean not-found when unmatched', async () => {
  const ctx = makeRichLocalDirectContext();
  let savedTodos: unknown[] = [];
  const hooks: AssistantToolHooks = {
    saveTodos: async next => {
      savedTodos = [...next];
    },
  };

  const okTurn = await runLocalDirectOrdisTurn({
    prompt: '完成待办 刷仲裁',
    lang: 'zh',
    ctx,
    hooks,
  });
  assert.equal(okTurn.toolRuns[0]?.result.ok, true);
  assert.equal((okTurn.toolRuns[0]?.args as Record<string, unknown>).todoId, 'todo-arb-1');
  assert.equal(savedTodos.length, 1);
  assert.equal((savedTodos[0] as { completed?: boolean }).completed, true);

  const missingTurn = await runLocalDirectOrdisTurn({
    prompt: 'complete todo Nonexistent Task',
    lang: 'en',
    ctx,
    hooks,
  });
  assert.equal(missingTurn.toolRuns.length, 0);
  assert.match(missingTurn.text, /Could not find an incomplete todo matching/i);
});

test('ORDIS-06: farming resolves subject from catalog into itemIds without hijacking unrelated favorites', async () => {
  const ctx = makeRichLocalDirectContext();
  const farmTurn = await runLocalDirectOrdisTurn({
    prompt: 'where to farm Khora',
    lang: 'en',
    ctx,
  });
  const plannerRun = farmTurn.toolRuns.find(r => r.tool === 'run_planner');
  assert.ok(plannerRun);
  assert.deepEqual((plannerRun.args as Record<string, unknown>).itemIds, ['/Lotus/Powersuits/Khora/Khora']);
  assert.equal((plannerRun.args as Record<string, unknown>).useFavoritesIfEmpty, false);
  const goals =
    plannerRun.result.ok &&
    plannerRun.result.tool === 'run_planner' &&
    plannerRun.result.data.domain === 'farming'
      ? plannerRun.result.data.result.goals.map(g => g.name)
      : [];
  assert.ok(goals.includes('Khora'));
  assert.ok(!goals.includes('Torid'));

  const unknownFarmTurn = await runLocalDirectOrdisTurn({
    prompt: 'where to farm TotallyUnknownItemXYZ',
    lang: 'en',
    ctx,
  });
  assert.equal(
    unknownFarmTurn.toolRuns.some(r => r.tool === 'run_planner'),
    false,
  );
  assert.match(unknownFarmTurn.text, /couldn't find an exact local catalog match/i);
});

test('ORDIS-07/08: market_my_orders checks undercuts and all 7 intents emit rich bilingual markdown summaries', async () => {
  const ctx = makeRichLocalDirectContext();
  let bookCalled = false;
  const hooks: AssistantToolHooks = {
    market: {
      getSession: async () => ({
        connected: true,
        verified: true,
        accountId: 'acc-1',
        ingameName: 'TennoTester',
        platform: 'pc',
        status: 'ingame',
      }),
      getItems: async () => [
        {
          id: 'wfm-1',
          slug: 'wisp_prime_set',
          gameRef: '/Lotus/Powersuits/Wisp/WispPrime',
          name: 'Wisp Prime Set',
          i18n: { en: { name: 'Wisp Prime Set' }, 'zh-hans': { name: 'Wisp Prime 一套' } },
        },
      ],
      getMyOrders: async () => [
        {
          id: 'ord-1',
          itemId: 'wfm-1',
          type: 'sell',
          platinum: 90,
          quantity: 1,
          visible: true,
        },
      ],
      getBook: async () => {
        bookCalled = true;
        return [
          {
            id: 'other-1',
            itemId: 'wfm-1',
            type: 'sell',
            platinum: 75,
            quantity: 1,
            visible: true,
            user: { ingameName: 'Rival', status: 'ingame' },
          },
        ];
      },
    },
  };

  const ordersTurn = await runLocalDirectOrdisTurn({
    prompt: '查压价',
    lang: 'zh',
    ctx,
    hooks,
  });
  assert.equal(bookCalled, true);
  assert.equal((ordersTurn.toolRuns[0]?.args as Record<string, unknown>).checkUndercuts, true);
  assert.match(ordersTurn.text, /被压价/);
  assert.match(ordersTurn.text, /90p/);
  assert.match(ordersTurn.text, /75p/);

  const intents = [
    { prompt: 'Check Baro status', lang: 'en' as const, expect: /Baro Ki'Teer|Larunda Relay|350 Ducats/i },
    { prompt: '巴罗来了吗', lang: 'zh' as const, expect: /虚空商人巴罗|Larunda Relay|350 杜卡德/i },
    { prompt: 'What is crafting in my foundry?', lang: 'en' as const, expect: /Foundry Queue|Forma/i },
    { prompt: 'Show my rivens', lang: 'en' as const, expect: /Riven Stash|Torid|12 rolls/i },
    { prompt: 'Check archon shards', lang: 'en' as const, expect: /Archon Shards/i },
    { prompt: 'Check duplicate mods endo', lang: 'en' as const, expect: /Mods & Endo|25,000/i },
    { prompt: 'Show mining plan', lang: 'en' as const, expect: /Mining Plan/i },
  ];

  for (const tc of intents) {
    const res = await runLocalDirectOrdisTurn({ prompt: tc.prompt, lang: tc.lang, ctx });
    assert.doesNotMatch(res.text, /Local query completed|本地直达查询已完成/);
    assert.match(res.text, tc.expect);
  }
});
