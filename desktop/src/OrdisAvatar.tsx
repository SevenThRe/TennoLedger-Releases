import { m } from 'motion/react';
import { useId, type CSSProperties } from 'react';
import classicDiamondUrl from './assets/ordis-classic-diamond.png';
import sentinelBodyUrl from './assets/ordis-sentinel-body.png';
import sentinelLidUrl from './assets/ordis-sentinel-lid.png';
import {
  DEFAULT_ORDIS_APPEARANCE,
  ZERO_ORDIS_DRAG_INERTIA,
  type OrdisAppearance,
  type OrdisBehavior,
  type OrdisDragInertia,
  type OrdisFacing,
  type OrdisMood,
} from './ordisModel';
import type { OrdisReactionKind } from './ordisReactionModel';
import OrdisRiveAvatar from './OrdisRiveAvatar';
import type { OrdisBodyZone, OrdisPropKind } from './ordisRiveModel';
import './ordisAvatar.css';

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
  facing?: OrdisFacing;
  behavior?: OrdisBehavior;
  dragInertia?: OrdisDragInertia;
  flightVelocity?: { vx: number; vy: number } | null;
  diveTiltOverride?: number | null;
  turnXOverride?: number | null;
  talking?: boolean;
  voiceLevel?: number;
  glitchVoice?: boolean;
  propKind?: OrdisPropKind;
  valence?: number;
  energy?: number;
  beatOnset?: boolean;
  onPartInteract?: (zone: OrdisBodyZone, gesture: 'poke' | 'headpat') => void;
  useRive?: boolean;
  spinNonce?: number;
  className?: string;
};

const ZERO_LOOK: OrdisAvatarLook = { dx: 0, dy: 0, tiltDeg: 0 };

type CubePalette = {
  halo: string;
  haloOpacity: number;
  coreInner: string;
  coreMid: string;
  coreOuter: string;
  crackGlow: string;
  waveInner: string;
  waveOuter: string;
  plasmaTint: string;
  cubeOpacity: number;
  isDanger: boolean;
  isAmberDim: boolean;
  isForge: boolean;
  isArbiter: boolean;
  isVoid: boolean;
  isAlert: boolean;
  isVoidJump: boolean;
};

function resolveCubePalette(
  mood: OrdisMood,
  reactionKind: OrdisReactionKind | null,
  behavior: OrdisBehavior = 'none',
): CubePalette {
  if (mood === 'glitch' || reactionKind === 'kuva_spend') {
    return {
      halo: '#ff2442',
      haloOpacity: 0.44,
      coreInner: '#fff1f4',
      coreMid: '#ff2442',
      coreOuter: '#b80f35',
      crackGlow: '#ff2442',
      waveInner: '#ff2442',
      waveOuter: '#22d3ee',
      plasmaTint: '#ff4d6d',
      cubeOpacity: 1,
      isDanger: true,
      isAmberDim: false,
      isForge: false,
      isArbiter: false,
      isVoid: false,
      isAlert: false,
      isVoidJump: false,
    };
  }
  if (behavior === 'void_portal_out' || behavior === 'void_portal_in') {
    return {
      halo: '#ccf4ff',
      haloOpacity: 0.42,
      coreInner: '#ffffff',
      coreMid: '#f6f9fc',
      coreOuter: '#8ef4ff',
      crackGlow: '#e6fbff',
      waveInner: '#ffffff',
      waveOuter: '#8ef4ff',
      plasmaTint: '#baf6ff',
      cubeOpacity: 1,
      isDanger: false,
      isAmberDim: false,
      isForge: false,
      isArbiter: false,
      isVoid: false,
      isAlert: false,
      isVoidJump: true,
    };
  }
  if (behavior === 'alert_pulse') {
    return {
      halo: '#f5de9e',
      haloOpacity: 0.44,
      coreInner: '#ffffff',
      coreMid: '#fffbeb',
      coreOuter: '#f5de9e',
      crackGlow: '#fef3c7',
      waveInner: '#fffbeb',
      waveOuter: '#f5de9e',
      plasmaTint: '#f5de9e',
      cubeOpacity: 1,
      isDanger: false,
      isAmberDim: false,
      isForge: false,
      isArbiter: false,
      isVoid: false,
      isAlert: true,
      isVoidJump: false,
    };
  }
  if (reactionKind === 'plat_spend') {
    return {
      halo: '#f59e0b',
      haloOpacity: 0.34,
      coreInner: '#fff7ed',
      coreMid: '#fbbf24',
      coreOuter: '#d97706',
      crackGlow: '#f59e0b',
      waveInner: '#fbbf24',
      waveOuter: '#f59e0b',
      plasmaTint: '#fbbf24',
      cubeOpacity: 0.88,
      isDanger: false,
      isAmberDim: true,
      isForge: false,
      isArbiter: false,
      isVoid: false,
      isAlert: false,
      isVoidJump: false,
    };
  }
  if (reactionKind === 'endo_spend') {
    return {
      halo: '#00e5ff',
      haloOpacity: 0.44,
      coreInner: '#ffffff',
      coreMid: '#5ceeff',
      coreOuter: '#00c8ff',
      crackGlow: '#38f0ff',
      waveInner: '#00e5ff',
      waveOuter: '#bae6fd',
      plasmaTint: '#38f0ff',
      cubeOpacity: 1,
      isDanger: false,
      isAmberDim: false,
      isForge: true,
      isArbiter: false,
      isVoid: false,
      isAlert: false,
      isVoidJump: false,
    };
  }
  if (reactionKind === 'vitus_spend' || reactionKind === 'vitus_gain') {
    return {
      halo: '#f5de9e',
      haloOpacity: 0.42,
      coreInner: '#ffffff',
      coreMid: '#fff5cf',
      coreOuter: '#e6c27a',
      crackGlow: '#fef3c7',
      waveInner: '#fff7d6',
      waveOuter: '#e6c27a',
      plasmaTint: '#f5de9e',
      cubeOpacity: 1,
      isDanger: false,
      isAmberDim: false,
      isForge: false,
      isArbiter: true,
      isVoid: false,
      isAlert: false,
      isVoidJump: false,
    };
  }
  if (reactionKind === 'aya_exchange') {
    return {
      halo: '#a78bfa',
      haloOpacity: 0.42,
      coreInner: '#fffdf5',
      coreMid: '#c4b5fd',
      coreOuter: '#7c3aed',
      crackGlow: '#f5de9e',
      waveInner: '#c4b5fd',
      waveOuter: '#e6c27a',
      plasmaTint: '#c4b5fd',
      cubeOpacity: 1,
      isDanger: false,
      isAmberDim: false,
      isForge: false,
      isArbiter: false,
      isVoid: true,
      isAlert: false,
      isVoidJump: false,
    };
  }
  if (reactionKind === 'ducat_spend') {
    return {
      halo: '#e6c27a',
      haloOpacity: 0.38,
      coreInner: '#fffbeb',
      coreMid: '#f5de9e',
      coreOuter: '#d9a94e',
      crackGlow: '#f5de9e',
      waveInner: '#f5de9e',
      waveOuter: '#d9a94e',
      plasmaTint: '#f5de9e',
      cubeOpacity: 1,
      isDanger: false,
      isAmberDim: false,
      isForge: false,
      isArbiter: false,
      isVoid: false,
      isAlert: false,
      isVoidJump: false,
    };
  }
  if (
    reactionKind === 'plat_gain' ||
    reactionKind === 'endo_gain' ||
    reactionKind === 'kuva_gain' ||
    mood === 'happy' ||
    mood === 'comfort'
  ) {
    return {
      halo: reactionKind === 'kuva_gain' ? '#fb7185' : mood === 'comfort' ? '#34d399' : '#5ee6ff',
      haloOpacity: 0.4,
      coreInner: '#ffffff',
      coreMid: mood === 'comfort' ? '#a7f3d0' : '#9ff4ff',
      coreOuter: mood === 'comfort' ? '#10b981' : '#14ccff',
      crackGlow: '#dcfbff',
      waveInner: '#7ceeff',
      waveOuter: '#f2d594',
      plasmaTint: '#8ef4ff',
      cubeOpacity: 1,
      isDanger: false,
      isAmberDim: false,
      isForge: false,
      isArbiter: false,
      isVoid: false,
      isAlert: false,
      isVoidJump: false,
    };
  }
  if (mood === 'smug') {
    return {
      halo: '#f5de9e',
      haloOpacity: 0.42,
      coreInner: '#fffef5',
      coreMid: '#fde68a',
      coreOuter: '#d9a94e',
      crackGlow: '#fef3c7',
      waveInner: '#fde68a',
      waveOuter: '#38bdf8',
      plasmaTint: '#f5de9e',
      cubeOpacity: 1,
      isDanger: false,
      isAmberDim: false,
      isForge: false,
      isArbiter: true,
      isVoid: false,
      isAlert: false,
      isVoidJump: false,
    };
  }
  if (mood === 'ready') {
    return {
      halo: '#38d9ff',
      haloOpacity: 0.34,
      coreInner: '#ffffff',
      coreMid: '#8ef0ff',
      coreOuter: '#00c6ff',
      crackGlow: '#a6f6ff',
      waveInner: '#4ce0ff',
      waveOuter: '#e6c27a',
      plasmaTint: '#72ecff',
      cubeOpacity: 1,
      isDanger: false,
      isAmberDim: false,
      isForge: false,
      isArbiter: false,
      isVoid: false,
      isAlert: false,
      isVoidJump: false,
    };
  }
  if (mood === 'thinking' || mood === 'curious') {
    return {
      halo: '#46dcff',
      haloOpacity: 0.36,
      coreInner: '#ffffff',
      coreMid: '#96f2ff',
      coreOuter: '#00ccff',
      crackGlow: '#c6f8ff',
      waveInner: '#5ce4ff',
      waveOuter: '#22b8ef',
      plasmaTint: '#7ceeff',
      cubeOpacity: 1,
      isDanger: false,
      isAmberDim: false,
      isForge: false,
      isArbiter: false,
      isVoid: false,
      isAlert: false,
      isVoidJump: false,
    };
  }
  if (mood === 'docked') {
    return {
      halo: '#22b8ef',
      haloOpacity: 0.16,
      coreInner: '#e0faff',
      coreMid: '#58d4f5',
      coreOuter: '#0a8dc2',
      crackGlow: '#78e2ff',
      waveInner: '#38bdf8',
      waveOuter: '#1d94c8',
      plasmaTint: '#38bdf8',
      cubeOpacity: 0.82,
      isDanger: false,
      isAmberDim: false,
      isForge: false,
      isArbiter: false,
      isVoid: false,
      isAlert: false,
      isVoidJump: false,
    };
  }
  return {
    halo: '#38d9ff',
    haloOpacity: 0.28,
    coreInner: '#ffffff',
    coreMid: '#7ee8ff',
    coreOuter: '#00c8ff',
    crackGlow: '#9ef3ff',
    waveInner: '#48ddff',
    waveOuter: '#1da8e6',
    plasmaTint: '#6ee7ff',
    cubeOpacity: 1,
    isDanger: false,
    isAmberDim: false,
    isForge: false,
    isArbiter: false,
    isVoid: false,
    isAlert: false,
    isVoidJump: false,
  };
}

