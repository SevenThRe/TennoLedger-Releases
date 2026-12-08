import { useCallback, useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import {
  getCompanionBehaviorProfile,
  getCompanionPetSpec,
  parseCompanionAppearance,
  type CompanionAudioProfile,
  type CompanionAudioTimbre,
  type OrdisAppearance,
} from './companionPetRegistryModel.ts';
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
  | 'relic_crack'
  | 'scanner_sweep'
  | 'shawzin_jam'
  | 'defeat_smug'
  | 'defeat_comfort'
  | 'steel_essence_gain'
  | 'aya_gain';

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
let defaultAudioProfile: CompanionAudioProfile = 'sentinel';

interface AudioRenderContext {
  timbre: CompanionAudioTimbre;
  pitchScale: number;
}

export function getOrdisAudioProfile(): CompanionAudioProfile {
  return defaultAudioProfile;
}

export function setOrdisAudioProfile(
  profile: CompanionAudioProfile | OrdisAppearance,
): CompanionAudioProfile {
  defaultAudioProfile = getCompanionBehaviorProfile(parseCompanionAppearance(profile)).audioProfile;
  return defaultAudioProfile;
}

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

function scalePitch(hz: number, pitchScale = 1): number {
  if (!Number.isFinite(pitchScale) || pitchScale <= 0 || pitchScale === 1) {
    return hz;
  }
  return Math.max(20, Math.round(hz * pitchScale * 100) / 100);
}

function scheduleTone(
  bus: AudioEngineBus,
  base: number,
  spec: ToneSpec,
  renderCtx: AudioRenderContext,
): void {
  const { ctx, master } = bus;
  const { timbre, pitchScale } = renderCtx;
  const startAt = base + spec.start;
  const fStart = scalePitch(spec.freqStart, pitchScale);
  const fEnd = spec.freqEnd !== undefined ? scalePitch(spec.freqEnd, pitchScale) : undefined;
  const effAttack = Math.max(timbre.minAttackSec, spec.attack * timbre.attackMult);
  const effDuration = spec.duration * timbre.durationMult;
  const effType: OscillatorType =
    timbre.softenSquareToTriangle && (spec.type === 'square' || spec.type === 'sawtooth')
      ? 'triangle'
      : spec.type;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = effType;
  osc.frequency.setValueAtTime(fStart, startAt);

  const endAt = applyGainEnvelope(
    gain.gain,
    startAt,
    effAttack,
    effDuration,
    spec.peak,
    spec.reverseEnvelope,
  );
  if (fEnd !== undefined && fEnd > 0 && fEnd !== fStart) {
    osc.frequency.exponentialRampToValueAtTime(fEnd, endAt);
  }

  if (timbre.warmLowpassNonSine && effType !== 'sine' && typeof ctx.createBiquadFilter === 'function') {
    const warmFilter = ctx.createBiquadFilter();
    warmFilter.type = 'lowpass';
    warmFilter.Q.setValueAtTime(1.05, startAt);
    warmFilter.frequency.setValueAtTime(Math.max(900, Math.min(3600, fStart * 2.4)), startAt);
    osc.connect(warmFilter);
    warmFilter.connect(gain);
  } else {
    osc.connect(gain);
  }
  gain.connect(master);
  osc.start(startAt);
  osc.stop(endAt + 0.025);

  if (timbre.softHarmonic === 'chime' && !spec.reverseEnvelope && spec.duration >= 0.14 && spec.peak >= 0.05) {
    const chimeOsc = ctx.createOscillator();
    const chimeGain = ctx.createGain();
    chimeOsc.type = 'sine';
    chimeOsc.frequency.setValueAtTime(Math.min(7600, fStart * 2), startAt);
    const chimeEnd = applyGainEnvelope(
      chimeGain.gain,
      startAt,
      0.004,
      Math.min(0.24, spec.duration * 0.45),
      clampPeak(spec.peak * 0.24),
    );
    chimeOsc.connect(chimeGain);
    chimeGain.connect(master);
    chimeOsc.start(startAt);
    chimeOsc.stop(chimeEnd + 0.02);
  } else if (
    timbre.softHarmonic === 'bubble_chime' &&
    !spec.reverseEnvelope &&
    spec.duration >= 0.12 &&
    spec.peak >= 0.045
  ) {
    const bellOsc = ctx.createOscillator();
    const bellGain = ctx.createGain();
    bellOsc.type = 'sine';
    bellOsc.frequency.setValueAtTime(Math.min(7600, fStart * 2), startAt);
    const bellEnd = applyGainEnvelope(
      bellGain.gain,
      startAt,
      0.004,
      Math.min(0.2, spec.duration * 0.42),
      clampPeak(spec.peak * 0.22),
    );
    bellOsc.connect(bellGain);
    bellGain.connect(master);
    bellOsc.start(startAt);
    bellOsc.stop(bellEnd + 0.02);
  } else if (timbre.softHarmonic === 'bandpass_saw' && !spec.reverseEnvelope && spec.peak >= 0.04) {
    const synthOsc = ctx.createOscillator();
    const synthGain = ctx.createGain();
    synthOsc.type = 'sawtooth';
    const overtoneStart = Math.min(7200, fStart * 2);
    synthOsc.frequency.setValueAtTime(overtoneStart, startAt);
    const synthEnd = applyGainEnvelope(
      synthGain.gain,
      startAt,
      0.004,
      Math.max(0.04, spec.duration * 0.65),
      clampPeak(spec.peak * 0.26),
    );
    if (fEnd !== undefined && fEnd > 0 && fEnd !== fStart) {
      synthOsc.frequency.exponentialRampToValueAtTime(Math.min(7200, fEnd * 2), synthEnd);
    }
    if (typeof ctx.createBiquadFilter === 'function') {
      const harmonicBand = ctx.createBiquadFilter();
      harmonicBand.type = 'bandpass';
      harmonicBand.Q.setValueAtTime(6.5, startAt);
      harmonicBand.frequency.setValueAtTime(Math.min(7200, fStart * 2.5), startAt);
      synthOsc.connect(harmonicBand);
      harmonicBand.connect(synthGain);
    } else {
      synthOsc.connect(synthGain);
    }
    synthGain.connect(master);
    synthOsc.start(startAt);
    synthOsc.stop(synthEnd + 0.02);
  }
}

interface FilteredToneSpec extends ToneSpec {
  filterType: BiquadFilterType;
  filterFreqStart: number;
  filterFreqEnd?: number;
  q: number;
}

function scheduleFilteredTone(
  bus: AudioEngineBus,
  base: number,
  spec: FilteredToneSpec,
  renderCtx: AudioRenderContext,
): void {
  const { ctx, master } = bus;
  const { timbre, pitchScale } = renderCtx;
  if (typeof ctx.createBiquadFilter !== 'function') {
    scheduleTone(bus, base, spec, renderCtx);
    return;
  }
  const startAt = base + spec.start;
  const fStart = scalePitch(spec.freqStart, pitchScale);
  const fEnd = spec.freqEnd !== undefined ? scalePitch(spec.freqEnd, pitchScale) : undefined;
  const ffStart = scalePitch(spec.filterFreqStart * timbre.cutoffMult, pitchScale);
  const ffEnd =
    spec.filterFreqEnd !== undefined
      ? scalePitch(spec.filterFreqEnd * timbre.cutoffMult, pitchScale)
      : undefined;
  const effQ = Math.min(14, Math.max(0.8, Math.round(spec.q * timbre.qMult * 100) / 100));
  const effAttack = Math.max(timbre.minAttackSec, spec.attack * timbre.filteredAttackMult);
  const effDuration = spec.duration * timbre.filteredDurationMult;
  const effType: OscillatorType =
    timbre.softenSquareToTriangle && spec.type === 'square' ? 'triangle' : spec.type;

  const osc = ctx.createOscillator();
  osc.type = effType;
  osc.frequency.setValueAtTime(fStart, startAt);

  const filter = ctx.createBiquadFilter();
  filter.type = spec.filterType;
  filter.Q.setValueAtTime(effQ, startAt);
  filter.frequency.setValueAtTime(ffStart, startAt);

  const gain = ctx.createGain();
  const endAt = applyGainEnvelope(
    gain.gain,
    startAt,
    effAttack,
    effDuration,
    spec.peak,
    spec.reverseEnvelope,
  );
  if (fEnd !== undefined && fEnd > 0 && fEnd !== fStart) {
    osc.frequency.exponentialRampToValueAtTime(fEnd, endAt);
  }
  if (ffEnd !== undefined && ffEnd > 0 && ffEnd !== ffStart) {
    filter.frequency.exponentialRampToValueAtTime(ffEnd, endAt);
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

function scheduleNoiseSweep(
  bus: AudioEngineBus,
  base: number,
  spec: NoiseSweepSpec,
  renderCtx: AudioRenderContext,
): void {
  const { ctx, master, noiseBuffer } = bus;
  if (
    !noiseBuffer ||
    typeof ctx.createBufferSource !== 'function' ||
    typeof ctx.createBiquadFilter !== 'function'
  ) {
    return;
  }
  const { timbre, pitchScale } = renderCtx;
  const startAt = base + spec.start;
  const nfStart = scalePitch(spec.freqStart * timbre.bandMult, pitchScale);
  const nfEnd = scalePitch(spec.freqEnd * timbre.bandMult, pitchScale);
  const effQ = Math.min(12, Math.max(0.9, Math.round(spec.q * timbre.noiseQMult * 100) / 100));

  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;

  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.setValueAtTime(effQ, startAt);
  filter.frequency.setValueAtTime(nfStart, startAt);

  const gain = ctx.createGain();
  const endAt = applyGainEnvelope(
    gain.gain,
    startAt,
    Math.max(0.008, spec.attack),
    spec.duration,
    spec.peak,
    spec.reverseEnvelope,
  );
  filter.frequency.exponentialRampToValueAtTime(nfEnd, endAt);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(master);
  source.start(startAt);
  source.stop(endAt + 0.025);
}

function playVoidPortalOut(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  // Reverse spatial implosion: resonant lowpass sawtooth fold shutting down cleanly (zero bright chime).
  scheduleFilteredTone(
    bus,
    base,
    {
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
    },
    renderCtx,
  );
  // Reverse-swell vacuum suction sweeping downward into closure.
  scheduleNoiseSweep(
    bus,
    base,
    {
      start: 0,
      attack: 0.26,
      duration: 0.3,
      peak: 0.115,
      freqStart: 3800,
      freqEnd: 240,
      q: 3.2,
      reverseEnvelope: true,
    },
    renderCtx,
  );
  // Dry sub-mid collapse snap at closure.
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 220,
      freqEnd: 64,
      start: 0.285,
      attack: 0.008,
      duration: 0.075,
      peak: 0.135,
    },
    renderCtx,
  );
}

function playVoidPortalIn(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  // Instant upward tear whoosh (260Hz -> 3600Hz).
  scheduleNoiseSweep(
    bus,
    base,
    {
      start: 0,
      attack: 0.014,
      duration: 0.34,
      peak: 0.095,
      freqStart: 260,
      freqEnd: 3600,
      q: 2.4,
    },
    renderCtx,
  );
  // Upward resonant unfold glide opening from low Void slit.
  scheduleFilteredTone(
    bus,
    base,
    {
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
    },
    renderCtx,
  );
  // Inharmonic Orokin crystal tuning-fork partials (1 : 2.756 : 5.404 + subtle shimmer beat).
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 659.25,
      start: 0.018,
      attack: 0.008,
      duration: 0.48,
      peak: 0.088,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 663.5,
      start: 0.02,
      attack: 0.01,
      duration: 0.44,
      peak: 0.036,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1816.9,
      start: 0.018,
      attack: 0.008,
      duration: 0.36,
      peak: 0.048,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 3562.6,
      start: 0.024,
      attack: 0.008,
      duration: 0.24,
      peak: 0.024,
    },
    renderCtx,
  );
}

