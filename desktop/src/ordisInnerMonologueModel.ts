/**
 * Pure domain model for Ordis event-driven Inner Monologue & Motivation Arbiter.
 * Zero React/Tauri/DOM/localStorage dependencies (ARCH001 pure model).
 */
import type { LocalHabitProfile } from './assistant/habitProfilerModel.ts';
import type { OrdisMemoryEntry } from './assistant/memoryModel.ts';
import type { OrdisEmotionState } from './ordisEmotionModel.ts';
import type {
  InterruptibilityDecision,
  ProactivePriority,
} from './ordisInterruptibilityModel.ts';
import type { OrdisQuip } from './ordisModel.ts';

export type InnerMonologueTriggerKind =
  | 'goal_triggered'
  | 'mission_debrief'
  | 'arbitration_milestone'
  | 'rare_drop'
  | 'defeat_streak'
  | 'foundry_ready'
  | 'returning_gap'
  | 'idle_reflection';

export type InnerMonologueCandidate = {
  id: string;
  kind: InnerMonologueTriggerKind;
  priority: ProactivePriority;
  title: string;
  detail: string;
  entities?: readonly string[];
  motivationBoost?: number;
  cooldownMs?: number;
  createdAtMs: number;
};

export type InnerMonologueEvaluationInput = {
  candidate: InnerMonologueCandidate;
  interruptibility: InterruptibilityDecision;
  lastSpokenByKindMs?: Readonly<Record<string, number>>;
  lastAnyProactiveMs?: number;
  minGlobalCooldownMs?: number;
  thresholdBoost?: number;
  memories?: readonly OrdisMemoryEntry[];
  habitProfile?: LocalHabitProfile | null;
  emotionState?: OrdisEmotionState | null;
  nowMs: number;
};

export type InnerMonologueVerdict = {
  speak: boolean;
  defer: boolean;
  audioOnly: boolean;
  motivationScore: number;
  threshold: number;
  reason: string;
  matchedMemory: OrdisMemoryEntry | null;
  suggestedMood: 'idle' | 'happy' | 'curious' | 'comfort' | 'smug' | 'glitch';
  shouldRecordEpisode: boolean;
};

const BASE_MOTIVATION_BY_KIND: Readonly<Record<InnerMonologueTriggerKind, number>> = {
  goal_triggered: 88,
  rare_drop: 82,
  defeat_streak: 78,
  arbitration_milestone: 76,
  returning_gap: 74,
  foundry_ready: 72,
  mission_debrief: 66,
  idle_reflection: 48,
};

const DEFAULT_COOLDOWN_MS_BY_KIND: Readonly<Record<InnerMonologueTriggerKind, number>> = {
  goal_triggered: 15 * 60 * 1000,
  rare_drop: 6 * 60 * 1000,
  defeat_streak: 10 * 60 * 1000,
  arbitration_milestone: 8 * 60 * 1000,
  returning_gap: 6 * 60 * 60 * 1000,
  foundry_ready: 10 * 60 * 1000,
  mission_debrief: 15 * 60 * 1000,
  idle_reflection: 30 * 60 * 1000,
};

const EPISODE_WORTHY_KINDS: ReadonlySet<InnerMonologueTriggerKind> = new Set([
  'goal_triggered',
  'arbitration_milestone',
  'rare_drop',
  'defeat_streak',
  'mission_debrief',
  'returning_gap',
]);

const CJK_STOP_BIGRAMS: ReadonlySet<string> = new Set([
  '指挥',
  '挥官',
  '正在',
  '已经',
  '一个',
  '一些',
  '现在',
  '目前',
  '可以',
  '需要',
  '准备',
  '完成',
  '触发',
  '提醒',
]);

export function extractSearchTerms(candidate: InnerMonologueCandidate): string[] {
  const raw: string[] = [];
  const pushCjkTerms = (text: string) => {
    const cjkRuns = text.match(/[\u4e00-\u9fff]{2,}/g);
    if (!cjkRuns) return;
    for (const run of cjkRuns) {
      if (run.length <= 4 && !CJK_STOP_BIGRAMS.has(run) && run !== '指挥官') {
        raw.push(run);
      }
      for (let i = 0; i + 1 < run.length && raw.length < 40; i += 1) {
        const bg = run.slice(i, i + 2);
        if (!CJK_STOP_BIGRAMS.has(bg)) {
          raw.push(bg);
        }
      }
    }
  };

  for (const e of candidate.entities ?? []) {
    const clean = e.trim().toLowerCase();
    if (clean.length >= 2) {
      raw.push(clean);
      pushCjkTerms(clean);
    }
  }
  const combined = `${candidate.title} ${candidate.detail}`.toLowerCase();
  const asciiTokens = combined
    .split(/[^a-z0-9]+/i)
    .map(t => t.trim())
    .filter(t => t.length >= 3);
  for (const tok of asciiTokens.slice(0, 12)) {
    raw.push(tok);
  }
  pushCjkTerms(combined);
  return [...new Set(raw)];
}

