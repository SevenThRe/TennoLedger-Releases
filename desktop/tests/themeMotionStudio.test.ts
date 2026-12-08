import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_MOTION_PREFERENCES,
  MOTION_AUTHORITY_MODES,
  MOTION_PRESETS,
  MOTION_PROFILE_LIST,
  buildModalBackdropProps,
  buildModalPanelProps,
  buildPanelSwitchMotionProps,
  buildPopoverMotionProps,
  chartAnimationConfig,
  clampMotionSpeed,
  motionCssProperties,
  normalizeThemeMotion,
  parseMotionPreferences,
  parseThemeMotion,
  readMotionPreferences,
  resolveEffectiveMotion,
  resolveMotionDurations,
  resolveMotionFromPreferences,
  resolveMotionSprings,
  serializeMotionPreferences,
} from '../src/motionModel.ts';
import {
  auditThemeContrast,
  changeThemeMotion,
  contrastRatio,
  deriveTabLighter,
  isLightTheme,
  parseTheme,
  parseThemeText,
  serializeAlecaTheme,
  serializeTheme,
  themeDerivedProperties,
  themePresetMeta,
  themePresets,
} from '../src/themeModel.ts';

test('all 10 distinct modern desktop theme presets pass WCAG AA contrast and carry metadata + motion', () => {
  assert.ok(themePresets.length >= 10, `expected >= 10 curated presets, got ${themePresets.length}`);
  const lightPresets = themePresets.filter((t) => isLightTheme(t));
  const darkPresets = themePresets.filter((t) => !isLightTheme(t));
  assert.ok(lightPresets.length >= 3, 'should include at least 3 light curated presets');
  assert.ok(darkPresets.length >= 7, 'should include at least 7 dark curated presets');

  const accentSet = new Set(themePresets.map((t) => t.palette['color-tab-active'].toLowerCase()));
  assert.equal(accentSet.size, themePresets.length, 'every curated preset should have a distinct primary accent color');

  for (const preset of themePresets) {
    const audit = auditThemeContrast(preset);
    assert.equal(
      audit.pass,
      true,
      `preset ${preset.id} (${preset.name}) failed WCAG AA: ${audit.issues
        .map((i) => `${i.pair}=${i.ratio}(<${i.required})`)
        .join(', ')}`,
    );
    assert.ok(themePresetMeta[preset.id], `preset ${preset.id} missing themePresetMeta entry`);
    assert.ok(preset.motion, `preset ${preset.id} should define a default motion profile`);
    assert.deepEqual(parseTheme(JSON.parse(serializeTheme(preset))), preset);
    const alecaRoundTrip = parseTheme(JSON.parse(serializeAlecaTheme(preset)));
    assert.deepEqual(alecaRoundTrip.motion, preset.motion);
  }
});

test('imported light .alecatheme palettes derive light-compatible border and readable muted tokens', () => {
  const community = JSON.parse(
    readFileSync(new URL('../src/communityThemes.json', import.meta.url), 'utf8'),
  ) as Array<Record<string, unknown>>;
  for (const name of ['Discord Light', 'WFMarket Light']) {
    const raw = community.find((entry) => entry.name === name);
    assert.ok(raw, `missing community theme ${name}`);
    const parsed = parseTheme(raw);
    assert.equal(isLightTheme(parsed), true, `${name} should be detected as light theme`);
    assert.notEqual(
      parsed.colors.border.toLowerCase(),
      '#394155',
      `${name} should not fall back to hardcoded dark border #394155`,
    );
    assert.ok(
      contrastRatio(parsed.colors.muted, parsed.palette['color-bg-1']) >= 4.5,
      `${name} muted color ${parsed.colors.muted} failed >=4.5 contrast against ${parsed.palette['color-bg-1']}`,
    );
  }
  const lightPreset = themePresets.find((t) => t.id === 'discord-light')!;
  const imported = parseThemeText(serializeAlecaTheme(lightPreset));
  assert.notEqual(imported.colors.border.toLowerCase(), '#394155');
  assert.ok(contrastRatio(imported.colors.muted, imported.palette['color-bg-1']) >= 4.5);
});

