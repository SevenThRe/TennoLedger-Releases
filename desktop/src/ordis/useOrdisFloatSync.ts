import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { flushSync } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from '../api';
import {
  ORDIS_DESKTOP_POS_KEY,
  areOrdisFloatBoundsEqual,
  clampDesktopPetPosition,
  computeHoverBridgeHitRect,
  computeOrdisFloatWindowFrame,
  computePaddedHitRect,
  computePetEllipseHitRegion,
  defaultDesktopPetPosition,
  doesViewportMatchFloatFrame,
  isOrdisFloatFrameResizing,
  ordisFloatBoundsSignature,
  ordisHitRegionsSignature,
  parseDesktopPetPosition,
  serializeDesktopPetPosition,
  type OrdisDesktopPosition,
  type OrdisFloatWindowFrame,
  type OrdisHitRegion,
  type ScreenMonitorWorkArea,
} from '../ordisFloatModel';
import {
  ORDIS_STATE_SYNC_EVENT,
  ORDIS_STORAGE_KEY,
  defaultOrdisState,
  normalizeOrdisPetSize,
  parseOrdisState,
  ratiosToOrdisPosition,
  serializeOrdisState,
  type OrdisPosition,
  type OrdisStoredState,
} from '../ordisModel';
import type { OrdisAppearance } from '../ordisModel';
import type { OrdisWorldAlertItem } from '../ordisIdleChatterModel';
import type { DragSessionState, PerchedWindowState } from './useOrdisPointerPhysics';

export const VIEWPORT_MARGIN = 16;
export const TOP_OFFSET = 44;
export const MENU_ESTIMATED_W = 240;
export const MENU_ESTIMATED_H = 460;
export const HOVER_CHIP_ENTER_DELAY_MS = 140;
export const HOVER_LEAVE_GRACE_MS = 350;

export type OrdisWindowGeometryPayload = {
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  monitors: ScreenMonitorWorkArea[];
};

export function readDesktopPetPos(): OrdisDesktopPosition | null {
  try {
    return parseDesktopPetPosition(localStorage.getItem(ORDIS_DESKTOP_POS_KEY));
  } catch {
    return null;
  }
}

export function writeDesktopPetPos(pos: OrdisDesktopPosition): void {
  try {
    localStorage.setItem(ORDIS_DESKTOP_POS_KEY, serializeDesktopPetPosition(pos));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function readStoredOrdisState(): OrdisStoredState {
  try {
    return parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY));
  } catch {
    return defaultOrdisState();
  }
}

