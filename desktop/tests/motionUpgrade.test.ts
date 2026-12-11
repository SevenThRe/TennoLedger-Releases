import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resolveMotionTier,
  isExpressiveMotionEnabled,
  chartAnimationConfig,
  resolvePriceDeltaDirection,
  priceFlashClass,
  resolveBackdropBlurPx,
} from '../src/motionModel.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(__dirname, '../src');
const rootDir = path.resolve(__dirname, '../..');

function readSrc(relPath: string): string {
  return readFileSync(path.join(srcDir, relPath), 'utf8');
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

test('G1.2: zero sledgehammer reduced-motion !important rules across motion-owned CSS files', () => {
  const cssFiles = [
    'motion.css',
    'todoHud.css',
    'baro.css',
    'foundry-visual.css',
    'foundryCraftIcon.css',
    'market.css',
    'mastery.css',
    'resourceMining.css',
    'resources.css',
    'resourceSources.css',
    'riven.css',
    'assetHistory.css',
    'world.css',
    'gameOverlay.css',
    'arbitrationRecap.css',
    'archonShards.css',
  ];

  for (const file of cssFiles) {
    const css = stripCssComments(readSrc(file));
    assert.doesNotMatch(
      css,
      /transition\s*:\s*none\s*!important/i,
      `${file} must not contain sledgehammer transition: none !important`,
    );
    assert.doesNotMatch(
      css,
      /animation\s*:\s*none\s*!important/i,
      `${file} must not contain sledgehammer animation: none !important`,
    );
  }
});

test('G1.2: motion.css uses zero hardcoded hex or rgba accent literals', () => {
  const css = stripCssComments(readSrc('motion.css'));
  assert.doesNotMatch(
    css,
    /#[0-9a-fA-F]{3,8}\b/,
    'motion.css must derive all colors from 22-slot theme tokens instead of hex literals',
  );
  assert.doesNotMatch(
    css,
    /\brgba?\s*\(/i,
    'motion.css must use color-mix(in srgb, var(--color-...) ...) instead of rgba() literals',
  );
  assert.match(css, /var\(--color-tab-lighter\)/);
  assert.match(css, /var\(--color-buy-active\)/);
  assert.match(css, /var\(--color-sell-active\)/);
});

test('G1.2: motion.css covers all three reduced-motion selectors and expanded window-inactive pause', () => {
  const css = readSrc('motion.css');
  assert.match(css, /:root\[data-motion-tier='reduced'\]/);
  assert.match(css, /:root\[data-reduced-motion='true'\]/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  const inactiveRequired = [
    '.ordisAvatarStage *',
    '.cmdPulseDot',
    '.motionTierPreviewDot',
    '.syncSpinner',
    '.ordisLoadingSpinner',
  ];
  for (const sel of inactiveRequired) {
    assert.ok(
      css.includes(`:root[data-window-inactive='true'] ${sel}`),
      `motion.css must pause ${sel} under [data-window-inactive='true']`,
    );
  }
});

test('G1.2: GPU compositor-only animations (no layout progress transitions, no animated box-shadow/blur keyframes)', () => {
  const motionCss = stripCssComments(readSrc('motion.css'));
  const skeletonKeyframe = motionCss.match(/@keyframes\s+motionSkeletonSweep\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
  assert.ok(skeletonKeyframe.length > 0, 'motionSkeletonSweep keyframe should exist');
  assert.doesNotMatch(skeletonKeyframe, /background-position/i);
  assert.match(skeletonKeyframe, /translate3d|translateX/i);

  for (const file of ['motion.css', 'gameOverlay.css', 'arbitrationRecap.css', 'archonShards.css']) {
    const css = stripCssComments(readSrc(file));
    const keyframes = css.match(/@keyframes\s+[\w-]+\s*\{[\s\S]*?\}\s*\}/g) ?? [];
    for (const kf of keyframes) {
      assert.doesNotMatch(kf, /box-shadow\s*:/i, `${file} @keyframes must not animate box-shadow: ${kf}`);
      assert.doesNotMatch(kf, /filter\s*:\s*blur/i, `${file} @keyframes must not animate filter: blur(): ${kf}`);
    }
  }

  const worldCss = stripCssComments(readSrc('world.css'));
  assert.doesNotMatch(worldCss, /transition\s*:\s*right\b/i, 'worldToast must not transition layout right property');

  const foundryCss = stripCssComments(readSrc('foundry-visual.css'));
  assert.doesNotMatch(foundryCss, /transition\s*:\s*width\b/i);
  assert.match(foundryCss, /scaleX\(var\(--craft-progress/);

  const miningCss = stripCssComments(readSrc('resourceMining.css'));
  assert.doesNotMatch(miningCss, /transition\s*:\s*(width|height)\b/i);
  assert.match(miningCss, /scaleY\(var\(--fill-pct/);

  for (const file of ['foundryCraftIcon.css', 'mastery.css', 'resources.css', 'resourceSources.css', 'todoHud.css']) {
    const css = stripCssComments(readSrc(file));
    assert.doesNotMatch(css, /transition\s*:\s*(width|height)\b/i, `${file} must not animate progress width/height`);
  }

  const todoHudCss = stripCssComments(readSrc('todoHud.css'));
  assert.match(todoHudCss, /backdrop-filter:\s*blur\(var\(--motion-t2-blur/);

  const ordisCss = stripCssComments(readSrc('ordisCompanion.css'));
  assert.doesNotMatch(
    ordisCss,
    /backdrop-filter:\s*blur\(\d+px\)/,
    'ordisCompanion.css backdrop-filter blurs must be gated via var(--motion-t2-blur, ...)',
  );
});

test('G1.2 & G1.3: OrdisFloatWindow background pause, RivenHistory ECharts, AnimatePresence modals/popovers, and TodoPanel TabPill', () => {
  const floatWin = readSrc('OrdisFloatWindow.tsx');
  assert.match(floatWin, /dataset\.windowInactive/);
  assert.match(floatWin, /visibilitychange/);

  const rivenHistory = readSrc('RivenHistory.tsx');
  assert.match(rivenHistory, /chartAnimationConfig\((reduced|motion)\)/);
  assert.doesNotMatch(rivenHistory, /animation\s*:\s*false/);

  const animatedComponents = [
    'ResurgencePanel.tsx',
    'InventoryListing.tsx',
    'MarketAccount.tsx',
    'assistant/ui/SessionHistoryPopover.tsx',
    'WorldRewardSummary.tsx',
    'MarketBulk.tsx',
  ];
  for (const file of animatedComponents) {
    const tsx = readSrc(file);
    assert.match(tsx, /AnimatePresence/, `${file} must wrap enter/exit in AnimatePresence`);
    assert.match(
      tsx,
      /(modalBackdropProps|modalPanelProps|popoverMotionProps)/,
      `${file} must use canonical MotionProvider helpers`,
    );
  }

  const todoPanel = readSrc('TodoPanel.tsx');
  assert.match(todoPanel, /<TabPill\s+layoutId="todo-filter-pill"/);

  const motionCss = readSrc('motion.css');
  assert.match(motionCss, /--motion-press-scale:\s*0\.975/);
  assert.match(motionCss, /\.motionPriceUp/);
  assert.match(motionCss, /\.motionPriceDown/);

  const skillPath = path.join(rootDir, '.agents/skills/tennoledger-motion-design/SKILL.md');
  if (existsSync(skillPath)) {
    const skillMd = readFileSync(skillPath, 'utf8');
    assert.match(skillMd, /domMax/);
    assert.match(skillMd, /set_window_zoom/);
  }
});

test('pure motionModel helpers resolve price delta direction, flash class, and backdrop blur', () => {
  assert.equal(resolveMotionTier(false, false), 'full');
  assert.equal(resolveMotionTier(true, false), 'reduced');
  assert.equal(isExpressiveMotionEnabled('full'), true);
  assert.equal(isExpressiveMotionEnabled('reduced'), false);

  assert.equal(chartAnimationConfig(false).animation, true);
  assert.equal(chartAnimationConfig(true).animation, false);

  assert.equal(resolvePriceDeltaDirection(100, 120), 'up');
  assert.equal(resolvePriceDeltaDirection(120, 95), 'down');
  assert.equal(resolvePriceDeltaDirection(100, 100), null);
  assert.equal(resolvePriceDeltaDirection(null, 100), null);
  assert.equal(resolvePriceDeltaDirection(Number.NaN, 100), null);

  assert.equal(priceFlashClass('up'), 'motionPriceUp');
  assert.equal(priceFlashClass('down'), 'motionPriceDown');
  assert.equal(priceFlashClass(null), '');

  assert.equal(resolveBackdropBlurPx('full', 18), 18);
  assert.equal(resolveBackdropBlurPx('reduced', 18), 0);
  assert.equal(resolveBackdropBlurPx('full', -4), 0);
});

test('custom themes keep underline and TabPill tabs transparent and workspace panels wire unified motion', () => {
  const themeCss = readSrc('theme.css');
  assert.doesNotMatch(
    themeCss,
    /:is\([^)]*\.settingsTabs[^)]*\)\s+button\{background-color:var\(--color-tab\)/,
    'theme.css must not paint solid --color-tab blocks behind underline .settingsTabs buttons',
  );
  assert.match(
    themeCss,
    /html\[data-custom-theme=true\]\s+:is\(\.settingsTabs,\.worldTabs\)\s+button\{background-color:transparent;/,
  );
  assert.match(
    themeCss,
    /html\[data-custom-theme=true\]\s+:is\(\.resourceViews,\.shardNavigation,\.rivenTabs,\.ordisSettingsSubNav\)\s+button\{background-color:transparent;/,
  );

  const settingsTsx = readSrc('Settings.tsx');
  assert.match(settingsTsx, /panelSwitchMotionProps\((reduced|motion)\)/);

  const ordisReactionSettings = readSrc('OrdisReactionSettings.tsx');
  assert.match(ordisReactionSettings, /<TabPill\s+layoutId="ordis-settings-subtab-pill"/);
  assert.match(ordisReactionSettings, /panelSwitchMotionProps\((reduced|motion)\)/);

  const styleBook = readSrc('OrdisStyleBookPanel.tsx');
  assert.match(styleBook, /<TabPill\s+layoutId="ordis-style-source-pill"/);

  const resources = readSrc('Resources.tsx');
  assert.match(resources, /<TabPill\s+layoutId="resource-view-pill"/);
  assert.match(resources, /<TabPill\s+layoutId="resource-ownership-pill"/);
  assert.match(resources, /panelSwitchMotionProps\((reduced|motion)\)/);

  const worldPanel = readSrc('WorldPanel.tsx');
  assert.match(worldPanel, /<TabPill\s+layoutId="world-panel-tab-line"/);
  assert.match(worldPanel, /panelSwitchMotionProps\((reduced|motion)\)/);
});
