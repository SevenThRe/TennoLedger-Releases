export type MotionTier = 'full' | 'reduced';
export type MotionProfileId = 'orokin' | 'fluid' | 'snappy' | 'reduced';
export type MotionAuthorityMode = 'follow-theme' | 'custom' | 'reduced';
export type MotionResolutionSource = 'theme' | 'custom' | 'reduced' | 'system';
export type PriceDeltaDirection = 'up' | 'down' | null;

export type ThemeMotionConfig = {
  profile: MotionProfileId;
  speed: number;
  hoverLift: boolean;
  rollingNumbers: boolean;
  pageTransitions: boolean;
  ambientEffects: boolean;
  chartAnimations: boolean;
};

export type MotionPreferences = {
  mode: MotionAuthorityMode;
  custom: ThemeMotionConfig;
  respectSystemReducedMotion: boolean;
};

export type MotionSpringSpec = {
  type: 'spring';
  stiffness: number;
  damping: number;
  mass: number;
};

export type MotionSpringSet = {
  snappy: MotionSpringSpec;
  panel: MotionSpringSpec;
  tactile: MotionSpringSpec;
  gauge: MotionSpringSpec;
};

export type MotionDurationSet = {
  t1Fast: number;
  t1Base: number;
  t1Fade: number;
  t2Enter: number;
  t2Exit: number;
  t2Panel: number;
  t2Page: number;
  numberFlowMs: number;
};

export type ResolvedMotion = {
  tier: MotionTier;
  reduced: boolean;
  source: MotionResolutionSource;
  mode: MotionAuthorityMode;
  config: ThemeMotionConfig;
  springs: MotionSpringSet;
  durations: MotionDurationSet;
  cssProperties: Record<string, string>;
};

export const motionPreferencesKey = 'myframe.motionPreferences.v1';

export const MOTION_PROFILE_LIST: readonly MotionProfileId[] = [
  'orokin',
  'fluid',
  'snappy',
  'reduced',
] as const;

export const MOTION_AUTHORITY_MODES: readonly MotionAuthorityMode[] = [
  'follow-theme',
  'custom',
  'reduced',
] as const;

export const MOTION_PRESETS: Record<MotionProfileId, ThemeMotionConfig> = {
  orokin: {
    profile: 'orokin',
    speed: 1.0,
    hoverLift: true,
    rollingNumbers: true,
    pageTransitions: true,
    ambientEffects: true,
    chartAnimations: true,
  },
  fluid: {
    profile: 'fluid',
    speed: 1.15,
    hoverLift: true,
    rollingNumbers: true,
    pageTransitions: true,
    ambientEffects: true,
    chartAnimations: true,
  },
  snappy: {
    profile: 'snappy',
    speed: 0.75,
    hoverLift: true,
    rollingNumbers: false,
    pageTransitions: true,
    ambientEffects: false,
    chartAnimations: true,
  },
  reduced: {
    profile: 'reduced',
    speed: 0.8,
    hoverLift: false,
    rollingNumbers: false,
    pageTransitions: false,
    ambientEffects: false,
    chartAnimations: false,
  },
};

export const DEFAULT_THEME_MOTION: ThemeMotionConfig = { ...MOTION_PRESETS.orokin };

export const DEFAULT_MOTION_PREFERENCES: MotionPreferences = {
  mode: 'follow-theme',
  custom: { ...MOTION_PRESETS.orokin },
  respectSystemReducedMotion: true,
};

export function clampMotionSpeed(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1.0;
  const clamped = Math.min(1.5, Math.max(0.6, num));
  return Math.round(clamped * 20) / 20;
}

export function isMotionProfileId(value: unknown): value is MotionProfileId {
  return (
    value === 'orokin' ||
    value === 'fluid' ||
    value === 'snappy' ||
    value === 'reduced'
  );
}

export function isMotionAuthorityMode(value: unknown): value is MotionAuthorityMode {
  return value === 'follow-theme' || value === 'custom' || value === 'reduced';
}

