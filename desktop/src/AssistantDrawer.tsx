import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Award,
  Check,
  ChevronDown,
  Clock,
  Coins,
  Columns2,
  Compass,
  Copy,
  Flame,
  History,
  ImagePlus,
  ListChecks,
  Loader2,
  Pencil,
  PictureInPicture2,
  RotateCcw,
  Settings2,
  Sparkles,
  Square,
  SquarePen,
  Store,
  X,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useAccounts } from './AccountProvider';
import { MOTION_DURATIONS, MOTION_EASE, MOTION_SPRINGS } from './motionModel';
import { TabPill, useMotion } from './MotionProvider';
import { loadLedger, native, type Ledger } from './api';
import {
  fetchProviderModels,
  runAssistantTurnStream,
  testAssistantConnection,
  type AssistantImageAttachment,
  type AssistantToolActivity,
} from './assistantClient';
import { compressImageFileForAssistant } from './assistant/imageImportRuntime';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_PROFILES_STORAGE_KEY,
  getActiveAssistantProfile,
  getAssistantPreset,
  isLoopbackBaseUrl,
  parseStoredAssistantConfigStore,
  serializeAssistantConfig,
  serializeAssistantConfigStore,
  switchActiveAssistantProfile,
  updateActiveAssistantProfile,
  updateProfileCapabilities,
  validateAssistantBaseUrl,
  validateAssistantConfig,
  type AssistantConfig,
  type AssistantConfigStoreV2,
  type AssistantPresetId,
  type AssistantProtocol,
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
  clearAssistantProfileKey,
  createTauriAssistantHooks,
  listSavedAssistantKeyProfiles,
  loadAssistantStaticData,
  migrateLegacyAssistantKey,
  saveAssistantProfileKey,
  type AssistantStaticData,
  type LiveCollectionWithUpgrades,
} from './assistantRuntime';
import { buildModelMessagesForTurn } from './assistant/contextWindowModel';
import { classifyAssistantError, isAbortError } from './assistant/errorModel';
import type { AssistantAmbientContext, AssistantPersona } from './assistant/promptModel';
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
  type AssistantSessionSummary,
  type StoredUiMessage,
} from './assistant/sessionRuntime';
import {
  buildDynamicStarters,
  type DynamicStarterIcon,
} from './assistant/suggestionsModel';
import ResultCardRenderer from './assistant/ui/ResultCardRenderer';
import SessionHistoryPopover from './assistant/ui/SessionHistoryPopover';
import { ReasoningAccordion, ToolSummaryPill } from './assistant/ui/TraceInspector';
import { useEscapeHandler } from './escapeStack';
import MarkdownMessage from './MarkdownMessage';
import OrdisAvatar from './OrdisAvatar';
import { OrdisReactionInlineBanner } from './OrdisReactionFx';
import { useOrdisAppearance } from './useOrdisAppearance';
import { broadcastOrdisLiveReaction, useOrdisLiveReaction } from './useOrdisReactionPrefs';
import ProviderSettingsModal, { type SettingsNotice } from './ProviderSettingsModal';
import TodoPanel, { type TodoFilter } from './TodoPanel';
import {
  isTodoHudOpen,
  openTodoHud,
  subscribeTodoHudState,
  toggleTodoHud,
} from './todoRuntime';
import { useCollectionSnapshot } from './useCollectionSnapshot';
import { useMarketPrices } from './useMarketPrices';
import { useTodos } from './useTodos';
import { useWorld } from './WorldProvider';
import './assistantDrawer.css';

type ActiveTab = 'copilot' | 'todo';

type StreamingDraft = {
  id: string;
  content: string;
  reasoning: string;
  tools: AssistantToolActivity[];
  cards: AssistantResultCard[];
};

const SPLIT_STORAGE_KEY = 'tennoledger.cmd.split.v1';
const sessionModelsCache = new Map<string, AssistantRemoteModel[]>();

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

