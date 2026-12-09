import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  DEFAULT_MARKET_REPRICE_STRATEGY,
  evaluateBulkReprice,
  evaluateScalarReprice,
  type BookQuote,
  type MarketRepriceStrategy,
} from '../src/marketPricingStrategyModel.ts';
import {
  buildBulkPlan,
  parseInlinePriceDraft,
  resolveEffectiveBulkPriceItems,
  type BulkItem,
  type BulkOrder,
} from '../src/marketBulkModel.ts';
import {
  buildCraftingReserveMap,
  buildFixStockParts,
  resolveFixOrderAvailability,
} from '../src/marketInventoryFixModel.ts';
import { saleAvailability } from '../src/saleAvailability.ts';
import { marketSlug, marketWhisper } from '../src/marketModel.ts';
import { relicWhisper } from '../src/relicTradeModel.ts';
import { veiledWhisper } from '../src/veiledTradeModel.ts';
import { attributeTrades } from '../src/tradeAttribution.ts';
import { marketSubtypeLabel } from '../src/marketSpecial.ts';
import { buildTradeFinishPlan, matchTradeFinish } from '../src/tradeFinishModel.ts';
import { resolveTradeWhisperItem } from '../src/tradeWhisperOverlayModel.ts';
import { rankRelicRewardChoices } from '../src/relicRewardAdvisorModel.ts';
import { rivenChallengeText } from '../src/rivenChallengeLocalization.ts';
import { rewardPrices } from '../src/rewardPrices.ts';
import { formatMergedRivenAttribute } from '../src/rivenMergedModel.ts';
import { detectClipboardCompanionHint } from '../src/desktopEnvironmentModel.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const readSrc = (rel: string) => readFileSync(path.join(desktopDir, 'src', rel), 'utf8');
const readPublicJson = (name: string) =>
  JSON.parse(readFileSync(path.join(desktopDir, 'public', name), 'utf8'));

function makeQuote(
  id: string,
  type: 'sell' | 'buy',
  platinum: number,
  userId: string,
  itemId = 'item-1',
): BookQuote {
  return {
    id,
    itemId,
    type,
    platinum,
    quantity: 1,
    visible: true,
    user: { id: userId, status: 'ingame', reputation: 10 },
  };
}

test('R2-MKT-01: cliff cleaning preserves genuine low-price sell cluster and high-price buy cluster', () => {
  const strategy: MarketRepriceStrategy = {
    ...DEFAULT_MARKET_REPRICE_STRATEGY,
    reference: 'lowest-credible',
    offsetPlatinum: 0,
    minPlatinumFloor: 1,
    maxDropPercent: 0,
    antiSpoofProtection: true,
    sideScope: 'all',
  };

  // Genuine 3-seller cluster [15, 16, 17] + two far upper outliers [99, 999]
  const sellOrder: BulkOrder = { id: 'me-s', itemId: 'item-1', type: 'sell', platinum: 18, quantity: 1, visible: true };
  const sellQuotes = [
    makeQuote('q1', 'sell', 15, 'u1'),
    makeQuote('q2', 'sell', 16, 'u2'),
    makeQuote('q3', 'sell', 17, 'u3'),
    makeQuote('q4', 'sell', 99, 'u4'),
    makeQuote('q5', 'sell', 999, 'u5'),
  ];
  const sellEval = evaluateBulkReprice(sellOrder, sellQuotes, new Set(['me-s']), 'me', strategy);
  assert.equal(sellEval.targetPrice, 15, `expected genuine sell cluster 15p, got ${sellEval.targetPrice}`);
  assert.equal(sellEval.credibleCount, 3);

  // Genuine 3-buyer cluster [50, 49, 48] + two far lower outliers [5, 1]
  const buyOrder: BulkOrder = { id: 'me-b', itemId: 'item-1', type: 'buy', platinum: 45, quantity: 1, visible: true };
  const buyQuotes = [
    makeQuote('b1', 'buy', 50, 'u1'),
    makeQuote('b2', 'buy', 49, 'u2'),
    makeQuote('b3', 'buy', 48, 'u3'),
    makeQuote('b4', 'buy', 5, 'u4'),
    makeQuote('b5', 'buy', 1, 'u5'),
  ];
  const buyEval = evaluateBulkReprice(buyOrder, buyQuotes, new Set(['me-b']), 'me', strategy);
  assert.equal(buyEval.targetPrice, 50, `expected genuine buy cluster 50p, got ${buyEval.targetPrice}`);
  assert.equal(buyEval.credibleCount, 3);

  // Genuine single troll listing ahead of a solid 4-trader cluster is still dropped
  const trollSellQuotes = [
    makeQuote('t1', 'sell', 1, 'u1'),
    makeQuote('t2', 'sell', 20, 'u2'),
    makeQuote('t3', 'sell', 21, 'u3'),
    makeQuote('t4', 'sell', 22, 'u4'),
    makeQuote('t5', 'sell', 23, 'u5'),
  ];
  const trollSell = evaluateBulkReprice(
    { ...sellOrder, platinum: 24 },
    trollSellQuotes,
    new Set(['me-s']),
    'me',
    strategy,
  );
  assert.equal(trollSell.targetPrice, 20);
});