export function parseThemeMotion(value: unknown): ThemeMotionConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw Error('主题动效配置格式无效');
  }
  const raw = value as Record<string, unknown>;
  if (!isMotionProfileId(raw.profile)) {
    throw Error('主题动效预设无效');
  }
  const base = MOTION_PRESETS[raw.profile];
  const speed = raw.speed === undefined ? base.speed : clampMotionSpeed(raw.speed);
  if (raw.speed !== undefined && (typeof raw.speed !== 'number' || !Number.isFinite(raw.speed))) {
    throw Error('主题动效速度无效');
  }
  const boolOrDefault = (field: unknown, fallback: boolean, name: string): boolean => {
    if (field === undefined) return fallback;
    if (typeof field !== 'boolean') throw Error(`主题动效字段无效: ${name}`);
    return field;
  };
  return {
    profile: raw.profile,
    speed,
    hoverLift: boolOrDefault(raw.hoverLift, base.hoverLift, 'hoverLift'),
    rollingNumbers: boolOrDefault(raw.rollingNumbers, base.rollingNumbers, 'rollingNumbers'),
    pageTransitions: boolOrDefault(raw.pageTransitions, base.pageTransitions, 'pageTransitions'),
    ambientEffects: boolOrDefault(raw.ambientEffects, base.ambientEffects, 'ambientEffects'),
    chartAnimations: boolOrDefault(raw.chartAnimations, base.chartAnimations, 'chartAnimations'),
  };
}

export function normalizeThemeMotion(value: unknown): ThemeMotionConfig {
  if (value === null || value === undefined) return { ...DEFAULT_THEME_MOTION };
  try {
    return parseThemeMotion(value);
  } catch {
    return { ...DEFAULT_THEME_MOTION };
  }
}

export function parseMotionPreferences(value: unknown): MotionPreferences {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw Error('动效偏好格式无效');
  }
  const raw = value as Record<string, unknown>;
  const mode = raw.mode === undefined ? 'follow-theme' : raw.mode;
  if (!isMotionAuthorityMode(mode)) {
    throw Error('动效模式无效');
  }
  const custom = raw.custom === undefined ? { ...DEFAULT_THEME_MOTION } : parseThemeMotion(raw.custom);
  const respectSystemReducedMotion =
    raw.respectSystemReducedMotion === undefined
      ? true
      : typeof raw.respectSystemReducedMotion === 'boolean'
        ? raw.respectSystemReducedMotion
        : (() => {
            throw Error('动效系统跟随字段无效');
          })();
  return { mode, custom, respectSystemReducedMotion };
}

export function readMotionPreferences(
  raw: string | null,
  legacyReducedMotion = false,
): MotionPreferences {
  if (!raw) {
    return {
      ...DEFAULT_MOTION_PREFERENCES,
      custom: { ...DEFAULT_MOTION_PREFERENCES.custom },
      mode: legacyReducedMotion ? 'reduced' : 'follow-theme',
    };
  }
  try {
    return parseMotionPreferences(JSON.parse(raw));
  } catch {
    return {
      ...DEFAULT_MOTION_PREFERENCES,
      custom: { ...DEFAULT_MOTION_PREFERENCES.custom },
      mode: legacyReducedMotion ? 'reduced' : 'follow-theme',
    };
  }
}

export function serializeMotionPreferences(prefs: MotionPreferences): string {
  return JSON.stringify(parseMotionPreferences(prefs));
}

export function hasAnyExpressiveChannel(config: ThemeMotionConfig): boolean {
  return (
    config.hoverLift ||
    config.rollingNumbers ||
    config.pageTransitions ||
    config.ambientEffects ||
    config.chartAnimations
  );
}

export function resolveMotionTier(
  userReducedMotion: boolean,
  systemPrefersReduced: boolean,
  profile: MotionProfileId = 'orokin',
): MotionTier {
  return userReducedMotion || systemPrefersReduced || profile === 'reduced'
    ? 'reduced'
    : 'full';
}

export function isExpressiveMotionEnabled(tier: MotionTier): boolean {
  return tier === 'full';
}

export const MOTION_EASE = {
  outExpo: [0.16, 1, 0.3, 1] as const,
  outQuart: [0.25, 1, 0.5, 1] as const,
} as const;

export const MOTION_SPRINGS = {
  snappy: { type: 'spring' as const, stiffness: 520, damping: 38, mass: 0.8 },
  panel: { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.9 },
  tactile: { type: 'spring' as const, stiffness: 600, damping: 28, mass: 0.6 },
  gauge: { type: 'spring' as const, stiffness: 180, damping: 26, mass: 1.0 },
} as const;

