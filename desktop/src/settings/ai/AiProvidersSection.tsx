import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { useTranslation } from 'react-i18next';
import { native } from '../../api';
import {
  fetchProviderModels,
  readAssistantTelemetryStats,
  resetAssistantTelemetryStats,
  testAssistantConnection,
  type AssistantCumulativeTelemetryStats,
} from '../../assistantClient';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  ASSISTANT_PROTOCOLS,
  ASSISTANT_PROVIDER_PRESETS,
  ASSISTANT_PROXY_MODES,
  buildCustomRelaySwitchPatch,
  formatUsdCost,
  getActiveAssistantProfile,
  getAssistantPreset,
  getOfficialPresetHostWarning,
  getProviderEnvVarHints,
  isLoopbackBaseUrl,
  isOrdisAiReady,
  isPrivateLanBaseUrl,
  lookupModelPricingPerMillion,
  parseStoredAssistantConfigStore,
  serializeAssistantConfig,
  serializeAssistantConfigStore,
  switchActiveAssistantProfile,
  updateActiveAssistantProfile,
  updateProfileCapabilities,
  validateAssistantBaseUrl,
  validateAssistantConfig,
  validateAssistantProxyUrl,
  type AssistantConfig,
  type AssistantConfigStoreV2,
  type AssistantPresetId,
  type AssistantProtocol,
  type AssistantProxyMode,
  type AssistantReasoningEffort,
  type AssistantRemoteModel,
} from '../../assistantConfigModel';
import {
  clearAssistantApiKey,
  clearAssistantProfileKey,
  listEnvAssistantKeyProfiles,
  listSavedAssistantKeyProfiles,
  migrateLegacyAssistantKey,
  saveAssistantProfileKey,
} from '../../assistantKeyProfiles';
import { classifyAssistantError, isAbortError } from '../../assistant/errorModel';
import type { AssistantPersona } from '../../assistant/promptModel';
import {
  WEB_SEARCH_ADVANCED_PROVIDERS,
  type WebSearchAdvancedProviderId,
  type WebSearchConfig,
} from '../../assistant/webSearchModel';
import {
  clearWebSearchProviderKey,
  listSavedWebSearchProviders,
  loadStoredWebSearchConfig,
  saveStoredWebSearchConfig,
  saveWebSearchProviderKey,
  testWebSearchConnectivity,
  type WebSearchConnectivityReport,
} from '../../assistant/webSearchRuntime';
import {
  loadOrdisEmotionState,
  saveOrdisEmotionState,
  subscribeOrdisMemoryAndEmotion,
} from '../../assistant/memoryRuntime';
import {
  defaultOrdisEmotionState,
  type OrdisEmotionState,
  type OrdisGlitchIntensity,
} from '../../ordisEmotionModel';
import { useAccounts } from '../../AccountProvider';
import { useMotion } from '../../MotionProvider';
import { OrdisStyleBookPanel } from '../../OrdisStyleBookPanel';
import { useDesktopEnvironmentPrefs } from '../../useDesktopEnvironmentPrefs';
import { useOrdisAppearance } from '../../useOrdisAppearance';
import ModelPickerSelect from '../../ModelPickerSelect';
import OrdisAvatar from '../../OrdisAvatar';
import ThemeSelect from '../../ThemeSelect';

type NoticeState = {
  tone: 'neutral' | 'ok' | 'error';
  text: string;
};

type SettingsModelsCacheEntry = {
  models: AssistantRemoteModel[];
  fetchedAt: number;
};

const LOCAL_MODELS_CACHE_TTL_MS = 30_000;
const URL_DRAFT_DEBOUNCE_MS = 400;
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
    // ignore non-browser env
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
    // ignore storage quota errors
  }
  notifyConfigUpdated();
}

