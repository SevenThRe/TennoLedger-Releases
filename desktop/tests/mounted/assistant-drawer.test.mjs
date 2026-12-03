import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { build } = require('esbuild');

// ---------------------------------------------------------------------------
// Bundle 1: Real AssistantDrawer + MarketPlanCard + ResultCardRenderer + SessionHistoryPopover
// ---------------------------------------------------------------------------
const drawerBuilt = await build({
  stdin: {
    contents: `import React from 'react';
import { createRoot } from 'react-dom/client';
import { MotionProvider } from './MotionProvider';
import AssistantDrawer from './AssistantDrawer';

function App() {
  const [reqSession, setReqSession] = React.useState(null);
  window.setRequestedSession = setReqSession;
  return (
    <MotionProvider>
      <AssistantDrawer
        open={true}
        onClose={() => {}}
        activePage="market"
        requestedSession={reqSession}
        onConsumeRequestedSession={() => setReqSession(null)}
        onNavigate={() => {}}
      />
    </MotionProvider>
  );
}
createRoot(document.getElementById('root')).render(<App />);`,
    resolveDir: fileURLToPath(new URL('../../src/', import.meta.url)),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  plugins: [
    {
      name: 'zod-cjs-resolve',
      setup(b) {
        b.onResolve({ filter: /^zod$/ }, () => ({
          path: require.resolve('zod'),
        }));
      },
    },
    {
      name: 'asset-stub',
      setup(b) {
        b.onResolve({ filter: /\.(css|png|jpg|jpeg|webp|svg|riv|wasm)(\?.*)?$/ }, a => ({ path: a.path, namespace: 'asset-stub' }));
        b.onLoad({ filter: /.*/, namespace: 'asset-stub' }, a => ({
          loader: 'js',
          contents: a.path.endsWith('.css') ? '' : 'export default "";',
        }));
      },
    },
    {
      name: 'drawer-boundaries',
      setup(b) {
        b.onResolve(
          {
            filter:
              /^(\.\.?\/.*)?(api|assistantClient|assistantMarketRuntime|assistantRuntime|sessionRuntime|AccountProvider|WorldProvider|useCollectionSnapshot|useMarketPrices|useTodos|useOrdisAppearance|useOrdisReactionPrefs|todoRuntime)(\.tsx?|\.js)?$|^(react-i18next|@tauri-apps\/api\/core|@tauri-apps\/api\/event)$/,
          },
          a => ({ path: a.path, namespace: 'mock' }),
        );
        b.onLoad({ filter: /.*/, namespace: 'mock' }, a => {
          const base = a.path.replace(/^.*\//, '').replace(/\.(tsx?|js)$/, '');
          switch (base) {
            case 'api':
              return {
                loader: 'js',
                contents: 'export const native = true; export const loadLedger = async () => null;',
              };
            case 'assistantClient':
              return {
                loader: 'js',
                contents: `
                  export const runAssistantTurnStream = (...args) => window.mockRunStream(...args);
                  export const fetchProviderModels = (...args) => window.mockFetchModels ? window.mockFetchModels(...args) : Promise.resolve({ models: [], source: 'remote', fetchedAt: '' });
                  export const testAssistantConnection = async () => ({ ok: true, latencyMs: 1, reply: 'OK', toolCalling: 'supported' });
                `,
              };
            case 'assistantMarketRuntime':
              return {
                loader: 'js',
                contents: `
                  export const executeMarketOrderPlan = (...args) => window.mockExecutePlan(...args);
                  export const createTauriMarketProvider = () => ({ getSession: async () => ({ connected: false, platform: 'pc' }), getBook: async () => [] });
                `,
              };
            case 'assistantRuntime':
              return {
                loader: 'js',
                contents: `
                  export const listSavedAssistantKeyProfiles = async () => ['deepseek'];
                  export const listEnvAssistantKeyProfiles = async () => ({});
                  export const migrateLegacyAssistantKey = async () => {};
                  export const saveAssistantProfileKey = async () => {};
                  export const clearAssistantProfileKey = async () => {};
                  export const loadAssistantStaticData = () => window.mockLoadStaticData();
                  export const buildLiveAssistantContext = () => ({ catalog: [], relics: [], defaultLang: 'en' });
                  export const createTauriAssistantHooks = () => ({});
                `,
              };
            case 'sessionRuntime':
              return {
                loader: 'js',
                contents: `
                  export const createSessionId = () => 'sess-mounted-1';
                  export const deriveSessionTitle = t => t.slice(0, 24) || 'Chat';
                  export const listAssistantSessions = (...args) => window.mockListSessions(...args);
                  export const loadAssistantSession = (...args) => window.mockLoadSession ? window.mockLoadSession(...args) : Promise.resolve(null);
                  export const saveAssistantTurn = (...args) => window.mockSaveTurn(...args);
                  export const updateAssistantMessageCards = async () => {};
                  export const renameAssistantSession = async () => {};
                  export const pinAssistantSession = async () => {};
                  export const deleteAssistantSession = async () => {};
                  export const truncateAssistantSessionFrom = async () => {};
                `,
              };
            case 'AccountProvider':
              return { loader: 'js', contents: 'export const useAccounts = () => ({ scope: "acc-1" });' };
            case 'WorldProvider':
              return {
                loader: 'js',
                resolveDir: fileURLToPath(new URL('../../src/', import.meta.url)),
                contents: `import { emptyWorld } from './worldModel'; const EMPTY = emptyWorld(); export const worldQA = false; export const useWorld = () => ({ status: EMPTY, loaded: true, busy: false, testing: false, testNotice: async () => null, testBountyNotice: async () => null, save: async () => {} });`,
              };
            case 'useCollectionSnapshot':
              return { loader: 'js', contents: 'export const useCollectionSnapshot = () => null;' };
            case 'useMarketPrices':
              return { loader: 'js', contents: 'export const useMarketPrices = () => ({ snapshot: null });' };
            case 'useTodos':
              return {
                loader: 'js',
                contents: `
                  const EMPTY_COUNTS = { totalCount: 0, readyNowCount: 0, triggeredNowCount: 0, anytimeCount: 0, waitingCount: 0, completedCount: 0 };
                  const EMPTY_TODOS = [];
                  const NOOP = () => {};
                  export const useTodos = () => ({
                    scope: 'acc-1',
                    todos: EMPTY_TODOS,
                    evaluatedTodos: EMPTY_TODOS,
                    sortedForHud: EMPTY_TODOS,
                    counts: EMPTY_COUNTS,
                    loaded: true,
                    nowMs: Date.now(),
                    error: '',
                    addTodo: NOOP,
                    updateTodo: NOOP,
                    removeTodo: NOOP,
                    stepTodo: NOOP,
                    toggleTodo: NOOP,
                    reorderTodoList: NOOP,
                    clearCompleted: NOOP,
                    replaceTodos: NOOP,
                  });
                `,
              };
            case 'useOrdisAppearance':
              return { loader: 'js', contents: 'export const useOrdisAppearance = () => [{ variant: "classic" }, () => {}];' };
            case 'useOrdisReactionPrefs':
              return { loader: 'js', contents: 'export const useOrdisLiveReaction = () => null; export const broadcastOrdisLiveReaction = () => {};' };
            case 'todoRuntime':
              return {
                loader: 'js',
                contents: 'export const isTodoHudOpen = async () => false; export const openTodoHud = async () => {}; export const toggleTodoHud = async () => false; export const subscribeTodoHudState = () => () => {};',
              };
            case 'react-i18next':
              return { loader: 'js', contents: 'export const useTranslation = () => ({ i18n: { language: "en" } });' };
            case 'core':
              return { loader: 'js', contents: 'export const invoke = async () => null; export class Channel {};' };
            case 'event':
              return { loader: 'js', contents: 'export const listen = async () => () => {}; export const emit = async () => {}; export const emitTo = async () => {};' };
            default:
              return { loader: 'js', contents: '' };
          }
        });
      },
    },
  ],
});

// ---------------------------------------------------------------------------
// Bundle 2: Real MissingPurchaseCard + BuildLoadoutCard for FE-09 checks
// ---------------------------------------------------------------------------
const cardsBuilt = await build({
  stdin: {
    contents: `import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionProvider } from './MotionProvider';
import MissingPurchaseCard from './assistant/ui/MissingPurchaseCard';
import BuildLoadoutCard from './assistant/ui/BuildLoadoutCard';

function Harness() {
  const [purchaseItems, setPurchaseItems] = useState(window.initialPurchaseItems);
  window.setPurchaseItems = setPurchaseItems;
  return (
    <MotionProvider>
      <div id="purchase-wrap">
        <MissingPurchaseCard title="Queue" initialItems={purchaseItems} initialPlayerPlatinum={500} en={true} />
      </div>
      <div id="loadout-wrap">
        <BuildLoadoutCard loadout={window.initialLoadout} accountScope="acc-1" en={true} />
      </div>
    </MotionProvider>
  );
}
createRoot(document.getElementById('root')).render(<Harness />);`,
    resolveDir: fileURLToPath(new URL('../../src/', import.meta.url)),
    loader: 'tsx',
  },
  bundle: true,
  write: false,
  format: 'iife',
  jsx: 'automatic',
  plugins: [
    {
      name: 'css-stub',
      setup(b) {
        b.onResolve({ filter: /\.css$/ }, a => ({ path: a.path, namespace: 'css-stub' }));
        b.onLoad({ filter: /.*/, namespace: 'css-stub' }, () => ({ loader: 'js', contents: '' }));
      },
    },
    {
      name: 'cards-boundaries',
      setup(b) {
        b.onResolve(
          {
            filter:
              /^(\.\.\/\.\.\/api(\.ts)?|\.\.\/\.\.\/useCollectionSnapshot(\.ts)?|\.\.\/loadoutRuntime(\.ts)?|@tauri-apps\/api\/event)$/,
          },
          a => ({ path: a.path, namespace: 'mock' }),
        );
        b.onLoad({ filter: /.*/, namespace: 'mock' }, a => {
          if (a.path.includes('api/event')) {
            return {
              loader: 'js',
              contents: `export const listen = async (ev, cb) => { window.eventListeners[ev] = cb; return () => { delete window.eventListeners[ev]; }; };`,
            };
          }
          if (a.path.endsWith('/api') || a.path.endsWith('/api.ts')) {
            return { loader: 'js', contents: 'export const native = true;' };
          }
          if (a.path.includes('useCollectionSnapshot')) {
            return { loader: 'js', contents: 'export const useCollectionSnapshot = () => null;' };
          }
          return {
            loader: 'js',
            contents: `
              export const saveAdoptedLoadout = (...args) => window.mockSaveAdopted(...args);
              export const fetchMissingPurchaseQuotes = async () => [];
              export const openLoadoutInBuilder = draft => { window.openedInBuilder = draft; };
            `,
          };
        });
      },
    },
  ],
});

const tick = (ms = 40) => new Promise(r => setTimeout(r, ms));

function setupDom() {
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'http://localhost/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  w.matchMedia = () => ({
    matches: true,
    media: '',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
  w.HTMLElement.prototype.scrollTo = () => {};
  w.fetch = async url => ({
    ok: true,
    json: async () => (String(url).includes('syndicates') ? [] : { items: [] }),
  });
  w.Element.prototype.getAnimations = () => [];
  w.HTMLElement.prototype.getAnimations = () => [];
  w.Document.prototype.getAnimations = () => [];
  if (w.ShadowRoot) w.ShadowRoot.prototype.getAnimations = () => [];
  if (w.Node) w.Node.prototype.getAnimations = () => [];
  return { dom, w };
}

function makeSamplePlanCard() {
  return {
    kind: 'market_plan',
    id: 'wfm-plan:plan-fe01',
    plan: {
      planId: 'plan-fe01',
      accountLabel: 'TennoTester',
      platform: 'pc',
      summaryZh: '创建 1 条卖单',
      summaryEn: 'Create 1 sell order',
      operations: [
        {
          opId: 'op-1',
          kind: 'create',
          orderType: 'sell',
          itemNameEn: 'Galvanized Chamber',
          itemNameZh: '镀层膛室',
          slug: 'galvanized_chamber',
          wfmItemId: 'wfm-gc',
          platinum: 25,
          quantity: 1,
          visible: true,
          warnings: [],
        },
      ],
      rejected: [],
    },
  };
}

// ---------------------------------------------------------------------------
// Scenario 1 (FE-01 P0 + FE-04 SessionHistoryPopover disabled while streaming)
// ---------------------------------------------------------------------------
{
  const { dom, w } = setupDom();
  let resolveStream;
  let executeCalls = 0;
  const savedTurns = [];
  const planCard = makeSamplePlanCard();

  w.mockLoadStaticData = async () => ({ catalog: [], relics: [] });
  w.mockListSessions = async () => [
    { id: 'sess-existing', accountScope: 'acc-1', title: 'Prior Chat', pinned: false, messageCount: 2, createdAtMs: 1, updatedAtMs: 1 },
  ];
  w.mockSaveTurn = async (scope, session, msgs) => {
    savedTurns.push({ scope, session, msgs });
  };
  w.mockExecutePlan = async () => {
    executeCalls += 1;
    return {
      receipts: [
        {
          opId: 'op-1',
          status: 'succeeded',
          messageZh: '已上架',
          messageEn: 'Order posted',
        },
      ],
    };
  };
  w.mockRunStream = async params => {
    // Emit MarketPlanCard mid-stream while text is still streaming!
    params.onCardsUpdate?.([planCard]);
    params.onTextDelta?.('Drafting', 'Drafting order summary...');
    return await new Promise(resolve => {
      resolveStream = () =>
        resolve({
          text: 'Order plan ready.',
          reasoning: '',
          toolRuns: [],
          // Fresh card from response WITHOUT executionPhase (exact FE-01 trigger!)
          cards: [makeSamplePlanCard()],
          followUps: [],
          telemetry: {
            profileId: 'deepseek',
            modelId: 'deepseek-chat',
            finishReason: 'stop',
            totalDurationMs: 50,
            steps: [],
          },
          finishReason: 'stop',
          hitStepLimit: false,
        });
    });
  };

  w.eval(drawerBuilt.outputFiles[0].text);
  await tick(60);

  // Type prompt and submit
  const textarea = w.document.querySelector('textarea');
  assert.ok(textarea, 'Composer textarea should mount');
  Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(
    textarea,
    'Sell Galvanized Chamber for 25p',
  );
  textarea.dispatchEvent(new w.Event('input', { bubbles: true }));
  await tick(30);
  textarea.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick(80);

  // While streaming, open SessionHistoryPopover and verify Pin/Rename/Delete buttons are disabled (FE-04)
  const historyBtn = w.document.querySelector('button[aria-label="Conversations"], button[title="Conversations"], button[title*="History"], button[aria-label*="History"]');
  if (historyBtn) {
    historyBtn.click();
    await tick(30);
    const deleteBtn = w.document.querySelector('button[title="Delete"]');
    const renameBtn = w.document.querySelector('button[title="Rename"]');
    const pinBtn = w.document.querySelector('button[title="Pin"], button[title="Unpin"]');
    assert.ok(deleteBtn && deleteBtn.disabled, 'FE-04: Delete button must be disabled while streaming');
    assert.ok(renameBtn && renameBtn.disabled, 'FE-04: Rename button must be disabled while streaming');
    assert.ok(pinBtn && pinBtn.disabled, 'FE-04: Pin button must be disabled while streaming');
  }

  // Click Confirm & Submit on the streaming MarketPlanCard BEFORE stream resolves!
  const confirmBtn = Array.from(w.document.querySelectorAll('button')).find(b =>
    /Confirm\s*&\s*Submit/i.test(b.textContent ?? ''),
  );
  assert.ok(confirmBtn, 'Streaming MarketPlanCard Confirm button should be rendered');
  confirmBtn.click();
  await tick(60);
  assert.equal(executeCalls, 1, 'Live market order plan should execute once');

  // Now complete the stream! Committed assistantMsg must KEEP executionPhase='completed' (FE-01)
  resolveStream();
  await tick(80);

  const postStreamConfirmBtn = Array.from(w.document.querySelectorAll('button')).find(b =>
    /Confirm\s*&\s*Submit/i.test(b.textContent ?? ''),
  );
  assert.equal(
    postStreamConfirmBtn,
    undefined,
    'FE-01: After stream completes, committed MarketPlanCard must stay completed/locked with no Submit button',
  );
  assert.equal(savedTurns.length, 1);
  const savedAssistant = savedTurns[0].msgs.find(m => m.role === 'assistant');
  assert.equal(
    savedAssistant?.cards?.[0]?.executionPhase,
    'completed',
    'FE-01: Saved message card must persist executionPhase="completed"',
  );

  dom.window.close();
  console.log('PASS FE-01 & FE-04: streaming MarketPlanCard stays locked after stream commit & history buttons disabled');
}

// ---------------------------------------------------------------------------
// Scenario 2 (FE-04): Concurrent sendPrompt during pending loadAssistantStaticData only starts 1 stream
// ---------------------------------------------------------------------------
{
  const { dom, w } = setupDom();
  let resolveStatic;
  let streamStarts = 0;

  w.mockLoadStaticData = () =>
    new Promise(resolve => {
      resolveStatic = () => resolve({ catalog: [], relics: [] });
    });
  w.mockListSessions = async () => [];
  w.mockSaveTurn = async () => {};
  w.mockExecutePlan = async () => ({ receipts: [] });
  w.mockRunStream = async () => {
    streamStarts += 1;
    return {
      text: 'Single response',
      reasoning: '',
      toolRuns: [],
      cards: [],
      followUps: [],
      telemetry: {
        profileId: 'deepseek',
        modelId: 'deepseek-chat',
        finishReason: 'stop',
        totalDurationMs: 10,
        steps: [],
      },
      finishReason: 'stop',
      hitStepLimit: false,
    };
  };

  w.eval(drawerBuilt.outputFiles[0].text);
  await tick(40);

  const textarea = w.document.querySelector('textarea');
  Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'Hello Ordis');
  textarea.dispatchEvent(new w.Event('input', { bubbles: true }));
  await tick(20);

  // Fire Enter twice rapidly while loadAssistantStaticData is still unresolved
  textarea.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  textarea.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick(20);

  resolveStatic();
  await tick(80);
  assert.equal(streamStarts, 1, 'FE-04: Concurrent double-send during static load must start only 1 stream');
  dom.window.close();
  console.log('PASS FE-04: concurrent sendPrompt during static load executes only once');
}

// ---------------------------------------------------------------------------
// Scenario 3 (FE-09): MissingPurchaseCard prop refresh + exact trade matching + BuildLoadoutCard re-adopt ID reuse
// ---------------------------------------------------------------------------
{
  const { dom, w } = setupDom();
  w.eventListeners = {};
  const savedDrafts = [];
  w.mockSaveAdopted = async (_scope, draft) => {
    savedDrafts.push(draft);
    const id = draft.id || `saved-ld-${savedDrafts.length}`;
    return {
      id,
      accountScope: 'acc-1',
      equipmentId: draft.equipmentId,
      title: draft.title,
      draft: { ...draft, id },
      createdAtMs: 1,
      updatedAtMs: 1,
    };
  };
  w.initialPurchaseItems = [
    {
      itemId: '/Lotus/Upgrades/Mods/Warframe/Flow',
      nameEn: 'Flow',
      nameZh: '川流不息',
      slug: 'flow',
      category: 'mod',
      targetRank: 5,
      maxRank: 5,
      rankMode: 'r0',
      referencePrice: 12,
      offers: [
        {
          orderId: 'o1',
          ingameName: 'SellerA',
          platinum: 15,
          quantity: 1,
          rank: 0,
          status: 'ingame',
          whisper: '/w SellerA Hi! I want to buy: "Flow" for 15 platinum.',
        },
      ],
      selectedOfferIndex: 0,
      overpriced: false,
      overpriceRatio: null,
      ownedNow: false,
    },
  ];
  w.initialLoadout = {
    templateId: 'gun',
    equipment: { id: '/Lotus/Weapons/Infested/LongGuns/Torid', name: 'Torid', zh: '托里德', category: 'Primary' },
    draft: {
      title: 'Torid Build',
      equipmentId: '/Lotus/Weapons/Infested/LongGuns/Torid',
      equipmentName: 'Torid',
      hasCatalystOrReactor: true,
      slots: [],
    },
    slots: [],
    capacityUsed: 0,
    capacityTotal: 60,
    capacityBonus: 0,
    capacityRemaining: 60,
    estimatedFormaCount: 0,
    inventoryKnown: true,
    conflicts: [],
    summary: {
      totalEquipped: 0,
      ownedReadyCount: 0,
      underleveledCount: 0,
      missingTradableCount: 0,
      missingUntradableCount: 0,
      unresolvedCount: 0,
      totalEndoNeeded: 0,
      totalCreditsNeeded: 0,
      estimatedMissingPlatinum: 0,
      playerPlatinum: 500,
      platinumSufficient: true,
    },
  };

  w.eval(cardsBuilt.outputFiles[0].text);
  await tick(50);

  const purchaseWrap = w.document.querySelector('#purchase-wrap');
  assert.match(purchaseWrap.textContent, /SellerA/, 'Initial seller should render');

  // FE-09(1): Updating initialItems prop refreshes displayed sellers/prices
  w.setPurchaseItems([
    {
      ...w.initialPurchaseItems[0],
      offers: [
        {
          orderId: 'o2',
          ingameName: 'CheaperSellerB',
          platinum: 9,
          quantity: 1,
          rank: 0,
          status: 'ingame',
          whisper: '/w CheaperSellerB Hi! I want to buy: "Flow" for 9 platinum.',
        },
      ],
    },
  ]);
  await tick(50);
  assert.match(purchaseWrap.textContent, /CheaperSellerB/, 'FE-09: Refreshed initialItems must update displayed seller');

  // FE-09(2): Receiving "Primed Flow" must NOT mark base "Flow" as Owned
  assert.ok(w.eventListeners['game-trade-finished'], 'game-trade-finished listener should be registered');
  w.eventListeners['game-trade-finished']({ payload: { received: [{ name: 'Primed Flow' }] } });
  await tick(40);
  assert.doesNotMatch(purchaseWrap.textContent, /Owned/, 'FE-09: "Primed Flow" must not falsely match base "Flow"');

  // Exact name "Flow" DOES mark it Owned
  w.eventListeners['game-trade-finished']({ payload: { received: [{ name: 'Flow' }] } });
  await tick(40);
  assert.match(purchaseWrap.textContent, /Owned/, 'FE-09: Exact "Flow" trade must mark item as Owned');

  // FE-09(4): BuildLoadoutCard re-adopt reuses returned saved.id and Open Builder passes it too
  const loadoutWrap = w.document.querySelector('#loadout-wrap');
  const adoptBtn = Array.from(loadoutWrap.querySelectorAll('button')).find(b =>
    /Adopt Build/i.test(b.textContent ?? ''),
  );
  assert.ok(adoptBtn, 'Adopt Build button should mount');
  adoptBtn.click();
  await tick(40);
  adoptBtn.click();
  await tick(40);
  assert.equal(savedDrafts.length, 2);
  assert.equal(savedDrafts[0].id, undefined);
  assert.equal(savedDrafts[1].id, 'saved-ld-1', 'FE-09: Re-adopting must reuse saved id to avoid duplicate rows');

  const openBuilderBtn = Array.from(loadoutWrap.querySelectorAll('button')).find(b =>
    /Open Builder|Builder/i.test(b.textContent ?? ''),
  );
  if (openBuilderBtn) {
    openBuilderBtn.click();
    assert.equal(w.openedInBuilder?.id, 'saved-ld-1', 'FE-09: Opening in Builder must pass adopted draft id');
  }

  dom.window.close();
  console.log('PASS FE-09: MissingPurchaseCard prop sync, exact trade matching, and BuildLoadoutCard id reuse');
}

// ---------------------------------------------------------------------------
// Scenario 4 (A-P0-1 & A-P2-2): Floating Ordis session handoff + dynamic tool count + remote model contextLength
// ---------------------------------------------------------------------------
{
  const { dom, w } = setupDom();
  const loadedSessionIds = [];
  let fetchedModelsCount = 0;

  w.localStorage.setItem(
    'tennoledger.assistant.profiles.v2',
    JSON.stringify({
      version: 2,
      activeProfileId: 'deepseek',
      persona: 'ordis',
      showDeveloperTrace: true,
      profiles: {
        deepseek: {
          id: 'deepseek',
          presetId: 'deepseek',
          protocol: 'openai_compatible',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          requiresApiKey: true,
        },
      },
    }),
  );

  w.mockLoadStaticData = async () => ({ catalog: [{ id: 'i1' }], relics: [{ id: 'r1' }] });
  w.mockListSessions = async () => [
    { id: 'sess-existing', accountScope: 'acc-1', title: 'Old Workspace Session', pinned: false, messageCount: 2, createdAtMs: 1, updatedAtMs: 1 },
    { id: 'sess-float-99', accountScope: 'acc-1', title: 'Floating Ordis Chat', pinned: false, messageCount: 2, createdAtMs: 2, updatedAtMs: 2 },
  ];
  w.mockLoadSession = async (_scope, id) => {
    loadedSessionIds.push(id);
    if (id === 'sess-existing') {
      return {
        id: 'sess-existing',
        accountScope: 'acc-1',
        title: 'Old Workspace Session',
        pinned: false,
        summaryUptoSeq: 0,
        createdAtMs: 1,
        updatedAtMs: 1,
        messages: [
          { id: 'm1', seq: 1, role: 'user', content: 'Old prompt', createdAtMs: 1 },
          { id: 'm2', seq: 2, role: 'assistant', content: 'Old reply', createdAtMs: 2 },
        ],
      };
    }
    if (id === 'sess-float-99') {
      return {
        id: 'sess-float-99',
        accountScope: 'acc-1',
        title: 'Floating Ordis Chat',
        pinned: false,
        summaryUptoSeq: 0,
        createdAtMs: 2,
        updatedAtMs: 2,
        messages: [
          { id: 'fm1', seq: 1, role: 'user', content: 'Check Wisp Prime', createdAtMs: 2 },
          { id: 'fm2', seq: 2, role: 'assistant', content: 'Floating Ordis Reply With Card', createdAtMs: 3 },
        ],
      };
    }
    return null;
  };
  w.mockFetchModels = async () => {
    fetchedModelsCount += 1;
    return {
      models: [{ id: 'deepseek-chat', label: 'DeepSeek Chat', contextLength: 128000 }],
      source: 'remote',
      fetchedAt: '2026-12-03T00:00:00Z',
    };
  };
  w.mockSaveTurn = async () => {};
  w.mockRunStream = async () => ({
    text: 'OK',
    reasoning: '',
    toolRuns: [],
    cards: [],
    followUps: [],
    telemetry: {
      profileId: 'deepseek',
      modelId: 'deepseek-chat',
      finishReason: 'stop',
      totalDurationMs: 10,
      steps: [],
    },
    finishReason: 'stop',
    hitStepLimit: false,
  });

  w.eval(drawerBuilt.outputFiles[0].text);
  await tick(80);

  // Verify initial session loaded
  assert.ok(loadedSessionIds.includes('sess-existing'), 'Initial workspace session should load');
  assert.match(w.document.body.textContent, /Old reply/, 'Initial session message should render');

  // Verify dynamic tool count in engineTelemetryTooltip (must NOT be hardcoded 14 when 15 schemas exist)
  const brandEl = w.document.querySelector('.cmdBrand');
  assert.ok(brandEl, 'Brand telemetry element should render');
  assert.match(brandEl.getAttribute('title') ?? '', /\b15 tools\b/, 'A-P2-2: Engine tooltip must reflect dynamic tool count');

  // Verify remote model contextLength (128000 * 0.45 = 57600 -> capped at 16000 -> "16k tok") vs 32k fallback (14.4k tok -> "14k tok")
  assert.ok(fetchedModelsCount >= 1, 'A-P2-2: Should fetch remote models for contextLength lookup');
  const budgetPill = w.document.querySelector('.cmdContextBudgetPill');
  assert.ok(budgetPill, 'Developer context budget pill should render when showDeveloperTrace=true');
  assert.match(budgetPill.textContent ?? '', /16k tok/, 'A-P2-2: Budget should reflect 128k contextLength (16k cap) rather than 32k fallback (14k)');

  // Now simulate handoff from Floating Ordis while AssistantDrawer already has sess-existing open!
  w.setRequestedSession({ key: 42, sessionId: 'sess-float-99' });
  await tick(80);

  assert.ok(loadedSessionIds.includes('sess-float-99'), 'A-P0-1: Must explicitly load requested floating session');
  assert.match(w.document.body.textContent, /Floating Ordis Reply With Card/, 'A-P0-1: Workspace must switch to floating Ordis session messages');

  dom.window.close();
  console.log('PASS A-P0-1 & A-P2-2: Floating session handoff, dynamic tool count, and remote contextLength');
}

console.log('PASS 4 mounted AssistantDrawer/Card regression suites');