function findResonantMemory(
  candidate: InnerMonologueCandidate,
  memories: readonly OrdisMemoryEntry[] | undefined,
): OrdisMemoryEntry | null {
  if (!memories || memories.length === 0) return null;
  const active = memories.filter(m => !m.supersededBy);
  if (active.length === 0) return null;
  const terms = extractSearchTerms(candidate);
  if (terms.length === 0) {
    return active.find(m => m.pinned) ?? active[0] ?? null;
  }
  let best: OrdisMemoryEntry | null = null;
  let bestScore = 0;
  for (const mem of active) {
    const hay = mem.content.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (hay.includes(term)) score += 1;
    }
    if (score > 0) {
      const weighted = score * 2 + (mem.pinned ? 2 : 0) + mem.importance * 0.2;
      if (weighted > bestScore) {
        bestScore = weighted;
        best = mem;
      }
    }
  }
  return best;
}

function habitResonates(
  candidate: InnerMonologueCandidate,
  habitProfile: LocalHabitProfile | null | undefined,
): boolean {
  if (!habitProfile || habitProfile.signals.length === 0) return false;
  const terms = extractSearchTerms(candidate);
  if (terms.length === 0) return false;
  const blob = habitProfile.signals
    .map(s => `${s.labelEn} ${s.labelZh}`)
    .join(' ')
    .toLowerCase();
  return terms.some(t => blob.includes(t));
}

function resolveSuggestedMood(
  kind: InnerMonologueTriggerKind,
  emotionState?: OrdisEmotionState | null,
): InnerMonologueVerdict['suggestedMood'] {
  switch (kind) {
    case 'goal_triggered':
    case 'rare_drop':
    case 'foundry_ready':
      return 'happy';
    case 'defeat_streak':
      return 'comfort';
    case 'arbitration_milestone':
      return emotionState?.glitchIntensity === 'off' ? 'happy' : 'smug';
    case 'returning_gap':
      return 'curious';
    case 'mission_debrief':
      return 'curious';
    case 'idle_reflection':
    default:
      return emotionState?.mood === 'glitched' ? 'glitch' : 'idle';
  }
}

