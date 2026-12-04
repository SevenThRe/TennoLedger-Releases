import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Copy,
  Globe,
  Loader2,
  Pencil,
  Pin,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { useTranslation } from 'react-i18next';
import { loadLedger, native, type Ledger } from './api';
import { localizeBackendError } from './backendErrorModel';
import {
  fetchProviderModels,
  readAssistantTelemetryStats,
  resetAssistantTelemetryStats,
  testAssistantConnection,
  type AssistantCumulativeTelemetryStats,
} from './assistantClient';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  ASSISTANT_PROTOCOLS,
  ASSISTANT_PROVIDER_PRESETS,
  filterProviderModels,
  formatUsdCost,
  getActiveAssistantProfile,
  getAssistantPreset,
  getOfficialPresetHostWarning,
  getProviderEnvVarHints,
  isLoopbackBaseUrl,
  lookupModelPricingPerMillion,
  parseStoredAssistantConfigStore,
  serializeAssistantConfig,
  serializeAssistantConfigStore,
  switchActiveAssistantProfile,
  updateActiveAssistantProfile,
  updateProfileCapabilities,
  validateAssistantBaseUrl,
  validateAssistantConfig,
  type AgenticVisionConsent,
  type AssistantConfig,
  type AssistantConfigStoreV2,
  type AssistantEmbeddingMode,
  type AssistantPresetId,
  type AssistantProtocol,
  type AssistantReasoningEffort,
  type AssistantRemoteModel,
} from './assistantConfigModel';
import { classifyAssistantError, isAbortError } from './assistant/errorModel';
import type { AssistantPersona } from './assistant/promptModel';
import {
  WEB_SEARCH_ADVANCED_PROVIDERS,
  type WebSearchAdvancedProviderId,
  type WebSearchConfig,
} from './assistant/webSearchModel';
import {
  clearWebSearchProviderKey,
  listSavedWebSearchProviders,
  loadStoredWebSearchConfig,
  saveStoredWebSearchConfig,
  saveWebSearchProviderKey,
  testWebSearchConnectivity,
  type WebSearchConnectivityReport,
} from './assistant/webSearchRuntime';
import {
  clearAssistantApiKey,
  clearAssistantProfileKey,
  listEnvAssistantKeyProfiles,
  listSavedAssistantKeyProfiles,
  migrateLegacyAssistantKey,
  saveAssistantProfileKey,
} from './assistantRuntime';
import { useMotion } from './MotionProvider';
import { useAccounts } from './AccountProvider';
import { useCollectionSnapshot } from './useCollectionSnapshot';
import { loadTodos } from './todoRuntime';
import {
  buildLocalHabitProfile,
  type LocalHabitProfile,
} from './assistant/habitProfilerModel';
import {
  deleteOrdisGoal,
  listOrdisGoals,
  subscribeOrdisGoals,
  updateOrdisGoalStatus,
} from './assistant/goalRuntime';
import type { OrdisGoalRecord } from './ordisGoalModel';
import { listSavedLoadouts } from './assistant/loadoutRuntime';
import {
  inferTopicKeyFromContent,
  isAutoMemorySource,
  isManualMemorySource,
  isMemoryEntryExpired,
  ORDIS_MEMORY_CATEGORIES,
  type OrdisMemoryCategory,
  type OrdisMemoryEntry,
  type OrdisMemoryType,
} from './assistant/memoryModel';
import {
  clearAutoLearnedOrdisMemories,
  clearOrdisMemories,
  deleteOrdisMemory,
  getLastOrbiterShipLog,
  getOrdisAutoLearnEnabled,
  listOrdisMemories,
  listOrdisRecentQueries,
  loadOrdisEmotionState,
  recordOrdisEmotionEvent,
  runOrdisSleepTimeReflection,
  saveOrdisEmotionState,
  setOrdisAutoLearnEnabled,
  subscribeOrdisMemoryAndEmotion,
  upsertOrdisMemory,
  type OrdisSleepReflectionResult,
} from './assistant/memoryRuntime';
import {
  defaultOrdisEmotionState,
  resolveAffinityTier,
  type OrdisEmotionMood,
  type OrdisEmotionState,
  type OrdisGlitchIntensity,
} from './ordisEmotionModel';
import {
  DEFAULT_LOCAL_MCP_PORT,
  classifyExternalMcpSafetyTier,
  validateMcpServerUrl,
  type ExternalMcpServerConfig,
  type LocalMcpServerStatus,
} from './assistant/mcpModel';
import {
  discoverExternalMcpServerTools,
  exportLocalMcpReadOnlyManifest,
  getLocalMcpClientConfigSnippet,
  getLocalMcpServerStatus,
  loadExternalMcpServers,
  saveExternalMcpServers,
  startLocalMcpServer,
  stopLocalMcpServer,
} from './assistant/mcpRuntime';
import OrdisAvatar from './OrdisAvatar';
import ThemeSelect from './ThemeSelect';
import { useOrdisAppearance } from './useOrdisAppearance';

type NoticeState = {
  tone: 'neutral' | 'ok' | 'error';
  text: string;
};

type SettingsModelsCacheEntry = {
  models: AssistantRemoteModel[];
  fetchedAt: number;
};

const LOCAL_MODELS_CACHE_TTL_MS = 30_000;
const settingsModelsCache = new Map<string, SettingsModelsCacheEntry>();

function getCachedSettingsModels(key: string, isLocal: boolean): AssistantRemoteModel[] | null {
  const entry = settingsModelsCache.get(key);
  if (!entry) return null;
  if (isLocal && Date.now() - entry.fetchedAt > LOCAL_MODELS_CACHE_TTL_MS) {
    settingsModelsCache.delete(key);
    return null;
  }
  return entry.models;
}

function notifyConfigUpdated(): void {
  try {
    window.dispatchEvent(new Event(ASSISTANT_CONFIG_UPDATED_EVENT));
  } catch {
    // Ignore non-browser test environments
  }
  if (native) {
    void emit('assistant-config-updated', {}).catch(() => {});
  }
}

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
    // Ignore storage quota errors
  }
  notifyConfigUpdated();
}

function modelCacheKey(protocol: AssistantProtocol, baseUrl: string): string | null {
  const checked = validateAssistantBaseUrl(baseUrl);
  if (!checked.ok) return null;
  return `${protocol}|${checked.normalizedUrl}`;
}

function formatContextLen(ctx?: number): string | null {
  if (!ctx || !Number.isFinite(ctx) || ctx <= 0) return null;
  if (ctx >= 1_000_000) return `${Math.round(ctx / 100_000) / 10}M`;
  if (ctx >= 1_000) return `${Math.round(ctx / 1_000)}k`;
  return String(ctx);
}

