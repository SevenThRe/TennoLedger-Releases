import test from 'node:test';
import assert from 'node:assert/strict';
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
import { parseOrdisDirectorCue } from '../src/ordisDirectorModel.ts';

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