test('R2-MKT-02: buy orders ignore seller minPlatinumFloor and respect cross-side <= 1p guardrail', () => {
  const strategy: MarketRepriceStrategy = {
    ...DEFAULT_MARKET_REPRICE_STRATEGY,
    reference: 'lowest-credible',
    minPlatinumFloor: 15,
    offsetPlatinum: 0,
    maxDropPercent: 0,
    antiSpoofProtection: true,
    sideScope: 'all',
  };

  const buyOrder: BulkOrder = { id: 'b1', itemId: 'item-1', type: 'buy', platinum: 5, quantity: 1, visible: true };
  const quotes = [
    makeQuote('p1', 'buy', 5, 'u1'),
    makeQuote('p2', 'buy', 5, 'u2'),
    makeQuote('s1', 'sell', 8, 'u3'),
    makeQuote('s2', 'sell', 9, 'u4'),
  ];
  const liveBuy = evaluateBulkReprice(buyOrder, quotes, new Set(['b1']), 'me', strategy);
  assert.equal(liveBuy.targetPrice, 5);
  assert.notEqual(liveBuy.guardrail, 'min-floor');

  const scalarBuy = evaluateScalarReprice(buyOrder, 5, strategy, 'ref');
  assert.equal(scalarBuy.targetPrice, 5);
  assert.notEqual(scalarBuy.guardrail, 'min-floor');

  const crossBlocked = evaluateBulkReprice(
    { id: 'b3', itemId: 'item-1', type: 'buy', platinum: 2, quantity: 1, visible: true },
    [
      makeQuote('p1', 'buy', 2, 'u1'),
      makeQuote('p2', 'buy', 2, 'u2'),
      makeQuote('s1', 'sell', 1, 'u3'),
      makeQuote('s2', 'sell', 1, 'u4'),
    ],
    new Set(['b3']),
    'me',
    strategy,
  );
  assert.equal(crossBlocked.targetPrice, null);
  assert.equal(crossBlocked.guardrail, 'cross-side-inversion');
});

test('R2-MKT-03: startup auto-reprice defers session-key mark into timer and resets uncommitted attempt on cleanup', () => {
  const src = readSrc('MarketAutoRepriceRuntime.tsx');
  assert.ok(!/if\s*\(startupRepriceAttempted\.has\(sessionKey\)\)return;\s*startupRepriceAttempted\.add\(sessionKey\)/.test(src));
  assert.ok(src.includes('let committedAttempt=false;'));
  assert.ok(src.includes('if(!committedAttempt)startupRepriceAttempted.delete(sessionKey);'));
});

test('R2-MKT-04: parseInlinePriceDraft treats empty string as null and MarketBulk preserves draft edits', () => {
  assert.equal(parseInlinePriceDraft(''), null);
  assert.equal(parseInlinePriceDraft('   '), null);
  assert.equal(parseInlinePriceDraft('0'), null);
  assert.equal(parseInlinePriceDraft('-5'), null);
  assert.equal(parseInlinePriceDraft('42'), 42);

  const src = readSrc('MarketBulk.tsx');
  assert.ok(src.includes('priceDrafts'));
  assert.ok(src.includes('parseInlinePriceDraft'));
  assert.ok(src.includes('clearRowPriceDraft'));
});

test('R2-MKT-05: TradeOverlayActions avoids busy->disabled loop and TradeReputation re-arms after transient disabled', () => {
  const overlaySrc = readSrc('TradeOverlayActions.tsx');
  assert.ok(overlaySrc.includes('disabled={loading||!session.connected||!market.length}'));
  assert.ok(overlaySrc.includes('onRunning={()=>{}}'));

  const repSrc = readSrc('TradeReputation.tsx');
  assert.ok(repSrc.includes('if(lock.current)return;'));
  assert.ok(repSrc.includes("autoStartedForRef.current='';"));
  assert.ok(repSrc.includes("phase:'idle'"));
});

