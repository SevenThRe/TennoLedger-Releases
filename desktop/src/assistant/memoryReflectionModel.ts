/**
 * Pure Sleep-Time Memory Reflection and Orbiter Ship Log synthesis model (ARCH001 pure).
 * Synthesizes recent episodes, active memories, and procedural habit signals into distilled
 * semantic and procedural memory consolidation ops, stale pruning lists, and a returning-gap
 * Orbiter Ship Log brief.
 */
import type { WikiLanguage } from '../wiki.ts';
import type { LocalHabitProfile, ProceduralHabitSignal } from './habitProfilerModel.ts';
import {
  consolidateMemoryCandidates,
  containsSensitiveSecret,
  guardExternalConsolidationOps,
  isMemoryEntryExpired,
  normalizeMemoryCategory,
  normalizeMemoryContent,
  normalizeMemoryImportance,
  normalizeMemoryConfidence,
  normalizeMemoryTopicKey,
  normalizeMemoryType,
  parseLlmConsolidationJson,
  pruneStaleAutoMemories,
  type MemoryConsolidationOp,
  type OrdisEpisodeEntry,
  type OrdisMemoryEntry,
  type TurnMemoryCandidate,
} from './memoryModel.ts';

export type OrbiterShipLogBrief = {
  headlineZh: string;
  headlineEn: string;
  bulletsZh: string[];
  bulletsEn: string[];
  greetingHintZh: string;
  greetingHintEn: string;
  sinceMs: number;
  generatedAtMs: number;
  episodeCount: number;
  activeGoalCount: number;
};

export type SleepTimeReflectionStats = {
  episodesAnalyzed: number;
  memoriesEvaluated: number;
  proceduralCandidates: number;
  proposedAdds: number;
  proposedUpdates: number;
  proposedPrunes: number;
};

export type SleepTimeReflectionPlan = {
  ops: MemoryConsolidationOp[];
  prunedIds: string[];
  shipLog: OrbiterShipLogBrief;
  stats: SleepTimeReflectionStats;
};

export type ParsedLlmSleepReflection = {
  ops: MemoryConsolidationOp[];
  shipLogSummary?: string;
};

const DAY_MS = 86_400_000;

