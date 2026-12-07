import { useEffect, useMemo, useRef, useState } from 'react';
import { m } from 'motion/react';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { useTranslation } from 'react-i18next';
import { Hammer, LocateFixed, Loader2, Play, Plus, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import { native } from './api';
import { fetchJsonCached } from './staticDataCache';
import { searchText } from './searchText';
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
} from './assistantKeyProfiles';
import { formatAssistantErrorMessage } from './assistant/errorModel';
import { showErrorToast, showSuccessToast } from './appToast';
import OrdisAiSettings from './OrdisAiSettings';
import OrdisChoreographySettings from './OrdisChoreographySettings';
import OrdisVoiceSettings from './OrdisVoiceSettings';
import OrdisAvatar from './OrdisAvatar';
import {
  MAX_ORDIS_PET_SIZE,
  MIN_ORDIS_PET_SIZE,
  ORDIS_APPEARANCE_EVENT,
  ORDIS_BEHAVIOR_EVENT,
  ORDIS_PET_SIZE_PRESETS,
  ORDIS_STATE_SYNC_EVENT,
  ORDIS_STORAGE_KEY,
  defaultOrdisState,
  normalizeOrdisPetSize,
  parseOrdisAppearance,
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
import { panelSwitchMotionProps, TabPill, useMotion } from './MotionProvider';
import ThemeSelect from './ThemeSelect';
import {
  MAX_ORDIS_CHATTER_INTERVAL_MIN,
  MAX_ORDIS_MOTION_INTERVAL_MIN,
  MIN_ORDIS_CHATTER_INTERVAL_MIN,
  MIN_ORDIS_MOTION_INTERVAL_MIN,
  ORDIS_CHATTER_INTERVAL_PRESETS,
  ORDIS_MOTION_INTERVAL_PRESETS,
  normalizeChatterIntervalMinutes,
  normalizeMotionIntervalMinutes,
} from './ordisIdleChatterModel';
import { useOrdisIdlePrefs } from './useOrdisIdlePrefs';
import {
  ORDIS_FOUNDRY_CATEGORIES,
  ORDIS_FOUNDRY_PREVIEW_EVENT,
  classifyFoundryCategory,
  type FoundryCatalogItemLike,
  type OrdisFoundryCategory,
  type OrdisFoundryFilterMode,
  type OrdisFoundryReadyNotice,
} from './ordisFoundryModel';
import { useOrdisFoundryPrefs } from './useOrdisFoundryPrefs';
import {
  COMPANION_PET_LIST,
  getCompanionShowcaseActions,
  type CompanionShowcaseActionId,
} from './companionPetRegistryModel';
import { useOrdisAppearance } from './useOrdisAppearance';
import { useOrdisSoundEnabled } from './ordisAudio';
import { useOrdisQuipPack, useOrdisReactionPrefs } from './useOrdisReactionPrefs';
import './ordisCompanion.css';

const APPEARANCE_OPTIONS = COMPANION_PET_LIST;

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
    key: 'steelEssenceGainMin',
    kind: 'steel_essence_gain',
    zh: '钢铁精华获取阈值',
    en: 'Steel Essence gain',
    unitZh: '精华',
    unitEn: 'Essence',
  },
  {
    key: 'ayaGainMin',
    kind: 'aya_gain',
    zh: '阿耶获取阈值',
    en: 'Aya gain',
    unitZh: '阿耶',
    unitEn: 'Aya',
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

const FOUNDRY_CATEGORY_LABELS: Readonly<
  Record<OrdisFoundryCategory, { zh: string; en: string }>
> = {
  warframe: { zh: '战甲 / 曲翼', en: 'Warframes & Archwings' },
  weapon: { zh: '主副近武器', en: 'Weapons' },
  companion: { zh: '同伴与守护', en: 'Companions & Sentinels' },
  upgrade: { zh: '福马 / 土豆 / 适配器', en: 'Forma, Potatoes & Adapters' },
  component: { zh: '战甲与武器部件', en: 'Crafted Components' },
  misc: { zh: '消耗品 / 材料 / 其他', en: 'Consumables & Misc' },
};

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

export type OrdisSettingsSubTab = 'companion' | 'alerts' | 'ai' | 'advanced';

export default function OrdisReactionSettings({
  initialSubTab = 'companion',
  subTabSeq = 0,
}: {
  initialSubTab?: OrdisSettingsSubTab;
  subTabSeq?: number;
} = {}) {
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
  const {
    prefs: foundryPrefs,
    update: updateFoundryPrefs,
    toggleCategory: toggleFoundryCategory,
    addWhitelistId: addFoundryWhitelistId,
    removeWhitelistId: removeFoundryWhitelistId,
    reset: resetFoundryPrefs,
  } = useOrdisFoundryPrefs();
  const [foundryCatalog, setFoundryCatalog] = useState<FoundryCatalogItemLike[]>([]);
  const [foundryQuery, setFoundryQuery] = useState('');
  const { pack, savePack, clearPack } = useOrdisQuipPack();
  const [ordisAppearance, setOrdisAppearance] = useOrdisAppearance();
  const [ordisSoundEnabled, setOrdisSoundEnabled] = useOrdisSoundEnabled();
  const [subTab, setSubTab] = useState<OrdisSettingsSubTab>(initialSubTab);
  const motion = useMotion(); const { reduced } = motion;

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab, subTabSeq]);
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
    const onAppearanceSync = (e: Event) => {
      const detail = (e as CustomEvent<{ appearance?: OrdisAppearance } | undefined>).detail;
      if (detail?.appearance) {
        const nextAppearance = parseOrdisAppearance(detail.appearance);
        setCompanionState(prev =>
          prev.appearance === nextAppearance ? prev : { ...prev, appearance: nextAppearance },
        );
      } else {
        setCompanionState(readCompanionState());
      }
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
    window.addEventListener(ORDIS_APPEARANCE_EVENT, onAppearanceSync);
    window.addEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, syncAssistantState);
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', syncAssistantState);
    const offNativeState = native
      ? listen<OrdisStoredState>('ordis-state-sync', event => {
          if (!aliveRef.current || !event.payload) return;
          const parsed = parseOrdisState(JSON.stringify(event.payload));
          try {
            const cur = readCompanionState();
            if (serializeOrdisState(cur) !== serializeOrdisState(parsed)) {
              localStorage.setItem(ORDIS_STORAGE_KEY, serializeOrdisState(parsed));
            }
          } catch {
            // Ignore storage errors.
          }
          setCompanionState(parsed);
        })
      : null;
    const offFloatState = native
      ? listen<{ hidden?: boolean }>('ordis-float-state', event => {
          if (!aliveRef.current || typeof event.payload?.hidden !== 'boolean') return;
          const nextHidden = event.payload.hidden;
          setCompanionState(prev => {
            if (prev.hidden === nextHidden) return prev;
            const next = { ...readCompanionState(), hidden: nextHidden };
            try {
              localStorage.setItem(ORDIS_STORAGE_KEY, serializeOrdisState(next));
            } catch {
              // Ignore storage errors.
            }
            return next;
          });
        })
      : null;
    return () => {
      aliveRef.current = false;
      genAbortRef.current?.abort();
      genAbortRef.current = null;
      window.removeEventListener(ORDIS_STATE_SYNC_EVENT, onStateSync);
      window.removeEventListener(ORDIS_APPEARANCE_EVENT, onAppearanceSync);
      window.removeEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, syncAssistantState);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', syncAssistantState);
      void offNativeState?.then(fn => fn()).catch(() => {});
      void offFloatState?.then(fn => fn()).catch(() => {});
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

  const handlePetSizeChange = (rawSize: number) => {
    const latest = readCompanionState();
    const next: OrdisStoredState = {
      ...latest,
      appearance: ordisAppearance,
      petSize: normalizeOrdisPetSize(rawSize),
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

  const handleShowcaseAction = (actionId: CompanionShowcaseActionId) => {
    if (reduced) return;
    if (companionState.hidden) {
      handleToggleFloatingVisible(true);
    }
    const payload = { showcase: actionId };
    try {
      window.dispatchEvent(new CustomEvent(ORDIS_BEHAVIOR_EVENT, { detail: payload }));
    } catch {
      // Ignore non-browser environments.
    }
    if (native) {
      void emit('ordis-behavior', payload).catch(() => {});
    }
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
      const { generateOrdisQuipPack } = await import('./assistantClient');
      if (!aliveRef.current || controller.signal.aborted) return;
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
      const detail = formatAssistantErrorMessage(err, lang);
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

  const foundryCatalogById = useMemo(
    () => new Map(foundryCatalog.map(item => [item.id, item])),
    [foundryCatalog],
  );

  const foundrySearchMatches = useMemo(() => {
    const q = foundryQuery.trim();
    if (!q || foundryCatalog.length === 0) return [];
    const out: FoundryCatalogItemLike[] = [];
    for (const item of foundryCatalog) {
      if (foundryPrefs.whitelistIds.includes(item.id)) continue;
      if (searchText(q, item.name, item.zh ?? '', item.id)) {
        out.push(item);
        if (out.length >= 8) break;
      }
    }
    return out;
  }, [foundryCatalog, foundryQuery, foundryPrefs.whitelistIds]);

  useEffect(() => {
    if (foundryCatalog.length > 0) return;
    if (!foundryQuery.trim() && foundryPrefs.whitelistIds.length === 0) return;
    let alive = true;
    void fetchJsonCached<{ items?: FoundryCatalogItemLike[] }>(
      '/catalog.json',
      'Catalog unavailable',
    )
      .then(data => {
        if (alive && Array.isArray(data?.items)) {
          setFoundryCatalog(data.items);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [foundryCatalog.length, foundryQuery, foundryPrefs.whitelistIds.length]);

  const handlePreviewFoundryReminder = () => {
    const firstId = foundryPrefs.whitelistIds[0];
    const matched = firstId ? foundryCatalogById.get(firstId) : undefined;
    const sample: OrdisFoundryReadyNotice = matched
      ? {
          id: `preview-${Date.now()}`,
          itemId: matched.id,
          itemType: matched.id,
          nameEn: matched.name,
          nameZh: matched.zh?.trim() || matched.name,
          foundryCategory: classifyFoundryCategory({
            itemId: matched.id,
            name: matched.name,
            catalogCategory: matched.category,
          }),
          ...(matched.category ? { catalogCategory: matched.category } : {}),
          ...(matched.image ? { image: matched.image } : {}),
          ...(matched.imageUrl ? { imageUrl: matched.imageUrl } : {}),
          completedAtMs: Date.now(),
        }
      : {
          id: `preview-${Date.now()}`,
          itemId: '/Lotus/Types/Items/MiscItems/Forma',
          itemType: '/Lotus/Types/Recipes/Components/FormaBlueprint',
          nameEn: 'Forma',
          nameZh: 'Forma（福马）',
          foundryCategory: 'upgrade',
          catalogCategory: 'misc',
          image: '/reference/artwork/2670d88b3149697b55f67891.png',
          completedAtMs: Date.now(),
        };
    window.dispatchEvent(
      new CustomEvent<OrdisFoundryReadyNotice>(ORDIS_FOUNDRY_PREVIEW_EVENT, { detail: sample }),
    );
    if (native) {
      void emit('ordis-foundry-preview', sample).catch(() => {});
    }
  };

  const subTabItems = useMemo(
    () =>
      [
        ['companion', L('桌宠与感知', 'Companion')] as const,
        ['alerts', L('游戏提醒', 'Game Alerts')] as const,
        ['ai', L('模型连接', 'Model & Key')] as const,
        ['advanced', L('语音与记忆', 'Voice & Memory')] as const,
      ] as const,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [en],
  );

  return (
    <>
      <div
        className="ordisSettingsSubNav"
        role="tablist"
        aria-label={L('Ordis 设置分组', 'Ordis setting groups')}
      >
        {subTabItems.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            className="ordisSettingsSubTab motionTabBtn"
            aria-selected={subTab === id}
            onClick={() => setSubTab(id)}
          >
            {subTab === id && (
              <TabPill
                layoutId="ordis-settings-subtab-pill"
                className="motionTabPill ordisSettingsSubTabPill"
              />
            )}
            <span className="motionTabLabel">{label}</span>
          </button>
        ))}
      </div>

      <m.div
        key={subTab}
        className="ordisSettingsSubPanel"
        role="tabpanel"
        {...panelSwitchMotionProps(motion)}
      >
      {subTab === 'companion' && (
        <>
          <section
            className="settingGroup ordisReactionSettings ordisCompanionGroup"
            data-setting-section="ordis-companion"
          >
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
                <span>{L('悬浮 Ordis 尺寸', 'Floating Ordis size')}</span>
                <small>
                  {L(
                    '自定义桌面悬浮 Ordis 大小（68–168 px），调整后即时生效',
                    'Adjust floating Ordis size (68–168 px); applies immediately',
                  )}
                </small>
              </div>
              <div className="ordisSizeControl">
                <div className="ordisSizeSliderWrap">
                  <input
                    type="range"
                    aria-label={L('悬浮 Ordis 尺寸', 'Floating Ordis size')}
                    min={MIN_ORDIS_PET_SIZE}
                    max={MAX_ORDIS_PET_SIZE}
                    step={4}
                    value={normalizeOrdisPetSize(companionState.petSize)}
                    onChange={e => handlePetSizeChange(Number(e.target.value))}
                  />
                  <span className="ordisSizeValue">{normalizeOrdisPetSize(companionState.petSize)}px</span>
                </div>
                <div className="ordisSizePresetRow" role="group" aria-label={L('尺寸预设', 'Size presets')}>
                  {ORDIS_PET_SIZE_PRESETS.map(preset => {
                    const active = normalizeOrdisPetSize(companionState.petSize) === preset;
                    const label =
                      preset === 76
                        ? L('小 76', 'S 76')
                        : preset === 104
                          ? L('标准 104', 'M 104')
                          : preset === 132
                            ? L('大 132', 'L 132')
                            : L('超大 160', 'XL 160');
                    return (
                      <button
                        key={preset}
                        type="button"
                        className={'ordisSizePresetBtn' + (active ? ' is-active' : '')}
                        onClick={() => handlePetSizeChange(preset)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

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

              <div
                className="ordisShowcaseBar"
                role="group"
                aria-label={L('动作试演', 'Action Showcase')}
              >
                <span className="ordisShowcaseLabel">
                  <Play size={11} aria-hidden="true" />
                  <span>{L('动作试演', 'Showcase')}</span>
                </span>
                <div className="ordisShowcasePills">
                  {getCompanionShowcaseActions(ordisAppearance).map(act => (
                    <button
                      key={act.id}
                      type="button"
                      disabled={reduced}
                      className="ordisShowcasePill"
                      title={
                        reduced
                          ? L('减少动效已开启，动作试演已停用', 'Disabled while Reduce Motion is active')
                          : en
                            ? act.titleEn
                            : act.titleZh
                      }
                      onClick={() => handleShowcaseAction(act.id)}
                    >
                      {en ? act.shortEn : act.shortZh}
                    </button>
                  ))}
                </div>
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

            <div className="settingRow">
              <div>
                <span>{L('主动发言与 AI 搭话间隔', 'Active chatter & AI cooldown')}</span>
                <small>
                  {L(
                    '统一限制待机闲聊、AI 主动搭话及非紧急事件气泡的最短间隔（默认 20 分钟）',
                    'Minimum cooldown between idle chatter, proactive AI remarks, and ambient bubbles (default 20 min)',
                  )}
                </small>
              </div>
              <div className="ordisSizeControl">
                <div className="ordisSizeSliderWrap">
                  <input
                    type="range"
                    aria-label={L('主动发言与 AI 搭话间隔', 'Active chatter & AI cooldown')}
                    min={MIN_ORDIS_CHATTER_INTERVAL_MIN}
                    max={MAX_ORDIS_CHATTER_INTERVAL_MIN}
                    step={5}
                    value={normalizeChatterIntervalMinutes(idlePrefs.chatterIntervalMinutes)}
                    onChange={e =>
                      updateIdlePrefs({
                        chatterIntervalMinutes: normalizeChatterIntervalMinutes(Number(e.target.value)),
                      })
                    }
                  />
                  <span className="ordisSizeValue">
                    {L(
                      `${normalizeChatterIntervalMinutes(idlePrefs.chatterIntervalMinutes)} 分钟`,
                      `${normalizeChatterIntervalMinutes(idlePrefs.chatterIntervalMinutes)} min`,
                    )}
                  </span>
                </div>
                <div
                  className="ordisSizePresetRow"
                  role="group"
                  aria-label={L('发言间隔预设', 'Chatter interval presets')}
                >
                  {ORDIS_CHATTER_INTERVAL_PRESETS.map(preset => {
                    const active =
                      normalizeChatterIntervalMinutes(idlePrefs.chatterIntervalMinutes) === preset;
                    const label =
                      preset === 5
                        ? L('活跃 5m', 'Lively 5m')
                        : preset === 20
                          ? L('默认 20m', 'Default 20m')
                          : preset === 35
                            ? L('安静 35m', 'Quiet 35m')
                            : L('极简 60m', 'Zen 60m');
                    return (
                      <button
                        key={preset}
                        type="button"
                        className={'ordisSizePresetBtn' + (active ? ' is-active' : '')}
                        onClick={() => updateIdlePrefs({ chatterIntervalMinutes: preset })}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <label className="settingRow">
              <div>
                <span>{L('允许自主移动', 'Autonomous movement')}</span>
                <small>
                  {L(
                    '空闲时低频巡逻或变换停靠位置；关闭后保持原地安稳悬浮',
                    'Patrol and shift resting spots calmly while idle; stays put when off',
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

            <div className="settingRow">
              <div>
                <span>{L('小动作与巡游间隔', 'Idle motion & patrol interval')}</span>
                <small>
                  {L(
                    '控制桌面待机小动作、巡游跃迁、窗口停驻踱步及对话伴随动作的触发间隔（默认 5 分钟）',
                    'Interval between idle animations, patrols, window strolling, and passive chat gestures (default 5 min)',
                  )}
                </small>
              </div>
              <div className="ordisSizeControl">
                <div className="ordisSizeSliderWrap">
                  <input
                    type="range"
                    aria-label={L('小动作与巡游间隔', 'Idle motion & patrol interval')}
                    min={MIN_ORDIS_MOTION_INTERVAL_MIN}
                    max={MAX_ORDIS_MOTION_INTERVAL_MIN}
                    step={1}
                    value={normalizeMotionIntervalMinutes(idlePrefs.motionIntervalMinutes)}
                    onChange={e =>
                      updateIdlePrefs({
                        motionIntervalMinutes: normalizeMotionIntervalMinutes(Number(e.target.value)),
                      })
                    }
                  />
                  <span className="ordisSizeValue">
                    {L(
                      `${normalizeMotionIntervalMinutes(idlePrefs.motionIntervalMinutes)} 分钟`,
                      `${normalizeMotionIntervalMinutes(idlePrefs.motionIntervalMinutes)} min`,
                    )}
                  </span>
                </div>
                <div
                  className="ordisSizePresetRow"
                  role="group"
                  aria-label={L('动作间隔预设', 'Motion interval presets')}
                >
                  {ORDIS_MOTION_INTERVAL_PRESETS.map(preset => {
                    const active =
                      normalizeMotionIntervalMinutes(idlePrefs.motionIntervalMinutes) === preset;
                    const label =
                      preset === 1
                        ? L('灵动 1m', 'Lively 1m')
                        : preset === 5
                          ? L('默认 5m', 'Default 5m')
                          : preset === 10
                            ? L('沉稳 10m', 'Calm 10m')
                            : L('静默 20m', 'Still 20m');
                    return (
                      <button
                        key={preset}
                        type="button"
                        className={'ordisSizePresetBtn' + (active ? ' is-active' : '')}
                        onClick={() => updateIdlePrefs({ motionIntervalMinutes: preset })}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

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

          <OrdisAiSettings section="perception" />
        </>
      )}

      {subTab === 'alerts' && (
        <>
          <section
            className="settingGroup ordisReactionSettings ordisFoundryReminderGroup"
            data-setting-section="ordis-foundry-alert"
          >
            <div className="settingsSectionHeader">
              <h2>{L('铸造厂完工提醒', 'Foundry Completion Reminders')}</h2>
              <div className="ordisFoundryHeaderActions">
                <button
                  type="button"
                  className="ordisSettingsResetBtn"
                  disabled={!foundryPrefs.enabled}
                  onClick={handlePreviewFoundryReminder}
                >
                  <Hammer size={13} aria-hidden="true" />
                  <span>{L('预览展示', 'Preview')}</span>
                </button>
                <button
                  type="button"
                  className="ordisSettingsResetBtn"
                  onClick={resetFoundryPrefs}
                >
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>{L('恢复默认', 'Reset defaults')}</span>
                </button>
              </div>
            </div>

            <label className="settingRow">
              <div>
                <span>{L('启用铸造厂完工提醒', 'Enable Foundry completion alerts')}</span>
                <small>
                  {L(
                    '仅提醒打开软件后新锻造完成的道具（启动前已完工的不提醒），展示道具图标并提示领取',
                    'Only alerts for crafts that finish while TennoLedger is open (pre-finished items never spam)',
                  )}
                </small>
              </div>
              <input
                type="checkbox"
                role="switch"
                checked={foundryPrefs.enabled}
                onChange={e => updateFoundryPrefs({ enabled: e.target.checked })}
              />
            </label>

            <div className={'settingRow' + (!foundryPrefs.enabled ? ' is-muted-row' : '')}>
              <div>
                <span>{L('过滤方式', 'Filter mode')}</span>
                <small>
                  {L(
                    '按种类过滤（白名单道具始终放行），或仅提醒白名单内关注的道具',
                    'Filter by item category (whitelisted items always notify) or notify whitelist only',
                  )}
                </small>
              </div>
              <ThemeSelect
                label={L('过滤方式', 'Filter mode')}
                disabled={!foundryPrefs.enabled}
                value={foundryPrefs.mode}
                options={[
                  ['categories', L('按道具种类过滤', 'Filter by category')],
                  ['whitelist', L('仅白名单道具', 'Whitelist only')],
                ]}
                onChange={v => updateFoundryPrefs({ mode: v as OrdisFoundryFilterMode })}
              />
            </div>

            {foundryPrefs.mode === 'categories' && (
              <div className={'ordisFoundryCategoryGrid' + (!foundryPrefs.enabled ? ' is-disabled' : '')}>
                {ORDIS_FOUNDRY_CATEGORIES.map(cat => {
                  const checked = foundryPrefs.categories[cat];
                  return (
                    <label key={cat} className={'ordisFoundryCatChip' + (checked ? ' is-checked' : '')}>
                      <input
                        type="checkbox"
                        disabled={!foundryPrefs.enabled}
                        checked={checked}
                        onChange={e => toggleFoundryCategory(cat, e.target.checked)}
                      />
                      <span>{en ? FOUNDRY_CATEGORY_LABELS[cat].en : FOUNDRY_CATEGORY_LABELS[cat].zh}</span>
                    </label>
                  );
                })}
              </div>
            )}

            <div className={'ordisFoundryWhitelistBox' + (!foundryPrefs.enabled ? ' is-disabled' : '')}>
              <div className="ordisFoundryWhitelistHead">
                <span>
                  {L('道具白名单', 'Item whitelist')} ({foundryPrefs.whitelistIds.length})
                </span>
                <small>
                  {foundryPrefs.mode === 'whitelist'
                    ? L('当前仅提醒以下白名单道具', 'Only items below will trigger reminders')
                    : L('即使对应种类被屏蔽，白名单道具仍会提醒', 'Always notify these items even if their category is muted')}
                </small>
              </div>

              <div className="ordisFoundrySearchWrap">
                <input
                  type="text"
                  className="ordisFoundrySearchInput"
                  disabled={!foundryPrefs.enabled}
                  value={foundryQuery}
                  onChange={e => setFoundryQuery(e.target.value)}
                  placeholder={L('搜索道具加入白名单（如 Forma、Wisp Prime、绝路）…', 'Search catalog item to whitelist (e.g. Forma, Wisp Prime)…')}
                />
                {foundrySearchMatches.length > 0 && (
                  <div className="ordisFoundrySearchList" role="listbox">
                    {foundrySearchMatches.map(item => (
                      <button
                        key={item.id}
                        type="button"
                        className="ordisFoundrySearchOption"
                        onClick={() => {
                          addFoundryWhitelistId(item.id);
                          setFoundryQuery('');
                        }}
                      >
                        <span>{en ? item.name : item.zh || item.name}</span>
                        <Plus size={12} aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {foundryPrefs.whitelistIds.length > 0 && (
                <div className="ordisFoundryWhitelistChips">
                  {foundryPrefs.whitelistIds.map(id => {
                    const item = foundryCatalogById.get(id);
                    const label = item
                      ? en
                        ? item.name
                        : item.zh || item.name
                      : id.split('/').pop() || id;
                    return (
                      <span key={id} className="ordisFoundryWhitelistTag">
                        <span>{label}</span>
                        <button
                          type="button"
                          disabled={!foundryPrefs.enabled}
                          aria-label={L(`移除 ${label}`, `Remove ${label}`)}
                          onClick={() => removeFoundryWhitelistId(id)}
                        >
                          <X size={11} aria-hidden="true" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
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
                    '感知白金交易、钢铁精华与阿耶收获、MOD 强化、洗紫卡及虚空商人消费并播报加算动效',
                    'React with addition counters and visuals for Platinum trades, Steel Essence, Aya, Endo, Kuva, and Ducats',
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
            <h2>{L('AI 动态台词包（可选增强）', 'AI Dynamic Quip Pack (Optional)')}</h2>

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
                    {L('可在「模型连接」配置 AI 后生成专属台词（当前使用内置语料池）', 'Configure a model in Model & Key to generate custom lines')}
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
      )}

      {subTab === 'ai' && <OrdisAiSettings section="ai" />}

      {subTab === 'advanced' && (
        <>
          <OrdisVoiceSettings />
          <OrdisAiSettings section="memory" />
          <details className="settingsMaintenance">
            <summary>
              {L('进阶：自定义动作编排协议与双向 MCP 生态', 'Advanced: Choreography Protocol & Bidirectional MCP')}
            </summary>
            <OrdisChoreographySettings />
            <div style={{ marginTop: 12 }}>
              <OrdisAiSettings section="mcp" />
            </div>
          </details>
        </>
      )}
      </m.div>
    </>
  );
}
