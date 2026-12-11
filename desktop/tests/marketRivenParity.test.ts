import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';

const OWNED_FILES = [
  'Market.tsx',
  'MarketAccount.tsx',
  'MarketBulk.tsx',
  'MarketPreferences.tsx',
  'MarketPresence.tsx',
  'MarketRankings.tsx',
  'QuoteOrderComposer.tsx',
  'TradeSidebar.tsx',
  'TradeFinishPanel.tsx',
  'TradeFinishAuction.tsx',
  'TradeHistory.tsx',
  'TradePartners.tsx',
  'TradeRankings.tsx',
  'TradeStatement.tsx',
  'TradingCategories.tsx',
  'RivenMarket.tsx',
  'RivenMonitor.tsx',
  'RivenHistory.tsx',
  'VeiledTrade.tsx',
  'RelicTrade.tsx',
  'RelicExtras.tsx',
  'RelicLocations.tsx',
] as const;

const THEME_SELECT_FILES = [
  'Market.tsx',
  'MarketAccount.tsx',
  'MarketPreferences.tsx',
  'MarketPresence.tsx',
  'MarketRankings.tsx',
  'QuoteOrderComposer.tsx',
  'TradeFinishAuction.tsx',
  'TradeFinishPanel.tsx',
  'TradeHistory.tsx',
  'TradePartners.tsx',
  'TradeRankings.tsx',
  'TradeStatement.tsx',
  'RivenHistory.tsx',
  'RivenMarket.tsx',
  'RivenMonitor.tsx',
  'VeiledTrade.tsx',
  'RelicTrade.tsx',
  'RelicExtras.tsx',
] as const;

const SEARCH_INPUT_FILES = [
  'Market.tsx',
  'MarketRankings.tsx',
  'TradeSidebar.tsx',
  'TradeHistory.tsx',
  'TradePartners.tsx',
  'TradeRankings.tsx',
  'RivenMarket.tsx',
  'RelicLocations.tsx',
] as const;

const ESCAPE_STACK_FILES = [
  'Market.tsx',
  'MarketAccount.tsx',
  'MarketBulk.tsx',
  'RivenMarket.tsx',
  'RivenMonitor.tsx',
  'RivenHistory.tsx',
  'TradeFinishPanel.tsx',
  'TradeHistory.tsx',
  'TradeRankings.tsx',
  'TradingCategories.tsx',
  'RelicLocations.tsx',
] as const;

const TOAST_FILES = [
  'Market.tsx',
  'TradeSidebar.tsx',
  'RivenMonitor.tsx',
] as const;

function readSrc(name: string): string {
  return readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
}

