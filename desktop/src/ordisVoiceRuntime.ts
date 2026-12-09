/**
 * Runtime audio engine for Ordis Voice Interaction:
 *   - STT: AudioWorklet PCM->WAV + real-time RMS VAD auto-stop + Whisper/SenseVoice with Warframe hotwords
 *   - TTS: Streaming sentence-chunked pipeline with concurrent prefetch, NDJSON chunk streaming
 *          (`ordis_voice_local`), zero-config Windows SAPI (`windows_sapi`), Sherpa-ONNX, Fish Speech,
 *          and OpenAI/SiliconFlow APIs + 48-entry in-memory LRU audio cache
 *   - Unified cross-bus ducking (`ordisAudio.ts` + `notificationSound.ts` + Tauri WASAPI `audio_session_duck`)
 *     and Discord/VC auto-mute (`audio_session_vc_active`)
 *   - 60fps local RMS `voiceLevel` subscription (`subscribeLocalVoiceLevel`) with transition-only Tauri IPC
 */
import { Channel, invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from './api.ts';
import { localizeBackendError } from './backendErrorModel.ts';
import {
  buildProfileKeySentinel,
  isLoopbackBaseUrl,
  validateAssistantBaseUrl,
} from './assistantConfigModel.ts';
import { listSavedAssistantKeyProfiles } from './assistantKeyProfiles.ts';
import {
  getLocalVoiceTelemetry,
  publishLocalVoiceTelemetry,
  subscribeLocalVoiceLevel,
  type LocalVoiceTelemetry,
} from './ordisVoiceTelemetry.ts';

export { getLocalVoiceTelemetry, subscribeLocalVoiceLevel, type LocalVoiceTelemetry };
import { setNotificationDucking } from './notificationSound.ts';
import { setOrdisSfxDucking } from './ordisAudio.ts';
import type { OrdisMood } from './ordisModel.ts';
import {
  DEFAULT_ORDIS_WAKE_PHRASES,
  NATIVE_ORDIS_VOICE_SPEAKING_EVENT,
  NATIVE_ORDIS_VOICE_STOP_ALL_EVENT,
  ORDIS_VOICE_SPEAKING_EVENT,
  ORDIS_VOICE_STOP_ALL_EVENT,
  ORDIS_VOICE_STT_KEY_PROFILE,
  ORDIS_VOICE_TTS_KEY_PROFILE,
  analyzeVoiceFrameFeatures,
  appendRecentTtsUtterance,
  buildGeminiModelsProbeUrl,
  buildGeminiTranscribeRequestSpec,
  buildMultipartFormData,
  buildSttEndpointUrl,
  buildTtsRequestSpec,
  buildWarframeSttPrompt,
  computePcmRmsAmplitude,
  convertOrdisTagsToVoiceMarkup,
  createLruCache,
  detectParalinguisticCue,
  encodePcm16Wav,
  extractGeminiInteractionAudioBase64,
  extractGeminiInteractionText,
  findWakePhraseInTranscript,
  isCloudTtsProvider,
  isLikelyOrdisSelfEcho,
  markRecentTtsUtteranceEnded,
  resolveGeminiVoiceKeyProfile,
  resolveOrdisMoodProsody,
  resolveSttRecognitionLang,
  splitGlitchSpeechSegments,
  splitStreamingSentences,
  type OrdisVoicePackComponents,
  type OrdisVoicePackMirror,
  type OrdisVoicePackStatus,
  type OrdisVoicePrefs,
  type OrdisVoiceProsody,
  type ParalinguisticCue,
  type RecentTtsUtterance,
} from './ordisVoiceModel.ts';

type AssistantStreamEvent =
  | { event: 'headers'; status: number; headers: Record<string, string> }
  | { event: 'chunk'; dataBase64: string }
  | { event: 'end' }
  | { event: 'error'; message: string };

type AssistantHttpResponse = {
  status: number;
  headers: Record<string, string>;
  body: string;
};

type BrowserSpeechRecognitionEvent = {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
};

type BrowserSpeechRecognitionErrorEvent = {
  error?: string;
  message?: string;
};

type BrowserSpeechRecognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type AudioContextWithSink = AudioContext & {
  sinkId?: string;
  setSinkId?: (sinkId: string) => Promise<void>;
};

type WindowWithSpeech = Window & {
  SpeechRecognition?: new () => BrowserSpeechRecognition;
  webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  webkitAudioContext?: typeof AudioContext;
};

export type OrdisVoiceSidecarStatus = {
  running: boolean;
  healthy: boolean;
  url: string;
  pid?: number | null;
  token?: string | null;
  error?: string | null;
};

export type OrdisAudioDeviceInfo = {
  deviceId: string;
  label: string;
  kind: 'audioinput' | 'audiooutput';
};

type NdjsonAudioFrame = {
  index: number;
  mode: 'normal' | 'glitch';
  isTransition: boolean;
  text?: string;
  wavBytes: Uint8Array;
};

type CachedAudioEntry =
  | { kind: 'single'; bytes: Uint8Array; glitchVoice: boolean }
  | { kind: 'frames'; frames: NdjsonAudioFrame[] };

const MAX_VOICE_CAPTURE_MS = 60_000;
const VAD_SPEECH_RMS_THRESHOLD = 0.015;
const VAD_MIN_SPEECH_MS = 120;
const TTS_LRU_CAPACITY = 48;

const ttsAudioCache = createLruCache<string, CachedAudioEntry>(TTS_LRU_CAPACITY);

let activeAudioCtx: AudioContext | null = null;
let activeSinkId = '';
const activeScheduledSources = new Set<AudioBufferSourceNode>();
const activeScheduledTimers = new Set<ReturnType<typeof setTimeout>>();
const activeStopCallbacks = new Set<() => void>();
const activePlaybackResolves = new Set<() => void>();
let activeTurnBusDispose: (() => void) | null = null;
let activeFetchCancels = new Set<() => void>();
let activeSpeakRequestIds = new Set<string>();
let activeLevelRafId = 0;
let activeLevelFallbackTimer: ReturnType<typeof setInterval> | null = null;
let activeSpeakSeq = 0;
let activeWasapiDucked = false;
let duckTransitionEpoch = 0;
let cachedSidecarToken = '';
let cachedSidecarOrigin = '';
let recentTtsUtterances: RecentTtsUtterance[] = [];

let lastEmittedSpeaking = false;
let lastEmittedGlitch = false;
let lastEmittedLevel = 0;
let lastNativeLevelEmitMs = 0;

const CROSS_WINDOW_LEVEL_INTERVAL_MS = 62;
const CROSS_WINDOW_LEVEL_MIN_DELTA = 0.04;

const voiceInstanceId = `v-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
let stopAllListenerInstalled = false;

// Priority alert queue (for normal-priority queued alerts behind active speech)
type QueuedAlertItem = {
  text: string;
  prefs: OrdisVoicePrefs;
  lang: 'zh' | 'en';
  mood?: OrdisMood;
  resolve: () => void;
  reject: (err: unknown) => void;
};
const pendingAlertQueue: QueuedAlertItem[] = [];
let alertDrainRunning = false;

// 当前占用播放的 streamer
let busyStreamSeq = 0;
let speechIdleWaiters: Array<() => void> = [];
const deferredStreamCancels = new Set<() => void>();

function isSpeechPlaybackBusy(): boolean {
  return busyStreamSeq !== 0 && busyStreamSeq === activeSpeakSeq;
}

function notifySpeechIdleWaiters(): void {
  if (speechIdleWaiters.length === 0) return;
  queueMicrotask(() => {
    const waiters = speechIdleWaiters;
    speechIdleWaiters = [];
    for (const wake of waiters) wake();
  });
}

function releaseSpeechPlayback(seq: number): void {
  if (busyStreamSeq !== seq) return;
  busyStreamSeq = 0;
  notifySpeechIdleWaiters();
}

function runWhenSpeechIdle(start: () => void): void {
  if (isSpeechPlaybackBusy()) {
    speechIdleWaiters.push(() => runWhenSpeechIdle(start));
    return;
  }
  start();
}

export function clearOrdisTtsCache(): void {
  ttsAudioCache.clear();
}

export function getRecentOrdisTtsUtterances(): readonly RecentTtsUtterance[] {
  return recentTtsUtterances;
}

export function clearRecentOrdisTtsUtterances(): void {
  recentTtsUtterances = [];
}

function recordTtsUtteranceStarted(text: string): void {
  recentTtsUtterances = appendRecentTtsUtterance(recentTtsUtterances, text, Date.now());
}

function recordTtsUtterancesEnded(): void {
  recentTtsUtterances = markRecentTtsUtteranceEnded(recentTtsUtterances, Date.now());
}

export function getOrdisTtsCacheStats(): { size: number; hits: number; misses: number } {
  return {
    size: ttsAudioCache.size,
    hits: ttsAudioCache.hits,
    misses: ttsAudioCache.misses,
  };
}

export function shouldEmitCrossWindowVoiceLevel(params: {
  speaking: boolean;
  glitchVoice: boolean;
  voiceLevel: number;
  nowMs: number;
  prevSpeaking: boolean;
  prevGlitchVoice: boolean;
  prevVoiceLevel: number;
  prevEmitMs: number;
}): boolean {
  if (params.speaking !== params.prevSpeaking || params.glitchVoice !== params.prevGlitchVoice) {
    return true;
  }
  if (!params.speaking) return false;
  if (params.nowMs - params.prevEmitMs < CROSS_WINDOW_LEVEL_INTERVAL_MS) {
    return false;
  }
  return Math.abs(params.voiceLevel - params.prevVoiceLevel) >= CROSS_WINDOW_LEVEL_MIN_DELTA;
}

function publishSpeakingTransition(speaking: boolean, glitchVoice = false, voiceLevel?: number): void {
  const nextGlitch = speaking ? Boolean(glitchVoice) : false;
  const resolvedLevel = speaking
    ? Math.max(0.12, typeof voiceLevel === 'number' && Number.isFinite(voiceLevel) ? voiceLevel : getLocalVoiceTelemetry().voiceLevel)
    : 0;

  publishLocalVoiceTelemetry({
    speaking,
    voiceLevel: resolvedLevel,
    glitchVoice: nextGlitch,
  });

  if (lastEmittedSpeaking === speaking && lastEmittedGlitch === nextGlitch) {
    return;
  }
  lastEmittedSpeaking = speaking;
  lastEmittedGlitch = nextGlitch;
  lastEmittedLevel = resolvedLevel;
  lastNativeLevelEmitMs = Date.now();

  const payload = { speaking, voiceLevel: resolvedLevel, glitchVoice: nextGlitch };
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent(ORDIS_VOICE_SPEAKING_EVENT, { detail: payload }),
      );
    } catch {
      // ignore non-browser env
    }
  }
  if (native) {
    void emit(NATIVE_ORDIS_VOICE_SPEAKING_EVENT, payload).catch(() => {});
  }
}

function publishThrottledNativeVoiceLevel(level: number, glitchVoice: boolean): void {
  if (!native) return;
  const nowMs = Date.now();
  const nextLevel = Math.max(0, Math.min(1, Number(level.toFixed(3))));
  if (
    !shouldEmitCrossWindowVoiceLevel({
      speaking: true,
      glitchVoice,
      voiceLevel: nextLevel,
      nowMs,
      prevSpeaking: lastEmittedSpeaking,
      prevGlitchVoice: lastEmittedGlitch,
      prevVoiceLevel: lastEmittedLevel,
      prevEmitMs: lastNativeLevelEmitMs,
    })
  ) {
    return;
  }
  lastEmittedSpeaking = true;
  lastEmittedGlitch = glitchVoice;
  lastEmittedLevel = nextLevel;
  lastNativeLevelEmitMs = nowMs;
  void emit(NATIVE_ORDIS_VOICE_SPEAKING_EVENT, {
    speaking: true,
    voiceLevel: nextLevel,
    glitchVoice,
  }).catch(() => {});
}

function broadcastStopAllSpeech(): void {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent(ORDIS_VOICE_STOP_ALL_EVENT, { detail: { origin: voiceInstanceId } }),
      );
    } catch {
      // ignore non-browser env
    }
  }
  if (native) {
    void emit(NATIVE_ORDIS_VOICE_STOP_ALL_EVENT, { origin: voiceInstanceId }).catch(() => {});
  }
}

function ensureStopAllListener(): void {
  if (stopAllListenerInstalled) return;
  stopAllListenerInstalled = true;
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(ORDIS_VOICE_STOP_ALL_EVENT, ev => {
      const origin = (ev as CustomEvent<{ origin?: string }> | undefined)?.detail?.origin;
      if (origin === voiceInstanceId) return;
      stopOrdisSpeech({ broadcast: false });
    });
  }
  if (native) {
    void listen<{ origin?: string }>(NATIVE_ORDIS_VOICE_STOP_ALL_EVENT, ev => {
      if (ev.payload?.origin === voiceInstanceId) return;
      stopOrdisSpeech({ broadcast: false });
    }).catch(() => {});
  }
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (cleaned.length % 4)) % 4;
  const padded = padLen > 0 ? `${cleaned}${'='.repeat(padLen)}` : cleaned;
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function stopLocalLevelMeter(): void {
  if (activeLevelRafId && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(activeLevelRafId);
    activeLevelRafId = 0;
  }
  if (activeLevelFallbackTimer !== null) {
    clearInterval(activeLevelFallbackTimer);
    activeLevelFallbackTimer = null;
  }
}

async function applyAudioDucking(
  enable: boolean,
  prefs?: OrdisVoicePrefs,
  options?: { force?: boolean },
): Promise<void> {
  setOrdisSfxDucking(enable);
  setNotificationDucking(enable);
  if (!native) return;
  if (enable) {
    if (!prefs?.duckGameAudio) return;
    if (activeWasapiDucked && !options?.force) return;
    const myEpoch = ++duckTransitionEpoch;
    activeWasapiDucked = true;
    try {
      await invoke('audio_session_duck', { duck: true });
      if (duckTransitionEpoch !== myEpoch && !activeWasapiDucked) {
        await invoke('audio_session_duck', { duck: false }).catch(() => {});
      }
    } catch {
      if (duckTransitionEpoch === myEpoch) {
        activeWasapiDucked = false;
      }
    }
  } else if (activeWasapiDucked || options?.force) {
    ++duckTransitionEpoch;
    activeWasapiDucked = false;
    await invoke('audio_session_duck', { duck: false }).catch(() => {});
  }
}

async function shouldMuteForActiveVoiceChat(prefs: OrdisVoicePrefs): Promise<boolean> {
  if (!prefs.muteOnVoiceChat || !native) return false;
  try {
    const active = await invoke<boolean>('audio_session_vc_active');
    return Boolean(active);
  } catch {
    return false;
  }
}

async function ensureVoiceAudioContext(outputDeviceId = ''): Promise<AudioContext> {
  if (!activeAudioCtx || activeAudioCtx.state === 'closed') {
    const Ctor =
      (typeof window !== 'undefined'
        ? window.AudioContext || (window as WindowWithSpeech).webkitAudioContext
        : (globalThis as { AudioContext?: typeof AudioContext }).AudioContext);
    if (!Ctor) {
      throw new Error('Web Audio API unavailable');
    }
    activeAudioCtx = new Ctor();
    activeSinkId = '';
  }
  const desiredSink = outputDeviceId.trim();
  const sinkCtx = activeAudioCtx as AudioContextWithSink;
  if (typeof sinkCtx.setSinkId === 'function' && desiredSink !== activeSinkId) {
    try {
      await sinkCtx.setSinkId(desiredSink);
      activeSinkId = desiredSink;
    } catch {
      // Fallback gracefully to system default audio device if selected device was removed.
      activeSinkId = '';
    }
  }
  return activeAudioCtx;
}

export function isBrowserSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as WindowWithSpeech;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export async function enumerateOrdisAudioDevices(): Promise<{
  inputs: OrdisAudioDeviceInfo[];
  outputs: OrdisAudioDeviceInfo[];
  sinkIdSupported: boolean;
}> {
  const sinkIdSupported =
    typeof AudioContext !== 'undefined' &&
    typeof (AudioContext.prototype as AudioContextWithSink).setSinkId === 'function';
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return { inputs: [], outputs: [], sinkIdSupported };
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const inputs: OrdisAudioDeviceInfo[] = [];
    const outputs: OrdisAudioDeviceInfo[] = [];
    for (const d of devices) {
      if (d.kind === 'audioinput') {
        inputs.push({
          deviceId: d.deviceId,
          label: d.label || `Microphone (${d.deviceId.slice(0, 6)})`,
          kind: 'audioinput',
        });
      } else if (d.kind === 'audiooutput') {
        outputs.push({
          deviceId: d.deviceId,
          label: d.label || `Speaker (${d.deviceId.slice(0, 6)})`,
          kind: 'audiooutput',
        });
      }
    }
    return { inputs, outputs, sinkIdSupported };
  } catch {
    return { inputs: [], outputs: [], sinkIdSupported };
  }
}

function normalizeManagedSidecarOrigin(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1' && host !== '[::1]') {
      return null;
    }
    const normHost = host === 'localhost' ? '127.0.0.1' : host;
    const port = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    return `${parsed.protocol}//${normHost}:${port}`;
  } catch {
    return null;
  }
}

