import test from 'node:test';
import assert from 'node:assert/strict';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import {
  BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS,
  ORDIS_CHOREOGRAPHY_SCHEMA,
  buildLocalAiChoreographySpec,
  compileChoreographyClipToCue,
  matchChoreographyClipByText,
  parseChoreographyPackJson,
  serializeChoreographyPack,
  upsertChoreographyClips,
} from '../src/ordisChoreographyPackModel.ts';
import {
  ORDIS_DIRECTOR_EVENT,
  extractOrdisDirectorTags,
  parseOrdisDirectorCue,
  splitStreamedDirectorPrefix,
  type OrdisDirectorCue,
} from '../src/ordisDirectorModel.ts';
import { runAssistantTurnStream } from '../src/assistantClient.ts';
import type { AssistantConfig } from '../src/assistantConfigModel.ts';
import { createDeterministicEvalContext } from './evals/scorer.ts';

test('built-in choreography clips compile cleanly into validated custom_pack director cues', () => {
  assert.ok(BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS.length >= 3);
  for (const clip of BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS) {
    const cue = compileChoreographyClipToCue(clip);
    assert.equal(cue.source, 'custom_pack');
    assert.equal(cue.steps.length, clip.steps.length);
    const reparsed = parseOrdisDirectorCue(JSON.parse(JSON.stringify(cue)));
    assert.ok(reparsed);
    assert.equal(reparsed.source, 'custom_pack');
    assert.equal(reparsed.steps.length, clip.steps.length);
  }
});

test('parseChoreographyPackJson parses v1 packs, single clips, and markdown fenced LLM responses', () => {
  const llmMarkdown = [
    '好的指挥官，这是为你编排的动作：',
    '```json',
    JSON.stringify({
      schema: ORDIS_CHOREOGRAPHY_SCHEMA,
      clips: [
        {
          id: 'Forma Dance!',
          name: '福马狂喜舞',
          triggers: ['福马舞', 'forma dance', '福马舞'],
          caption: '又一颗福马出炉！',
          steps: [
            { mood: 'curious', turnX: -1.8, lookY: 0.4, blink: true, durationMs: 420 },
            { mood: 'happy', action: 'prop_dunk', prop: 'kuva', durationMs: 2400 },
            { mood: 'smug', action: 'spin_joy', durationMs: 1000 },
          ],
        },
      ],
    }),
    '```',
  ].join('\n');

  const parsed = parseChoreographyPackJson(llmMarkdown, 'ai');
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.clips.length, 1);
  assert.equal(parsed.clips[0].id, 'forma-dance');
  assert.equal(parsed.clips[0].triggers.length, 2);
  assert.equal(parsed.clips[0].steps[0].turnX, -1);
  assert.equal(parsed.clips[0].steps[1].propKind, 3);

  // Single clip object without wrapper
  const single = parseChoreographyPackJson(
    JSON.stringify({
      name: 'Quick Bonk',
      steps: [{ action: 'bonk', durationMs: 2000 }],
    }),
  );
  assert.equal(single.ok, true);
  if (single.ok) {
    assert.equal(single.clips[0].steps[0].action, 'screen_bonk');
  }

  // Invalid / empty input fails gracefully
  const empty = parseChoreographyPackJson('   ');
  assert.equal(empty.ok, false);
  const noSteps = parseChoreographyPackJson(JSON.stringify({ name: 'Broken', steps: [] }));
  assert.equal(noSteps.ok, false);

  // <think> block + unanchored fence + trailing {delta} prose
  const thinkAndFence = [
    '<think>Draft {"fake": 1} and {delta}</think>',
    'Here is your choreography:',
    '```json',
    JSON.stringify({ name: 'Think Dance', steps: [{ mood: 'happy', action: 'spin_joy' }] }),
    '```',
    'Note: {delta} is not needed here.',
  ].join('\n');
  const parsedThink = parseChoreographyPackJson(thinkAndFence, 'ai');
  assert.equal(parsedThink.ok, true);
  if (parsedThink.ok) assert.equal(parsedThink.clips[0].name, 'Think Dance');

  // JSON starting at index 0 with trailing prose containing braces (start >= 0 fix)
  const leadingObjWithTrailing =
    '{"name":"Leading Salute","steps":[{"mood":"curious","turnX":0.5}]} Enjoy {operator}!';
  const parsedLeading = parseChoreographyPackJson(leadingObjWithTrailing, 'ai');
  assert.equal(parsedLeading.ok, true);
  if (parsedLeading.ok) assert.equal(parsedLeading.clips[0].name, 'Leading Salute');

  // Preamble with [1] and {delta} before real JSON object
  const preambleWithBrackets =
    'Step [1] uses {delta}: {"name":"Wave Clip","steps":[{"mood":"happy","blink":true}]} Done {ok}';
  const parsedPreamble = parseChoreographyPackJson(preambleWithBrackets, 'ai');
  assert.equal(parsedPreamble.ok, true);
  if (parsedPreamble.ok) assert.equal(parsedPreamble.clips[0].name, 'Wave Clip');

  // Leading array at index 0 with trailing brackets
  const leadingArrWithTrailing =
    '[{"name":"Array Clip","steps":[{"action":"spin_joy"}]}] trailing [note]';
  const parsedArr = parseChoreographyPackJson(leadingArrWithTrailing, 'ai');
  assert.equal(parsedArr.ok, true);
  if (parsedArr.ok) assert.equal(parsedArr.clips[0].name, 'Array Clip');
});

