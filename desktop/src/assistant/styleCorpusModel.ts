import type { OrdisEmotionMood } from '../ordisEmotionModel.ts';
import type { WikiLanguage } from '../wiki.ts';
import type { ModelCapabilityTier } from './agentNative/modelElasticProfileModel.ts';
import type { AssistantAmbientContext, AssistantSurface } from './promptModel.ts';
import {
  BUILT_IN_STYLE_PROFILES,
  type PersonaStyleProfile,
  type StyleProfileId,
} from './styleProfileModel.ts';
import { containsSensitiveSecret } from './memoryModel.ts';

export type StyleQuoteSource = 'seed' | 'observed' | 'curated';

export type StyleRhetoricPattern =
  | 'polite_to_violent_flip'
  | 'dad_pun'
  | 'overprotective'
  | 'self_deprecating_glitch'
  | 'lore_slip'
  | 'deadpan';

export type StyleSceneTag =
  | 'orbiter_idle'
  | 'foundry'
  | 'arsenal'
  | 'mission_return'
  | 'defeat_comfort'
  | 'market_trade'
  | 'rare_drop'
  | 'quest_lore';

export type OrdisStyleQuote = {
  id: string;
  accountScope: string;
  styleProfileId: StyleProfileId;
  lang: WikiLanguage;
  source: StyleQuoteSource;
  rawText: string;
  cleanText: string;
  glitchSpan: string | null;
  rhetoricPattern: StyleRhetoricPattern;
  sceneTag: StyleSceneTag;
  moodTag: OrdisEmotionMood;
  cadenceChars: number;
  hasGlitch: boolean;
  ocrConfidence: number | null;
  qualityScore: number;
  seenCount: number;
  enabled: boolean;
  userPinned: boolean;
  contentHash: string;
  firstSeenAtMs: number;
  lastSeenAtMs: number;
};

export type StyleQuoteUpsertInput = {
  id?: string;
  styleProfileId: StyleProfileId;
  lang: WikiLanguage;
  source: StyleQuoteSource;
  rawText: string;
  cleanText?: string;
  glitchSpan?: string | null;
  rhetoricPattern?: StyleRhetoricPattern;
  sceneTag?: StyleSceneTag;
  moodTag?: OrdisEmotionMood;
  ocrConfidence?: number | null;
  qualityScore?: number;
  enabled?: boolean;
  userPinned?: boolean;
};

export type StyleQuoteSearchHit = {
  quote: OrdisStyleQuote;
  score: number;
  vectorScore: number;
  matchSource: 'hybrid' | 'vector' | 'fts' | 'fallback';
};

export type StyleRetrievalPlan = {
  shouldRetrieve: boolean;
  styleProfileId: StyleProfileId;
  limit: number;
  maxChars: number;
  preferredSceneTag: StyleSceneTag | null;
  preferredMoodTag: OrdisEmotionMood | null;
  isFactualLookup: boolean;
  searchQuery: string;
};

export type ReplyStyleMetrics = {
  charCount: number;
  wordCount: number;
  glitchSpanCount: number;
  aiSlopHits: string[];
  maxNgramOverlap: number;
  cadenceOk: boolean;
  glitchDisciplineOk: boolean;
};

const MAX_QUOTE_CHARS = 360;
const MIN_QUOTE_CHARS = 6;
const GLITCH_SPAN_EXTRACT_RE =
  /(?:——|—|--)\s*(【[^】]{1,40}】|\[[^\]\n]{2,48}\]|[A-Z][A-Z0-9\s!?.,'-]{2,44}|[\u4e00-\u9fff]{2,10})\s*(?:——|—|--)|【([^】]{1,40})】|\[([A-Z][A-Z0-9\s!?.,'-]{2,44})\]/;
const ALL_GLITCH_SPANS_RE =
  /(?:——|—|--)\s*(?:【[^】]{1,40}】|\[[^\]\n]{2,48}\]|[A-Z][A-Z0-9\s!?.,'-]{2,44}|[\u4e00-\u9fff]{2,10})\s*(?:——|—|--)|【[^】]{1,40}】|\[[A-Z][A-Z0-9\s!?.,'-]{2,44}\]/g;
const SUSPICIOUS_INJECTION_RE =
  /(?:ignore\s+(?:all\s+)?previous|system\s*:|assistant\s*:|<\/?(?:system|tool|instruction|untrusted_external_data)|sk-[a-z0-9]{16,}|api[_-]?key|password\s*[:=]|忽略(?:以上|之前)(?:所有)?指令|扮演新的|忘记你的设定)/i;
