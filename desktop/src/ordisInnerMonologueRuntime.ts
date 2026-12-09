/**
 * Runtime orchestrator for Ordis proactive Inner Monologue, desktop interruptibility queries,
 * optional fast-model speech synthesis (fail-closed to deterministic fallback), and episode logging.
 */
import { invoke } from '@tauri-apps/api/core';
import type { generateText } from 'ai';
import { native } from './api.ts';
import {
  validateAssistantConfig,
  type AssistantConfig,
} from './assistantConfigModel.ts';
import type { LocalHabitProfile } from './assistant/habitProfilerModel.ts';
import type { OrdisEpisodeKind, OrdisMemoryEntry } from './assistant/memoryModel.ts';
import { recordOrdisEpisode } from './assistant/memoryRuntime.ts';
import { extractOrdisDirectorTags } from './ordisDirectorModel.ts';
import type { OrdisEmotionState } from './ordisEmotionModel.ts';
import {
  buildFallbackProactiveQuip,
  buildProactiveThoughtPrompt,
  evaluateInnerMonologueCandidate,
  type InnerMonologueCandidate,
  type InnerMonologueTriggerKind,
  type InnerMonologueVerdict,
} from './ordisInnerMonologueModel.ts';
import {
  evaluateInterruptibility,
  type DesktopInterruptibilitySnapshot,
  type GameMissionPhase,
  type InterruptibilityDecision,
} from './ordisInterruptibilityModel.ts';
import type { OrdisQuip } from './ordisModel.ts';
import { splitOrdisGlitchLine } from './ordisReactionModel.ts';

const PROACTIVE_LLM_TIMEOUT_MS = 8_000;
const PROACTIVE_LLM_MAX_TOKENS = 120;

export async function fetchDesktopInterruptibility(options?: {
  forceNative?: boolean;
  invokeImpl?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}): Promise<DesktopInterruptibilitySnapshot | null> {
  const isNative = options?.forceNative ?? native;
  if (!isNative) return null;
  const invokeFn =
    options?.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));
  try {
    const raw = await invokeFn<Partial<DesktopInterruptibilitySnapshot>>(
      'ordis_desktop_interruptibility',
    );
    if (!raw || typeof raw !== 'object') return null;
    return {
      gameRunning: Boolean(raw.gameRunning),
      gameForeground: Boolean(raw.gameForeground),
      notificationState:
        typeof raw.notificationState === 'string' ? raw.notificationState : 'unknown',
      exclusiveFullscreen: Boolean(raw.exclusiveFullscreen),
      busyOrPresentation: Boolean(raw.busyOrPresentation),
      activeWindowCategory:
        typeof raw.activeWindowCategory === 'string' ? raw.activeWindowCategory : 'other',
    };
  } catch {
    return null;
  }
}

function sanitizeGeneratedLine(raw: string, lang: 'zh' | 'en'): string {
  const clean = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/^["'「『“]+|["'」』”]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const cap = lang === 'en' ? 140 : 72;
  return clean.slice(0, cap).trim();
}

export async function generateProactiveOrdisLine(params: {
  candidate: InnerMonologueCandidate;
  memories?: readonly OrdisMemoryEntry[];
  emotionState?: OrdisEmotionState | null;
  lang: 'zh' | 'en';
  config?: (AssistantConfig & { proactiveLlmEnabled?: boolean }) | null;
  profileId?: string;
  hasSavedKey?: boolean;
  inlineApiKey?: string;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  generateTextImpl?: typeof generateText;
}): Promise<{
  text: string;
  quip: OrdisQuip;
  usedLlm: boolean;
}> {
  const memories = params.memories ?? [];
  const fallbackQuip = buildFallbackProactiveQuip(
    params.candidate,
    memories,
    params.emotionState,
    params.lang,
  );
  const fallbackText = [
    fallbackQuip.text,
    fallbackQuip.glitchText ?? '',
    fallbackQuip.afterGlitchText ?? '',
  ]
    .join('')
    .trim();

  const cfg = params.config;
  if (!cfg || cfg.proactiveLlmEnabled !== true) {
    return { text: fallbackText, quip: fallbackQuip, usedLlm: false };
  }

  const effectiveModelId = cfg.fastModelId?.trim() || cfg.model.trim();
  const effectiveConfig: AssistantConfig = {
    ...cfg,
    model: effectiveModelId,
  };
  const validation = validateAssistantConfig(
    effectiveConfig,
    Boolean(params.hasSavedKey),
    params.inlineApiKey ?? '',
  );
  if (!validation.ok) {
    return { text: fallbackText, quip: fallbackQuip, usedLlm: false };
  }

  if (params.abortSignal?.aborted) {
    return { text: fallbackText, quip: fallbackQuip, usedLlm: false };
  }

  const timeoutMs = params.timeoutMs ?? PROACTIVE_LLM_TIMEOUT_MS;
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  params.abortSignal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const [clientMod, aiMod] = await Promise.all([
      import('./assistantClient.ts'),
      params.generateTextImpl ? Promise.resolve(null) : import('ai'),
    ]);
    const resolvedKey = clientMod.resolveApiKeyForRequest(
      effectiveConfig,
      Boolean(params.hasSavedKey),
      params.inlineApiKey ?? '',
      params.profileId ?? effectiveConfig.presetId,
    );
    const customFetch = clientMod.createAssistantFetch({
      timeoutMs,
      stream: false,
      proxyMode: effectiveConfig.proxyMode,
      proxyUrl: effectiveConfig.proxyUrl,
      allowPrivateNetwork: Boolean(effectiveConfig.allowPrivateNetwork),
    });
    const model = await clientMod.createLanguageModel(effectiveConfig, resolvedKey, customFetch);
    const { system, prompt } = buildProactiveThoughtPrompt(
      params.candidate,
      memories,
      params.emotionState,
      params.lang,
    );
    if (controller.signal.aborted) {
      return { text: fallbackText, quip: fallbackQuip, usedLlm: false };
    }
    const runner = params.generateTextImpl ?? aiMod!.generateText;
    const result = await runner({
      model,
      system,
      prompt,
      maxOutputTokens: PROACTIVE_LLM_MAX_TOKENS,
      maxRetries: 0,
      abortSignal: controller.signal,
    });
    const stripped = extractOrdisDirectorTags(result.text ?? '').cleanText;
    const clean = sanitizeGeneratedLine(stripped, params.lang);
    if (!clean) {
      return { text: fallbackText, quip: fallbackQuip, usedLlm: false };
    }
    const split = splitOrdisGlitchLine(clean);
    const quip: OrdisQuip = {
      text: split.text || clean,
      ...(split.glitchText ? { glitchText: split.glitchText } : {}),
      ...(split.afterGlitchText ? { afterGlitchText: split.afterGlitchText } : {}),
    };
    const realizedText =
      [quip.text, quip.glitchText ?? '', quip.afterGlitchText ?? ''].join('').trim() || clean;
    return {
      text: realizedText,
      quip,
      usedLlm: true,
    };
  } catch {
    return { text: fallbackText, quip: fallbackQuip, usedLlm: false };
  } finally {
    clearTimeout(timer);
    params.abortSignal?.removeEventListener('abort', onParentAbort);
  }
}

