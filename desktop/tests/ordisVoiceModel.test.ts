import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DAFEIYU_WAKE_PHRASES,
  DAKLO_WAKE_PHRASES,
  GEMINI_API_DEFAULT_BASE_URL,
  GEMINI_STT_DEFAULT_MODEL,
  GEMINI_TTS_DEFAULT_MODEL,
  GEMINI_TTS_DEFAULT_VOICE,
  ORDIS_STT_PRESETS,
  ORDIS_VOICE_GOOGLE_KEY_PROFILE,
  ORDIS_VOICE_STT_KEY_PROFILE,
  ORDIS_VOICE_TTS_KEY_PROFILE,
  DEFAULT_ORDIS_WAKE_PHRASES,
  WARFRAME_STT_CUSTOM_VOCABULARY,
  analyzeVoiceFrameFeatures,
  appendRecentTtsUtterance,
  buildGeminiInteractionsUrl,
  buildGeminiModelsProbeUrl,
  buildGeminiTranscribeRequestSpec,
  buildMultipartFormData,
  buildSttEndpointUrl,
  buildSttProviderSwitchPatch,
  buildTtsProviderSwitchPatch,
  buildTtsRequestSpec,
  buildWarframeSttPrompt,
  computeFloatRmsLevel,
  convertOrdisTagsToVoiceMarkup,
  createLruCache,
  defaultOrdisVoicePrefs,
  detectParalinguisticCue,
  encodePcm16Wav,
  extractGeminiInteractionAudioBase64,
  extractGeminiInteractionText,
  isLikelyOrdisSelfEcho,
  isOfficialGoogleGeminiHost,
  markRecentTtsUtteranceEnded,
  matchesOrdisWakePhrase,
  parseOrdisVoicePrefs,
  prepareTextForOrdisSpeech,
  resolveCompanionVoiceDspPreset,
  resolveCompanionWakePhrases,
  resolveGeminiSpeechStyle,
  resolveGeminiVoiceKeyProfile,
  resolveOrdisMoodProsody,
  serializeOrdisVoicePrefs,
  splitGlitchSpeechSegments,
  splitStreamingSentences,
} from '../src/ordisVoiceModel.ts';
import { buildProfileKeySentinel } from '../src/assistantConfigModel.ts';

