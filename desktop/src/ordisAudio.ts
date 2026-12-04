import { useCallback, useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { unlockNotificationAudio } from './notificationSound.ts';

export const ORDIS_SOUND_PREF_KEY = 'tennoledger.ordis-sound.v1';
export const ORDIS_SOUND_PREF_EVENT = 'tennoledger-ordis-sound-pref';
const NATIVE_ORDIS_SOUND_SYNC_EVENT = 'ordis-sound-pref-sync';

export type OrdisSoundKind =
  | 'void_portal_out'
  | 'void_portal_in'
  | 'scan_complete'
  | 'alert'
  | 'glitch_micro'
  | 'idle_glitch'
  | 'prop_juggle'
  | 'prop_dunk'
  | 'screen_bonk'
  | 'defeat_smug'
  | 'defeat_comfort';

export type OrdisSoundAlertAccent =
  | 'fissure'
  | 'arbitration'
  | 'bounty'
  | 'reward'
  | 'cycle'
  | 'riven'
  | 'conversation'
  | 'default';

const MAX_PEAK_GAIN = 0.18;
const GAIN_FLOOR = 0.0001;

export function parseOrdisSoundEnabled(raw: string | null | undefined): boolean {
  if (raw == null) return true;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return true;
  if (trimmed === '0' || trimmed === 'false' || trimmed === 'off' || trimmed === 'no') {
    return false;
  }
  if (trimmed === '1' || trimmed === 'true' || trimmed === 'on' || trimmed === 'yes') {
    return true;
  }
  if (trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && 'enabled' in parsed) {
        const flag = (parsed as { enabled?: unknown }).enabled;
        if (typeof flag === 'boolean') return flag;
      }
    } catch {
      return true;
    }
  }
  return true;
}

export function readOrdisSoundEnabled(): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    return parseOrdisSoundEnabled(localStorage.getItem(ORDIS_SOUND_PREF_KEY));
  } catch {
    return true;
  }
}

export function writeOrdisSoundEnabled(enabled: boolean): boolean {
  const next = Boolean(enabled);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(ORDIS_SOUND_PREF_KEY, next ? 'true' : 'false');
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent<{ enabled: boolean }>(ORDIS_SOUND_PREF_EVENT, {
          detail: { enabled: next },
        }),
      );
    } catch {
      // Ignore non-browser test environments.
    }
  }
  if (isTauri()) {
    void emit(NATIVE_ORDIS_SOUND_SYNC_EVENT, { enabled: next }).catch(() => {});
  }
  return next;
}

