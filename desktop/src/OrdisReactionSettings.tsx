import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { useTranslation } from 'react-i18next';
import { LocateFixed, Loader2, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { native } from './api';
import { generateOrdisQuipPack } from './assistantClient';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  getActiveAssistantProfile,
  parseStoredAssistantConfigStore,
  validateAssistantConfig,
} from './assistantConfigModel';
import {
  listEnvAssistantKeyProfiles,
  listSavedAssistantKeyProfiles,
} from './assistantRuntime';
import { showErrorToast, showSuccessToast } from './appToast';
import OrdisAiSettings from './OrdisAiSettings';
import OrdisAvatar from './OrdisAvatar';
import {
  ORDIS_STATE_SYNC_EVENT,
  ORDIS_STORAGE_KEY,
  defaultOrdisState,
  parseOrdisState,
  serializeOrdisState,
  type OrdisAppearance,
  type OrdisStoredState,
} from './ordisModel';
import {
  ORDIS_REACTION_THRESHOLD_BOUNDS,
  countOrdisQuipPackLines,
  type OrdisReactionKind,
  type OrdisReactionThresholdKey,
} from './ordisReactionModel';
import {
  ORDIS_DESKTOP_POS_KEY,
  ORDIS_QUICK_ASK_SHORTCUT_EVENT,
  ORDIS_QUICK_ASK_SHORTCUT_KEY,
  parseQuickAskShortcut,
  type OrdisQuickAskShortcut,
} from './ordisFloatModel';
import { OrdisResourceIcon } from './OrdisReactionFx';
import ThemeSelect from './ThemeSelect';
import {
  type OrdisIdleFrequency,
} from './ordisIdleChatterModel';
import { useOrdisIdlePrefs } from './useOrdisIdlePrefs';
import { useOrdisAppearance } from './useOrdisAppearance';
import { useOrdisSoundEnabled } from './ordisAudio';
import { useOrdisQuipPack, useOrdisReactionPrefs } from './useOrdisReactionPrefs';

type AppearanceOption = {
  id: OrdisAppearance;
  titleZh: string;
  titleEn: string;
  captionZh: string;
  captionEn: string;
};

const APPEARANCE_OPTIONS: readonly AppearanceOption[] = [
  {
    id: 'sentinel',
    titleZh: '守护形态（新纪之战）',
    titleEn: 'Sentinel Body (New War)',
    captionZh: '奥罗金守护形态 · 分层浮动顶盖与动态光学眼',
    captionEn: 'Orokin sentinel body · articulated lid & live optics',
  },
  {
    id: 'cephalon',
    titleZh: '经典中枢（蓝色菱形）',
    titleEn: 'Classic Cephalon (Diamond)',
    captionZh: '原版碎裂冰蓝菱形全息 · 声波光环与裂隙光效',
    captionEn: 'Fractured cyan diamond hologram · Cephalon wave rings',
  },
];

type ThresholdItem = {
  key: OrdisReactionThresholdKey;
  kind: OrdisReactionKind;
  zh: string;
  en: string;
  unitZh: string;
  unitEn: string;
};

const THRESHOLD_ITEMS: readonly ThresholdItem[] = [
  {
    key: 'platGainMin',
    kind: 'plat_gain',
    zh: '白金入账阈值',
    en: 'Platinum gain',
    unitZh: '白金',
    unitEn: 'Plat',
  },
  {
    key: 'platSpendMin',
    kind: 'plat_spend',
    zh: '白金消费阈值',
    en: 'Platinum spend',
    unitZh: '白金',
    unitEn: 'Plat',
  },
  {
    key: 'endoGainMin',
    kind: 'endo_gain',
    zh: 'Endo 获取阈值',
    en: 'Endo gain',
    unitZh: 'Endo',
    unitEn: 'Endo',
  },
  {
    key: 'endoSpendMin',
    kind: 'endo_spend',
    zh: 'Endo 消费阈值',
    en: 'Endo spend',
    unitZh: 'Endo',
    unitEn: 'Endo',
  },
  {
    key: 'vitusGainMin',
    kind: 'vitus_gain',
    zh: '生息精华获取阈值',
    en: 'Vitus gain',
    unitZh: '精华',
    unitEn: 'Vitus',
  },
  {
    key: 'vitusSpendMin',
    kind: 'vitus_spend',
    zh: '生息精华消费阈值',
    en: 'Vitus spend',
    unitZh: '精华',
    unitEn: 'Vitus',
  },
  {
    key: 'kuvaGainMin',
    kind: 'kuva_gain',
    zh: '赤毒获取阈值',
    en: 'Kuva gain',
    unitZh: '赤毒',
    unitEn: 'Kuva',
  },
  {
    key: 'kuvaSpendMin',
    kind: 'kuva_spend',
    zh: '赤毒消费阈值',
    en: 'Kuva spend',
    unitZh: '赤毒',
    unitEn: 'Kuva',
  },
  {
    key: 'ducatSpendMin',
    kind: 'ducat_spend',
    zh: '杜卡德消费阈值',
    en: 'Ducats spend',
    unitZh: '杜卡德',
    unitEn: 'Ducats',
  },
  {
    key: 'ayaSpendMin',
    kind: 'aya_exchange',
    zh: '阿耶兑换阈值',
    en: 'Aya exchange',
    unitZh: '阿耶',
    unitEn: 'Aya',
  },
];

