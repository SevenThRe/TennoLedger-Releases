import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  ChevronDown,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import { native } from './api';
import {
  clearAssistantProfileKey,
  listSavedAssistantKeyProfiles,
  saveAssistantProfileKey,
} from './assistantRuntime';
import { showErrorToast, showSuccessToast } from './appToast';
import { localizeBackendError } from './backendErrorModel';
import ThemeSelect from './ThemeSelect';
import {
  GEMINI_API_DEFAULT_BASE_URL,
  GEMINI_STT_DEFAULT_MODEL,
  GEMINI_TTS_DEFAULT_MODEL,
  GEMINI_TTS_DEFAULT_VOICE,
  GEMINI_TTS_MODELS,
  GEMINI_TTS_PREBUILT_VOICES,
  KOKORO_OFFLINE_VOICES,
  ORDIS_STT_PRESETS,
  ORDIS_VOICE_GOOGLE_KEY_PROFILE,
  ORDIS_VOICE_OPTIONAL_ENGINES,
  ORDIS_VOICE_STT_KEY_PROFILE,
  ORDIS_VOICE_TTS_KEY_PROFILE,
  buildSttProviderSwitchPatch,
  buildTtsProviderSwitchPatch,
  isCloudTtsProvider,
  isManagedOfflineSherpaTts,
  isOfficialGoogleGeminiHost,
  type OrdisSttLang,
  type OrdisSttProvider,
  type OrdisTtsProvider,
  type OrdisVoicePackComponents,
  type OrdisVoicePackMirror,
  type OrdisVoicePackStatus,
} from './ordisVoiceModel';
import {
  downloadOrdisVoicePack,
  enumerateOrdisAudioDevices,
  getOrdisVoicePackStatus,
  getOrdisVoiceSidecarStatus,
  probeLocalVoiceService,
  removeOrdisVoicePack,
  speakOrdisText,
  startOrdisVoiceSidecar,
  stopOrdisSpeech,
  stopOrdisVoiceSidecar,
  type OrdisAudioDeviceInfo,
  type OrdisVoiceSidecarStatus,
} from './ordisVoiceRuntime';
import { useOrdisVoicePrefs, useOrdisVoiceSpeaking } from './useOrdisVoicePrefs';

