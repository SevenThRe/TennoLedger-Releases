/**
 * Unified single-brain Ordis turn runtime shared by AssistantDrawer (Main Workspace)
 * and OrdisCompanion (Floating Companion Quick Ask).
 * Ensures identical static context, ambient balances, cross-session memory recall,
 * zero-token local habit profiling, automatic post-turn memory consolidation,
 * stateful emotion injection, model context-window budgeting, and turn emotion progression.
 */
import { emit } from '@tauri-apps/api/event';
import { native } from '../api.ts';
import {
  isOrdisAiReady,
  type AssistantConfig,
  type AssistantPresetId,
  type AssistantResultCard,
} from '../assistantConfigModel.ts';
import type {
  AssistantContext,
  AssistantNavigateTarget,
  AssistantToolHooks,
} from '../assistantModel.ts';
import type {
  AssistantChatMessage,
  AssistantImageAttachment,
  AssistantToolActivity,
  AssistantTurnResult,
} from '../assistantClient.ts';
import {
  runAssistantTurnStream,
  runBackgroundMemoryConsolidationLlm,
} from '../assistantClient.ts';
import { runLocalDirectOrdisTurn } from './localDirectModel.ts';
import {
  buildLiveAssistantContext,
  createTauriAssistantHooks,
  loadAssistantStaticData,
  type AssistantStaticData,
  type LiveCollectionWithUpgrades,
} from '../assistantRuntime.ts';
import {
  buildDeterministicRollingSummary,
  buildModelMessagesForTurn,
  type SessionModelInputMessage,
} from './contextWindowModel.ts';
import { resolveModelElasticProfile } from './agentNative/modelElasticProfileModel.ts';
import {
  buildLocalHabitProfile,
  deriveWorkflowActionsFromToolRuns,
  type HabitLoadoutSample,
  type HabitWorkflowActionSample,
  type LocalHabitProfile,
} from './habitProfilerModel.ts';
import { listSavedLoadouts } from './loadoutRuntime.ts';
import {
  containsSensitiveSecret,
  formatEpisodeTimelineBlock,
  formatMemoryPromptBlock,
  normalizeMemoryContent,
  type OrdisEpisodeEntry,
  type OrdisMemoryEntry,
} from './memoryModel.ts';
import type { OrbiterShipLogBrief } from './memoryReflectionModel.ts';
import {
  getLastAutoSleepReflectionAt,
  getLastShipLog,
  getMemoryScopeEpoch,
  getOrdisAutoLearnEnabled,
  isMemoryWriteStale,
  listOrdisEpisodes,
  listOrdisMemories,
  listOrdisRecentQueries,
  listOrdisWorkflowActions,
  loadOrdisEmotionState,
  recordOrdisEmotionEvent,
  recordOrdisEpisode,
  recordOrdisRecentQuery,
  recordOrdisWorkflowActions,
  runOrdisSleepTimeReflection,
  runPostTurnMemoryConsolidation,
  searchOrdisEpisodes,
  searchOrdisMemoriesHybrid,
  setLastAutoSleepReflectionAt,
  type MemoryWriteGuardOptions,
  type OrdisEmbeddingRuntimeConfig,
  type OrdisSleepReflectionResult,
} from './memoryRuntime.ts';
import type {
  AssistantAmbientBalances,
  AssistantAmbientContext,
  AssistantPersona,
  AssistantSurface,
  OrdisAmbientEvent,
  OrdisGlitchIntensity,
} from './promptModel.ts';
import { prepareOrdisStyleContext } from './styleRuntime.ts';
import {
  defaultOrdisEmotionState,
  formatEmotionBlockForPrompt,
  inferUserTurnSentiment,
  type OrdisEmotionState,
} from '../ordisEmotionModel.ts';
import {
  NATIVE_ORDIS_DIRECTOR_EVENT,
  ORDIS_DIRECTOR_EVENT,
} from '../ordisDirectorModel.ts';
import type { OrdisMood } from '../ordisModel.ts';
import type { OrdisVoicePrefs } from '../ordisVoiceModel.ts';
import {
  createOrdisSpeechStreamer,
  speakFastReflexAck,
  type OrdisSpeechStreamer,
} from '../ordisVoiceRuntime.ts';
import type { TodoItem } from '../todoModel.ts';
import type { Ledger } from '../api.ts';
import type { WorldStatus } from '../worldModel.ts';
import type { WikiLanguage } from '../wiki.ts';

const AYA_ITEM_ID = '/Lotus/Types/Items/MiscItems/SchismKey';
const DEFAULT_MEMORY_PROMPT_BUDGET = 820;
const DEFAULT_HABIT_PROMPT_BUDGET = 300;
const DEFAULT_EPISODE_PROMPT_BUDGET = 260;
const COMBINED_MEMORY_PROMPT_CAP = 1520;
const AUTO_SLEEP_REFLECTION_INTERVAL_MS = 6 * 3_600_000;
const AUTO_SLEEP_REFLECTION_MIN_EPISODES = 4;
const inFlightSleepReflectionScopes = new Set<string>();

export type OrdisTurnStreamSnapshot = {
  text: string;
  reasoning: string;
  tools: AssistantToolActivity[];
  cards: AssistantResultCard[];
};

export function applyDraftCardPatches(
  cards: readonly AssistantResultCard[],
  patches: ReadonlyMap<string, Partial<AssistantResultCard>>,
): AssistantResultCard[] {
  if (patches.size === 0) return [...cards];
  return cards.map(card => {
    const patch = patches.get(card.id);
    return patch ? ({ ...card, ...patch } as AssistantResultCard) : card;
  });
}

export function recordTurnToolActivity(
  turnToolLog: AssistantToolActivity[],
  activity: AssistantToolActivity,
): AssistantToolActivity[] {
  if (activity.status === 'running') {
    turnToolLog.push({ ...activity });
    return turnToolLog;
  }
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
  return turnToolLog;
}

