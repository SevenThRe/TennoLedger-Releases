import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from 'react-i18next';
import { native } from './api';
import { fetchProviderModels, testAssistantConnection } from './assistantClient';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  ASSISTANT_PROTOCOLS,
  ASSISTANT_PROVIDER_PRESETS,
  filterProviderModels,
  getActiveAssistantProfile,
  getAssistantPreset,
  getProviderEnvVarHints,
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
  clearAssistantProfileKey,
  listEnvAssistantKeyProfiles,
  listSavedAssistantKeyProfiles,
  migrateLegacyAssistantKey,
  saveAssistantProfileKey,
} from './assistantRuntime';
import { useMotion } from './MotionProvider';
import OrdisAvatar from './OrdisAvatar';
import ThemeSelect from './ThemeSelect';
import { useOrdisAppearance } from './useOrdisAppearance';

type NoticeState = {
  tone: 'neutral' | 'ok' | 'error';
  text: string;
};

const settingsModelsCache = new Map<string, AssistantRemoteModel[]>();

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
  try {
    window.dispatchEvent(new Event(ASSISTANT_CONFIG_UPDATED_EVENT));
  } catch {
    // Ignore non-browser test environments
  }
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

  const refreshKeyStatus = useCallback(async (profileIdForMigration?: string) => {
    const [saved, envMap] = await Promise.all([
      listSavedAssistantKeyProfiles().catch(() => [] as string[]),
      listEnvAssistantKeyProfiles().catch(() => ({}) as Record<string, string>),
    ]);
    if (profileIdForMigration && saved.includes('__legacy__') && !saved.includes(profileIdForMigration)) {
      try {
        await migrateLegacyAssistantKey(profileIdForMigration);
        const refreshed = await listSavedAssistantKeyProfiles().catch(() => saved);
        setSavedKeyProfiles(refreshed);
        setEnvKeyProfiles(envMap);
        return;
      } catch {
        // Keep existing list on migration failure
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

  useEffect(() => {
    if (!currentModelsKey) {
      setRemoteModels([]);
      return;
    }
    setRemoteModels(settingsModelsCache.get(currentModelsKey) ?? []);
  }, [currentModelsKey]);

  const hasDpapiKey = savedKeyProfiles.includes(activeProfile.id);
  const envVarName = envKeyProfiles[activeProfile.id] ?? null;
  const hasEffectiveKey = hasDpapiKey || Boolean(envVarName);
  const isLocalEndpoint = useMemo(() => isLoopbackBaseUrl(activeProfile.baseUrl), [activeProfile.baseUrl]);
  const keyRequired = activeProfile.requiresApiKey && !isLocalEndpoint;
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

  const handleConfigChange = (nextConfig: AssistantConfig) => {
    setNotice(null);
    commitStore(prev => updateActiveAssistantProfile(prev, nextConfig));
  };

  const handlePersonaChange = (persona: AssistantPersona) => {
    commitStore(prev => ({ ...prev, persona }));
  };

  const handleTraceChange = (showDeveloperTrace: boolean) => {
    commitStore(prev => ({ ...prev, showDeveloperTrace }));
  };

  const handleSaveKey = async () => {
    const trimmed = inlineKey.trim();
    if (!trimmed) return;
    setKeyBusy(true);
    setNotice(null);
    try {
      await saveAssistantProfileKey(activeProfile.id, trimmed);
      setInlineKey('');
      await refreshKeyStatus();
      window.dispatchEvent(new Event(ASSISTANT_CONFIG_UPDATED_EVENT));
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
      await refreshKeyStatus();
      window.dispatchEvent(new Event(ASSISTANT_CONFIG_UPDATED_EVENT));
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
    try {
      const result = await fetchProviderModels({
        config: activeProfile,
        profileId: activeProfile.id,
        hasSavedKey: hasEffectiveKey,
        inlineApiKey: inlineKey,
        lang,
        abortSignal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      settingsModelsCache.set(key, result.models);
      setRemoteModels(result.models);
      setModelPickerOpen(true);
      if (!activeProfile.model.trim() && result.models.length > 0) {
        handleConfigChange({ ...activeProfile, model: result.models[0].id });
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
        abortSignal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      commitStore(prev =>
        updateProfileCapabilities(prev, targetProfileId, {
          toolCalling: result.toolCalling,
          checkedAt: new Date().toISOString(),
          checkedModel: targetModel,
        }),
      );
      setNotice({
        tone: 'ok',
        text:
          result.toolCalling === 'supported'
            ? L(
                `连接正常 · ${result.latencyMs}ms · 支持本地引擎`,
                `Connected · ${result.latencyMs}ms · Tools OK`,
              )
            : L(
                `连接正常 · ${result.latencyMs}ms（${result.toolCallingWarningZh ?? '工具调用受限'}）`,
                `Connected · ${result.latencyMs}ms (${result.toolCallingWarningEn ?? 'limited tools'})`,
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
    try {
      await clearWebSearchProviderKey(wsConfig.advancedProvider);
      setWsSavedProviders(await listSavedWebSearchProviders());
      setWsNotice(L('已清除搜索密钥', 'Cleared search API key'));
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
            ) : !keyRequired ? (
              <span className="ordisStatusBadge is-gold">
                {L('本地免密', 'Local')}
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
            ) : !keyRequired ? (
              <span className="ordisStatusBadge is-gold">{L('本地端点无需密钥', 'Optional for local')}</span>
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
                    : !keyRequired
                      ? L('可选（本地 Ollama / LM Studio 无需填写）', 'Optional for local endpoints')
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
                    : L(
                        '本地回环接口无需 API Key，可直接测试连接与对话。',
                        'Loopback endpoints do not require an API key.',
                      )}
          </small>
        </div>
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
    </>
  );
}