function normalizeSidecarStatusPayload(raw: unknown, fallbackUrl: string): OrdisVoiceSidecarStatus {
  if (!raw || typeof raw !== 'object') {
    return { running: false, healthy: false, url: fallbackUrl };
  }
  const rec = raw as Record<string, unknown>;

  const token =
    typeof rec.token === 'string' && rec.token.trim()
      ? rec.token.trim()
      : typeof rec.sessionKey === 'string' && rec.sessionKey.trim()
        ? rec.sessionKey.trim()
        : typeof rec.bearer === 'string' && rec.bearer.trim()
          ? rec.bearer.trim()
          : '';
  const url =
    typeof rec.url === 'string' && rec.url.trim()
      ? rec.url.trim()
      : typeof rec.baseUrl === 'string' && rec.baseUrl.trim()
        ? rec.baseUrl.trim()
        : fallbackUrl;
  const running = Boolean(rec.running);
  if (token) {
    cachedSidecarToken = token;
  }
  if (running || token) {
    cachedSidecarOrigin = normalizeManagedSidecarOrigin(url) ?? '';
  } else {
    cachedSidecarToken = '';
    cachedSidecarOrigin = '';
  }
  const healthy = typeof rec.healthy === 'boolean' ? rec.healthy : running;
  return {
    running,
    healthy,
    url,
    pid: typeof rec.pid === 'number' ? rec.pid : null,
    token: token || null,
    error: typeof rec.error === 'string' ? rec.error : null,
  };
}

export async function getOrdisVoiceSidecarStatus(
  fallbackUrl = 'http://127.0.0.1:8789',
): Promise<OrdisVoiceSidecarStatus> {
  if (native) {
    try {
      const raw = await invoke<unknown>('ordis_voice_sidecar_status');
      return normalizeSidecarStatusPayload(raw, fallbackUrl);
    } catch {
      // Fall through to HTTP health probe if Rust sidecar command is unavailable.
    }
  }
  const probe = await probeLocalVoiceService(fallbackUrl, 'ordis_voice', 'en');
  return {
    running: probe.ok,
    healthy: probe.ok,
    url: fallbackUrl,
    error: probe.ok ? null : probe.message,
  };
}

export async function startOrdisVoiceSidecar(
  fallbackUrl = 'http://127.0.0.1:8789',
): Promise<OrdisVoiceSidecarStatus> {
  cachedSidecarToken = '';
  cachedSidecarOrigin = '';
  if (!native) {
    const status = await getOrdisVoiceSidecarStatus(fallbackUrl);
    if (status.healthy) return status;
    return {
      running: false,
      healthy: false,
      url: fallbackUrl,
      error: 'Sidecar auto-launch requires the desktop Tauri runtime. Run `ordis-voice serve --port 8789` manually.',
    };
  }
  const raw = await invoke<unknown>('ordis_voice_sidecar_start');
  const status = normalizeSidecarStatusPayload(raw, fallbackUrl);
  if (!cachedSidecarToken) {
    try {
      const authHeader = await invoke<string | null>('ordis_voice_sidecar_auth_header');
      if (typeof authHeader === 'string' && authHeader.trim()) {
        cachedSidecarToken = authHeader.trim().replace(/^Bearer\s+/i, '').trim();
      }
    } catch {
      // ignore if optional auth command unavailable
    }
  }
  return status;
}

export async function stopOrdisVoiceSidecar(
  fallbackUrl = 'http://127.0.0.1:8789',
): Promise<OrdisVoiceSidecarStatus> {
  cachedSidecarToken = '';
  cachedSidecarOrigin = '';
  if (!native) {
    return { running: false, healthy: false, url: fallbackUrl };
  }
  const raw = await invoke<unknown>('ordis_voice_sidecar_stop');
  return normalizeSidecarStatusPayload(raw, fallbackUrl);
}

function defaultVoicePackStatus(error: string | null = null): OrdisVoicePackStatus {
  return {
    installed: false,
    packDir: '',
    engineKind: 'sapi_cephalon_dsp',
    totalBytes: 0,
    downloading: false,
    progressPct: 0,
    error,
    runtimeInstalled: false,
    ttsInstalled: false,
    sttInstalled: false,
    stageLabel: null,
  };
}

export function normalizeVoicePackStatusPayload(raw: unknown): OrdisVoicePackStatus {
  if (!raw || typeof raw !== 'object') {
    return defaultVoicePackStatus();
  }
  const rec = raw as Record<string, unknown>;
  const engineKind =
    rec.engineKind === 'sherpa_onnx' ||
    rec.engineKind === 'ordis_voice_bin' ||
    rec.engineKind === 'silero_vad_onnx'
      ? rec.engineKind
      : 'sapi_cephalon_dsp';
  return {
    installed: Boolean(rec.installed),
    packDir: typeof rec.packDir === 'string' ? rec.packDir : '',
    engineKind,
    totalBytes:
      typeof rec.totalBytes === 'number' && Number.isFinite(rec.totalBytes)
        ? Math.max(0, Math.round(rec.totalBytes))
        : 0,
    downloading: Boolean(rec.downloading),
    progressPct:
      typeof rec.progressPct === 'number' && Number.isFinite(rec.progressPct)
        ? Math.max(0, Math.min(100, Number(rec.progressPct.toFixed(1))))
        : 0,
    error: typeof rec.error === 'string' && rec.error.trim() ? rec.error.trim() : null,
    runtimeInstalled: Boolean(rec.runtimeInstalled),
    ttsInstalled: Boolean(rec.ttsInstalled),
    sttInstalled: Boolean(rec.sttInstalled),
    stageLabel:
      typeof rec.stageLabel === 'string' && rec.stageLabel.trim() ? rec.stageLabel.trim() : null,
  };
}

export async function getOrdisVoicePackStatus(): Promise<OrdisVoicePackStatus> {
  if (!native) {
    return defaultVoicePackStatus();
  }
  try {
    const raw = await invoke<unknown>('ordis_voice_pack_status');
    return normalizeVoicePackStatusPayload(raw);
  } catch (err) {
    return defaultVoicePackStatus(err instanceof Error ? err.message : String(err));
  }
}

export async function downloadOrdisVoicePack(
  mirror: OrdisVoicePackMirror = 'cn_mirror',
  components: OrdisVoicePackComponents = 'full',
): Promise<OrdisVoicePackStatus> {
  if (!native) {
    return defaultVoicePackStatus(
      'Offline voice pack download requires the desktop Tauri runtime.',
    );
  }
  const raw = await invoke<unknown>('ordis_voice_pack_download', { mirror, components });
  return normalizeVoicePackStatusPayload(raw);
}

export async function removeOrdisVoicePack(): Promise<OrdisVoicePackStatus> {
  if (!native) {
    return defaultVoicePackStatus();
  }
  const raw = await invoke<unknown>('ordis_voice_pack_remove');
  return normalizeVoicePackStatusPayload(raw);
}

export function stopOrdisSpeech(options?: { broadcast?: boolean; clearAlerts?: boolean }): void {
  ensureStopAllListener();
  for (const onStop of Array.from(activeStopCallbacks)) {
    try {
      onStop();
    } catch {
      // ignore snapshot callback error
    }
  }
  activeStopCallbacks.clear();

  activeSpeakSeq += 1;
  stopLocalLevelMeter();
  recordTtsUtterancesEnded();

  if (options?.clearAlerts !== false) {
    while (pendingAlertQueue.length > 0) {
      const item = pendingAlertQueue.shift();
      item?.resolve();
    }
    for (const cancel of Array.from(deferredStreamCancels)) cancel();
    deferredStreamCancels.clear();
  }

  for (const cancel of Array.from(activeFetchCancels)) {
    try {
      cancel();
    } catch {
      // ignore cancel errors
    }
  }
  activeFetchCancels.clear();

  if (native) {
    for (const reqId of Array.from(activeSpeakRequestIds)) {
      void invoke('assistant_http_cancel', { requestId: reqId }).catch(() => {});
    }
  }
  activeSpeakRequestIds.clear();

  for (const timer of Array.from(activeScheduledTimers)) {
    clearTimeout(timer);
  }
  activeScheduledTimers.clear();

  for (const src of Array.from(activeScheduledSources)) {
    try {
      src.onended = null;
      src.stop();
      src.disconnect();
    } catch {
      // ignore already stopped source
    }
  }
  activeScheduledSources.clear();

  if (activeTurnBusDispose) {
    const disposeBus = activeTurnBusDispose;
    activeTurnBusDispose = null;
    try {
      disposeBus();
    } catch {
      // ignore
    }
  }

  for (const settle of Array.from(activePlaybackResolves)) {
    settle();
  }
  activePlaybackResolves.clear();

  void applyAudioDucking(false);
  publishSpeakingTransition(false, false);
  if (options?.broadcast !== false) {
    broadcastStopAllSpeech();
  }
  notifySpeechIdleWaiters();
}

async function fetchBinaryViaProxy(params: {
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs?: number;
  seq: number;
}): Promise<{ status: number; bytes: Uint8Array }> {
  if (!native) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const cancel = () => {
      try {
        controller?.abort();
      } catch {
        // ignore
      }
    };
    activeFetchCancels.add(cancel);
    try {
      const res = await fetch(params.url, {
        method: 'POST',
        headers: params.headers,
        body: params.body,
        ...(controller ? { signal: controller.signal } : {}),
      });
      const arr = new Uint8Array(await res.arrayBuffer());
      return { status: res.status, bytes: arr };
    } catch (err) {
      if (controller?.signal.aborted || params.seq !== activeSpeakSeq) {
        return { status: 0, bytes: new Uint8Array(0) };
      }
      throw err;
    } finally {
      activeFetchCancels.delete(cancel);
    }
  }

  const requestId = `voice-tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  activeSpeakRequestIds.add(requestId);

  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let status = 200;
    let settled = false;

    const channel = new Channel<AssistantStreamEvent>();
    const cleanup = () => {
      channel.onmessage = () => {};
      activeSpeakRequestIds.delete(requestId);
      activeFetchCancels.delete(cancel);
    };

    const cancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      void invoke('assistant_http_cancel', { requestId }).catch(() => {});
      resolve({ status: 0, bytes: new Uint8Array(0) });
    };
    activeFetchCancels.add(cancel);

    channel.onmessage = msg => {
      if (settled) return;
      if (msg.event === 'headers') {
        status = msg.status;
      } else if (msg.event === 'chunk') {
        chunks.push(decodeBase64ToBytes(msg.dataBase64));
      } else if (msg.event === 'end') {
        settled = true;
        cleanup();
        const total = chunks.reduce((s, c) => s + c.byteLength, 0);
        const merged = new Uint8Array(total);
        let pos = 0;
        for (const c of chunks) {
          merged.set(c, pos);
          pos += c.byteLength;
        }
        resolve({ status, bytes: merged });
      } else if (msg.event === 'error') {
        settled = true;
        cleanup();
        reject(new Error(msg.message));
      }
    };

    void invoke('assistant_http_stream', {
      requestId,
      request: {
        url: params.url,
        method: 'POST',
        headers: params.headers,
        body: params.body,
        timeoutMs: params.timeoutMs ?? 45_000,
      },
      onEvent: channel,
    }).catch(err => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
}

function parseNdjsonFrameLine(line: string): NdjsonAudioFrame | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as {
      index?: unknown;
      mode?: unknown;
      is_transition?: unknown;
      text?: unknown;
      audio_wav_b64?: unknown;
    };
    if (typeof parsed.audio_wav_b64 !== 'string' || !parsed.audio_wav_b64) return null;
    return {
      index: typeof parsed.index === 'number' ? parsed.index : 0,
      mode: parsed.mode === 'glitch' ? 'glitch' : 'normal',
      isTransition: Boolean(parsed.is_transition),
      ...(typeof parsed.text === 'string' ? { text: parsed.text } : {}),
      wavBytes: decodeBase64ToBytes(parsed.audio_wav_b64),
    };
  } catch {
    return null;
  }
}

/**
 * Streams NDJSON synthesis frames from `ordis_voice_local` (`/api/synthesize/stream`),
 * invoking `onFrame` as soon as each frame line finishes arriving.
 */
async function streamNdjsonViaProxy(params: {
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs?: number;
  seq: number;
  onFrame: (frame: NdjsonAudioFrame) => void;
}): Promise<{ status: number; frames: NdjsonAudioFrame[]; errorText: string }> {
  const collected: NdjsonAudioFrame[] = [];
  const decoder = new TextDecoder('utf-8');
  let lineBuffer = '';
  let rawErrorText = '';

  const processChunkBytes = (bytes: Uint8Array, status: number, finalChunk: boolean) => {
    const text = decoder.decode(bytes, { stream: !finalChunk });
    if (status < 200 || status >= 300) {
      if (rawErrorText.length < 400) rawErrorText += text.slice(0, 400 - rawErrorText.length);
      return;
    }
    lineBuffer += text;
    let nlIdx = lineBuffer.indexOf('\n');
    while (nlIdx >= 0) {
      const line = lineBuffer.slice(0, nlIdx);
      lineBuffer = lineBuffer.slice(nlIdx + 1);
      const frame = parseNdjsonFrameLine(line);
      if (frame) {
        collected.push(frame);
        params.onFrame(frame);
      }
      nlIdx = lineBuffer.indexOf('\n');
    }
    if (finalChunk && lineBuffer.trim()) {
      const frame = parseNdjsonFrameLine(lineBuffer);
      lineBuffer = '';
      if (frame) {
        collected.push(frame);
        params.onFrame(frame);
      }
    }
  };

  if (!native) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const cancel = () => {
      try {
        controller?.abort();
      } catch {
        // ignore
      }
    };
    activeFetchCancels.add(cancel);
    try {
      const res = await fetch(params.url, {
        method: 'POST',
        headers: params.headers,
        body: params.body,
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        while (true) {
          if (params.seq !== activeSpeakSeq) {
            try {
              await reader.cancel();
            } catch {
              // ignore
            }
            return { status: 0, frames: collected, errorText: '' };
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (value) processChunkBytes(value, res.status, false);
        }
        processChunkBytes(new Uint8Array(0), res.status, true);
      } else {
        const full = new Uint8Array(await res.arrayBuffer());
        processChunkBytes(full, res.status, true);
      }
      return { status: res.status, frames: collected, errorText: rawErrorText };
    } catch (err) {
      if (controller?.signal.aborted || params.seq !== activeSpeakSeq) {
        return { status: 0, frames: collected, errorText: '' };
      }
      throw err;
    } finally {
      activeFetchCancels.delete(cancel);
    }
  }

  const requestId = `voice-ndjson-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  activeSpeakRequestIds.add(requestId);

  return new Promise((resolve, reject) => {
    let status = 200;
    let settled = false;

    const channel = new Channel<AssistantStreamEvent>();
    const cleanup = () => {
      channel.onmessage = () => {};
      activeSpeakRequestIds.delete(requestId);
      activeFetchCancels.delete(cancel);
    };

    const cancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      void invoke('assistant_http_cancel', { requestId }).catch(() => {});
      resolve({ status: 0, frames: collected, errorText: '' });
    };
    activeFetchCancels.add(cancel);

    channel.onmessage = msg => {
      if (settled) return;
      if (msg.event === 'headers') {
        status = msg.status;
      } else if (msg.event === 'chunk') {
        processChunkBytes(decodeBase64ToBytes(msg.dataBase64), status, false);
      } else if (msg.event === 'end') {
        processChunkBytes(new Uint8Array(0), status, true);
        settled = true;
        cleanup();
        resolve({ status, frames: collected, errorText: rawErrorText });
      } else if (msg.event === 'error') {
        settled = true;
        cleanup();
        reject(new Error(msg.message));
      }
    };

    void invoke('assistant_http_stream', {
      requestId,
      request: {
        url: params.url,
        method: 'POST',
        headers: params.headers,
        body: params.body,
        timeoutMs: params.timeoutMs ?? 45_000,
      },
      onEvent: channel,
    }).catch(err => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
}

function extractWavBytesFromNativeResult(
  raw: unknown,
  emptyMsgZh: string,
  emptyMsgEn: string,
  lang: 'zh' | 'en',
): Uint8Array {
  if (typeof raw === 'string' && raw.trim()) {
    return decodeBase64ToBytes(raw.trim());
  }
  if (Array.isArray(raw)) {
    return Uint8Array.from(raw.map(v => Number(v) & 0xff));
  }
  if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    const b64 =
      typeof rec.audioBase64 === 'string'
        ? rec.audioBase64
        : typeof rec.wavBase64 === 'string'
          ? rec.wavBase64
          : typeof rec.dataBase64 === 'string'
            ? rec.dataBase64
            : typeof rec.audio_wav_b64 === 'string'
              ? rec.audio_wav_b64
              : '';
    if (b64.trim()) return decodeBase64ToBytes(b64.trim());
    if (Array.isArray(rec.bytes)) {
      return Uint8Array.from(rec.bytes.map(v => Number(v) & 0xff));
    }
  }
  throw new Error(lang === 'en' ? emptyMsgEn : emptyMsgZh);
}

