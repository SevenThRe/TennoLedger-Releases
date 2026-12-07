import React, { createContext, useContext, useEffect, type CSSProperties, type ReactNode } from 'react';
import { LazyMotion, MotionConfig, domMax, m } from 'motion/react';
import NumberFlow, { type Format } from '@number-flow/react';
import {
  DEFAULT_MOTION_PREFERENCES,
  DEFAULT_THEME_MOTION,
  buildModalBackdropProps,
  buildModalPanelProps,
  buildPanelSwitchMotionProps,
  buildPopoverMotionProps,
  resolveEffectiveMotion,
  type MotionPropContext,
  type MotionTier,
} from './motionModel';
import { useMotionTier, type MotionState } from './useMotionTier';
import './motion.css';

const MotionContext = createContext<MotionState | null>(null);
const DEFAULT_RESOLVED = resolveEffectiveMotion(DEFAULT_THEME_MOTION, false, false);
const REDUCED_RESOLVED = resolveEffectiveMotion(DEFAULT_THEME_MOTION, true, false);
const DEFAULT_MOTION_STATE: MotionState = {
  tier: 'full',
  reduced: false,
  source: 'theme',
  mode: 'follow-theme',
  preferences: DEFAULT_MOTION_PREFERENCES,
  userReduced: false,
  systemReduced: false,
  profile: DEFAULT_RESOLVED.config.profile,
  config: DEFAULT_RESOLVED.config,
  springs: DEFAULT_RESOLVED.springs,
  durations: DEFAULT_RESOLVED.durations,
  cssProperties: DEFAULT_RESOLVED.cssProperties,
};

export function MotionProvider({ children }: { children: ReactNode }) {
  const state = useMotionTier();

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.motionTier = state.tier;
    root.dataset.reducedMotion = String(state.reduced);
    root.dataset.motionMode = state.mode;
    root.dataset.motionSource = state.source;
    root.dataset.motionProfile = state.profile;
    root.dataset.motionHoverLift = String(state.config.hoverLift);
    root.dataset.motionAmbient = String(state.config.ambientEffects);
    root.dataset.motionNumbers = String(state.config.rollingNumbers);
    root.dataset.motionPageTransitions = String(state.config.pageTransitions);
    root.dataset.motionCharts = String(state.config.chartAnimations);
    for (const [key, value] of Object.entries(state.cssProperties)) {
      root.style.setProperty(key, value);
    }
  }, [
    state.tier,
    state.reduced,
    state.mode,
    state.source,
    state.profile,
    state.config.hoverLift,
    state.config.ambientEffects,
    state.config.rollingNumbers,
    state.config.pageTransitions,
    state.config.chartAnimations,
    state.cssProperties,
  ]);

  return (
    <MotionContext.Provider value={state}>
      <LazyMotion features={domMax} strict>
        <MotionConfig reducedMotion={state.reduced ? 'always' : 'never'}>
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
  duration,
}: {
  value: number;
  format?: Format;
  prefix?: string;
  suffix?: string;
  className?: string;
  locales?: Intl.LocalesArgument;
  duration?: number;
}) {
  const { reduced, config, durations } = useMotion();
  const safeValue = Number.isFinite(value) ? value : 0;
  const animated = !reduced && config.rollingNumbers;
  const effectiveDuration = duration ?? (durations.numberFlowMs || 360);

  return (
    <NumberFlow
      value={safeValue}
      format={format}
      prefix={prefix}
      suffix={suffix}
      locales={locales}
      className={className ? `motionNumber ${className}` : 'motionNumber'}
      animated={animated}
      respectMotionPreference={false}
      transformTiming={{ duration: effectiveDuration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }}
      spinTiming={{ duration: effectiveDuration, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }}
      opacityTiming={{ duration: Math.round(effectiveDuration * 0.55), easing: 'ease-out' }}
      willChange={animated}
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
  const { reduced, config, springs } = useMotion();
  if (reduced || !config.pageTransitions) {
    return <span className={className} style={style} aria-hidden="true" />;
  }
  return (
    <m.span
      layoutId={layoutId}
      className={className}
      style={style}
      transition={springs.snappy}
      aria-hidden="true"
    />
  );
}

function toMotionContext(motionOrReduced: boolean | MotionPropContext): MotionPropContext {
  if (typeof motionOrReduced === 'boolean') {
    return motionOrReduced ? REDUCED_RESOLVED : DEFAULT_RESOLVED;
  }
  return motionOrReduced;
}

export function popoverMotionProps(
  motionOrReduced: boolean | MotionPropContext,
  placement: 'top' | 'bottom' | 'left' | 'right' = 'bottom',
) {
  return buildPopoverMotionProps(toMotionContext(motionOrReduced), placement);
}

export function modalBackdropProps(motionOrReduced: boolean | MotionPropContext) {
  return buildModalBackdropProps(toMotionContext(motionOrReduced));
}

export function modalPanelProps(motionOrReduced: boolean | MotionPropContext) {
  return buildModalPanelProps(toMotionContext(motionOrReduced));
}

export function panelSwitchMotionProps(motionOrReduced: boolean | MotionPropContext) {
  return buildPanelSwitchMotionProps(toMotionContext(motionOrReduced));
}

export type { MotionTier };