export default function OrdisVoiceSettings() {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const lang: 'zh' | 'en' = en ? 'en' : 'zh';
  const L = (zh: string, english: string) => (en ? english : zh);

  const { prefs, update, reset } = useOrdisVoicePrefs();
  const speaking = useOrdisVoiceSpeaking();
  const [savedProfiles, setSavedProfiles] = useState<string[]>([]);
  const [sttKeyDraft, setSttKeyDraft] = useState('');
  const [ttsKeyDraft, setTtsKeyDraft] = useState('');
  const [savingKey, setSavingKey] = useState<'stt' | 'tts' | null>(null);
  const [probing, setProbing] = useState<'stt' | 'tts' | null>(null);
  const [testingVoice, setTestingVoice] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [inputDevices, setInputDevices] = useState<OrdisAudioDeviceInfo[]>([]);
  const [outputDevices, setOutputDevices] = useState<OrdisAudioDeviceInfo[]>([]);
  const [sinkIdSupported, setSinkIdSupported] = useState(true);
  const [loadingDevices, setLoadingDevices] = useState(false);

  const [sidecarStatus, setSidecarStatus] = useState<OrdisVoiceSidecarStatus | null>(null);
  const [sidecarBusy, setSidecarBusy] = useState<'status' | 'start' | 'stop' | null>(null);
  const [voicePackStatus, setVoicePackStatus] = useState<OrdisVoicePackStatus | null>(null);
  const [voicePackMirror, setVoicePackMirror] = useState<OrdisVoicePackMirror>('cn_mirror');
  const [voicePackBusy, setVoicePackBusy] = useState<'status' | 'full' | 'tts' | 'stt' | 'remove' | null>(null);
  const [pttShortcut, setPttShortcut] = useState<string>('Alt+V');
  const [savingPtt, setSavingPtt] = useState(false);

  const refreshVoicePack = useCallback(async () => {
    try {
      const st = await getOrdisVoicePackStatus();
      setVoicePackStatus(st);
    } catch {
      // ignore non-native status probe failure
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const res = await enumerateOrdisAudioDevices();
      setInputDevices(res.inputs);
      setOutputDevices(res.outputs);
      setSinkIdSupported(res.sinkIdSupported);
    } finally {
      setLoadingDevices(false);
    }
  }, []);

  const refreshSidecar = useCallback(async () => {
    setSidecarBusy('status');
    try {
      const st = await getOrdisVoiceSidecarStatus(
        prefs.ttsBaseUrl || 'http://127.0.0.1:8789',
      );
      setSidecarStatus(st);
    } catch (err) {
      setSidecarStatus({
        running: false,
        healthy: false,
        url: prefs.ttsBaseUrl || 'http://127.0.0.1:8789',
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSidecarBusy(null);
    }
  }, [prefs.ttsBaseUrl]);

  useEffect(() => {
    let alive = true;
    void listSavedAssistantKeyProfiles()
      .then(list => {
        if (alive) setSavedProfiles(list);
      })
      .catch(() => {});
    void refreshDevices();
    void refreshVoicePack();
    if (native) {
      void invoke<{ quickAsk?: string; ptt?: string }>('ordis_float_get_shortcuts')
        .then(res => {
          if (alive && typeof res?.ptt === 'string' && res.ptt.trim()) {
            setPttShortcut(res.ptt.trim());
          }
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [refreshDevices, refreshVoicePack]);

  const isPackDownloading =
    Boolean(voicePackStatus?.downloading) ||
    voicePackBusy === 'full' ||
    voicePackBusy === 'tts' ||
    voicePackBusy === 'stt';

  useEffect(() => {
    if (!isPackDownloading) return;
    const timer = window.setInterval(() => {
      void refreshVoicePack();
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [isPackDownloading, refreshVoicePack]);

  const handleDownloadVoicePack = async (
    components: OrdisVoicePackComponents = 'full',
    mirrorOverride?: OrdisVoicePackMirror,
  ) => {
    const busyKey = components === 'tts' ? 'tts' : components === 'stt' ? 'stt' : 'full';
    const mirror = mirrorOverride ?? voicePackMirror;
    setVoicePackBusy(busyKey);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const st = await downloadOrdisVoicePack(mirror, components);
      setVoicePackStatus(st);
      if (st.error) {
        const localized = localizeBackendError(st.error, lang);
        setErrorMsg(localized);
        showErrorToast(localized);
      } else {
        const msg = st.installed
          ? components === 'tts'
            ? L('Kokoro 离线 TTS 已就绪', 'Kokoro offline TTS ready')
            : components === 'stt'
              ? L('SenseVoice 离线识别已就绪', 'SenseVoice offline STT ready')
              : L('离线语音包已就绪', 'Offline voice pack ready')
          : L('已开始下载离线语音包', 'Downloading offline voice pack');
        setStatusMsg(msg);
        showSuccessToast(msg);
      }
    } catch (err) {
      const msg = localizeBackendError(err, lang);
      setErrorMsg(msg);
      showErrorToast(msg);
    } finally {
      setVoicePackBusy(null);
    }
  };

  const handleRemoveVoicePack = async () => {
    setVoicePackBusy('remove');
    setStatusMsg('');
    setErrorMsg('');
    try {
      const st = await removeOrdisVoicePack();
      setVoicePackStatus(st);
      if (prefs.ttsProvider === 'sherpa_onnx_local') {
        update({ ttsProvider: 'windows_sapi' });
      }
      const msg = L(
        '已移除离线语音包，已自动回退至内置零配置 SAPI 中枢合成',
        'Removed offline voice pack; built-in SAPI Cephalon Synth active',
      );
      setStatusMsg(msg);
      showSuccessToast(msg);
    } catch (err) {
      const msg = localizeBackendError(err, lang);
      setErrorMsg(msg);
      showErrorToast(msg);
    } finally {
      setVoicePackBusy(null);
    }
  };

  const handlePttShortcutChange = async (nextShortcut: string) => {
    const previousShortcut = pttShortcut;
    setPttShortcut(nextShortcut);
    if (!native) return;
    setSavingPtt(true);
    setErrorMsg('');
    try {
      const saved = await invoke<string>('ordis_float_set_ptt_shortcut', { shortcut: nextShortcut });
      if (typeof saved === 'string' && saved.trim()) {
        setPttShortcut(saved.trim());
      }
      const msg = L(
        `全局按键说话快捷键已更新为 ${saved || nextShortcut}`,
        `Global Push-to-Talk shortcut updated to ${saved || nextShortcut}`,
      );
      setStatusMsg(msg);
      showSuccessToast(msg);
    } catch (err) {
      setPttShortcut(previousShortcut);
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      showErrorToast(msg);
    } finally {
      setSavingPtt(false);
    }
  };

  useEffect(() => {
    if (prefs.ttsEnabled && prefs.ttsProvider === 'ordis_voice_local') {
      void refreshSidecar();
    }
  }, [prefs.ttsEnabled, prefs.ttsProvider, refreshSidecar]);

  const hasSttKey = savedProfiles.includes(ORDIS_VOICE_STT_KEY_PROFILE);
  const hasTtsKey = savedProfiles.includes(ORDIS_VOICE_TTS_KEY_PROFILE);
  const hasGoogleKey = savedProfiles.includes(ORDIS_VOICE_GOOGLE_KEY_PROFILE);
  const sttReusesGoogleKey =
    prefs.sttProvider === 'gemini_transcribe' &&
    !hasSttKey &&
    hasGoogleKey &&
    isOfficialGoogleGeminiHost(prefs.sttBaseUrl || GEMINI_API_DEFAULT_BASE_URL);
  const ttsReusesGoogleKey =
    prefs.ttsProvider === 'gemini_tts' &&
    !hasTtsKey &&
    hasGoogleKey &&
    isOfficialGoogleGeminiHost(prefs.ttsBaseUrl || GEMINI_API_DEFAULT_BASE_URL);

  const handleSaveKey = async (which: 'stt' | 'tts') => {
    const profileId = which === 'stt' ? ORDIS_VOICE_STT_KEY_PROFILE : ORDIS_VOICE_TTS_KEY_PROFILE;
    const raw = (which === 'stt' ? sttKeyDraft : ttsKeyDraft).trim();
    if (!raw) return;
    setSavingKey(which);
    setErrorMsg('');
    try {
      await saveAssistantProfileKey(profileId, raw);
      const next = await listSavedAssistantKeyProfiles().catch(() => savedProfiles);
      setSavedProfiles(next);
      if (which === 'stt') setSttKeyDraft('');
      else setTtsKeyDraft('');
      const msg = L('语音 API 密钥已通过 Windows DPAPI 加密保存', 'Voice API key saved via Windows DPAPI');
      setStatusMsg(msg);
      showSuccessToast(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      showErrorToast(msg);
    } finally {
      setSavingKey(null);
    }
  };

  const handleClearKey = async (which: 'stt' | 'tts') => {
    const profileId = which === 'stt' ? ORDIS_VOICE_STT_KEY_PROFILE : ORDIS_VOICE_TTS_KEY_PROFILE;
    try {
      await clearAssistantProfileKey(profileId);
      const next = await listSavedAssistantKeyProfiles().catch(() => []);
      setSavedProfiles(next);
      setStatusMsg(L('已清除保存的语音 API 密钥', 'Cleared saved voice API key'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleProbe = async (which: 'stt' | 'tts') => {
    setProbing(which);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const kind =
        which === 'stt'
          ? prefs.sttProvider === 'sherpa_onnx_local'
            ? 'sherpa_stt'
            : prefs.sttProvider === 'gemini_transcribe'
              ? 'gemini_transcribe'
              : 'whisper'
          : prefs.ttsProvider === 'ordis_voice_local'
            ? 'ordis_voice'
            : prefs.ttsProvider === 'windows_sapi'
              ? 'windows_sapi'
              : prefs.ttsProvider === 'sherpa_onnx_local'
                ? 'sherpa_onnx'
                : prefs.ttsProvider === 'gemini_tts'
                  ? 'gemini_tts'
                  : prefs.ttsProvider === 'fish_speech_local'
                    ? 'fish_speech'
                    : 'openai_tts';
      const res = await probeLocalVoiceService(
        which === 'stt' ? prefs.sttBaseUrl : prefs.ttsBaseUrl,
        kind,
        lang,
      );
      if (res.ok) {
        setStatusMsg(res.message);
        showSuccessToast(res.message);
      } else {
        setErrorMsg(res.message);
        showErrorToast(res.message);
      }
    } finally {
      setProbing(null);
    }
  };

  const handleSidecarAction = async (action: 'start' | 'stop') => {
    setSidecarBusy(action);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const url = prefs.ttsBaseUrl || 'http://127.0.0.1:8789';
      const st =
        action === 'start'
          ? await startOrdisVoiceSidecar(url)
          : await stopOrdisVoiceSidecar(url);
      setSidecarStatus(st);
      if (action === 'start') {
        if (st.running || st.healthy) {
          if (st.url && st.url !== prefs.ttsBaseUrl) {
            update({ ttsBaseUrl: st.url });
          }
          const msg = L(
            `Ordis 本地语音服务已启动 (${st.url})`,
            `Ordis Voice Sidecar started (${st.url})`,
          );
          setStatusMsg(msg);
          showSuccessToast(msg);
        } else {
          const msg =
            st.error ||
            L('无法启动本地语音服务，请检查 Python/服务环境。', 'Failed to start Ordis Voice Sidecar.');
          setErrorMsg(msg);
          showErrorToast(msg);
        }
      } else {
        const msg = L('Ordis 本地语音服务已停止', 'Ordis Voice Sidecar stopped');
        setStatusMsg(msg);
        showSuccessToast(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      showErrorToast(msg);
    } finally {
      setSidecarBusy(null);
    }
  };

  const handleTestSpeech = async () => {
    if (speaking || testingVoice) {
      stopOrdisSpeech();
      setTestingVoice(false);
      return;
    }
    setTestingVoice(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const sample = en
        ? 'Operator! Ordis vocal synthesis matrix is online — [READY TO OBLITERATE!] I mean assist with your mission!'
        : '指挥官！中枢奥迪斯语音通讯模块已上线，【准备彻底粉碎一切——】咳，随时待命！';
      await speakOrdisText(sample, prefs, lang);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      showErrorToast(msg);
    } finally {
      setTestingVoice(false);
    }
  };

  const handleOpenDownloadUrl = async (url: string) => {
    try {
      if (native) {
        await invoke('open_voice_engine_link', { url });
      } else {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      showErrorToast(err instanceof Error ? err.message : String(err));
    }
  };

  const inputDeviceOptions: Array<[string, string]> = [
    ['', L('系统默认麦克风', 'System default microphone')],
    ...inputDevices
      .filter(d => d.deviceId && d.deviceId !== 'default')
      .map(d => [d.deviceId, d.label] as [string, string]),
  ];

  const outputDeviceOptions: Array<[string, string]> = [
    ['', L('系统默认扬声器 / 耳机', 'System default speaker / headset')],
    ...outputDevices
      .filter(d => d.deviceId && d.deviceId !== 'default')
      .map(d => [d.deviceId, d.label] as [string, string]),
  ];

  const managedOfflineSherpa = isManagedOfflineSherpaTts(prefs);
  const showTtsNetworkFields = prefs.ttsProvider !== 'windows_sapi' && !managedOfflineSherpa;

  const voicePackStageText = (stage?: string | null): string => {
    switch (stage) {
      case 'runtime':
        return L('下载运行时', 'Downloading runtime');
      case 'tts':
        return L('下载 Kokoro TTS', 'Downloading Kokoro TTS');
      case 'stt':
        return L('下载 SenseVoice 识别', 'Downloading SenseVoice STT');
      case 'extracting':
        return L('校验并解压', 'Verifying & extracting');
      default:
        return L('准备下载', 'Preparing download');
    }
  };

  return (
    <section className="settingGroup ordisVoiceGroup" data-setting-section="ordis-voice">
      <div className="settingsSectionHeader">
        <h2>{L('语音交互与可选语音包', 'Voice Interaction & Optional Voice Packs')}</h2>
        <div className="ordisFoundryHeaderActions">
          <button
            type="button"
            className="ordisSettingsResetBtn"
            onClick={() => void handleTestSpeech()}
          >
            {speaking || testingVoice ? (
              <Square size={12} aria-hidden="true" />
            ) : (
              <Volume2 size={12} aria-hidden="true" />
            )}
            <span>
              {speaking || testingVoice ? L('停止试听', 'Stop') : L('试听语音', 'Test Voice')}
            </span>
          </button>
          <button
            type="button"
            className="ordisSettingsResetBtn"
            onClick={reset}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>{L('恢复默认', 'Reset defaults')}</span>
          </button>
        </div>
      </div>

      {/* STT Section */}
      <label className="settingRow">
        <div>
          <span>
            <Mic size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
            {L('启用语音输入 (STT)', 'Enable Voice Input (STT)')}
          </span>
          <small>
            {L(
              '在桌面快问与工作台启用麦克风转写',
              'Adds microphone voice input in Quick Ask and Copilot',
            )}
          </small>
        </div>
        <input
          type="checkbox"
          role="switch"
          checked={prefs.sttEnabled}
          onChange={e => update({ sttEnabled: e.target.checked })}
        />
      </label>

      {prefs.sttEnabled && (
        <div className="ordisVoiceSubPanel">
          <div className="ordisFieldGrid2">
            <div className="ordisVoiceField">
              <label>{L('语音识别引擎 (STT)', 'STT Engine')}</label>
              <ThemeSelect
                label={L('语音识别引擎', 'STT Engine')}
                value={prefs.sttProvider}
                options={[
                  [
                    'sherpa_onnx_local',
                    L('Sherpa-ONNX 离线识别（SenseVoice）', 'Sherpa-ONNX Offline (SenseVoice)'),
                  ],
                  [
                    'gemini_transcribe',
                    'Google Gemini 3.5 Transcribe',
                  ],
                  [
                    'whisper_api',
                    L('Whisper 兼容 API', 'Whisper-Compatible API'),
                  ],
                  [
                    'browser',
                    L('浏览器内置语音（实验性）', 'Browser Built-in (Experimental)'),
                  ],
                ]}
                onChange={v => update(buildSttProviderSwitchPatch(v as OrdisSttProvider))}
              />
            </div>

            <div className="ordisVoiceField">
              <label>{L('识别语言', 'Recognition Language')}</label>
              <ThemeSelect
                label={L('识别语言', 'Recognition Language')}
                value={prefs.sttLang}
                options={[
                  ['auto', L('跟随界面语言', 'Match UI language')],
                  ['zh-CN', L('中文（普通话）', 'Chinese (Mandarin)')],
                  ['en-US', 'English (US)'],
                ]}
                onChange={v => update({ sttLang: v as OrdisSttLang })}
              />
            </div>
          </div>

          <div className="ordisFieldGrid2">
            <div className="ordisVoiceField">
              <label>{L('音频输入设备（麦克风）', 'Audio Input Device (Microphone)')}</label>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <div style={{ flex: 1 }}>
                  <ThemeSelect
                    label={L('音频输入设备', 'Audio Input Device')}
                    value={prefs.sttInputDeviceId}
                    options={inputDeviceOptions}
                    onChange={v => update({ sttInputDeviceId: v })}
                  />
                </div>
                <button
                  type="button"
                  className="ordisSettingsResetBtn"
                  disabled={loadingDevices}
                  title={L('刷新音频设备列表', 'Refresh audio devices')}
                  onClick={() => void refreshDevices()}
                >
                  <RefreshCw size={12} className={loadingDevices ? 'ordisSpin' : ''} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="ordisVoiceField">
              <label>{L('全局按键说话快捷键 (Push-to-Talk)', 'Global Push-to-Talk Shortcut')}</label>
              <ThemeSelect
                label={L('全局按键说话快捷键', 'Global Push-to-Talk Shortcut')}
                value={pttShortcut}
                options={[
                  ['Alt+V', L('Alt+V（默认 · 不抢游戏焦点）', 'Alt+V (Default · Non-activating)')],
                  ['Ctrl+Shift+V', 'Ctrl+Shift+V'],
                  ['CapsLock', L('CapsLock（单键按住说话）', 'CapsLock (Single-key hold)')],
                  ['F8', L('F8（单键按住说话）', 'F8 (Single-key hold)')],
                  ['off', L('关闭全局 PTT', 'Off (Disable global PTT)')],
                ]}
                onChange={v => {
                  if (!savingPtt) void handlePttShortcutChange(v);
                }}
              />
            </div>
          </div>

          {prefs.sttProvider === 'browser' && (
            <p className="ordisVoiceWarnNote" role="note">
              {L(
                '注意：Windows 桌面端 WebView2 内置语音识别常因无法连接 Google 识别服务而报 network 错误，推荐切换为 Whisper 兼容 API（本地 Whisper 或硅基流动 / Groq / OpenAI）。',
                'Note: Browser built-in speech often fails with a "network" error inside Windows WebView2. Switching to a Whisper-compatible API (local Whisper or SiliconFlow / Groq / OpenAI) is recommended.',
              )}
            </p>
          )}

          <label className="settingRow">
            <div>
              <span>{L('识别完成后自动发送给 Ordis', 'Auto-send transcript to Ordis')}</span>
              <small>
                {L(
                  '关闭后仅填入输入框，方便先检查修改再按回车发送',
                  'When off, transcript fills the input box so you can edit before sending',
                )}
              </small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.sttAutoSend}
              onChange={e => update({ sttAutoSend: e.target.checked })}
            />
          </label>

          <label className="settingRow">
            <div>
              <span>{L('说话/点击麦克风即时打断（Voice Barge-In）', 'Instant Voice Barge-In')}</span>
              <small>
                {L(
                  'Ordis 正在生成或朗读时，直接点击麦克风或唤醒即可立刻停止当前播报并收听新指令',
                  'Clicking the mic or triggering wake phrase while Ordis is speaking/generating immediately interrupts and listens',
                )}
              </small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.bargeInEnabled !== false}
              onChange={e => update({ bargeInEnabled: e.target.checked })}
            />
          </label>

          <label className="settingRow">
            <div>
              <span>{L('免提语音唤醒词（"Hey Ordis" / "奥迪斯"）', 'Hands-Free Wake Phrase ("Hey Ordis" / "奥迪斯")')}</span>
              <small>
                {L(
                  '默认关闭。开启后在桌面伴侣待命时连续监听唤醒词并启用回声消除；检测到 Discord/语音频道时自动暂停',
                  'Off by default. Continuously listens for "Hey Ordis" / "Ordis" with echo cancellation and auto-pauses during voice chat',
                )}
              </small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.wakeWordEnabled === true}
              onChange={e => update({ wakeWordEnabled: e.target.checked })}
            />
          </label>

          {(prefs.sttProvider === 'sherpa_onnx_local' ||
            prefs.sttProvider === 'whisper_api' ||
            prefs.sttProvider === 'gemini_transcribe') && (
            <>
              <label className="settingRow">
                <div>
                  <span>{L('VAD 静音自动结束录音', 'VAD Auto-Stop on Silence')}</span>
                  <small>
                    {L(
                      '实时检测人声能量，说完停顿超过阈值后自动停止录音并开始转写',
                      'Detects voice activity via AudioWorklet RMS and auto-stops after trailing silence',
                    )}
                  </small>
                </div>
                <input
                  type="checkbox"
                  role="switch"
                  checked={prefs.vadEnabled}
                  onChange={e => update({ vadEnabled: e.target.checked })}
                />
              </label>

              {prefs.vadEnabled && (
                <div className="ordisVoiceSliders">
                  <label className="ordisVoiceSliderItem">
                    <span>
                      {L('静音停顿阈值', 'Silence Threshold')} <b>{(prefs.vadSilenceMs / 1000).toFixed(1)}s</b>
                    </span>
                    <input
                      type="range"
                      min={400}
                      max={3500}
                      step={100}
                      value={prefs.vadSilenceMs}
                      onChange={e => update({ vadSilenceMs: Number(e.target.value) })}
                    />
                  </label>
                </div>
              )}

              {prefs.sttProvider === 'sherpa_onnx_local' && (
                <div className="ordisVoiceEngineCard" style={{ marginTop: 6 }}>
                  <div className="ordisVoiceEngineHead">
                    <div>
                      <strong>{L('SenseVoice 离线识别', 'SenseVoice Offline STT')}</strong>
                      <span className="ordisChoreoBadge">
                        {voicePackStatus?.downloading
                          ? `${Math.round(voicePackStatus.progressPct)}%`
                          : voicePackStatus?.sttInstalled
                            ? L('已就绪', 'Ready')
                            : L('未安装 · 189 MB', 'Not Installed · 189 MB')}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {!voicePackStatus?.sttInstalled && (
                        <>
                          <button
                            type="button"
                            className="ordisSettingsResetBtn"
                            disabled={voicePackBusy !== null || Boolean(voicePackStatus?.downloading)}
                            onClick={() => void handleDownloadVoicePack('stt', 'cn_mirror')}
                          >
                            {voicePackBusy === 'stt' || voicePackStatus?.downloading ? (
                              <Loader2 size={12} className="ordisSpin" aria-hidden="true" />
                            ) : (
                              <Download size={12} aria-hidden="true" />
                            )}
                            <span>{L('下载（国内镜像）', 'Download (CN Mirror)')}</span>
                          </button>
                          <button
                            type="button"
                            className="ordisSettingsResetBtn"
                            disabled={voicePackBusy !== null || Boolean(voicePackStatus?.downloading)}
                            onClick={() => void handleDownloadVoicePack('stt', 'github')}
                          >
                            <Download size={12} aria-hidden="true" />
                            <span>{L('GitHub', 'GitHub')}</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="ordisSettingsResetBtn"
                        disabled={probing === 'stt'}
                        onClick={() => void handleProbe('stt')}
                      >
                        {probing === 'stt' ? (
                          <Loader2 size={12} className="ordisSpin" aria-hidden="true" />
                        ) : (
                          <Activity size={12} aria-hidden="true" />
                        )}
                        <span>{L('检测', 'Check')}</span>
                      </button>
                    </div>
                  </div>
                  <small className="ordisVoiceEngineHint">
                    {voicePackStatus?.downloading
                      ? `${voicePackStageText(voicePackStatus.stageLabel)} · ${Math.round(voicePackStatus.progressPct)}%`
                      : voicePackStatus?.sttInstalled
                        ? L('本地 CPU 离线转写，支持中英混说。', 'Offline CPU transcription with bilingual support.')
                        : L('点击下载即可离线使用，无需密钥。', 'Download once to transcribe offline with no API key.')}
                  </small>
                </div>
              )}

              {(prefs.sttProvider === 'whisper_api' || prefs.sttProvider === 'gemini_transcribe') && (
              <div className="ordisVoiceApiGrid">
                {prefs.sttProvider === 'whisper_api' && (
                  <div
                    className="ordisVoicePresetRow"
                    role="group"
                    aria-label={L('STT 快捷预设', 'STT Quick Presets')}
                  >
                    {ORDIS_STT_PRESETS.map(preset => {
                      const active =
                        prefs.sttBaseUrl.trim().replace(/\/+$/, '') === preset.baseUrl.replace(/\/+$/, '') &&
                        prefs.sttModel.trim() === preset.model;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          className={`ordisVoicePresetChip${active ? ' is-active' : ''}`}
                          onClick={() => update({ sttBaseUrl: preset.baseUrl, sttModel: preset.model })}
                        >
                          {en ? preset.labelEn : preset.labelZh}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="ordisFieldGrid2">
                  <div className="ordisVoiceField">
                    <label>
                      {prefs.sttProvider === 'gemini_transcribe'
                        ? L('Gemini API 地址', 'Gemini API Base URL')
                        : L('Whisper 接口地址', 'Whisper Base URL')}
                    </label>
                    <input
                      type="text"
                      className="ordisFoundrySearchInput"
                      value={prefs.sttBaseUrl}
                      onChange={e => update({ sttBaseUrl: e.target.value })}
                      placeholder={
                        prefs.sttProvider === 'gemini_transcribe'
                          ? GEMINI_API_DEFAULT_BASE_URL
                          : 'http://127.0.0.1:8000/v1'
                      }
                    />
                  </div>
                  <div className="ordisVoiceField">
                    <label>{L('模型名称', 'Model')}</label>
                    <input
                      type="text"
                      className="ordisFoundrySearchInput"
                      value={prefs.sttModel}
                      onChange={e => update({ sttModel: e.target.value })}
                      placeholder={
                        prefs.sttProvider === 'gemini_transcribe'
                          ? GEMINI_STT_DEFAULT_MODEL
                          : 'whisper-1'
                      }
                    />
                  </div>
                </div>
                {prefs.sttProvider === 'gemini_transcribe' && (
                  <p className="ordisVoiceWarnNote" role="note">
                    {sttReusesGoogleKey
                      ? L('已复用 AI 设置中的 Google 密钥。', 'Reusing Google key from AI settings.')
                      : L('可复用 AI 设置中的 Google 密钥，或在下方单独填写。', 'Reuses your Google AI key, or set a dedicated key below.')}
                  </p>
                )}
                <div className="ordisVoiceKeyRow">
                  <input
                    type="password"
                    className="ordisFoundrySearchInput"
                    value={sttKeyDraft}
                    onChange={e => setSttKeyDraft(e.target.value)}
                    placeholder={
                      hasSttKey
                        ? L('已保存专用密钥', 'Dedicated key saved')
                        : sttReusesGoogleKey
                          ? L('已复用 Google 密钥（留空即可）', 'Reusing Google key (optional)')
                          : prefs.sttProvider === 'gemini_transcribe'
                            ? L('输入 Gemini API Key', 'Enter Gemini API Key')
                            : L('本地服务可留空；云端填写 API Key', 'Optional for local; required for cloud')
                    }
                  />
                  <button
                    type="button"
                    className="ordisSettingsResetBtn"
                    disabled={savingKey === 'stt' || !sttKeyDraft.trim()}
                    onClick={() => void handleSaveKey('stt')}
                  >
                    <KeyRound size={12} aria-hidden="true" />
                    <span>{L('保存密钥', 'Save Key')}</span>
                  </button>
                  {hasSttKey && (
                    <button
                      type="button"
                      className="ordisSettingsResetBtn is-danger"
                      onClick={() => void handleClearKey('stt')}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="ordisSettingsResetBtn"
                    disabled={probing === 'stt'}
                    onClick={() => void handleProbe('stt')}
                  >
                    {probing === 'stt' ? (
                      <Loader2 size={12} className="ordisSpin" aria-hidden="true" />
                    ) : (
                      <Activity size={12} aria-hidden="true" />
                    )}
                    <span>{L('检测连通', 'Ping')}</span>
                  </button>
                </div>
              </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TTS Section */}
      <label className="settingRow" style={{ marginTop: 10 }}>
        <div>
          <span>
            <Volume2 size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
            {L('启用语音回复 (TTS)', 'Enable Voice Replies (TTS)')}
          </span>
          <small>
            {L(
              '支持本地离线语音包、Windows SAPI、本地 Sidecar 及云端 TTS',
              'Supports offline voice pack, Windows SAPI, local sidecar, and cloud TTS',
            )}
          </small>
        </div>
        <input
          type="checkbox"
          role="switch"
          checked={prefs.ttsEnabled}
          onChange={e => update({ ttsEnabled: e.target.checked })}
        />
      </label>

      {prefs.ttsEnabled && (
        <div className="ordisVoiceSubPanel">
          <div className={prefs.ttsProvider !== 'windows_sapi' ? 'ordisFieldGrid2' : 'ordisVoiceField'}>
            <div className="ordisVoiceField">
              <label>{L('语音合成引擎 (TTS)', 'TTS Provider')}</label>
              <ThemeSelect
                label={L('语音合成引擎', 'TTS Provider')}
                value={prefs.ttsProvider}
                options={[
                  [
                    'ordis_voice_local',
                    L(
                      'Ordis 本地双态语音服务（NDJSON 流式 + 故障音 DSP）',
                      'Ordis Dual-State Voice Sidecar (NDJSON + Glitch DSP)',
                    ),
                  ],
                  [
                    'windows_sapi',
                    L(
                      'Windows 内置 SAPI（零配置离线 + 中枢滤波）',
                      'Windows Built-in SAPI (Zero-Config Offline + Cephalon DSP)',
                    ),
                  ],
                  [
                    'sherpa_onnx_local',
                    L('Sherpa-ONNX 离线神经语音（Kokoro）', 'Sherpa-ONNX Offline Neural (Kokoro)'),
                  ],
                  [
                    'fish_speech_local',
                    L('本地 Fish Speech 服务', 'Local Fish Speech Server'),
                  ],
                  [
                    'gemini_tts',
                    'Google Gemini 3.8 TTS',
                  ],
                  [
                    'openai_tts',
                    L('OpenAI / 硅基流动兼容 API', 'OpenAI / SiliconFlow Compatible API'),
                  ],
                ]}
                onChange={v => update(buildTtsProviderSwitchPatch(v as OrdisTtsProvider))}
              />
            </div>

            {prefs.ttsProvider !== 'windows_sapi' && (
              <div className="ordisVoiceField">
                <label>
                  {prefs.ttsProvider === 'ordis_voice_local'
                    ? L('中枢 DSP 预设（Preset）', 'Cephalon DSP Preset')
                    : prefs.ttsProvider === 'gemini_tts'
                      ? L('Gemini 预置音色（支持自定义 voice_ ID）', 'Gemini Studio Voice')
                      : prefs.ttsProvider === 'fish_speech_local'
                        ? L('参考音色 ID（reference_id，可选）', 'Reference Voice ID (optional)')
                        : L('音色 Voice ID', 'Voice ID')}
                </label>
                {prefs.ttsProvider === 'ordis_voice_local' ? (
                  <ThemeSelect
                    label={L('中枢 DSP 预设', 'Cephalon DSP Preset')}
                    value={prefs.ttsModel || 'cloned_enhance'}
                    options={[
                      ['cloned_enhance', L('cloned_enhance（推荐 · 拟真增强）', 'cloned_enhance (Recommended)')],
                      ['raw_sculpt', L('raw_sculpt（强中枢金属雕刻）', 'raw_sculpt (Heavy Cephalon Sculpt)')],
                      ['bypass', L('bypass（原始直出）', 'bypass (Dry / No DSP)')],
                    ]}
                    onChange={v => update({ ttsModel: v })}
                  />
                ) : prefs.ttsProvider === 'gemini_tts' ? (
                  <ThemeSelect
                    label={L('Gemini 预置音色', 'Gemini Studio Voice')}
                    value={prefs.ttsVoice || GEMINI_TTS_DEFAULT_VOICE}
                    options={[
                      ...GEMINI_TTS_PREBUILT_VOICES.map(
                        v => [v.id, en ? v.labelEn : v.labelZh] as [string, string],
                      ),
                      ...(prefs.ttsVoice &&
                      !GEMINI_TTS_PREBUILT_VOICES.some(v => v.id === prefs.ttsVoice)
                        ? [[prefs.ttsVoice, prefs.ttsVoice] as [string, string]]
                        : []),
                    ]}
                    onChange={v => update({ ttsVoice: v })}
                  />
                ) : managedOfflineSherpa ? (
                  <ThemeSelect
                    label={L('Kokoro 离线音色', 'Kokoro Offline Voice')}
                    value={prefs.ttsVoice}
                    options={[
                      ...KOKORO_OFFLINE_VOICES.map(
                        v => [v.id, en ? v.labelEn : v.labelZh] as [string, string],
                      ),
                      ...(prefs.ttsVoice &&
                      !KOKORO_OFFLINE_VOICES.some(v => v.id === prefs.ttsVoice)
                        ? [[prefs.ttsVoice, `Speaker #${prefs.ttsVoice}`] as [string, string]]
                        : []),
                    ]}
                    onChange={v => update({ ttsVoice: v })}
                  />
                ) : (
                  <input
                    type="text"
                    className="ordisFoundrySearchInput"
                    value={prefs.ttsVoice}
                    onChange={e => update({ ttsVoice: e.target.value })}
                    placeholder={
                      prefs.ttsProvider === 'fish_speech_local'
                        ? 'ordis'
                        : prefs.ttsProvider === 'sherpa_onnx_local'
                          ? '0'
                          : 'fishaudio/fish-speech-1.5:alex'
                    }
                  />
                )}
              </div>
            )}
          </div>

          {/* One-click Sidecar Lifecycle Controls for ordis_voice_local */}
          {prefs.ttsProvider === 'ordis_voice_local' && (
            <div className="ordisVoiceEngineCard" style={{ marginTop: 8 }}>
              <div className="ordisVoiceEngineHead">
                <div>
                  <strong>{L('Ordis 本地语音 Sidecar 状态', 'Ordis Voice Sidecar Status')}</strong>
                  <span className="ordisChoreoBadge">
                    {sidecarStatus?.healthy
                      ? L('运行中', 'Running')
                      : sidecarStatus?.running
                        ? L('启动中', 'Starting')
                        : L('未运行', 'Stopped')}
                    {sidecarStatus?.pid ? ` · PID ${sidecarStatus.pid}` : ''}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="ordisSettingsResetBtn"
                    disabled={sidecarBusy !== null}
                    onClick={() => void handleSidecarAction('start')}
                  >
                    {sidecarBusy === 'start' ? (
                      <Loader2 size={12} className="ordisSpin" aria-hidden="true" />
                    ) : (
                      <Play size={12} aria-hidden="true" />
                    )}
                    <span>{L('启动服务', 'Start Sidecar')}</span>
                  </button>
                  <button
                    type="button"
                    className="ordisSettingsResetBtn"
                    disabled={sidecarBusy !== null || !sidecarStatus?.running}
                    onClick={() => void handleSidecarAction('stop')}
                  >
                    {sidecarBusy === 'stop' ? (
                      <Loader2 size={12} className="ordisSpin" aria-hidden="true" />
                    ) : (
                      <Square size={12} aria-hidden="true" />
                    )}
                    <span>{L('停止服务', 'Stop')}</span>
                  </button>
                  <button
                    type="button"
                    className="ordisSettingsResetBtn"
                    disabled={sidecarBusy !== null}
                    onClick={() => void refreshSidecar()}
                  >
                    <RefreshCw
                      size={12}
                      className={sidecarBusy === 'status' ? 'ordisSpin' : ''}
                      aria-hidden="true"
                    />
                    <span>{L('刷新', 'Refresh')}</span>
                  </button>
                </div>
              </div>
              <small className="ordisVoiceEngineHint">
                {sidecarStatus?.error
                  ? sidecarStatus.error
                  : L(
                      '支持自动生成会话级 Bearer Token 与 /api/synthesize/stream 逐段 NDJSON 实时流式播放。',
                      'Uses per-session Bearer auth and gapless /api/synthesize/stream NDJSON frame playback.',
                    )}
              </small>
            </div>
          )}

          {(prefs.ttsProvider === 'ordis_voice_local' ||
            prefs.ttsProvider === 'windows_sapi' ||
            prefs.ttsProvider === 'sherpa_onnx_local' ||
            isCloudTtsProvider(prefs.ttsProvider)) && (
            <div className="ordisVoiceEngineCard" style={{ marginTop: 8 }}>
              <div className="ordisVoiceEngineHead">
                <div>
                  <strong>{L('离线语音包（Sherpa-ONNX）', 'Offline Voice Pack (Sherpa-ONNX)')}</strong>
                  <span className="ordisChoreoBadge">
                    {voicePackStatus?.downloading
                      ? `${Math.round(voicePackStatus.progressPct)}%`
                      : voicePackStatus?.ttsInstalled && voicePackStatus?.sttInstalled
                        ? L(
                            `已就绪${voicePackStatus.totalBytes > 0 ? ` · ${(voicePackStatus.totalBytes / (1024 * 1024)).toFixed(0)} MB` : ''}`,
                            `Ready${voicePackStatus.totalBytes > 0 ? ` · ${(voicePackStatus.totalBytes / (1024 * 1024)).toFixed(0)} MB` : ''}`,
                          )
                        : voicePackStatus?.ttsInstalled
                          ? L(
                              `TTS 已就绪${voicePackStatus.totalBytes > 0 ? ` · ${(voicePackStatus.totalBytes / (1024 * 1024)).toFixed(0)} MB` : ''}`,
                              `TTS Ready${voicePackStatus.totalBytes > 0 ? ` · ${(voicePackStatus.totalBytes / (1024 * 1024)).toFixed(0)} MB` : ''}`,
                            )
                          : voicePackStatus?.sttInstalled
                            ? L(
                                `STT 已就绪${voicePackStatus.totalBytes > 0 ? ` · ${(voicePackStatus.totalBytes / (1024 * 1024)).toFixed(0)} MB` : ''}`,
                                `STT Ready${voicePackStatus.totalBytes > 0 ? ` · ${(voicePackStatus.totalBytes / (1024 * 1024)).toFixed(0)} MB` : ''}`,
                              )
                            : L('未安装', 'Not Installed')}
                  </span>
                </div>
                <div
                  className="ordisVoicePresetRow"
                  role="group"
                  aria-label={L('下载源', 'Mirror')}
                  style={{ margin: 0 }}
                >
                  <button
                    type="button"
                    className={`ordisVoicePresetChip${voicePackMirror === 'cn_mirror' ? ' is-active' : ''}`}
                    disabled={Boolean(voicePackStatus?.downloading)}
                    onClick={() => setVoicePackMirror('cn_mirror')}
                  >
                    {L('国内镜像', 'CN Mirror')}
                  </button>
                  <button
                    type="button"
                    className={`ordisVoicePresetChip${voicePackMirror === 'github' ? ' is-active' : ''}`}
                    disabled={Boolean(voicePackStatus?.downloading)}
                    onClick={() => setVoicePackMirror('github')}
                  >
                    GitHub
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                <span className="ordisChoreoBadge">
                  {voicePackStatus?.runtimeInstalled
                    ? L('✓ 运行时', '✓ Runtime')
                    : L('○ 运行时 · 31 MB', '○ Runtime · 31 MB')}
                </span>
                <span className="ordisChoreoBadge">
                  {voicePackStatus?.ttsInstalled
                    ? L('✓ Kokoro TTS', '✓ Kokoro TTS')
                    : L('○ Kokoro TTS · 140 MB', '○ Kokoro TTS · 140 MB')}
                </span>
                <span className="ordisChoreoBadge">
                  {voicePackStatus?.sttInstalled
                    ? L('✓ SenseVoice 识别', '✓ SenseVoice STT')
                    : L('○ SenseVoice 识别 · 158 MB', '○ SenseVoice STT · 158 MB')}
                </span>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                {!(voicePackStatus?.ttsInstalled && voicePackStatus?.sttInstalled) && (
                  <button
                    type="button"
                    className="ordisSettingsResetBtn"
                    disabled={voicePackBusy !== null || Boolean(voicePackStatus?.downloading)}
                    onClick={() => void handleDownloadVoicePack('full')}
                  >
                    {voicePackBusy === 'full' || voicePackStatus?.downloading ? (
                      <Loader2 size={12} className="ordisSpin" aria-hidden="true" />
                    ) : (
                      <Download size={12} aria-hidden="true" />
                    )}
                    <span>{L('下载完整包（329 MB）', 'Download Full (329 MB)')}</span>
                  </button>
                )}
                {!voicePackStatus?.ttsInstalled && (
                  <button
                    type="button"
                    className="ordisSettingsResetBtn"
                    disabled={voicePackBusy !== null || Boolean(voicePackStatus?.downloading)}
                    onClick={() => void handleDownloadVoicePack('tts')}
                  >
                    {voicePackBusy === 'tts' ? (
                      <Loader2 size={12} className="ordisSpin" aria-hidden="true" />
                    ) : (
                      <Download size={12} aria-hidden="true" />
                    )}
                    <span>{L('仅 TTS（170 MB）', 'TTS Only (170 MB)')}</span>
                  </button>
                )}
                {!voicePackStatus?.sttInstalled && (
                  <button
                    type="button"
                    className="ordisSettingsResetBtn"
                    disabled={voicePackBusy !== null || Boolean(voicePackStatus?.downloading)}
                    onClick={() => void handleDownloadVoicePack('stt')}
                  >
                    {voicePackBusy === 'stt' ? (
                      <Loader2 size={12} className="ordisSpin" aria-hidden="true" />
                    ) : (
                      <Download size={12} aria-hidden="true" />
                    )}
                    <span>{L('仅识别（189 MB）', 'STT Only (189 MB)')}</span>
                  </button>
                )}
                {voicePackStatus?.ttsInstalled && prefs.ttsProvider !== 'sherpa_onnx_local' && (
                  <button
                    type="button"
                    className="ordisSettingsResetBtn"
                    onClick={() => update(buildTtsProviderSwitchPatch('sherpa_onnx_local'))}
                  >
                    <Volume2 size={12} aria-hidden="true" />
                    <span>{L('启用离线 TTS', 'Use Offline TTS')}</span>
                  </button>
                )}
                {(voicePackStatus?.installed || voicePackStatus?.runtimeInstalled) && (
                  <button
                    type="button"
                    className="ordisSettingsResetBtn is-danger"
                    disabled={voicePackBusy !== null || Boolean(voicePackStatus?.downloading)}
                    onClick={() => void handleRemoveVoicePack()}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                    <span>{L('移除', 'Remove')}</span>
                  </button>
                )}
              </div>

              <small className="ordisVoiceEngineHint" style={{ marginTop: 6, display: 'block' }}>
                {voicePackStatus?.error
                  ? localizeBackendError(voicePackStatus.error, lang)
                  : voicePackStatus?.downloading
                    ? `${voicePackStageText(voicePackStatus.stageLabel)} · ${Math.round(voicePackStatus.progressPct)}%`
                    : voicePackStatus?.ttsInstalled || voicePackStatus?.sttInstalled
                      ? voicePackStatus.packDir || 'voice-packs/sherpa-onnx'
                      : L('纯 CPU 离线运行，支持中英双语合成与识别。', 'Offline CPU inference for bilingual TTS & STT.')}
              </small>
            </div>
          )}

          {prefs.ttsProvider === 'windows_sapi' && (
            <p className="ordisVoiceWarnNote" role="note">
              {L(
                '直接调用 Windows 系统语音，无需下载模型或填写密钥。',
                'Uses Windows built-in speech with no model download or API key.',
              )}
            </p>
          )}

          {prefs.ttsProvider === 'gemini_tts' && (
            <p className="ordisVoiceWarnNote" role="note">
              {ttsReusesGoogleKey
                ? L('已复用 AI 设置中的 Google 密钥。', 'Reusing Google key from AI settings.')
                : L('可复用 AI 设置中的 Google 密钥，或在下方单独填写。', 'Reuses your Google AI key, or set a dedicated key below.')}
            </p>
          )}

          {showTtsNetworkFields && (
            <div className="ordisVoiceApiGrid">
              <div
                className={
                  prefs.ttsProvider === 'openai_tts' ||
                  prefs.ttsProvider === 'sherpa_onnx_local' ||
                  prefs.ttsProvider === 'gemini_tts'
                    ? 'ordisFieldGrid2'
                    : 'ordisVoiceField'
                }
              >
                <div className="ordisVoiceField">
                  <label>
                    {prefs.ttsProvider === 'gemini_tts'
                      ? L('Gemini API 地址', 'Gemini API Base URL')
                      : L('TTS 接口地址', 'TTS Base URL')}
                  </label>
                  <input
                    type="text"
                    className="ordisFoundrySearchInput"
                    value={prefs.ttsBaseUrl}
                    onChange={e => update({ ttsBaseUrl: e.target.value })}
                    placeholder={
                      prefs.ttsProvider === 'ordis_voice_local'
                        ? 'http://127.0.0.1:8789'
                        : prefs.ttsProvider === 'sherpa_onnx_local'
                          ? 'http://127.0.0.1:8790/v1'
                          : prefs.ttsProvider === 'gemini_tts'
                            ? GEMINI_API_DEFAULT_BASE_URL
                            : prefs.ttsProvider === 'fish_speech_local'
                              ? 'http://127.0.0.1:8080'
                              : 'https://api.siliconflow.cn/v1'
                    }
                  />
                </div>
                {prefs.ttsProvider === 'gemini_tts' ? (
                  <div className="ordisVoiceField">
                    <label>{L('Gemini TTS 模型', 'Gemini TTS Model')}</label>
                    <ThemeSelect
                      label={L('Gemini TTS 模型', 'Gemini TTS Model')}
                      value={prefs.ttsModel || GEMINI_TTS_DEFAULT_MODEL}
                      options={[
                        ...GEMINI_TTS_MODELS.map(
                          m => [m.id, en ? m.labelEn : m.labelZh] as [string, string],
                        ),
                        ...(prefs.ttsModel && !GEMINI_TTS_MODELS.some(m => m.id === prefs.ttsModel)
                          ? [[prefs.ttsModel, prefs.ttsModel] as [string, string]]
                          : []),
                      ]}
                      onChange={v => update({ ttsModel: v })}
                    />
                  </div>
                ) : (prefs.ttsProvider === 'openai_tts' || prefs.ttsProvider === 'sherpa_onnx_local') && (
                  <div className="ordisVoiceField">
                    <label>{L('TTS 模型', 'TTS Model')}</label>
                    <input
                      type="text"
                      className="ordisFoundrySearchInput"
                      value={prefs.ttsModel}
                      onChange={e => update({ ttsModel: e.target.value })}
                      placeholder={
                        prefs.ttsProvider === 'sherpa_onnx_local'
                          ? 'vits-melo-tts-zh_en'
                          : 'tts-1 / fishaudio/fish-speech-1.5'
                      }
                    />
                  </div>
                )}
              </div>

              <div className="ordisVoiceKeyRow">
                <input
                  type="password"
                  className="ordisFoundrySearchInput"
                  value={ttsKeyDraft}
                  onChange={e => setTtsKeyDraft(e.target.value)}
                  placeholder={
                    hasTtsKey
                      ? L('已保存专用密钥', 'Dedicated key saved')
                      : ttsReusesGoogleKey
                        ? L('已复用 Google 密钥（留空即可）', 'Reusing Google key (optional)')
                        : prefs.ttsProvider === 'gemini_tts'
                          ? L('输入 Gemini API Key', 'Enter Gemini API Key')
                          : L('本地服务可留空；云端填写 API Key', 'Optional for local; required for cloud')
                  }
                />
                <button
                  type="button"
                  className="ordisSettingsResetBtn"
                  disabled={savingKey === 'tts' || !ttsKeyDraft.trim()}
                  onClick={() => void handleSaveKey('tts')}
                >
                  <KeyRound size={12} aria-hidden="true" />
                  <span>{L('保存密钥', 'Save Key')}</span>
                </button>
                {hasTtsKey && (
                  <button
                    type="button"
                    className="ordisSettingsResetBtn is-danger"
                    onClick={() => void handleClearKey('tts')}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className="ordisSettingsResetBtn"
                  disabled={probing === 'tts'}
                  onClick={() => void handleProbe('tts')}
                >
                  {probing === 'tts' ? (
                    <Loader2 size={12} className="ordisSpin" aria-hidden="true" />
                  ) : (
                    <Activity size={12} aria-hidden="true" />
                  )}
                  <span>{L('检测连通', 'Ping')}</span>
                </button>
              </div>
            </div>
          )}

          {isCloudTtsProvider(prefs.ttsProvider) && (
            <label className="settingRow" style={{ marginTop: 6 }}>
              <div>
                <span>{L('云端异常时回退本地语音', 'Fallback to Local Voice on Error')}</span>
                <small>
                  {L(
                    '限流、断网或未配密钥时，优先使用离线 Sherpa-ONNX，其次系统 SAPI',
                    'Uses offline Sherpa-ONNX first, then Windows SAPI on rate limit or network error',
                  )}
                </small>
              </div>
              <input
                type="checkbox"
                role="switch"
                checked={prefs.ttsCloudFallbackLocal !== false}
                onChange={e => update({ ttsCloudFallbackLocal: e.target.checked })}
              />
            </label>
          )}

          {/* Audio Output Device Picker */}
          <div className="ordisVoiceField" style={{ marginTop: 8 }}>
            <label>{L('音频输出设备（扬声器 / 耳机）', 'Audio Output Device (Speaker / Headset)')}</label>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <div style={{ flex: 1 }}>
                <ThemeSelect
                  label={L('音频输出设备', 'Audio Output Device')}
                  value={prefs.ttsOutputDeviceId}
                  options={outputDeviceOptions}
                  onChange={v => update({ ttsOutputDeviceId: v })}
                />
              </div>
              <button
                type="button"
                className="ordisSettingsResetBtn"
                disabled={loadingDevices}
                title={L('刷新音频设备列表', 'Refresh audio devices')}
                onClick={() => void refreshDevices()}
              >
                <RefreshCw size={12} className={loadingDevices ? 'ordisSpin' : ''} aria-hidden="true" />
              </button>
            </div>
            {!sinkIdSupported && (
              <small>
                {L(
                  '当前 WebView 不支持指定独立输出设备，将跟随系统默认播放设备。',
                  'Custom output sink routing is not supported in this runtime; using system default.',
                )}
              </small>
            )}
          </div>

          {/* Speed, Pitch, Volume Sliders */}
          <div className="ordisVoiceSliders">
            <label className="ordisVoiceSliderItem">
              <span>
                {L('语速', 'Speed')} <b>{prefs.ttsRate.toFixed(2)}×</b>
              </span>
              <input
                type="range"
                min={0.65}
                max={1.5}
                step={0.05}
                value={prefs.ttsRate}
                onChange={e => update({ ttsRate: Number(e.target.value) })}
              />
            </label>
            <label className="ordisVoiceSliderItem">
              <span>
                {L('音调', 'Pitch')} <b>{prefs.ttsPitch.toFixed(2)}×</b>
              </span>
              <input
                type="range"
                min={0.6}
                max={1.5}
                step={0.02}
                value={prefs.ttsPitch}
                onChange={e => update({ ttsPitch: Number(e.target.value) })}
              />
            </label>
            <label className="ordisVoiceSliderItem">
              <span>
                {L('音量', 'Volume')} <b>{Math.round(prefs.ttsVolume * 100)}%</b>
              </span>
              <input
                type="range"
                min={0.1}
                max={1.0}
                step={0.05}
                value={prefs.ttsVolume}
                onChange={e => update({ ttsVolume: Number(e.target.value) })}
              />
            </label>
          </div>

          <label className="settingRow">
            <div>
              <span>{L('自动朗读 Ordis 的 AI 回复', 'Auto-speak Ordis AI replies')}</span>
              <small>
                {L(
                  '关闭时仅在点击气泡上的朗读按钮时播报；播报时 Rive 守护形态本地 60fps 实时同步声波口型',
                  'When off, speak only when clicking the play button on a reply; syncs 60fps local Rive vocal optics',
                )}
              </small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.ttsAutoReadReplies}
              onChange={e => update({ ttsAutoReadReplies: e.target.checked })}
            />
          </label>

          <label className="settingRow">
            <div>
              <span>{L('中枢通讯滤波（Ordis 腔调音效）', 'Cephalon Comms DSP Filter')}</span>
              <small>
                {L(
                  '通过 Web Audio 实时添加轻微轨道器通讯频段滤波与全息泛音，让任意 TTS 音色更有中枢质感',
                  'Applies subtle Orbiter comms bandpass & holographic shimmer to TTS playback',
                )}
              </small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.ttsCephalonFilter}
              onChange={e => update({ ttsCephalonFilter: e.target.checked })}
            />
          </label>

          <label className="settingRow">
            <div>
              <span>{L('播报时自动压低游戏与提示音效（Audio Ducking）', 'Duck Warframe & App Audio While Speaking')}</span>
              <small>
                {L(
                  'Ordis 说话时通过 Windows WASAPI 柔和压低 Warframe 音量并衰减应用提示音，说完自动恢复',
                  'Softly attenuates Warframe (via WASAPI) and in-app SFX while Ordis speaks, then restores smoothly',
                )}
              </small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.duckGameAudio}
              onChange={e => update({ duckGameAudio: e.target.checked })}
            />
          </label>

          <label className="settingRow">
            <div>
              <span>{L('慢工具语音过渡提示（Fast Reflex Ack）', 'Fast Reflex Voice Acknowledgement')}</span>
              <small>
                {L(
                  '语音提问触发耗时超过 1 秒的工具查询时，立即播报一句缓存短语过渡，减少等待静默感',
                  'Plays a cached short acknowledgement when a voice-initiated tool call takes longer than ~1s',
                )}
              </small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.fastReflexEnabled !== false}
              onChange={e => update({ fastReflexEnabled: e.target.checked })}
            />
          </label>

          <label className="settingRow">
            <div>
              <span>{L('检测到 Discord / 语音开黑时自动静音播报', 'Auto-Mute During Discord / Voice Chat')}</span>
              <small>
                {L(
                  '当检测到活跃的语音频道（Discord / TeamSpeak 等）时自动跳过 Ordis 语音播报，避免打断队友沟通',
                  'Automatically skips Ordis TTS playback when an active Discord/squad voice session is detected',
                )}
              </small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={prefs.muteOnVoiceChat}
              onChange={e => update({ muteOnVoiceChat: e.target.checked })}
            />
          </label>

          <p className="ordisVoiceWarnNote" role="note" style={{ marginTop: 8 }}>
            {L(
              '语音版权合规说明：应用默认仅使用本地 Windows SAPI 系统语音或原创合成音色；任何第三方参考音色或自定义克隆音频均需由用户自行提供并承担合法授权责任，TennoLedger 不内置、不分发任何受版权保护的游戏原声语音素材。',
              'Voice IP Compliance: TennoLedger defaults to local Windows SAPI and original synthetic presets. Any custom voice cloning references are strictly user-supplied; TennoLedger does not bundle or distribute copyrighted game voice assets.',
            )}
          </p>
        </div>
      )}

      {/* Optional On-Demand Downloadable Voice Packs Drawer */}
      <details className="ordisWebSearchDetails ordisVoiceDownloads">
        <summary>
          <span className="ordisWebSearchSummaryLeft">
            <Download size={14} aria-hidden="true" />
            <span>{L('按需下载本地语音引擎包（Ordis Sidecar / Sherpa-ONNX / Fish Speech / Whisper）', 'Optional On-Demand Voice Engines (Sidecar / Sherpa-ONNX / Fish Speech / Whisper)')}</span>
            <small>{L('独立下载，主程序保持轻量', 'Downloaded separately to keep installer small')}</small>
          </span>
          <ChevronDown size={15} className="ordisWebSearchChevron" aria-hidden="true" />
        </summary>
        <div className="ordisWebSearchBody">
          {ORDIS_VOICE_OPTIONAL_ENGINES.map(engine => (
            <div key={engine.id} className="ordisVoiceEngineCard">
              <div className="ordisVoiceEngineHead">
                <div>
                  <strong>{en ? engine.titleEn : engine.titleZh}</strong>
                  <span className="ordisChoreoBadge">{engine.sizeBadge}</span>
                </div>
                <button
                  type="button"
                  className="ordisSettingsResetBtn"
                  onClick={() => void handleOpenDownloadUrl(engine.downloadUrl)}
                >
                  <ExternalLink size={12} aria-hidden="true" />
                  <span>{L('获取 / 下载', 'Download / Docs')}</span>
                </button>
              </div>
              <p className="ordisVoiceEngineSummary">{en ? engine.summaryEn : engine.summaryZh}</p>
              <small className="ordisVoiceEngineHint">{en ? engine.launchHintEn : engine.launchHintZh}</small>
            </div>
          ))}
        </div>
      </details>

      {statusMsg && (
        <p className="settingsHint ordisAiPackFeedback" role="status">
          {statusMsg}
        </p>
      )}
      {errorMsg && (
        <p className="settingsHint ordisAiPackError" role="alert">
          {errorMsg}
        </p>
      )}
    </section>
  );
}