function playScanComplete(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  // Smooth rising Synthesis Scanner harmonic sweep (480Hz -> 960Hz, 0.38s).
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 480,
      freqEnd: 960,
      start: 0,
      attack: 0.035,
      duration: 0.38,
      peak: 0.065,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 960,
      freqEnd: 1920,
      start: 0.015,
      attack: 0.04,
      duration: 0.36,
      peak: 0.022,
    },
    renderCtx,
  );
  // Crisp two-note precision lock-on chime at +0.88s (E6 -> A6).
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 1318.5,
      start: 0.88,
      attack: 0.01,
      duration: 0.24,
      peak: 0.078,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1760,
      start: 0.99,
      attack: 0.01,
      duration: 0.36,
      peak: 0.09,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 1760,
      start: 0.99,
      attack: 0.012,
      duration: 0.28,
      peak: 0.028,
    },
    renderCtx,
  );
}

function playAlert(
  bus: AudioEngineBus,
  base: number,
  accent: OrdisSoundAlertAccent,
  renderCtx: AudioRenderContext,
): void {
  if (accent === 'fissure' || accent === 'reward') {
    // Crisp Orokin metallic dual-bell ping (B5 -> F#6 with inharmonic bell partial).
    scheduleTone(
      bus,
      base,
      {
        type: 'triangle',
        freqStart: 987.77,
        start: 0,
        attack: 0.008,
        duration: 0.22,
        peak: 0.092,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'sine',
        freqStart: 2722,
        start: 0,
        attack: 0.008,
        duration: 0.12,
        peak: 0.036,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'sine',
        freqStart: 1479.98,
        start: 0.14,
        attack: 0.008,
        duration: 0.38,
        peak: 0.105,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'sine',
        freqStart: 2959.96,
        start: 0.14,
        attack: 0.008,
        duration: 0.22,
        peak: 0.028,
      },
      renderCtx,
    );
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
      scheduleFilteredTone(
        bus,
        base,
        {
          type: 'square',
          freqStart: pulse.freq,
          filterType: 'bandpass',
          filterFreqStart: 1600,
          q: 3.5,
          start: pulse.offset,
          attack: 0.006,
          duration: pulse.duration,
          peak: pulse.peak,
        },
        renderCtx,
      );
    }
    return;
  }

  if (accent === 'bounty' || accent === 'cycle' || accent === 'conversation') {
    // Warm Orbiter intercom click + F5 -> C6 fifth chime.
    scheduleNoiseSweep(
      bus,
      base,
      {
        start: 0,
        attack: 0.008,
        duration: 0.028,
        peak: 0.045,
        freqStart: 2200,
        freqEnd: 1800,
        q: 3.0,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'triangle',
        freqStart: 698.46,
        start: 0.022,
        attack: 0.012,
        duration: 0.18,
        peak: 0.072,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'sine',
        freqStart: 1046.5,
        start: 0.115,
        attack: 0.012,
        duration: 0.3,
        peak: 0.078,
      },
      renderCtx,
    );
    return;
  }

  // Clean Cephalon double-chirp + poised confirmation bell (1120->1680Hz chirp + 1046.5Hz).
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1120,
      freqEnd: 1680,
      start: 0,
      attack: 0.008,
      duration: 0.038,
      peak: 0.055,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1046.5,
      start: 0.055,
      attack: 0.008,
      duration: 0.26,
      peak: 0.088,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 2093,
      start: 0.055,
      attack: 0.008,
      duration: 0.16,
      peak: 0.024,
    },
    renderCtx,
  );
}

