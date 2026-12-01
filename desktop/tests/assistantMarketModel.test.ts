import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeMyOrders,
  buildMarketOrderActionPlan,
  formatMarketPlanPatch,
  MAX_MARKET_PLAN_OPS,
  resolveWfmItem,
  summarizeMarketBook,
  type AssistantMarketProvider,
  type MarketCatalogItemLike,
  type WfmItemRecord,
  type WfmOrderRecord,
  type WfmSessionInfo,
} from '../src/assistantMarketModel.ts';
import { extractAssistantCardsFromToolResults } from '../src/assistantConfigModel.ts';
import {
  executeAssistantTool,
  type AssistantContext,
} from '../src/assistantModel.ts';
import { orderQuoteKey } from '../src/marketModel.ts';

const SAMPLE_CATALOG: MarketCatalogItemLike[] = [
  {
    id: '/Lotus/Powersuits/Runner/GaussPrime',
    name: 'Gauss Prime',
    zh: '高斯 Prime',
    category: 'warframe',
    prime: true,
  },
  {
    id: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint',
    name: 'Gauss Prime Chassis Blueprint',
    zh: '高斯 Prime 机体蓝图',
    category: 'component',
    prime: true,
  },
  {
    id: '/Lotus/Upgrades/CosmeticEnhancers/Utility/GainingEnergyOnEnergyPickup',
    name: 'Arcane Energize',
    zh: '赋能·充沛',
    category: 'arcane',
  },
  {
    id: '/Lotus/Types/Game/Projections/T4VoidProjectionGaussPrimeABronze',
    name: 'Axi G12 Relic',
    zh: '后纪 G12 遗物',
    category: 'relic',
  },
];

const SAMPLE_WFM_ITEMS: WfmItemRecord[] = [
  {
    id: 'wfm-gauss-set',
    slug: 'gauss_prime_set',
    i18n: {
      en: { name: 'Gauss Prime Set' },
      'zh-hans': { name: '高斯 Prime 套装' },
    },
  },
  {
    id: 'wfm-gauss-chassis',
    slug: 'gauss_prime_chassis_blueprint',
    gameRef: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint',
    i18n: {
      en: { name: 'Gauss Prime Chassis Blueprint' },
      'zh-hans': { name: '高斯 Prime 机体蓝图' },
    },
  },
  {
    id: 'wfm-arcane-energize',
    slug: 'arcane_energize',
    gameRef: '/Lotus/Upgrades/CosmeticEnhancers/Utility/GainingEnergyOnEnergyPickup',
    maxRank: 5,
    tags: ['arcane'],
    i18n: {
      en: { name: 'Arcane Energize' },
      'zh-hans': { name: '赋能·充沛' },
    },
  },
  {
    id: 'wfm-axi-g12',
    slug: 'axi_g12_relic',
    gameRef: '/Lotus/Types/Game/Projections/T4VoidProjectionGaussPrimeABronze',
    subtypes: ['intact', 'exceptional', 'flawless', 'radiant'],
    bulkTradable: true,
    i18n: {
      en: { name: 'Axi G12 Relic' },
      'zh-hans': { name: '后纪 G12 遗物' },
    },
  },
];

const TRADABLE_SLUGS: Record<string, string> = {
  '/Lotus/Powersuits/Runner/GaussPrime': 'gauss_prime_set',
  '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint':
    'gauss_prime_chassis_blueprint',
  '/Lotus/Upgrades/CosmeticEnhancers/Utility/GainingEnergyOnEnergyPickup': 'arcane_energize',
};

const SAMPLE_SESSION: WfmSessionInfo = {
  connected: true,
  verified: true,
  accountId: 'acc-self-001',
  ingameName: 'TennoTrader',
  platform: 'pc',
  status: 'ingame',
  sessionGeneration: 7,
};

