import { m } from 'motion/react';
import { useId, type CSSProperties } from 'react';
import { DEFAULT_ORDIS_APPEARANCE, type OrdisAppearance, type OrdisMood } from './ordisModel';
import type { OrdisReactionKind } from './ordisReactionModel';

export type OrdisAvatarLook = {
  dx: number;
  dy: number;
  tiltDeg: number;
};

export type OrdisAvatarProps = {
  size?: number;
  mood: OrdisMood;
  appearance?: OrdisAppearance;
  reactionKind?: OrdisReactionKind | null;
  look?: OrdisAvatarLook;
  blinking?: boolean;
  reduced?: boolean;
  className?: string;
};

const ZERO_LOOK: OrdisAvatarLook = { dx: 0, dy: 0, tiltDeg: 0 };

type CubePalette = {
  halo: string;
  haloOpacity: number;
  topStart: string;
  topMid: string;
  topEnd: string;
  leftStart: string;
  leftEnd: string;
  rightStart: string;
  rightEnd: string;
  edge: string;
  wire: string;
  coreInner: string;
  coreMid: string;
  coreOuter: string;
  crackGlow: string;
  waveInner: string;
  waveOuter: string;
  cubeOpacity: number;
};

function resolveCubePalette(mood: OrdisMood): CubePalette {
  switch (mood) {
    case 'glitch':
      return {
        halo: '#ff3355',
        haloOpacity: 0.36,
        topStart: '#ffd6de',
        topMid: '#58d6ff',
        topEnd: '#1484c4',
        leftStart: '#1878ba',
        leftEnd: '#0b2d4d',
        rightStart: '#2ca9e6',
        rightEnd: '#1a2c54',
        edge: '#ffe8ee',
        wire: '#ff6b85',
        coreInner: '#fff1f4',
        coreMid: '#ff3355',
        coreOuter: '#b80f35',
        crackGlow: '#ff3355',
        waveInner: '#ff3355',
        waveOuter: '#22d3ee',
        cubeOpacity: 1,
      };
    case 'ready':
      return {
        halo: '#38d9ff',
        haloOpacity: 0.32,
        topStart: '#dcfaff',
        topMid: '#64ddff',
        topEnd: '#1ca6e3',
        leftStart: '#168fd6',
        leftEnd: '#094d7e',
        rightStart: '#28c0f4',
        rightEnd: '#0e669c',
        edge: '#eefcff',
        wire: '#b4f6ff',
        coreInner: '#ffffff',
        coreMid: '#8ef0ff',
        coreOuter: '#00c6ff',
        crackGlow: '#a6f6ff',
        waveInner: '#4ce0ff',
        waveOuter: '#e6c27a',
        cubeOpacity: 1,
      };
    case 'thinking':
      return {
        halo: '#46dcff',
        haloOpacity: 0.36,
        topStart: '#e4fcff',
        topMid: '#6ee0ff',
        topEnd: '#1eaef0',
        leftStart: '#1a95de',
        leftEnd: '#0a5287',
        rightStart: '#2ec6f8',
        rightEnd: '#0e6ea8',
        edge: '#f0fdff',
        wire: '#c2f8ff',
        coreInner: '#ffffff',
        coreMid: '#96f2ff',
        coreOuter: '#00ccff',
        crackGlow: '#c6f8ff',
        waveInner: '#5ce4ff',
        waveOuter: '#22b8ef',
        cubeOpacity: 1,
      };
    case 'happy':
      return {
        halo: '#5ee6ff',
        haloOpacity: 0.36,
        topStart: '#e8fdff',
        topMid: '#70e2ff',
        topEnd: '#20aee8',
        leftStart: '#1b94db',
        leftEnd: '#0a5182',
        rightStart: '#2ec4f6',
        rightEnd: '#106da3',
        edge: '#ffffff',
        wire: '#ccf9ff',
        coreInner: '#ffffff',
        coreMid: '#9ff4ff',
        coreOuter: '#14ccff',
        crackGlow: '#dcfbff',
        waveInner: '#7ceeff',
        waveOuter: '#f2d594',
        cubeOpacity: 1,
      };
    case 'curious':
      return {
        halo: '#44dcff',
        haloOpacity: 0.34,
        topStart: '#dffbff',
        topMid: '#62dcff',
        topEnd: '#1da8e6',
        leftStart: '#168fd6',
        leftEnd: '#094d7e',
        rightStart: '#28c0f4',
        rightEnd: '#0e669c',
        edge: '#f2feff',
        wire: '#baf7ff',
        coreInner: '#ffffff',
        coreMid: '#8ef0ff',
        coreOuter: '#00c8ff',
        crackGlow: '#b8f7ff',
        waveInner: '#5ce4ff',
        waveOuter: '#22b8ef',
        cubeOpacity: 1,
      };
    case 'docked':
      return {
        halo: '#22b8ef',
        haloOpacity: 0.18,
        topStart: '#a8e6f7',
        topMid: '#43b3db',
        topEnd: '#167db0',
        leftStart: '#116ea6',
        leftEnd: '#07385c',
        rightStart: '#1c93c4',
        rightEnd: '#0a4c75',
        edge: '#bceeff',
        wire: '#7cd8f0',
        coreInner: '#e0faff',
        coreMid: '#58d4f5',
        coreOuter: '#0a8dc2',
        crackGlow: '#78e2ff',
        waveInner: '#38bdf8',
        waveOuter: '#1d94c8',
        cubeOpacity: 0.84,
      };
    case 'idle':
    default:
      return {
        halo: '#38d9ff',
        haloOpacity: 0.28,
        topStart: '#c8f4ff',
        topMid: '#56d4ff',
        topEnd: '#1ba3e0',
        leftStart: '#1488cc',
        leftEnd: '#094b7a',
        rightStart: '#22b8ef',
        rightEnd: '#0d6296',
        edge: '#e0faff',
        wire: '#a5f3fc',
        coreInner: '#ffffff',
        coreMid: '#7ee8ff',
        coreOuter: '#00c8ff',
        crackGlow: '#9ef3ff',
        waveInner: '#48ddff',
        waveOuter: '#1da8e6',
        cubeOpacity: 1,
      };
  }
}

type SentinelEyeMode =
  | 'glitch'
  | 'docked'
  | 'kuva_spend'
  | 'plat_spend'
  | 'happy'
  | 'sparkle'
  | 'thinking'
  | 'attentive'
  | 'idle';

type SentinelPalette = {
  halo: string;
  haloOpacity: number;
  accent: string;
  accentHot: string;
  visorRim: string;
  thrusterTop: string;
  thrusterMid: string;
  bodyOpacity: number;
};

function resolveSentinelEyeMode(
  mood: OrdisMood,
  reactionKind: OrdisReactionKind | null,
): SentinelEyeMode {
  if (mood === 'glitch') return 'glitch';
  if (mood === 'docked' && !reactionKind) return 'docked';
  if (reactionKind === 'kuva_spend') return 'kuva_spend';
  if (reactionKind === 'plat_spend') return 'plat_spend';
  if (reactionKind === 'plat_gain' || mood === 'happy') return 'happy';
  if (
    reactionKind === 'aya_exchange' ||
    reactionKind === 'endo_spend' ||
    reactionKind === 'ducat_spend'
  ) {
    return 'sparkle';
  }
  if (mood === 'thinking') return 'thinking';
  if (mood === 'curious' || mood === 'ready') return 'attentive';
  return 'idle';
}

