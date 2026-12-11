import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  anonymizeMarketSellerId,
  DEFAULT_MARKET_REPRICE_STRATEGY,
  evaluateBulkReprice,
  selectHybridLiveVerifyTargets,
} from '../src/marketPricingStrategyModel.ts';
import {
  MarketBulkRunner,
  backfillTopBookVariantFields,
  resolveEffectiveBulkPriceItems,
} from '../src/marketBulkModel.ts';
import { clampPriceToOrderRule, upsertOrderPriceRule } from '../src/marketOrderLockModel.ts';
import { marketWriteDefinitelyRejected } from '../src/marketActions.ts';
import { estimateSimultaneousEquippedModCopies } from '../src/modEquippedCountModel.ts';
import {
  activeManualMarketSources,
  isManualMarketBusy,
  setManualMarketBusy,
} from '../src/marketEvents.ts';
import {
  buildListingInventoryGuard,
  matchesListingInventoryGuard,
} from '../src/inventoryListingModel.ts';
import { matchTradeFinish, planSharedPartSiblingTrims } from '../src/tradeFinishModel.ts';
import { resolveListedForItem } from '../src/saleFilter.ts';
import { createUpgradeBookCache } from '../src/upgradeQuotes.ts';

function edgeAnonId(raw: string): string {
  const clean = raw.trim();
  if (!clean) return '';
  if (/^s_[0-9a-f]{10}$/.test(clean)) return clean;
  return `s_${createHash('sha256').update(clean, 'utf8').digest('hex').slice(0, 10)}`;
}

test('anonymizeMarketSellerId matches market-edge SHA-256 format and excludes anonymized self quotes & hybrid snapshot hits', () => {
  for (const id of ['tenno-user-42', '  padded-id  ', 'Tenno中文_αβ', '', 's_0123456789']) {
    assert.equal(anonymizeMarketSellerId(id), edgeAnonId(id));
  }

  const selfRaw = 'my-wfm-account-id';
  const selfAnon = anonymizeMarketSellerId(selfRaw);
  const myOrder = {
    id: 'my-order',
    itemId: 'item-1',
    type: 'sell' as const,
    platinum: 40,
    quantity: 2,
    visible: true,
  };
  const res = evaluateBulkReprice(
    { ...myOrder, platinum: 50 },
    [
      {
        id: 'other-anon-quote',
        itemId: 'item-1',
        type: 'sell',
        platinum: 42,
        quantity: 2,
        visible: true,
        user: { id: selfAnon, ingameName: 'SelfHidden', status: 'ingame', reputation: 10 },
      },
      {
        id: 'peer-1',
        itemId: 'item-1',
        type: 'sell',
        platinum: 60,
        quantity: 3,
        visible: true,
        user: { id: 'seller-a', ingameName: 'PeerA', status: 'ingame', reputation: 10 },
      },
      {
        id: 'peer-2',
        itemId: 'item-1',
        type: 'sell',
        platinum: 62,
        quantity: 2,
        visible: true,
        user: { id: 'seller-b', ingameName: 'PeerB', status: 'ingame', reputation: 10 },
      },
    ],
    new Set(['my-order']),
    selfRaw,
    {
      ...DEFAULT_MARKET_REPRICE_STRATEGY,
      reference: 'lowest-credible',
      offsetPlatinum: -1,
      antiSpoofProtection: false,
      maxDropPercent: 100,
    },
    null,
  );
  // Ignores own anonymized quote at 42p and targets 60p - 1 = 59p
  assert.equal(res.targetPrice, 59);

  // Hybrid pre-filter must exclude user's own anonymized 40p sample and queue live book_top verification
  const nowMs = Date.parse('2026-12-11T01:00:00.000Z');
  const hybrid = selectHybridLiveVerifyTargets({
    orders: [myOrder],
    slugForOrder: () => 'item_one',
    snapshotBySlug: new Map([
      [
        'item_one',
        {
          slug: 'item_one',
          priceFetchedAt: '2026-12-11T00:59:00.000Z',
          maximumBuy: 20,
          samples: [
            { sellerId: selfAnon, status: 'ingame', unitPrice: 40, quantity: 1, perTrade: 1 },
            { sellerId: 's_1111111111', status: 'ingame', unitPrice: 60, quantity: 1, perTrade: 1 },
            { sellerId: 's_2222222222', status: 'ingame', unitPrice: 61, quantity: 1, perTrade: 1 },
            { sellerId: 's_3333333333', status: 'ingame', unitPrice: 62, quantity: 1, perTrade: 1 },
          ],
        },
      ],
    ]),
    ownIds: new Set(['my-order']),
    accountId: selfRaw,
    strategy: {
      ...DEFAULT_MARKET_REPRICE_STRATEGY,
      reference: 'lowest-credible',
      offsetPlatinum: 0,
      antiSpoofProtection: false,
      maxDropPercent: 100,
    },
    nowMs,
  });
  assert.equal(hybrid.preEvaluated.has('my-order'), false);
  assert.equal(hybrid.fetchSpecs.length, 1);
  assert.equal(hybrid.fetchSpecs[0]?.action, 'book_top');
});

