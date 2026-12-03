/**
 * Runtime audio engine for Ordis Voice Interaction:
 *   - STT: Browser Web Speech API (0 MB) OR Microphone PCM->WAV + Whisper-compatible API via Tauri proxy
 *   - TTS: System speechSynthesis (0 MB) OR OpenAI / SiliconFlow / Local Fish Speech binary audio via Tauri proxy
 *   - Optional Cephalon Comms Web Audio DSP filter + live `speaking` broadcast for Rive lip-sync
 */
import { Channel, invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { native } from './api.ts';
import {
  buildProfileKeySentinel,
  isLoopbackBaseUrl,
  validateAssistantBaseUrl,
} from './assistantConfigModel.ts';
import { listSavedAssistantKeyProfiles } from './assistantRuntime.ts';
import {
  NATIVE_ORDIS_VOICE_SPEAKING_EVENT,
  ORDIS_VOICE_SPEAKING_EVENT,
  ORDIS_VOICE_STT_KEY_PROFILE,
  ORDIS_VOICE_TTS_KEY_PROFILE,
  buildMultipartFormData,
  buildSttEndpointUrl,
  buildTtsRequestSpec,
  encodePcm16Wav,
  prepareTextForOrdisSpeech,
  resolveSttRecognitionLang,
  type OrdisVoicePrefs,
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

type WindowWithSpeech = Window & {
  SpeechRecognition?: new () => BrowserSpeechRecognition;
  webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
  webkitAudioContext?: typeof AudioContext;
};

let activeAudioCtx: AudioContext | null = null;
let activeSourceNode: AudioBufferSourceNode | null = null;
let activeSpeakRequestId: string | null = null;
let activeSpeakSeq = 0;

function broadcastSpeakingState(speaking: boolean): void {
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent(ORDIS_VOICE_SPEAKING_EVENT, { detail: { speaking } }),
      );
    } catch {
      // ignore non-browser env
    }
  }
  if (native) {
    void emit(NATIVE_ORDIS_VOICE_SPEAKING_EVENT, { speaking }).catch(() => {});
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
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function ensureVoiceAudioContext(): AudioContext {
  if (!activeAudioCtx || activeAudioCtx.state === 'closed') {
    const Ctor =
      window.AudioContext || (window as WindowWithSpeech).webkitAudioContext;
    if (!Ctor) {
      throw new Error('Web Audio API unavailable');
    }
    activeAudioCtx = new Ctor();
  }
  return activeAudioCtx;
}

export function listSystemSpeechVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  try {
    return window.speechSynthesis.getVoices();
  } catch {
    return [];
  }
}

export function isBrowserSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as WindowWithSpeech;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function stopOrdisSpeech(): void {
  activeSpeakSeq += 1;
  if (activeSpeakRequestId && native) {
    const reqId = activeSpeakRequestId;
    activeSpeakRequestId = null;
    void invoke('assistant_http_cancel', { requestId: reqId }).catch(() => {});
  }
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
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore synthesis errors
    }
  }
  broadcastSpeakingState(false);
}