test('deriveTabLighter and themeDerivedProperties adapt accent & semantic tokens for dark and light themes', () => {
  const discord = themePresets.find((t) => t.id === 'discord-dark')!;
  const jade = themePresets.find((t) => t.id === 'jade')!;
  const light = themePresets.find((t) => t.id === 'paper-ivory')!;

  const discordLighter = deriveTabLighter(discord);
  const jadeLighter = deriveTabLighter(jade);
  const lightLighter = deriveTabLighter(light);

  assert.notEqual(discordLighter.toLowerCase(), '#b59dff');
  assert.notEqual(jadeLighter.toLowerCase(), '#b59dff');
  assert.ok(contrastRatio(discordLighter, discord.palette['color-bg-1']) >= 4.5);
  assert.ok(contrastRatio(jadeLighter, jade.palette['color-bg-1']) >= 4.5);
  assert.ok(contrastRatio(lightLighter, light.palette['color-bg-1']) >= 4.5);

  const derivedDark = themeDerivedProperties(discord);
  assert.equal(derivedDark['--color-tab-lighter'], discordLighter);
  assert.equal(derivedDark['--ui-focus-ring'], discordLighter);
  assert.equal(derivedDark['--ui-accent'], discordLighter);

  const derivedLight = themeDerivedProperties(light);
  assert.notEqual(derivedLight['--ui-success'], derivedDark['--ui-success']);
  assert.ok(contrastRatio(derivedLight['--ui-success'], light.palette['color-bg-1']) >= 4.5);
  assert.ok(contrastRatio(derivedLight['--ui-danger'], light.palette['color-bg-1']) >= 4.5);
  assert.ok(contrastRatio(derivedLight['--ui-warning'], light.palette['color-bg-1']) >= 4.5);

  assert.deepEqual(themeDerivedProperties({ ...discord, applyToOverlays: false }, true), {});
  assert.deepEqual(themeDerivedProperties(null), {});
});

test('ThemeMotionConfig validates, clamps speed, defaults chartAnimations, and round-trips inside Theme', () => {
  for (const id of MOTION_PROFILE_LIST) {
    const parsed = parseThemeMotion(MOTION_PRESETS[id]);
    assert.deepEqual(parsed, MOTION_PRESETS[id]);
  }
  assert.equal(clampMotionSpeed(0.2), 0.6);
  assert.equal(clampMotionSpeed(2.5), 1.5);
  assert.equal(clampMotionSpeed(1.13), 1.15);

  const legacyWithoutChart = parseThemeMotion({
    profile: 'orokin',
    speed: 1.0,
    hoverLift: true,
    rollingNumbers: true,
    pageTransitions: true,
    ambientEffects: true,
  });
  assert.equal(legacyWithoutChart.chartAnimations, true);

  assert.throws(() => parseThemeMotion({ profile: 'invalid' }));
  assert.throws(() => parseThemeMotion({ profile: 'orokin', hoverLift: 'yes' }));
  assert.deepEqual(normalizeThemeMotion('bad'), MOTION_PRESETS.orokin);

  const custom = changeThemeMotion(themePresets[0], {
    profile: 'fluid',
    speed: 1.25,
    hoverLift: false,
    rollingNumbers: true,
    pageTransitions: true,
    ambientEffects: false,
    chartAnimations: false,
  });
  assert.deepEqual(parseTheme(JSON.parse(serializeTheme(custom))).motion, custom.motion);
  assert.deepEqual(parseTheme(JSON.parse(serializeAlecaTheme(custom))).motion, custom.motion);
});