function sanitizeAscii(text: string): string {
  return text
    .replace(/[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normalizeEntityKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff_-]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function distillCandidatesFromEpisodes(
  episodes: readonly OrdisEpisodeEntry[],
  lang: WikiLanguage,
): TurnMemoryCandidate[] {
  const candidates: TurnMemoryCandidate[] = [];
  if (!Array.isArray(episodes) || episodes.length === 0) return candidates;

  const en = lang === 'en';
  const entityCounts = new Map<string, { display: string; count: number; maxImportance: number }>();

  for (const ep of episodes) {
    if (!ep) continue;
    const title = normalizeMemoryContent(ep.title ?? '');
    const summary = normalizeMemoryContent(ep.summary ?? '');
    if (containsSensitiveSecret(title) || containsSensitiveSecret(summary)) continue;

    // Promote high-importance milestone or goal episodes into semantic memory candidates
    if ((ep.kind === 'milestone' || ep.kind === 'goal') && ep.importance >= 4) {
      const content =
        summary && summary.length >= 6
          ? summary
          : title;
      if (content.length >= 6) {
        candidates.push({
          category: ep.kind === 'milestone' ? 'milestone' : 'goal',
          content: content.slice(0, 220),
          importance: normalizeMemoryImportance(ep.importance),
          confidence: 0.82,
          memoryType: 'semantic',
          reason: 'sleep_episode_distillation',
        });
      }
    }

    const seenInEpisode = new Set<string>();
    for (const rawEnt of ep.entities ?? []) {
      const display = normalizeMemoryContent(String(rawEnt ?? '')).slice(0, 48);
      if (display.length < 2 || containsSensitiveSecret(display)) continue;
      const key = normalizeEntityKey(display);
      if (!key || seenInEpisode.has(key)) continue;
      seenInEpisode.add(key);
      const prev = entityCounts.get(key);
      if (prev) {
        prev.count += 1;
        prev.maxImportance = Math.max(prev.maxImportance, ep.importance || 3);
      } else {
        entityCounts.set(key, {
          display,
          count: 1,
          maxImportance: normalizeMemoryImportance(ep.importance),
        });
      }
    }
  }

  // Recurring entities across >= 3 episodes become a distilled semantic focus memory
  const recurring = [...entityCounts.values()]
    .filter(item => item.count >= 3)
    .sort((a, b) => b.count - a.count || b.maxImportance - a.maxImportance)
    .slice(0, 2);

  for (const item of recurring) {
    const safeEn = sanitizeAscii(item.display) || item.display;
    const topicSlug = normalizeMemoryTopicKey(`focus:${item.display}`);
    candidates.push({
      category: 'goal',
      content: en
        ? `Recurring focus topic: ${safeEn} (${item.count} recent sessions)`
        : `近期持续关注：${item.display}（近 ${item.count} 次提及）`,
      ...(topicSlug ? { topicKey: topicSlug } : {}),
      importance: Math.min(4, Math.max(3, item.maxImportance)),
      confidence: normalizeMemoryConfidence(0.68 + Math.min(0.24, item.count * 0.05)),
      memoryType: 'semantic',
      reason: 'sleep_recurring_entity',
    });
  }

  return candidates;
}

function distillProceduralCandidates(
  proceduralSignals: readonly ProceduralHabitSignal[],
  lang: WikiLanguage,
): TurnMemoryCandidate[] {
  const candidates: TurnMemoryCandidate[] = [];
  if (!Array.isArray(proceduralSignals) || proceduralSignals.length === 0) return candidates;
  const en = lang === 'en';

  for (const sig of proceduralSignals) {
    if (!sig || sig.confidence < 0.62 || sig.evidenceCount < 2) continue;
    const content = normalizeMemoryContent(en ? sig.ruleEn : sig.ruleZh);
    if (!content || content.length < 4 || containsSensitiveSecret(content)) continue;
    candidates.push({
      category: sig.category,
      content,
      topicKey: normalizeMemoryTopicKey(sig.topicKey),
      importance: normalizeMemoryImportance(sig.importance),
      confidence: normalizeMemoryConfidence(sig.confidence),
      memoryType: 'procedural',
      reason: 'procedural_habit_learning',
    });
  }

  return candidates;
}

export function buildOrbiterShipLogBrief(params: {
  activeMemories: readonly OrdisMemoryEntry[];
  episodes: readonly OrdisEpisodeEntry[];
  nowMs?: number;
}): OrbiterShipLogBrief {
  const nowMs = params.nowMs ?? Date.now();
  const sortedEpisodes = [...params.episodes]
    .filter(ep => !containsSensitiveSecret(ep.title) && !containsSensitiveSecret(ep.summary))
    .sort((a, b) => b.occurredAtMs - a.occurredAtMs);

  const recentEpisodes = sortedEpisodes.slice(0, 12);
  const sinceMs =
    recentEpisodes.length > 0
      ? recentEpisodes[recentEpisodes.length - 1].occurredAtMs
      : nowMs - 7 * DAY_MS;

  const activeGoals = params.activeMemories.filter(
    m => !isMemoryEntryExpired(m, nowMs) && m.category === 'goal' && !containsSensitiveSecret(m.content),
  );
  const proceduralRules = params.activeMemories.filter(
    m => !isMemoryEntryExpired(m, nowMs) && m.memoryType === 'procedural' && !containsSensitiveSecret(m.content),
  );

  const bulletsZh: string[] = [];
  const bulletsEn: string[] = [];

  for (const ep of recentEpisodes.slice(0, 3)) {
    const title = normalizeMemoryContent(ep.title).slice(0, 64);
    const summary = normalizeMemoryContent(ep.summary).slice(0, 96);
    if (title || summary) {
      bulletsZh.push(summary && summary !== title ? `${title}：${summary}` : (title || summary));
      const asciiTitle = sanitizeAscii(title);
      const asciiSummary = sanitizeAscii(summary);
      if (asciiTitle || asciiSummary) {
        bulletsEn.push(
          asciiTitle && asciiSummary && asciiTitle !== asciiSummary
            ? `${asciiTitle}: ${asciiSummary}`
            : (asciiTitle || asciiSummary),
        );
      } else {
        bulletsEn.push(`Recorded ${ep.kind || 'activity'} event`);
      }
    }
  }

  for (const goal of activeGoals.slice(0, 2)) {
    const clean = normalizeMemoryContent(goal.content).slice(0, 96);
    if (!clean) continue;
    bulletsZh.push(`当前目标：${clean}`);
    const enGoal = sanitizeAscii(clean);
    bulletsEn.push(enGoal ? `Active goal: ${enGoal}` : 'Active tracked Operator goal');
  }

  if (proceduralRules.length > 0 && bulletsZh.length < 5) {
    bulletsZh.push(`已沉淀 ${proceduralRules.length} 条自动化操作习惯规则`);
    bulletsEn.push(`${proceduralRules.length} learned procedural habit rule(s) active`);
  }

  if (bulletsZh.length === 0) {
    bulletsZh.push('轨道飞行器各子系统运行正常，等待指挥官下达新指令。');
    bulletsEn.push('All Orbiter subsystems nominal; standing by for new Operator orders.');
  }

  const headlineZh =
    recentEpisodes.length > 0
      ? `轨道飞行器航海日志 · 汇总近 ${recentEpisodes.length} 条活动与 ${activeGoals.length} 项进行中目标`
      : `轨道飞行器航海日志 · 当前追踪 ${activeGoals.length} 项长期目标`;

  const headlineEn =
    recentEpisodes.length > 0
      ? `Orbiter Ship Log · ${recentEpisodes.length} recent events & ${activeGoals.length} active goals`
      : `Orbiter Ship Log · ${activeGoals.length} active long-term goals`;

  const leadZh = bulletsZh[0] ?? '轨道飞行器待命中';
  const leadEn = bulletsEn[0] ?? 'Orbiter standing by';

  return {
    headlineZh,
    headlineEn,
    bulletsZh: bulletsZh.slice(0, 5),
    bulletsEn: bulletsEn.slice(0, 5),
    greetingHintZh: `欢迎回到轨道飞行器，指挥官！上次进展：${leadZh}`,
    greetingHintEn: `Welcome back to the Orbiter, Operator! Last log: ${leadEn}`,
    sinceMs,
    generatedAtMs: nowMs,
    episodeCount: recentEpisodes.length,
    activeGoalCount: activeGoals.length,
  };
}

export function buildDeterministicSleepTimeReflection(params: {
  existingMemories: readonly OrdisMemoryEntry[];
  episodes: readonly OrdisEpisodeEntry[];
  proceduralSignals?: readonly ProceduralHabitSignal[];
  habitProfile?: LocalHabitProfile | null;
  lang: WikiLanguage;
  maxAutoEntries?: number;
  nowMs?: number;
}): SleepTimeReflectionPlan {
  const nowMs = params.nowMs ?? Date.now();
  const activeMemories = params.existingMemories.filter(m => !isMemoryEntryExpired(m, nowMs));
  const mergedProcedural = [
    ...(params.proceduralSignals ?? []),
    ...(params.habitProfile?.proceduralSignals ?? []),
  ];
  const dedupedProcedural: ProceduralHabitSignal[] = [];
  const seenProcKeys = new Set<string>();
  for (const sig of mergedProcedural) {
    if (!sig || seenProcKeys.has(sig.key)) continue;
    seenProcKeys.add(sig.key);
    dedupedProcedural.push(sig);
  }

  const episodeCandidates = distillCandidatesFromEpisodes(params.episodes, params.lang);
  const proceduralCandidates = distillProceduralCandidates(dedupedProcedural, params.lang);
  const allCandidates = [...episodeCandidates, ...proceduralCandidates];

  const rawOps = consolidateMemoryCandidates(activeMemories, allCandidates, nowMs);
  const ops = guardExternalConsolidationOps(
    activeMemories,
    rawOps.filter(op => op.action !== 'NOOP'),
    nowMs,
  );

  const cap = Math.max(10, params.maxAutoEntries ?? 80);
  const pruneResult = pruneStaleAutoMemories(activeMemories, cap, nowMs);

  const shipLog = buildOrbiterShipLogBrief({
    activeMemories,
    episodes: params.episodes,
    nowMs,
  });

  const proposedAdds = ops.filter(op => op.action === 'ADD').length;
  const proposedUpdates = ops.filter(op => op.action === 'UPDATE').length;

  return {
    ops,
    prunedIds: pruneResult.prunedIds,
    shipLog,
    stats: {
      episodesAnalyzed: params.episodes.length,
      memoriesEvaluated: activeMemories.length,
      proceduralCandidates: proceduralCandidates.length,
      proposedAdds,
      proposedUpdates,
      proposedPrunes: pruneResult.prunedIds.length,
    },
  };
}

export function buildSleepTimeReflectionPrompt(params: {
  existingMemories: readonly OrdisMemoryEntry[];
  episodes: readonly OrdisEpisodeEntry[];
  proceduralSignals?: readonly ProceduralHabitSignal[];
  lang: WikiLanguage;
}): { system: string; prompt: string } {
  const en = params.lang === 'en';
  const active = params.existingMemories.filter(m => !isMemoryEntryExpired(m)).slice(0, 30);
  const memLines = active
    .map(
      m =>
        `- id=${m.id} [${m.memoryType ?? 'semantic'}/${m.category}${m.pinned ? ',pinned' : ''}${m.topicKey ? `,topic=${m.topicKey}` : ''}]: ${m.content}`,
    )
    .join('\n');

  const epLines = params.episodes
    .slice(0, 20)
    .map(ep => `- [${ep.kind}] ${ep.title}: ${ep.summary}`)
    .join('\n');

  const procLines = (params.proceduralSignals ?? [])
    .slice(0, 10)
    .map(p => `- [${p.topicKey}] ${en ? p.ruleEn : p.ruleZh} (n=${p.evidenceCount})`)
    .join('\n');

  const system = en
    ? 'You are Ordis performing sleep-time memory consolidation. Distill recent episodes, Operator life/mood context, rapport evolution (optional topicKey "core:persona" or "core:operator_bond"), and habit signals into durable semantic or procedural memories plus a concise one-line Orbiter ship log summary. Return ONLY JSON: {"ops":[{"action":"ADD"|"UPDATE"|"DELETE"|"NOOP","targetId?":"...","category":"preference"|"goal"|"playstyle"|"fact"|"milestone","memoryType":"semantic"|"procedural","content":"...","topicKey?":"...","importance":1..5,"confidence":0..1}],"shipLogSummary":"..."}. Never store secrets or alter pinned memories.'
    : '你是正在执行休眠期记忆整理的 Ordis。请从近期情景事件、指挥官生活近况与情绪轨迹、关系默契演化（可选 topicKey="core:persona" 或 "core:operator_bond"）及行为习惯信号中提炼持久语义记忆或习惯规则，并给出一句简短的轨道飞行器航海日志摘要。仅返回合法 JSON：{"ops":[{"action":"ADD"|"UPDATE"|"DELETE"|"NOOP","targetId?":"...","category":"preference"|"goal"|"playstyle"|"fact"|"milestone","memoryType":"semantic"|"procedural","content":"...","topicKey?":"...","importance":1..5,"confidence":0..1}],"shipLogSummary":"..."}。严禁保存敏感凭据，严禁修改 pinned 记忆。';

  const prompt = [
    memLines ? `Active memories:\n${memLines}` : 'Active memories: (none)',
    epLines ? `Recent episodes:\n${epLines}` : 'Recent episodes: (none)',
    procLines ? `Procedural habit signals:\n${procLines}` : 'Procedural habit signals: (none)',
    'Output JSON object:',
  ].join('\n\n');

  return { system, prompt };
}

export function parseSleepTimeReflectionJson(rawText: string): ParsedLlmSleepReflection {
  if (!rawText || typeof rawText !== 'string') {
    return { ops: [] };
  }

  const ops = parseLlmConsolidationJson(rawText).map(op => ({
    ...op,
    category: normalizeMemoryCategory(op.category),
    memoryType: normalizeMemoryType(op.memoryType, 'semantic'),
  }));

  let shipLogSummary: string | undefined;
  try {
    const cleaned = rawText
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/^[\s\S]*<\/think>/i, '')
      .replace(/```(?:json)?/gi, '')
      .replace(/```/g, '')
      .trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
      if (typeof parsed.shipLogSummary === 'string') {
        const cleanSummary = normalizeMemoryContent(parsed.shipLogSummary).slice(0, 220);
        if (cleanSummary && !containsSensitiveSecret(cleanSummary)) {
          shipLogSummary = cleanSummary;
        }
      }
    }
  } catch {
    // Ops already parsed defensively above
  }

  return {
    ops,
    ...(shipLogSummary ? { shipLogSummary } : {}),
  };
}
