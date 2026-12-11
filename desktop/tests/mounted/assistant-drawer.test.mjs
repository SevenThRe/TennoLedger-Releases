import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { COHESIVE_TOOL_SCHEMAS, ON_DEMAND_TOOL_SCHEMAS } from '../../src/assistant/toolSchemas.ts';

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
                contents: `
                  export const native = true;
                  export const loadLedger = async () => null;
                  export const openReferenceUrl = async url => { window.openedRefUrl = url; };
                  export const registerUiLangResolver = () => {};
                  export const formatBackendError = err => (err instanceof Error ? err.message : String(err ?? ''));
                  export const localizeBackendError = err => (err instanceof Error ? err.message : String(err ?? ''));
                  export const parseBackendError = () => null;
                  export const hasBackendErrorCode = () => false;
                  export const isMarketSessionResetError = () => false;
                  export const toLocalizedError = err => (err instanceof Error ? err : new Error(String(err ?? '')));
                  export const createLocalizedBackendError = err => (err instanceof Error ? err : new Error(String(err ?? '')));
                `,
              };
            case 'assistantClient':
              return {
                loader: 'js',
                contents: `
                  export const runAssistantTurnStream = (...args) => window.mockRunStream(...args);
                  export const fetchProviderModels = (...args) => window.mockFetchModels ? window.mockFetchModels(...args) : Promise.resolve({ models: [], source: 'remote', fetchedAt: '' });
                  export const testAssistantConnection = async () => ({ ok: true, latencyMs: 1, reply: 'OK', toolCalling: 'supported' });
                  export const runBackgroundMemoryConsolidationLlm = async () => null;
                  export const createAssistantFetch = () => fetch;
                `,
              };
            case 'assistantMarketRuntime':
              return {
                loader: 'js',
                contents: `
                  export const executeMarketOrderPlan = (...args) => window.mockExecutePlan(...args);
                  export const createTauriMarketProvider = () => ({ getSession: async () => ({ connected: false, platform: 'pc' }), getBook: async () => [] });
                  export const fetchAssistantMarketSession = async () => ({ connected: false, platform: 'pc', user: null });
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
                  export const searchAssistantSessionsHybrid = async () => [];
                  export const truncateAssistantSessionFrom = async () => {};
                  export const loadSessionBranches = () => ({});
                  export const saveSessionBranches = () => {};
                  export const snapshotBranchBeforeFork = () => ({});
                  export const selectBranchAtFork = () => ({ map: {}, messages: [] });
                  export const pruneSessionBranchesFrom = map => map;
                  export const commitActiveBranchTail = () => ({});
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
                contents: 'export const isTodoHudOpen = async () => false; export const openTodoHud = async () => {}; export const toggleTodoHud = async () => false; export const subscribeTodoHudState = () => () => {}; export const loadTodos = async () => [];',
              };
            case 'react-i18next':
              return {
                loader: 'js',
                contents: 'export const useTranslation = () => ({ i18n: { language: "en" }, t: k => k }); export const initReactI18next = { type: "3rdParty", init() {} };',
              };
            case 'core':
              return {
                loader: 'js',
                contents: `
                  export const invoke = async (cmd, args) => {
                    if (typeof window !== 'undefined' && typeof window.mockInvoke === 'function') {
                      return window.mockInvoke(cmd, args);
                    }
                    if (cmd === 'ordis_emotion_save' && args?.state) return args.state;
                    return null;
                  };
                  export class Channel {};
                  export const isTauri = () => false;
                `,
              };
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
              contents: `export const listen = async (ev, cb) => { window.eventListeners[ev] = cb; return () => { delete window.eventListeners[ev]; }; }; export const emit = async () => {}; export const emitTo = async () => {};`,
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
async function waitFor(pred, timeoutMs = 1500) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pred()) return;
    await tick(20);
  }
}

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
  w.localStorage.setItem(
    'tennoledger.assistant.profiles.v2',
    JSON.stringify({
      version: 2,
      activeProfileId: 'deepseek',
      persona: 'ordis',
      showDeveloperTrace: false,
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
  const staticPromise = new Promise(resolve => {
    resolveStatic = () => resolve({ catalog: [], relics: [] });
  });

  w.mockLoadStaticData = () => staticPromise;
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
  await waitFor(() => streamStarts >= 1);
  await tick(40);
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
  await waitFor(
    () =>
      fetchedModelsCount >= 1 &&
      loadedSessionIds.includes('sess-existing') &&
      /16k tok/.test(w.document.querySelector('.cmdContextBudgetPill')?.textContent ?? ''),
  );

  // Verify initial session loaded
  assert.ok(loadedSessionIds.includes('sess-existing'), 'Initial workspace session should load');
  assert.match(w.document.body.textContent, /Old reply/, 'Initial session message should render');

  // Verify dynamic tool count in engineTelemetryTooltip matches registered cohesive + on-demand tool count
  const expectedToolCount =
    Object.keys(COHESIVE_TOOL_SCHEMAS).length + Object.keys(ON_DEMAND_TOOL_SCHEMAS).length;
  const brandEl = w.document.querySelector('.cmdBrand');
  assert.ok(brandEl, 'Brand telemetry element should render');
  assert.match(
    brandEl.getAttribute('title') ?? '',
    new RegExp(`\\b${expectedToolCount} tools\\b`),
    `A-P2-2: Engine tooltip must reflect dynamic tool count (${expectedToolCount})`,
  );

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

// ---------------------------------------------------------------------------
// Scenario 5 (M2B): Thumbs Up/Down emotion feedback, Closed-Loop card receipts & follow-up, Mid-Turn Queue & Steer
// ---------------------------------------------------------------------------
{
  const { dom, w } = setupDom();
  const capturedPrompts = [];
  const savedTurns = [];
  const streamControllers = [];
  const pendingResolvers = [];

  w.mockLoadStaticData = async () => ({ catalog: [], relics: [] });
  w.mockListSessions = async () => [];
  w.mockSaveTurn = async (scope, session, msgs) => {
    savedTurns.push({ scope, session, msgs });
  };
  w.mockExecutePlan = async () => ({
    receipts: [
      {
        opId: 'op-1',
        status: 'succeeded',
        messageZh: '已上架',
        messageEn: 'Order posted',
      },
    ],
  });
  w.mockRunStream = async params => {
    const idx = capturedPrompts.length;
    const lastUser = [...(params.messages ?? [])].reverse().find(m => m.role === 'user');
    capturedPrompts.push(String(lastUser?.content ?? ''));
    streamControllers.push(params.abortSignal);

    if (idx === 0) {
      return {
        text: 'Market plan prepared for review.',
        reasoning: '',
        toolRuns: [],
        cards: [makeSamplePlanCard()],
        followUps: [],
        telemetry: {
          profileId: 'deepseek',
          modelId: 'deepseek-chat',
          finishReason: 'stop',
          totalDurationMs: 25,
          steps: [],
        },
        finishReason: 'stop',
        hitStepLimit: false,
      };
    }

    return await new Promise((resolve, reject) => {
      if (params.abortSignal?.aborted) {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        reject(err);
        return;
      }
      const onAbort = () => {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        reject(err);
      };
      params.abortSignal?.addEventListener('abort', onAbort, { once: true });
      pendingResolvers.push(() => {
        params.abortSignal?.removeEventListener('abort', onAbort);
        resolve({
          text: `Completed turn #${idx + 1}`,
          reasoning: '',
          toolRuns: [],
          cards: [],
          followUps: [],
          telemetry: {
            profileId: 'deepseek',
            modelId: 'deepseek-chat',
            finishReason: 'stop',
            totalDurationMs: 20,
            steps: [],
          },
          finishReason: 'stop',
          hitStepLimit: false,
        });
      });
    });
  };

  w.eval(drawerBuilt.outputFiles[0].text);
  await tick(60);

  const setTextareaVal = val => {
    const ta = w.document.querySelector('textarea');
    assert.ok(ta, 'Composer textarea should exist');
    assert.equal(ta.disabled, false, 'M2B: Textarea must stay enabled');
    Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(ta, val);
    ta.dispatchEvent(new w.Event('input', { bubbles: true }));
    return ta;
  };

  // Turn 1: produces a MarketPlanCard and a completed assistant bubble
  const ta1 = setTextareaVal('Draft Galvanized Chamber sell order');
  await tick(20);
  ta1.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await waitFor(() => Boolean(w.document.querySelector('button[aria-label="Thumbs up"]')));

  // Verify Thumbs Up / Down feedback buttons & single-fire emotion state update
  const upBtn = w.document.querySelector('button[aria-label="Thumbs up"]');
  const downBtn = w.document.querySelector('button[aria-label="Thumbs down"]');
  assert.ok(upBtn && downBtn, 'M2B: Thumbs up and thumbs down buttons must render on completed reply');
  assert.equal(upBtn.disabled, false);
  assert.equal(downBtn.disabled, false);
  upBtn.click();
  await tick(50);
  assert.equal(upBtn.getAttribute('aria-pressed'), 'true', 'M2B: Thumbs up must mark aria-pressed="true"');
  assert.equal(upBtn.disabled, true, 'M2B: Thumbs up must lock after click to prevent double-fire');
  assert.equal(downBtn.disabled, true, 'M2B: Thumbs down must lock after feedback is recorded');
  const storedEmoRaw = w.localStorage.getItem('tennoledger.ordis-emotion.v1:acc-1');
  assert.ok(storedEmoRaw, 'M2B: Emotion state must persist after thumbs feedback');
  const storedEmo = JSON.parse(storedEmoRaw);
  assert.equal(storedEmo.mood, 'happy', 'M2B: Positive feedback must update Ordis mood to happy');
  assert.ok(storedEmo.affinity > 50, 'M2B: Positive feedback must raise affinity');

  // Settle MarketPlanCard post-stream -> verify action receipt attached & Follow-Up button wired
  const confirmBtn = Array.from(w.document.querySelectorAll('button')).find(b =>
    /Confirm\s*&\s*Submit/i.test(b.textContent ?? ''),
  );
  assert.ok(confirmBtn, 'M2B: Post-stream MarketPlanCard confirm button should exist');
  confirmBtn.click();
  await waitFor(() =>
    Array.from(w.document.querySelectorAll('button')).some(b =>
      /Ask Ordis to follow up/i.test(b.textContent ?? ''),
    ),
  );

  const receiptSave = savedTurns.find(t =>
    t.msgs.some(m => Array.isArray(m.memory?.actionReceipts) && m.memory.actionReceipts.length > 0),
  );
  assert.ok(receiptSave, 'M2B: Settling card must persist actionReceipts in TurnWorkingMemory');
  const savedReceiptMsg = receiptSave.msgs.find(m => m.role === 'assistant');
  assert.equal(savedReceiptMsg.memory.actionReceipts[0].phase, 'completed');
  assert.equal(savedReceiptMsg.memory.actionReceipts[0].succeededCount, 1);
  assert.match(
    savedReceiptMsg.memory.plannerSummary ?? '',
    /Action Receipt:.*market_plan/i,
    'M2B: Settled card receipt must also populate plannerSummary',
  );

  // Click "Ask Ordis to follow up" -> starts Turn 2 (which stays pending/streaming)
  const followUpBtn = Array.from(w.document.querySelectorAll('button')).find(b =>
    /Ask Ordis to follow up/i.test(b.textContent ?? ''),
  );
  assert.ok(followUpBtn, 'M2B: Follow-up button must appear on settled MarketPlanCard');
  followUpBtn.click();
  await waitFor(() => capturedPrompts.length === 2);
  assert.match(
    capturedPrompts[1],
    /Create 1 sell order.*1 succeeded/i,
    'M2B: Clicking follow-up button must send a grounded receipt summary prompt',
  );

  // Mid-Turn Queue UI while Turn 2 is streaming: enqueue via Enter, cancel, re-queue via Queue button
  const ta2 = setTextareaVal('Temporary queued question');
  await tick(20);
  ta2.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await waitFor(() => Boolean(w.document.querySelector('.ordisQueuedFollowUpBar')));
  assert.match(
    w.document.querySelector('.ordisQueuedFollowUpBar')?.textContent ?? '',
    /Temporary queued question/,
    'M2B: Queued bar must display preview text',
  );
  const cancelQueueBtn = Array.from(
    w.document.querySelectorAll('.ordisQueuedFollowUpBar button'),
  ).find(b => /Cancel/i.test(b.textContent ?? ''));
  assert.ok(cancelQueueBtn, 'M2B: Queued bar must provide Cancel button');
  cancelQueueBtn.click();
  await tick(30);
  assert.equal(
    w.document.querySelector('.ordisQueuedFollowUpBar'),
    null,
    'M2B: Clicking Cancel must dismiss queued follow-up bar',
  );

  // Queue via Queue button, complete Turn 2 normally -> auto-submits Turn 3!
  setTextareaVal('Auto follow-up after turn 2');
  await tick(20);
  const queueBtn = w.document.querySelector('button[aria-label="Queue follow-up"]');
  assert.ok(queueBtn, 'M2B: Queue button must render when typing during generation');
  queueBtn.click();
  await waitFor(() => Boolean(w.document.querySelector('.ordisQueuedFollowUpBar')));

  pendingResolvers.shift()();
  await waitFor(() => capturedPrompts.length === 3);
  assert.equal(
    capturedPrompts[2],
    'Auto follow-up after turn 2',
    'M2B: Normal turn completion must automatically pop and submit queued follow-up',
  );

  // Mid-Turn Steering: while Turn 3 is streaming, queue another prompt and click "Interrupt & Ask Now"
  const ta3 = setTextareaVal('Urgent steering override');
  await tick(20);
  ta3.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await waitFor(() => Boolean(w.document.querySelector('.ordisQueuedFollowUpBar')));
  const steerBtn = Array.from(
    w.document.querySelectorAll('.ordisQueuedFollowUpBar button'),
  ).find(b => /Interrupt/i.test(b.textContent ?? ''));
  assert.ok(steerBtn, 'M2B: Queued bar must provide Interrupt & Ask Now button');
  steerBtn.click();
  await waitFor(() => capturedPrompts.length === 4);
  assert.equal(
    streamControllers[2]?.aborted,
    true,
    'M2B: Steering must abort the active turn immediately',
  );
  assert.equal(
    capturedPrompts[3],
    'Urgent steering override',
    'M2B: Steering must immediately run the queued prompt',
  );

  // Finish Turn 4 cleanly
  pendingResolvers.pop()?.();
  await tick(40);

  dom.window.close();
  console.log('PASS M2B: Thumbs feedback, closed-loop action receipts + follow-up, mid-turn queue & steering');
}

