import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import {
  MIN_COMMODITY_VOLUME,
  HIGH_VALUE_COLLECTOR_MIN_BUY,
  HIGH_VALUE_COLLECTOR_MIN_SELL,
  HIGH_VALUE_COLLECTOR_MIN_VOLUME,
  UNRANKED_LOW_PRICE_NO_BUY_CAP,
  evaluateItemLiquidity,
  isIlliquidAssessment,
  formatIlliquidTooltip,
} from '../src/marketLiquidityModel.ts';
import { inventoryEstimate, saleValuation } from '../src/saleValuation.ts';
import {
  createAlecaLiquidityCache,
  rankQuotes,
  ALECA_LIQUIDITY_BATCH_LIMIT,
  ALECA_LIQUIDITY_TTL_MS,
} from '../src/upgradeQuotes.ts';
import { analyzeInventoryValue, type AssistantContext } from '../src/assistantModel.ts';
import { availableInventoryGroups } from '../src/inventoryFiltersModel.ts';

function loadTsx(relativePath: string, mocks: Record<string, unknown>) {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8').replace(
    /\bimport\.meta\.env\.DEV\b/g,
    'false',
  );
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(transpiled, {
    exports,
    require: (name: string) => {
      if (name === 'react') return React;
      if (name === 'react/jsx-runtime') return jsx;
      if (name.endsWith('.css')) return {};
      if (Object.hasOwn(mocks, name)) return mocks[name];
      throw Error(`Unexpected require in ${relativePath}: ${name}`);
    },
  });
  return exports;
}

test('calibrated illiquid starter and bronze mods evaluate to zero valuation', () => {
  const illiquidSamples = [
    { slug: 'fury', sellPrice: 3, buyPrice: 0, volume: 0 },
    { slug: 'rupture', sellPrice: 3, buyPrice: 0, volume: 0 },
    { slug: 'point_blank', sellPrice: 3, buyPrice: 0, volume: 0 },
    { slug: 'ammo_drum', sellPrice: 5, buyPrice: 0, volume: 1 },
    { slug: 'pressure_point', sellPrice: 5, buyPrice: 0, volume: 1 },
    { slug: 'vitality', sellPrice: 5, buyPrice: 0, volume: 1 },
    { slug: 'steel_fiber', sellPrice: 4, buyPrice: 0, volume: 1 },
    { slug: 'revenge', sellPrice: 2, buyPrice: 0, volume: 1 },
    { slug: 'organ_shatter', sellPrice: 2, buyPrice: 0, volume: 1 },
    { slug: 'flow', sellPrice: 2, buyPrice: 0, volume: 1 },
    { slug: 'intensify', sellPrice: 3, buyPrice: 0, volume: 2 },
    { slug: 'streamline', sellPrice: 2, buyPrice: 2, volume: 2 },
  ];

  for (const sample of illiquidSamples) {
    const assessment = evaluateItemLiquidity({
      sellPrice: sample.sellPrice,
      buyPrice: sample.buyPrice,
      volume: sample.volume,
      rank: 0,
      category: 'mod',
    });
    assert.equal(assessment.tradable, false, `${sample.slug} must be illiquid`);
    assert.equal(assessment.valuationPrice, null, `${sample.slug} valuationPrice must be null`);
    assert.equal(assessment.referenceSellPrice, sample.sellPrice);
    assert.equal(assessment.volume, sample.volume);
    assert.equal(assessment.reason, 'low_volume');
    assert.equal(isIlliquidAssessment(assessment), true);
  }
});

