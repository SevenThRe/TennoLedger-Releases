import { useId, type ReactNode } from 'react';
import { m } from 'motion/react';
import { MOTION_EASE } from './motionModel';
import './ordisTelemetryFx.css';

export type OrdisTelemetryFxMode =
  | 'scan_complete'
  | 'void_portal_out'
  | 'void_portal_in'
  | 'alert_pulse';

export type OrdisAlertAccent =
  | 'fissure'
  | 'arbitration'
  | 'bounty'
  | 'reward'
  | 'cycle'
  | 'riven'
  | 'conversation'
  | 'default';

export const ORDIS_TELEMETRY_FX_DURATION_MS: Readonly<Record<OrdisTelemetryFxMode, number>> = {
  scan_complete: 1500,
  void_portal_out: 860,
  void_portal_in: 900,
  alert_pulse: 1700,
};

type AlertToneClass = 'is-tone-amber' | 'is-tone-crimson' | 'is-tone-cyan' | 'is-tone-default';

function resolveAlertTone(accent: OrdisAlertAccent): AlertToneClass {
  switch (accent) {
    case 'fissure':
    case 'reward':
      return 'is-tone-amber';
    case 'arbitration':
    case 'riven':
      return 'is-tone-crimson';
    case 'bounty':
    case 'cycle':
    case 'conversation':
      return 'is-tone-cyan';
    case 'default':
    default:
      return 'is-tone-default';
  }
}

type VoidDustSparkSpec = {
  id: string;
  outerX: number;
  outerY: number;
  midX: number;
  midY: number;
  slitY: number;
  size: 'sm' | 'md';
  delayOut: number;
  delayIn: number;
};

const VOID_DUST_SPARKS: readonly VoidDustSparkSpec[] = [
  { id: 'nw', outerX: -36, outerY: -28, midX: -16, midY: -18, slitY: -9, size: 'md', delayOut: 0.04, delayIn: 0.07 },
  { id: 'ne', outerX: 38, outerY: -18, midX: 17, midY: -11, slitY: -4, size: 'sm', delayOut: 0.08, delayIn: 0.1 },
  { id: 'sw', outerX: -34, outerY: 24, midX: -15, midY: 15, slitY: 7, size: 'sm', delayOut: 0.06, delayIn: 0.09 },
  { id: 'se', outerX: 36, outerY: 30, midX: 16, midY: 19, slitY: 11, size: 'md', delayOut: 0.1, delayIn: 0.12 },
];

function sanitizeSvgId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '');
}

