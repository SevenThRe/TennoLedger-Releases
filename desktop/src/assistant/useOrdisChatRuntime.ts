/**
 * Unified single-brain Ordis turn runtime shared by AssistantDrawer (Main Workspace)
 * and OrdisCompanion (Floating Companion Quick Ask).
 * Ensures identical static context, ambient balances, cross-session memory recall,
 * zero-token local habit profiling, automatic post-turn memory consolidation,
 * stateful emotion injection, model context-window budgeting, and turn emotion progression.
 */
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
  getOrdisAutoLearnEnabled,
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
import {
  defaultOrdisEmotionState,
  formatEmotionBlockForPrompt,
  inferUserTurnSentiment,
  type OrdisEmotionState,
} from '../ordisEmotionModel.ts';
import type { OrdisMood } from '../ordisModel.ts';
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
  const totalPending = collection.pending
    ? Object.values(collection.pending).reduce(
        (sum, n) => sum + (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0),
        0,
      )
    : rawEntries.length;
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
}): Promise<OrdisSleepReflectionResult | null> {
  const { accountScope, lang, llm } = params;
  const nowMs = params.nowMs ?? Date.now();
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
  const episodes = await listOrdisEpisodes({
    accountScope,
    limit: AUTO_SLEEP_REFLECTION_MIN_EPISODES + 2,
  }).catch(() => [] as OrdisEpisodeEntry[]);
  if (episodes.length < AUTO_SLEEP_REFLECTION_MIN_EPISODES) {
    return null;
  }

  setLastAutoSleepReflectionAt(accountScope, nowMs);
  const habitProfile = buildLocalHabitProfile(
    {
      recentQueries: listOrdisRecentQueries(accountScope),
      workflowActions: listOrdisWorkflowActions(accountScope),
    },
    lang,
  );
  const embeddingConfig =
    llm.config.embeddingMode === 'api_hybrid' ? llm : undefined;

  return runOrdisSleepTimeReflection({
    accountScope,
    lang,
    habitProfile,
    embeddingConfig,
    nowMs,
    llmReflector: async promptInput => {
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
        onRawText: text => {
          rawText = text;
        },
      }).catch(() => []);
      return rawText;
    },
  }).catch(() => null);
}

