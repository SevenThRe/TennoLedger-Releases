import {
  EyeOff,
  ListChecks,
  MessageSquare,
  PictureInPicture2,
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
import { listen } from '@tauri-apps/api/event';
import { native } from './api';
import { useEscapeHandler } from './escapeStack';
import { MOTION_DURATIONS, MOTION_EASE } from './motionModel';
import { useMotion } from './MotionProvider';
import OrdisAvatar from './OrdisAvatar';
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
import { useOrdisAppearance } from './useOrdisAppearance';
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
const MENU_ESTIMATED_H = 300;
const RELIC_ADVICE_DURATION_MS = 14_000;
const MAX_QUIP_HISTORY = 8;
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

type BubbleState = {
  id: number;
  kind: 'poke' | 'glitch' | 'ready' | 'relic';
  quip: OrdisQuip;
  clickableTodo: boolean;
};

type TriggeredEventDetail = {
  count?: number;
  title?: string;
};

type Props = {
  hidden: boolean;
  onHiddenChange: (hidden: boolean) => void;
  drawerOpen: boolean;
  assistantBusy: boolean;
  lastAssistantCompletedAt: number;
  todoSummary: TodoSummaryCounts;
  collection: LiveCollection | null;
  accountScope: string;
  onOpenAssistant: (tab?: 'copilot' | 'todo') => void;
};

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
  const [bubble, setBubble] = useState<BubbleState | null>(null);
  const [reaction, setReaction] = useState<OrdisReactionEvent | null>(null);
  const [reactionPaused, setReactionPaused] = useState(false);
  const [menuPos, setMenuPos] = useState<OrdisPosition | null>(null);
  const [hudOpen, setHudOpen] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const glitchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const happyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const bubbleTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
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
    return () => {
      window.removeEventListener(ORDIS_STATE_SYNC_EVENT, onStateSync);
      window.removeEventListener('storage', onStorage);
    };
  }, [onHiddenChange]);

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

  // Clear all Tier 2 autonomous behaviors when Reduce Motion, hidden, drag, drawer, or menu activates.
  useEffect(() => {
    if (reduced || hidden || dragging || drawerOpen || menuPos !== null) {
      stopBehavior();
    }
  }, [reduced, hidden, dragging, drawerOpen, menuPos, stopBehavior]);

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

  // Listen for deterministic behavior trigger events (for testing & keyboard/menu shortcuts; strictly Tier 2 gated).
  useEffect(() => {
    if (hidden || reduced) return;
    const onBehaviorEvent = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (typeof detail === 'string' && VALID_BEHAVIORS.has(detail as OrdisBehavior)) {
        const requested = detail as OrdisBehavior;
        if (requested !== 'doze') {
          lastInteractionAtRef.current = Date.now();
        }
        startBehavior(requested);
      }
    };
    window.addEventListener(ORDIS_BEHAVIOR_EVENT, onBehaviorEvent);
    return () => window.removeEventListener(ORDIS_BEHAVIOR_EVENT, onBehaviorEvent);
  }, [hidden, reduced, startBehavior]);

  const showBubble = useCallback(
    (
      kind: 'poke' | 'glitch' | 'ready' | 'relic',
      quip: OrdisQuip,
      durationMs: number,
      clickableTodo = false,
    ) => {
      clearTimeout(bubbleTimerRef.current);
      setBubble({
        id: Date.now() + quipSeedRef.current,
        kind,
        quip,
        clickableTodo,
      });
      bubbleTimerRef.current = setTimeout(() => {
        setBubble(null);
      }, durationMs);
    },
    [],
  );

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
    const onTodoTriggered = (event: Event) => {
      wakeIfDozing();
      const detail = (event as CustomEvent<TriggeredEventDetail>).detail;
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
    window.addEventListener(ORDIS_TRIGGERED_EVENT, onTodoTriggered);
    return () => window.removeEventListener(ORDIS_TRIGGERED_EVENT, onTodoTriggered);
  }, [hidden, en, showBubble, wakeIfDozing]);

  // Autonomous idle desktop-pet behavior scheduler (Tier 2 — strictly paused when hidden, reduced, busy, or backgrounded).
  const isDockedForScheduler = !dragging && stored.dockedEdge !== 'none';
  const hasReactionForScheduler = reaction !== null;
  const hasRelicAdviceForScheduler = bubble?.kind === 'relic';
  useEffect(() => {
    if (
      hidden ||
      reduced ||
      drawerOpen ||
      dragging ||
      menuPos !== null ||
      hasReactionForScheduler ||
      hasRelicAdviceForScheduler ||
      assistantBusy ||
      glitchActive ||
      happyActive ||
      isDockedForScheduler ||
      behavior !== 'none'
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
        const nextIdle = pickNextIdleBehavior(
          lastIdleBehaviorRef.current,
          behaviorSeedRef.current + Math.floor(Math.random() * 4),
        );
        startBehavior(nextIdle);
      }, delay);
    };

    const onVisibility = () => {
      clearTimeout(timerId);
      if (document.visibilityState === 'visible') {
        scheduleNext();
      } else {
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
    drawerOpen,
    dragging,
    menuPos,
    hasReactionForScheduler,
    hasRelicAdviceForScheduler,
    assistantBusy,
    glitchActive,
    happyActive,
    isDockedForScheduler,
    behavior,
    startBehavior,
    stopBehavior,
  ]);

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
    return () => window.removeEventListener(ORDIS_PREVIEW_REACTION_EVENT, onPreviewReaction);
  }, [hidden, playReaction]);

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

  // Reconcile live collection snapshots (scope-isolated, anti-double-fire, 15s Kuva/Aya combo aggregator).
  useEffect(() => {
    if (!collection) {
      baselineRef.current = null;
      pendingDedupeRef.current = null;
      comboRef.current = null;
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
    if (result.reaction) {
      playReaction(result.reaction);
    }
  }, [collection, accountScope, playReaction]);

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
      clearTimeout(reactionTimerRef.current);
      clearTimeout(reactionGlitchTimerRef.current);
      clearTimeout(dragDecayTimerRef.current);
      clearBehaviorTimers();
      broadcastOrdisLiveReaction(null);
    };
  }, [clearBehaviorTimers]);

  const handleMouseEnter = () => {
    clearTimeout(hoverLeaveTimerRef.current);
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
    wakeIfDozing();
    setMenuPos(null);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragSessionRef.current = {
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
    };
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
      clearTimeout(dragDecayTimerRef.current);
      dragDecayTimerRef.current = setTimeout(() => {
        setDragInertia(ZERO_ORDIS_DRAG_INERTIA);
      }, 110);
    }
  };

  const finishDrag = (e: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;
    dragSessionRef.current = null;
    clearTimeout(dragDecayTimerRef.current);
    setDragInertia(ZERO_ORDIS_DRAG_INERTIA);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (session.moved) {
      setDragging(false);
      setDragPos(null);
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

    // Disambiguate single-click (open Command Center) vs double-click (poke glitch easter egg).
    if (e.detail >= 2) {
      clearTimeout(clickTimerRef.current);
      triggerPokeGlitch();
      return;
    }

    clearTimeout(clickTimerRef.current);
    clickTimerRef.current = setTimeout(() => {
      onOpenAssistant('copilot');
    }, 175);
  };

  const openContextMenuAt = (clientX: number, clientY: number) => {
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
    setMenuPos(null);
  };

  const handleToggleAppearance = () => {
    setOrdisAppearance(ordisAppearance === 'sentinel' ? 'cephalon' : 'sentinel');
    setMenuPos(null);
  };

  const handleHideOrdis = () => {
    setMenuPos(null);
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

  if (hidden || typeof document === 'undefined') {
    return null;
  }

  const isDocked = !dragging && stored.dockedEdge !== 'none';
  const hasReaction = reaction !== null;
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

  const isOnRightHalf = activePos.x + PET_SIZE / 2 >= viewport.width / 2;
  const bubbleBelow = activePos.y < 168;
  const showHoverChip = hovered && !dragging && !drawerOpen && menuPos === null && !hasReaction;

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
        : L('Ordis · 点击对话', 'Ordis · Click to chat');

  const rootStyle: CSSProperties = {
    transform: `translate3d(${activePos.x}px, ${activePos.y}px, 0)`,
  };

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

        {/* Holographic Comms Bubble */}
        <AnimatePresence>
          {bubble && !dragging && !hasReaction && (
            <m.div
              key={bubble.id}
              className={
                'ordisBubble' +
                (isOnRightHalf ? ' is-align-right' : ' is-align-left') +
                (bubbleBelow ? ' is-below' : '') +
                (bubble.kind === 'ready' || bubble.kind === 'relic' ? ' is-ready' : '') +
                (bubble.kind === 'glitch' ? ' is-glitch' : '')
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
              onClick={() => {
                if (bubble.clickableTodo) {
                  setBubble(null);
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
                        : bubble.kind === 'glitch'
                          ? L('ORDIS // 杂波脉冲', 'ORDIS // STATIC')
                          : L('CEPHALON ORDIS', 'CEPHALON ORDIS')}
                  </span>
                </span>
                <button
                  type="button"
                  className="ordisBubbleClose"
                  aria-label={L('关闭气泡', 'Dismiss message')}
                  onClick={e => {
                    e.stopPropagation();
                    setBubble(null);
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
              </p>
              {bubble.clickableTodo && (
                <div className="ordisBubbleActionHint">
                  {L('点击查看目标清单 →', 'Click to open Todo →')}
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
                    onOpenAssistant('copilot');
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

      {/* Right-Click Orokin Glass Context Menu */}
      <AnimatePresence>
        {menuPos && (
          <m.div
            key="ordis-context-menu"
            ref={menuRef}
            className="ordisMenu"
            role="menu"
            aria-label={L('奥迪斯快捷菜单', 'Ordis quick actions')}
            style={{ left: menuPos.x, top: menuPos.y }}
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