const SAMPLE_MY_ORDERS: WfmOrderRecord[] = [
  {
    id: 'ord-1',
    itemId: 'wfm-gauss-set',
    type: 'sell',
    platinum: 50,
    quantity: 2,
    visible: true,
  },
  {
    id: 'ord-2',
    itemId: 'wfm-arcane-energize',
    type: 'sell',
    platinum: 950,
    quantity: 1,
    rank: 5,
    visible: true,
  },
  {
    id: 'ord-3',
    itemId: 'wfm-gauss-chassis',
    type: 'buy',
    platinum: 8,
    quantity: 3,
    visible: false,
  },
];

test('resolveWfmItem resolves by WFM ID, slug, Lotus ID, English name, Chinese name, and Prime Set suffix', () => {
  const byWfmId = resolveWfmItem('wfm-gauss-set', SAMPLE_WFM_ITEMS, SAMPLE_CATALOG, TRADABLE_SLUGS);
  assert.equal(byWfmId?.wfmItem.slug, 'gauss_prime_set');

  const bySlug = resolveWfmItem('arcane_energize', SAMPLE_WFM_ITEMS, SAMPLE_CATALOG, TRADABLE_SLUGS);
  assert.equal(bySlug?.wfmItem.id, 'wfm-arcane-energize');
  assert.equal(bySlug?.nameZh, '赋能·充沛');

  const byLotus = resolveWfmItem(
    '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint',
    SAMPLE_WFM_ITEMS,
    SAMPLE_CATALOG,
    TRADABLE_SLUGS,
  );
  assert.equal(byLotus?.wfmItem.slug, 'gauss_prime_chassis_blueprint');

  const byZhSet = resolveWfmItem('高斯 Prime 套装', SAMPLE_WFM_ITEMS, SAMPLE_CATALOG, TRADABLE_SLUGS);
  assert.equal(byZhSet?.wfmItem.slug, 'gauss_prime_set');

  const byEnSet = resolveWfmItem('Gauss Prime Set', SAMPLE_WFM_ITEMS, SAMPLE_CATALOG, TRADABLE_SLUGS);
  assert.equal(byEnSet?.wfmItem.slug, 'gauss_prime_set');

  const byBasePrime = resolveWfmItem('高斯 Prime', SAMPLE_WFM_ITEMS, SAMPLE_CATALOG, TRADABLE_SLUGS);
  assert.equal(byBasePrime?.wfmItem.slug, 'gauss_prime_set');

  assert.equal(resolveWfmItem('nonexistent_item_xyz', SAMPLE_WFM_ITEMS, SAMPLE_CATALOG, TRADABLE_SLUGS), null);
});