export const MOTION_DURATIONS = {
  t1Fast: 0.09,
  t1Base: 0.14,
  t1Fade: 0.095,
  t2Enter: 0.18,
  t2Exit: 0.13,
  t2Panel: 0.24,
  t2Page: 0.17,
} as const;

const PROFILE_SPRINGS: Record<MotionProfileId, MotionSpringSet> = {
  orokin: {
    snappy: { type: 'spring', stiffness: 520, damping: 38, mass: 0.8 },
    panel: { type: 'spring', stiffness: 420, damping: 34, mass: 0.9 },
    tactile: { type: 'spring', stiffness: 600, damping: 28, mass: 0.6 },
    gauge: { type: 'spring', stiffness: 180, damping: 26, mass: 1.0 },
  },
  fluid: {
    snappy: { type: 'spring', stiffness: 380, damping: 28, mass: 0.9 },
    panel: { type: 'spring', stiffness: 320, damping: 26, mass: 0.95 },
    tactile: { type: 'spring', stiffness: 460, damping: 22, mass: 0.65 },
    gauge: { type: 'spring', stiffness: 145, damping: 22, mass: 1.05 },
  },
  snappy: {
    snappy: { type: 'spring', stiffness: 680, damping: 44, mass: 0.7 },
    panel: { type: 'spring', stiffness: 560, damping: 40, mass: 0.8 },
    tactile: { type: 'spring', stiffness: 760, damping: 34, mass: 0.55 },
    gauge: { type: 'spring', stiffness: 260, damping: 30, mass: 0.9 },
  },
  reduced: {
    snappy: { type: 'spring', stiffness: 700, damping: 50, mass: 0.7 },
    panel: { type: 'spring', stiffness: 600, damping: 46, mass: 0.8 },
    tactile: { type: 'spring', stiffness: 700, damping: 50, mass: 0.6 },
    gauge: { type: 'spring', stiffness: 300, damping: 36, mass: 0.9 },
  },
};

export function resolveMotionSprings(config: ThemeMotionConfig): MotionSpringSet {
  const base = PROFILE_SPRINGS[config.profile] ?? PROFILE_SPRINGS.orokin;
  const speed = clampMotionSpeed(config.speed);
  const stiffnessScale = 1 / speed;
  const scaleSpring = (spec: MotionSpringSpec): MotionSpringSpec => ({
    type: 'spring',
    stiffness: Math.round(spec.stiffness * stiffnessScale),
    damping: Math.round(spec.damping * Math.sqrt(stiffnessScale)),
    mass: spec.mass,
  });
  return {
    snappy: scaleSpring(base.snappy),
    panel: scaleSpring(base.panel),
    tactile: scaleSpring(base.tactile),
    gauge: scaleSpring(base.gauge),
  };
}

export function resolveMotionDurations(
  config: ThemeMotionConfig,
  reduced: boolean,
): MotionDurationSet {
  const speed = clampMotionSpeed(config.speed);
  const roundSec = (sec: number) => Math.round(sec * 1000) / 1000;
  if (reduced) {
    return {
      t1Fast: 0.08,
      t1Base: 0.1,
      t1Fade: 0.09,
      t2Enter: 0,
      t2Exit: 0,
      t2Panel: 0,
      t2Page: 0,
      numberFlowMs: 0,
    };
  }
  return {
    t1Fast: roundSec(MOTION_DURATIONS.t1Fast * speed),
    t1Base: roundSec(MOTION_DURATIONS.t1Base * speed),
    t1Fade: roundSec(MOTION_DURATIONS.t1Fade * speed),
    t2Enter: roundSec(MOTION_DURATIONS.t2Enter * speed),
    t2Exit: roundSec(MOTION_DURATIONS.t2Exit * speed),
    t2Panel: roundSec(MOTION_DURATIONS.t2Panel * speed),
    t2Page: config.pageTransitions ? roundSec(MOTION_DURATIONS.t2Page * speed) : 0,
    numberFlowMs: config.rollingNumbers ? Math.round(360 * speed) : 0,
  };
}