type SentinelEyeMode =
  | 'glitch'
  | 'docked'
  | 'kuva_spend'
  | 'plat_spend'
  | 'endo_spend'
  | 'vitus_spend'
  | 'aya_exchange'
  | 'alert'
  | 'scan'
  | 'void_jump'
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
  cavityGlow: string;
  cavityGold: string;
  antigrav: string;
  bodyOpacity: number;
};

function resolveSentinelEyeMode(
  mood: OrdisMood,
  reactionKind: OrdisReactionKind | null,
  behavior: OrdisBehavior,
): SentinelEyeMode {
  if (mood === 'glitch') return 'glitch';
  if (behavior === 'void_portal_out' || behavior === 'void_portal_in') return 'void_jump';
  if (behavior === 'alert_pulse') return 'alert';
  if (reactionKind === 'kuva_spend') return 'kuva_spend';
  if (reactionKind === 'plat_spend') return 'plat_spend';
  if (reactionKind === 'endo_spend') return 'endo_spend';
  if (reactionKind === 'vitus_spend') return 'vitus_spend';
  if (reactionKind === 'aya_exchange') return 'aya_exchange';
  if (
    reactionKind === 'plat_gain' ||
    reactionKind === 'endo_gain' ||
    reactionKind === 'vitus_gain' ||
    reactionKind === 'kuva_gain' ||
    mood === 'happy' ||
    behavior === 'spin_joy'
  ) {
    return 'happy';
  }
  if (reactionKind === 'ducat_spend' || mood === 'smug') {
    return 'sparkle';
  }
  if (mood === 'comfort') {
    return 'happy';
  }
  if (behavior === 'scan_beam') return 'scan';
  if ((mood === 'docked' || behavior === 'doze') && !reactionKind) return 'docked';
  if (mood === 'thinking') return 'thinking';
  if (
    mood === 'curious' ||
    mood === 'ready' ||
    behavior === 'startle_wake' ||
    behavior === 'look_around' ||
    behavior === 'patrol_hop'
  ) {
    return 'attentive';
  }
  return 'idle';
}

