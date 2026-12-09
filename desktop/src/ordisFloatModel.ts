import type { OrdisDockedEdge, OrdisPosition } from './ordisModel';

export const ORDIS_DESKTOP_POS_KEY = 'tennoledger.ordis-desktop-pos.v1';
export const ORDIS_QUICK_ASK_SHORTCUT_KEY = 'tennoledger.ordis-quick-ask-shortcut.v1';
export const ORDIS_QUICK_ASK_SHORTCUT_EVENT = 'myframe-ordis-quick-ask-shortcut';

export type OrdisQuickAskShortcut = 'double_shift' | 'alt_space' | 'ctrl_shift_space' | 'off';

export function parseQuickAskShortcut(raw: unknown): OrdisQuickAskShortcut {
  if (raw === 'alt_space' || raw === 'ctrl_shift_space' || raw === 'off') {
    return raw;
  }
  return 'double_shift';
}

export type ScreenMonitorWorkArea = {
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  primary?: boolean;
};

export type OrdisDesktopPosition = {
  petX: number;
  petY: number;
  dockedEdge: OrdisDockedEdge;
};

export type OrdisFloatWindowFrameInput = {
  petX: number;
  petY: number;
  monitors: readonly ScreenMonitorWorkArea[];
  petSize?: number;
  showHoverChip: boolean;
  showTodoPeek?: boolean;
  hasBubble: boolean;
  hasQuickReply?: boolean;
  hasChatHistory?: boolean;
  hasReaction: boolean;
  hasMenu: boolean;
  hasQuickAsk?: boolean;
  hasQuickAskConfirm?: boolean;
  hasRegionSnip?: boolean;
  dragging: boolean;
};

export type OrdisFloatWindowFrame = {
  /** Native OS window physical origin X on the virtual desktop. */
  windowX: number;
  /** Native OS window physical origin Y on the virtual desktop. */
  windowY: number;
  /** Native OS window physical width. */
  windowPhysW: number;
  /** Native OS window physical height. */
  windowPhysH: number;
  /** Logical CSS width of the window. */
  windowLogicalW: number;
  /** Logical CSS height of the window. */
  windowLogicalH: number;
  /** Scale factor of the active monitor. */
  scaleFactor: number;
  /** Local logical X of `.ordisPetRoot` inside the floating window. */
  petLocalX: number;
  /** Local logical Y of `.ordisPetRoot` inside the floating window. */
  petLocalY: number;
  /** Active monitor work area used for side/vertical layout decisions. */
  monitor: ScreenMonitorWorkArea;
  /** True when Ordis is on the right half of its active monitor. */
  isOnRightHalf: boolean;
  /** True when bubbles/reactions should open below Ordis instead of above. */
  bubbleBelow: boolean;
  /** Suggested local logical coordinates for the right-click context menu. */
  menuLocalPos: OrdisPosition;
  /** Suggested local logical coordinates for the Claude-style quick ask bar. */
  quickAskLocalPos: OrdisPosition;
};

const COMPACT_PAD = 24;
const HOVER_SIDE_EXT = 280;
const TODO_PEEK_SIDE_EXT = 296;
const TODO_PEEK_VERT_EXT = 176;
const BUBBLE_SIDE_EXT = Math.max(280, HOVER_SIDE_EXT);
const BUBBLE_VERT_EXT = 210;
const QUICK_REPLY_SIDE_EXT = 320;
const QUICK_REPLY_VERT_EXT = 324;
const MENU_W = 240;
const MENU_H = 472;
const MENU_GAP = 10;
export const ORDIS_FLOAT_MAX_WINDOW_PHYS_SIZE = 8192;
export const ORDIS_CHAT_COMPACT_W = 364;
export const ORDIS_CHAT_COMPACT_H = 168;
export const ORDIS_CHAT_EXPANDED_W = 380;
export const ORDIS_CHAT_EXPANDED_H = 440;
const QUICK_ASK_W = ORDIS_CHAT_COMPACT_W;
const QUICK_ASK_H = ORDIS_CHAT_COMPACT_H;
const QUICK_ASK_CONFIRM_H = 212;
const QUICK_ASK_GAP = 12;
const REGION_SNIP_WORK_AREA_RATIO = 0.88;
const REGION_SNIP_MIN_W = 720;
const REGION_SNIP_MIN_H = 520;

