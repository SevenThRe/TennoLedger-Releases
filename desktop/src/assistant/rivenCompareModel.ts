/**
 * Deterministic Riven Roll A-vs-B Comparator (`ARCH001` pure model).
 * Evaluates positive meta stat synergy, harmless-negative scaling bonus,
 * and harmful-negative penalties with zero LLM guesswork.
 */
import type {
  RivenComparisonResult,
  RivenRollEvaluation,
  RivenRollStatBreakdown,
  RivenRollStatInput,
} from '../assistantConfigModel.ts';

type CanonicalRivenStat =
  | 'crit_chance'
  | 'crit_damage'
  | 'multishot'
  | 'damage'
  | 'fire_rate'
  | 'status_chance'
  | 'status_duration'
  | 'toxin'
  | 'cold'
  | 'heat'
  | 'electricity'
  | 'slash'
  | 'impact'
  | 'puncture'
  | 'range'
  | 'attack_speed'
  | 'initial_combo'
  | 'combo_duration'
  | 'punch_through'
  | 'faction_grineer'
  | 'faction_corpus'
  | 'faction_infested'
  | 'zoom'
  | 'recoil'
  | 'ammo_max'
  | 'magazine'
  | 'reload'
  | 'projectile_speed'
  | 'finisher'
  | 'slide_crit'
  | 'heavy_efficiency'
  | 'unknown';

const STAT_ALIASES: readonly { key: CanonicalRivenStat; re: RegExp }[] = [
  {
    key: 'slide_crit',
    re: /slide\s*crit|crit(?:ical)?\s*chance\s*(?:for|on)\s*slide(?:\s*attack)?|critical_chance_on_slide_attack|滑行(?:攻击)?暴击(?:几率)?/i,
  },
  { key: 'crit_damage', re: /crit(?:ical)?\s*damage|\bcd\b|暴击伤害|爆伤/i },
  { key: 'crit_chance', re: /crit(?:ical)?\s*chance|\bcc\b|暴击几率|暴率|双暴/i },
  { key: 'multishot', re: /multi\s*shot|\bms\b|多重射击|多重/i },
  { key: 'fire_rate', re: /fire\s*rate|\bfr\b|射速/i },
  { key: 'attack_speed', re: /attack\s*speed|\bas\b|攻击速度|攻速/i },
  { key: 'status_duration', re: /status\s*duration|\bsd\b|触发时间|异常持续/i },
  { key: 'status_chance', re: /status\s*chance|\bsc\b|触发几率|触发/i },
  { key: 'toxin', re: /\btoxin\b|毒素|毒伤/i },
  { key: 'cold', re: /\bcold\b|冰冻|冰伤/i },
  { key: 'heat', re: /\bheat\b|火焰|火伤/i },
  { key: 'electricity', re: /\belectric(?:ity)?\b|电击|电伤/i },
  { key: 'slash', re: /\bslash\b|切割/i },
  { key: 'impact', re: /\bimpact\b|冲击/i },
  { key: 'puncture', re: /\bpuncture\b|穿刺/i },
  { key: 'range', re: /\brange\b|攻击范围|范围/i },
  { key: 'initial_combo', re: /initial\s*combo|初始连击/i },
  { key: 'combo_duration', re: /combo\s*duration|连击持续/i },
  { key: 'punch_through', re: /punch\s*through|穿透/i },
  { key: 'faction_grineer', re: /grineer|克隆尼|g系/i },
  { key: 'faction_corpus', re: /corpus|科普斯|c系/i },
  { key: 'faction_infested', re: /infested|感染者|i系/i },
  { key: 'zoom', re: /\bzoom\b|变焦/i },
  { key: 'recoil', re: /\brecoil\b|后坐力/i },
  { key: 'ammo_max', re: /ammo\s*max|最大弹药|弹药上限/i },
  { key: 'magazine', re: /magazine|弹匣/i },
  { key: 'reload', re: /reload|装填/i },
  { key: 'projectile_speed', re: /projectile|flight\s*speed|弹道速度|飞行速度/i },
  { key: 'finisher', re: /finisher|处决/i },
  { key: 'heavy_efficiency', re: /heavy\s*attack\s*efficiency|重击效率/i },
  { key: 'damage', re: /\b(?:base\s*)?damage\b|\bdmg\b|伤害|基伤|近战伤害/i },
];