function resolveSentinelPalette(
  mood: OrdisMood,
  eyeMode: SentinelEyeMode,
): SentinelPalette {
  if (eyeMode === 'glitch' || eyeMode === 'kuva_spend') {
    return {
      halo: '#ff2442',
      haloOpacity: 0.38,
      accent: '#ff2442',
      accentHot: '#ffe8ee',
      cavityGlow: '#ff2442',
      cavityGold: '#ff708a',
      antigrav: '#ff4d6d',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'alert') {
    return {
      halo: '#f5d78c',
      haloOpacity: 0.4,
      accent: '#f5d78c',
      accentHot: '#fffbeb',
      cavityGlow: '#f5d78c',
      cavityGold: '#fffbeb',
      antigrav: '#f5d78c',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'scan') {
    return {
      halo: '#5ce8ff',
      haloOpacity: 0.34,
      accent: '#8ef4ff',
      accentHot: '#ffffff',
      cavityGlow: '#5ce8ff',
      cavityGold: '#f2d594',
      antigrav: '#7bf2ff',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'void_jump') {
    return {
      halo: '#d8f6ff',
      haloOpacity: 0.38,
      accent: '#f5e4bc',
      accentHot: '#ffffff',
      cavityGlow: '#dff7ff',
      cavityGold: '#f5e4bc',
      antigrav: '#e4f8ff',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'plat_spend') {
    return {
      halo: '#f59e0b',
      haloOpacity: 0.28,
      accent: '#fbbf24',
      accentHot: '#fffbeb',
      cavityGlow: '#d97706',
      cavityGold: '#fde68a',
      antigrav: '#f59e0b',
      bodyOpacity: 0.94,
    };
  }
  if (eyeMode === 'endo_spend') {
    return {
      halo: '#00e5ff',
      haloOpacity: 0.4,
      accent: '#00e5ff',
      accentHot: '#ffffff',
      cavityGlow: '#00e5ff',
      cavityGold: '#bae6fd',
      antigrav: '#38f0ff',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'vitus_spend') {
    return {
      halo: '#f5de9e',
      haloOpacity: 0.38,
      accent: '#fef3c7',
      accentHot: '#ffffff',
      cavityGlow: '#f5de9e',
      cavityGold: '#ffffff',
      antigrav: '#f5de9e',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'aya_exchange') {
    return {
      halo: '#a78bfa',
      haloOpacity: 0.38,
      accent: '#c4b5fd',
      accentHot: '#fffbeb',
      cavityGlow: '#a78bfa',
      cavityGold: '#f5de9e',
      antigrav: '#c4b5fd',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'happy') {
    return {
      halo: '#5ce6ff',
      haloOpacity: 0.36,
      accent: '#7bf2ff',
      accentHot: '#ffffff',
      cavityGlow: '#5ce8ff',
      cavityGold: '#f5d78c',
      antigrav: '#7bf2ff',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'sparkle') {
    return {
      halo: '#e6c27a',
      haloOpacity: 0.34,
      accent: '#f5de9e',
      accentHot: '#fffbeb',
      cavityGlow: '#e6c27a',
      cavityGold: '#fef3c7',
      antigrav: '#f2cf7e',
      bodyOpacity: 1,
    };
  }
  if (mood === 'ready') {
    return {
      halo: '#44dcff',
      haloOpacity: 0.28,
      accent: '#76f2ff',
      accentHot: '#ffffff',
      cavityGlow: '#48e0ff',
      cavityGold: '#e6c27a',
      antigrav: '#5ee8ff',
      bodyOpacity: 1,
    };
  }
  if (eyeMode === 'docked') {
    return {
      halo: '#22b8ef',
      haloOpacity: 0.14,
      accent: '#63cbe8',
      accentHot: '#d4f6ff',
      cavityGlow: '#229ec7',
      cavityGold: '#99824f',
      antigrav: '#3bb8dc',
      bodyOpacity: 0.88,
    };
  }
  return {
    halo: '#38d9ff',
    haloOpacity: mood === 'thinking' || mood === 'curious' ? 0.3 : 0.22,
    accent: '#6ef0ff',
    accentHot: '#f4ffff',
    cavityGlow: '#46e2ff',
    cavityGold: '#e6c27a',
    antigrav: '#4ee2ff',
    bodyOpacity: 1,
  };
}

/**
 * Exact pixel-measured circular dark lens sockets on `ordis-sentinel-lid.png` (512×512).
 * Each socket defines its center, perspective tilt, and 3/4 foreshortening scale so live
 * optical glyphs sit authentically recessed inside DE's 3D lens bezels.
 */
const SENTINEL_LEFT_SOCKET = {
  cx: 237.5,
  cy: 83.5,
  rx: 21.5,
  ry: 19.6,
  rotateDeg: -10,
  scaleX: 1,
} as const;

const SENTINEL_RIGHT_SOCKET = {
  cx: 314.5,
  cy: 74.5,
  rx: 20.5,
  ry: 19.8,
  rotateDeg: -19,
  scaleX: 0.86,
} as const;

function SentinelSocketGlyph({
  side,
  eyeMode,
  uid,
  accent,
  accentHot,
}: {
  side: 'left' | 'right';
  eyeMode: SentinelEyeMode;
  uid: string;
  accent: string;
  accentHot: string;
}) {
  const isLeft = side === 'left';
  // Left socket curves inward on its right side (`ɔ`); right socket mirrors (`c`)
  const mirror = isLeft ? undefined : 'scale(-1 1)';

  switch (eyeMode) {
    case 'glitch':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-glitch">
          <ellipse cx="0" cy="0" rx="18" ry="15" fill={`url(#${uid}-eyeBloom)`} />
          {/* Slanted crimson angry slash (╲ on left, ╱ on right) */}
          <g transform={mirror}>
            <path
              d="M-12 -10 L13 5.5 L8.5 11.5 L-14.5 -3.5 Z"
              fill="#ff3355"
              stroke="#ff758f"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <path
              d="M-10.5 -7.5 L10 5.8"
              stroke="#fff1f4"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
          </g>
        </g>
      );

    case 'docked':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-docked">
          <ellipse cx="0" cy="2" rx="14" ry="9" fill={`url(#${uid}-eyeBloom)`} opacity="0.4" />
          {/* Calm dimmed closed sleep arc (︶) */}
          <path
            d="M-11.5 -0.5 Q0 10.5 11.5 -0.5"
            stroke={accent}
            strokeWidth="4.6"
            strokeLinecap="round"
            strokeOpacity="0.86"
          />
          <path
            d="M-8.5 0.8 Q0 8.2 8.5 0.8"
            stroke={accentHot}
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeOpacity="0.72"
          />
        </g>
      );

    case 'kuva_spend':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-kuva">
          <ellipse cx="0" cy="0" rx="18.5" ry="16" fill={`url(#${uid}-eyeBloom)`} />
          {/* Intense crimson wincing > < */}
          <g transform={mirror}>
            <path
              d="M-10.5 -10.5 L10 0 L-10.5 10.5"
              stroke="#ff3b5c"
              strokeWidth="7.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M-8.5 -8.5 L7.5 0 L-8.5 8.5"
              stroke="#ffe8ee"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </g>
      );

    case 'plat_spend':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-wince">
          <ellipse cx="0" cy="0" rx="17.5" ry="15" fill={`url(#${uid}-eyeBloom)`} />
          {/* Expressive amber-gold wincing > < */}
          <g transform={mirror}>
            <path
              d="M-9.5 -9.5 L9.5 0 L-9.5 9.5"
              stroke="#fbbf24"
              strokeWidth="6.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M-7.8 -7.8 L7 0 L-7.8 7.8"
              stroke="#fffbeb"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </g>
      );

    case 'endo_spend':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-endo-forge">
          <ellipse cx="0" cy="0" rx="19" ry="17.5" fill={`url(#${uid}-eyeBloom)`} />
          {/* Electric-cyan concentric charge optics for Mod Fusion forge */}
          <g className="ordisSentinelReticleSpin">
            <circle
              cx="0"
              cy="0"
              r="13"
              stroke="#00e5ff"
              strokeWidth="3.6"
              strokeDasharray="16 7 10 7"
              strokeLinecap="round"
            />
          </g>
          <circle cx="0" cy="0" r="8" stroke="#bae6fd" strokeWidth="2.8" />
          <circle cx="0" cy="0" r="4.2" fill="#ffffff" />
        </g>
      );

    case 'vitus_spend':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-vitus-arbiter">
          <ellipse cx="0" cy="0" rx="19.5" ry="17.5" fill={`url(#${uid}-eyeBloom)`} />
          {/* Radiant Arbiter gold-white glowing diamond halo optics */}
          <path
            d="M0 -14.5 L12.5 0 L0 14.5 L-12.5 0 Z"
            fill="none"
            stroke="#e6c27a"
            strokeWidth="3.4"
            strokeLinejoin="round"
          />
          <g className="ordisSentinelSparkle">
            <path
              d="M0 -13 L3.4 -3.4 L13 0 L3.4 3.4 L0 13 L-3.4 3.4 L-13 0 L-3.4 -3.4 Z"
              fill="#fef3c7"
            />
            <circle cx="0" cy="0" r="4.2" fill="#ffffff" />
          </g>
        </g>
      );

    case 'aya_exchange':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-aya-void">
          <ellipse cx="0" cy="0" rx="19" ry="17" fill={`url(#${uid}-eyeBloom)`} />
          {/* Violet-gold Void transmutation ring + 4-point star core */}
          <g className="ordisSentinelReticleSpin">
            <circle
              cx="0"
              cy="0"
              r="12.5"
              stroke="#c4b5fd"
              strokeWidth="3"
              strokeDasharray="12 6"
              strokeLinecap="round"
            />
          </g>
          <g className="ordisSentinelSparkle">
            <path
              d="M0 -11.5 L3.2 -3.2 L11.5 0 L3.2 3.2 L0 11.5 L-3.2 3.2 L-11.5 0 L-3.2 -3.2 Z"
              fill="#f5de9e"
            />
            <circle cx="0" cy="0" r="3.4" fill="#ffffff" />
          </g>
        </g>
      );

    case 'alert':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-alert">
          <ellipse cx="0" cy="0" rx="19.5" ry="17.5" fill={`url(#${uid}-eyeBloom)`} />
          {/* Expressive wide-open Orokin-gold alert optics + attentive top lid brow arc */}
          <g transform={mirror}>
            <g className="ordisSentinelAlertPulse">
              <circle
                cx="0.8"
                cy="2"
                r="10.2"
                fill="#f5d78c"
                fillOpacity="0.24"
                stroke="#f5d78c"
                strokeWidth="3.6"
              />
              <circle
                cx="0.8"
                cy="2"
                r="7.8"
                stroke="#fffbeb"
                strokeWidth="1.8"
                strokeOpacity="0.92"
              />
              <circle cx="1.2" cy="2" r="4.3" fill="#fffbeb" />
              <circle cx="1.2" cy="2" r="2.3" fill="#ffffff" />
              <circle cx="-2.4" cy="-1.4" r="1.5" fill="#ffffff" fillOpacity="0.94" />
            </g>
            {/* Subtle inward-angled attentive top lid arc ("(!) Operator, incoming!") */}
            <path
              d="M-13.2 -8.6 Q-0.8 -14.8 11.8 -7.4"
              stroke="#f5d78c"
              strokeWidth="4.4"
              strokeLinecap="round"
            />
            <path
              d="M-11.6 -8.8 Q-0.8 -14.2 10.4 -7.8"
              stroke="#fffbeb"
              strokeWidth="1.9"
              strokeLinecap="round"
            />
          </g>
        </g>
      );

    case 'scan':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-scan">
          <ellipse cx="0" cy="0" rx="18.5" ry="17" fill={`url(#${uid}-eyeBloom)`} />
          {/* Precision Orokin Synthesis optics: 45-degree fine gold diamond + luminous ice-cyan core */}
          <g className="ordisSentinelScanLock">
            <path
              d="M0 -13.5 L13.5 0 L0 13.5 L-13.5 0 Z"
              fill="none"
              stroke="#f2d594"
              strokeWidth="2.8"
              strokeLinejoin="round"
            />
            <path
              d="M0 -8.2 L8.2 0 L0 8.2 L-8.2 0 Z"
              fill="none"
              stroke="#8ef4ff"
              strokeWidth="1.5"
              strokeOpacity="0.72"
              strokeLinejoin="round"
            />
            <path
              d="M0 -16.2 L0 -12.6 M0 12.6 L0 16.2 M-16.2 0 L-12.6 0 M12.6 0 L16.2 0"
              stroke="#f2d594"
              strokeWidth="2"
              strokeLinecap="round"
              strokeOpacity="0.9"
            />
          </g>
          <circle cx="0" cy="0" r="4.4" fill="#8ef4ff" />
          <circle cx="0" cy="0" r="2.2" fill="#ffffff" />
        </g>
      );

    case 'void_jump':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-void-jump">
          <ellipse cx="0" cy="0" rx="18.5" ry="16.5" fill={`url(#${uid}-eyeBloom)`} opacity="0.88" />
          {/* Monochrome Void luxury: subtle icy halo + pale-gold focus ring + alabaster-white pinpoint */}
          <g className="ordisSentinelVoidPinpoint">
            <circle
              cx="0"
              cy="0"
              r="12.2"
              stroke="#d8f6ff"
              strokeWidth="1.9"
              strokeOpacity="0.62"
            />
            <circle
              cx="0"
              cy="0"
              r="7.4"
              stroke="#f5e4bc"
              strokeWidth="2.4"
              strokeOpacity="0.9"
            />
            <path
              d="M0 -10.4 L0 10.4 M-10.4 0 L10.4 0"
              stroke="#ffffff"
              strokeWidth="1.2"
              strokeOpacity="0.6"
              strokeLinecap="round"
            />
            <circle cx="0" cy="0" r="4.2" fill="#fffdf7" />
            <circle cx="0" cy="0" r="2.3" fill="#ffffff" />
          </g>
        </g>
      );

    case 'happy':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-happy">
          <ellipse cx="0" cy="-1" rx="19" ry="16" fill={`url(#${uid}-eyeBloom)`} />
          {/* Joyful upward curved glowing arc (^) */}
          <path
            d="M-12 6.5 Q0 -12 12 6.5"
            stroke={accent}
            strokeWidth="7.4"
            strokeLinecap="round"
          />
          <path
            d="M-9.8 5 Q0 -9.2 9.8 5"
            stroke={accentHot}
            strokeWidth="3.4"
            strokeLinecap="round"
          />
          {/* Micro-gold sparkle glint inside socket */}
          <path
            className="ordisSentinelSparkle"
            d={
              isLeft
                ? 'M-9.5 -9.5 L-8 -14 L-6.5 -9.5 L-2 -8 L-6.5 -6.5 L-8 -2 L-9.5 -6.5 L-14 -8 Z'
                : 'M9.5 -9.5 L11 -14 L12.5 -9.5 L17 -8 L12.5 -6.5 L11 -2 L9.5 -6.5 L5 -8 Z'
            }
            fill="#f7df99"
            fillOpacity="0.95"
          />
        </g>
      );

    case 'sparkle':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-sparkle">
          <ellipse cx="0" cy="0" rx="19" ry="17" fill={`url(#${uid}-eyeBloom)`} />
          {/* Shimmering 4-point cyan-gold star glint */}
          <g className="ordisSentinelSparkle">
            <path
              d="M0 -15.5 L4.2 -4.2 L15.5 0 L4.2 4.2 L0 15.5 L-4.2 4.2 L-15.5 0 L-4.2 -4.2 Z"
              fill={accent}
              stroke="#f5dc96"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path
              d="M0 -10.5 L2.5 -2.5 L10.5 0 L2.5 2.5 L0 10.5 L-2.5 2.5 L-10.5 0 L-2.5 -2.5 Z"
              fill={accentHot}
            />
          </g>
        </g>
      );

    case 'thinking':
      return (
        <g className="ordisSentinelEyeGlyph is-eye-thinking">
          <ellipse cx="0" cy="0" rx="18.5" ry="17" fill={`url(#${uid}-eyeBloom)`} />
          {/* Smoothly rotating optical reticle arcs inside circular socket */}
          <g className="ordisSentinelReticleSpin">
            <path
              d="M-3 -12.5 A12.8 12.8 0 0 1 12.2 -3.5"
              stroke={accent}
              strokeWidth="5.4"
              strokeLinecap="round"
            />
            <path
              d="M-1.5 -12.5 A12.8 12.8 0 0 1 11.6 -4.5"
              stroke={accentHot}
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <path
              d="M3 12.5 A12.8 12.8 0 0 1 -12.2 3.5"
              stroke={accent}
              strokeWidth="5.4"
              strokeLinecap="round"
            />
            <path
              d="M1.5 12.5 A12.8 12.8 0 0 1 -11.6 4.5"
              stroke={accentHot}
              strokeWidth="2.2"
              strokeLinecap="round"
            />
            <circle cx="0" cy="0" r="3.4" fill={accentHot} fillOpacity="0.92" />
          </g>
        </g>
      );

    case 'attentive':
    case 'idle':
    default: {
      const isAttentive = eyeMode === 'attentive';
      return (
        <g className={`ordisSentinelEyeGlyph is-eye-${eyeMode}`}>
          {/* Soft luminous cyan bloom inside the dark circular lens */}
          <ellipse
            cx={isLeft ? 5.5 : -5.5}
            cy="0"
            rx={isAttentive ? 17.5 : 15.5}
            ry={isAttentive ? 17.5 : 16}
            fill={`url(#${uid}-eyeBloom)`}
          />
          {/* Authentic Warframe Ordis glowing cyan C-crescent (ɔ on left, c on right)
              sub-pixel matched to the original OrdisSentinelSkin.png crescents */}
          <g transform={mirror}>
            <path
              d={
                isAttentive
                  ? 'M1.2 -12.4 C11.8 -9.2 13.6 9.2 0.2 12.4'
                  : 'M2.2 -11.4 C11.4 -8.2 12.6 8.2 1.2 11.4'
              }
              stroke={accent}
              strokeWidth={isAttentive ? 9.4 : 8.6}
              strokeLinecap="round"
            />
            <path
              d={
                isAttentive
                  ? 'M1.5 -11.8 C11.2 -8.8 12.8 8.8 0.6 11.8'
                  : 'M2.4 -10.8 C10.8 -7.8 12.0 7.8 1.5 10.8'
              }
              stroke={accentHot}
              strokeWidth={isAttentive ? 5.2 : 4.6}
              strokeLinecap="round"
            />
          </g>
        </g>
      );
    }
  }
}

