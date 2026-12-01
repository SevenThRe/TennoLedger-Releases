import { useId, type CSSProperties } from 'react';
import type { OrdisMood } from './ordisModel';
import type { OrdisReactionKind } from './ordisReactionModel';

export type OrdisAvatarLook = {
  dx: number;
  dy: number;
  tiltDeg: number;
};

export type OrdisAvatarProps = {
  size?: number;
  mood: OrdisMood;
  reactionKind?: OrdisReactionKind | null;
  look?: OrdisAvatarLook;
  blinking?: boolean;
  reduced?: boolean;
  className?: string;
};

const ZERO_LOOK: OrdisAvatarLook = { dx: 0, dy: 0, tiltDeg: 0 };

function moodPalette(mood: OrdisMood) {
  switch (mood) {
    case 'ready':
      return {
        coreInner: '#fef3c7',
        coreMid: '#6ee7b7',
        coreOuter: '#14b8a6',
        halo: '#e6c27a',
        ring: '#6ee7b7',
        seam: '#e6c27a',
        pupil: '#062b26',
        sparkle: '#fff8dc',
      };
    case 'thinking':
      return {
        coreInner: '#e0f2fe',
        coreMid: '#38bdf8',
        coreOuter: '#6366f1',
        halo: '#38bdf8',
        ring: '#818cf8',
        seam: '#38bdf8',
        pupil: '#0c1a3a',
        sparkle: '#e0f2fe',
      };
    case 'glitch':
      return {
        coreInner: '#ffe4e6',
        coreMid: '#ff4d6d',
        coreOuter: '#9f1239',
        halo: '#ff4d6d',
        ring: '#22d3ee',
        seam: '#ff4d6d',
        pupil: '#2a0510',
        sparkle: '#67e8f9',
      };
    case 'happy':
      return {
        coreInner: '#ecfdf5',
        coreMid: '#5eead4',
        coreOuter: '#e6c27a',
        halo: '#6ee7b7',
        ring: '#e6c27a',
        seam: '#6ee7b7',
        pupil: '#072a24',
        sparkle: '#fef3c7',
      };
    case 'docked':
      return {
        coreInner: '#ccfbf1',
        coreMid: '#2dd4bf',
        coreOuter: '#0f766e',
        halo: '#22d3ee',
        ring: '#5eead4',
        seam: '#38bdf8',
        pupil: '#07252c',
        sparkle: '#ccfbf1',
      };
    case 'curious':
      return {
        coreInner: '#f0fdfa',
        coreMid: '#22d3ee',
        coreOuter: '#0284c7',
        halo: '#5eead4',
        ring: '#e6c27a',
        seam: '#5eead4',
        pupil: '#05232e',
        sparkle: '#ffffff',
      };
    case 'idle':
    default:
      return {
        coreInner: '#e6fffa',
        coreMid: '#5eead4',
        coreOuter: '#0ea5b7',
        halo: '#22d3ee',
        ring: '#5eead4',
        seam: '#38bdf8',
        pupil: '#06232c',
        sparkle: '#ffffff',
      };
  }
}

