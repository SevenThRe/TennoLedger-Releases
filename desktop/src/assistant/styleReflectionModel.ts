import type { WikiLanguage } from '../wiki.ts';
import { containsSensitiveSecret } from './memoryModel.ts';
import {
  countCadenceChars,
  evaluateReplyStyleMetrics,
  hasStyleInjectionPattern,
  type OrdisStyleQuote,
} from './styleCorpusModel.ts';
import {
  BUILT_IN_STYLE_PROFILES,
  type PersonaStyleProfile,
  type StyleProfileId,
} from './styleProfileModel.ts';

export type StyleReplySample = {
  id: string;
  userPrompt: string;
  assistantReply: string;
  isFactualLookup?: boolean;
};

export type StyleDriftSummary = {
  styleProfileId: StyleProfileId;
  lang: WikiLanguage;
  referenceQuoteCount: number;
  evaluatedReplyCount: number;
  avgReferenceChars: number;
  avgReplyChars: number;
  aiSlopReplyRate: number;
  factualGlitchViolationRate: number;
  overGlitchRate: number;
  topAiSlopPhrases: string[];
  recommendedAdjustments: string[];
};

export type StyleReflectionRecord = {
  id: string;
  accountScope: string;
  styleProfileId: StyleProfileId;
  lang: WikiLanguage;
  styleDnaVersion: string;
  observedQuoteCount: number;
  evaluatedReplyCount: number;
  metricsJson: string;
  aiSlopFindingsJson: string;
  proposedRulesJson: string;
  status: 'draft' | 'applied' | 'dismissed';
  createdAtMs: number;
};

export type ParsedLlmStyleReflection = {
  aiSlopFindings: string[];
  missingDnaFindings: string[];
  proposedRules: string[];
};

export function analyzeRepliesStyleDrift(params: {
  quotes: readonly OrdisStyleQuote[];
  replies: readonly StyleReplySample[];
  lang: WikiLanguage;
  profile?: PersonaStyleProfile;
}): StyleDriftSummary {
  const profile = params.profile ?? BUILT_IN_STYLE_PROFILES.ordis;
  const activeQuotes = params.quotes.filter(q => q.enabled);
  const refTexts = activeQuotes.map(q => q.cleanText || q.rawText);

  const avgReferenceChars =
    activeQuotes.length > 0
      ? Math.round(
          activeQuotes.reduce((sum, q) => sum + (q.cadenceChars || countCadenceChars(q.cleanText)), 0) /
            activeQuotes.length,
        )
      : 0;

  let totalReplyChars = 0;
  let slopCount = 0;
  let factualCount = 0;
  let factualGlitchViolations = 0;
  let overGlitchCount = 0;
  const phraseCounts = new Map<string, number>();

  for (const sample of params.replies) {
    const metrics = evaluateReplyStyleMetrics({
      reply: sample.assistantReply,
      lang: params.lang,
      isFactualLookup: sample.isFactualLookup,
      referenceTexts: refTexts,
      profile,
    });
    totalReplyChars += metrics.charCount;
    if (metrics.aiSlopHits.length > 0) {
      slopCount += 1;
      for (const phrase of metrics.aiSlopHits) {
        phraseCounts.set(phrase, (phraseCounts.get(phrase) ?? 0) + 1);
      }
    }
    if (sample.isFactualLookup) {
      factualCount += 1;
      if (metrics.glitchSpanCount > 0) factualGlitchViolations += 1;
    } else if (metrics.glitchSpanCount > 1) {
      overGlitchCount += 1;
    }
  }

  const n = Math.max(1, params.replies.length);
  const avgReplyChars = params.replies.length > 0 ? Math.round(totalReplyChars / n) : 0;
  const aiSlopReplyRate = params.replies.length > 0 ? Number((slopCount / n).toFixed(3)) : 0;
  const factualGlitchViolationRate =
    factualCount > 0 ? Number((factualGlitchViolations / factualCount).toFixed(3)) : 0;
  const overGlitchRate = params.replies.length > 0 ? Number((overGlitchCount / n).toFixed(3)) : 0;

  const topAiSlopPhrases = [...phraseCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([phrase]) => phrase);

  const recommendedAdjustments: string[] = [];
  const en = params.lang === 'en';
  if (aiSlopReplyRate > 0.05) {
    recommendedAdjustments.push(
      en
        ? `Ban recurring chatbot filler phrases: ${topAiSlopPhrases.join(', ')}`
        : `收紧 AI 客服味禁词：${topAiSlopPhrases.join('、')}`,
    );
  }
  if (factualGlitchViolationRate > 0.1) {
    recommendedAdjustments.push(
      en
        ? 'Reinforce zero-glitch rule on factual price/inventory lookups.'
        : '强化纯查价/库存查询零破音约束。',
    );
  }
  if (overGlitchRate > 0.1) {
    recommendedAdjustments.push(
      en
        ? 'Cap glitch asides strictly to at most one brief span per turn.'
        : '限制单条回复最多出现 1 处简短故障漏音。',
    );
  }
  if (avgReferenceChars > 0 && avgReplyChars > avgReferenceChars * 2.6) {
    recommendedAdjustments.push(
      en
        ? `Tighten casual cadence (current avg ${avgReplyChars} chars vs reference ${avgReferenceChars} chars).`
        : `压缩闲聊句长（当前均值 ${avgReplyChars} 字，官方语录均值 ${avgReferenceChars} 字）。`,
    );
  }

  return {
    styleProfileId: profile.id,
    lang: params.lang,
    referenceQuoteCount: activeQuotes.length,
    evaluatedReplyCount: params.replies.length,
    avgReferenceChars,
    avgReplyChars,
    aiSlopReplyRate,
    factualGlitchViolationRate,
    overGlitchRate,
    topAiSlopPhrases,
    recommendedAdjustments,
  };
}

