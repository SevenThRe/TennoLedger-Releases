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
  endo_spend: '/reference/ui/endo.png',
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
    case 'endo_spend':
      return `-${grouped} Endo`;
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
      return en ? 'VAULT INTAKE · PLATINUM' : '白金入库 · 交易结算';
    case 'plat_spend':
      return en ? 'VAULT OUTFLOW · PLATINUM' : '白金支出 · 账本更新';
    case 'endo_spend':
      return en ? 'MOD FOUNDRY · ENDO FORGE' : '聚变熔炉 · ENDO 注入';
    case 'kuva_spend':
      return en ? 'RIVEN CYCLE · KUVA VORTEX' : '裂罅重铸 · 赤毒旋涡';
    case 'ducat_spend':
      return en ? 'VOID TRADER · DUCATS' : '虚空商人 · 杜卡德';
    case 'aya_exchange':
      return en ? 'VOID TRANSMUTATION · RELIC' : '虚空嬗变 · 阿耶换核';
  }
}

function useRollingBalance(reaction: OrdisReactionEvent | null, reduced: boolean): number | null {
  const [displayValue, setDisplayValue] = useState<number | null>(() => {
    if (!reaction) return null;
    if (reduced || reaction.oldValue === null) return reaction.newValue;
    return reaction.oldValue;
  });

  useEffect(() => {
    if (!reaction) {
      setDisplayValue(null);
      return;
    }
    if (reaction.newValue === null) {
      setDisplayValue(reaction.oldValue);
      return;
    }
    if (reduced || reaction.oldValue === null || reaction.oldValue === reaction.newValue) {
      setDisplayValue(reaction.newValue);
      return;
    }
    setDisplayValue(reaction.oldValue);
    const timer = setTimeout(() => {
      setDisplayValue(reaction.newValue);
    }, 220);
    return () => clearTimeout(timer);
  }, [reaction?.id, reaction?.oldValue, reaction?.newValue, reduced]);

  return displayValue;
}

type SpriteParticleSpec = {
  id: number;
  startX: number;
  startY: number;
  midX: number;
  midY: number;
  endX: number;
  endY: number;
  delay: number;
  duration: number;
  size: number;
  startRot: number;
  endRot: number;
};