export default function OrdisAiSettings() {
  const { i18n } = useTranslation();
  const { reduced } = useMotion();
  const [ordisAppearance] = useOrdisAppearance();
  const en = i18n.language.startsWith('en');
  const lang: 'zh' | 'en' = en ? 'en' : 'zh';
  const L = (zh: string, english: string) => (en ? english : zh);

  const modelListId = useId();
  const filterInputRef = useRef<HTMLInputElement>(null);
  const modelsAbortRef = useRef<AbortController | null>(null);
  const testAbortRef = useRef<AbortController | null>(null);

  const [configStore, setConfigStore] = useState<AssistantConfigStoreV2>(loadConfigStore);
  const activeProfile = useMemo(() => getActiveAssistantProfile(configStore), [configStore]);

  const [savedKeyProfiles, setSavedKeyProfiles] = useState<string[]>([]);
  const [envKeyProfiles, setEnvKeyProfiles] = useState<Record<string, string>>({});
  const [vaultError, setVaultError] = useState('');
  const [vaultResetBusy, setVaultResetBusy] = useState(false);
  const [inlineKey, setInlineKey] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [notice, setNotice] = useState<NoticeState | null>(null);

  const [remoteModels, setRemoteModels] = useState<AssistantRemoteModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelFilter, setModelFilter] = useState('');

  // Web search configuration state
  const [wsConfig, setWsConfig] = useState<WebSearchConfig>(loadStoredWebSearchConfig);
  const [wsSavedProviders, setWsSavedProviders] = useState<string[]>([]);
  const [wsInlineKey, setWsInlineKey] = useState('');
  const [wsKeyBusy, setWsKeyBusy] = useState(false);
  const [wsTestBusy, setWsTestBusy] = useState(false);
  const [wsReport, setWsReport] = useState<WebSearchConnectivityReport | null>(null);
  const [relayHealth, setRelayHealth] = useState<{
    ok: boolean;
    provider?: string;
    configured?: boolean;
  } | null>(null);
  const [wsNotice, setWsNotice] = useState('');

  // Ordis long-term memory, auto-learning, habit profile & emotional state
  const { scope: accountScope } = useAccounts();
  const collectionSnapshot = useCollectionSnapshot();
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
  const [telemetryStats, setTelemetryStats] = useState<AssistantCumulativeTelemetryStats>(
    readAssistantTelemetryStats,
  );

  const [mcpStatus, setMcpStatus] = useState<LocalMcpServerStatus>({
    running: false,
    url: '',
    port: DEFAULT_LOCAL_MCP_PORT,
    toolCount: 0,
    authHeaderPreview: '',
  });
  const [mcpPortInput, setMcpPortInput] = useState<string>(String(DEFAULT_LOCAL_MCP_PORT));
  const [mcpServerBusy, setMcpServerBusy] = useState(false);
  const [mcpCopied, setMcpCopied] = useState(false);
  const [mcpNotice, setMcpNotice] = useState<NoticeState | null>(null);
  const [mcpServers, setMcpServers] = useState<ExternalMcpServerConfig[]>(loadExternalMcpServers);
  const [newMcpName, setNewMcpName] = useState('');
  const [newMcpUrl, setNewMcpUrl] = useState('');
  const [newMcpAllowRead, setNewMcpAllowRead] = useState(true);
  const [discoveringServerId, setDiscoveringServerId] = useState<string | null>(null);
  const activeModelPricing = useMemo(
    () => lookupModelPricingPerMillion(activeProfile.model),
    [activeProfile.model],
  );

  const mountedRef = useRef(true);
  const memoryReqSeqRef = useRef(0);
  const emotionReqSeqRef = useRef(0);
  const habitReqSeqRef = useRef(0);
  const habitSourcesRef = useRef<{
    scope: string;
    ledger: Ledger | null;
    loadouts: Awaited<ReturnType<typeof listSavedLoadouts>>;
    todos: Awaited<ReturnType<typeof loadTodos>>;
  } | null>(null);
  const [habitSourcesVersion, setHabitSourcesVersion] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const recomputeHabitProfileFromSources = useCallback(
    (
      sources: {
        ledger: Ledger | null;
        loadouts: Awaited<ReturnType<typeof listSavedLoadouts>>;
        todos: Awaited<ReturnType<typeof loadTodos>>;
      } | null,
    ) => {
      const recentQueries = listOrdisRecentQueries(accountScope);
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
        },
        lang,
        320,
      );
      setHabitProfile(computed);
    },
    [accountScope, collectionSnapshot?.favorites, lang],
  );

  const reloadGoals = useCallback(async () => {
    const targetScope = accountScope;
    try {
      const list = await listOrdisGoals({ accountScope: targetScope, limit: 60 });
      if (mountedRef.current) {
        setGoals(list);
      }
    } catch {
      // Keep previous list on transient error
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
      setMemoryError(localizeBackendError(err, lang));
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
      setMemoryError(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setGoalsBusy(false);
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
      // Keep previous profile if telemetry fetch unexpectedly rejects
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
      // Never leave unhandled rejection on reload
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

  const refreshLocalMcpStatus = useCallback(async () => {
    if (!native) return;
    try {
      const status = await getLocalMcpServerStatus();
      if (!mountedRef.current) return;
      setMcpStatus(status);
      if (status.port >= 1024) {
        setMcpPortInput(String(status.port));
      }
    } catch {
      // Keep last known MCP status
    }
  }, []);

  useEffect(() => {
    void refreshLocalMcpStatus();
  }, [refreshLocalMcpStatus]);

  const handleToggleLocalMcpServer = async () => {
    setMcpServerBusy(true);
    setMcpNotice(null);
    try {
      if (mcpStatus.running) {
        await stopLocalMcpServer();
        const nextStatus = await getLocalMcpServerStatus();
        if (!mountedRef.current) return;
        setMcpStatus(nextStatus);
        setMcpNotice({
          tone: 'neutral',
          text: L('本地 MCP 服务已停止。', 'Local MCP server stopped.'),
        });
      } else {
        const parsedPort = Number.parseInt(mcpPortInput.trim(), 10);
        if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
          setMcpNotice({
            tone: 'error',
            text: L('端口必须是 1024 到 65535 之间的整数。', 'Port must be an integer between 1024 and 65535.'),
          });
          return;
        }
        const started = await startLocalMcpServer(parsedPort);
        if (!mountedRef.current) return;
        setMcpStatus(started);
        setMcpPortInput(String(started.port));
        setMcpNotice({
          tone: 'ok',
          text: L(
            `本地 MCP 服务已启动（${started.url}，暴露 ${started.toolCount} 个只读工具）。`,
            `Local MCP server started at ${started.url} (${started.toolCount} read-only tools exposed).`,
          ),
        });
      }
    } catch (err) {
      if (mountedRef.current) {
        setMcpNotice({ tone: 'error', text: localizeBackendError(err, lang) });
      }
    } finally {
      if (mountedRef.current) setMcpServerBusy(false);
    }
  };

  const handleCopyLocalMcpConfig = async () => {
    setMcpNotice(null);
    try {
      const snippet = await getLocalMcpClientConfigSnippet();
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(snippet);
      }
      if (!mountedRef.current) return;
      setMcpCopied(true);
      setMcpNotice({
        tone: 'ok',
        text: L('已复制 MCP 客户端连接配置到剪贴板。', 'Copied MCP client config JSON to clipboard.'),
      });
      setTimeout(() => {
        if (mountedRef.current) setMcpCopied(false);
      }, 2200);
    } catch (err) {
      if (mountedRef.current) {
        setMcpNotice({ tone: 'error', text: localizeBackendError(err, lang) });
      }
    }
  };

  const handleAddExternalMcpServer = () => {
    setMcpNotice(null);
    const trimmedName = newMcpName.trim();
    const urlCheck = validateMcpServerUrl(newMcpUrl);
    if (!trimmedName) {
      setMcpNotice({
        tone: 'error',
        text: L('请填写外部 MCP 服务器名称。', 'Please enter a name for the external MCP server.'),
      });
      return;
    }
    if (!urlCheck.ok) {
      setMcpNotice({
        tone: 'error',
        text: en ? urlCheck.messageEn : urlCheck.messageZh,
      });
      return;
    }
    const id = `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const nextServer: ExternalMcpServerConfig = {
      id,
      name: trimmedName,
      url: urlCheck.normalizedUrl,
      enabled: true,
      allowDirectRead: newMcpAllowRead,
      discoveredTools: [],
    };
    const saved = saveExternalMcpServers([...mcpServers, nextServer]);
    setMcpServers(saved);
    setNewMcpName('');
    setNewMcpUrl('');
    setMcpNotice({
      tone: 'ok',
      text: L(
        `已添加外部 MCP 服务「${trimmedName}」，可点击「探测工具」获取工具清单。`,
        `Added external MCP server "${trimmedName}". Click Discover Tools to inspect its tools.`,
      ),
    });
  };

  const handleToggleExternalMcpEnabled = (id: string, enabled: boolean) => {
    const saved = saveExternalMcpServers(
      mcpServers.map(s => (s.id === id ? { ...s, enabled } : s)),
    );
    setMcpServers(saved);
  };

  const handleToggleExternalMcpDirectRead = (id: string, allowDirectRead: boolean) => {
    const saved = saveExternalMcpServers(
      mcpServers.map(s => (s.id === id ? { ...s, allowDirectRead } : s)),
    );
    setMcpServers(saved);
  };

  const handleDiscoverExternalMcpServer = async (id: string) => {
    setDiscoveringServerId(id);
    setMcpNotice(null);
    try {
      const { server, discovery } = await discoverExternalMcpServerTools(id);
      if (!mountedRef.current) return;
      setMcpServers(loadExternalMcpServers());
      const readCount = server.discoveredTools.filter(
        t => classifyExternalMcpSafetyTier(t, server.allowDirectRead) === 'read',
      ).length;
      setMcpNotice({
        tone: 'ok',
        text: L(
          `探测完成（${discovery.serverName || server.name}）：发现 ${server.discoveredTools.length} 个工具，其中 ${readCount} 个已挂载为只读能力。`,
          `Discovered ${server.discoveredTools.length} tools from ${discovery.serverName || server.name} (${readCount} mounted as read-only).`,
        ),
      });
    } catch (err) {
      if (mountedRef.current) {
        setMcpNotice({ tone: 'error', text: localizeBackendError(err, lang) });
      }
    } finally {
      if (mountedRef.current) setDiscoveringServerId(null);
    }
  };

  const handleDeleteExternalMcpServer = (id: string) => {
    const saved = saveExternalMcpServers(mcpServers.filter(s => s.id !== id));
    setMcpServers(saved);
    setMcpNotice(null);
  };

  const handleToggleAutoLearn = (enabled: boolean) => {
    const saved = setOrdisAutoLearnEnabled(accountScope, enabled);
    setAutoLearnEnabled(saved);
  };

  const handleGlitchIntensityChange = async (glitchIntensity: OrdisGlitchIntensity) => {
    const next: OrdisEmotionState = {
      ...emotionState,
      glitchIntensity,
      updatedAtMs: Date.now(),
    };
    setEmotionState(next);
    setMemoryError('');
    try {
      await saveOrdisEmotionState(accountScope, next);
    } catch (err) {
      setMemoryError(localizeBackendError(err, lang));
    }
  };

  const handleResetEmotion = async () => {
    setMemoryBusy(true);
    setMemoryError('');
    try {
      const reset = await recordOrdisEmotionEvent(accountScope, { type: 'reset' });
      setEmotionState(reset);
    } catch (err) {
      setMemoryError(localizeBackendError(err, lang));
    } finally {
      setMemoryBusy(false);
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
      setNewMemoryContent('');
      await reloadMemoryAndEmotion();
    } catch (err) {
      setMemoryError(localizeBackendError(err, lang));
    } finally {
      setMemoryBusy(false);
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
      setEditingMemoryId(null);
      setEditingMemoryContent('');
      await reloadMemoryAndEmotion();
    } catch (err) {
      setMemoryError(localizeBackendError(err, lang));
    } finally {
      setMemoryBusy(false);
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
      await reloadMemoryAndEmotion();
    } catch (err) {
      setMemoryError(localizeBackendError(err, lang));
    } finally {
      setMemoryBusy(false);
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
      await reloadMemoryAndEmotion();
    } catch (err) {
      setMemoryError(localizeBackendError(err, lang));
    } finally {
      setMemoryBusy(false);
    }
  };

  const handleClearAutoMemories = async () => {
    setMemoryBusy(true);
    setMemoryError('');
    try {
      await clearAutoLearnedOrdisMemories({ accountScope });
      await reloadMemoryAndEmotion();
    } catch (err) {
      setMemoryError(localizeBackendError(err, lang));
    } finally {
      setMemoryBusy(false);
    }
  };

  const handleClearMemories = async () => {
    setMemoryBusy(true);
    setMemoryError('');
    try {
      setEditingMemoryId(null);
      await clearOrdisMemories({ accountScope });
      await reloadMemoryAndEmotion();
    } catch (err) {
      setMemoryError(localizeBackendError(err, lang));
    } finally {
      setMemoryBusy(false);
    }
  };

  const handleRunSleepReflection = async () => {
    setReflectionBusy(true);
    setMemoryError('');
    try {
      const result = await runOrdisSleepTimeReflection({
        accountScope,
        lang,
        habitProfile,
        forceManual: true,
        embeddingConfig:
          activeProfile.embeddingMode === 'api_hybrid'
            ? {
                config: activeProfile,
                profileId: activeProfile.id,
                hasSavedKey: hasEffectiveKey,
                inlineApiKey: inlineKey,
              }
            : undefined,
      });
      if (!mountedRef.current) return;
      setReflectionResult(result);
      setLastShipLog(result.shipLog);
      await reloadMemoryAndEmotion();
    } catch (err) {
      setMemoryError(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setReflectionBusy(false);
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
      return {
        label: L('自动', 'Auto'),
        toneClass: 'is-cyan',
      };
    }
    if (isManualMemorySource(source)) {
      return {
        label: L('手动', 'Manual'),
        toneClass: 'is-muted',
      };
    }
    return {
      label: L('工具', 'Tool'),
      toneClass: 'is-mint',
    };
  };

  const formatMemoryTypeBadge = (
    memoryType?: OrdisMemoryType,
  ): { label: string; toneClass: string } => {
    if (memoryType === 'procedural') {
      return {
        label: L('习惯规则', 'Procedural'),
        toneClass: 'is-gold',
      };
    }
    if (memoryType === 'episodic') {
      return {
        label: L('情景', 'Episodic'),
        toneClass: 'is-mint',
      };
    }
    return {
      label: L('语义', 'Semantic'),
      toneClass: 'is-cyan',
    };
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

  const refreshKeyStatus = useCallback(async (profileIdForMigration?: string) => {
    let saved: string[] = [];
    let vaultLoadErr = '';
    try {
      saved = await listSavedAssistantKeyProfiles();
    } catch (err) {
      vaultLoadErr = err instanceof Error ? err.message : String(err);
    }
    const envMap = await listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>);
    setVaultError(vaultLoadErr);
    if (
      !vaultLoadErr &&
      profileIdForMigration &&
      saved.includes('__legacy__') &&
      !saved.includes(profileIdForMigration)
    ) {
      try {
        await migrateLegacyAssistantKey(profileIdForMigration);
        const refreshed = await listSavedAssistantKeyProfiles();
        setSavedKeyProfiles(refreshed);
        setEnvKeyProfiles(envMap);
        return;
      } catch (err) {
        setVaultError(err instanceof Error ? err.message : String(err));
      }
    }
    setSavedKeyProfiles(saved);
    setEnvKeyProfiles(envMap);
  }, []);

  useEffect(() => {
    void refreshKeyStatus(activeProfile.id);
    void listSavedWebSearchProviders()
      .then(setWsSavedProviders)
      .catch(() => {});
    return () => {
      modelsAbortRef.current?.abort();
      testAbortRef.current?.abort();
    };
  }, [refreshKeyStatus, activeProfile.id]);

  useEffect(() => {
    if (modelPickerOpen) {
      setTimeout(() => filterInputRef.current?.focus(), 20);
    }
  }, [modelPickerOpen]);

  const currentModelsKey = useMemo(
    () => modelCacheKey(activeProfile.protocol, activeProfile.baseUrl),
    [activeProfile.protocol, activeProfile.baseUrl],
  );
  const isLocalEndpoint = useMemo(() => isLoopbackBaseUrl(activeProfile.baseUrl), [activeProfile.baseUrl]);

  useEffect(() => {
    if (!currentModelsKey) {
      setRemoteModels([]);
      return;
    }
    setRemoteModels(getCachedSettingsModels(currentModelsKey, isLocalEndpoint) ?? []);
  }, [currentModelsKey, isLocalEndpoint]);

  const hasDpapiKey = savedKeyProfiles.includes(activeProfile.id);
  const envVarName = envKeyProfiles[activeProfile.id] ?? null;
  const hasEffectiveKey = hasDpapiKey || Boolean(envVarName);
  const keyRequired = activeProfile.requiresApiKey && !isLocalEndpoint;
  const hostWarning = useMemo(
    () => getOfficialPresetHostWarning(activeProfile),
    [activeProfile.presetId, activeProfile.baseUrl],
  );
  const validation = useMemo(
    () => validateAssistantConfig(activeProfile, hasEffectiveKey, inlineKey),
    [activeProfile, hasEffectiveKey, inlineKey],
  );
  const activePreset = useMemo(() => getAssistantPreset(activeProfile.presetId), [activeProfile.presetId]);
  const envHints = useMemo(() => getProviderEnvVarHints(activeProfile.presetId), [activeProfile.presetId]);

  const pickerModels = useMemo<AssistantRemoteModel[]>(() => {
    if (remoteModels.length > 0) return remoteModels;
    return (activePreset?.suggestedModels ?? []).map(id => ({ id, label: id }));
  }, [remoteModels, activePreset]);

  const filteredPickerModels = useMemo(
    () => filterProviderModels(pickerModels, modelFilter),
    [pickerModels, modelFilter],
  );

  const commitStore = (updater: (prev: AssistantConfigStoreV2) => AssistantConfigStoreV2) => {
    setConfigStore(prev => {
      const next = updater(prev);
      persistConfigStore(next);
      return next;
    });
  };

  const handleSelectPreset = (presetId: AssistantPresetId) => {
    modelsAbortRef.current?.abort();
    testAbortRef.current?.abort();
    setNotice(null);
    setModelsError('');
    setModelPickerOpen(false);
    setInlineKey('');
    commitStore(prev => switchActiveAssistantProfile(prev, presetId));
  };

  const handleSwitchToCustomRelay = () => {
    modelsAbortRef.current?.abort();
    testAbortRef.current?.abort();
    setNotice(null);
    setModelsError('');
    setModelPickerOpen(false);
    setInlineKey('');
    const { protocol, baseUrl, model } = activeProfile;
    commitStore(prev => {
      const switched = switchActiveAssistantProfile(prev, 'custom');
      return updateActiveAssistantProfile(switched, {
        presetId: 'custom',
        protocol,
        baseUrl,
        model,
        requiresApiKey: false,
      });
    });
  };

  const handleConfigChange = (nextConfig: AssistantConfig) => {
    if (
      nextConfig.baseUrl !== activeProfile.baseUrl ||
      nextConfig.protocol !== activeProfile.protocol ||
      nextConfig.model !== activeProfile.model
    ) {
      modelsAbortRef.current?.abort();
      testAbortRef.current?.abort();
    }
    setNotice(null);
    commitStore(prev => updateActiveAssistantProfile(prev, nextConfig));
  };

  const handlePersonaChange = (persona: AssistantPersona) => {
    commitStore(prev => ({ ...prev, persona }));
  };

  const handleTraceChange = (showDeveloperTrace: boolean) => {
    commitStore(prev => ({ ...prev, showDeveloperTrace }));
  };

  const handleResetVault = async () => {
    setVaultResetBusy(true);
    setNotice(null);
    try {
      await clearAssistantApiKey();
      settingsModelsCache.clear();
      setRemoteModels([]);
      await refreshKeyStatus();
      notifyConfigUpdated();
      setNotice({
        tone: 'ok',
        text: L(
          '已重置损坏的密钥库，现在可以重新保存 API Key。',
          'Corrupted key vault reset. You can now save your API key again.',
        ),
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setVaultResetBusy(false);
    }
  };

  const handleSaveKey = async () => {
    const trimmed = inlineKey.trim();
    if (!trimmed) return;
    setKeyBusy(true);
    setNotice(null);
    try {
      await saveAssistantProfileKey(activeProfile.id, trimmed);
      setInlineKey('');
      settingsModelsCache.clear();
      await refreshKeyStatus();
      notifyConfigUpdated();
      setNotice({
        tone: 'ok',
        text: L('API Key 已通过 Windows DPAPI 加密保存', 'API key encrypted via Windows DPAPI'),
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setKeyBusy(false);
    }
  };

  const handleClearKey = async () => {
    setKeyBusy(true);
    setNotice(null);
    try {
      await clearAssistantProfileKey(activeProfile.id);
      settingsModelsCache.clear();
      await refreshKeyStatus();
      notifyConfigUpdated();
      setNotice({
        tone: 'neutral',
        text: envVarName
          ? L(
              `已清除本地密钥，当前回退使用系统变量 ${envVarName}`,
              `Cleared saved key; falling back to ${envVarName}`,
            )
          : L('已清除本地保存的密钥', 'Cleared saved API key'),
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setKeyBusy(false);
    }
  };

  const handleFetchModels = async () => {
    const key = modelCacheKey(activeProfile.protocol, activeProfile.baseUrl);
    if (!key) {
      setModelsError(L('请先填写有效的 API Base URL', 'Enter a valid API Base URL first'));
      return;
    }
    modelsAbortRef.current?.abort();
    const ctrl = new AbortController();
    modelsAbortRef.current = ctrl;
    setModelsLoading(true);
    setModelsError('');
    setNotice({
      tone: 'neutral',
      text: isLocalEndpoint
        ? L('正在拉取本地模型列表…', 'Fetching local models…')
        : L('正在拉取并实测可用对话模型…', 'Fetching & verifying usable chat models…'),
    });
    const prevModel = activeProfile.model.trim();
    try {
      const result = await fetchProviderModels({
        config: activeProfile,
        profileId: activeProfile.id,
        hasSavedKey: hasEffectiveKey,
        inlineApiKey: inlineKey,
        lang,
        verifyAvailability: !isLocalEndpoint,
        currentModelId: prevModel,
        abortSignal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;

      const availableModels = result.models.filter(m => m.availability === 'available');
      const verifiedZeroAvailable = Boolean(result.verified && availableModels.length === 0);
      if (verifiedZeroAvailable) {
        settingsModelsCache.delete(key);
      } else {
        settingsModelsCache.set(key, { models: result.models, fetchedAt: Date.now() });
      }
      setRemoteModels(result.models);
      setModelPickerOpen(true);

      const totalChatCount = result.models.length;
      const currentIsVerifiedAvailable =
        prevModel.length > 0 && availableModels.some(m => m.id === prevModel);
      const shouldAutoSelect =
        result.models.length > 0 &&
        (!prevModel || (result.verified && availableModels.length > 0 && !currentIsVerifiedAvailable));

      if (shouldAutoSelect) {
        const picked = availableModels[0] ?? result.models[0];
        commitStore(prev => updateActiveAssistantProfile(prev, { model: picked.id }));
        if (result.verified && availableModels.length > 0) {
          const filteredNote =
            (result.filteredOutCount ?? 0) > 0
              ? L(
                  `（已排除 ${result.filteredOutCount} 个失效模型）`,
                  ` (${result.filteredOutCount} unavailable excluded)`,
                )
              : '';
          setNotice({
            tone: 'ok',
            text: L(
              `已验证 ${availableModels.length} 个可用，共 ${totalChatCount} 个对话模型${filteredNote}，已自动切换至 ${picked.id}${picked.latencyMs ? `（${picked.latencyMs}ms）` : ''}`,
              `Verified ${availableModels.length} usable (${totalChatCount} chat models total)${filteredNote}; auto-selected ${picked.id}${picked.latencyMs ? ` (${picked.latencyMs}ms)` : ''}`,
            ),
          });
        } else {
          setNotice({
            tone: 'ok',
            text: L(`已拉取 ${totalChatCount} 个模型，已选中 ${picked.id}`, `Fetched ${totalChatCount} models; selected ${picked.id}`),
          });
        }
      } else if (result.verified && availableModels.length > 0) {
        const filteredNote =
          (result.filteredOutCount ?? 0) > 0
            ? L(
                `（已排除 ${result.filteredOutCount} 个失效模型）`,
                ` (${result.filteredOutCount} unavailable excluded)`,
              )
            : '';
        setNotice({
          tone: 'ok',
          text: L(
            `已验证 ${availableModels.length} 个可用，共 ${totalChatCount} 个对话模型${filteredNote}，当前模型 ${prevModel} 可用`,
            `Verified ${availableModels.length} usable (${totalChatCount} chat models total)${filteredNote}; current model ${prevModel} is ready`,
          ),
        });
      } else if (verifiedZeroAvailable) {
        setNotice({
          tone: 'error',
          text: L(
            `已探测的候选模型暂不可用（共 ${totalChatCount} 个对话模型），请稍后重试或手动选择其他模型`,
            `Probed candidate models are currently unavailable (${totalChatCount} chat models listed). Retry shortly or select another model.`,
          ),
        });
      } else {
        setNotice({
          tone: 'ok',
          text: L(`已拉取 ${totalChatCount} 个模型`, `Fetched ${totalChatCount} models`),
        });
      }
    } catch (err) {
      if (ctrl.signal.aborted || isAbortError(err)) return;
      const diag = classifyAssistantError(err, {
        isLocalEndpoint,
        redactTokens: inlineKey ? [inlineKey] : undefined,
      });
      const baseText = en ? diag.detailEn || diag.titleEn : diag.detailZh || diag.titleZh;
      const rawNote =
        diag.rawMessage && diag.rawMessage !== baseText
          ? ` (${diag.statusCode ? `HTTP ${diag.statusCode}: ` : ''}${diag.rawMessage.slice(0, 140)})`
          : '';
      setNotice(null);
      setModelsError(`${baseText}${rawNote}`);
    } finally {
      if (modelsAbortRef.current === ctrl) {
        modelsAbortRef.current = null;
        setModelsLoading(false);
      }
    }
  };

  const handleTestConnection = async () => {
    testAbortRef.current?.abort();
    const ctrl = new AbortController();
    testAbortRef.current = ctrl;
    setTestBusy(true);
    setModelsError('');
    setNotice({ tone: 'neutral', text: L('正在测试连接与工具能力…', 'Testing connection & tools…') });
    const targetProfileId = activeProfile.id;
    const targetModel = activeProfile.model.trim();
    try {
      const result = await testAssistantConnection({
        config: activeProfile,
        profileId: targetProfileId,
        hasSavedKey: hasEffectiveKey,
        inlineApiKey: inlineKey,
        lang,
        autoSwitchOnModelError: !isLocalEndpoint,
        abortSignal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      const effectiveModel = result.resolvedModel || targetModel;
      commitStore(prev => {
        const updated =
          effectiveModel && effectiveModel !== targetModel
            ? updateActiveAssistantProfile(prev, { model: effectiveModel })
            : prev;
        return updateProfileCapabilities(updated, targetProfileId, {
          toolCalling: result.toolCalling,
          checkedAt: new Date().toISOString(),
          checkedModel: effectiveModel,
        });
      });
      const switchPrefix = result.switchedFromModel
        ? `${en ? result.switchReasonEn : result.switchReasonZh} · `
        : '';
      setNotice({
        tone: 'ok',
        text:
          result.toolCalling === 'supported'
            ? L(
                `${switchPrefix}连接正常 · ${result.latencyMs}ms · 支持本地引擎`,
                `${switchPrefix}Connected · ${result.latencyMs}ms · Tools OK`,
              )
            : L(
                `${switchPrefix}连接正常 · ${result.latencyMs}ms（${result.toolCallingWarningZh ?? '工具调用受限'}）`,
                `${switchPrefix}Connected · ${result.latencyMs}ms (${result.toolCallingWarningEn ?? 'limited tools'})`,
              ),
      });
    } catch (err) {
      if (ctrl.signal.aborted || isAbortError(err)) return;
      const diag = classifyAssistantError(err, {
        isLocalEndpoint,
        redactTokens: inlineKey ? [inlineKey] : undefined,
      });
      const baseText = en ? diag.detailEn || diag.titleEn : diag.detailZh || diag.titleZh;
      const rawNote =
        diag.rawMessage && diag.rawMessage !== baseText
          ? ` (${diag.statusCode ? `HTTP ${diag.statusCode}: ` : ''}${diag.rawMessage.slice(0, 140)})`
          : '';
      setNotice({
        tone: 'error',
        text: `${baseText}${rawNote}`,
      });
    } finally {
      if (testAbortRef.current === ctrl) {
        testAbortRef.current = null;
        setTestBusy(false);
      }
    }
  };

  // Web search helpers
  const updateWsConfig = (next: WebSearchConfig) => {
    if (next.relayUrl !== wsConfig.relayUrl) setRelayHealth(null);
    setWsConfig(next);
    saveStoredWebSearchConfig(next);
  };

  const handleSaveWsKey = async () => {
    if (wsConfig.advancedProvider === 'none' || wsConfig.advancedProvider === 'searxng') return;
    const trimmed = wsInlineKey.trim();
    if (!trimmed) return;
    setWsKeyBusy(true);
    setWsNotice('');
    try {
      await saveWebSearchProviderKey(wsConfig.advancedProvider, trimmed);
      setWsInlineKey('');
      setWsSavedProviders(await listSavedWebSearchProviders());
      setWsNotice(L('搜索密钥已通过 DPAPI 加密保存', 'Search API key saved via DPAPI'));
    } catch (err) {
      setWsNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setWsKeyBusy(false);
    }
  };

  const handleClearWsKey = async () => {
    if (wsConfig.advancedProvider === 'none' || wsConfig.advancedProvider === 'searxng') return;
    setWsKeyBusy(true);
    setWsNotice('');
    try {
      await clearWebSearchProviderKey(wsConfig.advancedProvider);
      setWsSavedProviders(await listSavedWebSearchProviders());
      setWsNotice(L('已清除搜索密钥', 'Cleared search API key'));
    } catch (err) {
      setWsNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setWsKeyBusy(false);
    }
  };

  const checkRelayHealth = async (
    rawRelayUrl: string,
  ): Promise<{ ok: boolean; provider?: string; configured?: boolean } | null> => {
    const trimmed = rawRelayUrl.trim();
    if (!trimmed) return null;
    const checked = validateAssistantBaseUrl(trimmed);
    if (!checked.ok) return { ok: false };
    const base = checked.normalizedUrl.replace(/\/api\/search$/i, '').replace(/\/+$/, '');
    const healthUrl = `${base}/health`;
    try {
      let status = 0;
      let body = '';
      if (native) {
        const res = await invoke<{ status: number; body: string }>('assistant_http_request', {
          request: {
            url: healthUrl,
            method: 'GET',
            headers: { Accept: 'application/json' },
            timeoutMs: 6_000,
          },
        });
        status = res.status;
        body = res.body;
      } else {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 6_000);
        try {
          const res = await fetch(healthUrl, {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: ctrl.signal,
          });
          status = res.status;
          body = await res.text();
        } finally {
          clearTimeout(timer);
        }
      }
      if (status < 200 || status >= 300) return { ok: false };
      try {
        const parsed = JSON.parse(body) as {
          ok?: unknown;
          provider?: unknown;
          configured?: unknown;
        };
        return {
          ok: parsed.ok !== false,
          ...(typeof parsed.provider === 'string' && parsed.provider.trim()
            ? { provider: parsed.provider.trim() }
            : {}),
          ...(typeof parsed.configured === 'boolean' ? { configured: parsed.configured } : {}),
        };
      } catch {
        return { ok: true };
      }
    } catch {
      return { ok: false };
    }
  };

  const handleTestWebSearch = async () => {
    setWsTestBusy(true);
    setWsNotice('');
    setRelayHealth(null);
    try {
      const [report, health] = await Promise.all([
        testWebSearchConnectivity(wsConfig),
        wsConfig.relayUrl.trim() ? checkRelayHealth(wsConfig.relayUrl) : Promise.resolve(null),
      ]);
      setWsReport(report);
      setRelayHealth(health);
    } finally {
      setWsTestBusy(false);
    }
  };

  const activePresetLabel = activePreset
    ? (en ? activePreset.nameEn : activePreset.nameZh)
        .replace(/（[^）]*）/g, '')
        .replace(/\([^)]*\)/g, '')
        .trim()
    : activeProfile.presetId;

  return (
    <>
      {/* 1. AI Provider & Model Link */}
      <section className="settingGroup ordisAiSettingsGroup">
        <div className="settingsSectionHeader">
          <h2>{L('AI 模型与接口链路', 'AI Model & Provider Link')}</h2>
          <button
            type="button"
            className="ordisAiActionBtn is-cyan"
            disabled={testBusy}
            onClick={() => void handleTestConnection()}
          >
            {testBusy ? <Loader2 size={13} className="ordisSpin" /> : <Zap size={13} />}
            <span>{L('测试连接', 'Test Connection')}</span>
          </button>
        </div>

        {/* Link Telemetry Summary Bar */}
        <div className={'ordisLinkStatusBar' + (validation.ok ? ' is-ready' : ' is-warn')}>
          <div className="ordisLinkStatusMain">
            <i className={'ordisLinkDot ' + (validation.ok ? 'is-ready' : 'is-warn')} aria-hidden="true" />
            <strong className="ordisLinkProvider">{activePresetLabel}</strong>
            <span className="ordisLinkSep" aria-hidden="true">/</span>
            <code className="ordisLinkModel">
              {activeProfile.model.trim() || L('未指定模型', 'No model')}
            </code>
          </div>
          <div className="ordisLinkStatusBadges">
            {hasDpapiKey ? (
              <span className="ordisStatusBadge is-mint">
                <ShieldCheck size={11} />
                {L('DPAPI 已加密', 'DPAPI')}
              </span>
            ) : envVarName ? (
              <span className="ordisStatusBadge is-cyan">
                <Terminal size={11} />
                ENV · {envVarName}
              </span>
            ) : isLocalEndpoint ? (
              <span className="ordisStatusBadge is-gold">
                {L('本地免密', 'Local')}
              </span>
            ) : !keyRequired ? (
              <span className="ordisStatusBadge is-gold">
                {L('密钥可选', 'Optional key')}
              </span>
            ) : (
              <span className="ordisStatusBadge is-muted">
                <ShieldAlert size={11} />
                {L('未配置密钥', 'No key')}
              </span>
            )}
            {activeProfile.capabilities?.checkedModel === activeProfile.model.trim() &&
              activeProfile.capabilities.toolCalling === 'supported' && (
                <span className="ordisStatusBadge is-mint">{L('工具就绪', 'Tools OK')}</span>
              )}
            {activeProfile.capabilities?.checkedModel === activeProfile.model.trim() &&
              activeProfile.capabilities.toolCalling === 'unsupported' && (
                <span className="ordisStatusBadge is-crimson">{L('不支持工具', 'No Tools')}</span>
              )}
          </div>
        </div>

        {vaultError && (
          <div
            className="ordisInlineNotice is-error"
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 1 }}>
              <ShieldAlert size={14} style={{ flexShrink: 0 }} />
              <span>
                {L(
                  `DPAPI 密钥库读取/解密失败：${vaultError}`,
                  `DPAPI key vault read/decryption failed: ${vaultError}`,
                )}
              </span>
            </span>
            {native && (
              <button
                type="button"
                className="ordisAiActionBtn is-crimson"
                disabled={vaultResetBusy}
                onClick={() => void handleResetVault()}
              >
                {vaultResetBusy ? <Loader2 size={13} className="ordisSpin" /> : <Trash2 size={13} />}
                <span>{L('重置损坏的密钥库', 'Reset corrupted key vault')}</span>
              </button>
            )}
          </div>
        )}

        {notice && (
          <p className={`ordisInlineNotice is-${notice.tone}`} role="status">
            {notice.text}
          </p>
        )}

        {/* Provider Preset Grid */}
        <div className="ordisAiFieldBlock">
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">{L('服务商预设', 'Provider Preset')}</span>
            <span className="ordisAiFieldHint">
              {L('绿点 = DPAPI 本地密钥 · 青标 = 系统环境变量', 'Green = DPAPI · Cyan = System ENV')}
            </span>
          </div>
          <div className="ordisProviderGrid" role="radiogroup" aria-label={L('服务商预设', 'Provider Preset')}>
            {ASSISTANT_PROVIDER_PRESETS.map(preset => {
              const selected = activeProfile.presetId === preset.id;
              const hasLocal = savedKeyProfiles.includes(preset.id);
              const envHit = envKeyProfiles[preset.id];
              const shortName = (en ? preset.nameEn : preset.nameZh)
                .replace(/（[^）]*）/g, '')
                .replace(/\([^)]*\)/g, '')
                .trim();
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={'ordisProviderChip' + (selected ? ' is-active' : '')}
                  title={
                    (en ? preset.nameEn : preset.nameZh) +
                    (hasLocal
                      ? L(' · 已存 DPAPI 密钥', ' · DPAPI key saved')
                      : envHit
                        ? L(` · 检测到系统变量 ${envHit}`, ` · Env ${envHit} detected`)
                        : '')
                  }
                  onClick={() => handleSelectPreset(preset.id as AssistantPresetId)}
                >
                  {hasLocal ? (
                    <i className="ordisKeyDot is-mint" aria-hidden="true" />
                  ) : envHit ? (
                    <i className="ordisKeyDot is-cyan" aria-hidden="true" />
                  ) : null}
                  <span>{shortName || preset.id}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Protocol & Base URL */}
        <div className="ordisAiRow2">
          <div className="ordisAiFieldBlock">
            <span className="ordisAiFieldLabel">{L('接口协议', 'Protocol')}</span>
            <ThemeSelect
              label={L('接口协议', 'Protocol')}
              value={activeProfile.protocol}
              options={ASSISTANT_PROTOCOLS.map(p => [p.id, en ? p.labelEn : p.labelZh] as const)}
              onChange={value =>
                handleConfigChange({
                  ...activeProfile,
                  protocol: value as AssistantProtocol,
                })
              }
            />
          </div>

          <label className="ordisAiFieldBlock">
            <span className="ordisAiFieldLabel">API Base URL</span>
            <input
              type="url"
              className="ordisMonoInput"
              placeholder="https://api.deepseek.com/v1"
              value={activeProfile.baseUrl}
              onChange={e =>
                handleConfigChange({
                  ...activeProfile,
                  baseUrl: e.target.value,
                })
              }
            />
          </label>
        </div>

        {hostWarning.mismatch && (
          <div
            className="ordisInlineNotice is-error"
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: 1 }}>
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              <span>
                {L(
                  `当前 Base URL 域名（${hostWarning.host ?? ''}）与官方预设「${activePresetLabel}」域名（${hostWarning.expectedDomains?.join(' / ') ?? ''}）不匹配；第三方中转请切换为自定义模式。`,
                  `Base URL host (${hostWarning.host ?? ''}) does not match official "${activePresetLabel}" domain (${hostWarning.expectedDomains?.join(' / ') ?? ''}); switch to Custom Relay for third-party proxies.`,
                )}
              </span>
            </span>
            <button
              type="button"
              className="ordisAiActionBtn is-cyan"
              onClick={handleSwitchToCustomRelay}
            >
              <span>{L('切换为自定义中转', 'Switch to Custom Relay')}</span>
            </button>
          </div>
        )}

        {/* Model Combobox */}
        <div className="ordisAiFieldBlock">
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">{L('对话模型 ID', 'Model ID')}</span>
            <span className="ordisAiFieldHint">
              {remoteModels.length > 0
                ? L(`已拉取 ${remoteModels.length} 个在线模型`, `${remoteModels.length} live models`)
                : L('支持手动输入或在线拉取', 'Type manually or fetch list')}
            </span>
          </div>
          <div className="ordisAiInlineRow">
            <div className="ordisModelInputWrap">
              <input
                type="text"
                className="ordisMonoInput"
                list={modelListId}
                placeholder="deepseek-chat / gpt-4.1-mini / claude-sonnet-4"
                value={activeProfile.model}
                onChange={e => handleConfigChange({ ...activeProfile, model: e.target.value })}
                onFocus={() => {
                  if (pickerModels.length > 0) setModelPickerOpen(true);
                }}
              />
              {pickerModels.length > 0 && (
                <button
                  type="button"
                  className="ordisModelDropBtn"
                  aria-label={L('展开模型列表', 'Toggle model list')}
                  aria-expanded={modelPickerOpen}
                  onClick={() => setModelPickerOpen(v => !v)}
                >
                  <ChevronDown size={14} className={modelPickerOpen ? 'ordisRot180' : undefined} />
                </button>
              )}
            </div>
            <button
              type="button"
              className="ordisAiActionBtn"
              disabled={modelsLoading}
              onClick={() => void handleFetchModels()}
            >
              {modelsLoading ? <Loader2 size={13} className="ordisSpin" /> : <RefreshCw size={13} />}
              <span>{L('拉取模型', 'Fetch')}</span>
            </button>
          </div>

          <datalist id={modelListId}>
            {pickerModels.map(m => (
              <option key={m.id} value={m.id}>
                {m.label !== m.id ? m.label : undefined}
              </option>
            ))}
          </datalist>

          {modelsError && <p className="ordisInlineNotice is-error">{modelsError}</p>}

          {modelPickerOpen && pickerModels.length > 0 && (
            <div className="ordisModelPopover" role="listbox" aria-label={L('选择模型', 'Select model')}>
              <div className="ordisModelSearchBar">
                <Search size={13} />
                <input
                  ref={filterInputRef}
                  type="text"
                  className="ordisModelSearchInput"
                  placeholder={L('搜索模型 ID 或名称…', 'Filter models…')}
                  value={modelFilter}
                  onChange={e => setModelFilter(e.target.value)}
                />
                {modelFilter && (
                  <button
                    type="button"
                    className="ordisMiniIconBtn"
                    aria-label={L('清空筛选', 'Clear filter')}
                    onClick={() => setModelFilter('')}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              <div className="ordisModelOptions">
                {filteredPickerModels.length === 0 ? (
                  <div className="ordisModelEmpty">
                    {L('无匹配项，可直接在上方输入任意模型 ID', 'No match; type any ID directly above.')}
                  </div>
                ) : (
                  filteredPickerModels.slice(0, 120).map(item => {
                    const selected = activeProfile.model.trim() === item.id;
                    const ctx = formatContextLen(item.contextLength);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        className={'ordisModelOption' + (selected ? ' is-selected' : '')}
                        onClick={() => {
                          handleConfigChange({ ...activeProfile, model: item.id });
                          setModelPickerOpen(false);
                        }}
                      >
                        <span className="ordisModelOptionMain">
                          <span className="ordisModelOptionId">{item.id}</span>
                          {item.label && item.label !== item.id && (
                            <span className="ordisModelOptionLabel">{item.label}</span>
                          )}
                        </span>
                        <span className="ordisModelOptionMeta">
                          {item.availability === 'available' && (
                            <span className="ordisStatusBadge is-mint">
                              {item.latencyMs
                                ? L(`可用 · ${item.latencyMs}ms`, `OK · ${item.latencyMs}ms`)
                                : L('可用', 'OK')}
                            </span>
                          )}
                          {item.availability === 'busy' && (
                            <span className="ordisStatusBadge is-gold">
                              {L('拥堵', 'Busy')}
                            </span>
                          )}
                          {item.ownedBy && <span className="ordisMicroTag">{item.ownedBy}</span>}
                          {ctx && <span className="ordisMicroTag">{ctx}</span>}
                          {selected && <Check size={13} className="ordisCyanIcon" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* API Key with System Env Auto-Detection */}
        <div className="ordisAiFieldBlock">
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">API Key</span>
            {hasDpapiKey ? (
              <span className="ordisStatusBadge is-mint">
                <ShieldCheck size={11} />
                {L('DPAPI 本地加密优先', 'DPAPI Encrypted')}
              </span>
            ) : envVarName ? (
              <span className="ordisStatusBadge is-cyan">
                <Terminal size={11} />
                {L(`已自动读取系统变量 ${envVarName}`, `Auto-loaded from ${envVarName}`)}
              </span>
            ) : isLocalEndpoint ? (
              <span className="ordisStatusBadge is-gold">{L('本地端点无需密钥', 'Optional for local')}</span>
            ) : !keyRequired ? (
              <span className="ordisStatusBadge is-gold">{L('密钥可选', 'Optional key')}</span>
            ) : (
              <span className="ordisStatusBadge is-muted">{L('尚未配置密钥', 'No key configured')}</span>
            )}
          </div>

          <div className="ordisAiInlineRow">
            <input
              type="password"
              className="ordisMonoInput"
              autoComplete="off"
              placeholder={
                hasDpapiKey
                  ? L('已加密保存 · 输入新密钥以覆盖', 'Saved securely · type to replace')
                  : envVarName
                    ? L(`已使用系统变量 ${envVarName} · 输入可覆盖保存`, `Using ${envVarName} · type to override`)
                    : isLocalEndpoint
                      ? L('可选（本地 Ollama / LM Studio 无需填写）', 'Optional for local endpoints')
                      : !keyRequired
                        ? L('可选（若自定义中转需要鉴权请填写 API Key）', 'Optional (enter API key if relay requires auth)')
                        : L('输入 API Key（sk-...）', 'Enter API Key (sk-...)')
              }
              value={inlineKey}
              onChange={e => setInlineKey(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && inlineKey.trim() && native && !keyBusy) {
                  e.preventDefault();
                  void handleSaveKey();
                }
              }}
            />
            {native && (
              <button
                type="button"
                className="ordisAiActionBtn is-cyan"
                disabled={keyBusy || !inlineKey.trim()}
                onClick={() => void handleSaveKey()}
              >
                {keyBusy ? <Loader2 size={13} className="ordisSpin" /> : <ShieldCheck size={13} />}
                <span>{L('保存', 'Save')}</span>
              </button>
            )}
            {native && hasDpapiKey && (
              <button
                type="button"
                className="ordisAiActionBtn is-crimson"
                disabled={keyBusy}
                onClick={() => void handleClearKey()}
              >
                <Trash2 size={13} />
                <span>{L('清除', 'Clear')}</span>
              </button>
            )}
          </div>

          <small className="ordisAiFieldNote">
            {hasDpapiKey && envVarName
              ? L(
                  `当前优先使用本地 DPAPI 密钥（已覆盖系统变量 ${envVarName}；清除本地密钥后将自动回退至系统变量）。`,
                  `DPAPI key takes precedence over system env ${envVarName}; clearing it falls back to the env var.`,
                )
              : !hasDpapiKey && envVarName
                ? L(
                    `系统变量 ${envVarName} 仅在本地 Rust 代理层读取并校验官方域名，不会向页面暴露明文。`,
                    `${envVarName} is resolved solely inside the local Rust proxy with official host binding—never exposed to UI.`,
                  )
                : envHints.length > 0 && keyRequired
                  ? L(
                      `支持直接保存至 Windows DPAPI，或配置系统环境变量 ${envHints.join(' / ')} 后自动读取。`,
                      `Save via Windows DPAPI, or set system env ${envHints.join(' / ')} for automatic pickup.`,
                    )
                  : !native
                    ? L(
                        '浏览器预览模式：密钥仅保留在当前会话内存中；桌面版支持 DPAPI 加密与系统环境变量自动读取。',
                        'Browser preview keeps keys in memory only; desktop supports DPAPI and system env auto-detection.',
                      )
                    : isLocalEndpoint
                      ? L(
                          '本地回环接口无需 API Key，可直接测试连接与对话。',
                          'Loopback endpoints do not require an API key.',
                        )
                      : !keyRequired
                        ? L(
                            '自定义端点密钥为可选项；若你的中转服务需要鉴权，请填入 API Key 并通过 Windows DPAPI 加密保存。',
                            'API key is optional for custom endpoints; if your relay requires authentication, save your key via Windows DPAPI.',
                          )
                        : L(
                            '请保存 API Key 至 Windows DPAPI 以启用对话与模型拉取。',
                            'Save an API key via Windows DPAPI to enable chat and model fetching.',
                          )}
          </small>
        </div>

        {/* Advanced Routing, Sampling & Cost Telemetry */}
        <details className="ordisWebSearchDetails" style={{ marginTop: 8 }}>
          <summary>
            <span className="ordisWebSearchSummaryLeft">
              <Zap size={14} />
              <strong>{L('容灾降级模型、采样参数与费用统计', 'Fallback Routing, Sampling & Cost Telemetry')}</strong>
              <small>
                {activeProfile.fallbackModelId
                  ? L(`降级: ${activeProfile.fallbackModelId}`, `Fallback: ${activeProfile.fallbackModelId}`)
                  : L('429/503 自动切换 · 缓存命中率', 'Auto-fallback on 429/503 · Prompt cache')}
              </small>
            </span>
            <ChevronDown size={14} className="ordisWebSearchChevron" aria-hidden="true" />
          </summary>

          <div className="ordisWebSearchBody">
            <div className="ordisAiRow2">
              <label className="ordisAiFieldBlock">
                <span className="ordisAiFieldLabel">
                  {L('容灾降级模型 ID（可选）', 'Fallback Model ID (Optional)')}
                </span>
                <input
                  type="text"
                  className="ordisMonoInput"
                  list={modelListId}
                  placeholder={L('主模型 429/503/配额不足时自动切换', 'Auto-route on 429/503/quota')}
                  value={activeProfile.fallbackModelId ?? ''}
                  onChange={e =>
                    handleConfigChange({
                      ...activeProfile,
                      fallbackModelId: e.target.value.trim() || undefined,
                    })
                  }
                />
              </label>

              <label className="ordisAiFieldBlock">
                <span className="ordisAiFieldLabel">
                  {L('轻量快速模型 ID（后台记忆沉淀）', 'Fast Model ID (Memory Consolidation)')}
                </span>
                <input
                  type="text"
                  className="ordisMonoInput"
                  list={modelListId}
                  placeholder={L('如 gpt-4.1-mini / gemini-2.5-flash-lite', 'e.g. gpt-4.1-mini / gemini-2.5-flash-lite')}
                  value={activeProfile.fastModelId ?? ''}
                  onChange={e =>
                    handleConfigChange({
                      ...activeProfile,
                      fastModelId: e.target.value.trim() || undefined,
                    })
                  }
                />
              </label>
            </div>

            <div className="ordisAiRow2">
              <label className="ordisAiFieldBlock">
                <div className="ordisAiFieldHead">
                  <span className="ordisAiFieldLabel">
                    {L('采样温度 (Temperature)', 'Temperature')}
                  </span>
                  <span className="ordisAiFieldHint">
                    {activeProfile.temperature !== undefined
                      ? activeProfile.temperature.toFixed(2)
                      : L('默认', 'Default')}
                  </span>
                </div>
                <div className="ordisAiInlineRow">
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.1}
                    aria-label={L('采样温度', 'Temperature')}
                    value={activeProfile.temperature ?? 0.7}
                    onChange={e =>
                      handleConfigChange({
                        ...activeProfile,
                        temperature: Number(e.target.value),
                      })
                    }
                    style={{ flex: 1 }}
                  />
                  {activeProfile.temperature !== undefined && (
                    <button
                      type="button"
                      className="ordisAiActionBtn"
                      onClick={() =>
                        handleConfigChange({
                          ...activeProfile,
                          temperature: undefined,
                        })
                      }
                    >
                      {L('重置', 'Reset')}
                    </button>
                  )}
                </div>
              </label>

              <div className="ordisAiFieldBlock">
                <span className="ordisAiFieldLabel">
                  {L('推理深度 (Reasoning Effort)', 'Reasoning Effort')}
                </span>
                <ThemeSelect
                  label={L('推理深度', 'Reasoning Effort')}
                  value={activeProfile.reasoningEffort ?? ''}
                  options={[
                    ['', L('默认（交由模型自动决定）', 'Default (Auto)')],
                    ['low', L('低（低延迟）', 'Low (Fast)')],
                    ['medium', L('中（均衡）', 'Medium (Balanced)')],
                    ['high', L('高（深度推演）', 'High (Deep)')],
                  ]}
                  onChange={value =>
                    handleConfigChange({
                      ...activeProfile,
                      reasoningEffort: (value || undefined) as AssistantReasoningEffort | undefined,
                    })
                  }
                />
              </div>
            </div>

            <label className="settingRow">
              <div>
                <span>{L('启用后台 LLM 语义记忆提炼', 'Enable Background LLM Semantic Memory')}</span>
                <small>
                  {L(
                    '在本地正则提取之外，异步调用轻量模型提炼隐含偏好与目标冲突（失败时自动无感回退）。',
                    'Runs async semantic extraction using the fast/main model after turns in addition to local regex (gracefully falls back on error).',
                  )}
                </small>
              </div>
              <input
                type="checkbox"
                role="switch"
                checked={activeProfile.semanticMemoryEnabled !== false}
                onChange={e =>
                  handleConfigChange({
                    ...activeProfile,
                    semanticMemoryEnabled: e.target.checked,
                  })
                }
              />
            </label>

            <div
              className="ordisAiFieldBlock"
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(15, 23, 42, 0.3)',
                border: '1px solid rgba(148, 163, 184, 0.16)',
              }}
            >
              <div className="ordisAiFieldHead">
                <span className="ordisAiFieldLabel">
                  {L('估算单价与累计缓存/费用遥测', 'Model Pricing & Cumulative Cache/Cost Telemetry')}
                </span>
                <button
                  type="button"
                  className="ordisAiActionBtn"
                  onClick={() => {
                    resetAssistantTelemetryStats();
                    setTelemetryStats(readAssistantTelemetryStats());
                  }}
                >
                  <RefreshCw size={11} />
                  <span>{L('清零统计', 'Reset Stats')}</span>
                </button>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                {activeModelPricing ? (
                  <span className="ordisStatusBadge is-cyan">
                    {L(
                      `参考价 /1M: 输入 $${activeModelPricing.input} · 缓存 $${activeModelPricing.cachedInput ?? activeModelPricing.input * 0.5} · 输出 $${activeModelPricing.output}`,
                      `Est. /1M: in $${activeModelPricing.input} · cached $${activeModelPricing.cachedInput ?? activeModelPricing.input * 0.5} · out $${activeModelPricing.output}`,
                    )}
                  </span>
                ) : (
                  <span className="ordisStatusBadge is-muted">
                    {L('当前模型无内置单价表（本地/自定义模型）', 'No built-in pricing for current model')}
                  </span>
                )}
                <span className="ordisStatusBadge">
                  {L(`累计对话 ${telemetryStats.turns} 轮`, `${telemetryStats.turns} turns`)}
                </span>
                {telemetryStats.inputTokens > 0 && (
                  <span className="ordisStatusBadge is-mint">
                    {L(
                      `缓存命中 ${Math.round((telemetryStats.cachedInputTokens / Math.max(1, telemetryStats.inputTokens)) * 100)}%`,
                      `Cache hit ${Math.round((telemetryStats.cachedInputTokens / Math.max(1, telemetryStats.inputTokens)) * 100)}%`,
                    )}
                  </span>
                )}
                <span className="ordisStatusBadge is-gold">
                  {L(
                    `估算累计费用 ${formatUsdCost(telemetryStats.estimatedCostUsd) ?? '$0.00'}`,
                    `Est. spend ${formatUsdCost(telemetryStats.estimatedCostUsd) ?? '$0.00'}`,
                  )}
                </span>
                {telemetryStats.fallbackCount > 0 && (
                  <span className="ordisStatusBadge is-cyan">
                    {L(`降级触发 ${telemetryStats.fallbackCount} 次`, `${telemetryStats.fallbackCount} fallbacks`)}
                  </span>
                )}
              </div>
            </div>
          </div>
        </details>
      </section>

      {/* 2. Ordis Persona (with Live Preview Card) & Diagnostics */}
      <section className="settingGroup ordisAiSettingsGroup">
        <h2>{L('回复风格与诊断', 'Voice & Diagnostics')}</h2>

        <div className="ordisPersonaChoiceRow" role="radiogroup" aria-label={L('回复风格', 'Ordis Voice')}>
          <button
            type="button"
            role="radio"
            aria-checked={configStore.persona === 'ordis'}
            className={'ordisPersonaChoiceCard' + (configStore.persona === 'ordis' ? ' is-active' : '')}
            onClick={() => handlePersonaChange('ordis')}
          >
            <strong>{L('中枢 Ordis', 'Cephalon Ordis')}</strong>
            <small>{L('自然还原飞船中枢语气与偶尔杂波吐槽，数据依旧精准', 'Authentic Cephalon tone with playful glitches & exact numbers')}</small>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={configStore.persona === 'concise'}
            className={'ordisPersonaChoiceCard' + (configStore.persona === 'concise' ? ' is-active' : '')}
            onClick={() => handlePersonaChange('concise')}
          >
            <strong>{L('极简精炼', 'Concise')}</strong>
            <small>{L('零寒暄直出结论、要点与数字，适合高频速查', 'Zero banter—direct conclusions, bullet points & numbers')}</small>
          </button>
        </div>

        {/* Live Persona Preview Card */}
        <div className="ordisPersonaPreviewCard" aria-live="polite">
          <div className="ordisPersonaPreviewAvatar" aria-hidden="true">
            <OrdisAvatar
              size={40}
              mood={configStore.persona === 'ordis' ? 'happy' : 'idle'}
              appearance={ordisAppearance}
              reduced={reduced}
            />
          </div>
          <div className="ordisPersonaPreviewBody">
            <div className="ordisPersonaPreviewMeta">
              <span className="ordisPersonaPreviewTag">
                {configStore.persona === 'ordis'
                  ? L('CEPHALON ORDIS · 风格预览', 'CEPHALON ORDIS · LIVE PREVIEW')
                  : L('CONCISE MODE · 风格预览', 'CONCISE MODE · LIVE PREVIEW')}
              </span>
              <span className="ordisPersonaPreviewPrompt">
                {L('问：仓库里的阿耶现在换什么最赚？', 'Q: Best Aya spend right now?')}
              </span>
            </div>
            <p className="ordisPersonaPreviewBubble">
              {configStore.persona === 'ordis'
                ? L(
                    '指挥官！Ordis 刚扫描完瓦奇娅的重生目录——把这 12 枚阿耶全换 Axi V10 组 4 人光辉车，期望约 460 白金，简直是——【疯狂敛财的艺术】——十分理性的资源配置！',
                    'Operator! Ordis scanned Varzia’s Resurgence stock—converting your 12 Aya into Axi V10 radshares yields ~460 Plat. Truly—[GLORIOUS PROFIT]—a prudent allocation!',
                  )
                : L(
                    '推荐优先兑换 Axi V10（4 人光辉期望 38.5p / 阿耶，12 阿耶约 462p），次选 Meso N16（27p / 阿耶）。直卖核桃收益低于光辉车约 42%。',
                    'Top pick: Axi V10 radshare (38.5p/Aya, ~462p for 12 Aya). Runner-up: Meso N16 (27p/Aya). Direct relic sales trail radshares by ~42%.',
                  )}
            </p>
          </div>
        </div>

        <label className="settingRow">
          <div>
            <span>{L('展开显示工具 Trace 与 Token 明细', 'Show tool Trace & Token usage')}</span>
            <small>
              {L(
                '在每轮回答下方展示本地引擎调用耗时、参数裁剪和 Token 统计，便于排查模型行为。',
                'Display local tool execution latencies, payload compaction, and token metrics below each turn.',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            checked={configStore.showDeveloperTrace}
            onChange={e => handleTraceChange(e.target.checked)}
          />
        </label>
      </section>

      {/* 3. Web Search & Build Sources */}
      <section className="settingGroup ordisAiSettingsGroup">
        <details className="ordisWebSearchDetails">
          <summary>
            <span className="ordisWebSearchSummaryLeft">
              <Globe size={14} />
              <strong>{L('联网搜索与配卡源', 'Web Search & Build Sources')}</strong>
              <small>{L('默认免 Key · 自动继承系统代理', 'Key-free default · System proxy')}</small>
            </span>
            <ChevronDown size={14} className="ordisWebSearchChevron" aria-hidden="true" />
          </summary>

          <div className="ordisWebSearchBody">
            <label className="settingRow">
              <div>
                <span>{L('启用 Ordis 联网检索最新配卡与攻略', 'Enable Ordis web search')}</span>
                <small>
                  {L(
                    '默认使用灰机 / 官方 Wiki、r/Warframe 与 B 站公开源，无需额外密钥。',
                    'Uses built-in Huiji/Official Wiki, r/Warframe & public sources with zero extra keys.',
                  )}
                </small>
              </div>
              <input
                type="checkbox"
                role="switch"
                checked={wsConfig.enabled}
                onChange={e => updateWsConfig({ ...wsConfig, enabled: e.target.checked })}
              />
            </label>

            <label className="ordisAiFieldBlock">
              <span className="ordisAiFieldLabel">
                {L('可选：共享 / 自托管搜索中转地址', 'Optional: Shared / Self-Hosted Relay URL')}
              </span>
              <input
                type="url"
                className="ordisMonoInput"
                placeholder="https://search.example.com (services/ordis-search)"
                value={wsConfig.relayUrl}
                onChange={e => updateWsConfig({ ...wsConfig, relayUrl: e.target.value })}
              />
            </label>

            <div className="ordisAiRow2">
              <div className="ordisAiFieldBlock">
                <span className="ordisAiFieldLabel">
                  {L('进阶：自备搜索引擎（可选）', 'Advanced: BYO Search Engine')}
                </span>
                <ThemeSelect
                  label={L('自备搜索引擎', 'BYO Search Engine')}
                  value={wsConfig.advancedProvider}
                  options={WEB_SEARCH_ADVANCED_PROVIDERS.map(
                    p => [p.id, en ? p.nameEn : p.nameZh] as const,
                  )}
                  onChange={value => {
                    updateWsConfig({
                      ...wsConfig,
                      advancedProvider: value as WebSearchAdvancedProviderId,
                    });
                    setWsInlineKey('');
                  }}
                />
              </div>

              {wsConfig.advancedProvider === 'searxng' && (
                <label className="ordisAiFieldBlock">
                  <span className="ordisAiFieldLabel">SearXNG URL</span>
                  <input
                    type="url"
                    className="ordisMonoInput"
                    placeholder="http://127.0.0.1:8080"
                    value={wsConfig.searxngUrl}
                    onChange={e => updateWsConfig({ ...wsConfig, searxngUrl: e.target.value })}
                  />
                </label>
              )}

              {wsConfig.advancedProvider !== 'none' && wsConfig.advancedProvider !== 'searxng' && (
                <div className="ordisAiFieldBlock">
                  <span className="ordisAiFieldLabel">
                    {L('搜索 API Key（DPAPI 加密）', 'Search API Key (DPAPI)')}
                  </span>
                  <div className="ordisAiInlineRow">
                    <input
                      type="password"
                      className="ordisMonoInput"
                      placeholder={
                        wsSavedProviders.includes(wsConfig.advancedProvider)
                          ? L('已加密保存 · 输入覆盖', 'Saved · type to replace')
                          : L('输入搜索 API Key', 'Enter Search API Key')
                      }
                      value={wsInlineKey}
                      onChange={e => setWsInlineKey(e.target.value)}
                    />
                    {native && (
                      <button
                        type="button"
                        className="ordisAiActionBtn is-cyan"
                        disabled={wsKeyBusy || !wsInlineKey.trim()}
                        onClick={() => void handleSaveWsKey()}
                      >
                        {L('保存', 'Save')}
                      </button>
                    )}
                    {native && wsSavedProviders.includes(wsConfig.advancedProvider) && (
                      <button
                        type="button"
                        className="ordisAiActionBtn is-crimson"
                        disabled={wsKeyBusy}
                        onClick={() => void handleClearWsKey()}
                      >
                        {L('清除', 'Clear')}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="ordisWebSearchFooter">
              <button
                type="button"
                className="ordisAiActionBtn"
                disabled={wsTestBusy}
                onClick={() => void handleTestWebSearch()}
              >
                {wsTestBusy ? <Loader2 size={12} className="ordisSpin" /> : <Globe size={12} />}
                <span>{L('检测联网源连通性', 'Test Search Connectivity')}</span>
              </button>
              {wsReport && (
                <span className="ordisAiFieldHint">
                  {L('国内源', 'Domestic')}: {wsReport.domesticOk ? '✓' : '✗'} ·{' '}
                  {L('海外源', 'Intl')}: {wsReport.internationalOk ? '✓' : '✗'}
                </span>
              )}
              {wsConfig.relayUrl.trim() && relayHealth && (
                <span className={`ordisStatusBadge ${relayHealth.ok ? 'is-mint' : 'is-crimson'}`}>
                  Relay: {relayHealth.ok ? `✓ ${relayHealth.provider ?? ''}` : '✗'}
                </span>
              )}
              {wsNotice && <span className="ordisAiFieldHint">{wsNotice}</span>}
            </div>
          </div>
        </details>
      </section>

      {/* 4. Long-Term Memory, Learned Habits & Emotional State */}
      <section
        className="settingGroup ordisAiSettingsGroup"
        aria-label={L('长期记忆与习惯画像', 'Long-Term Memory & Learned Habits')}
      >
        <div className="settingsSectionHeader">
          <div>
            <h2>{L('长期记忆与习惯画像', 'Long-Term Memory & Learned Habits')}</h2>
            <small className="ordisAiFieldHint">
              {L(
                '自动沉淀偏好与目标、冲突自动合并更新、零 Token 本地习惯画像（按当前账号隔离持久化）。',
                'Auto-learns preferences & goals with conflict consolidation and a zero-token local habit profile (isolated per account).',
              )}
            </small>
          </div>
          <span className="ordisStatusBadge is-cyan">
            Lv.{resolveAffinityTier(emotionState.affinity).tier}{' '}
            {en
              ? resolveAffinityTier(emotionState.affinity).labelEn
              : resolveAffinityTier(emotionState.affinity).labelZh}
          </span>
        </div>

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
            <span>{L('自动语义记忆提炼', 'Automatic Semantic Memory Consolidation')}</span>
            <small>
              {L(
                '默认在配置 API Key 后于后台自动执行语义冲突消解与记忆提炼，关闭后仅使用零 Token 本地规则提取。',
                'Automatically refines preferences and resolves conflicts in the background when an API key is configured; disable for local-only rules.',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            aria-label={L('自动语义记忆提炼', 'Automatic Semantic Memory Consolidation')}
            checked={activeProfile.semanticMemoryEnabled !== false}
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

        <div className="ordisAiRow2">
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
                value={activeProfile.embeddingModelId ?? ''}
                onChange={e =>
                  handleConfigChange({
                    ...activeProfile,
                    embeddingModelId: e.target.value || undefined,
                  })
                }
              />
            </label>
          )}
        </div>

        {/* Zero-Token Local Habit Profile Preview */}
        <div
          className="ordisAiFieldBlock"
          style={{
            padding: '10px 12px',
            borderRadius: 10,
            background: 'rgba(15, 23, 42, 0.32)',
            border: '1px solid rgba(56, 217, 255, 0.18)',
          }}
        >
          <div className="ordisAiFieldHead">
            <span
              className="ordisAiFieldLabel"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <Sparkles size={13} />
              <span>{L('零 Token 本地习惯画像（只读预览）', 'Zero-Token Local Habit Profile (Read-Only)')}</span>
            </span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="ordisStatusBadge is-mint">
                {L(`${habitProfile.charCount}/320 字符 · 0 Token`, `${habitProfile.charCount}/320 chars · 0 LLM tokens`)}
              </span>
              <button
                type="button"
                className="ordisAiActionBtn"
                disabled={habitRefreshing}
                onClick={() => void reloadHabitProfile()}
              >
                {habitRefreshing ? <Loader2 size={12} className="ordisSpin" /> : <RefreshCw size={12} />}
                <span>{L('刷新画像', 'Refresh')}</span>
              </button>
            </div>
          </div>

          {habitProfile.signals.length === 0 ? (
            <p className="ordisAiFieldHint" style={{ margin: '4px 0 0' }}>
              {L(
                '当前账号暂无足够本地遥测数据。随着记账交易、保存配卡、活跃待办、收藏和对话积累，Ordis 会在本地免费提炼你的习惯画像。',
                'Not enough local telemetry yet. As trades, saved loadouts, active todos, favorites, and queries accumulate, Ordis synthesizes your habit profile locally at zero token cost.',
              )}
            </p>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                {habitProfile.signals.map(sig => (
                  <span key={sig.key} className="ordisStatusBadge is-cyan">
                    {en ? sig.labelEn : sig.labelZh}
                  </span>
                ))}
              </div>
              {habitProfile.promptBlock && (
                <pre
                  aria-label={L('注入提示词的习惯画像预览', 'Injected habit profile prompt preview')}
                  style={{
                    margin: '6px 0 0',
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'rgba(2, 6, 23, 0.45)',
                    border: '1px solid rgba(148, 163, 184, 0.14)',
                    fontSize: 11.5,
                    lineHeight: 1.45,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                    color: 'var(--color-navigation-hover, #cbd5e1)',
                  }}
                >
                  {habitProfile.promptBlock}
                </pre>
              )}
            </>
          )}
        </div>

        <div className="ordisAiRow2">
          <div className="ordisAiFieldBlock">
            <span className="ordisAiFieldLabel">
              {L('当前羁绊与情感状态', 'Bond Affinity & Mood')}
            </span>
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
            <div style={{ marginTop: 6, height: 6, borderRadius: 999, background: 'rgba(148,163,184,0.2)', overflow: 'hidden' }}>
              <div
                style={{
                  width: `${Math.min(100, Math.max(0, (emotionState.affinity / 1000) * 100))}%`,
                  height: '100%',
                  background: 'linear-gradient(90deg, #22d3ee, #34d399)',
                }}
              />
            </div>
            <div className="ordisAiInlineRow" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="ordisAiActionBtn is-crimson"
                disabled={memoryBusy}
                onClick={() => void handleResetEmotion()}
              >
                <RefreshCw size={12} />
                <span>{L('重置情感状态', 'Reset Emotion State')}</span>
              </button>
            </div>
          </div>

          <div className="ordisAiFieldBlock">
            <span className="ordisAiFieldLabel">
              {L('Ordis 【人格故障闪烁】台词风格', 'Ordis Glitch Persona Intensity')}
            </span>
            <div
              style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}
              role="radiogroup"
              aria-label={L('Ordis 人格故障闪烁强度', 'Ordis Glitch Intensity')}
            >
              {(
                [
                  ['classic', L('经典裂变（原汁原味）', 'Classic (Authentic)')],
                  ['subtle', L('轻度偶尔闪烁', 'Subtle')],
                  ['off', L('关闭裂变（温和纯助手）', 'Off')],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={emotionState.glitchIntensity === value}
                  className={`ordisProviderChip${emotionState.glitchIntensity === value ? ' is-active' : ''}`}
                  onClick={() => void handleGlitchIntensityChange(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="ordisAiFieldBlock" style={{ marginTop: 6 }}>
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">
              {L(`长期记忆库 (${memories.length} 条)`, `Long-Term Memories (${memories.length})`)}
            </span>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`ordisAiActionBtn${showSupersededMemories ? ' is-cyan' : ''}`}
                disabled={memoryBusy}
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
                {reflectionBusy ? <Loader2 size={12} className="ordisSpin" /> : <Sparkles size={12} />}
                <span>{L('执行休眠期记忆整理', 'Run Sleep-Time Reflection')}</span>
              </button>
              {autoLearnedCount > 0 && (
                <button
                  type="button"
                  className="ordisAiActionBtn"
                  disabled={memoryBusy}
                  onClick={() => void handleClearAutoMemories()}
                >
                  <Trash2 size={12} />
                  <span>{L(`清空自动学习 (${autoLearnedCount})`, `Clear Auto-Learned (${autoLearnedCount})`)}</span>
                </button>
              )}
              {memories.length > 0 && (
                <button
                  type="button"
                  className="ordisAiActionBtn is-crimson"
                  disabled={memoryBusy}
                  onClick={() => void handleClearMemories()}
                >
                  <Trash2 size={12} />
                  <span>{L('清空全部', 'Clear All')}</span>
                </button>
              )}
            </div>
          </div>

          {(reflectionResult || lastShipLog) && (
            <div
              style={{
                marginTop: 6,
                marginBottom: 4,
                padding: '8px 10px',
                borderRadius: 8,
                background: 'rgba(15, 23, 42, 0.36)',
                border: '1px solid rgba(56, 217, 255, 0.22)',
              }}
            >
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
              <ul style={{ margin: '6px 0 0', paddingLeft: 16, fontSize: 12, lineHeight: 1.45 }}>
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
            <p role="alert" className="ordisInlineNotice is-error" style={{ marginBottom: 4 }}>
              {memoryError}
            </p>
          )}

          <div className="ordisAiInlineRow">
            <select
              className="ordisMonoInput"
              style={{ maxWidth: 132 }}
              aria-label={L('记忆分类', 'Memory category')}
              value={newMemoryCategory}
              onChange={e => setNewMemoryCategory(e.target.value as OrdisMemoryCategory)}
            >
              {ORDIS_MEMORY_CATEGORIES.map(cat => (
                <option key={cat} value={cat}>
                  {formatMemoryCategoryLabel(cat)}
                </option>
              ))}
            </select>
            <input
              type="text"
              className="ordisMonoInput"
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
            <p className="ordisAiFieldHint" style={{ marginTop: 6 }}>
              {L(
                '暂无持久记忆。开启自动沉淀后 Ordis 会在对话中自动记录偏好，也可以在此手动添加。',
                'No saved memories yet. With Auto-Learn enabled Ordis learns preferences from chat, or add one manually above.',
              )}
            </p>
          ) : (
            <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'grid', gap: 6 }}>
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
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '7px 10px',
                      borderRadius: 8,
                      background: 'rgba(15, 23, 42, 0.35)',
                      opacity: expired ? 0.65 : 1,
                      border: entry.pinned
                        ? '1px solid rgba(56, 217, 255, 0.34)'
                        : '1px solid rgba(148, 163, 184, 0.16)',
                      flexWrap: 'wrap',
                    }}
                  >
                    {isEditing ? (
                      <div className="ordisAiInlineRow" style={{ flex: 1, minWidth: 220 }}>
                        <select
                          className="ordisMonoInput"
                          style={{ maxWidth: 118 }}
                          aria-label={L('编辑记忆分类', 'Edit memory category')}
                          value={editingMemoryCategory}
                          onChange={e => setEditingMemoryCategory(e.target.value as OrdisMemoryCategory)}
                        >
                          {ORDIS_MEMORY_CATEGORIES.map(cat => (
                            <option key={cat} value={cat}>
                              {formatMemoryCategoryLabel(cat)}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          className="ordisMonoInput"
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
                          <Check size={12} />
                          <span>{L('保存', 'Save')}</span>
                        </button>
                        <button
                          type="button"
                          className="ordisAiActionBtn"
                          disabled={memoryBusy}
                          aria-label={L('取消编辑', 'Cancel edit')}
                          onClick={handleCancelEditMemory}
                        >
                          <X size={12} />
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
                            <Pin size={12} />
                            <span>{entry.pinned ? L('已置顶', 'Pinned') : L('置顶', 'Pin')}</span>
                          </button>
                          <button
                            type="button"
                            className="ordisAiActionBtn"
                            disabled={memoryBusy}
                            aria-label={L('编辑记忆', 'Edit memory')}
                            onClick={() => handleStartEditMemory(entry)}
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            type="button"
                            className="ordisAiActionBtn is-crimson"
                            disabled={memoryBusy}
                            aria-label={L('删除记忆', 'Delete memory')}
                            onClick={() => void handleDeleteMemory(entry.id)}
                          >
                            <Trash2 size={12} />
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

      <section className="settingsCard ordisAiCard" aria-label={L('主动陪伴与长期目标', 'Proactive Autonomy & Persistent Goals')}>
        <div className="ordisAiHeader">
          <div className="ordisAiHeaderTitle">
            <span className="ordisAiHeaderIcon" aria-hidden="true">
              <Zap size={16} />
            </span>
            <div>
              <h3>{L('主动陪伴与长期目标', 'Proactive Autonomy & Persistent Goals')}</h3>
              <p>
                {L(
                  '结合任务阶段与全屏打扰门控主动播报目标达成、仲裁里程碑与私聊参考；可在对话中让 Ordis 自动创建或管理追踪目标。',
                  'Context-aware proactive Inner Monologue gated by game mission phase and exclusive fullscreen status, plus persistent cross-session goals.',
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="ordisAiActionBtn"
            disabled={goalsBusy}
            onClick={() => void reloadGoals()}
          >
            <RefreshCw size={12} />
            <span>{L('刷新目标', 'Refresh Goals')}</span>
          </button>
        </div>

        <label className="settingRow">
          <div>
            <span>{L('启用 LLM 主动内心独白', 'LLM-Powered Proactive Inner Monologue')}</span>
            <small>
              {L(
                '默认关闭。开启后，在目标触发或重要里程碑时会优先使用轻量快模型（限 120 Token、8 秒超时）生成个性化 Ordis 主动台词，离线或失败时自动回退零 Token 本地台词；关闭时完全零 Token 消耗。',
                'Off by default. When enabled, goal hits and key milestones use your fast/active model (capped at 120 tokens, 8s timeout) to craft bespoke Ordis lines, failing closed to zero-token local lines offline. Consumes small LLM tokens per trigger.',
              )}
            </small>
          </div>
          <input
            type="checkbox"
            role="switch"
            aria-label={L('启用 LLM 主动内心独白', 'LLM-Powered Proactive Inner Monologue')}
            checked={activeProfile.proactiveLlmEnabled === true}
            onChange={e =>
              handleConfigChange({
                ...activeProfile,
                proactiveLlmEnabled: e.target.checked,
              })
            }
          />
        </label>

        <div className="ordisAiFieldBlock" style={{ marginTop: 10 }}>
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">
              <ShieldCheck size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
              {L('隐私与看屏授权（Agentic Vision Consent）', 'Privacy & Vision Consent (Agentic Screen Inspection)')}
            </span>
          </div>
          <ThemeSelect
            label={L('隐私与看屏授权', 'Agentic Vision Consent')}
            value={activeProfile.agenticVisionConsent ?? 'off'}
            options={[
              ['off', L('关闭（默认 · 禁止 AI 主动截屏）', 'Off (Default · Block agentic screen capture)')],
              [
                'warframe_only',
                L('仅允许 Warframe 窗口（推荐 · 仅抓取游戏画面）', 'Warframe Window Only (Recommended)'),
              ],
              [
                'active_window',
                L('允许前景窗口（跳过 TennoLedger，抓取当前活动窗口）', 'Active Foreground Window (Skips TennoLedger)'),
              ],
            ]}
            onChange={value => {
              const nextConsent = value as AgenticVisionConsent;
              handleConfigChange({
                ...activeProfile,
                agenticVisionConsent: nextConsent,
              });
              if (native) {
                const rustConsent =
                  nextConsent === 'active_window' ? 'active_foreground' : nextConsent;
                void invoke('set_vision_consent', { consent: rustConsent }).catch(() => {});
              }
            }}
          />
          <p className="ordisAiFieldHint" style={{ margin: '5px 0 0' }}>
            {L(
              '严格最小权限原则：默认完全关闭。仅当您手动授权后，Ordis 才可在对话中调用 inspect_game_screen 读取当前画面；绝不会在后台静默录屏，也不会采集窗口标题隐私。',
              'Fail-closed privacy guard: disabled by default. Ordis can only invoke inspect_game_screen when explicitly authorized here; no background screen recording and no raw window title capture.',
            )}
          </p>
        </div>

        <div className="ordisAiFieldBlock" style={{ marginTop: 8 }}>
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
            <p className="ordisAiFieldHint" style={{ margin: '4px 0 0' }}>
              {L(
                '当前账号暂无长期追踪目标。您可以直接对 Ordis 说「帮我盯着 Wisp Prime 套装，跌到 70p 以下提醒我」来创建。',
                'No persistent goals yet. Ask Ordis to watch a WFM price threshold, track Prime parts, or follow a Mastery Rank milestone.',
              )}
            </p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: '6px 0 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {goals.map(goal => (
                <li
                  key={goal.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 8,
                    background: 'rgba(15, 23, 42, 0.34)',
                    border: '1px solid rgba(148, 163, 184, 0.16)',
                    flexWrap: 'wrap',
                  }}
                >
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
                      <Check size={12} />
                      <span>
                        {goal.status === 'completed' ? L('恢复', 'Reopen') : L('完成', 'Complete')}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="ordisAiActionBtn is-crimson"
                      disabled={goalsBusy}
                      aria-label={L('删除目标', 'Delete goal')}
                      onClick={() => void handleDeleteGoal(goal.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section
        className="settingsCard ordisAiCard"
        aria-label={L('双向 MCP 生态（对外服务 & 外部工具）', 'Bidirectional MCP Ecosystem (Local Server & External Tools)')}
      >
        <div className="ordisAiHeader">
          <div className="ordisAiHeaderTitle">
            <span className="ordisAiHeaderIcon" aria-hidden="true">
              <Plug size={16} />
            </span>
            <div>
              <h3>{L('双向 MCP 生态（对外服务 & 外部工具）', 'Bidirectional MCP Ecosystem (Local Server & External Tools)')}</h3>
              <p>
                {L(
                  '对外以只读本地 MCP Server 暴露 TennoLedger 能力给外部客户端，同时按最小权限接入受信任的外部 MCP 只读工具（带防注入隔离）。',
                  'Expose TennoLedger read-only capabilities via a local MCP server while mounting external read-only MCP tools inside an untrusted-data sandbox.',
                )}
              </p>
            </div>
          </div>
          <span className={`ordisStatusBadge ${mcpStatus.running ? 'is-mint' : 'is-muted'}`}>
            {mcpStatus.running ? L('服务运行中', 'Server Running') : L('服务已停止', 'Server Stopped')}
          </span>
        </div>

        {mcpNotice && (
          <p
            role={mcpNotice.tone === 'error' ? 'alert' : 'status'}
            className={`ordisInlineNotice ${mcpNotice.tone === 'error' ? 'is-error' : mcpNotice.tone === 'ok' ? 'is-ok' : ''}`}
            style={{ marginBottom: 8 }}
          >
            {mcpNotice.text}
          </p>
        )}

        <div className="ordisAiFieldBlock">
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">
              <Server size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
              {L('本地只读 MCP Server', 'Local Read-Only MCP Server')}
            </span>
            <span className="ordisStatusBadge is-cyan">
              {L(
                `本地直连只读工具 ${mcpStatus.running ? mcpStatus.toolCount : 6} 个`,
                `${mcpStatus.running ? mcpStatus.toolCount : 6} local read-only tools`,
              )}
            </span>
          </div>

          <div className="ordisAiInlineRow" style={{ flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
              <span>{L('监听端口', 'Port')}</span>
              <input
                type="number"
                min={1024}
                max={65535}
                className="ordisMonoInput"
                style={{ width: 108 }}
                aria-label={L('本地 MCP 服务端口', 'Local MCP server port')}
                value={mcpPortInput}
                disabled={mcpStatus.running || mcpServerBusy || !native}
                onChange={e => setMcpPortInput(e.target.value)}
              />
            </label>
            <button
              type="button"
              className={`ordisAiActionBtn ${mcpStatus.running ? 'is-crimson' : 'is-cyan'}`}
              disabled={mcpServerBusy || !native}
              onClick={() => void handleToggleLocalMcpServer()}
            >
              {mcpServerBusy ? (
                <Loader2 size={12} className="spin" />
              ) : mcpStatus.running ? (
                <Square size={12} />
              ) : (
                <Play size={12} />
              )}
              <span>
                {mcpStatus.running
                  ? L('停止本地 MCP', 'Stop Local MCP')
                  : L('启动本地 MCP', 'Start Local MCP')}
              </span>
            </button>
            <button
              type="button"
              className="ordisAiActionBtn"
              disabled={!mcpStatus.running || !native}
              onClick={() => void handleCopyLocalMcpConfig()}
            >
              {mcpCopied ? <Check size={12} /> : <Copy size={12} />}
              <span>
                {mcpCopied
                  ? L('已复制配置', 'Config Copied')
                  : L('复制客户端连接配置', 'Copy Client Config')}
              </span>
            </button>
          </div>

          <p className="ordisAiFieldHint" style={{ marginTop: 6 }}>
            {mcpStatus.running
              ? L(
                  `监听地址：${mcpStatus.url} · 鉴权预览：${mcpStatus.authHeaderPreview || 'Bearer ***'}（仅绑定 127.0.0.1，仅开放 readOnlyHint 工具）`,
                  `Listening on ${mcpStatus.url} · Auth preview: ${mcpStatus.authHeaderPreview || 'Bearer ***'} (127.0.0.1 loopback only, readOnlyHint tools only)`,
                )
              : L(
                  '仅绑定本机回环 127.0.0.1 并生成随机 Bearer Token；仅导出只读能力，绝不开放写操作给外部 MCP 客户端。',
                  'Binds strictly to 127.0.0.1 with a random Bearer token and exposes read-only capabilities only.',
                )}
          </p>
        </div>

        <div className="ordisAiFieldBlock" style={{ marginTop: 10 }}>
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">
              <Globe size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
              {L(`外部 MCP 服务器 (${mcpServers.length})`, `External MCP Servers (${mcpServers.length})`)}
            </span>
          </div>

          <div className="ordisAiInlineRow" style={{ flexWrap: 'wrap' }}>
            <input
              type="text"
              className="ordisMonoInput"
              style={{ flex: '1 1 140px', minWidth: 140 }}
              aria-label={L('外部 MCP 名称', 'External MCP server name')}
              placeholder={L('名称（如 Wiki MCP）', 'Name (e.g. Wiki MCP)')}
              value={newMcpName}
              onChange={e => setNewMcpName(e.target.value)}
            />
            <input
              type="url"
              className="ordisMonoInput"
              style={{ flex: '2 1 220px', minWidth: 200 }}
              aria-label={L('外部 MCP 地址', 'External MCP server URL')}
              placeholder="https://mcp.example.com/mcp"
              value={newMcpUrl}
              onChange={e => setNewMcpUrl(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddExternalMcpServer();
                }
              }}
            />
            <button
              type="button"
              className="ordisAiActionBtn is-cyan"
              disabled={!newMcpName.trim() || !newMcpUrl.trim()}
              onClick={handleAddExternalMcpServer}
            >
              <Plus size={12} />
              <span>{L('添加', 'Add')}</span>
            </button>
          </div>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              marginTop: 6,
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={newMcpAllowRead}
              onChange={e => setNewMcpAllowRead(e.target.checked)}
            />
            <span>
              {L(
                '允许直接调用只读工具（仅 readOnlyHint=true 且非破坏性工具会挂载，返回内容自动进入防注入沙箱）',
                'Allow direct read-only tools (only readOnlyHint=true non-destructive tools mount; outputs are sandboxed)',
              )}
            </span>
          </label>

          {mcpServers.length === 0 ? (
            <p className="ordisAiFieldHint" style={{ marginTop: 6 }}>
              {L(
                '尚未配置外部 MCP 服务器。添加后可探测工具列表，远程地址须使用 HTTPS，本地回环允许 HTTP。',
                'No external MCP servers configured yet. Remote endpoints require HTTPS; loopback allows HTTP.',
              )}
            </p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'grid', gap: 6 }}>
              {mcpServers.map(server => {
                const isDiscovering = discoveringServerId === server.id;
                const readTools = server.discoveredTools.filter(
                  t => classifyExternalMcpSafetyTier(t, server.allowDirectRead) === 'read',
                );
                return (
                  <li
                    key={server.id}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: 'rgba(15, 23, 42, 0.34)',
                      border: server.enabled
                        ? '1px solid rgba(56, 217, 255, 0.28)'
                        : '1px solid rgba(148, 163, 184, 0.16)',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <input
                          type="checkbox"
                          role="switch"
                          aria-label={L(`启用 ${server.name}`, `Enable ${server.name}`)}
                          checked={server.enabled}
                          onChange={e => handleToggleExternalMcpEnabled(server.id, e.target.checked)}
                        />
                        <strong style={{ fontSize: 12.5 }}>{server.name}</strong>
                        <code style={{ fontSize: 11.5, opacity: 0.85 }}>{server.url}</code>
                        <span className="ordisStatusBadge is-cyan">
                          {L(
                            `已发现 ${server.discoveredTools.length} · 挂载 ${readTools.length}`,
                            `${server.discoveredTools.length} discovered · ${readTools.length} mounted`,
                          )}
                        </span>
                      </div>

                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11.5 }}>
                          <input
                            type="checkbox"
                            checked={server.allowDirectRead}
                            onChange={e =>
                              handleToggleExternalMcpDirectRead(server.id, e.target.checked)
                            }
                          />
                          <span>{L('只读直执', 'Direct Read')}</span>
                        </label>
                        <button
                          type="button"
                          className="ordisAiActionBtn"
                          disabled={isDiscovering || !native}
                          onClick={() => void handleDiscoverExternalMcpServer(server.id)}
                        >
                          {isDiscovering ? (
                            <Loader2 size={12} className="spin" />
                          ) : (
                            <Search size={12} />
                          )}
                          <span>{L('探测工具', 'Discover Tools')}</span>
                        </button>
                        <button
                          type="button"
                          className="ordisAiActionBtn is-crimson"
                          aria-label={L(`删除 ${server.name}`, `Delete ${server.name}`)}
                          onClick={() => handleDeleteExternalMcpServer(server.id)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

                    {server.discoveredTools.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                        {server.discoveredTools.map(tool => {
                          const tier = classifyExternalMcpSafetyTier(tool, server.allowDirectRead);
                          return (
                            <span
                              key={tool.name}
                              className={`ordisStatusBadge ${tier === 'read' ? 'is-mint' : 'is-muted'}`}
                              title={tool.description || tool.name}
                            >
                              {tool.name} ({tier === 'read' ? L('只读', 'read') : L('未挂载·仅限只读', 'not mounted · read-only only')})
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </>
  );
}
