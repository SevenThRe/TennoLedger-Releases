import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  auditThemeContrast,
  contrastRatio,
  isLightTheme,
  parseTheme,
  themePresets,
} from '../src/themeModel.ts';
import {
  PALETTE_PAGES,
  PALETTE_SETTINGS,
  parsePaletteQuery,
  queryCommandPalette,
  type PaletteCatalogItem,
  type PaletteTrackerItem,
} from '../src/commandPaletteModel.ts';

interface RawCommunityTheme {
  id: string;
  name: string;
  author: string;
  colorData: string;
}

const readSrc = (relPath: string): string =>
  readFileSync(new URL(`../src/${relPath}`, import.meta.url), 'utf8');

test('all 17 community themes parse cleanly and pass WCAG AA contrast (text >= 4.5:1, UI >= 3.0:1)', () => {
  const themes = JSON.parse(readSrc('communityThemes.json')) as RawCommunityTheme[];
  assert.equal(themes.length, 17, 'expected 17 community themes');

  const failures: string[] = [];
  for (const raw of themes) {
    const parsed = parseTheme(raw);
    const audit = auditThemeContrast(parsed);
    if (!audit.pass) {
      const detail = audit.issues
        .map((i) => `${i.pair}=${i.ratio.toFixed(2)}<${i.required}`)
        .join(', ');
      failures.push(`${raw.name} (${raw.id}): ${detail}`);
    }
    assert.ok(audit.minTextRatio >= 4.5, `${raw.name} minTextRatio=${audit.minTextRatio}`);
    assert.ok(audit.minUiRatio >= 3.0, `${raw.name} minUiRatio=${audit.minUiRatio}`);
  }
  assert.deepEqual(failures, [], `WCAG AA contrast failures:\n${failures.join('\n')}`);
});

test('light community themes are accurately detected by isLightTheme and contrastRatio is symmetric', () => {
  const themes = JSON.parse(readSrc('communityThemes.json')) as RawCommunityTheme[];
  const byName = new Map(themes.map((t) => [t.name, parseTheme(t)]));

  for (const lightName of ['Orokin', 'Discord Light', 'WFMarket Light']) {
    const theme = byName.get(lightName);
    assert.ok(theme, `missing theme ${lightName}`);
    assert.equal(isLightTheme(theme), true, `expected ${lightName} to be detected as light`);
  }
  for (const darkName of ['High Contrast', 'Corpus Circuit', 'Umbra Night', 'Vitruvian']) {
    const theme = byName.get(darkName);
    assert.ok(theme, `missing theme ${darkName}`);
    assert.equal(isLightTheme(theme), false, `expected ${darkName} to be detected as dark`);
  }

  assert.ok(Math.abs(contrastRatio('#ffffff', '#000000') - 21) < 0.01);
  assert.equal(contrastRatio('#101623', '#ffffff'), contrastRatio('#ffffff', '#101623'));
  assert.equal(isLightTheme(null), false);
  for (const preset of themePresets) {
    const audit = auditThemeContrast(preset);
    assert.ok(audit.minUiRatio >= 3.0, `built-in preset ${preset.id} minUiRatio=${audit.minUiRatio}`);
  }
});

test('commandPaletteModel supports prefix scopes (> @ # ?), sub-views, settings deep-links, and tracker filtering', () => {
  assert.deepEqual(parsePaletteQuery('>sync'), { scope: 'action', term: 'sync', prefix: '>' });
  assert.deepEqual(parsePaletteQuery('@wisp'), { scope: 'item', term: 'wisp', prefix: '@' });
  assert.deepEqual(parsePaletteQuery('#forma'), { scope: 'tracker', term: 'forma', prefix: '#' });
  assert.deepEqual(parsePaletteQuery('?overlay'), { scope: 'setting', term: 'overlay', prefix: '?' });
  assert.deepEqual(parsePaletteQuery('plain'), { scope: 'all', term: 'plain', prefix: '' });

  const catalog: PaletteCatalogItem[] = [
    { id: '/Lotus/WispPrime', name: 'Wisp Prime', zh: 'Wisp Prime', category: 'warframe', prime: true },
    { id: '/Lotus/Forma', name: 'Forma', zh: '福马', category: 'misc', prime: false },
  ];
  const trackers: PaletteTrackerItem[] = [
    {
      id: 'todo:t1',
      kind: 'todo',
      zh: '刷取福马蓝图',
      en: 'Farm Forma BP',
      subtitleZh: '遗物裂缝',
      subtitleEn: 'Relic fissures',
      target: { page: 'ordis' },
      keywords: ['forma', 'fissure'],
    },
    {
      id: 'todo:t2',
      kind: 'todo',
      zh: '出售 Wisp Prime 整套',
      en: 'Sell Wisp Prime Set',
      subtitleZh: 'WFM 卖单',
      subtitleEn: 'WFM order',
      target: { page: 'market', view: 'orders' },
      keywords: ['wisp', 'order'],
    },
  ];

  const actionsOnly = queryCommandPalette('>', catalog, { trackers });
  assert.ok(actionsOnly.length > 0);
  assert.ok(actionsOnly.every((r) => r.kind === 'action'));
  assert.ok(actionsOnly.some((r) => r.kind === 'action' && r.id === 'open-shortcuts'));
  assert.ok(actionsOnly.some((r) => r.kind === 'action' && r.id === 'toggle-nav-rail'));
  assert.ok(actionsOnly.some((r) => r.kind === 'action' && r.id === 'toggle-world-rail'));

  const itemsOnly = queryCommandPalette('@wisp', catalog, { trackers });
  assert.ok(itemsOnly.length > 0);
  assert.ok(itemsOnly.every((r) => r.kind === 'item'));

  const trackersOnly = queryCommandPalette('#forma', catalog, { trackers });
  assert.equal(trackersOnly.length, 1);
  assert.equal(trackersOnly[0].kind, 'tracker');

  const settingsOnly = queryCommandPalette('?sync', catalog, { trackers });
  assert.ok(settingsOnly.length > 0);
  assert.ok(settingsOnly.every((r) => r.kind === 'setting'));
  assert.ok(settingsOnly.some((r) => r.kind === 'setting' && r.target.view === 'premium'));
  assert.ok(PALETTE_SETTINGS.length >= 6);

  // Sub-views coverage
  const pageIds = new Set(PALETTE_PAGES.map((p) => p.id));
  for (const requiredId of [
    'page:resources-mining',
    'page:resources-shards',
    'page:planner-loadout',
    'page:rivens-sniper',
    'page:analytics-market',
    'page:arbitrations-prefs',
    'page:bounties-subs',
    'page:ordis',
  ]) {
    assert.ok(pageIds.has(requiredId), `missing sub-view in PALETTE_PAGES: ${requiredId}`);
  }
});