function VoidRiftSlitSvg({ direction }: { direction: 'out' | 'in' }): ReactNode {
  const uid = sanitizeSvgId(useId());
  const coreGradId = `ordisTfxVoidCore-${uid}`;
  const goldStrokeId = `ordisTfxVoidGold-${uid}`;
  const iceRimId = `ordisTfxVoidIce-${uid}`;
  const seamGradId = `ordisTfxVoidSeam-${uid}`;

  const isOut = direction === 'out';

  return (
    <m.svg
      className="ordisTfxVoidSlitSvg"
      viewBox="0 0 120 140"
      fill="none"
      initial={
        isOut
          ? { opacity: 0, scaleX: 0.05, scaleY: 0 }
          : { opacity: 0, scaleX: 0.04, scaleY: 0.14 }
      }
      animate={
        isOut
          ? {
              opacity: [0, 0.96, 1, 0.96, 0.86, 0],
              scaleY: [0, 1, 1.03, 1, 0.94, 0.68],
              scaleX: [0.05, 0.26, 1, 0.94, 0.02, 0],
            }
          : {
              opacity: [0, 1, 0.96, 0.84, 0],
              scaleY: [0.14, 1.02, 1, 0.94, 0.64],
              scaleX: [0.04, 1.06, 0.9, 0.02, 0],
            }
      }
      transition={
        isOut
          ? {
              duration: 0.6,
              times: [0, 0.14, 0.34, 0.68, 0.88, 1],
              ease: MOTION_EASE.outQuart,
            }
          : {
              delay: 0.01,
              duration: 0.66,
              times: [0, 0.22, 0.58, 0.86, 1],
              ease: MOTION_EASE.outExpo,
            }
      }
    >
      <defs>
        <radialGradient id={coreGradId} cx="50%" cy="50%" r="54%">
          <stop offset="0%" stopColor="#03060e" stopOpacity="0.98" />
          <stop offset="62%" stopColor="#03060e" stopOpacity="0.94" />
          <stop offset="86%" stopColor="#0b1526" stopOpacity="0.88" />
          <stop offset="100%" stopColor="#86e8ff" stopOpacity="0.24" />
        </radialGradient>
        <linearGradient id={goldStrokeId} x1="60" y1="4" x2="60" y2="136" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f8fdff" stopOpacity="0.95" />
          <stop offset="18%" stopColor="#ebd197" stopOpacity="0.96" />
          <stop offset="50%" stopColor="#ebd197" stopOpacity="0.88" />
          <stop offset="82%" stopColor="#ebd197" stopOpacity="0.96" />
          <stop offset="100%" stopColor="#f8fdff" stopOpacity="0.95" />
        </linearGradient>
        <linearGradient id={iceRimId} x1="60" y1="8" x2="60" y2="132" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f8fdff" stopOpacity="0.72" />
          <stop offset="28%" stopColor="#86e8ff" stopOpacity="0.68" />
          <stop offset="50%" stopColor="#86e8ff" stopOpacity="0.52" />
          <stop offset="72%" stopColor="#86e8ff" stopOpacity="0.68" />
          <stop offset="100%" stopColor="#f8fdff" stopOpacity="0.72" />
        </linearGradient>
        <linearGradient id={seamGradId} x1="60" y1="2" x2="60" y2="138" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f8fdff" stopOpacity="0" />
          <stop offset="20%" stopColor="#ebd197" stopOpacity="0.6" />
          <stop offset="50%" stopColor="#f8fdff" stopOpacity="0.95" />
          <stop offset="80%" stopColor="#ebd197" stopOpacity="0.6" />
          <stop offset="100%" stopColor="#f8fdff" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Outer pale Orokin gold vertical reality tear contour */}
      <path
        d="M 60 4 C 65 28, 82 52, 85 70 C 82 88, 65 112, 60 136 C 55 112, 38 88, 35 70 C 38 52, 55 28, 60 4 Z"
        stroke={`url(#${goldStrokeId})`}
        strokeWidth="1.1"
        strokeLinejoin="miter"
      />

      {/* Subtle cold ice-blue intermediate rim */}
      <path
        d="M 60 8 C 64.2 30, 79 53, 81.5 70 C 79 87, 64.2 110, 60 132 C 55.8 110, 41 87, 38.5 70 C 41 53, 55.8 30, 60 8 Z"
        stroke={`url(#${iceRimId})`}
        strokeWidth="1.2"
        strokeOpacity="0.76"
      />

      {/* Deep Void obsidian core with razor-bright alabaster white inner edge */}
      <path
        d="M 60 11 C 63.4 32, 76.4 54, 78.2 70 C 76.4 86, 63.4 108, 60 129 C 56.6 108, 43.6 86, 41.8 70 C 43.6 54, 56.6 32, 60 11 Z"
        fill={`url(#${coreGradId})`}
        stroke="#f8fdff"
        strokeWidth="1.15"
        strokeOpacity="0.94"
      />

      {/* Precision polar hairline tips */}
      <line x1="60" y1="1" x2="60" y2="11" stroke={`url(#${seamGradId})`} strokeWidth="0.9" />
      <line x1="60" y1="129" x2="60" y2="139" stroke={`url(#${seamGradId})`} strokeWidth="0.9" />
    </m.svg>
  );
}

