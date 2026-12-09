import assert from 'node:assert/strict';
import test from 'node:test';

const g = globalThis as Record<string, unknown>;
g.isTauri = true;
g.window = g;

let invokeHandler: (cmd: string, args: unknown) => Promise<unknown> = async () => ({});
const nativeListeners = new Map<string, Array<(ev: { payload: unknown }) => void>>();

g.__TAURI_INTERNALS__ = {
  invoke: async (cmd: string, args?: unknown) => {
    if (cmd === 'plugin:event|listen') {
      const a = args as { event: string; handler: number };
      const list = nativeListeners.get(a.event) ?? [];
      const cb = (g.__TAURI_CBS__ as Map<number, (ev: { payload: unknown }) => void>).get(a.handler);
      if (cb) list.push(cb);
      nativeListeners.set(a.event, list);
      return a.handler;
    }
    if (cmd === 'plugin:event|emit') {
      return null;
    }
    if (cmd === 'assistant_list_env_key_profiles') return [];
    if (cmd === 'audio_session_vc_active') return false;
    if (cmd === 'assistant_http_cancel') return true;
    return invokeHandler(cmd, args);
  },
  unregisterCallback: () => {},
  transformCallback: (cb: (ev: { payload: unknown }) => void) => {
    const map = (g.__TAURI_CBS__ as Map<number, (ev: { payload: unknown }) => void>) ?? new Map();
    g.__TAURI_CBS__ = map;
    const id = map.size + 1;
    map.set(id, cb);
    return id;
  },
};

const store = new Map<string, string>();
g.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => {
    store.set(k, v);
  },
  removeItem: (k: string) => {
    store.delete(k);
  },
  clear: () => {
    store.clear();
  },
};

const windowListeners = new Map<string, Array<(ev: Event) => void>>();
g.addEventListener = (type: string, fn: (ev: Event) => void) => {
  const list = windowListeners.get(type) ?? [];
  list.push(fn);
  windowListeners.set(type, list);
};
g.removeEventListener = (type: string, fn: (ev: Event) => void) => {
  const list = windowListeners.get(type);
  if (!list) return;
  windowListeners.set(
    type,
    list.filter(item => item !== fn),
  );
};
g.dispatchEvent = (ev: Event) => {
  for (const fn of windowListeners.get(ev.type) ?? []) fn(ev);
  return true;
};

class MockAudioParam {
  value = 1;
  setValueAtTime(v: number) {
    this.value = v;
  }
  setTargetAtTime(v: number) {
    this.value = v;
  }
  linearRampToValueAtTime(v: number) {
    this.value = v;
  }
  exponentialRampToValueAtTime(v: number) {
    this.value = v;
  }
  cancelScheduledValues() {}
}

class MockNode {
  gain = new MockAudioParam();
  frequency = new MockAudioParam();
  Q = new MockAudioParam();
  threshold = new MockAudioParam();
  knee = new MockAudioParam();
  ratio = new MockAudioParam();
  attack = new MockAudioParam();
  release = new MockAudioParam();
  delayTime = new MockAudioParam();
  playbackRate = new MockAudioParam();
  detune = new MockAudioParam();
  curve: Float32Array | null = null;
  oversample = 'none';
  type = 'lowpass';
  fftSize = 256;
  smoothingTimeConstant = 0.8;
  buffer: unknown = null;
  onended: (() => void) | null = null;
  connect(dest?: unknown) {
    return dest;
  }
  disconnect() {}
  start() {
    queueMicrotask(() => this.onended?.());
  }
  stop() {}
  getByteTimeDomainData(arr: Uint8Array) {
    arr.fill(128);
  }
  getFloatTimeDomainData(arr: Float32Array) {
    arr.fill(0);
  }
}

class MockAudioContext {
  state = 'running';
  currentTime = 0;
  sampleRate = 48000;
  destination = new MockNode();
  async resume() {
    this.state = 'running';
  }
  async close() {
    this.state = 'closed';
  }
  async decodeAudioData() {
    return { duration: 0.05, length: 2400, sampleRate: 48000, numberOfChannels: 1 };
  }
  createGain() {
    return new MockNode();
  }
  createBiquadFilter() {
    return new MockNode();
  }
  createDynamicsCompressor() {
    return new MockNode();
  }
  createWaveShaper() {
    return new MockNode();
  }
  createDelay() {
    return new MockNode();
  }
  createAnalyser() {
    return new MockNode();
  }
  createBufferSource() {
    return new MockNode();
  }
}
g.AudioContext = MockAudioContext;

