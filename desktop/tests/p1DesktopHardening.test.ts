import test from 'node:test';
import assert from 'node:assert/strict';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { runAssistantTurnStream } from '../src/assistantClient.ts';
import type { AssistantConfig } from '../src/assistantConfigModel.ts';
import { createDeterministicEvalContext } from './evals/scorer.ts';

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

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

function readToolCallStream(id: string) {
  return {
    stream: simulateReadableStream({
      chunks: [
        {
          type: 'tool-call' as const,
          toolCallId: id,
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

function textStream(text: string) {
  return {
    stream: simulateReadableStream({
      chunks: [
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

function httpError(status: number, message: string) {
  const err = new Error(message) as Error & { statusCode?: number };
  err.statusCode = status;
  return err;
}

test('fallback after a read-only step rolls back tool runs and step traces from the failed attempt', async () => {
  let primaryCalls = 0;
  const primary = new MockLanguageModelV4({
    doStream: async () => {
      primaryCalls += 1;
      if (primaryCalls === 1) return readToolCallStream('p-1');
      throw httpError(429, 'HTTP 429 rate limit exceeded');
    },
  });
  let fallbackCalls = 0;
  const fallback = new MockLanguageModelV4({
    doStream: async () => {
      fallbackCalls += 1;
      if (fallbackCalls === 1) return readToolCallStream('f-1');
      return textStream('Todo list checked.');
    },
  });

  const res = await runAssistantTurnStream({
    config: makeConfig({ fallbackModelId: 'gpt-4o-mini' }),
    hasSavedKey: false,
    inlineApiKey: '',
    lang: 'en',
    messages: [{ role: 'user', content: 'Show my todo list' }],
    ctx: createDeterministicEvalContext(),
    modelOverride: primary,
    fallbackModelOverride: fallback,
  });

  assert.equal(res.text, 'Todo list checked.');
  assert.equal(res.telemetry.fallbackModelUsed, 'gpt-4o-mini');
  assert.equal(res.toolRuns.length, 1);
  assert.equal(res.telemetry.steps.length, 1);
  assert.equal(res.telemetry.steps[0].stepIndex, 1);
});

test('transient retry after a read-only step rolls back tool runs and step traces from the failed attempt', async () => {
  let calls = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      calls += 1;
      if (calls === 1) return readToolCallStream('a-1');
      if (calls === 2) throw httpError(503, 'HTTP 503 Service Unavailable');
      if (calls === 3) return readToolCallStream('b-1');
      return textStream('Retried fine.');
    },
  });

  const res = await runAssistantTurnStream({
    config: makeConfig(),
    hasSavedKey: false,
    inlineApiKey: '',
    lang: 'en',
    messages: [{ role: 'user', content: 'Show my todo list' }],
    ctx: createDeterministicEvalContext(),
    modelOverride: model,
  });

  assert.equal(calls, 4);
  assert.equal(res.text, 'Retried fine.');
  assert.equal(res.toolRuns.length, 1);
  assert.equal(res.telemetry.steps.length, 1);
});
