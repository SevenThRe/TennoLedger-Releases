import { AnimatePresence, m } from 'motion/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { native } from './api';
import {
  clampDesktopPetPosition,
  defaultDesktopPetPosition,
  type OrdisDesktopPosition,
  type OrdisFloatWindowFrame,
  type ScreenMonitorWorkArea,
} from './ordisFloatModel';
import { useEscapeHandler } from './escapeStack';
import { MOTION_DURATIONS, MOTION_EASE } from './motionModel';
import { useMotion } from './MotionProvider';
import OrdisAvatar, { type OrdisAvatarProps } from './OrdisAvatar';
import {
  cycleNextCompanionAppearance,
  getCompanionBehaviorProfile,
  getCompanionPetSpec,
} from './companionPetRegistryModel';
import { OrdisReactionFx } from './OrdisReactionFx';
import {
  ZERO_ORDIS_DRAG_INERTIA,
  normalizeOrdisPetSize,
  ratiosToOrdisPosition,
  resolveOrdisFacing,
  resolveOrdisMood,
  type OrdisDragInertia,
  type OrdisFacing,
  type OrdisPosition,
  type OrdisStoredState,
} from './ordisModel';
import { OrdisTelemetryFx } from './OrdisTelemetryFx';
import { setOrdisAudioProfile } from './ordisAudio';
import {
  inferStreamingOrdisMood,
  resolveAssistantAvatarPresentation,
  type AssistantActivityPhase,
  type OrdisDirectorMood,
} from './ordisDirectorModel';
import { useOrdisFoundryPrefs } from './useOrdisFoundryPrefs';
import { useOrdisVoicePrefs, useOrdisVoiceSpeaking } from './useOrdisVoicePrefs';
import { stopOrdisSpeech } from './ordisVoiceRuntime';
import { OrdisRegionSnipModal } from './OrdisRegionSnipModal';
import {
  defaultOrdisEmotionState,
  mapEmotionMoodToAvatarMood,
  type OrdisEmotionState,
} from './ordisEmotionModel';
import { useOrdisIdlePrefs } from './useOrdisIdlePrefs';
import { useOrdisAppearance } from './useOrdisAppearance';
import { useWorld } from './WorldProvider';
import { useOrdisQuipPack, useOrdisReactionPrefs } from './useOrdisReactionPrefs';
import type { LiveCollection } from './useCollectionSnapshot';
import { useMarketPrices } from './useMarketPrices';
import { isTodoHudOpen, subscribeTodoHudState, toggleTodoHud } from './todoRuntime';
import { pickOrdisPeekTodos } from './todoHudDisplayModel';
import type { EvaluatedTodo } from './todoModel';
import { useTodos, type TodoSummaryCounts } from './useTodos';
import type {
  DesktopEnvironmentSnapshot,
  LiveUiSelectionContext,
} from './desktopEnvironmentModel';
import {
  getLiveUiSelection,
  useDesktopEnvironmentPrefs,
} from './useDesktopEnvironmentPrefs';
import type { AssistantImageAttachment } from './assistantClient';
import {
  getActiveAssistantProfile,
  type AssistantConfigStoreV2,
} from './assistantConfigModel';
import type { AssistantAppPage, AssistantNavigateTarget } from './assistantModel';
import {
  MENU_ESTIMATED_H,
  MENU_ESTIMATED_W,
  TOP_OFFSET,
  VIEWPORT_MARGIN,
  getViewportSize,
  readDesktopPetPos,
  readStoredOrdisState,
  useOrdisFloatSync,
  writeStoredOrdisState,
} from './ordis/useOrdisFloatSync';
import {
  useOrdisPointerPhysics,
  type DragSessionState,
  type PerchedWalkState,
  type PerchedWindowState,
} from './ordis/useOrdisPointerPhysics';
import { useOrdisAutonomousDirector } from './ordis/useOrdisAutonomousDirector';
import {
  readStoredConfigStore,
  useOrdisQuickChat,
  type ReplyingToBubbleState,
} from './ordis/useOrdisQuickChat';
import { OrdisBubbleOverlay } from './ordis/OrdisBubbleOverlay';
import { OrdisQuickAskPanel } from './ordis/OrdisQuickAskPanel';
import { OrdisContextMenu } from './ordis/OrdisContextMenu';
import { OrdisTodoPeekCard } from './ordis/OrdisTodoPeekCard';
import './ordis/ordisCompanionIcons.css';
import './ordisCompanion.css';

type Props = {
  desktopWindow?: boolean;
  hidden: boolean;
  onHiddenChange: (hidden: boolean) => void;
  drawerOpen: boolean;
  assistantBusy: boolean;
  assistantPhase?: AssistantActivityPhase;
  assistantMood?: OrdisDirectorMood | null;
  lastAssistantCompletedAt: number;
  todoSummary: TodoSummaryCounts;
  activePage?: AssistantAppPage;
  onNavigate?: (target: AssistantNavigateTarget) => void;
  collection: LiveCollection | null;
  accountScope: string;
  onOpenAssistant: (
    tab?: 'copilot' | 'todo' | 'routine',
    prompt?: string,
    autoSend?: boolean,
    sessionId?: string,
  ) => void;
};

function VoiceReactiveOrdisAvatar(props: OrdisAvatarProps) {
  return <OrdisAvatar {...props} voiceLevel={undefined} />;
}

