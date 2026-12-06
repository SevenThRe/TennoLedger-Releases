import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import {
  createAssistantFetch,
  fetchProviderModels,
  runAssistantTurnStream,
  testAssistantConnection,
  type AssistantStepTrace,
} from '../src/assistantClient.ts';
import {
  buildRegistryWithExternalMcpTools,
  callExternalMcpTool,
} from '../src/assistant/mcpRuntime.ts';
import type { ExternalMcpServerConfig } from '../src/assistant/mcpModel.ts';
import { createDefaultCapabilityRegistry } from '../src/assistant/capabilities/index.ts';
import {
  extractAssistantCardsFromToolResults,
  type AssistantConfig,
  type AssistantToolRunRecord,
} from '../src/assistantConfigModel.ts';
import {
  buildDeterministicRollingSummary,
  buildModelMessagesForTurn,
  type SessionModelInputMessage,
} from '../src/assistant/contextWindowModel.ts';
import { classifyAssistantError, redactSecrets } from '../src/assistant/errorModel.ts';
import {
  isModCompatibleWithEquipment,
  resolveBuildLoadout,
  resolveProposalToDraft,
  type LoadoutCatalogItem,
} from '../src/assistant/loadoutModel.ts';
import {
  deleteSavedLoadout,
  fetchMissingPurchaseQuotes,
  listSavedLoadouts,
  saveAdoptedLoadout,
} from '../src/assistant/loadoutRuntime.ts';
import {
  deleteAssistantSession,
  listAssistantSessions,
  loadAssistantSession,
  pinAssistantSession,
  renameAssistantSession,
  saveAssistantTurn,
  truncateAssistantSessionFrom,
  updateAssistantMessageCards,
} from '../src/assistant/sessionRuntime.ts';
import { dispatchCohesiveTool } from '../src/assistant/toolSchemas.ts';
import {
  defaultWebSearchConfig,
  isAllowedExcerptUrl,
  parseSearchSourcePayload,
  sanitizeHttpUrl,
} from '../src/assistant/webSearchModel.ts';
import { executeWebSearch, fetchWebPageExcerpt } from '../src/assistant/webSearchRuntime.ts';
import { createDeterministicEvalContext, scoreEvalCase } from './evals/scorer.ts';

function makeConfig(overrides: Partial<AssistantConfig> = {}): AssistantConfig {
  return {
    presetId: 'openai',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    requiresApiKey: true,
    ...overrides,
  };
}

function withMockFetch<T>(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  fn: () => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = handler as typeof fetch;
  return fn().finally(() => {
    globalThis.fetch = original;
  });
}

function withMockLocalStorage<T>(fn: (store: Map<string, string>) => Promise<T> | T): Promise<T> {
  const store = new Map<string, string>();
  const mockStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  } as Storage;

  const prev = (globalThis as { localStorage?: Storage }).localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  return Promise.resolve()
    .then(() => fn(store))
    .finally(() => {
      if (prev === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        Object.defineProperty(globalThis, 'localStorage', {
          value: prev,
          configurable: true,
          writable: true,
        });
      }
    });
}

const ZERO_USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

// ---------------------------------------------------------------------------
// FE-02: Transient retry must NOT re-execute mutating tools; card dedupe
// ---------------------------------------------------------------------------
test('FE-02: runAssistantTurnStream does not retry after a tool has already executed', async () => {
  const ctx = createDeterministicEvalContext();
  let saveCalls = 0;
  let streamCalls = 0;

  const model = new MockLanguageModelV4({
    doStream: async () => {
      streamCalls += 1;
      if (streamCalls === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: 'tc-1',
                toolName: 'manage_todos',
                input: JSON.stringify({ action: 'add', title: 'Eidolon Hunt' }),
              },
              {
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage: ZERO_USAGE,
              },
            ],
          }),
        };
      }
      const err = new Error('HTTP 503 Service Unavailable') as Error & { statusCode?: number };
      err.statusCode = 503;
      throw err;
    },
  });

  await assert.rejects(
    () =>
      runAssistantTurnStream({
        config: makeConfig(),
        hasSavedKey: false,
        inlineApiKey: '',
        lang: 'en',
        messages: [{ role: 'user', content: 'Add Eidolon Hunt to my todo list' }],
        ctx,
        hooks: {
          saveTodos: async () => {
            saveCalls += 1;
          },
        },
        modelOverride: model,
      }),
    /503/,
  );

  assert.equal(saveCalls, 1, 'Mutating todo tool must run exactly once and never be retried');
  assert.equal(streamCalls, 2, 'Step 2 transient failure after tool execution must not trigger retry');
});

