import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
  buildCardActionReceipt,
  mergeActionReceiptIntoMemory,
  mergeSettledCardReceiptsIntoMemory,
} from '../src/assistant/actionReceiptModel.ts';
import {
  applyDraftCardPatches,
  createOrdisTurnStreamOrchestrator,
  recordTurnToolActivity,
} from '../src/assistant/useOrdisChatRuntime.ts';
import { isDenylistedUiTarget } from '../src/assistant/agentNative/semanticUiModel.ts';
import {
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  parseStoredAssistantConfigStore,
  serializeAssistantConfigStore,
  updateActiveAssistantProfile,
  type AssistantResultCard,
} from '../src/assistantConfigModel.ts';
import type { AssistantToolActivity } from '../src/assistantClient.ts';
import { defaultOrdisVoicePrefs } from '../src/ordisVoiceModel.ts';

const require = createRequire(new URL('../package.json', import.meta.url));
const mountedRequire = createRequire(new URL('./mounted/package.json', import.meta.url));
const { build: esbuildBuild } = require('esbuild');
type JsdomCtor = new (html?: string, options?: Record<string, unknown>) => { window: any };
let JSDOM: JsdomCtor | null = null;
for (const req of [mountedRequire, require]) {
  try {
    const mod = req('jsdom') as { JSDOM?: JsdomCtor };
    if (typeof mod?.JSDOM === 'function') {
      JSDOM = mod.JSDOM;
      break;
    }
  } catch {}
}
const SRC_DIR = fileURLToPath(new URL('../src/', import.meta.url));
const PUBLIC_UI_DIR = fileURLToPath(new URL('../public/reference/ui/', import.meta.url));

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
      if (name.endsWith('.css')) return {};
      if (Object.hasOwn(mocks, name)) return mocks[name];
      const stripped = name.replace(/\.tsx?$/, '');
      if (Object.hasOwn(mocks, stripped)) return mocks[stripped];
      throw new Error(`Unexpected require in ${relativePath}: ${name}`);
    },
  });
  return exports;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function setNativeInputValue(win: Window, el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el.tagName === 'TEXTAREA'
      ? (win as unknown as { HTMLTextAreaElement: typeof HTMLTextAreaElement }).HTMLTextAreaElement.prototype
      : (win as unknown as { HTMLInputElement: typeof HTMLInputElement }).HTMLInputElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  desc?.set?.call(el, value);
  el.dispatchEvent(new win.Event('input', { bubbles: true }));
}

