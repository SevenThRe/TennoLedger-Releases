import {
  ArrowUp,
  ArrowUpRight,
  BellRing,
  CalendarCheck2,
  Camera,
  Check,
  Clock,
  Coins,
  Copy,
  EyeOff,
  History,
  ImagePlus,
  ListChecks,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PictureInPicture2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Scissors,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { invoke } from '@tauri-apps/api/core';
import { emit, emitTo, listen } from '@tauri-apps/api/event';
import { loadLedger, native } from './api';
import {
  ORDIS_CHAT_COMPACT_H,
  ORDIS_CHAT_COMPACT_W,
  ORDIS_CHAT_EXPANDED_H,
  ORDIS_CHAT_EXPANDED_W,
  ORDIS_DESKTOP_POS_KEY,
  ORDIS_QUICK_ASK_SHORTCUT_EVENT,
  ORDIS_QUICK_ASK_SHORTCUT_KEY,
  areOrdisFloatBoundsEqual,
  clampDesktopPetPosition,
  computeOrdisFloatWindowFrame,
  defaultDesktopPetPosition,
  doesViewportMatchFloatFrame,
  isOrdisFloatFrameResizing,
  ordisFloatBoundsSignature,
  parseDesktopPetPosition,
  parseQuickAskShortcut,
  pickMonitorForPoint,
  serializeDesktopPetPosition,
  snapDesktopPetToEdge,
  type OrdisDesktopPosition,
  type OrdisFloatWindowFrame,
  type OrdisQuickAskShortcut,
  type ScreenMonitorWorkArea,
} from './ordisFloatModel';
import { useEscapeHandler } from './escapeStack';
import { MOTION_DURATIONS, MOTION_EASE } from './motionModel';
import { useMotion } from './MotionProvider';
import Artwork from './Artwork';
import { fetchJsonCached } from './staticDataCache';
import OrdisAvatar, { type OrdisAvatarProps } from './OrdisAvatar';
import {
  computeActiveWindowAvoidanceOffset,
  computeDesktopCursorGaze,
  computeDesktopFlingBounds,
  createOrdisFlingState,
  findWindowPerchTarget,
  shouldLaunchOrdisFling,
  stepOrdisFling,
  stepPerchedTitlebarWalk,
  type DesktopWindowRect,
} from './ordisFloatPhysicsModel';
import { computeOrdisSwoopFrame } from './ordisRiveModel';
import {
  OrdisReactionCapsule,
  OrdisReactionFx,
} from './OrdisReactionFx';
import {
  BEHAVIOR_DURATIONS_MS,
  ORDIS_BEHAVIOR_EVENT,
  ORDIS_PET_SIZE_PRESETS,
  ORDIS_STATE_SYNC_EVENT,
  ORDIS_STORAGE_KEY,
  ORDIS_TRIGGERED_EVENT,
  ZERO_ORDIS_DRAG_INERTIA,
  clampOrdisPosition,
  computeOrdisDragInertia,
  computeOrdisEyeLook,
  computePatrolOffset,
  defaultOrdisState,
  normalizeOrdisPetSize,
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
  PLAYER_DEFEAT_COMFORT_WINDOW_MS,
  buildAutonomousShowPlan,
  evaluateLateNightOrSessionCare,
  evaluatePlayerDefeatReaction,
  parsePlayerDefeatPayload,
  pickAutonomousShow,
  type OrdisAutonomousMood,
  type OrdisAutonomousShowKind,
} from './ordisAutonomyModel';
import {
  NATIVE_ORDIS_DIRECTOR_EVENT,
  ORDIS_DIRECTOR_EVENT,
  parseOrdisDirectorCue,
  type OrdisDirectorCue,
  type OrdisDirectorMood,
} from './ordisDirectorModel';
import {
  ORDIS_FOUNDRY_PREVIEW_EVENT,
  buildFoundryOfficialNameMap,
  formatFoundryReadyBatchMessage,
  reconcileFoundryCompletions,
  selectPrimaryFoundryNotice,
  type FoundryCatalogItemLike,
  type FoundryOfficialNameEntry,
  type FoundryWatcherState,
  type OrdisFoundryReadyNotice,
} from './ordisFoundryModel';
import type { PendingRecipeMeta } from './pendingFoundryModel';
import { useOrdisFoundryPrefs } from './useOrdisFoundryPrefs';
import {
  useOrdisVoicePrefs,
  useOrdisVoiceSpeaking,
} from './useOrdisVoicePrefs';
import { prepareTextForOrdisSpeech, type ParalinguisticCue } from './ordisVoiceModel';
import {
  createOrdisSpeechStreamer,
  speakFastReflexAck,
  speakOrdisText,
  startOrdisVoiceCapture,
  startOrdisWakeWordListener,
  stopOrdisSpeech,
  type OrdisSpeechStreamer,
  type OrdisVoiceCaptureHandle,
  type OrdisWakeWordHandle,
} from './ordisVoiceRuntime';
import type { OrdisBodyZone, OrdisPropKind } from './ordisRiveModel';
import {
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
  pickOrdisIdleChatter,
  pickVoidPortalArrivalQuip,
  resolveAutonomousMotionDelayMs,
  resolveIdleChatterDelayMs,
  resolveInnerMonologueThresholdBoost,
  resolveProactiveSpeechCooldownMs,
  type OrdisIdleCategory,
  type OrdisTelemetryBaseline,
  type OrdisTelemetryScanEvent,
  type OrdisWorldAlertItem,
} from './ordisIdleChatterModel';
import {
  NATIVE_ORDIS_EMOTION_UPDATED_EVENT,
  ORDIS_EMOTION_UPDATED_EVENT,
  getLastOrbiterShipLog,
  listOrdisMemories,
  loadOrdisEmotionState,
  recordOrdisEmotionEvent,
  recordOrdisEpisode,
} from './assistant/memoryRuntime';
import { evaluateAndNotifyActiveGoals } from './assistant/goalRuntime';
import type { GoalLiveWorldSummary } from './ordisGoalModel';
import {
  beginLiveStreamHandoff,
  onLiveStreamHandoffAbort,
  publishLiveStreamHandoffPatch,
} from './ordisLiveStreamHandoff';
import { OrdisRegionSnipModal } from './OrdisRegionSnipModal';
import type { CaptureStatus } from './arbitrationRunModel';
import {
  createArbitrationCoPilotState,
  evaluateArbitrationLiveMilestone,
  evaluateTradeWhisperAdvice,
  parseTradeWhisperPayload,
  type ArbitrationCoPilotState,
} from './ordisCoPilotModel';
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
} from './ordisInterruptibilityModel';
import type { InnerMonologueTriggerKind } from './ordisInnerMonologueModel';
import {
  fetchDesktopInterruptibility,
  runInnerMonologueEvaluation,
} from './ordisInnerMonologueRuntime';
import {
  defaultOrdisEmotionState,
  mapEmotionMoodToAvatarMood,
  type OrdisEmotionState,
} from './ordisEmotionModel';
import type { AssistantAmbientContext } from './assistant/promptModel';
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
import { loadMarketPrices, useMarketPrices } from './useMarketPrices';
import { isTodoHudOpen, openTodoHud, subscribeTodoHudState, toggleTodoHud } from './todoRuntime';
import type { TodoSummaryCounts } from './useTodos';
import { inventoryTradeTarget } from './inventoryTrade';
import ResultCardRenderer from './assistant/ui/ResultCardRenderer';
import { ReasoningAccordion, ToolSummaryPill } from './assistant/ui/TraceInspector';
import MarkdownMessage from './MarkdownMessage';
import {
  ORDIS_LIVE_SELECTION_EVENT,
  detectClipboardCompanionHint,
  evaluateAfkPresenceTransition,
  type DesktopEnvironmentSnapshot,
  type DesktopWindowCategory,
  type LiveUiSelectionContext,
} from './desktopEnvironmentModel';
import {
  fetchDesktopEnvironmentSnapshot,
  getLiveUiSelection,
  readRecentCompanionUtterances,
  recordCompanionUtterance,
  useDesktopEnvironmentPrefs,
} from './useDesktopEnvironmentPrefs';
import type {
  AssistantImageAttachment,
  AssistantToolActivity,
  AssistantTurnTelemetry,
} from './assistantClient';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  getActiveAssistantProfile,
  isLikelyTextOnlyModel,
  parseStoredAssistantConfigStore,
  validateAssistantConfig,
  type AssistantConfigStoreV2,
  type AssistantResultCard,
} from './assistantConfigModel';
import type { TurnWorkingMemory } from './assistant/contextWindowModel';
import type { FollowUpChip } from './assistant/suggestionsModel';
import type {
  AssistantAppPage,
  AssistantMarketTradeTarget,
  AssistantNavigateTarget,
} from './assistantModel';
import type { AssistantSessionSummary, StoredUiMessage } from './assistant/sessionRuntime';
import './ordisCompanion.css';

const VIEWPORT_MARGIN = 16;
const TOP_OFFSET = 44;
const DRAG_THRESHOLD_PX = 6;
const DOCK_SNAP_THRESHOLD = 42;
const HOVER_CHIP_ENTER_DELAY_MS = 140;
const HOVER_LEAVE_GRACE_MS = 350;
const MENU_ESTIMATED_W = 240;
const MENU_ESTIMATED_H = 460;
const RELIC_ADVICE_DURATION_MS = 14_000;
const MAX_QUIP_HISTORY = 8;
const MAX_IDLE_CHATTER_HISTORY = 18;
const DOZE_IDLE_THRESHOLD_MS = 180_000;
const DOZE_NAP_MIN_MS = 35_000;
const DOZE_NAP_MAX_MS = 55_000;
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
  'idle_glitch',
  'prop_juggle',
  'prop_dunk',
  'screen_bonk',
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
      if (items.size === 0) {
        relicAdvisorStaticPromise = null;
      }
      return { items, sets, slugs, ducats, intactChances };
    });
  }
  return relicAdvisorStaticPromise;
}

type DesktopChatMessage = {
  id: string;
  seq?: number;
  role: 'user' | 'assistant';
  content: string;
  status?: 'thinking' | 'streaming' | 'done' | 'error';
  toolLabel?: string | null;
  reasoning?: string;
  tools?: AssistantToolActivity[];
  cards?: AssistantResultCard[];
  memory?: TurnWorkingMemory;
  followUps?: FollowUpChip[];
  telemetry?: AssistantTurnTelemetry;
  elapsedMs?: number;
  stopped?: boolean;
  interruptedByOperator?: boolean;
  hitStepLimit?: boolean;
  errorTitle?: string | null;
  errorDetail?: string | null;
  errorAction?: 'retry' | 'open_settings' | 'new_session' | 'none' | null;
  retryPrompt?: string;
  retryImages?: AssistantImageAttachment[];
  retryUserMsgId?: string;
  copied?: boolean;
  feedback?: 'up' | 'down';
  createdAtMs: number;
};

type RecentAmbientEventKind =
  | 'trade'
  | 'rare_drop'
  | 'defeat'
  | 'arbitration'
  | 'foundry'
  | 'physical_poke'
  | 'physical_fling'
  | 'mission'
  | 'custom';

type RecentAmbientEvent = {
  kind: RecentAmbientEventKind;
  summary: string;
  atMs: number;
};

const AMBIENT_EVENT_TTL_MS = 5 * 60_000;
const MAX_AMBIENT_EVENTS = 6;

type DesktopActionReceipt = {
  cardId: string;
  kind: 'app_proposal' | 'market_plan';
  title: string;
  phase: 'completed' | 'cancelled';
  succeededCount: number;
  failedCount: number;
  skippedCount: number;
  summary: string;
  atMs: number;
};

type ExtendedDesktopWorkingMemory = TurnWorkingMemory & {
  actionReceipts?: DesktopActionReceipt[];
};

function buildDesktopCardActionReceipt(
  card: AssistantResultCard,
  en: boolean,
  atMs = Date.now(),
): DesktopActionReceipt | null {
  if (card.kind === 'market_plan') {
    const phase = card.executionPhase;
    if (phase !== 'completed' && phase !== 'cancelled') return null;
    const ops = card.plan?.operations ?? [];
    const recMap =
      card.executionReceipts ??
      (card.executionReceipt ? { [card.executionReceipt.opId]: card.executionReceipt } : {});
    const values = Object.values(recMap);
    const succeededCount = values.filter(r => r.status === 'succeeded').length;
    const failedCount = values.filter(r => r.status === 'failed' || r.status === 'uncertain').length;
    const skippedCount = Math.max(0, ops.length - succeededCount - failedCount);
    const title = (en ? card.plan?.summaryEn : card.plan?.summaryZh)?.trim() || 'Market plan';
    const notes: string[] = [];
    for (const r of values) {
      if (r.status === 'failed' || r.status === 'uncertain') {
        const msg = (en ? r.messageEn : r.messageZh).trim();
        if (msg && notes.length < 2) notes.push(msg);
      }
    }
    const detail = notes.length > 0 ? ` (${notes.join('; ')})` : '';
    const summary =
      phase === 'cancelled'
        ? `market_plan "${title}" cancelled (${ops.length} op(s))`
        : `market_plan "${title}" completed: ${succeededCount} ok, ${failedCount} failed, ${skippedCount} skipped${detail}`;
    return {
      cardId: card.id,
      kind: 'market_plan',
      title,
      phase,
      succeededCount,
      failedCount,
      skippedCount,
      summary,
      atMs,
    };
  }
  if (card.kind === 'app_action_proposal') {
    const phase = card.executionPhase;
    if (phase !== 'completed' && phase !== 'cancelled') return null;
    const ops = card.plan.operations;
    const recMap = card.executionReceipts ?? {};
    const values = Object.values(recMap);
    const succeededCount = values.filter(r => r.status === 'succeeded').length;
    const failedCount = values.filter(r => r.status === 'failed' && !r.cancelled).length;
    const skippedCount = Math.max(0, ops.length - succeededCount - failedCount);
    const title = card.plan.title.trim() || 'Action proposal';
    const notes: string[] = [];
    for (const r of values) {
      if (r.status === 'failed' && !r.cancelled) {
        const msg = (en ? r.messageEn : r.messageZh).trim();
        if (msg && notes.length < 2) notes.push(msg);
      }
    }
    const detail = notes.length > 0 ? ` (${notes.join('; ')})` : '';
    const summary =
      phase === 'cancelled'
        ? `app_proposal "${title}" cancelled (${ops.length} op(s))`
        : `app_proposal "${title}" completed: ${succeededCount} ok, ${failedCount} failed, ${skippedCount} skipped${detail}`;
    return {
      cardId: card.id,
      kind: 'app_proposal',
      title,
      phase,
      succeededCount,
      failedCount,
      skippedCount,
      summary,
      atMs,
    };
  }
  return null;
}

function mergeDesktopActionReceiptIntoMemory(
  existing: TurnWorkingMemory | undefined,
  receipt: DesktopActionReceipt,
): ExtendedDesktopWorkingMemory {
  const prev = (existing ?? {}) as ExtendedDesktopWorkingMemory;
  const prevList = Array.isArray(prev.actionReceipts) ? prev.actionReceipts : [];
  const nextList = [...prevList.filter(r => r.cardId !== receipt.cardId), receipt].slice(-8);
  const receiptTag = `[Action Receipt: ${receipt.summary}]`;
  const prevSummary = (prev.plannerSummary ?? '').trim();
  const nextSummary = prevSummary.includes(receiptTag)
    ? prevSummary
    : prevSummary
      ? `${prevSummary} | ${receiptTag}`
      : receiptTag;
  return {
    ...prev,
    actionReceipts: nextList,
    plannerSummary: nextSummary.slice(0, 800),
  };
}

function readStoredConfigStore(): AssistantConfigStoreV2 {
  try {
    return parseStoredAssistantConfigStore(
      localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY),
      localStorage.getItem(ASSISTANT_CONFIG_STORAGE_KEY),
    );
  } catch {
    return parseStoredAssistantConfigStore(null, null);
  }
}