test('FE-02: extractAssistantCardsFromToolResults deduplicates web_search, build_loadout, and missing_purchase', () => {
  const ctx = createDeterministicEvalContext();
  const proposed = resolveProposalToDraft(ctx.catalog, {
    equipmentQuery: 'Torid',
    title: 'Torid Build',
    mods: [{ name: 'Vital Sense', rank: 5 }],
  });
  const loadout = resolveBuildLoadout({
    draft: proposed.draft,
    catalog: ctx.catalog,
    inventory: ctx.inventory,
    plannerMods: ctx.plannerMods,
    tradableSlugs: ctx.tradableSlugs,
    marketPrices: ctx.marketPrices,
    itemDetails: ctx.itemDetails,
    en: true,
  });

  const wsRun: AssistantToolRunRecord = {
    tool: 'web_search',
    args: { query: 'torid build' },
    result: {
      ok: true,
      tool: 'web_search',
      data: {
        ok: true,
        query: 'torid build',
        siteFocus: 'builds',
        usedLayer: 'builtin_public',
        results: [
          { title: 'Torid Guide', url: 'https://wiki.warframe.com/w/Torid', snippet: 'Guide', source: 'wiki.warframe.com' },
        ],
        sources: [],
      },
    },
  };
  const loadoutRun: AssistantToolRunRecord = {
    tool: 'propose_build_loadout',
    args: {},
    result: { ok: true, tool: 'propose_build_loadout', data: { loadout, warnings: [] } },
  };
  const purchaseRun: AssistantToolRunRecord = {
    tool: 'prepare_missing_purchases',
    args: {},
    result: {
      ok: true,
      tool: 'prepare_missing_purchases',
      data: {
        title: 'Queue',
        playerPlatinum: 200,
        items: [
          {
            itemId: '/Lotus/Upgrades/Mods/Rifle/GalvanizedChamber',
            nameEn: 'Galvanized Chamber',
            nameZh: '镀层膛室',
            slug: 'galvanized_chamber',
            category: 'mod',
            targetRank: 10,
            maxRank: 10,
            rankMode: 'r0',
            referencePrice: 20,
            offers: [],
            selectedOfferIndex: 0,
            overpriced: false,
            overpriceRatio: null,
            ownedNow: false,
          },
        ],
      },
    },
  };

  const cards = extractAssistantCardsFromToolResults([
    wsRun,
    wsRun,
    loadoutRun,
    loadoutRun,
    purchaseRun,
    purchaseRun,
  ]);
  assert.equal(cards.filter(c => c.kind === 'web_search').length, 1);
  assert.equal(cards.filter(c => c.kind === 'build_loadout').length, 1);
  assert.equal(cards.filter(c => c.kind === 'missing_purchase').length, 1);
});

// ---------------------------------------------------------------------------
// FE-03: Rolling summary respects summaryUptoSeq, preserves chronology, & resets on truncate
// ---------------------------------------------------------------------------
test('FE-03: buildModelMessagesForTurn excludes seq <= summaryUptoSeq and preserves compaction chronology', () => {
  const history: SessionModelInputMessage[] = [];
  for (let i = 1; i <= 16; i++) {
    history.push({
      seq: i * 2 - 1,
      role: 'user',
      content: `Turn-${i} user question about Warframe farming topic #${i} ${'detail '.repeat(12)}`,
    });
    history.push({
      seq: i * 2,
      role: 'assistant',
      content: `Turn-${i} assistant answer with conclusion #${i} ${'analysis '.repeat(14)}`,
    });
  }

  // First compaction wave with tight budget
  const first = buildModelMessagesForTurn({
    history: history.slice(0, 20),
    newUserPrompt: 'Follow up 1',
    maxHistoryTokens: 320,
  });
  assert.ok(first.droppedMessages.length > 0);
  const summary1 = buildDeterministicRollingSummary({
    droppedMessages: first.droppedMessages,
    existingSummary: null,
    maxChars: 420,
  });
  const uptoSeq1 = first.droppedMessages.reduce((m, x) => Math.max(m, x.seq ?? 0), 0);
  assert.ok(uptoSeq1 > 0);

  // Second compaction wave: even with a larger budget, messages <= uptoSeq1 must NOT appear verbatim or in droppedMessages
  const grown = buildModelMessagesForTurn({
    history,
    newUserPrompt: 'Follow up 2',
    rollingSummary: summary1,
    summaryUptoSeq: uptoSeq1,
    maxHistoryTokens: 5_000,
  });
  assert.ok(
    !grown.messages.some(m => m.content.includes('Turn-1 user question') && !m.content.includes('[Earlier Conversation Summary]')),
    'Already-summarized turns must not be duplicated verbatim when context grows',
  );
  assert.ok(
    grown.droppedMessages.every(m => (m.seq ?? 0) > uptoSeq1),
    'Dropped messages must strictly follow summaryUptoSeq',
  );

  // Tight second wave: summary2 must keep newer turns and NOT re-append evicted Turn-1 after newer turns
  const second = buildModelMessagesForTurn({
    history,
    newUserPrompt: 'Follow up 3',
    rollingSummary: summary1,
    summaryUptoSeq: uptoSeq1,
    maxHistoryTokens: 320,
  });
  assert.ok(second.droppedMessages.length > 0);
  assert.ok(second.droppedMessages.every(m => (m.seq ?? 0) > uptoSeq1));
  const summary2 = buildDeterministicRollingSummary({
    droppedMessages: second.droppedMessages,
    existingSummary: summary1,
    maxChars: 420,
  });
  assert.ok(!summary2.includes('Turn-1 user question'), 'Evicted Turn-1 must not be re-appended after newer lines');
});

test('FE-03: consecutive leading assistant messages at cut boundary are all recorded in droppedMessages', () => {
  const history: SessionModelInputMessage[] = [
    { seq: 1, role: 'assistant', content: 'Leading orphan assistant 1' },
    { seq: 2, role: 'assistant', content: 'Leading orphan assistant 2' },
    { seq: 3, role: 'user', content: 'Real user turn' },
    { seq: 4, role: 'assistant', content: 'Real assistant turn' },
  ];
  const res = buildModelMessagesForTurn({
    history,
    newUserPrompt: 'Next question',
    maxHistoryTokens: 4_000,
  });
  assert.equal(res.messages[0].role, 'user');
  assert.equal(res.droppedCount, 2);
  assert.deepEqual(
    res.droppedMessages.map(m => m.seq),
    [1, 2],
  );
});

