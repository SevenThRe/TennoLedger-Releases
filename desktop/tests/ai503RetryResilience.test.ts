import test from 'node:test';
import assert from 'node:assert/strict';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { runAssistantTurnStream } from '../src/assistantClient.ts';
import { classifyAssistantError } from '../src/assistant/errorModel.ts';
import type { AssistantConfig } from '../src/assistantConfigModel.ts';
import { createDeterministicEvalContext } from './evals/scorer.ts';

const USAGE = {
  inputTokens: { total: 12, noCache: 12, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 18, text: 10, reasoning: 8 },
};

function makeConfig(overrides: Partial<AssistantConfig> = {}): AssistantConfig {
  return {
    presetId: 'google',
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-pro',
    requiresApiKey: true,
    ...overrides,
  };
}

function httpError(status: number, message: string) {
  const err = new Error(message) as Error & { statusCode?: number };
  err.statusCode = status;
  return err;
}

function thinkingReadOnlyToolsStream(
  reasoning: string,
  calls: Array<{ id: string; toolName: string; input: Record<string, unknown> }>,
) {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: 'reasoning-start' as const, id: 'r1' },
        { type: 'reasoning-delta' as const, id: 'r1', delta: reasoning },
        { type: 'reasoning-end' as const, id: 'r1' },
        ...calls.map(c => ({
          type: 'tool-call' as const,
          toolCallId: c.id,
          toolName: c.toolName,
          input: JSON.stringify(c.input),
        })),
        {
          type: 'finish' as const,
          finishReason: { unified: 'tool-calls' as const, raw: undefined },
          usage: USAGE,
        },
      ],
    }),
  };
}

function textReplyStream(text: string, reasoning?: string) {
  return {
    stream: simulateReadableStream({
      chunks: [
        ...(reasoning
          ? [
              { type: 'reasoning-start' as const, id: 'r-final' },
              { type: 'reasoning-delta' as const, id: 'r-final', delta: reasoning },
              { type: 'reasoning-end' as const, id: 'r-final' },
            ]
          : []),
        { type: 'text-start' as const, id: 't1' },
        { type: 'text-delta' as const, id: 't1', delta: text },
        { type: 'text-end' as const, id: 't1' },
        {
          type: 'finish' as const,
          finishReason: { unified: 'stop' as const, raw: 'stop' },
          usage: USAGE,
        },
      ],
    }),
  };
}

test('thinking model emitting reasoning + read-only tools on Step 1 retries across two Step 2 HTTP 503 spikes without duplicating reasoning', async () => {
  let calls = 0;
  const reasoningEvents: Array<{ delta: string; full: string }> = [];

  const model = new MockLanguageModelV4({
    doStream: async () => {
      calls += 1;
      if (calls === 1) {
        return thinkingReadOnlyToolsStream('Attempt 0 thought.', [
          { id: 'tc-0a', toolName: 'manage_todos', input: { action: 'list' } },
          { id: 'tc-0b', toolName: 'query_account', input: { section: 'stock' } },
        ]);
      }
      if (calls === 2) {
        throw httpError(503, 'HTTP 503: This model is currently experiencing high demand');
      }
      if (calls === 3) {
        return thinkingReadOnlyToolsStream('Attempt 1 thought.', [
          { id: 'tc-1a', toolName: 'manage_todos', input: { action: 'list' } },
        ]);
      }
      if (calls === 4) {
        throw httpError(503, 'HTTP 503: This model is currently experiencing high demand');
      }
      if (calls === 5) {
        return thinkingReadOnlyToolsStream('Attempt 2 final thought.', [
          { id: 'tc-2a', toolName: 'manage_todos', input: { action: 'list' } },
        ]);
      }
      return textReplyStream('Recovered after two 503 spikes.');
    },
  });

  const res = await runAssistantTurnStream({
    config: makeConfig(),
    hasSavedKey: false,
    inlineApiKey: '',
    lang: 'en',
    messages: [{ role: 'user', content: 'Check my todos and stock' }],
    ctx: createDeterministicEvalContext(),
    modelOverride: model,
    onReasoningDelta: (delta, full) => {
      reasoningEvents.push({ delta, full });
    },
  });

  assert.equal(calls, 6);
  assert.equal(res.text, 'Recovered after two 503 spikes.');
  assert.equal(res.reasoning, 'Attempt 2 final thought.');
  assert.equal(res.toolRuns.length, 1);
  assert.equal(res.telemetry.steps.length, 1);

  const resetCount = reasoningEvents.filter(e => e.delta === '' && e.full === '').length;
  assert.equal(resetCount, 2);
  assert.equal(reasoningEvents[reasoningEvents.length - 1]?.full, 'Attempt 2 final thought.');
});