test('R2-MKT-06: incomplete snapshot fails closed on crafting reserve and fix shares stock across set + component orders', () => {
  const reserve = buildCraftingReserveMap(
    [{ id: '/part/a', name: 'Part A', category: 'component' }],
    [{ id: '/parent', name: 'Parent', category: 'warframe', components: [{ id: '/part/a', name: 'Part A', needed: 1 }] }],
    { marketSlugs: { '/part/a': 'part_a' } },
    { complete: false, counts: { '/part/a': 1 }, ranks: {}, favorites: [], masteryAccount: { ranksComplete: true }, pendingRecipes: {} },
    'all',
  );
  assert.equal(reserve.verified, false);

  const avail = resolveFixOrderAvailability({
    rawOwned: 2,
    market: { id: 'm1', gameRef: '/part/a', slug: 'part_a' },
    setContracts: [],
    reserveMap: reserve,
    respectCraftingReserve: true,
  });
  assert.equal(avail.available, null);
  assert.equal(avail.detailZh, '制造预留待核实');
  assert.equal(avail.detailEn, 'Crafting reserve unverified');

  const setContracts = [
    {
      parentId: '/parent/alpha',
      slug: 'alpha_prime_set',
      parts: [
        { itemId: '/p/bp', quantity: 1 },
        { itemId: '/p/sys', quantity: 1 },
      ],
    },
  ];
  const orders: BulkOrder[] = [
    { id: 'set-order', itemId: 'm-set', type: 'sell', platinum: 40, quantity: 1, visible: true },
    { id: 'bp-order', itemId: 'm-bp', type: 'sell', platinum: 15, quantity: 1, visible: true },
  ];
  const marketById = new Map([
    ['m-set', { id: 'm-set', gameRef: '/parent/alpha', slug: 'alpha_prime_set' }],
    ['m-bp', { id: 'm-bp', gameRef: '/p/bp', slug: 'alpha_prime_blueprint' }],
  ]);
  const stockParts = buildFixStockParts(orders, {
    marketFor: (o: BulkOrder) => marketById.get(o.itemId),
    setContracts,
    reserveMap: Object.assign(new Map(), { verified: true as const }),
    counts: { '/p/bp': 1, '/p/sys': 1 },
    complete: true,
    respectCraftingReserve: false,
  });
  const plan = buildBulkPlan(
    'fix',
    orders,
    orders,
    { accountId: 'acc1', platform: 'pc' },
    {
      id: 'fix-plan-1',
      createdAt: '2026-12-09T00:00:00Z',
      label: o => o.itemId,
      owned: new Map([['set-order', 1], ['bp-order', 1]]),
      stockParts,
    },
  );
  const bpItem = plan.items.find(i => i.order.id === 'bp-order');
  assert.ok(bpItem, 'component order must be planned when constituent stock is already claimed by set order');
  assert.equal(bpItem!.action, 'delete');
});

test('R2-MKT-07: saleAvailability resolves kavasa_prime_kubrow_collar_set from recipes and inventory-sets without poisoning', () => {
  const catalog = readPublicJson('catalog.json').items;
  const sources = readPublicJson('mastery-sources.json');
  const recipes = readPublicJson('sale-crafting-index.json').recipes;
  const inventorySets = readPublicJson('inventory-sets.json').sets;
  const kavasaSet = inventorySets.find((s: { slug: string }) => s.slug === 'kavasa_prime_kubrow_collar_set');
  assert.ok(kavasaSet, 'kavasa_prime_kubrow_collar_set must exist in inventory-sets.json');
  const partIds: string[] = kavasaSet.parts.map((p: { itemId: string }) => p.itemId);
  const counts = Object.fromEntries(partIds.map(id => [id, 2]));
  const snapshot = {
    complete: true,
    counts,
    ranks: {},
    favorites: [],
    masteryAccount: { ranksComplete: true },
    pendingRecipes: {},
  };
  const market = [{ id: 'kavasa-mkt', slug: 'kavasa_prime_kubrow_collar_set', gameRef: kavasaSet.parentId, tags: ['set'] }];
  const orders = [{ id: 'k1', itemId: 'kavasa-mkt', type: 'sell' as const, quantity: 1 }];
  const stockRows = partIds.map(id => ({ id, owned: 2 }));

  // Recipe-derived fallback (8 args, no inventorySets)
  const rowsFromRecipes = saleAvailability(stockRows, catalog, recipes, sources, snapshot, market, orders, false);
  for (const row of rowsFromRecipes) {
    assert.equal(row.listedForSale, 1, `expected listedForSale=1 for ${row.id}`);
    assert.notEqual(row.safeToList, null, `safeToList must not be poisoned for ${row.id}`);
  }

  // With 9th arg (inventorySets)
  const rowsWithSets = saleAvailability(stockRows, catalog, recipes, sources, snapshot, market, orders, false, inventorySets);
  for (const row of rowsWithSets) {
    assert.equal(row.listedForSale, 1);
    assert.notEqual(row.safeToList, null);
  }
});