function buildSpriteParticles(reaction: OrdisReactionEvent): SpriteParticleSpec[] {
  const count = Math.min(MAX_REACTION_PARTICLES, Math.max(4, reaction.particleCount));
  const items: SpriteParticleSpec[] = [];

  for (let i = 0; i < count; i += 1) {
    const t = i / count;
    const angle = t * Math.PI * 2 - Math.PI / 2 + (i % 2 === 0 ? 0.14 : -0.1);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);

    if (reaction.kind === 'plat_gain') {
      // Real Platinum icons arc inward along clean orbital trajectories into Ordis's core
      const r = 68 + (i % 3) * 11;
      const tangAngle = angle + 0.48;
      items.push({
        id: i,
        startX: cos * r,
        startY: sin * r,
        midX: Math.cos(tangAngle) * (r * 0.54),
        midY: Math.sin(tangAngle) * (r * 0.54),
        endX: 0,
        endY: 0,
        delay: 0.04 + (i % 6) * 0.052,
        duration: 0.62 + (i % 3) * 0.07,
        size: reaction.tier === 'large' && i % 3 === 0 ? 20 : 16,
        startRot: -14 + (i % 3) * 14,
        endRot: 18 + (i % 2) * 14,
      });
    } else if (reaction.kind === 'plat_spend') {
      // Real Platinum icons drift outward/upward and fade out cleanly
      const spread = ((i / Math.max(1, count - 1)) - 0.5) * 108;
      const lift = -58 - (i % 3) * 16;
      items.push({
        id: i,
        startX: spread * 0.18,
        startY: -4 + (i % 2) * 8,
        midX: spread * 0.64,
        midY: lift * 0.58,
        endX: spread,
        endY: lift,
        delay: 0.03 + i * 0.05,
        duration: 0.8 + (i % 3) * 0.08,
        size: 16,
        startRot: -8 + (i % 3) * 8,
        endRot: (spread >= 0 ? 1 : -1) * (16 + (i % 3) * 10),
      });
    } else if (reaction.kind === 'endo_spend') {
      // Real Endo orbs spiral inward into the fusion core
      const r = 74 + (i % 3) * 9;
      const spiralAngle = angle + 0.88;
      items.push({
        id: i,
        startX: cos * r,
        startY: sin * r,
        midX: Math.cos(spiralAngle) * (r * 0.46),
        midY: Math.sin(spiralAngle) * (r * 0.46),
        endX: 0,
        endY: 0,
        delay: 0.03 + i * 0.045,
        duration: 0.68 + (i % 2) * 0.08,
        size: i % 3 === 0 ? 19 : 15,
        startRot: -12,
        endRot: 36,
      });
    } else if (reaction.kind === 'kuva_spend') {
      // Real Kuva vials swirl tightly around Ordis's core and burn away
      const r = 56 + (i % 3) * 12;
      const swirl1 = angle + 1.25;
      const swirl2 = angle + 2.35;
      items.push({
        id: i,
        startX: cos * r,
        startY: sin * r,
        midX: Math.cos(swirl1) * (r * 0.62),
        midY: Math.sin(swirl1) * (r * 0.62),
        endX: Math.cos(swirl2) * 10,
        endY: Math.sin(swirl2) * 10,
        delay: 0.02 + (i % 5) * 0.048,
        duration: reaction.tier === 'large' ? 0.74 : 0.86,
        size: i % 2 === 0 ? 19 : 16,
        startRot: -18 + (i % 3) * 12,
        endRot: 38 + (i % 2) * 24,
      });
    } else if (reaction.kind === 'ducat_spend') {
      // Real Ducat coins arc smoothly outward like a Baro Ki'Teer payment
      const arcAngle = -Math.PI * 0.88 + (i / Math.max(1, count - 1)) * (Math.PI * 0.76);
      const dist = 64 + (i % 3) * 14;
      const ex = Math.cos(arcAngle) * dist;
      const ey = Math.sin(arcAngle) * dist;
      items.push({
        id: i,
        startX: Math.cos(arcAngle) * 14,
        startY: Math.sin(arcAngle) * 14,
        midX: ex * 0.62,
        midY: ey * 0.74 - 10,
        endX: ex,
        endY: ey + 14,
        delay: 0.04 + i * 0.048,
        duration: 0.86 + (i % 3) * 0.08,
        size: i % 2 === 0 ? 18 : 15,
        startRot: -12,
        endRot: i % 2 === 0 ? 28 : -28,
      });
    } else {
      // aya_exchange Phase A: Real Aya icons fly from left & right into Ordis's core
      const side = i % 2 === 0 ? -1 : 1;
      const row = Math.floor(i / 2);
      const sx = side * (72 + (row % 3) * 12);
      const sy = -22 + row * 14;
      items.push({
        id: i,
        startX: sx,
        startY: sy,
        midX: side * 34,
        midY: sy * 0.3 - 8,
        endX: 0,
        endY: 0,
        delay: 0.02 + row * 0.048,
        duration: 0.42,
        size: 18,
        startRot: side * -14,
        endRot: side * 8,
      });
    }
  }

  return items;
}

/**
 * Phase B of Aya → Relic Void Transmutation:
 * Real Warframe Void Relic artwork levitating cleanly out of the Orokin transmutation ring.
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
    <m.div
      className="ordisFxRelicStage"
      initial={{ opacity: 0, y: -4, scale: 0.36 }}
      animate={{
        opacity: [0, 1, 1, 1, 0],
        y: [-4, -52, -57, -54, -64],
        scale: [0.36, 1.08, 1, 1.02, 0.9],
      }}
      transition={{
        delay: 0.38,
        duration: 1.58,
        times: [0, 0.24, 0.56, 0.82, 1],
        ease: MOTION_EASE.outExpo,
      }}
    >
      {/* Thin Orokin holo halo behind the real Void Relic */}
      <m.span
        className="ordisFxRelicHalo"
        initial={{ opacity: 0, scale: 0.6, rotate: 0 }}
        animate={{ opacity: [0, 0.9, 0.55, 0], scale: [0.6, 1.15, 1.08, 1.28], rotate: 60 }}
        transition={{ delay: 0.42, duration: 1.45, ease: 'easeOut' }}
      />

      <img
        src={imgSrc}
        alt=""
        aria-hidden="true"
        draggable={false}
        width={48}
        height={48}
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
        animate={{ opacity: [0, 0.95, 0], scale: [0.35, 1.2, 0.5], rotate: [0, 45, 90] }}
        transition={{ delay: 0.68, duration: 0.65, ease: 'easeOut' }}
      />

      {count > 0 && (
        <m.span
          className="ordisFxRelicBadge"
          initial={{ opacity: 0, scale: 0.65, y: 4 }}
          animate={{ opacity: [0, 1, 1, 0], scale: [0.65, 1.06, 1, 0.92], y: [4, 0, 0, -4] }}
          transition={{ delay: 0.5, duration: 1.38, times: [0, 0.2, 0.8, 1], ease: MOTION_EASE.outExpo }}
        >
          ×{count}
        </m.span>
      )}
    </m.div>
  );
}

