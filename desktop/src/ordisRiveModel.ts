import {
  DEFAULT_COMPANION_APPEARANCE,
  getCompanionBehaviorProfile,
  getCompanionPetSpec,
  parseCompanionAppearance,
  type OrdisAppearance,
} from './companionPetRegistryModel.ts';
import type {
  OrdisBehavior,
  OrdisDragInertia,
  OrdisFacing,
  OrdisMood,
} from './ordisModel.ts';
import type { OrdisReactionKind } from './ordisReactionModel.ts';

export const ORDIS_RIVE_ARTBOARD = 'OrdisSentinel';
export const ORDIS_RIVE_STATE_MACHINE = 'OrdisStateMachine';
export const ORDIS_RIVE_VIEW_MODEL = 'OrdisVM';

export type OrdisPropKind = 0 | 1 | 2 | 3;

export type OrdisChatterBobStep = 0 | 1 | 2 | 3;

export type OrdisRiveTargetParams = {
  appearance?: OrdisAppearance;
  mood: OrdisMood | 'doze';
  facing: OrdisFacing;
  behavior?: OrdisBehavior;
  reactionKind?: OrdisReactionKind | null;
  look?: { dx: number; dy: number; tiltDeg?: number; engaged?: boolean };
  dragInertia?: OrdisDragInertia;
  flightVelocity?: { vx: number; vy: number } | null;
  diveTiltOverride?: number | null;
  turnXOverride?: number | null;
  talking?: boolean;
  voiceLevel?: number;
  glitchVoice?: boolean;
  chatterBobStep?: OrdisChatterBobStep;
  propKind?: OrdisPropKind;
  reduced?: boolean;
};

export type OrdisRiveTargets = {
  turnX: number;
  lookY: number;
  diveTilt: number;
  moodNum: number;
  propKind: OrdisPropKind;
  alertActive: boolean;
  scanActive: boolean;
  voidOut: boolean;
  talking: boolean;
  voiceLevel: number;
  glitchVoice: boolean;
  reducedMotion: boolean;
};

export type OrdisSwoopPoint = {
  x: number;
  y: number;
};

export type OrdisSwoopFrame = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  diveTilt: number;
  turnX: number;
  facing: OrdisFacing;
};

export type OrdisSwoopTrajectory = {
  appearance: OrdisAppearance;
  durationFrames: number;
  durationMs: number;
  arcLiftPx: number;
  frames: OrdisSwoopFrame[];
};

const MOOD_TO_NUM: Readonly<Record<OrdisMood | 'doze', number>> = {
  idle: 0,
  curious: 1,
  ready: 2,
  thinking: 3,
  glitch: 4,
  happy: 5,
  docked: 6,
  doze: 7,
  smug: 8,
  comfort: 9,
};

const GAIN_REACTIONS: ReadonlySet<OrdisReactionKind> = new Set<OrdisReactionKind>([
  'plat_gain',
  'endo_gain',
  'vitus_gain',
  'steel_essence_gain',
  'aya_gain',
  'kuva_gain',
]);

const BASE_SWOOP_ARC_LIFT_PX = 54;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (min > max) return min;
  return Math.min(max, Math.max(min, value));
}

