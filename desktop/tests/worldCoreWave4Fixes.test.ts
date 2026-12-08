import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import {
  bountyMissionLabel,
  inferBountyRewardCategory,
  resolveBountyRewardIcon,
  type BountyCatalog,
} from '../src/bountyModel.ts';
import { resolveValenceWeaponStatus } from '../src/vendorCatalogModel.ts';
import { rankProgress, type SyndicateMeta } from '../src/standingModel.ts';
import { buildTodayRecommendation } from '../src/routineModel.ts';
import { countdown, emptyWorld } from '../src/worldModel.ts';
import { createUpgradeBookCache } from '../src/upgradeQuotes.ts';
import { allocateListings, defaultListingOptions } from '../src/inventoryListingModel.ts';
import { summarizeNodeStats, summarizeRunLibrary } from '../src/arbitrationRunView.ts';
import type { ArbitrationRun } from '../src/arbitrationRunModel.ts';

const DESKTOP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel: string) => readFileSync(path.join(DESKTOP_DIR, 'src', rel), 'utf8');
const readPublicJson = (rel: string) => JSON.parse(readFileSync(path.join(DESKTOP_DIR, 'public', rel), 'utf8'));

function loadTsx(relativePath: string, mocks: Record<string, unknown>, extraGlobals: Record<string, unknown> = {}) {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8').replace(/\bimport\.meta\.env\.DEV\b/g, 'false');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(transpiled, {
    exports,
    URL,
    URLSearchParams,
    console,
    setTimeout,
    clearTimeout,
    innerWidth: 1440,
    innerHeight: 900,
    location: { search: '' },
    document: { body: {}, documentElement: { lang: 'en', dataset: {} }, activeElement: null, querySelector: () => null },
    window: { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => {}, innerWidth: 1440, innerHeight: 900 },
    ...extraGlobals,
    require: (name: string) => {
      if (name === 'react') return React;
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react-dom') return { createPortal: (node: React.ReactNode) => node };
      if (name.endsWith('.css')) return {};
      if (Object.hasOwn(mocks, name)) return mocks[name];
      throw Error(`Unexpected require in ${relativePath}: ${name}`);
    },
  });
  return exports;
}

test('WORLD-12: tracked bounty rewards infer relic, endo, and credits icons accurately', () => {
  const bountyCatalog = readPublicJson('bounty-catalog.json') as BountyCatalog;
  const catalogItems = readPublicJson('catalog.json').items as Array<{ id: string; image?: string }>;
  const iconMap: Record<string, string> = {};
  for (const item of catalogItems) {
    if (item.image) iconMap[item.id] = item.image;
  }

  let relicChecked = 0;
  let endoChecked = 0;
  let creditsChecked = 0;
  for (const deck of Object.values(bountyCatalog.decks)) {
    for (const reward of deck.rewards) {
      if (reward.category === 'relic') {
        const inferred = inferBountyRewardCategory(reward.itemId, reward.en, bountyCatalog);
        assert.equal(inferred, 'relic');
        const icon = resolveBountyRewardIcon({ itemId: reward.itemId, en: reward.en, category: 'item' }, iconMap);
        assert.match(icon.src, /^\/reference\/ui\/fissure/);
        relicChecked++;
      } else if (reward.category === 'endo') {
        const icon = resolveBountyRewardIcon({ itemId: reward.itemId, en: reward.en, category: 'item' }, iconMap);
        assert.equal(icon.src, '/reference/ui/endo.png');
        endoChecked++;
      } else if (reward.category === 'credits') {
        const icon = resolveBountyRewardIcon({ itemId: reward.itemId, en: reward.en, category: 'item' }, iconMap);
        assert.equal(icon.src, '/reference/ui/credits.png');
        creditsChecked++;
      }
    }
  }
  assert.ok(relicChecked >= 50 && endoChecked >= 50 && creditsChecked >= 10);
  assert.match(readSrc('Bounties.tsx'), /category:inferBountyRewardCategory\(sub\.itemId,sub\.itemNameEn,b\.catalog\)/);
});