export function useOrdisSoundEnabled(): readonly [boolean, (enabled: boolean) => void] {
  const [enabled, setEnabledState] = useState<boolean>(readOrdisSoundEnabled);

  useEffect(() => {
    installOrdisAudioUnlock();
    const reload = () => setEnabledState(readOrdisSoundEnabled());
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled?: boolean } | undefined>).detail;
      if (detail && typeof detail.enabled === 'boolean') {
        setEnabledState(detail.enabled);
        return;
      }
      reload();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_SOUND_PREF_KEY || e.key === null) {
        reload();
      }
    };
    window.addEventListener(ORDIS_SOUND_PREF_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offNative = isTauri()
      ? listen<{ enabled?: boolean } | boolean>(NATIVE_ORDIS_SOUND_SYNC_EVENT, event => {
          if (disposed) return;
          if (typeof event.payload === 'boolean') {
            setEnabledState(event.payload);
          } else if (event.payload && typeof event.payload.enabled === 'boolean') {
            setEnabledState(event.payload.enabled);
          } else {
            reload();
          }
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_SOUND_PREF_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, []);

  const setEnabled = useCallback((next: boolean) => {
    const persisted = writeOrdisSoundEnabled(next);
    setEnabledState(persisted);
  }, []);

  return [enabled, setEnabled] as const;
}

type AudioContextConstructor = typeof AudioContext;

interface GlobalWithAudio {
  AudioContext?: AudioContextConstructor;
  webkitAudioContext?: AudioContextConstructor;
}

interface AudioEngineBus {
  ctx: AudioContext;
  ctor: AudioContextConstructor;
  master: GainNode;
  noiseBuffer: AudioBuffer | null;
}

let sharedBus: AudioEngineBus | null = null;
let audioUnlockInstalled = false;
let sfxDuckFactor = 1;

export function getOrdisSfxDuckFactor(): number {
  return sfxDuckFactor;
}

/**
 * Smoothly ducks or restores the procedural Ordis SFX master bus when Ordis TTS is speaking.
 */
export function setOrdisSfxDucking(ducked: boolean, duckGain = 0.32): void {
  const safeTarget = ducked
    ? Math.min(1, Math.max(0.05, Number.isFinite(duckGain) ? duckGain : 0.32))
    : 1;
  sfxDuckFactor = safeTarget;
  if (!sharedBus || sharedBus.ctx.state === 'closed') return;
  try {
    const { ctx, master } = sharedBus;
    const now = ctx.currentTime;
    const param = master.gain as AudioParam & { cancelScheduledValues?: (t: number) => AudioParam };
    if (typeof param.cancelScheduledValues === 'function') {
      param.cancelScheduledValues(now);
    }
    param.setValueAtTime(Math.max(GAIN_FLOOR, param.value || 1), now);
    param.linearRampToValueAtTime(safeTarget, now + (ducked ? 0.06 : 0.18));
  } catch {
    // Ignore audio context state errors in headless/test environments.
  }
}

function clampPeak(peak: number): number {
  if (!Number.isFinite(peak) || peak <= GAIN_FLOOR) return GAIN_FLOOR;
  return Math.min(MAX_PEAK_GAIN, peak);
}

function buildNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
  if (typeof ctx.createBuffer !== 'function') return null;
  try {
    const sampleRate = Math.max(8000, Math.round(ctx.sampleRate || 44100));
    const buffer = ctx.createBuffer(1, sampleRate, sampleRate);
    const channel = buffer.getChannelData(0);
    // Deterministic PRNG keeps procedural noise smooth and reproducible in tests.
    let seed = 0x9e3779b9;
    for (let i = 0; i < channel.length; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      channel[i] = (seed / 0xffffffff) * 2 - 1;
    }
    return buffer;
  } catch {
    return null;
  }
}

function resolveAudioBus(): AudioEngineBus | null {
  if (typeof globalThis === 'undefined') return null;
  const host = globalThis as GlobalWithAudio;
  const Ctor = host.AudioContext ?? host.webkitAudioContext;
  if (typeof Ctor !== 'function') return null;
  if (sharedBus && sharedBus.ctor === Ctor && sharedBus.ctx.state !== 'closed') {
    return sharedBus;
  }
  try {
    const ctx = new Ctor();
    const master = ctx.createGain();
    master.gain.setValueAtTime(sfxDuckFactor, ctx.currentTime);
    if (typeof ctx.createDynamicsCompressor === 'function') {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-16, ctx.currentTime);
      comp.knee.setValueAtTime(18, ctx.currentTime);
      comp.ratio.setValueAtTime(6, ctx.currentTime);
      comp.attack.setValueAtTime(0.004, ctx.currentTime);
      comp.release.setValueAtTime(0.14, ctx.currentTime);
      master.connect(comp);
      comp.connect(ctx.destination);
    } else {
      master.connect(ctx.destination);
    }
    sharedBus = {
      ctx,
      ctor: Ctor,
      master,
      noiseBuffer: buildNoiseBuffer(ctx),
    };
    return sharedBus;
  } catch {
    return null;
  }
}

function unlockOrdisAudio(): void {
  unlockNotificationAudio();
  const bus = resolveAudioBus();
  if (bus && bus.ctx.state === 'suspended') {
    void bus.ctx.resume().catch(() => {});
  }
}

function installOrdisAudioUnlock(): void {
  if (audioUnlockInstalled || typeof window === 'undefined') return;
  audioUnlockInstalled = true;
  const wake = () => {
    unlockOrdisAudio();
  };
  window.addEventListener('pointerdown', wake, { passive: true });
  window.addEventListener('keydown', wake, { passive: true });
}