test('summarizeMarketBook filters offline and self orders, matches rank, and computes spread & competitive sell price', () => {
  const bookRows: WfmOrderRecord[] = [
    // Self order — must be excluded
    {
      id: 'self-1',
      itemId: 'wfm-arcane-energize',
      type: 'sell',
      platinum: 500,
      quantity: 1,
      rank: 5,
      visible: true,
      user: { id: 'acc-self-001', ingameName: 'TennoTrader', status: 'ingame', locale: 'en' },
    },
    // Offline seller — must be excluded
    {
      id: 'off-1',
      itemId: 'wfm-arcane-energize',
      type: 'sell',
      platinum: 600,
      quantity: 1,
      rank: 5,
      visible: true,
      user: { id: 'u-off', ingameName: 'OfflineGuy', status: 'offline', locale: 'en' },
    },
    // Different rank (R0) — must be excluded when querying R5
    {
      id: 'r0-1',
      itemId: 'wfm-arcane-energize',
      type: 'sell',
      platinum: 45,
      quantity: 2,
      rank: 0,
      visible: true,
      user: { id: 'u-r0', ingameName: 'RankZero', status: 'ingame', locale: 'en' },
    },
    // Online-only seller (cheaper than ingame, should appear in onlineLowest but not ingameLowest)
    {
      id: 'on-1',
      itemId: 'wfm-arcane-energize',
      type: 'sell',
      platinum: 880,
      quantity: 1,
      rank: 5,
      visible: true,
      user: { id: 'u-on', ingameName: 'WebOnly', status: 'online', locale: 'en' },
    },
    // In-game sellers R5
    {
      id: 'ig-s1',
      itemId: 'wfm-arcane-energize',
      type: 'sell',
      platinum: 920,
      quantity: 1,
      rank: 5,
      visible: true,
      user: { id: 'u-s1', ingameName: 'SellerOne', status: 'ingame', locale: 'en' },
    },
    {
      id: 'ig-s2',
      itemId: 'wfm-arcane-energize',
      type: 'sell',
      platinum: 940,
      quantity: 2,
      rank: 5,
      visible: true,
      user: { id: 'u-s2', ingameName: 'SellerTwo', status: 'ingame', locale: 'en' },
    },
    // In-game buyers R5
    {
      id: 'ig-b1',
      itemId: 'wfm-arcane-energize',
      type: 'buy',
      platinum: 850,
      quantity: 1,
      rank: 5,
      visible: true,
      user: { id: 'u-b1', ingameName: 'BuyerOne', status: 'ingame', locale: 'en' },
    },
  ];

  const summary = summarizeMarketBook(bookRows, { rank: 5 }, 'acc-self-001');
  assert.equal(summary.lowestIngameSell, 920);
  assert.equal(summary.highestIngameBuy, 850);
  assert.equal(summary.lowestOnlineSell, 880);
  assert.equal(summary.spread, 70);
  assert.equal(summary.suggestedCompetitiveSell, 919);
  assert.equal(summary.totalIngameSellers, 2);
  assert.equal(summary.totalIngameBuyers, 1);
  assert.equal(summary.totalOnlineSellers, 3);
  assert.equal(summary.topIngameSells[0].ingameName, 'SellerOne');
});

test('analyzeMyOrders computes undercut amounts, sorts undercut orders first, and totals listed Platinum', () => {
  const lowestMap: Record<string, number> = {
    [orderQuoteKey(SAMPLE_MY_ORDERS[0])]: 40, // listed 50 -> undercut by 10
    [orderQuoteKey(SAMPLE_MY_ORDERS[1])]: 920, // listed 950 -> undercut by 30
  };

  const analysis = analyzeMyOrders(
    SAMPLE_MY_ORDERS,
    SAMPLE_WFM_ITEMS,
    SAMPLE_CATALOG,
    lowestMap,
    'zh',
    TRADABLE_SLUGS,
  );

  assert.equal(analysis.totalOrders, 3);
  assert.equal(analysis.sellCount, 2);
  assert.equal(analysis.buyCount, 1);
  assert.equal(analysis.visibleCount, 2);
  assert.equal(analysis.hiddenCount, 1);
  assert.equal(analysis.totalSellPlatinum, 50 * 2 + 950);
  assert.equal(analysis.totalBuyPlatinum, 8 * 3);
  assert.equal(analysis.undercutCount, 2);

  // Largest undercut (30p on Arcane Energize) sorted first
  assert.equal(analysis.orders[0].orderId, 'ord-2');
  assert.equal(analysis.orders[0].undercutBy, 30);
  assert.equal(analysis.orders[0].suggestedPrice, 919);
  assert.equal(analysis.orders[1].orderId, 'ord-1');
  assert.equal(analysis.orders[1].undercutBy, 10);
  assert.equal(analysis.orders[1].suggestedPrice, 39);
});