async function synthesizeViaWindowsSapi(
  text: string,
  rate: number,
  lang: 'zh' | 'en',
): Promise<Uint8Array> {
  if (!native) {
    throw new Error(
      lang === 'en'
        ? 'Windows SAPI zero-config TTS requires the desktop Tauri runtime.'
        : 'Windows 内置 SAPI 零配置语音仅在桌面端应用中可用。',
    );
  }
  const raw = await invoke<unknown>('ordis_sapi_tts_synthesize', {
    text,
    rate,
  });
  return extractWavBytesFromNativeResult(
    raw,
    'Windows SAPI 返回了空的音频数据。',
    'Windows SAPI returned an empty audio payload.',
    lang,
  );
}

async function synthesizeViaSherpaOffline(
  text: string,
  voice: string,
  rate: number,
  lang: 'zh' | 'en',
): Promise<Uint8Array> {
  if (!native) {
    throw new Error(
      lang === 'en'
        ? 'Built-in Sherpa-ONNX offline TTS requires the desktop Tauri runtime.'
        : '内置 Sherpa-ONNX 离线神经语音仅在桌面端应用中可用。',
    );
  }
  try {
    const raw = await invoke<unknown>('ordis_sherpa_tts_synthesize', {
      text,
      voice: voice.trim() || undefined,
      rate,
      lang,
    });
    return extractWavBytesFromNativeResult(
      raw,
      'Sherpa-ONNX 离线语音合成返回了空的音频数据。',
      'Sherpa-ONNX offline TTS returned an empty audio payload.',
      lang,
    );
  } catch (err) {
    throw new Error(localizeBackendError(err, lang));
  }
}

async function transcribeViaSherpaOffline(
  wavBytes: Uint8Array,
  sttLang: OrdisVoicePrefs['sttLang'],
  uiLang: 'zh' | 'en',
): Promise<string> {
  if (!native) {
    throw new Error(
      uiLang === 'en'
        ? 'Built-in Sherpa-ONNX offline STT requires the desktop Tauri runtime.'
        : '内置 Sherpa-ONNX 离线语音识别仅在桌面端应用中可用。',
    );
  }
  try {
    const raw = await invoke<unknown>('ordis_sherpa_stt_transcribe', {
      audioWavBase64: encodeBytesToBase64(wavBytes),
      lang: sttLang === 'auto' ? 'auto' : sttLang,
    });
    if (typeof raw === 'string') return raw.trim();
    if (raw && typeof raw === 'object') {
      const rec = raw as Record<string, unknown>;
      if (typeof rec.text === 'string') return rec.text.trim();
    }
    return '';
  } catch (err) {
    throw new Error(localizeBackendError(err, uiLang));
  }
}

function makeGlitchDistortionCurve(intensity = 1.3): Float32Array<ArrayBuffer> {
  const samples = 512;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const drive = Math.max(8, Math.min(48, intensity * 18));
  const quantSteps = 14;
  for (let i = 0; i < samples; i += 1) {
    const x = (i * 2) / (samples - 1) - 1;
    const clipped = Math.tanh(x * (1 + drive / 14));
    const crushed = Math.round(clipped * quantSteps) / quantSteps;
    curve[i] = Math.max(-1, Math.min(1, crushed * 0.68 + clipped * 0.32));
  }
  return curve;
}

function triggerMicroGlitchZap(
  ctx: AudioContext,
  destination: AudioNode,
  volume: number,
  whenSec?: number,
): void {
  if (typeof ctx.createOscillator !== 'function') return;
  try {
    const startAt =
      typeof whenSec === 'number' && Number.isFinite(whenSec)
        ? Math.max(ctx.currentTime, whenSec)
        : ctx.currentTime;
    const osc = ctx.createOscillator();
    const zapGain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1420, startAt);
    osc.frequency.exponentialRampToValueAtTime(340, startAt + 0.048);
    const peak = Math.max(0.01, Math.min(0.14, volume * 0.12));
    zapGain.gain.setValueAtTime(peak, startAt);
    zapGain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.052);
    osc.connect(zapGain);
    zapGain.connect(destination);
    osc.onended = () => {
      try {
        osc.disconnect();
        zapGain.disconnect();
      } catch {
        // ignore
      }
    };
    osc.start(startAt);
    osc.stop(startAt + 0.055);
  } catch {
    // ignore unsupported mock audio nodes
  }
}

type PersistentCephalonDspBus = {
  ctx: AudioContext;
  bypassInput: AudioNode;
  getNormalInput: () => AudioNode;
  getGlitchInput: () => AudioNode;
  masterGain: GainNode;
  analyser: AnalyserNode | null;
  applySegmentVoicing: (prosody: OrdisVoiceProsody | undefined, glitchVoice: boolean) => void;
  dispose: () => void;
};

/**
 * Builds one persistent Cephalon Web Audio DSP graph reused across all sentences of a turn,
 * lazily allocating the Cephalon filter/ring-mod chain and glitch distortion branch only when needed.
 */
function createPersistentCephalonDspBus(
  ctx: AudioContext,
  prefs: OrdisVoicePrefs,
): PersistentCephalonDspBus {
  const masterGain = ctx.createGain();
  masterGain.gain.value = Math.min(1, Math.max(0.1, prefs.ttsVolume));

  let comp: DynamicsCompressorNode | null = null;
  let hp: BiquadFilterNode | null = null;
  let presence: BiquadFilterNode | null = null;
  let lp: BiquadFilterNode | null = null;
  let dry: GainNode | null = null;
  let metallicDelay: DelayNode | null = null;
  let metallicFeedback: GainNode | null = null;
  let wet: GainNode | null = null;
  let ringOsc: OscillatorNode | null = null;
  let ringDepth: GainNode | null = null;
  let ringModGain: GainNode | null = null;
  let glitchBand: BiquadFilterNode | null = null;
  let glitchShaper: WaveShaperNode | null = null;

  const ensureCephalonChain = (): DynamicsCompressorNode => {
    if (comp) return comp;

    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -15;
    comp.ratio.value = 4.5;

    hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 235;

    presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2100;
    presence.Q.value = 1.45;
    presence.gain.value = 3.6;

    lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 5300;

    dry = ctx.createGain();
    dry.gain.value = 0.84;

    metallicDelay = ctx.createDelay(0.05);
    metallicDelay.delayTime.value = 0.0135;

    metallicFeedback = ctx.createGain();
    metallicFeedback.gain.value = 0.16;

    wet = ctx.createGain();
    wet.gain.value = 0.16;

    comp.connect(hp);
    hp.connect(presence);
    presence.connect(lp);
    lp.connect(dry);
    lp.connect(metallicDelay);
    metallicDelay.connect(wet);
    metallicDelay.connect(metallicFeedback);
    metallicFeedback.connect(metallicDelay);
    dry.connect(masterGain);
    wet.connect(masterGain);

    if (typeof ctx.createOscillator === 'function') {
      try {
        const modGain = ctx.createGain();
        const modParam = modGain.gain as unknown as AudioParam | undefined;
        if (modParam && typeof modParam.setValueAtTime === 'function') {
          modGain.gain.value = 0;
          const osc = ctx.createOscillator();
          osc.type = 'sine';
          osc.frequency.value = 68;
          const depth = ctx.createGain();
          depth.gain.value = 0.032;
          osc.connect(depth);
          depth.connect(modParam);
          lp.connect(modGain);
          modGain.connect(masterGain);
          osc.start();
          ringOsc = osc;
          ringDepth = depth;
          ringModGain = modGain;
        }
      } catch {
        ringOsc = null;
        ringDepth = null;
        ringModGain = null;
      }
    }

    return comp;
  };

  const ensureGlitchInput = (): BiquadFilterNode => {
    if (glitchBand) return glitchBand;
    const chainInput = ensureCephalonChain();
    glitchBand = ctx.createBiquadFilter();
    glitchBand.type = 'bandpass';
    glitchBand.frequency.value = 1480;
    glitchBand.Q.value = 1.5;

    if (typeof ctx.createWaveShaper === 'function') {
      try {
        const shaper = ctx.createWaveShaper();
        shaper.curve = makeGlitchDistortionCurve(1.3);
        shaper.oversample = '2x';
        glitchBand.connect(shaper);
        shaper.connect(chainInput);
        glitchShaper = shaper;
      } catch {
        glitchBand.connect(chainInput);
      }
    } else {
      glitchBand.connect(chainInput);
    }
    return glitchBand;
  };

  let analyser: AnalyserNode | null = null;
  if (typeof ctx.createAnalyser === 'function') {
    try {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      masterGain.connect(analyser);
      analyser.connect(ctx.destination);
    } catch {
      analyser = null;
      masterGain.connect(ctx.destination);
    }
  } else {
    masterGain.connect(ctx.destination);
  }

  let disposed = false;

  return {
    ctx,
    bypassInput: masterGain,
    getNormalInput() {
      return prefs.ttsCephalonFilter ? ensureCephalonChain() : masterGain;
    },
    getGlitchInput() {
      return ensureGlitchInput();
    },
    masterGain,
    analyser,
    applySegmentVoicing(prosody, glitchVoice) {
      if (!dry || !wet || !metallicDelay) return;
      dry.gain.value = glitchVoice ? 0.78 : 0.84;
      wet.gain.value = Math.min(
        0.45,
        Math.max(0.06, prosody?.cephalonWet ?? (glitchVoice ? 0.3 : 0.16)),
      );
      metallicDelay.delayTime.value = glitchVoice ? 0.011 : 0.0135;
      if (ringDepth) {
        ringDepth.gain.value = glitchVoice ? 0.048 : 0.032;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        ringOsc?.stop();
      } catch {
        // ignore
      }
      for (const node of [
        ringOsc,
        ringDepth,
        ringModGain,
        glitchShaper,
        glitchBand,
        metallicFeedback,
        metallicDelay,
        wet,
        dry,
        lp,
        presence,
        hp,
        comp,
        masterGain,
        analyser,
      ]) {
        try {
          node?.disconnect();
        } catch {
          // ignore
        }
      }
    },
  };
}

function buildTtsCacheKey(
  prefs: OrdisVoicePrefs,
  textPayload: string,
  presetOverride?: string,
  styleContext?: { mood?: OrdisMood; glitchVoice?: boolean; lang?: 'zh' | 'en' },
): string {
  return [
    prefs.ttsProvider,
    prefs.ttsBaseUrl.trim(),
    presetOverride || prefs.ttsModel.trim(),
    prefs.ttsVoice.trim(),
    styleContext?.lang ?? '',
    prefs.ttsProvider === 'openai_tts' ||
    prefs.ttsProvider === 'windows_sapi' ||
    prefs.ttsProvider === 'sherpa_onnx_local' ||
    prefs.ttsProvider === 'gemini_tts'
      ? prefs.ttsRate.toFixed(2)
      : '1.00',
    prefs.ttsProvider === 'gemini_tts'
      ? `${styleContext?.mood ?? 'idle'}:${styleContext?.glitchVoice ? 'g' : 'n'}`
      : '',
    textPayload,
  ].join('|');
}

async function resolveSidecarBearerTokenIfNeeded(
  prefs: Pick<OrdisVoicePrefs, 'ttsProvider' | 'ttsBaseUrl'>,
): Promise<string> {
  if (prefs.ttsProvider !== 'ordis_voice_local') return '';
  if (!native) return '';
  const targetOrigin = normalizeManagedSidecarOrigin(prefs.ttsBaseUrl || 'http://127.0.0.1:8789');
  if (!targetOrigin) return '';

  let managedOrigin = cachedSidecarOrigin;
  if (!managedOrigin) {
    try {
      const raw = await invoke<unknown>('ordis_voice_sidecar_status');
      const status = normalizeSidecarStatusPayload(raw, 'http://127.0.0.1:8789');
      managedOrigin = normalizeManagedSidecarOrigin(status.url) ?? '';
      if (!managedOrigin || managedOrigin !== targetOrigin) {
        return '';
      }
      if (status.token) {
        return status.token;
      }
    } catch {
      managedOrigin = normalizeManagedSidecarOrigin('http://127.0.0.1:8789') ?? '';
    }
  }
  if (!managedOrigin || managedOrigin !== targetOrigin) {
    return '';
  }
  if (cachedSidecarToken) return cachedSidecarToken;
  try {
    const authHeader = await invoke<string | null>('ordis_voice_sidecar_auth_header');
    if (typeof authHeader === 'string' && authHeader.trim()) {
      const stripped = authHeader.trim().replace(/^Bearer\s+/i, '').trim();
      if (stripped) {
        cachedSidecarToken = stripped;
        cachedSidecarOrigin = managedOrigin;
        return stripped;
      }
    }
  } catch {
    // Ignore when dedicated auth command is unavailable.
  }
  return '';
}

type SynthesizedAudioSegment = {
  bytes: Uint8Array;
  text: string;
  glitchVoice: boolean;
  mood: OrdisMood;
  prosody: OrdisVoiceProsody;
  skipLocalCephalonFilter: boolean;
  rateAlreadyApplied?: boolean;
};