const FALLBACK_MONITOR: ScreenMonitorWorkArea = {
  x: 0,
  y: 0,
  width: 1920,
  height: 1040,
  scaleFactor: 1,
  primary: true,
};

function clampNum(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  if (min > max) return min;
  return Math.min(max, Math.max(min, v));
}

function safeScale(m: ScreenMonitorWorkArea): number {
  return Number.isFinite(m.scaleFactor) && m.scaleFactor > 0 ? m.scaleFactor : 1;
}

export function pickMonitorForPoint(
  px: number,
  py: number,
  monitors: readonly ScreenMonitorWorkArea[],
): ScreenMonitorWorkArea {
  if (!monitors.length) return FALLBACK_MONITOR;
  let best = monitors[0];
  let bestDist = Number.POSITIVE_INFINITY;
  for (const m of monitors) {
    const right = m.x + m.width;
    const bottom = m.y + m.height;
    if (px >= m.x && px < right && py >= m.y && py < bottom) {
      return m;
    }
    const cx = clampNum(px, m.x, right);
    const cy = clampNum(py, m.y, bottom);
    const d = (px - cx) ** 2 + (py - cy) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

export function pickMonitorForPetRect(
  petX: number,
  petY: number,
  petSizeLogical: number,
  monitors: readonly ScreenMonitorWorkArea[],
): ScreenMonitorWorkArea {
  if (!monitors.length) return FALLBACK_MONITOR;
  const safeSize = Number.isFinite(petSizeLogical) && petSizeLogical > 0 ? petSizeLogical : 68;
  let best: ScreenMonitorWorkArea | null = null;
  let bestRatio = 0;
  let bestCenterInside = false;

  for (const m of monitors) {
    const scale = safeScale(m);
    const petPhys = Math.max(1, Math.round(safeSize * scale));
    const right = m.x + m.width;
    const bottom = m.y + m.height;
    const ox = Math.max(0, Math.min(petX + petPhys, right) - Math.max(petX, m.x));
    const oy = Math.max(0, Math.min(petY + petPhys, bottom) - Math.max(petY, m.y));
    const ratio = (ox * oy) / (petPhys * petPhys);
    const cx = petX + petPhys / 2;
    const cy = petY + petPhys / 2;
    const centerInside = cx >= m.x && cx < right && cy >= m.y && cy < bottom;

    if (
      ratio > bestRatio + 1e-6 ||
      (ratio > 0 && Math.abs(ratio - bestRatio) <= 1e-6 && centerInside && !bestCenterInside)
    ) {
      best = m;
      bestRatio = ratio;
      bestCenterInside = centerInside;
    }
  }

  if (best && bestRatio > 0) return best;
  return pickMonitorForPoint(petX, petY, monitors);
}

export function pickMonitorForWindowRect(
  win: { x: number; y: number; width: number; height?: number },
  monitors: readonly ScreenMonitorWorkArea[],
): ScreenMonitorWorkArea {
  const cx = win.x + Math.max(0, Number.isFinite(win.width) ? win.width : 0) / 2;
  const height = typeof win.height === 'number' && Number.isFinite(win.height) ? Math.max(0, win.height) : 80;
  const cy = win.y + Math.min(height / 2, 40);
  return pickMonitorForPoint(cx, cy, monitors);
}

function resolveContiguousMonitorSpan(
  monitors: readonly ScreenMonitorWorkArea[],
  baseMonitor: ScreenMonitorWorkArea,
  axis: 'x' | 'y',
  crossCoord: number,
): { start: number; end: number } {
  const matching = monitors.filter(m =>
    axis === 'x'
      ? crossCoord >= m.y && crossCoord < m.y + m.height
      : crossCoord >= m.x && crossCoord < m.x + m.width,
  );
  const pool = matching.length > 0 ? matching : [baseMonitor];
  const intervals = pool
    .map(m =>
      axis === 'x'
        ? { start: m.x, end: m.x + m.width }
        : { start: m.y, end: m.y + m.height },
    )
    .sort((a, b) => a.start - b.start);

  const merged: Array<{ start: number; end: number }> = [];
  for (const iv of intervals) {
    const prev = merged[merged.length - 1];
    if (prev && iv.start <= prev.end + 1) {
      prev.end = Math.max(prev.end, iv.end);
    } else {
      merged.push({ start: iv.start, end: iv.end });
    }
  }

  const baseAnchor = axis === 'x' ? baseMonitor.x : baseMonitor.y;
  const hit = merged.find(iv => baseAnchor >= iv.start && baseAnchor < iv.end);
  if (hit) return hit;
  return axis === 'x'
    ? { start: baseMonitor.x, end: baseMonitor.x + baseMonitor.width }
    : { start: baseMonitor.y, end: baseMonitor.y + baseMonitor.height };
}

export function defaultDesktopPetPosition(
  monitors: readonly ScreenMonitorWorkArea[],
  petSize = 68,
  marginLogical = 28,
): OrdisDesktopPosition {
  const primary = monitors.find(m => m.primary) ?? monitors[0] ?? FALLBACK_MONITOR;
  const scale = safeScale(primary);
  const petPhys = Math.round(petSize * scale);
  const margin = Math.round(marginLogical * scale);
  const petX = Math.round(primary.x + Math.max(0, primary.width - petPhys - margin));
  const petY = Math.round(primary.y + Math.max(0, primary.height - petPhys - margin * 2));
  return { petX, petY, dockedEdge: 'none' };
}

export function clampDesktopPetPosition(
  petX: number,
  petY: number,
  monitors: readonly ScreenMonitorWorkArea[],
  petSize = 68,
  options?: { allowMonitorStraddle?: boolean },
): { petX: number; petY: number; monitor: ScreenMonitorWorkArea } {
  const monitor = pickMonitorForPetRect(petX, petY, petSize, monitors);
  const scale = safeScale(monitor);
  const petPhys = Math.round(petSize * scale);
  if (options?.allowMonitorStraddle && monitors.length > 1) {
    const crossY = clampNum(petY + petPhys / 2, monitor.y, monitor.y + Math.max(0, monitor.height - 1));
    const spanX = resolveContiguousMonitorSpan(monitors, monitor, 'x', crossY);
    const clampedX = Math.round(
      clampNum(petX, spanX.start, spanX.start + Math.max(0, spanX.end - spanX.start - petPhys)),
    );
    const crossX = clampNum(
      clampedX + petPhys / 2,
      spanX.start,
      spanX.start + Math.max(0, spanX.end - spanX.start - 1),
    );
    const spanY = resolveContiguousMonitorSpan(monitors, monitor, 'y', crossX);
    const clampedY = Math.round(
      clampNum(petY, spanY.start, spanY.start + Math.max(0, spanY.end - spanY.start - petPhys)),
    );
    return { petX: clampedX, petY: clampedY, monitor };
  }
  const clampedX = Math.round(clampNum(petX, monitor.x, monitor.x + Math.max(0, monitor.width - petPhys)));
  const clampedY = Math.round(clampNum(petY, monitor.y, monitor.y + Math.max(0, monitor.height - petPhys)));
  return { petX: clampedX, petY: clampedY, monitor };
}

export function snapDesktopPetToEdge(
  petX: number,
  petY: number,
  monitors: readonly ScreenMonitorWorkArea[],
  petSize = 68,
  snapThresholdLogical = 36,
): OrdisDesktopPosition {
  const { petX: cx, petY: cy, monitor } = clampDesktopPetPosition(petX, petY, monitors, petSize);
  const scale = safeScale(monitor);
  const petPhys = Math.round(petSize * scale);
  const threshold = Math.round(snapThresholdLogical * scale);
  const minX = monitor.x;
  const maxX = monitor.x + Math.max(0, monitor.width - petPhys);
  if (cx - minX <= threshold) {
    return { petX: minX, petY: cy, dockedEdge: 'left' };
  }
  if (maxX - cx <= threshold) {
    return { petX: maxX, petY: cy, dockedEdge: 'right' };
  }
  return { petX: cx, petY: cy, dockedEdge: 'none' };
}

export function parseDesktopPetPosition(raw: string | null | undefined): OrdisDesktopPosition | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.petX !== 'number' || !Number.isFinite(obj.petX)) return null;
    if (typeof obj.petY !== 'number' || !Number.isFinite(obj.petY)) return null;
    const dockedEdge: OrdisDockedEdge =
      obj.dockedEdge === 'left' || obj.dockedEdge === 'right' ? obj.dockedEdge : 'none';
    return {
      petX: Math.round(obj.petX),
      petY: Math.round(obj.petY),
      dockedEdge,
    };
  } catch {
    return null;
  }
}