test('buildMarketOrderActionPlan validates bounds, flags price anomalies/stock/duplicates, caps at 10, and formatMarketPlanPatch emits exact WFM v2 payloads', () => {
  const lowestBySlug: Record<string, number> = {
    gauss_prime_set: 40,
    gauss_prime_chassis_blueprint: 15,
    arcane_energize: 900,
    axi_g12_relic: 10,
  };
  const inventory = {
    complete: true,
    counts: {
      '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint': 1,
      '/Lotus/Types/Game/Projections/T4VoidProjectionGaussPrimeABronze': 5,
    },
    upgradeCountsByRank: {
      '/Lotus/Upgrades/CosmeticEnhancers/Utility/GainingEnergyOnEnergyPickup': { 5: 1 },
    },
  };

  const plan = buildMarketOrderActionPlan({
    planId: 'plan-test-1',
    createdAt: '2026-11-30T12:00:00.000Z',
    session: SAMPLE_SESSION,
    wfmItems: SAMPLE_WFM_ITEMS,
    myOrders: SAMPLE_MY_ORDERS,
    catalog: SAMPLE_CATALOG,
    tradableSlugs: TRADABLE_SLUGS,
    inventory,
    lowestSellBySlug: lowestBySlug,
    operations: [
      // 0: update sell with extreme underprice (>30% below 40p) -> danger warning
      { kind: 'update', orderId: 'ord-1', platinum: 20, reason: 'Fast sell test' },
      // 1: create sell exceeding stock (owned=1, qty=3)
      {
        kind: 'create',
        query: '高斯 Prime 机体蓝图',
        orderType: 'sell',
        platinum: 14,
        quantity: 3,
      },
      // 2: create duplicate sell order for Gauss Prime Set
      {
        kind: 'create',
        slug: 'gauss_prime_set',
        orderType: 'sell',
        platinum: 39,
        quantity: 1,
      },
      // 3: close existing order (qty 1 of 2)
      { kind: 'close', orderId: 'ord-1', quantity: 1 },
      // 4: delete buy order
      { kind: 'delete', orderId: 'ord-3' },
      // 5: set_all_visibility false
      { kind: 'set_all_visibility', visible: false },
      // 6: invalid orderId -> rejected
      { kind: 'delete', orderId: 'ord-does-not-exist' },
      // 7: create relic with subtype & perTrade
      {
        kind: 'create',
        slug: 'axi_g12_relic',
        orderType: 'sell',
        platinum: 10,
        quantity: 4,
        subtype: 'radiant',
        perTrade: 2,
      },
      // 8: no-change update -> warn
      { kind: 'update', orderId: 'ord-2', platinum: 950, quantity: 1, visible: true },
    ],
  });

  assert.equal(plan.operations.length, 8);
  assert.equal(plan.rejected.length, 1);
  assert.equal(plan.rejected[0].index, 6);

  // Op 0: danger warning for >30% below live market lowest
  const opUpdateDanger = plan.operations[0];
  assert.equal(opUpdateDanger.previousPlatinum, 50);
  assert.equal(opUpdateDanger.platinum, 20);
  assert.ok(
    opUpdateDanger.warnings.some(
      w => w.severity === 'danger' && w.code === 'price_far_below_market',
    ),
  );

  // Op 1: stock exceeded warning
  const opCreateStock = plan.operations[1];
  assert.equal(opCreateStock.ownedCount, 1);
  assert.ok(opCreateStock.warnings.some(w => w.code === 'exceeds_owned_stock'));

  // Op 2: duplicate sell warning
  const opDup = plan.operations[2];
  assert.ok(opDup.warnings.some(w => w.code === 'duplicate_sell_order'));

  // Op 7 (index 7 in plan.operations is no-change update)
  const opNoChange = plan.operations[7];
  assert.ok(opNoChange.warnings.some(w => w.code === 'no_effective_change'));

  // Verify exact WFM v2 payloads via formatMarketPlanPatch
  assert.deepEqual(formatMarketPlanPatch(opUpdateDanger, { platinum: 39 }), {
    action: 'update',
    key: 'ord-1',
    body: { platinum: 39 },
  });

  assert.deepEqual(formatMarketPlanPatch(plan.operations[3], { quantity: 2 }), {
    action: 'close',
    key: 'ord-1',
    body: { quantity: 2 },
  });

  assert.deepEqual(formatMarketPlanPatch(plan.operations[4]), {
    action: 'delete',
    key: 'ord-3',
    body: {},
  });

  assert.deepEqual(formatMarketPlanPatch(plan.operations[5]), {
    action: 'update_group',
    key: 'all',
    body: { visible: false },
  });

  assert.deepEqual(formatMarketPlanPatch(plan.operations[6]), {
    action: 'create',
    key: '',
    body: {
      itemId: 'wfm-axi-g12',
      type: 'sell',
      platinum: 10,
      quantity: 4,
      visible: true,
      subtype: 'radiant',
      perTrade: 2,
    },
  });

  // Batch cap at MAX_MARKET_PLAN_OPS (10)
  const twelveOps = Array.from({ length: 12 }, (_, i) => ({
    kind: 'create' as const,
    slug: 'gauss_prime_chassis_blueprint',
    orderType: 'buy' as const,
    platinum: 5 + i,
    quantity: 1,
  }));
  const capped = buildMarketOrderActionPlan({
    session: SAMPLE_SESSION,
    wfmItems: SAMPLE_WFM_ITEMS,
    myOrders: [],
    catalog: SAMPLE_CATALOG,
    operations: twelveOps,
  });
  assert.equal(capped.operations.length, MAX_MARKET_PLAN_OPS);
  assert.equal(capped.rejected.length, 2);
});

