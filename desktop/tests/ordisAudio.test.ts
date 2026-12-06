import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDIS_SOUND_PREF_EVENT,
  ORDIS_SOUND_PREF_KEY,
  getOrdisAudioProfile,
  getOrdisSfxDuckFactor,
  parseOrdisSoundEnabled,
  playOrdisSound,
  readOrdisSoundEnabled,
  setOrdisAudioProfile,
  setOrdisSfxDucking,
  writeOrdisSoundEnabled,
  type OrdisSoundAlertAccent,
  type OrdisSoundKind,
} from '../src/ordisAudio.ts';
import { shouldPlayInAppSound } from '../src/notificationSound.ts';

interface ParamCall {
  op: 'set' | 'linear' | 'exp';
  value: number;
  time: number;
}

class MockAudioParam {
  readonly calls: ParamCall[] = [];
  value = 0;

  setValueAtTime(value: number, time: number): this {
    this.value = value;
    this.calls.push({ op: 'set', value, time });
    return this;
  }

  linearRampToValueAtTime(value: number, time: number): this {
    this.value = value;
    this.calls.push({ op: 'linear', value, time });
    return this;
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    assert.ok(value > 0, `exponentialRampToValueAtTime target must be > 0, got ${value}`);
    this.value = value;
    this.calls.push({ op: 'exp', value, time });
    return this;
  }
}

class MockNode {
  readonly connections: MockNode[] = [];

  connect(target: MockNode): MockNode {
    this.connections.push(target);
    return target;
  }
}

class MockGainNode extends MockNode {
  readonly gain = new MockAudioParam();
}

class MockOscillatorNode extends MockNode {
  type: OscillatorType = 'sine';
  readonly frequency = new MockAudioParam();
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class MockBiquadFilterNode extends MockNode {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new MockAudioParam();
  readonly Q = new MockAudioParam();
}

class MockBufferSourceNode extends MockNode {
  buffer: AudioBuffer | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class MockCompressorNode extends MockNode {
  readonly threshold = new MockAudioParam();
  readonly knee = new MockAudioParam();
  readonly ratio = new MockAudioParam();
  readonly attack = new MockAudioParam();
  readonly release = new MockAudioParam();
}

class MockAudioBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly data: Float32Array;

  constructor(channels: number, length: number, sampleRate: number) {
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.data = new Float32Array(length);
  }