/**
 * Pure GPU-composited Warframe-authentic sprite & Orokin holo-ring choreography layered around Ordis.
 * Strictly returns null when Reduce Motion (Tier 2 disabled) is active.
 */
export function OrdisReactionFx({
  reaction,
  reduced,
}: {
  reaction: OrdisReactionEvent | null;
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
  const relicCount =
    reaction.kind === 'aya_exchange' ? Math.max(1, Math.abs(Math.round(reaction.delta))) : 0;
  const spriteSrc = WARFRAME_RESOURCE_ART[reaction.kind];
  const isOutward = reaction.kind === 'plat_spend' || reaction.kind === 'ducat_spend';

  return (
    <div
      key={reaction.id}
      className={`ordisReactionFxLayer is-${reaction.kind} is-tier-${reaction.tier}`}
      aria-hidden="true"
    >
      {/* Thin Abstract Orokin UI Holo Rings (matching Ordis's existing HUD language) */}
      {reaction.kind === 'plat_gain' && (
        <>
          <m.span
            className="ordisFxRing is-plat-core"
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: [0, 0.9, 0], scale: [0.5, 1.42, 1.66] }}
            transition={{ delay: 0.34, duration: 0.64, ease: MOTION_EASE.outExpo }}
          />
          {isLarge && (
            <>
              <m.span
                className="ordisFxRing is-plat-shock-a"
                initial={{ opacity: 0, scale: 0.52 }}
                animate={{ opacity: [0, 0.86, 0], scale: [0.52, 1.85, 2.2] }}
                transition={{ delay: 0.38, duration: 0.88, ease: MOTION_EASE.outExpo }}
              />
              <m.span
                className="ordisFxRing is-plat-shock-b"
                initial={{ opacity: 0, scale: 0.44, rotate: 0 }}
                animate={{ opacity: [0, 0.68, 0], scale: [0.44, 2.12, 2.48], rotate: 45 }}
                transition={{ delay: 0.48, duration: 0.96, ease: MOTION_EASE.outExpo }}
              />
            </>
          )}
        </>
      )}

      {reaction.kind === 'plat_spend' && (
        <m.span
          className="ordisFxRing is-plat-spend"
          initial={{ opacity: 0, scale: 1.28 }}
          animate={{ opacity: [0, 0.68, 0], scale: [1.28, 0.8, 0.64] }}
          transition={{ duration: 0.72, ease: MOTION_EASE.outQuart }}
        />
      )}

      {reaction.kind === 'endo_spend' && (
        <>
          <m.span
            className="ordisFxRing is-endo-forge"
            initial={{ opacity: 0, scale: 1.72, rotate: 0 }}
            animate={{ opacity: [0, 0.9, 0], scale: [1.72, 0.66, 0.46], rotate: -100 }}
            transition={{ duration: 0.78, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxRing is-endo-flash"
            initial={{ opacity: 0, scale: 0.44 }}
            animate={{ opacity: [0, 0.92, 0], scale: [0.44, 1.38, 1.56] }}
            transition={{ delay: 0.45, duration: 0.48, ease: 'easeOut' }}
          />
        </>
      )}

      {reaction.kind === 'kuva_spend' && (
        <>
          <m.span
            className="ordisFxRing is-kuva-vortex"
            initial={{ opacity: 0, scale: 1.52, rotate: 0 }}
            animate={{
              opacity: [0, 0.94, 0.72, 0],
              scale: [1.52, 1.04, 0.82, 0.58],
              rotate: isLarge ? 300 : 200,
            }}
            transition={{ duration: 0.92, ease: MOTION_EASE.outQuart }}
          />
          <m.span
            className="ordisFxRing is-kuva-cyan-flicker"
            initial={{ opacity: 0, scale: 0.85, rotate: 0 }}
            animate={{
              opacity: [0, 0.68, 0.24, 0.72, 0],
              scale: [0.85, 1.3, 1.14, 1.46, 1.58],
              rotate: -135,
            }}
            transition={{ delay: 0.12, duration: 0.74, ease: 'easeOut' }}
          />
        </>
      )}

      {reaction.kind === 'ducat_spend' && (
        <m.span
          className="ordisFxRing is-ducat-shimmer"
          initial={{ opacity: 0, scale: 0.65, rotate: 0 }}
          animate={{ opacity: [0, 0.84, 0], scale: [0.65, 1.62, 1.88], rotate: 35 }}
          transition={{ duration: 0.86, ease: MOTION_EASE.outExpo }}
        />
      )}

      {reaction.kind === 'aya_exchange' && (
        <>
          {/* Phase B: Thin violet-gold Orokin Void transmutation rings + real Void Relic */}
          <m.span
            className="ordisFxRing is-aya-transmute-outer"
            initial={{ opacity: 0, scale: 0.44, rotate: 0 }}
            animate={{ opacity: [0, 0.92, 0], scale: [0.44, 1.66, 2.02], rotate: 75 }}
            transition={{ delay: 0.34, duration: 0.92, ease: MOTION_EASE.outExpo }}
          />
          <m.span
            className="ordisFxRing is-aya-transmute-inner"
            initial={{ opacity: 0, scale: 0.56, rotate: 0 }}
            animate={{ opacity: [0, 0.84, 0], scale: [0.56, 1.32, 1.54], rotate: -90 }}
            transition={{ delay: 0.38, duration: 0.84, ease: MOTION_EASE.outExpo }}
          />
          <TransmutedVoidRelic src={relicSrc} count={relicCount} />
        </>
      )}

      {/* Authentic Warframe Item Sprites (GPU-only transform + opacity, strictly capped <= 12) */}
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
          }}
          initial={{
            opacity: 0,
            x: p.startX,
            y: p.startY,
            scale: isOutward ? 0.95 : 0.45,
            rotate: p.startRot,
          }}
          animate={{
            opacity: [0, 0.96, 0.88, 0],
            x: [p.startX, p.midX, p.endX],
            y: [p.startY, p.midY, p.endY],
            scale: isOutward ? [0.95, 1.06, 0.44] : [0.45, 1.08, 0.26],
            rotate: [p.startRot, (p.startRot + p.endRot) / 2, p.endRot],
          }}
          transition={{
            delay: p.delay,
            duration: p.duration,
            times: [0, 0.48, 0.82, 1],
            ease: MOTION_EASE.outExpo,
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
}: {
  reaction: OrdisReactionEvent | null;
  en: boolean;
  reduced: boolean;
  alignRight: boolean;
  below: boolean;
  onDismiss: () => void;
  onPauseChange: (paused: boolean) => void;
}) {
  const displayBalance = useRollingBalance(reaction, reduced);

  return (
    <AnimatePresence>
      {reaction && (
        <m.div
          key={reaction.id}
          className={
            `ordisReactionCapsule is-${reaction.kind} is-tier-${reaction.tier}` +
            (alignRight ? ' is-align-right' : ' is-align-left') +
            (below ? ' is-below' : '')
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
            <span className="ordisReactionTag">{reactionTagLabel(reaction.kind, en)}</span>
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

          <div className="ordisReactionMetricRow">
            <span className="ordisReactionIconWrap">
              <OrdisResourceIcon kind={reaction.kind} size={18} />
            </span>

            {displayBalance !== null ? (
              <span className="ordisReactionBalance">
                <MotionNumber
                  value={displayBalance}
                  duration={420}
                  suffix={reaction.kind === 'plat_gain' || reaction.kind === 'plat_spend' ? 'p' : undefined}
                />
              </span>
            ) : (
              <span className="ordisReactionBalance is-delta-only">
                {formatSignedNumber(reaction.delta)}
                {reaction.kind === 'plat_gain' || reaction.kind === 'plat_spend' ? 'p' : ''}
              </span>
            )}

            <span className={`ordisReactionDeltaPill is-${reaction.kind}`}>
              {formatReactionDeltaPill(reaction, en)}
            </span>
          </div>

          <p className="ordisReactionQuip">
            {reaction.quip.text}
            {reaction.quip.glitchText && (
              <span className="ordisGlitchInline">{reaction.quip.glitchText}</span>
            )}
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
                    if (typeof window !== 'undefined') {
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
  const displayBalance = useRollingBalance(reaction, reduced);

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

          <span className="cmdReactionQuip" title={reaction.quip.text}>
            {reaction.quip.text}
            {reaction.quip.glitchText && (
              <span className="ordisGlitchInline">{reaction.quip.glitchText}</span>
            )}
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
