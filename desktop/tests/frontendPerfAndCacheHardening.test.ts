import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as bountyModel from '../src/bountyModel.ts';
import * as staticDataCache from '../src/staticDataCache.ts';
import * as routineModel from '../src/routineModel.ts';
import * as worldRailModel from '../src/worldRailModel.ts';
import * as ordisReactionModel from '../src/ordisReactionModel.ts';
import {
  loadAssistantStaticData,
  resetAssistantStaticDataCache,
} from '../src/assistantRuntime.ts';
import {
  analyzeInventoryValue,
  getDailySnapshot,
  planFarming,
  type AssistantContext,
} from '../src/assistantModel.ts';
import { runAssistantPlanner } from '../src/assistantDataModel.ts';

function loadTsModule(
  relativePath: string,
  mocks: Record<string, unknown>,
  globals: Record<string, unknown> = {},
): Record<string, unknown> {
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
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(transpiled, {
    exports,
    URL,
    URLSearchParams,
    Event,
    CustomEvent,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    ...globals,
    require: (name: string) => {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      throw new Error(`Unexpected require in ${relativePath}: ${name}`);
    },
  });
  return exports;
}

function createFakeStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function createHookHarness() {
  const states: unknown[] = [];
  const setCounts: number[] = [];
  const refs: Array<{ current: unknown }> = [];
  const cleanups: Array<() => void> = [];
  let stateIdx = 0;
  let refIdx = 0;

  const reactMock = {
    useState<T>(init: T | (() => T)) {
      const idx = stateIdx++;
      if (idx >= states.length) {
        states.push(typeof init === 'function' ? (init as () => T)() : init);
        setCounts.push(0);
      }
      const setter = (next: T | ((prev: T) => T)) => {
        setCounts[idx]++;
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
    useEffect(fn: () => void | (() => void)) {
      const cleanup = fn();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    },
  };

  return {
    reactMock,
    getState: (idx: number) => states[idx],
    getSetCount: (idx: number) => setCounts[idx] ?? 0,
    cleanupAll: () => {
      for (const fn of cleanups.splice(0)) fn();
    },
  };
}

test('nextBountyBoundaryMs finds earliest future activation/expiry and Bounties decouples 1Hz tick', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  const syn = {
    tag: 'CetusSyndicate',
    nameZh: '希图斯',
    nameEn: 'Cetus',
    hubZh: '夜灵平野',
    hubEn: 'Plains of Eidolon',
    rotatesRewards: true,
    rotation: 'A' as const,
    vaultRotation: null,
    activation: '2026-12-06T11:00:00Z',
    expiry: '2026-12-06T13:30:00Z',
    jobs: [
      {
        id: 'j1',
        activation: '2026-12-06T11:00:00Z',
        expiry: '2026-12-06T12:45:00Z',
      },
      {
        id: 'j2',
        activation: '2026-12-06T12:15:00Z',
        expiry: '2026-12-06T14:00:00Z',
      },
    ],
  } as unknown as bountyModel.BountySyndicate;

  assert.equal(bountyModel.nextBountyBoundaryMs([syn], now), Date.parse('2026-12-06T12:15:00Z'));
  assert.equal(
    bountyModel.nextBountyBoundaryMs([syn], Date.parse('2026-12-06T12:15:00Z')),
    Date.parse('2026-12-06T12:45:00Z'),
  );
  assert.equal(bountyModel.nextBountyBoundaryMs([syn], Date.parse('2026-12-06T14:00:00Z')), null);
  assert.equal(bountyModel.nextBountyBoundaryMs([], now), null);

  const useBountiesSrc = fs.readFileSync(new URL('../src/useBounties.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(useBountiesSrc, /setInterval\(/);
  assert.match(useBountiesSrc, /nextBountyBoundaryMs\(/);

  const bountiesSrc = fs.readFileSync(new URL('../src/Bounties.tsx', import.meta.url), 'utf8');
  assert.match(bountiesSrc, /function BountyCycleStrip\(/);
});

test('useBounties static loaders recover cleanly after transient fetch failures', async () => {
  let iconCalls = 0;
  let iconShouldFail = true;
  let catalogCalls = 0;
  let catalogShouldFail = true;

  const fakeFetch = async (url: string) => {
    if (url === '/catalog.json') {
      iconCalls++;
      if (iconShouldFail) return { ok: false, status: 503, json: async () => ({}) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            {
              id: '/Lotus/Weapons/FrostPrime',
              image: '/reference/artwork/frost.webp',
              displayParts: [{ itemId: '/Lotus/Parts/FrostChassis' }],
              recipe: { parts: [{ itemId: '/Lotus/Parts/FrostBp' }] },
            },
          ],
        }),
      };
    }
    if (url === '/bounty-catalog.json') {
      catalogCalls++;
      if (catalogShouldFail) throw new Error('network down');
      return {
        ok: true,
        status: 200,
        json: async () => ({ schemaVersion: 1, syndicates: [], decks: {}, jobs: {}, challenges: {}, allies: {} }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const mod = loadTsModule(
    '../src/useBounties.ts',
    {
      react: { useEffect: () => {}, useMemo: (f: () => unknown) => f(), useState: (v: unknown) => [v, () => {}] },
      './api': { native: false },
      './useMarketPrices': { useMarketPrices: () => ({ snapshot: null, loading: false, error: '' }) },
      './WorldProvider': { useWorld: () => ({}), worldQA: false },
      './bountyModel': bountyModel,
      './notificationSound': { playNotificationChime: async () => true, unlockNotificationAudio: () => {} },
    },
    { fetch: fakeFetch },
  );

  const loadIcons = mod.loadBountyItemIcons as () => Promise<Record<string, string>>;
  const loadCatalog = mod.loadBountyCatalog as () => Promise<bountyModel.BountyCatalog | null>;
  const clearCaches = mod.clearBountyStaticCaches as () => void;

  clearCaches();
  const failedIcons = await loadIcons();
  assert.deepEqual({ ...failedIcons }, {});
  assert.equal(iconCalls, 1);

  iconShouldFail = false;
  const recoveredIcons = await loadIcons();
  assert.equal(iconCalls, 2);
  assert.equal(recoveredIcons['/Lotus/Weapons/FrostPrime'], '/reference/artwork/frost.webp');
  assert.equal(recoveredIcons['/Lotus/Parts/FrostChassis'], '/reference/artwork/frost.webp');
  assert.equal(recoveredIcons['/Lotus/Parts/FrostBp'], '/reference/artwork/frost.webp');

  const cachedIcons = await loadIcons();
  assert.equal(iconCalls, 2);
  assert.equal(cachedIcons, recoveredIcons);

  assert.equal(await loadCatalog(), null);
  assert.equal(catalogCalls, 1);
  catalogShouldFail = false;
  assert.ok(await loadCatalog());
  assert.equal(catalogCalls, 2);
  clearCaches();
});

test('useRoutineAdvisor static cache recovers after partial/full failure and syncs SessionActivityCompletions across windows', async () => {
  staticDataCache.clearStaticDataCache();
  const origFetch = globalThis.fetch;
  let catalogCalls = 0;
  let syndicateCalls = 0;
  let catalogFail = true;

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url === '/catalog.json') {
      catalogCalls++;
      if (catalogFail) return { ok: false, status: 503, json: async () => ({}) } as Response;
      return { ok: true, status: 200, json: async () => ({ items: [{ id: '/Lotus/Test', name: 'Test' }] }) } as Response;
    }
    if (url === '/syndicate-catalog.json') {
      syndicateCalls++;
      return { ok: true, status: 200, json: async () => ({ items: [{ id: 'Ostrons' }] }) } as Response;
    }
    return { ok: false, status: 404, json: async () => ({}) } as Response;
  }) as typeof fetch;

  const fakeWindow = new EventTarget();
  const fakeStorage = createFakeStorage();
  const tauriListeners = new Map<string, Array<(event: { payload: unknown }) => void>>();
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const harness = createHookHarness();

  try {
    const mod = loadTsModule(
      '../src/useRoutineAdvisor.ts',
      {
        react: harness.reactMock,
        '@tauri-apps/api/event': {
          emit: async (event: string, payload: unknown) => {
            emitted.push({ event, payload });
            for (const fn of tauriListeners.get(event) ?? []) {
              fn({ payload });
            }
          },
          listen: async (event: string, cb: (e: { payload: unknown }) => void) => {
            const list = tauriListeners.get(event) ?? [];
            list.push(cb);
            tauriListeners.set(event, list);
            return () => {
              const curr = tauriListeners.get(event) ?? [];
              tauriListeners.set(event, curr.filter(fn => fn !== cb));
            };
          },
        },
        './api': { native: true },
        './AccountProvider': { useAccounts: () => ({ scope: 'acc-alpha' }) },
        './useArbitrations': { useWorldNodes: () => ({}) },
        './useCollectionSnapshot': { useCollectionSnapshot: () => null },
        './WorldProvider': { useWorld: () => ({ status: { sortie: { id: 'sortie-1' }, archonHunt: { id: 'archon-1' }, subscriptions: {} } }) },
        './staticDataCache': staticDataCache,
        './worldRailModel': worldRailModel,
        './routineModel': routineModel,
      },
      { window: fakeWindow, localStorage: fakeStorage },
    );

    const loadStatic = mod.loadRoutineStaticData as () => Promise<{ catalog: unknown[]; syndicates: unknown[] }>;
    const resetStatic = mod.resetRoutineStaticCache as () => void;
    const sessionKey = mod.sessionActivityKey as (scope: string) => string;
    const applyEvent = mod.applySessionActivityEvent as (
      base: routineModel.SessionActivityCompletions,
      payload: { capturedAt?: string; kind?: string; stage?: number; tag?: string },
      nowMs: number,
      sortieKey: string,
      archonKey: string,
    ) => routineModel.SessionActivityCompletions;
    const useRoutineAdvisor = mod.useRoutineAdvisor as (en: boolean, opts?: { enabled?: boolean }) => unknown;

    resetStatic();
    const first = await loadStatic();
    assert.equal(first.catalog.length, 0);
    assert.equal(first.syndicates.length, 1);
    assert.equal(catalogCalls, 1);
    assert.equal(syndicateCalls, 1);

    catalogFail = false;
    const second = await loadStatic();
    assert.equal(second.catalog.length, 1);
    assert.equal(second.syndicates.length, 1);
    assert.equal(catalogCalls, 2);
    assert.equal(syndicateCalls, 1);

    const third = await loadStatic();
    assert.equal(third.catalog.length, 1);
    assert.equal(catalogCalls, 2);
    assert.equal(syndicateCalls, 1);

    const nowMs = Date.parse('2026-12-06T12:00:00Z');
    const base: routineModel.SessionActivityCompletions = {
      dayKey: routineModel.utcDayKey(nowMs),
      weekKey: routineModel.utcWeekKey(nowMs),
      sortieKey: 'sortie-1',
      sortieStages: [],
      archonKey: 'archon-1',
      archonStages: [],
      hardDailyTags: [],
      updatedAt: null,
    };
    const afterStage1 = applyEvent(base, { kind: 'sortie', stage: 1, capturedAt: '2026-12-06T12:01:00Z' }, nowMs, 'sortie-1', 'archon-1');
    assert.deepEqual([...afterStage1.sortieStages], [1]);
    const duplicateStage1 = applyEvent(afterStage1, { kind: 'sortie', stage: 1, capturedAt: '2026-12-06T12:05:00Z' }, nowMs + 240_000, 'sortie-1', 'archon-1');
    assert.equal(duplicateStage1, afterStage1);

    useRoutineAdvisor(false, { enabled: false });

    const gameHandlers = tauriListeners.get('game-activity-completed') ?? [];
    assert.equal(gameHandlers.length, 1);
    gameHandlers[0]({ payload: { accountScope: 'acc-alpha', kind: 'sortie', stage: 2, capturedAt: '2026-12-06T12:02:00Z' } });

    const persisted = JSON.parse(fakeStorage.getItem(sessionKey('acc-alpha')) ?? 'null');
    assert.deepEqual([...persisted.sortieStages], [2]);
    assert.ok(emitted.some(e => e.event === 'routine-session-activity-updated'));

    // Cross-window storage event updates sessionActivity state (state index 6 in useRoutineAdvisor)
    const updatedFromOtherWindow = { ...persisted, sortieStages: [2, 3], updatedAt: '2026-12-06T12:10:00Z' };
    fakeStorage.setItem(sessionKey('acc-alpha'), JSON.stringify(updatedFromOtherWindow));
    const storageEvt = new Event('storage') as StorageEvent;
    Object.defineProperty(storageEvt, 'key', { value: sessionKey('acc-alpha') });
    fakeWindow.dispatchEvent(storageEvt);

    const sessionState = harness.getState(6) as routineModel.SessionActivityCompletions;
    assert.deepEqual([...sessionState.sortieStages], [2, 3]);

    harness.cleanupAll();
    resetStatic();
  } finally {
    staticDataCache.clearStaticDataCache();
    globalThis.fetch = origFetch;
  }
});

test('useOrdisReactionPrefs deduplicates identical window, storage, and Tauri events to a single state update', async () => {
  const fakeWindow = new EventTarget();
  const fakeStorage = createFakeStorage();
  const tauriListeners = new Map<string, Array<(event: { payload: unknown }) => void>>();
  const harness = createHookHarness();

  const mod = loadTsModule(
    '../src/useOrdisReactionPrefs.ts',
    {
      react: harness.reactMock,
      '@tauri-apps/api/event': {
        emit: async (event: string, payload: unknown) => {
          for (const fn of tauriListeners.get(event) ?? []) {
            fn({ payload });
          }
        },
        listen: async (event: string, cb: (e: { payload: unknown }) => void) => {
          const list = tauriListeners.get(event) ?? [];
          list.push(cb);
          tauriListeners.set(event, list);
          return () => {
            const curr = tauriListeners.get(event) ?? [];
            tauriListeners.set(event, curr.filter(fn => fn !== cb));
          };
        },
      },
      './api': { native: true },
      './ordisReactionModel': ordisReactionModel,
    },
    { window: fakeWindow, localStorage: fakeStorage },
  );

  const useOrdisReactionPrefs = mod.useOrdisReactionPrefs as () => {
    prefs: ordisReactionModel.OrdisReactionPreferences;
    update: (patch: Partial<ordisReactionModel.OrdisReactionPreferences>) => void;
    reset: () => void;
  };
  const useOrdisLiveReaction = mod.useOrdisLiveReaction as () => ordisReactionModel.OrdisReactionEvent | null;
  const broadcastLive = mod.broadcastOrdisLiveReaction as (r: ordisReactionModel.OrdisReactionEvent | null) => void;

  const hook = useOrdisReactionPrefs();
  assert.equal(harness.getSetCount(0), 0);

  // update() triggers localStorage + window event + Tauri emit + direct applyPrefs; plus simulate storage event
  hook.update({ platGainMin: 250 });
  const storageEvt = new Event('storage') as StorageEvent;
  Object.defineProperty(storageEvt, 'key', { value: ordisReactionModel.ORDIS_REACTION_PREFS_KEY });
  fakeWindow.dispatchEvent(storageEvt);
  await Promise.resolve();

  assert.equal(harness.getSetCount(0), 1);
  assert.equal((harness.getState(0) as ordisReactionModel.OrdisReactionPreferences).platGainMin, 250);

  // Firing duplicate events with unchanged value must cause 0 additional setState calls
  fakeWindow.dispatchEvent(new Event(ordisReactionModel.ORDIS_REACTION_PREFS_EVENT));
  fakeWindow.dispatchEvent(storageEvt);
  for (const fn of tauriListeners.get('ordis-reaction-prefs-updated') ?? []) {
    fn({ payload: { prefs: harness.getState(0) } });
  }
  assert.equal(harness.getSetCount(0), 1);

  useOrdisLiveReaction();
  assert.equal(harness.getSetCount(1), 0);
  broadcastLive({
    id: 'rx-1',
    kind: 'trade_profit',
    text: 'Profit!',
    mood: 'happy',
    atMs: 123456,
  } as unknown as ordisReactionModel.OrdisReactionEvent);
  await Promise.resolve();
  assert.equal(harness.getSetCount(1), 1);

  harness.cleanupAll();
});

test('loadAssistantStaticData fetches wm-prices.json directly and never fetches market-prices.json', async () => {
  resetAssistantStaticDataCache();
  const origFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    requestedUrls.push(url);
    if (url === '/catalog.json') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ items: [{ id: '/Lotus/Test/Item', name: 'Test Item', zh: '测试' }] }),
      } as Response;
    }
    if (url === '/wm-prices.json') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ rows: [{ slug: 'test_item', gameRef: '/Lotus/Test/Item', unitPrice: 42 }] }),
      } as Response;
    }
    return { ok: true, status: 200, json: async () => ({}) } as Response;
  }) as typeof fetch;

  try {
    const data = await loadAssistantStaticData();
    assert.ok(requestedUrls.includes('/wm-prices.json'));
    assert.equal(requestedUrls.includes('/market-prices.json'), false);
    assert.equal(data.marketPrices.test_item, 42);
    assert.equal(data.marketPrices['/Lotus/Test/Item'], 42);
  } finally {
    resetAssistantStaticDataCache();
    globalThis.fetch = origFetch;
  }
});

