import { useEffect, useMemo, useState } from 'react';
import { useTheme } from './useTheme';
import { useMotionPreferences } from './useMotionPreferences';
import {
  resolveMotionFromPreferences,
  type MotionAuthorityMode,
  type MotionDurationSet,
  type MotionPreferences,
  type MotionProfileId,
  type MotionResolutionSource,
  type MotionSpringSet,
  type MotionTier,
  type ThemeMotionConfig,
} from './motionModel';

function readSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export type MotionState = {
  tier: MotionTier;
  reduced: boolean;
  source: MotionResolutionSource;
  mode: MotionAuthorityMode;
  preferences: MotionPreferences;
  userReduced: boolean;
  systemReduced: boolean;
  profile: MotionProfileId;
  config: ThemeMotionConfig;
  springs: MotionSpringSet;
  durations: MotionDurationSet;
  cssProperties: Record<string, string>;
};

export function useMotionTier(): MotionState {
  const { preferences } = useMotionPreferences();
  const [theme] = useTheme();
  const [systemReduced, setSystemReduced] = useState<boolean>(readSystemReducedMotion);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setSystemReduced(event.matches);
    setSystemReduced(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  const resolved = useMemo(
    () => resolveMotionFromPreferences(preferences, theme?.motion, systemReduced),
    [preferences, theme?.motion, systemReduced],
  );
  return {
    tier: resolved.tier,
    reduced: resolved.reduced,
    source: resolved.source,
    mode: resolved.mode,
    preferences,
    userReduced: preferences.mode === 'reduced',
    systemReduced,
    profile: resolved.config.profile,
    config: resolved.config,
    springs: resolved.springs,
    durations: resolved.durations,
    cssProperties: resolved.cssProperties,
  };
}
