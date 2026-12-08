import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDIS_VOICE_SPEAKING_EVENT,
  buildTtsProviderSwitchPatch,
  defaultOrdisVoicePrefs,
  encodePcm16Wav,
} from '../src/ordisVoiceModel.ts';
import {
  clearOrdisTtsCache,
  clearRecentOrdisTtsUtterances,
  createOrdisSpeechStreamer,
  downloadOrdisVoicePack,
  enqueueOrdisVoiceAlert,
  getOrdisTtsCacheStats,
  getOrdisVoicePackStatus,
  getRecentOrdisTtsUtterances,
  normalizeVoicePackStatusPayload,
  probeLocalVoiceService,
  removeOrdisVoicePack,
  speakOrdisText,
  startOrdisVoiceCapture,
  startOrdisWakeWordListener,
  stopOrdisSpeech,
  subscribeLocalVoiceLevel,
  type LocalVoiceTelemetry,
  type OrdisVoiceCaptureResultMeta,
} from '../src/ordisVoiceRuntime.ts';
import { getOrdisSfxDuckFactor } from '../src/ordisAudio.ts';

function makeTinyWavBytes(): Uint8Array {
  const samples = new Float32Array(320);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / 16000);
  }
  return encodePcm16Wav(samples, 16000, 16000);
}

function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

class MockNode {
  connect(target: MockNode): MockNode {
    return target;
  }
  disconnect(): void {}
}

class MockGainNode extends MockNode {
  gain = { value: 1 };
}

class MockBiquadFilterNode extends MockNode {
  type: BiquadFilterType = 'lowpass';
  frequency = { value: 1000 };
  Q = { value: 1 };
  gain = { value: 0 };
}

class MockDelayNode extends MockNode {
  delayTime = { value: 0 };
}

class MockCompressorNode extends MockNode {
  threshold = { value: -14 };
  ratio = { value: 4 };
}

class MockAnalyserNode extends MockNode {
  fftSize = 256;
  getByteTimeDomainData(buf: Uint8Array): void {
    // Alternating +/- 64 around 128 yields non-zero RMS level
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = i % 2 === 0 ? 192 : 64;
    }
  }
}

class MockSourceNode extends MockNode {
  buffer: AudioBuffer | null = null;
  playbackRate = { value: 1 };
  detune = { value: 0 };
  onended: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  start(): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onended?.();
    }, 22);
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

class MockVoiceAudioContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  destination = new MockNode();
  sinkId = '';
  sinkCalls: string[] = [];

  async resume(): Promise<void> {
    this.state = 'running';
  }

  async setSinkId(id: string): Promise<void> {
    this.sinkId = id;
    this.sinkCalls.push(id);
  }

  async decodeAudioData(_buf: ArrayBuffer): Promise<AudioBuffer> {
    return {} as AudioBuffer;
  }

  createBufferSource(): MockSourceNode {
    return new MockSourceNode();
  }

  createGain(): MockGainNode {
    return new MockGainNode();
  }

  createBiquadFilter(): MockBiquadFilterNode {
    return new MockBiquadFilterNode();
  }

  createDelay(): MockDelayNode {
    return new MockDelayNode();
  }

  createDynamicsCompressor(): MockCompressorNode {
    return new MockCompressorNode();
  }

  createAnalyser(): MockAnalyserNode {
    return new MockAnalyserNode();
  }
}

