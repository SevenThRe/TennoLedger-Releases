import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {
  ASSISTANT_PROFILES_STORAGE_KEY,
  defaultAssistantConfigStore,
  parseStoredAssistantConfigStore,
  serializeAssistantConfigStore,
  updateActiveAssistantProfile,
} from '../src/assistantConfigModel.ts';
import {
  executeInspectGameScreenToolAction,
  executeInspectGameScreenWithImage,
  parseImageDataUrl,
} from '../src/assistant/appCapabilitiesModel.ts';
import { buildToolResultModelOutput } from '../src/assistantClient.ts';
import { createAppCapabilitiesHooks } from '../src/assistant/appHooksRuntime.ts';
import { localizeBackendError } from '../src/backendErrorModel.ts';
import {
  computeActiveWindowAvoidanceOffset,
  findWindowPerchTarget,
  type DesktopWindowRect,
} from '../src/ordisFloatPhysicsModel.ts';
import {
  buildTtsProviderSwitchPatch,
  convertOrdisTagsToVoiceMarkup,
  defaultOrdisVoicePrefs,
  encodePcm16Wav,
  matchesOrdisWakePhrase,
  parseOrdisVoicePrefs,
  prepareTextForOrdisSpeech,
  splitGlitchSpeechSegments,
} from '../src/ordisVoiceModel.ts';
import {
  ORDIS_PCM_WORKLET_PATH,
  clearOrdisTtsCache,
  createOrdisSpeechStreamer,
  getOrdisTtsCacheStats,
  resolveOrdisPcmWorkletUrl,
  shouldEmitCrossWindowVoiceLevel,
  speakFastReflexAck,
  startOrdisVoiceCapture,
  startOrdisWakeWordListener,
  stopOrdisSpeech,
  type OrdisSegmentPlayEvent,
} from '../src/ordisVoiceRuntime.ts';

function makeTinyWavBytes(): Uint8Array {
  const samples = new Float32Array(240);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = 0.35 * Math.sin((2 * Math.PI * 440 * i) / 16000);
  }
  return encodePcm16Wav(samples, 16000, 16000);
}

class MockAudioNode {
  connect(target: MockAudioNode): MockAudioNode {
    return target;
  }
  disconnect(): void {}
}

class MockGainNode extends MockAudioNode {
  gain = {
    value: 1,
    setValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
  };
}

class MockBiquadFilterNode extends MockAudioNode {
  type: BiquadFilterType = 'lowpass';
  frequency = { value: 1000 };
  Q = { value: 1 };
  gain = { value: 0 };
}

class MockWaveShaperNode extends MockAudioNode {
  curve: Float32Array | null = null;
  oversample: OverSampleType = 'none';
}

class MockOscillatorNode extends MockAudioNode {
  type: OscillatorType = 'sine';
  frequency = {
    value: 440,
    setValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
  };
  started = false;
  stopped = false;
  onended: (() => void) | null = null;
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
}

class MockDelayNode extends MockAudioNode {
  delayTime = { value: 0 };
}

class MockCompressorNode extends MockAudioNode {
  threshold = { value: -14 };
  ratio = { value: 4 };
}

class MockAnalyserNode extends MockAudioNode {
  fftSize = 256;
  getByteTimeDomainData(buf: Uint8Array): void {
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = i % 2 === 0 ? 188 : 68;
    }
  }
}

class MockSourceNode extends MockAudioNode {
  buffer: AudioBuffer | null = null;
  playbackRate = { value: 1 };
  detune = { value: 0 };
  onended: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  start(): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onended?.();
    }, 15);
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