test('parseOrdisVoicePrefs clamps bounds, preserves defaults, and survives malformed JSON', () => {
  const def = defaultOrdisVoicePrefs();
  assert.equal(def.sttEnabled, true);
  assert.equal(def.sttProvider, 'browser');
  assert.equal(def.ttsEnabled, false);
  assert.equal(def.ttsProvider, 'windows_sapi');
  assert.equal(def.ttsBaseUrl, '');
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
  assert.equal(migratedSystem.ttsProvider, 'windows_sapi');
  assert.equal(migratedSystem.ttsBaseUrl, '');
  assert.equal(migratedSystem.ttsVoice, '');

  const migratedInvalid = parseOrdisVoicePrefs(
    JSON.stringify({
      ttsProvider: 'legacy_edge',
      ttsBaseUrl: '   ',
      ttsVoice: 'Some OS Voice',
    }),
  );
  assert.equal(migratedInvalid.ttsProvider, 'windows_sapi');
  assert.equal(migratedInvalid.ttsBaseUrl, '');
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
  assert.equal(sherpa.ttsBaseUrl, '');
  const sherpaOfflineSpec = buildTtsRequestSpec(sherpa, 'Lightweight ONNX', false);
  assert.equal(sherpaOfflineSpec.ok, true);
  if (sherpaOfflineSpec.ok) {
    assert.equal(sherpaOfflineSpec.transport, 'tauri_sherpa');
    assert.equal(sherpaOfflineSpec.url, '');
    const body = JSON.parse(sherpaOfflineSpec.body);
    assert.equal(body.text, 'Lightweight ONNX');
  }

  const sherpaHttpSpec = buildTtsRequestSpec(
    { ...sherpa, ttsBaseUrl: 'http://127.0.0.1:8790/v1' },
    'Lightweight ONNX',
    false,
  );
  assert.equal(sherpaHttpSpec.ok, true);
  if (sherpaHttpSpec.ok) {
    assert.equal(sherpaHttpSpec.transport, 'http_audio');
    assert.equal(sherpaHttpSpec.url, 'http://127.0.0.1:8790/v1/audio/speech');
    const body = JSON.parse(sherpaHttpSpec.body);
    assert.equal(body.response_format, 'wav');
  }

  const sherpaStt = { ...base, ...buildSttProviderSwitchPatch('sherpa_onnx_local') };
  assert.equal(sherpaStt.sttProvider, 'sherpa_onnx_local');
  assert.equal(sherpaStt.sttBaseUrl, '');
  const parsedSherpaStt = parseOrdisVoicePrefs(
    JSON.stringify({ sttProvider: 'sherpa_onnx_local', ttsProvider: 'sherpa_onnx_local' }),
  );
  assert.equal(parsedSherpaStt.sttProvider, 'sherpa_onnx_local');
  assert.equal(parsedSherpaStt.sttBaseUrl, '');
  assert.equal(parsedSherpaStt.ttsProvider, 'sherpa_onnx_local');
  assert.equal(parsedSherpaStt.ttsBaseUrl, '');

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

test('DEFAULT_ORDIS_WAKE_PHRASES requires compound wake phrases and ignores bare third-person Ordis mentions', () => {
  assert.deepEqual(DEFAULT_ORDIS_WAKE_PHRASES, [
    'hey ordis',
    'ok ordis',
    'hi ordis',
    '你好奥迪斯',
    '嗨奥迪斯',
    '嘿奥迪斯',
    '呼叫奥迪斯',
  ]);

  assert.deepEqual(matchesOrdisWakePhrase('Hey Ordis, check Wisp Prime'), {
    matched: true,
    strippedPrompt: 'check Wisp Prime',
  });
  assert.deepEqual(matchesOrdisWakePhrase('OK Ordis! Open foundry'), {
    matched: true,
    strippedPrompt: 'Open foundry',
  });
  assert.deepEqual(matchesOrdisWakePhrase('你好，奥迪斯，帮我看看毒妈配卡'), {
    matched: true,
    strippedPrompt: '帮我看看毒妈配卡',
  });
  assert.deepEqual(matchesOrdisWakePhrase('呼叫奥迪斯：现在地球是白天吗'), {
    matched: true,
    strippedPrompt: '现在地球是白天吗',
  });

  assert.deepEqual(matchesOrdisWakePhrase('Ordis kept all Orbiter systems ready.'), {
    matched: false,
    strippedPrompt: '',
  });
  assert.deepEqual(matchesOrdisWakePhrase('奥迪斯已经替您清点好货舱了。'), {
    matched: false,
    strippedPrompt: '',
  });
});

test('isLikelyOrdisSelfEcho suppresses Ordis speaker bleed while extracting novel user barge-in commands', () => {
  let ring = appendRecentTtsUtterance(
    [],
    'Operator, Ordis is scanning Void Fissure telemetry on Mars.',
    1000,
  );
  assert.equal(ring.length, 1);
  assert.equal(ring[0].endedAtMs, null);

  // Speaker bleed of Ordis's own active speech is flagged as echo
  const bleedEn = isLikelyOrdisSelfEcho({
    transcript: 'Ordis is scanning Void Fissure',
    recentUtterances: ring,
    activeSpeaking: true,
    systemOutputPeak: 0.35,
    nowMs: 1800,
  });
  assert.equal(bleedEn.isEcho, true);
  assert.ok(bleedEn.similarity >= 0.9);
  assert.equal(bleedEn.novelCommandText, '');

  // Genuine user barge-in with wake phrase + novel command passes through
  const bargeEn = isLikelyOrdisSelfEcho({
    transcript: 'Hey Ordis, open the foundry right now',
    recentUtterances: ring,
    activeSpeaking: true,
    systemOutputPeak: 0.35,
    nowMs: 1900,
  });
  assert.equal(bargeEn.isEcho, false);
  assert.equal(bargeEn.novelCommandText, 'open the foundry right now');

  // Chinese vocative bleed vs Chinese wake barge-in
  let zhRing = appendRecentTtsUtterance(
    [],
    '你好指挥官，奥迪斯，正在为您扫描火星虚空裂缝数据。',
    2000,
  );
  const bleedZh = isLikelyOrdisSelfEcho({
    transcript: '奥迪斯，正在为您扫描火星虚空裂缝',
    recentUtterances: zhRing,
    activeSpeaking: true,
    nowMs: 2600,
  });
  assert.equal(bleedZh.isEcho, true);
  assert.equal(bleedZh.novelCommandText, '');

  const bargeZh = isLikelyOrdisSelfEcho({
    transcript: '你好奥迪斯，帮我查一下毒妈配卡',
    recentUtterances: zhRing,
    activeSpeaking: true,
    nowMs: 2700,
  });
  assert.equal(bargeZh.isEcho, false);
  assert.equal(bargeZh.novelCommandText, '帮我查一下毒妈配卡');

  // Post-playback echo window expires cleanly after echoWindowMs
  zhRing = markRecentTtsUtteranceEnded(zhRing, 3000);
  assert.equal(zhRing[0].endedAtMs, 3000);
  const withinTail = isLikelyOrdisSelfEcho({
    transcript: '正在为您扫描火星虚空裂缝',
    recentUtterances: zhRing,
    activeSpeaking: false,
    nowMs: 5000,
  });
  assert.equal(withinTail.isEcho, true);

  const expired = isLikelyOrdisSelfEcho({
    transcript: '正在为您扫描火星虚空裂缝',
    recentUtterances: zhRing,
    activeSpeaking: false,
    nowMs: 11000,
  });
  assert.equal(expired.isEcho, false);
  assert.equal(expired.similarity, 0);
});

test('analyzeVoiceFrameFeatures accepts human speech band and rejects DC offset, 50Hz hum, and desk clicks', () => {
  // 220 Hz voiced speech tone at 48 kHz
  const voiced = new Float32Array(2048);
  for (let i = 0; i < voiced.length; i += 1) {
    voiced[i] = 0.12 * Math.sin((2 * Math.PI * 220 * i) / 48000);
  }
  const speechFeat = analyzeVoiceFrameFeatures(voiced, 48000);
  assert.equal(speechFeat.isSpeechLike, true);
  assert.ok(speechFeat.rms >= 0.08);
  assert.ok(speechFeat.zcr >= 0.01 && speechFeat.zcr <= 0.38);

  // Steady DC hum
  const dcHum = new Float32Array(2048).fill(0.18);
  const dcFeat = analyzeVoiceFrameFeatures(dcHum, 48000);
  assert.equal(dcFeat.isSpeechLike, false);
  assert.equal(dcFeat.zcr, 0);

  // 50 Hz mains hum
  const mainsHum = new Float32Array(2048);
  for (let i = 0; i < mainsHum.length; i += 1) {
    mainsHum[i] = 0.08 * Math.sin((2 * Math.PI * 50 * i) / 48000);
  }
  const mainsFeat = analyzeVoiceFrameFeatures(mainsHum, 48000);
  assert.equal(mainsFeat.isSpeechLike, false);

  // Sharp transient desk tap / keycap click
  const deskClick = new Float32Array(2048);
  deskClick[100] = 0.95;
  deskClick[101] = -0.88;
  deskClick[102] = 0.62;
  deskClick[103] = -0.4;
  const clickFeat = analyzeVoiceFrameFeatures(deskClick, 48000);
  assert.equal(clickFeat.isSpeechLike, false);
  assert.ok(clickFeat.peak >= 0.9);
});

test('detectParalinguisticCue distinguishes sigh, laugh, and energetic projection', () => {
  const sighHistory = [
    { rms: 0.088, zcr: 0.16, durationMs: 100 },
    { rms: 0.076, zcr: 0.17, durationMs: 100 },
    { rms: 0.064, zcr: 0.15, durationMs: 100 },
    { rms: 0.052, zcr: 0.16, durationMs: 100 },
    { rms: 0.041, zcr: 0.14, durationMs: 100 },
    { rms: 0.031, zcr: 0.15, durationMs: 100 },
    { rms: 0.022, zcr: 0.13, durationMs: 100 },
  ];
  assert.equal(detectParalinguisticCue(sighHistory), 'sigh');

  const laughHistory = [
    { rms: 0.09, zcr: 0.06, durationMs: 60 },
    { rms: 0.012, zcr: 0.03, durationMs: 150 },
    { rms: 0.11, zcr: 0.07, durationMs: 60 },
    { rms: 0.014, zcr: 0.03, durationMs: 160 },
    { rms: 0.085, zcr: 0.06, durationMs: 60 },
  ];
  assert.equal(detectParalinguisticCue(laughHistory), 'laugh');

  const energeticHistory = [
    { rms: 0.24, zcr: 0.05, durationMs: 120 },
    { rms: 0.21, zcr: 0.06, durationMs: 120 },
    { rms: 0.26, zcr: 0.05, durationMs: 120 },
    { rms: 0.22, zcr: 0.06, durationMs: 120 },
  ];
  assert.equal(detectParalinguisticCue(energeticHistory), 'energetic');

  const calmSpeech = [
    { rms: 0.06, zcr: 0.04, durationMs: 150 },
    { rms: 0.07, zcr: 0.05, durationMs: 150 },
    { rms: 0.05, zcr: 0.04, durationMs: 150 },
  ];
  assert.equal(detectParalinguisticCue(calmSpeech), null);
});

test('voice DSP presets, mood prosody, markup, and wake phrases differentiate daklo and cephalon while keeping sentinel unchanged', () => {
  const sentinelDsp = resolveCompanionVoiceDspPreset();
  const explicitSentinelDsp = resolveCompanionVoiceDspPreset('sentinel');
  const dakloDsp = resolveCompanionVoiceDspPreset('daklo');
  const cephalonDsp = resolveCompanionVoiceDspPreset('cephalon');

  assert.deepEqual(sentinelDsp, explicitSentinelDsp);
  assert.equal(sentinelDsp.highpassHz, 235);
  assert.equal(sentinelDsp.presenceQ, 1.45);
  assert.ok(dakloDsp.highpassHz < sentinelDsp.highpassHz && sentinelDsp.highpassHz < cephalonDsp.highpassHz);
  assert.ok(dakloDsp.presenceQ < sentinelDsp.presenceQ && sentinelDsp.presenceQ < cephalonDsp.presenceQ);
  assert.ok(dakloDsp.wetGain < sentinelDsp.wetGain && sentinelDsp.wetGain < cephalonDsp.wetGain);
  assert.ok(dakloDsp.pitchScale < sentinelDsp.pitchScale && sentinelDsp.pitchScale < cephalonDsp.pitchScale);

  // Mood prosody keeps default sentinel identical and differentiates daklo vs cephalon
  assert.deepEqual(resolveOrdisMoodProsody('idle'), resolveOrdisMoodProsody('idle', 'sentinel'));
  assert.deepEqual(resolveOrdisMoodProsody('glitch'), resolveOrdisMoodProsody('glitch', 'sentinel'));

  const idleSentinel = resolveOrdisMoodProsody('idle', 'sentinel');
  const idleDaklo = resolveOrdisMoodProsody('idle', 'daklo');
  const idleCephalon = resolveOrdisMoodProsody('idle', 'cephalon');
  assert.ok(idleDaklo.pitch < idleSentinel.pitch && idleSentinel.pitch < idleCephalon.pitch);
  assert.ok(idleDaklo.speed < idleSentinel.speed && idleSentinel.speed < idleCephalon.speed);
  assert.ok(idleDaklo.cephalonWet < idleSentinel.cephalonWet && idleSentinel.cephalonWet < idleCephalon.cephalonWet);

  const glitchDaklo = resolveOrdisMoodProsody('glitch', 'daklo');
  const glitchCephalon = resolveOrdisMoodProsody('glitch', 'cephalon');
  assert.equal(glitchDaklo.preset, 'cloned_enhance');
  assert.equal(glitchCephalon.preset, 'raw_sculpt');
  assert.ok(glitchDaklo.glitchIntensity < glitchCephalon.glitchIntensity);

  const markupDaklo = convertOrdisTagsToVoiceMarkup('保持冷静！', 'glitch', 'daklo');
  const markupCephalon = convertOrdisTagsToVoiceMarkup('全功率扫描！', 'glitch', 'cephalon');
  assert.equal(markupDaklo.prosody.preset, 'cloned_enhance');
  assert.ok(markupCephalon.prosody.glitchIntensity > markupDaklo.prosody.glitchIntensity);
  assert.equal(splitGlitchSpeechSegments('正常。[em:glitch]警告！', 'idle', 'cephalon').length, 2);

  assert.equal(resolveCompanionWakePhrases('sentinel'), DEFAULT_ORDIS_WAKE_PHRASES);
  assert.equal(resolveCompanionWakePhrases('daklo'), DAKLO_WAKE_PHRASES);
  const dakloWake = matchesOrdisWakePhrase('达克洛，查一下今天的仲裁', resolveCompanionWakePhrases('daklo'));
  assert.equal(dakloWake.matched, true);
  assert.equal(dakloWake.strippedPrompt, '查一下今天的仲裁');
  const enDakloWake = matchesOrdisWakePhrase('Hey Daklo, check Baro', resolveCompanionWakePhrases('daklo'));
  assert.equal(enDakloWake.matched, true);
  assert.equal(enDakloWake.strippedPrompt, 'check Baro');

  const dafeiyuDsp = resolveCompanionVoiceDspPreset('dafeiyu');
  assert.ok(dafeiyuDsp.pitchScale > cephalonDsp.pitchScale);
  assert.ok(dafeiyuDsp.wetGain < dakloDsp.wetGain);
  const idleDaFeiYu = resolveOrdisMoodProsody('idle', 'dafeiyu');
  const glitchDaFeiYu = resolveOrdisMoodProsody('glitch', 'dafeiyu');
  assert.ok(idleDaFeiYu.pitch > idleSentinel.pitch);
  assert.ok(idleDaFeiYu.cephalonWet < idleDaklo.cephalonWet);
  assert.ok(glitchDaFeiYu.glitchIntensity < glitchDaklo.glitchIntensity);
  assert.equal(resolveCompanionWakePhrases('dafeiyu'), DAFEIYU_WAKE_PHRASES);
  const dafeiyuWake = matchesOrdisWakePhrase('大肥鱼，看看今天的遗物', resolveCompanionWakePhrases('dafeiyu'));
  assert.equal(dafeiyuWake.matched, true);
  assert.equal(dafeiyuWake.strippedPrompt, '看看今天的遗物');
});

test('Gemini 3.8 TTS and Gemini 3.5 Transcribe specs, key reuse, and response extractors work cleanly', () => {
  const base = defaultOrdisVoicePrefs();
  const geminiTts = { ...base, ...buildTtsProviderSwitchPatch('gemini_tts') };
  assert.equal(geminiTts.ttsProvider, 'gemini_tts');
  assert.equal(geminiTts.ttsBaseUrl, GEMINI_API_DEFAULT_BASE_URL);
  assert.equal(geminiTts.ttsModel, GEMINI_TTS_DEFAULT_MODEL);
  assert.equal(geminiTts.ttsVoice, GEMINI_TTS_DEFAULT_VOICE);

  const geminiStt = { ...base, ...buildSttProviderSwitchPatch('gemini_transcribe') };
  assert.equal(geminiStt.sttProvider, 'gemini_transcribe');
  assert.equal(geminiStt.sttBaseUrl, GEMINI_API_DEFAULT_BASE_URL);
  assert.equal(geminiStt.sttModel, GEMINI_STT_DEFAULT_MODEL);

  const rt = parseOrdisVoicePrefs(
    serializeOrdisVoicePrefs({
      ...geminiTts,
      ...buildSttProviderSwitchPatch('gemini_transcribe'),
      ttsEnabled: true,
    }),
  );
  assert.equal(rt.ttsProvider, 'gemini_tts');
  assert.equal(rt.sttProvider, 'gemini_transcribe');
  assert.equal(rt.ttsModel, GEMINI_TTS_DEFAULT_MODEL);
  assert.equal(rt.sttModel, GEMINI_STT_DEFAULT_MODEL);

  // Key profile reuse: dedicated key wins, google key reused only on official host
  assert.equal(isOfficialGoogleGeminiHost(GEMINI_API_DEFAULT_BASE_URL), true);
  assert.equal(isOfficialGoogleGeminiHost('https://proxy.example.com/v1beta'), false);
  assert.equal(
    resolveGeminiVoiceKeyProfile(
      GEMINI_API_DEFAULT_BASE_URL,
      [ORDIS_VOICE_GOOGLE_KEY_PROFILE],
      ORDIS_VOICE_TTS_KEY_PROFILE,
    ),
    ORDIS_VOICE_GOOGLE_KEY_PROFILE,
  );
  assert.equal(
    resolveGeminiVoiceKeyProfile(
      GEMINI_API_DEFAULT_BASE_URL,
      [ORDIS_VOICE_GOOGLE_KEY_PROFILE, ORDIS_VOICE_TTS_KEY_PROFILE],
      ORDIS_VOICE_TTS_KEY_PROFILE,
    ),
    ORDIS_VOICE_TTS_KEY_PROFILE,
  );
  assert.equal(
    resolveGeminiVoiceKeyProfile(
      'https://proxy.example.com/v1beta',
      [ORDIS_VOICE_GOOGLE_KEY_PROFILE],
      ORDIS_VOICE_STT_KEY_PROFILE,
    ),
    null,
  );

  // URL normalization
  assert.equal(
    buildGeminiInteractionsUrl('https://generativelanguage.googleapis.com/v1beta'),
    'https://generativelanguage.googleapis.com/v1beta/interactions',
  );
  assert.equal(
    buildGeminiModelsProbeUrl('https://generativelanguage.googleapis.com/v1beta/interactions'),
    'https://generativelanguage.googleapis.com/v1beta/models',
  );

  // Gemini TTS missing key fails cleanly
  const missingTtsKey = buildTtsRequestSpec(geminiTts, '指挥官好', false);
  assert.equal(missingTtsKey.ok, false);

  // Gemini TTS with reused google key + glitch style
  const okTts = buildTtsRequestSpec(geminiTts, '准备彻底粉碎一切', true, {
    keyProfileId: ORDIS_VOICE_GOOGLE_KEY_PROFILE,
    mood: 'glitch',
    glitchVoice: true,
  });
  assert.equal(okTts.ok, true);
  if (okTts.ok) {
    assert.equal(okTts.transport, 'http_gemini_json');
    assert.equal(okTts.url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(
      okTts.headers['x-goog-api-key'],
      buildProfileKeySentinel(ORDIS_VOICE_GOOGLE_KEY_PROFILE),
    );
    assert.equal(okTts.headers.Authorization, undefined);
    const body = JSON.parse(okTts.body) as {
      model: string;
      input: Array<{ content: Array<{ text: string; annotations: Array<{ type: string; style: string }> }> }>;
      response_format: { type: string; mime_type: string };
      generation_config: { speech_config: Array<{ voice: string }> };
    };
    assert.equal(body.model, 'gemini-3.8-flash-tts');
    assert.equal(body.input[0].content[0].text, '准备彻底粉碎一切');
    assert.equal(body.input[0].content[0].annotations[0].type, 'speech_metadata');
    assert.equal(
      body.input[0].content[0].annotations[0].style,
      resolveGeminiSpeechStyle('glitch', true, geminiTts.ttsRate),
    );
    assert.equal(body.response_format.type, 'audio');
    assert.equal(body.response_format.mime_type, 'audio/wav');
    assert.equal(body.generation_config.speech_config[0].voice, 'Kore');
  }

  // Gemini audio extractor handles standard Interactions steps[] and output_audio fallback
  assert.equal(
    extractGeminiInteractionAudioBase64({
      steps: [
        { type: 'user_input', content: [{ type: 'text', text: 'hi' }] },
        {
          type: 'model_output',
          content: [{ type: 'audio', mime_type: 'audio/wav', data: 'UklGRg==' }],
        },
      ],
    }),
    'UklGRg==',
  );
  assert.equal(
    extractGeminiInteractionAudioBase64({ output_audio: { data: 'QUJDRA==' } }),
    'QUJDRA==',
  );

  // Gemini Transcribe request spec + text extraction
  const missingSttKey = buildGeminiTranscribeRequestSpec(geminiStt, 'UklGRg==', {
    keyProfileId: null,
  });
  assert.equal(missingSttKey.ok, false);

  const zhStt = buildGeminiTranscribeRequestSpec(
    { ...geminiStt, sttLang: 'zh-CN' },
    'UklGRg==',
    { keyProfileId: ORDIS_VOICE_GOOGLE_KEY_PROFILE },
  );
  assert.equal(zhStt.ok, true);
  if (zhStt.ok) {
    assert.equal(zhStt.url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    assert.equal(
      zhStt.headers['x-goog-api-key'],
      buildProfileKeySentinel(ORDIS_VOICE_GOOGLE_KEY_PROFILE),
    );
    const body = JSON.parse(zhStt.body) as {
      model: string;
      input: Array<{ type: string; data: string; mime_type: string }>;
      generation_config: {
        transcription_config: {
          mode: string;
          language_codes: string[];
          custom_vocabulary: string[];
        };
      };
    };
    assert.equal(body.model, 'gemini-3.5-transcribe');
    assert.equal(body.input[0].type, 'audio');
    assert.equal(body.input[0].mime_type, 'audio/wav');
    assert.equal(body.input[0].data, 'UklGRg==');
    assert.equal(body.generation_config.transcription_config.mode, 'smart');
    assert.deepEqual(body.generation_config.transcription_config.language_codes, ['cmn-Hans-CN']);
    assert.equal(
      body.generation_config.transcription_config.custom_vocabulary.length,
      WARFRAME_STT_CUSTOM_VOCABULARY.length,
    );
    assert.ok(body.generation_config.transcription_config.custom_vocabulary.includes('裂罅'));
  }

  const autoStt = buildGeminiTranscribeRequestSpec(
    { ...geminiStt, sttLang: 'auto' },
    'UklGRg==',
    { keyProfileId: ORDIS_VOICE_STT_KEY_PROFILE },
  );
  assert.equal(autoStt.ok, true);
  if (autoStt.ok) {
    const body = JSON.parse(autoStt.body) as {
      generation_config: { transcription_config: { language_codes: string[] } };
    };
    assert.deepEqual(body.generation_config.transcription_config.language_codes, []);
  }

  assert.equal(
    extractGeminiInteractionText({
      steps: [
        {
          type: 'model_output',
          content: [{ type: 'text', text: '帮我查一下 Wisp Prime 紫卡行情' }],
        },
      ],
    }),
    '帮我查一下 Wisp Prime 紫卡行情',
  );
  assert.equal(
    extractGeminiInteractionText({ output_text: 'Check Axi relics' }),
    'Check Axi relics',
  );
});

test('ORDIS-35: local and loopback voice providers never attach cloud voice_tts or voice_stt DPAPI sentinels', () => {
  const base = defaultOrdisVoicePrefs();

  const fishReq = buildTtsRequestSpec(
    {
      ...base,
      ttsEnabled: true,
      ttsProvider: 'fish_speech_local',
      ttsBaseUrl: 'http://127.0.0.1:8080',
    },
    'Local fish speech test',
    true,
  );
  assert.equal(fishReq.ok, true);
  if (fishReq.ok) {
    assert.equal(fishReq.headers.Authorization, undefined);
  }

  const sherpaReq = buildTtsRequestSpec(
    {
      ...base,
      ttsEnabled: true,
      ttsProvider: 'sherpa_onnx_local',
      ttsBaseUrl: 'http://127.0.0.1:8790/v1',
    },
    'Local sherpa HTTP test',
    true,
  );
  assert.equal(sherpaReq.ok, true);
  if (sherpaReq.ok) {
    assert.equal(sherpaReq.headers.Authorization, undefined);
  }

  const ordisNoTokenReq = buildTtsRequestSpec(
    {
      ...base,
      ttsEnabled: true,
      ttsProvider: 'ordis_voice_local',
      ttsBaseUrl: 'http://127.0.0.1:8789',
    },
    'Local Ordis sidecar test',
    true,
  );
  assert.equal(ordisNoTokenReq.ok, true);
  if (ordisNoTokenReq.ok) {
    assert.equal(ordisNoTokenReq.headers.Authorization, undefined);
  }

  const ordisWithTokenReq = buildTtsRequestSpec(
    {
      ...base,
      ttsEnabled: true,
      ttsProvider: 'ordis_voice_local',
      ttsBaseUrl: 'http://127.0.0.1:8789',
    },
    'Local Ordis sidecar with token',
    true,
    { bearerToken: 'sidecar-ephemeral-token' },
  );
  assert.equal(ordisWithTokenReq.ok, true);
  if (ordisWithTokenReq.ok) {
    assert.equal(ordisWithTokenReq.headers.Authorization, 'Bearer sidecar-ephemeral-token');
  }

  const loopbackOpenAiReq = buildTtsRequestSpec(
    {
      ...base,
      ttsEnabled: true,
      ttsProvider: 'openai_tts',
      ttsBaseUrl: 'http://127.0.0.1:8880/v1',
    },
    'Loopback OpenAI-compatible TTS',
    true,
  );
  assert.equal(loopbackOpenAiReq.ok, true);
  if (loopbackOpenAiReq.ok) {
    assert.equal(loopbackOpenAiReq.headers.Authorization, undefined);
  }

  const loopbackGeminiTts = buildTtsRequestSpec(
    {
      ...base,
      ttsEnabled: true,
      ttsProvider: 'gemini_tts',
      ttsBaseUrl: 'http://127.0.0.1:9000',
    },
    'Loopback Gemini proxy',
    true,
    { keyProfileId: ORDIS_VOICE_TTS_KEY_PROFILE },
  );
  assert.equal(loopbackGeminiTts.ok, true);
  if (loopbackGeminiTts.ok) {
    assert.equal(loopbackGeminiTts.headers['x-goog-api-key'], undefined);
  }

  const loopbackGeminiStt = buildGeminiTranscribeRequestSpec(
    {
      ...base,
      sttProvider: 'gemini_transcribe',
      sttBaseUrl: 'http://127.0.0.1:9000',
    },
    'UklGRg==',
    { keyProfileId: ORDIS_VOICE_STT_KEY_PROFILE },
  );
  assert.equal(loopbackGeminiStt.ok, true);
  if (loopbackGeminiStt.ok) {
    assert.equal(loopbackGeminiStt.headers['x-goog-api-key'], undefined);
  }
});