export function serializeDesktopPetPosition(pos: OrdisDesktopPosition): string {
  return JSON.stringify({
    petX: Math.round(pos.petX),
    petY: Math.round(pos.petY),
    dockedEdge: pos.dockedEdge === 'left' || pos.dockedEdge === 'right' ? pos.dockedEdge : 'none',
  });
}

/**
 * Computes the compact or dynamically expanded transparent OS window bounds
 * around Ordis while keeping Ordis's screen anchor `(petX, petY)` pixel-locked.
 */
export function computeOrdisFloatWindowFrame(
  input: OrdisFloatWindowFrameInput,
): OrdisFloatWindowFrame {
  const petSize = input.petSize ?? 68;
  const { petX, petY, monitor } = clampDesktopPetPosition(
    input.petX,
    input.petY,
    input.monitors,
    petSize,
    { allowMonitorStraddle: input.dragging },
  );
  const scale = safeScale(monitor);
  const petPhys = Math.round(petSize * scale);
  const petCenterX = petX + petPhys / 2;
  const monitorMidX = monitor.x + monitor.width / 2;
  const isOnRightHalf = petCenterX >= monitorMidX;

  const spaceAboveLogical = (petY - monitor.y) / scale;
  const spaceBelowLogical = (monitor.y + monitor.height - (petY + petPhys)) / scale;
  const minAboveForBubble = input.hasQuickReply ? 310 : 210;
  const bubbleBelow = spaceAboveLogical < minAboveForBubble && spaceBelowLogical > spaceAboveLogical;

  const compactPad =
    petSize <= 68 ? COMPACT_PAD : Math.max(COMPACT_PAD, Math.round(petSize * 0.28));
  let padLeft = compactPad;
  let padRight = compactPad;
  let padTop = compactPad;
  let padBottom = compactPad;

  if (!input.dragging) {
    if (input.showHoverChip) {
      if (isOnRightHalf) padLeft = Math.max(padLeft, HOVER_SIDE_EXT);
      else padRight = Math.max(padRight, HOVER_SIDE_EXT);
    }

    if (input.showTodoPeek) {
      if (isOnRightHalf) padLeft = Math.max(padLeft, TODO_PEEK_SIDE_EXT);
      else padRight = Math.max(padRight, TODO_PEEK_SIDE_EXT);
      if (bubbleBelow) padBottom = Math.max(padBottom, TODO_PEEK_VERT_EXT);
      else padTop = Math.max(padTop, TODO_PEEK_VERT_EXT);
    }

    if (input.hasBubble || input.hasReaction) {
      if (isOnRightHalf) padLeft = Math.max(padLeft, BUBBLE_SIDE_EXT);
      else padRight = Math.max(padRight, BUBBLE_SIDE_EXT);
      if (bubbleBelow) padBottom = Math.max(padBottom, BUBBLE_VERT_EXT);
      else padTop = Math.max(padTop, BUBBLE_VERT_EXT);
    }

    if (input.hasQuickReply) {
      if (isOnRightHalf) padLeft = Math.max(padLeft, QUICK_REPLY_SIDE_EXT);
      else padRight = Math.max(padRight, QUICK_REPLY_SIDE_EXT);
      if (bubbleBelow) padBottom = Math.max(padBottom, QUICK_REPLY_VERT_EXT);
      else padTop = Math.max(padTop, QUICK_REPLY_VERT_EXT);
    }

    if (input.hasQuickAsk) {
      const isExpandedChat = Boolean(input.hasChatHistory || input.hasQuickReply);
      const qaWidth = isExpandedChat ? ORDIS_CHAT_EXPANDED_W : QUICK_ASK_W;
      const qaHeight = isExpandedChat
        ? ORDIS_CHAT_EXPANDED_H
        : input.hasQuickAskConfirm
          ? QUICK_ASK_CONFIRM_H
          : QUICK_ASK_H;
      const qaSideExt = qaWidth + QUICK_ASK_GAP + 16;
      if (isOnRightHalf) padLeft = Math.max(padLeft, qaSideExt);
      else padRight = Math.max(padRight, qaSideExt);
      const needVert = Math.max(24, qaHeight - petSize + 20);
      if (spaceAboveLogical >= qaHeight - petSize + 16 || spaceAboveLogical >= spaceBelowLogical) {
        padTop = Math.max(padTop, needVert);
        padBottom = Math.max(padBottom, COMPACT_PAD);
      } else {
        padBottom = Math.max(padBottom, needVert);
        padTop = Math.max(padTop, COMPACT_PAD);
      }
    }

    if (input.hasMenu) {
      const menuSideExt = MENU_W + MENU_GAP + 14;
      if (isOnRightHalf) padLeft = Math.max(padLeft, menuSideExt);
      else padRight = Math.max(padRight, menuSideExt);

      const needVert = MENU_H - petSize + 20;
      if (spaceBelowLogical >= MENU_H) {
        padBottom = Math.max(padBottom, needVert);
      } else if (spaceAboveLogical >= MENU_H) {
        padTop = Math.max(padTop, needVert);
      } else {
        const splitTop = Math.max(COMPACT_PAD, Math.round(needVert / 2));
        padTop = Math.max(padTop, splitTop);
        padBottom = Math.max(padBottom, needVert - splitTop + COMPACT_PAD);
      }
    }
  }

  const monitorLogicalW = Math.floor(monitor.width / scale);
  const monitorLogicalH = Math.floor(monitor.height / scale);

  let windowLogicalW: number;
  let windowLogicalH: number;
  let windowPhysW: number;
  let windowPhysH: number;
  let windowX: number;
  let windowY: number;

  if (input.hasRegionSnip && !input.dragging) {
    const rawLogicalW = Math.min(
      monitorLogicalW,
      Math.max(
        Math.min(monitorLogicalW, REGION_SNIP_MIN_W),
        Math.round(monitorLogicalW * REGION_SNIP_WORK_AREA_RATIO),
      ),
    );
    const rawLogicalH = Math.min(
      monitorLogicalH,
      Math.max(
        Math.min(monitorLogicalH, REGION_SNIP_MIN_H),
        Math.round(monitorLogicalH * REGION_SNIP_WORK_AREA_RATIO),
      ),
    );
    windowPhysW = Math.min(
      monitor.width,
      ORDIS_FLOAT_MAX_WINDOW_PHYS_SIZE,
      Math.round(rawLogicalW * scale),
    );
    windowPhysH = Math.min(
      monitor.height,
      ORDIS_FLOAT_MAX_WINDOW_PHYS_SIZE,
      Math.round(rawLogicalH * scale),
    );
    windowLogicalW = Math.round(windowPhysW / scale);
    windowLogicalH = Math.round(windowPhysH / scale);
    const centeredX = monitor.x + Math.round((monitor.width - windowPhysW) / 2);
    const centeredY = monitor.y + Math.round((monitor.height - windowPhysH) / 2);
    windowX = Math.round(
      clampNum(centeredX, monitor.x, monitor.x + Math.max(0, monitor.width - windowPhysW)),
    );
    windowY = Math.round(
      clampNum(centeredY, monitor.y, monitor.y + Math.max(0, monitor.height - windowPhysH)),
    );
  } else {
    const rawLogicalW = Math.min(
      monitorLogicalW,
      Math.max(petSize + compactPad * 2, petSize + padLeft + padRight),
    );
    const rawLogicalH = Math.min(
      monitorLogicalH,
      Math.max(petSize + compactPad * 2, petSize + padTop + padBottom),
    );
    windowPhysW = Math.min(
      monitor.width,
      ORDIS_FLOAT_MAX_WINDOW_PHYS_SIZE,
      Math.round(rawLogicalW * scale),
    );
    windowPhysH = Math.min(
      monitor.height,
      ORDIS_FLOAT_MAX_WINDOW_PHYS_SIZE,
      Math.round(rawLogicalH * scale),
    );
    windowLogicalW = Math.round(windowPhysW / scale);
    windowLogicalH = Math.round(windowPhysH / scale);
    const desiredWinX = Math.round(petX - padLeft * scale);
    const desiredWinY = Math.round(petY - padTop * scale);
    if (input.dragging && input.monitors.length > 1) {
      const crossY = clampNum(petY + petPhys / 2, monitor.y, monitor.y + Math.max(0, monitor.height - 1));
      const spanX = resolveContiguousMonitorSpan(input.monitors, monitor, 'x', crossY);
      const crossX = clampNum(
        petX + petPhys / 2,
        spanX.start,
        spanX.start + Math.max(0, spanX.end - spanX.start - 1),
      );
      const spanY = resolveContiguousMonitorSpan(input.monitors, monitor, 'y', crossX);
      windowX = Math.round(
        clampNum(desiredWinX, spanX.start, spanX.start + Math.max(0, spanX.end - spanX.start - windowPhysW)),
      );
      windowY = Math.round(
        clampNum(desiredWinY, spanY.start, spanY.start + Math.max(0, spanY.end - spanY.start - windowPhysH)),
      );
    } else {
      windowX = Math.round(
        clampNum(desiredWinX, monitor.x, monitor.x + Math.max(0, monitor.width - windowPhysW)),
      );
      windowY = Math.round(
        clampNum(desiredWinY, monitor.y, monitor.y + Math.max(0, monitor.height - windowPhysH)),
      );
    }
  }

  const petLocalX = Math.round((petX - windowX) / scale);
  const petLocalY = Math.round((petY - windowY) / scale);

  const menuRawX = isOnRightHalf
    ? petLocalX - MENU_W - MENU_GAP
    : petLocalX + petSize + MENU_GAP;
  const menuRawY =
    petLocalY + MENU_H <= windowLogicalH - 8
      ? petLocalY
      : petLocalY + petSize - MENU_H;

  const menuLocalPos: OrdisPosition = {
    x: Math.round(clampNum(menuRawX, 8, Math.max(8, windowLogicalW - MENU_W - 8))),
    y: Math.round(clampNum(menuRawY, 8, Math.max(8, windowLogicalH - MENU_H - 8))),
  };

  const isExpandedChat = Boolean(input.hasChatHistory || input.hasQuickReply);
  const qaWidth = isExpandedChat ? ORDIS_CHAT_EXPANDED_W : QUICK_ASK_W;
  const qaHeight = isExpandedChat
    ? ORDIS_CHAT_EXPANDED_H
    : input.hasQuickAskConfirm
      ? QUICK_ASK_CONFIRM_H
      : QUICK_ASK_H;
  const openDownward =
    !(spaceAboveLogical >= qaHeight - petSize + 16 || spaceAboveLogical >= spaceBelowLogical);
  const quickAskRawX = isOnRightHalf
    ? petLocalX - qaWidth - QUICK_ASK_GAP
    : petLocalX + petSize + QUICK_ASK_GAP;
  const quickAskRawY = openDownward
    ? petLocalY
    : petLocalY + petSize - qaHeight;
  const quickAskLocalPos: OrdisPosition = {
    x: Math.round(clampNum(quickAskRawX, 8, Math.max(8, windowLogicalW - qaWidth - 8))),
    y: Math.round(clampNum(quickAskRawY, 8, Math.max(8, windowLogicalH - qaHeight - 8))),
  };

  return {
    windowX,
    windowY,
    windowPhysW,
    windowPhysH,
    windowLogicalW,
    windowLogicalH,
    scaleFactor: scale,
    petLocalX,
    petLocalY,
    monitor,
    isOnRightHalf,
    bubbleBelow,
    menuLocalPos,
    quickAskLocalPos,
  };
}