function VoidPortalOutFx(): ReactNode {
  return (
    <>
      {/* Soft obsidian-ice radial Void halo behind Ordis (0–590ms) */}
      <m.span
        className="ordisTfxVoidHalo"
        initial={{ opacity: 0, scaleX: 0.2, scaleY: 0.15 }}
        animate={{
          opacity: [0, 0.82, 0.74, 0],
          scaleX: [0.2, 1.04, 0.9, 0.12],
          scaleY: [0.15, 1, 0.96, 0.5],
        }}
        transition={{
          duration: 0.59,
          times: [0, 0.3, 0.72, 1],
          ease: MOTION_EASE.outQuart,
        }}
      />

      {/* Vertical Void reality slit opening behind Ordis then snapping shut (0–600ms) */}
      <VoidRiftSlitSvg direction="out" />

      {/* 1px horizontal anamorphic lens flare slicing across the tear center (50–560ms) */}
      <m.span
        className="ordisTfxAnamorphicFlare"
        initial={{ opacity: 0, scaleX: 0 }}
        animate={{
          opacity: [0, 0.96, 0.34, 0.92, 0],
          scaleX: [0, 1.9, 0.74, 1.5, 0],
        }}
        transition={{
          delay: 0.05,
          duration: 0.51,
          times: [0, 0.22, 0.56, 0.82, 1],
          ease: MOTION_EASE.outExpo,
        }}
      />

      {/* Vanishing vertical hair of alabaster white light as slit seals shut (440–620ms) */}
      <m.span
        className="ordisTfxVoidSealHair"
        initial={{ opacity: 0, scaleY: 1, scaleX: 1.4 }}
        animate={{
          opacity: [0, 0.96, 0],
          scaleY: [1, 0.94, 0.32],
          scaleX: [1.4, 0.8, 0.2],
        }}
        transition={{
          delay: 0.44,
          duration: 0.18,
          times: [0, 0.32, 1],
          ease: MOTION_EASE.outExpo,
        }}
      />

      {/* 4 delicate white-gold Void dust sparks drifting cleanly into the slit (40–520ms) */}
      {VOID_DUST_SPARKS.map((spark) => (
        <m.span
          key={spark.id}
          className={`ordisTfxVoidSpark is-${spark.size}`}
          initial={{
            opacity: 0,
            x: spark.outerX,
            y: spark.outerY,
            scale: 0.5,
            rotate: 45,
          }}
          animate={{
            opacity: [0, 0.94, 0.76, 0],
            x: [spark.outerX, spark.midX, Math.round(spark.midX * 0.35), 0],
            y: [spark.outerY, spark.midY, Math.round((spark.midY + spark.slitY) / 2), spark.slitY],
            scale: [0.5, 1.05, 0.72, 0.18],
            rotate: 45,
          }}
          transition={{
            delay: spark.delayOut,
            duration: 0.42,
            times: [0, 0.26, 0.68, 1],
            ease: MOTION_EASE.outQuart,
          }}
        />
      ))}
    </>
  );
}

function VoidPortalInFx(): ReactNode {
  return (
    <>
      {/* Soft obsidian-ice radial Void halo behind Ordis (0–650ms) */}
      <m.span
        className="ordisTfxVoidHalo"
        initial={{ opacity: 0, scaleX: 0.16, scaleY: 0.2 }}
        animate={{
          opacity: [0, 0.86, 0.64, 0],
          scaleX: [0.16, 1.1, 0.92, 0.1],
          scaleY: [0.2, 1.02, 0.96, 0.52],
        }}
        transition={{
          duration: 0.65,
          times: [0, 0.24, 0.66, 1],
          ease: MOTION_EASE.outExpo,
        }}
      />

      {/* Vertical Void reality slit slashing open and sealing after emergence (10–670ms) */}
      <VoidRiftSlitSvg direction="in" />

      {/* Sharp opening 1px anamorphic cross-glint (horizontal flare + vertical needle) */}
      <m.span
        className="ordisTfxAnamorphicFlare"
        initial={{ opacity: 0, scaleX: 0 }}
        animate={{
          opacity: [0, 1, 0.54, 0],
          scaleX: [0, 1.9, 0.86, 0],
        }}
        transition={{
          duration: 0.44,
          times: [0, 0.2, 0.58, 1],
          ease: MOTION_EASE.outExpo,
        }}
      />
      <m.span
        className="ordisTfxVoidCrossNeedle"
        initial={{ opacity: 0, scaleY: 0 }}
        animate={{
          opacity: [0, 0.94, 0],
          scaleY: [0, 1.12, 0.2],
        }}
        transition={{
          duration: 0.28,
          times: [0, 0.26, 1],
          ease: MOTION_EASE.outExpo,
        }}
      />

      {/* Graceful sealing vertical hair of white light (480–680ms) */}
      <m.span
        className="ordisTfxVoidSealHair"
        initial={{ opacity: 0, scaleY: 0.96, scaleX: 1.2 }}
        animate={{
          opacity: [0, 0.88, 0],
          scaleY: [0.96, 0.88, 0.28],
          scaleX: [1.2, 0.7, 0.15],
        }}
        transition={{
          delay: 0.48,
          duration: 0.2,
          times: [0, 0.34, 1],
          ease: MOTION_EASE.outExpo,
        }}
      />

      {/* 4 delicate white-gold Void dust sparks drifting out of the slit (70–620ms) */}
      {VOID_DUST_SPARKS.map((spark) => (
        <m.span
          key={spark.id}
          className={`ordisTfxVoidSpark is-${spark.size}`}
          initial={{
            opacity: 0,
            x: 0,
            y: spark.slitY,
            scale: 0.25,
            rotate: 45,
          }}
          animate={{
            opacity: [0, 0.96, 0.72, 0],
            x: [0, Math.round(spark.midX * 0.45), spark.midX, spark.outerX],
            y: [spark.slitY, Math.round((spark.slitY + spark.midY) / 2), spark.midY, spark.outerY],
            scale: [0.25, 1.08, 0.76, 0.2],
            rotate: 45,
          }}
          transition={{
            delay: spark.delayIn,
            duration: 0.49,
            times: [0, 0.24, 0.68, 1],
            ease: MOTION_EASE.outExpo,
          }}
        />
      ))}
    </>
  );
}