test('empty zh strings safely fall back to non-empty names across assistant models and bountyModel', () => {
  const ctx: AssistantContext = {
    catalog: [
      {
        id: '/Lotus/Powersuits/Frost/FrostPrime',
        name: 'Frost Prime',
        zh: '',
        category: 'Warframes',
        prime: true,
        recipe: {
          output: 1,
          parts: [{ itemId: '/Lotus/Types/Items/Gems/Deimos/DeimosCommonOreAItem', quantity: 10 }],
        },
      },
      {
        id: '/Lotus/Types/Items/Gems/Deimos/DeimosCommonOreAItem',
        name: 'Adramalium',
        zh: '   ',
        category: 'Resources',
      },
    ],
    farmCatalog: [
      {
        id: '/Lotus/Powersuits/Frost/FrostPrime',
        name: 'Frost Prime',
        zh: '冰霜 Prime',
        category: 'Warframes',
        drops: [],
      } as unknown as NonNullable<AssistantContext['farmCatalog']>[number],
    ],
    inventorySets: [
      {
        id: 'set:frost_prime',
        slug: 'frost_prime_set',
        parentId: '/Lotus/Powersuits/Frost/FrostPrime',
        name: 'Frost Prime Set',
        zh: '',
        parts: [{ itemId: '/Lotus/Powersuits/Frost/FrostPrime', quantity: 1 }],
      },
    ],
    demandCatalog: {
      ids: ['/Lotus/Powersuits/Frost/FrostPrime', '/Lotus/Types/Items/Gems/Deimos/DeimosCommonOreAItem'],
      resourceIds: ['/Lotus/Types/Items/Gems/Deimos/DeimosCommonOreAItem'],
      blueprintIds: [],
      goalIds: ['/Lotus/Powersuits/Frost/FrostPrime'],
      recipes: {
        '/Lotus/Powersuits/Frost/FrostPrime': {
          output: 1,
          parts: [{ itemId: '/Lotus/Types/Items/Gems/Deimos/DeimosCommonOreAItem', quantity: 10 }],
        },
      },
    },
    inventory: {
      complete: true,
      counts: { '/Lotus/Powersuits/Frost/FrostPrime': 0 },
      favorites: ['/Lotus/Powersuits/Frost/FrostPrime'],
    },
    marketPrices: { frost_prime_set: 100 },
    defaultLang: 'zh',
  };

  const snap = getDailySnapshot(ctx, { lang: 'zh', now: Date.parse('2026-12-06T12:00:00Z') });
  const favPriority = snap.suggestedPriorities.find(p => p.kind === 'favorites');
  assert.ok(favPriority);
  assert.equal(favPriority.detail, 'Frost Prime');

  const farm = planFarming(ctx, { itemIds: ['/Lotus/Powersuits/Frost/FrostPrime'], lang: 'zh' });
  assert.equal(farm.goals[0].zh, '冰霜 Prime');

  const mining = runAssistantPlanner(ctx, { domain: 'mining', lang: 'zh' });
  assert.equal(mining.domain, 'mining');
  if (mining.domain === 'mining' && mining.result.topMissingMinerals.length > 0) {
    assert.ok(mining.result.topMissingMinerals[0].usedByGoals.includes('Frost Prime'));
  }

  const val = analyzeInventoryValue(
    {
      ...ctx,
      catalog: [
        { id: '/Lotus/Powersuits/Frost/FrostPrime', name: 'Frost Prime', zh: '冰霜 Prime', category: 'Warframes' },
      ],
      inventory: { complete: true, counts: { '/Lotus/Powersuits/Frost/FrostPrime': 1 } },
    },
    { lang: 'zh' },
  );
  assert.equal(val.completeSellableSets[0]?.zh, '冰霜 Prime');

  assert.equal(
    bountyModel.formatBountyInlineChipName({ zh: '', en: 'Augur Secrets', quantity: 1 }, false),
    'Augur Secrets',
  );
  const challengeCatalog: bountyModel.BountyCatalog = {
    schemaVersion: 1,
    syndicates: [],
    decks: {},
    jobs: {},
    challenges: {
      '/Lotus/Types/Challenges/Zariman/TestChallenge': {
        zh: '',
        en: 'Kill 20 Enemies',
        descZh: '',
        descEn: 'Desc',
      },
    },
    allies: {},
  };
  const groups = bountyModel.listSyndicateChallengeGroups(challengeCatalog, 'ZarimanSyndicate');
  assert.equal(groups[0].zh, 'Kill 20 Enemies');
  const toggled = bountyModel.toggleBountyChallengeExclusion(
    [],
    {
      syndicate: 'ZarimanSyndicate',
      tierKey: 'tier5',
      missionType: 'Extermination',
      challengeId: '/Lotus/Types/Challenges/Zariman/TestChallenge',
      challengeZh: '',
      challengeEn: 'Kill 20 Enemies',
    },
    challengeCatalog,
  );
  assert.equal(toggled.challengeTitleZh, 'Kill 20 Enemies');

  const subDesc = bountyModel.describeBountySubscription(
    bountyModel.createBountySubscription({
      syndicate: 'CetusSyndicate',
      tierKey: 'tier4',
      rarity: 'rare',
      itemId: '/Lotus/Mod/AugurSecrets',
      itemNameZh: '',
      itemNameEn: 'Augur Secrets',
    }),
    null,
    false,
  );
  assert.equal(subDesc.title, 'Augur Secrets');
});