export function writeStoredOrdisState(state: OrdisStoredState): void {
  try {
    localStorage.setItem(ORDIS_STORAGE_KEY, serializeOrdisState(state));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export function getViewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  return {
    width: Math.max(320, window.innerWidth),
    height: Math.max(240, window.innerHeight),
  };
}

export type UseOrdisFloatSyncParams = {
  isDesktopMode: boolean;
  hidden: boolean;
  onHiddenChange: (hidden: boolean) => void;
  ordisAppearance: OrdisAppearance;
  ordisAppearanceRef: MutableRefObject<OrdisAppearance>;
  stored: OrdisStoredState;
  setStored: Dispatch<SetStateAction<OrdisStoredState>>;
  storedRef: MutableRefObject<OrdisStoredState>;
  petSize: number;
  petSizeRef: MutableRefObject<number>;
  viewport: { width: number; height: number };
  setViewport: Dispatch<SetStateAction<{ width: number; height: number }>>;
  desktopMonitors: ScreenMonitorWorkArea[];
  setDesktopMonitors: Dispatch<SetStateAction<ScreenMonitorWorkArea[]>>;
  desktopMonitorsRef: MutableRefObject<ScreenMonitorWorkArea[]>;
  desktopPos: OrdisDesktopPosition | null;
  setDesktopPos: Dispatch<SetStateAction<OrdisDesktopPosition | null>>;
  desktopPosRef: MutableRefObject<OrdisDesktopPosition | null>;
  dragPos: OrdisPosition | null;
  dragging: boolean;
  hovered: boolean;
  setHovered: Dispatch<SetStateAction<boolean>>;
  hoverChipArmed: boolean;
  setHoverChipArmed: Dispatch<SetStateAction<boolean>>;
  showTodoPeek?: boolean;
  onCloseTodoPeek?: () => void;
  blockedByDrawer: boolean;
  menuPos: OrdisPosition | null;
  setMenuPos: Dispatch<SetStateAction<OrdisPosition | null>>;
  quickAskOpen: boolean;
  quickAskOpenRef: MutableRefObject<boolean>;
  hasChatHistory: boolean;
  quickAskDiscardConfirm: boolean;
  pendingImagesCount: number;
  replyingToBubble: unknown;
  aiDisabledNoKey: boolean;
  hasRegionSnip: boolean;
  quickSnipOpen: boolean;
  isDragOverImage: boolean;
  quickSessionsOpen: boolean;
  hasBubble: boolean;
  activeAlert: OrdisWorldAlertItem | null;
  reactionVisible: boolean;
  hasReaction: boolean;
  effectiveDockedEdge: OrdisStoredState['dockedEdge'];
  patrolOffset: { dx: number; dy: number };
  hiddenRef: MutableRefObject<boolean>;
  posRef: MutableRefObject<OrdisPosition>;
  desktopFrameRef: MutableRefObject<OrdisFloatWindowFrame | null>;
  triggerBtnRef: MutableRefObject<HTMLButtonElement | null>;
  quickAskInputRef: MutableRefObject<HTMLTextAreaElement | null>;
  quickAskOpenedAtRef: MutableRefObject<number>;
  pendingQuickAskFocusRef: MutableRefObject<boolean>;
  dragSessionRef: MutableRefObject<DragSessionState | null>;
  perchedWindowRef: MutableRefObject<PerchedWindowState | null>;
  setIsPerchedOnWindow: Dispatch<SetStateAction<boolean>>;
  lastRoamOrShowAtRef: MutableRefObject<number>;
  hoverChipEnterTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | undefined>;
  hoverLeaveTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | undefined>;
  lastHitRegionSigRef: MutableRefObject<string>;
  syncDesktopHitRegionsRef: MutableRefObject<((force?: boolean) => void) | null>;
};

export function useOrdisFloatSync(params: UseOrdisFloatSyncParams) {
  const {
    isDesktopMode,
    hidden,
    onHiddenChange,
    ordisAppearance,
    ordisAppearanceRef,
    stored,
    setStored,
    storedRef,
    petSize,
    petSizeRef,
    viewport,
    setViewport,
    desktopMonitors,
    setDesktopMonitors,
    desktopMonitorsRef,
    desktopPos,
    setDesktopPos,
    desktopPosRef,
    dragPos,
    dragging,
    hovered,
    setHovered,
    hoverChipArmed,
    setHoverChipArmed,
    showTodoPeek = false,
    onCloseTodoPeek,
    blockedByDrawer,
    menuPos,
    setMenuPos,
    quickAskOpen,
    quickAskOpenRef,
    hasChatHistory,
    quickAskDiscardConfirm,
    pendingImagesCount,
    replyingToBubble,
    aiDisabledNoKey,
    hasRegionSnip,
    quickSnipOpen,
    isDragOverImage,
    quickSessionsOpen,
    hasBubble,
    activeAlert,
    reactionVisible,
    hasReaction,
    effectiveDockedEdge,
    patrolOffset,
    hiddenRef,
    posRef,
    desktopFrameRef,
    triggerBtnRef,
    quickAskInputRef,
    quickAskOpenedAtRef,
    pendingQuickAskFocusRef,
    dragSessionRef,
    perchedWindowRef,
    setIsPerchedOnWindow,
    lastRoamOrShowAtRef,
    hoverChipEnterTimerRef,
    hoverLeaveTimerRef,
    lastHitRegionSigRef,
    syncDesktopHitRegionsRef,
  } = params;

  const selfStateSyncGuardRef = useRef(false);
  const lastSelfEmittedStateRef = useRef('');
  const lastSentBoundsRef = useRef('');
  const [appliedDesktopFrame, setAppliedDesktopFrame] = useState<OrdisFloatWindowFrame | null>(null);
  const appliedDesktopFrameRef = useRef<OrdisFloatWindowFrame | null>(appliedDesktopFrame);
  appliedDesktopFrameRef.current = appliedDesktopFrame;
  const pendingBoundsRef = useRef<{
    reqSeq: number;
    frame: OrdisFloatWindowFrame;
  } | null>(null);
  const boundsRequestSeqRef = useRef(0);
  const boundsCommitRafRef = useRef(0);
  const boundsCommitFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const broadcastCompanionStateSync = useCallback((next: OrdisStoredState) => {
    try {
      selfStateSyncGuardRef.current = true;
      window.dispatchEvent(new CustomEvent<OrdisStoredState>(ORDIS_STATE_SYNC_EVENT, { detail: next }));
    } catch {
      // Ignore non-browser test environments.
    } finally {
      selfStateSyncGuardRef.current = false;
    }
    if (native) {
      lastSelfEmittedStateRef.current = serializeOrdisState(next);
      void emit('ordis-state-sync', next).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const prev = storedRef.current;
    if (prev.hidden === hidden) return;
    const next: OrdisStoredState = {
      ...prev,
      appearance: ordisAppearanceRef.current,
      hidden,
    };
    storedRef.current = next;
    setStored(next);
    writeStoredOrdisState(next);
  }, [hidden, ordisAppearanceRef, setStored, storedRef]);

  useEffect(() => {
    lastRoamOrShowAtRef.current = Date.now();
    setStored(prev =>
      prev.appearance === ordisAppearance ? prev : { ...prev, appearance: ordisAppearance },
    );
  }, [ordisAppearance, lastRoamOrShowAtRef, setStored]);

  useEffect(() => {
    const applyExternal = (next: OrdisStoredState) => {
      setStored(next);
      setMenuPos(null);
      if (next.hidden !== hiddenRef.current) {
        onHiddenChange(next.hidden);
      }
    };
    const onStateSync = (e: Event) => {
      if (selfStateSyncGuardRef.current) return;
      const detail = (e as CustomEvent<OrdisStoredState | undefined>).detail;
      applyExternal(detail ?? readStoredOrdisState());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_STORAGE_KEY || e.key === null) {
        applyExternal(readStoredOrdisState());
      }
    };
    window.addEventListener(ORDIS_STATE_SYNC_EVENT, onStateSync);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offNativeState = isDesktopMode
      ? listen<OrdisStoredState>('ordis-state-sync', event => {
          if (disposed || !event.payload) return;
          const parsed = parseOrdisState(JSON.stringify(event.payload));
          if (serializeOrdisState(parsed) === lastSelfEmittedStateRef.current) {
            lastSelfEmittedStateRef.current = '';
            return;
          }
          applyExternal(parsed);
        })
      : null;
    const offNativeReset = isDesktopMode
      ? listen('ordis-reset-position', () => {
          if (disposed) return;
          perchedWindowRef.current = null;
          setIsPerchedOnWindow(false);
          void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
          void invoke<OrdisWindowGeometryPayload>('ordis_float_geometry')
            .then(geo => {
              if (disposed) return;
              const mons = Array.isArray(geo.monitors) ? geo.monitors : [];
              setDesktopMonitors(mons);
              const def = defaultDesktopPetPosition(mons, petSizeRef.current);
              setDesktopPos(def);
              writeDesktopPetPos(def);
              setMenuPos(null);
            })
            .catch(() => {});
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_STATE_SYNC_EVENT, onStateSync);
      window.removeEventListener('storage', onStorage);
      void offNativeState?.then(fn => fn()).catch(() => {});
      void offNativeReset?.then(fn => fn()).catch(() => {});
    };
  }, [
    onHiddenChange,
    isDesktopMode,
    hiddenRef,
    perchedWindowRef,
    petSizeRef,
    setDesktopMonitors,
    setDesktopPos,
    setIsPerchedOnWindow,
    setMenuPos,
    setStored,
  ]);

  useEffect(() => {
    if (!isDesktopMode) return;
    let alive = true;
    const syncGeometry = () => {
      void invoke<OrdisWindowGeometryPayload>('ordis_float_geometry')
        .then(geo => {
          if (!alive) return;
          const mons = Array.isArray(geo.monitors) ? geo.monitors : [];
          setDesktopMonitors(mons);
          const saved = readDesktopPetPos();
          if (saved) {
            const clamped = clampDesktopPetPosition(saved.petX, saved.petY, mons, petSizeRef.current);
            setDesktopPos({ petX: clamped.petX, petY: clamped.petY, dockedEdge: saved.dockedEdge });
          } else {
            const def = defaultDesktopPetPosition(mons, petSizeRef.current);
            setDesktopPos(def);
            writeDesktopPetPos(def);
          }
        })
        .catch(() => {});
    };
    syncGeometry();
    const onWindowBlur = () => {
      clearTimeout(hoverChipEnterTimerRef.current);
      clearTimeout(hoverLeaveTimerRef.current);
      setMenuPos(null);
      setHovered(false);
      setHoverChipArmed(false);
      onCloseTodoPeek?.();
    };
    window.addEventListener('blur', onWindowBlur);
    return () => {
      alive = false;
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [
    isDesktopMode,
    hoverChipEnterTimerRef,
    hoverLeaveTimerRef,
    petSizeRef,
    setDesktopMonitors,
    setDesktopPos,
    setHoverChipArmed,
    setHovered,
    setMenuPos,
  ]);

  useEffect(() => {
    if (isDesktopMode) return;
    const onResize = () => {
      setViewport(getViewportSize());
      setMenuPos(null);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isDesktopMode, setMenuPos, setViewport]);

  const restingPos = useMemo(
    () =>
      ratiosToOrdisPosition(
        stored,
        viewport.width,
        viewport.height,
        petSizeRef.current,
        VIEWPORT_MARGIN,
        TOP_OFFSET,
      ),
    [stored, viewport.width, viewport.height, petSizeRef],
  );

  const activePos = dragPos ?? restingPos;
  posRef.current = activePos;

  const todoPeekDesired =
    Boolean(showTodoPeek) &&
    !dragging &&
    !blockedByDrawer &&
    menuPos === null &&
    !quickAskOpen;

  const showHoverChip =
    hovered &&
    hoverChipArmed &&
    !todoPeekDesired &&
    !dragging &&
    !blockedByDrawer &&
    menuPos === null &&
    !quickAskOpen &&
    !hasReaction;

  useEffect(() => {
    if (dragging || quickAskOpen || menuPos !== null || hasReaction || hidden || blockedByDrawer) {
      clearTimeout(hoverChipEnterTimerRef.current);
      setHoverChipArmed(false);
    }
  }, [
    dragging,
    quickAskOpen,
    menuPos,
    hasReaction,
    hidden,
    blockedByDrawer,
    hoverChipEnterTimerRef,
    setHoverChipArmed,
  ]);

  const desktopFrame = useMemo(() => {
    if (!isDesktopMode) return null;
    const anchor = desktopPos ?? defaultDesktopPetPosition(desktopMonitors, petSize);
    return computeOrdisFloatWindowFrame({
      petX: anchor.petX,
      petY: anchor.petY,
      monitors: desktopMonitors,
      petSize,
      showHoverChip,
      showTodoPeek: todoPeekDesired,
      hasBubble: hasBubble || activeAlert !== null,
      hasChatHistory: quickAskOpen && hasChatHistory,
      hasReaction,
      hasMenu: menuPos !== null,
      hasQuickAsk: quickAskOpen,
      hasQuickAskConfirm:
        quickAskDiscardConfirm ||
        pendingImagesCount > 0 ||
        replyingToBubble !== null ||
        aiDisabledNoKey,
      hasRegionSnip,
      dragging,
    });
  }, [
    isDesktopMode,
    desktopPos,
    desktopMonitors,
    petSize,
    showHoverChip,
    todoPeekDesired,
    hasBubble,
    activeAlert,
    hasChatHistory,
    hasReaction,
    menuPos,
    quickAskOpen,
    quickAskDiscardConfirm,
    pendingImagesCount,
    replyingToBubble,
    aiDisabledNoKey,
    hasRegionSnip,
    dragging,
  ]);

  useEffect(() => {
    if (!isDesktopMode || dragging) return;
    const prev = desktopPosRef.current;
    if (!prev) return;
    const clamped = clampDesktopPetPosition(prev.petX, prev.petY, desktopMonitorsRef.current, petSize);
    if (clamped.petX === prev.petX && clamped.petY === prev.petY) return;
    const next: OrdisDesktopPosition = { ...prev, petX: clamped.petX, petY: clamped.petY };
    desktopPosRef.current = next;
    setDesktopPos(next);
    writeDesktopPetPos(next);
  }, [isDesktopMode, dragging, petSize, desktopMonitors.length, desktopMonitorsRef, desktopPosRef, setDesktopPos]);

  const renderedDesktopFrame = isDesktopMode ? (appliedDesktopFrame ?? desktopFrame) : null;
  const desktopBoundsMatched =
    !isDesktopMode ||
    (desktopFrame !== null && areOrdisFloatBoundsEqual(appliedDesktopFrame, desktopFrame));
  const hoverChipVisible = showHoverChip && desktopBoundsMatched;
  const todoPeekVisible = todoPeekDesired && desktopBoundsMatched;
  desktopFrameRef.current = renderedDesktopFrame ?? desktopFrame;

  if (renderedDesktopFrame) {
    posRef.current = { x: renderedDesktopFrame.petLocalX, y: renderedDesktopFrame.petLocalY };
  }

  const commitAppliedFrame = useCallback((frame: OrdisFloatWindowFrame, sync: boolean) => {
    pendingBoundsRef.current = null;
    if (boundsCommitRafRef.current) {
      window.cancelAnimationFrame(boundsCommitRafRef.current);
      boundsCommitRafRef.current = 0;
    }
    clearTimeout(boundsCommitFallbackTimerRef.current);
    appliedDesktopFrameRef.current = frame;
    if (sync) {
      flushSync(() => {
        setAppliedDesktopFrame(frame);
      });
    } else {
      setAppliedDesktopFrame(frame);
    }
  }, []);

  useEffect(() => {
    if (!isDesktopMode) {
      pendingBoundsRef.current = null;
      setAppliedDesktopFrame(null);
      return;
    }
    const onFloatResize = () => {
      const pending = pendingBoundsRef.current;
      if (!pending || pending.reqSeq !== boundsRequestSeqRef.current) return;
      if (
        doesViewportMatchFloatFrame(
          window.innerWidth,
          window.innerHeight,
          window.devicePixelRatio,
          pending.frame,
        )
      ) {
        commitAppliedFrame(pending.frame, true);
      }
    };
    window.addEventListener('resize', onFloatResize);
    return () => {
      window.removeEventListener('resize', onFloatResize);
    };
  }, [isDesktopMode, commitAppliedFrame]);

  useEffect(() => {
    if (!quickAskOpen) {
      pendingQuickAskFocusRef.current = false;
    }
    if (!isDesktopMode || !desktopFrame || desktopMonitors.length === 0 || hidden) {
      pendingBoundsRef.current = null;
      if (boundsCommitRafRef.current) {
        window.cancelAnimationFrame(boundsCommitRafRef.current);
        boundsCommitRafRef.current = 0;
      }
      clearTimeout(boundsCommitFallbackTimerRef.current);
      return;
    }
    const focusQuickAskAfterBounds = () => {
      if (!quickAskOpenRef.current) return;
      quickAskOpenedAtRef.current = Date.now();
      void invoke('ordis_float_focus')
        .then(() => {
          if (quickAskOpenRef.current) {
            quickAskInputRef.current?.focus();
          }
        })
        .catch(() => {});
    };
    const shouldFocusQuickAsk = quickAskOpen && pendingQuickAskFocusRef.current;
    const sig = ordisFloatBoundsSignature(desktopFrame);
    if (lastSentBoundsRef.current === sig) {
      const pending = pendingBoundsRef.current;
      if (pending && ordisFloatBoundsSignature(pending.frame) === sig) {
        pending.frame = desktopFrame;
      } else if (appliedDesktopFrameRef.current !== desktopFrame) {
        commitAppliedFrame(desktopFrame, false);
      }
      if (shouldFocusQuickAsk) {
        pendingQuickAskFocusRef.current = false;
        focusQuickAskAfterBounds();
      }
      return;
    }
    lastSentBoundsRef.current = sig;
    if (shouldFocusQuickAsk) {
      pendingQuickAskFocusRef.current = false;
    }

    const reqSeq = boundsRequestSeqRef.current + 1;
    boundsRequestSeqRef.current = reqSeq;
    const prevApplied = appliedDesktopFrameRef.current;
    const resizing = isOrdisFloatFrameResizing(prevApplied, desktopFrame);

    if (!resizing && (dragging || prevApplied !== null)) {
      commitAppliedFrame(desktopFrame, false);
    } else {
      pendingBoundsRef.current = { reqSeq, frame: desktopFrame };
    }

    const finishPendingCommit = (allowResizeWait: boolean) => {
      if (boundsRequestSeqRef.current !== reqSeq) return;
      if (pendingBoundsRef.current?.reqSeq !== reqSeq) return;
      if (
        !allowResizeWait ||
        !resizing ||
        doesViewportMatchFloatFrame(
          window.innerWidth,
          window.innerHeight,
          window.devicePixelRatio,
          desktopFrame,
        )
      ) {
        commitAppliedFrame(desktopFrame, false);
        return;
      }
      if (boundsCommitRafRef.current) {
        window.cancelAnimationFrame(boundsCommitRafRef.current);
      }
      boundsCommitRafRef.current = window.requestAnimationFrame(() => {
        boundsCommitRafRef.current = 0;
        if (pendingBoundsRef.current?.reqSeq !== reqSeq) return;
        if (
          doesViewportMatchFloatFrame(
            window.innerWidth,
            window.innerHeight,
            window.devicePixelRatio,
            desktopFrame,
          )
        ) {
          commitAppliedFrame(desktopFrame, true);
          return;
        }
        clearTimeout(boundsCommitFallbackTimerRef.current);
        boundsCommitFallbackTimerRef.current = setTimeout(() => {
          if (pendingBoundsRef.current?.reqSeq === reqSeq) {
            commitAppliedFrame(desktopFrame, false);
          }
        }, 48);
      });
    };

    void invoke('ordis_float_set_bounds', {
      x: desktopFrame.windowX,
      y: desktopFrame.windowY,
      width: desktopFrame.windowPhysW,
      height: desktopFrame.windowPhysH,
      dragging,
    })
      .then(() => {
        finishPendingCommit(true);
        if (shouldFocusQuickAsk) {
          focusQuickAskAfterBounds();
        }
      })
      .catch(() => {
        finishPendingCommit(false);
        if (shouldFocusQuickAsk) {
          focusQuickAskAfterBounds();
        }
      });
  }, [
    isDesktopMode,
    desktopFrame,
    desktopMonitors.length,
    hidden,
    quickAskOpen,
    dragging,
    commitAppliedFrame,
    pendingQuickAskFocusRef,
    quickAskInputRef,
    quickAskOpenRef,
    quickAskOpenedAtRef,
  ]);

  useEffect(() => {
    if (!isDesktopMode || hidden) {
      lastHitRegionSigRef.current = '';
      return;
    }

    const syncHitRegions = (force = false) => {
      const dpr =
        Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
          ? window.devicePixelRatio
          : (desktopFrameRef.current?.scaleFactor ?? 1);
      const captureAll = dragSessionRef.current !== null || quickSnipOpen || isDragOverImage;
      const regions: OrdisHitRegion[] = [];

      if (!captureAll) {
        const triggerEl = triggerBtnRef.current;
        const petRect = triggerEl ? triggerEl.getBoundingClientRect() : null;
        if (petRect && petRect.width > 0 && petRect.height > 0) {
          const petEllipse = computePetEllipseHitRegion(petRect, 0.43);
          if (petEllipse) regions.push(petEllipse);
        }

        if (effectiveDockedEdge !== 'none') {
          const bridgeEl = document.querySelector<HTMLElement>('.ordisDockHitBridge');
          if (bridgeEl) {
            const bridgeRect = bridgeEl.getBoundingClientRect();
            const paddedBridge = computePaddedHitRect(bridgeRect, 4);
            if (paddedBridge) regions.push(paddedBridge);
          }
        }

        const hoverDockEl = document.querySelector<HTMLElement>('.ordisHoverDock');
        if (hoverDockEl) {
          const dockRect = hoverDockEl.getBoundingClientRect();
          const padded = computePaddedHitRect(dockRect, 4);
          if (padded) regions.push(padded);
          if (petRect) {
            const bridge = computeHoverBridgeHitRect(petRect, dockRect);
            if (bridge) regions.push(bridge);
          }
        }

        const badgeEl = document.querySelector<HTMLElement>('.ordisReadyBadge');
        if (badgeEl) {
          const badgeRect = badgeEl.getBoundingClientRect();
          const paddedBadge = computePaddedHitRect(badgeRect, 4);
          if (paddedBadge) regions.push(paddedBadge);
        }

        const peekEl = document.querySelector<HTMLElement>('.ordisTodoPeekCard');
        if (peekEl) {
          const peekRect = peekEl.getBoundingClientRect();
          const paddedPeek = computePaddedHitRect(peekRect, 6);
          if (paddedPeek) regions.push(paddedPeek);
          if (petRect) {
            const peekBridge = computeHoverBridgeHitRect(petRect, peekRect);
            if (peekBridge) regions.push(peekBridge);
          }
        }

        for (const el of document.querySelectorAll<HTMLElement>(
          '.ordisBubble, .ordisReactionCapsule, .ordisQuickAsk, .ordisMenu',
        )) {
          const rect = el.getBoundingClientRect();
          const padded = computePaddedHitRect(rect, 3);
          if (padded) regions.push(padded);
        }
      }

      const sig = ordisHitRegionsSignature(regions, captureAll, dpr);
      if (!force && sig === lastHitRegionSigRef.current) return;
      lastHitRegionSigRef.current = sig;
      void invoke('ordis_float_set_hit_regions', {
        regions,
        captureAll,
        scaleFactor: dpr,
      }).catch(() => {});
    };

    syncDesktopHitRegionsRef.current = syncHitRegions;
    const rafId = window.requestAnimationFrame(() => syncHitRegions(false));
    const settleTimer = window.setTimeout(() => syncHitRegions(false), 240);
    const onResize = () => syncHitRegions(false);
    window.addEventListener('resize', onResize);

    return () => {
      syncDesktopHitRegionsRef.current = null;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(settleTimer);
      window.removeEventListener('resize', onResize);
    };
  }, [
    isDesktopMode,
    hidden,
    dragging,
    quickSnipOpen,
    isDragOverImage,
    renderedDesktopFrame,
    hovered,
    hoverChipVisible,
    todoPeekVisible,
    menuPos,
    quickAskOpen,
    hasChatHistory,
    quickAskDiscardConfirm,
    replyingToBubble,
    quickSessionsOpen,
    hasBubble,
    activeAlert,
    reactionVisible,
    effectiveDockedEdge,
    patrolOffset,
    petSize,
    desktopFrameRef,
    lastHitRegionSigRef,
    syncDesktopHitRegionsRef,
    triggerBtnRef,
  ]);

  useEffect(() => {
    if (!isDesktopMode || !native) return;
    let alive = true;
    const offLeave = listen('ordis-float-pointer-leave', () => {
      if (!alive || dragSessionRef.current !== null) return;
      clearTimeout(hoverChipEnterTimerRef.current);
      clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = setTimeout(() => {
        setHovered(false);
        setHoverChipArmed(false);
        onCloseTodoPeek?.();
      }, HOVER_LEAVE_GRACE_MS);
    });
    return () => {
      alive = false;
      void offLeave.then(fn => fn()).catch(() => {});
    };
  }, [
    isDesktopMode,
    dragSessionRef,
    hoverChipEnterTimerRef,
    hoverLeaveTimerRef,
    setHoverChipArmed,
    setHovered,
  ]);

  useEffect(() => {
    return () => {
      clearTimeout(hoverChipEnterTimerRef.current);
      clearTimeout(hoverLeaveTimerRef.current);
      clearTimeout(boundsCommitFallbackTimerRef.current);
      if (boundsCommitRafRef.current) {
        window.cancelAnimationFrame(boundsCommitRafRef.current);
        boundsCommitRafRef.current = 0;
      }
    };
  }, [hoverChipEnterTimerRef, hoverLeaveTimerRef]);

  const handleResetPosition = useCallback(() => {
    perchedWindowRef.current = null;
    setIsPerchedOnWindow(false);
    if (isDesktopMode) {
      void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
    }
    const preservedPetSize = normalizeOrdisPetSize(storedRef.current.petSize);
    const next: OrdisStoredState = {
      ...defaultOrdisState(),
      appearance: ordisAppearanceRef.current,
      petSize: preservedPetSize,
    };
    storedRef.current = next;
    setStored(next);
    writeStoredOrdisState(next);
    broadcastCompanionStateSync(next);
    if (isDesktopMode) {
      const def = defaultDesktopPetPosition(desktopMonitorsRef.current, preservedPetSize);
      desktopPosRef.current = def;
      setDesktopPos(def);
      writeDesktopPetPos(def);
    }
    setMenuPos(null);
  }, [
    broadcastCompanionStateSync,
    desktopMonitorsRef,
    desktopPosRef,
    isDesktopMode,
    ordisAppearanceRef,
    perchedWindowRef,
    setDesktopPos,
    setIsPerchedOnWindow,
    setMenuPos,
    setStored,
    storedRef,
  ]);

  const handleSelectPetSize = useCallback(
    (nextSize: number) => {
      const normalized = normalizeOrdisPetSize(nextSize);
      const next: OrdisStoredState = {
        ...readStoredOrdisState(),
        hidden: storedRef.current.hidden,
        appearance: ordisAppearanceRef.current,
        petSize: normalized,
      };
      setStored(next);
      writeStoredOrdisState(next);
      broadcastCompanionStateSync(next);
    },
    [broadcastCompanionStateSync, ordisAppearanceRef, setStored, storedRef],
  );

  return {
    activePos,
    showHoverChip,
    desktopFrame,
    appliedDesktopFrame,
    renderedDesktopFrame,
    hoverChipVisible,
    todoPeekVisible,
    broadcastCompanionStateSync,
    handleResetPosition,
    handleSelectPetSize,
  };
}
