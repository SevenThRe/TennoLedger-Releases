import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  Eye,
  Pin,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { native } from './api';
import { localizeBackendError } from './backendErrorModel';
import { panelSwitchMotionProps, TabPill, useMotion } from './MotionProvider';
import type { AssistantPersona } from './assistant/promptModel';
import {
  isSuspiciousStyleQuote,
  type OrdisStyleQuote,
  type StyleQuoteSource,
} from './assistant/styleCorpusModel';
import {
  BUILT_IN_STYLE_PROFILES,
  normalizeStyleProfileId,
  type PersonaStyleProfile,
} from './assistant/styleProfileModel';
import {
  analyzeRepliesStyleDrift,
  type StyleDriftSummary,
  type StyleReflectionRecord,
  type StyleReplySample,
} from './assistant/styleReflectionModel';
import {
  listAssistantSessions,
  loadAssistantSession,
} from './assistant/sessionRuntime';
import {
  configureSubtitleObserver,
  deleteStyleQuote,
  getSubtitleObserverStatus,
  listStyleQuotes,
  listStyleReflections,
  loadStyleProfileOverride,
  probeSubtitleObserverNow,
  saveStyleProfileOverride,
  saveStyleReflection,
  subscribeOrdisStyleUpdated,
  updateStyleQuote,
  upsertStyleQuote,
  type SubtitleObserverStatus,
} from './assistant/styleRuntime';
import type { WikiLanguage } from './wiki';

type Props = {
  accountScope?: string | null;
  persona: AssistantPersona;
  lang: WikiLanguage;
  onVisionConsentGranted?: () => void;
};

type SourceFilter = 'all' | StyleQuoteSource;

const RHETORIC_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  polite_to_violent_flip: { zh: '体面突转暴躁', en: 'Polite->Glitch Flip' },
  dad_pun: { zh: '冷笑话双关', en: 'Dad Pun' },
  overprotective: { zh: '过度护主', en: 'Overprotective' },
  self_deprecating_glitch: { zh: '故障自嘲', en: 'Glitch Aside' },
  lore_slip: { zh: '记忆/骨兽残响', en: 'Lore Slip' },
  deadpan: { zh: '冷面吐槽', en: 'Deadpan' },
};

const SCENE_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  orbiter_idle: { zh: '轨道舱闲聊', en: 'Orbiter Idle' },
  foundry: { zh: '铸造厂', en: 'Foundry' },
  arsenal: { zh: '军械库', en: 'Arsenal' },
  mission_return: { zh: '任务归来', en: 'Mission Return' },
  defeat_comfort: { zh: '黑脸/安抚', en: 'Comfort' },
  market_trade: { zh: '市场交易', en: 'Market Trade' },
  rare_drop: { zh: '稀有出货', en: 'Rare Drop' },
  quest_lore: { zh: '剧情/设定', en: 'Quest Lore' },
};

