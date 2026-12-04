/**
 * Pure stateful emotional & affinity engine for Cephalon Ordis (`ARCH001` pure).
 * Tracks mood, valence, energy, bond affinity, daily interaction streaks,
 * time-based decay, and glitch intensity across sessions.
 * Zero React/Tauri/DOM/localStorage dependencies.
 */
import type { OrdisGlitchIntensity } from './assistant/promptModel.ts';
import type { OrdisMood } from './ordisModel.ts';
import type { WikiLanguage } from './wiki.ts';

export type { OrdisGlitchIntensity };

export const ORDIS_EMOTION_MOODS = [
  'idle',
  'happy',
  'excited',
  'concerned',
  'proud',
  'glitched',
  'comforting',
  'sleepy',
] as const;

export type OrdisEmotionMood = (typeof ORDIS_EMOTION_MOODS)[number];

export type OrdisEmotionState = {
  mood: OrdisEmotionMood;
  valence: number; // -1..1
  energy: number; // 0..1
  affinity: number; // 0..1000
  totalTurns: number;
  streakDays: number;
  lastInteractionDay: string | null;
  lastInteractionMs: number;
  glitchIntensity: OrdisGlitchIntensity;
  updatedAtMs: number;
};

export type OrdisEmotionEvent =
  | { type: 'chat_turn'; sentimentHint?: 'positive' | 'negative' | 'neutral' }
  | { type: 'positive_feedback' }
  | { type: 'negative_feedback' }
  | { type: 'rare_drop'; platinumValue?: number }
  | { type: 'arbitration_win'; vitusCount?: number }
  | { type: 'trade_profit'; platinum?: number }
  | { type: 'late_night'; localHour?: number }
  | { type: 'returning_after_gap'; gapHours?: number }
  | { type: 'physical_poke'; comboCount?: number }
  | { type: 'physical_fling'; bounceCount?: number }
  | { type: 'player_defeat'; kind?: 'killed' | 'downed' | 'mission_failed'; recentCount?: number }
  | { type: 'reset' };

export type AffinityTierInfo = {
  tier: 1 | 2 | 3 | 4 | 5;
  labelZh: string;
  labelEn: string;
  minAffinity: number;
  nextAffinity: number | null;
};

const AFFINITY_TIERS: readonly AffinityTierInfo[] = [
  { tier: 1, labelZh: '初醒中枢 · 陌生', labelEn: 'Awakening · Formal', minAffinity: 0, nextAffinity: 100 },
  { tier: 2, labelZh: '轨道助手 · 熟悉', labelEn: 'Orbiter Aid · Familiar', minAffinity: 100, nextAffinity: 300 },
  { tier: 3, labelZh: '信赖副官 · 默契', labelEn: 'Trusted Aide · Bonded', minAffinity: 300, nextAffinity: 550 },
  { tier: 4, labelZh: '心腹中枢 · 挚友', labelEn: 'Confidant · Devoted', minAffinity: 550, nextAffinity: 800 },
  { tier: 5, labelZh: '虚空共鸣 · 肝胆相照', labelEn: 'Void-Linked · Inseparable', minAffinity: 800, nextAffinity: null },
];

export function clampValence(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-1, Math.min(1, Number(v.toFixed(3))));
}

export function clampEnergy(e: number): number {
  if (!Number.isFinite(e)) return 0.55;
  return Math.max(0, Math.min(1, Number(e.toFixed(3))));
}

export function clampAffinity(a: number): number {
  if (!Number.isFinite(a)) return 0;
  return Math.max(0, Math.min(1000, Math.round(a)));
}

export function normalizeGlitchIntensity(raw: unknown): OrdisGlitchIntensity {
  return raw === 'subtle' || raw === 'off' ? raw : 'classic';
}

export function normalizeEmotionMood(raw: unknown): OrdisEmotionMood {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return (ORDIS_EMOTION_MOODS as readonly string[]).includes(s)
    ? (s as OrdisEmotionMood)
    : 'idle';
}

