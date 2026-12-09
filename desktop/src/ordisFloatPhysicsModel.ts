/**
 * Pure physics & gaze math for floating Ordis companion:
 *   - Low-power desktop-wide cursor gaze (global screen coords -> bounded eye look & facing)
 *   - Drag-release throw/fling inertia with exponential damping and screen-edge bounce
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import {
  pickMonitorForPetRect,
  pickMonitorForWindowRect,
  type ScreenMonitorWorkArea,
} from './ordisFloatModel.ts';
import type { OrdisEyeLook, OrdisFacing } from './ordisModel.ts';

export type OrdisFlingBounds = {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

export type OrdisFlingEdge = 'left' | 'right' | 'top' | 'bottom';

export type OrdisFlingState = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  bounces: number;
  active: boolean;
};

export type OrdisFlingStepResult = {
  state: OrdisFlingState;
  hitEdge: OrdisFlingEdge | null;
};

export type DesktopCursorGazeResult = {
  look: OrdisEyeLook;
  facing: OrdisFacing;
  engaged: boolean;
};

export const ZERO_GAZE_LOOK: OrdisEyeLook = {
  dx: 0,
  dy: 0,
  tiltDeg: 0,
  engaged: false,
};

export const DEFAULT_FLING_LAUNCH_SPEED = 3.2; // logical px per 16ms frame
export const DEFAULT_FLING_MAX_SPEED = 42;
export const DEFAULT_FLING_STOP_SPEED = 0.35;
export const DEFAULT_FLING_FRICTION_PER_FRAME = 0.915;
export const DEFAULT_FLING_RESTITUTION = 0.56;
export const DEFAULT_FLING_RELEASE_STALE_MS = 90;
export const PERCH_ATTACH_HEADROOM_RATIO = 0.65;
export const PERCH_DETACH_HEADROOM_RATIO = 0.5;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (min > max) return min;
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Computes low-power desktop-wide eye gaze & facing from global physical screen coordinates
 * (`ordis_float_cursor_pos`) and Ordis's current physical desktop top-left (`petX`, `petY`).
 */
export function computeDesktopCursorGaze(params: {
  cursorX: number;
  cursorY: number;
  petX: number;
  petY: number;
  petSizeLogical: number;
  scaleFactor: number;
  isOnRightHalf: boolean;
  prevFacing: OrdisFacing;
  maxDistanceLogical?: number;
}): DesktopCursorGazeResult {
  const restFacing: OrdisFacing = params.isOnRightHalf ? 'left' : 'right';
  const scale = Number.isFinite(params.scaleFactor) && params.scaleFactor > 0 ? params.scaleFactor : 1;
  const maxDist = Math.max(120, params.maxDistanceLogical ?? 210);

  if (
    !Number.isFinite(params.cursorX) ||
    !Number.isFinite(params.cursorY) ||
    !Number.isFinite(params.petX) ||
    !Number.isFinite(params.petY)
  ) {
    return { look: ZERO_GAZE_LOOK, facing: restFacing, engaged: false };
  }

  const petSizePhys = Math.max(16, params.petSizeLogical * scale);
  const centerX = params.petX + petSizePhys / 2;
  const centerY = params.petY + petSizePhys / 2;
  const dxLogical = (params.cursorX - centerX) / scale;
  const dyLogical = (params.cursorY - centerY) / scale;
  const dist = Math.hypot(dxLogical, dyLogical);

  if (!Number.isFinite(dist) || dist > maxDist) {
    return { look: ZERO_GAZE_LOOK, facing: restFacing, engaged: false };
  }

  if (dist < 4) {
    return {
      look: { dx: 0, dy: 0, tiltDeg: 0, engaged: true },
      facing: params.prevFacing,
      engaged: true,
    };
  }

  const strength = Math.min(1, dist / 240);
  const nx = dxLogical / dist;
  const ny = dyLogical / dist;
  const dx = round2(clamp(nx * strength * 4.2, -4.2, 4.2));
  const dy = round2(clamp(ny * strength * 3.4, -3.4, 3.4));
  const tiltDeg = round2(clamp(nx * strength * 6.0, -6.0, 6.0));

  const facing: OrdisFacing =
    dxLogical > 28 ? 'right' : dxLogical < -28 ? 'left' : params.prevFacing;

  return {
    look: { dx, dy, tiltDeg, engaged: true },
    facing,
    engaged: true,
  };
}