test('R2-MKT-08: InventorySets and InventoryRelics use partial-coverage inventoryEstimate', () => {
  const setsSrc = readSrc('InventorySets.tsx');
  const relicsSrc = readSrc('InventoryRelics.tsx');
  assert.ok(setsSrc.includes('inventoryEstimate('));
  assert.ok(!setsSrc.includes('saleValuation('));
  assert.ok(relicsSrc.includes('inventoryEstimate('));
  assert.ok(!relicsSrc.includes('saleValuation('));
});

test('R2-MKT-09: resolveEffectiveBulkPriceItems blocks overriding Order B to unchanged/unchecked Order A price', () => {
  const orderA: BulkOrder = { id: 'a', itemId: 'item-x', type: 'sell', platinum: 50, quantity: 1, visible: true };
  const orderB: BulkOrder = { id: 'b', itemId: 'item-x', type: 'sell', platinum: 60, quantity: 1, visible: true };
  const planItemB: BulkItem = {
    order: orderB,
    label: 'Item X',
    action: 'update',
    body: { platinum: 55 },
    reason: '',
    source: 'reprice',
  };

  // Case 1: Order A is unchanged (not in planItems)
  const res1 = resolveEffectiveBulkPriceItems([planItemB], [orderA, orderB], { b: 50 }, new Set(['b']), true);
  assert.equal(res1[0].action, null);
  assert.match(res1[0].reason, /already uses this price/i);

  // Case 2: Order A is in planItems but unchecked (stays at 50)
  const planItemA: BulkItem = {
    order: orderA,
    label: 'Item X',
    action: 'update',
    body: { platinum: 45 },
    reason: '',
    source: 'reprice',
  };
  const res2 = resolveEffectiveBulkPriceItems([planItemA, planItemB], [orderA, orderB], { b: 50 }, new Set(['b']), true);
  const outB = res2.find(i => i.order.id === 'b')!;
  assert.equal(outB.action, null);
});

test('R2-MKT-10: marketSlug maps & to _and_ and attributeTrades prefers longest word-boundary set match', () => {
  assert.equal(marketSlug('Calm & Frenzy'), 'calm_and_frenzy');

  const market = [
    { slug: 'calm_and_frenzy', i18n: { en: { name: 'Calm & Frenzy' } } },
    { slug: 'damaged_necramech_set', i18n: { en: { name: 'Damaged Necramech Set' } } },
    { slug: 'damaged_necramech_weapon_set', i18n: { en: { name: 'Damaged Necramech Weapon Set' } } },
  ] as any[];
  const items = [
    { id: '/mod/calm', name: 'Calm & Frenzy', category: 'mod' },
    { id: '/part/barrel', name: 'Damaged Necramech Weapon Barrel', category: 'component' },
    { id: '/part/receiver', name: 'Damaged Necramech Weapon Receiver', category: 'component' },
  ] as any[];

  const res = attributeTrades(
    [
      { id: 't1', ts: '2026-12-09T00:00:00Z', partner: 'TennoA', itemId: '/mod/calm', name: 'Calm & Frenzy', quantity: 1, platinum: 20, side: 'sale', category: 'mod' },
    ],
    [
      {
        id: 'e1',
        ts: '2026-12-09T00:05:00Z',
        partner: 'TennoB',
        kind: 'sale',
        referenceItem: { itemId: '/part/barrel', quantity: 1 },
        sent: [
          { itemId: '/part/barrel', quantity: 1 },
          { itemId: '/part/receiver', quantity: 1 },
        ],
        received: [{ itemId: '/AF_Special/Platinum', quantity: 80 }],
      } as any,
    ],
    items,
    market,
  );
  assert.equal(res.trades[0].itemId, 'market:calm_and_frenzy');
  assert.equal(res.trades[1].itemId, 'market:damaged_necramech_weapon_set');
});

test('R2-MKT-11: all 16 WFM subtypes are translated in zh-CN and MarketBulk renders marketSubtypeLabel', () => {
  const allSubtypes = [
    'intact', 'exceptional', 'flawless', 'radiant',
    'unrevealed', 'revealed', 'blueprint', 'crafted',
    'small', 'medium', 'large', 'regular', 'atragraph',
    'basic', 'adorned', 'magnificent',
  ];
  for (const s of allSubtypes) {
    const zh = marketSubtypeLabel(s, false);
    assert.notEqual(zh.toLowerCase(), s, `expected Chinese translation for subtype "${s}", got "${zh}"`);
    assert.ok(marketSubtypeLabel(s, true).length > 0);
  }
  const bulkSrc = readSrc('MarketBulk.tsx');
  assert.ok(bulkSrc.includes('marketSubtypeLabel('));
});

