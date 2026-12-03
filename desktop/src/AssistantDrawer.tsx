import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Award,
  Check,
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
  Settings2,
  Sparkles,
  Square,
  SquarePen,
  Store,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAccounts } from './AccountProvider';
import { MOTION_DURATIONS, MOTION_EASE } from './motionModel';
import { useMotion } from './MotionProvider';
import { loadLedger, native, type Ledger } from './api';
import {
  fetchProviderModels,
  runAssistantTurnStream,
  type AssistantImageAttachment,
  type AssistantToolActivity,
} from './assistantClient';
import { compressImageFileForAssistant } from './assistant/imageImportRuntime';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  getActiveAssistantProfile,
  getAssistantPreset,
  isLikelyTextOnlyModel,
  isLoopbackBaseUrl,
  parseStoredAssistantConfigStore,
  validateAssistantConfig,
  type AssistantConfigStoreV2,
  type AssistantRemoteModel,
  type AssistantResultCard,
} from './assistantConfigModel';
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
  buildDeterministicRollingSummary,
  buildModelMessagesForTurn,
} from './assistant/contextWindowModel';
import { classifyAssistantError, isAbortError } from './assistant/errorModel';
import type { AssistantAmbientContext } from './assistant/promptModel';
import {
  createSessionId,
  deleteAssistantSession,
  deriveSessionTitle,
  listAssistantSessions,
  loadAssistantSession,
  pinAssistantSession,
  renameAssistantSession,
  saveAssistantTurn,
  truncateAssistantSessionFrom,
  updateAssistantMessageCards,
  type AssistantSessionSummary,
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
import OrdisAvatar from './OrdisAvatar';
import { OrdisReactionInlineBanner } from './OrdisReactionFx';
import { useOrdisAppearance } from './useOrdisAppearance';
import { useOrdisVoicePrefs, useOrdisVoiceSpeaking } from './useOrdisVoicePrefs';
import {
  speakOrdisText,
  startOrdisVoiceCapture,
  stopOrdisSpeech,
  type OrdisVoiceCaptureHandle,
} from './ordisVoiceRuntime';
import { broadcastOrdisLiveReaction, useOrdisLiveReaction } from './useOrdisReactionPrefs';
import { openTodoHud } from './todoRuntime';
import { useCollectionSnapshot } from './useCollectionSnapshot';
import { useMarketPrices } from './useMarketPrices';
import { useTodos } from './useTodos';
import { useWorld } from './WorldProvider';
import './assistantDrawer.css';

type StreamingDraft = {
  id: string;
  content: string;
  reasoning: string;
  tools: AssistantToolActivity[];
  cards: AssistantResultCard[];
};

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

const drawerModelsCache = new Map<string, AssistantRemoteModel[]>();

function drawerModelCacheKey(protocol: string, baseUrl: string): string | null {
  const cleanUrl = baseUrl.trim().replace(/\/+$/, '');
  if (!cleanUrl) return null;
  return `${protocol}::${cleanUrl}`;
}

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
  onActivityChange?: (activity: { busy: boolean; lastCompletedAt: number }) => void;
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
  const [starterSeed, setStarterSeed] = useState<number>(nextRandomSeed);

  // Streaming & composer state
  const [input, setInput] = useState('');
  const [pendingImages, setPendingImages] = useState<AssistantImageAttachment[]>([]);
  const [generating, setGenerating] = useState(false);
  const [streamingDraft, setStreamingDraft] = useState<StreamingDraft | null>(null);
  const [lastCompletedAt, setLastCompletedAt] = useState(0);
  const [actionNotice, setActionNotice] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const { prefs: voicePrefs } = useOrdisVoicePrefs();
  const voiceSpeaking = useOrdisVoiceSpeaking();
  const [voiceCaptureState, setVoiceCaptureState] = useState<'idle' | 'listening' | 'transcribing'>('idle');
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const voiceCaptureRef = useRef<OrdisVoiceCaptureHandle | null>(null);
  const voicePrefsRef = useRef(voicePrefs);
  voicePrefsRef.current = voicePrefs;

  const abortRef = useRef<AbortController | null>(null);
  const sessionEpochRef = useRef<number>(0);
  const sendingRef = useRef<boolean>(false);
  const searchReqSeqRef = useRef<number>(0);
  const draftCardPatchesRef = useRef<Map<string, Partial<AssistantResultCard>>>(new Map());
  const loadedScopeRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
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

  useEffect(() => {
    onActivityChange?.({ busy: generating, lastCompletedAt });
  }, [generating, lastCompletedAt, onActivityChange]);

  useEffect(() => {
    return () => {
      voiceCaptureRef.current?.abort();
      voiceCaptureRef.current = null;
    };
  }, []);

  // Sync live changes made in Global Settings -> Ordis.
  useEffect(() => {
    const syncFromSettings = () => {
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
    return () => {
      window.removeEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, syncFromSettings);
      window.removeEventListener('storage', onStorage);
    };
  }, [refreshKeys]);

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

  useEscapeHandler(open && historyOpen, () => {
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

    if (!staticData && !loadingContext) {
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
          if (alive) setLoadingContext(false);
        });
    }

    return () => {
      alive = false;
    };
  }, [open, keyChecked, staticData, loadingContext, activeProfile.id, refreshKeys]);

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
          const detail = await loadAssistantSession(accountScope, list[0].id);
          if (!alive || !detail || sessionEpochRef.current !== epoch) return;
          setSessionId(detail.id);
          setSessionTitle(detail.title);
          setSessionCreatedAtMs(detail.createdAtMs);
          setRollingSummary(detail.rollingSummary ?? null);
          setSummaryUptoSeq(detail.summaryUptoSeq ?? 0);
          setMessages(detail.messages);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, accountScope]);

  // Abort all in-flight network requests on unmount.
  useEffect(() => {
    return () => {
      sessionEpochRef.current += 1;
      sendingRef.current = false;
      draftCardPatchesRef.current.clear();
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => textareaRef.current?.focus(), 40);
    }
  }, [open]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [input, open]);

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

  const activePreset = useMemo(
    () => getAssistantPreset(activeProfile.presetId),
    [activeProfile.presetId],
  );
  const isLocalEndpoint = useMemo(
    () => isLoopbackBaseUrl(activeProfile.baseUrl),
    [activeProfile.baseUrl],
  );

  const modelsCacheKey = useMemo(
    () => drawerModelCacheKey(activeProfile.protocol, activeProfile.baseUrl),
    [activeProfile.protocol, activeProfile.baseUrl],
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
        drawerModelsCache.set(modelsCacheKey, result.models);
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
    setActionNotice(
      L('请前往左侧「设置 → Ordis」配置模型与 API Key', 'Open Settings → Ordis to configure model & API key'),
    );
  }, [onOpenSettings, en]);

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

    return {
      page: activePage,
      ...(activeSubView ? { subView: activeSubView } : {}),
      ...(focusedItem ? { focusedItem } : {}),
      inventorySync: {
        synced: Boolean(snapshot),
        capturedAt: snapshot?.capturedAt ?? null,
        complete: snapshot?.complete,
      },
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
    };
  }, [activePage, activeSubView, focusedItem, snapshot, world.status, todosState.counts.triggeredNowCount, liveReaction]);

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
      const nextMessages = messagesRef.current.map(m => {
        if (m.id !== messageId || !m.cards) return m;
        updatedCards = m.cards.map(c =>
          c.id === cardId ? ({ ...c, ...patch } as AssistantResultCard) : c,
        );
        return { ...m, cards: updatedCards };
      });
      if (!updatedCards) return;
      messagesRef.current = nextMessages;
      const cardsToPersist = updatedCards;
      setMessages(prev =>
        prev.map(m => {
          if (m.id !== messageId || !m.cards) return m;
          return {
            ...m,
            cards: m.cards.map(c =>
              c.id === cardId ? ({ ...c, ...patch } as AssistantResultCard) : c,
            ),
          };
        }),
      );
      if (sessionId) {
        void updateAssistantMessageCards(accountScope, sessionId, messageId, cardsToPersist).catch(
          () => {},
        );
      }
    },
    [accountScope, sessionId],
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
      setStreamingDraft(null);
      setActionNotice('');
    }
    await deleteAssistantSession(accountScope, targetId);
    await refreshSessionList();
  }

  function handleStop() {
    abortRef.current?.abort();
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
    void handleOpenHudFromCard();
  }, [handleOpenHudFromCard]);

  async function copyMessageMarkdown(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(curr => (curr === id ? null : curr)), 1600);
    } catch {
      // Ignore clipboard failures.
    }
  }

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
      if (!hooks.setFavorite || itemIds.length === 0) return;
      for (const id of itemIds) {
        try {
          await hooks.setFavorite(id, true);
        } catch {
          // Continue adding remaining items
        }
      }
    },
    [hooks],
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
      if ((!prompt && attachedImages.length === 0) || generating || sendingRef.current) return;

      if (!validation.ok) {
        const first = validation.errors[0];
        setActionNotice(en ? first.messageEn : first.messageZh);
        openOrdisSettings();
        return;
      }

      sendingRef.current = true;
      const turnEpoch = (sessionEpochRef.current += 1);
      const turnScope = accountScope;

      let controller: AbortController | null = null;
      let flushTimer: ReturnType<typeof setTimeout> | null = null;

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

        const assembled = buildModelMessagesForTurn({
          history: historyBase,
          newUserPrompt: prompt,
          rollingSummary: effectiveRollingSummary,
          summaryUptoSeq: effectiveSummaryUptoSeq,
          contextLength: activeModelContextLength,
        });

        let nextRollingSummary = effectiveRollingSummary;
        let nextSummaryUptoSeq = effectiveSummaryUptoSeq;
        if (assembled.droppedCount > 0 && assembled.droppedMessages.length > 0) {
          nextRollingSummary = buildDeterministicRollingSummary({
            droppedMessages: assembled.droppedMessages,
            existingSummary: effectiveRollingSummary,
          });
          nextSummaryUptoSeq = assembled.droppedMessages.reduce(
            (max, m) => (typeof m.seq === 'number' ? Math.max(max, m.seq) : max),
            effectiveSummaryUptoSeq,
          );
          setRollingSummary(nextRollingSummary);
          setSummaryUptoSeq(nextSummaryUptoSeq);
        }

        const turnMessages =
          attachedImages.length > 0 && assembled.messages.length > 0
            ? assembled.messages.map((m, idx) =>
                idx === assembled.messages.length - 1
                  ? { ...m, images: attachedImages }
                  : m,
              )
            : assembled.messages;

        const draftId = `a-${nowMs + 1}-${Math.random().toString(36).slice(2, 7)}`;
        draftCardPatchesRef.current.clear();
        pinnedToBottomRef.current = true;
        setShowScrollBottom(false);
        setMessages([...historyBase, userMsg]);
        setInput('');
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

        // 50ms throttled streaming buffer to avoid re-parsing ReactMarkdown on every single token.
        let bufferedText = '';
        let bufferedReasoning = '';
        const turnToolLog: AssistantToolActivity[] = [];
        let liveCards: AssistantResultCard[] = [];

        const flushDraft = () => {
          flushTimer = null;
          if (sessionEpochRef.current !== turnEpoch) return;
          setStreamingDraft({
            id: draftId,
            content: bufferedText,
            reasoning: bufferedReasoning,
            tools: [...turnToolLog],
            cards: applyDraftCardPatches(liveCards),
          });
        };

        const scheduleFlush = () => {
          if (flushTimer !== null) return;
          flushTimer = setTimeout(flushDraft, 50);
        };

        try {
          const response = await runAssistantTurnStream({
            config: activeProfile,
            profileId: activeProfile.id,
            accountScope,
            hasSavedKey,
            lang,
            persona: configStore.persona,
            ambient: ambientContext,
            messages: turnMessages,
            ctx,
            hooks,
            abortSignal: controller.signal,
            onTextDelta: (_delta, fullText) => {
              bufferedText = fullText;
              scheduleFlush();
            },
            onReasoningDelta: (_delta, fullReasoning) => {
              bufferedReasoning = fullReasoning;
              scheduleFlush();
            },
            onToolActivity: activity => {
              if (activity.status === 'running') {
                turnToolLog.push({ ...activity });
              } else {
                const idx = [...turnToolLog]
                  .reverse()
                  .findIndex(item => item.tool === activity.tool && item.status === 'running');
                if (idx >= 0) {
                  turnToolLog[turnToolLog.length - 1 - idx] = { ...activity };
                } else {
                  turnToolLog.push({ ...activity });
                }
              }
              flushDraft();
            },
            onCardsUpdate: nextCards => {
              liveCards = nextCards;
              flushDraft();
            },
          });

          if (flushTimer !== null) clearTimeout(flushTimer);
          const doneAt = Date.now();
          const finalCards = applyDraftCardPatches(response.cards);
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
            ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
            ...(finalCards.length > 0 ? { cards: finalCards } : {}),
            ...(response.memory ? { memory: response.memory } : {}),
            ...(response.followUps.length > 0 ? { followUps: response.followUps } : {}),
            telemetry: response.telemetry,
            elapsedMs: response.telemetry.totalDurationMs,
            ...(controller.signal.aborted ? { stopped: true } : {}),
            ...(response.hitStepLimit ? { hitStepLimit: true } : {}),
            createdAtMs: doneAt,
          };

          if (sessionEpochRef.current === turnEpoch) {
            draftCardPatchesRef.current.clear();
            setMessages(prev => [...prev, assistantMsg]);
            setStreamingDraft(null);
            setLastCompletedAt(doneAt);

            const vp = voicePrefsRef.current;
            if (vp.ttsEnabled && vp.ttsAutoReadReplies && !controller.signal.aborted && assistantMsg.content.trim()) {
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
          if (flushTimer !== null) clearTimeout(flushTimer);
          const doneAt = Date.now();
          const stillCurrent = sessionEpochRef.current === turnEpoch;

          if (controller.signal.aborted || isAbortError(err)) {
            const finalCards = applyDraftCardPatches(liveCards);
            const partialMsg: StoredUiMessage = {
              id: draftId,
              seq: nextSeq + 1,
              role: 'assistant',
              content:
                bufferedText.trim() ||
                L('已停止本次生成。', 'Generation stopped.'),
              ...(bufferedReasoning.trim() ? { reasoning: bufferedReasoning.trim() } : {}),
              ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
              ...(finalCards.length > 0 ? { cards: finalCards } : {}),
              stopped: true,
              createdAtMs: doneAt,
            };
            if (stillCurrent) {
              draftCardPatchesRef.current.clear();
              setMessages(prev => [...prev, partialMsg]);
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
            draftCardPatchesRef.current.clear();
            const classified = classifyAssistantError(err, {
              isLocalEndpoint,
            });
            const errMsg: StoredUiMessage = {
              id: draftId,
              seq: nextSeq + 1,
              role: 'assistant',
              content: en ? classified.detailEn : classified.detailZh,
              error: true,
              errorInfo: classified,
              ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
              createdAtMs: doneAt,
            };
            setMessages(prev => [...prev, errMsg]);
            setStreamingDraft(null);
          }
        }
      } finally {
        if (flushTimer !== null) clearTimeout(flushTimer);
        if (sessionEpochRef.current === turnEpoch) {
          sendingRef.current = false;
        }
        if (controller && abortRef.current === controller) {
          abortRef.current = null;
          setGenerating(false);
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
    ],
  );

  // Explicitly load & switch to a handed-off session from Floating Ordis even if another session is active.
  useEffect(() => {
    if (
      !open ||
      !requestedSession?.sessionId ||
      requestedSession.key === consumedRequestedSessionKeyRef.current
    ) {
      return;
    }
    consumedRequestedSessionKeyRef.current = requestedSession.key;
    onConsumeRequestedSession?.();

    const targetId = requestedSession.sessionId.trim();
    if (!targetId) return;

    let alive = true;
    abortRef.current?.abort();
    abortRef.current = null;
    sendingRef.current = false;
    setGenerating(false);
    const epoch = (sessionEpochRef.current += 1);

    void loadAssistantSession(accountScope, targetId)
      .then(detail => {
        if (!alive || !detail || sessionEpochRef.current !== epoch) return;
        draftCardPatchesRef.current.clear();
        turnImagesRef.current.clear();
        setSessionId(detail.id);
        setSessionTitle(detail.title);
        setSessionCreatedAtMs(detail.createdAtMs);
        setRollingSummary(detail.rollingSummary ?? null);
        setSummaryUptoSeq(detail.summaryUptoSeq ?? 0);
        setMessages(detail.messages);
        setStreamingDraft(null);
        setActionNotice('');
        pinnedToBottomRef.current = true;
        void refreshSessionList(epoch);
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, [open, accountScope, requestedSession, onConsumeRequestedSession]);

  // Consume external prompt requests from Floating Ordis quick-ask, reaction CTAs, or ItemDetails.
  useEffect(() => {
    if (!open || !keyChecked || !queuedPrompt || queuedPrompt.id === consumedPromptIdRef.current) {
      return;
    }
    consumedPromptIdRef.current = queuedPrompt.id;
    onConsumeQueuedPrompt?.();
    if (queuedPrompt.autoSend && validation.ok && !generating) {
      void sendPrompt(queuedPrompt.prompt, {
        ...(queuedPrompt.images?.length ? { images: queuedPrompt.images } : {}),
      });
    } else {
      setInput(queuedPrompt.prompt);
      if (queuedPrompt.images?.length) {
        setPendingImages(queuedPrompt.images.slice(0, 2));
      }
      setTimeout(() => textareaRef.current?.focus(), 60);
    }
  }, [open, keyChecked, queuedPrompt, onConsumeQueuedPrompt, validation.ok, generating, sendPrompt]);

  async function handleRegenerateLast() {
    if (generating || sendingRef.current || messages.length === 0) return;
    const lastUserIdx = [...messages].reverse().findIndex(m => m.role === 'user');
    if (lastUserIdx < 0) return;
    const actualIdx = messages.length - 1 - lastUserIdx;
    const targetUserMsg = messages[actualIdx];
    const prevImages = turnImagesRef.current.get(targetUserMsg.id);
    const userPrompt = prevImages?.length
      ? stripAttachedImageBadge(targetUserMsg.content)
      : targetUserMsg.content;
    const truncated = messages.slice(0, actualIdx);
    const shouldResetSummary = targetUserMsg.seq <= summaryUptoSeq;
    if (shouldResetSummary) {
      setRollingSummary(null);
      setSummaryUptoSeq(0);
    }
    if (sessionId) {
      await truncateAssistantSessionFrom(accountScope, sessionId, targetUserMsg.seq).catch(
        () => {},
      );
    }
    void sendPrompt(userPrompt, {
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
    if (msg.seq <= summaryUptoSeq) {
      setRollingSummary(null);
      setSummaryUptoSeq(0);
    }
    if (sessionId) {
      await truncateAssistantSessionFrom(accountScope, sessionId, msg.seq).catch(() => {});
    }
    setMessages(truncated);
    setInput(prevImages?.length ? stripAttachedImageBadge(msg.content) : msg.content);
    if (prevImages?.length) {
      setPendingImages(prevImages.slice(0, 2));
    }
    setTimeout(() => textareaRef.current?.focus(), 30);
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

  const contextBudgetPreview = useMemo(() => {
    const assembled = buildModelMessagesForTurn({
      history: messages,
      newUserPrompt: input,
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
  }, [messages, input, rollingSummary, summaryUptoSeq, activeModelContextLength]);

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
            {!validation.ok && (
              <div className="cmdSetupCallout">
                <div className="cmdSetupCalloutText">
                  <Sparkles size={14} className="cmdGoldIcon" />
                  <span>
                    {L('尚未配置模型服务商或密钥', 'Configure an AI provider & API key in Settings')}
                  </span>
                </div>
                <button
                  type="button"
                  className="cmdSetupCalloutBtn"
                  onClick={openOrdisSettings}
                >
                  {L('前往设置 → Ordis', 'Settings → Ordis')}
                </button>
              </div>
            )}

            <div className="cmdBriefHeader is-codex">
              <div className="cmdBriefHeroHalo" aria-hidden="true">
                <OrdisAvatar
                  size={44}
                  mood={generating ? 'thinking' : 'idle'}
                  appearance={ordisAppearance}
                  reactionKind={liveReaction?.kind ?? null}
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
          </div>
        ) : (
          <div className="cmdTurnList">
            {messages.map(msg => {
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="cmdUserTurn">
                    <div className="cmdUserPromptCard">
                      <span>{msg.content}</span>
                      {!generating && (
                        <button
                          type="button"
                          className="cmdUserEditBtn"
                          title={L('编辑并重发', 'Edit & resend')}
                          aria-label={L('编辑并重发', 'Edit & resend')}
                          onClick={() => void handleEditAndResend(msg)}
                        >
                          <Pencil size={11} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              const isLatestAssistant = msg.id === lastAssistantId;

              return (
                <article
                  key={msg.id}
                  className={'cmdAssistantTurn' + (msg.error ? ' is-error' : '')}
                >
                  <div className="cmdTurnMetaRow">
                    <ToolSummaryPill
                      tools={msg.tools}
                      elapsedMs={msg.elapsedMs}
                      telemetry={msg.telemetry}
                      showDeveloperTrace={configStore.showDeveloperTrace}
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
                          onClick={() => void handleRegenerateLast()}
                        >
                          <RotateCcw size={11} />
                          <span>{L('重试', 'Retry')}</span>
                        </button>
                      )}
                      {!msg.error && msg.content.trim() && (
                        <button
                          type="button"
                          className="cmdCopyTurnBtn"
                          title={
                            voiceSpeaking && speakingMsgId === msg.id
                              ? L('停止朗读', 'Stop speaking')
                              : L('朗读回复', 'Speak reply')
                          }
                          aria-label={
                            voiceSpeaking && speakingMsgId === msg.id
                              ? L('停止朗读', 'Stop speaking')
                              : L('朗读回复', 'Speak reply')
                          }
                          onClick={() => {
                            if (voiceSpeaking && speakingMsgId === msg.id) {
                              stopOrdisSpeech();
                              setSpeakingMsgId(null);
                              return;
                            }
                            setSpeakingMsgId(msg.id);
                            void speakOrdisText(msg.content, voicePrefs, en ? 'en' : 'zh')
                              .catch(err => {
                                setActionNotice(err instanceof Error ? err.message : String(err));
                              })
                              .finally(() => {
                                setSpeakingMsgId(prev => (prev === msg.id ? null : prev));
                              });
                          }}
                        >
                          {voiceSpeaking && speakingMsgId === msg.id ? (
                            <VolumeX size={12} />
                          ) : (
                            <Volume2 size={12} />
                          )}
                          <span>
                            {voiceSpeaking && speakingMsgId === msg.id
                              ? L('停止', 'Stop')
                              : L('朗读', 'Speak')}
                          </span>
                        </button>
                      )}
                      {!msg.error && msg.content.trim() && (
                        <button
                          type="button"
                          className="cmdCopyTurnBtn"
                          title={L('复制 Markdown', 'Copy Markdown')}
                          aria-label={L('复制回复', 'Copy reply')}
                          onClick={() => void copyMessageMarkdown(msg.id, msg.content)}
                        >
                          {copiedId === msg.id ? (
                            <Check size={12} className="cmdMintIcon" />
                          ) : (
                            <Copy size={12} />
                          )}
                          <span>{copiedId === msg.id ? L('已复制', 'Copied') : L('复制', 'Copy')}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {msg.reasoning && (
                    <ReasoningAccordion reasoning={msg.reasoning} en={en} />
                  )}

                  {msg.error ? (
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
                      <p className="cmdErrorCardDesc">{msg.content}</p>
                      {msg.errorInfo?.rawMessage &&
                        msg.errorInfo.rawMessage !== msg.content && (
                          <div className="cmdErrorCardRaw">
                            {msg.errorInfo.statusCode
                              ? `HTTP ${msg.errorInfo.statusCode} · `
                              : ''}
                            {msg.errorInfo.rawMessage.slice(0, 320)}
                          </div>
                        )}
                      <div className="cmdErrorCardActions">
                        {msg.errorInfo?.action === 'open_settings' && (
                          <button
                            type="button"
                            className="cmdGhostCardBtn is-cyan"
                            onClick={openOrdisSettings}
                          >
                            <Settings2 size={12} />
                            <span>{L('前往设置 → Ordis', 'Open Settings → Ordis')}</span>
                          </button>
                        )}
                        {msg.errorInfo?.action === 'new_session' && (
                          <button
                            type="button"
                            className="cmdGhostCardBtn is-gold"
                            onClick={handleStartNewSession}
                          >
                            <SquarePen size={12} />
                            <span>{L('开启新对话', 'New Conversation')}</span>
                          </button>
                        )}
                        {isLatestAssistant && !generating && (
                          <button
                            type="button"
                            className="cmdGhostCardBtn"
                            onClick={() => void handleRegenerateLast()}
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
                              void navigator.clipboard
                                ?.writeText(rawDetail)
                                .then(() => {
                                  setActionNotice(L('已复制完整错误信息', 'Copied error details'));
                                })
                                .catch(() => {});
                            }}
                          >
                            <Copy size={12} />
                            <span>{L('复制详情', 'Copy error')}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <MarkdownMessage
                      content={msg.content}
                      onOpenWiki={url => void handleOpenWiki(url)}
                      onLinkBlocked={url =>
                        setActionNotice(L(`已复制外部链接：${url}`, `Copied external link: ${url}`))
                      }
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
                              onCloseDrawer={onClose ?? (() => {})}
                              onOpenWiki={url => void handleOpenWiki(url)}
                              onOpenTrade={target => void handleOpenTrade(target)}
                              onQuickNavigate={target => void handleQuickNavigate(target)}
                              onFocusTodo={focusTodoInPanel}
                              onOpenHud={() => void handleOpenHudFromCard()}
                              onAddFavorites={handleAddFavoritesFromCard}
                              onCardStateChange={(cardId, patch) =>
                                handleUpdateMessageCard(msg.id, cardId, patch)
                              }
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
                          void sendPrompt(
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

                  {isLatestAssistant && !generating && msg.followUps && msg.followUps.length > 0 && (
                    <div className="cmdFollowUpRow">
                      {msg.followUps.map(chip => (
                        <button
                          key={chip.id}
                          type="button"
                          className="cmdFollowUpChip"
                          onClick={() => void sendPrompt(chip.prompt)}
                        >
                          <Sparkles size={11} className="cmdAccentIcon" />
                          <span>{chip.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}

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

                {streamingDraft.cards.length > 0 && (
                  <div className="cmdBentoStackWrap">
                    {streamingDraft.cards.map(card => (
                      <div key={card.id} className="cmdBentoItemMotion">
                        <ResultCardRenderer
                          card={card}
                          en={en}
                          accountScope={accountScope}
                          onCloseDrawer={onClose ?? (() => {})}
                          onOpenWiki={url => void handleOpenWiki(url)}
                          onOpenTrade={target => void handleOpenTrade(target)}
                          onQuickNavigate={target => void handleQuickNavigate(target)}
                          onFocusTodo={focusTodoInPanel}
                          onOpenHud={() => void handleOpenHudFromCard()}
                          onAddFavorites={handleAddFavoritesFromCard}
                          onCardStateChange={handleUpdateStreamingCard}
                        />
                      </div>
                    ))}
                  </div>
                )}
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

      {/* Floating Glass Pill Composer */}
      <div className="cmdComposerDock">
        {showVisionPrecheckWarning && (
          <div className="ordisVisionWarnBanner" role="status">
            <AlertTriangle size={13} className="cmdGoldIcon" />
            <span>
              {L(
                `当前模型（${activeProfile.model.trim()}）可能不支持识图，建议切换多模态模型或直接粘贴文字配卡。`,
                `Model "${activeProfile.model.trim()}" is likely text-only. Switch to a vision model or paste build text instead.`,
              )}
            </span>
            <button
              type="button"
              className="cmdGhostCardBtn is-cyan"
              onClick={openOrdisSettings}
            >
              {L('切换模型', 'Switch')}
            </button>
          </div>
        )}
        <div className="cmdComposerBox">
          {pendingImages.length > 0 && (
            <div className="ordisComposerImages">
              {pendingImages.map(img => (
                <div key={img.id} className="ordisComposerImgChip">
                  <img src={img.dataUrl} alt={img.name} className="ordisComposerImgThumb" />
                  <button
                    type="button"
                    className="ordisComposerImgRemove"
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
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            className="ordisHiddenFileInput"
            onChange={e => {
              if (e.target.files && e.target.files.length > 0) {
                void handleAttachImages(e.target.files);
                e.target.value = '';
              }
            }}
          />

          <textarea
            ref={textareaRef}
            className="cmdComposerTextarea"
            rows={1}
            placeholder={L(
              '问 Ordis 配卡、刷图、行情，或 Ctrl+V 直接粘贴配卡截图…',
              'Ask Ordis about builds, farming, market, or press Ctrl+V to paste a screenshot…',
            )}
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
                void handleAttachImages(imgFiles);
              }
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void sendPrompt(input);
              }
            }}
          />

          <div className="cmdComposerFooter">
            <div className="cmdComposerMeta">
              <button
                type="button"
                className="ordisAttachImgBtn"
                disabled={generating || pendingImages.length >= 2}
                title={L('上传或 Ctrl+V 粘贴配卡截图', 'Attach or Ctrl+V paste build screenshot')}
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus size={13} />
                <span>{L('识图配卡', 'Image')}</span>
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
                  disabled={generating}
                  title={
                    voiceCaptureState === 'listening'
                      ? L('点击停止语音输入并转写', 'Stop voice capture & transcribe')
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
                      setVoiceCaptureState('idle');
                      return;
                    }
                    setVoiceCaptureState('listening');
                    voiceCaptureRef.current = startOrdisVoiceCapture(
                      voicePrefsRef.current,
                      en ? 'en' : 'zh',
                      {
                        onInterim: text => setInput(text),
                        onTranscribing: () => setVoiceCaptureState('transcribing'),
                        onResult: finalText => {
                          setInput(finalText);
                          if (voicePrefsRef.current.sttAutoSend) {
                            void sendPrompt(finalText);
                          } else {
                            textareaRef.current?.focus();
                          }
                        },
                        onError: msg => setActionNotice(msg),
                        onEnd: () => {
                          voiceCaptureRef.current = null;
                          setVoiceCaptureState('idle');
                        },
                      },
                    );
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
              {configStore.showDeveloperTrace && (messages.length > 0 || input.trim().length > 0) && (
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
              <button
                type="button"
                className="cmdSendBtn is-stop"
                aria-label={L('停止生成', 'Stop generation')}
                title={L('停止生成（立即中断流式请求）', 'Stop generation')}
                onClick={handleStop}
              >
                <Square size={11} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                className="cmdSendBtn"
                disabled={!input.trim() && pendingImages.length === 0}
                aria-label={L('发送', 'Send')}
                title={L('发送 (Enter)', 'Send (Enter)')}
                onClick={() => void sendPrompt(input)}
              >
                <ArrowUp size={16} strokeWidth={2.3} />
              </button>
            )}
          </div>
        </div>
      </div>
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
            <span className={'cmdEmblem' + (generating ? ' is-speaking' : '')} aria-hidden="true">
              <OrdisAvatar
                size={24}
                mood={
                  generating
                    ? 'thinking'
                    : liveReaction &&
                        (liveReaction.kind === 'plat_gain' || liveReaction.kind === 'aya_exchange')
                      ? 'happy'
                      : 'idle'
                }
                appearance={ordisAppearance}
                reactionKind={liveReaction?.kind ?? null}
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
    </section>
  );
}
