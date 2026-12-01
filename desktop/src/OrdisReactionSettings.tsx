import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { generateOrdisQuipPack } from './assistantClient';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_PROFILES_STORAGE_KEY,
  getActiveAssistantProfile,
  parseStoredAssistantConfigStore,
  validateAssistantConfig,
} from './assistantConfigModel';
import { listSavedAssistantKeyProfiles } from './assistantRuntime';
import { showErrorToast, showSuccessToast } from './appToast';
import OrdisAvatar from './OrdisAvatar';
import type { OrdisAppearance } from './ordisModel';
import {
  ORDIS_REACTION_THRESHOLD_BOUNDS,
  countOrdisQuipPackLines,
  type OrdisReactionKind,
  type OrdisReactionThresholdKey,
} from './ordisReactionModel';
import { OrdisResourceIcon } from './OrdisReactionFx';
import { useOrdisAppearance } from './useOrdisAppearance';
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
    captionZh: '猫头鹰实体无人机 · 丰富眼部与侧翼表情',
    captionEn: 'Physical owl drone · expressive eyes & wings',
  },
  {
    id: 'cephalon',
    titleZh: '经典中枢（全息方块）',
    titleEn: 'Classic Cephalon (Cube)',
    captionZh: '原版碎裂冰蓝全息方块 · 3D 视差光效',
    captionEn: 'Fractured cyan hologram · 3D parallax shimmer',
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
    key: 'endoSpendMin',
    kind: 'endo_spend',
    zh: 'Endo 消费阈值',
    en: 'Endo spend',
    unitZh: 'Endo',
    unitEn: 'Endo',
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

export default function OrdisReactionSettings() {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const lang: 'zh' | 'en' = en ? 'en' : 'zh';
  const L = (zh: string, english: string) => (en ? english : zh);
  const { prefs, update, reset } = useOrdisReactionPrefs();
  const { pack, savePack, clearPack } = useOrdisQuipPack();
  const [ordisAppearance, setOrdisAppearance] = useOrdisAppearance();
  const [drafts, setDrafts] = useState<Partial<Record<OrdisReactionThresholdKey, string>>>({});
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [assistantConfig, setAssistantConfig] = useState(readAssistantProfile);
  const [generating, setGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const aliveRef = useRef(true);
  const genAbortRef = useRef<AbortController | null>(null);

  const profileHasSavedKey = (list: string[], profileId: string) =>
    list.includes(profileId) || (profileId === 'default' && list.includes('__legacy__'));

  useEffect(() => {
    aliveRef.current = true;
    const syncAssistantState = () => {
      const profile = readAssistantProfile();
      setAssistantConfig(profile);
      void listSavedAssistantKeyProfiles()
        .then(list => {
          if (aliveRef.current) {
            setHasSavedKey(profileHasSavedKey(list, profile.id));
          }
        })
        .catch(() => {
          if (aliveRef.current) setHasSavedKey(false);
        });
    };
    syncAssistantState();
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === ASSISTANT_PROFILES_STORAGE_KEY ||
        e.key === ASSISTANT_CONFIG_STORAGE_KEY ||
        e.key === null
      ) {
        syncAssistantState();
      }
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', syncAssistantState);
    return () => {
      aliveRef.current = false;
      genAbortRef.current?.abort();
      genAbortRef.current = null;
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', syncAssistantState);
    };
  }, []);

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
      const profiles = await listSavedAssistantKeyProfiles();
      savedKey = profileHasSavedKey(profiles, currentProfile.id);
      if (aliveRef.current) setHasSavedKey(savedKey);
    } catch {
      savedKey = false;
    }

    if (!aliveRef.current) return;
    const check = validateAssistantConfig(currentProfile, savedKey);
    if (!check.ok) {
      const msg = L(
        '请先在 Ordis 中配置模型与密钥',
        'Configure a model and API key in Ordis first',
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
    <section className="settingGroup ordisReactionSettings">
      <div className="settingsSectionHeader">
        <h2>{L('Ordis 悬浮助手与动态反应', 'Ordis Companion & Reactions')}</h2>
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

      <div className="ordisAppearanceSection">
        <div className="ordisAppearanceHeading">
          <span>{L('Ordis 外观形态', 'Ordis appearance')}</span>
          <small>
            {L(
              '实时切换悬浮助手、侧边栏、对话抽屉与游戏覆盖层中的 Ordis 形态。',
              'Switch Ordis’s look instantly across the floating companion, sidebar, drawer, and overlay.',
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

      <label className="settingRow">
        <div>
          <span>{L('启用 Ordis 交易与资源动态反应', 'Enable Ordis trade & resource reactions')}</span>
          <small>
            {L(
              '实时感知白金交易、MOD 强化、洗紫卡、虚空商人消费与阿耶换核桃，以纯视觉动效与余额滚动条播报（无音效，遵循减少动效分层）。',
              'React silently with in-game item visuals and a rolling balance counter for Platinum trades, Endo, Kuva, Ducats, and Aya Relic exchanges.',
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

      <div className={'ordisAiPackSection' + (!prefs.enabled ? ' is-disabled' : '')}>
        <label className="settingRow ordisAiPackToggleRow">
          <div>
            <span>{L('使用 AI 动态台词包', 'Use AI dynamic quip pack')}</span>
            <small>
              {L(
                '一键批量生成奥迪斯专属语料并缓存到本地，触发时 0ms 响应且不消耗单次 Token。',
                'Batch-generate and locally cache custom Ordis quips for 0ms trigger latency and zero per-event token cost.',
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
                {L('请先在 Ordis 中配置模型', 'Configure a model in Ordis first')}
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
      </div>
    </section>
  );
}