test('upsertOrderPriceRule single-sided maxPlatinum update lowers minPlatinum and strategy honors custom floor overrides', () => {
  const order = {
    id: 'ord-1',
    itemId: 'item-mod',
    type: 'sell' as const,
    platinum: 20,
    quantity: 1,
    rank: 0,
  };
  let rules = upsertOrderPriceRule({}, order, { minPlatinum: 30, maxPlatinum: 50 });
  const bothSided = upsertOrderPriceRule(rules, order, { minPlatinum: 200, maxPlatinum: 150 });
  assert.equal(bothSided[Object.keys(bothSided)[0]].maxPlatinum, 200);

  // Single-sided maxPlatinum lower than existing minPlatinum clamps minPlatinum down to 12
  rules = upsertOrderPriceRule(rules, order, { maxPlatinum: 12 });
  const rule = rules[Object.keys(rules)[0]];
  assert.equal(rule.maxPlatinum, 12);
  assert.equal(rule.minPlatinum, 12);
  assert.equal(clampPriceToOrderRule(25, rule), 12);

  // Strategy with global minPlatinumFloor=25 must still honor per-order max=10
  const ev = evaluateBulkReprice(
    order,
    [
      {
        id: 'q1',
        itemId: 'item-mod',
        rank: 0,
        type: 'sell',
        platinum: 10,
        quantity: 1,
        visible: true,
        user: { id: 'u1', status: 'ingame', reputation: 5 },
      },
      {
        id: 'q2',
        itemId: 'item-mod',
        rank: 0,
        type: 'sell',
        platinum: 11,
        quantity: 1,
        visible: true,
        user: { id: 'u2', status: 'ingame', reputation: 5 },
      },
    ],
    new Set(['ord-1']),
    'me',
    {
      ...DEFAULT_MARKET_REPRICE_STRATEGY,
      reference: 'lowest-credible',
      minPlatinumFloor: 25,
      offsetPlatinum: 0,
      antiSpoofProtection: false,
      maxDropPercent: 100,
    },
    { key: rule.key, locked: false, minPlatinum: null, maxPlatinum: 10, updatedAt: '' },
  );
  assert.equal(ev.targetPrice, 10);

  // Cross-side inversion check: sell ceiling 40 vs highest buy 55 must skip cleanly instead of selling at 40
  const inverted = evaluateBulkReprice(
    { ...order, platinum: 70 },
    [
      {
        id: 's1',
        itemId: 'item-mod',
        rank: 0,
        type: 'sell',
        platinum: 35,
        quantity: 1,
        visible: true,
        user: { id: 'u1', status: 'ingame', reputation: 5 },
      },
      {
        id: 's2',
        itemId: 'item-mod',
        rank: 0,
        type: 'sell',
        platinum: 36,
        quantity: 1,
        visible: true,
        user: { id: 'u2', status: 'ingame', reputation: 5 },
      },
      {
        id: 'b1',
        itemId: 'item-mod',
        rank: 0,
        type: 'buy',
        platinum: 55,
        quantity: 1,
        visible: true,
        user: { id: 'u3', status: 'ingame', reputation: 5 },
      },
      {
        id: 'b2',
        itemId: 'item-mod',
        rank: 0,
        type: 'buy',
        platinum: 54,
        quantity: 1,
        visible: true,
        user: { id: 'u4', status: 'ingame', reputation: 5 },
      },
    ],
    new Set(['ord-1']),
    'me',
    {
      ...DEFAULT_MARKET_REPRICE_STRATEGY,
      reference: 'lowest-credible',
      minPlatinumFloor: 1,
      offsetPlatinum: 0,
      antiSpoofProtection: true,
      maxDropPercent: 100,
    },
    { key: rule.key, locked: false, minPlatinum: null, maxPlatinum: 40, updatedAt: '' },
  );
  assert.equal(inverted.targetPrice, null);
  assert.equal(inverted.guardrail, 'cross-side-inversion');
});