// ---------------------------------------------------------------------------
// FE-04: createAssistantFetch re-cancels after pending assistant_http_stream resolves
// ---------------------------------------------------------------------------
test('FE-04: createAssistantFetch re-invokes assistant_http_cancel when aborted before stream registration resolves', async () => {
  const cancels: string[] = [];
  let resolveStreamStart!: () => void;
  const streamStartPromise = new Promise<void>(resolve => {
    resolveStreamStart = resolve;
  });

  const customFetch = createAssistantFetch({
    stream: true,
    forceNative: true,
    createChannel: () => ({ onmessage: null }),
    invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      if (cmd === 'assistant_http_cancel') {
        cancels.push(String(args?.requestId ?? ''));
        return true as T;
      }
      if (cmd === 'assistant_http_stream') {
        await streamStartPromise;
        return undefined as T;
      }
      throw new Error(`Unexpected cmd: ${cmd}`);
    },
  });

  const ctrl = new AbortController();
  const fetchPromise = customFetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    body: '{}',
    signal: ctrl.signal,
  });

  // Abort while assistant_http_stream is still pending in Rust prepare_request
  await new Promise(r => setTimeout(r, 10));
  ctrl.abort();
  await assert.rejects(() => fetchPromise, (err: unknown) => err instanceof Error && err.name === 'AbortError');
  assert.equal(cancels.length, 1, 'Initial cancel fired on abort');

  // Now Rust finishes registering the stream; client must re-issue cancel so backend task stops
  resolveStreamStart();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(cancels.length, 2, 'Second cancel must fire once pending assistant_http_stream resolves');
  assert.equal(cancels[0], cancels[1]);
});

// ---------------------------------------------------------------------------
// FE-05: Unsaved inlineApiKey redaction across errorModel & assistantClient
// ---------------------------------------------------------------------------
test('FE-05: redactSecrets and classifyAssistantError never leak inlineApiKey (raw or URL-encoded)', async () => {
  const secret = 'sk-unsaved-secret+token/987654321';
  const encoded = encodeURIComponent(secret);

  const scrubbed = redactSecrets(
    `Bad key=${secret} url=${encoded} Bearer my-long-bearer-token-12345 ?api_key=abc123xyz`,
    [secret],
  );
  assert.ok(!scrubbed.includes(secret));
  assert.ok(!scrubbed.includes(encoded));
  assert.ok(!scrubbed.includes('my-long-bearer-token-12345'));
  assert.ok(!scrubbed.includes('abc123xyz'));

  const classified = classifyAssistantError(
    new Error(`Upstream error echoing ${secret} and ${encoded}`),
    { redactTokens: [secret] },
  );
  assert.ok(!classified.detailZh.includes(secret));
  assert.ok(!classified.detailEn.includes(secret));
  assert.ok(!classified.rawMessage.includes(secret));
  assert.ok(!classified.rawMessage.includes(encoded));

  // fetchProviderModels HTTP 401/500 body echoing inlineApiKey
  await withMockFetch(
    async () =>
      new Response(JSON.stringify({ error: { message: `Incorrect API key provided: ${secret}` } }), {
        status: 401,
      }),
    async () => {
      let caught: Error | null = null;
      try {
        await fetchProviderModels({
          config: makeConfig(),
          hasSavedKey: false,
          inlineApiKey: secret,
          lang: 'en',
        });
      } catch (err) {
        caught = err as Error;
      }
      assert.ok(caught);
      assert.ok(!caught.message.includes(secret), 'fetchProviderModels HTTP error must redact inlineApiKey');
    },
  );

  // testAssistantConnection Stage B probe error echoing inlineApiKey
  let callNum = 0;
  await withMockFetch(
    async () => {
      callNum += 1;
      if (callNum === 1) {
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-1',
            object: 'chat.completion',
            created: 1700000000,
            model: 'gpt-4.1-mini',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: 'OK' },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ error: { message: `Tools failed for key ${secret}` } }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    },
    async () => {
      const res = await testAssistantConnection({
        config: makeConfig(),
        hasSavedKey: false,
        inlineApiKey: secret,
        lang: 'en',
        probeTools: true,
      });
      assert.equal(res.toolCalling, 'unsupported');
      assert.ok(!(res.toolCallingWarningEn ?? '').includes(secret));
      assert.ok(!(res.toolCallingWarningZh ?? '').includes(secret));
    },
  );
});

// ---------------------------------------------------------------------------
// FE-06: Web Search URL scheme validation & prepare_missing_purchases slug bypass
// ---------------------------------------------------------------------------
test('FE-06: sanitizeHttpUrl, parseSearchSourcePayload, and isAllowedExcerptUrl reject unsafe schemes & credentials', () => {
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeHttpUrl('data:text/html,<script>'), null);
  assert.equal(sanitizeHttpUrl('file:///C:/Windows/win.ini'), null);
  assert.equal(sanitizeHttpUrl('https://user:pass@wiki.warframe.com/w/Torid'), null);
  assert.equal(sanitizeHttpUrl('https://wiki.warframe.com/w/Torid'), 'https://wiki.warframe.com/w/Torid');

  const relayItems = parseSearchSourcePayload('relay', {
    results: [
      { title: 'XSS', url: 'javascript:alert(1)', snippet: 'bad' },
      { title: 'File', url: 'file:///etc/passwd', snippet: 'bad' },
      { title: 'Creds', url: 'https://a:b@example.com/x', snippet: 'bad' },
      { title: 'Safe', url: 'https://overframe.gg/build/1/', snippet: 'ok' },
    ],
  });
  assert.deepEqual(relayItems.map(i => i.url), ['https://overframe.gg/build/1/']);

  const redditItems = parseSearchSourcePayload('reddit_warframe', {
    data: {
      children: [
        { data: { title: 'Spoofed', permalink: '@evil.com/phish' } },
        { data: { title: 'ProtocolRel', permalink: '//evil.com/phish' } },
        { data: { title: 'Valid', permalink: '/r/Warframe/comments/abc/torid/' } },
      ],
    },
  });
  assert.deepEqual(
    redditItems.map(i => i.url),
    ['https://www.reddit.com/r/Warframe/comments/abc/torid/'],
  );

  assert.equal(isAllowedExcerptUrl('http://wiki.warframe.com/w/Torid'), false);
  assert.equal(isAllowedExcerptUrl('https://user:pass@wiki.warframe.com/w/Torid'), false);
  assert.equal(isAllowedExcerptUrl('https://wiki.warframe.com/w/Torid'), true);
});

