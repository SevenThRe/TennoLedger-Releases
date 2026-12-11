import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  formatOrderPriceRuleBadge,
  hasActiveOrderPriceRule,
  orderPriceRuleKey,
  parseOrderPriceRuleMap,
  resolveOrderPriceRule,
  setBatchOrderPriceLocked,
  upsertOrderPriceRule,
} from '../src/marketOrderLockModel.ts';
import {
  DEFAULT_MARKET_REPRICE_STRATEGY,
  evaluateBulkReprice,
  evaluateScalarReprice,
  parseMarketRepriceStrategy,
  selectHybridLiveVerifyTargets,
  type BookQuote,
  type MarketRepriceStrategy,
} from '../src/marketPricingStrategyModel.ts';
import {
  MarketBulkRunner,
  buildBulkPlan,
  type BulkContext,
  type BulkOrder,
} from '../src/marketBulkModel.ts';
import { marketSuggestedPrice, marketTradeQuotes } from '../src/marketModel.ts';
import { parseMarketPreferences } from '../src/marketPreferencesModel.ts';

const baseStrategy = (patch: Partial<MarketRepriceStrategy> = {}): MarketRepriceStrategy => ({
  ...DEFAULT_MARKET_REPRICE_STRATEGY,
  reference: 'lowest-credible',
  offsetPlatinum: -1,
  maxDropPercent: 0,
  ...patch,
});

const makeOrder = (patch: Partial<BulkOrder> = {}): BulkOrder => ({
  id: 'ord-1',
  itemId: 'frost_prime_set_id',
  type: 'sell',
  platinum: 150,
  quantity: 2,
  visible: true,
  rank: 0,
  ...patch,
});

const makeQuote = (id: string, platinum: number, extra: Partial<BookQuote> = {}): BookQuote => ({
  id,
  itemId: 'frost_prime_set_id',
  type: 'sell',
  platinum,
  quantity: 2,
  visible: true,
  rank: 0,
  user: { id: `seller-${id}`, status: 'ingame', locale: 'en', reputation: 15 },
  ...extra,
});

test('per-order price rules persist across order IDs via normalized variant key and auto-prune empty rules', () => {
  const orderA = makeOrder({ id: 'old-id', rank: null });
  const orderRecreated = makeOrder({ id: 'new-id', rank: 0 });
  assert.equal(orderPriceRuleKey(orderA), orderPriceRuleKey(orderRecreated));

  let rules = upsertOrderPriceRule({}, orderA, { locked: true, minPlatinum: 120 }, '2026-12-10T00:00:00Z');
  const resolved = resolveOrderPriceRule(rules, orderRecreated);
  assert.ok(resolved);
  assert.equal(resolved.locked, true);
  assert.equal(resolved.minPlatinum, 120);
  assert.equal(hasActiveOrderPriceRule(resolved), true);
  assert.equal(formatOrderPriceRuleBadge(resolved, false), '锁价 · ≥120P');
  assert.equal(formatOrderPriceRuleBadge(resolved, true), 'Locked · ≥120p');

  // Round-trip serialization and inverted min/max clamping
  const roundTripped = parseOrderPriceRuleMap(JSON.stringify(rules));
  assert.equal(resolveOrderPriceRule(roundTripped, orderRecreated)?.minPlatinum, 120);

  const inverted = upsertOrderPriceRule({}, orderA, { minPlatinum: 200, maxPlatinum: 150 });
  assert.equal(resolveOrderPriceRule(inverted, orderA)?.maxPlatinum, 200);

  // Unlocking & clearing bounds removes entry cleanly
  rules = upsertOrderPriceRule(rules, orderRecreated, { locked: false, minPlatinum: null });
  assert.equal(resolveOrderPriceRule(rules, orderRecreated), null);
  assert.deepEqual(rules, {});

  // Batch lock/unlock works across multiple variants
  const batchOrders = [makeOrder({ id: '1', itemId: 'a' }), makeOrder({ id: '2', itemId: 'b' })];
  const lockedBatch = setBatchOrderPriceLocked({}, batchOrders, true);
  assert.equal(resolveOrderPriceRule(lockedBatch, batchOrders[0])?.locked, true);
  assert.equal(resolveOrderPriceRule(lockedBatch, batchOrders[1])?.locked, true);
  const unlockedBatch = setBatchOrderPriceLocked(lockedBatch, batchOrders, false);
  assert.deepEqual(unlockedBatch, {});
});

