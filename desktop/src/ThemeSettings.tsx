import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme, useThemeLibrary } from './useTheme';
import { useMotionPreferences } from './useMotionPreferences';
import { useMotion } from './MotionProvider';
import { native } from './api';
import { communityThemes } from './themeCatalog';
import {
  auditThemeContrast,
  changeThemeMotion,
  changeThemeSlot,
  isLightTheme,
  parseTheme,
  parseThemeText,
  serializeAlecaTheme,
  serializeTheme,
  serializeThemeCss,
  themePresetMeta,
  themePresets,
  type Theme,
  type ThemeSlot,
} from './themeModel';
import {
  DEFAULT_THEME_MOTION,
  MOTION_AUTHORITY_MODES,
  MOTION_PRESETS,
  MOTION_PROFILE_LIST,
  clampMotionSpeed,
  normalizeThemeMotion,
  type MotionAuthorityMode,
  type MotionProfileId,
  type ThemeMotionConfig,
} from './motionModel';
import { showErrorToast, showSuccessToast } from './appToast';
import ThemePreviewStage from './ThemePreviewStage';
import './theme.css';

const labels: Record<ThemeSlot, [string, string]> = {
  'color-bg-1': ['背景 1', 'Background 1'],
  'color-bg-2': ['背景 2', 'Background 2'],
  'color-bg-3': ['背景 3', 'Background 3'],
  'color-card': ['卡片', 'Card'],
  'color-card-hover': ['卡片 · 悬停', 'Card · Hover'],
  'color-card-active': ['卡片 · 按下', 'Card · Active'],
  'color-tab': ['标签', 'Tab'],
  'color-tab-hover': ['标签 · 悬停', 'Tab · Hover'],
  'color-tab-active': ['标签 · 选中', 'Tab · Active'],
  'color-buy': ['买入', 'Buy'],
  'color-buy-hover': ['买入 · 悬停', 'Buy · Hover'],
  'color-buy-active': ['买入 · 按下', 'Buy · Active'],
  'color-sell': ['卖出', 'Sell'],
  'color-sell-hover': ['卖出 · 悬停', 'Sell · Hover'],
  'color-sell-active': ['卖出 · 按下', 'Sell · Active'],
  'color-navigation': ['导航', 'Navigation'],
  'color-navigation-hover': ['导航 · 悬停', 'Navigation · Hover'],
  'color-navigation-active': ['导航 · 选中', 'Navigation · Active'],
  'color-text': ['文字', 'Text'],
  'color-text-bg': ['背景上文字', 'Text on BG'],
  'color-icons': ['图标', 'Icons'],
  'color-icons-bg': ['背景上图标', 'Icons on BG'],
};

const SLOT_GROUPS: readonly { id: string; zh: string; en: string; slots: readonly ThemeSlot[] }[] = [
  { id: 'surfaces', zh: '背景层级', en: 'Surfaces', slots: ['color-bg-1', 'color-bg-2', 'color-bg-3'] },
  { id: 'cards', zh: '卡片状态', en: 'Cards', slots: ['color-card', 'color-card-hover', 'color-card-active'] },
  { id: 'tabs', zh: '标签与强调', en: 'Tabs & Accents', slots: ['color-tab', 'color-tab-hover', 'color-tab-active'] },
  {
    id: 'trade',
    zh: '交易买卖',
    en: 'Buy & Sell',
    slots: ['color-buy', 'color-buy-hover', 'color-buy-active', 'color-sell', 'color-sell-hover', 'color-sell-active'],
  },
  {
    id: 'text',
    zh: '导航、文字与图标',
    en: 'Navigation, Text & Icons',
    slots: [
      'color-navigation',
      'color-navigation-hover',
      'color-navigation-active',
      'color-text',
      'color-text-bg',
      'color-icons',
      'color-icons-bg',
    ],
  },
];

const MOTION_MODE_COPY: Record<MotionAuthorityMode, { zh: string; en: string; descZh: string; descEn: string }> = {
  'follow-theme': {
    zh: '跟随主题预设',
    en: 'Follow theme',
    descZh: '随切换配色自动套用主题自带的动效风格',
    descEn: 'Automatically uses each theme’s bundled motion recipe',
  },
  custom: {
    zh: '全局锁定自定义',
    en: 'Global custom lock',
    descZh: '切换配色主题时始终保持你微调好的动效配置',
    descEn: 'Keeps your tuned motion recipe across all theme switches',
  },
  reduced: {
    zh: '全局减少动效',
    en: 'Global reduced',
    descZh: '仅保留 Tier 1 悬停变色、开关滑动与轻量淡入',
    descEn: 'Strict Tier 1 hover, switch & subtle opacity feedback only',
  },
};