type LidPose = {
  animate: {
    x?: number | number[];
    y: number | number[];
    rotate?: number | number[];
  };
  transition: {
    duration: number;
    repeat?: number;
    ease: 'linear' | 'easeInOut' | 'easeOut';
  };
  staticY: number;
};

/**
 * Floating Orokin domed lid choreography in exact 512×512 sprite coordinate space.
 * Lifting the lid opens the natural floating gap above the dark collar and exposes
 * the glowing cyan/gold chest cavity underneath (strictly GPU transform).
 */
function resolveLidPose(eyeMode: SentinelEyeMode, behavior: OrdisBehavior): LidPose {
  if (eyeMode === 'glitch') {
    return {
      animate: {
        x: [0, 5.5, -4.5, 3.5, 0],
        y: [-4, -13, -1, -10, -4],
        rotate: [0, -2.4, 2.1, -1.6, 0],
      },
      transition: { duration: 0.24, repeat: Infinity, ease: 'linear' },
      staticY: 0,
    };
  }
  if (behavior === 'startle_wake') {
    return {
      animate: {
        x: 0,
        y: [-2, -22, -6, -9],
        rotate: [0, -2.2, 1.2, 0],
      },
      transition: { duration: 0.58, ease: 'easeOut' },
      staticY: 0,
    };
  }
  if (behavior === 'spin_joy') {
    return {
      animate: {
        x: 0,
        y: [-12, -22, -12],
        rotate: [-1.4, 1.6, -1.4],
      },
      transition: { duration: 0.48, repeat: Infinity, ease: 'easeInOut' },
      staticY: 0,
    };
  }
  if (behavior === 'chatter_bob') {
    return {
      animate: {
        x: 0,
        y: [-4, -18, -5, -16, -4, -15, -4],
        rotate: [-0.8, 1.8, -0.6, 1.4, -0.8, 1.2, -0.8],
      },
      transition: { duration: 0.82, repeat: Infinity, ease: 'easeInOut' },
      staticY: 0,
    };
  }
  if (behavior === 'alert_pulse') {
    return {
      animate: {
        x: 0,
        y: [-6, -20, -10, -18, -8],
        rotate: [0, -2.2, 1.8, -1.2, 0],
      },
      transition: { duration: 1.65, ease: 'easeOut' },
      staticY: -2,
    };
  }
  if (behavior === 'void_portal_out') {
    return {
      animate: {
        x: 0,
        y: [-4, -12, -2],
        rotate: [0, -1.4, 0],
      },
      transition: { duration: 0.58, ease: 'easeOut' },
      staticY: 0,
    };
  }
  if (behavior === 'void_portal_in') {
    return {
      animate: {
        x: 0,
        y: [-18, -6, -10, -4],
        rotate: [2.2, -1.4, 0.8, 0],
      },
      transition: { duration: 0.62, ease: 'easeOut' },
      staticY: 0,
    };
  }
  if (behavior === 'scan_beam') {
    return {
      animate: {
        x: 0,
        y: [-11, -16, -11],
        rotate: [1.5, 2.6, 1.5],
      },
      transition: { duration: 1.45, repeat: Infinity, ease: 'easeInOut' },
      staticY: 0,
    };
  }
  if (behavior === 'doze') {
    return {
      animate: {
        x: 0,
        y: [5.5, 7, 5.5],
        rotate: [0, 0.5, 0],
      },
      transition: { duration: 4.8, repeat: Infinity, ease: 'easeInOut' },
      staticY: 3,
    };
  }
  if (behavior === 'patrol_hop') {
    return {
      animate: {
        x: 0,
        y: [-8, -14, -8],
        rotate: [0.6, 1.6, 0.6],
      },
      transition: { duration: 0.9, repeat: Infinity, ease: 'easeInOut' },
      staticY: 0,
    };
  }
  if (behavior === 'look_around') {
    return {
      animate: {
        x: 0,
        y: [-6, -11, -6],
        rotate: [-0.8, 1.0, -0.8],
      },
      transition: { duration: 1.45, repeat: Infinity, ease: 'easeInOut' },
      staticY: 0,
    };
  }
  switch (eyeMode) {
    case 'docked':
      return {
        animate: { x: 0, y: 6, rotate: 0 },
        transition: { duration: 0.42, ease: 'easeOut' },
        staticY: 3,
      };
    case 'plat_spend':
      return {
        animate: {
          x: [0, -5, 4.5, -2.5, 0],
          y: [0, 6.5, 5, 7, 5.5],
          rotate: [0, -2, 1.4, -0.8, 0],
        },
        transition: { duration: 0.56, ease: 'easeOut' },
        staticY: 2,
      };
    case 'kuva_spend':
      return {
        animate: {
          x: [0, -6, 6, -4.5, 4.5, -2, 0],
          y: [-4, 2, -6, 3, -4, 1, -3],
          rotate: [0, -2.8, 2.8, -2, 2, 0],
        },
        transition: { duration: 0.34, repeat: Infinity, ease: 'linear' },
        staticY: 0,
      };
    case 'endo_spend':
      return {
        animate: {
          x: 0,
          y: [-14, -18, -14],
          rotate: [0, 0.5, -0.5, 0],
        },
        transition: { duration: 0.72, repeat: Infinity, ease: 'easeInOut' },
        staticY: -2,
      };
    case 'vitus_spend':
      return {
        animate: {
          x: 0,
          y: [-10, -15, -10],
          rotate: [-2.2, -3.4, -2.2],
        },
        transition: { duration: 1.15, repeat: Infinity, ease: 'easeInOut' },
        staticY: -1,
      };
    case 'aya_exchange':
      return {
        animate: {
          x: 0,
          y: [-4, 2, -20, -12, -16],
          rotate: [0, -1, 1.6, 0],
        },
        transition: { duration: 1.15, ease: 'easeInOut' },
        staticY: 0,
      };
    case 'alert':
      return {
        animate: {
          x: 0,
          y: [-6, -20, -10, -18, -8],
          rotate: [0, -2.2, 1.8, -1.2, 0],
        },
        transition: { duration: 1.65, ease: 'easeOut' },
        staticY: -2,
      };
    case 'scan':
      return {
        animate: {
          x: 0,
          y: [-11, -16, -11],
          rotate: [1.5, 2.6, 1.5],
        },
        transition: { duration: 1.45, repeat: Infinity, ease: 'easeInOut' },
        staticY: 0,
      };
    case 'void_jump':
      return {
        animate: {
          x: 0,
          y: [-14, -6, -8, -4],
          rotate: [1.4, -1, 0.4, 0],
        },
        transition: { duration: 0.6, ease: 'easeOut' },
        staticY: 0,
      };
    case 'happy':
      return {
        animate: {
          x: 0,
          y: [-12, -23, -12],
          rotate: [-1.4, 1.6, -1.4],
        },
        transition: { duration: 0.66, repeat: Infinity, ease: 'easeInOut' },
        staticY: 0,
      };
    case 'sparkle':
      return {
        animate: {
          x: 0,
          y: [-9, -17, -9],
          rotate: [-0.8, 1.0, -0.8],
        },
        transition: { duration: 0.95, repeat: Infinity, ease: 'easeInOut' },
        staticY: 0,
      };
    case 'thinking':
      return {
        animate: {
          x: 0,
          y: [-8, -16, -9, -14, -8],
          rotate: [-0.8, 1.4, -0.6, 1.0, -0.8],
        },
        transition: { duration: 1.15, repeat: Infinity, ease: 'easeInOut' },
        staticY: 0,
      };
    case 'attentive':
      return {
        animate: {
          x: 0,
          y: [-7, -12, -7],
          rotate: [-0.4, 0.7, -0.4],
        },
        transition: { duration: 1.85, repeat: Infinity, ease: 'easeInOut' },
        staticY: 0,
      };
    case 'idle':
    default:
      return {
        animate: {
          x: 0,
          y: [0, -5, 0],
          rotate: [0, -0.7, 0.4, 0],
        },
        transition: { duration: 3.6, repeat: Infinity, ease: 'easeInOut' },
        staticY: 0,
      };
  }
}

function resolveCoreIntensity(eyeMode: SentinelEyeMode, behavior: OrdisBehavior): number {
  if (behavior === 'doze') return 0.24;
  if (
    behavior === 'scan_beam' ||
    behavior === 'chatter_bob' ||
    behavior === 'spin_joy' ||
    behavior === 'alert_pulse' ||
    behavior === 'void_portal_out' ||
    behavior === 'void_portal_in'
  ) {
    return 1;
  }
  switch (eyeMode) {
    case 'docked':
      return 0.28;
    case 'idle':
      return 0.56;
    case 'attentive':
      return 0.82;
    case 'plat_spend':
      return 0.86;
    default:
      return 1;
  }
}