test('backfillTopBookVariantFields populates missing variant metadata from /top queries without overwriting existing fields', () => {
  const rows = backfillTopBookVariantFields(
    [{ id: '1', platinum: 30 }, { id: '2', platinum: 35, rank: 3 }],
    { rank: 5, subtype: 'radiant', charges: 2, amberStars: 1, cyanStars: 2 },
  );
  assert.equal(rows[0].rank, 5);
  assert.equal(rows[0].subtype, 'radiant');
  assert.equal(rows[0].charges, 2);
  assert.equal(rows[0].amberStars, 1);
  assert.equal(rows[0].cyanStars, 2);
  assert.equal(rows[1].rank, 3);
  assert.equal(rows[1].subtype, 'radiant');
});

test('marketWriteDefinitelyRejected recognizes pre-send aborts while leaving account/duplicate protection conservative', () => {
  assert.equal(marketWriteDefinitelyRejected('ERR::MARKET_LOCAL_PRE_SEND_ABORT'), true);
  assert.equal(marketWriteDefinitelyRejected('ERR::MARKET_ACCOUNT_CHANGED'), false);
  assert.equal(marketWriteDefinitelyRejected('ERR::MARKET_WRITE_DUPLICATE'), false);
});

test('estimateSimultaneousEquippedModCopies counts simultaneous equip buckets rather than raw Warframe reuse count', () => {
  const manyFrames = Array.from({ length: 25 }, (_, i) => `/Lotus/Powersuits/Suit${i}`);
  assert.equal(estimateSimultaneousEquippedModCopies(manyFrames), 1);
  assert.equal(
    estimateSimultaneousEquippedModCopies([
      ...manyFrames,
      '/Lotus/Weapons/Tenno/Rifle/PrimaryRifle',
      '/Lotus/Types/Sentinels/SentinelWeapons/LaserRifle',
      '/Lotus/Powersuits/Excalibur/ExcaliburSpecialItems/ExaltedBlade',
    ]),
    3,
  );
});

test('manual market busy tracking supports concurrent named sources', () => {
  activeManualMarketSources.clear();
  assert.equal(isManualMarketBusy(), false);
  setManualMarketBusy('market-bulk', true);
  setManualMarketBusy('market-queue', true);
  assert.equal(isManualMarketBusy(), true);
  setManualMarketBusy('market-bulk', false);
  assert.equal(isManualMarketBusy(), true);
  setManualMarketBusy('market-queue', false);
  assert.equal(isManualMarketBusy(), false);
});

test('ListingInventoryGuard checks unranked equipment & loose unranked mods when candidate supplies guardUnrankedIds', () => {
  const snapshot = {
    complete: true,
    accountScope: 'pc:test',
    counts: { '/Lotus/ModA': 1, '/Lotus/PartB': 2 },
    pendingRecipes: {},
    favorites: [] as string[],
    unrankedEquipmentCounts: { '/Lotus/PartB': 2 },
    upgradeCountsByRank: { '/Lotus/ModA': { '0': 1 } },
    looseUnrankedMods: { '/Lotus/ModA': 1 },
  };
  const guard = buildListingInventoryGuard(
    snapshot,
    [
      {
        candidate: {
          id: 'cand-mod-a',
          listingCategory: 'mod',
          guardUnrankedIds: ['/Lotus/PartB'],
        } as never,
        parts: [{ id: '/Lotus/ModA#rank=0' } as never],
      } as never,
    ],
    {},
    false,
  );
  assert.equal(matchesListingInventoryGuard(snapshot as never, guard), true);
  assert.equal(
    matchesListingInventoryGuard(
      { ...snapshot, looseUnrankedMods: { '/Lotus/ModA': 0 } } as never,
      guard,
    ),
    false,
  );
  assert.equal(
    matchesListingInventoryGuard(
      { ...snapshot, unrankedEquipmentCounts: { '/Lotus/PartB': 1 } } as never,
      guard,
    ),
    false,
  );
});