interface ToneSpec {
  type: OscillatorType;
  freqStart: number;
  freqEnd?: number;
  start: number;
  attack: number;
  duration: number;
  peak: number;
  reverseEnvelope?: boolean;
}

function applyGainEnvelope(
  gain: AudioParam,
  startAt: number,
  attack: number,
  duration: number,
  peak: number,
  reverseEnvelope?: boolean,
): number {
  const safePeak = clampPeak(peak);
  const endAt = startAt + Math.max(attack + 0.015, duration);
  gain.setValueAtTime(GAIN_FLOOR, startAt);
  if (reverseEnvelope) {
    const peakAt = Math.min(endAt - 0.012, startAt + Math.max(0.02, attack));
    gain.exponentialRampToValueAtTime(safePeak, peakAt);
    gain.exponentialRampToValueAtTime(GAIN_FLOOR, endAt);
  } else {
    const attackEnd = startAt + Math.max(0.005, attack);
    gain.linearRampToValueAtTime(safePeak, attackEnd);
    gain.exponentialRampToValueAtTime(GAIN_FLOOR, endAt);
  }
  return endAt;
}

function scheduleTone(bus: AudioEngineBus, base: number, spec: ToneSpec): void {
  const { ctx, master } = bus;
  const startAt = base + spec.start;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = spec.type;
  osc.frequency.setValueAtTime(spec.freqStart, startAt);

  const endAt = applyGainEnvelope(
    gain.gain,
    startAt,
    spec.attack,
    spec.duration,
    spec.peak,
    spec.reverseEnvelope,
  );
  if (spec.freqEnd !== undefined && spec.freqEnd > 0 && spec.freqEnd !== spec.freqStart) {
    osc.frequency.exponentialRampToValueAtTime(spec.freqEnd, endAt);
  }

  osc.connect(gain);
  gain.connect(master);
  osc.start(startAt);
  osc.stop(endAt + 0.025);
}

interface FilteredToneSpec extends ToneSpec {
  filterType: BiquadFilterType;
  filterFreqStart: number;
  filterFreqEnd?: number;
  q: number;
}

function scheduleFilteredTone(bus: AudioEngineBus, base: number, spec: FilteredToneSpec): void {
  const { ctx, master } = bus;
  if (typeof ctx.createBiquadFilter !== 'function') {
    scheduleTone(bus, base, spec);
    return;
  }
  const startAt = base + spec.start;

  const osc = ctx.createOscillator();
  osc.type = spec.type;
  osc.frequency.setValueAtTime(spec.freqStart, startAt);

  const filter = ctx.createBiquadFilter();
  filter.type = spec.filterType;
  filter.Q.setValueAtTime(spec.q, startAt);
  filter.frequency.setValueAtTime(spec.filterFreqStart, startAt);

  const gain = ctx.createGain();
  const endAt = applyGainEnvelope(
    gain.gain,
    startAt,
    spec.attack,
    spec.duration,
    spec.peak,
    spec.reverseEnvelope,
  );
  if (spec.freqEnd !== undefined && spec.freqEnd > 0 && spec.freqEnd !== spec.freqStart) {
    osc.frequency.exponentialRampToValueAtTime(spec.freqEnd, endAt);
  }
  if (
    spec.filterFreqEnd !== undefined &&
    spec.filterFreqEnd > 0 &&
    spec.filterFreqEnd !== spec.filterFreqStart
  ) {
    filter.frequency.exponentialRampToValueAtTime(spec.filterFreqEnd, endAt);
  }

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(master);
  osc.start(startAt);
  osc.stop(endAt + 0.025);
}

interface NoiseSweepSpec {
  start: number;
  attack: number;
  duration: number;
  peak: number;
  freqStart: number;
  freqEnd: number;
  q: number;
  reverseEnvelope?: boolean;
}