export function consolidateCompletedOrdisTurn(params: {
  accountScope?: string | null;
  userText: string;
  assistantText: string;
  lang: WikiLanguage;
  aborted?: boolean;
  llmConsolidation?: {
    config: AssistantConfig;
    profileId?: string;
    hasSavedKey: boolean;
    inlineApiKey?: string;
  };
}): void {
  if (params.aborted) return;
  if (!getOrdisAutoLearnEnabled(params.accountScope)) return;
  recordOrdisRecentQuery(params.accountScope, params.userText);
  const llm = params.llmConsolidation;
  const shouldRunLlm = shouldRunBackgroundSemanticConsolidation(llm, params.userText);
  const episodicEnabled = llm?.config.episodicMemoryEnabled !== false;
  const embeddingConfig =
    llm && llm.config.embeddingMode === 'api_hybrid' ? llm : undefined;

  void (async () => {
    // 1. Always run deterministic regex consolidation immediately (zero-latency fallback).
    await runPostTurnMemoryConsolidation({
      accountScope: params.accountScope,
      userText: params.userText,
      assistantText: params.assistantText,
      lang: params.lang,
      embeddingConfig,
    }).catch(() => {});

    // 2. Record significant user turns into episodic log when enabled (secrets filtered).
    const cleanUser = normalizeMemoryContent(params.userText);
    const cleanAssistant = normalizeMemoryContent(params.assistantText);
    if (
      episodicEnabled &&
      cleanUser.length >= 14 &&
      !containsSensitiveSecret(cleanUser) &&
      !containsSensitiveSecret(cleanAssistant)
    ) {
      const title = cleanUser.slice(0, 72);
      const summary = cleanAssistant
        ? `${cleanUser.slice(0, 120)} -> ${cleanAssistant.slice(0, 140)}`
        : cleanUser.slice(0, 220);
      await recordOrdisEpisode({
        accountScope: params.accountScope,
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

    // 3. Opt-out LLM semantic consolidation when key is available & semanticMemoryEnabled !== false.
    if (shouldRunLlm && llm) {
      const existing = await listOrdisMemories({
        accountScope: params.accountScope,
        limit: 60,
        includeExpired: false,
      }).catch(() => [] as OrdisMemoryEntry[]);
      const llmOps = await runBackgroundMemoryConsolidationLlm({
        config: llm.config,
        profileId: llm.profileId,
        hasSavedKey: llm.hasSavedKey,
        inlineApiKey: llm.inlineApiKey,
        existingEntries: existing,
        userText: params.userText,
        assistantText: params.assistantText,
        lang: params.lang,
      }).catch(() => []);
      if (Array.isArray(llmOps) && llmOps.length > 0) {
        await runPostTurnMemoryConsolidation({
          accountScope: params.accountScope,
          userText: '',
          assistantText: '',
          lang: params.lang,
          extraOps: llmOps,
          embeddingConfig,
        }).catch(() => {});
      }
    }

    if (llm) {
      await maybeRunAutomaticSleepReflection({
        accountScope: params.accountScope,
        lang: params.lang,
        llm,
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

  const [staticLoaded, promptMind] = await Promise.all([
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
      embeddingConfig:
        params.config.embeddingMode === 'api_hybrid'
          ? {
              config: params.config,
              profileId: params.profileId,
              hasSavedKey: params.hasSavedKey,
              inlineApiKey: params.inlineApiKey,
            }
          : undefined,
    }),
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

  const images = params.attachedImages ?? [];
  const turnMessages: AssistantChatMessage[] =
    images.length > 0 && assembled.messages.length > 0
      ? assembled.messages.map((m, idx) =>
          idx === assembled.messages.length - 1 ? { ...m, images } : m,
        )
      : assembled.messages;

  const response = await runAssistantTurnStream({
    config: params.config,
    profileId: params.profileId,
    accountScope: params.accountScope ?? undefined,
    hasSavedKey: params.hasSavedKey,
    inlineApiKey: params.inlineApiKey,
    lang: params.lang,
    persona: params.persona,
    surface: params.surface,
    glitchIntensity: promptMind.glitchIntensity,
    ambient: params.ambient,
    memoryBlock: promptMind.memoryBlock || undefined,
    emotionBlock: promptMind.emotionBlock || undefined,
    contextLength: params.contextLength,
    messages: turnMessages,
    ctx,
    hooks: effectiveHooks,
    abortSignal: params.abortSignal,
    onTextDelta: params.onTextDelta,
    onRawTextDelta: params.onRawTextDelta,
    onReasoningDelta: params.onReasoningDelta,
    onToolActivity: params.onToolActivity,
    onCardsUpdate: params.onCardsUpdate,
  });

  if (!params.abortSignal?.aborted && response.toolRuns?.length > 0) {
    const derivedWorkflows = deriveWorkflowActionsFromToolRuns(response.toolRuns);
    if (derivedWorkflows.length > 0) {
      recordOrdisWorkflowActions(params.accountScope, derivedWorkflows);
    }
  }

  // Non-blocking post-turn automatic memory consolidation (strictly scoped & skipped if aborted)
  consolidateCompletedOrdisTurn({
    accountScope: params.accountScope,
    userText: params.newUserPrompt,
    assistantText: response.text ?? '',
    lang: params.lang,
    aborted: Boolean(params.abortSignal?.aborted),
    llmConsolidation: {
      config: params.config,
      profileId: params.profileId,
      hasSavedKey: params.hasSavedKey,
      inlineApiKey: params.inlineApiKey,
    },
  });

  const sentimentHint = inferUserTurnSentiment(params.newUserPrompt);
  const nextEmotion = await recordOrdisEmotionEvent(params.accountScope, {
    type: 'chat_turn',
    sentimentHint,
  }).catch(() => promptMind.emotionState);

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