test('thinking model hitting Step 2 HTTP 503 after reasoning + read-only tool routes to fallbackModelId and clears buffered reasoning', async () => {
  let primaryCalls = 0;
  let fallbackCalls = 0;
  const reasoningSnapshots: string[] = [];

  const primary = new MockLanguageModelV4({
    doStream: async () => {
      primaryCalls += 1;
      if (primaryCalls === 1) {
        return thinkingReadOnlyToolsStream('Primary Pro reasoning.', [
          { id: 'p-1', toolName: 'manage_todos', input: { action: 'list' } },
        ]);
      }
      throw httpError(503, 'HTTP 503: This model is currently experiencing high demand');
    },
  });

  const fallback = new MockLanguageModelV4({
    doStream: async () => {
      fallbackCalls += 1;
      if (fallbackCalls === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call' as const,
                toolCallId: 'f-1',
                toolName: 'manage_todos',
                input: JSON.stringify({ action: 'list' }),
              },
              {
                type: 'finish' as const,
                finishReason: { unified: 'tool-calls' as const, raw: undefined },
                usage: USAGE,
              },
            ],
          }),
        };
      }
      return textReplyStream('Fallback Flash succeeded.');
    },
  });

  const res = await runAssistantTurnStream({
    config: makeConfig({ fallbackModelId: 'gemini-2.5-flash' }),
    hasSavedKey: false,
    inlineApiKey: '',
    lang: 'en',
    messages: [{ role: 'user', content: 'List my todos' }],
    ctx: createDeterministicEvalContext(),
    modelOverride: primary,
    fallbackModelOverride: fallback,
    onReasoningDelta: (_delta, full) => {
      reasoningSnapshots.push(full);
    },
  });

  assert.equal(primaryCalls, 2);
  assert.equal(fallbackCalls, 2);
  assert.equal(res.text, 'Fallback Flash succeeded.');
  assert.equal(res.reasoning, '');
  assert.equal(res.telemetry.fallbackModelUsed, 'gemini-2.5-flash');
  assert.equal(res.toolRuns.length, 1);
  assert.deepEqual(reasoningSnapshots, ['Primary Pro reasoning.', '']);
});

test('stream that emitted visible text delta does NOT reattempt or fallback on Step 2 HTTP 503', async () => {
  let primaryCalls = 0;
  let fallbackCalls = 0;

  const primary = new MockLanguageModelV4({
    doStream: async () => {
      primaryCalls += 1;
      if (primaryCalls === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: 'reasoning-start' as const, id: 'r1' },
              { type: 'reasoning-delta' as const, id: 'r1', delta: 'Thinking before text.' },
              { type: 'reasoning-end' as const, id: 'r1' },
              { type: 'text-start' as const, id: 't1' },
              { type: 'text-delta' as const, id: 't1', delta: 'Checking your list now.' },
              { type: 'text-end' as const, id: 't1' },
              {
                type: 'tool-call' as const,
                toolCallId: 'tc-read',
                toolName: 'manage_todos',
                input: JSON.stringify({ action: 'list' }),
              },
              {
                type: 'finish' as const,
                finishReason: { unified: 'tool-calls' as const, raw: undefined },
                usage: USAGE,
              },
            ],
          }),
        };
      }
      throw httpError(503, 'HTTP 503: This model is currently experiencing high demand');
    },
  });

  const fallback = new MockLanguageModelV4({
    doStream: async () => {
      fallbackCalls += 1;
      return textReplyStream('Should never run');
    },
  });

  await assert.rejects(
    () =>
      runAssistantTurnStream({
        config: makeConfig({ fallbackModelId: 'gemini-2.5-flash' }),
        hasSavedKey: false,
        inlineApiKey: '',
        lang: 'en',
        messages: [{ role: 'user', content: 'List my todos' }],
        ctx: createDeterministicEvalContext(),
        modelOverride: primary,
        fallbackModelOverride: fallback,
      }),
    /503|high demand/i,
  );

  assert.equal(primaryCalls, 2);
  assert.equal(fallbackCalls, 0);
});

test('stream that executed a mutating tool uses tool-disabled fallback synthesis without duplicating the write on Step 2 HTTP 503', async () => {
  let primaryCalls = 0;
  let fallbackCalls = 0;
  let saveCalls = 0;

  const primary = new MockLanguageModelV4({
    doStream: async () => {
      primaryCalls += 1;
      if (primaryCalls === 1) {
        return thinkingReadOnlyToolsStream('Adding a todo first.', [
          {
            id: 'tc-write',
            toolName: 'manage_todos',
            input: { action: 'add', title: 'Farm Aya' },
          },
        ]);
      }
      throw httpError(503, 'HTTP 503: This model is currently experiencing high demand');
    },
  });

  const fallback = new MockLanguageModelV4({
    doStream: async () => {
      fallbackCalls += 1;
      return textReplyStream('Added Farm Aya to your todo list.');
    },
  });

  const res = await runAssistantTurnStream({
    config: makeConfig({ fallbackModelId: 'gemini-2.5-flash' }),
    hasSavedKey: false,
    inlineApiKey: '',
    lang: 'en',
    messages: [{ role: 'user', content: 'Add Farm Aya to todos' }],
    ctx: createDeterministicEvalContext(),
    hooks: {
      saveTodos: async () => {
        saveCalls += 1;
      },
    },
    modelOverride: primary,
    fallbackModelOverride: fallback,
  });

  assert.equal(saveCalls, 1);
  assert.equal(primaryCalls, 2);
  assert.equal(fallbackCalls, 1);
  assert.equal(res.telemetry.fallbackModelUsed, 'gemini-2.5-flash');
  assert.match(res.text, /Added Farm Aya/);
});

