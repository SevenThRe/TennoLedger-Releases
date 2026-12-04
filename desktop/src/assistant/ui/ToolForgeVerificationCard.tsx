import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Loader2,
  Pin,
  Play,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wrench,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { MOTION_DURATIONS, MOTION_EASE } from '../../motionModel.ts';
import { useMotion } from '../../MotionProvider.tsx';
import type {
  CustomOrdisToolRecord,
  CustomOrdisToolUpsertInput,
  OrdisStandingWatcherRecord,
  OrdisStandingWatcherUpsertInput,
  SandboxAuditTrace,
  ToolVerificationReport,
  ToolVerifyStatus,
} from '../agentNative/contractsModel.ts';
import {
  formatDatasetBadgeList,
  parseToolVerificationReportJson,
  summarizeVerificationStages,
  type VerificationStageStatus,
} from '../agentNative/widgetSandboxModel.ts';
import './ordisCards.css';
import './ordisAgentNative.css';

export type ToolForgeArtifactTarget =
  | {
      kind: 'tool';
      record: CustomOrdisToolRecord | CustomOrdisToolUpsertInput;
    }
  | {
      kind: 'watcher';
      record: OrdisStandingWatcherRecord | OrdisStandingWatcherUpsertInput;
    };

export type ToolForgeVerificationCardProps = {
  target?: ToolForgeArtifactTarget;
  tool?: CustomOrdisToolRecord | CustomOrdisToolUpsertInput;
  watcher?: OrdisStandingWatcherRecord | OrdisStandingWatcherUpsertInput;
  report?: ToolVerificationReport | null;
  auditTrace?: SandboxAuditTrace;
  lang?: 'zh' | 'en';
  en?: boolean;
  pinnedToPalette?: boolean;
  onApproveTaintedSave?: () => void | boolean | Promise<void | boolean>;
  onRunTool?: () => void | Promise<void>;
  onTogglePin?: (nextPinned: boolean) => void | Promise<void>;
  onReverify?: () => void | Promise<void>;
};

type NormalizedForgeMeta = {
  kind: 'tool' | 'watcher';
  identifier: string;
  titleZh: string;
  titleEn: string;
  description: string;
  sdkVersion: string;
  verifyStatus: ToolVerifyStatus;
  sourceCode: string;
  contractJson: string;
  contractLabelZh: string;
  contractLabelEn: string;
  defaultPinned: boolean;
  fallbackReportJson?: string;
  cooldownMs?: number;
};

function normalizeForgeMeta(
  target?: ToolForgeArtifactTarget,
  tool?: CustomOrdisToolRecord | CustomOrdisToolUpsertInput,
  watcher?: OrdisStandingWatcherRecord | OrdisStandingWatcherUpsertInput,
): NormalizedForgeMeta | null {
  const resolved: ToolForgeArtifactTarget | null = target
    ? target
    : tool
      ? { kind: 'tool', record: tool }
      : watcher
        ? { kind: 'watcher', record: watcher }
        : null;

  if (!resolved) return null;

  if (resolved.kind === 'tool') {
    const rec = resolved.record;
    return {
      kind: 'tool',
      identifier: rec.toolName,
      titleZh: rec.titleZh,
      titleEn: rec.titleEn,
      description: rec.description,
      sdkVersion: rec.sdkVersion,
      verifyStatus: rec.lastVerifyStatus,
      sourceCode: rec.sandboxCode,
      contractJson: rec.inputSchemaJson,
      contractLabelZh: '输入参数 JSON Schema',
      contractLabelEn: 'Input JSON Schema',
      defaultPinned: rec.pinnedToPalette,
      fallbackReportJson: rec.lastVerifyReportJson,
    };
  }

  const rec = resolved.record;
  return {
    kind: 'watcher',
    identifier: rec.watcherName,
    titleZh: rec.titleZh,
    titleEn: rec.titleEn,
    description: rec.description,
    sdkVersion: rec.sdkVersion,
    verifyStatus: rec.lastVerifyStatus,
    sourceCode: rec.conditionCode,
    contractJson: rec.triggerEventsJson,
    contractLabelZh: '订阅事件列表 JSON',
    contractLabelEn: 'Subscribed Trigger Events JSON',
    defaultPinned: false,
    cooldownMs: rec.cooldownMs,
  };
}

function parseTriggerEventsPreview(rawJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
  } catch {
    return [];
  }
}