const POSITIVE_WEIGHTS: Readonly<Record<CanonicalRivenStat, number>> = {
  crit_damage: 34,
  multishot: 34,
  crit_chance: 31,
  fire_rate: 25,
  attack_speed: 26,
  toxin: 24,
  cold: 22,
  heat: 22,
  electricity: 20,
  range: 25,
  damage: 21,
  status_chance: 18,
  slash: 16,
  faction_grineer: 19,
  punch_through: 14,
  initial_combo: 18,
  combo_duration: 12,
  heavy_efficiency: 12,
  magazine: 10,
  reload: 10,
  status_duration: 11,
  faction_corpus: 12,
  projectile_speed: 9,
  impact: 4,
  puncture: 4,
  faction_infested: 5,
  ammo_max: 3,
  finisher: 4,
  slide_crit: 5,
  zoom: -4,
  recoil: -2,
  unknown: 8,
};

const HARMLESS_NEGATIVE_BONUS: Readonly<Partial<Record<CanonicalRivenStat, number>>> = {
  zoom: 22,
  impact: 20,
  puncture: 18,
  faction_infested: 18,
  finisher: 19,
  slide_crit: 17,
  ammo_max: 15,
  recoil: 13,
  projectile_speed: 10,
};

const HARMFUL_NEGATIVE_PENALTY: Readonly<Partial<Record<CanonicalRivenStat, number>>> = {
  multishot: 40,
  damage: 36,
  crit_damage: 34,
  crit_chance: 32,
  fire_rate: 26,
  attack_speed: 26,
  status_duration: 28,
  status_chance: 20,
  range: 24,
  slash: 18,
  faction_grineer: 22,
  faction_corpus: 14,
  magazine: 14,
  reload: 14,
  toxin: 14,
  cold: 12,
  heat: 12,
  electricity: 12,
};

export function normalizeRivenStatKey(stat: string, weaponCategory?: string): CanonicalRivenStat {
  const clean = stat.trim();
  const isMelee = (weaponCategory ?? '').trim().toLowerCase() === 'melee';
  if (isMelee && /attack\s*speed|attack_speed|攻击速度|攻速/i.test(clean)) {
    return 'attack_speed';
  }
  for (const rule of STAT_ALIASES) {
    if (rule.re.test(clean)) return rule.key;
  }
  return 'unknown';
}

function gradeFromScore(score: number): RivenRollEvaluation['grade'] {
  if (score >= 92) return 'S+';
  if (score >= 80) return 'S';
  if (score >= 66) return 'A';
  if (score >= 50) return 'B';
  if (score >= 35) return 'C';
  return 'D';
}