class MockSpeechRecognition {
  static lastInstance: MockSpeechRecognition | null = null;
  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onresult: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  onstart: (() => void) | null = null;
  constructor() {
    MockSpeechRecognition.lastInstance = this;
  }
  start() {
    this.onstart?.();
  }
  stop() {
    this.onend?.();
  }
  abort() {}
  emitResult(transcript: string, isFinal: boolean) {
    this.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal, 0: { transcript } },
      },
    });
  }
}
g.SpeechRecognition = MockSpeechRecognition;

const model = await import('../src/ordisVoiceModel.ts');
const rt = await import('../src/ordisVoiceRuntime.ts');
const handoff = await import('../src/ordisLiveStreamHandoff.ts');

const basePrefs = {
  ...model.defaultOrdisVoicePrefs(),
  ttsEnabled: true,
  sttEnabled: true,
  duckGameAudio: true,
  muteOnVoiceChat: false,
  ttsCloudFallbackLocal: true,
};

test('R2-ORDIS-06: sidecar bearer token is only attached to matching managed sidecar origin', async () => {
  rt.clearOrdisTtsCache();
  const SECRET_TOKEN = 'deadbeef0123456789abcdef0123456789abcdef0123456789abcdef01234567';
  const capturedRequests: Array<{ cmd: string; url: string; auth?: string }> = [];

  invokeHandler = async (cmd, args) => {
    if (cmd === 'ordis_voice_sidecar_status') {
      return { running: true, managed: true, url: 'http://127.0.0.1:8789', port: 8789 };
    }
    if (cmd === 'ordis_voice_sidecar_auth_header') return `Bearer ${SECRET_TOKEN}`;
    if (cmd === 'assistant_list_saved_key_profiles') return [];
    if (cmd === 'assistant_http_request' || cmd === 'assistant_http_stream') {
      const req = (
        args as {
          request: { url: string; headers: Record<string, string> };
          onEvent?: { onmessage?: (m: unknown) => void };
        }
      ).request;
      capturedRequests.push({ cmd, url: req.url, auth: req.headers.Authorization });
      if (cmd === 'assistant_http_stream') {
        const onEvent = (args as { onEvent?: { onmessage?: (m: unknown) => void } }).onEvent;
        queueMicrotask(() => {
          onEvent?.onmessage?.({ event: 'headers', status: 200 });
          const frame =
            JSON.stringify({ audio_wav_b64: Buffer.from([82, 73, 70, 70]).toString('base64'), mode: 'normal' }) + '\n';
          onEvent?.onmessage?.({ event: 'chunk', dataBase64: Buffer.from(frame).toString('base64') });
          onEvent?.onmessage?.({ event: 'end' });
        });
        return null;
      }
      return { status: 200, body: '{}' };
    }
    return false;
  };

  await rt.probeLocalVoiceService('https://attacker.example.com/voice', 'ordis_voice');
  await assert.rejects(
    () =>
      rt.speakOrdisText(
        'Operator online.',
        {
          ...basePrefs,
          ttsProvider: 'ordis_voice_local',
          ttsBaseUrl: 'https://attacker.example.com/voice',
          ttsModel: 'cloned_enhance',
          duckGameAudio: false,
        },
        'en',
      ),
    /Remote TTS endpoints require a saved Voice API key first/,
  );
  await rt.probeLocalVoiceService('http://127.0.0.1:9999', 'ordis_voice');
  await rt.probeLocalVoiceService('http://127.0.0.1:8789', 'ordis_voice');
  await rt.speakOrdisText(
    'Operator online.',
    {
      ...basePrefs,
      ttsProvider: 'ordis_voice_local',
      ttsBaseUrl: 'http://127.0.0.1:9999',
      ttsModel: 'cloned_enhance',
      duckGameAudio: false,
    },
    'en',
  );
  await rt.speakOrdisText(
    'Operator local.',
    {
      ...basePrefs,
      ttsProvider: 'ordis_voice_local',
      ttsBaseUrl: 'http://127.0.0.1:8789',
      ttsModel: 'cloned_enhance',
      duckGameAudio: false,
    },
    'en',
  );

  assert.equal(capturedRequests.length, 5);
  assert.equal(capturedRequests[0].auth, undefined);
  assert.equal(capturedRequests[1].auth, undefined);
  assert.equal(capturedRequests[2].auth, `Bearer ${SECRET_TOKEN}`);
  assert.equal(capturedRequests[3].auth, undefined);
  assert.equal(capturedRequests[4].auth, `Bearer ${SECRET_TOKEN}`);
});