/** Decays or zeros drag release velocity when the pointer paused before release. */
export function resolveFlingReleaseVelocity(
  vx: number,
  vy: number,
  idleMs: number,
  staleMs = DEFAULT_FLING_RELEASE_STALE_MS,
): { vx: number; vy: number } {
  if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
    return { vx: 0, vy: 0 };
  }
  const safeStale =
    Number.isFinite(staleMs) && staleMs > 0 ? staleMs : DEFAULT_FLING_RELEASE_STALE_MS;
  const safeIdle = Number.isFinite(idleMs) ? Math.max(0, idleMs) : safeStale + 1;
  if (safeIdle > safeStale) {
    return { vx: 0, vy: 0 };
  }
  const decay = Math.exp(-safeIdle / (safeStale * 0.65));
  return { vx: vx * decay, vy: vy * decay };
}

/** Returns true when drag release velocity is brisk enough to launch throw/fling inertia. */
export function shouldLaunchOrdisFling(
  vx: number,
  vy: number,
  threshold = DEFAULT_FLING_LAUNCH_SPEED,
): boolean {
  if (!Number.isFinite(vx) || !Number.isFinite(vy)) return false;
  return Math.hypot(vx, vy) >= Math.max(0.5, threshold);
}

/** Creates an initial bounded throw/fling physics state. */
export function createOrdisFlingState(
  x: number,
  y: number,
  vx: number,
  vy: number,
  maxSpeed = DEFAULT_FLING_MAX_SPEED,
): OrdisFlingState {
  const safeX = Number.isFinite(x) ? x : 0;
  const safeY = Number.isFinite(y) ? y : 0;
  let safeVx = Number.isFinite(vx) ? vx : 0;
  let safeVy = Number.isFinite(vy) ? vy : 0;
  const speed = Math.hypot(safeVx, safeVy);
  const safeMaxSpeed = Number.isFinite(maxSpeed) ? maxSpeed : DEFAULT_FLING_MAX_SPEED;
  const cap = Math.max(1, safeMaxSpeed);
  if (speed > cap) {
    const scale = cap / speed;
    safeVx *= scale;
    safeVy *= scale;
  }
  return {
    x: safeX,
    y: safeY,
    vx: safeVx,
    vy: safeVy,
    bounces: 0,
    active: speed >= DEFAULT_FLING_STOP_SPEED,
  };
}

/**
 * Advances fling inertia by `dtMs`, applying exponential air damping and bouncing cleanly off
 * `bounds` edges with restitution. Stops deterministically once speed decays below `stopSpeed`.
 */
