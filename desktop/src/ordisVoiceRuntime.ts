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
import {
  buildProfileKeySentinel,
  isLoopbackBaseUrl,
  validateAssistantBaseUrl,
} from './assistantConfigModel.ts';
import { listSavedAssistantKeyProfiles } from './assistantRuntime.ts';
import { setNotificationDucking } from './notificationSound.ts';
import { setOrdisSfxDucking } from './ordisAudio.ts';
import type { OrdisMood } from './ordisModel.ts';
import {
  NATIVE_ORDIS_VOICE_SPEAKING_EVENT,
  NATIVE_ORDIS_VOICE_STOP_ALL_EVENT,
  ORDIS_VOICE_SPEAKING_EVENT,
  ORDIS_VOICE_STOP_ALL_EVENT,
  ORDIS_VOICE_STT_KEY_PROFILE,
  ORDIS_VOICE_TTS_KEY_PROFILE,
  buildMultipartFormData,
  buildSttEndpointUrl,
  buildTtsRequestSpec,
  buildWarframeSttPrompt,
  computeFloatRmsLevel,
  computePcmRmsAmplitude,
  convertOrdisTagsToVoiceMarkup,
  createLruCache,
  encodePcm16Wav,
  matchesOrdisWakePhrase,
  resolveOrdisMoodProsody,
  resolveSttRecognitionLang,
  splitGlitchSpeechSegments,
  splitStreamingSentences,
  type OrdisVoicePrefs,
  type OrdisVoiceProsody,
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

export type LocalVoiceTelemetry = {
  speaking: boolean;
  voiceLevel: number;
  glitchVoice: boolean;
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
let activeSourceNode: AudioBufferSourceNode | null = null;
let activeFetchCancels = new Set<() => void>();
let activeSpeakRequestIds = new Set<string>();
let activePlaybackResolve: (() => void) | null = null;
let activeLevelRafId = 0;
let activeLevelFallbackTimer: ReturnType<typeof setInterval> | null = null;
let activeSpeakSeq = 0;
let activeWasapiDucked = false;
let cachedSidecarToken = '';

let currentTelemetry: LocalVoiceTelemetry = {
  speaking: false,
  voiceLevel: 0,
  glitchVoice: false,
};
let lastEmittedSpeaking = false;
let lastEmittedGlitch = false;
let lastEmittedLevel = 0;
let lastNativeLevelEmitMs = 0;

const CROSS_WINDOW_LEVEL_INTERVAL_MS = 62;
const CROSS_WINDOW_LEVEL_MIN_DELTA = 0.04;

const voiceLevelListeners = new Set<(telemetry: LocalVoiceTelemetry) => void>();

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

export function getOrdisTtsCacheStats(): { size: number; hits: number; misses: number } {
  return {
    size: ttsAudioCache.size,
    hits: ttsAudioCache.hits,
    misses: ttsAudioCache.misses,
  };
}

export function getLocalVoiceTelemetry(): LocalVoiceTelemetry {
  return currentTelemetry;
}

/**
 * Subscribe to 60fps local RMS `voiceLevel` (0..1) and `glitchVoice` updates with ZERO Tauri IPC overhead.
 */
export function subscribeLocalVoiceLevel(
  listener: (telemetry: LocalVoiceTelemetry) => void,
): () => void {
  voiceLevelListeners.add(listener);
  try {
    listener(currentTelemetry);
  } catch {
    // ignore listener error
  }
  return () => {
    voiceLevelListeners.delete(listener);
  };
}

function notifyLocalVoiceListeners(next: LocalVoiceTelemetry): void {
  currentTelemetry = next;
  for (const listener of voiceLevelListeners) {
    try {
      listener(next);
    } catch {
      // isolate subscriber errors
    }
  }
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
    ? Math.max(0.12, typeof voiceLevel === 'number' && Number.isFinite(voiceLevel) ? voiceLevel : currentTelemetry.voiceLevel)
    : 0;

  notifyLocalVoiceListeners({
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
  const bin = atob(b64);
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

async function applyAudioDucking(enable: boolean, prefs?: OrdisVoicePrefs): Promise<void> {
  setOrdisSfxDucking(enable);
  setNotificationDucking(enable);
  if (!native) return;
  if (enable) {
    if (prefs?.duckGameAudio && !activeWasapiDucked) {
      activeWasapiDucked = true;
      await invoke('audio_session_duck', { duck: true }).catch(() => {
        activeWasapiDucked = false;
      });
    }
  } else if (activeWasapiDucked) {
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
  if (token) {
    cachedSidecarToken = token;
  }
  const url =
    typeof rec.url === 'string' && rec.url.trim()
      ? rec.url.trim()
      : typeof rec.baseUrl === 'string' && rec.baseUrl.trim()
        ? rec.baseUrl.trim()
        : fallbackUrl;
  const running = Boolean(rec.running);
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
  if (!native) {
    return { running: false, healthy: false, url: fallbackUrl };
  }
  const raw = await invoke<unknown>('ordis_voice_sidecar_stop');
  return normalizeSidecarStatusPayload(raw, fallbackUrl);
}

export function stopOrdisSpeech(options?: { broadcast?: boolean; clearAlerts?: boolean }): void {
  ensureStopAllListener();
  activeSpeakSeq += 1;
  stopLocalLevelMeter();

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

  if (activeSourceNode) {
    try {
      activeSourceNode.onended = null;
      activeSourceNode.stop();
      activeSourceNode.disconnect();
    } catch {
      // ignore already stopped source
    }
    activeSourceNode = null;
  }
  if (activePlaybackResolve) {
    const settle = activePlaybackResolve;
    activePlaybackResolve = null;
    settle();
  }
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
  throw new Error(
    lang === 'en'
      ? 'Windows SAPI returned an empty audio payload.'
      : 'Windows SAPI 返回了空的音频数据。',
  );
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

function triggerMicroGlitchZap(ctx: AudioContext, destination: AudioNode, volume: number): void {
  if (typeof ctx.createOscillator !== 'function') return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const zapGain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1420, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.048);
    const peak = Math.max(0.01, Math.min(0.14, volume * 0.12));
    zapGain.gain.setValueAtTime(peak, now);
    zapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
    osc.connect(zapGain);
    zapGain.connect(destination);
    osc.start(now);
    osc.stop(now + 0.055);
  } catch {
    // ignore unsupported mock audio nodes
  }
}

async function playAudioBytesWithOptionalCephalonDsp(
  bytes: Uint8Array,
  prefs: OrdisVoicePrefs,
  seq: number,
  options?: {
    glitchVoice?: boolean;
    prosody?: OrdisVoiceProsody;
    keepSpeakingAfter?: boolean;
    skipLocalCephalonFilter?: boolean;
    playMicroZap?: boolean;
    onPlaybackStart?: () => void;
  },
): Promise<void> {
  const ctx = await ensureVoiceAudioContext(prefs.ttsOutputDeviceId);
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }
  if (seq !== activeSpeakSeq) return;

  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  const decoded = await ctx.decodeAudioData(copy);
  if (seq !== activeSpeakSeq) return;

  const prosody = options?.prosody;
  const glitchVoice = Boolean(options?.glitchVoice);

  const src = ctx.createBufferSource();
  src.buffer = decoded;
  const applyPlaybackRate =
    prefs.ttsProvider === 'fish_speech_local' ||
    prefs.ttsProvider === 'ordis_voice_local';
  const rateScale = applyPlaybackRate ? prefs.ttsRate * (prosody?.speed ?? 1) : (prosody?.speed ?? 1);
  src.playbackRate.value = Math.min(1.55, Math.max(0.7, rateScale));

  const combinedPitch = prefs.ttsPitch * (prosody?.pitch ?? 1);
  const glitchDetuneCents = glitchVoice && !options?.skipLocalCephalonFilter ? -135 : 0;
  const totalDetune = (combinedPitch - 1) * 400 + glitchDetuneCents;
  if (Math.abs(totalDetune) > 2 && 'detune' in src && src.detune) {
    src.detune.value = Math.max(-600, Math.min(600, totalDetune));
  }

  const outGain = ctx.createGain();
  outGain.gain.value = Math.min(1, Math.max(0.1, prefs.ttsVolume));

  // Avoid double-filtering when `ordis_voice_local` already applied server-side Cephalon DSP.
  const applyGlitchDsp = glitchVoice && !options?.skipLocalCephalonFilter;
  const applyCephalon = (prefs.ttsCephalonFilter || applyGlitchDsp) && !options?.skipLocalCephalonFilter;
  if (applyCephalon) {
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = glitchVoice ? 210 : 240;

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = glitchVoice ? 1750 : 2150;
    presence.Q.value = glitchVoice ? 1.9 : 1.4;
    presence.gain.value = glitchVoice ? 5.6 : 3.5;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = glitchVoice ? 4300 : 5400;

    const dry = ctx.createGain();
    dry.gain.value = glitchVoice ? 0.78 : 0.84;

    const delay = ctx.createDelay(0.05);
    delay.delayTime.value = glitchVoice ? 0.011 : 0.014;
    const wet = ctx.createGain();
    wet.gain.value = Math.min(0.45, Math.max(0.06, prosody?.cephalonWet ?? (glitchVoice ? 0.3 : 0.16)));

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = glitchVoice ? -18 : -14;
    comp.ratio.value = glitchVoice ? 6 : 4;

    src.connect(hp);
    let chainTail: AudioNode = hp;

    if (applyGlitchDsp) {
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 1480;
      band.Q.value = 1.5;
      chainTail.connect(band);
      chainTail = band;

      if (typeof ctx.createWaveShaper === 'function') {
        try {
          const shaper = ctx.createWaveShaper();
          shaper.curve = makeGlitchDistortionCurve(prosody?.glitchIntensity || 1.3);
          shaper.oversample = '2x';
          chainTail.connect(shaper);
          chainTail = shaper;
        } catch {
          // ignore if mock AudioContext lacks full WaveShaper support
        }
      }
    }

    chainTail.connect(presence);
    presence.connect(lp);
    lp.connect(dry);
    lp.connect(delay);
    delay.connect(wet);
    dry.connect(comp);
    wet.connect(comp);
    comp.connect(outGain);
  } else {
    src.connect(outGain);
  }

  let analyser: AnalyserNode | null = null;
  if (typeof ctx.createAnalyser === 'function') {
    try {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      outGain.connect(analyser);
      analyser.connect(ctx.destination);
    } catch {
      analyser = null;
      outGain.connect(ctx.destination);
    }
  } else {
    outGain.connect(ctx.destination);
  }

  activeSourceNode = src;
  publishSpeakingTransition(true, glitchVoice);

  stopLocalLevelMeter();
  if (analyser) {
    const sampleBuf = new Uint8Array(analyser.fftSize);
    const sampleFrame = () => {
      if (seq !== activeSpeakSeq || !analyser) {
        stopLocalLevelMeter();
        return;
      }
      analyser.getByteTimeDomainData(sampleBuf);
      const level = computePcmRmsAmplitude(sampleBuf);
      notifyLocalVoiceListeners({
        speaking: true,
        voiceLevel: level,
        glitchVoice,
      });
      publishThrottledNativeVoiceLevel(level, glitchVoice);
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        activeLevelRafId = window.requestAnimationFrame(sampleFrame);
      }
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      activeLevelRafId = window.requestAnimationFrame(sampleFrame);
    } else {
      activeLevelFallbackTimer = setInterval(sampleFrame, 16);
    }
  }

  await new Promise<void>(resolve => {
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      src.onended = null;
      stopLocalLevelMeter();
      if (activeSourceNode === src) {
        activeSourceNode = null;
      }
      if (activePlaybackResolve === settle) {
        activePlaybackResolve = null;
      }
      try {
        outGain.disconnect();
        analyser?.disconnect();
      } catch {
        // ignore
      }
      resolve();
    };
    activePlaybackResolve = settle;
    src.onended = () => {
      if (seq === activeSpeakSeq && !options?.keepSpeakingAfter) {
        publishSpeakingTransition(false, false);
      }
      settle();
    };
    try {
      if (applyGlitchDsp && options?.playMicroZap !== false) {
        triggerMicroGlitchZap(ctx, outGain, prefs.ttsVolume);
      }
      options?.onPlaybackStart?.();
      src.start(0);
    } catch {
      if (seq === activeSpeakSeq && !options?.keepSpeakingAfter) {
        publishSpeakingTransition(false, false);
      }
      settle();
    }
  });
}

function buildTtsCacheKey(
  prefs: OrdisVoicePrefs,
  textPayload: string,
  presetOverride?: string,
): string {
  return [
    prefs.ttsProvider,
    prefs.ttsBaseUrl.trim(),
    presetOverride || prefs.ttsModel.trim(),
    prefs.ttsVoice.trim(),
    prefs.ttsProvider === 'openai_tts' || prefs.ttsProvider === 'windows_sapi' || prefs.ttsProvider === 'sherpa_onnx_local'
      ? prefs.ttsRate.toFixed(2)
      : '1.00',
    textPayload,
  ].join('|');
}

async function resolveSidecarBearerTokenIfNeeded(prefs: OrdisVoicePrefs): Promise<string> {
  if (prefs.ttsProvider !== 'ordis_voice_local') return '';
  if (cachedSidecarToken) return cachedSidecarToken;
  if (!native) return '';
  try {
    const authHeader = await invoke<string | null>('ordis_voice_sidecar_auth_header');
    if (typeof authHeader === 'string' && authHeader.trim()) {
      const stripped = authHeader.trim().replace(/^Bearer\s+/i, '').trim();
      if (stripped) {
        cachedSidecarToken = stripped;
        return stripped;
      }
    }
  } catch {
    // Fall back to checking status payload if dedicated auth command is unavailable.
  }
  try {
    const status = await getOrdisVoiceSidecarStatus(prefs.ttsBaseUrl || 'http://127.0.0.1:8789');
    return status.token ?? cachedSidecarToken;
  } catch {
    return '';
  }
}

type SynthesizedAudioSegment = {
  bytes: Uint8Array;
  text: string;
  glitchVoice: boolean;
  mood: OrdisMood;
  prosody: OrdisVoiceProsody;
  skipLocalCephalonFilter: boolean;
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
  sidecarToken: string;
  seq: number;
}): Promise<SynthesizedAudioSegment | null> {
  const { textPayload, glitchVoice, mood, prosody, prefs, lang, hasSavedKey, sidecarToken, seq } = params;
  if (!textPayload || seq !== activeSpeakSeq) return null;

  const cacheKey = buildTtsCacheKey(prefs, textPayload);
  const cached = ttsAudioCache.get(cacheKey);
  if (cached && cached.kind === 'single') {
    return {
      bytes: cached.bytes,
      text: textPayload,
      glitchVoice: glitchVoice || cached.glitchVoice,
      mood,
      prosody,
      skipLocalCephalonFilter: false,
    };
  }

  const spec = buildTtsRequestSpec(prefs, textPayload, hasSavedKey, {
    stream: false,
    bearerToken: sidecarToken || undefined,
  });
  if (!spec.ok) {
    throw new Error(lang === 'en' ? spec.errorEn : spec.errorZh);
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

  const res = await fetchBinaryViaProxy({
    url: spec.url,
    headers: spec.headers,
    body: spec.body,
    seq,
  });
  if (seq !== activeSpeakSeq) return null;
  if (res.status < 200 || res.status >= 300 || res.bytes.byteLength < 64) {
    const errText = new TextDecoder().decode(res.bytes.slice(0, 300)).trim();
    throw new Error(
      lang === 'en'
        ? `TTS service returned HTTP ${res.status}${errText ? `: ${errText}` : ''}`
        : `语音合成服务返回 HTTP ${res.status}${errText ? `：${errText}` : ''}`,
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
  sidecarToken: string;
  seq: number;
  onStreamFrame?: (frame: NdjsonAudioFrame, prosody: OrdisVoiceProsody, fallbackText: string, mood: OrdisMood) => void;
}): Promise<SynthesizedSentenceItem | null> {
  const { sentence, prefs, lang, mood, hasSavedKey, sidecarToken, seq } = params;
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
          sidecarToken,
          seq,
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
      sidecarToken,
      seq,
    });
    return item ? { kind: 'single', segment: item } : null;
  }

  const presetOverride = prefs.ttsModel.trim() || converted.prosody.preset;
  const cacheKey = buildTtsCacheKey(prefs, textPayload, presetOverride);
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
        glitchVoice: cached.glitchVoice || converted.hasGlitch,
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
  finish: () => Promise<void>;
  cancel: () => void;
};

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
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    buffered = '';
    deferredStreamCancels.delete(cancel);
    inner?.cancel();
  };
  deferredStreamCancels.add(cancel);
  let markReady: () => void = () => {};
  const ready = new Promise<void>(resolve => {
    markReady = resolve;
  });
  runWhenSpeechIdle(() => {
    deferredStreamCancels.delete(cancel);
    if (!cancelled) {
      inner = createActiveSpeechStreamer({ ...options, mood });
      if (buffered) inner.push(buffered);
      buffered = '';
    }
    markReady();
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
      await ready;
      if (cancelled || !inner) return;
      await inner.finish();
    },
    cancel,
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
  let mutedByVc = false;
  let prepPromise: Promise<{ hasSavedKey: boolean; sidecarToken: string; muted: boolean }> | null = null;
  let firstError: Error | null = null;
  let segmentPlayIndex = 0;

  type PlaybackTask = {
    bytes: Uint8Array;
    text: string;
    mood: OrdisMood;
    glitchVoice: boolean;
    prosody: OrdisVoiceProsody;
    skipLocalCephalonFilter: boolean;
  };

  // Synthesis queue: up to 2 sentences in-flight concurrently, played strictly in FIFO order.
  const pendingSentences: string[] = [];
  const inFlightJobs: Array<{
    sentence: string;
    liveStreamPlayback: boolean;
    done: Promise<SynthesizedSentenceItem | null>;
  }> = [];
  const liveFrameQueue: PlaybackTask[] = [];
  let playbackRunning = false;
  let synthLoopRunning = false;
  let finishResolvers: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];

  const ensurePrep = () => {
    if (!prepPromise) {
      prepPromise = (async () => {
        const muted = await shouldMuteForActiveVoiceChat(prefs);
        if (muted) {
          mutedByVc = true;
          return { hasSavedKey: false, sidecarToken: '', muted: true };
        }
        const [savedProfiles, sidecarToken] = await Promise.all([
          listSavedAssistantKeyProfiles().catch(() => [] as string[]),
          resolveSidecarBearerTokenIfNeeded(prefs),
        ]);
        if (seq === activeSpeakSeq && !cancelled) {
          await applyAudioDucking(true, prefs);
        }
        return {
          hasSavedKey: savedProfiles.includes(ORDIS_VOICE_TTS_KEY_PROFILE),
          sidecarToken,
          muted: false,
        };
      })();
    }
    return prepPromise;
  };

  const checkDone = () => {
    if (
      cancelled ||
      seq !== activeSpeakSeq ||
      (finishedInput &&
        pendingSentences.length === 0 &&
        inFlightJobs.length === 0 &&
        liveFrameQueue.length === 0 &&
        !playbackRunning &&
        !synthLoopRunning)
    ) {
      if (seq === activeSpeakSeq && !cancelled) {
        void applyAudioDucking(false);
        publishSpeakingTransition(false, false);
      }
      releaseSpeechPlayback(seq);
      const waiters = finishResolvers;
      finishResolvers = [];
      for (const w of waiters) {
        if (firstError && !cancelled) {
          w.reject(firstError);
        } else {
          w.resolve();
        }
      }
    }
  };

  const drainLiveFrames = async () => {
    if (playbackRunning) return;
    playbackRunning = true;
    try {
      while (liveFrameQueue.length > 0 && !cancelled && seq === activeSpeakSeq) {
        const task = liveFrameQueue.shift();
        if (!task) break;
        const moreComing =
          liveFrameQueue.length > 0 ||
          inFlightJobs.length > 0 ||
          pendingSentences.length > 0 ||
          !finishedInput;
        const playIndex = segmentPlayIndex;
        segmentPlayIndex += 1;
        await playAudioBytesWithOptionalCephalonDsp(task.bytes, prefs, seq, {
          glitchVoice: task.glitchVoice,
          prosody: task.prosody,
          keepSpeakingAfter: moreComing,
          skipLocalCephalonFilter: task.skipLocalCephalonFilter,
          onPlaybackStart: () => {
            if (!cancelled && seq === activeSpeakSeq) {
              options.onSegmentPlayStart?.({
                text: task.text,
                glitch: task.glitchVoice,
                mood: task.mood,
                index: playIndex,
              });
            }
          },
        });
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      if (!firstError) firstError = error;
      options.onError?.(error);
    } finally {
      playbackRunning = false;
      checkDone();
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
        const maxPrefetch = prefs.ttsProvider === 'ordis_voice_local' ? 1 : 2;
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
            sidecarToken: prep.sidecarToken,
            seq,
            onStreamFrame: liveStreamPlayback
              ? (frame, prosody, fallbackText, effectiveMood) => {
                  if (cancelled || seq !== activeSpeakSeq) return;
                  const isGlitch = frame.mode === 'glitch';
                  liveFrameQueue.push({
                    bytes: frame.wavBytes,
                    text: frame.text || fallbackText,
                    mood: isGlitch ? 'glitch' : effectiveMood,
                    glitchVoice: isGlitch,
                    prosody,
                    skipLocalCephalonFilter: true,
                  });
                  void drainLiveFrames();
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
          const error = err instanceof Error ? err : new Error(String(err));
          if (!firstError) firstError = error;
          options.onError?.(error);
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
              liveFrameQueue.push({
                bytes: frame.wavBytes,
                text: frame.text || result.fallbackText,
                mood: isGlitch ? 'glitch' : result.mood,
                glitchVoice: isGlitch,
                prosody: result.prosody,
                skipLocalCephalonFilter: true,
              });
            }
          }
          await drainLiveFrames();
        } else if (result.kind === 'segments') {
          for (const seg of result.segments) {
            liveFrameQueue.push({
              bytes: seg.bytes,
              text: seg.text,
              mood: seg.mood,
              glitchVoice: seg.glitchVoice,
              prosody: seg.prosody,
              skipLocalCephalonFilter: seg.skipLocalCephalonFilter,
            });
          }
          await drainLiveFrames();
        } else {
          liveFrameQueue.push({
            bytes: result.segment.bytes,
            text: result.segment.text,
            mood: result.segment.mood,
            glitchVoice: result.segment.glitchVoice,
            prosody: result.segment.prosody,
            skipLocalCephalonFilter: result.segment.skipLocalCephalonFilter,
          });
          await drainLiveFrames();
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
    // Avoid splitting an incomplete director tag or bracketed glitch span mid-delta.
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
    finish(): Promise<void> {
      if (cancelled || seq !== activeSpeakSeq) {
        return Promise.resolve();
      }
      finishedInput = true;
      enqueueExtractedSentences(true);
      if (
        pendingSentences.length === 0 &&
        inFlightJobs.length === 0 &&
        liveFrameQueue.length === 0 &&
        !playbackRunning &&
        !synthLoopRunning
      ) {
        checkDone();
        return firstError ? Promise.reject(firstError) : Promise.resolve();
      }
      return new Promise<void>((resolve, reject) => {
        finishResolvers.push({ resolve, reject });
        checkDone();
      });
    },
    cancel(): void {
      if (cancelled) return;
      cancelled = true;
      pendingSentences.length = 0;
      liveFrameQueue.length = 0;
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
  if (currentTelemetry.speaking || isSpeechPlaybackBusy()) return;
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
 * Opt-in hands-free wake-phrase listener ("Hey Ordis" / "奥迪斯") backed by continuous
 * browser SpeechRecognition + echo-cancelled microphone track and Discord/VC auto-pause.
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

  const cleanupAll = () => {
    stopped = true;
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
      const match = matchesOrdisWakePhrase(trimmed, options.phrases);
      if (!match.matched) return;
      if (!sawFinal && match.strippedPrompt.length === 0) return;

      const now = Date.now();
      if (now - lastTriggerAtMs < 1500) return;
      lastTriggerAtMs = now;

      if (options.prefs.bargeInEnabled !== false) {
        stopOrdisSpeech();
      }
      options.onWakeTriggered(match.strippedPrompt);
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

  // Acquire an echo-cancelled mic track when available so browser AEC attenuates Ordis TTS output.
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
      .catch(() => {
        // Continue with SpeechRecognition even if auxiliary AEC stream fails.
      });
  }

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

export type OrdisVoiceCaptureHandle = {
  stop: () => void;
  abort: () => void;
};

const PCM_CAPTURE_WORKLET_CODE = `
class OrdisPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = [];
    this._len = 0;
    this._chunkTarget = 2048;
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const ch = input[0];
      const copy = new Float32Array(ch.length);
      copy.set(ch);
      this._buf.push(copy);
      this._len += copy.length;
      if (this._len >= this._chunkTarget) {
        const merged = new Float32Array(this._len);
        let offset = 0;
        for (let i = 0; i < this._buf.length; i++) {
          merged.set(this._buf[i], offset);
          offset += this._buf[i].length;
        }
        this._buf = [];
        this._len = 0;
        this.port.postMessage(merged, [merged.buffer]);
      }
    }
    return true;
  }
}
registerProcessor('ordis-pcm-capture-processor', OrdisPcmCaptureProcessor);
`;

export function startOrdisVoiceCapture(
  prefs: OrdisVoicePrefs,
  uiLang: 'zh' | 'en',
  callbacks: {
    onInterim?: (text: string) => void;
    onTranscribing?: () => void;
    onLevel?: (rmsLevel: number) => void;
    onResult: (finalText: string) => void;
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
          callbacks.onResult(cleaned);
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
  let workletBlobUrl: string | null = null;
  let fallbackProcessor: ScriptProcessorNode | null = null;
  let silentGain: GainNode | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  let maxCaptureTimer: ReturnType<typeof setTimeout> | null = null;
  const pcmChunks: Float32Array[] = [];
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
    if (workletBlobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(workletBlobUrl);
      } catch {
        // ignore
      }
      workletBlobUrl = null;
    }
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
    const sttUrl = buildSttEndpointUrl(prefs.sttBaseUrl);
    const urlCheck = validateAssistantBaseUrl(sttUrl);
    if (!urlCheck.ok) {
      if (!aborted) {
        callbacks.onError(uiLang === 'en' ? urlCheck.messageEn : urlCheck.messageZh);
      }
      endOnce();
      return;
    }

    const savedProfiles = await listSavedAssistantKeyProfiles().catch(() => [] as string[]);
    if (aborted) {
      endOnce();
      return;
    }
    const hasSavedKey = savedProfiles.includes(ORDIS_VOICE_STT_KEY_PROFILE);
    if (!isLoopbackBaseUrl(sttUrl) && !hasSavedKey) {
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
    if (hasSavedKey) {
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
        callbacks.onResult(transcript);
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
    const rms = computeFloatRmsLevel(chunk);
    callbacks.onLevel?.(rms);

    if (prefs.vadEnabled) {
      const chunkMs = (chunk.length / Math.max(8000, sampleRate)) * 1000;
      if (rms >= VAD_SPEECH_RMS_THRESHOLD) {
        speechMsAccum += chunkMs;
        silenceMsAccum = 0;
        if (speechMsAccum >= VAD_MIN_SPEECH_MS) {
          sawSpeech = true;
        }
      } else if (sawSpeech) {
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
      sampleRate = captureCtx.sampleRate || 48000;
      sourceNode = captureCtx.createMediaStreamSource(mediaStream);
      silentGain = captureCtx.createGain();
      silentGain.gain.value = 0;

      let workletAttached = false;
      if (
        captureCtx.audioWorklet &&
        typeof captureCtx.audioWorklet.addModule === 'function' &&
        typeof AudioWorkletNode === 'function' &&
        typeof Blob === 'function' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        try {
          const blob = new Blob([PCM_CAPTURE_WORKLET_CODE], {
            type: 'application/javascript',
          });
          workletBlobUrl = URL.createObjectURL(blob);
          await captureCtx.audioWorklet.addModule(workletBlobUrl);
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
  };
}

export async function probeLocalVoiceService(
  baseUrl: string,
  kind: 'ordis_voice' | 'sherpa_onnx' | 'windows_sapi' | 'fish_speech' | 'whisper' | 'openai_tts',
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

  const clean = baseUrl.trim().replace(/\/+$/, '');
  const urlCheck = validateAssistantBaseUrl(clean);
  if (!urlCheck.ok) {
    return { ok: false, message: lang === 'en' ? urlCheck.messageEn : urlCheck.messageZh };
  }
  const stripped = clean.replace(/\/audio\/(?:transcriptions|speech)$/i, '');
  const fishRootUrl = clean.replace(/\/v1(?:\/tts)?$/i, '') + '/';
  const ordisRoot = clean.replace(/\/api\/synthesize(?:\/stream)?$/i, '');
  const probeUrl =
    kind === 'ordis_voice'
      ? `${ordisRoot}/health`
      : kind === 'fish_speech'
        ? clean.replace(/\/v1(?:\/tts)?$/i, '') + '/v1/health'
        : /\/v1$/i.test(stripped)
          ? `${stripped}/models`
          : `${stripped}/v1/models`;

  const savedProfiles = await listSavedAssistantKeyProfiles().catch(() => [] as string[]);
  const profileId =
    kind === 'whisper' ? ORDIS_VOICE_STT_KEY_PROFILE : ORDIS_VOICE_TTS_KEY_PROFILE;
  const headers: Record<string, string> = {};
  if (kind === 'ordis_voice' && cachedSidecarToken) {
    headers.Authorization = `Bearer ${cachedSidecarToken}`;
  } else if (savedProfiles.includes(profileId)) {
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
