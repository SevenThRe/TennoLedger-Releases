import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDIS_STT_PRESETS,
  ORDIS_VOICE_TTS_KEY_PROFILE,
  buildMultipartFormData,
  buildSttEndpointUrl,
  buildTtsProviderSwitchPatch,
  buildTtsRequestSpec,
  buildWarframeSttPrompt,
  computeFloatRmsLevel,
  convertOrdisTagsToVoiceMarkup,
  createLruCache,
  defaultOrdisVoicePrefs,
  encodePcm16Wav,
  parseOrdisVoicePrefs,
  prepareTextForOrdisSpeech,
  serializeOrdisVoicePrefs,
  splitStreamingSentences,
} from '../src/ordisVoiceModel.ts';
import { buildProfileKeySentinel } from '../src/assistantConfigModel.ts';

test('parseOrdisVoicePrefs clamps bounds, preserves defaults, and survives malformed JSON', () => {
  const def = defaultOrdisVoicePrefs();
  assert.equal(def.sttEnabled, true);
  assert.equal(def.sttProvider, 'whisper_api');
  assert.equal(def.ttsEnabled, false);
  assert.equal(def.ttsProvider, 'fish_speech_local');
  assert.equal(def.ttsBaseUrl, 'http://127.0.0.1:8080');
  assert.equal(def.ttsVoice, '');
  assert.equal(def.ttsModel, 'tts-1');

  const corrupted = parseOrdisVoicePrefs('{bad-json');
  assert.deepEqual(corrupted, def);

  const clamped = parseOrdisVoicePrefs(
    JSON.stringify({
      sttProvider: 'whisper_api',
      ttsEnabled: true,
      ttsProvider: 'fish_speech_local',
      ttsVoice: 'ordis_cn',
      ttsRate: 9.5,
      ttsVolume: 0.01,
      ttsCephalonFilter: false,
    }),
  );
  assert.equal(clamped.sttProvider, 'whisper_api');
  assert.equal(clamped.ttsEnabled, true);
  assert.equal(clamped.ttsProvider, 'fish_speech_local');
  assert.equal(clamped.ttsVoice, 'ordis_cn');
  assert.equal(clamped.ttsRate, 1.6);
  assert.equal(clamped.ttsVolume, 0.1);
  assert.equal(clamped.ttsCephalonFilter, false);

  const rt = parseOrdisVoicePrefs(serializeOrdisVoicePrefs(clamped));
  assert.deepEqual(rt, clamped);
});

test('parseOrdisVoicePrefs migrates legacy system/invalid ttsProvider cleanly', () => {
  const migratedSystem = parseOrdisVoicePrefs(
    JSON.stringify({
      ttsEnabled: true,
      ttsProvider: 'system',
      ttsBaseUrl: '',
      ttsVoice: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
    }),
  );
  assert.equal(migratedSystem.ttsEnabled, true);
  assert.equal(migratedSystem.ttsProvider, 'fish_speech_local');
  assert.equal(migratedSystem.ttsBaseUrl, 'http://127.0.0.1:8080');
  assert.equal(migratedSystem.ttsVoice, '');

  const migratedInvalid = parseOrdisVoicePrefs(
    JSON.stringify({
      ttsProvider: 'legacy_edge',
      ttsBaseUrl: '   ',
      ttsVoice: 'Some OS Voice',
    }),
  );
  assert.equal(migratedInvalid.ttsProvider, 'fish_speech_local');
  assert.equal(migratedInvalid.ttsBaseUrl, 'http://127.0.0.1:8080');
  assert.equal(migratedInvalid.ttsVoice, '');

  // Valid openai_tts prefs keep their voice and endpoint intact
  const keptCloud = parseOrdisVoicePrefs(
    JSON.stringify({
      ttsProvider: 'openai_tts',
      ttsBaseUrl: 'https://api.siliconflow.cn/v1',
      ttsModel: 'fishaudio/fish-speech-1.5',
      ttsVoice: 'fishaudio/fish-speech-1.5:alex',
    }),
  );
  assert.equal(keptCloud.ttsProvider, 'openai_tts');
  assert.equal(keptCloud.ttsBaseUrl, 'https://api.siliconflow.cn/v1');
  assert.equal(keptCloud.ttsModel, 'fishaudio/fish-speech-1.5');
  assert.equal(keptCloud.ttsVoice, 'fishaudio/fish-speech-1.5:alex');
});