function loadSplitPreference(): boolean {
  try {
    return localStorage.getItem(SPLIT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function modelCacheKey(protocol: AssistantProtocol, baseUrl: string): string | null {
  const check = validateAssistantBaseUrl(baseUrl);
  if (!check.ok) return null;
  return `${protocol}|${check.normalizedUrl}`;
}

export default function AssistantDrawer({
  open,
  initialTab,
  activePage = 'foundry',
  activeSubView,
  focusedItem,
  queuedPrompt,
  onConsumeQueuedPrompt,
  onClose,
  onNavigate,
  onActivityChange,
}: {
  open: boolean;
  initialTab?: ActiveTab;
  activePage?: AssistantAppPage;
  activeSubView?: string;
  focusedItem?: AssistantAmbientContext['focusedItem'];
  queuedPrompt?: {
    id: number;
    prompt: string;
    autoSend?: boolean;
    images?: readonly AssistantImageAttachment[];
  } | null;
  onConsumeQueuedPrompt?: () => void;
  onClose: () => void;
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

  const [activeTab, setActiveTab] = useState<ActiveTab>(initialTab ?? 'copilot');
  const [todoFilter, setTodoFilter] = useState<TodoFilter>('all');
  const [highlightTodoId, setHighlightTodoId] = useState<string | null>(null);
  const [splitPref, setSplitPref] = useState<boolean>(loadSplitPreference);
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );
  const [ordisAppearance] = useOrdisAppearance();
  const [hudOpen, setHudOpen] = useState(false);

  // Multi-profile configuration store & DPAPI key index
  const [configStore, setConfigStore] = useState<AssistantConfigStoreV2>(loadConfigStoreFromStorage);
  const activeProfile = useMemo(() => getActiveAssistantProfile(configStore), [configStore]);
  const [savedKeyProfiles, setSavedKeyProfiles] = useState<string[]>([]);
  const [keyChecked, setKeyChecked] = useState(false);
  const [inlineKey, setInlineKey] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState<SettingsNotice | null>(null);

  const [remoteModels, setRemoteModels] = useState<AssistantRemoteModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelFilter, setModelFilter] = useState('');

  const [staticData, setStaticData] = useState<AssistantStaticData | null>(null);
  const [ledgerData, setLedgerData] = useState<Ledger | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [contextError, setContextError] = useState('');

  // Persistent multi-session state
  const [sessions, setSessions] = useState<AssistantSessionSummary[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionTitle, setSessionTitle] = useState('');
  const [sessionCreatedAtMs, setSessionCreatedAtMs] = useState<number>(Date.now);
  const [rollingSummary, setRollingSummary] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [messages, setMessages] = useState<StoredUiMessage[]>([]);

  // Streaming & composer state
  const [input, setInput] = useState('');
  const [pendingImages, setPendingImages] = useState<AssistantImageAttachment[]>([]);
  const [generating, setGenerating] = useState(false);
  const [streamingDraft, setStreamingDraft] = useState<StreamingDraft | null>(null);
  const [lastCompletedAt, setLastCompletedAt] = useState(0);
  const [actionNotice, setActionNotice] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const modelsAbortRef = useRef<AbortController | null>(null);
  const testAbortRef = useRef<AbortController | null>(null);
  const sessionEpochRef = useRef<number>(0);
  const loadedScopeRef = useRef<string | null>(null);
  const autoFetchedKeysRef = useRef<Set<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pinnedToBottomRef = useRef(true);
  const consumedPromptIdRef = useRef<number>(0);

  const hasSavedKey = useMemo(
    () => savedKeyProfiles.includes(activeProfile.id),
    [savedKeyProfiles, activeProfile.id],
  );

  const canSplit = viewportWidth >= 980;
  const splitMode = canSplit && splitPref;

  useEffect(() => {
    onActivityChange?.({ busy: generating, lastCompletedAt });
  }, [generating, lastCompletedAt, onActivityChange]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (open && initialTab) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    try {
      localStorage.setItem(SPLIT_STORAGE_KEY, splitPref ? '1' : '0');
    } catch {
      // Ignore storage failures.
    }
  }, [splitPref]);

  // Persist v2 profile store + mirror active profile to v1 key for backwards compatibility.
  useEffect(() => {
    try {
      localStorage.setItem(ASSISTANT_PROFILES_STORAGE_KEY, serializeAssistantConfigStore(configStore));
      localStorage.setItem(ASSISTANT_CONFIG_STORAGE_KEY, serializeAssistantConfig(activeProfile));
    } catch {
      // Ignore storage quota failures.
    }
  }, [configStore, activeProfile]);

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

  useEscapeHandler(open, () => {
    if (historyOpen) {
      setHistoryOpen(false);
      return true;
    }
    onClose();
    return true;
  });

  // Lazily load static catalog & multi-profile DPAPI key list (+ auto-migrate TLAI1 legacy key) when opened.
  useEffect(() => {
    if (!open) return;
    let alive = true;

    if (!keyChecked) {
      void listSavedAssistantKeyProfiles()
        .then(async profiles => {
          if (!alive) return;
          if (profiles.includes('__legacy__')) {
            try {
              await migrateLegacyAssistantKey(activeProfile.id);
              const refreshed = await listSavedAssistantKeyProfiles();
              if (!alive) return;
              setSavedKeyProfiles(refreshed);
              setKeyChecked(true);
              return;
            } catch {
              // Fall through with existing list
            }
          }
          setSavedKeyProfiles(profiles);
          setKeyChecked(true);
        })
        .catch(() => {
          if (alive) setKeyChecked(true);
        });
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
  }, [open, keyChecked, staticData, loadingContext, activeProfile.id]);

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
      setSessionId(null);
      setSessionTitle('');
      setRollingSummary(null);
      setMessages([]);
      setStreamingDraft(null);
      setGenerating(false);
    }
    loadedScopeRef.current = accountScope;

    if (!open) return;
    let alive = true;
    const epoch = sessionEpochRef.current;
    const shouldRestoreLatest = scopeChanged || (!sessionId && messages.length === 0);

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
      abortRef.current?.abort();
      modelsAbortRef.current?.abort();
      testAbortRef.current?.abort();
    };
  }, []);

  // Abort in-flight connection test when settings modal closes.
  useEffect(() => {
    if (!settingsOpen) {
      testAbortRef.current?.abort();
      testAbortRef.current = null;
      setTestBusy(false);
    }
  }, [settingsOpen]);

  useEffect(() => {
    if (open && (activeTab === 'copilot' || splitMode) && !settingsOpen) {
      setTimeout(() => textareaRef.current?.focus(), 40);
    }
  }, [open, activeTab, splitMode, settingsOpen]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [input, open, activeTab, splitMode]);

  // Sticky auto-scroll: only pull to bottom if user has not scrolled upward.
  useEffect(() => {
    if (!open) return;
    const node = listRef.current;
    if (node && pinnedToBottomRef.current) {
      node.scrollTop = node.scrollHeight;
    }
  }, [open, messages, streamingDraft, generating]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      modelsAbortRef.current?.abort();
    };
  }, []);

  const validation = useMemo(
    () => validateAssistantConfig(activeProfile, hasSavedKey, inlineKey),
    [activeProfile, hasSavedKey, inlineKey],
  );

  const activePreset = useMemo(
    () => getAssistantPreset(activeProfile.presetId),
    [activeProfile.presetId],
  );
  const isLocalEndpoint = useMemo(
    () => isLoopbackBaseUrl(activeProfile.baseUrl),
    [activeProfile.baseUrl],
  );
  const currentModelsKey = useMemo(
    () => modelCacheKey(activeProfile.protocol, activeProfile.baseUrl),
    [activeProfile.protocol, activeProfile.baseUrl],
  );

  useEffect(() => {
    modelsAbortRef.current?.abort();
    modelsAbortRef.current = null;
    setModelsLoading(false);
    setModelsError('');
    setModelFilter('');
    if (currentModelsKey && sessionModelsCache.has(currentModelsKey)) {
      setRemoteModels(sessionModelsCache.get(currentModelsKey) ?? []);
    } else {
      setRemoteModels([]);
    }
  }, [currentModelsKey]);

  const handleFetchModels = useCallback(
    async (options: { silent?: boolean; forceOpenPicker?: boolean } = {}) => {
      const key = modelCacheKey(activeProfile.protocol, activeProfile.baseUrl);
      if (!key) {
        if (!options.silent) {
          setModelsError(L('请先填写有效的 API Base URL', 'Enter a valid API Base URL first'));
        }
        return;
      }
      modelsAbortRef.current?.abort();
      const controller = new AbortController();
      modelsAbortRef.current = controller;
      setModelsLoading(true);
      setModelsError('');

      try {
        const res = await fetchProviderModels({
          config: activeProfile,
          profileId: activeProfile.id,
          hasSavedKey,
          inlineApiKey: inlineKey,
          lang,
          abortSignal: controller.signal,
        });
        if (controller.signal.aborted || modelsAbortRef.current !== controller) return;
        sessionModelsCache.set(key, res.models);
        setRemoteModels(res.models);
        if (options.forceOpenPicker && res.models.length > 0) {
          setModelPickerOpen(true);
        }
        if (res.models.length === 0 && !options.silent) {
          setModelsError(
            L(
              '接口返回了空模型列表，可继续手动输入模型 ID。',
              'Provider returned an empty list; type any model ID manually.',
            ),
          );
        }
      } catch (err) {
        if (controller.signal.aborted || modelsAbortRef.current !== controller) return;
        setModelsError(err instanceof Error ? err.message : String(err));
      } finally {
        if (modelsAbortRef.current === controller) {
          modelsAbortRef.current = null;
          setModelsLoading(false);
        }
      }
    },
    [activeProfile, hasSavedKey, inlineKey, lang, en],
  );

  useEffect(() => {
    if (!open || !settingsOpen || !keyChecked || !currentModelsKey) return;
    if (sessionModelsCache.has(currentModelsKey)) return;
    if (autoFetchedKeysRef.current.has(currentModelsKey)) return;
    const readyToFetch =
      hasSavedKey ||
      inlineKey.trim().length > 0 ||
      !activeProfile.requiresApiKey ||
      isLocalEndpoint;
    if (!readyToFetch) return;
    autoFetchedKeysRef.current.add(currentModelsKey);
    void handleFetchModels({ silent: true, forceOpenPicker: false });
  }, [
    open,
    settingsOpen,
    keyChecked,
    currentModelsKey,
    hasSavedKey,
    inlineKey,
    activeProfile.requiresApiKey,
    isLocalEndpoint,
    handleFetchModels,
  ]);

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
      }),
    [ambientContext, world.status, en],
  );

  const activeModelContextLength = useMemo(() => {
    const matched = remoteModels.find(m => m.id === activeProfile.model.trim());
    return matched?.contextLength;
  }, [remoteModels, activeProfile.model]);

  async function refreshSessionList(expectedEpoch?: number) {
    const epoch = expectedEpoch ?? sessionEpochRef.current;
    try {
      const list = await listAssistantSessions(accountScope, 50);
      if (sessionEpochRef.current === epoch) {
        setSessions(list);
      }
    } catch {
      // Ignore refresh failures
    }
  }

  function handleStartNewSession() {
    if (generating) return;
    sessionEpochRef.current += 1;
    setSessionId(null);
    setSessionTitle('');
    setSessionCreatedAtMs(Date.now());
    setRollingSummary(null);
    setMessages([]);
    setStreamingDraft(null);
    setActionNotice('');
  }

  async function handleSelectSession(targetId: string) {
    if (generating) return;
    const epoch = (sessionEpochRef.current += 1);
    try {
      const detail = await loadAssistantSession(accountScope, targetId);
      if (!detail || sessionEpochRef.current !== epoch) return;
      setSessionId(detail.id);
      setSessionTitle(detail.title);
      setSessionCreatedAtMs(detail.createdAtMs);
      setRollingSummary(detail.rollingSummary ?? null);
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
    await deleteAssistantSession(accountScope, targetId);
    if (targetId === sessionId) {
      handleStartNewSession();
    }
    await refreshSessionList();
  }

  function handleSelectPreset(presetId: AssistantPresetId) {
    testAbortRef.current?.abort();
    testAbortRef.current = null;
    setTestBusy(false);
    setConfigStore(prev => switchActiveAssistantProfile(prev, presetId));
    setInlineKey('');
    setSettingsNotice(null);
  }

  function handleConfigChange(next: AssistantConfig) {
    setConfigStore(prev => updateActiveAssistantProfile(prev, next));
  }

  function handlePersonaChange(persona: AssistantPersona) {
    setConfigStore(prev => ({ ...prev, persona }));
  }

  function handleShowDeveloperTraceChange(showDeveloperTrace: boolean) {
    setConfigStore(prev => ({ ...prev, showDeveloperTrace }));
  }

  async function handleSaveKey() {
    const trimmed = inlineKey.trim();
    if (!trimmed) {
      setSettingsNotice({ tone: 'error', text: L('请先输入 API 密钥', 'Enter an API key first') });
      return;
    }
    setKeyBusy(true);
    setSettingsNotice(null);
    try {
      await saveAssistantProfileKey(activeProfile.id, trimmed);
      const updated = await listSavedAssistantKeyProfiles();
      setSavedKeyProfiles(updated);
      setInlineKey('');
      if (currentModelsKey) {
        autoFetchedKeysRef.current.delete(currentModelsKey);
        sessionModelsCache.delete(currentModelsKey);
      }
      setSettingsNotice({
        tone: 'ok',
        text: L(
          `已为「${activeProfile.id}」通过 DPAPI 独立加密保存`,
          `Encrypted & saved for "${activeProfile.id}" via DPAPI`,
        ),
      });
    } catch (err) {
      setSettingsNotice({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleClearKey() {
    setKeyBusy(true);
    setSettingsNotice(null);
    try {
      await clearAssistantProfileKey(activeProfile.id);
      const updated = await listSavedAssistantKeyProfiles();
      setSavedKeyProfiles(updated);
      setSettingsNotice({
        tone: 'neutral',
        text: L(`已清除「${activeProfile.id}」的保存密钥`, `Cleared key for "${activeProfile.id}"`),
      });
    } catch (err) {
      setSettingsNotice({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleTestConnection() {
    testAbortRef.current?.abort();
    const controller = new AbortController();
    testAbortRef.current = controller;
    const targetProfileId = activeProfile.id;
    const checkedModel = activeProfile.model.trim();
    setTestBusy(true);
    setSettingsNotice(null);
    try {
      const result = await testAssistantConnection({
        config: activeProfile,
        profileId: targetProfileId,
        hasSavedKey,
        inlineApiKey: inlineKey,
        lang,
        probeTools: true,
        abortSignal: controller.signal,
      });
      if (controller.signal.aborted || testAbortRef.current !== controller) return;
      setConfigStore(prev =>
        updateProfileCapabilities(prev, targetProfileId, {
          toolCalling: result.toolCalling,
          checkedAt: new Date().toISOString(),
          checkedModel,
        }),
      );
      if (result.toolCalling === 'unsupported') {
        setSettingsNotice({
          tone: 'error',
          text: en
            ? (result.toolCallingWarningEn ?? `Connected (${result.latencyMs}ms) · Tools unsupported`)
            : (result.toolCallingWarningZh ?? `连接成功（${result.latencyMs}ms）· 不支持工具调用`),
        });
      } else {
        setSettingsNotice({
          tone: 'ok',
          text: L(
            `连接成功 · ${result.latencyMs}ms${result.toolCalling === 'supported' ? ' · 支持本地工具调用' : ''}`,
            `Connected · ${result.latencyMs}ms${result.toolCalling === 'supported' ? ' · Tools OK' : ''}`,
          ),
        });
      }
    } catch (err) {
      if (controller.signal.aborted || testAbortRef.current !== controller) return;
      setSettingsNotice({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      if (testAbortRef.current === controller) {
        testAbortRef.current = null;
        setTestBusy(false);
      }
    }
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

  async function handleToggleHud() {
    setActionNotice('');
    if (!native) {
      setActionNotice(
        L(
          '置顶战术 HUD 窗口仅在桌面版可用（预览可访问 ?todoHud=1）',
          'Always-on-top HUD requires desktop app (preview at ?todoHud=1)',
        ),
      );
      return;
    }
    try {
      const nextOpen = await toggleTodoHud();
      setHudOpen(nextOpen);
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : String(err));
    }
  }

  const handleOpenHudFromCard = useCallback(async () => {
    setActionNotice('');
    if (!native) {
      setActionNotice(L('置顶 HUD 窗口仅在桌面版可用', 'Always-on-top HUD requires desktop app'));
      return;
    }
    try {
      await openTodoHud();
      setHudOpen(true);
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : String(err));
    }
  }, [en]);

  const focusTodoInPanel = useCallback(
    (todoId?: string, readyOnly = false) => {
      setTodoFilter(readyOnly ? 'ready' : 'all');
      if (!splitMode) {
        setActiveTab('todo');
      }
      if (todoId) {
        setHighlightTodoId(todoId);
        setTimeout(() => setHighlightTodoId(curr => (curr === todoId ? null : curr)), 2400);
      }
    },
    [splitMode],
  );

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
      if ((!prompt && attachedImages.length === 0) || generating) return;

      if (!validation.ok) {
        setSettingsOpen(true);
        const first = validation.errors[0];
        setSettingsNotice({ tone: 'error', text: en ? first.messageEn : first.messageZh });
        return;
      }

      let ctx = liveContext;
      if (!ctx) {
        setLoadingContext(true);
        try {
          const data = await loadAssistantStaticData();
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
          setContextError(err instanceof Error ? err.message : String(err));
          setLoadingContext(false);
          return;
        } finally {
          setLoadingContext(false);
        }
      }

      const historyBase = options?.baseHistory ?? messages;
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

      const assembled = buildModelMessagesForTurn({
        history: historyBase,
        newUserPrompt: prompt,
        rollingSummary,
        contextLength: activeModelContextLength,
      });
      const turnMessages =
        attachedImages.length > 0 && assembled.messages.length > 0
          ? assembled.messages.map((m, idx) =>
              idx === assembled.messages.length - 1
                ? { ...m, images: attachedImages }
                : m,
            )
          : assembled.messages;

      const draftId = `a-${nowMs + 1}-${Math.random().toString(36).slice(2, 7)}`;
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

      const controller = new AbortController();
      abortRef.current = controller;
      const turnEpoch = (sessionEpochRef.current += 1);
      const turnScope = accountScope;

      // 50ms throttled streaming buffer to avoid re-parsing ReactMarkdown on every single token.
      let bufferedText = '';
      let bufferedReasoning = '';
      const turnToolLog: AssistantToolActivity[] = [];
      let liveCards: AssistantResultCard[] = [];
      let flushTimer: ReturnType<typeof setTimeout> | null = null;

      const flushDraft = () => {
        flushTimer = null;
        if (sessionEpochRef.current !== turnEpoch) return;
        setStreamingDraft({
          id: draftId,
          content: bufferedText,
          reasoning: bufferedReasoning,
          tools: [...turnToolLog],
          cards: [...liveCards],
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
          hasSavedKey,
          inlineApiKey: inlineKey,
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
        const assistantMsg: StoredUiMessage = {
          id: draftId,
          seq: nextSeq + 1,
          role: 'assistant',
          content:
            response.text ||
            (response.cards.length > 0
              ? L('已为你检索并整理以下战术结果：', 'Here are the tactical results from local engines:')
              : L('（模型未返回文本内容）', '(Model returned an empty response)')),
          ...(response.reasoning ? { reasoning: response.reasoning } : {}),
          ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
          ...(response.cards.length > 0 ? { cards: response.cards } : {}),
          ...(response.memory ? { memory: response.memory } : {}),
          ...(response.followUps.length > 0 ? { followUps: response.followUps } : {}),
          telemetry: response.telemetry,
          elapsedMs: response.telemetry.totalDurationMs,
          ...(controller.signal.aborted ? { stopped: true } : {}),
          createdAtMs: doneAt,
        };

        if (sessionEpochRef.current === turnEpoch) {
          setMessages(prev => [...prev, assistantMsg]);
          setStreamingDraft(null);
          setLastCompletedAt(doneAt);
        }

        void saveAssistantTurn(
          turnScope,
          {
            id: activeSessId,
            title: activeSessTitle,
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
      } catch (err) {
        if (flushTimer !== null) clearTimeout(flushTimer);
        const doneAt = Date.now();
        const stillCurrent = sessionEpochRef.current === turnEpoch;

        if (controller.signal.aborted || isAbortError(err)) {
          const partialMsg: StoredUiMessage = {
            id: draftId,
            seq: nextSeq + 1,
            role: 'assistant',
            content:
              bufferedText.trim() ||
              L('已停止本次生成。', 'Generation stopped.'),
            ...(bufferedReasoning.trim() ? { reasoning: bufferedReasoning.trim() } : {}),
            ...(turnToolLog.length > 0 ? { tools: [...turnToolLog] } : {}),
            ...(liveCards.length > 0 ? { cards: [...liveCards] } : {}),
            stopped: true,
            createdAtMs: doneAt,
          };
          if (stillCurrent) {
            setMessages(prev => [...prev, partialMsg]);
            setStreamingDraft(null);
          }
          void saveAssistantTurn(
            turnScope,
            {
              id: activeSessId,
              title: activeSessTitle,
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
        } else if (stillCurrent) {
          const classified = classifyAssistantError(err, { isLocalEndpoint });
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
      } finally {
        if (abortRef.current === controller) {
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
      activeModelContextLength,
      activeProfile,
      hasSavedKey,
      inlineKey,
      configStore.persona,
      ambientContext,
      hooks,
      accountScope,
      isLocalEndpoint,
      pendingImages,
    ],
  );

  // Consume external prompt requests from Ordis Companion reaction CTAs or ItemDetails.
  useEffect(() => {
    if (!open || !queuedPrompt || queuedPrompt.id === consumedPromptIdRef.current) return;
    consumedPromptIdRef.current = queuedPrompt.id;
    setActiveTab('copilot');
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
  }, [open, queuedPrompt, onConsumeQueuedPrompt, validation.ok, generating, sendPrompt]);

  async function handleRegenerateLast() {
    if (generating || messages.length === 0) return;
    const lastUserIdx = [...messages].reverse().findIndex(m => m.role === 'user');
    if (lastUserIdx < 0) return;
    const actualIdx = messages.length - 1 - lastUserIdx;
    const userPrompt = messages[actualIdx].content;
    const truncated = messages.slice(0, actualIdx);
    if (sessionId) {
      await truncateAssistantSessionFrom(accountScope, sessionId, messages[actualIdx].seq).catch(
        () => {},
      );
    }
    void sendPrompt(userPrompt, { baseHistory: truncated, reuseSessionId: sessionId });
  }

  async function handleEditAndResend(msg: StoredUiMessage) {
    if (generating) return;
    const idx = messages.findIndex(m => m.id === msg.id);
    if (idx < 0) return;
    const truncated = messages.slice(0, idx);
    if (sessionId) {
      await truncateAssistantSessionFrom(accountScope, sessionId, msg.seq).catch(() => {});
    }
    setMessages(truncated);
    setInput(msg.content);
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

  const engineTelemetryTooltip = loadingContext
    ? L('正在加载本地星际战甲索引…', 'Loading local Warframe engine data…')
    : staticData
      ? L(
          `本地引擎就绪 · 10 项工具 · 目录 ${staticData.catalog.length} 项 · 遗物 ${staticData.relics.length}${snapshot ? ' · 已同步游戏库存' : ' · 尚未同步库存'}`,
          `Engine ready · 10 tools · ${staticData.catalog.length} items · ${staticData.relics.length} relics${snapshot ? ' · Inventory synced' : ' · Inventory unsynced'}`,
        )
      : L('引擎待命', 'Engine standby');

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
                    {L('尚未配置模型服务商或密钥', 'Configure an AI provider & API key to begin')}
                  </span>
                </div>
                <button
                  type="button"
                  className="cmdSetupCalloutBtn"
                  onClick={() => setSettingsOpen(true)}
                >
                  {L('立即配置 →', 'Configure →')}
                </button>
              </div>
            )}

            <div className="cmdBriefHeader">
              <span className="cmdEyebrow">CEPHALON ORDIS · ORBITER ASSISTANT</span>
              <h3>
                {L('指挥官，Ordis 随时为您效劳。', 'Operator, Ordis is at your service.')}
              </h3>
              <p>
                {L(
                  '今天想查什么材料、规划刷图、还是看看市场行情？',
                  'What can I help with today — crafting materials, farming routes, builds, or market prices?',
                )}
              </p>
              <span className="cmdContextHint">
                {L(
                  `当前页面：${activePage}${activeSubView ? ` · ${activeSubView}` : ''} · 已接入本地目录、库存与实时盘口`,
                  `Context: ${activePage}${activeSubView ? ` · ${activeSubView}` : ''} · Local catalog, inventory & live market`,
                )}
              </span>
            </div>

            <div className="cmdStarterGrid">
              {starterCards.map(item => {
                const Icon = STARTER_ICON_MAP[item.icon] ?? Sparkles;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="cmdStarterCard"
                    onClick={() => void sendPrompt(item.prompt)}
                  >
                    <div className="cmdStarterTop">
                      <span className={`cmdStarterIcon is-${item.tone}`}>
                        <Icon size={14} strokeWidth={1.9} />
                      </span>
                      <span className="cmdStarterTitle">{item.title}</span>
                    </div>
                    <span className="cmdStarterCaption">{item.caption}</span>
                  </button>
                );
              })}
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
                      <div className="cmdErrorCardActions">
                        {msg.errorInfo?.action === 'open_settings' && (
                          <button
                            type="button"
                            className="cmdGhostCardBtn is-gold"
                            onClick={() => setSettingsOpen(true)}
                          >
                            <Settings2 size={12} />
                            <span>{L('检查模型与密钥配置', 'Open Provider Settings')}</span>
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
                              onCloseDrawer={onClose}
                              onOpenWiki={url => void handleOpenWiki(url)}
                              onOpenTrade={target => void handleOpenTrade(target)}
                              onQuickNavigate={target => void handleQuickNavigate(target)}
                              onFocusTodo={focusTodoInPanel}
                              onOpenHud={() => void handleOpenHudFromCard()}
                              onAddFavorites={handleAddFavoritesFromCard}
                            />
                          </m.div>
                        );
                      })}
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
                          <Sparkles size={11} className="cmdGoldIcon" />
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
                          onCloseDrawer={onClose}
                          onOpenWiki={url => void handleOpenWiki(url)}
                          onOpenTrade={target => void handleOpenTrade(target)}
                          onQuickNavigate={target => void handleQuickNavigate(target)}
                          onFocusTodo={focusTodoInPanel}
                          onOpenHud={() => void handleOpenHudFromCard()}
                          onAddFavorites={handleAddFavoritesFromCard}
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
            <div className="cmdComposerMeta" title={engineTelemetryTooltip}>
              <i
                className={
                  'cmdEngineDot ' +
                  (loadingContext ? 'is-gold' : staticData && snapshot ? 'is-mint' : 'is-gold')
                }
                aria-hidden="true"
              />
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
              <span>
                {L('Enter 发送 · Ctrl+V 贴图', 'Enter send · Ctrl+V image')}
              </span>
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

  const todoPane = open ? (
    <div className="cmdTodoPane">
      <TodoPanel
        todosState={todosState}
        en={en}
        filter={todoFilter}
        onFilterChange={setTodoFilter}
        highlightTodoId={highlightTodoId}
      />
    </div>
  ) : null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <m.div
          key="cmd-drawer-backdrop"
          className="cmdBackdrop"
          role="presentation"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.1 : 0.18, ease: 'easeOut' }}
          onMouseDown={e => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <m.aside
            className={'cmdSheet' + (splitMode ? ' is-split' : '')}
            role="dialog"
            aria-modal="true"
            aria-label={L('Ordis · 中枢助手', 'Ordis · Cephalon Assistant')}
            initial={reduced ? { opacity: 0 } : { x: 40, opacity: 0.6 }}
            animate={reduced ? { opacity: 1 } : { x: 0, opacity: 1 }}
            exit={
              reduced
                ? { opacity: 0, transition: { duration: 0.1, ease: 'easeOut' } }
                : { x: 28, opacity: 0, transition: { duration: 0.15, ease: MOTION_EASE.outQuart } }
            }
            transition={reduced ? { duration: 0.1, ease: 'easeOut' } : MOTION_SPRINGS.panel}
          >
            {/* 52px Persistent Top Command Bar */}
            <header className="cmdTopBar">
              <div className="cmdBrand">
                <span className={'cmdEmblem' + (generating ? ' is-speaking' : '')} aria-hidden="true">
                  <OrdisAvatar
                    size={28}
                    mood={
                      generating
                        ? 'thinking'
                        : liveReaction &&
                            (liveReaction.kind === 'plat_gain' || liveReaction.kind === 'aya_exchange')
                          ? 'happy'
                          : todosState.counts.triggeredNowCount > 0
                            ? 'ready'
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
                  <span className="cmdBrandSubtitle">
                    {L('中枢助手', 'Cephalon Assistant')}
                  </span>
                </div>
              </div>

              <button
                type="button"
                className={
                  'cmdReadyPill' +
                  (todosState.counts.readyNowCount > 0 ? ' is-live' : '') +
                  (todosState.counts.triggeredNowCount > 0 ? ' is-triggered' : '')
                }
                title={L('查看当前可执行的目标', 'Jump to actionable goals')}
                onClick={() => focusTodoInPanel(undefined, todosState.counts.readyNowCount > 0)}
              >
                {todosState.counts.readyNowCount > 0 && (
                  <i className="cmdPulseDot" aria-hidden="true" />
                )}
                <span className="cmdTabular">
                  {todosState.counts.triggeredNowCount > 0
                    ? L(
                        `${todosState.counts.triggeredNowCount} 项窗口开启`,
                        `${todosState.counts.triggeredNowCount} live now`,
                      )
                    : todosState.counts.readyNowCount > 0
                      ? L(
                          `${todosState.counts.readyNowCount} 项当前可做`,
                          `${todosState.counts.readyNowCount} ready`,
                        )
                      : L('全部待命', 'Standby')}
                </span>
              </button>

              <button
                type="button"
                className="cmdModelPill"
                title={L(
                  '点击配置模型服务商、独立加密密钥与 Ordis 风格',
                  'Configure provider profiles, encrypted keys & Ordis voice',
                )}
                onClick={() => setSettingsOpen(true)}
              >
                <i
                  className={'cmdModelDot ' + (validation.ok ? 'is-ok' : 'is-warn')}
                  aria-hidden="true"
                />
                <span className="cmdModelPillText">{modelPillLabel}</span>
                <ChevronDown size={13} />
              </button>

              <div className="cmdTopActions">
                <button
                  type="button"
                  className={'cmdIconBtn' + (historyOpen ? ' is-gold-active' : '')}
                  aria-expanded={historyOpen}
                  aria-label={L('历史会话', 'Session history')}
                  title={L('历史会话（按账号自动保存）', 'Conversation history')}
                  onClick={() => {
                    setHistoryOpen(v => !v);
                    if (!historyOpen) void refreshSessionList();
                  }}
                >
                  <History size={15} />
                </button>

                <button
                  type="button"
                  className={'cmdIconBtn' + (hudOpen ? ' is-mint-active' : '')}
                  aria-pressed={hudOpen}
                  aria-label={L('置顶 Todo 浮窗', 'Toggle Pinned Todo HUD')}
                  title={L('置顶 Todo 浮窗 (Alt+Shift+T)', 'Pin Todo HUD (Alt+Shift+T)')}
                  onClick={() => void handleToggleHud()}
                >
                  <PictureInPicture2 size={15} />
                </button>

                {canSplit && (
                  <button
                    type="button"
                    className={'cmdIconBtn' + (splitMode ? ' is-gold-active' : '')}
                    aria-pressed={splitMode}
                    aria-label={L('分屏并排显示', 'Toggle Split View')}
                    title={L(
                      '分屏并排显示（对话 + 目标）',
                      'Side-by-side Split View (Chat + Todo)',
                    )}
                    onClick={() => setSplitPref(v => !v)}
                  >
                    <Columns2 size={15} />
                  </button>
                )}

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

                <button
                  type="button"
                  className="cmdIconBtn"
                  aria-label={L('关闭 Ordis', 'Close Ordis')}
                  title={L('关闭 (Esc)', 'Close (Esc)')}
                  onClick={onClose}
                >
                  <X size={16} />
                </button>
              </div>

              <SessionHistoryPopover
                open={historyOpen}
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
              />
            </header>

            <OrdisReactionInlineBanner
              reaction={liveReaction}
              en={en}
              reduced={reduced}
              onDismiss={() => broadcastOrdisLiveReaction(null)}
            />

            {!splitMode && (
              <div className="cmdSegBar">
                <div
                  className="cmdSegTrough"
                  role="tablist"
                  aria-label={L('Ordis 视图', 'Ordis views')}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'copilot'}
                    className={
                      'cmdSegBtn motionTabBtn' + (activeTab === 'copilot' ? ' is-active' : '')
                    }
                    onClick={() => setActiveTab('copilot')}
                  >
                    {activeTab === 'copilot' && <TabPill layoutId="cmd-seg-pill" />}
                    <Sparkles size={13} />
                    <span>{L('对话', 'Chat')}</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'todo'}
                    className={
                      'cmdSegBtn motionTabBtn' + (activeTab === 'todo' ? ' is-active' : '')
                    }
                    onClick={() => setActiveTab('todo')}
                  >
                    {activeTab === 'todo' && <TabPill layoutId="cmd-seg-pill" />}
                    <ListChecks size={13} />
                    <span>{L('目标', 'Todo')}</span>
                    {todosState.counts.readyNowCount > 0 && (
                      <span
                        className={
                          'cmdSegBadge cmdTabular' +
                          (todosState.counts.triggeredNowCount > 0 ? ' is-mint' : '')
                        }
                      >
                        {todosState.counts.readyNowCount}
                      </span>
                    )}
                  </button>
                </div>
              </div>
            )}

            <div className={'cmdWorkspace' + (splitMode ? ' is-split' : '')}>
              {splitMode ? (
                <>
                  {copilotPane}
                  <div className="cmdSplitDivider" aria-hidden="true" />
                  {todoPane}
                </>
              ) : activeTab === 'copilot' ? (
                copilotPane
              ) : (
                todoPane
              )}
            </div>

            <ProviderSettingsModal
              open={settingsOpen}
              en={en}
              config={activeProfile}
              capabilities={activeProfile.capabilities}
              savedKeyProfiles={savedKeyProfiles}
              persona={configStore.persona}
              showDeveloperTrace={configStore.showDeveloperTrace}
              hasSavedKey={hasSavedKey}
              inlineKey={inlineKey}
              keyBusy={keyBusy}
              testBusy={testBusy}
              notice={settingsNotice}
              remoteModels={remoteModels}
              modelsLoading={modelsLoading}
              modelsError={modelsError}
              modelPickerOpen={modelPickerOpen}
              modelFilter={modelFilter}
              onClose={() => {
                setModelPickerOpen(false);
                setSettingsOpen(false);
              }}
              onSelectPreset={handleSelectPreset}
              onConfigChange={handleConfigChange}
              onPersonaChange={handlePersonaChange}
              onShowDeveloperTraceChange={handleShowDeveloperTraceChange}
              onInlineKeyChange={setInlineKey}
              onSaveKey={() => void handleSaveKey()}
              onClearKey={() => void handleClearKey()}
              onTestConnection={() => void handleTestConnection()}
              onFetchModels={opts => void handleFetchModels(opts)}
              onModelPickerOpenChange={setModelPickerOpen}
              onModelFilterChange={setModelFilter}
            />
          </m.aside>
        </m.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