function SentinelDroneSvg({
  uid,
  size,
  mood,
  reactionKind,
  look,
  blinking,
  reduced,
  facing,
  behavior,
  dragInertia,
  talking = false,
}: {
  uid: string;
  size: number;
  mood: OrdisMood;
  reactionKind: OrdisReactionKind | null;
  look: OrdisAvatarLook;
  blinking: boolean;
  reduced: boolean;
  facing: OrdisFacing;
  behavior: OrdisBehavior;
  dragInertia: OrdisDragInertia;
  talking?: boolean;
}) {
  const eyeMode = resolveSentinelEyeMode(mood, reactionKind, behavior);
  const palette = resolveSentinelPalette(mood, eyeMode);
  const lidPose = resolveLidPose(eyeMode, behavior);
  const coreIntensity = resolveCoreIntensity(eyeMode, behavior);
  const activeLook = reduced || eyeMode === 'docked' || behavior === 'doze' ? ZERO_LOOK : look;
  const activeInertia = reduced ? ZERO_ORDIS_DRAG_INERTIA : dragInertia;
  const mirrorSign = facing === 'left' ? -1 : 1;
  const canBlink =
    eyeMode === 'idle' ||
    eyeMode === 'attentive' ||
    eyeMode === 'thinking' ||
    eyeMode === 'sparkle';
  const activeBlink = blinking && !reduced && canBlink;
  const showGlitchTear = (eyeMode === 'glitch' || eyeMode === 'kuva_spend') && !reduced;
  const showReadyHalo = mood === 'ready' && eyeMode !== 'glitch' && eyeMode !== 'kuva_spend';

  // 2.5D depth in 512×512 sprite space (`look.dx`/`dy` arrive in ±4.2 range):
  // `mirrorSign` compensates for horizontal `rotateY(180deg)` when facing left so
  // eyes, tilt, and drag secondary motion ALWAYS align with true screen directions!
  const behaviorTiltDeg =
    !reduced && behavior === 'scan_beam'
      ? 7.5
      : !reduced && behavior === 'patrol_hop'
        ? 5.5
        : !reduced && eyeMode === 'vitus_spend'
          ? -6.5
          : !reduced && eyeMode === 'plat_spend'
            ? 5.5
            : 0;
  const tiltDeg = Number(
    (
      activeLook.tiltDeg * 0.58 * mirrorSign +
      activeInertia.bodyTiltDeg * mirrorSign +
      behaviorTiltDeg
    ).toFixed(2),
  );
  const bodyDx = Number((-activeLook.dx * 0.18 * 5.12 * mirrorSign).toFixed(2));
  const bodyDy = Number((-activeLook.dy * 0.14 * 5.12).toFixed(2));
  const bodyDragRot = Number((activeInertia.cloakSwayDeg * mirrorSign).toFixed(2));
  const lidDx = Number(
    (activeLook.dx * 0.28 * 5.12 * mirrorSign + activeInertia.lidLagX * mirrorSign).toFixed(2),
  );
  const lidDy = Number((activeLook.dy * 0.2 * 5.12 + activeInertia.lidLagY).toFixed(2));
  const eyeDx = Number((activeLook.dx * 1.35 * mirrorSign).toFixed(2));
  const eyeDy = Number((activeLook.dy * 1.15).toFixed(2));

  const tiltStyle: CSSProperties = tiltDeg !== 0 ? { transform: `rotate(${tiltDeg}deg)` } : {};
  const bodyParallaxStyle: CSSProperties =
    bodyDx !== 0 || bodyDy !== 0 || bodyDragRot !== 0
      ? {
          transform: `translate3d(${bodyDx}px, ${bodyDy}px, 0) rotate(${bodyDragRot}deg)`,
        }
      : {};
  const lidParallaxStyle: CSSProperties =
    lidDx !== 0 || lidDy !== 0
      ? { transform: `translate3d(${lidDx}px, ${lidDy}px, 0)` }
      : {};
  const eyeTrackStyle: CSSProperties =
    eyeDx !== 0 || eyeDy !== 0
      ? { transform: `translate3d(${eyeDx}px, ${eyeDy}px, 0)` }
      : {};

  const classes = [
    'ordisAvatarSvg',
    'is-sentinel',
    `is-${mood}`,
    `is-eye-${eyeMode}`,
    behavior !== 'none' ? `is-behavior-${behavior}` : '',
    reactionKind ? `is-reacting is-react-${reactionKind}` : '',
    activeBlink ? 'is-blinking' : '',
    reduced ? 'is-reduced' : 'is-expressive',
  ]
    .filter(Boolean)
    .join(' ');

  const lidLayerContent = (
    <>
      {/* Transparent 512×512 spacer pins motion's fill-box origin to exact viewBox coords */}
      <rect x="0" y="0" width="512" height="512" fill="none" />

      {/* Authentic 3D-rendered upper domed Orokin lid + T-finial + curled golden ω lip
          (with static cyan crescents cleanly removed from both circular dark sockets) */}
      {sentinelLidUrl ? (
        <image
          href={sentinelLidUrl}
          x="0"
          y="0"
          width="512"
          height="512"
          preserveAspectRatio="xMidYMid meet"
        />
      ) : null}

      {/* Left live optical eye strictly clipped inside the real dark circular lens socket */}
      <g
        transform={`translate(${SENTINEL_LEFT_SOCKET.cx} ${SENTINEL_LEFT_SOCKET.cy}) rotate(${SENTINEL_LEFT_SOCKET.rotateDeg})`}
      >
        <g clipPath={`url(#${uid}-leftEyeClip)`}>
          <g className="ordisSentinelEyesTrack" style={eyeTrackStyle}>
            <g className="ordisSentinelEyeBlink">
              <SentinelSocketGlyph
                side="left"
                eyeMode={eyeMode}
                uid={uid}
                accent={palette.accent}
                accentHot={palette.accentHot}
              />
            </g>
          </g>
          {/* Subtle upper-left dark glass lens specular arc */}
          <path
            d="M-13.5 -9.5 A16 14.5 0 0 1 6.5 -14.5"
            stroke="#e4f9ff"
            strokeOpacity="0.16"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </g>
      </g>

      {/* Right live optical eye strictly clipped inside the 3/4-foreshortened circular socket */}
      <g
        transform={`translate(${SENTINEL_RIGHT_SOCKET.cx} ${SENTINEL_RIGHT_SOCKET.cy}) rotate(${SENTINEL_RIGHT_SOCKET.rotateDeg}) scale(${SENTINEL_RIGHT_SOCKET.scaleX} 1)`}
      >
        <g clipPath={`url(#${uid}-rightEyeClip)`}>
          <g className="ordisSentinelEyesTrack" style={eyeTrackStyle}>
            <g className="ordisSentinelEyeBlink">
              <SentinelSocketGlyph
                side="right"
                eyeMode={eyeMode}
                uid={uid}
                accent={palette.accent}
                accentHot={palette.accentHot}
              />
            </g>
          </g>
          <path
            d="M-12.5 -10 A15 14.5 0 0 1 6.5 -14.5"
            stroke="#e4f9ff"
            strokeOpacity="0.16"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </g>
      </g>

      {/* Volatile Ordan Karris RGB horizontal scan-tear strips across the lid */}
      {showGlitchTear && (
        <g className="ordisGlitchTearLayer" aria-hidden="true">
          <rect
            className="ordisGlitchBarCyan"
            x="148"
            y="58"
            width="214"
            height="8"
            rx="3"
            fill="#22d3ee"
            fillOpacity="0.72"
          />
          <rect
            className="ordisGlitchBarCrimson"
            x="132"
            y="92"
            width="246"
            height="10"
            rx="3"
            fill="#ff3355"
            fillOpacity="0.78"
          />
          <rect
            className="ordisGlitchBarWhite"
            x="164"
            y="128"
            width="188"
            height="6"
            rx="2"
            fill="#fff1f4"
            fillOpacity="0.7"
          />
        </g>
      )}
    </>
  );

  return (
    <svg
      viewBox="0 0 512 512"
      width={size}
      height={size}
      className={classes}
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={`${uid}-sHalo`} cx="50%" cy="52%" r="50%">
          <stop offset="0%" stopColor={palette.halo} stopOpacity={palette.haloOpacity} />
          <stop offset="56%" stopColor={palette.halo} stopOpacity={palette.haloOpacity * 0.34} />
          <stop offset="100%" stopColor={palette.halo} stopOpacity="0" />
        </radialGradient>

        <radialGradient id={`${uid}-eyeBloom`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.accent} stopOpacity="0.72" />
          <stop offset="52%" stopColor={palette.accent} stopOpacity="0.28" />
          <stop offset="100%" stopColor={palette.accent} stopOpacity="0" />
        </radialGradient>

        <radialGradient id={`${uid}-cavitySpill`} cx="50%" cy="62%" r="54%">
          <stop offset="0%" stopColor={palette.accentHot} stopOpacity="0.82" />
          <stop offset="34%" stopColor={palette.cavityGlow} stopOpacity="0.58" />
          <stop offset="72%" stopColor={palette.cavityGold} stopOpacity="0.2" />
          <stop offset="100%" stopColor={palette.cavityGlow} stopOpacity="0" />
        </radialGradient>

        <linearGradient id={`${uid}-cavityUpbeam`} x1="50%" y1="100%" x2="50%" y2="0%">
          <stop offset="0%" stopColor={palette.cavityGlow} stopOpacity="0.56" />
          <stop offset="58%" stopColor={palette.cavityGold} stopOpacity="0.18" />
          <stop offset="100%" stopColor={palette.cavityGlow} stopOpacity="0" />
        </linearGradient>

        <radialGradient id={`${uid}-chestLedBloom`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.accentHot} stopOpacity="0.95" />
          <stop offset="42%" stopColor={palette.accent} stopOpacity="0.65" />
          <stop offset="100%" stopColor={palette.accent} stopOpacity="0" />
        </radialGradient>

        <radialGradient id={`${uid}-antigravMist`} cx="50%" cy="40%" r="54%">
          <stop offset="0%" stopColor={palette.antigrav} stopOpacity="0.46" />
          <stop offset="55%" stopColor={palette.antigrav} stopOpacity="0.16" />
          <stop offset="100%" stopColor={palette.antigrav} stopOpacity="0" />
        </radialGradient>

        <clipPath id={`${uid}-leftEyeClip`}>
          <ellipse cx="0" cy="0" rx={SENTINEL_LEFT_SOCKET.rx} ry={SENTINEL_LEFT_SOCKET.ry} />
        </clipPath>

        <clipPath id={`${uid}-rightEyeClip`}>
          <ellipse cx="0" cy="0" rx={SENTINEL_RIGHT_SOCKET.rx} ry={SENTINEL_RIGHT_SOCKET.ry} />
        </clipPath>
      </defs>

      {/* Layer 0 — Subtle Ambient Halo & Ready Arc (never obscures the real sprite) */}
      <g className="ordisSentinelHalo" opacity={palette.bodyOpacity}>
        <ellipse cx="256" cy="264" rx="206" ry="228" fill={`url(#${uid}-sHalo)`} />
      </g>

      {showReadyHalo && (
        <g className="ordisSentinelReadyArc" aria-hidden="true">
          <path
            d="M126 98 A150 112 0 0 1 386 98"
            stroke="#e6c27a"
            strokeWidth="4.5"
            strokeOpacity="0.56"
            strokeLinecap="round"
            strokeDasharray="64 26 32 26"
          />
          <path
            d="M158 72 A122 86 0 0 1 354 72"
            stroke={palette.accent}
            strokeWidth="3.5"
            strokeOpacity="0.48"
            strokeLinecap="round"
          />
        </g>
      )}

      <g className="ordisSentinelTiltGroup" style={tiltStyle} opacity={palette.bodyOpacity}>
        {/* Layer 1 & Layer 2 — Lower Split Cloak Body + Live Chest Core Glow */}
        <g className="ordisSentinelBodyParallax" style={bodyParallaxStyle}>
          <g className="ordisSentinelBodySway">
            {/* Subtle cyan antigrav shimmer beneath the twin pointed bottom cloak tips */}
            <g className="ordisSentinelAntigrav">
              <ellipse cx="254" cy="486" rx="76" ry="22" fill={`url(#${uid}-antigravMist)`} />
              <ellipse
                className="ordisSentinelFieldRing"
                cx="254"
                cy="492"
                rx="54"
                ry="9"
                stroke={palette.antigrav}
                strokeOpacity="0.46"
                strokeWidth="3"
              />
            </g>

            {/* Authentic 3D-rendered lower split twin-pointed cloak body + dark collar + chest core */}
            {sentinelBodyUrl ? (
              <image
                href={sentinelBodyUrl}
                x="0"
                y="0"
                width="512"
                height="512"
                preserveAspectRatio="xMidYMid meet"
              />
            ) : null}

            {/* Layer 2 — Live Chest Core Glow & Collar Cavity Light Spill */}
            <g className="ordisSentinelCoreLayer" opacity={coreIntensity}>
              <g className="ordisSentinelChestCore">
                {/* Soft upward vertical light spill inside the dark hollow collar cavity
                    (revealed whenever the floating Orokin lid lifts open!) */}
                <path
                  d="M174 176 L204 126 L332 126 L358 176 Z"
                  fill={`url(#${uid}-cavityUpbeam)`}
                  opacity={
                    eyeMode === 'happy' ||
                    eyeMode === 'thinking' ||
                    eyeMode === 'sparkle' ||
                    eyeMode === 'alert' ||
                    eyeMode === 'scan' ||
                    eyeMode === 'void_jump' ||
                    eyeMode === 'endo_spend' ||
                    eyeMode === 'vitus_spend' ||
                    eyeMode === 'aya_exchange' ||
                    eyeMode === 'kuva_spend' ||
                    eyeMode === 'glitch'
                      ? 0.92
                      : eyeMode === 'attentive'
                        ? 0.52
                        : eyeMode === 'plat_spend'
                          ? 0.14
                          : 0.22
                  }
                />
                <ellipse
                  cx="268"
                  cy="170"
                  rx="92"
                  ry="22"
                  fill={`url(#${uid}-cavitySpill)`}
                  opacity={eyeMode === 'docked' ? 0.25 : 0.72}
                />

                {/* Soft overall chest core atmospheric glow centered at (285, 248) */}
                <ellipse
                  cx="285"
                  cy="248"
                  rx="48"
                  ry="32"
                  fill={`url(#${uid}-chestLedBloom)`}
                  opacity={eyeMode === 'docked' ? 0.28 : talking ? 0.94 : 0.56}
                />

                {/* Exact pixel-measured glowing chest LED blooms:
                    Left (258, 248), Top-Center (284, 238), Bottom-Center (282, 255), Right (312, 240) */}
                <ellipse
                  className="ordisSentinelIndicator is-a"
                  cx="258"
                  cy="248"
                  rx="11"
                  ry="8"
                  fill={`url(#${uid}-chestLedBloom)`}
                />
                <ellipse
                  className="ordisSentinelIndicator is-b"
                  cx="284"
                  cy="238"
                  rx="14"
                  ry="7.5"
                  fill={`url(#${uid}-chestLedBloom)`}
                />
                <ellipse
                  className="ordisSentinelIndicator is-b"
                  cx="282"
                  cy="255"
                  rx="19"
                  ry="8.5"
                  fill={`url(#${uid}-chestLedBloom)`}
                />
                <ellipse
                  className="ordisSentinelIndicator is-c"
                  cx="312"
                  cy="240"
                  rx="11.5"
                  ry="8.5"
                  fill={`url(#${uid}-chestLedBloom)`}
                />
              </g>
            </g>
          </g>
        </g>

        {/* Layer 3 — Articulated Floating Orokin Lid + Live Optical Eyes */}
        <g className="ordisSentinelLidParallax" style={lidParallaxStyle}>
          <g
            className="ordisSentinelLid"
            style={
              reduced && lidPose.staticY !== 0
                ? { transform: `translate3d(0, ${lidPose.staticY}px, 0)` }
                : undefined
            }
          >
            {lidLayerContent}
          </g>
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
  facing,
  behavior,
  dragInertia,
}: {
  uid: string;
  size: number;
  mood: OrdisMood;
  reactionKind: OrdisReactionKind | null;
  look: OrdisAvatarLook;
  blinking: boolean;
  reduced: boolean;
  facing: OrdisFacing;
  behavior: OrdisBehavior;
  dragInertia: OrdisDragInertia;
}) {
  const effectiveMood: OrdisMood =
    behavior === 'doze' && mood === 'idle' && !reactionKind
      ? 'docked'
      : behavior === 'scan_beam' && mood === 'idle'
        ? 'thinking'
        : behavior === 'spin_joy'
          ? 'happy'
          : mood;
  const palette = resolveCubePalette(effectiveMood, reactionKind, behavior);

  const activeLook = reduced || effectiveMood === 'docked' ? ZERO_LOOK : look;
  const activeInertia = reduced ? ZERO_ORDIS_DRAG_INERTIA : dragInertia;
  const mirrorSign = facing === 'left' ? -1 : 1;
  const activeFlicker = blinking && !reduced && effectiveMood !== 'docked';
  const isGlitch = effectiveMood === 'glitch' || reactionKind === 'kuva_spend';
  const isDozing = (behavior === 'doze' || effectiveMood === 'docked') && !reactionKind;
  const showActiveWaves =
    effectiveMood === 'thinking' ||
    effectiveMood === 'ready' ||
    effectiveMood === 'curious' ||
    behavior === 'chatter_bob' ||
    behavior === 'scan_beam' ||
    behavior === 'alert_pulse' ||
    behavior === 'void_portal_out' ||
    behavior === 'void_portal_in' ||
    reactionKind !== null;
  const showScanSweep =
    (effectiveMood === 'thinking' ||
      behavior === 'scan_beam' ||
      reactionKind === 'endo_spend') &&
    !reduced;
  const showGlitchBars = isGlitch && !reduced;
  const showHappyGlint =
    effectiveMood === 'happy' ||
    behavior === 'spin_joy' ||
    reactionKind === 'plat_gain' ||
    reactionKind === 'endo_gain' ||
    reactionKind === 'vitus_gain' ||
    reactionKind === 'kuva_gain' ||
    reactionKind === 'vitus_spend' ||
    reactionKind === 'aya_exchange';

  // Exact pixel-measured center of DE's official NpcOrdis.png bright plasma core in 100×100 space:
  // core = (50.4, 45.8), outer diamond apexes: Top (50.4, 9.2), Right (91.2, 50), Bottom (50.4, 91.6), Left (9, 50)
  const coreX = 50.4;
  const coreY = 45.8;
  const diamondClipPath = 'M50.4 9.2 L91.2 50 L50.4 91.6 L9 50 Z';

  // 3D cursor tilt/parallax + drag inertia + reaction attitude tilt
  const reactionTiltDeg =
    !reduced && reactionKind === 'vitus_spend'
      ? -6
      : !reduced && reactionKind === 'plat_spend'
        ? 5.5
        : !reduced && behavior === 'scan_beam'
          ? 6
          : 0;
  const tiltDeg = !reduced
    ? Number(
        (
          (activeLook.tiltDeg * 0.62 + activeInertia.bodyTiltDeg * 0.72) * mirrorSign +
          reactionTiltDeg
        ).toFixed(2),
      )
    : 0;
  const spriteDx = !reduced
    ? Number((activeLook.dx * 0.36 * mirrorSign + activeInertia.lidLagX * 0.1 * mirrorSign).toFixed(2))
    : 0;
  const spriteDy = !reduced
    ? Number((activeLook.dy * 0.32 + activeInertia.lidLagY * 0.1).toFixed(2))
    : 0;
  const coreDx = !reduced ? Number((activeLook.dx * 0.58 * mirrorSign).toFixed(2)) : 0;
  const coreDy = !reduced ? Number((activeLook.dy * 0.58).toFixed(2)) : 0;

  const tiltStyle: CSSProperties =
    tiltDeg !== 0 || spriteDx !== 0 || spriteDy !== 0
      ? {
          transform: `translate3d(${spriteDx}px, ${spriteDy}px, 0) rotate(${tiltDeg}deg)`,
        }
      : {};

  const coreParallaxStyle: CSSProperties =
    coreDx !== 0 || coreDy !== 0
      ? { transform: `translate3d(${coreDx}px, ${coreDy}px, 0)` }
      : {};

  const classes = [
    'ordisAvatarSvg',
    'is-cephalon',
    `is-${effectiveMood}`,
    palette.isDanger ? 'is-glitch' : '',
    behavior !== 'none' ? `is-behavior-${behavior}` : '',
    reactionKind ? `is-reacting is-react-${reactionKind}` : '',
    activeFlicker ? 'is-flickering' : '',
    reduced ? 'is-reduced' : 'is-expressive',
  ]
    .filter(Boolean)
    .join(' ');

  // Live optical core bloom strength — subtle enhancement over DE's blazing white-cyan core in idle,
  // dramatic color-shifted surge during reactions / glitch / speech!
  const coreOverlayOpacity = isDozing
    ? 0.2
    : palette.isDanger
      ? 0.92
      : palette.isAlert || palette.isVoidJump
        ? 0.9
        : palette.isAmberDim
          ? 0.76
          : palette.isForge || palette.isArbiter || palette.isVoid
            ? 0.86
            : showActiveWaves
              ? 0.62
              : 0.38;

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
        {/* Soft weightless holographic aura behind DE's official standing diamond */}
        <radialGradient id={`${uid}-halo`} cx="50%" cy="48%" r="50%">
          <stop offset="0%" stopColor={palette.halo} stopOpacity={palette.haloOpacity} />
          <stop offset="56%" stopColor={palette.halo} stopOpacity={palette.haloOpacity * 0.34} />
          <stop offset="100%" stopColor={palette.halo} stopOpacity="0" />
        </radialGradient>

        {/* Live pulsing center optical core bloom aligned to (50.4, 45.8) */}
        <radialGradient id={`${uid}-coreBloom`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.coreInner} stopOpacity="0.96" />
          <stop offset="32%" stopColor={palette.coreMid} stopOpacity="0.72" />
          <stop offset="68%" stopColor={palette.coreOuter} stopOpacity="0.28" />
          <stop offset="100%" stopColor={palette.coreOuter} stopOpacity="0" />
        </radialGradient>

        {/* Subtle horizontal plasma wing energy shimmer */}
        <radialGradient id={`${uid}-plasmaShimmer`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.plasmaTint} stopOpacity="0.34" />
          <stop offset="60%" stopColor={palette.plasmaTint} stopOpacity="0.14" />
          <stop offset="100%" stopColor={palette.plasmaTint} stopOpacity="0" />
        </radialGradient>

        {/* Vertical Light Scan Sweep (thinking / scan_beam / endo_spend) */}
        <linearGradient id={`${uid}-scanSweep`} x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
          <stop offset="46%" stopColor={palette.waveInner} stopOpacity="0.48" />
          <stop offset="56%" stopColor="#ffffff" stopOpacity="0.78" />
          <stop offset="100%" stopColor={palette.coreOuter} stopOpacity="0" />
        </linearGradient>

        <clipPath id={`${uid}-diamondClip`}>
          <path d={diamondClipPath} />
        </clipPath>
      </defs>

      {/* Layer 1: Mood & Reaction-Adaptive Ambient Hologram Halo */}
      <g className="ordisCubeHalo" opacity={palette.cubeOpacity}>
        <circle cx={coreX} cy="49" r="46" fill={`url(#${uid}-halo)`} />
      </g>

      {/* Layer 2: Concentric Warframe Cephalon Speaking / Data Wave Rings (Tier 2 animated) */}
      {!reduced && (
        <g
          className={'ordisRadioWaves' + (showActiveWaves ? ' is-active' : '')}
          opacity={isDozing ? 0.16 : showActiveWaves ? 0.92 : 0.38}
          aria-hidden="true"
        >
          <circle
            className="ordisDiamondDataArc"
            cx={coreX}
            cy="50"
            r="44.5"
            stroke={palette.waveOuter}
            strokeWidth="0.95"
            strokeOpacity={showActiveWaves ? '0.68' : '0.28'}
            strokeDasharray={palette.isDanger ? '10 6 4 6' : '16 9 6 9'}
            strokeLinecap="round"
          />
          <path
            className="ordisRadioWaveInner"
            d="M50.4 4.2 L94.8 50 L50.4 95.8 L6 50 Z"
            stroke={palette.waveInner}
            strokeWidth={palette.isDanger || palette.isForge ? '1.35' : '1.05'}
            strokeOpacity={showActiveWaves ? '0.68' : '0.22'}
            strokeLinejoin="round"
          />
          {showActiveWaves && (
            <path
              className="ordisRadioWaveOuter"
              d="M12.5 33 A43 43 0 0 0 12.5 67 M88.3 33 A43 43 0 0 1 88.3 67"
              stroke={palette.waveOuter}
              strokeWidth="1.25"
              strokeOpacity="0.7"
              strokeLinecap="round"
            />
          )}
        </g>
      )}

      {/* Layer 3: Official Warframe DE Classic Blue Diamond Ordis (`NpcOrdis.png`) + Live VFX */}
      <g className="ordisCubeTiltGroup" style={tiltStyle} opacity={palette.cubeOpacity}>
        {/* Authentic DE Public Export standing crystalline blue diamond, beveled silver edges,
            hairline cracks, blazing white-cyan core & swirling horizontal plasma wings */}
        {classicDiamondUrl ? (
          <image
            href={classicDiamondUrl}
            x="0"
            y="0"
            width="100"
            height="100"
            preserveAspectRatio="xMidYMid meet"
          />
        ) : null}

        {/* Reduced-motion mode stops here: crystal-clear static official DE sprite, zero VFX loops */}
        {!reduced && (
          <>
            {/* Subtle living plasma ring shimmer aligned with DE's horizontal energy wings */}
            <ellipse
              className="ordisCubePlasmaShimmer"
              cx={coreX}
              cy={coreY + 1.5}
              rx="41"
              ry="14.5"
              fill={`url(#${uid}-plasmaShimmer)`}
            />

            {/* Live pulsing center optical core bloom (color-adaptive per mood & economy reaction) */}
            <g className="ordisCubeCoreParallax" style={coreParallaxStyle}>
              <g className="ordisCubeCorePulse" opacity={coreOverlayOpacity}>
                <ellipse
                  cx={coreX}
                  cy={coreY}
                  rx={palette.isDanger || palette.isForge || palette.isAlert || palette.isVoidJump ? 23.5 : 18.5}
                  ry={palette.isDanger || palette.isForge || palette.isAlert || palette.isVoidJump ? 23.5 : 18.5}
                  fill={`url(#${uid}-coreBloom)`}
                />
                {palette.isAlert && (
                  <>
                    <path
                      d={`M${coreX} ${coreY - 15.5} L${coreX + 14.5} ${coreY} L${coreX} ${coreY + 15.5} L${coreX - 14.5} ${coreY} Z`}
                      stroke="#f5de9e"
                      strokeWidth="1.5"
                      strokeOpacity="0.94"
                      strokeLinejoin="round"
                    />
                    <path
                      className="ordisHappyStarburst"
                      d={`M${coreX} ${coreY - 13} L${coreX + 2.4} ${coreY - 2.4} L${coreX + 13} ${coreY} L${coreX + 2.4} ${coreY + 2.4} L${coreX} ${coreY + 13} L${coreX - 2.4} ${coreY + 2.4} L${coreX - 13} ${coreY} L${coreX - 2.4} ${coreY - 2.4} Z`}
                      fill="#fffbeb"
                      fillOpacity="0.96"
                    />
                  </>
                )}
                {palette.isVoidJump && (
                  <>
                    <path
                      d={`M${coreX} ${coreY - 17} L${coreX + 10.5} ${coreY} L${coreX} ${coreY + 17} L${coreX - 10.5} ${coreY} Z`}
                      stroke="#8ef4ff"
                      strokeWidth="1.3"
                      strokeOpacity="0.88"
                      strokeLinejoin="round"
                    />
                    <path
                      d={`M${coreX} ${coreY - 14} L${coreX + 1.8} ${coreY - 2} L${coreX + 9.5} ${coreY} L${coreX + 1.8} ${coreY + 2} L${coreX} ${coreY + 14} L${coreX - 1.8} ${coreY + 2} L${coreX - 9.5} ${coreY} L${coreX - 1.8} ${coreY - 2} Z`}
                      fill="#ffffff"
                      fillOpacity="0.96"
                    />
                  </>
                )}
                {behavior === 'scan_beam' && !palette.isDanger && !palette.isAlert && !palette.isVoidJump && (
                  <path
                    d={`M${coreX} ${coreY - 12.5} L${coreX + 12.5} ${coreY} L${coreX} ${coreY + 12.5} L${coreX - 12.5} ${coreY} Z`}
                    stroke="#f2d594"
                    strokeWidth="1.3"
                    strokeOpacity="0.88"
                    strokeLinejoin="round"
                  />
                )}
                {palette.isForge && (
                  <path
                    d={`M${coreX} ${coreY - 14} L${coreX + 14} ${coreY} L${coreX} ${coreY + 14} L${coreX - 14} ${coreY} Z`}
                    stroke="#00e5ff"
                    strokeWidth="1.4"
                    strokeOpacity="0.92"
                    strokeLinejoin="round"
                  />
                )}
                {palette.isArbiter && (
                  <path
                    d={`M${coreX} ${coreY - 16} L${coreX + 15} ${coreY} L${coreX} ${coreY + 16} L${coreX - 15} ${coreY} Z`}
                    stroke="#fef3c7"
                    strokeWidth="1.35"
                    strokeOpacity="0.9"
                    strokeLinejoin="round"
                  />
                )}
                {showHappyGlint && (
                  <path
                    className="ordisHappyStarburst"
                    d={`M${coreX} ${coreY - 12.5} L${coreX + 2.2} ${coreY - 2.2} L${coreX + 12.5} ${coreY} L${coreX + 2.2} ${coreY + 2.2} L${coreX} ${coreY + 12.5} L${coreX - 2.2} ${coreY + 2.2} L${coreX - 12.5} ${coreY} L${coreX - 2.2} ${coreY - 2.2} Z`}
                    fill="#fffbeb"
                    fillOpacity="0.92"
                  />
                )}
              </g>
            </g>

            {/* Clipped Vertical Holographic Scan Sweep on thinking / scan_beam / endo_spend */}
            {showScanSweep && (
              <g clipPath={`url(#${uid}-diamondClip)`}>
                <rect
                  className="ordisScanSweepBand"
                  x="8"
                  y="6"
                  width="85"
                  height="22"
                  fill={`url(#${uid}-scanSweep)`}
                />
              </g>
            )}

            {/* Dramatic Crimson Fracture Crack Flare tracing DE's crystalline cracks
                on Glitch / Kuva Spend (and Electric-Cyan surge on Endo Spend) */}
            {(palette.isDanger || palette.isForge) && (
              <g className="ordisCubeCrackFlare" clipPath={`url(#${uid}-diamondClip)`}>
                {/* Primary upper-left to bottom-center hairline fracture */}
                <path
                  d="M41.5 19.5 L49.5 34 L53.5 46 L46.5 64 L50.4 89"
                  stroke={palette.crackGlow}
                  strokeWidth="3.2"
                  strokeOpacity="0.72"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M41.5 19.5 L49.5 34 L53.5 46 L46.5 64 L50.4 89"
                  stroke={palette.coreInner}
                  strokeWidth="1.2"
                  strokeOpacity="0.95"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {/* Lower-right crystalline shatter web */}
                <path
                  d="M50.4 45.8 L63.5 52.5 L72 67.5 M46.5 64 L61 70.5 L77.5 63.5 M27 65 L40.5 61 L48 73"
                  stroke={palette.crackGlow}
                  strokeWidth="2.4"
                  strokeOpacity="0.68"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M50.4 45.8 L63.5 52.5 L72 67.5 M46.5 64 L61 70.5 L77.5 63.5"
                  stroke={palette.coreInner}
                  strokeWidth="0.95"
                  strokeOpacity="0.92"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            )}

            {/* Volatile Ordan Karris / Kuva Overload RGB Horizontal Scan-Tear Slices */}
            {showGlitchBars && (
              <g className="ordisGlitchTearLayer" aria-hidden="true">
                <rect
                  className="ordisGlitchBarCyan"
                  x="11"
                  y="31"
                  width="78"
                  height="2.5"
                  rx="1"
                  fill="#22d3ee"
                  fillOpacity="0.84"
                />
                <rect
                  className="ordisGlitchBarCrimson"
                  x="13"
                  y="47"
                  width="74"
                  height="3.4"
                  rx="1"
                  fill="#ff2442"
                  fillOpacity="0.92"
                />
                <rect
                  className="ordisGlitchBarWhite"
                  x="21"
                  y="63"
                  width="58"
                  height="2"
                  rx="0.9"
                  fill="#fff1f4"
                  fillOpacity="0.86"
                />
              </g>
            )}
          </>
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
  facing = 'right',
  behavior = 'none',
  dragInertia = ZERO_ORDIS_DRAG_INERTIA,
  flightVelocity = null,
  diveTiltOverride = null,
  turnXOverride = null,
  talking = false,
  voiceLevel,
  glitchVoice,
  propKind = 0,
  valence,
  energy,
  beatOnset,
  onPartInteract,
  useRive = false,
  spinNonce = 0,
  className,
}: OrdisAvatarProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^A-Za-z0-9_-]/g, '');
  const effectiveBehavior: OrdisBehavior = reduced ? 'none' : behavior;
  const effectiveInertia = reduced ? ZERO_ORDIS_DRAG_INERTIA : dragInertia;
  const riveActive = useRive && appearance === 'sentinel';

  const sentinelSvg = (
    <span
      className="ordisAvatarSvgFallbackFlip"
      style={facing === 'left' ? { transform: 'scaleX(-1)' } : undefined}
    >
      <SentinelDroneSvg
        uid={uid}
        size={size}
        mood={mood}
        reactionKind={reactionKind}
        look={look}
        blinking={blinking}
        reduced={reduced}
        facing={facing}
        behavior={effectiveBehavior}
        dragInertia={effectiveInertia}
        talking={talking}
      />
    </span>
  );

  const avatarContent =
    appearance === 'cephalon' ? (
      <CephalonCubeSvg
        uid={uid}
        size={size}
        mood={mood}
        reactionKind={reactionKind}
        look={look}
        blinking={blinking}
        reduced={reduced}
        facing={facing}
        behavior={effectiveBehavior}
        dragInertia={effectiveInertia}
      />
    ) : riveActive ? (
      <OrdisRiveAvatar
        size={size}
        mood={mood}
        reactionKind={reactionKind}
        look={look}
        blinking={blinking}
        reduced={reduced}
        facing={facing}
        behavior={effectiveBehavior}
        dragInertia={effectiveInertia}
        flightVelocity={flightVelocity}
        diveTiltOverride={diveTiltOverride}
        turnXOverride={turnXOverride}
        talking={talking}
        voiceLevel={voiceLevel}
        glitchVoice={glitchVoice}
        propKind={propKind}
        valence={valence}
        energy={energy}
        beatOnset={beatOnset}
        onPartInteract={onPartInteract}
        fallback={sentinelSvg}
      />
    ) : (
      sentinelSvg
    );

  const stageClass = [
    'ordisAvatarStage',
    `is-facing-${facing}`,
    effectiveBehavior !== 'none' ? `is-behavior-${effectiveBehavior}` : '',
    reduced ? 'is-reduced' : 'is-expressive',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const targetRotateY =
    riveActive
      ? 0
      : appearance === 'sentinel'
        ? spinNonce * 360
        : (facing === 'left' ? 180 : 0) + spinNonce * 360;

  const isGainReaction =
    reactionKind === 'plat_gain' ||
    reactionKind === 'endo_gain' ||
    reactionKind === 'vitus_gain' ||
    reactionKind === 'kuva_gain';

  const stageAnimate =
    !riveActive && effectiveBehavior === 'void_portal_out'
      ? {
          rotateY: targetRotateY,
          rotate: 0,
          x: 0,
          y: [0, -2, 0],
          scale: 1,
          scaleX: [1, 0.56, 0.04],
          scaleY: [1, 1.14, 0.36],
          opacity: [1, 0.94, 0],
        }
      : !riveActive && effectiveBehavior === 'void_portal_in'
        ? {
            rotateY: targetRotateY,
            rotate: 0,
            x: 0,
            y: [4, -4, 1, 0],
            scale: 1,
            scaleX: [0.04, 1.08, 0.98, 1],
            scaleY: [0.38, 1.06, 0.99, 1],
            opacity: [0, 1, 1, 1],
          }
        : effectiveBehavior === 'alert_pulse'
          ? {
              rotateY: targetRotateY,
              rotate: [0, -3.5, 2.2, 0, -2.2, 0],
              x: 0,
              y: [0, -7, -1, 0, -5, 0],
              scale: [1, 1.05, 1, 1, 1.03, 1],
              scaleX: 1,
              scaleY: 1,
              opacity: 1,
            }
          : effectiveBehavior === 'scan_beam'
            ? {
                rotateY: targetRotateY,
                rotate: 0,
                x: 0,
                y: [0, 0, -5, 0],
                scale: [1, 1, 1.04, 1],
                scaleX: 1,
                scaleY: 1,
                opacity: 1,
              }
            : !riveActive && effectiveBehavior === 'spin_joy'
              ? {
                  rotateY: targetRotateY,
                  rotate: 0,
                  x: 0,
                  y: [0, -7, 0],
                  scale: [1, 1.06, 1],
                  scaleX: 1,
                  scaleY: 1,
                  opacity: 1,
                }
              : !riveActive && effectiveBehavior === 'startle_wake'
                ? {
                    rotateY: targetRotateY,
                    rotate: 0,
                    x: 0,
                    y: [0, -10, 1.5, 0],
                    scale: [1, 1.08, 0.96, 1],
                    scaleX: 1,
                    scaleY: 1,
                    opacity: 1,
                  }
                : isGainReaction
                  ? {
                      rotateY: targetRotateY,
                      rotate: 0,
                      x: 0,
                      y: [0, -11, -2, -8, 0],
                      scale: [1, 1.09, 0.98, 1.05, 1],
                      scaleX: 1,
                      scaleY: 1,
                      opacity: 1,
                    }
                  : reactionKind === 'plat_spend'
                    ? {
                        rotateY: targetRotateY,
                        rotate: 0,
                        x: [0, -4.5, 4, -2.5, 0],
                        y: [0, 8, 5.5, 7, 3.5],
                        scale: [1, 0.92, 0.95, 0.93, 0.96],
                        scaleX: 1,
                        scaleY: 1,
                        opacity: 1,
                      }
                    : reactionKind === 'endo_spend'
                      ? {
                          rotateY: targetRotateY,
                          rotate: 0,
                          x: 0,
                          y: [0, -4, -7, -4, -2],
                          scale: [1, 1.04, 1.08, 1.03, 1.02],
                          scaleX: 1,
                          scaleY: 1,
                          opacity: 1,
                        }
                      : reactionKind === 'kuva_spend'
                        ? {
                            rotateY: targetRotateY,
                            rotate: 0,
                            x: [0, -5, 5, -4, 4, -2.5, 0],
                            y: [0, -2.5, 2.5, -2, 2, -1, 0],
                            scale: [1, 1.06, 0.96, 1.05, 0.98, 1.03, 1],
                            scaleX: 1,
                            scaleY: 1,
                            opacity: 1,
                          }
                        : reactionKind === 'vitus_spend'
                          ? {
                              rotateY: targetRotateY,
                              rotate: 0,
                              x: 0,
                              y: [0, -6, -10, -6, -3],
                              scale: [1, 1.04, 1.06, 1.03, 1.01],
                              scaleX: 1,
                              scaleY: 1,
                              opacity: 1,
                            }
                          : reactionKind === 'ducat_spend'
                            ? {
                                rotateY: targetRotateY,
                                rotate: 0,
                                x: [0, 5, -2, 3, 0],
                                y: [0, -3.5, 1, -2, 0],
                                scale: [1, 1.04, 0.99, 1.02, 1],
                                scaleX: 1,
                                scaleY: 1,
                                opacity: 1,
                              }
                            : reactionKind === 'aya_exchange'
                              ? {
                                  rotateY: targetRotateY,
                                  rotate: 0,
                                  x: 0,
                                  y: [0, 3, -9, -4, 0],
                                  scale: [1, 0.92, 1.1, 1.03, 1],
                                  scaleX: 1,
                                  scaleY: 1,
                                  opacity: 1,
                                }
                              : {
                                  rotateY: targetRotateY,
                                  rotate: 0,
                                  x: 0,
                                  y: 0,
                                  scale: 1,
                                  scaleX: 1,
                                  scaleY: 1,
                                  opacity: 1,
                                };

  const stageTransition =
    effectiveBehavior === 'void_portal_out'
      ? { duration: 0.58, times: [0, 0.34, 1], ease: 'easeIn' as const }
      : effectiveBehavior === 'void_portal_in'
        ? { duration: 0.62, times: [0, 0.42, 0.78, 1], ease: [0.16, 1, 0.3, 1] as const }
        : effectiveBehavior === 'alert_pulse'
          ? { duration: 1.65, times: [0, 0.14, 0.34, 0.52, 0.72, 1], ease: [0.22, 1, 0.36, 1] as const }
          : effectiveBehavior === 'scan_beam'
            ? { duration: 1.45, times: [0, 0.58, 0.68, 1], ease: 'easeOut' as const }
            : effectiveBehavior === 'spin_joy'
              ? { duration: 0.92, ease: [0.22, 1, 0.36, 1] as const }
              : effectiveBehavior === 'startle_wake'
                ? { duration: 0.58, ease: 'easeOut' as const }
                : isGainReaction
                  ? { duration: 0.88, ease: [0.22, 1, 0.36, 1] as const }
                  : reactionKind === 'plat_spend'
                    ? { duration: 0.72, ease: 'easeOut' as const }
                    : reactionKind === 'endo_spend'
                      ? { duration: 0.86, ease: 'easeInOut' as const }
                      : reactionKind === 'kuva_spend'
                        ? { duration: 0.52, repeat: 2, ease: 'linear' as const }
                        : reactionKind === 'vitus_spend'
                          ? { duration: 1.05, ease: 'easeInOut' as const }
                          : reactionKind === 'ducat_spend'
                            ? { duration: 0.84, ease: 'easeInOut' as const }
                            : reactionKind === 'aya_exchange'
                              ? { duration: 1.05, times: [0, 0.34, 0.56, 0.8, 1], ease: [0.22, 1, 0.36, 1] as const }
                              : { duration: 0.38, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <span
      className={stageClass}
      style={{ width: size, height: size }}
      data-facing={facing}
      data-behavior={effectiveBehavior}
      aria-hidden="true"
    >
      {/* 3D Facing & Spin / Startle / Portal / Alert / Reaction Wrapper (strictly GPU transform; badges & glyphs stay outside) */}
      {reduced ? (
        <span
          className="ordisAvatarFacingWrap"
          style={
            appearance !== 'sentinel' && facing === 'left'
              ? { transform: 'scaleX(-1)' }
              : undefined
          }
        >
          {avatarContent}
        </span>
      ) : (
        <m.span
          className="ordisAvatarFacingWrap"
          initial={false}
          animate={stageAnimate}
          transition={stageTransition}
        >
          {avatarContent}
        </m.span>
      )}

      {/* Non-mirrored Doze telemetry glyphs (never mirrored even when facing='left') */}
      {!reduced && effectiveBehavior === 'doze' && (
        <span className="ordisDozeGlyphs" aria-hidden="true">
          <span className="ordisDozeZ is-small">z</span>
          <span className="ordisDozeZ is-large">Z</span>
        </span>
      )}
    </span>
  );
}
