import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { emit } from '@tauri-apps/api/event';
import { useTranslation } from 'react-i18next';
import { loadLedger, native, type Ledger } from '../../api';
import { localizeBackendError } from '../../backendErrorModel';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  getActiveAssistantProfile,
  isOrdisAiReady,
  parseStoredAssistantConfigStore,
  serializeAssistantConfig,
  serializeAssistantConfigStore,
  updateActiveAssistantProfile,
  type AssistantConfig,
  type AssistantConfigStoreV2,
  type AssistantEmbeddingMode,
} from '../../assistantConfigModel';
import {
  listEnvAssistantKeyProfiles,
  listSavedAssistantKeyProfiles,
} from '../../assistantKeyProfiles';
import { formatAssistantErrorMessage } from '../../assistant/errorModel';
import { useAccounts } from '../../AccountProvider';
import { useCollectionSnapshot } from '../../useCollectionSnapshot';
import { loadTodos } from '../../todoRuntime';
import {
  buildLocalHabitProfile,
  type LocalHabitProfile,
} from '../../assistant/habitProfilerModel';
import {
  deleteOrdisGoal,
  listOrdisGoals,
  subscribeOrdisGoals,
  updateOrdisGoalStatus,
} from '../../assistant/goalRuntime';
import type { OrdisGoalRecord } from '../../ordisGoalModel';
import { listSavedLoadouts } from '../../assistant/loadoutRuntime';
import {
  inferTopicKeyFromContent,
  isAutoMemorySource,
  isManualMemorySource,
  isMemoryEntryExpired,
  ORDIS_MEMORY_CATEGORIES,
  type OrdisMemoryCategory,
  type OrdisMemoryEntry,
  type OrdisMemoryType,
} from '../../assistant/memoryModel';
import {
  clearAutoLearnedOrdisMemories,
  clearOrdisMemories,
  deleteOrdisMemory,
  downloadMultilingualModel,
  getLastOrbiterShipLog,
  getMultilingualModelStatus,
  getOrdisAutoLearnEnabled,
  listOrdisMemories,
  listOrdisRecentQueries,
  listOrdisWorkflowActions,
  loadOrdisEmotionState,
  recordOrdisEmotionEvent,
  removeMultilingualModel,
  runOrdisSleepTimeReflection,
  setOrdisAutoLearnEnabled,
  subscribeOrdisMemoryAndEmotion,
  upsertOrdisMemory,
  type OrdisSleepReflectionResult,
} from '../../assistant/memoryRuntime';
import { LOCAL_EMBED_MODEL_ID } from '../../assistant/semanticVectorModel';
import type {
  MultilingualMirrorSource,
  MultilingualModelStatus,
} from '../../desktopEnvironmentModel';
import {
  defaultOrdisEmotionState,
  resolveAffinityTier,
  type OrdisEmotionMood,
  type OrdisEmotionState,
} from '../../ordisEmotionModel';
import ThemeSelect from '../../ThemeSelect';

const MULTILINGUAL_POLL_MS = 2500;
const EMBEDDING_MODEL_DEBOUNCE_MS = 400;

function loadConfigStore(): AssistantConfigStoreV2 {
  try {
    return parseStoredAssistantConfigStore(
      localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY),
      localStorage.getItem(ASSISTANT_CONFIG_STORAGE_KEY),
    );
  } catch {
    return parseStoredAssistantConfigStore(null);
  }
}

function persistConfigStore(next: AssistantConfigStoreV2): void {
  try {
    localStorage.setItem(ASSISTANT_PROFILES_STORAGE_KEY, serializeAssistantConfigStore(next));
    localStorage.setItem(
      ASSISTANT_CONFIG_STORAGE_KEY,
      serializeAssistantConfig(getActiveAssistantProfile(next)),
    );
  } catch {
    // ignore storage quota errors
  }
  try {
    window.dispatchEvent(new Event(ASSISTANT_CONFIG_UPDATED_EVENT));
  } catch {
    // ignore non-browser env
  }
  if (native) {
    void emit('assistant-config-updated', {}).catch(() => {});
  }
}

function UiIcon({
  src,
  size = 12,
  className,
}: {
  src: string;
  size?: number;
  className?: string;
}) {
  return (
    <img
      src={`/reference/ui/${src}`}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className={className}
      style={{ objectFit: 'contain', flexShrink: 0 }}
    />
  );
}