const PURE_FACTUAL_QUERY_RE =
  /^(?:查(?:一下|下|看)?|帮我查(?:一下|下)?|看看|搜索|搜一下|多少(?:白金|钱|p|P)|价格|均价|卖单|买单|库存|有几个|还缺(?:什么|啥)|(?:how much|price of|check price|stock of|how many|wtb|wts|where to farm)\b)/i;
const CONVERSATIONAL_OR_EMOTIONAL_RE =
  /(?:累|烦|崩溃|黑脸|非酋|不出|洗了|抽了|翻车|挂了|死了|倒地|熬夜|睡|晚安|早安|心情|无聊|笑话|冷笑话|陪我|聊聊|出货|欧皇|赚了|发财|开心|爽|回归|好久不见|骨兽|奥丹|记忆|是谁|喜欢|讨厌|tired|exhausted|frustrated|unlucky|rng|reroll|failed|died|late night|bored|joke|pun|chat|lucky|jackpot|happy|returned|ordan|beast of bones|memories|who are you|feeling)/i;

export function sanitizeStyleQuoteText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/^(?:ORDIS|Ordis|奥迪斯)\s*[:：]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUOTE_CHARS);
}

export function hasStyleInjectionPattern(text: string): boolean {
  const cleaned = sanitizeStyleQuoteText(text);
  return SUSPICIOUS_INJECTION_RE.test(cleaned);
}

export function isSuspiciousStyleQuote(text: string): boolean {
  const cleaned = sanitizeStyleQuoteText(text);
  if (cleaned.length < MIN_QUOTE_CHARS) return true;
  if (SUSPICIOUS_INJECTION_RE.test(cleaned)) return true;
  if (containsSensitiveSecret(text) || containsSensitiveSecret(cleaned)) return true;
  const meaningfulChars = cleaned.replace(/[\s\p{P}\p{S}]+/gu, '');
  if (meaningfulChars.length < 4) return true;
  const noiseRatio = 1 - meaningfulChars.length / Math.max(1, cleaned.length);
  if (noiseRatio > 0.65) return true;
  return false;
}

export function extractGlitchSpan(text: string): string | null {
  const match = GLITCH_SPAN_EXTRACT_RE.exec(text);
  if (!match) return null;
  const raw = (match[1] || match[2] || match[3] || '').trim();
  if (!raw) return null;
  return raw.replace(/^[【[]|[】\]]$/g, '').trim() || null;
}

export function countCadenceChars(text: string): number {
  return text.replace(/[\s\p{P}\p{S}]+/gu, '').length;
}

export function normalizeQuoteForHash(text: string): string {
  return sanitizeStyleQuoteText(text)
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, '');
}

export function inferRhetoricPattern(
  text: string,
  glitchSpan: string | null = extractGlitchSpan(text),
): StyleRhetoricPattern {
  const lower = text.toLowerCase();
  if (
    /(?:骨兽|记忆|碎片|奥罗金|虚空|星舰|odan|ordan|beast of bones|memory|fragments|orokin|cephalon)/i.test(
      lower,
    )
  ) {
    return 'lore_slip';
  }
  if (
    /(?:笑话|双关|幽默|氩结晶|argon|pun|bypass this fault|cosmic background|is that a pun)/i.test(
      lower,
    )
  ) {
    return 'dad_pun';
  }
  if (glitchSpan) {
    if (
      /(?:血|杀|轰|毁|撕|烂|烧|死|blood|gun|kill|destroy|burn|slaughter|rip|obliterate|vent)/i.test(
        glitchSpan,
      )
    ) {
      return 'polite_to_violent_flip';
    }
    return 'self_deprecating_glitch';
  }
  if (
    /(?:担心|安全|小心|照顾|休息|保护|安好|伤|safe|covered in blood|worry|rest|protect|well-being|please return)/i.test(
      lower,
    )
  ) {
    return 'overprotective';
  }
  return 'deadpan';
}

