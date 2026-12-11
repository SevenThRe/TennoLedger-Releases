import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from '../api';
import {
  clampDesktopPetPosition,
  defaultDesktopPetPosition,
  pickMonitorForPoint,
  pickMonitorForWindowRect,
  type OrdisDesktopPosition,
  type OrdisFloatWindowFrame,
  type ScreenMonitorWorkArea,
} from '../ordisFloatModel';
import { fetchJsonCached } from '../staticDataCache';
import { buildObservedQuoteBanterLine } from '../assistant/styleCorpusModel';
import {
  hydrateStyleObserverOnStartup,
  subscribeOrdisQuoteObserved,
} from '../assistant/styleRuntime';
import {
  COMPANION_SHOWCASE_ACTIONS,
  companionHasBuiltInPortal,
  getCompanionBehaviorProfile,
  pickCompanionMicroIdleBehavior,
  type CompanionShowcaseActionId,
} from '../companionPetRegistryModel';
import {
  PERCH_DETACH_HEADROOM_RATIO,
  computeActiveWindowAvoidanceOffset,
  computeDesktopFlingBounds,
  type DesktopWindowRect,
} from '../ordisFloatPhysicsModel';
import { computeOrdisSwoopFrame, resolveSwoopDurationMs, type OrdisPropKind } from '../ordisRiveModel';
import {
  BEHAVIOR_DURATIONS_MS,
  NATIVE_ORDIS_SPEAK_EVENT,
  ORDIS_BEHAVIOR_EVENT,
  ORDIS_SPEAK_EVENT,
  ORDIS_TRIGGERED_EVENT,
  ZERO_ORDIS_DRAG_INERTIA,
  clampOrdisPosition,
  computeOrdisDragInertia,
  computePatrolOffset,
  parseOrdisSpeakPayload,
  pickNextIdleBehavior,
  pickOrdisQuip,
  positionToOrdisRatios,
  resolveOrdisFacing,
  resolvePokeReaction,
  type OrdisAppearance,
  type OrdisBehavior,
  type OrdisDragInertia,
  type OrdisFacing,
  type OrdisPosition,
  type OrdisQuip,
  type OrdisStoredState,
} from '../ordisModel';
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
} from '../ordisReactionModel';
import {
  ORDIS_TELEMETRY_FX_DURATION_MS,
  type OrdisAlertAccent,
  type OrdisTelemetryFxMode,
} from '../OrdisTelemetryFx';
import { playOrdisSound } from '../ordisAudio';
import {
  PLAYER_DEFEAT_COMFORT_WINDOW_MS,
  buildAutonomousShowPlan,
  evaluateLateNightOrSessionCare,
  evaluatePlayerDefeatReaction,
  parsePlayerDefeatPayload,
  pickAutonomousShow,
  type OrdisAutonomousMood,
  type OrdisAutonomousShowKind,
} from '../ordisAutonomyModel';
import {
  NATIVE_ORDIS_DIRECTOR_EVENT,
  ORDIS_DIRECTOR_EVENT,
  parseOrdisDirectorCue,
  type OrdisDirectorCue,
  type OrdisDirectorMood,
} from '../ordisDirectorModel';
import {
  ORDIS_FOUNDRY_PREVIEW_EVENT,
  buildFoundryOfficialNameMap,
  formatFoundryReadyBatchMessage,
  reconcileFoundryCompletions,
  selectFoundryPreviewNotices,
  selectPrimaryFoundryNotice,
  type FoundryCatalogItemLike,
  type FoundryOfficialNameEntry,
  type FoundryPreviewSelection,
  type FoundryWatcherState,
  type OrdisFoundryReadyNotice,
} from '../ordisFoundryModel';
import type { PendingRecipeMeta } from '../pendingFoundryModel';
import type { OrdisFoundryPreferences } from '../ordisFoundryModel';
import type { OrdisVoicePrefs } from '../ordisVoiceModel';
import { speakOrdisText } from '../ordisVoiceRuntime';
import {
  DEFAULT_ORDIS_MOTION_INTERVAL_MIN,
  ORDIS_IDLE_CHATTER_TRIGGER_EVENT,
  computeEdgeRoamTarget,
  computeVoidPortalTarget,
  createActivityCompletedScanEvent,
  createArbitrationCompletedQuip,
  createRivenOpenedQuip,
  detectTelemetryScanEvent,
  evaluateInventoryDropHighlight,
  extractTelemetryBaseline,
  formatOrdisWorldNotice,
  normalizeMotionIntervalMinutes,
  pickOrdisIdleChatter,
  pickVoidPortalArrivalQuip,
  resolveAutonomousMotionDelayMs,
  resolveIdleChatterDelayMs,
  resolveInnerMonologueThresholdBoost,
  resolveProactiveSpeechCooldownMs,
  type OrdisIdleCategory,
  type OrdisIdleChatterPreferences,
  type OrdisTelemetryBaseline,
  type OrdisTelemetryScanEvent,
  type OrdisWorldAlertItem,
} from '../ordisIdleChatterModel';
import {
  NATIVE_ORDIS_EMOTION_UPDATED_EVENT,
  ORDIS_EMOTION_UPDATED_EVENT,
  getLastOrbiterShipLog,
  listOrdisMemories,
  loadOrdisEmotionState,
  recordOrdisEmotionEvent,
  recordOrdisEpisode,
} from '../assistant/memoryRuntime';
import { evaluateAndNotifyActiveGoals } from '../assistant/goalRuntime';
import type { GoalLiveWorldSummary } from '../ordisGoalModel';
import type { CaptureStatus } from '../arbitrationRunModel';
import {
  createArbitrationCoPilotState,
  evaluateArbitrationLiveMilestone,
  evaluateTradeWhisperAdvice,
  parseTradeWhisperPayload,
  type ArbitrationCoPilotState,
} from '../ordisCoPilotModel';
import {
  computeGameplaySessionMinutes,
  createGameplaySessionTracker,
  evaluateInterruptibility,
  parseGameMissionStatePayload,
  updateGameplaySessionTracker,
  type DesktopInterruptibilitySnapshot,
  type GameMissionPhase,
  type GameplaySessionTracker,
  type ProactivePriority,
} from '../ordisInterruptibilityModel';
import type { InnerMonologueTriggerKind } from '../ordisInnerMonologueModel';
import {
  fetchDesktopInterruptibility,
  runInnerMonologueEvaluation,
} from '../ordisInnerMonologueRuntime';
import type { OrdisEmotionState } from '../ordisEmotionModel';
import { NATIVE_IDLE_CHATTER_TRIGGER_EVENT } from '../useOrdisIdlePrefs';
import { noticeForScope, type WorldNotice, type WorldStatus } from '../worldModel';
import { broadcastOrdisLiveReaction } from '../useOrdisReactionPrefs';
import type { OrdisQuipPack, OrdisReactionPreferences } from '../ordisReactionModel';
import type { InventorySet } from '../inventorySetsModel';
import { craftingNames } from '../itemNames';
import { isOverlayItemFavorited, isOverlayRewardVaulted } from '../overlayModel';
import {
  formatOrdisTradeWhisperCallout,
  parseTradeWhisperDetected,
  resolveTradeWhisperItem,
} from '../tradeWhisperOverlayModel';
import { cachedRewardQuote, rewardQuote } from '../priceService';
import type { useMarketPrices } from '../useMarketPrices';
import type { Relic } from '../relicModel';
import {
  FORMA_BLUEPRINT_ID,
  buildIntactChanceMap,
  buildIntactChanceRangeMap,
  collectParentBlueprintIds,
  isRelicRewardInFoundry,
  mergeRelicRewardPrices,
  rankRelicRewardChoices,
  type IntactChanceRange,
  type LiveRewardQuoteLike,
  type RelicRewardCandidate,
} from '../relicRewardAdvisorModel';
import { isInventoryAvailable } from '../resourceDemand';
import { rewardPrices } from '../rewardPrices';
import type { LiveCollection } from '../useCollectionSnapshot';
import type { TodoSummaryCounts } from '../useTodos';
import {
  ORDIS_LIVE_SELECTION_EVENT,
  detectClipboardCompanionHint,
  evaluateAfkPresenceTransition,
  type DesktopEnvironmentPrefs,
  type DesktopEnvironmentSnapshot,
  type LiveUiSelectionContext,
} from '../desktopEnvironmentModel';
import {
  fetchDesktopEnvironmentSnapshot,
  getLiveUiSelection,
  recordCompanionUtterance,
} from '../useDesktopEnvironmentPrefs';
import type { AssistantImageAttachment } from '../assistantClient';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_PROFILES_STORAGE_KEY,
  getActiveAssistantProfile,
  parseStoredAssistantConfigStore,
  validateAssistantConfig,
} from '../assistantConfigModel';
import {
  TOP_OFFSET,
  VIEWPORT_MARGIN,
  readStoredOrdisState,
  writeDesktopPetPos,
  writeStoredOrdisState,
} from './useOrdisFloatSync';
import type {
  DragSessionState,
  PerchedWalkState,
  PerchedWindowState,
} from './useOrdisPointerPhysics';

export const RELIC_ADVICE_DURATION_MS = 14_000;
export const MAX_QUIP_HISTORY = 8;
export const MAX_IDLE_CHATTER_HISTORY = 18;
export const DOZE_IDLE_THRESHOLD_MS = 180_000;
export const DOZE_NAP_MIN_MS = 35_000;
export const DOZE_NAP_MAX_MS = 55_000;
export const POKE_ESCALATION_WINDOW_MS = 7_000;
export const ZERO_PATROL = { dx: 0, dy: 0 };
export const AMBIENT_EVENT_TTL_MS = 5 * 60_000;
export const MAX_AMBIENT_EVENTS = 6;

const DEFERRED_WHISPER_TTL_MS = 5 * 60_000;
const DEFERRED_NOTICE_TTL_MS = 20 * 60_000;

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
  'idle_glitch',
  'prop_juggle',
  'prop_dunk',
  'screen_bonk',
  'relic_crack',
  'scanner_sweep',
  'shawzin_jam',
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
  intactChanceRanges: Record<string, IntactChanceRange>;
};

let relicAdvisorStaticPromise: Promise<RelicAdvisorStaticData> | null = null;

function loadRelicAdvisorStaticData(): Promise<RelicAdvisorStaticData> {
  if (!relicAdvisorStaticPromise) {
    relicAdvisorStaticPromise = Promise.all([
      fetchJsonCached<{ items?: AdvisorCatalogItem[] }>('/catalog.json').catch(() => null),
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
      const intactChanceRanges = buildIntactChanceRangeMap(relics);
      if (items.size === 0) {
        relicAdvisorStaticPromise = null;
      }
      return { items, sets, slugs, ducats, intactChances, intactChanceRanges };
    });
  }
  return relicAdvisorStaticPromise;
}

export type RecentAmbientEventKind =
  | 'trade'
  | 'rare_drop'
  | 'defeat'
  | 'arbitration'
  | 'foundry'
  | 'physical_poke'
  | 'physical_fling'
  | 'mission'
  | 'custom';

export type RecentAmbientEvent = {
  kind: RecentAmbientEventKind;
  summary: string;
  atMs: number;
};

export type BubbleKind =
  | 'poke'
  | 'glitch'
  | 'ready'
  | 'relic'
  | 'scan'
  | 'foundry'
  | 'goal'
  | 'whisper'
  | 'copilot'
  | OrdisIdleCategory;

export type BubbleState = {
  id: number;
  kind: BubbleKind;
  quip: OrdisQuip;
  clickableTodo: boolean;
  actionKind?: 'routine' | 'todo' | 'foundry';
  actionLabel?: string;
  copyText?: string;
  copyLabel?: string;
  suggestedPrompt?: string;
  heavyGlitch?: boolean;
  foundryNotice?: OrdisFoundryReadyNotice;
  foundryPreview?: FoundryPreviewSelection;
  durationMs: number;
};

type DeferredProactiveNotice = {
  priority: ProactivePriority;
  expiresAtMs: number;
  kind: BubbleKind;
  quip: OrdisQuip;
  durationMs: number;
  clickableTodo?: boolean;
  copyText?: string;
  copyLabel?: string;
  speakText?: string;
};

type TriggeredEventDetail = {
  count?: number;
  title?: string;
};

function deferredNoticeExpiresAt(kind: BubbleKind, nowMs: number): number {
  return nowMs + (kind === 'whisper' ? DEFERRED_WHISPER_TTL_MS : DEFERRED_NOTICE_TTL_MS);
}

function pruneExpiredDeferredNotices(
  queue: DeferredProactiveNotice[],
  nowMs: number,
): DeferredProactiveNotice[] {
  return queue.filter(n => n.expiresAtMs > nowMs);
}

export type UseOrdisAutonomousDirectorParams = {
  isDesktopMode: boolean;
  en: boolean;
  enRef: MutableRefObject<boolean>;
  hidden: boolean;
  hiddenRef: MutableRefObject<boolean>;
  reduced: boolean;
  reducedRef: MutableRefObject<boolean>;
  blockedByDrawer: boolean;
  drawerOpenRef: MutableRefObject<boolean>;
  assistantBusy: boolean;
  lastAssistantCompletedAt: number;
  accountScope: string;
  ordisAppearance: OrdisAppearance;
  ordisAppearanceRef: MutableRefObject<OrdisAppearance>;
  idlePrefs: OrdisIdleChatterPreferences;
  idlePrefsRef: MutableRefObject<OrdisIdleChatterPreferences>;
  reactionPrefsRef: MutableRefObject<OrdisReactionPreferences>;
  aiQuipPackRef: MutableRefObject<OrdisQuipPack | null>;
  foundryPrefsRef: MutableRefObject<OrdisFoundryPreferences>;
  envPrefs: DesktopEnvironmentPrefs;
  envPrefsRef: MutableRefObject<DesktopEnvironmentPrefs>;
  envSnapshotRef: MutableRefObject<DesktopEnvironmentSnapshot | null>;
  voicePrefsRef: MutableRefObject<OrdisVoicePrefs>;
  worldStatusRef: MutableRefObject<WorldStatus | null>;
  collection: LiveCollection | null;
  collectionRef: MutableRefObject<LiveCollection | null>;
  todoSummary: TodoSummaryCounts;
  todoSummaryRef: MutableRefObject<TodoSummaryCounts>;
  priceSnapshot: ReturnType<typeof useMarketPrices>['snapshot'];
  priceSnapshotRef: MutableRefObject<ReturnType<typeof useMarketPrices>['snapshot']>;
  activeAssistantConfigRef: MutableRefObject<ReturnType<typeof getActiveAssistantProfile>>;
  hasSavedAssistantKeyRef: MutableRefObject<boolean>;
  assistantKeyCheckLoadedRef: MutableRefObject<boolean>;
  dragging: boolean;
  isDocked: boolean;
  isPerchedOnWindow: boolean;
  setIsPerchedOnWindow: Dispatch<SetStateAction<boolean>>;
  menuPos: OrdisPosition | null;
  quickAskOpen: boolean;
  quickAskOpenRef: MutableRefObject<boolean>;
  pendingImagesRef: MutableRefObject<AssistantImageAttachment[]>;
  setPendingImages: Dispatch<SetStateAction<AssistantImageAttachment[]>>;
  activePosX: number;
  viewportWidth: number;
  viewportRef: MutableRefObject<{ width: number; height: number }>;
  posRef: MutableRefObject<OrdisPosition>;
  petSizeRef: MutableRefObject<number>;
  storedRef: MutableRefObject<OrdisStoredState>;
  setStored: Dispatch<SetStateAction<OrdisStoredState>>;
  desktopMonitorsRef: MutableRefObject<ScreenMonitorWorkArea[]>;
  desktopPosRef: MutableRefObject<OrdisDesktopPosition | null>;
  setDesktopPos: Dispatch<SetStateAction<OrdisDesktopPosition | null>>;
  desktopFrameRef: MutableRefObject<OrdisFloatWindowFrame | null>;
  desktopFrameIsOnRightHalf: boolean | undefined;
  setFacing: Dispatch<SetStateAction<OrdisFacing>>;
  setDragInertia: Dispatch<SetStateAction<OrdisDragInertia>>;
  setFlightVelocity: Dispatch<SetStateAction<{ vx: number; vy: number } | null>>;
  setDiveTiltOverride: Dispatch<SetStateAction<number | null>>;
  setTurnXOverride: Dispatch<SetStateAction<number | null>>;
  emotionState: OrdisEmotionState;
  setEmotionState: Dispatch<SetStateAction<OrdisEmotionState>>;
  perchedWindowRef: MutableRefObject<PerchedWindowState | null>;
  perchedWalkRef: MutableRefObject<PerchedWalkState>;
  dragSessionRef: MutableRefObject<DragSessionState | null>;
  edgeRoamRafRef: MutableRefObject<number>;
  flingRafRef: MutableRefObject<number>;
  onCancelFlingCommitRef: MutableRefObject<(() => void) | null>;
  autonomousMovingRef: MutableRefObject<boolean>;
  lastInteractionAtRef: MutableRefObject<number>;
  lastRoamOrShowAtRef: MutableRefObject<number>;
  behaviorSeedRef: MutableRefObject<number>;
  liveUiSelectionRef: MutableRefObject<LiveUiSelectionContext | null>;
  lastAfkReturnedRef: MutableRefObject<{ minutes: number; atMs: number } | null>;
  animateDesktopPetGlideRef: MutableRefObject<
    (targetX: number, targetY: number, durationMs?: number) => void
  >;
};

