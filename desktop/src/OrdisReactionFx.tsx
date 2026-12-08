import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ArrowUpRight, X } from 'lucide-react';
import { MOTION_DURATIONS, MOTION_EASE } from './motionModel';
import { MotionNumber } from './MotionProvider';
import { ORDIS_OPEN_WITH_PROMPT_EVENT, type OrdisOpenPromptDetail } from './ordisModel';
import { relicImage } from './relicImage';
import {
  MAX_REACTION_PARTICLES,
  type OrdisReactionEvent,
  type OrdisReactionKind,
} from './ordisReactionModel';

export const WARFRAME_RESOURCE_ART: Readonly<Record<OrdisReactionKind, string>> = {
  plat_gain: '/reference/ui/platinum.png',
  plat_spend: '/reference/ui/platinum.png',
  endo_gain: '/reference/ui/endo.png',
  endo_spend: '/reference/ui/endo.png',
  vitus_gain: '/reference/ui/Elitium.png',
  vitus_spend: '/reference/ui/Elitium.png',
  steel_essence_gain: '/reference/ui/SteelEssence.webp',
  aya_gain: '/reference/ui/aya.webp',
  kuva_gain: '/reference/artwork/4c11902a407c76b43214dac3.png',
  kuva_spend: '/reference/artwork/4c11902a407c76b43214dac3.png',
  ducat_spend: '/reference/ui/ducats.png',
  aya_exchange: '/reference/ui/aya.webp',
};

const VOID_RELIC_FALLBACK = '/reference/ui/axi-intact.png';

function resolveTransmutedRelicSrc(reaction: OrdisReactionEvent): string {
  const eraPool: readonly [string, string][] = [
    ['Axi', 'Radiant'],
    ['Neo', 'Intact'],
    ['Meso', 'Intact'],
    ['Lith', 'Intact'],
  ];
  const idx =
    reaction.tier === 'large'
      ? 0
      : Math.abs(Math.round(reaction.createdAtMs / 1000) + Math.abs(reaction.delta)) % eraPool.length;
  const [era, refinement] = eraPool[idx] ?? eraPool[0];
  const src = relicImage(era, refinement);
  return src.includes('question.png') ? VOID_RELIC_FALLBACK : src;
}

/**
 * Renders the authentic in-game Warframe artwork icon for each currency/resource.
 */
export function OrdisResourceIcon({
  kind,
  size = 16,
}: {
  kind: OrdisReactionKind;
  size?: number;
}) {
  return (
    <img
      src={WARFRAME_RESOURCE_ART[kind]}
      alt=""
      aria-hidden="true"
      draggable={false}
      width={size}
      height={size}
      className={`ordisResourceImg is-${kind}`}
    />
  );
}

function formatSignedNumber(value: number): string {
  const abs = Math.abs(Math.round(value)).toLocaleString('en-US');
  return value >= 0 ? `+${abs}` : `-${abs}`;
}

export function formatReactionDeltaPill(reaction: OrdisReactionEvent, en: boolean): string {
  const abs = Math.abs(Math.round(reaction.delta));
  const grouped = abs.toLocaleString('en-US');
  switch (reaction.kind) {
    case 'plat_gain':
      return `+${grouped}p`;
    case 'plat_spend':
      return `-${grouped}p`;
    case 'endo_gain':
      return `+${grouped} Endo`;
    case 'endo_spend':
      return `-${grouped} Endo`;
    case 'vitus_gain':
      return en ? `+${grouped} Vitus` : `+${grouped} 生息精华`;
    case 'vitus_spend':
      return en ? `-${grouped} Vitus` : `-${grouped} 生息精华`;
    case 'steel_essence_gain':
      return en ? `+${grouped} Steel Essence` : `+${grouped} 钢铁精华`;
    case 'aya_gain':
      return en ? `+${grouped} Aya` : `+${grouped} 阿耶`;
    case 'kuva_gain':
      return en ? `+${grouped} Kuva` : `+${grouped} 赤毒`;
    case 'kuva_spend': {
      const unit = en ? 'Kuva' : '赤毒';
      return reaction.comboCount && reaction.comboCount >= 2
        ? `×${reaction.comboCount} · -${grouped} ${unit}`
        : `-${grouped} ${unit}`;
    }
    case 'ducat_spend':
      return en ? `-${grouped} Ducats` : `-${grouped} 杜卡德`;
    case 'aya_exchange':
      return en
        ? `×${grouped} ${abs === 1 ? 'Relic' : 'Relics'} · -${grouped} Aya`
        : `×${grouped} 遗物 · -${grouped} 阿耶`;
  }
}

export function reactionTagLabel(kind: OrdisReactionKind, en: boolean): string {
  switch (kind) {
    case 'plat_gain':
      return en ? '▲ VAULT INTAKE · PLATINUM' : '▲ 白金入库 · 交易结算';
    case 'plat_spend':
      return en ? '▼ VAULT OUTFLOW · PLATINUM' : '▼ 白金支出 · 账本更新';
    case 'endo_gain':
      return en ? '▲ FUSION RESERVE · ENDO GAIN' : '▲ 聚变补给 · ENDO 入库';
    case 'endo_spend':
      return en ? '⚡ MOD FOUNDRY · ENDO FORGE' : '⚡ 聚变熔炉 · ENDO 注入';
    case 'vitus_gain':
      return en ? '▲ ARBITRATION · VITUS ESSENCE' : '▲ 仲裁收获 · 生息精华';
    case 'vitus_spend':
      return en ? '✦ ARBITERS · VITUS HONORS' : '✦ 仲裁荣誉 · 精华兑换';
    case 'steel_essence_gain':
      return en ? '▲ STEEL PATH · ESSENCE GAIN' : '▲ 钢铁之路 · 精华入库';
    case 'aya_gain':
      return en ? '▲ VOID BOUNTY · AYA GAIN' : '▲ 虚空赏金 · 阿耶入库';
    case 'kuva_gain':
      return en ? '▲ KUVA SIPHON · RESERVE GAIN' : '▲ 赤毒入库 · 储备增长';
    case 'kuva_spend':
      return en ? '🔥 RIVEN CYCLE · KUVA VORTEX' : '🔥 裂罅重铸 · 赤毒旋涡';
    case 'ducat_spend':
      return en ? '◈ VOID TRADER · DUCATS' : '◈ 虚空商人 · 杜卡德';
    case 'aya_exchange':
      return en ? '❖ VOID TRANSMUTATION · RELIC' : '❖ 虚空嬗变 · 阿耶换核';
  }
}

