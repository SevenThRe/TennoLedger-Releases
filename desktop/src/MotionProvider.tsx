import React, { createContext, useContext, useEffect, type CSSProperties, type ReactNode } from 'react';
import { LazyMotion, MotionConfig, domMax, m } from 'motion/react';
import NumberFlow, { type Format } from '@number-flow/react';
import { MOTION_DURATIONS, MOTION_EASE, MOTION_SPRINGS, type MotionTier } from './motionModel';
import { useMotionTier, type MotionState } from './useMotionTier';
import './motion.css';

const MotionContext = createContext<MotionState | null>(null);
const DEFAULT_MOTION_STATE: MotionState = {
  tier: 'full',
  reduced: false,
  userReduced: false,
  systemReduced: false,
};

export function MotionProvider({ children }: { children: ReactNode }) {
  const state = useMotionTier();

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.motionTier = state.tier;
    root.dataset.reducedMotion = String(state.reduced);
  }, [state.tier, state.reduced]);

  return (
    <MotionContext.Provider value={state}>
      <LazyMotion features={domMax} strict>
        <MotionConfig reducedMotion={state.reduced ? 'always' : 'user'}>
          {children}
        </MotionConfig>
      </LazyMotion>
    </MotionContext.Provider>
  );
}

export function useMotion(): MotionState {
  return useContext(MotionContext) ?? DEFAULT_MOTION_STATE;
}

export function MotionNumber({
  value,
  format,
  prefix,
  suffix,
  className,
  locales,
  duration = 360,
}: {
  value: number;
  format?: Format;
  prefix?: string;
  suffix?: string;
  className?: string;
  locales?: Intl.LocalesArgument;
  duration?: number;
}) {
  const { reduced } = useMotion();
  const safeValue = Number.isFinite(value) ? value : 0;

  return (
    <NumberFlow
      value={safeValue}
      format={format}
      prefix={prefix}
      suffix={suffix}
      locales={locales}
      className={className ? `motionNumber ${className}` : 'motionNumber'}
      animated={!reduced}
      respectMotionPreference={false}
      transformTiming={{ duration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }}
      spinTiming={{ duration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }}
      opacityTiming={{ duration: Math.round(duration * 0.55), easing: 'ease-out' }}
      willChange={!reduced}
    />
  );
}

export function TabPill({
  layoutId,
  className = 'motionTabPill',
  style,
}: {
  layoutId: string;
  className?: string;
  style?: CSSProperties;
}) {
  const { reduced } = useMotion();
  if (reduced) {
    return <span className={className} style={style} aria-hidden="true" />;
  }
  return (
    <m.span
      layoutId={layoutId}
      className={className}
      style={style}
      transition={MOTION_SPRINGS.snappy}
      aria-hidden="true"
    />
  );
}

export function popoverMotionProps(
  reduced: boolean,
  placement: 'top' | 'bottom' | 'left' | 'right' = 'bottom',
) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' as const },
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
    transition: { duration: 0.16, ease: MOTION_EASE.outExpo },
  };
}

export function modalBackdropProps(reduced: boolean) {
  return {
    initial: { opacity: 0 },
    animate: { opacity: 1 },
    exit: { opacity: 0 },
    transition: { duration: reduced ? MOTION_DURATIONS.t1Fade : 0.16, ease: 'easeOut' as const },
  };
}

export function modalPanelProps(reduced: boolean) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      exit: { opacity: 0 },
      transition: { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' as const },
    };
  }
  return {
    initial: { opacity: 0, scale: 0.965, y: 8 },
    animate: { opacity: 1, scale: 1, y: 0 },
    exit: { opacity: 0, scale: 0.985, y: 4 },
    transition: MOTION_SPRINGS.panel,
  };
}

export function panelSwitchMotionProps(reduced: boolean) {
  if (reduced) {
    return {
      initial: { opacity: 0 },
      animate: { opacity: 1 },
      transition: { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' as const },
    };
  }
  return {
    initial: { opacity: 0, y: 6 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: MOTION_DURATIONS.t2Page, ease: MOTION_EASE.outExpo },
  };
}

export type { MotionTier };