export function useOrdisAutonomousDirector(params: UseOrdisAutonomousDirectorParams) {
  const {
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
    priceSnapshot,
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
    activePosX,
    viewportWidth,
    viewportRef,
    posRef,
    petSizeRef,
    storedRef,
    setStored,
    desktopMonitorsRef,
    desktopPosRef,
    setDesktopPos,
    desktopFrameRef,
    desktopFrameIsOnRightHalf,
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
  } = params;

  const [blinking, setBlinking] = useState(false);
  const [glitchActive, setGlitchActive] = useState(false);
  const [happyActive, setHappyActive] = useState(false);
  const [smugActive, setSmugActive] = useState(false);
  const [comfortActive, setComfortActive] = useState(false);
  const [directorMoodOverride, setDirectorMoodOverride] = useState<OrdisDirectorMood | null>(null);
  const [directorLookYOverride, setDirectorLookYOverride] = useState<number | null>(null);
  const [autonomousMood, setAutonomousMood] = useState<OrdisAutonomousMood>('idle');
  const [propKind, setPropKind] = useState<OrdisPropKind>(0);
  const [behavior, setBehavior] = useState<OrdisBehavior>('none');
  const behaviorRef = useRef<OrdisBehavior>(behavior);
  behaviorRef.current = behavior;
  const [idleCycleTick, setIdleCycleTick] = useState(0);
  const [behaviorFacing, setBehaviorFacing] = useState<OrdisFacing | null>(null);
  const behaviorFacingRef = useRef<OrdisFacing | null>(behaviorFacing);
  behaviorFacingRef.current = behaviorFacing;
  const [patrolOffset, setPatrolOffset] = useState(ZERO_PATROL);
  const [bubble, setBubble] = useState<BubbleState | null>(null);
  const bubbleRef = useRef<BubbleState | null>(null);
  bubbleRef.current = bubble;
  const [bubblePaused, setBubblePaused] = useState(false);
  const [bubbleCopied, setBubbleCopied] = useState(false);
  const [alertQueue, setAlertQueue] = useState<OrdisWorldAlertItem[]>([]);
  const [alertPaused, setAlertPaused] = useState(false);
  const [telemetryFx, setTelemetryFx] = useState<{
    mode: OrdisTelemetryFxMode;
    accent?: OrdisAlertAccent;
    nonce: number;
  } | null>(null);
  const [reaction, setReaction] = useState<OrdisReactionEvent | null>(null);
  const reactionRef = useRef<OrdisReactionEvent | null>(null);
  reactionRef.current = reaction;
  const lastReactionSnapshotRef = useRef<OrdisReactionEvent | null>(null);
  const [reactionPaused, setReactionPaused] = useState(false);
  const [beatAudioPeak, setBeatAudioPeak] = useState(0);
  const [beatOnsetState, setBeatOnsetState] = useState(false);
  const [mediaPlayingState, setMediaPlayingState] = useState(false);
  const [foundryQueue, setFoundryQueue] = useState<OrdisFoundryReadyNotice[]>([]);

  const emotionStateRef = useRef(emotionState);
  emotionStateRef.current = emotionState;
  const lastAnyBubbleAtRef = useRef(0);
  const welcomedGapScopesRef = useRef<Set<string>>(new Set());
  const recentAmbientEventsRef = useRef<RecentAmbientEvent[]>([]);
  const lastRivenCaptureHashRef = useRef('');
  const afkStateRef = useRef<{ isAfk: boolean; afkStartedAtMs: number | null }>({
    isAfk: false,
    afkStartedAtMs: null,
  });
  const seenClipboardFingerprintsRef = useRef<Set<string>>(new Set());
  const glitchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const happyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const smugTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const comfortTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const directorTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const seenDirectorCueIdsRef = useRef<Set<string>>(new Set());
  const seenSpeakIdsRef = useRef<Set<string>>(new Set());
  const foundryWatcherRef = useRef<FoundryWatcherState | null>(null);
  const foundryCatalogRef = useRef<{
    catalog: FoundryCatalogItemLike[];
    catalogById: Map<string, FoundryCatalogItemLike>;
    meta: PendingRecipeMeta;
    officialNames: Map<string, FoundryOfficialNameEntry>;
  } | null>(null);
  const lastShowKindRef = useRef<OrdisAutonomousShowKind | null>(null);
  const recentDefeatTimestampsRef = useRef<number[]>([]);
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
  const lastRivenReactionAtRef = useRef(0);
  const lastRareDropAtRef = useRef(0);
  const lastCareAtRef = useRef(0);
  const missionPhaseRef = useRef<GameMissionPhase>('orbiter');
  const desktopInterruptibilityRef = useRef<DesktopInterruptibilitySnapshot | null>(null);
  const gameplayTrackerRef = useRef<GameplaySessionTracker>(createGameplaySessionTracker());
  const deferredProactiveQueueRef = useRef<DeferredProactiveNotice[]>([]);
  const arbCoPilotStateRef = useRef<ArbitrationCoPilotState>(createArbitrationCoPilotState());
  const lastMonologueByKindRef = useRef<Record<string, number>>({});
  const lastAnyProactiveMsRef = useRef(0);
  const proactiveEvalInFlightRef = useRef(false);
  const voidPortalTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reactionGlitchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const behaviorTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const reactionRemainingMsRef = useRef(0);
  const reactionStartedAtRef = useRef(0);
  const baselineRef = useRef<EconomySnapshotBaseline | null>(null);
  const pendingDedupeRef = useRef<PendingTradeDedupeWindow | null>(null);
  const comboRef = useRef<ComboTracker | null>(null);
  const recentQuipHistoryRef = useRef<string[]>([]);
  const lastRelicAdviceSigRef = useRef('');
  const activeRelicRewardsRef = useRef<{
    rewardSession: string;
    cardKey: string;
    startedAtMs: number;
    cards: { itemId?: string | null; text?: string; quantity?: number }[];
    liveQuotes: Record<string, LiveRewardQuoteLike>;
  } | null>(null);
  const recentIdleIdsRef = useRef<string[]>([]);
  const idleChatterSeedRef = useRef(0);
  const lastIdleBehaviorRef = useRef<OrdisBehavior>('none');
  const pokeWindowRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });
  const prevTodoCompletedRef = useRef<number>(todoSummary.completedCount);
  const quipSeedRef = useRef(0);
  const foundryQuipSeedRef = useRef(0);
  const prevCompletedRef = useRef(lastAssistantCompletedAt);

  const activeAlert = alertQueue[0] ?? null;
  const hasActiveAlert = activeAlert !== null;
  const reactionVisible = !dragging && !blockedByDrawer;
  const hasReaction = reaction !== null && reactionVisible;
  const hasActiveAlertRef = useRef(hasActiveAlert);
  hasActiveAlertRef.current = hasActiveAlert;
  const hasReactionRef = useRef(hasReaction);
  hasReactionRef.current = hasReaction;

  const flashGlitch = useCallback((durationMs: number) => {
    clearTimeout(glitchTimerRef.current);
    setGlitchActive(true);
    glitchTimerRef.current = setTimeout(() => setGlitchActive(false), durationMs);
  }, []);

  const flashHappy = useCallback((durationMs: number) => {
    clearTimeout(happyTimerRef.current);
    setHappyActive(true);
    happyTimerRef.current = setTimeout(() => setHappyActive(false), durationMs);
  }, []);

  const flashSmug = useCallback((durationMs: number) => {
    clearTimeout(smugTimerRef.current);
    setSmugActive(true);
    smugTimerRef.current = setTimeout(() => setSmugActive(false), durationMs);
  }, []);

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

  const playTelemetryFx = useCallback(
    (mode: OrdisTelemetryFxMode, accent?: OrdisAlertAccent) => {
      if (reducedRef.current || hiddenRef.current) return;
      clearTimeout(telemetryFxTimerRef.current);
      telemetryFxNonceRef.current += 1;
      setTelemetryFx({ mode, accent, nonce: telemetryFxNonceRef.current });
      telemetryFxTimerRef.current = setTimeout(() => {
        setTelemetryFx(null);
      }, ORDIS_TELEMETRY_FX_DURATION_MS[mode] + 40);
    },
    [hiddenRef, reducedRef],
  );

  const bumpIdleCycle = useCallback(() => {
    setIdleCycleTick(n => n + 1);
  }, []);

  const cancelAutonomousMove = useCallback(() => {
    const wasMoving = autonomousMovingRef.current;
    const wasFlinging = flingRafRef.current !== 0;
    if (edgeRoamRafRef.current) {
      window.cancelAnimationFrame(edgeRoamRafRef.current);
      edgeRoamRafRef.current = 0;
    }
    if (flingRafRef.current) {
      window.cancelAnimationFrame(flingRafRef.current);
      flingRafRef.current = 0;
    }
    const pendingFlingCommit = onCancelFlingCommitRef.current;
    onCancelFlingCommitRef.current = null;
    if (wasFlinging && pendingFlingCommit) {
      pendingFlingCommit();
    }
    for (const id of voidPortalTimersRef.current) {
      clearTimeout(id);
    }
    voidPortalTimersRef.current = [];
    if (wasMoving || wasFlinging) {
      setDragInertia(ZERO_ORDIS_DRAG_INERTIA);
      setBehaviorFacing(null);
    }
    setFlightVelocity(null);
    setDiveTiltOverride(null);
    setTurnXOverride(null);
    autonomousMovingRef.current = false;
    if (wasMoving) {
      bumpIdleCycle();
    }
  }, [
    autonomousMovingRef,
    bumpIdleCycle,
    edgeRoamRafRef,
    flingRafRef,
    onCancelFlingCommitRef,
    setDiveTiltOverride,
    setDragInertia,
    setFlightVelocity,
    setTurnXOverride,
  ]);

  const startBehaviorRef = useRef<(next: OrdisBehavior) => void>(() => {});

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
        next === 'scanner_sweep' ||
        next === 'scan_beam' ||
        next === 'chatter_bob'
      ) {
        lastIdleBehaviorRef.current = next;
      }

      const schedule = (fn: () => void, ms: number) => {
        const id = setTimeout(fn, ms);
        behaviorTimersRef.current.push(id);
      };

      if (next === 'doze') {
        setBehaviorFacing(null);
        setPatrolOffset(ZERO_PATROL);
        if (native && envPrefsRef.current.windowAndPresence) {
          return;
        }
        const napMs =
          DOZE_NAP_MIN_MS + Math.round(Math.random() * (DOZE_NAP_MAX_MS - DOZE_NAP_MIN_MS));
        schedule(() => {
          lastInteractionAtRef.current = Date.now();
          if (
            reducedRef.current ||
            hiddenRef.current ||
            quickAskOpenRef.current ||
            hasReactionRef.current ||
            hasActiveAlertRef.current
          ) {
            stopBehavior();
            return;
          }
          startBehaviorRef.current(Math.random() < 0.5 ? 'startle_wake' : 'look_around');
        }, napMs);
        return;
      }

      if (next === 'spin_joy') {
        setBehaviorFacing(null);
        setPatrolOffset(ZERO_PATROL);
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
        const frame = desktopFrameRef.current;
        const inward: OrdisFacing =
          isDesktopMode && frame
            ? frame.isOnRightHalf
              ? 'left'
              : 'right'
            : posRef.current.x + petSizeRef.current / 2 >= viewportRef.current.width / 2
              ? 'left'
              : 'right';
        const opposite: OrdisFacing = inward === 'left' ? 'right' : 'left';
        setBehaviorFacing(opposite);
        schedule(() => setBehaviorFacing(inward), 1100);
        schedule(() => setBehaviorFacing(opposite), 2200);
        schedule(() => stopBehavior(), BEHAVIOR_DURATIONS_MS.look_around);
        return;
      }

      if (next === 'patrol_hop') {
        const frame = desktopFrameRef.current;
        let patrol: { dx: number; dy: number; facing: OrdisFacing };
        if (isDesktopMode && frame) {
          const safePad = 8;
          const maxLeft = Math.max(0, frame.petLocalX - safePad);
          const maxRight = Math.max(
            0,
            frame.windowLogicalW - (frame.petLocalX + petSizeRef.current) - safePad,
          );
          const maxUp = Math.max(0, frame.petLocalY - safePad);
          const inwardDir = frame.isOnRightHalf ? -1 : 1;
          const maxInward = inwardDir < 0 ? maxLeft : maxRight;
          const dx = Math.round(inwardDir * Math.min(16, maxInward));
          const dy = -Math.round(Math.min(6, maxUp));
          const patrolFacing: OrdisFacing =
            dx < 0 ? 'left' : dx > 0 ? 'right' : frame.isOnRightHalf ? 'left' : 'right';
          patrol = { dx, dy, facing: patrolFacing };
        } else {
          patrol = computePatrolOffset(
            posRef.current.x,
            posRef.current.y,
            viewportRef.current.width,
            viewportRef.current.height,
            petSizeRef.current,
            VIEWPORT_MARGIN,
            TOP_OFFSET,
            32,
          );
        }
        setBehaviorFacing(patrol.facing);
        setPatrolOffset({ dx: patrol.dx, dy: patrol.dy });
        schedule(() => {
          setBehaviorFacing(patrol.facing === 'left' ? 'right' : 'left');
          setPatrolOffset(ZERO_PATROL);
        }, 2100);
        schedule(() => stopBehavior(), BEHAVIOR_DURATIONS_MS.patrol_hop);
        return;
      }

      setBehaviorFacing(null);
      setPatrolOffset(ZERO_PATROL);
      schedule(() => stopBehavior(), BEHAVIOR_DURATIONS_MS[next]);
    },
    [
      clearBehaviorTimers,
      desktopFrameRef,
      envPrefsRef,
      hiddenRef,
      isDesktopMode,
      lastInteractionAtRef,
      petSizeRef,
      posRef,
      quickAskOpenRef,
      reducedRef,
      stopBehavior,
      viewportRef,
    ],
  );
  startBehaviorRef.current = startBehavior;

  const wakeIfDozing = useCallback(() => {
    lastInteractionAtRef.current = Date.now();
    if (behaviorRef.current === 'doze' && !reducedRef.current) {
      startBehavior('startle_wake');
    }
  }, [lastInteractionAtRef, reducedRef, startBehavior]);

  useEffect(() => {
    if (dragging) return;
    if (isDesktopMode && desktopFrameIsOnRightHalf !== undefined) {
      const override = reduced ? null : behaviorFacing;
      setFacing(override ?? (desktopFrameIsOnRightHalf ? 'left' : 'right'));
      return;
    }
    setFacing(prev =>
      resolveOrdisFacing({
        centerX: activePosX + petSizeRef.current / 2,
        viewportW: viewportWidth,
        prevFacing: prev,
        behaviorFacingOverride: reduced ? null : behaviorFacing,
      }),
    );
  }, [
    isDesktopMode,
    desktopFrameIsOnRightHalf,
    activePosX,
    viewportWidth,
    dragging,
    behaviorFacing,
    reduced,
    petSizeRef,
    setFacing,
  ]);

  useEffect(() => {
    if (reduced || hidden || dragging || blockedByDrawer || menuPos !== null) {
      cancelAutonomousMove();
      stopBehavior();
    }
  }, [reduced, hidden, dragging, blockedByDrawer, menuPos, cancelAutonomousMove, stopBehavior]);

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

  useEffect(() => {
    if (lastAssistantCompletedAt <= 0 || lastAssistantCompletedAt === prevCompletedRef.current) {
      return;
    }
    prevCompletedRef.current = lastAssistantCompletedAt;
    lastInteractionAtRef.current = Date.now();
    flashHappy(2600);
  }, [lastAssistantCompletedAt, flashHappy, lastInteractionAtRef]);

  useEffect(() => {
    if (todoSummary.completedCount > prevTodoCompletedRef.current && !hidden && !reduced) {
      lastInteractionAtRef.current = Date.now();
      flashHappy(1400);
      startBehavior('spin_joy');
    }
    prevTodoCompletedRef.current = todoSummary.completedCount;
  }, [todoSummary.completedCount, hidden, reduced, flashHappy, lastInteractionAtRef, startBehavior]);

  const dismissBubble = useCallback(() => {
    clearTimeout(bubbleTimerRef.current);
    bubbleRemainingMsRef.current = 0;
    bubbleStartedAtRef.current = 0;
    setBubblePaused(false);
    setBubble(null);
  }, []);

  const clearBubble = useCallback(() => {
    setBubble(null);
  }, []);

  const showBubble = useCallback(
    (
      kind: BubbleKind,
      quip: OrdisQuip,
      durationMs: number,
      clickableTodo = false,
      extras?: {
        actionKind?: 'routine' | 'todo' | 'foundry';
        actionLabel?: string;
        copyText?: string;
        copyLabel?: string;
        suggestedPrompt?: string;
        heavyGlitch?: boolean;
        foundryNotice?: OrdisFoundryReadyNotice;
        foundryPreview?: FoundryPreviewSelection;
      },
    ) => {
      clearTimeout(bubbleTimerRef.current);
      bubbleRemainingMsRef.current = durationMs;
      bubbleStartedAtRef.current = 0;
      setBubblePaused(false);
      setBubbleCopied(false);
      const bubbleId = Date.now() + quipSeedRef.current;
      lastAnyBubbleAtRef.current = Date.now();
      const fullBubbleText = [quip.text, quip.glitchText ?? '', quip.afterGlitchText ?? '']
        .join('')
        .trim();
      if (fullBubbleText) {
        recordCompanionUtterance({
          id: `bubble-${bubbleId}`,
          kind,
          text: fullBubbleText,
          atMs: Date.now(),
        });
      }
      setBubble({
        id: bubbleId,
        kind,
        quip,
        clickableTodo,
        actionKind: extras?.actionKind,
        actionLabel: extras?.actionLabel,
        copyText: extras?.copyText,
        copyLabel: extras?.copyLabel,
        suggestedPrompt: extras?.suggestedPrompt,
        heavyGlitch: extras?.heavyGlitch,
        foundryNotice: extras?.foundryNotice,
        foundryPreview: extras?.foundryPreview,
        durationMs,
      });
    },
    [],
  );

  const deliverProactiveNotice = useCallback(
    (params: {
      priority: ProactivePriority;
      kind: BubbleKind;
      quip: OrdisQuip;
      durationMs: number;
      clickableTodo?: boolean;
      copyText?: string;
      copyLabel?: string;
      speakText?: string;
      expiresAtMs?: number;
    }): 'shown' | 'audio_only' | 'deferred' | 'suppressed' => {
      const decision = evaluateInterruptibility({
        desktop: desktopInterruptibilityRef.current,
        missionPhase: missionPhaseRef.current,
        priority: params.priority,
        userBusyInUi: quickAskOpenRef.current || drawerOpenRef.current,
      });
      const spokenLine = (
        params.speakText ??
        [params.quip.text, params.quip.glitchText ?? '', params.quip.afterGlitchText ?? ''].join('')
      ).trim();

      if (decision.action === 'suppress_combat' || decision.action === 'suppress_busy') {
        return 'suppressed';
      }
      if (decision.deferUntilOrbiter) {
        deferredProactiveQueueRef.current = [
          ...deferredProactiveQueueRef.current.slice(-4),
          {
            priority: params.priority,
            expiresAtMs: params.expiresAtMs ?? deferredNoticeExpiresAt(params.kind, Date.now()),
            kind: params.kind,
            quip: params.quip,
            durationMs: params.durationMs,
            clickableTodo: params.clickableTodo,
            copyText: params.copyText,
            copyLabel: params.copyLabel,
            speakText: spokenLine,
          },
        ];
        return 'deferred';
      }
      if (decision.allowAudio && voicePrefsRef.current.ttsEnabled && spokenLine) {
        void speakOrdisText(spokenLine, voicePrefsRef.current, enRef.current ? 'en' : 'zh').catch(() => {});
      }
      if (!decision.allowVisualBubble) {
        if (spokenLine) {
          recordCompanionUtterance({
            id: `audio-${Date.now()}-${quipSeedRef.current}`,
            kind: params.kind,
            text: spokenLine,
            atMs: Date.now(),
          });
        }
        return 'audio_only';
      }
      showBubble(params.kind, params.quip, params.durationMs, Boolean(params.clickableTodo), {
        copyText: params.copyText,
        copyLabel: params.copyLabel,
      });
      return 'shown';
    },
    [drawerOpenRef, enRef, quickAskOpenRef, showBubble, voicePrefsRef],
  );

  const evaluateProactiveEventQuip = useCallback(
    async (params: {
      kind: InnerMonologueTriggerKind;
      priority: ProactivePriority;
      title: string;
      detail: string;
      entities?: readonly string[];
      fallbackQuip: OrdisQuip;
    }): Promise<{ quip: OrdisQuip; text: string; suppressed: boolean; audioOnly: boolean }> => {
      const fallbackText = [
        params.fallbackQuip.text,
        params.fallbackQuip.glitchText ?? '',
        params.fallbackQuip.afterGlitchText ?? '',
      ]
        .join('')
        .trim();
      const nowMs = Date.now();
      const bubbleKindForEvent: BubbleKind =
        params.kind === 'foundry_ready'
          ? 'foundry'
          : params.kind === 'goal_triggered'
            ? 'goal'
            : params.kind === 'rare_drop' || params.kind === 'arbitration_milestone'
              ? 'ready'
              : 'weird';
      const enqueueDeferred = () => {
        deferredProactiveQueueRef.current = [
          ...deferredProactiveQueueRef.current.slice(-4),
          {
            priority: params.priority,
            expiresAtMs: deferredNoticeExpiresAt(bubbleKindForEvent, nowMs),
            kind: bubbleKindForEvent,
            quip: params.fallbackQuip,
            durationMs: 8500,
            speakText: fallbackText,
          },
        ];
      };
      const interruptibility = evaluateInterruptibility({
        desktop: desktopInterruptibilityRef.current,
        missionPhase: missionPhaseRef.current,
        priority: params.priority,
        userBusyInUi: quickAskOpenRef.current || drawerOpenRef.current,
      });
      const initialAudioOnly = !interruptibility.allowVisualBubble && interruptibility.allowAudio;
      if (params.kind !== 'foundry_ready') {
        if (
          interruptibility.action === 'suppress_combat' ||
          interruptibility.action === 'suppress_busy' ||
          (!interruptibility.allowVisualBubble && !interruptibility.allowAudio)
        ) {
          return { quip: params.fallbackQuip, text: fallbackText, suppressed: true, audioOnly: false };
        }
        if (interruptibility.deferUntilOrbiter) {
          enqueueDeferred();
          return { quip: params.fallbackQuip, text: fallbackText, suppressed: true, audioOnly: false };
        }
      }
      const globalCooldownMs = resolveProactiveSpeechCooldownMs(idlePrefsRef.current);
      const isAmbientRemark =
        params.priority !== 'critical' &&
        params.priority !== 'high' &&
        params.kind !== 'foundry_ready';
      if (
        isAmbientRemark &&
        lastAnyProactiveMsRef.current > 0 &&
        nowMs - lastAnyProactiveMsRef.current < globalCooldownMs
      ) {
        return { quip: params.fallbackQuip, text: fallbackText, suppressed: true, audioOnly: false };
      }
      const cfg = activeAssistantConfigRef.current;
      if (cfg.proactiveLlmEnabled !== true) {
        if (isAmbientRemark) {
          lastAnyProactiveMsRef.current = nowMs;
        }
        return {
          quip: params.fallbackQuip,
          text: fallbackText,
          suppressed: false,
          audioOnly: initialAudioOnly,
        };
      }
      if (proactiveEvalInFlightRef.current) {
        if (params.kind !== 'foundry_ready') {
          if (params.priority === 'high' || params.priority === 'critical') {
            enqueueDeferred();
          }
          return { quip: params.fallbackQuip, text: fallbackText, suppressed: true, audioOnly: false };
        }
        return {
          quip: params.fallbackQuip,
          text: fallbackText,
          suppressed: false,
          audioOnly: initialAudioOnly,
        };
      }
      proactiveEvalInFlightRef.current = true;
      try {
        let hasKey = hasSavedAssistantKeyRef.current;
        if (!assistantKeyCheckLoadedRef.current) {
          try {
            const runtimeMod = await import('../assistantRuntime');
            const [saved, envMap] = await Promise.all([
              runtimeMod.listSavedAssistantKeyProfiles().catch(() => [] as string[]),
              runtimeMod.listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>),
            ]);
            hasKey = saved.includes(cfg.id) || Boolean(envMap[cfg.id]);
          } catch {
            hasKey = false;
          }
        }
        if (!validateAssistantConfig(cfg, hasKey, '').ok) {
          if (isAmbientRemark) {
            lastAnyProactiveMsRef.current = nowMs;
          }
          return {
            quip: params.fallbackQuip,
            text: fallbackText,
            suppressed: false,
            audioOnly: initialAudioOnly,
          };
        }
        const lang: 'zh' | 'en' = enRef.current ? 'en' : 'zh';
        const memories = await listOrdisMemories({ accountScope, limit: 30 }).catch(() => []);
        const outcome = await runInnerMonologueEvaluation({
          accountScope,
          candidate: {
            id: `${params.kind}-${nowMs}-${quipSeedRef.current}`,
            kind: params.kind,
            priority: params.priority,
            title: params.title,
            detail: params.detail,
            entities: params.entities,
            createdAtMs: nowMs,
          },
          desktop: desktopInterruptibilityRef.current,
          missionPhase: missionPhaseRef.current,
          userBusyInUi: quickAskOpenRef.current || drawerOpenRef.current,
          lastSpokenByKindMs: lastMonologueByKindRef.current,
          lastAnyProactiveMs: lastAnyProactiveMsRef.current,
          minGlobalCooldownMs: isAmbientRemark ? globalCooldownMs : undefined,
          thresholdBoost: resolveInnerMonologueThresholdBoost(idlePrefsRef.current),
          memories,
          emotionState: emotionStateRef.current,
          lang,
          config: cfg,
          profileId: cfg.id,
          hasSavedKey: hasKey,
          nowMs,
          persistEpisode: true,
        });
        const outcomeAudioOnly =
          !outcome.interruptibility.allowVisualBubble && outcome.interruptibility.allowAudio;
        if (!outcome.verdict.speak) {
          if (outcome.verdict.defer && params.kind !== 'foundry_ready') {
            enqueueDeferred();
            return {
              quip: params.fallbackQuip,
              text: fallbackText,
              suppressed: true,
              audioOnly: false,
            };
          }
          const blockedByEnvOrCooldown =
            outcome.interruptibility.action === 'suppress_combat' ||
            outcome.interruptibility.action === 'suppress_busy' ||
            outcome.interruptibility.action === 'defer_to_orbiter' ||
            outcome.verdict.reason === 'kind_cooldown_active' ||
            outcome.verdict.reason === 'global_cooldown_active' ||
            outcome.verdict.reason === 'below_motivation_threshold';
          return {
            quip: params.fallbackQuip,
            text: fallbackText,
            suppressed: blockedByEnvOrCooldown && params.kind !== 'foundry_ready',
            audioOnly: outcomeAudioOnly,
          };
        }
        lastMonologueByKindRef.current[params.kind] = nowMs;
        lastAnyProactiveMsRef.current = nowMs;
        if (outcome.usedLlm && outcome.quip) {
          return {
            quip: outcome.quip,
            text: outcome.text ?? fallbackText,
            suppressed: false,
            audioOnly: outcomeAudioOnly,
          };
        }
        return {
          quip: params.fallbackQuip,
          text: fallbackText,
          suppressed: false,
          audioOnly: outcomeAudioOnly,
        };
      } finally {
        proactiveEvalInFlightRef.current = false;
      }
    },
    [
      accountScope,
      activeAssistantConfigRef,
      assistantKeyCheckLoadedRef,
      drawerOpenRef,
      enRef,
      hasSavedAssistantKeyRef,
      idlePrefsRef,
      quickAskOpenRef,
    ],
  );

  const effectiveBubblePaused =
    bubblePaused || quickAskOpen || dragging || hasReaction || hasActiveAlert;

  useEffect(() => {
    if (quickAskOpen || dragging || hasReaction || hasActiveAlert) {
      setBubblePaused(false);
    }
  }, [quickAskOpen, dragging, hasReaction, hasActiveAlert]);

  useEffect(() => {
    if (!bubble) return;
    if (effectiveBubblePaused) {
      clearTimeout(bubbleTimerRef.current);
      if (bubbleStartedAtRef.current > 0) {
        const elapsed = Math.max(0, Date.now() - bubbleStartedAtRef.current);
        bubbleRemainingMsRef.current = Math.max(1200, bubbleRemainingMsRef.current - elapsed);
        bubbleStartedAtRef.current = 0;
      }
      return;
    }
    bubbleStartedAtRef.current = Date.now();
    const delay = Math.max(500, bubbleRemainingMsRef.current || bubble.durationMs);
    bubbleTimerRef.current = setTimeout(() => {
      dismissBubble();
    }, delay);
    return () => clearTimeout(bubbleTimerRef.current);
  }, [bubble?.id, bubble?.durationMs, effectiveBubblePaused, dismissBubble]);

  const speakIdleChatter = useCallback(
    (forceCategory?: OrdisIdleCategory, ignoreEnabled = false) => {
      const prefs = idlePrefsRef.current;
      if (!ignoreEnabled && !prefs.enabled) return;
      if (!ignoreEnabled) {
        const gate = evaluateInterruptibility({
          desktop: desktopInterruptibilityRef.current,
          missionPhase: missionPhaseRef.current,
          priority: 'low',
          userBusyInUi: quickAskOpenRef.current || drawerOpenRef.current,
        });
        if (!gate.allowVisualBubble) return;
      }
      idleChatterSeedRef.current += 1;
      const seed = idleChatterSeedRef.current + Math.floor(Math.random() * 11);
      const item = pickOrdisIdleChatter({
        prefs: ignoreEnabled && !prefs.enabled ? { ...prefs, enabled: true } : prefs,
        en: enRef.current,
        appearance: ordisAppearanceRef.current,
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
      const wasDozing = behaviorRef.current === 'doze';
      if (wasDozing) {
        lastInteractionAtRef.current = Date.now();
      }
      if (!reducedRef.current) {
        if (item.glitchText) {
          if (wasDozing) {
            startBehavior('startle_wake');
          }
          if (ignoreEnabled) {
            void playOrdisSound('glitch_micro', 'default', ordisAppearanceRef.current);
          }
          flashGlitch(item.heavyGlitch ? 520 : 360);
        } else if (behaviorRef.current === 'none' || wasDozing) {
          startBehavior('chatter_bob');
        }
      } else if (wasDozing) {
        stopBehavior();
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
    [
      collectionRef,
      drawerOpenRef,
      enRef,
      flashGlitch,
      idlePrefsRef,
      lastInteractionAtRef,
      ordisAppearanceRef,
      quickAskOpenRef,
      reducedRef,
      showBubble,
      startBehavior,
      stopBehavior,
      todoSummaryRef,
      worldStatusRef,
    ],
  );

  const triggerTelemetryScan = useCallback(
    (scanEvent: OrdisTelemetryScanEvent) => {
      if (hiddenRef.current) return;
      cancelAutonomousMove();
      void playOrdisSound('scan_complete', 'default', ordisAppearanceRef.current);
      if (!reducedRef.current) {
        playTelemetryFx('scan_complete');
        startBehavior('scan_beam');
        flashHappy(1850);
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
    [
      cancelAutonomousMove,
      flashHappy,
      hiddenRef,
      ordisAppearanceRef,
      playTelemetryFx,
      reducedRef,
      showBubble,
      startBehavior,
    ],
  );

  const startEdgeRoam = useCallback(
    (seed: number): boolean => {
      if (
        reducedRef.current ||
        hiddenRef.current ||
        !idlePrefsRef.current.autonomousMotion ||
        perchedWindowRef.current !== null
      ) {
        return false;
      }
      cancelAutonomousMove();
      const activePet = ordisAppearanceRef.current;
      const durationMs = resolveSwoopDurationMs(activePet);

      if (isDesktopMode) {
        const mons = desktopMonitorsRef.current;
        const anchor = desktopPosRef.current ?? defaultDesktopPetPosition(mons, petSizeRef.current);
        const monitor = pickMonitorForPoint(anchor.petX, anchor.petY, mons);
        const target = computeEdgeRoamTarget({
          petX: anchor.petX,
          petY: anchor.petY,
          monitor,
          petSize: petSizeRef.current,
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
          const frame = computeOrdisSwoopFrame(
            t,
            startLogical,
            targetLogical,
            arcDirX,
            arcDirY,
            activePet,
          );
          const clamped = clampDesktopPetPosition(
            Math.round(frame.x * scale),
            Math.round(frame.y * scale),
            mons,
            petSizeRef.current,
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
            bumpIdleCycle();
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
        petSize: petSizeRef.current,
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
        const frame = computeOrdisSwoopFrame(
          t,
          startPos,
          targetPos,
          arcDirX,
          arcDirY,
          activePet,
        );
        const clamped =
          t >= 1
            ? targetPos
            : clampOrdisPosition(
                frame.x,
                frame.y,
                vp.width,
                vp.height,
                petSizeRef.current,
                0,
                TOP_OFFSET,
              );
        const ratios = positionToOrdisRatios(
          clamped.x,
          clamped.y,
          vp.width,
          vp.height,
          petSizeRef.current,
          VIEWPORT_MARGIN,
          TOP_OFFSET,
        );
        const baseStored = t >= 1 ? readStoredOrdisState() : storedRef.current;
        const nextStored: OrdisStoredState = {
          ...baseStored,
          appearance: ordisAppearanceRef.current,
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
          bumpIdleCycle();
          return;
        }
        edgeRoamRafRef.current = window.requestAnimationFrame(step);
      };
      edgeRoamRafRef.current = window.requestAnimationFrame(step);
      return true;
    },
    [
      autonomousMovingRef,
      bumpIdleCycle,
      cancelAutonomousMove,
      desktopMonitorsRef,
      desktopPosRef,
      edgeRoamRafRef,
      hiddenRef,
      idlePrefsRef,
      isDesktopMode,
      ordisAppearanceRef,
      perchedWindowRef,
      petSizeRef,
      posRef,
      reducedRef,
      setDesktopPos,
      setDiveTiltOverride,
      setDragInertia,
      setFlightVelocity,
      setStored,
      setTurnXOverride,
      storedRef,
      viewportRef,
    ],
  );

  const startVoidPortalBlink = useCallback(
    (seed: number, bypassMotionGate = false, silent = false): boolean => {
      if (
        reducedRef.current ||
        hiddenRef.current ||
        (!bypassMotionGate && !idlePrefsRef.current.autonomousMotion)
      ) {
        return false;
      }
      cancelAutonomousMove();
      perchedWindowRef.current = null;
      setIsPerchedOnWindow(false);
      if (isDesktopMode) {
        void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
      }
      let targetX: number;
      let targetY: number;
      let targetFacing: OrdisFacing;

      if (isDesktopMode) {
        const mons = desktopMonitorsRef.current;
        const anchor = desktopPosRef.current ?? defaultDesktopPetPosition(mons, petSizeRef.current);
        const monitor = pickMonitorForPoint(anchor.petX, anchor.petY, mons);
        const target = computeVoidPortalTarget({
          petX: anchor.petX,
          petY: anchor.petY,
          monitor,
          petSize: petSizeRef.current,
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
          petSize: petSizeRef.current,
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
      const portalAppearance = ordisAppearanceRef.current;
      if (!silent) {
        void playOrdisSound('void_portal_out', 'default', portalAppearance);
      }
      if (!companionHasBuiltInPortal(portalAppearance)) {
        playTelemetryFx('void_portal_out');
      }
      startBehavior('void_portal_out');
      clearBehaviorTimers();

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
            petSizeRef.current,
            VIEWPORT_MARGIN,
            TOP_OFFSET,
          );
          const nextStored: OrdisStoredState = {
            ...readStoredOrdisState(),
            appearance: ordisAppearanceRef.current,
            xRatio: ratios.xRatio,
            yRatio: ratios.yRatio,
            dockedEdge: 'none',
            hidden: false,
          };
          setStored(nextStored);
          writeStoredOrdisState(nextStored);
        }
        setFacing(targetFacing);
        if (!silent) {
          void playOrdisSound('void_portal_in', 'default', ordisAppearanceRef.current);
        }
        if (!companionHasBuiltInPortal(ordisAppearanceRef.current)) {
          playTelemetryFx('void_portal_in');
        }
        startBehavior('void_portal_in');

        const tFinish = setTimeout(() => {
          autonomousMovingRef.current = false;
          bumpIdleCycle();
          if (
            !silent &&
            idlePrefsRef.current.enabled &&
            seed % 3 === 0 &&
            !quickAskOpenRef.current
          ) {
            const quip = pickVoidPortalArrivalQuip(
              enRef.current,
              seed,
              ordisAppearanceRef.current,
            );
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
    [
      autonomousMovingRef,
      bumpIdleCycle,
      cancelAutonomousMove,
      clearBehaviorTimers,
      desktopMonitorsRef,
      desktopPosRef,
      enRef,
      hiddenRef,
      idlePrefsRef,
      isDesktopMode,
      ordisAppearanceRef,
      perchedWindowRef,
      petSizeRef,
      playTelemetryFx,
      posRef,
      quickAskOpenRef,
      reducedRef,
      setDesktopPos,
      setFacing,
      setIsPerchedOnWindow,
      setStored,
      showBubble,
      startBehavior,
      viewportRef,
    ],
  );

  const startAutonomousShow = useCallback(
    (
      forcedBehavior?: OrdisAutonomousShowKind,
      forcedPropKind?: OrdisPropKind,
      suppressBubble = false,
      silentSound = false,
    ): boolean => {
      if (reducedRef.current || hiddenRef.current) return false;
      if (!forcedBehavior) {
        const gate = evaluateInterruptibility({
          desktop: desktopInterruptibilityRef.current,
          missionPhase: missionPhaseRef.current,
          priority: 'low',
          userBusyInUi: quickAskOpenRef.current || drawerOpenRef.current,
        });
        if (!gate.allowAutonomousMotion) return false;
      }
      cancelAutonomousMove();
      behaviorSeedRef.current += 1;
      const seed = behaviorSeedRef.current + Math.floor(Math.random() * 13);
      const activePet = ordisAppearanceRef.current;
      const plan = forcedBehavior
        ? buildAutonomousShowPlan({
            behavior: forcedBehavior,
            snapshot: collectionRef.current,
            en: enRef.current,
            seed,
            forcedPropKind,
            appearance: activePet,
          })
        : pickAutonomousShow({
            snapshot: collectionRef.current,
            lastShow: lastShowKindRef.current,
            roll: Math.random(),
            en: enRef.current,
            seed,
            appearance: activePet,
          });

      lastShowKindRef.current = plan.behavior;
      setPropKind(plan.propKind);
      if (!silentSound) {
        void playOrdisSound(plan.behavior, 'default', activePet);
      }
      startBehavior(plan.behavior);

      if (plan.borrowed) {
        try {
          window.dispatchEvent(
            new CustomEvent('tennoledger-ordis-borrow-currency', {
              detail: {
                key: plan.borrowed.key,
                balance: plan.borrowed.balance,
              },
            }),
          );
        } catch {
          // Ignore non-browser test environments.
        }
        if (isDesktopMode) {
          void emit('ordis-borrow-currency', {
            key: plan.borrowed.key,
            balance: plan.borrowed.balance,
          }).catch(() => {});
        }
      }

      if (!suppressBubble && !quickAskOpenRef.current) {
        quipSeedRef.current += 1;
        showBubble(
          plan.behavior === 'idle_glitch'
            ? 'glitch'
            : plan.behavior === 'scanner_sweep'
              ? 'scan'
              : 'weird',
          plan.quip,
          plan.durationMs,
          false,
        );
      }
      return true;
    },
    [
      behaviorSeedRef,
      cancelAutonomousMove,
      collectionRef,
      drawerOpenRef,
      enRef,
      hiddenRef,
      isDesktopMode,
      ordisAppearanceRef,
      quickAskOpenRef,
      reducedRef,
      showBubble,
      startBehavior,
    ],
  );

  const performShowcaseAction = useCallback(
    (actionId: CompanionShowcaseActionId) => {
      if (reducedRef.current || hiddenRef.current) return;
      lastInteractionAtRef.current = Date.now();
      wakeIfDozing();
      if (actionId === 'spin_joy') {
        cancelAutonomousMove();
        flashHappy(1600);
        startBehavior('spin_joy');
        void playOrdisSound('aya_gain', 'default', ordisAppearanceRef.current);
        if (!quickAskOpenRef.current) {
          quipSeedRef.current += 1;
          const quip = pickOrdisQuip(
            'happy',
            enRef.current,
            { appearance: ordisAppearanceRef.current },
            quipSeedRef.current,
          );
          showBubble('ready', quip, 3600, false);
        }
        return;
      }
      startAutonomousShow(actionId);
    },
    [
      cancelAutonomousMove,
      enRef,
      flashHappy,
      hiddenRef,
      lastInteractionAtRef,
      ordisAppearanceRef,
      quickAskOpenRef,
      reducedRef,
      showBubble,
      startAutonomousShow,
      startBehavior,
      wakeIfDozing,
    ],
  );

  useEffect(() => {
    if (hidden || reduced) return;
    const applyBehavior = (detail: unknown) => {
      if (detail === 'void_portal_blink') {
        lastInteractionAtRef.current = Date.now();
        behaviorSeedRef.current += 1;
        startVoidPortalBlink(behaviorSeedRef.current, true);
        return;
      }
      if (
        detail === 'idle_glitch' ||
        detail === 'prop_juggle' ||
        detail === 'prop_dunk' ||
        detail === 'screen_bonk' ||
        detail === 'relic_crack' ||
        detail === 'scanner_sweep' ||
        detail === 'shawzin_jam'
      ) {
        lastInteractionAtRef.current = Date.now();
        startAutonomousShow(detail);
        return;
      }
      if (
        detail &&
        typeof detail === 'object' &&
        'showcase' in detail &&
        typeof (detail as { showcase?: unknown }).showcase === 'string'
      ) {
        const sc = (detail as { showcase: string }).showcase;
        if (COMPANION_SHOWCASE_ACTIONS.some(item => item.id === sc)) {
          performShowcaseAction(sc as CompanionShowcaseActionId);
          return;
        }
      }
      if (
        detail &&
        typeof detail === 'object' &&
        'behavior' in detail &&
        typeof (detail as { behavior?: unknown }).behavior === 'string'
      ) {
        const obj = detail as { behavior: string; propKind?: number };
        if (
          obj.behavior === 'idle_glitch' ||
          obj.behavior === 'prop_juggle' ||
          obj.behavior === 'prop_dunk' ||
          obj.behavior === 'screen_bonk' ||
          obj.behavior === 'relic_crack' ||
          obj.behavior === 'scanner_sweep' ||
          obj.behavior === 'shawzin_jam'
        ) {
          lastInteractionAtRef.current = Date.now();
          const pk =
            obj.propKind === 0 || obj.propKind === 1 || obj.propKind === 2 || obj.propKind === 3
              ? (obj.propKind as OrdisPropKind)
              : undefined;
          startAutonomousShow(obj.behavior, pk);
          return;
        }
      }
      if (detail === 'turn_demo') {
        lastInteractionAtRef.current = Date.now();
        cancelAutonomousMove();
        clearBehaviorTimers();
        let inward: OrdisFacing;
        if (isDesktopMode) {
          const mons = desktopMonitorsRef.current;
          const anchor = desktopPosRef.current ?? defaultDesktopPetPosition(mons, petSizeRef.current);
          const mon = pickMonitorForPoint(anchor.petX, anchor.petY, mons);
          const scale = mon.scaleFactor || 1;
          inward =
            anchor.petX + (petSizeRef.current * scale) / 2 >= mon.x + mon.width / 2
              ? 'left'
              : 'right';
        } else {
          const vpW = viewportRef.current.width;
          inward = posRef.current.x + petSizeRef.current / 2 >= vpW / 2 ? 'left' : 'right';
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
    startAutonomousShow,
    performShowcaseAction,
    startEdgeRoam,
    startVoidPortalBlink,
    triggerTelemetryScan,
    cancelAutonomousMove,
    clearBehaviorTimers,
    isDesktopMode,
    behaviorSeedRef,
    desktopMonitorsRef,
    desktopPosRef,
    enRef,
    lastInteractionAtRef,
    petSizeRef,
    posRef,
    viewportRef,
  ]);

  const pushAmbientEvent = useCallback((kind: RecentAmbientEventKind, summary: string) => {
    const clean = summary.trim().slice(0, 140);
    if (!clean) return;
    const now = Date.now();
    const fresh = recentAmbientEventsRef.current.filter(e => now - e.atMs <= AMBIENT_EVENT_TTL_MS);
    fresh.push({ kind, summary: clean, atMs: now });
    recentAmbientEventsRef.current = fresh.slice(-MAX_AMBIENT_EVENTS);
  }, []);

  const getRecentAmbientEvents = useCallback((): RecentAmbientEvent[] => {
    const now = Date.now();
    const fresh = recentAmbientEventsRef.current.filter(e => now - e.atMs <= AMBIENT_EVENT_TTL_MS);
    recentAmbientEventsRef.current = fresh;
    return fresh;
  }, []);

  // Load persistent emotion state and greet after >=6h gap
  useEffect(() => {
    let alive = true;
    const normalizedScope = (accountScope ?? '').trim() || 'default';
    const scopeMatches = (incoming: unknown): boolean => {
      if (typeof incoming !== 'string' || !incoming.trim()) return true;
      return incoming.trim() === normalizedScope;
    };

    void loadOrdisEmotionState(accountScope)
      .then(loaded => {
        if (!alive) return;
        setEmotionState(loaded);

        if (
          !welcomedGapScopesRef.current.has(normalizedScope) &&
          loaded.totalTurns > 0 &&
          loaded.lastInteractionMs > 0
        ) {
          const gapHours = (Date.now() - loaded.lastInteractionMs) / 3_600_000;
          if (gapHours >= 6) {
            welcomedGapScopesRef.current.add(normalizedScope);
            const roundedHours = Math.max(6, Math.round(gapHours));
            void recordOrdisEmotionEvent(accountScope, {
              type: 'returning_after_gap',
              gapHours: roundedHours,
            })
              .then(next => {
                if (alive) setEmotionState(next);
              })
              .catch(() => {});

            const shipLog = getLastOrbiterShipLog(accountScope);
            const shipHint = shipLog
              ? enRef.current
                ? shipLog.greetingHintEn || shipLog.headlineEn
                : shipLog.greetingHintZh || shipLog.headlineZh
              : '';
            const welcomeText =
              shipHint.trim() ||
              (enRef.current
                ? `Welcome back to the Orbiter, Operator! ${roundedHours}h since our last briefing — Ordis kept all systems ready.`
                : `欢迎回到轨道飞行器，指挥官！距离上次交流已过 ${roundedHours} 小时，Ordis 一直为您守候在舰桥。`);
            void evaluateProactiveEventQuip({
              kind: 'returning_gap',
              priority: 'normal',
              title: enRef.current ? 'Welcome back to Orbiter' : '欢迎回到轨道飞行器',
              detail: welcomeText,
              fallbackQuip: { text: welcomeText },
            }).then(res => {
              if (!alive || res.suppressed || hiddenRef.current || quickAskOpenRef.current) return;
              deliverProactiveNotice({
                priority: 'normal',
                kind: 'ready',
                quip: res.quip,
                durationMs: 7500,
                speakText: res.text,
              });
            });
          }
        }
      })
      .catch(() => {});

    const onWindowEmotion = (ev: Event) => {
      const detail = (
        ev as CustomEvent<
          { accountScope?: string; state?: OrdisEmotionState } | OrdisEmotionState | undefined
        >
      ).detail;
      if (!detail) {
        void loadOrdisEmotionState(accountScope)
          .then(next => {
            if (alive) setEmotionState(next);
          })
          .catch(() => {});
        return;
      }
      if ('state' in detail && detail.state) {
        if (!scopeMatches(detail.accountScope)) return;
        setEmotionState(detail.state);
        return;
      }
      setEmotionState(detail as OrdisEmotionState);
    };

    window.addEventListener(ORDIS_EMOTION_UPDATED_EVENT, onWindowEmotion);
    const offNativeEmotion = native
      ? listen<Record<string, unknown>>(NATIVE_ORDIS_EMOTION_UPDATED_EVENT, evt => {
          if (!alive || !scopeMatches(evt.payload?.accountScope)) return;
          void loadOrdisEmotionState(accountScope)
            .then(next => {
              if (alive) setEmotionState(next);
            })
            .catch(() => {});
        })
      : null;

    return () => {
      alive = false;
      window.removeEventListener(ORDIS_EMOTION_UPDATED_EVENT, onWindowEmotion);
      void offNativeEmotion?.then(fn => fn()).catch(() => {});
    };
  }, [
    accountScope,
    deliverProactiveNotice,
    enRef,
    evaluateProactiveEventQuip,
    hiddenRef,
    quickAskOpenRef,
    setEmotionState,
  ]);

  const triggerPokeGlitch = useCallback(() => {
    const now = Date.now();
    lastInteractionAtRef.current = now;
    const withinWindow = now - pokeWindowRef.current.lastAt <= POKE_ESCALATION_WINDOW_MS;
    const nextCount = withinWindow ? pokeWindowRef.current.count + 1 : 1;
    pokeWindowRef.current = { count: nextCount, lastAt: now };
    pushAmbientEvent('physical_poke', `Operator poked Ordis (${nextCount}x combo)`);
    void recordOrdisEmotionEvent(accountScope, {
      type: 'physical_poke',
      comboCount: nextCount,
    })
      .then(next => setEmotionState(next))
      .catch(() => {});

    const poke = resolvePokeReaction(nextCount, ordisAppearanceRef.current);
    quipSeedRef.current += 1;
    const quip = pickOrdisQuip(
      poke.quipKind,
      en,
      { appearance: ordisAppearanceRef.current },
      quipSeedRef.current,
    );

    if (!reduced) {
      if (poke.moodOverride === 'glitch') {
        stopBehavior();
        flashGlitch(poke.durationMs);
      } else {
        if (poke.moodOverride === 'smug') {
          flashSmug(Math.max(1600, poke.durationMs));
        } else if (poke.moodOverride === 'happy') {
          flashHappy(Math.max(1200, poke.durationMs));
        }
        if (poke.behavior !== 'none') {
          startBehavior(poke.behavior);
        }
        if (poke.moodOverride === 'smug') {
          void playOrdisSound('alert', 'default', ordisAppearanceRef.current);
        } else if (poke.behavior === 'idle_glitch') {
          void playOrdisSound('idle_glitch', 'default', ordisAppearanceRef.current);
        }
      }
    }

    showBubble(poke.moodOverride === 'glitch' ? 'glitch' : 'poke', quip, 4500, false);
  }, [
    accountScope,
    en,
    flashGlitch,
    flashHappy,
    flashSmug,
    lastInteractionAtRef,
    ordisAppearanceRef,
    pushAmbientEvent,
    reduced,
    setEmotionState,
    showBubble,
    startBehavior,
    stopBehavior,
  ]);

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

  const hasReactionForScheduler = reaction !== null;
  const hasRelicAdviceForScheduler = bubble?.kind === 'relic';
  const hasAnyBubbleForScheduler = bubble !== null;

  useEffect(() => {
    if (
      hidden ||
      reduced ||
      blockedByDrawer ||
      dragging ||
      menuPos !== null ||
      quickAskOpen ||
      hasReactionForScheduler ||
      hasRelicAdviceForScheduler ||
      hasActiveAlert ||
      assistantBusy ||
      glitchActive ||
      happyActive ||
      smugActive ||
      comfortActive ||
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
      const useOsPresenceDoze = native && envPrefsRef.current.windowAndPresence;
      const idleMs = Date.now() - lastInteractionAtRef.current;
      if (!useOsPresenceDoze && idleMs >= DOZE_IDLE_THRESHOLD_MS) {
        startBehavior('doze');
        return;
      }
      const calmAnchored = !idlePrefsRef.current.autonomousMotion || isDocked || isPerchedOnWindow;
      const profile = getCompanionBehaviorProfile(ordisAppearanceRef.current);
      const prefRatio =
        normalizeMotionIntervalMinutes(idlePrefsRef.current.motionIntervalMinutes) /
        DEFAULT_ORDIS_MOTION_INTERVAL_MIN;
      const cadenceScale = Math.sqrt(Math.max(0.2, prefRatio)) * (calmAnchored ? 1.25 : 1);
      const [minMicro, maxMicro] = profile.microIdleIntervalMs;
      const microWait = Math.round(
        (minMicro + Math.random() * Math.max(1000, maxMicro - minMicro)) * cadenceScale,
      );
      const legacyCap = resolveAutonomousMotionDelayMs(
        idlePrefsRef.current,
        calmAnchored,
        Math.random(),
      );
      const randomWait = Math.min(microWait, legacyCap);
      const timeUntilDoze = useOsPresenceDoze
        ? randomWait
        : Math.max(2000, DOZE_IDLE_THRESHOLD_MS - idleMs);
      const delay = Math.min(randomWait, timeUntilDoze);
      timerId = setTimeout(() => {
        if (!alive || document.visibilityState !== 'visible') return;
        const now = Date.now();
        if (
          !(native && envPrefsRef.current.windowAndPresence) &&
          now - lastInteractionAtRef.current >= DOZE_IDLE_THRESHOLD_MS
        ) {
          startBehavior('doze');
          return;
        }
        behaviorSeedRef.current += 1;
        const seed = behaviorSeedRef.current + Math.floor(Math.random() * 7);
        const activeProfile = getCompanionBehaviorProfile(ordisAppearanceRef.current);
        const [minRoam, maxRoam] = activeProfile.roamIntervalMs;
        const roamDueMs = Math.round(
          (minRoam + ((seed % 11) / 10) * Math.max(2000, maxRoam - minRoam)) * cadenceScale,
        );
        const roamDue = now - lastRoamOrShowAtRef.current >= roamDueMs;

        if (!idlePrefsRef.current.autonomousMotion || isDocked || isPerchedOnWindow) {
          if (roamDue && Math.random() < 0.34) {
            lastRoamOrShowAtRef.current = now;
            if (startAutonomousShow(undefined, undefined, true, true)) {
              return;
            }
          }
          const anchoredMicro = pickCompanionMicroIdleBehavior(
            ordisAppearanceRef.current,
            lastIdleBehaviorRef.current,
            seed,
            { anchored: true, roll: Math.random() },
          );
          if (anchoredMicro === 'look_around' && seed % 2 === 0) {
            setAutonomousMood('curious');
          }
          startBehavior(anchoredMicro);
          return;
        }

        if (roamDue) {
          lastRoamOrShowAtRef.current = now;
          const roamRoll = Math.random();
          if (roamRoll < 0.36 && startAutonomousShow(undefined, undefined, true, true)) {
            return;
          }
          const preferPortal = Math.random() < activeProfile.portalRoamBias;
          if (preferPortal) {
            if (startVoidPortalBlink(seed, false, true) || startEdgeRoam(seed)) {
              return;
            }
          } else if (startEdgeRoam(seed) || startVoidPortalBlink(seed, false, true)) {
            return;
          }
        }

        const nextMicro = pickCompanionMicroIdleBehavior(
          ordisAppearanceRef.current,
          lastIdleBehaviorRef.current,
          seed,
          { anchored: false, roll: Math.random() },
        );
        if (nextMicro === 'look_around' && seed % 2 === 0) {
          setAutonomousMood('curious');
        } else if (seed % 5 === 0) {
          setAutonomousMood(
            pickNextIdleBehavior(lastIdleBehaviorRef.current, seed) === 'look_around'
              ? 'curious'
              : 'happy',
          );
        }
        startBehavior(nextMicro);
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
    idlePrefs.motionIntervalMinutes,
    blockedByDrawer,
    dragging,
    menuPos,
    quickAskOpen,
    hasReactionForScheduler,
    hasRelicAdviceForScheduler,
    hasActiveAlert,
    assistantBusy,
    glitchActive,
    happyActive,
    smugActive,
    comfortActive,
    isDocked,
    isPerchedOnWindow,
    envPrefs.windowAndPresence,
    ordisAppearance,
    behavior,
    idleCycleTick,
    startBehavior,
    startAutonomousShow,
    stopBehavior,
    cancelAutonomousMove,
    startEdgeRoam,
    startVoidPortalBlink,
    autonomousMovingRef,
    behaviorSeedRef,
    envPrefsRef,
    idlePrefsRef,
    lastInteractionAtRef,
    lastRoamOrShowAtRef,
    ordisAppearanceRef,
  ]);

  useEffect(() => {
    if (reduced || autonomousMood === 'idle') {
      if (reduced && autonomousMood !== 'idle') {
        setAutonomousMood('idle');
      }
      return;
    }
    const timerId = setTimeout(() => {
      setAutonomousMood('idle');
    }, 4_500);
    return () => {
      clearTimeout(timerId);
    };
  }, [reduced, autonomousMood]);

  useEffect(() => {
    if (
      hidden ||
      !idlePrefs.enabled ||
      blockedByDrawer ||
      dragging ||
      menuPos !== null ||
      quickAskOpen ||
      hasReactionForScheduler ||
      hasAnyBubbleForScheduler ||
      hasActiveAlert ||
      assistantBusy
    ) {
      return;
    }

    let timerId: ReturnType<typeof setTimeout> | undefined;
    let alive = true;

    const scheduleNext = () => {
      clearTimeout(timerId);
      if (!alive || document.visibilityState !== 'visible') return;
      const targetInterval = resolveIdleChatterDelayMs(idlePrefs, Math.random());
      const sinceLastBubble =
        lastAnyBubbleAtRef.current > 0
          ? Math.max(0, Date.now() - lastAnyBubbleAtRef.current)
          : targetInterval;
      const delay = Math.max(30_000, targetInterval - sinceLastBubble);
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
    idlePrefs,
    idlePrefs.enabled,
    idlePrefs.frequency,
    idlePrefs.chatterIntervalMinutes,
    blockedByDrawer,
    dragging,
    menuPos,
    quickAskOpen,
    hasReactionForScheduler,
    hasAnyBubbleForScheduler,
    hasActiveAlert,
    assistantBusy,
    speakIdleChatter,
  ]);

  const dismissCurrentAlert = useCallback(() => {
    clearTimeout(alertTimerRef.current);
    alertRemainingMsRef.current = 0;
    alertStartedAtRef.current = 0;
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
    [accountScope, enRef],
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
    void playOrdisSound('alert', activeAlert.accent, ordisAppearanceRef.current);
    if (!reducedRef.current) {
      playTelemetryFx('alert_pulse', activeAlert.accent);
      startBehavior('alert_pulse');
    }
    alertRemainingMsRef.current = activeAlert.durationMs;
    alertStartedAtRef.current = 0;
    setAlertPaused(false);
  }, [
    activeAlert?.id,
    activeAlert?.accent,
    activeAlert?.durationMs,
    cancelAutonomousMove,
    ordisAppearanceRef,
    playTelemetryFx,
    reducedRef,
    startBehavior,
  ]);

  const effectiveAlertPaused = alertPaused || dragging;

  useEffect(() => {
    if (dragging) {
      setAlertPaused(false);
    }
  }, [dragging]);

  useEffect(() => {
    if (!activeAlert) return;
    if (effectiveAlertPaused) {
      clearTimeout(alertTimerRef.current);
      if (alertStartedAtRef.current > 0) {
        const elapsed = Math.max(0, Date.now() - alertStartedAtRef.current);
        alertRemainingMsRef.current = Math.max(1400, alertRemainingMsRef.current - elapsed);
        alertStartedAtRef.current = 0;
      }
      return;
    }
    alertStartedAtRef.current = Date.now();
    const delay = Math.max(800, alertRemainingMsRef.current || activeAlert.durationMs);
    alertTimerRef.current = setTimeout(() => {
      dismissCurrentAlert();
    }, delay);
    return () => clearTimeout(alertTimerRef.current);
  }, [activeAlert?.id, activeAlert?.durationMs, effectiveAlertPaused, dismissCurrentAlert]);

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
    const offArb = listen<{
      accountScope?: string;
      runId?: string;
      node?: string;
      missionType?: string;
      durationSec?: number;
      actualVitus?: number | null;
      drones?: number;
      waves?: number;
    }>('ordis-arbitration-completed', event => {
      if (disposed || !event.payload) return;
      const p = event.payload;
      if (p.accountScope && accountScope && p.accountScope !== accountScope) return;
      quipSeedRef.current += 1;
      const text = createArbitrationCompletedQuip(p, enRef.current);
      flashHappy(2600);
      void recordOrdisEmotionEvent(accountScope, {
        type: 'arbitration_win',
        vitusCount: typeof p.actualVitus === 'number' ? p.actualVitus : undefined,
      }).catch(() => {});
      pushAmbientEvent(
        'arbitration',
        `Arbitration completed${p.node ? ` at ${p.node}` : ''}${typeof p.actualVitus === 'number' ? ` (+${p.actualVitus} Vitus)` : ''}`,
      );
      void evaluateProactiveEventQuip({
        kind: 'arbitration_milestone',
        priority: 'normal',
        title: enRef.current ? 'Arbitration run completed' : '仲裁任务结算',
        detail: text,
        entities: p.node ? [p.node] : undefined,
        fallbackQuip: { text },
      }).then(res => {
        if (disposed || res.suppressed || quickAskOpenRef.current) return;
        deliverProactiveNotice({
          priority: 'normal',
          kind: 'ready',
          quip: res.quip,
          durationMs: 8500,
          speakText: res.text,
        });
      });
    });
    const offRivenOpen = listen<{
      accountScope?: string;
      mode?: string;
    }>('game-riven-opened', event => {
      if (disposed || !event.payload) return;
      const p = event.payload;
      if (p.accountScope && accountScope && p.accountScope !== accountScope) return;
      const now = Date.now();
      if (now - lastRivenReactionAtRef.current < 90_000) return;
      lastRivenReactionAtRef.current = now;
      quipSeedRef.current += 1;
      const text = createRivenOpenedQuip(p.mode, enRef.current, quipSeedRef.current);
      void recordOrdisEmotionEvent(accountScope, { type: 'rare_drop' }).catch(() => {});
      pushAmbientEvent('rare_drop', `Opened Riven mod${p.mode ? ` (${p.mode})` : ''}`);
      if (
        p.mode === 'reroll' &&
        native &&
        envPrefsRef.current.visionConsent !== 'off' &&
        hasSavedAssistantKeyRef.current
      ) {
        void invoke<{
          ok?: boolean;
          mime?: string;
          dataBase64?: string;
          width?: number;
          height?: number;
          imageHash?: string;
        }>('capture_warframe_window_image')
          .then(cap => {
            if (disposed || !cap || cap.ok === false || !cap.dataBase64) return;
            if (cap.imageHash && cap.imageHash === lastRivenCaptureHashRef.current) return;
            if (cap.imageHash) lastRivenCaptureHashRef.current = cap.imageHash;
            const mime = cap.mime && cap.mime.startsWith('image/') ? cap.mime : 'image/jpeg';
            const dataUrl = cap.dataBase64.startsWith('data:')
              ? cap.dataBase64
              : `data:${mime};base64,${cap.dataBase64}`;
            const attachment: AssistantImageAttachment = {
              id: `riven-reroll-${Date.now()}`,
              name: `riven-reroll-${cap.width ?? 0}x${cap.height ?? 0}.jpg`,
              mimeType: mime,
              dataUrl,
            };
            if (pendingImagesRef.current.length === 0) {
              setPendingImages([attachment]);
            }
            if (!quickAskOpenRef.current) {
              showBubble(
                'copilot',
                {
                  text: enRef.current
                    ? 'Riven reroll screen captured — want Ordis to compare left vs right stats?'
                    : '检测到紫卡洗点界面并已预抓画面，需要 Ordis 对比左右词条优劣吗？',
                },
                11_000,
                false,
                {
                  suggestedPrompt: enRef.current
                    ? 'Compare the left and right Riven rolls in this screenshot and advise which one to keep.'
                    : '请识别截图中洗卡界面左右两边的紫卡词条，对比哪一边更值得保留。',
                  actionLabel: enRef.current ? 'Compare Riven Rolls →' : '一键对比左右词条 →',
                },
              );
            }
          })
          .catch(() => {});
        return;
      }
      void evaluateProactiveEventQuip({
        kind: 'rare_drop',
        priority: 'normal',
        title: enRef.current ? 'Riven unveiled' : '裂罅紫卡揭开',
        detail: text,
        fallbackQuip: { text },
      }).then(res => {
        if (disposed || res.suppressed || quickAskOpenRef.current) return;
        deliverProactiveNotice({
          priority: 'normal',
          kind: 'weird',
          quip: res.quip,
          durationMs: 7200,
          speakText: res.text,
        });
      });
    });
    return () => {
      disposed = true;
      void offPromise.then(fn => fn()).catch(() => {});
      void offArb.then(fn => fn()).catch(() => {});
      void offRivenOpen.then(fn => fn()).catch(() => {});
    };
  }, [
    hidden,
    accountScope,
    deliverProactiveNotice,
    enRef,
    envPrefsRef,
    evaluateProactiveEventQuip,
    flashHappy,
    hasSavedAssistantKeyRef,
    pendingImagesRef,
    pushAmbientEvent,
    quickAskOpenRef,
    setPendingImages,
    triggerTelemetryScan,
  ]);

  // Poll desktop interruptibility every 15s
  useEffect(() => {
    if (hidden || !native) return;
    let alive = true;
    const pollInterruptibility = async () => {
      const snap = await fetchDesktopInterruptibility();
      if (!alive) return;
      desktopInterruptibilityRef.current = snap;
      const nowMs = Date.now();
      gameplayTrackerRef.current = updateGameplaySessionTracker(gameplayTrackerRef.current, {
        gameRunning: Boolean(snap?.gameRunning),
        missionPhase: missionPhaseRef.current,
        nowMs,
      });
      deferredProactiveQueueRef.current = pruneExpiredDeferredNotices(
        deferredProactiveQueueRef.current,
        nowMs,
      );
      if (
        deferredProactiveQueueRef.current.length > 0 &&
        missionPhaseRef.current === 'orbiter' &&
        !quickAskOpenRef.current &&
        !drawerOpenRef.current &&
        nowMs - lastAnyProactiveMsRef.current >= 90_000
      ) {
        const nextNotice = deferredProactiveQueueRef.current.shift();
        if (nextNotice) {
          const outcomeStatus = deliverProactiveNotice({
            priority: nextNotice.priority,
            kind: nextNotice.kind,
            quip: nextNotice.quip,
            durationMs: nextNotice.durationMs,
            clickableTodo: nextNotice.clickableTodo,
            copyText: nextNotice.copyText,
            copyLabel: nextNotice.copyLabel,
            speakText: nextNotice.speakText,
            expiresAtMs: nextNotice.expiresAtMs,
          });
          if (outcomeStatus === 'shown' || outcomeStatus === 'audio_only') {
            lastAnyProactiveMsRef.current = nowMs;
          }
        }
      }
      if (
        isDesktopMode &&
        idlePrefsRef.current.autonomousMotion &&
        envPrefsRef.current.windowAndPresence &&
        Boolean(snap?.gameRunning) &&
        !perchedWindowRef.current &&
        !hiddenRef.current &&
        !snap?.exclusiveFullscreen &&
        !quickAskOpenRef.current &&
        !drawerOpenRef.current &&
        !dragSessionRef.current &&
        !autonomousMovingRef.current &&
        !flingRafRef.current
      ) {
        const curPos = desktopPosRef.current;
        const mons = desktopMonitorsRef.current;
        if (curPos && curPos.dockedEdge === 'none' && mons.length > 0) {
          const monitor = pickMonitorForPoint(curPos.petX, curPos.petY, mons);
          const scale = monitor && monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
          const petSizePhys = Math.round(petSizeRef.current * scale);
          const boundsInfo = computeDesktopFlingBounds(
            mons,
            curPos.petX,
            curPos.petY,
            petSizeRef.current,
          );
          if (boundsInfo) {
            void invoke<DesktopWindowRect[]>('ordis_float_list_window_edges')
              .then(windows => {
                if (!alive || !Array.isArray(windows) || perchedWindowRef.current) return;
                const fg = windows.find(
                  w => w.isForeground && (w.category === 'warframe' || w.category === 'game'),
                );
                const avoidance = computeActiveWindowAvoidanceOffset(
                  { x: curPos.petX, y: curPos.petY, width: petSizePhys, height: petSizePhys },
                  fg,
                  boundsInfo.bounds,
                );
                if (avoidance.shouldMove) {
                  animateDesktopPetGlideRef.current(avoidance.targetX, avoidance.targetY, 280);
                }
              })
              .catch(() => {});
          }
        }
      }
    };
    void pollInterruptibility();
    const timer = setInterval(() => void pollInterruptibility(), 15_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [
    hidden,
    isDesktopMode,
    deliverProactiveNotice,
    animateDesktopPetGlideRef,
    autonomousMovingRef,
    desktopMonitorsRef,
    desktopPosRef,
    dragSessionRef,
    drawerOpenRef,
    envPrefsRef,
    flingRafRef,
    hiddenRef,
    idlePrefsRef,
    perchedWindowRef,
    petSizeRef,
    quickAskOpenRef,
  ]);

  // Poll Desktop Environment Snapshot every 4s
  useEffect(() => {
    if (!envPrefs.windowAndPresence) {
      perchedWindowRef.current = null;
      setIsPerchedOnWindow(prev => (prev ? false : prev));
      if (isDesktopMode) {
        void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
      }
      afkStateRef.current = { isAfk: false, afkStartedAtMs: null };
    }
    if (!envPrefs.mediaAndBeatSync) {
      setMediaPlayingState(prev => (prev ? false : prev));
      setBeatAudioPeak(prev => (prev === 0 ? prev : 0));
      setBeatOnsetState(prev => (prev ? false : prev));
    }
    if (hidden || !native || (!envPrefs.windowAndPresence && !envPrefs.mediaAndBeatSync)) {
      return;
    }
    let alive = true;
    const pollEnvironment = async () => {
      const snapshot = await fetchDesktopEnvironmentSnapshot({
        includeWindowPerch: envPrefs.windowAndPresence,
        includeMedia: envPrefs.mediaAndBeatSync,
        trackedHwnd: envPrefs.windowAndPresence ? (perchedWindowRef.current?.hwnd ?? null) : null,
      });
      if (!alive || !snapshot) return;
      envSnapshotRef.current = snapshot;

      if (envPrefs.windowAndPresence) {
        const perched = perchedWindowRef.current;
        if (perched && perched.hwnd !== null && isDesktopMode) {
          const tw = snapshot.trackedWindow;
          if (!tw || tw.minimized || !tw.visible) {
            perchedWindowRef.current = null;
            setIsPerchedOnWindow(false);
            void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
          } else if (!dragSessionRef.current && !flingRafRef.current) {
            perched.category = tw.category;
            perchedWalkRef.current.winWidth = tw.width;
            perchedWalkRef.current.winX = tw.x;
            perchedWalkRef.current.winY = tw.y;
            const mons = desktopMonitorsRef.current;
            const monitor = pickMonitorForWindowRect(tw, mons);
            const scale = monitor && monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
            const petSizePhys = Math.round(petSizeRef.current * scale);
            const minTop = monitor ? monitor.y : 0;
            if (tw.y - minTop < Math.round(petSizePhys * PERCH_DETACH_HEADROOM_RATIO)) {
              perchedWindowRef.current = null;
              setIsPerchedOnWindow(false);
              void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
            } else {
              const clampedOffsetX = Math.max(
                8,
                Math.min(perched.offsetX, Math.max(8, tw.width - petSizePhys - 8)),
              );
              const rawX = tw.x + clampedOffsetX;
              const rawY = Math.round(tw.y - petSizePhys);
              const clamped = clampDesktopPetPosition(rawX, rawY, mons, petSizeRef.current);
              const cur = desktopPosRef.current;
              if (!cur || Math.hypot(clamped.petX - cur.petX, clamped.petY - cur.petY) >= 2) {
                animateDesktopPetGlideRef.current(clamped.petX, clamped.petY, 220);
              }
            }
          }
        }

        const nowMs = Date.now();
        const afkTransition = evaluateAfkPresenceTransition({
          prevIsAfk: afkStateRef.current.isAfk,
          prevAfkStartedAtMs: afkStateRef.current.afkStartedAtMs,
          osIdleMs: snapshot.osIdleMs,
          nowMs,
          welcomeBackMinAwayMs: Math.max(
            30 * 60_000,
            idlePrefsRef.current.chatterIntervalMinutes * 60_000,
          ),
        });
        afkStateRef.current = {
          isAfk: afkTransition.isAfk,
          afkStartedAtMs: afkTransition.afkStartedAtMs,
        };
        if (
          afkTransition.shouldDoze &&
          !reducedRef.current &&
          !hiddenRef.current &&
          !quickAskOpenRef.current &&
          !dragSessionRef.current &&
          behaviorRef.current !== 'doze'
        ) {
          startBehavior('doze');
        } else if (!afkTransition.isAfk && behaviorRef.current === 'doze') {
          wakeIfDozing();
        }
        if (afkTransition.returnedAfterMs !== null) {
          const mins = Math.max(1, Math.round(afkTransition.returnedAfterMs / 60_000));
          lastAfkReturnedRef.current = { minutes: mins, atMs: nowMs };
          wakeIfDozing();
          const fallbackWelcome = enRef.current
            ? `Welcome back, Operator! You were away for ${mins} min — Ordis kept watch over the Orbiter.`
            : `欢迎回来，指挥官！您离开了约 ${mins} 分钟，Ordis 一直在舰桥为您值守。`;
          void evaluateProactiveEventQuip({
            kind: 'returning_gap',
            priority: 'normal',
            title: enRef.current ? 'Operator returned to desk' : '指挥官回到桌前',
            detail: fallbackWelcome,
            fallbackQuip: { text: fallbackWelcome },
          }).then(res => {
            if (!alive || res.suppressed || hiddenRef.current || quickAskOpenRef.current) return;
            quipSeedRef.current += 1;
            deliverProactiveNotice({
              priority: 'normal',
              kind: 'ready',
              quip: res.quip,
              durationMs: 7500,
              speakText: res.text,
            });
          });
        }
      }

      if (envPrefs.mediaAndBeatSync) {
        const nextMediaPlaying = Boolean(snapshot.mediaPlaying);
        const nextPeak =
          typeof snapshot.audioPeak === 'number' && Number.isFinite(snapshot.audioPeak)
            ? snapshot.audioPeak
            : 0;
        const nextOnset = Boolean(snapshot.beatOnset);
        setMediaPlayingState(prev => (prev === nextMediaPlaying ? prev : nextMediaPlaying));
        setBeatAudioPeak(prev => {
          const prevActive = prev > 0.08;
          const nextActive = nextPeak > 0.08;
          if (!prevActive && !nextActive && !nextMediaPlaying) return prev;
          return prevActive === nextActive && Math.abs(prev - nextPeak) < 0.02 ? prev : nextPeak;
        });
        setBeatOnsetState(prev => (prev === nextOnset ? prev : nextOnset));
      }
    };
    void pollEnvironment();
    const timer = setInterval(() => void pollEnvironment(), 4_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [
    hidden,
    envPrefs.windowAndPresence,
    envPrefs.mediaAndBeatSync,
    isDesktopMode,
    animateDesktopPetGlideRef,
    deliverProactiveNotice,
    desktopMonitorsRef,
    desktopPosRef,
    dragSessionRef,
    enRef,
    envSnapshotRef,
    evaluateProactiveEventQuip,
    flingRafRef,
    hiddenRef,
    idlePrefsRef,
    lastAfkReturnedRef,
    perchedWalkRef,
    perchedWindowRef,
    petSizeRef,
    quickAskOpenRef,
    reducedRef,
    setIsPerchedOnWindow,
    startBehavior,
    wakeIfDozing,
  ]);

  // 180ms WASAPI beat-onset pulse while media is actively playing
  useEffect(() => {
    if (hidden || !native || !envPrefs.mediaAndBeatSync || !mediaPlayingState) {
      setBeatOnsetState(prev => (prev ? false : prev));
      return;
    }
    let alive = true;
    const pulseTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void invoke<[number, boolean, number]>('audio_session_beat_pulse')
        .then(res => {
          if (!alive || !Array.isArray(res)) return;
          const nextPeak = typeof res[0] === 'number' && Number.isFinite(res[0]) ? res[0] : 0;
          const nextOnset = Boolean(res[1]);
          setBeatAudioPeak(prev => (Math.abs(prev - nextPeak) < 0.02 ? prev : nextPeak));
          setBeatOnsetState(prev => (prev === nextOnset ? prev : nextOnset));
        })
        .catch(() => {});
    }, 180);
    return () => {
      alive = false;
      clearInterval(pulseTimer);
    };
  }, [hidden, envPrefs.mediaAndBeatSync, mediaPlayingState]);

  useEffect(() => {
    if (behavior !== 'doze' || hidden || quickAskOpen || !idlePrefs.enabled) return;
    const dreamTimer = setTimeout(() => {
      if (
        behaviorRef.current !== 'doze' ||
        hiddenRef.current ||
        quickAskOpenRef.current ||
        !idlePrefsRef.current.enabled
      ) {
        return;
      }
      const minGap = resolveIdleChatterDelayMs(idlePrefsRef.current, 0);
      if (lastAnyBubbleAtRef.current > 0 && Date.now() - lastAnyBubbleAtRef.current < minGap) {
        return;
      }
      const dreamsZh = [
        '💤 ……正在离线整理轨道飞行器星图碎片……嗡……',
        '💤 ……梦到指挥官一发洗出双暴多重负变焦……呵呵……',
        '💤 ……中枢内存碎片整理中……请勿拔除虚空电源……',
      ];
      const dreamsEn = [
        '💤 ...defragmenting Orbiter star-chart sectors... zzz...',
        '💤 ...dreaming of a god-roll Crit + Multishot Riven for the Operator...',
        '💤 ...Cephalon memory sectors consolidating quietly...',
      ];
      quipSeedRef.current += 1;
      const pool = enRef.current ? dreamsEn : dreamsZh;
      const text = pool[quipSeedRef.current % pool.length];
      showBubble('poke', { text }, 6500, false);
    }, 60_000);
    return () => clearTimeout(dreamTimer);
  }, [
    behavior,
    hidden,
    quickAskOpen,
    idlePrefs.enabled,
    enRef,
    hiddenRef,
    idlePrefsRef,
    quickAskOpenRef,
    showBubble,
  ]);

  useEffect(() => {
    liveUiSelectionRef.current = getLiveUiSelection();
    const onWindowSelection = (ev: Event) => {
      const detail = (ev as CustomEvent<LiveUiSelectionContext | null | undefined>).detail;
      liveUiSelectionRef.current = detail ?? null;
    };
    window.addEventListener(ORDIS_LIVE_SELECTION_EVENT, onWindowSelection);
    let disposed = false;
    const offNativeSelection = native
      ? listen<LiveUiSelectionContext | null>('ordis-live-selection-native', evt => {
          if (!disposed) {
            liveUiSelectionRef.current = evt.payload ?? null;
          }
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_LIVE_SELECTION_EVENT, onWindowSelection);
      void offNativeSelection?.then(fn => fn()).catch(() => {});
    };
  }, [liveUiSelectionRef]);

  useEffect(() => {
    if (hidden || !envPrefs.clipboardAssist) return;
    let alive = true;
    const checkClipboard = async () => {
      if (
        !alive ||
        hiddenRef.current ||
        quickAskOpenRef.current ||
        drawerOpenRef.current ||
        typeof document === 'undefined' ||
        document.visibilityState !== 'visible'
      ) {
        return;
      }
      try {
        const text = await navigator.clipboard?.readText?.();
        if (!alive || !text) return;
        const hint = detectClipboardCompanionHint(text);
        if (!hint) return;
        const seen = seenClipboardFingerprintsRef.current;
        if (seen.has(hint.fingerprint)) return;
        seen.add(hint.fingerprint);
        if (seen.size > 64) {
          const oldest = seen.values().next().value;
          if (oldest !== undefined) seen.delete(oldest);
        }
        quipSeedRef.current += 1;
        showBubble(
          hint.kind === 'wfm_whisper' ? 'whisper' : 'copilot',
          { text: enRef.current ? hint.summaryEn : hint.summaryZh },
          10_000,
          false,
          {
            suggestedPrompt: enRef.current ? hint.suggestedPromptEn : hint.suggestedPromptZh,
            actionLabel: enRef.current ? 'Click to ask Ordis →' : '点击让 Ordis 协查 →',
          },
        );
      } catch {
        // Ignore clipboard permission or unfocused window rejections.
      }
    };
    const onFocus = () => {
      void checkClipboard();
    };
    window.addEventListener('focus', onFocus);
    const timer = setInterval(() => void checkClipboard(), 10_000);
    return () => {
      alive = false;
      window.removeEventListener('focus', onFocus);
      clearInterval(timer);
    };
  }, [
    hidden,
    envPrefs.clipboardAssist,
    drawerOpenRef,
    enRef,
    hiddenRef,
    quickAskOpenRef,
    showBubble,
  ]);

  useEffect(() => {
    if (hidden || !native) return;
    let disposed = false;

    const offMission = listen<unknown>('game-mission-state', event => {
      if (disposed) return;
      const parsed = parseGameMissionStatePayload(event.payload);
      if (!parsed) return;
      if (parsed.accountScope && accountScope && parsed.accountScope !== accountScope) return;
      const prevPhase = missionPhaseRef.current;
      missionPhaseRef.current = parsed.phase;
      gameplayTrackerRef.current = updateGameplaySessionTracker(gameplayTrackerRef.current, {
        gameRunning: desktopInterruptibilityRef.current?.gameRunning ?? parsed.phase !== 'orbiter',
        missionPhase: parsed.phase,
        nowMs: Date.now(),
      });
      pushAmbientEvent(
        'mission',
        `Mission phase: ${parsed.phase}${parsed.missionTag ? ` (${parsed.missionTag})` : ''}`,
      );
      if (parsed.phase === 'orbiter' && prevPhase !== 'orbiter') {
        deferredProactiveQueueRef.current = pruneExpiredDeferredNotices(
          deferredProactiveQueueRef.current,
          Date.now(),
        );
        const nextNotice =
          !quickAskOpenRef.current && !drawerOpenRef.current
            ? deferredProactiveQueueRef.current.shift()
            : undefined;
        if (nextNotice) {
          const outcomeStatus = deliverProactiveNotice({
            priority: nextNotice.priority,
            kind: nextNotice.kind,
            quip: nextNotice.quip,
            durationMs: nextNotice.durationMs,
            clickableTodo: nextNotice.clickableTodo,
            copyText: nextNotice.copyText,
            copyLabel: nextNotice.copyLabel,
            speakText: nextNotice.speakText,
            expiresAtMs: nextNotice.expiresAtMs,
          });
          if (outcomeStatus === 'suppressed') {
            deferredProactiveQueueRef.current = [nextNotice, ...deferredProactiveQueueRef.current];
          } else if (outcomeStatus === 'shown' || outcomeStatus === 'audio_only') {
            lastAnyProactiveMsRef.current = Date.now();
          }
        }
      }
    });

    const offWhisper = listen<unknown>('game-whisper-received', event => {
      if (disposed) return;
      const parsed = parseTradeWhisperPayload(event.payload);
      if (!parsed) return;
      if (parsed.accountScope && accountScope && parsed.accountScope !== accountScope) return;
      const advice = evaluateTradeWhisperAdvice({
        player: parsed.player,
        rawText: parsed.rawText,
        marketRows: priceSnapshotRef.current?.rows ?? null,
        collection: collectionRef.current
          ? {
              counts: collectionRef.current.counts,
              upgradeCountsByRank: collectionRef.current.upgradeCountsByRank,
              pendingRecipes: collectionRef.current.pendingRecipes,
              masteryRank: collectionRef.current.masteryRank,
            }
          : null,
        en: enRef.current,
      });
      quipSeedRef.current += 1;
      deliverProactiveNotice({
        priority: 'high',
        kind: 'whisper',
        quip: { text: advice.summary },
        durationMs: 12_000,
        copyText: advice.suggestedReply,
        copyLabel: enRef.current ? 'Copy polite reply' : '一键复制礼貌回复',
        speakText: advice.summary,
      });
      pushAmbientEvent(
        'trade',
        `Whisper from ${advice.player}${advice.matchedItemName ? ` (${advice.matchedItemName})` : ''}`,
      );
    });

    const offTradeWhisper = listen<unknown>('trade-whisper-detected', event => {
      if (disposed) return;
      const parsed = parseTradeWhisperDetected(event.payload, accountScope || undefined);
      if (!parsed) return;
      const resolved = resolveTradeWhisperItem({
        whisper: parsed,
        wmRows: priceSnapshotRef.current?.rows ?? null,
        counts: collectionRef.current?.counts ?? null,
        en: enRef.current,
      });
      const callout = formatOrdisTradeWhisperCallout(resolved, enRef.current);
      quipSeedRef.current += 1;
      deliverProactiveNotice({
        priority: 'high',
        kind: 'whisper',
        quip: { text: callout },
        durationMs: 14_000,
        copyText: resolved.copySearchName,
        copyLabel: enRef.current
          ? `Copy "${resolved.copySearchName}"`
          : `复制「${resolved.copySearchName}」`,
        speakText: callout,
      });
      pushAmbientEvent(
        'trade',
        `${resolved.intent === 'buy' ? 'Buyer' : 'Seller'} ${resolved.partner || 'Tenno'}: ${resolved.localizedName} (${resolved.platinum}p)`,
      );
    });

    const offArbUpdate = listen<unknown>('arbitration-updated', () => {
      if (disposed) return;
      void invoke<CaptureStatus>('arbitration_capture_status', {
        expectedScope: accountScope,
      })
        .then(status => {
          if (disposed || !status) return;
          const decision = evaluateArbitrationLiveMilestone(
            status,
            arbCoPilotStateRef.current,
            enRef.current,
            Date.now(),
          );
          arbCoPilotStateRef.current = decision.nextState;
          if (decision.extractionEpisode) {
            void recordOrdisEpisode({
              accountScope,
              episode: decision.extractionEpisode,
            }).catch(() => {});
          }
          if (decision.milestone) {
            const milestone = decision.milestone;
            pushAmbientEvent('arbitration', milestone.message);
            void evaluateProactiveEventQuip({
              kind: 'arbitration_milestone',
              priority: milestone.priority,
              title: enRef.current ? 'Arbitration milestone' : '仲裁实时里程碑',
              detail: milestone.message,
              fallbackQuip: { text: milestone.message },
            }).then(res => {
              if (disposed || res.suppressed) return;
              quipSeedRef.current += 1;
              deliverProactiveNotice({
                priority: milestone.priority,
                kind: 'copilot',
                quip: res.quip,
                durationMs: 8500,
                speakText: res.text,
              });
            });
          }
        })
        .catch(() => {});
    });

    const offCombatTelemetry = listen<{
      accountScope?: string;
      kind?: string;
      subject?: string;
      detail?: string | null;
    }>('game-combat-telemetry', event => {
      if (disposed || !event.payload) return;
      const p = event.payload;
      if (p.accountScope && accountScope && p.accountScope !== accountScope) return;
      const kind = typeof p.kind === 'string' ? p.kind : '';
      const subject = typeof p.subject === 'string' ? p.subject.trim() : '';
      if (!kind) return;
      pushAmbientEvent('mission', `${kind}${subject ? `: ${subject}` : ''}`);
      if (kind === 'hunter_spawn' && subject) {
        const alertText = enRef.current
          ? `Tactical alert! ${subject} signature inbound — watch your shields, Operator!`
          : `战术警报！检测到「${subject}」信号切入战场，指挥官请留意护盾与走位！`;
        deliverProactiveNotice({
          priority: 'high',
          kind: 'copilot',
          quip: { text: alertText },
          durationMs: 8500,
          speakText: alertText,
        });
      } else if (kind === 'host_migration') {
        const migText = enRef.current
          ? 'Host migration detected — Ordis is holding squad telemetry lock...'
          : '检测到主机迁移波动，Ordis 正在为您维持小队遥测同步……';
        deliverProactiveNotice({
          priority: 'normal',
          kind: 'copilot',
          quip: { text: migText },
          durationMs: 6500,
        });
      }
    });

    let lastObservedBanterAt = 0;
    const OBSERVED_BANTER_COOLDOWN_MS = 240_000;
    void hydrateStyleObserverOnStartup({
      accountScope,
      personaOrProfileId: 'ordis',
      lang: enRef.current ? 'en' : 'zh',
    }).catch(() => {});

    const offObservedQuote = subscribeOrdisQuoteObserved(payload => {
      if (disposed) return;
      pushAmbientEvent('custom', `In-game Ordis: ${payload.quote.cleanText.slice(0, 80)}`);
      if (!payload.banterEnabled || missionPhaseRef.current !== 'orbiter') return;
      const nowMs = Date.now();
      if (nowMs - lastObservedBanterAt < OBSERVED_BANTER_COOLDOWN_MS) return;
      lastObservedBanterAt = nowMs;
      const banter = buildObservedQuoteBanterLine({
        quote: payload.quote,
        isNew: payload.isNew,
        hasGlitchRed: payload.hasGlitchRed,
        lang: enRef.current ? 'en' : 'zh',
      });
      deliverProactiveNotice({
        priority: 'low',
        kind:
          payload.hasGlitchRed || payload.quote.hasGlitch
            ? 'glitch'
            : payload.quote.rhetoricPattern === 'dad_pun'
              ? 'pun'
              : 'lore',
        quip: banter,
        durationMs: 6500,
      });
    });

    return () => {
      disposed = true;
      offObservedQuote();
      void offMission.then(fn => fn()).catch(() => {});
      void offWhisper.then(fn => fn()).catch(() => {});
      void offTradeWhisper.then(fn => fn()).catch(() => {});
      void offArbUpdate.then(fn => fn()).catch(() => {});
      void offCombatTelemetry.then(fn => fn()).catch(() => {});
    };
  }, [
    hidden,
    accountScope,
    collectionRef,
    deliverProactiveNotice,
    drawerOpenRef,
    enRef,
    evaluateProactiveEventQuip,
    priceSnapshotRef,
    pushAmbientEvent,
    quickAskOpenRef,
  ]);

  // Periodic 60s persistent goal evaluator
  useEffect(() => {
    if (hidden) return;
    let alive = true;
    const runGoalCheck = async () => {
      if (!alive || hiddenRef.current) return;
      const lang: 'zh' | 'en' = enRef.current ? 'en' : 'zh';
      const nowMs = Date.now();
      const ws = worldStatusRef.current;
      const cetusCycle = ws?.cycles?.find(c => c.id.toLowerCase().includes('cetus'));
      const vallisCycle = ws?.cycles?.find(c => c.id.toLowerCase().includes('vallis'));
      const cambionCycle = ws?.cycles?.find(c => c.id.toLowerCase().includes('cambion'));
      const activeArb = ws?.arbitrations?.find(
        a => Date.parse(a.activation) <= nowMs && Date.parse(a.expiry) > nowMs,
      );
      const baroActive = Boolean(
        ws?.voidTraders?.some(t => {
          const act = Number(t.Activation?.$date?.$numberLong ?? 0);
          const exp = Number(t.Expiry?.$date?.$numberLong ?? 0);
          return act <= nowMs && exp > nowMs;
        }),
      );
      const spCircuitChoices =
        ws?.circuit
          ?.flatMap(s =>
            s.CategoryChoices.filter(cat => cat.Category.toLowerCase().includes('hard')).flatMap(
              cat => cat.Choices,
            ),
          )
          .filter(Boolean) ?? [];
      const worldSummary: GoalLiveWorldSummary = {
        ...(cetusCycle ? { cetusState: cetusCycle.state } : {}),
        ...(vallisCycle ? { vallisState: vallisCycle.state } : {}),
        ...(cambionCycle ? { cambionState: cambionCycle.state } : {}),
        ...(activeArb ? { arbitrationNode: activeArb.node, arbitrationTier: activeArb.rating ?? undefined } : {}),
        baroActive,
        ...(spCircuitChoices.length > 0 ? { steelPathCircuit: spCircuitChoices } : {}),
      };
      const colSnap = collectionRef.current as
        | (LiveCollection & {
            playerProfile?: {
              platinum?: number | null;
              credits?: number | null;
              endo?: number | null;
              ducats?: number | null;
              aya?: number | null;
            } | null;
          })
        | null
        | undefined;
      const { triggered } = await evaluateAndNotifyActiveGoals({
        accountScope,
        marketRows: priceSnapshotRef.current?.rows ?? null,
        collection: colSnap
          ? {
              counts: colSnap.counts,
              pendingRecipes: colSnap.pendingRecipes,
              masteryRank: colSnap.masteryRank,
              credits: colSnap.credits,
              playerProfile: colSnap.playerProfile ?? null,
            }
          : null,
        worldSummary,
        lang,
        nowMs,
      }).catch(() => ({ evaluated: 0, triggered: [] }));
      if (!alive || triggered.length === 0) return;

      const first = triggered[0];
      const title =
        (lang === 'en' ? first.evaluation.alertTitleEn : first.evaluation.alertTitleZh) ||
        first.goal.title;
      const detail =
        (lang === 'en' ? first.evaluation.alertDetailEn : first.evaluation.alertDetailZh) ||
        first.goal.progressSummary;

      let activeCfg = null;
      let hasSavedKey = false;
      try {
        const store = parseStoredAssistantConfigStore(
          localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY),
          localStorage.getItem(ASSISTANT_CONFIG_STORAGE_KEY),
        );
        const profile = getActiveAssistantProfile(store);
        activeCfg = profile;
        if (profile.proactiveLlmEnabled === true) {
          const runtimeMod = await import('../assistantRuntime');
          const [saved, envProfiles] = await Promise.all([
            runtimeMod.listSavedAssistantKeyProfiles().catch(() => [] as string[]),
            runtimeMod.listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>),
          ]);
          hasSavedKey = saved.includes(profile.id) || Boolean(envProfiles[profile.id]);
        }
      } catch {
        // Fall back to deterministic local quip
      }

      if (proactiveEvalInFlightRef.current) {
        deferredProactiveQueueRef.current = [
          ...deferredProactiveQueueRef.current.slice(-4),
          {
            priority: 'high',
            expiresAtMs: deferredNoticeExpiresAt('goal', nowMs),
            kind: 'goal',
            quip: { text: detail },
            durationMs: 10_000,
            speakText: detail,
          },
        ];
        return;
      }

      proactiveEvalInFlightRef.current = true;
      let outcome: Awaited<ReturnType<typeof runInnerMonologueEvaluation>>;
      try {
        const memories = await listOrdisMemories({ accountScope, limit: 30 }).catch(() => []);
        outcome = await runInnerMonologueEvaluation({
          accountScope,
          candidate: {
            id: `goal-monologue-${first.goal.id}-${nowMs}`,
            kind: 'goal_triggered',
            priority: 'high',
            title,
            detail,
            entities: [first.goal.title],
            createdAtMs: nowMs,
          },
          desktop: desktopInterruptibilityRef.current,
          missionPhase: missionPhaseRef.current,
          userBusyInUi: quickAskOpenRef.current || drawerOpenRef.current,
          lastSpokenByKindMs: lastMonologueByKindRef.current,
          lastAnyProactiveMs: lastAnyProactiveMsRef.current,
          thresholdBoost: resolveInnerMonologueThresholdBoost(idlePrefsRef.current),
          memories,
          emotionState: emotionStateRef.current,
          lang,
          config: activeCfg,
          profileId: activeCfg?.id,
          hasSavedKey,
          nowMs,
          persistEpisode: true,
        });
      } finally {
        proactiveEvalInFlightRef.current = false;
      }

      if (!alive) return;
      if (outcome.verdict.defer) {
        deferredProactiveQueueRef.current = [
          ...deferredProactiveQueueRef.current.slice(-4),
          {
            priority: 'high',
            expiresAtMs: deferredNoticeExpiresAt('goal', nowMs),
            kind: 'goal',
            quip: { text: detail },
            durationMs: 10_000,
            speakText: detail,
          },
        ];
        return;
      }
      if (!outcome.verdict.speak || !outcome.quip) return;

      lastMonologueByKindRef.current.goal_triggered = nowMs;
      lastAnyProactiveMsRef.current = nowMs;
      quipSeedRef.current += 1;
      deliverProactiveNotice({
        priority: 'high',
        kind: 'goal',
        quip: outcome.quip,
        durationMs: 10_000,
        speakText: outcome.text ?? detail,
      });
    };

    const initial = setTimeout(() => void runGoalCheck(), 18_000);
    const timer = setInterval(() => void runGoalCheck(), 60_000);
    return () => {
      alive = false;
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [
    hidden,
    accountScope,
    collectionRef,
    deliverProactiveNotice,
    drawerOpenRef,
    enRef,
    hiddenRef,
    priceSnapshotRef,
    quickAskOpenRef,
    worldStatusRef,
  ]);

  useEffect(() => {
    if (hidden || dragging) return;
    const runCareCheck = () => {
      if (hiddenRef.current || quickAskOpenRef.current) return;
      const nowMs = Date.now();
      const gameplayMinutes = computeGameplaySessionMinutes(gameplayTrackerRef.current, nowMs);
      const effectiveSessionStartMs =
        gameplayMinutes > 0 ? nowMs - gameplayMinutes * 60_000 : nowMs;
      quipSeedRef.current += 1;
      const care = evaluateLateNightOrSessionCare({
        nowMs,
        sessionStartMs: effectiveSessionStartMs,
        lastCareAtMs: lastCareAtRef.current,
        en: enRef.current,
        seed: quipSeedRef.current,
      });
      if (!care) return;
      lastCareAtRef.current = nowMs;
      setComfortActive(true);
      clearTimeout(comfortTimerRef.current);
      comfortTimerRef.current = setTimeout(() => setComfortActive(false), 5000);
      deliverProactiveNotice({
        priority: 'normal',
        kind: 'poke',
        quip: care.quip,
        durationMs: 8500,
      });
      void recordOrdisEmotionEvent(accountScope, {
        type: 'late_night',
        localHour: new Date(nowMs).getHours(),
      }).catch(() => {});
    };
    const initialTimer = setTimeout(runCareCheck, 45_000);
    const interval = setInterval(runCareCheck, 10 * 60 * 1000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [hidden, dragging, accountScope, deliverProactiveNotice, enRef, hiddenRef, quickAskOpenRef]);

  useEffect(() => {
    if (hidden) return;
    let disposed = false;
    const handleDefeatPayload = (rawPayload: unknown) => {
      const parsed = parsePlayerDefeatPayload(rawPayload);
      if (!parsed) return;
      if (parsed.accountScope && accountScope && parsed.accountScope !== accountScope) return;

      const now = Date.now();
      const recent = recentDefeatTimestampsRef.current.filter(
        ts => now - ts <= PLAYER_DEFEAT_COMFORT_WINDOW_MS,
      );
      recent.push(now);
      recentDefeatTimestampsRef.current = recent.slice(-8);

      quipSeedRef.current += 1;
      const plan = evaluatePlayerDefeatReaction({
        kind: parsed.kind,
        killer: parsed.killer,
        weapon: parsed.weapon,
        recentDefeatCount: recent.length,
        en: enRef.current,
        seed: quipSeedRef.current,
      });

      wakeIfDozing();
      void playOrdisSound(plan.soundKind, 'default', ordisAppearanceRef.current);

      if (plan.mood === 'comfort') {
        clearTimeout(smugTimerRef.current);
        setSmugActive(false);
        setComfortActive(true);
        clearTimeout(comfortTimerRef.current);
        comfortTimerRef.current = setTimeout(() => setComfortActive(false), plan.durationMs);
      } else {
        clearTimeout(comfortTimerRef.current);
        setComfortActive(false);
        flashSmug(plan.durationMs);
      }

      const rawFailureReason =
        rawPayload &&
        typeof rawPayload === 'object' &&
        typeof (rawPayload as { failureReason?: unknown }).failureReason === 'string'
          ? (rawPayload as { failureReason: string }).failureReason.trim()
          : '';
      pushAmbientEvent(
        'defeat',
        `Player ${parsed.kind}${parsed.killer ? ` by ${parsed.killer}` : ''}${rawFailureReason ? ` (${rawFailureReason})` : ''} (${recent.length} recent)`,
      );
      void recordOrdisEmotionEvent(accountScope, {
        type: 'player_defeat',
        kind: parsed.kind,
        recentCount: recent.length,
      })
        .then(next => setEmotionState(next))
        .catch(() => {});
      const defeatDetail = [
        plan.quip.text,
        plan.quip.glitchText ?? '',
        plan.quip.afterGlitchText ?? '',
      ]
        .join('')
        .trim();
      const defeatPriority: ProactivePriority = recent.length >= 2 ? 'high' : 'normal';
      void evaluateProactiveEventQuip({
        kind: 'defeat_streak',
        priority: defeatPriority,
        title: enRef.current ? 'Operator combat setback' : '指挥官战斗受挫',
        detail: defeatDetail,
        entities: parsed.killer ? [parsed.killer] : undefined,
        fallbackQuip: plan.quip,
      }).then(res => {
        if (disposed || res.suppressed || quickAskOpenRef.current) return;
        deliverProactiveNotice({
          priority: defeatPriority,
          kind: 'weird',
          quip: res.quip,
          durationMs: plan.durationMs,
          speakText: res.text,
        });
      });
    };

    const onBrowserDefeat = (e: Event) => {
      handleDefeatPayload((e as CustomEvent<unknown>).detail);
    };
    window.addEventListener('tennoledger-ordis-player-defeat', onBrowserDefeat);
    const offNative = native
      ? listen<unknown>('game-player-defeat', event => {
          if (!disposed) handleDefeatPayload(event.payload);
        })
      : null;

    return () => {
      disposed = true;
      clearTimeout(smugTimerRef.current);
      clearTimeout(comfortTimerRef.current);
      setSmugActive(false);
      setComfortActive(false);
      window.removeEventListener('tennoledger-ordis-player-defeat', onBrowserDefeat);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [
    hidden,
    accountScope,
    deliverProactiveNotice,
    enRef,
    evaluateProactiveEventQuip,
    flashSmug,
    ordisAppearanceRef,
    pushAmbientEvent,
    quickAskOpenRef,
    setEmotionState,
    wakeIfDozing,
  ]);

  // AI Puppet Director
  useEffect(() => {
    if (hidden) return;
    const clearDirectorTimers = () => {
      for (const id of directorTimersRef.current) clearTimeout(id);
      directorTimersRef.current = [];
    };

    const resetDirectorOverrides = () => {
      setDirectorMoodOverride(null);
      setPropKind(0);
      setTurnXOverride(null);
      setDirectorLookYOverride(null);
      setDiveTiltOverride(null);
      setBehaviorFacing(null);
      setBlinking(false);
    };

    const runCue = (rawPayload: unknown) => {
      if (reducedRef.current || hiddenRef.current) return;
      const cue: OrdisDirectorCue | null = parseOrdisDirectorCue(rawPayload);
      if (!cue) return;
      if (cue.id) {
        const seen = seenDirectorCueIdsRef.current;
        if (seen.has(cue.id)) return;
        seen.add(cue.id);
        if (seen.size > 120) {
          const oldest = seen.values().next().value;
          if (oldest !== undefined) seen.delete(oldest);
        }
      }

      clearDirectorTimers();
      resetDirectorOverrides();
      cancelAutonomousMove();
      wakeIfDozing();

      let offsetMs = 0;
      for (const step of cue.steps) {
        const beatDelay = offsetMs;
        const beatDuration = step.durationMs ?? 1500;
        const timerId = setTimeout(() => {
          if (reducedRef.current || hiddenRef.current) return;
          if (step.mood !== undefined) {
            setDirectorMoodOverride(step.mood);
          }
          if (step.propKind !== undefined) {
            setPropKind(step.propKind);
          }
          if (step.turnX !== undefined) {
            setTurnXOverride(step.turnX);
          } else {
            setTurnXOverride(null);
          }
          if (step.lookY !== undefined) {
            setDirectorLookYOverride(step.lookY);
          } else {
            setDirectorLookYOverride(null);
          }
          if (step.diveTilt !== undefined) {
            setDiveTiltOverride(step.diveTilt);
          } else {
            setDiveTiltOverride(null);
          }
          if (step.facing) {
            setBehaviorFacing(step.facing);
          }
          if (step.blink) {
            setBlinking(true);
            directorTimersRef.current.push(setTimeout(() => setBlinking(false), 150));
          }
          const isWindowVisible = document.visibilityState === 'visible';
          if (step.sound && isWindowVisible && !drawerOpenRef.current) {
            void playOrdisSound(step.sound, 'default', ordisAppearanceRef.current);
          }
          if (step.action && step.action !== 'none') {
            if (step.action === 'void_portal_blink') {
              behaviorSeedRef.current += 1;
              startVoidPortalBlink(behaviorSeedRef.current, true);
            } else {
              if (
                !step.sound &&
                (cue.source === 'tool' || cue.source === 'custom_pack') &&
                isWindowVisible &&
                !drawerOpenRef.current &&
                (step.action === 'idle_glitch' ||
                  step.action === 'prop_juggle' ||
                  step.action === 'prop_dunk' ||
                  step.action === 'screen_bonk' ||
                  step.action === 'relic_crack' ||
                  step.action === 'scanner_sweep' ||
                  step.action === 'shawzin_jam')
              ) {
                void playOrdisSound(step.action, 'default', ordisAppearanceRef.current);
              }
              startBehavior(step.action);
            }
          }
        }, beatDelay);
        directorTimersRef.current.push(timerId);
        offsetMs += beatDuration;
      }

      if (cue.caption && !quickAskOpenRef.current) {
        quipSeedRef.current += 1;
        showBubble('weird', { text: cue.caption }, Math.max(3600, offsetMs + 900), false);
      }

      directorTimersRef.current.push(
        setTimeout(() => {
          resetDirectorOverrides();
        }, offsetMs + 120),
      );
    };

    const onBrowserCue = (e: Event) => {
      runCue((e as CustomEvent<unknown>).detail);
    };
    window.addEventListener(ORDIS_DIRECTOR_EVENT, onBrowserCue);
    let disposed = false;
    const offNative = native
      ? listen<unknown>(NATIVE_ORDIS_DIRECTOR_EVENT, event => {
          if (!disposed) runCue(event.payload);
        })
      : null;

    return () => {
      disposed = true;
      clearDirectorTimers();
      resetDirectorOverrides();
      window.removeEventListener(ORDIS_DIRECTOR_EVENT, onBrowserCue);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [
    hidden,
    behaviorSeedRef,
    cancelAutonomousMove,
    drawerOpenRef,
    hiddenRef,
    ordisAppearanceRef,
    quickAskOpenRef,
    reducedRef,
    setDiveTiltOverride,
    setTurnXOverride,
    showBubble,
    startBehavior,
    startVoidPortalBlink,
    wakeIfDozing,
  ]);

  useEffect(() => {
    if (hidden) return;
    const handleSpeak = (raw: unknown) => {
      if (hiddenRef.current) return;
      const parsed = parseOrdisSpeakPayload(raw);
      if (!parsed) return;
      if (parsed.id) {
        const seen = seenSpeakIdsRef.current;
        if (seen.has(parsed.id)) return;
        seen.add(parsed.id);
        if (seen.size > 120) {
          const oldest = seen.values().next().value;
          if (oldest !== undefined) seen.delete(oldest);
        }
      }
      wakeIfDozing();
      quipSeedRef.current += 1;
      showBubble(parsed.kind, { text: parsed.text }, parsed.durationMs, false);
    };

    const onBrowserSpeak = (e: Event) => {
      handleSpeak((e as CustomEvent<unknown>).detail);
    };
    window.addEventListener(ORDIS_SPEAK_EVENT, onBrowserSpeak);
    let disposed = false;
    const offNative = native
      ? listen<unknown>(NATIVE_ORDIS_SPEAK_EVENT, event => {
          if (!disposed) handleSpeak(event.payload);
        })
      : null;

    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_SPEAK_EVENT, onBrowserSpeak);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [hidden, hiddenRef, showBubble, wakeIfDozing]);

  // Foundry completion watcher
  const announceFoundryReady = useCallback(
    (input: OrdisFoundryReadyNotice | readonly OrdisFoundryReadyNotice[]) => {
      if (hiddenRef.current) return;
      const list = Array.isArray(input) ? input : [input];
      if (list.length === 0) return;
      const primary = selectPrimaryFoundryNotice(list);
      const preview = selectFoundryPreviewNotices(list, 3);
      wakeIfDozing();
      void playOrdisSound('scan_complete', 'default', ordisAppearanceRef.current);
      if (!reducedRef.current) {
        flashHappy(2600);
        startBehavior('spin_joy');
      }
      quipSeedRef.current += 1;
      const text = formatFoundryReadyBatchMessage(
        list,
        enRef.current,
        ordisAppearanceRef.current,
        foundryQuipSeedRef.current++,
      );
      pushAmbientEvent(
        'foundry',
        `Foundry ready: ${primary.nameEn || primary.nameZh}${list.length > 1 ? ` (+${list.length - 1} more)` : ''}`,
      );
      void evaluateProactiveEventQuip({
        kind: 'foundry_ready',
        priority: 'normal',
        title: enRef.current ? 'Foundry item ready' : '铸造厂制造完工',
        detail: text,
        entities: list
          .map(item => (enRef.current ? item.nameEn || item.nameZh : item.nameZh || item.nameEn))
          .filter(Boolean),
        fallbackQuip: { text },
      }).then(res => {
        if (hiddenRef.current || res.suppressed) return;
        if (res.audioOnly) {
          if (voicePrefsRef.current.ttsEnabled && res.text) {
            void speakOrdisText(res.text, voicePrefsRef.current, enRef.current ? 'en' : 'zh').catch(() => {});
          }
          if (res.text) {
            recordCompanionUtterance({
              id: `audio-${Date.now()}-${quipSeedRef.current}`,
              kind: 'foundry',
              text: res.text,
              atMs: Date.now(),
            });
          }
          return;
        }
        showBubble('foundry', res.quip, 7200, false, {
          actionKind: 'foundry',
          actionLabel: enRef.current ? 'Click to inspect Foundry →' : '点击查看铸造厂 →',
          foundryNotice: primary,
          foundryPreview: preview,
        });
      });
    },
    [
      enRef,
      evaluateProactiveEventQuip,
      flashHappy,
      hiddenRef,
      ordisAppearanceRef,
      pushAmbientEvent,
      reducedRef,
      showBubble,
      startBehavior,
      voicePrefsRef,
      wakeIfDozing,
    ],
  );

  const enqueueFoundryNotices = useCallback(
    (input: OrdisFoundryReadyNotice | readonly OrdisFoundryReadyNotice[]) => {
      const list = Array.isArray(input) ? input : [input];
      if (list.length === 0) return;
      setFoundryQueue(prev => {
        const existingIds = new Set(prev.map(item => item.id));
        const additions = list.filter(item => item && item.id && !existingIds.has(item.id));
        if (additions.length === 0) return prev;
        return [...prev, ...additions].slice(-24);
      });
    },
    [],
  );

  const clearFoundryQueue = useCallback(() => {
    setFoundryQueue([]);
  }, []);

  useEffect(() => {
    if (
      hidden ||
      quickAskOpen ||
      hasReaction ||
      hasActiveAlert ||
      dragging ||
      foundryQueue.length === 0 ||
      bubble?.kind === 'foundry' ||
      bubble?.kind === 'relic'
    ) {
      return;
    }
    const batch = foundryQueue;
    setFoundryQueue([]);
    announceFoundryReady(batch);
  }, [
    hidden,
    quickAskOpen,
    hasReaction,
    hasActiveAlert,
    dragging,
    foundryQueue,
    bubble?.kind,
    announceFoundryReady,
  ]);

  useEffect(() => {
    if (hidden) return;
    let alive = true;

    const ensureCatalogAndReconcile = async () => {
      if (!foundryCatalogRef.current) {
        try {
          const [catJson, resIdx, officialMod] = await Promise.all([
            fetchJsonCached<{ items?: FoundryCatalogItemLike[] }>('/catalog.json', 'Catalog unavailable'),
            fetchJsonCached<PendingRecipeMeta>('/resource-index.json', 'Resource index unavailable').catch(
              () => null,
            ),
            import('../officialItemNamesData').catch(() => null),
          ]);
          if (!alive) return;
          const catalog = Array.isArray(catJson?.items) ? catJson.items : [];
          const catalogById = new Map<string, FoundryCatalogItemLike>();
          for (const item of catalog) {
            if (!item?.id) continue;
            catalogById.set(item.id, item);
            const canon = item.id.replace(/^\/Lotus\/StoreItems\//, '/Lotus/');
            if (canon !== item.id && !catalogById.has(canon)) {
              catalogById.set(canon, item);
            }
          }
          foundryCatalogRef.current = {
            catalog,
            catalogById,
            meta: resIdx ?? undefined,
            officialNames: officialMod
              ? buildFoundryOfficialNameMap(officialMod.officialItemNames)
              : new Map(),
          };
        } catch {
          return;
        }
      }

      const snap = collectionRef.current;
      const entries = snap?.pendingRecipeEntries;
      if (!Array.isArray(entries)) return;

      const loaded = foundryCatalogRef.current;
      if (!loaded || !alive) return;

      const { nextState, completedNotices } = reconcileFoundryCompletions({
        prevState: foundryWatcherRef.current,
        scope: accountScope || snap?.accountScope || 'default',
        entries,
        catalog: loaded.catalog,
        extraMeta: loaded.meta,
        officialNames: loaded.officialNames,
        prefs: foundryPrefsRef.current,
        nowMs: Date.now(),
      });
      foundryWatcherRef.current = nextState;

      if (completedNotices.length > 0) {
        enqueueFoundryNotices(completedNotices);
      }
    };

    void ensureCatalogAndReconcile();
    const tickId = setInterval(() => {
      if (!alive || !foundryWatcherRef.current?.trackedJobs.size) return;
      void ensureCatalogAndReconcile();
    }, 15_000);

    const handlePreviewFoundryNotice = (
      detail: OrdisFoundryReadyNotice | readonly OrdisFoundryReadyNotice[] | null | undefined,
    ) => {
      const items = (Array.isArray(detail) ? detail : detail ? [detail] : []).filter(
        (item): item is OrdisFoundryReadyNotice => Boolean(item && item.itemId),
      );
      if (items.length === 0) return;
      if (quickAskOpenRef.current || hasReactionRef.current || hasActiveAlertRef.current) {
        enqueueFoundryNotices(items);
      } else {
        announceFoundryReady(items);
      }
    };

    const onPreviewFoundry = (e: Event) => {
      handlePreviewFoundryNotice(
        (e as CustomEvent<OrdisFoundryReadyNotice | OrdisFoundryReadyNotice[] | undefined>).detail,
      );
    };
    window.addEventListener(ORDIS_FOUNDRY_PREVIEW_EVENT, onPreviewFoundry);
    let disposed = false;
    const offNativePreview = isDesktopMode
      ? listen<OrdisFoundryReadyNotice | OrdisFoundryReadyNotice[]>(
          'ordis-foundry-preview',
          event => {
            if (disposed) return;
            handlePreviewFoundryNotice(event.payload);
          },
        )
      : null;

    return () => {
      alive = false;
      disposed = true;
      clearInterval(tickId);
      window.removeEventListener(ORDIS_FOUNDRY_PREVIEW_EVENT, onPreviewFoundry);
      void offNativePreview?.then(fn => fn()).catch(() => {});
    };
  }, [
    hidden,
    accountScope,
    collection?.pendingRecipeEntries,
    announceFoundryReady,
    collectionRef,
    enqueueFoundryNotices,
    foundryPrefsRef,
    isDesktopMode,
    quickAskOpenRef,
  ]);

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

  // Organic randomized blinking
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
      const [minBlink, maxBlink] = getCompanionBehaviorProfile(
        ordisAppearanceRef.current,
      ).blinkIntervalMs;
      const delay = minBlink + Math.round(Math.random() * Math.max(400, maxBlink - minBlink));
      const holdMs = getCompanionBehaviorProfile(ordisAppearanceRef.current).holdPoseMs;
      blinkStartTimer = setTimeout(() => {
        if (!alive || document.visibilityState !== 'visible') return;
        setBlinking(true);
        blinkEndTimer = setTimeout(() => {
          if (!alive) return;
          setBlinking(false);
          scheduleNext();
        }, holdMs);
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
  }, [hidden, reduced, ordisAppearance, ordisAppearanceRef]);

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

  const playReaction = useCallback(
    (event: OrdisReactionEvent) => {
      if (hiddenRef.current) return;
      clearTimeout(bubbleTimerRef.current);
      setBubble(null);
      clearTimeout(reactionTimerRef.current);
      clearTimeout(reactionGlitchTimerRef.current);

      rememberQuip(event.quip);
      reactionRemainingMsRef.current = event.durationMs;
      reactionStartedAtRef.current = Date.now();
      setReactionPaused(false);
      setReaction(event);
      lastReactionSnapshotRef.current = event;
      broadcastOrdisLiveReaction(event);
      if (event.kind === 'steel_essence_gain' || event.kind === 'aya_gain') {
        void playOrdisSound(event.kind, 'default', ordisAppearanceRef.current);
        pushAmbientEvent('rare_drop', `${event.kind} +${event.delta}`);
      } else if (
        event.kind === 'plat_gain' ||
        event.kind === 'plat_spend' ||
        event.kind === 'aya_exchange' ||
        event.kind === 'ducat_spend'
      ) {
        pushAmbientEvent(
          'trade',
          `${event.kind} ${event.delta >= 0 ? `+${event.delta}` : event.delta}${event.partner ? ` (${event.partner})` : ''}`,
        );
      }

      if (
        event.kind === 'plat_gain' ||
        event.kind === 'endo_gain' ||
        event.kind === 'vitus_gain' ||
        event.kind === 'steel_essence_gain' ||
        event.kind === 'aya_gain' ||
        event.kind === 'kuva_gain' ||
        event.kind === 'aya_exchange'
      ) {
        lastInteractionAtRef.current = Date.now();
        flashHappy(event.kind === 'steel_essence_gain' || event.kind === 'aya_gain' ? 2100 : 1450);
        if (
          !reducedRef.current &&
          ((event.kind === 'plat_gain' &&
            (event.delta >= 50 || event.tier === 'medium' || event.tier === 'large')) ||
            (event.kind === 'vitus_gain' && event.tier === 'large') ||
            (event.kind === 'steel_essence_gain' &&
              (event.delta >= 5 || event.tier === 'medium' || event.tier === 'large')) ||
            (event.kind === 'aya_gain' &&
              (event.delta >= 2 || event.tier === 'medium' || event.tier === 'large')))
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
          flashGlitch(180);
        }, glitchDelay);
      }
    },
    [
      flashGlitch,
      flashHappy,
      hiddenRef,
      lastInteractionAtRef,
      ordisAppearanceRef,
      pushAmbientEvent,
      reducedRef,
      rememberQuip,
      startBehavior,
    ],
  );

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
      'steel_essence_gain',
      'aya_gain',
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
          createPreviewReaction(
            detail as OrdisPreviewPreset,
            enRef.current,
            Date.now(),
            quipSeedRef.current,
            ordisAppearanceRef.current,
          ),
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
              ordisAppearanceRef.current,
            ),
          );
        } else if (typeof obj.id === 'string' && typeof obj.kind === 'string' && obj.quip) {
          playReaction(detail as OrdisReactionEvent);
        }
      }
    };
    window.addEventListener(ORDIS_PREVIEW_REACTION_EVENT, onPreviewReaction);
    return () => {
      window.removeEventListener(ORDIS_PREVIEW_REACTION_EVENT, onPreviewReaction);
    };
  }, [hidden, enRef, ordisAppearanceRef, playReaction]);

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
        existingPendingDedupe: pendingDedupeRef.current,
        appearance: ordisAppearanceRef.current,
      });
      if (result.pendingDedupe) {
        pendingDedupeRef.current = result.pendingDedupe;
      }
      if (result.reaction && !hiddenRef.current) {
        playReaction(result.reaction);
      }
    });
    return () => {
      disposed = true;
      void offPromise.then(unlisten => unlisten()).catch(() => {});
    };
  }, [aiQuipPackRef, enRef, hiddenRef, ordisAppearanceRef, playReaction, reactionPrefsRef]);

  useEffect(() => {
    if (!collection) {
      baselineRef.current = null;
      pendingDedupeRef.current = null;
      comboRef.current = null;
      telemetryBaselineRef.current = null;
      return;
    }
    const nowMs = Date.now();
    const nextBaseline = extractEconomyBaseline(
      accountScope,
      {
        accountScope: collection.accountScope,
        counts: collection.counts,
        playerProfile: collection.playerProfile,
        complete: collection.complete,
      },
      nowMs,
    );
    const nextTelemetry = extractTelemetryBaseline(accountScope, collection);
    if (hiddenRef.current) {
      baselineRef.current = nextBaseline;
      pendingDedupeRef.current = null;
      comboRef.current = null;
      telemetryBaselineRef.current = nextTelemetry;
      return;
    }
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
      appearance: ordisAppearanceRef.current,
    });
    baselineRef.current = result.nextBaseline;
    pendingDedupeRef.current = result.pendingDedupe;
    comboRef.current = result.nextCombo;
    const hadEconomyReaction = result.reaction !== null;
    if (result.reaction) {
      playReaction(result.reaction);
      if (result.reaction.kind === 'plat_gain') {
        void recordOrdisEmotionEvent(accountScope, {
          type: 'trade_profit',
          platinum: result.reaction.delta,
        }).catch(() => {});
      } else if (
        result.reaction.kind === 'steel_essence_gain' ||
        result.reaction.kind === 'aya_gain'
      ) {
        void recordOrdisEmotionEvent(accountScope, {
          type: 'rare_drop',
        }).catch(() => {});
      }
    }

    const prevTelemetry = telemetryBaselineRef.current;
    telemetryBaselineRef.current = nextTelemetry;
    if (prevTelemetry && nextTelemetry) {
      quipSeedRef.current += 1;
      const dropHighlight =
        nowMs - lastRareDropAtRef.current >= 90_000
          ? evaluateInventoryDropHighlight({
              prevDiscreteCounts: prevTelemetry.discreteCounts,
              nextDiscreteCounts: nextTelemetry.discreteCounts,
              en: enRef.current,
              seed: quipSeedRef.current,
              resolveItemLabel: (id, isEn) => {
                const loaded = foundryCatalogRef.current;
                if (!loaded) return null;
                const canon = id.replace(/^\/Lotus\/StoreItems\//, '/Lotus/');
                const official = loaded.officialNames.get(canon) ?? loaded.officialNames.get(id);
                if (official) {
                  const picked = isEn ? official.en || official.zh : official.zh || official.en;
                  if (picked) return picked;
                }
                const catItem = loaded.catalogById.get(canon) ?? loaded.catalogById.get(id);
                if (catItem) {
                  const picked = isEn ? catItem.name || catItem.zh : catItem.zh || catItem.name;
                  if (picked) return picked;
                }
                return null;
              },
            })
          : null;
      if (dropHighlight && !hadEconomyReaction) {
        lastRareDropAtRef.current = nowMs;
        if (dropHighlight.kind === 'rare_drop') {
          flashHappy(2200);
          void recordOrdisEmotionEvent(accountScope, { type: 'rare_drop' }).catch(() => {});
          pushAmbientEvent('rare_drop', dropHighlight.text.slice(0, 120));
        }
        void evaluateProactiveEventQuip({
          kind: 'rare_drop',
          priority: 'normal',
          title: enRef.current ? 'Rare inventory drop' : '稀有掉落入库',
          detail: dropHighlight.text,
          fallbackQuip: { text: dropHighlight.text },
        }).then(res => {
          if (hiddenRef.current || res.suppressed || quickAskOpenRef.current) return;
          deliverProactiveNotice({
            priority: 'normal',
            kind: 'weird',
            quip: res.quip,
            durationMs: 8000,
            speakText: res.text,
          });
        });
      }

      const detected = detectTelemetryScanEvent({
        prev: prevTelemetry,
        next: nextTelemetry,
        lastInventoryScanAtMs: lastInventoryScanAtRef.current,
        nowMs,
        en: enRef.current,
        seed: quipSeedRef.current,
        suppressedByEconomyReaction: hadEconomyReaction || Boolean(dropHighlight),
      });
      if (detected.didInventoryScan) {
        lastInventoryScanAtRef.current = nowMs;
      }
      if (detected.event) {
        triggerTelemetryScan(detected.event);
      }
    }
  }, [
    collection,
    accountScope,
    aiQuipPackRef,
    deliverProactiveNotice,
    enRef,
    evaluateProactiveEventQuip,
    flashHappy,
    hiddenRef,
    ordisAppearanceRef,
    playReaction,
    pushAmbientEvent,
    quickAskOpenRef,
    reactionPrefsRef,
    triggerTelemetryScan,
  ]);

  const evaluateActiveRelicRewards = useCallback(
    (staticData: RelicAdvisorStaticData) => {
      if (hiddenRef.current) return;
      const active = activeRelicRewardsRef.current;
      if (!active || active.cards.length === 0) return;
      const isEn = enRef.current;
      const snapshot = collectionRef.current;
      const displayName = craftingNames(staticData.items, isEn);
      const itemIds = active.cards.flatMap(c => (c.itemId ? [c.itemId] : []));
      const refPrices = rewardPrices(
        itemIds,
        staticData.slugs,
        priceSnapshotRef.current,
        cachedRewardQuote,
      );
      const mergedPrices = mergeRelicRewardPrices(
        refPrices.prices,
        active.liveQuotes,
        refPrices.fetchedAt,
      );
      const favorites = snapshot?.favorites ?? [];
      const candidates: RelicRewardCandidate[] = active.cards.map((c, index) => {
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
        const inventoryReady = isInventoryAvailable(snapshot);
        const parentOwnedCount = parentId
          ? (snapshot?.counts[parentId] ?? (inventoryReady ? 0 : null))
          : null;
        const parentRank =
          parentId &&
          snapshot?.ranks &&
          Object.prototype.hasOwnProperty.call(snapshot.ranks, parentId)
            ? snapshot.ranks[parentId]
            : null;
        const partOwnedCount = itemId
          ? (snapshot?.counts[itemId] ?? (inventoryReady ? 0 : null))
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
          price: itemId ? (mergedPrices[itemId] ?? null) : null,
          ducats: itemId ? (staticData.ducats[itemId] ?? null) : null,
          intactChance: itemId ? (staticData.intactChances[itemId] ?? null) : null,
          intactChanceRange: itemId ? (staticData.intactChanceRanges[itemId] ?? null) : null,
        };
      });

      const advice = rankRelicRewardChoices(candidates, isEn);
      if (!advice.best) return;
      const line = isEn ? advice.ordisLineEn : advice.ordisLineZh;
      const sig = `${active.rewardSession}|${advice.bestIndex}|${line}`;
      if (sig === lastRelicAdviceSigRef.current) return;
      lastRelicAdviceSigRef.current = sig;

      dismissReaction();
      quipSeedRef.current += 1;
      showBubble('relic', { text: line }, RELIC_ADVICE_DURATION_MS, false);
    },
    [collectionRef, dismissReaction, enRef, hiddenRef, priceSnapshotRef, showBubble],
  );

  // Live in-game Relic Reward advisor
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

      const rewardSession = typeof payload?.rewardSession === 'string' ? payload.rewardSession : '';
      const cardKey = JSON.stringify(rawCards.map(c => [c.itemId ?? null, c.text ?? '']));
      const prevActive = activeRelicRewardsRef.current;
      const sameCards =
        prevActive !== null &&
        prevActive.rewardSession === rewardSession &&
        prevActive.cardKey === cardKey;
      if (!sameCards) {
        activeRelicRewardsRef.current = {
          rewardSession,
          cardKey,
          startedAtMs: Date.now(),
          cards: rawCards,
          liveQuotes: {},
        };
      } else if (prevActive) {
        prevActive.startedAtMs = Date.now();
      }

      void loadRelicAdvisorStaticData()
        .then(staticData => {
          if (disposed || hiddenRef.current) return;
          const active = activeRelicRewardsRef.current;
          if (!active || active.rewardSession !== rewardSession || active.cardKey !== cardKey) {
            return;
          }

          const ids = [
            ...new Set(rawCards.flatMap(c => (c.itemId ? [c.itemId] : []))),
          ].filter(id => id !== FORMA_BLUEPRINT_ID && Boolean(staticData.slugs[id]));
          if (!sameCards && ids.length > 0) {
            void Promise.allSettled(
              ids.map(id =>
                rewardQuote(staticData.slugs[id]).then(q => {
                  if (disposed || (q.price == null && !q.fetchedAt)) return;
                  const current = activeRelicRewardsRef.current;
                  if (
                    !current ||
                    current.rewardSession !== rewardSession ||
                    current.cardKey !== cardKey
                  ) {
                    return;
                  }
                  current.liveQuotes[id] = { price: q.price, fetchedAt: q.fetchedAt };
                }),
              ),
            ).finally(() => {
              if (disposed || hiddenRef.current) return;
              const current = activeRelicRewardsRef.current;
              if (
                !current ||
                current.rewardSession !== rewardSession ||
                current.cardKey !== cardKey
              ) {
                return;
              }
              evaluateActiveRelicRewards(staticData);
            });
          } else {
            evaluateActiveRelicRewards(staticData);
          }
        })
        .catch(() => {});
    });

    const offPricesUpdated = listen('market-prices-updated', () => {
      if (disposed || hiddenRef.current) return;
      const active = activeRelicRewardsRef.current;
      if (!active || active.cards.length === 0) return;
      if (Date.now() - active.startedAtMs > RELIC_ADVICE_DURATION_MS + 2_000) {
        activeRelicRewardsRef.current = null;
        return;
      }
      const { rewardSession, cardKey, cards } = active;
      void loadRelicAdvisorStaticData()
        .then(staticData => {
          if (disposed || hiddenRef.current) return;
          const ids = [
            ...new Set(cards.flatMap(c => (c.itemId ? [c.itemId] : []))),
          ].filter(id => id !== FORMA_BLUEPRINT_ID && Boolean(staticData.slugs[id]));
          if (ids.length === 0) return;
          return Promise.allSettled(
            ids.map(id =>
              rewardQuote(staticData.slugs[id]).then(q => {
                if (disposed || (q.price == null && !q.fetchedAt)) return;
                const current = activeRelicRewardsRef.current;
                if (
                  !current ||
                  current.rewardSession !== rewardSession ||
                  current.cardKey !== cardKey
                ) {
                  return;
                }
                current.liveQuotes[id] = { price: q.price, fetchedAt: q.fetchedAt };
              }),
            ),
          ).then(() => {
            if (disposed || hiddenRef.current) return;
            const current = activeRelicRewardsRef.current;
            if (
              !current ||
              current.rewardSession !== rewardSession ||
              current.cardKey !== cardKey
            ) {
              return;
            }
            evaluateActiveRelicRewards(staticData);
          });
        })
        .catch(() => {});
    });

    const offEnded = listen('game-relic-rewards-ended', () => {
      if (disposed) return;
      activeRelicRewardsRef.current = null;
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
      void offPricesUpdated.then(unlisten => unlisten()).catch(() => {});
      void offEnded.then(unlisten => unlisten()).catch(() => {});
    };
  }, [evaluateActiveRelicRewards, hiddenRef]);

  // Keep active relic recommendation synced if live price snapshot refreshes mid-selection
  useEffect(() => {
    if (!native || !priceSnapshot || !activeRelicRewardsRef.current || hiddenRef.current) return;
    let cancelled = false;
    void loadRelicAdvisorStaticData()
      .then(staticData => {
        if (!cancelled) evaluateActiveRelicRewards(staticData);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [evaluateActiveRelicRewards, hiddenRef, priceSnapshot]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      clearTimeout(glitchTimerRef.current);
      clearTimeout(happyTimerRef.current);
      clearTimeout(smugTimerRef.current);
      clearTimeout(comfortTimerRef.current);
      clearTimeout(bubbleTimerRef.current);
      clearTimeout(alertTimerRef.current);
      clearTimeout(telemetryFxTimerRef.current);
      clearTimeout(reactionTimerRef.current);
      clearTimeout(reactionGlitchTimerRef.current);
      cancelAutonomousMove();
      clearBehaviorTimers();
      broadcastOrdisLiveReaction(null);
    };
  }, [cancelAutonomousMove, clearBehaviorTimers]);

  return {
    blinking,
    glitchActive,
    happyActive,
    smugActive,
    comfortActive,
    directorMoodOverride,
    directorLookYOverride,
    autonomousMood,
    propKind,
    behavior,
    behaviorRef,
    behaviorFacingRef,
    patrolOffset,
    bubble,
    bubbleRef,
    bubbleCopied,
    setBubbleCopied,
    setBubblePaused,
    alertQueue,
    activeAlert,
    hasActiveAlert,
    setAlertPaused,
    telemetryFx,
    reaction,
    reactionRef,
    lastReactionSnapshotRef,
    reactionVisible,
    hasReaction,
    setReactionPaused,
    beatAudioPeak,
    beatOnsetState,
    mediaPlayingState,
    flashGlitch,
    flashHappy,
    flashSmug,
    startBehavior,
    stopBehavior,
    wakeIfDozing,
    cancelAutonomousMove,
    showBubble,
    dismissBubble,
    clearBubble,
    dismissReaction,
    dismissCurrentAlert,
    handleOpenAlertTarget,
    speakIdleChatter,
    performShowcaseAction,
    triggerPokeGlitch,
    pushAmbientEvent,
    getRecentAmbientEvents,
    clearFoundryQueue,
  };
}