export function localDayKey(nowMs: number): string {
  const d = new Date(nowMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function dayDiffLocal(prevDay: string | null, nextDay: string): number | null {
  if (!prevDay || !/^\d{4}-\d{2}-\d{2}$/.test(prevDay) || !/^\d{4}-\d{2}-\d{2}$/.test(nextDay)) {
    return null;
  }
  const [py, pm, pd] = prevDay.split('-').map(Number);
  const [ny, nm, nd] = nextDay.split('-').map(Number);
  const t1 = Date.UTC(py, pm - 1, pd);
  const t2 = Date.UTC(ny, nm - 1, nd);
  return Math.round((t2 - t1) / 86_400_000);
}

export function defaultOrdisEmotionState(nowMs = Date.now()): OrdisEmotionState {
  return {
    mood: 'idle',
    valence: 0.2,
    energy: 0.55,
    affinity: 50,
    totalTurns: 0,
    streakDays: 0,
    lastInteractionDay: null,
    lastInteractionMs: nowMs,
    glitchIntensity: 'classic',
    updatedAtMs: nowMs,
  };
}

export function resolveAffinityTier(affinity: number): AffinityTierInfo {
  const clamped = clampAffinity(affinity);
  for (let i = AFFINITY_TIERS.length - 1; i >= 0; i -= 1) {
    if (clamped >= AFFINITY_TIERS[i].minAffinity) {
      return AFFINITY_TIERS[i];
    }
  }
  return AFFINITY_TIERS[0];
}

export function decayEmotionState(
  state: OrdisEmotionState,
  nowMs = Date.now(),
): OrdisEmotionState {
  const elapsedHours = Math.max(0, (nowMs - state.updatedAtMs) / 3_600_000);
  if (elapsedHours < 0.25) return state;

  // Exponential decay toward warm baseline (valence -> 0.15, energy -> 0.5)
  const decayFactor = Math.exp(-elapsedHours / 18);
  const valence = clampValence(0.15 + (state.valence - 0.15) * decayFactor);
  const energy = clampEnergy(0.5 + (state.energy - 0.5) * decayFactor);

  let mood = state.mood;
  if (elapsedHours >= 24) {
    mood = 'concerned';
  } else if (elapsedHours >= 6) {
    mood = 'sleepy';
  } else if (elapsedHours >= 2 && (mood === 'excited' || mood === 'glitched')) {
    mood = 'idle';
  }

  return {
    ...state,
    mood,
    valence,
    energy,
  };
}

export function applyEmotionEvent(
  current: OrdisEmotionState,
  event: OrdisEmotionEvent,
  nowMs = Date.now(),
): OrdisEmotionState {
  if (event.type === 'reset') {
    const fresh = defaultOrdisEmotionState(nowMs);
    return {
      ...fresh,
      glitchIntensity: current.glitchIntensity,
    };
  }

  const base = decayEmotionState(current, nowMs);
  const today = localDayKey(nowMs);
  const dayGap = dayDiffLocal(base.lastInteractionDay, today);
  let streakDays = base.streakDays;
  if (base.lastInteractionDay === null) {
    streakDays = 1;
  } else if (dayGap === 1) {
    streakDays = base.streakDays + 1;
  } else if (dayGap !== null && dayGap > 1) {
    streakDays = 1;
  } else if (streakDays === 0) {
    streakDays = 1;
  }

  switch (event.type) {
    case 'chat_turn': {
      const bonus =
        event.sentimentHint === 'positive' ? 0.12 : event.sentimentHint === 'negative' ? -0.1 : 0.04;
      const valence = clampValence(base.valence + bonus);
      const energy = clampEnergy(base.energy + 0.06);
      const affinityGain = dayGap !== null && dayGap >= 1 ? 6 : 2;
      const affinity = clampAffinity(base.affinity + affinityGain);
      const mood: OrdisEmotionMood =
        event.sentimentHint === 'negative'
          ? 'comforting'
          : valence >= 0.45
            ? 'happy'
            : base.mood === 'sleepy'
              ? 'idle'
              : base.mood;
      return {
        ...base,
        mood,
        valence,
        energy,
        affinity,
        totalTurns: base.totalTurns + 1,
        streakDays,
        lastInteractionDay: today,
        lastInteractionMs: nowMs,
        updatedAtMs: nowMs,
      };
    }

    case 'positive_feedback':
      return {
        ...base,
        mood: 'happy',
        valence: clampValence(base.valence + 0.18),
        energy: clampEnergy(base.energy + 0.1),
        affinity: clampAffinity(base.affinity + 8),
        streakDays,
        lastInteractionDay: today,
        lastInteractionMs: nowMs,
        updatedAtMs: nowMs,
      };

    case 'negative_feedback':
      return {
        ...base,
        mood: 'concerned',
        valence: clampValence(base.valence - 0.15),
        energy: clampEnergy(base.energy - 0.05),
        affinity: clampAffinity(base.affinity + 1), // Ordis learns without punishing
        streakDays,
        lastInteractionDay: today,
        lastInteractionMs: nowMs,
        updatedAtMs: nowMs,
      };

    case 'rare_drop':
      return {
        ...base,
        mood: 'excited',
        valence: clampValence(base.valence + 0.25),
        energy: clampEnergy(base.energy + 0.22),
        affinity: clampAffinity(base.affinity + 5),
        streakDays,
        lastInteractionDay: today,
        lastInteractionMs: nowMs,
        updatedAtMs: nowMs,
      };

    case 'arbitration_win':
      return {
        ...base,
        mood: 'proud',
        valence: clampValence(base.valence + 0.2),
        energy: clampEnergy(base.energy + 0.14),
        affinity: clampAffinity(base.affinity + 6),
        streakDays,
        lastInteractionDay: today,
        lastInteractionMs: nowMs,
        updatedAtMs: nowMs,
      };

    case 'trade_profit':
      return {
        ...base,
        mood: (event.platinum ?? 0) >= 80 ? 'excited' : 'proud',
        valence: clampValence(base.valence + 0.16),
        energy: clampEnergy(base.energy + 0.1),
        affinity: clampAffinity(base.affinity + 4),
        streakDays,
        lastInteractionDay: today,
        lastInteractionMs: nowMs,
        updatedAtMs: nowMs,
      };

    case 'late_night':
      return {
        ...base,
        mood: 'comforting',
        valence: clampValence(Math.max(-0.2, base.valence)),
        energy: clampEnergy(Math.min(base.energy, 0.48)),
        affinity: clampAffinity(base.affinity + 2),
        updatedAtMs: nowMs,
      };

    case 'returning_after_gap':
      return {
        ...base,
        mood: (event.gapHours ?? 0) >= 48 ? 'excited' : 'happy',
        valence: clampValence(base.valence + 0.14),
        energy: clampEnergy(base.energy + 0.16),
        affinity: clampAffinity(base.affinity + 5),
        streakDays,
        lastInteractionDay: today,
        lastInteractionMs: nowMs,
        updatedAtMs: nowMs,
      };

    case 'physical_poke': {
      const combo = Math.max(1, Math.round(event.comboCount ?? 1));
      const isHeavyCombo = combo >= 4;
      const isRapidSpam =
        combo >= 5 && base.lastInteractionDay !== null && nowMs - base.lastInteractionMs <= 10_000;
      const mood: OrdisEmotionMood = isHeavyCombo
        ? 'glitched'
        : combo >= 3
          ? 'excited'
          : 'happy';
      const valenceDelta = isRapidSpam
        ? -0.08
        : isHeavyCombo
          ? base.affinity >= 300
            ? 0.02
            : -0.04
          : 0.06;
      const energyDelta = isHeavyCombo ? 0.14 : 0.08;
      const affinityGain = isRapidSpam ? -1 : isHeavyCombo ? 1 : 2;
      return {
        ...base,
        mood,
        valence: clampValence(base.valence + valenceDelta),
        energy: clampEnergy(base.energy + energyDelta),
        affinity: clampAffinity(base.affinity + affinityGain),
        streakDays,
        lastInteractionDay: today,
        lastInteractionMs: nowMs,
        updatedAtMs: nowMs,
      };
    }

    case 'physical_fling': {
      const bounces = Math.max(1, Math.round(event.bounceCount ?? 1));
      const isDizzy = bounces >= 3;
      const isRapidSpam =
        base.lastInteractionDay !== null &&
        nowMs - base.lastInteractionMs <= 15_000 &&
        (isDizzy || base.mood === 'glitched' || base.mood === 'excited');
      const affinityDelta = isRapidSpam ? -1 : isDizzy ? 0 : 2;
      const valenceDelta = isRapidSpam ? -0.1 : isDizzy ? -0.05 : 0.05;
      return {
        ...base,
        mood: isDizzy || isRapidSpam ? 'glitched' : 'excited',
        valence: clampValence(base.valence + valenceDelta),
        energy: clampEnergy(base.energy + (isDizzy ? 0.2 : 0.15)),
        affinity: clampAffinity(base.affinity + affinityDelta),
        streakDays,
        lastInteractionDay: today,
        lastInteractionMs: nowMs,
        updatedAtMs: nowMs,
      };
    }

    case 'player_defeat': {
      const recent = Math.max(1, Math.round(event.recentCount ?? 1));
      const needsComfort = recent >= 2 || event.kind === 'mission_failed';
      return {
        ...base,
        mood: needsComfort ? 'comforting' : 'concerned',
        valence: clampValence(base.valence - (needsComfort ? 0.14 : 0.08)),
        energy: clampEnergy(base.energy - 0.04),
        affinity: clampAffinity(base.affinity + 2),
        streakDays,
        lastInteractionDay: today,
        lastInteractionMs: nowMs,
        updatedAtMs: nowMs,
      };
    }
  }
}

const NEGATED_POSITIVE_RE =
  /\b(?:not\s+(?:good|great|helpful|useful|working|right|correct|accurate)|doesn['’]?t\s+work|didn['’]?t\s+work|can['’]?t\s+use)\b|不好用|不太好|不太行|不准|不对|不准确|不满意|没啥用|没用/gi;

const POSITIVE_SENTIMENT_PATTERNS: readonly RegExp[] = [
  /\b(?:thanks?|thank\s+you|thx|ty|tysm|cheers|appreciate(?:\s+it)?)\b/gi,
  /\b(?:awesome|amazing|brilliant|excellent|perfect|wonderful|fantastic|superb|love\s+(?:it|this|you)|good\s+job|well\s+done|very\s+helpful|so\s+helpful|helpful|nice\s+work|nailed\s+it|spot\s+on|god\s+roll|woohoo|yay)\b/gi,
  /(?:谢谢|多谢|感谢|谢啦|辛苦了|太棒|真棒|厉害|牛逼|牛啊|好强|太强|给力|完美|真香|好评|赞一个|点个赞|好用|太好用|干得好|帮大忙|太帅|爱了|绝了|欧皇|出货了|起飞|太爽|开心|漂亮)/g,
];

const NEGATIVE_SENTIMENT_PATTERNS: readonly RegExp[] = [
  /\b(?:useless|stupid|dumb|idiot|broken|terrible|awful|horrible|garbage|trash|sucks?|annoying|frustrating|frustrated|angry|furious|upset|disappointed|pathetic|wtf|bullshit|nonsense|hallucinat(?:ing|ed|ion)|completely\s+wrong|totally\s+wrong|still\s+broken|not\s+working)\b/gi,
  /(?:垃圾|废物|智障|蠢死了|笨死了|胡说|胡扯|答非所问|太烂|好烂|气死|烦死|崩溃|翻车|吐血|无语|难受|失望|坑爹|好坑|真菜|非酋|又没出|黑脸|炸了|讨厌|算错了|写错了|搞错了|全错了|错得离谱|瞎编|编造)/g,
];

export function inferUserTurnSentiment(userText: string): 'positive' | 'negative' | 'neutral' {
  const trimmed = userText.trim();
  if (!trimmed) return 'neutral';

  let negScore = 0;
  let posScore = 0;

  const negatedMatches = trimmed.match(NEGATED_POSITIVE_RE);
  if (negatedMatches) {
    negScore += negatedMatches.length * 2;
  }

  const scrubbed = trimmed.replace(NEGATED_POSITIVE_RE, ' ');

  for (const re of NEGATIVE_SENTIMENT_PATTERNS) {
    const hits = scrubbed.match(re);
    if (hits) negScore += hits.length * 2;
  }
  for (const re of POSITIVE_SENTIMENT_PATTERNS) {
    const hits = scrubbed.match(re);
    if (hits) posScore += hits.length * 2;
  }

  if (negScore === 0 && posScore === 0) return 'neutral';
  if (negScore > posScore) return 'negative';
  if (posScore > negScore) return 'positive';
  return 'neutral';
}

export function detectReturningGapHours(
  state: OrdisEmotionState,
  nowMs = Date.now(),
): number | null {
  if (!state || state.totalTurns <= 0) return null;
  if (!Number.isFinite(state.lastInteractionMs) || state.lastInteractionMs <= 0) return null;
  const elapsedHours = (nowMs - state.lastInteractionMs) / 3_600_000;
  if (!Number.isFinite(elapsedHours) || elapsedHours < 6) return null;
  return Number(elapsedHours.toFixed(1));
}

const MOOD_LABEL_ZH: Record<OrdisEmotionMood, string> = {
  idle: '待命清醒',
  happy: '愉悦雀跃',
  excited: '亢奋激动',
  concerned: '关切担忧',
  proud: '自豪欣慰',
  glitched: '人格闪烁',
  comforting: '温和安抚',
  sleepy: '深夜低功耗守护',
};

export function mapEmotionMoodToAvatarMood(mood: OrdisEmotionMood): OrdisMood {
  switch (mood) {
    case 'excited':
    case 'happy':
      return 'happy';
    case 'proud':
      return 'smug';
    case 'concerned':
    case 'comforting':
      return 'comfort';
    case 'glitched':
      return 'glitch';
    case 'sleepy':
      return 'doze' as unknown as OrdisMood;
    case 'idle':
    default:
      return 'idle';
  }
}

function describeValenceSummary(valence: number, en: boolean): string {
  if (valence >= 0.45) return en ? 'warm' : '温暖愉悦';
  if (valence >= 0.1) return en ? 'steady' : '平稳友善';
  if (valence >= -0.2) return en ? 'neutral' : '克制中立';
  return en ? 'strained' : '受挫紧绷';
}

function describeEnergySummary(energy: number, en: boolean): string {
  if (energy >= 0.7) return en ? 'lively' : '充沛';
  if (energy >= 0.35) return en ? 'balanced' : '均衡';
  return en ? 'low-power' : '低功耗';
}

export function formatEmotionBlockForPrompt(
  state: OrdisEmotionState,
  lang: WikiLanguage,
  nowMs = Date.now(),
): string {
  const decayed = decayEmotionState(state, nowMs);
  const tier = resolveAffinityTier(decayed.affinity);
  const hoursIdle = Math.max(0, (nowMs - decayed.lastInteractionMs) / 3_600_000);
  const en = lang === 'en';
  const valenceStr = `${decayed.valence >= 0 ? '+' : ''}${decayed.valence.toFixed(2)}`;
  const energyStr = decayed.energy.toFixed(2);
  if (en) {
    const gapNote =
      hoursIdle >= 24 ? `; returning after ${Math.round(hoursIdle)}h apart` : '';
    return `Current mood=${decayed.mood}, valence=${valenceStr} (${describeValenceSummary(decayed.valence, true)}), energy=${energyStr} (${describeEnergySummary(decayed.energy, true)}), affinity=${decayed.affinity}/1000 (Tier ${tier.tier}: ${tier.labelEn}), streak=${decayed.streakDays}d, turns=${decayed.totalTurns}${gapNote}. Let tone reflect bond warmth without inventing stats.`;
  }
  const gapNote = hoursIdle >= 24 ? `；距上次交流已过 ${Math.round(hoursIdle)} 小时` : '';
  return `当前心境=${MOOD_LABEL_ZH[decayed.mood]}（${decayed.mood}），效价=${valenceStr}（${describeValenceSummary(decayed.valence, false)}），活力=${energyStr}（${describeEnergySummary(decayed.energy, false)}），羁绊=${decayed.affinity}/1000（Lv.${tier.tier} ${tier.labelZh}），连续陪伴 ${decayed.streakDays} 天，累计对话 ${decayed.totalTurns} 轮${gapNote}。请让语气自然流露相应温度。`;
}
