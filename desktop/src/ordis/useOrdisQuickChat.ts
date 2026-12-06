import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type DragEvent as ReactDragEvent,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { loadLedger, native } from '../api';
import {
  ORDIS_QUICK_ASK_SHORTCUT_EVENT,
  ORDIS_QUICK_ASK_SHORTCUT_KEY,
  parseQuickAskShortcut,
  type OrdisQuickAskShortcut,
} from '../ordisFloatModel';
import { useEscapeHandler } from '../escapeStack';
import { prepareTextForOrdisSpeech, type OrdisVoicePrefs, type ParalinguisticCue } from '../ordisVoiceModel';
import {
  createOrdisSpeechStreamer,
  speakOrdisText,
  startOrdisVoiceCapture,
  startOrdisWakeWordListener,
  stopOrdisSpeech,
  type OrdisSpeechStreamer,
  type OrdisVoiceCaptureHandle,
  type OrdisWakeWordHandle,
} from '../ordisVoiceRuntime';
import { recordOrdisEmotionEvent } from '../assistant/memoryRuntime';
import {
  beginLiveStreamHandoff,
  onLiveStreamHandoffAbort,
  publishLiveStreamHandoffPatch,
} from '../ordisLiveStreamHandoff';
import type { OrdisEmotionState } from '../ordisEmotionModel';
import type { AssistantAmbientContext } from '../assistant/promptModel';
import type { WorldStatus } from '../worldModel';
import type { LiveCollection } from '../useCollectionSnapshot';
import { loadMarketPrices, type useMarketPrices } from '../useMarketPrices';
import { openTodoHud } from '../todoRuntime';
import type { TodoSummaryCounts } from '../useTodos';
import { inventoryTradeTarget } from '../inventoryTrade';
import type {
  DesktopEnvironmentPrefs,
  DesktopEnvironmentSnapshot,
  LiveUiSelectionContext,
} from '../desktopEnvironmentModel';
import { getLiveUiSelection, readRecentCompanionUtterances } from '../useDesktopEnvironmentPrefs';
import type {
  AssistantImageAttachment,
  AssistantToolActivity,
  AssistantTurnTelemetry,
} from '../assistantClient';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  filterStreamingVisibleCards,
  getActiveAssistantProfile,
  parseStoredAssistantConfigStore,
  validateAssistantConfig,
  type AssistantConfigStoreV2,
  type AssistantResultCard,
} from '../assistantConfigModel';
import type { TurnWorkingMemory } from '../assistant/contextWindowModel';
import type { FollowUpChip } from '../assistant/suggestionsModel';
import type {
  AssistantAppPage,
  AssistantMarketTradeTarget,
  AssistantNavigateTarget,
} from '../assistantModel';
import type { AssistantSessionSummary, StoredUiMessage } from '../assistant/sessionRuntime';
import {
  buildCardActionReceipt,
  mergeActionReceiptIntoMemory,
  mergeSettledCardReceiptsIntoMemory,
  type ActionReceipt,
} from '../assistant/actionReceiptModel';
import type { OrdisReactionEvent } from '../ordisReactionModel';
import type { OrdisPosition } from '../ordisModel';
import type { PerchedWindowState } from './useOrdisPointerPhysics';
import {
  AMBIENT_EVENT_TTL_MS,
  type BubbleKind,
  type BubbleState,
  type RecentAmbientEvent,
} from './useOrdisAutonomousDirector';

export type DesktopChatMessage = {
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

export type DesktopChatSessionMeta = {
  id: string;
  title: string;
  createdAtMs: number;
};

export type ReplyingToBubbleState = {
  id: number;
  kind: BubbleKind;
  text: string;
};

export type AiDisabledBannerInfo = {
  title: string;
  desc: string;
  cta: string;
  placeholder: string;
};

export function readStoredConfigStore(): AssistantConfigStoreV2 {
  try {
    return parseStoredAssistantConfigStore(
      localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY),
      localStorage.getItem(ASSISTANT_CONFIG_STORAGE_KEY),
    );
  } catch {
    return parseStoredAssistantConfigStore(null, null);
  }
}