test('R2-RELIC-01 & R2-RELIC-02: trade whisper resolves ranked/refined/veiled/blueprint names and accurate set/relic/zero stock', () => {
  const catalog = readPublicJson('catalog.json');
  const catalogById = new Map<string, any>(catalog.items.map((i: any) => [i.id, i]));
  const prices = readPublicJson('wm-prices.json');
  const wmRows = prices.rows;
  const sets = readPublicJson('inventory-sets.json').sets;
  const relics = readPublicJson('relic-catalog.json').items;

  const basePayload = {
    id: 'w1',
    partner: 'BuyerTenno',
    intent: 'buy' as const,
    platinum: 25,
    quantity: 1,
    source: 'ee.log',
    capturedAt: '2026-12-09T00:00:00Z',
  };

  // Ranked arcane
  const rArcane = resolveTradeWhisperItem({
    whisper: { ...basePayload, itemName: 'Arcane Energize (rank 5)' },
    catalogById,
    wmRows,
    sets,
    relics,
    counts: {},
    inventoryComplete: true,
    en: false,
  });
  assert.ok(rArcane.itemId, 'Arcane Energize (rank 5) should resolve itemId');
  assert.match(rArcane.qualifierLabel ?? '', /5/);
  assert.ok(!rArcane.copySearchName.includes('rank'), 'copySearchName must strip rank qualifier');

  // Refined relic
  const axiA10 = relics.find((r: { base?: string; refinement?: string }) => r.base === 'Axi A10' && r.refinement === 'Intact');
  assert.ok(axiA10, 'Axi A10 must exist in relic-catalog.json');
  const axiA10Rad = relics.find((r: { base?: string; refinement?: string }) => r.base === 'Axi A10' && r.refinement === 'Radiant');
  assert.ok(axiA10Rad, 'Axi A10 Radiant must exist in relic-catalog.json');
  const rRelic = resolveTradeWhisperItem({
    whisper: { ...basePayload, itemName: 'Axi A10 Relic (Radiant)' },
    catalogById,
    wmRows,
    sets,
    relics,
    counts: {
      [axiA10.id]: 3,
      [axiA10Rad.id]: 5,
    },
    inventoryComplete: true,
    en: false,
  });
  assert.ok(rRelic.itemId, 'Axi A10 Relic (Radiant) should resolve');
  assert.equal(rRelic.ownedCount, 5);
  assert.ok(!rRelic.copySearchName.includes('Radiant'));

  // Veiled riven copySearchName must strip (veiled)
  const rVeiled = resolveTradeWhisperItem({
    whisper: { ...basePayload, itemName: 'Rifle Riven Mod (veiled)' },
    catalogById,
    wmRows,
    sets,
    relics,
    counts: {},
    inventoryComplete: true,
    en: false,
  });
  assert.ok(!/veiled/i.test(rVeiled.copySearchName));

  // Unqualified Frost Prime Chassis matches Frost Prime Chassis Blueprint and returns 0 when absent in complete inventory
  const rFrost = resolveTradeWhisperItem({
    whisper: { ...basePayload, itemName: 'Frost Prime Chassis' },
    catalogById,
    wmRows,
    sets,
    relics,
    counts: {},
    inventoryComplete: true,
    en: false,
  });
  assert.ok(rFrost.itemId && /Blueprint/i.test(rFrost.itemId), `expected Blueprint itemId, got ${rFrost.itemId}`);
  assert.equal(rFrost.ownedCount, 0);

  // Built Gauss Prime alone yields 0 sets; full part set yields ready count
  const gaussSet = sets.find((s: { slug: string }) => s.slug === 'gauss_prime_set');
  assert.ok(gaussSet, 'gauss_prime_set must exist in inventory-sets.json');
  const builtOnlyCounts: Record<string, number> = { [gaussSet.parentId]: 1 };
  const rBuiltOnly = resolveTradeWhisperItem({
    whisper: { ...basePayload, itemName: 'Gauss Prime Set' },
    catalogById,
    wmRows,
    sets,
    relics,
    counts: builtOnlyCounts,
    inventoryComplete: true,
    en: false,
  });
  assert.equal(rBuiltOnly.ownedCount, 0);

  const twoSetCounts: Record<string, number> = { ...builtOnlyCounts };
  for (const part of gaussSet.parts) twoSetCounts[part.itemId] = part.quantity * 2;
  const rTwoSets = resolveTradeWhisperItem({
    whisper: { ...basePayload, itemName: 'Gauss Prime Set' },
    catalogById,
    wmRows,
    sets,
    relics,
    counts: twoSetCounts,
    inventoryComplete: true,
    en: false,
  });
  assert.equal(rTwoSets.ownedCount, 2);
});