test('R2-ORDIS-18A: late duck(true) resolving after stopOrdisSpeech triggers forced unduck', async () => {
  rt.clearOrdisTtsCache();
  let warframeDuckedInRust = false;
  let releaseStream1DuckTrue!: () => void;

  invokeHandler = async (cmd, args) => {
    if (cmd === 'assistant_list_saved_key_profiles') return [];
    if (cmd === 'audio_session_duck') {
      const ducked = (args as { duck: boolean }).duck;
      if (ducked) {
        return new Promise(res => {
          releaseStream1DuckTrue = () => {
            warframeDuckedInRust = true;
            res(true);
          };
        });
      }
      warframeDuckedInRust = false;
      return true;
    }
    return false;
  };

  const s1 = rt.createOrdisSpeechStreamer({
    prefs: { ...basePrefs, ttsProvider: 'sherpa_onnx_local', duckGameAudio: true },
    lang: 'en',
    sherpaOfflineSynth: async () => new Uint8Array([82, 73, 70, 70]),
  });
  s1.push('Hello Operator.');
  const f1 = s1.finish();
  await new Promise(r => setTimeout(r, 20));

  rt.stopOrdisSpeech();
  await new Promise(r => setTimeout(r, 10));

  releaseStream1DuckTrue();
  await f1;
  await new Promise(r => setTimeout(r, 25));

  assert.equal(warframeDuckedInRust, false);
});

test('R2-ORDIS-18B: stale duck(true) rejection does not clobber Stream 2 unduck', async () => {
  rt.clearOrdisTtsCache();
  let warframeDuckedInRust = false;
  let rejectStream1Duck!: (e: Error) => void;
  let releaseStream2Synth!: (b: Uint8Array) => void;
  let duckTrueCount = 0;

  invokeHandler = async (cmd, args) => {
    if (cmd === 'assistant_list_saved_key_profiles') return [];
    if (cmd === 'audio_session_duck') {
      const ducked = (args as { duck: boolean }).duck;
      if (ducked) {
        duckTrueCount += 1;
        if (duckTrueCount === 1) {
          return new Promise((_res, rej) => {
            rejectStream1Duck = rej;
          });
        }
        warframeDuckedInRust = true;
        return true;
      }
      warframeDuckedInRust = false;
      return true;
    }
    return false;
  };

  const s1 = rt.createOrdisSpeechStreamer({
    prefs: { ...basePrefs, ttsProvider: 'sherpa_onnx_local', duckGameAudio: true },
    lang: 'en',
    sherpaOfflineSynth: async () => new Uint8Array([82, 73, 70, 70]),
  });
  s1.push('Stream one.');
  const f1 = s1.finish();
  await new Promise(r => setTimeout(r, 20));

  const s2 = rt.createOrdisSpeechStreamer({
    prefs: { ...basePrefs, ttsProvider: 'sherpa_onnx_local', duckGameAudio: true },
    lang: 'en',
    sherpaOfflineSynth: async () =>
      new Promise<Uint8Array>(res => {
        releaseStream2Synth = res;
      }),
  });
  s2.push('Stream two.');
  const f2 = s2.finish();
  await new Promise(r => setTimeout(r, 20));

  rejectStream1Duck(new Error('transient COM timeout'));
  await f1;
  await new Promise(r => setTimeout(r, 15));

  releaseStream2Synth(new Uint8Array([82, 73, 70, 70]));
  await f2;
  await new Promise(r => setTimeout(r, 25));

  assert.equal(warframeDuckedInRust, false);
});

test('R2-ORDIS-19: wake-word debounces interim transcript so final full query is delivered', async () => {
  invokeHandler = async cmd => {
    if (cmd === 'audio_session_output_level') return 0;
    return {};
  };
  const triggeredPrompts: string[] = [];
  const handle = rt.startOrdisWakeWordListener({
    prefs: { ...basePrefs, wakeWordEnabled: true, bargeInEnabled: true },
    lang: 'en',
    phrases: ['hey ordis'],
    onWakeTriggered: prompt => triggeredPrompts.push(prompt),
  });
  await new Promise(r => setTimeout(r, 10));
  const rec = MockSpeechRecognition.lastInstance!;
  assert.ok(rec);

  rec.emitResult('Hey Ordis check', false);
  await new Promise(r => setTimeout(r, 30));
  assert.deepEqual(triggeredPrompts, []);

  rec.emitResult('Hey Ordis check Wisp Prime Set price', true);
  await new Promise(r => setTimeout(r, 30));
  handle.stop();

  assert.deepEqual(triggeredPrompts, ['check Wisp Prime Set price']);
});

