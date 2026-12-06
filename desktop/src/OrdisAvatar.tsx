import React, { Component, Suspense, useState, type ReactNode } from 'react';
import cephalonDakloPreviewUrl from './assets/cephalon-daklo-preview.png';
import dafeiyuMaidPreviewUrl from './assets/dafeiyu-maid-preview.png';
import ordisCephalonPreviewUrl from './assets/ordis-cephalon-preview.png';
import ordisSentinelPreviewUrl from './assets/ordis-sentinel-preview.png';
import {
  getCompanionPetSpec,
  type RiveCompanionAssetKey,
} from './companionPetRegistryModel';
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
import type { OrdisBodyZone, OrdisPropKind } from './ordisRiveModel';
import './ordisAvatar.css';

const OrdisRiveAvatar = React.lazy(() => import('./OrdisRiveAvatar'));

class OrdisRiveLazyBoundary extends Component<
  { fallback: ReactNode; onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(): void {
    this.props.onError();
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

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

const PREVIEW_ASSET_URLS: Readonly<Record<RiveCompanionAssetKey, string>> = {
  'ordis-sentinel': ordisSentinelPreviewUrl,
  'cephalon-daklo': cephalonDakloPreviewUrl,
  'ordis-cephalon': ordisCephalonPreviewUrl,
  'dafeiyu-maid': dafeiyuMaidPreviewUrl,
};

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
  className,
}: OrdisAvatarProps) {
  const [failedRivePets, setFailedRivePets] = useState<ReadonlySet<OrdisAppearance>>(
    () => new Set(),
  );
  const effectiveBehavior: OrdisBehavior = reduced ? 'none' : behavior;
  const effectiveInertia = reduced ? ZERO_ORDIS_DRAG_INERTIA : dragInertia;
  const petSpec = getCompanionPetSpec(appearance);
  const riveActive = Boolean(useRive && !failedRivePets.has(petSpec.id));

  const staticPreview = (
    <img
      className="ordisAvatarStaticImg"
      src={PREVIEW_ASSET_URLS[petSpec.rive.assetKey]}
      width={size}
      height={size}
      alt=""
      draggable={false}
      decoding="async"
    />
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

  return (
    <span
      className={stageClass}
      style={{ width: size, height: size }}
      data-facing={facing}
      data-behavior={effectiveBehavior}
      aria-hidden="true"
    >
      {riveActive ? (
        <OrdisRiveLazyBoundary
          key={petSpec.id}
          fallback={staticPreview}
          onError={() =>
            setFailedRivePets(prev => {
              if (prev.has(petSpec.id)) return prev;
              const next = new Set(prev);
              next.add(petSpec.id);
              return next;
            })
          }
        >
          <Suspense fallback={staticPreview}>
            <OrdisRiveAvatar
              size={size}
              appearance={petSpec.id}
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
              onLoadFailure={() =>
                setFailedRivePets(prev => {
                  if (prev.has(petSpec.id)) return prev;
                  const next = new Set(prev);
                  next.add(petSpec.id);
                  return next;
                })
              }
              fallback={staticPreview}
            />
          </Suspense>
        </OrdisRiveLazyBoundary>
      ) : (
        staticPreview
      )}

      {!reduced && effectiveBehavior === 'doze' && (
        <span className="ordisDozeGlyphs" aria-hidden="true">
          <span className="ordisDozeZ is-small">z</span>
          <span className="ordisDozeZ is-large">Z</span>
        </span>
      )}
    </span>
  );
}