function loadTsx(relativePath: string, mocks: Record<string, unknown>, extraGlobals: Record<string, unknown> = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8').replace(/\bimport\.meta\.env\.DEV\b/g, 'false');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true},
  }).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(transpiled, {
    exports,
    URLSearchParams,
    location: {search: ''},
    localStorage: {getItem: () => null, setItem: () => {}, removeItem: () => {}},
    ...extraGlobals,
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

const mockThemeSelect = {
  default: ({label, value, options, disabled}: {label: string; value: string; options: readonly (readonly string[])[]; disabled?: boolean}) =>
    React.createElement(
      'button',
      {'data-theme-select': 'true', 'aria-label': label, disabled, 'data-value': value},
      options.find(o => o[0] === value)?.[1] ?? value,
    ),
  __esModule: true,
};

const mockSearchInput = {
  default: ({ariaLabel, value, placeholder, className}: {ariaLabel?: string; value: string; placeholder?: string; className?: string}) =>
    React.createElement('div', {'data-search-input': 'true', className}, React.createElement('input', {'aria-label': ariaLabel, defaultValue: value, placeholder})),
  __esModule: true,
};

test('all 22 market/trade/riven/relic files eliminate native <select>, raw Escape listeners, and native prompt()/confirm()', () => {
  for (const file of OWNED_FILES) {
    const src = readSrc(file);
    assert.doesNotMatch(src, /<select[\s>]/, `${file} still contains native <select>`);
    assert.doesNotMatch(src, /['"]Escape['"]/, `${file} still contains ad-hoc Escape key check`);
    assert.doesNotMatch(src, /\b(prompt|confirm)\s*\(/, `${file} still calls native prompt()/confirm()`);
    assert.doesNotMatch(src, /type="search"/, `${file} still contains bare type="search" input`);
  }
});

test('all expected files wire ThemeSelect, SearchInput, useEscapeHandler, and appToast primitives', () => {
  for (const file of THEME_SELECT_FILES) {
    const src = readSrc(file);
    assert.match(src, /import ThemeSelect from '\.\/ThemeSelect'/, `${file} missing ThemeSelect import`);
    assert.match(src, /<ThemeSelect\b/, `${file} missing <ThemeSelect> usage`);
  }
  for (const file of SEARCH_INPUT_FILES) {
    const src = readSrc(file);
    assert.match(src, /import SearchInput from '\.\/SearchInput'/, `${file} missing SearchInput import`);
    assert.match(src, /<SearchInput\b/, `${file} missing <SearchInput> usage`);
  }
  for (const file of ESCAPE_STACK_FILES) {
    const src = readSrc(file);
    assert.match(src, /import \{[^}]*useEscapeHandler[^}]*\} from '\.\/escapeStack'/, `${file} missing useEscapeHandler import`);
    assert.match(src, /\buseEscapeHandler\s*\(/, `${file} missing useEscapeHandler call`);
  }
  for (const file of TOAST_FILES) {
    const src = readSrc(file);
    assert.match(src, /from '\.\/appToast'/, `${file} missing appToast import`);
    assert.match(src, /\bshowSuccessToast\s*\(/, `${file} missing showSuccessToast call`);
    assert.match(src, /\bshowErrorToast\s*\(/, `${file} missing showErrorToast call`);
  }
});

test('MarketPreferences renders ThemeSelect for bulk price source with exact labels', () => {
  const mod = loadTsx('../src/MarketPreferences.tsx', {
    'react-i18next': {useTranslation: () => ({i18n: {language: 'zh-CN'}})},
    '@tauri-apps/api/core': {invoke: async () => {}},
    '@tauri-apps/api/event': {listen: async () => () => {}},
    './api': {native: true},
    './backendErrorModel': {localizeBackendError: (e: unknown) => String(e ?? '')},
    './ThemeSelect': mockThemeSelect,
    './useAppPreferences': {useAppPreferences: () => [{takeRankIntoAccount: true}, async () => {}, '', true]},
    './MarketAccount': {useMarketSession: () => ({connected: false}), sessionChanged: () => {}},
    './marketPreferencesModel': {
      AUTO_TRADE_DELAY_OPTIONS: [2, 3, 5, 8, 10],
      clampAutoTradeDelaySeconds: (v: unknown) => Number(v) || 3,
      marketPreferenceKey: 'k',
      marketPreferenceEvent: 'e',
      parseMarketPreferences: () => ({
        bulkOrderPriceSource: 'aleca-public',
        marketInGameOnly: true,
        autoKeepEnabled: false,
        skipWarningAutoKeep: false,
        autoCompleteTrades: true,
        autoPositiveReviewOnPurchase: true,
        autoTradeDelaySeconds: 3,
        craftingReserveMode: 'unowned',
        bulkFixRespectReserve: true,
        reprice: {
          autoRepriceOnStartup: false,
          autoRepriceIntervalMinutes: 15,
          sideScope: 'sell',
          reference: 'top5-average',
          offsetPlatinum: -1,
          mirrorBuyOffset: true,
          antiSpoofProtection: true,
          maxDropPercent: 25,
          minPlatinumFloor: 1,
          skipHiddenOrders: true,
        },
      }),
    },
    './marketPricingStrategyModel': {
      REPRICE_INTERVAL_OPTIONS: [0, 5, 10, 15, 30, 60],
      REPRICE_MAX_DROP_OPTIONS: [15, 25, 35, 50, 0],
      REPRICE_OFFSET_QUICK_VALUES: [-2, -1, 0, 1, 2],
      REPRICE_PRESETS: [{id: 'avg-minus-1', labelZh: '前5均价 -1P', labelEn: 'Top-5 avg -1p', reference: 'top5-average', offsetPlatinum: -1}],
      clampRepriceIntervalMinutes: (v: unknown) => Number(v) || 0,
      clampRepriceMaxDropPercent: (v: unknown) => Number(v) || 25,
      clampRepriceMinFloor: (v: unknown) => Number(v) || 1,
      clampRepriceOffset: (v: unknown) => Number(v) || 0,
      formatRepriceStrategySummary: () => '前5均价 -1P · 防特殊单',
      matchingRepricePreset: () => 'avg-minus-1',
    },
  });

  const html = renderToStaticMarkup(React.createElement(mod.default));
  assert.ok(html.includes('data-theme-select="true"'));
  assert.ok(html.includes('AlecaFrame'));
  assert.ok(html.includes('自动调价与批量改价策略'));
  assert.equal(html.includes('<select'), false);
});

test('TradeStatement and TradePartners render ThemeSelect and SearchInput with zero native selects', () => {
  const statementMod = loadTsx('../src/TradeStatement.tsx', {
    'react-i18next': {useTranslation: () => ({i18n: {language: 'zh-CN'}})},
    './ThemeSelect': mockThemeSelect,
    './analyticsNumber': {analyticsNumber: (n: number) => String(n), analyticsNumberTitle: (n: number) => String(n)},
    './tradeStatementModel': {tradeStatement: () => []},
    './analyticsViewModel': {comparisonWidth: () => 0},
    'motion/react': {
      m: new Proxy({}, {get: (_t, tag: string) => ({children, initial: _i, animate: _a, exit: _e, transition: _tr, ...rest}: Record<string, unknown>) => React.createElement(tag, rest, children as React.ReactNode)}),
    },
    './MotionProvider': {
      useMotion: () => ({tier: 'full', reduced: false, userReduced: false, systemReduced: false}),
    },
    './motionModel': {
      MOTION_EASE: {outExpo: [0.16, 1, 0.3, 1], outQuart: [0.25, 1, 0.5, 1]},
    },
  });
  const statementHtml = renderToStaticMarkup(
    React.createElement(statementMod.default, {trades: [], catalog: new Map()}),
  );
  assert.ok(statementHtml.includes('data-theme-select="true"'));
  assert.ok(statementHtml.includes('净白金'));
  assert.equal(statementHtml.includes('<select'), false);

  const partnersMod = loadTsx('../src/TradePartners.tsx', {
    'react-i18next': {useTranslation: () => ({i18n: {language: 'zh-CN'}})},
    './ThemeSelect': mockThemeSelect,
    './SearchInput': mockSearchInput,
    './AnalyticsPagination': {default: () => null, __esModule: true},
    './AnalyticsUnit': {default: () => null, __esModule: true},
    './analyticsNumber': {analyticsNumber: (n: number) => String(n), analyticsNumberTitle: (n: number) => String(n)},
    './tradePartnerModel': {tradePartners: () => []},
    './searchText': {searchText: () => true},
  });
  const partnersHtml = renderToStaticMarkup(
    React.createElement(partnersMod.default, {trades: []}),
  );
  assert.ok(partnersHtml.includes('data-theme-select="true"'));
  assert.ok(partnersHtml.includes('data-search-input="true"'));
  assert.ok(partnersHtml.includes('总白金'));
  assert.equal(partnersHtml.includes('<select'), false);
});

test('RelicLocations renders SearchInput and wires useEscapeHandler when more than 5 drop locations exist', () => {
  let escapeCalls = 0;
  const mod = loadTsx('../src/RelicLocations.tsx', {
    './useDropLocation': {useDropLocation: () => (loc: string) => loc},
    './SearchInput': mockSearchInput,
    './escapeStack': {useEscapeHandler: () => {escapeCalls += 1;}},
    './searchText': {searchText: () => true},
  });

  const relic = {
    id: 'lith-a1',
    name: 'Lith A1',
    drops: Array.from({length: 6}, (_, i) => ({location: `Node ${i + 1}`, chance: 10})),
  };
  const html = renderToStaticMarkup(React.createElement(mod.default, {relic, en: false}));
  assert.ok(html.includes('data-search-input="true"'));
  assert.ok(html.includes('aria-label="搜索遗物来源"'));
  assert.equal(escapeCalls, 1);
});

test('RivenMonitor renders ThemeSelect, wires useEscapeHandler, and exposes inline rename/delete triggers without native dialogs', () => {
  let escapeRegistrations = 0;
  const fakeMonitor = {
    getSnapshot: () => ({
      scope: 'demo:pc',
      running: false,
      error: '',
      data: {
        configs: [{
          id: 'cfg-1',
          name: 'Torid CC CD',
          wanted: {weaponSlug: 'torid', required: ['critical_chance'], optional: [], maxPrice: 800, minSimilarity: 60},
          enabled: true,
          intervalSeconds: 180,
          createdAt: '2026-01-01T00:00:00Z',
          notifySystem: false,
        }],
        states: {},
        receipts: [],
      },
    }),
    save: () => {},
    remove: () => {},
    toggle: () => {},
    tick: async () => {},
    markRead: () => {},
  };

  const mod = loadTsx('../src/RivenMonitor.tsx', {
    'react-i18next': {useTranslation: () => ({i18n: {language: 'zh-CN'}})},
    '@tauri-apps/api/core': {invoke: async () => ({data: []})},
    './ThemeSelect': mockThemeSelect,
    './escapeStack': {useEscapeHandler: () => {escapeRegistrations += 1;}},
    './appToast': {showSuccessToast: () => {}, showErrorToast: () => {}},
    './api': {native: true},
    './MarketAccount': {useMarketSession: () => ({connected: true, ingameName: 'Tenno', platform: 'pc'})},
    './backendErrorModel': {localizeBackendError: (e: unknown) => String(e)},
    './AccountProvider': {useAccounts: () => ({scope: 'acc-1', ready: true, switching: false})},
    './rivenMonitorModel': {
      RivenMonitorEngine: class {
        constructor() {return fakeMonitor as any;}
      },
      rivenMonitorScope: (n: string, p: string) => `${n}:${p}`,
    },
  });

  const html = renderToStaticMarkup(
    React.createElement(mod.default, {
      wanted: {weaponSlug: 'torid', required: [], optional: [], negative: '', negativeOptional: false, minPrice: null, maxPrice: null, minRerolls: null, maxRerolls: null, minSimilarity: null, negativeRequired: false},
      onOpen: async () => {},
    }),
  );
  assert.ok(html.includes('data-theme-select="true"'));
  assert.ok(html.includes('3 分钟'));
  assert.ok(html.includes('Torid CC CD'));
  assert.ok(html.includes('重命名'));
  assert.ok(html.includes('删除'));
  assert.equal(html.includes('<select'), false);
  assert.equal(escapeRegistrations, 2);
});