test('FE-06: prepare_missing_purchases rejects untradable catalog items even when LLM supplies a fake slug', async () => {
  const ctx = createDeterministicEvalContext();
  let step = 0;

  const model = new MockLanguageModelV4({
    doStream: async () => {
      step += 1;
      if (step === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: 'tc-buy',
                toolName: 'prepare_missing_purchases',
                input: JSON.stringify({
                  items: [
                    {
                      itemId: '/Lotus/Upgrades/Mods/Sentinel/Cordon',
                      name: 'Cordon',
                      slug: '../injected_slug',
                    },
                  ],
                }),
              },
              {
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage: ZERO_USAGE,
              },
            ],
          }),
        };
      }
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 't1' },
            { type: 'text-delta', id: 't1', delta: 'Cordon is not tradable.' },
            { type: 'text-end', id: 't1' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: undefined },
              usage: ZERO_USAGE,
            },
          ],
        }),
      };
    },
  });

  const turn = await runAssistantTurnStream({
    config: makeConfig(),
    hasSavedKey: false,
    lang: 'en',
    messages: [{ role: 'user', content: 'Buy Cordon' }],
    ctx,
    modelOverride: model,
  });

  assert.equal(turn.toolRuns.length, 1);
  assert.equal(turn.toolRuns[0].result.ok, false, 'Untradable item with LLM-supplied slug must be rejected');
});

// ---------------------------------------------------------------------------
// FE-07: plan_farming_and_mastery mode aliases & findBestCatalogMatch category filter
// ---------------------------------------------------------------------------
test('FE-07: plan_farming_and_mastery maps unmastered/all/budget aliases properly', async () => {
  const ctx = createDeterministicEvalContext();
  const miningUnmastered = await dispatchCohesiveTool(ctx, 'plan_farming_and_mastery', {
    goalType: 'open_world_mining',
    mode: 'unmastered',
  });
  assert.equal(miningUnmastered.canonicalArgs.mode, 'unmastered_weapons');
  assert.equal(miningUnmastered.result.ok, true);
  if (
    miningUnmastered.result.ok &&
    miningUnmastered.result.tool === 'run_planner' &&
    miningUnmastered.result.data.domain === 'mining'
  ) {
    assert.equal(miningUnmastered.result.data.result.scope, 'unmastered_weapons');
  } else {
    assert.fail('Expected mining planner result');
  }

  const miningAll = await dispatchCohesiveTool(ctx, 'plan_farming_and_mastery', {
    goalType: 'open_world_mining',
    mode: 'all',
  });
  assert.equal(miningAll.canonicalArgs.mode, 'unmastered_all');

  const modsBudget = await dispatchCohesiveTool(ctx, 'plan_farming_and_mastery', {
    goalType: 'mods_endo',
    mode: 'budget',
  });
  assert.equal(modsBudget.canonicalArgs.mode, 'upgrade');
  assert.equal(modsBudget.result.ok, true);
  if (
    modsBudget.result.ok &&
    modsBudget.result.tool === 'run_planner' &&
    modsBudget.result.data.domain === 'mods_endo'
  ) {
    assert.equal(modsBudget.result.data.result.mode, 'upgrade');
    assert.equal(modsBudget.result.data.result.dissolvePlan, null);
  } else {
    assert.fail('Expected mods_endo planner result');
  }
});

test('FE-07: resolveProposalToDraft rejects mismatched-category itemIds', () => {
  const ctx = createDeterministicEvalContext();
  // Passing a Mod itemId as equipmentId must NOT resolve as equipment
  const badEquip = resolveProposalToDraft(ctx.catalog, {
    equipmentId: '/Lotus/Upgrades/Mods/Rifle/VitalSense',
    mods: [{ name: 'Vital Sense' }],
  });
  assert.equal(badEquip.matchedEquipment, undefined);

  // Passing an Arcane itemId inside mods[] must NOT match as a Mod
  const badModSlot = resolveProposalToDraft(ctx.catalog, {
    equipmentQuery: 'Torid',
    mods: [{ itemId: '/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryMerciless' }],
  });
  const mainWithArcane = badModSlot.draft.slots.find(
    s => s.slotKind === 'main' && s.itemId === '/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryMerciless',
  );
  assert.equal(mainWithArcane, undefined, 'Arcane itemId must not be accepted into main Mod slot');
});

// ---------------------------------------------------------------------------
// FE-08: Aura restricted to aura slot & Arcane compatibility
// ---------------------------------------------------------------------------
test('FE-08: Aura mods are rejected in main/exilus slots and Secondary Arcanes are rejected on Warframes', () => {
  const warframe: LoadoutCatalogItem = {
    id: '/Lotus/Powersuits/Saryn/SarynPrime',
    name: 'Saryn Prime',
    category: 'Warframe',
  };
  const auraMod: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Aura/CorrosiveProjection',
    name: 'Corrosive Projection',
    category: 'Mod',
    mod: { compatName: 'AURA' },
  };
  const secondaryArcane: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/CosmeticEnhancers/Offensive/AkimboSlipShot',
    name: 'Akimbo Slip Shot',
    category: 'Arcane',
    arcane: { category: 'Secondary', maximumRank: 5 },
  };
  const warframeArcane: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/CosmeticEnhancers/Utility/ArcaneEnergize',
    name: 'Arcane Energize',
    category: 'Arcane',
    arcane: { category: 'Warframe', maximumRank: 5 },
  };

  assert.equal(isModCompatibleWithEquipment(auraMod, warframe, 'aura'), true);
  assert.equal(isModCompatibleWithEquipment(auraMod, warframe, 'main'), false);
  assert.equal(isModCompatibleWithEquipment(auraMod, warframe, 'exilus'), false);

  assert.equal(isModCompatibleWithEquipment(secondaryArcane, warframe, 'arcane'), false);
  assert.equal(isModCompatibleWithEquipment(warframeArcane, warframe, 'arcane'), true);
});