export function stepOrdisFling(
  state: OrdisFlingState,
  bounds: OrdisFlingBounds,
  dtMs: number,
  options?: {
    frictionPerFrame?: number;
    restitution?: number;
    stopSpeed?: number;
  },
): OrdisFlingStepResult {
  if (!state.active) {
    return { state, hitEdge: null };
  }

  const dtFrames = clamp(Number.isFinite(dtMs) ? dtMs / 16 : 1, 0.2, 2.5);
  const frictionBase = clamp(options?.frictionPerFrame ?? DEFAULT_FLING_FRICTION_PER_FRAME, 0.7, 0.99);
  const restitution = clamp(options?.restitution ?? DEFAULT_FLING_RESTITUTION, 0.1, 0.95);
  const rawStopSpeed = options?.stopSpeed;
  const stopSpeed = Math.max(
    0.05,
    typeof rawStopSpeed === 'number' && Number.isFinite(rawStopSpeed)
      ? rawStopSpeed
      : DEFAULT_FLING_STOP_SPEED,
  );

  const minX = Math.min(bounds.minX, bounds.maxX);
  const maxX = Math.max(bounds.minX, bounds.maxX);
  const minY = Math.min(bounds.minY, bounds.maxY);
  const maxY = Math.max(bounds.minY, bounds.maxY);

  let x = state.x + state.vx * dtFrames;
  let y = state.y + state.vy * dtFrames;
  let vx = state.vx;
  let vy = state.vy;
  let bounces = state.bounces;
  let hitEdge: OrdisFlingEdge | null = null;

  if (x < minX) {
    x = minX;
    vx = Math.abs(vx) * restitution;
    bounces += 1;
    hitEdge = 'left';
  } else if (x > maxX) {
    x = maxX;
    vx = -Math.abs(vx) * restitution;
    bounces += 1;
    hitEdge = 'right';
  }

  if (y < minY) {
    y = minY;
    vy = Math.abs(vy) * restitution;
    bounces += 1;
    hitEdge = hitEdge ?? 'top';
  } else if (y > maxY) {
    y = maxY;
    vy = -Math.abs(vy) * restitution;
    bounces += 1;
    hitEdge = hitEdge ?? 'bottom';
  }

  const damping = Math.pow(frictionBase, dtFrames);
  vx *= damping;
  vy *= damping;

  const nextSpeed = Math.hypot(vx, vy);
  if (!Number.isFinite(nextSpeed) || nextSpeed < stopSpeed) {
    return {
      state: {
        x: clamp(x, minX, maxX),
        y: clamp(y, minY, maxY),
        vx: 0,
        vy: 0,
        bounces,
        active: false,
      },
      hitEdge,
    };
  }

  return {
    state: {
      x: clamp(x, minX, maxX),
      y: clamp(y, minY, maxY),
      vx,
      vy,
      bounces,
      active: true,
    },
    hitEdge,
  };
}

/**
 * Resolves physical desktop fling bounds for the monitor currently containing `(petX, petY)`.
 */
export function computeDesktopFlingBounds(
  monitors: readonly ScreenMonitorWorkArea[],
  petX: number,
  petY: number,
  petSizeLogical: number,
  marginLogical = 8,
): { bounds: OrdisFlingBounds; scaleFactor: number } | null {
  if (!monitors.length) return null;
  const match = pickMonitorForPetRect(petX, petY, petSizeLogical, monitors);
  const scale = Number.isFinite(match.scaleFactor) && match.scaleFactor > 0 ? match.scaleFactor : 1;
  const petPhys = Math.round(petSizeLogical * scale);
  const padPhys = Math.round(marginLogical * scale);
  return {
    bounds: {
      minX: match.x + padPhys,
      maxX: Math.max(match.x + padPhys, match.x + match.width - petPhys - padPhys),
      minY: match.y + padPhys,
      maxY: Math.max(match.y + padPhys, match.y + match.height - petPhys - padPhys),
    },
    scaleFactor: scale,
  };
}

export type DesktopWindowRect = {
  hwnd?: number;
  x: number;
  y: number;
  width: number;
  height: number;
  isForeground: boolean;
  category: string;
};

export type WindowPerchTarget = {
  x: number;
  y: number;
  rect: DesktopWindowRect;
  distancePhys: number;
};

export type PetRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type ActiveWindowAvoidanceResult = {
  shouldMove: boolean;
  dx: number;
  dy: number;
  targetX: number;
  targetY: number;
};

/**
 * Finds the nearest visible OS window top titlebar edge where floating Ordis can perch cleanly.
 */