function finiteOrZero(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function round3(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return rounded === 0 ? 0 : rounded;
}

const CHATTER_BOB_POSES: readonly { lookY: number; tiltScale: number }[] = [
  { lookY: -0.18, tiltScale: 0.14 },
  { lookY: 0.1, tiltScale: -0.08 },
  { lookY: -0.15, tiltScale: 0.11 },
  { lookY: -0.06, tiltScale: 0.04 },
];

function resolveMoodNum(
  mood: OrdisMood | 'doze',
  behavior: OrdisBehavior,
  reactionKind: OrdisReactionKind | null,
  activeTalking: boolean,
  reducedMotion: boolean,
): number {
  if (mood === 'glitch' || reactionKind === 'kuva_spend') return 4;
  if (reactionKind && GAIN_REACTIONS.has(reactionKind)) return 5;
  if ((behavior === 'doze' || mood === 'doze') && reactionKind === null) {
    return activeTalking ? 0 : 7;
  }
  if (mood === 'idle' && reactionKind === null && !reducedMotion) {
    if (
      behavior === 'look_around' ||
      behavior === 'patrol_hop' ||
      behavior === 'scanner_sweep'
    ) {
      return 1;
    }
    if (behavior === 'relic_crack' || behavior === 'shawzin_jam') {
      return 5;
    }
  }
  return Object.prototype.hasOwnProperty.call(MOOD_TO_NUM, mood) ? MOOD_TO_NUM[mood] : 0;
}

function resolveDiveTilt(
  facing: OrdisFacing,
  dragInertia: OrdisDragInertia | undefined,
  flightVelocity: { vx: number; vy: number } | null | undefined,
  diveTiltOverride: number | null | undefined,
  bankSensitivity = 1,
): number {
  if (typeof diveTiltOverride === 'number' && Number.isFinite(diveTiltOverride)) {
    return round3(clamp(diveTiltOverride, -1, 1));
  }

  const facingSign = facing === 'left' ? -1 : 1;
  const cloakBank = dragInertia ? clamp(-finiteOrZero(dragInertia.cloakSwayDeg) / 10, -1, 1) : 0;

  if (flightVelocity) {
    const vx = finiteOrZero(flightVelocity.vx);
    const vy = finiteOrZero(flightVelocity.vy);
    const speed = Math.hypot(vx, vy);
    if (speed > 0.05) {
      const bankSign = Math.abs(vx) >= 0.25 ? (vx > 0 ? 1 : -1) : facingSign;
      const baseBank = clamp(speed / 14, 0, 1) * bankSign;
      return round3(clamp((baseBank + cloakBank * 0.22) * bankSensitivity, -1, 1));
    }
  }

  if (dragInertia) {
    const bodyBank = clamp(finiteOrZero(dragInertia.bodyTiltDeg) / 14, -1, 1);
    const hx = clamp(bodyBank * 0.74 + cloakBank * 0.42, -1, 1);
    const vyMag = clamp(Math.abs(finiteOrZero(dragInertia.lidLagY)) / 16, 0, 1);
    const combined = clamp(Math.hypot(hx, vyMag * 0.85), 0, 1);
    if (combined > 0.005) {
      const bankSign = Math.abs(hx) >= 0.05 ? (hx > 0 ? 1 : -1) : facingSign;
      return round3(clamp(combined * bankSign * bankSensitivity, -1, 1));
    }
  }

  return 0;
}

export function resolveOrdisRiveTargets(params: OrdisRiveTargetParams): OrdisRiveTargets {
  const appearance = parseCompanionAppearance(params.appearance ?? DEFAULT_COMPANION_APPEARANCE);
  const profile = getCompanionBehaviorProfile(appearance);
  const behavior: OrdisBehavior = params.behavior ?? 'none';
  const reactionKind: OrdisReactionKind | null = params.reactionKind ?? null;
  const reducedMotion = Boolean(params.reduced);
  const facingSign = params.facing === 'left' ? -1 : 1;

  const isChatterBob = behavior === 'chatter_bob' && !reducedMotion;
  const activeTalking = (Boolean(params.talking) || isChatterBob) && !reducedMotion;
  const moodNum = resolveMoodNum(
    params.mood,
    behavior,
    reactionKind,
    activeTalking,
    reducedMotion,
  );
  const sleeping = moodNum === 7;
  const motionMuted = reducedMotion || sleeping;

  const baseTurnX = motionMuted
    ? 0
    : behavior === 'look_around'
      ? facingSign * 0.52
      : behavior === 'patrol_hop'
        ? facingSign * 0.42
        : 0;
  const lookDx = motionMuted ? 0 : finiteOrZero(params.look?.dx);
  const lidLagX = motionMuted ? 0 : finiteOrZero(params.dragInertia?.lidLagX);
  const cloakSwayDeg = motionMuted ? 0 : finiteOrZero(params.dragInertia?.cloakSwayDeg);
  const dragTurnShift = -lidLagX * 0.016 - cloakSwayDeg * 0.008;
  const scaledTurnX = (baseTurnX + lookDx * 0.14 + dragTurnShift) * profile.turnSensitivity;
  const turnX =
    typeof params.turnXOverride === 'number' && Number.isFinite(params.turnXOverride)
      ? round3(clamp(params.turnXOverride, -1, 1))
      : round3(clamp(scaledTurnX, -1, 1));

  const bobStep =
    params.chatterBobStep === 1 || params.chatterBobStep === 2 || params.chatterBobStep === 3
      ? params.chatterBobStep
      : 0;
  const bobPose = CHATTER_BOB_POSES[bobStep] ?? CHATTER_BOB_POSES[0];

  const lookDy = motionMuted ? 0 : finiteOrZero(params.look?.dy);
  const lidLagY = motionMuted ? 0 : finiteOrZero(params.dragInertia?.lidLagY);
  const behaviorLookY = isChatterBob
    ? bobPose.lookY
    : !motionMuted && behavior === 'look_around'
      ? profile.lookAroundYOffset
      : !motionMuted && behavior === 'patrol_hop'
        ? -0.06
        : 0;
  const lookY = round3(clamp(lookDy / 4.2 + lidLagY / 20 + behaviorLookY, -1, 1));

  const baseDiveTilt = resolveDiveTilt(
    params.facing,
    motionMuted ? undefined : params.dragInertia,
    motionMuted ? null : params.flightVelocity,
    params.diveTiltOverride,
    profile.bankSensitivity,
  );
  const diveTilt =
    isChatterBob && baseDiveTilt === 0 && params.diveTiltOverride == null
      ? round3(clamp(facingSign * bobPose.tiltScale * profile.bankSensitivity, -1, 1))
      : !motionMuted &&
          behavior === 'patrol_hop' &&
          baseDiveTilt === 0 &&
          params.diveTiltOverride == null
        ? round3(clamp(facingSign * 0.22 * profile.bankSensitivity, -1, 1))
        : baseDiveTilt;

  const rawProp = params.propKind;
  const propKind: OrdisPropKind =
    rawProp === 1 || rawProp === 2 || rawProp === 3 ? rawProp : 0;

  const talking = activeTalking && !sleeping;
  const voiceLevel =
    talking && !reducedMotion
      ? round3(clamp(finiteOrZero(params.voiceLevel), 0, 1))
      : 0;
  const glitchVoice =
    talking && !reducedMotion && Boolean(params.glitchVoice || moodNum === 4);

  return {
    turnX,
    lookY,
    diveTilt,
    moodNum,
    propKind,
    alertActive: behavior === 'alert_pulse',
    scanActive: behavior === 'scan_beam',
    voidOut: behavior === 'void_portal_out',
    talking,
    voiceLevel,
    glitchVoice,
    reducedMotion,
  };
}

function normalizeVec(x: number, y: number): { x: number; y: number } {
  const sx = finiteOrZero(x);
  const sy = finiteOrZero(y);
  const len = Math.hypot(sx, sy);
  if (len <= 1e-6) return { x: 0, y: 0 };
  return { x: sx / len, y: sy / len };
}

function outExpoNorm(u: number): number {
  const clamped = clamp(u, 0, 1);
  if (clamped <= 0) return 0;
  if (clamped >= 1) return 1;
  const denom = 1 - Math.pow(2, -6.5);
  return (1 - Math.pow(2, -6.5 * clamped)) / denom;
}

function smoothstep(u: number): number {
  const c = clamp(u, 0, 1);
  return c * c * (3 - 2 * c);
}

type SwoopSample = {
  x: number;
  y: number;
  diveTilt: number;
  turnX: number;
};

function sampleSwoop(
  t: number,
  startX: number,
  startY: number,
  targetX: number,
  targetY: number,
  ux: number,
  uy: number,
  ax: number,
  ay: number,
  dist: number,
  bankDir: number,
  restTurnX: number,
  arcLiftScale: number,
  bankSensitivity: number,
  turnSensitivity: number,
): SwoopSample {
  const dx = targetX - startX;
  const dy = targetY - startY;
  const coilPx = 7 * clamp(arcLiftScale, 0.35, 1.35);
  const leadTurn = clamp(0.7 * turnSensitivity, 0, 1) * bankDir;
  const tangentTurn = clamp(0.85 * turnSensitivity, 0, 1) * bankDir;

  if (t <= 0.16) {
    const u = t / 0.16;
    const coil = Math.sin(Math.PI * u);
    const x = startX - coilPx * coil * ux - coilPx * coil * ax;
    const y = startY - coilPx * coil * uy - coilPx * coil * ay;
    const diveTilt = -0.24 * bankSensitivity * bankDir * coil;
    const turnX = restTurnX + (leadTurn - restTurnX) * smoothstep(u);
    return { x, y, diveTilt, turnX };
  }

  if (t <= 0.76) {
    const u = (t - 0.16) / 0.6;
    const progress = outExpoNorm(u);
    const arc = BASE_SWOOP_ARC_LIFT_PX * arcLiftScale * 4 * u * (1 - u);
    const x = startX + dx * progress + ax * arc;
    const y = startY + dy * progress + ay * arc;
    const diveTilt = clamp(0.92 * bankSensitivity, 0, 1) * bankDir * Math.pow(Math.sin(Math.PI * u), 0.75);
    const turnBlend = u < 0.2 ? smoothstep(u / 0.2) : 1;
    const turnX = leadTurn + (tangentTurn - leadTurn) * turnBlend;
    return { x, y, diveTilt, turnX };
  }

  if (t <= 0.92) {
    const u = (t - 0.76) / 0.16;
    const flare = Math.sin(Math.PI * u);
    const overshootPx =
      (dist > 1 ? clamp(dist * 0.03, 4, 8) : 0) * clamp(arcLiftScale, 0.35, 1.25);
    const x = targetX + ux * overshootPx * flare;
    const y = targetY + uy * overshootPx * flare;
    const diveTilt = -clamp(0.34 * bankSensitivity, 0, 1) * bankDir * flare;
    const turnX = tangentTurn + (restTurnX - tangentTurn) * smoothstep(u);
    return { x, y, diveTilt, turnX };
  }

  const u = (t - 0.92) / 0.08;
  const settle = Math.sin(Math.PI * u) * (1 - u);
  const microPx = dist > 1 ? 1.5 * settle : 0;
  return {
    x: targetX - ux * microPx,
    y: targetY - uy * microPx,
    diveTilt: 0,
    turnX: restTurnX,
  };
}

export function resolveSwoopDurationMs(
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
): number {
  const frames = getCompanionBehaviorProfile(appearance).swoopDurationFrames;
  return Math.max(400, Math.round(frames * 16));
}

export function computeOrdisSwoopFrame(
  progress01: number,
  start: OrdisSwoopPoint,
  target: OrdisSwoopPoint,
  arcDirX: number,
  arcDirY: number,
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
): OrdisSwoopFrame {
  const profile = getCompanionBehaviorProfile(appearance);
  const t = clamp(finiteOrZero(progress01), 0, 1);
  const startX = finiteOrZero(start.x);
  const startY = finiteOrZero(start.y);
  const targetX = finiteOrZero(target.x);
  const targetY = finiteOrZero(target.y);

  const dx = targetX - startX;
  const dy = targetY - startY;
  const dist = Math.hypot(dx, dy);
  const travelUnit = normalizeVec(dx, dy);
  const arcUnit = normalizeVec(arcDirX, arcDirY);

  const bankDir =
    Math.abs(dx) >= 12
      ? dx > 0
        ? 1
        : -1
      : Math.abs(arcUnit.x) > 0.01
        ? arcUnit.x > 0
          ? 1
          : -1
        : 1;

  const restFacing: OrdisFacing =
    Math.abs(arcUnit.x) > 0.01
      ? arcUnit.x < 0
        ? 'left'
        : 'right'
      : dx < 0
        ? 'left'
        : 'right';
  const restTurnX = 0;

  const cur = sampleSwoop(
    t,
    startX,
    startY,
    targetX,
    targetY,
    travelUnit.x,
    travelUnit.y,
    arcUnit.x,
    arcUnit.y,
    dist,
    bankDir,
    restTurnX,
    profile.swoopArcLiftScale,
    profile.bankSensitivity,
    profile.turnSensitivity,
  );

  let vx = 0;
  let vy = 0;
  if (t > 0 && t < 1) {
    const dt = 0.008;
    const prevT = Math.max(0, t - dt);
    const nextT = Math.min(1, t + dt);
    const spanFrames = Math.max(1e-4, (nextT - prevT) * profile.swoopDurationFrames);
    const prevSample = sampleSwoop(
      prevT,
      startX,
      startY,
      targetX,
      targetY,
      travelUnit.x,
      travelUnit.y,
      arcUnit.x,
      arcUnit.y,
      dist,
      bankDir,
      restTurnX,
      profile.swoopArcLiftScale,
      profile.bankSensitivity,
      profile.turnSensitivity,
    );
    const nextSample = sampleSwoop(
      nextT,
      startX,
      startY,
      targetX,
      targetY,
      travelUnit.x,
      travelUnit.y,
      arcUnit.x,
      arcUnit.y,
      dist,
      bankDir,
      restTurnX,
      profile.swoopArcLiftScale,
      profile.bankSensitivity,
      profile.turnSensitivity,
    );
    vx = round3((nextSample.x - prevSample.x) / spanFrames);
    vy = round3((nextSample.y - prevSample.y) / spanFrames);
  }

  const facing: OrdisFacing =
    t >= 0.92 ? restFacing : cur.turnX < 0 ? 'left' : 'right';

  return {
    x: t >= 1 ? targetX : round3(cur.x),
    y: t >= 1 ? targetY : round3(cur.y),
    vx,
    vy,
    diveTilt: t >= 1 ? 0 : round3(clamp(cur.diveTilt, -1, 1)),
    turnX: t >= 1 ? restTurnX : round3(clamp(cur.turnX, -1, 1)),
    facing,
  };
}

export function computeSwoopTrajectory(params: {
  start: OrdisSwoopPoint;
  target: OrdisSwoopPoint;
  arcDirX: number;
  arcDirY: number;
  appearance?: OrdisAppearance;
  sampleCount?: number;
}): OrdisSwoopTrajectory {
  const appearance = parseCompanionAppearance(params.appearance ?? DEFAULT_COMPANION_APPEARANCE);
  const profile = getCompanionBehaviorProfile(appearance);
  const steps = Math.max(
    4,
    Math.min(240, Math.round(params.sampleCount ?? profile.swoopDurationFrames)),
  );
  const frames: OrdisSwoopFrame[] = [];
  for (let i = 0; i <= steps; i += 1) {
    frames.push(
      computeOrdisSwoopFrame(
        i / steps,
        params.start,
        params.target,
        params.arcDirX,
        params.arcDirY,
        appearance,
      ),
    );
  }
  return {
    appearance,
    durationFrames: profile.swoopDurationFrames,
    durationMs: resolveSwoopDurationMs(appearance),
    arcLiftPx: round3(BASE_SWOOP_ARC_LIFT_PX * profile.swoopArcLiftScale),
    frames,
  };
}

export type OrdisBodyZone =
  | 'crown_headpat'
  | 'optic_eye'
  | 'left_wing'
  | 'right_wing'
  | 'core';

export type OrdisPointerSample = {
  normX: number;
  normY: number;
  atMs: number;
};

export type OrdisPhysiology = {
  blinkIntervalMs: number;
  hoverSpeedScale: number;
  hoverAmpScale: number;
  wingPulseBoost: number;
};

/** Maps normalized 0..1 avatar coordinates to companion anatomical hit zones. */
export function classifyOrdisBodyZone(
  normX: number,
  normY: number,
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
): OrdisBodyZone {
  const zones = getCompanionPetSpec(appearance).hitZones;
  const x = clamp(finiteOrZero(normX), 0, 1);
  const y = clamp(finiteOrZero(normY), 0, 1);
  if (y < zones.crownMaxY && x >= zones.crownMinX && x <= zones.crownMaxX) {
    return 'crown_headpat';
  }
  if (
    y >= zones.opticMinY &&
    y <= zones.opticMaxY &&
    x >= zones.opticMinX &&
    x <= zones.opticMaxX
  ) {
    return 'optic_eye';
  }
  if (x < zones.opticMinX) return 'left_wing';
  if (x > zones.opticMaxX) return 'right_wing';
  return 'core';
}

/** Detects a gentle horizontal head-pat stroke across the companion's crown within 1400ms. */
export function detectHeadPatStroke(
  samples: readonly OrdisPointerSample[],
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
): boolean {
  if (samples.length < 4) return false;
  const headPatMaxY = getCompanionPetSpec(appearance).hitZones.headPatMaxY;

  const valid: OrdisPointerSample[] = [];
  for (const s of samples) {
    if (
      Number.isFinite(s.normX) &&
      Number.isFinite(s.normY) &&
      Number.isFinite(s.atMs) &&
      s.normX >= -0.08 &&
      s.normX <= 1.08 &&
      s.normY >= -0.08 &&
      s.normY <= 1.08
    ) {
      valid.push({
        normX: clamp(s.normX, 0, 1),
        normY: clamp(s.normY, 0, 1),
        atMs: s.atMs,
      });
    }
  }
  if (valid.length < 4) return false;

  const latestAt = valid[valid.length - 1].atMs;
  const windowed = valid.filter(s => latestAt >= s.atMs && latestAt - s.atMs <= 1400);
  if (windowed.length < 4) return false;

  let startIdx = windowed.length;
  while (startIdx > 0 && windowed[startIdx - 1].normY <= headPatMaxY) {
    startIdx -= 1;
  }
  const stroke = windowed.slice(startIdx);
  if (stroke.length < 4) return false;

  let minY = stroke[0].normY;
  let maxY = stroke[0].normY;
  let totalTravel = 0;
  let anchorX = stroke[0].normX;
  let dir: -1 | 0 | 1 = 0;
  let reversals = 0;
  const minLegDx = 0.06;

  for (let i = 1; i < stroke.length; i += 1) {
    const x = stroke[i].normX;
    const y = stroke[i].normY;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    totalTravel += Math.abs(x - stroke[i - 1].normX);

    if (dir === 0) {
      if (x - anchorX >= minLegDx) {
        dir = 1;
        anchorX = x;
      } else if (anchorX - x >= minLegDx) {
        dir = -1;
        anchorX = x;
      }
    } else if (dir === 1) {
      if (x > anchorX) {
        anchorX = x;
      } else if (anchorX - x >= minLegDx) {
        dir = -1;
        anchorX = x;
        reversals += 1;
      }
    } else {
      if (x < anchorX) {
        anchorX = x;
      } else if (x - anchorX >= minLegDx) {
        dir = 1;
        anchorX = x;
        reversals += 1;
      }
    }
  }

  if (maxY - minY > 0.22) return false;
  return reversals >= 2 && totalTravel >= 0.45;
}

/** Maps continuous valence and energy to idle physiological cadence. */
export function resolveOrdisPhysiology(
  valence: number,
  energy: number,
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
): OrdisPhysiology {
  const petId = parseCompanionAppearance(appearance);
  const profile = getCompanionBehaviorProfile(petId);
  const v = clamp(finiteOrZero(valence), -1, 1);
  const e = clamp(finiteOrZero(energy), 0, 1);

  const [minBlink, maxBlink] = profile.blinkIntervalMs;
  const blinkSpan = Math.max(800, maxBlink - minBlink);
  const blinkIntervalMs = Math.round(
    clamp(
      maxBlink - e * blinkSpan * 0.82 + v * (blinkSpan * 0.07),
      Math.round(minBlink * 0.72),
      Math.round(maxBlink * 1.08),
    ),
  );
  const hoverSpeedScale = round3(
    clamp((0.72 + e * 0.56 + v * 0.08) * profile.hoverSpeedFactor, 0.5, 1.6),
  );
  const hoverAmpScale = round3(
    clamp((0.76 + e * 0.48 + v * 0.1) * profile.hoverAmpFactor, 0.5, 1.5),
  );
  const wingPulseBoost = round3(
    clamp(e * 0.65 + Math.max(0, v) * 0.25 + Math.max(0, -v) * 0.1, 0, 1),
  );

  return {
    blinkIntervalMs,
    hoverSpeedScale,
    hoverAmpScale,
    wingPulseBoost,
  };
}

export type RiveCanvasFrameStatus = 'blank' | 'splash' | 'ready';

/** Classifies a rendered Rive 2D canvas frame so bootup splash frames stay hidden. */
export function inspectRiveCanvasFrameReady(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): RiveCanvasFrameStatus {
  if (width < 8 || height < 8 || rgba.length < width * height * 4) {
    return 'blank';
  }
  const inset = Math.max(1, Math.min(4, Math.floor(Math.min(width, height) * 0.04)));
  const alphaAt = (x: number, y: number): number => rgba[(y * width + x) * 4 + 3] ?? 0;

  const corners: ReadonlyArray<readonly [number, number]> = [
    [inset, inset],
    [width - 1 - inset, inset],
    [inset, height - 1 - inset],
    [width - 1 - inset, height - 1 - inset],
  ];
  for (const [cx, cy] of corners) {
    if (alphaAt(cx, cy) > 8) {
      return 'splash';
    }
  }

  let visibleInterior = 0;
  for (let gy = 0; gy < 5; gy += 1) {
    const py = Math.floor((0.22 + gy * 0.14) * height);
    for (let gx = 0; gx < 5; gx += 1) {
      const px = Math.floor((0.22 + gx * 0.14) * width);
      if (alphaAt(px, py) >= 24) {
        visibleInterior += 1;
        if (visibleInterior >= 2) {
          return 'ready';
        }
      }
    }
  }
  return 'blank';
}