test('RivenMarket, Bounties, TradeHistory, and TradeRankings obey UI standards and portal modals', () => {
  const read = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

  const rivenSrc = read('../src/RivenMarket.tsx');
  assert.doesNotMatch(rivenSrc, /maskImage|WebkitMaskImage/);
  assert.doesNotMatch(rivenSrc, /tab==='sniper'\?'Riven sniper'/);
  assert.match(rivenSrc, /L\('紫卡监控器','Riven sniper'\)/);
  assert.match(rivenSrc, /createPortal\(/);
  assert.match(rivenSrc, /itemName\(/);
  assert.doesNotMatch(rivenSrc, /\.zh\s*\?\?\s*(?!''|"")/);

  const bountiesSrc = read('../src/Bounties.tsx');
  assert.match(bountiesSrc, /createPortal\(/);

  const tradeHistorySrc = read('../src/TradeHistory.tsx');
  assert.doesNotMatch(tradeHistorySrc, /\.zh\s*\?\?\s*(?!''|"")/);
  assert.match(tradeHistorySrc, /itemName\(/);

  const tradeRankingsSrc = read('../src/TradeRankings.tsx');
  assert.doesNotMatch(tradeRankingsSrc, /\.zh\s*\?\?\s*(?!''|"")/);
  assert.match(tradeRankingsSrc, /itemName\(/);
});