type SynthesizedSentenceItem =
  | { kind: 'single'; segment: SynthesizedAudioSegment }
  | { kind: 'segments'; segments: SynthesizedAudioSegment[] }
  | { kind: 'frames'; frames: NdjsonAudioFrame[]; prosody: OrdisVoiceProsody; fallbackText: string; mood: OrdisMood };

async function synthesizePlainTextAudio(params: {
  textPayload: string;
  glitchVoice: boolean;
  mood: OrdisMood;
  prosody: OrdisVoiceProsody;
  prefs: OrdisVoicePrefs;
  lang: 'zh' | 'en';
  hasSavedKey: boolean;
  keyProfileId?: string | null;
  sidecarToken: string;
  seq: number;
  sherpaOfflineSynth?: (text: string, voice: string, rate: number, lang: 'zh' | 'en') => Promise<Uint8Array>;
  localFallbackSynth?: (text: string, rate: number, lang: 'zh' | 'en') => Promise<Uint8Array>;
}): Promise<SynthesizedAudioSegment | null> {
  const {
    textPayload,
    glitchVoice,
    mood,
    prosody,
    prefs,
    lang,
    hasSavedKey,
    keyProfileId,
    sidecarToken,
    seq,
    sherpaOfflineSynth,
    localFallbackSynth,
  } = params;
  if (!textPayload || seq !== activeSpeakSeq) return null;

  const cacheKey = buildTtsCacheKey(prefs, textPayload, undefined, { mood, glitchVoice, lang });
  const cached = ttsAudioCache.get(cacheKey);
  if (cached && cached.kind === 'single') {
    return {
      bytes: cached.bytes,
      text: textPayload,
      glitchVoice,
      mood,
      prosody,
      skipLocalCephalonFilter: false,
    };
  }

  const canCloudFallbackLocal =
    isCloudTtsProvider(prefs.ttsProvider) &&
    prefs.ttsCloudFallbackLocal !== false &&
    (Boolean(sherpaOfflineSynth) || Boolean(localFallbackSynth) || native);

  const tryLocalFallback = async (cloudError: Error): Promise<SynthesizedAudioSegment | null> => {
    if (seq !== activeSpeakSeq) {
      return null;
    }
    if (!canCloudFallbackLocal) {
      throw cloudError;
    }
    if (sherpaOfflineSynth) {
      try {
        const sherpaBytes = await sherpaOfflineSynth(textPayload, '', prefs.ttsRate, lang);
        if (seq !== activeSpeakSeq) return null;
        return {
          bytes: sherpaBytes,
          text: textPayload,
          glitchVoice,
          mood,
          prosody,
          skipLocalCephalonFilter: false,
          rateAlreadyApplied: true,
        };
      } catch {
        // Fall through to Windows SAPI below
      }
    } else if (native && !localFallbackSynth) {
      try {
        const packStatus = await getOrdisVoicePackStatus();
        if (packStatus.ttsInstalled && seq === activeSpeakSeq) {
          const sherpaBytes = await synthesizeViaSherpaOffline(textPayload, '', prefs.ttsRate, lang);
          if (seq !== activeSpeakSeq) return null;
          return {
            bytes: sherpaBytes,
            text: textPayload,
            glitchVoice,
            mood,
            prosody,
            skipLocalCephalonFilter: false,
            rateAlreadyApplied: true,
          };
        }
      } catch {
        // Fall through to Windows SAPI below
      }
    }
    try {
      const synthFn = localFallbackSynth ?? synthesizeViaWindowsSapi;
      const fallbackBytes = await synthFn(textPayload, prefs.ttsRate, lang);
      if (seq !== activeSpeakSeq) return null;
      return {
        bytes: fallbackBytes,
        text: textPayload,
        glitchVoice,
        mood,
        prosody,
        skipLocalCephalonFilter: false,
        rateAlreadyApplied: true,
      };
    } catch {
      if (seq !== activeSpeakSeq) return null;
      throw cloudError;
    }
  };

  const spec = buildTtsRequestSpec(prefs, textPayload, hasSavedKey, {
    stream: false,
    bearerToken: sidecarToken || undefined,
    keyProfileId: keyProfileId || undefined,
    mood,
    glitchVoice,
  });
  if (!spec.ok) {
    return await tryLocalFallback(new Error(lang === 'en' ? spec.errorEn : spec.errorZh));
  }

  if (spec.transport === 'tauri_sapi') {
    const bytes = await synthesizeViaWindowsSapi(textPayload, prefs.ttsRate, lang);
    if (seq !== activeSpeakSeq) return null;
    ttsAudioCache.set(cacheKey, { kind: 'single', bytes, glitchVoice });
    return {
      bytes,
      text: textPayload,
      glitchVoice,
      mood,
      prosody,
      skipLocalCephalonFilter: false,
    };
  }

  if (spec.transport === 'tauri_sherpa') {
    const synthFn = sherpaOfflineSynth ?? synthesizeViaSherpaOffline;
    try {
      const bytes = await synthFn(textPayload, prefs.ttsVoice, prefs.ttsRate, lang);
      if (seq !== activeSpeakSeq) return null;
      ttsAudioCache.set(cacheKey, { kind: 'single', bytes, glitchVoice });
      return {
        bytes,
        text: textPayload,
        glitchVoice,
        mood,
        prosody,
        skipLocalCephalonFilter: false,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? '');
      const isPackMissing =
        /ORDIS_SHERPA_TTS_NOT_INSTALLED|not installed/i.test(msg);
      if (!isPackMissing || seq !== activeSpeakSeq) {
        throw err;
      }
      const fallbackFn = localFallbackSynth ?? synthesizeViaWindowsSapi;
      const fallbackBytes = await fallbackFn(textPayload, prefs.ttsRate, lang);
      if (seq !== activeSpeakSeq) return null;
      return {
        bytes: fallbackBytes,
        text: textPayload,
        glitchVoice,
        mood,
        prosody,
        skipLocalCephalonFilter: false,
        rateAlreadyApplied: true,
      };
    }
  }

  let res: { status: number; bytes: Uint8Array };
  try {
    res = await fetchBinaryViaProxy({
      url: spec.url,
      headers: spec.headers,
      body: spec.body,
      seq,
    });
  } catch (err) {
    return await tryLocalFallback(err instanceof Error ? err : new Error(String(err)));
  }
  if (seq !== activeSpeakSeq) return null;

  if (spec.transport === 'http_gemini_json') {
    const bodyText = new TextDecoder().decode(res.bytes).trim();
    if (res.status < 200 || res.status >= 300) {
      const detail = bodyText.slice(0, 300);
      return await tryLocalFallback(
        new Error(
          lang === 'en'
            ? `Gemini TTS returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`
            : `Gemini 语音合成返回 HTTP ${res.status}${detail ? `：${detail}` : ''}`,
        ),
      );
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      return await tryLocalFallback(
        new Error(
          lang === 'en'
            ? 'Gemini TTS returned invalid JSON response.'
            : 'Gemini 语音合成返回了无效的 JSON 响应。',
        ),
      );
    }
    const audioB64 = extractGeminiInteractionAudioBase64(parsed);
    if (!audioB64) {
      return await tryLocalFallback(
        new Error(
          lang === 'en'
            ? 'Gemini TTS response did not include audio output.'
            : 'Gemini 语音合成响应中未包含音频数据。',
        ),
      );
    }
    let wavBytes: Uint8Array;
    try {
      wavBytes = decodeBase64ToBytes(audioB64);
    } catch {
      return await tryLocalFallback(
        new Error(
          lang === 'en'
            ? 'Gemini TTS returned invalid base64 audio data.'
            : 'Gemini 语音合成返回了无效的 Base64 音频数据。',
        ),
      );
    }
    if (wavBytes.byteLength < 64) {
      return await tryLocalFallback(
        new Error(
          lang === 'en'
            ? 'Gemini TTS returned an empty audio payload.'
            : 'Gemini 语音合成返回了空的音频数据。',
        ),
      );
    }
    ttsAudioCache.set(cacheKey, {
      kind: 'single',
      bytes: wavBytes,
      glitchVoice,
    });
    return {
      bytes: wavBytes,
      text: textPayload,
      glitchVoice,
      mood,
      prosody,
      skipLocalCephalonFilter: false,
    };
  }

  if (res.status < 200 || res.status >= 300 || res.bytes.byteLength < 64) {
    const errText = new TextDecoder().decode(res.bytes.slice(0, 300)).trim();
    return await tryLocalFallback(
      new Error(
        lang === 'en'
          ? `TTS service returned HTTP ${res.status}${errText ? `: ${errText}` : ''}`
          : `语音合成服务返回 HTTP ${res.status}${errText ? `：${errText}` : ''}`,
      ),
    );
  }
  ttsAudioCache.set(cacheKey, {
    kind: 'single',
    bytes: res.bytes,
    glitchVoice,
  });
  return {
    bytes: res.bytes,
    text: textPayload,
    glitchVoice,
    mood,
    prosody,
    skipLocalCephalonFilter: false,
  };
}

async function synthesizeSentenceChunk(params: {
  sentence: string;
  prefs: OrdisVoicePrefs;
  lang: 'zh' | 'en';
  mood?: OrdisMood;
  hasSavedKey: boolean;
  keyProfileId?: string | null;
  sidecarToken: string;
  seq: number;
  sherpaOfflineSynth?: (text: string, voice: string, rate: number, lang: 'zh' | 'en') => Promise<Uint8Array>;
  localFallbackSynth?: (text: string, rate: number, lang: 'zh' | 'en') => Promise<Uint8Array>;
  onStreamFrame?: (frame: NdjsonAudioFrame, prosody: OrdisVoiceProsody, fallbackText: string, mood: OrdisMood) => void;
}): Promise<SynthesizedSentenceItem | null> {
  const {
    sentence,
    prefs,
    lang,
    mood,
    hasSavedKey,
    keyProfileId,
    sidecarToken,
    seq,
    sherpaOfflineSynth,
    localFallbackSynth,
  } = params;
  if (seq !== activeSpeakSeq) return null;

  const converted = convertOrdisTagsToVoiceMarkup(sentence, mood);
  const textPayload =
    prefs.ttsProvider === 'ordis_voice_local' ? converted.markup : converted.plainText;
  if (!textPayload) return null;

  // For non-sidecar providers, split sentences containing intra-sentence glitch spans into sequential segments.
  if (prefs.ttsProvider !== 'ordis_voice_local') {
    const glitchSegments = splitGlitchSpeechSegments(sentence, mood);
    if (glitchSegments.length > 1) {
      const rendered: SynthesizedAudioSegment[] = [];
      for (const seg of glitchSegments) {
        if (seq !== activeSpeakSeq) return null;
        const segProsody = resolveOrdisMoodProsody(seg.mood);
        const item = await synthesizePlainTextAudio({
          textPayload: seg.text,
          glitchVoice: seg.glitch,
          mood: seg.mood,
          prosody: segProsody,
          prefs,
          lang,
          hasSavedKey,
          keyProfileId,
          sidecarToken,
          seq,
          sherpaOfflineSynth,
          localFallbackSynth,
        });
        if (item) rendered.push(item);
      }
      if (rendered.length === 0) return null;
      return { kind: 'segments', segments: rendered };
    }
    const singleSeg = glitchSegments[0];
    const singleMood = singleSeg?.mood ?? converted.effectiveMood;
    const singleGlitch = singleSeg ? singleSeg.glitch : converted.hasGlitch;
    const item = await synthesizePlainTextAudio({
      textPayload: singleSeg?.text ?? textPayload,
      glitchVoice: singleGlitch,
      mood: singleMood,
      prosody: resolveOrdisMoodProsody(singleMood),
      prefs,
      lang,
      hasSavedKey,
      keyProfileId,
      sidecarToken,
      seq,
      sherpaOfflineSynth,
      localFallbackSynth,
    });
    return item ? { kind: 'single', segment: item } : null;
  }

  const presetOverride = prefs.ttsModel.trim() || converted.prosody.preset;
  const cacheKey = buildTtsCacheKey(prefs, textPayload, presetOverride, { lang });
  const cached = ttsAudioCache.get(cacheKey);
  if (cached) {
    if (cached.kind === 'frames') {
      if (params.onStreamFrame) {
        for (const frame of cached.frames) {
          params.onStreamFrame(frame, converted.prosody, converted.plainText, converted.effectiveMood);
        }
      }
      return {
        kind: 'frames',
        frames: cached.frames,
        prosody: converted.prosody,
        fallbackText: converted.plainText,
        mood: converted.effectiveMood,
      };
    }
    return {
      kind: 'single',
      segment: {
        bytes: cached.bytes,
        text: converted.plainText,
        glitchVoice: converted.hasGlitch,
        mood: converted.effectiveMood,
        prosody: converted.prosody,
        skipLocalCephalonFilter: true,
      },
    };
  }

  const spec = buildTtsRequestSpec(prefs, textPayload, hasSavedKey, {
    stream: true,
    bearerToken: sidecarToken || undefined,
    presetOverride,
  });
  if (!spec.ok) {
    throw new Error(lang === 'en' ? spec.errorEn : spec.errorZh);
  }

  const res = await streamNdjsonViaProxy({
    url: spec.url,
    headers: spec.headers,
    body: spec.body,
    seq,
    onFrame: frame => {
      params.onStreamFrame?.(frame, converted.prosody, converted.plainText, converted.effectiveMood);
    },
  });
  if (seq !== activeSpeakSeq) return null;
  if (res.status < 200 || res.status >= 300 || res.frames.length === 0) {
    const detail = res.errorText.trim();
    throw new Error(
      lang === 'en'
        ? `Ordis voice service returned HTTP ${res.status}${detail ? `: ${detail}` : ''}`
        : `Ordis 本地语音服务返回 HTTP ${res.status}${detail ? `：${detail}` : ''}`,
    );
  }
  ttsAudioCache.set(cacheKey, { kind: 'frames', frames: res.frames });
  return {
    kind: 'frames',
    frames: res.frames,
    prosody: converted.prosody,
    fallbackText: converted.plainText,
    mood: converted.effectiveMood,
  };
}

export type OrdisSegmentPlayEvent = {
  text: string;
  glitch: boolean;
  mood: OrdisMood;
  index: number;
};

export type OrdisSpeechStreamer = {
  push: (delta: string) => void;
  setMood?: (mood: OrdisMood) => void;
  getSpokenTextPrefix: () => string;
  finish: () => Promise<void>;
  cancel: () => void;
};