test('tradeFinishModel validates perTrade integer multiples and skips sibling trims on stale snapshots', () => {
  const market = [{ id: 'm-1', slug: 'endo_sculpture', name: 'Statue', gameRef: '/Lotus/Statue', bulkTradable: true }];
  const orderPack3 = {
    id: 'ord-p3',
    itemId: 'm-1',
    type: 'sell' as const,
    platinum: 30,
    quantity: 6,
    perTrade: 3,
    visible: true,
  };
  const nonMultipleMatch = matchTradeFinish(
    {
      id: 'ev-1',
      side: 'sale',
      confirmed: true,
      occurredAt: '2026-12-11T00:00:00.000Z',
      accountScope: 'pc:1',
      platinum: 20,
      items: [{ itemId: '/Lotus/Statue', name: 'Statue', quantity: 2 }],
    },
    [orderPack3],
    market,
    [],
    Date.parse('2026-12-11T00:01:00.000Z'),
    'pc:1',
    true,
  );
  assert.notEqual(nonMultipleMatch.status, 'matched');

  const exactMultipleMatch = matchTradeFinish(
    {
      id: 'ev-2',
      side: 'sale',
      confirmed: true,
      occurredAt: '2026-12-11T00:00:00.000Z',
      accountScope: 'pc:1',
      platinum: 30,
      items: [{ itemId: '/Lotus/Statue', name: 'Statue', quantity: 3 }],
    },
    [orderPack3],
    market,
    [],
    Date.parse('2026-12-11T00:01:00.000Z'),
    'pc:1',
    true,
  );
  assert.equal(exactMultipleMatch.status, 'matched');

  const baseTrimParams = {
    candidate: {
      id: 'ev-3',
      side: 'sale' as const,
      confirmed: true,
      occurredAt: '2026-12-11T01:00:00.000Z',
      accountScope: 'pc:1',
      platinum: 50,
      items: [{ itemId: '/Lotus/PartA', name: 'Part A', quantity: 1 }],
    },
    match: {
      status: 'matched' as const,
      reason: 'ok',
      matches: [
        {
          order: { id: 'o-part', itemId: 'm-part', type: 'sell' as const, platinum: 20, quantity: 1, visible: true },
          market: { id: 'm-part', slug: 'part_a', name: 'Part A', gameRef: '/Lotus/PartA' },
          quantity: 1,
        },
      ],
    },
    remainingOrders: [{ id: 'o-set', itemId: 'm-set', type: 'sell' as const, platinum: 50, quantity: 1, visible: true }],
    market: [
      { id: 'm-part', slug: 'part_a', name: 'Part A', gameRef: '/Lotus/PartA' },
      { id: 'm-set', slug: 'prime_set', name: 'Prime Set', gameRef: '/Lotus/PrimeSet', tags: ['set'] },
    ],
    sets: [
      {
        parentId: '/Lotus/PrimeSet',
        slug: 'prime_set',
        name: 'Prime Set',
        parts: [{ itemId: '/Lotus/PartA', name: 'Part A', quantity: 1, countPolicy: 'unranked-instance' }],
      } as unknown as Parameters<typeof planSharedPartSiblingTrims>[0]['sets'][number],
    ],
    activeScope: 'pc:1',
  };

  // Fresh snapshot (5 minutes old) produces sibling trim
  const freshTrims = planSharedPartSiblingTrims({
    ...baseTrimParams,
    snapshot: {
      complete: true,
      accountScope: 'pc:1',
      capturedAt: '2026-12-11T00:55:00.000Z',
      counts: { '/Lotus/PartA': 0 },
      unrankedEquipmentCounts: { '/Lotus/PartA': 0 },
    },
  });
  assert.equal(freshTrims.length, 1);

  // Stale snapshot (60 minutes old > 20 min threshold) skips sibling trim
  const staleTrims = planSharedPartSiblingTrims({
    ...baseTrimParams,
    snapshot: {
      complete: true,
      accountScope: 'pc:1',
      capturedAt: '2026-12-11T00:00:00.000Z',
      counts: { '/Lotus/PartA': 0 },
      unrankedEquipmentCounts: { '/Lotus/PartA': 0 },
    },
  });
  assert.equal(staleTrims.length, 0);
});

