/**
 * Pure Warframe combat math engine for critical hit tiers, status proc distributions,
 * Condition Overload & Faction Bane scaling, post-Jade Shadows enemy armor DR, and Tenno EHP.
 */

export type CritTierLabel = 'normal' | 'yellow' | 'orange' | 'red' | 'red_plus';

export type CritTierProfile = {
  critChancePct: number;
  critMultiplier: number;
  guaranteedTier: number;
  nextTierChance: number;
  nextTierChancePct: number;
  expectedMultiplier: number;
  dominantTierLabel: CritTierLabel;
  tierMultipliers: {
    yellow: number;
    orange: number;
    red: number;
    redPlus: number;
  };
  tierMultiplier: (tier: number) => number;
};

export type StatusProcIpsWeights = {
  impact?: number;
  puncture?: number;
  slash?: number;
};

export type ElementalBonusEntry = {
  element: string;
  pct: number;
};

export type StatusProcDistribution = {
  procSharePct: Record<string, number>;
  expectedProcsPerShot: number;
  expectedProcsPerSecond: number;
  procsPerSecondByType: Record<string, number>;
  slashBleedProcsPerSecond: number;
  heatProcsPerSecond: number;
  viralProcsPerSecond: number;
  corrosiveProcsPerSecond: number;
};

export type ConditionOverloadDamageResult = {
  uniqueStatusCount: number;
  coBonusPct: number;
  totalAdditiveDamagePct: number;
  baseDamageMult: number;
  factionDirectMult: number;
  factionDoTMult: number;
  directHitMultiplier: number;
  dotTickMultiplier: number;
};

export type EnemyArmorMitigationResult = {
  cappedBaseArmor: number;
  effectiveArmor: number;
  damageReductionPct: number;
  effectiveDamageMultiplier: number;
  unstrippedDamageReductionPct: number;
  armorStripGainMult: number;
};

export type WarframeEhpResult = {
  healthDrPct: number;
  effectiveHealth: number;
  effectiveShields: number;
  totalEhp: number;
};

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function tierIndexToLabel(tier: number): CritTierLabel {
  if (tier <= 0) return 'normal';
  if (tier === 1) return 'yellow';
  if (tier === 2) return 'orange';
  if (tier === 3) return 'red';
  return 'red_plus';
}

export function computeCritTierProfile(
  critChancePct: number,
  critMultiplier: number,
): CritTierProfile {
  const safeCcPct = Number.isFinite(critChancePct) ? Math.max(0, critChancePct) : 0;
  const safeCd = Number.isFinite(critMultiplier) ? Math.max(1, critMultiplier) : 1;
  const cc = safeCcPct / 100;
  const guaranteedTier = Math.floor(cc + 1e-9);
  const nextTierChance = round4(Math.min(1, Math.max(0, cc - guaranteedTier)));
  const nextTierChancePct = Math.round(nextTierChance * 1000) / 10;
  const expectedMultiplier = round4(1 + cc * (safeCd - 1));
  const dominantTier = nextTierChance >= 0.5 ? guaranteedTier + 1 : guaranteedTier;

  const tierMultiplier = (tier: number): number => {
    const cleanTier = Number.isFinite(tier) ? Math.max(0, Math.floor(tier)) : 0;
    return round4(1 + cleanTier * (safeCd - 1));
  };

  return {
    critChancePct: round2(safeCcPct),
    critMultiplier: round2(safeCd),
    guaranteedTier,
    nextTierChance,
    nextTierChancePct,
    expectedMultiplier,
    dominantTierLabel: tierIndexToLabel(dominantTier),
    tierMultipliers: {
      yellow: tierMultiplier(1),
      orange: tierMultiplier(2),
      red: tierMultiplier(3),
      redPlus: tierMultiplier(4),
    },
    tierMultiplier,
  };
}

const CANONICAL_ELEMENT_NAMES: Readonly<Record<string, string>> = {
  impact: 'Impact',
  puncture: 'Puncture',
  slash: 'Slash',
  heat: 'Heat',
  cold: 'Cold',
  electricity: 'Electricity',
  electric: 'Electricity',
  toxin: 'Toxin',
  viral: 'Viral',
  corrosive: 'Corrosive',
  radiation: 'Radiation',
  magnetic: 'Magnetic',
  blast: 'Blast',
  gas: 'Gas',
  void: 'Void',
  tau: 'Tau',
  bind: 'Bind',
  marrow: 'Marrow',
  rend: 'Rend',
};