function createMockAssistantContext(): AssistantContext {
  return {
    catalog: SAMPLE_CATALOG,
    tradableSlugs: TRADABLE_SLUGS,
    inventory: {
      complete: true,
      counts: {
        '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint': 2,
      },
      upgradeCountsByRank: {
        '/Lotus/Upgrades/CosmeticEnhancers/Utility/GainingEnergyOnEnergyPickup': { 5: 1 },
      },
    },
    defaultLang: 'zh',
  };
}

function createMockMarketProvider(session: WfmSessionInfo): AssistantMarketProvider {
  const books: Record<string, WfmOrderRecord[]> = {
    gauss_prime_set: [
      {
        id: 'b-1',
        itemId: 'wfm-gauss-set',
        type: 'sell',
        platinum: 40,
        quantity: 2,
        visible: true,
        user: { id: 'seller-1', ingameName: 'FastTenno', status: 'ingame', locale: 'en' },
      },
      {
        id: 'b-2',
        itemId: 'wfm-gauss-set',
        type: 'buy',
        platinum: 32,
        quantity: 1,
        visible: true,
        user: { id: 'buyer-1', ingameName: 'BuyerTenno', status: 'ingame', locale: 'en' },
      },
    ],
    arcane_energize: [
      {
        id: 'b-ae-1',
        itemId: 'wfm-arcane-energize',
        type: 'sell',
        platinum: 920,
        quantity: 1,
        rank: 5,
        visible: true,
        user: { id: 'seller-ae', ingameName: 'EidolonHunter', status: 'ingame', locale: 'en' },
      },
    ],
  };

  return {
    getSession: async () => session,
    getItems: async () => SAMPLE_WFM_ITEMS,
    getBook: async (_s, slug) => books[slug] ?? [],
    getMyOrders: async () => SAMPLE_MY_ORDERS,
  };
}