export function ordisFloatBoundsSignature(frame: OrdisFloatWindowFrame): string {
  return `${frame.windowX},${frame.windowY},${frame.windowPhysW},${frame.windowPhysH}`;
}

export function areOrdisFloatBoundsEqual(
  a: OrdisFloatWindowFrame | null,
  b: OrdisFloatWindowFrame | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.windowX === b.windowX &&
    a.windowY === b.windowY &&
    a.windowPhysW === b.windowPhysW &&
    a.windowPhysH === b.windowPhysH &&
    a.petLocalX === b.petLocalX &&
    a.petLocalY === b.petLocalY
  );
}

export function isOrdisFloatFrameResizing(
  prev: OrdisFloatWindowFrame | null,
  next: OrdisFloatWindowFrame,
): boolean {
  if (!prev) return false;
  return prev.windowPhysW !== next.windowPhysW || prev.windowPhysH !== next.windowPhysH;
}

export function doesViewportMatchFloatFrame(
  innerWidth: number,
  innerHeight: number,
  devicePixelRatio: number,
  frame: OrdisFloatWindowFrame,
): boolean {
  if (
    !Number.isFinite(innerWidth) ||
    !Number.isFinite(innerHeight) ||
    innerWidth <= 0 ||
    innerHeight <= 0
  ) {
    return false;
  }
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const tol = Math.max(4, Math.ceil(dpr * 2));
  const physW = Math.round(innerWidth * dpr);
  const physH = Math.round(innerHeight * dpr);
  return Math.abs(physW - frame.windowPhysW) <= tol && Math.abs(physH - frame.windowPhysH) <= tol;
}

