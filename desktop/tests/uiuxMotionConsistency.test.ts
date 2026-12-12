import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = fileURLToPath(new URL('../src', import.meta.url));
const RUST_THEME_PRESETS = fileURLToPath(new URL('../src-tauri/src/theme_presets.rs', import.meta.url));

function walkFiles(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkFiles(full, ext));
    else if (full.endsWith(ext)) out.push(full);
  }
  return out;
}

test('zero native <select> elements remain across desktop/src TSX components (use ThemeSelect)', () => {
  const offenders: string[] = [];
  for (const file of walkFiles(SRC_DIR, '.tsx')) {
    const txt = readFileSync(file, 'utf8');
    if (/<select[\s>]/.test(txt)) {
      offenders.push(relative(SRC_DIR, file));
    }
  }
  assert.deepEqual(offenders, [], `Found native <select> in: ${offenders.join(', ')}`);
});

test('all backdrop-filter blurs across CSS use theme motion blur tokens (--motion-blur-* / --motion-t2-blur)', () => {
  const offenders: string[] = [];
  for (const file of walkFiles(SRC_DIR, '.css')) {
    const txt = readFileSync(file, 'utf8');
    const matches = txt.match(/backdrop-filter\s*:\s*[^;{}]+/g) ?? [];
    for (const m of matches) {
      if (!m.includes('--motion-') && !/\bnone\b/.test(m)) {
        offenders.push(`${relative(SRC_DIR, file)}: ${m.trim()}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `Hardcoded backdrop-filter blur bypasses ambientEffects toggle:\n${offenders.join('\n')}`);
});

test('all :hover vertical lifts use --motion-t2-lift so hoverLift toggle disables lift globally', () => {
  const offenders: string[] = [];
  for (const file of walkFiles(SRC_DIR, '.css')) {
    const txt = readFileSync(file, 'utf8');
    const matches = txt.match(/:hover[^{]*\{[^}]*translateY\(\s*-\d+(?:\.\d+)?px\s*\)/g) ?? [];
    for (const m of matches) {
      offenders.push(`${relative(SRC_DIR, file)}: ${m.slice(0, 90)}`);
    }
  }
  assert.deepEqual(offenders, [], `Hardcoded hover translateY bypasses hoverLift toggle:\n${offenders.join('\n')}`);
});

test('settings.css uses theme-adaptive semantic tokens instead of hardcoded neon cyan literals', () => {
  const txt = readFileSync(join(SRC_DIR, 'settings.css'), 'utf8');
  const matches = txt.match(/rgba\(\s*56\s*,\s*217\s*,\s*255|#38d9ff|#8beeff|#dff8ff|#9ef1ff/gi) ?? [];
  assert.deepEqual(matches, [], `Found hardcoded cyan literals in settings.css: ${matches.join(', ')}`);
});

test('zero extreme magic z-index literals (>= 9000) remain across CSS (use --z-* scale)', () => {
  const offenders: string[] = [];
  for (const file of walkFiles(SRC_DIR, '.css')) {
    const txt = readFileSync(file, 'utf8');
    for (const m of txt.matchAll(/z-index\s*:\s*(\d+)/g)) {
      if (Number(m[1]) >= 9000) {
        offenders.push(`${relative(SRC_DIR, file)}: ${m[0]}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `Extreme magic z-index literals found:\n${offenders.join('\n')}`);
});

test('MotionProvider has no mutable activeMotionState singleton, honors OS override, and all callers pass reactive motion state', () => {
  const motionProvider = readFileSync(join(SRC_DIR, 'MotionProvider.tsx'), 'utf8');
  assert.doesNotMatch(motionProvider, /let\s+activeMotionState\b/);
  assert.match(motionProvider, /reducedMotion=\{state\.reduced \? 'always' : 'never'\}/);
  assert.match(motionProvider, /data-motion-mode|dataset\.motionMode/);
  assert.match(motionProvider, /dataset\.motionPageTransitions/);
  assert.match(motionProvider, /dataset\.motionCharts/);

  const staleBooleanCallers: string[] = [];
  for (const file of walkFiles(SRC_DIR, '.tsx')) {
    const txt = readFileSync(file, 'utf8');
    if (/\b(?:modalBackdropProps|modalPanelProps|popoverMotionProps|panelSwitchMotionProps)\(\s*reduced\b/.test(txt)) {
      staleBooleanCallers.push(relative(SRC_DIR, file));
    }
  }
  assert.deepEqual(staleBooleanCallers, [], `Callers still passing boolean reduced instead of motion state: ${staleBooleanCallers.join(', ')}`);

  for (const chartFile of ['StatsDashboard.tsx', 'MarketCategoryPie.tsx', 'RivenHistory.tsx']) {
    const txt = readFileSync(join(SRC_DIR, chartFile), 'utf8');
    assert.match(txt, /chartAnimationConfig\(motion\)/, `${chartFile} must wire chartAnimationConfig(motion)`);
    assert.match(txt, /motion\.config\.chartAnimations/, `${chartFile} must react to chartAnimations changes`);
  }

  for (const modalFile of ['LocalGuide.tsx', 'ResourceMining.tsx', 'ResourceSources.tsx', 'OrdisRegionSnipModal.tsx', 'Settings.tsx']) {
    const txt = readFileSync(join(SRC_DIR, modalFile), 'utf8');
    assert.match(txt, /modalBackdropProps\(/, `${modalFile} must use modalBackdropProps`);
    assert.match(txt, /modalPanelProps\(/, `${modalFile} must use modalPanelProps`);
  }

  const rustPresets = readFileSync(RUST_THEME_PRESETS, 'utf8');
  assert.match(rustPresets, /pub struct ThemeMotionPreset/);
  assert.match(rustPresets, /THEME_MOTION_INVALID/);
});

test('theme.css is eagerly imported in main.tsx and guards transparent Tauri overlay bodies', () => {
  const mainTsx = readFileSync(join(SRC_DIR, 'main.tsx'), 'utf8');
  assert.match(mainTsx, /import\s+['"]\.\/theme\.css['"]\s*;/, 'main.tsx must eagerly import ./theme.css for cold start & subwindows');

  const themeCss = readFileSync(join(SRC_DIR, 'theme.css'), 'utf8');
  assert.match(
    themeCss,
    /html\[data-custom-theme=true\]:not\(\[data-overlay=true\]\):not\(\[data-todo-hud=true\]\):not\(\[data-ducats-hud=true\]\):not\(\[data-ordis-float=true\]\)\s+:is\(body,/,
    'theme.css body background rule must exclude transparent overlay modes',
  );
  assert.match(
    themeCss,
    /html\[data-custom-theme=true\]\[data-overlay=true\]\s+body\s*\{\s*background-color\s*:\s*transparent/,
    'theme.css must keep game overlay body transparent under custom themes',
  );
});