export default function OrdisCompanion({
  desktopWindow = false,
  hidden,
  onHiddenChange,
  drawerOpen,
  assistantBusy,
  assistantPhase,
  assistantMood,
  lastAssistantCompletedAt,
  todoSummary,
  activePage = 'foundry',
  onNavigate,
  collection,
  accountScope,
  onOpenAssistant,
}: Props) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const [ordisAppearance, setOrdisAppearance] = useOrdisAppearance();
  const { prefs: reactionPrefs } = useOrdisReactionPrefs();
  const { prefs: idlePrefs } = useOrdisIdlePrefs();
  const { prefs: foundryPrefs } = useOrdisFoundryPrefs();
  const { status: worldStatus } = useWorld();
  const { pack: aiQuipPack } = useOrdisQuipPack();
  const priceState = useMarketPrices();
  const { prefs: voicePrefs } = useOrdisVoicePrefs();
  const voiceSpeaking = useOrdisVoiceSpeaking();

  const isDesktopMode = desktopWindow && native;
  const blockedByDrawer = !isDesktopMode && drawerOpen;

  const [stored, setStored] = useState<OrdisStoredState>(() => ({
    ...readStoredOrdisState(),
    hidden,
  }));
  const storedRef = useRef(stored);
  storedRef.current = stored;
  const petSize = normalizeOrdisPetSize(stored.petSize);
  const petSizeRef = useRef(petSize);
  petSizeRef.current = petSize;

  const [viewport, setViewport] = useState(getViewportSize);
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const [desktopMonitors, setDesktopMonitors] = useState<ScreenMonitorWorkArea[]>([]);
  const desktopMonitorsRef = useRef<ScreenMonitorWorkArea[]>(desktopMonitors);
  desktopMonitorsRef.current = desktopMonitors;
  const [desktopPos, setDesktopPos] = useState<OrdisDesktopPosition | null>(() =>
    desktopWindow ? readDesktopPetPos() : null,
  );
  const desktopPosRef = useRef<OrdisDesktopPosition | null>(desktopPos);
  desktopPosRef.current = desktopPos;

  const [dragPos, setDragPos] = useState<OrdisPosition | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [hoverChipArmed, setHoverChipArmed] = useState(false);
  const hoverChipArmedRef = useRef(hoverChipArmed);
  hoverChipArmedRef.current = hoverChipArmed;
  const [menuPos, setMenuPos] = useState<OrdisPosition | null>(null);
  const [hudOpen, setHudOpen] = useState(false);
  const [todoPeekOpen, setTodoPeekOpen] = useState(false);
  const todosState = useTodos(accountScope);
  const peekSelection = useMemo(
    () => pickOrdisPeekTodos(todosState.sortedForHud, 3),
    [todosState.sortedForHud],
  );

  const [facing, setFacing] = useState<OrdisFacing>(() => {
    const vp = getViewportSize();
    const initialPos = ratiosToOrdisPosition(
      readStoredOrdisState(),
      vp.width,
      vp.height,
      petSizeRef.current,
      VIEWPORT_MARGIN,
      TOP_OFFSET,
    );
    return resolveOrdisFacing({
      centerX: initialPos.x + petSizeRef.current / 2,
      viewportW: vp.width,
    });
  });
  const facingRef = useRef(facing);
  facingRef.current = facing;

  const [dragInertia, setDragInertia] = useState<OrdisDragInertia>(ZERO_ORDIS_DRAG_INERTIA);
  const [flightVelocity, setFlightVelocity] = useState<{ vx: number; vy: number } | null>(null);
  const [diveTiltOverride, setDiveTiltOverride] = useState<number | null>(null);
  const [turnXOverride, setTurnXOverride] = useState<number | null>(null);
  const [emotionState, setEmotionState] = useState<OrdisEmotionState>(() =>
    defaultOrdisEmotionState(),
  );
  const [isPerchedOnWindow, setIsPerchedOnWindow] = useState(false);

  const [activeConfigStore, setActiveConfigStore] = useState<AssistantConfigStoreV2>(
    readStoredConfigStore,
  );
  const activeAssistantConfigForEnv = useMemo(
    () => getActiveAssistantProfile(activeConfigStore),
    [activeConfigStore],
  );
  const activeAssistantConfigRef = useRef(activeAssistantConfigForEnv);
  activeAssistantConfigRef.current = activeAssistantConfigForEnv;
  const [hasSavedAssistantKey, setHasSavedAssistantKey] = useState(false);
  const hasSavedAssistantKeyRef = useRef(hasSavedAssistantKey);
  hasSavedAssistantKeyRef.current = hasSavedAssistantKey;
  const [assistantKeyCheckLoaded, setAssistantKeyCheckLoaded] = useState(false);
  const assistantKeyCheckLoadedRef = useRef(assistantKeyCheckLoaded);
  assistantKeyCheckLoadedRef.current = assistantKeyCheckLoaded;

  const { prefs: envPrefs } = useDesktopEnvironmentPrefs(
    activeAssistantConfigForEnv.agenticVisionConsent,
  );
  const envPrefsRef = useRef(envPrefs);
  envPrefsRef.current = envPrefs;
  const envSnapshotRef = useRef<DesktopEnvironmentSnapshot | null>(null);

  const [quickAskOpen, setQuickAskOpen] = useState(false);
  const quickAskOpenRef = useRef(quickAskOpen);
  quickAskOpenRef.current = quickAskOpen;
  const [quickAskText, setQuickAskText] = useState('');
  const quickAskTextRef = useRef(quickAskText);
  quickAskTextRef.current = quickAskText;
  const [quickAskDiscardConfirm, setQuickAskDiscardConfirm] = useState(false);
  const [pendingImages, setPendingImages] = useState<AssistantImageAttachment[]>([]);
  const pendingImagesRef = useRef<AssistantImageAttachment[]>(pendingImages);
  pendingImagesRef.current = pendingImages;
  const [replyingToBubble, setReplyingToBubble] = useState<ReplyingToBubbleState | null>(null);
  const [quickSnipSource, setQuickSnipSource] = useState<AssistantImageAttachment | null>(null);
  const [quickSessionsOpen, setQuickSessionsOpen] = useState(false);
  const [isDragOverImage, setIsDragOverImage] = useState(false);

  const enRef = useRef(en);
  enRef.current = en;
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const drawerOpenRef = useRef(drawerOpen);
  drawerOpenRef.current = drawerOpen;
  const ordisAppearanceRef = useRef(ordisAppearance);
  ordisAppearanceRef.current = ordisAppearance;
  const reactionPrefsRef = useRef(reactionPrefs);
  reactionPrefsRef.current = reactionPrefs;
  const idlePrefsRef = useRef(idlePrefs);
  idlePrefsRef.current = idlePrefs;
  const foundryPrefsRef = useRef(foundryPrefs);
  foundryPrefsRef.current = foundryPrefs;
  const worldStatusRef = useRef(worldStatus);
  worldStatusRef.current = worldStatus;
  const todoSummaryRef = useRef(todoSummary);
  todoSummaryRef.current = todoSummary;
  const aiQuipPackRef = useRef(aiQuipPack);
  aiQuipPackRef.current = aiQuipPack;
  const collectionRef = useRef(collection);
  collectionRef.current = collection;
  const priceSnapshotRef = useRef(priceState.snapshot);
  priceSnapshotRef.current = priceState.snapshot;
  const voicePrefsRef = useRef(voicePrefs);
  voicePrefsRef.current = voicePrefs;

  const posRef = useRef<OrdisPosition>({ x: 0, y: 0 });
  const desktopFrameRef = useRef<OrdisFloatWindowFrame | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);
  const quickAskInputRef = useRef<HTMLTextAreaElement>(null);
  const quickAskOpenedAtRef = useRef(0);
  const pendingQuickAskFocusRef = useRef(false);
  const lastHitRegionSigRef = useRef('');
  const syncDesktopHitRegionsRef = useRef<((force?: boolean) => void) | null>(null);
  const hoverChipEnterTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const todoPeekEnterTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const todoPeekLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dragSessionRef = useRef<DragSessionState | null>(null);
  const perchedWindowRef = useRef<PerchedWindowState | null>(null);
  const perchedWalkRef = useRef<PerchedWalkState>({
    targetOffsetX: null,
    nextPauseUntilMs: 0,
    winWidth: 0,
    winX: 0,
    winY: 0,
  });
  const edgeRoamRafRef = useRef(0);
  const flingRafRef = useRef(0);
  const onCancelFlingCommitRef = useRef<(() => void) | null>(null);
  const autonomousMovingRef = useRef(false);
  const lastInteractionAtRef = useRef<number>(Date.now());
  const lastRoamOrShowAtRef = useRef<number>(Date.now());
  const behaviorSeedRef = useRef(0);
  const liveUiSelectionRef = useRef<LiveUiSelectionContext | null>(getLiveUiSelection());
  const lastAfkReturnedRef = useRef<{ minutes: number; atMs: number } | null>(null);
  const animateDesktopPetGlideRef = useRef<
    (targetX: number, targetY: number, durationMs?: number) => void
  >(() => {});

  useEffect(() => {
    setOrdisAudioProfile(getCompanionBehaviorProfile(ordisAppearance).audioProfile);
  }, [ordisAppearance]);

  useEffect(() => {
    let alive = true;
    void isTodoHudOpen()
      .then(v => {
        if (alive) setHudOpen(v);
      })
      .catch(() => {});
    const unsub = subscribeTodoHudState(isOpen => {
      if (alive) setHudOpen(isOpen);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  const closeTodoPeekNow = useCallback(() => {
    clearTimeout(todoPeekEnterTimerRef.current);
    clearTimeout(todoPeekLeaveTimerRef.current);
    setTodoPeekOpen(false);
  }, []);

  const scheduleTodoPeekOpen = useCallback((immediate = false) => {
    clearTimeout(todoPeekLeaveTimerRef.current);
    clearTimeout(todoPeekEnterTimerRef.current);
    if (immediate) {
      setTodoPeekOpen(true);
      return;
    }
    todoPeekEnterTimerRef.current = setTimeout(() => {
      setTodoPeekOpen(true);
    }, 120);
  }, []);

  const scheduleTodoPeekClose = useCallback(() => {
    clearTimeout(todoPeekEnterTimerRef.current);
    clearTimeout(todoPeekLeaveTimerRef.current);
    todoPeekLeaveTimerRef.current = setTimeout(() => {
      setTodoPeekOpen(false);
    }, 350);
  }, []);

  useEffect(() => {
    return () => {
      clearTimeout(todoPeekEnterTimerRef.current);
      clearTimeout(todoPeekLeaveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (dragging || quickAskOpen || menuPos !== null || blockedByDrawer || hidden) {
      closeTodoPeekNow();
    }
  }, [dragging, quickAskOpen, menuPos, blockedByDrawer, hidden, closeTodoPeekNow]);

  useEscapeHandler(todoPeekOpen, () => {
    closeTodoPeekNow();
    return true;
  });

  useEscapeHandler(menuPos !== null, () => {
    setMenuPos(null);
    return true;
  });

  useEffect(() => {
    if (menuPos === null) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setMenuPos(null);
    };
    const onBlur = () => setMenuPos(null);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [menuPos]);

  const effectiveDockedEdge = isDesktopMode
    ? (desktopPos?.dockedEdge ?? stored.dockedEdge)
    : stored.dockedEdge;
  const isDocked = !dragging && effectiveDockedEdge !== 'none';

  const restingPosPreview = useMemo(
    () =>
      ratiosToOrdisPosition(
        stored,
        viewport.width,
        viewport.height,
        petSize,
        VIEWPORT_MARGIN,
        TOP_OFFSET,
      ),
    [stored, viewport.width, viewport.height, petSize],
  );
  const activePosPreview = dragPos ?? restingPosPreview;

  const desktopIsOnRightHalf = useMemo(() => {
    if (!isDesktopMode) return undefined;
    const anchor = desktopPos ?? defaultDesktopPetPosition(desktopMonitors, petSize);
    const { petX, monitor } = clampDesktopPetPosition(
      anchor.petX,
      anchor.petY,
      desktopMonitors,
      petSize,
    );
    const scale = monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
    const petPhys = Math.round(petSize * scale);
    return petX + petPhys / 2 >= monitor.x + monitor.width / 2;
  }, [isDesktopMode, desktopPos, desktopMonitors, petSize]);

  // Seam 3: Autonomous Director, Foundry watcher, Puppet Director, Economy reactions
  const director = useOrdisAutonomousDirector({
    isDesktopMode,
    en,
    enRef,
    hidden,
    hiddenRef,
    reduced,
    reducedRef,
    blockedByDrawer,
    drawerOpenRef,
    assistantBusy,
    lastAssistantCompletedAt,
    accountScope,
    ordisAppearance,
    ordisAppearanceRef,
    idlePrefs,
    idlePrefsRef,
    reactionPrefsRef,
    aiQuipPackRef,
    foundryPrefsRef,
    envPrefs,
    envPrefsRef,
    envSnapshotRef,
    voicePrefsRef,
    worldStatusRef,
    collection,
    collectionRef,
    todoSummary,
    todoSummaryRef,
    priceSnapshot: priceState.snapshot,
    priceSnapshotRef,
    activeAssistantConfigRef,
    hasSavedAssistantKeyRef,
    assistantKeyCheckLoadedRef,
    dragging,
    isDocked,
    isPerchedOnWindow,
    setIsPerchedOnWindow,
    menuPos,
    quickAskOpen,
    quickAskOpenRef,
    pendingImagesRef,
    setPendingImages,
    activePosX: activePosPreview.x,
    viewportWidth: viewport.width,
    viewportRef,
    posRef,
    petSizeRef,
    storedRef,
    setStored,
    desktopMonitorsRef,
    desktopPosRef,
    setDesktopPos,
    desktopFrameRef,
    desktopFrameIsOnRightHalf: desktopIsOnRightHalf,
    setFacing,
    setDragInertia,
    setFlightVelocity,
    setDiveTiltOverride,
    setTurnXOverride,
    emotionState,
    setEmotionState,
    perchedWindowRef,
    perchedWalkRef,
    dragSessionRef,
    edgeRoamRafRef,
    flingRafRef,
    onCancelFlingCommitRef,
    autonomousMovingRef,
    lastInteractionAtRef,
    lastRoamOrShowAtRef,
    behaviorSeedRef,
    liveUiSelectionRef,
    lastAfkReturnedRef,
    animateDesktopPetGlideRef,
  });

  // Seam 2: Inline Quick Ask state, streaming orchestration, handoff, voice & image handlers
  const quickChat = useOrdisQuickChat({
    isDesktopMode,
    en,
    hidden,
    dragging,
    ordisAppearance,
    accountScope,
    activePage,
    collection,
    worldStatus,
    todoSummary,
    priceSnapshotRef,
    voicePrefs,
    voicePrefsRef,
    voiceSpeaking,
    envPrefsRef,
    envSnapshotRef,
    perchedWindowRef,
    liveUiSelectionRef,
    lastAfkReturnedRef,
    activeConfigStore,
    setActiveConfigStore,
    hasSavedAssistantKey,
    setHasSavedAssistantKey,
    assistantKeyCheckLoaded,
    setAssistantKeyCheckLoaded,
    quickAskOpen,
    setQuickAskOpen,
    quickAskOpenRef,
    quickAskText,
    setQuickAskText,
    quickAskTextRef,
    quickAskDiscardConfirm,
    setQuickAskDiscardConfirm,
    pendingImages,
    setPendingImages,
    pendingImagesRef,
    replyingToBubble,
    setReplyingToBubble,
    quickSnipSource,
    setQuickSnipSource,
    quickSessionsOpen,
    setQuickSessionsOpen,
    isDragOverImage,
    setIsDragOverImage,
    setMenuPos,
    setEmotionState,
    bubbleRef: director.bubbleRef,
    reactionRef: director.reactionRef,
    lastReactionSnapshotRef: director.lastReactionSnapshotRef,
    quickAskInputRef,
    quickAskOpenedAtRef,
    pendingQuickAskFocusRef,
    wakeIfDozing: director.wakeIfDozing,
    dismissBubble: director.dismissBubble,
    clearBubble: director.clearBubble,
    clearFoundryQueue: director.clearFoundryQueue,
    flashHappy: director.flashHappy,
    getRecentAmbientEvents: director.getRecentAmbientEvents,
    onNavigate,
    onOpenAssistant,
  });

  // Seam 1A: Float window bounds, flushSync commit, hit-regions & geometry sync
  const floatSync = useOrdisFloatSync({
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
    showTodoPeek: todoPeekOpen && peekSelection.items.length > 0,
    onCloseTodoPeek: closeTodoPeekNow,
    blockedByDrawer,
    menuPos,
    setMenuPos,
    quickAskOpen,
    quickAskOpenRef,
    hasChatHistory: quickChat.hasChatHistory,
    quickAskDiscardConfirm,
    pendingImagesCount: pendingImages.length,
    replyingToBubble,
    aiDisabledNoKey: quickChat.aiDisabledNoKey,
    hasRegionSnip: quickSnipSource !== null,
    quickSnipOpen: quickSnipSource !== null,
    isDragOverImage,
    quickSessionsOpen,
    hasBubble: director.bubble !== null,
    activeAlert: director.activeAlert,
    reactionVisible: director.reactionVisible,
    hasReaction: director.hasReaction,
    effectiveDockedEdge,
    patrolOffset: director.patrolOffset,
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
  });

  // Seam 1B: Pointer drag/fling kinematics, perch walk & gaze polling
  const pointerPhysics = useOrdisPointerPhysics({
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
    activePos: floatSync.activePos,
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
    behaviorFacingRef: director.behaviorFacingRef,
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
    onCancelFlingCommitRef,
    autonomousMovingRef,
    lastInteractionAtRef,
    behaviorSeedRef,
    hoverChipEnterTimerRef,
    hoverLeaveTimerRef,
    lastHitRegionSigRef,
    syncDesktopHitRegionsRef,
    cancelAutonomousMove: director.cancelAutonomousMove,
    wakeIfDozing: director.wakeIfDozing,
    stopBehavior: director.stopBehavior,
    startBehavior: director.startBehavior,
    clearBubble: director.clearBubble,
    dismissReaction: director.dismissReaction,
    showBubble: director.showBubble,
    triggerPokeGlitch: director.triggerPokeGlitch,
    openQuickAsk: quickChat.openQuickAsk,
    requestCloseQuickAsk: quickChat.requestCloseQuickAsk,
    pushAmbientEvent: director.pushAmbientEvent,
    flashGlitch: director.flashGlitch,
    flashHappy: director.flashHappy,
    flashSmug: director.flashSmug,
  });
  animateDesktopPetGlideRef.current = pointerPhysics.animateDesktopPetGlide;

  const openContextMenuAt = (clientX: number, clientY: number) => {
    setQuickAskDiscardConfirm(false);
    setQuickAskOpen(false);
    if (isDesktopMode) {
      setMenuPos({ x: 8, y: 8 });
      return;
    }
    const x = Math.max(
      10,
      Math.min(clientX, Math.max(10, viewport.width - MENU_ESTIMATED_W - 10)),
    );
    const y = Math.max(
      TOP_OFFSET,
      Math.min(clientY, Math.max(TOP_OFFSET, viewport.height - MENU_ESTIMATED_H - 10)),
    );
    setMenuPos({ x, y });
  };

  const handleContextMenu = (e: ReactMouseEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    openContextMenuAt(e.clientX, e.clientY);
  };

  const nextCompanionAppearance = cycleNextCompanionAppearance(ordisAppearance);
  const nextCompanionSpec = getCompanionPetSpec(nextCompanionAppearance);

  const handleToggleAppearance = () => {
    setOrdisAppearance(nextCompanionAppearance);
    setMenuPos(null);
  };

  const handleHideOrdis = () => {
    setMenuPos(null);
    setQuickAskOpen(false);
    director.clearBubble();
    quickChat.clearDesktopChat();
    stopOrdisSpeech();
    quickChat.clearSpeakingMsg();
    clearTimeout(hoverChipEnterTimerRef.current);
    clearTimeout(hoverLeaveTimerRef.current);
    setHovered(false);
    setHoverChipArmed(false);
    const next: OrdisStoredState = {
      ...readStoredOrdisState(),
      appearance: ordisAppearanceRef.current,
      hidden: true,
    };
    setStored(next);
    writeStoredOrdisState(next);
    floatSync.broadcastCompanionStateSync(next);
    onHiddenChange(true);
  };

  const handlePeekQuickAction = useCallback(
    (entry: EvaluatedTodo) => {
      if (entry.todo.target > 1) {
        todosState.stepTodo(entry.todo.id, 1);
      } else {
        todosState.toggleTodo(entry.todo.id, true);
      }
    },
    [todosState],
  );

  const handleToggleHud = async () => {
    setMenuPos(null);
    if (!native) {
      onOpenAssistant('todo');
      return;
    }
    try {
      const nextOpen = await toggleTodoHud();
      setHudOpen(nextOpen);
    } catch {
      // Ignore native toggle errors.
    }
  };

  const chatBusy = quickChat.chatMessages.some(
    m => m.status === 'thinking' || m.status === 'streaming',
  );
  const activeStreamingMsg = [...quickChat.chatMessages]
    .reverse()
    .find(m => m.status === 'streaming' && m.content.trim().length > 0);
  const activeThinkingMsg = [...quickChat.chatMessages]
    .reverse()
    .find(
      m => m.status === 'thinking' || (m.status === 'streaming' && m.content.trim().length === 0),
    );
  const chatStreaming = Boolean(activeStreamingMsg);
  const localChatPhase: AssistantActivityPhase = chatStreaming
    ? 'streaming'
    : activeThinkingMsg?.toolLabel
      ? 'tooling'
      : chatBusy
        ? 'thinking'
        : 'idle';
  const externalAssistantPhase: AssistantActivityPhase =
    assistantPhase ?? (assistantBusy ? 'thinking' : 'idle');
  const effectiveAssistantPhase: AssistantActivityPhase =
    localChatPhase !== 'idle' ? localChatPhase : externalAssistantPhase;
  const effectiveAssistantBusy = effectiveAssistantPhase !== 'idle';
  const liveStreamingMood: OrdisDirectorMood | null =
    localChatPhase === 'streaming' && activeStreamingMsg?.content
      ? inferStreamingOrdisMood(activeStreamingMsg.content)
      : externalAssistantPhase === 'streaming'
        ? (assistantMood ?? null)
        : null;

  useEffect(() => {
    if (
      (effectiveAssistantPhase !== 'idle' || voiceSpeaking) &&
      director.behaviorRef.current === 'doze'
    ) {
      director.wakeIfDozing();
    }
  }, [effectiveAssistantPhase, voiceSpeaking, director.behaviorRef, director.wakeIfDozing]);

  const [bubbleTalking, setBubbleTalking] = useState(false);
  const activeBubbleId = director.bubble?.id ?? null;
  const activeBubbleTextLen =
    (director.bubble?.quip.text.length ?? 0) +
    (director.bubble?.quip.glitchText?.length ?? 0) +
    (director.bubble?.quip.afterGlitchText?.length ?? 0);
  const activeBubbleDurationMs = director.bubble?.durationMs ?? 0;

  useEffect(() => {
    if (reduced || hidden || activeBubbleId === null) {
      setBubbleTalking(false);
      return;
    }
    setBubbleTalking(true);
    const speakWindowMs = Math.max(
      2200,
      Math.min(5600, activeBubbleDurationMs || 4200, 1100 + activeBubbleTextLen * 75),
    );
    const timer = window.setTimeout(() => {
      setBubbleTalking(false);
    }, speakWindowMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [reduced, hidden, activeBubbleId, activeBubbleTextLen, activeBubbleDurationMs]);

  if (hidden || typeof document === 'undefined') {
    return null;
  }

  const hasRelicAdvice = director.bubble?.kind === 'relic';
  const emotionAvatarMood = mapEmotionMoodToAvatarMood(emotionState.mood);
  const resolvedBaseMood = resolveOrdisMood({
    assistantBusy: effectiveAssistantPhase === 'thinking' || effectiveAssistantPhase === 'tooling',
    glitchActive: director.glitchActive,
    comfortActive: director.comfortActive,
    smugActive: director.smugActive,
    happyActive: director.happyActive,
    hovered,
    dragging,
    docked: isDocked && !director.hasReaction && !quickAskOpen,
    triggeredNowCount: todoSummary.triggeredNowCount,
    readyNowCount: todoSummary.readyNowCount,
    autonomousMood: director.autonomousMood,
  });
  const baseWithEmotion =
    resolvedBaseMood === 'idle' && emotionAvatarMood !== 'idle'
      ? emotionAvatarMood
      : resolvedBaseMood;
  const avatarPresentation = resolveAssistantAvatarPresentation({
    phase: effectiveAssistantPhase,
    directorMood: director.directorMoodOverride,
    inferredMood: liveStreamingMood,
    baseMood: baseWithEmotion,
    directorBehavior: director.behavior,
    voiceSpeaking,
    reduced,
  });
  const mood = hasRelicAdvice ? 'ready' : avatarPresentation.mood;
  const effectiveBehavior = avatarPresentation.behavior;

  const effectiveLook =
    director.directorLookYOverride !== null
      ? {
          ...pointerPhysics.look,
          dy: Math.round(director.directorLookYOverride * 4.2 * 100) / 100,
        }
      : pointerPhysics.look;

  const isTalking = avatarPresentation.talking || (!reduced && bubbleTalking);
  const { renderedDesktopFrame, activePos, hoverChipVisible, todoPeekVisible } = floatSync;

  const isOnRightHalf = renderedDesktopFrame
    ? renderedDesktopFrame.isOnRightHalf
    : activePos.x + petSizeRef.current / 2 >= viewport.width / 2;
  const bubbleBelow = renderedDesktopFrame ? renderedDesktopFrame.bubbleBelow : activePos.y < 168;

  const statusText =
    effectiveAssistantPhase === 'streaming'
      ? L('Ordis 正在回复…', 'Ordis replying…')
      : effectiveAssistantPhase === 'tooling'
        ? L('Ordis 检索数据中…', 'Ordis scanning…')
        : effectiveAssistantBusy
          ? L('Ordis 思考中…', 'Ordis thinking…')
          : todoSummary.triggeredNowCount > 0
            ? L(
                `${todoSummary.triggeredNowCount} 项当前可做 · Ordis`,
                `${todoSummary.triggeredNowCount} live now · Ordis`,
              )
            : todoSummary.readyNowCount > 0
              ? L(
                  `${todoSummary.readyNowCount} 项待办就绪 · Ordis`,
                  `${todoSummary.readyNowCount} ready · Ordis`,
                )
              : quickChat.quickAskShortcut === 'double_shift'
                ? L('Ordis · 点击或双击 Shift 提问', 'Ordis · Click or 2×Shift')
                : quickChat.quickAskShortcut === 'alt_space'
                  ? L('Ordis · 点击或 Alt+Space 提问', 'Ordis · Click or Alt+Space')
                  : quickChat.quickAskShortcut === 'ctrl_shift_space'
                    ? L('Ordis · 点击或 Ctrl+Shift+Space', 'Ordis · Click or Ctrl+Shift+Space')
                    : L('Ordis · 点击快速提问', 'Ordis · Click to ask');

  const rootStyle: CSSProperties = {
    ...(renderedDesktopFrame
      ? {
          transform: `translate3d(${renderedDesktopFrame.petLocalX}px, ${renderedDesktopFrame.petLocalY}px, 0)`,
        }
      : { transform: `translate3d(${activePos.x}px, ${activePos.y}px, 0)` }),
    ['--ordis-pet-size' as string]: `${petSize}px`,
    ['--ordis-pet-scale' as string]: String(Number((petSize / 68).toFixed(3))),
  };
  const resolvedMenuPos = renderedDesktopFrame ? renderedDesktopFrame.menuLocalPos : menuPos;

  const patrolSlideStyle: CSSProperties =
    !reduced && (director.patrolOffset.dx !== 0 || director.patrolOffset.dy !== 0)
      ? {
          transform: `translate3d(${director.patrolOffset.dx}px, ${director.patrolOffset.dy}px, 0)`,
        }
      : {};

  const rootClassName = [
    'ordisPetRoot',
    `is-pet-${ordisAppearance}`,
    dragging ? 'is-dragging' : '',
    hovered ? 'is-hovered' : '',
    blockedByDrawer ? 'is-drawer-open' : '',
    menuPos !== null ? 'is-menu-open' : '',
    quickAskOpen ? 'is-quick-ask-open' : '',
    director.bubble !== null ? 'has-bubble' : '',
    director.hasReaction ? 'has-reaction' : '',
    !reduced && director.behavior !== 'none' ? `is-behavior-${director.behavior}` : '',
    reduced ? 'is-reduced' : '',
    !dragging && effectiveDockedEdge === 'left' ? 'is-docked-left' : '',
    !dragging && effectiveDockedEdge === 'right' ? 'is-docked-right' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const statusDotClass =
    mood === 'glitch'
      ? 'is-glitch'
      : mood === 'thinking'
        ? 'is-thinking'
        : todoSummary.triggeredNowCount > 0
          ? 'is-ready'
          : '';

  const beatSyncActive =
    envPrefs.mediaAndBeatSync &&
    !reduced &&
    !dragging &&
    (director.mediaPlayingState || director.beatAudioPeak > 0.08);
  const beatAmpScale = beatSyncActive
    ? Number((0.45 + Math.min(1, Math.max(0.12, director.beatAudioPeak)) * 1.15).toFixed(2))
    : 0;
  const beatSyncStyle: CSSProperties | undefined = beatSyncActive
    ? ({ ['--ordis-beat-amp' as string]: String(beatAmpScale) } as CSSProperties)
    : undefined;

  return createPortal(
    <>
      <div
        className={rootClassName}
        style={rootStyle}
        onMouseEnter={pointerPhysics.handleMouseEnter}
        onMouseLeave={pointerPhysics.handleMouseLeave}
        onDragEnter={quickChat.handleImageDragEnter}
        onDragOver={quickChat.handleImageDragOver}
        onDragLeave={quickChat.handleImageDragLeave}
        onDrop={quickChat.handleImageDrop}
      >
        <div className="ordisDockHitBridge" aria-hidden="true" />

        <OrdisBubbleOverlay
          en={en}
          reduced={reduced}
          isDesktopMode={isDesktopMode}
          ordisAppearance={ordisAppearance}
          isOnRightHalf={isOnRightHalf}
          bubbleBelow={bubbleBelow}
          dragging={dragging}
          quickAskOpen={quickAskOpen}
          reaction={director.reaction}
          reactionVisible={director.reactionVisible}
          hasReaction={director.hasReaction}
          onDismissReaction={director.dismissReaction}
          onReactionPauseChange={director.setReactionPaused}
          activeAlert={director.activeAlert}
          hasActiveAlert={director.hasActiveAlert}
          alertQueueLength={director.alertQueue.length}
          onAlertPauseChange={director.setAlertPaused}
          onOpenAlertTarget={director.handleOpenAlertTarget}
          onDismissCurrentAlert={director.dismissCurrentAlert}
          bubble={director.bubble}
          bubbleCopied={director.bubbleCopied}
          onBubbleCopied={() => director.setBubbleCopied(true)}
          onBubblePauseChange={director.setBubblePaused}
          onDismissBubble={director.dismissBubble}
          onOpenQuickAsk={quickChat.openQuickAsk}
          onOpenAssistant={onOpenAssistant}
        />

        <AnimatePresence>
          {todoPeekVisible && peekSelection.items.length > 0 && (
            <OrdisTodoPeekCard
              en={en}
              reduced={reduced}
              isOnRightHalf={isOnRightHalf}
              openBelow={bubbleBelow}
              nowMs={todosState.nowMs}
              selection={peekSelection}
              onMouseEnter={() => {
                clearTimeout(hoverLeaveTimerRef.current);
                scheduleTodoPeekOpen(true);
              }}
              onMouseLeave={scheduleTodoPeekClose}
              onQuickAction={handlePeekQuickAction}
              onOpenHud={() => {
                closeTodoPeekNow();
                void handleToggleHud();
              }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {hoverChipVisible && (
            <m.div
              key="ordis-hover-dock"
              className={'ordisHoverDock ' + (isOnRightHalf ? 'is-left' : 'is-right')}
              initial={
                reduced
                  ? { opacity: 0 }
                  : { opacity: 0, x: isOnRightHalf ? 6 : -6, scale: 0.96 }
              }
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={
                reduced
                  ? { opacity: 0 }
                  : { opacity: 0, x: isOnRightHalf ? 4 : -4, scale: 0.98 }
              }
              transition={
                reduced
                  ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
                  : { duration: 0.16, ease: MOTION_EASE.outExpo }
              }
            >
              <span className="ordisHoverStatusText">
                <i className={`ordisStatusDot ${statusDotClass}`} aria-hidden="true" />
                <span>{statusText}</span>
              </span>
              <span className="ordisQuickBtns">
                <button
                  type="button"
                  className="ordisMiniBtn"
                  title={L('目标清单', 'Todo List')}
                  aria-label={L('打开目标清单', 'Open Todo List')}
                  onClick={e => {
                    e.stopPropagation();
                    onOpenAssistant('todo');
                  }}
                >
                  <img
                    src="/reference/ui/ordering.png"
                    alt=""
                    className="ordisUiIcon is-sm"
                    aria-hidden="true"
                  />
                </button>
                <button
                  type="button"
                  className={'ordisMiniBtn' + (hudOpen ? ' is-active' : '')}
                  title={L('置顶 Todo 浮窗 (Alt+Shift+T)', 'Toggle Pinned Todo HUD (Alt+Shift+T)')}
                  aria-label={L('切换置顶 Todo 浮窗', 'Toggle Pinned Todo HUD')}
                  aria-pressed={hudOpen}
                  onClick={e => {
                    e.stopPropagation();
                    void handleToggleHud();
                  }}
                >
                  <img
                    src="/reference/ui/expand.png"
                    alt=""
                    className="ordisUiIcon is-sm"
                    aria-hidden="true"
                  />
                </button>
              </span>
            </m.div>
          )}
        </AnimatePresence>

        <div className="ordisDockSlide">
          <div className="ordisPatrolSlide" style={patrolSlideStyle}>
            <div
              className={'ordisFloatBody' + (beatSyncActive ? ' is-beat-sync' : '')}
              style={beatSyncStyle}
            >
              {isDragOverImage && <div className="ordisDragDropRing" aria-hidden="true" />}
              <OrdisReactionFx
                reaction={director.reactionVisible ? director.reaction : null}
                en={en}
                reduced={reduced}
              />
              <OrdisTelemetryFx
                mode={!dragging ? (director.telemetryFx?.mode ?? null) : null}
                accent={director.telemetryFx?.accent}
                reduced={reduced}
                nonce={director.telemetryFx?.nonce}
              />
              {quickChat.voiceCaptureState !== 'idle' && (
                <div
                  className={`ordisListeningRing${quickChat.voiceCaptureState === 'transcribing' ? ' is-transcribing' : ''}`}
                  role="status"
                  aria-live="polite"
                  aria-label={
                    quickChat.voiceCaptureState === 'transcribing'
                      ? L('正在转写语音', 'Transcribing voice')
                      : L('正在聆听语音指令', 'Listening for voice command')
                  }
                  style={{
                    position: 'absolute',
                    inset: -5,
                    borderRadius: '999px',
                    pointerEvents: 'none',
                    border: `2px solid ${quickChat.voiceCaptureState === 'transcribing' ? 'rgba(250, 204, 21, 0.85)' : 'rgba(56, 189, 248, 0.92)'}`,
                    boxShadow:
                      quickChat.voiceCaptureState === 'transcribing'
                        ? '0 0 14px rgba(250, 204, 21, 0.45)'
                        : '0 0 16px rgba(56, 189, 248, 0.55)',
                    zIndex: 6,
                  }}
                />
              )}
              <button
                ref={triggerBtnRef}
                type="button"
                className="ordisTriggerBtn"
                aria-label={L(
                  'Ordis 悬浮助手：点击对话，双击互动，拖动定位，右键更多菜单',
                  'Cephalon Ordis Assistant: click to chat, double-click to poke, drag to move, right-click for menu',
                )}
                onPointerDown={pointerPhysics.handlePointerDown}
                onPointerMove={pointerPhysics.handlePointerMove}
                onPointerUp={e => pointerPhysics.finishDrag(e, false)}
                onPointerCancel={e => pointerPhysics.finishDrag(e, true)}
                onLostPointerCapture={e => pointerPhysics.finishDrag(e, true)}
                onContextMenu={handleContextMenu}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (quickAskOpenRef.current) {
                      quickChat.requestCloseQuickAsk();
                    } else {
                      quickChat.openQuickAsk();
                    }
                  } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                    e.preventDefault();
                    openContextMenuAt(activePos.x, activePos.y);
                  }
                }}
              >
                <VoiceReactiveOrdisAvatar
                  size={Math.round(petSize * 0.96)}
                  mood={mood}
                  appearance={ordisAppearance}
                  reactionKind={director.reaction?.kind ?? null}
                  look={effectiveLook}
                  blinking={director.blinking}
                  reduced={reduced}
                  facing={facing}
                  behavior={effectiveBehavior}
                  dragInertia={dragInertia}
                  flightVelocity={flightVelocity}
                  diveTiltOverride={diveTiltOverride}
                  turnXOverride={turnXOverride}
                  talking={isTalking}
                  propKind={director.propKind}
                  valence={emotionState.valence}
                  energy={emotionState.energy}
                  beatOnset={director.beatOnsetState}
                  onPartInteract={pointerPhysics.handlePartInteract}
                  useRive={true}
                />
              </button>
              {todoSummary.triggeredNowCount > 0 && (
                <button
                  type="button"
                  className={'ordisReadyBadge' + (todoPeekVisible ? ' is-open' : '')}
                  aria-label={L(
                    `${todoSummary.triggeredNowCount} 项窗口已开启，悬浮查看或点击展开目标浮窗`,
                    `${todoSummary.triggeredNowCount} live windows, hover to peek or click for Todo HUD`,
                  )}
                  aria-expanded={todoPeekVisible}
                  onMouseEnter={() => {
                    clearTimeout(hoverLeaveTimerRef.current);
                    scheduleTodoPeekOpen(false);
                  }}
                  onMouseLeave={scheduleTodoPeekClose}
                  onFocus={() => scheduleTodoPeekOpen(true)}
                  onBlur={scheduleTodoPeekClose}
                  onPointerDown={e => e.stopPropagation()}
                  onPointerUp={e => e.stopPropagation()}
                  onClick={e => {
                    e.stopPropagation();
                    closeTodoPeekNow();
                    void handleToggleHud();
                  }}
                >
                  <span className="ordisReadyBadgeGem" aria-hidden="true" />
                  <span>
                    {todoSummary.triggeredNowCount > 99
                      ? '99+'
                      : todoSummary.triggeredNowCount}{' '}
                    {L('项进行中', 'live')}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {quickAskOpen && !dragging && (
          <OrdisQuickAskPanel
            en={en}
            reduced={reduced}
            accountScope={accountScope}
            isOnRightHalf={isOnRightHalf}
            isDragOverImage={isDragOverImage}
            renderedDesktopFrame={renderedDesktopFrame}
            activePos={activePos}
            petSize={petSize}
            viewport={viewport}
            quickAskRef={quickChat.quickAskRef}
            chatThreadRef={quickChat.chatThreadRef}
            quickAskFileInputRef={quickChat.quickAskFileInputRef}
            quickAskInputRef={quickAskInputRef}
            activeSessionId={quickChat.desktopSessionRef.current?.id ?? null}
            chatMessages={quickChat.chatMessages}
            hasChatHistory={quickChat.hasChatHistory}
            chatBusy={chatBusy}
            chatStreaming={chatStreaming}
            quickSessionsOpen={quickSessionsOpen}
            quickRecentSessions={quickChat.quickRecentSessions}
            activeAlert={director.activeAlert}
            aiDisabledNoKey={quickChat.aiDisabledNoKey}
            aiDisabledBanner={quickChat.aiDisabledBanner}
            activeAiModel={quickChat.activeAiModel}
            quickAskDiscardConfirm={quickAskDiscardConfirm}
            voiceErrorText={quickChat.voiceErrorText}
            quickAskNotice={quickChat.quickAskNotice}
            setQuickAskNotice={quickChat.setQuickAskNotice}
            quickQueuedFollowUp={quickChat.quickQueuedFollowUp}
            replyingToBubble={replyingToBubble}
            onDismissReplyContext={() => setReplyingToBubble(null)}
            pendingImages={pendingImages}
            onCropImage={setQuickSnipSource}
            onRemoveImage={imgId =>
              setPendingImages(prev => prev.filter(item => item.id !== imgId))
            }
            quickAskText={quickAskText}
            onChangeQuickAskText={nextText => {
              setQuickAskText(nextText);
              if (quickAskDiscardConfirm) setQuickAskDiscardConfirm(false);
            }}
            capturingQuickScreen={quickChat.capturingQuickScreen}
            envPrefs={envPrefs}
            voicePrefs={voicePrefs}
            voiceCaptureState={quickChat.voiceCaptureState}
            voiceSpeaking={voiceSpeaking}
            speakingMsgId={quickChat.speakingMsgId}
            onImageDragEnter={quickChat.handleImageDragEnter}
            onImageDragOver={quickChat.handleImageDragOver}
            onImageDragLeave={quickChat.handleImageDragLeave}
            onImageDrop={quickChat.handleImageDrop}
            onClearDesktopChat={quickChat.clearDesktopChat}
            onToggleQuickSessions={() => void quickChat.handleToggleQuickSessions()}
            onSelectQuickSession={id => void quickChat.handleSelectQuickSession(id)}
            onExpandFullOrdis={() => void quickChat.handleExpandFullOrdis()}
            onRequestCloseQuickAsk={quickChat.requestCloseQuickAsk}
            onCloseQuickAsk={() => setQuickAskOpen(false)}
            onOpenAlertTarget={director.handleOpenAlertTarget}
            onDismissCurrentAlert={director.dismissCurrentAlert}
            onRetryDesktopMsg={quickChat.handleRetryDesktopMsg}
            onOpenAiSettings={quickChat.handleOpenAiSettings}
            onRunInlineQuickAsk={prompt => void quickChat.runInlineQuickAsk(prompt)}
            onQuickFeedback={quickChat.handleQuickFeedback}
            onToggleSpeakDesktopMsg={quickChat.handleToggleSpeakDesktopMsg}
            onCopyDesktopMsg={quickChat.handleCopyDesktopMsg}
            onRegenerateQuickMsg={quickChat.handleRegenerateQuickMsg}
            onKeepEditingQuickAsk={quickChat.keepEditingQuickAsk}
            onConfirmDiscardQuickAsk={quickChat.confirmDiscardQuickAsk}
            onSteerQuickAsk={quickChat.handleSteerQuickAsk}
            onClearQueuedFollowUp={() => quickChat.updateQuickQueuedFollowUp('')}
            onAttachQuickImages={files => void quickChat.handleAttachQuickImages(files)}
            onCaptureQuickScreen={() => void quickChat.handleCaptureQuickScreen()}
            onToggleQuickVoice={quickChat.handleToggleQuickVoice}
            onSubmitQuickAsk={quickChat.handleSubmitQuickAsk}
            onStopQuickReply={quickChat.stopQuickReplyAndClearSteer}
            onCardOpenWiki={quickChat.handleCardOpenWiki}
            onCardOpenExternal={quickChat.handleCardOpenExternal}
            onCardOpenTrade={target => void quickChat.handleCardOpenTrade(target)}
            onCardNavigate={quickChat.handleCardNavigate}
            onCardFocusTodo={quickChat.handleCardFocusTodo}
            onCardOpenHud={quickChat.handleCardOpenHud}
            onCardAddFavorites={quickChat.handleCardAddFavorites}
            onQuickAskFollowUp={quickChat.handleQuickAskFollowUp}
            onUpdateDesktopCard={quickChat.handleUpdateDesktopCard}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {menuPos && (
          <OrdisContextMenu
            en={en}
            reduced={reduced}
            menuRef={menuRef}
            resolvedMenuPos={resolvedMenuPos}
            mood={mood}
            ordisAppearance={ordisAppearance}
            nextCompanionSpec={nextCompanionSpec}
            quickAskShortcut={quickChat.quickAskShortcut}
            hudOpen={hudOpen}
            petSize={petSize}
            onCloseMenu={() => setMenuPos(null)}
            onOpenQuickAsk={() => quickChat.openQuickAsk()}
            onExpandFullOrdis={() => void quickChat.handleExpandFullOrdis()}
            onOpenAssistant={tab => onOpenAssistant(tab)}
            onToggleHud={() => void handleToggleHud()}
            onSpeakIdleChatter={() => director.speakIdleChatter(undefined, true)}
            performShowcaseAction={director.performShowcaseAction}
            onTriggerPokeGlitch={director.triggerPokeGlitch}
            onSelectPetSize={floatSync.handleSelectPetSize}
            onToggleAppearance={handleToggleAppearance}
            onResetPosition={floatSync.handleResetPosition}
            onHideOrdis={handleHideOrdis}
          />
        )}
      </AnimatePresence>

      {quickSnipSource !== null && (
        <OrdisRegionSnipModal
          open={true}
          sourceImage={quickSnipSource}
          en={en}
          onCancel={() => setQuickSnipSource(null)}
          onConfirmCrop={cropped => {
            const targetId = quickSnipSource?.id;
            setQuickSnipSource(null);
            if (!targetId) return;
            setPendingImages(prev => prev.map(item => (item.id === targetId ? cropped : item)));
          }}
        />
      )}
    </>,
    document.body,
  );
}
