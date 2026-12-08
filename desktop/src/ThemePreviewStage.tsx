import { useMemo, useState, type CSSProperties } from 'react';
import NumberFlow from '@number-flow/react';
import { AnimatePresence, m } from 'motion/react';
import {
  auditThemeContrast,
  isLightTheme,
  themeDerivedProperties,
  themePresetMeta,
  themeProperties,
  type Theme,
} from './themeModel';
import {
  resolveMotionFromPreferences,
  type MotionPreferences,
  type MotionProfileId,
} from './motionModel';

const PROFILE_LABELS: Record<MotionProfileId, [string, string]> = {
  orokin: ['标准均衡', 'Standard'],
  fluid: ['柔和弹簧', 'Fluid Spring'],
  snappy: ['极速干脆', 'Snappy'],
  reduced: ['轻量淡入', 'Reduced'],
};

type PreviewTab = 'foundry' | 'market' | 'relic';

export default function ThemePreviewStage({
  theme,
  previewingHover,
  en,
  motionPreferences,
  systemReduced,
}: {
  theme: Theme;
  previewingHover: boolean;
  en: boolean;
  motionPreferences: MotionPreferences;
  systemReduced: boolean;
}) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const [activeTab, setActiveTab] = useState<PreviewTab>('market');
  const [platinum, setPlatinum] = useState(1480);
  const [priceTick, setPriceTick] = useState<'up' | 'down' | null>(null);
  const [rippleSeq, setRippleSeq] = useState(0);
  const [progress, setProgress] = useState(0.72);
  const [chartBars, setChartBars] = useState<readonly number[]>([0.42, 0.76, 0.58, 0.91, 0.64]);
  const [toastOpen, setToastOpen] = useState(false);

  const contrast = useMemo(() => auditThemeContrast(theme), [theme]);
  const light = useMemo(() => isLightTheme(theme), [theme]);
  const resolvedMotion = useMemo(
    () => resolveMotionFromPreferences(motionPreferences, theme.motion, systemReduced),
    [motionPreferences, theme.motion, systemReduced],
  );

  const stageStyle = useMemo<CSSProperties>(() => {
    const vars: Record<string, string> = {
      ...themeProperties(theme, false),
      ...themeDerivedProperties(theme, false),
      ...resolvedMotion.cssProperties,
      '--preview-line': light ? 'rgba(15, 23, 42, 0.14)' : 'rgba(255, 255, 255, 0.13)',
      '--preview-line-strong': light ? 'rgba(15, 23, 42, 0.25)' : 'rgba(255, 255, 255, 0.24)',
    };
    return vars as CSSProperties;
  }, [theme, resolvedMotion.cssProperties, light]);

  const triggerDelta = (delta: number) => {
    setPlatinum((prev) => Math.max(0, prev + delta));
    setPriceTick(delta >= 0 ? 'up' : 'down');
    setProgress((prev) => (prev >= 0.92 ? 0.38 : Math.min(0.96, Number((prev + 0.14).toFixed(2)))));
    setChartBars((prev) => prev.map((v, i) => {
      const next = ((v * 100 + (delta >= 0 ? 19 + i * 7 : 31 + i * 5)) % 72 + 24) / 100;
      return Number(next.toFixed(2));
    }));
    setRippleSeq((n) => n + 1);
    setToastOpen(true);
  };

  const replayMotion = () => {
    setActiveTab((prev) => (prev === 'foundry' ? 'market' : prev === 'market' ? 'relic' : 'foundry'));
    triggerDelta(activeTab === 'market' ? -45 : 85);
  };

  const tabs: readonly { id: PreviewTab; label: string }[] = [
    { id: 'foundry', label: L('铸造厂', 'Foundry') },
    { id: 'market', label: L('市场', 'Market') },
    { id: 'relic', label: L('遗物', 'Relics') },
  ];

  const rollingAnimated = !resolvedMotion.reduced && resolvedMotion.config.rollingNumbers;
  const pageAnimEnabled = !resolvedMotion.reduced && resolvedMotion.config.pageTransitions;
  const chartAnimEnabled = !resolvedMotion.reduced && resolvedMotion.config.chartAnimations;
  const rollDuration = resolvedMotion.durations.numberFlowMs || 360;

  const displayName = en && themePresetMeta[theme.id] ? themePresetMeta[theme.id].enName : theme.name;
  const sourceLabel =
    resolvedMotion.source === 'system'
      ? L('系统减少动效', 'OS Reduced')
      : resolvedMotion.source === 'reduced'
        ? L('全局轻量', 'Reduced')
        : resolvedMotion.source === 'custom'
          ? L('全局自定义', 'Custom Lock')
          : L('跟随主题', 'Theme');

  return (
    <div
      className="themePreviewStage"
      data-testid="theme-preview-stage"
      data-preview-scheme={light ? 'light' : 'dark'}
      data-preview-motion={resolvedMotion.config.profile}
      data-preview-source={resolvedMotion.source}
      style={stageStyle}
    >
      <div className="themePreviewHeader">
        <span className="themePreviewTitle">
          <img src="/reference/ui/wfMarketIcon.png" alt="" />
          <span>
            {previewingHover
              ? L(`实时悬停预览 · ${displayName}`, `Live Hover Preview · ${displayName}`)
              : L(`实时主题与动效预览 · ${displayName}`, `Live Theme & Motion Preview · ${displayName}`)}
          </span>
        </span>
        <div className="themePreviewBadgeRow">
          <span className="themePreviewPill">
            {light ? L('浅色', 'Light') : L('深色', 'Dark')}
          </span>
          <span className="themePreviewPill">
            {sourceLabel} · {L(...PROFILE_LABELS[resolvedMotion.config.profile])} · {resolvedMotion.config.speed.toFixed(2)}×
          </span>
          <span
            className={'themeContrastBadge ' + (contrast.pass ? 'is-pass' : 'is-warn')}
            role="status"
            title={
              contrast.pass
                ? L('所有文字与控件均通过 WCAG AA 对比度标准', 'All text and UI controls pass WCAG AA contrast')
                : contrast.issues.map((i) => `${i.pair}: ${i.ratio}:1 (<${i.required}:1)`).join(' · ')
            }
          >
            {contrast.pass
              ? L(`WCAG AA ✓ ${contrast.minTextRatio.toFixed(1)}:1`, `WCAG AA ✓ ${contrast.minTextRatio.toFixed(1)}:1`)
              : L(`对比度 ${contrast.minTextRatio.toFixed(1)}:1 (${contrast.issues.length})`, `Contrast ${contrast.minTextRatio.toFixed(1)}:1 (${contrast.issues.length})`)}
          </span>
        </div>
      </div>

      <div className="themePreviewCanvas">
        <div className="themePreviewLeft">
          <div className="themePreviewNav" role="tablist" aria-label={L('预览导航切换', 'Preview navigation switcher')}>
            {tabs.map((item) => {
              const selected = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(item.id)}
                >
                  {selected && (
                    !pageAnimEnabled ? (
                      <span className="themePreviewNavPill" aria-hidden="true" />
                    ) : (
                      <m.span
                        layoutId="theme-preview-nav-pill"
                        className="themePreviewNavPill"
                        transition={resolvedMotion.springs.snappy}
                        aria-hidden="true"
                      />
                    )
                  )}
                  <span className="themePreviewNavLabel">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div
            key={rippleSeq > 0 ? `card-${rippleSeq}` : 'card-0'}
            className={
              'themePreviewCard' +
              (rippleSeq > 0 && !resolvedMotion.reduced && resolvedMotion.config.ambientEffects
                ? ' motionSuccessRipple'
                : '')
            }
          >
            <div className="themePreviewCardHead">
              <div className="themePreviewItem">
                <img src="/reference/ui/prime.png" alt="" />
                <div>
                  <strong>{activeTab === 'relic' ? L('中纪 G8 光辉', 'Neo G8 Radiant') : L('高斯 Prime 套装', 'Gauss Prime Set')}</strong>
                  <small>
                    {activeTab === 'foundry'
                      ? L('铸造厂 · 部件齐备', 'Foundry · Ready to craft')
                      : activeTab === 'relic'
                        ? L('遗物规划 · 期望 26p', 'Relic Planner · EV 26p')
                        : L('WM 在线挂单 · 悬停测试微浮', 'WM Live Order · Hover to test lift')}
                  </small>
                </div>
              </div>
              <span
                className={
                  'themePreviewPrice ' +
                  (priceTick === 'up' ? 'motionPriceUp' : priceTick === 'down' ? 'motionPriceDown' : '')
                }
              >
                <img src="/reference/ui/platinum.png" alt="" />
                <NumberFlow
                  value={platinum}
                  animated={rollingAnimated}
                  respectMotionPreference={false}
                  transformTiming={{ duration: rollDuration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }}
                  spinTiming={{ duration: rollDuration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }}
                  opacityTiming={{ duration: Math.round(rollDuration * 0.55), easing: 'ease-out' }}
                />
              </span>
            </div>

            <div className="themePreviewTradeRow">
              <button
                type="button"
                className="themePreviewBuyBtn motionOrokinSheen"
                onClick={() => triggerDelta(65)}
              >
                {L('买入 +65p', 'Buy +65p')}
              </button>
              <button
                type="button"
                className="themePreviewSellBtn motionOrokinSheen"
                onClick={() => triggerDelta(-35)}
              >
                {L('卖出 -35p', 'Sell -35p')}
              </button>
            </div>
          </div>
        </div>

        <div className="themePreviewRight">
          <div className="themePreviewMetricBox">
            <div className="themePreviewMetricRow">
              <span>{L('段位进度与图表动效', 'Progress & chart motion')}</span>
              <strong>{Math.round(progress * 100)}%</strong>
            </div>
            <div className="themePreviewBarTrack" aria-hidden="true">
              <div
                className="themePreviewBarFill"
                style={{
                  transform: `scaleX(${progress})`,
                  transitionDuration: chartAnimEnabled ? 'var(--motion-t2-panel, 280ms)' : '0ms',
                }}
              />
            </div>
            <div className="themePreviewMiniChart" aria-hidden="true">
              {chartBars.map((ratio, idx) => (
                <span
                  key={idx}
                  className="themePreviewMiniChartBar"
                  style={{
                    transform: `scaleY(${ratio})`,
                    transitionDuration: chartAnimEnabled ? 'var(--motion-t2-panel, 280ms)' : '0ms',
                  }}
                />
              ))}
            </div>
            <div className="themePreviewMetricRow">
              <span>{L('派生强调色', 'Derived Accent')}</span>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
                  fontSize: 11,
                }}
              >
                <i
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: 999,
                    background: 'var(--color-tab-lighter)',
                    display: 'inline-block',
                  }}
                />
                {themeDerivedProperties(theme)['--color-tab-lighter']}
              </span>
            </div>
          </div>

          <div className="themePreviewControls">
            <button
              type="button"
              className="themePreviewActionBtn motionOrokinSheen"
              onClick={replayMotion}
            >
              {L('试播动效', 'Replay motion')}
            </button>
            <button
              type="button"
              className="themePreviewActionBtn"
              onClick={() => setToastOpen((v) => !v)}
            >
              {toastOpen ? L('收起弹层预览', 'Hide popover') : L('弹层弹簧预览', 'Test spring toast')}
            </button>
            <span className="themePreviewPill">
              {resolvedMotion.reduced
                ? L('Tier 1 轻量淡入', 'Tier 1 subtle fade')
                : L(
                    `${resolvedMotion.config.hoverLift ? '微浮开' : '微浮关'} · ${resolvedMotion.config.chartAnimations ? '图表开' : '图表关'}`,
                    `${resolvedMotion.config.hoverLift ? 'Lift ON' : 'Lift OFF'} · ${resolvedMotion.config.chartAnimations ? 'Charts ON' : 'Charts OFF'}`,
                  )}
            </span>
          </div>

          <AnimatePresence>
            {toastOpen && (
              <m.div
                key={`preview-toast-${rippleSeq}`}
                className="themePreviewSpringToast"
                initial={!pageAnimEnabled ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={!pageAnimEnabled ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.97 }}
                transition={
                  !pageAnimEnabled
                    ? { duration: resolvedMotion.durations.t1Fade, ease: 'easeOut' }
                    : resolvedMotion.springs.panel
                }
              >
                <span>{L('弹层弹簧反馈 · 交错序列已重播', 'Spring toast · Stagger cascade replayed')}</span>
                <div className="themePreviewStaggerRow">
                  {[L('系统', 'Systems'), L('机体', 'Chassis'), L('头部', 'Neuro')].map((part, idx) => (
                    <span
                      key={`${rippleSeq}-${part}`}
                      className={'themePreviewStaggerChip' + (pageAnimEnabled ? ' motionStaggerItem' : '')}
                      style={pageAnimEnabled ? ({ '--stagger-i': idx } as CSSProperties) : undefined}
                    >
                      {part}
                    </span>
                  ))}
                </div>
              </m.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
