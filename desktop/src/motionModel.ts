export type MotionTier = 'full' | 'reduced';
export type PriceDeltaDirection = 'up' | 'down' | null;

export function resolveMotionTier(
  userReducedMotion: boolean,
  systemPrefersReduced: boolean,
): MotionTier {
  return userReducedMotion || systemPrefersReduced ? 'reduced' : 'full';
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

export function chartAnimationConfig(reduced: boolean) {
  return {
    animation: !reduced,
    animationDuration: reduced ? 0 : 420,
    animationDurationUpdate: reduced ? 0 : 280,
    animationEasing: 'cubicOut' as const,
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