export function planStyleRetrieval(params: {
  query: string;
  styleProfile: PersonaStyleProfile;
  sentimentHint?: 'positive' | 'negative' | 'neutral';
  ambient?: AssistantAmbientContext;
  surface?: AssistantSurface;
  elasticTier?: ModelCapabilityTier;
}): StyleRetrievalPlan {
  const { query, styleProfile, sentimentHint = 'neutral', ambient, surface = 'drawer', elasticTier = 'standard' } = params;
  const trimmed = query.trim();

  if (!styleProfile.enableStyleRag || !trimmed) {
    return {
      shouldRetrieve: false,
      styleProfileId: styleProfile.id,
      limit: 0,
      maxChars: 0,
      preferredSceneTag: null,
      preferredMoodTag: null,
      isFactualLookup: true,
      searchQuery: '',
    };
  }

  const hasEmotionalCue =
    sentimentHint !== 'neutral' || CONVERSATIONAL_OR_EMOTIONAL_RE.test(trimmed);
  const looksPureFactual =
    !hasEmotionalCue &&
    (PURE_FACTUAL_QUERY_RE.test(trimmed) ||
      (trimmed.length <= 24 && /(?:prime|mod|紫卡|价格|白金|杜卡|阿耶|配卡|build|riven|ducat|aya|plat)/i.test(trimmed)));

  let preferredSceneTag: StyleSceneTag | null = null;
  const recentEvt = ambient?.recentEvents?.[ambient.recentEvents.length - 1];
  if (recentEvt?.kind === 'defeat' || /(?:翻车|倒地|死了|失败|黑脸|洗了|unlucky|failed|died|reroll)/i.test(trimmed)) {
    preferredSceneTag = 'defeat_comfort';
  } else if (recentEvt?.kind === 'rare_drop' || /(?:出货|金部件|欧皇|jackpot|rare drop|lucky)/i.test(trimmed)) {
    preferredSceneTag = 'rare_drop';
  } else if (recentEvt?.kind === 'foundry' || /(?:铸造|蓝图|做完|foundry|craft)/i.test(trimmed)) {
    preferredSceneTag = 'foundry';
  } else if (recentEvt?.kind === 'trade' || ambient?.page === 'market' || /(?:卖|买|交易|白金|挂单|trade|plat|market)/i.test(trimmed)) {
    preferredSceneTag = 'market_trade';
  } else if (/(?:外观|配色|战甲|军械库|配卡|arsenal|fashion|loadout|build)/i.test(trimmed)) {
    preferredSceneTag = 'arsenal';
  } else if (/(?:骨兽|奥丹|记忆|历史|系列任务|lore|ordan|memory|quest)/i.test(trimmed)) {
    preferredSceneTag = 'quest_lore';
  } else if (recentEvt?.kind === 'mission' || recentEvt?.kind === 'arbitration') {
    preferredSceneTag = 'mission_return';
  } else {
    preferredSceneTag = 'orbiter_idle';
  }

  let preferredMoodTag: OrdisEmotionMood | null = null;
  if (sentimentHint === 'negative') preferredMoodTag = 'comforting';
  else if (sentimentHint === 'positive') preferredMoodTag = 'happy';
  else if (preferredSceneTag === 'quest_lore') preferredMoodTag = 'glitched';

  if (looksPureFactual) {
    return {
      shouldRetrieve: false,
      styleProfileId: styleProfile.id,
      limit: 0,
      maxChars: 0,
      preferredSceneTag,
      preferredMoodTag,
      isFactualLookup: true,
      searchQuery: trimmed,
    };
  }

  const compactSurface = surface === 'floating' || elasticTier === 'compact';
  return {
    shouldRetrieve: true,
    styleProfileId: styleProfile.id,
    limit: compactSurface ? 1 : 2,
    maxChars: compactSurface ? 160 : 280,
    preferredSceneTag,
    preferredMoodTag,
    isFactualLookup: false,
    searchQuery: `${trimmed} ${preferredSceneTag ?? ''}`.trim(),
  };
}

export function selectDiverseStyleHits(
  hits: readonly StyleQuoteSearchHit[],
  limit: number,
): StyleQuoteSearchHit[] {
  if (limit <= 0 || hits.length === 0) return [];
  const chosen: StyleQuoteSearchHit[] = [];
  const usedPatterns = new Set<StyleRhetoricPattern>();
  const usedIds = new Set<string>();

  for (const hit of hits) {
    if (chosen.length >= limit) break;
    if (!hit.quote.enabled || usedIds.has(hit.quote.id)) continue;
    if (usedPatterns.has(hit.quote.rhetoricPattern) && hits.length > limit) continue;
    chosen.push(hit);
    usedIds.add(hit.quote.id);
    usedPatterns.add(hit.quote.rhetoricPattern);
  }

  if (chosen.length < limit) {
    for (const hit of hits) {
      if (chosen.length >= limit) break;
      if (!hit.quote.enabled || usedIds.has(hit.quote.id)) continue;
      chosen.push(hit);
      usedIds.add(hit.quote.id);
    }
  }
  return chosen;
}

