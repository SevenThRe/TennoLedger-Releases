import {
  Blocks,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Pin,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MOTION_DURATIONS, MOTION_EASE } from '../../motionModel.ts';
import { useMotion } from '../../MotionProvider.tsx';
import type {
  SandboxAuditTrace,
  StagedUiOrAppAction,
  WidgetSandboxSpec,
} from '../agentNative/contractsModel.ts';
import {
  assertOpaqueWidgetSandboxAttr,
  buildWidgetSrcDoc,
  clampWidgetHeight,
  createWidgetBridgeToken,
  createWidgetHostActionGate,
  DEFAULT_WIDGET_THEME_VARS,
  formatDatasetBadgeList,
  validateWidgetHostMessageEvent,
  WIDGET_DEFAULT_HEIGHT_PX,
  WIDGET_IFRAME_SANDBOX_ATTR,
  WIDGET_MAX_HEIGHT_PX,
  type WidgetHostActionGate,
} from '../agentNative/widgetSandboxModel.ts';
import './ordisCards.css';
import './ordisAgentNative.css';

export type WidgetSandboxCardProps = {
  spec: WidgetSandboxSpec;
  lang?: 'zh' | 'en';
  en?: boolean;
  auditTrace?: SandboxAuditTrace;
  themeVars?: Record<string, string>;
  pinnedToPalette?: boolean;
  onNavigate?: (page: string, view?: string) => void;
  onOpenItemDetail?: (itemIdOrQuery: string) => void;
  onStageAction?: (action: StagedUiOrAppAction) => void | Promise<void>;
  onAskFollowUp?: (prompt: string) => void;
  onPinToPalette?: (spec: WidgetSandboxSpec) => void | Promise<void>;
  onSaveAsTool?: (spec: WidgetSandboxSpec) => void | Promise<void>;
};

function readHostThemeVars(scopeEl: HTMLElement | null): Record<string, string> {
  const vars: Record<string, string> = { ...DEFAULT_WIDGET_THEME_VARS };
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return vars;
  }
  const rootStyle = window.getComputedStyle(document.documentElement);
  const scopeStyle = scopeEl ? window.getComputedStyle(scopeEl) : rootStyle;
  const pick = (prop: string): string =>
    scopeStyle.getPropertyValue(prop).trim() || rootStyle.getPropertyValue(prop).trim();

  const bg = pick('--cmd-surface-base') || pick('--color-bg-1');
  const surface = pick('--cmd-surface-panel') || pick('--color-bg-2');
  const elevated = pick('--cmd-surface-elevated') || pick('--color-card') || pick('--color-bg-3');
  const border = pick('--cmd-line') || pick('--theme-border') || pick('--ui-line');
  const text = pick('--cmd-text') || pick('--color-text');
  const muted = pick('--cmd-text-secondary') || pick('--theme-muted');
  const accent = pick('--cmd-accent') || pick('--color-tab-active');
  const mint = pick('--cmd-mint') || pick('--color-buy-active');
  const gold = pick('--cmd-gold');
  const crimson = pick('--cmd-crimson') || pick('--color-sell-active');

  if (bg) vars['--bg'] = bg;
  if (surface) vars['--surface'] = surface;
  if (elevated) vars['--surface-elevated'] = elevated;
  if (border) vars['--border'] = border;
  if (text) vars['--text'] = text;
  if (muted) vars['--muted'] = muted;
  if (accent) vars['--accent'] = accent;
  if (mint) vars['--cmd-mint'] = mint;
  if (gold) vars['--cmd-gold'] = gold;
  if (crimson) vars['--cmd-crimson'] = crimson;

  return vars;
}

type PendingWidgetRpcRequest =
  | { kind: 'stage_action'; action: StagedUiOrAppAction }
  | { kind: 'ask_ordis'; prompt: string };

function formatActionPayloadPreview(payload: Record<string, unknown>): string {
  try {
    const raw = JSON.stringify(payload);
    if (!raw || raw === '{}') return '';
    return raw.length > 220 ? `${raw.slice(0, 217)}...` : raw;
  } catch {
    return '';
  }
}

