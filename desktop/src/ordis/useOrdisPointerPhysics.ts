import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
} from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { native } from '../api';
import {
  clampDesktopPetPosition,
  defaultDesktopPetPosition,
  ordisHitRegionsSignature,
  pickMonitorForPoint,
  snapDesktopPetToEdge,
  type OrdisDesktopPosition,
  type OrdisFloatWindowFrame,
  type ScreenMonitorWorkArea,
} from '../ordisFloatModel';
import {
  computeDesktopCursorGaze,
  computeDesktopFlingBounds,
  createOrdisFlingState,
  findWindowPerchTarget,
  shouldLaunchOrdisFling,
  stepOrdisFling,
  stepPerchedTitlebarWalk,
  type DesktopWindowRect,
} from '../ordisFloatPhysicsModel';
import {
  ZERO_ORDIS_DRAG_INERTIA,
  clampOrdisPosition,
  computeOrdisDragInertia,
  computeOrdisEyeLook,
  positionToOrdisRatios,
  resolveOrdisDockSnap,
  resolveOrdisFacing,
  type OrdisAppearance,
  type OrdisBehavior,
  type OrdisDragInertia,
  type OrdisEyeLook,
  type OrdisFacing,
  type OrdisPosition,
  type OrdisQuip,
  type OrdisStoredState,
} from '../ordisModel';
import { playOrdisSound } from '../ordisAudio';
import { getCompanionPetSpec } from '../companionPetRegistryModel';
import type { OrdisBodyZone } from '../ordisRiveModel';
import type { DesktopEnvironmentPrefs, DesktopWindowCategory } from '../desktopEnvironmentModel';
import type { OrdisIdleChatterPreferences } from '../ordisIdleChatterModel';
import { recordOrdisEmotionEvent } from '../assistant/memoryRuntime';
import type { OrdisEmotionState } from '../ordisEmotionModel';
import {
  HOVER_CHIP_ENTER_DELAY_MS,
  HOVER_LEAVE_GRACE_MS,
  TOP_OFFSET,
  VIEWPORT_MARGIN,
  readStoredOrdisState,
  writeDesktopPetPos,
  writeStoredOrdisState,
  type OrdisWindowGeometryPayload,
} from './useOrdisFloatSync';

export const DRAG_THRESHOLD_PX = 6;
export const DOCK_SNAP_THRESHOLD = 42;
export const ZERO_LOOK: OrdisEyeLook = { dx: 0, dy: 0, tiltDeg: 0, engaged: false };

export type DragSessionState = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
  moved: boolean;
  lastX: number;
  lastY: number;
  prevClientX: number;
  prevClientY: number;
  prevTimeMs: number;
  desktopStartCursorX?: number;
  desktopStartCursorY?: number;
  desktopStartPetX?: number;
  desktopStartPetY?: number;
  desktopLastPetX?: number;
  desktopLastPetY?: number;
  desktopPrevCursorX?: number;
  desktopPrevCursorY?: number;
  lastVx?: number;
  lastVy?: number;
};

export type PerchedWindowState = {
  hwnd: number | null;
  offsetX: number;
  category: DesktopWindowCategory;
};

export type PerchedWalkState = {
  targetOffsetX: number | null;
  nextPauseUntilMs: number;
  winWidth: number;
  winX: number;
  winY: number;
};

export function normalizeWindowCategory(raw: string | undefined): DesktopWindowCategory {
  if (
    raw === 'warframe' ||
    raw === 'browser' ||
    raw === 'editor' ||
    raw === 'media' ||
    raw === 'chat'
  ) {
    return raw;
  }
  return 'other';
}

export type UseOrdisPointerPhysicsParams = {
  isDesktopMode: boolean;
  hidden: boolean;
  reduced: boolean;
  blockedByDrawer: boolean;
  accountScope: string;
  envPrefs: DesktopEnvironmentPrefs;
  envPrefsRef: MutableRefObject<DesktopEnvironmentPrefs>;
  idlePrefs: OrdisIdleChatterPreferences;
  idlePrefsRef: MutableRefObject<OrdisIdleChatterPreferences>;
  enRef: MutableRefObject<boolean>;
  reducedRef: MutableRefObject<boolean>;
  drawerOpenRef: MutableRefObject<boolean>;
  ordisAppearanceRef: MutableRefObject<OrdisAppearance>;
  petSizeRef: MutableRefObject<number>;
  viewport: { width: number; height: number };
  viewportRef: MutableRefObject<{ width: number; height: number }>;
  activePos: OrdisPosition;
  posRef: MutableRefObject<OrdisPosition>;
  desktopMonitorsRef: MutableRefObject<ScreenMonitorWorkArea[]>;
  setDesktopMonitors: Dispatch<SetStateAction<ScreenMonitorWorkArea[]>>;
  desktopPosRef: MutableRefObject<OrdisDesktopPosition | null>;
  setDesktopPos: Dispatch<SetStateAction<OrdisDesktopPosition | null>>;
  desktopFrameRef: MutableRefObject<OrdisFloatWindowFrame | null>;
  setStored: Dispatch<SetStateAction<OrdisStoredState>>;
  setDragPos: Dispatch<SetStateAction<OrdisPosition | null>>;
  dragging: boolean;
  setDragging: Dispatch<SetStateAction<boolean>>;
  setHovered: Dispatch<SetStateAction<boolean>>;
  hoverChipArmedRef: MutableRefObject<boolean>;
  setHoverChipArmed: Dispatch<SetStateAction<boolean>>;
  menuPos: OrdisPosition | null;
  setMenuPos: Dispatch<SetStateAction<OrdisPosition | null>>;
  quickAskOpen: boolean;
  quickAskOpenRef: MutableRefObject<boolean>;
  quickAskTextRef: MutableRefObject<string>;
  setQuickAskDiscardConfirm: Dispatch<SetStateAction<boolean>>;
  setQuickAskOpen: Dispatch<SetStateAction<boolean>>;
  facingRef: MutableRefObject<OrdisFacing>;
  setFacing: Dispatch<SetStateAction<OrdisFacing>>;
  behaviorFacingRef: MutableRefObject<OrdisFacing | null>;
  setDragInertia: Dispatch<SetStateAction<OrdisDragInertia>>;
  setFlightVelocity: Dispatch<SetStateAction<{ vx: number; vy: number } | null>>;
  setTurnXOverride: Dispatch<SetStateAction<number | null>>;
  setEmotionState: Dispatch<SetStateAction<OrdisEmotionState>>;
  isPerchedOnWindow: boolean;
  setIsPerchedOnWindow: Dispatch<SetStateAction<boolean>>;
  perchedWindowRef: MutableRefObject<PerchedWindowState | null>;
  perchedWalkRef: MutableRefObject<PerchedWalkState>;
  dragSessionRef: MutableRefObject<DragSessionState | null>;
  edgeRoamRafRef: MutableRefObject<number>;
  flingRafRef: MutableRefObject<number>;
  autonomousMovingRef: MutableRefObject<boolean>;
  lastInteractionAtRef: MutableRefObject<number>;
  behaviorSeedRef: MutableRefObject<number>;
  hoverChipEnterTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | undefined>;
  hoverLeaveTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | undefined>;
  lastHitRegionSigRef: MutableRefObject<string>;
  syncDesktopHitRegionsRef: MutableRefObject<((force?: boolean) => void) | null>;
  lastPointerUpDetailRef: MutableRefObject<number>;
  cancelAutonomousMove: () => void;
  wakeIfDozing: () => void;
  stopBehavior: () => void;
  startBehavior: (next: OrdisBehavior) => void;
  clearBubble: () => void;
  dismissReaction: () => void;
  showBubble: (
    kind: 'poke' | 'glitch' | 'ready' | 'weird',
    quip: OrdisQuip,
    durationMs: number,
    clickableTodo?: boolean,
  ) => void;
  triggerPokeGlitch: () => void;
  openQuickAsk: () => void;
  requestCloseQuickAsk: () => void;
  pushAmbientEvent: (kind: 'physical_fling', summary: string) => void;
  flashGlitch: (durationMs: number) => void;
  flashHappy: (durationMs: number) => void;
  flashSmug: (durationMs: number) => void;
};