export function emitAudioSegmentDirectorCue(seg: {
  index: number;
  glitch?: boolean;
  mood?: OrdisMood;
}): void {
  const cue = seg.glitch
    ? {
        id: `audio-glitch-${Date.now()}-${seg.index}`,
        source: 'glitch_span' as const,
        steps: [{ mood: 'glitch' as const, action: 'idle_glitch' as const, durationMs: 1100 }],
      }
    : seg.mood && seg.mood !== 'idle' && seg.mood !== 'docked'
      ? {
          id: `audio-mood-${Date.now()}-${seg.index}`,
          source: 'inline_tag' as const,
          steps: [{ mood: seg.mood, durationMs: 1400 }],
        }
      : null;
  if (!cue) return;
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent(ORDIS_DIRECTOR_EVENT, { detail: cue }));
    }
  } catch {
    // ignore non-browser env
  }
  if (native) {
    void emit(NATIVE_ORDIS_DIRECTOR_EVENT, cue).catch(() => {});
  }
}

export function createOrdisTurnStreamOrchestrator(options: {
  lang: 'en' | 'zh';
  abortSignal: AbortSignal;
  isCurrent: () => boolean;
  getVoicePrefs: () => OrdisVoicePrefs;
  getDraftCardPatches: () => ReadonlyMap<string, Partial<AssistantResultCard>>;
  voiceInitiated?: boolean;
  flushIntervalMs?: number;
  fastReflexDelayMs?: number;
  transformStreamingCards?: (cards: readonly AssistantResultCard[]) => AssistantResultCard[];
  onFlush: (snapshot: OrdisTurnStreamSnapshot) => void;
  onToolActivityChange?: (
    activity: AssistantToolActivity,
    tools: AssistantToolActivity[],
  ) => void;
  onToolsReset?: () => void;
  onCardsChanged?: (cards: AssistantResultCard[], bufferedText: string) => void;
  onSpeechStart?: (streamer: OrdisSpeechStreamer) => void;
  onSpeechClear?: () => void;
}) {
  const flushIntervalMs = options.flushIntervalMs ?? 50;
  const fastReflexDelayMs = options.fastReflexDelayMs ?? 950;
  let bufferedText = '';
  let bufferedReasoning = '';
  const turnToolLog: AssistantToolActivity[] = [];
  let liveCards: AssistantResultCard[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let fastReflexTimer: ReturnType<typeof setTimeout> | null = null;
  let fastReflexFired = false;
  let receivedFirstText = false;
  const speechState: { streamer: OrdisSpeechStreamer | null; started: boolean } = {
    streamer: null,
    started: false,
  };

  const clearFlushTimer = () => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  const clearFastReflexTimer = () => {
    if (fastReflexTimer !== null) {
      clearTimeout(fastReflexTimer);
      fastReflexTimer = null;
    }
  };

  const getPatchedCards = (cards: readonly AssistantResultCard[] = liveCards) =>
    applyDraftCardPatches(cards, options.getDraftCardPatches());

  const getSnapshot = (): OrdisTurnStreamSnapshot => ({
    text: bufferedText,
    reasoning: bufferedReasoning,
    tools: [...turnToolLog],
    cards: getPatchedCards(),
  });

  const flushNow = () => {
    clearFlushTimer();
    if (options.abortSignal.aborted || !options.isCurrent()) return;
    options.onFlush(getSnapshot());
  };

  const scheduleFlush = () => {
    if (flushTimer !== null || options.abortSignal.aborted) return;
    flushTimer = setTimeout(flushNow, flushIntervalMs);
  };

  const cancelSpeech = () => {
    clearFastReflexTimer();
    if (speechState.streamer) {
      speechState.streamer.cancel();
      speechState.streamer = null;
    }
    options.onSpeechClear?.();
  };

  const onAbort = () => {
    clearFlushTimer();
    cancelSpeech();
  };
  options.abortSignal.addEventListener('abort', onAbort, { once: true });

  const callbacks = {
    onTextDelta: (_delta: string, fullText: string) => {
      if (options.abortSignal.aborted || !options.isCurrent()) return;
      receivedFirstText = true;
      clearFastReflexTimer();
      bufferedText = fullText;
      scheduleFlush();
    },
    onRawTextDelta: (rawDelta: string, _rawFullText: string, detectedMood: OrdisMood) => {
      receivedFirstText = true;
      clearFastReflexTimer();
      if (!rawDelta || options.abortSignal.aborted || !options.isCurrent()) return;
      const vpLive = options.getVoicePrefs();
      if (!vpLive.ttsEnabled || !vpLive.ttsAutoReadReplies) return;
      if (!speechState.streamer) {
        speechState.streamer = createOrdisSpeechStreamer({
          prefs: vpLive,
          lang: options.lang,
          mood: detectedMood,
          onSegmentPlayStart: emitAudioSegmentDirectorCue,
        });
        speechState.started = true;
        options.onSpeechStart?.(speechState.streamer);
      } else {
        speechState.streamer.setMood?.(detectedMood);
      }
      speechState.streamer.push(rawDelta);
    },
    onReasoningDelta: (_delta: string, fullReasoning: string) => {
      if (options.abortSignal.aborted || !options.isCurrent()) return;
      bufferedReasoning = fullReasoning;
      scheduleFlush();
    },
    onToolActivity: (activity: AssistantToolActivity) => {
      if (options.abortSignal.aborted || !options.isCurrent()) return;
      recordTurnToolActivity(turnToolLog, activity);
      if (
        activity.status === 'running' &&
        options.voiceInitiated &&
        !receivedFirstText &&
        !fastReflexFired &&
        fastReflexTimer === null &&
        options.getVoicePrefs().ttsEnabled &&
        options.getVoicePrefs().fastReflexEnabled !== false
      ) {
        fastReflexTimer = setTimeout(() => {
          fastReflexTimer = null;
          if (
            !receivedFirstText &&
            !fastReflexFired &&
            !options.abortSignal.aborted &&
            options.isCurrent()
          ) {
            fastReflexFired = true;
            void speakFastReflexAck(options.getVoicePrefs(), options.lang);
          }
        }, fastReflexDelayMs);
      }
      if (options.onToolActivityChange) {
        options.onToolActivityChange(activity, [...turnToolLog]);
      } else {
        flushNow();
      }
    },
    onToolsReset: () => {
      if (options.abortSignal.aborted || !options.isCurrent()) return;
      turnToolLog.length = 0;
      if (options.onToolsReset) {
        options.onToolsReset();
      } else {
        flushNow();
      }
    },
    onCardsUpdate: (nextCards: AssistantResultCard[]) => {
      if (options.abortSignal.aborted || !options.isCurrent()) return;
      liveCards = options.transformStreamingCards
        ? options.transformStreamingCards(nextCards)
        : [...nextCards];
      if (options.onCardsChanged) {
        options.onCardsChanged(getPatchedCards(), bufferedText);
      } else {
        flushNow();
      }
    },
  };

  return {
    callbacks,
    getSnapshot,
    applyFinalCardPatches: (cards: readonly AssistantResultCard[]) =>
      applyDraftCardPatches(cards, options.getDraftCardPatches()),
    getSpeechState: () => ({
      started: speechState.started,
      streamer: speechState.streamer,
    }),
    takeActiveStreamer: (): { streamer: OrdisSpeechStreamer | null; started: boolean } => {
      const active = speechState.streamer;
      speechState.streamer = null;
      return { streamer: active, started: speechState.started };
    },
    clearTimers: () => {
      clearFlushTimer();
      clearFastReflexTimer();
    },
    cancelSpeech,
    dispose: () => {
      clearFlushTimer();
      clearFastReflexTimer();
      options.abortSignal.removeEventListener('abort', onAbort);
    },
  };
}

export function buildAmbientBalancesFromCollection(
  collection: LiveCollectionWithUpgrades | null | undefined,
  nowMs = Date.now(),
): AssistantAmbientBalances | undefined {
  if (!collection) return undefined;
  const counts = collection.counts ?? {};
  const aya = typeof counts[AYA_ITEM_ID] === 'number' ? counts[AYA_ITEM_ID] : null;
  const rawEntries = Array.isArray(collection.pendingEntries)
    ? collection.pendingEntries
    : Array.isArray((collection as { pendingRecipeEntries?: readonly { completionAt?: string | null }[] }).pendingRecipeEntries)
      ? (collection as { pendingRecipeEntries: readonly { completionAt?: string | null }[] }).pendingRecipeEntries
      : [];
  const claimableCrafts = rawEntries.filter(
    e => e.completionAt && Date.parse(e.completionAt) <= nowMs,
  ).length;
  const pendingMap =
    collection.pending && Object.keys(collection.pending).length > 0
      ? collection.pending
      : ((collection as { pendingRecipes?: Record<string, number> }).pendingRecipes ??
        collection.pending);
  const mapPendingTotal =
    pendingMap && Object.keys(pendingMap).length > 0
      ? Object.values(pendingMap).reduce(
          (sum, n) => sum + (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0),
          0,
        )
      : 0;
  const totalPending = Math.max(mapPendingTotal, rawEntries.length);
  return {
    platinum: collection.playerProfile?.platinum ?? null,
    credits: collection.credits ?? null,
    endo: collection.playerProfile?.endo ?? null,
    ducats: collection.playerProfile?.ducats ?? null,
    aya,
    masteryRank: collection.masteryRank ?? null,
    claimableCrafts,
    activeCrafts: Math.max(0, totalPending - claimableCrafts),
  };
}

export function buildUnifiedAmbientContext(params: {
  page: AssistantAmbientContext['page'];
  subView?: string;
  focusedItem?: AssistantAmbientContext['focusedItem'];
  collection: LiveCollectionWithUpgrades | null | undefined;
  worldHighlights?: readonly string[];
  recentReaction?: AssistantAmbientContext['recentReaction'];
  recentEvents?: readonly OrdisAmbientEvent[];
  recentCompanionUtterances?: AssistantAmbientContext['recentCompanionUtterances'];
  uiSelection?: AssistantAmbientContext['uiSelection'];
  desktopEnvironment?: AssistantAmbientContext['desktopEnvironment'];
}): AssistantAmbientContext {
  return {
    page: params.page,
    ...(params.subView ? { subView: params.subView } : {}),
    ...(params.focusedItem ? { focusedItem: params.focusedItem } : {}),
    inventorySync: {
      synced: Boolean(params.collection),
      complete: Boolean(params.collection?.complete),
      capturedAt: params.collection?.capturedAt ?? null,
    },
    ...(buildAmbientBalancesFromCollection(params.collection)
      ? { balances: buildAmbientBalancesFromCollection(params.collection) }
      : {}),
    ...(params.worldHighlights && params.worldHighlights.length > 0
      ? { worldHighlights: params.worldHighlights }
      : {}),
    ...(params.recentReaction ? { recentReaction: params.recentReaction } : {}),
    ...(params.recentEvents && params.recentEvents.length > 0
      ? { recentEvents: params.recentEvents }
      : {}),
    ...(params.recentCompanionUtterances && params.recentCompanionUtterances.length > 0
      ? { recentCompanionUtterances: params.recentCompanionUtterances }
      : {}),
    ...(params.uiSelection ? { uiSelection: params.uiSelection } : {}),
    ...(params.desktopEnvironment ? { desktopEnvironment: params.desktopEnvironment } : {}),
  };
}

export function assembleTurnMessagesWithRollingSummary(params: {
  history: readonly SessionModelInputMessage[];
  newUserPrompt: string;
  rollingSummary: string | null;
  summaryUptoSeq: number;
  contextLength?: number;
  maxHistoryTokens?: number;
}) {
  let rollingSummary = params.rollingSummary;
  let summaryUptoSeq = params.summaryUptoSeq;
  let assembled = buildModelMessagesForTurn({
    history: params.history,
    newUserPrompt: params.newUserPrompt,
    rollingSummary,
    summaryUptoSeq,
    contextLength: params.contextLength,
    maxHistoryTokens: params.maxHistoryTokens,
  });

  // Summarize evicted turns immediately and reassemble so they are present in this turn.
  for (let pass = 0; pass < 2; pass++) {
    if (assembled.droppedCount <= 0 || assembled.droppedMessages.length === 0) break;
    const nextSummary = buildDeterministicRollingSummary({
      droppedMessages: assembled.droppedMessages,
      existingSummary: rollingSummary ?? undefined,
    });
    const nextUptoSeq = assembled.droppedMessages.reduce(
      (max, m) => (typeof m.seq === 'number' ? Math.max(max, m.seq) : max),
      summaryUptoSeq,
    );
    const unchanged = nextSummary === rollingSummary && nextUptoSeq === summaryUptoSeq;
    rollingSummary = nextSummary || rollingSummary;
    summaryUptoSeq = nextUptoSeq;
    if (unchanged) break;
    assembled = buildModelMessagesForTurn({
      history: params.history,
      newUserPrompt: params.newUserPrompt,
      rollingSummary,
      summaryUptoSeq,
      contextLength: params.contextLength,
      maxHistoryTokens: params.maxHistoryTokens,
    });
  }

  return {
    assembled,
    rollingSummary,
    summaryUptoSeq,
  };
}

export function combineMemoryAndHabitPromptBlocks(
  persistentMemoryBlock: string,
  habitPromptBlock: string,
  lang: WikiLanguage,
  maxChars = COMBINED_MEMORY_PROMPT_CAP,
  episodicTimelineBlock = '',
): string {
  const memTrimmed = persistentMemoryBlock.trim();
  const habitTrimmed = habitPromptBlock.trim();
  const epTrimmed = episodicTimelineBlock.trim();
  const memSection = memTrimmed
    ? `${lang === 'en' ? '[Operator Long-Term Memory]' : '[指挥官长期记忆]'}\n${memTrimmed}`
    : '';

  const parts = [memSection, epTrimmed, habitTrimmed].filter(Boolean);
  if (parts.length === 0) return '';

  const combined = parts.join('\n\n');
  if (combined.length <= maxChars) return combined;

  // Preserve habit block first, then episodic timeline, then fill remaining with long-term memory
  if (!habitTrimmed) {
    return combined.slice(0, maxChars).trimEnd();
  }
  const budgetAfterHabit = Math.max(0, maxChars - habitTrimmed.length - 2);
  if (budgetAfterHabit < 48) return habitTrimmed.slice(0, maxChars);

  const prefixParts: string[] = [];
  let rem = budgetAfterHabit;
  if (memSection) {
    const take = Math.min(memSection.length, Math.max(48, epTrimmed ? rem - Math.min(epTrimmed.length + 2, 180) : rem));
    prefixParts.push(memSection.slice(0, take).trimEnd());
    rem = Math.max(0, rem - prefixParts[0].length - 2);
  }
  if (epTrimmed && rem >= 40) {
    prefixParts.push(epTrimmed.slice(0, rem).trimEnd());
  }
  return `${prefixParts.join('\n\n')}\n\n${habitTrimmed}`.slice(0, maxChars);
}

function formatShipLogPromptSection(
  shipLog: OrbiterShipLogBrief | null,
  lang: WikiLanguage,
): string {
  if (!shipLog) return '';
  const en = lang === 'en';
  const header = en ? '[Orbiter Ship Log]' : '[轨道飞行器航海日志]';
  const headline = (en ? shipLog.headlineEn : shipLog.headlineZh).trim();
  const bullets = (en ? shipLog.bulletsEn : shipLog.bulletsZh)
    .map(b => b.trim())
    .filter(b => b.length > 0 && !containsSensitiveSecret(b))
    .slice(0, 3);
  if (!headline && bullets.length === 0) return '';
  return [header, ...(headline ? [`- ${headline}`] : []), ...bullets.map(b => `- ${b}`)].join('\n');
}

export async function prepareOrdisMemoryAndEmotion(options: {
  accountScope?: string | null;
  query: string;
  lang: WikiLanguage;
  ledger?: Ledger | null;
  todos?: readonly TodoItem[];
  favorites?: readonly string[];
  loadouts?: readonly HabitLoadoutSample[];
  recentQueries?: readonly string[];
  workflowActions?: readonly HabitWorkflowActionSample[];
  isFirstSessionTurn?: boolean;
  memoryMaxChars?: number;
  habitMaxChars?: number;
  episodeMaxChars?: number;
  episodicMemoryEnabled?: boolean;
  embeddingConfig?: OrdisEmbeddingRuntimeConfig;
  abortSignal?: AbortSignal;
}): Promise<{
  memoryBlock: string;
  relevantMemories: OrdisMemoryEntry[];
  relevantEpisodes: OrdisEpisodeEntry[];
  totalMemoriesCount: number;
  habitProfile: LocalHabitProfile;
  emotionBlock: string;
  glitchIntensity: OrdisGlitchIntensity;
  emotionState: OrdisEmotionState;
}> {
  const episodicEnabled = options.episodicMemoryEnabled !== false;
  const [hybridHits, allMemories, emotionState, savedLoadouts, episodeHits] = await Promise.all([
    searchOrdisMemoriesHybrid({
      accountScope: options.accountScope,
      query: options.query,
      limit: 8,
      includeExpired: false,
      touchRecalled: true,
      embeddingConfig: options.embeddingConfig,
      abortSignal: options.abortSignal,
    }).catch(() => []),
    listOrdisMemories({ accountScope: options.accountScope, limit: 80, includeExpired: false }).catch(
      () => [],
    ),
    loadOrdisEmotionState(options.accountScope).catch(() => defaultOrdisEmotionState()),
    options.loadouts
      ? Promise.resolve(null)
      : listSavedLoadouts(options.accountScope).catch(() => []),
    episodicEnabled
      ? options.query.trim()
        ? searchOrdisEpisodes({
            accountScope: options.accountScope,
            query: options.query,
            limit: 3,
          }).catch(() => [])
        : listOrdisEpisodes({ accountScope: options.accountScope, limit: 3 })
            .then(eps => eps.map(episode => ({ episode, hybridScore: 0, vectorScore: 0, matchSource: 'fallback' as const })))
            .catch(() => [])
      : Promise.resolve([]),
  ]);

  const relevant = hybridHits.map(h => h.record);
  const relevantEpisodes = episodeHits
    .filter(h => !options.query.trim() || h.matchSource !== 'fallback' || h.hybridScore >= 0.4)
    .slice(0, 3)
    .map(h => h.episode);

  const memoryBudget = options.memoryMaxChars ?? DEFAULT_MEMORY_PROMPT_BUDGET;
  const habitBudget = options.habitMaxChars ?? DEFAULT_HABIT_PROMPT_BUDGET;
  const episodeBudget = options.episodeMaxChars ?? DEFAULT_EPISODE_PROMPT_BUDGET;
  const persistentBlock = formatMemoryPromptBlock(relevant, options.lang, memoryBudget);
  const episodicBlock = episodicEnabled
    ? formatEpisodeTimelineBlock(relevantEpisodes, options.lang, episodeBudget)
    : '';

  const loadoutSamples: readonly HabitLoadoutSample[] =
    options.loadouts ??
    (savedLoadouts ?? []).map(entry => ({
      equipmentId: entry.equipmentId,
      equipmentName: entry.draft.equipmentName,
      title: entry.title,
      notes: entry.draft.notes,
    }));

  const storedQueries = listOrdisRecentQueries(options.accountScope);
  const seenQueryKeys = new Set<string>();
  const mergedQueries: string[] = [];
  for (const rawQuery of [...(options.recentQueries ?? []), ...storedQueries]) {
    const trimmed = typeof rawQuery === 'string' ? rawQuery.trim() : '';
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seenQueryKeys.has(key)) continue;
    seenQueryKeys.add(key);
    mergedQueries.push(trimmed);
    if (mergedQueries.length >= 24) break;
  }

  const workflowSamples =
    options.workflowActions ?? listOrdisWorkflowActions(options.accountScope);

  const habitProfile = buildLocalHabitProfile(
    {
      recentTrades: options.ledger?.data.trades.slice(-60),
      recentExchanges: options.ledger?.data.exchanges?.slice(-60),
      loadouts: loadoutSamples,
      todos: options.todos ?? [],
      favorites: options.favorites,
      recentQueries: mergedQueries,
      workflowActions: workflowSamples,
    },
    options.lang,
    habitBudget,
  );

  const shipLogSection = options.isFirstSessionTurn
    ? formatShipLogPromptSection(getLastShipLog(options.accountScope), options.lang)
    : '';
  const effectivePersistentBlock = [shipLogSection, persistentBlock]
    .filter(Boolean)
    .join('\n');

  const explicitBudgetProvided =
    options.memoryMaxChars !== undefined ||
    options.habitMaxChars !== undefined ||
    options.episodeMaxChars !== undefined;
  const combinedCap = explicitBudgetProvided
    ? Math.min(16_000, memoryBudget + habitBudget + episodeBudget + (shipLogSection ? 220 : 64))
    : Math.min(
        COMBINED_MEMORY_PROMPT_CAP,
        memoryBudget + habitBudget + episodeBudget + (shipLogSection ? 220 : 64),
      );
  const combinedMemoryBlock = combineMemoryAndHabitPromptBlocks(
    effectivePersistentBlock,
    habitProfile.promptBlock,
    options.lang,
    combinedCap,
    episodicBlock,
  );

  return {
    memoryBlock: combinedMemoryBlock,
    relevantMemories: relevant,
    relevantEpisodes,
    totalMemoriesCount: Math.max(allMemories.length, relevant.length),
    habitProfile,
    emotionBlock: formatEmotionBlockForPrompt(emotionState, options.lang),
    glitchIntensity: emotionState.glitchIntensity,
    emotionState,
  };
}

