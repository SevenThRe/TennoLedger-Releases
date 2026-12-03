import { useEffect, useState } from 'react';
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
import ThemeSelect from './ThemeSelect';
import {
  ORDIS_VOICE_OPTIONAL_ENGINES,
  ORDIS_VOICE_STT_KEY_PROFILE,
  ORDIS_VOICE_TTS_KEY_PROFILE,
  type OrdisSttLang,
  type OrdisSttProvider,
  type OrdisTtsProvider,
} from './ordisVoiceModel';
import {
  listSystemSpeechVoices,
  probeLocalVoiceService,
  speakOrdisText,
  stopOrdisSpeech,
} from './ordisVoiceRuntime';
import { useOrdisVoicePrefs, useOrdisVoiceSpeaking } from './useOrdisVoicePrefs';

export default function OrdisVoiceSettings() {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const lang: 'zh' | 'en' = en ? 'en' : 'zh';
  const L = (zh: string, english: string) => (en ? english : zh);

  const { prefs, update, reset } = useOrdisVoicePrefs();
  const speaking = useOrdisVoiceSpeaking();
  const [systemVoices, setSystemVoices] = useState<SpeechSynthesisVoice[]>(listSystemSpeechVoices);
  const [savedProfiles, setSavedProfiles] = useState<string[]>([]);
  const [sttKeyDraft, setSttKeyDraft] = useState('');
  const [ttsKeyDraft, setTtsKeyDraft] = useState('');
  const [savingKey, setSavingKey] = useState<'stt' | 'tts' | null>(null);
  const [probing, setProbing] = useState<'stt' | 'tts' | null>(null);
  const [testingVoice, setTestingVoice] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const refreshVoices = () => setSystemVoices(listSystemSpeechVoices());
    refreshVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
      return () => {
        window.speechSynthesis.removeEventListener?.('voiceschanged', refreshVoices);
      };
    }
    return undefined;
  }, []);

  useEffect(() => {
    let alive = true;
    void listSavedAssistantKeyProfiles()
      .then(list => {
        if (alive) setSavedProfiles(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const hasSttKey = savedProfiles.includes(ORDIS_VOICE_STT_KEY_PROFILE);
  const hasTtsKey = savedProfiles.includes(ORDIS_VOICE_TTS_KEY_PROFILE);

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
      const res = await probeLocalVoiceService(
        which === 'stt' ? prefs.sttBaseUrl : prefs.ttsBaseUrl,
        which === 'stt' ? 'whisper' : 'fish_speech',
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
        ? 'Operator! Ordis vocal synthesis matrix is online and awaiting your command.'
        : '指挥官！中枢奥迪斯语音通讯模块已上线，随时待命！';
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

  const voiceSelectOptions: [string, string][] = [
    ['', L('跟随系统默认音色', 'System default voice')],
    ...systemVoices.slice(0, 40).map<[string, string]>(v => [
      v.name,
      `${v.name} (${v.lang})`,
    ]),
  ];

  return (
    <section className="settingGroup ordisVoiceGroup">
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
            {L('启用麦克风语音输入（语音转文本 → 文本模型）', 'Enable microphone voice input (STT -> Text LLM)')}
          </span>
          <small>
            {L(
              '在桌面快问与完整工作台显示麦克风按钮，说话自动转文字发给你接入的任意文本大模型',
              'Adds a mic button in Quick Ask and full Copilot workspace to transcribe speech for any text LLM',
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
          <div className="ordisAiRow2">
            <div className="ordisVoiceField">
              <label>{L('语音识别引擎 (STT)', 'STT Engine')}</label>
              <ThemeSelect
                label={L('语音识别引擎', 'STT Engine')}
                value={prefs.sttProvider}
                options={[
                  ['browser', L('浏览器内置实时识别（0 MB 免配置）', 'Browser Built-in Speech (0 MB)')],
                  ['whisper_api', L('Whisper 兼容 API（本地 / OpenAI / Groq）', 'Whisper-Compatible API (Local / Cloud)')],
                ]}
                onChange={v => update({ sttProvider: v as OrdisSttProvider })}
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

          {prefs.sttProvider === 'whisper_api' && (
            <div className="ordisVoiceApiGrid">
              <div className="ordisAiRow2">
                <div className="ordisVoiceField">
                  <label>{L('Whisper 接口地址', 'Whisper Base URL')}</label>
                  <input
                    type="text"
                    className="ordisFoundrySearchInput"
                    value={prefs.sttBaseUrl}
                    onChange={e => update({ sttBaseUrl: e.target.value })}
                    placeholder="http://127.0.0.1:8000/v1"
                  />
                </div>
                <div className="ordisVoiceField">
                  <label>{L('模型名称', 'Model')}</label>
                  <input
                    type="text"
                    className="ordisFoundrySearchInput"
                    value={prefs.sttModel}
                    onChange={e => update({ sttModel: e.target.value })}
                    placeholder="whisper-1"
                  />
                </div>
              </div>
              <div className="ordisVoiceKeyRow">
                <input
                  type="password"
                  className="ordisFoundrySearchInput"
                  value={sttKeyDraft}
                  onChange={e => setSttKeyDraft(e.target.value)}
                  placeholder={
                    hasSttKey
                      ? L('已保存 STT 密钥（留空保持不变）', 'STT key saved (leave blank to keep)')
                      : L('本地 Whisper 可留空；云端 OpenAI/Groq 填入 API Key', 'Optional for local Whisper; required for cloud API')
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
        </div>
      )}

      {/* TTS Section */}
      <label className="settingRow" style={{ marginTop: 10 }}>
        <div>
          <span>
            <Volume2 size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
            {L('启用 Ordis 语音回复（可选，不增加主安装包体积）', 'Enable Ordis Voice Replies (Opt-in, 0 MB Installer Overhead)')}
          </span>
          <small>
            {L(
              '支持 0 MB Windows 系统语音、云端 TTS API，或按需下载连接本地 Fish Speech 神经语音引擎',
              'Supports zero-MB system TTS, cloud TTS APIs, or optional locally downloaded Fish Speech',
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
          <div className="ordisAiRow2">
            <div className="ordisVoiceField">
              <label>{L('语音合成引擎 (TTS)', 'TTS Provider')}</label>
              <ThemeSelect
                label={L('语音合成引擎', 'TTS Provider')}
                value={prefs.ttsProvider}
                options={[
                  ['system', L('Windows 系统语音（0 MB 零下载）', 'System Speech (0 MB Instant)')],
                  ['openai_tts', L('OpenAI / 硅基流动兼容 TTS API', 'OpenAI / SiliconFlow Compatible TTS API')],
                  ['fish_speech_local', L('本地 Fish Speech 服务（按需下载）', 'Local Fish Speech Server (Optional Download)')],
                ]}
                onChange={v => {
                  const nextProvider = v as OrdisTtsProvider;
                  update({
                    ttsProvider: nextProvider,
                    ...(nextProvider === 'fish_speech_local'
                      ? { ttsBaseUrl: 'http://127.0.0.1:8080' }
                      : nextProvider === 'openai_tts' && prefs.ttsBaseUrl.includes('127.0.0.1:8080')
                        ? { ttsBaseUrl: 'https://api.siliconflow.cn/v1', ttsModel: 'fishaudio/fish-speech-1.5', ttsVoice: 'fishaudio/fish-speech-1.5:alex' }
                        : {}),
                  });
                }}
              />
            </div>

            {prefs.ttsProvider === 'system' ? (
              <div className="ordisVoiceField">
                <label>{L('系统音色', 'System Voice')}</label>
                <ThemeSelect
                  label={L('系统音色', 'System Voice')}
                  value={prefs.ttsVoice}
                  options={voiceSelectOptions}
                  onChange={v => update({ ttsVoice: v })}
                />
              </div>
            ) : (
              <div className="ordisVoiceField">
                <label>
                  {prefs.ttsProvider === 'fish_speech_local'
                    ? L('参考音色 ID（reference_id，可选）', 'Reference Voice ID (optional)')
                    : L('音色 Voice ID', 'Voice ID')}
                </label>
                <input
                  type="text"
                  className="ordisFoundrySearchInput"
                  value={prefs.ttsVoice}
                  onChange={e => update({ ttsVoice: e.target.value })}
                  placeholder={prefs.ttsProvider === 'fish_speech_local' ? 'ordis' : 'alloy'}
                />
              </div>
            )}
          </div>

          {prefs.ttsProvider !== 'system' && (
            <div className="ordisVoiceApiGrid">
              <div className="ordisAiRow2">
                <div className="ordisVoiceField">
                  <label>{L('TTS 接口地址', 'TTS Base URL')}</label>
                  <input
                    type="text"
                    className="ordisFoundrySearchInput"
                    value={prefs.ttsBaseUrl}
                    onChange={e => update({ ttsBaseUrl: e.target.value })}
                    placeholder={
                      prefs.ttsProvider === 'fish_speech_local'
                        ? 'http://127.0.0.1:8080'
                        : 'https://api.siliconflow.cn/v1'
                    }
                  />
                </div>
                {prefs.ttsProvider === 'openai_tts' && (
                  <div className="ordisVoiceField">
                    <label>{L('TTS 模型', 'TTS Model')}</label>
                    <input
                      type="text"
                      className="ordisFoundrySearchInput"
                      value={prefs.ttsModel}
                      onChange={e => update({ ttsModel: e.target.value })}
                      placeholder="tts-1 / fishaudio/fish-speech-1.5"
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
                      ? L('已保存 TTS 密钥（留空保持不变）', 'TTS key saved (leave blank to keep)')
                      : L('本地 Fish Speech 可留空；云端 TTS 填入 API Key', 'Optional for local Fish Speech; required for cloud TTS')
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
                {prefs.ttsProvider === 'fish_speech_local' && (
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
                    <span>{L('检测本地服务', 'Check Local Service')}</span>
                  </button>
                )}
              </div>
            </div>
          )}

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
                  '关闭时仅在点击气泡上的朗读按钮时播报；播报时 Rive 守护形态同步声波口型',
                  'When off, speak only when clicking the play button on a reply; syncs Rive vocal optics',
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

          {prefs.ttsProvider !== 'system' && (
            <label className="settingRow">
              <div>
                <span>{L('中枢通讯滤波（Ordis 腔调音效）', 'Cephalon Comms DSP Filter')}</span>
                <small>
                  {L(
                    '通过 Web Audio 实时添加轻微轨道器通讯频段滤波与全息泛音，让任意 TTS 音色更有中枢质感',
                    'Applies subtle Orbiter comms bandpass & holographic shimmer to neural TTS playback',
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
          )}
        </div>
      )}

      {/* Optional On-Demand Downloadable Voice Packs Drawer */}
      <details className="ordisWebSearchDetails ordisVoiceDownloads">
        <summary>
          <span className="ordisWebSearchSummaryLeft">
            <Download size={14} aria-hidden="true" />
            <span>{L('按需下载本地语音引擎包（Fish Speech / Whisper）', 'Optional On-Demand Voice Engines (Fish Speech / Whisper)')}</span>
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