export type UseOrdisQuickChatParams = {
  isDesktopMode: boolean;
  en: boolean;
  hidden: boolean;
  dragging: boolean;
  accountScope: string;
  activePage: AssistantAppPage;
  collection: LiveCollection | null;
  worldStatus: WorldStatus | null;
  todoSummary: TodoSummaryCounts;
  priceSnapshotRef: MutableRefObject<ReturnType<typeof useMarketPrices>['snapshot']>;
  voicePrefs: OrdisVoicePrefs;
  voicePrefsRef: MutableRefObject<OrdisVoicePrefs>;
  voiceSpeaking: boolean;
  envPrefsRef: MutableRefObject<DesktopEnvironmentPrefs>;
  envSnapshotRef: MutableRefObject<DesktopEnvironmentSnapshot | null>;
  perchedWindowRef: MutableRefObject<PerchedWindowState | null>;
  liveUiSelectionRef: MutableRefObject<LiveUiSelectionContext | null>;
  lastAfkReturnedRef: MutableRefObject<{ minutes: number; atMs: number } | null>;
  activeConfigStore: AssistantConfigStoreV2;
  setActiveConfigStore: Dispatch<SetStateAction<AssistantConfigStoreV2>>;
  hasSavedAssistantKey: boolean;
  setHasSavedAssistantKey: Dispatch<SetStateAction<boolean>>;
  assistantKeyCheckLoaded: boolean;
  setAssistantKeyCheckLoaded: Dispatch<SetStateAction<boolean>>;
  quickAskOpen: boolean;
  setQuickAskOpen: Dispatch<SetStateAction<boolean>>;
  quickAskOpenRef: MutableRefObject<boolean>;
  quickAskText: string;
  setQuickAskText: Dispatch<SetStateAction<string>>;
  quickAskTextRef: MutableRefObject<string>;
  quickAskDiscardConfirm: boolean;
  setQuickAskDiscardConfirm: Dispatch<SetStateAction<boolean>>;
  pendingImages: AssistantImageAttachment[];
  setPendingImages: Dispatch<SetStateAction<AssistantImageAttachment[]>>;
  pendingImagesRef: MutableRefObject<AssistantImageAttachment[]>;
  replyingToBubble: ReplyingToBubbleState | null;
  setReplyingToBubble: Dispatch<SetStateAction<ReplyingToBubbleState | null>>;
  quickSnipSource: AssistantImageAttachment | null;
  setQuickSnipSource: Dispatch<SetStateAction<AssistantImageAttachment | null>>;
  quickSessionsOpen: boolean;
  setQuickSessionsOpen: Dispatch<SetStateAction<boolean>>;
  isDragOverImage: boolean;
  setIsDragOverImage: Dispatch<SetStateAction<boolean>>;
  setMenuPos: Dispatch<SetStateAction<OrdisPosition | null>>;
  setEmotionState: Dispatch<SetStateAction<OrdisEmotionState>>;
  bubbleRef: MutableRefObject<BubbleState | null>;
  reactionRef: MutableRefObject<OrdisReactionEvent | null>;
  lastReactionSnapshotRef: MutableRefObject<OrdisReactionEvent | null>;
  quickAskInputRef: MutableRefObject<HTMLTextAreaElement | null>;
  quickAskOpenedAtRef: MutableRefObject<number>;
  pendingQuickAskFocusRef: MutableRefObject<boolean>;
  wakeIfDozing: () => void;
  dismissBubble: () => void;
  clearBubble: () => void;
  clearFoundryQueue: () => void;
  flashHappy: (durationMs: number) => void;
  getRecentAmbientEvents: () => RecentAmbientEvent[];
  onNavigate?: (target: AssistantNavigateTarget) => void;
  onOpenAssistant: (
    tab?: 'copilot' | 'todo' | 'routine',
    prompt?: string,
    autoSend?: boolean,
    sessionId?: string,
  ) => void;
};

