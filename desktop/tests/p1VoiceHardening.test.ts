import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTtsProviderSwitchPatch,
  defaultOrdisVoicePrefs,
  encodePcm16Wav,
} from '../src/ordisVoiceModel.ts';
import {
  clearOrdisTtsCache,
  createOrdisSpeechStreamer,
  enqueueOrdisVoiceAlert,
  speakOrdisText,
  startOrdisVoiceCapture,
  startOrdisWakeWordListener,
  stopOrdisSpeech,
} from '../src/ordisVoiceRuntime.ts';

const LABELS = ['Alpha', 'Bravo', 'Charlie', 'Hotel', 'Reply', 'Queued'] as const;

function wavForLabel(index: number): Uint8Array {
  const samples = new Float32Array(200 + index * 40);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = 0.3 * Math.sin((2 * Math.PI * 440 * i) / 16000);
  }
  return encodePcm16Wav(samples, 16000, 16000);
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout');
    await sleep(2);
  }
}

class MockNode {
  connect(target: MockNode): MockNode {
    return target;
  }
  disconnect(): void {}
}

class MockParamNode extends MockNode {
  gain = { value: 1 };
  frequency = { value: 1000 };
  Q = { value: 1 };
  type = 'lowpass';
  delayTime = { value: 0 };
  threshold = { value: -14 };
  ratio = { value: 4 };
  fftSize = 256;
  getByteTimeDomainData(buf: Uint8Array): void {
    buf.fill(128);
  }
}

type PlaybackLog = string[];

const playback = {
  log: [] as PlaybackLog,
  labelByLength: new Map<number, string>(),
  playMs: 30,
};

class MockSource extends MockNode {
  buffer: { label?: string } | null = null;
  playbackRate = { value: 1 };
  detune = { value: 0 };
  onended: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  start(): void {
    const label = this.buffer?.label ?? '?';
    playback.log.push(`start:${label}`);
    this.timer = setTimeout(() => {
      this.timer = null;
      playback.log.push(`end:${label}`);
      this.onended?.();
    }, playback.playMs);
  }
  stop(): void {
    playback.log.push(`stop:${this.buffer?.label ?? '?'}`);
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

class MockAudioContext {
  state = 'running';
  currentTime = 0;
  destination = new MockNode();
  async resume(): Promise<void> {}
  async decodeAudioData(buf: ArrayBuffer): Promise<{ label?: string }> {
    return { label: playback.labelByLength.get(buf.byteLength) };
  }
  createBufferSource(): MockSource {
    return new MockSource();
  }
  createGain(): MockParamNode {
    return new MockParamNode();
  }
  createBiquadFilter(): MockParamNode {
    return new MockParamNode();
  }
  createDelay(): MockParamNode {
    return new MockParamNode();
  }
  createDynamicsCompressor(): MockParamNode {
    return new MockParamNode();
  }
  createAnalyser(): MockParamNode {
    return new MockParamNode();
  }
}

function installVoiceEnv(playMs: number) {
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    AudioContext: g.AudioContext,
    fetch: g.fetch,
    hadWindow: 'window' in g,
    hadAudio: 'AudioContext' in g,
    hadFetch: 'fetch' in g,
  };
  const log: PlaybackLog = [];
  const labelByLength = new Map<number, string>();
  playback.log = log;
  playback.labelByLength = labelByLength;
  playback.playMs = playMs;

  g.AudioContext = MockAudioContext;
  g.window = {
    AudioContext: MockAudioContext,
    dispatchEvent: () => true,
    addEventListener() {},
    removeEventListener() {},
  };
  g.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? init.body : '';
    const index = LABELS.findIndex(l => body.includes(l));
    const label = index >= 0 ? LABELS[index] : '?';
    log.push(`fetch:${label}`);
    const wav = wavForLabel(index >= 0 ? index : LABELS.length);
    labelByLength.set(wav.byteLength, label);
    return new Response(wav, { status: 200, headers: { 'Content-Type': 'audio/wav' } });
  };
  clearOrdisTtsCache();

  return {
    log,
    restore() {
      stopOrdisSpeech({ broadcast: false });
      clearOrdisTtsCache();
      if (saved.hadWindow) g.window = saved.window;
      else delete g.window;
      if (saved.hadAudio) g.AudioContext = saved.AudioContext;
      else delete g.AudioContext;
      if (saved.hadFetch) g.fetch = saved.fetch;
      else delete g.fetch;
    },
  };
}