test('G0.2 z-index hierarchy, G1.1 zoom/motion fixes, and G1.4 sub-tab visibility invariants hold in CSS', () => {
  const styleCss = readSrc('style.css');
  const extractToken = (name: string): number => {
    const match = new RegExp(`--${name}:\\s*(\\d+)`).exec(styleCss);
    assert.ok(match, `missing --${name} in style.css`);
    return Number(match[1]);
  };
  const zBase = extractToken('z-base');
  const zModal = extractToken('z-modal');
  const zModalNested = extractToken('z-modal-nested');
  const zPalette = extractToken('z-palette');
  const zConfirm = extractToken('z-confirm');
  const zToast = extractToken('z-toast');
  assert.ok(zBase < zModal);
  assert.ok(zModal < zModalNested);
  assert.ok(zModalNested < zPalette);
  assert.ok(zPalette < zConfirm);
  assert.ok(zConfirm < zToast);

  const windowShellCss = readSrc('windowShell.css');
  assert.equal(/zoom\s*:\s*var\(--ui-scale\)/.test(windowShellCss), false, 'windowShell.css must not use CSS zoom: var(--ui-scale)');
  assert.match(windowShellCss, /\.windowCloseConfirm[\s\S]*?z-index:\s*var\(--z-confirm/);

  const helpCss = readSrc('help.css');
  assert.equal(/\.windowCloseConfirm>section\s*\{[^}]*#1a2235/i.test(helpCss), false, 'help.css must not override windowShell.css .windowCloseConfirm with dark colors');

  const strictParityCss = readSrc('strictParity.css');
  assert.equal(/\.collectionTradeTabs>button\{transition:none\}/.test(strictParityCss), false);

  const navigationCss = readSrc('navigation.css');
  assert.equal(/transition:\s*width\b/.test(navigationCss), false, 'navigation.css must not animate width');

  const tradingParityCss = readSrc('tradingParity.css');
  assert.equal(/\.rivenTabs[^{]*\{[^}]*display:\s*none/.test(tradingParityCss), false, 'rivenTabs must not be hidden');
  assert.equal(/\.rivenContractTabs[^{]*\{[^}]*display:\s*none/.test(tradingParityCss), false, 'rivenContractTabs must not be hidden');
});

test('G0.2 universal useFocusTrap and G0.5 notification dedupe/persistence invariants hold in source', () => {
  const modalFiles = [
    'ArbitrationReport.tsx',
    'ArbitrationRuns.tsx',
    'Arbitrations.tsx',
    'ArchonShards.tsx',
    'ChangelogModal.tsx',
    'LocalGuide.tsx',
    'loadout/LoadoutEquipmentModal.tsx',
    'loadout/LoadoutSavedDrawer.tsx',
    'RelicOverview.tsx',
    'ResourceCrafting.tsx',
    'ResourceMining.tsx',
    'ResourceSources.tsx',
    'Settings.tsx',
    'Help.tsx',
    'RivenMarket.tsx',
    'ShortcutsModal.tsx',
  ];
  for (const file of modalFiles) {
    const src = readSrc(file);
    assert.ok(
      /useFocusTrap\(/.test(src) || /['"]Tab['"]/.test(src),
      `${file} must wire useFocusTrap or a Tab focus trap`,
    );
  }

  const worldProvider = readSrc('WorldProvider.tsx');
  assert.match(worldProvider, /ordisFloat/);
  assert.match(worldProvider, /todoHud/);
  assert.match(worldProvider, /arbitrationLive/);

  const notifCenter = readSrc('NotificationCenter.tsx');
  assert.match(notifCenter, /tennoledger\.notifications\.inbox\.v1/);
  assert.match(notifCenter, /tennoledger-world-notice-open/);

  const worldRail = readSrc('WorldRail.tsx');
  assert.equal(worldRail.includes('railHistoryToggle'), false, 'WorldRail must not render duplicate bell button');
});
