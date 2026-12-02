import {
  ArrowUp,
  ArrowUpRight,
  BellRing,
  CalendarCheck2,
  EyeOff,
  ListChecks,
  MessageSquare,
  PictureInPicture2,
  Radio,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { native } from './api';
import {
  ORDIS_DESKTOP_POS_KEY,
  ORDIS_QUICK_ASK_SHORTCUT_EVENT,
  ORDIS_QUICK_ASK_SHORTCUT_KEY,
  clampDesktopPetPosition,
  computeOrdisFloatWindowFrame,
  defaultDesktopPetPosition,
  parseDesktopPetPosition,
  parseQuickAskShortcut,
  pickMonitorForPoint,
  serializeDesktopPetPosition,
  snapDesktopPetToEdge,
  type OrdisDesktopPosition,
  type OrdisQuickAskShortcut,
  type ScreenMonitorWorkArea,
} from './ordisFloatModel';
import { useEscapeHandler } from './escapeStack';
import { MOTION_DURATIONS, MOTION_EASE } from './motionModel';
import { useMotion } from './MotionProvider';
import OrdisAvatar from './OrdisAvatar';
import { computeOrdisSwoopFrame } from './ordisRiveModel';
import {
  OrdisReactionCapsule,
  OrdisReactionFx,
} from './OrdisReactionFx';
import {
  BEHAVIOR_DURATIONS_MS,
  ORDIS_BEHAVIOR_EVENT,
  ORDIS_STATE_SYNC_EVENT,
  ORDIS_STORAGE_KEY,
  ORDIS_TRIGGERED_EVENT,
  ZERO_ORDIS_DRAG_INERTIA,
  clampOrdisPosition,
  computeOrdisDragInertia,
  computeOrdisEyeLook,
  computePatrolOffset,
  defaultOrdisState,
  parseOrdisState,
  pickNextIdleBehavior,
  pickOrdisQuip,
  positionToOrdisRatios,
  ratiosToOrdisPosition,
  resolveOrdisDockSnap,
  resolveOrdisFacing,
  resolveOrdisMood,
  resolvePokeReaction,
  serializeOrdisState,
  type OrdisBehavior,
  type OrdisDragInertia,
  type OrdisEyeLook,
  type OrdisFacing,
  type OrdisPosition,
  type OrdisQuip,
  type OrdisStoredState,
} from './ordisModel';
import {
  ORDIS_PREVIEW_REACTION_EVENT,
  createPreviewReaction,
  evaluateTradeFinishedReaction,
  extractEconomyBaseline,
  parseGameTradeFinishedEvent,
  reconcileEconomySnapshot,
  type ComboTracker,
  type EconomySnapshotBaseline,
  type OrdisPreviewPreset,
  type OrdisReactionEvent,
  type OrdisReactionQuip,
  type PendingTradeDedupeWindow,
} from './ordisReactionModel';
import {
  ORDIS_TELEMETRY_FX_DURATION_MS,
  OrdisTelemetryFx,
  type OrdisAlertAccent,
  type OrdisTelemetryFxMode,
} from './OrdisTelemetryFx';
import { playOrdisSound } from './ordisAudio';
import {
  ORDIS_IDLE_CHATTER_TRIGGER_EVENT,
  computeEdgeRoamTarget,
  computeVoidPortalTarget,
  createActivityCompletedScanEvent,
  detectTelemetryScanEvent,
  extractTelemetryBaseline,
  formatOrdisWorldNotice,
  pickOrdisIdleChatter,
  pickVoidPortalArrivalQuip,
  resolveIdleChatterDelayMs,
  type OrdisIdleCategory,
  type OrdisTelemetryBaseline,
  type OrdisTelemetryScanEvent,
  type OrdisWorldAlertItem,
} from './ordisIdleChatterModel';
import {
  NATIVE_IDLE_CHATTER_TRIGGER_EVENT,
  useOrdisIdlePrefs,
} from './useOrdisIdlePrefs';
import { noticeForScope, type WorldNotice } from './worldModel';
import { useOrdisAppearance } from './useOrdisAppearance';
import { useWorld } from './WorldProvider';
import {
  broadcastOrdisLiveReaction,
  useOrdisQuipPack,
  useOrdisReactionPrefs,
} from './useOrdisReactionPrefs';
import type { InventorySet } from './inventorySetsModel';
import { craftingNames } from './itemNames';
import { isOverlayItemFavorited, isOverlayRewardVaulted } from './overlayModel';
import { cachedRewardQuote } from './priceService';
import type { Relic } from './relicModel';
import {
  buildIntactChanceMap,
  collectParentBlueprintIds,
  isRelicRewardInFoundry,
  rankRelicRewardChoices,
  type RelicRewardCandidate,
} from './relicRewardAdvisorModel';
import { rewardPrices } from './rewardPrices';
import type { LiveCollection } from './useCollectionSnapshot';
import { useMarketPrices } from './useMarketPrices';
import { isTodoHudOpen, subscribeTodoHudState, toggleTodoHud } from './todoRuntime';
import type { TodoSummaryCounts } from './useTodos';
import './ordisCompanion.css';

const PET_SIZE = 68;
const VIEWPORT_MARGIN = 16;
const TOP_OFFSET = 44;
const DRAG_THRESHOLD_PX = 6;
const DOCK_SNAP_THRESHOLD = 42;
const MENU_ESTIMATED_W = 232;
const MENU_ESTIMATED_H = 340;
const RELIC_ADVICE_DURATION_MS = 14_000;
const MAX_QUIP_HISTORY = 8;
const MAX_IDLE_CHATTER_HISTORY = 18;
const DOZE_IDLE_THRESHOLD_MS = 45_000;
const POKE_ESCALATION_WINDOW_MS = 7_000;
const ZERO_LOOK: OrdisEyeLook = { dx: 0, dy: 0, tiltDeg: 0, engaged: false };
const ZERO_PATROL = { dx: 0, dy: 0 };

const VALID_BEHAVIORS: ReadonlySet<OrdisBehavior> = new Set<OrdisBehavior>([
  'none',
  'look_around',
  'patrol_hop',
  'scan_beam',
  'chatter_bob',
  'doze',
  'startle_wake',
  'spin_joy',
  'void_portal_out',
  'void_portal_in',
  'alert_pulse',
]);

type AdvisorCatalogItem = {
  id: string;
  name: string;
  zh: string;
  vaulted?: boolean | null;
  maxRank?: number | null;
  recipe?: { parts: { itemId: string; quantity: number }[] };
};

type RelicAdvisorStaticData = {
  items: Map<string, AdvisorCatalogItem>;
  sets: InventorySet[];
  slugs: Record<string, string>;
  ducats: Record<string, number | null>;
  intactChances: Record<string, number>;
};

let relicAdvisorStaticPromise: Promise<RelicAdvisorStaticData> | null = null;

function loadRelicAdvisorStaticData(): Promise<RelicAdvisorStaticData> {
  if (!relicAdvisorStaticPromise) {
    relicAdvisorStaticPromise = Promise.all([
      fetch('/catalog.json').then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/inventory-sets.json').then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/relic-catalog.json').then(r => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([catalogJson, setsJson, relicJson]) => {
      const rawItems: AdvisorCatalogItem[] = Array.isArray(catalogJson?.items) ? catalogJson.items : [];
      const items = new Map<string, AdvisorCatalogItem>(rawItems.map(i => [i.id, i]));
      const sets: InventorySet[] = Array.isArray(setsJson?.sets) ? setsJson.sets : [];
      const relics: Relic[] = Array.isArray(relicJson?.items) ? relicJson.items : [];
      const rewards = relics.flatMap(r => r.rewards);
      const slugs = Object.fromEntries(rewards.filter(w => w.marketSlug).map(w => [w.id, w.marketSlug!]));
      const ducats = Object.fromEntries(rewards.map(w => [w.id, w.ducats ?? null]));
      const intactChances = buildIntactChanceMap(relics);
      if (items.size === 0) {
        relicAdvisorStaticPromise = null;
      }
      return { items, sets, slugs, ducats, intactChances };
    });
  }
  return relicAdvisorStaticPromise;
}

type BubbleKind = 'poke' | 'glitch' | 'ready' | 'relic' | 'scan' | OrdisIdleCategory;

type BubbleState = {
  id: number;
  kind: BubbleKind;
  quip: OrdisQuip;
  clickableTodo: boolean;
  actionKind?: 'routine' | 'todo';
  actionLabel?: string;
  heavyGlitch?: boolean;
  durationMs: number;
};

type TriggeredEventDetail = {
  count?: number;
  title?: string;
};

type Props = {
  desktopWindow?: boolean;
  hidden: boolean;
  onHiddenChange: (hidden: boolean) => void;
  drawerOpen: boolean;
  assistantBusy: boolean;
  lastAssistantCompletedAt: number;
  todoSummary: TodoSummaryCounts;
  collection: LiveCollection | null;
  accountScope: string;
  onOpenAssistant: (tab?: 'copilot' | 'todo' | 'routine', prompt?: string, autoSend?: boolean) => void;
};

type OrdisWindowGeometryPayload = {
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  monitors: ScreenMonitorWorkArea[];
};

function readDesktopPetPos(): OrdisDesktopPosition | null {
  try {
    return parseDesktopPetPosition(localStorage.getItem(ORDIS_DESKTOP_POS_KEY));
  } catch {
    return null;
  }
}

function writeDesktopPetPos(pos: OrdisDesktopPosition): void {
  try {
    localStorage.setItem(ORDIS_DESKTOP_POS_KEY, serializeDesktopPetPosition(pos));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function readStoredOrdisState(): OrdisStoredState {
  try {
    return parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY));
  } catch {
    return defaultOrdisState();
  }
}

function writeStoredOrdisState(state: OrdisStoredState): void {
  try {
    localStorage.setItem(ORDIS_STORAGE_KEY, serializeOrdisState(state));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function getViewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  return {
    width: Math.max(320, window.innerWidth),
    height: Math.max(240, window.innerHeight),
  };
}

export default function OrdisCompanion({
  desktopWindow = false,
  hidden,
  onHiddenChange,
  drawerOpen,
  assistantBusy,
  lastAssistantCompletedAt,
  todoSummary,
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
  const { status: worldStatus } = useWorld();
  const { pack: aiQuipPack } = useOrdisQuipPack();
  const priceState = useMarketPrices();

  const [stored, setStored] = useState<OrdisStoredState>(() => ({
    ...readStoredOrdisState(),
    hidden,
  }));
  const [viewport, setViewport] = useState(getViewportSize);
  const [dragPos, setDragPos] = useState<OrdisPosition | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [blinking, setBlinking] = useState(false);
  const [glitchActive, setGlitchActive] = useState(false);
  const [happyActive, setHappyActive] = useState(false);
  const [look, setLook] = useState<OrdisEyeLook>(ZERO_LOOK);
  const [facing, setFacing] = useState<OrdisFacing>(() => {
    const vp = getViewportSize();
    const initialPos = ratiosToOrdisPosition(
      readStoredOrdisState(),
      vp.width,
      vp.height,
      PET_SIZE,
      VIEWPORT_MARGIN,
      TOP_OFFSET,
    );
    return resolveOrdisFacing({
      centerX: initialPos.x + PET_SIZE / 2,
      viewportW: vp.width,
    });
  });
  const [behavior, setBehavior] = useState<OrdisBehavior>('none');
  const [behaviorFacing, setBehaviorFacing] = useState<OrdisFacing | null>(null);
  const [patrolOffset, setPatrolOffset] = useState(ZERO_PATROL);
  const [spinNonce, setSpinNonce] = useState(0);
  const [dragInertia, setDragInertia] = useState<OrdisDragInertia>(ZERO_ORDIS_DRAG_INERTIA);
  const [flightVelocity, setFlightVelocity] = useState<{ vx: number; vy: number } | null>(null);
  const [diveTiltOverride, setDiveTiltOverride] = useState<number | null>(null);
  const [turnXOverride, setTurnXOverride] = useState<number | null>(null);
  const [bubble, setBubble] = useState<BubbleState | null>(null);
  const [bubblePaused, setBubblePaused] = useState(false);
  const [alertQueue, setAlertQueue] = useState<OrdisWorldAlertItem[]>([]);
  const [alertPaused, setAlertPaused] = useState(false);
  const [telemetryFx, setTelemetryFx] = useState<{
    mode: OrdisTelemetryFxMode;
    accent?: OrdisAlertAccent;
    nonce: number;
  } | null>(null);
  const [reaction, setReaction] = useState<OrdisReactionEvent | null>(null);
  const [reactionPaused, setReactionPaused] = useState(false);
  const [menuPos, setMenuPos] = useState<OrdisPosition | null>(null);
  const [quickAskOpen, setQuickAskOpen] = useState(false);
  const [quickAskText, setQuickAskText] = useState('');
  const [quickAskDiscardConfirm, setQuickAskDiscardConfirm] = useState(false);
  const [quickAskShortcut, setQuickAskShortcut] = useState<OrdisQuickAskShortcut>(() => {
    try {
      return parseQuickAskShortcut(localStorage.getItem(ORDIS_QUICK_ASK_SHORTCUT_KEY));
    } catch {
      return 'double_shift';
    }
  });
  const [hudOpen, setHudOpen] = useState(false);
  const quickAskRef = useRef<HTMLDivElement>(null);
  const quickAskInputRef = useRef<HTMLInputElement>(null);
  const quickAskOpenedAtRef = useRef(0);
  const pendingQuickAskFocusRef = useRef(false);
  const quickAskOpenRef = useRef(quickAskOpen);
  quickAskOpenRef.current = quickAskOpen;
  const quickAskTextRef = useRef(quickAskText);
  quickAskTextRef.current = quickAskText;
  const quickAskDiscardConfirmRef = useRef(quickAskDiscardConfirm);
  quickAskDiscardConfirmRef.current = quickAskDiscardConfirm;
  const isDesktopMode = desktopWindow && native;
  const [desktopMonitors, setDesktopMonitors] = useState<ScreenMonitorWorkArea[]>([]);
  const [desktopPos, setDesktopPos] = useState<OrdisDesktopPosition | null>(() =>
    desktopWindow ? readDesktopPetPos() : null,
  );
  const desktopMonitorsRef = useRef<ScreenMonitorWorkArea[]>(desktopMonitors);
  desktopMonitorsRef.current = desktopMonitors;
  const desktopPosRef = useRef<OrdisDesktopPosition | null>(desktopPos);
  desktopPosRef.current = desktopPos;
  const lastSentBoundsRef = useRef<string>('');
  const dragPollInFlightRef = useRef(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const glitchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const happyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const bubbleRemainingMsRef = useRef(0);
  const bubbleStartedAtRef = useRef(0);
  const alertTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const alertRemainingMsRef = useRef(0);
  const alertStartedAtRef = useRef(0);
  const seenAlertIdsRef = useRef<Set<string>>(new Set());
  const telemetryFxTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const telemetryFxNonceRef = useRef(0);
  const telemetryBaselineRef = useRef<OrdisTelemetryBaseline | null>(null);
  const lastInventoryScanAtRef = useRef(0);
  const edgeRoamRafRef = useRef(0);
  const autonomousMovingRef = useRef(false);
  const voidPortalTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reactionGlitchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dragDecayTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const behaviorTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const reactionRemainingMsRef = useRef(0);
  const reactionStartedAtRef = useRef(0);
  const baselineRef = useRef<EconomySnapshotBaseline | null>(null);
  const pendingDedupeRef = useRef<PendingTradeDedupeWindow | null>(null);
  const comboRef = useRef<ComboTracker | null>(null);
  const recentQuipHistoryRef = useRef<string[]>([]);
  const lastRelicAdviceSigRef = useRef('');
  const reactionPrefsRef = useRef(reactionPrefs);
  reactionPrefsRef.current = reactionPrefs;
  const idlePrefsRef = useRef(idlePrefs);
  idlePrefsRef.current = idlePrefs;
  const worldStatusRef = useRef(worldStatus);
  worldStatusRef.current = worldStatus;
  const todoSummaryRef = useRef(todoSummary);
  todoSummaryRef.current = todoSummary;
  const recentIdleIdsRef = useRef<string[]>([]);
  const idleChatterSeedRef = useRef(0);
  const aiQuipPackRef = useRef(aiQuipPack);
  aiQuipPackRef.current = aiQuipPack;
  const collectionRef = useRef(collection);
  collectionRef.current = collection;
  const priceSnapshotRef = useRef(priceState.snapshot);
  priceSnapshotRef.current = priceState.snapshot;
  const enRef = useRef(en);
  enRef.current = en;
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const behaviorRef = useRef<OrdisBehavior>(behavior);
  behaviorRef.current = behavior;
  const behaviorFacingRef = useRef<OrdisFacing | null>(behaviorFacing);
  behaviorFacingRef.current = behaviorFacing;
  const lastInteractionAtRef = useRef<number>(Date.now());
  const lastIdleBehaviorRef = useRef<OrdisBehavior>('none');
  const behaviorSeedRef = useRef(0);
  const pokeWindowRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const prevTodoCompletedRef = useRef<number>(todoSummary.completedCount);
  const quipSeedRef = useRef(0);
  const prevCompletedRef = useRef(lastAssistantCompletedAt);

  const dragSessionRef = useRef<{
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
  } | null>(null);

  // Sync external hidden prop into persisted state (preserving live appearance).
  useEffect(() => {
    setStored(prev => {
      if (prev.hidden === hidden) return prev;
      const latestAppearance = readStoredOrdisState().appearance;
      const next: OrdisStoredState = { ...prev, appearance: latestAppearance, hidden };
      writeStoredOrdisState(next);
      return next;
    });
  }, [hidden]);

  // Keep local stored snapshot aligned whenever appearance is switched externally.
  useEffect(() => {
    setStored(prev =>
      prev.appearance === ordisAppearance ? prev : { ...prev, appearance: ordisAppearance },
    );
  }, [ordisAppearance]);

  // Sync live state whenever Settings -> Ordis updates floating visibility or resets position.
  useEffect(() => {
    const applyExternal = (next: OrdisStoredState) => {
      setStored(next);
      setMenuPos(null);
      if (next.hidden !== hiddenRef.current) {
        onHiddenChange(next.hidden);
      }
    };
    const onStateSync = (e: Event) => {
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
          applyExternal(parseOrdisState(JSON.stringify(event.payload)));
        })
      : null;
    const offNativeReset = isDesktopMode
      ? listen('ordis-reset-position', () => {
          if (disposed) return;
          void invoke<OrdisWindowGeometryPayload>('ordis_float_geometry')
            .then(geo => {
              if (disposed) return;
              const mons = Array.isArray(geo.monitors) ? geo.monitors : [];
              setDesktopMonitors(mons);
              const def = defaultDesktopPetPosition(mons, PET_SIZE);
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
  }, [onHiddenChange, isDesktopMode]);

  // Load virtual-desktop monitor geometry and close context menu on external desktop click.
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
            const clamped = clampDesktopPetPosition(saved.petX, saved.petY, mons, PET_SIZE);
            setDesktopPos({ petX: clamped.petX, petY: clamped.petY, dockedEdge: saved.dockedEdge });
          } else {
            const def = defaultDesktopPetPosition(mons, PET_SIZE);
            setDesktopPos(def);
            writeDesktopPetPos(def);
          }
        })
        .catch(() => {});
    };
    syncGeometry();
    const onWindowBlur = () => {
      setMenuPos(null);
      setHovered(false);
    };
    window.addEventListener('blur', onWindowBlur);
    return () => {
      alive = false;
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [isDesktopMode]);

  // Keep viewport measurements updated so Ordis re-clamps safely on window resize.
  useEffect(() => {
    const onResize = () => {
      setViewport(getViewportSize());
      setMenuPos(null);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Track Pinned Todo HUD open state.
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

  const restingPos = useMemo(
    () =>
      ratiosToOrdisPosition(
        stored,
        viewport.width,
        viewport.height,
        PET_SIZE,
        VIEWPORT_MARGIN,
        TOP_OFFSET,
      ),
    [stored, viewport.width, viewport.height],
  );

  const activePos = dragPos ?? restingPos;
  const posRef = useRef(activePos);
  posRef.current = activePos;

  const clearBehaviorTimers = useCallback(() => {
    for (const id of behaviorTimersRef.current) {
      clearTimeout(id);
    }
    behaviorTimersRef.current = [];
  }, []);

  const stopBehavior = useCallback(() => {
    clearBehaviorTimers();
    setBehavior('none');
    setBehaviorFacing(null);
    setPatrolOffset(ZERO_PATROL);
  }, [clearBehaviorTimers]);

  const playTelemetryFx = useCallback((mode: OrdisTelemetryFxMode, accent?: OrdisAlertAccent) => {
    if (reducedRef.current || hiddenRef.current) return;
    clearTimeout(telemetryFxTimerRef.current);
    telemetryFxNonceRef.current += 1;
    setTelemetryFx({ mode, accent, nonce: telemetryFxNonceRef.current });
    telemetryFxTimerRef.current = setTimeout(() => {
      setTelemetryFx(null);
    }, ORDIS_TELEMETRY_FX_DURATION_MS[mode] + 40);
  }, []);

  const cancelAutonomousMove = useCallback(() => {
    if (edgeRoamRafRef.current) {
      window.cancelAnimationFrame(edgeRoamRafRef.current);
      edgeRoamRafRef.current = 0;
    }
    for (const id of voidPortalTimersRef.current) {
      clearTimeout(id);
    }
    voidPortalTimersRef.current = [];
    if (autonomousMovingRef.current) {
      setDragInertia(ZERO_ORDIS_DRAG_INERTIA);
      setBehaviorFacing(null);
    }
    setFlightVelocity(null);
    setDiveTiltOverride(null);
    setTurnXOverride(null);
    autonomousMovingRef.current = false;
  }, []);

  const startBehavior = useCallback(
    (next: OrdisBehavior) => {
      if (next === 'none' || reducedRef.current || hiddenRef.current) {
        stopBehavior();
        return;
      }
      clearBehaviorTimers();
      setBehavior(next);

      if (
        next === 'look_around' ||
        next === 'patrol_hop' ||
        next === 'scan_beam' ||
        next === 'chatter_bob'
      ) {
        lastIdleBehaviorRef.current = next;
      }

      if (next === 'doze') {
        setBehaviorFacing(null);
        setPatrolOffset(ZERO_PATROL);
        return;
      }

      const schedule = (fn: () => void, ms: number) => {
        const id = setTimeout(fn, ms);
        behaviorTimersRef.current.push(id);
      };

      if (next === 'spin_joy') {
        setBehaviorFacing(null);
        setPatrolOffset(ZERO_PATROL);
        setSpinNonce(n => n + 1);
        schedule(() => stopBehavior(), BEHAVIOR_DURATIONS_MS.spin_joy);
        return;
      }

      if (next === 'startle_wake') {
        setBehaviorFacing(null);
        setPatrolOffset(ZERO_PATROL);
        schedule(() => stopBehavior(), BEHAVIOR_DURATIONS_MS.startle_wake);
        return;
      }

      if (next === 'look_around') {
        setPatrolOffset(ZERO_PATROL);
        const vpW = viewportRef.current.width;
        const inward: OrdisFacing = posRef.current.x + PET_SIZE / 2 >= vpW / 2 ? 'left' : 'right';
        const opposite: OrdisFacing = inward === 'left' ? 'right' : 'left';
        setBehaviorFacing(opposite);
        schedule(() => setBehaviorFacing(inward), 1100);
        schedule(() => setBehaviorFacing(opposite), 2200);
        schedule(() => stopBehavior(), BEHAVIOR_DURATIONS_MS.look_around);
        return;
      }

      if (next === 'patrol_hop') {
        const patrol = computePatrolOffset(
          posRef.current.x,
          posRef.current.y,
          viewportRef.current.width,
          viewportRef.current.height,
          PET_SIZE,
          VIEWPORT_MARGIN,
          TOP_OFFSET,
          32,
        );
        setBehaviorFacing(patrol.facing);
        setPatrolOffset({ dx: patrol.dx, dy: patrol.dy });
        schedule(() => {
          setBehaviorFacing(patrol.facing === 'left' ? 'right' : 'left');
          setPatrolOffset(ZERO_PATROL);
        }, 2100);
        schedule(() => stopBehavior(), BEHAVIOR_DURATIONS_MS.patrol_hop);
        return;
      }

      // scan_beam & chatter_bob
      setBehaviorFacing(null);
      setPatrolOffset(ZERO_PATROL);
      schedule(() => stopBehavior(), BEHAVIOR_DURATIONS_MS[next]);
    },
    [clearBehaviorTimers, stopBehavior],
  );

  const wakeIfDozing = useCallback(() => {
    lastInteractionAtRef.current = Date.now();
    if (behaviorRef.current === 'doze' && !reducedRef.current) {
      startBehavior('startle_wake');
    }
  }, [startBehavior]);

  // Keep resting inward facing synced whenever Ordis settles, resizes, or changes behavior override.
  useEffect(() => {
    if (dragging) return;
    setFacing(prev =>
      resolveOrdisFacing({
        centerX: activePos.x + PET_SIZE / 2,
        viewportW: viewport.width,
        prevFacing: prev,
        behaviorFacingOverride: reduced ? null : behaviorFacing,
      }),
    );
  }, [activePos.x, viewport.width, dragging, behaviorFacing, reduced]);

  // Clear Tier 2 autonomous behaviors when Reduce Motion, hidden, drag, drawer, or menu activates.
  useEffect(() => {
    if (reduced || hidden || dragging || drawerOpen || menuPos !== null) {
      cancelAutonomousMove();
      stopBehavior();
    }
  }, [reduced, hidden, dragging, drawerOpen, menuPos, cancelAutonomousMove, stopBehavior]);

  // If user disables autonomous movement, immediately cancel any active roaming/portal/patrol while keeping in-place doze.
  useEffect(() => {
    if (!idlePrefs.autonomousMotion) {
      cancelAutonomousMove();
      if (
        behaviorRef.current === 'patrol_hop' ||
        behaviorRef.current === 'void_portal_out' ||
        behaviorRef.current === 'void_portal_in'
      ) {
        stopBehavior();
      }
    }
  }, [idlePrefs.autonomousMotion, cancelAutonomousMove, stopBehavior]);

  // Brief happy celebration whenever Assistant finishes a reply.
  useEffect(() => {
    if (lastAssistantCompletedAt <= 0 || lastAssistantCompletedAt === prevCompletedRef.current) {
      return;
    }
    prevCompletedRef.current = lastAssistantCompletedAt;
    lastInteractionAtRef.current = Date.now();
    setHappyActive(true);
    clearTimeout(happyTimerRef.current);
    happyTimerRef.current = setTimeout(() => setHappyActive(false), 2600);
  }, [lastAssistantCompletedAt]);

  // Celebratory 360° spin_joy when a Todo goal is completed!
  useEffect(() => {
    if (todoSummary.completedCount > prevTodoCompletedRef.current && !hidden && !reduced) {
      lastInteractionAtRef.current = Date.now();
      setHappyActive(true);
      clearTimeout(happyTimerRef.current);
      happyTimerRef.current = setTimeout(() => setHappyActive(false), 1400);
      startBehavior('spin_joy');
    }
    prevTodoCompletedRef.current = todoSummary.completedCount;
  }, [todoSummary.completedCount, hidden, reduced, startBehavior]);

  const dismissBubble = useCallback(() => {
    clearTimeout(bubbleTimerRef.current);
    bubbleRemainingMsRef.current = 0;
    setBubblePaused(false);
    setBubble(null);
  }, []);

  const showBubble = useCallback(
    (
      kind: BubbleKind,
      quip: OrdisQuip,
      durationMs: number,
      clickableTodo = false,
      extras?: {
        actionKind?: 'routine' | 'todo';
        actionLabel?: string;
        heavyGlitch?: boolean;
      },
    ) => {
      clearTimeout(bubbleTimerRef.current);
      bubbleRemainingMsRef.current = durationMs;
      bubbleStartedAtRef.current = Date.now();
      setBubblePaused(false);
      setBubble({
        id: Date.now() + quipSeedRef.current,
        kind,
        quip,
        clickableTodo,
        actionKind: extras?.actionKind,
        actionLabel: extras?.actionLabel,
        heavyGlitch: extras?.heavyGlitch,
        durationMs,
      });
    },
    [],
  );

  // Auto-dismiss comms bubble with clean pause/resume when the user hovers to finish reading.
  useEffect(() => {
    if (!bubble) return;
    if (bubblePaused) {
      clearTimeout(bubbleTimerRef.current);
      const elapsed = Math.max(0, Date.now() - bubbleStartedAtRef.current);
      bubbleRemainingMsRef.current = Math.max(1200, bubbleRemainingMsRef.current - elapsed);
      return;
    }
    bubbleStartedAtRef.current = Date.now();
    const delay = Math.max(500, bubbleRemainingMsRef.current || bubble.durationMs);
    bubbleTimerRef.current = setTimeout(() => {
      dismissBubble();
    }, delay);
    return () => clearTimeout(bubbleTimerRef.current);
  }, [bubble?.id, bubble?.durationMs, bubblePaused, dismissBubble]);

  const speakIdleChatter = useCallback(
    (forceCategory?: OrdisIdleCategory, ignoreEnabled = false) => {
      const prefs = idlePrefsRef.current;
      if (!ignoreEnabled && !prefs.enabled) return;
      idleChatterSeedRef.current += 1;
      const seed =
        idleChatterSeedRef.current + Math.floor(Math.random() * 11);
      const item = pickOrdisIdleChatter({
        prefs: ignoreEnabled && !prefs.enabled ? { ...prefs, enabled: true } : prefs,
        en: enRef.current,
        context: {
          world: worldStatusRef.current,
          collection: collectionRef.current,
          todoSummary: todoSummaryRef.current,
          nowMs: Date.now(),
        },
        recentIds: recentIdleIdsRef.current,
        seed,
        forceCategory,
      });
      if (!item) return;

      recentIdleIdsRef.current = [
        ...recentIdleIdsRef.current.filter(id => id !== item.id),
        item.id,
      ].slice(-MAX_IDLE_CHATTER_HISTORY);

      quipSeedRef.current += 1;
      if (!reducedRef.current) {
        if (item.glitchText) {
          void playOrdisSound('glitch_micro');
          setGlitchActive(true);
          clearTimeout(glitchTimerRef.current);
          glitchTimerRef.current = setTimeout(
            () => setGlitchActive(false),
            item.heavyGlitch ? 520 : 360,
          );
        } else if (behaviorRef.current === 'none' || behaviorRef.current === 'doze') {
          startBehavior('chatter_bob');
        }
      }

      showBubble(
        item.category,
        {
          text: item.text,
          ...(item.glitchText ? { glitchText: item.glitchText } : {}),
          ...(item.afterGlitchText ? { afterGlitchText: item.afterGlitchText } : {}),
        },
        item.durationMs,
        item.actionKind === 'todo',
        {
          actionKind: item.actionKind,
          actionLabel: item.actionLabel,
          heavyGlitch: item.heavyGlitch,
        },
      );
    },
    [showBubble, startBehavior],
  );

  // Trigger a meaningful reactive Synthesis/Cephalon telemetry scan (weekly/daily completion or throttled inventory sync).
  const triggerTelemetryScan = useCallback(
    (scanEvent: OrdisTelemetryScanEvent) => {
      if (hiddenRef.current) return;
      cancelAutonomousMove();
      void playOrdisSound('scan_complete');
      if (!reducedRef.current) {
        playTelemetryFx('scan_complete');
        startBehavior('scan_beam');
        setHappyActive(true);
        clearTimeout(happyTimerRef.current);
        happyTimerRef.current = setTimeout(() => setHappyActive(false), 1850);
      }
      quipSeedRef.current += 1;
      showBubble(
        'scan',
        {
          text: scanEvent.text,
          ...(scanEvent.glitchText ? { glitchText: scanEvent.glitchText } : {}),
          ...(scanEvent.afterGlitchText ? { afterGlitchText: scanEvent.afterGlitchText } : {}),
        },
        scanEvent.durationMs,
        false,
      );
    },
    [cancelAutonomousMove, playTelemetryFx, showBubble, startBehavior],
  );

  // Smoothly swoop along the current monitor's safe edge band (never crosses screen center; immediately interruptible).
  const startEdgeRoam = useCallback(
    (seed: number): boolean => {
      if (reducedRef.current || hiddenRef.current || !idlePrefsRef.current.autonomousMotion) {
        return false;
      }
      cancelAutonomousMove();
      const durationMs = 1600;

      if (isDesktopMode) {
        const mons = desktopMonitorsRef.current;
        const anchor = desktopPosRef.current ?? defaultDesktopPetPosition(mons, PET_SIZE);
        const monitor = pickMonitorForPoint(anchor.petX, anchor.petY, mons);
        const target = computeEdgeRoamTarget({
          petX: anchor.petX,
          petY: anchor.petY,
          monitor,
          petSize: PET_SIZE,
          marginLogical: VIEWPORT_MARGIN,
          topOffsetLogical: TOP_OFFSET,
          seed,
        });
        if (!target) return false;

        autonomousMovingRef.current = true;
        setBehaviorFacing(target.facing);
        const scale = monitor.scaleFactor || 1;
        const startLogical = { x: anchor.petX / scale, y: anchor.petY / scale };
        const targetLogical = { x: target.petX / scale, y: target.petY / scale };
        const dxTotal = targetLogical.x - startLogical.x;
        const dyTotal = targetLogical.y - startLogical.y;
        const monMidX = monitor.x + monitor.width / 2;
        const monMidY = monitor.y + monitor.height / 2;
        const isVerticalGlide = Math.abs(dyTotal) >= Math.abs(dxTotal);
        const arcDirX = isVerticalGlide ? (anchor.petX < monMidX ? 1 : -1) : 0;
        const arcDirY = !isVerticalGlide ? (anchor.petY < monMidY ? 1 : -1) : 0;
        const startMs = performance.now();
        let lastStepMs = 0;

        const step = (now: number) => {
          if (!autonomousMovingRef.current) return;
          const t = Math.min(1, (now - startMs) / durationMs);
          if (t < 1 && now - lastStepMs < 24) {
            edgeRoamRafRef.current = window.requestAnimationFrame(step);
            return;
          }
          lastStepMs = now;
          const frame = computeOrdisSwoopFrame(t, startLogical, targetLogical, arcDirX, arcDirY);
          const clamped = clampDesktopPetPosition(
            Math.round(frame.x * scale),
            Math.round(frame.y * scale),
            mons,
            PET_SIZE,
          );
          const nextPos: OrdisDesktopPosition = {
            petX: t >= 1 ? target.petX : clamped.petX,
            petY: t >= 1 ? target.petY : clamped.petY,
            dockedEdge: 'none',
          };
          setDesktopPos(nextPos);
          setDragInertia(
            t >= 1 ? ZERO_ORDIS_DRAG_INERTIA : computeOrdisDragInertia(frame.vx, frame.vy),
          );
          setFlightVelocity(t >= 1 ? null : { vx: frame.vx, vy: frame.vy });
          setDiveTiltOverride(t >= 1 ? null : frame.diveTilt);
          setTurnXOverride(t >= 1 ? null : frame.turnX);
          setBehaviorFacing(t >= 1 ? null : frame.facing);
          if (t >= 1) {
            edgeRoamRafRef.current = 0;
            autonomousMovingRef.current = false;
            writeDesktopPetPos(nextPos);
            return;
          }
          edgeRoamRafRef.current = window.requestAnimationFrame(step);
        };
        edgeRoamRafRef.current = window.requestAnimationFrame(step);
        return true;
      }

      const vp = viewportRef.current;
      const cur = posRef.current;
      const target = computeEdgeRoamTarget({
        petX: cur.x,
        petY: cur.y,
        monitor: { x: 0, y: 0, width: vp.width, height: vp.height, scaleFactor: 1 },
        petSize: PET_SIZE,
        marginLogical: VIEWPORT_MARGIN,
        topOffsetLogical: TOP_OFFSET,
        seed,
      });
      if (!target) return false;

      autonomousMovingRef.current = true;
      setBehaviorFacing(target.facing);
      const startPos = { x: cur.x, y: cur.y };
      const targetPos = { x: target.petX, y: target.petY };
      const dxTotal = targetPos.x - startPos.x;
      const dyTotal = targetPos.y - startPos.y;
      const isVerticalGlide = Math.abs(dyTotal) >= Math.abs(dxTotal);
      const arcDirX = isVerticalGlide ? (cur.x < vp.width / 2 ? 1 : -1) : 0;
      const arcDirY = !isVerticalGlide ? (cur.y < vp.height / 2 ? 1 : -1) : 0;
      const startMs = performance.now();

      const step = (now: number) => {
        if (!autonomousMovingRef.current) return;
        const t = Math.min(1, (now - startMs) / durationMs);
        const frame = computeOrdisSwoopFrame(t, startPos, targetPos, arcDirX, arcDirY);
        const clamped =
          t >= 1
            ? targetPos
            : clampOrdisPosition(
                frame.x,
                frame.y,
                vp.width,
                vp.height,
                PET_SIZE,
                0,
                TOP_OFFSET,
              );
        const ratios = positionToOrdisRatios(
          clamped.x,
          clamped.y,
          vp.width,
          vp.height,
          PET_SIZE,
          VIEWPORT_MARGIN,
          TOP_OFFSET,
        );
        const nextStored: OrdisStoredState = {
          ...readStoredOrdisState(),
          xRatio: ratios.xRatio,
          yRatio: ratios.yRatio,
          dockedEdge: 'none',
          hidden: false,
        };
        setStored(nextStored);
        setDragInertia(
          t >= 1 ? ZERO_ORDIS_DRAG_INERTIA : computeOrdisDragInertia(frame.vx, frame.vy),
        );
        setFlightVelocity(t >= 1 ? null : { vx: frame.vx, vy: frame.vy });
        setDiveTiltOverride(t >= 1 ? null : frame.diveTilt);
        setTurnXOverride(t >= 1 ? null : frame.turnX);
        setBehaviorFacing(t >= 1 ? null : frame.facing);
        if (t >= 1) {
          edgeRoamRafRef.current = 0;
          autonomousMovingRef.current = false;
          writeStoredOrdisState(nextStored);
          return;
        }
        edgeRoamRafRef.current = window.requestAnimationFrame(step);
      };
      edgeRoamRafRef.current = window.requestAnimationFrame(step);
      return true;
    },
    [cancelAutonomousMove, isDesktopMode],
  );

  // Open a Void wormhole portal, vanish cleanly, teleport in 1 atomic step to a far edge on the SAME monitor, and emerge!
  const startVoidPortalBlink = useCallback(
    (seed: number): boolean => {
      if (reducedRef.current || hiddenRef.current || !idlePrefsRef.current.autonomousMotion) {
        return false;
      }
      cancelAutonomousMove();

      let targetX: number;
      let targetY: number;
      let targetFacing: OrdisFacing;

      if (isDesktopMode) {
        const mons = desktopMonitorsRef.current;
        const anchor = desktopPosRef.current ?? defaultDesktopPetPosition(mons, PET_SIZE);
        const monitor = pickMonitorForPoint(anchor.petX, anchor.petY, mons);
        const target = computeVoidPortalTarget({
          petX: anchor.petX,
          petY: anchor.petY,
          monitor,
          petSize: PET_SIZE,
          marginLogical: VIEWPORT_MARGIN,
          topOffsetLogical: TOP_OFFSET,
          seed,
        });
        if (!target) return false;
        targetX = target.petX;
        targetY = target.petY;
        targetFacing = target.facing;
      } else {
        const vp = viewportRef.current;
        const cur = posRef.current;
        const target = computeVoidPortalTarget({
          petX: cur.x,
          petY: cur.y,
          monitor: { x: 0, y: 0, width: vp.width, height: vp.height, scaleFactor: 1 },
          petSize: PET_SIZE,
          marginLogical: VIEWPORT_MARGIN,
          topOffsetLogical: TOP_OFFSET,
          seed,
        });
        if (!target) return false;
        targetX = target.petX;
        targetY = target.petY;
        targetFacing = target.facing;
      }

      autonomousMovingRef.current = true;
      void playOrdisSound('void_portal_out');
      playTelemetryFx('void_portal_out');
      startBehavior('void_portal_out');

      const tSwap = setTimeout(() => {
        if (!autonomousMovingRef.current) return;
        if (isDesktopMode) {
          const nextPos: OrdisDesktopPosition = { petX: targetX, petY: targetY, dockedEdge: 'none' };
          setDesktopPos(nextPos);
          writeDesktopPetPos(nextPos);
        } else {
          const vp = viewportRef.current;
          const ratios = positionToOrdisRatios(
            targetX,
            targetY,
            vp.width,
            vp.height,
            PET_SIZE,
            VIEWPORT_MARGIN,
            TOP_OFFSET,
          );
          const nextStored: OrdisStoredState = {
            ...readStoredOrdisState(),
            xRatio: ratios.xRatio,
            yRatio: ratios.yRatio,
            dockedEdge: 'none',
            hidden: false,
          };
          setStored(nextStored);
          writeStoredOrdisState(nextStored);
        }
        setFacing(targetFacing);
        void playOrdisSound('void_portal_in');
        playTelemetryFx('void_portal_in');
        startBehavior('void_portal_in');

        const tFinish = setTimeout(() => {
          autonomousMovingRef.current = false;
          if (
            idlePrefsRef.current.enabled &&
            seed % 3 === 0 &&
            !quickAskOpenRef.current
          ) {
            const quip = pickVoidPortalArrivalQuip(enRef.current, seed);
            quipSeedRef.current += 1;
            showBubble(
              'weird',
              {
                text: quip.text,
                ...(quip.glitchText ? { glitchText: quip.glitchText } : {}),
                ...(quip.afterGlitchText ? { afterGlitchText: quip.afterGlitchText } : {}),
              },
              quip.durationMs,
              false,
            );
          }
        }, ORDIS_TELEMETRY_FX_DURATION_MS.void_portal_in);
        voidPortalTimersRef.current.push(tFinish);
      }, ORDIS_TELEMETRY_FX_DURATION_MS.void_portal_out);

      voidPortalTimersRef.current.push(tSwap);
      return true;
    },
    [cancelAutonomousMove, isDesktopMode, playTelemetryFx, showBubble, startBehavior],
  );

  // Listen for deterministic behavior trigger events (for testing & keyboard/menu shortcuts; strictly Tier 2 gated).
  useEffect(() => {
    if (hidden || reduced) return;
    const applyBehavior = (detail: unknown) => {
      if (detail === 'void_portal_blink') {
        lastInteractionAtRef.current = Date.now();
        behaviorSeedRef.current += 1;
        startVoidPortalBlink(behaviorSeedRef.current);
        return;
      }
      if (detail === 'turn_demo') {
        lastInteractionAtRef.current = Date.now();
        cancelAutonomousMove();
        clearBehaviorTimers();
        let inward: OrdisFacing;
        if (isDesktopMode) {
          const mons = desktopMonitorsRef.current;
          const anchor = desktopPosRef.current ?? defaultDesktopPetPosition(mons, PET_SIZE);
          const mon = pickMonitorForPoint(anchor.petX, anchor.petY, mons);
          const scale = mon.scaleFactor || 1;
          inward = anchor.petX + (PET_SIZE * scale) / 2 >= mon.x + mon.width / 2 ? 'left' : 'right';
        } else {
          const vpW = viewportRef.current.width;
          inward = posRef.current.x + PET_SIZE / 2 >= vpW / 2 ? 'left' : 'right';
        }
        const opposite: OrdisFacing = inward === 'left' ? 'right' : 'left';
        setBehaviorFacing(opposite);
        behaviorTimersRef.current.push(setTimeout(() => setBehaviorFacing(inward), 950));
        behaviorTimersRef.current.push(setTimeout(() => setBehaviorFacing(null), 1900));
        return;
      }
      if (detail === 'edge_roam') {
        lastInteractionAtRef.current = Date.now();
        behaviorSeedRef.current += 1;
        startEdgeRoam(behaviorSeedRef.current);
        return;
      }
      if (detail === 'scan_complete') {
        lastInteractionAtRef.current = Date.now();
        quipSeedRef.current += 1;
        const sampleScan = createActivityCompletedScanEvent(
          { kind: 'sortie', stage: 3 },
          enRef.current,
          quipSeedRef.current,
        );
        if (sampleScan) {
          triggerTelemetryScan(sampleScan);
        }
        return;
      }
      if (typeof detail === 'string' && VALID_BEHAVIORS.has(detail as OrdisBehavior)) {
        const requested = detail as OrdisBehavior;
        if (requested !== 'doze') {
          lastInteractionAtRef.current = Date.now();
        }
        startBehavior(requested);
      }
    };
    const onBehaviorEvent = (event: Event) => {
      applyBehavior((event as CustomEvent<unknown>).detail);
    };
    window.addEventListener(ORDIS_BEHAVIOR_EVENT, onBehaviorEvent);
    let disposed = false;
    const offNative = isDesktopMode
      ? listen<unknown>('ordis-behavior', event => {
          if (!disposed) applyBehavior(event.payload);
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_BEHAVIOR_EVENT, onBehaviorEvent);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [
    hidden,
    reduced,
    startBehavior,
    startEdgeRoam,
    startVoidPortalBlink,
    triggerTelemetryScan,
    cancelAutonomousMove,
    clearBehaviorTimers,
    isDesktopMode,
  ]);

  // Escalating poke reaction: 1 → startle_wake + curious quip; 2 → spin_joy + happy quip; 3+ → glitch outburst!
  const triggerPokeGlitch = useCallback(() => {
    const now = Date.now();
    lastInteractionAtRef.current = now;
    const withinWindow = now - pokeWindowRef.current.lastAt <= POKE_ESCALATION_WINDOW_MS;
    const nextCount = withinWindow ? pokeWindowRef.current.count + 1 : 1;
    pokeWindowRef.current = { count: nextCount, lastAt: now };

    const poke = resolvePokeReaction(nextCount);
    quipSeedRef.current += 1;
    const quip = pickOrdisQuip(poke.quipKind, en, undefined, quipSeedRef.current);

    if (!reduced) {
      if (poke.moodOverride === 'glitch') {
        stopBehavior();
        setGlitchActive(true);
        clearTimeout(glitchTimerRef.current);
        glitchTimerRef.current = setTimeout(() => setGlitchActive(false), poke.durationMs);
      } else if (poke.behavior === 'spin_joy') {
        setHappyActive(true);
        clearTimeout(happyTimerRef.current);
        happyTimerRef.current = setTimeout(() => setHappyActive(false), 1200);
        startBehavior('spin_joy');
      } else if (poke.behavior === 'startle_wake') {
        startBehavior('startle_wake');
      }
    }

    showBubble(poke.moodOverride === 'glitch' ? 'glitch' : 'poke', quip, 4500, false);
  }, [en, reduced, showBubble, startBehavior, stopBehavior]);

  // Listen for newly triggered conditional Todo notices from TodoRuntimeHost.
  useEffect(() => {
    if (hidden) return;
    const applyTodoTriggered = (detail?: TriggeredEventDetail) => {
      wakeIfDozing();
      quipSeedRef.current += 1;
      const quip = pickOrdisQuip(
        'ready',
        en,
        {
          triggeredCount: detail?.count ?? 1,
          readyTitle: detail?.title,
        },
        quipSeedRef.current,
      );
      showBubble('ready', quip, 5000, true);
    };
    const onTodoTriggered = (event: Event) => {
      applyTodoTriggered((event as CustomEvent<TriggeredEventDetail>).detail);
    };
    window.addEventListener(ORDIS_TRIGGERED_EVENT, onTodoTriggered);
    let disposed = false;
    const offNative = isDesktopMode
      ? listen<TriggeredEventDetail>('ordis-todo-triggered', event => {
          if (!disposed) applyTodoTriggered(event.payload);
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_TRIGGERED_EVENT, onTodoTriggered);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [hidden, en, showBubble, wakeIfDozing, isDesktopMode]);

  // Autonomous idle desktop-pet behavior scheduler (Tier 2).
  // When `autonomousMotion` is ON: rotates look_around, patrol_hop, edge_roam, void_portal_blink, and doze at 45s.
  // When `autonomousMotion` is OFF: keeps in-place doze (at 45s) and gentle look_around without ever leaving position!
  const isDockedForScheduler = !dragging && stored.dockedEdge !== 'none';
  const hasReactionForScheduler = reaction !== null;
  const hasRelicAdviceForScheduler = bubble?.kind === 'relic';
  const hasAnyBubbleForScheduler = bubble !== null;
  const activeAlert = alertQueue[0] ?? null;
  const hasActiveAlert = activeAlert !== null;

  useEffect(() => {
    if (
      hidden ||
      reduced ||
      drawerOpen ||
      dragging ||
      menuPos !== null ||
      quickAskOpen ||
      hasReactionForScheduler ||
      hasRelicAdviceForScheduler ||
      hasActiveAlert ||
      assistantBusy ||
      glitchActive ||
      happyActive ||
      isDockedForScheduler ||
      behavior !== 'none' ||
      autonomousMovingRef.current
    ) {
      return;
    }

    let timerId: ReturnType<typeof setTimeout> | undefined;
    let alive = true;

    const scheduleNext = () => {
      clearTimeout(timerId);
      if (!alive || document.visibilityState !== 'visible') return;
      const idleMs = Date.now() - lastInteractionAtRef.current;
      if (idleMs >= DOZE_IDLE_THRESHOLD_MS) {
        startBehavior('doze');
        return;
      }
      const randomWait = 12_000 + Math.round(Math.random() * 10_000);
      const timeUntilDoze = Math.max(2000, DOZE_IDLE_THRESHOLD_MS - idleMs);
      const delay = Math.min(randomWait, timeUntilDoze);
      timerId = setTimeout(() => {
        if (!alive || document.visibilityState !== 'visible') return;
        if (Date.now() - lastInteractionAtRef.current >= DOZE_IDLE_THRESHOLD_MS) {
          startBehavior('doze');
          return;
        }
        behaviorSeedRef.current += 1;
        const seed = behaviorSeedRef.current + Math.floor(Math.random() * 7);

        if (!idlePrefsRef.current.autonomousMotion) {
          // Anchored mode: in-place glance only until 45s doze; never leaves current spot.
          startBehavior('look_around');
          return;
        }

        const roll = Math.random();
        if (roll < 0.22 && startVoidPortalBlink(seed)) {
          return;
        }
        if (roll < 0.48 && startEdgeRoam(seed)) {
          return;
        }
        const nextIdle = pickNextIdleBehavior(lastIdleBehaviorRef.current, seed);
        startBehavior(nextIdle);
      }, delay);
    };

    const onVisibility = () => {
      clearTimeout(timerId);
      if (document.visibilityState === 'visible') {
        scheduleNext();
      } else {
        cancelAutonomousMove();
        stopBehavior();
      }
    };

    scheduleNext();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    hidden,
    reduced,
    idlePrefs.autonomousMotion,
    drawerOpen,
    dragging,
    menuPos,
    quickAskOpen,
    hasReactionForScheduler,
    hasRelicAdviceForScheduler,
    hasActiveAlert,
    assistantBusy,
    glitchActive,
    happyActive,
    isDockedForScheduler,
    behavior,
    startBehavior,
    stopBehavior,
    cancelAutonomousMove,
    startEdgeRoam,
    startVoidPortalBlink,
  ]);

  // Autonomous local idle chatter scheduler (puns, weird signals, Warframe lore, live/evergreen farm nudges; 0 API key).
  // Runs independently of `doze` and `reduced` (Tier 1 fade bubble still works in reduced motion).
  useEffect(() => {
    if (
      hidden ||
      !idlePrefs.enabled ||
      drawerOpen ||
      dragging ||
      menuPos !== null ||
      quickAskOpen ||
      hasReactionForScheduler ||
      hasAnyBubbleForScheduler ||
      hasActiveAlert ||
      assistantBusy ||
      isDockedForScheduler
    ) {
      return;
    }

    let timerId: ReturnType<typeof setTimeout> | undefined;
    let alive = true;

    const scheduleNext = () => {
      clearTimeout(timerId);
      if (!alive || document.visibilityState !== 'visible') return;
      const delay = resolveIdleChatterDelayMs(idlePrefs.frequency, Math.random());
      timerId = setTimeout(() => {
        if (!alive || document.visibilityState !== 'visible') return;
        speakIdleChatter();
      }, delay);
    };

    const onVisibility = () => {
      clearTimeout(timerId);
      if (document.visibilityState === 'visible') {
        scheduleNext();
      }
    };

    scheduleNext();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    hidden,
    idlePrefs.enabled,
    idlePrefs.frequency,
    drawerOpen,
    dragging,
    menuPos,
    quickAskOpen,
    hasReactionForScheduler,
    hasAnyBubbleForScheduler,
    hasActiveAlert,
    assistantBusy,
    isDockedForScheduler,
    speakIdleChatter,
  ]);

  // Subscription notification takeover: Ordis receives real-time `world-notification` broadcasts,
  // performs an alert warning posture, and shows a dedicated non-blocking alert bubble (never interrupting active chats!).
  const dismissCurrentAlert = useCallback(() => {
    clearTimeout(alertTimerRef.current);
    alertRemainingMsRef.current = 0;
    setAlertPaused(false);
    setAlertQueue(q => (q.length <= 1 ? [] : q.slice(1)));
  }, []);

  const handleOpenAlertTarget = useCallback(
    (alert: OrdisWorldAlertItem) => {
      dismissCurrentAlert();
      if (!alert.clickable) return;
      if (isDesktopMode) {
        void invoke('ordis_open_notice_target', { kind: alert.kind }).catch(() => {});
      } else {
        window.dispatchEvent(
          new CustomEvent('tennoledger-world-notice-open', { detail: { kind: alert.kind } }),
        );
      }
    },
    [dismissCurrentAlert, isDesktopMode],
  );

  const enqueueWorldAlert = useCallback(
    (rawNotice: WorldNotice) => {
      if (!rawNotice || typeof rawNotice.id !== 'string' || !rawNotice.id) return;
      if (!noticeForScope(rawNotice, accountScope)) return;
      if (seenAlertIdsRef.current.has(rawNotice.id)) return;
      seenAlertIdsRef.current.add(rawNotice.id);
      if (seenAlertIdsRef.current.size > 400) {
        const oldest = seenAlertIdsRef.current.values().next().value;
        if (oldest) seenAlertIdsRef.current.delete(oldest);
      }
      const formatted = formatOrdisWorldNotice(rawNotice, enRef.current);
      setAlertQueue(prev =>
        prev.some(item => item.id === formatted.id) ? prev : [...prev, formatted].slice(-12),
      );
    },
    [accountScope],
  );

  useEffect(() => {
    if (hidden || !idlePrefs.takeoverNotifications) return;
    const onBrowserAlert = (e: Event) => {
      const detail = (e as CustomEvent<WorldNotice | undefined>).detail;
      if (detail) enqueueWorldAlert(detail);
    };
    window.addEventListener('tennoledger-ordis-world-alert', onBrowserAlert);
    let disposed = false;
    const offNative = native
      ? listen<WorldNotice>('world-notification', event => {
          if (!disposed && event.payload) enqueueWorldAlert(event.payload);
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener('tennoledger-ordis-world-alert', onBrowserAlert);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [hidden, idlePrefs.takeoverNotifications, enqueueWorldAlert]);

  // When a new alert becomes active at the head of alertQueue:
  // interrupt low-priority idle chatter only (NEVER close Quick Ask or active AI conversation) + play warning posture!
  useEffect(() => {
    if (!activeAlert) return;
    cancelAutonomousMove();
    setBubble(prev => {
      if (!prev) return prev;
      if (prev.kind === 'pun' || prev.kind === 'weird' || prev.kind === 'lore' || prev.kind === 'farm') {
        clearTimeout(bubbleTimerRef.current);
        return null;
      }
      return prev;
    });
    void playOrdisSound('alert', activeAlert.accent);
    if (!reducedRef.current) {
      playTelemetryFx('alert_pulse', activeAlert.accent);
      startBehavior('alert_pulse');
    }
    alertRemainingMsRef.current = activeAlert.durationMs;
    alertStartedAtRef.current = Date.now();
    setAlertPaused(false);
  }, [activeAlert?.id, cancelAutonomousMove, playTelemetryFx, startBehavior]);

  // Auto-dismiss active alert bubble with hover pause/resume.
  useEffect(() => {
    if (!activeAlert) return;
    if (alertPaused) {
      clearTimeout(alertTimerRef.current);
      const elapsed = Math.max(0, Date.now() - alertStartedAtRef.current);
      alertRemainingMsRef.current = Math.max(1400, alertRemainingMsRef.current - elapsed);
      return;
    }
    alertStartedAtRef.current = Date.now();
    const delay = Math.max(800, alertRemainingMsRef.current || activeAlert.durationMs);
    alertTimerRef.current = setTimeout(() => {
      dismissCurrentAlert();
    }, delay);
    return () => clearTimeout(alertTimerRef.current);
  }, [activeAlert?.id, activeAlert?.durationMs, alertPaused, dismissCurrentAlert]);

  // Listen for live Tauri `game-activity-completed` events -> reactive Telemetry Scan + praise!
  useEffect(() => {
    if (!native || hidden) return;
    let disposed = false;
    const offPromise = listen<{
      accountScope?: string;
      kind?: string;
      stage?: number;
      tag?: string;
    }>('game-activity-completed', event => {
      if (disposed || !event.payload) return;
      const p = event.payload;
      if (p.accountScope && accountScope && p.accountScope !== accountScope) return;
      quipSeedRef.current += 1;
      const scanEvent = createActivityCompletedScanEvent(p, enRef.current, quipSeedRef.current);
      if (scanEvent) {
        triggerTelemetryScan(scanEvent);
      }
    });
    return () => {
      disposed = true;
      void offPromise.then(fn => fn()).catch(() => {});
    };
  }, [hidden, accountScope, triggerTelemetryScan]);

  // Listen for on-demand local chatter triggers from Settings or deterministic QA events.
  useEffect(() => {
    if (hidden) return;
    const validCategories: ReadonlySet<string> = new Set<OrdisIdleCategory>([
      'pun',
      'weird',
      'lore',
      'farm',
    ]);
    const handleTrigger = (payload: unknown) => {
      let category: OrdisIdleCategory | undefined;
      if (typeof payload === 'string' && validCategories.has(payload)) {
        category = payload as OrdisIdleCategory;
      } else if (payload && typeof payload === 'object' && 'category' in payload) {
        const raw = (payload as { category?: unknown }).category;
        if (typeof raw === 'string' && validCategories.has(raw)) {
          category = raw as OrdisIdleCategory;
        }
      }
      speakIdleChatter(category, true);
    };
    const onCustom = (e: Event) => {
      handleTrigger((e as CustomEvent<unknown>).detail);
    };
    window.addEventListener(ORDIS_IDLE_CHATTER_TRIGGER_EVENT, onCustom);
    let disposed = false;
    const offNative = isDesktopMode
      ? listen<unknown>(NATIVE_IDLE_CHATTER_TRIGGER_EVENT, event => {
          if (!disposed) handleTrigger(event.payload);
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_IDLE_CHATTER_TRIGGER_EVENT, onCustom);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [hidden, isDesktopMode, speakIdleChatter]);

  // Organic randomized blinking (Tier 2 — completely disabled when reduced, hidden, or backgrounded).
  useEffect(() => {
    if (hidden || reduced) {
      setBlinking(false);
      return;
    }

    let blinkStartTimer: ReturnType<typeof setTimeout> | undefined;
    let blinkEndTimer: ReturnType<typeof setTimeout> | undefined;
    let alive = true;

    const scheduleNext = () => {
      if (!alive || document.visibilityState !== 'visible') return;
      const delay = 3500 + Math.round(Math.random() * 3300);
      blinkStartTimer = setTimeout(() => {
        if (!alive || document.visibilityState !== 'visible') return;
        setBlinking(true);
        blinkEndTimer = setTimeout(() => {
          if (!alive) return;
          setBlinking(false);
          scheduleNext();
        }, 120);
      }, delay);
    };

    const onVisibility = () => {
      clearTimeout(blinkStartTimer);
      clearTimeout(blinkEndTimer);
      setBlinking(false);
      if (document.visibilityState === 'visible') {
        scheduleNext();
      }
    };

    scheduleNext();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      alive = false;
      clearTimeout(blinkStartTimer);
      clearTimeout(blinkEndTimer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [hidden, reduced]);

  // Smooth rAF-throttled cursor eye-tracking + dynamic facing turn + wake-from-doze (Tier 2).
  useEffect(() => {
    if (hidden || reduced || drawerOpen || dragging || menuPos !== null) {
      setLook(ZERO_LOOK);
      return;
    }

    let rafId = 0;
    let pendingX = 0;
    let pendingY = 0;
    let scheduled = false;

    const flush = () => {
      scheduled = false;
      const pos = posRef.current;
      const centerX = pos.x + PET_SIZE / 2;
      const centerY = pos.y + PET_SIZE / 2;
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
      setLook(ZERO_LOOK);
      if (behaviorFacingRef.current === null) {
        setFacing(prev =>
          resolveOrdisFacing({
            centerX: posRef.current.x + PET_SIZE / 2,
            viewportW: viewportRef.current.width,
            prevFacing: prev,
          }),
        );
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
  }, [hidden, reduced, drawerOpen, dragging, menuPos, wakeIfDozing]);

  // Close context menu cleanly on Escape (LIFO stack), outside pointerdown, or window blur.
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

  const rememberQuip = useCallback((quip: OrdisReactionQuip) => {
    const key = quip.templateKey ?? quip.text;
    if (!key) return;
    const next = [...recentQuipHistoryRef.current.filter(k => k !== key), key];
    if (next.length > MAX_QUIP_HISTORY) {
      next.splice(0, next.length - MAX_QUIP_HISTORY);
    }
    recentQuipHistoryRef.current = next;
  }, []);

  const dismissReaction = useCallback(() => {
    clearTimeout(reactionTimerRef.current);
    clearTimeout(reactionGlitchTimerRef.current);
    reactionRemainingMsRef.current = 0;
    setReactionPaused(false);
    setReaction(null);
    broadcastOrdisLiveReaction(null);
  }, []);

  const playReaction = useCallback((event: OrdisReactionEvent) => {
    clearTimeout(bubbleTimerRef.current);
    setBubble(null);
    clearTimeout(reactionTimerRef.current);
    clearTimeout(reactionGlitchTimerRef.current);

    rememberQuip(event.quip);
    reactionRemainingMsRef.current = event.durationMs;
    reactionStartedAtRef.current = Date.now();
    setReactionPaused(false);
    setReaction(event);
    broadcastOrdisLiveReaction(event);

    if (
      event.kind === 'plat_gain' ||
      event.kind === 'endo_gain' ||
      event.kind === 'vitus_gain' ||
      event.kind === 'kuva_gain' ||
      event.kind === 'aya_exchange'
    ) {
      lastInteractionAtRef.current = Date.now();
      setHappyActive(true);
      clearTimeout(happyTimerRef.current);
      happyTimerRef.current = setTimeout(() => setHappyActive(false), 1450);
      if (
        !reducedRef.current &&
        ((event.kind === 'plat_gain' &&
          (event.delta >= 50 || event.tier === 'medium' || event.tier === 'large')) ||
          (event.kind === 'vitus_gain' && event.tier === 'large'))
      ) {
        startBehavior('spin_joy');
      }
    } else if (
      !reducedRef.current &&
      ((event.kind === 'plat_spend' && event.tier === 'large') ||
        (event.kind === 'kuva_spend' && event.tier === 'large'))
    ) {
      const glitchDelay = event.kind === 'plat_spend' ? 520 : 320;
      reactionGlitchTimerRef.current = setTimeout(() => {
        setGlitchActive(true);
        clearTimeout(glitchTimerRef.current);
        glitchTimerRef.current = setTimeout(() => setGlitchActive(false), 180);
      }, glitchDelay);
    }
  }, [rememberQuip, startBehavior]);

  // Clean internal event listener for deterministic economy reaction previews (no Settings debug buttons).
  useEffect(() => {
    if (hidden) return;
    const validPresets: ReadonlySet<string> = new Set<OrdisPreviewPreset>([
      'plat_gain',
      'plat_gain_large',
      'plat_spend',
      'endo_gain',
      'endo_spend',
      'vitus_gain',
      'vitus_spend',
      'kuva_gain',
      'kuva_spend',
      'aya_exchange',
      'ducat_spend',
    ]);
    const onPreviewReaction = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (!detail) return;
      if (typeof detail === 'string' && validPresets.has(detail)) {
        quipSeedRef.current += 1;
        playReaction(
          createPreviewReaction(detail as OrdisPreviewPreset, enRef.current, Date.now(), quipSeedRef.current),
        );
        return;
      }
      if (typeof detail === 'object' && detail !== null) {
        const obj = detail as Record<string, unknown>;
        if (typeof obj.preset === 'string' && validPresets.has(obj.preset)) {
          quipSeedRef.current += 1;
          playReaction(
            createPreviewReaction(
              obj.preset as OrdisPreviewPreset,
              enRef.current,
              Date.now(),
              quipSeedRef.current,
            ),
          );
        } else if (typeof obj.id === 'string' && typeof obj.kind === 'string' && obj.quip) {
          playReaction(detail as OrdisReactionEvent);
        }
      }
    };
    window.addEventListener(ORDIS_PREVIEW_REACTION_EVENT, onPreviewReaction);
    let disposed = false;
    const offNative = isDesktopMode
      ? listen<unknown>('ordis-preview-reaction', event => {
          if (disposed) return;
          onPreviewReaction(new CustomEvent(ORDIS_PREVIEW_REACTION_EVENT, { detail: event.payload }));
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_PREVIEW_REACTION_EVENT, onPreviewReaction);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [hidden, playReaction, isDesktopMode]);

  // Auto-dismiss reaction capsule with clean pause/resume on hover.
  useEffect(() => {
    if (!reaction) return;
    if (reactionPaused) {
      clearTimeout(reactionTimerRef.current);
      const elapsed = Math.max(0, Date.now() - reactionStartedAtRef.current);
      reactionRemainingMsRef.current = Math.max(900, reactionRemainingMsRef.current - elapsed);
      return;
    }
    reactionStartedAtRef.current = Date.now();
    const delay = Math.max(400, reactionRemainingMsRef.current || reaction.durationMs);
    reactionTimerRef.current = setTimeout(() => {
      dismissReaction();
    }, delay);
    return () => clearTimeout(reactionTimerRef.current);
  }, [reaction, reactionPaused, dismissReaction]);

  // Listen for real-time Tauri `game-trade-finished` events (immediate trade reaction + 12s anti-double-fire window).
  useEffect(() => {
    if (!native) return;
    let disposed = false;
    const offPromise = listen<unknown>('game-trade-finished', event => {
      if (disposed) return;
      const trade = parseGameTradeFinishedEvent(event.payload);
      if (!trade) return;
      quipSeedRef.current += 1;
      const result = evaluateTradeFinishedReaction({
        baseline: baselineRef.current,
        trade,
        prefs: reactionPrefsRef.current,
        nowMs: Date.now(),
        en: enRef.current,
        seed: quipSeedRef.current,
        recentHistory: recentQuipHistoryRef.current,
        aiQuipPack: aiQuipPackRef.current,
      });
      if (result.pendingDedupe) {
        pendingDedupeRef.current = result.pendingDedupe;
      }
      if (result.reaction) {
        playReaction(result.reaction);
      }
    });
    return () => {
      disposed = true;
      void offPromise.then(unlisten => unlisten()).catch(() => {});
    };
  }, [playReaction]);

  // Reconcile live collection snapshots (economy reactions + reactive weekly/daily & inventory Telemetry Scan).
  useEffect(() => {
    if (!collection) {
      baselineRef.current = null;
      pendingDedupeRef.current = null;
      comboRef.current = null;
      telemetryBaselineRef.current = null;
      return;
    }
    const nowMs = Date.now();
    const nextBaseline = extractEconomyBaseline(accountScope, collection, nowMs);
    quipSeedRef.current += 1;
    const result = reconcileEconomySnapshot({
      prevBaseline: baselineRef.current,
      nextBaseline,
      pendingDedupe: pendingDedupeRef.current,
      activeCombo: comboRef.current,
      prefs: reactionPrefsRef.current,
      nowMs,
      en: enRef.current,
      seed: quipSeedRef.current,
      recentHistory: recentQuipHistoryRef.current,
      aiQuipPack: aiQuipPackRef.current,
    });
    baselineRef.current = result.nextBaseline;
    pendingDedupeRef.current = result.pendingDedupe;
    comboRef.current = result.nextCombo;
    const hadEconomyReaction = result.reaction !== null;
    if (result.reaction) {
      playReaction(result.reaction);
    }

    const nextTelemetry = extractTelemetryBaseline(accountScope, collection);
    const prevTelemetry = telemetryBaselineRef.current;
    telemetryBaselineRef.current = nextTelemetry;
    if (prevTelemetry && nextTelemetry) {
      quipSeedRef.current += 1;
      const detected = detectTelemetryScanEvent({
        prev: prevTelemetry,
        next: nextTelemetry,
        lastInventoryScanAtMs: lastInventoryScanAtRef.current,
        nowMs,
        en: enRef.current,
        seed: quipSeedRef.current,
        suppressedByEconomyReaction: hadEconomyReaction,
      });
      if (detected.didInventoryScan) {
        lastInventoryScanAtRef.current = nowMs;
      }
      if (detected.event) {
        triggerTelemetryScan(detected.event);
      }
    }
  }, [collection, accountScope, playReaction, triggerTelemetryScan]);

  // Listen for live in-game Relic Reward events so main-window Ordis recommends the optimal pick.
  useEffect(() => {
    if (!native) return;
    let disposed = false;

    const offRewards = listen<unknown>('game-relic-rewards', event => {
      if (disposed || hiddenRef.current) return;
      const payload = event.payload as {
        rewardSession?: string | null;
        cards?: { itemId?: string | null; text?: string; quantity?: number }[];
      } | null;
      const rawCards = Array.isArray(payload?.cards) ? payload.cards.slice(0, 4) : [];
      if (rawCards.length === 0 || rawCards.every(c => !c?.itemId)) return;

      void loadRelicAdvisorStaticData()
        .then(staticData => {
          if (disposed || hiddenRef.current) return;
          const isEn = enRef.current;
          const snapshot = collectionRef.current;
          const displayName = craftingNames(staticData.items, isEn);
          const itemIds = rawCards.flatMap(c => (c.itemId ? [c.itemId] : []));
          const refPrices = rewardPrices(
            itemIds,
            staticData.slugs,
            priceSnapshotRef.current,
            cachedRewardQuote,
          );
          const favorites = snapshot?.favorites ?? [];
          const candidates: RelicRewardCandidate[] = rawCards.map((c, index) => {
            const itemId = typeof c.itemId === 'string' && c.itemId ? c.itemId : null;
            const item = itemId ? staticData.items.get(itemId) : undefined;
            const set = itemId
              ? staticData.sets.find(s => s.parts?.some(p => p.itemId === itemId))
              : undefined;
            const parent = set?.parentId ? staticData.items.get(set.parentId) : undefined;
            const parentId = parent?.id ?? set?.parentId ?? null;
            const parentBlueprintIds = collectParentBlueprintIds(
              parent?.recipe?.parts,
              set?.slug,
              set?.parts,
            );
            const parentInFoundry = isRelicRewardInFoundry(snapshot?.pendingRecipes, {
              parentId,
              itemId,
              parentBlueprintIds,
            });
            const parentOwnedCount = parentId
              ? (snapshot?.counts[parentId] ?? (snapshot?.complete ? 0 : null))
              : null;
            const parentRank =
              parentId &&
              snapshot?.ranks &&
              Object.prototype.hasOwnProperty.call(snapshot.ranks, parentId)
                ? snapshot.ranks[parentId]
                : null;
            const partOwnedCount = itemId
              ? (snapshot?.counts[itemId] ?? (snapshot?.complete ? 0 : null))
              : null;
            const partNeededCount = set?.parts?.find(p => p.itemId === itemId)?.quantity ?? 1;
            const qtyPrefix = typeof c.quantity === 'number' && c.quantity > 1 ? `${c.quantity}× ` : '';
            const label = qtyPrefix + (item ? displayName(item.id) : c.text || '');
            return {
              index,
              itemId,
              label,
              quantity: c.quantity,
              parentId,
              parentName: parent ? displayName(parent.id) : set?.name ?? null,
              parentMaxRank: parent?.maxRank ?? null,
              parentRank,
              ranksComplete: snapshot?.masteryAccount?.ranksComplete === true,
              parentOwnedCount,
              parentInFoundry,
              partOwnedCount,
              partNeededCount,
              favorite: isOverlayItemFavorited(favorites, itemId, parentId),
              vaulted: isOverlayRewardVaulted(item, parent),
              price: itemId ? (refPrices.prices[itemId] ?? null) : null,
              ducats: itemId ? (staticData.ducats[itemId] ?? null) : null,
              intactChance: itemId ? (staticData.intactChances[itemId] ?? null) : null,
            };
          });

          const advice = rankRelicRewardChoices(candidates, isEn);
          if (!advice.best) return;
          const line = isEn ? advice.ordisLineEn : advice.ordisLineZh;
          const sig = `${payload?.rewardSession ?? ''}|${advice.bestIndex}|${line}`;
          if (sig === lastRelicAdviceSigRef.current) return;
          lastRelicAdviceSigRef.current = sig;

          dismissReaction();
          quipSeedRef.current += 1;
          showBubble('relic', { text: line }, RELIC_ADVICE_DURATION_MS, false);
        })
        .catch(() => {});
    });

    const offEnded = listen('game-relic-rewards-ended', () => {
      if (disposed) return;
      lastRelicAdviceSigRef.current = '';
      setBubble(prev => {
        if (prev?.kind === 'relic') {
          clearTimeout(bubbleTimerRef.current);
          return null;
        }
        return prev;
      });
    });

    return () => {
      disposed = true;
      void offRewards.then(unlisten => unlisten()).catch(() => {});
      void offEnded.then(unlisten => unlisten()).catch(() => {});
    };
  }, [dismissReaction, showBubble]);

  // Cleanup timers on unmount.
  useEffect(() => {
    return () => {
      clearTimeout(hoverLeaveTimerRef.current);
      clearTimeout(clickTimerRef.current);
      clearTimeout(glitchTimerRef.current);
      clearTimeout(happyTimerRef.current);
      clearTimeout(bubbleTimerRef.current);
      clearTimeout(alertTimerRef.current);
      clearTimeout(telemetryFxTimerRef.current);
      clearTimeout(reactionTimerRef.current);
      clearTimeout(reactionGlitchTimerRef.current);
      clearTimeout(dragDecayTimerRef.current);
      cancelAutonomousMove();
      clearBehaviorTimers();
      broadcastOrdisLiveReaction(null);
    };
  }, [cancelAutonomousMove, clearBehaviorTimers]);

  const handleMouseEnter = () => {
    clearTimeout(hoverLeaveTimerRef.current);
    cancelAutonomousMove();
    wakeIfDozing();
    setHovered(true);
  };

  const handleMouseLeave = () => {
    clearTimeout(hoverLeaveTimerRef.current);
    hoverLeaveTimerRef.current = setTimeout(() => {
      setHovered(false);
    }, 150);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    cancelAutonomousMove();
    wakeIfDozing();
    setMenuPos(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    const currentDesktop = desktopPosRef.current;
    const session: NonNullable<typeof dragSessionRef.current> = {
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
            const fallback = defaultDesktopPetPosition(mons, PET_SIZE);
            session.desktopStartPetX = fallback.petX;
            session.desktopStartPetY = fallback.petY;
            session.desktopLastPetX = fallback.petX;
            session.desktopLastPetY = fallback.petY;
          }
        })
        .catch(() => {});
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    const deltaX = e.clientX - session.startClientX;
    const deltaY = e.clientY - session.startClientY;
    if (!session.moved && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) {
      return;
    }

    if (!session.moved) {
      session.moved = true;
      clearTimeout(clickTimerRef.current);
      stopBehavior();
      setDragging(true);
      setBubble(null);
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
            PET_SIZE,
          );
          const scale = clamped.monitor.scaleFactor || 1;
          const vx = (cursor[0] - (session.desktopPrevCursorX ?? cursor[0])) / scale / dtFrames;
          const vy = (cursor[1] - (session.desktopPrevCursorY ?? cursor[1])) / scale / dtFrames;
          session.desktopPrevCursorX = cursor[0];
          session.desktopPrevCursorY = cursor[1];
          session.prevTimeMs = nowMs;
          session.desktopLastPetX = clamped.petX;
          session.desktopLastPetY = clamped.petY;
          setDesktopPos({ petX: clamped.petX, petY: clamped.petY, dockedEdge: 'none' });

          if (!reduced) {
            setFacing(prev =>
              resolveOrdisFacing({
                centerX: (clamped.petX - clamped.monitor.x) / scale + PET_SIZE / 2,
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
    session.prevClientX = e.clientX;
    session.prevClientY = e.clientY;
    session.prevTimeMs = nowMs;

    const next = clampOrdisPosition(
      session.originX + deltaX,
      session.originY + deltaY,
      viewport.width,
      viewport.height,
      PET_SIZE,
      0,
      TOP_OFFSET,
    );
    session.lastX = next.x;
    session.lastY = next.y;
    setDragPos(next);

    if (!reduced) {
      setFacing(prev =>
        resolveOrdisFacing({
          centerX: next.x + PET_SIZE / 2,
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
  };

  const finishDrag = (e: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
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

    if (session.moved) {
      setDragging(false);
      setDragPos(null);
      if (isDesktopMode) {
        if (!cancelled) {
          const finalX = session.desktopLastPetX ?? desktopPosRef.current?.petX;
          const finalY = session.desktopLastPetY ?? desktopPosRef.current?.petY;
          if (typeof finalX === 'number' && typeof finalY === 'number') {
            const snapped = snapDesktopPetToEdge(
              finalX,
              finalY,
              desktopMonitorsRef.current,
              PET_SIZE,
              DOCK_SNAP_THRESHOLD,
            );
            setDesktopPos(snapped);
            writeDesktopPetPos(snapped);
            const nextStored: OrdisStoredState = {
              ...readStoredOrdisState(),
              dockedEdge: snapped.dockedEdge,
              hidden: false,
            };
            setStored(nextStored);
            writeStoredOrdisState(nextStored);
          }
        }
        return;
      }
      if (!cancelled) {
        const snapped = resolveOrdisDockSnap(
          session.lastX,
          session.lastY,
          viewport.width,
          viewport.height,
          PET_SIZE,
          DOCK_SNAP_THRESHOLD,
          TOP_OFFSET,
        );
        const ratios = positionToOrdisRatios(
          snapped.x,
          snapped.y,
          viewport.width,
          viewport.height,
          PET_SIZE,
          VIEWPORT_MARGIN,
          TOP_OFFSET,
        );
        const nextStored: OrdisStoredState = {
          xRatio: ratios.xRatio,
          yRatio: ratios.yRatio,
          dockedEdge: snapped.dockedEdge,
          hidden: false,
          appearance: readStoredOrdisState().appearance,
        };
        setStored(nextStored);
        writeStoredOrdisState(nextStored);
      }
      return;
    }

    if (cancelled) return;

    // Disambiguate single-click (toggle Claude-style Quick Ask bar) vs double-click (poke glitch easter egg).
    if (e.detail >= 2) {
      clearTimeout(clickTimerRef.current);
      if (quickAskTextRef.current.trim().length === 0) {
        setQuickAskDiscardConfirm(false);
        setQuickAskOpen(false);
      }
      triggerPokeGlitch();
      return;
    }

    clearTimeout(clickTimerRef.current);
    clickTimerRef.current = setTimeout(() => {
      if (quickAskOpenRef.current) {
        requestCloseQuickAsk();
      } else {
        openQuickAsk();
      }
    }, 175);
  };

  const openQuickAsk = useCallback(() => {
    setMenuPos(null);
    setBubble(null);
    setQuickAskDiscardConfirm(false);
    quickAskOpenedAtRef.current = Date.now();
    if (isDesktopMode) {
      pendingQuickAskFocusRef.current = true;
    }
    setQuickAskOpen(true);
    if (!isDesktopMode) {
      setTimeout(() => {
        quickAskInputRef.current?.focus();
      }, 55);
    }
  }, [isDesktopMode]);

  const requestCloseQuickAsk = useCallback(() => {
    if (!quickAskOpenRef.current) return;
    if (quickAskTextRef.current.trim().length === 0) {
      setQuickAskDiscardConfirm(false);
      setQuickAskOpen(false);
      return;
    }
    setQuickAskDiscardConfirm(true);
  }, []);

  const confirmDiscardQuickAsk = useCallback(() => {
    setQuickAskDiscardConfirm(false);
    setQuickAskText('');
    setQuickAskOpen(false);
  }, []);

  const keepEditingQuickAsk = useCallback(() => {
    setQuickAskDiscardConfirm(false);
    quickAskOpenedAtRef.current = Date.now();
    if (isDesktopMode) {
      void invoke('ordis_float_focus').catch(() => {});
    }
    setTimeout(() => {
      quickAskInputRef.current?.focus();
    }, 25);
  }, [isDesktopMode]);

  useEscapeHandler(quickAskOpen, () => {
    requestCloseQuickAsk();
    return true;
  });

  // Sync quick-ask shortcut preference from Settings -> Ordis to Rust global hook.
  useEffect(() => {
    const syncShortcut = (explicit?: OrdisQuickAskShortcut) => {
      let next: OrdisQuickAskShortcut = explicit ?? 'double_shift';
      if (!explicit) {
        try {
          next = parseQuickAskShortcut(localStorage.getItem(ORDIS_QUICK_ASK_SHORTCUT_KEY));
        } catch {
          next = 'double_shift';
        }
      }
      setQuickAskShortcut(next);
      if (native) {
        void invoke('ordis_float_set_shortcut', { mode: next }).catch(() => {});
      }
    };
    syncShortcut();
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<OrdisQuickAskShortcut | undefined>).detail;
      syncShortcut(detail ? parseQuickAskShortcut(detail) : undefined);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_QUICK_ASK_SHORTCUT_KEY || e.key === null) syncShortcut();
    };
    window.addEventListener(ORDIS_QUICK_ASK_SHORTCUT_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(ORDIS_QUICK_ASK_SHORTCUT_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Desktop floating window: listen to global shortcut event (default: Double Shift) from Rust.
  useEffect(() => {
    if (!isDesktopMode || hidden) return;
    let alive = true;
    const off = listen('ordis-float-quick-ask', () => {
      if (!alive) return;
      if (!quickAskOpenRef.current) {
        openQuickAsk();
      } else if (quickAskDiscardConfirmRef.current || document.activeElement !== quickAskInputRef.current) {
        keepEditingQuickAsk();
      } else if (quickAskTextRef.current.trim().length === 0) {
        setQuickAskOpen(false);
      } else {
        quickAskInputRef.current?.focus();
      }
    });
    return () => {
      alive = false;
      void off.then(fn => fn()).catch(() => {});
    };
  }, [isDesktopMode, hidden, openQuickAsk, keepEditingQuickAsk]);

  // Browser preview fallback: detect Double Shift / Alt+Space / Ctrl+Shift+Space locally when floating Ordis is visible.
  useEffect(() => {
    if (isDesktopMode || hidden || quickAskShortcut === 'off') return;
    let shiftDownAt: number | null = null;
    let interrupted = false;
    let lastCleanTapAt: number | null = null;
    let lastFiredAt = 0;

    const triggerShortcut = () => {
      if (!quickAskOpenRef.current) {
        openQuickAsk();
      } else if (quickAskDiscardConfirmRef.current || document.activeElement !== quickAskInputRef.current) {
        keepEditingQuickAsk();
      } else if (quickAskTextRef.current.trim().length === 0) {
        setQuickAskOpen(false);
      } else {
        quickAskInputRef.current?.focus();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (quickAskShortcut === 'double_shift') {
        if (e.key === 'Shift') {
          if (e.repeat) return;
          if (shiftDownAt === null) {
            shiftDownAt = performance.now();
            interrupted = false;
          }
        } else {
          interrupted = true;
          lastCleanTapAt = null;
        }
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        const matched =
          quickAskShortcut === 'alt_space'
            ? e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey
            : e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
        if (matched) {
          e.preventDefault();
          triggerShortcut();
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (quickAskShortcut !== 'double_shift' || e.key !== 'Shift') return;
      const now = performance.now();
      const downAt = shiftDownAt;
      shiftDownAt = null;
      const wasInterrupted = interrupted;
      interrupted = false;
      if (downAt === null || wasInterrupted || now - downAt > 260) {
        lastCleanTapAt = null;
        return;
      }
      if (lastCleanTapAt !== null && now - lastCleanTapAt <= 380) {
        lastCleanTapAt = null;
        if (now - lastFiredAt >= 450) {
          lastFiredAt = now;
          triggerShortcut();
        }
        return;
      }
      lastCleanTapAt = now;
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [isDesktopMode, hidden, quickAskShortcut, openQuickAsk, keepEditingQuickAsk]);

  useEffect(() => {
    if (!quickAskOpen) return;
    const focusTimer = setTimeout(() => {
      quickAskInputRef.current?.focus();
    }, 55);
    const onPointerDown = (e: PointerEvent) => {
      if (quickAskRef.current && e.target instanceof Node && quickAskRef.current.contains(e.target)) {
        return;
      }
      if (e.target instanceof Element && e.target.closest('.ordisTriggerBtn')) {
        return;
      }
      requestCloseQuickAsk();
    };
    const onWindowBlur = () => {
      if (Date.now() - quickAskOpenedAtRef.current < 260) return;
      requestCloseQuickAsk();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    if (isDesktopMode) {
      window.addEventListener('blur', onWindowBlur);
    }
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener('pointerdown', onPointerDown, true);
      if (isDesktopMode) {
        window.removeEventListener('blur', onWindowBlur);
      }
    };
  }, [quickAskOpen, isDesktopMode, requestCloseQuickAsk]);

  useEffect(() => {
    if (dragging) {
      setQuickAskDiscardConfirm(false);
      setQuickAskOpen(false);
    }
  }, [dragging]);

  const handleSubmitQuickAsk = () => {
    const trimmed = quickAskText.trim();
    setQuickAskDiscardConfirm(false);
    setQuickAskOpen(false);
    setQuickAskText('');
    if (trimmed) {
      onOpenAssistant('copilot', trimmed, true);
    } else {
      onOpenAssistant('copilot');
    }
  };

  const handleExpandFullOrdis = () => {
    const draft = quickAskText.trim();
    setQuickAskDiscardConfirm(false);
    setQuickAskOpen(false);
    setQuickAskText('');
    if (draft) {
      onOpenAssistant('copilot', draft, false);
    } else {
      onOpenAssistant('copilot');
    }
  };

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

  const handleResetPosition = () => {
    const next: OrdisStoredState = {
      ...defaultOrdisState(),
      appearance: readStoredOrdisState().appearance,
    };
    setStored(next);
    writeStoredOrdisState(next);
    if (isDesktopMode) {
      const def = defaultDesktopPetPosition(desktopMonitorsRef.current, PET_SIZE);
      setDesktopPos(def);
      writeDesktopPetPos(def);
    }
    setMenuPos(null);
  };

  const handleToggleAppearance = () => {
    setOrdisAppearance(ordisAppearance === 'sentinel' ? 'cephalon' : 'sentinel');
    setMenuPos(null);
  };

  const handleHideOrdis = () => {
    setMenuPos(null);
    setQuickAskOpen(false);
    setBubble(null);
    setHovered(false);
    const next: OrdisStoredState = {
      ...stored,
      appearance: readStoredOrdisState().appearance,
      hidden: true,
    };
    setStored(next);
    writeStoredOrdisState(next);
    onHiddenChange(true);
  };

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

  const hasReaction = reaction !== null;
  const showHoverChip =
    hovered && !dragging && !drawerOpen && menuPos === null && !quickAskOpen && !hasReaction;

  const desktopFrame = useMemo(() => {
    if (!isDesktopMode) return null;
    const anchor = desktopPos ?? defaultDesktopPetPosition(desktopMonitors, PET_SIZE);
    return computeOrdisFloatWindowFrame({
      petX: anchor.petX,
      petY: anchor.petY,
      monitors: desktopMonitors,
      petSize: PET_SIZE,
      showHoverChip,
      hasBubble: bubble !== null || activeAlert !== null,
      hasReaction,
      hasMenu: menuPos !== null,
      hasQuickAsk: quickAskOpen,
      hasQuickAskConfirm: quickAskDiscardConfirm,
      dragging,
    });
  }, [
    isDesktopMode,
    desktopPos,
    desktopMonitors,
    showHoverChip,
    bubble,
    activeAlert,
    hasReaction,
    menuPos,
    quickAskOpen,
    quickAskDiscardConfirm,
    dragging,
  ]);

  if (desktopFrame) {
    posRef.current = { x: desktopFrame.petLocalX, y: desktopFrame.petLocalY };
  }

  useEffect(() => {
    if (!quickAskOpen) {
      pendingQuickAskFocusRef.current = false;
    }
    if (!isDesktopMode || !desktopFrame || desktopMonitors.length === 0 || hidden) return;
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
    const sig = `${desktopFrame.windowX},${desktopFrame.windowY},${desktopFrame.windowPhysW},${desktopFrame.windowPhysH}`;
    if (lastSentBoundsRef.current === sig) {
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
    void invoke('ordis_float_set_bounds', {
      x: desktopFrame.windowX,
      y: desktopFrame.windowY,
      width: desktopFrame.windowPhysW,
      height: desktopFrame.windowPhysH,
    })
      .then(() => {
        if (shouldFocusQuickAsk) {
          focusQuickAskAfterBounds();
        }
      })
      .catch(() => {
        if (shouldFocusQuickAsk) {
          focusQuickAskAfterBounds();
        }
      });
  }, [isDesktopMode, desktopFrame, desktopMonitors.length, hidden, quickAskOpen]);

  if (hidden || typeof document === 'undefined') {
    return null;
  }

  const isDocked = !dragging && stored.dockedEdge !== 'none';
  const hasRelicAdvice = bubble?.kind === 'relic';
  const mood = hasRelicAdvice
    ? 'ready'
    : resolveOrdisMood({
        assistantBusy,
        glitchActive,
        happyActive,
        hovered,
        dragging,
        docked: isDocked && !hasReaction,
        triggeredNowCount: todoSummary.triggeredNowCount,
        readyNowCount: todoSummary.readyNowCount,
      });

  const isOnRightHalf = desktopFrame
    ? desktopFrame.isOnRightHalf
    : activePos.x + PET_SIZE / 2 >= viewport.width / 2;
  const bubbleBelow = desktopFrame ? desktopFrame.bubbleBelow : activePos.y < 168;

  const statusText = assistantBusy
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
        : quickAskShortcut === 'double_shift'
          ? L('Ordis · 点击或双击 Shift 提问', 'Ordis · Click or 2×Shift')
          : quickAskShortcut === 'alt_space'
            ? L('Ordis · 点击或 Alt+Space 提问', 'Ordis · Click or Alt+Space')
            : quickAskShortcut === 'ctrl_shift_space'
              ? L('Ordis · 点击或 Ctrl+Shift+Space', 'Ordis · Click or Ctrl+Shift+Space')
              : L('Ordis · 点击快速提问', 'Ordis · Click to ask');

  const rootStyle: CSSProperties = desktopFrame
    ? { transform: `translate3d(${desktopFrame.petLocalX}px, ${desktopFrame.petLocalY}px, 0)` }
    : { transform: `translate3d(${activePos.x}px, ${activePos.y}px, 0)` };
  const resolvedMenuPos = desktopFrame ? desktopFrame.menuLocalPos : menuPos;

  const patrolSlideStyle: CSSProperties =
    !reduced && (patrolOffset.dx !== 0 || patrolOffset.dy !== 0)
      ? { transform: `translate3d(${patrolOffset.dx}px, ${patrolOffset.dy}px, 0)` }
      : {};

  const rootClassName = [
    'ordisPetRoot',
    dragging ? 'is-dragging' : '',
    hovered ? 'is-hovered' : '',
    drawerOpen ? 'is-drawer-open' : '',
    menuPos !== null ? 'is-menu-open' : '',
    quickAskOpen ? 'is-quick-ask-open' : '',
    bubble !== null ? 'has-bubble' : '',
    hasReaction ? 'has-reaction' : '',
    !reduced && behavior !== 'none' ? `is-behavior-${behavior}` : '',
    reduced ? 'is-reduced' : '',
    !dragging && stored.dockedEdge === 'left' ? 'is-docked-left' : '',
    !dragging && stored.dockedEdge === 'right' ? 'is-docked-right' : '',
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

  return createPortal(
    <>
      <div
        className={rootClassName}
        style={rootStyle}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
      >
        {/* Real-Time Trade & Resource Rolling Balance Capsule */}
        <OrdisReactionCapsule
          reaction={!dragging && !drawerOpen ? reaction : null}
          en={en}
          reduced={reduced}
          alignRight={isOnRightHalf}
          below={bubbleBelow}
          onDismiss={dismissReaction}
          onPauseChange={setReactionPaused}
        />

        {/* Dedicated Non-Blocking Subscription Alert Bubble (inserts cleanly without interrupting active chats or Quick Ask) */}
        <AnimatePresence>
          {activeAlert && !dragging && (
            <m.div
              key={`alert-${activeAlert.id}`}
              className={
                `ordisBubble ordisAlertBubble is-accent-${activeAlert.accent}` +
                (isOnRightHalf ? ' is-align-right' : ' is-align-left') +
                (bubbleBelow ? ' is-below' : '') +
                (activeAlert.clickable ? ' is-clickable' : '')
              }
              role="status"
              aria-live="polite"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: bubbleBelow ? -8 : 8, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: bubbleBelow ? -4 : 4, scale: 0.97 }}
              transition={
                reduced
                  ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
                  : { duration: 0.18, ease: MOTION_EASE.outExpo }
              }
              onMouseEnter={() => setAlertPaused(true)}
              onMouseLeave={() => setAlertPaused(false)}
              onClick={() => {
                if (activeAlert.clickable) {
                  handleOpenAlertTarget(activeAlert);
                }
              }}
            >
              <div className="ordisBubbleHeader">
                <span className="ordisCommsHeaderLeft">
                  <BellRing size={12} className="ordisAlertIcon" aria-hidden="true" />
                  <span className="ordisVoiceBars" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="ordisBubbleTag">{activeAlert.tag}</span>
                </span>
                <button
                  type="button"
                  className="ordisBubbleClose"
                  aria-label={L('关闭通知播报', 'Dismiss alert')}
                  onClick={e => {
                    e.stopPropagation();
                    dismissCurrentAlert();
                  }}
                >
                  <X size={11} />
                </button>
              </div>
              {activeAlert.title && <div className="ordisAlertTitle">{activeAlert.title}</div>}
              {activeAlert.body && <p className="ordisBubbleBody">{activeAlert.body}</p>}
              {(activeAlert.clickable || alertQueue.length > 1) && (
                <div className="ordisAlertFooter">
                  {activeAlert.clickable && (
                    <span className="ordisBubbleActionHint">
                      {L('点击查看详情 →', 'Click to view →')}
                    </span>
                  )}
                  {alertQueue.length > 1 && (
                    <span className="ordisAlertQueueControls">
                      <span className="ordisAlertQueueCount">
                        {L(`另有 ${alertQueue.length - 1} 条`, `${alertQueue.length - 1} more`)}
                      </span>
                      <button
                        type="button"
                        className="ordisAlertNextBtn"
                        onClick={e => {
                          e.stopPropagation();
                          dismissCurrentAlert();
                        }}
                      >
                        {L('下一条', 'Next')}
                      </button>
                    </span>
                  )}
                </div>
              )}
            </m.div>
          )}
        </AnimatePresence>

        {/* Holographic Comms Bubble */}
        <AnimatePresence>
          {bubble && !dragging && !hasReaction && !hasActiveAlert && (
            <m.div
              key={bubble.id}
              className={
                'ordisBubble' +
                (isOnRightHalf ? ' is-align-right' : ' is-align-left') +
                (bubbleBelow ? ' is-below' : '') +
                (bubble.kind === 'ready' || bubble.kind === 'relic' ? ' is-ready' : '') +
                (bubble.kind === 'scan' ? ' is-scan' : '') +
                (bubble.kind === 'farm' ? ' is-farm' : '') +
                (bubble.kind === 'lore' ? ' is-lore' : '') +
                (bubble.kind === 'glitch' || bubble.heavyGlitch ? ' is-glitch' : '') +
                (bubble.clickableTodo || bubble.actionKind ? ' is-clickable' : '')
              }
              role="status"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: bubbleBelow ? -6 : 6, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: bubbleBelow ? -4 : 4, scale: 0.98 }}
              transition={
                reduced
                  ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
                  : { duration: 0.18, ease: MOTION_EASE.outExpo }
              }
              onMouseEnter={() => setBubblePaused(true)}
              onMouseLeave={() => setBubblePaused(false)}
              onClick={() => {
                if (bubble.actionKind === 'routine') {
                  dismissBubble();
                  onOpenAssistant('routine');
                } else if (bubble.clickableTodo || bubble.actionKind === 'todo') {
                  dismissBubble();
                  onOpenAssistant('todo');
                }
              }}
            >
              <div className="ordisBubbleHeader">
                <span className="ordisCommsHeaderLeft">
                  <span className="ordisVoiceBars" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <span className="ordisBubbleTag">
                    {bubble.kind === 'relic'
                      ? L('ORDIS · 开核桃推荐', 'ORDIS · RELIC PICK')
                      : bubble.kind === 'ready'
                        ? L('ORDIS · 目标就绪', 'ORDIS · GOAL READY')
                        : 'ORDIS'}
                  </span>
                </span>
                <button
                  type="button"
                  className="ordisBubbleClose"
                  aria-label={L('关闭气泡', 'Dismiss message')}
                  onClick={e => {
                    e.stopPropagation();
                    dismissBubble();
                  }}
                >
                  <X size={11} />
                </button>
              </div>
              <p className="ordisBubbleBody">
                {bubble.quip.text}
                {bubble.quip.glitchText && (
                  <span className="ordisGlitchInline">{bubble.quip.glitchText}</span>
                )}
                {bubble.quip.afterGlitchText}
              </p>
              {(bubble.actionLabel || bubble.clickableTodo) && (
                <div className="ordisBubbleActionHint">
                  {bubble.actionLabel ?? L('点击查看目标清单 →', 'Click to open Todo →')}
                </div>
              )}
            </m.div>
          )}
        </AnimatePresence>

        {/* Hover Status Pill & Quick Mini-Actions */}
        <AnimatePresence>
          {showHoverChip && (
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
                  <ListChecks size={13} />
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
                  <PictureInPicture2 size={13} />
                </button>
              </span>
            </m.div>
          )}
        </AnimatePresence>

        {/* Dock Half-Tuck + Patrol Drift + Levitation Wrapper + Interactive Ordis Trigger */}
        <div className="ordisDockSlide">
          <div className="ordisPatrolSlide" style={patrolSlideStyle}>
            <div className="ordisFloatBody">
              <OrdisReactionFx
                reaction={!dragging && !drawerOpen ? reaction : null}
                en={en}
                reduced={reduced}
              />
              <OrdisTelemetryFx
                mode={!dragging ? (telemetryFx?.mode ?? null) : null}
                accent={telemetryFx?.accent}
                reduced={reduced}
                nonce={telemetryFx?.nonce}
              />
              <button
                type="button"
                className="ordisTriggerBtn"
                aria-label={L(
                  'Ordis 悬浮助手：点击对话，双击互动，拖动定位，右键更多菜单',
                  'Cephalon Ordis Assistant: click to chat, double-click to poke, drag to move, right-click for menu',
                )}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={e => finishDrag(e, false)}
                onPointerCancel={e => finishDrag(e, true)}
                onContextMenu={handleContextMenu}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    if (quickAskOpenRef.current) {
                      requestCloseQuickAsk();
                    } else {
                      openQuickAsk();
                    }
                  } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                    e.preventDefault();
                    openContextMenuAt(activePos.x, activePos.y);
                  }
                }}
              >
                <OrdisAvatar
                  size={62}
                  mood={mood}
                  appearance={ordisAppearance}
                  reactionKind={reaction?.kind ?? null}
                  look={look}
                  blinking={blinking}
                  reduced={reduced}
                  facing={facing}
                  behavior={behavior}
                  dragInertia={dragInertia}
                  flightVelocity={flightVelocity}
                  diveTiltOverride={diveTiltOverride}
                  turnXOverride={turnXOverride}
                  spinNonce={spinNonce}
                />
                {todoSummary.triggeredNowCount > 0 && (
                  <span
                    className="ordisReadyBadge"
                    aria-label={L(
                      `${todoSummary.triggeredNowCount} 项窗口已开启`,
                      `${todoSummary.triggeredNowCount} live windows`,
                    )}
                  >
                    {todoSummary.triggeredNowCount > 99 ? '99+' : todoSummary.triggeredNowCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Claude-Style Floating Quick Ask Input Bar */}
      <AnimatePresence>
        {quickAskOpen && !dragging && (
          <m.div
            key="ordis-quick-ask"
            ref={quickAskRef}
            className={'ordisQuickAsk' + (isOnRightHalf ? ' is-left-of-pet' : ' is-right-of-pet')}
            role="dialog"
            aria-label={L('Ordis 快速提问', 'Quick Ask Ordis')}
            style={
              desktopFrame
                ? { left: desktopFrame.quickAskLocalPos.x, top: desktopFrame.quickAskLocalPos.y }
                : {
                    left: Math.max(
                      12,
                      Math.min(
                        isOnRightHalf ? activePos.x - 364 - 12 : activePos.x + PET_SIZE + 12,
                        viewport.width - 364 - 12,
                      ),
                    ),
                    top: Math.max(
                      TOP_OFFSET,
                      Math.min(
                        activePos.y + Math.round((PET_SIZE - (quickAskDiscardConfirm ? 148 : 98)) / 2),
                        viewport.height - (quickAskDiscardConfirm ? 156 : 106),
                      ),
                    ),
                  }
            }
            initial={
              reduced
                ? { opacity: 0 }
                : { opacity: 0, x: isOnRightHalf ? 8 : -8, scale: 0.97 }
            }
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={
              reduced
                ? { opacity: 0 }
                : { opacity: 0, x: isOnRightHalf ? 6 : -6, scale: 0.98 }
            }
            transition={
              reduced
                ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
                : { duration: 0.16, ease: MOTION_EASE.outExpo }
            }
          >
            <div className="ordisQuickAskRow">
              <input
                ref={quickAskInputRef}
                type="text"
                className="ordisQuickAskInput"
                placeholder={L('快速问 Ordis…', 'Ask Ordis anything…')}
                value={quickAskText}
                onChange={e => {
                  setQuickAskText(e.target.value);
                  if (quickAskDiscardConfirm) setQuickAskDiscardConfirm(false);
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    handleSubmitQuickAsk();
                  }
                }}
              />
              <button
                type="button"
                className="ordisQuickAskSendBtn"
                aria-label={L('发送给 Ordis', 'Send to Ordis')}
                title={L('发送并进入对话 (Enter)', 'Send & open chat (Enter)')}
                onClick={handleSubmitQuickAsk}
              >
                <ArrowUp size={15} strokeWidth={2.3} />
              </button>
            </div>
            {quickAskDiscardConfirm ? (
              <div className="ordisQuickAskConfirm" role="alertdialog" aria-label={L('放弃输入确认', 'Discard draft confirmation')}>
                <span className="ordisQuickAskConfirmText">
                  {L('是否放弃本次键入内容？', 'Discard your unsent input?')}
                </span>
                <div className="ordisQuickAskConfirmBtns">
                  <button
                    type="button"
                    className="ordisQuickAskKeepBtn"
                    onClick={keepEditingQuickAsk}
                  >
                    {L('继续编辑', 'Keep')}
                  </button>
                  <button
                    type="button"
                    className="ordisQuickAskDiscardBtn"
                    onClick={confirmDiscardQuickAsk}
                  >
                    {L('放弃', 'Discard')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="ordisQuickAskFooter">
                <span className="ordisQuickAskHint">
                  {L('Enter 发送 · 点空白收起', 'Enter send · Click outside to close')}
                </span>
                <div className="ordisQuickAskActions">
                  <button
                    type="button"
                    className="ordisQuickAskActionBtn"
                    onClick={handleExpandFullOrdis}
                    title={L('打开完整 Ordis 工作台', 'Open full Ordis workspace')}
                  >
                    <ArrowUpRight size={12} />
                    <span>{L('完整对话', 'Open')}</span>
                  </button>
                  <button
                    type="button"
                    className="ordisQuickAskCloseBtn"
                    aria-label={L('关闭快速提问', 'Close quick ask')}
                    onClick={requestCloseQuickAsk}
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>
            )}
          </m.div>
        )}
      </AnimatePresence>

      {/* Right-Click Orokin Glass Context Menu */}
      <AnimatePresence>
        {menuPos && (
          <m.div
            key="ordis-context-menu"
            ref={menuRef}
            className="ordisMenu"
            role="menu"
            aria-label={L('奥迪斯快捷菜单', 'Ordis quick actions')}
            style={resolvedMenuPos ? { left: resolvedMenuPos.x, top: resolvedMenuPos.y } : undefined}
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: -3 }}
            transition={
              reduced
                ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
                : { duration: 0.15, ease: MOTION_EASE.outExpo }
            }
          >
            <div className="ordisMenuHeader">
              <OrdisAvatar size={20} mood={mood} appearance={ordisAppearance} reduced={true} />
              <span>{L('Ordis · 快捷操作', 'CEPHALON ORDIS')}</span>
            </div>

            <button
              type="button"
              role="menuitem"
              className="ordisMenuItem"
              onClick={() => {
                setMenuPos(null);
                onOpenAssistant('copilot');
              }}
            >
              <MessageSquare size={14} />
              <span>{L('打开 Ordis', 'Open Ordis')}</span>
              <span className="ordisMenuShortcut">Ctrl+Shift+A</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="ordisMenuItem"
              onClick={() => {
                setMenuPos(null);
                onOpenAssistant('routine');
              }}
            >
              <CalendarCheck2 size={14} />
              <span>{L('日常与周常推荐', 'Daily & Weekly Routine')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="ordisMenuItem"
              onClick={() => {
                setMenuPos(null);
                onOpenAssistant('todo');
              }}
            >
              <ListChecks size={14} />
              <span>{L('目标清单', 'Todo List')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="ordisMenuItem"
              onClick={() => void handleToggleHud()}
            >
              <PictureInPicture2 size={14} />
              <span>
                {hudOpen
                  ? L('隐藏置顶 Todo 浮窗', 'Hide Pinned Todo HUD')
                  : L('置顶 Todo 浮窗', 'Show Pinned Todo HUD')}
              </span>
              <span className="ordisMenuShortcut">Alt+Shift+T</span>
            </button>

            <div className="ordisMenuDivider" role="separator" />

            <button
              type="button"
              role="menuitem"
              className="ordisMenuItem"
              onClick={() => {
                setMenuPos(null);
                speakIdleChatter(undefined, true);
              }}
            >
              <Radio size={14} />
              <span>{L('随机唠一句 / 讲个冷笑话', 'Say something random')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="ordisMenuItem"
              onClick={() => {
                setMenuPos(null);
                triggerPokeGlitch();
              }}
            >
              <Sparkles size={14} />
              <span>{L('戳一下 Ordis', 'Poke Ordis')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="ordisMenuItem"
              onClick={handleToggleAppearance}
            >
              <RefreshCw size={14} />
              <span>
                {ordisAppearance === 'sentinel'
                  ? L('切换外观：经典方块', 'Switch to Classic Cube')
                  : L('切换外观：守护形态', 'Switch to Sentinel Body')}
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="ordisMenuItem"
              onClick={handleResetPosition}
            >
              <RotateCcw size={14} />
              <span>{L('复位位置', 'Reset Position')}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              className="ordisMenuItem is-muted"
              onClick={handleHideOrdis}
            >
              <EyeOff size={14} />
              <span>{L('隐藏悬浮 Ordis', 'Hide Floating Ordis')}</span>
            </button>
          </m.div>
        )}
      </AnimatePresence>
    </>,
    document.body,
  );
}