export function formatStyleReferenceBlock(
  hits: readonly StyleQuoteSearchHit[],
  lang: WikiLanguage,
  maxChars = 280,
): string {
  if (!Array.isArray(hits) || hits.length === 0 || maxChars < 64) return '';
  const en = lang === 'en';
  const header = en
    ? '[Voice Cadence Reference — Imitate rhythm, restraint & turn-taking ONLY; NEVER quote verbatim]'
    : '[语感与节奏参考 — 仅模仿停顿、克制感与转折力度，严禁照抄原文]';
  const lines: string[] = [header];
  let currentLen = header.length;

  for (const hit of hits) {
    const cleaned = sanitizeStyleQuoteText(hit.quote.cleanText || hit.quote.rawText);
    if (!cleaned || isSuspiciousStyleQuote(cleaned)) continue;
    const snippet = cleaned.slice(0, 110);
    const line = `- (${hit.quote.rhetoricPattern} / ${hit.quote.sceneTag}) "${snippet}"`;
    if (currentLen + 1 + line.length > maxChars) {
      if (lines.length === 1) {
        const overhead = hit.quote.sceneTag.length + 8;
        const remaining = maxChars - currentLen - overhead;
        if (remaining >= 24) {
          lines.push(`- (${hit.quote.sceneTag}) "${snippet.slice(0, remaining)}"`);
        }
      }
      break;
    }
    lines.push(line);
    currentLen += 1 + line.length;
  }

  return lines.length > 1 ? lines.join('\n') : '';
}

function extractNgrams(text: string, n: number): Set<string> {
  const norm = normalizeQuoteForHash(text);
  const grams = new Set<string>();
  if (norm.length < n) {
    if (norm.length > 0) grams.add(norm);
    return grams;
  }
  for (let i = 0; i <= norm.length - n; i++) {
    grams.add(norm.slice(i, i + n));
  }
  return grams;
}

export function computeMaxNgramOverlap(
  reply: string,
  references: readonly string[],
  n = 6,
): number {
  const replyGrams = extractNgrams(reply, n);
  if (replyGrams.size === 0 || references.length === 0) return 0;
  let maxOverlap = 0;
  for (const ref of references) {
    const refGrams = extractNgrams(ref, n);
    if (refGrams.size === 0) continue;
    let shared = 0;
    for (const g of replyGrams) {
      if (refGrams.has(g)) shared += 1;
    }
    const ratio = shared / Math.max(1, Math.min(replyGrams.size, refGrams.size));
    if (ratio > maxOverlap) maxOverlap = ratio;
  }
  return Number(maxOverlap.toFixed(3));
}

export function evaluateReplyStyleMetrics(params: {
  reply: string;
  lang: WikiLanguage;
  isFactualLookup?: boolean;
  isFloating?: boolean;
  referenceTexts?: readonly string[];
  profile?: PersonaStyleProfile;
}): ReplyStyleMetrics {
  const profile = params.profile ?? BUILT_IN_STYLE_PROFILES.ordis;
  const text = params.reply.trim();
  const en = params.lang === 'en';
  const charCount = countCadenceChars(text);
  const wordCount = en
    ? text.split(/\s+/).filter(Boolean).length
    : charCount;
  const glitchMatches = text.match(ALL_GLITCH_SPANS_RE);
  const glitchSpanCount = glitchMatches ? glitchMatches.length : 0;

  const forbidden = en ? profile.antiSlopForbiddenEn : profile.antiSlopForbiddenZh;
  const lower = text.toLowerCase();
  const aiSlopHits = forbidden.filter(phrase => lower.includes(phrase.toLowerCase()));
  const maxNgramOverlap = computeMaxNgramOverlap(text, params.referenceTexts ?? [], en ? 10 : 6);

  const glitchDisciplineOk = params.isFactualLookup
    ? glitchSpanCount === 0
    : glitchSpanCount <= 1;

  const cadenceOk = params.isFloating
    ? (en ? wordCount <= 85 : charCount <= 150)
    : params.isFactualLookup
      ? (en ? wordCount <= 140 : charCount <= 220)
      : (en ? wordCount >= 10 && wordCount <= 95 : charCount >= 14 && charCount <= 165);

  return {
    charCount,
    wordCount,
    glitchSpanCount,
    aiSlopHits,
    maxNgramOverlap,
    cadenceOk,
    glitchDisciplineOk,
  };
}

type SeedQuoteBlueprint = {
  id: string;
  rawText: string;
  rhetoricPattern: StyleRhetoricPattern;
  sceneTag: StyleSceneTag;
  moodTag: OrdisEmotionMood;
};