export function useOrdisQuickChat(params: UseOrdisQuickChatParams) {
  const {
    isDesktopMode,
    en,
    hidden,
    dragging,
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
    setPendingImages,
    pendingImagesRef,
    replyingToBubble,
    setReplyingToBubble,
    quickSessionsOpen,
    setQuickSessionsOpen,
    setIsDragOverImage,
    setMenuPos,
    setEmotionState,
    bubbleRef,
    reactionRef,
    lastReactionSnapshotRef,
    quickAskInputRef,
    quickAskOpenedAtRef,
    pendingQuickAskFocusRef,
    wakeIfDozing,
    dismissBubble,
    clearBubble,
    clearFoundryQueue,
    flashHappy,
    getRecentAmbientEvents,
    onNavigate,
    onOpenAssistant,
  } = params;

  const L = useCallback((zh: string, english: string) => (en ? english : zh), [en]);

  const activeAssistantConfig = useMemo(
    () => getActiveAssistantProfile(activeConfigStore),
    [activeConfigStore],
  );
  const activeAiModel = activeAssistantConfig.model.trim();
  const assistantConfigValidation = useMemo(
    () => validateAssistantConfig(activeAssistantConfig, hasSavedAssistantKey, ''),
    [activeAssistantConfig, hasSavedAssistantKey],
  );
  const aiDisabledNoKey = assistantKeyCheckLoaded && !assistantConfigValidation.ok;

  const aiDisabledBanner: AiDisabledBannerInfo | null = useMemo(() => {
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
  }, [aiDisabledNoKey, assistantConfigValidation.errors, en, L]);

  const [chatMessages, setChatMessages] = useState<DesktopChatMessage[]>([]);
  const chatMessagesRef = useRef<DesktopChatMessage[]>(chatMessages);
  chatMessagesRef.current = chatMessages;
  const [capturingQuickScreen, setCapturingQuickScreen] = useState(false);
  const [quickAskNotice, setQuickAskNotice] = useState('');
  const [quickRecentSessions, setQuickRecentSessions] = useState<AssistantSessionSummary[]>([]);
  const [quickQueuedFollowUp, setQuickQueuedFollowUp] = useState('');
  const quickQueuedFollowUpRef = useRef('');
  const quickSteerPromptRef = useRef<string | null>(null);
  const [voiceCaptureState, setVoiceCaptureState] = useState<'idle' | 'listening' | 'transcribing'>('idle');
  const voiceCaptureStateRef = useRef(voiceCaptureState);
  voiceCaptureStateRef.current = voiceCaptureState;
  const [voiceErrorText, setVoiceErrorText] = useState('');
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [quickAskShortcut, setQuickAskShortcut] = useState<OrdisQuickAskShortcut>(() => {
    try {
      return parseQuickAskShortcut(localStorage.getItem(ORDIS_QUICK_ASK_SHORTCUT_KEY));
    } catch {
      return 'double_shift';
    }
  });

  const replyingToBubbleRef = useRef(replyingToBubble);
  replyingToBubbleRef.current = replyingToBubble;
  const quickAskDiscardConfirmRef = useRef(quickAskDiscardConfirm);
  quickAskDiscardConfirmRef.current = quickAskDiscardConfirm;

  const desktopSessionRef = useRef<DesktopChatSessionMeta | null>(null);
  const desktopSavePromiseRef = useRef<Promise<unknown> | null>(null);
  const onStopActiveRunRef = useRef<(() => void) | null>(null);
  const draftCardPatchesRef = useRef<Map<string, Partial<AssistantResultCard>>>(new Map());
  const desktopRollingSummaryRef = useRef<string | null>(null);
  const desktopSummaryUptoSeqRef = useRef<number>(0);
  const activeHandoffIdRef = useRef<string | null>(null);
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
  const voiceCaptureRef = useRef<OrdisVoiceCaptureHandle | null>(null);
  const wakeWordRef = useRef<OrdisWakeWordHandle | null>(null);
  const quickAskRef = useRef<HTMLDivElement>(null);
  const quickAskFileInputRef = useRef<HTMLInputElement>(null);
  const prevHiddenRef = useRef(hidden);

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

  const updateQuickQueuedFollowUp = useCallback((next: string) => {
    quickQueuedFollowUpRef.current = next;
    setQuickQueuedFollowUp(next);
  }, []);

  useEffect(() => {
    if (hidden && !prevHiddenRef.current) {
      stopOrdisSpeech();
      setSpeakingMsgId(null);
    }
    prevHiddenRef.current = hidden;
  }, [hidden]);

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
    [
      bubbleRef,
      dismissBubble,
      isDesktopMode,
      pendingQuickAskFocusRef,
      quickAskInputRef,
      quickAskOpenedAtRef,
      quickAskTextRef,
      setMenuPos,
      setQuickAskDiscardConfirm,
      setQuickAskOpen,
      setQuickAskText,
      setReplyingToBubble,
    ],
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
  }, [pendingImagesRef, quickAskOpenRef, quickAskTextRef, setQuickAskDiscardConfirm, setQuickAskOpen]);

  const confirmDiscardQuickAsk = useCallback(() => {
    setQuickAskDiscardConfirm(false);
    setQuickAskText('');
    setPendingImages([]);
    setReplyingToBubble(null);
    setQuickAskNotice('');
    setQuickAskOpen(false);
  }, [setPendingImages, setQuickAskDiscardConfirm, setQuickAskOpen, setQuickAskText, setReplyingToBubble]);

  const keepEditingQuickAsk = useCallback(() => {
    setQuickAskDiscardConfirm(false);
    quickAskOpenedAtRef.current = Date.now();
    if (isDesktopMode) {
      void invoke('ordis_float_focus').catch(() => {});
    }
    setTimeout(() => {
      quickAskInputRef.current?.focus();
    }, 25);
  }, [isDesktopMode, quickAskInputRef, quickAskOpenedAtRef, setQuickAskDiscardConfirm]);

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

  // Keep active AI config & saved-key availability synced across windows
  useEffect(() => {
    let alive = true;
    const refreshConfigAndKeys = async () => {
      const nextStore = readStoredConfigStore();
      if (!alive) return;
      setActiveConfigStore(nextStore);
      const profile = getActiveAssistantProfile(nextStore);
      try {
        const runtimeMod = await import('../assistantRuntime');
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
  }, [quickAskOpen, setActiveConfigStore, setAssistantKeyCheckLoaded, setHasSavedAssistantKey]);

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
        } else {
          next.push(m);
        }
      }
      return next;
    });
  }, [L]);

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
  }, [
    quickAskInputRef,
    setPendingImages,
    setQuickAskDiscardConfirm,
    setReplyingToBubble,
    updateQuickQueuedFollowUp,
  ]);

  const prevAccountScopeRef = useRef(accountScope);
  useEffect(() => {
    if (prevAccountScopeRef.current === accountScope) return;
    prevAccountScopeRef.current = accountScope;
    clearDesktopChat();
    clearFoundryQueue();
  }, [accountScope, clearDesktopChat, clearFoundryQueue]);

  useEscapeHandler(quickAskOpen, () => {
    if (chatMessagesRef.current.some(m => m.status === 'thinking' || m.status === 'streaming')) {
      stopQuickReply();
      return true;
    }
    requestCloseQuickAsk();
    return true;
  });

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
  }, [
    isDesktopMode,
    hidden,
    openQuickAsk,
    keepEditingQuickAsk,
    quickAskInputRef,
    quickAskOpenRef,
    quickAskTextRef,
    setQuickAskOpen,
  ]);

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
  }, [
    isDesktopMode,
    hidden,
    quickAskShortcut,
    openQuickAsk,
    keepEditingQuickAsk,
    quickAskInputRef,
    quickAskOpenRef,
    quickAskTextRef,
    setQuickAskOpen,
  ]);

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
  }, [quickAskOpen, isDesktopMode, quickAskInputRef, quickAskOpenedAtRef, requestCloseQuickAsk]);

  useEffect(() => {
    return () => {
      chatAbortRef.current?.abort();
      chatAbortRef.current = null;
      voiceCaptureRef.current?.abort();
      voiceCaptureRef.current = null;
      clearTimeout(chatCopyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if ((!quickAskOpen || hidden) && voiceCaptureRef.current) {
      voiceCaptureRef.current.abort();
      voiceCaptureRef.current = null;
      setVoiceCaptureState('idle');
    }
  }, [quickAskOpen, hidden]);

  useEffect(() => {
    const el = quickAskInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(76, Math.max(22, el.scrollHeight))}px`;
  }, [quickAskText, quickAskOpen, quickAskInputRef]);

  useEffect(() => {
    const el = chatThreadRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
    if (nearBottom || chatMessages.some(m => m.status === 'thinking')) {
      el.scrollTop = el.scrollHeight;
    }
  }, [chatMessages, quickAskOpen]);

  useEffect(() => {
    if (dragging) {
      setQuickAskDiscardConfirm(false);
      setQuickAskOpen(false);
    }
  }, [dragging, setQuickAskDiscardConfirm, setQuickAskOpen]);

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
        const { compressImageFileForAssistant } = await import('../assistant/imageImportRuntime');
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
    [L, pendingImagesRef, setPendingImages],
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
      void import('../assistantRuntime')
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
      void import('../api')
        .then(m => m.openReferenceUrl(url))
        .catch(() => {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard
              .writeText(url)
              .then(() => {
                setQuickAskNotice(
                  L(`该域名不在外链白名单中，已复制链接：${url}`, `Host not allowlisted; copied link: ${url}`),
                );
              })
              .catch(() => {
                setQuickAskNotice(L(`外部链接：${url}`, `External link: ${url}`));
              });
          } else {
            setQuickAskNotice(L(`外部链接：${url}`, `External link: ${url}`));
          }
        });
    },
    [L],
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
      const { createTauriAssistantHooks } = await import('../assistantRuntime');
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
    [accountScope, L],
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
      let settledReceipt: ActionReceipt | null = null;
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
          settledReceipt = buildCardActionReceipt(settledCard, en);
        }
        const nextMemory = settledReceipt
          ? mergeActionReceiptIntoMemory(m.memory, settledReceipt)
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
            ? mergeActionReceiptIntoMemory(m.memory, receiptToPersist)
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
          const m = await import('../assistant/sessionRuntime');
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
      clearBubble();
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
        setChatMessages(prev => prev.map(m => (m.id === asstMsgId ? { ...m, ...patch } : m)));
      };

      const persistIncrementalTurn = (
        userStored: StoredUiMessage,
        asstStored: StoredUiMessage,
        doneAt: number,
      ): Promise<unknown> => {
        const rollingSummary = desktopRollingSummaryRef.current;
        const summaryUptoSeq = desktopSummaryUptoSeqRef.current;
        return queueDesktopSave(async () => {
          const sessionMod = await import('../assistant/sessionRuntime');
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

      let settled = false;
      let completedNormally = false;
      let activeOrchestrator:
        | ReturnType<typeof import('../assistant/useOrdisChatRuntime').createOrdisTurnStreamOrchestrator>
        | null = null;

      const commitStoppedTurn = () => {
        if (settled) return;
        settled = true;
        activeOrchestrator?.clearTimers();
        const snap = activeOrchestrator?.getSnapshot() ?? {
          text: '',
          reasoning: '',
          tools: [] as AssistantToolActivity[],
          cards: [] as AssistantResultCard[],
        };
        const pendingAbortHandoffId = activeHandoffIdRef.current;
        activeHandoffIdRef.current = null;
        if (chatRunIdRef.current !== runId) return;
        const doneAt = Date.now();
        const finalCards = snap.cards;
        draftCardPatchesRef.current.clear();
        const partialText = snap.text.trim();
        const partialReasoning = snap.reasoning.trim();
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
            ...(snap.tools.length > 0 ? { tools: [...snap.tools] } : {}),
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
              ...(snap.tools.length > 0 ? { tools: [...snap.tools] } : {}),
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
              assistantContent: snap.text,
              reasoningContent: snap.reasoning,
              toolLabel: null,
              tools: [...snap.tools],
              cards: finalCards,
              status: 'aborted',
            });
          });
        }
      };

      onStopActiveRunRef.current = commitStoppedTurn;

      try {
        const [configMod, runtimeMod, unifiedMod, errorMod, todoMod] = await Promise.all([
          import('../assistantConfigModel'),
          import('../assistantRuntime'),
          import('../assistant/useOrdisChatRuntime'),
          import('../assistant/errorModel'),
          import('../todoRuntime'),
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

        const orchestrator = unifiedMod.createOrdisTurnStreamOrchestrator({
          lang,
          abortSignal: controller.signal,
          isCurrent: () => !controller.signal.aborted && chatRunIdRef.current === runId && !settled,
          getVoicePrefs: () => voicePrefsRef.current,
          getDraftCardPatches: () => draftCardPatchesRef.current,
          voiceInitiated: options?.voiceInitiated,
          transformStreamingCards: filterStreamingVisibleCards,
          onFlush: snap => {
            if (activeHandoffIdRef.current) {
              publishLiveStreamHandoffPatch(activeHandoffIdRef.current, {
                assistantContent: snap.text,
                reasoningContent: snap.reasoning,
                tools: [...snap.tools],
                cards: snap.cards,
                status: 'streaming',
              });
            }
            setChatMessages(prev =>
              prev.map(m =>
                m.id === asstMsgId
                  ? {
                      ...m,
                      status: snap.text.length > 0 || snap.cards.length > 0 ? 'streaming' : m.status,
                      content: snap.text,
                      ...(snap.reasoning ? { reasoning: snap.reasoning } : {}),
                      ...(snap.cards.length > 0 ? { cards: snap.cards } : {}),
                      ...(snap.tools.length > 0 ? { tools: [...snap.tools] } : {}),
                    }
                  : m,
              ),
            );
          },
          onToolActivityChange: (activity, tools) => {
            const label = activity.summary || activity.detail || String(activity.tool);
            patchAsst({ toolLabel: activity.status === 'running' ? label : null });
            if (activeHandoffIdRef.current) {
              publishLiveStreamHandoffPatch(activeHandoffIdRef.current, {
                toolLabel: activity.status === 'running' ? label : null,
                tools: [...tools],
              });
            }
          },
          onToolsReset: () => {
            patchAsst({ toolLabel: null });
            if (activeHandoffIdRef.current) {
              publishLiveStreamHandoffPatch(activeHandoffIdRef.current, {
                toolLabel: null,
                tools: [],
              });
            }
          },
          onCardsChanged: (patchedCards, bufferedText) => {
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
          onSpeechStart: streamer => {
            activeTtsSessionRef.current = {
              msgId: asstMsgId,
              fullPlainText: '',
              streamer,
              turnSettled: false,
            };
            setSpeakingMsgId(asstMsgId);
          },
          onSpeechClear: () => {
            if (activeTtsSessionRef.current?.msgId === asstMsgId && !activeTtsSessionRef.current.turnSettled) {
              activeTtsSessionRef.current = null;
            }
            setSpeakingMsgId(prev => (prev === asstMsgId ? null : prev));
          },
        });
        activeOrchestrator = orchestrator;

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
            ...orchestrator.callbacks,
          });

          desktopRollingSummaryRef.current = unifiedResult.rollingSummary;
          desktopSummaryUptoSeqRef.current = unifiedResult.summaryUptoSeq;
          orchestrator.clearTimers();
          const response = unifiedResult.response;

          if (controller.signal.aborted || chatRunIdRef.current !== runId) {
            if (chatRunIdRef.current === runId) commitStoppedTurn();
            return;
          }
          settled = true;

          const snap = orchestrator.getSnapshot();
          const doneAt = Date.now();
          const finalCards = orchestrator.applyFinalCardPatches(response.cards);
          draftCardPatchesRef.current.clear();
          const finalMemory = mergeSettledCardReceiptsIntoMemory(
            response.memory,
            finalCards,
            en,
            doneAt,
          );

          const finalText =
            response.text.trim() ||
            snap.text.trim() ||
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
            ...(snap.tools.length > 0 ? { tools: [...snap.tools] } : {}),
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
            ...(snap.tools.length > 0 ? { tools: [...snap.tools] } : {}),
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
              tools: [...snap.tools],
              cards: finalCards,
              status: 'done',
            });
            activeHandoffIdRef.current = null;
          }

          flashHappy(1800);

          const vpDone = voicePrefsRef.current;
          const fullPlain = prepareTextForOrdisSpeech(finalText);
          const { streamer: activeStreamer, started: speechStarted } = orchestrator.takeActiveStreamer();
          if (activeStreamer) {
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
            !speechStarted &&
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
          orchestrator.cancelSpeech();
          orchestrator.clearTimers();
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
          const snap = orchestrator.getSnapshot();
          const finalCards = snap.cards;
          const partialText = snap.text.trim();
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
            ...(snap.tools.length > 0 ? { tools: [...snap.tools] } : {}),
            toolLabel: null,
            retryPrompt: effectivePrompt,
            ...(attachedImages.length > 0 ? { retryImages: attachedImages } : {}),
            retryUserMsgId: userMsgId,
            errorTitle,
            errorDetail,
            errorAction: classified.action,
          });
          if (finalCards.length > 0 || snap.tools.length > 0 || partialText.length > 0) {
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
                ...(snap.reasoning ? { reasoning: snap.reasoning } : {}),
                ...(snap.tools.length > 0 ? { tools: [...snap.tools] } : {}),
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
              tools: [...snap.tools],
              cards: finalCards,
              errorDetail,
              status: 'error',
            });
          }
        } finally {
          orchestrator.dispose();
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
      L,
      accountScope,
      activePage,
      clearBubble,
      collection,
      en,
      envPrefsRef,
      envSnapshotRef,
      flashHappy,
      getRecentAmbientEvents,
      handleCardNavigate,
      isDesktopMode,
      lastAfkReturnedRef,
      lastReactionSnapshotRef,
      liveUiSelectionRef,
      pendingImagesRef,
      perchedWindowRef,
      priceSnapshotRef,
      queueDesktopSave,
      reactionRef,
      setEmotionState,
      setMenuPos,
      setPendingImages,
      setQuickAskDiscardConfirm,
      setQuickAskOpen,
      setQuickAskText,
      setReplyingToBubble,
      todoSummary.triggeredNowCount,
      updateQuickQueuedFollowUp,
      voicePrefsRef,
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
    [accountScope, setEmotionState],
  );

  const handleSubmitQuickAsk = useCallback(() => {
    if (aiDisabledNoKey) return;
    const trimmed = quickAskTextRef.current.trim();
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
  }, [
    aiDisabledNoKey,
    pendingImagesRef,
    quickAskInputRef,
    quickAskTextRef,
    runInlineQuickAsk,
    setQuickAskText,
    updateQuickQueuedFollowUp,
  ]);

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

  const handleCaptureQuickScreen = useCallback(async () => {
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
  }, [L, aiDisabledNoKey, capturingQuickScreen, envPrefsRef, pendingImagesRef, quickAskInputRef, setPendingImages]);

  const handleImageDragEnter = useCallback(
    (e: ReactDragEvent<HTMLElement>) => {
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (!types.includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      imageDragDepthRef.current += 1;
      setIsDragOverImage(true);
    },
    [setIsDragOverImage],
  );

  const handleImageDragOver = useCallback(
    (e: ReactDragEvent<HTMLElement>) => {
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (!types.includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      setIsDragOverImage(true);
    },
    [setIsDragOverImage],
  );

  const handleImageDragLeave = useCallback(
    (e: ReactDragEvent<HTMLElement>) => {
      const types = Array.from(e.dataTransfer?.types ?? []);
      if (!types.includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      imageDragDepthRef.current = Math.max(0, imageDragDepthRef.current - 1);
      if (imageDragDepthRef.current === 0) {
        setIsDragOverImage(false);
      }
    },
    [setIsDragOverImage],
  );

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
    [handleAttachQuickImages, openQuickAsk, quickAskOpenRef, setIsDragOverImage],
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
        const sessionMod = await import('../assistant/sessionRuntime');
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

  const handleToggleQuickVoice = useCallback(() => {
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
  }, [
    aiDisabledNoKey,
    en,
    quickAskInputRef,
    setQuickAskText,
    stopQuickReply,
    truncateCompletedTurnOnBargeIn,
    voiceCaptureState,
    voicePrefsRef,
    voiceSpeaking,
  ]);

  const handleToggleQuickVoiceRef = useRef(handleToggleQuickVoice);
  handleToggleQuickVoiceRef.current = handleToggleQuickVoice;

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
        } else if (voiceCaptureStateRef.current === 'idle') {
          handleToggleQuickVoiceRef.current();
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
    stopQuickReply,
    truncateCompletedTurnOnBargeIn,
    voicePrefsRef,
    wakeIfDozing,
  ]);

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
  }, [hidden, voicePrefsRef, wakeIfDozing]);

  const handleToggleSpeakDesktopMsg = useCallback(
    (msgId: string, content: string) => {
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
    },
    [en, speakingMsgId, voicePrefs, voiceSpeaking],
  );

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
      const sessionMod = await import('../assistant/sessionRuntime');
      const items = await sessionMod.listAssistantSessions(accountScope);
      setQuickRecentSessions(items.slice(0, 6));
      setQuickSessionsOpen(true);
    } catch {
      setQuickSessionsOpen(false);
    }
  }, [accountScope, quickSessionsOpen, setQuickSessionsOpen]);

  const handleSelectQuickSession = useCallback(
    async (targetId: string) => {
      setQuickSessionsOpen(false);
      if (!targetId) return;
      onStopActiveRunRef.current = null;
      chatAbortRef.current?.abort();
      chatAbortRef.current = null;
      chatRunIdRef.current += 1;
      try {
        const sessionMod = await import('../assistant/sessionRuntime');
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
    [accountScope, setQuickSessionsOpen],
  );

  const handleExpandFullOrdis = useCallback(async () => {
    const draft = quickAskTextRef.current.trim();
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
  }, [
    accountScope,
    onOpenAssistant,
    quickAskTextRef,
    setPendingImages,
    setQuickAskDiscardConfirm,
    setQuickAskOpen,
    setQuickAskText,
    setQuickSessionsOpen,
    updateQuickQueuedFollowUp,
  ]);

  const stopQuickReplyAndClearSteer = useCallback(() => {
    quickSteerPromptRef.current = null;
    stopQuickReply();
  }, [stopQuickReply]);

  const clearSpeakingMsg = useCallback(() => {
    setSpeakingMsgId(null);
  }, []);

  return {
    activeAssistantConfig,
    activeAiModel,
    aiDisabledNoKey,
    aiDisabledBanner,
    chatMessages,
    hasChatHistory: chatMessages.length > 0,
    capturingQuickScreen,
    quickAskNotice,
    setQuickAskNotice,
    quickRecentSessions,
    quickQueuedFollowUp,
    updateQuickQueuedFollowUp,
    voiceCaptureState,
    voiceErrorText,
    speakingMsgId,
    clearSpeakingMsg,
    quickAskShortcut,
    desktopSessionRef,
    chatThreadRef,
    quickAskRef,
    quickAskFileInputRef,
    openQuickAsk,
    requestCloseQuickAsk,
    confirmDiscardQuickAsk,
    keepEditingQuickAsk,
    stopQuickReply,
    stopQuickReplyAndClearSteer,
    clearDesktopChat,
    runInlineQuickAsk,
    handleSubmitQuickAsk,
    handleSteerQuickAsk,
    handleQuickAskFollowUp,
    handleCaptureQuickScreen,
    handleAttachQuickImages,
    handleImageDragEnter,
    handleImageDragOver,
    handleImageDragLeave,
    handleImageDrop,
    handleToggleQuickVoice,
    handleToggleSpeakDesktopMsg,
    handleRetryDesktopMsg,
    handleOpenAiSettings,
    handleRegenerateQuickMsg,
    handleToggleQuickSessions,
    handleSelectQuickSession,
    handleQuickFeedback,
    handleCopyDesktopMsg,
    handleCardNavigate,
    handleCardOpenTrade,
    handleCardOpenWiki,
    handleCardOpenExternal,
    handleCardFocusTodo,
    handleCardOpenHud,
    handleCardAddFavorites,
    handleUpdateDesktopCard,
    handleExpandFullOrdis,
  };
}