export default function AiMemoryGoalsSection() {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const lang: 'zh' | 'en' = en ? 'en' : 'zh';
  const L = (zh: string, english: string) => (en ? english : zh);

  const [configStore, setConfigStore] = useState<AssistantConfigStoreV2>(loadConfigStore);
  const configStoreRef = useRef(configStore);
  configStoreRef.current = configStore;
  const activeProfile = useMemo(() => getActiveAssistantProfile(configStore), [configStore]);
  const activeProfileRef = useRef(activeProfile);
  activeProfileRef.current = activeProfile;
  const [embeddingModelDraft, setEmbeddingModelDraft] = useState(
    activeProfile.embeddingModelId ?? '',
  );
  const embeddingModelDraftRef = useRef(embeddingModelDraft);
  embeddingModelDraftRef.current = embeddingModelDraft;
  const embeddingCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [savedKeyProfiles, setSavedKeyProfiles] = useState<string[]>([]);
  const [envKeyProfiles, setEnvKeyProfiles] = useState<Record<string, string>>({});

  const { scope: accountScope } = useAccounts();
  const collectionSnapshot = useCollectionSnapshot();

  const [mlModelStatus, setMlModelStatus] = useState<MultilingualModelStatus>(() => ({
    installed: false,
    activeModelId: LOCAL_EMBED_MODEL_ID,
    modelName: 'potion-multilingual-128M',
    dimensions: 256,
    totalBytes: 0,
    downloading: false,
    progressPct: 0,
    error: null,
  }));
  const [mlMirror, setMlMirror] = useState<MultilingualMirrorSource>('hf_mirror');
  const [mlBusy, setMlBusy] = useState(false);

  const [memories, setMemories] = useState<OrdisMemoryEntry[]>([]);
  const [goals, setGoals] = useState<OrdisGoalRecord[]>([]);
  const [goalsBusy, setGoalsBusy] = useState(false);
  const [emotionState, setEmotionState] = useState<OrdisEmotionState>(() => defaultOrdisEmotionState());
  const [autoLearnEnabled, setAutoLearnEnabled] = useState<boolean>(() =>
    getOrdisAutoLearnEnabled(accountScope),
  );
  const [habitProfile, setHabitProfile] = useState<LocalHabitProfile>(() => ({
    signals: [],
    proceduralSignals: [],
    promptBlock: '',
    charCount: 0,
  }));
  const [habitRefreshing, setHabitRefreshing] = useState(false);
  const [showSupersededMemories, setShowSupersededMemories] = useState(false);
  const [reflectionBusy, setReflectionBusy] = useState(false);
  const [reflectionResult, setReflectionResult] = useState<OrdisSleepReflectionResult | null>(null);
  const [lastShipLog, setLastShipLog] = useState(() => getLastOrbiterShipLog(accountScope));
  const [newMemoryCategory, setNewMemoryCategory] = useState<OrdisMemoryCategory>('preference');
  const [newMemoryContent, setNewMemoryContent] = useState('');
  const [editingMemoryId, setEditingMemoryId] = useState<string | null>(null);
  const [editingMemoryCategory, setEditingMemoryCategory] = useState<OrdisMemoryCategory>('preference');
  const [editingMemoryContent, setEditingMemoryContent] = useState('');
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [memoryError, setMemoryError] = useState('');

  const mountedRef = useRef(true);
  const accountScopeRef = useRef(accountScope);
  accountScopeRef.current = accountScope;
  const embeddingDraftProfileIdRef = useRef<string>(activeProfile.id);
  const memoryReqSeqRef = useRef(0);
  const emotionReqSeqRef = useRef(0);
  const habitReqSeqRef = useRef(0);
  const goalReqSeqRef = useRef(0);
  const habitSourcesRef = useRef<{
    scope: string;
    ledger: Ledger | null;
    loadouts: Awaited<ReturnType<typeof listSavedLoadouts>>;
    todos: Awaited<ReturnType<typeof loadTodos>>;
  } | null>(null);
  const [habitSourcesVersion, setHabitSourcesVersion] = useState(0);

  const commitStore = useCallback(
    (updater: (prev: AssistantConfigStoreV2) => AssistantConfigStoreV2) => {
      const next = updater(configStoreRef.current);
      configStoreRef.current = next;
      activeProfileRef.current = getActiveAssistantProfile(next);
      if (mountedRef.current) {
        setConfigStore(next);
      }
      persistConfigStore(next);
    },
    [],
  );

  const clearEmbeddingCommitTimer = useCallback(() => {
    if (embeddingCommitTimerRef.current !== null) {
      clearTimeout(embeddingCommitTimerRef.current);
      embeddingCommitTimerRef.current = null;
    }
  }, []);

  const flushEmbeddingModelDraft = useCallback(
    (overrideValue?: string) => {
      clearEmbeddingCommitTimer();
      const targetProfileId = embeddingDraftProfileIdRef.current;
      const latest = activeProfileRef.current;
      if (latest.id !== targetProfileId) {
        return;
      }
      const raw = overrideValue ?? embeddingModelDraftRef.current;
      const nextEmbeddingModelId = raw || undefined;
      if (nextEmbeddingModelId !== (latest.embeddingModelId || undefined)) {
        commitStore(prev =>
          prev.activeProfileId === targetProfileId
            ? updateActiveAssistantProfile(prev, {
                embeddingModelId: nextEmbeddingModelId,
              })
            : prev,
        );
      }
    },
    [clearEmbeddingCommitTimer, commitStore],
  );

  const scheduleEmbeddingModelCommit = useCallback(() => {
    clearEmbeddingCommitTimer();
    embeddingDraftProfileIdRef.current = activeProfileRef.current.id;
    embeddingCommitTimerRef.current = setTimeout(() => {
      embeddingCommitTimerRef.current = null;
      flushEmbeddingModelDraft();
    }, EMBEDDING_MODEL_DEBOUNCE_MS);
  }, [clearEmbeddingCommitTimer, flushEmbeddingModelDraft]);

  useEffect(() => {
    clearEmbeddingCommitTimer();
    embeddingDraftProfileIdRef.current = activeProfile.id;
    const nextDraft = activeProfile.embeddingModelId ?? '';
    setEmbeddingModelDraft(nextDraft);
    embeddingModelDraftRef.current = nextDraft;
  }, [activeProfile.id, activeProfile.embeddingModelId, clearEmbeddingCommitTimer]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (embeddingCommitTimerRef.current !== null) {
        flushEmbeddingModelDraft();
      }
    };
  }, [flushEmbeddingModelDraft]);

  const syncKeyStatus = useCallback(async () => {
    const [saved, envMap] = await Promise.all([
      listSavedAssistantKeyProfiles().catch(() => [] as string[]),
      listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>),
    ]);
    if (!mountedRef.current) return;
    setSavedKeyProfiles(saved);
    setEnvKeyProfiles(envMap);
  }, []);

  useEffect(() => {
    void syncKeyStatus();
    const onConfigUpdated = () => {
      if (!mountedRef.current) return;
      const prevProfileId = activeProfileRef.current.id;
      const next = loadConfigStore();
      const nextActive = getActiveAssistantProfile(next);
      if (nextActive.id !== prevProfileId) {
        clearEmbeddingCommitTimer();
        embeddingDraftProfileIdRef.current = nextActive.id;
      }
      configStoreRef.current = next;
      activeProfileRef.current = nextActive;
      setConfigStore(next);
      void syncKeyStatus();
    };
    window.addEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, onConfigUpdated);
    return () => window.removeEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, onConfigUpdated);
  }, [syncKeyStatus]);

  const hasEffectiveKey =
    savedKeyProfiles.includes(activeProfile.id) || Boolean(envKeyProfiles[activeProfile.id]);
  const aiReady = useMemo(
    () => isOrdisAiReady(activeProfile, hasEffectiveKey, ''),
    [activeProfile, hasEffectiveKey],
  );

  const handleConfigChange = useCallback(
    (nextConfig: AssistantConfig) => {
      clearEmbeddingCommitTimer();
      const current = activeProfileRef.current;
      const merged: AssistantConfig = {
        ...nextConfig,
        embeddingModelId:
          nextConfig.embeddingModelId !== current.embeddingModelId
            ? nextConfig.embeddingModelId
            : embeddingModelDraftRef.current || undefined,
      };
      commitStore(prev => updateActiveAssistantProfile(prev, merged));
    },
    [clearEmbeddingCommitTimer, commitStore],
  );

  const recomputeHabitProfileFromSources = useCallback(
    (
      sources: {
        ledger: Ledger | null;
        loadouts: Awaited<ReturnType<typeof listSavedLoadouts>>;
        todos: Awaited<ReturnType<typeof loadTodos>>;
      } | null,
    ) => {
      const recentQueries = listOrdisRecentQueries(accountScope);
      const workflowActions = listOrdisWorkflowActions(accountScope);
      const computed = buildLocalHabitProfile(
        {
          recentTrades: sources?.ledger?.data.trades.slice(-60),
          recentExchanges: sources?.ledger?.data.exchanges?.slice(-60),
          loadouts: (sources?.loadouts ?? []).map(entry => ({
            equipmentId: entry.equipmentId,
            equipmentName: entry.draft.equipmentName,
            title: entry.title,
            notes: entry.draft.notes,
          })),
          todos: sources?.todos ?? [],
          favorites: collectionSnapshot?.favorites,
          recentQueries,
          workflowActions,
        },
        lang,
        320,
      );
      setHabitProfile(computed);
    },
    [accountScope, collectionSnapshot?.favorites, lang],
  );

  const reloadGoals = useCallback(async () => {
    const reqSeq = ++goalReqSeqRef.current;
    const targetScope = accountScope;
    try {
      const list = await listOrdisGoals({ accountScope: targetScope, limit: 60 });
      if (mountedRef.current && goalReqSeqRef.current === reqSeq) {
        setGoals(list);
      }
    } catch {
      // keep previous list on transient error
    }
  }, [accountScope]);

  useEffect(() => {
    void reloadGoals();
    return subscribeOrdisGoals({
      accountScope,
      onChange: () => {
        void reloadGoals();
      },
    });
  }, [accountScope, reloadGoals]);

  const reloadHabitProfile = useCallback(async () => {
    const reqSeq = ++habitReqSeqRef.current;
    const targetScope = accountScope;
    setHabitRefreshing(true);
    try {
      const [ledger, loadouts, todos] = await Promise.all([
        loadLedger().catch(() => null),
        listSavedLoadouts(targetScope).catch(() => []),
        loadTodos(targetScope).catch(() => []),
      ]);
      if (!mountedRef.current || habitReqSeqRef.current !== reqSeq) return;
      habitSourcesRef.current = { scope: targetScope, ledger, loadouts, todos };
      setHabitSourcesVersion(v => v + 1);
    } catch {
      // keep previous profile
    } finally {
      if (mountedRef.current && habitReqSeqRef.current === reqSeq) {
        setHabitRefreshing(false);
      }
    }
  }, [accountScope]);

  useEffect(() => {
    const cached =
      habitSourcesRef.current?.scope === accountScope ? habitSourcesRef.current : null;
    recomputeHabitProfileFromSources(cached);
  }, [accountScope, habitSourcesVersion, recomputeHabitProfileFromSources]);

  const reloadMemoryAndEmotion = useCallback(async () => {
    const reqSeq = ++memoryReqSeqRef.current;
    const emoSeq = ++emotionReqSeqRef.current;
    const targetScope = accountScope;
    try {
      const [memList, emo] = await Promise.all([
        listOrdisMemories({
          accountScope: targetScope,
          limit: 120,
          includeExpired: showSupersededMemories,
        }).catch(() => [] as OrdisMemoryEntry[]),
        loadOrdisEmotionState(targetScope).catch(() => defaultOrdisEmotionState()),
      ]);
      if (!mountedRef.current) return;
      if (emotionReqSeqRef.current === emoSeq) setEmotionState(emo);
      if (memoryReqSeqRef.current !== reqSeq) return;
      setMemories(memList);
      setLastShipLog(getLastOrbiterShipLog(targetScope));
    } catch {
      // ignore reload error
    }
  }, [accountScope, showSupersededMemories]);

  useEffect(() => {
    setAutoLearnEnabled(getOrdisAutoLearnEnabled(accountScope));
    setEditingMemoryId(null);
    setReflectionResult(null);
    void reloadMemoryAndEmotion();
    return subscribeOrdisMemoryAndEmotion({
      accountScope,
      onMemoryChange: () => {
        const reqSeq = ++memoryReqSeqRef.current;
        const targetScope = accountScope;
        void listOrdisMemories({
          accountScope: targetScope,
          limit: 120,
          includeExpired: showSupersededMemories,
        })
          .then(list => {
            if (mountedRef.current && memoryReqSeqRef.current === reqSeq) {
              setMemories(list);
            }
          })
          .catch(() => {});
      },
      onEmotionChange: next => {
        if (!mountedRef.current) return;
        if (next) {
          ++emotionReqSeqRef.current;
          setEmotionState(next);
          return;
        }
        const reqSeq = ++emotionReqSeqRef.current;
        const targetScope = accountScope;
        void loadOrdisEmotionState(targetScope)
          .then(emo => {
            if (mountedRef.current && emotionReqSeqRef.current === reqSeq) {
              setEmotionState(emo);
            }
          })
          .catch(() => {});
      },
      onAutoLearnChange: nextEnabled => {
        if (mountedRef.current) setAutoLearnEnabled(nextEnabled);
      },
    });
  }, [accountScope, reloadMemoryAndEmotion, showSupersededMemories]);

  useEffect(() => {
    void reloadHabitProfile();
  }, [reloadHabitProfile]);

  const refreshMultilingualStatus = useCallback(async () => {
    try {
      const status = await getMultilingualModelStatus();
      if (mountedRef.current) {
        setMlModelStatus(status);
      }
    } catch {
      // keep last known status
    }
  }, []);

  useEffect(() => {
    void refreshMultilingualStatus();
  }, [refreshMultilingualStatus]);

  useEffect(() => {
    if (!mlModelStatus.downloading && !mlBusy) return;
    let timer: number | null = null;
    const isVisible = () =>
      typeof document === 'undefined' || document.visibilityState === 'visible';
    const stop = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };
    const start = () => {
      if (timer !== null || !isVisible()) return;
      timer = window.setInterval(() => {
        if (isVisible()) {
          void refreshMultilingualStatus();
        }
      }, MULTILINGUAL_POLL_MS);
    };
    const onVisibilityChange = () => {
      if (isVisible()) {
        void refreshMultilingualStatus();
        start();
      } else {
        stop();
      }
    };
    start();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [mlBusy, mlModelStatus.downloading, refreshMultilingualStatus]);

  const handleDownloadMultilingualPack = async () => {
    setMlBusy(true);
    setMlModelStatus(prev => ({ ...prev, error: null, downloading: true }));
    try {
      const status = await downloadMultilingualModel(mlMirror);
      if (mountedRef.current) {
        setMlModelStatus(status);
      }
    } catch (err) {
      if (mountedRef.current) {
        setMlModelStatus(prev => ({
          ...prev,
          downloading: false,
          error: localizeBackendError(err, lang),
        }));
      }
    } finally {
      if (mountedRef.current) setMlBusy(false);
    }
  };

  const handleRemoveMultilingualPack = async () => {
    setMlBusy(true);
    try {
      const status = await removeMultilingualModel();
      if (mountedRef.current) {
        setMlModelStatus(status);
      }
    } catch (err) {
      if (mountedRef.current) {
        setMlModelStatus(prev => ({
          ...prev,
          error: localizeBackendError(err, lang),
        }));
      }
    } finally {
      if (mountedRef.current) setMlBusy(false);
    }
  };

  const handleCompleteGoal = async (goal: OrdisGoalRecord) => {
    setGoalsBusy(true);
    setMemoryError('');
    try {
      await updateOrdisGoalStatus({
        accountScope,
        id: goal.id,
        status: goal.status === 'completed' ? 'active' : 'completed',
        progressSummary: goal.progressSummary,
      });
      await reloadGoals();
    } catch (err) {
      if (mountedRef.current) setMemoryError(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setGoalsBusy(false);
    }
  };

  const handleDeleteGoal = async (id: string) => {
    setGoalsBusy(true);
    setMemoryError('');
    try {
      await deleteOrdisGoal({ accountScope, id });
      await reloadGoals();
    } catch (err) {
      if (mountedRef.current) setMemoryError(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setGoalsBusy(false);
    }
  };

  const handleToggleAutoLearn = (enabled: boolean) => {
    const saved = setOrdisAutoLearnEnabled(accountScope, enabled);
    setAutoLearnEnabled(saved);
  };

  const handleResetEmotion = async () => {
    setMemoryBusy(true);
    setMemoryError('');
    try {
      const reset = await recordOrdisEmotionEvent(accountScope, { type: 'reset' });
      if (mountedRef.current) setEmotionState(reset);
    } catch (err) {
      if (mountedRef.current) setMemoryError(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setMemoryBusy(false);
    }
  };

  const handleAddMemory = async () => {
    const clean = newMemoryContent.trim();
    if (!clean) return;
    setMemoryBusy(true);
    setMemoryError('');
    try {
      await upsertOrdisMemory({
        accountScope,
        category: newMemoryCategory,
        content: clean,
        importance: 4,
        pinned: false,
        source: 'manual',
      });
      if (!mountedRef.current) return;
      setNewMemoryContent('');
      await reloadMemoryAndEmotion();
    } catch (err) {
      if (mountedRef.current) setMemoryError(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setMemoryBusy(false);
    }
  };

  const handleStartEditMemory = (entry: OrdisMemoryEntry) => {
    setEditingMemoryId(entry.id);
    setEditingMemoryCategory(entry.category);
    setEditingMemoryContent(entry.content);
    setMemoryError('');
  };

  const handleCancelEditMemory = () => {
    setEditingMemoryId(null);
    setEditingMemoryContent('');
  };

  const handleSaveEditMemory = async (entry: OrdisMemoryEntry) => {
    const clean = editingMemoryContent.trim();
    if (!clean) return;
    setMemoryBusy(true);
    setMemoryError('');
    try {
      const nextTopicKey = inferTopicKeyFromContent(clean, editingMemoryCategory) ?? null;
      await upsertOrdisMemory({
        accountScope,
        id: entry.id,
        category: editingMemoryCategory,
        content: clean,
        importance: entry.importance,
        pinned: entry.pinned,
        source: isAutoMemorySource(entry.source) ? 'manual' : entry.source,
        topicKey: nextTopicKey,
        confidence: entry.confidence,
        seenCount: entry.seenCount,
      });
      if (!mountedRef.current) return;
      setEditingMemoryId(null);
      setEditingMemoryContent('');
      await reloadMemoryAndEmotion();
    } catch (err) {
      if (mountedRef.current) setMemoryError(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setMemoryBusy(false);
    }
  };

  const handleToggleMemoryPin = async (entry: OrdisMemoryEntry) => {
    setMemoryBusy(true);
    setMemoryError('');
    try {
      await upsertOrdisMemory({
        accountScope,
        id: entry.id,
        category: entry.category,
        content: entry.content,
        importance: entry.importance,
        pinned: !entry.pinned,
        source: entry.source,
        topicKey: entry.topicKey,
        confidence: entry.confidence,
        seenCount: entry.seenCount,
      });
      if (!mountedRef.current) return;
      await reloadMemoryAndEmotion();
    } catch (err) {
      if (mountedRef.current) setMemoryError(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setMemoryBusy(false);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    setMemoryBusy(true);
    setMemoryError('');
    try {
      if (editingMemoryId === id) {
        setEditingMemoryId(null);
      }
      await deleteOrdisMemory({ accountScope, id });
      if (!mountedRef.current) return;
      await reloadMemoryAndEmotion();
    } catch (err) {
      if (mountedRef.current) setMemoryError(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setMemoryBusy(false);
    }
  };

  const handleClearAutoMemories = async () => {
    setMemoryBusy(true);
    setMemoryError('');
    try {
      await clearAutoLearnedOrdisMemories({ accountScope });
      if (!mountedRef.current) return;
      await reloadMemoryAndEmotion();
    } catch (err) {
      if (mountedRef.current) setMemoryError(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setMemoryBusy(false);
    }
  };

  const handleClearMemories = async () => {
    setMemoryBusy(true);
    setMemoryError('');
    try {
      setEditingMemoryId(null);
      await clearOrdisMemories({ accountScope });
      if (!mountedRef.current) return;
      await reloadMemoryAndEmotion();
    } catch (err) {
      if (mountedRef.current) setMemoryError(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setMemoryBusy(false);
    }
  };

  const handleRunSleepReflection = async () => {
    const targetScope = accountScope;
    setReflectionBusy(true);
    setMemoryError('');
    const canUseLlm = isOrdisAiReady(activeProfile, hasEffectiveKey, '');
    try {
      const clientMod = canUseLlm ? await import('../../assistantClient') : null;
      const result = await runOrdisSleepTimeReflection({
        accountScope: targetScope,
        expectedAccountScope: targetScope,
        lang,
        habitProfile,
        forceManual: true,
        embeddingConfig:
          activeProfile.embeddingMode === 'api_hybrid'
            ? {
                config: activeProfile,
                profileId: activeProfile.id,
                hasSavedKey: hasEffectiveKey,
                inlineApiKey: '',
              }
            : undefined,
        ...(clientMod
          ? {
              llmReflector: promptInput =>
                clientMod.runSleepReflectionLlm({
                  config: activeProfile,
                  profileId: activeProfile.id,
                  hasSavedKey: hasEffectiveKey,
                  inlineApiKey: '',
                  system: promptInput.system,
                  prompt: promptInput.prompt,
                }),
            }
          : {}),
      });
      if (!mountedRef.current || accountScopeRef.current !== targetScope) return;
      setReflectionResult(result);
      setLastShipLog(result.shipLog);
      await reloadMemoryAndEmotion();
    } catch (err) {
      if (mountedRef.current && accountScopeRef.current === targetScope) {
        setMemoryError(formatAssistantErrorMessage(err, lang));
      }
    } finally {
      if (mountedRef.current) setReflectionBusy(false);
    }
  };

  const formatGoalTypeLabel = (goalType: OrdisGoalRecord['goalType']): string => {
    if (en) {
      switch (goalType) {
        case 'price_watch':
          return 'Price Watch';
        case 'farm_target':
          return 'Farm Target';
        case 'mastery_target':
          return 'Mastery';
        case 'craft_target':
          return 'Craft Target';
        default:
          return 'Custom';
      }
    }
    switch (goalType) {
      case 'price_watch':
        return '价格蹲点';
      case 'farm_target':
        return '刷取目标';
      case 'mastery_target':
        return '段位目标';
      case 'craft_target':
        return '铸造目标';
      default:
        return '自定义';
    }
  };

  const formatEmotionMoodLabel = (mood: OrdisEmotionMood): string => {
    if (en) {
      switch (mood) {
        case 'happy':
          return 'Happy';
        case 'excited':
          return 'Excited';
        case 'concerned':
          return 'Concerned';
        case 'proud':
          return 'Proud';
        case 'glitched':
          return 'Glitched';
        case 'comforting':
          return 'Comforting';
        case 'sleepy':
          return 'Sleepy';
        default:
          return 'Idle';
      }
    }
    switch (mood) {
      case 'happy':
        return '开心';
      case 'excited':
        return '兴奋';
      case 'concerned':
        return '关切';
      case 'proud':
        return '自豪';
      case 'glitched':
        return '裂变闪烁';
      case 'comforting':
        return '安抚';
      case 'sleepy':
        return '困倦';
      default:
        return '待命';
    }
  };

  const autoLearnedCount = useMemo(
    () => memories.filter(m => !m.pinned && isAutoMemorySource(m.source)).length,
    [memories],
  );

  const formatMemoryCategoryLabel = (cat: OrdisMemoryCategory): string => {
    if (en) {
      switch (cat) {
        case 'preference':
          return 'Preference';
        case 'goal':
          return 'Goal';
        case 'playstyle':
          return 'Playstyle';
        case 'milestone':
          return 'Milestone';
        default:
          return 'Fact';
      }
    }
    switch (cat) {
      case 'preference':
        return '偏好';
      case 'goal':
        return '目标';
      case 'playstyle':
        return '流派';
      case 'milestone':
        return '里程碑';
      default:
        return '背景';
    }
  };

  const formatMemorySourceBadge = (
    source: string,
  ): { label: string; toneClass: string } => {
    if (isAutoMemorySource(source)) {
      return { label: L('自动', 'Auto'), toneClass: 'is-cyan' };
    }
    if (isManualMemorySource(source)) {
      return { label: L('手动', 'Manual'), toneClass: 'is-muted' };
    }
    return { label: L('工具', 'Tool'), toneClass: 'is-mint' };
  };

  const formatMemoryTypeBadge = (
    memoryType?: OrdisMemoryType,
  ): { label: string; toneClass: string } => {
    if (memoryType === 'procedural') {
      return { label: L('习惯规则', 'Procedural'), toneClass: 'is-gold' };
    }
    if (memoryType === 'episodic') {
      return { label: L('情景', 'Episodic'), toneClass: 'is-mint' };
    }
    return { label: L('语义', 'Semantic'), toneClass: 'is-cyan' };
  };

  const formatShortTimestamp = (ms: number | undefined): string => {
    if (!ms || !Number.isFinite(ms)) return '';
    try {
      return new Date(ms).toLocaleDateString(en ? 'en-US' : 'zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  };

  const memoryCategoryOptions = useMemo(
    () => ORDIS_MEMORY_CATEGORIES.map(cat => [cat, formatMemoryCategoryLabel(cat)] as const),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [en],
  );

  return (
    <>
      <section
        className="settingGroup ordisAiSettingsGroup"
        data-setting-section="ordis-memory"
        aria-label={L('长期记忆与习惯画像', 'Long-Term Memory & Learned Habits')}
      >
        <div className="settingsSectionHeader">
          <h2>{L('长期记忆与习惯画像', 'Long-Term Memory & Learned Habits')}</h2>
          <span className="ordisStatusBadge is-cyan">
            Lv.{resolveAffinityTier(emotionState.affinity).tier}{' '}
            {en
              ? resolveAffinityTier(emotionState.affinity).labelEn
              : resolveAffinityTier(emotionState.affinity).labelZh}
          </span>
        </div>
        <p className="settingsHint">
          {L(
            '自动沉淀偏好与目标、冲突自动合并更新、零 Token 本地习惯画像（按当前账号隔离持久化）。',
            'Auto-learns preferences & goals with conflict consolidation and a zero-token local habit profile (isolated per account).',
          )}
        </p>

        <label className="settingRow">
          <div>
            <span>{L('自动沉淀偏好习惯', 'Auto-Learn Preferences')}</span>
            <small>
              {L(
                '每轮对话结束后在本地自动提取明确偏好、流派切换与目标，并在表达改变时自动更新或遗忘（置顶记忆受保护，绝不保存密钥）。',
                'Automatically extracts explicit preferences, playstyle shifts, and goals locally after each turn, updating conflicts and forgetting negated items (pinned entries stay protected; secrets are rejected).',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            aria-label={L('自动沉淀偏好习惯', 'Auto-Learn Preferences')}
            checked={autoLearnEnabled}
            onChange={e => handleToggleAutoLearn(e.target.checked)}
          />
        </label>

        <label className="settingRow">
          <div>
            <span className="settingRowHeading">
              <span>{L('自动语义记忆提炼', 'Automatic Semantic Memory Consolidation')}</span>
              {!aiReady && (
                <span className="ordisStatusBadge is-muted">
                  {L('需配置模型连接', 'Requires AI Link')}
                </span>
              )}
            </span>
            <small>
              {L(
                '配置 API Key 后于后台自动执行语义冲突消解与记忆提炼；未配置或关闭时使用零 Token 本地规则提取。',
                'Refines preferences and resolves conflicts in the background when an API key is configured; uses zero-token local rules otherwise.',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            disabled={!aiReady}
            aria-label={L('自动语义记忆提炼', 'Automatic Semantic Memory Consolidation')}
            checked={aiReady && activeProfile.semanticMemoryEnabled !== false}
            onChange={e =>
              handleConfigChange({
                ...activeProfile,
                semanticMemoryEnabled: e.target.checked,
              })
            }
          />
        </label>

        <label className="settingRow">
          <div>
            <span>{L('情景事件记忆', 'Episodic Timeline Memory')}</span>
            <small>
              {L(
                '按账号记录近期重要对话与活动时间线，用于跨会话回溯与轨道飞行器航海日志。',
                'Records recent notable interactions and milestones per account for cross-session timeline recall and the Orbiter Ship Log.',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            aria-label={L('情景事件记忆', 'Episodic Timeline Memory')}
            checked={activeProfile.episodicMemoryEnabled !== false}
            onChange={e =>
              handleConfigChange({
                ...activeProfile,
                episodicMemoryEnabled: e.target.checked,
              })
            }
          />
        </label>

        <div className={activeProfile.embeddingMode === 'api_hybrid' ? 'ordisFieldGrid2' : 'ordisAiFieldBlock'}>
          <div className="ordisAiFieldBlock">
            <span className="ordisAiFieldLabel">
              {L('向量检索模式', 'Vector Retrieval Mode')}
            </span>
            <ThemeSelect
              label={L('向量检索模式', 'Vector Retrieval Mode')}
              value={activeProfile.embeddingMode ?? 'local_hybrid'}
              options={[
                ['local_hybrid', L('本地混合向量（零成本 · 中英双语）', 'Local Hybrid Vector (Zero-Cost · Bilingual)')],
                ['api_hybrid', L('远程 Embedding API + 本地混合兜底', 'Remote Embedding API + Local Hybrid Fallback')],
              ]}
              onChange={value =>
                handleConfigChange({
                  ...activeProfile,
                  embeddingMode: value as AssistantEmbeddingMode,
                })
              }
            />
          </div>

          {activeProfile.embeddingMode === 'api_hybrid' && (
            <label className="ordisAiFieldBlock">
              <span className="ordisAiFieldLabel">
                {L('Embedding 模型名（可选）', 'Embedding Model ID (Optional)')}
              </span>
              <input
                type="text"
                className="ordisMonoInput"
                placeholder="text-embedding-3-small"
                value={embeddingModelDraft}
                onChange={e => {
                  const nextVal = e.target.value;
                  embeddingModelDraftRef.current = nextVal;
                  setEmbeddingModelDraft(nextVal);
                  scheduleEmbeddingModelCommit();
                }}
                onBlur={e => {
                  flushEmbeddingModelDraft(e.currentTarget.value);
                }}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    flushEmbeddingModelDraft(e.currentTarget.value);
                  }
                }}
              />
            </label>
          )}
        </div>

        <div className="ordisSubCard">
          <div className="ordisAiFieldHead">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span className="ordisAiFieldLabel">
                {L('多语言神经语义模型（按需下载）', 'Multilingual Neural Semantic Pack (On-Demand)')}
              </span>
              <small className="ordisAiFieldHint" style={{ margin: 0 }}>
                {L(
                  'potion-multilingual-128M · MIT · 支持中英等 101 种语言，显著提升跨语言与生活近况记忆召回精度。',
                  'potion-multilingual-128M · MIT · Supports 101 languages for sharper personal & Warframe semantic recall.',
                )}
              </small>
            </div>
            <span className={`ordisStatusBadge ${mlModelStatus.installed ? 'is-mint' : 'is-cyan'}`}>
              {mlModelStatus.installed
                ? L('已启用多语言神经检索', 'Multilingual Neural Active')
                : L('当前：内置轻量混合检索', 'Current: Built-in Lightweight Hybrid')}
            </span>
          </div>

          <div className="ordisAiInlineRow" style={{ flexWrap: 'wrap' }}>
            {!mlModelStatus.installed ? (
              <>
                <div style={{ minWidth: 196 }}>
                  <ThemeSelect
                    label={L('下载镜像源', 'Download Mirror')}
                    value={mlMirror}
                    options={[
                      ['hf_mirror', L('HF-Mirror 国内加速', 'HF-Mirror (CN Mirror)')],
                      ['huggingface', L('HuggingFace 官方', 'HuggingFace Official')],
                    ]}
                    onChange={val => setMlMirror(val as MultilingualMirrorSource)}
                  />
                </div>
                <button
                  type="button"
                  className="ordisAiActionBtn is-cyan"
                  disabled={mlBusy || mlModelStatus.downloading || !native}
                  onClick={() => void handleDownloadMultilingualPack()}
                >
                  <UiIcon
                    src={mlBusy || mlModelStatus.downloading ? 'repeat.png' : 'download.png'}
                    size={12}
                    className={mlBusy || mlModelStatus.downloading ? 'ordisSpin' : undefined}
                  />
                  <span>
                    {mlModelStatus.downloading
                      ? L(
                          `下载中 ${Math.round(mlModelStatus.progressPct)}%…`,
                          `Downloading ${Math.round(mlModelStatus.progressPct)}%…`,
                        )
                      : L('按需下载并启用', 'Download & Enable')}
                  </span>
                </button>
              </>
            ) : (
              <>
                {mlModelStatus.totalBytes > 0 && (
                  <span className="ordisStatusBadge">
                    {(mlModelStatus.totalBytes / (1024 * 1024)).toFixed(1)} MB · {mlModelStatus.dimensions}d
                  </span>
                )}
                <button
                  type="button"
                  className="ordisAiActionBtn is-crimson"
                  disabled={mlBusy || mlModelStatus.downloading}
                  data-ordis-denylist="true"
                  onClick={() => void handleRemoveMultilingualPack()}
                >
                  <UiIcon
                    src={mlBusy ? 'repeat.png' : 'delete.png'}
                    size={12}
                    className={mlBusy ? 'ordisSpin' : undefined}
                  />
                  <span>{L('移除模型包', 'Remove Model Pack')}</span>
                </button>
              </>
            )}
          </div>

          {mlModelStatus.error && (
            <p role="alert" className="ordisInlineNotice is-error">
              {mlModelStatus.error}
            </p>
          )}
        </div>

        <div className="ordisSubCard">
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">
              {L('当前羁绊与情感状态', 'Bond Affinity & Mood')}
            </span>
            <button
              type="button"
              className="ordisAiActionBtn is-crimson"
              disabled={memoryBusy}
              data-ordis-denylist="true"
              onClick={() => void handleResetEmotion()}
            >
              <UiIcon src="repeat.png" size={12} />
              <span>{L('重置情感状态', 'Reset Emotion State')}</span>
            </button>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <span className="ordisStatusBadge is-mint">
              {L('心情', 'Mood')}: {formatEmotionMoodLabel(emotionState.mood)}
            </span>
            <span className="ordisStatusBadge">
              {L('羁绊', 'Affinity')}: {emotionState.affinity}/1000
            </span>
            <span className="ordisStatusBadge">
              {L('连续陪伴', 'Streak')}: {emotionState.streakDays}{L('天', 'd')}
            </span>
            <span className="ordisStatusBadge">
              {L('效价 / 能量', 'Valence / Energy')}: {emotionState.valence.toFixed(2)} / {emotionState.energy.toFixed(2)}
            </span>
          </div>
          <div style={{ height: 6, borderRadius: 999, background: 'var(--ui-line-strong, rgba(148,163,184,0.22))', overflow: 'hidden' }}>
            <div
              style={{
                width: `${Math.min(100, Math.max(0, (emotionState.affinity / 1000) * 100))}%`,
                height: '100%',
                background: 'linear-gradient(90deg, #22d3ee, #34d399)',
              }}
            />
          </div>

          <details className="ordisWebSearchDetails" style={{ marginTop: 4 }}>
            <summary>
              <span className="ordisWebSearchSummaryLeft">
                <UiIcon src="star2.png" size={13} />
                <strong>{L('零 Token 本地习惯画像预览', 'Zero-Token Local Habit Profile')}</strong>
                <small>
                  {L(`${habitProfile.charCount}/320 字符 · 0 Token`, `${habitProfile.charCount}/320 chars · 0 tokens`)}
                </small>
              </span>
              <span className="ordisWebSearchChevron" aria-hidden="true">▾</span>
            </summary>
            <div className="ordisWebSearchBody">
              <div className="ordisAiFieldHead">
                <span className="ordisAiFieldHint">
                  {habitProfile.signals.length === 0
                    ? L('随交易、配卡与待办积累自动提炼本地习惯。', 'Synthesized locally from trades, loadouts, and todos.')
                    : L(`已识别 ${habitProfile.signals.length} 项游戏习惯信号`, `${habitProfile.signals.length} habit signals active`)}
                </span>
                <button
                  type="button"
                  className="ordisAiActionBtn"
                  disabled={habitRefreshing}
                  onClick={() => void reloadHabitProfile()}
                >
                  <UiIcon
                    src="repeat.png"
                    size={12}
                    className={habitRefreshing ? 'ordisSpin' : undefined}
                  />
                  <span>{L('刷新画像', 'Refresh')}</span>
                </button>
              </div>
              {habitProfile.signals.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {habitProfile.signals.map(sig => (
                    <span key={sig.key} className="ordisStatusBadge is-cyan">
                      {en ? sig.labelEn : sig.labelZh}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </details>
        </div>

        <div className="ordisAiFieldBlock">
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">
              {L(`长期记忆库 (${memories.length} 条)`, `Long-Term Memories (${memories.length})`)}
            </span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`ordisAiActionBtn${showSupersededMemories ? ' is-cyan' : ''}`}
                disabled={memoryBusy || (memories.length === 0 && !showSupersededMemories)}
                onClick={() => setShowSupersededMemories(v => !v)}
              >
                <span>
                  {showSupersededMemories
                    ? L('隐藏历史演变', 'Hide Superseded')
                    : L('历史演变', 'Show History')}
                </span>
              </button>
              <button
                type="button"
                className="ordisAiActionBtn is-cyan"
                disabled={memoryBusy || reflectionBusy}
                onClick={() => void handleRunSleepReflection()}
              >
                <UiIcon
                  src={reflectionBusy ? 'repeat.png' : 'star2.png'}
                  size={12}
                  className={reflectionBusy ? 'ordisSpin' : undefined}
                />
                <span>{L('执行休眠期记忆整理', 'Run Sleep-Time Reflection')}</span>
              </button>
              {autoLearnedCount > 0 && (
                <button
                  type="button"
                  className="ordisAiActionBtn"
                  disabled={memoryBusy}
                  data-ordis-denylist="true"
                  onClick={() => void handleClearAutoMemories()}
                >
                  <UiIcon src="delete.png" size={12} />
                  <span>{L(`清空自动学习 (${autoLearnedCount})`, `Clear Auto-Learned (${autoLearnedCount})`)}</span>
                </button>
              )}
              {memories.length > 0 && (
                <button
                  type="button"
                  className="ordisAiActionBtn is-crimson"
                  disabled={memoryBusy}
                  data-ordis-denylist="true"
                  onClick={() => void handleClearMemories()}
                >
                  <UiIcon src="delete.png" size={12} />
                  <span>{L('清空全部', 'Clear All')}</span>
                </button>
              )}
            </div>
          </div>

          {(reflectionResult || lastShipLog) && (
            <div className="ordisSubCard">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                <span className="ordisAiFieldLabel">
                  {en
                    ? (reflectionResult?.shipLog ?? lastShipLog)!.headlineEn
                    : (reflectionResult?.shipLog ?? lastShipLog)!.headlineZh}
                </span>
                {reflectionResult && (
                  <>
                    <span className="ordisStatusBadge is-mint">
                      {L(`新增 ${reflectionResult.addedCount}`, `+${reflectionResult.addedCount} added`)}
                    </span>
                    <span className="ordisStatusBadge is-cyan">
                      {L(
                        `更新 ${reflectionResult.updatedCount + reflectionResult.supersededCount}`,
                        `${reflectionResult.updatedCount + reflectionResult.supersededCount} updated`,
                      )}
                    </span>
                    <span className="ordisStatusBadge is-muted">
                      {L(`归档 ${reflectionResult.prunedCount}`, `${reflectionResult.prunedCount} archived`)}
                    </span>
                  </>
                )}
              </div>
              <ul style={{ margin: '2px 0 0', paddingLeft: 16, fontSize: 12, lineHeight: 1.45 }}>
                {(en
                  ? (reflectionResult?.shipLog ?? lastShipLog)!.bulletsEn
                  : (reflectionResult?.shipLog ?? lastShipLog)!.bulletsZh
                ).map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          {memoryError && (
            <p role="alert" className="ordisInlineNotice is-error">
              {memoryError}
            </p>
          )}

          <div className="ordisAiInlineRow">
            <div style={{ minWidth: 112, flex: 'none' }}>
              <ThemeSelect
                label={L('记忆分类', 'Memory category')}
                value={newMemoryCategory}
                options={memoryCategoryOptions}
                onChange={val => setNewMemoryCategory(val as OrdisMemoryCategory)}
              />
            </div>
            <input
              type="text"
              className="ordisTextInput"
              placeholder={L('添加一条想让 Ordis 一直记住的偏好或目标…', 'Add a persistent preference, goal, or fact for Ordis…')}
              value={newMemoryContent}
              onChange={e => setNewMemoryContent(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleAddMemory();
                }
              }}
            />
            <button
              type="button"
              className="ordisAiActionBtn is-cyan"
              disabled={memoryBusy || !newMemoryContent.trim()}
              onClick={() => void handleAddMemory()}
            >
              <span>{L('添加记忆', 'Add Memory')}</span>
            </button>
          </div>

          {memories.length === 0 ? (
            <p className="ordisAiFieldHint" style={{ marginTop: 4 }}>
              {L(
                '暂无持久记忆。开启自动沉淀后 Ordis 会在对话中自动记录偏好，也可以在此手动添加。',
                'No saved memories yet. With Auto-Learn enabled Ordis learns preferences from chat, or add one manually above.',
              )}
            </p>
          ) : (
            <ul style={{ listStyle: 'none', margin: '4px 0 0', padding: 0, display: 'grid', gap: 6 }}>
              {memories.map(entry => {
                const isEditing = editingMemoryId === entry.id;
                const srcBadge = formatMemorySourceBadge(entry.source);
                const typeBadge = formatMemoryTypeBadge(entry.memoryType);
                const expired = isMemoryEntryExpired(entry);
                const recallCount = entry.recallCount ?? 0;
                const lastUsedLabel = formatShortTimestamp(entry.lastUsedAtMs);
                return (
                  <li
                    key={entry.id}
                    className={'ordisListItemCard' + (entry.pinned ? ' is-accent' : '')}
                    style={{ opacity: expired ? 0.65 : 1 }}
                  >
                    {isEditing ? (
                      <div className="ordisAiInlineRow" style={{ flex: 1, minWidth: 220 }}>
                        <div style={{ minWidth: 108, flex: 'none' }}>
                          <ThemeSelect
                            label={L('编辑记忆分类', 'Edit memory category')}
                            value={editingMemoryCategory}
                            options={memoryCategoryOptions}
                            onChange={val => setEditingMemoryCategory(val as OrdisMemoryCategory)}
                          />
                        </div>
                        <input
                          type="text"
                          className="ordisTextInput"
                          aria-label={L('编辑记忆内容', 'Edit memory content')}
                          value={editingMemoryContent}
                          onChange={e => setEditingMemoryContent(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSaveEditMemory(entry);
                            } else if (e.key === 'Escape') {
                              handleCancelEditMemory();
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="ordisAiActionBtn is-cyan"
                          disabled={memoryBusy || !editingMemoryContent.trim()}
                          aria-label={L('保存记忆', 'Save memory')}
                          onClick={() => void handleSaveEditMemory(entry)}
                        >
                          <UiIcon src="tick.png" size={12} />
                          <span>{L('保存', 'Save')}</span>
                        </button>
                        <button
                          type="button"
                          className="ordisAiActionBtn"
                          disabled={memoryBusy}
                          aria-label={L('取消编辑', 'Cancel edit')}
                          onClick={handleCancelEditMemory}
                        >
                          <UiIcon src="close.png" size={12} />
                        </button>
                      </div>
                    ) : (
                      <>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 180, flexWrap: 'wrap' }}>
                          <span className={`ordisStatusBadge ${typeBadge.toneClass}`}>{typeBadge.label}</span>
                          <span className={`ordisStatusBadge ${srcBadge.toneClass}`}>{srcBadge.label}</span>
                          <span className="ordisStatusBadge">{formatMemoryCategoryLabel(entry.category)}</span>
                          {expired && (
                            <span className="ordisStatusBadge is-muted">
                              {L('历史演变', 'Superseded')}
                            </span>
                          )}
                          <span
                            style={{
                              flex: 1,
                              minWidth: 120,
                              wordBreak: 'break-word',
                              textDecoration: expired ? 'line-through' : 'none',
                            }}
                          >
                            {entry.content}
                          </span>
                          <span className="ordisAiFieldHint">
                            {L(`召回 ${recallCount} 次`, `Recalled ${recallCount}x`)}
                            {lastUsedLabel ? ` · ${lastUsedLabel}` : ''}
                            {isAutoMemorySource(entry.source) && entry.seenCount && entry.seenCount > 1
                              ? ` · ×${entry.seenCount}`
                              : ''}
                            {isAutoMemorySource(entry.source) && entry.confidence !== undefined
                              ? ` · ${Math.round(entry.confidence * 100)}%`
                              : ''}
                          </span>
                        </span>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <button
                            type="button"
                            className={`ordisAiActionBtn${entry.pinned ? ' is-cyan' : ''}`}
                            disabled={memoryBusy}
                            title={L('置顶记忆不会被自动遗忘或清理', 'Pinned memories are protected from auto-delete & pruning')}
                            onClick={() => void handleToggleMemoryPin(entry)}
                          >
                            <UiIcon src={entry.pinned ? 'star2.png' : 'starEmpty.png'} size={12} />
                            <span>{entry.pinned ? L('已置顶', 'Pinned') : L('置顶', 'Pin')}</span>
                          </button>
                          <button
                            type="button"
                            className="ordisAiActionBtn"
                            disabled={memoryBusy}
                            aria-label={L('编辑记忆', 'Edit memory')}
                            onClick={() => handleStartEditMemory(entry)}
                          >
                            <UiIcon src="pencil.png" size={12} />
                          </button>
                          <button
                            type="button"
                            className="ordisAiActionBtn is-crimson"
                            disabled={memoryBusy}
                            aria-label={L('删除记忆', 'Delete memory')}
                            data-ordis-denylist="true"
                            onClick={() => void handleDeleteMemory(entry.id)}
                          >
                            <UiIcon src="delete.png" size={12} />
                          </button>
                        </span>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      <section
        className="settingGroup ordisAiSettingsGroup"
        data-setting-section="ordis-goals"
        aria-label={L('主动陪伴与长期目标', 'Proactive Autonomy & Persistent Goals')}
      >
        <div className="settingsSectionHeader">
          <h2>{L('主动陪伴与长期目标', 'Proactive Autonomy & Persistent Goals')}</h2>
          <button
            type="button"
            className="ordisAiActionBtn"
            disabled={goalsBusy}
            onClick={() => void reloadGoals()}
          >
            <UiIcon src="repeat.png" size={12} />
            <span>{L('刷新目标', 'Refresh Goals')}</span>
          </button>
        </div>
        <p className="settingsHint">
          {L(
            '结合任务阶段与全屏打扰门控主动播报目标达成、仲裁里程碑与私聊参考；可在对话中让 Ordis 自动创建或管理追踪目标。',
            'Context-aware proactive Inner Monologue gated by game mission phase and exclusive fullscreen status, plus persistent cross-session goals.',
          )}
        </p>

        <label className="settingRow">
          <div>
            <span className="settingRowHeading">
              <span>{L('启用 LLM 主动内心独白', 'LLM-Powered Proactive Inner Monologue')}</span>
              {!aiReady && (
                <span className="ordisStatusBadge is-muted">
                  {L('需配置模型连接', 'Requires AI Link')}
                </span>
              )}
            </span>
            <small>
              {L(
                '默认关闭。开启后在目标触发或重要里程碑时优先使用轻量快模型生成个性化主动台词，离线或失败自动回退零 Token 本地台词。',
                'Off by default. Uses your fast/active model to craft bespoke Ordis lines on goal hits, failing closed to zero-token local lines offline.',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            disabled={!aiReady}
            aria-label={L('启用 LLM 主动内心独白', 'LLM-Powered Proactive Inner Monologue')}
            checked={aiReady && activeProfile.proactiveLlmEnabled === true}
            onChange={e =>
              handleConfigChange({
                ...activeProfile,
                proactiveLlmEnabled: e.target.checked,
              })
            }
          />
        </label>

        <div className="ordisAiFieldBlock">
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">
              {L(`持续追踪目标 (${goals.length} 项)`, `Persistent Goals (${goals.length})`)}
            </span>
            <span className="ordisStatusBadge is-cyan">
              {L(
                `进行中 ${goals.filter(g => g.status === 'active').length}`,
                `${goals.filter(g => g.status === 'active').length} active`,
              )}
            </span>
          </div>

          {goals.length === 0 ? (
            <p className="ordisAiFieldHint" style={{ margin: '2px 0 0' }}>
              {L(
                '当前账号暂无长期追踪目标。您可以直接对 Ordis 说「帮我盯着 Wisp Prime 套装，跌到 70p 以下提醒我」来创建。',
                'No persistent goals yet. Ask Ordis to watch a WFM price threshold, track Prime parts, or follow a Mastery Rank milestone.',
              )}
            </p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: '4px 0 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {goals.map(goal => (
                <li key={goal.id} className="ordisListItemCard">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3, flex: 1, minWidth: 180 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="ordisStatusBadge is-cyan">{formatGoalTypeLabel(goal.goalType)}</span>
                      <span
                        className={`ordisStatusBadge ${
                          goal.status === 'completed'
                            ? 'is-mint'
                            : goal.status === 'paused'
                              ? 'is-muted'
                              : 'is-gold'
                        }`}
                      >
                        {goal.status === 'completed'
                          ? L('已完成', 'Completed')
                          : goal.status === 'paused'
                            ? L('已暂停', 'Paused')
                            : L('追踪中', 'Active')}
                      </span>
                      <strong
                        style={{
                          fontSize: 12.5,
                          textDecoration: goal.status === 'completed' ? 'line-through' : 'none',
                        }}
                      >
                        {goal.title}
                      </strong>
                    </div>
                    {goal.progressSummary && (
                      <span className="ordisAiFieldHint" style={{ margin: 0 }}>
                        {goal.progressSummary}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className={`ordisAiActionBtn${goal.status === 'completed' ? ' is-mint' : ''}`}
                      disabled={goalsBusy}
                      aria-label={
                        goal.status === 'completed'
                          ? L('重新激活目标', 'Reactivate goal')
                          : L('标记目标完成', 'Complete goal')
                      }
                      onClick={() => void handleCompleteGoal(goal)}
                    >
                      <UiIcon src="tick.png" size={12} />
                      <span>
                        {goal.status === 'completed' ? L('恢复', 'Reopen') : L('完成', 'Complete')}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="ordisAiActionBtn is-crimson"
                      disabled={goalsBusy}
                      aria-label={L('删除目标', 'Delete goal')}
                      data-ordis-denylist="true"
                      onClick={() => void handleDeleteGoal(goal.id)}
                    >
                      <UiIcon src="delete.png" size={12} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </>
  );
}
