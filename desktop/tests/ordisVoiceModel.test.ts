import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDIS_VOICE_TTS_KEY_PROFILE,
  buildMultipartFormData,
  buildSttEndpointUrl,
  buildTtsRequestSpec,
  defaultOrdisVoicePrefs,
  encodePcm16Wav,
  parseOrdisVoicePrefs,
  prepareTextForOrdisSpeech,
  serializeOrdisVoicePrefs,
} from '../src/ordisVoiceModel.ts';
import { buildProfileKeySentinel } from '../src/assistantConfigModel.ts';

test('parseOrdisVoicePrefs clamps bounds, preserves defaults, and survives malformed JSON', () => {
  const def = defaultOrdisVoicePrefs();
  assert.equal(def.sttEnabled, true);
  assert.equal(def.ttsEnabled, false);

  const corrupted = parseOrdisVoicePrefs('{bad-json');
  assert.deepEqual(corrupted, def);

  const clamped = parseOrdisVoicePrefs(
    JSON.stringify({
      sttProvider: 'whisper_api',
      ttsEnabled: true,
      ttsProvider: 'fish_speech_local',
      ttsRate: 9.5,
      ttsVolume: 0.01,
      ttsCephalonFilter: false,
    }),
  );
  assert.equal(clamped.sttProvider, 'whisper_api');
  assert.equal(clamped.ttsEnabled, true);
  assert.equal(clamped.ttsProvider, 'fish_speech_local');
  assert.equal(clamped.ttsRate, 1.6);
  assert.equal(clamped.ttsVolume, 0.1);
  assert.equal(clamped.ttsCephalonFilter, false);

  const rt = parseOrdisVoicePrefs(serializeOrdisVoicePrefs(clamped));
  assert.deepEqual(rt, clamped);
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