test('convertOrdisTagsToVoiceMarkup & prepareTextForOrdisSpeech handle bracketed glitch asides and strip [/em] leaks', () => {
  const zhSample = '指挥官！中枢已上线，[em:glitch]准备彻底粉碎一切——[/em] 咳，随时待命！';
  const zhConverted = convertOrdisTagsToVoiceMarkup(zhSample, 'idle');
  assert.equal(zhConverted.hasGlitch, true);
  assert.equal(zhConverted.markup.includes('[/em]'), false);
  assert.equal(zhConverted.plainText.includes('[/em]'), false);
  assert.ok(zhConverted.markup.includes('<glitch intensity="1.30">准备彻底粉碎一切——</glitch>'));
  assert.ok(zhConverted.markup.includes('咳，随时待命！'));

  const zhBracket = convertOrdisTagsToVoiceMarkup('指挥官，【立刻把他们撕成碎片！】我是说请检查配卡。', 'happy');
  assert.equal(zhBracket.hasGlitch, true);
  assert.ok(zhBracket.markup.includes('<glitch intensity="1.30">立刻把他们撕成碎片！</glitch>'));
  assert.equal(zhBracket.plainText.includes('【'), false);
  assert.ok(zhBracket.plainText.includes('立刻把他们撕成碎片！'));

  const enBracket = convertOrdisTagsToVoiceMarkup('Operator, [OBLITERATE THEM ALL!] I mean check your mods.', 'idle');
  assert.equal(enBracket.hasGlitch, true);
  assert.ok(enBracket.markup.includes('<glitch intensity="1.30">OBLITERATE THEM ALL!</glitch>'));
  assert.equal(prepareTextForOrdisSpeech('Test [/em] and [/ordis] clean.').includes('[/'), false);
});

test('splitGlitchSpeechSegments splits mixed normal and glitch clauses cleanly', () => {
  const segs = splitGlitchSpeechSegments('指挥官，【彻底粉碎他们！】咳，随时待命！', 'happy');
  assert.equal(segs.length, 3);
  assert.equal(segs[0].glitch, false);
  assert.equal(segs[0].mood, 'happy');
  assert.equal(segs[1].glitch, true);
  assert.equal(segs[1].mood, 'glitch');
  assert.equal(segs[1].text, '彻底粉碎他们！');
  assert.equal(segs[2].glitch, false);
  assert.equal(segs[2].mood, 'happy');
});

test('matchesOrdisWakePhrase matches EN/ZH wake phrases and strips trailing command', () => {
  assert.deepEqual(matchesOrdisWakePhrase('Hey Ordis, check Wisp Prime price'), {
    matched: true,
    strippedPrompt: 'check Wisp Prime price',
  });
  assert.deepEqual(matchesOrdisWakePhrase('Ordis! What is the arbitration?'), {
    matched: true,
    strippedPrompt: 'What is the arbitration?',
  });
  assert.deepEqual(matchesOrdisWakePhrase('嘿，奥迪斯，帮我查一下今天的仲裁'), {
    matched: true,
    strippedPrompt: '帮我查一下今天的仲裁',
  });
  assert.deepEqual(matchesOrdisWakePhrase('奥迪斯：看看库存'), {
    matched: true,
    strippedPrompt: '看看库存',
  });
  assert.deepEqual(matchesOrdisWakePhrase('Hey Ordis'), {
    matched: true,
    strippedPrompt: '',
  });
  assert.deepEqual(matchesOrdisWakePhrase('Ordisium is not a wake word'), {
    matched: false,
    strippedPrompt: '',
  });
  assert.deepEqual(matchesOrdisWakePhrase('今天去刷遗物吧'), {
    matched: false,
    strippedPrompt: '',
  });
});

test('parseOrdisVoicePrefs preserves new M4 defaults and round-trips overrides', () => {
  const def = defaultOrdisVoicePrefs();
  assert.equal(def.wakeWordEnabled, false);
  assert.equal(def.bargeInEnabled, true);
  assert.equal(def.fastReflexEnabled, true);

  const custom = parseOrdisVoicePrefs(
    JSON.stringify({
      wakeWordEnabled: true,
      bargeInEnabled: false,
      fastReflexEnabled: false,
    }),
  );
  assert.equal(custom.wakeWordEnabled, true);
  assert.equal(custom.bargeInEnabled, false);
  assert.equal(custom.fastReflexEnabled, false);
});