function joinSpokenSegments(parts: readonly string[]): string {
  let acc = '';
  for (const raw of parts) {
    const seg = raw.trim();
    if (!seg) continue;
    if (!acc) {
      acc = seg;
      continue;
    }
    const prevEnd = acc[acc.length - 1] ?? '';
    const nextStart = seg[0] ?? '';
    const needsSpace =
      /[A-Za-z0-9.,!?;:'")\]-]/.test(prevEnd) && /[A-Za-z0-9("'[]/.test(nextStart);
    acc = needsSpace ? `${acc} ${seg}` : `${acc}${seg}`;
  }
  return acc;
}

/**
 * Incremental streaming TTS pipeline:
 * - Accepts incremental LLM text deltas via `.push(delta)`
 * - Splits CN/EN sentences cleanly via `splitStreamingSentences`
 * - Pipelines synthesis for sentence N+1 concurrently while sentence N plays
 * - Supports NDJSON frame streaming on `ordis_voice_local`, intra-sentence WebAudio Glitch DSP
 *   on all other providers, audio-aligned `onSegmentPlayStart`, and instant barge-in cancel
 */
export function createOrdisSpeechStreamer(options: {
  prefs: OrdisVoicePrefs;
  lang?: 'zh' | 'en';
  mood?: OrdisMood;
  bargeIn?: boolean;
  sherpaOfflineSynth?: (text: string, voice: string, rate: number, lang: 'zh' | 'en') => Promise<Uint8Array>;
  localFallbackSynth?: (text: string, rate: number, lang: 'zh' | 'en') => Promise<Uint8Array>;
  onSegmentPlayStart?: (seg: OrdisSegmentPlayEvent) => void;
  onError?: (err: Error) => void;
}): OrdisSpeechStreamer {
  if (options.bargeIn === false && isSpeechPlaybackBusy()) {
    return createDeferredSpeechStreamer(options);
  }
  return createActiveSpeechStreamer(options);
}

type OrdisSpeechStreamerOptions = Parameters<typeof createOrdisSpeechStreamer>[0];

// 不打断时排队到当前播放结束后再开始
function createDeferredSpeechStreamer(options: OrdisSpeechStreamerOptions): OrdisSpeechStreamer {
  let inner: OrdisSpeechStreamer | null = null;
  let buffered = '';
  let mood = options.mood;
  let finishedInput = false;
  let cancelled = false;
  let markReady: () => void = () => {};
  let readyResolved = false;
  const resolveReadyOnce = () => {
    if (readyResolved) return;
    readyResolved = true;
    markReady();
  };
  const ready = new Promise<void>(resolve => {
    markReady = resolve;
  });
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    buffered = '';
    deferredStreamCancels.delete(cancel);
    inner?.cancel();
    resolveReadyOnce();
  };
  deferredStreamCancels.add(cancel);
  runWhenSpeechIdle(() => {
    deferredStreamCancels.delete(cancel);
    if (!cancelled) {
      inner = createActiveSpeechStreamer({ ...options, mood });
      if (buffered) inner.push(buffered);
      buffered = '';
    }
    resolveReadyOnce();
  });
  return {
    push(delta: string): void {
      if (cancelled || finishedInput || !delta) return;
      if (inner) inner.push(delta);
      else buffered += delta;
    },
    setMood(nextMood: OrdisMood): void {
      mood = nextMood;
      inner?.setMood?.(nextMood);
    },
    async finish(): Promise<void> {
      finishedInput = true;
      if (cancelled) return;
      await ready;
      if (cancelled || !inner) return;
      await inner.finish();
    },
    cancel,
    getSpokenTextPrefix(): string {
      return inner?.getSpokenTextPrefix() ?? '';
    },
  };
}

function createActiveSpeechStreamer(options: OrdisSpeechStreamerOptions): OrdisSpeechStreamer {
  const { prefs, lang = 'zh' } = options;
  let activeMood: OrdisMood | undefined = options.mood;
  if (options.bargeIn !== false) {
    stopOrdisSpeech();
  }
  const seq = ++activeSpeakSeq;
  busyStreamSeq = seq;

  let textBuffer = '';
  let finishedInput = false;
  let cancelled = false;
  let doneSettled = false;
  let mutedByVc = false;
  let prepPromise: Promise<{
    hasSavedKey: boolean;
    keyProfileId: string | null;
    sidecarToken: string;
    muted: boolean;
  }> | null = null;
  let firstError: Error | null = null;
  let segmentPlayIndex = 0;

  // Deterministic fallback spoken list for non-clock mock AudioContexts
  const spokenSegments: string[] = [];
  // Sample-accurate Web Audio clock schedule ledger
  type ScheduledClockSegment = {
    text: string;
    startTime: number;
    endTime: number;
    ended: boolean;
  };
  const scheduledClockSegments: ScheduledClockSegment[] = [];
  let hasAudioClockSchedule = false;
  let frozenSpokenPrefix: string | null = null;

  let turnDspBus: PersistentCephalonDspBus | null = null;
  let nextScheduledTime = 0;
  let meterRunningForTurn = false;
  let currentGlitchFlag = false;

  type PlaybackTask = {
    bytes: Uint8Array;
    text: string;
    mood: OrdisMood;
    glitchVoice: boolean;
    prosody: OrdisVoiceProsody;
    skipLocalCephalonFilter: boolean;
    rateAlreadyApplied?: boolean;
  };

  const pendingSentences: string[] = [];
  const inFlightJobs: Array<{
    sentence: string;
    liveStreamPlayback: boolean;
    done: Promise<SynthesizedSentenceItem | null>;
  }> = [];
  const playbackQueue: PlaybackTask[] = [];
  const activeScheduledPromises = new Set<Promise<void>>();
  let playbackLoopRunning = false;
  let synthLoopRunning = false;
  let finishResolvers: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];

  const computeLiveSpokenPrefix = (): string => {
    if (frozenSpokenPrefix !== null) return frozenSpokenPrefix;
    if (!hasAudioClockSchedule || !turnDspBus) {
      return joinSpokenSegments(spokenSegments);
    }
    const nowAudio = turnDspBus.ctx.currentTime;
    const parts: string[] = [];
    for (const seg of scheduledClockSegments) {
      const clean = seg.text.trim();
      if (!clean) continue;
      if (seg.ended || nowAudio >= seg.endTime) {
        parts.push(clean);
      } else if (nowAudio > seg.startTime) {
        const span = seg.endTime - seg.startTime;
        const ratio =
          span > 1e-6 ? Math.min(1, Math.max(0, (nowAudio - seg.startTime) / span)) : 1;
        const chars = Math.min(clean.length, Math.max(0, Math.round(clean.length * ratio)));
        if (chars > 0) {
          const partial = clean.slice(0, chars).trimEnd();
          if (partial) parts.push(partial);
        }
      }
    }
    return joinSpokenSegments(parts);
  };

  const snapshotPrefixOnInterrupt = () => {
    if (frozenSpokenPrefix === null) {
      frozenSpokenPrefix = computeLiveSpokenPrefix();
    }
  };
  activeStopCallbacks.add(snapshotPrefixOnInterrupt);

  const disposeTurnAudio = () => {
    activeStopCallbacks.delete(snapshotPrefixOnInterrupt);
    if (turnDspBus) {
      const bus = turnDspBus;
      turnDspBus = null;
      if (activeTurnBusDispose === bus.dispose) {
        activeTurnBusDispose = null;
      }
      bus.dispose();
    }
    meterRunningForTurn = false;
  };

  const startTurnLevelMeter = (bus: PersistentCephalonDspBus) => {
    if (meterRunningForTurn || !bus.analyser) return;
    meterRunningForTurn = true;
    const analyser = bus.analyser;
    const sampleBuf = new Uint8Array(analyser.fftSize);
    stopLocalLevelMeter();
    const sampleFrame = () => {
      if (seq !== activeSpeakSeq || !turnDspBus || turnDspBus !== bus) {
        stopLocalLevelMeter();
        return;
      }
      analyser.getByteTimeDomainData(sampleBuf);
      const level = computePcmRmsAmplitude(sampleBuf);
      publishLocalVoiceTelemetry({
        speaking: true,
        voiceLevel: level,
        glitchVoice: currentGlitchFlag,
      });
      publishThrottledNativeVoiceLevel(level, currentGlitchFlag);
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        activeLevelRafId = window.requestAnimationFrame(sampleFrame);
      }
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      activeLevelRafId = window.requestAnimationFrame(sampleFrame);
    } else {
      activeLevelFallbackTimer = setInterval(sampleFrame, 16);
    }
  };

  const ensurePrep = () => {
    if (!prepPromise) {
      prepPromise = (async () => {
        const muted = await shouldMuteForActiveVoiceChat(prefs);
        if (muted) {
          mutedByVc = true;
          return { hasSavedKey: false, keyProfileId: null, sidecarToken: '', muted: true };
        }
        const [savedProfiles, sidecarToken] = await Promise.all([
          listSavedAssistantKeyProfiles().catch(() => [] as string[]),
          resolveSidecarBearerTokenIfNeeded(prefs),
        ]);
        if (seq === activeSpeakSeq && !cancelled) {
          await applyAudioDucking(true, prefs);
          if ((cancelled || seq !== activeSpeakSeq) && !isSpeechPlaybackBusy()) {
            await applyAudioDucking(false, undefined, { force: true });
          }
        }
        const keyProfileId =
          prefs.ttsProvider === 'gemini_tts'
            ? resolveGeminiVoiceKeyProfile(
                prefs.ttsBaseUrl,
                savedProfiles,
                ORDIS_VOICE_TTS_KEY_PROFILE,
              )
            : savedProfiles.includes(ORDIS_VOICE_TTS_KEY_PROFILE)
              ? ORDIS_VOICE_TTS_KEY_PROFILE
              : null;
        return {
          hasSavedKey: Boolean(keyProfileId),
          keyProfileId,
          sidecarToken,
          muted: false,
        };
      })();
    }
    return prepPromise;
  };

  const checkDone = () => {
    if (doneSettled) return;
    const naturalDone =
      finishedInput &&
      pendingSentences.length === 0 &&
      inFlightJobs.length === 0 &&
      playbackQueue.length === 0 &&
      activeScheduledPromises.size === 0 &&
      !playbackLoopRunning &&
      !synthLoopRunning;

    if (!cancelled && seq === activeSpeakSeq && !naturalDone) {
      return;
    }

    if (cancelled || seq !== activeSpeakSeq) {
      snapshotPrefixOnInterrupt();
    } else if (hasAudioClockSchedule) {
      // Mark all segments ended before tearing down turnDspBus so post-finish getSpokenTextPrefix() is exact.
      for (const seg of scheduledClockSegments) {
        seg.ended = true;
      }
      frozenSpokenPrefix = joinSpokenSegments(
        scheduledClockSegments.map(s => s.text.trim()).filter(Boolean),
      );
    }

    doneSettled = true;
    disposeTurnAudio();
    if (seq === activeSpeakSeq && !cancelled) {
      stopLocalLevelMeter();
      recordTtsUtterancesEnded();
      void applyAudioDucking(false);
      publishSpeakingTransition(false, false);
    }
    releaseSpeechPlayback(seq);
    const waiters = finishResolvers;
    finishResolvers = [];
    for (const w of waiters) {
      if (firstError && !cancelled && seq === activeSpeakSeq) {
        w.reject(firstError);
      } else {
        w.resolve();
      }
    }
  };

  const ensureTurnBus = async (): Promise<PersistentCephalonDspBus | null> => {
    const ctx = await ensureVoiceAudioContext(prefs.ttsOutputDeviceId);
    if (ctx.state === 'suspended') {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let cancelWait: (() => void) | null = null;
      try {
        await new Promise<void>(resolve => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            if (timer !== null) {
              clearTimeout(timer);
              timer = null;
            }
            if (cancelWait) {
              activeStopCallbacks.delete(cancelWait);
              cancelWait = null;
            }
            resolve();
          };
          cancelWait = done;
          activeStopCallbacks.add(done);
          timer = setTimeout(done, 450);
          void Promise.resolve(ctx.resume()).then(done, done);
        });
      } finally {
        if (timer !== null) clearTimeout(timer);
        if (cancelWait) activeStopCallbacks.delete(cancelWait);
      }
      if ((ctx.state as AudioContextState) !== 'running') {
        return null;
      }
    }
    if (cancelled || seq !== activeSpeakSeq) return null;
    if (!turnDspBus || turnDspBus.ctx !== ctx) {
      turnDspBus?.dispose();
      turnDspBus = createPersistentCephalonDspBus(ctx, prefs);
      activeTurnBusDispose = turnDspBus.dispose;
      nextScheduledTime = 0;
    }
    return turnDspBus;
  };

  const decodeAndScheduleTask = async (task: PlaybackTask, playIndex: number): Promise<boolean> => {
    const bus = await ensureTurnBus();
    if (!bus || cancelled || seq !== activeSpeakSeq) return false;

    const copy = new ArrayBuffer(task.bytes.byteLength);
    new Uint8Array(copy).set(task.bytes);
    const decoded = await bus.ctx.decodeAudioData(copy);
    if (cancelled || seq !== activeSpeakSeq) return false;

    const glitchVoice = Boolean(task.glitchVoice);
    const src = bus.ctx.createBufferSource();
    src.buffer = decoded;

    const applyPlaybackRate =
      !task.rateAlreadyApplied &&
      (prefs.ttsProvider === 'fish_speech_local' ||
        prefs.ttsProvider === 'ordis_voice_local' ||
        prefs.ttsProvider === 'gemini_tts');
    const rateScale = applyPlaybackRate
      ? prefs.ttsRate * (task.prosody?.speed ?? 1)
      : (task.prosody?.speed ?? 1);
    const playbackRate = Math.min(1.55, Math.max(0.7, rateScale));
    src.playbackRate.value = playbackRate;

    const combinedPitch = prefs.ttsPitch * (task.prosody?.pitch ?? 1);
    const glitchDetuneCents = glitchVoice && !task.skipLocalCephalonFilter ? -135 : 0;
    const rawDetune = (combinedPitch - 1) * 400 + glitchDetuneCents;
    let appliedDetune = 0;
    if (Math.abs(rawDetune) > 2 && 'detune' in src && src.detune) {
      appliedDetune = Math.max(-600, Math.min(600, rawDetune));
      src.detune.value = appliedDetune;
    }

    const applyGlitchDsp = glitchVoice && !task.skipLocalCephalonFilter;
    if (task.skipLocalCephalonFilter) {
      src.connect(bus.bypassInput);
    } else if (applyGlitchDsp) {
      src.connect(bus.getGlitchInput());
    } else {
      src.connect(bus.getNormalInput());
    }

    const rawDuration = (decoded as { duration?: unknown }).duration;
    const hasValidDuration =
      typeof rawDuration === 'number' && Number.isFinite(rawDuration) && rawDuration > 0;

    let startFired = false;
    const fireSegmentStart = () => {
      if (startFired || cancelled || seq !== activeSpeakSeq) return;
      startFired = true;
      bus.applySegmentVoicing(task.prosody, glitchVoice);
      currentGlitchFlag = glitchVoice;
      const cleanSeg = task.text.trim();
      if (cleanSeg) {
        if (!hasValidDuration) {
          spokenSegments.push(cleanSeg);
        }
        recordTtsUtteranceStarted(cleanSeg);
      }
      publishSpeakingTransition(true, glitchVoice);
      startTurnLevelMeter(bus);
      options.onSegmentPlayStart?.({
        text: task.text,
        glitch: glitchVoice,
        mood: task.mood,
        index: playIndex,
      });
    };

    if (hasValidDuration) {
      hasAudioClockSchedule = true;
      const effectiveRate = playbackRate * Math.pow(2, appliedDetune / 1200);
      const startAt = Math.max(bus.ctx.currentTime + 0.008, nextScheduledTime);
      const segDuration = (rawDuration as number) / Math.max(0.25, effectiveRate);
      const endAt = startAt + segDuration;
      nextScheduledTime = endAt;

      const clockEntry: ScheduledClockSegment = {
        text: task.text,
        startTime: startAt,
        endTime: endAt,
        ended: false,
      };
      scheduledClockSegments.push(clockEntry);

      const delayMs = Math.max(0, (startAt - bus.ctx.currentTime) * 1000);
      let startTimer: ReturnType<typeof setTimeout> | null = null;
      if (delayMs <= 16) {
        fireSegmentStart();
      } else {
        startTimer = setTimeout(() => {
          if (startTimer !== null) activeScheduledTimers.delete(startTimer);
          startTimer = null;
          fireSegmentStart();
        }, delayMs);
        activeScheduledTimers.add(startTimer);
      }

      const endedPromise = new Promise<void>(resolve => {
        let settled = false;
        const settle = () => {
          if (settled) return;
          settled = true;
          if (startTimer !== null) {
            clearTimeout(startTimer);
            activeScheduledTimers.delete(startTimer);
            startTimer = null;
          }
          src.onended = null;
          activeScheduledSources.delete(src);
          activePlaybackResolves.delete(settle);
          try {
            src.disconnect();
          } catch {
            // ignore
          }
          resolve();
        };
        activePlaybackResolves.add(settle);
        activeScheduledSources.add(src);
        src.onended = () => {
          if (!cancelled && seq === activeSpeakSeq) {
            fireSegmentStart();
            clockEntry.ended = true;
          }
          settle();
        };
        try {
          if (applyGlitchDsp) {
            triggerMicroGlitchZap(bus.ctx, bus.masterGain, prefs.ttsVolume, startAt);
          }
          src.start(startAt);
        } catch {
          clockEntry.ended = true;
          settle();
        }
      });

      activeScheduledPromises.add(endedPromise);
      void endedPromise.finally(() => {
        activeScheduledPromises.delete(endedPromise);
        checkDone();
      });
      return true;
    }

    // Fallback for unit-test mocks whose decodeAudioData returns `{}` without duration
    await new Promise<void>(resolve => {
      let settled = false;
      const settle = () => {
        if (settled) return;
        settled = true;
        src.onended = null;
        activeScheduledSources.delete(src);
        activePlaybackResolves.delete(settle);
        try {
          src.disconnect();
        } catch {
          // ignore
        }
        resolve();
      };
      activePlaybackResolves.add(settle);
      activeScheduledSources.add(src);
      src.onended = () => {
        settle();
      };
      try {
        if (applyGlitchDsp) {
          triggerMicroGlitchZap(bus.ctx, bus.masterGain, prefs.ttsVolume);
        }
        fireSegmentStart();
        src.start(0);
      } catch {
        settle();
      }
    });
    return true;
  };

  const drainPlaybackQueue = async () => {
    if (playbackLoopRunning) return;
    playbackLoopRunning = true;
    try {
      while (playbackQueue.length > 0 && !cancelled && seq === activeSpeakSeq) {
        while (activeScheduledPromises.size >= 4 && !cancelled && seq === activeSpeakSeq) {
          await Promise.race(activeScheduledPromises);
        }
        if (cancelled || seq !== activeSpeakSeq) break;
        const task = playbackQueue.shift();
        if (!task) break;
        const playIndex = segmentPlayIndex;
        segmentPlayIndex += 1;
        const scheduled = await decodeAndScheduleTask(task, playIndex);
        if (!scheduled) {
          playbackQueue.length = 0;
          break;
        }
      }
    } catch (err) {
      if (!cancelled && seq === activeSpeakSeq) {
        const error = err instanceof Error ? err : new Error(String(err));
        if (!firstError) firstError = error;
        options.onError?.(error);
      }
    } finally {
      playbackLoopRunning = false;
      if (playbackQueue.length > 0 && !cancelled && seq === activeSpeakSeq) {
        void drainPlaybackQueue();
      } else {
        checkDone();
      }
    }
  };

  const pumpSynthAndPlayback = async () => {
    if (synthLoopRunning) return;
    synthLoopRunning = true;
    try {
      const prep = await ensurePrep();
      if (prep.muted || mutedByVc || cancelled || seq !== activeSpeakSeq) {
        pendingSentences.length = 0;
        inFlightJobs.length = 0;
        return;
      }

      const startNextJobs = () => {
        const maxPrefetch =
          prefs.ttsProvider === 'ordis_voice_local' ||
          (prefs.ttsProvider === 'sherpa_onnx_local' && !prefs.ttsBaseUrl.trim())
            ? 1
            : 2;
        while (
          pendingSentences.length > 0 &&
          inFlightJobs.length < maxPrefetch &&
          !cancelled &&
          seq === activeSpeakSeq
        ) {
          const sentence = pendingSentences.shift();
          if (!sentence) break;
          const liveStreamPlayback =
            prefs.ttsProvider === 'ordis_voice_local' && inFlightJobs.length === 0;
          const done = synthesizeSentenceChunk({
            sentence,
            prefs,
            lang,
            mood: activeMood,
            hasSavedKey: prep.hasSavedKey,
            keyProfileId: prep.keyProfileId,
            sidecarToken: prep.sidecarToken,
            seq,
            sherpaOfflineSynth: options.sherpaOfflineSynth,
            localFallbackSynth: options.localFallbackSynth,
            onStreamFrame: liveStreamPlayback
              ? (frame, prosody, fallbackText, effectiveMood) => {
                  if (cancelled || seq !== activeSpeakSeq) return;
                  const isGlitch = frame.mode === 'glitch';
                  playbackQueue.push({
                    bytes: frame.wavBytes,
                    text: frame.text || fallbackText,
                    mood: isGlitch ? 'glitch' : effectiveMood,
                    glitchVoice: isGlitch,
                    prosody,
                    skipLocalCephalonFilter: true,
                  });
                  void drainPlaybackQueue();
                }
              : undefined,
          });
          inFlightJobs.push({ sentence, liveStreamPlayback, done });
        }
      };

      startNextJobs();
      while (inFlightJobs.length > 0 && !cancelled && seq === activeSpeakSeq) {
        const current = inFlightJobs[0];
        let result: SynthesizedSentenceItem | null = null;
        try {
          result = await current.done;
        } catch (err) {
          if (!cancelled && seq === activeSpeakSeq) {
            const error = err instanceof Error ? err : new Error(String(err));
            if (!firstError) firstError = error;
            options.onError?.(error);
          }
          inFlightJobs.shift();
          startNextJobs();
          continue;
        }
        inFlightJobs.shift();
        startNextJobs();

        if (!result || cancelled || seq !== activeSpeakSeq) continue;

        if (result.kind === 'frames') {
          if (!current.liveStreamPlayback) {
            for (const frame of result.frames) {
              const isGlitch = frame.mode === 'glitch';
              playbackQueue.push({
                bytes: frame.wavBytes,
                text: frame.text || result.fallbackText,
                mood: isGlitch ? 'glitch' : result.mood,
                glitchVoice: isGlitch,
                prosody: result.prosody,
                skipLocalCephalonFilter: true,
              });
            }
          }
          void drainPlaybackQueue();
        } else if (result.kind === 'segments') {
          for (const seg of result.segments) {
            playbackQueue.push({
              bytes: seg.bytes,
              text: seg.text,
              mood: seg.mood,
              glitchVoice: seg.glitchVoice,
              prosody: seg.prosody,
              skipLocalCephalonFilter: seg.skipLocalCephalonFilter,
              rateAlreadyApplied: seg.rateAlreadyApplied,
            });
          }
          void drainPlaybackQueue();
        } else {
          playbackQueue.push({
            bytes: result.segment.bytes,
            text: result.segment.text,
            mood: result.segment.mood,
            glitchVoice: result.segment.glitchVoice,
            prosody: result.segment.prosody,
            skipLocalCephalonFilter: result.segment.skipLocalCephalonFilter,
            rateAlreadyApplied: result.segment.rateAlreadyApplied,
          });
          void drainPlaybackQueue();
        }
      }
    } finally {
      synthLoopRunning = false;
      if (pendingSentences.length > 0 && !cancelled && seq === activeSpeakSeq) {
        void pumpSynthAndPlayback();
      } else {
        checkDone();
      }
    }
  };

  const enqueueExtractedSentences = (flush: boolean) => {
    if (cancelled || seq !== activeSpeakSeq) return;
    if (!flush) {
      const lastOpenSq = textBuffer.lastIndexOf('[');
      if (lastOpenSq >= 0 && textBuffer.indexOf(']', lastOpenSq) === -1) {
        return;
      }
      const lastOpenZh = textBuffer.lastIndexOf('【');
      if (lastOpenZh >= 0 && textBuffer.indexOf('】', lastOpenZh) === -1) {
        return;
      }
    }
    const { sentences, remainder } = splitStreamingSentences(textBuffer, flush);
    textBuffer = remainder;
    if (sentences.length > 0) {
      pendingSentences.push(...sentences);
      void pumpSynthAndPlayback();
    } else if (flush) {
      checkDone();
    }
  };

  return {
    push(delta: string): void {
      if (cancelled || finishedInput || !delta) return;
      textBuffer += delta;
      enqueueExtractedSentences(false);
    },
    setMood(nextMood: OrdisMood): void {
      activeMood = nextMood;
    },
    getSpokenTextPrefix(): string {
      return computeLiveSpokenPrefix();
    },
    finish(): Promise<void> {
      if (cancelled || seq !== activeSpeakSeq) {
        checkDone();
        return Promise.resolve();
      }
      finishedInput = true;
      enqueueExtractedSentences(true);
      if (doneSettled) {
        return firstError ? Promise.reject(firstError) : Promise.resolve();
      }
      return new Promise<void>((resolve, reject) => {
        finishResolvers.push({ resolve, reject });
        checkDone();
      });
    },
    cancel(): void {
      if (cancelled) return;
      snapshotPrefixOnInterrupt();
      cancelled = true;
      pendingSentences.length = 0;
      playbackQueue.length = 0;
      if (seq === activeSpeakSeq) {
        stopOrdisSpeech();
      }
      checkDone();
    },
  };
}