function stageToneClass(status: VerificationStageStatus): string {
  if (status === 'passed') return 'is-passed';
  if (status === 'failed') return 'is-failed';
  if (status === 'blocked') return 'is-blocked';
  return 'is-skipped';
}

export const ToolForgeVerificationCard = memo(function ToolForgeVerificationCard({
  target,
  tool,
  watcher,
  report,
  auditTrace,
  lang,
  en,
  pinnedToPalette,
  onApproveTaintedSave,
  onRunTool,
  onTogglePin,
  onReverify,
}: ToolForgeVerificationCardProps) {
  const resolvedLang: 'zh' | 'en' = lang ?? (en ? 'en' : 'zh');
  const isEn = resolvedLang === 'en';
  const L = (zh: string, english: string) => (isEn ? english : zh);
  const { reduced } = useMotion();

  const meta = useMemo(
    () => normalizeForgeMeta(target, tool, watcher),
    [target, tool, watcher],
  );

  const effectiveReport = useMemo<ToolVerificationReport | null>(() => {
    if (report) return report;
    return parseToolVerificationReportJson(meta?.fallbackReportJson);
  }, [meta?.fallbackReportJson, report]);

  const stages = useMemo(
    () => (effectiveReport ? summarizeVerificationStages(effectiveReport) : null),
    [effectiveReport],
  );

  const [codeExpanded, setCodeExpanded] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'code' | 'schema' | null>(null);
  const [busyAction, setBusyAction] = useState<
    'approve' | 'run' | 'pin' | 'reverify' | null
  >(null);
  const [taintApprovedLocal, setTaintApprovedLocal] = useState(false);
  const [pinnedLocal, setPinnedLocal] = useState<boolean>(
    pinnedToPalette ?? meta?.defaultPinned ?? false,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setPinnedLocal(pinnedToPalette ?? meta?.defaultPinned ?? false);
  }, [meta?.defaultPinned, pinnedToPalette]);

  useEffect(() => {
    setTaintApprovedLocal(false);
  }, [effectiveReport?.verifiedAtMs, effectiveReport?.taintBlocked]);

  const runAsyncAction = useCallback(
    (
      kind: 'approve' | 'run' | 'pin' | 'reverify',
      fn: (() => void | boolean | Promise<void | boolean>) | undefined,
      onDone?: () => void,
    ) => {
      if (!fn || busyAction !== null) return;
      setBusyAction(kind);
      setErrorMessage(null);
      void Promise.resolve()
        .then(() => fn())
        .then(result => {
          if (result !== false) {
            onDone?.();
          }
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          setErrorMessage(msg);
        })
        .finally(() => {
          setBusyAction(null);
        });
    },
    [busyAction],
  );

  const handleCopy = useCallback((key: 'code' | 'schema', text: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        setCopiedKey(key);
        setTimeout(() => setCopiedKey(curr => (curr === key ? null : curr)), 1600);
      })
      .catch(() => {});
  }, []);

  if (!meta) {
    return null;
  }

  const displayTitle = isEn ? meta.titleEn || meta.titleZh : meta.titleZh || meta.titleEn;
  const sdkVersion = effectiveReport?.sdkVersion || meta.sdkVersion;
  const isTaintBlocked = Boolean(effectiveReport?.taintBlocked && !taintApprovedLocal);
  const isVerifiedReady = !isTaintBlocked && Boolean(effectiveReport?.passed);

  const triggerEvents =
    meta.kind === 'watcher' ? parseTriggerEventsPreview(meta.contractJson) : [];

  const overallBadge = isTaintBlocked
    ? {
        tone: 'is-warn',
        text: L('待污染审批', 'Approval Gate'),
      }
    : isVerifiedReady
      ? {
          tone: 'is-mint',
          text: L('4 阶自证通过', 'Verified'),
        }
      : effectiveReport && !effectiveReport.passed
        ? {
            tone: 'is-crimson',
            text: L('核验未通过', 'Failed'),
          }
        : {
            tone: 'is-slate',
            text: L('待核验', 'Unverified'),
          };

  return (
    <div
      className="ordisCardScope cmdBentoCard is-accent ordisForgeCard"
      data-forge-kind={meta.kind}
      data-forge-name={meta.identifier}
    >
      <div className="cmdBentoStack">
        <div className="cmdBentoRow">
          <div className="cmdBentoTitleLine">
            {meta.kind === 'watcher' ? (
              <Radar size={14} className="cmdAccentIcon" />
            ) : (
              <Wrench size={14} className="cmdAccentIcon" />
            )}
            <strong>{displayTitle}</strong>
            <span className="ordisMonoTag">{meta.identifier}</span>
          </div>

          <div className="cmdPillRow">
            <span className="cmdPillMicro is-accent">
              {meta.kind === 'watcher'
                ? L('常驻哨兵', 'Standing Watcher')
                : L('自创工具', 'Custom Tool')}
            </span>
            <span className="cmdPillMicro is-slate cmdTabular">SDK v{sdkVersion}</span>
            <span className={`cmdPillMicro ${overallBadge.tone}`}>{overallBadge.text}</span>
          </div>
        </div>

        {meta.description ? <p className="cmdBentoSub">{meta.description}</p> : null}

        {meta.kind === 'watcher' && (triggerEvents.length > 0 || meta.cooldownMs !== undefined) ? (
          <div className="cmdPillRow cmdTabular">
            {triggerEvents.map(ev => (
              <span key={ev} className="ordisMonoTag">
                {ev}
              </span>
            ))}
            {typeof meta.cooldownMs === 'number' && meta.cooldownMs > 0 ? (
              <span className="cmdPillMicro is-slate">
                {L(
                  `冷却 ${Math.round(meta.cooldownMs / 1000)}s`,
                  `Cooldown ${Math.round(meta.cooldownMs / 1000)}s`,
                )}
              </span>
            ) : null}
          </div>
        ) : null}

        {effectiveReport && stages ? (
          <>
            <div className="ordisForgeStageGrid">
              <div className={`ordisForgeStageTile ${stageToneClass(stages.staticSafety.status)}`}>
                <div className="ordisForgeStageHead">
                  <span>{L('1 · 静态安全', '1 · Static Safety')}</span>
                  {stages.staticSafety.status === 'passed' ? (
                    <ShieldCheck size={12} className="cmdMintIcon" />
                  ) : (
                    <XCircle size={12} className="cmdCrimsonIcon" />
                  )}
                </div>
                <div className="ordisForgeStageValue cmdTabular">
                  {stages.staticSafety.status === 'passed'
                    ? L('零违规通过', 'Clean Pass')
                    : L(
                        `${stages.staticSafety.violationCount} 项拦截`,
                        `${stages.staticSafety.violationCount} Violation(s)`,
                      )}
                </div>
              </div>

              <div className={`ordisForgeStageTile ${stageToneClass(stages.taintGuard.status)}`}>
                <div className="ordisForgeStageHead">
                  <span>{L('2 · 污染守卫', '2 · Taint Guard')}</span>
                  {isTaintBlocked ? (
                    <ShieldAlert size={12} className="cmdGoldIcon" />
                  ) : (
                    <ShieldCheck size={12} className="cmdMintIcon" />
                  )}
                </div>
                <div className="ordisForgeStageValue">
                  {isTaintBlocked
                    ? L('涉外部输入', 'External Taint')
                    : L('净态受信', 'Untainted')}
                </div>
              </div>

              <div className={`ordisForgeStageTile ${stageToneClass(stages.liveContext.status)}`}>
                <div className="ordisForgeStageHead">
                  <span>{L('3 · 实盘断言', '3 · Live Context')}</span>
                  {stages.liveContext.status === 'passed' ? (
                    <CheckCircle2 size={12} className="cmdMintIcon" />
                  ) : stages.liveContext.status === 'failed' ? (
                    <XCircle size={12} className="cmdCrimsonIcon" />
                  ) : null}
                </div>
                <div className="ordisForgeStageValue cmdTabular">
                  {stages.liveContext.totalCount > 0
                    ? `${stages.liveContext.passedCount}/${stages.liveContext.totalCount} ${L('通过', 'Passed')}`
                    : L('无用例', 'Skipped')}
                </div>
              </div>

              <div
                className={`ordisForgeStageTile ${stageToneClass(
                  stages.emptyAccountResilience.status,
                )}`}
              >
                <div className="ordisForgeStageHead">
                  <span>{L('4 · 空号韧性', '4 · Empty Account')}</span>
                  {stages.emptyAccountResilience.status === 'passed' ? (
                    <CheckCircle2 size={12} className="cmdMintIcon" />
                  ) : stages.emptyAccountResilience.status === 'failed' ? (
                    <XCircle size={12} className="cmdCrimsonIcon" />
                  ) : null}
                </div>
                <div className="ordisForgeStageValue cmdTabular">
                  {stages.emptyAccountResilience.totalCount > 0
                    ? `${stages.emptyAccountResilience.passedCount}/${stages.emptyAccountResilience.totalCount} ${L('无崩溃', 'Resilient')}`
                    : L('默认豁免', 'Skipped')}
                </div>
              </div>
            </div>

            {effectiveReport.staticViolations.length > 0 ? (
              <ul className="ordisForgeViolations">
                {effectiveReport.staticViolations.map((violation, idx) => (
                  <li key={`${violation}-${idx}`}>{violation}</li>
                ))}
              </ul>
            ) : null}

            {effectiveReport.caseOutcomes.length > 0 ? (
              <div className="ordisForgeCaseList">
                {effectiveReport.caseOutcomes.map((outcome, idx) => (
                  <div
                    key={`${outcome.environment}-${outcome.caseName}-${idx}`}
                    className={`ordisForgeCaseRow${outcome.passed ? '' : ' is-failed'}`}
                  >
                    <div className="ordisForgeCaseTop">
                      <div className="ordisForgeCaseTitle">
                        {outcome.passed ? (
                          <CheckCircle2 size={12} className="cmdMintIcon" />
                        ) : (
                          <XCircle size={12} className="cmdCrimsonIcon" />
                        )}
                        <span>{outcome.caseName}</span>
                        <span className="cmdPillMicro is-slate">
                          {outcome.environment === 'empty_account_resilience'
                            ? L('空账号韧性', 'Empty Account')
                            : L('实盘快照', 'Live Context')}
                        </span>
                      </div>
                      <span className="ordisMonoTag cmdTabular">
                        {outcome.durationMs.toFixed(1)}ms
                      </span>
                    </div>

                    {outcome.passed && outcome.outputPreview ? (
                      <p className="ordisForgeCasePreview">{outcome.outputPreview}</p>
                    ) : null}

                    {!outcome.passed && (outcome.failureReason || outcome.errorLine !== undefined) ? (
                      <p className="ordisForgeCaseError cmdTabular">
                        {outcome.errorLine !== undefined
                          ? L(`第 ${outcome.errorLine} 行：`, `Line ${outcome.errorLine}: `)
                          : ''}
                        {outcome.failureReason ?? L('断言未通过', 'Assertion failed')}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}

            {effectiveReport.repairGuidance ? (
              <div className="ordisForgeRepairBanner">
                <AlertTriangle size={13} className="cmdGoldIcon" />
                <span>{effectiveReport.repairGuidance}</span>
              </div>
            ) : null}
          </>
        ) : null}

        {isTaintBlocked ? (
          <div className="ordisTaintGateBanner" role="alert">
            <div className="ordisTaintGateLead">
              <ShieldAlert size={15} className="cmdGoldIcon" />
              <span>
                {L(
                  '污染守卫提示：本轮对话曾读取外部非受信数据。自动持久化已暂停，请审阅下方沙盒源码并显式批准保存。',
                  'Taint Guard Notice: Untrusted external data was read earlier in this turn. Auto-persistence is paused until you review the source code and explicitly approve saving.',
                )}
              </span>
            </div>
            <div className="cmdBentoActions">
              <button
                type="button"
                className="cmdGhostCardBtn is-gold"
                disabled={!onApproveTaintedSave || busyAction !== null}
                onClick={() =>
                  runAsyncAction('approve', onApproveTaintedSave, () => {
                    setTaintApprovedLocal(true);
                  })
                }
              >
                {busyAction === 'approve' ? (
                  <Loader2 size={12} className="ordisSpinIcon" />
                ) : (
                  <ShieldCheck size={12} />
                )}
                <span>
                  {L(
                    '批准并保存已核验工具',
                    'Approve & Persist Verified Tool',
                  )}
                </span>
              </button>

              <button
                type="button"
                className="cmdGhostCardBtn"
                onClick={() => setCodeExpanded(true)}
              >
                <Code2 size={12} />
                <span>{L('审阅沙盒代码', 'Inspect Code')}</span>
              </button>
            </div>
          </div>
        ) : null}

        <div className="cmdBentoRow">
          <div className="cmdBentoActions">
            {isVerifiedReady && onRunTool ? (
              <button
                type="button"
                className="cmdGhostCardBtn is-accent"
                disabled={busyAction !== null}
                onClick={() => runAsyncAction('run', onRunTool)}
              >
                {busyAction === 'run' ? (
                  <Loader2 size={12} className="ordisSpinIcon" />
                ) : (
                  <Play size={12} />
                )}
                <span>{L('立即运行', 'Run Now')}</span>
              </button>
            ) : null}

            {isVerifiedReady && meta.kind === 'tool' && onTogglePin ? (
              <button
                type="button"
                className={`cmdGhostCardBtn ${pinnedLocal ? 'is-active' : ''}`}
                aria-pressed={pinnedLocal}
                disabled={busyAction !== null}
                onClick={() => {
                  const next = !pinnedLocal;
                  runAsyncAction(
                    'pin',
                    () => onTogglePin(next),
                    () => setPinnedLocal(next),
                  );
                }}
              >
                {busyAction === 'pin' ? (
                  <Loader2 size={12} className="ordisSpinIcon" />
                ) : (
                  <Pin size={12} />
                )}
                <span>
                  {pinnedLocal
                    ? L('已固定至 Ctrl+K 面板', 'Pinned to Ctrl+K Palette')
                    : L('固定至 Ctrl+K 面板', 'Pin to Ctrl+K Palette')}
                </span>
              </button>
            ) : null}

            {onReverify ? (
              <button
                type="button"
                className="cmdGhostCardBtn"
                disabled={busyAction !== null}
                onClick={() => runAsyncAction('reverify', onReverify)}
              >
                {busyAction === 'reverify' ? (
                  <Loader2 size={12} className="ordisSpinIcon" />
                ) : (
                  <RefreshCw size={12} />
                )}
                <span>{L('重新核验', 'Re-Verify')}</span>
              </button>
            ) : null}
          </div>

          <button
            type="button"
            className="cmdGhostCardBtn"
            aria-expanded={codeExpanded}
            onClick={() => setCodeExpanded(prev => !prev)}
          >
            <Code2 size={12} />
            <span>{L('源码与执行契约', 'Source & Schema')}</span>
            <ChevronDown
              size={12}
              className={codeExpanded ? 'ordisChevron is-open' : 'ordisChevron'}
            />
          </button>
        </div>

        {errorMessage ? <p className="ordisActionErrorNote">{errorMessage}</p> : null}

        <AnimatePresence initial={false}>
          {codeExpanded ? (
            <m.div
              key="forge-source-drawer"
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
                <div className="ordisAuditMetricRow cmdTabular">
                  <span className="ordisAuditMetricChip">
                    <span>CPU</span>
                    <strong>{auditTrace.cpuDurationMs.toFixed(1)}ms</strong>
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
              ) : null}

              <div className="ordisCodeBlockWrap">
                <div className="ordisCodeBlockHead">
                  <span>
                    {meta.kind === 'watcher'
                      ? L('哨兵条件评估源码', 'Watcher Condition Code')
                      : L('沙盒工具源码', 'Tool Sandbox Code')}
                  </span>
                  <button
                    type="button"
                    className="cmdGhostCardBtn"
                    onClick={() => handleCopy('code', meta.sourceCode)}
                  >
                    {copiedKey === 'code' ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedKey === 'code' ? L('已复制', 'Copied') : L('复制', 'Copy')}</span>
                  </button>
                </div>
                <pre className="ordisCodePre">
                  <code>{meta.sourceCode}</code>
                </pre>
              </div>

              {meta.contractJson ? (
                <div className="ordisCodeBlockWrap">
                  <div className="ordisCodeBlockHead">
                    <span>{isEn ? meta.contractLabelEn : meta.contractLabelZh}</span>
                    <button
                      type="button"
                      className="cmdGhostCardBtn"
                      onClick={() => handleCopy('schema', meta.contractJson)}
                    >
                      {copiedKey === 'schema' ? <Check size={11} /> : <Copy size={11} />}
                      <span>
                        {copiedKey === 'schema' ? L('已复制', 'Copied') : L('复制', 'Copy')}
                      </span>
                    </button>
                  </div>
                  <pre className="ordisCodePre">
                    <code>{meta.contractJson}</code>
                  </pre>
                </div>
              ) : null}
            </m.div>
          ) : null}
        </AnimatePresence>
      </div>
    </div>
  );
});

export default ToolForgeVerificationCard;