export function findWindowPerchTarget(
  petX: number,
  petY: number,
  petSizePhys: number,
  windows: readonly DesktopWindowRect[],
  snapThresholdPhys = 56,
  monitors?: readonly ScreenMonitorWorkArea[],
): WindowPerchTarget | null {
  if (
    !Number.isFinite(petX) ||
    !Number.isFinite(petY) ||
    !Number.isFinite(petSizePhys) ||
    petSizePhys <= 0 ||
    !windows.length
  ) {
    return null;
  }

  const threshold = Math.max(8, Number.isFinite(snapThresholdPhys) ? snapThresholdPhys : 56);
  const petCenterX = petX + petSizePhys / 2;
  const petBottomY = petY + petSizePhys;
  let best: WindowPerchTarget | null = null;
  const minHeadroom = Math.round(petSizePhys * PERCH_ATTACH_HEADROOM_RATIO);

  for (const win of windows) {
    if (
      !Number.isFinite(win.x) ||
      !Number.isFinite(win.y) ||
      !Number.isFinite(win.width) ||
      !Number.isFinite(win.height) ||
      win.width < 160 ||
      win.height < 100
    ) {
      continue;
    }
    if (monitors && monitors.length > 0) {
      const mon = pickMonitorForWindowRect(win, monitors);
      if (win.y - mon.y < minHeadroom) continue;
    } else if (win.y >= 0 && win.y < minHeadroom) {
      continue;
    }

    const horizMargin = petSizePhys * 0.25;
    if (petCenterX < win.x - horizMargin || petCenterX > win.x + win.width + horizMargin) {
      continue;
    }

    const distancePhys = Math.abs(petBottomY - win.y);
    if (distancePhys > threshold) continue;

    const pad = Math.min(12, Math.max(4, Math.round(win.width * 0.03)));
    const minTargetX = win.x + pad;
    const maxTargetX = Math.max(minTargetX, win.x + win.width - petSizePhys - pad);
    const targetX = Math.round(clamp(petX, minTargetX, maxTargetX));
    const targetY = Math.round(win.y - petSizePhys);

    const better =
      !best ||
      distancePhys < best.distancePhys - 4 ||
      (Math.abs(distancePhys - best.distancePhys) <= 4 && win.isForeground && !best.rect.isForeground);
    if (better) {
      best = { x: targetX, y: targetY, rect: win, distancePhys: round2(distancePhys) };
    }
  }

  return best;
}

/**
 * Computes a gentle displacement offset when floating Ordis rests inside the central interactive
 * region of the active foreground window, keeping Ordis within `monitorBounds`.
 */
export function computeActiveWindowAvoidanceOffset(
  petRect: PetRect,
  foregroundWindow: DesktopWindowRect | null | undefined,
  monitorBounds: OrdisFlingBounds,
): ActiveWindowAvoidanceResult {
  const stay: ActiveWindowAvoidanceResult = {
    shouldMove: false,
    dx: 0,
    dy: 0,
    targetX: Math.round(petRect.x),
    targetY: Math.round(petRect.y),
  };
  if (
    !foregroundWindow ||
    !Number.isFinite(petRect.x) ||
    !Number.isFinite(petRect.y) ||
    !Number.isFinite(petRect.width) ||
    !Number.isFinite(petRect.height) ||
    petRect.width <= 0 ||
    petRect.height <= 0 ||
    foregroundWindow.width < 160 ||
    foregroundWindow.height < 120
  ) {
    return stay;
  }

  const coreLeft = foregroundWindow.x + foregroundWindow.width * 0.2;
  const coreRight = foregroundWindow.x + foregroundWindow.width * 0.8;
  const coreTop = foregroundWindow.y + foregroundWindow.height * 0.2;
  const coreBottom = foregroundWindow.y + foregroundWindow.height * 0.8;

  const petCenterX = petRect.x + petRect.width / 2;
  const petCenterY = petRect.y + petRect.height / 2;

  const insideCore =
    petCenterX >= coreLeft &&
    petCenterX <= coreRight &&
    petCenterY >= coreTop &&
    petCenterY <= coreBottom;

  if (!insideCore) return stay;

  const minX = Math.min(monitorBounds.minX, monitorBounds.maxX);
  const maxX = Math.max(monitorBounds.minX, monitorBounds.maxX);
  const minY = Math.min(monitorBounds.minY, monitorBounds.maxY);
  const maxY = Math.max(monitorBounds.minY, monitorBounds.maxY);

  const candidates: Array<{ x: number; y: number }> = [
    { x: clamp(petRect.x, minX, maxX), y: clamp(foregroundWindow.y - petRect.height, minY, maxY) },
    { x: clamp(foregroundWindow.x - petRect.width - 12, minX, maxX), y: clamp(petRect.y, minY, maxY) },
    { x: clamp(foregroundWindow.x + foregroundWindow.width + 12, minX, maxX), y: clamp(petRect.y, minY, maxY) },
    { x: minX, y: clamp(petRect.y, minY, maxY) },
    { x: maxX, y: clamp(petRect.y, minY, maxY) },
    { x: clamp(petRect.x, minX, maxX), y: minY },
  ];

  const isOutsideCore = (cand: { x: number; y: number }) => {
    const cx = cand.x + petRect.width / 2;
    const cy = cand.y + petRect.height / 2;
    return cx < coreLeft || cx > coreRight || cy < coreTop || cy > coreBottom;
  };

  let best: { x: number; y: number; dist: number; outside: boolean } | null = null;
  for (const cand of candidates) {
    const dist = Math.hypot(cand.x - petRect.x, cand.y - petRect.y);
    if (dist < 1) continue;
    const outside = isOutsideCore(cand);
    if (
      !best ||
      (outside && !best.outside) ||
      (outside === best.outside && dist < best.dist)
    ) {
      best = { x: cand.x, y: cand.y, dist, outside };
    }
  }

  if (!best) return stay;

  const targetX = Math.round(best.x);
  const targetY = Math.round(best.y);
  const dx = targetX - Math.round(petRect.x);
  const dy = targetY - Math.round(petRect.y);
  if (dx === 0 && dy === 0) return stay;

  return {
    shouldMove: true,
    dx,
    dy,
    targetX,
    targetY,
  };
}