async function fetchBinaryViaProxy(params: {
  url: string;
  headers: Record<string, string>;
  body: string;
  timeoutMs?: number;
}): Promise<{ status: number; bytes: Uint8Array }> {
  if (!native) {
    const res = await fetch(params.url, {
      method: 'POST',
      headers: params.headers,
      body: params.body,
    });
    const arr = new Uint8Array(await res.arrayBuffer());
    return { status: res.status, bytes: arr };
  }

  const requestId = `voice-tts-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  activeSpeakRequestId = requestId;

  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let status = 200;
    let settled = false;

    const channel = new Channel<AssistantStreamEvent>();
    channel.onmessage = msg => {
      if (settled) return;
      if (msg.event === 'headers') {
        status = msg.status;
      } else if (msg.event === 'chunk') {
        chunks.push(decodeBase64ToBytes(msg.dataBase64));
      } else if (msg.event === 'end') {
        settled = true;
        if (activeSpeakRequestId === requestId) activeSpeakRequestId = null;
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
        if (activeSpeakRequestId === requestId) activeSpeakRequestId = null;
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
        if (activeSpeakRequestId === requestId) activeSpeakRequestId = null;
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  });
}

async function playAudioBytesWithOptionalCephalonDsp(
  bytes: Uint8Array,
  prefs: OrdisVoicePrefs,
  seq: number,
): Promise<void> {
  const ctx = ensureVoiceAudioContext();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }
  if (seq !== activeSpeakSeq) return;

  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  const decoded = await ctx.decodeAudioData(copy);
  if (seq !== activeSpeakSeq) return;

  const src = ctx.createBufferSource();
  src.buffer = decoded;
  src.playbackRate.value = Math.min(1.5, Math.max(0.7, prefs.ttsRate));

  const outGain = ctx.createGain();
  outGain.gain.value = Math.min(1, Math.max(0.1, prefs.ttsVolume));

  if (prefs.ttsCephalonFilter) {
    // Subtle Orbiter comms bandpass + holographic comb shimmer for authentic Cephalon tone
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 240;

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 2150;
    presence.Q.value = 1.4;
    presence.gain.value = 3.5;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 5400;

    const dry = ctx.createGain();
    dry.gain.value = 0.86;

    const delay = ctx.createDelay(0.05);
    delay.delayTime.value = 0.014;
    const wet = ctx.createGain();
    wet.gain.value = 0.16;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;

    src.connect(hp);
    hp.connect(presence);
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
  outGain.connect(ctx.destination);

  activeSourceNode = src;
  broadcastSpeakingState(true);

  await new Promise<void>(resolve => {
    src.onended = () => {
      if (activeSourceNode === src) {
        activeSourceNode = null;
      }
      if (seq === activeSpeakSeq) {
        broadcastSpeakingState(false);
      }
      resolve();
    };
    src.start(0);
  });
}

export async function speakOrdisText(
  rawText: string,
  prefs: OrdisVoicePrefs,
  lang: 'zh' | 'en' = 'zh',
): Promise<void> {
  const cleanText = prepareTextForOrdisSpeech(rawText);
  if (!cleanText) return;

  stopOrdisSpeech();
  const seq = ++activeSpeakSeq;

  if (prefs.ttsProvider === 'system') {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      throw new Error(
        lang === 'en'
          ? 'System Speech Synthesis is unavailable in this environment.'
          : '当前环境不支持系统语音合成。',
      );
    }
    const utter = new SpeechSynthesisUtterance(cleanText);
    utter.lang = lang === 'en' ? 'en-US' : 'zh-CN';
    utter.rate = prefs.ttsRate;
    utter.pitch = prefs.ttsPitch;
    utter.volume = prefs.ttsVolume;

    const voices = listSystemSpeechVoices();
    if (prefs.ttsVoice) {
      const picked = voices.find(v => v.name === prefs.ttsVoice || v.voiceURI === prefs.ttsVoice);
      if (picked) utter.voice = picked;
    } else {
      const prefix = lang === 'en' ? 'en' : 'zh';
      const fallbackVoice = voices.find(v => v.lang.toLowerCase().startsWith(prefix));
      if (fallbackVoice) utter.voice = fallbackVoice;
    }

    await new Promise<void>((resolve, reject) => {
      utter.onstart = () => {
        if (seq === activeSpeakSeq) broadcastSpeakingState(true);
      };
      utter.onend = () => {
        if (seq === activeSpeakSeq) broadcastSpeakingState(false);
        resolve();
      };
      utter.onerror = ev => {
        if (seq === activeSpeakSeq) broadcastSpeakingState(false);
        if (ev.error === 'canceled' || ev.error === 'interrupted') {
          resolve();
          return;
        }
        reject(new Error(ev.error || 'Speech synthesis error'));
      };
      window.speechSynthesis.speak(utter);
    });
    return;
  }

  const savedProfiles = await listSavedAssistantKeyProfiles().catch(() => [] as string[]);
  const hasSavedKey = savedProfiles.includes(ORDIS_VOICE_TTS_KEY_PROFILE);
  const spec = buildTtsRequestSpec(prefs, cleanText, hasSavedKey);
  if (!spec.ok) {
    throw new Error(lang === 'en' ? spec.errorEn : spec.errorZh);
  }

  const res = await fetchBinaryViaProxy({
    url: spec.url,
    headers: spec.headers,
    body: spec.body,
  });
  if (seq !== activeSpeakSeq) return;
  if (res.status < 200 || res.status >= 300 || res.bytes.byteLength < 64) {
    const errText = new TextDecoder().decode(res.bytes.slice(0, 300)).trim();
    throw new Error(
      lang === 'en'
        ? `TTS service returned HTTP ${res.status}${errText ? `: ${errText}` : ''}`
        : `语音合成服务返回 HTTP ${res.status}${errText ? `：${errText}` : ''}`,
    );
  }

  await playAudioBytesWithOptionalCephalonDsp(res.bytes, prefs, seq);
}

export type OrdisVoiceCaptureHandle = {
  stop: () => void;
  abort: () => void;
};

export function startOrdisVoiceCapture(
  prefs: OrdisVoicePrefs,
  uiLang: 'zh' | 'en',
  callbacks: {
    onInterim?: (text: string) => void;
    onTranscribing?: () => void;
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
    let finished = false;
    const finishOnce = () => {
      if (finished) return;
      finished = true;
      callbacks.onEnd();
    };

    rec.onresult = ev => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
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
      const code = ev.error || 'unknown';
      if (code === 'aborted') {
        finishOnce();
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
      finishOnce();
    };

    rec.onend = () => {
      const cleaned = finalBuffer.trim();
      if (cleaned && !finished) {
        callbacks.onResult(cleaned);
      }
      finishOnce();
    };

    try {
      rec.start();
    } catch (err) {
      callbacks.onError(err instanceof Error ? err.message : String(err));
      finishOnce();
    }

    return {
      stop: () => {
        try {
          rec.stop();
        } catch {
          finishOnce();
        }
      },
      abort: () => {
        finished = true;
        try {
          rec.abort();
        } catch {
          // ignore
        }
        callbacks.onEnd();
      },
    };
  }

  // Whisper-compatible API mode: record raw PCM -> encode 16kHz WAV -> multipart POST via Tauri proxy
  let stopped = false;
  let aborted = false;
  let mediaStream: MediaStream | null = null;
  let captureCtx: AudioContext | null = null;
  let processor: ScriptProcessorNode | null = null;
  let sourceNode: MediaStreamAudioSourceNode | null = null;
  const pcmChunks: Float32Array[] = [];
  let sampleRate = 48000;

  const cleanupRecording = () => {
    try {
      processor?.disconnect();
      sourceNode?.disconnect();
    } catch {
      // ignore
    }
    processor = null;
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
      callbacks.onError(
        uiLang === 'en' ? 'Recording too short.' : '录音时间过短，请按住并说完再停止。',
      );
      callbacks.onEnd();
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
      callbacks.onError(uiLang === 'en' ? urlCheck.messageEn : urlCheck.messageZh);
      callbacks.onEnd();
      return;
    }

    const savedProfiles = await listSavedAssistantKeyProfiles().catch(() => [] as string[]);
    const hasSavedKey = savedProfiles.includes(ORDIS_VOICE_STT_KEY_PROFILE);
    if (!isLoopbackBaseUrl(sttUrl) && !hasSavedKey) {
      callbacks.onError(
        uiLang === 'en'
          ? 'Remote Whisper API requires a saved STT API key in Settings -> Ordis.'
          : '远程 Whisper API 需要先在「设置 → Ordis 语音交互」保存语音识别密钥。',
      );
      callbacks.onEnd();
      return;
    }

    const langHint =
      prefs.sttLang === 'zh-CN' ? 'zh' : prefs.sttLang === 'en-US' ? 'en' : uiLang;
    const multipart = buildMultipartFormData(
      [
        { name: 'model', value: prefs.sttModel.trim() || 'whisper-1' },
        { name: 'language', value: langHint },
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
        callbacks.onEnd();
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
      callbacks.onEnd();
    }
  };

  void (async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      callbacks.onError(
        uiLang === 'en'
          ? 'Microphone capture is unavailable in this environment.'
          : '当前环境无法访问麦克风录音接口。',
      );
      callbacks.onEnd();
      return;
    }
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (aborted || stopped) {
        cleanupRecording();
        callbacks.onEnd();
        return;
      }
      const Ctor = window.AudioContext || (window as WindowWithSpeech).webkitAudioContext;
      if (!Ctor) throw new Error('AudioContext unavailable');
      captureCtx = new Ctor();
      sampleRate = captureCtx.sampleRate || 48000;
      sourceNode = captureCtx.createMediaStreamSource(mediaStream);
      processor = captureCtx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = ev => {
        if (stopped || aborted) return;
        const ch0 = ev.inputBuffer.getChannelData(0);
        pcmChunks.push(new Float32Array(ch0));
      };
      sourceNode.connect(processor);
      processor.connect(captureCtx.destination);
    } catch (err) {
      cleanupRecording();
      callbacks.onError(
        uiLang === 'en'
          ? `Failed to start microphone: ${err instanceof Error ? err.message : String(err)}`
          : `无法开启麦克风：${err instanceof Error ? err.message : String(err)}`,
      );
      callbacks.onEnd();
    }
  })();

  return {
    stop: () => {
      if (stopped || aborted) return;
      stopped = true;
      cleanupRecording();
      void transcribeRecordedAudio();
    },
    abort: () => {
      if (aborted) return;
      aborted = true;
      stopped = true;
      cleanupRecording();
      callbacks.onEnd();
    },
  };
}

export async function probeLocalVoiceService(
  baseUrl: string,
  kind: 'fish_speech' | 'whisper',
  lang: 'zh' | 'en' = 'zh',
): Promise<{ ok: boolean; message: string }> {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  const urlCheck = validateAssistantBaseUrl(clean);
  if (!urlCheck.ok) {
    return { ok: false, message: lang === 'en' ? urlCheck.messageEn : urlCheck.messageZh };
  }
  const probeUrl =
    kind === 'fish_speech'
      ? clean.replace(/\/v1(?:\/tts)?$/i, '') + '/v1/health'
      : /\/v1$/i.test(clean)
        ? `${clean}/models`
        : `${clean}/v1/models`;

  try {
    if (native) {
      const resp = await invoke<AssistantHttpResponse>('assistant_http_request', {
        request: {
          url: probeUrl,
          method: 'GET',
          headers: {},
          timeoutMs: 6000,
        },
      });
      if (resp.status >= 200 && resp.status < 500) {
        return {
          ok: true,
          message:
            lang === 'en'
              ? `Service reachable (HTTP ${resp.status})`
              : `本地语音服务已连通（HTTP ${resp.status}）`,
        };
      }
      return {
        ok: false,
        message:
          lang === 'en'
            ? `Service returned HTTP ${resp.status}`
            : `服务返回异常状态码 HTTP ${resp.status}`,
      };
    }
    const res = await fetch(probeUrl);
    return {
      ok: res.status >= 200 && res.status < 500,
      message:
        lang === 'en'
          ? `Service responded HTTP ${res.status}`
          : `服务已响应（HTTP ${res.status}）`,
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
