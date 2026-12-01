import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createAssistantFetch,
  fetchProviderModels,
} from '../src/assistantClient.ts';
import type { AssistantConfig } from '../src/assistantConfigModel.ts';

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