function formatFloatingStageDelta(reaction: OrdisReactionEvent, en: boolean): string {
  const abs = Math.abs(Math.round(reaction.delta));
  const grouped = abs.toLocaleString('en-US');
  switch (reaction.kind) {
    case 'plat_gain':
      return `▲ +${grouped}p`;
    case 'plat_spend':
      return `▼ -${grouped}p`;
    case 'endo_gain':
      return `▲ +${grouped} Endo`;
    case 'endo_spend':
      return `⚡ -${grouped} Endo`;
    case 'vitus_gain':
      return en ? `▲ +${grouped} Vitus` : `▲ +${grouped} 精华`;
    case 'vitus_spend':
      return en ? `✦ -${grouped} Vitus` : `✦ -${grouped} 精华`;
    case 'steel_essence_gain':
      return en ? `▲ +${grouped} SE` : `▲ +${grouped} 钢铁精华`;
    case 'aya_gain':
      return en ? `▲ +${grouped} Aya` : `▲ +${grouped} 阿耶`;
    case 'kuva_gain':
      return en ? `▲ +${grouped} Kuva` : `▲ +${grouped} 赤毒`;
    case 'kuva_spend':
      return en ? `🔥 -${grouped} Kuva` : `🔥 -${grouped} 赤毒`;
    case 'ducat_spend':
      return en ? `◈ -${grouped} Ducats` : `◈ -${grouped} 杜卡德`;
    case 'aya_exchange':
      return en ? `❖ ×${grouped} Relic` : `❖ ×${grouped} 遗物`;
  }
}

type BalanceChoreographyPhase = 'idle' | 'pre' | 'rolling' | 'landed';

type BalanceChoreographyState = {
  reactionId: string | null;
  displayValue: number | null;
  phase: BalanceChoreographyPhase;
};

const ADDITION_ROLL_DELAY_MS = 240;
const ADDITION_LAND_DELAY_MS = 580;

function initialChoreographyFor(
  reaction: OrdisReactionEvent | null,
  reduced: boolean,
): BalanceChoreographyState {
  if (!reaction) {
    return { reactionId: null, displayValue: null, phase: 'idle' };
  }
  if (reaction.newValue === null) {
    return { reactionId: reaction.id, displayValue: reaction.oldValue, phase: 'idle' };
  }
  if (reduced || reaction.oldValue === null || reaction.oldValue === reaction.newValue) {
    return { reactionId: reaction.id, displayValue: reaction.newValue, phase: 'idle' };
  }
  return {
    reactionId: reaction.id,
    displayValue: reaction.oldValue,
    phase: reaction.delta > 0 ? 'pre' : 'rolling',
  };
}

function useReactionBalanceChoreography(
  reaction: OrdisReactionEvent | null,
  reduced: boolean,
): {
  displayBalance: number | null;
  phase: BalanceChoreographyPhase;
  isAddition: boolean;
} {
  const [state, setState] = useState<BalanceChoreographyState>(() =>
    initialChoreographyFor(reaction, reduced),
  );

  useEffect(() => {
    const start = initialChoreographyFor(reaction, reduced);
    setState(start);
    if (
      !reaction ||
      reduced ||
      reaction.newValue === null ||
      reaction.oldValue === null ||
      reaction.oldValue === reaction.newValue
    ) {
      return;
    }
    const isGain = reaction.delta > 0;
    const rollTimer = setTimeout(() => {
      setState({
        reactionId: reaction.id,
        displayValue: reaction.newValue,
        phase: 'rolling',
      });
    }, ADDITION_ROLL_DELAY_MS);
    const landTimer = isGain
      ? setTimeout(() => {
          setState({
            reactionId: reaction.id,
            displayValue: reaction.newValue,
            phase: 'landed',
          });
        }, ADDITION_LAND_DELAY_MS)
      : undefined;
    return () => {
      clearTimeout(rollTimer);
      if (landTimer !== undefined) {
        clearTimeout(landTimer);
      }
    };
  }, [reaction?.id, reaction?.oldValue, reaction?.newValue, reaction?.delta, reduced]);

  const current =
    state.reactionId === (reaction?.id ?? null) && !reduced
      ? state
      : initialChoreographyFor(reaction, reduced);
  const isAddition = Boolean(
    reaction &&
      reaction.delta > 0 &&
      reaction.oldValue !== null &&
      reaction.newValue !== null &&
      reaction.oldValue !== reaction.newValue,
  );
  return {
    displayBalance: current.displayValue,
    phase: reduced ? 'idle' : current.phase,
    isAddition,
  };
}

type SpriteParticleSpec = {
  id: number;
  xFrames: number[];
  yFrames: number[];
  rotFrames: number[];
  scaleFrames: number[];
  opacityFrames: number[];
  times: number[];
  delay: number;
  duration: number;
  size: number;
};