test('stream that executed a mutating tool without fallback model does NOT re-execute the write on Step 2 HTTP 503', async () => {
  let primaryCalls = 0;
  let saveCalls = 0;

  const primary = new MockLanguageModelV4({
    doStream: async () => {
      primaryCalls += 1;
      if (primaryCalls === 1) {
        return thinkingReadOnlyToolsStream('Adding a todo first.', [
          {
            id: 'tc-write-nofb',
            toolName: 'manage_todos',
            input: { action: 'add', title: 'Farm Aya' },
          },
        ]);
      }
      throw httpError(503, 'HTTP 503: This model is currently experiencing high demand');
    },
  });

  await assert.rejects(
    () =>
      runAssistantTurnStream({
        config: makeConfig(),
        hasSavedKey: false,
        inlineApiKey: '',
        lang: 'en',
        messages: [{ role: 'user', content: 'Add Farm Aya to todos' }],
        ctx: createDeterministicEvalContext(),
        hooks: {
          saveTodos: async () => {
            saveCalls += 1;
          },
        },
        modelOverride: primary,
      }),
    /503|high demand/i,
  );

  assert.equal(saveCalls, 1);
  assert.equal(primaryCalls, 2);
});

test('transient 503 retry backoff respects abortSignal immediately', async () => {
  let calls = 0;
  const controller = new AbortController();

  const model = new MockLanguageModelV4({
    doStream: async () => {
      calls += 1;
      if (calls === 1) {
        return thinkingReadOnlyToolsStream('Thinking before 503.', [
          { id: 'tc-1', toolName: 'manage_todos', input: { action: 'list' } },
        ]);
      }
      setTimeout(() => controller.abort(), 25);
      throw httpError(503, 'HTTP 503: This model is currently experiencing high demand');
    },
  });

  const startedAt = Date.now();
  await assert.rejects(
    () =>
      runAssistantTurnStream({
        config: makeConfig(),
        hasSavedKey: false,
        inlineApiKey: '',
        lang: 'en',
        messages: [{ role: 'user', content: 'List my todos' }],
        ctx: createDeterministicEvalContext(),
        abortSignal: controller.signal,
        modelOverride: model,
      }),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
  const elapsedMs = Date.now() - startedAt;

  assert.equal(calls, 2);
  assert.ok(elapsedMs < 600, `Expected immediate abort during backoff, took ${elapsedMs}ms`);
});

test('classifyAssistantError on HTTP 503 high demand confirms API key & proxy connectivity and recommends retry/lighter/fallback model', () => {
  const direct = classifyAssistantError(
    new Error('HTTP 503: This model is currently experiencing high demand'),
  );
  assert.equal(direct.category, 'rate_limited');
  assert.equal(direct.statusCode, 503);
  assert.equal(direct.action, 'retry');
  assert.match(direct.titleZh, /API\s*密钥.*代理|代理.*API\s*密钥/);
  assert.match(direct.detailZh, /API\s*密钥.*代理|代理.*API\s*密钥/);
  assert.match(direct.detailZh, /重试/);
  assert.match(direct.detailZh, /Flash|轻量模型/);
  assert.match(direct.detailZh, /备用模型/);

  assert.match(direct.titleEn, /API key.*proxy/i);
  assert.match(direct.detailEn, /API key.*proxy.*succeeded/i);
  assert.match(direct.detailEn, /retry/i);
  assert.match(direct.detailEn, /Flash|lighter model/i);
  assert.match(direct.detailEn, /fallback model/i);
  assert.doesNotMatch(direct.titleEn, /[\u4e00-\u9fff]/);
  assert.doesNotMatch(direct.detailEn, /[\u4e00-\u9fff]/);

  const retryWrapped = Object.assign(
    new Error('Failed after 3 attempts. Last error: This model is currently experiencing high demand.'),
    {
      name: 'AI_RetryError',
      lastError: Object.assign(new Error('Service Unavailable'), {
        statusCode: 503,
        responseBody: JSON.stringify({
          error: {
            code: 503,
            status: 'UNAVAILABLE',
            message: 'This model is currently experiencing high demand. Spikes in demand are usually temporary.',
          },
        }),
      }),
    },
  );
  const wrapped = classifyAssistantError(retryWrapped);
  assert.equal(wrapped.category, 'rate_limited');
  assert.equal(wrapped.statusCode, 503);
  assert.match(wrapped.detailEn, /API key.*proxy/i);
});
