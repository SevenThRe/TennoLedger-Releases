import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import * as ordisModel from '../src/ordisModel.ts';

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

const motionProxy = new Proxy(
  {},
  {
    get:
      (_target, tag: string) =>
      ({
        children,
        initial: _initial,
        animate: _animate,
        exit: _exit,
        transition: _transition,
        layoutId: _layoutId,
        ...rest
      }: Record<string, unknown>) =>
        React.createElement(tag, rest, children as React.ReactNode),
  },
);

test('OrdisAvatar renders lightweight SentinelDroneSvg by default and mounts OrdisRiveAvatar when useRive is enabled', () => {
  const avatarMod = loadTsx('../src/OrdisAvatar.tsx', {
    'motion/react': { m: motionProxy },
    './assets/ordis-classic-diamond.png': { __esModule: true, default: '/mock/classic-diamond.png' },
    './assets/ordis-sentinel-body.png': { __esModule: true, default: '/mock/sentinel-body.png' },
    './assets/ordis-sentinel-lid.png': { __esModule: true, default: '/mock/sentinel-lid.png' },
    './ordisModel': ordisModel,
    './OrdisRiveAvatar': {
      __esModule: true,
      default: (props: { size: number; talking?: boolean; propKind?: number; fallback: React.ReactNode }) =>
        React.createElement(
          'span',
          {
            className: 'ordisRiveRoot',
            'data-size': String(props.size),
            'data-talking': String(Boolean(props.talking)),
            'data-prop-kind': String(props.propKind ?? 0),
          },
          props.fallback,
        ),
    },
  });
  const OrdisAvatar = avatarMod.default;

  for (const size of [20, 44, 62]) {
    for (const reduced of [true, false]) {
      const html = renderToStaticMarkup(
        React.createElement(OrdisAvatar, {
          size,
          mood: 'idle',
          appearance: 'sentinel',
          reduced,
          facing: size === 62 ? 'left' : 'right',
        }),
      );
      assert.match(html, /class="ordisAvatarSvg is-sentinel/, `expected SentinelDroneSvg at size ${size}`);
      assert.match(html, new RegExp(`width="${size}"[^>]*height="${size}"`), `expected ${size}x${size} SVG`);
      assert.match(html, /\/mock\/sentinel-body\.png/);
      assert.match(html, /\/mock\/sentinel-lid\.png/);
      assert.equal(html.includes('ordisRiveRoot'), false);
    }
  }

  const riveHtml = renderToStaticMarkup(
    React.createElement(OrdisAvatar, {
      size: 62,
      mood: 'smug',
      appearance: 'sentinel',
      useRive: true,
      talking: true,
      propKind: 3,
      reduced: false,
    }),
  );
  assert.match(riveHtml, /class="ordisRiveRoot"/);
  assert.match(riveHtml, /data-talking="true"/);
  assert.match(riveHtml, /data-prop-kind="3"/);

  const cephalonHtml = renderToStaticMarkup(
    React.createElement(OrdisAvatar, {
      size: 44,
      mood: 'ready',
      appearance: 'cephalon',
      useRive: true,
      reduced: true,
    }),
  );
  assert.match(cephalonHtml, /class="ordisAvatarSvg is-cephalon/);
  assert.match(cephalonHtml, /\/mock\/classic-diamond\.png/);
  assert.equal(cephalonHtml.includes('ordisRiveRoot'), false);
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

  // Incoming Tauri events from another window sync both plain and object payloads.
  listeners.get('ordis-appearance-updated')!({ payload: 'sentinel' });
  assert.equal(stateValue, 'sentinel');
  listeners.get('ordis-appearance-updated')!({ payload: { appearance: 'cephalon' } });
  assert.equal(stateValue, 'cephalon');

  setAppearance('sentinel');
  assert.deepEqual(emitted[1], { event: 'ordis-appearance-updated', payload: 'sentinel' });

  for (const cleanup of effectCleanups) cleanup();
  await Promise.resolve();
  assert.equal(unlistenCalled, 1);
});

test('OrdisCompanion guards ordis_float_set_bounds on desktopMonitors.length > 0 and focuses Quick Ask after bounds resolve', () => {
  const companionSource = readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8');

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
  const companionSource = readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8');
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