function buildSpriteParticles(reaction: OrdisReactionEvent): SpriteParticleSpec[] {
  const count = Math.min(MAX_REACTION_PARTICLES, Math.max(5, reaction.particleCount));
  const items: SpriteParticleSpec[] = [];

  for (let i = 0; i < count; i += 1) {
    const t = i / count;
    const angle = t * Math.PI * 2 - Math.PI / 2 + (i % 2 === 0 ? 0.14 : -0.1);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    if (
      reaction.kind === 'plat_gain' ||
      reaction.kind === 'endo_gain' ||
      reaction.kind === 'vitus_gain' ||
      reaction.kind === 'steel_essence_gain' ||
      reaction.kind === 'aya_gain' ||
      reaction.kind === 'kuva_gain'
    ) {
      const r = 82 + (i % 3) * 7;
      const tangAngle =
        angle +
        (reaction.kind === 'kuva_gain' || reaction.kind === 'steel_essence_gain' ? -0.52 : 0.52);
      const midX = Math.cos(tangAngle) * (r * 0.56);
      const midY = Math.sin(tangAngle) * (r * 0.56);
      const size = reaction.tier === 'large' && i % 3 === 0 ? 25 : 22;
      items.push({
        id: i,
        xFrames: [cos * r, midX, midX * 0.28, 0],
        yFrames: [sin * r, midY, midY * 0.28, 0],
        rotFrames: [-16 + (i % 3) * 14, 4, 18, 28 + (i % 2) * 14],
        scaleFrames: [0.46, 1.12, 0.72, 0.22],
        opacityFrames: [0, 1, 0.94, 0],
        times: [0, 0.42, 0.82, 1],
        delay: 0.03 + (i % 6) * 0.048,
        duration: 0.68 + (i % 3) * 0.07,
        size,
      });
    } else if (reaction.kind === 'plat_spend') {
      // PLAT SPEND: 24–26px Platinum coins spill outward and DROP DOWNWARD under gravity (y: -10 → +44 → +94) tumbling!
      const sideSpread = ((i / Math.max(1, count - 1)) - 0.5) * 96;
      const dropY = 84 + (i % 3) * 12;
      const tumbleDir = sideSpread >= 0 ? 1 : -1;
      const size = i % 2 === 0 ? 26 : 24;
      items.push({
        id: i,
        xFrames: [sideSpread * 0.16, sideSpread * 0.58, sideSpread * 0.9, sideSpread * 1.06],
        yFrames: [-10 + (i % 2) * 6, 14 + (i % 3) * 5, 52 + (i % 3) * 6, dropY],
        rotFrames: [tumbleDir * -12, tumbleDir * 44, tumbleDir * 108, tumbleDir * 165],
        scaleFrames: [0.98, 1.08, 0.94, 0.54],
        opacityFrames: [0, 1, 0.92, 0],
        times: [0, 0.24, 0.76, 1],
        delay: 0.02 + i * 0.045,
        duration: 0.94 + (i % 3) * 0.08,
        size,
      });
    } else if (reaction.kind === 'endo_spend') {
      // ENDO SPEND: 22–24px Endo orbs compress tightly from vertical forge columns into a cyan Mod-Upgrade Flash
      const r = 78 + (i % 3) * 8;
      const spiralAngle = angle + 1.05;
      const midX = Math.cos(spiralAngle) * (r * 0.44);
      const midY = Math.sin(spiralAngle) * (r * 0.4);
      const size = i % 2 === 0 ? 24 : 22;
      items.push({
        id: i,
        xFrames: [cos * r, midX, midX * 0.24, 0],
        yFrames: [sin * r * 1.1, midY, midY * 0.24 - 2, -4],
        rotFrames: [-18, 18, 52, 78],
        scaleFrames: [0.64, 1.14, 0.78, 0.22],
        opacityFrames: [0, 1, 0.96, 0],
        times: [0, 0.4, 0.82, 1],
        delay: 0.02 + i * 0.04,
        duration: 0.72 + (i % 2) * 0.08,
        size,
      });
    } else if (reaction.kind === 'kuva_spend') {
      // KUVA SPEND: 24–26px Kuva vials whip violently in a tight rapid scarlet tornado around Ordis!
      const r = 52 + (i % 3) * 11;
      const a1 = angle + 1.55;
      const a2 = angle + 3.15;
      const a3 = angle + 4.75;
      const size = i % 2 === 0 ? 26 : 24;
      items.push({
        id: i,
        xFrames: [cos * r, Math.cos(a1) * (r * 0.84), Math.cos(a2) * (r * 0.58), Math.cos(a3) * 14],
        yFrames: [sin * (r * 0.78), Math.sin(a1) * (r * 0.66) - 8, Math.sin(a2) * (r * 0.48) - 4, Math.sin(a3) * 10],
        rotFrames: [-24, 90, 210, 320],
        scaleFrames: [0.82, 1.14, 1.02, 0.38],
        opacityFrames: [0, 1, 0.95, 0],
        times: [0, 0.34, 0.74, 1],
        delay: 0.02 + (i % 5) * 0.042,
        duration: reaction.tier === 'large' ? 0.82 : 0.92,
        size,
      });
    } else if (reaction.kind === 'vitus_spend') {
      // VITUS SPEND: 24–26px Elitium icons ascend gracefully straight UPWARD into shimmering golden Arbiter motes!
      const colX = ((i / Math.max(1, count - 1)) - 0.5) * 76;
      const sway = i % 2 === 0 ? 10 : -10;
      const riseY = -88 - (i % 3) * 12;
      const size = i % 2 === 0 ? 26 : 24;
      items.push({
        id: i,
        xFrames: [colX * 0.45, colX * 0.74 + sway * 0.6, colX * 0.92 - sway * 0.4, colX],
        yFrames: [14 + (i % 2) * 8, riseY * 0.34, riseY * 0.76, riseY],
        rotFrames: [-8, 5, -4, 3],
        scaleFrames: [0.76, 1.12, 0.92, 0.54],
        opacityFrames: [0, 1, 0.92, 0],
        times: [0, 0.28, 0.76, 1],
        delay: 0.03 + i * 0.055,
        duration: 1.0 + (i % 3) * 0.08,
        size,
      });
    } else if (reaction.kind === 'ducat_spend') {
      // DUCAT SPEND: 22–24px Ducat coins stream out in a wide sweeping golden fountain arc to the side!
      const fanProgress = i / Math.max(1, count - 1);
      const endX = 68 + fanProgress * 44;
      const peakY = -48 - (i % 3) * 14;
      const endY = 12 + (i % 3) * 14;
      const size = i % 2 === 0 ? 24 : 22;
      items.push({
        id: i,
        xFrames: [10, endX * 0.44, endX * 0.82, endX],
        yFrames: [-4, peakY, peakY * 0.25 + endY * 0.5, endY],
        rotFrames: [-16, 36, 86, 124],
        scaleFrames: [0.84, 1.12, 0.88, 0.5],
        opacityFrames: [0, 1, 0.9, 0],
        times: [0, 0.38, 0.78, 1],
        delay: 0.03 + i * 0.048,
        duration: 0.92 + (i % 3) * 0.07,
        size,
      });
    } else {
      // AYA EXCHANGE Beat 1 (0–440ms): 24px Aya gems pull horizontally from far left & right into Ordis's core!
      const side = i % 2 === 0 ? -1 : 1;
      const row = Math.floor(i / 2);
      const sx = side * (86 + (row % 3) * 10);
      const sy = -18 + row * 12;
      items.push({
        id: i,
        xFrames: [sx, side * 52, side * 16, 0],
        yFrames: [sy, sy * 0.48 - 4, sy * 0.14 - 4, -2],
        rotFrames: [side * -18, side * -4, side * 8, side * 14],
        scaleFrames: [0.76, 1.12, 0.78, 0.24],
        opacityFrames: [0, 1, 0.95, 0],
        times: [0, 0.4, 0.82, 1],
        delay: 0.01 + row * 0.044,
        duration: 0.42,
        size: 24,
      });
    }
  }

  return items;
}