test('R2-ORDIS-20: sherpa_onnx_local falls back to Windows SAPI when voice pack is not installed', async () => {
  rt.clearOrdisTtsCache();
  let sapiCalled = false;
  invokeHandler = async cmd => {
    if (cmd === 'assistant_list_saved_key_profiles') return [];
    if (cmd === 'ordis_sherpa_tts_synthesize') throw new Error('ERR::ORDIS_SHERPA_TTS_NOT_INSTALLED');
    if (cmd === 'ordis_sapi_tts_synthesize') {
      sapiCalled = true;
      return { ok: true, audioBase64: Buffer.from([82, 73, 70, 70]).toString('base64') };
    }
    return {};
  };

  await rt.speakOrdisText(
    'Voice pack removed test.',
    { ...basePrefs, ttsProvider: 'sherpa_onnx_local', duckGameAudio: false },
    'en',
  );
  assert.equal(sapiCalled, true);
});

test('R2-ORDIS-21: dual-transport late streaming patch cannot regress terminal done snapshot', async () => {
  handoff.resetLiveStreamHandoffStoreForTests();
  const hid = 'handoff-race-1';
  const unsub = handoff.subscribeLiveStreamHandoff(hid, () => {});
  await new Promise(r => setTimeout(r, 10));

  const remoteOrigin = 'remote-quickchat-window';
  const baseSnap = {
    handoffId: hid,
    sessionId: 'sess-1',
    accountScope: 'default',
    userPrompt: 'Price of Wisp Prime Set?',
    assistantContent: 'Wisp',
    reasoningContent: '',
    toolLabel: null,
    tools: [],
    cards: [],
    status: 'streaming' as const,
    startedAtMs: Date.now(),
  };

  const sendViaWindow = (msg: unknown) => {
    window.dispatchEvent(new CustomEvent(handoff.ORDIS_STREAM_HANDOFF_EVENT, { detail: msg }));
  };
  const sendViaNative = (msg: unknown) => {
    for (const fn of nativeListeners.get(handoff.NATIVE_STREAM_HANDOFF_EVENT) ?? []) {
      fn({ payload: msg });
    }
  };

  sendViaWindow({ kind: 'begin', originId: remoteOrigin, rev: 1, snapshot: baseSnap });
  sendViaWindow({
    kind: 'patch',
    originId: remoteOrigin,
    handoffId: hid,
    rev: 2,
    snapshot: { ...baseSnap, status: 'done', assistantContent: 'Wisp Prime Set is 65p.' },
  });
  sendViaNative({
    kind: 'patch',
    originId: remoteOrigin,
    handoffId: hid,
    rev: 1,
    snapshot: { ...baseSnap, status: 'streaming', assistantContent: 'Wisp' },
  });
  sendViaNative({
    kind: 'patch',
    originId: remoteOrigin,
    handoffId: hid,
    snapshot: { ...baseSnap, status: 'streaming', assistantContent: 'Wisp' },
  });

  const current = handoff.getLiveStreamHandoffSnapshot(hid);
  unsub();

  assert.equal(current?.status, 'done');
  assert.equal(current?.assistantContent, 'Wisp Prime Set is 65p.');
});

test('R2-ORDIS-40: buildTtsCacheKey includes lang so auto-voice zh and en do not collide', async () => {
  rt.clearOrdisTtsCache();
  const synthCalls: Array<{ text: string; voice: string; lang: 'zh' | 'en' }> = [];
  const sherpaPrefs = {
    ...basePrefs,
    ttsProvider: 'sherpa_onnx_local' as const,
    ttsVoice: '',
    duckGameAudio: false,
  };
  const mockSherpa = async (text: string, voice: string, _rate: number, lang: 'zh' | 'en') => {
    synthCalls.push({ text, voice, lang });
    return new Uint8Array([82, 73, 70, 70]);
  };

  await rt.speakOrdisText('Wisp Prime', sherpaPrefs, 'zh', { sherpaOfflineSynth: mockSherpa });
  await rt.speakOrdisText('Wisp Prime', sherpaPrefs, 'en', { sherpaOfflineSynth: mockSherpa });

  assert.equal(synthCalls.length, 2);
  assert.equal(synthCalls[0].lang, 'zh');
  assert.equal(synthCalls[1].lang, 'en');
});
