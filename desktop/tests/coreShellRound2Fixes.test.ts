import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { createAppToastStore } from '../src/appToast.ts';
import { mergeNotificationInbox } from '../src/notificationCenterModel.ts';
import {
  PALETTE_PAGES,
  queryCommandPalette,
  resolveRecentAliasId,
} from '../src/commandPaletteModel.ts';
import { navigationChildren } from '../src/navigationModel.ts';
import { createEscapeStack } from '../src/escapeStack.ts';
import { contrastRatio, themePresetMeta, themePresets } from '../src/themeModel.ts';
import { followWarframeLanguage, languagePreference } from '../src/languageModel.ts';
import { builtinLanguages, languageKey, packsKey, readLanguagePacks } from '../src/settingsModel.ts';

const SRC_DIR = path.resolve(new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PUBLIC_DIR = path.resolve(new URL('../public', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const readSrc = (rel: string) => fs.readFileSync(path.join(SRC_DIR, rel), 'utf8');

function collectCssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectCssFiles(full));
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out;
}

test('R2-CORE-01: main.tsx clears navigationRequest on sub-view change and plain page navigation', () => {
  const mainTsx = readSrc('main.tsx');
  assert.match(mainTsx, /clearNavigationRequest\('resources'\)/);
  assert.match(mainTsx, /clearNavigationRequest\('planner'\)/);
  assert.match(mainTsx, /clearNavigationRequest\('rivens'\)/);
  assert.match(mainTsx, /setNavigationRequest\(undefined\)/);
});

test('R2-CORE-02: mergeNotificationInbox and appToastStore preserve world deliveryError warning tone', () => {
  const t0 = Date.parse('2026-12-09T02:00:00.000Z');
  const merged = mergeNotificationInbox({
    persisted: [],
    worldNotices: [
      {
        id: 'arb-42',
        kind: 'arbitration',
        title: 'Arbitration alert',
        body: 'Infested Salvage · Oestrus',
        createdAt: '2026-12-09T02:00:00.000Z',
        deliveryError: 'Discord webhook HTTP 404',
      },
    ],
    liveHistory: [
      {
        id: 'world:arb-42',
        tone: 'info',
        title: 'Arbitration alert',
        message: 'Infested Salvage · Oestrus',
        count: 1,
        createdAt: t0,
        updatedAt: t0,
        read: false,
        source: 'world',
        meta: 'arbitration',
      },
    ],
    readIds: new Set(),
    dismissedIds: new Set(),
    readBefore: 0,
    clearedBefore: 0,
    sessionStartedAt: t0 - 10_000,
    now: t0 + 5_000,
    en: true,
  });

  const item = merged.find((x) => x.id === 'world:arb-42');
  assert.ok(item);
  assert.equal(item.tone, 'warning');
  assert.equal(item.hint, 'Discord webhook HTTP 404');
  assert.equal(merged.filter((x) => x.tone === 'error' || x.tone === 'warning').length, 1);

  const store = createAppToastStore({ now: () => t0 });
  store.recordHistory({
    id: 'world:arb-42',
    tone: 'info',
    title: 'Arbitration alert',
    message: 'Infested Salvage · Oestrus',
    source: 'world',
    meta: 'arbitration',
    createdAt: t0,
    read: false,
  });
  assert.equal(store.getHistory()[0].tone, 'info');

  store.recordHistory({
    id: 'world:arb-42',
    tone: 'warning',
    title: 'Arbitration alert',
    message: 'Infested Salvage · Oestrus',
    source: 'world',
    meta: 'arbitration',
    createdAt: t0,
    read: false,
  });
  assert.equal(store.getHistory().length, 1);
  assert.equal(store.getHistory()[0].tone, 'warning');

  const worldProvider = readSrc('WorldProvider.tsx');
  assert.match(worldProvider, /world-notification-update[\s\S]*appToastStore\.recordHistory/);
});

test('R2-CORE-03 & R2-CORE-04: Light Theme navFlyout, shell chrome, modals, toasts, PerfHUD & semantic tokens meet WCAG AA', () => {
  const navCss = readSrc('navigation.css');
  const themeCss = readSrc('theme.css');
  const windowShellCss = readSrc('windowShell.css');
  const settingsCss = readSrc('settings.css');
  const helpCss = readSrc('help.css');
  const changelogCss = readSrc('changelogModal.css');
  const appToastCss = readSrc('appToast.css');
  const perfHudCss = readSrc('perfMonitor.css');

  // R2-CORE-03: portaled navFlyout + active sidebar subtitle
  assert.match(navCss, /\.navFlyout button\[aria-current=page\][^}]*color:var\(--color-navigation-active,var\(--color-text-bg\)\)/);
  assert.match(navCss, /\.app aside\.navigationV3 button\.navItem\.active \.navigationLabel small\{/);
  assert.match(themeCss, /\.navFlyout button:not\(\[aria-current=page\]\) \.navMask\{background:var\(--color-icons\)\}/);
  assert.match(themeCss, /\.navFlyout button\[aria-current=page\] \.navMask\{background:var\(--color-icons-bg\)\}/);

  // R2-CORE-04: zero undefined --color-bg-0 anywhere
  const allCss = collectCssFiles(SRC_DIR)
    .map((f) => fs.readFileSync(f, 'utf8'))
    .join('\n');
  assert.equal(allCss.includes('--color-bg-0'), false, 'No CSS file may reference undefined --color-bg-0');
  assert.doesNotMatch(windowShellCss, /color:#dedede/);
  assert.match(windowShellCss, /\.windowCloseConfirm \.windowCloseActions button\{[^}]*color:var\(--color-text-bg,#fff\)/);
  assert.match(settingsCss, /input\[type=checkbox\]\[role=switch\]:checked:before\{background:var\(--color-text-bg,#fff\)/);
  assert.doesNotMatch(helpCss, /background:\s*#30281e/);
  assert.match(helpCss, /\.aboutTab \.buttonUpdate\{[^}]*color:var\(--color-text-bg,#fff\)/);
  assert.match(helpCss, /\.welcomeTour \.welcomePrimary\s*\{[^}]*color:\s*var\(--color-text-bg,\s*#fff\)/);
  assert.match(helpCss, /\.connectionHelpFooter button\s*\{[^}]*color:\s*var\(--color-text-bg,\s*#fff\)/);
  assert.match(helpCss, /\.aboutMainLinkItemImage:is\(\.wiki,\.faq,\.discord\)\{filter:invert\(1\)/);
  assert.match(changelogCss, /\.changelogModalDone\s*\{[^}]*color:\s*var\(--color-text-bg,\s*#fff\)/);
  assert.match(appToastCss, /\.appToast-success\s*\{\s*--toast-accent:\s*var\(--ui-success/);
  assert.match(appToastCss, /\.notifCenterTabs button\[aria-selected='true'\]\s*\{[^}]*color:\s*var\(--color-text-bg,\s*#fff\)/);
  assert.match(perfHudCss, /\.perfMonitorBadge\.is-good\s*\{[^}]*color:\s*var\(--ui-success/);

  // Verify light-theme tokens against all 3 built-in Light Themes
  const lightPresets = themePresets.filter((p) => themePresetMeta[p.id]?.category === 'light');
  assert.equal(lightPresets.length, 3);
  const lightInks = ['#0f663e', '#7d4a00', '#a61c2e', '#154b8f', '#532688'];
  for (const preset of lightPresets) {
    const c = preset.palette;
    assert.ok(contrastRatio(c['color-navigation-active'], c['color-tab']) >= 4.5, `${preset.id} flyout active text`);
    assert.ok(contrastRatio(c['color-icons'], c['color-card-active']) >= 3.0, `${preset.id} flyout inactive icon`);
    assert.ok(contrastRatio(c['color-text-bg'], c['color-tab-active']) >= 4.5, `${preset.id} close minimize button`);
    assert.ok(contrastRatio(c['color-text-bg'], '#6e242c') >= 4.5, `${preset.id} close quit button`);
    assert.ok(contrastRatio(c['color-text'], c['color-bg-2']) >= 4.5, `${preset.id} titlebar hover`);
    for (const ink of lightInks) {
      for (const slot of ['color-bg-1', 'color-bg-2', 'color-bg-3', 'color-card', 'color-card-active'] as const) {
        assert.ok(contrastRatio(ink, c[slot]) >= 4.5, `${preset.id} ${ink} on ${slot}`);
      }
    }
  }
});

test('R2-CORE-05: i18n.ts refreshes packs in currentLanguagePreference and syncs newly imported packs across windows', async () => {
  const storage = new Map<string, string>();
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  let currentLng = 'en';
  const bundles = new Map<string, Record<string, string>>();

  const source = readSrc('i18n.ts');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText;

  const exportsObj: Record<string, unknown> = {};
  const fakeWindow = {
    addEventListener: (name: string, fn: (e: unknown) => void) => {
      const list = listeners.get(name) ?? [];
      list.push(fn);
      listeners.set(name, list);
    },
    removeEventListener: () => {},
  };
  const fakeDocument = { documentElement: { lang: 'en' } };
  const fakeI18n = {
    get language() {
      return currentLng;
    },
    get resolvedLanguage() {
      return currentLng;
    },
    use() {
      return this;
    },
    async init(opts: { lng: string; resources: Record<string, { translation: Record<string, string> }> }) {
      currentLng = opts.lng;
      for (const [k, v] of Object.entries(opts.resources)) bundles.set(k, v.translation);
    },
    addResourceBundle(lng: string, _ns: string, res: Record<string, string>) {
      bundles.set(lng, res);
    },
    hasResourceBundle(lng: string) {
      return bundles.has(lng);
    },
    async changeLanguage(lng: string) {
      currentLng = lng;
    },
  };

  vm.runInNewContext(transpiled, {
    exports: exportsObj,
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    },
    window: fakeWindow,
    document: fakeDocument,
    require: (name: string) => {
      if (name === '@tauri-apps/api/core') return { invoke: async () => 'en', isTauri: () => false };
      if (name === '@tauri-apps/api/event') return { emit: async () => {}, listen: async () => () => {} };
      if (name === './api.ts') return { registerUiLangResolver: () => {} };
      if (name === './backendErrorModel.ts') return { localizeBackendError: (e: unknown) => String(e) };
      if (name === './tauriCoreLocalized.ts') return { registerTauriCoreLangResolver: () => {} };
      if (name === './languageModel') return { languagePreference, launcherUiLanguage: () => 'en', followWarframeLanguage };
      if (name === './settingsModel') return { readLanguagePacks, builtinLanguages, packsKey, languageKey };
      if (name === 'i18next') return { __esModule: true, default: fakeI18n };
      if (name === 'react-i18next') return { initReactI18next: {} };
      throw new Error(`Unexpected require: ${name}`);
    },
  });

  await (exportsObj.i18nReady as Promise<void>);

  // Verify zh/en key parity and non-empty values
  const zh = exportsObj.zh as Record<string, string>;
  const en = exportsObj.en as Record<string, string>;
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const key of Object.keys(zh)) {
    assert.ok(zh[key].trim().length > 0, `zh.${key} must be non-empty`);
    assert.ok(en[key].trim().length > 0, `en.${key} must be non-empty`);
  }

  // Window A imports custom pack 'fr' and selects it after Window B booted
  const frPack = { schemaVersion: 1, id: 'fr', name: 'Français', messages: { settings: 'Paramètres' } };
  storage.set(packsKey, JSON.stringify([frPack]));
  storage.set(languageKey, 'fr');

  const currentPref = (exportsObj.currentLanguagePreference as () => string)();
  assert.equal(currentPref, 'fr', 'currentLanguagePreference must reload packs before validating');

  for (const fn of listeners.get('storage') ?? []) {
    fn({ key: languageKey });
  }
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(currentLng, 'fr', 'storage sync must switch subwindow to newly imported pack');
  assert.equal(fakeDocument.documentElement.lang, 'fr');
});

test('R2-CORE-06: main.tsx eliminates StrictMode updater side effects, WorldRail stale viewsRef, and statsTabEnabled bypass', () => {
  const mainTsx = readSrc('main.tsx');
  assert.doesNotMatch(mainTsx, /setCurrentPage\(curr=>\{/);
  assert.doesNotMatch(mainTsx, /if\(target==='arbitrations'\)setArbitrationView\('schedule'\);setPage\(target\);/);
  assert.match(mainTsx, /handleRailNavigate=useCallback/);
  assert.match(mainTsx, /if\(!appPreferences\.statsTabEnabled&&page==='overview'\)navigateTo\(\{page:'foundry'\}\)/);
});

test('R2-CORE-08: APP_OPEN_ITEM_DETAIL_EVENT uses two-pass exact match before substring fallback', () => {
  const mainTsx = readSrc('main.tsx');
  assert.match(
    mainTsx,
    /\?\?\(query\?catalog\.find\(it=>it\.name\.trim\(\)\.toLowerCase\(\)===query\|\|it\.zh\.trim\(\)\.toLowerCase\(\)===query\):undefined\)\s*\?\?\(query\?catalog\.find\(it=>it\.name\.toLowerCase\(\)\.includes\(query\)\|\|it\.zh\.toLowerCase\(\)\.includes\(query\)\):undefined\)/,
  );

  const raw = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'catalog.json'), 'utf8'));
  const catalog: Array<{ id: string; name: string; zh: string }> = Array.isArray(raw) ? raw : raw.items;
  const resolveByQuery = (query: string) => {
    const q = query.trim().toLowerCase();
    return (
      catalog.find((it) => it.name.trim().toLowerCase() === q || it.zh.trim().toLowerCase() === q) ??
      catalog.find((it) => it.name.toLowerCase().includes(q) || it.zh.toLowerCase().includes(q))
    );
  };
  for (const exactName of ['Hema', 'Ogris', 'Paris', 'Flow', 'Continuity', 'Reeking Puffball']) {
    assert.equal(resolveByQuery(exactName)?.name.trim(), exactName);
  }
  let collisions = 0;
  for (const item of catalog) {
    const q = item.name.trim().toLowerCase();
    if (!q) continue;
    const hit = resolveByQuery(q);
    if (hit && hit.name.trim().toLowerCase() !== q) collisions++;
  }
  assert.equal(collisions, 0, 'Exact catalog item names must have zero collisions');
});

test('R2-CORE-09: NotificationPreferences timerLeadMinutes commits on blur/Enter without disabling mid-entry', () => {
  const src = readSrc('NotificationPreferences.tsx');
  assert.match(src, /onChange=\{e=>\{const raw=e\.target\.value;setLeadMinutesDraft\(raw\);\}\}/);
  assert.match(src, /onBlur=\{\(\)=>commitLeadMinutes\(leadMinutesDraft\)\}/);
  assert.match(src, /onKeyDown=\{e=>\{if\(e\.key==='Enter'\)/);
  assert.match(src, /disabled=\{leadInputDisabled\}/);
});

test('R2-CORE-10: escapeStack exposes topTag and main.tsx / ShortcutsModal guard shortcuts behind active modals', () => {
  const stack = createEscapeStack();
  assert.equal(stack.topTag(), undefined);
  const popPalette = stack.push(() => true, 'command-palette');
  assert.equal(stack.topTag(), 'command-palette');
  const popConfirm = stack.push(() => true);
  assert.equal(stack.topTag(), undefined);
  assert.equal(stack.size(), 2);
  popConfirm();
  assert.equal(stack.topTag(), 'command-palette');
  popPalette();
  assert.equal(stack.size(), 0);

  const mainTsx = readSrc('main.tsx');
  assert.match(mainTsx, /openSettingsAt=useCallback\(\(tab='general'\)=>\{setPaletteOpen\(false\);setShortcutsOpen\(false\);/);
  const modalGuardIdx = mainTsx.indexOf('if(modalActive)return;');
  const ctrlShiftAIdx = mainTsx.indexOf("mod&&event.shiftKey&&lower==='a'");
  const altArrowIdx = mainTsx.indexOf("event.key==='ArrowLeft'||event.key==='ArrowRight'");
  assert.ok(modalGuardIdx > 0 && ctrlShiftAIdx > modalGuardIdx && altArrowIdx > modalGuardIdx);
  assert.match(mainTsx, /const onMouseUp=\(event:MouseEvent\)=>\{\r?\n\s*if\(paletteOpen\|\|settingsOpen\|\|shortcutsOpen\|\|paletteDetail\|\|hasEscapeHandlers\(\)\)return;/);

  const shortcutsTsx = readSrc('ShortcutsModal.tsx');
  assert.match(shortcutsTsx, /useEscapeHandler\(open, onClose, 'shortcuts-modal'\)/);
  assert.match(shortcutsTsx, /topEscapeTag\(\) !== 'shortcuts-modal'/);
});

test('R2-CORE-11: CommandPalette resolves alias recents cleanly without duplicate headers and includes planner/farm-routes', () => {
  assert.equal(resolveRecentAliasId('page:rivens-unveiled'), 'page:rivens');
  assert.equal(resolveRecentAliasId('page:analytics-personal'), 'page:analytics');
  assert.equal(resolveRecentAliasId('page:arbitrations-schedule'), 'page:arbitrations');
  assert.equal(resolveRecentAliasId('page:bounties-active'), 'page:bounties');

  const recentIds = ['page:rivens-unveiled', 'page:foundry'];
  const entries = queryCommandPalette('', [], { statsTabEnabled: true, recentIds });
  assert.equal(entries[0].id, 'page:rivens');
  assert.equal(entries[1].id, 'page:foundry');

  const allowed = new Set(recentIds.map(resolveRecentAliasId));
  const leading = new Set<string>();
  for (const entry of entries) {
    if (allowed.has(entry.id) && leading.size < 6) leading.add(entry.id);
    else break;
  }
  assert.equal(leading.size, 2);

  const headers: string[] = [];
  let prev: string | null = null;
  for (const entry of entries) {
    const sec = leading.has(entry.id) ? 'recent' : entry.kind;
    if (sec !== prev) {
      headers.push(sec);
      prev = sec;
    }
  }
  assert.deepEqual(headers, ['recent', 'action', 'page']);

  // Every navigationChildren sub-view must have a corresponding PALETTE_PAGES entry
  for (const [page, children] of Object.entries(navigationChildren)) {
    for (const child of children) {
      const found = PALETTE_PAGES.some(
        (entry) => entry.target.page === page && entry.target.view === child.detail.view,
      );
      assert.ok(found, `PALETTE_PAGES missing ${page}/${child.detail.view}`);
    }
  }

  const paletteTsx = readSrc('CommandPalette.tsx');
  assert.match(paletteTsx, /new Set\(recentIds\.map\(resolveRecentAliasId\)\)/);
});

test('R2-CORE-12: useAppPreferences commits every FIFO-resolved write even if a later queued write fails', () => {
  const hookTs = readSrc('useAppPreferences.ts');
  assert.doesNotMatch(hookTs, /if\(current!==revision\)return;/);
  assert.match(hookTs, /const saved=await save;\r?\n\s*writeStorage\(saved\);\r?\n\s*nativeRead=Promise\.resolve\(saved\);/);
});

test('R2-CORE-13: AccountProfiles uses settingGroup and style.css defines base role="switch" capsule toggle', () => {
  const acctTsx = readSrc('AccountProfiles.tsx');
  assert.doesNotMatch(acctTsx, /className="settingsGroup"/);
  assert.match(acctTsx, /className="settingGroup"/);

  const styleCss = readSrc('style.css');
  assert.match(styleCss, /:where\(input\[type="checkbox"\]\[role="switch"\]\)\{/);
  assert.match(styleCss, /:where\(input\[type="checkbox"\]\[role="switch"\]\):checked::before\{background:var\(--color-text-bg,#fff\)/);
});

test('R2-UI-03, R2-UI-05, R2-UI-08 & R2-RELIC-09: Light Theme overrides, fissure icon & 3D Star Chart exemption, WorldRail tab clearance, and GameOverlay MotionProvider', () => {
  const themeCss = readSrc('theme.css');
  const rivenCss = readSrc('riven.css');
  const strictParityCss = readSrc('strictParity.css');
  const mainTsx = readSrc('main.tsx');

  // R2-UI-03 cross-surface Light Theme coverage
  assert.doesNotMatch(rivenCss, /\.rivenPage\{color:#f1f0f9\}/);
  assert.match(rivenCss, /html\[data-theme-scheme=light\] \.rivenPage \.rivenTitle/);
  assert.match(themeCss, /html\[data-custom-theme=true\] :is\(\.plannerTabs,\.resourceViews,\.shardNavigation,\.rivenTabs\) button:is\(\[aria-selected=true\],\[aria-pressed=true\],\.active,\.selected\)\{background-color:transparent;color:var\(--color-text-bg\)\}/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.resourceViewPill\{background:var\(--color-tab-active\);border-color:var\(--color-tab-hover\)\}/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] :is\([^\r\n]*\.plannerTabs button\[aria-selected=true\][^\r\n]*\.resourceViews button\[aria-pressed=true\][^\r\n]*\.shardNavigation button\[aria-pressed=true\][^\r\n]*\.rivenTabs button:is\(\.active,\[aria-selected=true\],\[aria-pressed=true\]\)[^\r\n]*\) img:is\(\[src\*="\/reference\/ui\/"\],\[src\*="\/reference\/bounties\/"\]\)\{filter:none\}/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.windowContent \.navigationV3 \.accountCard\.cached/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.worldPanel \.worldMission\{/);
  assert.match(themeCss, /\.worldTabs small\{color:var\(--color-text-bg,#fff\)/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.tradeFinishPanel>section,html\[data-theme-scheme=light\] \.marketQADialog/);
  assert.match(themeCss, /html\[data-custom-theme=true\] \.windowContent \.app main\.arbitrationsPage/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] :is\(\.modPlanOwnership\.offline,\.modPlanSourceHint\.acq-enemy-activity\)/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.fwWorkspace\.is-workflow \.fwSearchInput/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.bountyTierStanding/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.inventorySaleChoices button\[aria-pressed=true\]/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] \.app \.analyticsWorkspace/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] :is\(\.masteryOwned,\.masteryReadyBadge,\.stepStatus\.banked\)/);

  // R2-UI-05 fissure.webp inversion + 3D Star Chart dark-space exemption
  assert.match(themeCss, /\[src\$="\/reference\/ui\/fissure\.webp"\]/);
  assert.match(themeCss, /html\[data-custom-theme=true\] :is\(\.scFullBleed,\.scStage,\.sc3dViewport\) svg\{color:inherit\}/);
  assert.match(themeCss, /html\[data-theme-scheme=light\] :is\(\.scFullBleed,\.scStage,\.sc3dViewport\) img\{filter:none\}/);

  // R2-UI-08 WorldRail tab clearance
  assert.match(strictParityCss, /\.unifiedWorldRail \.collectionTradeTabs\{display:grid;grid-template-columns:minmax\(0,1\.2fr\) minmax\(0,\.95fr\) minmax\(0,1\.15fr\)/);
  assert.match(strictParityCss, /\.unifiedWorldRail:not\(\.is-collapsed\) \.collectionTradeTabs\{padding-right:38px\}/);

  // R2-RELIC-09 GameOverlay is wrapped inside root <MotionProvider>{rootNode}</MotionProvider>
  assert.match(mainTsx, /<MotionProvider>\{rootNode\}<\/MotionProvider>/);
});