function ScanCompleteFx(): ReactNode {
  const uid = sanitizeSvgId(useId());
  const starGradId = `ordisTfxStarGrad-${uid}`;

  return (
    <>
      {/* Outer pale-gold 1px hairline 45°-rotated Orokin diamond wireframe (0–1480ms) */}
      <m.svg
        className="ordisTfxScanDiamondOuter"
        viewBox="0 0 120 120"
        fill="none"
        initial={{ opacity: 0, scale: 0.78, rotate: -18 }}
        animate={{
          opacity: [0, 0.88, 0.8, 0.98, 0],
          scale: [0.78, 1, 0.985, 1.03, 1.08],
          rotate: [-18, 0, 0, 0, 4],
        }}
        transition={{
          duration: 1.48,
          times: [0, 0.24, 0.63, 0.68, 1],
          ease: MOTION_EASE.outQuart,
        }}
      >
        <path
          d="M 60 10 L 110 60 L 60 110 L 10 60 Z"
          stroke="#ebd197"
          strokeWidth="1"
          strokeLinejoin="miter"
        />
        {/* Delicate Orokin cardinal needle ticks */}
        <line x1="60" y1="4" x2="60" y2="10" stroke="#ebd197" strokeWidth="0.9" strokeOpacity="0.82" />
        <line x1="60" y1="110" x2="60" y2="116" stroke="#ebd197" strokeWidth="0.9" strokeOpacity="0.82" />
        <line x1="4" y1="60" x2="10" y2="60" stroke="#ebd197" strokeWidth="0.9" strokeOpacity="0.82" />
        <line x1="110" y1="60" x2="116" y2="60" stroke="#ebd197" strokeWidth="0.9" strokeOpacity="0.82" />
        <path d="M 60 8.5 L 61.5 10 L 60 11.5 L 58.5 10 Z" fill="#f8fdff" />
        <path d="M 60 108.5 L 61.5 110 L 60 111.5 L 58.5 110 Z" fill="#f8fdff" />
      </m.svg>

      {/* Inner ice-cyan 1px hairline 45°-rotated Orokin diamond wireframe counter-rotating into lock (30–1460ms) */}
      <m.svg
        className="ordisTfxScanDiamondInner"
        viewBox="0 0 120 120"
        fill="none"
        initial={{ opacity: 0, scale: 0.84, rotate: 22 }}
        animate={{
          opacity: [0, 0.86, 0.76, 0.94, 0],
          scale: [0.84, 1, 0.985, 1.02, 0.94],
          rotate: [22, 0, 0, 0, -4],
        }}
        transition={{
          delay: 0.03,
          duration: 1.43,
          times: [0, 0.24, 0.63, 0.69, 1],
          ease: MOTION_EASE.outQuart,
        }}
      >
        <path
          d="M 60 15 L 105 60 L 60 105 L 15 60 Z"
          stroke="#8ef4ff"
          strokeWidth="1"
          strokeLinejoin="miter"
        />
        <path
          d="M 60 22 L 98 60 L 60 98 L 22 60 Z"
          stroke="#f8fdff"
          strokeWidth="0.6"
          strokeOpacity="0.3"
        />
      </m.svg>

      {/* Single translucent diagonal volumetric light plane sweeping once across Ordis (140–960ms) */}
      <div className="ordisTfxScanPlaneAperture">
        <m.span
          className="ordisTfxScanVolumetricPlane"
          initial={{ opacity: 0, y: -44 }}
          animate={{
            opacity: [0, 0.88, 0.78, 0],
            y: [-44, -8, 22, 46],
          }}
          transition={{
            delay: 0.14,
            duration: 0.82,
            times: [0, 0.2, 0.76, 1],
            ease: 'easeInOut',
          }}
        />
      </div>

      {/* Delicate 4-point white-gold specular star glint flashing crisply at ~980ms lock-on (960–1480ms) */}
      <m.svg
        className="ordisTfxScanLockGlint"
        viewBox="0 0 36 36"
        fill="none"
        initial={{ opacity: 0, x: 0, y: -46, scale: 0.25, rotate: -14 }}
        animate={{
          opacity: [0, 1, 0.82, 0],
          x: 0,
          y: -46,
          scale: [0.25, 1.18, 0.92, 0.28],
          rotate: [-14, 0, 0, 12],
        }}
        transition={{
          delay: 0.96,
          duration: 0.52,
          times: [0, 0.18, 0.52, 1],
          ease: MOTION_EASE.outExpo,
        }}
      >
        <defs>
          <radialGradient id={starGradId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#f8fdff" stopOpacity="1" />
            <stop offset="48%" stopColor="#ebd197" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#ebd197" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path
          d="M 18 1 L 19.6 16.4 L 35 18 L 19.6 19.6 L 18 35 L 16.4 19.6 L 1 18 L 16.4 16.4 Z"
          fill={`url(#${starGradId})`}
        />
        <circle cx="18" cy="18" r="1.4" fill="#f8fdff" />
      </m.svg>
    </>
  );
}

function AlertPulseFx(): ReactNode {
  return (
    <>
      {/* ONE ultra-fine 1px hairline 45° diamond signal wave expanding gently twice (0–1680ms) */}
      <m.svg
        className="ordisTfxAlertDiamondWave"
        viewBox="0 0 120 120"
        fill="none"
        initial={{ opacity: 0, scale: 0.78 }}
        animate={{
          opacity: [0, 0.78, 0.36, 0],
          scale: [0.78, 1.18, 1.38, 1.48],
        }}
        transition={{
          duration: 0.82,
          repeat: 1,
          repeatDelay: 0.04,
          times: [0, 0.22, 0.64, 1],
          ease: MOTION_EASE.outExpo,
        }}
      >
        <path
          d="M 60 12 L 108 60 L 60 108 L 12 60 Z"
          stroke="var(--tfx-accent)"
          strokeWidth="1"
          strokeLinejoin="miter"
        />
        <path d="M 60 10.6 L 61.4 12 L 60 13.4 L 58.6 12 Z" fill="#f8fdff" fillOpacity="0.82" />
        <path d="M 60 106.6 L 61.4 108 L 60 109.4 L 58.6 108 Z" fill="#f8fdff" fillOpacity="0.82" />
      </m.svg>

      {/* Crisp 1px horizontal holographic transmission streak flashing lightly across center */}
      <m.span
        className="ordisTfxAlertStreak"
        initial={{ opacity: 0, scaleX: 0.2 }}
        animate={{
          opacity: [0, 0.76, 0.24, 0],
          scaleX: [0.2, 1.3, 0.9, 0.1],
        }}
        transition={{
          delay: 0.02,
          duration: 0.56,
          repeat: 1,
          repeatDelay: 0.3,
          times: [0, 0.24, 0.62, 1],
          ease: MOTION_EASE.outExpo,
        }}
      />

      {/* Tiny refined Orokin diamond signal pip above Ordis (40–1660ms) */}
      <m.svg
        className="ordisTfxAlertPip"
        viewBox="0 0 16 16"
        fill="none"
        initial={{ opacity: 0, y: -38, scale: 0.55 }}
        animate={{
          opacity: [0, 0.92, 0.68, 0.94, 0.72, 0],
          y: [-38, -44, -44, -46, -44, -41],
          scale: [0.55, 1.06, 0.96, 1.08, 0.96, 0.62],
        }}
        transition={{
          delay: 0.04,
          duration: 1.62,
          times: [0, 0.14, 0.38, 0.54, 0.84, 1],
          ease: MOTION_EASE.outQuart,
        }}
      >
        <path
          d="M 8 1.5 L 14.5 8 L 8 14.5 L 1.5 8 Z"
          stroke="var(--tfx-accent)"
          strokeWidth="1"
        />
        <path d="M 8 5.2 L 10.8 8 L 8 10.8 L 5.2 8 Z" fill="#f8fdff" />
      </m.svg>
    </>
  );
}

export function OrdisTelemetryFx({
  mode,
  accent = 'default',
  reduced,
  nonce = 0,
}: {
  mode: OrdisTelemetryFxMode | null;
  accent?: OrdisAlertAccent;
  reduced: boolean;
  nonce?: number;
}): ReactNode {
  if (reduced || mode === null) {
    return null;
  }

  const toneClass = mode === 'alert_pulse' ? ` ${resolveAlertTone(accent)}` : '';

  return (
    <div
      key={`${mode}-${accent}-${nonce}`}
      className={`ordisTelemetryFxLayer is-mode-${mode}${toneClass}`}
      data-mode={mode}
      data-accent={accent}
      aria-hidden="true"
    >
      <div className="ordisTelemetryFxOrigin">
        {mode === 'scan_complete' && <ScanCompleteFx />}
        {mode === 'void_portal_out' && <VoidPortalOutFx />}
        {mode === 'void_portal_in' && <VoidPortalInFx />}
        {mode === 'alert_pulse' && <AlertPulseFx />}
      </div>
    </div>
  );
}