function resolveSentinelPalette(
  mood: OrdisMood,
  eyeMode: SentinelEyeMode,
): SentinelPalette {
  if (eyeMode === 'glitch' || eyeMode === 'kuva_spend') {
    return {
      halo: '#ff3355',
      haloOpacity: 0.34,
      accent: '#ff3b5c',
      accentHot: '#ffe8ee',
      visorRim: '#ff5270',
      thrusterTop: '#ff6b85',
      thrusterMid: '#38d9ff',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'plat_spend') {
    return {
      halo: '#f59e0b',
      haloOpacity: 0.28,
      accent: '#fbbf24',
      accentHot: '#fef3c7',
      visorRim: '#f59e0b',
      thrusterTop: '#7ceeff',
      thrusterMid: '#38bdf8',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'happy') {
    return {
      halo: '#5ce6ff',
      haloOpacity: 0.34,
      accent: '#78f0ff',
      accentHot: '#fffdf2',
      visorRim: '#8bf2ff',
      thrusterTop: '#aef7ff',
      thrusterMid: '#38d9ff',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'sparkle') {
    return {
      halo: '#e6c27a',
      haloOpacity: 0.32,
      accent: '#8ef2ff',
      accentHot: '#fff7d6',
      visorRim: '#e6c27a',
      thrusterTop: '#9ff4ff',
      thrusterMid: '#38d9ff',
      bodyOpacity: 1,
    };
  }
  if (mood === 'ready') {
    return {
      halo: '#44dcff',
      haloOpacity: 0.32,
      accent: '#68ecff',
      accentHot: '#ffffff',
      visorRim: '#e6c27a',
      thrusterTop: '#9ef4ff',
      thrusterMid: '#26c6f5',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'docked') {
    return {
      halo: '#22b8ef',
      haloOpacity: 0.16,
      accent: '#67c8e6',
      accentHot: '#cceeff',
      visorRim: '#3ca9cc',
      thrusterTop: '#56c6e8',
      thrusterMid: '#1888ba',
      bodyOpacity: 0.88,
    };
  }
  return {
    halo: '#38d9ff',
    haloOpacity: mood === 'thinking' || mood === 'curious' ? 0.34 : 0.26,
    accent: '#5ce8ff',
    accentHot: '#ffffff',
    visorRim: '#58defc',
    thrusterTop: '#a6f6ff',
    thrusterMid: '#22c2f2',
    bodyOpacity: 1,
  };
}

function SentinelFin({
  side,
  uid,
  tipColor,
}: {
  side: 'left' | 'right';
  uid: string;
  tipColor: string;
}) {
  // Authored for the left side; the right fin is an exact mirror around x = 50.
  const mirror = side === 'right' ? 'matrix(-1 0 0 1 100 0)' : undefined;
  return (
    <g transform={mirror}>
      {/* Gunmetal root spar that seats the fin into the hull flank */}
      <path
        d="M33.2 58.6 L21.6 55.8 L20.4 60.4 L25.6 66.8 L33.4 68.4 Z"
        fill={`url(#${uid}-darkMetal)`}
        stroke="#0d1522"
        strokeWidth="0.6"
        strokeLinejoin="round"
      />
      {/* Ivory swept blade */}
      <path
        d="M32.6 58.2 L18.2 53.2 C16.6 56.6 17 61.4 19.8 64.8 L25.8 67.6 L32.8 66.6 Z"
        fill={`url(#${uid}-shellSide)`}
        stroke="#e7eef6"
        strokeOpacity="0.55"
        strokeWidth="0.6"
        strokeLinejoin="round"
      />
      {/* Brushed-gold leading edge */}
      <path
        d="M31.6 58.8 L19 54.6 L18.4 59"
        stroke={`url(#${uid}-gold)`}
        strokeWidth="0.95"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Emissive vent slot */}
      <path d="M21.2 58.4 L27.8 61.6" stroke={tipColor} strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M21.6 58.6 L27.4 61.4"
        stroke="#ffffff"
        strokeOpacity="0.8"
        strokeWidth="0.55"
        strokeLinecap="round"
      />
    </g>
  );
}

function SentinelEyes({
  eyeMode,
  uid,
  accent,
  accentHot,
}: {
  eyeMode: SentinelEyeMode;
  uid: string;
  accent: string;
  accentHot: string;
}) {
  switch (eyeMode) {
    case 'glitch':
      return (
        <g className="ordisSentinelEyePair is-eye-glitch">
          {/* Crimson optical glow bloom behind slanted angry eyes */}
          <ellipse cx="40.5" cy="40.8" rx="6.6" ry="5.6" fill={`url(#${uid}-eyeBloom)`} />
          <ellipse cx="59.5" cy="40.8" rx="6.6" ry="5.6" fill={`url(#${uid}-eyeBloom)`} />
          {/* Slanted crimson-red angry eyes (╲  ╱) */}
          <path
            d="M35.2 36.8 L45.4 42.4 L43.4 44.8 L34.6 39.8 Z"
            fill="#ff3355"
            stroke="#ff6b85"
            strokeWidth="0.6"
            strokeLinejoin="round"
          />
          <path
            d="M36.4 38.1 L44.1 42.4"
            stroke="#fff1f4"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <path
            d="M64.8 36.8 L54.6 42.4 L56.6 44.8 L65.4 39.8 Z"
            fill="#ff3355"
            stroke="#ff6b85"
            strokeWidth="0.6"
            strokeLinejoin="round"
          />
          <path
            d="M63.6 38.1 L55.9 42.4"
            stroke="#fff1f4"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </g>
      );

    case 'docked':
      return (
        <g className="ordisSentinelEyePair is-eye-docked">
          {/* Peaceful sleeping closed curves (︶  ︶) */}
          <path
            d="M35.4 40.6 Q40.5 45.2 45.6 40.6"
            stroke={accent}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeOpacity="0.88"
          />
          <path
            d="M54.4 40.6 Q59.5 45.2 64.6 40.6"
            stroke={accent}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeOpacity="0.88"
          />
        </g>
      );

    case 'kuva_spend':
      return (
        <g className="ordisSentinelEyePair is-eye-kuva">
          <ellipse cx="40.5" cy="40.8" rx="6.8" ry="5.8" fill={`url(#${uid}-eyeBloom)`} />
          <ellipse cx="59.5" cy="40.8" rx="6.8" ry="5.8" fill={`url(#${uid}-eyeBloom)`} />
          {/* Intense crimson wincing > < eyes */}
          <path
            d="M35.4 36.4 L44.4 40.8 L35.4 45.2"
            stroke="#ff3b5c"
            strokeWidth="3.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M36.2 37.1 L43.4 40.8 L36.2 44.5"
            stroke="#ffe4ea"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M64.6 36.4 L55.6 40.8 L64.6 45.2"
            stroke="#ff3b5c"
            strokeWidth="3.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M63.8 37.1 L56.6 40.8 L63.8 44.5"
            stroke="#ffe4ea"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );

    case 'plat_spend':
      return (
        <g className="ordisSentinelEyePair is-eye-wince">
          <ellipse cx="40.5" cy="40.8" rx="6.2" ry="5.4" fill={`url(#${uid}-eyeBloom)`} />
          <ellipse cx="59.5" cy="40.8" rx="6.2" ry="5.4" fill={`url(#${uid}-eyeBloom)`} />
          {/* Expressive worried amber-gold > < eyes */}
          <path
            d="M36 37 L44.2 40.8 L36 44.6"
            stroke="#fbbf24"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M36.6 37.6 L43.3 40.8 L36.6 44"
            stroke="#fffbeb"
            strokeWidth="1.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M64 37 L55.8 40.8 L64 44.6"
            stroke="#fbbf24"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M63.4 37.6 L56.7 40.8 L63.4 44"
            stroke="#fffbeb"
            strokeWidth="1.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );

    case 'happy':
      return (
        <g className="ordisSentinelEyePair is-eye-happy">
          <ellipse cx="40.5" cy="40.5" rx="6.8" ry="5.8" fill={`url(#${uid}-eyeBloom)`} />
          <ellipse cx="59.5" cy="40.5" rx="6.8" ry="5.8" fill={`url(#${uid}-eyeBloom)`} />
          {/* Joyful glowing upward ^ ^ crescent eyes */}
          <path
            d="M35.2 43.2 Q40.5 35.4 45.8 43.2"
            stroke={accent}
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <path
            d="M36.1 42.6 Q40.5 36.4 44.9 42.6"
            stroke={accentHot}
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <path
            d="M54.2 43.2 Q59.5 35.4 64.8 43.2"
            stroke={accent}
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <path
            d="M55.1 42.6 Q59.5 36.4 63.9 42.6"
            stroke={accentHot}
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          {/* Subtle golden sparkle glints */}
          <path
            className="ordisSentinelSparkle"
            d="M33.2 35.5 L34 33.4 L34.8 35.5 L36.9 36.3 L34.8 37.1 L34 39.2 L33.2 37.1 L31.1 36.3 Z"
            fill="#f5de9e"
            fillOpacity="0.92"
          />
          <path
            className="ordisSentinelSparkle"
            d="M65.2 35.5 L66 33.4 L66.8 35.5 L68.9 36.3 L66.8 37.1 L66 39.2 L65.2 37.1 L63.1 36.3 Z"
            fill="#f5de9e"
            fillOpacity="0.92"
          />
        </g>
      );

    case 'sparkle':
      return (
        <g className="ordisSentinelEyePair is-eye-sparkle">
          <ellipse cx="40.5" cy="40.6" rx="7" ry="6.2" fill={`url(#${uid}-eyeBloom)`} />
          <ellipse cx="59.5" cy="40.6" rx="7" ry="6.2" fill={`url(#${uid}-eyeBloom)`} />
          {/* Shimmering 4-point star-diamond cyan-gold optics */}
          <path
            d="M40.5 34.4 L42.3 38.8 L46.7 40.6 L42.3 42.4 L40.5 46.8 L38.7 42.4 L34.3 40.6 L38.7 38.8 Z"
            fill={accent}
            stroke="#f5de9e"
            strokeWidth="0.7"
            strokeLinejoin="round"
          />
          <circle cx="40.5" cy="40.6" r="2.1" fill={accentHot} />
          <path
            d="M59.5 34.4 L61.3 38.8 L65.7 40.6 L61.3 42.4 L59.5 46.8 L57.7 42.4 L53.3 40.6 L57.7 38.8 Z"
            fill={accent}
            stroke="#f5de9e"
            strokeWidth="0.7"
            strokeLinejoin="round"
          />
          <circle cx="59.5" cy="40.6" r="2.1" fill={accentHot} />
        </g>
      );

    case 'thinking':
      return (
        <g className="ordisSentinelEyePair is-eye-thinking">
          <ellipse cx="40.5" cy="40.6" rx="7.2" ry="4.4" fill={`url(#${uid}-eyeBloom)`} />
          <ellipse cx="59.5" cy="40.6" rx="7.2" ry="4.4" fill={`url(#${uid}-eyeBloom)`} />
          {/* Focused scanning horizontal optic bars */}
          <rect
            x="35"
            y="38.6"
            width="11"
            height="4"
            rx="2"
            fill={accent}
            stroke="#c4faff"
            strokeWidth="0.55"
          />
          <rect x="37.4" y="39.7" width="6.2" height="1.8" rx="0.9" fill={accentHot} />
          <rect
            x="54"
            y="38.6"
            width="11"
            height="4"
            rx="2"
            fill={accent}
            stroke="#c4faff"
            strokeWidth="0.55"
          />
          <rect x="56.4" y="39.7" width="6.2" height="1.8" rx="0.9" fill={accentHot} />
        </g>
      );

    case 'attentive':
      return (
        <g className="ordisSentinelEyePair is-eye-attentive">
          <ellipse cx="40.5" cy="40.6" rx="7.8" ry="7.4" fill={`url(#${uid}-eyeBloom)`} />
          <ellipse cx="59.5" cy="40.6" rx="7.8" ry="7.4" fill={`url(#${uid}-eyeBloom)`} />
          {/* Widened bright attentive owl optics */}
          <ellipse
            cx="40.5"
            cy="40.6"
            rx="4.7"
            ry="5.1"
            fill={accent}
            stroke="#dcfcff"
            strokeWidth="0.7"
          />
          <ellipse cx="40.5" cy="40.6" rx="2.6" ry="3.1" fill={accentHot} />
          <circle cx="39.1" cy="38.5" r="1" fill="#ffffff" />
          <ellipse
            cx="59.5"
            cy="40.6"
            rx="4.7"
            ry="5.1"
            fill={accent}
            stroke="#dcfcff"
            strokeWidth="0.7"
          />
          <ellipse cx="59.5" cy="40.6" rx="2.6" ry="3.1" fill={accentHot} />
          <circle cx="58.1" cy="38.5" r="1" fill="#ffffff" />
        </g>
      );

    case 'idle':
    default:
      return (
        <g className="ordisSentinelEyePair is-eye-idle">
          <ellipse cx="40.5" cy="40.6" rx="7.2" ry="6.6" fill={`url(#${uid}-eyeBloom)`} />
          <ellipse cx="59.5" cy="40.6" rx="7.2" ry="6.6" fill={`url(#${uid}-eyeBloom)`} />
          {/* Friendly luminous cyan owl almond-oval eyes */}
          <ellipse
            cx="40.5"
            cy="40.6"
            rx="4.2"
            ry="4.6"
            fill={accent}
            stroke="#cbf9ff"
            strokeWidth="0.6"
          />
          <ellipse cx="40.5" cy="40.6" rx="2.2" ry="2.6" fill={accentHot} />
          <circle cx="39.2" cy="38.8" r="0.9" fill="#ffffff" />
          <ellipse
            cx="59.5"
            cy="40.6"
            rx="4.2"
            ry="4.6"
            fill={accent}
            stroke="#cbf9ff"
            strokeWidth="0.6"
          />
          <ellipse cx="59.5" cy="40.6" rx="2.2" ry="2.6" fill={accentHot} />
          <circle cx="58.2" cy="38.8" r="0.9" fill="#ffffff" />
        </g>
      );
  }
}

type CrownPose = {
  animate: { x?: number | number[]; y: number | number[] };
  transition: {
    duration: number;
    repeat?: number;
    ease: 'linear' | 'easeInOut' | 'easeOut';
  };
  staticY: number;
};

/**
 * The floating crown is the expressive "head" of the rig. It hovers above the
 * hull on an antigravity gap; lifting it widens the gap and exposes more of the
 * luminous core sitting between the two shells (pure transform, GPU-composited).
 */
function resolveCrownPose(eyeMode: SentinelEyeMode): CrownPose {
  switch (eyeMode) {
    case 'glitch':
      return {
        animate: { x: [0, 1.1, -0.9, 0.6, 0], y: [-1.2, -2.6, -0.4, -2, -1.2] },
        transition: { duration: 0.26, repeat: Infinity, ease: 'linear' },
        staticY: -1.2,
      };
    case 'docked':
      return {
        animate: { x: 0, y: 1.7 },
        transition: { duration: 0.42, ease: 'easeOut' },
        staticY: 1.7,
      };
    case 'plat_spend':
    case 'kuva_spend':
      return {
        animate: { x: [0, -1.2, 1.1, -0.6, 0], y: [0.4, 1.3, 0.9, 1.2, 1] },
        transition: { duration: 0.46, ease: 'easeOut' },
        staticY: 1,
      };
    case 'happy':
      return {
        animate: { x: 0, y: [-3.4, -5.6, -3.4] },
        transition: { duration: 0.72, repeat: Infinity, ease: 'easeInOut' },
        staticY: -4.2,
      };
    case 'sparkle':
      return {
        animate: { x: 0, y: [-2.8, -4.4, -2.8] },
        transition: { duration: 0.95, repeat: Infinity, ease: 'easeInOut' },
        staticY: -3.4,
      };
    case 'thinking':
      return {
        animate: { x: 0, y: [-2.8, -3.9, -2.8] },
        transition: { duration: 1.45, repeat: Infinity, ease: 'easeInOut' },
        staticY: -3,
      };
    case 'attentive':
      return {
        animate: { x: 0, y: [-2, -2.9, -2] },
        transition: { duration: 1.9, repeat: Infinity, ease: 'easeInOut' },
        staticY: -2.2,
      };
    case 'idle':
    default:
      return {
        animate: { x: 0, y: [-0.4, -1.5, -0.4] },
        transition: { duration: 3.6, repeat: Infinity, ease: 'easeInOut' },
        staticY: -0.6,
      };
  }
}

function resolveCoreIntensity(eyeMode: SentinelEyeMode): number {
  switch (eyeMode) {
    case 'docked':
      return 0.34;
    case 'idle':
      return 0.72;
    case 'attentive':
      return 0.86;
    case 'plat_spend':
      return 0.82;
    default:
      return 1;
  }
}

const SENTINEL_VISOR_PATH =
  'M37.6 31.2 L62.4 31.2 C67.6 31.2 71.2 34.6 71.2 39.6 L71.2 41.6 C71.2 46.6 67.4 50 62.4 50 L56.2 50 L50 52.2 L43.8 50 L37.6 50 C32.6 50 28.8 46.6 28.8 41.6 L28.8 39.6 C28.8 34.6 32.4 31.2 37.6 31.2 Z';

function SentinelDroneSvg({
  uid,
  size,
  mood,
  reactionKind,
  look,
  blinking,
  reduced,
  className,
}: {
  uid: string;
  size: number;
  mood: OrdisMood;
  reactionKind: OrdisReactionKind | null;
  look: OrdisAvatarLook;
  blinking: boolean;
  reduced: boolean;
  className?: string;
}) {
  const eyeMode = resolveSentinelEyeMode(mood, reactionKind);
  const palette = resolveSentinelPalette(mood, eyeMode);
  const crownPose = resolveCrownPose(eyeMode);
  const coreIntensity = resolveCoreIntensity(eyeMode);
  const activeLook = reduced || eyeMode === 'docked' ? ZERO_LOOK : look;
  const canBlink =
    eyeMode === 'idle' ||
    eyeMode === 'attentive' ||
    eyeMode === 'thinking' ||
    eyeMode === 'sparkle';
  const activeBlink = blinking && !reduced && canBlink;
  const showVisorScan = eyeMode === 'thinking' && !reduced;
  const showGlitchTear = eyeMode === 'glitch' && !reduced;
  const showReadyHalo = mood === 'ready' && eyeMode !== 'glitch';

  // 2.5D depth: the crown (nearest plane) parallaxes further than the hull,
  // and the optics travel further still inside the visor glass.
  const tiltDeg = Number((activeLook.tiltDeg * 0.6).toFixed(2));
  const eyeDx = Number((activeLook.dx * 0.72).toFixed(2));
  const eyeDy = Number((activeLook.dy * 0.6).toFixed(2));
  const crownDx = Number((activeLook.dx * 0.26).toFixed(2));
  const crownDy = Number((activeLook.dy * 0.18).toFixed(2));
  const hullDx = Number((activeLook.dx * -0.1).toFixed(2));

  const tiltStyle: CSSProperties = tiltDeg !== 0 ? { transform: `rotate(${tiltDeg}deg)` } : {};
  const eyeTrackStyle: CSSProperties =
    eyeDx !== 0 || eyeDy !== 0 ? { transform: `translate3d(${eyeDx}px, ${eyeDy}px, 0)` } : {};
  const crownParallaxStyle: CSSProperties =
    crownDx !== 0 || crownDy !== 0
      ? { transform: `translate3d(${crownDx}px, ${crownDy}px, 0)` }
      : {};
  const hullParallaxStyle: CSSProperties =
    hullDx !== 0 ? { transform: `translate3d(${hullDx}px, 0, 0)` } : {};

  const finPose =
    eyeMode === 'docked'
      ? { left: 10, right: -10, y: 1.6 }
      : eyeMode === 'plat_spend' || eyeMode === 'kuva_spend'
        ? { left: 7, right: -7, y: 1.2 }
        : eyeMode === 'happy' || eyeMode === 'attentive' || eyeMode === 'sparkle'
          ? { left: -7, right: 7, y: -0.8 }
          : { left: 0, right: 0, y: 0 };

  const finAnimLeft =
    eyeMode === 'glitch'
      ? { rotate: [0, -9, 6, -7, 0], y: [0, -1.2, 0.8, -0.8, 0] }
      : eyeMode === 'happy'
        ? { rotate: [-4, -12, -3, -10, -4], y: [0, -1.8, -0.4, -1.6, 0] }
        : eyeMode === 'attentive' || eyeMode === 'sparkle'
          ? { rotate: [-6, -9, -6], y: [-0.8, -1.6, -0.8] }
          : eyeMode === 'thinking'
            ? { rotate: [-1.5, -5, -1, -1.5], y: [0, -0.9, 0, 0] }
            : eyeMode === 'idle'
              ? { rotate: [0, -3, 0], y: [0, -0.7, 0] }
              : { rotate: finPose.left, y: finPose.y };
  const finAnimRight =
    eyeMode === 'glitch'
      ? { rotate: [0, 9, -6, 7, 0], y: [0, -1.2, 0.8, -0.8, 0] }
      : eyeMode === 'happy'
        ? { rotate: [4, 12, 3, 10, 4], y: [0, -1.8, -0.4, -1.6, 0] }
        : eyeMode === 'attentive' || eyeMode === 'sparkle'
          ? { rotate: [6, 9, 6], y: [-0.8, -1.6, -0.8] }
          : eyeMode === 'thinking'
            ? { rotate: [1.5, 1, 5, 1.5], y: [0, 0, -0.9, 0] }
            : eyeMode === 'idle'
              ? { rotate: [0, 3, 0], y: [0, -0.7, 0] }
              : { rotate: finPose.right, y: finPose.y };
  const finTransition =
    eyeMode === 'glitch'
      ? { duration: 0.24, repeat: Infinity, ease: 'linear' as const }
      : eyeMode === 'docked' || eyeMode === 'plat_spend' || eyeMode === 'kuva_spend'
        ? { duration: 0.28, ease: 'easeOut' as const }
        : eyeMode === 'happy'
          ? { duration: 0.72, repeat: Infinity, ease: 'easeInOut' as const }
          : eyeMode === 'attentive' || eyeMode === 'sparkle'
            ? { duration: 1.9, repeat: Infinity, ease: 'easeInOut' as const }
            : eyeMode === 'thinking'
              ? { duration: 1.45, repeat: Infinity, ease: 'easeInOut' as const }
              : { duration: 3.6, repeat: Infinity, ease: 'easeInOut' as const };

  const classes = [
    'ordisAvatarSvg',
    'is-sentinel',
    `is-${mood}`,
    `is-eye-${eyeMode}`,
    reactionKind ? `is-reacting is-react-${reactionKind}` : '',
    activeBlink ? 'is-blinking' : '',
    reduced ? 'is-reduced' : 'is-expressive',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const crownContent = (
    <>
      {/* Underside lip: the dark rim that reads as the crown's hollow base */}
      <path
        d="M31.6 50.4 L68.4 50.4 C67.2 53 64.6 54.6 61 54.8 L39 54.8 C35.4 54.6 32.8 53 31.6 50.4 Z"
        fill={`url(#${uid}-darkMetal)`}
        stroke="#0b111c"
        strokeWidth="0.6"
      />
      {/* Ivory helmet shell */}
      <path
        d="M50 13.6 C63.4 13.6 73.4 20.8 74.4 32.6 C75 40.6 72.8 47.6 68.6 51.2 C62 52.6 38 52.6 31.4 51.2 C27.2 47.6 25 40.6 25.6 32.6 C26.6 20.8 36.6 13.6 50 13.6 Z"
        fill={`url(#${uid}-shellTop)`}
        stroke="#eef4fa"
        strokeOpacity="0.6"
        strokeWidth="0.7"
        strokeLinejoin="round"
      />
      {/* Lower ambient-occlusion falloff towards the base */}
      <path
        d="M26.4 40 C27.4 45.4 29 49 31.4 51.2 C38 52.6 62 52.6 68.6 51.2 C71 49 72.6 45.4 73.6 40 C66 45.2 34 45.2 26.4 40 Z"
        fill="#2a3a52"
        fillOpacity="0.28"
      />
      {/* Dome specular sheen */}
      <path
        d="M33.4 21.4 C40.4 16.4 56.6 15.6 66.4 21 C56.4 19.4 43 19.8 33.4 21.4 Z"
        fill="#ffffff"
        fillOpacity="0.55"
      />
      {/* Brushed-gold crest ridge */}
      <path
        d="M48.2 14.2 L51.8 14.2 L51.2 28.2 L50 29.8 L48.8 28.2 Z"
        fill={`url(#${uid}-gold)`}
        stroke="#fff2cc"
        strokeOpacity="0.45"
        strokeWidth="0.4"
        strokeLinejoin="round"
      />
      {/* Side sensor pods */}
      <rect x="23.4" y="32.4" width="4.2" height="12.6" rx="2.1" fill={`url(#${uid}-darkMetal)`} stroke="#3a4b64" strokeWidth="0.5" />
      <rect x="72.4" y="32.4" width="4.2" height="12.6" rx="2.1" fill={`url(#${uid}-darkMetal)`} stroke="#3a4b64" strokeWidth="0.5" />
      <rect className="ordisSentinelPodLight" x="24.85" y="35" width="1.3" height="7.4" rx="0.65" fill={palette.accent} fillOpacity="0.9" />
      <rect className="ordisSentinelPodLight" x="73.85" y="35" width="1.3" height="7.4" rx="0.65" fill={palette.accent} fillOpacity="0.9" />
      {/* Gold trim seam above the base lip */}
      <path
        d="M31.8 50.6 C38.6 52 61.4 52 68.2 50.6"
        stroke={`url(#${uid}-gold)`}
        strokeWidth="0.9"
        strokeLinecap="round"
      />

      {/* Recessed visor */}
      <g className="ordisSentinelVisor">
        <path
          d={SENTINEL_VISOR_PATH}
          fill={`url(#${uid}-visorBg)`}
          stroke="#22324a"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <g clipPath={`url(#${uid}-visorClip)`}>
          {/* Inner glass depth shadow */}
          <rect x="28" y="30.8" width="44" height="4.2" fill="#000000" fillOpacity="0.35" />
          {/* Optic bloom cast onto the glass */}
          <ellipse
            cx="50"
            cy="41"
            rx="19"
            ry="8"
            fill={`url(#${uid}-eyeBloom)`}
            opacity={eyeMode === 'docked' ? 0.25 : 0.5}
          />
          {showVisorScan && (
            <rect
              className="ordisVisorScanBand"
              x="26"
              y="30"
              width="18"
              height="24"
              fill={`url(#${uid}-visorScan)`}
            />
          )}
          <g className="ordisSentinelEyesTrack" style={eyeTrackStyle}>
            <g className="ordisSentinelEyesBlink">
              <SentinelEyes
                eyeMode={eyeMode}
                uid={uid}
                accent={palette.accent}
                accentHot={palette.accentHot}
              />
            </g>
          </g>
          {/* Glass reflections sit above the optics */}
          <path d="M29 34.6 L40.6 30.8 L47.4 30.8 L31.4 42.6 Z" fill="#e2f6ff" fillOpacity="0.09" />
          <path d="M55 30.8 L60.4 30.8 L45.4 52 L40.6 52 Z" fill="#c8f0ff" fillOpacity="0.05" />
          {showGlitchTear && (
            <g className="ordisGlitchTearLayer" aria-hidden="true">
              <rect className="ordisGlitchBarCyan" x="26" y="34" width="48" height="2" fill="#22d3ee" fillOpacity="0.82" />
              <rect className="ordisGlitchBarCrimson" x="26" y="41" width="48" height="2.6" fill="#ff3355" fillOpacity="0.88" />
              <rect className="ordisGlitchBarWhite" x="28" y="47" width="44" height="1.4" fill="#fff1f4" fillOpacity="0.8" />
            </g>
          )}
        </g>
        <path
          d={SENTINEL_VISOR_PATH}
          stroke={palette.visorRim}
          strokeOpacity="0.6"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
      </g>
    </>
  );

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={classes}
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={`${uid}-sHalo`} cx="50%" cy="54%" r="48%">
          <stop offset="0%" stopColor={palette.halo} stopOpacity={palette.haloOpacity} />
          <stop offset="56%" stopColor={palette.halo} stopOpacity={palette.haloOpacity * 0.34} />
          <stop offset="100%" stopColor={palette.halo} stopOpacity="0" />
        </radialGradient>
        {/* Ivory ceramic shell, key light from upper-left */}
        <linearGradient id={`${uid}-shellTop`} x1="22%" y1="6%" x2="80%" y2="94%">
          <stop offset="0%" stopColor="#fbfaf5" />
          <stop offset="42%" stopColor="#e3e2d8" />
          <stop offset="82%" stopColor="#a9aeb3" />
          <stop offset="100%" stopColor="#7d8791" />
        </linearGradient>
        <linearGradient id={`${uid}-shellSide`} x1="8%" y1="10%" x2="92%" y2="90%">
          <stop offset="0%" stopColor="#f6f5ee" />
          <stop offset="60%" stopColor="#c6c8c4" />
          <stop offset="100%" stopColor="#868f99" />
        </linearGradient>
        <linearGradient id={`${uid}-hullShell`} x1="30%" y1="0%" x2="70%" y2="100%">
          <stop offset="0%" stopColor="#f1f0e8" />
          <stop offset="50%" stopColor="#c4c6c1" />
          <stop offset="100%" stopColor="#7f8892" />
        </linearGradient>
        <linearGradient id={`${uid}-darkMetal`} x1="24%" y1="0%" x2="76%" y2="100%">
          <stop offset="0%" stopColor="#2b394f" />
          <stop offset="55%" stopColor="#172233" />
          <stop offset="100%" stopColor="#0d1421" />
        </linearGradient>
        <linearGradient id={`${uid}-gold`} x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stopColor="#f7e3ab" />
          <stop offset="52%" stopColor="#d7ab58" />
          <stop offset="100%" stopColor="#9d732b" />
        </linearGradient>
        <linearGradient id={`${uid}-visorBg`} x1="26%" y1="8%" x2="74%" y2="96%">
          <stop offset="0%" stopColor="#122136" />
          <stop offset="45%" stopColor="#08111f" />
          <stop offset="100%" stopColor="#040811" />
        </linearGradient>
        <radialGradient id={`${uid}-eyeBloom`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.accent} stopOpacity="0.62" />
          <stop offset="55%" stopColor={palette.accent} stopOpacity="0.22" />
          <stop offset="100%" stopColor={palette.accent} stopOpacity="0" />
        </radialGradient>
        {/* Core light that floods the antigravity gap between crown and hull */}
        <radialGradient id={`${uid}-coreBloom`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.accentHot} stopOpacity="0.95" />
          <stop offset="30%" stopColor={palette.accent} stopOpacity="0.8" />
          <stop offset="70%" stopColor={palette.accent} stopOpacity="0.22" />
          <stop offset="100%" stopColor={palette.accent} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-plumeOuter`} x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor={palette.thrusterTop} stopOpacity="0.7" />
          <stop offset="55%" stopColor={palette.thrusterMid} stopOpacity="0.26" />
          <stop offset="100%" stopColor={palette.thrusterMid} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-visorScan`} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#38d9ff" stopOpacity="0" />
          <stop offset="50%" stopColor="#b8f8ff" stopOpacity="0.52" />
          <stop offset="100%" stopColor="#38d9ff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={`${uid}-visorClip`}>
          <path d={SENTINEL_VISOR_PATH} />
        </clipPath>
      </defs>

      {/* L0 — ambient hover glow */}
      <g className="ordisSentinelHalo" opacity={palette.bodyOpacity}>
        <ellipse cx="50" cy="54" rx="43" ry="41" fill={`url(#${uid}-sHalo)`} />
      </g>

      {showReadyHalo && (
        <g className="ordisSentinelReadyArc" aria-hidden="true">
          <path
            d="M24 19.5 A32 32 0 0 1 76 19.5"
            stroke="#e6c27a"
            strokeWidth="1.1"
            strokeOpacity="0.6"
            strokeLinecap="round"
            strokeDasharray="16 6 8 6"
          />
          <path
            d="M29.5 14.5 A28 28 0 0 1 70.5 14.5"
            stroke={palette.accent}
            strokeWidth="0.9"
            strokeOpacity="0.5"
            strokeLinecap="round"
          />
        </g>
      )}

      <g className="ordisSentinelTiltGroup" style={tiltStyle} opacity={palette.bodyOpacity}>
        {/* L1 — antigravity field rings under the hull */}
        <g className="ordisSentinelPlume">
          <path d="M42.4 79 L57.6 79 L54.2 93 Q50 95 45.8 93 Z" fill={`url(#${uid}-plumeOuter)`} />
          <ellipse className="ordisSentinelFieldRing" cx="50" cy="86" rx="10.5" ry="2" stroke={palette.accent} strokeOpacity="0.55" strokeWidth="0.8" />
          <ellipse className="ordisSentinelFieldRing is-outer" cx="50" cy="91.4" rx="7" ry="1.3" stroke={palette.accent} strokeOpacity="0.35" strokeWidth="0.7" />
        </g>

        {/* L2 — luminous core (sits behind both shells, revealed through the gap) */}
        <g className="ordisSentinelCoreLayer" opacity={coreIntensity}>
          <g className="ordisSentinelChestCore">
            <ellipse cx="50" cy="55.6" rx="22" ry="7.4" fill={`url(#${uid}-coreBloom)`} />
            <ellipse cx="50" cy="55.6" rx="13" ry="1.5" fill={palette.accentHot} fillOpacity="0.9" />
            <path d="M44 55.6 L50 53.2 L56 55.6 L50 58 Z" fill={palette.accent} stroke={palette.accentHot} strokeWidth="0.5" />
          </g>
        </g>

        {/* L3 — lower hull + fins (furthest solid plane) */}
        <g className="ordisSentinelHullParallax" style={hullParallaxStyle}>
          <g className="ordisSentinelHull">
            {reduced ? (
              <>
                <g
                  className="ordisSentinelWingL"
                  style={{ transform: `translateY(${finPose.y}px) rotate(${finPose.left}deg)` }}
                >
                  <SentinelFin side="left" uid={uid} tipColor={palette.accent} />
                </g>
                <g
                  className="ordisSentinelWingR"
                  style={{ transform: `translateY(${finPose.y}px) rotate(${finPose.right}deg)` }}
                >
                  <SentinelFin side="right" uid={uid} tipColor={palette.accent} />
                </g>
              </>
            ) : (
              <>
                {/* motion forces `transform-box: fill-box` on SVG nodes. A transparent full
                    view-box spacer pins that box to 0..100, so the hinge origin below is the
                    exact hull-root joint (32.5,62 / 67.5,62), matching the CSS pivots. */}
                <m.g
                  className="ordisSentinelWingL"
                  style={{ originX: 0.325, originY: 0.62 }}
                  animate={finAnimLeft}
                  transition={finTransition}
                >
                  <rect width="100" height="100" fill="none" />
                  <SentinelFin side="left" uid={uid} tipColor={palette.accent} />
                </m.g>
                <m.g
                  className="ordisSentinelWingR"
                  style={{ originX: 0.675, originY: 0.62 }}
                  animate={finAnimRight}
                  transition={finTransition}
                >
                  <rect width="100" height="100" fill="none" />
                  <SentinelFin side="right" uid={uid} tipColor={palette.accent} />
                </m.g>
              </>
            )}

            {/* Hull body */}
            <path
              d="M31.2 57.6 C38 56.2 62 56.2 68.8 57.6 C70 64.4 66.2 72.8 58.6 78.2 C55 80.6 45 80.6 41.4 78.2 C33.8 72.8 30 64.4 31.2 57.6 Z"
              fill={`url(#${uid}-darkMetal)`}
              stroke="#33435c"
              strokeWidth="0.7"
            />
            {/* Ivory upper collar of the hull */}
            <path
              d="M31.2 57.6 C38 56.2 62 56.2 68.8 57.6 C69 61 68.2 64.4 66.8 67 C60 64.6 40 64.6 33.2 67 C31.8 64.4 31 61 31.2 57.6 Z"
              fill={`url(#${uid}-hullShell)`}
              stroke="#eef4fa"
              strokeOpacity="0.5"
              strokeWidth="0.6"
            />
            {/* Socket rim: hollow top opening that receives the core light */}
            <ellipse cx="50" cy="57.4" rx="17.6" ry="1.6" fill="#0a111c" />
            <ellipse cx="50" cy="57.1" rx="15" ry="0.8" fill={palette.accent} fillOpacity={0.35 * coreIntensity} />
            <path
              d="M33.4 66.8 C40.2 64.4 59.8 64.4 66.6 66.8"
              stroke={`url(#${uid}-gold)`}
              strokeWidth="1"
              strokeLinecap="round"
            />
            {/* Panel seams */}
            <path
              d="M40 68.6 L44 77.6 M60 68.6 L56 77.6"
              stroke="#070c15"
              strokeOpacity="0.75"
              strokeWidth="0.7"
              strokeLinecap="round"
            />
            {/* Status indicators */}
            <circle className="ordisSentinelIndicator is-a" cx="46.4" cy="71.4" r="0.95" fill={palette.accent} />
            <circle className="ordisSentinelIndicator is-b" cx="50" cy="72.2" r="1.15" fill={palette.accentHot} />
            <circle className="ordisSentinelIndicator is-c" cx="53.6" cy="71.4" r="0.95" fill={palette.accent} />
            {/* Keel emitter */}
            <rect x="45.6" y="78.2" width="8.8" height="1.5" rx="0.75" fill={palette.accent} fillOpacity="0.9" />
          </g>
        </g>

        {/* L4 — floating crown (nearest plane) */}
        <g className="ordisSentinelCrownParallax" style={crownParallaxStyle}>
          {reduced ? (
            <g className="ordisSentinelCrown" style={{ transform: `translateY(${crownPose.staticY}px)` }}>
              {crownContent}
            </g>
          ) : (
            <m.g
              className="ordisSentinelCrown"
              animate={crownPose.animate}
              transition={crownPose.transition}
            >
              {crownContent}
            </m.g>
          )}
        </g>
      </g>
    </svg>
  );
}

function CephalonCubeSvg({
  uid,
  size,
  mood,
  reactionKind,
  look,
  blinking,
  reduced,
  className,
}: {
  uid: string;
  size: number;
  mood: OrdisMood;
  reactionKind: OrdisReactionKind | null;
  look: OrdisAvatarLook;
  blinking: boolean;
  reduced: boolean;
  className?: string;
}) {
  const palette = resolveCubePalette(mood);

  const activeLook = reduced || mood === 'docked' ? ZERO_LOOK : look;
  const activeFlicker = blinking && !reduced && mood !== 'docked';
  const isGlitch = mood === 'glitch';
  const showRadioWaves = mood === 'thinking' || mood === 'ready' || mood === 'curious';
  const showScanSweep = mood === 'thinking' && !reduced;
  const showGlitchBars = isGlitch && !reduced;
  const showHappyGlint = mood === 'happy';

  // Genuine 3D holographic parallax offsets inside the translucent isometric crystal cube
  const tiltDeg = !reduced ? Number((activeLook.tiltDeg * 0.55).toFixed(2)) : 0;
  const coreDx = !reduced ? Number((activeLook.dx * 0.72).toFixed(2)) : 0;
  const coreDy = !reduced ? Number((activeLook.dy * 0.72).toFixed(2)) : 0;
  const backDx = !reduced ? Number((-activeLook.dx * 0.45).toFixed(2)) : 0;
  const backDy = !reduced ? Number((-activeLook.dy * 0.45).toFixed(2)) : 0;
  const shardBaseX = isGlitch ? 4.4 : mood === 'curious' || mood === 'happy' ? 3.5 : 2.9;
  const shardBaseY = isGlitch ? -4.1 : mood === 'curious' || mood === 'happy' ? -3.4 : -2.7;
  const shardDx = Number((shardBaseX + (!reduced ? activeLook.dx * 0.34 : 0)).toFixed(2));
  const shardDy = Number((shardBaseY + (!reduced ? activeLook.dy * 0.34 : 0)).toFixed(2));

  const tiltStyle: CSSProperties =
    tiltDeg !== 0 ? { transform: `rotate(${tiltDeg}deg)` } : {};

  const backWireStyle: CSSProperties =
    backDx !== 0 || backDy !== 0
      ? { transform: `translate3d(${backDx}px, ${backDy}px, 0)` }
      : {};

  const coreParallaxStyle: CSSProperties =
    coreDx !== 0 || coreDy !== 0
      ? { transform: `translate3d(${coreDx}px, ${coreDy}px, 0)` }
      : {};

  const shardOffsetStyle: CSSProperties = {
    transform: `translate3d(${shardDx}px, ${shardDy}px, 0)`,
  };

  const classes = [
    'ordisAvatarSvg',
    'is-cephalon',
    `is-${mood}`,
    reactionKind ? `is-reacting is-react-${reactionKind}` : '',
    activeFlicker ? 'is-flickering' : '',
    reduced ? 'is-reduced' : 'is-expressive',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={classes}
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        {/* Soft weightless holographic cyan halo behind the floating cube */}
        <radialGradient id={`${uid}-halo`} cx="51%" cy="49%" r="50%">
          <stop offset="0%" stopColor={palette.halo} stopOpacity={palette.haloOpacity} />
          <stop offset="52%" stopColor={palette.halo} stopOpacity={palette.haloOpacity * 0.36} />
          <stop offset="100%" stopColor={palette.halo} stopOpacity="0" />
        </radialGradient>

        {/* Translucent Ice-Cyan Top Face */}
        <linearGradient id={`${uid}-faceTop`} x1="24%" y1="16%" x2="76%" y2="82%">
          <stop offset="0%" stopColor={palette.topStart} stopOpacity="0.84" />
          <stop offset="52%" stopColor={palette.topMid} stopOpacity="0.78" />
          <stop offset="100%" stopColor={palette.topEnd} stopOpacity="0.76" />
        </linearGradient>

        {/* Deep Sapphire-Cyan Left Face */}
        <linearGradient id={`${uid}-faceLeft`} x1="18%" y1="12%" x2="86%" y2="92%">
          <stop offset="0%" stopColor={palette.leftStart} stopOpacity="0.88" />
          <stop offset="100%" stopColor={palette.leftEnd} stopOpacity="0.86" />
        </linearGradient>

        {/* Electric Cyan-Blue Right Face */}
        <linearGradient id={`${uid}-faceRight`} x1="16%" y1="12%" x2="90%" y2="88%">
          <stop offset="0%" stopColor={palette.rightStart} stopOpacity="0.84" />
          <stop offset="100%" stopColor={palette.rightEnd} stopOpacity="0.82" />
        </linearGradient>

        {/* Inner Bevel Glow along the Shattered Fracture Cut */}
        <linearGradient id={`${uid}-fractureWall`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={palette.coreInner} stopOpacity="0.92" />
          <stop offset="55%" stopColor={palette.crackGlow} stopOpacity="0.68" />
          <stop offset="100%" stopColor={palette.coreOuter} stopOpacity="0.4" />
        </linearGradient>

        {/* Radiant Inner Cephalon Core Bloom */}
        <radialGradient id={`${uid}-coreBloom`} cx="52%" cy="46%" r="52%">
          <stop offset="0%" stopColor={palette.coreInner} stopOpacity="0.98" />
          <stop offset="34%" stopColor={palette.coreMid} stopOpacity="0.78" />
          <stop offset="70%" stopColor={palette.coreOuter} stopOpacity="0.28" />
          <stop offset="100%" stopColor={palette.coreOuter} stopOpacity="0" />
        </radialGradient>

        {/* Crisp Inner Crystal Diamond Core */}
        <linearGradient id={`${uid}-coreCrystal`} x1="30%" y1="0%" x2="70%" y2="100%">
          <stop offset="0%" stopColor={palette.coreInner} stopOpacity="0.96" />
          <stop offset="55%" stopColor={palette.coreMid} stopOpacity="0.82" />
          <stop offset="100%" stopColor={palette.coreOuter} stopOpacity="0.62" />
        </linearGradient>

        {/* Vertical Light Scan Sweep (thinking mode) */}
        <linearGradient id={`${uid}-scanSweep`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="48%" stopColor="#d8faff" stopOpacity="0.52" />
          <stop offset="56%" stopColor="#ffffff" stopOpacity="0.72" />
          <stop offset="100%" stopColor="#56d4ff" stopOpacity="0" />
        </linearGradient>

        {/* Ultra-fine Holographic Transmission Scanlines */}
        <pattern
          id={`${uid}-scanlines`}
          width="6"
          height="3.2"
          patternUnits="userSpaceOnUse"
        >
          <rect x="0" y="0" width="6" height="1" fill="#e6fcff" fillOpacity="0.16" />
        </pattern>

        {/* Clip to Main Cube Body */}
        <clipPath id={`${uid}-mainClip`}>
          <path d="M23 34.5 L44.6 22.1 L50.8 28.8 L56.2 29.8 L59.2 37.2 L63 42.6 L66.8 45.8 L71.6 46.8 L77 52.8 L77 65.5 L50 81 L23 65.5 Z" />
        </clipPath>

        {/* Clip to Detached Upper-Right Fractured Chunk */}
        <clipPath id={`${uid}-shardClip`}>
          <path d="M44.6 22.1 L50 19 L77 34.5 L77 52.8 L71.6 46.8 L66.8 45.8 L63 42.6 L59.2 37.2 L56.2 29.8 L50.8 28.8 Z" />
        </clipPath>
      </defs>

      {/* Layer 1: Weightless Ambient Hologram Glow */}
      <g className="ordisCubeHalo" opacity={palette.cubeOpacity}>
        <circle cx="51" cy="49" r="44" fill={`url(#${uid}-halo)`} />
      </g>

      {/* Layer 2: Subtle Warframe Cephalon Radio-Wave Transmission Arcs */}
      {showRadioWaves && (
        <g className="ordisRadioWaves" aria-hidden="true">
          <path
            className="ordisRadioWaveInner"
            d="M15.5 36.5 A38 38 0 0 0 15.5 63.5 M84.5 36.5 A38 38 0 0 1 84.5 63.5"
            stroke={palette.waveInner}
            strokeWidth="1.25"
            strokeOpacity={mood === 'thinking' ? '0.68' : '0.46'}
            strokeLinecap="round"
          />
          {(mood === 'thinking' || mood === 'ready') && (
            <path
              className="ordisRadioWaveOuter"
              d="M9.5 31 A44.5 44.5 0 0 0 9.5 69 M90.5 31 A44.5 44.5 0 0 1 90.5 69"
              stroke={palette.waveOuter}
              strokeWidth="1.05"
              strokeOpacity={mood === 'ready' ? '0.54' : '0.48'}
              strokeLinecap="round"
              strokeDasharray={mood === 'ready' ? '14 6 6 6' : undefined}
            />
          )}
        </g>
      )}

      {/* Layer 3: Tilted 3D Isometric Translucent Cephalon Cube Assembly */}
      <g className="ordisCubeTiltGroup" style={tiltStyle} opacity={palette.cubeOpacity}>
        {/* 3a. Internal Back-Face 3D Refraction Wireframe */}
        <g className="ordisCubeBackWire" style={backWireStyle}>
          <path
            d="M50 24 L50 48.2 M23 65.5 L50 48.2 L77 65.5"
            stroke={palette.wire}
            strokeOpacity="0.42"
            strokeWidth="0.95"
            strokeLinecap="round"
          />
          <path
            d="M36.5 26.8 L36.5 57.5 L63.5 73.2 M36.5 57.5 L23 65.5"
            stroke={palette.wire}
            strokeOpacity="0.22"
            strokeWidth="0.8"
          />
        </g>

        {/* 3b. Radiant Inner Core & Fissure Light Shining Out Through the Fracture */}
        <g className="ordisCubeCoreParallax" style={coreParallaxStyle}>
          <g className="ordisCubeCorePulse">
            <ellipse
              cx="53"
              cy="46.5"
              rx="22"
              ry="20"
              fill={`url(#${uid}-coreBloom)`}
            />
            <path
              d="M46 22.8 L52 29.4 L57.6 30.4 L60.6 37.6 L64.4 42.6 L68.2 45.6 L73 46.8 L78.2 52.4"
              stroke={palette.crackGlow}
              strokeWidth="3.8"
              strokeOpacity="0.46"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M46 22.8 L52 29.4 L57.6 30.4 L60.6 37.6 L64.4 42.6 L68.2 45.6 L73 46.8 L78.2 52.4"
              stroke={palette.coreInner}
              strokeWidth="1.5"
              strokeOpacity="0.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M50 37.5 L59.5 46.2 L50 60.5 L40.5 46.2 Z"
              fill={`url(#${uid}-coreCrystal)`}
              stroke={palette.coreInner}
              strokeOpacity="0.62"
              strokeWidth="0.85"
              strokeLinejoin="round"
            />
            <path
              d="M50 37.5 L59.5 46.2 L50 49.5 L40.5 46.2 Z"
              fill={palette.coreInner}
              fillOpacity="0.58"
            />
            <circle cx="50" cy="48.5" r="3.4" fill={palette.coreInner} fillOpacity="0.95" />
            {showHappyGlint && (
              <path
                className="ordisHappyStarburst"
                d="M50 39.5 L51.8 46.7 L59 48.5 L51.8 50.3 L50 57.5 L48.2 50.3 L41 48.5 L48.2 46.7 Z"
                fill="#fffbeb"
                fillOpacity="0.92"
              />
            )}
          </g>
        </g>

        {/* 3c. Main Fractured Isometric Cube Body */}
        <g className="ordisCubeMainBody">
          <path
            d="M23 34.5 L44.6 22.1 L50.8 28.8 L56.2 29.8 L59.2 37.2 L63 42.6 L50 50 Z"
            fill={`url(#${uid}-faceTop)`}
          />
          <path
            d="M23 34.5 L50 50 L50 81 L23 65.5 Z"
            fill={`url(#${uid}-faceLeft)`}
          />
          <path
            d="M50 50 L63 42.6 L66.8 45.8 L71.6 46.8 L77 52.8 L77 65.5 L50 81 Z"
            fill={`url(#${uid}-faceRight)`}
          />
          <path
            d="M23 34.5 L44.6 22.1 L50.8 28.8 L35 41.4 Z"
            fill="#ffffff"
            fillOpacity="0.16"
          />
          <path
            d="M50 50 L63 42.6 L66.8 45.8 L50 61 Z"
            fill="#9cf3ff"
            fillOpacity="0.12"
          />
          <rect
            x="20"
            y="18"
            width="60"
            height="66"
            fill={`url(#${uid}-scanlines)`}
            clipPath={`url(#${uid}-mainClip)`}
          />
          {showScanSweep && (
            <g clipPath={`url(#${uid}-mainClip)`}>
              <rect
                className="ordisScanSweepBand"
                x="20"
                y="16"
                width="60"
                height="24"
                fill={`url(#${uid}-scanSweep)`}
              />
            </g>
          )}
          <path
            d="M44.6 22.1 L23 34.5 L23 65.5 L50 81 L77 65.5 L77 52.8"
            stroke={palette.edge}
            strokeOpacity="0.88"
            strokeWidth="1.25"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <path
            d="M23 34.5 L50 50 L63 42.6 M50 50 L50 81"
            stroke={palette.edge}
            strokeOpacity="0.72"
            strokeWidth="1.1"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <path
            d="M44.6 22.1 L50.8 28.8 L56.2 29.8 L59.2 37.2 L63 42.6 L66.8 45.8 L71.6 46.8 L77 52.8"
            stroke={palette.coreInner}
            strokeOpacity="0.94"
            strokeWidth="1.2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <path
            d="M23 55.2 L29.4 52.6 L32.2 56.2 L36.6 54.4"
            stroke={palette.wire}
            strokeOpacity="0.62"
            strokeWidth="0.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* 3d. Detached Upper-Right Shattered Crystal Piece */}
        <g className="ordisCubeShardParallax" style={shardOffsetStyle}>
          {reduced ? (
            <g className="ordisCubeShard">
              <path
                d="M44.6 22.1 L50.8 28.8 L56.2 29.8 L59.2 37.2 L63 42.6 L66.8 45.8 L71.6 46.8 L77 52.8 L75.2 54.4 L70.2 48.6 L65.2 47.4 L61.2 44.2 L57.4 38.8 L54.6 31.6 L49.2 30.6 L43.2 23.8 Z"
                fill={`url(#${uid}-fractureWall)`}
              />
              <path
                d="M44.6 22.1 L50 19 L77 34.5 L63 42.6 L59.2 37.2 L56.2 29.8 L50.8 28.8 Z"
                fill={`url(#${uid}-faceTop)`}
              />
              <path
                d="M63 42.6 L77 34.5 L77 52.8 L71.6 46.8 L66.8 45.8 Z"
                fill={`url(#${uid}-faceRight)`}
              />
              <path
                d="M50 19 L77 34.5 L66.5 34.5 L49.2 24.4 Z"
                fill="#ffffff"
                fillOpacity="0.24"
              />
              <rect
                x="43"
                y="18"
                width="36"
                height="37"
                fill={`url(#${uid}-scanlines)`}
                clipPath={`url(#${uid}-shardClip)`}
              />
              <path
                d="M44.6 22.1 L50 19 L77 34.5 L77 52.8"
                stroke={palette.edge}
                strokeOpacity="0.95"
                strokeWidth="1.25"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <path
                d="M63 42.6 L77 34.5"
                stroke={palette.edge}
                strokeOpacity="0.82"
                strokeWidth="1.1"
                strokeLinecap="round"
              />
              <path
                d="M44.6 22.1 L50.8 28.8 L56.2 29.8 L59.2 37.2 L63 42.6 L66.8 45.8 L71.6 46.8 L77 52.8"
                stroke={palette.coreInner}
                strokeOpacity="0.92"
                strokeWidth="1.15"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </g>
          ) : (
            <m.g
              className="ordisCubeShard"
              animate={
                isGlitch
                  ? {
                      x: [0, 3.2, -1.6, 2.8, 0],
                      y: [0, -2.8, 1.2, -2.2, 0],
                    }
                  : mood === 'happy'
                    ? {
                        x: [0, 1.4, 0],
                        y: [0, -2.6, 0],
                      }
                    : mood === 'docked'
                      ? { x: 0, y: 0 }
                      : {
                          x: [0, 1.15, 0],
                          y: [0, -1.35, 0],
                        }
              }
              transition={
                isGlitch
                  ? { duration: 0.22, repeat: Infinity, ease: 'linear' }
                  : mood === 'happy'
                    ? { duration: 0.65, repeat: Infinity, ease: 'easeInOut' }
                    : mood === 'docked'
                      ? { duration: 0.2 }
                      : { duration: 3.4, repeat: Infinity, ease: 'easeInOut' }
              }
            >
              <path
                d="M44.6 22.1 L50.8 28.8 L56.2 29.8 L59.2 37.2 L63 42.6 L66.8 45.8 L71.6 46.8 L77 52.8 L75.2 54.4 L70.2 48.6 L65.2 47.4 L61.2 44.2 L57.4 38.8 L54.6 31.6 L49.2 30.6 L43.2 23.8 Z"
                fill={`url(#${uid}-fractureWall)`}
              />
              <path
                d="M44.6 22.1 L50 19 L77 34.5 L63 42.6 L59.2 37.2 L56.2 29.8 L50.8 28.8 Z"
                fill={`url(#${uid}-faceTop)`}
              />
              <path
                d="M63 42.6 L77 34.5 L77 52.8 L71.6 46.8 L66.8 45.8 Z"
                fill={`url(#${uid}-faceRight)`}
              />
              <path
                d="M50 19 L77 34.5 L66.5 34.5 L49.2 24.4 Z"
                fill="#ffffff"
                fillOpacity="0.24"
              />
              <rect
                x="43"
                y="18"
                width="36"
                height="37"
                fill={`url(#${uid}-scanlines)`}
                clipPath={`url(#${uid}-shardClip)`}
              />
              {showScanSweep && (
                <g clipPath={`url(#${uid}-shardClip)`}>
                  <rect
                    className="ordisScanSweepBand"
                    x="42"
                    y="16"
                    width="38"
                    height="22"
                    fill={`url(#${uid}-scanSweep)`}
                  />
                </g>
              )}
              <path
                d="M44.6 22.1 L50 19 L77 34.5 L77 52.8"
                stroke={palette.edge}
                strokeOpacity="0.95"
                strokeWidth="1.25"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <path
                d="M63 42.6 L77 34.5"
                stroke={palette.edge}
                strokeOpacity="0.82"
                strokeWidth="1.1"
                strokeLinecap="round"
              />
              <path
                d="M44.6 22.1 L50.8 28.8 L56.2 29.8 L59.2 37.2 L63 42.6 L66.8 45.8 L71.6 46.8 L77 52.8"
                stroke={palette.coreInner}
                strokeOpacity="0.92"
                strokeWidth="1.15"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </m.g>
          )}
        </g>

        {/* 3e. Floating Crystalline Micro-Shards */}
        <g className="ordisCubeMicroShards">
          <path
            className="ordisMicroShardA"
            d="M57.6 24.4 L61.2 23.1 L59.8 26.8 Z"
            fill={palette.coreInner}
            fillOpacity="0.88"
            stroke={palette.crackGlow}
            strokeWidth="0.6"
          />
          <path
            className="ordisMicroShardB"
            d="M66.8 39.2 L70.1 38.4 L68.6 41.8 Z"
            fill={palette.topStart}
            fillOpacity="0.9"
            stroke={palette.coreInner}
            strokeWidth="0.55"
          />
          <path
            className="ordisMicroShardC"
            d="M83.2 29.2 L86.4 27.6 L85.2 31.3 Z"
            fill={palette.coreMid}
            fillOpacity="0.84"
            stroke={palette.edge}
            strokeWidth="0.55"
          />
        </g>

        {/* 3f. Volatile Ordan Karris RGB Static Tear Bars */}
        {showGlitchBars && (
          <g className="ordisGlitchTearLayer" aria-hidden="true">
            <rect
              className="ordisGlitchBarCyan"
              x="16"
              y="34"
              width="66"
              height="2.4"
              rx="1"
              fill="#22d3ee"
              fillOpacity="0.82"
            />
            <rect
              className="ordisGlitchBarCrimson"
              x="20"
              y="47"
              width="64"
              height="3"
              rx="1"
              fill="#ff3355"
              fillOpacity="0.88"
            />
            <rect
              className="ordisGlitchBarWhite"
              x="26"
              y="60"
              width="50"
              height="1.8"
              rx="0.9"
              fill="#fff1f4"
              fillOpacity="0.84"
            />
          </g>
        )}
      </g>
    </svg>
  );
}

export default function OrdisAvatar({
  size = 64,
  mood,
  appearance = DEFAULT_ORDIS_APPEARANCE,
  reactionKind = null,
  look = ZERO_LOOK,
  blinking = false,
  reduced = false,
  className,
}: OrdisAvatarProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^A-Za-z0-9_-]/g, '');

  if (appearance === 'cephalon') {
    return (
      <CephalonCubeSvg
        uid={uid}
        size={size}
        mood={mood}
        reactionKind={reactionKind}
        look={look}
        blinking={blinking}
        reduced={reduced}
        className={className}
      />
    );
  }

  return (
    <SentinelDroneSvg
      uid={uid}
      size={size}
      mood={mood}
      reactionKind={reactionKind}
      look={look}
      blinking={blinking}
      reduced={reduced}
      className={className}
    />
  );
}