  getChannelData(_channel: number): Float32Array {
    return this.data;
  }
}

function createMockAudioContextClass(initialState: AudioContextState = 'running') {
  const instances: MockAudioContextInstance[] = [];

  class MockAudioContextInstance {
    state: AudioContextState = initialState;
    currentTime = 10;
    sampleRate = 48000;
    readonly destination = new MockNode();
    readonly oscillators: MockOscillatorNode[] = [];
    readonly gains: MockGainNode[] = [];
    readonly filters: MockBiquadFilterNode[] = [];
    readonly bufferSources: MockBufferSourceNode[] = [];
    readonly compressors: MockCompressorNode[] = [];
    resumeCalls = 0;

    constructor() {
      instances.push(this);
    }

    async resume(): Promise<void> {
      this.resumeCalls += 1;
      this.state = 'running';
    }

    createOscillator(): MockOscillatorNode {
      const node = new MockOscillatorNode();
      this.oscillators.push(node);
      return node;
    }

    createGain(): MockGainNode {
      const node = new MockGainNode();
      this.gains.push(node);
      return node;
    }

    createBiquadFilter(): MockBiquadFilterNode {
      const node = new MockBiquadFilterNode();
      this.filters.push(node);
      return node;
    }

    createBuffer(channels: number, length: number, sampleRate: number): MockAudioBuffer {
      return new MockAudioBuffer(channels, length, sampleRate);
    }

    createBufferSource(): MockBufferSourceNode {
      const node = new MockBufferSourceNode();
      this.bufferSources.push(node);
      return node;
    }

    createDynamicsCompressor(): MockCompressorNode {
      const node = new MockCompressorNode();
      this.compressors.push(node);
      return node;
    }

    resetRecordedNodes(): void {
      this.oscillators.length = 0;
      this.gains.splice(1); // Keep master gain at index 0.
      this.filters.length = 0;
      this.bufferSources.length = 0;
    }
  }

  return { Ctor: MockAudioContextInstance, instances };
}

class MemoryStorage {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

interface GlobalEnvBackup {
  hadAudioContext: boolean;
  audioContext: unknown;
  hadLocalStorage: boolean;
  localStorage: unknown;
  hadWindow: boolean;
  windowObj: unknown;
}

function withTestGlobals(fn: (env: {
  storage: MemoryStorage;
  dispatchedEvents: Event[];
}) => Promise<void> | void): Promise<void> {
  const g = globalThis as Record<string, unknown>;
  const backup: GlobalEnvBackup = {
    hadAudioContext: 'AudioContext' in g,
    audioContext: g.AudioContext,
    hadLocalStorage: 'localStorage' in g,
    localStorage: g.localStorage,
    hadWindow: 'window' in g,
    windowObj: g.window,
  };

  const storage = new MemoryStorage();
  const dispatchedEvents: Event[] = [];
  const fakeWindow = {
    dispatchEvent(event: Event): boolean {
      dispatchedEvents.push(event);
      return true;
    },
    addEventListener(): void {},
    removeEventListener(): void {},
  };

  g.localStorage = storage;
  g.window = fakeWindow;
  delete g.AudioContext;

  const restore = () => {
    if (backup.hadAudioContext) g.AudioContext = backup.audioContext;
    else delete g.AudioContext;
    if (backup.hadLocalStorage) g.localStorage = backup.localStorage;
    else delete g.localStorage;
    if (backup.hadWindow) g.window = backup.windowObj;
    else delete g.window;
  };

  return Promise.resolve()
    .then(() => fn({ storage, dispatchedEvents }))
    .finally(restore);
}

test('parseOrdisSoundEnabled defaults to true and parses explicit false/true encodings', () => {
  assert.equal(parseOrdisSoundEnabled(null), true);
  assert.equal(parseOrdisSoundEnabled(undefined), true);
  assert.equal(parseOrdisSoundEnabled(''), true);
  assert.equal(parseOrdisSoundEnabled('invalid-value'), true);
  assert.equal(parseOrdisSoundEnabled('true'), true);
  assert.equal(parseOrdisSoundEnabled('1'), true);
  assert.equal(parseOrdisSoundEnabled('on'), true);
  assert.equal(parseOrdisSoundEnabled('{"enabled":true}'), true);

  assert.equal(parseOrdisSoundEnabled('false'), false);
  assert.equal(parseOrdisSoundEnabled('0'), false);
  assert.equal(parseOrdisSoundEnabled('off'), false);
  assert.equal(parseOrdisSoundEnabled(' FALSE '), false);
  assert.equal(parseOrdisSoundEnabled('{"enabled":false}'), false);
});

test('readOrdisSoundEnabled and writeOrdisSoundEnabled persist to localStorage and dispatch sync event', async () => {
  await withTestGlobals(({ storage, dispatchedEvents }) => {
    assert.equal(readOrdisSoundEnabled(), true);

    assert.equal(writeOrdisSoundEnabled(false), false);
    assert.equal(storage.getItem(ORDIS_SOUND_PREF_KEY), 'false');
    assert.equal(readOrdisSoundEnabled(), false);

    assert.equal(dispatchedEvents.length, 1);
    assert.equal(dispatchedEvents[0].type, ORDIS_SOUND_PREF_EVENT);
    const detail = (dispatchedEvents[0] as CustomEvent<{ enabled: boolean }>).detail;
    assert.deepEqual(detail, { enabled: false });

    assert.equal(writeOrdisSoundEnabled(true), true);
    assert.equal(storage.getItem(ORDIS_SOUND_PREF_KEY), 'true');
    assert.equal(readOrdisSoundEnabled(), true);
  });
});

test('playOrdisSound returns false when muted or AudioContext is absent without constructing AudioContext', async () => {
  await withTestGlobals(async () => {
    const { Ctor, instances } = createMockAudioContextClass('running');
    (globalThis as Record<string, unknown>).AudioContext = Ctor;

    writeOrdisSoundEnabled(false);
    const mutedResult = await playOrdisSound('alert', 'fissure');
    assert.equal(mutedResult, false);
    assert.equal(instances.length, 0);

    writeOrdisSoundEnabled(true);
    delete (globalThis as Record<string, unknown>).AudioContext;
    const noAudioResult = await playOrdisSound('void_portal_out');
    assert.equal(noAudioResult, false);
  });
});

test('playOrdisSound resumes suspended AudioContext, routes through DynamicsCompressor, and reuses single context', async () => {
  await withTestGlobals(async () => {
    const { Ctor, instances } = createMockAudioContextClass('suspended');
    (globalThis as Record<string, unknown>).AudioContext = Ctor;
    writeOrdisSoundEnabled(true);

    const first = await playOrdisSound('void_portal_out');
    assert.equal(first, true);
    assert.equal(instances.length, 1);

    const ctx = instances[0];
    assert.equal(ctx.resumeCalls, 1);
    assert.equal(ctx.state, 'running');
    assert.equal(ctx.compressors.length, 1);
    // Master gain connects into compressor which connects into destination.
    assert.equal(ctx.gains[0].connections[0], ctx.compressors[0]);
    assert.equal(ctx.compressors[0].connections[0], ctx.destination);

    // Second call reuses the exact same AudioContext instance.
    const second = await playOrdisSound('void_portal_in');
    assert.equal(second, true);
    assert.equal(instances.length, 1);
    assert.equal(ctx.resumeCalls, 1);
  });
});

test('all OrdisSoundKind patterns respect <= 0.18 peak ceiling and distinct musical structure', async () => {
  await withTestGlobals(async () => {
    const { Ctor, instances } = createMockAudioContextClass('running');
    (globalThis as Record<string, unknown>).AudioContext = Ctor;
    writeOrdisSoundEnabled(true);

    const assertVoiceGainSafety = (maxAllowed = 0.18) => {
      const ctx = instances[0];
      const voiceGains = ctx.gains.slice(1);
      assert.ok(voiceGains.length > 0, 'Expected at least one scheduled voice gain');
      for (const gainNode of voiceGains) {
        for (const call of gainNode.gain.calls) {
          assert.ok(
            call.value <= maxAllowed + 1e-6,
            `Gain ${call.value} exceeded ceiling ${maxAllowed}`,
          );
          assert.ok(call.value > 0, 'Envelope values must stay strictly > 0');
        }
      }
    };

    // 1. void_portal_out: downward resonant lowpass sawtooth fold + downward bandpass vacuum pull + pinch thump
    assert.equal(await playOrdisSound('void_portal_out'), true);
    const ctx = instances[0];
    assertVoiceGainSafety(0.18);
    assert.equal(ctx.bufferSources.length, 1);
    const portalOutNoiseFilter = ctx.filters.find(f => f.type === 'bandpass');
    assert.ok(portalOutNoiseFilter);
    assert.equal(portalOutNoiseFilter.frequency.calls[0].value, 3800);
    assert.equal(portalOutNoiseFilter.frequency.calls[1].value, 240);
    const portalOutLowpass = ctx.filters.find(f => f.type === 'lowpass');
    assert.ok(portalOutLowpass);
    assert.equal(portalOutLowpass.frequency.calls[0].value, 1450);
    assert.equal(portalOutLowpass.frequency.calls[1].value, 140);
    const portalOutOscFreqs = ctx.oscillators.map(osc => osc.frequency.calls[0]?.value ?? 0);
    assert.ok(
      ctx.oscillators.some(
        osc =>
          osc.type === 'sawtooth' &&
          osc.frequency.calls[0]?.value === 340 &&
          osc.frequency.calls[1]?.value === 95,
      ),
    );
    assert.ok(
      ctx.oscillators.some(
        osc =>
          osc.frequency.calls[0]?.value === 220 &&
          osc.frequency.calls[1]?.value === 64,
      ),
    );

    // 2. void_portal_in: upward bandpass tear + upward sawtooth unfold + inharmonic Orokin crystal partials
    ctx.resetRecordedNodes();
    assert.equal(await playOrdisSound('void_portal_in'), true);
    assertVoiceGainSafety(0.18);
    assert.equal(ctx.bufferSources.length, 1);
    const portalInBandpass = ctx.filters.find(f => f.type === 'bandpass');
    assert.ok(portalInBandpass);
    assert.equal(portalInBandpass.frequency.calls[0].value, 260);
    assert.equal(portalInBandpass.frequency.calls[1].value, 3600);
    assert.ok(
      ctx.oscillators.some(
        osc =>
          osc.type === 'sawtooth' &&
          osc.frequency.calls[0]?.value === 165 &&
          osc.frequency.calls[1]?.value === 493.88,
      ),
    );
    const portalInFreqs = ctx.oscillators.map(osc => osc.frequency.calls[0]?.value ?? 0);
    assert.ok(portalInFreqs.includes(659.25));
    assert.ok(portalInFreqs.includes(1816.9));
    assert.ok(portalInFreqs.includes(3562.6));
    assert.equal(
      portalOutOscFreqs.some(f => portalInFreqs.includes(f)),
      false,
      'void_portal_out and void_portal_in should share zero carrier frequencies',
    );

    // 3. scan_complete: rising 480->960 sweep + +0.88s E6->A6 lock-on chime
    ctx.resetRecordedNodes();
    assert.equal(await playOrdisSound('scan_complete'), true);
    assertVoiceGainSafety(0.18);
    assert.ok(
      ctx.oscillators.some(
        osc =>
          osc.frequency.calls[0]?.value === 480 &&
          osc.frequency.calls[1]?.value === 960,
      ),
    );
    const lockNote = ctx.oscillators.find(osc => osc.frequency.calls[0]?.value === 1318.5);
    assert.ok(lockNote && lockNote.startedAt !== null);
    assert.ok(lockNote.startedAt - ctx.currentTime >= 0.88);
    assert.ok(ctx.oscillators.some(osc => osc.frequency.calls[0]?.value === 1760));

    // 4. glitch_micro: ultra-quiet (<= 0.04) 75ms three-step frequency blip
    ctx.resetRecordedNodes();
    assert.equal(await playOrdisSound('glitch_micro'), true);
    assertVoiceGainSafety(0.04);
    assert.equal(ctx.oscillators.length, 1);
    assert.deepEqual(
      ctx.oscillators[0].frequency.calls.map(c => c.value),
      [1480, 620, 1820],
    );

    // 5. alert accents are differentiated across categories and distinct from Void portal chimes
    const accentFreqSignature = new Map<OrdisSoundAlertAccent, number[]>();
    const accents: readonly OrdisSoundAlertAccent[] = [
      'fissure',
      'reward',
      'arbitration',
      'riven',
      'bounty',
      'cycle',
      'conversation',
      'default',
    ];
    for (const accent of accents) {
      ctx.resetRecordedNodes();
      const kind: OrdisSoundKind = 'alert';
      assert.equal(await playOrdisSound(kind, accent), true);
      assertVoiceGainSafety(0.18);
      const freqs = ctx.oscillators.map(osc => osc.frequency.calls[0]?.value ?? 0);
      assert.equal(
        freqs.some(f => portalInFreqs.includes(f)),
        false,
        `alert (${accent}) should not reuse void_portal_in frequencies`,
      );
      accentFreqSignature.set(accent, freqs);
    }

    assert.deepEqual(accentFreqSignature.get('fissure'), accentFreqSignature.get('reward'));
    assert.deepEqual(accentFreqSignature.get('arbitration'), accentFreqSignature.get('riven'));
    assert.deepEqual(accentFreqSignature.get('bounty'), accentFreqSignature.get('cycle'));
    assert.deepEqual(accentFreqSignature.get('bounty'), accentFreqSignature.get('conversation'));
    assert.notDeepEqual(accentFreqSignature.get('fissure'), accentFreqSignature.get('arbitration'));
    assert.notDeepEqual(accentFreqSignature.get('fissure'), accentFreqSignature.get('bounty'));
    assert.notDeepEqual(accentFreqSignature.get('bounty'), accentFreqSignature.get('default'));

    // 6. Phase 2 interactive & defeat SFX cues stay within <= 0.18 peak gain and schedule valid audio nodes
    const phase2Kinds: readonly OrdisSoundKind[] = [
      'idle_glitch',
      'prop_juggle',
      'prop_dunk',
      'screen_bonk',
      'defeat_smug',
      'defeat_comfort',
    ];
    for (const kind of phase2Kinds) {
      ctx.resetRecordedNodes();
      assert.equal(await playOrdisSound(kind), true, `${kind} should play when enabled`);
      assertVoiceGainSafety(0.18);
      assert.ok(
        ctx.oscillators.length + ctx.bufferSources.length > 0,
        `${kind} should schedule at least one audio source`,
      );
    }

    // 7. Steel Essence & Aya gain addition chimes stay within <= 0.18 ceiling with distinct timbres
    ctx.resetRecordedNodes();
    assert.equal(await playOrdisSound('steel_essence_gain'), true);
    assertVoiceGainSafety(0.18);
    assert.equal(ctx.bufferSources.length, 1);
    const steelFreqs = ctx.oscillators.map(osc => osc.frequency.calls[0]?.value ?? 0);
    assert.ok(steelFreqs.includes(587.33) && steelFreqs.includes(1174.66));

    ctx.resetRecordedNodes();
    assert.equal(await playOrdisSound('aya_gain'), true);
    assertVoiceGainSafety(0.18);
    assert.equal(ctx.bufferSources.length, 0);
    const ayaFreqs = ctx.oscillators.map(osc => osc.frequency.calls[0]?.value ?? 0);
    assert.ok(ayaFreqs.includes(783.99) && ayaFreqs.includes(1567.98));
    assert.notDeepEqual(steelFreqs, ayaFreqs);
  });
});

test('shouldPlayInAppSound treats ordis-takeover as a suppressed Windows Toast state', () => {
  const notice = {
    kind: 'fissure',
    deliveryError: null,
    systemState: 'ordis-takeover',
  };
  assert.equal(
    shouldPlayInAppSound(notice, { soundEnabled: true, windowsEnabled: true }, true, true),
    true,
  );
  assert.equal(
    shouldPlayInAppSound(notice, { soundEnabled: false, windowsEnabled: true }, true, true),
    false,
  );
});

test('setOrdisSfxDucking smoothly attenuates and restores the shared SFX master bus', async () => {
  await withTestGlobals(async () => {
    const { Ctor, instances } = createMockAudioContextClass('running');
    (globalThis as Record<string, unknown>).AudioContext = Ctor;
    writeOrdisSoundEnabled(true);

    assert.equal(await playOrdisSound('glitch_micro'), true);
    const masterGain = instances[0].gains[0].gain;

    setOrdisSfxDucking(true, 0.3);
    assert.equal(getOrdisSfxDuckFactor(), 0.3);
    assert.equal(masterGain.calls.at(-1)?.op, 'linear');
    assert.equal(masterGain.calls.at(-1)?.value, 0.3);

    setOrdisSfxDucking(false);
    assert.equal(getOrdisSfxDuckFactor(), 1);
    assert.equal(masterGain.calls.at(-1)?.op, 'linear');
    assert.equal(masterGain.calls.at(-1)?.value, 1);
  });
});

test('relic_crack, scanner_sweep, and shawzin_jam obey mute, <= 0.18 gain ceiling, 5-beat Shawzin frame timing, and per-pet pitch scaling', async () => {
  await withTestGlobals(async () => {
    const { Ctor, instances } = createMockAudioContextClass('running');
    (globalThis as Record<string, unknown>).AudioContext = Ctor;

    const newKinds: readonly OrdisSoundKind[] = ['relic_crack', 'scanner_sweep', 'shawzin_jam'];

    writeOrdisSoundEnabled(false);
    for (const kind of newKinds) {
      assert.equal(await playOrdisSound(kind, 'default', 'daklo'), false);
    }
    assert.equal(instances.length, 0);

    writeOrdisSoundEnabled(true);
    for (const kind of newKinds) {
      if (instances[0]) instances[0].resetRecordedNodes();
      assert.equal(await playOrdisSound(kind), true, `${kind} should play when enabled`);
      const ctx = instances[0];
      const voiceGains = ctx.gains.slice(1);
      assert.ok(voiceGains.length > 0);
      for (const g of voiceGains) {
        for (const call of g.gain.calls) {
          assert.ok(call.value <= 0.18 + 1e-6, `${kind} gain ${call.value} exceeded 0.18`);
          assert.ok(call.value > 0);
        }
      }
    }

    // Verify 5 Shawzin plucks land on base + [0.2, 0.6, 1.0, 1.4, 1.8]s (frames 12, 36, 60, 84, 108 at 60fps)
    const ctx = instances[0];
    ctx.resetRecordedNodes();
    assert.equal(await playOrdisSound('shawzin_jam', 'default', 'sentinel'), true);
    const base = ctx.currentTime + 0.015;
    const triangleStarts = ctx.oscillators
      .filter(osc => osc.type === 'triangle' && osc.startedAt !== null)
      .map(osc => Number(((osc.startedAt ?? 0) - base).toFixed(2)));
    assert.deepEqual(triangleStarts, [0.2, 0.6, 1.0, 1.4, 1.8]);
    const sentinelFirstFreq = ctx.oscillators[0].frequency.calls[0]?.value ?? 0;

    // Verify appearance pitch timbre multiplier: daklo (0.86x) < sentinel (1.0x) < cephalon (1.12x)
    ctx.resetRecordedNodes();
    assert.equal(await playOrdisSound('shawzin_jam', 'default', 'daklo'), true);
    const dakloFirstFreq = ctx.oscillators[0].frequency.calls[0]?.value ?? 0;

    ctx.resetRecordedNodes();
    assert.equal(await playOrdisSound('shawzin_jam', 'default', 'cephalon'), true);
    const cephalonFirstFreq = ctx.oscillators[0].frequency.calls[0]?.value ?? 0;

    assert.ok(dakloFirstFreq < sentinelFirstFreq, `expected Daklo freq ${dakloFirstFreq} < Sentinel ${sentinelFirstFreq}`);
    assert.ok(cephalonFirstFreq > sentinelFirstFreq, `expected Cephalon freq ${cephalonFirstFreq} > Sentinel ${sentinelFirstFreq}`);
  });
});

test('audioProfile setter and per-pet synthesis differentiate daklo, cephalon, and sentinel within 0.18 gain ceiling', async () => {
  await withTestGlobals(async () => {
    const { Ctor, instances } = createMockAudioContextClass('running');
    (globalThis as Record<string, unknown>).AudioContext = Ctor;
    writeOrdisSoundEnabled(true);

    try {
      assert.equal(getOrdisAudioProfile(), 'sentinel');

      // Filtered cue: void_portal_out compares filter cutoff & Q across profiles
      assert.equal(await playOrdisSound('void_portal_out', 'default', 'sentinel'), true);
      const ctx = instances[0];
      const sentinelLp = ctx.filters.find(f => f.type === 'lowpass')!;
      const sentinelLpFreq = sentinelLp.frequency.calls[0].value;
      const sentinelLpQ = sentinelLp.Q.calls[0].value;

      ctx.resetRecordedNodes();
      assert.equal(await playOrdisSound('void_portal_out', 'default', 'daklo'), true);
      const dakloLp = ctx.filters.find(f => f.type === 'lowpass')!;
      const dakloLpFreq = dakloLp.frequency.calls[0].value;
      const dakloLpQ = dakloLp.Q.calls[0].value;

      ctx.resetRecordedNodes();
      assert.equal(await playOrdisSound('void_portal_out', 'default', 'cephalon'), true);
      const cephLp = ctx.filters.find(f => f.type === 'lowpass')!;
      const cephLpFreq = cephLp.frequency.calls[0].value;
      const cephLpQ = cephLp.Q.calls[0].value;

      assert.ok(dakloLpFreq < sentinelLpFreq && sentinelLpFreq < cephLpFreq);
      assert.ok(dakloLpQ < sentinelLpQ && sentinelLpQ < cephLpQ);

      // Default profile setter applies when appearance arg is omitted
      setOrdisAudioProfile('daklo');
      assert.equal(getOrdisAudioProfile(), 'daklo');
      ctx.resetRecordedNodes();
      assert.equal(await playOrdisSound('alert', 'arbitration'), true);
      assert.equal(ctx.oscillators.some(o => o.type === 'square'), false);
      assert.ok(ctx.oscillators.some(o => o.type === 'triangle'));

      setOrdisAudioProfile('cephalon');
      assert.equal(getOrdisAudioProfile(), 'cephalon');
      ctx.resetRecordedNodes();
      assert.equal(await playOrdisSound('glitch_micro'), true);
      assert.equal(ctx.oscillators[0].type, 'square');
      const microBand = ctx.filters.find(f => f.type === 'bandpass');
      assert.ok(microBand && microBand.Q.calls[0].value >= 6);

      // Peak gain safety holds across all four profiles on melodic and signature cues
      for (const profile of ['sentinel', 'daklo', 'cephalon', 'dafeiyu'] as const) {
        setOrdisAudioProfile(profile);
        for (const kind of [
          'scan_complete',
          'alert',
          'relic_crack',
          'aya_gain',
          'idle_glitch',
          'prop_juggle',
          'prop_dunk',
          'shawzin_jam',
        ] as const) {
          ctx.resetRecordedNodes();
          assert.equal(await playOrdisSound(kind, 'fissure'), true);
          for (const g of ctx.gains.slice(1)) {
            for (const call of g.gain.calls) {
              assert.ok(call.value <= 0.18 + 1e-6, `${profile}/${kind} exceeded gain cap`);
              assert.ok(call.value > 0);
            }
          }
        }
      }

      // DaFeiYu-specific synthesis: 1.24x higher pitch on shawzin_jam, metallic iron-pot idle_glitch, bubble glitch_micro
      ctx.resetRecordedNodes();
      assert.equal(await playOrdisSound('shawzin_jam', 'default', 'cephalon'), true);
      const cephShawzinFreq = ctx.oscillators[0].frequency.calls[0]?.value ?? 0;

      ctx.resetRecordedNodes();
      assert.equal(await playOrdisSound('shawzin_jam', 'default', 'dafeiyu'), true);
      const dafeiyuShawzinFreq = ctx.oscillators[0].frequency.calls[0]?.value ?? 0;
      assert.ok(dafeiyuShawzinFreq > cephShawzinFreq);

      ctx.resetRecordedNodes();
      assert.equal(await playOrdisSound('idle_glitch', 'default', 'dafeiyu'), true);
      assert.ok(ctx.oscillators.some(o => o.type === 'triangle'));
      assert.ok(ctx.oscillators.some(o => o.type === 'sine'));

      ctx.resetRecordedNodes();
      assert.equal(await playOrdisSound('glitch_micro', 'default', 'dafeiyu'), true);
      assert.equal(ctx.oscillators[0].type, 'sine');
    } finally {
      setOrdisAudioProfile('sentinel');
    }
  });
});