function playGlitchMicro(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  const { ctx, master } = bus;
  const { timbre, pitchScale } = renderCtx;
  const startAt = base;
  const endAt = startAt + 0.075;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = timbre.glitchMicroWaveform;
  for (const step of timbre.glitchMicroSteps) {
    osc.frequency.setValueAtTime(scalePitch(step.freq, pitchScale), startAt + step.offsetSec);
  }

  gain.gain.setValueAtTime(GAIN_FLOOR, startAt);
  gain.gain.linearRampToValueAtTime(clampPeak(timbre.glitchMicroPeak), startAt + 0.006);
  gain.gain.linearRampToValueAtTime(0.024, startAt + 0.052);
  gain.gain.exponentialRampToValueAtTime(GAIN_FLOOR, endAt);

  if (timbre.glitchMicroBandpassQ !== null && typeof ctx.createBiquadFilter === 'function') {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(timbre.glitchMicroBandpassQ, startAt);
    bp.frequency.setValueAtTime(scalePitch(1800, pitchScale), startAt);
    osc.connect(bp);
    bp.connect(gain);
  } else {
    osc.connect(gain);
  }
  gain.connect(master);
  osc.start(startAt);
  osc.stop(endAt + 0.02);
}

function playIdleGlitch(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  if (renderCtx.timbre.useAquaticIronPotCues) {
    // Metallic iron-pot clang on head + dizzy water-bubble recovery pops.
    scheduleNoiseSweep(
      bus,
      base,
      {
        start: 0.04,
        attack: 0.008,
        duration: 0.06,
        peak: 0.062,
        freqStart: 3200,
        freqEnd: 1100,
        q: 3.6,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'triangle',
        freqStart: 412,
        freqEnd: 396,
        start: 0.045,
        attack: 0.005,
        duration: 0.34,
        peak: 0.135,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'sine',
        freqStart: 658,
        start: 0.045,
        attack: 0.005,
        duration: 0.28,
        peak: 0.072,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'sine',
        freqStart: 1145,
        start: 0.048,
        attack: 0.005,
        duration: 0.22,
        peak: 0.045,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'sine',
        freqStart: 580,
        freqEnd: 1040,
        start: 0.54,
        attack: 0.008,
        duration: 0.08,
        peak: 0.056,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'sine',
        freqStart: 740,
        freqEnd: 1320,
        start: 0.67,
        attack: 0.008,
        duration: 0.095,
        peak: 0.06,
      },
      renderCtx,
    );
    return;
  }

  // f0: short bandpass static crack + stepped pitch stutter, f33 (0.55s): servo double-chirp reboot.
  scheduleNoiseSweep(
    bus,
    base,
    {
      start: 0,
      attack: 0.008,
      duration: 0.065,
      peak: 0.052,
      freqStart: 2600,
      freqEnd: 900,
      q: 3.4,
    },
    renderCtx,
  );
  scheduleFilteredTone(
    bus,
    base,
    {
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
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 540,
      freqEnd: 1180,
      start: 0.14,
      attack: 0.008,
      duration: 0.07,
      peak: 0.044,
    },
    renderCtx,
  );
  // Double head-shake recovery chirp at +0.55s.
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 880,
      freqEnd: 1120,
      start: 0.55,
      attack: 0.008,
      duration: 0.075,
      peak: 0.052,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1046.5,
      freqEnd: 1318.5,
      start: 0.68,
      attack: 0.008,
      duration: 0.095,
      peak: 0.058,
    },
    renderCtx,
  );
}