const MOTION_PROFILE_COPY: Record<MotionProfileId, { zh: string; en: string; descZh: string; descEn: string }> = {
  orokin: {
    zh: '标准均衡',
    en: 'Standard',
    descZh: '均衡利落的弹簧与流畅过渡',
    descEn: 'Balanced crisp springs & smooth transitions',
  },
  fluid: {
    zh: '柔和弹簧',
    en: 'Fluid Spring',
    descZh: '更舒展的弹性物理与轻浮感',
    descEn: 'Expressive spring physics & softer lift',
  },
  snappy: {
    zh: '极速干脆',
    en: 'Snappy',
    descZh: '低延迟快响应，关闭多余模糊',
    descEn: 'Fast low-latency feel without ambient blur',
  },
  reduced: {
    zh: '轻量淡入',
    en: 'Reduced',
    descZh: '静谧基线，可按需单独开启某项通道',
    descEn: 'Calm baseline; selectively opt in to channels below',
  },
};

type PresetFilter = 'all' | 'dark' | 'light' | 'community' | 'saved';

type CatalogCardItem = {
  key: string;
  theme: Theme;
  source: 'curated' | 'community' | 'saved';
  category: 'dark' | 'light' | 'community' | 'saved';
  displayName: string;
  tagline?: string;
};