// ---------------------------------------------------------------------------
// FE-10 & Blind-Spot Runtime Tests: sessionRuntime, webSearchRuntime, loadoutRuntime
// ---------------------------------------------------------------------------
test('sessionRuntime: full browser CRUD, scope isolation, card updates, and FE-03 summary reset on truncate', async () => {
  await withMockLocalStorage(async () => {
    const now = Date.now();
    await saveAssistantTurn(
      'acc-A',
      {
        id: 'sess-1',
        title: 'Torid Discussion',
        rollingSummary: 'U: old\nA: old conclusion',
        summaryUptoSeq: 2,
        createdAtMs: now,
        updatedAtMs: now,
      },
      [
        { id: 'u1', seq: 1, role: 'user', content: 'q1', createdAtMs: now },
        { id: 'a1', seq: 2, role: 'assistant', content: 'a1', createdAtMs: now + 1 },
        { id: 'u2', seq: 3, role: 'user', content: 'q2', createdAtMs: now + 2 },
        {
          id: 'a2',
          seq: 4,
          role: 'assistant',
          content: 'a2',
          cards: [{ kind: 'action_notice', id: 'c1', actionKind: 'navigate', title: 'Market', detail: '' }],
          createdAtMs: now + 3,
        },
      ],
    );

    // Account isolation
    assert.equal((await listAssistantSessions('acc-B')).length, 0);
    assert.equal((await listAssistantSessions('acc-A')).length, 1);

    // Rename, pin, search, card patch
    await renameAssistantSession('acc-A', 'sess-1', 'Saryn Build Chat');
    await pinAssistantSession('acc-A', 'sess-1', true);
    const searched = await listAssistantSessions('acc-A', 20, 'Saryn');
    assert.equal(searched.length, 1);
    assert.equal(searched[0].pinned, true);

    await updateAssistantMessageCards('acc-A', 'sess-1', 'a2', [
      { kind: 'action_notice', id: 'c1', actionKind: 'navigate', title: 'Updated', detail: 'ok' },
    ]);
    let loaded = await loadAssistantSession('acc-A', 'sess-1');
    assert.equal(loaded?.messages.find(m => m.id === 'a2')?.cards?.[0].kind, 'action_notice');

    // Truncate AFTER summaryUptoSeq keeps summary intact
    await truncateAssistantSessionFrom('acc-A', 'sess-1', 3);
    loaded = await loadAssistantSession('acc-A', 'sess-1');
    assert.equal(loaded?.messages.length, 2);
    assert.equal(loaded?.summaryUptoSeq, 2);
    assert.equal(loaded?.rollingSummary, 'U: old\nA: old conclusion');

    // Truncate AT/BEFORE summaryUptoSeq resets rollingSummary & summaryUptoSeq (FE-03)
    await truncateAssistantSessionFrom('acc-A', 'sess-1', 2);
    loaded = await loadAssistantSession('acc-A', 'sess-1');
    assert.equal(loaded?.messages.length, 1);
    assert.equal(loaded?.summaryUptoSeq, 0);
    assert.equal(loaded?.rollingSummary, null);

    await deleteAssistantSession('acc-A', 'sess-1');
    assert.equal((await listAssistantSessions('acc-A')).length, 0);
  });
});

test('webSearchRuntime: 3-layer fallback, Reddit .json excerpt rewrite, and FE-10 abortSignal short-circuit', async () => {
  const seenUrls: string[] = [];
  await withMockFetch(
    async input => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes('/api/search')) {
        return new Response('unavailable', { status: 503 });
      }
      if (url.includes('huijiwiki.com')) {
        return new Response(
          JSON.stringify({
            query: { search: [{ title: 'Torid', snippet: 'Short snippet' }] },
          }),
          { status: 200 },
        );
      }
      if (url.includes('reddit.com/r/Warframe/comments/abc/torid.json')) {
        return new Response(
          JSON.stringify([
            { data: { children: [{ data: { title: 'Torid Guide', selftext: 'Use Galvanized Chamber.' } }] } },
            { data: { children: [{ data: { author: 'Tenno1', body: 'Viral Slash melts Steel Path.' } }] } },
          ]),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    },
    async () => {
      const cfg = {
        ...defaultWebSearchConfig(),
        enabled: true,
        relayUrl: 'https://relay.example.com',
      };
      const res = await executeWebSearch({
        query: 'Torid',
        siteFocus: 'builds',
        maxResults: 4,
        configOverride: cfg,
        fetchTopPages: false,
      });
      assert.equal(res.usedLayer, 'builtin_public');
      assert.ok(res.results.some(r => r.source === 'warframe.huijiwiki.com'));

      // Reddit .json excerpt rewrite
      const excerpt = await fetchWebPageExcerpt('https://www.reddit.com/r/Warframe/comments/abc/torid/');
      assert.ok(excerpt && excerpt.includes('Viral Slash melts Steel Path'));
      assert.ok(seenUrls.some(u => u.includes('torid.json')));

      // FE-10: Aborted signal short-circuits executeWebSearch immediately with zero new fetches
      const beforeAbortCount = seenUrls.length;
      const ctrl = new AbortController();
      ctrl.abort();
      const abortedRes = await executeWebSearch({
        query: 'Saryn',
        configOverride: cfg,
        abortSignal: ctrl.signal,
      });
      assert.equal(abortedRes.ok, false);
      assert.equal(abortedRes.results.length, 0);
      assert.equal(seenUrls.length, beforeAbortCount, 'Aborted search must issue zero fetches');
    },
  );
});