function scheduleNoiseSweep(bus: AudioEngineBus, base: number, spec: NoiseSweepSpec): void {
  const { ctx, master, noiseBuffer } = bus;
  if (
    !noiseBuffer ||
    typeof ctx.createBufferSource !== 'function' ||
    typeof ctx.createBiquadFilter !== 'function'
  ) {
    return;
  }
  const startAt = base + spec.start;

  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.setValueAtTime(spec.q, startAt);
  filter.frequency.setValueAtTime(spec.freqStart, startAt);

  const gain = ctx.createGain();
  const endAt = applyGainEnvelope(
    gain.gain,
    startAt,
    Math.max(0.008, spec.attack),
    spec.duration,
    spec.peak,
    spec.reverseEnvelope,
  );
  filter.frequency.exponentialRampToValueAtTime(spec.freqEnd, endAt);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(master);
  source.start(startAt);
  source.stop(endAt + 0.025);
}

function playVoidPortalOut(bus: AudioEngineBus, base: number): void {
  // Reverse spatial implosion: resonant lowpass sawtooth fold shutting down cleanly (zero bright chime).
  scheduleFilteredTone(bus, base, {
    type: 'sawtooth',
    freqStart: 340,
    freqEnd: 95,
    filterType: 'lowpass',
    filterFreqStart: 1450,
    filterFreqEnd: 140,
    q: 7.5,
    start: 0,
    attack: 0.27,
    duration: 0.31,
    peak: 0.125,
    reverseEnvelope: true,
  });
  // Reverse-swell vacuum suction sweeping downward into closure.
  scheduleNoiseSweep(bus, base, {
    start: 0,
    attack: 0.26,
    duration: 0.3,
    peak: 0.115,
    freqStart: 3800,
    freqEnd: 240,
    q: 3.2,
    reverseEnvelope: true,
  });
  // Dry sub-mid collapse snap at closure.
  scheduleTone(bus, base, {
    type: 'triangle',
    freqStart: 220,
    freqEnd: 64,
    start: 0.285,
    attack: 0.008,
    duration: 0.075,
    peak: 0.135,
  });
}

function playVoidPortalIn(bus: AudioEngineBus, base: number): void {
  // Instant upward tear whoosh (260Hz -> 3600Hz).
  scheduleNoiseSweep(bus, base, {
    start: 0,
    attack: 0.014,
    duration: 0.34,
    peak: 0.095,
    freqStart: 260,
    freqEnd: 3600,
    q: 2.4,
  });
  // Upward resonant unfold glide opening from low Void slit.
  scheduleFilteredTone(bus, base, {
    type: 'sawtooth',
    freqStart: 165,
    freqEnd: 493.88,
    filterType: 'lowpass',
    filterFreqStart: 400,
    filterFreqEnd: 2600,
    q: 4.5,
    start: 0.006,
    attack: 0.014,
    duration: 0.24,
    peak: 0.075,
  });
  // Inharmonic Orokin crystal tuning-fork partials (1 : 2.756 : 5.404 + subtle shimmer beat).
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 659.25,
    start: 0.018,
    attack: 0.008,
    duration: 0.48,
    peak: 0.088,
  });
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 663.5,
    start: 0.02,
    attack: 0.01,
    duration: 0.44,
    peak: 0.036,
  });
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 1816.9,
    start: 0.018,
    attack: 0.008,
    duration: 0.36,
    peak: 0.048,
  });
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 3562.6,
    start: 0.024,
    attack: 0.008,
    duration: 0.24,
    peak: 0.024,
  });
}

function playScanComplete(bus: AudioEngineBus, base: number): void {
  // Smooth rising Synthesis Scanner harmonic sweep (480Hz -> 960Hz, 0.38s).
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 480,
    freqEnd: 960,
    start: 0,
    attack: 0.035,
    duration: 0.38,
    peak: 0.065,
  });
  scheduleTone(bus, base, {
    type: 'triangle',
    freqStart: 960,
    freqEnd: 1920,
    start: 0.015,
    attack: 0.04,
    duration: 0.36,
    peak: 0.022,
  });
  // Crisp two-note precision lock-on chime at +0.88s (E6 -> A6).
  scheduleTone(bus, base, {
    type: 'triangle',
    freqStart: 1318.5,
    start: 0.88,
    attack: 0.01,
    duration: 0.24,
    peak: 0.078,
  });
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 1760,
    start: 0.99,
    attack: 0.01,
    duration: 0.36,
    peak: 0.09,
  });
  scheduleTone(bus, base, {
    type: 'triangle',
    freqStart: 1760,
    start: 0.99,
    attack: 0.012,
    duration: 0.28,
    peak: 0.028,
  });
}