export default function ThemeSettings() {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (a: string, b: string) => (en ? b : a);
  const [saved, save, storageError] = useTheme();
  const presets = useThemeLibrary();
  const { preferences: motionPreferences, setPreferences: setMotionPreferences, setMode: setMotionMode } =
    useMotionPreferences();
  const motionState = useMotion();
  const [draft, setDraft] = useState<Theme>(saved ?? themePresets[0]);
  const [hoverTheme, setHoverTheme] = useState<Theme | null>(null);
  const [filter, setFilter] = useState<PresetFilter>('all');
  const [message, setMessage] = useState('');

  useEffect(() => setDraft(saved ?? themePresets[0]), [saved]);

  const editableMotion = useMemo<ThemeMotionConfig>(
    () =>
      motionPreferences.mode === 'custom'
        ? normalizeThemeMotion(motionPreferences.custom)
        : normalizeThemeMotion(draft.motion ?? DEFAULT_THEME_MOTION),
    [motionPreferences.mode, motionPreferences.custom, draft.motion],
  );
  const contrastAudit = useMemo(() => auditThemeContrast(draft), [draft]);
  const systemForcedReduced =
    motionPreferences.respectSystemReducedMotion && motionState.systemReduced;
  const channelsLocked = motionPreferences.mode === 'reduced' || systemForcedReduced;

  async function run(fn: () => unknown | Promise<unknown>) {
    try {
      setMessage('');
      await fn();
    } catch (e) {
      const text = String(e);
      setMessage(text);
      showErrorToast(text);
    }
  }

  const apply = (theme: Theme) => {
    const clean = parseTheme(theme);
    setDraft(clean);
    save(clean);
  };

  const updateMotion = (nextMotion: ThemeMotionConfig) => {
    if (motionPreferences.mode === 'custom') {
      setMotionPreferences({
        ...motionPreferences,
        mode: 'custom',
        custom: nextMotion,
      });
      return;
    }
    if (motionPreferences.mode === 'reduced') {
      if (nextMotion.profile === 'reduced') return;
      setMotionPreferences({
        ...motionPreferences,
        mode: 'custom',
        custom: nextMotion,
      });
      return;
    }
    const updated = changeThemeMotion(draft, nextMotion);
    apply(updated);
  };

  const switchAuthorityMode = (nextMode: MotionAuthorityMode) => {
    if (nextMode === 'custom') {
      setMotionPreferences({
        ...motionPreferences,
        mode: 'custom',
        custom: normalizeThemeMotion(draft.motion ?? motionPreferences.custom),
      });
      return;
    }
    setMotionMode(nextMode);
  };

  const importTheme = async (text: string, notify = true) => {
    const theme = parseThemeText(text);
    await presets.add(theme);
    apply(theme);
    const status = L('主题已导入', 'Theme imported');
    setMessage(status);
    if (notify) showSuccessToast(status);
  };

  const isActive = (theme: Theme) =>
    saved?.name === theme.name &&
    saved.author === theme.author &&
    JSON.stringify(saved.palette) === JSON.stringify(theme.palette);

  const download = (text: string, extension: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = (draft.name.replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 64) || 'tennoledger-theme') + extension;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const catalogItems = useMemo<CatalogCardItem[]>(() => {
    const curated: CatalogCardItem[] = themePresets.map((t) => {
      const meta = themePresetMeta[t.id];
      return {
        key: `curated:${t.id}`,
        theme: t,
        source: 'curated',
        category: meta?.category ?? (isLightTheme(t) ? 'light' : 'dark'),
        displayName: en && meta ? meta.enName : t.name,
        tagline: meta ? (en ? meta.taglineEn : meta.taglineZh) : undefined,
      };
    });
    const community: CatalogCardItem[] = communityThemes.map((t) => ({
      key: `community:${t.name}\0${t.author}`,
      theme: t,
      source: 'community',
      category: 'community',
      displayName: t.name,
    }));
    const savedCards: CatalogCardItem[] = presets.library.map((t) => ({
      key: `saved:${t.name}\0${t.author}`,
      theme: t,
      source: 'saved',
      category: 'saved',
      displayName: t.name,
    }));
    return [...curated, ...savedCards, ...community];
  }, [en, presets.library]);

  const filteredItems = useMemo(() => {
    if (filter === 'all') return catalogItems;
    if (filter === 'light') return catalogItems.filter((item) => isLightTheme(item.theme));
    if (filter === 'dark') return catalogItems.filter((item) => item.source === 'curated' && !isLightTheme(item.theme));
    return catalogItems.filter((item) => item.category === filter);
  }, [catalogItems, filter]);

  const filterTabs: readonly { id: PresetFilter; label: string; count: number }[] = [
    { id: 'all', label: L('全部', 'All'), count: catalogItems.length },
    { id: 'dark', label: L('深色现代', 'Modern Dark'), count: catalogItems.filter((i) => i.source === 'curated' && !isLightTheme(i.theme)).length },
    { id: 'light', label: L('浅色护眼', 'Light'), count: catalogItems.filter((i) => isLightTheme(i.theme)).length },
    { id: 'community', label: L('社区', 'Community'), count: communityThemes.length },
    ...(presets.library.length > 0
      ? [{ id: 'saved' as const, label: L('已保存', 'Saved'), count: presets.library.length }]
      : []),
  ];

  const previewTarget = hoverTheme ?? draft;

  return (
    <div className="themeSettings">
      <ThemePreviewStage
        theme={previewTarget}
        previewingHover={hoverTheme !== null}
        en={en}
        motionPreferences={motionPreferences}
        systemReduced={motionState.systemReduced}
      />

      <section className="settingGroup" data-setting-section="themes-catalog">
        <div className="themeSectionHead">
          <h2>{L('主题预设库', 'Theme presets')}</h2>
          <button
            type="button"
            className="themePreviewActionBtn"
            aria-pressed={!saved}
            onClick={() => void run(() => { save(null); setDraft(themePresets[0]); })}
          >
            {L('恢复默认主题', 'Reset to default')}
          </button>
        </div>

        <div className="themePresetFilters" role="group" aria-label={L('预设分类筛选', 'Preset category filters')}>
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={filter === tab.id}
              onClick={() => setFilter(tab.id)}
            >
              {tab.label} ({tab.count})
            </button>
          ))}
        </div>

        <div className="themePresetGrid" onMouseLeave={() => setHoverTheme(null)}>
          {filteredItems.map((item, idx) => {
            const t = item.theme;
            const active = isActive(t);
            const stagger = !motionState.reduced && motionState.config.pageTransitions && idx < 8;
            return (
              <button
                key={`${filter}:${item.key}`}
                type="button"
                className={'themePresetCard' + (stagger ? ' motionStaggerItem' : '')}
                style={stagger ? ({ '--stagger-i': idx } as CSSProperties) : undefined}
                aria-pressed={active}
                title={item.tagline ?? `${item.displayName} · ${t.author}`}
                onMouseEnter={() => setHoverTheme(t)}
                onFocus={() => setHoverTheme(t)}
                onBlur={() => setHoverTheme(null)}
                onClick={() => void run(() => apply(t))}
              >
                <div
                  className="themeMiniWindow"
                  style={{
                    background: t.palette['color-bg-1'],
                    borderColor: t.colors.border,
                  }}
                  aria-hidden="true"
                >
                  <div
                    className="themeMiniSidebar"
                    style={{
                      background: t.palette['color-bg-1'],
                      borderColor: t.colors.border,
                    }}
                  >
                    <span className="themeMiniNavActive" style={{ background: t.palette['color-tab-active'] }} />
                    <span className="themeMiniNavItem" style={{ background: t.palette['color-navigation'] }} />
                    <span className="themeMiniNavItem" style={{ background: t.palette['color-navigation'] }} />
                  </div>
                  <div className="themeMiniMain" style={{ background: t.palette['color-bg-2'] }}>
                    <div className="themeMiniHeader">
                      <span className="themeMiniTitleBar" style={{ background: t.palette['color-text'] }} />
                      <span className="themeMiniPill" style={{ background: t.palette['color-tab-active'] }} />
                    </div>
                    <div className="themeMiniCards">
                      <div
                        className="themeMiniCard"
                        style={{
                          background: t.palette['color-card'],
                          borderColor: t.colors.border,
                        }}
                      >
                        <span className="themeMiniLine" style={{ background: t.palette['color-text'] }} />
                        <span className="themeMiniDot" style={{ background: t.palette['color-buy-active'] }} />
                      </div>
                      <div
                        className="themeMiniCard"
                        style={{
                          background: t.palette['color-card'],
                          borderColor: t.colors.border,
                        }}
                      >
                        <span className="themeMiniLine" style={{ background: t.palette['color-navigation-hover'] }} />
                        <span className="themeMiniDot" style={{ background: t.palette['color-sell-active'] }} />
                      </div>
                    </div>
                  </div>
                </div>
                <div className="themePresetCardFooter">
                  <div className="themePresetCardTitles">
                    <span className="themePresetCardName">{item.displayName}</span>
                    {item.source !== 'curated' && (
                      <small className="themePresetCardAuthor">{t.author || 'Community'}</small>
                    )}
                  </div>
                  {active && <span className="themePresetActiveDot" aria-hidden="true" />}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="settingGroup" data-setting-section="theme-motion">
        <div className="themeSectionHead">
          <h2>{L('主题动效工作室', 'Theme motion studio')}</h2>
          <span className="themePreviewPill">
            {L(MOTION_MODE_COPY[motionPreferences.mode].zh, MOTION_MODE_COPY[motionPreferences.mode].en)} ·{' '}
            {L(MOTION_PROFILE_COPY[motionState.config.profile].zh, MOTION_PROFILE_COPY[motionState.config.profile].en)} ·{' '}
            {motionState.config.speed.toFixed(2)}×
          </span>
        </div>

        <div className="themeMotionModeBar" role="group" aria-label={L('动效管理策略', 'Motion governance mode')}>
          {MOTION_AUTHORITY_MODES.map((modeId) => {
            const copy = MOTION_MODE_COPY[modeId];
            return (
              <button
                key={modeId}
                type="button"
                className="themeMotionModeBtn"
                aria-pressed={motionPreferences.mode === modeId}
                onClick={() => void run(() => switchAuthorityMode(modeId))}
              >
                <strong>{L(copy.zh, copy.en)}</strong>
                <small>{L(copy.descZh, copy.descEn)}</small>
              </button>
            );
          })}
        </div>

        {channelsLocked && (
          <div className="themeMotionReducedBanner" role="status">
            <span>
              {systemForcedReduced
                ? L('操作系统「减少动态效果」已启用，当前强制运行 Tier 1 轻量淡入模式。', 'OS prefers-reduced-motion is active; running Tier 1 subtle fades.')
                : L('全局「减少动效」已启用，所有表现型通道已收拢为 Tier 1 基础反馈。', 'Global Reduce Motion is active; all expressive channels are collapsed to Tier 1.')}
            </span>
            {systemForcedReduced ? (
              <button
                type="button"
                className="themePreviewActionBtn"
                onClick={() =>
                  void run(() =>
                    setMotionPreferences({
                      ...motionPreferences,
                      respectSystemReducedMotion: false,
                    }),
                  )
                }
              >
                {L('忽略系统限制', 'Override OS setting')}
              </button>
            ) : (
              <button
                type="button"
                className="themePreviewActionBtn"
                onClick={() => void run(() => switchAuthorityMode('follow-theme'))}
              >
                {L('切回跟随主题', 'Follow theme motion')}
              </button>
            )}
          </div>
        )}

        <div className="themeMotionGrid" role="group" aria-label={L('动效风格预设', 'Motion style presets')}>
          {MOTION_PROFILE_LIST.map((profileId) => {
            const copy = MOTION_PROFILE_COPY[profileId];
            return (
              <button
                key={profileId}
                type="button"
                className="themeMotionCard"
                disabled={systemForcedReduced}
                aria-pressed={!channelsLocked && editableMotion.profile === profileId}
                onClick={() => void run(() => updateMotion({ ...MOTION_PRESETS[profileId] }))}
              >
                <strong>{L(copy.zh, copy.en)}</strong>
                <small>{L(copy.descZh, copy.descEn)}</small>
              </button>
            );
          })}
        </div>

        <div className="themeMotionSpeedRow">
          <div>
            <span>{L('动效节奏倍率', 'Motion duration scale')}</span>
            <small>{L('0.60× 更快利落 · 1.00× 标准 · 1.50× 柔和舒展（同步缩放弹簧与 CSS 关键帧）', '0.60× faster · 1.00× balanced · 1.50× relaxed (scales springs & CSS keyframes)')}</small>
          </div>
          <div className="themeMotionSpeedControl">
            <input
              type="range"
              aria-label={L('动效节奏倍率', 'Motion duration scale')}
              min={0.6}
              max={1.5}
              step={0.05}
              value={editableMotion.speed}
              disabled={channelsLocked}
              onChange={(e) =>
                void run(() =>
                  updateMotion({
                    ...editableMotion,
                    speed: clampMotionSpeed(Number(e.target.value)),
                  }),
                )
              }
            />
            <span className="themeMotionSpeedValue">{editableMotion.speed.toFixed(2)}×</span>
          </div>
        </div>

        <div className="themeMotionToggleGrid">
          <label className="themeMotionToggleCard">
            <div>
              <span>{L('卡片悬停微浮', 'Card hover lift')}</span>
              <small>{L('悬停卡片时 GPU 合成轻抬', 'GPU-composited hover lift on cards')}</small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={!channelsLocked && editableMotion.hoverLift}
              disabled={channelsLocked}
              onChange={(e) =>
                void run(() => updateMotion({ ...editableMotion, hoverLift: e.target.checked }))
              }
            />
          </label>

          <label className="themeMotionToggleCard">
            <div>
              <span>{L('数字滚动仪', 'Rolling numeric counters')}</span>
              <small>{L('白金/现金/杜卡德变化平滑滚动', 'Smooth digit roll for Platinum & balances')}</small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={!channelsLocked && editableMotion.rollingNumbers}
              disabled={channelsLocked}
              onChange={(e) =>
                void run(() => updateMotion({ ...editableMotion, rollingNumbers: e.target.checked }))
              }
            />
          </label>

          <label className="themeMotionToggleCard">
            <div>
              <span>{L('页面与标签切换过渡', 'Page & tab transitions')}</span>
              <small>{L('切页轻滑、标签滑动胶囊与卡片交错', 'Page slide-fade, sliding pills & card staggers')}</small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={!channelsLocked && editableMotion.pageTransitions}
              disabled={channelsLocked}
              onChange={(e) =>
                void run(() => updateMotion({ ...editableMotion, pageTransitions: e.target.checked }))
              }
            />
          </label>

          <label className="themeMotionToggleCard">
            <div>
              <span>{L('光晕与毛玻璃氛围', 'Ambient glow & blur')}</span>
              <small>{L('里程碑微光、涟漪与全站浮层磨砂', 'Milestone gleam, ripples & backdrop blur')}</small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={!channelsLocked && editableMotion.ambientEffects}
              disabled={channelsLocked}
              onChange={(e) =>
                void run(() => updateMotion({ ...editableMotion, ambientEffects: e.target.checked }))
              }
            />
          </label>

          <label className="themeMotionToggleCard">
            <div>
              <span>{L('图表绘制与数据更新动效', 'Chart reveal & update animations')}</span>
              <small>{L('资产趋势、市场占比与紫卡历史 ECharts 过渡', 'ECharts animations in Stats, Market & Rivens')}</small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={!channelsLocked && editableMotion.chartAnimations}
              disabled={channelsLocked}
              onChange={(e) =>
                void run(() => updateMotion({ ...editableMotion, chartAnimations: e.target.checked }))
              }
            />
          </label>

          <label className="themeMotionToggleCard">
            <div>
              <span>{L('跟随系统「减少动态效果」', 'Respect OS reduced motion')}</span>
              <small>{L('开启后自动响应 Windows 辅助功能设置', 'Automatically honors Windows accessibility setting')}</small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={motionPreferences.respectSystemReducedMotion}
              onChange={(e) =>
                void run(() =>
                  setMotionPreferences({
                    ...motionPreferences,
                    respectSystemReducedMotion: e.target.checked,
                  }),
                )
              }
            />
          </label>
        </div>
      </section>

      <section className="settingGroup" data-setting-section="theme-colors">
        <div className="themeSectionHead">
          <h2>{L('22 色槽精调与覆盖层', '22-slot colors & overlays')}</h2>
          <span
            className={'themeContrastBadge ' + (contrastAudit.pass ? 'is-pass' : 'is-warn')}
            role="status"
            title={
              contrastAudit.pass
                ? L('所有文字与控件均通过 WCAG AA 对比度标准', 'All text and UI controls pass WCAG AA contrast')
                : contrastAudit.issues.map((i) => `${i.pair}: ${i.ratio}:1 (<${i.required}:1)`).join(' · ')
            }
          >
            {contrastAudit.pass
              ? L(`WCAG AA ✓ 最低 ${contrastAudit.minTextRatio.toFixed(1)}:1`, `WCAG AA ✓ min ${contrastAudit.minTextRatio.toFixed(1)}:1`)
              : L(`对比度不足 ${contrastAudit.minTextRatio.toFixed(1)}:1 (${contrastAudit.issues.length} 项)`, `Low contrast ${contrastAudit.minTextRatio.toFixed(1)}:1 (${contrastAudit.issues.length})`)}
          </span>
        </div>

        {!contrastAudit.pass && (
          <p className="themeContrastWarning" role="alert">
            {L(
              '以下颜色组合低于 WCAG AA 可读标准（文字需 ≥ 4.5:1，图标需 ≥ 3.0:1）：',
              'These color pairs fall below WCAG AA legibility (≥ 4.5:1 text, ≥ 3.0:1 UI): ',
            )}
            {contrastAudit.issues
              .slice(0, 4)
              .map((issue) => `${issue.pair} (${issue.ratio.toFixed(2)}:1)`)
              .join(' · ')}
            {contrastAudit.issues.length > 4 ? ` +${contrastAudit.issues.length - 4}` : ''}
          </p>
        )}

        <label className="settingRow themeOverlayToggle">
          <input
            type="checkbox"
            role="switch"
            checked={draft.applyToOverlays}
            onChange={(e) => void run(() => apply({ ...draft, applyToOverlays: e.target.checked }))}
          />
          <span>{L('主题应用到游戏覆盖层与悬浮窗', 'Apply theme to game overlays & floating windows')}</span>
        </label>

        <div className="themeSlotGroups">
          {SLOT_GROUPS.map((group) => (
            <div key={group.id} className="themeSlotGroup">
              <h3 className="themeSlotGroupTitle">{L(group.zh, group.en)}</h3>
              <div className="themeColors">
                {group.slots.map((slot) => (
                  <label key={slot}>
                    <input
                      type="color"
                      data-theme-slot={slot}
                      aria-label={L(...labels[slot])}
                      value={draft.palette[slot].slice(0, 7)}
                      onChange={(e) =>
                        void run(() =>
                          apply(changeThemeSlot(draft, slot, e.target.value + draft.palette[slot].slice(7))),
                        )
                      }
                    />
                    <span>{L(...labels[slot])}</span>
                    <span className="themeSlotHex">{draft.palette[slot].slice(0, 7)}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="settingGroup">
        <h2>{L('分享与主题库', 'Sharing & library')}</h2>
        <div className="settingsActions themeShareActions">
          <button
            type="button"
            onClick={() =>
              void run(async () => {
                apply(draft);
                await navigator.clipboard.writeText(serializeThemeCss(draft));
                const status = L('主题已复制到剪贴板', 'Theme copied to clipboard');
                setMessage(status);
                showSuccessToast(status);
              })
            }
          >
            {L('复制 22 色槽 CSS', 'Copy CSS slots')}
          </button>
          <button
            type="button"
            onClick={() => void run(async () => importTheme(await navigator.clipboard.readText()))}
          >
            {L('从剪贴板导入', 'Import clipboard')}
          </button>
          <button
            type="button"
            className="motionOrokinSheen"
            onClick={() =>
              void run(async () => {
                const themeToSave =
                  motionPreferences.mode === 'custom'
                    ? changeThemeMotion(draft, motionPreferences.custom)
                    : parseTheme(draft);
                await presets.add(themeToSave);
                apply(themeToSave);
                const status = L('预设（含动效配置）已保存到主题库', 'Preset (with motion) saved to library');
                setMessage(status);
                showSuccessToast(status);
              })
            }
          >
            {L('保存为预设', 'Save preset')}
          </button>
          <button
            type="button"
            disabled={!native || presets.busy}
            onClick={() => void run(presets.openDirectory)}
          >
            {L('打开主题目录', 'Open themes folder')}
          </button>
        </div>

        <div className="themeMeta">
          <label>
            {L('主题名称', 'Theme name')}
            <input
              value={draft.name}
              maxLength={64}
              onChange={(e) => setDraft({ ...draft, id: 'custom', name: e.target.value })}
            />
          </label>
          <label>
            {L('主题作者', 'Theme author')}
            <input
              value={draft.author}
              maxLength={64}
              onChange={(e) => setDraft({ ...draft, author: e.target.value })}
            />
          </label>
          <button
            type="button"
            className="motionOrokinSheen"
            onClick={() =>
              void run(() => {
                apply(draft);
                download(serializeAlecaTheme(draft), '.alecatheme');
              })
            }
          >
            {L('导出 .alecatheme', 'Export .alecatheme')}
          </button>
          <button
            type="button"
            onClick={() => void run(() => download(serializeTheme(draft), '.json'))}
          >
            {L('导出完整 JSON', 'Export full JSON')}
          </button>
        </div>

        <details className="settingsMaintenance">
          <summary>{L('导入文件与管理本地预设', 'Import files & manage local presets')}</summary>
          <div className="settingsActions">
            <button type="button" disabled={presets.busy} onClick={() => void run(presets.refresh)}>
              {presets.busy ? L('读取主题…', 'Reading themes…') : L('刷新预设库', 'Refresh presets')}
            </button>
            <label className="settingsFile">
              {L('导入主题文件', 'Import theme file')}
              <input
                type="file"
                multiple
                accept=".json,.alecatheme,.css,.txt"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = '';
                  if (files.length) {
                    void run(async () => {
                      if (files.length > 50) throw Error(L('一次最多导入50个主题', 'Import at most 50 themes'));
                      for (const file of files) {
                        if (file.size > 65536) throw Error(L('主题文件过大', 'Theme too large'));
                        await importTheme(await file.text(), files.length === 1);
                      }
                      if (files.length > 1) {
                        const status = L(`已导入 ${files.length} 个主题`, `Imported ${files.length} themes`);
                        setMessage(status);
                        showSuccessToast(status);
                      }
                    });
                  }
                }}
              />
            </label>
          </div>
          {presets.library.length > 0 && (
            <div className="themeSavedList">
              {presets.library.map((theme) => (
                <button
                  key={theme.name + '\0' + theme.author}
                  type="button"
                  className="themeSavedChip"
                  onClick={() => void run(() => presets.remove(theme.name, theme.author))}
                >
                  {L('移除 ', 'Remove ') + theme.name}
                </button>
              ))}
            </div>
          )}
        </details>
      </section>

      {(message || storageError || presets.error) && (
        <p role="status">{message || storageError || presets.error}</p>
      )}
    </div>
  );
}