export default function OrdisAvatar({
  size = 64,
  mood,
  reactionKind = null,
  look = ZERO_LOOK,
  blinking = false,
  reduced = false,
  className,
}: OrdisAvatarProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^A-Za-z0-9_-]/g, '');
  const palette = moodPalette(mood);

  const activeLook = reduced || mood === 'docked' ? ZERO_LOOK : look;
  const activeBlink = blinking && !reduced && mood !== 'docked' && mood !== 'happy';
  const showGlitchGhost = mood === 'glitch' && !reduced;

  const shellStyle: CSSProperties = {
    transform:
      !reduced && activeLook.tiltDeg !== 0
        ? `rotate(${activeLook.tiltDeg}deg)`
        : undefined,
  };

  const irisStyle: CSSProperties = {
    transform:
      !reduced && (activeLook.dx !== 0 || activeLook.dy !== 0)
        ? `translate3d(${activeLook.dx}px, ${activeLook.dy}px, 0)`
        : 'translate3d(0px, 0px, 0)',
  };

  const blinkStyle: CSSProperties = {
    transform: activeBlink ? 'scaleY(0.1)' : 'scaleY(1)',
  };

  const classes = [
    'ordisAvatarSvg',
    `is-${mood}`,
    reactionKind ? `is-reacting is-react-${reactionKind}` : '',
    reduced ? 'is-reduced' : 'is-expressive',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <svg
      viewBox="0 0 96 96"
      width={size}
      height={size}
      className={classes}
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={`${uid}-halo`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.halo} stopOpacity="0.34" />
          <stop offset="56%" stopColor={palette.halo} stopOpacity="0.11" />
          <stop offset="100%" stopColor={palette.halo} stopOpacity="0" />
        </radialGradient>

        <linearGradient id={`${uid}-shellTop`} x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0%" stopColor="#354d6b" />
          <stop offset="52%" stopColor="#1e2d42" />
          <stop offset="100%" stopColor="#111927" />
        </linearGradient>

        <linearGradient id={`${uid}-shellWing`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#2c425c" />
          <stop offset="55%" stopColor="#1a273a" />
          <stop offset="100%" stopColor="#0f1724" />
        </linearGradient>

        <linearGradient id={`${uid}-shellKeel`} x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor="#263952" />
          <stop offset="100%" stopColor="#0d1522" />
        </linearGradient>

        <linearGradient id={`${uid}-gold`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#f5de9e" />
          <stop offset="50%" stopColor="#e6c27a" />
          <stop offset="100%" stopColor="#a78142" />
        </linearGradient>

        <radialGradient id={`${uid}-chamber`} cx="50%" cy="44%" r="56%">
          <stop offset="0%" stopColor="#102033" />
          <stop offset="72%" stopColor="#09111d" />
          <stop offset="100%" stopColor="#050911" />
        </radialGradient>

        <radialGradient id={`${uid}-core`} cx="46%" cy="42%" r="58%">
          <stop offset="0%" stopColor={palette.coreInner} />
          <stop offset="48%" stopColor={palette.coreMid} />
          <stop offset="100%" stopColor={palette.coreOuter} />
        </radialGradient>

        <linearGradient id={`${uid}-wisp`} x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor={palette.coreMid} stopOpacity="0.82" />
          <stop offset="65%" stopColor={palette.coreOuter} stopOpacity="0.28" />
          <stop offset="100%" stopColor={palette.coreOuter} stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Layer 1: Ambient Holo Halo & Segmented Data Orbit Ring */}
      <g className="ordisLayerHalo">
        <circle cx="48" cy="48" r="44" fill={`url(#${uid}-halo)`} />
      </g>

      <g className="ordisLayerOrbit">
        <circle
          cx="48"
          cy="48"
          r="40.5"
          stroke={palette.ring}
          strokeOpacity="0.34"
          strokeWidth="1.15"
          strokeDasharray="16 8 5 8"
          strokeLinecap="round"
        />
        <circle
          cx="48"
          cy="48"
          r="35.5"
          stroke={palette.seam}
          strokeOpacity="0.2"
          strokeWidth="0.9"
          strokeDasharray="4 14 22 14"
        />
        {/* Cardinal Orokin compass ticks */}
        <path
          d="M48 5.2 L50 8 L48 10.6 L46 8 Z M48 85.4 L50 88 L48 90.8 L46 88 Z M5.2 48 L8 46 L10.6 48 L8 50 Z M85.4 48 L88 46 L90.8 48 L88 50 Z"
          fill={`url(#${uid}-gold)`}
          fillOpacity="0.82"
        />
      </g>

      {/* Main Articulated Body Group (tilts gently toward pointer) */}
      <g className="ordisShellTiltGroup" style={shellStyle}>
        {/* Layer 2: Lower Thruster / Levitation Wisps */}
        <g className="ordisLayerThrusters">
          <path
            d="M48 76 L53 89 L48 85.5 L43 89 Z"
            fill={`url(#${uid}-wisp)`}
          />
          <path
            d="M38 72 L40.8 83 L36.6 80 Z"
            fill={`url(#${uid}-wisp)`}
            opacity="0.72"
          />
          <path
            d="M58 72 L55.2 83 L59.4 80 Z"
            fill={`url(#${uid}-wisp)`}
            opacity="0.72"
          />
        </g>

        {/* Layer 3: Outer Split Cephalon Shell (4 Articulated Geometric Facets) */}
        <g className="ordisLayerShell">
          {/* Top Crown Crest */}
          <g className="ordisFacet ordisFacetTop">
            <path
              d="M48 11 L66 23.5 L60.5 30.5 L48 23.2 L35.5 30.5 L30 23.5 Z"
              fill={`url(#${uid}-shellTop)`}
              stroke={`url(#${uid}-gold)`}
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            <path
              d="M36.5 28.8 L48 21.8 L59.5 28.8"
              stroke={palette.seam}
              strokeOpacity="0.82"
              strokeWidth="1.05"
              strokeLinecap="round"
            />
            <path
              d="M48 14.5 L52 18.8 L48 20.6 L44 18.8 Z"
              fill={`url(#${uid}-gold)`}
              fillOpacity="0.88"
            />
          </g>

          {/* Left Angular Sentinel Wing */}
          <g className="ordisFacet ordisFacetLeft">
            <path
              d="M14.5 44.5 L27.5 28.5 L32 36.2 L25 48 L32 59.8 L27.5 67.5 L14.5 51.5 Z"
              fill={`url(#${uid}-shellWing)`}
              stroke={`url(#${uid}-gold)`}
              strokeWidth="1.15"
              strokeLinejoin="round"
            />
            <path
              d="M27.2 32.8 L21.2 48 L27.2 63.2"
              stroke={palette.seam}
              strokeOpacity="0.72"
              strokeWidth="1.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M17.5 46 L20.4 48 L17.5 50 Z"
              fill={palette.coreMid}
              fillOpacity="0.9"
            />
          </g>

          {/* Right Angular Sentinel Wing */}
          <g className="ordisFacet ordisFacetRight">
            <path
              d="M81.5 44.5 L68.5 28.5 L64 36.2 L71 48 L64 59.8 L68.5 67.5 L81.5 51.5 Z"
              fill={`url(#${uid}-shellWing)`}
              stroke={`url(#${uid}-gold)`}
              strokeWidth="1.15"
              strokeLinejoin="round"
            />
            <path
              d="M68.8 32.8 L74.8 48 L68.8 63.2"
              stroke={palette.seam}
              strokeOpacity="0.72"
              strokeWidth="1.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M78.5 46 L75.6 48 L78.5 50 Z"
              fill={palette.coreMid}
              fillOpacity="0.9"
            />
          </g>

          {/* Lower Keel Fin */}
          <g className="ordisFacet ordisFacetBottom">
            <path
              d="M34.5 66 L48 73.5 L61.5 66 L56.8 75.5 L48 82 L39.2 75.5 Z"
              fill={`url(#${uid}-shellKeel)`}
              stroke={`url(#${uid}-gold)`}
              strokeWidth="1.15"
              strokeLinejoin="round"
            />
            <path
              d="M39.5 69.2 L48 74.2 L56.5 69.2"
              stroke={palette.seam}
              strokeOpacity="0.75"
              strokeWidth="1"
              strokeLinecap="round"
            />
          </g>
        </g>

        {/* Layer 4: Inner Fractured Cube / Octagonal Core Chamber */}
        <g className="ordisLayerChamber">
          <path
            d="M48 24.5 L65 35.5 L65 60.5 L48 71.5 L31 60.5 L31 35.5 Z"
            fill={`url(#${uid}-chamber)`}
            stroke={palette.seam}
            strokeOpacity="0.45"
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
          {/* Isometric Cephalon cube internal depth lines */}
          <path
            d="M48 24.5 L48 33 M31 35.5 L38 40 M65 35.5 L58 40 M31 60.5 L38 56 M65 60.5 L58 56 M48 71.5 L48 63"
            stroke={palette.seam}
            strokeOpacity="0.26"
            strokeWidth="0.9"
          />
          {/* Ordis's signature shattered Cephalon fracture cracks */}
          <path
            d="M57.5 31.5 L53.5 36.2 L56.8 39.2 M36.2 59.5 L40.5 55.2 L38.4 51.8"
            stroke={palette.coreInner}
            strokeOpacity="0.75"
            strokeWidth="0.95"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {/* Layer 5: Luminescent Crystal Core & Articulated Optical Eye Iris */}
        <g className="ordisLayerCore">
          {/* Glowing crystal prism backdrop */}
          <path
            d="M48 31 L60.5 40 L60.5 56 L48 65 L35.5 56 L35.5 40 Z"
            fill={`url(#${uid}-core)`}
            stroke={palette.coreInner}
            strokeOpacity="0.58"
            strokeWidth="0.9"
            strokeLinejoin="round"
          />
          {/* Crystal facet sheen */}
          <path
            d="M48 31 L60.5 40 L48 45.5 L35.5 40 Z"
            fill="#ffffff"
            fillOpacity="0.16"
          />

          {/* Articulated Optical Iris (cursor tracking + blink) */}
          <g className="ordisEyeLookGroup" style={irisStyle}>
            <g className="ordisEyeBlinkGroup" style={blinkStyle}>
              {mood === 'happy' ? (
                <g className="ordisEyeHappy">
                  <path
                    d="M40.5 50.5 Q48 41.2 55.5 50.5"
                    stroke={palette.pupil}
                    strokeWidth="3.2"
                    strokeLinecap="round"
                  />
                  <path
                    d="M40.5 50.5 Q48 41.2 55.5 50.5"
                    stroke={palette.sparkle}
                    strokeWidth="1.25"
                    strokeLinecap="round"
                  />
                  <path
                    d="M56.5 38.5 L57.4 40.6 L59.5 41.5 L57.4 42.4 L56.5 44.5 L55.6 42.4 L53.5 41.5 L55.6 40.6 Z"
                    fill={palette.sparkle}
                  />
                </g>
              ) : mood === 'glitch' ? (
                <g className="ordisEyeGlitch">
                  <path
                    d="M48 38.5 L56.5 46 L52.2 48 L57 51.5 L48 57.5 L39 50 L43.8 48 L39.5 44.5 Z"
                    fill={palette.pupil}
                    stroke={palette.sparkle}
                    strokeWidth="1.15"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M38 48 H58"
                    stroke="#67e8f9"
                    strokeWidth="1.2"
                    strokeDasharray="4 2 6 2"
                  />
                  <circle cx="48" cy="48" r="2.2" fill="#ffe4e6" />
                </g>
              ) : mood === 'thinking' ? (
                <g className="ordisEyeThinking">
                  <circle
                    cx="48"
                    cy="48"
                    r="8.4"
                    fill={palette.pupil}
                    fillOpacity="0.72"
                  />
                  <circle
                    cx="48"
                    cy="48"
                    r="7.4"
                    className="ordisThinkingReticleOuter"
                    stroke={palette.sparkle}
                    strokeWidth="1.5"
                    strokeDasharray="11 5 6 5"
                    strokeLinecap="round"
                  />
                  <circle
                    cx="48"
                    cy="48"
                    r="4.2"
                    className="ordisThinkingReticleInner"
                    stroke="#a5b4fc"
                    strokeWidth="1.35"
                    strokeDasharray="6 4"
                    strokeLinecap="round"
                  />
                  <circle cx="48" cy="48" r="2.1" fill={palette.sparkle} />
                </g>
              ) : mood === 'docked' ? (
                <g className="ordisEyeDocked">
                  <rect
                    x="39.5"
                    y="45.8"
                    width="17"
                    height="4.4"
                    rx="2.2"
                    fill={palette.pupil}
                    fillOpacity="0.82"
                  />
                  <line
                    x1="42"
                    y1="48"
                    x2="54"
                    y2="48"
                    stroke={palette.sparkle}
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </g>
              ) : (
                <g className="ordisEyeStandard">
                  <circle
                    cx="48"
                    cy="48"
                    r="8.2"
                    fill={palette.pupil}
                    fillOpacity="0.82"
                    stroke={palette.sparkle}
                    strokeOpacity="0.7"
                    strokeWidth="1.15"
                  />
                  <circle
                    cx="48"
                    cy="48"
                    r="5.3"
                    stroke={palette.coreMid}
                    strokeWidth="1.35"
                    strokeDasharray={mood === 'ready' ? '7 3' : undefined}
                  />
                  {/* Faceted diamond iris aperture */}
                  <path
                    d="M48 44.1 L51.9 48 L48 51.9 L44.1 48 Z"
                    fill={palette.coreInner}
                  />
                  {/* Specular catchlights */}
                  <circle cx="45.4" cy="45.2" r="1.55" fill={palette.sparkle} />
                  <circle
                    cx="50.8"
                    cy="50.3"
                    r="0.85"
                    fill={palette.sparkle}
                    fillOpacity="0.85"
                  />
                </g>
              )}
            </g>
          </g>
        </g>

        {/* Layer 6: Chromatic Glitch Ghost Layer (only during glitch && !reduced) */}
        {showGlitchGhost && (
          <g className="ordisLayerGlitchGhost" aria-hidden="true">
            <path
              className="ordisGlitchCyan"
              d="M48 11 L66 23.5 L81.5 44.5 L81.5 51.5 L68.5 67.5 L48 82 L27.5 67.5 L14.5 51.5 L14.5 44.5 L30 23.5 Z"
              stroke="#22d3ee"
              strokeWidth="1.35"
              strokeOpacity="0.75"
            />
            <path
              className="ordisGlitchCrimson"
              d="M48 11 L66 23.5 L81.5 44.5 L81.5 51.5 L68.5 67.5 L48 82 L27.5 67.5 L14.5 51.5 L14.5 44.5 L30 23.5 Z"
              stroke="#ff4d6d"
              strokeWidth="1.35"
              strokeOpacity="0.82"
            />
          </g>
        )}
      </g>
    </svg>
  );
}
