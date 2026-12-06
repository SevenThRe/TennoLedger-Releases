/**
 * Pure domain schema and serializer for structured Ordis Agent run & error logs.
 * Zero React/DOM/Tauri dependencies (ARCH001 pure model).
 */
import type { AssistantErrorCategory } from './errorModel.ts';
import { redactSecrets } from './errorModel.ts';

export type AgentTurnLogStatus = 'ok' | 'error' | 'aborted';

export type AgentRecoveryMode =
  | 'none'
  | 'step_retry'
  | 'fallback_reattempt'
  | 'fallback_synthesis';

export type AgentToolCallLogEntry = {
  stepIndex: number;
  toolName: string;
  ok: boolean;
  durationMs: number;
  argsPreview: string;
  originalBytes: number;
  compactedBytes: number;
  truncatedForModel: boolean;
  error?: string;
};

export type AgentTurnErrorLogEntry = {
  category: AssistantErrorCategory;
  statusCode?: number;
  message: string;
  rawSnippet?: string;
};

export type AgentTurnLogEntry = {
  schemaVersion: 1;
  turnId: string;
  startedAt: string;
  finishedAt: string;
  totalDurationMs: number;
  firstTokenMs?: number;
  surface: string;
  profileId?: string;
  protocol: string;
  requestedModelId: string;
  activeModelId: string;
  fallbackModelId?: string;
  fallbackModelUsed?: string;
  reasoningEffort?: string;
  status: AgentTurnLogStatus;
  finishReason?: string;
  recoveryMode: AgentRecoveryMode;
  attemptCount: number;
  retryCount: number;
  llmSteps: number;
  promptChars: number;
  toolSchemaChars: number;
  exposedToolCount: number;
  exposedTools: string[];
  routedDomains: string[];
  userPromptPreview: string;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  toolCalls: AgentToolCallLogEntry[];
  error?: AgentTurnErrorLogEntry;
};

function sanitizePreview(raw: string, secrets: readonly string[], maxChars: number): string {
  const cleaned = redactSecrets(raw, secrets)
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxChars - 1))}…`;
}

export function buildAgentTurnLogEntry(params: {
  turnId: string;
  startedAtMs: number;
  finishedAtMs: number;
  firstTokenMs?: number;
  surface: string;
  profileId?: string;
  protocol: string;
  requestedModelId: string;
  activeModelId: string;
  fallbackModelId?: string;
  fallbackModelUsed?: string;
  reasoningEffort?: string;
  status: AgentTurnLogStatus;
  finishReason?: string;
  recoveryMode: AgentRecoveryMode;
  attemptCount: number;
  retryCount: number;
  llmSteps: number;
  promptChars: number;
  toolSchemaChars: number;
  exposedTools: readonly string[];
  routedDomains: readonly string[];
  userPrompt: string;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  toolCalls: readonly AgentToolCallLogEntry[];
  error?: AgentTurnErrorLogEntry;
  secrets?: readonly string[];
}): AgentTurnLogEntry {
  const secrets = params.secrets ?? [];
  const totalDurationMs = Math.max(1, Math.round(params.finishedAtMs - params.startedAtMs));
  return {
    schemaVersion: 1,
    turnId: params.turnId,
    startedAt: new Date(params.startedAtMs).toISOString(),
    finishedAt: new Date(params.finishedAtMs).toISOString(),
    totalDurationMs,
    ...(params.firstTokenMs !== undefined ? { firstTokenMs: Math.max(1, Math.round(params.firstTokenMs)) } : {}),
    surface: params.surface,
    ...(params.profileId ? { profileId: params.profileId } : {}),
    protocol: params.protocol,
    requestedModelId: params.requestedModelId,
    activeModelId: params.activeModelId,
    ...(params.fallbackModelId ? { fallbackModelId: params.fallbackModelId } : {}),
    ...(params.fallbackModelUsed ? { fallbackModelUsed: params.fallbackModelUsed } : {}),
    ...(params.reasoningEffort ? { reasoningEffort: params.reasoningEffort } : {}),
    status: params.status,
    ...(params.finishReason ? { finishReason: params.finishReason } : {}),
    recoveryMode: params.recoveryMode,
    attemptCount: Math.max(1, params.attemptCount),
    retryCount: Math.max(0, params.retryCount),
    llmSteps: Math.max(0, params.llmSteps),
    promptChars: Math.max(0, Math.round(params.promptChars)),
    toolSchemaChars: Math.max(0, Math.round(params.toolSchemaChars)),
    exposedToolCount: params.exposedTools.length,
    exposedTools: [...params.exposedTools],
    routedDomains: [...params.routedDomains],
    userPromptPreview: sanitizePreview(params.userPrompt, secrets, 220),
    ...(params.inputTokens !== undefined ? { inputTokens: params.inputTokens } : {}),
    ...(params.cachedInputTokens !== undefined ? { cachedInputTokens: params.cachedInputTokens } : {}),
    ...(params.outputTokens !== undefined ? { outputTokens: params.outputTokens } : {}),
    ...(params.reasoningTokens !== undefined ? { reasoningTokens: params.reasoningTokens } : {}),
    toolCalls: params.toolCalls.slice(0, 32).map(tc => ({
      stepIndex: tc.stepIndex,
      toolName: tc.toolName,
      ok: tc.ok,
      durationMs: Math.max(0, Math.round(tc.durationMs)),
      argsPreview: sanitizePreview(tc.argsPreview, secrets, 220),
      originalBytes: Math.max(0, Math.round(tc.originalBytes)),
      compactedBytes: Math.max(0, Math.round(tc.compactedBytes)),
      truncatedForModel: Boolean(tc.truncatedForModel),
      ...(tc.error ? { error: sanitizePreview(tc.error, secrets, 260) } : {}),
    })),
    ...(params.error
      ? {
          error: {
            category: params.error.category,
            ...(params.error.statusCode !== undefined ? { statusCode: params.error.statusCode } : {}),
            message: sanitizePreview(params.error.message, secrets, 360),
            ...(params.error.rawSnippet
              ? { rawSnippet: sanitizePreview(params.error.rawSnippet, secrets, 480) }
              : {}),
          },
        }
      : {}),
  };
}