test('buildTtsProviderSwitchPatch prevents stale voice/baseUrl/model leakage across providers', () => {
  const start = defaultOrdisVoicePrefs();
  const toCloud = { ...start, ...buildTtsProviderSwitchPatch('openai_tts') };
  assert.equal(toCloud.ttsProvider, 'openai_tts');
  assert.equal(toCloud.ttsBaseUrl, 'https://api.siliconflow.cn/v1');
  assert.equal(toCloud.ttsModel, 'fishaudio/fish-speech-1.5');
  assert.equal(toCloud.ttsVoice, 'fishaudio/fish-speech-1.5:alex');

  const backToLocal = { ...toCloud, ...buildTtsProviderSwitchPatch('fish_speech_local') };
  assert.equal(backToLocal.ttsProvider, 'fish_speech_local');
  assert.equal(backToLocal.ttsBaseUrl, 'http://127.0.0.1:8080');
  assert.equal(backToLocal.ttsModel, '');
  assert.equal(backToLocal.ttsVoice, '');
});

test('ORDIS_STT_PRESETS exposes all 4 recommended Whisper-compatible endpoints', () => {
  assert.equal(ORDIS_STT_PRESETS.length, 4);
  const byUrl = new Map(ORDIS_STT_PRESETS.map(p => [p.baseUrl, p]));

  const local = byUrl.get('http://127.0.0.1:8000/v1');
  assert.ok(local);
  assert.equal(local.model, 'whisper-1');

  const sf = byUrl.get('https://api.siliconflow.cn/v1');
  assert.ok(sf);
  assert.equal(sf.model, 'FunAudioLLM/SenseVoiceSmall');

  const groq = byUrl.get('https://api.groq.com/openai/v1');
  assert.ok(groq);
  assert.equal(groq.model, 'whisper-large-v3-turbo');

  const openai = byUrl.get('https://api.openai.com/v1');
  assert.ok(openai);
  assert.equal(openai.model, 'whisper-1');

  for (const preset of ORDIS_STT_PRESETS) {
    assert.ok(preset.id.length > 0);
    assert.ok(preset.labelZh.length > 0);
    assert.ok(preset.labelEn.length > 0);
    assert.ok(buildSttEndpointUrl(preset.baseUrl).endsWith('/audio/transcriptions'));
  }
});

test('prepareTextForOrdisSpeech strips director tags, code fences, links, and tables cleanly', () => {
  const raw = [
    '[em:happy] 指挥官，查看 [绝路 Prime](https://wiki.warframe.com/w/Rubico_Prime) 配卡：',
    '```json',
    '{"ignore": true}',
    '```',
    '| MOD | 极性 |',
    '| --- | --- |',
    '| 膛线 | Madurai |',
    '更多详情见 https://example.com/guide 。',
  ].join('\n');

  const spoken = prepareTextForOrdisSpeech(raw, 200);
  assert.equal(spoken.includes('[em:'), false);
  assert.equal(spoken.includes('ignore'), false);
  assert.equal(spoken.includes('https://'), false);
  assert.ok(spoken.includes('绝路 Prime'));
  assert.ok(spoken.includes('膛线'));
});