function fishPrefs() {
  return {
    ...defaultOrdisVoicePrefs(),
    ttsEnabled: true,
    ...buildTtsProviderSwitchPatch('fish_speech_local'),
  };
}

function setNavigator(value: unknown): () => void {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
  return () => {
    if (prev) Object.defineProperty(globalThis, 'navigator', prev);
    else delete (globalThis as { navigator?: unknown }).navigator;
  };
}

test('bargeIn:false waits for active streaming reply instead of cutting it', async () => {
  const env = installVoiceEnv(30);
  try {
    const prefs = fishPrefs();
    const played: string[] = [];
    const reply = createOrdisSpeechStreamer({
      prefs,
      lang: 'en',
      onSegmentPlayStart: seg => played.push(seg.text),
    });
    reply.push('Reply first sentence here. Reply second sentence here.');
    await waitFor(() => env.log.includes('start:Reply'));

    const queued = speakOrdisText('Queued note arrives now.', prefs, 'en', { bargeIn: false });
    await reply.finish();
    await queued;

    assert.equal(played.length, 2, 'reply keeps playing every sentence');
    assert.ok(!env.log.some(e => e.startsWith('stop:')), `no source stopped: ${env.log.join(',')}`);
    const lastReplyEnd = env.log.lastIndexOf('end:Reply');
    assert.ok(lastReplyEnd >= 0);
    assert.ok(env.log.indexOf('fetch:Queued') > lastReplyEnd, 'queued speech starts after reply ends');
    assert.ok(env.log.includes('end:Queued'));
  } finally {
    env.restore();
  }
});

test('high alert is not preempted by queued or later normal alerts', async () => {
  const env = installVoiceEnv(40);
  try {
    const prefs = fishPrefs();
    const pA = enqueueOrdisVoiceAlert('Alpha normal alert.', prefs, { priority: 'normal', lang: 'en' });
    await waitFor(() => env.log.includes('start:Alpha'));
    const pB = enqueueOrdisVoiceAlert('Bravo normal alert.', prefs, { priority: 'normal', lang: 'en' });
    const pH = enqueueOrdisVoiceAlert('Hotel urgent alert!', prefs, { priority: 'high', lang: 'en' });
    await waitFor(() => env.log.includes('start:Hotel'));
    const pC = enqueueOrdisVoiceAlert('Charlie normal alert.', prefs, { priority: 'normal', lang: 'en' });
    await Promise.all([pA, pB, pH, pC]);

    const log = env.log;
    assert.ok(log.includes('stop:Alpha'), 'high alert barges in on normal alert');
    assert.ok(!log.includes('stop:Hotel'), `high alert never stopped: ${log.join(',')}`);
    const hotelEnd = log.indexOf('end:Hotel');
    assert.ok(hotelEnd >= 0, 'high alert plays to the end');
    assert.ok(log.indexOf('start:Bravo') > hotelEnd, 'queued normal waits for high alert');
    assert.ok(log.indexOf('start:Charlie') > hotelEnd, 'later normal waits for high alert');
    assert.ok(log.includes('end:Bravo') && log.includes('end:Charlie'));
  } finally {
    env.restore();
  }
});