/**
 * Speaks a full reply without 420-char truncation by chunking into CN/EN sentences and
 * pipelining synthesis concurrently while playback runs.
 */
export async function speakOrdisText(
  rawText: string,
  prefs: OrdisVoicePrefs,
  lang: 'zh' | 'en' = 'zh',
  options?: {
    mood?: OrdisMood;
    bargeIn?: boolean;
    sherpaOfflineSynth?: (text: string, voice: string, rate: number, lang: 'zh' | 'en') => Promise<Uint8Array>;
    localFallbackSynth?: (text: string, rate: number, lang: 'zh' | 'en') => Promise<Uint8Array>;
    onSegmentPlayStart?: (seg: OrdisSegmentPlayEvent) => void;
  },
): Promise<void> {
  if (!rawText || !rawText.trim()) return;
  const converted = convertOrdisTagsToVoiceMarkup(rawText, options?.mood);
  if (!converted.plainText) return;

  const streamer = createOrdisSpeechStreamer({
    prefs,
    lang,
    mood: options?.mood,
    bargeIn: options?.bargeIn,
    sherpaOfflineSynth: options?.sherpaOfflineSynth,
    localFallbackSynth: options?.localFallbackSynth,
    onSegmentPlayStart: options?.onSegmentPlayStart,
  });
  streamer.push(rawText);
  await streamer.finish();
}

const FAST_REFLEX_ACK_ZH = '正在核验轨道资料库，指挥官……';
const FAST_REFLEX_ACK_EN = 'Scanning Orbiter telemetry, Operator…';

/**
 * Speaks a short cached reflex acknowledgement during slow tool execution (>900ms)
 * so voice-initiated turns feel immediately responsive.
 */
export async function speakFastReflexAck(
  prefs: OrdisVoicePrefs,
  lang: 'zh' | 'en' = 'zh',
): Promise<void> {
  if (!prefs.ttsEnabled || prefs.fastReflexEnabled === false) return;
  if (getLocalVoiceTelemetry().speaking || isSpeechPlaybackBusy()) return;
  const phrase = lang === 'en' ? FAST_REFLEX_ACK_EN : FAST_REFLEX_ACK_ZH;
  try {
    await speakOrdisText(phrase, prefs, lang, { mood: 'curious', bargeIn: false });
  } catch {
    // Fast reflex ack is best-effort and must never disrupt the turn.
  }
}

export type OrdisWakeWordHandle = {
  stop: () => void;
  pause: () => void;
  resume: () => void;
};

/**
 * Opt-in hands-free wake-phrase listener backed by continuous
 * browser SpeechRecognition and Discord/VC auto-pause.
 */
export function startOrdisWakeWordListener(options: {
  prefs: OrdisVoicePrefs;
  lang: 'zh' | 'en';
  phrases?: readonly string[];
  onWakeTriggered: (strippedPrompt: string) => void;
  onError?: (message: string) => void;
}): OrdisWakeWordHandle {
  const noopHandle: OrdisWakeWordHandle = {
    stop: () => {},
    pause: () => {},
    resume: () => {},
  };
  if (typeof window === 'undefined') return noopHandle;
  const w = window as WindowWithSpeech;
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) {
    options.onError?.(
      options.lang === 'en'
        ? 'Hands-free wake phrase requires browser SpeechRecognition support in this runtime.'
        : '当前运行环境不支持连续唤醒词监听所需的语音识别接口。',
    );
    return noopHandle;
  }

  let stopped = false;
  let paused = false;
  let vcPaused = false;
  let rec: BrowserSpeechRecognition | null = null;
  let aecStream: MediaStream | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let vcPollTimer: ReturnType<typeof setInterval> | null = null;
  let lastTriggerAtMs = 0;

  if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
    const preferredMic = options.prefs.sttInputDeviceId.trim();
    const audioConstraint: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...(preferredMic ? { deviceId: { exact: preferredMic } } : {}),
    };
    void navigator.mediaDevices
      .getUserMedia({ audio: audioConstraint })
      .then(stream => {
        if (stopped) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        aecStream = stream;
      })
      .catch(() => {});
  }

  const stopRecognitionInstance = () => {
    if (!rec) return;
    const target = rec;
    rec = null;
    target.onresult = null;
    target.onerror = null;
    target.onend = null;
    try {
      target.abort();
    } catch {
      // ignore
    }
  };

  let interimWakeTimer: ReturnType<typeof setTimeout> | null = null;
  const clearInterimWakeTimer = () => {
    if (interimWakeTimer !== null) {
      clearTimeout(interimWakeTimer);
      interimWakeTimer = null;
    }
  };

  const cleanupAll = () => {
    stopped = true;
    clearInterimWakeTimer();
    if (restartTimer !== null) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (vcPollTimer !== null) {
      clearInterval(vcPollTimer);
      vcPollTimer = null;
    }
    stopRecognitionInstance();
    if (aecStream) {
      for (const track of aecStream.getTracks()) track.stop();
      aecStream = null;
    }
  };

  const scheduleRestart = (delayMs = 450) => {
    if (stopped || paused || vcPaused) return;
    if (restartTimer !== null) clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (!stopped && !paused && !vcPaused) {
        startRecognitionInstance();
      }
    }, delayMs);
  };

  const startRecognitionInstance = () => {
    if (stopped || paused || vcPaused || rec) return;
    const instance = new Ctor();
    instance.lang = resolveSttRecognitionLang(options.prefs.sttLang, options.lang);
    instance.continuous = true;
    instance.interimResults = true;
    instance.maxAlternatives = 1;

    instance.onresult = ev => {
      if (stopped || paused || vcPaused) return;
      let transcript = '';
      let sawFinal = false;
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        const text = res[0]?.transcript ?? '';
        if (text) transcript += text;
        if (res.isFinal) sawFinal = true;
      }
      const trimmed = transcript.trim();
      if (!trimmed) return;
      const wakeCandidate = findWakePhraseInTranscript(trimmed, options.phrases);
      if (!wakeCandidate.matched) return;
      if (!sawFinal && wakeCandidate.strippedPrompt.length === 0) return;
      if (Date.now() - lastTriggerAtMs < 1500) return;

      const evaluateWakeWithEchoGuard = (
        nativeOutputPeak: number,
        candidateTranscript: string,
        candidateMatch: ReturnType<typeof findWakePhraseInTranscript>,
        isFinalTranscript: boolean,
      ) => {
        if (stopped || paused || vcPaused) return;
        const checkNow = Date.now();
        if (checkNow - lastTriggerAtMs < 1500) return;

        const telemetry = getLocalVoiceTelemetry();
        const activeSpeaking = telemetry.speaking || isSpeechPlaybackBusy();
        const outputPeak = Math.max(
          Number.isFinite(nativeOutputPeak) ? nativeOutputPeak : 0,
          telemetry.speaking ? telemetry.voiceLevel : 0,
        );
        const echoCheck = isLikelyOrdisSelfEcho({
          transcript: candidateTranscript,
          recentUtterances: recentTtsUtterances,
          activeSpeaking,
          systemOutputPeak: outputPeak,
          nowMs: checkNow,
          wakePhrases: options.phrases,
        });
        if (echoCheck.isEcho) return;

        const customPhrases =
          options.phrases && options.phrases !== DEFAULT_ORDIS_WAKE_PHRASES;
        const promptToDeliver = customPhrases
          ? candidateMatch.strippedPrompt
          : echoCheck.novelCommandText;
        if (!isFinalTranscript && promptToDeliver.length === 0) return;

        lastTriggerAtMs = checkNow;
        if (options.prefs.bargeInEnabled !== false) {
          stopOrdisSpeech();
        }
        options.onWakeTriggered(promptToDeliver);
      };

      const dispatchWakeEvaluation = (
        candidateTranscript: string,
        candidateMatch: ReturnType<typeof findWakePhraseInTranscript>,
        isFinalTranscript: boolean,
      ) => {
        if (native) {
          void invoke<number>('audio_session_output_level')
            .catch(() => 0)
            .then(peak =>
              evaluateWakeWithEchoGuard(
                typeof peak === 'number' ? peak : 0,
                candidateTranscript,
                candidateMatch,
                isFinalTranscript,
              ),
            );
        } else {
          evaluateWakeWithEchoGuard(0, candidateTranscript, candidateMatch, isFinalTranscript);
        }
      };

      if (sawFinal) {
        clearInterimWakeTimer();
        dispatchWakeEvaluation(trimmed, wakeCandidate, true);
      } else {
        clearInterimWakeTimer();
        interimWakeTimer = setTimeout(() => {
          interimWakeTimer = null;
          if (stopped || paused || vcPaused) return;
          dispatchWakeEvaluation(trimmed, wakeCandidate, false);
        }, 650);
      }
    };

    instance.onerror = ev => {
      if (stopped) return;
      const code = ev.error || 'unknown';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        cleanupAll();
        options.onError?.(
          options.lang === 'en'
            ? 'Microphone permission denied for wake-phrase listening.'
            : '麦克风权限被拒绝，已暂停免提唤醒词监听。',
        );
        return;
      }
      if (code === 'no-speech' || code === 'aborted') {
        return;
      }
      stopRecognitionInstance();
      scheduleRestart(1200);
    };

    instance.onend = () => {
      if (rec === instance) {
        rec = null;
      }
      if (!stopped && !paused && !vcPaused) {
        scheduleRestart(350);
      }
    };

    rec = instance;
    try {
      instance.start();
    } catch {
      rec = null;
      scheduleRestart(900);
    }
  };

  const syncVcMuteState = async () => {
    if (stopped || !native || !options.prefs.muteOnVoiceChat) return;
    const vcActive = await shouldMuteForActiveVoiceChat(options.prefs);
    if (stopped) return;
    if (vcActive && !vcPaused) {
      vcPaused = true;
      stopRecognitionInstance();
    } else if (!vcActive && vcPaused) {
      vcPaused = false;
      if (!paused) startRecognitionInstance();
    }
  };

  void syncVcMuteState().finally(() => {
    if (!stopped && !paused && !vcPaused) {
      startRecognitionInstance();
    }
  });

  if (native && options.prefs.muteOnVoiceChat) {
    vcPollTimer = setInterval(() => {
      void syncVcMuteState();
    }, 4000);
  }

  return {
    stop: () => {
      if (stopped) return;
      cleanupAll();
    },
    pause: () => {
      paused = true;
      if (restartTimer !== null) {
        clearTimeout(restartTimer);
        restartTimer = null;
      }
      stopRecognitionInstance();
    },
    resume: () => {
      if (stopped) return;
      paused = false;
      if (!vcPaused) {
        startRecognitionInstance();
      }
    },
  };
}