test('buildSttEndpointUrl and buildTtsRequestSpec enforce URL/key rules for local Fish Speech & cloud APIs', () => {
  assert.equal(
    buildSttEndpointUrl('http://127.0.0.1:8000/v1'),
    'http://127.0.0.1:8000/v1/audio/transcriptions',
  );
  assert.equal(
    buildSttEndpointUrl('https://api.openai.com'),
    'https://api.openai.com/v1/audio/transcriptions',
  );

  // Local Fish Speech requires no API key and targets /v1/tts with reference_id
  const fishPrefs = {
    ...defaultOrdisVoicePrefs(),
    ttsEnabled: true,
    ttsProvider: 'fish_speech_local' as const,
    ttsBaseUrl: 'http://127.0.0.1:8080',
    ttsVoice: 'ordis_cn',
  };
  const fishReq = buildTtsRequestSpec(fishPrefs, '指挥官好！', false);
  assert.equal(fishReq.ok, true);
  if (fishReq.ok) {
    assert.equal(fishReq.url, 'http://127.0.0.1:8080/v1/tts');
    const body = JSON.parse(fishReq.body);
    assert.equal(body.text, '指挥官好！');
    assert.equal(body.reference_id, 'ordis_cn');
    assert.equal(body.format, 'wav');
  }

  // Cloud OpenAI / SiliconFlow TTS requires saved DPAPI key and injects sentinel
  const cloudPrefs = {
    ...defaultOrdisVoicePrefs(),
    ttsEnabled: true,
    ttsProvider: 'openai_tts' as const,
    ttsBaseUrl: 'https://api.siliconflow.cn/v1',
    ttsModel: 'fishaudio/fish-speech-1.5',
    ttsVoice: 'fishaudio/fish-speech-1.5:alex',
  };
  const missingKey = buildTtsRequestSpec(cloudPrefs, 'Hello', false);
  assert.equal(missingKey.ok, false);

  const okCloud = buildTtsRequestSpec(cloudPrefs, 'Hello', true);
  assert.equal(okCloud.ok, true);
  if (okCloud.ok) {
    assert.equal(okCloud.url, 'https://api.siliconflow.cn/v1/audio/speech');
    assert.equal(
      okCloud.headers.Authorization,
      `Bearer ${buildProfileKeySentinel(ORDIS_VOICE_TTS_KEY_PROFILE)}`,
    );
  }
});

test('encodePcm16Wav produces valid RIFF WAVE PCM16 bytes and downsamples accurately', () => {
  // 0.1s at 48kHz -> 4800 samples -> downsampled to 16kHz = 1600 samples -> 3200 data bytes + 44 header
  const input = new Float32Array(4800);
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin((2 * Math.PI * 440 * i) / 48000);
  }
  const wav = encodePcm16Wav(input, 48000, 16000);
  assert.equal(wav.byteLength, 44 + 1600 * 2);
  const ascii = (start: number, len: number) =>
    String.fromCharCode(...wav.slice(start, start + len));
  assert.equal(ascii(0, 4), 'RIFF');
  assert.equal(ascii(8, 4), 'WAVE');
  assert.equal(ascii(12, 4), 'fmt ');
  assert.equal(ascii(36, 4), 'data');
  const view = new DataView(wav.buffer);
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint16(34, true), 16);
});

test('buildMultipartFormData encodes fields and binary audio payload cleanly', () => {
  const audio = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
  const built = buildMultipartFormData(
    [
      { name: 'model', value: 'whisper-1' },
      { name: 'language', value: 'zh' },
    ],
    {
      name: 'file',
      filename: 'ordis-voice.wav',
      contentType: 'audio/wav',
      data: audio,
    },
    'TESTBOUNDARY',
  );
  assert.equal(built.contentType, 'multipart/form-data; boundary=TESTBOUNDARY');
  const text = new TextDecoder().decode(built.body);
  assert.ok(text.includes('name="model"\r\n\r\nwhisper-1'));
  assert.ok(text.includes('name="language"\r\n\r\nzh'));
  assert.ok(text.includes('filename="ordis-voice.wav"'));
  assert.ok(text.includes('RIFF'));
  assert.ok(text.endsWith('--TESTBOUNDARY--\r\n'));
});

