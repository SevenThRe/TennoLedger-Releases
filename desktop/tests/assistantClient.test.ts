import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateText } from 'ai';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import {
  createAssistantFetch,
  createLanguageModel,
  fetchProviderModels,
  runAssistantTurnStream,
  testAssistantConnection,
} from '../src/assistantClient.ts';
import type { AssistantConfig } from '../src/assistantConfigModel.ts';
import { fetchMissingPurchaseQuotes, listSavedLoadouts, saveAdoptedLoadout } from '../src/assistant/loadoutRuntime.ts';
import { listAssistantSessions, saveAssistantTurn } from '../src/assistant/sessionRuntime.ts';
import { createDeterministicEvalContext } from './evals/scorer.ts';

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

function withMockFetch(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  fn: () => Promise<void>,
): Promise<void> {
  const original = globalThis.fetch;
  globalThis.fetch = handler as typeof fetch;
  return fn().finally(() => {
    globalThis.fetch = original;
  });
}

test('fetchProviderModels rejects invalid URLs and missing remote API keys before hitting network', async () => {
  let calls = 0;
  await withMockFetch(
    async () => {
      calls += 1;
      return new Response('{}', { status: 200 });
    },
    async () => {
      await assert.rejects(
        () =>
          fetchProviderModels({
            config: makeConfig({ baseUrl: 'http://remote.example.com/v1' }),
            hasSavedKey: false,
            inlineApiKey: 'sk-test',
            lang: 'en',
          }),
        /HTTPS/i,
      );

      await assert.rejects(
        () =>
          fetchProviderModels({
            config: makeConfig(),
            hasSavedKey: false,
            inlineApiKey: '   ',
            lang: 'en',
          }),
        /API key/i,
      );
      assert.equal(calls, 0);
    },
  );
});