test('MotionPreferences 3-mode authority resolves follow-theme, custom lock, reduced, and OS override cleanly', () => {
  assert.deepEqual([...MOTION_AUTHORITY_MODES], ['follow-theme', 'custom', 'reduced']);

  const migrated = readMotionPreferences(null, true);
  assert.equal(migrated.mode, 'reduced');
  assert.deepEqual(
    parseMotionPreferences(JSON.parse(serializeMotionPreferences(migrated))),
    migrated,
  );

  // follow-theme inherits theme motion
  const followSnappy = resolveMotionFromPreferences(
    DEFAULT_MOTION_PREFERENCES,
    MOTION_PRESETS.snappy,
    false,
  );
  assert.equal(followSnappy.source, 'theme');
  assert.equal(followSnappy.config.profile, 'snappy');
  assert.equal(followSnappy.cssProperties['--motion-speed'], '0.75');
  assert.equal(followSnappy.cssProperties['--motion-blur-md'], '0px');

  // custom mode locks user's motion even when switching to a reduced/fluid theme, and supports selective channel overrides
  const customLocked = resolveMotionFromPreferences(
    {
      mode: 'custom',
      custom: {
        ...MOTION_PRESETS.reduced,
        rollingNumbers: true,
        chartAnimations: false,
      },
      respectSystemReducedMotion: true,
    },
    MOTION_PRESETS.fluid,
    false,
  );
  assert.equal(customLocked.source, 'custom');
  assert.equal(customLocked.reduced, false);
  assert.equal(customLocked.config.rollingNumbers, true);
  assert.equal(customLocked.config.hoverLift, false);
  assert.equal(customLocked.config.chartAnimations, false);
  assert.equal(chartAnimationConfig(customLocked).animation, false);

  // OS prefers-reduced-motion overrides when respectSystemReducedMotion is true
  const osReduced = resolveMotionFromPreferences(
    {
      mode: 'custom',
      custom: MOTION_PRESETS.fluid,
      respectSystemReducedMotion: true,
    },
    MOTION_PRESETS.fluid,
    true,
  );
  assert.equal(osReduced.source, 'system');
  assert.equal(osReduced.reduced, true);
  assert.equal(osReduced.config.rollingNumbers, false);
  assert.equal(osReduced.cssProperties['--motion-blur-sm'], '0px');

  // Pure prop builders respect pageTransitions=false without forcing reduced mode
  const noPage = resolveMotionFromPreferences(
    {
      mode: 'custom',
      custom: { ...MOTION_PRESETS.orokin, pageTransitions: false },
      respectSystemReducedMotion: true,
    },
    MOTION_PRESETS.orokin,
    false,
  );
  const panelProps = buildModalPanelProps(noPage);
  assert.deepEqual(panelProps.initial, { opacity: 0 });
  const popProps = buildPopoverMotionProps(noPage, 'bottom');
  assert.deepEqual(popProps.initial, { opacity: 0 });
  const switchProps = buildPanelSwitchMotionProps(noPage);
  assert.deepEqual(switchProps.initial, { opacity: 0 });
  assert.ok(buildModalBackdropProps(noPage).transition.duration > 0);
});

test('resolveEffectiveMotion scales springs/durations and enforces reduced override', () => {
  const fluid = resolveEffectiveMotion(MOTION_PRESETS.fluid, false, false);
  const snappy = resolveEffectiveMotion(MOTION_PRESETS.snappy, false, false);
  assert.equal(fluid.tier, 'full');
  assert.equal(snappy.tier, 'full');
  assert.ok(snappy.springs.snappy.stiffness > fluid.springs.snappy.stiffness);
  assert.ok(snappy.durations.t2Page < fluid.durations.t2Page);
  assert.equal(snappy.durations.numberFlowMs, 0);
  assert.equal(snappy.cssProperties['--motion-t2-blur'], '0px');

  const noHover = motionCssProperties({ ...MOTION_PRESETS.orokin, hoverLift: false }, false);
  assert.equal(noHover['--motion-t2-lift'], '0px');

  const reducedByProfile = resolveEffectiveMotion(MOTION_PRESETS.reduced, false, false);
  assert.equal(reducedByProfile.tier, 'reduced');
  assert.equal(reducedByProfile.reduced, true);
  assert.equal(reducedByProfile.durations.t2Page, 0);
  assert.equal(reducedByProfile.cssProperties['--motion-t2-lift'], '0px');

  const reducedByUser = resolveEffectiveMotion(MOTION_PRESETS.fluid, true, false);
  assert.equal(reducedByUser.tier, 'reduced');
  assert.equal(reducedByUser.config.hoverLift, false);
  assert.equal(reducedByUser.config.rollingNumbers, false);
  assert.equal(resolveMotionSprings(MOTION_PRESETS.orokin).snappy.stiffness, 520);
  assert.equal(resolveMotionDurations(MOTION_PRESETS.orokin, true).numberFlowMs, 0);
});

test('light presets maintain text/bg-3 WCAG AA contrast and serializeAlecaTheme preserves applyToOverlays=false', () => {
  for (const id of ['paper-ivory', 'relay-daylight', 'discord-light']) {
    const preset = themePresets.find((t) => t.id === id)!;
    assert.ok(contrastRatio(preset.palette['color-text'], preset.palette['color-bg-3']) >= 4.5, `${id} text/bg-3`);
    assert.ok(contrastRatio(preset.palette['color-navigation-hover'], preset.palette['color-bg-3']) >= 4.5, `${id} nav-hover/bg-3`);
    const roundTripped = parseTheme(JSON.parse(serializeAlecaTheme({ ...preset, applyToOverlays: false })));
    assert.equal(roundTripped.applyToOverlays, false);
  }
});