/**
 * Beat 2 of Aya → Relic Void Transmutation (420–1600ms):
 * Bright 4-point violet-gold Void Cross-Flash → 44px authentic Warframe Void Relic
 * popping up prominently above Ordis with spinning golden-violet ring & bold ×N badge.
 */
function TransmutedVoidRelic({
  src,
  count,
}: {
  src: string;
  count: number;
}) {
  const [imgSrc, setImgSrc] = useState(src);

  useEffect(() => {
    setImgSrc(src);
  }, [src]);

  return (
    <>
      {/* 4-point violet-gold Void Cross-Flash detonating at Beat 2 handoff (420ms) */}
      <m.span
        className="ordisFxVoidCrossFlash"
        initial={{ opacity: 0, scale: 0.22, rotate: 0 }}
        animate={{ opacity: [0, 1, 0.85, 0], scale: [0.22, 1.55, 1.18, 0.4], rotate: [0, 22, 45, 65] }}
        transition={{ delay: 0.36, duration: 0.62, ease: MOTION_EASE.outExpo }}
      />

      <m.div
        className="ordisFxRelicStage"
        initial={{ opacity: 0, y: -4, scale: 0.32 }}
        animate={{
          opacity: [0, 1, 1, 1, 0],
          y: [-4, -56, -62, -58, -68],
          scale: [0.32, 1.14, 1.04, 1.05, 0.9],
        }}
        transition={{
          delay: 0.4,
          duration: 1.56,
          times: [0, 0.22, 0.56, 0.84, 1],
          ease: MOTION_EASE.outExpo,
        }}
      >
        {/* Spinning golden-violet Orokin transmutation ring behind the 44px Void Relic */}
        <m.span
          className="ordisFxRelicHalo"
          initial={{ opacity: 0, scale: 0.55, rotate: 0 }}
          animate={{ opacity: [0, 0.96, 0.68, 0], scale: [0.55, 1.24, 1.14, 1.34], rotate: 120 }}
          transition={{ delay: 0.42, duration: 1.48, ease: 'easeOut' }}
        />

        <img
          src={imgSrc}
          alt=""
          aria-hidden="true"
          draggable={false}
          width={44}
          height={44}
          className="ordisFxRelicImg"
          onError={() => {
            if (imgSrc !== VOID_RELIC_FALLBACK) {
              setImgSrc(VOID_RELIC_FALLBACK);
            }
          }}
        />

        {/* Crisp Orokin glint star */}
        <m.span
          className="ordisFxRelicGlint"
          initial={{ opacity: 0, scale: 0.35, rotate: 0 }}
          animate={{ opacity: [0, 1, 0], scale: [0.35, 1.35, 0.5], rotate: [0, 45, 90] }}
          transition={{ delay: 0.64, duration: 0.68, ease: 'easeOut' }}
        />

        {count > 0 && (
          <m.span
            className="ordisFxRelicBadge"
            initial={{ opacity: 0, scale: 0.6, y: 4 }}
            animate={{ opacity: [0, 1, 1, 0], scale: [0.6, 1.12, 1, 0.92], y: [4, 0, 0, -4] }}
            transition={{ delay: 0.48, duration: 1.42, times: [0, 0.2, 0.8, 1], ease: MOTION_EASE.outExpo }}
          >
            ×{count}
          </m.span>
        )}
      </m.div>
    </>
  );
}

/**
 * Pure GPU-composited Warframe-authentic sprite & Orokin holo-stage choreography layered around Ordis.
 * Every gain vs spend and each of the 6 spend types has unmistakable silhouette, trajectory & delta pop.
 * Strictly returns null when Reduce Motion (Tier 2 disabled) is active.
 */