function playPropJuggle(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  if (renderCtx.timbre.useAquaticIronPotCues) {
    // Crisp water-bubble pops + marimba bounce synced across 2.4s.
    const pops = [
      { offset: 0.14, f0: 540, f1: 1120 },
      { offset: 0.54, f0: 620, f1: 1260 },
      { offset: 0.94, f0: 570, f1: 1180 },
      { offset: 1.34, f0: 650, f1: 1340 },
      { offset: 1.74, f0: 590, f1: 1220 },
    ];
    for (const pop of pops) {
      scheduleTone(
        bus,
        base,
        {
          type: 'sine',
          freqStart: pop.f0,
          freqEnd: pop.f1,
          start: pop.offset,
          attack: 0.006,
          duration: 0.068,
          peak: 0.052,
        },
        renderCtx,
      );
    }
    return;
  }

  // Light rhythmic crystalline/metallic toss pips synced to Figure-8 inner launches across 2.4s.
  const beats = [
    { offset: 0.14, f0: 960, f1: 1280 },
    { offset: 0.54, f0: 1080, f1: 1420 },
    { offset: 0.94, f0: 990, f1: 1320 },
    { offset: 1.34, f0: 1120, f1: 1480 },
    { offset: 1.74, f0: 1020, f1: 1360 },
  ];
  for (const beat of beats) {
    scheduleTone(
      bus,
      base,
      {
        type: 'triangle',
        freqStart: beat.f0,
        freqEnd: beat.f1,
        start: beat.offset,
        attack: 0.006,
        duration: 0.06,
        peak: 0.042,
      },
      renderCtx,
    );
  }
}