test('WORLD-13: resolveValenceWeaponStatus deduplicates alias entries without dropping duplicate owned copies', () => {
  const canonicalId = '/Lotus/Weapons/Corpus/Melee/Briefcase/CrpBriefcaseMelee';
  const storeAliasId = '/Lotus/StoreItems/Weapons/Corpus/Melee/Briefcase/CrpBriefcaseMelee';

  const aliasSnap = {
    counts: { [canonicalId]: 1 },
    ranks: { [canonicalId]: 40 },
    progenitorBonuses: {
      [canonicalId]: [{ element: 'Heat', percent: 40 }],
      [storeAliasId]: [{ element: 'Heat', percent: 40 }],
    },
  };
  const aliasStatus = resolveValenceWeaponStatus(aliasSnap, storeAliasId, canonicalId, 40);
  assert.equal(aliasStatus.bonuses.length, 1);

  const dupSnap = {
    counts: { [canonicalId]: 2 },
    ranks: { [canonicalId]: 40 },
    progenitorBonuses: {
      [canonicalId]: [
        { element: 'Heat', percent: 40 },
        { element: 'Heat', percent: 40 },
      ],
    },
  };
  const dupStatus = resolveValenceWeaponStatus(dupSnap, canonicalId, canonicalId, 40);
  assert.equal(dupStatus.bonuses.length, 2);
});

test('WORLD-16: ExchangePanel, SyndicatePanel, and WorldPanel pass en into countdown()', () => {
  const now = Date.parse('2026-12-08T00:00:00Z');
  const expiry = new Date(now + (3 * 24 + 12) * 3600_000).toISOString();
  assert.equal(countdown(expiry, now, false), '3天 12小时');
  assert.equal(countdown(expiry, now, true), '3d 12h');

  const exchangeSrc = readSrc('ExchangePanel.tsx');
  assert.match(exchangeSrc, /countdown\(week\.expiry,now,en\)/);
  assert.match(exchangeSrc, /countdown\(v\.expiry,now,en\)/);
  assert.doesNotMatch(exchangeSrc, /countdown\([^)]+,now\)/);

  const syndicateSrc = readSrc('SyndicatePanel.tsx');
  assert.match(syndicateSrc, /countdown\(nextDailyReset\(now\),now,en\)/);

  const worldPanelSrc = readSrc('WorldPanel.tsx');
  assert.match(worldPanelSrc, /countdown\(started\?e\.expiry:e\.activation,now,en\)/);
});

test('WORLD-17: buildTodayRecommendation localizes high-value reward and arbitration nodes independently per locale', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const world = {
    ...emptyWorld(),
    rewardMissions: [
      {
        id: 'alert-1',
        kind: 'alert' as const,
        nodeId: 'SolNode25',
        node: '木卫四',
        planet: '木星',
        missionType: 'Interception',
        activation: new Date(now - 60_000).toISOString(),
        expiry: new Date(now + 3600_000).toISOString(),
        side: null,
        faction: 'Corpus',
        progressPercent: null,
        requiredCompletions: null,
        eventTarget: null,
        rewards: [{ id: '/Lotus/Types/Recipes/Components/OrokinCatalystBlueprint', name: '奥罗金催化剂蓝图', quantity: 1, category: 'catalyst' as const }],
      },
    ],
  };
  const worldNodes = { SolNode25: { name: 'Callisto', zh: '木卫四', planet: 'Jupiter', planetZh: '木星' } };
  const rec = buildTodayRecommendation({
    world,
    snapshot: null,
    worldNodes,
    now,
    en: true,
    checked: {},
    customProgress: {},
    prefs: {
      enabledDailies: [],
      enabledWeeklies: [],
      includeDailyInSummary: false,
      includeWeeklyInSummary: false,
      preferredFissureModes: [],
      preferSteelPathFissures: false,
      preferOmniFissures: false,
      preferEndlessFissures: false,
    } as any,
    todos: [],
  });
  assert.match(rec.headlineEn, /Callisto/);
  assert.doesNotMatch(rec.headlineEn, /木卫四/);
  assert.match(rec.headlineZh, /木卫四/);
});

test('WORLD-19: Bounties rule modal preserves cross-hub syndicate all', () => {
  const src = readSrc('Bounties.tsx');
  assert.match(src, /const validHub=sub\.syndicate==='all'\|\|VALID_HUB_SET\.has\(sub\.syndicate\)\?sub\.syndicate:'ZarimanSyndicate'/);
  assert.match(src, /if\(hubTag==='all'\)return \[\];/);
  assert.match(src, /onClick=\{\(\)=>handleSelectRuleHub\('all'\)\}/);
});

test('WORLD-20: BaroPanel localizes trader name and relay node via useWorldNodes', () => {
  const src = readSrc('BaroPanel.tsx');
  assert.match(src, /useWorldNodes\(\)/);
  assert.match(src, /const relayLabel=trader\?\.Node\?\(en\?nodes\[trader\.Node\]\?\.name:nodes\[trader\.Node\]\?\.zh\)\|\|trader\.Node:'';/);
  assert.match(src, /\{en\?"Baro Ki’Teer":"虚空商人"\}\{relayLabel\?' · '\+relayLabel:''\}/);
});