test('R2-RELIC-04 & R2-RELIC-06: unpriced Gold/Silver progression rewards beat priced Bronze across all permutations and reason tags stay honest', () => {
  const cands = [
    { index: 0, itemId: 'bronze_p', label: 'Bronze 55p', parentId: 'p0', parentMaxRank: 30, parentRank: 0, parentOwnedCount: 0, partOwnedCount: 0, partNeededCount: 1, price: 55, ducats: 15, intactChance: 25.33 },
    { index: 1, itemId: 'gold_unpriced', label: 'Vaulted Gold Unpriced', parentId: 'p1', parentMaxRank: 30, parentRank: 0, parentOwnedCount: 0, partOwnedCount: 0, partNeededCount: 1, vaulted: true, price: null, ducats: 100, intactChance: 2 },
    { index: 2, itemId: 'silver_unpriced', label: 'Silver Unpriced', parentId: 'p2', parentMaxRank: 30, parentRank: 0, parentOwnedCount: 0, partOwnedCount: 0, partNeededCount: 1, price: null, ducats: 45, intactChance: 11 },
  ];
  const perms = [
    [0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0],
  ];
  for (const perm of perms) {
    const advice = rankRelicRewardChoices(perm.map(i => cands[i]));
    assert.equal(advice.best?.itemId, 'gold_unpriced', `permutation ${perm.join(',')} should pick vaulted gold`);
    assert.equal(advice.ranked[1].itemId, 'silver_unpriced', `permutation ${perm.join(',')} should rank silver 2nd`);
  }

  // R2-RELIC-06: losing item must not get tie-break or Top Ducats; winning combined tie-break (10p Vaulted 100d vs 14p Unvaulted 15d) gets tie-break tag
  const ownedAdvice = rankRelicRewardChoices([
    { index: 0, itemId: 'win', label: 'Vaulted 10p 100d', parentId: 'a', parentOwnedCount: 1, partOwnedCount: 1, partNeededCount: 1, vaulted: true, price: 10, ducats: 100, intactChance: 2 },
    { index: 1, itemId: 'lose_price', label: 'Unvaulted 14p 15d', parentId: 'b', parentOwnedCount: 1, partOwnedCount: 1, partNeededCount: 1, vaulted: false, price: 14, ducats: 15, intactChance: 25.33 },
    { index: 2, itemId: 'lose_low', label: 'Vaulted 11p 15d', parentId: 'c', parentOwnedCount: 1, partOwnedCount: 1, partNeededCount: 1, vaulted: true, price: 11, ducats: 15, intactChance: 25.33 },
  ]);
  assert.equal(ownedAdvice.best?.itemId, 'win');
  assert.ok(ownedAdvice.best?.reasonTagsEn.includes('Vaulted tie-break'), 'winning combined vaulted+ducats item must show tie-break tag');
  const loseLow = ownedAdvice.ranked.find(r => r.itemId === 'lose_low')!;
  assert.ok(!loseLow.reasonTagsEn.includes('Vaulted tie-break'), 'non-recommended item must not carry Vaulted tie-break tag');
  assert.ok(!loseLow.reasonTagsEn.includes('Top Ducats'), 'non-top-ducats item must not carry Top Ducats tag');
});

test('R2-RELIC-05: relic views do not overwrite live reward quotes with null from sharedPrices.snapshot', () => {
  for (const file of ['RelicPlanner.tsx', 'RelicOverview.tsx', 'RelicExtras.tsx', 'RelicRecommendationsOverlay.tsx']) {
    const src = readSrc(file);
    assert.ok(!/\[reward\.id\]=typeof price==='number'\?price:null/.test(src), `${file} must not write null over live reward quotes`);
    assert.ok(!/\[reward\.id\]=row\?row\.unitPrice:null/.test(src), `${file} must not write null from snapshot row`);
    assert.ok(/Number\.isFinite\([^)]*\)&&[^)]*>0\)(?:next|restored)\[reward\.id\]=/.test(src), `${file} should only overlay positive finite snapshot prices`);
  }
});