export const PERCHED_TITLEBAR_LEFT_MARGIN = 16;
export const PERCHED_TITLEBAR_CAPTION_CLEARANCE = 148;
export const PERCHED_WALK_SPEED_PX_PER_SEC = 42;
export const PERCHED_PAUSE_MIN_MS = 45000;
export const PERCHED_PAUSE_MAX_MS = 95000;

export type PerchedWalkParams = {
  currentOffsetX: number;
  targetOffsetX: number | null;
  nextPauseUntilMs: number;
  windowWidth: number;
  petSize: number;
  nowMs: number;
  dtSec: number;
  seed: number;
  scaleFactor?: number;
  pauseMinMs?: number;
  pauseMaxMs?: number;
};

export type PerchedWalkState = {
  offsetX: number;
  targetOffsetX: number | null;
  nextPauseUntilMs: number;
  walking: boolean;
  facing: OrdisFacing;
  walkBobY: number;
};

function seededUnit(seed: number, salt: number): number {
  const base = Number.isFinite(seed) ? seed : 0;
  const x = Math.sin(base * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Advances Ordis's perched stroll along a window titlebar while clearing caption buttons. */
export function stepPerchedTitlebarWalk(params: PerchedWalkParams): PerchedWalkState {
  const safeWinWidth = Number.isFinite(params.windowWidth) ? params.windowWidth : 0;
  const safePetSize = Number.isFinite(params.petSize) && params.petSize > 0 ? params.petSize : 96;
  const safeScale =
    typeof params.scaleFactor === 'number' &&
    Number.isFinite(params.scaleFactor) &&
    params.scaleFactor > 0
      ? params.scaleFactor
      : 1;
  const minOffsetX = Math.round(PERCHED_TITLEBAR_LEFT_MARGIN * safeScale);
  const captionClearance = Math.round(PERCHED_TITLEBAR_CAPTION_CLEARANCE * safeScale);
  const maxOffsetX = Math.max(
    minOffsetX + Math.round(8 * safeScale),
    safeWinWidth - safePetSize - captionClearance,
  );
  const midOffsetX = (minOffsetX + maxOffsetX) / 2;
  const clampedCurrent = clamp(
    Number.isFinite(params.currentOffsetX) ? params.currentOffsetX : minOffsetX,
    minOffsetX,
    maxOffsetX,
  );
  const safeNowMs = Number.isFinite(params.nowMs) ? params.nowMs : 0;
  const safeNextPause = Number.isFinite(params.nextPauseUntilMs) ? params.nextPauseUntilMs : 0;
  const safeDtSec = clamp(Number.isFinite(params.dtSec) ? params.dtSec : 0, 0, 2);
  const idleFacing: OrdisFacing = clampedCurrent > midOffsetX ? 'left' : 'right';

  const pauseMinMs =
    typeof params.pauseMinMs === 'number' && Number.isFinite(params.pauseMinMs) && params.pauseMinMs > 0
      ? Math.round(params.pauseMinMs)
      : PERCHED_PAUSE_MIN_MS;
  const pauseMaxMs =
    typeof params.pauseMaxMs === 'number' && Number.isFinite(params.pauseMaxMs) && params.pauseMaxMs >= pauseMinMs
      ? Math.round(params.pauseMaxMs)
      : Math.max(pauseMinMs, PERCHED_PAUSE_MAX_MS);

  const span = maxOffsetX - minOffsetX;
  if (span < Math.round(12 * safeScale)) {
    return {
      offsetX: round2(clampedCurrent),
      targetOffsetX: null,
      nextPauseUntilMs: Math.max(safeNextPause, safeNowMs + pauseMinMs),
      walking: false,
      facing: idleFacing,
      walkBobY: 0,
    };
  }

  let activeTarget =
    params.targetOffsetX !== null && Number.isFinite(params.targetOffsetX)
      ? clamp(params.targetOffsetX, minOffsetX, maxOffsetX)
      : null;

  if (activeTarget === null) {
    if (safeNowMs < safeNextPause) {
      return {
        offsetX: round2(clampedCurrent),
        targetOffsetX: null,
        nextPauseUntilMs: safeNextPause,
        walking: false,
        facing: idleFacing,
        walkBobY: 0,
      };
    }
    let candidate = minOffsetX + seededUnit(params.seed, 1.37) * span;
    if (Math.abs(candidate - clampedCurrent) < Math.min(36 * safeScale, span * 0.3)) {
      const subUnit = seededUnit(params.seed, 3.91);
      candidate =
        clampedCurrent <= midOffsetX
          ? midOffsetX + subUnit * (maxOffsetX - midOffsetX)
          : minOffsetX + subUnit * (midOffsetX - minOffsetX);
    }
    activeTarget = round2(clamp(candidate, minOffsetX, maxOffsetX));
    if (safeDtSec <= 0) {
      return {
        offsetX: round2(clampedCurrent),
        targetOffsetX: activeTarget,
        nextPauseUntilMs: safeNextPause,
        walking: true,
        facing: activeTarget < clampedCurrent ? 'left' : 'right',
        walkBobY: 0,
      };
    }
  }

  const delta = activeTarget - clampedCurrent;
  const stepPx = PERCHED_WALK_SPEED_PX_PER_SEC * safeScale * safeDtSec;
  if (Math.abs(delta) <= Math.max(0.4, stepPx)) {
    const pauseMs = Math.round(
      pauseMinMs + seededUnit(params.seed, 7.13) * (pauseMaxMs - pauseMinMs),
    );
    const arrivedFacing: OrdisFacing =
      delta < -0.01
        ? 'left'
        : delta > 0.01
          ? 'right'
          : activeTarget > midOffsetX
            ? 'left'
            : 'right';
    return {
      offsetX: round2(activeTarget),
      targetOffsetX: null,
      nextPauseUntilMs: safeNowMs + pauseMs,
      walking: false,
      facing: arrivedFacing,
      walkBobY: 0,
    };
  }

  const dir = delta < 0 ? -1 : 1;
  const nextX = round2(clamp(clampedCurrent + dir * stepPx, minOffsetX, maxOffsetX));
  const facing: OrdisFacing = dir < 0 ? 'left' : 'right';
  const walkBobY = round2(Math.sin(nextX * 0.32 + safeNowMs * 0.006) * 1.8);

  return {
    offsetX: nextX,
    targetOffsetX: activeTarget,
    nextPauseUntilMs: safeNextPause,
    walking: true,
    facing,
    walkBobY,
  };
}