test('WORLD-21 & WORLD-29: TodoPanel syncs targetCountDraft in quick presets and maps earth cycle to earth.png', () => {
  const src = readSrc('TodoPanel.tsx');
  assert.match(src, /setTargetCount\(nextTarget\);\s*setTargetCountDraft\(String\(nextTarget\)\);/);
  assert.match(src, /if \(trigger\.cycleId === 'cetus' \|\| trigger\.cycleId === 'earth'\) return '\/reference\/ui\/earth\.png';/);
});

test('WORLD-22, WORLD-23, WORLD-24: ArbitrationReport, ArbitrationMini, and ArbitrationLive render single points, reset export state, and localize zh-CN', () => {
  const reportSrc = readSrc('ArbitrationReport.tsx');
  assert.match(reportSrc, /isolatedPoints\(/);
  assert.match(reportSrc, /<circle /);
  assert.match(reportSrc, /setExportOpen\(false\);setExportMessage\(''\);setImageMetric\('intervals'\);setImagePreview\(''\);/);
  assert.match(reportSrc, /const effectiveImageMetric:ImageMetric=imageMetric==='intervals'\|\|available\.includes\(imageMetric\)\?imageMetric:'intervals';/);
  assert.match(reportSrc, /L\('生成\/分','spawns\/min'\)/);
  assert.match(reportSrc, /reportImage\(\{\.\.\.run,node:nodeDisplay,planet:planetDisplay,missionType:missionDisplay,source:sourceDisplay\},effectiveImageMetric,en\)/);

  const miniSrc = readSrc('ArbitrationMini.tsx');
  assert.match(miniSrc, /nodes\[run\.nodeId\]\?\.zh\|\|run\.node\|\|run\.nodeId/);

  const runsSrc = readSrc('ArbitrationRuns.tsx');
  assert.match(runsSrc, /const liveNodeDisplay=r\?\(en\?\(nodes\[r\.nodeId\]\?\.name\|\|r\.node\|\|r\.nodeId\):\(nodes\[r\.nodeId\]\?\.zh\|\|r\.node\|\|r\.nodeId\)\)/);
});

test('WORLD-25: WorldCycles portals reminder popover and clamps coordinates inside viewport', () => {
  const src = readSrc('WorldCycles.tsx');
  assert.match(src, /createPortal\(popoverNode,document\.body\)/);
  const mod = loadTsx('../src/WorldCycles.tsx', {
    'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' } }) },
    './PanelIcon': { __esModule: true, default: () => null },
    './worldRailModel': { railTime: () => '10m' },
    './WorldProvider': { useWorld: () => ({ status: emptyWorld(), loaded: true, busy: false, save: async () => {} }), worldQA: false },
    './api': { native: false },
    './arbitrationModel': { duviriCycle: () => ({ state: 'joy', nextState: 'anger', expiry: '' }) },
    './worldModel': { stateZh: {}, toggleValue: (a: string[]) => a },
    './escapeStack': { useEscapeHandler: () => {} },
  });
  const styleLeft = mod.computeCyclePopoverStyle({ left: 4, right: 28, top: 100, bottom: 124 }, 1440, 900);
  assert.equal(styleLeft.position, 'fixed');
  assert.ok(Number(styleLeft.left) >= 8);
  const styleRight = mod.computeCyclePopoverStyle({ left: 1380, right: 1404, top: 820, bottom: 844 }, 1440, 900);
  assert.ok(Number(styleRight.left) + 196 <= 1440 - 8);
  assert.equal(styleRight.top, 'auto');
});

test('WORLD-26: rankProgress returns ratio null for LibrarySyndicate (Cephalon Simaris)', () => {
  const syndicates = readPublicJson('syndicate-catalog.json').items as SyndicateMeta[];
  const simaris = syndicates.find(s => s.tag === 'LibrarySyndicate');
  assert.ok(simaris);
  assert.deepEqual(rankProgress(simaris, { tag: 'LibrarySyndicate', rank: 0, standing: 75000 }), {
    value: 75000,
    max: null,
    ratio: null,
  });
});