test('R2-RELIC-07: Riven/Relic/Overlay UI localizes blockedReason and backend IPC errors', () => {
  for (const file of ['RivenMarket.tsx', 'RivenHistory.tsx', 'RelicTrade.tsx', 'VeiledTrade.tsx', 'GameOverlay.tsx', 'RelicRecommendationsOverlay.tsx']) {
    const src = readSrc(file);
    assert.ok(src.includes('localizeBackendError'), `${file} must use localizeBackendError`);
  }
  const rivenMarketSrc = readSrc('RivenMarket.tsx');
  assert.ok(rivenMarketSrc.includes('errText(r.blockedReason)'));
  assert.ok(rivenMarketSrc.includes('errText(selected.blockedReason)'));
});

test('R2-RELIC-09: preview overlays isolate live inventory/favorites and clean up copy timers', () => {
  const overlaySrc = readSrc('GameOverlay.tsx');
  assert.ok(overlaySrc.includes('whisperCounts') && overlaySrc.includes('data.preview'));
  assert.ok(overlaySrc.includes('itemCopyTimerRef') && overlaySrc.includes('inviteCopyTimerRef'));

  const recSrc = readSrc('RelicRecommendationsOverlay.tsx');
  assert.ok(recSrc.includes('const activeRelicFavorites=data.preview?[]:favorites;'));
  assert.ok(recSrc.includes('rewardParentState(parents.get(id)??[],inventory)'));
});

test('R2-RELIC-10: relic reward overlay CSS uses viewport-responsive clamp rules for 70%-100% scale', () => {
  const parityCss = readSrc('overlayParity.css');
  const gameCss = readSrc('gameOverlay.css');
  assert.ok(parityCss.includes('clamp(22px,15vh,46px)'));
  assert.ok(gameCss.includes('clamp('));
});

test('R2-RELIC-11: PREVEILED_ID challenge, rewardPrices tooltips, and RivenMonitor notifications are bilingual', () => {
  const preveiled = { id: 'PREVEILED_ID', group: 'PREVEILED', description: 'Challenge not generated', progress: 0, required: 1 };
  const zhPreveiled = rivenChallengeText(preveiled, 'zh');
  const enPreveiled = rivenChallengeText(preveiled, 'en');
  assert.match(zhPreveiled.group, /尚未生成挑战/);
  assert.match(enPreveiled.group, /not generated/i);
  assert.ok(!/[\u4e00-\u9fff]/.test(enPreveiled.group + enPreveiled.description));

  const now = Date.parse('2026-12-09T12:00:00Z');
  const snap = {
    source: 'wfm',
    algorithm: 'median-online-sell-v1' as const,
    fetchedAt: '2026-12-09T11:55:00Z',
    rows: [
      {
        slug: 'test_part',
        unitPrice: 12,
        sampleCount: 5,
        algorithm: 'median-online-sell-v1',
        priceFetchedAt: '2026-12-09T11:55:00Z',
      },
    ],
  };
  const enOut = rewardPrices(['/item/x'], { '/item/x': 'test_part' }, snap as any, () => null, now, true);
  assert.equal(enOut.prices['/item/x'], 12);
  assert.ok(!/[\u4e00-\u9fff]/.test(enOut.titles['/item/x']), `EN rewardPrices title leaked Chinese: ${enOut.titles['/item/x']}`);

  const monitorSrc = readSrc('RivenMonitor.tsx');
  assert.ok(monitorSrc.includes('useTranslation'));
  assert.ok(monitorSrc.includes('enRef'));
});

test('R2-RELIC-12: GameOverlay, RelicRecommendationsOverlay, and RelicOverview respect active platform', () => {
  const overlaySrc = readSrc('GameOverlay.tsx');
  assert.ok(overlaySrc.includes('useMarketSession()'));
  assert.ok(overlaySrc.includes('useMarketPrices(platform)'));

  const recSrc = readSrc('RelicRecommendationsOverlay.tsx');
  assert.ok(recSrc.includes('useMarketSession()'));
  assert.ok(recSrc.includes('useMarketPrices(platform)'));

  const overviewSrc = readSrc('RelicOverview.tsx');
  assert.ok(overviewSrc.includes('englishName:r.name,platform}'));
});

test('R2-RELIC-13: merged Riven attributes format recoil sign, faction multiplier, and units accurately', () => {
  assert.equal(formatMergedRivenAttribute({ tag: 'WeaponRecoilReductionMod', value: 68.5, positive: true }, false), '−68.5%');
  assert.equal(formatMergedRivenAttribute({ tag: 'WeaponRecoilReductionMod', value: 52.1, positive: false }, false), '+52.1%');
  assert.equal(formatMergedRivenAttribute({ tag: 'WeaponFactionDamageGrineer', value: 1.45, positive: true }, false), '×1.45');
  assert.equal(formatMergedRivenAttribute({ tag: 'ComboDurationMod', value: 7.4, positive: true }, true), '+7.4s');
  assert.equal(formatMergedRivenAttribute({ tag: 'WeaponCritChanceMod', value: 145.2, positive: true }, false), '+145.2%');

  const sourcesSrc = readSrc('RivenSources.tsx');
  assert.ok(sourcesSrc.includes('formatAttribute('));
});

