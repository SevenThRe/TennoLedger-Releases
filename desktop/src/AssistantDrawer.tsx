import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { native } from './api';
import {
  runAssistantTurn,
  testAssistantConnection,
  type AssistantChatMessage,
  type AssistantToolActivity,
} from './assistantClient';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_PROTOCOLS,
  ASSISTANT_PROVIDER_PRESETS,
  applyPresetToConfig,
  getAssistantPreset,
  isLoopbackBaseUrl,
  parseStoredAssistantConfig,
  serializeAssistantConfig,
  validateAssistantConfig,
  type AssistantConfig,
  type AssistantPresetId,
  type AssistantProtocol,
  type AssistantResultCard,
} from './assistantConfigModel';
import type { AssistantToolName } from './assistantModel';
import {
  buildLiveAssistantContext,
  clearAssistantApiKey,
  createTauriAssistantHooks,
  hasSavedAssistantApiKey,
  loadAssistantStaticData,
  saveAssistantApiKey,
  type AssistantStaticData,
  type LiveCollectionWithUpgrades,
} from './assistantRuntime';
import { useEscapeHandler } from './escapeStack';
import { useCollectionSnapshot } from './useCollectionSnapshot';
import { useWorld } from './WorldProvider';
import './assistantDrawer.css';

type UiMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  error?: boolean;
  tools?: AssistantToolActivity[];
  cards?: AssistantResultCard[];
};

const TOOL_LABELS: Record<AssistantToolName, { zh: string; en: string }> = {
  search_items: { zh: '搜索目录物品', en: 'Searching catalog' },
  plan_farming: { zh: '规划刷图路线', en: 'Planning farm routes' },
  get_daily_snapshot: { zh: '读取实时世界状态', en: 'Checking world state' },
  resolve_and_open_wiki: { zh: '解析 Wiki 链接', en: 'Resolving Wiki links' },
};

const SOURCE_KIND_LABELS: Record<string, { zh: string; en: string }> = {
  activity: { zh: '任务', en: 'Activity' },
  relic: { zh: '遗物', en: 'Relic' },
  region: { zh: '星球/区域', en: 'Region' },
  other: { zh: '其他', en: 'Other' },
};

function loadConfigFromStorage(): AssistantConfig {
  try {
    return parseStoredAssistantConfig(localStorage.getItem(ASSISTANT_CONFIG_STORAGE_KEY));
  } catch {
    return parseStoredAssistantConfig(null);
  }
}