test('WORLD-27: bountyMissionLabel translates 1999 and modern mission types in zh-CN', () => {
  assert.equal(bountyMissionLabel('Legacyte Harvest', false), '传承种收割');
  assert.equal(bountyMissionLabel('Hell-Scrub', false), '地狱净化');
  assert.equal(bountyMissionLabel('Stage Defense', false), '舞台防御');
  assert.equal(bountyMissionLabel('Exterminate', false), '歼灭');
});

test('WORLD-28 & WORLD-29: WorldPanel keeps fissureEnabled when fissureAll is true and WorldRewards localizes faction', () => {
  const panelSrc = readSrc('WorldPanel.tsx');
  assert.match(panelSrc, /fissureEnabled:remaining\.length\|\|preferences\.fissureAll\?preferences\.fissureEnabled:false/);
  const rewardsSrc = readSrc('WorldRewards.tsx');
  assert.match(rewardsSrc, /'The Murmur':'低语者'/);
  assert.match(rewardsSrc, /\{faction\(row\.faction\)\}/);
});

test('CORE-12, CORE-17, CORE-18, CORE-19: hook side effects, preference retry, overlay error clearing, and lead minutes draft', () => {
  const envSrc = readSrc('useDesktopEnvironmentPrefs.ts');
  assert.doesNotMatch(envSrc, /setPrefs\(prev\s*=>\s*\{[\s\S]*writeDesktopEnvironmentPrefs/);
  assert.match(envSrc, /setPrefs\(next\);\s*writeDesktopEnvironmentPrefs\(next\);/);

  const appPrefSrc = readSrc('useAppPreferences.ts');
  assert.match(appPrefSrc, /const writeStorage=\(value:AppPreferences\)=>\{try\{localStorage\.setItem/);
  assert.match(appPrefSrc, /RETRY_DELAYS_MS/);
  assert.match(appPrefSrc, /return \[preferences,savePreferences,error,ready,retry\] as const;/);

  const overlaySrc = readSrc('OverlaySettings.tsx');
  assert.match(overlaySrc, /\[statusError,setStatusError\]=useState\(''\)/);
  assert.match(overlaySrc, /setStatusError\(entries\.length\?entries\.map/);

  const notifSrc = readSrc('NotificationPreferences.tsx');
  assert.match(notifSrc, /\[leadMinutesDraft,setLeadMinutesDraft\]=useState<string\|null>\(null\)/);
  assert.match(notifSrc, /setLeadMinutesDraft\(raw\)/);
});

test('MKT-15: createUpgradeBookCache allows forceRefresh to bypass 30s retryAfter cooldown', async () => {
  let now = 1_000_000;
  let calls = 0;
  const load = createUpgradeBookCache(
    async () => {
      calls++;
      if (calls === 1) throw Error('network glitch');
      return { data: [], fetchedAt: new Date(now).toISOString() };
    },
    { now: () => now, wait: async ms => { now += ms; }, interval: 0 },
  );

  await assert.rejects(() => load('arcane_energize', 'pc'), /network glitch/);
  await assert.rejects(() => load('arcane_energize', 'pc'), /Retry quotes later/);
  const book = await load('arcane_energize', 'pc', { forceRefresh: true });
  assert.equal(calls, 2);
  assert.equal(book.slug, 'arcane_energize');
});

test('MKT-16: allocateListings clears auto deviation warning when manual override matches reference', () => {
  const now = 1_700_000_000_000;
  const candidate = {
    id: 'part-1',
    itemId: 'wfm-1',
    slug: 'test_part',
    name: 'Test Part',
    kind: 'part' as const,
    parts: [{ id: 'part-1', quantity: 1 }],
    favorite: false,
    reserveSet: false,
  };
  const quotes = { 'wfm-1': { at: now, prices: [20, 20, 20] } };
  const opts = { ...defaultListingOptions, offset: -10, deviationPlat: 5, deviationPercent: 20 };

  const autoPlan = allocateListings([candidate], { 'part-1': 2 }, { 'part-1': 0 }, {}, quotes, opts, now);
  assert.equal(autoPlan.rows[0].price, 10);
  assert.ok(autoPlan.rows[0].warnings.some(w => w.includes('售价偏离参考价')));

  const overridePlan = allocateListings(
    [candidate],
    { 'part-1': 2 },
    { 'part-1': 0 },
    {},
    quotes,
    opts,
    now,
    undefined,
    { 'part-1': { quantity: 1, price: 20 } },
  );
  assert.equal(overridePlan.rows[0].price, 20);
  assert.deepEqual(overridePlan.rows[0].warnings, []);
});

test('MKT-17: InventoryChanges renders totals.unknownEquivalent in header', () => {
  const src = readSrc('InventoryChanges.tsx');
  assert.match(src, /totals\.unknownEquivalent>0/);
  assert.match(src, /rank-zero equivalents/);
});

test('RELIC-20: Collector RelicCapture uses craftingNames/exactItemName and localizes Platinum/Stale', () => {
  const src = readSrc('Collector.tsx');
  assert.match(src, /import \{craftingNames,exactItemName\} from '\.\/itemNames';/);
  assert.match(src, /exactItemName\(c\.itemId,en\)/);
  assert.match(src, /en\?'Platinum':'白金'/);
  assert.match(src, /en\?' · Stale':' · 旧行情'/);
});

test('UI-12: MarketQA renders localized English UI without Chinese strings when language is en', () => {
  const mod = loadTsx('../src/MarketQA.tsx', {
    'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' } }) },
    './marketBulkModel': { MarketBulkRunner: class {}, buildBulkPlan: () => ({ items: [] }) },
    './tradeFinishModel': { matchTradeFinish: () => ({ reason: '' }), buildTradeFinishPlan: () => ({ items: [] }) },
  });
  const html = renderToStaticMarkup(React.createElement(mod.default));
  assert.match(html, /QA Synthetic Tasks/);
  assert.match(html, /QA bulk preview/);
  assert.doesNotMatch(html, /[\u4e00-\u9fff]/);
});

test('UI-15: settings.css and world.css provide custom theme-aware checkboxes and label spacing', () => {
  const settingsCss = readSrc('settings.css');
  assert.match(settingsCss, /\.settingsPage input\[type=checkbox\]:not\(\[role=switch\]\)\{appearance:none;/);
  const worldCss = readSrc('world.css');
  assert.match(worldCss, /\.worldRewards input\[type=checkbox\]:not\(\[role=switch\]\),\.sharedCycleChecks input\[type=checkbox\]\{appearance:none;/);
  assert.match(worldCss, /\.worldRewardFilters label,\.worldAllFissures\{display:inline-flex;align-items:center;gap:6px;/);
});

test('UI-16: resolveSetArtworkItem guarantees valid local fallback artwork for every set in inventory-sets.json', () => {
  const mod = loadTsx('../src/InventorySets.tsx', {
    './useMarketPrices': { loadMarketPrices: async () => ({ rows: [] }), useMarketPrices: () => ({ snapshot: null }) },
    './saleValuation': { saleValuation: () => ({ total: null }) },
    './useAppPreferences': { useAppPreferences: () => [{ fullInventoryExperienceEnabled: false }] },
    '@tauri-apps/api/core': { invoke: async () => null },
    './api': { native: false },
    './Artwork': { __esModule: true, default: () => null },
    './itemNames': { itemName: (i: any) => i.name },
    './searchText': { searchText: () => true },
    './inventoryTrade': { openInventoryTrade: () => {} },
    './ThemeSelect': { __esModule: true, default: () => null },
    './MotionProvider': { useMotion: () => ({ reduced: false }) },
    './inventorySetsModel': {
      compareInventorySets: () => 0,
      inventorySetQuotes: () => ({}),
      inventorySetState: () => ({ ready: 0, completion: 0, parts: [], ducats: null }),
      inventorySetResultWindow: (rows: any[]) => ({ items: rows, limited: false }),
    },
  });
  const sets = readPublicJson('inventory-sets.json').sets as any[];
  const catalogItems = readPublicJson('catalog.json').items as any[];
  const byId = new Map<string, any>(catalogItems.map(i => [i.id, i]));
  for (const set of sets) {
    const parent = set.parentId ? byId.get(set.parentId) : undefined;
    const art = mod.resolveSetArtworkItem(set, parent, byId);
    const hasLocal = (typeof art.image === 'string' && art.image.startsWith('/')) || (typeof art.imageUrl === 'string' && art.imageUrl.startsWith('/'));
    assert.equal(hasLocal, true, `Set ${set.slug} must have a local artwork or local fallback`);
  }
  const centaurSet = sets.find(s => s.slug === 'centaur_set');
  const centaurArt = mod.resolveSetArtworkItem(centaurSet, byId.get(centaurSet.parentId), byId);
  assert.equal(centaurArt.category, 'melee');
  assert.ok(centaurArt.image.startsWith('/reference/artwork/'));
});

test('UI-17: ThemeSettings category counts partition all, ThemePreviewStage localizes zh-CN, ShortcutsModal uses sequential chord separator', () => {
  const themeSettingsSrc = readSrc('ThemeSettings.tsx');
  assert.match(themeSettingsSrc, /return catalogItems\.filter\(\(item\) => item\.category === filter\);/);
  assert.match(themeSettingsSrc, /count: catalogItems\.filter\(\(i\) => i\.category === 'light'\)\.length/);

  const previewSrc = readSrc('ThemePreviewStage.tsx');
  assert.match(previewSrc, /L\('中纪 G8 光辉', 'Neo G8 Radiant'\)/);
  assert.match(previewSrc, /L\('高斯 Prime 套装', 'Gauss Prime Set'\)/);

  const shortcutsSrc = readSrc('ShortcutsModal.tsx');
  assert.match(shortcutsSrc, /sequence: true,/);
  assert.match(shortcutsSrc, /group\.sequence \? L\('再按', 'then'\) : '\+'/);
});

test('WORLD-14: summarizeRunLibrary & summarizeNodeStats exclude 0-duration runs from rate numerators while keeping lifetime sums', () => {
  const baseRun: ArbitrationRun = {
    id: 'run-timed',
    nodeId: 'SolNode100',
    node: 'Casta',
    planet: 'Ceres',
    missionType: 'Defense',
    status: 'completed',
    source: 'live',
    isHost: true,
    hasGap: false,
    droneTelemetry: true,
    droneSpawns: 60,
    enemySpawns: 600,
    wavesCompleted: 30,
    rewardCycles: 10,
    startLogSeconds: 0,
    lastLogSeconds: 3600,
    gameplayStart: 0,
    gameplayEnd: 3600,
    startUtc: '2026-12-08T10:00:00Z',
    endUtc: '2026-12-08T11:00:00Z',
    actualVitus: 60,
    intervals: [],
    samples: [],
    droneTimes: [],
    timeline: [],
    qualityNotes: [],
    metadata: { role: '', notes: '', favorite: false, manualVitus: null },
  };
  const zeroDurRun: ArbitrationRun = {
    ...baseRun,
    id: 'run-zero',
    startLogSeconds: 100,
    lastLogSeconds: 100,
    gameplayStart: null,
    gameplayEnd: null,
    actualVitus: 60,
    droneSpawns: 60,
  };
  const lib = summarizeRunLibrary([baseRun, zeroDurRun]);
  assert.equal(lib.totalActualVitus, 120);
  assert.equal(lib.totalDrones, 120);
  assert.equal(lib.avgActualVitusPerHour, 60);
  assert.equal(lib.avgDroneRate, 1);

  const nodes = summarizeNodeStats([baseRun, zeroDurRun]);
  assert.equal(nodes.SolNode100.totalActualVitus, 120);
  assert.equal(nodes.SolNode100.avgActualVitusPerHour, 60);
  assert.equal(nodes.SolNode100.avgDroneRate, 1);
});

test('WORLD-15, WORLD-22 tail, CORE-17 tail, UI-15 tail: toast timer stability, PNG isolated dots, Settings retry button, global checkboxes', () => {
  const worldProviderSrc = readSrc('WorldProvider.tsx');
  assert.match(worldProviderSrc, /const autoDismiss=Boolean\(toast&&canAutoDismissNotice\(toast,visible,focused\)\);/);
  assert.match(worldProviderSrc, /\},\[toast\?\.id,autoDismiss,toastPaused\]\);/);
  assert.match(worldProviderSrc, /const elapsedMs=toastTimerRef\.current\.startedAt!==null\?Math\.max\(0,now-toastTimerRef\.current\.startedAt\):0;/);

  const reportImgSrc = readSrc('arbitrationReportImage.ts');
  assert.match(reportImgSrc, /c\.arc\(dot\.x,dot\.y,4,0,Math\.PI\*2\);c\.fill\(\);/);

  const settingsSrc = readSrc('Settings.tsx');
  assert.match(settingsSrc, /const \[appPreferences,setAppPreferences,preferenceError,preferenceReady,retryAppPreferences\]=useAppPreferences\(\);/);
  assert.match(settingsSrc, /retryAppPreferences\?\.\(\)/);
  assert.match(settingsSrc, /L\('重试','Retry'\)/);

  const styleCss = readSrc('style.css');
  assert.match(styleCss, /:where\(input\[type="checkbox"\]:not\(\[role="switch"\]\)\)\{appearance:none;/);
  assert.match(styleCss, /:where\(input\[type="checkbox"\]:not\(\[role="switch"\]\)\):checked\{/);
});