function readAssistantProfile() {
  try {
    const store = parseStoredAssistantConfigStore(
      localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY),
      localStorage.getItem(ASSISTANT_CONFIG_STORAGE_KEY),
    );
    return getActiveAssistantProfile(store);
  } catch {
    return getActiveAssistantProfile(parseStoredAssistantConfigStore(null));
  }
}

function readCompanionState(): OrdisStoredState {
  try {
    return parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY));
  } catch {
    return defaultOrdisState();
  }
}

function persistCompanionState(next: OrdisStoredState): void {
  try {
    localStorage.setItem(ORDIS_STORAGE_KEY, serializeOrdisState(next));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
  try {
    window.dispatchEvent(new CustomEvent<OrdisStoredState>(ORDIS_STATE_SYNC_EVENT, { detail: next }));
  } catch {
    // Ignore non-browser test environments.
  }
  if (native) {
    void emit('ordis-state-sync', next).catch(() => {});
  }
}

export default function OrdisReactionSettings() {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const lang: 'zh' | 'en' = en ? 'en' : 'zh';
  const L = (zh: string, english: string) => (en ? english : zh);
  const { prefs, update, reset } = useOrdisReactionPrefs();
  const {
    prefs: idlePrefs,
    update: updateIdlePrefs,
    reset: resetIdlePrefs,
  } = useOrdisIdlePrefs();
  const { pack, savePack, clearPack } = useOrdisQuipPack();
  const [ordisAppearance, setOrdisAppearance] = useOrdisAppearance();
  const [ordisSoundEnabled, setOrdisSoundEnabled] = useOrdisSoundEnabled();
  const [companionState, setCompanionState] = useState<OrdisStoredState>(readCompanionState);
  const [quickAskShortcut, setQuickAskShortcut] = useState<OrdisQuickAskShortcut>(() => {
    try {
      return parseQuickAskShortcut(localStorage.getItem(ORDIS_QUICK_ASK_SHORTCUT_KEY));
    } catch {
      return 'double_shift';
    }
  });
  const [drafts, setDrafts] = useState<Partial<Record<OrdisReactionThresholdKey, string>>>({});
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [assistantConfig, setAssistantConfig] = useState(readAssistantProfile);
  const [generating, setGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const aliveRef = useRef(true);
  const genAbortRef = useRef<AbortController | null>(null);

  const profileHasSavedKey = (
    list: string[],
    envMap: Record<string, string>,
    profileId: string,
  ) =>
    list.includes(profileId) ||
    Boolean(envMap[profileId]) ||
    (profileId === 'default' && list.includes('__legacy__'));

  useEffect(() => {
    aliveRef.current = true;
    const syncAssistantState = () => {
      const profile = readAssistantProfile();
      setAssistantConfig(profile);
      setCompanionState(readCompanionState());
      void Promise.all([
        listSavedAssistantKeyProfiles().catch(() => [] as string[]),
        listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>),
      ])
        .then(([list, envMap]) => {
          if (aliveRef.current) {
            setHasSavedKey(profileHasSavedKey(list, envMap, profile.id));
          }
        })
        .catch(() => {
          if (aliveRef.current) setHasSavedKey(false);
        });
    };
    syncAssistantState();
    const onStateSync = (e: Event) => {
      const detail = (e as CustomEvent<OrdisStoredState | undefined>).detail;
      setCompanionState(detail ?? readCompanionState());
    };
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === ASSISTANT_PROFILES_STORAGE_KEY ||
        e.key === ASSISTANT_CONFIG_STORAGE_KEY ||
        e.key === ORDIS_STORAGE_KEY ||
        e.key === null
      ) {
        syncAssistantState();
      }
    };
    window.addEventListener(ORDIS_STATE_SYNC_EVENT, onStateSync);
    window.addEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, syncAssistantState);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', syncAssistantState);
    return () => {
      aliveRef.current = false;
      genAbortRef.current?.abort();
      genAbortRef.current = null;
      window.removeEventListener(ORDIS_STATE_SYNC_EVENT, onStateSync);
      window.removeEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, syncAssistantState);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', syncAssistantState);
    };
  }, []);

  const handleToggleFloatingVisible = (visible: boolean) => {
    const latest = readCompanionState();
    const next: OrdisStoredState = {
      ...latest,
      appearance: ordisAppearance,
      hidden: !visible,
    };
    setCompanionState(next);
    persistCompanionState(next);
  };

  const handleQuickAskShortcutChange = (nextRaw: string) => {
    const next = parseQuickAskShortcut(nextRaw);
    setQuickAskShortcut(next);
    try {
      localStorage.setItem(ORDIS_QUICK_ASK_SHORTCUT_KEY, next);
    } catch {
      // Ignore storage quota errors
    }
    try {
      window.dispatchEvent(
        new CustomEvent<OrdisQuickAskShortcut>(ORDIS_QUICK_ASK_SHORTCUT_EVENT, { detail: next }),
      );
    } catch {
      // Ignore non-browser environments
    }
    if (native) {
      void invoke('ordis_float_set_shortcut', { mode: next }).catch(() => {});
    }
  };

  const handleResetFloatingPosition = () => {
    const latest = readCompanionState();
    const defaults = defaultOrdisState();
    const next: OrdisStoredState = {
      ...defaults,
      appearance: ordisAppearance,
      hidden: latest.hidden,
    };
    try {
      localStorage.removeItem(ORDIS_DESKTOP_POS_KEY);
    } catch {
      // Ignore storage errors.
    }
    setCompanionState(next);
    persistCompanionState(next);
    if (native) {
      void emit('ordis-reset-position', {}).catch(() => {});
    }
    showSuccessToast(
      L('已将悬浮 Ordis 重置到默认位置', 'Reset floating Ordis to default position'),
    );
  };

  const aiValidation = validateAssistantConfig(assistantConfig, hasSavedKey);
  const aiConfigured = aiValidation.ok;
  const cachedLineCount = countOrdisQuipPackLines(pack);
  const packLangMismatch = pack !== null && pack.lang !== lang;

  const commitThreshold = (key: OrdisReactionThresholdKey, raw: string) => {
    const bounds = ORDIS_REACTION_THRESHOLD_BOUNDS[key];
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(bounds.max, Math.max(bounds.min, Math.round(parsed)));
      update({ [key]: clamped });
    }
    setDrafts(prev => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleRefreshAiPack = async () => {
    if (generating) return;
    setErrorMessage('');
    setStatusMessage('');
    const currentProfile = readAssistantProfile();
    setAssistantConfig(currentProfile);
    let savedKey = hasSavedKey;
    try {
      const [profiles, envMap] = await Promise.all([
        listSavedAssistantKeyProfiles().catch(() => [] as string[]),
        listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>),
      ]);
      savedKey = profileHasSavedKey(profiles, envMap, currentProfile.id);
      if (aliveRef.current) setHasSavedKey(savedKey);
    } catch {
      savedKey = false;
    }

    if (!aliveRef.current) return;
    const check = validateAssistantConfig(currentProfile, savedKey);
    if (!check.ok) {
      const msg = L(
        '请先在上方配置 AI 模型与密钥',
        'Configure an AI model and API key above first',
      );
      setErrorMessage(msg);
      showErrorToast(msg);
      return;
    }

    genAbortRef.current?.abort();
    const controller = new AbortController();
    genAbortRef.current = controller;
    setGenerating(true);
    try {
      const freshPack = await generateOrdisQuipPack({
        config: currentProfile,
        profileId: currentProfile.id,
        hasSavedKey: savedKey,
        lang,
        abortSignal: controller.signal,
      });
      if (!aliveRef.current || controller.signal.aborted) return;
      const persisted = savePack(freshPack);
      const count = countOrdisQuipPackLines(persisted);
      update({ useAiQuipPack: true });
      const okMsg = L(
        `已生成并缓存 ${count} 句 AI 台词`,
        `Generated & cached ${count} AI quip lines`,
      );
      setStatusMessage(okMsg);
      showSuccessToast(okMsg);
    } catch (err) {
      if (!aliveRef.current || controller.signal.aborted) return;
      const detail = err instanceof Error ? err.message : String(err);
      setErrorMessage(detail);
      showErrorToast(detail);
    } finally {
      if (genAbortRef.current === controller) {
        genAbortRef.current = null;
      }
      if (aliveRef.current) setGenerating(false);
    }
  };

  const handleClearAiPack = () => {
    clearPack();
    setErrorMessage('');
    const msg = L('已清空 AI 台词缓存，已恢复内置语料池', 'Cleared AI quip cache; using built-in pool');
    setStatusMessage(msg);
    showSuccessToast(msg);
  };

  return (
    <>
      <OrdisAiSettings />

      <section className="settingGroup ordisReactionSettings ordisCompanionGroup">
        <h2>{L('外观与悬浮显示', 'Appearance & Companion')}</h2>

        <label className="settingRow">
          <div>
            <span>{L('显示悬浮 Ordis 助手', 'Show floating Ordis companion')}</span>
            <small>
              {L(
                '在屏幕顶层显示可自由拖拽的悬浮 Ordis，隐藏后可从侧边栏重新呼出',
                'Keep a draggable floating Ordis on screen; reopen anytime from the sidebar when hidden',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            checked={!companionState.hidden}
            onChange={e => handleToggleFloatingVisible(e.target.checked)}
          />
        </label>

        <div className="settingRow">
          <div>
            <span>{L('悬浮快速对话快捷键', 'Floating quick-ask shortcut')}</span>
            <small>
              {L(
                '悬浮 Ordis 显示时，按下快捷键快速唤出输入栏',
                'Open the floating Ordis quick input bar from anywhere while visible',
              )}
            </small>
          </div>
          <ThemeSelect
            label={L('悬浮快速对话快捷键', 'Floating quick-ask shortcut')}
            value={quickAskShortcut}
            options={[
              ['double_shift', L('双击 Shift（默认）', 'Double Shift (Default)')],
              ['alt_space', 'Alt + Space'],
              ['ctrl_shift_space', 'Ctrl + Shift + Space'],
              ['off', L('关闭快捷键', 'Disabled')],
            ]}
            onChange={handleQuickAskShortcutChange}
          />
        </div>

        <div className="settingRow">
          <div>
            <span>{L('悬浮位置', 'Floating position')}</span>
            <small>
              {L(
                '将悬浮 Ordis 恢复至右下角默认位置',
                'Return floating Ordis to the default bottom-right position',
              )}
            </small>
          </div>
          <button
            type="button"
            className="ordisSettingsResetBtn"
            onClick={handleResetFloatingPosition}
          >
            <LocateFixed size={13} aria-hidden="true" />
            <span>{L('重置悬浮位置', 'Reset floating position')}</span>
          </button>
        </div>

        <div className="ordisAppearanceSection">
          <div className="ordisAppearanceHeading">
            <span>{L('Ordis 外观形态', 'Ordis appearance')}</span>
            <small>
              {L(
                '切换悬浮助手、侧边栏与覆盖层中的 Ordis 外观',
                'Switch Ordis’s look across the floating companion, sidebar, and overlay',
              )}
            </small>
          </div>
          <div
            className="ordisAppearanceGrid"
            role="radiogroup"
            aria-label={L('Ordis 外观形态', 'Ordis appearance')}
          >
            {APPEARANCE_OPTIONS.map(option => {
              const active = ordisAppearance === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={'ordisAppearanceCard' + (active ? ' is-active' : '')}
                  onClick={() => setOrdisAppearance(option.id)}
                >
                  <span className="ordisAppearancePreview" aria-hidden="true">
                    <OrdisAvatar
                      size={48}
                      mood="idle"
                      appearance={option.id}
                      reduced={true}
                    />
                  </span>
                  <span className="ordisAppearanceMeta">
                    <strong className="ordisAppearanceTitle">
                      {en ? option.titleEn : option.titleZh}
                    </strong>
                    <small className="ordisAppearanceCaption">
                      {en ? option.captionEn : option.captionZh}
                    </small>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="settingGroup ordisReactionSettings ordisIdleChatterGroup">
        <div className="settingsSectionHeader">
          <h2>{L('待机与播报', 'Idle & Broadcasts')}</h2>
          <button
            type="button"
            className="ordisSettingsResetBtn"
            onClick={() => {
              resetIdlePrefs();
              setOrdisSoundEnabled(true);
            }}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>{L('恢复默认', 'Reset defaults')}</span>
          </button>
        </div>

        <label className="settingRow">
          <div>
            <span>{L('待机随机发言', 'Idle chatter')}</span>
            <small>
              {L(
                '空闲时偶尔说冷笑话、星际趣闻或刷图建议',
                'Occasionally share puns, lore, or farming tips while idle',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            checked={idlePrefs.enabled}
            onChange={e => updateIdlePrefs({ enabled: e.target.checked })}
          />
        </label>

        <div className={'settingRow' + (!idlePrefs.enabled ? ' is-muted-row' : '')}>
          <div>
            <span>{L('发言频率', 'Chatter frequency')}</span>
          </div>
          <ThemeSelect
            label={L('发言频率', 'Chatter frequency')}
            disabled={!idlePrefs.enabled}
            value={idlePrefs.frequency}
            options={[
              ['low', L('偶尔', 'Occasional')],
              ['normal', L('适中', 'Balanced')],
              ['chatty', L('话痨', 'Chatty')],
            ]}
            onChange={v => updateIdlePrefs({ frequency: v as OrdisIdleFrequency })}
          />
        </div>

        <label className="settingRow">
          <div>
            <span>{L('允许自主移动', 'Autonomous movement')}</span>
            <small>
              {L(
                '空闲时自主巡逻或变换停靠位置',
                'Patrol and shift resting spots autonomously while idle',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            checked={idlePrefs.autonomousMotion}
            onChange={e => updateIdlePrefs({ autonomousMotion: e.target.checked })}
          />
        </label>

        <label className={'settingRow' + (companionState.hidden ? ' is-muted-row' : '')}>
          <div>
            <span>{L('由 Ordis 接管通知', 'Handle notifications via Ordis')}</span>
            <small>
              {L(
                '替代应用内横幅与系统通知弹窗',
                'Replace in-app banners and system notification popups',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            disabled={companionState.hidden}
            checked={idlePrefs.takeoverNotifications}
            onChange={e => updateIdlePrefs({ takeoverNotifications: e.target.checked })}
          />
        </label>

        <label className="settingRow">
          <div>
            <span>{L('Ordis 音效', 'Ordis sound effects')}</span>
            <small>
              {L(
                '跃迁、扫描与通知播报时播放音效',
                'Play sound effects for portals, scans, and notification broadcasts',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            checked={ordisSoundEnabled}
            onChange={e => setOrdisSoundEnabled(e.target.checked)}
          />
        </label>
      </section>

      <section className="settingGroup ordisReactionSettings">
        <div className="settingsSectionHeader">
          <h2>{L('交易与资源动态反应', 'Trade & Resource Reactions')}</h2>
          <button
            type="button"
            className="ordisSettingsResetBtn"
            onClick={() => {
              setDrafts({});
              reset();
            }}
          >
            <RotateCcw size={13} aria-hidden="true" />
            <span>{L('恢复默认', 'Reset defaults')}</span>
          </button>
        </div>

        <label className="settingRow">
          <div>
            <span>{L('启用 Ordis 交易与资源动态反应', 'Enable Ordis trade & resource reactions')}</span>
            <small>
              {L(
                '感知白金交易、MOD 强化、洗紫卡、虚空商人消费与阿耶兑换并播报动效',
                'React with visuals and balance counters for Platinum trades, Endo, Kuva, Ducats, and Aya exchanges',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            checked={prefs.enabled}
            onChange={e => update({ enabled: e.target.checked })}
          />
        </label>

        <div className={'ordisThresholdGrid' + (!prefs.enabled ? ' is-disabled' : '')}>
          {THRESHOLD_ITEMS.map(item => {
            const bounds = ORDIS_REACTION_THRESHOLD_BOUNDS[item.key];
            const value = drafts[item.key] ?? String(prefs[item.key]);
            return (
              <label key={item.key} className="ordisThresholdCell">
                <span className="ordisThresholdLabel">
                  <OrdisResourceIcon kind={item.kind} size={15} />
                  <span>{en ? item.en : item.zh}</span>
                </span>
                <span className="ordisThresholdInputWrap">
                  <span className="ordisThresholdPrefix" aria-hidden="true">≥</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={bounds.min}
                    max={bounds.max}
                    step={bounds.step}
                    disabled={!prefs.enabled}
                    value={value}
                    aria-label={en ? `${item.en} minimum` : `${item.zh}最小触发值`}
                    onChange={e => {
                      const nextRaw = e.target.value;
                      setDrafts(prev => ({ ...prev, [item.key]: nextRaw }));
                      const n = Number(nextRaw);
                      if (Number.isFinite(n) && n >= bounds.min && n <= bounds.max) {
                        update({ [item.key]: Math.round(n) });
                      }
                    }}
                    onBlur={e => commitThreshold(item.key, e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        commitThreshold(item.key, e.currentTarget.value);
                      }
                    }}
                  />
                  <span className="ordisThresholdUnit">{en ? item.unitEn : item.unitZh}</span>
                </span>
              </label>
            );
          })}
        </div>
      </section>

      <section className={'settingGroup ordisReactionSettings ordisAiPackGroup' + (!prefs.enabled ? ' is-disabled' : '')}>
        <h2>{L('AI 动态台词包', 'AI Dynamic Quip Pack')}</h2>

        <label className="settingRow ordisAiPackToggleRow">
          <div>
            <span>{L('使用 AI 动态台词包', 'Use AI dynamic quip pack')}</span>
            <small>
              {L(
                '批量生成并缓存专属 Ordis 台词，触发反应时立即播报',
                'Batch-generate and cache custom Ordis quips for instant reaction playback',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            disabled={!prefs.enabled}
            checked={prefs.useAiQuipPack}
            onChange={e => update({ useAiQuipPack: e.target.checked })}
          />
        </label>

        <div className="ordisAiPackBar">
          <div className="ordisAiPackStatus">
            {cachedLineCount > 0 ? (
              <span>
                {L(`已缓存 ${cachedLineCount} 句 AI 台词`, `Cached ${cachedLineCount} AI quip lines`)}
                {pack?.model ? ` · ${pack.model}` : ''}
                {packLangMismatch
                  ? L('（语言不匹配，可点击刷新）', ' (different language—click refresh)')
                  : ''}
              </span>
            ) : !aiConfigured ? (
              <span className="is-muted">
                {L('请先在上方配置 AI 模型与密钥', 'Configure an AI model above first')}
              </span>
            ) : (
              <span className="is-muted">
                {L('尚未缓存 AI 台词（当前使用内置防重复语料池）', 'No AI pack cached (using built-in anti-repeat pool)')}
              </span>
            )}
          </div>

          <div className="ordisAiPackActions">
            <button
              type="button"
              className="ordisAiPackRefreshBtn"
              disabled={!prefs.enabled || generating || !aiConfigured}
              onClick={() => void handleRefreshAiPack()}
            >
              {generating ? (
                <Loader2 size={13} className="ordisSpin" aria-hidden="true" />
              ) : (
                <Sparkles size={13} aria-hidden="true" />
              )}
              <span>
                {generating
                  ? L('生成中…', 'Generating…')
                  : L('刷新 AI 台词包', 'Refresh AI quip pack')}
              </span>
            </button>
            {cachedLineCount > 0 && (
              <button
                type="button"
                className="ordisAiPackClearBtn"
                disabled={!prefs.enabled || generating}
                onClick={handleClearAiPack}
              >
                <Trash2 size={13} aria-hidden="true" />
                <span>{L('清空', 'Clear')}</span>
              </button>
            )}
          </div>
        </div>

        {statusMessage && (
          <p className="settingsHint ordisAiPackFeedback" role="status">
            {statusMessage}
          </p>
        )}
        {errorMessage && (
          <p className="settingsHint ordisAiPackError" role="alert">
            {errorMessage}
          </p>
        )}
      </section>
    </>
  );
}
