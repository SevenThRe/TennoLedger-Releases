import test from 'node:test';
import assert from 'node:assert/strict';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import {
  parseProviderModelsResponse,
  rankProviderModelsForChat,
} from '../src/assistantConfigModel.ts';
import { selectTurnToolSubset } from '../src/assistant/toolRoutingModel.ts';
import { DEFAULT_CAPABILITY_REGISTRY } from '../src/assistant/capabilities/index.ts';
import { buildAgentTurnLogEntry } from '../src/assistant/agentLogModel.ts';
import {
  clearRecentAgentTurnLogsForTest,
  getRecentAgentTurnLogs,
} from '../src/assistant/agentLogRuntime.ts';
import { runAssistantTurnStream } from '../src/assistantClient.ts';
import {
  inferStreamingOrdisMood,
  resolveAssistantAvatarPresentation,
} from '../src/ordisDirectorModel.ts';
import { createDeterministicEvalContext } from './evals/scorer.ts';

const USAGE = {
  inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 14, text: 10, reasoning: 4 },
};

test('model ranking prioritizes latest Gemini, OpenAI, Anthropic, and OpenRouter generations ahead of legacy flash-lite', () => {
  const google = parseProviderModelsResponse('google', {
    models: [
      { name: 'models/gemini-2.0-flash-lite', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3-flash-preview', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.1-pro-preview', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemma-4-26b-a4b-it', supportedGenerationMethods: ['generateContent'] },
    ],
  });

  assert.deepEqual(
    google.map(m => m.id),
    [
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.1-pro-preview',
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'gemini-2.5-flash-lite',
      'gemini-2.0-flash-lite',
      'gemma-4-26b-a4b-it',
    ],
  );

  const openai = rankProviderModelsForChat(
    [
      { id: 'gpt-3.5-turbo', label: 'gpt-3.5-turbo' },
      { id: 'gpt-4o', label: 'gpt-4o' },
      { id: 'gpt-4.1', label: 'gpt-4.1' },
      { id: 'o4-mini', label: 'o4-mini' },
      { id: 'gpt-5', label: 'gpt-5' },
    ],
    'openai',
  );
  assert.deepEqual(
    openai.map(m => m.id),
    ['gpt-5', 'o4-mini', 'gpt-4.1', 'gpt-4o', 'gpt-3.5-turbo'],
  );

  const anthropic = rankProviderModelsForChat(
    [
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
      { id: 'claude-3-7-sonnet-20250219', label: 'Claude 3.7 Sonnet' },
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
      { id: 'claude-sonnet-4-5-20250929', label: 'Claude Sonnet 4.5' },
    ],
    'anthropic',
  );
  assert.deepEqual(
    anthropic.map(m => m.id),
    [
      'claude-sonnet-4-5-20250929',
      'claude-sonnet-4-20250514',
      'claude-3-7-sonnet-20250219',
      'claude-3-5-haiku-latest',
    ],
  );

  const openrouter = rankProviderModelsForChat(
    [
      { id: 'google/gemini-2.0-flash-lite', label: 'Gemini 2.0 Flash Lite' },
      { id: 'google/gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview' },
    ],
    'openai-compatible',
  );
  assert.equal(openrouter[0].id, 'google/gemini-3.1-pro-preview');
});

test('selectTurnToolSubset trims irrelevant heavy domain tools while keeping required capabilities', () => {
  const allNames = DEFAULT_CAPABILITY_REGISTRY.list({ includeOnDemand: true }).map(d => d.toolName);

  const duviriRoute = selectTurnToolSubset({
    userPrompt: '帮我订阅一下双衍王境 我要刷遂心 在有幽幽鹰的情绪的时候提醒我去打',
    allToolNames: allNames,
  });
  assert.ok(duviriRoute.toolNames.has('manage_todos'));
  assert.ok(duviriRoute.toolNames.has('manage_alerts_and_snipers'));
  assert.ok(duviriRoute.toolNames.has('query_world'));
  assert.ok(!duviriRoute.toolNames.has('manage_loadouts'));
  assert.ok(!duviriRoute.toolNames.has('propose_build_loadout'));
  assert.ok(!duviriRoute.toolNames.has('compare_riven_rolls'));
  assert.ok(!duviriRoute.toolNames.has('tool_forge'));
  assert.ok(!duviriRoute.toolNames.has('semantic_ui'));
  assert.ok(duviriRoute.toolNames.size < allNames.length / 1.5);

  const corruptedModRoute = selectTurnToolSubset({
    userPrompt: '4K卡现在哪个最值钱？',
    allToolNames: allNames,
  });
  assert.ok(corruptedModRoute.toolNames.has('sandbox_exec'));
  assert.ok(corruptedModRoute.toolNames.has('market_read'));

  const buildImageRoute = selectTurnToolSubset({
    userPrompt: '帮我看看这张图',
    hasImages: true,
    allToolNames: allNames,
  });
  assert.ok(buildImageRoute.toolNames.has('propose_build_loadout'));
  assert.ok(buildImageRoute.toolNames.has('manage_loadouts'));
});

test('buildAgentTurnLogEntry redacts API keys and preserves structured latency & error telemetry', () => {
  const entry = buildAgentTurnLogEntry({
    turnId: 'turn-1',
    startedAtMs: 1000,
    finishedAtMs: 3250,
    firstTokenMs: 900,
    surface: 'drawer',
    protocol: 'google',
    requestedModelId: 'gemini-4-hydrogen',
    activeModelId: 'gemini-3.5-flash-lite',
    fallbackModelId: 'gemini-3.5-flash-lite',
    fallbackModelUsed: 'gemini-3.5-flash-lite',
    status: 'error',
    recoveryMode: 'fallback_synthesis',
    attemptCount: 2,
    retryCount: 1,
    llmSteps: 2,
    promptChars: 5200,
    toolSchemaChars: 21000,
    exposedTools: ['manage_todos', 'query_world'],
    routedDomains: ['alerts_proposals'],
    userPrompt: 'My key is AIzaSySecretKey1234567890123456 please check Duviri',
    toolCalls: [
      {
        stepIndex: 1,
        toolName: 'manage_todos',
        ok: true,
        durationMs: 12,
        argsPreview: '{"action":"add"}',
        originalBytes: 120,
        compactedBytes: 120,
        truncatedForModel: false,
      },
    ],
    error: {
      category: 'rate_limited',
      statusCode: 503,
      message: 'HTTP 503 high demand',
      rawSnippet: 'Bearer sk-proj-secret12345678901234',
    },
    secrets: ['AIzaSySecretKey1234567890123456'],
  });

  assert.equal(entry.totalDurationMs, 2250);
  assert.equal(entry.exposedToolCount, 2);
  assert.ok(!entry.userPromptPreview.includes('AIzaSySecretKey'));
  assert.ok(!entry.error?.rawSnippet?.includes('sk-proj-secret'));
});

test('runAssistantTurnStream records structured logs and recovers via tool-disabled fallback synthesis after a write tool hits Step 2 503', async () => {
  clearRecentAgentTurnLogsForTest();
  let saveCalls = 0;
  let primaryCalls = 0;
  let fallbackCalls = 0;

  const primary = new MockLanguageModelV4({
    doStream: async () => {
      primaryCalls += 1;
      if (primaryCalls === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call' as const,
                toolCallId: 'tc-write-duviri',
                toolName: 'manage_todos',
                input: JSON.stringify({
                  action: 'add',
                  title: '刷遂心（双衍王境幽幽鹰）',
                  notifyEnabled: true,
                  trigger: { kind: 'cycle', cycleId: 'duviri', targetState: 'joy' },
                }),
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
      const err = new Error('HTTP 503: This model is currently experiencing high demand') as Error & {
        statusCode?: number;
      };
      err.statusCode = 503;
      throw err;
    },
  });

  const fallback = new MockLanguageModelV4({
    doStream: async () => {
      fallbackCalls += 1;
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start' as const, id: 't1' },
            { type: 'text-delta' as const, id: 't1', delta: '已为你添加双衍王境喜悦情绪提醒！' },
            { type: 'text-end' as const, id: 't1' },
            {
              type: 'finish' as const,
              finishReason: { unified: 'stop' as const, raw: 'stop' },
              usage: USAGE,
            },
          ],
        }),
      };
    },
  });

  const res = await runAssistantTurnStream({
    config: {
      presetId: 'google',
      protocol: 'google',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-4-hydrogen',
      fallbackModelId: 'gemini-3.5-flash-lite',
      requiresApiKey: true,
    },
    hasSavedKey: false,
    inlineApiKey: '',
    lang: 'zh',
    messages: [{ role: 'user', content: '帮我订阅双衍王境幽幽鹰提醒' }],
    ctx: createDeterministicEvalContext(),
    hooks: {
      saveTodos: async () => {
        saveCalls += 1;
      },
    },
    modelOverride: primary,
    fallbackModelOverride: fallback,
    enableToolRouting: true,
  });

  assert.equal(saveCalls, 1, 'write tool must never execute twice');
  assert.equal(fallbackCalls, 1, 'fallback model runs one tool-disabled synthesis pass');
  assert.equal(res.telemetry.fallbackModelUsed, 'gemini-3.5-flash-lite');
  assert.match(res.text, /已为你添加双衍王境/);

  const logs = getRecentAgentTurnLogs();
  assert.equal(logs.length, 1);
  assert.equal(logs[0].status, 'ok');
  assert.equal(logs[0].recoveryMode, 'fallback_synthesis');
  assert.equal(logs[0].toolCalls.length, 1);
  assert.ok(logs[0].exposedToolCount < 20);
});