function playPropDunk(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  if (renderCtx.timbre.useAquaticIronPotCues) {
    scheduleTone(
      bus,
      base,
      {
        type: 'triangle',
        freqStart: 360,
        freqEnd: 240,
        start: 0.05,
        attack: 0.006,
        duration: 0.16,
        peak: 0.092,
      },
      renderCtx,
    );
    scheduleNoiseSweep(
      bus,
      base,
      {
        start: 0.42,
        attack: 0.014,
        duration: 0.16,
        peak: 0.048,
        freqStart: 700,
        freqEnd: 2200,
        q: 2.2,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'sine',
        freqStart: 440,
        start: 1.05,
        attack: 0.006,
        duration: 0.24,
        peak: 0.105,
      },
      renderCtx,
    );
    scheduleTone(
      bus,
      base,
      {
        type: 'sine',
        freqStart: 1318.5,
        start: 1.12,
        attack: 0.008,
        duration: 0.28,
        peak: 0.088,
      },
      renderCtx,
    );
    return;
  }

  // f3 (0.05s): Grineer steel hoop deploy clank.
  scheduleFilteredTone(
    bus,
    base,
    {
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
    },
    renderCtx,
  );
  // f25 (0.42s): upward shot release whoosh.
  scheduleNoiseSweep(
    bus,
    base,
    {
      start: 0.42,
      attack: 0.015,
      duration: 0.16,
      peak: 0.045,
      freqStart: 650,
      freqEnd: 2100,
      q: 2.2,
    },
    renderCtx,
  );
  // f63 (1.05s): metallic steel chain-link net swish + bright green-lamp score chime.
  scheduleNoiseSweep(
    bus,
    base,
    {
      start: 1.05,
      attack: 0.012,
      duration: 0.19,
      peak: 0.072,
      freqStart: 3600,
      freqEnd: 1350,
      q: 3.8,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 1046.5,
      start: 1.08,
      attack: 0.008,
      duration: 0.18,
      peak: 0.078,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1567.98,
      start: 1.18,
      attack: 0.008,
      duration: 0.3,
      peak: 0.088,
    },
    renderCtx,
  );
}