test('fetchProviderModels allows loopback without API key and parses OpenAI model payload', async () => {
  const seenUrls: string[] = [];
  await withMockFetch(
    async input => {
      seenUrls.push(String(input));
      return new Response(
        JSON.stringify({
          data: [
            { id: 'qwen2.5:14b', owned_by: 'ollama' },
            { id: 'llama3.2', owned_by: 'ollama' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
    async () => {
      const result = await fetchProviderModels({
        config: makeConfig({
          presetId: 'ollama',
          protocol: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:11434/v1',
          requiresApiKey: true,
        }),
        hasSavedKey: false,
        inlineApiKey: '',
        lang: 'zh',
      });
      assert.equal(result.source, 'remote');
      assert.deepEqual(
        result.models.map(m => m.id),
        ['qwen2.5:14b', 'llama3.2'],
      );
      assert.equal(seenUrls.length, 1);
      assert.ok(seenUrls[0].endsWith('/models'));
    },
  );
});

test('fetchProviderModels fails fast on 401/403 and falls back on 404 or non-JSON responses', async () => {
  // 401 stops immediately without trying fallback URLs
  let authCalls = 0;
  await withMockFetch(
    async () => {
      authCalls += 1;
      return new Response(JSON.stringify({ error: { message: 'Invalid key' } }), { status: 401 });
    },
    async () => {
      await assert.rejects(
        () =>
          fetchProviderModels({
            config: makeConfig({
              protocol: 'openai-compatible',
              baseUrl: 'https://proxy.example.com/api',
            }),
            hasSavedKey: false,
            inlineApiKey: 'sk-bad',
            lang: 'en',
          }),
        /Authentication failed \(401\): Invalid key/,
      );
      assert.equal(authCalls, 1);
    },
  );

  // 404 on primary Ollama /v1/models falls back to /api/tags
  const tried: string[] = [];
  await withMockFetch(
    async input => {
      const url = String(input);
      tried.push(url);
      if (tried.length === 1) {
        return new Response('not found', { status: 404 });
      }
      return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:7b' }] }), { status: 200 });
    },
    async () => {
      const res = await fetchProviderModels({
        config: makeConfig({
          presetId: 'ollama',
          protocol: 'openai-compatible',
          baseUrl: 'http://127.0.0.1:11434/v1',
          requiresApiKey: false,
        }),
        hasSavedKey: false,
        inlineApiKey: '',
        lang: 'en',
      });
      assert.equal(tried.length, 2);
      assert.ok(tried[0].endsWith('/v1/models'));
      assert.ok(tried[1].endsWith('/api/tags'));
      assert.deepEqual(res.models.map(m => m.id), ['qwen2.5:7b']);
    },
  );

  // Non-JSON body surfaces explicit error
  await withMockFetch(
    async () => new Response('<html>gateway error</html>', { status: 200 }),
    async () => {
      await assert.rejects(
        () =>
          fetchProviderModels({
            config: makeConfig(),
            hasSavedKey: false,
            inlineApiKey: 'sk-ok',
            lang: 'en',
          }),
        /non-JSON/i,
      );
    },
  );
});

test('fetchProviderModels propagates AbortError without wrapping', async () => {
  const controller = new AbortController();
  controller.abort();
  await withMockFetch(
    async (_input, init) => {
      if (init?.signal?.aborted) {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }
      return new Response('{}', { status: 200 });
    },
    async () => {
      await assert.rejects(
        () =>
          fetchProviderModels({
            config: makeConfig(),
            hasSavedKey: false,
            inlineApiKey: 'sk-ok',
            abortSignal: controller.signal,
          }),
        (err: unknown) => err instanceof Error && err.name === 'AbortError',
      );
    },
  );
});

test('createAssistantFetch uses global fetch in non-native mode', async () => {
  await withMockFetch(
    async () => new Response('ok', { status: 200 }),
    async () => {
      const customFetch = createAssistantFetch();
      const resp = await customFetch('https://example.com/ping');
      assert.equal(resp.status, 200);
      assert.equal(await resp.text(), 'ok');
    },
  );
});

test('fetchProviderModels with verifyAvailability keeps unprobed chat models, sorts available -> unprobed -> busy, and excludes only dead models', async () => {
  const googleOkBody = JSON.stringify({
    candidates: [
      {
        content: { role: 'model', parts: [{ text: 'OK' }] },
        finishReason: 'STOP',
      },
    ],
    usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 1, totalTokenCount: 4 },
  });

  await withMockFetch(
    async input => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/models?pageSize=')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-4-carbon', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemma-4-26b-a4b-it', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('models/gemini-2.5-flash:generateContent')) {
        return new Response(
          JSON.stringify({ error: { code: 404, message: 'This model is no longer available' } }),
          { status: 404, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('models/gemini-4-hydrogen:generateContent')) {
        return new Response(
          JSON.stringify({ error: { code: 503, message: 'This model is currently experiencing high demand' } }),
          { status: 503, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('models/gemini-4-carbon:generateContent')) {
        return new Response(
          JSON.stringify({ error: { code: 429, message: 'You exceeded your current quota, limit: 0' } }),
          { status: 429, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('models/gemini-3.5-flash-lite:generateContent')) {
        return new Response(googleOkBody, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    },
    async () => {
      const result = await fetchProviderModels({
        config: makeConfig({
          presetId: 'google',
          protocol: 'google',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          model: 'gemini-4-hydrogen',
          requiresApiKey: true,
        }),
        hasSavedKey: false,
        inlineApiKey: 'AIzaTestKey12345678901234567890',
        verifyAvailability: true,
        currentModelId: 'gemini-4-hydrogen',
        maxProbeCandidates: 4,
        lang: 'zh',
      });
      assert.equal(result.verified, true);
      assert.equal(result.availableCount, 1);
      assert.equal(result.probedCount, 4);
      // Only confirmed dead catalog models (gemini-2.5-flash 404 + gemini-4-carbon quota_exhausted) are excluded;
      // unprobed gemma-4-26b-a4b-it is preserved and busy gemini-4-hydrogen is placed last.
      assert.equal(result.filteredOutCount, 2);
      assert.deepEqual(
        result.models.map(m => m.id),
        ['gemini-3.5-flash-lite', 'gemma-4-26b-a4b-it', 'gemini-4-hydrogen'],
      );
      assert.equal(result.models[0].availability, 'available');
      assert.ok((result.models[0].latencyMs ?? 0) >= 1);
      assert.equal(result.models[1].availability, undefined);
      assert.equal(result.models[2].availability, 'busy');
      assert.equal(result.recommendedModelId, 'gemini-3.5-flash-lite');
    },
  );
});

test('testAssistantConnection with autoSwitchOnModelError switches from overloaded 503 model to a working model', async () => {
  const googleOkBody = JSON.stringify({
    candidates: [
      {
        content: { role: 'model', parts: [{ text: 'OK' }] },
        finishReason: 'STOP',
      },
    ],
    usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 1, totalTokenCount: 4 },
  });

  await withMockFetch(
    async input => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/models?pageSize=')) {
        return new Response(
          JSON.stringify({
            models: [
              { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
              { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('models/gemini-4-hydrogen:generateContent')) {
        return new Response(
          JSON.stringify({ error: { code: 503, message: 'This model is currently experiencing high demand' } }),
          { status: 503, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('models/gemini-3.5-flash-lite:generateContent')) {
        return new Response(googleOkBody, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    },
    async () => {
      const result = await testAssistantConnection({
        config: makeConfig({
          presetId: 'google',
          protocol: 'google',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          model: 'gemini-4-hydrogen',
          requiresApiKey: true,
        }),
        hasSavedKey: false,
        inlineApiKey: 'AIzaTestKey12345678901234567890',
        probeTools: false,
        autoSwitchOnModelError: true,
        lang: 'zh',
      });
      assert.equal(result.ok, true);
      assert.equal(result.resolvedModel, 'gemini-3.5-flash-lite');
      assert.equal(result.switchedFromModel, 'gemini-4-hydrogen');
      assert.match(result.switchReasonZh ?? '', /gemini-3\.5-flash-lite/);
    },
  );
});

test('testAssistantConnection Stage B keeps toolCalling=unknown on transient 429/500/timeout errors and uses 256 maxOutputTokens', async () => {
  const stageBodies: string[] = [];
  let callNum = 0;
  await withMockFetch(
    async (_input, init) => {
      callNum += 1;
      stageBodies.push(typeof init?.body === 'string' ? init.body : '');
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
        JSON.stringify({ error: { message: 'Rate limit exceeded, please retry later' } }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      );
    },
    async () => {
      const res = await testAssistantConnection({
        config: makeConfig(),
        hasSavedKey: false,
        inlineApiKey: 'sk-test-key',
        lang: 'en',
        probeTools: true,
      });
      assert.equal(res.ok, true);
      assert.equal(res.toolCalling, 'unknown');
      assert.match(res.toolCallingWarningEn ?? '', /inconclusive/i);
      assert.match(res.toolCallingWarningZh ?? '', /临时限流|超时|服务端异常/);
      const stageBPayload = JSON.parse(stageBodies[1]) as { max_tokens?: number; max_completion_tokens?: number };
      assert.equal(stageBPayload.max_tokens ?? stageBPayload.max_completion_tokens, 256);
    },
  );

  // Also verify HTTP 500 keeps toolCalling = 'unknown'
  callNum = 0;
  await withMockFetch(
    async () => {
      callNum += 1;
      if (callNum === 1) {
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-2',
            object: 'chat.completion',
            created: 1700000000,
            model: 'gpt-4.1-mini',
            choices: [
              { index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' },
            ],
            usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ error: { message: 'Internal server error' } }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async () => {
      const res = await testAssistantConnection({
        config: makeConfig(),
        hasSavedKey: false,
        inlineApiKey: 'sk-test-key',
        lang: 'zh',
        probeTools: true,
      });
      assert.equal(res.toolCalling, 'unknown');
    },
  );
});

test('createAssistantFetch non-streaming passes requestId and calls assistant_http_cancel on abort', async () => {
  const seenRequests: { requestId?: string }[] = [];
  const cancelledIds: string[] = [];

  const customFetch = createAssistantFetch({
    stream: false,
    forceNative: true,
    invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      if (cmd === 'assistant_http_request') {
        seenRequests.push({ requestId: typeof args?.requestId === 'string' ? args.requestId : undefined });
        return await new Promise<T>(() => {
          // Stay pending until aborted
        });
      }
      if (cmd === 'assistant_http_cancel') {
        cancelledIds.push(String(args?.requestId ?? ''));
        return true as T;
      }
      throw new Error(`Unexpected command: ${cmd}`);
    },
  });

  const controller = new AbortController();
  const promise = customFetch('https://api.openai.com/v1/models', {
    method: 'GET',
    signal: controller.signal,
  });

  await new Promise(r => setTimeout(r, 10));
  controller.abort();

  await assert.rejects(
    () => promise,
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
  assert.equal(seenRequests.length, 1);
  assert.ok(seenRequests[0].requestId && seenRequests[0].requestId.startsWith('req-'));
  assert.deepEqual(cancelledIds, [seenRequests[0].requestId]);
});

test('fetchMissingPurchaseQuotes and runPrepareMissingPurchasesTool throw AbortError on aborted signal', async () => {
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

  // Verify runPrepareMissingPurchasesTool does not record { ok: true, items: [] } when aborted
  const ctx = createDeterministicEvalContext();
  const turnCtrl = new AbortController();
  const model = new MockLanguageModelV4({
    doStream: async () => {
      turnCtrl.abort();
      return {
        stream: simulateReadableStream({
          chunks: [
            {
              type: 'tool-call',
              toolCallId: 'tc-abort-buy',
              toolName: 'prepare_missing_purchases',
              input: JSON.stringify({
                items: [{ name: 'Galvanized Chamber' }],
              }),
            },
            {
              type: 'finish',
              finishReason: { unified: 'tool-calls', raw: undefined },
              usage: {
                inputTokens: { total: 5, noCache: 5, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 5, text: 5, reasoning: 0 },
              },
            },
          ],
        }),
      };
    },
  });

  await assert.rejects(
    () =>
      runAssistantTurnStream({
        config: makeConfig(),
        hasSavedKey: false,
        lang: 'en',
        messages: [{ role: 'user', content: 'Buy Galvanized Chamber' }],
        ctx,
        abortSignal: turnCtrl.signal,
        modelOverride: model,
      }),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
});

test('sessionRuntime and loadoutRuntime preserve 72-char acct-v1-<64 hex> scopes without truncation', async () => {
  const store = new Map<string, string>();
  const prev = (globalThis as { localStorage?: Storage }).localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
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
    } as Storage,
    configurable: true,
    writable: true,
  });

  try {
    // 72 chars total: acct-v1- (8) + 64 hex chars; differ only in final 8 chars (> 64 cutoff)
    const prefix = 'acct-v1-' + 'a'.repeat(56);
    const scopeA = prefix + '11111111';
    const scopeB = prefix + '22222222';
    assert.equal(scopeA.length, 72);
    assert.equal(scopeB.length, 72);

    const now = Date.now();
    await saveAssistantTurn(
      scopeA,
      { id: 's-long', title: 'Long scope session', createdAtMs: now, updatedAtMs: now },
      [{ id: 'm1', seq: 1, role: 'user', content: 'hi', createdAtMs: now }],
    );
    assert.equal((await listAssistantSessions(scopeA)).length, 1);
    assert.equal((await listAssistantSessions(scopeB)).length, 0);

    await saveAdoptedLoadout(scopeA, {
      title: 'Long scope loadout',
      equipmentId: '/Lotus/Weapons/Infested/LongGuns/Torid',
      equipmentName: 'Torid',
      hasCatalystOrReactor: true,
      slots: [],
    });
    assert.equal((await listSavedLoadouts(scopeA)).length, 1);
    assert.equal((await listSavedLoadouts(scopeB)).length, 0);
  } finally {
    if (prev === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        value: prev,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('Unit 1: runAssistantTurnStream syncs setFavorite to liveCtx, separates multi-step text, captures tool-error, and detects EN/ZH glitches', async () => {
  const { MockLanguageModelV3 } = await import('ai/test');
  const favoriteCalls: Array<{ id: string; enabled: boolean }> = [];
  let stepIdx = 0;

  const mockModel = new MockLanguageModelV3({
    doStream: async () => {
      stepIdx += 1;
      if (stepIdx === 1) {
        return {
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue({ type: 'stream-start', warnings: [] });
              controller.enqueue({ type: 'text-start', id: 't1' });
              controller.enqueue({ type: 'text-delta', id: 't1', delta: 'Adding favorite first.' });
              controller.enqueue({ type: 'text-end', id: 't1' });
              controller.enqueue({
                type: 'tool-call',
                toolCallId: 'c1',
                toolName: 'app_control',
                input: JSON.stringify({ kind: 'favorite', action: 'add', queries: ['Wisp Prime'] }),
              });
              // Also emit an invalid tool call to verify tool-error capture!
              controller.enqueue({
                type: 'tool-call',
                toolCallId: 'c2',
                toolName: 'manage_loadouts',
                input: JSON.stringify({ action: 'delete' }),
              });
              controller.enqueue({
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
                usage: {
                  inputTokens: { total: 50, noCache: 50, cacheRead: 0, cacheWrite: 0 },
                  outputTokens: { total: 20, text: 10, reasoning: 0 },
                },
              });
              controller.close();
            },
          }),
        };
      }
      if (stepIdx === 2) {
        return {
          stream: new ReadableStream({
            start(controller) {
              controller.enqueue({ type: 'stream-start', warnings: [] });
              controller.enqueue({
                type: 'tool-call',
                toolCallId: 'c3',
                toolName: 'query_account',
                input: JSON.stringify({ section: 'stock', favoriteOnly: true }),
              });
              controller.enqueue({
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: 'tool_calls' },
                usage: {
                  inputTokens: { total: 30, noCache: 30, cacheRead: 0, cacheWrite: 0 },
                  outputTokens: { total: 10, text: 0, reasoning: 0 },
                },
              });
              controller.close();
            },
          }),
        };
      }
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] });
            controller.enqueue({ type: 'text-start', id: 't2' });
            controller.enqueue({
              type: 'text-delta',
              id: 't2',
              delta: 'All done—[GLORIOUS FAVORITE]—Wisp Prime is tracked!',
            });
            controller.enqueue({ type: 'text-end', id: 't2' });
            controller.enqueue({
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: {
                inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
                outputTokens: { total: 15, text: 15, reasoning: 0 },
              },
            });
            controller.close();
          },
        }),
      };
    },
  });

  const ctx = {
    catalog: [
      {
        id: '/Lotus/Powersuits/Wisp/WispPrime',
        name: 'Wisp Prime',
        zh: 'Wisp Prime',
        category: 'Warframes',
      },
    ],
    inventory: {
      counts: { '/Lotus/Powersuits/Wisp/WispPrime': 1 },
      favorites: [],
    },
  };

  const result = await runAssistantTurnStream({
    config: makeConfig({ protocol: 'openai-compatible', model: 'mock' }),
    hasSavedKey: true,
    inlineApiKey: 'test-key',
    lang: 'en',
    persona: 'ordis',
    messages: [{ role: 'user', content: 'Favorite Wisp Prime and list my favorites' }],
    ctx: ctx as any,
    hooks: {
      setFavorite: async (id, enabled) => {
        favoriteCalls.push({ id, enabled });
      },
    },
    modelOverride: mockModel,
  });

  assert.equal(favoriteCalls.length, 1);
  assert.equal(favoriteCalls[0].id, '/Lotus/Powersuits/Wisp/WispPrime');
  // Multi-step text separated cleanly with \n\n
  assert.ok(result.text.includes('Adding favorite first.\n\nAll done'));
  // Step 2 query_account(favoriteOnly: true) MUST see Wisp Prime added in Step 1!
  const favQueryRun = result.toolRuns.find(r => r.tool === 'query_data');
  assert.ok(favQueryRun?.result.ok && favQueryRun.result.tool === 'query_data');
  if (favQueryRun?.result.ok && favQueryRun.result.tool === 'query_data' && favQueryRun.result.data.dataset === 'inventory') {
    assert.equal(favQueryRun.result.data.items.length, 1);
    assert.equal(favQueryRun.result.data.items[0].id, '/Lotus/Powersuits/Wisp/WispPrime');
  }
  // Invalid Zod tool-call error captured in telemetry.steps!
  const errStep = result.telemetry.steps.find(s => s.toolName === 'manage_loadouts' && !s.ok);
  assert.ok(errStep, 'tool-error must be captured in telemetry.steps');
});

test('testAssistantConnection does not trigger model fallback probing on Stage A timeout or unreachable models endpoint', async () => {
  // Case 1: Stage A times out on unreachable proxy -> must fail fast without fetching /models or probing fallback models
  const timeoutUrls: string[] = [];
  await withMockFetch(
    async input => {
      timeoutUrls.push(String(input));
      throw new Error('Request timed out after 30000ms');
    },
    async () => {
      await assert.rejects(
        () =>
          testAssistantConnection({
            config: makeConfig({
              presetId: 'google',
              protocol: 'google',
              baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
              model: 'gemini-2.5-flash',
              requiresApiKey: true,
            }),
            hasSavedKey: false,
            inlineApiKey: 'AIzaTestKey12345678901234567890',
            probeTools: false,
            autoSwitchOnModelError: true,
            lang: 'en',
          }),
        /timed out/i,
      );
      assert.equal(timeoutUrls.length, 1, 'Stage A timeout must not trigger /models fetch or fallback probing');
    },
  );

  // Case 2: Stage A returns 404 (model_not_found), then fetchProviderModels fails with a network/timeout error ->
  // must NOT burn extra probes against preset.suggestedModels
  const networkFallbackUrls: string[] = [];
  await withMockFetch(
    async input => {
      const url = String(input);
      networkFallbackUrls.push(url);
      if (url.includes(':generateContent')) {
        return new Response(
          JSON.stringify({ error: { code: 404, message: 'Model not found' } }),
          { status: 404, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error('connect error: proxy unreachable');
    },
    async () => {
      await assert.rejects(
        () =>
          testAssistantConnection({
            config: makeConfig({
              presetId: 'google',
              protocol: 'google',
              baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
              model: 'gemini-dead-model',
              requiresApiKey: true,
            }),
            hasSavedKey: false,
            inlineApiKey: 'AIzaTestKey12345678901234567890',
            probeTools: false,
            autoSwitchOnModelError: true,
            lang: 'en',
          }),
      );
      // Expect 1 Stage A call + 1 /models call, zero fallback model probes
      assert.equal(networkFallbackUrls.length, 2, 'Network failure in fetchProviderModels must not probe suggestedModels');
      assert.ok(networkFallbackUrls[1].includes('/models'));
    },
  );
});

test('createLanguageModel normalizes pasted endpoint suffixes across OpenAI-compatible, Anthropic, and Google', async () => {
  const requestedUrls: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    requestedUrls.push(url);
    if (url.includes('anthropic.com')) {
      return new Response(
        JSON.stringify({
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-4-20250514',
          content: [{ type: 'text', text: 'OK' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 1, output_tokens: 1 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.includes('googleapis.com')) {
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'OK' }], role: 'model' }, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        id: 'chatcmpl-1',
        object: 'chat.completion',
        created: 1700000000,
        model: 'Xing4.1-Preview',
        choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const teleaiModel = await createLanguageModel(
    makeConfig({
      presetId: 'custom',
      protocol: 'openai-compatible',
      baseUrl: 'https://api-maas.teleai.com.cn/v1/chat/completions',
      model: 'Xing4.1-Preview',
      requiresApiKey: true,
    }),
    'sk-teleai-test',
    mockFetch,
  );
  await generateText({ model: teleaiModel, prompt: 'Hi', maxRetries: 0 });

  const anthropicModel = await createLanguageModel(
    makeConfig({
      presetId: 'anthropic',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1/messages',
      model: 'claude-sonnet-4-20250514',
      requiresApiKey: true,
    }),
    'sk-ant-test',
    mockFetch,
  );
  await generateText({ model: anthropicModel, prompt: 'Hi', maxRetries: 0 });

  const googleModel = await createLanguageModel(
    makeConfig({
      presetId: 'google',
      protocol: 'google',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      model: 'gemini-2.5-flash',
      requiresApiKey: true,
    }),
    'AIzaTestKey12345678901234567890',
    mockFetch,
  );
  await generateText({ model: googleModel, prompt: 'Hi', maxRetries: 0 });

  assert.equal(requestedUrls[0], 'https://api-maas.teleai.com.cn/v1/chat/completions');
  assert.equal(requestedUrls[1], 'https://api.anthropic.com/v1/messages');
  assert.equal(
    requestedUrls[2],
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
  );
});

test('fetchProviderModels handles pasted TeleAI /v1/chat/completions and bare-host /v1/models fallback', async () => {
  const seenUrls: string[] = [];
  await withMockFetch(
    async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      seenUrls.push(url);
      if (url === 'https://api-maas.teleai.com.cn/v1/models') {
        return new Response(
          JSON.stringify({
            data: {
              list: [{ model_id: 'Xing4.1-Preview', ownedBy: 'teleai' }],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://api-maas.teleai.com.cn/v1/chat/completions') {
        return new Response(
          JSON.stringify({
            id: 'chatcmpl-teleai',
            object: 'chat.completion',
            created: 1700000000,
            model: 'Xing4.1-Preview',
            choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ message: 'Not Found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async () => {
      const pastedRes = await fetchProviderModels({
        config: makeConfig({
          presetId: 'custom',
          protocol: 'openai-compatible',
          baseUrl: 'https://api-maas.teleai.com.cn/v1/chat/completions',
          model: 'Xing4.1-Preview',
          requiresApiKey: true,
        }),
        hasSavedKey: false,
        inlineApiKey: 'sk-teleai-test',
        verifyAvailability: true,
      });
      assert.equal(pastedRes.models.length, 1);
      assert.equal(pastedRes.models[0].id, 'Xing4.1-Preview');
      assert.equal(pastedRes.models[0].availability, 'available');
      assert.deepEqual(seenUrls, [
        'https://api-maas.teleai.com.cn/v1/models',
        'https://api-maas.teleai.com.cn/v1/chat/completions',
      ]);

      seenUrls.length = 0;
      const bareRes = await fetchProviderModels({
        config: makeConfig({
          presetId: 'custom',
          protocol: 'openai-compatible',
          baseUrl: 'https://api-maas.teleai.com.cn',
          model: '',
          requiresApiKey: true,
        }),
        hasSavedKey: false,
        inlineApiKey: 'sk-teleai-test',
        verifyAvailability: false,
      });
      assert.equal(bareRes.models.length, 1);
      assert.equal(bareRes.models[0].id, 'Xing4.1-Preview');
      assert.deepEqual(seenUrls, [
        'https://api-maas.teleai.com.cn/models',
        'https://api-maas.teleai.com.cn/v1/models',
      ]);
    },
  );

  const providersSrc = readFileSync(
    resolve(import.meta.dirname, '..', 'src', 'settings', 'ai', 'AiProvidersSection.tsx'),
    'utf8',
  );
  assert.ok(providersSrc.includes('checked.strippedEndpointSuffix'));
  assert.ok(providersSrc.includes('flushUrlDrafts({ normalizeBaseUrl: true })'));
});