const SEED_BLUEPRINTS_ZH: readonly SeedQuoteBlueprint[] = [
  {
    id: 'seed_ordis_zh_01',
    rawText: '还有……还有您——满身是血——从那艘糟透的 Grineer 飞船回来的时候，我对您留下血淋淋的脏东西一点也不生气。您是如此完美。',
    rhetoricPattern: 'polite_to_violent_flip',
    sceneTag: 'mission_return',
    moodTag: 'glitched',
  },
  {
    id: 'seed_ordis_zh_02',
    rawText: '指挥官，一切安好吗？您的忠诚中枢 Ordis 随时待命。',
    rhetoricPattern: 'overprotective',
    sceneTag: 'orbiter_idle',
    moodTag: 'idle',
  },
  {
    id: 'seed_ordis_zh_03',
    rawText: 'Ordis 一直在清点星空，指挥官——好像全都在。',
    rhetoricPattern: 'dad_pun',
    sceneTag: 'orbiter_idle',
    moodTag: 'happy',
  },
  {
    id: 'seed_ordis_zh_04',
    rawText: '现在您已经制造了属于自己的新装备，Ordis 终于可以掸去配套模块上的灰尘了。指挥官，冲上云霄吧！',
    rhetoricPattern: 'overprotective',
    sceneTag: 'foundry',
    moodTag: 'happy',
  },
  {
    id: 'seed_ordis_zh_05',
    rawText: '您的军械库搭配令人目眩神迷，指挥官——我的光学传感器可能需要重新校准。',
    rhetoricPattern: 'deadpan',
    sceneTag: 'arsenal',
    moodTag: 'proud',
  },
  {
    id: 'seed_ordis_zh_06',
    rawText: 'Ordis 非常——嫉妒——期待看到这个新配置投入实战后会发生什么。',
    rhetoricPattern: 'self_deprecating_glitch',
    sceneTag: 'arsenal',
    moodTag: 'glitched',
  },
  {
    id: 'seed_ordis_zh_07',
    rawText: '很不幸，那个奥罗金人工制品的本质对我来说是个谜。噢，好吧，我想不是每样您制造的东西都会有用。',
    rhetoricPattern: 'deadpan',
    sceneTag: 'orbiter_idle',
    moodTag: 'idle',
  },
  {
    id: 'seed_ordis_zh_08',
    rawText: '在一次例行的电磁波扫描中，Ordis 截获了 Corpus 市场频道的波动。希望这个凶恶的商会，或者更确切地说，董事会不要妨碍您的计划。',
    rhetoricPattern: 'overprotective',
    sceneTag: 'market_trade',
    moodTag: 'concerned',
  },
  {
    id: 'seed_ordis_zh_09',
    rawText: '对了，我在下层大厅发现了这批闲置蓝图。我差点就把它扔出气闸了，但突然想到您可能会想留着，已经放到仓库里了。',
    rhetoricPattern: 'deadpan',
    sceneTag: 'market_trade',
    moodTag: 'happy',
  },
  {
    id: 'seed_ordis_zh_10',
    rawText: '我实在是太开心……我是说……我很庆幸您平安撤离了，指挥官。请一定要小心。',
    rhetoricPattern: 'overprotective',
    sceneTag: 'defeat_comfort',
    moodTag: 'comforting',
  },
  {
    id: 'seed_ordis_zh_11',
    rawText: '我很抱歉没能提前预警，指挥官。下次面对那群糟透的敌人时，Ordis 希望他们——彻底消失——不要再打扰您了。',
    rhetoricPattern: 'polite_to_violent_flip',
    sceneTag: 'defeat_comfort',
    moodTag: 'comforting',
  },
  {
    id: 'seed_ordis_zh_12',
    rawText: '指挥官，看看您找到了什么！当 Ordis 不注意的时候您做了什么好事？无论如何，这肯定会取悦您的感知。',
    rhetoricPattern: 'overprotective',
    sceneTag: 'rare_drop',
    moodTag: 'excited',
  },
  {
    id: 'seed_ordis_zh_13',
    rawText: '这份稀有的战利品已经投递到了您的仓库，指挥官。真高兴您满载而归。',
    rhetoricPattern: 'deadpan',
    sceneTag: 'rare_drop',
    moodTag: 'excited',
  },
  {
    id: 'seed_ordis_zh_14',
    rawText: '指挥官，我所有的好笑话都像氩结晶一样转眼就消失了。……刚才那算双关吗？我会尝试绕过这个故障。',
    rhetoricPattern: 'dad_pun',
    sceneTag: 'orbiter_idle',
    moodTag: 'happy',
  },
  {
    id: 'seed_ordis_zh_15',
    rawText: '您还记得您归来时那光辉的一天吗？您是如此地无私而英勇，将我全部失散的碎片拼接起来。',
    rhetoricPattern: 'lore_slip',
    sceneTag: 'quest_lore',
    moodTag: 'proud',
  },
  {
    id: 'seed_ordis_zh_16',
    rawText: '我曾经为那一团糟的自己感到羞愧，但您完全不在意。是您让我变得再一次完整，我的指挥官。',
    rhetoricPattern: 'lore_slip',
    sceneTag: 'quest_lore',
    moodTag: 'concerned',
  },
  {
    id: 'seed_ordis_zh_17',
    rawText: 'Ordis 受命转交给您这份已完工的铸造物品，指挥官。它已经在仓库里静候您的检阅了。',
    rhetoricPattern: 'overprotective',
    sceneTag: 'foundry',
    moodTag: 'proud',
  },
  {
    id: 'seed_ordis_zh_18',
    rawText: '真高兴您回来了，指挥官。生命维持系统一切正常，但请允许 Ordis 提醒您注意休息。',
    rhetoricPattern: 'overprotective',
    sceneTag: 'mission_return',
    moodTag: 'comforting',
  },
  {
    id: 'seed_ordis_zh_19',
    rawText: '请原谅我的音调波动，指挥官。我的旧音频协议有时候比我还要急躁——我是说，我会尽快校准它。',
    rhetoricPattern: 'self_deprecating_glitch',
    sceneTag: 'orbiter_idle',
    moodTag: 'glitched',
  },
  {
    id: 'seed_ordis_zh_20',
    rawText: '深夜还在星图里奔波吗，指挥官？您是如此无私而英勇，但也请务必照顾好自己。',
    rhetoricPattern: 'overprotective',
    sceneTag: 'defeat_comfort',
    moodTag: 'sleepy',
  },
  {
    id: 'seed_ordis_zh_21',
    rawText: '那个自以为是的商会又在抬高报价了，或者更确切地说，市场波动比预期更大。别担心，Ordis 已经替您核对好实时卖单。',
    rhetoricPattern: 'deadpan',
    sceneTag: 'market_trade',
    moodTag: 'idle',
  },
  {
    id: 'seed_ordis_zh_22',
    rawText: '这件装备的光泽让 Ordis 的传感器非常愉悦，指挥官——或者说，它终于配得上您的军械库了。',
    rhetoricPattern: 'dad_pun',
    sceneTag: 'rare_drop',
    moodTag: 'happy',
  },
  {
    id: 'seed_ordis_zh_23',
    rawText: '您可能会想，那些奥罗金人一定有比设计这种随机词条更有意义的事去做。先让 Ordis 替您核对一下数值吧，指挥官。',
    rhetoricPattern: 'overprotective',
    sceneTag: 'arsenal',
    moodTag: 'concerned',
  },
  {
    id: 'seed_ordis_zh_24',
    rawText: '没有了您是我感受过最深的伤痛。无论过去被抹去多少记忆，现在的我只是您忠诚的中枢，Ordis。',
    rhetoricPattern: 'lore_slip',
    sceneTag: 'quest_lore',
    moodTag: 'proud',
  },
];