test('wake-word not-allowed error stops aec mic tracks and clears restart timer', async () => {
  const g = globalThis as Record<string, unknown>;
  const savedWindow = g.window;
  const hadWindow = 'window' in g;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;

  type Rec = {
    onerror: ((ev: { error: string }) => void) | null;
    onend: (() => void) | null;
  };
  const instances: Rec[] = [];
  class MockSpeechRecognition {
    lang = '';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onresult: ((ev: unknown) => void) | null = null;
    onerror: ((ev: { error: string }) => void) | null = null;
    onend: (() => void) | null = null;
    start(): void {
      instances.push(this);
    }
    stop(): void {}
    abort(): void {}
  }

  const trackStops: string[] = [];
  const stream = {
    getTracks: () => [{ stop: () => trackStops.push('mic') }],
  };
  const restoreNavigator = setNavigator({
    mediaDevices: { getUserMedia: async () => stream },
  });

  const restartTimers = new Set<unknown>();
  const cleared = new Set<unknown>();
  (globalThis as { setTimeout: unknown }).setTimeout = ((fn: () => void, ms?: number) => {
    const handle = realSetTimeout(fn, ms);
    if (ms === 350) restartTimers.add(handle);
    return handle;
  }) as typeof setTimeout;
  (globalThis as { clearTimeout: unknown }).clearTimeout = ((handle: ReturnType<typeof setTimeout>) => {
    cleared.add(handle);
    realClearTimeout(handle);
  }) as typeof clearTimeout;

  g.window = {
    SpeechRecognition: MockSpeechRecognition,
    dispatchEvent: () => true,
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    const errors: string[] = [];
    const handle = startOrdisWakeWordListener({
      prefs: { ...defaultOrdisVoicePrefs(), wakeWordEnabled: true, muteOnVoiceChat: false },
      lang: 'en',
      onWakeTriggered: () => {},
      onError: msg => errors.push(msg),
    });
    await sleep(10);
    assert.equal(instances.length, 1);
    const rec = instances[0];

    rec.onend?.();
    assert.equal(restartTimers.size, 1, 'restart scheduled after recognition end');
    rec.onerror?.({ error: 'not-allowed' });

    assert.deepEqual(trackStops, ['mic'], 'aec mic track stopped on permission error');
    for (const t of restartTimers) assert.ok(cleared.has(t), 'restart timer cleared');
    assert.equal(errors.length, 1);

    await sleep(400);
    assert.equal(instances.length, 1, 'no restart after permission error');
    handle.stop();
    assert.deepEqual(trackStops, ['mic']);
  } finally {
    (globalThis as { setTimeout: unknown }).setTimeout = realSetTimeout;
    (globalThis as { clearTimeout: unknown }).clearTimeout = realClearTimeout;
    restoreNavigator();
    if (hadWindow) g.window = savedWindow;
    else delete g.window;
  }
});

test('stop during pending audioWorklet.addModule does not fall through to null capture context', async () => {
  const g = globalThis as Record<string, unknown>;
  const savedWindow = g.window;
  const hadWindow = 'window' in g;
  const savedWorkletNode = g.AudioWorkletNode;
  const hadWorkletNode = 'AudioWorkletNode' in g;

  let rejectAddModule: (err: Error) => void = () => {};
  let addModuleCalled = false;
  let scriptProcessorCalls = 0;
  const trackStops: string[] = [];

  class MockCaptureContext {
    sampleRate = 48000;
    destination = new MockNode();
    audioWorklet = {
      addModule: () => {
        addModuleCalled = true;
        return new Promise<void>((_resolve, reject) => {
          rejectAddModule = reject;
        });
      },
    };
    createMediaStreamSource(): MockNode {
      return new MockNode();
    }
    createGain(): MockParamNode {
      return new MockParamNode();
    }
    createScriptProcessor(): MockNode {
      scriptProcessorCalls += 1;
      return new MockNode();
    }
    async close(): Promise<void> {}
  }

  g.AudioWorkletNode = function MockWorkletNode() {};
  g.window = {
    AudioContext: MockCaptureContext,
    dispatchEvent: () => true,
    addEventListener() {},
    removeEventListener() {},
  };
  const restoreNavigator = setNavigator({
    mediaDevices: {
      getUserMedia: async () => ({ getTracks: () => [{ stop: () => trackStops.push('mic') }] }),
    },
  });

  try {
    const errors: string[] = [];
    let ends = 0;
    const handle = startOrdisVoiceCapture(
      { ...defaultOrdisVoicePrefs(), sttProvider: 'whisper_api' },
      'en',
      {
        onResult: () => {},
        onError: msg => errors.push(msg),
        onEnd: () => {
          ends += 1;
        },
      },
    );
    await waitFor(() => addModuleCalled);
    handle.stop();
    rejectAddModule(new Error('context closed'));
    await sleep(20);

    assert.equal(scriptProcessorCalls, 0, 'no fallback processor on stopped capture');
    assert.ok(
      !errors.some(e => e.includes('Failed to start microphone')),
      `no start failure after stop: ${errors.join(' | ')}`,
    );
    assert.deepEqual(trackStops, ['mic']);
    assert.equal(ends, 1);
  } finally {
    restoreNavigator();
    if (hadWorkletNode) g.AudioWorkletNode = savedWorkletNode;
    else delete g.AudioWorkletNode;
    if (hadWindow) g.window = savedWindow;
    else delete g.window;
  }
});