export const WidgetSandboxCard = memo(function WidgetSandboxCard({
  spec,
  lang,
  en,
  auditTrace,
  themeVars,
  pinnedToPalette = false,
  onNavigate,
  onOpenItemDetail,
  onStageAction,
  onAskFollowUp,
  onPinToPalette,
  onSaveAsTool,
}: WidgetSandboxCardProps) {
  const resolvedLang: 'zh' | 'en' = lang ?? (en ? 'en' : 'zh');
  const isEn = resolvedLang === 'en';
  const L = (zh: string, english: string) => (isEn ? english : zh);
  const { reduced } = useMotion();

  const cardRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const actionGateRef = useRef<WidgetHostActionGate>(createWidgetHostActionGate());
  const copyCodeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const bridgeToken = useMemo(() => createWidgetBridgeToken(), [spec.id]);
  const [hostThemeVars, setHostThemeVars] = useState<Record<string, string>>(
    () => ({ ...DEFAULT_WIDGET_THEME_VARS }),
  );
  const [autoHeightPx, setAutoHeightPx] = useState<number>(() =>
    clampWidgetHeight(spec.preferredHeight ?? WIDGET_DEFAULT_HEIGHT_PX),
  );
  const [expanded, setExpanded] = useState(false);
  const [traceOpen, setTraceOpen] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinnedLocal, setPinnedLocal] = useState(pinnedToPalette);
  const [copiedCode, setCopiedCode] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingRpc, setPendingRpc] = useState<PendingWidgetRpcRequest | null>(null);
  const [rpcConfirmBusy, setRpcConfirmBusy] = useState(false);

  useEffect(() => {
    return () => {
      if (copyCodeTimerRef.current !== null) {
        clearTimeout(copyCodeTimerRef.current);
        copyCodeTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setPinnedLocal(pinnedToPalette);
  }, [pinnedToPalette]);

  useEffect(() => {
    setAutoHeightPx(clampWidgetHeight(spec.preferredHeight ?? WIDGET_DEFAULT_HEIGHT_PX));
    setPendingRpc(null);
    setActionError(null);
    actionGateRef.current.reset();
  }, [spec.id, spec.preferredHeight]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
      return undefined;
    }
    const syncTheme = () => {
      setHostThemeVars(readHostThemeVars(cardRef.current));
    };
    syncTheme();
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-custom-theme', 'data-theme-scheme'],
    });
    return () => observer.disconnect();
  }, []);

  const mergedThemeVars = useMemo(
    () => ({
      ...hostThemeVars,
      ...(themeVars ?? {}),
    }),
    [hostThemeVars, themeVars],
  );

  const sandboxAttr = assertOpaqueWidgetSandboxAttr(WIDGET_IFRAME_SANDBOX_ATTR);

  const srcDoc = useMemo(
    () =>
      buildWidgetSrcDoc({
        spec,
        themeVars: mergedThemeVars,
        lang: resolvedLang,
        bridgeToken,
      }),
    [spec, mergedThemeVars, resolvedLang, bridgeToken],
  );

  const recordIframeActivation = useCallback(() => {
    actionGateRef.current.recordActivation();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleMessage = (event: MessageEvent) => {
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow) {
        return;
      }
      const navUserActivation =
        typeof navigator !== 'undefined'
          ? (navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation
              ?.isActive === true
          : false;
      const validated = validateWidgetHostMessageEvent({
        eventSource: event.source,
        expectedSource: frameWindow,
        eventOrigin: event.origin,
        rawEventData: event.data,
        expectedBridgeToken: bridgeToken,
        gate: actionGateRef.current,
        navigatorUserActivationActive: navUserActivation,
      });
      if (!validated.ok) {
        if (validated.reason === 'missing_user_activation') {
          setStatusNotice(
            isEn
              ? 'Blocked widget action without user activation'
              : '已拦截未由用户触发的微应用操作',
          );
        } else if (validated.reason === 'rate_limited') {
          setStatusNotice(
            isEn ? 'Widget action rate-limited' : '微应用操作过于频繁，已限流',
          );
        }
        return;
      }
      const msg = validated.message;
      if (msg.type === 'ready') {
        return;
      }
      if (msg.type === 'resize') {
        setAutoHeightPx(msg.height);
        return;
      }
      if (msg.type === 'navigate') {
        onNavigate?.(msg.page, msg.view);
        return;
      }
      if (msg.type === 'open_item') {
        onOpenItemDetail?.(msg.itemIdOrQuery);
        return;
      }
      if (msg.type === 'copy_text') {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          void navigator.clipboard
            .writeText(msg.text)
            .then(() => {
              setStatusNotice(isEn ? 'Copied to clipboard' : '已复制到剪贴板');
            })
            .catch(() => {
              setStatusNotice(isEn ? 'Clipboard copy failed' : '复制失败');
            });
        }
        return;
      }
      if (msg.type === 'stage_action') {
        setActionError(null);
        setPendingRpc({ kind: 'stage_action', action: msg.action });
        setStatusNotice(
          isEn
            ? `Awaiting confirmation: ${msg.action.labelEn}`
            : `待用户确认操作：${msg.action.labelZh}`,
        );
        return;
      }
      if (msg.type === 'ask_ordis') {
        setActionError(null);
        setPendingRpc({ kind: 'ask_ordis', prompt: msg.prompt });
        setStatusNotice(
          isEn
            ? 'Follow-up prompt awaiting confirmation'
            : '追问请求等待确认',
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [bridgeToken, isEn, onNavigate, onOpenItemDetail]);

  const handleConfirmPendingRpc = useCallback(() => {
    if (!pendingRpc || rpcConfirmBusy) return;
    setActionError(null);
    if (pendingRpc.kind === 'stage_action') {
      if (!onStageAction) {
        setActionError(
          isEn ? 'Action staging handler is unavailable.' : '当前上下文无法执行暂存操作。',
        );
        return;
      }
      const action = pendingRpc.action;
      setRpcConfirmBusy(true);
      void Promise.resolve(onStageAction(action))
        .then(() => {
          setPendingRpc(null);
          setStatusNotice(
            isEn
              ? `Confirmed staged action: ${action.labelEn}`
              : `已确认发送暂存操作：${action.labelZh}`,
          );
        })
        .catch((err: unknown) => {
          const detail = err instanceof Error ? err.message : String(err);
          setActionError(
            isEn ? `Failed to stage action: ${detail}` : `暂存动作失败：${detail}`,
          );
        })
        .finally(() => {
          setRpcConfirmBusy(false);
        });
      return;
    }

    if (!onAskFollowUp) {
      setActionError(
        isEn ? 'Follow-up handler is unavailable.' : '当前上下文无法发送追问。',
      );
      return;
    }
    const prompt = pendingRpc.prompt;
    setPendingRpc(null);
    setStatusNotice(isEn ? 'Confirmed prompt sent to Ordis' : '已确认并发送追问给 Ordis');
    onAskFollowUp(prompt);
  }, [isEn, onAskFollowUp, onStageAction, pendingRpc, rpcConfirmBusy]);

  const handleDismissPendingRpc = useCallback(() => {
    if (rpcConfirmBusy) return;
    setPendingRpc(null);
    setActionError(null);
    setStatusNotice(isEn ? 'Dismissed widget request' : '已取消微应用请求');
  }, [isEn, rpcConfirmBusy]);

  const saveHandler = onPinToPalette ?? onSaveAsTool;
  const handlePinOrSave = useCallback(() => {
    if (!saveHandler || pinBusy) return;
    setPinBusy(true);
    setActionError(null);
    void Promise.resolve(saveHandler(spec))
      .then(() => {
        setPinnedLocal(true);
      })
      .catch((err: unknown) => {
        const detail = err instanceof Error ? err.message : String(err);
        setActionError(isEn ? `Pin failed: ${detail}` : `保存失败：${detail}`);
      })
      .finally(() => {
        setPinBusy(false);
      });
  }, [isEn, pinBusy, saveHandler, spec]);

  const inspectableCode = useMemo(() => {
    if (spec.sourceCode && spec.sourceCode.trim()) return spec.sourceCode;
    if (auditTrace?.executedCode && auditTrace.executedCode.trim()) {
      return auditTrace.executedCode;
    }
    return spec.html;
  }, [auditTrace?.executedCode, spec.html, spec.sourceCode]);

  const handleCopyCode = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(inspectableCode)
      .then(() => {
        if (copyCodeTimerRef.current !== null) {
          clearTimeout(copyCodeTimerRef.current);
        }
        setCopiedCode(true);
        copyCodeTimerRef.current = setTimeout(() => {
          copyCodeTimerRef.current = null;
          setCopiedCode(false);
        }, 1600);
      })
      .catch(() => {});
  }, [inspectableCode]);

  const displayTitle = isEn ? spec.titleEn || spec.titleZh : spec.titleZh || spec.titleEn;
  const displaySubtitle = isEn
    ? spec.subtitleEn || spec.subtitleZh
    : spec.subtitleZh || spec.subtitleEn;
  const effectiveHeightPx = expanded ? WIDGET_MAX_HEIGHT_PX : autoHeightPx;

  return (
    <div
      ref={cardRef}
      className="ordisCardScope cmdBentoCard is-accent ordisWidgetCard"
      data-widget-id={spec.id}
    >
      <div className="cmdBentoStack">
        <div className="cmdBentoRow">
          <div className="ordisWidgetHeaderMeta">
            <div className="cmdBentoTitleLine">
              <Blocks size={14} className="cmdAccentIcon" />
              <strong>{displayTitle}</strong>
              {spec.verified ? (
                <span className="cmdPillMicro is-mint">
                  <ShieldCheck size={11} />
                  <span>{L('已核验', 'Verified')}</span>
                </span>
              ) : null}
              <span className="cmdPillMicro is-accent">
                {L('沙盒微应用', 'Sandbox Micro-App')}
              </span>
              {spec.sourceToolName ? (
                <span className="ordisMonoTag">{spec.sourceToolName}</span>
              ) : null}
            </div>
            {displaySubtitle ? <p className="cmdBentoSub">{displaySubtitle}</p> : null}
          </div>

          <div className="ordisWidgetToolbar">
            {saveHandler ? (
              <button
                type="button"
                className={`cmdGhostCardBtn ${pinnedLocal ? 'is-active' : 'is-gold'}`}
                disabled={pinBusy}
                onClick={handlePinOrSave}
                title={L('保存并固定到 Ctrl+K 命令面板', 'Save & pin to Ctrl+K Command Palette')}
              >
                {pinBusy ? (
                  <Loader2 size={12} className="ordisSpinIcon" />
                ) : pinnedLocal ? (
                  <Check size={12} />
                ) : (
                  <Pin size={12} />
                )}
                <span>
                  {pinnedLocal
                    ? L('已固定 Ctrl+K', 'Pinned to Ctrl+K')
                    : L('固定至 Ctrl+K', 'Pin to Ctrl+K')}
                </span>
              </button>
            ) : null}

            <button
              type="button"
              className="cmdGhostCardBtn"
              aria-pressed={expanded}
              onClick={() => setExpanded(prev => !prev)}
              title={
                expanded ? L('恢复自适应高度', 'Restore auto height') : L('展开工作台高度', 'Expand height')
              }
            >
              {expanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              <span>{expanded ? L('收起高度', 'Compact') : L('展开高度', 'Expand')}</span>
            </button>

            <button
              type="button"
              className="cmdGhostCardBtn"
              aria-expanded={traceOpen}
              onClick={() => setTraceOpen(prev => !prev)}
            >
              <Code2 size={12} />
              <span>{L('源码与审计', 'Code & Trace')}</span>
              <ChevronDown
                size={12}
                className={traceOpen ? 'ordisChevron is-open' : 'ordisChevron'}
              />
            </button>
          </div>
        </div>

        <div
          className={`ordisWidgetFrameShell${expanded ? ' is-expanded' : ''}`}
          onPointerDownCapture={recordIframeActivation}
          onMouseDownCapture={recordIframeActivation}
          onKeyDownCapture={recordIframeActivation}
        >
          <iframe
            ref={iframeRef}
            className="ordisWidgetIframe"
            sandbox={sandboxAttr}
            referrerPolicy="no-referrer"
            srcDoc={srcDoc}
            title={displayTitle}
            style={{ height: `${effectiveHeightPx}px` }}
          />
          <div className="ordisWidgetStatusBar">
            <span className="ordisWidgetIsolateNote">
              <Lock size={11} />
              <span>
                {L(
                  '零信任隔离源 · 禁外网 CSP · 受控 RPC 桥',
                  'Opaque null-origin · Network-free CSP · Guarded RPC',
                )}
              </span>
            </span>
            {statusNotice ? <span className="cmdTabular">{statusNotice}</span> : null}
          </div>
        </div>

        {pendingRpc ? (
          <div
            className="ordisTaintGateBanner"
            role="alert"
            data-widget-confirm-banner={pendingRpc.kind}
          >
            <div className="ordisTaintGateLead">
              <ShieldAlert size={15} className="cmdGoldIcon" />
              <div className="cmdBentoStack">
                <span>
                  {pendingRpc.kind === 'ask_ordis'
                    ? L(
                        '微应用请求向 Ordis 发送追问，请核对内容后确认：',
                        'Widget requests sending a follow-up prompt to Ordis. Review and confirm:',
                      )
                    : L(
                        '微应用请求发起暂存操作，请核对详情后确认：',
                        'Widget requests staging an action. Review details and confirm:',
                      )}
                </span>
                {pendingRpc.kind === 'ask_ordis' ? (
                  <p className="ordisForgeCasePreview" data-widget-confirm-text="true">
                    {pendingRpc.prompt}
                  </p>
                ) : (
                  <div className="cmdBentoStack">
                    <div className="cmdPillRow">
                      <strong data-widget-confirm-text="true">
                        {isEn ? pendingRpc.action.labelEn : pendingRpc.action.labelZh}
                      </strong>
                      <span className="ordisMonoTag">{pendingRpc.action.actionId}</span>
                      <span className="cmdPillMicro is-slate">{pendingRpc.action.riskTier}</span>
                    </div>
                    {formatActionPayloadPreview(pendingRpc.action.payload) ? (
                      <p className="ordisForgeCasePreview">
                        {formatActionPayloadPreview(pendingRpc.action.payload)}
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            </div>
            <div className="cmdBentoActions">
              <button
                type="button"
                className="cmdGhostCardBtn is-gold"
                data-widget-rpc-confirm="true"
                disabled={
                  rpcConfirmBusy ||
                  (pendingRpc.kind === 'ask_ordis' ? !onAskFollowUp : !onStageAction)
                }
                onClick={handleConfirmPendingRpc}
              >
                {rpcConfirmBusy ? (
                  <Loader2 size={12} className="ordisSpinIcon" />
                ) : (
                  <Check size={12} />
                )}
                <span>
                  {pendingRpc.kind === 'ask_ordis'
                    ? L('确认发送', 'Confirm & Send')
                    : L('确认执行', 'Confirm Action')}
                </span>
              </button>
              <button
                type="button"
                className="cmdGhostCardBtn"
                data-widget-rpc-dismiss="true"
                disabled={rpcConfirmBusy}
                onClick={handleDismissPendingRpc}
              >
                <X size={12} />
                <span>{L('取消', 'Dismiss')}</span>
              </button>
            </div>
          </div>
        ) : null}

        {actionError ? <p className="ordisActionErrorNote">{actionError}</p> : null}

        <AnimatePresence initial={false}>
          {traceOpen ? (
            <m.div
              key="widget-audit-drawer"
              className="ordisAuditDrawer"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={
                reduced
                  ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
                  : { duration: 0.16, ease: MOTION_EASE.outExpo }
              }
            >
              {auditTrace ? (
                <>
                  <div className="ordisAuditMetricRow cmdTabular">
                    <span className="ordisAuditMetricChip">
                      <span>CPU</span>
                      <strong>{auditTrace.cpuDurationMs.toFixed(1)}ms</strong>
                    </span>
                    <span className="ordisAuditMetricChip">
                      <span>{L('总耗时', 'Total')}</span>
                      <strong>{auditTrace.totalDurationMs.toFixed(1)}ms</strong>
                    </span>
                    <span className="ordisAuditMetricChip">
                      <span>{L('数据集', 'Datasets')}</span>
                      <strong>{formatDatasetBadgeList(auditTrace.datasetsRead)}</strong>
                    </span>
                    {auditTrace.domainHelpersUsed.length > 0 ? (
                      <span className="ordisAuditMetricChip">
                        <span>{L('领域算子', 'Helpers')}</span>
                        <strong>{auditTrace.domainHelpersUsed.join(', ')}</strong>
                      </span>
                    ) : null}
                  </div>

                  {auditTrace.rpcCalls.length > 0 ? (
                    <div className="ordisAuditSubList cmdTabular">
                      {auditTrace.rpcCalls.map((call, idx) => (
                        <div key={`${call.method}-${idx}`} className="ordisAuditRpcItem">
                          <span>
                            <code>{call.method}</code>
                            {call.detail ? ` · ${call.detail}` : ''}
                          </span>
                          <span>
                            {call.durationMs.toFixed(1)}ms · {call.ok ? 'OK' : 'ERR'}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </>
              ) : null}

              <div className="ordisCodeBlockWrap">
                <div className="ordisCodeBlockHead">
                  <span>
                    {spec.sourceCode
                      ? L('沙盒生成源码', 'Sandbox Source Code')
                      : L('微应用声明式模板', 'Widget Declarative Markup')}
                  </span>
                  <button
                    type="button"
                    className="cmdGhostCardBtn"
                    onClick={handleCopyCode}
                  >
                    {copiedCode ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedCode ? L('已复制', 'Copied') : L('复制源码', 'Copy')}</span>
                  </button>
                </div>
                <pre className="ordisCodePre">
                  <code>{inspectableCode}</code>
                </pre>
              </div>
            </m.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
});

export default WidgetSandboxCard;