test('executeAssistantTool end-to-end: market_read (book & my_orders) and propose_market_orders (logged-in + card extraction)', async () => {
  const ctx = createMockAssistantContext();
  const provider = createMockMarketProvider(SAMPLE_SESSION);

  // market_read(kind: 'book')
  const bookRes = await executeAssistantTool(
    ctx,
    'market_read',
    { kind: 'book', query: '高斯 Prime 套装' },
    { market: provider },
  );
  assert.equal(bookRes.ok, true);
  if (bookRes.ok && bookRes.tool === 'market_read' && bookRes.data.kind === 'book') {
    assert.equal(bookRes.data.result.found, true);
    assert.equal(bookRes.data.result.item?.slug, 'gauss_prime_set');
    assert.equal(bookRes.data.result.book?.lowestIngameSell, 40);
    assert.equal(bookRes.data.result.book?.highestIngameBuy, 32);
    assert.equal(bookRes.data.result.book?.spread, 8);
    assert.equal(bookRes.data.result.book?.suggestedCompetitiveSell, 39);
  }

  // market_read(kind: 'my_orders') with live undercut detection
  const ordersRes = await executeAssistantTool(
    ctx,
    'market_read',
    { kind: 'my_orders', orderType: 'all', checkUndercuts: true },
    { market: provider },
  );
  assert.equal(ordersRes.ok, true);
  if (ordersRes.ok && ordersRes.tool === 'market_read' && ordersRes.data.kind === 'my_orders') {
    assert.equal(ordersRes.data.result.authenticated, true);
    assert.equal(ordersRes.data.result.undercutsChecked, 2);
    assert.equal(ordersRes.data.result.analysis?.undercutCount, 2);
    assert.equal(ordersRes.data.result.analysis?.orders[0].orderId, 'ord-2');
    assert.equal(ordersRes.data.result.analysis?.orders[0].undercutBy, 30);
  }

  // propose_market_orders builds confirmation plan without mutating live orders
  const planRes = await executeAssistantTool(
    ctx,
    'propose_market_orders',
    {
      operations: [
        { kind: 'update', orderId: 'ord-1', platinum: 39, reason: 'Undercut 40p lowest sell' },
        { kind: 'update', orderId: 'ord-2', platinum: 919, reason: 'Undercut 920p lowest sell' },
      ],
    },
    { market: provider },
  );
  assert.equal(planRes.ok, true);
  if (planRes.ok && planRes.tool === 'propose_market_orders') {
    assert.equal(planRes.data.requiresConfirmation, true);
    assert.equal(planRes.data.executed, false);
    assert.equal(planRes.data.plan?.operations.length, 2);
    assert.equal(planRes.data.plan?.operations[0].previousPlatinum, 50);
    assert.equal(planRes.data.plan?.operations[0].platinum, 39);
    assert.equal(planRes.data.plan?.operations[0].marketLowestSell, 40);
  }

  // Verify extractAssistantCardsFromToolResults emits both market_book and market_plan cards
  const cards = extractAssistantCardsFromToolResults([
    { tool: 'market_read', result: bookRes },
    { tool: 'propose_market_orders', result: planRes },
  ]);
  assert.equal(cards.some(c => c.kind === 'market_book'), true);
  assert.equal(cards.some(c => c.kind === 'market_plan'), true);
});

test('executeAssistantTool gracefully guides unauthenticated user to Warframe.market Sign-In', async () => {
  const ctx = createMockAssistantContext();
  const loggedOutProvider = createMockMarketProvider({
    connected: false,
    platform: 'pc',
  });

  const ordersRes = await executeAssistantTool(
    ctx,
    'market_read',
    { kind: 'my_orders', checkUndercuts: true },
    { market: loggedOutProvider },
  );
  assert.equal(ordersRes.ok, true);
  if (ordersRes.ok && ordersRes.tool === 'market_read' && ordersRes.data.kind === 'my_orders') {
    assert.equal(ordersRes.data.result.authenticated, false);
    assert.equal(ordersRes.data.result.needsLogin, true);
    assert.ok(ordersRes.data.result.error && ordersRes.data.result.error.includes('Warframe.market'));
  }

  const planRes = await executeAssistantTool(
    ctx,
    'propose_market_orders',
    { operations: [{ kind: 'set_all_visibility', visible: false }] },
    { market: loggedOutProvider },
  );
  assert.equal(planRes.ok, true);
  if (planRes.ok && planRes.tool === 'propose_market_orders') {
    assert.equal(planRes.data.authenticated, false);
    assert.equal(planRes.data.needsLogin, true);
    assert.equal(planRes.data.executed, false);
  }

  // Card extraction emits a needsLogin market_plan card for 1-click sign-in
  const cards = extractAssistantCardsFromToolResults([
    { tool: 'propose_market_orders', result: planRes },
  ]);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].kind, 'market_plan');
  if (cards[0].kind === 'market_plan') {
    assert.equal(cards[0].needsLogin, true);
  }
});