test('price-locked orders skip HTTP book fetches in hybrid planner and refuse reprice in live & scalar modes', () => {
  const lockedOrder = makeOrder({ id: 'locked-1', itemId: 'item-locked', platinum: 180 });
  const unlockedOrder = makeOrder({ id: 'open-2', itemId: 'item-open', platinum: 60 });
  const lockedRule = { locked: true, minPlatinum: 140, maxPlatinum: null };

  const hybrid = selectHybridLiveVerifyTargets({
    orders: [lockedOrder, unlockedOrder],
    slugForOrder: o => (o.itemId === 'item-locked' ? 'glaive_prime_set' : 'braton_prime_set'),
    snapshotBySlug: new Map(),
    ownIds: new Set(['locked-1', 'open-2']),
    accountId: 'me',
    strategy: baseStrategy(),
    ruleForOrder: o => (o.id === 'locked-1' ? lockedRule : null),
  });

  // Locked order requires zero live HTTP calls and is immediately pre-evaluated as price-locked
  assert.equal(hybrid.fetchSpecs.length, 1);
  assert.equal(hybrid.fetchSpecs[0].slug, 'braton_prime_set');
  assert.equal(hybrid.preEvaluated.get('locked-1')?.evaluation.guardrail, 'price-locked');
  assert.equal(hybrid.preEvaluated.get('locked-1')?.evaluation.targetPrice, null);

  const scalarLocked = evaluateScalarReprice(lockedOrder, 90, baseStrategy(), lockedRule);
  assert.equal(scalarLocked.guardrail, 'price-locked');
  assert.equal(scalarLocked.targetPrice, null);
});

test('per-order minPlatinum floor and maxPlatinum cap protect vaulted sells and buy budgets independently', () => {
  const sellOrder = makeOrder({ platinum: 150 });
  const quotes = [makeQuote('1', 100), makeQuote('2', 102), makeQuote('3', 105)];

  // Custom item floor 135P overrides global minPlatinumFloor=1
  const sellRes = evaluateBulkReprice(
    sellOrder,
    quotes,
    new Set(['ord-1']),
    'me',
    baseStrategy({ minPlatinumFloor: 1 }),
    { locked: false, minPlatinum: 135, maxPlatinum: null },
  );
  assert.equal(sellRes.guardrail, null);
  assert.equal(sellRes.targetPrice, 135);
  assert.match(sellRes.detailZh, /保底 135P/);

  // Custom buy cap 35P blocks chasing competitors up to 46P
  const buyOrder = makeOrder({ id: 'buy-1', type: 'buy', platinum: 30 });
  const buyQuotes = [
    makeQuote('b1', 45, { type: 'buy' }),
    makeQuote('b2', 44, { type: 'buy' }),
    makeQuote('s1', 60, { type: 'sell' }),
    makeQuote('s2', 62, { type: 'sell' }),
  ];
  const buyRes = evaluateBulkReprice(
    buyOrder,
    buyQuotes,
    new Set(['buy-1']),
    'me',
    baseStrategy({ sideScope: 'all', mirrorBuyOffset: true }),
    { locked: false, minPlatinum: null, maxPlatinum: 35 },
  );
  assert.equal(buyRes.guardrail, null);
  assert.equal(buyRes.targetPrice, 35);
  assert.match(buyRes.detailEn, /Cap 35p/);
});

