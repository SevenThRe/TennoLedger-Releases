import { useCallback, useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { useTranslation } from 'react-i18next';
import { native } from '../../api';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  getActiveAssistantProfile,
  parseStoredAssistantConfigStore,
  serializeAssistantConfig,
  serializeAssistantConfigStore,
  updateActiveAssistantProfile,
  type AgenticVisionConsent,
  type AssistantConfigStoreV2,
} from '../../assistantConfigModel';
import { useDesktopEnvironmentPrefs } from '../../useDesktopEnvironmentPrefs';
import ThemeSelect from '../../ThemeSelect';

function loadConfigStore(): AssistantConfigStoreV2 {
  try {
    return parseStoredAssistantConfigStore(
      localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY),
      localStorage.getItem(ASSISTANT_CONFIG_STORAGE_KEY),
    );
  } catch {
    return parseStoredAssistantConfigStore(null);
  }
}

function persistConfigStore(next: AssistantConfigStoreV2): void {
  try {
    localStorage.setItem(ASSISTANT_PROFILES_STORAGE_KEY, serializeAssistantConfigStore(next));
    localStorage.setItem(
      ASSISTANT_CONFIG_STORAGE_KEY,
      serializeAssistantConfig(getActiveAssistantProfile(next)),
    );
  } catch {
    // ignore storage quota errors
  }
  try {
    window.dispatchEvent(new Event(ASSISTANT_CONFIG_UPDATED_EVENT));
  } catch {
    // ignore non-browser env
  }
  if (native) {
    void emit('assistant-config-updated', {}).catch(() => {});
  }
}

export default function AiPerceptionSection() {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);

  const [configStore, setConfigStore] = useState<AssistantConfigStoreV2>(loadConfigStore);
  const activeProfile = useMemo(() => getActiveAssistantProfile(configStore), [configStore]);
  const { prefs: desktopEnvPrefs, update: updateDesktopEnvPrefs } = useDesktopEnvironmentPrefs(
    activeProfile.agenticVisionConsent,
  );

  useEffect(() => {
    const sync = () => setConfigStore(loadConfigStore());
    window.addEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, sync);
    return () => window.removeEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, sync);
  }, []);

  const handleVisionConsentChange = useCallback(
    (value: string) => {
      const nextConsent = value as AgenticVisionConsent;
      updateDesktopEnvPrefs({ visionConsent: nextConsent });
      setConfigStore(prev => {
        const next = updateActiveAssistantProfile(prev, {
          agenticVisionConsent: nextConsent,
        });
        persistConfigStore(next);
        return next;
      });
      if (native) {
        const rustConsent =
          nextConsent === 'active_window' ? 'active_foreground' : nextConsent;
        void invoke('set_vision_consent', { consent: rustConsent }).catch(() => {});
      }
    },
    [updateDesktopEnvPrefs],
  );

  return (
    <section
      className="settingGroup"
      data-setting-section="ordis-env"
      aria-label={L('桌面环境感知', 'Desktop Environment Perception')}
    >
      <div className="settingsSectionHeader">
        <h2>{L('桌面环境感知', 'Desktop Environment Perception')}</h2>
        <span className="ordisStatusBadge is-cyan">
          {L('本地隐私门控', 'Local Privacy Gate')}
        </span>
      </div>
      <p className="settingsHint">
        {L(
          '集中管理窗口停靠、系统音乐律动、看屏截图范围与剪贴板快捷协助（窗口停靠仅读取几何边框与进程分类；仅开启音乐律动时读取曲目标题）。',
          'Privacy-first controls for window perching, media rhythm sync, screen vision scope, and clipboard trade/build assist.',
        )}
      </p>

      <label className="settingRow">
        <div>
          <span>{L('窗口停靠跟随与离席感知', 'Window Perch & AFK Presence')}</span>
          <small>
            {L(
              '允许桌面 Ordis 轻巧停靠活动窗口边缘，并在您长时间暂离归来时送上简短问候。',
              'Lets desktop Ordis perch along window edges, doze while you are away, and greet you gently upon return.',
            )}
          </small>
        </div>
        <input
          type="checkbox"
          role="switch"
          aria-label={L('窗口停靠跟随与离席感知', 'Window Perch & AFK Presence')}
          checked={desktopEnvPrefs.windowAndPresence}
          onChange={e => updateDesktopEnvPrefs({ windowAndPresence: e.target.checked })}
        />
      </label>

      <label className="settingRow">
        <div>
          <span>{L('系统媒体与音乐节拍律动', 'System Media & Beat Sync')}</span>
          <small>
            {L(
              '感知系统当前播放的音乐与音频峰值，让 Ordis 随旋律轻轻摇摆律动。',
              'Detects system media playback and audio peaks so Ordis sways rhythmically to your music.',
            )}
          </small>
        </div>
        <input
          type="checkbox"
          role="switch"
          aria-label={L('系统媒体与音乐节拍律动', 'System Media & Beat Sync')}
          checked={desktopEnvPrefs.mediaAndBeatSync}
          onChange={e => updateDesktopEnvPrefs({ mediaAndBeatSync: e.target.checked })}
        />
      </label>

      <div className="settingRow">
        <div>
          <span>{L('看屏协同与截图投喂范围', 'Screen Collaboration & Vision Scope')}</span>
          <small>
            {L(
              '控制对话相机抓屏与 inspect_game_screen 授权范围；拖拽或粘贴图片始终由您手动触发。',
              'Controls manual camera capture and inspect_game_screen scope; drag-and-drop or pasted screenshots remain manually triggered.',
            )}
          </small>
        </div>
        <ThemeSelect
          label={L('看屏协同与截图投喂范围', 'Screen Collaboration & Vision Scope')}
          value={desktopEnvPrefs.visionConsent}
          options={[
            ['off', L('关闭（默认 · 禁止截屏）', 'Off (Default · Block capture)')],
            ['warframe_only', L('仅 Warframe 窗口（推荐）', 'Warframe Window Only')],
            ['active_window', L('当前前景窗口', 'Active Foreground Window')],
          ]}
          onChange={handleVisionConsentChange}
        />
      </div>

      <label className="settingRow">
        <div>
          <span>{L('剪贴板交易与配卡快捷感知', 'Clipboard Trade & Build Quick Assist')}</span>
          <small>
            {L(
              '复制 Warframe.market 交易私聊指令或配卡分享码时，在桌宠气泡提供一键估价或配卡解析入口。',
              'Offers a quick companion bubble shortcut when a Warframe.market whisper or TLB1 build share code is copied.',
            )}
          </small>
        </div>
        <input
          type="checkbox"
          role="switch"
          aria-label={L('剪贴板交易与配卡快捷感知', 'Clipboard Trade & Build Quick Assist')}
          checked={desktopEnvPrefs.clipboardAssist}
          onChange={e => updateDesktopEnvPrefs({ clipboardAssist: e.target.checked })}
        />
      </label>
    </section>
  );
}