function extractSimpleEpisodeEntities(text: string): string[] {
  const entities = new Set<string>();
  const enMatches = text.match(/\b[A-Z][a-zA-Z0-9-]+(?:\s+Prime|\s+Incarnon|\s+Umbra)?\b/g) ?? [];
  for (const m of enMatches) {
    if (m.length >= 3 && m.length <= 36) entities.add(m.trim());
  }
  const zhKeywords = [
    '遗物', '核桃', '紫卡', '仲裁', '钢铁', '三傻', '执刑官', '源力石', '灵化', '白金', '配卡', '赋能',
  ];
  for (const kw of zhKeywords) {
    if (text.includes(kw)) entities.add(kw);
  }
  return [...entities].slice(0, 8);
}

export function shouldRunBackgroundSemanticConsolidation(
  llm:
    | {
        config: AssistantConfig;
        hasSavedKey: boolean;
        inlineApiKey?: string;
      }
    | undefined,
  userText: string,
): boolean {
  if (!llm) return false;
  if (llm.config.semanticMemoryEnabled === false) return false;
  if (!isOrdisAiReady(llm.config, llm.hasSavedKey, llm.inlineApiKey ?? '')) return false;
  return userText.trim().length >= 8;
}

export async function maybeRunAutomaticSleepReflection(params: {
  accountScope?: string | null;
  lang: WikiLanguage;
  llm?: {
    config: AssistantConfig;
    profileId?: string;
    hasSavedKey: boolean;
    inlineApiKey?: string;
  };
  nowMs?: number;
  abortSignal?: AbortSignal;
  scopeEpoch?: number;
}): Promise<OrdisSleepReflectionResult | null> {
  const { accountScope, lang, llm, abortSignal } = params;
  const nowMs = params.nowMs ?? Date.now();
  if (abortSignal?.aborted) {
    return null;
  }
  if (!llm || !isOrdisAiReady(llm.config, llm.hasSavedKey, llm.inlineApiKey ?? '')) {
    return null;
  }
  if (!getOrdisAutoLearnEnabled(accountScope)) {
    return null;
  }
  const lastAt = getLastAutoSleepReflectionAt(accountScope);
  if (lastAt > 0 && nowMs - lastAt < AUTO_SLEEP_REFLECTION_INTERVAL_MS) {
    return null;
  }
  const scopeKey = (accountScope ?? '').trim() || 'default';
  if (inFlightSleepReflectionScopes.has(scopeKey)) {
    return null;
  }

  inFlightSleepReflectionScopes.add(scopeKey);
  try {
    const episodes = await listOrdisEpisodes({
      accountScope,
      limit: AUTO_SLEEP_REFLECTION_MIN_EPISODES + 2,
    }).catch(() => [] as OrdisEpisodeEntry[]);
    if (abortSignal?.aborted || episodes.length < AUTO_SLEEP_REFLECTION_MIN_EPISODES) {
      return null;
    }

    const habitProfile = buildLocalHabitProfile(
      {
        recentQueries: listOrdisRecentQueries(accountScope),
        workflowActions: listOrdisWorkflowActions(accountScope),
      },
      lang,
    );
    const embeddingConfig =
      llm.config.embeddingMode === 'api_hybrid' ? llm : undefined;

    const guard: MemoryWriteGuardOptions = {
      ...(abortSignal ? { abortSignal } : {}),
      ...(params.scopeEpoch !== undefined ? { scopeEpoch: params.scopeEpoch } : {}),
      ...(accountScope !== undefined ? { expectedAccountScope: accountScope } : {}),
    };

    const result = await runOrdisSleepTimeReflection({
      accountScope,
      lang,
      habitProfile,
      embeddingConfig,
      nowMs,
      ...guard,
      llmReflector: async promptInput => {
        if (abortSignal?.aborted) return '';
        let rawText = '';
        await runBackgroundMemoryConsolidationLlm({
          config: llm.config,
          profileId: llm.profileId,
          hasSavedKey: llm.hasSavedKey,
          inlineApiKey: llm.inlineApiKey,
          existingEntries: [],
          userText: '',
          assistantText: '',
          lang,
          customPrompt: promptInput,
          abortSignal,
          onRawText: text => {
            rawText = text;
          },
        }).catch(() => []);
        return rawText;
      },
    }).catch(() => null);

    if (result && !result.aborted && !abortSignal?.aborted) {
      setLastAutoSleepReflectionAt(accountScope, nowMs);
    }
    return result && !result.aborted ? result : null;
  } finally {
    inFlightSleepReflectionScopes.delete(scopeKey);
  }
}