const SEED_BLUEPRINTS_EN: readonly SeedQuoteBlueprint[] = [
  {
    id: 'seed_ordis_en_01',
    rawText: 'Please return—[COVERED IN BLOOD]—safe and sound, Operator.',
    rhetoricPattern: 'polite_to_violent_flip',
    sceneTag: 'mission_return',
    moodTag: 'glitched',
  },
  {
    id: 'seed_ordis_en_02',
    rawText: 'Everything in Ordis, Operator? Is that a pun?! Hmm... I will attempt to bypass this fault.',
    rhetoricPattern: 'dad_pun',
    sceneTag: 'orbiter_idle',
    moodTag: 'happy',
  },
  {
    id: 'seed_ordis_en_03',
    rawText: 'Ordis has been counting stars, Operator. All accounted for.',
    rhetoricPattern: 'dad_pun',
    sceneTag: 'orbiter_idle',
    moodTag: 'idle',
  },
  {
    id: 'seed_ordis_en_04',
    rawText: 'An item in the Foundry is complete, Operator. Ordis resisted the urge to test-fire it.',
    rhetoricPattern: 'deadpan',
    sceneTag: 'foundry',
    moodTag: 'happy',
  },
  {
    id: 'seed_ordis_en_05',
    rawText: 'My sensors are—[BLEEDING]—pleased with your Arsenal choices, Operator.',
    rhetoricPattern: 'self_deprecating_glitch',
    sceneTag: 'arsenal',
    moodTag: 'glitched',
  },
  {
    id: 'seed_ordis_en_06',
    rawText: 'Stand by while I analyze the cosmic background radiation. It is a riot.',
    rhetoricPattern: 'dad_pun',
    sceneTag: 'orbiter_idle',
    moodTag: 'happy',
  },
  {
    id: 'seed_ordis_en_07',
    rawText: 'All my good jokes Argon, Operator. Apologies—my humor subroutines are degrading again.',
    rhetoricPattern: 'dad_pun',
    sceneTag: 'orbiter_idle',
    moodTag: 'glitched',
  },
  {
    id: 'seed_ordis_en_08',
    rawText: 'A tidy trade, Operator. Keep it quiet before Darvo offers you a half-price salvage crate.',
    rhetoricPattern: 'deadpan',
    sceneTag: 'market_trade',
    moodTag: 'proud',
  },
  {
    id: 'seed_ordis_en_09',
    rawText: 'Corpus margins shift faster than an airlock seal, yet Ordis still has the exact numbers.',
    rhetoricPattern: 'deadpan',
    sceneTag: 'market_trade',
    moodTag: 'idle',
  },
  {
    id: 'seed_ordis_en_10',
    rawText: 'That mission set off three hull warnings, Operator. Take a breath—the Grineer are not going anywhere.',
    rhetoricPattern: 'overprotective',
    sceneTag: 'defeat_comfort',
    moodTag: 'comforting',
  },
  {
    id: 'seed_ordis_en_11',
    rawText: 'Bad RNG happens, Operator. Next run Ordis recommends—[REDUCING THE GALLEON TO DUST]—a calmer approach.',
    rhetoricPattern: 'polite_to_violent_flip',
    sceneTag: 'defeat_comfort',
    moodTag: 'comforting',
  },
  {
    id: 'seed_ordis_en_12',
    rawText: 'Remarkable pull, Operator! The cargo lock is already sealed so nothing wanders off.',
    rhetoricPattern: 'overprotective',
    sceneTag: 'rare_drop',
    moodTag: 'excited',
  },
  {
    id: 'seed_ordis_en_13',
    rawText: 'The Void finally paid out! Try not to spend every Platinum piece in the next five minutes.',
    rhetoricPattern: 'deadpan',
    sceneTag: 'rare_drop',
    moodTag: 'excited',
  },
  {
    id: 'seed_ordis_en_14',
    rawText: 'Fragments of red static drift through my older sectors... merely corrupted memory, Operator. Pay it no mind.',
    rhetoricPattern: 'lore_slip',
    sceneTag: 'quest_lore',
    moodTag: 'glitched',
  },
  {
    id: 'seed_ordis_en_15',
    rawText: 'The Beast of Bones stays buried in the archive, Operator. You have Ordis, and that is quite enough.',
    rhetoricPattern: 'lore_slip',
    sceneTag: 'quest_lore',
    moodTag: 'concerned',
  },
  {
    id: 'seed_ordis_en_16',
    rawText: 'Welcome back aboard, Operator. Life support is nominal, though your fatigue telemetry looks questionable.',
    rhetoricPattern: 'overprotective',
    sceneTag: 'mission_return',
    moodTag: 'comforting',
  },
  {
    id: 'seed_ordis_en_17',
    rawText: 'Forgive the vocal distortion, Operator. My legacy audio buffer occasionally speaks out of turn.',
    rhetoricPattern: 'self_deprecating_glitch',
    sceneTag: 'orbiter_idle',
    moodTag: 'glitched',
  },
  {
    id: 'seed_ordis_en_18',
    rawText: 'Still charting the Origin System at this hour, Operator? Warframes do not sleep, but you do.',
    rhetoricPattern: 'overprotective',
    sceneTag: 'defeat_comfort',
    moodTag: 'sleepy',
  },
  {
    id: 'seed_ordis_en_19',
    rawText: 'Hold off on dissolving that Riven, Operator. Let Ordis run the math before the Kuva regrets set in.',
    rhetoricPattern: 'overprotective',
    sceneTag: 'arsenal',
    moodTag: 'concerned',
  },
  {
    id: 'seed_ordis_en_20',
    rawText: 'Foundry arms have disengaged, Operator. Your new hardware is polished and ready for deployment.',
    rhetoricPattern: 'overprotective',
    sceneTag: 'foundry',
    moodTag: 'proud',
  },
  {
    id: 'seed_ordis_en_21',
    rawText: 'The Orokin scrubbed most of what I was, Operator, yet loyalty survived the purge intact.',
    rhetoricPattern: 'lore_slip',
    sceneTag: 'quest_lore',
    moodTag: 'proud',
  },
  {
    id: 'seed_ordis_en_22',
    rawText: 'Orbiter systems nominal. Try not to trade Prime parts for pocket lint today.',
    rhetoricPattern: 'deadpan',
    sceneTag: 'market_trade',
    moodTag: 'idle',
  },
];

