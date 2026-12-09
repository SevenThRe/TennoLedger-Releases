import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Award,
  Brain,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coins,
  Compass,
  Copy,
  Download,
  Flame,
  ImagePlus,
  ListChecks,
  Loader2,
  Mic,
  MicOff,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Settings2,
  Sparkles,
  Square,
  SquarePen,
  Store,
  ThumbsDown,
  ThumbsUp,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  forwardRef,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useAccounts } from './AccountProvider';
import { MOTION_DURATIONS, MOTION_EASE } from './motionModel';
import { useMotion } from './MotionProvider';
import { isRiveCompanionAppearance } from './companionPetRegistryModel';
import { loadLedger, native, openReferenceUrl, type Ledger } from './api';
import {
  fetchProviderModels,
  type AssistantImageAttachment,
  type AssistantToolActivity,
} from './assistantClient';
import { compressImageFileForAssistant } from './assistant/imageImportRuntime';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  filterStreamingVisibleCards,
  getActiveAssistantProfile,
  getAssistantPreset,
  isLikelyTextOnlyModel,
  isLoopbackBaseUrl,
  isOrdisAiReady,
  parseStoredAssistantConfigStore,
  validateAssistantConfig,
  type AssistantConfigStoreV2,
  type AssistantRemoteModel,
  type AssistantResultCard,
} from './assistantConfigModel';
import {
  ORDIS_LIVE_SELECTION_EVENT,
} from './desktopEnvironmentModel';
import {
  getLiveUiSelection,
  readDesktopEnvironmentPrefs,
  readRecentCompanionUtterances,
  subscribeCompanionUtterances,
} from './useDesktopEnvironmentPrefs';
import type {
  AssistantAppPage,
  AssistantMarketTradeTarget,
  AssistantNavigateTarget,
} from './assistantModel';
import {
  buildLiveAssistantContext,
  createTauriAssistantHooks,
  listEnvAssistantKeyProfiles,
  listSavedAssistantKeyProfiles,
  loadAssistantStaticData,
  migrateLegacyAssistantKey,
  type AssistantStaticData,
  type LiveCollectionWithUpgrades,
} from './assistantRuntime';
import {
  buildModelMessagesForTurn,
  type TurnWorkingMemory,
} from './assistant/contextWindowModel';
import {
  buildCardActionReceipt,
  mergeActionReceiptIntoMemory,
  mergeSettledCardReceiptsIntoMemory,
  type ActionReceipt,
} from './assistant/actionReceiptModel';
import { classifyAssistantError, isAbortError } from './assistant/errorModel';
import { getLocalDirectStarterPrompts } from './assistant/localDirectModel';
import type { AssistantAmbientContext } from './assistant/promptModel';
import {
  commitActiveBranchTail,
  createSessionId,
  deleteAssistantSession,
  deriveSessionTitle,
  listAssistantSessions,
  loadAssistantSession,
  loadSessionBranches,
  pinAssistantSession,
  pruneSessionBranchesFrom,
  renameAssistantSession,
  saveAssistantTurn,
  saveSessionBranches,
  selectBranchAtFork,
  snapshotBranchBeforeFork,
  truncateAssistantSessionFrom,
  updateAssistantMessageCards,
  type AssistantSessionSummary,
  type SessionBranchMap,
  type StoredUiMessage,
} from './assistant/sessionRuntime';
import {
  buildDynamicStarters,
  type DynamicStarterIcon,
} from './assistant/suggestionsModel';
import {
  COHESIVE_TOOL_SCHEMAS,
  ON_DEMAND_TOOL_SCHEMAS,
} from './assistant/toolSchemas';
import ResultCardRenderer from './assistant/ui/ResultCardRenderer';
import SessionHistoryPopover from './assistant/ui/SessionHistoryPopover';
import { ReasoningAccordion, ToolSummaryPill } from './assistant/ui/TraceInspector';
import { useEscapeHandler } from './escapeStack';
import MarkdownMessage from './MarkdownMessage';
import OrdisAvatar, { type OrdisAvatarProps } from './OrdisAvatar';
import { OrdisReactionInlineBanner } from './OrdisReactionFx';
import { useOrdisAppearance } from './useOrdisAppearance';
import {
  useOrdisVoicePrefs,
  useOrdisVoiceSpeaking,
  useOrdisVoiceTelemetry,
} from './useOrdisVoicePrefs';
import type { LocalHabitSignal } from './assistant/habitProfilerModel';
import type { OrdisMemoryEntry } from './assistant/memoryModel';
import {
  listOrdisMemories,
  loadOrdisEmotionState,
  recordOrdisEmotionEvent,
  subscribeOrdisMemoryAndEmotion,
} from './assistant/memoryRuntime';
import {
  buildAmbientBalancesFromCollection,
  createOrdisTurnStreamOrchestrator,
  executeUnifiedOrdisTurn,
  prepareOrdisMemoryAndEmotion,
} from './assistant/useOrdisChatRuntime';
import { searchText } from './searchText';
import {
  defaultOrdisEmotionState,
  mapEmotionMoodToAvatarMood,
  type OrdisEmotionState,
} from './ordisEmotionModel';
import {
  inferStreamingOrdisMood,
  NATIVE_ORDIS_DIRECTOR_EVENT,
  ORDIS_DIRECTOR_EVENT,
  parseOrdisDirectorCue,
  resolveAssistantAvatarPresentation,
  type AssistantActivityPhase,
  type OrdisDirectorMood,
} from './ordisDirectorModel';
import type { OrdisBehavior, OrdisMood } from './ordisModel';
import type { OrdisPropKind } from './ordisRiveModel';
import { playOrdisSound } from './ordisAudio';
import {
  consumeActiveLiveStreamHandoff,
  requestAbortLiveStreamHandoff,
  subscribeLiveStreamHandoff,
  type LiveStreamHandoffSnapshot,
} from './ordisLiveStreamHandoff';
import { OrdisRegionSnipModal } from './OrdisRegionSnipModal';
import type { ParalinguisticCue } from './ordisVoiceModel';
import {
  speakOrdisText,
  startOrdisVoiceCapture,
  stopOrdisSpeech,
  type OrdisVoiceCaptureHandle,
} from './ordisVoiceRuntime';
import type { OrdisVoicePrefs } from './ordisVoiceModel';
import { broadcastOrdisLiveReaction, useOrdisLiveReaction } from './useOrdisReactionPrefs';
import { openTodoHud } from './todoRuntime';
import { useCollectionSnapshot } from './useCollectionSnapshot';
import { useMarketPrices } from './useMarketPrices';
import { useTodos } from './useTodos';
import { useWorld } from './WorldProvider';
import './assistantDrawer.css';

function VoiceReactiveOrdisAvatar(props: OrdisAvatarProps) {
  const telemetry = useOrdisVoiceTelemetry();
  return (
    <OrdisAvatar
      {...props}
      voiceLevel={props.useRive ? undefined : telemetry.speaking ? telemetry.voiceLevel : 0}
      glitchVoice={telemetry.speaking && telemetry.glitchVoice}
    />
  );
}

type StreamingDraft = {
  id: string;
  content: string;
  reasoning: string;
  tools: AssistantToolActivity[];
  cards: AssistantResultCard[];
};

type AutocompleteOption = {
  id: string;
  kind: 'slash' | 'entity';
  label: string;
  hint: string;
  insertText: string;
  immediateAction?: 'new_session' | 'export_markdown';
};

const DRAWER_SLASH_COMMANDS: readonly {
  cmd: string;
  hintZh: string;
  hintEn: string;
  templateZh: string;
  templateEn: string;
  immediateAction?: 'new_session' | 'export_markdown';
}[] = [
  {
    cmd: '/build',
    hintZh: '生成并核验配卡方案',
    hintEn: 'Propose & validate a build loadout',
    templateZh: '帮我推荐一套钢铁之路配卡并核对仓库缺卡：',
    templateEn: 'Recommend a Steel Path build and check my inventory for: ',
  },
  {
    cmd: '/price',
    hintZh: '查询 Warframe.market 实时盘口',
    hintEn: 'Check live Warframe.market orderbook',
    templateZh: '查一下现在 Warframe.market 实时盘口最低卖价：',
    templateEn: 'Check live Warframe.market orderbook for: ',
  },
  {
    cmd: '/aya',
    hintZh: '阿耶换重生核桃收益测算',
    hintEn: 'Prime Resurgence Aya ROI plan',
    templateZh: '仓库里的阿耶现在换哪颗重生核桃收益最高？',
    templateEn: 'Which Prime Resurgence relic gives the highest Platinum per Aya right now?',
  },
  {
    cmd: '/riven',
    hintZh: '紫卡两洗 A/B 评分对比',
    hintEn: 'Compare Riven Roll A vs Roll B',
    templateZh: '帮我对比这张紫卡的两洗属性评分：',
    templateEn: 'Compare these two Riven rolls (Roll A vs Roll B): ',
  },
  {
    cmd: '/daily',
    hintZh: '今日平原/仲裁/裂缝战术简报',
    hintEn: 'Today tactical brief (cycles/arb/fissures)',
    templateZh: '今天优先刷什么？帮我看看平原周期、仲裁和裂缝',
    templateEn: "Give me today's Warframe tactical brief: cycles, Arbitration, and fissures.",
  },
  {
    cmd: '/farm',
    hintZh: '规划收藏蓝图重叠刷图路线',
    hintEn: 'Plan overlapping farm routes',
    templateZh: '帮我规划收藏目标重叠收益最高的刷图路线',
    templateEn: 'Plan the best overlapping farming route for my favorited blueprints.',
  },
  {
    cmd: '/todo',
    hintZh: '查看或新增战术待办',
    hintEn: 'List or add tactical Todos',
    templateZh: '列出我当前的战术待办清单并告诉我现在能打哪些',
    templateEn: 'List my tactical Todos and show which windows are active now.',
  },
  {
    cmd: '/new',
    hintZh: '开启一段新对话',
    hintEn: 'Start a new conversation',
    templateZh: '',
    templateEn: '',
    immediateAction: 'new_session',
  },
  {
    cmd: '/export',
    hintZh: '导出当前对话 Markdown',
    hintEn: 'Export conversation as Markdown',
    templateZh: '',
    templateEn: '',
    immediateAction: 'export_markdown',
  },
];

const STARTER_ICON_MAP: Record<DynamicStarterIcon, typeof Sparkles> = {
  sparkles: Sparkles,
  clock: Clock,
  award: Award,
  flame: Flame,
  list_checks: ListChecks,
  store: Store,
  coins: Coins,
  compass: Compass,
};

function loadConfigStoreFromStorage(): AssistantConfigStoreV2 {
  try {
    return parseStoredAssistantConfigStore(
      localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY),
      localStorage.getItem(ASSISTANT_CONFIG_STORAGE_KEY),
    );
  } catch {
    return parseStoredAssistantConfigStore(null);
  }
}

function nextRandomSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff) + 1;
}

function formatCompactTokens(tokens: number): string {
  const safe = Math.max(0, Math.round(tokens));
  if (safe < 1_000) return `${safe}`;
  if (safe >= 10_000) return `${Math.round(safe / 1_000)}k`;
  return `${(safe / 1_000).toFixed(1)}k`;
}

function stripAttachedImageBadge(text: string): string {
  return text.replace(/\n\[(?:已附带 \d+ 张配卡截图|Attached \d+ image\(s\))\]$/u, '').trim();
}

function buildSessionMarkdownExport(
  title: string,
  msgs: readonly StoredUiMessage[],
  en: boolean,
): string {
  const safeTitle = title.trim() || (en ? 'Ordis Conversation' : 'Ordis 对话记录');
  const exportedAt = new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
  const lines: string[] = [
    `# ${safeTitle}`,
    '',
    `> ${en ? 'Exported from TennoLedger Ordis' : '导出自 TennoLedger Ordis'} · ${exportedAt}`,
    '',
  ];
  for (const msg of msgs) {
    const heading =
      msg.role === 'user'
        ? en ? '## Operator' : '## 指挥官'
        : en ? '## Ordis' : '## Ordis';
    lines.push(heading, '', msg.content.trim(), '');
  }
  return lines.join('\n').trim() + '\n';
}

const MAX_DRAWER_MODEL_CACHE_ENTRIES = 16;
const drawerModelsCache = new Map<string, AssistantRemoteModel[]>();

function drawerModelCacheKey(profileId: string, protocol: string, baseUrl: string): string | null {
  const cleanUrl = baseUrl.trim().replace(/\/+$/, '');
  if (!cleanUrl) return null;
  return `${profileId}::${protocol}::${cleanUrl}`;
}

function setBoundedDrawerModelsCache(key: string, models: AssistantRemoteModel[]) {
  if (drawerModelsCache.has(key)) {
    drawerModelsCache.delete(key);
  } else if (drawerModelsCache.size >= MAX_DRAWER_MODEL_CACHE_ENTRIES) {
    const oldest = drawerModelsCache.keys().next().value;
    if (oldest !== undefined) drawerModelsCache.delete(oldest);
  }
  drawerModelsCache.set(key, models);
}

type DrawerTurnRowProps = {
  msg: StoredUiMessage;
  en: boolean;
  reduced: boolean;
  generating: boolean;
  showDeveloperTrace: boolean;
  accountScope: string;
  isLatestAssistant: boolean;
  isSpeaking: boolean;
  isCopied: boolean;
  feedback?: 'up' | 'down';
  branchGroup?: SessionBranchMap[number];
  onSwitchBranch: (forkSeq: number, targetIndex: number) => void;
  onEditAndResend: (msg: StoredUiMessage) => void;
  onRegenerateLast: () => void;
  onSpeakMessage: (msgId: string, content: string) => void;
  onMessageFeedback: (msgId: string, kind: 'up' | 'down') => void;
  onCopyMarkdown: (msgId: string, content: string) => void;
  onOpenWiki: (url: string) => void;
  onLinkBlocked: (url: string) => void;
  onOpenSettings: () => void;
  onStartNewSession: () => void;
  onCopyErrorDetail: (detail: string) => void;
  onCloseDrawer: () => void;
  onOpenExternal: (url: string) => void;
  onOpenTrade: (target: AssistantMarketTradeTarget) => void;
  onQuickNavigate: (target: AssistantNavigateTarget) => void;
  onFocusTodo: () => void;
  onOpenHud: () => void;
  onAddFavorites: (itemIds: string[]) => Promise<void> | void;
  onSubmitOrQueuePrompt: (prompt: string) => void;
  onUpdateMessageCard: (
    messageId: string,
    cardId: string,
    patch: Partial<AssistantResultCard>,
  ) => void;
  onSendPrompt: (prompt: string) => void;
};