export type OrdisHitRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type OrdisHitRegion =
  | { kind: 'rect'; x: number; y: number; width: number; height: number }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number };

export function computePetEllipseHitRegion(
  rect: OrdisHitRect,
  radiusRatio = 0.43,
): OrdisHitRegion | null {
  if (
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return null;
  }
  const ratio = clampNum(radiusRatio, 0.25, 0.5);
  return {
    kind: 'ellipse',
    cx: Number((rect.left + rect.width / 2).toFixed(1)),
    cy: Number((rect.top + rect.height / 2).toFixed(1)),
    rx: Number(Math.max(18, rect.width * ratio).toFixed(1)),
    ry: Number(Math.max(18, rect.height * ratio).toFixed(1)),
  };
}

export function computePaddedHitRect(rect: OrdisHitRect, pad = 3): OrdisHitRegion | null {
  if (
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return null;
  }
  const p = Math.max(0, pad);
  return {
    kind: 'rect',
    x: Number((rect.left - p).toFixed(1)),
    y: Number((rect.top - p).toFixed(1)),
    width: Number((rect.width + p * 2).toFixed(1)),
    height: Number((rect.height + p * 2).toFixed(1)),
  };
}

export function computeHoverBridgeHitRect(
  petRect: OrdisHitRect,
  chipRect: OrdisHitRect,
): OrdisHitRegion | null {
  if (petRect.width <= 0 || petRect.height <= 0 || chipRect.width <= 0 || chipRect.height <= 0) {
    return null;
  }
  const petRight = petRect.left + petRect.width;
  const chipRight = chipRect.left + chipRect.width;
  let gapLeft: number;
  let gapRight: number;
  if (chipRight <= petRect.left) {
    gapLeft = chipRight - 4;
    gapRight = petRect.left + 8;
  } else if (chipRect.left >= petRight) {
    gapLeft = petRight - 8;
    gapRight = chipRect.left + 4;
  } else {
    return null;
  }
  const top = Math.min(chipRect.top, petRect.top + petRect.height * 0.2);
  const bottom = Math.max(chipRect.top + chipRect.height, petRect.top + petRect.height * 0.8);
  const width = gapRight - gapLeft;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return null;
  return {
    kind: 'rect',
    x: Number(gapLeft.toFixed(1)),
    y: Number(top.toFixed(1)),
    width: Number(width.toFixed(1)),
    height: Number(height.toFixed(1)),
  };
}

export function isPointInOrdisHitRegions(
  x: number,
  y: number,
  regions: readonly OrdisHitRegion[],
  captureAll = false,
): boolean {
  if (captureAll) return true;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  for (const r of regions) {
    if (r.kind === 'rect') {
      if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) {
        return true;
      }
    } else if (r.rx > 0 && r.ry > 0) {
      const dx = (x - r.cx) / r.rx;
      const dy = (y - r.cy) / r.ry;
      if (dx * dx + dy * dy <= 1) {
        return true;
      }
    }
  }
  return false;
}

export function ordisHitRegionsSignature(
  regions: readonly OrdisHitRegion[],
  captureAll: boolean,
  scaleFactor: number,
): string {
  const s = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor.toFixed(3) : '1.000';
  if (captureAll) return `all|${s}`;
  const parts = regions.map(r =>
    r.kind === 'rect'
      ? `r:${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`
      : `e:${Math.round(r.cx)},${Math.round(r.cy)},${Math.round(r.rx)},${Math.round(r.ry)}`,
  );
  return `hit|${s}|${parts.join(';')}`;
}