export function OrdisReactionFx({
  reaction,
  en = false,
  reduced,
}: {
  reaction: OrdisReactionEvent | null;
  en?: boolean;
  reduced: boolean;
}) {
  const particles = useMemo(() => (reaction ? buildSpriteParticles(reaction) : []), [reaction]);
  const relicSrc = useMemo(
    () => (reaction && reaction.kind === 'aya_exchange' ? resolveTransmutedRelicSrc(reaction) : ''),
    [reaction],
  );

  if (!reaction || reduced) {
    return null;
  }

  const isLarge = reaction.tier === 'large';
  const isGain =
    reaction.kind === 'plat_gain' ||
    reaction.kind === 'endo_gain' ||
    reaction.kind === 'vitus_gain' ||
    reaction.kind === 'steel_essence_gain' ||
    reaction.kind === 'aya_gain' ||
    reaction.kind === 'kuva_gain';
  const relicCount =
    reaction.kind === 'aya_exchange' ? Math.max(1, Math.abs(Math.round(reaction.delta))) : 0;
  const spriteSrc = WARFRAME_RESOURCE_ART[reaction.kind];
  const floatingDeltaLabel = formatFloatingStageDelta(reaction, en);

  // Floating +/- delta motion semantics:
  // Gains RISE joyfully upward; plat_spend SINKS downward under gravity;
  // kuva_spend shudders sharply in crimson; vitus_spend floats serenely upward;
  // ducat_spend sweeps sideways; endo_spend surges cleanly upward!
  const deltaPopInitial =
    reaction.kind === 'plat_spend'
      ? { opacity: 0, x: 0, y: -14, scale: 0.78 }
      : reaction.kind === 'ducat_spend'
        ? { opacity: 0, x: 8, y: -26, scale: 0.76 }
        : { opacity: 0, x: 0, y: -24, scale: 0.72 };

  const deltaPopAnimate =
    reaction.kind === 'plat_spend'
      ? {
          opacity: [0, 1, 1, 0],
          x: [0, -3, 3, 0],
          y: [-14, 14, 28, 42],
          scale: [0.78, 1.12, 1, 0.9],
        }
      : reaction.kind === 'kuva_spend'
        ? {
            opacity: [0, 1, 1, 0],
            x: [0, -6, 6, 0],
            y: [-28, -48, -52, -58],
            scale: [0.74, 1.18, 1.06, 0.92],
          }
        : reaction.kind === 'ducat_spend'
          ? {
              opacity: [0, 1, 1, 0],
              x: [8, 42, 62, 74],
              y: [-26, -42, -38, -30],
              scale: [0.76, 1.1, 1, 0.9],
            }
          : reaction.kind === 'aya_exchange'
            ? {
                opacity: [0, 1, 1, 0],
                x: [0, 0, 0, 0],
                y: [-20, -28, -32, -38],
                scale: [0.76, 1.08, 1, 0.9],
              }
            : {
                opacity: [0, 1, 1, 0],
                x: [0, 0, 0, 0],
                y: [-24, -56, -66, -78],
                scale: [0.72, 1.14, 1.02, 0.92],
              };

  return (
    <div
      key={reaction.id}
      className={`ordisReactionFxLayer is-${reaction.kind} is-tier-${reaction.tier}`}
      aria-hidden="true"
    >
      {/* 1. ALL GAINS: Converging Intake → Expanding Starburst Celebration Ring & 8-Ray Burst */}
      {isGain && (
        <>
          <m.span
            className={`ordisFxStarburst is-${reaction.kind}`}
            initial={{ opacity: 0, scale: 0.32, rotate: 0 }}
            animate={{ opacity: [0, 0.96, 0], scale: [0.32, 1.48, 1.82], rotate: 38 }}
            transition={{ delay: 0.34, duration: 0.72, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className={`ordisFxRing is-${reaction.kind === 'plat_gain' ? 'plat-core' : reaction.kind}`}
            initial={{ opacity: 0, scale: 0.46 }}
            animate={{ opacity: [0, 0.96, 0], scale: [0.46, 1.56, 1.94] }}
            transition={{ delay: 0.32, duration: 0.74, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className={`ordisFxRing ${
              reaction.kind === 'plat_gain'
                ? 'is-plat-shock-a'
                : reaction.kind === 'endo_gain'
                  ? 'is-endo-flash'
                  : reaction.kind === 'vitus_gain'
                    ? 'is-vitus-halo'
                    : reaction.kind === 'steel_essence_gain'
                      ? 'is-steel-essence-halo'
                      : reaction.kind === 'aya_gain'
                        ? 'is-aya-gain-halo'
                        : 'is-kuva-cyan-flicker'
            }`}
            initial={{ opacity: 0, scale: 0.42, rotate: 0 }}
            animate={{ opacity: [0, 0.82, 0], scale: [0.42, 1.94, 2.3], rotate: 48 }}
            transition={{ delay: 0.4, duration: 0.88, ease: MOTION_EASE.outExpo }}
          />
          {isLarge &&
            (reaction.kind === 'plat_gain' ||
              reaction.kind === 'steel_essence_gain' ||
              reaction.kind === 'aya_gain') && (
              <m.span
                className={`ordisFxRing ${
                  reaction.kind === 'steel_essence_gain'
                    ? 'is-steel-essence-shock'
                    : reaction.kind === 'aya_gain'
                      ? 'is-aya-gain-shock'
                      : 'is-plat-shock-b'
                }`}
                initial={{ opacity: 0, scale: 0.44, rotate: 0 }}
                animate={{ opacity: [0, 0.72, 0], scale: [0.44, 2.18, 2.54], rotate: -45 }}
                transition={{ delay: 0.48, duration: 0.96, ease: MOTION_EASE.outExpo }}
              />
            )}
        </>
      )}

      {/* 2. PLAT SPEND: Shrinking Amber Drain Ring (coins tumble downward under gravity!) */}
      {reaction.kind === 'plat_spend' && (
        <>
          <m.span
            className="ordisFxRing is-plat-spend"
            initial={{ opacity: 0, scale: 1.48 }}
            animate={{ opacity: [0, 0.82, 0], scale: [1.48, 0.82, 0.52] }}
            transition={{ duration: 0.78, ease: MOTION_EASE.outQuart }}
          />
          <m.span
            className="ordisFxRing is-plat-spend-inner"
            initial={{ opacity: 0, scale: 1.18 }}
            animate={{ opacity: [0, 0.64, 0], scale: [1.18, 0.64, 0.42] }}
            transition={{ delay: 0.14, duration: 0.68, ease: MOTION_EASE.outQuart }}
          />
        </>
      )}

      {/* 3. ENDO SPEND: 3 Tall Vertical Electric-Cyan Fusion Light Columns + Counter-Rotating Octagonal Forge Rings + Upgrade Flash */}
      {reaction.kind === 'endo_spend' && (
        <>
          <m.span
            className="ordisFxForgeColumn is-col-left"
            initial={{ opacity: 0, scaleY: 0.12 }}
            animate={{ opacity: [0, 0.88, 0.64, 0], scaleY: [0.12, 1.18, 0.96, 0.18] }}
            transition={{ delay: 0.06, duration: 0.82, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxForgeColumn is-col-center"
            initial={{ opacity: 0, scaleY: 0.15 }}
            animate={{ opacity: [0, 1, 0.78, 0], scaleY: [0.15, 1.32, 1.05, 0.2] }}
            transition={{ duration: 0.88, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxForgeColumn is-col-right"
            initial={{ opacity: 0, scaleY: 0.12 }}
            animate={{ opacity: [0, 0.88, 0.64, 0], scaleY: [0.12, 1.18, 0.96, 0.18] }}
            transition={{ delay: 0.1, duration: 0.82, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxOctagonRing is-outer"
            initial={{ opacity: 0, scale: 1.72, rotate: 0 }}
            animate={{ opacity: [0, 0.94, 0], scale: [1.72, 0.74, 0.46], rotate: 110 }}
            transition={{ duration: 0.84, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxOctagonRing is-inner"
            initial={{ opacity: 0, scale: 1.36, rotate: 22 }}
            animate={{ opacity: [0, 0.9, 0], scale: [1.36, 0.62, 0.38], rotate: -95 }}
            transition={{ delay: 0.08, duration: 0.78, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxForgeFlash"
            initial={{ opacity: 0, scale: 0.25 }}
            animate={{ opacity: [0, 1, 0], scale: [0.25, 1.46, 1.76] }}
            transition={{ delay: 0.44, duration: 0.5, ease: MOTION_EASE.outExpo }}
          />
        </>
      )}

      {/* 4. KUVA SPEND: High-Speed Crimson Vortex Rings + Crimson Danger Sweep + Bold Combo Badge */}
      {reaction.kind === 'kuva_spend' && (
        <>
          <m.span
            className="ordisFxCrimsonSweep"
            initial={{ opacity: 0, scale: 0.68, rotate: 0 }}
            animate={{ opacity: [0, 0.86, 0.42, 0.8, 0], scale: [0.68, 1.48, 1.24, 1.62, 1.72], rotate: 180 }}
            transition={{ duration: 0.9, ease: 'easeOut' }}
          />
          <m.span
            className="ordisFxRing is-kuva-vortex"
            initial={{ opacity: 0, scale: 1.62, rotate: 0 }}
            animate={{
              opacity: [0, 1, 0.82, 0],
              scale: [1.62, 1.06, 0.76, 0.48],
              rotate: isLarge ? 360 : 250,
            }}
            transition={{ duration: 0.94, ease: MOTION_EASE.outQuart }}
          />
          <m.span
            className="ordisFxRing is-kuva-vortex-inner"
            initial={{ opacity: 0, scale: 0.8, rotate: 0 }}
            animate={{
              opacity: [0, 0.92, 0.32, 0.88, 0],
              scale: [0.8, 1.32, 1.08, 1.48, 1.6],
              rotate: -220,
            }}
            transition={{ delay: 0.08, duration: 0.84, ease: 'easeOut' }}
          />
          {reaction.comboCount && reaction.comboCount >= 2 && (
            <m.span
              className="ordisFxKuvaComboBadge"
              initial={{ opacity: 0, scale: 0.55, y: 8 }}
              animate={{
                opacity: [0, 1, 1, 0],
                scale: [0.55, 1.18, 1.02, 0.92],
                y: [8, -22, -24, -30],
                x: [0, -3, 3, 0],
              }}
              transition={{ duration: 1.28, times: [0, 0.22, 0.8, 1], ease: MOTION_EASE.outExpo }}
            >
              {en ? `Roll ×${reaction.comboCount}` : `洗卡 ×${reaction.comboCount}`}
            </m.span>
          )}
        </>
      )}

      {/* 5. VITUS SPEND: Golden-White Ascending Arbiter Light Rays + Twin Diamond-Gold Crest Arcs */}
      {reaction.kind === 'vitus_spend' && (
        <>
          <m.span
            className="ordisFxArbiterRay is-ray-left"
            initial={{ opacity: 0, scaleY: 0.2 }}
            animate={{ opacity: [0, 0.86, 0.58, 0], scaleY: [0.2, 1.18, 1.05, 0.4] }}
            transition={{ delay: 0.05, duration: 1.02, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxArbiterRay is-ray-center"
            initial={{ opacity: 0, scaleY: 0.2 }}
            animate={{ opacity: [0, 0.96, 0.72, 0], scaleY: [0.2, 1.32, 1.15, 0.45] }}
            transition={{ duration: 1.08, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxArbiterRay is-ray-right"
            initial={{ opacity: 0, scaleY: 0.2 }}
            animate={{ opacity: [0, 0.86, 0.58, 0], scaleY: [0.2, 1.18, 1.05, 0.4] }}
            transition={{ delay: 0.1, duration: 1.02, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxDiamondCrest is-outer"
            initial={{ opacity: 0, scale: 0.56, rotate: 45 }}
            animate={{ opacity: [0, 0.94, 0], scale: [0.56, 1.48, 1.78], rotate: 45 }}
            transition={{ duration: 0.96, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxDiamondCrest is-inner"
            initial={{ opacity: 0, scale: 0.44, rotate: 45 }}
            animate={{ opacity: [0, 0.84, 0], scale: [0.44, 1.16, 1.42], rotate: 45 }}
            transition={{ delay: 0.12, duration: 0.88, ease: MOTION_EASE.outExpo }}
          />
        </>
      )}

      {/* 6. DUCAT SPEND: Warm Orokin Gold Double Ripple (coins sweep in wide golden fountain to the side) */}
      {reaction.kind === 'ducat_spend' && (
        <>
          <m.span
            className="ordisFxRing is-ducat-shimmer"
            initial={{ opacity: 0, scale: 0.62, rotate: 0 }}
            animate={{ opacity: [0, 0.9, 0], scale: [0.62, 1.66, 1.96], rotate: 40 }}
            transition={{ duration: 0.88, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxRing is-ducat-shimmer-inner"
            initial={{ opacity: 0, scale: 0.48, rotate: 0 }}
            animate={{ opacity: [0, 0.78, 0], scale: [0.48, 1.32, 1.58], rotate: -35 }}
            transition={{ delay: 0.12, duration: 0.82, ease: MOTION_EASE.outExpo }}
          />
        </>
      )}

      {/* 7. AYA EXCHANGE: Beat 1 Violet Suction Rings → Beat 2 Void Cross-Flash & 44px Void Relic Pop */}
      {reaction.kind === 'aya_exchange' && (
        <>
          {/* Beat 1 (0–440ms): Violet-blue suction ring collapsing inward as Aya arrives from left & right */}
          <m.span
            className="ordisFxRing is-aya-suction"
            initial={{ opacity: 0, scale: 1.72, rotate: 0 }}
            animate={{ opacity: [0, 0.9, 0], scale: [1.72, 0.56, 0.34], rotate: -75 }}
            transition={{ duration: 0.44, ease: MOTION_EASE.outQuart }}
          />
          {/* Beat 2 (420ms+): Golden-violet transmutation rings + 4-point Cross-Flash + 44px Void Relic */}
          <m.span
            className="ordisFxRing is-aya-transmute-outer"
            initial={{ opacity: 0, scale: 0.42, rotate: 0 }}
            animate={{ opacity: [0, 0.96, 0], scale: [0.42, 1.72, 2.08], rotate: 85 }}
            transition={{ delay: 0.36, duration: 0.94, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxRing is-aya-transmute-inner"
            initial={{ opacity: 0, scale: 0.54, rotate: 0 }}
            animate={{ opacity: [0, 0.88, 0], scale: [0.54, 1.36, 1.6], rotate: -95 }}
            transition={{ delay: 0.4, duration: 0.86, ease: MOTION_EASE.outExpo }}
          />
          <TransmutedVoidRelic src={relicSrc} count={relicCount} />
        </>
      )}

      {/* Bold Floating +/- Delta Pop right near Ordis (strictly GPU transform + opacity) */}
      <m.span
        className={`ordisFxDeltaPop is-${reaction.kind}`}
        initial={deltaPopInitial}
        animate={deltaPopAnimate}
        transition={{
          delay: reaction.kind === 'aya_exchange' ? 0.42 : 0.08,
          duration: 1.24,
          times: [0, 0.22, 0.78, 1],
          ease: MOTION_EASE.outExpo,
        }}
      >
        <span className="ordisFxDeltaPopInner">{floatingDeltaLabel}</span>
      </m.span>

      {/* Authentic Warframe Item Sprites (22–26px hero scale, strictly GPU transform + opacity, <= 12) */}
      {particles.map(p => (
        <m.img
          key={p.id}
          src={spriteSrc}
          alt=""
          draggable={false}
          className={`ordisFxSprite is-${reaction.kind}`}
          style={{
            width: `${p.size}px`,
            height: `${p.size}px`,
            marginTop: `${-p.size / 2}px`,
            marginLeft: `${-p.size / 2}px`,
          }}
          initial={{
            opacity: 0,
            x: p.xFrames[0],
            y: p.yFrames[0],
            scale: p.scaleFrames[0],
            rotate: p.rotFrames[0],
          }}
          animate={{
            opacity: p.opacityFrames,
            x: p.xFrames,
            y: p.yFrames,
            scale: p.scaleFrames,
            rotate: p.rotFrames,
          }}
          transition={{
            delay: p.delay,
            duration: p.duration,
            times: p.times,
            ease: reaction.kind === 'plat_spend' ? 'easeIn' : MOTION_EASE.outExpo,
          }}
        />
      ))}
    </div>
  );
}

/**
 * Floating Rolling Balance Capsule anchored cleanly above/below Ordis.
 * Respects Tier 1 reduced motion (crisp 120ms opacity fade, static final numbers, zero data loss).
 */
function reactionPromptCta(
  reaction: OrdisReactionEvent,
  en: boolean,
): { label: string; prompt: string } | null {
  switch (reaction.kind) {
    case 'vitus_gain':
    case 'vitus_spend':
      return {
        label: en ? 'Arbitration Report' : '查看仲裁收益',
        prompt: en
          ? 'Review my recent Arbitration Vitus Essence yields and suggest the highest-value Arbiters Honors purchases.'
          : '帮我分析近期仲裁的生息精华收益，并推荐均衡仲裁者商店里最值得兑换的物品',
      };
    case 'kuva_gain':
    case 'kuva_spend':
      return {
        label: en ? 'Ask Ordis: Audit Rivens' : '让奥迪斯评紫卡',
        prompt: en
          ? 'Audit my Riven stash quality grades and tell me which Rivens are worth rolling next.'
          : '帮我评估仓库里紫卡的词条品质评级，指出哪些值得继续投入赤毒洗练',
      };
    case 'plat_gain':
    case 'plat_spend':
      return {
        label: en ? 'Review Trade P&L' : '复盘交易盈亏',
        prompt: en
          ? 'Review my recent trade ledger P&L, net Platinum flow, and top earning items.'
          : '帮我复盘近期交易账本的白金收支净流，并列出最赚钱的交易物品',
      };
    case 'steel_essence_gain':
      return {
        label: en ? 'Teshin Honors' : '钢铁荣誉建议',
        prompt: en
          ? "Review Teshin's Steel Path Honors rotation and recommend the best ways to spend my Steel Essence."
          : '帮我分析钢铁之路大叔商店当期值得兑换的奖励，规划钢铁精华用途',
      };
    case 'aya_gain':
    case 'aya_exchange':
      return {
        label: en ? 'Optimize Aya Relics' : '测算重生收益',
        prompt: en
          ? 'Optimize how to spend my remaining Aya on current Prime Resurgence relics for maximum Platinum.'
          : '仓库里剩余的阿耶怎么换当期重生核桃收益最高？',
      };
    case 'ducat_spend':
      return {
        label: en ? 'Check Baro Value' : '查奸商高性价比',
        prompt: en
          ? "Rank Baro Ki'Teer's remaining manifest by Plat per 100 Ducats and my unowned items."
          : '按每百杜卡德白金性价比和未精通优先级，看看巴罗还有哪些值得买的货',
      };
    default:
      return null;
  }
}

export function OrdisReactionCapsule({
  reaction,
  en,
  reduced,
  alignRight,
  below,
  onDismiss,
  onPauseChange,
  onOpenPrompt,
}: {
  reaction: OrdisReactionEvent | null;
  en: boolean;
  reduced: boolean;
  alignRight: boolean;
  below: boolean;
  onDismiss: () => void;
  onPauseChange: (paused: boolean) => void;
  onOpenPrompt?: (prompt: string, autoSend: boolean) => void;
}) {
  const { displayBalance, phase, isAddition } = useReactionBalanceChoreography(reaction, reduced);
  const platSuffix = reaction && (reaction.kind === 'plat_gain' || reaction.kind === 'plat_spend') ? 'p' : undefined;

  return (
    <AnimatePresence>
      {reaction && (
        <m.div
          key={reaction.id}
          className={
            `ordisReactionCapsule is-${reaction.kind} is-tier-${reaction.tier}` +
            (alignRight ? ' is-align-right' : ' is-align-left') +
            (below ? ' is-below' : '') +
            (reduced ? ' is-reduced' : '')
          }
          role="status"
          aria-live="polite"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: below ? -8 : 8, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: below ? -5 : 5, scale: 0.98 }}
          transition={
            reduced
              ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
              : { duration: 0.2, ease: MOTION_EASE.outExpo }
          }
          onMouseEnter={() => onPauseChange(true)}
          onMouseLeave={() => onPauseChange(false)}
          onClick={onDismiss}
        >
          <div className="ordisReactionTopRow">
            <span className="ordisCommsHeaderLeft">
              <span className="ordisVoiceBars" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
              <span className="ordisReactionTag">{reactionTagLabel(reaction.kind, en)}</span>
            </span>
            <button
              type="button"
              className="ordisBubbleClose"
              aria-label={en ? 'Dismiss notification' : '关闭提醒'}
              onClick={e => {
                e.stopPropagation();
                onDismiss();
              }}
            >
              <X size={11} />
            </button>
          </div>

          <div
            className={
              'ordisReactionMetricRow' +
              (isAddition ? ' is-addition' : '') +
              (phase !== 'idle' ? ` is-phase-${phase}` : '')
            }
          >
            {!reduced && isAddition && (
              <m.span
                className="ordisReactionAddSheen"
                aria-hidden="true"
                initial={{ opacity: 0, x: '90%' }}
                animate={{ opacity: [0, 0.85, 0], x: ['90%', '-15%', '-95%'] }}
                transition={{ delay: 0.16, duration: 0.56, ease: MOTION_EASE.outExpo }}
              />
            )}

            <span className="ordisReactionIconWrap">
              <OrdisResourceIcon kind={reaction.kind} size={18} />
            </span>

            {displayBalance !== null ? (
              reduced || !isAddition ? (
                <span className="ordisReactionBalance tabular-nums">
                  <MotionNumber
                    value={displayBalance}
                    duration={420}
                    suffix={platSuffix}
                  />
                </span>
              ) : (
                <m.span
                  className={
                    'ordisReactionBalance tabular-nums is-addition-counter' +
                    (phase === 'rolling' ? ' is-rolling' : '') +
                    (phase === 'landed' ? ' is-landed' : '')
                  }
                  initial={false}
                  animate={phase === 'landed' ? { scale: [1, 1.075, 1] } : { scale: 1 }}
                  transition={{ duration: 0.34, ease: MOTION_EASE.outExpo }}
                >
                  <MotionNumber
                    value={displayBalance}
                    duration={420}
                    suffix={platSuffix}
                  />
                </m.span>
              )
            ) : (
              <span className="ordisReactionBalance tabular-nums is-delta-only">
                {formatSignedNumber(reaction.delta)}
                {platSuffix ?? ''}
              </span>
            )}

            {reduced || !isAddition ? (
              <span className={`ordisReactionDeltaPill tabular-nums is-${reaction.kind}`}>
                {formatReactionDeltaPill(reaction, en)}
              </span>
            ) : (
              <m.span
                className={`ordisReactionDeltaPill tabular-nums is-${reaction.kind} is-addition-pill`}
                initial={{ opacity: 0, x: 14, scale: 0.92 }}
                animate={{
                  opacity: [0, 1, 1, 0.96],
                  x: [14, 0, -10, 0],
                  scale: [0.92, 1.08, 0.96, 1],
                }}
                transition={{
                  duration: 0.62,
                  times: [0, 0.22, 0.44, 1],
                  ease: MOTION_EASE.outExpo,
                }}
              >
                {formatReactionDeltaPill(reaction, en)}
              </m.span>
            )}
          </div>

          <p className="ordisReactionQuip">
            {reaction.quip.text}
            {reaction.quip.glitchText && (
              <span className="ordisGlitchInline">{reaction.quip.glitchText}</span>
            )}
            {reaction.quip.afterGlitchText}
          </p>

          {(() => {
            const cta = reactionPromptCta(reaction, en);
            if (!cta) return null;
            return (
              <div className="ordisReactionCtaRow">
                <button
                  type="button"
                  className="ordisReactionCtaBtn"
                  onClick={e => {
                    e.stopPropagation();
                    onDismiss();
                    if (onOpenPrompt) {
                      onOpenPrompt(cta.prompt, true);
                    } else if (typeof window !== 'undefined') {
                      window.dispatchEvent(
                        new CustomEvent<OrdisOpenPromptDetail>(ORDIS_OPEN_WITH_PROMPT_EVENT, {
                          detail: { prompt: cta.prompt, autoSend: true },
                        }),
                      );
                    }
                  }}
                >
                  <span>{cta.label}</span>
                  <ArrowUpRight size={11} />
                </button>
              </div>
            );
          })()}
        </m.div>
      )}
    </AnimatePresence>
  );
}

/**
 * Compact inline reaction banner surfaced inside AssistantDrawer header area when open.
 */
export function OrdisReactionInlineBanner({
  reaction,
  en,
  reduced,
  onDismiss,
}: {
  reaction: OrdisReactionEvent | null;
  en: boolean;
  reduced: boolean;
  onDismiss: () => void;
}) {
  const { displayBalance } = useReactionBalanceChoreography(reaction, reduced);

  return (
    <AnimatePresence initial={false}>
      {reaction && (
        <m.div
          key={reaction.id}
          className={`cmdReactionBanner is-${reaction.kind}`}
          role="status"
          aria-live="polite"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
          transition={
            reduced
              ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
              : { duration: 0.18, ease: MOTION_EASE.outExpo }
          }
        >
          <span className="cmdReactionIcon">
            <OrdisResourceIcon kind={reaction.kind} size={15} />
          </span>

          <span className="cmdReactionNumbers">
            {displayBalance !== null && (
              <span className="cmdReactionBalance cmdTabular">
                <MotionNumber
                  value={displayBalance}
                  duration={400}
                  suffix={reaction.kind === 'plat_gain' || reaction.kind === 'plat_spend' ? 'p' : undefined}
                />
              </span>
            )}
            <span className={`ordisReactionDeltaPill is-${reaction.kind}`}>
              {formatReactionDeltaPill(reaction, en)}
            </span>
          </span>

          <span
            className="cmdReactionQuip"
            title={`${reaction.quip.text}${reaction.quip.glitchText ?? ''}${reaction.quip.afterGlitchText ?? ''}`}
          >
            {reaction.quip.text}
            {reaction.quip.glitchText && (
              <span className="ordisGlitchInline">{reaction.quip.glitchText}</span>
            )}
            {reaction.quip.afterGlitchText}
          </span>

          <button
            type="button"
            className="cmdReactionDismiss"
            aria-label={en ? 'Dismiss' : '关闭'}
            onClick={onDismiss}
          >
            <X size={12} />
          </button>
        </m.div>
      )}
    </AnimatePresence>
  );
}