function withMockBrowserVoiceEnv(
  fn: (ctx: {
    dispatched: Array<{ type: string; detail: unknown }>;
    fetchCalls: Array<{ url: string; body: string }>;
    setFetchHandler: (handler: (url: string, init?: RequestInit) => Promise<Response>) => void;
  }) => Promise<void>,
): Promise<void> {
  const g = globalThis as Record<string, unknown>;
  const origWindow = g.window;
  const origAudioContext = g.AudioContext;
  const origFetch = g.fetch;
  const hadWindow = 'window' in g;
  const hadAudio = 'AudioContext' in g;
  const hadFetch = 'fetch' in g;

  const dispatched: Array<{ type: string; detail: unknown }> = [];
  const fetchCalls: Array<{ url: string; body: string }> = [];
  const createdContexts: MockVoiceAudioContext[] = [];
  const wav = makeTinyWavBytes();

  let fetchHandler = async (_url: string, _init?: RequestInit): Promise<Response> => {
    return new Response(wav, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
  };

  class TrackedMockVoiceAudioContext extends MockVoiceAudioContext {
    constructor() {
      super();
      createdContexts.push(this);
    }
  }

  g.AudioContext = TrackedMockVoiceAudioContext;
  g.window = {
    AudioContext: TrackedMockVoiceAudioContext,
    dispatchEvent(ev: Event) {
      dispatched.push({
        type: ev.type,
        detail: (ev as CustomEvent).detail,
      });
      return true;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  g.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? init.body : '';
    fetchCalls.push({ url, body });
    return fetchHandler(url, init);
  };

  clearOrdisTtsCache();

  return Promise.resolve()
    .then(() =>
      fn({
        dispatched,
        fetchCalls,
        setFetchHandler: h => {
          fetchHandler = h;
        },
      }),
    )
    .finally(() => {
      stopOrdisSpeech({ broadcast: false });
      clearOrdisTtsCache();
      clearRecentOrdisTtsUtterances();
      for (const ctx of createdContexts) {
        ctx.state = 'closed';
      }
      if (hadWindow) g.window = origWindow;
      else delete g.window;
      if (hadAudio) g.AudioContext = origAudioContext;
      else delete g.AudioContext;
      if (hadFetch) g.fetch = origFetch;
      else delete g.fetch;
    });
}

test('ordis_voice_local NDJSON streaming plays normal+glitch frames, updates local RMS without IPC spam, and hits LRU cache on repeat', async () => {
  await withMockBrowserVoiceEnv(async ({ dispatched, fetchCalls, setFetchHandler }) => {
    const wavB64 = bytesToBase64(makeTinyWavBytes());
    const ndjson = [
      JSON.stringify({
        index: 0,
        mode: 'normal',
        text: '指挥官！',
        sample_rate: 16000,
        duration_sec: 0.02,
        is_transition: false,
        audio_wav_b64: wavB64,
      }),
      JSON.stringify({
        index: 1,
        mode: 'glitch',
        text: '彻底粉碎他们！',
        sample_rate: 16000,
        duration_sec: 0.02,
        is_transition: false,
        audio_wav_b64: wavB64,
      }),
    ].join('\n') + '\n';

    setFetchHandler(async () => {
      return new Response(ndjson, {
        status: 200,
        headers: { 'Content-Type': 'application/x-ndjson' },
      });
    });

    const prefs = {
      ...defaultOrdisVoicePrefs(),
      ttsEnabled: true,
      ...buildTtsProviderSwitchPatch('ordis_voice_local'),
    };

    const telemetrySamples: LocalVoiceTelemetry[] = [];
    const unsub = subscribeLocalVoiceLevel(t => telemetrySamples.push({ ...t }));

    await speakOrdisText('指挥官！[em:glitch]彻底粉碎他们！', prefs, 'zh');
    unsub();

    assert.equal(fetchCalls.length, 2);
    assert.ok(fetchCalls[0].url.endsWith('/api/synthesize/stream'));

    // Local RMS telemetry observed speaking, non-zero voiceLevel, and glitchVoice transition!
    assert.ok(telemetrySamples.some(t => t.speaking && t.voiceLevel > 0.2));
    assert.ok(telemetrySamples.some(t => t.speaking && t.glitchVoice));
    assert.equal(telemetrySamples.at(-1)?.speaking, false);

    // Speaking events only fired on coarse state transitions (not 18/s spam)
    const speakingEvents = dispatched.filter(e => e.type === ORDIS_VOICE_SPEAKING_EVENT);
    assert.ok(speakingEvents.length >= 2 && speakingEvents.length <= 6);

    // Cross-bus ducking restored cleanly after speech finished
    assert.equal(getOrdisSfxDuckFactor(), 1);

    // Second identical playback hits LRU cache with ZERO additional network fetches
    const callsBeforeRepeat = fetchCalls.length;
    await speakOrdisText('指挥官！[em:glitch]彻底粉碎他们！', prefs, 'zh');
    assert.equal(fetchCalls.length, callsBeforeRepeat);
    assert.ok(getOrdisTtsCacheStats().hits >= 2);
  });
});

test('createOrdisSpeechStreamer pipelines incremental deltas and supports instant barge-in cancel', async () => {
  await withMockBrowserVoiceEnv(async ({ fetchCalls }) => {
    const prefs = {
      ...defaultOrdisVoicePrefs(),
      ttsEnabled: true,
      ...buildTtsProviderSwitchPatch('fish_speech_local'),
    };

    const streamer = createOrdisSpeechStreamer({ prefs, lang: 'zh' });
    streamer.push('指挥官，第一句已经准备好了。');
    streamer.push('这是第二句内容！');
    streamer.push('最后一段收尾');
    await streamer.finish();

    assert.equal(fetchCalls.length, 3);
    assert.equal(
      streamer.getSpokenTextPrefix(),
      '指挥官，第一句已经准备好了。这是第二句内容！最后一段收尾',
    );
    assert.equal(getOrdisSfxDuckFactor(), 1);

    // Barge-in cancellation settles immediately, restores ducking, and preserves only played prefix
    const streamer2 = createOrdisSpeechStreamer({ prefs, lang: 'en' });
    streamer2.push('First long sentence for cancellation check. Second sentence follows. Third sentence.');
    const donePromise = streamer2.finish();
    await new Promise(resolve => setTimeout(resolve, 8));
    const spokenBeforeStop = streamer2.getSpokenTextPrefix();
    stopOrdisSpeech({ broadcast: false });
    await donePromise;
    assert.equal(streamer2.getSpokenTextPrefix(), spokenBeforeStop);
    assert.equal(streamer2.getSpokenTextPrefix().includes('Third sentence'), false);
    assert.equal(getOrdisSfxDuckFactor(), 1);
  });
});

test('enqueueOrdisVoiceAlert queues normal alerts and barges in on high priority', async () => {
  await withMockBrowserVoiceEnv(async ({ fetchCalls }) => {
    const prefs = {
      ...defaultOrdisVoicePrefs(),
      ttsEnabled: true,
      ...buildTtsProviderSwitchPatch('fish_speech_local'),
    };

    const p1 = enqueueOrdisVoiceAlert('Alert one complete.', prefs, { priority: 'normal', lang: 'en' });
    const p2 = enqueueOrdisVoiceAlert('Alert two complete.', prefs, { priority: 'normal', lang: 'en' });
    await Promise.all([p1, p2]);
    assert.equal(fetchCalls.length, 2);

    await enqueueOrdisVoiceAlert('Urgent fissure alert!', prefs, { priority: 'high', lang: 'en' });
    assert.equal(fetchCalls.length, 3);
  });
});

test('createOrdisSpeechStreamer reuses one persistent Cephalon DSP bus, schedules gapless startAt, and interpolates audio-clock prefix on barge-in', async () => {
  const g = globalThis as Record<string, unknown>;
  const origWindow = g.window;
  const origAudioContext = g.AudioContext;
  const origFetch = g.fetch;
  const hadWindow = 'window' in g;
  const hadAudio = 'AudioContext' in g;
  const hadFetch = 'fetch' in g;

  let compressorCount = 0;
  let analyserCount = 0;
  const scheduledStarts: number[] = [];
  const pendingEndCallbacks: Array<() => void> = [];
  let activeClockCtx: ClockMockAudioContext | null = null;

  class ClockSourceNode extends MockNode {
    buffer: AudioBuffer | null = null;
    playbackRate = { value: 1 };
    detune = { value: 0 };
    onended: (() => void) | null = null;
    autoEnd = true;
    private timer: ReturnType<typeof setTimeout> | null = null;

    start(when = 0): void {
      scheduledStarts.push(Number(when.toFixed(4)));
      if (this.autoEnd) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.onended?.();
        }, 18);
      } else {
        pendingEndCallbacks.push(() => this.onended?.());
      }
    }

    stop(): void {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
    }
  }

  let holdSourcesOpen = false;
  class ClockMockAudioContext extends MockVoiceAudioContext {
    override currentTime = 0;

    constructor() {
      super();
      activeClockCtx = this;
    }

    override async decodeAudioData(_buf: ArrayBuffer): Promise<AudioBuffer> {
      return { duration: 0.4 } as AudioBuffer;
    }

    override createBufferSource(): MockSourceNode {
      const node = new ClockSourceNode();
      node.autoEnd = !holdSourcesOpen;
      return node as unknown as MockSourceNode;
    }

    override createDynamicsCompressor(): MockCompressorNode {
      compressorCount += 1;
      return super.createDynamicsCompressor();
    }

    override createAnalyser(): MockAnalyserNode {
      analyserCount += 1;
      return super.createAnalyser();
    }
  }

  const wav = makeTinyWavBytes();
  g.AudioContext = ClockMockAudioContext;
  g.window = {
    AudioContext: ClockMockAudioContext,
    dispatchEvent: () => true,
    addEventListener() {},
    removeEventListener() {},
  };
  g.fetch = async () =>
    new Response(wav, { status: 200, headers: { 'Content-Type': 'audio/wav' } });

  try {
    clearOrdisTtsCache();
    const prefs = {
      ...defaultOrdisVoicePrefs(),
      ttsEnabled: true,
      ...buildTtsProviderSwitchPatch('fish_speech_local'),
      ttsRate: 1.0,
      ttsPitch: 1.0,
      ttsCephalonFilter: true,
    };

    // Part 1: Full 3-sentence turn reuses ONE DSP bus and schedules gapless startAt times
    const s1 = createOrdisSpeechStreamer({ prefs, lang: 'en' });
    s1.push('First clause ready. Second clause scanning. Third clause done.');
    await s1.finish();

    assert.equal(compressorCount, 1);
    assert.equal(analyserCount, 1);
    assert.deepEqual(scheduledStarts, [0.008, 0.408, 0.808]);
    assert.equal(
      s1.getSpokenTextPrefix(),
      'First clause ready. Second clause scanning. Third clause done.',
    );

    // Part 2: Mid-sentence audio-clock barge-in interpolates exact character prefix
    scheduledStarts.length = 0;
    holdSourcesOpen = true;
    if (activeClockCtx) activeClockCtx.currentTime = 1.0;

    const s2 = createOrdisSpeechStreamer({ prefs, lang: 'en' });
    s2.push('Alpha complete! Beta1234567890123456. Gamma queued.');
    const finishP = s2.finish();

    // Wait for all 3 segments to decode and schedule ahead of time ([1.008..1.408], [1.408..1.808], [1.808..2.208])
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(scheduledStarts.length, 3);
    assert.deepEqual(scheduledStarts, [1.008, 1.408, 1.808]);

    // Advance AudioContext clock to exact 50% of sentence 2 ("Beta1234567890123456." = 21 chars -> ~11 chars)
    if (activeClockCtx) activeClockCtx.currentTime = 1.608;
    s2.cancel();
    await finishP;

    const interruptedPrefix = s2.getSpokenTextPrefix();
    assert.equal(interruptedPrefix, 'Alpha complete! Beta1234567');

    // Advancing AudioContext clock later does not mutate the frozen interrupted prefix
    if (activeClockCtx) activeClockCtx.currentTime = 9.5;
    assert.equal(s2.getSpokenTextPrefix(), interruptedPrefix);
  } finally {
    stopOrdisSpeech({ broadcast: false });
    clearOrdisTtsCache();
    clearRecentOrdisTtsUtterances();
    if (activeClockCtx) {
      (activeClockCtx as ClockMockAudioContext).state = 'closed';
    }
    if (hadWindow) g.window = origWindow;
    else delete g.window;
    if (hadAudio) g.AudioContext = origAudioContext;
    else delete g.AudioContext;
    if (hadFetch) g.fetch = origFetch;
    else delete g.fetch;
  }
});

