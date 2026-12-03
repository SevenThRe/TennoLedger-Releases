/**
 * Pure domain model for Ordis Voice Interaction (STT voice input -> LLM + optional TTS voice reply).
 * Zero installer bloat: optional cloud API / local Fish Speech & Whisper (+ experimental browser STT fallback).
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import {
  buildProfileKeySentinel,
  isLoopbackBaseUrl,
  validateAssistantBaseUrl,
} from './assistantConfigModel.ts';
import { extractOrdisDirectorTags } from './ordisDirectorModel.ts';

export const ORDIS_VOICE_PREFS_KEY = 'tennoledger.ordis-voice-prefs.v1';
export const ORDIS_VOICE_PREFS_EVENT = 'tennoledger-ordis-voice-prefs';
export const NATIVE_ORDIS_VOICE_PREFS_EVENT = 'ordis-voice-prefs-sync';

export const ORDIS_VOICE_SPEAKING_EVENT = 'tennoledger-ordis-voice-speaking';
export const NATIVE_ORDIS_VOICE_SPEAKING_EVENT = 'ordis-voice-speaking';

export const ORDIS_VOICE_STT_KEY_PROFILE = 'voice_stt';
export const ORDIS_VOICE_TTS_KEY_PROFILE = 'voice_tts';

export type OrdisSttProvider = 'browser' | 'whisper_api';
export type OrdisTtsProvider = 'openai_tts' | 'fish_speech_local';
export type OrdisSttLang = 'auto' | 'zh-CN' | 'en-US';

export type OrdisSttPreset = {
  id: string;
  labelZh: string;
  labelEn: string;
  baseUrl: string;
  model: string;
};

export const ORDIS_STT_PRESETS: readonly OrdisSttPreset[] = [
  {
    id: 'local_whisper',
    labelZh: '本地 Whisper',
    labelEn: 'Local Whisper',
    baseUrl: 'http://127.0.0.1:8000/v1',
    model: 'whisper-1',
  },
  {
    id: 'siliconflow_sensevoice',
    labelZh: '硅基流动 SenseVoice',
    labelEn: 'SiliconFlow SenseVoice',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'FunAudioLLM/SenseVoiceSmall',
  },
  {
    id: 'groq',
    labelZh: 'Groq Whisper',
    labelEn: 'Groq Whisper',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'whisper-large-v3-turbo',
  },
  {
    id: 'openai',
    labelZh: 'OpenAI Whisper',
    labelEn: 'OpenAI Whisper',
    baseUrl: 'https://api.openai.com/v1',
    model: 'whisper-1',
  },
];

export type OrdisVoicePrefs = {
  sttEnabled: boolean;
  sttProvider: OrdisSttProvider;
  sttBaseUrl: string;
  sttModel: string;
  sttLang: OrdisSttLang;
  sttAutoSend: boolean;

  ttsEnabled: boolean;
  ttsProvider: OrdisTtsProvider;
  ttsBaseUrl: string;
  ttsModel: string;
  ttsVoice: string;
  ttsRate: number;
  ttsPitch: number;
  ttsVolume: number;
  ttsAutoReadReplies: boolean;
  ttsCephalonFilter: boolean;
};

export type OrdisOptionalVoiceEngineGuide = {
  id: 'fish_speech' | 'whisper_cpp' | 'siliconflow_cloud';
  kind: 'tts' | 'stt' | 'both';
  titleZh: string;
  titleEn: string;
  sizeBadge: string;
  summaryZh: string;
  summaryEn: string;
  downloadUrl: string;
  defaultBaseUrl: string;
  launchHintZh: string;
  launchHintEn: string;
};

export const ORDIS_VOICE_OPTIONAL_ENGINES: readonly OrdisOptionalVoiceEngineGuide[] = [
  {
    id: 'fish_speech',
    kind: 'tts',
    titleZh: 'Fish Speech 本地神经语音包（可选下载）',
    titleEn: 'Fish Speech Local Neural TTS (Optional Download)',
    sizeBadge: '~1.8 GB',
    summaryZh: '支持高度拟真中文/英文音色与 Ordis 参考音频克隆；独立下载运行，不增加 TennoLedger 主安装包体积。',
    summaryEn: 'High-fidelity bilingual neural TTS with reference voice cloning. Downloaded separately to keep TennoLedger lightweight.',
    downloadUrl: 'https://github.com/fishaudio/fish-speech/releases',
    defaultBaseUrl: 'http://127.0.0.1:8080',
    launchHintZh: '下载并启动 API 服务（python -m tools.api_server --listen 127.0.0.1:8080），然后在下方点击「检测本地服务」即可连接。',
    launchHintEn: 'Download and start the API server (python -m tools.api_server --listen 127.0.0.1:8080), then click "Check local service" below.',
  },
  {
    id: 'whisper_cpp',
    kind: 'stt',
    titleZh: 'Whisper 本地离线语音识别（可选下载）',
    titleEn: 'Local Whisper Offline STT (Optional Download)',
    sizeBadge: '~150 MB – 1.5 GB',
    summaryZh: '完全本地离线高精度识别中文/Warframe 专有名词，兼容 OpenAI /v1/audio/transcriptions 接口。',
    summaryEn: 'Fully offline local speech-to-text exposing an OpenAI-compatible /v1/audio/transcriptions endpoint.',
    downloadUrl: 'https://github.com/ggml-org/whisper.cpp/releases',
    defaultBaseUrl: 'http://127.0.0.1:8000/v1',
    launchHintZh: '启动 whisper-server（或 faster-whisper-server）监听 127.0.0.1:8000，再把语音识别引擎切为「Whisper 兼容 API」。',
    launchHintEn: 'Run whisper-server (or faster-whisper-server) on 127.0.0.1:8000 and select "Whisper-compatible API" above.',
  },
  {
    id: 'siliconflow_cloud',
    kind: 'both',
    titleZh: '云端 Fish Speech / Whisper API（0 MB 免本地显卡）',
    titleEn: 'Cloud Fish Speech / Whisper API (0 MB Local Footprint)',
    sizeBadge: '0 MB',
    summaryZh: '无需本地 GPU 或下载大模型，直接通过硅基流动（Fish Speech / FunAudioLLM）或 OpenAI/Groq API 获得低延迟语音对话。',
    summaryEn: 'No local GPU or multi-GB download needed—connect SiliconFlow (Fish Speech/CosyVoice) or OpenAI/Groq voice endpoints.',
    downloadUrl: 'https://docs.siliconflow.cn/cn/api-reference/audio/create-speech',
    defaultBaseUrl: 'https://api.siliconflow.cn/v1',
    launchHintZh: '将 TTS 服务商设为「OpenAI 兼容 TTS API」，接口地址填 https://api.siliconflow.cn/v1 并保存语音 API 密钥即可。',
    launchHintEn: 'Select "OpenAI-compatible TTS API", set the endpoint to https://api.siliconflow.cn/v1 (or OpenAI), and save a voice API key.',
  },
];

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function defaultOrdisVoicePrefs(): OrdisVoicePrefs {
  return {
    sttEnabled: true,
    sttProvider: 'whisper_api',
    sttBaseUrl: 'http://127.0.0.1:8000/v1',
    sttModel: 'whisper-1',
    sttLang: 'auto',
    sttAutoSend: true,

    ttsEnabled: false,
    ttsProvider: 'fish_speech_local',
    ttsBaseUrl: 'http://127.0.0.1:8080',
    ttsModel: 'tts-1',
    ttsVoice: '',
    ttsRate: 1.06,
    ttsPitch: 1.04,
    ttsVolume: 0.85,
    ttsAutoReadReplies: true,
    ttsCephalonFilter: true,
  };
}

export function buildTtsProviderSwitchPatch(
  nextProvider: OrdisTtsProvider,
): Pick<OrdisVoicePrefs, 'ttsProvider' | 'ttsBaseUrl' | 'ttsModel' | 'ttsVoice'> {
  if (nextProvider === 'openai_tts') {
    return {
      ttsProvider: 'openai_tts',
      ttsBaseUrl: 'https://api.siliconflow.cn/v1',
      ttsModel: 'fishaudio/fish-speech-1.5',
      ttsVoice: 'fishaudio/fish-speech-1.5:alex',
    };
  }
  return {
    ttsProvider: 'fish_speech_local',
    ttsBaseUrl: 'http://127.0.0.1:8080',
    ttsModel: '',
    ttsVoice: '',
  };
}

export function parseOrdisVoicePrefs(raw: string | null | undefined): OrdisVoicePrefs {
  const base = defaultOrdisVoicePrefs();
  if (!raw || !raw.trim()) return base;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;
    const rec = parsed as Record<string, unknown>;
    const hasValidTtsProvider =
      rec.ttsProvider === 'openai_tts' || rec.ttsProvider === 'fish_speech_local';
    const migratedFromLegacyTts = !hasValidTtsProvider;
    const ttsProvider: OrdisTtsProvider = hasValidTtsProvider
      ? (rec.ttsProvider as OrdisTtsProvider)
      : 'fish_speech_local';
    const rawTtsBaseUrl =
      typeof rec.ttsBaseUrl === 'string' && rec.ttsBaseUrl.trim()
        ? rec.ttsBaseUrl.trim().slice(0, 300)
        : '';
    return {
      sttEnabled: typeof rec.sttEnabled === 'boolean' ? rec.sttEnabled : base.sttEnabled,
      sttProvider:
        rec.sttProvider === 'browser' || rec.sttProvider === 'whisper_api'
          ? rec.sttProvider
          : base.sttProvider,
      sttBaseUrl:
        typeof rec.sttBaseUrl === 'string' && rec.sttBaseUrl.trim()
          ? rec.sttBaseUrl.trim().slice(0, 300)
          : base.sttBaseUrl,
      sttModel:
        typeof rec.sttModel === 'string' && rec.sttModel.trim()
          ? rec.sttModel.trim().slice(0, 120)
          : base.sttModel,
      sttLang:
        rec.sttLang === 'auto' || rec.sttLang === 'zh-CN' || rec.sttLang === 'en-US'
          ? rec.sttLang
          : base.sttLang,
      sttAutoSend: typeof rec.sttAutoSend === 'boolean' ? rec.sttAutoSend : base.sttAutoSend,

      ttsEnabled: typeof rec.ttsEnabled === 'boolean' ? rec.ttsEnabled : base.ttsEnabled,
      ttsProvider,
      ttsBaseUrl: rawTtsBaseUrl || 'http://127.0.0.1:8080',
      ttsModel:
        typeof rec.ttsModel === 'string' && rec.ttsModel.trim()
          ? rec.ttsModel.trim().slice(0, 120)
          : base.ttsModel,
      ttsVoice: migratedFromLegacyTts
        ? ''
        : typeof rec.ttsVoice === 'string'
          ? rec.ttsVoice.trim().slice(0, 120)
          : base.ttsVoice,
      ttsRate:
        typeof rec.ttsRate === 'number' && Number.isFinite(rec.ttsRate)
          ? Math.round(clamp(rec.ttsRate, 0.6, 1.6) * 100) / 100
          : base.ttsRate,
      ttsPitch:
        typeof rec.ttsPitch === 'number' && Number.isFinite(rec.ttsPitch)
          ? Math.round(clamp(rec.ttsPitch, 0.6, 1.5) * 100) / 100
          : base.ttsPitch,
      ttsVolume:
        typeof rec.ttsVolume === 'number' && Number.isFinite(rec.ttsVolume)
          ? Math.round(clamp(rec.ttsVolume, 0.1, 1.0) * 100) / 100
          : base.ttsVolume,
      ttsAutoReadReplies:
        typeof rec.ttsAutoReadReplies === 'boolean'
          ? rec.ttsAutoReadReplies
          : base.ttsAutoReadReplies,
      ttsCephalonFilter:
        typeof rec.ttsCephalonFilter === 'boolean'
          ? rec.ttsCephalonFilter
          : base.ttsCephalonFilter,
    };
  } catch {
    return base;
  }
}

export function serializeOrdisVoicePrefs(prefs: OrdisVoicePrefs): string {
  return JSON.stringify(prefs);
}

export function resolveSttRecognitionLang(prefLang: OrdisSttLang, uiLang: 'zh' | 'en'): string {
  if (prefLang === 'zh-CN' || prefLang === 'en-US') return prefLang;
  return uiLang === 'en' ? 'en-US' : 'zh-CN';
}

/**
 * Cleans markdown, director control prefixes, code fences, and raw URLs so TTS sounds natural.
 */