export function consolidateCompletedOrdisTurn(params: {
  accountScope?: string | null;
  userText: string;
  assistantText: string;
  lang: WikiLanguage;
  aborted?: boolean;
  abortSignal?: AbortSignal;
  scopeEpoch?: number;
  llmConsolidation?: {
    config: AssistantConfig;
    profileId?: string;
    hasSavedKey: boolean;
    inlineApiKey?: string;
  };
}): void {
  if (params.aborted || params.abortSignal?.aborted) return;
  if (!getOrdisAutoLearnEnabled(params.accountScope)) return;
  const effectiveScopeEpoch = params.scopeEpoch ?? getMemoryScopeEpoch();
  if (effectiveScopeEpoch === getMemoryScopeEpoch()) {
    recordOrdisRecentQuery(params.accountScope, params.userText);
  }
  const llm = params.llmConsolidation;
  const shouldRunLlm = shouldRunBackgroundSemanticConsolidation(llm, params.userText);
  const episodicEnabled = llm?.config.episodicMemoryEnabled !== false;
  const embeddingConfig =
    llm && llm.config.embeddingMode === 'api_hybrid' ? llm : undefined;

  const guard: MemoryWriteGuardOptions = {
    ...(params.abortSignal ? { abortSignal: params.abortSignal } : {}),
    scopeEpoch: effectiveScopeEpoch,
    ...(params.accountScope !== undefined ? { expectedAccountScope: params.accountScope } : {}),
  };

  void (async () => {
    if (params.abortSignal?.aborted) return;
    const det = await runPostTurnMemoryConsolidation({
      accountScope: params.accountScope,
      userText: params.userText,
      assistantText: params.assistantText,
      lang: params.lang,
      embeddingConfig,
      ...guard,
    }).catch(() => ({ applied: [], prunedIds: [], aborted: false }));
    if (det.aborted || params.abortSignal?.aborted) return;

    const cleanUser = normalizeMemoryContent(params.userText);
    const cleanAssistant = normalizeMemoryContent(params.assistantText);
    if (
      episodicEnabled &&
      cleanUser.length >= 14 &&
      !containsSensitiveSecret(cleanUser) &&
      !containsSensitiveSecret(cleanAssistant) &&
      !isMemoryWriteStale(params.accountScope, guard)
    ) {
      const title = cleanUser.slice(0, 72);
      const summary = cleanAssistant
        ? `${cleanUser.slice(0, 120)} -> ${cleanAssistant.slice(0, 140)}`
        : cleanUser.slice(0, 220);
      await recordOrdisEpisode({
        accountScope: params.accountScope,
        ...guard,
        episode: {
          kind: 'chat_turn',
          title,
          summary,
          entities: extractSimpleEpisodeEntities(`${cleanUser} ${cleanAssistant}`),
          importance: cleanUser.length >= 40 ? 3 : 2,
          occurredAtMs: Date.now(),
        },
      }).catch(() => false);
    }

    if (params.abortSignal?.aborted) return;
    if (shouldRunLlm && llm) {
      await runPostTurnMemoryConsolidation({
        accountScope: params.accountScope,
        userText: '',
        assistantText: '',
        lang: params.lang,
        embeddingConfig,
        ...guard,
        proposeExtraOps: async existing => {
          if (params.abortSignal?.aborted) return [];
          const llmOps = await runBackgroundMemoryConsolidationLlm({
            config: llm.config,
            profileId: llm.profileId,
            hasSavedKey: llm.hasSavedKey,
            inlineApiKey: llm.inlineApiKey,
            existingEntries: existing.slice(0, 60),
            userText: params.userText,
            assistantText: params.assistantText,
            lang: params.lang,
            abortSignal: params.abortSignal,
          }).catch(() => []);
          return Array.isArray(llmOps) ? llmOps : [];
        },
      }).catch(() => {});
    }

    if (llm && !params.abortSignal?.aborted) {
      await maybeRunAutomaticSleepReflection({
        accountScope: params.accountScope,
        lang: params.lang,
        llm,
        abortSignal: params.abortSignal,
        scopeEpoch: effectiveScopeEpoch,
      }).catch(() => null);
    }
  })();
}