export function motionCssProperties(
  config: ThemeMotionConfig,
  reduced: boolean,
): Record<string, string> {
  if (reduced) {
    return {
      '--motion-speed': '0.8',
      '--motion-t1-fast': '80ms',
      '--motion-t1-base': '100ms',
      '--motion-t1-fade': '90ms',
      '--motion-press-scale': '1',
      '--motion-t2-enter': '0ms',
      '--motion-t2-exit': '0ms',
      '--motion-t2-panel': '0ms',
      '--motion-t2-sweep': '0ms',
      '--motion-t2-distance': '0px',
      '--motion-t2-lift': '0px',
      '--motion-t2-scale-from': '1',
      '--motion-t2-blur': '0px',
      '--motion-blur-sm': '0px',
      '--motion-blur-md': '0px',
      '--motion-blur-lg': '0px',
    };
  }
  const speed = clampMotionSpeed(config.speed);
  const ms = (base: number) => `${Math.round(base * speed)}ms`;
  const lift = config.hoverLift
    ? config.profile === 'fluid'
      ? '-3px'
      : config.profile === 'snappy'
        ? '-1.5px'
        : '-2px'
    : '0px';
  const pressScale =
    config.profile === 'fluid' ? '0.965' : config.profile === 'snappy' ? '0.985' : '0.975';
  const distance = !config.pageTransitions
    ? '0px'
    : config.profile === 'fluid'
      ? '12px'
      : config.profile === 'snappy'
        ? '6px'
        : '10px';
  const blurSm = config.ambientEffects ? (config.profile === 'fluid' ? '5px' : '4px') : '0px';
  const blurMd = config.ambientEffects ? (config.profile === 'fluid' ? '10px' : '8px') : '0px';
  const blurLg = config.ambientEffects ? (config.profile === 'fluid' ? '16px' : '14px') : '0px';
  return {
    '--motion-speed': String(speed),
    '--motion-t1-fast': ms(110),
    '--motion-t1-base': ms(150),
    '--motion-t1-fade': ms(120),
    '--motion-press-scale': pressScale,
    '--motion-t2-enter': ms(220),
    '--motion-t2-exit': ms(150),
    '--motion-t2-panel': ms(280),
    '--motion-t2-sweep': config.ambientEffects ? ms(900) : '0ms',
    '--motion-t2-distance': distance,
    '--motion-t2-lift': lift,
    '--motion-t2-scale-from': config.profile === 'fluid' ? '0.96' : '0.97',
    '--motion-t2-blur': blurLg,
    '--motion-blur-sm': blurSm,
    '--motion-blur-md': blurMd,
    '--motion-blur-lg': blurLg,
  };
}

export function resolveMotionFromPreferences(
  preferences: MotionPreferences,
  themeMotion: ThemeMotionConfig | null | undefined,
  systemPrefersReduced: boolean,
): ResolvedMotion {
  const mode = preferences.mode;
  const forcedSystemReduced = preferences.respectSystemReducedMotion && systemPrefersReduced;

  if (mode === 'reduced' || forcedSystemReduced) {
    const base = mode === 'custom' ? normalizeThemeMotion(preferences.custom) : normalizeThemeMotion(themeMotion);
    const effectiveConfig: ThemeMotionConfig = {
      ...base,
      profile: 'reduced',
      hoverLift: false,
      rollingNumbers: false,
      pageTransitions: false,
      ambientEffects: false,
      chartAnimations: false,
    };
    return {
      tier: 'reduced',
      reduced: true,
      source: forcedSystemReduced && mode !== 'reduced' ? 'system' : 'reduced',
      mode,
      config: effectiveConfig,
      springs: resolveMotionSprings(effectiveConfig),
      durations: resolveMotionDurations(effectiveConfig, true),
      cssProperties: motionCssProperties(effectiveConfig, true),
    };
  }

  const candidate =
    mode === 'custom'
      ? normalizeThemeMotion(preferences.custom)
      : normalizeThemeMotion(themeMotion);
  const effectiveReduced = candidate.profile === 'reduced' && !hasAnyExpressiveChannel(candidate);
  const tier: MotionTier = effectiveReduced ? 'reduced' : 'full';
  return {
    tier,
    reduced: effectiveReduced,
    source: mode === 'custom' ? 'custom' : 'theme',
    mode,
    config: candidate,
    springs: resolveMotionSprings(candidate),
    durations: resolveMotionDurations(candidate, effectiveReduced),
    cssProperties: motionCssProperties(candidate, effectiveReduced),
  };
}