export function evaluateInnerMonologueCandidate(
  input: InnerMonologueEvaluationInput,
): InnerMonologueVerdict {
  const {
    candidate,
    interruptibility,
    lastSpokenByKindMs,
    lastAnyProactiveMs = 0,
    minGlobalCooldownMs,
    thresholdBoost = 0,
    memories,
    habitProfile,
    emotionState,
    nowMs,
  } = input;

  const matchedMemory = findResonantMemory(candidate, memories);
  const suggestedMood = resolveSuggestedMood(candidate.kind, emotionState);
  const shouldRecordEpisode = EPISODE_WORTHY_KINDS.has(candidate.kind);

  let motivation = BASE_MOTIVATION_BY_KIND[candidate.kind] ?? 50;
  if (typeof candidate.motivationBoost === 'number' && Number.isFinite(candidate.motivationBoost)) {
    motivation += Math.max(-20, Math.min(20, candidate.motivationBoost));
  }
  if (matchedMemory) motivation += 10;
  if (habitResonates(candidate, habitProfile)) motivation += 6;
  if (emotionState) {
    if (emotionState.energy >= 0.7) motivation += 5;
    else if (emotionState.energy <= 0.3) motivation -= 6;
    if (emotionState.affinity >= 300) motivation += 4;
    if (candidate.kind === 'defeat_streak' && emotionState.mood === 'comforting') {
      motivation += 8;
    }
  }
  const motivationScore = Math.max(0, Math.min(100, Math.round(motivation)));

  const kindCooldown = candidate.cooldownMs ?? DEFAULT_COOLDOWN_MS_BY_KIND[candidate.kind] ?? 60_000;
  const prevKindMs = lastSpokenByKindMs?.[candidate.kind] ?? 0;
  if (prevKindMs > 0 && nowMs - prevKindMs < kindCooldown) {
    return {
      speak: false,
      defer: false,
      audioOnly: false,
      motivationScore,
      threshold: 100,
      reason: 'kind_cooldown_active',
      matchedMemory,
      suggestedMood,
      shouldRecordEpisode,
    };
  }

  const effectiveGlobalCooldown =
    minGlobalCooldownMs ??
    (candidate.priority === 'critical' || candidate.priority === 'high' ? 30_000 : 300_000);
  if (lastAnyProactiveMs > 0 && nowMs - lastAnyProactiveMs < effectiveGlobalCooldown) {
    return {
      speak: false,
      defer: candidate.priority === 'high' || candidate.priority === 'critical',
      audioOnly: false,
      motivationScore,
      threshold: 100,
      reason: 'global_cooldown_active',
      matchedMemory,
      suggestedMood,
      shouldRecordEpisode,
    };
  }

  if (interruptibility.action === 'suppress_combat' || interruptibility.action === 'suppress_busy') {
    return {
      speak: false,
      defer: false,
      audioOnly: false,
      motivationScore,
      threshold: 100,
      reason: interruptibility.reason,
      matchedMemory,
      suggestedMood,
      shouldRecordEpisode,
    };
  }

  if (interruptibility.action === 'defer_to_orbiter') {
    return {
      speak: false,
      defer: true,
      audioOnly: false,
      motivationScore,
      threshold: 60,
      reason: interruptibility.reason,
      matchedMemory,
      suggestedMood,
      shouldRecordEpisode,
    };
  }

  const audioOnly = interruptibility.action === 'audio_only_fullscreen';
  const safeBoost = Number.isFinite(thresholdBoost)
    ? Math.max(0, Math.min(25, Math.round(thresholdBoost)))
    : 0;
  const baseThreshold =
    interruptibility.action === 'audio_only_fullscreen'
      ? 74
      : interruptibility.action === 'audio_or_minimal_combat'
        ? 72
        : 62;
  const threshold = Math.min(92, baseThreshold + safeBoost);

  if (motivationScore < threshold) {
    return {
      speak: false,
      defer: false,
      audioOnly,
      motivationScore,
      threshold,
      reason: 'below_motivation_threshold',
      matchedMemory,
      suggestedMood,
      shouldRecordEpisode,
    };
  }

  return {
    speak: true,
    defer: false,
    audioOnly,
    motivationScore,
    threshold,
    reason: audioOnly ? 'motivated_audio_only' : 'motivated_speak',
    matchedMemory,
    suggestedMood,
    shouldRecordEpisode,
  };
}

export function buildProactiveThoughtPrompt(
  candidate: InnerMonologueCandidate,
  memories: readonly OrdisMemoryEntry[],
  emotionState: OrdisEmotionState | null | undefined,
  lang: 'zh' | 'en',
): { system: string; prompt: string } {
  const matched = findResonantMemory(candidate, memories);
  const memSnippet = matched ? matched.content.slice(0, 80) : '';
  const mood = emotionState?.mood ?? 'idle';
  const glitch = emotionState?.glitchIntensity ?? 'classic';
  const title = candidate.title.replace(/[\r\n]+/g, ' ').trim().slice(0, 80);
  const detail = candidate.detail.replace(/[\r\n]+/g, ' ').trim().slice(0, 180);

  if (lang === 'en') {
    const glitchRule =
      glitch === 'off'
        ? 'No glitch brackets.'
        : 'Optional tiny bracketed aside like [GLORIOUS!] only if natural.';
    const foundryRule =
      candidate.kind === 'foundry_ready'
        ? ' For Foundry completions, match Ordis\'s authentic in-game Foundry transmission tone (e.g. "Ordis has completed a blueprint. Check the Foundry!") without clutter or dust jokes.'
        : '';
    return {
      system: `You are Cephalon Ordis inside TennoLedger. Output ONE crisp spoken line (max 105 chars) reacting to the live event. No markdown, no quotes, no filler. Current mood: ${mood}. ${glitchRule}${foundryRule}`,
      prompt: [
        `Event (${candidate.kind}): ${title}`,
        `Details: ${detail}`,
        ...(memSnippet ? [`Relevant memory: ${memSnippet}`] : []),
      ].join('\n'),
    };
  }

  const glitchRuleZh =
    glitch === 'off'
      ? '不要使用【】故障插话。'
      : '若情绪起伏自然，可带一个极短的【故障反差】插话。';
  const foundryRuleZh =
    candidate.kind === 'foundry_ready'
      ? '铸造厂完工播报请贴合游戏内 Ordis 原版播报口吻（如「中枢奥迪斯完成了……的蓝图。去铸造厂看看吧！」），不要使用「占炉子」「吃灰」等调侃。'
      : '';
  return {
    system: `你是 Warframe 中枢 Ordis。请针对下方实时事件输出唯一一句简短自然的中文主动台词（不超过 44 字）。不要 Markdown、不要引号、不要套话。当前心情：${mood}。${glitchRuleZh}${foundryRuleZh}`,
    prompt: [
      `事件（${candidate.kind}）：${title}`,
      `详情：${detail}`,
      ...(memSnippet ? [`相关长期记忆：${memSnippet}`] : []),
    ].join('\n'),
  };
}