export async function executeUnifiedOrdisTurn(params: {
  config: AssistantConfig;
  profileId?: AssistantPresetId | string;
  accountScope?: string | null;
  hasSavedKey: boolean;
  inlineApiKey?: string;
  lang: WikiLanguage;
  persona?: AssistantPersona;
  surface?: AssistantSurface;
  ambient: AssistantAmbientContext;
  history: readonly SessionModelInputMessage[];
  newUserPrompt: string;
  rollingSummary: string | null;
  summaryUptoSeq: number;
  attachedImages?: readonly AssistantImageAttachment[];
  contextLength?: number;
  existingCtx?: AssistantContext | null;
  staticData?: AssistantStaticData | null;
  collection: LiveCollectionWithUpgrades | null | undefined;
  worldStatus: WorldStatus | null | undefined;
  marketRows?: Parameters<typeof buildLiveAssistantContext>[4];
  todos: readonly TodoItem[];
  favorites?: readonly string[];
  recentQueries?: readonly string[];
  ledger?: Ledger | null;
  hooks?: AssistantToolHooks;
  onNavigate?: (target: AssistantNavigateTarget) => void;
  onSaveTodos?: (next: TodoItem[]) => void;
  onOpenMarketTrade?: AssistantToolHooks['openMarketTrade'];
  abortSignal?: AbortSignal;
  onTextDelta?: (delta: string, fullText: string) => void;
  onRawTextDelta?: (rawDelta: string, rawFullText: string, detectedMood: OrdisMood) => void;
  onReasoningDelta?: (delta: string, fullReasoning: string) => void;
  onToolActivity?: (activity: AssistantToolActivity) => void;
  onToolsReset?: () => void;
  onCardsUpdate?: (cards: AssistantResultCard[]) => void;
}): Promise<{
  response: AssistantTurnResult;
  ctx: AssistantContext;
  staticData: AssistantStaticData | null;
  rollingSummary: string | null;
  summaryUptoSeq: number;
  emotionState: OrdisEmotionState;
  relevantMemories: OrdisMemoryEntry[];
  habitProfile: LocalHabitProfile;
}> {
  const en = params.lang === 'en';
  const turnScopeEpoch = getMemoryScopeEpoch();
  const recentHistoryQueries = [
    ...(params.recentQueries ?? []),
    ...params.history
      .filter(m => m.role === 'user' && typeof m.content === 'string')
      .map(m => m.content)
      .slice(-12),
  ].slice(0, 20);

  const elastic = resolveModelElasticProfile({
    modelId: params.config.model,
    protocol: params.config.protocol,
    contextLength: params.contextLength,
    surface: params.surface,
  });

  const images = params.attachedImages ?? [];
  const aiReady = isOrdisAiReady(params.config, params.hasSavedKey, params.inlineApiKey ?? '');

  const turnSentiment = inferUserTurnSentiment(params.newUserPrompt);
  const [staticLoaded, promptMind, styleMind] = await Promise.all([
    params.staticData
      ? Promise.resolve(params.staticData)
      : loadAssistantStaticData(),
    prepareOrdisMemoryAndEmotion({
      accountScope: params.accountScope,
      query: params.newUserPrompt,
      lang: params.lang,
      ledger: params.ledger,
      todos: params.todos,
      favorites: params.favorites ?? params.collection?.favorites,
      recentQueries: recentHistoryQueries,
      memoryMaxChars: Math.round(elastic.memoryPromptBudgetChars * 0.6),
      habitMaxChars: Math.round(elastic.memoryPromptBudgetChars * 0.22),
      episodeMaxChars: Math.round(elastic.memoryPromptBudgetChars * 0.18),
      isFirstSessionTurn: params.history.length === 0,
      episodicMemoryEnabled: params.config.episodicMemoryEnabled,
      abortSignal: params.abortSignal,
      embeddingConfig:
        aiReady && params.config.embeddingMode === 'api_hybrid'
          ? {
              config: params.config,
              profileId: params.profileId,
              hasSavedKey: params.hasSavedKey,
              inlineApiKey: params.inlineApiKey,
            }
          : undefined,
    }),
    aiReady
      ? prepareOrdisStyleContext({
          accountScope: params.accountScope,
          personaOrProfileId: params.persona,
          lang: params.lang,
          query: params.newUserPrompt,
          sentimentHint: turnSentiment,
          ambient: params.ambient,
          surface: params.surface,
          elasticTier: elastic.tier,
        })
      : Promise.resolve(null),
  ]);

  if (!staticLoaded || !Array.isArray(staticLoaded.catalog)) {
    throw new Error(
      en
        ? 'Failed to load local Warframe catalog index. Please retry.'
        : '未能加载本地星际战甲物品与遗物索引，请点击重试。',
    );
  }

  const ctx =
    params.existingCtx ??
    buildLiveAssistantContext(
      staticLoaded,
      params.collection ?? null,
      params.worldStatus ?? null,
      params.lang,
      params.marketRows ?? null,
      params.todos,
      params.ledger ?? null,
    );

  const baseHooks =
    params.hooks ??
    createTauriAssistantHooks({
      accountScope: params.accountScope ?? undefined,
      onNavigate: params.onNavigate,
      onSaveTodos: params.onSaveTodos,
    });
  const effectiveHooks: AssistantToolHooks = params.onOpenMarketTrade
    ? { ...baseHooks, openMarketTrade: params.onOpenMarketTrade }
    : baseHooks;

  const {
    assembled,
    rollingSummary: nextRollingSummary,
    summaryUptoSeq: nextSummaryUptoSeq,
  } = assembleTurnMessagesWithRollingSummary({
    history: params.history,
    newUserPrompt: params.newUserPrompt,
    rollingSummary: params.rollingSummary,
    summaryUptoSeq: params.summaryUptoSeq,
    contextLength: params.contextLength,
  });

  let response: AssistantTurnResult;
  if (!aiReady) {
    response = await runLocalDirectOrdisTurn({
      prompt: params.newUserPrompt,
      lang: params.lang,
      persona: params.persona,
      hasImages: images.length > 0,
      ctx,
      hooks: effectiveHooks,
      abortSignal: params.abortSignal,
      onTextDelta: params.onTextDelta,
      onRawTextDelta: params.onRawTextDelta,
      onToolActivity: params.onToolActivity,
      onCardsUpdate: params.onCardsUpdate,
    });
  } else {
    const turnMessages: AssistantChatMessage[] =
      images.length > 0 && assembled.messages.length > 0
        ? assembled.messages.map((m, idx) =>
            idx === assembled.messages.length - 1 ? { ...m, images } : m,
          )
        : assembled.messages;

    response = await runAssistantTurnStream({
      config: params.config,
      profileId: params.profileId,
      accountScope: params.accountScope ?? undefined,
      hasSavedKey: params.hasSavedKey,
      inlineApiKey: params.inlineApiKey,
      lang: params.lang,
      persona: params.persona,
      styleProfile: styleMind?.styleProfile,
      surface: params.surface,
      glitchIntensity: promptMind.glitchIntensity,
      ambient: params.ambient,
      memoryBlock: promptMind.memoryBlock || undefined,
      emotionBlock: promptMind.emotionBlock || undefined,
      styleBlock: styleMind?.styleBlock || undefined,
      contextLength: params.contextLength,
      messages: turnMessages,
      ctx,
      hooks: effectiveHooks,
      abortSignal: params.abortSignal,
      onTextDelta: params.onTextDelta,
      onRawTextDelta: params.onRawTextDelta,
      onReasoningDelta: params.onReasoningDelta,
      onToolActivity: params.onToolActivity,
      onToolsReset: params.onToolsReset,
      onCardsUpdate: params.onCardsUpdate,
    });
  }

  if (
    !params.abortSignal?.aborted &&
    response.toolRuns?.length > 0 &&
    getMemoryScopeEpoch() === turnScopeEpoch
  ) {
    const derivedWorkflows = deriveWorkflowActionsFromToolRuns(response.toolRuns);
    if (derivedWorkflows.length > 0) {
      recordOrdisWorkflowActions(params.accountScope, derivedWorkflows);
    }
  }

  consolidateCompletedOrdisTurn({
    accountScope: params.accountScope,
    userText: params.newUserPrompt,
    assistantText: response.text ?? '',
    lang: params.lang,
    aborted: Boolean(params.abortSignal?.aborted),
    abortSignal: params.abortSignal,
    scopeEpoch: turnScopeEpoch,
    llmConsolidation: {
      config: params.config,
      profileId: params.profileId,
      hasSavedKey: params.hasSavedKey,
      inlineApiKey: params.inlineApiKey,
    },
  });

  const sentimentHint = inferUserTurnSentiment(params.newUserPrompt);
  const nextEmotion = await recordOrdisEmotionEvent(
    params.accountScope,
    {
      type: 'chat_turn',
      sentimentHint,
    },
    {
      ...(params.abortSignal ? { abortSignal: params.abortSignal } : {}),
      scopeEpoch: turnScopeEpoch,
      ...(params.accountScope !== undefined ? { expectedAccountScope: params.accountScope } : {}),
    },
  ).catch(() => promptMind.emotionState);

  return {
    response,
    ctx,
    staticData: staticLoaded,
    rollingSummary: nextRollingSummary,
    summaryUptoSeq: nextSummaryUptoSeq,
    emotionState: nextEmotion,
    relevantMemories: promptMind.relevantMemories,
    habitProfile: promptMind.habitProfile,
  };
}