test('perTrade > 1 bundle orders normalize cross-pack unit prices when exact pack size liquidity is sparse', () => {
  const pack6Order = makeOrder({ id: 'my-pack6', platinum: 40, quantity: 18, perTrade: 6 });
  const singleUnitQuotes: BookQuote[] = [
    makeQuote('u1', 5, { quantity: 12, perTrade: 1 }),
    makeQuote('u2', 5, { quantity: 6, perTrade: 1 }),
    makeQuote('u3', 12, { quantity: 6, perTrade: 2 }), // 6p/unit
  ];

  // Single unit clearing price is 5p/unit -> 6-pack reference = 30p, with -1p offset -> 29p
  const ev = evaluateBulkReprice(
    pack6Order,
    singleUnitQuotes,
    new Set(['my-pack6']),
    'me',
    baseStrategy({ reference: 'lowest-credible', offsetPlatinum: -1 }),
  );
  assert.equal(ev.guardrail, null);
  assert.equal(ev.referencePrice, 30);
  assert.equal(ev.targetPrice, 29);
});

test('MarketBulkRunner batches preflight GET /v2/orders/my once per batch window instead of N redundant reads', async () => {
  const ctx: BulkContext = { accountId: 'me', platform: 'pc' };
  const orders: BulkOrder[] = [
    makeOrder({ id: 'o1', platinum: 50 }),
    makeOrder({ id: 'o2', platinum: 60 }),
    makeOrder({ id: 'o3', platinum: 70 }),
    makeOrder({ id: 'o4', platinum: 80 }),
  ];
  const plan = buildBulkPlan('hide', orders, orders, ctx, {
    id: 'batch-perf',
    createdAt: '2026-12-10T10:00:00Z',
    label: o => o.id,
  });

  let readCalls = 0;
  const writtenIds: string[] = [];
  const results = await new MarketBulkRunner().run(plan, {
    context: () => ctx,
    wait: async () => {},
    read: async () => {
      readCalls++;
      return orders;
    },
    write: async item => {
      writtenIds.push(item.order.id);
    },
    publish: () => {},
  });

  assert.equal(readCalls, 1, `expected 1 preflight read for 4-order batch, got ${readCalls}`);
  assert.deepEqual(writtenIds, ['o1', 'o2', 'o3', 'o4']);
  assert.ok(results.every(r => r.status === 'succeeded'));
});

test('cross-locale quote option surfaces non-English sellers and preferences default to global + Crossplay', () => {
  const prefs = parseMarketPreferences(null);
  assert.equal(prefs.marketAllLocales, true);
  assert.equal(prefs.crossplay, true);
  assert.equal(prefs.reprice.autoRepriceIntervalMinutes, 0);
  assert.equal(parseMarketRepriceStrategy({ autoRepriceIntervalMinutes: 30 }).autoRepriceIntervalMinutes, 30);

  const rows = [
    { id: 'zh-low', type: 'sell', visible: true, quantity: 2, platinum: 14, user: { status: 'ingame', locale: 'zh-hans' } },
    { id: 'en-high', type: 'sell', visible: true, quantity: 2, platinum: 20, user: { status: 'ingame', locale: 'en' } },
  ];
  // Legacy default englishOnly=true keeps existing unit test contract
  assert.deepEqual(marketTradeQuotes(rows, {}).map(r => r.id), ['en-high']);
  // UI marketAllLocales=true (englishOnly=false) includes cheaper zh-hans seller
  assert.deepEqual(marketTradeQuotes(rows, {}, true, false).map(r => r.id), ['zh-low', 'en-high']);
  assert.equal(marketSuggestedPrice(rows, {}, true, 'sell', false), 14);

  // TradeFinishAuction has zero raw untranslated CJK outside L(...) calls
  const auctionSrc = readFileSync(new URL('../src/TradeFinishAuction.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(auctionSrc, /·\s*等级\s*\$\{/);
});
