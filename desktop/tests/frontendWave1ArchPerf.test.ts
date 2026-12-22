import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import { useVirtualizer } from '@tanstack/react-virtual';
import * as arbitrationRunModel from '../src/arbitrationRunModel.ts';
import * as accountScopeModel from '../src/accountScopeModel.ts';
import * as itemNames from '../src/itemNames.ts';
import * as resourceDemand from '../src/resourceDemand.ts';
import * as resourceInventoryNeed from '../src/resourceInventoryNeed.ts';
import * as resourceUsageModel from '../src/resourceUsageModel.ts';
import * as baroDucatsModel from '../src/baroDucatsModel.ts';
import * as searchText from '../src/searchText.ts';
import {
  getLocalVoiceTelemetry,
  publishLocalVoiceTelemetry,
  subscribeLocalVoiceLevel,
  type LocalVoiceTelemetry,
} from '../src/ordisVoiceTelemetry.ts';
import {
  getLocalVoiceTelemetry as getRuntimeVoiceTelemetry,
  subscribeLocalVoiceLevel as subscribeRuntimeVoiceLevel,
} from '../src/ordisVoiceRuntime.ts';
import * as assistantKeyProfiles from '../src/assistantKeyProfiles.ts';
import * as assistantRuntime from '../src/assistantRuntime.ts';

function readSrc(rel: string): string {
  return fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
}

function loadTsModule(
  relativePath: string,
  mocks: Record<string, unknown>,
  globals: Record<string, unknown> = {},
): Record<string, any> {
  const source = fs
    .readFileSync(new URL(relativePath, import.meta.url), 'utf8')
    .replace(/\bimport\.meta\.env\.DEV\b/g, 'false');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(transpiled, {
    exports,
    URL,
    URLSearchParams,
    Event,
    CustomEvent,
    AbortController,
    console,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    ...globals,
    require: (name: string) => {
      if (name === 'react') return mocks.react ?? React;
      if (name === 'react/jsx-runtime') return jsx;
      if (name.endsWith('.css')) return {};
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (name.endsWith('.png')) return { __esModule: true, default: name };
      throw new Error(`Unexpected require in ${relativePath}: ${name}`);
    },
  });
  return exports;
}

function createStatefulHookHarness() {
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const effectSlots: Array<{ deps?: unknown[]; cleanup?: () => void }> = [];
  let stateIdx = 0;
  let refIdx = 0;
  let effectIdx = 0;

  const reactMock = {
    useState<T>(init: T | (() => T)) {
      const idx = stateIdx++;
      if (idx >= states.length) {
        states.push(typeof init === 'function' ? (init as () => T)() : init);
      }
      const setter = (next: T | ((prev: T) => T)) => {
        states[idx] =
          typeof next === 'function'
            ? (next as (prev: T) => T)(states[idx] as T)
            : next;
      };
      return [states[idx] as T, setter] as const;
    },
    useRef<T>(init: T) {
      const idx = refIdx++;
      if (idx >= refs.length) {
        refs.push({ current: init });
      }
      return refs[idx] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T) {
      return fn;
    },
    useMemo<T>(fn: () => T) {
      return fn();
    },
    useSyncExternalStore<T>(
      subscribe: (onStoreChange: () => void) => () => void,
      getSnapshot: () => T,
    ) {
      const idx = effectIdx++;
      if (!effectSlots[idx]) {
        const unsub = subscribe(() => {});
        effectSlots[idx] = { cleanup: unsub };
      }
      return getSnapshot();
    },
    useEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const idx = effectIdx++;
      const prev = effectSlots[idx];
      const changed =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => !Object.is(d, prev.deps![i]));
      if (changed) {
        prev?.cleanup?.();
        const cleanup = fn();
        effectSlots[idx] = {
          deps: deps ? [...deps] : undefined,
          cleanup: typeof cleanup === 'function' ? cleanup : undefined,
        };
      }
    },
    useLayoutEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const idx = effectIdx++;
      const prev = effectSlots[idx];
      const changed =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => !Object.is(d, prev.deps![i]));
      if (changed) {
        prev?.cleanup?.();
        const cleanup = fn();
        effectSlots[idx] = {
          deps: deps ? [...deps] : undefined,
          cleanup: typeof cleanup === 'function' ? cleanup : undefined,
        };
      }
    },
  };

  return {
    reactMock,
    render<T>(fn: () => T): T {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      return fn();
    },
    unmount() {
      for (const slot of effectSlots.splice(0)) {
        slot?.cleanup?.();
      }
    },
  };
}