function normalizeWindowCategory(raw: string | undefined): DesktopWindowCategory {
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

type DesktopChatSessionMeta = {
  id: string;
  title: string;
  createdAtMs: number;
};

type BubbleKind =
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

type BubbleState = {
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

const DEFERRED_WHISPER_TTL_MS = 5 * 60_000;
const DEFERRED_NOTICE_TTL_MS = 20 * 60_000;

function deferredNoticeExpiresAt(kind: BubbleKind, nowMs: number): number {
  return nowMs + (kind === 'whisper' ? DEFERRED_WHISPER_TTL_MS : DEFERRED_NOTICE_TTL_MS);
}

function pruneExpiredDeferredNotices(
  queue: DeferredProactiveNotice[],
  nowMs: number,
): DeferredProactiveNotice[] {
  return queue.filter(n => n.expiresAtMs > nowMs);
}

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

function VoiceReactiveOrdisAvatar(props: OrdisAvatarProps) {
  return <OrdisAvatar {...props} voiceLevel={undefined} />;
}

export default function OrdisCompanion({
  desktopWindow = false,
  hidden,
  onHiddenChange,
  drawerOpen,
  assistantBusy,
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

  const [stored, setStored] = useState<OrdisStoredState>(() => ({
    ...readStoredOrdisState(),
    hidden,
  }));
  const petSize = normalizeOrdisPetSize(stored.petSize);
  const petSizeRef = useRef(petSize);
  petSizeRef.current = petSize;
  const [viewport, setViewport] = useState(getViewportSize);
  const [dragPos, setDragPos] = useState<OrdisPosition | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [hoverChipArmed, setHoverChipArmed] = useState(false);
  const hoverChipArmedRef = useRef(hoverChipArmed);
  hoverChipArmedRef.current = hoverChipArmed;
  const [blinking, setBlinking] = useState(false);
  const [glitchActive, setGlitchActive] = useState(false);
  const [happyActive, setHappyActive] = useState(false);
  const [smugActive, setSmugActive] = useState(false);
  const [comfortActive, setComfortActive] = useState(false);
  const [directorMoodOverride, setDirectorMoodOverride] = useState<OrdisDirectorMood | null>(null);
  const [directorLookYOverride, setDirectorLookYOverride] = useState<number | null>(null);
  const [autonomousMood, setAutonomousMood] = useState<OrdisAutonomousMood>('idle');
  const [propKind, setPropKind] = useState<OrdisPropKind>(0);
  const [look, setLook] = useState<OrdisEyeLook>(ZERO_LOOK);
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
  const [behavior, setBehavior] = useState<OrdisBehavior>('none');
  const [idleCycleTick, setIdleCycleTick] = useState(0);
  const [behaviorFacing, setBehaviorFacing] = useState<OrdisFacing | null>(null);
  const [patrolOffset, setPatrolOffset] = useState(ZERO_PATROL);
  const [spinNonce, setSpinNonce] = useState(0);
  const [dragInertia, setDragInertia] = useState<OrdisDragInertia>(ZERO_ORDIS_DRAG_INERTIA);
  const [flightVelocity, setFlightVelocity] = useState<{ vx: number; vy: number } | null>(null);
  const [diveTiltOverride, setDiveTiltOverride] = useState<number | null>(null);
  const [turnXOverride, setTurnXOverride] = useState<number | null>(null);
  const [bubble, setBubble] = useState<BubbleState | null>(null);
  const bubbleRef = useRef<BubbleState | null>(null);
  bubbleRef.current = bubble;
  const lastAnyBubbleAtRef = useRef(0);
  const [replyingToBubble, setReplyingToBubble] = useState<{
    id: number;
    kind: BubbleKind;
    text: string;
  } | null>(null);
  const replyingToBubbleRef = useRef(replyingToBubble);
  replyingToBubbleRef.current = replyingToBubble;
  const [bubblePaused, setBubblePaused] = useState(false);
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
  const [emotionState, setEmotionState] = useState<OrdisEmotionState>(() =>
    defaultOrdisEmotionState(),
  );
  const welcomedGapScopesRef = useRef<Set<string>>(new Set());
  const recentAmbientEventsRef = useRef<RecentAmbientEvent[]>([]);
  const [quickQueuedFollowUp, setQuickQueuedFollowUp] = useState('');
  const quickQueuedFollowUpRef = useRef('');
  const quickSteerPromptRef = useRef<string | null>(null);
  const runInlineQuickAskRef = useRef<
    (
      promptText: string,
      options?: {
        images?: readonly AssistantImageAttachment[];
        removeMsgIds?: readonly string[];
        voiceInitiated?: boolean;
        paralinguisticCue?: ParalinguisticCue | null;
      },
    ) => Promise<void>
  >(async () => {});
  const [menuPos, setMenuPos] = useState<OrdisPosition | null>(null);
  const [quickAskOpen, setQuickAskOpen] = useState(false);
  const [quickAskText, setQuickAskText] = useState('');
  const [quickAskDiscardConfirm, setQuickAskDiscardConfirm] = useState(false);
  const [pendingImages, setPendingImages] = useState<AssistantImageAttachment[]>([]);
  const pendingImagesRef = useRef<AssistantImageAttachment[]>(pendingImages);
  pendingImagesRef.current = pendingImages;
  const [capturingQuickScreen, setCapturingQuickScreen] = useState(false);
  const [quickAskNotice, setQuickAskNotice] = useState('');
  const quickAskFileInputRef = useRef<HTMLInputElement>(null);
  const [chatMessages, setChatMessages] = useState<DesktopChatMessage[]>([]);
  const chatMessagesRef = useRef<DesktopChatMessage[]>(chatMessages);
  chatMessagesRef.current = chatMessages;
  const desktopSessionRef = useRef<DesktopChatSessionMeta | null>(null);
  const desktopSavePromiseRef = useRef<Promise<unknown> | null>(null);
  const onStopActiveRunRef = useRef<(() => void) | null>(null);
  const draftCardPatchesRef = useRef<Map<string, Partial<AssistantResultCard>>>(new Map());
  const desktopRollingSummaryRef = useRef<string | null>(null);
  const desktopSummaryUptoSeqRef = useRef<number>(0);
  const [activeConfigStore, setActiveConfigStore] = useState<AssistantConfigStoreV2>(readStoredConfigStore);
  const activeAssistantConfig = useMemo(
    () => getActiveAssistantProfile(activeConfigStore),
    [activeConfigStore],
  );
  const activeAssistantConfigRef = useRef(activeAssistantConfig);
  activeAssistantConfigRef.current = activeAssistantConfig;
  const activeAiModel = activeAssistantConfig.model.trim();
  const [hasSavedAssistantKey, setHasSavedAssistantKey] = useState(false);
  const hasSavedAssistantKeyRef = useRef(hasSavedAssistantKey);
  hasSavedAssistantKeyRef.current = hasSavedAssistantKey;
  const [assistantKeyCheckLoaded, setAssistantKeyCheckLoaded] = useState(false);
  const assistantKeyCheckLoadedRef = useRef(assistantKeyCheckLoaded);
  assistantKeyCheckLoadedRef.current = assistantKeyCheckLoaded;
  const assistantConfigValidation = useMemo(
    () => validateAssistantConfig(activeAssistantConfig, hasSavedAssistantKey, ''),
    [activeAssistantConfig, hasSavedAssistantKey],
  );
  const aiDisabledNoKey = assistantKeyCheckLoaded && !assistantConfigValidation.ok;
  const aiDisabledBanner = useMemo(() => {
    if (!aiDisabledNoKey) return null;
    const missingKey = assistantConfigValidation.errors.some(e => e.code === 'missing_api_key');
    const missingModel = assistantConfigValidation.errors.some(e => e.code === 'empty_model');
    const invalidBaseUrl = assistantConfigValidation.errors.some(e => e.field === 'baseUrl');
    const firstErr = assistantConfigValidation.errors[0] ?? null;

    if (missingKey && !missingModel && !invalidBaseUrl) {
      return {
        title: L('AI 功能已关闭', 'AI Chat Disabled'),
        desc: L(
          '尚未填写 API 密钥，AI 对话处于关闭状态',
          'No API key configured. AI chat is currently disabled.',
        ),
        cta: L('前往设置填写 API 密钥', 'Configure API Key in Settings'),
        placeholder: L('请先前往设置填写 API 密钥…', 'Configure an API key in Settings first…'),
      };
    }
    if (!missingKey && missingModel && !invalidBaseUrl) {
      return {
        title: L('尚未选择模型', 'No Model Selected'),
        desc: L(
          'API 密钥已就绪，但当前服务商尚未选择模型，请前往设置拉取或填写模型 ID。',
          'Your API key is ready, but no model is selected yet. Pick or enter a model ID in Settings.',
        ),
        cta: L('前往设置选择模型', 'Select Model in Settings'),
        placeholder: L('请先前往设置选择模型…', 'Select a model in Settings first…'),
      };
    }
    if (missingKey) {
      return {
        title: L('AI 配置未完成', 'AI Setup Incomplete'),
        desc: L(
          '当前服务商尚未完成 API 密钥与模型配置，请前往设置补全。',
          'Complete the API key and model setup for the current provider in Settings.',
        ),
        cta: L('前往 AI 设置补全配置', 'Open AI Settings'),
        placeholder: L('请先在设置中完成 AI 配置…', 'Finish AI setup in Settings first…'),
      };
    }
    return {
      title: L('AI 配置无效', 'Invalid AI Configuration'),
      desc: firstErr
        ? en
          ? firstErr.messageEn
          : firstErr.messageZh
        : L(
            '当前 AI 服务商配置无效，请前往设置检查。',
            'Current AI provider configuration is invalid. Check Settings.',
          ),
      cta: L('前往 AI 设置检查', 'Check AI Settings'),
      placeholder: L('请先在设置中修正 AI 配置…', 'Fix AI configuration in Settings first…'),
    };
  }, [aiDisabledNoKey, assistantConfigValidation.errors, en]);
  const { prefs: envPrefs } = useDesktopEnvironmentPrefs(activeAssistantConfig.agenticVisionConsent);
  const envPrefsRef = useRef(envPrefs);
  envPrefsRef.current = envPrefs;
  const envSnapshotRef = useRef<DesktopEnvironmentSnapshot | null>(null);
  const [beatAudioPeak, setBeatAudioPeak] = useState(0);
  const [beatOnsetState, setBeatOnsetState] = useState(false);
  const [mediaPlayingState, setMediaPlayingState] = useState(false);
  const [quickSnipSource, setQuickSnipSource] = useState<AssistantImageAttachment | null>(null);
  const [quickSessionsOpen, setQuickSessionsOpen] = useState(false);
  const [quickRecentSessions, setQuickRecentSessions] = useState<AssistantSessionSummary[]>([]);
  const activeHandoffIdRef = useRef<string | null>(null);
  const lastRivenCaptureHashRef = useRef<string>('');
  const lastHeadPatInteractAtRef = useRef(0);
  const perchedWalkRef = useRef<{
    targetOffsetX: number | null;
    nextPauseUntilMs: number;
    winWidth: number;
    winX: number;
    winY: number;
  }>({ targetOffsetX: null, nextPauseUntilMs: 0, winWidth: 0, winX: 0, winY: 0 });
  const perchedWindowRef = useRef<{
    hwnd: number | null;
    offsetX: number;
    category: DesktopWindowCategory;
  } | null>(null);
  const [isPerchedOnWindow, setIsPerchedOnWindow] = useState(false);
  const afkStateRef = useRef<{ isAfk: boolean; afkStartedAtMs: number | null }>({
    isAfk: false,
    afkStartedAtMs: null,
  });
  const lastAfkReturnedRef = useRef<{ minutes: number; atMs: number } | null>(null);
  const liveUiSelectionRef = useRef<LiveUiSelectionContext | null>(getLiveUiSelection());
  const seenClipboardFingerprintsRef = useRef<Set<string>>(new Set());
  const [isDragOverImage, setIsDragOverImage] = useState(false);
  const imageDragDepthRef = useRef(0);
  const activeTtsSessionRef = useRef<{
    msgId: string;
    fullPlainText: string;
    streamer: OrdisSpeechStreamer;
    turnSettled: boolean;
    userStored?: StoredUiMessage;
    asstStored?: StoredUiMessage;
  } | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const chatRunIdRef = useRef(0);
  const chatThreadRef = useRef<HTMLDivElement>(null);
  const chatCopyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const { prefs: voicePrefs } = useOrdisVoicePrefs();
  const voicePrefsRef = useRef(voicePrefs);
  voicePrefsRef.current = voicePrefs;
  const voiceSpeaking = useOrdisVoiceSpeaking();
  const [voiceCaptureState, setVoiceCaptureState] = useState<'idle' | 'listening' | 'transcribing'>('idle');
  const voiceCaptureStateRef = useRef(voiceCaptureState);
  voiceCaptureStateRef.current = voiceCaptureState;
  const [voiceErrorText, setVoiceErrorText] = useState('');
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const voiceCaptureRef = useRef<OrdisVoiceCaptureHandle | null>(null);
  const wakeWordRef = useRef<OrdisWakeWordHandle | null>(null);
  const flingRafRef = useRef(0);
  const facingRef = useRef(facing);
  facingRef.current = facing;
  const [quickAskShortcut, setQuickAskShortcut] = useState<OrdisQuickAskShortcut>(() => {
    try {
      return parseQuickAskShortcut(localStorage.getItem(ORDIS_QUICK_ASK_SHORTCUT_KEY));
    } catch {
      return 'double_shift';
    }
  });
  const [hudOpen, setHudOpen] = useState(false);
  const quickAskRef = useRef<HTMLDivElement>(null);
  const quickAskInputRef = useRef<HTMLTextAreaElement>(null);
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
  const dragPollInFlightRef = useRef(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const hoverChipEnterTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const glitchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const happyTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const smugTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const comfortTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const directorTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const seenDirectorCueIdsRef = useRef<Set<string>>(new Set());
  const drawerOpenRef = useRef(drawerOpen);
  drawerOpenRef.current = drawerOpen;
  const foundryWatcherRef = useRef<FoundryWatcherState | null>(null);
  const foundryCatalogRef = useRef<{
    catalog: FoundryCatalogItemLike[];
    meta: PendingRecipeMeta;
    officialNames: Map<string, FoundryOfficialNameEntry>;
  } | null>(null);
  const foundryPrefsRef = useRef(foundryPrefs);
  foundryPrefsRef.current = foundryPrefs;
  const lastShowKindRef = useRef<OrdisAutonomousShowKind | null>(null);
  const recentDefeatTimestampsRef = useRef<number[]>([]);
  const ordisAppearanceRef = useRef(ordisAppearance);
  ordisAppearanceRef.current = ordisAppearance;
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
  const emotionStateRef = useRef(emotionState);
  emotionStateRef.current = emotionState;
  const [bubbleCopied, setBubbleCopied] = useState(false);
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
    lastVx?: number;
    lastVy?: number;
  } | null>(null);

  const prevHiddenRef = useRef(hidden);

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

  // Immediately stop any active TTS playback when transitioning to hidden.
  useEffect(() => {
    if (hidden && !prevHiddenRef.current) {
      stopOrdisSpeech();
      setSpeakingMsgId(null);
    }
    prevHiddenRef.current = hidden;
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
          perchedWindowRef.current = null;
          setIsPerchedOnWindow(false);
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
    };
    window.addEventListener('blur', onWindowBlur);
    return () => {
      alive = false;
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [isDesktopMode]);

  // Keep viewport measurements updated so Ordis re-clamps safely on window resize.
  useEffect(() => {
    if (isDesktopMode) return;
    const onResize = () => {
      setViewport(getViewportSize());
      setMenuPos(null);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [isDesktopMode]);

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
        petSizeRef.current,
        VIEWPORT_MARGIN,
        TOP_OFFSET,
      ),
    [stored, viewport.width, viewport.height],
  );

  const activePos = dragPos ?? restingPos;
  const posRef = useRef(activePos);
  posRef.current = activePos;

  const activeAlert = alertQueue[0] ?? null;
  const hasActiveAlert = activeAlert !== null;
  const blockedByDrawer = !isDesktopMode && drawerOpen;
  const effectiveDockedEdge = isDesktopMode
    ? (desktopPos?.dockedEdge ?? stored.dockedEdge)
    : stored.dockedEdge;
  const isDocked = !dragging && effectiveDockedEdge !== 'none';
  const reactionVisible = !dragging && !blockedByDrawer;
  const hasReaction = reaction !== null && reactionVisible;
  const hasChatHistory = chatMessages.length > 0;
  const showHoverChip =
    hovered &&
    hoverChipArmed &&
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
  }, [dragging, quickAskOpen, menuPos, hasReaction, hidden, blockedByDrawer]);
  const hasActiveAlertRef = useRef(hasActiveAlert);
  hasActiveAlertRef.current = hasActiveAlert;
  const hasReactionRef = useRef(hasReaction);
  hasReactionRef.current = hasReaction;

  const hasRegionSnip = quickSnipSource !== null;
  const desktopFrame = useMemo(() => {
    if (!isDesktopMode) return null;
    const anchor = desktopPos ?? defaultDesktopPetPosition(desktopMonitors, petSize);
    return computeOrdisFloatWindowFrame({
      petX: anchor.petX,
      petY: anchor.petY,
      monitors: desktopMonitors,
      petSize,
      showHoverChip,
      hasBubble: bubble !== null || activeAlert !== null,
      hasChatHistory: quickAskOpen && hasChatHistory,
      hasReaction,
      hasMenu: menuPos !== null,
      hasQuickAsk: quickAskOpen,
      hasQuickAskConfirm:
        quickAskDiscardConfirm ||
        pendingImages.length > 0 ||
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
    bubble,
    activeAlert,
    hasChatHistory,
    hasReaction,
    menuPos,
    quickAskOpen,
    quickAskDiscardConfirm,
    pendingImages.length,
    replyingToBubble,
    aiDisabledNoKey,
    hasRegionSnip,
    dragging,
  ]);

  useEffect(() => {
    if (!isDesktopMode) return;
    setDesktopPos(prev => {
      if (!prev) return prev;
      const clamped = clampDesktopPetPosition(prev.petX, prev.petY, desktopMonitorsRef.current, petSize);
      if (clamped.petX === prev.petX && clamped.petY === prev.petY) return prev;
      const next = { ...prev, petX: clamped.petX, petY: clamped.petY };
      writeDesktopPetPos(next);
      return next;
    });
  }, [isDesktopMode, petSize]);
  const renderedDesktopFrame = isDesktopMode ? (appliedDesktopFrame ?? desktopFrame) : null;
  const desktopBoundsMatched =
    !isDesktopMode ||
    (desktopFrame !== null && areOrdisFloatBoundsEqual(appliedDesktopFrame, desktopFrame));
  const hoverChipVisible = showHoverChip && desktopBoundsMatched;
  const desktopFrameRef = useRef(renderedDesktopFrame ?? desktopFrame);
  desktopFrameRef.current = renderedDesktopFrame ?? desktopFrame;

  if (renderedDesktopFrame) {
    posRef.current = { x: renderedDesktopFrame.petLocalX, y: renderedDesktopFrame.petLocalY };
  }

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

  const bumpIdleCycle = useCallback(() => {
    setIdleCycleTick(n => n + 1);
  }, []);

  const cancelAutonomousMove = useCallback(() => {
    const wasMoving = autonomousMovingRef.current;
    if (edgeRoamRafRef.current) {
      window.cancelAnimationFrame(edgeRoamRafRef.current);
      edgeRoamRafRef.current = 0;
    }
    if (flingRafRef.current) {
      window.cancelAnimationFrame(flingRafRef.current);
      flingRafRef.current = 0;
    }
    for (const id of voidPortalTimersRef.current) {
      clearTimeout(id);
    }
    voidPortalTimersRef.current = [];
    if (wasMoving) {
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
  }, [bumpIdleCycle]);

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
    [isDesktopMode],
  );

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
          const maxRight = Math.max(0, frame.windowLogicalW - (frame.petLocalX + petSizeRef.current) - safePad);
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

      // scan_beam & chatter_bob
      setBehaviorFacing(null);
      setPatrolOffset(ZERO_PATROL);
      schedule(() => stopBehavior(), BEHAVIOR_DURATIONS_MS[next]);
    },
    [clearBehaviorTimers, isDesktopMode, stopBehavior],
  );
  startBehaviorRef.current = startBehavior;

  const wakeIfDozing = useCallback(() => {
    lastInteractionAtRef.current = Date.now();
    if (behaviorRef.current === 'doze' && !reducedRef.current) {
      startBehavior('startle_wake');
    }
  }, [startBehavior]);

  // Keep resting inward facing synced whenever Ordis settles, resizes, or changes behavior override.
  useEffect(() => {
    if (dragging) return;
    if (isDesktopMode && desktopFrame) {
      const override = reduced ? null : behaviorFacing;
      setFacing(override ?? (desktopFrame.isOnRightHalf ? 'left' : 'right'));
      return;
    }
    setFacing(prev =>
      resolveOrdisFacing({
        centerX: activePos.x + petSizeRef.current / 2,
        viewportW: viewport.width,
        prevFacing: prev,
        behaviorFacingOverride: reduced ? null : behaviorFacing,
      }),
    );
  }, [
    isDesktopMode,
    desktopFrame?.isOnRightHalf,
    activePos.x,
    viewport.width,
    dragging,
    behaviorFacing,
    reduced,
  ]);

  // Clear Tier 2 autonomous behaviors when Reduce Motion, hidden, drag, in-app drawer, or menu activates.
  useEffect(() => {
    if (reduced || hidden || dragging || blockedByDrawer || menuPos !== null) {
      cancelAutonomousMove();
      stopBehavior();
    }
  }, [reduced, hidden, dragging, blockedByDrawer, menuPos, cancelAutonomousMove, stopBehavior]);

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
    bubbleStartedAtRef.current = 0;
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
        actionKind?: 'routine' | 'todo' | 'foundry';
        actionLabel?: string;
        copyText?: string;
        copyLabel?: string;
        suggestedPrompt?: string;
        heavyGlitch?: boolean;
        foundryNotice?: OrdisFoundryReadyNotice;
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
    [showBubble],
  );

  const evaluateProactiveEventQuip = useCallback(
    async (params: {
      kind: InnerMonologueTriggerKind;
      priority: ProactivePriority;
      title: string;
      detail: string;
      entities?: readonly string[];
      fallbackQuip: OrdisQuip;
    }): Promise<{ quip: OrdisQuip; text: string; suppressed: boolean }> => {
      const fallbackText = [
        params.fallbackQuip.text,
        params.fallbackQuip.glitchText ?? '',
        params.fallbackQuip.afterGlitchText ?? '',
      ]
        .join('')
        .trim();
      const nowMs = Date.now();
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
        return { quip: params.fallbackQuip, text: fallbackText, suppressed: true };
      }
      const cfg = activeAssistantConfigRef.current;
      if (cfg.proactiveLlmEnabled !== true) {
        if (isAmbientRemark) {
          lastAnyProactiveMsRef.current = nowMs;
        }
        return { quip: params.fallbackQuip, text: fallbackText, suppressed: false };
      }
      let hasKey = hasSavedAssistantKeyRef.current;
      if (!assistantKeyCheckLoadedRef.current) {
        try {
          const runtimeMod = await import('./assistantRuntime');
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
        return { quip: params.fallbackQuip, text: fallbackText, suppressed: false };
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
        minGlobalCooldownMs: globalCooldownMs,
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
      if (!outcome.verdict.speak) {
        const blockedByEnvOrCooldown =
          outcome.interruptibility.action === 'suppress_combat' ||
          outcome.interruptibility.action === 'suppress_busy' ||
          outcome.verdict.reason === 'kind_cooldown_active' ||
          outcome.verdict.reason === 'global_cooldown_active' ||
          outcome.verdict.reason === 'below_motivation_threshold';
        return {
          quip: params.fallbackQuip,
          text: fallbackText,
          suppressed: blockedByEnvOrCooldown && params.kind !== 'foundry_ready',
        };
      }
      lastMonologueByKindRef.current[params.kind] = nowMs;
      lastAnyProactiveMsRef.current = nowMs;
      if (outcome.usedLlm && outcome.quip) {
        return {
          quip: outcome.quip,
          text: outcome.text ?? fallbackText,
          suppressed: false,
        };
      }
      return { quip: params.fallbackQuip, text: fallbackText, suppressed: false };
    },
    [accountScope],
  );

  const effectiveBubblePaused =
    bubblePaused || quickAskOpen || dragging || hasReaction || hasActiveAlert;

  useEffect(() => {
    if (quickAskOpen || dragging || hasReaction || hasActiveAlert) {
      setBubblePaused(false);
    }
  }, [quickAskOpen, dragging, hasReaction, hasActiveAlert]);

  // Auto-dismiss comms bubble with clean pause/resume on hover or higher-priority occlusion.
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
            void playOrdisSound('glitch_micro');
          }
          setGlitchActive(true);
          clearTimeout(glitchTimerRef.current);
          glitchTimerRef.current = setTimeout(
            () => setGlitchActive(false),
            item.heavyGlitch ? 520 : 360,
          );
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
    [showBubble, startBehavior, stopBehavior],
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
      if (
        reducedRef.current ||
        hiddenRef.current ||
        !idlePrefsRef.current.autonomousMotion ||
        perchedWindowRef.current !== null
      ) {
        return false;
      }
      cancelAutonomousMove();
      const durationMs = 1600;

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
          const frame = computeOrdisSwoopFrame(t, startLogical, targetLogical, arcDirX, arcDirY);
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
        const frame = computeOrdisSwoopFrame(t, startPos, targetPos, arcDirX, arcDirY);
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
          bumpIdleCycle();
          return;
        }
        edgeRoamRafRef.current = window.requestAnimationFrame(step);
      };
      edgeRoamRafRef.current = window.requestAnimationFrame(step);
      return true;
    },
    [bumpIdleCycle, cancelAutonomousMove, isDesktopMode],
  );

  // Open a Void wormhole portal, vanish cleanly, teleport in 1 atomic step to a far edge on the SAME monitor, and emerge!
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
      if (!silent) {
        void playOrdisSound('void_portal_out');
      }
      if (ordisAppearanceRef.current !== 'sentinel') {
        playTelemetryFx('void_portal_out');
      }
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
            petSizeRef.current,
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
        if (!silent) {
          void playOrdisSound('void_portal_in');
        }
        if (ordisAppearanceRef.current !== 'sentinel') {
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
    [bumpIdleCycle, cancelAutonomousMove, isDesktopMode, playTelemetryFx, showBubble, startBehavior],
  );

  // Trigger an interactive idle show (currency prop juggle/Grineer hoop dunk, random short-circuit glitch, or screen bonk).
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
      const plan = forcedBehavior
        ? buildAutonomousShowPlan({
            behavior: forcedBehavior,
            snapshot: collectionRef.current,
            en: enRef.current,
            seed,
            forcedPropKind,
          })
        : pickAutonomousShow({
            snapshot: collectionRef.current,
            lastShow: lastShowKindRef.current,
            roll: Math.random(),
            en: enRef.current,
            seed,
          });

      lastShowKindRef.current = plan.behavior;
      setPropKind(plan.propKind);
      if (!silentSound) {
        void playOrdisSound(plan.behavior);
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
          plan.behavior === 'idle_glitch' ? 'glitch' : 'weird',
          plan.quip,
          plan.durationMs,
          false,
        );
      }
      return true;
    },
    [cancelAutonomousMove, isDesktopMode, showBubble, startBehavior],
  );

  // Listen for deterministic behavior trigger events (for testing & keyboard/menu shortcuts; strictly Tier 2 gated).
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
        detail === 'screen_bonk'
      ) {
        lastInteractionAtRef.current = Date.now();
        startAutonomousShow(detail);
        return;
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
          obj.behavior === 'screen_bonk'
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
          inward = anchor.petX + (petSizeRef.current * scale) / 2 >= mon.x + mon.width / 2 ? 'left' : 'right';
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
    startEdgeRoam,
    startVoidPortalBlink,
    triggerTelemetryScan,
    cancelAutonomousMove,
    clearBehaviorTimers,
    isDesktopMode,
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

  const updateQuickQueuedFollowUp = useCallback((next: string) => {
    quickQueuedFollowUpRef.current = next;
    setQuickQueuedFollowUp(next);
  }, []);

  // Load persistent Ordis emotion state, subscribe to cross-window updates, and greet after >=6h gap.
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
              showBubble('ready', res.quip, 7500, false);
            });
          }
        }
      })
      .catch(() => {});

    const onWindowEmotion = (ev: Event) => {
      const detail = (
        ev as CustomEvent<{ accountScope?: string; state?: OrdisEmotionState } | OrdisEmotionState | undefined>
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
  }, [accountScope, evaluateProactiveEventQuip, showBubble]);

  // Escalating poke reaction: 1 → startle_wake + curious quip; 2 → spin_joy + happy quip; 3+ → glitch outburst!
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
  }, [accountScope, en, pushAmbientEvent, reduced, showBubble, startBehavior, stopBehavior]);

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
  // When `autonomousMotion` is ON (and not docked): rotates shows, void_portal_blink, edge_roam, look_around, patrol_hop, and bounded naps at 3m.
  // When `autonomousMotion` is OFF or docked to an edge: keeps in-place quirks, prop tricks, look_around, and bounded naps without leaving perch!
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
      const randomWait = resolveAutonomousMotionDelayMs(
        idlePrefsRef.current,
        calmAnchored,
        Math.random(),
      );
      const timeUntilDoze = useOsPresenceDoze
        ? randomWait
        : Math.max(2000, DOZE_IDLE_THRESHOLD_MS - idleMs);
      const delay = Math.min(randomWait, timeUntilDoze);
      timerId = setTimeout(() => {
        if (!alive || document.visibilityState !== 'visible') return;
        if (
          !(native && envPrefsRef.current.windowAndPresence) &&
          Date.now() - lastInteractionAtRef.current >= DOZE_IDLE_THRESHOLD_MS
        ) {
          startBehavior('doze');
          return;
        }
        behaviorSeedRef.current += 1;
        const seed = behaviorSeedRef.current + Math.floor(Math.random() * 7);

        if (!idlePrefsRef.current.autonomousMotion || isDocked || isPerchedOnWindow) {
          startBehavior('look_around');
          return;
        }

        const roll = Math.random();
        if (roll < 0.1 && startAutonomousShow(undefined, undefined, true, true)) {
          return;
        }
        if (roll < 0.16 && startVoidPortalBlink(seed, false, true)) {
          return;
        }
        if (roll < 0.28 && startEdgeRoam(seed)) {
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
    behavior,
    idleCycleTick,
    startBehavior,
    startAutonomousShow,
    stopBehavior,
    cancelAutonomousMove,
    startEdgeRoam,
    startVoidPortalBlink,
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

  // Autonomous local idle chatter scheduler (puns, weird signals, Warframe lore, live/evergreen farm nudges; 0 API key).
  // Runs independently of `doze`, `docked`, and `reduced` (Tier 1 fade bubble still works in reduced motion).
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
        lastAnyBubbleAtRef.current > 0 ? Math.max(0, Date.now() - lastAnyBubbleAtRef.current) : targetInterval;
      const delay = Math.max(targetInterval, targetInterval - sinceLastBubble + 30_000);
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

  // Subscription notification takeover: Ordis receives real-time `world-notification` broadcasts,
  // performs an alert warning posture, and shows a dedicated non-blocking alert bubble (never interrupting active chats!).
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
    alertStartedAtRef.current = 0;
    setAlertPaused(false);
  }, [activeAlert?.id, cancelAutonomousMove, playTelemetryFx, startBehavior]);

  const effectiveAlertPaused = alertPaused || dragging;

  useEffect(() => {
    if (dragging) {
      setAlertPaused(false);
    }
  }, [dragging]);

  // Auto-dismiss active alert bubble with hover & occlusion pause/resume.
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
      setHappyActive(true);
      clearTimeout(happyTimerRef.current);
      happyTimerRef.current = setTimeout(() => setHappyActive(false), 2600);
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
        showBubble('ready', res.quip, 8500, false);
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
        showBubble('weird', res.quip, 7200, false);
      });
    });
    return () => {
      disposed = true;
      void offPromise.then(fn => fn()).catch(() => {});
      void offArb.then(fn => fn()).catch(() => {});
      void offRivenOpen.then(fn => fn()).catch(() => {});
    };
  }, [hidden, accountScope, evaluateProactiveEventQuip, triggerTelemetryScan, showBubble, pushAmbientEvent]);

  // Poll desktop interruptibility every 15s (native mode) and track real Warframe gameplay session time.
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
          const boundsInfo = computeDesktopFlingBounds(mons, curPos.petX, curPos.petY, petSizeRef.current);
          if (boundsInfo) {
            void invoke<DesktopWindowRect[]>('ordis_float_list_window_edges')
              .then(windows => {
                if (!alive || !Array.isArray(windows) || perchedWindowRef.current) return;
                const fg = windows.find(w => w.isForeground && w.category === 'game');
                const avoidance = computeActiveWindowAvoidanceOffset(
                  { x: curPos.petX, y: curPos.petY, width: petSizePhys, height: petSizePhys },
                  fg,
                  boundsInfo.bounds,
                );
                if (avoidance.shouldMove) {
                  animateDesktopPetGlide(avoidance.targetX, avoidance.targetY, 280);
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
  }, [hidden, animateDesktopPetGlide, deliverProactiveNotice, isDesktopMode]);

  // Poll Desktop Environment Snapshot every 4s (Switch 1: window titlebar riding & OS AFK presence; Switch 2: media & WASAPI beat sync).
  useEffect(() => {
    if (!envPrefs.windowAndPresence) {
      perchedWindowRef.current = null;
      setIsPerchedOnWindow(false);
      if (isDesktopMode) {
        void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
      }
      afkStateRef.current = { isAfk: false, afkStartedAtMs: null };
    }
    if (!envPrefs.mediaAndBeatSync) {
      setMediaPlayingState(false);
      setBeatAudioPeak(0);
      setBeatOnsetState(false);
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
            const monitor = pickMonitorForPoint(tw.x, tw.y, mons);
            const scale = monitor && monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
            const petSizePhys = Math.round(petSizeRef.current * scale);
            const minTop = monitor ? monitor.y : 0;
            if (tw.y - minTop < Math.round(petSizePhys * 0.65)) {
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
              if (
                !cur ||
                Math.hypot(clamped.petX - cur.petX, clamped.petY - cur.petY) >= 2
              ) {
                animateDesktopPetGlide(clamped.petX, clamped.petY, 220);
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
        setMediaPlayingState(snapshot.mediaPlaying);
        setBeatAudioPeak(snapshot.audioPeak);
        setBeatOnsetState(Boolean(snapshot.beatOnset));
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
    animateDesktopPetGlide,
    deliverProactiveNotice,
    evaluateProactiveEventQuip,
    startBehavior,
    wakeIfDozing,
  ]);

  // Real-time 0ms WinEventHook perched window tracking + gentle titlebar strolling.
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
      setDesktopPos({ petX: clamped.petX, petY: clamped.petY, dockedEdge: 'none' });
    });
    return () => {
      disposed = true;
      void offSync.then(fn => fn()).catch(() => {});
    };
  }, [isDesktopMode, hidden, envPrefs.windowAndPresence]);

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
        pauseMinMs,
        pauseMaxMs,
      });
      walkMeta.targetOffsetX = stepped.targetOffsetX;
      walkMeta.nextPauseUntilMs = stepped.nextPauseUntilMs;
      if (Math.abs(stepped.offsetX - perched.offsetX) >= 0.5) {
        perched.offsetX = stepped.offsetX;
        setFacing(stepped.facing);
        const clamped = clampDesktopPetPosition(
          Math.round(walkMeta.winX + stepped.offsetX),
          Math.round(walkMeta.winY - petSizePhys + stepped.walkBobY),
          mons,
          petSizeRef.current,
        );
        setDesktopPos({ petX: clamped.petX, petY: clamped.petY, dockedEdge: 'none' });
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
  ]);

  // Fast 180ms WASAPI beat-onset pulse while active media is playing so MediaBeatTracker resolves real BPM & transient onsets.
  useEffect(() => {
    if (hidden || !native || !envPrefs.mediaAndBeatSync || !mediaPlayingState) {
      setBeatOnsetState(false);
      return;
    }
    let alive = true;
    const pulseTimer = setInterval(() => {
      void invoke<[number, boolean, number]>('audio_session_beat_pulse')
        .then(res => {
          if (!alive || !Array.isArray(res)) return;
          setBeatAudioPeak(typeof res[0] === 'number' ? res[0] : 0);
          setBeatOnsetState(Boolean(res[1]));
        })
        .catch(() => {});
    }, 180);
    return () => {
      alive = false;
      clearInterval(pulseTimer);
    };
  }, [hidden, envPrefs.mediaAndBeatSync, mediaPlayingState]);

  // Deep-sleep dreaming bubble while dozing so Ordis feels quietly alive on the desk.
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
  }, [behavior, hidden, quickAskOpen, idlePrefs.enabled, showBubble]);

  // Keep live in-app UI item selection synced across main window and floating pet window.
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
  }, []);

  // Switch 4 (`clipboardAssist`): gentle opt-in clipboard check on focus & 10s poll for WFM whispers / build snippets.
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
  }, [hidden, envPrefs.clipboardAssist, showBubble]);

  // Listen to live EE.log mission phase transitions, trade whispers, and arbitration updates.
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
      pushAmbientEvent('trade', `Whisper from ${advice.player}${advice.matchedItemName ? ` (${advice.matchedItemName})` : ''}`);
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

    return () => {
      disposed = true;
      void offMission.then(fn => fn()).catch(() => {});
      void offWhisper.then(fn => fn()).catch(() => {});
      void offArbUpdate.then(fn => fn()).catch(() => {});
      void offCombatTelemetry.then(fn => fn()).catch(() => {});
    };
  }, [hidden, accountScope, deliverProactiveNotice, evaluateProactiveEventQuip, pushAmbientEvent]);

  // Periodic 60s persistent goal evaluator -> Inner Monologue -> interruptibility-gated bubble + TTS + episode.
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
          const runtimeMod = await import('./assistantRuntime');
          const [saved, envProfiles] = await Promise.all([
            runtimeMod.listSavedAssistantKeyProfiles().catch(() => [] as string[]),
            runtimeMod.listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>),
          ]);
          hasSavedKey = saved.includes(profile.id) || Boolean(envProfiles[profile.id]);
        }
      } catch {
        // Fall back to deterministic local quip
      }

      const memories = await listOrdisMemories({ accountScope, limit: 30 }).catch(() => []);
      const outcome = await runInnerMonologueEvaluation({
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
        memories,
        emotionState: emotionStateRef.current,
        lang,
        config: activeCfg,
        profileId: activeCfg?.id,
        hasSavedKey,
        nowMs,
        persistEpisode: true,
      });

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
  }, [hidden, accountScope, deliverProactiveNotice]);

  // Gentle late-night & continuous Warframe gameplay care check (90-min cooldown).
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
  }, [hidden, dragging, accountScope, deliverProactiveNotice]);

  // Listen for live EE.log player death / downed / mission-failed events -> smug banter or warm comfort!
  useEffect(() => {
    if (hidden) return;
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
      void playOrdisSound(plan.soundKind);

      if (plan.mood === 'comfort') {
        clearTimeout(smugTimerRef.current);
        setSmugActive(false);
        setComfortActive(true);
        clearTimeout(comfortTimerRef.current);
        comfortTimerRef.current = setTimeout(() => setComfortActive(false), plan.durationMs);
      } else {
        clearTimeout(comfortTimerRef.current);
        setComfortActive(false);
        setSmugActive(true);
        clearTimeout(smugTimerRef.current);
        smugTimerRef.current = setTimeout(() => setSmugActive(false), plan.durationMs);
      }

      const rawFailureReason =
        rawPayload && typeof rawPayload === 'object' && typeof (rawPayload as { failureReason?: unknown }).failureReason === 'string'
          ? ((rawPayload as { failureReason: string }).failureReason).trim()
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
      void evaluateProactiveEventQuip({
        kind: 'defeat_streak',
        priority: recent.length >= 2 ? 'high' : 'normal',
        title: enRef.current ? 'Operator combat setback' : '指挥官战斗受挫',
        detail: defeatDetail,
        entities: parsed.killer ? [parsed.killer] : undefined,
        fallbackQuip: plan.quip,
      }).then(res => {
        if (disposed || res.suppressed || quickAskOpenRef.current) return;
        showBubble('weird', res.quip, plan.durationMs, false);
      });
    };

    const onBrowserDefeat = (e: Event) => {
      handleDefeatPayload((e as CustomEvent<unknown>).detail);
    };
    window.addEventListener('tennoledger-ordis-player-defeat', onBrowserDefeat);
    let disposed = false;
    const offNative = native
      ? listen<unknown>('game-player-defeat', event => {
          if (!disposed) handleDefeatPayload(event.payload);
        })
      : null;

    return () => {
      disposed = true;
      clearTimeout(smugTimerRef.current);
      clearTimeout(comfortTimerRef.current);
      window.removeEventListener('tennoledger-ordis-player-defeat', onBrowserDefeat);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [hidden, accountScope, evaluateProactiveEventQuip, showBubble, wakeIfDozing, pushAmbientEvent]);

  // AI Puppet Director: executes single or multi-beat custom Rive choreography from `ordis_perform` or inline tags!
  useEffect(() => {
    if (hidden) return;
    const clearDirectorTimers = () => {
      for (const id of directorTimersRef.current) clearTimeout(id);
      directorTimersRef.current = [];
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
            void playOrdisSound(step.sound);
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
                  step.action === 'screen_bonk')
              ) {
                void playOrdisSound(step.action);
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

      // Cleanly settle overrides after the last beat completes.
      directorTimersRef.current.push(
        setTimeout(() => {
          setDirectorMoodOverride(null);
          setPropKind(0);
          setTurnXOverride(null);
          setDirectorLookYOverride(null);
          setDiveTiltOverride(null);
          setBehaviorFacing(null);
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
      setDirectorMoodOverride(null);
      setDirectorLookYOverride(null);
      window.removeEventListener(ORDIS_DIRECTOR_EVENT, onBrowserCue);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [hidden, cancelAutonomousMove, showBubble, startBehavior, startVoidPortalBlink, wakeIfDozing]);

  // Real-time Foundry completion watcher: strictly ignores items finished before app open,
  // showcases newly finished items with their Warframe artwork, and honors category/whitelist filters.
  const announceFoundryReady = useCallback(
    (input: OrdisFoundryReadyNotice | readonly OrdisFoundryReadyNotice[]) => {
      if (hiddenRef.current) return;
      const list = Array.isArray(input) ? input : [input];
      if (list.length === 0) return;
      const primary = selectPrimaryFoundryNotice(list);
      wakeIfDozing();
      void playOrdisSound('scan_complete');
      if (!reducedRef.current) {
        setHappyActive(true);
        clearTimeout(happyTimerRef.current);
        happyTimerRef.current = setTimeout(() => setHappyActive(false), 2600);
        startBehavior('spin_joy');
      }
      quipSeedRef.current += 1;
      const text = formatFoundryReadyBatchMessage(list, enRef.current);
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
        showBubble(
          'foundry',
          res.quip,
          7200,
          false,
          {
            actionKind: 'foundry',
            actionLabel: enRef.current ? 'Click to inspect Foundry →' : '点击查看铸造厂 →',
            foundryNotice: primary,
          },
        );
      });
    },
    [evaluateProactiveEventQuip, pushAmbientEvent, showBubble, startBehavior, wakeIfDozing],
  );

  const [foundryQueue, setFoundryQueue] = useState<OrdisFoundryReadyNotice[]>([]);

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

  // Dequeue queued Foundry completion notices once no higher-priority UI blocks the bubble.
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
      const snap = collectionRef.current;
      const entries = snap?.pendingRecipeEntries;
      if (!Array.isArray(entries)) return;

      if (!foundryCatalogRef.current) {
        try {
          const [catJson, resIdx, officialMod] = await Promise.all([
            fetchJsonCached<{ items?: FoundryCatalogItemLike[] }>('/catalog.json', 'Catalog unavailable'),
            fetchJsonCached<PendingRecipeMeta>('/resource-index.json', 'Resource index unavailable').catch(() => null),
            import('./officialItemNamesData').catch(() => null),
          ]);
          if (!alive) return;
          foundryCatalogRef.current = {
            catalog: Array.isArray(catJson?.items) ? catJson.items : [],
            meta: resIdx ?? undefined,
            officialNames: officialMod
              ? buildFoundryOfficialNameMap(officialMod.officialItemNames)
              : new Map(),
          };
        } catch {
          return;
        }
      }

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

    const handlePreviewFoundryNotice = (detail: OrdisFoundryReadyNotice | null | undefined) => {
      if (!detail || !detail.itemId) return;
      if (quickAskOpenRef.current || hasReactionRef.current || hasActiveAlertRef.current) {
        enqueueFoundryNotices(detail);
      } else {
        announceFoundryReady(detail);
      }
    };

    const onPreviewFoundry = (e: Event) => {
      handlePreviewFoundryNotice((e as CustomEvent<OrdisFoundryReadyNotice | undefined>).detail);
    };
    window.addEventListener(ORDIS_FOUNDRY_PREVIEW_EVENT, onPreviewFoundry);
    let disposed = false;
    const offNativePreview = isDesktopMode
      ? listen<OrdisFoundryReadyNotice>('ordis-foundry-preview', event => {
          if (disposed) return;
          handlePreviewFoundryNotice(event.payload);
        })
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
    enqueueFoundryNotices,
    isDesktopMode,
  ]);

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
    if (hidden || reduced || blockedByDrawer || dragging || menuPos !== null) {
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
      setLook(ZERO_LOOK);
      if (behaviorFacingRef.current === null) {
        const frame = desktopFrameRef.current;
        if (isDesktopMode && frame) {
          setFacing(frame.isOnRightHalf ? 'left' : 'right');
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
  }, [hidden, reduced, blockedByDrawer, dragging, menuPos, isDesktopMode, wakeIfDozing]);

  // Low-power desktop-wide cursor gaze (8Hz poll via `ordis_float_cursor_pos`, paused when hidden/inactive/reduced).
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
          const gaze = computeDesktopCursorGaze({
            cursorX: cursor[0],
            cursorY: cursor[1],
            petX: dPos.petX,
            petY: dPos.petY,
            petSizeLogical: petSizeRef.current,
            scaleFactor: frame.scaleFactor,
            isOnRightHalf: frame.isOnRightHalf,
            prevFacing: facingRef.current,
            maxDistanceLogical: 185,
          });
          setLook(prev =>
            prev.dx === gaze.look.dx &&
            prev.dy === gaze.look.dy &&
            prev.tiltDeg === gaze.look.tiltDeg &&
            prev.engaged === gaze.look.engaged
              ? prev
              : gaze.look,
          );
          if (behaviorFacingRef.current === null) {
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
  }, [isDesktopMode, hidden, reduced, blockedByDrawer, dragging, menuPos, quickAskOpen]);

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
    if (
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
  }, [pushAmbientEvent, rememberQuip, startBehavior]);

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
        existingPendingDedupe: pendingDedupeRef.current,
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
            })
          : null;
      if (dropHighlight && !hadEconomyReaction) {
        lastRareDropAtRef.current = nowMs;
        if (dropHighlight.kind === 'rare_drop') {
          setHappyActive(true);
          clearTimeout(happyTimerRef.current);
          happyTimerRef.current = setTimeout(() => setHappyActive(false), 2200);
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
          showBubble('weird', res.quip, 8000, false);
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
  }, [collection, accountScope, evaluateProactiveEventQuip, playReaction, pushAmbientEvent, showBubble, triggerTelemetryScan]);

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
      clearTimeout(hoverChipEnterTimerRef.current);
      clearTimeout(hoverLeaveTimerRef.current);
      clearTimeout(boundsCommitFallbackTimerRef.current);
      if (boundsCommitRafRef.current) {
        window.cancelAnimationFrame(boundsCommitRafRef.current);
        boundsCommitRafRef.current = 0;
      }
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
    if (!hoverChipArmedRef.current) {
      clearTimeout(hoverChipEnterTimerRef.current);
      hoverChipEnterTimerRef.current = setTimeout(() => {
        setHoverChipArmed(true);
      }, HOVER_CHIP_ENTER_DELAY_MS);
    }
  };

  const handleMouseLeave = () => {
    clearTimeout(hoverChipEnterTimerRef.current);
    clearTimeout(hoverLeaveTimerRef.current);
    hoverLeaveTimerRef.current = setTimeout(() => {
      setHovered(false);
      setHoverChipArmed(false);
    }, HOVER_LEAVE_GRACE_MS);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    clearTimeout(hoverChipEnterTimerRef.current);
    cancelAutonomousMove();
    wakeIfDozing();
    setMenuPos(null);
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
            const fallback = defaultDesktopPetPosition(mons, petSizeRef.current);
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
      e.currentTarget.setPointerCapture(e.pointerId);
      perchedWindowRef.current = null;
      setIsPerchedOnWindow(false);
      if (isDesktopMode) {
        void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
      }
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
                  pushAmbientEvent('physical_fling', `Operator flung Ordis into screen edge (bounce #${bounceCount})`);
                  const highImpact = preSpeedLogical >= 11 && !reducedRef.current;
                  if (highImpact) {
                    startBehavior('screen_bonk');
                    setGlitchActive(true);
                    clearTimeout(glitchTimerRef.current);
                    glitchTimerRef.current = setTimeout(() => setGlitchActive(false), 320);
                  }
                  if (document.visibilityState === 'visible' && !drawerOpenRef.current) {
                    void playOrdisSound(highImpact ? 'screen_bonk' : 'glitch_micro');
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
            appearance: currentStored.appearance,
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
            maxX: Math.max(VIEWPORT_MARGIN, viewportRef.current.width - petSizeRef.current - VIEWPORT_MARGIN),
            minY: TOP_OFFSET,
            maxY: Math.max(TOP_OFFSET, viewportRef.current.height - petSizeRef.current - VIEWPORT_MARGIN),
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
              pushAmbientEvent('physical_fling', `Operator flung Ordis into screen edge (bounce #${bounceCount})`);
              const highImpact = preSpeedLogical >= 11 && !reducedRef.current;
              if (highImpact) {
                startBehavior('screen_bonk');
                setGlitchActive(true);
                clearTimeout(glitchTimerRef.current);
                glitchTimerRef.current = setTimeout(() => setGlitchActive(false), 320);
              }
              if (document.visibilityState === 'visible' && !drawerOpenRef.current) {
                void playOrdisSound(highImpact ? 'screen_bonk' : 'glitch_micro');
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
  };

  const openQuickAsk = useCallback(
    (fromBubble?: BubbleState | null) => {
      const targetBubble = fromBubble !== undefined ? fromBubble : bubbleRef.current;
      if (targetBubble) {
        const fullText = [
          targetBubble.quip.text,
          targetBubble.quip.glitchText ?? '',
          targetBubble.quip.afterGlitchText ?? '',
        ]
          .join('')
          .trim();
        if (fullText) {
          setReplyingToBubble({
            id: targetBubble.id,
            kind: targetBubble.kind,
            text: fullText,
          });
        }
        if (targetBubble.suggestedPrompt && !quickAskTextRef.current.trim()) {
          setQuickAskText(targetBubble.suggestedPrompt);
        }
      }
      setMenuPos(null);
      dismissBubble();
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
    },
    [dismissBubble, isDesktopMode],
  );

  const requestCloseQuickAsk = useCallback(() => {
    if (!quickAskOpenRef.current) return;
    if (
      (quickAskTextRef.current.trim().length === 0 && pendingImagesRef.current.length === 0) ||
      chatMessagesRef.current.length > 0
    ) {
      setQuickAskDiscardConfirm(false);
      setQuickAskOpen(false);
      return;
    }
    setQuickAskDiscardConfirm(true);
  }, []);

  const confirmDiscardQuickAsk = useCallback(() => {
    setQuickAskDiscardConfirm(false);
    setQuickAskText('');
    setPendingImages([]);
    setReplyingToBubble(null);
    setQuickAskNotice('');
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

  const queueDesktopSave = useCallback((task: () => Promise<unknown>) => {
    const prev = desktopSavePromiseRef.current ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(task)
      .catch(() => {});
    desktopSavePromiseRef.current = next;
    void next.finally(() => {
      if (desktopSavePromiseRef.current === next) {
        desktopSavePromiseRef.current = null;
      }
    });
    return next;
  }, []);

  // Keep Quick Ask's active AI config & saved-key availability synced with Settings -> Ordis across windows.
  useEffect(() => {
    let alive = true;
    const refreshConfigAndKeys = async () => {
      const nextStore = readStoredConfigStore();
      if (!alive) return;
      setActiveConfigStore(nextStore);
      const profile = getActiveAssistantProfile(nextStore);
      try {
        const runtimeMod = await import('./assistantRuntime');
        let [savedProfiles, envProfiles] = await Promise.all([
          runtimeMod.listSavedAssistantKeyProfiles().catch(() => [] as string[]),
          runtimeMod.listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>),
        ]);
        if (savedProfiles.includes('__legacy__') && !savedProfiles.includes(profile.id)) {
          try {
            await runtimeMod.migrateLegacyAssistantKey(profile.id);
            savedProfiles = await runtimeMod
              .listSavedAssistantKeyProfiles()
              .catch(() => savedProfiles);
          } catch {
            // Keep existing savedProfiles
          }
        }
        if (!alive) return;
        setHasSavedAssistantKey(
          savedProfiles.includes(profile.id) || Boolean(envProfiles[profile.id]),
        );
      } catch {
        if (!alive) return;
        setHasSavedAssistantKey(false);
      } finally {
        if (alive) {
          setAssistantKeyCheckLoaded(true);
        }
      }
    };
    void refreshConfigAndKeys();
    const onSync = () => {
      void refreshConfigAndKeys();
    };
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === ASSISTANT_PROFILES_STORAGE_KEY ||
        e.key === ASSISTANT_CONFIG_STORAGE_KEY ||
        e.key === null
      ) {
        void refreshConfigAndKeys();
      }
    };
    window.addEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, onSync);
    window.addEventListener('storage', onStorage);
    const offConfig = native
      ? listen('assistant-config-updated', () => {
          if (alive) void refreshConfigAndKeys();
        })
      : null;
    return () => {
      alive = false;
      window.removeEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, onSync);
      window.removeEventListener('storage', onStorage);
      if (offConfig) {
        void offConfig.then(fn => fn()).catch(() => {});
      }
    };
  }, [quickAskOpen]);

  const stopQuickReply = useCallback(() => {
    const controller = chatAbortRef.current;
    if (controller) {
      chatAbortRef.current = null;
      controller.abort();
    }
    const activeStop = onStopActiveRunRef.current;
    if (activeStop) {
      onStopActiveRunRef.current = null;
      activeStop();
      return;
    }
    setChatMessages(prev => {
      const next: DesktopChatMessage[] = [];
      for (const m of prev) {
        if (m.status === 'thinking' || m.status === 'streaming') {
          const hasCards = Boolean(m.cards && m.cards.length > 0);
          if (m.content.trim().length > 0 || hasCards) {
            next.push({
              ...m,
              status: 'done',
              stopped: true,
              toolLabel: null,
              content: m.content.trim() || L('已停止本次生成。', 'Generation stopped.'),
            });
          }
          // drop empty thinking stub
        } else {
          next.push(m);
        }
      }
      return next;
    });
  }, [en]);

  const clearDesktopChat = useCallback(() => {
    onStopActiveRunRef.current = null;
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    chatRunIdRef.current += 1;
    clearTimeout(chatCopyTimerRef.current);
    desktopSessionRef.current = null;
    draftCardPatchesRef.current.clear();
    desktopRollingSummaryRef.current = null;
    desktopSummaryUptoSeqRef.current = 0;
    quickSteerPromptRef.current = null;
    updateQuickQueuedFollowUp('');
    setChatMessages([]);
    setPendingImages([]);
    setReplyingToBubble(null);
    setQuickAskNotice('');
    setQuickAskDiscardConfirm(false);
    setTimeout(() => {
      quickAskInputRef.current?.focus();
    }, 25);
  }, [updateQuickQueuedFollowUp]);

  // Reset Desktop Quick Ask session state when switching account scopes (skip initial mount).
  const prevAccountScopeRef = useRef(accountScope);
  useEffect(() => {
    if (prevAccountScopeRef.current === accountScope) return;
    prevAccountScopeRef.current = accountScope;
    clearDesktopChat();
    setFoundryQueue([]);
  }, [accountScope, clearDesktopChat]);

  useEscapeHandler(quickAskOpen, () => {
    if (chatMessagesRef.current.some(m => m.status === 'thinking' || m.status === 'streaming')) {
      stopQuickReply();
      return true;
    }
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
      } else if (quickAskTextRef.current.trim().length === 0 && chatMessagesRef.current.length === 0) {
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
      } else if (quickAskTextRef.current.trim().length === 0 && chatMessagesRef.current.length === 0) {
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
      // Keep active multi-turn conversations pinned on desktop when interacting with other windows.
      if (chatMessagesRef.current.length > 0) {
        return;
      }
      requestCloseQuickAsk();
    };
    const onWindowBlur = () => {
      if (Date.now() - quickAskOpenedAtRef.current < 260) return;
      if (chatMessagesRef.current.length > 0) return;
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
    return () => {
      chatAbortRef.current?.abort();
      chatAbortRef.current = null;
      voiceCaptureRef.current?.abort();
      voiceCaptureRef.current = null;
      clearTimeout(chatCopyTimerRef.current);
    };
  }, []);

  // Abort active voice capture whenever Quick Ask closes or Ordis is hidden.
  useEffect(() => {
    if ((!quickAskOpen || hidden) && voiceCaptureRef.current) {
      voiceCaptureRef.current.abort();
      voiceCaptureRef.current = null;
      setVoiceCaptureState('idle');
    }
  }, [quickAskOpen, hidden]);

  // Auto-grow composer textarea cleanly up to 76px.
  useEffect(() => {
    const el = quickAskInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(76, Math.max(22, el.scrollHeight))}px`;
  }, [quickAskText, quickAskOpen]);

  // Keep conversation scrolled to the latest turn.
  useEffect(() => {
    const el = chatThreadRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    if (nearBottom || chatMessages.some(m => m.status === 'thinking')) {
      el.scrollTop = el.scrollHeight;
    }
  }, [chatMessages, quickAskOpen]);

  const handleAttachQuickImages = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).filter(f => f.type.startsWith('image/'));
      if (list.length === 0) return;
      const room = Math.max(0, 2 - pendingImagesRef.current.length);
      if (room === 0) {
        setQuickAskNotice(L('单次最多附带 2 张配卡截图', 'Up to 2 screenshots per turn'));
        return;
      }
      setQuickAskNotice('');
      try {
        const { compressImageFileForAssistant } = await import('./assistant/imageImportRuntime');
        const added: AssistantImageAttachment[] = [];
        for (const file of list.slice(0, room)) {
          try {
            const compressed = await compressImageFileForAssistant(file);
            added.push({
              id: compressed.id,
              name: file.name || `screenshot-${Date.now()}.webp`,
              mimeType: compressed.mimeType,
              dataUrl: compressed.dataUrl,
            });
          } catch (err) {
            setQuickAskNotice(err instanceof Error ? err.message : String(err));
          }
        }
        if (added.length > 0) {
          setPendingImages(prev => [...prev, ...added].slice(0, 2));
        }
      } catch (err) {
        setQuickAskNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [en],
  );

  const handleCardNavigate = useCallback(
    (target: AssistantNavigateTarget) => {
      if (isDesktopMode) {
        void invoke('ordis_open_assistant', { tab: 'reveal' }).catch(() => {});
        void emitTo('main', 'ordis-float-navigate', target).catch(() => {});
        return;
      }
      onNavigate?.(target);
    },
    [isDesktopMode, onNavigate],
  );

  const handleCardOpenTrade = useCallback(
    async (target: AssistantMarketTradeTarget) => {
      const valid = inventoryTradeTarget(target);
      if (!valid) return;
      if (isDesktopMode) {
        await invoke('ordis_open_assistant', { tab: 'reveal' }).catch(() => {});
        await emitTo('main', 'ordis-float-open-market', valid).catch(() => {});
        return;
      }
      window.dispatchEvent(new CustomEvent('myframe-open-market', { detail: valid }));
    },
    [isDesktopMode],
  );

  const handleCardOpenWiki = useCallback(
    (url: string) => {
      void import('./assistantRuntime')
        .then(m => m.createTauriAssistantHooks({ accountScope }).openWikiUrl?.(url))
        .catch(err => {
          setQuickAskNotice(err instanceof Error ? err.message : String(err));
        });
    },
    [accountScope],
  );

  const handleCardOpenExternal = useCallback(
    (url: string) => {
      if (!native && typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(url, '_blank', 'noopener,noreferrer');
        return;
      }
      void import('./api')
        .then(m => m.openReferenceUrl(url))
        .catch(() => {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard
              .writeText(url)
              .then(() => {
                setQuickAskNotice(L(`该域名不在外链白名单中，已复制链接：${url}`, `Host not allowlisted; copied link: ${url}`));
              })
              .catch(() => {
                setQuickAskNotice(L(`外部链接：${url}`, `External link: ${url}`));
              });
          } else {
            setQuickAskNotice(L(`外部链接：${url}`, `External link: ${url}`));
          }
        });
    },
    [en],
  );

  const handleCardFocusTodo = useCallback(() => {
    onOpenAssistant('routine');
  }, [onOpenAssistant]);

  const handleCardOpenHud = useCallback(() => {
    if (native) {
      void openTodoHud().catch(() => {});
      return;
    }
    onOpenAssistant('todo');
  }, [onOpenAssistant]);

  const handleCardAddFavorites = useCallback(
    async (itemIds: string[]) => {
      if (itemIds.length === 0) return;
      const { createTauriAssistantHooks } = await import('./assistantRuntime');
      const hookBridge = createTauriAssistantHooks({ accountScope });
      if (!hookBridge.setFavorite) {
        throw new Error(L('收藏同步当前不可用', 'Favorite sync is unavailable'));
      }
      let failedCount = 0;
      let firstErr: unknown = null;
      for (const id of itemIds) {
        try {
          await hookBridge.setFavorite(id, true);
        } catch (err) {
          failedCount += 1;
          if (firstErr === null) firstErr = err;
        }
      }
      if (failedCount > 0) {
        const msg =
          firstErr instanceof Error
            ? firstErr.message
            : L(
                `有 ${failedCount} 项加入收藏失败`,
                `Failed to add ${failedCount} item(s) to favorites`,
              );
        setQuickAskNotice(msg);
        throw firstErr instanceof Error ? firstErr : new Error(msg);
      }
    },
    [accountScope, en],
  );

  const handleUpdateDesktopCard = useCallback(
    (
      messageId: string,
      isStreamingMsg: boolean,
      cardId: string,
      patch: Partial<AssistantResultCard>,
    ) => {
      if (isStreamingMsg) {
        const existing = draftCardPatchesRef.current.get(cardId);
        draftCardPatchesRef.current.set(
          cardId,
          Object.assign({}, existing ?? {}, patch) as Partial<AssistantResultCard>,
        );
      }
      let updatedCards: AssistantResultCard[] | null = null;
      let settledReceipt: DesktopActionReceipt | null = null;
      const patchPhase = (patch as { executionPhase?: string }).executionPhase;
      const shouldRecordReceipt = patchPhase === 'completed' || patchPhase === 'cancelled';

      const nextMessages = chatMessagesRef.current.map(m => {
        if (m.id !== messageId || !m.cards) return m;
        let settledCard: AssistantResultCard | null = null;
        updatedCards = m.cards.map(c => {
          if (c.id !== cardId) return c;
          const nextCard = { ...c, ...patch } as AssistantResultCard;
          if (shouldRecordReceipt) settledCard = nextCard;
          return nextCard;
        });
        if (settledCard) {
          settledReceipt = buildDesktopCardActionReceipt(settledCard, en);
        }
        const nextMemory = settledReceipt
          ? mergeDesktopActionReceiptIntoMemory(m.memory, settledReceipt)
          : m.memory;
        return {
          ...m,
          cards: updatedCards,
          ...(nextMemory ? { memory: nextMemory } : {}),
        };
      });
      if (!updatedCards) return;
      chatMessagesRef.current = nextMessages;
      const cardsToPersist = updatedCards;
      const receiptToPersist = settledReceipt;
      const messageToPersist = nextMessages.find(m => m.id === messageId) ?? null;
      setChatMessages(prev =>
        prev.map(m => {
          if (m.id !== messageId || !m.cards) return m;
          const nextCards = m.cards.map(c =>
            c.id === cardId ? ({ ...c, ...patch } as AssistantResultCard) : c,
          );
          const nextMemory = receiptToPersist
            ? mergeDesktopActionReceiptIntoMemory(m.memory, receiptToPersist)
            : m.memory;
          return {
            ...m,
            cards: nextCards,
            ...(nextMemory ? { memory: nextMemory } : {}),
          };
        }),
      );
      const activeSessionMeta = desktopSessionRef.current;
      if (!isStreamingMsg && activeSessionMeta?.id) {
        void queueDesktopSave(async () => {
          const m = await import('./assistant/sessionRuntime');
          await m.updateAssistantMessageCards(
            accountScope,
            activeSessionMeta.id,
            messageId,
            cardsToPersist,
          );
          if (receiptToPersist && messageToPersist) {
            const storedMsg: StoredUiMessage = {
              id: messageToPersist.id,
              seq: messageToPersist.seq ?? 2,
              role: messageToPersist.role,
              content: messageToPersist.content,
              ...(messageToPersist.reasoning ? { reasoning: messageToPersist.reasoning } : {}),
              ...(messageToPersist.tools?.length ? { tools: messageToPersist.tools } : {}),
              cards: cardsToPersist,
              ...(messageToPersist.memory ? { memory: messageToPersist.memory } : {}),
              ...(messageToPersist.followUps?.length ? { followUps: messageToPersist.followUps } : {}),
              ...(messageToPersist.telemetry ? { telemetry: messageToPersist.telemetry } : {}),
              ...(messageToPersist.elapsedMs !== undefined ? { elapsedMs: messageToPersist.elapsedMs } : {}),
              ...(messageToPersist.stopped ? { stopped: true } : {}),
              ...(messageToPersist.hitStepLimit ? { hitStepLimit: true } : {}),
              createdAtMs: messageToPersist.createdAtMs,
            };
            await m.saveAssistantTurn(
              accountScope,
              {
                id: activeSessionMeta.id,
                title: activeSessionMeta.title,
                ...(desktopRollingSummaryRef.current !== null
                  ? { rollingSummary: desktopRollingSummaryRef.current }
                  : {}),
                ...(desktopSummaryUptoSeqRef.current > 0
                  ? { summaryUptoSeq: desktopSummaryUptoSeqRef.current }
                  : {}),
                createdAtMs: activeSessionMeta.createdAtMs,
                updatedAtMs: Date.now(),
              },
              [storedMsg],
            );
          }
        });
      }
    },
    [accountScope, en, queueDesktopSave],
  );

  const runInlineQuickAsk = useCallback(
    async (
      promptText: string,
      options?: {
        images?: readonly AssistantImageAttachment[];
        removeMsgIds?: readonly string[];
        voiceInitiated?: boolean;
        paralinguisticCue?: ParalinguisticCue | null;
      },
    ) => {
      const attachedImages = [...(options?.images ?? pendingImagesRef.current)];
      const trimmed = promptText.trim();
      const effectivePrompt =
        trimmed ||
        (attachedImages.length > 0
          ? L(
              '请识别截图里的装备与全部 MOD / 赋能，生成可视化配卡并核对我的库存与缺口。',
              'Identify the equipment and all Mods/Arcanes in this screenshot, render a visual loadout card, and reconcile with my inventory.',
            )
          : '');
      if (!effectivePrompt && attachedImages.length === 0) return;

      onStopActiveRunRef.current = null;
      chatAbortRef.current?.abort();
      clearTimeout(chatCopyTimerRef.current);
      const controller = new AbortController();
      chatAbortRef.current = controller;
      const runId = ++chatRunIdRef.current;
      const nowMs = Date.now();
      const userMsgId = `dmsg-u-${nowMs}-${runId}`;
      const asstMsgId = `dmsg-a-${nowMs}-${runId}`;

      wakeIfDozing();
      setBubble(null);
      const replyContext = replyingToBubbleRef.current;
      setReplyingToBubble(null);
      activeTtsSessionRef.current = null;
      setMenuPos(null);
      setQuickAskDiscardConfirm(false);
      setQuickAskOpen(true);
      setQuickAskText('');
      setPendingImages([]);
      setQuickAskNotice('');
      draftCardPatchesRef.current.clear();

      const basePromptWithReply = replyContext
        ? `[Replying to Ordis bubble: "${replyContext.text.slice(0, 220)}"]\n${effectivePrompt}`
        : effectivePrompt;
      const promptForModel = options?.paralinguisticCue
        ? `[Operator Vocal Tone: ${options.paralinguisticCue}]\n${basePromptWithReply}`
        : basePromptWithReply;

      if (!desktopSessionRef.current) {
        desktopSessionRef.current = {
          id: `sess-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
          title: effectivePrompt.slice(0, 44).trim() || L('桌面对话', 'Desktop Chat'),
          createdAtMs: nowMs,
        };
      }
      activeHandoffIdRef.current = null;

      const removeIdSet = new Set(options?.removeMsgIds ?? []);
      const completedHistory = chatMessagesRef.current.filter(
        m =>
          !removeIdSet.has(m.id) &&
          (!m.status || m.status === 'done') &&
          (m.content.trim().length > 0 || Boolean(m.cards && m.cards.length > 0)),
      );
      const nextSeqBase =
        completedHistory.reduce((max, m, idx) => Math.max(max, m.seq ?? idx + 1), 0) + 1;
      const displayUserContent =
        attachedImages.length > 0
          ? `${effectivePrompt}\n[${L(`已附带 ${attachedImages.length} 张配卡截图`, `Attached ${attachedImages.length} image(s)`)}]`
          : effectivePrompt;

      setChatMessages(prev => [
        ...prev.filter(m => m.status !== 'thinking' && !removeIdSet.has(m.id)),
        {
          id: userMsgId,
          seq: nextSeqBase,
          role: 'user',
          content: displayUserContent,
          createdAtMs: nowMs,
        },
        {
          id: asstMsgId,
          seq: nextSeqBase + 1,
          role: 'assistant',
          content: '',
          status: 'thinking',
          toolLabel: null,
          cards: [],
          createdAtMs: nowMs,
        },
      ]);

      const patchAsst = (patch: Partial<DesktopChatMessage>) => {
        setChatMessages(prev =>
          prev.map(m => (m.id === asstMsgId ? { ...m, ...patch } : m)),
        );
      };

      const applyDraftCardPatches = (
        cards: readonly AssistantResultCard[],
      ): AssistantResultCard[] => {
        const patches = draftCardPatchesRef.current;
        if (patches.size === 0) return [...cards];
        return cards.map(c => {
          const patch = patches.get(c.id);
          return patch ? ({ ...c, ...patch } as AssistantResultCard) : c;
        });
      };

      const persistIncrementalTurn = (
        userStored: StoredUiMessage,
        asstStored: StoredUiMessage,
        doneAt: number,
      ): Promise<unknown> => {
        const rollingSummary = desktopRollingSummaryRef.current;
        const summaryUptoSeq = desktopSummaryUptoSeqRef.current;
        return queueDesktopSave(async () => {
          const sessionMod = await import('./assistant/sessionRuntime');
          const meta = desktopSessionRef.current ?? {
            id: sessionMod.createSessionId(),
            title: sessionMod.deriveSessionTitle(effectivePrompt, L('桌面对话', 'Desktop Chat')),
            createdAtMs: nowMs,
          };
          desktopSessionRef.current = meta;
          await sessionMod.saveAssistantTurn(
            accountScope,
            {
              id: meta.id,
              title: meta.title,
              ...(rollingSummary !== null ? { rollingSummary } : {}),
              ...(summaryUptoSeq > 0 ? { summaryUptoSeq } : {}),
              createdAtMs: meta.createdAtMs,
              updatedAtMs: doneAt,
            },
            [userStored, asstStored],
          );
        });
      };

      let bufferedText = '';
      let bufferedReasoning = '';
      const turnToolLog: AssistantToolActivity[] = [];
      let liveCards: AssistantResultCard[] = [];
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      let settled = false;
      let completedNormally = false;

      const commitStoppedTurn = () => {
        if (settled) return;
        settled = true;
        if (flushTimer !== null) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        const pendingAbortHandoffId = activeHandoffIdRef.current;
        activeHandoffIdRef.current = null;
        if (chatRunIdRef.current !== runId) return;
        const doneAt = Date.now();
        const finalCards = applyDraftCardPatches(liveCards);
        draftCardPatchesRef.current.clear();
        const partialText = bufferedText.trim();
        const partialReasoning = bufferedReasoning.trim();
        let saveDone: Promise<unknown> = Promise.resolve();
        if (partialText.length > 0 || finalCards.length > 0) {
          const finalText = partialText || L('已停止本次生成。', 'Generation stopped.');
          patchAsst({
            status: 'done',
            seq: nextSeqBase + 1,
            content: finalText,
            toolLabel: null,
            stopped: true,
            ...(partialReasoning ? { reasoning: partialReasoning } : {}),
            ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
            cards: finalCards,
          });
          saveDone = persistIncrementalTurn(
            {
              id: userMsgId,
              seq: nextSeqBase,
              role: 'user',
              content: displayUserContent,
              createdAtMs: nowMs,
            },
            {
              id: asstMsgId,
              seq: nextSeqBase + 1,
              role: 'assistant',
              content: finalText,
              ...(partialReasoning ? { reasoning: partialReasoning } : {}),
              ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
              ...(finalCards.length > 0 ? { cards: finalCards } : {}),
              stopped: true,
              createdAtMs: doneAt,
            },
            doneAt,
          );
        } else {
          setChatMessages(prev => prev.filter(m => m.id !== asstMsgId));
        }
        if (pendingAbortHandoffId) {
          void saveDone.finally(() => {
            publishLiveStreamHandoffPatch(pendingAbortHandoffId, {
              assistantContent: bufferedText,
              reasoningContent: bufferedReasoning,
              toolLabel: null,
              tools: [...turnToolLog],
              cards: finalCards,
              status: 'aborted',
            });
          });
        }
      };

      onStopActiveRunRef.current = commitStoppedTurn;

      try {
        const [
          configMod,
          runtimeMod,
          unifiedMod,
          errorMod,
          todoMod,
        ] = await Promise.all([
          import('./assistantConfigModel'),
          import('./assistantRuntime'),
          import('./assistant/useOrdisChatRuntime'),
          import('./assistant/errorModel'),
          import('./todoRuntime'),
        ]);

        if (controller.signal.aborted || chatRunIdRef.current !== runId) {
          if (chatRunIdRef.current === runId) commitStoppedTurn();
          return;
        }

        let rawV2: string | null = null;
        let rawV1: string | null = null;
        try {
          rawV2 = localStorage.getItem(configMod.ASSISTANT_PROFILES_STORAGE_KEY);
          rawV1 = localStorage.getItem(configMod.ASSISTANT_CONFIG_STORAGE_KEY);
        } catch {
          // ignore storage errors
        }
        const store = configMod.parseStoredAssistantConfigStore(rawV2, rawV1);
        const activeProfile = configMod.getActiveAssistantProfile(store);
        let [savedProfiles, envProfiles] = await Promise.all([
          runtimeMod.listSavedAssistantKeyProfiles().catch(() => [] as string[]),
          runtimeMod.listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>),
        ]);
        if (savedProfiles.includes('__legacy__') && !savedProfiles.includes(activeProfile.id)) {
          try {
            await runtimeMod.migrateLegacyAssistantKey(activeProfile.id);
            savedProfiles = await runtimeMod
              .listSavedAssistantKeyProfiles()
              .catch(() => savedProfiles);
          } catch {
            // Keep existing savedProfiles on migration failure
          }
        }

        if (controller.signal.aborted || chatRunIdRef.current !== runId) {
          if (chatRunIdRef.current === runId) commitStoppedTurn();
          return;
        }

        const hasSavedKey =
          savedProfiles.includes(activeProfile.id) || Boolean(envProfiles[activeProfile.id]);
        const validation = configMod.validateAssistantConfig(activeProfile, hasSavedKey);
        if (!validation.ok) {
          settled = true;
          const firstErr = validation.errors[0];
          patchAsst({
            status: 'error',
            toolLabel: null,
            retryPrompt: effectivePrompt,
            ...(attachedImages.length > 0 ? { retryImages: attachedImages } : {}),
            retryUserMsgId: userMsgId,
            errorTitle: L('尚未配置 AI 服务商或密钥', 'AI provider or API key not configured'),
            errorDetail:
              (firstErr ? (en ? firstErr.messageEn : firstErr.messageZh) : null) ??
              L(
                '请先在「设置 → Ordis」中配置模型与 API 密钥。',
                'Configure a provider and API key in Settings -> Ordis first.',
              ),
            errorAction: 'open_settings',
          });
          return;
        }

        const [todos, ledger, livePriceSnap] = await Promise.all([
          todoMod.loadTodos(accountScope).catch(() => []),
          loadLedger().catch(() => null),
          priceSnapshotRef.current
            ? Promise.resolve(priceSnapshotRef.current)
            : loadMarketPrices().catch(() => null),
        ]);

        if (controller.signal.aborted || chatRunIdRef.current !== runId) {
          if (chatRunIdRef.current === runId) commitStoppedTurn();
          return;
        }

        const lang: 'en' | 'zh' = en ? 'en' : 'zh';
        const liveMarketRows = livePriceSnap?.rows ?? priceSnapshotRef.current?.rows ?? null;
        const ambientNowMs = Date.now();
        const worldHighlights: string[] = [];
        const baroPresent = Boolean(
          worldStatus?.voidTraders?.some(t => {
            const act = Number(t.Activation?.$date?.$numberLong ?? 0);
            const exp = Number(t.Expiry?.$date?.$numberLong ?? 0);
            return act <= ambientNowMs && exp > ambientNowMs;
          }),
        );
        if (baroPresent) worldHighlights.push("Baro Ki'Teer PRESENT");
        if (todoSummary.triggeredNowCount > 0) {
          worldHighlights.push(
            `${todoSummary.triggeredNowCount} tactical Todo windows active now`,
          );
        }
        const activeOrRecentReaction =
          reactionRef.current ??
          (lastReactionSnapshotRef.current &&
          ambientNowMs - lastReactionSnapshotRef.current.createdAtMs <= AMBIENT_EVENT_TTL_MS
            ? lastReactionSnapshotRef.current
            : null);
        const recentEvents = getRecentAmbientEvents();
        const recentUtterances = readRecentCompanionUtterances();
        const liveSelection = liveUiSelectionRef.current ?? getLiveUiSelection();
        const afkReturnedMinutes =
          lastAfkReturnedRef.current &&
          ambientNowMs - lastAfkReturnedRef.current.atMs <= 5 * 60_000
            ? lastAfkReturnedRef.current.minutes
            : null;
        if (afkReturnedMinutes !== null) {
          lastAfkReturnedRef.current = null;
        }
        const baseAmbient = unifiedMod.buildUnifiedAmbientContext({
          page: activePage,
          collection: collection as Parameters<typeof unifiedMod.buildUnifiedAmbientContext>[0]['collection'],
          ...(worldHighlights.length > 0 ? { worldHighlights } : {}),
        });
        const ambient: AssistantAmbientContext & {
          recentEvents?: ReadonlyArray<RecentAmbientEvent>;
        } = {
          ...baseAmbient,
          recentReaction: activeOrRecentReaction
            ? {
                kind: activeOrRecentReaction.kind,
                delta: activeOrRecentReaction.delta,
                comboCount: activeOrRecentReaction.comboCount,
                partner: activeOrRecentReaction.partner,
                atMs: activeOrRecentReaction.createdAtMs,
              }
            : null,
          ...(recentEvents.length > 0 ? { recentEvents } : {}),
          ...(recentUtterances.length > 0 ? { recentCompanionUtterances: recentUtterances } : {}),
          uiSelection: liveSelection,
          desktopEnvironment: {
            perchedCategory: perchedWindowRef.current?.category ?? null,
            mediaPlaying: envPrefsRef.current.mediaAndBeatSync
              ? Boolean(envSnapshotRef.current?.mediaPlaying)
              : false,
            mediaTitle: envPrefsRef.current.mediaAndBeatSync
              ? (envSnapshotRef.current?.mediaTitle ?? null)
              : null,
            afkReturnedMinutes,
          },
        };

        const flushStream = () => {
          flushTimer = null;
          if (controller.signal.aborted || chatRunIdRef.current !== runId || settled) return;
          const patchedCards = applyDraftCardPatches(liveCards);
          if (activeHandoffIdRef.current) {
            publishLiveStreamHandoffPatch(activeHandoffIdRef.current, {
              assistantContent: bufferedText,
              reasoningContent: bufferedReasoning,
              tools: [...turnToolLog],
              cards: patchedCards,
              status: 'streaming',
            });
          }
          setChatMessages(prev =>
            prev.map(m =>
              m.id === asstMsgId
                ? {
                    ...m,
                    status: bufferedText.length > 0 || patchedCards.length > 0 ? 'streaming' : m.status,
                    content: bufferedText,
                    ...(bufferedReasoning ? { reasoning: bufferedReasoning } : {}),
                    ...(patchedCards.length > 0 ? { cards: patchedCards } : {}),
                    ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
                  }
                : m,
            ),
          );
        };

        const speechState: { streamer: OrdisSpeechStreamer | null; started: boolean } = {
          streamer: null,
          started: false,
        };
        let fastReflexTimer: ReturnType<typeof setTimeout> | null = null;
        let fastReflexFired = false;
        let receivedFirstText = false;
        const clearFastReflexTimer = () => {
          if (fastReflexTimer !== null) {
            clearTimeout(fastReflexTimer);
            fastReflexTimer = null;
          }
        };
        const emitLocalAudioDirectorCue = (cue: {
          id: string;
          source: 'glitch_span' | 'inline_tag';
          steps: Array<{
            mood?: 'idle' | 'curious' | 'ready' | 'thinking' | 'glitch' | 'happy' | 'smug' | 'comfort';
            action?: 'idle_glitch';
            durationMs: number;
          }>;
        }) => {
          try {
            window.dispatchEvent(new CustomEvent(ORDIS_DIRECTOR_EVENT, { detail: cue }));
          } catch {
            // ignore
          }
          if (native) {
            void emit(NATIVE_ORDIS_DIRECTOR_EVENT, cue).catch(() => {});
          }
        };
        const cancelQuickSpeech = () => {
          clearFastReflexTimer();
          if (speechState.streamer) {
            speechState.streamer.cancel();
            speechState.streamer = null;
          }
          if (activeTtsSessionRef.current?.msgId === asstMsgId && !activeTtsSessionRef.current.turnSettled) {
            activeTtsSessionRef.current = null;
          }
          setSpeakingMsgId(prev => (prev === asstMsgId ? null : prev));
        };
        controller.signal.addEventListener('abort', cancelQuickSpeech, { once: true });

        try {
          const unifiedResult = await unifiedMod.executeUnifiedOrdisTurn({
            config: activeProfile,
            profileId: activeProfile.id,
            accountScope,
            hasSavedKey,
            lang,
            persona: store.persona,
            surface: 'floating',
            ambient,
            history: completedHistory.map((m, idx) => ({
              seq: m.seq ?? idx + 1,
              role: m.role,
              content:
                m.role === 'assistant' &&
                (m.interruptedByOperator || m.content.endsWith('— [被指挥官打断]')) &&
                !m.content.includes('[interrupted by Operator]')
                  ? `${m.content} [interrupted by Operator]`
                  : m.content,
              ...(m.memory ? { memory: m.memory } : {}),
            })),
            newUserPrompt: promptForModel,
            rollingSummary: desktopRollingSummaryRef.current,
            summaryUptoSeq: desktopSummaryUptoSeqRef.current,
            attachedImages,
            collection: collection as Parameters<typeof unifiedMod.executeUnifiedOrdisTurn>[0]['collection'],
            worldStatus,
            marketRows: liveMarketRows,
            todos,
            ledger,
            onNavigate: handleCardNavigate,
            onSaveTodos: next => {
              void todoMod.saveTodos(accountScope, next).catch(() => {});
            },
            onOpenMarketTrade: isDesktopMode
              ? async target => {
                  const valid = inventoryTradeTarget(target);
                  if (!valid) {
                    throw new Error('Invalid Warframe.market trade target');
                  }
                  await invoke('ordis_open_assistant', { tab: 'reveal' }).catch(() => {});
                  await emitTo('main', 'ordis-float-open-market', valid);
                }
              : undefined,
            abortSignal: controller.signal,
            onTextDelta: (_delta, fullText) => {
              receivedFirstText = true;
              clearFastReflexTimer();
              bufferedText = fullText;
              if (flushTimer === null) {
                flushTimer = setTimeout(flushStream, 50);
              }
            },
            onRawTextDelta: (rawDelta, _rawFullText, detectedMood) => {
              receivedFirstText = true;
              clearFastReflexTimer();
              if (
                rawDelta &&
                !controller.signal.aborted &&
                chatRunIdRef.current === runId &&
                !settled
              ) {
                const vpLive = voicePrefsRef.current;
                if (vpLive.ttsEnabled && vpLive.ttsAutoReadReplies) {
                  if (!speechState.streamer) {
                    speechState.streamer = createOrdisSpeechStreamer({
                      prefs: vpLive,
                      lang,
                      mood: detectedMood,
                      onSegmentPlayStart: seg => {
                        if (seg.glitch) {
                          emitLocalAudioDirectorCue({
                            id: `audio-glitch-${Date.now()}-${seg.index}`,
                            source: 'glitch_span',
                            steps: [{ mood: 'glitch', action: 'idle_glitch', durationMs: 1100 }],
                          });
                        } else if (seg.mood && seg.mood !== 'idle' && seg.mood !== 'docked') {
                          emitLocalAudioDirectorCue({
                            id: `audio-mood-${Date.now()}-${seg.index}`,
                            source: 'inline_tag',
                            steps: [{ mood: seg.mood, durationMs: 1400 }],
                          });
                        }
                      },
                    });
                    speechState.started = true;
                    activeTtsSessionRef.current = {
                      msgId: asstMsgId,
                      fullPlainText: '',
                      streamer: speechState.streamer,
                      turnSettled: false,
                    };
                    setSpeakingMsgId(asstMsgId);
                  } else {
                    speechState.streamer.setMood?.(detectedMood);
                  }
                  speechState.streamer.push(rawDelta);
                }
              }
            },
            onReasoningDelta: (_delta, fullReasoning) => {
              bufferedReasoning = fullReasoning;
              if (flushTimer === null) {
                flushTimer = setTimeout(flushStream, 50);
              }
            },
            onToolActivity: activity => {
              if (controller.signal.aborted || chatRunIdRef.current !== runId || settled) return;
              if (activity.status === 'running') {
                turnToolLog.push({ ...activity });
                if (
                  options?.voiceInitiated &&
                  !receivedFirstText &&
                  !fastReflexFired &&
                  fastReflexTimer === null &&
                  voicePrefsRef.current.ttsEnabled &&
                  voicePrefsRef.current.fastReflexEnabled !== false
                ) {
                  fastReflexTimer = setTimeout(() => {
                    fastReflexTimer = null;
                    if (
                      !receivedFirstText &&
                      !fastReflexFired &&
                      !controller.signal.aborted &&
                      chatRunIdRef.current === runId &&
                      !settled
                    ) {
                      fastReflexFired = true;
                      void speakFastReflexAck(voicePrefsRef.current, lang);
                    }
                  }, 950);
                }
              } else {
                const incomingCallId = (activity as { toolCallId?: string }).toolCallId;
                let matchIndex = -1;
                if (incomingCallId) {
                  for (let i = turnToolLog.length - 1; i >= 0; i -= 1) {
                    const itemCallId = (turnToolLog[i] as { toolCallId?: string }).toolCallId;
                    if (itemCallId === incomingCallId && turnToolLog[i].status === 'running') {
                      matchIndex = i;
                      break;
                    }
                  }
                }
                if (matchIndex < 0) {
                  for (let i = turnToolLog.length - 1; i >= 0; i -= 1) {
                    if (turnToolLog[i].tool === activity.tool && turnToolLog[i].status === 'running') {
                      matchIndex = i;
                      break;
                    }
                  }
                }
                if (matchIndex >= 0) {
                  turnToolLog[matchIndex] = { ...activity };
                } else {
                  turnToolLog.push({ ...activity });
                }
              }
              const label = activity.summary || activity.detail || String(activity.tool);
              patchAsst({ toolLabel: activity.status === 'running' ? label : null });
              if (activeHandoffIdRef.current) {
                publishLiveStreamHandoffPatch(activeHandoffIdRef.current, {
                  toolLabel: activity.status === 'running' ? label : null,
                  tools: [...turnToolLog],
                });
              }
            },
            onCardsUpdate: nextCards => {
              if (controller.signal.aborted || chatRunIdRef.current !== runId || settled) return;
              liveCards = nextCards;
              const patchedCards = applyDraftCardPatches(nextCards);
              patchAsst({
                status: bufferedText.length > 0 || patchedCards.length > 0 ? 'streaming' : 'thinking',
                cards: patchedCards,
              });
              if (activeHandoffIdRef.current) {
                publishLiveStreamHandoffPatch(activeHandoffIdRef.current, {
                  cards: patchedCards,
                });
              }
            },
          });

          desktopRollingSummaryRef.current = unifiedResult.rollingSummary;
          desktopSummaryUptoSeqRef.current = unifiedResult.summaryUptoSeq;
          clearFastReflexTimer();
          const response = unifiedResult.response;

          if (flushTimer !== null) {
            clearTimeout(flushTimer);
            flushTimer = null;
          }
          if (controller.signal.aborted || chatRunIdRef.current !== runId) {
            if (chatRunIdRef.current === runId) commitStoppedTurn();
            return;
          }
          settled = true;

          const doneAt = Date.now();
          const finalCards = applyDraftCardPatches(response.cards);
          draftCardPatchesRef.current.clear();
          let finalMemory: TurnWorkingMemory | undefined = response.memory;
          for (const fc of finalCards) {
            const settledReceipt = buildDesktopCardActionReceipt(fc, en, doneAt);
            if (settledReceipt) {
              finalMemory = mergeDesktopActionReceiptIntoMemory(finalMemory, settledReceipt);
            }
          }

          const finalText =
            response.text.trim() ||
            bufferedText.trim() ||
            (finalCards.length > 0
              ? L(
                  '已为你检索并整理以下战术结果：',
                  'Here are the tactical results from local engines:',
                )
              : L('（模型未返回文本内容）', '(Model returned an empty response)'));

          patchAsst({
            status: 'done',
            seq: nextSeqBase + 1,
            content: finalText,
            toolLabel: null,
            ...(response.reasoning ? { reasoning: response.reasoning } : {}),
            ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
            cards: finalCards,
            ...(finalMemory ? { memory: finalMemory } : {}),
            ...(response.followUps.length > 0 ? { followUps: response.followUps } : {}),
            telemetry: response.telemetry,
            elapsedMs: response.telemetry.totalDurationMs,
            ...(response.hitStepLimit ? { hitStepLimit: true } : {}),
            errorTitle: null,
            errorDetail: null,
            errorAction: null,
          });
          setEmotionState(unifiedResult.emotionState);
          completedNormally = !controller.signal.aborted;

          const userStoredTurn: StoredUiMessage = {
            id: userMsgId,
            seq: nextSeqBase,
            role: 'user',
            content: displayUserContent,
            createdAtMs: nowMs,
          };
          const asstStoredTurn: StoredUiMessage = {
            id: asstMsgId,
            seq: nextSeqBase + 1,
            role: 'assistant',
            content: finalText,
            ...(response.reasoning ? { reasoning: response.reasoning } : {}),
            ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
            ...(finalCards.length > 0 ? { cards: finalCards } : {}),
            ...(finalMemory ? { memory: finalMemory } : {}),
            ...(response.followUps.length > 0 ? { followUps: response.followUps } : {}),
            telemetry: response.telemetry,
            elapsedMs: response.telemetry.totalDurationMs,
            ...(response.hitStepLimit ? { hitStepLimit: true } : {}),
            createdAtMs: doneAt,
          };
          await persistIncrementalTurn(userStoredTurn, asstStoredTurn, doneAt);
          if (activeHandoffIdRef.current) {
            publishLiveStreamHandoffPatch(activeHandoffIdRef.current, {
              assistantContent: finalText,
              reasoningContent: response.reasoning ?? '',
              toolLabel: null,
              tools: [...turnToolLog],
              cards: finalCards,
              status: 'done',
            });
            activeHandoffIdRef.current = null;
          }

          setHappyActive(true);
          clearTimeout(happyTimerRef.current);
          happyTimerRef.current = setTimeout(() => setHappyActive(false), 1800);

          const vpDone = voicePrefsRef.current;
          const fullPlain = prepareTextForOrdisSpeech(finalText);
          if (speechState.streamer) {
            const activeStreamer = speechState.streamer;
            speechState.streamer = null;
            activeTtsSessionRef.current = {
              msgId: asstMsgId,
              fullPlainText: fullPlain,
              streamer: activeStreamer,
              turnSettled: true,
              userStored: userStoredTurn,
              asstStored: asstStoredTurn,
            };
            void activeStreamer
              .finish()
              .catch(() => {})
              .finally(() => {
                if (activeTtsSessionRef.current?.streamer === activeStreamer) {
                  activeTtsSessionRef.current = null;
                }
                setSpeakingMsgId(prev => (prev === asstMsgId ? null : prev));
              });
          } else if (
            !speechState.started &&
            vpDone.ttsEnabled &&
            vpDone.ttsAutoReadReplies &&
            finalText.trim()
          ) {
            const fallbackStreamer = createOrdisSpeechStreamer({
              prefs: vpDone,
              lang,
            });
            activeTtsSessionRef.current = {
              msgId: asstMsgId,
              fullPlainText: fullPlain,
              streamer: fallbackStreamer,
              turnSettled: true,
              userStored: userStoredTurn,
              asstStored: asstStoredTurn,
            };
            setSpeakingMsgId(asstMsgId);
            fallbackStreamer.push(finalText);
            void fallbackStreamer
              .finish()
              .catch(() => {})
              .finally(() => {
                if (activeTtsSessionRef.current?.streamer === fallbackStreamer) {
                  activeTtsSessionRef.current = null;
                }
                setSpeakingMsgId(prev => (prev === asstMsgId ? null : prev));
              });
          }
        } catch (err) {
          cancelQuickSpeech();
          if (flushTimer !== null) {
            clearTimeout(flushTimer);
            flushTimer = null;
          }
          if (controller.signal.aborted || errorMod.isAbortError(err)) {
            if (chatRunIdRef.current === runId) {
              commitStoppedTurn();
            }
            return;
          }
          if (chatRunIdRef.current !== runId) {
            return;
          }
          settled = true;
          const doneAt = Date.now();
          const finalCards = applyDraftCardPatches(liveCards);
          const partialText = bufferedText.trim();
          const classified = errorMod.classifyAssistantError(err, {
            isLocalEndpoint: configMod.isLoopbackBaseUrl(activeProfile.baseUrl),
          });
          const baseDetail = en ? classified.detailEn : classified.detailZh;
          const rawSnippet =
            classified.rawMessage && classified.rawMessage !== baseDetail
              ? `\n[${classified.statusCode ? `HTTP ${classified.statusCode} · ` : ''}${classified.rawMessage.slice(0, 160)}]`
              : '';
          const errorDetail = `${baseDetail}${rawSnippet}`;
          const errorTitle = en ? classified.titleEn : classified.titleZh;
          const pendingErrHandoffId = activeHandoffIdRef.current;
          activeHandoffIdRef.current = null;
          patchAsst({
            status: 'error',
            seq: nextSeqBase + 1,
            content: partialText,
            ...(finalCards.length > 0 ? { cards: finalCards } : {}),
            ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
            toolLabel: null,
            retryPrompt: effectivePrompt,
            ...(attachedImages.length > 0 ? { retryImages: attachedImages } : {}),
            retryUserMsgId: userMsgId,
            errorTitle,
            errorDetail,
            errorAction: classified.action,
          });
          if (finalCards.length > 0 || turnToolLog.length > 0 || partialText.length > 0) {
            await persistIncrementalTurn(
              {
                id: userMsgId,
                seq: nextSeqBase,
                role: 'user',
                content: displayUserContent,
                createdAtMs: nowMs,
              },
              {
                id: asstMsgId,
                seq: nextSeqBase + 1,
                role: 'assistant',
                content: partialText || errorDetail,
                ...(bufferedReasoning ? { reasoning: bufferedReasoning } : {}),
                ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
                ...(finalCards.length > 0 ? { cards: finalCards } : {}),
                error: true,
                errorInfo: classified,
                createdAtMs: doneAt,
              },
              doneAt,
            );
          }
          if (pendingErrHandoffId) {
            publishLiveStreamHandoffPatch(pendingErrHandoffId, {
              assistantContent: partialText,
              toolLabel: null,
              tools: [...turnToolLog],
              cards: finalCards,
              errorDetail,
              status: 'error',
            });
          }
        }
      } catch (err) {
        if (controller.signal.aborted) {
          if (chatRunIdRef.current === runId) commitStoppedTurn();
          return;
        }
        if (chatRunIdRef.current !== runId) return;
        settled = true;
        const msg = err instanceof Error ? err.message : String(err);
        patchAsst({
          status: 'error',
          toolLabel: null,
          retryPrompt: effectivePrompt,
          ...(attachedImages.length > 0 ? { retryImages: attachedImages } : {}),
          retryUserMsgId: userMsgId,
          errorTitle: L('桌面对话初始化失败', 'Desktop chat failed to initialize'),
          errorDetail: msg.slice(0, 220),
          errorAction: 'retry',
        });
      } finally {
        if (onStopActiveRunRef.current === commitStoppedTurn) {
          onStopActiveRunRef.current = null;
        }
        if (chatAbortRef.current === controller) {
          chatAbortRef.current = null;
        }
        if (chatRunIdRef.current === runId) {
          const pendingSteer = quickSteerPromptRef.current?.trim() ?? '';
          if (pendingSteer) {
            quickSteerPromptRef.current = null;
            setTimeout(() => {
              void runInlineQuickAskRef.current(pendingSteer);
            }, 0);
          } else if (completedNormally && quickQueuedFollowUpRef.current.trim()) {
            const nextQueued = quickQueuedFollowUpRef.current.trim();
            updateQuickQueuedFollowUp('');
            setTimeout(() => {
              void runInlineQuickAskRef.current(nextQueued);
            }, 0);
          }
        }
      }
    },
    [
      accountScope,
      activePage,
      collection,
      en,
      getRecentAmbientEvents,
      handleCardNavigate,
      isDesktopMode,
      queueDesktopSave,
      todoSummary.triggeredNowCount,
      updateQuickQueuedFollowUp,
      voicePrefs,
      wakeIfDozing,
      worldStatus,
    ],
  );
  runInlineQuickAskRef.current = runInlineQuickAsk;

  const handleCopyDesktopMsg = useCallback((msgId: string, content: string) => {
    const text = content.trim();
    if (!text) return;
    void navigator.clipboard?.writeText(text).catch(() => {});
    setChatMessages(prev => prev.map(m => (m.id === msgId ? { ...m, copied: true } : m)));
    clearTimeout(chatCopyTimerRef.current);
    chatCopyTimerRef.current = setTimeout(() => {
      setChatMessages(prev => prev.map(m => (m.id === msgId ? { ...m, copied: false } : m)));
    }, 1600);
  }, []);

  useEffect(() => {
    if (dragging) {
      setQuickAskDiscardConfirm(false);
      setQuickAskOpen(false);
    }
  }, [dragging]);

  const handleQuickFeedback = useCallback(
    (msgId: string, kind: 'up' | 'down') => {
      const target = chatMessagesRef.current.find(m => m.id === msgId);
      if (!target || target.feedback) return;
      const nextMessages = chatMessagesRef.current.map(m =>
        m.id === msgId ? { ...m, feedback: kind } : m,
      );
      chatMessagesRef.current = nextMessages;
      setChatMessages(nextMessages);
      void recordOrdisEmotionEvent(accountScope, {
        type: kind === 'up' ? 'positive_feedback' : 'negative_feedback',
      })
        .then(next => setEmotionState(next))
        .catch(() => {});
    },
    [accountScope],
  );

  const handleSubmitQuickAsk = () => {
    if (aiDisabledNoKey) return;
    const trimmed = quickAskText.trim();
    const busyNow = chatMessagesRef.current.some(
      m => m.status === 'thinking' || m.status === 'streaming',
    );
    if (busyNow) {
      if (!trimmed) return;
      updateQuickQueuedFollowUp(trimmed);
      setQuickAskText('');
      return;
    }
    if (!trimmed && pendingImagesRef.current.length === 0) {
      quickAskInputRef.current?.focus();
      return;
    }
    setVoiceErrorText('');
    void runInlineQuickAsk(trimmed);
  };

  const handleSteerQuickAsk = useCallback(() => {
    const next = quickQueuedFollowUpRef.current.trim();
    if (!next) return;
    updateQuickQueuedFollowUp('');
    const busyNow = chatMessagesRef.current.some(
      m => m.status === 'thinking' || m.status === 'streaming',
    );
    if (busyNow) {
      quickSteerPromptRef.current = next;
      stopQuickReply();
    } else {
      void runInlineQuickAskRef.current(next);
    }
  }, [stopQuickReply, updateQuickQueuedFollowUp]);

  const handleQuickAskFollowUp = useCallback(
    (promptText: string) => {
      if (aiDisabledNoKey) return;
      const clean = promptText.trim();
      if (!clean) return;
      const busyNow = chatMessagesRef.current.some(
        m => m.status === 'thinking' || m.status === 'streaming',
      );
      if (busyNow) {
        updateQuickQueuedFollowUp(clean);
      } else {
        void runInlineQuickAskRef.current(clean);
      }
    },
    [aiDisabledNoKey, updateQuickQueuedFollowUp],
  );

  const handleCaptureQuickScreen = async () => {
    if (capturingQuickScreen || aiDisabledNoKey) return;
    if (pendingImagesRef.current.length >= 2) {
      setQuickAskNotice(L('单次最多附带 2 张配卡截图', 'Up to 2 screenshots per turn'));
      return;
    }
    if (!native) {
      setQuickAskNotice(
        L(
          '游戏窗口一键截屏仅在桌面客户端可用；您可按 Ctrl+V 直接粘贴截图。',
          'One-click Warframe screen capture requires the desktop app; press Ctrl+V to paste instead.',
        ),
      );
      return;
    }
    setCapturingQuickScreen(true);
    setQuickAskNotice('');
    try {
      const quickVisionScope = envPrefsRef.current.visionConsent;
      if (quickVisionScope === 'off') {
        setQuickAskNotice(
          L(
            '当前已在「桌面环境感知 → 看屏协同与截图投喂范围」中关闭主动截屏；请在设置中开启或按 Ctrl+V 粘贴截图。',
            'Screen capture is Off under Desktop Environment Perception; enable a scope in Settings or press Ctrl+V to paste.',
          ),
        );
        return;
      }
      if (quickVisionScope === 'active_window') {
        const authRes = await invoke<{
          ok?: boolean;
          mimeType?: string;
          dataUrl?: string;
          dataBase64?: string;
          width?: number;
          height?: number;
          error?: string;
        }>('capture_authorized_window_image', {
          scopeMode: 'active_foreground',
        });
        if (!authRes || authRes.ok === false || (!authRes.dataUrl && !authRes.dataBase64)) {
          setQuickAskNotice(
            authRes?.error ||
              L(
                '未能捕获当前活动窗口画面，请确认目标窗口未最小化。',
                'Could not capture the active foreground window.',
              ),
          );
          return;
        }
        const mime =
          authRes.mimeType && authRes.mimeType.startsWith('image/')
            ? authRes.mimeType
            : 'image/png';
        const dataUrl = authRes.dataUrl
          ? authRes.dataUrl
          : authRes.dataBase64!.startsWith('data:')
            ? authRes.dataBase64!
            : `data:${mime};base64,${authRes.dataBase64!}`;
        const attachment: AssistantImageAttachment = {
          id: `win-quick-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: `window-${authRes.width ?? 0}x${authRes.height ?? 0}.${mime.includes('jpeg') ? 'jpg' : 'png'}`,
          mimeType: mime,
          dataUrl,
        };
        setPendingImages(prev => [...prev, attachment].slice(0, 2));
        setQuickAskNotice(
          L('已捕获当前活动窗口画面并附带到快问输入框。', 'Captured active window into Quick Ask.'),
        );
        setTimeout(() => quickAskInputRef.current?.focus(), 30);
        return;
      }

      const res = await invoke<{
        ok?: boolean;
        mime?: string;
        dataBase64?: string;
        width?: number;
        height?: number;
        error?: string;
      }>('capture_warframe_window_image');
      if (!res || res.ok === false || !res.dataBase64) {
        setQuickAskNotice(
          res?.error ||
            L(
              '未检测到正在运行的 Warframe 窗口，请确认游戏已打开后再截屏。',
              'Warframe window not detected. Ensure the game is running and try again.',
            ),
        );
        return;
      }
      const mime = res.mime && res.mime.startsWith('image/') ? res.mime : 'image/png';
      const dataUrl = res.dataBase64.startsWith('data:')
        ? res.dataBase64
        : `data:${mime};base64,${res.dataBase64}`;
      const attachment: AssistantImageAttachment = {
        id: `wf-quick-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: `warframe-${res.width ?? 0}x${res.height ?? 0}.${mime.includes('jpeg') ? 'jpg' : 'png'}`,
        mimeType: mime,
        dataUrl,
      };
      setPendingImages(prev => [...prev, attachment].slice(0, 2));
      setQuickAskNotice(
        L('已捕获 Warframe 画面并附带到快问输入框。', 'Captured Warframe screen into Quick Ask.'),
      );
      setTimeout(() => quickAskInputRef.current?.focus(), 30);
    } catch (err) {
      setQuickAskNotice(
        err instanceof Error
          ? err.message
          : L('捕获 Warframe 窗口失败，请确认游戏未最小化。', 'Failed to capture Warframe window.'),
      );
    } finally {
      setCapturingQuickScreen(false);
    }
  };

  const handleImageDragEnter = useCallback((e: ReactDragEvent<HTMLElement>) => {
    const types = Array.from(e.dataTransfer?.types ?? []);
    if (!types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    imageDragDepthRef.current += 1;
    setIsDragOverImage(true);
  }, []);

  const handleImageDragOver = useCallback((e: ReactDragEvent<HTMLElement>) => {
    const types = Array.from(e.dataTransfer?.types ?? []);
    if (!types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    setIsDragOverImage(true);
  }, []);

  const handleImageDragLeave = useCallback((e: ReactDragEvent<HTMLElement>) => {
    const types = Array.from(e.dataTransfer?.types ?? []);
    if (!types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    imageDragDepthRef.current = Math.max(0, imageDragDepthRef.current - 1);
    if (imageDragDepthRef.current === 0) {
      setIsDragOverImage(false);
    }
  }, []);

  const handleImageDrop = useCallback(
    (e: ReactDragEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      imageDragDepthRef.current = 0;
      setIsDragOverImage(false);
      const rawFiles = Array.from(e.dataTransfer?.files ?? []);
      const imageFiles = rawFiles.filter(
        f => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name),
      );
      if (imageFiles.length === 0) return;
      if (!quickAskOpenRef.current) {
        openQuickAsk();
      }
      void handleAttachQuickImages(imageFiles);
    },
    [handleAttachQuickImages, openQuickAsk],
  );

  const truncateCompletedTurnOnBargeIn = useCallback(() => {
    const ttsSession = activeTtsSessionRef.current;
    if (!ttsSession || !ttsSession.turnSettled) return;
    activeTtsSessionRef.current = null;
    const spokenPrefix = ttsSession.streamer.getSpokenTextPrefix().trim();
    const fullPlain = ttsSession.fullPlainText.trim();
    if (!spokenPrefix || spokenPrefix.length >= fullPlain.length) return;
    const truncatedContent = `${spokenPrefix} — [被指挥官打断]`;
    const nextMessages = chatMessagesRef.current.map(m =>
      m.id === ttsSession.msgId
        ? { ...m, content: truncatedContent, interruptedByOperator: true }
        : m,
    );
    chatMessagesRef.current = nextMessages;
    setChatMessages(nextMessages);
    const activeMeta = desktopSessionRef.current;
    if (activeMeta && ttsSession.userStored && ttsSession.asstStored) {
      const userToSave = ttsSession.userStored;
      const asstToSave: StoredUiMessage = {
        ...ttsSession.asstStored,
        content: truncatedContent,
      };
      const rollingSummary = desktopRollingSummaryRef.current;
      const summaryUptoSeq = desktopSummaryUptoSeqRef.current;
      void queueDesktopSave(async () => {
        const sessionMod = await import('./assistant/sessionRuntime');
        await sessionMod.saveAssistantTurn(
          accountScope,
          {
            id: activeMeta.id,
            title: activeMeta.title,
            ...(rollingSummary !== null ? { rollingSummary } : {}),
            ...(summaryUptoSeq > 0 ? { summaryUptoSeq } : {}),
            createdAtMs: activeMeta.createdAtMs,
            updatedAtMs: Date.now(),
          },
          [userToSave, asstToSave],
        );
      });
    }
  }, [accountScope, queueDesktopSave]);

  const handleToggleQuickVoice = () => {
    if (aiDisabledNoKey) return;
    if (voiceCaptureState === 'listening') {
      voiceCaptureRef.current?.stop();
      return;
    }
    if (voiceCaptureState === 'transcribing') {
      voiceCaptureRef.current?.abort();
      voiceCaptureRef.current = null;
      setVoiceCaptureState('idle');
      return;
    }
    if (voicePrefsRef.current.bargeInEnabled !== false) {
      const busyNow = chatMessagesRef.current.some(
        m => m.status === 'thinking' || m.status === 'streaming',
      );
      if (voiceSpeaking || activeTtsSessionRef.current?.turnSettled) {
        truncateCompletedTurnOnBargeIn();
        stopOrdisSpeech();
        setSpeakingMsgId(null);
      }
      if (busyNow) {
        quickSteerPromptRef.current = null;
        stopQuickReply();
      }
    }
    wakeWordRef.current?.pause();
    setVoiceErrorText('');
    setVoiceCaptureState('listening');
    let handle: OrdisVoiceCaptureHandle | null = null;
    let endedSync = false;
    handle = startOrdisVoiceCapture(voicePrefsRef.current, en ? 'en' : 'zh', {
      onInterim: text => {
        if (handle !== null && voiceCaptureRef.current !== handle) return;
        setQuickAskText(text);
      },
      onTranscribing: () => {
        if (handle !== null && voiceCaptureRef.current !== handle) return;
        setVoiceCaptureState('transcribing');
      },
      onResult: (finalText, meta) => {
        if (handle !== null && voiceCaptureRef.current !== handle) return;
        setQuickAskText(finalText);
        if (voicePrefsRef.current.sttAutoSend) {
          void runInlineQuickAskRef.current(finalText, {
            voiceInitiated: true,
            paralinguisticCue: meta?.paralinguisticCue ?? null,
          });
        } else {
          quickAskInputRef.current?.focus();
        }
      },
      onError: message => {
        if (handle !== null && voiceCaptureRef.current !== handle) return;
        setVoiceErrorText(message);
      },
      onEnd: () => {
        wakeWordRef.current?.resume();
        if (handle === null) {
          endedSync = true;
          setVoiceCaptureState('idle');
          return;
        }
        if (voiceCaptureRef.current !== handle) return;
        voiceCaptureRef.current = null;
        setVoiceCaptureState('idle');
      },
    });
    if (!endedSync) {
      voiceCaptureRef.current = handle;
    }
  };

  const handleToggleQuickVoiceRef = useRef(handleToggleQuickVoice);
  handleToggleQuickVoiceRef.current = handleToggleQuickVoice;

  // Opt-in hands-free wake-phrase listener ("Hey Ordis" / "奥迪斯") with echo cancellation & VC auto-pause.
  useEffect(() => {
    if (hidden || !voicePrefs.sttEnabled || !voicePrefs.wakeWordEnabled) {
      wakeWordRef.current?.stop();
      wakeWordRef.current = null;
      return;
    }
    const listener = startOrdisWakeWordListener({
      prefs: { ...voicePrefsRef.current, bargeInEnabled: false },
      lang: en ? 'en' : 'zh',
      onWakeTriggered: strippedPrompt => {
        wakeIfDozing();
        if (voicePrefsRef.current.bargeInEnabled !== false) {
          truncateCompletedTurnOnBargeIn();
          stopOrdisSpeech();
          setSpeakingMsgId(null);
          const busyNow = chatMessagesRef.current.some(
            m => m.status === 'thinking' || m.status === 'streaming',
          );
          if (busyNow) {
            quickSteerPromptRef.current = null;
            stopQuickReply();
          }
        }
        if (strippedPrompt.trim()) {
          void runInlineQuickAskRef.current(strippedPrompt.trim(), { voiceInitiated: true });
        } else {
          if (voiceCaptureStateRef.current === 'idle') {
            handleToggleQuickVoiceRef.current();
          }
        }
      },
      onError: message => {
        setVoiceErrorText(message);
      },
    });
    wakeWordRef.current = listener;
    return () => {
      listener.stop();
      if (wakeWordRef.current === listener) {
        wakeWordRef.current = null;
      }
    };
  }, [
    hidden,
    en,
    voicePrefs.sttEnabled,
    voicePrefs.wakeWordEnabled,
    voicePrefs.sttLang,
    voicePrefs.sttInputDeviceId,
    voicePrefs.muteOnVoiceChat,
    truncateCompletedTurnOnBargeIn,
    wakeIfDozing,
  ]);

  // Global non-activating Push-to-Talk (`Alt+V` from `ordis_float.rs`):
  // Starts/stops voice capture seamlessly without stealing foreground focus from Warframe.
  useEffect(() => {
    if (!native || hidden) return;
    let alive = true;
    const off = listen<{ active?: boolean }>('ordis-ptt-state', event => {
      if (!alive || !event.payload) return;
      const active = Boolean(event.payload.active);
      if (active) {
        if (!voicePrefsRef.current.sttEnabled) return;
        if (voiceCaptureStateRef.current !== 'idle') return;
        wakeIfDozing();
        handleToggleQuickVoiceRef.current();
      } else if (voiceCaptureStateRef.current === 'listening') {
        voiceCaptureRef.current?.stop();
      }
    });
    return () => {
      alive = false;
      void off.then(fn => fn()).catch(() => {});
    };
  }, [hidden, wakeIfDozing]);

  const handleToggleSpeakDesktopMsg = (msgId: string, content: string) => {
    if (voiceSpeaking && speakingMsgId === msgId) {
      stopOrdisSpeech();
      setSpeakingMsgId(null);
      return;
    }
    setVoiceErrorText('');
    setSpeakingMsgId(msgId);
    void speakOrdisText(content, voicePrefs, en ? 'en' : 'zh')
      .catch(err => {
        setVoiceErrorText(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        setSpeakingMsgId(prev => (prev === msgId ? null : prev));
      });
  };

  const handleRetryDesktopMsg = useCallback(
    (errMsg: DesktopChatMessage) => {
      if (!errMsg.retryPrompt && !errMsg.retryImages?.length) return;
      const removeIds: string[] = [errMsg.id];
      if (errMsg.retryUserMsgId) {
        removeIds.push(errMsg.retryUserMsgId);
      } else {
        const list = chatMessagesRef.current;
        const idx = list.findIndex(m => m.id === errMsg.id);
        if (idx > 0 && list[idx - 1]?.role === 'user') {
          removeIds.push(list[idx - 1].id);
        }
      }
      void runInlineQuickAsk(errMsg.retryPrompt ?? '', {
        ...(errMsg.retryImages?.length ? { images: errMsg.retryImages } : {}),
        removeMsgIds: removeIds,
      });
    },
    [runInlineQuickAsk],
  );

  const handleOpenAiSettings = useCallback(() => {
    if (isDesktopMode || native) {
      void invoke('ordis_open_assistant', { tab: 'settings' }).catch(() => {});
      return;
    }
    window.dispatchEvent(new Event('ordis-open-settings'));
  }, [isDesktopMode]);

  const handleRegenerateQuickMsg = useCallback(
    (asstMsg: DesktopChatMessage) => {
      const list = chatMessagesRef.current;
      const idx = list.findIndex(m => m.id === asstMsg.id);
      if (idx <= 0) return;
      const prevUser = list[idx - 1];
      if (!prevUser || prevUser.role !== 'user') return;
      const cleanPrompt = prevUser.content.replace(/\n\[(?:已附带|Attached) [^\]]+\]$/, '').trim();
      if (!cleanPrompt) return;
      void runInlineQuickAsk(cleanPrompt, { removeMsgIds: [prevUser.id, asstMsg.id] });
    },
    [runInlineQuickAsk],
  );

  const handleToggleQuickSessions = useCallback(async () => {
    if (quickSessionsOpen) {
      setQuickSessionsOpen(false);
      return;
    }
    try {
      const sessionMod = await import('./assistant/sessionRuntime');
      const items = await sessionMod.listAssistantSessions(accountScope);
      setQuickRecentSessions(items.slice(0, 6));
      setQuickSessionsOpen(true);
    } catch {
      setQuickSessionsOpen(false);
    }
  }, [accountScope, quickSessionsOpen]);

  const handleSelectQuickSession = useCallback(
    async (targetId: string) => {
      setQuickSessionsOpen(false);
      if (!targetId) return;
      onStopActiveRunRef.current = null;
      chatAbortRef.current?.abort();
      chatAbortRef.current = null;
      chatRunIdRef.current += 1;
      try {
        const sessionMod = await import('./assistant/sessionRuntime');
        const detail = await sessionMod.loadAssistantSession(accountScope, targetId);
        if (!detail) return;
        desktopSessionRef.current = {
          id: detail.id,
          title: detail.title,
          createdAtMs: detail.createdAtMs,
        };
        desktopRollingSummaryRef.current = detail.rollingSummary ?? null;
        desktopSummaryUptoSeqRef.current = detail.summaryUptoSeq ?? 0;
        setChatMessages(
          detail.messages.map(m => ({
            id: m.id,
            seq: m.seq,
            role: m.role,
            content: m.content,
            status: 'done' as const,
            ...(m.reasoning ? { reasoning: m.reasoning } : {}),
            ...(m.tools ? { tools: m.tools } : {}),
            ...(m.cards ? { cards: m.cards } : {}),
            ...(m.memory ? { memory: m.memory } : {}),
            ...(m.followUps ? { followUps: m.followUps } : {}),
            ...(m.telemetry ? { telemetry: m.telemetry } : {}),
            ...(m.elapsedMs ? { elapsedMs: m.elapsedMs } : {}),
            createdAtMs: m.createdAtMs,
          })),
        );
      } catch {
        // Ignore session load failure
      }
    },
    [accountScope],
  );

  const handlePartInteract = useCallback(
    (zone: OrdisBodyZone, gesture: 'poke' | 'headpat') => {
      lastInteractionAtRef.current = Date.now();
      wakeIfDozing();
      if (gesture === 'headpat') {
        lastHeadPatInteractAtRef.current = Date.now();
        clearTimeout(happyTimerRef.current);
        setHappyActive(true);
        happyTimerRef.current = setTimeout(() => setHappyActive(false), 2400);
        startBehavior('spin_joy');
        void playOrdisSound('scan_complete');
        void recordOrdisEmotionEvent(accountScope, { type: 'positive_feedback' })
          .then(next => setEmotionState(next))
          .catch(() => {});
        showBubble(
          'ready',
          {
            text: enRef.current
              ? "Oh! Is the Operator patting Ordis's carapace? Sensor warmth nominal — please continue!"
              : '唔……指挥官是在摸 Ordis 的顶壳吗？传感器温度上升了 0.4 度，感觉真不错！',
          },
          4800,
          false,
        );
        return;
      }
      if (zone === 'optic_eye') {
        clearTimeout(glitchTimerRef.current);
        setGlitchActive(true);
        glitchTimerRef.current = setTimeout(() => setGlitchActive(false), 460);
        void playOrdisSound('glitch_micro');
        showBubble(
          'weird',
          {
            text: enRef.current
              ? 'Ack! Right in the primary optic lens, Operator — recalibrating focus!'
              : '哎呀！指挥官戳到 Ordis 的光学主镜片啦，焦距正在重新校准！',
          },
          4200,
          false,
        );
        return;
      }
      if (zone === 'left_wing' || zone === 'right_wing') {
        clearTimeout(smugTimerRef.current);
        setSmugActive(true);
        smugTimerRef.current = setTimeout(() => setSmugActive(false), 1800);
        setFacing(zone === 'left_wing' ? 'left' : 'right');
        void playOrdisSound('scan_complete');
        showBubble(
          'poke',
          {
            text: enRef.current
              ? `${zone === 'left_wing' ? 'Port' : 'Starboard'} attitude wing calibrated, thrusters nominal!`
              : `${zone === 'left_wing' ? '左侧' : '右侧'}姿态翼微调完毕，推进器随时待命！`,
          },
          3800,
          false,
        );
      }
    },
    [accountScope, showBubble, startBehavior, wakeIfDozing],
  );

  const handlePlayCoinToss = useCallback(() => {
    setMenuPos(null);
    lastInteractionAtRef.current = Date.now();
    wakeIfDozing();
    setPropKind(0);
    startBehavior('prop_dunk');
    clearTimeout(happyTimerRef.current);
    setHappyActive(true);
    happyTimerRef.current = setTimeout(() => setHappyActive(false), 2600);
    void playOrdisSound('prop_dunk');
    void recordOrdisEmotionEvent(accountScope, { type: 'positive_feedback' })
      .then(next => setEmotionState(next))
      .catch(() => {});
    showBubble(
      'ready',
      {
        text: enRef.current
          ? 'Hop! Caught the Platinum cleanly, Operator — zero scratches on the Orokin minting!'
          : '嘿咻！稳稳接住这枚白金啦，指挥官，奥罗金铸纹一点都没磕着！',
      },
      5200,
      false,
    );
  }, [accountScope, showBubble, startBehavior, wakeIfDozing]);

  const handleExpandFullOrdis = async () => {
    const draft = quickAskText.trim();
    const pendingSave = desktopSavePromiseRef.current;
    if (pendingSave) {
      await pendingSave.catch(() => {});
    }
    const activeController = chatAbortRef.current;
    const activeStreamingMsg = chatMessagesRef.current.find(
      m => m.status === 'thinking' || m.status === 'streaming',
    );
    const sessionId = desktopSessionRef.current?.id;

    if (activeController && activeStreamingMsg && sessionId) {
      const handoffId = `handoff-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      activeHandoffIdRef.current = handoffId;
      const lastUser = [...chatMessagesRef.current].reverse().find(m => m.role === 'user');
      beginLiveStreamHandoff({
        handoffId,
        sessionId,
        accountScope,
        startedAtMs: activeStreamingMsg.createdAtMs ?? Date.now(),
        status: 'streaming',
        userPrompt: lastUser?.content ?? '',
        assistantContent: activeStreamingMsg.content,
        reasoningContent: activeStreamingMsg.reasoning ?? '',
        toolLabel: activeStreamingMsg.toolLabel ?? null,
        tools: activeStreamingMsg.tools ? [...activeStreamingMsg.tools] : [],
        cards: activeStreamingMsg.cards ? [...activeStreamingMsg.cards] : [],
      });
      onLiveStreamHandoffAbort(handoffId, () => {
        activeController.abort();
      });
      setQuickAskDiscardConfirm(false);
      setQuickSessionsOpen(false);
      setQuickAskOpen(false);
      setQuickAskText('');
      setPendingImages([]);
      setQuickAskNotice('');
      if (draft) {
        onOpenAssistant('copilot', draft, false, sessionId);
      } else {
        onOpenAssistant('copilot', undefined, false, sessionId);
      }
      return;
    }

    onStopActiveRunRef.current = null;
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    chatRunIdRef.current += 1;
    clearTimeout(chatCopyTimerRef.current);
    desktopSessionRef.current = null;
    draftCardPatchesRef.current.clear();
    desktopRollingSummaryRef.current = null;
    desktopSummaryUptoSeqRef.current = 0;
    quickSteerPromptRef.current = null;
    updateQuickQueuedFollowUp('');
    setChatMessages([]);
    setQuickAskDiscardConfirm(false);
    setQuickSessionsOpen(false);
    setQuickAskOpen(false);
    setQuickAskText('');
    setPendingImages([]);
    setQuickAskNotice('');
    if (draft) {
      onOpenAssistant('copilot', draft, false, sessionId);
    } else {
      onOpenAssistant('copilot', undefined, true, sessionId);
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
    perchedWindowRef.current = null;
    setIsPerchedOnWindow(false);
    if (isDesktopMode) {
      void invoke('ordis_float_set_perched_target', { hwnd: null }).catch(() => {});
    }
    const next: OrdisStoredState = {
      ...defaultOrdisState(),
      appearance: readStoredOrdisState().appearance,
    };
    setStored(next);
    writeStoredOrdisState(next);
    if (isDesktopMode) {
      const def = defaultDesktopPetPosition(desktopMonitorsRef.current, petSizeRef.current);
      setDesktopPos(def);
      writeDesktopPetPos(def);
    }
    setMenuPos(null);
  };

  const handleToggleAppearance = () => {
    setOrdisAppearance(ordisAppearance === 'sentinel' ? 'cephalon' : 'sentinel');
    setMenuPos(null);
  };

  const handleSelectPetSize = (nextSize: number) => {
    const normalized = normalizeOrdisPetSize(nextSize);
    const next: OrdisStoredState = {
      ...stored,
      appearance: readStoredOrdisState().appearance,
      petSize: normalized,
    };
    setStored(next);
    writeStoredOrdisState(next);
  };

  const handleHideOrdis = () => {
    setMenuPos(null);
    setQuickAskOpen(false);
    setBubble(null);
    clearDesktopChat();
    stopOrdisSpeech();
    setSpeakingMsgId(null);
    clearTimeout(hoverChipEnterTimerRef.current);
    clearTimeout(hoverLeaveTimerRef.current);
    setHovered(false);
    setHoverChipArmed(false);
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

  const chatBusy = chatMessages.some(m => m.status === 'thinking' || m.status === 'streaming');
  const chatStreaming = chatMessages.some(m => m.status === 'streaming');
  const effectiveAssistantBusy = assistantBusy || chatBusy;

  // Wake cleanly from doze whenever Ordis begins speaking via TTS or streaming a reply.
  useEffect(() => {
    if ((chatStreaming || voiceSpeaking) && behaviorRef.current === 'doze') {
      wakeIfDozing();
    }
  }, [chatStreaming, voiceSpeaking, wakeIfDozing]);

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

    if (dragging || (!resizing && prevApplied !== null)) {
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
  ]);

  if (hidden || typeof document === 'undefined') {
    return null;
  }

  const hasRelicAdvice = bubble?.kind === 'relic';
  const emotionAvatarMood = mapEmotionMoodToAvatarMood(emotionState.mood);
  const resolvedBaseMood = resolveOrdisMood({
    assistantBusy: effectiveAssistantBusy,
    glitchActive,
    comfortActive,
    smugActive,
    happyActive,
    hovered,
    dragging,
    docked: isDocked && !hasReaction && !quickAskOpen,
    triggeredNowCount: todoSummary.triggeredNowCount,
    readyNowCount: todoSummary.readyNowCount,
    autonomousMood,
  });
  const mood = hasRelicAdvice
    ? 'ready'
    : directorMoodOverride
      ? directorMoodOverride
      : resolvedBaseMood === 'idle' && emotionAvatarMood !== 'idle'
        ? emotionAvatarMood
        : resolvedBaseMood;

  const effectiveLook =
    directorLookYOverride !== null
      ? { ...look, dy: Math.round(directorLookYOverride * 4.2 * 100) / 100 }
      : look;

  const isTalking =
    !reduced &&
    Boolean(chatStreaming || voiceSpeaking);

  const isOnRightHalf = renderedDesktopFrame
    ? renderedDesktopFrame.isOnRightHalf
    : activePos.x + petSizeRef.current / 2 >= viewport.width / 2;
  const bubbleBelow = renderedDesktopFrame ? renderedDesktopFrame.bubbleBelow : activePos.y < 168;

  const statusText = effectiveAssistantBusy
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
    !reduced && (patrolOffset.dx !== 0 || patrolOffset.dy !== 0)
      ? { transform: `translate3d(${patrolOffset.dx}px, ${patrolOffset.dy}px, 0)` }
      : {};

  const rootClassName = [
    'ordisPetRoot',
    dragging ? 'is-dragging' : '',
    hovered ? 'is-hovered' : '',
    blockedByDrawer ? 'is-drawer-open' : '',
    menuPos !== null ? 'is-menu-open' : '',
    quickAskOpen ? 'is-quick-ask-open' : '',
    bubble !== null ? 'has-bubble' : '',
    hasReaction ? 'has-reaction' : '',
    !reduced && behavior !== 'none' ? `is-behavior-${behavior}` : '',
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
    (mediaPlayingState || beatAudioPeak > 0.08);
  const beatAmpScale = beatSyncActive
    ? Number((0.45 + Math.min(1, Math.max(0.12, beatAudioPeak)) * 1.15).toFixed(2))
    : 0;
  const beatSyncStyle: CSSProperties | undefined = beatSyncActive
    ? ({ ['--ordis-beat-amp' as string]: String(beatAmpScale) } as CSSProperties)
    : undefined;

  return createPortal(
    <>
      <div
        className={rootClassName}
        style={rootStyle}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onDragEnter={handleImageDragEnter}
        onDragOver={handleImageDragOver}
        onDragLeave={handleImageDragLeave}
        onDrop={handleImageDrop}
      >
        <div className="ordisDockHitBridge" aria-hidden="true" />
        {/* Real-Time Trade & Resource Rolling Balance Capsule */}
        <OrdisReactionCapsule
          reaction={reactionVisible && !quickAskOpen ? reaction : null}
          en={en}
          reduced={reduced}
          alignRight={isOnRightHalf}
          below={bubbleBelow}
          onDismiss={dismissReaction}
          onPauseChange={setReactionPaused}
        />

        {/* Dedicated Non-Blocking Subscription Alert Bubble (inserts cleanly without interrupting active chats or Quick Ask) */}
        <AnimatePresence>
          {activeAlert && !dragging && !quickAskOpen && (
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
          {bubble && !dragging && !hasReaction && !hasActiveAlert && !quickAskOpen && (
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
                (bubble.clickableTodo || bubble.actionKind || bubble.suggestedPrompt
                  ? ' is-clickable'
                  : '')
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
                if (bubble.suggestedPrompt) {
                  openQuickAsk(bubble);
                } else if (bubble.actionKind === 'routine') {
                  dismissBubble();
                  onOpenAssistant('routine');
                } else if (bubble.actionKind === 'foundry') {
                  dismissBubble();
                  if (isDesktopMode) {
                    void invoke('ordis_open_notice_target', { kind: 'foundry' }).catch(() => {});
                  } else {
                    window.dispatchEvent(
                      new CustomEvent('tennoledger-world-notice-open', { detail: { kind: 'foundry' } }),
                    );
                  }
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
                      : bubble.kind === 'foundry'
                        ? L('ORDIS · 铸造厂完工', 'ORDIS · FOUNDRY READY')
                        : bubble.kind === 'goal'
                          ? L('ORDIS · 目标触发', 'ORDIS · GOAL ALERT')
                          : bubble.kind === 'whisper'
                            ? L('ORDIS · 交易私聊参谋', 'ORDIS · TRADE WHISPER')
                            : bubble.kind === 'copilot'
                              ? L('ORDIS · 实时战术参谋', 'ORDIS · LIVE CO-PILOT')
                              : bubble.kind === 'ready'
                                ? L('ORDIS · 目标就绪', 'ORDIS · GOAL READY')
                                : 'ORDIS'}
                  </span>
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    className="ordisBubbleAskBtn"
                    onClick={e => {
                      e.stopPropagation();
                      openQuickAsk(bubble);
                    }}
                  >
                    {L('追问', 'Ask')}
                  </button>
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
                </span>
              </div>
              {bubble.foundryNotice ? (
                <div className="ordisFoundryShowcase">
                  <span className="ordisFoundryThumb" aria-hidden="true">
                    <Artwork
                      item={{
                        id: bubble.foundryNotice.itemId,
                        category: bubble.foundryNotice.catalogCategory,
                        image: bubble.foundryNotice.image,
                        imageUrl: bubble.foundryNotice.imageUrl,
                      }}
                    />
                  </span>
                  <p className="ordisBubbleBody">
                    {bubble.quip.text}
                    {bubble.quip.glitchText && (
                      <span className="ordisGlitchInline">{bubble.quip.glitchText}</span>
                    )}
                    {bubble.quip.afterGlitchText}
                  </p>
                </div>
              ) : (
                <p className="ordisBubbleBody">
                  {bubble.quip.text}
                  {bubble.quip.glitchText && (
                    <span className="ordisGlitchInline">{bubble.quip.glitchText}</span>
                  )}
                  {bubble.quip.afterGlitchText}
                </p>
              )}
              {bubble.copyText && (
                <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="ordisAiActionBtn is-cyan"
                    onClick={e => {
                      e.stopPropagation();
                      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                        void navigator.clipboard.writeText(bubble.copyText!).catch(() => {});
                      }
                      setBubbleCopied(true);
                    }}
                  >
                    {bubbleCopied ? <Check size={11} /> : <Copy size={11} />}
                    <span>
                      {bubbleCopied
                        ? L('已复制回复', 'Reply copied')
                        : bubble.copyLabel ?? L('复制回复', 'Copy reply')}
                    </span>
                  </button>
                </div>
              )}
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
            <div
              className={'ordisFloatBody' + (beatSyncActive ? ' is-beat-sync' : '')}
              style={beatSyncStyle}
            >
              {isDragOverImage && <div className="ordisDragDropRing" aria-hidden="true" />}
              <OrdisReactionFx
                reaction={reactionVisible ? reaction : null}
                en={en}
                reduced={reduced}
              />
              <OrdisTelemetryFx
                mode={!dragging ? (telemetryFx?.mode ?? null) : null}
                accent={telemetryFx?.accent}
                reduced={reduced}
                nonce={telemetryFx?.nonce}
              />
              {voiceCaptureState !== 'idle' && (
                <div
                  className={`ordisListeningRing${voiceCaptureState === 'transcribing' ? ' is-transcribing' : ''}`}
                  role="status"
                  aria-live="polite"
                  aria-label={
                    voiceCaptureState === 'transcribing'
                      ? L('正在转写语音', 'Transcribing voice')
                      : L('正在聆听语音指令', 'Listening for voice command')
                  }
                  style={{
                    position: 'absolute',
                    inset: -5,
                    borderRadius: '999px',
                    pointerEvents: 'none',
                    border: `2px solid ${voiceCaptureState === 'transcribing' ? 'rgba(250, 204, 21, 0.85)' : 'rgba(56, 189, 248, 0.92)'}`,
                    boxShadow:
                      voiceCaptureState === 'transcribing'
                        ? '0 0 14px rgba(250, 204, 21, 0.45)'
                        : '0 0 16px rgba(56, 189, 248, 0.55)',
                    zIndex: 6,
                  }}
                />
              )}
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
                <VoiceReactiveOrdisAvatar
                  size={Math.round(petSize * 0.96)}
                  mood={mood}
                  appearance={ordisAppearance}
                  reactionKind={reaction?.kind ?? null}
                  look={effectiveLook}
                  blinking={blinking}
                  reduced={reduced}
                  facing={facing}
                  behavior={behavior}
                  dragInertia={dragInertia}
                  flightVelocity={flightVelocity}
                  diveTiltOverride={diveTiltOverride}
                  turnXOverride={turnXOverride}
                  talking={isTalking}
                  propKind={propKind}
                  valence={emotionState.valence}
                  energy={emotionState.energy}
                  beatOnset={beatOnsetState}
                  onPartInteract={handlePartInteract}
                  useRive={true}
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

      {/* Unified Conversational Desktop Chat Bubble */}
      <AnimatePresence>
        {quickAskOpen && !dragging && (
          <m.div
            key="ordis-quick-ask"
            ref={quickAskRef}
            className={
              'ordisQuickAsk' +
              (hasChatHistory ? ' is-conversational' : '') +
              (isOnRightHalf ? ' is-left-of-pet' : ' is-right-of-pet') +
              (isDragOverImage ? ' is-image-drag-over' : '')
            }
            role="dialog"
            aria-label={L('Ordis 桌面对话', 'Chat with Ordis')}
            onDragEnter={handleImageDragEnter}
            onDragOver={handleImageDragOver}
            onDragLeave={handleImageDragLeave}
            onDrop={handleImageDrop}
            style={
              renderedDesktopFrame
                ? {
                    left: renderedDesktopFrame.quickAskLocalPos.x,
                    top: renderedDesktopFrame.quickAskLocalPos.y,
                  }
                : (() => {
                    const qaW = hasChatHistory ? ORDIS_CHAT_EXPANDED_W : ORDIS_CHAT_COMPACT_W;
                    const qaH = hasChatHistory
                      ? ORDIS_CHAT_EXPANDED_H
                      : quickAskDiscardConfirm || replyingToBubble !== null || aiDisabledNoKey
                        ? 212
                        : ORDIS_CHAT_COMPACT_H;
                    const openDown = activePos.y + petSizeRef.current - qaH < TOP_OFFSET;
                    return {
                      left: Math.max(
                        12,
                        Math.min(
                          isOnRightHalf ? activePos.x - qaW - 12 : activePos.x + petSizeRef.current + 12,
                          viewport.width - qaW - 12,
                        ),
                      ),
                      top: Math.max(
                        TOP_OFFSET,
                        Math.min(
                          openDown ? activePos.y : activePos.y + petSizeRef.current - qaH,
                          viewport.height - qaH - 12,
                        ),
                      ),
                    };
                  })()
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
            <div className="ordisChatHeader">
              <div className="ordisChatTitleWrap">
                <i className={'ordisChatDot' + (chatBusy ? ' is-busy' : '')} aria-hidden="true" />
                <span className="ordisChatTitle">Ordis</span>
                {chatBusy && (
                  <span className="ordisChatLiveHint">
                    {chatStreaming ? L('正在回复…', 'Replying…') : L('思考中…', 'Thinking…')}
                  </span>
                )}
              </div>
              <div className="ordisQuickAskActions">
                {hasChatHistory && (
                  <button
                    type="button"
                    className="ordisChatHeaderBtn"
                    onClick={clearDesktopChat}
                    title={L('开始新对话', 'New desktop chat')}
                    aria-label={L('开始新对话', 'New desktop chat')}
                  >
                    <Plus size={12} />
                    <span>{L('新对话', 'New')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className={'ordisChatIconBtn' + (quickSessionsOpen ? ' is-active' : '')}
                  onClick={() => void handleToggleQuickSessions()}
                  title={L('切换近期会话', 'Recent conversations')}
                  aria-label={L('切换近期会话', 'Recent conversations')}
                >
                  <History size={13} />
                </button>
                <button
                  type="button"
                  className="ordisChatIconBtn"
                  onClick={() => void handleExpandFullOrdis()}
                  title={L('在主界面打开完整工作台', 'Open full workspace')}
                  aria-label={L('在主界面打开完整工作台', 'Open full workspace')}
                >
                  <ArrowUpRight size={13} />
                </button>
                <button
                  type="button"
                  className="ordisQuickAskCloseBtn"
                  aria-label={L('收起对话气泡', 'Minimize chat bubble')}
                  title={L('收起对话气泡', 'Minimize')}
                  onClick={requestCloseQuickAsk}
                >
                  <X size={13} />
                </button>
              </div>
            </div>

            {quickSessionsOpen && (
              <div
                className="ordisQuickSessionDrawer"
                role="listbox"
                aria-label={L('近期会话列表', 'Recent sessions')}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                  padding: '6px 8px',
                  borderBottom: '1px solid rgba(255,255,255,0.08)',
                  maxHeight: 150,
                  overflowY: 'auto',
                }}
              >
                {quickRecentSessions.length === 0 ? (
                  <span style={{ fontSize: 11, opacity: 0.65, padding: '2px 4px' }}>
                    {L('暂无历史会话记录', 'No saved sessions yet')}
                  </span>
                ) : (
                  quickRecentSessions.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={desktopSessionRef.current?.id === item.id}
                      className="ordisChatInlineBtn"
                      style={{
                        justifyContent: 'space-between',
                        textAlign: 'left',
                        width: '100%',
                        padding: '4px 8px',
                      }}
                      onClick={() => void handleSelectQuickSession(item.id)}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.title || L('未命名对话', 'Untitled chat')}
                      </span>
                      <span style={{ opacity: 0.55, fontSize: 10, flexShrink: 0 }}>
                        {item.messageCount}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}

            {activeAlert && (
              <div
                className={`ordisQuickAskAlertStrip is-accent-${activeAlert.accent}`}
                role="status"
                aria-live="polite"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '6px 10px',
                  fontSize: 12,
                  background: 'rgba(245, 215, 140, 0.12)',
                  borderBottom: '1px solid rgba(245, 215, 140, 0.25)',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (activeAlert.clickable) handleOpenAlertTarget(activeAlert);
                  }}
                  style={{
                    all: 'unset',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    flex: 1,
                    minWidth: 0,
                    cursor: activeAlert.clickable ? 'pointer' : 'default',
                  }}
                >
                  <BellRing size={12} />
                  <strong style={{ whiteSpace: 'nowrap' }}>{activeAlert.tag}</strong>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {activeAlert.title}
                  </span>
                </button>
                <button
                  type="button"
                  className="ordisBubbleClose"
                  aria-label={L('关闭通知播报', 'Dismiss alert')}
                  onClick={dismissCurrentAlert}
                >
                  <X size={11} />
                </button>
              </div>
            )}

            {hasChatHistory ? (
              <div ref={chatThreadRef} className="ordisChatThread">
                {(() => {
                  const lastAsstIdx = [...chatMessages]
                    .reverse()
                    .findIndex(item => item.role === 'assistant');
                  const lastAsstMsgId =
                    lastAsstIdx >= 0 ? chatMessages[chatMessages.length - 1 - lastAsstIdx]?.id : null;

                  return chatMessages.map(msg => {
                    if (msg.role === 'user') {
                      return (
                        <div key={msg.id} className="ordisChatUserRow">
                          <div className="ordisChatUserMsg">{msg.content}</div>
                        </div>
                      );
                    }
                    const msgBusy = msg.status === 'thinking' || msg.status === 'streaming';
                    const hasCards = Boolean(msg.cards && msg.cards.length > 0);
                    const isLatestAssistant = msg.id === lastAsstMsgId;
                    return (
                      <div key={msg.id} className="ordisChatAsstMsg">
                        {msg.toolLabel && (
                          <div className="ordisChatToolLine">
                            <span className="ordisChatToolDot" aria-hidden="true" />
                            <span>{msg.toolLabel}</span>
                          </div>
                        )}
                        {msg.status === 'error' ? (
                          <div className="ordisChatErrorBox" role="alert">
                            {msg.errorTitle && <strong>{msg.errorTitle}</strong>}
                            {msg.errorDetail && <p>{msg.errorDetail}</p>}
                            <div className="ordisChatErrorActions">
                              {(msg.retryPrompt || (msg.retryImages && msg.retryImages.length > 0)) && (
                                <button
                                  type="button"
                                  className="ordisChatInlineBtn is-primary"
                                  onClick={() => handleRetryDesktopMsg(msg)}
                                >
                                  <RefreshCw size={11} />
                                  <span>{L('重试', 'Retry')}</span>
                                </button>
                              )}
                              {msg.errorAction === 'open_settings' && (
                                <button
                                  type="button"
                                  className="ordisChatInlineBtn"
                                  onClick={handleOpenAiSettings}
                                >
                                  <ArrowUpRight size={11} />
                                  <span>{L('前往设置', 'Settings')}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        ) : msg.content || hasCards || msg.reasoning || (msg.tools && msg.tools.length > 0) ? (
                          <>
                            {((msg.tools && msg.tools.length > 0) || (!msgBusy && msg.telemetry)) && (
                              <ToolSummaryPill
                                tools={msg.tools}
                                elapsedMs={msg.elapsedMs}
                                telemetry={msg.telemetry}
                                showDeveloperTrace={false}
                                en={en}
                              />
                            )}
                            {msg.reasoning && (
                              <ReasoningAccordion
                                reasoning={msg.reasoning}
                                streaming={msgBusy && !msg.content}
                                en={en}
                              />
                            )}
                            {msg.content && (
                              <div className="ordisChatAsstBody">
                                <MarkdownMessage
                                  content={msg.content}
                                  onOpenWiki={handleCardOpenWiki}
                                  onLinkBlocked={url =>
                                    setQuickAskNotice(
                                      L(`已复制外部链接：${url}`, `Copied external link: ${url}`),
                                    )
                                  }
                                />
                                {msgBusy && <span className="ordisChatCursor" aria-hidden="true" />}
                              </div>
                            )}
                            {hasCards && (
                              <div className="ordisQuickCardHost">
                                {msg.cards!.map(card => (
                                  <ResultCardRenderer
                                    key={card.id}
                                    card={card}
                                    en={en}
                                    accountScope={accountScope}
                                    onCloseDrawer={() => setQuickAskOpen(false)}
                                    onOpenWiki={handleCardOpenWiki}
                                    onOpenExternal={handleCardOpenExternal}
                                    onOpenTrade={target => void handleCardOpenTrade(target)}
                                    onQuickNavigate={handleCardNavigate}
                                    onFocusTodo={handleCardFocusTodo}
                                    onOpenHud={handleCardOpenHud}
                                    onAddFavorites={handleCardAddFavorites}
                                    onQuickPrompt={handleQuickAskFollowUp}
                                    onAskFollowUp={handleQuickAskFollowUp}
                                    onCardStateChange={(cardId, patch) =>
                                      handleUpdateDesktopCard(msg.id, msgBusy, cardId, patch)
                                    }
                                  />
                                ))}
                              </div>
                            )}
                            {isLatestAssistant && !chatBusy && !msgBusy && msg.hitStepLimit && (
                              <div className="cmdStepLimitRow">
                                <button
                                  type="button"
                                  className="cmdStepLimitBtn"
                                  disabled={aiDisabledNoKey}
                                  onClick={() =>
                                    void runInlineQuickAsk(
                                      L(
                                        '请接着上一步继续完成剩余分析并给出最终结论。',
                                        'Please continue from the previous step and finish the remaining analysis.',
                                      ),
                                    )
                                  }
                                >
                                  <Play size={11} />
                                  <span>{L('继续生成', 'Continue')}</span>
                                </button>
                              </div>
                            )}
                            {isLatestAssistant &&
                              !chatBusy &&
                              !msgBusy &&
                              msg.followUps &&
                              msg.followUps.length > 0 && (
                                <div className="ordisQuickFollowUpRow">
                                  {msg.followUps.map(chip => (
                                    <button
                                      key={chip.id}
                                      type="button"
                                      className="ordisQuickFollowUpChip"
                                      onClick={() => void runInlineQuickAsk(chip.prompt)}
                                    >
                                      <Sparkles size={10} />
                                      <span>{chip.label}</span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            {!msgBusy && msg.content && (
                              <div className="ordisChatMsgActions">
                                <button
                                  type="button"
                                  className="ordisChatCopyBtn"
                                  disabled={Boolean(msg.feedback)}
                                  aria-pressed={msg.feedback === 'up'}
                                  aria-label={L('赞', 'Thumbs up')}
                                  title={L('赞（让 Ordis 更有干劲）', 'Helpful')}
                                  onClick={() => handleQuickFeedback(msg.id, 'up')}
                                >
                                  <ThumbsUp size={11} />
                                </button>
                                <button
                                  type="button"
                                  className="ordisChatCopyBtn"
                                  disabled={Boolean(msg.feedback)}
                                  aria-pressed={msg.feedback === 'down'}
                                  aria-label={L('踩', 'Thumbs down')}
                                  title={L('踩（提醒 Ordis 调整）', 'Not helpful')}
                                  onClick={() => handleQuickFeedback(msg.id, 'down')}
                                >
                                  <ThumbsDown size={11} />
                                </button>
                                <button
                                  type="button"
                                  className="ordisChatCopyBtn"
                                  title={
                                    voiceSpeaking && speakingMsgId === msg.id
                                      ? L('停止朗读', 'Stop speaking')
                                      : L('朗读回复', 'Speak reply')
                                  }
                                  onClick={() => handleToggleSpeakDesktopMsg(msg.id, msg.content)}
                                >
                                  {voiceSpeaking && speakingMsgId === msg.id ? (
                                    <VolumeX size={11} />
                                  ) : (
                                    <Volume2 size={11} />
                                  )}
                                  <span>
                                    {voiceSpeaking && speakingMsgId === msg.id
                                      ? L('停止', 'Stop')
                                      : L('朗读', 'Speak')}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  className="ordisChatCopyBtn"
                                  onClick={() => handleCopyDesktopMsg(msg.id, msg.content)}
                                >
                                  {msg.copied ? <Check size={11} /> : <Copy size={11} />}
                                  <span>{msg.copied ? L('已复制', 'Copied') : L('复制', 'Copy')}</span>
                                </button>
                                {isLatestAssistant && !chatBusy && (
                                  <button
                                    type="button"
                                    className="ordisChatCopyBtn"
                                    aria-label={L('重新生成', 'Regenerate')}
                                    title={L('重新生成本条回复', 'Regenerate reply')}
                                    onClick={() => handleRegenerateQuickMsg(msg)}
                                  >
                                    <RotateCcw size={11} />
                                    <span>{L('重写', 'Redo')}</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </>
                        ) : (
                          <div className="ordisChatWaiting">
                            <span className="ordisChatDots" aria-hidden="true">
                              <i />
                              <i />
                              <i />
                            </span>
                            <span>
                              {msg.toolLabel
                                ? L('正在调取本地数据…', 'Querying local data…')
                                : L('正在思考…', 'Thinking…')}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  });
                })()}
              </div>
            ) : !aiDisabledNoKey ? (
              <div className="ordisChatEmptyHint">
                {L('指挥官，有什么需要帮忙的？', 'How can I help, Operator?')}
              </div>
            ) : null}

            {aiDisabledBanner && (
              <div className="ordisAiDisabledCard" role="status">
                <strong className="ordisAiDisabledTitle">{aiDisabledBanner.title}</strong>
                <p className="ordisAiDisabledDesc">{aiDisabledBanner.desc}</p>
                <button
                  type="button"
                  className="ordisAiDisabledPrimaryBtn"
                  onClick={handleOpenAiSettings}
                >
                  <span>{aiDisabledBanner.cta}</span>
                  <ArrowUpRight size={12} />
                </button>
              </div>
            )}

            {quickAskDiscardConfirm && (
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
            )}

            {(voiceErrorText || quickAskNotice) && (
              <div className="ordisQuickAskVoiceError" role="alert">
                {voiceErrorText || quickAskNotice}
              </div>
            )}

            {pendingImages.length > 0 && isLikelyTextOnlyModel(activeAiModel) && (
              <div className="ordisQuickAskVoiceError" role="status">
                {L(
                  `当前模型（${activeAiModel}）可能不支持识图，建议切换多模态模型或直接粘贴配卡文字。`,
                  `Model "${activeAiModel}" is likely text-only. Switch to a vision model or paste build text instead.`,
                )}
              </div>
            )}

            {quickQueuedFollowUp && (
              <div
                className="ordisQueuedFollowUpBar"
                role="status"
                aria-live="polite"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  padding: '5px 8px',
                  margin: '0 8px 4px',
                  borderRadius: 8,
                  background: 'rgba(120, 190, 255, 0.12)',
                  border: '1px solid rgba(120, 190, 255, 0.25)',
                  fontSize: 11,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, flex: 1 }}>
                  <Clock size={11} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {quickQueuedFollowUp}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="ordisChatInlineBtn is-primary"
                    onClick={handleSteerQuickAsk}
                  >
                    <Zap size={10} />
                    <span>{L('立即改问', 'Steer')}</span>
                  </button>
                  <button
                    type="button"
                    className="ordisChatInlineBtn"
                    onClick={() => updateQuickQueuedFollowUp('')}
                  >
                    <span>{L('取消', 'Cancel')}</span>
                  </button>
                </div>
              </div>
            )}

            <div className="ordisChatComposerBox">
              {replyingToBubble && (
                <div className="ordisReplyContextChip" role="status">
                  <span className="ordisReplyContextText">
                    {L(
                      `刚刚 Ordis 说：「${replyingToBubble.text}」`,
                      `Ordis just said: "${replyingToBubble.text}"`,
                    )}
                  </span>
                  <button
                    type="button"
                    className="ordisReplyContextDismiss"
                    aria-label={L('移除引用上下文', 'Dismiss bubble context')}
                    onClick={() => setReplyingToBubble(null)}
                  >
                    <X size={11} />
                  </button>
                </div>
              )}
              {pendingImages.length > 0 && (
                <div className="ordisQuickImages">
                  {pendingImages.map(img => (
                    <div key={img.id} className="ordisQuickImgChip">
                      <img src={img.dataUrl} alt={img.name} className="ordisQuickImgThumb" />
                      <button
                        type="button"
                        className="ordisQuickImgSnip"
                        aria-label={L('框选裁剪截图区域', 'Crop image region')}
                        title={L('框选裁剪关键区域', 'Crop region')}
                        onClick={() => setQuickSnipSource(img)}
                      >
                        <Scissors size={10} />
                      </button>
                      <button
                        type="button"
                        className="ordisQuickImgRemove"
                        aria-label={L('移除截图', 'Remove image')}
                        onClick={() =>
                          setPendingImages(prev => prev.filter(item => item.id !== img.id))
                        }
                      >
                        <X size={10} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <input
                ref={quickAskFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="ordisHiddenFileInput"
                onChange={e => {
                  if (e.target.files && e.target.files.length > 0) {
                    void handleAttachQuickImages(e.target.files);
                    e.target.value = '';
                  }
                }}
              />

              <div className="ordisChatComposer">
                <button
                  type="button"
                  className="ordisQuickAskImgBtn"
                  disabled={aiDisabledNoKey || chatBusy || pendingImages.length >= 2}
                  aria-label={L('附带配卡截图', 'Attach build screenshot')}
                  title={L('上传或 Ctrl+V 粘贴配卡截图', 'Attach or Ctrl+V paste build screenshot')}
                  onClick={() => quickAskFileInputRef.current?.click()}
                >
                  <ImagePlus size={14} />
                </button>
                <button
                  type="button"
                  className="ordisQuickAskImgBtn"
                  disabled={aiDisabledNoKey || chatBusy || capturingQuickScreen || pendingImages.length >= 2}
                  aria-label={
                    envPrefs.visionConsent === 'active_window'
                      ? L('截取当前活动窗口画面', 'Capture active foreground window')
                      : L('截取 Warframe 游戏画面', 'Capture Warframe screen')
                  }
                  title={
                    envPrefs.visionConsent === 'active_window'
                      ? L('一键截取当前活动窗口画面', 'One-click capture active foreground window')
                      : L('一键截取当前 Warframe 窗口画面', 'One-click capture active Warframe window')
                  }
                  onClick={() => void handleCaptureQuickScreen()}
                >
                  {capturingQuickScreen ? <Loader2 size={14} className="ordisSpin" /> : <Camera size={14} />}
                </button>
                <textarea
                  ref={quickAskInputRef}
                  rows={1}
                  className="ordisChatInput"
                  disabled={aiDisabledNoKey}
                  placeholder={
                    aiDisabledBanner
                      ? aiDisabledBanner.placeholder
                      : voiceCaptureState === 'listening'
                        ? L('正在聆听，请说话…（再次点击麦克风结束）', 'Listening… click mic to finish')
                        : voiceCaptureState === 'transcribing'
                          ? L('正在转写语音…', 'Transcribing voice…')
                          : hasChatHistory
                            ? L('继续回复 Ordis…（支持 Ctrl+V 贴图）', 'Reply to Ordis… (Ctrl+V image)')
                            : L('问 Ordis 配卡、行情、日常规划，或 Ctrl+V 贴图…', 'Ask Ordis or Ctrl+V paste screenshot…')
                  }
                  value={quickAskText}
                  onChange={e => {
                    setQuickAskText(e.target.value);
                    if (quickAskDiscardConfirm) setQuickAskDiscardConfirm(false);
                  }}
                  onPaste={e => {
                    const items = e.clipboardData?.items;
                    if (!items) return;
                    const imgFiles: File[] = [];
                    for (let i = 0; i < items.length; i++) {
                      const it = items[i];
                      if (it.kind === 'file' && it.type.startsWith('image/')) {
                        const f = it.getAsFile();
                        if (f) imgFiles.push(f);
                      }
                    }
                    if (imgFiles.length > 0) {
                      e.preventDefault();
                      void handleAttachQuickImages(imgFiles);
                    }
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      handleSubmitQuickAsk();
                    }
                  }}
                />
                {voicePrefs.sttEnabled && (
                  <button
                    type="button"
                    disabled={aiDisabledNoKey}
                    className={
                      'ordisQuickAskMicBtn' +
                      (voiceCaptureState === 'listening'
                        ? ' is-listening'
                        : voiceCaptureState === 'transcribing'
                          ? ' is-transcribing'
                          : '')
                    }
                    aria-label={
                      voiceCaptureState === 'listening'
                        ? L('停止语音输入', 'Stop voice input')
                        : chatBusy || voiceSpeaking
                          ? L('打断当前回复并语音输入', 'Interrupt and start voice input')
                          : L('语音输入', 'Voice input')
                    }
                    title={
                      voiceCaptureState === 'listening'
                        ? L('点击结束录音并转写', 'Stop recording & transcribe')
                        : chatBusy || voiceSpeaking
                          ? L('立即打断播报/生成并开始说话', 'Interrupt current reply and speak')
                          : L('点击开始语音输入', 'Start voice input')
                    }
                    onClick={handleToggleQuickVoice}
                  >
                    {voiceCaptureState === 'listening' ? <MicOff size={14} /> : <Mic size={14} />}
                  </button>
                )}
                {chatBusy ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {quickAskText.trim().length > 0 && (
                      <button
                        type="button"
                        className="ordisChatInlineBtn is-primary"
                        aria-label={L('排队追问', 'Queue follow-up')}
                        title={L('排队追问（当前回复完成后自动发送）', 'Queue follow-up')}
                        onClick={handleSubmitQuickAsk}
                      >
                        <Clock size={11} />
                        <span>{L('排队', 'Queue')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="ordisQuickAskSendBtn is-stop"
                      aria-label={L('停止生成', 'Stop generating')}
                      title={L('停止生成', 'Stop generating')}
                      onClick={() => {
                        quickSteerPromptRef.current = null;
                        stopQuickReply();
                      }}
                    >
                      <Square size={11} fill="currentColor" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="ordisQuickAskSendBtn"
                    disabled={
                      aiDisabledNoKey || (!quickAskText.trim() && pendingImages.length === 0)
                    }
                    aria-label={L('发送给 Ordis', 'Send to Ordis')}
                    title={L('发送 (Enter)', 'Send (Enter)')}
                    onClick={handleSubmitQuickAsk}
                  >
                    <ArrowUp size={15} strokeWidth={2.3} />
                  </button>
                )}
              </div>
            </div>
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
                openQuickAsk();
              }}
            >
              <MessageSquare size={14} />
              <span>{L('桌面对话', 'Chat with Ordis')}</span>
              {quickAskShortcut !== 'off' && (
                <span className="ordisMenuShortcut">
                  {quickAskShortcut === 'double_shift'
                    ? '2×Shift'
                    : quickAskShortcut === 'alt_space'
                      ? 'Alt+Space'
                      : 'Ctrl+Shift+Space'}
                </span>
              )}
            </button>

            <button
              type="button"
              role="menuitem"
              className="ordisMenuItem"
              onClick={() => {
                setMenuPos(null);
                void handleExpandFullOrdis();
              }}
            >
              <ArrowUpRight size={14} />
              <span>{L('打开完整工作台', 'Open Full Workspace')}</span>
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
              onClick={handlePlayCoinToss}
            >
              <Coins size={14} />
              <span>{L('抛接白金互动', 'Toss Platinum')}</span>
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

            <div className="ordisMenuSizeRow" role="group" aria-label={L('悬浮尺寸', 'Companion size')}>
              <span>{L('尺寸', 'Size')}</span>
              <div className="ordisMenuSizeChips">
                {ORDIS_PET_SIZE_PRESETS.map(preset => {
                  const active = petSize === preset;
                  const shortLabel =
                    preset === 76 ? 'S' : preset === 104 ? 'M' : preset === 132 ? 'L' : 'XL';
                  return (
                    <button
                      key={preset}
                      type="button"
                      className={'ordisMenuSizeChip' + (active ? ' is-active' : '')}
                      onClick={() => handleSelectPetSize(preset)}
                    >
                      {shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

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
      <OrdisRegionSnipModal
        open={quickSnipSource !== null}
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
    </>,
    document.body,
  );
}