export function OrdisStyleBookPanel({
  accountScope,
  persona,
  lang,
  onVisionConsentGranted,
}: Props) {
  const en = lang === 'en';
  const motion = useMotion(); const { reduced } = motion;
  const L = useCallback((zhText: string, enText: string) => (en ? enText : zhText), [en]);
  const styleProfileId = normalizeStyleProfileId(persona);
  const baseProfile: PersonaStyleProfile =
    styleProfileId === 'concise'
      ? BUILT_IN_STYLE_PROFILES.concise
      : BUILT_IN_STYLE_PROFILES.ordis;

  const [expanded, setExpanded] = useState(false);
  const [quotes, setQuotes] = useState<OrdisStyleQuote[]>([]);
  const [reflections, setReflections] = useState<StyleReflectionRecord[]>([]);
  const [observerStatus, setObserverStatus] = useState<SubtitleObserverStatus | null>(null);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [newQuoteText, setNewQuoteText] = useState('');
  const [busy, setBusy] = useState(false);
  const [probing, setProbing] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [driftSummary, setDriftSummary] = useState<StyleDriftSummary | null>(null);
  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const accountScopeRef = useRef(accountScope);
  accountScopeRef.current = accountScope;
  const styleProfileIdRef = useRef(styleProfileId);
  styleProfileIdRef.current = styleProfileId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadAll = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const [list, status, refl] = await Promise.all([
      listStyleQuotes({
        accountScope,
        styleProfileId,
        lang,
        limit: 200,
      }).catch(() => [] as OrdisStyleQuote[]),
      getSubtitleObserverStatus().catch(() => null),
      listStyleReflections({
        accountScope,
        styleProfileId,
        lang,
        limit: 6,
      }).catch(() => [] as StyleReflectionRecord[]),
    ]);
    if (!mountedRef.current || loadSeqRef.current !== seq) return;
    setQuotes(list);
    setObserverStatus(status);
    setReflections(refl);
  }, [accountScope, styleProfileId, lang]);

  useEffect(() => {
    void loadAll();
    const off = subscribeOrdisStyleUpdated(() => {
      void loadAll();
    });
    return off;
  }, [loadAll]);

  const counts = useMemo(() => {
    let observed = 0;
    let seed = 0;
    let curated = 0;
    let enabled = 0;
    for (const q of quotes) {
      if (q.source === 'observed') observed += 1;
      else if (q.source === 'seed') seed += 1;
      else curated += 1;
      if (q.enabled) enabled += 1;
    }
    return { total: quotes.length, observed, seed, curated, enabled };
  }, [quotes]);

  const filteredQuotes = useMemo(() => {
    if (sourceFilter === 'all') return quotes;
    return quotes.filter(q => q.source === sourceFilter);
  }, [quotes, sourceFilter]);

  const handleToggleObserver = async (nextEnabled: boolean) => {
    if (!native || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      let currentStatus = await getSubtitleObserverStatus();
      if (nextEnabled && currentStatus && !currentStatus.visionConsentGranted) {
        await invoke('set_vision_consent', { consent: 'warframe_only' });
        onVisionConsentGranted?.();
      }
      const nextStatus = await configureSubtitleObserver({
        enabled: nextEnabled,
        banterEnabled: currentStatus?.banterEnabled ?? true,
        styleProfileId,
        observerSpeaker: baseProfile.observerSpeaker ?? 'ordis',
        lang,
        accountScope,
      });
      if (!mountedRef.current) return;
      setObserverStatus(nextStatus);
      const prevOverride = await loadStyleProfileOverride(accountScope, styleProfileId, lang);
      await saveStyleProfileOverride(accountScope, {
        profileId: styleProfileId,
        displayName: en ? baseProfile.displayNameEn : baseProfile.displayNameZh,
        lang,
        styleDnaVersion: prevOverride?.styleDnaVersion ?? baseProfile.styleDnaVersion,
        voiceRulesText:
          prevOverride?.voiceRulesText ??
          (en ? baseProfile.rhythmRulesEn : baseProfile.rhythmRulesZh),
        antiSlopJson:
          prevOverride?.antiSlopJson ??
          JSON.stringify(en ? baseProfile.antiSlopForbiddenEn : baseProfile.antiSlopForbiddenZh),
        enableStyleRag: prevOverride?.enableStyleRag ?? baseProfile.enableStyleRag,
        observerEnabled: Boolean(nextStatus?.enabled),
        observerSpeaker: baseProfile.observerSpeaker ?? 'ordis',
      });
      if (!mountedRef.current) return;
      setFeedback(
        nextStatus?.enabled
          ? L(
              '已开启游戏内字幕观测（仅在无边框窗口下通过本地 Windows OCR 提取，不读取游戏内存）。',
              'In-game subtitle observer enabled (local Windows OCR on authorized frames only; never reads game memory).',
            )
          : L('已关闭游戏内字幕观测。', 'In-game subtitle observer disabled.'),
      );
    } catch (err) {
      if (mountedRef.current) setFeedback(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleToggleBanter = async (nextBanter: boolean) => {
    if (!native || busy) return;
    setBusy(true);
    try {
      const nextStatus = await configureSubtitleObserver({
        enabled: observerStatus?.enabled ?? false,
        banterEnabled: nextBanter,
        styleProfileId,
        observerSpeaker: baseProfile.observerSpeaker ?? 'ordis',
        lang,
        accountScope,
      });
      if (mountedRef.current) setObserverStatus(nextStatus);
    } catch (err) {
      if (mountedRef.current) setFeedback(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleProbeNow = async () => {
    if (!native || probing) return;
    setProbing(true);
    setFeedback(null);
    try {
      const res = await probeSubtitleObserverNow();
      if (!mountedRef.current) return;
      if (res.savedQuote) {
        setFeedback(
          L(
            `捕获成功（${res.reason === 'captured_new' ? '新增语录' : '已有语录计数 +1'}）：「${res.savedQuote.cleanText}」`,
            `Captured (${res.reason}): "${res.savedQuote.cleanText}"`,
          ),
        );
        await loadAll();
      } else {
        setFeedback(
          L(
            `已试抓一次：${res.matchedPortrait ? '检测到中枢通讯框' : '未检测到 Ordis 通讯框'}，OCR 原始文本：${res.rawOcrText.slice(0, 60) || '（空）'}`,
            `Probe completed (${res.reason}): portrait=${res.matchedPortrait}, OCR="${res.rawOcrText.slice(0, 60) || '(empty)'}"`,
          ),
        );
      }
    } catch (err) {
      if (mountedRef.current) setFeedback(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setProbing(false);
    }
  };

  const handleAddCuratedQuote = async () => {
    const trimmed = newQuoteText.trim();
    if (!trimmed) return;
    if (isSuspiciousStyleQuote(trimmed)) {
      setFeedback(
        L(
          '该文本过短或包含被禁止的指令/敏感格式，未收录。',
          'Quote is too short or rejected by prompt-injection hygiene.',
        ),
      );
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const saved = await upsertStyleQuote(accountScope, {
        styleProfileId,
        lang,
        source: 'curated',
        rawText: trimmed,
        userPinned: true,
      });
      if (!mountedRef.current) return;
      if (saved) {
        setNewQuoteText('');
        setFeedback(L('已手动收录并置顶到当前风格语录库。', 'Saved and pinned to active style profile.'));
        await loadAll();
      }
    } catch (err) {
      if (mountedRef.current) setFeedback(localizeBackendError(err, lang));
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const handleToggleQuoteEnabled = async (q: OrdisStyleQuote) => {
    if (!native) return;
    try {
      await updateStyleQuote(accountScope, q.id, { enabled: !q.enabled });
      if (mountedRef.current) await loadAll();
    } catch (err) {
      if (mountedRef.current) setFeedback(localizeBackendError(err, lang));
    }
  };

  const handleToggleQuotePinned = async (q: OrdisStyleQuote) => {
    if (!native) return;
    try {
      await updateStyleQuote(accountScope, q.id, { userPinned: !q.userPinned });
      if (mountedRef.current) await loadAll();
    } catch (err) {
      if (mountedRef.current) setFeedback(localizeBackendError(err, lang));
    }
  };

  const handleDeleteQuote = async (q: OrdisStyleQuote) => {
    if (!native) return;
    try {
      await deleteStyleQuote(accountScope, q.id);
      if (mountedRef.current) await loadAll();
    } catch (err) {
      if (mountedRef.current) setFeedback(localizeBackendError(err, lang));
    }
  };

  const handleRunDriftCheck = async () => {
    if (busy) return;
    const targetScope = accountScope;
    const targetProfile = styleProfileId;
    const startSeq = loadSeqRef.current;
    setBusy(true);
    setFeedback(null);
    try {
      const sessions = await listAssistantSessions(targetScope).catch(() => []);
      const replies: StyleReplySample[] = [];
      for (const s of sessions.slice(0, 4)) {
        if (replies.length >= 16) break;
        const detail = await loadAssistantSession(targetScope, s.id).catch(() => null);
        if (!detail || !Array.isArray(detail.messages)) continue;
        let lastUserPrompt = '';
        for (const msg of detail.messages) {
          if (msg.role === 'user') {
            lastUserPrompt = msg.content.trim();
          } else if (msg.role === 'assistant' && !msg.error && msg.content.trim()) {
            replies.push({
              id: msg.id,
              userPrompt: lastUserPrompt,
              assistantReply: msg.content.trim(),
            });
            if (replies.length >= 16) break;
          }
        }
      }
      if (
        !mountedRef.current ||
        loadSeqRef.current !== startSeq ||
        accountScopeRef.current !== targetScope ||
        styleProfileIdRef.current !== targetProfile
      ) {
        return;
      }
      const summary = analyzeRepliesStyleDrift({
        quotes,
        replies,
        lang,
        profile: baseProfile,
      });
      setDriftSummary(summary);
      if (summary.evaluatedReplyCount === 0) {
        setFeedback(
          L(
            '当前账号暂无近期助手回复可供体检，已跳过空草稿写入。',
            'No recent assistant replies found for this account; skipped empty reflection draft.',
          ),
        );
        return;
      }
      if (native) {
        await saveStyleReflection(targetScope, {
          styleProfileId: targetProfile,
          lang,
          styleDnaVersion: baseProfile.styleDnaVersion,
          observedQuoteCount: counts.observed,
          evaluatedReplyCount: summary.evaluatedReplyCount,
          metricsJson: JSON.stringify(summary),
          aiSlopFindingsJson: JSON.stringify(summary.topAiSlopPhrases),
          proposedRulesJson: JSON.stringify(summary.recommendedAdjustments),
          status: 'draft',
        });
        if (
          mountedRef.current &&
          accountScopeRef.current === targetScope &&
          styleProfileIdRef.current === targetProfile
        ) {
          await loadAll();
        }
      }
    } catch (err) {
      if (mountedRef.current && accountScopeRef.current === targetScope) {
        setFeedback(localizeBackendError(err, lang));
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const isConcise = styleProfileId === 'concise';

  return (
    <div className="ordisStyleBookPanel">
      <div className="ordisStyleBookHead">
        <div>
          <span className="ordisAiFieldLabel" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Eye size={14} />
            {L('语录观测与风格学习（与桌面皮肤解耦）', 'Quote Observer & Style Learning (Decoupled from Skin)')}
          </span>
          <small className="ordisAiFieldNote">
            {L(
              `当前风格配置：${baseProfile.displayNameZh} · 有效样本 ${counts.enabled}/${counts.total}（实机捕获 ${counts.observed} · 内置 ${counts.seed} · 手动 ${counts.curated}）`,
              `Active style profile: ${baseProfile.displayNameEn} · Active quotes ${counts.enabled}/${counts.total} (Observed ${counts.observed} · Seed ${counts.seed} · Curated ${counts.curated})`,
            )}
          </small>
        </div>
        <button
          type="button"
          className="ordisProviderChip"
          aria-expanded={expanded}
          onClick={() => setExpanded(prev => !prev)}
        >
          {expanded ? L('收起语录簿', 'Hide Style Book') : L('展开语录簿', 'Open Style Book')}
        </button>
      </div>

      {!isConcise && native && (
        <div className="ordisStyleBookControls">
          <label className="settingRow" style={{ margin: 0 }}>
            <div>
              <span>{L('观测游戏内 Ordis 字幕并自动学习', 'Observe in-game Ordis subtitles automatically')}</span>
              <small>
                {L(
                  '默认关闭。开启后通过 EE.log 通讯线索 + 轨道舱局部 ROI 调用 Windows 本地 OCR 记录官方台词（不读游戏内存，无云端费用；建议无边框全屏）。',
                  'Off by default. Uses EE.log transmission hints + local Windows OCR on subtitle ROI (never reads game memory; borderless fullscreen recommended).',
                )}
              </small>
            </div>
            <input
              type="checkbox"
              role="switch"
              disabled={busy}
              checked={Boolean(observerStatus?.enabled)}
              onChange={e => void handleToggleObserver(e.target.checked)}
            />
          </label>

          <AnimatePresence initial={false}>
            {observerStatus?.enabled && (
              <m.label
                key="banter-row"
                className="settingRow"
                style={{ margin: 0 }}
                {...panelSwitchMotionProps(motion)}
              >
                <div>
                  <span>{L('轨道舱非战斗实时接梗彩蛋', 'Orbiter non-combat live banter')}</span>
                  <small>
                    {L(
                      '游戏内 Ordis 开口后，桌面伴侣在轨道舱内低频率冒泡接一句轻吐槽（战斗中绝不打扰）。',
                      'Occasionally reacts in the Orbiter when in-game Ordis speaks (never interrupts combat).',
                    )}
                  </small>
                </div>
                <input
                  type="checkbox"
                  role="switch"
                  disabled={busy}
                  checked={Boolean(observerStatus?.banterEnabled)}
                  onChange={e => void handleToggleBanter(e.target.checked)}
                />
              </m.label>
            )}
          </AnimatePresence>

          <div className="ordisStyleBookActions">
            <button
              type="button"
              className="ordisProviderChip"
              disabled={probing || !observerStatus?.visionConsentGranted}
              onClick={() => void handleProbeNow()}
            >
              <RefreshCw size={13} className={probing ? 'ordisSpin' : undefined} />
              {probing ? L('正在试抓字幕…', 'Probing…') : L('立即试抓一次游戏字幕', 'Test Capture Now')}
            </button>
            <button
              type="button"
              className="ordisProviderChip"
              disabled={busy}
              onClick={() => void handleRunDriftCheck()}
            >
              <Sparkles size={13} />
              {L('语料韵律体检', 'Cadence Check')}
            </button>
            {observerStatus && (
              <small className="ordisAiFieldHint">
                {L(
                  `本次会话已捕获 ${observerStatus.totalCapturedSession} 条 · 阶段：${observerStatus.currentMissionPhase}`,
                  `Session captured: ${observerStatus.totalCapturedSession} · Phase: ${observerStatus.currentMissionPhase}`,
                )}
              </small>
            )}
          </div>
        </div>
      )}

      {isConcise && (
        <small className="ordisAiFieldNote">
          {L(
            '极简精炼模式已关闭 Style-RAG 风格范例注入与字幕观测；切换回「中枢 Ordis」风格即可启用。',
            'Concise profile disables Style-RAG injection and subtitle observation; switch back to Cephalon Ordis to enable.',
          )}
        </small>
      )}

      <AnimatePresence initial={false}>
        {feedback && (
          <m.div
            key="style-feedback"
            className="ordisStyleBookNotice"
            role="status"
            {...panelSwitchMotionProps(motion)}
          >
            {feedback}
          </m.div>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {driftSummary && (
          <m.div
            key="style-drift"
            className="ordisStyleBookDrift"
            {...panelSwitchMotionProps(motion)}
          >
            <div>
              {L(
                `当前有效参考语录 ${driftSummary.referenceQuoteCount} 条，平均句长 ${driftSummary.avgReferenceChars} 字（风格基准 ${baseProfile.styleDnaVersion}）。`,
                `Active reference quotes: ${driftSummary.referenceQuoteCount}, avg cadence ${driftSummary.avgReferenceChars} chars (${baseProfile.styleDnaVersion}).`,
              )}
            </div>
            {reflections.length > 0 && (
              <small className="ordisAiFieldHint">
                {L(`已记录 ${reflections.length} 次风格体检/反思快照。`, `${reflections.length} saved style reflection snapshots.`)}
              </small>
            )}
          </m.div>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {expanded && !isConcise && (
          <m.div
            key="style-book-body"
            className="ordisStyleBookBody"
            {...panelSwitchMotionProps(motion)}
          >
            <div className="ordisStyleSourceTabs" role="group" aria-label={L('语录来源筛选', 'Quote source filter')}>
              {(
                [
                  ['all', L(`全部 (${counts.total})`, `All (${counts.total})`)],
                  ['observed', L(`实机捕获 (${counts.observed})`, `Observed (${counts.observed})`)],
                  ['curated', L(`手动收录 (${counts.curated})`, `Curated (${counts.curated})`)],
                  ['seed', L(`内置种子 (${counts.seed})`, `Seed (${counts.seed})`)],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={sourceFilter === key}
                  className="ordisStyleSourceTab motionTabBtn"
                  onClick={() => setSourceFilter(key)}
                >
                  {sourceFilter === key && (
                    <TabPill
                      layoutId="ordis-style-source-pill"
                      className="motionTabPill ordisSettingsSubTabPill"
                    />
                  )}
                  <span className="motionTabLabel">{label}</span>
                </button>
              ))}
            </div>

            <div className="ordisAiInlineRow">
              <input
                type="text"
                className="ordisTextInput"
                value={newQuoteText}
                onChange={e => setNewQuoteText(e.target.value)}
                placeholder={L(
                  '手动补充一条游戏内 Ordis 经典台词（支持【故障吐槽】格式）…',
                  'Add a favorite Ordis quote manually (supports [GLITCH ASIDE])…',
                )}
                onKeyDown={e => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleAddCuratedQuote();
                  }
                }}
              />
              <button
                type="button"
                className="ordisProviderChip is-active"
                disabled={busy || newQuoteText.trim().length < 6}
                onClick={() => void handleAddCuratedQuote()}
              >
                <Plus size={13} />
                {L('收录', 'Add')}
              </button>
            </div>

            <m.div
              key={sourceFilter}
              className="ordisStyleQuoteList"
              {...panelSwitchMotionProps(motion)}
            >
              {filteredQuotes.length === 0 ? (
                <small className="ordisAiFieldHint" style={{ padding: '8px 4px' }}>
                  {L('当前筛选下暂无语录。', 'No quotes under this filter yet.')}
                </small>
              ) : (
                filteredQuotes.slice(0, 60).map(q => {
                  const rhetLabel = RHETORIC_LABELS[q.rhetoricPattern];
                  const sceneLabel = SCENE_LABELS[q.sceneTag];
                  return (
                    <div
                      key={q.id}
                      className={`ordisStyleQuoteCard${q.enabled ? '' : ' is-disabled'}`}
                    >
                      <div className="ordisStyleQuoteText">{q.cleanText}</div>
                      <div className="ordisStyleQuoteMeta">
                        <span>
                          [{q.source}] {rhetLabel ? (en ? rhetLabel.en : rhetLabel.zh) : q.rhetoricPattern} ·{' '}
                          {sceneLabel ? (en ? sceneLabel.en : sceneLabel.zh) : q.sceneTag}
                          {q.seenCount > 1 ? ` · ×${q.seenCount}` : ''}
                        </span>
                        {native && (
                          <span className="ordisStyleQuoteBtns">
                            <button
                              type="button"
                              className={`ordisProviderChip ordisStyleMiniBtn${q.userPinned ? ' is-active' : ''}`}
                              onClick={() => void handleToggleQuotePinned(q)}
                              title={L('置顶优先召回', 'Pin for higher recall priority')}
                            >
                              <Pin size={11} />
                            </button>
                            <button
                              type="button"
                              className="ordisProviderChip ordisStyleMiniBtn"
                              onClick={() => void handleToggleQuoteEnabled(q)}
                            >
                              {q.enabled ? L('停用', 'Disable') : L('启用', 'Enable')}
                            </button>
                            {q.source !== 'seed' && (
                              <button
                                type="button"
                                className="ordisProviderChip ordisStyleMiniBtn"
                                onClick={() => void handleDeleteQuote(q)}
                                title={L('删除', 'Delete')}
                              >
                                <Trash2 size={11} />
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