test('R2-CORE-07: detectClipboardCompanionHint parses ranked, multi-quantity, refined relic, and veiled riven whispers', () => {
  const samples = [
    marketWhisper('Arcane Energize', { type: 'sell', platinum: 120, quantity: 1, rank: 5, user: { ingameName: 'SellerA' } }),
    marketWhisper('Arcane Energize', { type: 'sell', platinum: 360, quantity: 3, perTrade: 3, rank: 5, user: { ingameName: 'SellerB' } }),
    relicWhisper('Axi A10', 'Radiant', { id: 'r1', type: 'sell', subtype: 'radiant', platinum: 15, quantity: 2, user: { ingameName: 'SellerC' } }),
    veiledWhisper(
      { id: 'v1', name: 'Rifle Riven Mod', rank: 0, maxRank: 8, masteryLevel: 0, rerolls: 0, polarity: '', attributes: [], veiled: true, tradeable: true },
      { id: 'vo1', type: 'sell', platinum: 30, quantity: 1, user: { ingameName: 'SellerD' } },
    ),
    '/w SellerE Hi! I want to buy: "Primed Continuity" (rank 10) for 110 platinum. (warframe.market)',
  ];
  for (const s of samples) {
    const hint = detectClipboardCompanionHint(s);
    assert.ok(hint, `expected whisper hint for: ${s}`);
    assert.equal(hint!.kind, 'wfm_whisper');
    assert.ok((hint!.platinum ?? 0) > 0, `expected positive platinum for: ${s}`);
    assert.ok((hint!.itemName ?? '').length > 0, `expected itemName for: ${s}`);
  }
});

test('R2-UI-01: MarketPreferences imports marketBulk.css for switch/input styling', () => {
  const src = readSrc('MarketPreferences.tsx');
  assert.ok(src.includes("import './marketBulk.css';"));
});

test('R2-UI-02: tradingParity.css constrains portaled riven detail modal grade icons', () => {
  const css = readSrc('tradingParity.css');
  assert.ok(css.includes('.rivenGrade img{width:20px;height:20px'));
  assert.ok(css.includes('.rivenDialog .rivenGrade{'));
});

test('R2-UI-09: tradeFinishModel returns English text in EN mode and MarketQA/TradeFinishPanel pass en flag', () => {
  const now = Date.parse('2026-12-09T12:00:00Z');
  const candidate = {
    id: 'cand-1',
    accountScope: 'acc1',
    occurredAt: '2026-12-09T11:58:00Z',
    confirmed: true,
    side: 'sale' as const,
    partner: 'BuyerX',
    platinum: 50,
    items: [{ itemId: '/item/energize', quantity: 1 }],
  };
  const order: BulkOrder = { id: 'o1', itemId: 'm1', type: 'sell', platinum: 50, quantity: 1, visible: true };
  const market = [{ id: 'm1', gameRef: '/item/energize', slug: 'arcane_energize' }];

  const unmatched = matchTradeFinish(candidate, [], market, [], now, 'acc1', true);
  assert.equal(unmatched.status, 'unmatched');
  assert.ok(!/[\u4e00-\u9fff]/.test(unmatched.reason), `EN unmatched reason leaked Chinese: ${unmatched.reason}`);

  const matched = matchTradeFinish(candidate, [order], market, [], now, 'acc1', true);
  assert.equal(matched.status, 'matched');
  assert.ok(!/[\u4e00-\u9fff]/.test(matched.reason), `EN matched reason leaked Chinese: ${matched.reason}`);

  const plan = buildTradeFinishPlan(candidate, matched, { accountId: 'acc1', platform: 'pc' }, 'plan-1', true);
  assert.ok(!/[\u4e00-\u9fff]/.test(plan.items[0].source), `EN plan source leaked Chinese: ${plan.items[0].source}`);

  const qaSrc = readSrc('MarketQA.tsx');
  assert.ok(qaSrc.includes('matchTradeFinish(') && qaSrc.includes('en)'));
  const panelSrc = readSrc('TradeFinishPanel.tsx');
  assert.ok(panelSrc.includes('buildTradeFinishPlan(') && panelSrc.includes('en)'));
});