async function drainAlertQueue(): Promise<void> {
  if (alertDrainRunning) return;
  alertDrainRunning = true;
  try {
    while (pendingAlertQueue.length > 0) {
      const next = pendingAlertQueue.shift();
      if (!next) break;
      try {
        await speakOrdisText(next.text, next.prefs, next.lang, {
          mood: next.mood,
          bargeIn: false,
        });
        next.resolve();
      } catch (err) {
        next.reject(err);
      }
    }
  } finally {
    alertDrainRunning = false;
  }
}

/**
 * Priority alert voice queue:
 * - `'high'` priority interrupts current chatter immediately (barge-in)
 * - `'normal'` priority queues cleanly behind active alerts/speech
 */
export function enqueueOrdisVoiceAlert(
  rawText: string,
  prefs: OrdisVoicePrefs,
  options?: { priority?: 'high' | 'normal'; lang?: 'zh' | 'en'; mood?: OrdisMood },
): Promise<void> {
  const lang = options?.lang ?? 'zh';
  const priority = options?.priority ?? 'normal';
  if (!prefs.ttsEnabled || !rawText.trim()) return Promise.resolve();

  if (priority === 'high') {
    stopOrdisSpeech({ clearAlerts: false });
    return speakOrdisText(rawText, prefs, lang, { mood: options?.mood, bargeIn: false });
  }

  return new Promise<void>((resolve, reject) => {
    pendingAlertQueue.push({
      text: rawText,
      prefs,
      lang,
      mood: options?.mood,
      resolve,
      reject,
    });
    void drainAlertQueue();
  });
}

export type OrdisVoiceCaptureResultMeta = {
  paralinguisticCue?: ParalinguisticCue | null;
};

export type OrdisVoiceCaptureHandle = {
  stop: () => void;
  abort: () => void;
  readonly lastDetectedParalinguisticCue?: ParalinguisticCue | null;
};

export const ORDIS_PCM_WORKLET_PATH = '/ordis-pcm-worklet.js' as const;

export function resolveOrdisPcmWorkletUrl(origin?: string | null): string {
  const rawCandidate =
    typeof origin === 'string'
      ? origin.trim()
      : typeof window !== 'undefined' && window.location && typeof window.location.origin === 'string'
        ? window.location.origin.trim()
        : '';
  const candidate = rawCandidate.replace(/\/+$/, '');
  if (candidate && candidate !== 'null' && /^(?:https?|tauri):\/\/[^\s/]+$/i.test(candidate)) {
    return `${candidate}${ORDIS_PCM_WORKLET_PATH}`;
  }
  return ORDIS_PCM_WORKLET_PATH;
}

export function startOrdisVoiceCapture(
  prefs: OrdisVoicePrefs,
  uiLang: 'zh' | 'en',
  callbacks: {
    onInterim?: (text: string) => void;
    onTranscribing?: () => void;
    onLevel?: (rmsLevel: number) => void;
    onParalinguisticCue?: (cue: ParalinguisticCue) => void;
    onResult: (finalText: string, meta?: OrdisVoiceCaptureResultMeta) => void;
    onError: (message: string) => void;
    onEnd: () => void;
  },
): OrdisVoiceCaptureHandle {
  // Always stop TTS playback before opening microphone so Ordis never transcribes himself!
  stopOrdisSpeech();

  if (prefs.sttProvider === 'browser') {
    const w = window as WindowWithSpeech;
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      callbacks.onError(
        uiLang === 'en'
          ? 'Browser SpeechRecognition is unavailable here. Switch STT to Whisper-compatible API in Settings -> Ordis.'
          : '当前 WebView 不支持内置浏览器语音识别，请在「设置 → Ordis 语音交互」切换到 Whisper 兼容 API。',
      );
      callbacks.onEnd();
      return { stop: () => {}, abort: () => {} };
    }

    const rec = new Ctor();
    rec.lang = resolveSttRecognitionLang(prefs.sttLang, uiLang);
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    let finalBuffer = '';
    let ended = false;
    let aborted = false;
    const endOnce = () => {
      if (ended) return;
      ended = true;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      callbacks.onEnd();
    };

    rec.onresult = ev => {
      if (ended || aborted) return;
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
        const res = ev.results[i];
        const transcript = res[0]?.transcript ?? '';
        if (res.isFinal) {
          finalBuffer += transcript;
        } else {
          interim += transcript;
        }
      }
      const combined = (finalBuffer + interim).trim();
      if (combined) {
        callbacks.onInterim?.(combined);
      }
    };

    rec.onerror = ev => {
      if (ended || aborted) {
        endOnce();
        return;
      }
      const code = ev.error || 'unknown';
      if (code === 'aborted') {
        endOnce();
        return;
      }
      const msg =
        code === 'not-allowed' || code === 'service-not-allowed'
          ? uiLang === 'en'
            ? 'Microphone permission denied. Please allow mic access in Windows privacy settings.'
            : '麦克风权限被拒绝，请在 Windows 隐私设置中允许应用访问麦克风。'
          : code === 'network'
            ? uiLang === 'en'
              ? 'Built-in browser speech service is unreachable. Try Local Whisper or OpenAI/Groq Whisper API in Settings.'
              : '浏览器内置语音服务连接失败，建议在设置中改用本地 Whisper 或云端 Whisper API。'
            : code === 'no-speech'
              ? uiLang === 'en'
                ? 'No speech detected.'
                : '未检测到有效语音输入。'
              : uiLang === 'en'
                ? `Voice recognition failed (${code}).`
                : `语音识别失败（${code}）。`;
      callbacks.onError(msg);
      endOnce();
    };

    rec.onend = () => {
      if (!ended && !aborted) {
        const cleaned = finalBuffer.trim();
        if (cleaned) {
          callbacks.onResult(cleaned, { paralinguisticCue: null });
        }
      }
      endOnce();
    };

    try {
      rec.start();
    } catch (err) {
      callbacks.onError(err instanceof Error ? err.message : String(err));
      endOnce();
    }

    return {
      stop: () => {
        if (ended || aborted) return;
        try {
          rec.stop();
        } catch {
          endOnce();
        }
      },
      abort: () => {
        if (aborted && ended) return;
        aborted = true;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          rec.abort();
        } catch {
          // ignore
        }
        endOnce();
      },
    };
  }

  // Whisper-compatible API mode: AudioWorklet PCM capture (+ VAD auto-stop) -> 16kHz WAV -> multipart POST
  let stopped = false;
  let aborted = false;
  let ended = false;
  let mediaStream: MediaStream | null = null;
  let captureCtx: AudioContext | null = null;
  let workletNode: AudioWorkletNode | null = null;
  let fallbackProcessor: ScriptProcessorNode | null = null;
  let silentGain: GainNode | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let maxCaptureTimer: ReturnType<typeof setTimeout> | null = null;
  const pcmChunks: Float32Array[] = [];
  const frameHistory: Array<{ rms: number; zcr: number; durationMs: number }> = [];
  let lastDetectedParalinguisticCue: ParalinguisticCue | null = null;
  let sampleRate = 48000;
  let speechMsAccum = 0;
  let silenceMsAccum = 0;
  let sawSpeech = false;

  const endOnce = () => {
    if (ended) return;
    ended = true;
    callbacks.onEnd();
  };

  const cleanupRecording = () => {
    if (maxCaptureTimer !== null) {
      clearTimeout(maxCaptureTimer);
      maxCaptureTimer = null;
    }
    try {
      if (workletNode) {
        workletNode.port.onmessage = null;
        workletNode.disconnect();
      }
    } catch {
      // ignore
    }
    try {
      fallbackProcessor?.disconnect();
    } catch {
      // ignore
    }
    try {
      silentGain?.disconnect();
    } catch {
      // ignore
    }
    try {
      sourceNode?.disconnect();
    } catch {
      // ignore
    }
    workletNode = null;
    fallbackProcessor = null;
    silentGain = null;
    sourceNode = null;
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) track.stop();
      mediaStream = null;
    }
    if (captureCtx) {
      void captureCtx.close().catch(() => {});
      captureCtx = null;
    }
  };

  const transcribeRecordedAudio = async () => {
    const totalSamples = pcmChunks.reduce((sum, c) => sum + c.length, 0);
    if (totalSamples < Math.floor(sampleRate * 0.25)) {
      if (!aborted) {
        callbacks.onError(
          uiLang === 'en' ? 'Recording too short.' : '录音时间过短，请按住并说完再停止。',
        );
      }
      endOnce();
      return;
    }

    callbacks.onTranscribing?.();
    const merged = new Float32Array(totalSamples);
    let offset = 0;
    for (const chunk of pcmChunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    const wavBytes = encodePcm16Wav(merged, sampleRate, 16000);
    const savedProfiles = await listSavedAssistantKeyProfiles().catch(() => [] as string[]);
    if (aborted) {
      endOnce();
      return;
    }

    if (prefs.sttProvider === 'sherpa_onnx_local') {
      try {
        const transcript = await transcribeViaSherpaOffline(wavBytes, prefs.sttLang, uiLang);
        if (aborted) return;
        if (!transcript) {
          callbacks.onError(
            uiLang === 'en' ? 'No speech recognized.' : '未识别到有效语音内容。',
          );
        } else {
          callbacks.onResult(transcript, { paralinguisticCue: lastDetectedParalinguisticCue });
        }
      } catch (err) {
        if (!aborted) {
          callbacks.onError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        endOnce();
      }
      return;
    }

    if (prefs.sttProvider === 'gemini_transcribe') {
      const keyProfileId = resolveGeminiVoiceKeyProfile(
        prefs.sttBaseUrl,
        savedProfiles,
        ORDIS_VOICE_STT_KEY_PROFILE,
      );
      const geminiSpec = buildGeminiTranscribeRequestSpec(prefs, encodeBytesToBase64(wavBytes), {
        keyProfileId,
      });
      if (!geminiSpec.ok) {
        if (!aborted) {
          callbacks.onError(uiLang === 'en' ? geminiSpec.errorEn : geminiSpec.errorZh);
        }
        endOnce();
        return;
      }

      try {
        let status = 200;
        let bodyText = '';
        if (native) {
          const resp = await invoke<AssistantHttpResponse>('assistant_http_request', {
            request: {
              url: geminiSpec.url,
              method: 'POST',
              headers: geminiSpec.headers,
              body: geminiSpec.body,
              timeoutMs: 45_000,
            },
          });
          status = resp.status;
          bodyText = resp.body;
        } else {
          const resp = await fetch(geminiSpec.url, {
            method: 'POST',
            headers: geminiSpec.headers,
            body: geminiSpec.body,
          });
          status = resp.status;
          bodyText = await resp.text();
        }

        if (aborted) return;
        if (status < 200 || status >= 300) {
          callbacks.onError(
            uiLang === 'en'
              ? `Gemini Transcribe failed (HTTP ${status}): ${bodyText.slice(0, 140)}`
              : `Gemini 语音识别失败（HTTP ${status}）：${bodyText.slice(0, 140)}`,
          );
          return;
        }

        let transcript = '';
        try {
          transcript = extractGeminiInteractionText(JSON.parse(bodyText));
        } catch {
          transcript = bodyText.trim();
        }
        if (!transcript) {
          callbacks.onError(
            uiLang === 'en' ? 'No speech recognized.' : '未识别到有效语音内容。',
          );
        } else {
          callbacks.onResult(transcript, { paralinguisticCue: lastDetectedParalinguisticCue });
        }
      } catch (err) {
        if (!aborted) {
          callbacks.onError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        endOnce();
      }
      return;
    }

    const sttUrl = buildSttEndpointUrl(prefs.sttBaseUrl);
    const urlCheck = validateAssistantBaseUrl(sttUrl);
    if (!urlCheck.ok) {
      if (!aborted) {
        callbacks.onError(uiLang === 'en' ? urlCheck.messageEn : urlCheck.messageZh);
      }
      endOnce();
      return;
    }

    const loopback = isLoopbackBaseUrl(sttUrl);
    const hasSavedKey = savedProfiles.includes(ORDIS_VOICE_STT_KEY_PROFILE);
    if (!loopback && !hasSavedKey) {
      callbacks.onError(
        uiLang === 'en'
          ? 'Remote Whisper API requires a saved STT API key in Settings -> Ordis.'
          : '远程 Whisper API 需要先在「设置 → Ordis 语音交互」保存语音识别密钥。',
      );
      endOnce();
      return;
    }

    const langHint =
      prefs.sttLang === 'zh-CN' ? 'zh' : prefs.sttLang === 'en-US' ? 'en' : uiLang;
    const sttPrompt = buildWarframeSttPrompt(langHint);
    const multipart = buildMultipartFormData(
      [
        { name: 'model', value: prefs.sttModel.trim() || 'whisper-1' },
        { name: 'language', value: langHint },
        { name: 'prompt', value: sttPrompt },
      ],
      {
        name: 'file',
        filename: 'ordis-voice.wav',
        contentType: 'audio/wav',
        data: wavBytes,
      },
    );

    const headers: Record<string, string> = {
      'Content-Type': multipart.contentType,
    };
    if (!loopback && hasSavedKey) {
      headers.Authorization = `Bearer ${buildProfileKeySentinel(ORDIS_VOICE_STT_KEY_PROFILE)}`;
    }

    try {
      let status = 200;
      let bodyText = '';
      if (native) {
        const resp = await invoke<AssistantHttpResponse>('assistant_http_request', {
          request: {
            url: sttUrl,
            method: 'POST',
            headers,
            bodyBase64: encodeBytesToBase64(multipart.body),
            timeoutMs: 45_000,
          },
        });
        status = resp.status;
        bodyText = resp.body;
      } else {
        const copyBuf = new ArrayBuffer(multipart.body.byteLength);
        new Uint8Array(copyBuf).set(multipart.body);
        const resp = await fetch(sttUrl, {
          method: 'POST',
          headers,
          body: new Blob([copyBuf], { type: multipart.contentType }),
        });
        status = resp.status;
        bodyText = await resp.text();
      }

      if (aborted) return;
      if (status < 200 || status >= 300) {
        callbacks.onError(
          uiLang === 'en'
            ? `Whisper STT failed (HTTP ${status}): ${bodyText.slice(0, 140)}`
            : `Whisper 语音识别失败（HTTP ${status}）：${bodyText.slice(0, 140)}`,
        );
        return;
      }

      let transcript = '';
      try {
        const parsed = JSON.parse(bodyText) as { text?: unknown };
        if (typeof parsed.text === 'string') transcript = parsed.text.trim();
      } catch {
        transcript = bodyText.trim();
      }
      if (!transcript) {
        callbacks.onError(
          uiLang === 'en' ? 'No speech recognized.' : '未识别到有效语音内容。',
        );
      } else {
        callbacks.onResult(transcript, { paralinguisticCue: lastDetectedParalinguisticCue });
      }
    } catch (err) {
      if (!aborted) {
        callbacks.onError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      endOnce();
    }
  };

  const stop = () => {
    if (stopped || aborted) return;
    stopped = true;
    cleanupRecording();
    void transcribeRecordedAudio();
  };

  const handlePcmChunk = (chunk: Float32Array) => {
    if (stopped || aborted) return;
    pcmChunks.push(chunk);
    const features = analyzeVoiceFrameFeatures(chunk, sampleRate, VAD_SPEECH_RMS_THRESHOLD);
    callbacks.onLevel?.(features.rms);

    const chunkMs = (chunk.length / Math.max(8000, sampleRate)) * 1000;
    frameHistory.push({ rms: features.rms, zcr: features.zcr, durationMs: chunkMs });
    if (frameHistory.length > 160) {
      frameHistory.shift();
    }
    const detectedCue = detectParalinguisticCue(frameHistory);
    if (detectedCue && detectedCue !== lastDetectedParalinguisticCue) {
      lastDetectedParalinguisticCue = detectedCue;
      sawSpeech = true;
      callbacks.onParalinguisticCue?.(detectedCue);
    }

    if (prefs.vadEnabled) {
      if (features.isSpeechLike) {
        speechMsAccum += chunkMs;
        silenceMsAccum = 0;
        if (speechMsAccum >= VAD_MIN_SPEECH_MS) {
          sawSpeech = true;
        }
      } else if (!sawSpeech) {
        speechMsAccum = Math.max(0, speechMsAccum - chunkMs);
      } else if (features.rms < VAD_SPEECH_RMS_THRESHOLD * 1.15) {
        silenceMsAccum += chunkMs;
        if (silenceMsAccum >= Math.max(400, prefs.vadSilenceMs)) {
          stop();
        }
      }
    }
  };

  void (async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      if (!aborted) {
        callbacks.onError(
          uiLang === 'en'
            ? 'Microphone capture is unavailable in this environment.'
            : '当前环境无法访问麦克风录音接口。',
        );
      }
      endOnce();
      return;
    }
    try {
      let stream: MediaStream;
      const preferredMic = prefs.sttInputDeviceId.trim();
      if (preferredMic) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { deviceId: { exact: preferredMic } },
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
      } else {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      if (aborted || stopped) {
        for (const track of stream.getTracks()) track.stop();
        cleanupRecording();
        endOnce();
        return;
      }
      mediaStream = stream;
      const Ctor = window.AudioContext || (window as WindowWithSpeech).webkitAudioContext;
      if (!Ctor) throw new Error('AudioContext unavailable');
      captureCtx = new Ctor();
      if (captureCtx.state === 'suspended' && typeof captureCtx.resume === 'function') {
        let resumeTimer: ReturnType<typeof setTimeout> | null = null;
        try {
          await new Promise<void>(resolve => {
            let settled = false;
            const done = () => {
              if (settled) return;
              settled = true;
              if (resumeTimer !== null) {
                clearTimeout(resumeTimer);
                resumeTimer = null;
              }
              resolve();
            };
            resumeTimer = setTimeout(done, 1500);
            void Promise.resolve(captureCtx?.resume()).then(done, done);
          });
        } finally {
          if (resumeTimer !== null) clearTimeout(resumeTimer);
        }
        if (aborted || stopped || !captureCtx) {
          cleanupRecording();
          endOnce();
          return;
        }
      }
      sampleRate = captureCtx.sampleRate || 48000;
      sourceNode = captureCtx.createMediaStreamSource(mediaStream);
      silentGain = captureCtx.createGain();
      silentGain.gain.value = 0;

      let workletAttached = false;
      if (
        captureCtx.audioWorklet &&
        typeof captureCtx.audioWorklet.addModule === 'function' &&
        typeof AudioWorkletNode === 'function'
      ) {
        try {
          await captureCtx.audioWorklet.addModule(resolveOrdisPcmWorkletUrl());
          if (aborted || stopped) {
            cleanupRecording();
            endOnce();
            return;
          }
          workletNode = new AudioWorkletNode(captureCtx, 'ordis-pcm-capture-processor', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            channelCount: 1,
          });
          workletNode.port.onmessage = ev => {
            if (ev.data instanceof Float32Array) {
              handlePcmChunk(ev.data);
            }
          };
          sourceNode.connect(workletNode);
          workletNode.connect(silentGain);
          silentGain.connect(captureCtx.destination);
          workletAttached = true;
        } catch {
          workletAttached = false;
        }
      }

      if (aborted || stopped || !captureCtx) {
        cleanupRecording();
        endOnce();
        return;
      }

      if (!workletAttached) {
        // Fallback when AudioWorklet is unavailable in older/restricted WebViews.
        fallbackProcessor = captureCtx.createScriptProcessor(4096, 1, 1);
        fallbackProcessor.onaudioprocess = ev => {
          const ch0 = ev.inputBuffer.getChannelData(0);
          handlePcmChunk(new Float32Array(ch0));
        };
        sourceNode.connect(fallbackProcessor);
        fallbackProcessor.connect(silentGain);
        silentGain.connect(captureCtx.destination);
      }

      maxCaptureTimer = setTimeout(() => {
        stop();
      }, MAX_VOICE_CAPTURE_MS);
    } catch (err) {
      cleanupRecording();
      if (!aborted && !stopped) {
        callbacks.onError(
          uiLang === 'en'
            ? `Failed to start microphone: ${err instanceof Error ? err.message : String(err)}`
            : `无法开启麦克风：${err instanceof Error ? err.message : String(err)}`,
        );
      }
      endOnce();
    }
  })();

  return {
    stop,
    abort: () => {
      if (aborted && ended) return;
      aborted = true;
      stopped = true;
      cleanupRecording();
      endOnce();
    },
    get lastDetectedParalinguisticCue() {
      return lastDetectedParalinguisticCue;
    },
  };
}

