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
import {
  DEFAULT_COMPANION_APPEARANCE,
  parseCompanionAppearance,
  type OrdisAppearance,
} from './companionPetRegistryModel.ts';
import { extractOrdisDirectorTags } from './ordisDirectorModel.ts';
import type { OrdisMood } from './ordisModel.ts';

export const ORDIS_VOICE_PREFS_KEY = 'tennoledger.ordis-voice-prefs.v1';
export const ORDIS_VOICE_PREFS_EVENT = 'tennoledger-ordis-voice-prefs';
export const NATIVE_ORDIS_VOICE_PREFS_EVENT = 'ordis-voice-prefs-sync';

export const ORDIS_VOICE_SPEAKING_EVENT = 'tennoledger-ordis-voice-speaking';
export const NATIVE_ORDIS_VOICE_SPEAKING_EVENT = 'ordis-voice-speaking';
export const ORDIS_VOICE_STOP_ALL_EVENT = 'tennoledger-ordis-voice-stop-all';
export const NATIVE_ORDIS_VOICE_STOP_ALL_EVENT = 'ordis-voice-stop-all';

/** Compute normalized 0..1 RMS speaking amplitude from 8-bit unsigned PCM time-domain samples (center=128). */
export function computePcmRmsAmplitude(samples: Uint8Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const centered = (samples[i] - 128) / 128;
    sumSq += centered * centered;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  return Math.max(0, Math.min(1, Number((rms * 2.8).toFixed(3))));
}

/** Compute normalized 0..1 RMS energy level from Float32 mono PCM samples (-1..+1). */
export function computeFloatRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  return Math.max(0, Math.min(1, Number(rms.toFixed(4))));
}

export const ORDIS_VOICE_STT_KEY_PROFILE = 'voice_stt';
export const ORDIS_VOICE_TTS_KEY_PROFILE = 'voice_tts';
export const ORDIS_VOICE_GOOGLE_KEY_PROFILE = 'google';

export const GEMINI_API_DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
export const GEMINI_TTS_DEFAULT_MODEL = 'gemini-3.8-flash-tts';
export const GEMINI_TTS_DEFAULT_VOICE = 'Kore';
export const GEMINI_STT_DEFAULT_MODEL = 'gemini-3.5-transcribe';

export const SHERPA_OFFLINE_TTS_DEFAULT_MODEL = 'kokoro-int8-multi-lang-v1_1';
export const SHERPA_OFFLINE_STT_DEFAULT_MODEL = 'sense-voice-int8-zh-en-ja-ko-yue';

export type GeminiVoiceOption = {
  id: string;
  labelZh: string;
  labelEn: string;
};

export const KOKORO_OFFLINE_VOICES: readonly GeminiVoiceOption[] = [
  { id: '', labelZh: '自动匹配语种（默认）', labelEn: 'Auto by Language (Default)' },
  { id: '58', labelZh: 'zm_009 · 沉稳男声', labelEn: 'zm_009 · Calm Male (ZH)' },
  { id: '60', labelZh: 'zm_011 · 清晰男声', labelEn: 'zm_011 · Crisp Male (ZH)' },
  { id: '65', labelZh: 'zm_016 · 低沉男声', labelEn: 'zm_016 · Deep Male (ZH)' },
  { id: '3', labelZh: 'zf_001 · 温和女声', labelEn: 'zf_001 · Gentle Female (ZH)' },
  { id: '10', labelZh: 'zf_008 · 明亮女声', labelEn: 'zf_008 · Bright Female (ZH)' },
  { id: '0', labelZh: 'af_maple · 美式女声', labelEn: 'af_maple · US Female' },
  { id: '1', labelZh: 'af_sol · 活力女声', labelEn: 'af_sol · Upbeat US Female' },
  { id: '2', labelZh: 'bf_vale · 英式女声', labelEn: 'bf_vale · UK Female' },
];

export const GEMINI_TTS_MODELS: readonly GeminiVoiceOption[] = [
  {
    id: 'gemini-3.8-flash-tts',
    labelZh: 'gemini-3.8-flash-tts（推荐）',
    labelEn: 'gemini-3.8-flash-tts (Recommended)',
  },
  {
    id: 'gemini-3.8-flash-lite-tts',
    labelZh: 'gemini-3.8-flash-lite-tts（轻量快速）',
    labelEn: 'gemini-3.8-flash-lite-tts (Fast)',
  },
];

export const GEMINI_TTS_PREBUILT_VOICES: readonly GeminiVoiceOption[] = [
  { id: 'Kore', labelZh: 'Kore · 沉稳干练（推荐）', labelEn: 'Kore · Firm (Recommended)' },
  { id: 'Charon', labelZh: 'Charon · 清晰播报', labelEn: 'Charon · Informative' },
  { id: 'Puck', labelZh: 'Puck · 轻快活泼', labelEn: 'Puck · Upbeat' },
  { id: 'Fenrir', labelZh: 'Fenrir · 激昂亢奋', labelEn: 'Fenrir · Excitable' },
  { id: 'Orus', labelZh: 'Orus · 果断硬朗', labelEn: 'Orus · Firm' },
  { id: 'Zephyr', labelZh: 'Zephyr · 明亮清脆', labelEn: 'Zephyr · Bright' },
  { id: 'Iapetus', labelZh: 'Iapetus · 清晰冷静', labelEn: 'Iapetus · Clear' },
  { id: 'Aoede', labelZh: 'Aoede · 轻松自然', labelEn: 'Aoede · Breezy' },
  { id: 'Algenib', labelZh: 'Algenib · 低沉沙哑', labelEn: 'Algenib · Gravelly' },
  { id: 'Sulafat', labelZh: 'Sulafat · 温暖柔和', labelEn: 'Sulafat · Warm' },
];

export type OrdisSttProvider =
  | 'browser'
  | 'whisper_api'
  | 'gemini_transcribe'
  | 'sherpa_onnx_local';
export type OrdisTtsProvider =
  | 'ordis_voice_local'
  | 'windows_sapi'
  | 'sherpa_onnx_local'
  | 'gemini_tts'
  | 'openai_tts'
  | 'fish_speech_local';
export type OrdisSttLang = 'auto' | 'zh-CN' | 'en-US';

const VALID_STT_PROVIDERS: ReadonlySet<string> = new Set<OrdisSttProvider>([
  'browser',
  'whisper_api',
  'gemini_transcribe',
  'sherpa_onnx_local',
]);

const VALID_TTS_PROVIDERS: ReadonlySet<string> = new Set<OrdisTtsProvider>([
  'ordis_voice_local',
  'windows_sapi',
  'sherpa_onnx_local',
  'gemini_tts',
  'openai_tts',
  'fish_speech_local',
]);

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

export function isCloudTtsProvider(provider: OrdisTtsProvider): boolean {
  return provider === 'gemini_tts' || provider === 'openai_tts';
}

export type OrdisVoicePrefs = {
  sttEnabled: boolean;
  sttProvider: OrdisSttProvider;
  sttBaseUrl: string;
  sttModel: string;
  sttLang: OrdisSttLang;
  sttAutoSend: boolean;
  sttInputDeviceId: string;
  vadEnabled: boolean;
  vadSilenceMs: number;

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
  ttsCloudFallbackLocal?: boolean;
  ttsOutputDeviceId: string;
  duckGameAudio: boolean;
  muteOnVoiceChat: boolean;
  wakeWordEnabled?: boolean;
  bargeInEnabled?: boolean;
  fastReflexEnabled?: boolean;
};

export type OrdisOptionalVoiceEngineGuide = {
  id:
    | 'gemini_voice'
    | 'ordis_voice'
    | 'sherpa_onnx'
    | 'fish_speech'
    | 'whisper_cpp'
    | 'siliconflow_cloud';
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
    id: 'gemini_voice',
    kind: 'both',
    titleZh: 'Google Gemini 语音（3.8 TTS + 3.5 Transcribe）',
    titleEn: 'Google Gemini Voice (3.8 TTS + 3.5 Transcribe)',
    sizeBadge: '0 MB',
    summaryZh: '云端语音合成与转写，可复用 AI 设置中的 Google 密钥。',
    summaryEn: 'Cloud TTS and transcription; reuses your Google AI key.',
    downloadUrl: 'https://aistudio.google.com/docs/speech-generation',
    defaultBaseUrl: GEMINI_API_DEFAULT_BASE_URL,
    launchHintZh: '在上方 STT/TTS 下拉框中直接选择即可。',
    launchHintEn: 'Select directly in the STT/TTS dropdowns above.',
  },
  {
    id: 'ordis_voice',
    kind: 'tts',
    titleZh: 'Ordis 双态中枢语音服务（本地 NDJSON 流式 + 故障音 DSP）',
    titleEn: 'Ordis Dual-State Voice Sidecar (Local NDJSON Stream + Glitch DSP)',
    sizeBadge: 'Sidecar',
    summaryZh: '内置正常态与 <glitch> 故障态双通道合成、切换电流音效与低延迟 NDJSON 分块流式播放，支持在设置中一键启停。',
    summaryEn: 'Dual-state normal/glitch synthesis with transition zap SFX and low-latency NDJSON streaming; one-click start/stop from Settings.',
    downloadUrl: 'https://github.com/fishaudio/fish-speech/releases',
    defaultBaseUrl: 'http://127.0.0.1:8789',
    launchHintZh: '将 TTS 引擎切为「Ordis 本地双态语音服务」，点击上方「启动本地服务」或手动运行 ordis-voice serve --port 8789。',
    launchHintEn: 'Select "Ordis Dual-State Voice Sidecar", click "Start Sidecar" above, or run ordis-voice serve --port 8789.',
  },
  {
    id: 'sherpa_onnx',
    kind: 'both',
    titleZh: 'Sherpa-ONNX 离线语音包（Kokoro + SenseVoice）',
    titleEn: 'Sherpa-ONNX Offline Pack (Kokoro + SenseVoice)',
    sizeBadge: '170–329 MB',
    summaryZh: '本地 CPU 离线中英双语 TTS 与语音识别，无需显卡或密钥。',
    summaryEn: 'Offline CPU bilingual TTS and STT with no GPU or API key.',
    downloadUrl: 'https://github.com/k2-fsa/sherpa-onnx/releases',
    defaultBaseUrl: '',
    launchHintZh: '在上方「离线语音包」卡片中下载安装即可。',
    launchHintEn: 'Install directly from the Offline Voice Pack card above.',
  },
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
    sttProvider: 'browser',
    sttBaseUrl: 'http://127.0.0.1:8000/v1',
    sttModel: 'whisper-1',
    sttLang: 'auto',
    sttAutoSend: true,
    sttInputDeviceId: '',
    vadEnabled: true,
    vadSilenceMs: 1200,

    ttsEnabled: false,
    ttsProvider: 'windows_sapi',
    ttsBaseUrl: '',
    ttsModel: 'tts-1',
    ttsVoice: '',
    ttsRate: 1.06,
    ttsPitch: 1.04,
    ttsVolume: 0.85,
    ttsAutoReadReplies: true,
    ttsCephalonFilter: true,
    ttsCloudFallbackLocal: true,
    ttsOutputDeviceId: '',
    duckGameAudio: true,
    muteOnVoiceChat: true,
    wakeWordEnabled: false,
    bargeInEnabled: true,
    fastReflexEnabled: true,
  };
}