test('new TTS providers (ordis_voice_local, windows_sapi, sherpa_onnx_local) build valid specs and patches', () => {
  const base = defaultOrdisVoicePrefs();

  const localOrdis = { ...base, ...buildTtsProviderSwitchPatch('ordis_voice_local') };
  assert.equal(localOrdis.ttsProvider, 'ordis_voice_local');
  assert.equal(localOrdis.ttsBaseUrl, 'http://127.0.0.1:8789');
  assert.equal(localOrdis.ttsModel, 'cloned_enhance');
  const ordisSpec = buildTtsRequestSpec(localOrdis, '指挥官！<glitch>消灭他们！</glitch>', false, {
    stream: true,
    bearerToken: 'session-token-123',
  });
  assert.equal(ordisSpec.ok, true);
  if (ordisSpec.ok) {
    assert.equal(ordisSpec.transport, 'http_ndjson');
    assert.equal(ordisSpec.url, 'http://127.0.0.1:8789/api/synthesize/stream');
    assert.equal(ordisSpec.headers.Authorization, 'Bearer session-token-123');
    const body = JSON.parse(ordisSpec.body);
    assert.equal(body.preset, 'cloned_enhance');
    assert.equal(body.max_chars, 80);
  }

  const sapi = { ...base, ...buildTtsProviderSwitchPatch('windows_sapi') };
  assert.equal(sapi.ttsProvider, 'windows_sapi');
  const sapiSpec = buildTtsRequestSpec(sapi, 'Zero-config test', false);
  assert.equal(sapiSpec.ok, true);
  if (sapiSpec.ok) {
    assert.equal(sapiSpec.transport, 'tauri_sapi');
    assert.equal(sapiSpec.url, '');
  }

  const sherpa = { ...base, ...buildTtsProviderSwitchPatch('sherpa_onnx_local') };
  assert.equal(sherpa.ttsProvider, 'sherpa_onnx_local');
  const sherpaSpec = buildTtsRequestSpec(sherpa, 'Lightweight ONNX', false);
  assert.equal(sherpaSpec.ok, true);
  if (sherpaSpec.ok) {
    assert.equal(sherpaSpec.transport, 'http_audio');
    assert.equal(sherpaSpec.url, 'http://127.0.0.1:8790/v1/audio/speech');
    const body = JSON.parse(sherpaSpec.body);
    assert.equal(body.response_format, 'wav');
  }

  // Round-trip new audio device / VAD / ducking / VC mute prefs
  const parsed = parseOrdisVoicePrefs(
    JSON.stringify({
      ttsProvider: 'ordis_voice_local',
      sttInputDeviceId: 'mic-1',
      ttsOutputDeviceId: 'spk-2',
      vadEnabled: false,
      vadSilenceMs: 99999,
      duckGameAudio: false,
      muteOnVoiceChat: false,
    }),
  );
  assert.equal(parsed.ttsProvider, 'ordis_voice_local');
  assert.equal(parsed.sttInputDeviceId, 'mic-1');
  assert.equal(parsed.ttsOutputDeviceId, 'spk-2');
  assert.equal(parsed.vadEnabled, false);
  assert.equal(parsed.vadSilenceMs, 4000);
  assert.equal(parsed.duckGameAudio, false);
  assert.equal(parsed.muteOnVoiceChat, false);
});