test('startOrdisWakeWordListener blocks Ordis TTS self-echo bleed and allows novel barge-in commands', async () => {
  await withMockBrowserVoiceEnv(async () => {
    const g = globalThis as Record<string, unknown>;
    let activeRecognition: {
      onresult: ((ev: unknown) => void) | null;
      abort: () => void;
    } | null = null;

    class MockSpeechRecognition {
      lang = 'en-US';
      continuous = true;
      interimResults = true;
      maxAlternatives = 1;
      onresult: ((ev: unknown) => void) | null = null;
      onerror: ((ev: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start(): void {
        activeRecognition = this;
      }
      stop(): void {}
      abort(): void {}
    }

    (g.window as Record<string, unknown>).SpeechRecognition = MockSpeechRecognition;

    const prefs = {
      ...defaultOrdisVoicePrefs(),
      ttsEnabled: true,
      wakeWordEnabled: true,
      ...buildTtsProviderSwitchPatch('fish_speech_local'),
    };

    await speakOrdisText('Operator, Ordis, scanning Void Fissure telemetry.', prefs, 'en');
    assert.ok(getRecentOrdisTtsUtterances().length >= 1);

    const triggeredPrompts: string[] = [];
    const handle = startOrdisWakeWordListener({
      prefs,
      lang: 'en',
      onWakeTriggered: prompt => triggeredPrompts.push(prompt),
    });

    await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(activeRecognition !== null);

    // 1. Speaker bleed from Ordis's recent TTS must NOT self-wake
    activeRecognition?.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: true, 0: { transcript: 'Ordis, scanning Void Fissure' } },
      },
    });
    assert.equal(triggeredPrompts.length, 0);

    // 2. Genuine user wake + novel command passes through
    activeRecognition?.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal: true, 0: { transcript: 'Hey Ordis, check Wisp Prime' } },
      },
    });
    assert.deepEqual(triggeredPrompts, ['check Wisp Prime']);

    handle.stop();
  });
});