function createDomEnv(url = 'http://localhost/') {
  if (!JSDOM) {
    throw new Error('jsdom is unavailable; run npm ci inside desktop/tests/mounted');
  }
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url,
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  });
  const win = dom.window as unknown as Window & typeof globalThis & Record<string, any>;
  if (!win.matchMedia) {
    win.matchMedia = () =>
      ({
        matches: false,
        media: '',
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList;
  }
  if (!win.ResizeObserver) {
    win.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  win.HTMLElement.prototype.scrollIntoView = () => {};
  return { dom, win };
}

test('actionReceiptModel builds and merges market_plan and app_action_proposal receipts purely under ARCH001', () => {
  const receiptSrc = readSrc('assistant/actionReceiptModel.ts');
  assert.doesNotMatch(receiptSrc, /from\s+['"](react|react-dom|@tauri-apps\/)/);
  assert.doesNotMatch(receiptSrc, /\b(window|document|localStorage)\b/);

  const drawerSrc = readSrc('AssistantDrawer.tsx');
  const quickChatSrc = readSrc('ordis/useOrdisQuickChat.ts');
  assert.match(drawerSrc, /from\s+['"]\.\/assistant\/actionReceiptModel['"]/);
  assert.match(quickChatSrc, /from\s+['"]\.\.\/assistant\/actionReceiptModel['"]/);
  assert.doesNotMatch(drawerSrc, /function\s+buildCardActionReceipt\b/);
  assert.doesNotMatch(quickChatSrc, /function\s+buildDesktopCardActionReceipt\b/);

  const completedMarketCard = {
    id: 'card-mp-1',
    kind: 'market_plan',
    executionPhase: 'completed',
    plan: {
      summaryZh: '批量上架 Prime 蓝图',
      summaryEn: 'Batch list Prime BPs',
      operations: [{ id: 'op1' }, { id: 'op2' }, { id: 'op3' }],
    },
    executionReceipts: {
      op1: { opId: 'op1', status: 'succeeded', messageZh: '成功', messageEn: 'OK' },
      op2: { opId: 'op2', status: 'failed', messageZh: '限流', messageEn: 'Rate limited' },
    },
  } as unknown as AssistantResultCard;

  const mpReceipt = buildCardActionReceipt(completedMarketCard, true, 1000);
  assert.ok(mpReceipt);
  assert.equal(mpReceipt.kind, 'market_plan');
  assert.equal(mpReceipt.phase, 'completed');
  assert.equal(mpReceipt.succeededCount, 1);
  assert.equal(mpReceipt.failedCount, 1);
  assert.equal(mpReceipt.skippedCount, 1);
  assert.match(mpReceipt.summary, /Batch list Prime BPs/);
  assert.match(mpReceipt.summary, /Rate limited/);

  const cancelledProposalCard = {
    id: 'card-app-1',
    kind: 'app_action_proposal',
    executionPhase: 'cancelled',
    plan: {
      title: 'Add 2 Todos',
      operations: [{ id: 'a1' }, { id: 'a2' }],
    },
  } as unknown as AssistantResultCard;

  const appReceipt = buildCardActionReceipt(cancelledProposalCard, false, 2000);
  assert.ok(appReceipt);
  assert.equal(appReceipt.kind, 'app_proposal');
  assert.equal(appReceipt.phase, 'cancelled');
  assert.match(appReceipt.summary, /cancelled \(2 op\(s\)\)/);

  const pendingMarketCard = {
    ...completedMarketCard,
    id: 'card-mp-pending',
    executionPhase: 'preview',
  } as unknown as AssistantResultCard;
  assert.equal(buildCardActionReceipt(pendingMarketCard, true), null);

  let mem = mergeSettledCardReceiptsIntoMemory(
    { plannerSummary: 'Existing plan' },
    [completedMarketCard, cancelledProposalCard, pendingMarketCard],
    true,
    3000,
  );
  assert.ok(mem);
  assert.equal(mem.actionReceipts?.length, 2);
  assert.match(mem.plannerSummary ?? '', /Existing plan \| \[Action Receipt:/);

  // Dedup by cardId and cap at 8 receipts + 800 char plannerSummary
  for (let i = 0; i < 12; i += 1) {
    mem = mergeActionReceiptIntoMemory(mem, {
      cardId: `card-extra-${i}`,
      kind: 'app_proposal',
      title: `Proposal ${i}`,
      phase: 'completed',
      succeededCount: 1,
      failedCount: 0,
      skippedCount: 0,
      summary: `app_proposal "Proposal ${i}" completed: ${'x'.repeat(90)}`,
      atMs: 4000 + i,
    });
  }
  assert.equal(mem.actionReceipts?.length, 8);
  assert.ok((mem.plannerSummary?.length ?? 0) <= 800);
});

test('useOrdisChatRuntime batches stream flushes, upserts tool activity, and stamps sleep reflection only on success', async () => {
  const toolLog: AssistantToolActivity[] = [];
  recordTurnToolActivity(toolLog, {
    tool: 'query_inventory',
    status: 'running',
    summary: 'Querying inventory',
    toolCallId: 'tc-1',
  } as AssistantToolActivity);
  recordTurnToolActivity(toolLog, {
    tool: 'query_inventory',
    status: 'done',
    summary: 'Found 3 items',
    toolCallId: 'tc-1',
  } as AssistantToolActivity);
  assert.equal(toolLog.length, 1);
  assert.equal(toolLog[0].status, 'done');

  const controller = new AbortController();
  const flushes: string[] = [];
  const patches = new Map<string, Partial<AssistantResultCard>>();
  patches.set('c1', { executionPhase: 'completed' } as Partial<AssistantResultCard>);

  const orchestrator = createOrdisTurnStreamOrchestrator({
    lang: 'en',
    abortSignal: controller.signal,
    isCurrent: () => !controller.signal.aborted,
    getVoicePrefs: () => ({ ...defaultOrdisVoicePrefs(), ttsEnabled: false }),
    getDraftCardPatches: () => patches,
    flushIntervalMs: 30,
    onFlush: snap => flushes.push(snap.text),
  });

  orchestrator.callbacks.onTextDelta('H', 'H');
  orchestrator.callbacks.onTextDelta('e', 'He');
  orchestrator.callbacks.onTextDelta('llo', 'Hello');
  assert.equal(flushes.length, 0);
  await sleep(55);
  assert.equal(flushes.length, 1);
  assert.equal(flushes[0], 'Hello');

  const patched = applyDraftCardPatches([{ id: 'c1', kind: 'market_plan' } as AssistantResultCard], patches);
  assert.equal((patched[0] as { executionPhase?: string }).executionPhase, 'completed');
  orchestrator.dispose();

  // Verify maybeRunAutomaticSleepReflection stamps timestamp ONLY after reflection succeeds (RFC-AI-5)
  // and executeUnifiedOrdisTurn captures turnScopeEpoch BEFORE awaits so mid-turn scope changes reject stale writes
  let stampedAt: number | null = null;
  let reflectionMode: 'throw' | 'aborted' | 'null' | 'success' = 'throw';
  let reflectionCalls = 0;
  let liveScopeEpoch = 10;
  let recentQueryCalls = 0;
  let workflowCalls = 0;
  let episodeCalls = 0;
  const consolidationGuardEpochs: Array<number | undefined> = [];
  const emotionGuardEpochs: Array<number | undefined> = [];

  const mockRuntimeMod = loadTsModule('../src/assistant/useOrdisChatRuntime.ts', {
    '@tauri-apps/api/event': { emit: async () => {} },
    '../api.ts': { native: false },
    '../assistantConfigModel.ts': { isOrdisAiReady: () => true },
    '../assistantClient.ts': {
      runAssistantTurnStream: async () => {
        await sleep(10);
        liveScopeEpoch += 1;
        return {
          text: 'Mid-turn reply before account switch',
          cards: [],
          followUps: [],
          toolRuns: [{ tool: 'query_inventory', status: 'done', summary: 'ok' }],
        };
      },
      runBackgroundMemoryConsolidationLlm: async () => null,
    },
    '../assistantRuntime.ts': {
      buildLiveAssistantContext: () => ({}),
      createTauriAssistantHooks: () => ({}),
      loadAssistantStaticData: async () => ({ catalog: [], relics: [] }),
    },
    './contextWindowModel.ts': {
      buildDeterministicRollingSummary: () => '',
      buildModelMessagesForTurn: () => ({
        messages: [{ role: 'user', content: 'Remember my Mesa Prime preference' }],
        droppedMessages: [],
        usedTokens: 20,
        budgetTokens: 1000,
      }),
    },
    './agentNative/modelElasticProfileModel.ts': {
      resolveModelElasticProfile: () => ({
        tier: 'standard',
        contextWindowTokens: 32000,
        memoryPromptBudgetChars: 1200,
      }),
    },
    './habitProfilerModel.ts': {
      buildLocalHabitProfile: () => ({
        signals: [],
        proceduralSignals: [],
        promptBlock: '',
        charCount: 0,
      }),
      deriveWorkflowActionsFromToolRuns: (runs: unknown[]) =>
        runs.length > 0 ? [{ action: 'query_inventory', atMs: 1 }] : [],
    },
    './loadoutRuntime.ts': { listSavedLoadouts: async () => [] },
    './localDirectModel.ts': { runLocalDirectOrdisTurn: async () => null },
    './memoryModel.ts': {
      containsSensitiveSecret: () => false,
      formatEpisodeTimelineBlock: () => '',
      formatMemoryPromptBlock: () => '',
      normalizeMemoryContent: (s: string) => s.trim(),
    },
    './memoryRuntime.ts': {
      getLastAutoSleepReflectionAt: () => 0,
      getLastShipLog: () => null,
      getMemoryScopeEpoch: () => liveScopeEpoch,
      getOrdisAutoLearnEnabled: () => true,
      listOrdisEpisodes: async () => [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }],
      listOrdisMemories: async () => [],
      listOrdisRecentQueries: () => [],
      listOrdisWorkflowActions: () => [],
      loadOrdisEmotionState: async () => ({ mood: 'idle', valence: 0, energy: 0.5, glitchIntensity: 0 }),
      recordOrdisEmotionEvent: async (_scope: string, _evt: unknown, guard?: { scopeEpoch?: number }) => {
        emotionGuardEpochs.push(guard?.scopeEpoch);
        return { mood: 'idle', valence: 0, energy: 0.5, glitchIntensity: 0 };
      },
      recordOrdisEpisode: async () => {
        episodeCalls += 1;
        return true;
      },
      recordOrdisRecentQuery: () => {
        recentQueryCalls += 1;
      },
      recordOrdisWorkflowActions: () => {
        workflowCalls += 1;
      },
      runOrdisSleepTimeReflection: async () => {
        reflectionCalls += 1;
        await sleep(15);
        if (reflectionMode === 'throw') throw new Error('network error');
        if (reflectionMode === 'null') return null;
        if (reflectionMode === 'aborted') return { aborted: true };
        return { aborted: false, shipLog: { headlineEn: 'ok', headlineZh: 'ok' } };
      },
      runPostTurnMemoryConsolidation: async (opts: { scopeEpoch?: number }) => {
        consolidationGuardEpochs.push(opts?.scopeEpoch);
        const stale = typeof opts?.scopeEpoch === 'number' && opts.scopeEpoch !== liveScopeEpoch;
        return { applied: [], prunedIds: [], aborted: stale };
      },
      searchOrdisEpisodes: async () => [],
      searchOrdisMemoriesHybrid: async () => [],
      setLastAutoSleepReflectionAt: (_scope: string, tsVal: number) => {
        stampedAt = tsVal;
      },
    },
    './styleRuntime.ts': {
      prepareOrdisStyleContext: async () => ({ styleProfile: null, styleBlock: '' }),
    },
    '../ordisEmotionModel.ts': {
      defaultOrdisEmotionState: () => ({ mood: 'idle', valence: 0, energy: 0.5, glitchIntensity: 0 }),
      formatEmotionBlockForPrompt: () => '',
      inferUserTurnSentiment: () => 'neutral',
    },
    '../ordisDirectorModel.ts': {
      NATIVE_ORDIS_DIRECTOR_EVENT: 'ordis-director-cue',
      ORDIS_DIRECTOR_EVENT: 'tennoledger-ordis-director-cue',
    },
    '../ordisVoiceRuntime.ts': {
      createOrdisSpeechStreamer: () => ({ push: () => {}, finish: async () => {}, cancel: () => {} }),
      speakFastReflexAck: async () => {},
    },
  });

  const baseParams = {
    accountScope: 'scope-sleep-test',
    lang: 'en',
    llm: {
      config: { id: 'p1', baseUrl: 'https://api.example.com', model: 'gpt-4o-mini' },
      profileId: 'p1',
      hasSavedKey: true,
    },
  };

  // 1) Error inside reflection must return null and NOT stamp lastAutoSleepReflectionAt
  reflectionMode = 'throw';
  const errRes = await mockRuntimeMod.maybeRunAutomaticSleepReflection(baseParams);
  assert.equal(errRes, null);
  assert.equal(reflectionCalls, 1);
  assert.equal(stampedAt, null);

  // 2) Aborted result must NOT stamp lastAutoSleepReflectionAt
  reflectionMode = 'aborted';
  const abortedRes = await mockRuntimeMod.maybeRunAutomaticSleepReflection(baseParams);
  assert.equal(abortedRes, null);
  assert.equal(stampedAt, null);

  // 3) Null result must NOT stamp lastAutoSleepReflectionAt
  reflectionMode = 'null';
  const nullRes = await mockRuntimeMod.maybeRunAutomaticSleepReflection(baseParams);
  assert.equal(nullRes, null);
  assert.equal(stampedAt, null);

  // 4) Success DOES stamp lastAutoSleepReflectionAt and deduplicates concurrent in-flight runs
  reflectionMode = 'success';
  const callsBefore = reflectionCalls;
  const [r1, r2] = await Promise.all([
    mockRuntimeMod.maybeRunAutomaticSleepReflection(baseParams),
    mockRuntimeMod.maybeRunAutomaticSleepReflection(baseParams),
  ]);
  assert.equal(reflectionCalls - callsBefore, 1, 'concurrent sleep reflections for same scope should dedup');
  assert.ok(r1 && !r1.aborted);
  assert.equal(r2, null);
  assert.equal(typeof stampedAt, 'number');
  assert.ok((stampedAt ?? 0) > 0);

  // 5) executeUnifiedOrdisTurn captures turnScopeEpoch BEFORE awaits so mid-turn scope switch rejects stale writes
  const preTurnEpoch = liveScopeEpoch;
  await mockRuntimeMod.executeUnifiedOrdisTurn({
    config: {
      id: 'p1',
      protocol: 'openai_compatible',
      baseUrl: 'https://api.example.com',
      model: 'gpt-4o-mini',
      episodicMemoryEnabled: true,
      semanticMemoryEnabled: false,
    },
    profileId: 'p1',
    accountScope: 'scope-a',
    hasSavedKey: true,
    lang: 'en',
    surface: 'drawer',
    ambient: { activePage: 'market' },
    history: [],
    newUserPrompt: 'Please remember my Mesa Prime preference for Steel Path',
    rollingSummary: null,
    summaryUptoSeq: 0,
    collection: null,
    worldStatus: null,
    todos: [],
  });
  await sleep(30);
  assert.equal(liveScopeEpoch, preTurnEpoch + 1, 'test harness advanced scope epoch mid-stream');
  assert.deepEqual(
    consolidationGuardEpochs,
    [preTurnEpoch],
    'post-turn memory consolidation must receive the pre-turn scopeEpoch captured before awaits',
  );
  assert.deepEqual(
    emotionGuardEpochs,
    [preTurnEpoch],
    'post-turn emotion write must receive the pre-turn scopeEpoch captured before awaits',
  );
  assert.equal(workflowCalls, 0, 'mid-turn scope switch must skip stale workflow action writes');
  assert.equal(recentQueryCalls, 0, 'mid-turn scope switch must skip stale recent query writes');
  assert.equal(episodeCalls, 0, 'aborted stale consolidation must skip episode writes');
});

test('AssistantDrawer isolates composer keystrokes from turn list renders and defers context budget preview', async () => {
  const built = await esbuildBuild({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { MotionProvider } from './MotionProvider';
        import AssistantDrawer from './AssistantDrawer';

        createRoot(document.getElementById('root')).render(
          <MotionProvider>
            <AssistantDrawer
              open={true}
              onClose={() => {}}
              activePage="market"
              onNavigate={() => {}}
            />
          </MotionProvider>
        );
      `,
      resolveDir: SRC_DIR,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    plugins: [
      {
        name: 'zod-cjs',
        setup(b: any) {
          b.onResolve({ filter: /^zod$/ }, () => ({ path: require.resolve('zod') }));
        },
      },
      {
        name: 'assets',
        setup(b: any) {
          b.onResolve({ filter: /\.(css|png|jpg|jpeg|webp|svg|riv|wasm)(\?.*)?$/ }, (a: any) => ({
            path: a.path,
            namespace: 'asset-stub',
          }));
          b.onLoad({ filter: /.*/, namespace: 'asset-stub' }, (a: any) => ({
            loader: 'js',
            contents: a.path.endsWith('.css') ? '' : 'export default "";',
          }));
        },
      },
      {
        name: 'spy-mocks',
        setup(b: any) {
          b.onResolve(
            {
              filter:
                /^(\.\.?\/.*)?(MarkdownMessage|contextWindowModel|api|assistantClient|assistantMarketRuntime|assistantRuntime|sessionRuntime|AccountProvider|WorldProvider|useCollectionSnapshot|useMarketPrices|useTodos|useOrdisAppearance|useOrdisReactionPrefs|todoRuntime|OrdisAvatar|OrdisReactionFx)(\.tsx?|\.js)?$|^(react-i18next|@tauri-apps\/api\/core|@tauri-apps\/api\/event)$/,
            },
            (a: any) => ({ path: a.path, namespace: 'mock' }),
          );
          b.onLoad({ filter: /.*/, namespace: 'mock' }, (a: any) => {
            const base = a.path.replace(/^.*\//, '').replace(/\.(tsx?|js)$/, '');
            switch (base) {
              case 'MarkdownMessage':
                return {
                  loader: 'js',
                  resolveDir: SRC_DIR,
                  contents: `
                    import React from 'react';
                    export default function MarkdownMessage({ content }) {
                      window.__markdownRenderCount = (window.__markdownRenderCount || 0) + 1;
                      return React.createElement('div', { className: 'mockMarkdown' }, content);
                    }
                  `,
                };
              case 'contextWindowModel': {
                const realPath = path.join(SRC_DIR, 'assistant', 'contextWindowModel.ts').replace(/\\/g, '/');
                return {
                  loader: 'js',
                  resolveDir: SRC_DIR,
                  contents: `
                    export * from ${JSON.stringify(realPath)};
                    import { buildModelMessagesForTurn as realBuild } from ${JSON.stringify(realPath)};
                    export function buildModelMessagesForTurn(args) {
                      window.__budgetPreviewCalls = (window.__budgetPreviewCalls || 0) + 1;
                      window.__lastBudgetPrompt = args?.newUserPrompt ?? '';
                      return realBuild(args);
                    }
                  `,
                };
              }
              case 'api':
                return {
                  loader: 'js',
                  contents: `
                    export const native = false;
                    export const loadLedger = async () => null;
                    export const openReferenceUrl = async () => {};
                    export const registerUiLangResolver = () => {};
                  `,
                };
              case 'assistantClient':
                return {
                  loader: 'js',
                  contents: `
                    export const runAssistantTurnStream = async () => ({ text: '', cards: [], followUps: [], telemetry: { totalDurationMs: 1 } });
                    export const runBackgroundMemoryConsolidationLlm = async () => null;
                    export const fetchProviderModels = async () => ({ models: [], source: 'remote', fetchedAt: '' });
                    export const createAssistantFetch = () => fetch;
                  `,
                };
              case 'assistantMarketRuntime':
                return {
                  loader: 'js',
                  contents: `
                    export const executeMarketOrderPlan = async () => ({});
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
                    export const loadAssistantStaticData = async () => ({ catalog: [], relics: [] });
                    export const buildLiveAssistantContext = () => ({});
                    export const createTauriAssistantHooks = () => ({});
                  `,
                };
              case 'sessionRuntime':
                return {
                  loader: 'js',
                  contents: `
                    const seeded = {
                      id: 'sess-iso-1',
                      title: 'Isolation Session',
                      createdAtMs: 1000,
                      updatedAtMs: 2000,
                      messages: [
                        { id: 'u1', seq: 1, role: 'user', content: 'Turn 1', createdAtMs: 1001 },
                        { id: 'a1', seq: 2, role: 'assistant', content: 'Reply 1', createdAtMs: 1002 },
                        { id: 'u2', seq: 3, role: 'user', content: 'Turn 2', createdAtMs: 1003 },
                        { id: 'a2', seq: 4, role: 'assistant', content: 'Reply 2', createdAtMs: 1004 },
                        { id: 'u3', seq: 5, role: 'user', content: 'Turn 3', createdAtMs: 1005 },
                        { id: 'a3', seq: 6, role: 'assistant', content: 'Reply 3', createdAtMs: 1006 },
                        { id: 'u4', seq: 7, role: 'user', content: 'Turn 4', createdAtMs: 1007 },
                        { id: 'a4', seq: 8, role: 'assistant', content: 'Reply 4', createdAtMs: 1008 },
                        { id: 'u5', seq: 9, role: 'user', content: 'Turn 5', createdAtMs: 1009 },
                        { id: 'a5', seq: 10, role: 'assistant', content: 'Reply 5', createdAtMs: 1010 },
                      ],
                    };
                    export const createSessionId = () => 'sess-new';
                    export const deriveSessionTitle = t => t.slice(0, 24) || 'Chat';
                    export const listAssistantSessions = async () => [{ id: seeded.id, title: seeded.title, messageCount: seeded.messages.length, updatedAtMs: seeded.updatedAtMs }];
                    export const loadAssistantSession = async () => seeded;
                    export const saveAssistantTurn = async () => {};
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
                    export const pruneSessionBranchesFrom = m => m;
                    export const commitActiveBranchTail = () => ({});
                  `,
                };
              case 'AccountProvider':
                return { loader: 'js', contents: 'export const useAccounts = () => ({ scope: "acc-1" });' };
              case 'WorldProvider':
                return {
                  loader: 'js',
                  resolveDir: SRC_DIR,
                  contents: `import { emptyWorld } from './worldModel'; const EMPTY = emptyWorld(); export const useWorld = () => ({ status: EMPTY, loaded: true, busy: false });`,
                };
              case 'useCollectionSnapshot':
                return { loader: 'js', contents: 'export const useCollectionSnapshot = () => null;' };
              case 'useMarketPrices':
                return { loader: 'js', contents: 'export const useMarketPrices = () => ({ snapshot: null }); export const loadMarketPrices = async () => null;' };
              case 'useTodos':
                return {
                  loader: 'js',
                  contents: `
                    const EMPTY_COUNTS = { totalCount: 0, readyNowCount: 0, triggeredNowCount: 0, anytimeCount: 0, waitingCount: 0, completedCount: 0 };
                    const EMPTY = [];
                    const NOOP = () => {};
                    export const useTodos = () => ({
                      scope: 'acc-1',
                      todos: EMPTY,
                      evaluatedTodos: EMPTY,
                      sortedForHud: EMPTY,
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
                      reload: async () => {},
                    });
                  `,
                };
              case 'useOrdisAppearance':
                return { loader: 'js', contents: 'export const useOrdisAppearance = () => ["sentinel", () => {}];' };
              case 'useOrdisReactionPrefs':
                return {
                  loader: 'js',
                  contents: `
                    export const subscribeOrdisLiveReaction = () => () => {};
                    export const broadcastOrdisLiveReaction = () => {};
                    export const useOrdisLiveReaction = () => null;
                    export const useOrdisReactionPrefs = () => ({ prefs: {} });
                    export const useOrdisQuipPack = () => ({ pack: null });
                  `,
                };
              case 'todoRuntime':
                return {
                  loader: 'js',
                  contents: `
                    export const loadTodos = async () => [];
                    export const saveTodos = async () => {};
                    export const openTodoHud = async () => {};
                    export const isTodoHudOpen = async () => false;
                    export const toggleTodoHud = async () => false;
                  `,
                };
              case 'OrdisAvatar':
                return { loader: 'js', contents: 'export default function OrdisAvatar() { return null; }' };
              case 'OrdisReactionFx':
                return {
                  loader: 'js',
                  contents: `
                    export const OrdisReactionFx = () => null;
                    export const OrdisReactionCapsule = () => null;
                    export const OrdisReactionInlineBanner = () => null;
                  `,
                };
              case 'react-i18next':
                return {
                  loader: 'js',
                  contents: `
                    export const useTranslation = () => ({ i18n: { language: "en" }, t: k => k });
                    export const initReactI18next = { type: '3rdParty', init: () => {} };
                  `,
                };
              case 'core':
                return {
                  loader: 'js',
                  contents: `
                    export const invoke = async () => null;
                    export const isTauri = () => false;
                    export class Channel { constructor() { this.onmessage = null; } }
                  `,
                };
              case 'event':
                return { loader: 'js', contents: 'export const emit = async () => {}; export const listen = async () => () => {};' };
              default:
                return { loader: 'js', contents: '' };
            }
          });
        },
      },
    ],
  });

  const { dom, win } = createDomEnv();
  try {
    const devStore = {
      ...parseStoredAssistantConfigStore(null, null),
      showDeveloperTrace: true,
    };
    win.localStorage.setItem(ASSISTANT_PROFILES_STORAGE_KEY, serializeAssistantConfigStore(devStore));
    dom.window.eval(built.outputFiles[0].text);
    await sleep(320);

    const textarea = win.document.querySelector('textarea.cmdComposerTextarea') as HTMLTextAreaElement | null;
    assert.ok(textarea, 'expected mounted AssistantDrawer composer textarea');
    assert.ok(
      (win.__markdownRenderCount ?? 0) >= 5,
      `expected seeded assistant turns to mount (got ${win.__markdownRenderCount})`,
    );

    // Reset spies after initial mount & session hydration settle
    win.__markdownRenderCount = 0;
    win.__budgetPreviewCalls = 0;

    let typed = '';
    for (let i = 0; i < 20; i += 1) {
      typed += String.fromCharCode(97 + (i % 26));
      setNativeInputValue(win, textarea, typed);
    }

    // Immediately after 20 rapid keystrokes: 0 turn re-renders and 0 mid-typing budget runs
    assert.equal(win.__markdownRenderCount, 0, 'typing 20 chars must trigger 0 DrawerTurnRow re-renders');
    assert.equal(win.__budgetPreviewCalls, 0, 'rapid typing must debounce buildModelMessagesForTurn');

    await sleep(260);
    assert.equal(win.__markdownRenderCount, 0, 'turn list must still have 0 re-renders after debounce');
    assert.equal(
      win.__budgetPreviewCalls,
      1,
      `expected exactly 1 debounced context budget recomputation, got ${win.__budgetPreviewCalls}`,
    );
    assert.equal(win.__lastBudgetPrompt, typed);
  } finally {
    dom.window.close();
  }
});

test('OrdisAiSettings section="perception" mounts with zero unrelated hooks/fetches, AiProvidersSection debounces baseUrl/proxyUrl commits, and denylist tags protect sensitive controls', async () => {
  const built = await esbuildBuild({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { MotionProvider } from './MotionProvider';
        import OrdisAiSettings from './OrdisAiSettings';

        let currentRoot = null;
        window.unmountSection = () => {
          if (currentRoot) {
            currentRoot.unmount();
            currentRoot = null;
          }
        };
        window.mountSection = (section) => {
          window.unmountSection();
          const container = document.getElementById('root');
          container.innerHTML = '';
          currentRoot = createRoot(container);
          currentRoot.render(
            <MotionProvider>
              <OrdisAiSettings section={section} />
            </MotionProvider>
          );
        };
      `,
      resolveDir: SRC_DIR,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    plugins: [
      {
        name: 'assets',
        setup(b: any) {
          b.onResolve({ filter: /\.(css|png|jpg|jpeg|webp|svg|riv|wasm)(\?.*)?$/ }, (a: any) => ({
            path: a.path,
            namespace: 'asset-stub',
          }));
          b.onLoad({ filter: /.*/, namespace: 'asset-stub' }, (a: any) => ({
            loader: 'js',
            contents: a.path.endsWith('.css') ? '' : 'export default "";',
          }));
        },
      },
      {
        name: 'settings-mocks',
        setup(b: any) {
          b.onResolve(
            {
              filter:
                /^(\.\.?\/.*)?(api|assistantClient|assistantRuntime|assistantKeyProfiles|loadoutRuntime|todoRuntime|memoryRuntime|goalRuntime|mcpRuntime|AccountProvider|WorldProvider|useCollectionSnapshot|OrdisStyleBookPanel|CustomSelect)(\.tsx?|\.js)?$|^(react-i18next|@tauri-apps\/api\/core|@tauri-apps\/api\/event)$/,
            },
            (a: any) => ({ path: a.path, namespace: 'mock' }),
          );
          b.onLoad({ filter: /.*/, namespace: 'mock' }, (a: any) => {
            const base = a.path.replace(/^.*\//, '').replace(/\.(tsx?|js)$/, '');
            switch (base) {
              case 'api':
                return {
                  loader: 'js',
                  contents: `
                    export const native = true;
                    export const loadLedger = async () => { window.__calls.loadLedger++; return null; };
                    export const openReferenceUrl = async () => {};
                    export const registerUiLangResolver = () => {};
                  `,
                };
              case 'assistantClient':
                return {
                  loader: 'js',
                  contents: `
                    export const fetchProviderModels = async () => ({ models: [], source: 'remote', fetchedAt: '' });
                    export const testAssistantConnection = async () => ({ ok: true, latencyMs: 12, reply: 'OK', toolCalling: 'supported' });
                    export const readAssistantTelemetryStats = () => ({ totalRequests: 0, totalErrors: 0, totalInputTokens: 0, totalOutputTokens: 0, totalCacheReadTokens: 0, totalToolCalls: 0, lastErrorMessage: null });
                    export const resetAssistantTelemetryStats = () => {};
                  `,
                };
              case 'assistantRuntime':
              case 'assistantKeyProfiles':
                return {
                  loader: 'js',
                  contents: `
                    export const listSavedAssistantKeyProfiles = async () => { window.__calls.listSavedKeys++; return []; };
                    export const listEnvAssistantKeyProfiles = async () => ({});
                    export const saveAssistantProfileKey = async () => {};
                    export const clearAssistantProfileKey = async () => {};
                    export const clearAssistantApiKey = async () => {};
                    export const clearAllAssistantKeys = async () => {};
                    export const migrateLegacyAssistantKey = async () => {};
                    export const testAssistantProxyConnection = async () => ({ ok: true, latencyMs: 5 });
                    export const isSearchKeySaved = async () => false;
                    export const saveSearchApiKey = async () => {};
                    export const clearSearchApiKey = async () => {};
                  `,
                };
              case 'loadoutRuntime':
                return {
                  loader: 'js',
                  contents: `export const listSavedLoadouts = async () => { window.__calls.listSavedLoadouts++; return []; };`,
                };
              case 'todoRuntime':
                return {
                  loader: 'js',
                  contents: `export const loadTodos = async () => { window.__calls.loadTodos++; return []; };`,
                };
              case 'memoryRuntime':
                return {
                  loader: 'js',
                  contents: `
                    export const listOrdisMemories = async () => {
                      window.__calls.listOrdisMemories++;
                      return [
                        {
                          id: 'mem-1',
                          accountScope: 'acc-1',
                          category: 'preference',
                          type: 'semantic',
                          content: 'Prefers Steel Path Disruption',
                          source: 'auto',
                          confidence: 0.9,
                          createdAtMs: 1000,
                          updatedAtMs: 1000,
                          lastUsedAtMs: 1000,
                          useCount: 1,
                        },
                      ];
                    };
                    export const listOrdisEpisodes = async () => [];
                    export const listOrdisRecentQueries = () => [];
                    export const listOrdisWorkflowActions = () => [];
                    export const upsertOrdisMemory = async () => {};
                    export const deleteOrdisMemory = async () => {};
                    export const clearOrdisMemories = async () => {};
                    export const clearAutoLearnedOrdisMemories = async () => {};
                    export const getOrdisAutoLearnEnabled = () => true;
                    export const setOrdisAutoLearnEnabled = () => {};
                    export const getLastShipLog = () => null;
                    export const getLastOrbiterShipLog = () => null;
                    export const loadOrdisEmotionState = async () => ({ mood: 'idle', valence: 0, energy: 0.5, intimacy: 0.5, totalTurns: 0, lastInteractionMs: 0 });
                    export const saveOrdisEmotionState = async () => {};
                    export const recordOrdisEmotionEvent = async () => ({ mood: 'idle', valence: 0, energy: 0.5, intimacy: 0.5, totalTurns: 0, lastInteractionMs: 0 });
                    export const resetOrdisEmotionState = async () => ({ mood: 'idle', valence: 0, energy: 0.5, intimacy: 0.5, totalTurns: 0, lastInteractionMs: 0 });
                    export const runOrdisSleepTimeReflection = async () => ({ aborted: false });
                    export const getMultilingualModelStatus = async () => { window.__calls.getMultilingualModelStatus++; return { available: true, downloading: false, progress: 100 }; };
                    export const downloadMultilingualModel = async () => {};
                    export const removeMultilingualModel = async () => {};
                    export const subscribeOrdisMemoryAndEmotion = () => () => {};
                    export const ORDIS_MEMORY_UPDATED_EVENT = 'ordis-memory-updated';
                    export const ORDIS_EMOTION_UPDATED_EVENT = 'ordis-emotion-updated';
                  `,
                };
              case 'goalRuntime':
                return {
                  loader: 'js',
                  contents: `
                    export const listOrdisGoals = async () => { window.__calls.listOrdisGoals++; return []; };
                    export const upsertOrdisGoal = async () => {};
                    export const deleteOrdisGoal = async () => {};
                    export const updateOrdisGoalStatus = async () => {};
                    export const subscribeOrdisGoals = () => () => {};
                    export const evaluateAndNotifyActiveGoals = async () => ({ evaluated: 0, triggered: [] });
                    export const ORDIS_GOALS_UPDATED_EVENT = 'ordis-goals-updated';
                  `,
                };
              case 'mcpRuntime':
                return {
                  loader: 'js',
                  contents: `
                    export const loadExternalMcpServers = () => [];
                    export const listExternalMcpServers = () => [];
                    export const saveExternalMcpServers = () => {};
                    export const getLocalMcpServerStatus = async () => { window.__calls.getLocalMcpServerStatus++; return { running: false, url: '', token: '' }; };
                    export const startLocalMcpServer = async () => ({ running: true, url: 'http://127.0.0.1:4123', token: 'tok' });
                    export const stopLocalMcpServer = async () => ({ running: false, url: '', token: '' });
                    export const discoverExternalMcpServerTools = async () => ({ ok: true, tools: [] });
                    export const probeExternalMcpServer = async () => ({ ok: true, tools: [] });
                    export const getLocalMcpClientConfigSnippet = () => '{}';
                    export const buildExternalMcpClientConfig = () => '{}';
                    export const exportLocalMcpReadOnlyManifest = () => new Array(12).fill({ name: 'tool' });
                    export const MCP_SERVERS_UPDATED_EVENT = 'ordis-mcp-servers-updated';
                  `,
                };
              case 'AccountProvider':
                return { loader: 'js', contents: 'export const useAccounts = () => ({ scope: "acc-1" });' };
              case 'WorldProvider':
                return { loader: 'js', contents: 'export const useWorld = () => ({ status: null });' };
              case 'useCollectionSnapshot':
                return {
                  loader: 'js',
                  contents: `export const useCollectionSnapshot = () => { window.__calls.useCollectionSnapshot++; return null; };`,
                };
              case 'OrdisStyleBookPanel':
                return {
                  loader: 'js',
                  contents: 'export function OrdisStyleBookPanel() { return null; } export default OrdisStyleBookPanel;',
                };
              case 'CustomSelect':
                return {
                  loader: 'js',
                  resolveDir: SRC_DIR,
                  contents: `
                    import React from 'react';
                    export default function CustomSelect({ value, onChange, options = [], ariaLabel }) {
                      return React.createElement('button', { type: 'button', 'aria-label': ariaLabel || 'select', onClick: () => options[0] && onChange(options[0].value) }, String(value ?? ''));
                    }
                  `,
                };
              case 'react-i18next':
                return {
                  loader: 'js',
                  contents: `
                    export const useTranslation = () => ({ i18n: { language: "en" }, t: k => k });
                    export const initReactI18next = { type: "3rdParty", init: () => {} };
                  `,
                };
              case 'core':
                return { loader: 'js', contents: 'export const invoke = async () => null; export const isTauri = () => false;' };
              case 'event':
                return {
                  loader: 'js',
                  contents: `
                    export const emit = async (name, payload) => {
                      window.__emittedEvents.push({ name, payload });
                    };
                    export const listen = async () => () => {};
                  `,
                };
              default:
                return { loader: 'js', contents: '' };
            }
          });
        },
      },
    ],
  });

  const { dom, win } = createDomEnv();
  try {
    win.__calls = {
      loadLedger: 0,
      listSavedLoadouts: 0,
      loadTodos: 0,
      listOrdisMemories: 0,
      listOrdisGoals: 0,
      getLocalMcpServerStatus: 0,
      getMultilingualModelStatus: 0,
      listSavedKeys: 0,
      useCollectionSnapshot: 0,
    };
    win.__emittedEvents = [];
    let domConfigEvents = 0;
    win.addEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, () => {
      domConfigEvents += 1;
    });

    dom.window.eval(built.outputFiles[0].text);

    // 1) Mount section="perception" -> 0 unrelated data hooks/fetches
    win.mountSection('perception');
    await sleep(120);
    assert.deepEqual(win.__calls, {
      loadLedger: 0,
      listSavedLoadouts: 0,
      loadTodos: 0,
      listOrdisMemories: 0,
      listOrdisGoals: 0,
      getLocalMcpServerStatus: 0,
      getMultilingualModelStatus: 0,
      listSavedKeys: 0,
      useCollectionSnapshot: 0,
    });

    // 2) Mount section="ai" -> verify debounced baseUrl commits + denylist attributes
    win.mountSection('ai');
    await sleep(120);

    const apiKeyInput = win.document.querySelector('input[type="password"][data-ordis-denylist="true"]');
    assert.ok(apiKeyInput, 'expected API key input to carry data-ordis-denylist="true"');
    const denylistedInAi = win.document.querySelectorAll('[data-ordis-denylist="true"]');
    assert.ok(denylistedInAi.length >= 4, 'expected multiple denylisted secret/reset controls in AiProvidersSection');

    // Verify semanticUiModel blocks denylisted targets
    assert.equal(
      isDenylistedUiTarget({ dataOrdisDenylist: apiKeyInput.getAttribute('data-ordis-denylist') }),
      true,
    );

    const baseUrlInput = Array.from(win.document.querySelectorAll('input[type="url"], input[type="text"]')).find(
      el => {
        const val = (el as HTMLInputElement).value;
        return val.startsWith('http');
      },
    ) as HTMLInputElement | undefined;
    assert.ok(baseUrlInput, 'expected baseUrl input in AiProvidersSection');

    domConfigEvents = 0;
    win.__emittedEvents = [];

    const targetUrl = 'https://proxy.tenno.test/v1';
    for (let i = 1; i <= targetUrl.length; i += 1) {
      setNativeInputValue(win, baseUrlInput, targetUrl.slice(0, i));
    }
    assert.equal(domConfigEvents, 0, 'baseUrl typing must not dispatch config-updated per keystroke');
    assert.equal(
      win.__emittedEvents.filter((e: { name: string }) => e.name === 'assistant-config-updated').length,
      0,
      'baseUrl typing must not emit cross-window IPC per keystroke',
    );

    // Commit immediately on blur (React 19 delegates onBlur to bubbling focusout)
    baseUrlInput.focus();
    baseUrlInput.dispatchEvent(new win.FocusEvent('focusout', { bubbles: true }));
    baseUrlInput.blur();
    await sleep(40);
    assert.equal(domConfigEvents, 1, 'baseUrl blur must commit exactly once');
    assert.equal(
      win.__emittedEvents.filter((e: { name: string }) => e.name === 'assistant-config-updated').length,
      1,
      'baseUrl blur must emit exactly one cross-window IPC event',
    );
    const persisted = win.localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY) ?? '';
    assert.ok(persisted.includes(targetUrl), 'committed baseUrl must persist to localStorage');

    // Also verify debounce commit (400ms idle) without blur
    domConfigEvents = 0;
    win.__emittedEvents = [];
    const debouncedUrl = 'https://debounced.tenno.test/v1';
    setNativeInputValue(win, baseUrlInput, debouncedUrl);
    await sleep(120);
    assert.equal(domConfigEvents, 0, 'must not commit before 400ms debounce elapses');
    await sleep(360);
    assert.equal(domConfigEvents, 1, 'must commit once after 400ms idle debounce');

    // Verify unmount within <400ms flushes pending baseUrl draft cleanly (e.g. Escape close)
    domConfigEvents = 0;
    win.__emittedEvents = [];
    const unmountUrl = 'https://escape-unmount.tenno.test/v1';
    setNativeInputValue(win, baseUrlInput, unmountUrl);
    assert.equal(domConfigEvents, 0, 'draft edit must not commit synchronously');
    win.unmountSection();
    await sleep(40);
    assert.equal(domConfigEvents, 1, 'unmounting within <400ms must flush pending baseUrl draft once');
    assert.equal(
      win.__emittedEvents.filter((e: { name: string }) => e.name === 'assistant-config-updated').length,
      1,
      'unmount flush must emit assistant-config-updated once',
    );
    assert.ok(
      (win.localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY) ?? '').includes(unmountUrl),
      'unmount flush must persist edited baseUrl to localStorage',
    );

    // 3) Mount section="memory" -> verify denylist controls + debounced & unmount-flushed embeddingModelId
    const seededApiHybrid = updateActiveAssistantProfile(
      parseStoredAssistantConfigStore(win.localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY), null),
      { embeddingMode: 'api_hybrid', embeddingModelId: '' },
    );
    win.localStorage.setItem(ASSISTANT_PROFILES_STORAGE_KEY, serializeAssistantConfigStore(seededApiHybrid));
    win.mountSection('memory');
    const deadline = Date.now() + 600;
    while (
      win.document.querySelectorAll('[data-ordis-denylist="true"]').length < 2 &&
      Date.now() < deadline
    ) {
      await sleep(20);
    }
    assert.ok(
      win.document.querySelectorAll('[data-ordis-denylist="true"]').length >= 2,
      'AiMemoryGoalsSection destructive reset/clear buttons must carry data-ordis-denylist="true"',
    );
    const embeddingInput = win.document.querySelector(
      'input[placeholder="text-embedding-3-small"]',
    ) as HTMLInputElement | null;
    assert.ok(embeddingInput, 'expected embeddingModelId input in api_hybrid mode');
    domConfigEvents = 0;
    win.__emittedEvents = [];
    const targetEmbeddingModel = 'text-embedding-3-large';
    for (let i = 1; i <= targetEmbeddingModel.length; i += 1) {
      setNativeInputValue(win, embeddingInput, targetEmbeddingModel.slice(0, i));
    }
    assert.equal(domConfigEvents, 0, 'embeddingModelId typing must not persist per keystroke');
    assert.equal(
      win.__emittedEvents.filter((e: { name: string }) => e.name === 'assistant-config-updated').length,
      0,
      'embeddingModelId typing must not emit cross-window IPC per keystroke',
    );
    win.unmountSection();
    await sleep(40);
    assert.equal(domConfigEvents, 1, 'unmounting AiMemoryGoalsSection within <400ms must flush embeddingModelId');
    assert.ok(
      (win.localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY) ?? '').includes(targetEmbeddingModel),
      'unmount flush must persist embeddingModelId to localStorage',
    );

    win.mountSection('mcp');
    await sleep(80);
    assert.ok(
      win.document.querySelectorAll('[data-ordis-denylist="true"]').length >= 1,
      'AiMcpSection local server / auth controls must carry data-ordis-denylist="true"',
    );
  } finally {
    dom.window.close();
  }
});

test('AssistantDrawer prunes truncated descendant forks in React state so later turns never resurrect them', async () => {
  const realSessionRuntimePath = path.join(SRC_DIR, 'assistant', 'sessionRuntime.ts').replace(/\\/g, '/');
  const built = await esbuildBuild({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { MotionProvider } from './MotionProvider';
        import AssistantDrawer from './AssistantDrawer';

        createRoot(document.getElementById('root')).render(
          <MotionProvider>
            <AssistantDrawer
              open={true}
              onClose={() => {}}
              activePage="market"
              onNavigate={() => {}}
            />
          </MotionProvider>
        );
      `,
      resolveDir: SRC_DIR,
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    plugins: [
      {
        name: 'zod-cjs',
        setup(b: any) {
          b.onResolve({ filter: /^zod$/ }, () => ({ path: require.resolve('zod') }));
        },
      },
      {
        name: 'assets',
        setup(b: any) {
          b.onResolve({ filter: /\.(css|png|jpg|jpeg|webp|svg|riv|wasm)(\?.*)?$/ }, (a: any) => ({
            path: a.path,
            namespace: 'asset-stub',
          }));
          b.onLoad({ filter: /.*/, namespace: 'asset-stub' }, (a: any) => ({
            loader: 'js',
            contents: a.path.endsWith('.css') ? '' : 'export default "";',
          }));
        },
      },
      {
        name: 'branch-mocks',
        setup(b: any) {
          b.onResolve(
            {
              filter:
                /^(\.\.?\/.*)?(MarkdownMessage|api|assistantClient|assistantMarketRuntime|assistantRuntime|sessionRuntime|AccountProvider|WorldProvider|useCollectionSnapshot|useMarketPrices|useTodos|useOrdisAppearance|useOrdisReactionPrefs|todoRuntime|OrdisAvatar|OrdisReactionFx|memoryRuntime|styleRuntime)(\.tsx?|\.js)?$|^(react-i18next|@tauri-apps\/api\/core|@tauri-apps\/api\/event)$/,
            },
            (a: any) => ({ path: a.path, namespace: 'mock' }),
          );
          b.onLoad({ filter: /.*/, namespace: 'mock' }, (a: any) => {
            const base = a.path.replace(/^.*\//, '').replace(/\.(tsx?|js)$/, '');
            switch (base) {
              case 'MarkdownMessage':
                return {
                  loader: 'js',
                  resolveDir: SRC_DIR,
                  contents: `
                    import React from 'react';
                    export default function MarkdownMessage({ content }) {
                      return React.createElement('div', { className: 'mockMarkdown' }, content);
                    }
                  `,
                };
              case 'api':
                return {
                  loader: 'js',
                  contents: `
                    export const native = false;
                    export const loadLedger = async () => null;
                    export const openReferenceUrl = async () => {};
                    export const registerUiLangResolver = () => {};
                  `,
                };
              case 'assistantClient':
                return {
                  loader: 'js',
                  contents: `
                    export const runAssistantTurnStream = async () => ({
                      text: 'Fresh post-switch reply',
                      cards: [],
                      followUps: [],
                      toolRuns: [],
                      telemetry: { totalDurationMs: 5 },
                    });
                    export const runBackgroundMemoryConsolidationLlm = async () => null;
                    export const fetchProviderModels = async () => ({ models: [], source: 'remote', fetchedAt: '' });
                    export const createAssistantFetch = () => fetch;
                  `,
                };
              case 'assistantMarketRuntime':
                return {
                  loader: 'js',
                  contents: `
                    export const executeMarketOrderPlan = async () => ({});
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
                    export const loadAssistantStaticData = async () => ({ catalog: [], relics: [] });
                    export const buildLiveAssistantContext = () => ({});
                    export const createTauriAssistantHooks = () => ({});
                  `,
                };
              case 'memoryRuntime':
                return {
                  loader: 'js',
                  contents: `
                    export const listOrdisMemories = async () => [];
                    export const listOrdisEpisodes = async () => [];
                    export const listOrdisRecentQueries = () => [];
                    export const listOrdisWorkflowActions = () => [];
                    export const searchOrdisMemoriesHybrid = async () => [];
                    export const searchOrdisEpisodes = async () => [];
                    export const loadOrdisEmotionState = async () => ({ mood: 'idle', valence: 0, energy: 0.5, glitchIntensity: 0 });
                    export const recordOrdisEmotionEvent = async () => ({ mood: 'idle', valence: 0, energy: 0.5, glitchIntensity: 0 });
                    export const subscribeOrdisMemoryAndEmotion = () => () => {};
                    export const getMemoryScopeEpoch = () => 1;
                    export const isMemoryWriteStale = () => false;
                    export const getLastShipLog = () => null;
                    export const getLastAutoSleepReflectionAt = () => 0;
                    export const setLastAutoSleepReflectionAt = () => {};
                    export const getOrdisAutoLearnEnabled = () => false;
                    export const recordOrdisRecentQuery = () => {};
                    export const recordOrdisWorkflowActions = () => {};
                    export const recordOrdisEpisode = async () => false;
                    export const deleteOrdisMemory = async () => false;
                    export const upsertOrdisMemory = async () => null;
                    export const runPostTurnMemoryConsolidation = async () => ({ applied: [], prunedIds: [], aborted: false });
                    export const runOrdisSleepTimeReflection = async () => null;
                  `,
                };
              case 'styleRuntime':
                return {
                  loader: 'js',
                  contents: `
                    export const prepareOrdisStyleContext = async () => ({ styleProfile: null, styleBlock: '' });
                  `,
                };
              case 'sessionRuntime':
                return {
                  loader: 'js',
                  resolveDir: SRC_DIR,
                  contents: `
                    import {
                      commitActiveBranchTail,
                      deriveSessionTitle,
                      pruneSessionBranchesFrom,
                      selectBranchAtFork,
                      snapshotBranchBeforeFork,
                    } from ${JSON.stringify(realSessionRuntimePath)};
                    export {
                      commitActiveBranchTail,
                      deriveSessionTitle,
                      pruneSessionBranchesFrom,
                      selectBranchAtFork,
                      snapshotBranchBeforeFork,
                    };
                    const seededMessages = [
                      { id: 'u1-a', seq: 1, role: 'user', content: 'Root prompt A', createdAtMs: 1001 },
                      { id: 'a1-a', seq: 2, role: 'assistant', content: 'Root reply A', createdAtMs: 1002 },
                      { id: 'u2-a', seq: 3, role: 'user', content: 'Child prompt A', createdAtMs: 1003 },
                      { id: 'a2-a', seq: 4, role: 'assistant', content: 'Child reply A', createdAtMs: 1004 },
                    ];
                    const seededBranches = {
                      1: {
                        forkSeq: 1,
                        activeIndex: 0,
                        branches: [
                          { createdAtMs: 1001, messages: seededMessages },
                          {
                            createdAtMs: 1010,
                            messages: [
                              { id: 'u1-b', seq: 1, role: 'user', content: 'Root prompt B', createdAtMs: 1010 },
                              { id: 'a1-b', seq: 2, role: 'assistant', content: 'Root reply B', createdAtMs: 1011 },
                            ],
                          },
                        ],
                      },
                      3: {
                        forkSeq: 3,
                        activeIndex: 0,
                        branches: [
                          { createdAtMs: 1003, messages: seededMessages.slice(2) },
                          {
                            createdAtMs: 1005,
                            messages: [
                              { id: 'u2-b', seq: 3, role: 'user', content: 'Child prompt B', createdAtMs: 1005 },
                              { id: 'a2-b', seq: 4, role: 'assistant', content: 'Child reply B', createdAtMs: 1006 },
                            ],
                          },
                        ],
                      },
                    };
                    const seeded = {
                      id: 'sess-branch-prune-1',
                      title: 'Branch Prune Session',
                      createdAtMs: 1000,
                      updatedAtMs: 2000,
                      messages: seededMessages,
                    };
                    let storedBranches = seededBranches;
                    window.__savedBranchesLog = [];
                    window.__truncateLog = [];
                    export const createSessionId = () => 'sess-new';
                    export const listAssistantSessions = async () => [{ id: seeded.id, title: seeded.title, messageCount: seeded.messages.length, updatedAtMs: seeded.updatedAtMs }];
                    export const loadAssistantSession = async () => seeded;
                    export const saveAssistantTurn = async () => {};
                    export const updateAssistantMessageCards = async () => {};
                    export const renameAssistantSession = async () => {};
                    export const pinAssistantSession = async () => {};
                    export const deleteAssistantSession = async () => {};
                    export const searchAssistantSessionsHybrid = async () => [];
                    export const truncateAssistantSessionFrom = async (_scope, _sid, fromSeq, opts) => {
                      window.__truncateLog.push({ fromSeq, opts });
                      storedBranches = pruneSessionBranchesFrom(storedBranches, fromSeq, opts);
                    };
                    export const loadSessionBranches = () => storedBranches;
                    export const saveSessionBranches = (_scope, _sid, nextMap) => {
                      storedBranches = nextMap;
                      window.__savedBranchesLog.push(Object.keys(nextMap).map(Number).sort((a, b) => a - b));
                    };
                  `,
                };
              case 'AccountProvider':
                return { loader: 'js', contents: 'export const useAccounts = () => ({ scope: "acc-1" });' };
              case 'WorldProvider':
                return {
                  loader: 'js',
                  resolveDir: SRC_DIR,
                  contents: `import { emptyWorld } from './worldModel'; const EMPTY = emptyWorld(); export const useWorld = () => ({ status: EMPTY, loaded: true, busy: false });`,
                };
              case 'useCollectionSnapshot':
                return { loader: 'js', contents: 'export const useCollectionSnapshot = () => null;' };
              case 'useMarketPrices':
                return { loader: 'js', contents: 'export const useMarketPrices = () => ({ snapshot: null }); export const loadMarketPrices = async () => null;' };
              case 'useTodos':
                return {
                  loader: 'js',
                  contents: `
                    const EMPTY_COUNTS = { totalCount: 0, readyNowCount: 0, triggeredNowCount: 0, anytimeCount: 0, waitingCount: 0, completedCount: 0 };
                    const EMPTY = [];
                    const NOOP = () => {};
                    export const useTodos = () => ({
                      scope: 'acc-1',
                      todos: EMPTY,
                      evaluatedTodos: EMPTY,
                      sortedForHud: EMPTY,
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
                      reload: async () => {},
                    });
                  `,
                };
              case 'useOrdisAppearance':
                return { loader: 'js', contents: 'export const useOrdisAppearance = () => ["sentinel", () => {}];' };
              case 'useOrdisReactionPrefs':
                return {
                  loader: 'js',
                  contents: `
                    export const subscribeOrdisLiveReaction = () => () => {};
                    export const broadcastOrdisLiveReaction = () => {};
                    export const useOrdisLiveReaction = () => null;
                    export const useOrdisReactionPrefs = () => ({ prefs: {} });
                    export const useOrdisQuipPack = () => ({ pack: null });
                  `,
                };
              case 'todoRuntime':
                return {
                  loader: 'js',
                  contents: `
                    export const loadTodos = async () => [];
                    export const saveTodos = async () => {};
                    export const openTodoHud = async () => {};
                    export const isTodoHudOpen = async () => false;
                    export const toggleTodoHud = async () => false;
                  `,
                };
              case 'OrdisAvatar':
                return { loader: 'js', contents: 'export default function OrdisAvatar() { return null; }' };
              case 'OrdisReactionFx':
                return {
                  loader: 'js',
                  contents: `
                    export const OrdisReactionFx = () => null;
                    export const OrdisReactionCapsule = () => null;
                    export const OrdisReactionInlineBanner = () => null;
                  `,
                };
              case 'react-i18next':
                return {
                  loader: 'js',
                  contents: `
                    export const useTranslation = () => ({ i18n: { language: "en" }, t: k => k });
                    export const initReactI18next = { type: '3rdParty', init: () => {} };
                  `,
                };
              case 'core':
                return {
                  loader: 'js',
                  contents: `
                    export const invoke = async () => null;
                    export const isTauri = () => false;
                    export class Channel { constructor() { this.onmessage = null; } }
                  `,
                };
              case 'event':
                return { loader: 'js', contents: 'export const emit = async () => {}; export const listen = async () => () => {};' };
              default:
                return { loader: 'js', contents: '' };
            }
          });
        },
      },
    ],
  });

  const { dom, win } = createDomEnv();
  try {
    const readyStore = updateActiveAssistantProfile(parseStoredAssistantConfigStore(null, null), {
      model: 'deepseek-chat',
    });
    win.localStorage.setItem(ASSISTANT_PROFILES_STORAGE_KEY, serializeAssistantConfigStore(readyStore));
    dom.window.eval(built.outputFiles[0].text);
    await sleep(220);

    // 1) Switch branch at fork seq 1 -> must prune descendant fork seq 3 from React state & saved map
    const nextBranchBtns = Array.from(win.document.querySelectorAll('button[aria-label="Next branch"]')) as HTMLButtonElement[];
    assert.ok(nextBranchBtns.length >= 2, `expected fork 1 and fork 3 branch buttons, got ${nextBranchBtns.length}`);
    nextBranchBtns[0].click();
    await sleep(120);

    const toPlain = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

    assert.ok(win.__savedBranchesLog.length >= 1, 'branch switch must save pruned branches');
    assert.deepEqual(
      toPlain(win.__savedBranchesLog[win.__savedBranchesLog.length - 1]),
      [1],
      'branch switch at seq 1 must prune descendant fork seq 3',
    );
    assert.deepEqual(toPlain(win.__truncateLog[win.__truncateLog.length - 1]), {
      fromSeq: 1,
      opts: { preserveForkSeq: 1 },
    });

    // 2) Send a new turn after switching branch -> commitActiveBranchTail must NOT resurrect fork seq 3
    const textarea = win.document.querySelector('textarea.cmdComposerTextarea') as HTMLTextAreaElement | null;
    assert.ok(textarea, 'expected composer textarea');
    setNativeInputValue(win, textarea, 'Follow-up after branch switch');
    const sendBtn = win.document.querySelector('button.cmdSendBtn') as HTMLButtonElement | null;
    assert.ok(sendBtn, 'expected send button');
    sendBtn.click();
    await sleep(220);

    assert.ok(
      win.__savedBranchesLog.length >= 2,
      `expected post-turn branch tail commit, got ${win.__savedBranchesLog.length} saves`,
    );
    assert.deepEqual(
      toPlain(win.__savedBranchesLog[win.__savedBranchesLog.length - 1]),
      [1],
      'post-turn commitActiveBranchTail must keep only fork 1 and never resurrect pruned fork 3',
    );

    // 3) Create a descendant fork at seq 3, then edit & resend seq 1 -> must prune fork 3 and never resurrect it
    const editBtnsBefore = Array.from(
      win.document.querySelectorAll('button[aria-label="Edit & resend"]'),
    ) as HTMLButtonElement[];
    assert.ok(editBtnsBefore.length >= 2, `expected edit buttons for seq 1 and seq 3, got ${editBtnsBefore.length}`);
    editBtnsBefore[1].click();
    await sleep(120);
    assert.deepEqual(
      toPlain(win.__savedBranchesLog[win.__savedBranchesLog.length - 1]),
      [1, 3],
      'editing seq 3 must create descendant fork seq 3 alongside fork 1',
    );
    setNativeInputValue(win, textarea, 'Edited child prompt at seq 3');
    (win.document.querySelector('button.cmdSendBtn') as HTMLButtonElement).click();
    await sleep(220);
    assert.deepEqual(
      toPlain(win.__savedBranchesLog[win.__savedBranchesLog.length - 1]),
      [1, 3],
      'sending edited child turn must preserve forks [1, 3]',
    );

    const editBtnsAtRoot = Array.from(
      win.document.querySelectorAll('button[aria-label="Edit & resend"]'),
    ) as HTMLButtonElement[];
    editBtnsAtRoot[0].click();
    await sleep(120);
    assert.deepEqual(
      toPlain(win.__savedBranchesLog[win.__savedBranchesLog.length - 1]),
      [1],
      'editing root seq 1 must prune descendant fork seq 3 from React state & saved map',
    );
    setNativeInputValue(win, textarea, 'Edited root prompt at seq 1');
    (win.document.querySelector('button.cmdSendBtn') as HTMLButtonElement).click();
    await sleep(220);
    assert.deepEqual(
      toPlain(win.__savedBranchesLog[win.__savedBranchesLog.length - 1]),
      [1],
      'sending edited root turn must never resurrect pruned descendant fork seq 3',
    );

    // 4) Regenerate last turn -> preserves fork seq 1 cleanly via pruneSessionBranchesFrom
    const regenBtn = win.document.querySelector('button[title="Regenerate"]') as HTMLButtonElement | null;
    assert.ok(regenBtn, 'expected Regenerate button on latest assistant turn');
    const truncateCountBeforeRegen = win.__truncateLog.length;
    regenBtn.click();
    await sleep(240);
    assert.ok(win.__truncateLog.length > truncateCountBeforeRegen, 'Regenerate must call truncateAssistantSessionFrom');
    assert.deepEqual(toPlain(win.__truncateLog[win.__truncateLog.length - 1]), {
      fromSeq: 1,
      opts: { preserveForkSeq: 1 },
    });
    assert.deepEqual(
      toPlain(win.__savedBranchesLog[win.__savedBranchesLog.length - 1]),
      [1],
      'Regenerate at seq 1 must keep pruned fork map [1]',
    );
  } finally {
    dom.window.close();
  }
});

test('Wave 2 decomposition meets LOC budgets, removes lucide-react, verifies every /reference/ui/ asset on disk, and enforces denylist + polling hygiene', () => {
  const companionSrc = readSrc('OrdisCompanion.tsx');
  const aiSettingsRouterSrc = readSrc('OrdisAiSettings.tsx');
  const settingsSrc = readSrc('Settings.tsx');
  const memorySectionSrc = readSrc('settings/ai/AiMemoryGoalsSection.tsx');

  // 1) LOC budgets
  const companionLines = companionSrc.split(/\r?\n/).length;
  assert.ok(
    companionLines < 1500,
    `OrdisCompanion.tsx must be < 1500 LOC after decomposition (got ${companionLines})`,
  );
  const aiRouterLines = aiSettingsRouterSrc.split(/\r?\n/).length;
  assert.ok(
    aiRouterLines < 60,
    `OrdisAiSettings.tsx router must stay thin (< 60 LOC, got ${aiRouterLines})`,
  );

  // 2) Settings.tsx denylist annotations (4 sensitive container wrappers + dynamic denylist toggle for safe mode / memory scan)
  const settingsDenylistMatches = settingsSrc.match(/data-ordis-denylist="true"/g) ?? [];
  assert.ok(
    settingsDenylistMatches.length >= 4,
    `Settings.tsx must annotate sensitive sections with data-ordis-denylist="true" (got ${settingsDenylistMatches.length})`,
  );
  assert.match(settingsSrc, /data-ordis-denylist=\{denylist\?'true':undefined\}/);

  // 3) AiMemoryGoalsSection multilingual polling >= 2500ms and visibility-gated
  assert.match(memorySectionSrc, /MULTILINGUAL_POLL_MS\s*=\s*2500/);
  assert.match(memorySectionSrc, /document\.visibilityState\s*===\s*'visible'/);
  assert.match(memorySectionSrc, /visibilitychange/);
  assert.doesNotMatch(memorySectionSrc, /setInterval\([\s\S]*?,\s*1200\s*\)/);

  // 4) Zero lucide-react imports & 100% verified /reference/ui/* asset paths across all Wave 2 TSX files
  const tsxFiles = [
    'OrdisCompanion.tsx',
    'ordis/OrdisBubbleOverlay.tsx',
    'ordis/OrdisQuickAskPanel.tsx',
    'ordis/OrdisContextMenu.tsx',
    'OrdisAiSettings.tsx',
    'settings/ai/AiPerceptionSection.tsx',
    'settings/ai/AiProvidersSection.tsx',
    'settings/ai/AiMemoryGoalsSection.tsx',
    'settings/ai/AiMcpSection.tsx',
  ];

  const referencedAssets = new Set<string>();
  for (const rel of tsxFiles) {
    const src = readSrc(rel);
    assert.doesNotMatch(
      src,
      /from\s+['"]lucide-react['"]/,
      `${rel} must not import lucide-react`,
    );
    for (const m of src.matchAll(/\/reference\/ui\/([A-Za-z0-9._-]+)/g)) {
      const assetName = m[1];
      assert.notEqual(assetName, 'world.png', `${rel} must not use generic world.png`);
      referencedAssets.add(assetName);
      const diskPath = path.join(PUBLIC_UI_DIR, assetName);
      assert.ok(
        fs.existsSync(diskPath),
        `Referenced UI asset /reference/ui/${assetName} in ${rel} does not exist on disk at ${diskPath}`,
      );
    }
  }
  assert.ok(referencedAssets.size >= 10, 'expected verified Warframe UI assets across new TSX files');

  // 5) CompanionRiveContract v1 props & conditional Quick Ask mount preserved on OrdisCompanion.tsx
  assert.match(companionSrc, /<VoiceReactiveOrdisAvatar[\s\S]*?useRive=\{true\}/);
  assert.match(companionSrc, /quickAskOpen && !dragging && \(\s*<OrdisQuickAskPanel/);
  for (const prop of [
    'mood={mood}',
    'appearance={ordisAppearance}',
    'look={effectiveLook}',
    'blinking={director.blinking}',
    'facing={facing}',
    'behavior={effectiveBehavior}',
    'dragInertia={dragInertia}',
    'flightVelocity={flightVelocity}',
    'diveTiltOverride={diveTiltOverride}',
    'turnXOverride={turnXOverride}',
    'talking={isTalking}',
    'propKind={director.propKind}',
    'valence={emotionState.valence}',
    'energy={emotionState.energy}',
    'beatOnset={director.beatOnsetState}',
    'onPartInteract={pointerPhysics.handlePartInteract}',
  ]) {
    assert.ok(companionSrc.includes(prop), `OrdisCompanion.tsx missing Rive contract prop ${prop}`);
  }
});