function playAlert(bus: AudioEngineBus, base: number, accent: OrdisSoundAlertAccent): void {
  if (accent === 'fissure' || accent === 'reward') {
    // Crisp Orokin metallic dual-bell ping (B5 -> F#6 with inharmonic bell partial).
    scheduleTone(bus, base, {
      type: 'triangle',
      freqStart: 987.77,
      start: 0,
      attack: 0.008,
      duration: 0.22,
      peak: 0.092,
    });
    scheduleTone(bus, base, {
      type: 'sine',
      freqStart: 2722,
      start: 0,
      attack: 0.008,
      duration: 0.12,
      peak: 0.036,
    });
    scheduleTone(bus, base, {
      type: 'sine',
      freqStart: 1479.98,
      start: 0.14,
      attack: 0.008,
      duration: 0.38,
      peak: 0.105,
    });
    scheduleTone(bus, base, {
      type: 'sine',
      freqStart: 2959.96,
      start: 0.14,
      attack: 0.008,
      duration: 0.22,
      peak: 0.028,
    });
    return;
  }

  if (accent === 'arbitration' || accent === 'riven') {
    // Urgent tactical triple-staccato radar lock-on (880Hz x2 -> 1108.73Hz).
    const pulses = [
      { freq: 880, offset: 0, duration: 0.068, peak: 0.098 },
      { freq: 880, offset: 0.105, duration: 0.068, peak: 0.098 },
      { freq: 1108.73, offset: 0.21, duration: 0.16, peak: 0.115 },
    ];
    for (const pulse of pulses) {
      scheduleFilteredTone(bus, base, {
        type: 'square',
        freqStart: pulse.freq,
        filterType: 'bandpass',
        filterFreqStart: 1600,
        q: 3.5,
        start: pulse.offset,
        attack: 0.006,
        duration: pulse.duration,
        peak: pulse.peak,
      });
    }
    return;
  }

  if (accent === 'bounty' || accent === 'cycle' || accent === 'conversation') {
    // Warm Orbiter intercom click + F5 -> C6 fifth chime.
    scheduleNoiseSweep(bus, base, {
      start: 0,
      attack: 0.008,
      duration: 0.028,
      peak: 0.045,
      freqStart: 2200,
      freqEnd: 1800,
      q: 3.0,
    });
    scheduleTone(bus, base, {
      type: 'triangle',
      freqStart: 698.46,
      start: 0.022,
      attack: 0.012,
      duration: 0.18,
      peak: 0.072,
    });
    scheduleTone(bus, base, {
      type: 'sine',
      freqStart: 1046.5,
      start: 0.115,
      attack: 0.012,
      duration: 0.3,
      peak: 0.078,
    });
    return;
  }

  // Clean Cephalon double-chirp + poised confirmation bell (1120->1680Hz chirp + 1046.5Hz).
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 1120,
    freqEnd: 1680,
    start: 0,
    attack: 0.008,
    duration: 0.038,
    peak: 0.055,
  });
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 1046.5,
    start: 0.055,
    attack: 0.008,
    duration: 0.26,
    peak: 0.088,
  });
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 2093,
    start: 0.055,
    attack: 0.008,
    duration: 0.16,
    peak: 0.024,
  });
}

