import { useEffect, useState } from 'react';
import { useAppearance } from './useUiPreferences';
import { resolveMotionTier, type MotionTier } from './motionModel';

function readSystemReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export type MotionState = {
  tier: MotionTier;
  reduced: boolean;
  userReduced: boolean;
  systemReduced: boolean;
};

export function useMotionTier(): MotionState {
  const [appearance] = useAppearance();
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

  const userReduced = appearance.reducedMotion;
  const tier = resolveMotionTier(userReduced, systemReduced);
  return {
    tier,
    reduced: tier === 'reduced',
    userReduced,
    systemReduced,
  };
}