test('startOrdisVoiceCapture rejects desk-tap spikes for VAD and reports paralinguistic cues cleanly', async () => {
  const g = globalThis as Record<string, unknown>;
  const origWindow = g.window;
  const origNavigator = g.navigator;
  const origFetch = g.fetch;
  const hadWindow = 'window' in g;
  const hadNavigator = 'navigator' in g;
  const hadFetch = 'fetch' in g;

  let processorCallback: ((ev: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void) | null = null;

  class MockCaptureAudioContext {
    sampleRate = 16000;
    destination = new MockNode();
    createMediaStreamSource(): MockNode {
      return new MockNode();
    }
    createGain(): MockGainNode {
      return new MockGainNode();
    }
    createScriptProcessor(): MockNode & {
      onaudioprocess: ((ev: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void) | null;
    } {
      const proc = new MockNode() as MockNode & {
        onaudioprocess: ((ev: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void) | null;
      };
      proc.onaudioprocess = null;
      setTimeout(() => {
        processorCallback = proc.onaudioprocess;
      }, 0);
      return proc;
    }
    async close(): Promise<void> {}
  }

  g.window = {
    AudioContext: MockCaptureAudioContext,
    dispatchEvent: () => true,
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(g, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      mediaDevices: {
        async getUserMedia() {
          return {
            getTracks: () => [{ stop() {} }],
          };
        },
      },
    },
  });
  g.fetch = async () =>
    new Response(JSON.stringify({ text: 'Haha open relic planner' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });

  try {
    const prefs = {
      ...defaultOrdisVoicePrefs(),
      sttProvider: 'whisper_api' as const,
      sttBaseUrl: 'http://127.0.0.1:8000/v1',
      vadEnabled: true,
      vadSilenceMs: 400,
    };

    const cues: string[] = [];
    let finalText = '';
    let finalMeta: OrdisVoiceCaptureResultMeta | undefined;
    let endedResolve: (() => void) | null = null;
    const endedPromise = new Promise<void>(resolve => {
      endedResolve = resolve;
    });

    const handle = startOrdisVoiceCapture(prefs, 'en', {
      onParalinguisticCue: cue => cues.push(cue),
      onResult: (text, meta) => {
        finalText = text;
        finalMeta = meta;
      },
      onError: err => {
        throw new Error(`Unexpected capture error: ${err}`);
      },
      onEnd: () => endedResolve?.(),
    });

    await new Promise(resolve => setTimeout(resolve, 15));
    assert.ok(processorCallback !== null);

    const feedChunk = (samples: Float32Array) => {
      processorCallback?.({ inputBuffer: { getChannelData: () => samples } });
    };

    // 1. Sharp single-spike desk click (60ms = 960 samples at 16kHz) followed by 500ms silence must NOT trigger VAD auto-stop
    const clickFrame = new Float32Array(960);
    clickFrame[10] = 0.95;
    clickFrame[11] = -0.9;
    feedChunk(clickFrame);
    for (let i = 0; i < 9; i += 1) {
      feedChunk(new Float32Array(960));
    }
    assert.equal(finalText, '');

    // 2. Three rhythmic laugh bursts (60ms voiced @ 220Hz separated by 120ms valleys) + trailing silence
    const makeVoicedBurst = () => {
      const buf = new Float32Array(960);
      for (let i = 0; i < buf.length; i += 1) {
        buf[i] = 0.14 * Math.sin((2 * Math.PI * 220 * i) / 16000);
      }
      return buf;
    };
    const silent60ms = new Float32Array(960);

    feedChunk(makeVoicedBurst());
    feedChunk(silent60ms);
    feedChunk(silent60ms);
    feedChunk(makeVoicedBurst());
    feedChunk(silent60ms);
    feedChunk(silent60ms);
    feedChunk(makeVoicedBurst());

    assert.deepEqual(cues, ['laugh']);
    assert.equal(handle.lastDetectedParalinguisticCue, 'laugh');

    // Feed 480ms of trailing silence to trigger VAD auto-stop and Whisper transcription
    for (let i = 0; i < 8; i += 1) {
      feedChunk(silent60ms);
    }

    await endedPromise;
    assert.equal(finalText, 'Haha open relic planner');
    assert.equal(finalMeta?.paralinguisticCue, 'laugh');
  } finally {
    if (hadWindow) g.window = origWindow;
    else delete g.window;
    if (hadNavigator) {
      Object.defineProperty(g, 'navigator', {
        configurable: true,
        writable: true,
        value: origNavigator,
      });
    } else {
      delete g.navigator;
    }
    if (hadFetch) g.fetch = origFetch;
    else delete g.fetch;
  }
});

test('offline voice pack Tauri wrappers return clean non-native fallbacks', async () => {
  const status = await getOrdisVoicePackStatus();
  assert.equal(status.installed, false);
  assert.equal(status.engineKind, 'sapi_cephalon_dsp');
  assert.equal(status.downloading, false);

  const dl = await downloadOrdisVoicePack('hf_mirror');
  assert.equal(dl.installed, false);
  assert.ok(typeof dl.error === 'string' && dl.error.length > 0);

  const removed = await removeOrdisVoicePack();
  assert.equal(removed.installed, false);

  const staged = normalizeVoicePackStatusPayload({
    installed: true,
    packDir: 'C:\\Users\\Test\\voice-packs',
    engineKind: 'silero_vad_onnx',
    totalBytes: 1_820_000,
    downloading: false,
    progressPct: 100,
    error: 'ERR::ORDIS_VOICE_PACK_DOWNLOAD_FAILED::{"detail":"HTTP 502"}',
  });
  assert.equal(staged.installed, true);
  assert.equal(staged.engineKind, 'silero_vad_onnx');
  assert.equal(staged.totalBytes, 1_820_000);
  assert.equal(staged.error, 'ERR::ORDIS_VOICE_PACK_DOWNLOAD_FAILED::{"detail":"HTTP 502"}');
});

test('speakOrdisText synthesizes Gemini 3.8 TTS Interactions JSON WAV and probes Gemini endpoints', async () => {
  const tinyWavB64 = Buffer.from(makeTinyWavBytes()).toString('base64');

  await withMockBrowserVoiceEnv(async ({ fetchCalls, setFetchHandler }) => {
    setFetchHandler(async url => {
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ models: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const payload = {
        id: 'int_test_1',
        steps: [
          {
            type: 'model_output',
            content: [{ type: 'audio', mime_type: 'audio/wav', data: tinyWavB64 }],
          },
        ],
      };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const prefs = {
      ...defaultOrdisVoicePrefs(),
      ttsEnabled: true,
      ...buildTtsProviderSwitchPatch('gemini_tts'),
      ttsBaseUrl: 'http://127.0.0.1:8788/v1beta',
    };

    const played: Array<{ text: string; glitch: boolean; mood: string }> = [];
    await speakOrdisText(
      '指挥官好，【准备彻底粉碎一切】随时待命！',
      prefs,
      'zh',
      {
        onSegmentPlayStart: seg => {
          played.push({ text: seg.text, glitch: seg.glitch, mood: seg.mood });
        },
      },
    );

    assert.equal(played.length, 3);
    assert.equal(played[0].glitch, false);
    assert.equal(played[1].glitch, true);
    assert.equal(played[2].glitch, false);
    assert.equal(fetchCalls.length, 3);
    assert.equal(fetchCalls[0].url, 'http://127.0.0.1:8788/v1beta/interactions');

    const normalBody = JSON.parse(fetchCalls[0].body) as {
      model: string;
      input: Array<{ content: Array<{ annotations: Array<{ style: string }> }> }>;
    };
    const glitchBody = JSON.parse(fetchCalls[1].body) as {
      input: Array<{ content: Array<{ annotations: Array<{ style: string }> }> }>;
    };
    assert.equal(normalBody.model, 'gemini-3.8-flash-tts');
    assert.notEqual(
      normalBody.input[0].content[0].annotations[0].style,
      glitchBody.input[0].content[0].annotations[0].style,
    );

    const probe = await probeLocalVoiceService(
      'http://127.0.0.1:8788/v1beta',
      'gemini_tts',
      'en',
    );
    assert.equal(probe.ok, true);
    assert.equal(fetchCalls[3].url, 'http://127.0.0.1:8788/v1beta/models');
  });
});

test('cloud TTS auto-falls back to local synthesizer on HTTP 429 when ttsCloudFallbackLocal is enabled', async () => {
  const localWav = makeTinyWavBytes();

  await withMockBrowserVoiceEnv(async ({ setFetchHandler }) => {
    setFetchHandler(async () => {
      return new Response(JSON.stringify({ error: { code: 429, message: 'Quota exceeded' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const fallbackCalls: string[] = [];
    const basePrefs = {
      ...defaultOrdisVoicePrefs(),
      ttsEnabled: true,
      ...buildTtsProviderSwitchPatch('gemini_tts'),
      ttsBaseUrl: 'http://127.0.0.1:8788/v1beta',
      ttsCloudFallbackLocal: true,
    };

    // 1. Enabled fallback recovers seamlessly on HTTP 429
    await speakOrdisText('指挥官，系统一切正常。', basePrefs, 'zh', {
      localFallbackSynth: async text => {
        fallbackCalls.push(text);
        return localWav;
      },
    });
    assert.equal(fallbackCalls.length, 1);

    // 2. Disabled fallback surfaces the HTTP 429 error directly
    await assert.rejects(
      () =>
        speakOrdisText(
          '指挥官，系统一切正常。',
          { ...basePrefs, ttsCloudFallbackLocal: false },
          'zh',
          {
            localFallbackSynth: async text => {
              fallbackCalls.push(text);
              return localWav;
            },
          },
        ),
      /429/,
    );
    assert.equal(fallbackCalls.length, 1);

    // 3. Fallback prefers installed offline Sherpa-ONNX neural TTS before Windows SAPI
    const order: string[] = [];
    await speakOrdisText('指挥官，离线神经语音接管播报。', basePrefs, 'zh', {
      sherpaOfflineSynth: async () => {
        order.push('sherpa');
        return localWav;
      },
      localFallbackSynth: async () => {
        order.push('sapi');
        return localWav;
      },
    });
    assert.deepEqual(order, ['sherpa']);

    // 4. If offline Sherpa is unavailable, seamlessly falls through to Windows SAPI
    const order2: string[] = [];
    await speakOrdisText('指挥官，回退至系统语音。', basePrefs, 'zh', {
      sherpaOfflineSynth: async () => {
        order2.push('sherpa_err');
        throw new Error('not installed');
      },
      localFallbackSynth: async () => {
        order2.push('sapi');
        return localWav;
      },
    });
    assert.deepEqual(order2, ['sherpa_err', 'sapi']);
  });
});

test('built-in Sherpa-ONNX offline TTS synthesizes with zero HTTP calls and voice pack status normalizes component flags', async () => {
  const localWav = makeTinyWavBytes();

  const status = normalizeVoicePackStatusPayload({
    installed: true,
    packDir: 'C:\\Users\\Test\\voice-packs',
    engineKind: 'sherpa_onnx',
    totalBytes: 345_000_000,
    downloading: true,
    progressPct: 48.6,
    error: null,
    runtimeInstalled: true,
    ttsInstalled: true,
    sttInstalled: false,
    stageLabel: 'stt',
  });
  assert.equal(status.runtimeInstalled, true);
  assert.equal(status.ttsInstalled, true);
  assert.equal(status.sttInstalled, false);
  assert.equal(status.stageLabel, 'stt');

  await withMockBrowserVoiceEnv(async ({ fetchCalls }) => {
    const sherpaCalls: Array<{ text: string; voice: string; rate: number }> = [];
    const prefs = {
      ...defaultOrdisVoicePrefs(),
      ttsEnabled: true,
      ...buildTtsProviderSwitchPatch('sherpa_onnx_local'),
      ttsVoice: '58',
    };

    await speakOrdisText('指挥官，本地离线神经语音已就绪。', prefs, 'zh', {
      sherpaOfflineSynth: async (text, voice, rate) => {
        sherpaCalls.push({ text, voice, rate });
        return localWav;
      },
    });

    assert.equal(fetchCalls.length, 0);
    assert.equal(sherpaCalls.length, 1);
    assert.equal(sherpaCalls[0].voice, '58');
  });
});

test('ORDIS-35: probeLocalVoiceService never sends cloud voice DPAPI sentinels to loopback voice services', async () => {
  const seenHeaders: Array<{ url: string; headers: Record<string, string> }> = [];
  await withMockBrowserVoiceEnv(async ({ setFetchHandler }) => {
    setFetchHandler(async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenHeaders.push({ url, headers: { ...headers } });
      return new Response('{"ok":true}', { status: 200 });
    });

    const p1 = await probeLocalVoiceService('http://127.0.0.1:8789', 'ordis_voice', 'en');
    const p2 = await probeLocalVoiceService('http://127.0.0.1:8080', 'fish_speech', 'en');
    const p3 = await probeLocalVoiceService('http://127.0.0.1:8790/v1', 'sherpa_onnx', 'en');
    const p4 = await probeLocalVoiceService('http://127.0.0.1:8000/v1', 'whisper', 'en');

    assert.equal(p1.ok, true);
    assert.equal(p2.ok, true);
    assert.equal(p3.ok, true);
    assert.equal(p4.ok, true);
    assert.equal(seenHeaders.length, 4);
    for (const call of seenHeaders) {
      assert.equal(call.headers.Authorization, undefined, `Unexpected Authorization on ${call.url}`);
      assert.equal(call.headers['x-goog-api-key'], undefined, `Unexpected Gemini key on ${call.url}`);
    }
  });
});