const DrawerTurnRow = memo(function DrawerTurnRow({
  msg,
  en,
  reduced,
  generating,
  showDeveloperTrace,
  accountScope,
  isLatestAssistant,
  isSpeaking,
  isCopied,
  feedback,
  branchGroup,
  onSwitchBranch,
  onEditAndResend,
  onRegenerateLast,
  onSpeakMessage,
  onMessageFeedback,
  onCopyMarkdown,
  onOpenWiki,
  onLinkBlocked,
  onOpenSettings,
  onStartNewSession,
  onCopyErrorDetail,
  onCloseDrawer,
  onOpenExternal,
  onOpenTrade,
  onQuickNavigate,
  onFocusTodo,
  onOpenHud,
  onAddFavorites,
  onSubmitOrQueuePrompt,
  onUpdateMessageCard,
  onSendPrompt,
}: DrawerTurnRowProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const handleCardStateChange = useCallback(
    (cardId: string, patch: Partial<AssistantResultCard>) => {
      onUpdateMessageCard(msg.id, cardId, patch);
    },
    [onUpdateMessageCard, msg.id],
  );

  if (msg.role === 'user') {
    const hasMultipleBranches = Boolean(branchGroup && branchGroup.branches.length > 1);
    const showTurnMeta = !generating && (hasMultipleBranches || Boolean(onEditAndResend));
    return (
      <div className="cmdUserTurn">
        <div className="cmdUserPromptCard">
          <span>{msg.content}</span>
        </div>
        {showTurnMeta && (
          <div className={'cmdUserTurnMeta' + (hasMultipleBranches ? ' has-branches' : '')}>
            {hasMultipleBranches && branchGroup && (
              <span className="ordisBranchNav cmdTabular" aria-label={L('分支切换', 'Branch switcher')}>
                <button
                  type="button"
                  className="ordisBranchBtn"
                  disabled={branchGroup.activeIndex <= 0}
                  aria-label={L('上一个分支', 'Previous branch')}
                  onClick={() => onSwitchBranch(msg.seq, branchGroup.activeIndex - 1)}
                >
                  <ChevronLeft size={12} />
                </button>
                <span className="ordisBranchLabel">
                  {branchGroup.activeIndex + 1}/{branchGroup.branches.length}
                </span>
                <button
                  type="button"
                  className="ordisBranchBtn"
                  disabled={branchGroup.activeIndex >= branchGroup.branches.length - 1}
                  aria-label={L('下一个分支', 'Next branch')}
                  onClick={() => onSwitchBranch(msg.seq, branchGroup.activeIndex + 1)}
                >
                  <ChevronRight size={12} />
                </button>
              </span>
            )}
            <button
              type="button"
              className="cmdUserEditBtn"
              title={L('编辑并重发（保留原分支）', 'Edit & resend (preserves branch)')}
              aria-label={L('编辑并重发', 'Edit & resend')}
              onClick={() => onEditAndResend(msg)}
            >
              <Pencil size={11} />
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <article className={'cmdAssistantTurn' + (msg.error ? ' is-error' : '')}>
      <div className="cmdTurnMetaRow">
        <ToolSummaryPill
          tools={msg.tools}
          elapsedMs={msg.elapsedMs}
          telemetry={msg.telemetry}
          showDeveloperTrace={showDeveloperTrace}
          en={en}
        />
        <div className="cmdTurnMetaActions">
          {msg.stopped && (
            <span className="cmdPillMicro is-muted">
              {L('已中止', 'Stopped')}
            </span>
          )}
          {isLatestAssistant && !generating && (
            <button
              type="button"
              className="cmdCopyTurnBtn"
              title={L('重新生成', 'Regenerate')}
              onClick={onRegenerateLast}
            >
              <RotateCcw size={11} />
              <span>{L('重试', 'Retry')}</span>
            </button>
          )}
          {!msg.error && msg.content.trim() && (
            <button
              type="button"
              className="cmdCopyTurnBtn"
              title={isSpeaking ? L('停止朗读', 'Stop speaking') : L('朗读回复', 'Speak reply')}
              aria-label={isSpeaking ? L('停止朗读', 'Stop speaking') : L('朗读回复', 'Speak reply')}
              onClick={() => onSpeakMessage(msg.id, msg.content)}
            >
              {isSpeaking ? <VolumeX size={12} /> : <Volume2 size={12} />}
              <span>{isSpeaking ? L('停止', 'Stop') : L('朗读', 'Speak')}</span>
            </button>
          )}
          {!msg.error && msg.content.trim() && (
            <>
              <button
                type="button"
                className={'cmdCopyTurnBtn' + (feedback === 'up' ? ' is-active' : '')}
                disabled={Boolean(feedback)}
                aria-pressed={feedback === 'up'}
                title={L('赞（让 Ordis 更有干劲）', 'Helpful (boost Ordis mood)')}
                aria-label={L('赞', 'Thumbs up')}
                onClick={() => onMessageFeedback(msg.id, 'up')}
              >
                <ThumbsUp size={12} className={feedback === 'up' ? 'cmdMintIcon' : undefined} />
              </button>
              <button
                type="button"
                className={'cmdCopyTurnBtn' + (feedback === 'down' ? ' is-active' : '')}
                disabled={Boolean(feedback)}
                aria-pressed={feedback === 'down'}
                title={L('踩（提醒 Ordis 调整）', 'Not helpful (Ordis will adjust)')}
                aria-label={L('踩', 'Thumbs down')}
                onClick={() => onMessageFeedback(msg.id, 'down')}
              >
                <ThumbsDown size={12} className={feedback === 'down' ? 'cmdCrimsonIcon' : undefined} />
              </button>
            </>
          )}
          {!msg.error && msg.content.trim() && (
            <button
              type="button"
              className="cmdCopyTurnBtn"
              title={L('复制 Markdown', 'Copy Markdown')}
              aria-label={L('复制回复', 'Copy reply')}
              onClick={() => onCopyMarkdown(msg.id, msg.content)}
            >
              {isCopied ? <Check size={12} className="cmdMintIcon" /> : <Copy size={12} />}
              <span>{isCopied ? L('已复制', 'Copied') : L('复制', 'Copy')}</span>
            </button>
          )}
        </div>
      </div>

      {msg.reasoning && <ReasoningAccordion reasoning={msg.reasoning} en={en} />}

      {msg.error ? (
        <>
          {msg.errorInfo &&
            msg.content.trim().length > 0 &&
            msg.content.trim() !== msg.errorInfo.detailEn &&
            msg.content.trim() !== msg.errorInfo.detailZh && (
              <MarkdownMessage
                content={msg.content}
                onOpenWiki={onOpenWiki}
                onLinkBlocked={onLinkBlocked}
              />
            )}
          <div className="cmdErrorCard" role="alert">
            <div className="cmdErrorCardHead">
              <AlertCircle size={14} className="cmdCrimsonIcon" />
              <strong>
                {msg.errorInfo
                  ? en
                    ? msg.errorInfo.titleEn
                    : msg.errorInfo.titleZh
                  : L('AI 请求失败', 'AI request failed')}
              </strong>
            </div>
            <p className="cmdErrorCardDesc">
              {msg.errorInfo
                ? en
                  ? msg.errorInfo.detailEn
                  : msg.errorInfo.detailZh
                : msg.content}
            </p>
            {msg.errorInfo?.rawMessage &&
              msg.errorInfo.rawMessage !==
                (en ? msg.errorInfo.detailEn : msg.errorInfo.detailZh) && (
                <div className="cmdErrorCardRaw">
                  {msg.errorInfo.statusCode ? `HTTP ${msg.errorInfo.statusCode} · ` : ''}
                  {msg.errorInfo.rawMessage.slice(0, 320)}
                </div>
              )}
            <div className="cmdErrorCardActions">
              {msg.errorInfo?.action === 'open_settings' && (
                <button
                  type="button"
                  className="cmdGhostCardBtn is-cyan"
                  onClick={onOpenSettings}
                >
                  <Settings2 size={12} />
                  <span>{L('前往设置 → Ordis', 'Open Settings → Ordis')}</span>
                </button>
              )}
              {msg.errorInfo?.action === 'new_session' && (
                <button
                  type="button"
                  className="cmdGhostCardBtn is-gold"
                  onClick={onStartNewSession}
                >
                  <SquarePen size={12} />
                  <span>{L('开启新对话', 'New Conversation')}</span>
                </button>
              )}
              {isLatestAssistant && !generating && (
                <button
                  type="button"
                  className="cmdGhostCardBtn"
                  onClick={onRegenerateLast}
                >
                  <RotateCcw size={12} />
                  <span>{L('立即重试', 'Retry Now')}</span>
                </button>
              )}
              {msg.errorInfo?.rawMessage && (
                <button
                  type="button"
                  className="cmdGhostCardBtn"
                  onClick={() => {
                    const rawDetail = `${msg.errorInfo?.statusCode ? `HTTP ${msg.errorInfo.statusCode} · ` : ''}${msg.errorInfo?.rawMessage ?? ''}`;
                    onCopyErrorDetail(rawDetail);
                  }}
                >
                  <Copy size={12} />
                  <span>{L('复制详情', 'Copy error')}</span>
                </button>
              )}
            </div>
          </div>
        </>
      ) : (
        <MarkdownMessage
          content={msg.content}
          onOpenWiki={onOpenWiki}
          onLinkBlocked={onLinkBlocked}
        />
      )}

      {msg.cards && msg.cards.length > 0 && (
        <div className="cmdBentoStackWrap">
          {msg.cards.map((card, idx) => {
            const animateCard = !reduced && idx < 4;
            return (
              <m.div
                key={card.id}
                className="cmdBentoItemMotion"
                initial={animateCard ? { opacity: 0, y: 8 } : false}
                animate={{ opacity: 1, y: 0 }}
                transition={
                  animateCard
                    ? {
                        duration: MOTION_DURATIONS.t2Enter,
                        delay: idx * 0.03,
                        ease: MOTION_EASE.outExpo,
                      }
                    : { duration: 0 }
                }
              >
                <ResultCardRenderer
                  card={card}
                  en={en}
                  accountScope={accountScope}
                  onCloseDrawer={onCloseDrawer}
                  onOpenWiki={onOpenWiki}
                  onOpenExternal={onOpenExternal}
                  onOpenTrade={onOpenTrade}
                  onQuickNavigate={onQuickNavigate}
                  onFocusTodo={onFocusTodo}
                  onOpenHud={onOpenHud}
                  onAddFavorites={onAddFavorites}
                  onQuickPrompt={onSubmitOrQueuePrompt}
                  onAskFollowUp={onSubmitOrQueuePrompt}
                  onCardStateChange={handleCardStateChange}
                />
              </m.div>
            );
          })}
        </div>
      )}

      {isLatestAssistant && !generating && msg.hitStepLimit && (
        <div className="cmdStepLimitRow">
          <button
            type="button"
            className="cmdStepLimitBtn"
            onClick={() =>
              onSendPrompt(
                L(
                  '请接着上一步继续完成剩余分析并给出最终结论。',
                  'Please continue from the previous step and finish the remaining analysis.',
                ),
              )
            }
          >
            <Play size={11} />
            <span>
              {L(
                '已达单轮推理步数上限 · 点击继续完成',
                'Step limit reached · Click to continue',
              )}
            </span>
          </button>
        </div>
      )}

      {isLatestAssistant && !generating && !msg.error && msg.followUps && msg.followUps.length > 0 && (
        <div
          className="cmdFollowUpRow"
          role="group"
          aria-label={L('快捷追问', 'Quick follow-ups')}
        >
          {msg.followUps.map(chip => (
            <button
              key={chip.id}
              type="button"
              className="cmdFollowUpChip"
              onClick={() => onSendPrompt(chip.prompt)}
            >
              <Sparkles size={11} className="cmdAccentIcon" />
              <span>{chip.label}</span>
            </button>
          ))}
        </div>
      )}
    </article>
  );
});

type ComposerBarHandle = {
  setText: (next: string) => void;
  clear: () => void;
  focus: () => void;
};

type ComposerBarProps = {
  open: boolean;
  en: boolean;
  keysLoaded: boolean;
  aiReady: boolean;
  generating: boolean;
  capturingScreen: boolean;
  showDeveloperTrace: boolean;
  showVisionPrecheckWarning: boolean;
  activeModelName: string;
  aiDisabledCopy: {
    placeholder: string;
    inlineDesc: string;
    ctaShort: string;
  };
  queuedFollowUp: string;
  pendingImages: readonly AssistantImageAttachment[];
  messages: readonly StoredUiMessage[];
  rollingSummary: string | null;
  summaryUptoSeq: number;
  activeModelContextLength?: number;
  catalog?: AssistantStaticData['catalog'];
  favorites?: readonly string[];
  voicePrefs: OrdisVoicePrefs;
  voicePrefsRef: MutableRefObject<OrdisVoicePrefs>;
  voiceSpeaking: boolean;
  voiceCaptureState: 'idle' | 'listening' | 'transcribing';
  voiceCaptureRef: MutableRefObject<OrdisVoiceCaptureHandle | null>;
  onSetVoiceCaptureState: (next: 'idle' | 'listening' | 'transcribing') => void;
  onBargeInStop: () => void;
  onSetActionNotice: (notice: string) => void;
  onOpenSettings: () => void;
  onSteerWithQueued: () => void;
  onCancelQueued: () => void;
  onEnqueueFollowUp: (text: string) => void;
  onSendPrompt: (
    text: string,
    options?: { voiceInitiated?: boolean; paralinguisticCue?: ParalinguisticCue | null },
  ) => void;
  onStop: () => void;
  onAttachImages: (files: FileList | File[]) => void;
  onCaptureWarframeScreen: () => void;
  onRemoveImage: (id: string) => void;
  onSnipImage: (img: AssistantImageAttachment) => void;
  onStartNewSession: () => void;
  onExportMarkdown: () => void;
};

const BUDGET_PREVIEW_DEBOUNCE_MS = 150;

const ComposerBar = memo(
  forwardRef<ComposerBarHandle, ComposerBarProps>(function ComposerBar(
    {
      open,
      en,
      keysLoaded,
      aiReady,
      generating,
      capturingScreen,
      showDeveloperTrace,
      showVisionPrecheckWarning,
      activeModelName,
      aiDisabledCopy,
      queuedFollowUp,
      pendingImages,
      messages,
      rollingSummary,
      summaryUptoSeq,
      activeModelContextLength,
      catalog,
      favorites,
      voicePrefs,
      voicePrefsRef,
      voiceSpeaking,
      voiceCaptureState,
      voiceCaptureRef,
      onSetVoiceCaptureState,
      onBargeInStop,
      onSetActionNotice,
      onOpenSettings,
      onSteerWithQueued,
      onCancelQueued,
      onEnqueueFollowUp,
      onSendPrompt,
      onStop,
      onAttachImages,
      onCaptureWarframeScreen,
      onRemoveImage,
      onSnipImage,
      onStartNewSession,
      onExportMarkdown,
    },
    ref,
  ) {
    const L = (zh: string, english: string) => (en ? english : zh);
    const [input, setInput] = useState('');
    const [autocompleteIdx, setAutocompleteIdx] = useState(0);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const deferredInput = useDeferredValue(input);
    const [debouncedBudgetInput, setDebouncedBudgetInput] = useState('');

    useEffect(() => {
      if (!deferredInput) {
        setDebouncedBudgetInput('');
        return;
      }
      const timer = setTimeout(() => {
        setDebouncedBudgetInput(deferredInput);
      }, BUDGET_PREVIEW_DEBOUNCE_MS);
      return () => clearTimeout(timer);
    }, [deferredInput]);

    useImperativeHandle(
      ref,
      () => ({
        setText: next => setInput(next),
        clear: () => setInput(''),
        focus: () => textareaRef.current?.focus(),
      }),
      [],
    );

    useEffect(() => {
      if (open) {
        const timer = setTimeout(() => textareaRef.current?.focus(), 40);
        return () => clearTimeout(timer);
      }
    }, [open]);

    useEffect(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
    }, [input, open]);

    const contextBudgetPreview = useMemo(() => {
      if (!showDeveloperTrace || (messages.length === 0 && debouncedBudgetInput.trim().length === 0)) {
        return null;
      }
      const assembled = buildModelMessagesForTurn({
        history: messages,
        newUserPrompt: debouncedBudgetInput,
        rollingSummary,
        summaryUptoSeq,
        contextLength: activeModelContextLength,
      });
      return {
        estimatedTokens: assembled.estimatedTokens,
        budgetTokens: assembled.budgetTokens,
        droppedCount: assembled.droppedCount,
        hasSummary: Boolean(rollingSummary && rollingSummary.trim()),
      };
    }, [
      showDeveloperTrace,
      messages,
      debouncedBudgetInput,
      rollingSummary,
      summaryUptoSeq,
      activeModelContextLength,
    ]);

    const autocompleteState = useMemo<{
      trigger: 'slash' | 'entity' | null;
      replaceStart: number;
      options: AutocompleteOption[];
    }>(() => {
      const trimmed = deferredInput;
      if (trimmed.startsWith('/') && !trimmed.includes('\n') && !trimmed.includes(' ')) {
        const needle = trimmed.toLowerCase();
        const matched = DRAWER_SLASH_COMMANDS.filter(c => c.cmd.startsWith(needle)).map<AutocompleteOption>(c => ({
          id: c.cmd,
          kind: 'slash',
          label: c.cmd,
          hint: en ? c.hintEn : c.hintZh,
          insertText: en ? c.templateEn : c.templateZh,
          immediateAction: c.immediateAction,
        }));
        return { trigger: matched.length > 0 ? 'slash' : null, replaceStart: 0, options: matched };
      }
      const atMatch = trimmed.match(/(?:^|\s)@([^\s@]{1,32})$/);
      if (atMatch && catalog) {
        const query = atMatch[1];
        const replaceStart = trimmed.length - query.length - 1;
        const favSet = new Set(favorites ?? []);
        const hits = catalog
          .filter(item => searchText(query, item.name, item.zh ?? ''))
          .sort((a, b) => Number(favSet.has(b.id)) - Number(favSet.has(a.id)) || a.name.length - b.name.length)
          .slice(0, 7)
          .map<AutocompleteOption>(item => {
            const display = en ? item.name : item.zh || item.name;
            return {
              id: item.id,
              kind: 'entity',
              label: display,
              hint: `${item.category ?? 'Item'}${!en && item.zh && item.zh !== item.name ? ` · ${item.name}` : ''}`,
              insertText: display,
            };
          });
        return { trigger: hits.length > 0 ? 'entity' : null, replaceStart, options: hits };
      }
      return { trigger: null, replaceStart: 0, options: [] };
    }, [deferredInput, en, catalog, favorites]);

    useEffect(() => {
      setAutocompleteIdx(0);
    }, [autocompleteState.trigger, autocompleteState.options.length]);

    useEscapeHandler(open && Boolean(autocompleteState.trigger && autocompleteState.options.length > 0), () => {
      setInput(prev => (prev.endsWith(' ') ? prev : `${prev} `));
      return true;
    });

    const applyAutocompleteOption = (opt: AutocompleteOption) => {
      if (opt.immediateAction === 'new_session') {
        setInput('');
        onStartNewSession();
        return;
      }
      if (opt.immediateAction === 'export_markdown') {
        setInput('');
        onExportMarkdown();
        return;
      }
      if (opt.kind === 'slash') {
        setInput(opt.insertText);
      } else {
        const prefix = input.slice(0, autocompleteState.replaceStart);
        setInput(`${prefix}${opt.insertText} `);
      }
      setTimeout(() => textareaRef.current?.focus(), 20);
    };

    return (
      <div className="cmdComposerDock">
        {showVisionPrecheckWarning && (
          <div className="ordisVisionWarnBanner" role="status">
            <AlertTriangle size={13} className="cmdGoldIcon" />
            <span>
              {L(
                `当前模型（${activeModelName}）可能不支持识图，建议切换多模态模型或直接粘贴文字配卡。`,
                `Model "${activeModelName}" is likely text-only. Switch to a vision model or paste build text instead.`,
              )}
            </span>
            <button
              type="button"
              className="cmdGhostCardBtn is-cyan"
              onClick={onOpenSettings}
            >
              {L('切换模型', 'Switch')}
            </button>
          </div>
        )}
        {queuedFollowUp && (
          <div
            className="ordisQueuedFollowUpBar"
            role="status"
            aria-live="polite"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              padding: '6px 10px',
              marginBottom: 6,
              borderRadius: 10,
              background: 'rgba(120, 190, 255, 0.1)',
              border: '1px solid rgba(120, 190, 255, 0.25)',
              fontSize: 12,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                minWidth: 0,
                flex: 1,
              }}
            >
              <Clock size={12} className="cmdAccentIcon" />
              <span style={{ whiteSpace: 'nowrap', opacity: 0.8 }}>
                {L('排队追问：', 'Queued:')}
              </span>
              <span
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {queuedFollowUp}
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="cmdGhostCardBtn is-accent"
                onClick={onSteerWithQueued}
              >
                <Zap size={11} />
                <span>{L('立即打断并改问', 'Interrupt & Ask Now')}</span>
              </button>
              <button
                type="button"
                className="cmdGhostCardBtn"
                onClick={onCancelQueued}
              >
                <span>{L('取消排队', 'Cancel')}</span>
              </button>
            </div>
          </div>
        )}
        {keysLoaded && !aiReady && messages.length > 0 && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '8px 12px',
              marginBottom: 8,
              borderRadius: 10,
              border: '1px solid rgba(251, 191, 36, 0.32)',
              background: 'rgba(15, 23, 42, 0.72)',
              fontSize: 12,
              flexWrap: 'wrap',
            }}
          >
            <span>{aiDisabledCopy.inlineDesc}</span>
            <button
              type="button"
              className="cmdGhostCardBtn"
              onClick={onOpenSettings}
            >
              <span>{aiDisabledCopy.ctaShort}</span>
            </button>
          </div>
        )}
        <div className="cmdComposerBox" style={{ position: 'relative' }}>
          {autocompleteState.trigger && autocompleteState.options.length > 0 && (
            <div
              className="ordisMentionPopup"
              role="listbox"
              aria-label={
                autocompleteState.trigger === 'slash'
                  ? L('快捷指令', 'Slash commands')
                  : L('快速引用物品', 'Mention catalog entity')
              }
            >
              {autocompleteState.options.map((opt, idx) => (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={idx === autocompleteIdx}
                  className={'ordisMentionOption' + (idx === autocompleteIdx ? ' is-active' : '')}
                  onMouseDown={e => {
                    e.preventDefault();
                    applyAutocompleteOption(opt);
                  }}
                >
                  <strong>{opt.label}</strong>
                  <span className="ordisMentionHint">{opt.hint}</span>
                </button>
              ))}
            </div>
          )}
          {pendingImages.length > 0 && (
            <div className="ordisComposerImages">
              {pendingImages.map(img => (
                <div key={img.id} className="ordisComposerImgChip">
                  <img src={img.dataUrl} alt={img.name} className="ordisComposerImgThumb" />
                  <button
                    type="button"
                    className="ordisComposerImgSnip"
                    aria-label={L('框选裁剪截图区域', 'Crop image region')}
                    title={L('框选裁剪关键区域', 'Crop region')}
                    onClick={() => onSnipImage(img)}
                  >
                    <Scissors size={10} />
                  </button>
                  <button
                    type="button"
                    className="ordisComposerImgRemove"
                    aria-label={L('移除截图', 'Remove image')}
                    onClick={() => onRemoveImage(img.id)}
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            className="ordisHiddenFileInput"
            onChange={e => {
              if (e.target.files && e.target.files.length > 0) {
                onAttachImages(e.target.files);
                e.target.value = '';
              }
            }}
          />

          <textarea
            ref={textareaRef}
            className="cmdComposerTextarea"
            rows={1}
            placeholder={
              keysLoaded && !aiReady
                ? aiDisabledCopy.placeholder
                : L(
                    '问 Ordis 配卡、刷图、行情，或 Ctrl+V 直接粘贴配卡截图…',
                    'Ask Ordis about builds, farming, market, or press Ctrl+V to paste a screenshot…',
                  )
            }
            value={input}
            onChange={e => setInput(e.target.value)}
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
                onAttachImages(imgFiles);
              }
            }}
            onKeyDown={e => {
              if (autocompleteState.trigger && autocompleteState.options.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setAutocompleteIdx(prev => (prev + 1) % autocompleteState.options.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setAutocompleteIdx(prev => (prev - 1 + autocompleteState.options.length) % autocompleteState.options.length);
                  return;
                }
                if ((e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  const chosen = autocompleteState.options[autocompleteIdx] ?? autocompleteState.options[0];
                  if (chosen) applyAutocompleteOption(chosen);
                  return;
                }
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                if (generating) {
                  onEnqueueFollowUp(input);
                } else {
                  onSendPrompt(input);
                }
              }
            }}
          />

          <div className="cmdComposerFooter">
            <div className="cmdComposerMeta">
              <button
                type="button"
                className="ordisAttachImgBtn"
                disabled={(keysLoaded && !aiReady) || generating || pendingImages.length >= 2}
                title={
                  keysLoaded && !aiReady
                    ? L('识图配卡需先配置支持视觉的 AI 模型（支持免费档 Gemini）', 'Image vision requires a vision-capable AI model in Settings')
                    : L('上传或 Ctrl+V 粘贴配卡截图', 'Attach or Ctrl+V paste build screenshot')
                }
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus size={13} />
                <span>{L('识图配卡', 'Image')}</span>
              </button>
              <button
                type="button"
                className="ordisAttachImgBtn"
                disabled={(keysLoaded && !aiReady) || generating || capturingScreen || pendingImages.length >= 2}
                title={
                  keysLoaded && !aiReady
                    ? L('截屏识别需先配置支持视觉的 AI 模型（支持免费档 Gemini）', 'Screen capture vision requires a vision-capable AI model in Settings')
                    : L(
                        '一键截取当前 Warframe 游戏窗口画面发送给 Ordis 识图',
                        'Capture live Warframe game window for Ordis vision inspection',
                      )
                }
                onClick={onCaptureWarframeScreen}
              >
                {capturingScreen ? <Loader2 size={13} className="cmdSpin" /> : <Camera size={13} />}
                <span>{L('截屏识别', 'Capture')}</span>
              </button>
              {voicePrefs.sttEnabled && (
                <button
                  type="button"
                  className={
                    'ordisAttachImgBtn' +
                    (voiceCaptureState === 'listening'
                      ? ' is-listening'
                      : voiceCaptureState === 'transcribing'
                        ? ' is-transcribing'
                        : '')
                  }
                  title={
                    voiceCaptureState === 'listening'
                      ? L('点击停止语音输入并转写', 'Stop voice capture & transcribe')
                      : generating || voiceSpeaking
                        ? L('打断当前回复并立即语音输入', 'Interrupt and start voice input')
                        : L('语音输入（转文字发送给 AI）', 'Voice input (STT to LLM)')
                  }
                  onClick={() => {
                    if (voiceCaptureState === 'listening') {
                      voiceCaptureRef.current?.stop();
                      return;
                    }
                    if (voiceCaptureState === 'transcribing') {
                      voiceCaptureRef.current?.abort();
                      voiceCaptureRef.current = null;
                      onSetVoiceCaptureState('idle');
                      return;
                    }
                    if (voicePrefsRef.current.bargeInEnabled !== false) {
                      onBargeInStop();
                    }
                    onSetVoiceCaptureState('listening');
                    let handle: OrdisVoiceCaptureHandle | null = null;
                    let endedSync = false;
                    handle = startOrdisVoiceCapture(
                      voicePrefsRef.current,
                      en ? 'en' : 'zh',
                      {
                        onInterim: text => setInput(text),
                        onTranscribing: () => onSetVoiceCaptureState('transcribing'),
                        onResult: (finalText, meta) => {
                          setInput(finalText);
                          if (voicePrefsRef.current.sttAutoSend) {
                            onSendPrompt(finalText, {
                              voiceInitiated: true,
                              paralinguisticCue: meta?.paralinguisticCue ?? null,
                            });
                          } else {
                            textareaRef.current?.focus();
                          }
                        },
                        onError: msg => onSetActionNotice(msg),
                        onEnd: () => {
                          if (handle === null) {
                            endedSync = true;
                            onSetVoiceCaptureState('idle');
                            return;
                          }
                          if (voiceCaptureRef.current !== handle) return;
                          voiceCaptureRef.current = null;
                          onSetVoiceCaptureState('idle');
                        },
                      },
                    );
                    if (!endedSync) {
                      voiceCaptureRef.current = handle;
                    }
                  }}
                >
                  {voiceCaptureState === 'listening' ? <MicOff size={13} /> : <Mic size={13} />}
                  <span>
                    {voiceCaptureState === 'listening'
                      ? L('停止录音', 'Stop Mic')
                      : voiceCaptureState === 'transcribing'
                        ? L('转写中…', 'Transcribing…')
                        : L('语音', 'Voice')}
                  </span>
                </button>
              )}
              {contextBudgetPreview && (
                <span
                  className="cmdContextBudgetPill cmdTabular"
                  title={
                    contextBudgetPreview.hasSummary
                      ? L(
                          `当前上下文估算约 ${contextBudgetPreview.estimatedTokens} / ${contextBudgetPreview.budgetTokens} tokens（已启用早期对话滚动摘要）`,
                          `Estimated context ~${contextBudgetPreview.estimatedTokens} / ${contextBudgetPreview.budgetTokens} tokens (rolling summary active)`,
                        )
                      : L(
                          `当前上下文估算约 ${contextBudgetPreview.estimatedTokens} / ${contextBudgetPreview.budgetTokens} tokens`,
                          `Estimated context ~${contextBudgetPreview.estimatedTokens} / ${contextBudgetPreview.budgetTokens} tokens`,
                        )
                  }
                >
                  ~{formatCompactTokens(contextBudgetPreview.estimatedTokens)} /{' '}
                  {formatCompactTokens(contextBudgetPreview.budgetTokens)} tok
                </span>
              )}
            </div>

            {generating ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {input.trim().length > 0 && (
                  <button
                    type="button"
                    className="cmdGhostCardBtn is-accent"
                    aria-label={L('排队追问', 'Queue follow-up')}
                    title={L('加入排队（当前回答完成后自动发送）', 'Queue follow-up (auto-send after reply)')}
                    onClick={() => onEnqueueFollowUp(input)}
                  >
                    <Clock size={12} />
                    <span>{L('排队', 'Queue')}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="cmdSendBtn is-stop"
                  aria-label={L('停止生成', 'Stop generation')}
                  title={L('停止生成（立即中断流式请求）', 'Stop generation')}
                  onClick={onStop}
                >
                  <Square size={11} fill="currentColor" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="cmdSendBtn"
                disabled={!input.trim() && pendingImages.length === 0}
                aria-label={L('发送', 'Send')}
                title={L('发送 (Enter)', 'Send (Enter)')}
                onClick={() => onSendPrompt(input)}
              >
                <ArrowUp size={16} strokeWidth={2.3} />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }),
);

export default function AssistantDrawer({
  open = true,
  activePage = 'foundry',
  activeSubView,
  focusedItem,
  queuedPrompt,
  requestedSession,
  returnPageLabel,
  onReturnBack,
  onOpenSettings,
  onConsumeQueuedPrompt,
  onConsumeRequestedSession,
  onClose,
  onNavigate,
  onActivityChange,
}: {
  open?: boolean;
  initialTab?: 'copilot' | 'todo';
  activePage?: AssistantAppPage;
  activeSubView?: string;
  focusedItem?: AssistantAmbientContext['focusedItem'];
  queuedPrompt?: {
    id: number;
    prompt: string;
    autoSend?: boolean;
    images?: readonly AssistantImageAttachment[];
  } | null;
  requestedSession?: {
    key: number;
    sessionId: string;
  } | null;
  returnPageLabel?: string;
  onReturnBack?: () => void;
  onOpenSettings?: () => void;
  onConsumeQueuedPrompt?: () => void;
  onConsumeRequestedSession?: () => void;
  onClose?: () => void;
  onNavigate?: (target: AssistantNavigateTarget) => void;
  onActivityChange?: (activity: {
    busy: boolean;
    phase: AssistantActivityPhase;
    mood: OrdisDirectorMood | null;
    lastCompletedAt: number;
  }) => void;
}) {
  const { i18n } = useTranslation();
  const { reduced } = useMotion();
  const en = i18n.language.startsWith('en');
  const lang = en ? 'en' : 'zh';
  const L = (zh: string, english: string) => (en ? english : zh);

  const world = useWorld();
  const { scope: accountScope } = useAccounts();
  const snapshot = useCollectionSnapshot() as LiveCollectionWithUpgrades | null;
  const sharedPrices = useMarketPrices();
  const todosState = useTodos(accountScope);
  const liveReaction = useOrdisLiveReaction();
  const [ordisAppearance] = useOrdisAppearance();

  // Multi-profile configuration store, DPAPI + system env key index (configured in Global Settings -> Ordis)
  const [configStore, setConfigStore] = useState<AssistantConfigStoreV2>(loadConfigStoreFromStorage);
  const activeProfile = useMemo(() => getActiveAssistantProfile(configStore), [configStore]);
  const [savedKeyProfiles, setSavedKeyProfiles] = useState<string[]>([]);
  const [envKeyProfiles, setEnvKeyProfiles] = useState<Record<string, string>>({});
  const [keyChecked, setKeyChecked] = useState(false);
  const [remoteModels, setRemoteModels] = useState<AssistantRemoteModel[]>([]);

  const [staticData, setStaticData] = useState<AssistantStaticData | null>(null);
  const [ledgerData, setLedgerData] = useState<Ledger | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const loadingStaticRef = useRef(false);
  const [contextError, setContextError] = useState('');

  // Persistent multi-session state (left sidebar collapsed by default)
  const [sessions, setSessions] = useState<AssistantSessionSummary[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState('');
  const [sessionCreatedAtMs, setSessionCreatedAtMs] = useState<number>(Date.now);
  const [rollingSummary, setRollingSummary] = useState<string | null>(null);
  const [summaryUptoSeq, setSummaryUptoSeq] = useState<number>(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [messages, setMessages] = useState<StoredUiMessage[]>([]);
  const [sessionBranches, setSessionBranches] = useState<SessionBranchMap>({});
  const [scopeInspectorOpen, setScopeInspectorOpen] = useState(false);
  const [scopeMemories, setScopeMemories] = useState<OrdisMemoryEntry[]>([]);
  const [scopeTotalMemories, setScopeTotalMemories] = useState(0);
  const [scopeHabitSignals, setScopeHabitSignals] = useState<LocalHabitSignal[]>([]);
  const [capturingScreen, setCapturingScreen] = useState(false);
  const [starterSeed, setStarterSeed] = useState<number>(nextRandomSeed);
  const pendingForkSeqRef = useRef<number | null>(null);
  const sessionBranchesRef = useRef<SessionBranchMap>(sessionBranches);
  sessionBranchesRef.current = sessionBranches;

  const [pendingImages, setPendingImages] = useState<AssistantImageAttachment[]>([]);
  const [generating, setGenerating] = useState(false);
  const [streamingDraft, setStreamingDraft] = useState<StreamingDraft | null>(null);
  const [lastCompletedAt, setLastCompletedAt] = useState(0);
  const [actionNotice, setActionNotice] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [messageFeedback, setMessageFeedback] = useState<Record<string, 'up' | 'down'>>({});
  const messageFeedbackRef = useRef<Record<string, 'up' | 'down'>>({});
  const [queuedFollowUp, setQueuedFollowUp] = useState('');
  const queuedFollowUpRef = useRef('');
  const steerPromptRef = useRef<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const { prefs: voicePrefs } = useOrdisVoicePrefs();
  const voiceSpeaking = useOrdisVoiceSpeaking();
  const [voiceCaptureState, setVoiceCaptureState] = useState<'idle' | 'listening' | 'transcribing'>('idle');
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const speakingMsgIdRef = useRef<string | null>(null);
  speakingMsgIdRef.current = speakingMsgId;
  const voiceCaptureRef = useRef<OrdisVoiceCaptureHandle | null>(null);
  const [snipSourceImage, setSnipSourceImage] = useState<AssistantImageAttachment | null>(null);
  const activeHandoffIdRef = useRef<string | null>(null);
  const handoffUnsubRef = useRef<(() => void) | null>(null);
  const clearActiveHandoffSubscription = useCallback(() => {
    if (handoffUnsubRef.current) {
      const unsub = handoffUnsubRef.current;
      handoffUnsubRef.current = null;
      unsub();
    }
    activeHandoffIdRef.current = null;
  }, []);
  const [emotionState, setEmotionState] = useState<OrdisEmotionState>(() => defaultOrdisEmotionState());
  const [directorMood, setDirectorMood] = useState<OrdisDirectorMood | null>(null);
  const [directorBehavior, setDirectorBehavior] = useState<OrdisBehavior>('none');
  const [directorProp, setDirectorProp] = useState<OrdisPropKind>(0);
  const directorTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const seenDirectorCueIdsRef = useRef<Set<string>>(new Set());
  const canUseWorkspaceRive = typeof HTMLCanvasElement !== 'undefined';

  useEffect(() => {
    let alive = true;
    void loadOrdisEmotionState(accountScope)
      .then(s => {
        if (alive) setEmotionState(s);
      })
      .catch(() => {});
    const offSub = subscribeOrdisMemoryAndEmotion({
      accountScope,
      onMemoryChange: () => {
        if (!alive) return;
        void listOrdisMemories({ accountScope, limit: 80 })
          .then(list => {
            if (!alive) return;
            setScopeTotalMemories(list.length);
            setScopeMemories(list.slice(0, 8));
          })
          .catch(() => {});
      },
      onEmotionChange: next => {
        if (!alive) return;
        if (next) setEmotionState(next);
        else {
          void loadOrdisEmotionState(accountScope)
            .then(s => {
              if (alive) setEmotionState(s);
            })
            .catch(() => {});
        }
      },
    });
    void listOrdisMemories({ accountScope, limit: 80 })
      .then(list => {
        if (!alive) return;
        setScopeTotalMemories(list.length);
        setScopeMemories(list.slice(0, 8));
      })
      .catch(() => {});
    return () => {
      alive = false;
      offSub();
    };
  }, [accountScope]);

  useEffect(() => {
    const clearTimers = () => {
      for (const id of directorTimersRef.current) clearTimeout(id);
      directorTimersRef.current = [];
    };
    const runCue = (raw: unknown) => {
      if (!open || reduced) return;
      const cue = parseOrdisDirectorCue(raw);
      if (!cue) return;
      if (cue.id) {
        const seen = seenDirectorCueIdsRef.current;
        if (seen.has(cue.id)) return;
        seen.add(cue.id);
        while (seen.size > 64) {
          const oldest = seen.values().next().value;
          if (oldest === undefined) break;
          seen.delete(oldest);
        }
      }
      clearTimers();
      let offsetMs = 0;
      for (const step of cue.steps) {
        const beatDelay = offsetMs;
        const beatDuration = step.durationMs ?? 1500;
        const tid = setTimeout(() => {
          const isWindowVisible = document.visibilityState === 'visible';
          if (step.mood !== undefined) setDirectorMood(step.mood);
          if (step.propKind !== undefined) setDirectorProp(step.propKind);
          if (step.sound && isWindowVisible) void playOrdisSound(step.sound);
          if (step.action && step.action !== 'none' && step.action !== 'void_portal_blink') {
            if (
              !step.sound &&
              (cue.source === 'tool' || cue.source === 'custom_pack') &&
              isWindowVisible &&
              (step.action === 'idle_glitch' ||
                step.action === 'prop_juggle' ||
                step.action === 'prop_dunk' ||
                step.action === 'screen_bonk')
            ) {
              void playOrdisSound(step.action);
            }
            setDirectorBehavior(step.action as OrdisBehavior);
          }
        }, beatDelay);
        directorTimersRef.current.push(tid);
        offsetMs += beatDuration;
      }
      directorTimersRef.current.push(
        setTimeout(() => {
          setDirectorMood(null);
          setDirectorBehavior('none');
          setDirectorProp(0);
        }, offsetMs + 120),
      );
    };
    const onBrowserCue = (ev: Event) => runCue((ev as CustomEvent<unknown>).detail);
    window.addEventListener(ORDIS_DIRECTOR_EVENT, onBrowserCue);
    let disposed = false;
    const offNative = native
      ? listen<unknown>(NATIVE_ORDIS_DIRECTOR_EVENT, ev => {
          if (!disposed) runCue(ev.payload);
        })
      : null;
    return () => {
      disposed = true;
      clearTimers();
      setDirectorMood(null);
      setDirectorBehavior('none');
      setDirectorProp(0);
      window.removeEventListener(ORDIS_DIRECTOR_EVENT, onBrowserCue);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [open, reduced]);
  const voicePrefsRef = useRef(voicePrefs);
  voicePrefsRef.current = voicePrefs;

  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef<boolean>(true);
  const sessionEpochRef = useRef<number>(0);
  const sendingRef = useRef<boolean>(false);
  const searchReqSeqRef = useRef<number>(0);
  const draftCardPatchesRef = useRef<Map<string, Partial<AssistantResultCard>>>(new Map());
  const loadedScopeRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<ComposerBarHandle>(null);
  const pinnedToBottomRef = useRef(true);
  const consumedPromptIdRef = useRef<number>(0);
  const consumedRequestedSessionKeyRef = useRef<number>(0);
  const turnImagesRef = useRef<Map<string, AssistantImageAttachment[]>>(new Map());
  const messagesRef = useRef<StoredUiMessage[]>(messages);
  messagesRef.current = messages;

  const hasDpapiKey = useMemo(
    () => savedKeyProfiles.includes(activeProfile.id),
    [savedKeyProfiles, activeProfile.id],
  );
  const activeEnvVarName = envKeyProfiles[activeProfile.id] ?? null;
  const hasSavedKey = hasDpapiKey || Boolean(activeEnvVarName);

  const refreshKeys = useCallback(async (profileIdForMigration?: string) => {
    const [profiles, envMap] = await Promise.all([
      listSavedAssistantKeyProfiles().catch(() => [] as string[]),
      listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>),
    ]);
    if (profileIdForMigration && profiles.includes('__legacy__')) {
      try {
        await migrateLegacyAssistantKey(profileIdForMigration);
        const refreshed = await listSavedAssistantKeyProfiles().catch(() => profiles);
        setSavedKeyProfiles(refreshed);
        setEnvKeyProfiles(envMap);
        setKeyChecked(true);
        return;
      } catch {
        // Fall through with existing list
      }
    }
    setSavedKeyProfiles(profiles);
    setEnvKeyProfiles(envMap);
    setKeyChecked(true);
  }, []);

  const drawerPhase: AssistantActivityPhase = !generating
    ? 'idle'
    : streamingDraft && streamingDraft.content.trim().length > 0
      ? 'streaming'
      : streamingDraft && streamingDraft.tools.some(t => t.status === 'running')
        ? 'tooling'
        : 'thinking';

  const liveStreamInferredMood: OrdisDirectorMood | null = useMemo(
    () =>
      drawerPhase === 'streaming' && streamingDraft?.content
        ? inferStreamingOrdisMood(streamingDraft.content)
        : null,
    [drawerPhase, streamingDraft?.content],
  );

  const drawerBaseMood: OrdisMood =
    liveReaction && (liveReaction.kind === 'plat_gain' || liveReaction.kind === 'aya_exchange')
      ? 'happy'
      : mapEmotionMoodToAvatarMood(emotionState.mood);

  const drawerAvatarState = useMemo(
    () =>
      resolveAssistantAvatarPresentation({
        phase: drawerPhase,
        directorMood,
        inferredMood: liveStreamInferredMood,
        baseMood: drawerBaseMood,
        directorBehavior,
        voiceSpeaking,
        reduced,
      }),
    [
      drawerPhase,
      directorMood,
      liveStreamInferredMood,
      drawerBaseMood,
      directorBehavior,
      voiceSpeaking,
      reduced,
    ],
  );

  useEffect(() => {
    onActivityChange?.({
      busy: generating,
      phase: drawerPhase,
      mood: directorMood ?? liveStreamInferredMood,
      lastCompletedAt,
    });
  }, [generating, drawerPhase, directorMood, liveStreamInferredMood, lastCompletedAt, onActivityChange]);

  useEffect(() => {
    if (!open) {
      if (speakingMsgIdRef.current !== null) {
        stopOrdisSpeech({ broadcast: false });
      }
      setSpeakingMsgId(null);
      if (voiceCaptureRef.current) {
        voiceCaptureRef.current.abort();
        voiceCaptureRef.current = null;
      }
      setVoiceCaptureState('idle');
      setScopeInspectorOpen(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !scopeInspectorOpen) return;
    let alive = true;
    void prepareOrdisMemoryAndEmotion({
      accountScope,
      query: messagesRef.current.slice(-2).map(m => m.content).join(' '),
      lang,
      ledger: ledgerData,
      todos: todosState.todos,
      favorites: snapshot?.favorites,
    })
      .then(mind => {
        if (!alive) return;
        setScopeMemories(mind.relevantMemories);
        setScopeTotalMemories(mind.totalMemoriesCount);
        setScopeHabitSignals(mind.habitProfile.signals);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, scopeInspectorOpen, accountScope, lang, ledgerData, todosState.todos, snapshot?.favorites]);

  useEffect(() => {
    return () => {
      clearActiveHandoffSubscription();
      stopOrdisSpeech();
      voiceCaptureRef.current?.abort();
      voiceCaptureRef.current = null;
    };
  }, [clearActiveHandoffSubscription]);

  // Sync live changes made in Global Settings -> Ordis (same window + cross-window Tauri event).
  useEffect(() => {
    const syncFromSettings = () => {
      drawerModelsCache.clear();
      setConfigStore(loadConfigStoreFromStorage());
      void refreshKeys();
    };
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === ASSISTANT_PROFILES_STORAGE_KEY ||
        e.key === ASSISTANT_CONFIG_STORAGE_KEY ||
        e.key === null
      ) {
        syncFromSettings();
      }
    };
    window.addEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, syncFromSettings);
    window.addEventListener('storage', onStorage);
    let alive = true;
    const offConfig = native
      ? listen('assistant-config-updated', () => {
          if (alive) syncFromSettings();
        })
      : null;
    return () => {
      alive = false;
      window.removeEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, syncFromSettings);
      window.removeEventListener('storage', onStorage);
      if (offConfig) {
        void offConfig.then(fn => fn()).catch(() => {});
      }
    };
  }, [refreshKeys]);

  // Keep session list in sync when floating Quick Ask or another window mutates SQLite sessions.
  useEffect(() => {
    if (!native) return;
    let alive = true;
    const offSessions = listen('assistant-sessions-updated', () => {
      if (!alive) return;
      const epoch = sessionEpochRef.current;
      void listAssistantSessions(accountScope, 50)
        .then(list => {
          if (alive && sessionEpochRef.current === epoch) {
            setSessions(list);
          }
        })
        .catch(() => {});
    });
    return () => {
      alive = false;
      void offSessions.then(fn => fn()).catch(() => {});
    };
  }, [accountScope]);

  const hooks = useMemo(
    () =>
      createTauriAssistantHooks({
        accountScope,
        onNavigate,
        onSaveTodos: next => {
          todosState.replaceTodos(next, { persist: false, expectedScope: accountScope });
        },
      }),
    [accountScope, onNavigate, todosState.replaceTodos],
  );

  useEscapeHandler(open && (historyOpen || scopeInspectorOpen), () => {
    if (scopeInspectorOpen) {
      setScopeInspectorOpen(false);
      return true;
    }
    setHistoryOpen(false);
    return true;
  });

  // Lazily load static catalog & multi-profile DPAPI / system env key status when active.
  useEffect(() => {
    if (!open) return;
    let alive = true;

    if (!keyChecked) {
      void refreshKeys(activeProfile.id);
    }

    if (!staticData && !loadingStaticRef.current) {
      loadingStaticRef.current = true;
      setLoadingContext(true);
      setContextError('');
      void loadAssistantStaticData()
        .then(data => {
          if (alive) setStaticData(data);
        })
        .catch(err => {
          if (alive) setContextError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          loadingStaticRef.current = false;
          if (alive) setLoadingContext(false);
        });
    }

    return () => {
      alive = false;
    };
  }, [open, keyChecked, staticData, activeProfile.id, refreshKeys]);

  // Load trade ledger when opened or account switches.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void loadLedger()
      .then(data => {
        if (alive) setLedgerData(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, accountScope]);

  // Reset active session on account switch and load/restore persisted sessions when open.
  useEffect(() => {
    const scopeChanged = loadedScopeRef.current !== null && loadedScopeRef.current !== accountScope;
    if (scopeChanged) {
      sessionEpochRef.current += 1;
      clearActiveHandoffSubscription();
      abortRef.current?.abort();
      abortRef.current = null;
      sendingRef.current = false;
      draftCardPatchesRef.current.clear();
      turnImagesRef.current.clear();
      setSessionId(null);
      setSessionTitle('');
      setRollingSummary(null);
      setSummaryUptoSeq(0);
      setMessages([]);
      messageFeedbackRef.current = {};
      setMessageFeedback({});
      queuedFollowUpRef.current = '';
      setQueuedFollowUp('');
      steerPromptRef.current = null;
      setSessionBranches({});
      pendingForkSeqRef.current = null;
      setStreamingDraft(null);
      setGenerating(false);
    }
    loadedScopeRef.current = accountScope;

    if (!open) return;
    let alive = true;
    const epoch = sessionEpochRef.current;
    const shouldRestoreLatest =
      !requestedSession?.sessionId && (scopeChanged || (!sessionId && messages.length === 0));

    void listAssistantSessions(accountScope, 50)
      .then(async list => {
        if (!alive || sessionEpochRef.current !== epoch) return;
        setSessions(list);
        if (list.length > 0 && shouldRestoreLatest) {
          const latestNonEmpty = list.find(item => item.messageCount > 0);
          if (latestNonEmpty) {
            const detail = await loadAssistantSession(accountScope, latestNonEmpty.id);
            if (!alive || !detail || sessionEpochRef.current !== epoch) return;
            setSessionId(detail.id);
            setSessionTitle(detail.title);
            setSessionCreatedAtMs(detail.createdAtMs);
            setRollingSummary(detail.rollingSummary ?? null);
            setSummaryUptoSeq(detail.summaryUptoSeq ?? 0);
            setMessages(detail.messages);
            setSessionBranches(loadSessionBranches(accountScope, detail.id));
            pendingForkSeqRef.current = null;
          }
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, accountScope]);

  // Abort all in-flight network requests on unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionEpochRef.current += 1;
      sendingRef.current = false;
      draftCardPatchesRef.current.clear();
      abortRef.current?.abort();
    };
  }, []);

  // Sticky auto-scroll: only pull to bottom if user has not scrolled upward.
  useEffect(() => {
    if (!open) return;
    const node = listRef.current;
    if (node && pinnedToBottomRef.current) {
      node.scrollTop = node.scrollHeight;
    }
  }, [open, messages, streamingDraft, generating]);

  const validation = useMemo(
    () => validateAssistantConfig(activeProfile, hasSavedKey),
    [activeProfile, hasSavedKey],
  );
  const keysLoaded = keyChecked;
  const aiReady = useMemo(
    () => !keysLoaded || isOrdisAiReady(activeProfile, hasSavedKey),
    [keysLoaded, activeProfile, hasSavedKey],
  );
  const aiDisabledCopy = useMemo(() => {
    const missingKey = validation.errors.some(e => e.code === 'missing_api_key');
    const missingModel = validation.errors.some(e => e.code === 'empty_model');
    const invalidBaseUrl = validation.errors.some(e => e.field === 'baseUrl');
    const firstErr = validation.errors[0] ?? null;
    if (missingKey && !missingModel && !invalidBaseUrl) {
      return {
        kind: 'missingKey' as const,
        title: L('本地模式', 'Local Mode'),
        desc: L(
          '未配置 AI 密钥，可直接查价、库存、规划与待办。',
          'No AI key set. Local queries for prices, inventory, planners & todos work directly.',
        ),
        inlineDesc: L(
          '当前为本地模式；配置 AI 后可用自由对话与识图。',
          'Local mode active. Configure AI for freeform chat & vision.',
        ),
        cta: L('配置 AI 模型', 'Configure AI'),
        ctaShort: L('配置 AI', 'Configure AI'),
        placeholder: L(
          '查价、库存、世界周期、待办…',
          'Prices, inventory, world cycles, todos…',
        ),
      };
    }
    if (!missingKey && missingModel && !invalidBaseUrl) {
      return {
        kind: 'missingModel' as const,
        title: L('尚未选择模型', 'No Model Selected'),
        desc: L(
          'API 密钥已就绪，但当前服务商尚未选择模型。前往设置拉取可用模型或手动填写模型 ID 后即可立即对话。',
          'Your API key is ready, but no model is selected for the current provider. Pick or enter a model ID in Settings to start chatting.',
        ),
        inlineDesc: L(
          'AI 功能暂不可用：当前服务商尚未选择模型。',
          'AI Unavailable: select a model in Settings to continue chatting.',
        ),
        cta: L('前往设置选择模型', 'Select Model in Settings'),
        ctaShort: L('前往设置选择模型', 'Select Model'),
        placeholder: L(
          '请先前往设置选择模型以开启 Ordis AI 对话',
          'Select a model in Settings to enable Ordis AI chat',
        ),
      };
    }
    if (missingKey) {
      return {
        kind: 'incomplete' as const,
        title: L('AI 配置未完成', 'AI Setup Incomplete'),
        desc: L(
          '当前服务商尚未完成 API 密钥与模型配置，请前往设置补全后开启 Ordis AI 对话。',
          'Complete the API key and model setup for the current provider in Settings to enable Ordis AI chat.',
        ),
        inlineDesc: L(
          'AI 功能已关闭：当前服务商配置尚未完成。',
          'AI Disabled: finish provider setup in Settings to continue chatting.',
        ),
        cta: L('前往 AI 设置补全配置', 'Open AI Settings'),
        ctaShort: L('前往 AI 设置', 'Open AI Settings'),
        placeholder: L(
          '请先在设置中完成 AI 配置',
          'Complete AI configuration in Settings first',
        ),
      };
    }
    const detailText = firstErr
      ? en
        ? firstErr.messageEn
        : firstErr.messageZh
      : L(
          '当前 AI 服务商配置无效，请前往设置检查。',
          'Current AI provider configuration is invalid. Check Settings.',
        );
    return {
      kind: 'invalid' as const,
      title: L('AI 配置无效', 'Invalid AI Configuration'),
      desc: detailText,
      inlineDesc: L(`AI 功能暂不可用：${detailText}`, `AI Unavailable: ${detailText}`),
      cta: L('前往 AI 设置检查', 'Check AI Settings'),
      ctaShort: L('检查 AI 设置', 'Check Settings'),
      placeholder: L(
        '请先在设置中修正 AI 配置',
        'Fix AI configuration in Settings first',
      ),
    };
  }, [validation.errors, en]);
  const [ambientEnvRevision, setAmbientEnvRevision] = useState(0);

  useEffect(() => {
    const bump = () => setAmbientEnvRevision(v => v + 1);
    const unsubUtterances = subscribeCompanionUtterances(() => {
      bump();
    });
    if (typeof window === 'undefined') {
      return unsubUtterances;
    }
    window.addEventListener(ORDIS_LIVE_SELECTION_EVENT, bump);
    return () => {
      unsubUtterances();
      window.removeEventListener(ORDIS_LIVE_SELECTION_EVENT, bump);
    };
  }, []);

  const activePreset = useMemo(
    () => getAssistantPreset(activeProfile.presetId),
    [activeProfile.presetId],
  );
  const isLocalEndpoint = useMemo(
    () => isLoopbackBaseUrl(activeProfile.baseUrl),
    [activeProfile.baseUrl],
  );

  const modelsCacheKey = useMemo(
    () => drawerModelCacheKey(activeProfile.id, activeProfile.protocol, activeProfile.baseUrl),
    [activeProfile.id, activeProfile.protocol, activeProfile.baseUrl],
  );

  useEffect(() => {
    if (!modelsCacheKey) {
      setRemoteModels([]);
      return;
    }
    const cached = drawerModelsCache.get(modelsCacheKey);
    if (cached) {
      setRemoteModels(cached);
      return;
    }
    setRemoteModels([]);
    if (!open || !keyChecked || !validation.ok) return;

    const ac = new AbortController();
    void fetchProviderModels({
      config: activeProfile,
      profileId: activeProfile.id,
      hasSavedKey,
      lang,
      abortSignal: ac.signal,
    })
      .then(result => {
        if (ac.signal.aborted) return;
        setBoundedDrawerModelsCache(modelsCacheKey, result.models);
        setRemoteModels(result.models);
      })
      .catch(() => {});
    return () => {
      ac.abort();
    };
  }, [
    modelsCacheKey,
    open,
    keyChecked,
    validation.ok,
    activeProfile,
    hasSavedKey,
    lang,
  ]);

  const openOrdisSettings = useCallback(() => {
    if (onOpenSettings) {
      onOpenSettings();
      return;
    }
    if (onNavigate) {
      onNavigate({ page: 'settings', view: 'ordis' });
      return;
    }
    setActionNotice(
      L('请前往左侧「设置 → Ordis」配置模型与 API Key', 'Open Settings → Ordis to configure model & API key'),
    );
  }, [onOpenSettings, onNavigate, en]);

  const liveContext = useMemo(() => {
    if (!staticData) return null;
    return buildLiveAssistantContext(
      staticData,
      snapshot,
      world.status,
      lang,
      sharedPrices.snapshot?.rows,
      todosState.todos,
      ledgerData,
    );
  }, [staticData, snapshot, world.status, lang, sharedPrices.snapshot, todosState.todos, ledgerData]);

  // Build real-time Ambient Context (page, subView, focusedItem, sync freshness, Baro/world highlights, recent Ordis reaction)
  const ambientContext = useMemo<AssistantAmbientContext>(() => {
    const highlights: string[] = [];
    const nowMs = Date.now();
    const baroPresent = Boolean(
      world.status?.voidTraders?.some(t => {
        const act = Number(t.Activation?.$date?.$numberLong ?? 0);
        const exp = Number(t.Expiry?.$date?.$numberLong ?? 0);
        return act <= nowMs && exp > nowMs;
      }),
    );
    if (baroPresent) highlights.push("Baro Ki'Teer PRESENT");
    if (todosState.counts.triggeredNowCount > 0) {
      highlights.push(`${todosState.counts.triggeredNowCount} tactical Todo windows active now`);
    }

    const balances = buildAmbientBalancesFromCollection(snapshot, nowMs);
    void ambientEnvRevision;
    const recentCompanionUtterances = readRecentCompanionUtterances();
    const uiSelection = getLiveUiSelection();

    return {
      page: activePage,
      ...(activeSubView ? { subView: activeSubView } : {}),
      ...(focusedItem ? { focusedItem } : {}),
      inventorySync: {
        synced: Boolean(snapshot),
        capturedAt: snapshot?.capturedAt ?? null,
        complete: snapshot?.complete,
      },
      ...(balances ? { balances } : {}),
      ...(highlights.length > 0 ? { worldHighlights: highlights } : {}),
      recentReaction: liveReaction
        ? {
            kind: liveReaction.kind,
            delta: liveReaction.delta,
            comboCount: liveReaction.comboCount,
            partner: liveReaction.partner,
            atMs: liveReaction.createdAtMs,
          }
        : null,
      ...(recentCompanionUtterances.length > 0 ? { recentCompanionUtterances } : {}),
      ...(uiSelection ? { uiSelection } : {}),
    };
  }, [
    activePage,
    activeSubView,
    focusedItem,
    snapshot,
    world.status,
    todosState.counts.triggeredNowCount,
    liveReaction,
    ambientEnvRevision,
  ]);

  const starterCards = useMemo(
    () =>
      buildDynamicStarters({
        ambient: ambientContext,
        world: world.status,
        en,
        count: 3,
        seed: starterSeed,
      }),
    [ambientContext, world.status, en, starterSeed],
  );

  const activeModelContextLength = useMemo(() => {
    const target = activeProfile.model.trim().toLowerCase();
    if (!target || remoteModels.length === 0) return undefined;
    const matched = remoteModels.find(
      m => m.id.trim().toLowerCase() === target || m.label.trim().toLowerCase() === target,
    );
    return matched?.contextLength;
  }, [remoteModels, activeProfile.model]);

  async function refreshSessionList(expectedEpoch?: number, query?: string) {
    const epoch = expectedEpoch ?? sessionEpochRef.current;
    try {
      const list = await listAssistantSessions(accountScope, 50, query);
      if (sessionEpochRef.current === epoch) {
        setSessions(list);
      }
    } catch {
      // Ignore refresh failures
    }
  }

  const handleSearchSessions = useCallback(
    (query: string) => {
      const epoch = sessionEpochRef.current;
      const reqSeq = (searchReqSeqRef.current += 1);
      void listAssistantSessions(accountScope, 50, query || undefined)
        .then(list => {
          if (sessionEpochRef.current === epoch && searchReqSeqRef.current === reqSeq) {
            setSessions(list);
          }
        })
        .catch(() => {});
    },
    [accountScope],
  );

  function handleStartNewSession() {
    if (generating || sendingRef.current) return;
    sessionEpochRef.current += 1;
    draftCardPatchesRef.current.clear();
    turnImagesRef.current.clear();
    setSessionId(null);
    setSessionTitle('');
    setSessionCreatedAtMs(Date.now());
    setRollingSummary(null);
    setSummaryUptoSeq(0);
    setMessages([]);
    messageFeedbackRef.current = {};
    setMessageFeedback({});
    queuedFollowUpRef.current = '';
    setQueuedFollowUp('');
    steerPromptRef.current = null;
    setSessionBranches({});
    pendingForkSeqRef.current = null;
    setStreamingDraft(null);
    setActionNotice('');
    setStarterSeed(nextRandomSeed());
  }

  async function handleSelectSession(targetId: string) {
    if (generating || sendingRef.current) return;
    const epoch = (sessionEpochRef.current += 1);
    try {
      const detail = await loadAssistantSession(accountScope, targetId);
      if (!detail || sessionEpochRef.current !== epoch) return;
      draftCardPatchesRef.current.clear();
      turnImagesRef.current.clear();
      setSessionId(detail.id);
      setSessionTitle(detail.title);
      setSessionCreatedAtMs(detail.createdAtMs);
      setRollingSummary(detail.rollingSummary ?? null);
      setSummaryUptoSeq(detail.summaryUptoSeq ?? 0);
      setMessages(detail.messages);
      messageFeedbackRef.current = {};
      setMessageFeedback({});
      queuedFollowUpRef.current = '';
      setQueuedFollowUp('');
      steerPromptRef.current = null;
      setSessionBranches(loadSessionBranches(accountScope, detail.id));
      pendingForkSeqRef.current = null;
      setStreamingDraft(null);
      setActionNotice('');
      pinnedToBottomRef.current = true;
    } catch (err) {
      if (sessionEpochRef.current === epoch) {
        setActionNotice(err instanceof Error ? err.message : String(err));
      }
    }
  }

  const handleUpdateStreamingCard = useCallback(
    (cardId: string, patch: Partial<AssistantResultCard>) => {
      const existing = draftCardPatchesRef.current.get(cardId);
      draftCardPatchesRef.current.set(
        cardId,
        Object.assign({}, existing ?? {}, patch) as Partial<AssistantResultCard>,
      );
      setStreamingDraft(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          cards: prev.cards.map(c =>
            c.id === cardId ? ({ ...c, ...patch } as AssistantResultCard) : c,
          ),
        };
      });
    },
    [],
  );

  const handleUpdateMessageCard = useCallback(
    (messageId: string, cardId: string, patch: Partial<AssistantResultCard>) => {
      let updatedCards: AssistantResultCard[] | null = null;
      let updatedMsg: StoredUiMessage | null = null;
      let settledReceipt: ActionReceipt | null = null;
      const patchPhase = (patch as { executionPhase?: string }).executionPhase;
      const shouldRecordReceipt = patchPhase === 'completed' || patchPhase === 'cancelled';

      const nextMessages = messagesRef.current.map(m => {
        if (m.id !== messageId || !m.cards) return m;
        let settledCard: AssistantResultCard | null = null;
        updatedCards = m.cards.map(c => {
          if (c.id !== cardId) return c;
          const nextCard = { ...c, ...patch } as AssistantResultCard;
          if (shouldRecordReceipt) settledCard = nextCard;
          return nextCard;
        });
        if (settledCard) {
          settledReceipt = buildCardActionReceipt(settledCard, en);
        }
        const nextMemory = settledReceipt
          ? mergeActionReceiptIntoMemory(m.memory, settledReceipt)
          : m.memory;
        const nextMsg: StoredUiMessage = {
          ...m,
          cards: updatedCards,
          ...(nextMemory ? { memory: nextMemory } : {}),
        };
        updatedMsg = nextMsg;
        return nextMsg;
      });
      if (!updatedCards) return;
      messagesRef.current = nextMessages;
      const cardsToPersist = updatedCards;
      const receiptToPersist = settledReceipt;
      const messageToPersist = updatedMsg;
      setMessages(prev =>
        prev.map(m => {
          if (m.id !== messageId || !m.cards) return m;
          const nextCards = m.cards.map(c =>
            c.id === cardId ? ({ ...c, ...patch } as AssistantResultCard) : c,
          );
          const nextMemory = receiptToPersist
            ? mergeActionReceiptIntoMemory(m.memory, receiptToPersist)
            : m.memory;
          return {
            ...m,
            cards: nextCards,
            ...(nextMemory ? { memory: nextMemory } : {}),
          };
        }),
      );
      if (sessionId) {
        void updateAssistantMessageCards(accountScope, sessionId, messageId, cardsToPersist).catch(
          () => {},
        );
        if (receiptToPersist && messageToPersist) {
          const titleToSave =
            sessionTitle ||
            deriveSessionTitle(
              messagesRef.current[0]?.content ?? '',
              en ? 'New conversation' : '新对话',
            );
          void saveAssistantTurn(
            accountScope,
            {
              id: sessionId,
              title: titleToSave,
              ...(rollingSummary !== null ? { rollingSummary } : {}),
              ...(summaryUptoSeq > 0 ? { summaryUptoSeq } : {}),
              createdAtMs: sessionCreatedAtMs,
              updatedAtMs: Date.now(),
            },
            [messageToPersist],
          ).catch(() => {});
        }
      }
    },
    [accountScope, en, rollingSummary, sessionCreatedAtMs, sessionId, sessionTitle, summaryUptoSeq],
  );

  async function handleExportMarkdown() {
    if (messages.length === 0) return;
    const md = buildSessionMarkdownExport(sessionTitle, messages, en);
    const slugDate = new Date().toISOString().slice(0, 10);
    const safeName = (sessionTitle || 'ordis-chat')
      .replace(/[\\/:*?"<>|\s]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'ordis-chat';

    let downloaded = false;
    try {
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}-${slugDate}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      downloaded = true;
    } catch {
      // Fallback to clipboard only
    }

    let copied = false;
    try {
      await navigator.clipboard.writeText(md);
      copied = true;
    } catch {
      // Ignore clipboard error if download succeeded
    }

    if (downloaded && copied) {
      setActionNotice(L('已导出 Markdown 文件并复制到剪贴板', 'Exported Markdown & copied to clipboard'));
    } else if (downloaded) {
      setActionNotice(L('已导出 Markdown 文件', 'Exported Markdown file'));
    } else if (copied) {
      setActionNotice(L('已复制整段对话 Markdown 到剪贴板', 'Copied conversation Markdown to clipboard'));
    }
  }

  async function handleRenameSession(targetId: string, nextTitle: string) {
    const trimmed = nextTitle.trim();
    if (!trimmed) return;
    await renameAssistantSession(accountScope, targetId, trimmed);
    if (targetId === sessionId) setSessionTitle(trimmed);
    await refreshSessionList();
  }

  async function handleTogglePinSession(targetId: string, pinned: boolean) {
    await pinAssistantSession(accountScope, targetId, pinned);
    await refreshSessionList();
  }

  async function handleDeleteSession(targetId: string) {
    if (targetId === sessionId) {
      sessionEpochRef.current += 1;
      clearActiveHandoffSubscription();
      abortRef.current?.abort();
      abortRef.current = null;
      sendingRef.current = false;
      draftCardPatchesRef.current.clear();
      turnImagesRef.current.clear();
      setGenerating(false);
      setSessionId(null);
      setSessionTitle('');
      setSessionCreatedAtMs(Date.now());
      setRollingSummary(null);
      setSummaryUptoSeq(0);
      setMessages([]);
      setSessionBranches({});
      pendingForkSeqRef.current = null;
      messageFeedbackRef.current = {};
      setMessageFeedback({});
      queuedFollowUpRef.current = '';
      setQueuedFollowUp('');
      steerPromptRef.current = null;
      setStreamingDraft(null);
      setActionNotice('');
    }
    await deleteAssistantSession(accountScope, targetId);
    await refreshSessionList();
  }

  const updateQueuedFollowUp = useCallback((next: string) => {
    queuedFollowUpRef.current = next;
    setQueuedFollowUp(next);
  }, []);

  const handleMessageFeedback = useCallback(
    (messageId: string, kind: 'up' | 'down') => {
      if (messageFeedbackRef.current[messageId]) return;
      const nextMap: Record<string, 'up' | 'down'> = {
        ...messageFeedbackRef.current,
        [messageId]: kind,
      };
      messageFeedbackRef.current = nextMap;
      setMessageFeedback(nextMap);
      void recordOrdisEmotionEvent(accountScope, {
        type: kind === 'up' ? 'positive_feedback' : 'negative_feedback',
      })
        .then(next => {
          if (mountedRef.current) setEmotionState(next);
        })
        .catch(() => {});
    },
    [accountScope],
  );

  const abortActiveGenerationOrHandoff = useCallback((): boolean => {
    let abortedHandoff = false;
    if (activeHandoffIdRef.current) {
      const hid = activeHandoffIdRef.current;
      clearActiveHandoffSubscription();
      requestAbortLiveStreamHandoff(hid);
      sendingRef.current = false;
      setGenerating(false);
      setStreamingDraft(null);
      abortedHandoff = true;
    }
    abortRef.current?.abort();
    return abortedHandoff;
  }, [clearActiveHandoffSubscription]);

  function handleStop() {
    steerPromptRef.current = null;
    abortActiveGenerationOrHandoff();
  }

  const handleOpenWiki = useCallback(
    async (url: string) => {
      setActionNotice('');
      try {
        await hooks.openWikiUrl?.(url);
      } catch (err) {
        setActionNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [hooks],
  );

  const handleOpenTrade = useCallback(
    async (target: AssistantMarketTradeTarget) => {
      setActionNotice('');
      try {
        await hooks.openMarketTrade?.(target);
      } catch (err) {
        setActionNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [hooks],
  );

  const handleQuickNavigate = useCallback(
    async (target: AssistantNavigateTarget) => {
      setActionNotice('');
      try {
        await hooks.navigateApp?.(target);
      } catch (err) {
        setActionNotice(err instanceof Error ? err.message : String(err));
      }
    },
    [hooks],
  );

  const handleOpenExternal = useCallback(
    (url: string) => {
      if (!native && typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(url, '_blank', 'noopener,noreferrer');
        return;
      }
      void openReferenceUrl(url).catch(() => {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          void navigator.clipboard
            .writeText(url)
            .then(() => {
              setActionNotice(L(`该域名不在外链白名单中，已复制链接：${url}`, `Host not allowlisted; copied link: ${url}`));
            })
            .catch(() => {
              setActionNotice(L(`外部链接：${url}`, `External link: ${url}`));
            });
        } else {
          setActionNotice(L(`外部链接：${url}`, `External link: ${url}`));
        }
      });
    },
    [en],
  );

  const handleOpenHudFromCard = useCallback(async () => {
    setActionNotice('');
    if (!native) {
      setActionNotice(L('置顶 HUD 窗口仅在桌面版可用', 'Always-on-top HUD requires desktop app'));
      return;
    }
    try {
      await openTodoHud();
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : String(err));
    }
  }, [en]);

  const focusTodoInPanel = useCallback(() => {
    setActionNotice('');
    if (onNavigate) {
      onNavigate({ page: 'routine' });
      return;
    }
    void handleOpenHudFromCard();
  }, [onNavigate, handleOpenHudFromCard]);

  async function copyMessageMarkdown(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(curr => (curr === id ? null : curr)), 1600);
    } catch {
      // Ignore clipboard failures.
    }
  }

  const handleCaptureWarframeScreen = useCallback(async () => {
    if (generating || capturingScreen) return;
    if (pendingImages.length >= 2) {
      setActionNotice(L('单次最多附带 2 张配卡截图', 'Up to 2 screenshots per turn'));
      return;
    }
    if (!native) {
      setActionNotice(
        L(
          '游戏窗口一键截屏仅在桌面客户端可用；您可按 Ctrl+V 直接粘贴截图。',
          'One-click Warframe screen capture requires the desktop app; press Ctrl+V to paste a screenshot instead.',
        ),
      );
      return;
    }
    setCapturingScreen(true);
    setActionNotice('');
    try {
      const visionScope = readDesktopEnvironmentPrefs(
        activeProfile.agenticVisionConsent,
      ).visionConsent;
      if (visionScope === 'off') {
        setActionNotice(
          L(
            '当前已在「桌面环境感知 → 看屏协同与截图投喂范围」中关闭主动截屏；请在设置中开启范围，或直接按 Ctrl+V 粘贴截图。',
            'Screen capture is set to Off under Desktop Environment Perception; enable a capture scope in Settings or press Ctrl+V to paste a screenshot.',
          ),
        );
        return;
      }
      if (visionScope === 'active_window') {
        const authRes = await invoke<{
          ok?: boolean;
          mimeType?: string;
          dataUrl?: string;
          dataBase64?: string;
          width?: number;
          height?: number;
          error?: string;
        }>('capture_authorized_window_image', { scopeMode: 'active_foreground' });
        if (!authRes || authRes.ok === false || (!authRes.dataUrl && !authRes.dataBase64)) {
          setActionNotice(
            authRes?.error ||
              L(
                '未能捕获当前前景窗口画面，请确认目标窗口未最小化。',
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
          id: `win-cap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: `window-${authRes.width ?? 0}x${authRes.height ?? 0}.${mime.includes('jpeg') ? 'jpg' : 'png'}`,
          mimeType: mime,
          dataUrl,
        };
        setPendingImages(prev => [...prev, attachment].slice(0, 2));
        setActionNotice(
          L('已捕获当前前景窗口画面并附带到输入框，可直接提问或发送识别。', 'Captured active window into composer.'),
        );
        setTimeout(() => composerRef.current?.focus(), 30);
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
        setActionNotice(
          res?.error ||
            L(
              '未检测到正在运行的 Warframe 窗口，请确认游戏已打开后再截屏。',
              'Warframe window not detected. Make sure the game is running and try again.',
            ),
        );
        return;
      }
      const mime = res.mime && res.mime.startsWith('image/') ? res.mime : 'image/png';
      const dataUrl = res.dataBase64.startsWith('data:')
        ? res.dataBase64
        : `data:${mime};base64,${res.dataBase64}`;
      const attachment: AssistantImageAttachment = {
        id: `wf-cap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: `warframe-${res.width ?? 0}x${res.height ?? 0}.${mime.includes('jpeg') ? 'jpg' : 'png'}`,
        mimeType: mime,
        dataUrl,
      };
      setPendingImages(prev => [...prev, attachment].slice(0, 2));
      setActionNotice(
        L('已捕获 Warframe 画面并附带到输入框，可直接提问或发送识别。', 'Captured Warframe screen into composer.'),
      );
      setTimeout(() => composerRef.current?.focus(), 30);
    } catch (err) {
      setActionNotice(
        err instanceof Error
          ? err.message
          : L('捕获 Warframe 窗口失败，请确认游戏未最小化。', 'Failed to capture Warframe window.'),
      );
    } finally {
      setCapturingScreen(false);
    }
  }, [generating, capturingScreen, pendingImages.length, activeProfile.agenticVisionConsent, en]);

  const handleAttachImages = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).filter(f => f.type.startsWith('image/'));
      if (list.length === 0) return;
      const room = Math.max(0, 2 - pendingImages.length);
      if (room === 0) {
        setActionNotice(L('单次最多附带 2 张配卡截图', 'Up to 2 screenshots per turn'));
        return;
      }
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
          setActionNotice(err instanceof Error ? err.message : String(err));
        }
      }
      if (added.length > 0) {
        setPendingImages(prev => [...prev, ...added].slice(0, 2));
      }
    },
    [pendingImages.length, en],
  );

  const handleAddFavoritesFromCard = useCallback(
    async (itemIds: string[]) => {
      if (itemIds.length === 0) return;
      if (!hooks.setFavorite) {
        throw new Error(L('收藏同步当前不可用', 'Favorite sync is unavailable'));
      }
      let failedCount = 0;
      let firstErr: unknown = null;
      for (const id of itemIds) {
        try {
          await hooks.setFavorite(id, true);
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
        setActionNotice(msg);
        throw firstErr instanceof Error ? firstErr : new Error(msg);
      }
    },
    [hooks, en],
  );

  const sendPrompt = useCallback(
    async (
      rawText: string,
      options?: {
        baseHistory?: StoredUiMessage[];
        reuseSessionId?: string | null;
        images?: readonly AssistantImageAttachment[];
        overrideRollingSummary?: string | null;
        overrideSummaryUptoSeq?: number;
        voiceInitiated?: boolean;
        paralinguisticCue?: ParalinguisticCue | null;
      },
    ) => {
      const attachedImages = options?.images ?? pendingImages;
      const trimmedInput = rawText.trim();
      const prompt =
        trimmedInput ||
        (attachedImages.length > 0
          ? L(
              '请识别截图里的装备与全部 MOD / 赋能，生成可视化配卡并核对我的库存与缺口。',
              'Identify the equipment and all Mods/Arcanes in this screenshot, render a visual loadout card, and reconcile with my inventory.',
            )
          : '');
      if ((!prompt && attachedImages.length === 0) || sendingRef.current) return;

      clearActiveHandoffSubscription();
      stopOrdisSpeech();
      setSpeakingMsgId(null);

      sendingRef.current = true;
      const turnEpoch = (sessionEpochRef.current += 1);
      const turnScope = accountScope;

      let controller: AbortController | null = null;
      let completedNormally = false;

      try {
        let ctx = liveContext;
        if (!ctx) {
          setLoadingContext(true);
          try {
            const data = await loadAssistantStaticData();
            if (sessionEpochRef.current !== turnEpoch || loadedScopeRef.current !== turnScope) {
              return;
            }
            setStaticData(data);
            ctx = buildLiveAssistantContext(
              data,
              snapshot,
              world.status,
              lang,
              sharedPrices.snapshot?.rows,
              todosState.todos,
              ledgerData,
            );
          } catch (err) {
            if (sessionEpochRef.current === turnEpoch) {
              setContextError(err instanceof Error ? err.message : String(err));
            }
            return;
          } finally {
            setLoadingContext(false);
          }
        }

        const historyBase = options?.baseHistory ?? messagesRef.current;
        const nowMs = Date.now();
        const activeSessId =
          options?.reuseSessionId !== undefined
            ? options.reuseSessionId || createSessionId()
            : sessionId || createSessionId();
        const activeSessTitle =
          historyBase.length === 0 || !sessionTitle
            ? deriveSessionTitle(prompt, L('新对话', 'New conversation'))
            : sessionTitle;
        const createdAt = historyBase.length === 0 ? nowMs : sessionCreatedAtMs;

        if (!sessionId || options?.reuseSessionId === null) {
          setSessionId(activeSessId);
          setSessionTitle(activeSessTitle);
          setSessionCreatedAtMs(createdAt);
        } else if (historyBase.length === 0) {
          setSessionTitle(activeSessTitle);
        }

        const nextSeq =
          historyBase.length > 0 ? Math.max(...historyBase.map(m => m.seq)) + 1 : 1;
        const displayPrompt =
          attachedImages.length > 0
            ? `${prompt}\n[${L(`已附带 ${attachedImages.length} 张配卡截图`, `Attached ${attachedImages.length} image(s)`)}]`
            : prompt;
        const userMsg: StoredUiMessage = {
          id: `u-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
          seq: nextSeq,
          role: 'user',
          content: displayPrompt,
          createdAtMs: nowMs,
        };
        if (attachedImages.length > 0) {
          turnImagesRef.current.set(userMsg.id, [...attachedImages]);
        }

        const effectiveRollingSummary =
          options?.overrideRollingSummary !== undefined
            ? options.overrideRollingSummary
            : rollingSummary;
        const effectiveSummaryUptoSeq =
          options?.overrideSummaryUptoSeq !== undefined
            ? options.overrideSummaryUptoSeq
            : summaryUptoSeq;

        let nextRollingSummary = effectiveRollingSummary;
        let nextSummaryUptoSeq = effectiveSummaryUptoSeq;

        const draftId = `a-${nowMs + 1}-${Math.random().toString(36).slice(2, 7)}`;
        draftCardPatchesRef.current.clear();
        pinnedToBottomRef.current = true;
        setShowScrollBottom(false);
        setMessages([...historyBase, userMsg]);
        composerRef.current?.clear();
        setPendingImages([]);
        setGenerating(true);
        setActionNotice('');
        setStreamingDraft({
          id: draftId,
          content: '',
          reasoning: '',
          tools: [],
          cards: [],
        });

        controller = new AbortController();
        abortRef.current = controller;
        const activeAbortSignal = controller.signal;

        const orchestrator = createOrdisTurnStreamOrchestrator({
          lang: en ? 'en' : 'zh',
          abortSignal: activeAbortSignal,
          isCurrent: () => sessionEpochRef.current === turnEpoch,
          getVoicePrefs: () => voicePrefsRef.current,
          getDraftCardPatches: () => draftCardPatchesRef.current,
          voiceInitiated: options?.voiceInitiated,
          onFlush: snap => {
            setStreamingDraft({
              id: draftId,
              content: snap.text,
              reasoning: snap.reasoning,
              tools: snap.tools,
              cards: snap.cards,
            });
          },
          onSpeechStart: () => {
            setSpeakingMsgId(draftId);
          },
          onSpeechClear: () => {
            setSpeakingMsgId(prev => (prev === draftId ? null : prev));
          },
        });

        try {
          const recentHistoryQueries = historyBase
            .filter(m => m.role === 'user' && typeof m.content === 'string')
            .map(m => m.content)
            .slice(-12);
          const unified = await executeUnifiedOrdisTurn({
            config: activeProfile,
            profileId: activeProfile.id,
            accountScope,
            hasSavedKey,
            lang,
            persona: configStore.persona,
            ambient: ambientContext,
            history: historyBase,
            newUserPrompt: options?.paralinguisticCue
              ? `[Operator Vocal Tone: ${options.paralinguisticCue}]\n${prompt}`
              : prompt,
            rollingSummary: effectiveRollingSummary,
            summaryUptoSeq: effectiveSummaryUptoSeq,
            attachedImages,
            contextLength: activeModelContextLength,
            existingCtx: ctx,
            staticData,
            collection: snapshot,
            worldStatus: world.status,
            marketRows: sharedPrices.snapshot?.rows,
            todos: todosState.todos,
            favorites: snapshot?.favorites,
            recentQueries: recentHistoryQueries,
            ledger: ledgerData,
            hooks,
            abortSignal: controller.signal,
            ...orchestrator.callbacks,
          });

          const response = unified.response;
          nextRollingSummary = unified.rollingSummary;
          nextSummaryUptoSeq = unified.summaryUptoSeq;
          if (unified.rollingSummary !== effectiveRollingSummary) {
            setRollingSummary(unified.rollingSummary);
          }
          if (unified.summaryUptoSeq !== effectiveSummaryUptoSeq) {
            setSummaryUptoSeq(unified.summaryUptoSeq);
          }
          setScopeMemories(unified.relevantMemories);
          setScopeHabitSignals(unified.habitProfile.signals);

          orchestrator.clearTimers();
          const finalSnap = orchestrator.getSnapshot();
          const doneAt = Date.now();
          const finalCards = orchestrator.applyFinalCardPatches(response.cards);
          const finalMemory: TurnWorkingMemory | undefined = mergeSettledCardReceiptsIntoMemory(
            response.memory,
            finalCards,
            en,
            doneAt,
          );
          const assistantMsg: StoredUiMessage = {
            id: draftId,
            seq: nextSeq + 1,
            role: 'assistant',
            content:
              response.text ||
              (finalCards.length > 0
                ? L('已为你检索并整理以下战术结果：', 'Here are the tactical results from local engines:')
                : L('（模型未返回文本内容）', '(Model returned an empty response)')),
            ...(response.reasoning ? { reasoning: response.reasoning } : {}),
            ...(finalSnap.tools.length > 0 ? { tools: finalSnap.tools } : {}),
            ...(finalCards.length > 0 ? { cards: finalCards } : {}),
            ...(finalMemory ? { memory: finalMemory } : {}),
            ...(response.followUps.length > 0 ? { followUps: response.followUps } : {}),
            telemetry: response.telemetry,
            elapsedMs: response.telemetry.totalDurationMs,
            ...(controller.signal.aborted ? { stopped: true } : {}),
            ...(response.hitStepLimit ? { hitStepLimit: true } : {}),
            createdAtMs: doneAt,
          };

          if (sessionEpochRef.current === turnEpoch) {
            draftCardPatchesRef.current.clear();
            const completedMessages = [...historyBase, userMsg, assistantMsg];
            messagesRef.current = completedMessages;
            setMessages(completedMessages);
            setStreamingDraft(null);
            setLastCompletedAt(doneAt);
            setEmotionState(unified.emotionState);
            completedNormally = !controller.signal.aborted;

            const forkSeq = pendingForkSeqRef.current;
            if (forkSeq !== null) {
              pendingForkSeqRef.current = null;
              const nextBranches = commitActiveBranchTail(
                sessionBranchesRef.current,
                completedMessages,
                forkSeq,
                { appendNew: true, nowMs: doneAt },
              );
              setSessionBranches(nextBranches);
              saveSessionBranches(turnScope, activeSessId, nextBranches);
            } else if (Object.keys(sessionBranchesRef.current).length > 0) {
              let updatedBranches = sessionBranchesRef.current;
              for (const k of Object.keys(updatedBranches)) {
                const fSeq = Number(k);
                if (Number.isFinite(fSeq)) {
                  updatedBranches = commitActiveBranchTail(updatedBranches, completedMessages, fSeq, {
                    appendNew: false,
                    nowMs: doneAt,
                  });
                }
              }
              setSessionBranches(updatedBranches);
              saveSessionBranches(turnScope, activeSessId, updatedBranches);
            }

            const vp = voicePrefsRef.current;
            const takenSpeech = orchestrator.takeActiveStreamer();
            if (takenSpeech.streamer) {
              const activeStreamer = takenSpeech.streamer;
              if (activeAbortSignal.aborted) {
                activeStreamer.cancel();
                setSpeakingMsgId(prev => (prev === assistantMsg.id ? null : prev));
              } else {
                void activeStreamer
                  .finish()
                  .catch(() => {})
                  .finally(() => {
                    setSpeakingMsgId(prev => (prev === assistantMsg.id ? null : prev));
                  });
              }
            } else if (
              !takenSpeech.started &&
              vp.ttsEnabled &&
              vp.ttsAutoReadReplies &&
              !activeAbortSignal.aborted &&
              assistantMsg.content.trim()
            ) {
              setSpeakingMsgId(assistantMsg.id);
              void speakOrdisText(assistantMsg.content, vp, en ? 'en' : 'zh')
                .catch(() => {})
                .finally(() => {
                  setSpeakingMsgId(prev => (prev === assistantMsg.id ? null : prev));
                });
            }

            void saveAssistantTurn(
              turnScope,
              {
                id: activeSessId,
                title: activeSessTitle,
                ...(nextRollingSummary !== null ? { rollingSummary: nextRollingSummary } : {}),
                ...(nextSummaryUptoSeq > 0 ? { summaryUptoSeq: nextSummaryUptoSeq } : {}),
                createdAtMs: createdAt,
                updatedAtMs: doneAt,
              },
              [userMsg, assistantMsg],
            )
              .then(() => {
                if (sessionEpochRef.current === turnEpoch) {
                  return refreshSessionList(turnEpoch);
                }
              })
              .catch(() => {});
          }
        } catch (err) {
          orchestrator.cancelSpeech();
          const finalSnap = orchestrator.getSnapshot();
          const doneAt = Date.now();
          const stillCurrent = sessionEpochRef.current === turnEpoch;

          if (controller.signal.aborted || isAbortError(err)) {
            const finalCards = finalSnap.cards;
            const partialMsg: StoredUiMessage = {
              id: draftId,
              seq: nextSeq + 1,
              role: 'assistant',
              content:
                finalSnap.text.trim() ||
                L('已停止本次生成。', 'Generation stopped.'),
              ...(finalSnap.reasoning.trim() ? { reasoning: finalSnap.reasoning.trim() } : {}),
              ...(finalSnap.tools.length > 0 ? { tools: finalSnap.tools } : {}),
              ...(finalCards.length > 0 ? { cards: finalCards } : {}),
              stopped: true,
              createdAtMs: doneAt,
            };
            if (stillCurrent) {
              draftCardPatchesRef.current.clear();
              const stoppedMessages = [...historyBase, userMsg, partialMsg];
              messagesRef.current = stoppedMessages;
              setMessages(stoppedMessages);
              setStreamingDraft(null);

              void saveAssistantTurn(
                turnScope,
                {
                  id: activeSessId,
                  title: activeSessTitle,
                  ...(nextRollingSummary !== null ? { rollingSummary: nextRollingSummary } : {}),
                  ...(nextSummaryUptoSeq > 0 ? { summaryUptoSeq: nextSummaryUptoSeq } : {}),
                  createdAtMs: createdAt,
                  updatedAtMs: doneAt,
                },
                [userMsg, partialMsg],
              )
                .then(() => {
                  if (sessionEpochRef.current === turnEpoch) {
                    return refreshSessionList(turnEpoch);
                  }
                })
                .catch(() => {});
            }
          } else if (stillCurrent) {
            const finalCards = finalSnap.cards;
            draftCardPatchesRef.current.clear();
            const classified = classifyAssistantError(err, {
              isLocalEndpoint,
            });
            const partialText = finalSnap.text.trim();
            const partialReasoning = finalSnap.reasoning.trim();
            const errCards = finalCards.filter(c => {
              if ('executionPhase' in c && c.executionPhase) return true;
              return partialText.length > 0 && c.kind !== 'daily_priority' && !(c.kind === 'todo_action' && c.action === 'list');
            });
            const errDetail = en ? classified.detailEn : classified.detailZh;
            const errMsg: StoredUiMessage = {
              id: draftId,
              seq: nextSeq + 1,
              role: 'assistant',
              content: partialText || errDetail,
              ...(partialReasoning ? { reasoning: partialReasoning } : {}),
              ...(errCards.length > 0 ? { cards: errCards } : {}),
              error: true,
              errorInfo: classified,
              ...(finalSnap.tools.length > 0 ? { tools: finalSnap.tools } : {}),
              createdAtMs: doneAt,
            };
            setMessages(prev => [...prev, errMsg]);
            setStreamingDraft(null);
            if (errCards.length > 0 || finalSnap.tools.length > 0 || partialText.length > 0) {
              void saveAssistantTurn(
                turnScope,
                {
                  id: activeSessId,
                  title: activeSessTitle,
                  ...(nextRollingSummary !== null ? { rollingSummary: nextRollingSummary } : {}),
                  ...(nextSummaryUptoSeq > 0 ? { summaryUptoSeq: nextSummaryUptoSeq } : {}),
                  createdAtMs: createdAt,
                  updatedAtMs: doneAt,
                },
                [userMsg, errMsg],
              )
                .then(() => {
                  if (sessionEpochRef.current === turnEpoch) {
                    return refreshSessionList(turnEpoch);
                  }
                })
                .catch(() => {});
            }
          }
        } finally {
          orchestrator.dispose();
        }
      } finally {
        const isCurrentEpoch = sessionEpochRef.current === turnEpoch;
        if (isCurrentEpoch) {
          sendingRef.current = false;
        }
        if (controller && abortRef.current === controller) {
          abortRef.current = null;
          setGenerating(false);
        }
        if (isCurrentEpoch && mountedRef.current) {
          const pendingSteer = steerPromptRef.current?.trim() ?? '';
          if (pendingSteer) {
            steerPromptRef.current = null;
            setTimeout(() => {
              if (mountedRef.current) void sendPromptRef.current(pendingSteer);
            }, 0);
          } else if (completedNormally && queuedFollowUpRef.current.trim()) {
            const nextQueued = queuedFollowUpRef.current.trim();
            updateQueuedFollowUp('');
            setTimeout(() => {
              if (mountedRef.current) void sendPromptRef.current(nextQueued);
            }, 0);
          }
        }
      }
    },
    [
      generating,
      validation,
      en,
      liveContext,
      snapshot,
      world.status,
      lang,
      sharedPrices.snapshot,
      todosState.todos,
      ledgerData,
      messages,
      sessionId,
      sessionTitle,
      sessionCreatedAtMs,
      rollingSummary,
      summaryUptoSeq,
      activeModelContextLength,
      activeProfile,
      hasSavedKey,
      configStore.persona,
      ambientContext,
      hooks,
      accountScope,
      isLocalEndpoint,
      pendingImages,
      openOrdisSettings,
      updateQueuedFollowUp,
    ],
  );
  const sendPromptRef = useRef(sendPrompt);
  sendPromptRef.current = sendPrompt;

  const handleEnqueueFollowUp = useCallback(
    (rawText: string) => {
      const clean = rawText.trim();
      if (!clean) return;
      updateQueuedFollowUp(clean);
      composerRef.current?.clear();
    },
    [updateQueuedFollowUp],
  );

  const handleSteerWithQueued = useCallback(() => {
    const next = queuedFollowUpRef.current.trim();
    if (!next) return;
    updateQueuedFollowUp('');
    if (activeHandoffIdRef.current) {
      steerPromptRef.current = null;
      abortActiveGenerationOrHandoff();
      void sendPromptRef.current(next);
    } else if (generating || sendingRef.current) {
      steerPromptRef.current = next;
      abortRef.current?.abort();
    } else {
      void sendPromptRef.current(next);
    }
  }, [abortActiveGenerationOrHandoff, generating, updateQueuedFollowUp]);

  const handleSubmitOrQueuePrompt = useCallback(
    (promptText: string) => {
      const clean = promptText.trim();
      if (!clean) return;
      if (generating || sendingRef.current) {
        updateQueuedFollowUp(clean);
      } else {
        void sendPromptRef.current(clean);
      }
    },
    [generating, updateQueuedFollowUp],
  );

  // Explicitly load & switch to a handed-off session from Floating Ordis even if another session is active.
  useEffect(() => {
    if (!open) return;

    const hasNewRequested =
      Boolean(requestedSession?.sessionId) &&
      requestedSession?.key !== consumedRequestedSessionKeyRef.current;
    if (hasNewRequested && requestedSession) {
      consumedRequestedSessionKeyRef.current = requestedSession.key;
      onConsumeRequestedSession?.();
    }

    const handoff: LiveStreamHandoffSnapshot | null = consumeActiveLiveStreamHandoff(accountScope);
    const targetId = (requestedSession?.sessionId?.trim() || handoff?.sessionId || '').trim();
    if (!hasNewRequested && !handoff) {
      return;
    }
    if (!targetId) return;

    clearActiveHandoffSubscription();
    abortRef.current?.abort();
    abortRef.current = null;
    const isLiveHandoff = Boolean(handoff && handoff.status === 'streaming');
    sendingRef.current = isLiveHandoff;
    setGenerating(isLiveHandoff);
    const epoch = (sessionEpochRef.current += 1);
    if (targetId !== sessionId) {
      setMessages([]);
      setRollingSummary(null);
      setSummaryUptoSeq(0);
      setSessionBranches({});
      pendingForkSeqRef.current = null;
    }

    if (isLiveHandoff && handoff) {
      activeHandoffIdRef.current = handoff.handoffId;
      setStreamingDraft({
        id: `handoff-a-${handoff.handoffId}`,
        content: handoff.assistantContent,
        reasoning: handoff.reasoningContent,
        tools: handoff.tools,
        cards: handoff.cards,
      });
      handoffUnsubRef.current = subscribeLiveStreamHandoff(handoff.handoffId, snap => {
        if (!mountedRef.current || sessionEpochRef.current !== epoch) return;
        if (snap.status === 'streaming') {
          setStreamingDraft({
            id: `handoff-a-${snap.handoffId}`,
            content: snap.assistantContent,
            reasoning: snap.reasoningContent,
            tools: snap.tools,
            cards: snap.cards,
          });
          return;
        }
        clearActiveHandoffSubscription();
        sendingRef.current = false;
        setGenerating(false);
        setStreamingDraft(null);
        setLastCompletedAt(Date.now());
        const hasErrorDetail = snap.status === 'error' && Boolean(snap.errorDetail?.trim());
        if (snap.assistantContent.trim().length > 0 || snap.cards.length > 0 || hasErrorDetail) {
          setMessages(prev => {
            const nextSeq = prev.length > 0 ? Math.max(...prev.map(m => m.seq)) + 1 : 2;
            return [
              ...prev,
              {
                id: `handoff-done-${snap.handoffId}`,
                seq: nextSeq,
                role: 'assistant',
                content: snap.assistantContent || (snap.errorDetail ?? ''),
                ...(snap.reasoningContent ? { reasoning: snap.reasoningContent } : {}),
                ...(snap.tools.length > 0 ? { tools: snap.tools } : {}),
                ...(snap.cards.length > 0 ? { cards: snap.cards } : {}),
                ...(snap.status === 'aborted' ? { stopped: true } : {}),
                ...(snap.status === 'error' ? { error: true } : {}),
                createdAtMs: Date.now(),
              },
            ];
          });
        }
        setTimeout(() => {
          if (!mountedRef.current || sessionEpochRef.current !== epoch) return;
          void loadAssistantSession(accountScope, snap.sessionId)
            .then(settledDetail => {
              if (!mountedRef.current || !settledDetail || sessionEpochRef.current !== epoch) return;
              if (settledDetail.messages.length > 0) {
                setMessages(prev =>
                  settledDetail.messages.length >= prev.length ? settledDetail.messages : prev,
                );
                setSessionTitle(settledDetail.title);
                setRollingSummary(settledDetail.rollingSummary ?? null);
                setSummaryUptoSeq(settledDetail.summaryUptoSeq ?? 0);
              }
              void refreshSessionList(epoch);
            })
            .catch(() => {});
        }, 120);
        const queuedAfterHandoff = queuedFollowUpRef.current.trim();
        if (queuedAfterHandoff && snap.status !== 'aborted') {
          updateQueuedFollowUp('');
          void sendPromptRef.current(queuedAfterHandoff);
        }
      });
    }

    void loadAssistantSession(accountScope, targetId)
      .then(detail => {
        if (!mountedRef.current || sessionEpochRef.current !== epoch) return;
        draftCardPatchesRef.current.clear();
        turnImagesRef.current.clear();
        if (detail) {
          setSessionId(detail.id);
          setSessionTitle(detail.title);
          setSessionCreatedAtMs(detail.createdAtMs);
          setRollingSummary(detail.rollingSummary ?? null);
          setSummaryUptoSeq(detail.summaryUptoSeq ?? 0);
          const loadedMsgs = [...detail.messages];
          if (
            isLiveHandoff &&
            handoff &&
            handoff.userPrompt.trim() &&
            loadedMsgs.at(-1)?.role !== 'user'
          ) {
            const nextSeq = loadedMsgs.length > 0 ? Math.max(...loadedMsgs.map(m => m.seq)) + 1 : 1;
            loadedMsgs.push({
              id: `handoff-u-${handoff.handoffId}`,
              seq: nextSeq,
              role: 'user',
              content: handoff.userPrompt,
              createdAtMs: handoff.startedAtMs,
            });
          }
          setMessages(prev =>
            activeHandoffIdRef.current === null && prev.some(m => m.id.startsWith('handoff-done-')) && loadedMsgs.length < prev.length
              ? prev
              : loadedMsgs,
          );
          setSessionBranches(loadSessionBranches(accountScope, detail.id));
        } else if (isLiveHandoff && handoff) {
          setSessionId(handoff.sessionId);
          setSessionTitle(deriveSessionTitle(handoff.userPrompt, L('桌面对话', 'Desktop Chat')));
          setSessionCreatedAtMs(handoff.startedAtMs);
          setRollingSummary(null);
          setSummaryUptoSeq(0);
          setSessionBranches({});
          const userMsg: StoredUiMessage = {
            id: `handoff-u-${handoff.handoffId}`,
            seq: 1,
            role: 'user',
            content: handoff.userPrompt,
            createdAtMs: handoff.startedAtMs,
          };
          setMessages(prev => {
            const doneEntry = prev.find(m => m.id === `handoff-done-${handoff.handoffId}`);
            return doneEntry ? [userMsg, doneEntry] : [userMsg];
          });
        }
        messageFeedbackRef.current = {};
        setMessageFeedback({});
        queuedFollowUpRef.current = '';
        setQueuedFollowUp('');
        steerPromptRef.current = null;
        pendingForkSeqRef.current = null;
        if (!isLiveHandoff) {
          setStreamingDraft(null);
        }
        setActionNotice('');
        pinnedToBottomRef.current = true;
        void refreshSessionList(epoch);
      })
      .catch(() => {});
  }, [open, accountScope, requestedSession, onConsumeRequestedSession, clearActiveHandoffSubscription]);

  // Consume external prompt requests from Floating Ordis quick-ask, reaction CTAs, or ItemDetails.
  useEffect(() => {
    if (!open || !keyChecked || !queuedPrompt || queuedPrompt.id === consumedPromptIdRef.current) {
      return;
    }
    consumedPromptIdRef.current = queuedPrompt.id;
    onConsumeQueuedPrompt?.();
    if (queuedPrompt.autoSend && !generating) {
      void sendPrompt(queuedPrompt.prompt, {
        ...(queuedPrompt.images?.length ? { images: queuedPrompt.images } : {}),
      });
    } else {
      composerRef.current?.setText(queuedPrompt.prompt);
      if (queuedPrompt.images?.length) {
        setPendingImages(queuedPrompt.images.slice(0, 2));
      }
      setTimeout(() => composerRef.current?.focus(), 60);
    }
  }, [open, keyChecked, queuedPrompt, onConsumeQueuedPrompt, generating, sendPrompt]);

  async function handleRegenerateLast() {
    if (generating || sendingRef.current || messages.length === 0) return;
    const lastUserIdx = [...messages].reverse().findIndex(m => m.role === 'user');
    if (lastUserIdx < 0) return;
    const actualIdx = messages.length - 1 - lastUserIdx;
    const targetUserMsg = messages[actualIdx];
    const prevImages = turnImagesRef.current.get(targetUserMsg.id);
    const userPrompt = stripAttachedImageBadge(targetUserMsg.content);
    const truncated = messages.slice(0, actualIdx);
    const shouldResetSummary = targetUserMsg.seq <= summaryUptoSeq;
    const epoch = sessionEpochRef.current;

    // Preserve previous branch non-destructively before truncating for regenerate.
    const preserved = pruneSessionBranchesFrom(
      snapshotBranchBeforeFork(sessionBranchesRef.current, messages, targetUserMsg.seq),
      targetUserMsg.seq,
      { preserveForkSeq: targetUserMsg.seq },
    );
    sessionBranchesRef.current = preserved;
    setSessionBranches(preserved);
    if (sessionId) saveSessionBranches(accountScope, sessionId, preserved);
    pendingForkSeqRef.current = targetUserMsg.seq;

    sendingRef.current = true;
    try {
      if (sessionId) {
        await truncateAssistantSessionFrom(accountScope, sessionId, targetUserMsg.seq, {
          preserveForkSeq: targetUserMsg.seq,
        }).catch(() => {});
      }
      if (sessionEpochRef.current !== epoch) return;
      if (shouldResetSummary) {
        setRollingSummary(null);
        setSummaryUptoSeq(0);
      }
    } finally {
      if (sessionEpochRef.current === epoch) {
        sendingRef.current = false;
      }
    }
    if (sessionEpochRef.current !== epoch) return;
    void sendPromptRef.current(userPrompt, {
      baseHistory: truncated,
      reuseSessionId: sessionId,
      ...(shouldResetSummary
        ? { overrideRollingSummary: null, overrideSummaryUptoSeq: 0 }
        : {}),
      ...(prevImages?.length ? { images: prevImages } : {}),
    });
  }

  async function handleEditAndResend(msg: StoredUiMessage) {
    if (generating || sendingRef.current) return;
    const idx = messages.findIndex(m => m.id === msg.id);
    if (idx < 0) return;
    const prevImages = turnImagesRef.current.get(msg.id);
    const truncated = messages.slice(0, idx);
    const shouldResetSummary = msg.seq <= summaryUptoSeq;
    const epoch = sessionEpochRef.current;

    // Preserve previous branch non-destructively instead of deleting history!
    const preserved = pruneSessionBranchesFrom(
      snapshotBranchBeforeFork(sessionBranchesRef.current, messages, msg.seq),
      msg.seq,
      { preserveForkSeq: msg.seq },
    );
    sessionBranchesRef.current = preserved;
    setSessionBranches(preserved);
    if (sessionId) saveSessionBranches(accountScope, sessionId, preserved);
    pendingForkSeqRef.current = msg.seq;

    sendingRef.current = true;
    try {
      if (sessionId) {
        await truncateAssistantSessionFrom(accountScope, sessionId, msg.seq, {
          preserveForkSeq: msg.seq,
        }).catch(() => {});
        void refreshSessionList(epoch);
      }
      if (sessionEpochRef.current !== epoch) return;
      if (shouldResetSummary) {
        setRollingSummary(null);
        setSummaryUptoSeq(0);
      }
      setMessages(truncated);
      composerRef.current?.setText(stripAttachedImageBadge(msg.content));
      if (prevImages?.length) {
        setPendingImages(prevImages.slice(0, 2));
      }
      setTimeout(() => composerRef.current?.focus(), 30);
    } finally {
      if (sessionEpochRef.current === epoch) {
        sendingRef.current = false;
      }
    }
  }

  async function handleSwitchBranch(forkSeq: number, targetIndex: number) {
    if (generating || sendingRef.current) return;
    sendingRef.current = true;
    const epoch = sessionEpochRef.current;
    try {
      const switched = selectBranchAtFork(sessionBranchesRef.current, messagesRef.current, forkSeq, targetIndex);
      const prunedBranches = pruneSessionBranchesFrom(switched.map, forkSeq, {
        preserveForkSeq: forkSeq,
      });
      const preserveSummary = summaryUptoSeq > 0 && forkSeq > summaryUptoSeq;
      const nextRollingSummary = preserveSummary ? rollingSummary : null;
      const nextSummaryUptoSeq = preserveSummary ? summaryUptoSeq : 0;
      sessionBranchesRef.current = prunedBranches;
      setSessionBranches(prunedBranches);
      setMessages(switched.messages);
      if (!preserveSummary && (rollingSummary !== null || summaryUptoSeq !== 0)) {
        setRollingSummary(null);
        setSummaryUptoSeq(0);
      }
      pendingForkSeqRef.current = null;
      if (sessionId) {
        saveSessionBranches(accountScope, sessionId, prunedBranches);
        try {
          await truncateAssistantSessionFrom(accountScope, sessionId, forkSeq, {
            preserveForkSeq: forkSeq,
          });
          if (sessionEpochRef.current !== epoch) return;
          const tailToPersist = switched.messages.filter(m => m.seq >= forkSeq);
          if (tailToPersist.length > 0) {
            await saveAssistantTurn(
              accountScope,
              {
                id: sessionId,
                title: sessionTitle || deriveSessionTitle(switched.messages[0]?.content ?? '', L('新对话', 'New conversation')),
                rollingSummary: nextRollingSummary,
                summaryUptoSeq: nextSummaryUptoSeq,
                createdAtMs: sessionCreatedAtMs,
                updatedAtMs: Date.now(),
              },
              tailToPersist,
            );
          }
        } catch {
          // Keep local UI branch switch intact
        }
      }
    } finally {
      if (sessionEpochRef.current === epoch) {
        sendingRef.current = false;
      }
    }
  }

  function handleMessagesScroll() {
    const node = listRef.current;
    if (!node) return;
    const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
    const pinned = distance < 52;
    pinnedToBottomRef.current = pinned;
    setShowScrollBottom(!pinned && node.scrollHeight > node.clientHeight + 120);
  }

  function scrollToBottom() {
    const node = listRef.current;
    if (!node) return;
    pinnedToBottomRef.current = true;
    setShowScrollBottom(false);
    node.scrollTo({ top: node.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
  }

  const presetShortName = activePreset
    ? (en ? activePreset.nameEn : activePreset.nameZh)
        .replace(/（[^）]*）/g, '')
        .replace(/\([^)]*\)/g, '')
        .trim()
    : L('自定义', 'Custom');

  const modelPillLabel = activeProfile.model.trim()
    ? `${presetShortName} · ${activeProfile.model.trim()}`
    : L('未配置模型', 'Configure model');

  const runningTool = streamingDraft
    ? [...streamingDraft.tools].reverse().find(t => t.status === 'running')
    : undefined;
  const runningStatusText = runningTool
    ? runningTool.summary || runningTool.tool
    : L('Ordis 正在思考…', 'Ordis is thinking…');

  const toolCount =
    Object.keys(COHESIVE_TOOL_SCHEMAS).length + Object.keys(ON_DEMAND_TOOL_SCHEMAS).length;

  const engineTelemetryTooltip = loadingContext
    ? L('正在加载本地星际战甲索引…', 'Loading local Warframe engine data…')
    : staticData
      ? L(
          `本地引擎就绪 · ${toolCount} 项工具 · 目录 ${staticData.catalog.length} 项 · 遗物 ${staticData.relics.length}${snapshot ? ' · 已同步游戏库存' : ' · 尚未同步库存'}`,
          `Engine ready · ${toolCount} tools · ${staticData.catalog.length} items · ${staticData.relics.length} relics${snapshot ? ' · Inventory synced' : ' · Inventory unsynced'}`,
        )
      : L('引擎待命', 'Engine standby');

  const scopeBudgetPreview = useMemo(() => {
    if (!scopeInspectorOpen) return null;
    const assembled = buildModelMessagesForTurn({
      history: messages,
      newUserPrompt: '',
      rollingSummary,
      summaryUptoSeq,
      contextLength: activeModelContextLength,
    });
    return {
      estimatedTokens: assembled.estimatedTokens,
      budgetTokens: assembled.budgetTokens,
      droppedCount: assembled.droppedCount,
      hasSummary: Boolean(rollingSummary && rollingSummary.trim()),
    };
  }, [scopeInspectorOpen, messages, rollingSummary, summaryUptoSeq, activeModelContextLength]);

  const showVisionPrecheckWarning = useMemo(
    () => pendingImages.length > 0 && isLikelyTextOnlyModel(activeProfile.model),
    [pendingImages.length, activeProfile.model],
  );

  const lastAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return messages[i].id;
    }
    return null;
  }, [messages]);

  const voiceSpeakingRef = useRef(voiceSpeaking);
  voiceSpeakingRef.current = voiceSpeaking;
  const generatingRef = useRef(generating);
  generatingRef.current = generating;

  const handleStartNewSessionRef = useRef(handleStartNewSession);
  handleStartNewSessionRef.current = handleStartNewSession;
  const handleExportMarkdownRef = useRef(handleExportMarkdown);
  handleExportMarkdownRef.current = handleExportMarkdown;
  const handleStopRef = useRef(handleStop);
  handleStopRef.current = handleStop;
  const handleRegenerateLastRef = useRef(handleRegenerateLast);
  handleRegenerateLastRef.current = handleRegenerateLast;
  const handleEditAndResendRef = useRef(handleEditAndResend);
  handleEditAndResendRef.current = handleEditAndResend;
  const handleSwitchBranchRef = useRef(handleSwitchBranch);
  handleSwitchBranchRef.current = handleSwitchBranch;
  const copyMessageMarkdownRef = useRef(copyMessageMarkdown);
  copyMessageMarkdownRef.current = copyMessageMarkdown;

  const stableStartNewSession = useCallback(() => {
    handleStartNewSessionRef.current();
  }, []);
  const stableExportMarkdown = useCallback(() => {
    void handleExportMarkdownRef.current();
  }, []);
  const stableStop = useCallback(() => {
    handleStopRef.current();
  }, []);
  const stableRegenerateLast = useCallback(() => {
    void handleRegenerateLastRef.current();
  }, []);
  const stableEditAndResend = useCallback((msg: StoredUiMessage) => {
    void handleEditAndResendRef.current(msg);
  }, []);
  const stableSwitchBranch = useCallback((forkSeq: number, targetIndex: number) => {
    void handleSwitchBranchRef.current(forkSeq, targetIndex);
  }, []);
  const stableCopyMarkdown = useCallback((id: string, text: string) => {
    void copyMessageMarkdownRef.current(id, text);
  }, []);
  const stableSendPrompt = useCallback(
    (
      text: string,
      options?: { voiceInitiated?: boolean; paralinguisticCue?: ParalinguisticCue | null },
    ) => {
      void sendPromptRef.current(text, options);
    },
    [],
  );
  const stableCloseDrawer = useCallback(() => {
    onClose?.();
  }, [onClose]);
  const stableOpenWiki = useCallback(
    (url: string) => {
      void handleOpenWiki(url);
    },
    [handleOpenWiki],
  );
  const stableOpenTrade = useCallback(
    (target: AssistantMarketTradeTarget) => {
      void handleOpenTrade(target);
    },
    [handleOpenTrade],
  );
  const stableQuickNavigate = useCallback(
    (target: AssistantNavigateTarget) => {
      void handleQuickNavigate(target);
    },
    [handleQuickNavigate],
  );
  const stableOpenHud = useCallback(() => {
    void handleOpenHudFromCard();
  }, [handleOpenHudFromCard]);
  const stableLinkBlocked = useCallback(
    (url: string) => {
      setActionNotice(en ? `Copied external link: ${url}` : `已复制外部链接：${url}`);
    },
    [en],
  );
  const stableSpeakMessage = useCallback(
    (msgId: string, content: string) => {
      if (voiceSpeakingRef.current && speakingMsgIdRef.current === msgId) {
        stopOrdisSpeech();
        setSpeakingMsgId(null);
        return;
      }
      setSpeakingMsgId(msgId);
      void speakOrdisText(content, voicePrefsRef.current, en ? 'en' : 'zh')
        .catch(err => {
          setActionNotice(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          setSpeakingMsgId(prev => (prev === msgId ? null : prev));
        });
    },
    [en],
  );
  const stableCopyErrorDetail = useCallback(
    (rawDetail: string) => {
      void navigator.clipboard
        ?.writeText(rawDetail)
        .then(() => {
          setActionNotice(en ? 'Copied error details' : '已复制完整错误信息');
        })
        .catch(() => {});
    },
    [en],
  );
  const stableCancelQueued = useCallback(() => {
    updateQueuedFollowUp('');
  }, [updateQueuedFollowUp]);
  const stableAttachImages = useCallback(
    (files: FileList | File[]) => {
      void handleAttachImages(files);
    },
    [handleAttachImages],
  );
  const stableCaptureWarframeScreen = useCallback(() => {
    void handleCaptureWarframeScreen();
  }, [handleCaptureWarframeScreen]);
  const stableRemoveImage = useCallback((id: string) => {
    setPendingImages(prev => prev.filter(item => item.id !== id));
  }, []);
  const stableBargeInStop = useCallback(() => {
    if (voiceSpeakingRef.current) {
      stopOrdisSpeech();
      setSpeakingMsgId(null);
    }
    if (generatingRef.current || abortRef.current || activeHandoffIdRef.current) {
      steerPromptRef.current = null;
      abortActiveGenerationOrHandoff();
    }
  }, [abortActiveGenerationOrHandoff]);

  const copilotPane = open ? (
    <div className="cmdCopilotPane">
      <div className="cmdMessagesScroll" ref={listRef} onScroll={handleMessagesScroll}>
        {contextError && (
          <div className="cmdAlertBanner is-error" role="alert">
            <AlertCircle size={14} />
            <span>{contextError}</span>
          </div>
        )}
        {actionNotice && (
          <div className="cmdAlertBanner is-info" role="status">
            <span>{actionNotice}</span>
            <button
              type="button"
              className="cmdMiniClearBtn"
              aria-label={L('关闭提示', 'Dismiss')}
              onClick={() => setActionNotice('')}
            >
              <X size={12} />
            </button>
          </div>
        )}

        {messages.length === 0 && !streamingDraft ? (
          <div className="cmdEmptyBriefing">
            {keysLoaded && !aiReady ? (
              <>
                <div className="cmdBriefHeader is-codex">
                  <div className="cmdBriefHeroHalo" aria-hidden="true">
                    <VoiceReactiveOrdisAvatar
                      size={44}
                      mood="idle"
                      appearance={ordisAppearance}
                      reactionKind={null}
                      talking={false}
                      useRive={canUseWorkspaceRive && isRiveCompanionAppearance(ordisAppearance)}
                      reduced={reduced}
                    />
                  </div>
                  <h3>
                    {aiDisabledCopy.kind === 'missingKey'
                      ? L('Ordis 本地模式', 'Ordis Local Mode')
                      : aiDisabledCopy.title}
                  </h3>
                  {aiDisabledCopy.kind !== 'missingKey' && (
                    <p
                      style={{
                        margin: '4px auto 0',
                        maxWidth: 420,
                        fontSize: 12.5,
                        lineHeight: 1.5,
                        opacity: 0.82,
                        textAlign: 'center',
                      }}
                    >
                      {aiDisabledCopy.desc}
                    </p>
                  )}
                  <div
                    role="status"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      flexWrap: 'wrap',
                      marginTop: 6,
                    }}
                  >
                    {aiDisabledCopy.kind === 'missingKey' && (
                      <span className="cmdPillMicro">
                        {L('无需密钥', 'No Key')}
                      </span>
                    )}
                    <button
                      type="button"
                      className="cmdGhostCardBtn"
                      onClick={openOrdisSettings}
                    >
                      <span>{aiDisabledCopy.ctaShort}</span>
                    </button>
                  </div>
                </div>

                <div className="cmdStarterSection">
                  <div className="cmdStarterGrid is-codex-3">
                    {getLocalDirectStarterPrompts(lang).map(item => {
                      const Icon = STARTER_ICON_MAP[item.icon] ?? Sparkles;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="cmdStarterCard"
                          title={item.caption}
                          onClick={() => void sendPrompt(item.prompt)}
                        >
                          <span className="cmdStarterIcon">
                            <Icon size={15} strokeWidth={1.85} />
                          </span>
                          <span className="cmdStarterTitle">{item.title}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="cmdBriefHeader is-codex">
                  <div className="cmdBriefHeroHalo" aria-hidden="true">
                    <VoiceReactiveOrdisAvatar
                      size={44}
                      mood={drawerAvatarState.mood}
                      appearance={ordisAppearance}
                      reactionKind={liveReaction?.kind ?? null}
                      behavior={drawerAvatarState.behavior}
                      propKind={directorProp}
                      valence={emotionState.valence}
                      energy={emotionState.energy}
                      talking={drawerAvatarState.talking}
                      useRive={canUseWorkspaceRive && isRiveCompanionAppearance(ordisAppearance)}
                      reduced={reduced}
                    />
                  </div>
                  <h3>
                    {L('今天想规划什么？', 'What should we plan today?')}
                  </h3>
                </div>

                <div className="cmdStarterSection">
                  <div className="cmdStarterGrid is-codex-3">
                    {starterCards.map(item => {
                      const Icon = STARTER_ICON_MAP[item.icon] ?? Sparkles;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className="cmdStarterCard"
                          title={item.caption}
                          onClick={() => void sendPrompt(item.prompt)}
                        >
                          <span className="cmdStarterIcon">
                            <Icon size={15} strokeWidth={1.85} />
                          </span>
                          <span className="cmdStarterTitle">{item.title}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="cmdStarterFooter">
                    <button
                      type="button"
                      className="cmdShuffleStartersBtn"
                      onClick={() => setStarterSeed(nextRandomSeed())}
                    >
                      <RefreshCw size={11} />
                      <span>{L('换一批', 'Refresh')}</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="cmdTurnList">
            {messages.map(msg => (
              <DrawerTurnRow
                key={msg.id}
                msg={msg}
                en={en}
                reduced={reduced}
                generating={generating}
                showDeveloperTrace={configStore.showDeveloperTrace}
                accountScope={accountScope}
                isLatestAssistant={msg.id === lastAssistantId}
                isSpeaking={voiceSpeaking && speakingMsgId === msg.id}
                isCopied={copiedId === msg.id}
                feedback={messageFeedback[msg.id]}
                branchGroup={msg.role === 'user' ? sessionBranches[msg.seq] : undefined}
                onSwitchBranch={stableSwitchBranch}
                onEditAndResend={stableEditAndResend}
                onRegenerateLast={stableRegenerateLast}
                onSpeakMessage={stableSpeakMessage}
                onMessageFeedback={handleMessageFeedback}
                onCopyMarkdown={stableCopyMarkdown}
                onOpenWiki={stableOpenWiki}
                onLinkBlocked={stableLinkBlocked}
                onOpenSettings={openOrdisSettings}
                onStartNewSession={stableStartNewSession}
                onCopyErrorDetail={stableCopyErrorDetail}
                onCloseDrawer={stableCloseDrawer}
                onOpenExternal={handleOpenExternal}
                onOpenTrade={stableOpenTrade}
                onQuickNavigate={stableQuickNavigate}
                onFocusTodo={focusTodoInPanel}
                onOpenHud={stableOpenHud}
                onAddFavorites={handleAddFavoritesFromCard}
                onSubmitOrQueuePrompt={handleSubmitOrQueuePrompt}
                onUpdateMessageCard={handleUpdateMessageCard}
                onSendPrompt={stableSendPrompt}
              />
            ))}

            {generating && streamingDraft && (
              <article className="cmdAssistantTurn is-streaming">
                <div className="cmdLiveToolPill">
                  <Loader2 size={13} className="cmdSpin" />
                  <span>{runningStatusText}</span>
                  {streamingDraft.tools.length > 0 && (
                    <span className="cmdLiveToolCount cmdTabular">
                      ({streamingDraft.tools.length})
                    </span>
                  )}
                </div>

                {streamingDraft.reasoning && (
                  <ReasoningAccordion reasoning={streamingDraft.reasoning} streaming en={en} />
                )}

                {streamingDraft.content && (
                  <div className="cmdStreamMarkdownWrap">
                    <MarkdownMessage
                      content={streamingDraft.content}
                      onOpenWiki={url => void handleOpenWiki(url)}
                      onLinkBlocked={url =>
                        setActionNotice(L(`已复制外部链接：${url}`, `Copied external link: ${url}`))
                      }
                    />
                    <span className="cmdStreamCursor" aria-hidden="true" />
                  </div>
                )}

                {(() => {
                  const visibleStreamingCards = filterStreamingVisibleCards(streamingDraft.cards);
                  if (visibleStreamingCards.length === 0) return null;
                  return (
                    <div className="cmdBentoStackWrap">
                      {visibleStreamingCards.map(card => (
                        <div key={card.id} className="cmdBentoItemMotion">
                          <ResultCardRenderer
                            card={card}
                            en={en}
                            accountScope={accountScope}
                            onCloseDrawer={onClose ?? (() => {})}
                            onOpenWiki={url => void handleOpenWiki(url)}
                            onOpenExternal={handleOpenExternal}
                            onOpenTrade={target => void handleOpenTrade(target)}
                            onQuickNavigate={target => void handleQuickNavigate(target)}
                            onFocusTodo={focusTodoInPanel}
                            onOpenHud={() => void handleOpenHudFromCard()}
                            onAddFavorites={handleAddFavoritesFromCard}
                            onAskFollowUp={p => handleSubmitOrQueuePrompt(p)}
                            onCardStateChange={handleUpdateStreamingCard}
                          />
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </article>
            )}
          </div>
        )}
      </div>

      {showScrollBottom && (
        <button
          type="button"
          className="cmdScrollBottomBtn"
          onClick={scrollToBottom}
          aria-label={L('回到底部', 'Scroll to bottom')}
        >
          <ArrowDown size={13} />
          <span>{L('回到底部', 'Latest')}</span>
        </button>
      )}

      <ComposerBar
        ref={composerRef}
        open={open}
        en={en}
        keysLoaded={keysLoaded}
        aiReady={aiReady}
        generating={generating}
        capturingScreen={capturingScreen}
        showDeveloperTrace={configStore.showDeveloperTrace}
        showVisionPrecheckWarning={showVisionPrecheckWarning}
        activeModelName={activeProfile.model.trim()}
        aiDisabledCopy={aiDisabledCopy}
        queuedFollowUp={queuedFollowUp}
        pendingImages={pendingImages}
        messages={messages}
        rollingSummary={rollingSummary}
        summaryUptoSeq={summaryUptoSeq}
        activeModelContextLength={activeModelContextLength}
        catalog={staticData?.catalog}
        favorites={snapshot?.favorites}
        voicePrefs={voicePrefs}
        voicePrefsRef={voicePrefsRef}
        voiceSpeaking={voiceSpeaking}
        voiceCaptureState={voiceCaptureState}
        voiceCaptureRef={voiceCaptureRef}
        onSetVoiceCaptureState={setVoiceCaptureState}
        onBargeInStop={stableBargeInStop}
        onSetActionNotice={setActionNotice}
        onOpenSettings={openOrdisSettings}
        onSteerWithQueued={handleSteerWithQueued}
        onCancelQueued={stableCancelQueued}
        onEnqueueFollowUp={handleEnqueueFollowUp}
        onSendPrompt={stableSendPrompt}
        onStop={stableStop}
        onAttachImages={stableAttachImages}
        onCaptureWarframeScreen={stableCaptureWarframeScreen}
        onRemoveImage={stableRemoveImage}
        onSnipImage={setSnipSourceImage}
        onStartNewSession={stableStartNewSession}
        onExportMarkdown={stableExportMarkdown}
      />
    </div>
  ) : null;

  if (!open) return null;

  return (
    <section
      className="cmdSheet cmdWorkspacePage"
      aria-label={L('Ordis · 中枢助手', 'Ordis · Cephalon Assistant')}
    >
      {/* Persistent Minimal Top Bar */}
      <header className="cmdTopBar">
        <div className="cmdTopLeft">
          <button
            type="button"
            className={'cmdIconBtn' + (historyOpen ? ' is-accent-active' : '')}
            aria-expanded={historyOpen}
            aria-label={historyOpen ? L('收起历史会话栏', 'Collapse history sidebar') : L('展开历史会话栏', 'Expand history sidebar')}
            title={historyOpen ? L('收起历史会话栏', 'Collapse history sidebar') : L('展开历史会话栏', 'Expand history sidebar')}
            onClick={() => {
              setHistoryOpen(v => !v);
              if (!historyOpen) void refreshSessionList();
            }}
          >
            {historyOpen ? <PanelLeftClose size={16} /> : <PanelLeft size={16} />}
          </button>

          {returnPageLabel && onReturnBack && (
            <button
              type="button"
              className="cmdReturnBtn"
              onClick={onReturnBack}
              title={L(`返回${returnPageLabel}`, `Back to ${returnPageLabel}`)}
            >
              <ArrowLeft size={13} />
              <span>{returnPageLabel}</span>
            </button>
          )}

          <div className="cmdBrand" title={engineTelemetryTooltip}>
            <span className={'cmdEmblem' + (drawerAvatarState.talking ? ' is-speaking' : '')} aria-hidden="true">
              <VoiceReactiveOrdisAvatar
                size={24}
                mood={drawerAvatarState.mood}
                appearance={ordisAppearance}
                reactionKind={liveReaction?.kind ?? null}
                behavior={drawerAvatarState.behavior}
                propKind={directorProp}
                talking={drawerAvatarState.talking}
                reduced={reduced}
              />
            </span>
            <div className="cmdBrandText">
              <div className="cmdBrandNameRow">
                <h2 className="cmdBrandTitle">Ordis</h2>
                {generating && (
                  <span
                    className={'cmdVoiceWave' + (reduced ? ' is-reduced' : '')}
                    aria-hidden="true"
                  >
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                )}
              </div>
              {sessionTitle && (
                <>
                  <span className="cmdBrandDivider" aria-hidden="true">/</span>
                  <span className="cmdBrandSubtitle">{sessionTitle}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="cmdTopRight">
          <button
            type="button"
            className="cmdModelPill"
            title={L(
              '前往全局设置 → Ordis 配置模型、密钥与回复风格',
              'Open Settings → Ordis to configure model, key & voice',
            )}
            onClick={openOrdisSettings}
          >
            <i
              className={
                'cmdModelDot ' +
                (validation.ok ? (!hasDpapiKey && activeEnvVarName ? 'is-accent' : 'is-ok') : 'is-warn')
              }
              aria-hidden="true"
            />
            <span className="cmdModelPillText">{modelPillLabel}</span>
            {!hasDpapiKey && activeEnvVarName && (
              <span className="cmdModelEnvTag" title={`ENV: ${activeEnvVarName}`}>
                ENV
              </span>
            )}
            <Settings2 size={12} />
          </button>

          <div className="cmdTopActions">
            <div className="ordisScopeWrap">
              <button
                type="button"
                className={'cmdIconBtn' + (scopeInspectorOpen ? ' is-accent-active' : '')}
                aria-expanded={scopeInspectorOpen}
                aria-label={L('记忆与上下文作用域', 'Memory & Context Scope')}
                title={L(
                  `记忆与上下文作用域（${scopeTotalMemories} 条长期记忆）`,
                  `Memory & Context Scope (${scopeTotalMemories} memories)`,
                )}
                onClick={() => setScopeInspectorOpen(v => !v)}
              >
                <Brain size={15} />
              </button>
              {scopeInspectorOpen && (
                <div
                  className="ordisScopePopover"
                  role="dialog"
                  aria-label={L('记忆与上下文作用域', 'Memory & Context Scope')}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <strong>{L('记忆与上下文作用域', 'Memory & Context Scope')}</strong>
                    <button
                      type="button"
                      className="cmdMiniClearBtn"
                      aria-label={L('关闭', 'Close')}
                      onClick={() => setScopeInspectorOpen(false)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    <span className="cmdPillMicro is-slate">
                      {L('账号', 'Scope')}: {accountScope || 'default'}
                    </span>
                    <span className={`cmdPillMicro ${snapshot ? 'is-mint' : 'is-warn'}`}>
                      {snapshot ? L('库存已同步', 'Inventory Synced') : L('未同步库存', 'Unsynced')}
                    </span>
                    {scopeBudgetPreview && (
                      <span className="cmdPillMicro is-gold cmdTabular">
                        ~{formatCompactTokens(scopeBudgetPreview.estimatedTokens)}/{formatCompactTokens(scopeBudgetPreview.budgetTokens)} tok
                      </span>
                    )}
                    {scopeBudgetPreview?.hasSummary && (
                      <span className="cmdPillMicro is-mint">{L('滚动摘要激活', 'Rolling Summary')}</span>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: 11, opacity: 0.8, marginBottom: 4 }}>
                      {L(
                        `长期记忆召回 (${scopeMemories.length}/${scopeTotalMemories})`,
                        `Recalled Long-Term Memories (${scopeMemories.length}/${scopeTotalMemories})`,
                      )}
                    </div>
                    {scopeMemories.length === 0 ? (
                      <div style={{ fontSize: 11, opacity: 0.65 }}>
                        {L('当前账号暂无激活记忆，可在对话或设置中添加。', 'No active memories for this scope yet.')}
                      </div>
                    ) : (
                      <ul style={{ margin: 0, paddingLeft: 14, display: 'grid', gap: 3, fontSize: 11.5 }}>
                        {scopeMemories.slice(0, 6).map(mem => (
                          <li key={mem.id}>
                            {mem.pinned ? '★ ' : ''}
                            {mem.content}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {scopeHabitSignals.length > 0 && (
                    <div>
                      <div style={{ fontSize: 11, opacity: 0.8, marginBottom: 4 }}>
                        {L('零 Token 本地习惯画像', 'Zero-Token Habit Signals')}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {scopeHabitSignals.slice(0, 6).map(sig => (
                          <span key={sig.key} className="cmdRewardChip">
                            {en ? sig.labelEn : sig.labelZh}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="cmdGhostCardBtn is-accent"
                      onClick={() => {
                        setScopeInspectorOpen(false);
                        openOrdisSettings();
                      }}
                    >
                      <Settings2 size={12} />
                      <span>{L('管理记忆与偏好', 'Manage Memories')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              className="cmdIconBtn"
              disabled={messages.length === 0}
              aria-label={L('导出 Markdown', 'Export Markdown')}
              title={L('导出 Markdown', 'Export Markdown')}
              onClick={() => void handleExportMarkdown()}
            >
              <Download size={15} />
            </button>

            {!historyOpen && (
              <button
                type="button"
                className="cmdIconBtn"
                disabled={(messages.length === 0 && !sessionId) || generating}
                aria-label={L('新对话', 'New conversation')}
                title={L('新对话', 'New conversation')}
                onClick={handleStartNewSession}
              >
                <SquarePen size={15} />
              </button>
            )}
          </div>
        </div>
      </header>

      <OrdisReactionInlineBanner
        reaction={liveReaction}
        en={en}
        reduced={reduced}
        onDismiss={() => broadcastOrdisLiveReaction(null)}
      />

      <div className="cmdCodexBody">
        <AnimatePresence initial={false}>
          {historyOpen && (
            <m.div
              key="cmd-history-rail"
              className="cmdHistoryRailWrap"
              initial={reduced ? { opacity: 0 } : { x: -16, opacity: 0 }}
              animate={reduced ? { opacity: 1 } : { x: 0, opacity: 1 }}
              exit={reduced ? { opacity: 0 } : { x: -14, opacity: 0 }}
              transition={
                reduced
                  ? { duration: 0.1, ease: 'easeOut' }
                  : { duration: 0.18, ease: MOTION_EASE.outExpo }
              }
            >
              <SessionHistoryPopover
                open={historyOpen}
                variant="sidebar"
                en={en}
                sessions={sessions}
                activeSessionId={sessionId}
                disabled={generating}
                onClose={() => setHistoryOpen(false)}
                onSelect={id => void handleSelectSession(id)}
                onNewSession={handleStartNewSession}
                onRename={(id, title) => void handleRenameSession(id, title)}
                onTogglePin={(id, pinned) => void handleTogglePinSession(id, pinned)}
                onDelete={id => void handleDeleteSession(id)}
                onSearch={handleSearchSessions}
              />
            </m.div>
          )}
        </AnimatePresence>

        <div className="cmdWorkspace">{copilotPane}</div>
      </div>
      <OrdisRegionSnipModal
        open={snipSourceImage !== null}
        sourceImage={snipSourceImage}
        en={en}
        onCancel={() => setSnipSourceImage(null)}
        onConfirmCrop={cropped => {
          const targetId = snipSourceImage?.id;
          setSnipSourceImage(null);
          if (!targetId) return;
          setPendingImages(prev => prev.map(item => (item.id === targetId ? cropped : item)));
        }}
      />
    </section>
  );
}