test('real liquid commodities and rare collector items preserve full valuation', () => {
  const liquidSamples = [
    { slug: 'blind_rage', sellPrice: 20, buyPrice: 15, volume: 240, category: 'mod' },
    { slug: 'condition_overload', sellPrice: 7, buyPrice: 5, volume: 110, category: 'mod' },
    { slug: 'primed_continuity', sellPrice: 23, buyPrice: 18, volume: 196, category: 'mod' },
    { slug: 'arcane_energize', sellPrice: 30, buyPrice: 25, volume: 277, category: 'arcane' },
    { slug: 'bite', sellPrice: 55, buyPrice: 45, volume: 146, category: 'mod' },
    { slug: 'hammer_shot', sellPrice: 125, buyPrice: 100, volume: 101, category: 'mod' },
    { slug: 'energy_siphon', sellPrice: 10, buyPrice: 5, volume: 8, category: 'mod' },
    { slug: 'volt_prime_systems_blueprint', sellPrice: 7, buyPrice: 4, volume: 43, category: 'component' },
    { slug: 'primed_chamber', sellPrice: 300, buyPrice: 250, volume: 6, category: 'mod' },
  ];

  for (const sample of liquidSamples) {
    const assessment = evaluateItemLiquidity({
      sellPrice: sample.sellPrice,
      buyPrice: sample.buyPrice,
      volume: sample.volume,
      rank: 0,
      category: sample.category,
    });
    assert.equal(assessment.tradable, true, `${sample.slug} must be liquid`);
    assert.equal(assessment.valuationPrice, sample.sellPrice);
    assert.equal(assessment.reason, 'liquid');
    assert.equal(isIlliquidAssessment(assessment), false);
  }

  // Collector guardrails when volume is below MIN_COMMODITY_VOLUME
  const strongBuyer = evaluateItemLiquidity({
    sellPrice: 300,
    buyPrice: HIGH_VALUE_COLLECTOR_MIN_BUY,
    volume: 0,
    category: 'mod',
  });
  assert.equal(strongBuyer.tradable, true);
  assert.equal(strongBuyer.valuationPrice, 300);

  const highSellWithTwoTrades = evaluateItemLiquidity({
    sellPrice: HIGH_VALUE_COLLECTOR_MIN_SELL,
    buyPrice: null,
    volume: HIGH_VALUE_COLLECTOR_MIN_VOLUME,
    category: 'mod',
  });
  assert.equal(highSellWithTwoTrades.tradable, true);
  assert.equal(highSellWithTwoTrades.valuationPrice, HIGH_VALUE_COLLECTOR_MIN_SELL);

  const highSellWithOneTradeNoBuyer = evaluateItemLiquidity({
    sellPrice: HIGH_VALUE_COLLECTOR_MIN_SELL,
    buyPrice: null,
    volume: 1,
    category: 'mod',
  });
  assert.equal(highSellWithOneTradeNoBuyer.tradable, false);
  assert.equal(highSellWithOneTradeNoBuyer.reason, 'low_volume');

  const thresholdVolume = evaluateItemLiquidity({
    sellPrice: 1,
    buyPrice: null,
    volume: MIN_COMMODITY_VOLUME,
    category: 'mod',
  });
  assert.equal(thresholdVolume.tradable, true);
  assert.equal(thresholdVolume.valuationPrice, 1);
});

test('offline and non-PC fallback excludes unranked low-price mods without buyers while preserving ranked and buy-backed mods', () => {
  const noBuyUnranked = evaluateItemLiquidity({
    sellPrice: UNRANKED_LOW_PRICE_NO_BUY_CAP,
    buyPrice: null,
    buyOrderCount: 0,
    volume: null,
    rank: 0,
    category: 'mod',
  });
  assert.equal(noBuyUnranked.tradable, false);
  assert.equal(noBuyUnranked.valuationPrice, null);
  assert.equal(noBuyUnranked.referenceSellPrice, UNRANKED_LOW_PRICE_NO_BUY_CAP);
  assert.equal(noBuyUnranked.reason, 'no_buyers');

  const buyBacked = evaluateItemLiquidity({
    sellPrice: 3,
    buyPrice: 2,
    buyOrderCount: 1,
    volume: null,
    rank: 0,
    category: 'mod',
  });
  assert.equal(buyBacked.tradable, true);
  assert.equal(buyBacked.valuationPrice, 3);

  const rankedMod = evaluateItemLiquidity({
    sellPrice: 4,
    buyPrice: null,
    buyOrderCount: 0,
    volume: null,
    rank: 5,
    category: 'mod',
  });
  assert.equal(rankedMod.tradable, true);
  assert.equal(rankedMod.valuationPrice, 4);

  const higherPricedUnranked = evaluateItemLiquidity({
    sellPrice: UNRANKED_LOW_PRICE_NO_BUY_CAP + 1,
    buyPrice: null,
    buyOrderCount: 0,
    volume: null,
    rank: 0,
    category: 'mod',
  });
  assert.equal(higherPricedUnranked.tradable, true);

  const componentNoVol = evaluateItemLiquidity({
    sellPrice: 3,
    buyPrice: null,
    buyOrderCount: 0,
    volume: null,
    rank: null,
    category: 'component',
  });
  assert.equal(componentNoVol.tradable, true);
  assert.equal(componentNoVol.valuationPrice, 3);

  for (const invalidPrice of [null, undefined, 0, -5, Number.NaN]) {
    const unpriced = evaluateItemLiquidity({ sellPrice: invalidPrice, volume: 100 });
    assert.equal(unpriced.tradable, false);
    assert.equal(unpriced.valuationPrice, null);
    assert.equal(unpriced.reason, 'unpriced');
    assert.equal(isIlliquidAssessment(unpriced), false);
  }
});