// ---------------------------------------------------------------------------
// Scenario 6: Waiting stream hides passive daily/todo task blocks & post-reply renders quick-reply followUps
// ---------------------------------------------------------------------------
{
  const { dom, w } = setupDom();
  let resolveTurn1;
  const submittedPrompts = [];

  w.mockLoadStaticData = async () => ({ catalog: [], relics: [] });
  w.mockListSessions = async () => [];
  w.mockSaveTurn = async () => {};
  w.mockExecutePlan = async () => ({ receipts: [] });
  w.mockRunStream = async params => {
    const latestPrompt = [...params.messages].reverse().find(m => m.role === 'user')?.content ?? '';
    submittedPrompts.push(latestPrompt);

    if (submittedPrompts.length === 1) {
      // Simulate passive daily_priority and read-only todo_action(list) arriving mid-stream while waiting
      params.onCardsUpdate?.([
        {
          kind: 'daily_priority',
          id: 'priority:cetus-night',
          priorityKind: 'cycle',
          urgency: 'medium',
          title: 'Cetus Night active (1h 50m)',
          detail: 'Good window for Eidolon hunts.',
        },
        {
          kind: 'todo_action',
          id: 'todo:list:2:2',
          action: 'list',
          saved: false,
          title: '2/2 Ready',
          detail: 'Daily Focus Cap · Ready anytime',
          readyNowCount: 2,
          totalCount: 2,
        },
      ]);
      return await new Promise(resolve => {
        resolveTurn1 = () =>
          resolve({
            text: 'Top Corrupted Mods right now are **Blind Rage** (25p) and **Transient Fortitude** (22p).',
            reasoning: '',
            toolRuns: [],
            cards: [],
            followUps: [
              {
                id: 'ai-fu-0',
                label: 'Check which of these I own',
                prompt: 'Check which high-value Corrupted Mods I already own in my inventory',
              },
              {
                id: 'ai-fu-1',
                label: 'Fastest vault farm setup',
                prompt: 'What is the fastest solo setup to farm Orokin Vault Corrupted Mods?',
              },
            ],
            telemetry: {
              profileId: 'deepseek',
              modelId: 'deepseek-chat',
              finishReason: 'stop',
              totalDurationMs: 40,
              steps: [],
            },
            finishReason: 'stop',
            hitStepLimit: false,
          });
      });
    }

    return {
      text: 'You own 2 spare copies of Blind Rage.',
      reasoning: '',
      toolRuns: [],
      cards: [],
      followUps: [],
      telemetry: {
        profileId: 'deepseek',
        modelId: 'deepseek-chat',
        finishReason: 'stop',
        totalDurationMs: 20,
        steps: [],
      },
      finishReason: 'stop',
      hitStepLimit: false,
    };
  };

  w.eval(drawerBuilt.outputFiles[0].text);
  await tick(60);

  const textarea = w.document.querySelector('textarea');
  assert.ok(textarea, 'Composer textarea should mount');
  Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype, 'value').set.call(
    textarea,
    'Which Corrupted Mod sells for the most Platinum?',
  );
  textarea.dispatchEvent(new w.Event('input', { bubbles: true }));
  await tick(20);
  textarea.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick(80);

  // While waiting for Ordis's reply: NO daily_priority or todo_action task blocks may be rendered!
  const waitingText = w.document.body.textContent ?? '';
  assert.ok(
    !waitingText.includes('Cetus Night active'),
    'Waiting UI must NOT render passive daily_priority cards',
  );
  assert.ok(
    !waitingText.includes('2/2 Ready'),
    'Waiting UI must NOT render passive todo_action(list) cards',
  );
  assert.equal(
    w.document.querySelectorAll('.cmdFollowUpChip').length,
    0,
    'Quick-reply chips must NOT render while Ordis is still answering',
  );

  // Finish Turn 1 -> contextual quick-reply chips appear and clicking one sends the follow-up!
  resolveTurn1();
  await tick(80);

  const chips = Array.from(w.document.querySelectorAll('.cmdFollowUpChip'));
  assert.equal(chips.length, 2, 'Completed reply must render contextual quick-reply chips');
  assert.ok(chips[0].textContent?.includes('Check which of these I own'));
  chips[0].click();
  await tick(80);

  assert.equal(submittedPrompts.length, 2, 'Clicking a quick-reply chip must submit its follow-up prompt');
  assert.ok(submittedPrompts[1].includes('Corrupted Mods I already own'));

  dom.window.close();
  console.log('PASS Scenario 6: Waiting hides passive task cards & post-reply renders clickable contextual follow-up chips');
}

console.log('PASS 6 mounted AssistantDrawer/Card regression suites');
