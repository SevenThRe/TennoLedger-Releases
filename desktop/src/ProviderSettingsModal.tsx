import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { modalBackdropProps, modalPanelProps, popoverMotionProps, useMotion } from './MotionProvider';
import {
  Check,
  ChevronDown,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { native } from './api';
import {
  ASSISTANT_PROTOCOLS,
  ASSISTANT_PROVIDER_PRESETS,
  filterProviderModels,
  getAssistantPreset,
  isLoopbackBaseUrl,
  validateAssistantBaseUrl,
  type AssistantConfig,
  type AssistantPresetId,
  type AssistantProfileCapabilities,
  type AssistantProtocol,
  type AssistantRemoteModel,
} from './assistantConfigModel';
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
import { useEscapeHandler } from './escapeStack';
import ThemeSelect from './ThemeSelect';

export type SettingsNotice = {
  tone: 'neutral' | 'ok' | 'error';
  text: string;
};

type ProviderSettingsModalProps = {
  open: boolean;
  en: boolean;
  config: AssistantConfig;
  capabilities?: AssistantProfileCapabilities;
  savedKeyProfiles: readonly string[];
  persona: AssistantPersona;
  showDeveloperTrace: boolean;
  hasSavedKey: boolean;
  inlineKey: string;
  keyBusy: boolean;
  testBusy: boolean;
  notice: SettingsNotice | null;
  remoteModels: AssistantRemoteModel[];
  modelsLoading: boolean;
  modelsError: string;
  modelPickerOpen: boolean;
  modelFilter: string;
  onClose: () => void;
  onSelectPreset: (presetId: AssistantPresetId) => void;
  onConfigChange: (next: AssistantConfig) => void;
  onPersonaChange: (next: AssistantPersona) => void;
  onShowDeveloperTraceChange: (next: boolean) => void;
  onInlineKeyChange: (next: string) => void;
  onSaveKey: () => void;
  onClearKey: () => void;
  onTestConnection: () => void;
  onFetchModels: (options?: { silent?: boolean; forceOpenPicker?: boolean }) => void;
  onModelPickerOpenChange: (open: boolean) => void;
  onModelFilterChange: (next: string) => void;
};

function formatContextLen(ctx?: number): string | null {
  if (!ctx || !Number.isFinite(ctx) || ctx <= 0) return null;
  if (ctx >= 1_000_000) return `${Math.round(ctx / 100_000) / 10}M`;
  if (ctx >= 1_000) return `${Math.round(ctx / 1_000)}k`;
  return String(ctx);
}

export default function ProviderSettingsModal({
  open,
  en,
  config,
  capabilities,
  savedKeyProfiles,
  persona,
  showDeveloperTrace,
  hasSavedKey,
  inlineKey,
  keyBusy,
  testBusy,
  notice,
  remoteModels,
  modelsLoading,
  modelsError,
  modelPickerOpen,
  modelFilter,
  onClose,
  onSelectPreset,
  onConfigChange,
  onPersonaChange,
  onShowDeveloperTraceChange,
  onInlineKeyChange,
  onSaveKey,
  onClearKey,
  onTestConnection,
  onFetchModels,
  onModelPickerOpenChange,
  onModelFilterChange,
}: ProviderSettingsModalProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const modelListId = useId();
  const filterInputRef = useRef<HTMLInputElement>(null);

  const [wsConfig, setWsConfig] = useState<WebSearchConfig>(() => loadStoredWebSearchConfig());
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

  useEffect(() => {
    if (!open) return;
    setWsConfig(loadStoredWebSearchConfig());
    setRelayHealth(null);
    void listSavedWebSearchProviders()
      .then(setWsSavedProviders)
      .catch(() => {});
  }, [open]);

  const updateWsConfig = (next: WebSearchConfig) => {
    if (next.relayUrl !== wsConfig.relayUrl) {
      setRelayHealth(null);
    }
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
      const list = await listSavedWebSearchProviders();
      setWsSavedProviders(list);
      setWsNotice(en ? 'Search API key saved via DPAPI' : '搜索密钥已通过 DPAPI 加密保存');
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
      const list = await listSavedWebSearchProviders();
      setWsSavedProviders(list);
      setWsNotice(en ? 'Cleared search API key' : '已清除搜索密钥');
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

  // Close picker first on Escape, otherwise close the Settings modal without closing Command Center.
  useEscapeHandler(open, () => {
    if (modelPickerOpen) {
      onModelPickerOpenChange(false);
      return true;
    }
    onClose();
    return true;
  });

  useEffect(() => {
    if (modelPickerOpen) {
      setTimeout(() => filterInputRef.current?.focus(), 20);
    }
  }, [modelPickerOpen]);

  const activePreset = useMemo(() => getAssistantPreset(config.presetId), [config.presetId]);
  const isLocalEndpoint = useMemo(() => isLoopbackBaseUrl(config.baseUrl), [config.baseUrl]);

  const pickerModels = useMemo<AssistantRemoteModel[]>(() => {
    if (remoteModels.length > 0) return remoteModels;
    return (activePreset?.suggestedModels ?? []).map(id => ({ id, label: id }));
  }, [remoteModels, activePreset]);

  const filteredPickerModels = useMemo(
    () => filterProviderModels(pickerModels, modelFilter),
    [pickerModels, modelFilter],
  );

  const keyRequired = config.requiresApiKey && !isLocalEndpoint;

  return (
    <AnimatePresence>
      {open && (
        <m.div
          key="provider-settings-modal"
          className="cmdModalBackdrop"
          role="presentation"
          onMouseDown={e => {
            if (e.target === e.currentTarget) onClose();
          }}
          {...modalBackdropProps(reduced)}
        >
          <m.section
            className="cmdModalCard"
            role="dialog"
            aria-modal="true"
            aria-label={L('模型与服务商配置', 'Provider & Model Settings')}
            {...modalPanelProps(reduced)}
          >
        <header className="cmdModalHeader">
          <div className="cmdModalTitle">
            <SlidersHorizontal size={15} strokeWidth={1.9} />
            <h3>{L('模型与服务商配置', 'Provider & Model Settings')}</h3>
          </div>
          <button
            type="button"
            className="cmdIconBtn"
            aria-label={L('关闭配置', 'Close settings')}
            title={L('关闭 (Esc)', 'Close (Esc)')}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>

        <div className="cmdModalBody">
          {/* 1. Provider Preset Grid */}
          <div className="cmdFieldGroup">
            <div className="cmdFieldHeader">
              <span className="cmdFieldLabel">{L('服务商预设', 'Provider Preset')}</span>
              <span className="cmdFieldHint">
                {L(`${ASSISTANT_PROVIDER_PRESETS.length} 个主流接口`, `${ASSISTANT_PROVIDER_PRESETS.length} presets`)}
              </span>
            </div>
            <div className="cmdPresetGrid" role="radiogroup" aria-label={L('服务商预设', 'Provider Preset')}>
              {ASSISTANT_PROVIDER_PRESETS.map(preset => {
                const selected = config.presetId === preset.id;
                const hasProfileKey = savedKeyProfiles.includes(preset.id);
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
                    className={'cmdPresetChip' + (selected ? ' is-active' : '')}
                    title={
                      (en ? preset.nameEn : preset.nameZh) +
                      (hasProfileKey ? (en ? ' · Key saved' : ' · 已存密钥') : '')
                    }
                    onClick={() => {
                      onSelectPreset(preset.id as AssistantPresetId);
                      onModelPickerOpenChange(false);
                    }}
                  >
                    {hasProfileKey && <i className="cmdPresetKeyDot" aria-hidden="true" />}
                    <span>{shortName || preset.id}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Protocol & Base URL */}
          <div className="cmdFieldRow2">
            <div className="cmdFieldGroup">
              <span className="cmdFieldLabel">{L('接口协议', 'Protocol')}</span>
              <ThemeSelect
                label={L('接口协议', 'Protocol')}
                value={config.protocol}
                options={ASSISTANT_PROTOCOLS.map(p => [p.id, en ? p.labelEn : p.labelZh] as const)}
                onChange={value =>
                  onConfigChange({
                    ...config,
                    protocol: value as AssistantProtocol,
                  })
                }
              />
            </div>

            <label className="cmdFieldGroup">
              <span className="cmdFieldLabel">API Base URL</span>
              <input
                type="url"
                className="cmdInput cmdMono"
                placeholder="https://api.deepseek.com/v1"
                value={config.baseUrl}
                onChange={e =>
                  onConfigChange({
                    ...config,
                    baseUrl: e.target.value,
                  })
                }
              />
            </label>
          </div>

          {/* 3. Live Model Combobox */}
          <div className="cmdFieldGroup">
            <div className="cmdFieldHeader">
              <span className="cmdFieldLabel">
                {L('对话模型 ID', 'Model ID')}
                {capabilities?.checkedModel === config.model.trim() &&
                  capabilities.toolCalling === 'supported' && (
                    <span className="cmdCapBadge is-mint">
                      {L('支持本地引擎', 'Tools OK')}
                    </span>
                  )}
                {capabilities?.checkedModel === config.model.trim() &&
                  capabilities.toolCalling === 'unsupported' && (
                    <span className="cmdCapBadge is-warn">
                      {L('不支持工具调用', 'No Tools')}
                    </span>
                  )}
              </span>
              <span className="cmdFieldHint">
                {remoteModels.length > 0
                  ? L(`已拉取 ${remoteModels.length} 个在线模型`, `${remoteModels.length} live models loaded`)
                  : L('可手动输入或在线拉取列表', 'Type manually or fetch live list')}
              </span>
            </div>

            <div className="cmdModelComboRow">
              <div className="cmdModelInputWrap">
                <input
                  type="text"
                  className="cmdInput cmdMono"
                  list={modelListId}
                  placeholder="deepseek-chat / gpt-4.1-mini / claude-sonnet-4"
                  value={config.model}
                  onChange={e => onConfigChange({ ...config, model: e.target.value })}
                  onFocus={() => {
                    if (pickerModels.length > 0) onModelPickerOpenChange(true);
                  }}
                />
                {pickerModels.length > 0 && (
                  <button
                    type="button"
                    className="cmdModelDropToggle"
                    aria-label={L('展开模型列表', 'Toggle model list')}
                    aria-expanded={modelPickerOpen}
                    onClick={() => onModelPickerOpenChange(!modelPickerOpen)}
                  >
                    <ChevronDown size={14} className={modelPickerOpen ? 'cmdRot180' : undefined} />
                  </button>
                )}
              </div>

              <button
                type="button"
                className="cmdBtnSecondary"
                disabled={modelsLoading}
                onClick={() => onFetchModels({ silent: false, forceOpenPicker: true })}
              >
                {modelsLoading ? (
                  <Loader2 size={13} className="cmdSpin" />
                ) : (
                  <RefreshCw size={13} />
                )}
                <span>{L('拉取模型', 'Fetch')}</span>
                {remoteModels.length > 0 && (
                  <span className="cmdCountBadgeMint">{remoteModels.length}</span>
                )}
              </button>
            </div>

            <datalist id={modelListId}>
              {pickerModels.map(m => (
                <option key={m.id} value={m.id}>
                  {m.label !== m.id ? m.label : undefined}
                </option>
              ))}
            </datalist>

            {modelsError && <p className="cmdInlineError">{modelsError}</p>}

            <AnimatePresence>
              {modelPickerOpen && pickerModels.length > 0 && (
                <m.div
                  key="provider-model-popover"
                  className="cmdModelPopover"
                  role="listbox"
                  aria-label={L('选择模型', 'Select model')}
                  {...popoverMotionProps(reduced, 'bottom')}
                >
                <div className="cmdModelSearchBar">
                  <Search size={13} />
                  <input
                    ref={filterInputRef}
                    type="text"
                    className="cmdModelSearchInput"
                    placeholder={L('搜索模型 ID 或名称…', 'Filter models…')}
                    value={modelFilter}
                    onChange={e => onModelFilterChange(e.target.value)}
                  />
                  {modelFilter && (
                    <button
                      type="button"
                      className="cmdMiniClearBtn"
                      aria-label={L('清空筛选', 'Clear filter')}
                      onClick={() => onModelFilterChange('')}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                <div className="cmdModelOptions">
                  {filteredPickerModels.length === 0 ? (
                    <div className="cmdModelEmpty">
                      {L('没有匹配的模型，可直接在上方输入框填写任意模型 ID', 'No matching models; type any ID directly above.')}
                    </div>
                  ) : (
                    filteredPickerModels.slice(0, 120).map(item => {
                      const active = config.model.trim() === item.id;
                      const ctxStr = formatContextLen(item.contextLength);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={'cmdModelOption' + (active ? ' is-selected' : '')}
                          onClick={() => {
                            onConfigChange({ ...config, model: item.id });
                            onModelPickerOpenChange(false);
                          }}
                        >
                          <div className="cmdModelOptionMain">
                            <span className="cmdModelOptionId">{item.id}</span>
                            {item.label && item.label !== item.id && (
                              <span className="cmdModelOptionLabel">{item.label}</span>
                            )}
                          </div>
                          <div className="cmdModelOptionMeta">
                            {item.ownedBy && <span className="cmdMicroTag">{item.ownedBy}</span>}
                            {ctxStr && <span className="cmdMicroTag cmdTabular">{ctxStr}</span>}
                            {active && <Check size={14} className="cmdMintIcon" />}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </m.div>
              )}
            </AnimatePresence>
          </div>

          {/* 4. API Key & Windows DPAPI Security Bar */}
          <div className="cmdFieldGroup">
            <div className="cmdFieldHeader">
              <span className="cmdFieldLabel">API Key</span>
              {hasSavedKey ? (
                <span className="cmdShieldBadge is-mint">
                  <ShieldCheck size={13} />
                  {L('Windows DPAPI 已加密保护', 'Encrypted via Windows DPAPI')}
                </span>
              ) : !keyRequired ? (
                <span className="cmdShieldBadge is-gold">
                  <ShieldAlert size={13} />
                  {L('本地/免密钥端点', 'Local / Optional Key')}
                </span>
              ) : (
                <span className="cmdShieldBadge is-muted">
                  <ShieldAlert size={13} />
                  {L('尚未保存密钥', 'No key saved')}
                </span>
              )}
            </div>

            <div className="cmdKeyRow">
              <input
                type="password"
                className="cmdInput cmdMono"
                autoComplete="off"
                placeholder={
                  hasSavedKey
                    ? L('已安全保存 · 输入新密钥以覆盖', 'Saved securely · type to replace')
                    : !keyRequired
                      ? L('可选（本地 Ollama / LM Studio 无需填写）', 'Optional for local endpoints')
                      : L('输入 API Key（sk-...）', 'Enter API Key (sk-...)')
                }
                value={inlineKey}
                onChange={e => onInlineKeyChange(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && inlineKey.trim() && native && !keyBusy) {
                    e.preventDefault();
                    onSaveKey();
                  }
                }}
              />
              {native && (
                <button
                  type="button"
                  className="cmdBtnGoldSubtle"
                  disabled={keyBusy || !inlineKey.trim()}
                  onClick={onSaveKey}
                >
                  {keyBusy ? <Loader2 size={13} className="cmdSpin" /> : <ShieldCheck size={13} />}
                  <span>{L('保存', 'Save')}</span>
                </button>
              )}
              {native && hasSavedKey && (
                <button
                  type="button"
                  className="cmdBtnCrimsonGhost"
                  disabled={keyBusy}
                  title={L('清除已保存的密钥', 'Clear saved key')}
                  onClick={onClearKey}
                >
                  <Trash2 size={13} />
                  <span>{L('清除', 'Clear')}</span>
                </button>
              )}
            </div>

            {!native && (
              <p className="cmdFieldNote">
                {L(
                  '浏览器预览模式：密钥仅保留在当前页面内存中；桌面版将按服务商独立使用 Windows DPAPI 加密存储。',
                  'Browser preview: key stays in memory only. Desktop app encrypts keys per provider via Windows DPAPI.',
                )}
              </p>
            )}
          </div>

          {/* 5. Ordis Persona & Developer Diagnostics */}
          <div className="cmdFieldRow2">
            <div className="cmdFieldGroup">
              <span className="cmdFieldLabel">{L('Ordis 回复风格', 'Ordis Voice')}</span>
              <div className="cmdPersonaRow" role="radiogroup" aria-label={L('回复风格', 'Ordis Voice')}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={persona === 'ordis'}
                  className={'cmdPresetChip' + (persona === 'ordis' ? ' is-active' : '')}
                  onClick={() => onPersonaChange('ordis')}
                >
                  {L('中枢 Ordis', 'Cephalon Ordis')}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={persona === 'concise'}
                  className={'cmdPresetChip' + (persona === 'concise' ? ' is-active' : '')}
                  onClick={() => onPersonaChange('concise')}
                >
                  {L('极简精炼', 'Concise')}
                </button>
              </div>
            </div>

            <div className="cmdFieldGroup">
              <span className="cmdFieldLabel">{L('可观测性与诊断', 'Diagnostics')}</span>
              <label className="cmdTraceToggle">
                <input
                  type="checkbox"
                  checked={showDeveloperTrace}
                  onChange={e => onShowDeveloperTraceChange(e.target.checked)}
                />
                <span>{L('展开显示工具 Trace 与 Token 明细', 'Show tool Trace & Token usage')}</span>
              </label>
            </div>
          </div>

          {/* 6. Web Search & Build Sources (zero-key built-in + optional relay/BYO) */}
          <details className="cmdWebSearchDetails">
            <summary className="cmdFieldLabel">
              <Globe size={13} />
              <span>
                {L(
                  '联网搜索与配卡源（默认免 Key 可用 · 自动继承系统代理）',
                  'Web Search & Build Sources (Key-free default · System Proxy)',
                )}
              </span>
              <ChevronDown size={13} className="cmdWebSearchChevron" aria-hidden="true" />
            </summary>

            <div className="cmdWebSearchBody">
              <label className="cmdTraceToggle">
                <input
                  type="checkbox"
                  checked={wsConfig.enabled}
                  onChange={e => updateWsConfig({ ...wsConfig, enabled: e.target.checked })}
                />
                <span>
                  {L(
                    '启用 Ordis 联网检索最新配卡与攻略（默认使用灰机/官方 Wiki 与 r/Warframe 公开源）',
                    'Enable Ordis web search (uses built-in Huiji/Official Wiki & r/Warframe public sources by default)',
                  )}
                </span>
              </label>

              <label className="cmdFieldGroup">
                <span className="cmdFieldLabel">
                  {L('可选：共享/自托管搜索中转地址（无需填 Key）', 'Optional: Shared / Self-Hosted Relay URL')}
                </span>
                <input
                  type="url"
                  className="cmdInput cmdMono"
                  placeholder="https://search.example.com (services/ordis-search)"
                  value={wsConfig.relayUrl}
                  onChange={e => updateWsConfig({ ...wsConfig, relayUrl: e.target.value })}
                />
              </label>

              <div className="cmdFieldRow2">
                <div className="cmdFieldGroup">
                  <span className="cmdFieldLabel">
                    {L('进阶：自备搜索引擎（可选）', 'Advanced: BYO Search Engine (Optional)')}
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
                  <label className="cmdFieldGroup">
                    <span className="cmdFieldLabel">SearXNG URL</span>
                    <input
                      type="url"
                      className="cmdInput cmdMono"
                      placeholder="http://127.0.0.1:8080"
                      value={wsConfig.searxngUrl}
                      onChange={e => updateWsConfig({ ...wsConfig, searxngUrl: e.target.value })}
                    />
                  </label>
                )}

                {wsConfig.advancedProvider !== 'none' &&
                  wsConfig.advancedProvider !== 'searxng' && (
                    <div className="cmdFieldGroup">
                      <span className="cmdFieldLabel">
                        {L('搜索 API Key（DPAPI 加密）', 'Search API Key (DPAPI)')}
                      </span>
                      <div className="cmdKeyRow">
                        <input
                          type="password"
                          className="cmdInput cmdMono"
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
                            className="cmdBtnGoldSubtle"
                            disabled={wsKeyBusy || !wsInlineKey.trim()}
                            onClick={() => void handleSaveWsKey()}
                          >
                            {L('保存', 'Save')}
                          </button>
                        )}
                        {native && wsSavedProviders.includes(wsConfig.advancedProvider) && (
                          <button
                            type="button"
                            className="cmdBtnCrimsonGhost"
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

              <div className="cmdModalTestWrap">
                <button
                  type="button"
                  className="cmdBtnSecondary"
                  disabled={wsTestBusy}
                  onClick={() => void handleTestWebSearch()}
                >
                  {wsTestBusy ? <Loader2 size={12} className="cmdSpin" /> : <Globe size={12} />}
                  <span>{L('检测联网源连通性', 'Test Search Connectivity')}</span>
                </button>
                {wsReport && (
                  <span className="cmdFieldHint">
                    {L('国内源', 'Domestic')}: {wsReport.domesticOk ? '✓' : '✗'} ·{' '}
                    {L('海外源', 'Intl')}: {wsReport.internationalOk ? '✓' : '✗'}
                    {wsReport.proxyHint === 'international_unreachable'
                      ? L('（开启系统代理可增强海外配卡检索）', ' (Enable system proxy for intl builds)')
                      : ''}
                  </span>
                )}
                {wsConfig.relayUrl.trim() && relayHealth && (
                  <span
                    className={`cmdCapBadge ${relayHealth.ok ? 'is-mint' : 'is-warn'}`}
                    title={
                      relayHealth.ok
                        ? L('搜索中转服务 /health 检测正常', 'Search relay /health check OK')
                        : L('无法连接搜索中转服务 /health', 'Search relay /health check failed')
                    }
                  >
                    Relay /health:{' '}
                    {relayHealth.ok
                      ? `✓${relayHealth.provider ? ` ${relayHealth.provider}` : ''}${relayHealth.configured === false ? (en ? ' (no key)' : '（未配 Key）') : ''}`
                      : '✗'}
                  </span>
                )}
                {wsNotice && <span className="cmdFieldHint">{wsNotice}</span>}
              </div>
            </div>
          </details>
        </div>

        <footer className="cmdModalFooter">
          <div className="cmdModalTestWrap">
            <button
              type="button"
              className="cmdBtnSecondary"
              disabled={testBusy}
              onClick={onTestConnection}
            >
              {testBusy ? <Loader2 size={13} className="cmdSpin" /> : <Zap size={13} />}
              <span>{L('测试连接', 'Test Connection')}</span>
            </button>
            {notice && (
              <span className={`cmdTestPill is-${notice.tone}`} title={notice.text}>
                {notice.text}
              </span>
            )}
          </div>

          <button type="button" className="cmdBtnPrimaryGold" onClick={onClose}>
            {L('完成', 'Done')}
          </button>
        </footer>
          </m.section>
        </m.div>
      )}
    </AnimatePresence>
  );
}