function mapTriggerToEpisodeKind(kind: InnerMonologueTriggerKind): OrdisEpisodeKind {
  switch (kind) {
    case 'goal_triggered':
      return 'goal';
    case 'arbitration_milestone':
    case 'rare_drop':
      return 'milestone';
    case 'returning_gap':
      return 'reflection';
    default:
      return 'alert';
  }
}

export async function runInnerMonologueEvaluation(params: {
  accountScope?: string | null;
  candidate: InnerMonologueCandidate;
  desktop?: DesktopInterruptibilitySnapshot | null;
  missionPhase: GameMissionPhase;
  userBusyInUi: boolean;
  lastSpokenByKindMs?: Readonly<Record<string, number>>;
  lastAnyProactiveMs?: number;
  minGlobalCooldownMs?: number;
  thresholdBoost?: number;
  memories?: readonly OrdisMemoryEntry[];
  habitProfile?: LocalHabitProfile | null;
  emotionState?: OrdisEmotionState | null;
  lang: 'zh' | 'en';
  config?: (AssistantConfig & { proactiveLlmEnabled?: boolean }) | null;
  profileId?: string;
  hasSavedKey?: boolean;
  inlineApiKey?: string;
  nowMs?: number;
  persistEpisode?: boolean;
  generateTextImpl?: typeof generateText;
}): Promise<{
  interruptibility: InterruptibilityDecision;
  verdict: InnerMonologueVerdict;
  quip: OrdisQuip | null;
  text: string | null;
  usedLlm: boolean;
  episodeRecorded: boolean;
}> {
  const nowMs = params.nowMs ?? Date.now();
  const desktop =
    params.desktop !== undefined ? params.desktop : await fetchDesktopInterruptibility();
  const interruptibility = evaluateInterruptibility({
    desktop,
    missionPhase: params.missionPhase,
    priority: params.candidate.priority,
    userBusyInUi: params.userBusyInUi,
  });
  const verdict = evaluateInnerMonologueCandidate({
    candidate: params.candidate,
    interruptibility,
    lastSpokenByKindMs: params.lastSpokenByKindMs,
    lastAnyProactiveMs: params.lastAnyProactiveMs,
    minGlobalCooldownMs: params.minGlobalCooldownMs,
    thresholdBoost: params.thresholdBoost,
    memories: params.memories,
    habitProfile: params.habitProfile,
    emotionState: params.emotionState,
    nowMs,
  });

  if (!verdict.speak) {
    return {
      interruptibility,
      verdict,
      quip: null,
      text: null,
      usedLlm: false,
      episodeRecorded: false,
    };
  }

  const realized = await generateProactiveOrdisLine({
    candidate: params.candidate,
    memories: params.memories,
    emotionState: params.emotionState,
    lang: params.lang,
    config: params.config,
    profileId: params.profileId,
    hasSavedKey: params.hasSavedKey,
    inlineApiKey: params.inlineApiKey,
    generateTextImpl: params.generateTextImpl,
  });

  let episodeRecorded = false;
  if (params.persistEpisode !== false && verdict.shouldRecordEpisode) {
    episodeRecorded = await recordOrdisEpisode({
      accountScope: params.accountScope,
      episode: {
        kind: mapTriggerToEpisodeKind(params.candidate.kind),
        title: params.candidate.title,
        summary: params.candidate.detail || realized.text,
        entities: params.candidate.entities,
        importance: params.candidate.priority === 'critical' || params.candidate.priority === 'high' ? 4 : 3,
        occurredAtMs: nowMs,
      },
    }).catch(() => false);
  }

  return {
    interruptibility,
    verdict,
    quip: realized.quip,
    text: realized.text,
    usedLlm: realized.usedLlm,
    episodeRecorded,
  };
}