function playGlitchMicro(bus: AudioEngineBus, base: number): void {
  // Ultra-subtle 75ms digital micro-blip (0.035 peak, 1480Hz -> 620Hz -> 1820Hz).
  const { ctx, master } = bus;
  const startAt = base;
  const endAt = startAt + 0.075;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(1480, startAt);
  osc.frequency.setValueAtTime(620, startAt + 0.022);
  osc.frequency.setValueAtTime(1820, startAt + 0.046);

  gain.gain.setValueAtTime(GAIN_FLOOR, startAt);
  gain.gain.linearRampToValueAtTime(0.035, startAt + 0.006);
  gain.gain.linearRampToValueAtTime(0.024, startAt + 0.052);
  gain.gain.exponentialRampToValueAtTime(GAIN_FLOOR, endAt);

  osc.connect(gain);
  gain.connect(master);
  osc.start(startAt);
  osc.stop(endAt + 0.02);
}

function playIdleGlitch(bus: AudioEngineBus, base: number): void {
  // f0: short bandpass static crack + stepped pitch stutter, f33 (0.55s): servo double-chirp reboot.
  scheduleNoiseSweep(bus, base, {
    start: 0,
    attack: 0.008,
    duration: 0.065,
    peak: 0.052,
    freqStart: 2600,
    freqEnd: 900,
    q: 3.4,
  });
  scheduleFilteredTone(bus, base, {
    type: 'square',
    freqStart: 1320,
    freqEnd: 460,
    filterType: 'bandpass',
    filterFreqStart: 1500,
    q: 3.2,
    start: 0.02,
    attack: 0.006,
    duration: 0.09,
    peak: 0.048,
  });
  scheduleTone(bus, base, {
    type: 'triangle',
    freqStart: 540,
    freqEnd: 1180,
    start: 0.14,
    attack: 0.008,
    duration: 0.07,
    peak: 0.044,
  });
  // Double head-shake recovery chirp at +0.55s.
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 880,
    freqEnd: 1120,
    start: 0.55,
    attack: 0.008,
    duration: 0.075,
    peak: 0.052,
  });
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 1046.5,
    freqEnd: 1318.5,
    start: 0.68,
    attack: 0.008,
    duration: 0.095,
    peak: 0.058,
  });
}

function playPropJuggle(bus: AudioEngineBus, base: number): void {
  // Light rhythmic crystalline/metallic toss pips synced to Figure-8 inner launches across 2.4s.
  const beats = [
    { offset: 0.14, f0: 960, f1: 1280 },
    { offset: 0.54, f0: 1080, f1: 1420 },
    { offset: 0.94, f0: 990, f1: 1320 },
    { offset: 1.34, f0: 1120, f1: 1480 },
    { offset: 1.74, f0: 1020, f1: 1360 },
  ];
  for (const beat of beats) {
    scheduleTone(bus, base, {
      type: 'triangle',
      freqStart: beat.f0,
      freqEnd: beat.f1,
      start: beat.offset,
      attack: 0.006,
      duration: 0.06,
      peak: 0.042,
    });
  }
}

function playPropDunk(bus: AudioEngineBus, base: number): void {
  // f3 (0.05s): Grineer steel hoop deploy clank.
  scheduleFilteredTone(bus, base, {
    type: 'sawtooth',
    freqStart: 185,
    freqEnd: 82,
    filterType: 'lowpass',
    filterFreqStart: 620,
    filterFreqEnd: 220,
    q: 3.5,
    start: 0.05,
    attack: 0.008,
    duration: 0.14,
    peak: 0.082,
  });
  // f25 (0.42s): upward shot release whoosh.
  scheduleNoiseSweep(bus, base, {
    start: 0.42,
    attack: 0.015,
    duration: 0.16,
    peak: 0.045,
    freqStart: 650,
    freqEnd: 2100,
    q: 2.2,
  });
  // f63 (1.05s): metallic steel chain-link net swish + bright green-lamp score chime.
  scheduleNoiseSweep(bus, base, {
    start: 1.05,
    attack: 0.012,
    duration: 0.19,
    peak: 0.072,
    freqStart: 3600,
    freqEnd: 1350,
    q: 3.8,
  });
  scheduleTone(bus, base, {
    type: 'triangle',
    freqStart: 1046.5,
    start: 1.08,
    attack: 0.008,
    duration: 0.18,
    peak: 0.078,
  });
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 1567.98,
    start: 1.18,
    attack: 0.008,
    duration: 0.3,
    peak: 0.088,
  });
}