export function buildFallbackProactiveQuip(
  candidate: InnerMonologueCandidate,
  memories: readonly OrdisMemoryEntry[],
  emotionState: OrdisEmotionState | null | undefined,
  lang: 'zh' | 'en',
): OrdisQuip {
  const matched = findResonantMemory(candidate, memories);
  const detail = candidate.detail.trim();
  const title = candidate.title.trim();
  const glitchAllowed = (emotionState?.glitchIntensity ?? 'classic') !== 'off';

  if (lang === 'en') {
    switch (candidate.kind) {
      case 'goal_triggered':
        return {
          text: detail || `Goal update: ${title}.`,
          ...(glitchAllowed ? { glitchText: ' [LOCK IT IN!]' } : {}),
        };
      case 'arbitration_milestone':
        return {
          text: detail || `Arbitration milestone reached: ${title}.`,
          ...(glitchAllowed ? { glitchText: ' [KEEP FARMING!]' } : {}),
        };
      case 'rare_drop':
        return {
          text: detail || `Rare drop logged: ${title}.`,
          ...(glitchAllowed ? { glitchText: ' [SHINY!]' } : {}),
        };
      case 'defeat_streak':
        return {
          text: detail || 'Rough streak, Operator. Regroup in the Orbiter and swap a mod if needed.',
        };
      case 'foundry_ready':
        return {
          text:
            detail ||
            (title
              ? `Ordis has completed "${title}". Check the Foundry!`
              : 'Ordis has completed a blueprint. Check the Foundry!'),
        };
      case 'returning_gap':
        return {
          text: matched
            ? `Welcome back, Operator! Still keeping an eye on: ${matched.content.slice(0, 48)}.`
            : detail || 'Welcome back to the Orbiter, Operator!',
        };
      case 'mission_debrief':
        return {
          text: detail || `Back in the Orbiter. ${title || 'Ready for the next run.'}`,
        };
      case 'idle_reflection':
      default:
        return {
          text: matched
            ? `Orbiter systems nominal. Remember your focus: ${matched.content.slice(0, 52)}.`
            : detail || title || 'All Orbiter systems nominal, Operator.',
        };
    }
  }

  switch (candidate.kind) {
    case 'goal_triggered':
      return {
        text: detail || `目标触发：${title}。`,
        ...(glitchAllowed ? { glitchText: '【快出手！】' } : {}),
      };
    case 'arbitration_milestone':
      return {
        text: detail || `仲裁里程碑：${title}。`,
        ...(glitchAllowed ? { glitchText: '【别停下来！】' } : {}),
      };
    case 'rare_drop':
      return {
        text: detail || `稀有战利品入账：${title}。`,
        ...(glitchAllowed ? { glitchText: '【闪闪发光！】' } : {}),
      };
    case 'defeat_streak':
      return {
        text: detail || '刚才那波火力太猛了，指挥官先回飞船喘口气，调整一下配卡再上。',
      };
    case 'foundry_ready':
      return {
        text:
          detail ||
          (title
            ? `中枢奥迪斯完成了「${title}」的蓝图。去铸造厂看看吧！`
            : '中枢奥迪斯完成了一份蓝图。去铸造厂看看吧！'),
      };
    case 'returning_gap':
      return {
        text: matched
          ? `欢迎回到轨道飞行器，指挥官！我还记着您的重点：${matched.content.slice(0, 32)}。`
          : detail || '欢迎回到轨道飞行器，指挥官！',
      };
    case 'mission_debrief':
      return {
        text: detail || `任务返航辛苦了，${title || '随时准备下一趟出击。'}`,
      };
    case 'idle_reflection':
    default:
      return {
        text: matched
          ? `飞船一切正常，指挥官。别忘了之前的计划：${matched.content.slice(0, 32)}。`
          : detail || title || '轨道飞行器一切正常，指挥官。',
      };
  }
}