export function buildSttProviderSwitchPatch(
  nextProvider: OrdisSttProvider,
): Pick<OrdisVoicePrefs, 'sttProvider' | 'sttBaseUrl' | 'sttModel'> {
  if (nextProvider === 'sherpa_onnx_local') {
    return {
      sttProvider: 'sherpa_onnx_local',
      sttBaseUrl: '',
      sttModel: SHERPA_OFFLINE_STT_DEFAULT_MODEL,
    };
  }
  if (nextProvider === 'gemini_transcribe') {
    return {
      sttProvider: 'gemini_transcribe',
      sttBaseUrl: GEMINI_API_DEFAULT_BASE_URL,
      sttModel: GEMINI_STT_DEFAULT_MODEL,
    };
  }
  if (nextProvider === 'whisper_api') {
    return {
      sttProvider: 'whisper_api',
      sttBaseUrl: 'http://127.0.0.1:8000/v1',
      sttModel: 'whisper-1',
    };
  }
  return {
    sttProvider: 'browser',
    sttBaseUrl: 'http://127.0.0.1:8000/v1',
    sttModel: 'whisper-1',
  };
}

export function buildTtsProviderSwitchPatch(
  nextProvider: OrdisTtsProvider,
): Pick<OrdisVoicePrefs, 'ttsProvider' | 'ttsBaseUrl' | 'ttsModel' | 'ttsVoice'> {
  if (nextProvider === 'ordis_voice_local') {
    return {
      ttsProvider: 'ordis_voice_local',
      ttsBaseUrl: 'http://127.0.0.1:8789',
      ttsModel: 'cloned_enhance',
      ttsVoice: '',
    };
  }
  if (nextProvider === 'windows_sapi') {
    return {
      ttsProvider: 'windows_sapi',
      ttsBaseUrl: '',
      ttsModel: '',
      ttsVoice: '',
    };
  }
  if (nextProvider === 'sherpa_onnx_local') {
    return {
      ttsProvider: 'sherpa_onnx_local',
      ttsBaseUrl: '',
      ttsModel: SHERPA_OFFLINE_TTS_DEFAULT_MODEL,
      ttsVoice: '',
    };
  }
  if (nextProvider === 'gemini_tts') {
    return {
      ttsProvider: 'gemini_tts',
      ttsBaseUrl: GEMINI_API_DEFAULT_BASE_URL,
      ttsModel: GEMINI_TTS_DEFAULT_MODEL,
      ttsVoice: GEMINI_TTS_DEFAULT_VOICE,
    };
  }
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
      typeof rec.ttsProvider === 'string' && VALID_TTS_PROVIDERS.has(rec.ttsProvider);
    const migratedFromLegacyTts = !hasValidTtsProvider;
    const ttsProvider: OrdisTtsProvider = hasValidTtsProvider
      ? (rec.ttsProvider as OrdisTtsProvider)
      : base.ttsProvider;
    const rawTtsBaseUrl =
      typeof rec.ttsBaseUrl === 'string' && rec.ttsBaseUrl.trim()
        ? rec.ttsBaseUrl.trim().slice(0, 300)
        : '';
    const defaultBaseForProvider =
      ttsProvider === 'ordis_voice_local'
        ? 'http://127.0.0.1:8789'
        : ttsProvider === 'sherpa_onnx_local'
          ? ''
          : ttsProvider === 'gemini_tts'
            ? GEMINI_API_DEFAULT_BASE_URL
            : ttsProvider === 'openai_tts'
              ? 'https://api.siliconflow.cn/v1'
              : ttsProvider === 'windows_sapi'
                ? ''
                : 'http://127.0.0.1:8080';
    const defaultTtsModelForProvider =
      ttsProvider === 'gemini_tts'
        ? GEMINI_TTS_DEFAULT_MODEL
        : ttsProvider === 'sherpa_onnx_local'
          ? SHERPA_OFFLINE_TTS_DEFAULT_MODEL
          : ttsProvider === 'ordis_voice_local'
            ? 'cloned_enhance'
            : ttsProvider === 'windows_sapi' || ttsProvider === 'fish_speech_local'
              ? ''
              : base.ttsModel;
    const sttProvider: OrdisSttProvider =
      typeof rec.sttProvider === 'string' && VALID_STT_PROVIDERS.has(rec.sttProvider)
        ? (rec.sttProvider as OrdisSttProvider)
        : base.sttProvider;
    const defaultSttBase =
      sttProvider === 'sherpa_onnx_local'
        ? ''
        : sttProvider === 'gemini_transcribe'
          ? GEMINI_API_DEFAULT_BASE_URL
          : base.sttBaseUrl;
    const defaultSttModel =
      sttProvider === 'sherpa_onnx_local'
        ? SHERPA_OFFLINE_STT_DEFAULT_MODEL
        : sttProvider === 'gemini_transcribe'
          ? GEMINI_STT_DEFAULT_MODEL
          : base.sttModel;
    return {
      sttEnabled: typeof rec.sttEnabled === 'boolean' ? rec.sttEnabled : base.sttEnabled,
      sttProvider,
      sttBaseUrl:
        typeof rec.sttBaseUrl === 'string' && rec.sttBaseUrl.trim()
          ? rec.sttBaseUrl.trim().slice(0, 300)
          : defaultSttBase,
      sttModel:
        typeof rec.sttModel === 'string' && rec.sttModel.trim()
          ? rec.sttModel.trim().slice(0, 120)
          : defaultSttModel,
      sttLang:
        rec.sttLang === 'auto' || rec.sttLang === 'zh-CN' || rec.sttLang === 'en-US'
          ? rec.sttLang
          : base.sttLang,
      sttAutoSend: typeof rec.sttAutoSend === 'boolean' ? rec.sttAutoSend : base.sttAutoSend,
      sttInputDeviceId:
        typeof rec.sttInputDeviceId === 'string'
          ? rec.sttInputDeviceId.trim().slice(0, 200)
          : base.sttInputDeviceId,
      vadEnabled: typeof rec.vadEnabled === 'boolean' ? rec.vadEnabled : base.vadEnabled,
      vadSilenceMs:
        typeof rec.vadSilenceMs === 'number' && Number.isFinite(rec.vadSilenceMs)
          ? Math.round(clamp(rec.vadSilenceMs, 400, 4000))
          : base.vadSilenceMs,

      ttsEnabled: typeof rec.ttsEnabled === 'boolean' ? rec.ttsEnabled : base.ttsEnabled,
      ttsProvider,
      ttsBaseUrl: rawTtsBaseUrl || defaultBaseForProvider,
      ttsModel:
        typeof rec.ttsModel === 'string' && rec.ttsModel.trim()
          ? rec.ttsModel.trim().slice(0, 120)
          : defaultTtsModelForProvider,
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
      ttsCloudFallbackLocal:
        typeof rec.ttsCloudFallbackLocal === 'boolean'
          ? rec.ttsCloudFallbackLocal
          : base.ttsCloudFallbackLocal,
      ttsOutputDeviceId:
        typeof rec.ttsOutputDeviceId === 'string'
          ? rec.ttsOutputDeviceId.trim().slice(0, 200)
          : base.ttsOutputDeviceId,
      duckGameAudio:
        typeof rec.duckGameAudio === 'boolean' ? rec.duckGameAudio : base.duckGameAudio,
      muteOnVoiceChat:
        typeof rec.muteOnVoiceChat === 'boolean' ? rec.muteOnVoiceChat : base.muteOnVoiceChat,
      wakeWordEnabled:
        typeof rec.wakeWordEnabled === 'boolean' ? rec.wakeWordEnabled : base.wakeWordEnabled,
      bargeInEnabled:
        typeof rec.bargeInEnabled === 'boolean' ? rec.bargeInEnabled : base.bargeInEnabled,
      fastReflexEnabled:
        typeof rec.fastReflexEnabled === 'boolean' ? rec.fastReflexEnabled : base.fastReflexEnabled,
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

const STRAY_DIRECTOR_CLOSE_TAG_RE = /\[\/(?:em|ordis)\]/gi;
const BRACKETED_GLITCH_ASIDE_RE = /(?:【([^】]{2,48})】|\[([A-Z][A-Z0-9\s!?.,'"-]{2,48})\])/g;

/**
 * Cleans markdown, director control prefixes, code fences, and raw URLs so TTS sounds natural.
 * When `maxChars` is omitted (or <= 0), preserves full text without 420-char hard truncation so
 * streaming sentence chunkers can speak arbitrarily long replies cleanly.
 */
export function prepareTextForOrdisSpeech(raw: string, maxChars?: number): string {
  if (!raw || !raw.trim()) return '';
  let text = extractOrdisDirectorTags(raw).cleanText;
  text = text.replace(STRAY_DIRECTOR_CLOSE_TAG_RE, ' ');
  text = text.replace(/<\/?glitch\b[^>]*>/gi, ' ');
  text = text.replace(/```[\s\S]*?```/g, ' ');
  text = text.replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/gm, ' ');
  text = text.replace(/\|/g, '，');
  text = text.replace(/\[([^\]]+)\]\((?:https?:\/\/|file:\/\/)[^)]+\)/g, '$1');
  text = text.replace(BRACKETED_GLITCH_ASIDE_RE, (_m, zhInner?: string, enInner?: string) => {
    const inner = (zhInner ?? enInner ?? '').trim();
    return inner ? ` ${inner} ` : ' ';
  });
  text = text.replace(/https?:\/\/\S+/g, '');
  text = text.replace(/[`*_~#>]+/g, ' ');
  text = text.replace(/\s+/g, ' ').trim();

  if (typeof maxChars !== 'number' || !Number.isFinite(maxChars) || maxChars <= 0) {
    return text;
  }
  const limit = Math.floor(maxChars);
  if (text.length <= limit) return text;
  // Cut cleanly at the nearest sentence boundary before limit when possible.
  const slice = text.slice(0, limit);
  const lastPunct = Math.max(
    slice.lastIndexOf('。'),
    slice.lastIndexOf('！'),
    slice.lastIndexOf('？'),
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? '),
  );
  if (lastPunct >= Math.floor(limit * 0.55)) {
    return slice.slice(0, lastPunct + 1).trim();
  }
  return slice.trim() + '…';
}

export type OrdisVoiceProsody = {
  speed: number;
  pitch: number;
  glitchIntensity: number;
  cephalonWet: number;
  preset: 'cloned_enhance' | 'raw_sculpt';
};

export type CompanionVoiceDspPreset = {
  appearance: OrdisAppearance;
  highpassHz: number;
  presenceHz: number;
  presenceQ: number;
  presenceGainDb: number;
  lowpassHz: number;
  dryGain: number;
  wetGain: number;
  metallicDelaySec: number;
  metallicFeedback: number;
  ringModHz: number;
  ringModDepth: number;
  glitchDistortionDrive: number;
  pitchScale: number;
  rateScale: number;
};

const VOICE_DSP_PRESETS: Readonly<Record<OrdisAppearance, CompanionVoiceDspPreset>> = {
  sentinel: {
    appearance: 'sentinel',
    highpassHz: 235,
    presenceHz: 2100,
    presenceQ: 1.45,
    presenceGainDb: 3.6,
    lowpassHz: 5300,
    dryGain: 0.84,
    wetGain: 0.16,
    metallicDelaySec: 0.0135,
    metallicFeedback: 0.16,
    ringModHz: 68,
    ringModDepth: 0.032,
    glitchDistortionDrive: 1.3,
    pitchScale: 1.0,
    rateScale: 1.0,
  },
  daklo: {
    appearance: 'daklo',
    highpassHz: 165,
    presenceHz: 1450,
    presenceQ: 1.05,
    presenceGainDb: 2.2,
    lowpassHz: 4400,
    dryGain: 0.9,
    wetGain: 0.09,
    metallicDelaySec: 0.0175,
    metallicFeedback: 0.09,
    ringModHz: 44,
    ringModDepth: 0.012,
    glitchDistortionDrive: 0.45,
    pitchScale: 0.88,
    rateScale: 0.93,
  },
  cephalon: {
    appearance: 'cephalon',
    highpassHz: 310,
    presenceHz: 2550,
    presenceQ: 2.2,
    presenceGainDb: 4.8,
    lowpassHz: 6200,
    dryGain: 0.78,
    wetGain: 0.23,
    metallicDelaySec: 0.0105,
    metallicFeedback: 0.22,
    ringModHz: 92,
    ringModDepth: 0.044,
    glitchDistortionDrive: 1.55,
    pitchScale: 1.08,
    rateScale: 1.04,
  },
  dafeiyu: {
    appearance: 'dafeiyu',
    highpassHz: 260,
    presenceHz: 2800,
    presenceQ: 0.9,
    presenceGainDb: 1.8,
    lowpassHz: 7800,
    dryGain: 0.96,
    wetGain: 0.04,
    metallicDelaySec: 0.015,
    metallicFeedback: 0.04,
    ringModHz: 0,
    ringModDepth: 0,
    glitchDistortionDrive: 0.15,
    pitchScale: 1.18,
    rateScale: 1.04,
  },
};

export function resolveCompanionVoiceDspPreset(
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
): CompanionVoiceDspPreset {
  const effective = parseCompanionAppearance(appearance);
  return { ...VOICE_DSP_PRESETS[effective] };
}

export type OrdisVoiceMarkupResult = {
  markup: string;
  plainText: string;
  hasGlitch: boolean;
  effectiveMood: OrdisMood;
  prosody: OrdisVoiceProsody;
};

function cleanSpeechMarkdownPreservingGlitch(raw: string): string {
  if (!raw || !raw.trim()) return '';
  let text = raw.replace(STRAY_DIRECTOR_CLOSE_TAG_RE, ' ');
  text = text.replace(/```[\s\S]*?```/g, ' ');
  text = text.replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/gm, ' ');
  text = text.replace(/\|/g, '，');
  text = text.replace(/\[([^\]]+)\]\((?:https?:\/\/|file:\/\/)[^)]+\)/g, '$1');
  text = text.replace(/https?:\/\/\S+/g, '');
  // Preserve <glitch ...> and </glitch> tags while stripping markdown markers.
  const preserved: string[] = [];
  text = text.replace(/<\/?glitch(?:\s+intensity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?\s*>/gi, m => {
    const idx = preserved.push(m) - 1;
    return `\u0000GLITCH${idx}\u0000`;
  });
  text = text.replace(/[`*_~#>]+/g, ' ');
  text = text.replace(/\u0000GLITCH(\d+)\u0000/g, (_m, idxStr: string) => {
    const idx = Number(idxStr);
    return preserved[idx] ?? '';
  });
  return text.replace(/\s+/g, ' ').trim();
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function resolveOrdisMoodProsody(
  mood: OrdisMood = 'idle',
  appearance?: OrdisAppearance,
): OrdisVoiceProsody {
  let base: OrdisVoiceProsody;
  switch (mood) {
    case 'glitch':
      base = {
        speed: 1.08,
        pitch: 0.92,
        glitchIntensity: 1.35,
        cephalonWet: 0.28,
        preset: 'raw_sculpt',
      };
      break;
    case 'happy':
      base = {
        speed: 1.12,
        pitch: 1.08,
        glitchIntensity: 0,
        cephalonWet: 0.16,
        preset: 'cloned_enhance',
      };
      break;
    case 'smug':
      base = {
        speed: 1.04,
        pitch: 1.02,
        glitchIntensity: 0.25,
        cephalonWet: 0.18,
        preset: 'cloned_enhance',
      };
      break;
    case 'comfort':
      base = {
        speed: 0.94,
        pitch: 0.98,
        glitchIntensity: 0,
        cephalonWet: 0.12,
        preset: 'cloned_enhance',
      };
      break;
    case 'curious':
      base = {
        speed: 1.06,
        pitch: 1.06,
        glitchIntensity: 0,
        cephalonWet: 0.16,
        preset: 'cloned_enhance',
      };
      break;
    default:
      base = {
        speed: 1.0,
        pitch: 1.0,
        glitchIntensity: 0,
        cephalonWet: 0.16,
        preset: 'cloned_enhance',
      };
      break;
  }

  const effective = appearance !== undefined ? parseCompanionAppearance(appearance) : 'sentinel';
  if (effective === 'sentinel') return base;

  const dsp = VOICE_DSP_PRESETS[effective];
  if (effective === 'daklo') {
    return {
      speed: round2(clamp(base.speed * dsp.rateScale, 0.72, 1.35)),
      pitch: round2(clamp(base.pitch * dsp.pitchScale, 0.72, 1.35)),
      glitchIntensity: mood === 'glitch' ? 0.35 : round2(base.glitchIntensity * 0.4),
      cephalonWet: round2(clamp(base.cephalonWet * 0.58, 0.06, 0.22)),
      preset: 'cloned_enhance',
    };
  }
  if (effective === 'dafeiyu') {
    return {
      speed: round2(clamp(base.speed * dsp.rateScale, 0.8, 1.38)),
      pitch: round2(clamp(base.pitch * dsp.pitchScale, 0.85, 1.38)),
      glitchIntensity: mood === 'glitch' ? 0.12 : 0,
      cephalonWet: round2(clamp(base.cephalonWet * 0.25, 0.02, 0.08)),
      preset: 'cloned_enhance',
    };
  }

  return {
    speed: round2(clamp(base.speed * dsp.rateScale, 0.75, 1.45)),
    pitch: round2(clamp(base.pitch * dsp.pitchScale, 0.75, 1.45)),
    glitchIntensity:
      mood === 'glitch'
        ? 1.55
        : mood === 'smug'
          ? 0.38
          : base.glitchIntensity,
    cephalonWet: round2(clamp(base.cephalonWet * 1.35, 0.14, 0.42)),
    preset: base.preset,
  };
}

const INLINE_TAG_SPLIT_RE = /(\[\/(?:em|ordis)\]|\[(?:em|ordis):[^\]]{1,220}\])/gi;
const GLITCH_CLAUSE_BOUNDARY_RE = /^([\s\S]*?(?:[。！？；!?;]+|\.(?:\s|$)))([\s\S]*)$/;
const GLITCH_TAG_SPLIT_RE = /(<glitch(?:\s+[^>]*)?>[\s\S]*?<\/glitch>)/gi;

function wrapBracketedGlitchAsides(
  text: string,
  intensity = 1.3,
): { text: string; wrapped: boolean } {
  let wrapped = false;
  const intensityStr = intensity.toFixed(2);
  const replaced = text.replace(
    BRACKETED_GLITCH_ASIDE_RE,
    (_m, zhInner?: string, enInner?: string) => {
      const inner = (zhInner ?? enInner ?? '').trim();
      if (!inner) return ' ';
      wrapped = true;
      return ` <glitch intensity="${intensityStr}">${inner}</glitch> `;
    },
  );
  return { text: replaced.replace(/\s+/g, ' ').trim(), wrapped };
}

/**
 * Bridges TennoLedger `[em:...]` / `[ordis:...]` director tags, bracketed glitch asides, and Ordis moods
 * into `services/ordis-voice` `<glitch intensity="...">...</glitch>` markup + prosody parameters.
 */
export function convertOrdisTagsToVoiceMarkup(
  rawText: string,
  mood: OrdisMood = 'idle',
  appearance?: OrdisAppearance,
): OrdisVoiceMarkupResult {
  const extracted = extractOrdisDirectorTags(rawText);
  const firstStepMood = extracted.cue?.steps[0]?.mood;
  const hasGlitchStep = Boolean(
    extracted.cue?.steps.some(step => step.mood === 'glitch' || step.action === 'idle_glitch'),
  );
  const effectiveMood: OrdisMood = hasGlitchStep
    ? 'glitch'
    : (firstStepMood ?? mood);
  const prosody = resolveOrdisMoodProsody(effectiveMood, appearance);

  const plainText = prepareTextForOrdisSpeech(rawText);
  if (!plainText) {
    return {
      markup: '',
      plainText: '',
      hasGlitch: false,
      effectiveMood,
      prosody,
    };
  }

  // If explicit <glitch> markup already exists, clean surrounding markdown and preserve it.
  if (/<glitch\b/i.test(rawText)) {
    const withoutDirector = rawText.replace(INLINE_TAG_SPLIT_RE, '');
    const cleaned = cleanSpeechMarkdownPreservingGlitch(withoutDirector);
    return {
      markup: cleaned,
      plainText,
      hasGlitch: true,
      effectiveMood: effectiveMood === 'idle' ? 'glitch' : effectiveMood,
      prosody:
        effectiveMood === 'idle' ? resolveOrdisMoodProsody('glitch', appearance) : prosody,
    };
  }

  // Walk inline [em:...] / [ordis:...] / [/em] / [/ordis] tags so inline glitch tags wrap their clause.
  const tokens = rawText.split(INLINE_TAG_SPLIT_RE);
  let activeGlitchIntensity = 0;
  let sawGlitchMarkup = false;
  const outParts: string[] = [];

  for (const token of tokens) {
    if (!token) continue;
    if (/^\[\/(?:em|ordis)\]$/i.test(token)) {
      activeGlitchIntensity = 0;
      continue;
    }
    if (/^\[(?:em|ordis):/i.test(token)) {
      const lower = token.toLowerCase();
      if (
        lower === '[em:glitch]' ||
        /\bmood\s*=\s*glitch\b/.test(lower) ||
        /\bact(?:ion)?\s*=\s*(?:idle_?glitch|glitch)\b/.test(lower)
      ) {
        activeGlitchIntensity = 1.3;
      } else {
        activeGlitchIntensity = 0;
      }
      continue;
    }

    const cleanedSeg = cleanSpeechMarkdownPreservingGlitch(token);
    if (!cleanedSeg) continue;

    if (activeGlitchIntensity > 0) {
      const intensityStr = activeGlitchIntensity.toFixed(2);
      const unwrappedSeg = cleanedSeg.replace(
        BRACKETED_GLITCH_ASIDE_RE,
        (_m, zhInner?: string, enInner?: string) => (zhInner ?? enInner ?? '').trim(),
      );
      const match = GLITCH_CLAUSE_BOUNDARY_RE.exec(unwrappedSeg);
      if (match && match[1].trim()) {
        outParts.push(`<glitch intensity="${intensityStr}">${match[1].trim()}</glitch>`);
        if (match[2].trim()) {
          const tail = wrapBracketedGlitchAsides(match[2].trim(), 1.3);
          if (tail.wrapped) sawGlitchMarkup = true;
          outParts.push(tail.text);
        }
      } else {
        outParts.push(`<glitch intensity="${intensityStr}">${unwrappedSeg}</glitch>`);
      }
      sawGlitchMarkup = true;
      activeGlitchIntensity = 0;
    } else {
      const wrapped = wrapBracketedGlitchAsides(cleanedSeg, 1.3);
      if (wrapped.wrapped) sawGlitchMarkup = true;
      if (wrapped.text) outParts.push(wrapped.text);
    }
  }

  let markup = outParts.join(' ').replace(/\s+/g, ' ').trim();
  if (!sawGlitchMarkup && mood === 'glitch' && markup) {
    markup = `<glitch intensity="${prosody.glitchIntensity.toFixed(2)}">${markup}</glitch>`;
    sawGlitchMarkup = true;
  }

  return {
    markup,
    plainText,
    hasGlitch: sawGlitchMarkup,
    effectiveMood,
    prosody,
  };
}

export type OrdisGlitchSpeechSegment = {
  text: string;
  glitch: boolean;
  mood: OrdisMood;
};

/**
 * Splits a sentence into ordered normal vs glitch speech segments so any TTS backend can
 * synthesize and play intra-sentence Cephalon glitch transitions cleanly.
 */
export function splitGlitchSpeechSegments(
  rawText: string,
  mood: OrdisMood = 'idle',
  appearance?: OrdisAppearance,
): OrdisGlitchSpeechSegment[] {
  const converted = convertOrdisTagsToVoiceMarkup(rawText, mood, appearance);
  if (!converted.markup) return [];

  const extracted = extractOrdisDirectorTags(rawText);
  const firstStepMood = extracted.cue?.steps[0]?.mood;
  const normalMood: OrdisMood =
    firstStepMood && firstStepMood !== 'glitch'
      ? firstStepMood
      : mood !== 'glitch'
        ? mood
        : 'idle';

  const parts = converted.markup.split(GLITCH_TAG_SPLIT_RE);
  const segments: OrdisGlitchSpeechSegment[] = [];

  for (const part of parts) {
    if (!part) continue;
    const glitchMatch = /^<glitch(?:\s+[^>]*)?>([\s\S]*?)<\/glitch>$/i.exec(part);
    const isGlitch = Boolean(glitchMatch);
    const text = (glitchMatch ? glitchMatch[1] : part)
      .replace(/<\/?glitch\b[^>]*>/gi, ' ')
      .replace(STRAY_DIRECTOR_CLOSE_TAG_RE, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) continue;
    const prev = segments[segments.length - 1];
    if (prev && prev.glitch === isGlitch) {
      prev.text = `${prev.text} ${text}`.replace(/\s+/g, ' ').trim();
    } else {
      segments.push({
        text,
        glitch: isGlitch,
        mood: isGlitch ? 'glitch' : normalMood,
      });
    }
  }

  return segments;
}

export const DEFAULT_ORDIS_WAKE_PHRASES: readonly string[] = [
  'hey ordis',
  'ok ordis',
  'hi ordis',
  '你好奥迪斯',
  '嗨奥迪斯',
  '嘿奥迪斯',
  '呼叫奥迪斯',
];

export const DAKLO_WAKE_PHRASES: readonly string[] = [
  'hey daklo',
  'ok daklo',
  'hi daklo',
  '你好达克洛',
  '嗨达克洛',
  '嘿达克洛',
  '呼叫达克洛',
  ...DEFAULT_ORDIS_WAKE_PHRASES,
];

export const DAFEIYU_WAKE_PHRASES: readonly string[] = [
  'hey dafeiyu',
  'ok dafeiyu',
  'hi dafeiyu',
  '你好大肥鱼',
  '嗨大肥鱼',
  '嘿大肥鱼',
  '呼叫大肥鱼',
  '大肥鱼',
  ...DEFAULT_ORDIS_WAKE_PHRASES,
];

export function resolveCompanionWakePhrases(
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
): readonly string[] {
  const effective = parseCompanionAppearance(appearance);
  if (effective === 'daklo') return DAKLO_WAKE_PHRASES;
  if (effective === 'dafeiyu') return DAFEIYU_WAKE_PHRASES;
  return DEFAULT_ORDIS_WAKE_PHRASES;
}

function escapeRegexLiteral(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildCjkWakePatternBody(phrase: string): string {
  for (const prefix of ['你好', '呼叫', '嗨', '嘿']) {
    if (phrase.startsWith(prefix) && phrase.length > prefix.length) {
      return `${escapeRegexLiteral(prefix)}[\\s,，、]*${escapeRegexLiteral(phrase.slice(prefix.length))}`;
    }
  }
  return escapeRegexLiteral(phrase);
}

/**
 * Checks whether a spoken transcript starts with a recognized Ordis wake phrase
 * and strips the wake prefix to return the trailing command.
 */
export function matchesOrdisWakePhrase(
  transcript: string,
  phrases: readonly string[] = DEFAULT_ORDIS_WAKE_PHRASES,
): { matched: boolean; strippedPrompt: string } {
  const cleaned = transcript.replace(/^[\s,，.。!！?？:：;；~—-]+/, '').trim();
  if (!cleaned) return { matched: false, strippedPrompt: '' };

  const ordered = [...phrases]
    .map(p => p.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  for (const phrase of ordered) {
    const isAscii = /^[a-z0-9\s'-]+$/i.test(phrase);
    if (isAscii) {
      const words = phrase.split(/\s+/).filter(Boolean).map(escapeRegexLiteral);
      const pattern = new RegExp(
        `^${words.join('[\\s,，]+')}(?=$|[\\s,，.。!！?？:：;；~—-])([\\s\\S]*)$`,
        'i',
      );
      const match = pattern.exec(cleaned);
      if (match) {
        const rest = (match[1] ?? '').replace(/^[\s,，.。!！?？:：;；~—-]+/, '').trim();
        return { matched: true, strippedPrompt: rest };
      }
    } else {
      const body = buildCjkWakePatternBody(phrase);
      const pattern = new RegExp(`^${body}(?=$|[\\s,，.。!！?？:：;；~—-]|[^\\s])([\\s\\S]*)$`, 'i');
      const match = pattern.exec(cleaned);
      if (match) {
        const rest = (match[1] ?? '').replace(/^[\s,，.。!！?？:：;；~—-]+/, '').trim();
        return { matched: true, strippedPrompt: rest };
      }
    }
  }

  if (
    phrases === DEFAULT_ORDIS_WAKE_PHRASES ||
    phrases === DAKLO_WAKE_PHRASES ||
    phrases === DAFEIYU_WAKE_PHRASES
  ) {
    const vocative =
      phrases === DAKLO_WAKE_PHRASES
        ? /^(?:daklo|达克洛|ordis|奥迪斯)\s*[,，!！:：]+\s*(\S[\s\S]*)$/i.exec(cleaned)
        : phrases === DAFEIYU_WAKE_PHRASES
          ? /^(?:dafeiyu|大肥鱼|ordis|奥迪斯)\s*[,，!！:：]+\s*(\S[\s\S]*)$/i.exec(cleaned)
          : /^(?:ordis|奥迪斯)\s*[,，!！:：]+\s*(\S[\s\S]*)$/i.exec(cleaned);
    if (vocative) {
      const rest = (vocative[1] ?? '').replace(/^[\s,，.。!！?？:：;；~—-]+/, '').trim();
      if (rest) {
        return { matched: true, strippedPrompt: rest };
      }
    }
  }

  return { matched: false, strippedPrompt: '' };
}

const WARFRAME_STT_HOTWORDS_ZH =
  'Warframe 星际战甲 Ordis 奥迪斯 Tenno 指挥官 Prime 遗物 Relic Lith Meso Neo Axi Requiem 裂罅 Riven 紫卡 赋能 Arcane 赤毒 Kuva 信条 Tenet 灵化 Incarnon 钢铁之路 Steel Path 仲裁 Arbitration 虚空裂缝 Fissure 杜卡德 Ducats 白金 Platinum 内融核心 Endo Forma 极化 Orokin Grineer Corpus Infested Sentient 扎里曼 Zariman 1999 Höllvania Coda。';

const WARFRAME_STT_HOTWORDS_EN =
  'Warframe, Ordis, Tenno, Operator, Prime, Relic, Lith, Meso, Neo, Axi, Requiem, Riven, Arcane, Kuva, Tenet, Incarnon, Steel Path, Arbitration, Void Fissure, Ducats, Platinum, Endo, Forma, Orokin, Grineer, Corpus, Infested, Sentient, Zariman, 1999, Hollvania, Technocyte Coda.';

export const WARFRAME_STT_CUSTOM_VOCABULARY: readonly string[] = [
  'Warframe',
  '星际战甲',
  'Ordis',
  '奥迪斯',
  'Tenno',
  '指挥官',
  'Prime',
  '遗物',
  'Relic',
  'Lith',
  'Meso',
  'Neo',
  'Axi',
  'Requiem',
  '裂罅',
  'Riven',
  '紫卡',
  '赋能',
  'Arcane',
  '赤毒',
  'Kuva',
  '信条',
  'Tenet',
  '灵化',
  'Incarnon',
  '钢铁之路',
  'Steel Path',
  '仲裁',
  'Arbitration',
  '虚空裂缝',
  'Void Fissure',
  '杜卡德',
  'Ducats',
  '白金',
  'Platinum',
  '内融核心',
  'Endo',
  'Forma',
  '极化',
  'Orokin',
  'Grineer',
  'Corpus',
  'Infested',
  'Sentient',
  '扎里曼',
  'Zariman',
  'Höllvania',
  'Coda',
  '阿耶',
  'Aya',
  'Baro',
  '源力石',
  'Archon Shard',
];

/**
 * Builds a concise Warframe domain glossary prompt for Whisper / SenseVoice STT hotword biasing.
 */
export function buildWarframeSttPrompt(lang: 'zh' | 'en' | 'auto' = 'auto'): string {
  if (lang === 'en') return WARFRAME_STT_HOTWORDS_EN;
  return WARFRAME_STT_HOTWORDS_ZH;
}

export type StreamingSentenceSplitResult = {
  sentences: string[];
  remainder: string;
};

/**
 * Pure incremental CN/EN sentence/clause splitter for streaming LLM -> TTS pipelines.
 * Splits cleanly at `。！？.!?\n；;` without breaking decimals (`1.5`, `v2.4`) and packs short
 * fragments while keeping long run-ons bounded by `maxChunkChars`.
 */
export function splitStreamingSentences(
  buffer: string,
  flush: boolean,
  options?: { minChunkChars?: number; maxChunkChars?: number },
): StreamingSentenceSplitResult {
  const minChunkChars = Math.max(1, Math.floor(options?.minChunkChars ?? 8));
  const maxChunkChars = Math.max(minChunkChars + 4, Math.floor(options?.maxChunkChars ?? 140));
  if (!buffer) return { sentences: [], remainder: '' };

  const sentences: string[] = [];
  let start = 0;

  const isBoundaryAt = (text: string, idx: number): boolean => {
    const ch = text[idx];
    if (ch === '\n' || ch === '。' || ch === '！' || ch === '？' || ch === '；') {
      return true;
    }
    if (ch === '!' || ch === '?' || ch === ';') {
      return true;
    }
    if (ch === '.') {
      const prev = idx > 0 ? text[idx - 1] : '';
      const next = idx + 1 < text.length ? text[idx + 1] : '';
      // Do not split decimal numbers (e.g. 1.5), ellipsis mid-run, or domain/file extensions.
      if (/\d/.test(prev) && /\d/.test(next)) return false;
      if (next === '.') return false;
      if (next === '' && !flush) return false;
      if (next === '' || /\s/.test(next) || /[\u4e00-\u9fff"”'’)\]）】》]/.test(next)) {
        return true;
      }
    }
    return false;
  };

  const emitChunk = (rawPiece: string) => {
    const cleaned = rawPiece.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    if (cleaned.length <= maxChunkChars) {
      sentences.push(cleaned);
      return;
    }
    // Sub-split overly long run-ons along clause commas or spaces.
    let rest = cleaned;
    while (rest.length > maxChunkChars) {
      const windowSlice = rest.slice(0, maxChunkChars);
      let cut = Math.max(
        windowSlice.lastIndexOf('，'),
        windowSlice.lastIndexOf(','),
        windowSlice.lastIndexOf('、'),
        windowSlice.lastIndexOf(' '),
      );
      if (cut < Math.floor(maxChunkChars * 0.45)) {
        cut = maxChunkChars - 1;
      }
      const head = rest.slice(0, cut + 1).trim();
      if (head) sentences.push(head);
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) sentences.push(rest);
  };

  let i = 0;
  while (i < buffer.length) {
    if (isBoundaryAt(buffer, i)) {
      // Include trailing closing quotes / brackets / repeated punctuation.
      let end = i + 1;
      while (end < buffer.length && /[。！？!?…\."”'’)\]）】》]/.test(buffer[end])) {
        end += 1;
      }
      const candidate = buffer.slice(start, end);
      const trimmed = candidate.trim();
      const strongEnd = /[。！？!?\n]/.test(buffer[i]);
      if (trimmed.length >= minChunkChars || strongEnd || flush) {
        emitChunk(trimmed);
        start = end;
      }
      i = end;
      continue;
    }

    // If a single run-on exceeds maxChunkChars without sentence punctuation, split at clause comma.
    if (i - start >= maxChunkChars) {
      const slice = buffer.slice(start, i + 1);
      const cut = Math.max(
        slice.lastIndexOf('，'),
        slice.lastIndexOf(','),
        slice.lastIndexOf('、'),
        slice.lastIndexOf(' '),
      );
      if (cut >= Math.floor(maxChunkChars * 0.45)) {
        emitChunk(slice.slice(0, cut + 1));
        start = start + cut + 1;
      }
    }
    i += 1;
  }

  let remainder = buffer.slice(start);
  if (flush) {
    const tail = remainder.trim();
    if (tail) emitChunk(tail);
    remainder = '';
  }

  return { sentences, remainder };
}

export type SimpleLruCache<K, V> = {
  get: (key: K) => V | undefined;
  set: (key: K, value: V) => void;
  has: (key: K) => boolean;
  delete: (key: K) => boolean;
  clear: () => void;
  readonly size: number;
  readonly hits: number;
  readonly misses: number;
};

/** Pure in-memory LRU cache backed by ES Map insertion order (default 48 entries). */
export function createLruCache<K, V>(maxEntries = 48): SimpleLruCache<K, V> {
  const cap = Math.max(1, Math.floor(maxEntries));
  const map = new Map<K, V>();
  let hits = 0;
  let misses = 0;

  return {
    get(key: K): V | undefined {
      if (!map.has(key)) {
        misses += 1;
        return undefined;
      }
      const val = map.get(key) as V;
      map.delete(key);
      map.set(key, val);
      hits += 1;
      return val;
    },
    set(key: K, value: V): void {
      if (map.has(key)) {
        map.delete(key);
      }
      map.set(key, value);
      while (map.size > cap) {
        const oldest = map.keys().next();
        if (oldest.done) break;
        map.delete(oldest.value);
      }
    },
    has(key: K): boolean {
      return map.has(key);
    },
    delete(key: K): boolean {
      return map.delete(key);
    },
    clear(): void {
      map.clear();
      hits = 0;
      misses = 0;
    },
    get size(): number {
      return map.size;
    },
    get hits(): number {
      return hits;
    },
    get misses(): number {
      return misses;
    },
  };
}

export function isOfficialGoogleGeminiHost(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl.trim()).hostname.replace(/\.+$/, '').toLowerCase();
    return (
      host === 'generativelanguage.googleapis.com' ||
      host.endsWith('.generativelanguage.googleapis.com')
    );
  } catch {
    return false;
  }
}

export function resolveGeminiVoiceKeyProfile(
  baseUrl: string,
  savedProfiles: readonly string[],
  dedicatedProfile: typeof ORDIS_VOICE_TTS_KEY_PROFILE | typeof ORDIS_VOICE_STT_KEY_PROFILE,
): string | null {
  if (savedProfiles.includes(dedicatedProfile)) {
    return dedicatedProfile;
  }
  if (
    savedProfiles.includes(ORDIS_VOICE_GOOGLE_KEY_PROFILE) &&
    isOfficialGoogleGeminiHost(baseUrl)
  ) {
    return ORDIS_VOICE_GOOGLE_KEY_PROFILE;
  }
  return null;
}

export function buildGeminiInteractionsUrl(baseUrl: string): string {
  const clean = (baseUrl.trim() || GEMINI_API_DEFAULT_BASE_URL).replace(/\/+$/, '');
  if (/\/interactions$/i.test(clean)) return clean;
  if (/\/v1(?:beta)?$/i.test(clean)) return `${clean}/interactions`;
  return `${clean}/v1beta/interactions`;
}

export function buildGeminiModelsProbeUrl(baseUrl: string): string {
  const clean = (baseUrl.trim() || GEMINI_API_DEFAULT_BASE_URL)
    .replace(/\/+$/, '')
    .replace(/\/interactions$/i, '');
  if (/\/models$/i.test(clean)) return clean;
  if (/\/v1(?:beta)?$/i.test(clean)) return `${clean}/models`;
  return `${clean}/v1beta/models`;
}

export function resolveGeminiSpeechStyle(
  mood: OrdisMood = 'idle',
  glitchVoice = false,
  rate = 1,
): string {
  const paceHint =
    rate >= 1.25
      ? ', brisk pace'
      : rate <= 0.85
        ? ', measured unhurried pace'
        : '';
  if (glitchVoice || mood === 'glitch') {
    return `erratic, sharp, clipped high-energy AI burst with sudden vocal intensity${paceHint}`;
  }
  if (mood === 'ready') {
    return `crisp, focused and eager tactical spacecraft AI${paceHint}`;
  }
  if (mood === 'smug') {
    return `playful, proud and slightly witty spacecraft AI companion${paceHint}`;
  }
  if (mood === 'comfort') {
    return `gentle, warm, reassuring and calm AI companion${paceHint}`;
  }
  if (mood === 'happy') {
    return `warm, upbeat and enthusiastic spacecraft AI companion${paceHint}`;
  }
  if (mood === 'curious' || mood === 'thinking') {
    return `attentive, inquisitive and analytical AI assistant${paceHint}`;
  }
  return `polite, articulate and helpful spacecraft AI companion${paceHint}`;
}

export function buildSttEndpointUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (!clean) return 'http://127.0.0.1:8000/v1/audio/transcriptions';
  if (/\/audio\/transcriptions$/i.test(clean)) return clean;
  if (/\/v1$/i.test(clean)) return `${clean}/audio/transcriptions`;
  return `${clean}/v1/audio/transcriptions`;
}

export type TtsRequestTransport =
  | 'http_audio'
  | 'http_ndjson'
  | 'http_gemini_json'
  | 'tauri_sapi'
  | 'tauri_sherpa';

export function isManagedOfflineSherpaTts(prefs: Pick<OrdisVoicePrefs, 'ttsProvider' | 'ttsBaseUrl'>): boolean {
  if (prefs.ttsProvider !== 'sherpa_onnx_local') return false;
  const trimmed = prefs.ttsBaseUrl.trim().toLowerCase();
  return !trimmed || trimmed === 'local://sherpa-onnx';
}

export function buildTtsRequestSpec(
  prefs: OrdisVoicePrefs,
  text: string,
  hasSavedKey: boolean,
  options?: {
    stream?: boolean;
    bearerToken?: string;
    presetOverride?: string;
    keyProfileId?: string;
    mood?: OrdisMood;
    glitchVoice?: boolean;
  },
): {
  ok: true;
  transport: TtsRequestTransport;
  url: string;
  headers: Record<string, string>;
  body: string;
} | {
  ok: false;
  errorZh: string;
  errorEn: string;
} {
  if (prefs.ttsProvider === 'windows_sapi') {
    return {
      ok: true,
      transport: 'tauri_sapi',
      url: '',
      headers: {},
      body: JSON.stringify({
        text,
        rate: clamp(prefs.ttsRate, 0.6, 1.6),
      }),
    };
  }

  if (isManagedOfflineSherpaTts(prefs)) {
    return {
      ok: true,
      transport: 'tauri_sherpa',
      url: '',
      headers: {},
      body: JSON.stringify({
        text,
        voice: prefs.ttsVoice.trim(),
        rate: clamp(prefs.ttsRate, 0.6, 1.6),
      }),
    };
  }

  const cleanBase = prefs.ttsBaseUrl.trim().replace(/\/+$/, '');
  const urlCheck = validateAssistantBaseUrl(cleanBase);
  if (!urlCheck.ok) {
    return { ok: false, errorZh: urlCheck.messageZh, errorEn: urlCheck.messageEn };
  }

  if (prefs.ttsProvider === 'gemini_tts') {
    const keyProfileId = options?.keyProfileId ?? (hasSavedKey ? ORDIS_VOICE_TTS_KEY_PROFILE : '');
    const loopback = isLoopbackBaseUrl(cleanBase);
    if (!loopback && !keyProfileId && !options?.bearerToken) {
      return {
        ok: false,
        errorZh: isOfficialGoogleGeminiHost(cleanBase)
          ? 'Gemini 语音合成需要先在 AI 设置中保存 Google Gemini 密钥，或在下方保存专用语音密钥。'
          : '自定义 Gemini 语音代理地址需要先在下方保存专用语音 API 密钥。',
        errorEn: isOfficialGoogleGeminiHost(cleanBase)
          ? 'Gemini TTS requires either a saved Google Gemini key in AI settings or a dedicated Voice API key below.'
          : 'Custom Gemini TTS relay endpoints require a dedicated saved Voice API key below.',
      };
    }

    const geminiHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (options?.bearerToken && options.bearerToken.trim()) {
      geminiHeaders['x-goog-api-key'] = options.bearerToken.trim();
    } else if (!loopback && keyProfileId) {
      geminiHeaders['x-goog-api-key'] = buildProfileKeySentinel(keyProfileId);
    }

    const model = prefs.ttsModel.trim() || GEMINI_TTS_DEFAULT_MODEL;
    const voice = prefs.ttsVoice.trim() || GEMINI_TTS_DEFAULT_VOICE;
    const style = resolveGeminiSpeechStyle(
      options?.mood ?? 'idle',
      Boolean(options?.glitchVoice),
      prefs.ttsRate,
    );

    const payload = {
      model,
      input: [
        {
          type: 'user_input',
          content: [
            {
              type: 'text',
              text,
              annotations: [
                {
                  type: 'speech_metadata',
                  style,
                },
              ],
            },
          ],
        },
      ],
      response_format: {
        type: 'audio',
        mime_type: 'audio/wav',
      },
      generation_config: {
        speech_config: [{ voice }],
      },
    };

    return {
      ok: true,
      transport: 'http_gemini_json',
      url: buildGeminiInteractionsUrl(cleanBase),
      headers: geminiHeaders,
      body: JSON.stringify(payload),
    };
  }

  const loopback = isLoopbackBaseUrl(cleanBase);
  const isLocalProvider =
    prefs.ttsProvider === 'ordis_voice_local' ||
    prefs.ttsProvider === 'fish_speech_local' ||
    prefs.ttsProvider === 'sherpa_onnx_local';
  if (!loopback && !hasSavedKey && !options?.bearerToken) {
    return {
      ok: false,
      errorZh: '远程 TTS 接口需要先在语音设置中保存语音 API 密钥。',
      errorEn: 'Remote TTS endpoints require a saved Voice API key first.',
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options?.bearerToken && options.bearerToken.trim()) {
    headers.Authorization = `Bearer ${options.bearerToken.trim()}`;
  } else if (hasSavedKey && !loopback && !isLocalProvider) {
    headers.Authorization = `Bearer ${buildProfileKeySentinel(ORDIS_VOICE_TTS_KEY_PROFILE)}`;
  }

  if (prefs.ttsProvider === 'ordis_voice_local') {
    const useStream = options?.stream !== false;
    const baseRoot = cleanBase.replace(/\/api\/synthesize(?:\/stream)?$/i, '');
    const url = useStream
      ? `${baseRoot}/api/synthesize/stream`
      : `${baseRoot}/api/synthesize`;
    const preset = (options?.presetOverride || prefs.ttsModel || 'cloned_enhance').trim() || 'cloned_enhance';
    const payload: Record<string, unknown> = {
      text,
      preset,
      strict: false,
      ...(useStream ? { max_chars: 80 } : {}),
    };
    return {
      ok: true,
      transport: useStream ? 'http_ndjson' : 'http_audio',
      url,
      headers,
      body: JSON.stringify(payload),
    };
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
    return { ok: true, transport: 'http_audio', url, headers, body: JSON.stringify(payload) };
  }

  if (prefs.ttsProvider === 'sherpa_onnx_local') {
    const url = /\/audio\/speech$/i.test(cleanBase)
      ? cleanBase
      : /\/v1$/i.test(cleanBase)
        ? `${cleanBase}/audio/speech`
        : `${cleanBase}/v1/audio/speech`;
    const payload: Record<string, unknown> = {
      model: prefs.ttsModel.trim() || 'vits-melo-tts-zh_en',
      input: text,
      voice: prefs.ttsVoice.trim() || '0',
      response_format: 'wav',
      speed: clamp(prefs.ttsRate, 0.5, 2.0),
    };
    return { ok: true, transport: 'http_audio', url, headers, body: JSON.stringify(payload) };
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
  return { ok: true, transport: 'http_audio', url, headers, body: JSON.stringify(payload) };
}

export function buildGeminiTranscribeRequestSpec(
  prefs: OrdisVoicePrefs,
  audioWavBase64: string,
  options: {
    keyProfileId?: string | null;
    apiKeyOverride?: string;
    customVocabulary?: readonly string[];
  },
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
  const cleanBase = (prefs.sttBaseUrl.trim() || GEMINI_API_DEFAULT_BASE_URL).replace(/\/+$/, '');
  const urlCheck = validateAssistantBaseUrl(cleanBase);
  if (!urlCheck.ok) {
    return { ok: false, errorZh: urlCheck.messageZh, errorEn: urlCheck.messageEn };
  }
  const loopback = isLoopbackBaseUrl(cleanBase);
  const keyProfileId = options.keyProfileId?.trim() || '';
  const apiKeyOverride = options.apiKeyOverride?.trim() || '';
  if (!loopback && !keyProfileId && !apiKeyOverride) {
    return {
      ok: false,
      errorZh: isOfficialGoogleGeminiHost(cleanBase)
        ? 'Gemini 语音识别需要先在 AI 设置中保存 Google Gemini 密钥，或在「设置 → Ordis 语音交互」保存专用语音识别密钥。'
        : '自定义 Gemini 转写代理地址需要先在「设置 → Ordis 语音交互」保存专用语音识别密钥。',
      errorEn: isOfficialGoogleGeminiHost(cleanBase)
        ? 'Gemini Transcribe requires either a saved Google Gemini key in AI settings or a dedicated STT API key in Settings -> Ordis.'
        : 'Custom Gemini Transcribe relay endpoints require a dedicated saved STT API key in Settings -> Ordis.',
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKeyOverride) {
    headers['x-goog-api-key'] = apiKeyOverride;
  } else if (!loopback && keyProfileId) {
    headers['x-goog-api-key'] = buildProfileKeySentinel(keyProfileId);
  }

  const languageCodes: string[] =
    prefs.sttLang === 'zh-CN'
      ? ['cmn-Hans-CN']
      : prefs.sttLang === 'en-US'
        ? ['en-US']
        : [];
  const customVocabulary = options.customVocabulary ?? WARFRAME_STT_CUSTOM_VOCABULARY;

  const payload = {
    model: prefs.sttModel.trim() || GEMINI_STT_DEFAULT_MODEL,
    input: [
      {
        type: 'audio',
        data: audioWavBase64,
        mime_type: 'audio/wav',
      },
    ],
    generation_config: {
      transcription_config: {
        mode: 'smart',
        language_codes: languageCodes,
        custom_vocabulary: [...customVocabulary],
      },
    },
  };

  return {
    ok: true,
    url: buildGeminiInteractionsUrl(cleanBase),
    headers,
    body: JSON.stringify(payload),
  };
}

export function extractGeminiInteractionAudioBase64(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const rec = payload as Record<string, unknown>;
  if (rec.output_audio && typeof rec.output_audio === 'object') {
    const direct = (rec.output_audio as Record<string, unknown>).data;
    if (typeof direct === 'string' && direct.trim()) {
      return direct.trim();
    }
  }
  const steps = Array.isArray(rec.steps) ? rec.steps : [];
  let lastAudio: string | null = null;
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const stepRec = step as Record<string, unknown>;
    if (stepRec.type !== 'model_output') continue;
    const content = Array.isArray(stepRec.content) ? stepRec.content : [];
    for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      const partRec = part as Record<string, unknown>;
      if (partRec.type === 'audio' && typeof partRec.data === 'string' && partRec.data.trim()) {
        lastAudio = partRec.data.trim();
      }
    }
  }
  return lastAudio;
}

export function extractGeminiInteractionText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const rec = payload as Record<string, unknown>;
  if (typeof rec.output_text === 'string' && rec.output_text.trim()) {
    return rec.output_text.trim();
  }
  const steps = Array.isArray(rec.steps) ? rec.steps : [];
  const textParts: string[] = [];
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (!step || typeof step !== 'object') continue;
    const stepRec = step as Record<string, unknown>;
    if (stepRec.type !== 'model_output') continue;
    const content = Array.isArray(stepRec.content) ? stepRec.content : [];
    const stepTexts: string[] = [];
    for (const part of content) {
      if (!part || typeof part !== 'object') continue;
      const partRec = part as Record<string, unknown>;
      if (partRec.type === 'text' && typeof partRec.text === 'string' && partRec.text.trim()) {
        stepTexts.push(partRec.text.trim());
      }
    }
    if (stepTexts.length > 0) {
      textParts.push(stepTexts.join(' '));
      break;
    }
  }
  return textParts.join('\n').trim();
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

export type OrdisVoicePackMirror = 'cn_mirror' | 'hf_mirror' | 'github';
export type OrdisVoicePackComponents = 'full' | 'tts' | 'stt' | 'vad';

export type OrdisVoicePackStatus = {
  installed: boolean;
  packDir: string;
  engineKind: 'sapi_cephalon_dsp' | 'silero_vad_onnx' | 'sherpa_onnx' | 'ordis_voice_bin';
  totalBytes: number;
  downloading: boolean;
  progressPct: number;
  error: string | null;
  runtimeInstalled?: boolean;
  ttsInstalled?: boolean;
  sttInstalled?: boolean;
  stageLabel?: string | null;
};

export type RecentTtsUtterance = {
  normalized: string;
  raw: string;
  startedAtMs: number;
  endedAtMs: number | null;
};

export function normalizeSpeechEchoText(raw: string): string {
  const prepped = prepareTextForOrdisSpeech(raw) || raw;
  return prepped
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactEchoKey(normalized: string): string {
  return normalized.replace(/\s+/g, '');
}

function tokenizeEchoUnits(normalized: string): string[] {
  return normalized.match(/[a-z0-9]+|[\u4e00-\u9fff]/gu) ?? [];
}

/** Appends an active TTS utterance to a bounded ring buffer for self-echo cancellation. */
export function appendRecentTtsUtterance(
  ring: readonly RecentTtsUtterance[],
  text: string,
  nowMs: number,
  maxEntries = 12,
): RecentTtsUtterance[] {
  const normalized = normalizeSpeechEchoText(text);
  if (!normalized) return [...ring];
  const cap = Math.max(1, Math.floor(maxEntries));
  const safeNow = Number.isFinite(nowMs) ? nowMs : 0;
  const next: RecentTtsUtterance = {
    normalized,
    raw: text.trim(),
    startedAtMs: safeNow,
    endedAtMs: null,
  };
  const merged = [...ring, next];
  return merged.length > cap ? merged.slice(merged.length - cap) : merged;
}

/** Marks all currently open TTS utterances in the ring buffer as ended at `nowMs`. */
export function markRecentTtsUtteranceEnded(
  ring: readonly RecentTtsUtterance[],
  nowMs: number,
): RecentTtsUtterance[] {
  const safeNow = Number.isFinite(nowMs) ? nowMs : 0;
  return ring.map(item =>
    item.endedAtMs === null
      ? { ...item, endedAtMs: Math.max(item.startedAtMs, safeNow) }
      : item,
  );
}

export function findWakePhraseInTranscript(
  transcript: string,
  phrases: readonly string[] = DEFAULT_ORDIS_WAKE_PHRASES,
): { matched: boolean; strippedPrompt: string } {
  const leading = matchesOrdisWakePhrase(transcript, phrases);
  if (leading.matched) return leading;

  const lower = transcript.toLowerCase();
  let bestIdx = -1;
  for (const rawPhrase of phrases) {
    const phrase = rawPhrase.trim().toLowerCase();
    if (!phrase) continue;
    let searchFrom = 0;
    while (searchFrom < lower.length) {
      const idx = lower.indexOf(phrase, searchFrom);
      if (idx < 0) break;
      const prevChar = idx > 0 ? lower[idx - 1] : ' ';
      const isAsciiPhrase = /^[a-z0-9\s'-]+$/i.test(phrase);
      const validBoundary = !isAsciiPhrase || !/[a-z0-9]/i.test(prevChar);
      if (validBoundary && (bestIdx === -1 || idx < bestIdx)) {
        const subMatch = matchesOrdisWakePhrase(transcript.slice(idx), phrases);
        if (subMatch.matched) {
          bestIdx = idx;
          break;
        }
      }
      searchFrom = idx + 1;
    }
  }

  if (bestIdx > 0) {
    return matchesOrdisWakePhrase(transcript.slice(bestIdx), phrases);
  }
  return { matched: false, strippedPrompt: '' };
}

/**
 * Determines whether a recognized microphone transcript is acoustic/lexical bleed from Ordis's
 * own recent TTS playback, while allowing genuine wake-phrase + novel barge-in commands through.
 */
export function isLikelyOrdisSelfEcho(params: {
  transcript: string;
  recentUtterances: readonly RecentTtsUtterance[];
  activeSpeaking: boolean;
  systemOutputPeak?: number;
  nowMs: number;
  echoWindowMs?: number;
  wakePhrases?: readonly string[];
}): { isEcho: boolean; similarity: number; novelCommandText: string } {
  const normTranscript = normalizeSpeechEchoText(params.transcript);
  if (!normTranscript) {
    return { isEcho: false, similarity: 0, novelCommandText: '' };
  }

  const safeNow = Number.isFinite(params.nowMs) ? params.nowMs : 0;
  const echoWindowMs =
    typeof params.echoWindowMs === 'number' && Number.isFinite(params.echoWindowMs)
      ? Math.max(500, params.echoWindowMs)
      : 6500;

  const activeWindow = params.recentUtterances.filter(
    u =>
      u.normalized.length > 0 &&
      (u.endedAtMs === null ||
        (safeNow - u.endedAtMs <= echoWindowMs && safeNow >= u.startedAtMs - 1000)),
  );

  const wake = findWakePhraseInTranscript(
    params.transcript,
    params.wakePhrases ?? DEFAULT_ORDIS_WAKE_PHRASES,
  );

  if (activeWindow.length === 0) {
    return {
      isEcho: false,
      similarity: 0,
      novelCommandText: wake.matched ? wake.strippedPrompt : params.transcript.trim(),
    };
  }

  const utteranceTokens = new Set<string>();
  const compactUtterances: string[] = [];
  for (const u of activeWindow) {
    for (const tok of tokenizeEchoUnits(u.normalized)) {
      utteranceTokens.add(tok);
    }
    const compact = compactEchoKey(u.normalized);
    if (compact) compactUtterances.push(compact);
  }

  const transcriptUnits = tokenizeEchoUnits(normTranscript);
  let matchedUnits = 0;
  for (const tok of transcriptUnits) {
    if (utteranceTokens.has(tok)) matchedUnits += 1;
  }
  const unitCoverage = transcriptUnits.length > 0 ? matchedUnits / transcriptUnits.length : 0;

  const compactTranscript = compactEchoKey(normTranscript);
  let bestContainment = 0;
  for (const compactU of compactUtterances) {
    if (compactTranscript.length >= 2 && compactU.includes(compactTranscript)) {
      bestContainment = 1;
      break;
    }
    if (compactU.length >= 4 && compactTranscript.includes(compactU)) {
      const ratio = compactU.length / compactTranscript.length;
      if (ratio > bestContainment) bestContainment = ratio;
    }
  }

  const similarity = Math.round(clamp(Math.max(unitCoverage, bestContainment), 0, 1) * 1000) / 1000;

  if (wake.matched) {
    const cleanCmd = wake.strippedPrompt.trim();
    if (cleanCmd) {
      const normCmd = normalizeSpeechEchoText(cleanCmd);
      const compactCmd = compactEchoKey(normCmd);
      const cmdContainedInTts =
        compactCmd.length > 0 && compactUtterances.some(u => u.includes(compactCmd));
      if (!cmdContainedInTts) {
        const cmdUnits = tokenizeEchoUnits(normCmd);
        let novelAsciiWords = 0;
        let novelCjkChars = 0;
        for (const tok of cmdUnits) {
          if (utteranceTokens.has(tok)) continue;
          if (/^[a-z0-9]{2,}$/i.test(tok)) novelAsciiWords += 1;
          else if (/^[\u4e00-\u9fff]$/u.test(tok)) novelCjkChars += 1;
        }
        if (novelAsciiWords >= 1 || novelCjkChars >= 2) {
          return {
            isEcho: false,
            similarity,
            novelCommandText: cleanCmd,
          };
        }
      }
    } else {
      const wakeInTts = compactUtterances.some(u => u.includes(compactTranscript));
      if (!wakeInTts && similarity < 0.6) {
        return {
          isEcho: false,
          similarity,
          novelCommandText: '',
        };
      }
    }
  }

  const outputActive =
    params.activeSpeaking ||
    (typeof params.systemOutputPeak === 'number' &&
      Number.isFinite(params.systemOutputPeak) &&
      params.systemOutputPeak >= 0.06);
  const threshold = outputActive ? 0.55 : 0.65;
  const isEcho = similarity >= threshold;

  return {
    isEcho,
    similarity,
    novelCommandText: isEcho ? '' : wake.matched ? wake.strippedPrompt : params.transcript.trim(),
  };
}

export type VoiceFrameFeatures = {
  rms: number;
  zcr: number;
  peak: number;
  isSpeechLike: boolean;
};

/**
 * Computes RMS energy, 16kHz-normalized zero-crossing rate, peak amplitude, and speech-band
 * classification while rejecting steady DC hum and high-crest-factor impulse clicks.
 */
export function analyzeVoiceFrameFeatures(
  samples: Float32Array,
  sampleRate: number,
  rmsThreshold = 0.015,
): VoiceFrameFeatures {
  if (samples.length === 0) {
    return { rms: 0, zcr: 0, peak: 0, isSpeechLike: false };
  }

  let sum = 0;
  let sumSq = 0;
  let peak = 0;
  let zeroCrossings = 0;
  let prev = Number.isFinite(samples[0]) ? samples[0] : 0;

  for (let i = 0; i < samples.length; i += 1) {
    const s = Number.isFinite(samples[i]) ? samples[i] : 0;
    sum += s;
    sumSq += s * s;
    const abs = Math.abs(s);
    if (abs > peak) peak = abs;
    if (i > 0) {
      if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) {
        zeroCrossings += 1;
      }
      prev = s;
    }
  }

  const rawRms = Math.sqrt(sumSq / samples.length);
  const mean = sum / samples.length;
  const acRms = Math.sqrt(Math.max(0, sumSq / samples.length - mean * mean));
  const safeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 16000;
  const rawZcr = samples.length > 1 ? zeroCrossings / (samples.length - 1) : 0;
  const normZcr = rawZcr > 0.38 ? rawZcr : Math.min(1, rawZcr * (safeRate / 16000));

  const threshold = Number.isFinite(rmsThreshold) && rmsThreshold > 0 ? rmsThreshold : 0.015;
  const crestFactor = rawRms > 1e-6 ? peak / rawRms : Number.POSITIVE_INFINITY;
  const isSpeechLike =
    rawRms >= threshold &&
    acRms >= threshold * 0.75 &&
    normZcr >= 0.01 &&
    normZcr <= 0.38 &&
    crestFactor <= 6.5;

  return {
    rms: clamp(Number(rawRms.toFixed(4)), 0, 1),
    zcr: clamp(Number(normZcr.toFixed(4)), 0, 1),
    peak: clamp(Number(peak.toFixed(4)), 0, 1),
    isSpeechLike,
  };
}

export type ParalinguisticCue = 'sigh' | 'laugh' | 'energetic';

type CleanFrameStat = {
  rms: number;
  zcr: number;
  durationMs: number;
  startMs: number;
  endMs: number;
};

/** Detects non-lexical vocal affect cues (sigh, laugh, energetic projection) from frame history. */
export function detectParalinguisticCue(
  history: readonly { rms: number; zcr: number; durationMs: number }[],
): ParalinguisticCue | null {
  if (history.length === 0) return null;

  const frames: CleanFrameStat[] = [];
  let cursorMs = 0;
  for (const raw of history) {
    if (
      !Number.isFinite(raw.rms) ||
      !Number.isFinite(raw.zcr) ||
      !Number.isFinite(raw.durationMs) ||
      raw.durationMs <= 0
    ) {
      continue;
    }
    const startMs = cursorMs;
    const endMs = cursorMs + raw.durationMs;
    cursorMs = endMs;
    frames.push({
      rms: Math.max(0, raw.rms),
      zcr: Math.max(0, raw.zcr),
      durationMs: raw.durationMs,
      startMs,
      endMs,
    });
  }
  if (frames.length === 0) return null;

  // 1. Laugh: >= 3 rhythmic amplitude bursts (rms >= 0.045) separated by 110..280ms valleys (~3.5-7 Hz).
  type BurstSpan = {
    startMs: number;
    endMs: number;
    durationMs: number;
    peakRms: number;
    peakMs: number;
  };
  const bursts: BurstSpan[] = [];
  let curBurst: BurstSpan | null = null;

  for (let i = 0; i < frames.length; i += 1) {
    const f = frames[i];
    const prevRms = i > 0 ? frames[i - 1].rms : 0;
    const nextRms = i + 1 < frames.length ? frames[i + 1].rms : 0;
    const isDeepLocalValley =
      curBurst !== null &&
      f.rms < curBurst.peakRms * 0.62 &&
      prevRms > f.rms * 1.25 &&
      nextRms > f.rms * 1.25;

    if (f.rms >= 0.045 && !isDeepLocalValley) {
      const midMs = (f.startMs + f.endMs) / 2;
      if (!curBurst) {
        curBurst = {
          startMs: f.startMs,
          endMs: f.endMs,
          durationMs: f.durationMs,
          peakRms: f.rms,
          peakMs: midMs,
        };
      } else {
        curBurst.endMs = f.endMs;
        curBurst.durationMs += f.durationMs;
        if (f.rms > curBurst.peakRms) {
          curBurst.peakRms = f.rms;
          curBurst.peakMs = midMs;
        }
      }
    } else if (curBurst) {
      bursts.push(curBurst);
      curBurst = null;
    }
  }
  if (curBurst) bursts.push(curBurst);

  if (bursts.length >= 3) {
    let rhythmicLinks = 0;
    for (let i = 1; i < bursts.length; i += 1) {
      const prevB = bursts[i - 1];
      const nextB = bursts[i];
      const valleyMs = nextB.startMs - prevB.endMs;
      const periodMs = nextB.peakMs - prevB.peakMs;
      const validBursts = prevB.durationMs <= 240 && nextB.durationMs <= 240;
      const validCadence =
        validBursts &&
        ((valleyMs >= 110 && valleyMs <= 280) ||
          (periodMs >= 140 && periodMs <= 286 && valleyMs >= 50 && valleyMs <= 280));
      if (validCadence) {
        rhythmicLinks += 1;
        if (rhythmicLinks >= 2) return 'laugh';
      } else {
        rhythmicLinks = 0;
      }
    }
  }

  // 2. Sigh: sustained breathy exhalation (rms 0.018..0.14, zcr >= 0.11, smooth decay >= 600ms).
  let sighRun: CleanFrameStat[] = [];
  const checkSighRun = (run: readonly CleanFrameStat[]): boolean => {
    if (run.length < 3) return false;
    const totalMs = run.reduce((acc, f) => acc + f.durationMs, 0);
    if (totalMs < 600) return false;

    let peakRms = 0;
    let peakIdx = 0;
    for (let i = 0; i < run.length; i += 1) {
      if (run[i].rms > peakRms) {
        peakRms = run[i].rms;
        peakIdx = i;
      }
    }
    if (peakIdx > Math.floor(run.length * 0.5)) return false;

    for (let i = peakIdx + 1; i < run.length; i += 1) {
      if (run[i].rms - run[i - 1].rms > 0.022) return false;
    }

    const halfIdx = Math.max(1, Math.floor(run.length / 2));
    const tailStart = Math.max(1, Math.floor((run.length * 2) / 3));
    const headMean =
      run.slice(0, halfIdx).reduce((s, f) => s + f.rms, 0) / halfIdx;
    const tailSlice = run.slice(tailStart);
    const tailMean =
      tailSlice.reduce((s, f) => s + f.rms, 0) / Math.max(1, tailSlice.length);

    return headMean > tailMean * 1.15 && run[run.length - 1].rms <= peakRms * 0.85;
  };

  for (const f of frames) {
    if (f.rms >= 0.018 && f.rms <= 0.14 && f.zcr >= 0.11) {
      sighRun.push(f);
    } else {
      if (checkSighRun(sighRun)) return 'sigh';
      sighRun = [];
    }
  }
  if (checkSighRun(sighRun)) return 'sigh';

  // 3. Energetic: sustained high-projection speech (rms >= 0.18 across >= 450ms).
  let energeticMs = 0;
  let dipBridgeMs = 0;
  for (const f of frames) {
    if (f.rms >= 0.18) {
      energeticMs += f.durationMs;
      dipBridgeMs = 0;
      if (energeticMs >= 450) return 'energetic';
    } else if (energeticMs > 0 && f.rms >= 0.09 && dipBridgeMs + f.durationMs <= 60) {
      dipBridgeMs += f.durationMs;
    } else {
      energeticMs = 0;
      dipBridgeMs = 0;
    }
  }

  return null;
}