export async function probeLocalVoiceService(
  baseUrl: string,
  kind:
    | 'ordis_voice'
    | 'sherpa_onnx'
    | 'sherpa_stt'
    | 'windows_sapi'
    | 'fish_speech'
    | 'whisper'
    | 'openai_tts'
    | 'gemini_tts'
    | 'gemini_transcribe',
  lang: 'zh' | 'en' = 'zh',
): Promise<{ ok: boolean; message: string }> {
  if (kind === 'windows_sapi') {
    if (!native) {
      return {
        ok: false,
        message:
          lang === 'en'
            ? 'Windows SAPI is only available in the desktop Tauri app.'
            : 'Windows SAPI 零配置语音仅在桌面端运行时可用。',
      };
    }
    return {
      ok: true,
      message:
        lang === 'en'
          ? 'Windows SAPI zero-config TTS ready (no external service required)'
          : 'Windows 内置 SAPI 零配置语音已就绪（无需额外服务）',
    };
  }

  const trimmedUrl = baseUrl.trim();
  if (
    kind === 'sherpa_stt' ||
    (kind === 'sherpa_onnx' && (!trimmedUrl || trimmedUrl.toLowerCase() === 'local://sherpa-onnx'))
  ) {
    if (!native) {
      return {
        ok: false,
        message:
          lang === 'en'
            ? 'Built-in Sherpa-ONNX offline pack requires the desktop Tauri app.'
            : '内置 Sherpa-ONNX 离线语音包仅在桌面端应用中可用。',
      };
    }
    const status = await getOrdisVoicePackStatus();
    const ready = kind === 'sherpa_stt' ? Boolean(status.sttInstalled) : Boolean(status.ttsInstalled);
    if (ready) {
      return {
        ok: true,
        message:
          kind === 'sherpa_stt'
            ? lang === 'en'
              ? 'Built-in Sherpa-ONNX SenseVoice offline STT pack is installed and ready'
              : '内置 Sherpa-ONNX SenseVoice 离线语音识别包已安装就绪'
            : lang === 'en'
              ? 'Built-in Sherpa-ONNX Kokoro offline neural TTS pack is installed and ready'
              : '内置 Sherpa-ONNX Kokoro 离线神经语音包已安装就绪',
      };
    }
    return {
      ok: false,
      message:
        kind === 'sherpa_stt'
          ? lang === 'en'
            ? 'Sherpa-ONNX SenseVoice offline STT pack is not installed yet — click Download below.'
            : '尚未下载 Sherpa-ONNX SenseVoice 离线语音识别包，请点击下方一键下载。'
          : lang === 'en'
            ? 'Sherpa-ONNX Kokoro offline TTS pack is not installed yet — click Download below.'
            : '尚未下载 Sherpa-ONNX Kokoro 离线神经语音包，请点击下方一键下载。',
    };
  }

  const clean = baseUrl.trim().replace(/\/+$/, '');
  const urlCheck = validateAssistantBaseUrl(clean);
  if (!urlCheck.ok) {
    return { ok: false, message: lang === 'en' ? urlCheck.messageEn : urlCheck.messageZh };
  }
  const isGeminiKind = kind === 'gemini_tts' || kind === 'gemini_transcribe';
  const stripped = clean.replace(/\/audio\/(?:transcriptions|speech)$/i, '');
  const fishRootUrl = clean.replace(/\/v1(?:\/tts)?$/i, '') + '/';
  const ordisRoot = clean.replace(/\/api\/synthesize(?:\/stream)?$/i, '');
  const probeUrl = isGeminiKind
    ? buildGeminiModelsProbeUrl(clean)
    : kind === 'ordis_voice'
      ? `${ordisRoot}/health`
      : kind === 'fish_speech'
        ? clean.replace(/\/v1(?:\/tts)?$/i, '') + '/v1/health'
        : /\/v1$/i.test(stripped)
          ? `${stripped}/models`
          : `${stripped}/v1/models`;

  const loopback = isLoopbackBaseUrl(clean);
  const isLocalKind =
    kind === 'ordis_voice' || kind === 'fish_speech' || kind === 'sherpa_onnx';
  const savedProfiles = await listSavedAssistantKeyProfiles().catch(() => [] as string[]);
  const profileId =
    kind === 'whisper' || kind === 'gemini_transcribe'
      ? ORDIS_VOICE_STT_KEY_PROFILE
      : ORDIS_VOICE_TTS_KEY_PROFILE;
  const headers: Record<string, string> = {};
  if (kind === 'ordis_voice') {
    const sidecarToken = await resolveSidecarBearerTokenIfNeeded({
      ttsProvider: 'ordis_voice_local',
      ttsBaseUrl: clean,
    });
    if (sidecarToken) {
      headers.Authorization = `Bearer ${sidecarToken}`;
    }
  } else if (isGeminiKind) {
    if (!loopback) {
      const resolvedProfile = resolveGeminiVoiceKeyProfile(clean, savedProfiles, profileId);
      if (resolvedProfile) {
        headers['x-goog-api-key'] = buildProfileKeySentinel(resolvedProfile);
      }
    }
  } else if (!loopback && !isLocalKind && savedProfiles.includes(profileId)) {
    headers.Authorization = `Bearer ${buildProfileKeySentinel(profileId)}`;
  }

  const doGetStatus = async (url: string): Promise<number> => {
    if (native) {
      const resp = await invoke<AssistantHttpResponse>('assistant_http_request', {
        request: {
          url,
          method: 'GET',
          headers,
          timeoutMs: 6000,
        },
      });
      return resp.status;
    }
    const res = await fetch(url, { method: 'GET', headers });
    return res.status;
  };

  try {
    let status = await doGetStatus(probeUrl);
    if (status === 404 && kind === 'fish_speech' && isLoopbackBaseUrl(clean)) {
      const fallbackStatus = await doGetStatus(fishRootUrl);
      if (fallbackStatus >= 200 && fallbackStatus < 300) {
        return {
          ok: true,
          message:
            lang === 'en'
              ? `Service reachable (HTTP ${fallbackStatus})`
              : `语音服务已连通（HTTP ${fallbackStatus}）`,
        };
      }
      status = fallbackStatus;
    }

    if (status === 401 || status === 403) {
      return {
        ok: false,
        message:
          lang === 'en'
            ? `Authentication failed (HTTP ${status}); check your voice API key`
            : `鉴权失败（HTTP ${status}），请检查语音 API 密钥是否正确`,
      };
    }

    if (status >= 200 && status < 300) {
      return {
        ok: true,
        message:
          lang === 'en'
            ? `Service reachable (HTTP ${status})`
            : `语音服务已连通（HTTP ${status}）`,
      };
    }

    return {
      ok: false,
      message:
        lang === 'en'
          ? `Service returned HTTP ${status}`
          : `服务返回异常状态码 HTTP ${status}`,
    };
  } catch (e) {
    return {
      ok: false,
      message:
        lang === 'en'
          ? `Cannot reach ${clean}: ${e instanceof Error ? e.message : String(e)}`
          : `无法连接到 ${clean}：${e instanceof Error ? e.message : String(e)}`,
    };
  }
}