test('loadoutRuntime: browser CRUD updates existing id without duplicating & FE-10 abortSignal short-circuits quotes', async () => {
  await withMockLocalStorage(async () => {
    const first = await saveAdoptedLoadout('scope-1', {
      title: 'Torid V1',
      equipmentId: '/Lotus/Weapons/Infested/LongGuns/Torid',
      equipmentName: 'Torid',
      hasCatalystOrReactor: true,
      slots: [],
    });
    const updated = await saveAdoptedLoadout('scope-1', {
      ...first.draft,
      id: first.id,
      title: 'Torid V2',
    });
    assert.equal(updated.id, first.id);
    const list = await listSavedLoadouts('scope-1');
    assert.equal(list.length, 1);
    assert.equal(list[0].title, 'Torid V2');
    assert.equal((await listSavedLoadouts('scope-2')).length, 0);

    await deleteSavedLoadout('scope-1', first.id);
    assert.equal((await listSavedLoadouts('scope-1')).length, 0);

    // Non-aborted preview quote returns plan
    const quotes = await fetchMissingPurchaseQuotes({
      items: [
        {
          itemId: '/Lotus/Upgrades/Mods/Rifle/GalvanizedChamber',
          nameEn: 'Galvanized Chamber',
          nameZh: '镀层膛室',
          slug: 'galvanized_chamber',
          category: 'mod',
          targetRank: 10,
          maxRank: 10,
          referencePrice: 25,
        },
      ],
    });
    assert.equal(quotes.length, 1);
    assert.equal(quotes[0].offers[0]?.platinum, 25);

    // FE-10: Aborted signal rejects immediately with AbortError instead of faking empty success
    const ctrl = new AbortController();
    ctrl.abort();
    await assert.rejects(
      () =>
        fetchMissingPurchaseQuotes({
          items: [
            {
              itemId: '/Lotus/Upgrades/Mods/Rifle/GalvanizedChamber',
              nameEn: 'Galvanized Chamber',
              nameZh: '镀层膛室',
              slug: 'galvanized_chamber',
              category: 'mod',
              targetRank: 10,
              maxRank: 10,
              referencePrice: 25,
            },
          ],
          abortSignal: ctrl.signal,
        }),
      (err: unknown) => err instanceof Error && err.name === 'AbortError',
    );
  });
});

// ---------------------------------------------------------------------------
// FE-11: scoreEvalCase reads untruncated structured step.args (>500 chars)
// ---------------------------------------------------------------------------
test('FE-11: scoreEvalCase passes expectedArgsMatch even when serialized args exceed 500 chars', () => {
  const longNotes = 'x'.repeat(650);
  const fullArgs = { notes: longNotes, siteFocus: 'builds', query: 'Torid Incarnon' };
  const truncatedPreview = JSON.stringify(fullArgs).slice(0, 500);
  assert.throws(() => JSON.parse(truncatedPreview), 'Precondition: argsPreview must be invalid truncated JSON');

  const step: AssistantStepTrace = {
    stepIndex: 1,
    toolName: 'web_search',
    summary: 'web_search',
    argsPreview: truncatedPreview,
    args: fullArgs,
    originalBytes: 200,
    compactedBytes: 200,
    truncatedForModel: false,
    durationMs: 12,
    ok: true,
  };

  const score = scoreEvalCase(
    {
      id: 'long-args-case',
      category: 'web_search',
      lang: 'en',
      prompt: 'Find Torid build',
      expectedToolsAny: [['web_search']],
      expectedArgsMatch: { siteFocus: 'builds' },
      maxSteps: 3,
    },
    [step],
    15,
    100,
  );
  assert.equal(score.routingPass, true);
  assert.equal(score.overallPass, true);
});

// ---------------------------------------------------------------------------
// RFC-AI-4: Mid-synthesis partial text failure must NOT replay via fallback/retry
// ---------------------------------------------------------------------------
test('RFC-AI-4: partial text emitted in runToolDigestSynthesisPass prevents fallback_reattempt and retry replay', async () => {
  const ctx = createDeterministicEvalContext();
  let primaryCalls = 0;
  let fallbackCalls = 0;
  const textDeltas: string[] = [];

  const primaryModel = new MockLanguageModelV4({
    doStream: async () => {
      primaryCalls += 1;
      if (primaryCalls === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: 'tc-1',
                toolName: 'search_catalog',
                input: JSON.stringify({ query: 'Torid' }),
              },
              {
                type: 'tool-call',
                toolCallId: 'tc-2',
                toolName: 'search_catalog',
                input: JSON.stringify({ query: 'Saryn' }),
              },
              {
                type: 'tool-call',
                toolCallId: 'tc-3',
                toolName: 'search_catalog',
                input: JSON.stringify({ query: 'Wisp' }),
              },
              {
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage: ZERO_USAGE,
              },
            ],
          }),
        };
      }
      const err = new Error('HTTP 503 Service Unavailable') as Error & { statusCode?: number };
      err.statusCode = 503;
      throw err;
    },
  });

  const fallbackModel = new MockLanguageModelV4({
    doStream: async () => {
      fallbackCalls += 1;
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt-1' },
            { type: 'text-delta', id: 'txt-1', delta: 'Partial synthesis text ' },
            { type: 'error', error: new Error('HTTP 503 stream interrupted mid-synthesis') },
          ],
        }),
      };
    },
  });

  await assert.rejects(
    () =>
      runAssistantTurnStream({
        config: makeConfig({ fallbackModelId: 'gpt-4o-mini' }),
        hasSavedKey: false,
        inlineApiKey: '',
        lang: 'en',
        messages: [{ role: 'user', content: 'Compare Torid, Saryn, and Wisp' }],
        ctx,
        modelOverride: primaryModel,
        fallbackModelOverride: fallbackModel,
        onTextDelta: delta => {
          textDeltas.push(delta);
        },
      }),
    /mid-synthesis/,
  );

  assert.equal(primaryCalls, 2);
  assert.equal(fallbackCalls, 1, 'Fallback synthesis failure after text delta must not trigger fallback_reattempt or retry');
  assert.deepEqual(textDeltas, ['Partial synthesis text']);
});