function normalizeDamageTypeName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const key = trimmed.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(CANONICAL_ELEMENT_NAMES, key)) {
    return CANONICAL_ELEMENT_NAMES[key];
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export function computeStatusProcDistribution(params: {
  ipsWeights?: StatusProcIpsWeights;
  elementalBonuses: readonly ElementalBonusEntry[];
  statusChancePct: number;
  multishotMult: number;
  fireRate: number;
}): StatusProcDistribution {
  const safeSc = Number.isFinite(params.statusChancePct) ? Math.max(0, params.statusChancePct) : 0;
  const safeMs = Number.isFinite(params.multishotMult) ? Math.max(0, params.multishotMult) : 0;
  const safeFr = Number.isFinite(params.fireRate) ? Math.max(0, params.fireRate) : 0;

  const weights = new Map<string, number>();
  const addWeight = (name: string, amount: number) => {
    if (!name || !Number.isFinite(amount) || amount <= 0) return;
    weights.set(name, (weights.get(name) ?? 0) + amount);
  };

  if (params.ipsWeights) {
    const imp = Math.max(0, params.ipsWeights.impact ?? 0);
    const punc = Math.max(0, params.ipsWeights.puncture ?? 0);
    const sl = Math.max(0, params.ipsWeights.slash ?? 0);
    const ipsSum = imp + punc + sl;
    if (ipsSum > 0) {
      addWeight('Impact', (imp / ipsSum) * 100);
      addWeight('Puncture', (punc / ipsSum) * 100);
      addWeight('Slash', (sl / ipsSum) * 100);
    }
  }

  for (const entry of params.elementalBonuses) {
    const label = normalizeDamageTypeName(entry.element);
    addWeight(label, entry.pct);
  }

  let totalWeight = 0;
  for (const val of weights.values()) {
    totalWeight += val;
  }

  const expectedProcsPerShot = round4(safeMs * (safeSc / 100));
  const expectedProcsPerSecond = round4(expectedProcsPerShot * safeFr);

  const procSharePct: Record<string, number> = {};
  const procsPerSecondByType: Record<string, number> = {};

  if (totalWeight > 0) {
    for (const [dtype, w] of weights.entries()) {
      const share = w / totalWeight;
      procSharePct[dtype] = round2(share * 100);
      procsPerSecondByType[dtype] = round4(expectedProcsPerSecond * share);
    }
  }

  return {
    procSharePct,
    expectedProcsPerShot,
    expectedProcsPerSecond,
    procsPerSecondByType,
    slashBleedProcsPerSecond: procsPerSecondByType.Slash ?? 0,
    heatProcsPerSecond: procsPerSecondByType.Heat ?? 0,
    viralProcsPerSecond: procsPerSecondByType.Viral ?? 0,
    corrosiveProcsPerSecond: procsPerSecondByType.Corrosive ?? 0,
  };
}

export function computeConditionOverloadDamageMult(params: {
  additiveBaseDamagePct: number;
  coPerStatusPct: number;
  uniqueStatusCount: number;
  factionBonusPct?: number;
}): ConditionOverloadDamageResult {
  const basePct = Number.isFinite(params.additiveBaseDamagePct) ? params.additiveBaseDamagePct : 0;
  const coPer = Number.isFinite(params.coPerStatusPct) ? Math.max(0, params.coPerStatusPct) : 0;
  const uniqueStatusCount = Number.isFinite(params.uniqueStatusCount)
    ? Math.max(0, Math.min(13, Math.floor(params.uniqueStatusCount)))
    : 0;
  const factionPct =
    typeof params.factionBonusPct === 'number' && Number.isFinite(params.factionBonusPct)
      ? Math.max(0, params.factionBonusPct)
      : 0;

  const coBonusPct = round2(coPer * uniqueStatusCount);
  const totalAdditiveDamagePct = round2(basePct + coBonusPct);
  const baseDamageMult = round4(Math.max(0, 1 + totalAdditiveDamagePct / 100));
  const factionDirectMult = round4(1 + factionPct / 100);
  const factionDoTMult = round4(factionDirectMult * factionDirectMult);
  const directHitMultiplier = round4(baseDamageMult * factionDirectMult);
  const dotTickMultiplier = round4(baseDamageMult * factionDoTMult);

  return {
    uniqueStatusCount,
    coBonusPct,
    totalAdditiveDamagePct,
    baseDamageMult,
    factionDirectMult,
    factionDoTMult,
    directHitMultiplier,
    dotTickMultiplier,
  };
}

export const POST_JADE_ENEMY_ARMOR_CAP = 2700;
export const POST_JADE_MAX_ENEMY_ARMOR_DR = 0.9;

export function computeEnemyArmorMitigation(params: {
  baseArmor: number;
  corrosiveStacks?: number;
  heatActive?: boolean;
  corrosiveProjectionCount?: number;
}): EnemyArmorMitigationResult {
  const rawBase = Number.isFinite(params.baseArmor) ? Math.max(0, params.baseArmor) : 0;
  const cappedBaseArmor = Math.min(POST_JADE_ENEMY_ARMOR_CAP, rawBase);

  const stacks =
    typeof params.corrosiveStacks === 'number' && Number.isFinite(params.corrosiveStacks)
      ? Math.max(0, Math.min(14, Math.floor(params.corrosiveStacks)))
      : 0;
  const corrosiveStripFrac =
    stacks <= 0 ? 0 : stacks >= 14 ? 1 : Math.min(1, (26 + (stacks - 1) * 6) / 100);

  const cpCount =
    typeof params.corrosiveProjectionCount === 'number' &&
    Number.isFinite(params.corrosiveProjectionCount)
      ? Math.max(0, Math.min(4, Math.floor(params.corrosiveProjectionCount)))
      : 0;
  const cpFactor = Math.max(0, 1 - 0.18 * cpCount);
  const heatFactor = params.heatActive ? 0.5 : 1;

  const effectiveArmor = round2(
    cappedBaseArmor * cpFactor * (1 - corrosiveStripFrac) * heatFactor,
  );

  const unstrippedDr =
    cappedBaseArmor <= 0
      ? 0
      : Math.min(
          POST_JADE_MAX_ENEMY_ARMOR_DR,
          POST_JADE_MAX_ENEMY_ARMOR_DR * Math.sqrt(cappedBaseArmor / POST_JADE_ENEMY_ARMOR_CAP),
        );
  const dr =
    effectiveArmor <= 0
      ? 0
      : Math.min(
          POST_JADE_MAX_ENEMY_ARMOR_DR,
          POST_JADE_MAX_ENEMY_ARMOR_DR * Math.sqrt(effectiveArmor / POST_JADE_ENEMY_ARMOR_CAP),
        );

  const unstrippedMult = 1 - unstrippedDr;
  const effectiveDamageMultiplier = round4(1 - dr);
  const armorStripGainMult =
    unstrippedMult > 0 ? round4((1 - dr) / unstrippedMult) : 1;

  return {
    cappedBaseArmor: round2(cappedBaseArmor),
    effectiveArmor,
    damageReductionPct: round2(dr * 100),
    effectiveDamageMultiplier,
    unstrippedDamageReductionPct: round2(unstrippedDr * 100),
    armorStripGainMult,
  };
}

export function computeWarframeEhp(params: {
  health: number;
  armor: number;
  shields: number;
  adaptationStacksPct?: number;
}): WarframeEhpResult {
  const safeHealth = Number.isFinite(params.health) ? Math.max(0, params.health) : 0;
  const safeArmor = Number.isFinite(params.armor) ? Math.max(0, params.armor) : 0;
  const safeShields = Number.isFinite(params.shields) ? Math.max(0, params.shields) : 0;
  const adaptPct =
    typeof params.adaptationStacksPct === 'number' && Number.isFinite(params.adaptationStacksPct)
      ? Math.max(0, Math.min(90, params.adaptationStacksPct))
      : 0;
  const adaptMitigationFactor = 1 - adaptPct / 100;

  const armorDr = safeArmor / (safeArmor + 300);
  const combinedHealthMitigation = (1 - armorDr) * adaptMitigationFactor;
  const healthDr = 1 - combinedHealthMitigation;

  const effectiveHealth =
    combinedHealthMitigation > 0 ? round2(safeHealth / combinedHealthMitigation) : safeHealth;
  const shieldMitigation = 0.5 * adaptMitigationFactor;
  const effectiveShields =
    shieldMitigation > 0 ? round2(safeShields / shieldMitigation) : safeShields * 2;
  const totalEhp = round2(effectiveHealth + effectiveShields);

  return {
    healthDrPct: round2(healthDr * 100),
    effectiveHealth,
    effectiveShields,
    totalEhp,
  };
}