export function useOrdisPointerPhysics(params: UseOrdisPointerPhysicsParams) {
  const {
    isDesktopMode,
    hidden,
    reduced,
    blockedByDrawer,
    accountScope,
    envPrefs,
    envPrefsRef,
    idlePrefs,
    idlePrefsRef,
    enRef,
    reducedRef,
    drawerOpenRef,
    ordisAppearanceRef,
    petSizeRef,
    viewport,
    viewportRef,
    activePos,
    posRef,
    desktopMonitorsRef,
    setDesktopMonitors,
    desktopPosRef,
    setDesktopPos,
    desktopFrameRef,
    setStored,
    setDragPos,
    dragging,
    setDragging,
    setHovered,
    hoverChipArmedRef,
    setHoverChipArmed,
    menuPos,
    setMenuPos,
    quickAskOpen,
    quickAskOpenRef,
    quickAskTextRef,
    setQuickAskDiscardConfirm,
    setQuickAskOpen,
    facingRef,
    setFacing,
    behaviorFacingRef,
    setDragInertia,
    setFlightVelocity,
    setTurnXOverride,
    setEmotionState,
    isPerchedOnWindow,
    setIsPerchedOnWindow,
    perchedWindowRef,
    perchedWalkRef,
    dragSessionRef,
    edgeRoamRafRef,
    flingRafRef,
    autonomousMovingRef,
    lastInteractionAtRef,
    behaviorSeedRef,
    hoverChipEnterTimerRef,
    hoverLeaveTimerRef,
    lastHitRegionSigRef,
    syncDesktopHitRegionsRef,
    lastPointerUpDetailRef,
    cancelAutonomousMove,
    wakeIfDozing,
    stopBehavior,
    startBehavior,
    clearBubble,
    dismissReaction,
    showBubble,
    triggerPokeGlitch,
    openQuickAsk,
    requestCloseQuickAsk,
    pushAmbientEvent,
    flashGlitch,
    flashHappy,
    flashSmug,
  } = params;

  const [look, setLook] = useState<OrdisEyeLook>(ZERO_LOOK);
  const dragPollInFlightRef = useRef(false);
  const dragDecayTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wingTurnTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastHeadPatInteractAtRef = useRef(0);
  const lastPartPokeAtRef = useRef(0);
  const lastNonDragTapRef = useRef({ atMs: 0, x: 0, y: 0 });

  const animateDesktopPetGlide = useCallback(
    (targetX: number, targetY: number, durationMs = 240) => {
      if (!isDesktopMode) return;
      const cur = desktopPosRef.current;
      if (
        !cur ||
        reducedRef.current ||
        Math.hypot(targetX - cur.petX, targetY - cur.petY) <= 2
      ) {
        const instantPos: OrdisDesktopPosition = {
          petX: Math.round(targetX),
          petY: Math.round(targetY),
          dockedEdge: 'none',
        };
        setDesktopPos(instantPos);
        writeDesktopPetPos(instantPos);
        return;
      }
      if (edgeRoamRafRef.current) {
        window.cancelAnimationFrame(edgeRoamRafRef.current);
        edgeRoamRafRef.current = 0;
      }
      const startX = cur.petX;
      const startY = cur.petY;
      const startMs = performance.now();
      let lastStepMs = 0;
      autonomousMovingRef.current = true;
      const step = (now: number) => {
        if (!autonomousMovingRef.current || dragSessionRef.current) {
          edgeRoamRafRef.current = 0;
          autonomousMovingRef.current = false;
          return;
        }
        const t = Math.min(1, (now - startMs) / durationMs);
        if (t < 1 && now - lastStepMs < 20) {
          edgeRoamRafRef.current = window.requestAnimationFrame(step);
          return;
        }
        lastStepMs = now;
        const eased = 1 - Math.pow(1 - t, 3);
        const nextPos: OrdisDesktopPosition = {
          petX: Math.round(startX + (targetX - startX) * eased),
          petY: Math.round(startY + (targetY - startY) * eased),
          dockedEdge: 'none',
        };
        setDesktopPos(nextPos);
        if (t >= 1) {
          edgeRoamRafRef.current = 0;
          autonomousMovingRef.current = false;
          writeDesktopPetPos(nextPos);
          return;
        }
        edgeRoamRafRef.current = window.requestAnimationFrame(step);
      };
      edgeRoamRafRef.current = window.requestAnimationFrame(step);
    },
    [
      isDesktopMode,
      autonomousMovingRef,
      desktopPosRef,
      dragSessionRef,
      edgeRoamRafRef,
      reducedRef,
      setDesktopPos,
    ],
  );

  // Real-time WinEventHook perched window tracking
  useEffect(() => {
    if (!isDesktopMode || hidden || !envPrefs.windowAndPresence) return;
    let disposed = false;
    const offSync = listen<{
      hwnd?: number;
      winX?: number;
      winY?: number;
      detached?: boolean;
      trackedWindow?: { width?: number; category?: string } | null;
    }>('ordis-perched-window-sync', evt => {
      if (disposed || !evt.payload) return;
      const perched = perchedWindowRef.current;
      if (!perched || perched.hwnd === null) return;
      if (typeof evt.payload.hwnd === 'number' && evt.payload.hwnd !== perched.hwnd) return;
      if (evt.payload.detached) {
        perchedWindowRef.current = null;
        setIsPerchedOnWindow(false);
        void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
        return;
      }
      if (dragSessionRef.current || flingRafRef.current) return;
      const winX = evt.payload.winX;
      const winY = evt.payload.winY;
      if (typeof winX !== 'number' || typeof winY !== 'number') return;
      perchedWalkRef.current.winX = winX;
      perchedWalkRef.current.winY = winY;
      if (typeof evt.payload.trackedWindow?.width === 'number') {
        perchedWalkRef.current.winWidth = evt.payload.trackedWindow.width;
      }
      const mons = desktopMonitorsRef.current;
      const monitor = pickMonitorForPoint(winX, winY, mons);
      const scale = monitor && monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
      const petSizePhys = Math.round(petSizeRef.current * scale);
      const clamped = clampDesktopPetPosition(
        Math.round(winX + perched.offsetX),
        Math.round(winY - petSizePhys),
        mons,
        petSizeRef.current,
      );
      setDesktopPos(prev =>
        prev &&
        prev.petX === clamped.petX &&
        prev.petY === clamped.petY &&
        prev.dockedEdge === 'none'
          ? prev
          : { petX: clamped.petX, petY: clamped.petY, dockedEdge: 'none' },
      );
    });
    return () => {
      disposed = true;
      void offSync.then(fn => fn()).catch(() => {});
    };
  }, [
    isDesktopMode,
    hidden,
    envPrefs.windowAndPresence,
    desktopMonitorsRef,
    dragSessionRef,
    flingRafRef,
    perchedWalkRef,
    perchedWindowRef,
    petSizeRef,
    setDesktopPos,
    setIsPerchedOnWindow,
  ]);

  // 80ms titlebar perch walk loop
  useEffect(() => {
    if (
      !isDesktopMode ||
      !isPerchedOnWindow ||
      !idlePrefs.autonomousMotion ||
      hidden ||
      reduced ||
      quickAskOpen ||
      dragging
    ) {
      return;
    }
    let lastTickMs = performance.now();
    let lastSyncedOffset = perchedWindowRef.current?.offsetX ?? 0;
    const walkTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const perched = perchedWindowRef.current;
      if (!perched || perched.hwnd === null || dragSessionRef.current || flingRafRef.current) {
        return;
      }
      const nowPerf = performance.now();
      const dtSec = Math.min(0.25, Math.max(0.02, (nowPerf - lastTickMs) / 1000));
      lastTickMs = nowPerf;
      const walkMeta = perchedWalkRef.current;
      if (walkMeta.winWidth < 260) return;
      const mons = desktopMonitorsRef.current;
      const monitor = pickMonitorForPoint(walkMeta.winX, walkMeta.winY, mons);
      const scale = monitor && monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
      const petSizePhys = Math.round(petSizeRef.current * scale);
      const pauseMinMs = Math.max(45_000, idlePrefsRef.current.motionIntervalMinutes * 30_000);
      const pauseMaxMs = Math.round(pauseMinMs * 1.8);
      const stepped = stepPerchedTitlebarWalk({
        currentOffsetX: perched.offsetX,
        targetOffsetX: walkMeta.targetOffsetX,
        nextPauseUntilMs: walkMeta.nextPauseUntilMs,
        windowWidth: walkMeta.winWidth,
        petSize: petSizePhys,
        nowMs: Date.now(),
        dtSec,
        seed: behaviorSeedRef.current + Math.trunc(nowPerf / 1000),
        scaleFactor: scale,
        pauseMinMs,
        pauseMaxMs,
      });
      walkMeta.targetOffsetX = stepped.targetOffsetX;
      walkMeta.nextPauseUntilMs = stepped.nextPauseUntilMs;
      if (Math.abs(stepped.offsetX - perched.offsetX) >= 0.5) {
        perched.offsetX = stepped.offsetX;
        setFacing(prev => (prev === stepped.facing ? prev : stepped.facing));
        const clamped = clampDesktopPetPosition(
          Math.round(walkMeta.winX + stepped.offsetX),
          Math.round(walkMeta.winY - petSizePhys + stepped.walkBobY),
          mons,
          petSizeRef.current,
        );
        setDesktopPos(prev =>
          prev &&
          prev.petX === clamped.petX &&
          prev.petY === clamped.petY &&
          prev.dockedEdge === 'none'
            ? prev
            : { petX: clamped.petX, petY: clamped.petY, dockedEdge: 'none' },
        );
        if (Math.abs(stepped.offsetX - lastSyncedOffset) >= 3) {
          lastSyncedOffset = stepped.offsetX;
          void invoke('ordis_float_set_perched_target', {
            hwnd: perched.hwnd,
            relWinX: Math.round(stepped.offsetX),
            relWinY: -petSizePhys,
            petWidth: petSizePhys,
          }).catch(() => {});
        }
      }
    }, 80);
    return () => clearInterval(walkTimer);
  }, [
    isDesktopMode,
    isPerchedOnWindow,
    idlePrefs.autonomousMotion,
    idlePrefs.motionIntervalMinutes,
    hidden,
    reduced,
    quickAskOpen,
    dragging,
    behaviorSeedRef,
    desktopMonitorsRef,
    dragSessionRef,
    flingRafRef,
    idlePrefsRef,
    perchedWalkRef,
    perchedWindowRef,
    petSizeRef,
    setDesktopPos,
    setFacing,
  ]);

  // Smooth rAF-throttled cursor eye-tracking + dynamic facing turn
  useEffect(() => {
    if (hidden || reduced || blockedByDrawer || dragging || menuPos !== null) {
      setLook(prev =>
        prev.dx === 0 && prev.dy === 0 && prev.tiltDeg === 0 && !prev.engaged ? prev : ZERO_LOOK,
      );
      return;
    }

    let rafId = 0;
    let pendingX = 0;
    let pendingY = 0;
    let scheduled = false;

    const flush = () => {
      scheduled = false;
      const pos = posRef.current;
      const centerX = pos.x + petSizeRef.current / 2;
      const centerY = pos.y + petSizeRef.current / 2;
      const next = computeOrdisEyeLook(pendingX, pendingY, centerX, centerY);

      if (next.engaged) {
        wakeIfDozing();
      }

      setLook(prev =>
        prev.dx === next.dx &&
        prev.dy === next.dy &&
        prev.tiltDeg === next.tiltDeg &&
        prev.engaged === next.engaged
          ? prev
          : next,
      );

      if (behaviorFacingRef.current === null) {
        const frame = desktopFrameRef.current;
        if (isDesktopMode && frame) {
          const restFacing: OrdisFacing = frame.isOnRightHalf ? 'left' : 'right';
          setFacing(prev => {
            if (next.engaged) {
              const dx = pendingX - centerX;
              if (dx > 28) return 'right';
              if (dx < -28) return 'left';
              return prev;
            }
            return restFacing;
          });
        } else {
          setFacing(prev =>
            resolveOrdisFacing({
              centerX,
              viewportW: viewportRef.current.width,
              prevFacing: prev,
              pointerX: pendingX,
              pointerEngaged: next.engaged,
            }),
          );
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (document.visibilityState !== 'visible') return;
      pendingX = e.clientX;
      pendingY = e.clientY;
      if (!scheduled) {
        scheduled = true;
        rafId = window.requestAnimationFrame(flush);
      }
    };

    const onLeave = () => {
      if (scheduled) {
        window.cancelAnimationFrame(rafId);
        scheduled = false;
      }
      setLook(prev =>
        prev.dx === 0 && prev.dy === 0 && prev.tiltDeg === 0 && !prev.engaged ? prev : ZERO_LOOK,
      );
      if (behaviorFacingRef.current === null) {
        const frame = desktopFrameRef.current;
        if (isDesktopMode && frame) {
          const restFacing: OrdisFacing = frame.isOnRightHalf ? 'left' : 'right';
          setFacing(prev => (prev === restFacing ? prev : restFacing));
        } else {
          setFacing(prev =>
            resolveOrdisFacing({
              centerX: posRef.current.x + petSizeRef.current / 2,
              viewportW: viewportRef.current.width,
              prevFacing: prev,
            }),
          );
        }
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);
    window.addEventListener('blur', onLeave);
    return () => {
      if (scheduled) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('mouseleave', onLeave);
      window.removeEventListener('blur', onLeave);
    };
  }, [
    hidden,
    reduced,
    blockedByDrawer,
    dragging,
    menuPos,
    isDesktopMode,
    wakeIfDozing,
    behaviorFacingRef,
    desktopFrameRef,
    petSizeRef,
    posRef,
    setFacing,
    viewportRef,
  ]);

  // 240ms desktop-wide cursor gaze polling
  useEffect(() => {
    if (
      !isDesktopMode ||
      hidden ||
      reduced ||
      blockedByDrawer ||
      dragging ||
      menuPos !== null ||
      quickAskOpen
    ) {
      return;
    }
    let alive = true;
    let inFlight = false;
    let lastCursorX = Number.NaN;
    let lastCursorY = Number.NaN;
    let lastPetX = Number.NaN;
    let lastPetY = Number.NaN;
    const poll = () => {
      if (
        !alive ||
        inFlight ||
        document.visibilityState !== 'visible' ||
        flingRafRef.current !== 0 ||
        autonomousMovingRef.current
      ) {
        return;
      }
      const dPos = desktopPosRef.current;
      const frame = desktopFrameRef.current;
      if (!dPos || !frame) return;
      inFlight = true;
      void invoke<[number, number]>('ordis_float_cursor_pos')
        .then(cursor => {
          inFlight = false;
          if (!alive || !Array.isArray(cursor) || cursor.length < 2) return;
          const cx = cursor[0];
          const cy = cursor[1];
          if (
            Math.abs(cx - lastCursorX) < 3 &&
            Math.abs(cy - lastCursorY) < 3 &&
            dPos.petX === lastPetX &&
            dPos.petY === lastPetY
          ) {
            return;
          }
          lastCursorX = cx;
          lastCursorY = cy;
          lastPetX = dPos.petX;
          lastPetY = dPos.petY;
          const gaze = computeDesktopCursorGaze({
            cursorX: cx,
            cursorY: cy,
            petX: dPos.petX,
            petY: dPos.petY,
            petSizeLogical: petSizeRef.current,
            scaleFactor: frame.scaleFactor,
            isOnRightHalf: frame.isOnRightHalf,
            prevFacing: facingRef.current,
            maxDistanceLogical: 185,
          });
          setLook(prev =>
            prev.engaged === gaze.look.engaged &&
            (gaze.look.dx === 0 ? prev.dx === 0 : Math.abs(prev.dx - gaze.look.dx) < 0.15) &&
            (gaze.look.dy === 0 ? prev.dy === 0 : Math.abs(prev.dy - gaze.look.dy) < 0.15) &&
            (gaze.look.tiltDeg === 0
              ? prev.tiltDeg === 0
              : Math.abs(prev.tiltDeg - gaze.look.tiltDeg) < 0.25)
              ? prev
              : gaze.look,
          );
          if (behaviorFacingRef.current === null && facingRef.current !== gaze.facing) {
            setFacing(prev => (prev === gaze.facing ? prev : gaze.facing));
          }
        })
        .catch(() => {
          inFlight = false;
        });
    };
    const timer = window.setInterval(poll, 240);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [
    isDesktopMode,
    hidden,
    reduced,
    blockedByDrawer,
    dragging,
    menuPos,
    quickAskOpen,
    autonomousMovingRef,
    behaviorFacingRef,
    desktopFrameRef,
    desktopPosRef,
    facingRef,
    flingRafRef,
    petSizeRef,
    setFacing,
  ]);

  useEffect(() => {
    return () => {
      clearTimeout(clickTimerRef.current);
      clearTimeout(wingTurnTimerRef.current);
      clearTimeout(dragDecayTimerRef.current);
    };
  }, []);

  const handleMouseEnter = useCallback(() => {
    clearTimeout(hoverLeaveTimerRef.current);
    cancelAutonomousMove();
    wakeIfDozing();
    setHovered(true);
    if (!hoverChipArmedRef.current) {
      clearTimeout(hoverChipEnterTimerRef.current);
      hoverChipEnterTimerRef.current = setTimeout(() => {
        setHoverChipArmed(true);
      }, HOVER_CHIP_ENTER_DELAY_MS);
    }
  }, [
    cancelAutonomousMove,
    hoverChipArmedRef,
    hoverChipEnterTimerRef,
    hoverLeaveTimerRef,
    setHoverChipArmed,
    setHovered,
    wakeIfDozing,
  ]);

  const handleMouseLeave = useCallback(() => {
    clearTimeout(hoverChipEnterTimerRef.current);
    clearTimeout(hoverLeaveTimerRef.current);
    hoverLeaveTimerRef.current = setTimeout(() => {
      setHovered(false);
      setHoverChipArmed(false);
    }, HOVER_LEAVE_GRACE_MS);
  }, [hoverChipEnterTimerRef, hoverLeaveTimerRef, setHoverChipArmed, setHovered]);

  const cancelActiveDragSession = useCallback(() => {
    const session = dragSessionRef.current;
    if (!session) return;
    dragSessionRef.current = null;
    dragPollInFlightRef.current = false;
    clearTimeout(dragDecayTimerRef.current);
    setDragInertia(ZERO_ORDIS_DRAG_INERTIA);
    setFlightVelocity(null);
    if (session.moved) {
      setDragging(false);
      setDragPos(null);
    }
    if (isDesktopMode) {
      window.requestAnimationFrame(() => syncDesktopHitRegionsRef.current?.(true));
    }
  }, [
    dragSessionRef,
    isDesktopMode,
    setDragInertia,
    setDragPos,
    setDragging,
    setFlightVelocity,
    syncDesktopHitRegionsRef,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onGlobalCancel = () => {
      cancelActiveDragSession();
    };
    const onGlobalPointerUp = (ev: PointerEvent) => {
      const session = dragSessionRef.current;
      if (session && session.pointerId === ev.pointerId) {
        cancelActiveDragSession();
      }
    };
    window.addEventListener('blur', onGlobalCancel);
    window.addEventListener('pointerup', onGlobalPointerUp);
    window.addEventListener('pointercancel', onGlobalPointerUp);
    return () => {
      window.removeEventListener('blur', onGlobalCancel);
      window.removeEventListener('pointerup', onGlobalPointerUp);
      window.removeEventListener('pointercancel', onGlobalPointerUp);
    };
  }, [cancelActiveDragSession, dragSessionRef]);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      clearTimeout(hoverChipEnterTimerRef.current);
      cancelAutonomousMove();
      wakeIfDozing();
      setMenuPos(null);
      if (typeof e.currentTarget.setPointerCapture === 'function') {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic pointer events
        }
      }
      if (isDesktopMode) {
        const dpr =
          Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
            ? window.devicePixelRatio
            : (desktopFrameRef.current?.scaleFactor ?? 1);
        lastHitRegionSigRef.current = ordisHitRegionsSignature([], true, dpr);
        void invoke('ordis_float_set_hit_regions', {
          regions: [],
          captureAll: true,
          scaleFactor: dpr,
        }).catch(() => {});
      }
      const currentDesktop = desktopPosRef.current;
      const session: DragSessionState = {
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        originX: activePos.x,
        originY: activePos.y,
        moved: false,
        lastX: activePos.x,
        lastY: activePos.y,
        prevClientX: e.clientX,
        prevClientY: e.clientY,
        prevTimeMs: performance.now(),
        desktopStartPetX: currentDesktop?.petX,
        desktopStartPetY: currentDesktop?.petY,
        desktopLastPetX: currentDesktop?.petX,
        desktopLastPetY: currentDesktop?.petY,
      };
      dragSessionRef.current = session;
      if (isDesktopMode) {
        void Promise.all([
          invoke<[number, number]>('ordis_float_cursor_pos'),
          invoke<OrdisWindowGeometryPayload>('ordis_float_geometry'),
        ])
          .then(([cursor, geo]) => {
            const mons = Array.isArray(geo.monitors) ? geo.monitors : desktopMonitorsRef.current;
            if (mons.length > 0) setDesktopMonitors(mons);
            if (dragSessionRef.current !== session) return;
            session.desktopStartCursorX = cursor[0];
            session.desktopStartCursorY = cursor[1];
            session.desktopPrevCursorX = cursor[0];
            session.desktopPrevCursorY = cursor[1];
            if (session.desktopStartPetX === undefined || session.desktopStartPetY === undefined) {
              const fallback = defaultDesktopPetPosition(mons, petSizeRef.current);
              session.desktopStartPetX = fallback.petX;
              session.desktopStartPetY = fallback.petY;
              session.desktopLastPetX = fallback.petX;
              session.desktopLastPetY = fallback.petY;
            }
          })
          .catch(() => {});
      }
    },
    [
      activePos.x,
      activePos.y,
      cancelAutonomousMove,
      desktopFrameRef,
      desktopMonitorsRef,
      desktopPosRef,
      dragSessionRef,
      hoverChipEnterTimerRef,
      isDesktopMode,
      lastHitRegionSigRef,
      petSizeRef,
      setDesktopMonitors,
      setMenuPos,
      wakeIfDozing,
    ],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;

      const deltaX = e.clientX - session.startClientX;
      const deltaY = e.clientY - session.startClientY;
      if (!session.moved && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) {
        return;
      }

      if (!session.moved) {
        session.moved = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        perchedWindowRef.current = null;
        setIsPerchedOnWindow(false);
        if (isDesktopMode) {
          void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
        }
        clearTimeout(clickTimerRef.current);
        stopBehavior();
        setDragging(true);
        clearBubble();
        dismissReaction();
      }

      if (isDesktopMode) {
        if (dragPollInFlightRef.current) return;
        dragPollInFlightRef.current = true;
        void invoke<[number, number]>('ordis_float_cursor_pos')
          .then(cursor => {
            dragPollInFlightRef.current = false;
            if (dragSessionRef.current !== session) return;
            if (
              session.desktopStartCursorX === undefined ||
              session.desktopStartCursorY === undefined ||
              session.desktopStartPetX === undefined ||
              session.desktopStartPetY === undefined
            ) {
              return;
            }
            const nowMs = performance.now();
            const dtFrames = Math.max(0.5, (nowMs - session.prevTimeMs) / 16);
            const rawPetX = session.desktopStartPetX + (cursor[0] - session.desktopStartCursorX);
            const rawPetY = session.desktopStartPetY + (cursor[1] - session.desktopStartCursorY);
            const clamped = clampDesktopPetPosition(
              rawPetX,
              rawPetY,
              desktopMonitorsRef.current,
              petSizeRef.current,
            );
            const scale = clamped.monitor.scaleFactor || 1;
            const vx = (cursor[0] - (session.desktopPrevCursorX ?? cursor[0])) / scale / dtFrames;
            const vy = (cursor[1] - (session.desktopPrevCursorY ?? cursor[1])) / scale / dtFrames;
            session.lastVx = (session.lastVx ?? vx) * 0.4 + vx * 0.6;
            session.lastVy = (session.lastVy ?? vy) * 0.4 + vy * 0.6;
            session.desktopPrevCursorX = cursor[0];
            session.desktopPrevCursorY = cursor[1];
            session.prevTimeMs = nowMs;
            session.desktopLastPetX = clamped.petX;
            session.desktopLastPetY = clamped.petY;
            setDesktopPos({ petX: clamped.petX, petY: clamped.petY, dockedEdge: 'none' });

            if (!reduced) {
              setFacing(prev =>
                resolveOrdisFacing({
                  centerX: (clamped.petX - clamped.monitor.x) / scale + petSizeRef.current / 2,
                  viewportW: clamped.monitor.width / scale,
                  prevFacing: prev,
                  dragging: true,
                  dragVx: vx,
                }),
              );
              setDragInertia(computeOrdisDragInertia(vx, vy));
              setFlightVelocity({ vx, vy });
              clearTimeout(dragDecayTimerRef.current);
              dragDecayTimerRef.current = setTimeout(() => {
                setDragInertia(ZERO_ORDIS_DRAG_INERTIA);
                setFlightVelocity(null);
              }, 110);
            }
          })
          .catch(() => {
            dragPollInFlightRef.current = false;
          });
        return;
      }

      const nowMs = performance.now();
      const dtFrames = Math.max(0.5, (nowMs - session.prevTimeMs) / 16);
      const vx = (e.clientX - session.prevClientX) / dtFrames;
      const vy = (e.clientY - session.prevClientY) / dtFrames;
      session.lastVx = (session.lastVx ?? vx) * 0.4 + vx * 0.6;
      session.lastVy = (session.lastVy ?? vy) * 0.4 + vy * 0.6;
      session.prevClientX = e.clientX;
      session.prevClientY = e.clientY;
      session.prevTimeMs = nowMs;

      const next = clampOrdisPosition(
        session.originX + deltaX,
        session.originY + deltaY,
        viewport.width,
        viewport.height,
        petSizeRef.current,
        0,
        TOP_OFFSET,
      );
      session.lastX = next.x;
      session.lastY = next.y;
      setDragPos(next);

      if (!reduced) {
        setFacing(prev =>
          resolveOrdisFacing({
            centerX: next.x + petSizeRef.current / 2,
            viewportW: viewport.width,
            prevFacing: prev,
            dragging: true,
            dragVx: vx,
          }),
        );
        setDragInertia(computeOrdisDragInertia(vx, vy));
        setFlightVelocity({ vx, vy });
        clearTimeout(dragDecayTimerRef.current);
        dragDecayTimerRef.current = setTimeout(() => {
          setDragInertia(ZERO_ORDIS_DRAG_INERTIA);
          setFlightVelocity(null);
        }, 110);
      }
    },
    [
      clearBubble,
      desktopMonitorsRef,
      dismissReaction,
      dragSessionRef,
      isDesktopMode,
      perchedWindowRef,
      petSizeRef,
      reduced,
      setDesktopPos,
      setDragInertia,
      setDragPos,
      setDragging,
      setFacing,
      setFlightVelocity,
      setIsPerchedOnWindow,
      stopBehavior,
      viewport.height,
      viewport.width,
    ],
  );

  const finishDrag = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;
      dragSessionRef.current = null;
      dragPollInFlightRef.current = false;
      clearTimeout(dragDecayTimerRef.current);
      setDragInertia(ZERO_ORDIS_DRAG_INERTIA);
      setFlightVelocity(null);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (isDesktopMode && (!session.moved || cancelled)) {
        window.requestAnimationFrame(() => syncDesktopHitRegionsRef.current?.(true));
      }

      if (session.moved) {
        setDragging(false);
        const releaseVx = session.lastVx ?? 0;
        const releaseVy = session.lastVy ?? 0;
        const canFling = !cancelled && !reduced && shouldLaunchOrdisFling(releaseVx, releaseVy);

        if (isDesktopMode) {
          setDragPos(null);
          if (!cancelled) {
            const finalX = session.desktopLastPetX ?? desktopPosRef.current?.petX;
            const finalY = session.desktopLastPetY ?? desktopPosRef.current?.petY;
            if (typeof finalX === 'number' && typeof finalY === 'number') {
              const commitDesktopSnap = (px: number, py: number) => {
                const applyDesktopPos = (snapped: OrdisDesktopPosition) => {
                  setDesktopPos(snapped);
                  writeDesktopPetPos(snapped);
                  const nextStored: OrdisStoredState = {
                    ...readStoredOrdisState(),
                    appearance: ordisAppearanceRef.current,
                    dockedEdge: snapped.dockedEdge,
                    hidden: false,
                  };
                  setStored(nextStored);
                  writeStoredOrdisState(nextStored);
                };
                const fallbackSnap = snapDesktopPetToEdge(
                  px,
                  py,
                  desktopMonitorsRef.current,
                  petSizeRef.current,
                  DOCK_SNAP_THRESHOLD,
                );
                if (native && envPrefsRef.current.windowAndPresence) {
                  const monitor = pickMonitorForPoint(px, py, desktopMonitorsRef.current);
                  const scale = monitor && monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
                  const petSizePhys = Math.round(petSizeRef.current * scale);
                  void invoke<DesktopWindowRect[]>('ordis_float_list_window_edges')
                    .then(windows => {
                      const windowsList = Array.isArray(windows) ? windows : [];
                      const perch = findWindowPerchTarget(
                        px,
                        py,
                        petSizePhys,
                        windowsList,
                        Math.round(56 * scale),
                        desktopMonitorsRef.current,
                      );
                      if (perch) {
                        const matchedWin = perch.rect;
                        const matchedHwnd = typeof matchedWin.hwnd === 'number' ? matchedWin.hwnd : null;
                        const offsetX = perch.x - matchedWin.x;
                        perchedWindowRef.current = {
                          hwnd: matchedHwnd,
                          offsetX,
                          category: normalizeWindowCategory(matchedWin.category),
                        };
                        perchedWalkRef.current = {
                          targetOffsetX: null,
                          nextPauseUntilMs: Date.now() + 7000,
                          winWidth: matchedWin.width,
                          winX: matchedWin.x,
                          winY: matchedWin.y,
                        };
                        setIsPerchedOnWindow(true);
                        if (matchedHwnd !== null) {
                          void invoke('ordis_float_set_perched_target', {
                            hwnd: matchedHwnd,
                            relWinX: Math.round(offsetX),
                            relWinY: -petSizePhys,
                            petWidth: petSizePhys,
                          }).catch(() => {});
                        }
                        applyDesktopPos({ petX: perch.x, petY: perch.y, dockedEdge: 'none' });
                        return;
                      }
                      perchedWindowRef.current = null;
                      setIsPerchedOnWindow(false);
                      void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
                      applyDesktopPos(fallbackSnap);
                    })
                    .catch(() => {
                      perchedWindowRef.current = null;
                      setIsPerchedOnWindow(false);
                      void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
                      applyDesktopPos(fallbackSnap);
                    });
                  return;
                }
                perchedWindowRef.current = null;
                setIsPerchedOnWindow(false);
                void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
                applyDesktopPos(fallbackSnap);
              };

              const desktopBounds = canFling
                ? computeDesktopFlingBounds(desktopMonitorsRef.current, finalX, finalY, petSizeRef.current)
                : null;

              if (canFling && desktopBounds) {
                if (flingRafRef.current) {
                  window.cancelAnimationFrame(flingRafRef.current);
                  flingRafRef.current = 0;
                }
                let flingState = createOrdisFlingState(
                  finalX,
                  finalY,
                  releaseVx * desktopBounds.scaleFactor,
                  releaseVy * desktopBounds.scaleFactor,
                  42 * desktopBounds.scaleFactor,
                );
                let lastTickMs = performance.now();
                let bounceCount = 0;
                const tickDesktopFling = (now: number) => {
                  const dtMs = Math.min(40, Math.max(4, now - lastTickMs));
                  lastTickMs = now;
                  const preSpeedLogical =
                    Math.hypot(flingState.vx, flingState.vy) / (desktopBounds.scaleFactor || 1);
                  const stepped = stepOrdisFling(flingState, desktopBounds.bounds, dtMs, {
                    stopSpeed: 0.35 * desktopBounds.scaleFactor,
                  });
                  flingState = stepped.state;
                  setDesktopPos({
                    petX: Math.round(flingState.x),
                    petY: Math.round(flingState.y),
                    dockedEdge: 'none',
                  });
                  const logVx = flingState.vx / desktopBounds.scaleFactor;
                  const logVy = flingState.vy / desktopBounds.scaleFactor;
                  if (stepped.hitEdge) {
                    bounceCount += 1;
                    pushAmbientEvent(
                      'physical_fling',
                      `Operator flung Ordis into screen edge (bounce #${bounceCount})`,
                    );
                    const highImpact = preSpeedLogical >= 11 && !reducedRef.current;
                    if (highImpact) {
                      startBehavior('screen_bonk');
                      flashGlitch(320);
                    }
                    if (document.visibilityState === 'visible' && !drawerOpenRef.current) {
                      void playOrdisSound(
                        highImpact ? 'screen_bonk' : 'glitch_micro',
                        'default',
                        ordisAppearanceRef.current,
                      );
                    }
                  }
                  if (flingState.active) {
                    setFlightVelocity({ vx: logVx, vy: logVy });
                    setDragInertia(computeOrdisDragInertia(logVx, logVy));
                    if (Math.abs(logVx) > 0.6) {
                      setFacing(logVx > 0 ? 'right' : 'left');
                    }
                    flingRafRef.current = window.requestAnimationFrame(tickDesktopFling);
                  } else {
                    flingRafRef.current = 0;
                    setFlightVelocity(null);
                    setDragInertia(ZERO_ORDIS_DRAG_INERTIA);
                    if (bounceCount > 0) {
                      void recordOrdisEmotionEvent(accountScope, {
                        type: 'physical_fling',
                        bounceCount,
                      })
                        .then(next => setEmotionState(next))
                        .catch(() => {});
                    }
                    commitDesktopSnap(Math.round(flingState.x), Math.round(flingState.y));
                  }
                };
                flingRafRef.current = window.requestAnimationFrame(tickDesktopFling);
              } else {
                commitDesktopSnap(finalX, finalY);
              }
            }
          }
          return;
        }

        if (!cancelled) {
          const commitViewportSnap = (px: number, py: number) => {
            setDragPos(null);
            const snapped = resolveOrdisDockSnap(
              px,
              py,
              viewportRef.current.width,
              viewportRef.current.height,
              petSizeRef.current,
              DOCK_SNAP_THRESHOLD,
              TOP_OFFSET,
            );
            const ratios = positionToOrdisRatios(
              snapped.x,
              snapped.y,
              viewportRef.current.width,
              viewportRef.current.height,
              petSizeRef.current,
              VIEWPORT_MARGIN,
              TOP_OFFSET,
            );
            const currentStored = readStoredOrdisState();
            const nextStored: OrdisStoredState = {
              xRatio: ratios.xRatio,
              yRatio: ratios.yRatio,
              dockedEdge: snapped.dockedEdge,
              hidden: false,
              appearance: ordisAppearanceRef.current,
              petSize: currentStored.petSize,
            };
            setStored(nextStored);
            writeStoredOrdisState(nextStored);
          };

          if (canFling) {
            if (flingRafRef.current) {
              window.cancelAnimationFrame(flingRafRef.current);
              flingRafRef.current = 0;
            }
            const vpBounds = {
              minX: VIEWPORT_MARGIN,
              maxX: Math.max(
                VIEWPORT_MARGIN,
                viewportRef.current.width - petSizeRef.current - VIEWPORT_MARGIN,
              ),
              minY: TOP_OFFSET,
              maxY: Math.max(
                TOP_OFFSET,
                viewportRef.current.height - petSizeRef.current - VIEWPORT_MARGIN,
              ),
            };
            let flingState = createOrdisFlingState(session.lastX, session.lastY, releaseVx, releaseVy);
            let lastTickMs = performance.now();
            let bounceCount = 0;
            const tickViewportFling = (now: number) => {
              const dtMs = Math.min(40, Math.max(4, now - lastTickMs));
              lastTickMs = now;
              const preSpeedLogical = Math.hypot(flingState.vx, flingState.vy);
              const stepped = stepOrdisFling(flingState, vpBounds, dtMs);
              flingState = stepped.state;
              setDragPos({ x: flingState.x, y: flingState.y });
              if (stepped.hitEdge) {
                bounceCount += 1;
                pushAmbientEvent(
                  'physical_fling',
                  `Operator flung Ordis into screen edge (bounce #${bounceCount})`,
                );
                const highImpact = preSpeedLogical >= 11 && !reducedRef.current;
                if (highImpact) {
                  startBehavior('screen_bonk');
                  flashGlitch(320);
                }
                if (document.visibilityState === 'visible' && !drawerOpenRef.current) {
                  void playOrdisSound(
                    highImpact ? 'screen_bonk' : 'glitch_micro',
                    'default',
                    ordisAppearanceRef.current,
                  );
                }
              }
              if (flingState.active) {
                setFlightVelocity({ vx: flingState.vx, vy: flingState.vy });
                setDragInertia(computeOrdisDragInertia(flingState.vx, flingState.vy));
                if (Math.abs(flingState.vx) > 0.6) {
                  setFacing(flingState.vx > 0 ? 'right' : 'left');
                }
                flingRafRef.current = window.requestAnimationFrame(tickViewportFling);
              } else {
                flingRafRef.current = 0;
                setFlightVelocity(null);
                setDragInertia(ZERO_ORDIS_DRAG_INERTIA);
                if (bounceCount > 0) {
                  void recordOrdisEmotionEvent(accountScope, {
                    type: 'physical_fling',
                    bounceCount,
                  })
                    .then(next => setEmotionState(next))
                    .catch(() => {});
                }
                commitViewportSnap(flingState.x, flingState.y);
              }
            };
            flingRafRef.current = window.requestAnimationFrame(tickViewportFling);
          } else {
            commitViewportSnap(session.lastX, session.lastY);
          }
        } else {
          setDragPos(null);
        }
        return;
      }

      if (cancelled) {
        lastNonDragTapRef.current.atMs = 0;
        return;
      }

      const nowTapMs = performance.now();
      const prevTap = lastNonDragTapRef.current;
      const isDoubleTap =
        e.detail >= 2 ||
        (prevTap.atMs > 0 &&
          nowTapMs - prevTap.atMs <= 340 &&
          Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) <= 10);
      if (isDoubleTap) {
        lastNonDragTapRef.current.atMs = 0;
        clearTimeout(clickTimerRef.current);
        if (quickAskTextRef.current.trim().length === 0) {
          setQuickAskDiscardConfirm(false);
          setQuickAskOpen(false);
        }
        if (Date.now() - lastPartPokeAtRef.current >= 120) {
          triggerPokeGlitch();
        }
        return;
      }
      lastNonDragTapRef.current = { atMs: nowTapMs, x: e.clientX, y: e.clientY };

      clearTimeout(clickTimerRef.current);
      if (Date.now() - lastHeadPatInteractAtRef.current < 400) {
        return;
      }
      clickTimerRef.current = setTimeout(() => {
        if (quickAskOpenRef.current) {
          requestCloseQuickAsk();
        } else {
          openQuickAsk();
        }
      }, 175);
    },
    [
      accountScope,
      desktopMonitorsRef,
      desktopPosRef,
      dragSessionRef,
      drawerOpenRef,
      envPrefsRef,
      flashGlitch,
      flingRafRef,
      isDesktopMode,
      openQuickAsk,
      ordisAppearanceRef,
      perchedWalkRef,
      perchedWindowRef,
      petSizeRef,
      pushAmbientEvent,
      quickAskOpenRef,
      quickAskTextRef,
      reduced,
      reducedRef,
      requestCloseQuickAsk,
      setDesktopPos,
      setDragInertia,
      setDragPos,
      setDragging,
      setEmotionState,
      setFacing,
      setFlightVelocity,
      setIsPerchedOnWindow,
      setQuickAskDiscardConfirm,
      setQuickAskOpen,
      setStored,
      startBehavior,
      syncDesktopHitRegionsRef,
      triggerPokeGlitch,
      viewportRef,
    ],
  );

  const handlePartInteract = useCallback(
    (zone: OrdisBodyZone, gesture: 'poke' | 'headpat') => {
      lastInteractionAtRef.current = Date.now();
      wakeIfDozing();
      const activePet = ordisAppearanceRef.current;
      const partSpec = getCompanionPetSpec(activePet).partInteractions;
      if (gesture === 'headpat') {
        lastHeadPatInteractAtRef.current = Date.now();
        flashHappy(2400);
        startBehavior('spin_joy');
        void playOrdisSound(partSpec.headpat.soundKind, 'default', activePet);
        void recordOrdisEmotionEvent(accountScope, { type: 'positive_feedback' })
          .then(next => setEmotionState(next))
          .catch(() => {});
        const headpatText = enRef.current ? partSpec.headpat.en : partSpec.headpat.zh;
        showBubble('ready', { text: headpatText }, 4800, false);
        return;
      }
      if (zone === 'optic_eye') {
        lastPartPokeAtRef.current = Date.now();
        clearTimeout(clickTimerRef.current);
        if (quickAskTextRef.current.trim().length === 0) {
          setQuickAskDiscardConfirm(false);
          setQuickAskOpen(false);
        }
        if (!reducedRef.current) {
          startBehavior('startle_wake');
        }
        if (partSpec.optic_eye.opticPokeMood === 'glitch') {
          flashGlitch(460);
        } else {
          flashSmug(1200);
        }
        void playOrdisSound(partSpec.optic_eye.soundKind, 'default', activePet);
        void recordOrdisEmotionEvent(accountScope, {
          type: 'physical_poke',
          comboCount: 1,
        })
          .then(next => setEmotionState(next))
          .catch(() => {});
        const opticText = enRef.current ? partSpec.optic_eye.en : partSpec.optic_eye.zh;
        showBubble('weird', { text: opticText }, 4200, false);
        return;
      }
      if (zone === 'left_wing' || zone === 'right_wing') {
        lastPartPokeAtRef.current = Date.now();
        clearTimeout(clickTimerRef.current);
        if (quickAskTextRef.current.trim().length === 0) {
          setQuickAskDiscardConfirm(false);
          setQuickAskOpen(false);
        }
        flashSmug(1800);
        setFacing(zone === 'left_wing' ? 'left' : 'right');
        if (!reducedRef.current) {
          startBehavior('startle_wake');
          clearTimeout(wingTurnTimerRef.current);
          setTurnXOverride(zone === 'left_wing' ? -0.58 : 0.58);
          wingTurnTimerRef.current = setTimeout(() => {
            setTurnXOverride(null);
          }, 900);
        }
        const wingPart = zone === 'left_wing' ? partSpec.left_wing : partSpec.right_wing;
        void playOrdisSound(wingPart.soundKind, 'default', activePet);
        const wingText = enRef.current ? wingPart.en : wingPart.zh;
        showBubble('poke', { text: wingText }, 3800, false);
      }
    },
    [
      accountScope,
      enRef,
      flashGlitch,
      flashHappy,
      flashSmug,
      lastInteractionAtRef,
      lastPointerUpDetailRef,
      ordisAppearanceRef,
      quickAskTextRef,
      reducedRef,
      setEmotionState,
      setFacing,
      setQuickAskDiscardConfirm,
      setQuickAskOpen,
      setTurnXOverride,
      showBubble,
      startBehavior,
      wakeIfDozing,
    ],
  );

  return {
    look,
    animateDesktopPetGlide,
    handleMouseEnter,
    handleMouseLeave,
    handlePointerDown,
    handlePointerMove,
    finishDrag,
    handlePartInteract,
  };
}