test('inventoryEstimate and saleValuation exclude illiquid rows without inflating total or unknown', () => {
  // Reproduces screenshot inflation: 222x Fury @ 3p + 122x Pressure Point @ 4p + 119x Ammo Drum @ 3p + 2x Blind Rage @ 20p
  const estimate = inventoryEstimate([
    { quantity: 222, price: 3, illiquid: true },
    { quantity: 122, price: 4, illiquid: true },
    { quantity: 119, price: null, illiquid: true },
    { quantity: 2, price: 20 },
  ]);
  assert.deepEqual(estimate, { total: 40, unknown: 0, illiquidCount: 3 });

  const allIlliquid = inventoryEstimate([
    { quantity: 222, price: null, illiquid: true },
    { quantity: 122, price: 4, illiquid: true },
  ]);
  assert.deepEqual(allIlliquid, { total: 0, unknown: 0, illiquidCount: 2 });

  const mixedWithUnknown = inventoryEstimate([
    { quantity: 222, price: null, illiquid: true },
    { quantity: 2, price: 20 },
    { quantity: 1, price: null },
  ]);
  assert.deepEqual(mixedWithUnknown, { total: 40, unknown: 1, illiquidCount: 1 });

  const zeroQtyIlliquid = saleValuation([{ quantity: 0, price: 3, illiquid: true }]);
  assert.equal(zeroQtyIlliquid.total, 0);
  assert.equal(zeroQtyIlliquid.unknown, 0);
  assert.equal(zeroQtyIlliquid.illiquidCount, 0);

  // Backwards-compatible shape when no illiquid rows are present
  const legacy = inventoryEstimate([
    { quantity: 5, price: 10 },
    { quantity: 1, price: null },
  ]);
  assert.deepEqual(legacy, { total: 50, unknown: 1 });
  assert.equal(legacy.illiquidCount, 0);
});

test('rankQuotes exposes sellCount and buyCount while preserving legacy deepEqual shape', () => {
  const order = (id: string, rank: number, platinum: number, type: 'sell' | 'buy') => ({
    id,
    rank,
    platinum,
    type,
    quantity: 1,
    visible: true,
    user: { status: 'ingame', locale: 'en', ingameName: 'Tenno' },
  });
  const rows = [
    order('s1', 0, 3, 'sell'),
    order('s2', 0, 4, 'sell'),
    order('s3', 0, 5, 'sell'),
    order('b1', 0, 2, 'buy'),
  ];
  const r0 = rankQuotes(rows, 0);
  assert.deepEqual(r0, { sell: 3, buy: 2 });
  assert.equal(r0.sellCount, 3);
  assert.equal(r0.buyCount, 1);

  const empty = rankQuotes(rows, 5);
  assert.deepEqual(empty, { sell: null, buy: null });
  assert.equal(empty.sellCount, 0);
  assert.equal(empty.buyCount, 0);
});

