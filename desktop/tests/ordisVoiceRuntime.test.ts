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
  createOrdisSpeechStreamer,
  enqueueOrdisVoiceAlert,
  getOrdisTtsCacheStats,
  speakOrdisText,
  stopOrdisSpeech,
  subscribeLocalVoiceLevel,
  type LocalVoiceTelemetry,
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
  const wav = makeTinyWavBytes();

  let fetchHandler = async (_url: string, _init?: RequestInit): Promise<Response> => {
    return new Response(wav, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
  };

  g.AudioContext = MockVoiceAudioContext;
  g.window = {
    AudioContext: MockVoiceAudioContext,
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
    assert.equal(getOrdisSfxDuckFactor(), 1);

    // Barge-in cancellation settles immediately and restores ducking
    const streamer2 = createOrdisSpeechStreamer({ prefs, lang: 'en' });
    streamer2.push('First long sentence for cancellation check. Second sentence follows.');
    const donePromise = streamer2.finish();
    stopOrdisSpeech({ broadcast: false });
    await donePromise;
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
