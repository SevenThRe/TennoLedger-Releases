/**
 * Pure physics & gaze math for floating Ordis companion:
 *   - Low-power desktop-wide cursor gaze (global screen coords -> bounded eye look & facing)
 *   - Drag-release throw/fling inertia with exponential damping and screen-edge bounce
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import type { ScreenMonitorWorkArea } from './ordisFloatModel.ts';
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
  const maxDist = Math.max(120, params.maxDistanceLogical ?? 540);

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
  const cap = Math.max(1, maxSpeed);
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
  const stopSpeed = Math.max(0.05, options?.stopSpeed ?? DEFAULT_FLING_STOP_SPEED);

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
  const match =
    monitors.find(
      m =>
        petX >= m.x &&
        petX <= m.x + m.width &&
        petY >= m.y &&
        petY <= m.y + m.height,
    ) ?? monitors[0];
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
    // Skip maximized/top-flush windows with no room above their titlebar.
    if (win.y < Math.round(petSizePhys * 0.5)) continue;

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