test('intra-sentence WebAudio Glitch DSP, audio-aligned onSegmentPlayStart, and fast reflex cache', async () => {
  const g = globalThis as Record<string, unknown>;
  const origWindow = g.window;
  const origAudio = g.AudioContext;
  const origFetch = g.fetch;
  const hadWindow = 'window' in g;
  const hadAudio = 'AudioContext' in g;
  const hadFetch = 'fetch' in g;

  const wav = makeTinyWavBytes();
  let waveShaperCount = 0;
  let bandpassCount = 0;
  let compressorCount = 0;
  const createdOscillators: MockOscillatorNode[] = [];
  const detunes: number[] = [];
  const fetchBodies: string[] = [];

  class SpyAudioContext {
    state: AudioContextState = 'running';
    currentTime = 0;
    destination = new MockAudioNode();
    async resume(): Promise<void> {}
    async decodeAudioData(): Promise<AudioBuffer> {
      return {} as AudioBuffer;
    }
    createBufferSource(): MockSourceNode {
      const s = new MockSourceNode();
      const origStart = s.start.bind(s);
      s.start = () => {
        detunes.push(s.detune.value);
        origStart();
      };
      return s;
    }
    createGain(): MockGainNode {
      return new MockGainNode();
    }
    createBiquadFilter(): MockBiquadFilterNode {
      const node = new MockBiquadFilterNode();
      return new Proxy(node, {
        set(target, prop, value) {
          if (prop === 'type' && value === 'bandpass') {
            bandpassCount += 1;
          }
          (target as unknown as Record<string | symbol, unknown>)[prop] = value;
          return true;
        },
      });
    }
    createWaveShaper(): MockWaveShaperNode {
      waveShaperCount += 1;
      return new MockWaveShaperNode();
    }
    createOscillator(): MockOscillatorNode {
      const osc = new MockOscillatorNode();
      createdOscillators.push(osc);
      return osc;
    }
    createDelay(): MockDelayNode {
      return new MockDelayNode();
    }
    createDynamicsCompressor(): MockCompressorNode {
      compressorCount += 1;
      return new MockCompressorNode();
    }
    createAnalyser(): MockAnalyserNode {
      return new MockAnalyserNode();
    }
  }

  g.AudioContext = SpyAudioContext;
  g.window = {
    AudioContext: SpyAudioContext,
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  g.fetch = async (_url: RequestInfo | URL, init?: RequestInit) => {
    fetchBodies.push(typeof init?.body === 'string' ? init.body : '');
    return new Response(wav, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
  };

  clearOrdisTtsCache();
  try {
    const prefs = {
      ...defaultOrdisVoicePrefs(),
      ttsEnabled: true,
      ...buildTtsProviderSwitchPatch('fish_speech_local'),
    };
    const played: OrdisSegmentPlayEvent[] = [];
    const streamer = createOrdisSpeechStreamer({
      prefs,
      lang: 'zh',
      mood: 'happy',
      onSegmentPlayStart: seg => played.push(seg),
    });
    streamer.push('指挥官，【彻底粉碎他们！】随时待命！');
    await streamer.finish();

    assert.equal(fetchBodies.length, 3);
    assert.equal(played.length, 3);
    assert.equal(played[0].glitch, false);
    assert.equal(played[1].glitch, true);
    assert.equal(played[1].mood, 'glitch');
    assert.equal(played[2].glitch, false);
    assert.equal(waveShaperCount, 1);
    assert.equal(bandpassCount, 1);
    assert.equal(compressorCount, 1);
    const zapOscs = createdOscillators.filter(o => o.type === 'sawtooth');
    const ringOscs = createdOscillators.filter(o => o.type === 'sine');
    assert.equal(zapOscs.length, 1);
    assert.equal(ringOscs.length, 1);
    assert.equal(ringOscs[0].frequency.value, 68);
    assert.equal(zapOscs[0].started && zapOscs[0].stopped, true);
    assert.equal(ringOscs[0].started && ringOscs[0].stopped, true);
    assert.ok(detunes[1] < detunes[0], 'Glitch segment should apply downward pitch detune');

    // Non-glitch speech with Cephalon filter disabled must allocate zero oscillators, filters, or shapers
    const oscBeforeUnfiltered = createdOscillators.length;
    const compBeforeUnfiltered = compressorCount;
    const unfilteredStreamer = createOrdisSpeechStreamer({
      prefs: { ...prefs, ttsCephalonFilter: false },
      lang: 'en',
      mood: 'idle',
    });
    unfilteredStreamer.push('Operator, all systems nominal.');
    await unfilteredStreamer.finish();
    assert.equal(createdOscillators.length, oscBeforeUnfiltered);
    assert.equal(compressorCount, compBeforeUnfiltered);
    assert.equal(waveShaperCount, 1);
    assert.equal(bandpassCount, 1);

    // Fast reflex ack (non-glitch, Cephalon filter on) skips glitch WaveShaper/bandpass and stops its ring osc
    const callsBeforeAck = fetchBodies.length;
    const oscBeforeAck = createdOscillators.length;
    await speakFastReflexAck(prefs, 'zh');
    assert.equal(fetchBodies.length, callsBeforeAck + 1);
    assert.equal(waveShaperCount, 1);
    assert.equal(bandpassCount, 1);
    const ackOscs = createdOscillators.slice(oscBeforeAck);
    assert.equal(ackOscs.length, 1);
    assert.equal(ackOscs[0].type, 'sine');
    assert.equal(ackOscs[0].stopped, true);
    const hitsBeforeRepeat = getOrdisTtsCacheStats().hits;
    await speakFastReflexAck(prefs, 'zh');
    assert.equal(fetchBodies.length, callsBeforeAck + 1);
    assert.ok(getOrdisTtsCacheStats().hits > hitsBeforeRepeat);
  } finally {
    stopOrdisSpeech({ broadcast: false });
    clearOrdisTtsCache();
    if (hadWindow) g.window = origWindow;
    else delete g.window;
    if (hadAudio) g.AudioContext = origAudio;
    else delete g.AudioContext;
    if (hadFetch) g.fetch = origFetch;
    else delete g.fetch;
  }
});

test('shouldEmitCrossWindowVoiceLevel throttles ~16Hz and requires >= 0.04 delta', () => {
  assert.equal(
    shouldEmitCrossWindowVoiceLevel({
      speaking: true,
      glitchVoice: false,
      voiceLevel: 0.3,
      nowMs: 1000,
      prevSpeaking: false,
      prevGlitchVoice: false,
      prevVoiceLevel: 0,
      prevEmitMs: 990,
    }),
    true,
  );
  assert.equal(
    shouldEmitCrossWindowVoiceLevel({
      speaking: true,
      glitchVoice: false,
      voiceLevel: 0.32,
      nowMs: 1100,
      prevSpeaking: true,
      prevGlitchVoice: false,
      prevVoiceLevel: 0.3,
      prevEmitMs: 1000,
    }),
    false,
  );
  assert.equal(
    shouldEmitCrossWindowVoiceLevel({
      speaking: true,
      glitchVoice: false,
      voiceLevel: 0.5,
      nowMs: 1030,
      prevSpeaking: true,
      prevGlitchVoice: false,
      prevVoiceLevel: 0.3,
      prevEmitMs: 1000,
    }),
    false,
  );
  assert.equal(
    shouldEmitCrossWindowVoiceLevel({
      speaking: true,
      glitchVoice: false,
      voiceLevel: 0.5,
      nowMs: 1065,
      prevSpeaking: true,
      prevGlitchVoice: false,
      prevVoiceLevel: 0.3,
      prevEmitMs: 1000,
    }),
    true,
  );
});

test('startOrdisWakeWordListener fires onWakeTriggered with stripped command on SpeechRecognition result', async () => {
  const g = globalThis as Record<string, unknown>;
  const origWindow = g.window;
  const hadWindow = 'window' in g;

  let activeRec: {
    onresult: ((ev: unknown) => void) | null;
    start: () => void;
    abort: () => void;
  } | null = null;

  class MockSpeechRecognition {
    lang = 'en-US';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onresult: ((ev: unknown) => void) | null = null;
    onerror: ((ev: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    start(): void {
      activeRec = this;
    }
    stop(): void {}
    abort(): void {}
  }

  g.window = {
    SpeechRecognition: MockSpeechRecognition,
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  try {
    const triggered: string[] = [];
    const handle = startOrdisWakeWordListener({
      prefs: { ...defaultOrdisVoicePrefs(), wakeWordEnabled: true, muteOnVoiceChat: false },
      lang: 'en',
      onWakeTriggered: prompt => triggered.push(prompt),
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(activeRec, 'Expected SpeechRecognition instance to start');

    activeRec.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: true, 0: { transcript: 'Hey Ordis check Wisp Prime price' } },
      },
    });
    assert.deepEqual(triggered, ['check Wisp Prime price']);
    handle.stop();
  } finally {
    if (hadWindow) g.window = origWindow;
    else delete g.window;
  }
});

test('inspect_game_screen enforces fail-closed consent, maps active_window -> active_foreground, and localizes Rust error codes', async () => {
  assert.ok(localizeBackendError('ERR::WINDOW_CAPTURE_SCOPE_DENIED', 'en').includes('consent'));
  assert.ok(localizeBackendError('ERR::WINDOW_CAPTURE_SCOPE_DENIED', 'zh').includes('授权'));
  assert.ok(localizeBackendError('ERR::WINDOW_CAPTURE_TARGET_UNAVAILABLE', 'en').includes('active window'));

  const storeMap = new Map<string, string>();
  const mockStorage = {
    get length() {
      return storeMap.size;
    },
    clear: () => storeMap.clear(),
    getItem: (k: string) => storeMap.get(k) ?? null,
    key: (i: number) => [...storeMap.keys()][i] ?? null,
    removeItem: (k: string) => storeMap.delete(k),
    setItem: (k: string, v: string) => storeMap.set(k, v),
  } as Storage;

  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });

  try {
    const invokedScopes: string[] = [];
    const capHooks = createAppCapabilitiesHooks({
      forceNative: true,
      invokeImpl: async (cmd, args) => {
        if (cmd === 'capture_authorized_window_image') {
          const scopeMode = String((args as { scopeMode?: string })?.scopeMode ?? '');
          invokedScopes.push(scopeMode);
          return {
            ok: true,
            mimeType: 'image/png',
            dataUrl: 'data:image/png;base64,AAAA',
            width: 1280,
            height: 720,
            scopeMode,
            sourceCategory: scopeMode === 'warframe_only' ? 'warframe' : 'browser',
          };
        }
        return {};
      },
    });

    // 1. Default off -> strict fail-closed, never invokes Rust
    const denied = await executeInspectGameScreenToolAction({ focus: 'build' }, capHooks, false);
    assert.equal(denied.ok, false);
    if (!denied.ok) {
      assert.equal(denied.consentRequired, true);
      assert.ok(denied.messageZh && denied.messageEn);
    }
    assert.equal(invokedScopes.length, 0);

    // 2. Persist warframe_only -> invokes warframe_only
    let cfgStore = updateActiveAssistantProfile(defaultAssistantConfigStore(), {
      agenticVisionConsent: 'warframe_only',
    });
    const rtStore = parseStoredAssistantConfigStore(serializeAssistantConfigStore(cfgStore));
    assert.equal(rtStore.profiles[rtStore.activeProfileId].agenticVisionConsent, 'warframe_only');
    storeMap.set(ASSISTANT_PROFILES_STORAGE_KEY, serializeAssistantConfigStore(cfgStore));

    const wfRes = await executeInspectGameScreenToolAction({ focus: 'riven' }, capHooks, true);
    assert.equal(wfRes.ok, true);
    assert.deepEqual(invokedScopes, ['warframe_only']);
    if (wfRes.ok) {
      assert.equal(wfRes.data.width, 1280);
      assert.equal(wfRes.data.sourceCategory, 'warframe');
      assert.equal('dataUrl' in wfRes.data, false);
    }

    // 3. Persist active_window -> maps cleanly to Rust scopeMode 'active_foreground'
    cfgStore = updateActiveAssistantProfile(cfgStore, { agenticVisionConsent: 'active_window' });
    storeMap.set(ASSISTANT_PROFILES_STORAGE_KEY, serializeAssistantConfigStore(cfgStore));
    const fgRes = await executeInspectGameScreenToolAction({ focus: 'trade' }, capHooks, true);
    assert.equal(fgRes.ok, true);
    assert.deepEqual(invokedScopes, ['warframe_only', 'active_foreground']);
    if (fgRes.ok) {
      assert.equal(fgRes.data.sourceCategory, 'browser');
    }
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        value: prevStorage,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('findWindowPerchTarget & computeActiveWindowAvoidanceOffset handle OS window perching and center avoidance', () => {
  const windows: DesktopWindowRect[] = [
    { x: 0, y: 0, width: 1920, height: 1040, isForeground: false, category: 'other' }, // maximized -> skipped
    { x: 300, y: 260, width: 900, height: 600, isForeground: true, category: 'warframe' },
    { x: 100, y: 265, width: 600, height: 400, isForeground: false, category: 'browser' },
  ];

  // Pet bottom (160 + 96 = 256) is 4px above warframe window top (260) -> perches onto warframe top
  const perch = findWindowPerchTarget(480, 160, 96, windows, 56);
  assert.ok(perch);
  assert.equal(perch.rect.category, 'warframe');
  assert.equal(perch.y, 164); // 260 - 96

  // Far away -> no perch
  assert.equal(findWindowPerchTarget(480, 20, 96, windows, 40), null);

  // Pet resting in active foreground center -> computes bounded escape move
  const bounds = { minX: 10, maxX: 1810, minY: 10, maxY: 940 };
  const avoid = computeActiveWindowAvoidanceOffset(
    { x: 700, y: 500, width: 96, height: 96 },
    windows[1],
    bounds,
  );
  assert.equal(avoid.shouldMove, true);
  assert.ok(avoid.targetX >= bounds.minX && avoid.targetX <= bounds.maxX);
  assert.ok(avoid.targetY >= bounds.minY && avoid.targetY <= bounds.maxY);

  // Pet already perched on top edge -> stays put
  const stay = computeActiveWindowAvoidanceOffset(
    { x: 480, y: 164, width: 96, height: 96 },
    windows[1],
    bounds,
  );
  assert.equal(stay.shouldMove, false);
  assert.equal(stay.dx, 0);
  assert.equal(stay.dy, 0);
});

test('inspect_game_screen forwards multimodal base64 image via buildToolResultModelOutput without bloating persisted data', async () => {
  const sampleBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const parsed = parseImageDataUrl(`data:image/png;base64,${sampleBase64}`);
  assert.deepEqual(parsed, { mediaType: 'image/png', base64: sampleBase64 });

  const { fullResult, capturedImage } = await executeInspectGameScreenWithImage(
    { focus: 'riven', reason: 'Read riven stats' },
    {
      inspectGameScreen: async () => ({
        ok: true,
        mimeType: 'image/png',
        dataUrl: `data:image/png;base64,${sampleBase64}`,
        width: 1280,
        height: 720,
        scopeMode: 'warframe_only',
        sourceCategory: 'warframe',
        hasImageData: true,
      }),
    },
    true,
  );

  assert.equal(fullResult.ok, true);
  if (fullResult.ok) {
    assert.equal('dataUrl' in fullResult.data, false, 'Persisted fullResult.data must not carry raw base64 bloat');
    assert.equal(fullResult.data.hasImageData, true);
  }
  assert.deepEqual(capturedImage, { mediaType: 'image/png', base64: sampleBase64 });

  const modelOut = buildToolResultModelOutput({
    ...fullResult,
    __ordisMultimodalImage: capturedImage,
  });
  assert.equal(modelOut.type, 'content');
  if (modelOut.type === 'content') {
    assert.equal(modelOut.value.length, 2);
    assert.equal(modelOut.value[0].type, 'text');
    if (modelOut.value[0].type === 'text') {
      assert.equal(modelOut.value[0].text.includes('__ordisMultimodalImage'), false);
    }
    assert.equal(modelOut.value[1].type, 'file');
    if (modelOut.value[1].type === 'file') {
      assert.equal(modelOut.value[1].mediaType, 'image/png');
      assert.deepEqual(modelOut.value[1].data, { type: 'data', data: sampleBase64 });
    }
  }
});

test('AudioWorklet PCM capture loads static self asset without blob URLs and processes chunks', async () => {
  const workletFile = path.resolve(import.meta.dirname, '../public/ordis-pcm-worklet.js');
  const workletSrc = fs.readFileSync(workletFile, 'utf8');
  assert.ok(workletSrc.includes("registerProcessor('ordis-pcm-capture-processor'"));

  // Verify static worklet processor registers and batches 2048-sample chunks
  let registeredName = '';
  let ProcessorCtor: (new () => {
    port: { postMessage: (data: Float32Array) => void };
    process: (inputs: Float32Array[][]) => boolean;
  }) | null = null;
  const postedChunks: Float32Array[] = [];

  class MockAudioWorkletProcessor {
    port = {
      postMessage(data: Float32Array) {
        postedChunks.push(data);
      },
    };
  }

  vm.runInNewContext(workletSrc, {
    AudioWorkletProcessor: MockAudioWorkletProcessor,
    Float32Array,
    registerProcessor(name: string, ctor: typeof ProcessorCtor) {
      registeredName = name;
      ProcessorCtor = ctor;
    },
  });

  assert.equal(registeredName, 'ordis-pcm-capture-processor');
  assert.ok(ProcessorCtor);
  const processor = new (ProcessorCtor as NonNullable<typeof ProcessorCtor>)();
  for (let i = 0; i < 16; i += 1) {
    const frame = new Float32Array(128).fill(0.25);
    assert.equal(processor.process([[frame]]), true);
  }
  assert.equal(postedChunks.length, 1);
  assert.equal(postedChunks[0].length, 2048);

  // Verify URL resolution uses 'self' origin and never creates blob: URLs
  assert.equal(resolveOrdisPcmWorkletUrl('http://tauri.localhost'), 'http://tauri.localhost/ordis-pcm-worklet.js');
  assert.equal(resolveOrdisPcmWorkletUrl('http://127.0.0.1:4318/'), 'http://127.0.0.1:4318/ordis-pcm-worklet.js');
  assert.equal(resolveOrdisPcmWorkletUrl('null'), ORDIS_PCM_WORKLET_PATH);

  const runtimeSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, '../src/ordisVoiceRuntime.ts'),
    'utf8',
  );
  assert.equal(runtimeSrc.includes('PCM_CAPTURE_WORKLET_CODE'), false);
  assert.equal(runtimeSrc.includes('workletBlobUrl'), false);

  // Verify startOrdisVoiceCapture loads static self URL through audioWorklet.addModule
  const g = globalThis as Record<string, unknown>;
  const origWindow = g.window;
  const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origAudioWorkletNode = g.AudioWorkletNode;
  const hadWindow = 'window' in g;
  const hadAudioWorkletNode = 'AudioWorkletNode' in g;

  const loadedModules: string[] = [];
  let capturedLevels: number[] = [];
  let activeWorkletNode: { port: { onmessage: ((ev: { data: unknown }) => void) | null } } | null = null;

  class MockAudioWorkletNode extends MockAudioNode {
    port: { onmessage: ((ev: { data: unknown }) => void) | null } = { onmessage: null };
    constructor(_ctx: unknown, _name: string) {
      super();
      activeWorkletNode = this;
    }
  }

  class MockWorkletCaptureAudioContext {
    sampleRate = 16000;
    destination = new MockAudioNode();
    audioWorklet = {
      async addModule(url: string) {
        loadedModules.push(url);
      },
    };
    createMediaStreamSource(): MockAudioNode {
      return new MockAudioNode();
    }
    createGain(): MockGainNode {
      return new MockGainNode();
    }
    async close(): Promise<void> {}
  }

  g.AudioWorkletNode = MockAudioWorkletNode;
  g.window = {
    location: { origin: 'http://tauri.localhost' },
    AudioContext: MockWorkletCaptureAudioContext,
    dispatchEvent: () => true,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      mediaDevices: {
        async getUserMedia() {
          return {
            getTracks: () => [{ stop() {} }],
          };
        },
      },
    },
    configurable: true,
    writable: true,
  });

  try {
    const handle = startOrdisVoiceCapture(
      { ...defaultOrdisVoicePrefs(), sttProvider: 'whisper_local', vadEnabled: false },
      'en',
      {
        onLevel: lvl => capturedLevels.push(lvl),
        onResult: () => {},
        onError: () => {},
        onEnd: () => {},
      },
    );
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.deepEqual(loadedModules, ['http://tauri.localhost/ordis-pcm-worklet.js']);
    assert.equal(loadedModules[0].startsWith('blob:'), false);
    assert.ok(activeWorkletNode);
    const sampleChunk = new Float32Array(2048).fill(0.5);
    (activeWorkletNode as NonNullable<typeof activeWorkletNode>).port.onmessage?.({
      data: sampleChunk,
    });
    assert.ok(capturedLevels.length > 0 && capturedLevels[0] > 0.4);
    handle.abort();
  } finally {
    if (hadWindow) g.window = origWindow;
    else delete g.window;
    if (origNavigatorDesc) Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
    else delete g.navigator;
    if (hadAudioWorkletNode) g.AudioWorkletNode = origAudioWorkletNode;
    else delete g.AudioWorkletNode;
  }
});