export default function AssistantDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const lang = en ? 'en' : 'zh';
  const L = (zh: string, english: string) => (en ? english : zh);

  const world = useWorld();
  const snapshot = useCollectionSnapshot() as LiveCollectionWithUpgrades | null;

  const [config, setConfig] = useState<AssistantConfig>(loadConfigFromStorage);
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [keyChecked, setKeyChecked] = useState(false);
  const [inlineKey, setInlineKey] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [settingsNotice, setSettingsNotice] = useState<{
    tone: 'neutral' | 'ok' | 'error';
    text: string;
  } | null>(null);

  const [staticData, setStaticData] = useState<AssistantStaticData | null>(null);
  const [loadingContext, setLoadingContext] = useState(false);
  const [contextError, setContextError] = useState('');

  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState('');
  const [generating, setGenerating] = useState(false);
  const [activeTools, setActiveTools] = useState<AssistantToolActivity[]>([]);
  const [wikiNotice, setWikiNotice] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modelListId = useId();
  const hooks = useMemo(() => createTauriAssistantHooks(), []);

  useEscapeHandler(open, () => {
    onClose();
    return true;
  });

  useEffect(() => {
    try {
      localStorage.setItem(ASSISTANT_CONFIG_STORAGE_KEY, serializeAssistantConfig(config));
    } catch {
      // Ignore storage quota / private mode failures.
    }
  }, [config]);

  // Lazily load static catalog & DPAPI key status ONLY when opened for the first time.
  useEffect(() => {
    if (!open) return;
    let alive = true;

    if (!keyChecked) {
      void hasSavedAssistantApiKey()
        .then(saved => {
          if (!alive) return;
          setHasSavedKey(saved);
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
          if (!alive) return;
          setStaticData(data);
        })
        .catch(err => {
          if (!alive) return;
          setContextError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (alive) setLoadingContext(false);
        });
    }

    return () => {
      alive = false;
    };
  }, [open, keyChecked, staticData, loadingContext]);

  useEffect(() => {
    if (open) {
      setTimeout(() => textareaRef.current?.focus(), 30);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const node = listRef.current;
    if (node) {
      node.scrollTop = node.scrollHeight;
    }
  }, [open, messages, activeTools, generating]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const validation = useMemo(
    () => validateAssistantConfig(config, hasSavedKey, inlineKey),
    [config, hasSavedKey, inlineKey],
  );

  const activePreset = useMemo(() => getAssistantPreset(config.presetId), [config.presetId]);
  const isLocalEndpoint = useMemo(() => isLoopbackBaseUrl(config.baseUrl), [config.baseUrl]);

  const liveContext = useMemo(() => {
    if (!staticData) return null;
    return buildLiveAssistantContext(staticData, snapshot, world.status, lang);
  }, [staticData, snapshot, world.status, lang]);

  const starters = useMemo(
    () =>
      en
        ? [
            'What should I prioritize today? Check cycles, Arbitration & Fissures.',
            'Plan farming routes for my favorited items.',
            'Where is the best place to farm Orokin Cells and Neural Sensors?',
            'Look up Akimbo Slip Shot on the Warframe Wiki.',
          ]
        : [
            '今天优先刷什么？帮我看看平原周期、仲裁、裂缝和每日声望',
            '帮我规划当前收藏目标的刷图路线',
            '奥罗金电池和神经传感器去哪里刷效率最高？',
            '帮我查一下双枪滑射的灰机 Wiki 词条',
          ],
    [en],
  );

  async function handleSaveKey() {
    const trimmed = inlineKey.trim();
    if (!trimmed) {
      setSettingsNotice({
        tone: 'error',
        text: L('请先输入 API 密钥', 'Enter an API key first'),
      });
      return;
    }
    setKeyBusy(true);
    setSettingsNotice(null);
    try {
      await saveAssistantApiKey(trimmed);
      setHasSavedKey(true);
      setInlineKey('');
      setSettingsNotice({
        tone: 'ok',
        text: L('API 密钥已通过 Windows DPAPI 加密保存', 'API key encrypted and saved via Windows DPAPI'),
      });
    } catch (err) {
      setSettingsNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleClearKey() {
    setKeyBusy(true);
    setSettingsNotice(null);
    try {
      await clearAssistantApiKey();
      setHasSavedKey(false);
      setSettingsNotice({
        tone: 'neutral',
        text: L('已清除本地保存的 API 密钥', 'Cleared saved API key'),
      });
    } catch (err) {
      setSettingsNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleTestConnection() {
    setTestBusy(true);
    setSettingsNotice(null);
    const controller = new AbortController();
    try {
      const result = await testAssistantConnection({
        config,
        hasSavedKey,
        inlineApiKey: inlineKey,
        lang,
        abortSignal: controller.signal,
      });
      setSettingsNotice({
        tone: 'ok',
        text: L(
          `连接成功（${result.latencyMs}ms）：${result.reply}`,
          `Connected (${result.latencyMs}ms): ${result.reply}`,
        ),
      });
    } catch (err) {
      setSettingsNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTestBusy(false);
    }
  }

  function handleStop() {
    abortRef.current?.abort();
  }

  async function handleOpenWiki(url: string) {
    setWikiNotice('');
    try {
      await hooks.openWikiUrl?.(url);
    } catch (err) {
      setWikiNotice(err instanceof Error ? err.message : String(err));
    }
  }

  async function sendPrompt(rawText: string) {
    const prompt = rawText.trim();
    if (!prompt || generating) return;

    if (!validation.ok) {
      setSettingsOpen(true);
      const first = validation.errors[0];
      setSettingsNotice({
        tone: 'error',
        text: en ? first.messageEn : first.messageZh,
      });
      return;
    }

    let ctx = liveContext;
    if (!ctx) {
      setLoadingContext(true);
      try {
        const data = await loadAssistantStaticData();
        setStaticData(data);
        ctx = buildLiveAssistantContext(data, snapshot, world.status, lang);
      } catch (err) {
        setContextError(err instanceof Error ? err.message : String(err));
        setLoadingContext(false);
        return;
      } finally {
        setLoadingContext(false);
      }
    }

    const userMsg: UiMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: 'user',
      content: prompt,
    };

    const historyForModel: AssistantChatMessage[] = [
      ...messages
        .filter(m => !m.error && m.content.trim().length > 0)
        .slice(-14)
        .map(m => ({ role: m.role, content: m.content })),
      { role: 'user', content: prompt },
    ];

    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setGenerating(true);
    setActiveTools([]);
    setWikiNotice('');

    const controller = new AbortController();
    abortRef.current = controller;
    const turnToolLog: AssistantToolActivity[] = [];

    try {
      const response = await runAssistantTurn({
        config,
        hasSavedKey,
        inlineApiKey: inlineKey,
        lang,
        messages: historyForModel,
        ctx,
        hooks,
        abortSignal: controller.signal,
        onToolActivity: activity => {
          const existingIdx = turnToolLog.findIndex(
            entry => entry.tool === activity.tool && entry.status === 'running',
          );
          if (existingIdx >= 0) {
            turnToolLog[existingIdx] = activity;
          } else {
            turnToolLog.push(activity);
          }
          setActiveTools([...turnToolLog]);
        },
      });

      const assistantMsg: UiMessage = {
        id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'assistant',
        content:
          response.text ||
          (response.cards.length > 0
            ? L('已完成工具查询，结果见下方卡片。', 'Completed tool lookup; see cards below.')
            : L('模型未返回文本内容。', 'Model returned an empty response.')),
        tools: [...turnToolLog],
        cards: response.cards,
      };
      setMessages(prev => [...prev, assistantMsg]);
    } catch (err) {
      const aborted =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError');
      const errorText = aborted
        ? L('已停止生成。', 'Generation stopped.')
        : err instanceof Error
          ? err.message
          : String(err);
      setMessages(prev => [
        ...prev,
        {
          id: `e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'assistant',
          content: errorText,
          error: !aborted,
          tools: turnToolLog.length > 0 ? [...turnToolLog] : undefined,
        },
      ]);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setGenerating(false);
      setActiveTools([]);
    }
  }

  if (!open) return null;

  return createPortal(
    <div
      className="assistantBackdrop"
      role="presentation"
      onMouseDown={e => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="assistantDrawer"
        role="dialog"
        aria-modal="true"
        aria-label={L('AI 助手', 'AI Assistant')}
      >
        <header className="assistantHeader">
          <div className="assistantTitleWrap">
            <span className="assistantBrandIcon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z" />
                <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
              </svg>
            </span>
            <div className="assistantTitleText">
              <strong>{L('TennoLedger AI 助手', 'TennoLedger AI Assistant')}</strong>
              <small>
                {(en ? activePreset?.nameEn : activePreset?.nameZh) ?? config.presetId}
                {config.model ? ` · ${config.model}` : ''}
              </small>
            </div>
          </div>

          <div className="assistantHeaderActions">
            <button
              type="button"
              className="assistantIconBtn"
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen(v => !v)}
              title={L('模型与 API 设置', 'Provider & API settings')}
            >
              {L('设置', 'Settings')}
            </button>
            <button
              type="button"
              className="assistantIconBtn"
              disabled={generating || messages.length === 0}
              onClick={() => {
                setMessages([]);
                setWikiNotice('');
              }}
              title={L('清空对话', 'Clear conversation')}
            >
              {L('清空', 'Clear')}
            </button>
            <button
              type="button"
              className="assistantIconBtn"
              aria-label={L('关闭 AI 助手', 'Close AI Assistant')}
              title={L('关闭 (Esc)', 'Close (Esc)')}
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>

        {settingsOpen && (
          <div className="assistantSettings">
            <div className="assistantSettingsGrid">
              <div className="assistantField">
                <label htmlFor="assistant-preset">{L('服务商预设', 'Provider preset')}</label>
                <select
                  id="assistant-preset"
                  value={config.presetId}
                  onChange={e => {
                    const nextId = e.target.value as AssistantPresetId;
                    setConfig(prev => applyPresetToConfig(prev, nextId));
                    setSettingsNotice(null);
                  }}
                >
                  {ASSISTANT_PROVIDER_PRESETS.map(preset => (
                    <option key={preset.id} value={preset.id}>
                      {en ? preset.nameEn : preset.nameZh}
                    </option>
                  ))}
                </select>
              </div>

              <div className="assistantField">
                <label htmlFor="assistant-protocol">{L('接口协议', 'Protocol')}</label>
                <select
                  id="assistant-protocol"
                  value={config.protocol}
                  onChange={e => {
                    const protocol = e.target.value as AssistantProtocol;
                    setConfig(prev => ({ ...prev, protocol }));
                    setSettingsNotice(null);
                  }}
                >
                  {ASSISTANT_PROTOCOLS.map(p => (
                    <option key={p.id} value={p.id}>
                      {en ? p.labelEn : p.labelZh}
                    </option>
                  ))}
                </select>
              </div>

              <div className="assistantField full">
                <label htmlFor="assistant-base-url">{L('API Base URL', 'API Base URL')}</label>
                <input
                  id="assistant-base-url"
                  type="url"
                  value={config.baseUrl}
                  onChange={e => {
                    setConfig(prev => ({ ...prev, baseUrl: e.target.value }));
                    setSettingsNotice(null);
                  }}
                  placeholder="https://api.deepseek.com/v1"
                />
              </div>

              <div className="assistantField full">
                <label htmlFor="assistant-model">{L('模型 ID', 'Model ID')}</label>
                <input
                  id="assistant-model"
                  type="text"
                  list={modelListId}
                  value={config.model}
                  onChange={e => {
                    setConfig(prev => ({ ...prev, model: e.target.value }));
                    setSettingsNotice(null);
                  }}
                  placeholder="deepseek-chat"
                />
                {activePreset?.suggestedModels && (
                  <datalist id={modelListId}>
                    {activePreset.suggestedModels.map(m => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                )}
              </div>

              <div className="assistantField full">
                <label htmlFor="assistant-api-key">
                  <span>{L('API 密钥', 'API Key')}</span>
                  {isLocalEndpoint || !config.requiresApiKey ? (
                    <span className="assistantKeyBadge local">
                      {L('本地/可选密钥', 'Optional key')}
                    </span>
                  ) : hasSavedKey ? (
                    <span className="assistantKeyBadge saved">
                      {L('已加密保存 (DPAPI)', 'Saved (DPAPI)')}
                    </span>
                  ) : (
                    <span className="assistantKeyBadge">{L('未保存', 'Not saved')}</span>
                  )}
                </label>
                <div className="assistantKeyRow">
                  <input
                    id="assistant-api-key"
                    type="password"
                    autoComplete="off"
                    value={inlineKey}
                    onChange={e => setInlineKey(e.target.value)}
                    placeholder={
                      hasSavedKey
                        ? L('已安全保存；输入新密钥可覆盖', 'Saved securely; enter new key to replace')
                        : L('输入 API Key（不会写入明文配置）', 'Enter API Key (never saved in plaintext)')
                    }
                  />
                  {native && (
                    <button
                      type="button"
                      className="assistantSmallBtn primary"
                      disabled={keyBusy || !inlineKey.trim()}
                      onClick={() => void handleSaveKey()}
                    >
                      {L('保存', 'Save')}
                    </button>
                  )}
                  {native && hasSavedKey && (
                    <button
                      type="button"
                      className="assistantSmallBtn danger"
                      disabled={keyBusy}
                      onClick={() => void handleClearKey()}
                    >
                      {L('清除', 'Clear')}
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="assistantSettingsFooter">
              <button
                type="button"
                className="assistantSmallBtn"
                disabled={testBusy || generating}
                onClick={() => void handleTestConnection()}
              >
                {testBusy ? L('测试中…', 'Testing…') : L('测试连接', 'Test connection')}
              </button>
              {settingsNotice && (
                <span className={`assistantStatusNote ${settingsNotice.tone}`} role="status">
                  {settingsNotice.text}
                </span>
              )}
            </div>
          </div>
        )}

        <div className="assistantMessages" ref={listRef}>
          {!validation.ok && !settingsOpen && (
            <div className="assistantConfigBanner" role="status">
              <span>
                {en ? validation.errors[0].messageEn : validation.errors[0].messageZh}
              </span>
              <button
                type="button"
                className="assistantSmallBtn primary"
                onClick={() => setSettingsOpen(true)}
              >
                {L('前往配置', 'Configure')}
              </button>
            </div>
          )}

          {contextError && (
            <div className="assistantConfigBanner" role="alert">
              <span>
                {L('离线目录数据加载失败：', 'Failed to load catalog data: ')}
                {contextError}
              </span>
            </div>
          )}

          {wikiNotice && (
            <div className="assistantConfigBanner" role="alert">
              <span>{wikiNotice}</span>
            </div>
          )}

          {messages.length === 0 ? (
            <div className="assistantEmpty">
              <div className="assistantEmptyHero">
                <h3>{L('随时询问你的 Warframe 进度与刷图路线', 'Ask about your Warframe progress & farm routes')}</h3>
                <p>
                  {L(
                    '内置工具可直接读取你的本地库存、收藏、实时世界状态与掉落表，并打开已核验的灰机/英文 Wiki。',
                    'Built-in tools read your local inventory, favorites, live world state, and drop tables, plus open verified Wiki pages.',
                  )}
                </p>
              </div>
              <div className="assistantStarterList">
                {starters.map(prompt => (
                  <button
                    key={prompt}
                    type="button"
                    className="assistantStarterChip"
                    disabled={generating}
                    onClick={() => void sendPrompt(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map(msg => (
              <div
                key={msg.id}
                className={`assistantBubble ${msg.role}${msg.error ? ' error' : ''}`}
              >
                {msg.tools && msg.tools.length > 0 && (
                  <div className="assistantToolPills">
                    {msg.tools.map((t, idx) => (
                      <span
                        key={`${t.tool}-${idx}`}
                        className={`assistantToolPill ${t.status}`}
                      >
                        {t.status === 'done' ? '✓' : t.status === 'error' ? '!' : '…'}{' '}
                        {en ? TOOL_LABELS[t.tool].en : TOOL_LABELS[t.tool].zh}
                      </span>
                    ))}
                  </div>
                )}

                <div className="assistantBubbleBody">{msg.content}</div>

                {msg.cards && msg.cards.length > 0 && (
                  <div className="assistantCards">
                    {msg.cards.map(card => {
                      if (card.kind === 'wiki') {
                        return (
                          <button
                            key={card.id}
                            type="button"
                            className="assistantWikiCard"
                            onClick={() => void handleOpenWiki(card.url)}
                            title={card.url}
                          >
                            <span className="assistantWikiMeta">
                              <strong>{card.title}</strong>
                              <small>
                                {card.provider === 'huiji'
                                  ? L('灰机 Wiki', 'Huiji Wiki')
                                  : L('英文 Wiki', 'English Wiki')}
                                {card.subtitle ? ` · ${card.subtitle}` : ''}
                                {card.opened ? ` · ${L('已打开', 'Opened')}` : ''}
                              </small>
                            </span>
                            <span className="assistantWikiAction">
                              {L('打开 Wiki ↗', 'Open Wiki ↗')}
                            </span>
                          </button>
                        );
                      }

                      if (card.kind === 'farm_route') {
                        const kindLabel = SOURCE_KIND_LABELS[card.sourceKind];
                        return (
                          <div
                            key={card.id}
                            className={`assistantRouteCard${card.suggested ? ' suggested' : ''}`}
                          >
                            <div className="assistantRouteHead">
                              <strong>
                                {card.location}
                                {card.rotation ? ` · ${card.rotation}` : ''}
                              </strong>
                              <span className="assistantRouteBadges">
                                {kindLabel && (
                                  <span className="assistantBadge">
                                    {en ? kindLabel.en : kindLabel.zh}
                                  </span>
                                )}
                                {card.combinedChance != null && (
                                  <span className="assistantBadge chance">
                                    {Math.round(card.combinedChance * 1000) / 10}%
                                  </span>
                                )}
                                <span className="assistantBadge">
                                  {L(`覆盖 ${card.targetCount} 项`, `${card.targetCount} targets`)}
                                </span>
                              </span>
                            </div>
                            {card.rewards.length > 0 && (
                              <div className="assistantRouteRewards">
                                {card.rewards.map(r => (
                                  <span key={r.itemId} className="assistantRouteRewardTag">
                                    {en ? r.name : r.zh || r.name}
                                    {r.missing > 0 ? ` ×${r.missing}` : ''}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      }

                      return (
                        <div key={card.id} className="assistantPriorityCard">
                          <span>
                            {card.urgency === 'high' && (
                              <span className="assistantBadge high" style={{ marginRight: 6 }}>
                                {L('高优先', 'High')}
                              </span>
                            )}
                            <strong>{card.title}</strong>
                          </span>
                          <small>{card.detail}</small>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))
          )}

          {generating && (
            <div className="assistantBubble assistant">
              <div className="assistantToolPills" role="status" aria-live="polite">
                {activeTools.length > 0 ? (
                  activeTools.map((t, idx) => (
                    <span key={`live-${t.tool}-${idx}`} className={`assistantToolPill ${t.status}`}>
                      {t.status === 'running' ? '●' : t.status === 'done' ? '✓' : '!'}{' '}
                      {t.status === 'running'
                        ? L(`正在${TOOL_LABELS[t.tool].zh}…`, `${TOOL_LABELS[t.tool].en}…`)
                        : en
                          ? TOOL_LABELS[t.tool].en
                          : TOOL_LABELS[t.tool].zh}
                    </span>
                  ))
                ) : (
                  <span className="assistantToolPill running">
                    ● {L('正在思考…', 'Thinking…')}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        <form
          className="assistantComposer"
          onSubmit={e => {
            e.preventDefault();
            void sendPrompt(input);
          }}
        >
          <div className="assistantComposerRow">
            <textarea
              ref={textareaRef}
              rows={2}
              value={input}
              disabled={generating}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void sendPrompt(input);
                }
              }}
              placeholder={L(
                '输入问题，例如“今天刷什么”或“规划我收藏的战甲刷图路线”…',
                'Ask anything, e.g. "What should I farm today?" or "Plan my favorites"…',
              )}
              aria-label={L('向 AI 助手提问', 'Ask AI Assistant')}
            />
            {generating ? (
              <button
                type="button"
                className="assistantSendBtn stop"
                onClick={handleStop}
              >
                {L('停止', 'Stop')}
              </button>
            ) : (
              <button
                type="submit"
                className="assistantSendBtn"
                disabled={!input.trim() || loadingContext}
              >
                {L('发送', 'Send')}
              </button>
            )}
          </div>
          <div className="assistantComposerMeta">
            <span>
              {loadingContext
                ? L('正在加载离线目录与掉落表…', 'Loading catalog & drop tables…')
                : staticData
                  ? L(
                      `上下文就绪 · 目录 ${staticData.catalog.length} 项 · ${snapshot ? '已接入库存' : '未读取库存'}`,
                      `Context ready · ${staticData.catalog.length} items · ${snapshot ? 'Inventory live' : 'No inventory'}`,
                    )
                  : L('准备就绪', 'Ready')}
            </span>
            <span>Ctrl+Shift+A</span>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  );
}