function playScreenBonk(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  // f11 (0.18s): fast Doppler rush toward camera.
  scheduleNoiseSweep(
    bus,
    base,
    {
      start: 0.18,
      attack: 0.02,
      duration: 0.16,
      peak: 0.058,
      freqStart: 420,
      freqEnd: 2500,
      q: 2.4,
    },
    renderCtx,
  );
  // f21 (0.35s): muted glass thud + high-Q hairline glass crackle.
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 155,
      freqEnd: 52,
      start: 0.35,
      attack: 0.006,
      duration: 0.12,
      peak: 0.135,
    },
    renderCtx,
  );
  scheduleNoiseSweep(
    bus,
    base,
    {
      start: 0.35,
      attack: 0.008,
      duration: 0.065,
      peak: 0.072,
      freqStart: 4800,
      freqEnd: 2100,
      q: 4.6,
    },
    renderCtx,
  );
  // f33 (0.55s): comedic slow rubbery slide squeak down glass.
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 620,
      freqEnd: 330,
      start: 0.56,
      attack: 0.03,
      duration: 0.42,
      peak: 0.038,
    },
    renderCtx,
  );
  // f83 (1.38s): embarrassed shake-off recovery chirp.
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 820,
      freqEnd: 1180,
      start: 1.38,
      attack: 0.008,
      duration: 0.11,
      peak: 0.052,
    },
    renderCtx,
  );
}

function playDefeatSmug(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  // Playful mischievous descending-rising Cephalon smirk chirp.
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 987.77,
      freqEnd: 783.99,
      start: 0,
      attack: 0.008,
      duration: 0.12,
      peak: 0.068,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 880,
      freqEnd: 1244.51,
      start: 0.12,
      attack: 0.008,
      duration: 0.19,
      peak: 0.072,
    },
    renderCtx,
  );
}

function playDefeatComfort(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  // Warm gentle Orokin major-sixth swell (C5 -> E5 -> A5).
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 523.25,
      start: 0,
      attack: 0.028,
      duration: 0.36,
      peak: 0.068,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 659.25,
      start: 0.07,
      attack: 0.028,
      duration: 0.38,
      peak: 0.064,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 880,
      start: 0.14,
      attack: 0.03,
      duration: 0.42,
      peak: 0.052,
    },
    renderCtx,
  );
}

function playSteelEssenceGain(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  scheduleNoiseSweep(
    bus,
    base,
    {
      start: 0,
      attack: 0.008,
      duration: 0.09,
      peak: 0.042,
      freqStart: 3200,
      freqEnd: 1900,
      q: 3.6,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 587.33,
      start: 0,
      attack: 0.007,
      duration: 0.22,
      peak: 0.086,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1762,
      start: 0.004,
      attack: 0.007,
      duration: 0.14,
      peak: 0.034,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 880,
      start: 0.11,
      attack: 0.008,
      duration: 0.26,
      peak: 0.094,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1174.66,
      start: 0.24,
      attack: 0.008,
      duration: 0.42,
      peak: 0.112,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 2349.32,
      start: 0.24,
      attack: 0.008,
      duration: 0.24,
      peak: 0.032,
    },
    renderCtx,
  );
}

function playAyaGain(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 783.99,
      start: 0,
      attack: 0.007,
      duration: 0.24,
      peak: 0.082,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 2160,
      start: 0.004,
      attack: 0.007,
      duration: 0.16,
      peak: 0.03,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 1174.66,
      start: 0.095,
      attack: 0.008,
      duration: 0.26,
      peak: 0.088,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1567.98,
      start: 0.23,
      attack: 0.008,
      duration: 0.44,
      peak: 0.108,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1975.53,
      start: 0.235,
      attack: 0.01,
      duration: 0.34,
      peak: 0.042,
    },
    renderCtx,
  );
}