test('RFC-FE-1: leaf telemetry and key-profile modules sever startup coupling and preserve re-exports', () => {
  // Telemetry leaf store shared by OrdisRiveAvatar and re-exported from ordisVoiceRuntime.
  assert.equal(getRuntimeVoiceTelemetry, getLocalVoiceTelemetry);
  assert.equal(subscribeRuntimeVoiceLevel, subscribeLocalVoiceLevel);

  const seen: LocalVoiceTelemetry[] = [];
  const off = subscribeLocalVoiceLevel(t => seen.push({ ...t }));
  const offBroken = subscribeLocalVoiceLevel(() => {
    throw new Error('subscriber failure must be isolated');
  });
  publishLocalVoiceTelemetry({ speaking: true, voiceLevel: 0.75, glitchVoice: true });
  assert.equal(getLocalVoiceTelemetry().speaking, true);
  assert.equal(getLocalVoiceTelemetry().voiceLevel, 0.75);
  assert.equal(seen.at(-1)?.glitchVoice, true);
  publishLocalVoiceTelemetry({ speaking: false, voiceLevel: 0, glitchVoice: false });
  off();
  offBroken();

  // Key-profile CRUD leaf re-exported from assistantRuntime.
  for (const key of [
    'saveAssistantApiKey',
    'hasSavedAssistantApiKey',
    'clearAssistantApiKey',
    'saveAssistantProfileKey',
    'clearAssistantProfileKey',
    'listSavedAssistantKeyProfiles',
    'listEnvAssistantKeyProfiles',
    'migrateLegacyAssistantKey',
  ] as const) {
    assert.equal((assistantRuntime as Record<string, unknown>)[key], (assistantKeyProfiles as Record<string, unknown>)[key]);
  }

  // Static import decoupling invariants.
  const riveAvatarSrc = readSrc('OrdisRiveAvatar.tsx');
  assert.match(riveAvatarSrc, /from\s+['"]\.\/ordisVoiceTelemetry['"]/);
  assert.doesNotMatch(riveAvatarSrc, /from\s+['"]\.\/ordisVoiceRuntime['"]/);

  const voiceRuntimeSrc = readSrc('ordisVoiceRuntime.ts');
  assert.match(voiceRuntimeSrc, /from\s+['"]\.\/assistantKeyProfiles\.ts['"]/);
  assert.doesNotMatch(voiceRuntimeSrc, /from\s+['"]\.\/assistantRuntime/);

  const monologueSrc = readSrc('ordisInnerMonologueRuntime.ts');
  assert.doesNotMatch(monologueSrc, /import\s+\{[^}]*\}\s+from\s+['"]ai['"]/);
  assert.doesNotMatch(monologueSrc, /import\s+\{[^}]*\}\s+from\s+['"]\.\/assistantClient/);
  assert.match(monologueSrc, /import\(\s*['"]\.\/assistantClient\.ts['"]\s*\)/);
  assert.match(monologueSrc, /import\(\s*['"]ai['"]\s*\)/);
  assert.match(monologueSrc, /await\s+clientMod\.createLanguageModel\(/);

  const reactionSettingsSrc = readSrc('OrdisReactionSettings.tsx');
  assert.doesNotMatch(reactionSettingsSrc, /from\s+['"]\.\/assistantClient['"]/);
  assert.doesNotMatch(reactionSettingsSrc, /from\s+['"]\.\/assistantRuntime['"]/);
  assert.match(reactionSettingsSrc, /await\s+import\(\s*['"]\.\/assistantClient['"]\s*\)/);

  const choreoSettingsSrc = readSrc('OrdisChoreographySettings.tsx');
  assert.doesNotMatch(choreoSettingsSrc, /from\s+['"]\.\/assistantClient['"]/);
  assert.doesNotMatch(choreoSettingsSrc, /from\s+['"]\.\/assistantRuntime['"]/);
  assert.match(choreoSettingsSrc, /await\s+import\(\s*['"]\.\/assistantClient['"]\s*\)/);

  const viteConfigSrc = fs.readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
  for (const chunk of ['ai-provider', 'ai-core', 'zod', 'markdown', 'icons', 'dnd-kit', 'virtual', 'ai-sdk-']) {
    assert.ok(viteConfigSrc.includes(chunk), `vite.config.ts must define manual chunk '${chunk}'`);
  }
  assert.match(viteConfigSrc, /if \(pkg === 'provider' \|\| pkg === 'provider-utils'\) return 'ai-provider'/);
});

test('RFC-FE-1: OrdisAvatar isolates lazy OrdisRiveAvatar chunk rejections behind OrdisRiveLazyBoundary', () => {
  const harness = createStatefulHookHarness();
  const reactStub = {
    ...React,
    useState: harness.reactMock.useState,
  };
  const mod = loadTsModule('../src/OrdisAvatar.tsx', {
    react: reactStub,
    './assets/cephalon-daklo-preview.png': { __esModule: true, default: '/mock/daklo.png' },
    './assets/ordis-cephalon-preview.png': { __esModule: true, default: '/mock/cephalon.png' },
    './assets/ordis-sentinel-preview.png': { __esModule: true, default: '/mock/sentinel.png' },
    './companionPetRegistryModel': {
      getCompanionPetSpec: (appearance: string) => ({
        id: appearance,
        rive: { assetKey: appearance === 'daklo' ? 'cephalon-daklo' : 'ordis-sentinel' },
      }),
    },
    './ordisModel': {
      DEFAULT_ORDIS_APPEARANCE: 'sentinel',
      ZERO_ORDIS_DRAG_INERTIA: { dx: 0, dy: 0, rotDeg: 0 },
    },
  });

  const OrdisAvatar = mod.default;
  const rootEl = harness.render(() =>
    OrdisAvatar({ size: 64, mood: 'idle', appearance: 'sentinel', useRive: true }),
  );
  const children = React.Children.toArray(rootEl.props.children) as React.ReactElement<any>[];
  const boundaryEl = children.find(
    el => typeof el?.type === 'function' && typeof (el.type as any).getDerivedStateFromError === 'function',
  );
  assert.ok(boundaryEl, 'Expected ErrorBoundary wrapping lazy OrdisRiveAvatar Suspense tree');
  assert.equal(boundaryEl.key, '.$sentinel');
  assert.equal(boundaryEl.props.fallback?.props?.className, 'ordisAvatarStaticImg');

  // Simulate lazy chunk rejection handled by OrdisRiveLazyBoundary.
  const BoundaryClass = boundaryEl.type as new (props: any) => any;
  const instance = new BoundaryClass(boundaryEl.props);
  const nextState = (BoundaryClass as any).getDerivedStateFromError(new Error('ChunkLoadError'));
  instance.state = { ...instance.state, ...nextState };
  instance.componentDidCatch();
  const renderedFallback = instance.render();
  assert.equal(renderedFallback.props.className, 'ordisAvatarStaticImg');

  // Subsequent render for the failed pet falls back directly to staticPreview without mounting Rive,
  // while switching to a different pet still gets a fresh boundary keyed by pet id.
  const afterFailSentinel = harness.render(() =>
    OrdisAvatar({ size: 64, mood: 'idle', appearance: 'sentinel', useRive: true }),
  );
  const sentinelKids = React.Children.toArray(afterFailSentinel.props.children) as React.ReactElement<any>[];
  assert.equal(
    sentinelKids.some(el => typeof el?.type === 'function' && typeof (el.type as any).getDerivedStateFromError === 'function'),
    false,
    'Failed sentinel pet must render staticPreview directly without re-entering Rive',
  );

  const afterFailDaklo = harness.render(() =>
    OrdisAvatar({ size: 64, mood: 'idle', appearance: 'daklo', useRive: true }),
  );
  const dakloKids = React.Children.toArray(afterFailDaklo.props.children) as React.ReactElement<any>[];
  const dakloBoundary = dakloKids.find(
    el => typeof el?.type === 'function' && typeof (el.type as any).getDerivedStateFromError === 'function',
  );
  assert.ok(dakloBoundary, 'Other pet must remain eligible for lazy Rive after one pet fails');
  assert.equal(dakloBoundary.key, '.$daklo');
  harness.unmount();
});

test('RFC-FE-3: Resources virtualizes 503 cards (<60 DOM nodes) and uses compositor scaleX progress bars', () => {
  const items = Array.from({ length: 503 }, (_, idx) => ({
    id: `/Lotus/Types/Items/MiscItems/Res${idx}`,
    name: `Resource ${idx}`,
    zh: `资源 ${idx}`,
    category: 'resource',
    image: '',
    imageUrl: '',
  }));
  const ids = items.map(it => it.id);
  const demandCatalog = {
    ids,
    resourceIds: ids,
    blueprintIds: [],
    goalIds: ['/Lotus/Goal/Alpha'],
    recipes: {
      '/Lotus/Goal/Alpha': {
        output: 1,
        parts: items.slice(0, 10).map(it => ({ itemId: it.id, quantity: 100 })),
      },
    },
  };
  const snapshot = {
    capturedAt: '2026-12-06T00:00:00Z',
    complete: true,
    credits: 500_000,
    pendingRecipes: {},
    masteryAccount: { ranksComplete: true },
    counts: Object.fromEntries(items.slice(0, 10).map((it, i) => [it.id, i * 10])),
    favorites: [],
    ranks: {},
  };

  let stateIndex = 0;
  const reactStub = {
    ...React,
    useState: (init: unknown) => {
      const idx = stateIndex++;
      // State order in Resources: busy(0), demandCatalog(1), items(2), ids(3), error(4), loading(5), catalogRetry(6), search(7), selected(8), gridCols(9)
      if (idx === 1) return [demandCatalog, () => {}];
      if (idx === 2) return [items, () => {}];
      if (idx === 3) return [ids, () => {}];
      if (idx === 5) return [false, () => {}];
      const val = typeof init === 'function' ? (init as () => unknown)() : init;
      return [val, () => {}];
    },
  };

  const resourcesMod = loadTsModule('../src/Resources.tsx', {
    react: reactStub,
    '@tanstack/react-virtual': { useVirtualizer },
    'motion/react': {
      m: new Proxy(
        {},
        {
          get: (_t, tag: string) =>
            ({ children, initial: _i, animate: _a, exit: _e, transition: _tr, ...rest }: Record<string, unknown>) =>
              React.createElement(tag, rest, children as React.ReactNode),
        },
      ),
    },
    'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' } }) },
    './MotionProvider': {
      panelSwitchMotionProps: () => ({}),
      TabPill: () => React.createElement('span', { className: 'tabPill' }),
      useMotion: () => ({ reduced: false }),
    },
    './useCollectionSnapshot': {
      useCollectionSnapshot: () => snapshot,
      publishSharedCollectionSnapshot: () => {},
    },
    './useResourcePreferences': {
      useResourcePreferences: () => ({
        preferences: { view: 'inventory', inventoryFilter: 'all', inventoryOrder: 'name' },
        update: () => {},
        storageError: '',
      }),
    },
    './resourceInventoryNeed': resourceInventoryNeed,
    './accountScopeModel': accountScopeModel,
    './resourceDemand': resourceDemand,
    './itemNames': itemNames,
    './searchText': searchText,
    './resourceUsageModel': resourceUsageModel,
    './baroDucatsModel': baroDucatsModel,
    './Artwork': { __esModule: true, default: () => React.createElement('img', { alt: '' }) },
    './ItemDetails': { __esModule: true, default: () => null },
    './ArchonShards': { __esModule: true, default: () => null },
    './ResourceSources': { __esModule: true, default: () => null },
    './ResourceCrafting': { __esModule: true, default: () => null },
    './ResourceMining': { __esModule: true, default: () => null },
    '@tauri-apps/api/core': { invoke: async () => null },
    './api': { native: false },
    './ThemeSelect': { __esModule: true, default: () => React.createElement('button', { type: 'button' }, 'Sort') },
    './SearchInput': { __esModule: true, default: () => React.createElement('input', { type: 'search' }) },
  });

  assert.equal(resourcesMod.computeResourceGridColumns(400), 2);
  assert.equal(resourcesMod.computeResourceGridColumns(960), 5);
  assert.equal(resourcesMod.computeResourceGridColumns(0), 4);

  const html = renderToStaticMarkup(React.createElement(resourcesMod.default));
  const cardMatches = html.match(/class="resourceInventoryCard"/g) ?? [];
  assert.ok(cardMatches.length > 0 && cardMatches.length < 60, `Expected bounded virtualized cards (<60), got ${cardMatches.length}`);
  assert.match(html, /class="resourceVirtualGrid"/);
  assert.match(html, /transform:scaleX\(/);
  assert.doesNotMatch(html, /resourceCardBar"><i[^>]*width:/);

  const resourcesCss = readSrc('resources.css');
  assert.match(resourcesCss, /\.resourceCardBar>i\{[^}]*width:100%[^}]*transform-origin:left center[^}]*transition:transform 200ms/);
  assert.doesNotMatch(resourcesCss, /\.resourceCardBar>i\{[^}]*animation:motionProgressReveal/);
  assert.match(resourcesCss, /\.resourceScroll\{[^}]*padding:3px 6px 10px 2px/);
});

test('RFC-FE-3: Resources gates useVirtualizer by view and re-measures mounted rows on col/rows updates', () => {
  const items = Array.from({ length: 12 }, (_, idx) => ({
    id: `/Lotus/Types/Items/MiscItems/Res${idx}`,
    name: idx % 2 === 0 ? `Alpha ${idx}` : `Beta ${idx}`,
    zh: idx % 2 === 0 ? `甲 ${idx}` : `乙 ${idx}`,
    category: 'resource',
    image: '',
    imageUrl: '',
  }));
  const ids = items.map(it => it.id);
  const demandCatalog = { ids, resourceIds: ids, blueprintIds: [], goalIds: [], recipes: {} };
  const snapshot = {
    capturedAt: '2026-12-06T00:00:00Z',
    complete: true,
    credits: 100_000,
    pendingRecipes: {},
    masteryAccount: { ranksComplete: true },
    counts: {},
    favorites: [],
    ranks: {},
  };

  let currentView: 'inventory' | 'plan' = 'plan';
  let currentFilter: 'all' | 'owned' | 'missing' = 'all';
  let currentOrder: 'name' | 'quantity' | 'shortage' | 'needed' = 'name';
  let resizeCallback: (() => void) | null = null;
  let scrollWidth = 960;
  const fakeRowA = { dataset: { index: '0' } } as unknown as HTMLElement;
  const fakeRowB = { dataset: { index: '1' } } as unknown as HTMLElement;
  const fakeScrollEl = {
    get clientWidth() {
      return scrollWidth;
    },
    scrollTo: () => {},
    querySelectorAll: (sel: string) => (sel === '.resourceVirtualRow' ? [fakeRowA, fakeRowB] : []),
  };

  let measureCount = 0;
  const measuredElements: HTMLElement[] = [];
  const virtualizerCalls: Array<{ enabled?: boolean; count: number }> = [];
  const fakeVirtualizer = {
    measure: () => {
      measureCount += 1;
    },
    measureElement: (el: HTMLElement | null) => {
      if (el) measuredElements.push(el);
    },
    getTotalSize: () => 400,
    getVirtualItems: () => [{ key: 0, index: 0, start: 0 }],
  };

  const harness = createStatefulHookHarness();
  let useStateCall = 0;
  const seededState = new Map<number, unknown>([
    [1, demandCatalog],
    [2, items],
    [3, ids],
    [5, false],
  ]);
  const reactStub = {
    ...React,
    useState<T>(init: T | (() => T)) {
      const idx = useStateCall++;
      const initial = seededState.has(idx) ? (seededState.get(idx) as T) : init;
      return harness.reactMock.useState<T>(initial);
    },
    useRef<T>(init: T) {
      const ref = harness.reactMock.useRef<T>(init);
      // Scroll ref is the first useRef(null) in Resources.
      if (init === null && ref.current === null) {
        ref.current = fakeScrollEl as unknown as T;
      }
      return ref;
    },
    useMemo: harness.reactMock.useMemo,
    useCallback: harness.reactMock.useCallback,
    useEffect: harness.reactMock.useEffect,
    useLayoutEffect: harness.reactMock.useLayoutEffect,
  };

  const mod = loadTsModule(
    '../src/Resources.tsx',
    {
      react: reactStub,
      '@tanstack/react-virtual': {
        useVirtualizer: (opts: { enabled?: boolean; count: number }) => {
          virtualizerCalls.push({ enabled: opts.enabled, count: opts.count });
          return fakeVirtualizer;
        },
      },
      'motion/react': {
        m: new Proxy(
          {},
          {
            get: (_t, tag: string) =>
              ({ children, ...rest }: Record<string, unknown>) =>
                React.createElement(tag, rest, children as React.ReactNode),
          },
        ),
      },
      'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' } }) },
      './MotionProvider': {
        panelSwitchMotionProps: () => ({}),
        TabPill: () => null,
        useMotion: () => ({ reduced: false }),
      },
      './useCollectionSnapshot': {
        useCollectionSnapshot: () => snapshot,
        publishSharedCollectionSnapshot: () => {},
      },
      './useResourcePreferences': {
        useResourcePreferences: () => ({
          preferences: { view: currentView, inventoryFilter: currentFilter, inventoryOrder: currentOrder },
          update: () => {},
          storageError: '',
        }),
      },
      './resourceInventoryNeed': resourceInventoryNeed,
      './accountScopeModel': accountScopeModel,
      './resourceDemand': resourceDemand,
      './itemNames': itemNames,
      './searchText': searchText,
      './resourceUsageModel': resourceUsageModel,
      './baroDucatsModel': baroDucatsModel,
      './Artwork': { __esModule: true, default: () => null },
      './ItemDetails': { __esModule: true, default: () => null },
      './ArchonShards': { __esModule: true, default: () => null },
      './ResourceSources': { __esModule: true, default: () => null },
      './ResourceCrafting': { __esModule: true, default: () => null },
      './ResourceMining': { __esModule: true, default: () => null },
      '@tauri-apps/api/core': { invoke: async () => null },
      './api': { native: false },
      './ThemeSelect': { __esModule: true, default: () => null },
      './SearchInput': { __esModule: true, default: () => null },
    },
    {
      ResizeObserver: class {
        constructor(cb: () => void) {
          resizeCallback = cb;
        }
        observe() {}
        disconnect() {}
      },
    },
  );

  const renderResources = () => {
    useStateCall = 0;
    return harness.render(() => mod.default({}));
  };

  // 1. Off-inventory view disables virtualizer and skips row measurement.
  renderResources();
  assert.equal(virtualizerCalls.at(-1)?.enabled, false);
  assert.equal(virtualizerCalls.at(-1)?.count, 0);
  assert.equal(measureCount, 0);

  // 2. Switching to inventory enables virtualizer and measures mounted rows in useLayoutEffect.
  currentView = 'inventory';
  renderResources();
  assert.equal(virtualizerCalls.at(-1)?.enabled, true);
  assert.ok((virtualizerCalls.at(-1)?.count ?? 0) > 0);
  assert.equal(measureCount, 1);
  assert.deepEqual(measuredElements, [fakeRowA, fakeRowB]);

  // 3. Changing filter/rows (same column count) re-measures virtualizer and mounted row nodes.
  currentOrder = 'quantity';
  renderResources();
  assert.equal(measureCount, 2);
  assert.equal(measuredElements.length, 4);

  // 4. Resizing container columns triggers ResizeObserver state update and re-measures mounted rows.
  assert.ok(resizeCallback, 'ResizeObserver must attach in inventory view');
  scrollWidth = 420;
  resizeCallback!();
  renderResources();
  assert.equal(measureCount, 3);
  assert.equal(measuredElements.length, 6);

  harness.unmount();
});

test('RFC-FE-3: useCollectionSnapshot coalesces forced/event/scope loads to 1 IPC and publishSharedCollectionSnapshot triggers 0 IPCs', async () => {
  const fakeWindow = new EventTarget();
  const tauriListeners = new Map<string, Array<() => void>>();
  let invokeCount = 0;
  let pendingResolvers: Array<(v: unknown) => void> = [];
  let activeScope = 'acc-1';

  const harness = createStatefulHookHarness();
  const mod = loadTsModule(
    '../src/useCollectionSnapshot.ts',
    {
      react: harness.reactMock,
      '@tauri-apps/api/core': {
        invoke: (cmd: string) => {
          assert.equal(cmd, 'load_collection');
          invokeCount += 1;
          return new Promise(resolve => {
            pendingResolvers.push(resolve);
          });
        },
      },
      '@tauri-apps/api/event': {
        listen: async (event: string, cb: () => void) => {
          const list = tauriListeners.get(event) ?? [];
          list.push(cb);
          tauriListeners.set(event, list);
          return () => {
            tauriListeners.set(event, (tauriListeners.get(event) ?? []).filter(fn => fn !== cb));
          };
        },
      },
      './api': { native: true },
      './accountScopeModel': accountScopeModel,
      './AccountProvider': { useAccounts: () => ({ scope: activeScope }) },
    },
    { window: fakeWindow },
  );

  // Mount two subscribers sharing the store -> 1 initial load_collection IPC.
  harness.render(() => mod.useCollectionSnapshotState());
  assert.equal(invokeCount, 1);

  // Same-tick burst of force:true calls coalesces to the same in-flight IPC (still 1).
  const p1 = mod.loadSharedCollectionSnapshot({ force: true, scope: 'acc-1' });
  const p2 = mod.loadSharedCollectionSnapshot({ force: true, scope: 'acc-1' });
  assert.equal(p1, p2);
  assert.equal(invokeCount, 1);

  pendingResolvers.shift()!({
    accountScope: 'acc-1',
    capturedAt: '2026-12-06T00:00:00Z',
    complete: true,
    counts: { a: 1 },
    favorites: [],
  });
  await p1;

  // Single native collection-updated event -> exactly 1 load_collection IPC.
  for (const fn of tauriListeners.get('collection-updated') ?? []) fn();
  assert.equal(invokeCount, 2);

  // A mid-flight forced update arriving after the initial microtask queues at most ONE trailing load (zero concurrent overlap).
  await Promise.resolve();
  const trailingA = mod.loadSharedCollectionSnapshot({ force: true, scope: 'acc-1' });
  const trailingB = mod.loadSharedCollectionSnapshot({ force: true, scope: 'acc-1' });
  assert.equal(trailingA, trailingB);
  assert.equal(invokeCount, 2, 'Must not launch overlapping concurrent load_collection IPC');

  // Authoritative publishSharedCollectionSnapshot cancels redundant trailing IPC and notifies subscribers with 0 IPCs.
  mod.publishSharedCollectionSnapshot(
    {
      accountScope: 'acc-1',
      capturedAt: '2026-12-06T00:05:00Z',
      complete: true,
      counts: { a: 2 },
      favorites: ['/Lotus/Item'],
    },
    'acc-1',
  );
  pendingResolvers.shift()!({
    accountScope: 'acc-1',
    capturedAt: '2026-12-06T00:01:00Z',
    complete: true,
    counts: { a: 99 },
    favorites: [],
  });
  await trailingA;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(invokeCount, 2, 'publishSharedCollectionSnapshot must trigger 0 extra load_collection IPCs');

  const stateAfterPublish = harness.render(() => mod.useCollectionSnapshotState());
  assert.deepEqual(stateAfterPublish.snapshot?.favorites, ['/Lotus/Item']);
  assert.equal(stateAfterPublish.snapshot?.counts.a, 2);

  // Account switch (AccountProvider emits myframe-account-changed then myframe-collection-updated then scope updates) coalesces to 1 load_collection IPC.
  fakeWindow.dispatchEvent(new Event('myframe-account-changed'));
  fakeWindow.dispatchEvent(new Event('myframe-collection-updated'));
  activeScope = 'acc-2';
  harness.render(() => mod.useCollectionSnapshotState());
  assert.equal(invokeCount, 3, 'AccountProvider switch must suppress stale-scope event and coalesce to 1 load_collection IPC');
  pendingResolvers.shift()!({
    accountScope: 'acc-2',
    capturedAt: '2026-12-06T00:10:00Z',
    complete: true,
    counts: { b: 5 },
    favorites: [],
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.render(() => mod.useCollectionSnapshotState()).snapshot?.counts.b, 5);

  // Cross-scope in-flight isolation: an unscoped native update while acc-2 is active must NOT be adopted
  // when switching to acc-3, and its late settlement must never overwrite acc-3 state.
  for (const fn of tauriListeners.get('collection-updated') ?? []) fn();
  assert.equal(invokeCount, 4);
  activeScope = 'acc-3';
  harness.render(() => mod.useCollectionSnapshotState());
  assert.equal(invokeCount, 5, 'Switching to acc-3 while acc-2 IPC is in flight must launch a fresh IPC for acc-3');
  const resolveStaleAcc2 = pendingResolvers.shift()!;
  const resolveFreshAcc3 = pendingResolvers.shift()!;
  resolveFreshAcc3({
    accountScope: 'acc-3',
    capturedAt: '2026-12-06T00:12:00Z',
    complete: true,
    counts: { c: 9 },
    favorites: [],
  });
  await new Promise(resolve => setImmediate(resolve));
  resolveStaleAcc2({
    accountScope: 'acc-2',
    capturedAt: '2026-12-06T00:11:00Z',
    complete: true,
    counts: { stale: 999 },
    favorites: [],
  });
  await new Promise(resolve => setImmediate(resolve));
  const acc3State = harness.render(() => mod.useCollectionSnapshotState());
  assert.equal(acc3State.snapshot?.accountScope, 'acc-3');
  assert.equal(acc3State.snapshot?.counts.c, 9);
  assert.equal(acc3State.snapshot?.counts.stale, undefined);

  // Mid-flight queuedForce during account switch must be superseded by the new scope's load (no activeScope clobber, no 3rd IPC).
  const acc3Force = mod.loadSharedCollectionSnapshot({ force: true, scope: 'acc-3' });
  assert.equal(invokeCount, 6);
  await Promise.resolve(); // advance past same-tick coalescing window
  const queuedAcc3 = mod.loadSharedCollectionSnapshot({ force: true, scope: 'acc-3' });
  assert.equal(invokeCount, 6, 'Mid-flight force queues instead of launching concurrent IPC');
  activeScope = 'acc-4';
  harness.render(() => mod.useCollectionSnapshotState());
  assert.equal(invokeCount, 7, 'Account switch to acc-4 launches its own IPC and supersedes queued acc-3 load');
  const resolveOldAcc3 = pendingResolvers.shift()!;
  const resolveAcc4 = pendingResolvers.shift()!;
  resolveOldAcc3({
    accountScope: 'acc-3',
    capturedAt: '2026-12-06T00:13:00Z',
    complete: true,
    counts: { oldAcc3: 1 },
    favorites: [],
  });
  resolveAcc4({
    accountScope: 'acc-4',
    capturedAt: '2026-12-06T00:14:00Z',
    complete: true,
    counts: { d: 42 },
    favorites: [],
  });
  await Promise.all([acc3Force, queuedAcc3]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(invokeCount, 7, 'Superseded queuedForce must NOT fire a redundant 3rd IPC');
  const acc4State = harness.render(() => mod.useCollectionSnapshotState());
  assert.equal(acc4State.snapshot?.accountScope, 'acc-4');
  assert.equal(acc4State.snapshot?.counts.d, 42);

  // Scope mismatch guard: if backend returns a payload whose accountScope !== activeScope, drop it and run one bounded retry.
  activeScope = 'acc-5';
  harness.render(() => mod.useCollectionSnapshotState());
  assert.equal(invokeCount, 8);
  pendingResolvers.shift()!({
    accountScope: 'acc-4',
    capturedAt: '2026-12-06T00:15:00Z',
    complete: true,
    counts: { wrongScope: 1 },
    favorites: [],
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(invokeCount, 9, 'Scope mismatch response must trigger one bounded retry');
  assert.equal(harness.render(() => mod.useCollectionSnapshotState()).snapshot, null, 'Mismatched scope payload must never leak into active scope');
  pendingResolvers.shift()!({
    accountScope: 'acc-5',
    capturedAt: '2026-12-06T00:16:00Z',
    complete: true,
    counts: { e: 7 },
    favorites: [],
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.render(() => mod.useCollectionSnapshotState()).snapshot?.counts.e, 7);

  harness.unmount();

  // Collection.tsx invariants: no duplicate collection-updated listeners, no post-publish myframe-collection-updated dispatch,
  // guarded mount fetch with AbortController, and Suspense placed outside AnimatePresence for CraftingModal.
  const collectionSrc = readSrc('Collection.tsx');
  assert.doesNotMatch(collectionSrc, /listen\(\s*['"]collection-updated['"]/);
  assert.doesNotMatch(collectionSrc, /addEventListener\(\s*['"]myframe-collection-updated['"]/);
  assert.doesNotMatch(collectionSrc, /publishSharedCollectionSnapshot\([\s\S]{0,160}myframe-collection-updated/);
  assert.match(collectionSrc, /new AbortController\(\)/);
  assert.match(collectionSrc, /alive=false;controller\?\.abort\(\)/);
  assert.match(collectionSrc, /<Suspense fallback=\{null\}><AnimatePresence>\{selected&&detailMode==='tree'&&<CraftingModal/);
  assert.doesNotMatch(collectionSrc, /<AnimatePresence>\{selected&&detailMode==='tree'&&<Suspense/);

  // Behavioral unmount mid-fetch guard check for Collection.tsx mount effect.
  const mountEffectBlock = collectionSrc.match(
    /useEffect\(\(\)=>\{\s*let alive=true;[\s\S]*?return\(\)=>\{alive=false;controller\?\.abort\(\);\};\s*\},\[\]\);/,
  );
  assert.ok(mountEffectBlock, 'expected guarded mount fetch useEffect in Collection.tsx');
  let fetchAborted = false;
  let resolveFetch!: (res: { json: () => Promise<unknown> }) => void;
  let resolveCatalog!: (res: { items: unknown[] }) => void;
  let postUnmountStateUpdates = 0;
  let unmountCleanup: (() => void) | undefined;
  const markUpdate = () => {
    postUnmountStateUpdates += 1;
  };
  const effectRunner = ts.transpileModule(mountEffectBlock[0], {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(effectRunner, {
    AbortController,
    URLSearchParams,
    location: { search: '?qa=relic-badge' },
    relicBadgeQA: true,
    masteryQA: false,
    qaMode: false,
    native: false,
    treeFixture: '/qa',
    setQaSnapshot: markUpdate,
    setReadiness: markUpdate,
    setItems: markUpdate,
    setError: markUpdate,
    setCatalogReady: markUpdate,
    useEffect: (fn: () => void | (() => void)) => {
      const cleanup = fn();
      if (typeof cleanup === 'function') unmountCleanup = cleanup;
    },
    fetch: (_url: string, opts?: { signal?: AbortSignal }) => {
      opts?.signal?.addEventListener('abort', () => {
        fetchAborted = true;
      });
      return new Promise(resolve => {
        resolveFetch = resolve;
      });
    },
    fetchJsonCached: () =>
      new Promise(resolve => {
        resolveCatalog = resolve;
      }),
  });
  assert.equal(typeof unmountCleanup, 'function');
  unmountCleanup!();
  assert.equal(fetchAborted, true, 'Unmounting Collection mid-fetch must abort in-flight fetch');
  resolveFetch({ json: async () => ({ counts: {} }) });
  resolveCatalog({ items: [{ id: '/Lotus/Test' }] });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(postUnmountStateUpdates, 0, 'Early unmount mid-fetch must produce 0 React state updates');
});

test('RFC-FE-4: useArbitrationRuns eliminates 2s polling, gates on enabled/visibility/capturing, and refreshes on arbitration-updated', async () => {
  type TimerEntry = { id: number; fn: () => void; ms: number; cleared: boolean };
  let nextTimerId = 1;
  const intervals = new Map<number, TimerEntry>();
  const fakeDoc = Object.assign(new EventTarget(), { visibilityState: 'visible' as 'visible' | 'hidden' });
  const tauriListeners = new Map<string, Array<() => void>>();
  let invokeCount = 0;
  let mockStatus: arbitrationRunModel.CaptureStatus = {
    code: 'idle',
    error: null,
    current: null,
    autoOpen: true,
    liveWindowVisible: false,
  };

  const harness = createStatefulHookHarness();
  const mod = loadTsModule(
    '../src/useArbitrationRuns.ts',
    {
      react: harness.reactMock,
      '@tauri-apps/api/core': {
        invoke: async (cmd: string) => {
          assert.equal(cmd, 'arbitration_capture_status');
          invokeCount += 1;
          return mockStatus;
        },
      },
      '@tauri-apps/api/event': {
        listen: async (event: string, cb: () => void) => {
          const list = tauriListeners.get(event) ?? [];
          list.push(cb);
          tauriListeners.set(event, list);
          return () => {
            tauriListeners.set(event, (tauriListeners.get(event) ?? []).filter(fn => fn !== cb));
          };
        },
      },
      './api': { native: true },
      './AccountProvider': { useAccounts: () => ({ scope: 'acc-1', ready: true, switching: false }) },
      './arbitrationRunModel': arbitrationRunModel,
    },
    {
      document: fakeDoc,
      setInterval: (fn: () => void, ms: number) => {
        const id = nextTimerId++;
        intervals.set(id, { id, fn, ms, cleared: false });
        return id;
      },
      clearInterval: (id: number) => {
        const entry = intervals.get(id);
        if (entry) entry.cleared = true;
        intervals.delete(id);
      },
    },
  );

  // 1. Disabled hook performs 0 IPCs, attaches 0 listeners, schedules 0 timers.
  harness.render(() => mod.useArbitrationRuns(undefined, { enabled: false }));
  await Promise.resolve();
  assert.equal(invokeCount, 0);
  assert.equal(intervals.size, 0);
  assert.equal((tauriListeners.get('arbitration-updated') ?? []).length, 0);

  // 2. Enabled idle hook performs 1 mount IPC and 0 polling timers.
  harness.render(() => mod.useArbitrationRuns(undefined, { enabled: true }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(invokeCount, 1);
  assert.equal(intervals.size, 0, 'Inactive capture must install 0 interval timers');

  // 3. Push event 'arbitration-updated' triggers immediate refresh.
  for (const fn of tauriListeners.get('arbitration-updated') ?? []) fn();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(invokeCount, 2);

  // 4. Visibility catch-up triggers refresh only when returning to visible.
  fakeDoc.visibilityState = 'hidden';
  fakeDoc.dispatchEvent(new Event('visibilitychange'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(invokeCount, 2);
  fakeDoc.visibilityState = 'visible';
  fakeDoc.dispatchEvent(new Event('visibilitychange'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(invokeCount, 3);

  // 5. Active recording installs slow safety tick (>= 10_000ms) ONLY while visible.
  mockStatus = {
    code: 'recording',
    error: null,
    current: { id: 'run-1', status: 'recording' } as arbitrationRunModel.ArbitrationRun,
    autoOpen: true,
    liveWindowVisible: true,
  };
  for (const fn of tauriListeners.get('arbitration-updated') ?? []) fn();
  await new Promise(resolve => setImmediate(resolve));
  harness.render(() => mod.useArbitrationRuns(undefined, { enabled: true }));
  assert.equal(intervals.size, 1);
  const [activeTimer] = [...intervals.values()];
  assert.ok(activeTimer.ms >= 10_000, `Safety tick must be >= 10_000ms, got ${activeTimer.ms}`);

  // Hiding document while capturing immediately clears safety timer -> 0 background ticks.
  fakeDoc.visibilityState = 'hidden';
  fakeDoc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(intervals.size, 0);

  harness.unmount();

  // Caller gating checks.
  assert.match(readSrc('Settings.tsx'), /useArbitrationRuns\(undefined,\s*\{enabled:tab==='general'\}\)/);
  assert.match(readSrc('ArbitrationRuns.tsx'), /useArbitrationRuns\(undefined,\s*\{enabled:!reportId\}\)/);
  assert.match(readSrc('ArbitrationRuns.tsx'), /useArbitrationRuns\(undefined,\s*\{enabled:!selected\}\)/);
  assert.match(readSrc('ArbitrationDataTools.tsx'), /useArbitrationRuns\(undefined,\s*\{enabled:runsActive\}\)/);
});

test('RFC-FE-4: ArbitrationDataTools requires all ancestor <details> elements to be open before enabling polling', () => {
  const outerDetails = Object.assign(new EventTarget(), {
    tagName: 'DETAILS',
    open: false,
    parentElement: null as unknown,
  });
  const innerDetails = Object.assign(new EventTarget(), {
    tagName: 'DETAILS',
    open: true,
    parentElement: outerDetails,
  });
  const ownDetails = {
    tagName: 'DETAILS',
    open: true,
    parentElement: innerDetails,
  };

  const enabledHistory: boolean[] = [];
  const harness = createStatefulHookHarness();
  let refCount = 0;
  const reactStub = {
    ...React,
    useState: harness.reactMock.useState,
    useEffect: harness.reactMock.useEffect,
    useRef<T>(init: T) {
      const idx = refCount++;
      const ref = harness.reactMock.useRef<T>(init);
      if (idx === 0 && ref.current === null) {
        ref.current = ownDetails as unknown as T;
      }
      return ref;
    },
  };

  const mod = loadTsModule('../src/ArbitrationDataTools.tsx', {
    react: reactStub,
    '@tauri-apps/api/core': { invoke: async () => null },
    'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' } }) },
    './api': { native: true },
    './AccountProvider': { useAccounts: () => ({ scope: 'acc-1', switching: false }) },
    './useArbitrationRuns': {
      useArbitrationRuns: (_limit: unknown, opts?: { enabled?: boolean }) => {
        enabledHistory.push(Boolean(opts?.enabled));
        return {
          status: { code: 'idle', error: null, current: null, autoOpen: false, liveWindowVisible: false },
          canEdit: true,
          refresh: () => {},
        };
      },
    },
  });

  const renderTools = () => {
    refCount = 0;
    return harness.render(() => mod.default({ enabled: true }));
  };

  // Outer <details> is closed while inner is open -> runsActive stays false.
  renderTools();
  renderTools();
  assert.equal(enabledHistory.at(-1), false);

  // Opening outer <details> makes every ancestor open -> runsActive becomes true.
  outerDetails.open = true;
  outerDetails.dispatchEvent(new Event('toggle'));
  renderTools();
  assert.equal(enabledHistory.at(-1), true);

  // Collapsing inner <details> disables polling again.
  innerDetails.open = false;
  innerDetails.dispatchEvent(new Event('toggle'));
  renderTools();
  assert.equal(enabledHistory.at(-1), false);

  harness.unmount();
});

test('RFC-AI-4: LocalMcpRuntimeHost augments custom tools, re-syncs bridge & manifest on updates/scope switch, and passes live market rows', async () => {
  const mainSrc = readSrc('main.tsx');
  const sf = ts.createSourceFile('main.tsx', mainSrc, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
  let hostFnSource = '';
  sf.forEachChild(node => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'LocalMcpRuntimeHost') {
      hostFnSource = node.getText(sf);
    }
  });
  assert.ok(hostFnSource.length > 0, 'Expected LocalMcpRuntimeHost declaration in desktop/src/main.tsx');

  const transpiled = ts.transpileModule(
    `${hostFnSource}\nexports.LocalMcpRuntimeHost = LocalMcpRuntimeHost;`,
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    },
  ).outputText;

  const CUSTOM_TOOLS_EVENT = 'ordis-custom-tools-updated';
  const fakeWindow = new EventTarget();
  const tauriListeners = new Map<string, Set<() => void>>();
  let tauriUnlistenCount = 0;
  const baseRegistry = { id: 'base-registry' };
  const augmentedRegistries = [
    { id: 'aug-reg-v1', tools: ['builtin', 'custom_alpha'] },
    { id: 'aug-reg-v2', tools: ['builtin', 'custom_alpha', 'custom_beta'] },
    { id: 'aug-reg-v3', tools: ['builtin', 'custom_gamma'] },
    { id: 'aug-reg-acc2', tools: ['builtin', 'custom_acc2'] },
  ];
  let augmentIdx = 0;
  const augmentCalls: Array<{ baseRegistry: unknown; accountScope: string; sandboxExecutor: (p: any) => Promise<any> }> = [];
  const bridgeInstallCalls: Array<{ registry: unknown; exec: (tool: string, args: Record<string, unknown>) => Promise<unknown> }> = [];
  const bridgeDetachLog: unknown[] = [];
  const manifestSyncCalls: unknown[] = [];
  const buildLiveCtxMarketRows: unknown[] = [];
  const sandboxExecCalls: Array<{ ctx: unknown; hooks: unknown; params: unknown }> = [];
  const liveRows = [{ slug: 'wisp_prime_set', plat: 65 }];

  const harness = createStatefulHookHarness();
  const exportsObj: Record<string, any> = {};
  const dynamicModules: Record<string, unknown> = {
    './assistant/capabilities/index': { DEFAULT_CAPABILITY_REGISTRY: baseRegistry },
    './assistant/mcpRuntime': {
      executeLocalMcpReadOnlyTool: async (params: {
        toolName: string;
        args: Record<string, unknown>;
        registry: unknown;
        resolveContext: () => Promise<any>;
      }) => {
        const resolved = await params.resolveContext();
        return { contentJson: JSON.stringify({ toolName: params.toolName, registry: params.registry, resolved }), isError: false };
      },
      installLocalMcpFrontendToolBridge: (
        exec: (tool: string, args: Record<string, unknown>) => Promise<unknown>,
        opts: { registry: unknown },
      ) => {
        bridgeInstallCalls.push({ registry: opts.registry, exec });
        return () => {
          bridgeDetachLog.push(opts.registry);
        };
      },
      syncLocalMcpManifest: async (registry: unknown) => {
        manifestSyncCalls.push(registry);
        return 1;
      },
    },
    './assistant/agentNative/contractsModel': {
      ORDIS_AGENT_NATIVE_EVENTS: { customToolsUpdated: CUSTOM_TOOLS_EVENT },
    },
    './assistant/agentNative/agentNativeBridgeRuntime': {
      augmentRegistryWithVerifiedCustomTools: async (params: {
        baseRegistry: unknown;
        accountScope: string;
        sandboxExecutor: (p: any) => Promise<any>;
      }) => {
        augmentCalls.push(params);
        return augmentedRegistries[Math.min(augmentIdx++, augmentedRegistries.length - 1)];
      },
      createTurnSandboxExecutor: (ctx: unknown, hooks: unknown) => async (params: unknown) => {
        sandboxExecCalls.push({ ctx, hooks, params });
        return { ok: true, result: { echoed: true } };
      },
    },
    './assistantRuntime': {
      loadAssistantStaticData: async () => ({ items: [] }),
      buildLiveAssistantContext: (
        _staticData: unknown,
        _collection: unknown,
        _world: unknown,
        _lang: string,
        marketRows: unknown,
      ) => {
        buildLiveCtxMarketRows.push(marketRows);
        return { liveMarketRows: marketRows };
      },
      createTauriAssistantHooks: (opts: { accountScope: string }) => ({ scope: opts.accountScope }),
    },
  };

  vm.runInNewContext(transpiled, {
    exports: exportsObj,
    window: fakeWindow,
    native: true,
    useWorld: () => ({ status: { timestamp: '2026-12-06T00:00:00Z' } }),
    useTodos: () => ({ todos: [] }),
    useRef: harness.reactMock.useRef,
    useEffect: harness.reactMock.useEffect,
    marketPrices: { getSnapshot: () => ({ snapshot: { rows: liveRows } }) },
    listen: async (event: string, cb: () => void) => {
      const set = tauriListeners.get(event) ?? new Set<() => void>();
      set.add(cb);
      tauriListeners.set(event, set);
      return () => {
        tauriUnlistenCount += 1;
        set.delete(cb);
      };
    },
    require: (name: string) => {
      if (Object.hasOwn(dynamicModules, name)) return dynamicModules[name];
      throw new Error(`Unexpected require in LocalMcpRuntimeHost: ${name}`);
    },
  });

  const LocalMcpRuntimeHost = exportsObj.LocalMcpRuntimeHost;
  const flush = () => new Promise(resolve => setImmediate(resolve));

  // 1. Mount augments base registry with verified custom tools, attaches bridge, and syncs manifest.
  harness.render(() =>
    LocalMcpRuntimeHost({
      accountScope: 'acc-1',
      collection: null,
      ledger: null,
      en: true,
      onNavigate: () => {},
    }),
  );
  await flush();
  assert.equal(augmentCalls.length, 1);
  assert.equal(augmentCalls[0].baseRegistry, baseRegistry);
  assert.equal(augmentCalls[0].accountScope, 'acc-1');
  assert.equal(bridgeInstallCalls.length, 1);
  assert.equal(bridgeInstallCalls[0].registry, augmentedRegistries[0]);
  assert.deepEqual(manifestSyncCalls, [augmentedRegistries[0]]);

  // 2. Executing a bridged tool passes live market rows into buildLiveAssistantContext and custom sandbox executor runs cleanly.
  const toolReply = (await bridgeInstallCalls[0].exec('custom_alpha', { minPlat: 50 })) as { contentJson: string; isError: boolean };
  assert.equal(toolReply.isError, false);
  assert.deepEqual(buildLiveCtxMarketRows, [liveRows]);
  const sandboxOut = await augmentCalls[0].sandboxExecutor({ code: 'return 1;', input: { minPlat: 50 } });
  assert.equal(sandboxOut.ok, true);
  assert.equal(sandboxExecCalls.length, 1);
  assert.deepEqual(sandboxExecCalls[0].ctx, { liveMarketRows: liveRows });

  // 3. Window customToolsUpdated event re-augments, detaches v1 bridge, installs v2 bridge, and re-syncs manifest.
  fakeWindow.dispatchEvent(new Event(CUSTOM_TOOLS_EVENT));
  await flush();
  assert.equal(augmentCalls.length, 2);
  assert.deepEqual(bridgeDetachLog, [augmentedRegistries[0]]);
  assert.equal(bridgeInstallCalls.at(-1)?.registry, augmentedRegistries[1]);
  assert.equal(manifestSyncCalls.at(-1), augmentedRegistries[1]);

  // 4. Native Tauri customToolsUpdated event (e.g. from float window) also re-augments, swaps bridge, and re-syncs manifest.
  for (const cb of tauriListeners.get(CUSTOM_TOOLS_EVENT) ?? []) cb();
  await flush();
  assert.equal(augmentCalls.length, 3);
  assert.deepEqual(bridgeDetachLog, [augmentedRegistries[0], augmentedRegistries[1]]);
  assert.equal(bridgeInstallCalls.at(-1)?.registry, augmentedRegistries[2]);
  assert.equal(manifestSyncCalls.at(-1), augmentedRegistries[2]);

  // 5. Switching accountScope detaches old listeners/bridge and re-syncs verified custom tools for acc-2.
  harness.render(() =>
    LocalMcpRuntimeHost({
      accountScope: 'acc-2',
      collection: null,
      ledger: null,
      en: true,
      onNavigate: () => {},
    }),
  );
  await flush();
  assert.equal(augmentCalls.length, 4);
  assert.equal(augmentCalls[3].accountScope, 'acc-2');
  assert.equal(tauriUnlistenCount, 1);
  assert.deepEqual(bridgeDetachLog, [augmentedRegistries[0], augmentedRegistries[1], augmentedRegistries[2]]);
  assert.equal(bridgeInstallCalls.at(-1)?.registry, augmentedRegistries[3]);
  assert.equal(manifestSyncCalls.at(-1), augmentedRegistries[3]);

  // 6. Unmount detaches listeners & bridge; subsequent events do not trigger re-syncs.
  harness.unmount();
  assert.equal(tauriUnlistenCount, 2);
  assert.equal(bridgeDetachLog.at(-1), augmentedRegistries[3]);
  fakeWindow.dispatchEvent(new Event(CUSTOM_TOOLS_EVENT));
  await flush();
  assert.equal(augmentCalls.length, 4);
});