export function prepareTextForOrdisSpeech(raw: string, maxChars = 420): string {
  if (!raw || !raw.trim()) return '';
  let text = extractOrdisDirectorTags(raw).cleanText;
  // Remove fenced code blocks.
  text = text.replace(/```[\s\S]*?```/g, ' ');
  // Remove markdown table divider rows and collapse pipes.
  text = text.replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/gm, ' ');
  text = text.replace(/\|/g, '，');
  // Replace markdown links [label](url) with label.
  text = text.replace(/\[([^\]]+)\]\((?:https?:\/\/|file:\/\/)[^)]+\)/g, '$1');
  // Strip bare URLs.
  text = text.replace(/https?:\/\/\S+/g, '');
  // Strip inline markdown formatting markers.
  text = text.replace(/[`*_~#>]+/g, ' ');
  // Collapse whitespace.
  text = text.replace(/\s+/g, ' ').trim();

  if (text.length <= maxChars) return text;
  // Cut cleanly at the nearest sentence boundary before maxChars when possible.
  const slice = text.slice(0, maxChars);
  const lastPunct = Math.max(
    slice.lastIndexOf('。'),
    slice.lastIndexOf('！'),
    slice.lastIndexOf('？'),
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? '),
  );
  if (lastPunct >= Math.floor(maxChars * 0.55)) {
    return slice.slice(0, lastPunct + 1).trim();
  }
  return slice.trim() + '…';
}

export function buildSttEndpointUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (!clean) return 'http://127.0.0.1:8000/v1/audio/transcriptions';
  if (/\/audio\/transcriptions$/i.test(clean)) return clean;
  if (/\/v1$/i.test(clean)) return `${clean}/audio/transcriptions`;
  return `${clean}/v1/audio/transcriptions`;
}

export function buildTtsRequestSpec(
  prefs: OrdisVoicePrefs,
  text: string,
  hasSavedKey: boolean,
): {
  ok: true;
  url: string;
  headers: Record<string, string>;
  body: string;
} | {
  ok: false;
  errorZh: string;
  errorEn: string;
} {
  const cleanBase = prefs.ttsBaseUrl.trim().replace(/\/+$/, '');
  const urlCheck = validateAssistantBaseUrl(cleanBase);
  if (!urlCheck.ok) {
    return { ok: false, errorZh: urlCheck.messageZh, errorEn: urlCheck.messageEn };
  }
  const loopback = isLoopbackBaseUrl(cleanBase);
  if (!loopback && !hasSavedKey) {
    return {
      ok: false,
      errorZh: '远程 TTS 接口需要先在语音设置中保存语音 API 密钥。',
      errorEn: 'Remote TTS endpoints require a saved Voice API key first.',
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (hasSavedKey) {
    headers.Authorization = `Bearer ${buildProfileKeySentinel(ORDIS_VOICE_TTS_KEY_PROFILE)}`;
  }

  if (prefs.ttsProvider === 'fish_speech_local') {
    const url = /\/v1\/tts$/i.test(cleanBase)
      ? cleanBase
      : /\/v1$/i.test(cleanBase)
        ? `${cleanBase}/tts`
        : `${cleanBase}/v1/tts`;
    const payload: Record<string, unknown> = {
      text,
      format: 'wav',
      normalize: true,
    };
    if (prefs.ttsVoice.trim()) {
      payload.reference_id = prefs.ttsVoice.trim();
    }
    return { ok: true, url, headers, body: JSON.stringify(payload) };
  }

  // OpenAI-compatible `/audio/speech` (OpenAI, SiliconFlow Fish Speech / CosyVoice, Kokoro, etc.)
  const url = /\/audio\/speech$/i.test(cleanBase)
    ? cleanBase
    : /\/v1$/i.test(cleanBase)
      ? `${cleanBase}/audio/speech`
      : `${cleanBase}/v1/audio/speech`;
  const payload: Record<string, unknown> = {
    model: prefs.ttsModel.trim() || 'tts-1',
    input: text,
    voice: prefs.ttsVoice.trim() || 'alloy',
    response_format: 'mp3',
    speed: clamp(prefs.ttsRate, 0.5, 2.0),
  };
  return { ok: true, url, headers, body: JSON.stringify(payload) };
}

/**
 * Downsamples Float32 mono audio to `targetRate` (default 16000 Hz) and encodes a standard
 * 44-byte RIFF PCM16 WAV buffer with zero external dependencies.
 */
export function encodePcm16Wav(
  samples: Float32Array,
  inputSampleRate: number,
  targetSampleRate = 16000,
): Uint8Array {
  const safeInRate = Math.max(8000, Math.round(inputSampleRate || 16000));
  const safeOutRate = Math.max(8000, Math.round(targetSampleRate || 16000));

  let resampled: Float32Array;
  if (safeInRate === safeOutRate) {
    resampled = samples;
  } else {
    const ratio = safeInRate / safeOutRate;
    const outLen = Math.max(1, Math.floor(samples.length / ratio));
    resampled = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const srcIdx = i * ratio;
      const i0 = Math.floor(srcIdx);
      const i1 = Math.min(samples.length - 1, i0 + 1);
      const frac = srcIdx - i0;
      resampled[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
    }
  }

  const dataByteLen = resampled.length * 2;
  const buffer = new ArrayBuffer(44 + dataByteLen);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLen, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, safeOutRate, true);
  view.setUint32(28, safeOutRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLen, true);

  let offset = 44;
  for (let i = 0; i < resampled.length; i++) {
    const s = clamp(resampled[i], -1, 1);
    view.setInt16(offset, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

/**
 * Pure RFC 7578 multipart/form-data encoder for Whisper binary audio uploads.
 */
export function buildMultipartFormData(
  fields: ReadonlyArray<{ name: string; value: string }>,
  file: { name: string; filename: string; contentType: string; data: Uint8Array },
  boundary = '----TennoLedgerVoiceBoundary7f9c2a',
): { contentType: string; body: Uint8Array } {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];

  for (const field of fields) {
    chunks.push(
      enc.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${field.name}"\r\n\r\n${field.value}\r\n`,
      ),
    );
  }

  chunks.push(
    enc.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.name}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
    ),
  );
  chunks.push(file.data);
  chunks.push(enc.encode(`\r\n--${boundary}--\r\n`));

  const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const body = new Uint8Array(totalLen);
  let pos = 0;
  for (const chunk of chunks) {
    body.set(chunk, pos);
    pos += chunk.byteLength;
  }

  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body,
  };
}
