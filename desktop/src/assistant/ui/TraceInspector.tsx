import {
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Wrench,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { memo, useState } from 'react';
import type {
  AssistantToolActivity,
  AssistantTurnTelemetry,
} from '../../assistantClient';
import { formatUsdCost } from '../../assistantConfigModel';
import { MOTION_DURATIONS, MOTION_EASE } from '../../motionModel';
import { useMotion } from '../../MotionProvider';

function formatTokenCount(n?: number): string | null {
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return null;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export const ReasoningAccordion = memo(function ReasoningAccordion({
  reasoning,
  streaming,
  en,
}: {
  reasoning: string;
  streaming?: boolean;
  en: boolean;
}) {
  const { reduced } = useMotion();
  const [expanded, setExpanded] = useState(Boolean(streaming));
  if (!reasoning.trim()) return null;

  return (
    <div className="cmdReasoningBox">
      <button
        type="button"
        className="cmdReasoningToggle"
        aria-expanded={expanded}
        onClick={() => setExpanded(v => !v)}
      >
        {streaming ? <Loader2 size={12} className="cmdSpin" /> : <Brain size={12} />}
        <span>
          {streaming
            ? en
              ? 'Ordis reasoning…'
              : '奥迪斯正在推演思考…'
            : en
              ? 'View reasoning trace'
              : '查看思考过程'}
        </span>
        <ChevronDown size={12} className={expanded ? 'cmdRot180' : undefined} />
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <m.div
            key="cmd-reasoning-body"
            className="cmdReasoningBody"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: -3 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -3 }}
            transition={
              reduced
                ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
                : { duration: 0.14, ease: MOTION_EASE.outExpo }
            }
          >
            {reasoning}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
});

export const ToolSummaryPill = memo(function ToolSummaryPill({
  tools,
  elapsedMs,
  telemetry,
  showDeveloperTrace,
  en,
}: {
  tools?: readonly AssistantToolActivity[];
  elapsedMs?: number;
  telemetry?: AssistantTurnTelemetry;
  showDeveloperTrace: boolean;
  en: boolean;
}) {
  const { reduced } = useMotion();
  const [expanded, setExpanded] = useState(false);

  const toolList = tools ?? [];
  const totalTokens =
    telemetry && (telemetry.inputTokens || telemetry.outputTokens)
      ? (telemetry.inputTokens ?? 0) + (telemetry.outputTokens ?? 0)
      : undefined;
  const tokLabel = formatTokenCount(totalTokens);

  if (toolList.length === 0 && !showDeveloperTrace) return null;

  const hasError = toolList.some(t => t.status === 'error');
  const duration = telemetry?.totalDurationMs ?? elapsedMs;
  const secStr =
    showDeveloperTrace && typeof duration === 'number' && duration >= 100
      ? ` · ${(duration / 1000).toFixed(1)}s`
      : '';
  const tokStr = showDeveloperTrace && tokLabel ? ` · ${tokLabel} tok` : '';
  const costLabel = showDeveloperTrace ? formatUsdCost(telemetry?.estimatedCostUsd) : null;
  const costStr = costLabel ? ` · ${costLabel}` : '';
  const cachePct =
    telemetry?.inputTokens && telemetry.cachedInputTokens && telemetry.inputTokens > 0
      ? Math.min(100, Math.round((telemetry.cachedInputTokens / telemetry.inputTokens) * 100))
      : 0;
  const fallbackStr = telemetry?.fallbackModelUsed
    ? en
      ? ` · Fallback: ${telemetry.fallbackModelUsed}`
      : ` · 降级: ${telemetry.fallbackModelUsed}`
    : '';

  const headline =
    toolList.length > 0
      ? en
        ? `Executed ${toolList.length} ${toolList.length === 1 ? 'tool' : 'tools'}${secStr}${tokStr}${costStr}${fallbackStr}`
        : `调用了 ${toolList.length} 项工具${secStr}${tokStr}${costStr}${fallbackStr}`
      : en
        ? `Direct reply${secStr}${tokStr}${costStr}${fallbackStr}`
        : `直出回复${secStr}${tokStr}${costStr}${fallbackStr}`;

  return (
    <div className="cmdToolSummary">
      <button
        type="button"
        className={'cmdToolSummaryPill' + (hasError ? ' has-error' : '')}
        aria-expanded={expanded}
        onClick={() => setExpanded(v => !v)}
      >
        <Wrench size={12} />
        <span className="cmdTabular">{headline}</span>
        <ChevronDown size={12} className={expanded ? 'cmdRot180' : undefined} />
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <m.div
            key="cmd-tool-summary-panel"
            className="cmdToolSummaryPanel"
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.985 }}
            transition={
              reduced
                ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
                : { duration: 0.16, ease: MOTION_EASE.outExpo }
            }
          >
            {toolList.length > 0 && (
              <ul className="cmdToolSummaryList">
                {toolList.map((tool, idx) => (
                  <li
                    key={`${tool.tool}-${idx}`}
                    className={`cmdToolSummaryItem is-${tool.status}`}
                  >
                    {tool.status === 'error' ? (
                      <AlertCircle size={12} className="cmdCrimsonIcon" />
                    ) : (
                      <CheckCircle2 size={12} className="cmdMintIcon" />
                    )}
                    <span>{tool.summary || tool.tool}</span>
                    {typeof tool.durationMs === 'number' && (
                      <span className="cmdTraceMs cmdTabular">{tool.durationMs}ms</span>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {showDeveloperTrace && telemetry && (
              <div className="cmdTraceBox">
                <div className="cmdTraceMeta cmdTabular">
                  <span>{telemetry.modelId}</span>
                  {telemetry.fallbackModelUsed && (
                    <span className="cmdPillMicro is-gold">
                      {en ? `fallback: ${telemetry.fallbackModelUsed}` : `已降级: ${telemetry.fallbackModelUsed}`}
                    </span>
                  )}
                  {telemetry.firstTokenMs !== undefined && (
                    <span>TTFT {telemetry.firstTokenMs}ms</span>
                  )}
                  {telemetry.inputTokens !== undefined && (
                    <span>in {telemetry.inputTokens}</span>
                  )}
                  {telemetry.cachedInputTokens !== undefined && telemetry.cachedInputTokens > 0 && (
                    <span className="cmdPillMicro is-mint">
                      {en
                        ? `cached ${telemetry.cachedInputTokens} (${cachePct}%)`
                        : `缓存命中 ${telemetry.cachedInputTokens} (${cachePct}%)`}
                    </span>
                  )}
                  {telemetry.outputTokens !== undefined && (
                    <span>out {telemetry.outputTokens}</span>
                  )}
                  {telemetry.reasoningTokens !== undefined && telemetry.reasoningTokens > 0 && (
                    <span>think {telemetry.reasoningTokens}</span>
                  )}
                  {costLabel && <span className="cmdPillMicro is-gold">{costLabel}</span>}
                  <span>finish: {telemetry.finishReason}</span>
                </div>

                {telemetry.steps.length > 0 && (
                  <div className="cmdTraceSteps">
                    {telemetry.steps.map(step => (
                      <div key={step.stepIndex} className="cmdTraceStep">
                        <div className="cmdTraceStepHead cmdTabular">
                          <strong>
                            #{step.stepIndex} {step.toolName}
                          </strong>
                          <span>
                            {step.durationMs}ms · {step.originalBytes}B
                            {step.truncatedForModel ? ` → ${step.compactedBytes}B (trimmed)` : ''}
                          </span>
                        </div>
                        {step.argsPreview && (
                          <code className="cmdTraceArgs">{step.argsPreview}</code>
                        )}
                        {step.error && <span className="cmdTraceErr">{step.error}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
});