function playRelicCrack(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  // Void reactant shimmer at f6.
  scheduleNoiseSweep(
    bus,
    base,
    {
      start: 0.1,
      attack: 0.02,
      duration: 0.28,
      peak: 0.052,
      freqStart: 1200,
      freqEnd: 2800,
      q: 3.2,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 587.33,
      freqEnd: 880,
      start: 0.1,
      attack: 0.018,
      duration: 0.26,
      peak: 0.064,
    },
    renderCtx,
  );
  // Rising Void fissure tension at f36.
  scheduleFilteredTone(
    bus,
    base,
    {
      type: 'sawtooth',
      freqStart: 220,
      freqEnd: 587.33,
      filterType: 'bandpass',
      filterFreqStart: 620,
      filterFreqEnd: 2400,
      q: 4.4,
      start: 0.6,
      attack: 0.36,
      duration: 0.46,
      peak: 0.088,
      reverseEnvelope: true,
    },
    renderCtx,
  );
  // Crystalline shell crack and Orokin major-ninth chime at f66.
  scheduleNoiseSweep(
    bus,
    base,
    {
      start: 1.1,
      attack: 0.008,
      duration: 0.085,
      peak: 0.095,
      freqStart: 4600,
      freqEnd: 1650,
      q: 4.2,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 1760,
      freqEnd: 587.33,
      start: 1.1,
      attack: 0.006,
      duration: 0.075,
      peak: 0.11,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 587.33,
      start: 1.115,
      attack: 0.01,
      duration: 0.52,
      peak: 0.096,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 880,
      start: 1.145,
      attack: 0.01,
      duration: 0.5,
      peak: 0.088,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1318.51,
      start: 1.185,
      attack: 0.01,
      duration: 0.58,
      peak: 0.125,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1760,
      start: 1.23,
      attack: 0.012,
      duration: 0.46,
      peak: 0.062,
    },
    renderCtx,
  );
}

function playScannerSweep(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  // Holographic radar power-up at f8.
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 440,
      freqEnd: 880,
      start: 0.13,
      attack: 0.012,
      duration: 0.16,
      peak: 0.068,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 880,
      freqEnd: 1320,
      start: 0.15,
      attack: 0.012,
      duration: 0.14,
      peak: 0.042,
    },
    renderCtx,
  );
  // 0.35s..1.20s: sweeping bandpass Simaris scan harmonic across left -> right -> center.
  scheduleFilteredTone(
    bus,
    base,
    {
      type: 'sawtooth',
      freqStart: 330,
      freqEnd: 495,
      filterType: 'bandpass',
      filterFreqStart: 780,
      filterFreqEnd: 2200,
      q: 5.2,
      start: 0.35,
      attack: 0.06,
      duration: 0.41,
      peak: 0.072,
    },
    renderCtx,
  );
  scheduleNoiseSweep(
    bus,
    base,
    {
      start: 0.36,
      attack: 0.05,
      duration: 0.38,
      peak: 0.036,
      freqStart: 900,
      freqEnd: 2600,
      q: 3.6,
    },
    renderCtx,
  );
  scheduleFilteredTone(
    bus,
    base,
    {
      type: 'sawtooth',
      freqStart: 495,
      freqEnd: 660,
      filterType: 'bandpass',
      filterFreqStart: 2200,
      filterFreqEnd: 1250,
      q: 5.0,
      start: 0.78,
      attack: 0.04,
      duration: 0.42,
      peak: 0.074,
    },
    renderCtx,
  );
  // Double target-lock ping at f84.
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 1318.51,
      start: 1.4,
      attack: 0.006,
      duration: 0.11,
      peak: 0.098,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 1975.53,
      start: 1.51,
      attack: 0.006,
      duration: 0.26,
      peak: 0.118,
    },
    renderCtx,
  );
  scheduleTone(
    bus,
    base,
    {
      type: 'triangle',
      freqStart: 987.77,
      start: 1.51,
      attack: 0.008,
      duration: 0.18,
      peak: 0.046,
    },
    renderCtx,
  );
}