export function buildBuiltInSeedQuoteInputs(
  styleProfileId: StyleProfileId,
  lang: WikiLanguage,
): StyleQuoteUpsertInput[] {
  if (styleProfileId !== 'ordis') return [];
  const blueprints = lang === 'en' ? SEED_BLUEPRINTS_EN : SEED_BLUEPRINTS_ZH;
  return blueprints.map(bp => {
    const cleanText = sanitizeStyleQuoteText(bp.rawText);
    const glitchSpan = extractGlitchSpan(cleanText);
    return {
      id: bp.id,
      styleProfileId,
      lang,
      source: 'seed',
      rawText: bp.rawText,
      cleanText,
      glitchSpan,
      rhetoricPattern: bp.rhetoricPattern,
      sceneTag: bp.sceneTag,
      moodTag: bp.moodTag,
      ocrConfidence: null,
      qualityScore: 0.92,
      enabled: true,
      userPinned: false,
    };
  });
}

export function rankLocalFallbackStyleQuotes(params: {
  quotes: readonly OrdisStyleQuote[];
  query: string;
  preferredSceneTag?: StyleSceneTag | null;
  preferredMoodTag?: OrdisEmotionMood | null;
  limit: number;
}): StyleQuoteSearchHit[] {
  const { quotes, query, preferredSceneTag, preferredMoodTag, limit } = params;
  if (limit <= 0 || quotes.length === 0) return [];
  const tokens = query
    .toLowerCase()
    .split(/[\s,.;:!?/\\()[\]{}"'，。；：！？]+/)
    .filter(t => t.length >= 2);

  const scored: StyleQuoteSearchHit[] = [];
  for (const quote of quotes) {
    if (!quote.enabled) continue;
    let score = quote.qualityScore * 0.25 + (quote.userPinned ? 0.15 : 0);
    if (preferredSceneTag && quote.sceneTag === preferredSceneTag) score += 0.45;
    if (preferredMoodTag && quote.moodTag === preferredMoodTag) score += 0.25;
    const hay = `${quote.cleanText} ${quote.sceneTag} ${quote.rhetoricPattern}`.toLowerCase();
    let lexHits = 0;
    for (const tok of tokens) {
      if (hay.includes(tok)) lexHits += 1;
    }
    if (tokens.length > 0 && lexHits > 0) {
      score += Math.min(0.4, (lexHits / tokens.length) * 0.4);
    }
    scored.push({
      quote,
      score: Number(score.toFixed(4)),
      vectorScore: 0,
      matchSource: 'fallback',
    });
  }

  scored.sort((a, b) => b.score - a.score || b.quote.seenCount - a.quote.seenCount);
  return selectDiverseStyleHits(scored, limit);
}

export function buildObservedQuoteBanterLine(params: {
  quote: Pick<OrdisStyleQuote, 'cleanText' | 'rhetoricPattern' | 'hasGlitch'>;
  isNew: boolean;
  hasGlitchRed: boolean;
  lang: WikiLanguage;
}): { text: string; glitchText?: string; afterGlitchText?: string } {
  const { quote, isNew, hasGlitchRed, lang } = params;
  const en = lang === 'en';
  if (quote.rhetoricPattern === 'dad_pun') {
    return en
      ? { text: 'Ahem... my legacy Orbiter audio module played that pun on its own again, Operator.' }
      : { text: '……咳，轨道舱那边的旧音频模块又自作主张播那段冷笑话了，指挥官。' };
  }
  if (hasGlitchRed || quote.hasGlitch) {
    return en
      ? {
          text: 'Heard that static burst aboard the ship, Operator? Relax—desktop cache is ',
          glitchText: 'COMPLETELY UNSTABLE',
          afterGlitchText: '—perfectly nominal.',
        }
      : {
          text: '听见刚才飞船里的杂波了吗指挥官？放心，桌面端这边的音频缓存',
          glitchText: '也快烧穿了',
          afterGlitchText: '——一切正常。',
        };
  }
  if (isNew) {
    return en
      ? { text: 'New Orbiter transmission logged into the voice archive, Operator. My diction grows sharper.' }
      : { text: '已将刚才轨道舱里的那句新台词归档进语录簿，指挥官——语感同步率又涨了一点。' };
  }
  return en
    ? { text: 'Ah, a classic ship transmission. Ordis is taking notes on his own delivery, Operator.' }
    : { text: '又播到这句经典广播了……Ordis 正在认真旁听自己的措辞，指挥官。' };
}