test('resolveListedForItem checks unrankedFieldBySlug for rank 0 and upgrade cache keys split by crossplay', async () => {
  const listedBySlug = Object.assign(new Map<string, number>(), {
    byRank: new Map<string, number>(),
    unrankedFieldBySlug: new Map([['mod_slug', 3]]),
  });
  const listed = resolveListedForItem(
    '/Lotus/ModA',
    new Map(),
    listedBySlug as never,
    { '/Lotus/ModA': 'mod_slug' },
    undefined,
    0,
  );
  assert.equal(listed, 3);

  let crossplay = true;
  let calls = 0;
  const fetchBook = createUpgradeBookCache(
    async () => {
      calls++;
      return {
        data: [],
        fetchedAt: '2026-12-11T00:00:00.000Z',
      };
    },
    {
      now: () => Date.parse('2026-12-11T00:01:00.000Z'),
      interval: 0,
      cacheKeyExtra: () => String(crossplay),
    },
  );
  await fetchBook('mod_slug', 'pc');
  await fetchBook('mod_slug', 'pc');
  assert.equal(calls, 1);
  crossplay = false;
  await fetchBook('mod_slug', 'pc');
  assert.equal(calls, 2);
});

test('ReAudit: resolveEffectiveBulkPriceItems clamps before same-variant duplicate detection and MarketBulkRunner maps English Price unchanged', async () => {
  const existingOrder = {
    id: 'ord-existing',
    itemId: 'item-1',
    type: 'sell' as const,
    platinum: 50,
    quantity: 1,
    visible: true,
    rank: 0,
  };
  const plannedCollapseToCurrent = {
    id: 'ord-floor-same',
    itemId: 'item-2',
    type: 'sell' as const,
    platinum: 60,
    quantity: 1,
    visible: true,
    rank: 0,
  };
  const plannedCollapseToDup = {
    id: 'ord-floor-dup',
    itemId: 'item-1',
    type: 'sell' as const,
    platinum: 70,
    quantity: 1,
    visible: true,
    rank: 0,
  };
  const planItems = [
    {
      order: plannedCollapseToCurrent,
      label: 'Mod 2',
      action: 'update' as const,
      body: { platinum: 45 },
      reason: '',
      source: 'test',
    },
    {
      order: plannedCollapseToDup,
      label: 'Mod 1',
      action: 'update' as const,
      body: { platinum: 42 },
      reason: '',
      source: 'test',
    },
  ];
  const resolved = resolveEffectiveBulkPriceItems(
    planItems,
    [existingOrder, plannedCollapseToCurrent, plannedCollapseToDup],
    {},
    new Set([plannedCollapseToCurrent.id, plannedCollapseToDup.id]),
    true,
    order =>
      order.id === plannedCollapseToCurrent.id
        ? { locked: false, minPlatinum: 60, maxPlatinum: null }
        : { locked: false, minPlatinum: 50, maxPlatinum: null },
  );
  assert.equal(resolved[0].action, null);
  assert.equal(resolved[0].reason, 'Price unchanged');
  assert.equal(resolved[1].action, null);
  assert.match(resolved[1].reason, /same variant|already uses/i);

  const runner = new MarketBulkRunner();
  const published: Array<Array<{ id: string; status: string }>> = [];
  const results = await runner.run(
    {
      id: 'bulk-re-audit',
      context: { accountId: 'acc', platform: 'pc' },
      items: [resolved[0]],
    },
    {
      context: () => ({ accountId: 'acc', platform: 'pc' }),
      read: async () => [],
      write: async () => {},
      wait: async () => {},
      publish: rows => {
        published.push(rows.map(r => ({ id: r.id, status: r.status })));
      },
    },
  );
  assert.equal(results[0].status, 'unchanged');
  assert.ok(published.length >= 1);
});