test('Rive avatar presentation distinguishes thinking, tooling, and streaming with live emotion inference', () => {
  assert.equal(inferStreamingOrdisMood('指挥官，太好了！订阅已经为你成功添加。'), 'happy');
  assert.equal(inferStreamingOrdisMood('抱歉指挥官，当前上游模型暂时拥堵。'), 'comfort');
  assert.equal(inferStreamingOrdisMood('Ordis 感到非常——兴奋——期待！'), 'glitch');
  assert.equal(inferStreamingOrdisMood('轻轻松松搞定，交给我吧！'), 'smug');
  assert.equal(inferStreamingOrdisMood('指挥官，您想刷哪一个遗物呢？'), 'curious');

  const thinking = resolveAssistantAvatarPresentation({
    phase: 'thinking',
    directorMood: null,
    inferredMood: 'happy',
    baseMood: 'idle',
    directorBehavior: 'none',
    voiceSpeaking: false,
    reduced: false,
  });
  assert.equal(thinking.mood, 'thinking');
  assert.equal(thinking.talking, false);

  const tooling = resolveAssistantAvatarPresentation({
    phase: 'tooling',
    directorMood: null,
    inferredMood: null,
    baseMood: 'idle',
    directorBehavior: 'none',
    voiceSpeaking: false,
    reduced: false,
  });
  assert.equal(tooling.mood, 'thinking');
  assert.equal(tooling.talking, false);
  assert.equal(tooling.behavior, 'scan_beam');

  const streamingInferred = resolveAssistantAvatarPresentation({
    phase: 'streaming',
    directorMood: null,
    inferredMood: 'happy',
    baseMood: 'thinking',
    directorBehavior: 'none',
    voiceSpeaking: false,
    reduced: false,
  });
  assert.equal(streamingInferred.talking, true);
  assert.equal(streamingInferred.mood, 'happy');

  const streamingDirectorOverride = resolveAssistantAvatarPresentation({
    phase: 'streaming',
    directorMood: 'smug',
    inferredMood: 'happy',
    baseMood: 'idle',
    directorBehavior: 'none',
    voiceSpeaking: false,
    reduced: false,
  });
  assert.equal(streamingDirectorOverride.talking, true);
  assert.equal(streamingDirectorOverride.mood, 'smug');

  const streamingReduced = resolveAssistantAvatarPresentation({
    phase: 'streaming',
    directorMood: null,
    inferredMood: 'comfort',
    baseMood: 'idle',
    directorBehavior: 'none',
    voiceSpeaking: false,
    reduced: true,
  });
  assert.equal(streamingReduced.talking, false);
  assert.equal(streamingReduced.mood, 'comfort');
});