test('createAlecaLiquidityCache chunks by 200, filters invalid slugs, caches 15m, and degrades gracefully', async () => {
  let now = 2_000_000;
  const batches: string[][] = [];
  let shouldFail = false;
  const load = createAlecaLiquidityCache(
    async (slugs, platform) => {
      assert.equal(platform, 'pc');
      batches.push([...slugs]);
      if (shouldFail) throw Error('network down');
      return slugs.map((slug, idx) => ({
        slug,
        minR0: 3,
        minRMax: null,
        insta: 0,
        volume: idx,
        fetchedAt: new Date(now).toISOString(),
      }));
    },
    { now: () => now },
  );

  // Non-PC gracefully returns empty map without hitting loader
  const ps4 = await load(['fury', 'blind_rage'], 'ps4');
  assert.equal(ps4.size, 0);
  assert.equal(batches.length, 0);

  // 450 valid slugs + duplicates + non-cacheable orokin/forma + invalid slug
  const slugs = [
    ...Array.from({ length: 450 }, (_, i) => `mod_${i}`),
    'mod_0',
    'orokin_catalyst',
    'aura_forma',
    '../evil',
  ];
  const first = await load(slugs, 'pc');
  assert.equal(first.size, 450);
  assert.deepEqual(
    batches.map(b => b.length),
    [ALECA_LIQUIDITY_BATCH_LIMIT, ALECA_LIQUIDITY_BATCH_LIMIT, 50],
  );
  assert.equal(first.has('orokin_catalyst'), false);
  assert.equal(first.has('aura_forma'), false);

  // Within 15-min TTL -> cache hit, 0 new batches
  const second = await load(['mod_0', 'mod_449'], 'pc');
  assert.equal(second.size, 2);
  assert.equal(batches.length, 3);

  // After TTL expires and loader fails -> gracefully returns empty map and backs off
  now += ALECA_LIQUIDITY_TTL_MS + 1;
  shouldFail = true;
  const failed = await load(['mod_0'], 'pc');
  assert.equal(failed.size, 0);
  assert.equal(batches.length, 4);

  const duringCooldown = await load(['mod_0'], 'pc');
  assert.equal(duringCooldown.size, 0);
  assert.equal(batches.length, 4);
});

test('analyzeInventoryValue excludes illiquid low-volume items when quote volume is available', () => {
  const ctx: AssistantContext = {
    catalog: [
      { id: '/Lotus/Mods/Fury', name: 'Fury', zh: '剑风', category: 'mod' },
      { id: '/Lotus/Mods/AmmoDrum', name: 'Ammo Drum', zh: '弹鼓', category: 'mod' },
      { id: '/Lotus/Mods/BlindRage', name: 'Blind Rage', zh: '盲怒', category: 'mod' },
      { id: '/Lotus/Mods/PrimedChamber', name: 'Primed Chamber', zh: '膛室 Prime', category: 'mod' },
    ],
    tradableSlugs: {
      '/Lotus/Mods/Fury': 'fury',
      '/Lotus/Mods/AmmoDrum': 'ammo_drum',
      '/Lotus/Mods/BlindRage': 'blind_rage',
      '/Lotus/Mods/PrimedChamber': 'primed_chamber',
    },
    marketPrices: {
      fury: 3,
      ammo_drum: 5,
      blind_rage: 20,
      primed_chamber: 300,
    },
    marketQuoteRows: [
      { slug: 'fury', gameRef: '/Lotus/Mods/Fury', unitPrice: 3, volume: 0, maximumBuy: 0 },
      { slug: 'ammo_drum', gameRef: '/Lotus/Mods/AmmoDrum', unitPrice: 5, volume: 1, maximumBuy: 0 },
      { slug: 'blind_rage', gameRef: '/Lotus/Mods/BlindRage', unitPrice: 20, volume: 240, maximumBuy: 16 },
      { slug: 'primed_chamber', gameRef: '/Lotus/Mods/PrimedChamber', unitPrice: 300, volume: 1, maximumBuy: 250 },
    ],
    inventory: {
      complete: true,
      upgradeCountsByRank: {
        '/Lotus/Mods/Fury': { '0': 222 },
        '/Lotus/Mods/AmmoDrum': { '0': 119 },
        '/Lotus/Mods/BlindRage': { '0': 3 },
        '/Lotus/Mods/PrimedChamber': { '0': 1 },
      },
    },
  };

  const result = analyzeInventoryValue(ctx, { mode: 'items' });
  const ids = result.topSellableItems.map(item => item.itemId);
  assert.deepEqual(ids, ['/Lotus/Mods/PrimedChamber', '/Lotus/Mods/BlindRage']);
  // 1x300 + 3x20 = 360p (NOT inflated by 222x3 + 119x5 = 1261p)
  assert.equal(result.estimatedLiquidPlatinum.sellableItemsTotal, 360);
  // Duplicates: only 2 spare Blind Rage = 40p
  assert.equal(result.estimatedLiquidPlatinum.duplicatesOnlyTotal, 40);
  assert.equal(result.estimatedLiquidPlatinum.unpricedItemsCount, 0);
  assert.equal(result.estimatedLiquidPlatinum.excludedIlliquidItemsCount, 2);
});