export function resolveEffectiveMotion(
  themeMotion: ThemeMotionConfig | null | undefined,
  userReducedMotion: boolean,
  systemPrefersReduced: boolean,
): ResolvedMotion {
  const normalized = normalizeThemeMotion(themeMotion);
  const prefs: MotionPreferences = {
    mode: userReducedMotion ? 'reduced' : 'follow-theme',
    custom: normalized,
    respectSystemReducedMotion: true,
  };
  return resolveMotionFromPreferences(prefs, normalized, systemPrefersReduced);
}

export function chartAnimationConfig(
  reducedOrMotion: boolean | Pick<ResolvedMotion, 'reduced' | 'config'>,
  speed = 1.0,
) {
  const disabled =
    typeof reducedOrMotion === 'boolean'
      ? reducedOrMotion
      : reducedOrMotion.reduced || !reducedOrMotion.config.chartAnimations;
  const effectiveSpeed =
    typeof reducedOrMotion === 'boolean'
      ? clampMotionSpeed(speed)
      : clampMotionSpeed(reducedOrMotion.config.speed);
  return {
    animation: !disabled,
    animationDuration: disabled ? 0 : Math.round(420 * effectiveSpeed),
    animationDurationUpdate: disabled ? 0 : Math.round(280 * effectiveSpeed),
    animationEasing: 'cubicOut' as const,
  };
}

export type MotionPropContext = Pick<ResolvedMotion, 'reduced' | 'config' | 'springs' | 'durations'>;

export function buildPopoverMotionProps(
  motion: MotionPropContext,
  placement: 'top' | 'bottom' | 'left' | 'right' = 'bottom',
) {
  if (motion.reduced || !motion.config.pageTransitions) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: motion.durations.t1Fade || MOTION_DURATIONS.t1Fade, ease: 'easeOut' as const },
    };
  }
  const offset =
    placement === 'top'
      ? { y: 6 }
      : placement === 'bottom'
        ? { y: -6 }
        : placement === 'left'
          ? { x: 6 }
          : { x: -6 };
  return {
    initial: { opacity: 0, scale: 0.98, ...offset },
    animate: { opacity: 1, scale: 1, x: 0, y: 0 },
    exit: { opacity: 0, scale: 0.985, ...offset },
    transition: { duration: motion.durations.t2Enter || 0.16, ease: MOTION_EASE.outExpo },
  };
}

export function buildModalBackdropProps(motion: MotionPropContext) {
  return {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    transition: {
      duration: motion.reduced
        ? motion.durations.t1Fade || MOTION_DURATIONS.t1Fade
        : motion.durations.t2Exit || 0.16,
      ease: 'easeOut' as const,
    },
  };
}

export function buildModalPanelProps(motion: MotionPropContext) {
  if (motion.reduced || !motion.config.pageTransitions) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: motion.durations.t1Fade || MOTION_DURATIONS.t1Fade, ease: 'easeOut' as const },
    };
  }
  return {
    initial: { opacity: 0, scale: 0.965, y: 8 },
    animate: { opacity: 1, scale: 1, y: 0 },
    exit: { opacity: 0, scale: 0.985, y: 4 },
    transition: motion.springs.panel ?? MOTION_SPRINGS.panel,
  };
}

export function buildPanelSwitchMotionProps(motion: MotionPropContext) {
  if (motion.reduced || !motion.config.pageTransitions) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      transition: { duration: motion.durations.t1Fade || MOTION_DURATIONS.t1Fade, ease: 'easeOut' as const },
    };
  }
  return {
    initial: { opacity: 0, y: 6 },
    animate: { opacity: 1, y: 0 },
    transition: {
      duration: motion.durations.t2Page || MOTION_DURATIONS.t2Page,
      ease: MOTION_EASE.outExpo,
    },
  };
}

export function resolvePriceDeltaDirection(
  previous: number | null | undefined,
  current: number | null | undefined,
): PriceDeltaDirection {
  if (
    previous == null ||
    current == null ||
    !Number.isFinite(previous) ||
    !Number.isFinite(current) ||
    previous === current
  ) {
    return null;
  }
  return current > previous ? 'up' : 'down';
}

export function priceFlashClass(direction: PriceDeltaDirection): string {
  if (direction === 'up') return 'motionPriceUp';
  if (direction === 'down') return 'motionPriceDown';
  return '';
}

export function resolveBackdropBlurPx(tier: MotionTier, fullBlurPx: number): number {
  if (tier === 'reduced' || !Number.isFinite(fullBlurPx) || fullBlurPx <= 0) {
    return 0;
  }
  return fullBlurPx;
}