test('serializeChoreographyPack, upsertChoreographyClips, and matchChoreographyClipByText work end-to-end', () => {
  const saved = upsertChoreographyClips([], [
    {
      id: 'victory-salute',
      name: '胜利敬礼',
      triggers: ['敬礼', 'victory'],
      steps: [{ mood: 'happy', action: 'spin_joy', durationMs: 1000 }],
      source: 'custom',
      createdAtMs: 12345,
    },
  ]);

  const json = serializeChoreographyPack(saved);
  const reparsed = parseChoreographyPackJson(json);
  assert.equal(reparsed.ok, true);
  if (!reparsed.ok) return;
  assert.equal(reparsed.clips[0].id, 'victory-salute');

  const all = [...reparsed.clips, ...BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS];
  assert.equal(matchChoreographyClipByText('/play orokin-bow', all)?.id, 'orokin-bow');
  assert.equal(matchChoreographyClipByText('#victory-salute', all)?.id, 'victory-salute');
  assert.equal(matchChoreographyClipByText('Ordis 给我来个敬礼吧', all)?.id, 'victory-salute');
  assert.equal(matchChoreographyClipByText('今天钢铁仲裁是什么图', all), null);
});

test('buildLocalAiChoreographySpec emits self-contained protocol instructions in ZH and EN', () => {
  const zh = buildLocalAiChoreographySpec('zh');
  const en = buildLocalAiChoreographySpec('en');
  assert.ok(zh.includes(ORDIS_CHOREOGRAPHY_SCHEMA));
  assert.ok(zh.includes('prop_dunk'));
  assert.ok(zh.includes('turnX'));
  assert.ok(en.includes(ORDIS_CHOREOGRAPHY_SCHEMA));
  assert.ok(en.includes('screen_bonk'));
});

const TEST_ASSISTANT_CONFIG: AssistantConfig = {
  presetId: 'openai',
  protocol: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4.1-mini',
  requiresApiKey: true,
};

const TEST_USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

async function captureDirectorEvents<T>(
  fn: (cues: OrdisDirectorCue[]) => Promise<T>,
): Promise<T> {
  const cues: OrdisDirectorCue[] = [];
  const prevWindow = (globalThis as { window?: unknown }).window;
  const fakeWindow = new EventTarget();
  fakeWindow.addEventListener(ORDIS_DIRECTOR_EVENT, evt => {
    const detail = (evt as CustomEvent<OrdisDirectorCue>).detail;
    if (detail) cues.push(detail);
  });
  Object.defineProperty(globalThis, 'window', {
    value: fakeWindow,
    configurable: true,
    writable: true,
  });
  try {
    return await fn(cues);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
  }
}

test('custom pack trigger matches cleanly while [em:...] prefix stripping stays independent of cue dispatch', () => {
  const matched = matchChoreographyClipByText('/play orokin-bow', BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS);
  assert.ok(matched);
  assert.equal(matched.id, 'orokin-bow');

  const partial = splitStreamedDirectorPrefix('[em:hap');
  assert.equal(partial.pendingTag, true);
  assert.equal(partial.visibleText, '');

  const streamed = splitStreamedDirectorPrefix('[em:happy] 指挥官，奥罗金礼仪已就位！');
  assert.equal(streamed.pendingTag, false);
  assert.equal(streamed.visibleText, '指挥官，奥罗金礼仪已就位！');
  assert.ok(streamed.cue);

  const extracted = extractOrdisDirectorTags('[em:smug] 一切尽在掌握。');
  assert.equal(extracted.cleanText, '一切尽在掌握。');
  assert.ok(extracted.cue);
});