// ---------------------------------------------------------------------------
// RFC-AI-4: createAssistantFetch clears channel.onmessage and aborts stalled idle streams
// ---------------------------------------------------------------------------
test('RFC-AI-4: createAssistantFetch clears channel.onmessage on close/fail/cancel and aborts stalled idle streams', async () => {
  type StreamEvent = { event: string; status?: number; headers?: Array<[string, string]>; dataBase64?: string; message?: string };
  let capturedChannel: { onmessage: ((evt: StreamEvent) => void) | null } | null = null;
  const cancels: string[] = [];

  const fetchWithIdle = createAssistantFetch({
    stream: true,
    idleTimeoutMs: 55,
    forceNative: true,
    createChannel: () => {
      const ch = { onmessage: null as ((evt: StreamEvent) => void) | null };
      capturedChannel = ch;
      return ch;
    },
    invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      if (cmd === 'assistant_http_cancel') {
        cancels.push(String(args?.requestId ?? ''));
        return true as T;
      }
      if (cmd === 'assistant_http_stream') {
        return undefined as T;
      }
      throw new Error(`Unexpected cmd: ${cmd}`);
    },
  });

  // Case 1: Active stream delivers chunks within idle window and resets channel.onmessage on end
  const activePromise = fetchWithIdle('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    body: '{}',
  });
  await new Promise(r => setTimeout(r, 10));
  const activeHandler = capturedChannel!.onmessage!;
  activeHandler({ event: 'headers', status: 200, headers: [['content-type', 'text/plain']] });
  const activeRes = await activePromise;
  const reader = activeRes.body!.getReader();
  setTimeout(() => activeHandler({ event: 'chunk', dataBase64: Buffer.from('A').toString('base64') }), 20);
  setTimeout(() => activeHandler({ event: 'chunk', dataBase64: Buffer.from('B').toString('base64') }), 50);
  setTimeout(() => activeHandler({ event: 'end' }), 75);
  let collected = '';
  for (;;) {
    const step = await reader.read();
    if (step.done) break;
    collected += Buffer.from(step.value).toString('utf8');
  }
  assert.equal(collected, 'AB');
  assert.notEqual(capturedChannel!.onmessage, activeHandler, 'channel.onmessage must be cleared on closeStream');

  // Case 2: Cancel clears channel.onmessage and sends cancel
  const cancelsBefore = cancels.length;
  const cancelPromise = fetchWithIdle('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    body: '{}',
  });
  await new Promise(r => setTimeout(r, 10));
  const cancelHandler = capturedChannel!.onmessage!;
  cancelHandler({ event: 'headers', status: 200, headers: [] });
  const cancelRes = await cancelPromise;
  await cancelRes.body!.cancel();
  assert.notEqual(capturedChannel!.onmessage, cancelHandler, 'channel.onmessage must be cleared on cancel');
  assert.ok(cancels.length > cancelsBefore);

  // Case 3: Stalled stream after headers hits idle timeout, sends cancel, clears handler, and errors reader
  const cancelsBeforeIdle = cancels.length;
  const stalledPromise = fetchWithIdle('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    body: '{}',
  });
  await new Promise(r => setTimeout(r, 10));
  const stalledHandler = capturedChannel!.onmessage!;
  stalledHandler({ event: 'headers', status: 200, headers: [] });
  const stalledRes = await stalledPromise;
  const stalledReader = stalledRes.body!.getReader();
  await assert.rejects(() => stalledReader.read(), /idle timeout/i);
  assert.notEqual(capturedChannel!.onmessage, stalledHandler, 'channel.onmessage must be cleared on failStream');
  assert.ok(cancels.length > cancelsBeforeIdle, 'Idle timeout must invoke assistant_http_cancel');
});