function modelCacheKey(
  protocol: AssistantProtocol,
  baseUrl: string,
  allowPrivateNetwork = false,
): string | null {
  const checked = validateAssistantBaseUrl(baseUrl, { allowPrivateNetwork, protocol });
  if (!checked.ok) return null;
  return `${protocol}|${checked.normalizedUrl}`;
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

export default function AiProvidersSection() {
  const { i18n } = useTranslation();
  const { reduced } = useMotion();
  const [ordisAppearance] = useOrdisAppearance();
  const { scope: accountScope } = useAccounts();
  const en = i18n.language.startsWith('en');
  const lang: 'zh' | 'en' = en ? 'en' : 'zh';
  const L = (zh: string, english: string) => (en ? english : zh);

  const apiKeyInputRef = useRef<HTMLInputElement>(null);
  const modelsAbortRef = useRef<AbortController | null>(null);
  const testAbortRef = useRef<AbortController | null>(null);
  const autoFetchedKeyRef = useRef<string>('');
  const urlCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const [configStore, setConfigStore] = useState<AssistantConfigStoreV2>(loadConfigStore);
  const configStoreRef = useRef(configStore);
  configStoreRef.current = configStore;
  const activeProfile = useMemo(() => getActiveAssistantProfile(configStore), [configStore]);
  const { update: updateDesktopEnvPrefs } = useDesktopEnvironmentPrefs(
    activeProfile.agenticVisionConsent,
  );

  const [baseUrlDraft, setBaseUrlDraft] = useState(activeProfile.baseUrl);
  const [proxyUrlDraft, setProxyUrlDraft] = useState(activeProfile.proxyUrl ?? '');
  const baseUrlDraftRef = useRef(baseUrlDraft);
  baseUrlDraftRef.current = baseUrlDraft;
  const proxyUrlDraftRef = useRef(proxyUrlDraft);
  proxyUrlDraftRef.current = proxyUrlDraft;
  const activeProfileRef = useRef(activeProfile);
  activeProfileRef.current = activeProfile;

  useEffect(() => {
    setBaseUrlDraft(activeProfile.baseUrl);
    baseUrlDraftRef.current = activeProfile.baseUrl;
    setProxyUrlDraft(activeProfile.proxyUrl ?? '');
    proxyUrlDraftRef.current = activeProfile.proxyUrl ?? '';
  }, [activeProfile.id, activeProfile.baseUrl, activeProfile.proxyUrl]);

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
  const [telemetryStats, setTelemetryStats] = useState<AssistantCumulativeTelemetryStats>(
    readAssistantTelemetryStats,
  );

  const [emotionState, setEmotionState] = useState<OrdisEmotionState>(() => defaultOrdisEmotionState());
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

  const activeModelPricing = useMemo(
    () => lookupModelPricingPerMillion(activeProfile.model),
    [activeProfile.model],
  );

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

  const clearUrlCommitTimer = useCallback(() => {
    if (urlCommitTimerRef.current !== null) {
      clearTimeout(urlCommitTimerRef.current);
      urlCommitTimerRef.current = null;
    }
  }, []);

  const flushUrlDrafts = useCallback(
    (overrides?: {
      baseUrl?: string;
      proxyUrl?: string;
      normalizeBaseUrl?: boolean;
    }): ReturnType<typeof getActiveAssistantProfile> => {
      clearUrlCommitTimer();
      const latest = activeProfileRef.current;
      let nextBaseUrl = overrides?.baseUrl ?? baseUrlDraftRef.current;
      const nextProxyUrl = overrides?.proxyUrl ?? proxyUrlDraftRef.current;
      if (overrides?.normalizeBaseUrl) {
        const checked = validateAssistantBaseUrl(nextBaseUrl, {
          allowPrivateNetwork: Boolean(latest.allowPrivateNetwork),
          protocol: latest.protocol,
        });
        if (checked.ok && checked.strippedEndpointSuffix) {
          nextBaseUrl = checked.normalizedUrl;
          baseUrlDraftRef.current = nextBaseUrl;
          if (mountedRef.current) {
            setBaseUrlDraft(nextBaseUrl);
          }
        }
      }
      if (nextBaseUrl !== latest.baseUrl || nextProxyUrl !== (latest.proxyUrl ?? '')) {
        const prevChecked = validateAssistantBaseUrl(latest.baseUrl, {
          allowPrivateNetwork: Boolean(latest.allowPrivateNetwork),
          protocol: latest.protocol,
        });
        const nextChecked = validateAssistantBaseUrl(nextBaseUrl, {
          allowPrivateNetwork: Boolean(latest.allowPrivateNetwork),
          protocol: latest.protocol,
        });
        const prevEffective = prevChecked.ok ? prevChecked.normalizedUrl : latest.baseUrl;
        const nextEffective = nextChecked.ok ? nextChecked.normalizedUrl : nextBaseUrl;
        if (prevEffective !== nextEffective || nextProxyUrl !== (latest.proxyUrl ?? '')) {
          modelsAbortRef.current?.abort();
          testAbortRef.current?.abort();
        }
        commitStore(prev =>
          updateActiveAssistantProfile(prev, {
            baseUrl: nextBaseUrl,
            proxyUrl: nextProxyUrl,
          }),
        );
        return {
          ...latest,
          baseUrl: nextBaseUrl,
          proxyUrl: nextProxyUrl,
        };
      }
      return latest;
    },
    [clearUrlCommitTimer, commitStore],
  );

  const scheduleUrlDraftCommit = useCallback(() => {
    clearUrlCommitTimer();
    urlCommitTimerRef.current = setTimeout(() => {
      urlCommitTimerRef.current = null;
      flushUrlDrafts();
    }, URL_DRAFT_DEBOUNCE_MS);
  }, [clearUrlCommitTimer, flushUrlDrafts]);

  useEffect(() => {
    mountedRef.current = true;
    const syncFromStorage = () => {
      if (!mountedRef.current) return;
      const latestStore = loadConfigStore();
      const prevStore = configStoreRef.current;
      if (serializeAssistantConfigStore(latestStore) === serializeAssistantConfigStore(prevStore)) {
        return;
      }
      const prevActive = getActiveAssistantProfile(prevStore);
      const nextActive = getActiveAssistantProfile(latestStore);
      const sameProfile = prevActive.id === nextActive.id;
      const hasUnsavedBaseUrl =
        sameProfile &&
        (urlCommitTimerRef.current !== null || baseUrlDraftRef.current !== prevActive.baseUrl) &&
        nextActive.baseUrl === prevActive.baseUrl;
      const hasUnsavedProxyUrl =
        sameProfile &&
        (urlCommitTimerRef.current !== null || proxyUrlDraftRef.current !== (prevActive.proxyUrl ?? '')) &&
        (nextActive.proxyUrl ?? '') === (prevActive.proxyUrl ?? '');

      configStoreRef.current = latestStore;
      activeProfileRef.current = nextActive;
      setConfigStore(latestStore);

      if (!hasUnsavedBaseUrl) {
        setBaseUrlDraft(nextActive.baseUrl);
        baseUrlDraftRef.current = nextActive.baseUrl;
      }
      if (!hasUnsavedProxyUrl) {
        setProxyUrlDraft(nextActive.proxyUrl ?? '');
        proxyUrlDraftRef.current = nextActive.proxyUrl ?? '';
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === null ||
        e.key === ASSISTANT_PROFILES_STORAGE_KEY ||
        e.key === ASSISTANT_CONFIG_STORAGE_KEY
      ) {
        syncFromStorage();
      }
    };
    window.addEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, syncFromStorage);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offNative = native
      ? listen('assistant-config-updated', () => {
          if (!disposed) syncFromStorage();
        })
      : null;
    return () => {
      disposed = true;
      mountedRef.current = false;
      window.removeEventListener(ASSISTANT_CONFIG_UPDATED_EVENT, syncFromStorage);
      window.removeEventListener('storage', onStorage);
      void offNative?.then(fn => fn()).catch(() => {});
      if (urlCommitTimerRef.current !== null) {
        flushUrlDrafts({ normalizeBaseUrl: true });
      }
      modelsAbortRef.current?.abort();
      testAbortRef.current?.abort();
    };
  }, [flushUrlDrafts]);

  useEffect(() => {
    let alive = true;
    void loadOrdisEmotionState(accountScope)
      .then(emo => {
        if (alive && mountedRef.current) setEmotionState(emo);
      })
      .catch(() => {});
    const off = subscribeOrdisMemoryAndEmotion({
      accountScope,
      onEmotionChange: next => {
        if (!alive || !mountedRef.current) return;
        if (next) {
          setEmotionState(next);
          return;
        }
        void loadOrdisEmotionState(accountScope)
          .then(emo => {
            if (alive && mountedRef.current) setEmotionState(emo);
          })
          .catch(() => {});
      },
    });
    return () => {
      alive = false;
      off();
    };
  }, [accountScope]);

  const refreshKeyStatus = useCallback(async (profileIdForMigration?: string) => {
    let saved: string[] = [];
    let vaultLoadErr = '';
    try {
      saved = await listSavedAssistantKeyProfiles();
    } catch (err) {
      vaultLoadErr = err instanceof Error ? err.message : String(err);
    }
    const envMap = await listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>);
    if (!mountedRef.current) return;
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
        if (!mountedRef.current) return;
        setSavedKeyProfiles(refreshed);
        setEnvKeyProfiles(envMap);
        return;
      } catch (err) {
        if (mountedRef.current) {
          setVaultError(err instanceof Error ? err.message : String(err));
        }
      }
    }
    setSavedKeyProfiles(saved);
    setEnvKeyProfiles(envMap);
  }, []);

  useEffect(() => {
    void refreshKeyStatus(activeProfile.id);
    void listSavedWebSearchProviders()
      .then(list => {
        if (mountedRef.current) setWsSavedProviders(list);
      })
      .catch(() => {});
    return () => {
      modelsAbortRef.current?.abort();
      testAbortRef.current?.abort();
    };
  }, [refreshKeyStatus, activeProfile.id]);

  const draftProfile = useMemo<AssistantConfig>(
    () => ({
      ...activeProfile,
      baseUrl: baseUrlDraft,
      proxyUrl: proxyUrlDraft,
    }),
    [activeProfile, baseUrlDraft, proxyUrlDraft],
  );

  const currentModelsKey = useMemo(
    () =>
      modelCacheKey(
        activeProfile.protocol,
        activeProfile.baseUrl,
        Boolean(activeProfile.allowPrivateNetwork),
      ),
    [activeProfile.protocol, activeProfile.baseUrl, activeProfile.allowPrivateNetwork],
  );
  const isLocalEndpoint = useMemo(() => isLoopbackBaseUrl(draftProfile.baseUrl), [draftProfile.baseUrl]);
  const baseUrlValidation = useMemo(
    () =>
      draftProfile.baseUrl.trim()
        ? validateAssistantBaseUrl(draftProfile.baseUrl, {
            allowPrivateNetwork: Boolean(draftProfile.allowPrivateNetwork),
            protocol: draftProfile.protocol,
          })
        : null,
    [draftProfile.baseUrl, draftProfile.allowPrivateNetwork, draftProfile.protocol],
  );
  const effectiveProxyMode: AssistantProxyMode = draftProfile.proxyMode ?? 'auto';
  const proxyUrlValidation = useMemo(
    () =>
      effectiveProxyMode === 'custom'
        ? validateAssistantProxyUrl(draftProfile.proxyUrl ?? '')
        : null,
    [effectiveProxyMode, draftProfile.proxyUrl],
  );

  useEffect(() => {
    if (!currentModelsKey) {
      setRemoteModels([]);
      return;
    }
    setRemoteModels(getCachedSettingsModels(currentModelsKey, isLoopbackBaseUrl(activeProfile.baseUrl)) ?? []);
  }, [currentModelsKey, activeProfile.baseUrl]);

  const hasDpapiKey = savedKeyProfiles.includes(activeProfile.id);
  const envVarName = envKeyProfiles[activeProfile.id] ?? null;
  const hasEffectiveKey = hasDpapiKey || Boolean(envVarName);
  const keyRequired = draftProfile.requiresApiKey && !isLocalEndpoint;
  const canConfigureModel = !keyRequired || hasEffectiveKey || Boolean(inlineKey.trim());
  const hasUnsavedInlineKey = Boolean(inlineKey.trim()) && native && !hasDpapiKey;
  const hostWarning = useMemo(
    () => getOfficialPresetHostWarning(draftProfile),
    [draftProfile.presetId, draftProfile.baseUrl],
  );
  const persistedValidation = useMemo(
    () => validateAssistantConfig(draftProfile, hasEffectiveKey, native ? '' : inlineKey),
    [draftProfile, hasEffectiveKey, inlineKey],
  );
  const aiReady = useMemo(
    () => isOrdisAiReady(draftProfile, hasEffectiveKey, native ? '' : inlineKey),
    [draftProfile, hasEffectiveKey, inlineKey],
  );
  const activePreset = useMemo(() => getAssistantPreset(activeProfile.presetId), [activeProfile.presetId]);
  const envHints = useMemo(() => getProviderEnvVarHints(activeProfile.presetId), [activeProfile.presetId]);
  const pickerModels = useMemo<AssistantRemoteModel[]>(() => remoteModels, [remoteModels]);

  const handleSelectPreset = (presetId: AssistantPresetId) => {
    clearUrlCommitTimer();
    modelsAbortRef.current?.abort();
    testAbortRef.current?.abort();
    setNotice(null);
    setModelsError('');
    setInlineKey('');
    commitStore(prev => switchActiveAssistantProfile(prev, presetId));
  };

  const handleSwitchToCustomRelay = () => {
    clearUrlCommitTimer();
    modelsAbortRef.current?.abort();
    testAbortRef.current?.abort();
    setModelsError('');
    const rawBaseUrl = baseUrlDraftRef.current;
    const checkedBase = validateAssistantBaseUrl(rawBaseUrl, {
      allowPrivateNetwork: Boolean(activeProfile.allowPrivateNetwork),
      protocol: activeProfile.protocol,
    });
    const cleanedBaseUrl = checkedBase.ok ? checkedBase.normalizedUrl : rawBaseUrl;
    if (cleanedBaseUrl !== rawBaseUrl) {
      baseUrlDraftRef.current = cleanedBaseUrl;
      setBaseUrlDraft(cleanedBaseUrl);
    }
    const effective = {
      ...activeProfile,
      baseUrl: cleanedBaseUrl,
      proxyUrl: proxyUrlDraftRef.current,
    };
    const patch = buildCustomRelaySwitchPatch(effective);
    const hasDraftKey = Boolean(inlineKey.trim());
    const hasCustomSavedKey = savedKeyProfiles.includes('custom');
    const isLocalOrLan =
      isLoopbackBaseUrl(effective.baseUrl) ||
      (Boolean(effective.allowPrivateNetwork) && isPrivateLanBaseUrl(effective.baseUrl));
    commitStore(prev => {
      const switched = switchActiveAssistantProfile(prev, 'custom');
      return updateActiveAssistantProfile(switched, patch);
    });
    if (hasDraftKey) {
      setNotice({
        tone: 'neutral',
        text: L(
          '已切换为自定义中转预设，已保留当前未保存的 API Key 草稿，请点击「保存」加密写入。',
          'Switched to Custom Relay and kept your unsaved API key draft. Click Save to encrypt it.',
        ),
      });
    } else if (!isLocalOrLan && !hasCustomSavedKey) {
      setNotice({
        tone: 'neutral',
        text: L(
          '已切换为自定义中转预设。原官方预设的密钥按域名隔离，请在下方填写并保存该中转服务的 API Key。',
          'Switched to Custom Relay. Official preset keys stay domain-isolated; enter and save your relay API key below.',
        ),
      });
      setTimeout(() => apiKeyInputRef.current?.focus(), 0);
    } else {
      setNotice({
        tone: 'ok',
        text: L('已切换为自定义中转预设。', 'Switched to Custom Relay preset.'),
      });
    }
  };

  const handleConfigChange = (nextConfig: AssistantConfig) => {
    clearUrlCommitTimer();
    const merged: AssistantConfig = {
      ...nextConfig,
      baseUrl: nextConfig.baseUrl !== activeProfile.baseUrl ? nextConfig.baseUrl : baseUrlDraftRef.current,
      proxyUrl:
        (nextConfig.proxyUrl ?? '') !== (activeProfile.proxyUrl ?? '')
          ? nextConfig.proxyUrl
          : proxyUrlDraftRef.current,
    };
    if (
      merged.baseUrl !== activeProfile.baseUrl ||
      merged.protocol !== activeProfile.protocol ||
      merged.model !== activeProfile.model ||
      merged.proxyMode !== activeProfile.proxyMode ||
      merged.proxyUrl !== activeProfile.proxyUrl ||
      merged.allowPrivateNetwork !== activeProfile.allowPrivateNetwork
    ) {
      modelsAbortRef.current?.abort();
      testAbortRef.current?.abort();
    }
    setNotice(null);
    commitStore(prev => updateActiveAssistantProfile(prev, merged));
  };

  const handlePersonaChange = (persona: AssistantPersona) => {
    commitStore(prev => ({ ...prev, persona }));
  };

  const handleTraceChange = (showDeveloperTrace: boolean) => {
    commitStore(prev => ({ ...prev, showDeveloperTrace }));
  };

  const handleGlitchIntensityChange = async (glitchIntensity: OrdisGlitchIntensity) => {
    const next: OrdisEmotionState = {
      ...emotionState,
      glitchIntensity,
      updatedAtMs: Date.now(),
    };
    setEmotionState(next);
    try {
      await saveOrdisEmotionState(accountScope, next);
    } catch {
      // ignore emotion persistence error
    }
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
    const targetProfileId = activeProfileRef.current.id;
    flushUrlDrafts({ normalizeBaseUrl: true });
    setKeyBusy(true);
    setNotice(null);
    try {
      await saveAssistantProfileKey(targetProfileId, trimmed);
      if (mountedRef.current && activeProfileRef.current.id === targetProfileId) {
        setInlineKey('');
      }
      settingsModelsCache.clear();
      await refreshKeyStatus();
      notifyConfigUpdated();
      if (!mountedRef.current || activeProfileRef.current.id !== targetProfileId) {
        return;
      }
      const effKey = modelCacheKey(
        activeProfileRef.current.protocol,
        activeProfileRef.current.baseUrl,
        Boolean(activeProfileRef.current.allowPrivateNetwork),
      );
      if (effKey) {
        autoFetchedKeyRef.current = `${targetProfileId}|${effKey}|1`;
      }
      setNotice({
        tone: 'ok',
        text: L('API Key 已通过 Windows DPAPI 加密保存，正在拉取实时可用模型…', 'API key encrypted via Windows DPAPI; fetching live models…'),
      });
      void handleFetchModels({
        hasKeyOverride: true,
        inlineApiKeyOverride: '',
        targetProfileId,
        silentOpen: true,
      });
    } catch (err) {
      if (mountedRef.current) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      if (mountedRef.current) {
        setKeyBusy(false);
      }
    }
  };

  const handleClearKey = async () => {
    const targetProfileId = activeProfileRef.current.id;
    setKeyBusy(true);
    setNotice(null);
    try {
      await clearAssistantProfileKey(targetProfileId);
      settingsModelsCache.clear();
      await refreshKeyStatus();
      notifyConfigUpdated();
      if (!mountedRef.current || activeProfileRef.current.id !== targetProfileId) {
        return;
      }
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
      if (mountedRef.current) {
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      if (mountedRef.current) {
        setKeyBusy(false);
      }
    }
  };

  const handleFetchModels = async (opts?: {
    hasKeyOverride?: boolean;
    inlineApiKeyOverride?: string;
    targetProfileId?: string;
    catalogOnly?: boolean;
    silentOpen?: boolean;
  }) => {
    if (opts?.targetProfileId && activeProfileRef.current.id !== opts.targetProfileId) {
      return;
    }
    const effective = flushUrlDrafts({ normalizeBaseUrl: true });
    const targetProfileId = opts?.targetProfileId ?? effective.id;
    if (effective.id !== targetProfileId) {
      return;
    }
    const effectiveInlineKey =
      opts?.inlineApiKeyOverride !== undefined ? opts.inlineApiKeyOverride : inlineKey;
    const effectiveLocal = isLoopbackBaseUrl(effective.baseUrl);
    const key = modelCacheKey(
      effective.protocol,
      effective.baseUrl,
      Boolean(effective.allowPrivateNetwork),
    );
    if (!key) {
      const check = effective.baseUrl.trim()
        ? validateAssistantBaseUrl(effective.baseUrl, {
            allowPrivateNetwork: Boolean(effective.allowPrivateNetwork),
            protocol: effective.protocol,
          })
        : null;
      setModelsError(
        check && !check.ok
          ? en
            ? check.messageEn
            : check.messageZh
          : L('请先填写有效的 API Base URL', 'Enter a valid API Base URL first'),
      );
      return;
    }
    const effectiveSavedKey = opts?.hasKeyOverride ?? hasEffectiveKey;
    if (!opts?.catalogOnly) {
      autoFetchedKeyRef.current = `${targetProfileId}|${key}|${effectiveSavedKey ? '1' : '0'}`;
    }
    modelsAbortRef.current?.abort();
    const ctrl = new AbortController();
    modelsAbortRef.current = ctrl;
    setModelsLoading(true);
    setModelsError('');
    if (!opts?.catalogOnly) {
      setNotice({
        tone: 'neutral',
        text: effectiveLocal
          ? L('正在拉取本地模型列表…', 'Fetching local models…')
          : L('正在拉取并实测可用对话模型…', 'Fetching & verifying usable chat models…'),
      });
    }
    const prevModel = effective.model.trim();
    try {
      const result = await fetchProviderModels({
        config: effective,
        profileId: targetProfileId,
        hasSavedKey: effectiveSavedKey,
        inlineApiKey: effectiveInlineKey,
        lang,
        verifyAvailability: !opts?.catalogOnly && !effectiveLocal,
        currentModelId: prevModel,
        abortSignal: ctrl.signal,
      });
      if (
        ctrl.signal.aborted ||
        !mountedRef.current ||
        activeProfileRef.current.id !== targetProfileId
      ) {
        return;
      }

      const availableModels = result.models.filter(m => m.availability === 'available');
      const probeWarning = en ? result.probeWarningEn : result.probeWarningZh;
      const verifiedZeroAvailable = Boolean(result.verified && availableModels.length === 0);
      const effectiveBaseForCache = result.resolvedBaseUrl || effective.baseUrl;
      const resolvedCacheKey = modelCacheKey(
        effective.protocol,
        effectiveBaseForCache,
        Boolean(effective.allowPrivateNetwork),
      );
      if (verifiedZeroAvailable || Boolean(probeWarning)) {
        settingsModelsCache.delete(key);
        if (resolvedCacheKey) settingsModelsCache.delete(resolvedCacheKey);
      } else {
        const entry = { models: result.models, fetchedAt: Date.now() };
        settingsModelsCache.set(key, entry);
        if (resolvedCacheKey) settingsModelsCache.set(resolvedCacheKey, entry);
      }
      if (result.resolvedBaseUrl && result.resolvedBaseUrl !== effective.baseUrl) {
        const nextBaseUrl = result.resolvedBaseUrl;
        baseUrlDraftRef.current = nextBaseUrl;
        setBaseUrlDraft(nextBaseUrl);
        commitStore(prev =>
          prev.activeProfileId === targetProfileId
            ? updateActiveAssistantProfile(prev, { baseUrl: nextBaseUrl })
            : prev,
        );
      }
      setRemoteModels(result.models);

      const totalChatCount = result.models.length;
      const currentIsVerifiedAvailable =
        prevModel.length > 0 && availableModels.some(m => m.id === prevModel);
      const topSelectableModel =
        availableModels[0] ??
        result.models.find(
          m =>
            m.availability !== 'not_found' &&
            m.availability !== 'quota_exhausted' &&
            m.availability !== 'unavailable',
        ) ??
        result.models[0];
      const shouldAutoSelect =
        result.models.length > 0 &&
        (!prevModel ||
          (!opts?.catalogOnly &&
            Boolean(result.verified) &&
            availableModels.length > 0 &&
            !currentIsVerifiedAvailable));

      if (shouldAutoSelect && topSelectableModel) {
        const picked = topSelectableModel;
        commitStore(prev =>
          prev.activeProfileId === targetProfileId
            ? updateActiveAssistantProfile(prev, { model: picked.id })
            : prev,
        );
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
        } else if (probeWarning) {
          setNotice({
            tone: 'neutral',
            text: L(
              `${probeWarning} 已默认选中 ${picked.id}，可在下方切换其他模型。`,
              `${probeWarning} Selected ${picked.id} by default; you can pick another model below.`,
            ),
          });
        } else {
          setNotice({
            tone: 'ok',
            text: L(
              `已拉取 ${totalChatCount} 个模型，已选中 ${picked.id}`,
              `Fetched ${totalChatCount} models; selected ${picked.id}`,
            ),
          });
        }
      } else if (result.verified && availableModels.length > 0 && prevModel) {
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
      } else if (probeWarning) {
        setNotice({ tone: 'neutral', text: probeWarning });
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
      if (
        ctrl.signal.aborted ||
        isAbortError(err) ||
        !mountedRef.current ||
        activeProfileRef.current.id !== targetProfileId
      ) {
        return;
      }
      const diag = classifyAssistantError(err, {
        isLocalEndpoint: effectiveLocal,
        redactTokens: effectiveInlineKey ? [effectiveInlineKey] : undefined,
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
        if (mountedRef.current) {
          setModelsLoading(false);
        }
      }
    }
  };

  useEffect(() => {
    if (!currentModelsKey) return;
    if (modelsAbortRef.current !== null) return;
    const persistedLocal = isLoopbackBaseUrl(activeProfile.baseUrl);
    const persistedKeyRequired = activeProfile.requiresApiKey && !persistedLocal;
    if (persistedKeyRequired && !hasEffectiveKey) return;
    if (getCachedSettingsModels(currentModelsKey, persistedLocal)) return;
    const fetchSig = `${activeProfile.id}|${currentModelsKey}|${hasEffectiveKey ? '1' : '0'}`;
    if (autoFetchedKeyRef.current === fetchSig) return;
    autoFetchedKeyRef.current = fetchSig;
    void handleFetchModels({ catalogOnly: true, silentOpen: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProfile.id, activeProfile.baseUrl, activeProfile.requiresApiKey, currentModelsKey, hasEffectiveKey]);

  const handleTestConnection = async () => {
    const effective = flushUrlDrafts({ normalizeBaseUrl: true });
    const effectiveLocal = isLoopbackBaseUrl(effective.baseUrl);
    testAbortRef.current?.abort();
    const ctrl = new AbortController();
    testAbortRef.current = ctrl;
    setTestBusy(true);
    setModelsError('');
    setNotice({ tone: 'neutral', text: L('正在测试连接与工具能力…', 'Testing connection & tools…') });
    const targetProfileId = effective.id;
    const targetModel = effective.model.trim();
    const typedInline = inlineKey.trim();
    try {
      const result = await testAssistantConnection({
        config: effective,
        profileId: targetProfileId,
        hasSavedKey: hasEffectiveKey,
        inlineApiKey: typedInline,
        lang,
        autoSwitchOnModelError: !effectiveLocal,
        abortSignal: ctrl.signal,
      });
      if (
        ctrl.signal.aborted ||
        !mountedRef.current ||
        activeProfileRef.current.id !== targetProfileId
      ) {
        return;
      }
      let autoSavedNote = '';
      if (typedInline && native) {
        try {
          await saveAssistantProfileKey(targetProfileId, typedInline);
          if (
            ctrl.signal.aborted ||
            !mountedRef.current ||
            activeProfileRef.current.id !== targetProfileId
          ) {
            return;
          }
          setInlineKey('');
          await refreshKeyStatus();
          if (
            ctrl.signal.aborted ||
            !mountedRef.current ||
            activeProfileRef.current.id !== targetProfileId
          ) {
            return;
          }
          notifyConfigUpdated();
          autoSavedNote = L(' · 密钥已自动加密保存', ' · Key encrypted & saved');
        } catch {
          // keep test result visible
        }
      }
      if (
        ctrl.signal.aborted ||
        !mountedRef.current ||
        activeProfileRef.current.id !== targetProfileId
      ) {
        return;
      }
      const effectiveModel = result.resolvedModel || targetModel;
      commitStore(prev => {
        const updated =
          effectiveModel &&
          effectiveModel !== targetModel &&
          prev.activeProfileId === targetProfileId
            ? updateActiveAssistantProfile(prev, { model: effectiveModel })
            : prev;
        return updateProfileCapabilities(updated, targetProfileId, {
          toolCalling: result.toolCalling,
          checkedAt: new Date().toISOString(),
          checkedModel: effectiveModel,
        });
      });
      if (activeProfileRef.current.id !== targetProfileId) return;
      const switchPrefix = result.switchedFromModel
        ? `${en ? result.switchReasonEn : result.switchReasonZh} · `
        : '';
      setNotice({
        tone: 'ok',
        text:
          result.toolCalling === 'supported'
            ? L(
                `${switchPrefix}连接正常 · ${result.latencyMs}ms · 支持本地引擎${autoSavedNote}`,
                `${switchPrefix}Connected · ${result.latencyMs}ms · Tools OK${autoSavedNote}`,
              )
            : L(
                `${switchPrefix}连接正常 · ${result.latencyMs}ms（${result.toolCallingWarningZh ?? '工具调用受限'}）${autoSavedNote}`,
                `${switchPrefix}Connected · ${result.latencyMs}ms (${result.toolCallingWarningEn ?? 'limited tools'})${autoSavedNote}`,
              ),
      });
    } catch (err) {
      if (
        ctrl.signal.aborted ||
        isAbortError(err) ||
        !mountedRef.current ||
        activeProfileRef.current.id !== targetProfileId
      ) {
        return;
      }
      const diag = classifyAssistantError(err, {
        isLocalEndpoint: effectiveLocal,
        redactTokens: typedInline ? [typedInline] : undefined,
      });
      const baseText = en ? diag.detailEn || diag.titleEn : diag.detailZh || diag.titleZh;
      const rawNote =
        diag.rawMessage && diag.rawMessage !== baseText
          ? ` (${diag.statusCode ? `HTTP ${diag.statusCode}: ` : ''}${diag.rawMessage.slice(0, 140)})`
          : '';
      setNotice({ tone: 'error', text: `${baseText}${rawNote}` });
    } finally {
      if (testAbortRef.current === ctrl) {
        testAbortRef.current = null;
        if (mountedRef.current) {
          setTestBusy(false);
        }
      }
    }
  };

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
      const saved = await listSavedWebSearchProviders();
      if (!mountedRef.current) return;
      setWsInlineKey('');
      setWsSavedProviders(saved);
      setWsNotice(L('搜索密钥已通过 DPAPI 加密保存', 'Search API key saved via DPAPI'));
    } catch (err) {
      if (mountedRef.current) setWsNotice(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) setWsKeyBusy(false);
    }
  };

  const handleClearWsKey = async () => {
    if (wsConfig.advancedProvider === 'none' || wsConfig.advancedProvider === 'searxng') return;
    setWsKeyBusy(true);
    setWsNotice('');
    try {
      await clearWebSearchProviderKey(wsConfig.advancedProvider);
      const saved = await listSavedWebSearchProviders();
      if (!mountedRef.current) return;
      setWsSavedProviders(saved);
      setWsNotice(L('已清除搜索密钥', 'Cleared search API key'));
    } catch (err) {
      if (mountedRef.current) setWsNotice(err instanceof Error ? err.message : String(err));
    } finally {
      if (mountedRef.current) setWsKeyBusy(false);
    }
  };

  const checkRelayHealth = async (
    rawRelayUrl: string,
  ): Promise<{ ok: boolean; provider?: string; configured?: boolean } | null> => {
    const trimmed = rawRelayUrl.trim();
    if (!trimmed) return null;
    const allowPrivateNetwork = Boolean(activeProfile.allowPrivateNetwork);
    const checked = validateAssistantBaseUrl(trimmed, { allowPrivateNetwork });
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
            allowPrivateNetwork,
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
      if (!mountedRef.current) return;
      setWsReport(report);
      setRelayHealth(health);
    } finally {
      if (mountedRef.current) setWsTestBusy(false);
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
      {!aiReady && (
        <section role="status" className="ordisPromptBanner">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, flex: '1 1 300px' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="ordisStatusBadge is-gold">
                <UiIcon src="warning.png" size={11} />
                {hasUnsavedInlineKey
                  ? L('密钥待点击保存', 'Unsaved Key Draft')
                  : !hasEffectiveKey && keyRequired
                    ? L('AI 功能已关闭', 'AI Disabled')
                    : L('待选择可用模型', 'Select a Model')}
              </span>
              <strong style={{ fontSize: 13 }}>
                {hasUnsavedInlineKey
                  ? L('请点击下方「保存」将密钥写入本地 DPAPI', 'Click Save below to encrypt your API key')
                  : !hasEffectiveKey && keyRequired
                    ? L('配置 API 密钥以开启 Ordis 智能对话', 'Save an API Key to Enable Ordis AI')
                    : L('密钥已就绪，请拉取并选择一个对话模型', 'API Key Ready — Fetch & Select a Model')}
              </strong>
            </div>
            <p className="ordisAiFieldHint" style={{ margin: 0, lineHeight: 1.5 }}>
              {L(
                '未完成密钥与模型配置前，云端对话、语义记忆提炼与主动独白保持关闭，本地桌宠陪伴与游戏提醒不受影响。',
                'Cloud chat, semantic memory consolidation, and LLM inner monologue stay off until an API key and model are saved. Zero-key companion & game alerts remain active.',
              )}
            </p>
          </div>
          <button
            type="button"
            className="ordisAiActionBtn is-cyan"
            onClick={() => {
              if (!hasEffectiveKey && keyRequired) {
                apiKeyInputRef.current?.focus();
              } else {
                void handleFetchModels();
              }
            }}
          >
            <UiIcon src="link.png" size={13} />
            <span>
              {!hasEffectiveKey && keyRequired
                ? L('填写 API 密钥', 'Enter API Key')
                : L('拉取可用模型', 'Fetch Live Models')}
            </span>
          </button>
        </section>
      )}

      <section className="settingGroup ordisAiSettingsGroup" data-setting-section="ordis-ai">
        <div className="settingsSectionHeader">
          <h2>{L('AI 模型与接口链路', 'AI Model & Provider Link')}</h2>
          <button
            type="button"
            className="ordisAiActionBtn is-cyan"
            disabled={testBusy || (!canConfigureModel && keyRequired)}
            onClick={() => void handleTestConnection()}
          >
            <UiIcon
              src={testBusy ? 'repeat.png' : 'link.png'}
              size={13}
              className={testBusy ? 'ordisSpin' : undefined}
            />
            <span>{L('测试连接', 'Test Connection')}</span>
          </button>
        </div>

        <div className={'ordisLinkStatusBar' + (persistedValidation.ok ? ' is-ready' : ' is-warn')}>
          <div className="ordisLinkStatusMain">
            <i className={'ordisLinkDot ' + (persistedValidation.ok ? 'is-ready' : 'is-warn')} aria-hidden="true" />
            <strong className="ordisLinkProvider">{activePresetLabel}</strong>
            <span className="ordisLinkSep" aria-hidden="true">/</span>
            <code className="ordisLinkModel">
              {canConfigureModel && activeProfile.model.trim()
                ? activeProfile.model.trim()
                : L('未指定模型', 'No model')}
            </code>
          </div>
          <div className="ordisLinkStatusBadges">
            {hasUnsavedInlineKey && (
              <span className="ordisStatusBadge is-gold">
                <UiIcon src="warning.png" size={11} />
                {L('草稿未保存', 'Unsaved draft')}
              </span>
            )}
            {hasDpapiKey ? (
              <span className="ordisStatusBadge is-mint">
                <UiIcon src="tick.png" size={11} />
                {L('DPAPI 已加密', 'DPAPI')}
              </span>
            ) : envVarName ? (
              <span className="ordisStatusBadge is-cyan">
                <UiIcon src="wrench.png" size={11} />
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
                <UiIcon src="warning.png" size={11} />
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
              <UiIcon src="warning.png" size={14} />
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
                data-ordis-denylist="true"
                onClick={() => void handleResetVault()}
              >
                <UiIcon
                  src={vaultResetBusy ? 'repeat.png' : 'delete.png'}
                  size={13}
                  className={vaultResetBusy ? 'ordisSpin' : undefined}
                />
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
              value={baseUrlDraft}
              onChange={e => {
                const nextVal = e.target.value;
                setBaseUrlDraft(nextVal);
                baseUrlDraftRef.current = nextVal;
                setNotice(null);
                scheduleUrlDraftCommit();
              }}
              onBlur={() => {
                flushUrlDrafts({ normalizeBaseUrl: true });
              }}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  flushUrlDrafts({ normalizeBaseUrl: true });
                }
              }}
            />
          </label>
        </div>

        {baseUrlValidation && !baseUrlValidation.ok && (
          <p className="ordisInlineNotice is-error" role="alert">
            {en ? baseUrlValidation.messageEn : baseUrlValidation.messageZh}
          </p>
        )}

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
              <UiIcon src="warning.png" size={14} />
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

        <div className="ordisSubCard">
          <div className="ordisAiRow2">
            <div className="ordisAiFieldBlock">
              <span className="ordisAiFieldLabel">{L('代理模式', 'Proxy Mode')}</span>
              <ThemeSelect
                label={L('代理模式', 'Proxy Mode')}
                value={effectiveProxyMode}
                options={ASSISTANT_PROXY_MODES.map(m => [m.id, en ? m.labelEn : m.labelZh] as const)}
                onChange={value =>
                  handleConfigChange({
                    ...activeProfile,
                    proxyMode: value as AssistantProxyMode,
                  })
                }
              />
            </div>

            {effectiveProxyMode === 'custom' && (
              <label className="ordisAiFieldBlock" data-ordis-denylist="true">
                <span className="ordisAiFieldLabel">{L('自定义代理地址', 'Custom Proxy URL')}</span>
                <input
                  type="url"
                  className="ordisMonoInput"
                  data-ordis-denylist="true"
                  placeholder="http://127.0.0.1:7897 or socks5://127.0.0.1:7897"
                  value={proxyUrlDraft}
                  onChange={e => {
                    const nextVal = e.target.value;
                    setProxyUrlDraft(nextVal);
                    proxyUrlDraftRef.current = nextVal;
                    setNotice(null);
                    scheduleUrlDraftCommit();
                  }}
                  onBlur={() => {
                    flushUrlDrafts();
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      flushUrlDrafts();
                    }
                  }}
                />
              </label>
            )}
          </div>

          {proxyUrlValidation && !proxyUrlValidation.ok && (
            <p className="ordisInlineNotice is-error" role="alert" style={{ marginTop: 6 }}>
              {en ? proxyUrlValidation.messageEn : proxyUrlValidation.messageZh}
            </p>
          )}

          <label className="settingRow" style={{ marginTop: 6 }}>
            <div>
              <span>{L('允许局域网 / 内网端点（RFC1918 / Tailscale）', 'Allow Private / LAN Endpoints (RFC1918 / Tailscale)')}</span>
              <small>
                {L(
                  '开启后允许连接 10.x / 172.16-31.x / 192.168.x / 100.64-127.x 内网模型服务（169.254.x.x 云元数据地址始终拦截）。',
                  'Allow 10.x, 172.16-31.x, 192.168.x, and 100.64-127.x LAN/Tailscale endpoints (169.254.x.x metadata stays blocked).',
                )}
              </small>
            </div>
            <input
              type="checkbox"
              role="switch"
              checked={Boolean(activeProfile.allowPrivateNetwork)}
              onChange={e =>
                handleConfigChange({
                  ...activeProfile,
                  allowPrivateNetwork: e.target.checked,
                })
              }
            />
          </label>
        </div>

        <div className="ordisAiFieldBlock" data-ordis-denylist="true">
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">API Key</span>
            {hasDpapiKey ? (
              <span className="ordisStatusBadge is-mint">
                <UiIcon src="tick.png" size={11} />
                {L('DPAPI 本地加密优先', 'DPAPI Encrypted')}
              </span>
            ) : envVarName ? (
              <span className="ordisStatusBadge is-cyan">
                <UiIcon src="wrench.png" size={11} />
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
              ref={apiKeyInputRef}
              type="password"
              className="ordisMonoInput"
              autoComplete="off"
              data-ordis-denylist="true"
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
                data-ordis-denylist="true"
                onClick={() => void handleSaveKey()}
              >
                <UiIcon
                  src={keyBusy ? 'repeat.png' : 'tick.png'}
                  size={13}
                  className={keyBusy ? 'ordisSpin' : undefined}
                />
                <span>{L('保存', 'Save')}</span>
              </button>
            )}
            {native && hasDpapiKey && (
              <button
                type="button"
                className="ordisAiActionBtn is-crimson"
                disabled={keyBusy}
                data-ordis-denylist="true"
                onClick={() => void handleClearKey()}
              >
                <UiIcon src="delete.png" size={13} />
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

        <div className="ordisSubCard mpTierStack">
          <div className="ordisAiFieldHead">
            <span className="ordisAiFieldLabel">
              {L('模型分层配置', 'Set up your models')}
            </span>
            <span className="ordisAiFieldHint">
              {!canConfigureModel
                ? L('填写上方 API Key 后解锁实时模型列表', 'Save API key above to load live models')
                : pickerModels.length > 0
                  ? L(`已同步 ${pickerModels.length} 个在线模型`, `${pickerModels.length} live models loaded`)
                  : L('展开下拉框即可自动拉取在线列表', 'Open dropdown to fetch live list')}
            </span>
          </div>

          <div className="mpTierSlot">
            <div className="mpTierHeader">
              <span className="mpTierTitle">{L('主力对话模型', 'Primary')}</span>
              {activeProfile.model.trim() ? (
                <span className="mpTierBadge is-ready">{L('已配置', 'ready')}</span>
              ) : (
                <span className="mpTierBadge is-needed">{L('必填', 'needed')}</span>
              )}
            </div>
            <p className="mpTierDesc">
              {L('主对话、复杂配卡推演与工具编排（右侧可选推理深度）', 'Main chat, build reasoning & tool orchestration')}
            </p>
            <div className="mpTierControlRow">
              <ModelPickerSelect
                label={L('主力对话模型', 'Primary model')}
                value={canConfigureModel ? activeProfile.model : ''}
                models={pickerModels}
                presetId={activeProfile.presetId}
                disabled={!canConfigureModel}
                loading={modelsLoading}
                en={en}
                placeholder={L('选择模型...', 'Pick a model...')}
                disabledPlaceholder={L('请先在上方填写并保存 API Key', 'Save API key above first')}
                onChange={nextModel => handleConfigChange({ ...activeProfile, model: nextModel })}
                onRequestFetch={() => void handleFetchModels({ catalogOnly: false, silentOpen: true })}
              />
              <ThemeSelect
                label={L('推理深度', 'Reasoning effort')}
                disabled={!canConfigureModel}
                value={activeProfile.reasoningEffort ?? ''}
                options={[
                  ['', '—'],
                  ['low', L('低', 'Low')],
                  ['medium', L('中', 'Med')],
                  ['high', L('高', 'High')],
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

          <div className="mpTierSlot">
            <div className="mpTierHeader">
              <span className="mpTierTitle">{L('轻量快速模型', 'Fast')}</span>
              <span className="mpTierBadge">{L('可选', 'optional')}</span>
            </div>
            <p className="mpTierDesc">
              {L('后台语义记忆沉淀、主动独白与低延迟轻任务', 'Memory consolidation & low-latency tasks')}
            </p>
            <div className="mpTierControlRow is-single">
              <ModelPickerSelect
                label={L('轻量快速模型', 'Fast model')}
                value={canConfigureModel ? activeProfile.fastModelId ?? '' : ''}
                models={pickerModels}
                presetId={activeProfile.presetId}
                disabled={!canConfigureModel}
                loading={modelsLoading}
                en={en}
                subtleEmpty
                allowClear
                placeholder={L('复用主力模型（默认）...', 'Reuse Primary (default)...')}
                clearOptionLabel={L('复用主力对话模型', 'Reuse Primary model')}
                clearOptionSubLabel={L('不单独指定轻量模型', 'Default routing')}
                disabledPlaceholder={L('请先配置 API Key', 'Save API key first')}
                onChange={nextModel =>
                  handleConfigChange({
                    ...activeProfile,
                    fastModelId: nextModel.trim() || undefined,
                  })
                }
                onRequestFetch={() => void handleFetchModels({ catalogOnly: true, silentOpen: true })}
              />
            </div>
          </div>

          <div className="mpTierSlot">
            <div className="mpTierHeader">
              <span className="mpTierTitle">{L('容灾备用模型', 'Fallback')}</span>
              <span className="mpTierBadge">{L('可选', 'optional')}</span>
            </div>
            <p className="mpTierDesc">
              {L('主力模型遇到 HTTP 429 / 503 高峰拥堵时自动无感切换', 'Auto-failover on HTTP 429 / 503 high demand')}
            </p>
            <div className="mpTierControlRow is-single">
              <ModelPickerSelect
                label={L('容灾备用模型', 'Fallback model')}
                value={canConfigureModel ? activeProfile.fallbackModelId ?? '' : ''}
                models={pickerModels}
                presetId={activeProfile.presetId}
                disabled={!canConfigureModel}
                loading={modelsLoading}
                en={en}
                subtleEmpty
                allowClear
                placeholder={L('选择备用模型（可选）...', 'Pick fallback model (optional)...')}
                clearOptionLabel={L('不启用备用切换', 'Disable fallback routing')}
                clearOptionSubLabel={L('仅使用主力模型重试', 'Retry Primary only')}
                disabledPlaceholder={L('请先配置 API Key', 'Save API key first')}
                onChange={nextModel =>
                  handleConfigChange({
                    ...activeProfile,
                    fallbackModelId: nextModel.trim() || undefined,
                  })
                }
                onRequestFetch={() => void handleFetchModels({ catalogOnly: true, silentOpen: true })}
              />
            </div>
          </div>

          {modelsError && <p className="ordisInlineNotice is-error">{modelsError}</p>}
        </div>

        <details className="ordisWebSearchDetails" style={{ marginTop: 8 }}>
          <summary>
            <span className="ordisWebSearchSummaryLeft">
              <UiIcon src="analytics.png" size={14} />
              <strong>{L('采样温度与累计费用遥测', 'Sampling Temperature & Cost Telemetry')}</strong>
              <small>
                {L(
                  `累计 ${telemetryStats.turns} 轮 · 缓存与费用统计`,
                  `${telemetryStats.turns} turns · Prompt cache & cost stats`,
                )}
              </small>
            </span>
            <span className="ordisWebSearchChevron" aria-hidden="true">▾</span>
          </summary>

          <div className="ordisWebSearchBody">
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

            <div className="ordisSubCard">
              <div className="ordisAiFieldHead">
                <span className="ordisAiFieldLabel">
                  {L('估算单价与累计缓存/费用遥测', 'Model Pricing & Cumulative Cache/Cost Telemetry')}
                </span>
                <button
                  type="button"
                  className="ordisAiActionBtn"
                  data-ordis-denylist="true"
                  onClick={() => {
                    resetAssistantTelemetryStats();
                    setTelemetryStats(readAssistantTelemetryStats());
                  }}
                >
                  <UiIcon src="repeat.png" size={11} />
                  <span>{L('清零统计', 'Reset Stats')}</span>
                </button>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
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

        <div className="ordisAiFieldBlock" style={{ opacity: configStore.persona === 'concise' ? 0.52 : 1 }}>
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
                disabled={configStore.persona === 'concise'}
                aria-checked={emotionState.glitchIntensity === value}
                className={`ordisProviderChip${emotionState.glitchIntensity === value ? ' is-active' : ''}`}
                onClick={() => void handleGlitchIntensityChange(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <OrdisStyleBookPanel
          accountScope={accountScope}
          persona={configStore.persona}
          lang={lang}
          onVisionConsentGranted={() => {
            updateDesktopEnvPrefs({ visionConsent: 'warframe_only' });
            handleConfigChange({
              ...activeProfile,
              agenticVisionConsent: 'warframe_only',
            });
          }}
        />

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

      <section className="settingGroup ordisAiSettingsGroup">
        <details className="ordisWebSearchDetails">
          <summary>
            <span className="ordisWebSearchSummaryLeft">
              <UiIcon src="search.png" size={14} />
              <strong>{L('联网搜索与配卡源', 'Web Search & Build Sources')}</strong>
              <small>{L('默认免 Key · 自动继承系统代理', 'Key-free default · System proxy')}</small>
            </span>
            <span className="ordisWebSearchChevron" aria-hidden="true">▾</span>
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

            <div className={wsConfig.advancedProvider !== 'none' ? 'ordisFieldGrid2' : 'ordisAiFieldBlock'}>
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
                <div className="ordisAiFieldBlock" data-ordis-denylist="true">
                  <span className="ordisAiFieldLabel">
                    {L('搜索 API Key（DPAPI 加密）', 'Search API Key (DPAPI)')}
                  </span>
                  <div className="ordisAiInlineRow">
                    <input
                      type="password"
                      className="ordisMonoInput"
                      data-ordis-denylist="true"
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
                        data-ordis-denylist="true"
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
                        data-ordis-denylist="true"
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
                <UiIcon
                  src={wsTestBusy ? 'repeat.png' : 'search.png'}
                  size={12}
                  className={wsTestBusy ? 'ordisSpin' : undefined}
                />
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
    </>
  );
}