test('runAssistantTurnStream suppresses Layer 1/2/glitch/fallback cues when a custom choreography clip fires while still stripping [em:...]', async () => {
  const ctx = createDeterministicEvalContext();

  await captureDirectorEvents(async cues => {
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
                  toolCallId: 'tc-todos',
                  toolName: 'manage_todos',
                  input: JSON.stringify({ action: 'list' }),
                },
                {
                  type: 'finish',
                  finishReason: { unified: 'tool-calls', raw: undefined },
                  usage: TEST_USAGE,
                },
              ],
            }),
          };
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start', id: 'txt-1' },
              { type: 'text-delta', id: 'txt-1', delta: '[em:hap' },
              { type: 'text-delta', id: 'txt-1', delta: 'py] 指挥官，【故障吐槽】一切就绪！' },
              { type: 'text-end', id: 'txt-1' },
              {
                type: 'finish',
                finishReason: { unified: 'stop', raw: undefined },
                usage: TEST_USAGE,
              },
            ],
          }),
        };
      },
    });

    const deltas: string[] = [];
    const result = await runAssistantTurnStream({
      config: TEST_ASSISTANT_CONFIG,
      hasSavedKey: false,
      lang: 'zh',
      persona: 'ordis',
      messages: [{ role: 'user', content: '/play orokin-bow 顺便看下待办' }],
      ctx,
      modelOverride: model,
      onTextDelta: delta => deltas.push(delta),
    });

    assert.equal(result.text, '指挥官，【故障吐槽】一切就绪！');
    assert.equal(deltas.join(''), '指挥官，【故障吐槽】一切就绪！');
    assert.equal(cues.length, 1, 'Only the custom choreography pack cue should fire');
    assert.equal(cues[0].source, 'custom_pack');
  });

  // Post-stream safety flush must also strip [em:...] without dispatching a cue when custom pack fired.
  await captureDirectorEvents(async cues => {
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt-2' },
            { type: 'text-delta', id: 'txt-2', delta: '[em:smug]' },
            { type: 'text-end', id: 'txt-2' },
            {
              type: 'finish',
              finishReason: { unified: 'stop', raw: undefined },
              usage: TEST_USAGE,
            },
          ],
        }),
      }),
    });

    const result = await runAssistantTurnStream({
      config: TEST_ASSISTANT_CONFIG,
      hasSavedKey: false,
      lang: 'zh',
      persona: 'ordis',
      messages: [{ role: 'user', content: '/play orokin-bow' }],
      ctx,
      modelOverride: model,
    });

    assert.equal(result.text, '');
    assert.equal(cues.length, 1);
    assert.equal(cues[0].source, 'custom_pack');
  });

  // Control case: normal prompt without custom pack trigger still dispatches Layer 2 and Layer 1 cues.
  await captureDirectorEvents(async cues => {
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
                  toolCallId: 'tc-todos-2',
                  toolName: 'manage_todos',
                  input: JSON.stringify({ action: 'list' }),
                },
                {
                  type: 'finish',
                  finishReason: { unified: 'tool-calls', raw: undefined },
                  usage: TEST_USAGE,
                },
              ],
            }),
          };
        }
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start', id: 'txt-3' },
              { type: 'text-delta', id: 'txt-3', delta: '[em:happy] 待办列表已就绪。' },
              { type: 'text-end', id: 'txt-3' },
              {
                type: 'finish',
                finishReason: { unified: 'stop', raw: undefined },
                usage: TEST_USAGE,
              },
            ],
          }),
        };
      },
    });

    const result = await runAssistantTurnStream({
      config: TEST_ASSISTANT_CONFIG,
      hasSavedKey: false,
      lang: 'zh',
      persona: 'ordis',
      messages: [{ role: 'user', content: '帮我看看今天的待办列表' }],
      ctx,
      modelOverride: model,
    });

    assert.equal(result.text, '待办列表已就绪。');
    assert.deepEqual(
      cues.map(c => c.source),
      ['tool_result', 'inline_tag'],
    );
  });
});

test('built-in packs, JSON aliases, AI spec, and [em:...] inline tags support relic_crack, scanner_sweep, and shawzin_jam', () => {
  const builtinIds = new Set(BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS.map(c => c.id));
  assert.equal(builtinIds.has('void-relic-jackpot'), true);
  assert.equal(builtinIds.has('owl-hunter-sweep'), true);
  assert.equal(builtinIds.has('shawzin-chamber-jam'), true);

  assert.equal(
    matchChoreographyClipByText('来一段开核桃庆典', BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS)?.id,
    'void-relic-jackpot',
  );
  assert.equal(
    matchChoreographyClipByText('执行夜枭巡检', BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS)?.id,
    'owl-hunter-sweep',
  );
  assert.equal(
    matchChoreographyClipByText('弹一首三线琴', BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS)?.id,
    'shawzin-chamber-jam',
  );

  const parsedAliases = parseChoreographyPackJson(
    JSON.stringify({
      name: 'Trio Suite',
      steps: [
        { action: 'relic', sound: 'relic_crack' },
        { action: 'scanner', sound: 'scanner_sweep' },
        { action: 'shawzin', sound: 'shawzin_jam' },
      ],
    }),
  );
  assert.equal(parsedAliases.ok, true);
  if (parsedAliases.ok) {
    assert.deepEqual(
      parsedAliases.clips[0].steps.map(s => s.action),
      ['relic_crack', 'scanner_sweep', 'shawzin_jam'],
    );
    assert.deepEqual(
      parsedAliases.clips[0].steps.map(s => s.durationMs),
      [2520, 2320, 2620],
    );
  }

  for (const lang of ['zh', 'en'] as const) {
    const spec = buildLocalAiChoreographySpec(lang);
    assert.ok(spec.includes('relic_crack'));
    assert.ok(spec.includes('scanner_sweep'));
    assert.ok(spec.includes('shawzin_jam'));
  }

  for (const tag of ['relic_crack', 'scanner_sweep', 'shawzin_jam'] as const) {
    const extracted = extractOrdisDirectorTags(`[em:${tag}] 演出就绪。`);
    assert.equal(extracted.cleanText, '演出就绪。');
    assert.equal(extracted.cue?.source, 'inline_tag');
    assert.equal(extracted.cue?.steps[0]?.action, tag);
  }
});
