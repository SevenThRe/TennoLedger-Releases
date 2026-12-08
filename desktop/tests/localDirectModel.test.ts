import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getLocalDirectStarterPrompts,
  planLocalDirectIntent,
  runLocalDirectOrdisTurn,
} from '../src/assistant/localDirectModel.ts';
import type { AssistantContext } from '../src/assistantModel.ts';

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