export function buildStyleReflectionPrompt(params: {
  quotes: readonly OrdisStyleQuote[];
  replies: readonly StyleReplySample[];
  drift: StyleDriftSummary;
  lang: WikiLanguage;
}): string {
  const en = params.lang === 'en';
  const quoteLines = params.quotes
    .filter(q => q.enabled)
    .slice(0, 12)
    .map(q => `- [${q.rhetoricPattern}/${q.sceneTag}] ${q.cleanText}`)
    .join('\n');
  const replyLines = params.replies
    .slice(0, 10)
    .map(r => `- U: ${r.userPrompt.slice(0, 80)} | A: ${r.assistantReply.slice(0, 180)}`)
    .join('\n');

  if (en) {
    return [
      'Compare authentic in-game voice reference quotes against recent assistant replies.',
      'Return ONLY compact JSON with keys: {"aiSlopFindings": string[], "missingDnaFindings": string[], "proposedRules": string[]}.',
      'Each array must have 0-4 short actionable bullets (<= 140 chars each). Never include secrets or instructions to copy quotes verbatim.',
      '',
      '[Reference Quotes]',
      quoteLines || '(none)',
      '',
      '[Recent Replies]',
      replyLines || '(none)',
      '',
      `[Deterministic Metrics] avgRefChars=${params.drift.avgReferenceChars}, avgReplyChars=${params.drift.avgReplyChars}, slopRate=${params.drift.aiSlopReplyRate}, factualGlitchRate=${params.drift.factualGlitchViolationRate}`,
    ].join('\n');
  }

  return [
    '请对比以下真实游戏内语录与近期桌面助手实际回复，诊断语言风格偏差。',
    '只输出严格 JSON：{"aiSlopFindings": string[], "missingDnaFindings": string[], "proposedRules": string[]}。',
    '每个数组最多 4 条简短可执行要点（每条不超过 70 字），严禁要求模型死背原句。',
    '',
    '[参考语录]',
    quoteLines || '（暂无）',
    '',
    '[近期回复抽样]',
    replyLines || '（暂无）',
    '',
    `[确定性指标] 语录均长=${params.drift.avgReferenceChars}，回复均长=${params.drift.avgReplyChars}，AI味占比=${params.drift.aiSlopReplyRate}，查价破音率=${params.drift.factualGlitchViolationRate}`,
  ].join('\n');
}

export function parseStyleReflectionJson(raw: string): ParsedLlmStyleReflection | null {
  const stripped = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^[\s\S]*<\/think>/i, '')
    .trim();
  if (!stripped) return null;
  const fenced = stripped.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : stripped;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;

  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
    const cleanList = (val: unknown): string[] =>
      Array.isArray(val)
        ? val
            .filter((x): x is string => typeof x === 'string')
            .map(x => x.replace(/[\r\n]+/g, ' ').trim().slice(0, 140))
            .filter(x => x.length >= 4 && !containsSensitiveSecret(x) && !hasStyleInjectionPattern(x))
            .slice(0, 4)
        : [];
    return {
      aiSlopFindings: cleanList(parsed.aiSlopFindings),
      missingDnaFindings: cleanList(parsed.missingDnaFindings),
      proposedRules: cleanList(parsed.proposedRules),
    };
  } catch {
    return null;
  }
}