function playShawzinJam(bus: AudioEngineBus, base: number, renderCtx: AudioRenderContext): void {
  // 5-note Orokin D-minor / F-major pentatonic plucked melody at f12, f36, f60, f84, f108.
  const plucks = [
    { offset: 0.2, freq: 698.46, duration: 0.36, peak: 0.094 },
    { offset: 0.6, freq: 880, duration: 0.36, peak: 0.096 },
    { offset: 1.0, freq: 1046.5, duration: 0.38, peak: 0.102 },
    { offset: 1.4, freq: 783.99, duration: 0.36, peak: 0.094 },
    { offset: 1.8, freq: 880, duration: 0.56, peak: 0.112 },
  ] as const;

  for (const pluck of plucks) {
    scheduleTone(
      bus,
      base,
      {
        type: 'triangle',
        freqStart: pluck.freq,
        start: pluck.offset,
        attack: 0.006,
        duration: pluck.duration,
        peak: pluck.peak,
      },
      renderCtx,
    );
    if (renderCtx.timbre.useAquaticIronPotCues) {
      // Gentle windchime/pot-tap shimmer harmonic on each beat.
      scheduleTone(
        bus,
        base,
        {
          type: 'sine',
          freqStart: pluck.freq * 1.5,
          start: pluck.offset,
          attack: 0.005,
          duration: 0.14,
          peak: 0.036,
        },
        renderCtx,
      );
    } else {
      scheduleFilteredTone(
        bus,
        base,
        {
          type: 'sawtooth',
          freqStart: pluck.freq * 2,
          filterType: 'lowpass',
          filterFreqStart: pluck.freq * 4.2,
          filterFreqEnd: pluck.freq * 1.4,
          q: 2.8,
          start: pluck.offset,
          attack: 0.005,
          duration: 0.11,
          peak: 0.048,
        },
        renderCtx,
      );
    }
  }
  // Warm D5 fifth resonance under the final cadence pluck.
  scheduleTone(
    bus,
    base,
    {
      type: 'sine',
      freqStart: 587.33,
      start: 1.8,
      attack: 0.01,
      duration: 0.58,
      peak: 0.068,
    },
    renderCtx,
  );
}

export async function playOrdisSound(
  kind: OrdisSoundKind,
  accent: OrdisSoundAlertAccent = 'default',
  appearance?: OrdisAppearance | CompanionAudioProfile,
): Promise<boolean> {
  if (!readOrdisSoundEnabled()) return false;
  installOrdisAudioUnlock();
  const bus = resolveAudioBus();
  if (!bus) return false;

  try {
    if (bus.ctx.state === 'suspended') {
      const waitStart = Date.now();
      let resumeTimer: ReturnType<typeof setTimeout> | null = null;
      try {
        await new Promise<void>(resolve => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            if (resumeTimer !== null) {
              clearTimeout(resumeTimer);
              resumeTimer = null;
            }
            resolve();
          };
          resumeTimer = setTimeout(finish, 150);
          void Promise.resolve(bus.ctx.resume()).then(finish, finish);
        });
      } finally {
        if (resumeTimer !== null) clearTimeout(resumeTimer);
      }
      if ((bus.ctx.state as AudioContextState) !== 'running' || Date.now() - waitStart > 250) {
        return false;
      }
    }
    const resolvedAppearance =
      appearance !== undefined ? parseCompanionAppearance(appearance) : defaultAudioProfile;
    const petSpec = getCompanionPetSpec(resolvedAppearance);
    const renderCtx: AudioRenderContext = {
      timbre: petSpec.audioTimbre,
      pitchScale: petSpec.behaviorProfile.audioPitchMultiplier,
    };
    const base = bus.ctx.currentTime + 0.015;
    switch (kind) {
      case 'void_portal_out':
        playVoidPortalOut(bus, base, renderCtx);
        break;
      case 'void_portal_in':
        playVoidPortalIn(bus, base, renderCtx);
        break;
      case 'scan_complete':
        playScanComplete(bus, base, renderCtx);
        break;
      case 'alert':
        playAlert(bus, base, accent, renderCtx);
        break;
      case 'glitch_micro':
        playGlitchMicro(bus, base, renderCtx);
        break;
      case 'idle_glitch':
        playIdleGlitch(bus, base, renderCtx);
        break;
      case 'prop_juggle':
        playPropJuggle(bus, base, renderCtx);
        break;
      case 'prop_dunk':
        playPropDunk(bus, base, renderCtx);
        break;
      case 'screen_bonk':
        playScreenBonk(bus, base, renderCtx);
        break;
      case 'relic_crack':
        playRelicCrack(bus, base, renderCtx);
        break;
      case 'scanner_sweep':
        playScannerSweep(bus, base, renderCtx);
        break;
      case 'shawzin_jam':
        playShawzinJam(bus, base, renderCtx);
        break;
      case 'defeat_smug':
        playDefeatSmug(bus, base, renderCtx);
        break;
      case 'defeat_comfort':
        playDefeatComfort(bus, base, renderCtx);
        break;
      case 'steel_essence_gain':
        playSteelEssenceGain(bus, base, renderCtx);
        break;
      case 'aya_gain':
        playAyaGain(bus, base, renderCtx);
        break;
    }
    return true;
  } catch {
    return false;
  }
}