function playScreenBonk(bus: AudioEngineBus, base: number): void {
  // f11 (0.18s): fast Doppler rush toward camera.
  scheduleNoiseSweep(bus, base, {
    start: 0.18,
    attack: 0.02,
    duration: 0.16,
    peak: 0.058,
    freqStart: 420,
    freqEnd: 2500,
    q: 2.4,
  });
  // f21 (0.35s): muted glass thud + high-Q hairline glass crackle.
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 155,
    freqEnd: 52,
    start: 0.35,
    attack: 0.006,
    duration: 0.12,
    peak: 0.135,
  });
  scheduleNoiseSweep(bus, base, {
    start: 0.35,
    attack: 0.008,
    duration: 0.065,
    peak: 0.072,
    freqStart: 4800,
    freqEnd: 2100,
    q: 4.6,
  });
  // f33 (0.55s): comedic slow rubbery slide squeak down glass.
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 620,
    freqEnd: 330,
    start: 0.56,
    attack: 0.03,
    duration: 0.42,
    peak: 0.038,
  });
  // f83 (1.38s): embarrassed shake-off recovery chirp.
  scheduleTone(bus, base, {
    type: 'triangle',
    freqStart: 820,
    freqEnd: 1180,
    start: 1.38,
    attack: 0.008,
    duration: 0.11,
    peak: 0.052,
  });
}

function playDefeatSmug(bus: AudioEngineBus, base: number): void {
  // Playful mischievous descending-rising Cephalon smirk chirp.
  scheduleTone(bus, base, {
    type: 'triangle',
    freqStart: 987.77,
    freqEnd: 783.99,
    start: 0,
    attack: 0.008,
    duration: 0.12,
    peak: 0.068,
  });
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 880,
    freqEnd: 1244.51,
    start: 0.12,
    attack: 0.008,
    duration: 0.19,
    peak: 0.072,
  });
}

function playDefeatComfort(bus: AudioEngineBus, base: number): void {
  // Warm gentle Orokin major-sixth swell (C5 -> E5 -> A5).
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 523.25,
    start: 0,
    attack: 0.028,
    duration: 0.36,
    peak: 0.068,
  });
  scheduleTone(bus, base, {
    type: 'sine',
    freqStart: 659.25,
    start: 0.07,
    attack: 0.028,
    duration: 0.38,
    peak: 0.064,
  });
  scheduleTone(bus, base, {
    type: 'triangle',
    freqStart: 880,
    start: 0.14,
    attack: 0.03,
    duration: 0.42,
    peak: 0.052,
  });
}

export async function playOrdisSound(
  kind: OrdisSoundKind,
  accent: OrdisSoundAlertAccent = 'default',
): Promise<boolean> {
  if (!readOrdisSoundEnabled()) return false;
  installOrdisAudioUnlock();
  const bus = resolveAudioBus();
  if (!bus) return false;

  try {
    if (bus.ctx.state === 'suspended') {
      await bus.ctx.resume();
    }
    const base = bus.ctx.currentTime + 0.015;
    switch (kind) {
      case 'void_portal_out':
        playVoidPortalOut(bus, base);
        break;
      case 'void_portal_in':
        playVoidPortalIn(bus, base);
        break;
      case 'scan_complete':
        playScanComplete(bus, base);
        break;
      case 'alert':
        playAlert(bus, base, accent);
        break;
      case 'glitch_micro':
        playGlitchMicro(bus, base);
        break;
      case 'idle_glitch':
        playIdleGlitch(bus, base);
        break;
      case 'prop_juggle':
        playPropJuggle(bus, base);
        break;
      case 'prop_dunk':
        playPropDunk(bus, base);
        break;
      case 'screen_bonk':
        playScreenBonk(bus, base);
        break;
      case 'defeat_smug':
        playDefeatSmug(bus, base);
        break;
      case 'defeat_comfort':
        playDefeatComfort(bus, base);
        break;
    }
    return true;
  } catch {
    return false;
  }
}