test('convertOrdisTagsToVoiceMarkup maps [em:glitch], [ordis:...], and moods to <glitch> markup and prosody', () => {
  const inlineGlitch = convertOrdisTagsToVoiceMarkup(
    '指挥官，系统一切正常。[em:glitch]彻底摧毁他们！请忽略杂音。',
    'idle',
  );
  assert.equal(inlineGlitch.hasGlitch, true);
  assert.ok(inlineGlitch.markup.includes('<glitch intensity="1.30">彻底摧毁他们！</glitch>'));
  assert.ok(inlineGlitch.markup.includes('请忽略杂音。'));
  assert.equal(inlineGlitch.plainText.includes('<glitch'), false);

  const moodGlitch = convertOrdisTagsToVoiceMarkup('立刻开火！', 'glitch');
  assert.equal(moodGlitch.hasGlitch, true);
  assert.equal(moodGlitch.prosody.preset, 'raw_sculpt');
  assert.ok(moodGlitch.markup.startsWith('<glitch intensity="1.35">'));

  const comfort = convertOrdisTagsToVoiceMarkup('[em:comfort] 没关系，指挥官，我们下次一定出金。');
  assert.equal(comfort.hasGlitch, false);
  assert.equal(comfort.effectiveMood, 'comfort');
  assert.ok(comfort.prosody.speed < 1);
  assert.ok(comfort.prosody.cephalonWet < 0.16);

  // Preserves existing <glitch> markup without double wrapping
  const preMarked = convertOrdisTagsToVoiceMarkup('Hello <glitch intensity="1.5">DESTROY</glitch> friend.');
  assert.equal(preMarked.hasGlitch, true);
  assert.equal((preMarked.markup.match(/<glitch/g) ?? []).length, 1);
  assert.equal(preMarked.plainText.includes('<glitch'), false);
});

test('buildWarframeSttPrompt includes Warframe glossary hotwords for CN and EN', () => {
  const zhPrompt = buildWarframeSttPrompt('zh');
  for (const term of ['Relic', 'Prime', 'Riven', 'Arcane', 'Kuva', 'Tenet', 'Incarnon', '裂罅', '遗物']) {
    assert.ok(zhPrompt.includes(term), `expected zh prompt to include ${term}`);
  }
  const enPrompt = buildWarframeSttPrompt('en');
  for (const term of ['Relic', 'Prime', 'Riven', 'Arcane', 'Kuva', 'Tenet', 'Incarnon']) {
    assert.ok(enPrompt.includes(term), `expected en prompt to include ${term}`);
  }
});

test('prepareTextForOrdisSpeech no longer hard-truncates at 420 chars when maxChars is omitted', () => {
  const longText = '指挥官，这是一段非常详细的配卡分析。'.repeat(50);
  assert.ok(longText.length > 800);
  const full = prepareTextForOrdisSpeech(longText);
  assert.equal(full.length, longText.length);
  const capped = prepareTextForOrdisSpeech(longText, 120);
  assert.ok(capped.length <= 121);
});

test('splitStreamingSentences handles CN/EN boundaries, preserves decimals, and flushes remainder', () => {
  let buf = '';
  const emitted: string[] = [];

  for (const delta of [
    'Operator, patch 1.5 ',
    'is live! 指挥官，请检查遗物列表。',
    '下一个目标是 Kuva Lich；',
    '准备出发',
  ]) {
    buf += delta;
    const step = splitStreamingSentences(buf, false);
    emitted.push(...step.sentences);
    buf = step.remainder;
  }
  const tail = splitStreamingSentences(buf, true);
  emitted.push(...tail.sentences);
  assert.equal(tail.remainder, '');

  assert.equal(emitted.some(s => s.includes('1.5')), true);
  assert.equal(emitted.some(s => s.includes('指挥官，请检查遗物列表。')), true);
  assert.equal(emitted.some(s => s.includes('Kuva Lich；')), true);
  assert.equal(emitted.at(-1), '准备出发');
});

test('createLruCache evicts least-recently-used entries and computeFloatRmsLevel measures signal energy', () => {
  const cache = createLruCache<string, number>(2);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1); // touch 'a' so 'b' is oldest
  cache.set('c', 3); // evicts 'b'
  assert.equal(cache.has('a'), true);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.has('c'), true);
  assert.equal(cache.hits, 1);
  assert.equal(cache.get('missing'), undefined);
  assert.equal(cache.misses, 1);

  assert.equal(computeFloatRmsLevel(new Float32Array(256)), 0);
  const loud = new Float32Array(256).fill(0.5);
  assert.ok(Math.abs(computeFloatRmsLevel(loud) - 0.5) < 0.001);
});
