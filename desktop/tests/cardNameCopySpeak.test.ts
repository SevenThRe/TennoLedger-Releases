import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_ORDIS_SPEAK_DURATION_MS,
  NATIVE_ORDIS_SPEAK_EVENT,
  ORDIS_SPEAK_EVENT,
  formatCopiedItemBubble,
  parseOrdisSpeakPayload,
} from '../src/ordisModel.ts';

function loadInventoryCardModule(options: {
  native?: boolean;
  clipboardWrite?: (text: string) => Promise<void>;
  execCommand?: (cmd: string) => boolean;
  onEmit?: (event: string, payload: unknown) => void;
  onWindowDispatch?: (event: Event) => void;
}) {
  const source = readFileSync(new URL('../src/InventoryCard.tsx', import.meta.url), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;

  const appendedNodes: Array<Record<string, unknown>> = [];
  const removedNodes: Array<Record<string, unknown>> = [];

  const mockDocument = {
    documentElement: { dataset: {} },
    body: {
      appendChild(node: Record<string, unknown>) {
        appendedNodes.push(node);
        return node;
      },
      removeChild(node: Record<string, unknown>) {
        removedNodes.push(node);
        return node;
      },
    },
    createElement(tag: string) {
      return {
        tagName: tag.toUpperCase(),
        value: '',
        style: {} as Record<string, string>,
        attributes: {} as Record<string, string>,
        setAttribute(k: string, v: string) {
          this.attributes[k] = v;
        },
        focus() {},
        select() {},
      };
    },
    execCommand(cmd: string) {
      return options.execCommand ? options.execCommand(cmd) : false;
    },
  };

  const mockWindow = {
    dispatchEvent(event: Event) {
      options.onWindowDispatch?.(event);
      return true;
    },
    setTimeout,
    clearTimeout,
  };

  const mockNavigator = options.clipboardWrite
    ? { clipboard: { writeText: options.clipboardWrite } }
    : {};

  const exports: Record<string, any> = {};
  const mocks: Record<string, unknown> = {
    './inventoryPriceMetadata': { referencePriceTitle: () => '' },
    './inventoryMarketModel': { inventoryDucatRatio: () => null },
    './UpgradePrices': { __esModule: true, default: () => null },
    './inventoryTrade': { openInventoryTrade: () => {} },
    '@tauri-apps/api/event': {
      emit: async (event: string, payload: unknown) => {
        options.onEmit?.(event, payload);
      },
    },
    './api': { native: Boolean(options.native) },
    './ordisModel': {
      DEFAULT_ORDIS_SPEAK_DURATION_MS,
      NATIVE_ORDIS_SPEAK_EVENT,
      ORDIS_SPEAK_EVENT,
      formatCopiedItemBubble,
    },
    './InventorySale': {
      InventoryTradeContext: React.createContext<Record<string, string>>({}),
      InventoryDucatContext: React.createContext<Record<string, number>>({}),
      InventoryPriceContext: React.createContext<Record<string, number>>({}),
      InventoryPriceMetadataContext: React.createContext<Record<string, unknown>>({}),
      InventorySaleSummary: () => null,
    },
    './FoundryCraftIcon': { __esModule: true, default: () => null },
    './Artwork': { __esModule: true, default: () => React.createElement('img', { alt: '' }) },
  };

  vm.runInNewContext(transpiled, {
    exports,
    console,
    setTimeout,
    clearTimeout,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    document: mockDocument,
    window: mockWindow,
    navigator: mockNavigator,
    require: (name: string) => {
      if (name === 'react') return React;
      if (name === 'react/jsx-runtime') return jsx;
      if (name.endsWith('.css')) return {};
      if (Object.hasOwn(mocks, name)) return mocks[name];
      throw Error(`Unexpected require in InventoryCard.tsx: ${name}`);
    },
  });

  return { exports, appendedNodes, removedNodes };
}

test('ordisModel speak payload parser and copied-item bubble formatter enforce contract', () => {
  assert.equal(ORDIS_SPEAK_EVENT, 'tennoledger-ordis-speak');
  assert.equal(NATIVE_ORDIS_SPEAK_EVENT, 'ordis-speak');
  assert.equal(DEFAULT_ORDIS_SPEAK_DURATION_MS, 3200);

  assert.equal(parseOrdisSpeakPayload(null), null);
  assert.equal(parseOrdisSpeakPayload([]), null);
  assert.equal(parseOrdisSpeakPayload({ text: '   ' }), null);

  assert.deepEqual(
    parseOrdisSpeakPayload({ id: ' speak-1 ', text: '  Hello  ', durationMs: 200, kind: 'scan' }),
    { id: 'speak-1', text: 'Hello', durationMs: 1200, kind: 'scan' },
  );
  assert.deepEqual(
    parseOrdisSpeakPayload({ text: 'Long', durationMs: 99999, kind: 'unknown' }),
    { id: undefined, text: 'Long', durationMs: 12000, kind: 'ready' },
  );
  assert.deepEqual(
    parseOrdisSpeakPayload({ text: 'Default', kind: 'poke' }),
    { id: undefined, text: 'Default', durationMs: DEFAULT_ORDIS_SPEAK_DURATION_MS, kind: 'poke' },
  );

  assert.equal(
    formatCopiedItemBubble('  Wisp Prime  ', false),
    '已复制「Wisp Prime」，可直接粘贴到游戏检索',
  );
  assert.equal(
    formatCopiedItemBubble('  Wisp Prime  ', true),
    'Copied "Wisp Prime" — paste in-game to search',
  );
  assert.equal(formatCopiedItemBubble('   ', false), '');
});

test('copyCardNameAndAnnounce copies via clipboard API and emits deduplicated DOM + Tauri speak events', async () => {
  const copiedValues: string[] = [];
  const domEvents: Array<{ type: string; detail: Record<string, unknown> }> = [];
  const tauriEvents: Array<{ event: string; payload: Record<string, unknown> }> = [];

  const { exports } = loadInventoryCardModule({
    native: true,
    clipboardWrite: async text => {
      copiedValues.push(text);
    },
    onWindowDispatch: ev => {
      domEvents.push({ type: ev.type, detail: (ev as CustomEvent).detail });
    },
    onEmit: (event, payload) => {
      tauriEvents.push({ event, payload: payload as Record<string, unknown> });
    },
  });

  const okZh = await exports.copyCardNameAndAnnounce('  猛毒赋能  ', false);
  assert.equal(okZh, true);
  assert.deepEqual(copiedValues, ['猛毒赋能']);
  assert.equal(domEvents.length, 1);
  assert.equal(tauriEvents.length, 1);
  assert.equal(domEvents[0].type, ORDIS_SPEAK_EVENT);
  assert.equal(tauriEvents[0].event, NATIVE_ORDIS_SPEAK_EVENT);
  assert.equal(domEvents[0].detail.id, tauriEvents[0].payload.id);
  assert.equal(
    domEvents[0].detail.text,
    '已复制「猛毒赋能」，可直接粘贴到游戏检索',
  );
  assert.equal(domEvents[0].detail.kind, 'ready');
  assert.equal(domEvents[0].detail.durationMs, DEFAULT_ORDIS_SPEAK_DURATION_MS);

  const okEn = await exports.copyCardNameAndAnnounce('Arcane Energize', true);
  assert.equal(okEn, true);
  assert.equal(
    domEvents[1].detail.text,
    'Copied "Arcane Energize" — paste in-game to search',
  );
  assert.notEqual(domEvents[0].detail.id, domEvents[1].detail.id);
});

test('copyTextWithFallback uses textarea execCommand when clipboard API fails and skips bubble on failure', async () => {
  const domEvents: Event[] = [];
  const { exports, appendedNodes, removedNodes } = loadInventoryCardModule({
    native: false,
    clipboardWrite: async () => {
      throw new Error('clipboard denied');
    },
    execCommand: cmd => cmd === 'copy',
    onWindowDispatch: ev => {
      domEvents.push(ev);
    },
  });

  const ok = await exports.copyCardNameAndAnnounce('Excalibur Prime', true);
  assert.equal(ok, true);
  assert.equal(appendedNodes.length, 1);
  assert.equal(removedNodes.length, 1);
  assert.equal(appendedNodes[0].value, 'Excalibur Prime');
  assert.equal(domEvents.length, 1);

  const failMod = loadInventoryCardModule({
    native: false,
    execCommand: () => false,
    onWindowDispatch: () => {
      throw new Error('should not emit bubble when copy fails');
    },
  });
  assert.equal(await failMod.exports.copyCardNameAndAnnounce('Volt Prime', true), false);
  assert.equal(await failMod.exports.copyCardNameAndAnnounce('   ', false), false);
});

test('InventoryCard and ArcaneCollectionCard render copyable name buttons inside detail-opening cards', () => {
  const { exports } = loadInventoryCardModule({ native: false });
  const InventoryCard = exports.default;
  const ArcaneCollectionCard = exports.ArcaneCollectionCard;

  const invHtml = renderToStaticMarkup(
    React.createElement(InventoryCard, {
      item: {
        id: 'mod-1',
        name: 'Serration',
        image: 'serration.png',
        category: 'mod',
        mod: { rarity: 'uncommon', fusionLimit: 10 },
      },
      name: '膛线',
      count: 2,
      en: false,
      onOpen: () => {},
    }),
  );
  assert.match(invHtml, /<button type="button" class="inventoryName cardCopyName"/);
  assert.match(invHtml, /title="点击复制名称：膛线"/);

  const arcaneHtml = renderToStaticMarkup(
    React.createElement(ArcaneCollectionCard, {
      item: {
        id: 'arc-1',
        image: 'energize.png',
        category: 'arcane',
        arcane: { maximumRank: 5, category: 'Warframe' },
      },
      name: '充沛赋能',
      progress: { known: true, equivalent: 10, required: 21, remaining: 11, percent: 48, maxed: 0 },
      en: false,
      onOpen: () => {},
    }),
  );
  assert.match(arcaneHtml, /^<article role="button" tabindex="0" class="inventoryArcaneCard"/);
  assert.match(arcaneHtml, /<button type="button" class="inventoryArcaneName cardCopyName"/);
  assert.match(arcaneHtml, /title="点击复制名称：充沛赋能"/);
});

test('Collection, OrdisCompanion, and CSS wire card-name copy and cross-window companion bubble cleanly', () => {
  const collectionSrc = readFileSync(new URL('../src/Collection.tsx', import.meta.url), 'utf8');
  const inventoryCardSrc = readFileSync(new URL('../src/InventoryCard.tsx', import.meta.url), 'utf8');
  const companionSrc = [
    readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisAutonomousDirector.ts', import.meta.url), 'utf8'),
  ].join('\n');
  const parityCss = readFileSync(new URL('../src/inventoryFamilyParity.css', import.meta.url), 'utf8');

  assert.match(
    collectionSrc,
    /className=\{'itemName cardCopyName'\+\(copiedId===i\.id\?' is-copied':''\)\} title=\{L\('点击复制名称：','Click to copy name: '\)\+name\(i\)\} onClick=\{e=>\{e\.stopPropagation\(\);copyItemName\(i\.id,name\(i\)\);\}\}/,
  );
  assert.match(collectionSrc, /className="itemArtwork"[\s\S]*?setDetailMode\('details'\)/);
  assert.match(collectionSrc, /className=\{'componentOrb '[\s\S]*?setInitialPart\(p\.itemId\);setSelected\(i\)/);

  assert.match(companionSrc, /window\.addEventListener\(ORDIS_SPEAK_EVENT, onBrowserSpeak\)/);
  assert.match(companionSrc, /listen<unknown>\(NATIVE_ORDIS_SPEAK_EVENT,/);
  assert.match(companionSrc, /seenSpeakIdsRef\.current/);
  assert.match(companionSrc, /wakeIfDozing\(\)/);
  assert.match(companionSrc, /showBubble\(parsed\.kind, \{ text: parsed\.text \}, parsed\.durationMs, false\)/);

  assert.match(parityCss, /\.cardCopyName\{/);
  assert.match(parityCss, /\.cardCopyName\.is-copied/);
  assert.match(parityCss, /\.inventoryArcaneCard \.inventoryArcaneName\{/);

  assert.doesNotMatch(inventoryCardSrc, /console\.log\s*\(/);
  assert.doesNotMatch(inventoryCardSrc, /<select[\s>]/i);
});
