import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import { existsSync, readFileSync } from 'node:fs';
import * as companionPetRegistryModel from '../src/companionPetRegistryModel.ts';
import * as motionModel from '../src/motionModel.ts';
import * as ordisModel from '../src/ordisModel.ts';
import * as ordisReactionModel from '../src/ordisReactionModel.ts';

function loadTsx(
  relativePath: string,
  mocks: Record<string, unknown>,
  extraGlobals: Record<string, unknown> = {},
) {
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
    URL,
    URLSearchParams,
    console,
    setTimeout,
    clearTimeout,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    document: {
      body: {},
      documentElement: { lang: 'zh-CN', dataset: {} },
      activeElement: null,
      querySelector: () => null,
    },
    window: {
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
      setTimeout,
      clearTimeout,
    },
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

test('OrdisAvatar renders static preview <img> across all 4 companions when useRive is false, lazily mounts OrdisRiveAvatar when useRive is true, contains zero <svg>, and isolates per-pet load failures', async () => {
  const avatarSource = readFileSync(new URL('../src/OrdisAvatar.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(avatarSource, /<svg[\s>]/i);
  assert.doesNotMatch(avatarSource, /SentinelDroneSvg|CephalonCubeSvg|droneFallback|motion\/react/);
  assert.doesNotMatch(avatarSource, /import\s+OrdisRiveAvatar\s+from\s+['"]\.\/OrdisRiveAvatar['"]/);
  assert.match(avatarSource, /React\.lazy\(\s*\(\)\s*=>\s*import\(\s*['"]\.\/OrdisRiveAvatar['"]\s*\)\s*\)/);
  assert.match(avatarSource, /<Suspense\s+fallback=\{staticPreview\}>/);

  let riveRequireCount = 0;
  let capturedOnLoadFailure: (() => void) | undefined;
  const avatarMod = loadTsx('../src/OrdisAvatar.tsx', {
    './assets/cephalon-daklo-preview.png': { __esModule: true, default: '/mock/cephalon-daklo-preview.png' },
    './assets/dafeiyu-maid-preview.png': { __esModule: true, default: '/mock/dafeiyu-maid-preview.png' },
    './assets/ordis-cephalon-preview.png': { __esModule: true, default: '/mock/ordis-cephalon-preview.png' },
    './assets/ordis-sentinel-preview.png': { __esModule: true, default: '/mock/ordis-sentinel-preview.png' },
    './companionPetRegistryModel': companionPetRegistryModel,
    './ordisModel': ordisModel,
    './OrdisRiveAvatar': {
      __esModule: true,
      default: (props: {
        size: number;
        appearance?: string;
        talking?: boolean;
        propKind?: number;
        onLoadFailure?: () => void;
        fallback: React.ReactNode;
      }) => {
        riveRequireCount += 1;
        capturedOnLoadFailure = props.onLoadFailure;
        return React.createElement(
          'span',
          {
            className: 'ordisRiveRoot',
            'data-size': String(props.size),
            'data-appearance': String(props.appearance ?? 'sentinel'),
            'data-talking': String(Boolean(props.talking)),
            'data-prop-kind': String(props.propKind ?? 0),
          },
          props.fallback,
        );
      },
    },
  });
  const OrdisAvatar = avatarMod.default;

  const expectedPreviewByPet = {
    sentinel: '/mock/ordis-sentinel-preview.png',
    daklo: '/mock/cephalon-daklo-preview.png',
    cephalon: '/mock/ordis-cephalon-preview.png',
    dafeiyu: '/mock/dafeiyu-maid-preview.png',
  } as const;

  for (const appearance of ['sentinel', 'daklo', 'cephalon', 'dafeiyu'] as const) {
    for (const size of [20, 48, 62]) {
      const html = renderToStaticMarkup(
        React.createElement(OrdisAvatar, {
          size,
          mood: 'idle',
          appearance,
          useRive: false,
          reduced: size === 20,
          facing: size === 62 ? 'left' : 'right',
        }),
      );
      assert.match(html, /class="ordisAvatarStage\b/);
      assert.match(html, /class="ordisAvatarStaticImg"/);
      assert.ok(html.includes(`src="${expectedPreviewByPet[appearance]}"`));
      assert.match(html, new RegExp(`width="${size}"[^>]*height="${size}"`));
      assert.equal(html.includes('<svg'), false);
      assert.equal(html.includes('ordisRiveRoot'), false);
    }
  }
  assert.equal(riveRequireCount, 0, 'Static useRive=false renders must never mount OrdisRiveAvatar');

  // First render with useRive=true displays staticPreview fallback with zero layout jump while lazy chunk resolves.
  const suspenseFallbackHtml = renderToStaticMarkup(
    React.createElement(OrdisAvatar, {
      size: 72,
      mood: 'happy',
      appearance: 'sentinel',
      useRive: true,
      talking: true,
      propKind: 2,
      reduced: false,
    }),
  );
  assert.match(suspenseFallbackHtml, /class="ordisAvatarStaticImg"/);
  assert.match(suspenseFallbackHtml, /width="72"[^>]*height="72"/);
  await new Promise(resolve => setImmediate(resolve));

  for (const appearance of ['sentinel', 'daklo', 'cephalon', 'dafeiyu'] as const) {
    const riveHtml = renderToStaticMarkup(
      React.createElement(OrdisAvatar, {
        size: 72,
        mood: 'happy',
        appearance,
        useRive: true,
        talking: true,
        propKind: 2,
        reduced: false,
      }),
    );
    assert.match(riveHtml, /class="ordisRiveRoot"/);
    assert.ok(riveHtml.includes(`data-appearance="${appearance}"`));
    assert.match(riveHtml, /data-talking="true"/);
    assert.match(riveHtml, /data-prop-kind="2"/);
    assert.match(riveHtml, /class="ordisAvatarStaticImg"/);
    assert.ok(riveHtml.includes(`src="${expectedPreviewByPet[appearance]}"`));
    assert.equal(riveHtml.includes('<svg'), false);
    assert.equal(typeof capturedOnLoadFailure, 'function');
  }

  const dozeExpressiveHtml = renderToStaticMarkup(
    React.createElement(OrdisAvatar, {
      size: 48,
      mood: 'idle',
      appearance: 'cephalon',
      behavior: 'doze',
      reduced: false,
    }),
  );
  assert.match(dozeExpressiveHtml, /class="ordisDozeGlyphs"/);

  const dozeReducedHtml = renderToStaticMarkup(
    React.createElement(OrdisAvatar, {
      size: 48,
      mood: 'idle',
      appearance: 'cephalon',
      behavior: 'doze',
      reduced: true,
    }),
  );
  assert.equal(dozeReducedHtml.includes('ordisDozeGlyphs'), false);

  let failedPetState: ReadonlySet<string> | null = null;
  const statefulReactStub = {
    ...React,
    useState: (init: unknown) => {
      if (failedPetState === null) {
        failedPetState = typeof init === 'function' ? (init as () => ReadonlySet<string>)() : (init as ReadonlySet<string>);
      }
      return [
        failedPetState,
        (next: ReadonlySet<string> | ((prev: ReadonlySet<string>) => ReadonlySet<string>)) => {
          failedPetState = typeof next === 'function' ? next(failedPetState ?? new Set()) : next;
        },
      ];
    },
  };
  let triggerFailure: (() => void) | undefined;
  const statefulAvatarSource = avatarSource.replace(/\bimport\.meta\.env\.DEV\b/g, 'false');
  const statefulTranspiled = ts.transpileModule(statefulAvatarSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const statefulExports: Record<string, any> = {};
  vm.runInNewContext(statefulTranspiled, {
    exports: statefulExports,
    require: (name: string) => {
      if (name === 'react') return statefulReactStub;
      if (name === 'react/jsx-runtime') return jsx;
      if (name.endsWith('.css')) return {};
      if (name === './assets/cephalon-daklo-preview.png') return { __esModule: true, default: '/mock/cephalon-daklo-preview.png' };
      if (name === './assets/dafeiyu-maid-preview.png') return { __esModule: true, default: '/mock/dafeiyu-maid-preview.png' };
      if (name === './assets/ordis-cephalon-preview.png') return { __esModule: true, default: '/mock/ordis-cephalon-preview.png' };
      if (name === './assets/ordis-sentinel-preview.png') return { __esModule: true, default: '/mock/ordis-sentinel-preview.png' };
      if (name === './companionPetRegistryModel') return companionPetRegistryModel;
      if (name === './ordisModel') return ordisModel;
      if (name === './OrdisRiveAvatar') {
        return {
          __esModule: true,
          default: (props: { appearance?: string; onLoadFailure?: () => void; fallback: React.ReactNode }) => {
            triggerFailure = props.onLoadFailure;
            return React.createElement('span', { className: 'ordisRiveRoot', 'data-appearance': props.appearance }, props.fallback);
          },
        };
      }
      throw Error(`Unexpected require: ${name}`);
    },
  });
  const StatefulOrdisAvatar = statefulExports.default;

  // Prime the lazy boundary once so React resolves the dynamic import before asserting mounted Rive markup.
  renderToStaticMarkup(
    React.createElement(StatefulOrdisAvatar, { size: 64, mood: 'idle', appearance: 'daklo', useRive: true }),
  );
  await new Promise(resolve => setImmediate(resolve));

  const beforeFailDaklo = renderToStaticMarkup(
    React.createElement(StatefulOrdisAvatar, { size: 64, mood: 'idle', appearance: 'daklo', useRive: true }),
  );
  assert.match(beforeFailDaklo, /class="ordisRiveRoot"/);
  assert.ok(triggerFailure);
  triggerFailure();

  const afterFailDaklo = renderToStaticMarkup(
    React.createElement(StatefulOrdisAvatar, { size: 64, mood: 'idle', appearance: 'daklo', useRive: true }),
  );
  assert.equal(afterFailDaklo.includes('ordisRiveRoot'), false);
  assert.match(afterFailDaklo, /class="ordisAvatarStaticImg"/);
  assert.ok(afterFailDaklo.includes('/mock/cephalon-daklo-preview.png'));

  // Second pet failure persists alongside the first while unaffected pets stay active
  renderToStaticMarkup(
    React.createElement(StatefulOrdisAvatar, { size: 64, mood: 'idle', appearance: 'dafeiyu', useRive: true }),
  );
  triggerFailure();
  const afterFailDaFeiYu = renderToStaticMarkup(
    React.createElement(StatefulOrdisAvatar, { size: 64, mood: 'idle', appearance: 'dafeiyu', useRive: true }),
  );
  assert.equal(afterFailDaFeiYu.includes('ordisRiveRoot'), false);
  assert.ok(afterFailDaFeiYu.includes('/mock/dafeiyu-maid-preview.png'));
  const dakloStillFailed = renderToStaticMarkup(
    React.createElement(StatefulOrdisAvatar, { size: 64, mood: 'idle', appearance: 'daklo', useRive: true }),
  );
  assert.equal(dakloStillFailed.includes('ordisRiveRoot'), false);

  const unaffectedCephalon = renderToStaticMarkup(
    React.createElement(StatefulOrdisAvatar, { size: 64, mood: 'idle', appearance: 'cephalon', useRive: true }),
  );
  assert.match(unaffectedCephalon, /class="ordisRiveRoot"/);
  assert.ok(unaffectedCephalon.includes('data-appearance="cephalon"'));
});

test('OrdisRiveAvatar enforces a 3-second load-timeout safeguard reporting handled_error', () => {
  const riveSource = readFileSync(new URL('../src/OrdisRiveAvatar.tsx', import.meta.url), 'utf8');
  assert.match(riveSource, /ORDIS_RIVE_LOAD_TIMEOUT_MS\s*=\s*3000/);
  assert.match(riveSource, /reportClientFault\(\s*'handled_error'/);
  assert.match(riveSource, /window\.setTimeout\(/);
  assert.match(riveSource, /onLoadError:\s*\(\)\s*=>/);
});

test('OrdisFloatWindow does not import or call startMarketPrices', () => {
  const floatSource = readFileSync(new URL('../src/OrdisFloatWindow.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(floatSource, /startMarketPrices/);
  assert.doesNotMatch(floatSource, /useMarketPrices/);

  // Deliberately omit './useMarketPrices' from mocks so any import immediately fails.
  const floatMod = loadTsx('../src/OrdisFloatWindow.tsx', {
    '@tauri-apps/api/core': { invoke: async () => {} },
    '@tauri-apps/api/event': { emit: async () => {}, listen: async () => () => {} },
    './AccountProvider': { useAccounts: () => ({ scope: 'acc-1' }) },
    './api': { native: false },
    './OrdisCompanion': {
      __esModule: true,
      default: (props: { desktopWindow?: boolean }) =>
        React.createElement('div', { 'data-desktop-window': String(Boolean(props.desktopWindow)) }),
    },
    './useCollectionSnapshot': { useCollectionSnapshot: () => null },
  });

  const html = renderToStaticMarkup(React.createElement(floatMod.default));
  assert.match(html, /data-desktop-window="true"/);
});

test('useOrdisAppearance emits and listens to ordis-appearance-updated for cross-window sync', async () => {
  const storageMap = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => storageMap.get(key) ?? null,
    setItem: (key: string, value: string) => {
      storageMap.set(key, value);
    },
  };
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const listeners = new Map<string, (event: { payload: unknown }) => void>();
  let unlistenCalled = 0;
  const dispatchedEvents: string[] = [];

  const mockWindow = {
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: (evt: { type: string }) => {
      dispatchedEvents.push(evt.type);
      return true;
    },
  };

  let stateValue: ordisModel.OrdisAppearance = 'sentinel';
  const effectCleanups: Array<() => void> = [];
  const reactHookStub = {
    useState: (init: unknown) => {
      stateValue = typeof init === 'function' ? (init as () => ordisModel.OrdisAppearance)() : (init as ordisModel.OrdisAppearance);
      return [
        stateValue,
        (next: ordisModel.OrdisAppearance) => {
          stateValue = next;
        },
      ];
    },
    useEffect: (fn: () => void | (() => void)) => {
      const cleanup = fn();
      if (typeof cleanup === 'function') effectCleanups.push(cleanup);
    },
    useCallback: <T,>(fn: T) => fn,
  };

  const source = readFileSync(new URL('../src/useOrdisAppearance.ts', import.meta.url), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;

  const exports: Record<string, any> = {};
  vm.runInNewContext(transpiled, {
    exports,
    localStorage: mockLocalStorage,
    window: mockWindow,
    CustomEvent: globalThis.CustomEvent,
    require: (name: string) => {
      if (name === 'react') return reactHookStub;
      if (name === './api') return { native: true };
      if (name === './ordisModel') return ordisModel;
      if (name === '@tauri-apps/api/event') {
        return {
          emit: async (event: string, payload: unknown) => {
            emitted.push({ event, payload });
          },
          listen: async (event: string, cb: (evt: { payload: unknown }) => void) => {
            listeners.set(event, cb);
            return () => {
              unlistenCalled += 1;
            };
          },
        };
      }
      throw Error(`Unexpected require in useOrdisAppearance.ts: ${name}`);
    },
  });

  assert.equal(exports.writeOrdisAppearance('cephalon'), 'cephalon');
  assert.equal(exports.readOrdisAppearance(), 'cephalon');
  assert.deepEqual(emitted, [{ event: 'ordis-appearance-updated', payload: 'cephalon' }]);
  assert.deepEqual(dispatchedEvents, [ordisModel.ORDIS_APPEARANCE_EVENT]);

  const [initialAppearance, setAppearance] = exports.useOrdisAppearance();
  assert.equal(initialAppearance, 'cephalon');
  assert.equal(listeners.has('ordis-appearance-updated'), true);

  // Incoming Tauri events from another window sync state and localStorage without re-emitting Tauri events.
  listeners.get('ordis-appearance-updated')!({ payload: 'sentinel' });
  assert.equal(stateValue, 'sentinel');
  assert.equal(exports.readOrdisAppearance(), 'sentinel');
  listeners.get('ordis-appearance-updated')!({ payload: 'daklo' });
  assert.equal(stateValue, 'daklo');
  assert.equal(exports.readOrdisAppearance(), 'daklo');
  listeners.get('ordis-appearance-updated')!({ payload: { appearance: 'cephalon' } });
  assert.equal(stateValue, 'cephalon');
  assert.equal(exports.readOrdisAppearance(), 'cephalon');
  assert.equal(emitted.length, 1);
  assert.match(source, /ORDIS_STATE_SYNC_EVENT/);

  setAppearance('sentinel');
  assert.deepEqual(emitted[1], { event: 'ordis-appearance-updated', payload: 'sentinel' });

  for (const cleanup of effectCleanups) cleanup();
  await Promise.resolve();
  assert.equal(unlistenCalled, 1);
});

test('OrdisCompanion guards ordis_float_set_bounds on desktopMonitors.length > 0 and focuses Quick Ask after bounds resolve', () => {
  const companionSource = [
    readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisFloatSync.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisQuickChat.ts', import.meta.url), 'utf8'),
  ].join('\n');

  // Guard before ordis_float_set_bounds prevents 1080p fallback jump before geometry hydrates.
  const boundsEffectMatch = companionSource.match(
    /useEffect\(\(\)\s*=>\s*\{[\s\S]*?invoke\('ordis_float_set_bounds'[\s\S]*?\},\s*\[[^\]]*desktopMonitors\.length[^\]]*\]\);/,
  );
  assert.ok(boundsEffectMatch, 'expected ordis_float_set_bounds effect depending on desktopMonitors.length');
  assert.match(boundsEffectMatch[0], /desktopMonitors\.length === 0/);
  assert.match(boundsEffectMatch[0], /invoke\('ordis_float_focus'\)/);

  // openQuickAsk must defer native focus until expanded bounds resolve rather than racing SetWindowPos.
  const openQuickAskMatch = companionSource.match(
    /const openQuickAsk = useCallback\(\s*\([^)]*\)\s*=>\s*\{[\s\S]*?\},\s*\[[^\]]*isDesktopMode[^\]]*\],?\s*\);/,
  );
  assert.ok(openQuickAskMatch, 'expected openQuickAsk callback');
  assert.doesNotMatch(
    openQuickAskMatch[0],
    /invoke\('ordis_float_focus'\)/,
    'openQuickAsk must not call ordis_float_focus before expanded ordis_float_set_bounds resolves',
  );
  assert.match(openQuickAskMatch[0], /pendingQuickAskFocusRef\.current = true/);
  assert.match(openQuickAskMatch[0], /setReplyingToBubble\(/);
});

test('OrdisCompanion and OrdisRiveAvatar eliminate 60fps React voice re-renders and wire unified Quick Ask & sensory pipeline', () => {
  const companionSource = [
    readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisQuickChat.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/OrdisQuickAskPanel.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisAutonomousDirector.ts', import.meta.url), 'utf8'),
  ].join('\n');
  const riveAvatarSource = readFileSync(new URL('../src/OrdisRiveAvatar.tsx', import.meta.url), 'utf8');

  assert.doesNotMatch(companionSource, /useOrdisLocalVoiceLevel/);
  assert.match(companionSource, /voiceLevel=\{undefined\}/);
  assert.match(riveAvatarSource, /NATIVE_ORDIS_VOICE_SPEAKING_EVENT/);
  assert.match(riveAvatarSource, /subscribeLocalVoiceLevel/);

  assert.match(companionSource, /recordCompanionUtterance\(/);
  assert.match(companionSource, /readRecentCompanionUtterances\(\)/);
  assert.match(companionSource, /ordisAiDisabledCard/);
  assert.match(companionSource, /<MarkdownMessage/);
  assert.match(companionSource, /<ToolSummaryPill/);
  assert.match(companionSource, /<ReasoningAccordion/);
  assert.match(companionSource, /cmdStepLimitBtn/);
  assert.match(companionSource, /fetchDesktopEnvironmentSnapshot\(/);
  assert.match(companionSource, /evaluateAfkPresenceTransition\(/);
  assert.match(companionSource, /capture_authorized_window_image/);
  assert.match(companionSource, /detectClipboardCompanionHint\(/);
  assert.match(companionSource, /\[被指挥官打断\]/);
  assert.match(companionSource, /\[interrupted by Operator\]/);
});

test('Multi-Rive companion avatar, CSS hit-testing, poke disambiguation, void portal, and workspace drawer guards stay synchronized', () => {
  const avatarSource = readFileSync(new URL('../src/OrdisAvatar.tsx', import.meta.url), 'utf8');
  const riveAvatarSource = readFileSync(new URL('../src/OrdisRiveAvatar.tsx', import.meta.url), 'utf8');
  const avatarCss = readFileSync(new URL('../src/ordisAvatar.css', import.meta.url), 'utf8');
  const companionCss = readFileSync(new URL('../src/ordisCompanion.css', import.meta.url), 'utf8');
  const companionSource = [
    readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisPointerPhysics.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisAutonomousDirector.ts', import.meta.url), 'utf8'),
  ].join('\n');
  const drawerSource = readFileSync(new URL('../src/AssistantDrawer.tsx', import.meta.url), 'utf8');

  // Per-pet Rive load failure degrades only failed pets back to static preview
  assert.match(avatarSource, /!failedRivePets\.has\(petSpec\.id\)/);
  assert.match(avatarSource, /onLoadFailure=\{\(\)\s*=>\s*setFailedRivePets\(/);

  // OrdisRiveAvatar uses singular stateMachine, gates interactivity on onPartInteract, queues pre-load triggers, and resets stuck drag
  assert.match(riveAvatarSource, /\bstateMachine:\s*riveBinding\.stateMachine\b/);
  assert.doesNotMatch(riveAvatarSource, /\bstateMachines:/);
  assert.match(riveAvatarSource, /const interactive\s*=\s*Boolean\(onPartInteract\)/);
  assert.match(riveAvatarSource, /interactive\s*\?\s*'ordisRiveRoot is-interactive'\s*:\s*'ordisRiveRoot'/);
  assert.match(riveAvatarSource, /pendingBehaviorRef/);
  assert.match(riveAvatarSource, /useRef<OrdisBehavior>\(behavior\)/);
  assert.match(riveAvatarSource, /e\.buttons\s*===\s*0\s*&&\s*pointerTrackRef\.current\.down/);
  assert.match(riveAvatarSource, /lastTapRef/);
  assert.match(riveAvatarSource, /nowMs\s*-\s*prevTap\.atMs\s*<=\s*340/);
  assert.match(
    riveAvatarSource,
    /Math\.hypot\(e\.clientX\s*-\s*prevTap\.x,\s*e\.clientY\s*-\s*prevTap\.y\)\s*<=\s*10/,
  );

  // CSS hit-test ownership lives in ordisAvatar.css without duplicate override or legacy SVG selectors
  assert.match(riveAvatarSource, /'ordis-sentinel':\s*ordisSentinelRiv/);
  assert.match(riveAvatarSource, /'cephalon-daklo':\s*cephalonDakloRiv/);
  assert.match(riveAvatarSource, /'ordis-cephalon':\s*ordisCephalonRiv/);
  assert.match(riveAvatarSource, /'dafeiyu-maid':\s*dafeiyuMaidRiv/);
  assert.match(avatarCss, /\.ordisAvatarStaticImg\s*\{/);
  assert.match(avatarCss, /\.ordisRiveRoot\.is-interactive\s*\{[\s\S]*?pointer-events:\s*auto/);
  assert.doesNotMatch(avatarCss, /\.ordisAvatarSvg|\.ordisSentinel|\.ordisCube/);
  assert.doesNotMatch(companionCss, /\.ordisRiveRoot\b/);
  assert.doesNotMatch(companionCss, /\.ordisAvatarSvg|\.ordisSentinel|\.ordisCube/);

  // OrdisCompanion coordinates double-click pokes, persists appearance via ref, and clears void_portal_out auto-reset timer
  assert.match(companionSource, /onPointerUpCapture=\{e\s*=>\s*\{\s*lastPointerUpDetailRef\.current\s*=\s*e\.detail;/);
  assert.match(companionSource, /nowTapMs\s*-\s*prevTap\.atMs\s*<=\s*340/);
  assert.match(
    companionSource,
    /Math\.hypot\(e\.clientX\s*-\s*prevTap\.x,\s*e\.clientY\s*-\s*prevTap\.y\)\s*<=\s*10/,
  );
  assert.match(companionSource, /Date\.now\(\)\s*-\s*lastPartPokeAtRef\.current\s*>=\s*120/);
  assert.match(companionSource, /appearance:\s*ordisAppearanceRef\.current/);
  const voidBlinkMatch = companionSource.match(
    /const startVoidPortalBlink\s*=\s*useCallback\([\s\S]*?startBehavior\('void_portal_out'\);\s*clearBehaviorTimers\(\);/,
  );
  assert.ok(voidBlinkMatch, 'expected startVoidPortalBlink to clear startBehavior auto-reset timer');

  // AssistantDrawer workspace Rive check and director cleanup
  assert.match(drawerSource, /typeof HTMLCanvasElement\s*!==\s*'undefined'/);
  assert.match(drawerSource, /setDirectorMood\(null\);\s*setDirectorBehavior\('none'\);\s*setDirectorProp\(0\);/);
});

test('OrdisReactionFx verifies resource artwork files, formats Steel Essence & Aya pills, and renders two-phase addition SSR markup with reduced-motion fallback', () => {
  const settingsSource = readFileSync(new URL('../src/OrdisReactionSettings.tsx', import.meta.url), 'utf8');
  assert.match(settingsSource, /key:\s*'steelEssenceGainMin'[\s\S]*?kind:\s*'steel_essence_gain'/);
  assert.match(settingsSource, /key:\s*'ayaGainMin'[\s\S]*?kind:\s*'aya_gain'/);

  const fxMod = loadTsx('../src/OrdisReactionFx.tsx', {
    'motion/react': {
      AnimatePresence: ({ children }: { children: React.ReactNode }) =>
        React.createElement(React.Fragment, null, children),
      m: new Proxy(
        {},
        {
          get: (_target, tag: string) =>
            ({
              children,
              initial: _i,
              animate: _a,
              exit: _e,
              transition: _tr,
              ...rest
            }: Record<string, unknown>) =>
              React.createElement(tag, rest, children as React.ReactNode),
        },
      ),
    },
    'lucide-react': {
      ArrowUpRight: () => React.createElement('i', { 'data-icon': 'arrow-up-right' }),
      X: () => React.createElement('i', { 'data-icon': 'x' }),
    },
    './motionModel': motionModel,
    './MotionProvider': {
      MotionNumber: ({ value, suffix }: { value: number; suffix?: string }) =>
        React.createElement(
          'span',
          { className: 'motionNumber', 'data-motion-value': String(value) },
          `${value.toLocaleString('en-US')}${suffix ?? ''}`,
        ),
    },
    './ordisModel': ordisModel,
    './relicImage': {
      relicImage: () => '/reference/ui/axi-intact.png',
    },
    './ordisReactionModel': ordisReactionModel,
  });

  const artMap = fxMod.WARFRAME_RESOURCE_ART as Record<ordisReactionModel.OrdisReactionKind, string>;
  assert.equal(artMap.steel_essence_gain, '/reference/ui/SteelEssence.webp');
  assert.equal(artMap.aya_gain, '/reference/ui/aya.webp');
  for (const kind of ordisReactionModel.ORDIS_REACTION_KINDS) {
    const relUrl = artMap[kind];
    assert.ok(relUrl && relUrl.startsWith('/reference/'), `expected /reference/ path for ${kind}`);
    const diskUrl = new URL(`../public${relUrl}`, import.meta.url);
    assert.equal(existsSync(diskUrl), true, `expected asset file to exist for ${kind}: ${relUrl}`);
  }

  const steelReaction: ordisReactionModel.OrdisReactionEvent = {
    id: 'steel_essence_gain-1000-0',
    kind: 'steel_essence_gain',
    tier: 'medium',
    oldValue: 12,
    newValue: 17,
    delta: 5,
    particleCount: 8,
    quip: { text: '这趟钢铁之路没白跑，+5 枚精华够泰辛高看您一眼了。' },
    durationMs: 5100,
    createdAtMs: 1000,
  };
  const ayaReaction: ordisReactionModel.OrdisReactionEvent = {
    id: 'aya_gain-2000-0',
    kind: 'aya_gain',
    tier: 'medium',
    oldValue: 4,
    newValue: 6,
    delta: 2,
    particleCount: 8,
    quip: { text: '这趟连出 +2 枚阿耶，赏金池今天总算没跟您作对。' },
    durationMs: 5100,
    createdAtMs: 2000,
  };

  assert.equal(fxMod.formatReactionDeltaPill(steelReaction, false), '+5 钢铁精华');
  assert.equal(fxMod.formatReactionDeltaPill(steelReaction, true), '+5 Steel Essence');
  assert.equal(fxMod.formatReactionDeltaPill(ayaReaction, false), '+2 阿耶');
  assert.equal(fxMod.formatReactionDeltaPill(ayaReaction, true), '+2 Aya');
  assert.match(fxMod.reactionTagLabel('steel_essence_gain', false), /钢铁之路/);
  assert.match(fxMod.reactionTagLabel('steel_essence_gain', true), /STEEL PATH/);
  assert.match(fxMod.reactionTagLabel('aya_gain', false), /虚空赏金/);
  assert.match(fxMod.reactionTagLabel('aya_gain', true), /VOID BOUNTY/);

  // Expressive mode (reduced=false): Beat 1 mounts with oldValue inside .tabular-nums + .is-addition-pill + sheen
  const steelCapsuleHtml = renderToStaticMarkup(
    React.createElement(fxMod.OrdisReactionCapsule, {
      reaction: steelReaction,
      en: false,
      reduced: false,
      alignRight: true,
      below: false,
      onDismiss: () => {},
      onPauseChange: () => {},
    }),
  );
  assert.match(steelCapsuleHtml, /ordisReactionCapsule is-steel_essence_gain is-tier-medium is-align-right"/);
  assert.match(steelCapsuleHtml, /ordisReactionMetricRow is-addition is-phase-pre/);
  assert.match(steelCapsuleHtml, /class="ordisReactionAddSheen"/);
  assert.match(steelCapsuleHtml, /class="ordisReactionBalance tabular-nums is-addition-counter"/);
  assert.match(steelCapsuleHtml, /data-motion-value="12"/);
  assert.match(steelCapsuleHtml, /class="ordisReactionDeltaPill tabular-nums is-steel_essence_gain is-addition-pill"/);
  assert.ok(steelCapsuleHtml.includes('+5 钢铁精华'));
  assert.ok(steelCapsuleHtml.includes('src="/reference/ui/SteelEssence.webp"'));
  assert.ok(steelCapsuleHtml.includes('钢铁荣誉建议'));

  const ayaCapsuleHtml = renderToStaticMarkup(
    React.createElement(fxMod.OrdisReactionCapsule, {
      reaction: ayaReaction,
      en: false,
      reduced: false,
      alignRight: false,
      below: true,
      onDismiss: () => {},
      onPauseChange: () => {},
    }),
  );
  assert.match(ayaCapsuleHtml, /ordisReactionCapsule is-aya_gain is-tier-medium is-align-left is-below"/);
  assert.match(ayaCapsuleHtml, /ordisReactionMetricRow is-addition is-phase-pre/);
  assert.match(ayaCapsuleHtml, /data-motion-value="4"/);
  assert.match(ayaCapsuleHtml, /class="ordisReactionDeltaPill tabular-nums is-aya_gain is-addition-pill"/);
  assert.ok(ayaCapsuleHtml.includes('+2 阿耶'));
  assert.ok(ayaCapsuleHtml.includes('src="/reference/ui/aya.webp"'));

  // Reduced motion (reduced=true): immediately displays final newValue with zero sheen or bounce classes
  const steelReducedHtml = renderToStaticMarkup(
    React.createElement(fxMod.OrdisReactionCapsule, {
      reaction: steelReaction,
      en: true,
      reduced: true,
      alignRight: true,
      below: false,
      onDismiss: () => {},
      onPauseChange: () => {},
    }),
  );
  assert.match(steelReducedHtml, /is-reduced/);
  assert.equal(steelReducedHtml.includes('ordisReactionAddSheen'), false);
  assert.equal(steelReducedHtml.includes('is-addition-counter'), false);
  assert.equal(steelReducedHtml.includes('is-addition-pill'), false);
  assert.match(steelReducedHtml, /class="ordisReactionBalance tabular-nums"/);
  assert.match(steelReducedHtml, /data-motion-value="17"/);
  assert.ok(steelReducedHtml.includes('+5 Steel Essence'));

  const fxFullHtml = renderToStaticMarkup(
    React.createElement(fxMod.OrdisReactionFx, {
      reaction: steelReaction,
      en: false,
      reduced: false,
    }),
  );
  assert.match(fxFullHtml, /ordisReactionFxLayer is-steel_essence_gain/);
  assert.ok(fxFullHtml.includes('▲ +5 钢铁精华'));
  assert.ok(fxFullHtml.includes('/reference/ui/SteelEssence.webp'));

  const fxReducedHtml = renderToStaticMarkup(
    React.createElement(fxMod.OrdisReactionFx, {
      reaction: steelReaction,
      en: false,
      reduced: true,
    }),
  );
  assert.equal(fxReducedHtml, '');
});

test('OrdisRiveAvatar, OrdisCompanion context menu, and OrdisReactionSettings wire 3 new Rive triggers, per-pet damper, and 8-action showcase UI', () => {
  const riveAvatarSource = readFileSync(new URL('../src/OrdisRiveAvatar.tsx', import.meta.url), 'utf8');
  const companionSource = [
    readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/OrdisContextMenu.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisAutonomousDirector.ts', import.meta.url), 'utf8'),
  ].join('\n');
  const settingsSource = readFileSync(new URL('../src/OrdisReactionSettings.tsx', import.meta.url), 'utf8');

  for (const trig of ['relicCrack', 'scannerSweep', 'shawzinJam']) {
    assert.match(
      riveAvatarSource,
      new RegExp(`useViewModelInstanceTrigger\\(\\s*'${trig}'\\s*,\\s*viewModelInstance\\s*\\)`),
    );
  }
  assert.match(riveAvatarSource, /nextTrigger\s*===\s*'relic_crack'[\s\S]*?triggerRelicCrack\(\)/);
  assert.match(riveAvatarSource, /nextTrigger\s*===\s*'scanner_sweep'[\s\S]*?triggerScannerSweep\(\)/);
  assert.match(riveAvatarSource, /nextTrigger\s*===\s*'shawzin_jam'[\s\S]*?triggerShawzinJam\(\)/);
  assert.match(riveAvatarSource, /petSpec\.behaviorProfile\.damperRate/);

  assert.match(companionSource, /className="ordisMenuActionGrid"[\s\S]*?activeShowcaseActions\.map/);
  assert.match(companionSource, /performShowcaseAction\(act\.id\)/);
  assert.match(companionSource, /'showcase'\s+in\s+detail/);

  assert.match(settingsSource, /className="ordisShowcaseBar"[\s\S]*?(?:getCompanionShowcaseActions\(ordisAppearance\)|COMPANION_SHOWCASE_ACTIONS)\.map/);
  assert.match(settingsSource, /handleShowcaseAction\(act\.id\)/);
  assert.match(settingsSource, /const payload = \{ showcase: actionId \}/);
});

test('OrdisCompanion and ordisCompanion.css wire multi-item Foundry card fan, overflow badge, GPU-only transform, and reduced-motion fallbacks', () => {
  const companionSource = [
    readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisAutonomousDirector.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/OrdisBubbleOverlay.tsx', import.meta.url), 'utf8'),
  ].join('\n');
  const companionCss = readFileSync(new URL('../src/ordisCompanion.css', import.meta.url), 'utf8');

  assert.match(companionSource, /selectFoundryPreviewNotices\(list,\s*3\)/);
  assert.match(companionSource, /computeFoundryCardFan\(foundryPreviewItems\.length\)/);
  assert.match(companionSource, /bubble\.kind === 'foundry' \? ' is-foundry' : ''/);
  assert.match(companionSource, /className=\{`ordisFoundryCardFan \$\{foundryPreviewItems\.length >= 3 \? 'is-fan-3' : 'is-fan-2'\}`\}/);
  assert.match(companionSource, /className="ordisFoundryFanOverflow"/);
  assert.match(companionSource, /handlePreviewFoundryNotice\s*=\s*\(\s*detail:\s*OrdisFoundryReadyNotice \| readonly OrdisFoundryReadyNotice\[\]/);

  assert.match(companionCss, /\.ordisFoundryCardFan\.is-fan-2\s*\{/);
  assert.match(companionCss, /\.ordisFoundryCardFan\.is-fan-3\s*\{/);
  assert.match(companionCss, /\.ordisFoundryFanCard\s*\{[\s\S]*?transition:\s*transform\b/);
  assert.match(companionCss, /\.ordisFoundryFanOverflow\s*\{/);
  assert.match(companionCss, /\.ordisPetRoot\.is-reduced \.ordisFoundryFanCard[\s\S]*?transition:\s*none/);
  assert.match(companionCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.ordisFoundryFanCard/);
});