export function evaluateRivenRoll(
  label: string,
  stats: readonly RivenRollStatInput[],
  weaponCategory?: string,
): RivenRollEvaluation {
  const isMelee = (weaponCategory ?? '').trim().toLowerCase() === 'melee';
  let positiveScore = 0;
  let negativeBonus = 0;
  let negativePenalty = 0;
  let harmlessNegative = false;
  let positiveCount = 0;
  const breakdown: RivenRollStatBreakdown[] = [];

  for (const item of stats) {
    const key = normalizeRivenStatKey(item.stat, weaponCategory);
    // Note: on Rivens, "+Recoil" is actually bad (negative effect) and "-Recoil" is good; handle value sign directly.
    const isNegativeValue = key === 'recoil' ? item.value > 0 : item.value < 0;

    if (!isNegativeValue) {
      positiveCount += 1;
      let weight = POSITIVE_WEIGHTS[key] ?? 8;
      if (isMelee && key === 'range') weight = 29;
      if (isMelee && key === 'attack_speed') weight = 28;
      if (isMelee && key === 'multishot') weight = 0;
      // Modest magnitude scaling so higher-disposition/higher-roll values earn slight edge
      const magBonus = Math.min(4, Math.abs(item.value) / 60);
      const impact = Math.round((weight + magBonus) * 10) / 10;
      positiveScore += impact;
      breakdown.push({
        stat: item.stat,
        value: item.value,
        impact,
        verdict: weight >= 24 ? 'meta' : weight >= 14 ? 'good' : 'neutral',
      });
    } else {
      const harmlessPts = HARMLESS_NEGATIVE_BONUS[key];
      const harmfulPts = HARMFUL_NEGATIVE_PENALTY[key];
      if (harmlessPts !== undefined) {
        harmlessNegative = true;
        negativeBonus += harmlessPts;
        breakdown.push({
          stat: item.stat,
          value: item.value,
          impact: harmlessPts,
          verdict: 'harmless_neg',
        });
      } else {
        const penalty = harmfulPts ?? 12;
        negativePenalty += penalty;
        breakdown.push({
          stat: item.stat,
          value: item.value,
          impact: -penalty,
          verdict: 'harmful_neg',
        });
      }
    }
  }

  // 2 positives + harmless negative has the strongest stat multiplier scaling in Warframe; 3+1 also strong.
  const structureBonus =
    harmlessNegative && positiveCount === 2 ? 4 : harmlessNegative && positiveCount === 3 ? 6 : 0;

  const rawScore = positiveScore + negativeBonus + structureBonus - negativePenalty;
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));

  return {
    label,
    stats: stats.map(s => ({ ...s })),
    score,
    grade: gradeFromScore(score),
    positiveScore: Math.round(positiveScore * 10) / 10,
    negativeBonus: Math.round((negativeBonus + structureBonus) * 10) / 10,
    negativePenalty: Math.round(negativePenalty * 10) / 10,
    harmlessNegative,
    breakdown,
  };
}

export function compareRivenRolls(params: {
  weapon: string;
  weaponCategory?: string;
  disposition?: number;
  rollALabel?: string;
  rollBLabel?: string;
  rollAStats: readonly RivenRollStatInput[];
  rollBStats: readonly RivenRollStatInput[];
}): RivenComparisonResult {
  const rollA = evaluateRivenRoll(
    params.rollALabel?.trim() || 'Roll A',
    params.rollAStats,
    params.weaponCategory,
  );
  const rollB = evaluateRivenRoll(
    params.rollBLabel?.trim() || 'Roll B',
    params.rollBStats,
    params.weaponCategory,
  );

  const diff = rollA.score - rollB.score;
  const winner: 'A' | 'B' | 'tie' = Math.abs(diff) <= 2 ? 'tie' : diff > 0 ? 'A' : 'B';
  const margin = Math.abs(diff);

  const winnerEval = winner === 'B' ? rollB : rollA;
  const summaryZh =
    winner === 'tie'
      ? `${params.weapon} 两洗评分接近（${rollA.label} ${rollA.score}分[${rollA.grade}] vs ${rollB.label} ${rollB.score}分[${rollB.grade}]），可按手感与配卡缺口择优。`
      : `推荐保留「${winnerEval.label}」（${winnerEval.score}分 · ${winnerEval.grade} 级，领先 ${margin} 分）${winnerEval.harmlessNegative ? '，含无伤负面放大正面词条倍率' : ''}。`;
  const summaryEn =
    winner === 'tie'
      ? `${params.weapon} rolls are neck-and-neck (${rollA.label} ${rollA.score} [${rollA.grade}] vs ${rollB.label} ${rollB.score} [${rollB.grade}]); pick by build slot fit.`
      : `Keep "${winnerEval.label}" (${winnerEval.score}/100 · Grade ${winnerEval.grade}, +${margin} pts)${winnerEval.harmlessNegative ? ' with harmless negative scaling bonus' : ''}.`;

  return {
    weapon: params.weapon.trim() || 'Riven',
    ...(typeof params.disposition === 'number' && Number.isFinite(params.disposition)
      ? { disposition: params.disposition }
      : {}),
    rollA,
    rollB,
    winner,
    margin,
    summaryZh,
    summaryEn,
  };
}