test('illiquid tooltip formatting, InventoryToolbar excluded summary, and Collection wiring', () => {
  const lowVol = evaluateItemLiquidity({ sellPrice: 3, volume: 1, rank: 0, category: 'mod' });
  assert.equal(
    formatIlliquidTooltip(lowVol, false),
    '近期成交量 1（低于流通阈值 5）· 未计入预估价值 · 仅参考挂单价 3p',
  );
  assert.equal(
    formatIlliquidTooltip(lowVol, true),
    'Recent volume 1 (below liquidity threshold 5) · Excluded from estimated value · Ask ref: 3p',
  );

  const noBuyers = evaluateItemLiquidity({ sellPrice: 3, buyPrice: null, buyOrderCount: 0, volume: null, rank: 0, category: 'mod' });
  assert.match(formatIlliquidTooltip(noBuyers, false), /未计入预估价值.*3p/);
  assert.match(formatIlliquidTooltip(noBuyers, true), /Excluded from estimated value.*3p/);

  const mod = loadTsx('../src/InventoryToolbar.tsx', {
    './inventoryFiltersModel': { availableInventoryGroups },
    './ThemeSelect': {
      default: ({ label, value }: { label: string; value: string }) =>
        React.createElement('button', { 'aria-label': label }, value),
      __esModule: true,
    },
    './SearchInput': {
      default: ({ ariaLabel, value }: { ariaLabel?: string; value: string }) =>
        React.createElement('input', { 'aria-label': ariaLabel, defaultValue: value }),
      __esModule: true,
    },
    './escapeStack': { useEscapeHandler: () => {} },
    '@radix-ui/react-icons': {
      HamburgerMenuIcon: () => React.createElement('span', null, '≡'),
      ChevronDownIcon: () => React.createElement('span', null, '⌄'),
    },
    'motion/react': {
      AnimatePresence: ({ children }: { children: React.ReactNode }) => children,
      m: new Proxy(
        {},
        {
          get:
            (_t, tag: string) =>
            ({ children, initial: _i, animate: _a, exit: _e, transition: _tr, layoutId: _l, ...rest }: Record<string, unknown>) =>
              React.createElement(tag, rest, children as React.ReactNode),
        },
      ),
    },
    './motionModel': {
      MOTION_DURATIONS: { t1Fast: 0.09, t1Base: 0.14, t1Fade: 0.095, t2Enter: 0.18, t2Exit: 0.13, t2Panel: 0.24, t2Page: 0.17 },
      MOTION_EASE: { outExpo: [0.16, 1, 0.3, 1], outQuart: [0.25, 1, 0.5, 1] },
    },
    './MotionProvider': {
      useMotion: () => ({ tier: 'full', reduced: false, userReduced: false, systemReduced: false }),
      popoverMotionProps: () => ({}),
      TabPill: ({ className }: { className?: string }) =>
        React.createElement('span', { className, 'aria-hidden': 'true' }),
      MotionNumber: ({ value, prefix = '', suffix = '' }: { value: number; prefix?: string; suffix?: string }) =>
        React.createElement('span', null, `${prefix}${value}${suffix}`),
    },
  });
  const Toolbar = mod.default;
  const baseProps = {
    category: 'mod',
    onCategory: () => {},
    search: '',
    onSearch: () => {},
    filters: {},
    onFilters: () => {},
    order: 'amount',
    onOrder: () => {},
    descending: true,
    onReverse: () => {},
    view: 'cards',
    onView: () => {},
    platinum: 40,
    ducats: null,
    safeOnly: false,
    excludedIlliquid: 14,
  };
  const zhHtml = renderToStaticMarkup(React.createElement(Toolbar, { ...baseProps, en: false }));
  assert.ok(zhHtml.includes('已排除 14 种低流通/无成交物品'));
  const enHtml = renderToStaticMarkup(React.createElement(Toolbar, { ...baseProps, en: true }));
  assert.ok(enHtml.includes('Excluded 14 illiquid / low-volume items'));

  const collectionSrc = readFileSync(new URL('../src/Collection.tsx', import.meta.url), 'utf8');
  assert.match(collectionSrc, /computeCardGridColumns/);
  assert.match(collectionSrc, /from '\.\/cardGridLayoutModel'/);
  assert.match(collectionSrc, /loadAlecaLiquidityMap/);
  assert.match(collectionSrc, /excludedIlliquid=/);
});