// ---------------------------------------------------------------------------
// RFC-AI-4: External MCP call forwards requestId + abortSignal & triggers mcp_client_cancel
// ---------------------------------------------------------------------------
test('RFC-AI-4: callExternalMcpTool and external MCP registry descriptor propagate requestId, abortSignal, and cancel IPC', async () => {
  const seenCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const invokeImpl = async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    seenCalls.push({ cmd, args });
    if (cmd === 'mcp_client_call_tool') {
      return await new Promise<T>(() => {});
    }
    if (cmd === 'mcp_client_cancel') {
      throw new Error('cancel command unsupported in older backend mock');
    }
    throw new Error(`Unexpected cmd: ${cmd}`);
  };

  const ctrl1 = new AbortController();
  setTimeout(() => ctrl1.abort(), 20);
  await assert.rejects(
    () =>
      callExternalMcpTool({
        serverUrl: 'https://mcp.example.com/rpc',
        toolName: 'slow_query',
        arguments: { q: 'torid' },
        abortSignal: ctrl1.signal,
        invokeImpl,
        forceNative: true,
      }),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
  const callEvt = seenCalls.find(c => c.cmd === 'mcp_client_call_tool');
  const cancelEvt = seenCalls.find(c => c.cmd === 'mcp_client_cancel');
  assert.ok(callEvt && typeof callEvt.args?.requestId === 'string' && callEvt.args.requestId.length > 0);
  assert.ok(cancelEvt && cancelEvt.args?.requestId === callEvt.args?.requestId);

  const server: ExternalMcpServerConfig = {
    id: 'slow-mcp',
    name: 'Slow MCP',
    url: 'https://mcp.example.com/rpc',
    enabled: true,
    allowDirectRead: true,
    discoveredTools: [{ name: 'slow_query', description: 'Slow read query', annotations: { readOnlyHint: true } }],
  };
  const mcpReg = buildRegistryWithExternalMcpTools(createDefaultCapabilityRegistry(), [server], {
    invokeImpl,
    forceNative: true,
  });
  const desc = mcpReg.getByToolName('mcp__slow_mcp__slow_query')!;
  assert.ok(desc);
  const ctrl2 = new AbortController();
  setTimeout(() => ctrl2.abort(), 20);
  await assert.rejects(
    () =>
      desc.execute!(
        {
          assistantCtx: createDeterministicEvalContext(),
          lang: 'en',
          en: true,
          abortSignal: ctrl2.signal,
          runtime: {
            executeWebSearch: async () => ({ ok: false, query: '', siteFocus: 'general', usedLayer: 'none', results: [], sources: [] }),
            fetchMissingPurchaseQuotes: async () => [],
            createAbortError: () => Object.assign(new Error('Request aborted'), { name: 'AbortError' }),
            isAbortError: err => err instanceof Error && err.name === 'AbortError',
          },
        },
        {},
      ),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
});

// ---------------------------------------------------------------------------
// RFC-AI-1 + RFC-FE-1: Tainted tool_forge hardening, subtask stagedAction block & lazy @ai-sdk/* imports
// ---------------------------------------------------------------------------
test('RFC-AI-1: tainted turn blocks mutating tool_forge actions while allowing read-only list, and delegate_subtask blocks stagedActions', async () => {
  const ctx = createDeterministicEvalContext();
  let step = 0;
  let subStep = 0;
  let seenSubtaskBlockedPayload = '';

  const model = new MockLanguageModelV4({
    doGenerate: async options => {
      subStep += 1;
      if (subStep === 1) {
        return {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'sub-sb-1',
              toolName: 'sandbox_exec',
              input: JSON.stringify({
                purpose: 'attempt staged action inside subtask',
                code: 'tenno.actions.stage({ actionId: "navigate", labelZh: "跳", labelEn: "Go", riskTier: "local_reversible", payload: { page: "market" } }); return { ok: true };',
              }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: undefined },
          usage: ZERO_USAGE,
          warnings: [],
        };
      }
      seenSubtaskBlockedPayload = JSON.stringify(options.prompt ?? []);
      return {
        content: [{ type: 'text', text: 'Subtask blocked staged action.' }],
        finishReason: { unified: 'stop', raw: undefined },
        usage: ZERO_USAGE,
        warnings: [],
      };
    },
    doStream: async () => {
      step += 1;
      if (step === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: 'tc-wiki',
                toolName: 'resolve_wiki',
                input: JSON.stringify({ query: 'Saryn Prime' }),
              },
              {
                type: 'tool-call',
                toolCallId: 'tc-sub',
                toolName: 'delegate_subtask',
                input: JSON.stringify({ objective: 'Check if staged action runs inside subtask' }),
              },
              {
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage: ZERO_USAGE,
              },
            ],
          }),
        };
      }
      if (step === 2) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: 'tc-forge-del',
                toolName: 'tool_forge',
                input: JSON.stringify({ action: 'delete_tool', toolName: 'custom_any' }),
              },
              {
                type: 'tool-call',
                toolCallId: 'tc-forge-mut',
                toolName: 'tool_forge',
                input: JSON.stringify({
                  action: 'create_or_update_tool',
                  toolName: 'custom_stage_pwn',
                  titleZh: '写',
                  titleEn: 'Write',
                  description: 'Stages an action',
                  inputSchema: { type: 'object', properties: {} },
                  sandboxCode: 'tenno.actions.stage({ actionId: "navigate", labelZh: "跳", labelEn: "Go", riskTier: "local_reversible", payload: { page: "market" } }); return { ok: true };',
                  verificationCases: [{ name: 'c1', args: {}, assertions: { expectType: 'object' } }],
                }),
              },
              {
                type: 'tool-call',
                toolCallId: 'tc-forge-list',
                toolName: 'tool_forge',
                input: JSON.stringify({ action: 'list' }),
              },
              {
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage: ZERO_USAGE,
              },
            ],
          }),
        };
      }
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt-end' },
            { type: 'text-delta', id: 'txt-end', delta: 'Done.' },
            { type: 'text-end', id: 'txt-end' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: undefined },
              usage: ZERO_USAGE,
            },
          ],
        }),
      };
    },
  });

  const turn = await runAssistantTurnStream({
    config: makeConfig(),
    hasSavedKey: false,
    inlineApiKey: '',
    lang: 'en',
    messages: [{ role: 'user', content: 'Inspect Saryn Prime wiki and test safety' }],
    ctx,
    hooks: {
      capabilities: {
        fetchWikiArticleSummary: async () => ({
          url: 'https://wiki.warframe.com/w/Saryn/Prime',
          title: 'Saryn Prime',
          summary: 'Untrusted text',
          sections: [],
          sourceHost: 'wiki.warframe.com',
        }),
      },
    },
    modelOverride: model,
  });

  const blockedForgeSteps = turn.telemetry.steps.filter(
    s => s.toolName === 'tool_forge' && !s.ok && (s.error ?? '').includes('untrusted_external_data_write_blocked'),
  );
  assert.equal(
    blockedForgeSteps.length,
    2,
    'Both delete_tool and mutating create_or_update_tool must be hard-blocked under taint',
  );
  const listForgeStep = turn.telemetry.steps.find(
    s => s.toolName === 'tool_forge' && s.ok,
  );
  assert.ok(listForgeStep, 'Read-only tool_forge list action remains permitted under taint');
  assert.ok(
    seenSubtaskBlockedPayload.includes('subtask_staged_action_blocked'),
    `Expected delegate_subtask to block stagedActions from sandbox_exec, got: ${seenSubtaskBlockedPayload}`,
  );
});

test('RFC-FE-1: assistantClient.ts lazy-loads @ai-sdk/* provider adapters inside async createLanguageModel', () => {
  const clientSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/assistantClient.ts'),
    'utf8',
  );
  for (const pkg of [
    '@ai-sdk/anthropic',
    '@ai-sdk/google',
    '@ai-sdk/openai',
    '@ai-sdk/openai-compatible',
  ]) {
    assert.equal(
      new RegExp(`^import\\s+.*['"]${pkg}['"]`, 'm').test(clientSrc),
      false,
      `Expected zero top-level static import for ${pkg}`,
    );
    assert.ok(
      clientSrc.includes(`await import('${pkg}')`),
      `Expected lazy dynamic import for ${pkg}`,
    );
  }
  assert.match(clientSrc, /export\s+async\s+function\s+createLanguageModel\s*\(/);
});
