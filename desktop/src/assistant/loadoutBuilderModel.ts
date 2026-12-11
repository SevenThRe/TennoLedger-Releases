import type { PlannerMod } from '../modPlannerModel.ts';
import { modRankOwnership } from '../modUpgradePlan.ts';
import { appendModVariantLabel, classifyModVariant } from '../modVariantModel.ts';
import { searchText } from '../searchText.ts';
import type { CritTierLabel } from './combatMathModel.ts';
import {
  getModExclusionFamily,
  isExilusMod,
  isModCompatibleWithEquipment,
  isRank40Equipment,
  normalizePolarity,
  sanitizeModEffectText,
  type LoadoutCatalogItem,
  type LoadoutDraft,
  type LoadoutInventoryInput,
  type LoadoutSlotDraft,
  type LoadoutSlotKind,
  type LoadoutTemplateId,
  type ModPolarity,
  type ResolvedBuildLoadout,
  type ResolvedLoadoutSlot,
  type WarframeAbilitySummary,
  type WeaponDamageSlice,
} from './loadoutModel.ts';
export { isExilusMod };

export type ModRarityTier =
  | 'common'
  | 'uncommon'
  | 'rare'
  | 'primed'
  | 'galvanized'
  | 'umbral'
  | 'archon'
  | 'riven'
  | 'arcane';

export type ActiveModSetBonus = {
  setId: string;
  nameEn: string;
  nameZh: string;
  equippedCount: number;
  maxCount: number;
  modNames: string[];
  bonusSummaryEn: string;
  bonusSummaryZh: string;
};

export type CapacityBarTone = 'normal' | 'warning' | 'overflow';

export type CapacityBarState = {
  used: number;
  total: number;
  remaining: number;
  base: number;
  bonus: number;
  ratio: number;
  tone: CapacityBarTone;
  estimatedForma: number;
  isRank40: boolean;
};

export type StatDeltaTone = 'positive' | 'negative' | 'neutral';

export type LoadoutStatRow = {
  key: string;
  labelEn: string;
  labelZh: string;
  baseDisplay: string;
  moddedDisplay: string;
  deltaDisplay?: string;
  tone: StatDeltaTone;
  fillRatio: number;
  section: 'survivability' | 'ability' | 'weapon_core' | 'weapon_dps' | 'composition';
};

export type LoadoutHeroMetric = {
  key: string;
  labelEn: string;
  labelZh: string;
  value: string;
  sublabel?: string;
  tone: 'gold' | 'mint' | 'warn' | 'neutral';
};

export type LoadoutStatsPanelModel = {
  kind: 'warframe' | 'weapon' | 'companion';
  baseStatsKnown: boolean;
  heroMetrics: LoadoutHeroMetric[];
  rows: LoadoutStatRow[];
  activeElements: string[];
  damageBreakdown?: readonly WeaponDamageSlice[];
  dotDpsIndex?: number;
  abilities?: readonly WarframeAbilitySummary[];
  critTierLabel?: CritTierLabel;
  conditionOverloadActive?: boolean;
  archonShardBonuses: string[];
  activeSets: ActiveModSetBonus[];
};

export type LoadoutTrayTab =
  | 'all'
  | 'aura'
  | 'stance'
  | 'posture'
  | 'exilus'
  | 'riven'
  | 'arcane'
  | 'owned'
  | 'missing';

export type LoadoutTraySort = 'owned' | 'drain_asc' | 'drain_desc' | 'name' | 'rarity';

export type LoadoutTrayItemStatus = 'available' | 'equipped' | 'conflict' | 'incompatible';

export const LOADOUT_MOD_ARTWORK_FALLBACK = '/reference/ui/mods.png';
export const LOADOUT_ARCANE_ARTWORK_FALLBACK = '/reference/ui/arcane.png';

export function resolveLoadoutCardImageSources(
  item: Pick<LoadoutCatalogItem, 'category' | 'image' | 'imageUrl' | 'mod'>,
): string[] {
  const isArcane = item.category === 'arcane';
  const raw = isArcane
    ? [item.image, item.imageUrl, LOADOUT_ARCANE_ARTWORK_FALLBACK]
    : [
        item.mod?.cardImage,
        item.mod?.wikiaThumbnail,
        item.imageUrl,
        item.image,
        LOADOUT_MOD_ARTWORK_FALLBACK,
      ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of raw) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export type LoadoutTrayEntry = {
  item: LoadoutCatalogItem;
  displayName: string;
  secondaryName: string;
  isArcane: boolean;
  isExilus: boolean;
  isBonusSlotMod: boolean;
  rarityTier: ModRarityTier;
  polarity: ModPolarity;
  maxRank: number;
  maxDrain: number;
  cardImage?: string;
  cardImageFallbacks?: readonly string[];
  effectPreview?: string;
  owned: boolean;
  ownedHighestRank: number | null;
  status: LoadoutTrayItemStatus;
  conflictWithName?: string;
};

export type FilterLoadoutTrayParams = {
  catalog: readonly LoadoutCatalogItem[];
  equipment: LoadoutCatalogItem;
  resolved: ResolvedBuildLoadout;
  plannerMods?: readonly PlannerMod[];
  itemDetails?: Readonly<Record<string, { description?: string }>>;
  inventory?: LoadoutInventoryInput;
  query: string;
  tab: LoadoutTrayTab;
  polarityFilter: ModPolarity | 'all';
  sort: LoadoutTraySort;
  targetSlot?: ResolvedLoadoutSlot | null;
  en: boolean;
  limit?: number;
};

export type FilterLoadoutTrayResult = {
  items: LoadoutTrayEntry[];
  totalMatched: number;
};

export const ALL_SLOT_POLARITIES: readonly ModPolarity[] = [
  'none',
  'madurai',
  'vazarin',
  'naramon',
  'zenurik',
  'unairu',
  'penjaga',
  'umbra',
  'aura',
  'universal',
];

const STANDARD_SLOT_POLARITIES: readonly ModPolarity[] = [
  'none',
  'madurai',
  'vazarin',
  'naramon',
  'zenurik',
  'unairu',
  'penjaga',
  'umbra',
  'universal',
];

export function getSlotPolarityChoices(slotKind: LoadoutSlotKind): readonly ModPolarity[] {
  if (slotKind === 'arcane') return [];
  if (slotKind === 'aura') return ALL_SLOT_POLARITIES;
  return STANDARD_SLOT_POLARITIES;
}

const RARITY_SORT_WEIGHT: Readonly<Record<ModRarityTier, number>> = {
  riven: 9,
  umbral: 8,
  archon: 7,
  galvanized: 6,
  primed: 5,
  arcane: 4,
  rare: 3,
  uncommon: 2,
  common: 1,
};

export function classifyModRarityTier(input: {
  name?: string;
  rarity?: string;
  slotKind?: LoadoutSlotKind;
  isRiven?: boolean;
}): ModRarityTier {
  if (input.isRiven) return 'riven';
  const rarity = (input.rarity ?? '').trim().toLowerCase();
  if (rarity.includes('riven')) return 'riven';
  if (input.slotKind === 'arcane' || rarity === 'arcane') return 'arcane';

  const name = (input.name ?? '').trim().toLowerCase();
  if (name.startsWith('umbral ') || name.startsWith('sacrificial ')) return 'umbral';
  if (name.startsWith('archon ')) return 'archon';
  if (name.startsWith('galvanized ')) return 'galvanized';
  if (name.startsWith('primed ') || rarity.includes('legendary')) return 'primed';
  if (rarity.includes('rare') || rarity.includes('gold')) return 'rare';
  if (rarity.includes('uncommon') || rarity.includes('silver')) return 'uncommon';
  return 'common';
}

type ModSetDefinition = {
  setId: string;
  nameEn: string;
  nameZh: string;
  maxCount: number;
  idSegment?: string;
  namePrefix: string;
  bonusSummaryEn: string;
  bonusSummaryZh: string;
};

const MOD_SET_DEFINITIONS: readonly ModSetDefinition[] = [
  {
    setId: 'umbral',
    nameEn: 'Umbral',
    nameZh: '暗影套装',
    maxCount: 3,
    idSegment: 'Umbra',
    namePrefix: 'umbral ',
    bonusSummaryEn: 'Enhances mods in this set',
    bonusSummaryZh: '强化同套装 MOD 数值',
  },
  {
    setId: 'sacrificial',
    nameEn: 'Sacrificial',
    nameZh: '牺牲套装',
    maxCount: 2,
    idSegment: 'Sacrifice',
    namePrefix: 'sacrificial ',
    bonusSummaryEn: 'Enhances mods in this set',
    bonusSummaryZh: '强化同套装 MOD 数值',
  },
  {
    setId: 'augur',
    nameEn: 'Augur',
    nameZh: '预言套装',
    maxCount: 6,
    idSegment: 'Augur',
    namePrefix: 'augur ',
    bonusSummaryEn: 'Energy spent converts to Shields',
    bonusSummaryZh: '消耗能量按比例转化为护盾',
  },
  {
    setId: 'gladiator',
    nameEn: 'Gladiator',
    nameZh: '角斗士套装',
    maxCount: 6,
    idSegment: 'Gladiator',
    namePrefix: 'gladiator ',
    bonusSummaryEn: 'Critical Chance scales with Combo Multiplier',
    bonusSummaryZh: '暴击几率随近战连击倍率提升',
  },
  {
    setId: 'vigilante',
    nameEn: 'Vigilante',
    nameZh: '私法套装',
    maxCount: 6,
    idSegment: 'Vigilante',
    namePrefix: 'vigilante ',
    bonusSummaryEn: 'Chance to enhance Primary Critical Hits',
    bonusSummaryZh: '几率提升主武器暴击等级',
  },
  {
    setId: 'hunter',
    nameEn: 'Hunter',
    nameZh: '猎人套装',
    maxCount: 6,
    idSegment: 'Hunter',
    namePrefix: 'hunter ',
    bonusSummaryEn: 'Companion deals bonus damage to Slash-procced foes',
    bonusSummaryZh: '同伴对切割异常目标造成额外伤害',
  },
  {
    setId: 'aero',
    nameEn: 'Aero',
    nameZh: '空战套装',
    maxCount: 3,
    idSegment: 'Hawk',
    namePrefix: 'aero ',
    bonusSummaryEn: 'Damaging enemies during Aim Glide puts them to sleep on landing',
    bonusSummaryZh: '壁面/滑翔命中敌人落地后使其沉睡',
  },
  {
    setId: 'motus',
    nameEn: 'Motus',
    nameZh: '跃动套装',
    maxCount: 3,
    idSegment: 'Raptor',
    namePrefix: 'motus ',
    bonusSummaryEn: 'Chance to resist knockdown while airborne',
    bonusSummaryZh: '空中几率抵抗击倒',
  },
  {
    setId: 'proton',
    nameEn: 'Proton',
    nameZh: '质子套装',
    maxCount: 3,
    idSegment: 'Spider',
    namePrefix: 'proton ',
    bonusSummaryEn: 'Damage reduction during Wall Latch',
    bonusSummaryZh: '攀附墙面时获得伤害减免',
  },
  {
    setId: 'mecha',
    nameEn: 'Mecha',
    nameZh: '机甲套装',
    maxCount: 4,
    idSegment: 'Mecha',
    namePrefix: 'mecha ',
    bonusSummaryEn: 'Kubrow marks targets and spreads status effects on kill',
    bonusSummaryZh: '库狛标记目标，击杀后扩散异常状态',
  },
  {
    setId: 'synth',
    nameEn: 'Synth',
    nameZh: '合成套装',
    maxCount: 4,
    idSegment: 'Synth',
    namePrefix: 'synth ',
    bonusSummaryEn: 'Holstered weapons passively reload over time',
    bonusSummaryZh: '收起武器时自动持续装填弹药',
  },
  {
    setId: 'tek',
    nameEn: 'Tek',
    nameZh: '科技套装',
    maxCount: 4,
    idSegment: 'Tek',
    namePrefix: 'tek ',
    bonusSummaryEn: 'Kavat creates damage zones on the ground',
    bonusSummaryZh: '库娃在地面生成范围伤害区域',
  },
  {
    setId: 'strain',
    nameEn: 'Strain',
    nameZh: '菌株套装',
    maxCount: 4,
    idSegment: 'Strain',
    namePrefix: 'strain ',
    bonusSummaryEn: 'Helminth Charger grows cysts that erupt into maggots',
    bonusSummaryZh: '疫变体疾冲者生长囊肿并孵化蛆虫',
  },
  {
    setId: 'carnis',
    nameEn: 'Carnis',
    nameZh: '食肉套装',
    maxCount: 3,
    idSegment: 'Ashen',
    namePrefix: 'carnis ',
    bonusSummaryEn: 'Heavy Attack kills grant Evasion and Status Immunity',
    bonusSummaryZh: '重击击杀提供闪避与异常状态免疫',
  },
  {
    setId: 'jugulus',
    nameEn: 'Jugulus',
    nameZh: '喉骨套装',
    maxCount: 3,
    idSegment: 'Boneblade',
    namePrefix: 'jugulus ',
    bonusSummaryEn: 'Slam Attacks lash nearby enemies with tendrils',
    bonusSummaryZh: '震地攻击触发触须穿刺附近敌人',
  },
  {
    setId: 'saxum',
    nameEn: 'Saxum',
    nameZh: '重岩套装',
    maxCount: 3,
    idSegment: 'Femur',
    namePrefix: 'saxum ',
    bonusSummaryEn: 'Lifted enemies explode on death for Blast damage',
    bonusSummaryZh: '浮空目标死亡时爆炸造成爆炸伤害',
  },
  {
    setId: 'amar',
    nameEn: 'Amar',
    nameZh: '阿玛尔套装',
    maxCount: 3,
    idSegment: 'Amar',
    namePrefix: "amar's ",
    bonusSummaryEn: 'Heavy Attacks teleport to nearby targets',
    bonusSummaryZh: '重击传送至目标身边',
  },
  {
    setId: 'boreal',
    nameEn: 'Boreal',
    nameZh: '玻瑞尔套装',
    maxCount: 3,
    idSegment: 'Boreal',
    namePrefix: "boreal's ",
    bonusSummaryEn: 'Damage reduction while airborne',
    bonusSummaryZh: '滞空时获得伤害减免',
  },
  {
    setId: 'nira',
    nameEn: 'Nira',
    nameZh: '妮拉套装',
    maxCount: 3,
    idSegment: 'Nira',
    namePrefix: "nira's ",
    bonusSummaryEn: 'Increases Slam Attack damage',
    bonusSummaryZh: '提升震地攻击伤害',
  },
];

function matchModSet(slot: Pick<ResolvedLoadoutSlot, 'itemId' | 'name'>): ModSetDefinition | null {
  const id = slot.itemId ?? '';
  const lowerName = (slot.name ?? '').trim().toLowerCase().replace(/[’`]/g, "'");
  const segMatch = id.match(/\/Sets\/([^/]+)\//i);
  const seg = segMatch?.[1]?.toLowerCase();

  for (const def of MOD_SET_DEFINITIONS) {
    if (seg && def.idSegment && def.idSegment.toLowerCase() === seg) return def;
    if (lowerName.startsWith(def.namePrefix)) return def;
  }
  return null;
}

export function detectActiveModSets(slots: readonly ResolvedLoadoutSlot[]): ActiveModSetBonus[] {
  const grouped = new Map<string, { def: ModSetDefinition; modNames: string[] }>();
  for (const slot of slots) {
    if (slot.slotKind === 'arcane' || (!slot.itemId && !slot.name)) continue;
    const def = matchModSet(slot);
    if (!def) continue;
    const existing = grouped.get(def.setId);
    if (existing) {
      if (!existing.modNames.includes(slot.name)) existing.modNames.push(slot.name);
    } else {
      grouped.set(def.setId, { def, modNames: [slot.name] });
    }
  }

  return [...grouped.values()]
    .map(({ def, modNames }) => ({
      setId: def.setId,
      nameEn: def.nameEn,
      nameZh: def.nameZh,
      equippedCount: Math.min(def.maxCount, modNames.length),
      maxCount: def.maxCount,
      modNames,
      bonusSummaryEn: def.bonusSummaryEn,
      bonusSummaryZh: def.bonusSummaryZh,
    }))
    .sort((a, b) => b.equippedCount - a.equippedCount || a.nameEn.localeCompare(b.nameEn));
}

export function computeCapacityBarState(resolved: ResolvedBuildLoadout): CapacityBarState {
  const ratio =
    resolved.capacityTotal > 0
      ? Math.min(1, Math.max(0, resolved.capacityUsed / resolved.capacityTotal))
      : resolved.capacityUsed > 0
        ? 1
        : 0;
  const tone: CapacityBarTone =
    resolved.capacityRemaining < 0
      ? 'overflow'
      : resolved.capacityRemaining <= 4
        ? 'warning'
        : 'normal';

  return {
    used: resolved.capacityUsed,
    total: resolved.capacityTotal,
    remaining: resolved.capacityRemaining,
    base: resolved.capacityBase,
    bonus: resolved.capacityBonus,
    ratio,
    tone,
    estimatedForma: resolved.estimatedFormaCount,
    isRank40: isRank40Equipment(resolved.equipment),
  };
}

function formatNum(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return '0';
  if (decimals <= 0) return Math.round(value).toLocaleString('en-US');
  return Number(value.toFixed(decimals)).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

function buildNumericDeltaRow(params: {
  key: string;
  labelEn: string;
  labelZh: string;
  base: number;
  modded: number;
  suffix?: string;
  decimals?: number;
  lowerIsBetter?: boolean;
  maxScale?: number;
  section: LoadoutStatRow['section'];
}): LoadoutStatRow {
  const {
    key,
    labelEn,
    labelZh,
    base,
    modded,
    suffix = '',
    decimals = 0,
    lowerIsBetter = false,
    maxScale,
    section,
  } = params;
  const diff = Math.round((modded - base) * 100) / 100;
  let tone: StatDeltaTone = 'neutral';
  if (Math.abs(diff) >= 0.01) {
    const improved = lowerIsBetter ? diff < 0 : diff > 0;
    tone = improved ? 'positive' : 'negative';
  }
  const sign = diff > 0 ? '+' : '';
  const deltaDisplay =
    Math.abs(diff) >= 0.01 ? `${sign}${formatNum(diff, decimals)}${suffix}` : undefined;
  const scaleRef = maxScale ?? Math.max(base * 2, modded, 1);
  const fillRatio = Math.min(1, Math.max(0.06, modded / scaleRef));

  return {
    key,
    labelEn,
    labelZh,
    baseDisplay: `${formatNum(base, decimals)}${suffix}`,
    moddedDisplay: `${formatNum(modded, decimals)}${suffix}`,
    ...(deltaDisplay ? { deltaDisplay } : {}),
    tone,
    fillRatio,
    section,
  };
}

export function buildLoadoutStatsPanelModel(
  resolved: ResolvedBuildLoadout,
  en: boolean,
): LoadoutStatsPanelModel {
  const activeSets = detectActiveModSets(resolved.slots);
  const summary = resolved.statSummary;

  if (summary?.kind === 'warframe') {
    const rows: LoadoutStatRow[] = [];
    const heroMetrics: LoadoutHeroMetric[] = [];

    if (summary.estimatedEhp) {
      heroMetrics.push({
        key: 'ehp',
        labelEn: 'Effective HP',
        labelZh: '等效生命 EHP',
        value: formatNum(summary.estimatedEhp.totalEhp),
        sublabel: `${formatNum(summary.estimatedEhp.healthDrPct, 1)}% DR`,
        tone: 'mint',
      });
    } else {
      heroMetrics.push({
        key: 'strength',
        labelEn: 'Ability Strength',
        labelZh: '技能强度',
        value: `${summary.strengthPct}%`,
        tone: 'gold',
      });
    }

    heroMetrics.push({
      key: 'capacity',
      labelEn: 'Capacity Left',
      labelZh: '剩余容量',
      value: `${resolved.capacityRemaining >= 0 ? '+' : ''}${resolved.capacityRemaining}`,
      sublabel: `${resolved.capacityUsed}/${resolved.capacityTotal}`,
      tone: resolved.capacityRemaining < 0 ? 'warn' : 'neutral',
    });

    if (summary.baseStatsKnown) {
      if (summary.baseHealth !== undefined && summary.moddedHealth !== undefined) {
        rows.push(
          buildNumericDeltaRow({
            key: 'health',
            labelEn: 'Health',
            labelZh: '生命值',
            base: summary.baseHealth,
            modded: summary.moddedHealth,
            maxScale: Math.max(summary.baseHealth * 3, summary.moddedHealth, 1200),
            section: 'survivability',
          }),
        );
      }
      if (summary.baseShield !== undefined && summary.moddedShield !== undefined) {
        rows.push(
          buildNumericDeltaRow({
            key: 'shield',
            labelEn: 'Shield',
            labelZh: '护盾',
            base: summary.baseShield,
            modded: summary.moddedShield,
            maxScale: Math.max(summary.baseShield * 3, summary.moddedShield, 1200),
            section: 'survivability',
          }),
        );
      }
      if (summary.baseArmor !== undefined && summary.moddedArmor !== undefined) {
        rows.push(
          buildNumericDeltaRow({
            key: 'armor',
            labelEn: 'Armor',
            labelZh: '护甲',
            base: summary.baseArmor,
            modded: summary.moddedArmor,
            maxScale: Math.max(summary.baseArmor * 3, summary.moddedArmor, 900),
            section: 'survivability',
          }),
        );
      }
      if (summary.baseEnergy !== undefined && summary.moddedEnergy !== undefined) {
        rows.push(
          buildNumericDeltaRow({
            key: 'energy',
            labelEn: 'Energy',
            labelZh: '能量',
            base: summary.baseEnergy,
            modded: summary.moddedEnergy,
            maxScale: Math.max(summary.baseEnergy * 3, summary.moddedEnergy, 600),
            section: 'survivability',
          }),
        );
      }
      if (summary.baseSprintSpeed !== undefined && summary.moddedSprintSpeed !== undefined) {
        rows.push(
          buildNumericDeltaRow({
            key: 'sprint',
            labelEn: 'Sprint Speed',
            labelZh: '冲刺速度',
            base: summary.baseSprintSpeed,
            modded: summary.moddedSprintSpeed,
            decimals: 2,
            maxScale: 2.2,
            section: 'survivability',
          }),
        );
      }
    }

    rows.push(
      buildNumericDeltaRow({
        key: 'strength',
        labelEn: 'Strength',
        labelZh: '技能强度',
        base: 100,
        modded: summary.strengthPct,
        suffix: '%',
        maxScale: 300,
        section: 'ability',
      }),
      buildNumericDeltaRow({
        key: 'duration',
        labelEn: 'Duration',
        labelZh: '技能持续',
        base: 100,
        modded: summary.durationPct,
        suffix: '%',
        maxScale: 300,
        section: 'ability',
      }),
      buildNumericDeltaRow({
        key: 'range',
        labelEn: 'Range',
        labelZh: '技能范围',
        base: 100,
        modded: summary.rangePct,
        suffix: '%',
        maxScale: 280,
        section: 'ability',
      }),
      buildNumericDeltaRow({
        key: 'efficiency',
        labelEn: 'Efficiency',
        labelZh: '技能效率',
        base: 100,
        modded: summary.efficiencyPct,
        suffix: '%',
        maxScale: 175,
        section: 'ability',
      }),
    );

    return {
      kind: 'warframe',
      baseStatsKnown: Boolean(summary.baseStatsKnown),
      heroMetrics,
      rows,
      activeElements: [],
      ...(summary.abilities ? { abilities: summary.abilities } : {}),
      archonShardBonuses: summary.archonShardBonuses,
      activeSets,
    };
  }

  if (summary?.kind === 'weapon') {
    const heroMetrics: LoadoutHeroMetric[] = [
      {
        key: 'burst_dps',
        labelEn: 'Burst DPS',
        labelZh: '爆发 DPS',
        value: formatNum(summary.burstDpsIndex),
        tone: 'gold',
      },
      {
        key: 'sustained_dps',
        labelEn: 'Sustained DPS',
        labelZh: '持续 DPS',
        value: formatNum(summary.sustainedDpsIndex),
        ...(summary.vsArmoredDpsIndex !== undefined
          ? {
              sublabel: en
                ? `Armored ${formatNum(summary.vsArmoredDpsIndex)}`
                : `对甲 ${formatNum(summary.vsArmoredDpsIndex)}`,
            }
          : {}),
        tone: 'mint',
      },
    ];

    const rows: LoadoutStatRow[] = [];
    if (
      summary.baseStatsKnown &&
      summary.baseTotalDamage !== undefined &&
      summary.moddedTotalDamage !== undefined
    ) {
      rows.push(
        buildNumericDeltaRow({
          key: 'total_damage',
          labelEn: 'Total Damage',
          labelZh: '总伤害',
          base: summary.baseTotalDamage,
          modded: summary.moddedTotalDamage,
          decimals: 1,
          maxScale: Math.max(summary.baseTotalDamage * 6, summary.moddedTotalDamage, 1),
          section: 'weapon_dps',
        }),
      );
    } else {
      rows.push(
        buildNumericDeltaRow({
          key: 'damage_mult',
          labelEn: 'Damage Mult',
          labelZh: '基伤倍率',
          base: 1,
          modded: summary.damageMult,
          suffix: 'x',
          decimals: 2,
          maxScale: 5,
          section: 'weapon_dps',
        }),
      );
    }

    rows.push(
      buildNumericDeltaRow({
        key: 'crit_chance',
        labelEn: 'Crit Chance',
        labelZh: '暴击几率',
        base: summary.baseCritChancePct ?? 25,
        modded: summary.critChancePct,
        suffix: '%',
        decimals: 1,
        maxScale: Math.max(200, summary.critChancePct),
        section: 'weapon_core',
      }),
      buildNumericDeltaRow({
        key: 'crit_mult',
        labelEn: 'Crit Multiplier',
        labelZh: '暴击倍率',
        base: summary.baseCritMultiplier ?? 2,
        modded: summary.critMultiplier,
        suffix: 'x',
        decimals: 2,
        maxScale: Math.max(8, summary.critMultiplier),
        section: 'weapon_core',
      }),
      buildNumericDeltaRow({
        key: 'status_chance',
        labelEn: 'Status Chance',
        labelZh: '触发几率',
        base: summary.baseStatusChancePct ?? 20,
        modded: summary.statusChancePct,
        suffix: '%',
        decimals: 1,
        maxScale: Math.max(150, summary.statusChancePct),
        section: 'weapon_core',
      }),
    );

    if (resolved.templateId !== 'melee') {
      const baseMs = summary.baseMultishot ?? 1;
      rows.push(
        buildNumericDeltaRow({
          key: 'multishot',
          labelEn: 'Multishot',
          labelZh: '多重射击',
          base: baseMs,
          modded: summary.multishotMult,
          suffix: 'x',
          decimals: 2,
          maxScale: Math.max(baseMs * 4.5, summary.multishotMult, 4.5),
          section: 'weapon_core',
        }),
      );
    }

    if (summary.baseFireRate !== undefined && summary.moddedFireRate !== undefined) {
      rows.push(
        buildNumericDeltaRow({
          key: 'fire_rate',
          labelEn: resolved.templateId === 'melee' ? 'Attack Speed' : 'Fire Rate',
          labelZh: resolved.templateId === 'melee' ? '攻击速度' : '射速',
          base: summary.baseFireRate,
          modded: summary.moddedFireRate,
          decimals: 2,
          maxScale: Math.max(summary.baseFireRate * 2.5, summary.moddedFireRate, 1),
          section: 'weapon_core',
        }),
      );
    } else {
      rows.push(
        buildNumericDeltaRow({
          key: 'fire_rate_mult',
          labelEn: resolved.templateId === 'melee' ? 'Attack Speed' : 'Fire Rate',
          labelZh: resolved.templateId === 'melee' ? '攻击速度' : '射速',
          base: 1,
          modded: summary.fireRateMult,
          suffix: 'x',
          decimals: 2,
          maxScale: 2.5,
          section: 'weapon_core',
        }),
      );
    }

    if (summary.procsPerSecond !== undefined) {
      rows.push({
        key: 'procs_per_sec',
        labelEn: 'Status / Sec',
        labelZh: '每秒触发',
        baseDisplay: '—',
        moddedDisplay: `${formatNum(summary.procsPerSecond, 2)}/s`,
        tone: summary.procsPerSecond >= 5 ? 'positive' : 'neutral',
        fillRatio: Math.min(1, Math.max(0.08, summary.procsPerSecond / 20)),
        section: 'weapon_dps',
      });
    }

    if (summary.baseRange !== undefined && summary.moddedRange !== undefined) {
      rows.push(
        buildNumericDeltaRow({
          key: 'range',
          labelEn: 'Range',
          labelZh: '攻击范围',
          base: summary.baseRange,
          modded: summary.moddedRange,
          suffix: 'm',
          decimals: 2,
          maxScale: 8,
          section: 'weapon_core',
        }),
      );
    }

    if (summary.baseMagazineSize !== undefined && summary.moddedMagazineSize !== undefined) {
      rows.push(
        buildNumericDeltaRow({
          key: 'magazine',
          labelEn: 'Magazine',
          labelZh: '弹匣容量',
          base: summary.baseMagazineSize,
          modded: summary.moddedMagazineSize,
          maxScale: Math.max(summary.baseMagazineSize * 2, summary.moddedMagazineSize, 1),
          section: 'weapon_core',
        }),
      );
    }

    if (summary.baseReloadTime !== undefined && summary.moddedReloadTime !== undefined) {
      rows.push(
        buildNumericDeltaRow({
          key: 'reload',
          labelEn: 'Reload Time',
          labelZh: '装填时间',
          base: summary.baseReloadTime,
          modded: summary.moddedReloadTime,
          suffix: 's',
          decimals: 2,
          lowerIsBetter: true,
          maxScale: Math.max(summary.baseReloadTime * 1.5, summary.moddedReloadTime, 3),
          section: 'weapon_core',
        }),
      );
    }

    return {
      kind: 'weapon',
      baseStatsKnown: Boolean(summary.baseStatsKnown),
      heroMetrics,
      rows,
      activeElements: summary.activeElements,
      ...(summary.damageBreakdown ? { damageBreakdown: summary.damageBreakdown } : {}),
      ...(summary.dotDpsIndex !== undefined ? { dotDpsIndex: summary.dotDpsIndex } : {}),
      critTierLabel: summary.critTierLabel,
      conditionOverloadActive: summary.conditionOverloadActive,
      archonShardBonuses: [],
      activeSets,
    };
  }

  const totalSlots = resolved.slots.length;
  const equippedCount = resolved.summary.totalEquipped;
  const polarizedCount = resolved.slots.filter(
    s => s.slotKind !== 'arcane' && s.slotPolarity !== 'none',
  ).length;

  return {
    kind: 'companion',
    baseStatsKnown: false,
    heroMetrics: [
      {
        key: 'equipped',
        labelEn: 'Equipped',
        labelZh: '已装槽位',
        value: `${equippedCount}/${totalSlots}`,
        tone: 'gold',
      },
      {
        key: 'forma',
        labelEn: 'Est. Forma',
        labelZh: '预估 Forma',
        value: `${resolved.estimatedFormaCount}`,
        tone: 'neutral',
      },
    ],
    rows: [
      {
        key: 'capacity_used',
        labelEn: 'Capacity Used',
        labelZh: '已用容量',
        baseDisplay: `${resolved.capacityTotal}`,
        moddedDisplay: `${resolved.capacityUsed}/${resolved.capacityTotal}`,
        tone: resolved.capacityRemaining < 0 ? 'negative' : 'neutral',
        fillRatio:
          resolved.capacityTotal > 0
            ? Math.min(1, resolved.capacityUsed / resolved.capacityTotal)
            : 0,
        section: 'composition',
      },
      {
        key: 'polarized_slots',
        labelEn: 'Polarized Slots',
        labelZh: '极化槽位',
        baseDisplay: '0',
        moddedDisplay: `${polarizedCount}`,
        tone: polarizedCount > 0 ? 'positive' : 'neutral',
        fillRatio: totalSlots > 0 ? Math.min(1, polarizedCount / totalSlots) : 0,
        section: 'composition',
      },
      {
        key: 'owned_ready',
        labelEn: 'Inventory Ready',
        labelZh: '库存齐备',
        baseDisplay: `${equippedCount}`,
        moddedDisplay: `${resolved.summary.ownedReadyCount}/${equippedCount}`,
        tone:
          equippedCount > 0 && resolved.summary.ownedReadyCount === equippedCount
            ? 'positive'
            : 'neutral',
        fillRatio: equippedCount > 0 ? resolved.summary.ownedReadyCount / equippedCount : 0,
        section: 'composition',
      },
    ],
    activeElements: [],
    archonShardBonuses: [],
    activeSets,
  };
}

function canSlotAcceptDraftContent(
  targetSlotKind: LoadoutSlotKind,
  sourceSlot: LoadoutSlotDraft,
  catalogById: ReadonlyMap<string, LoadoutCatalogItem>,
  equipment: Pick<LoadoutCatalogItem, 'name' | 'zh' | 'category'> | undefined,
): boolean {
  if (!sourceSlot.itemId && !sourceSlot.rivenId && !sourceSlot.customRiven && !sourceSlot.unresolvedName) {
    return true;
  }
  if (sourceSlot.rivenId || sourceSlot.customRiven) {
    return targetSlotKind === 'main';
  }
  if (sourceSlot.itemId) {
    const item = catalogById.get(sourceSlot.itemId);
    if (!item) {
      return sourceSlot.slotKind === targetSlotKind;
    }
    if (equipment) {
      return isModCompatibleWithEquipment(item, equipment, targetSlotKind);
    }
    if (targetSlotKind === 'arcane') {
      return (item.category ?? '').toLowerCase() === 'arcane';
    }
    if ((item.category ?? '').toLowerCase() === 'arcane') {
      return false;
    }
    return (
      sourceSlot.slotKind === targetSlotKind ||
      (sourceSlot.slotKind === 'main' && targetSlotKind === 'exilus' && isExilusMod(item)) ||
      (sourceSlot.slotKind === 'exilus' && targetSlotKind === 'main')
    );
  }
  return sourceSlot.slotKind === targetSlotKind;
}

export function swapLoadoutSlotMods(
  draft: LoadoutDraft,
  fromSlotIndex: number,
  toSlotIndex: number,
  catalog: readonly LoadoutCatalogItem[],
  equipment?: Pick<LoadoutCatalogItem, 'name' | 'zh' | 'category'>,
): LoadoutDraft | null {
  if (fromSlotIndex === toSlotIndex) return null;
  const fromSlot = draft.slots.find(s => s.slotIndex === fromSlotIndex);
  const toSlot = draft.slots.find(s => s.slotIndex === toSlotIndex);
  if (!fromSlot || !toSlot) return null;

  const catalogById = new Map(catalog.map(c => [c.id, c]));
  const eq =
    equipment ??
    catalogById.get(draft.equipmentId) ??
    (draft.equipmentName ? { name: draft.equipmentName, category: 'warframe' } : undefined);

  if (!canSlotAcceptDraftContent(toSlot.slotKind, fromSlot, catalogById, eq)) return null;
  if (!canSlotAcceptDraftContent(fromSlot.slotKind, toSlot, catalogById, eq)) return null;

  return {
    ...draft,
    slots: draft.slots.map(slot => {
      if (slot.slotIndex === fromSlotIndex) {
        return {
          ...slot,
          itemId: toSlot.itemId,
          rivenId: toSlot.rivenId ?? null,
          customRiven: toSlot.customRiven ?? null,
          targetRank: toSlot.targetRank,
          ...(toSlot.unresolvedName ? { unresolvedName: toSlot.unresolvedName } : { unresolvedName: undefined }),
        };
      }
      if (slot.slotIndex === toSlotIndex) {
        return {
          ...slot,
          itemId: fromSlot.itemId,
          rivenId: fromSlot.rivenId ?? null,
          customRiven: fromSlot.customRiven ?? null,
          targetRank: fromSlot.targetRank,
          ...(fromSlot.unresolvedName ? { unresolvedName: fromSlot.unresolvedName } : { unresolvedName: undefined }),
        };
      }
      return slot;
    }),
  };
}

export function swapLoadoutSlotPolarities(
  draft: LoadoutDraft,
  fromSlotIndex: number,
  toSlotIndex: number,
): LoadoutDraft | null {
  if (fromSlotIndex === toSlotIndex) return null;
  const fromSlot = draft.slots.find(s => s.slotIndex === fromSlotIndex);
  const toSlot = draft.slots.find(s => s.slotIndex === toSlotIndex);
  if (!fromSlot || !toSlot) return null;
  if (fromSlot.slotKind === 'arcane' || toSlot.slotKind === 'arcane') return null;
  if (
    !getSlotPolarityChoices(fromSlot.slotKind).includes(toSlot.slotPolarity) ||
    !getSlotPolarityChoices(toSlot.slotKind).includes(fromSlot.slotPolarity)
  ) {
    return null;
  }

  return {
    ...draft,
    slots: draft.slots.map(slot => {
      if (slot.slotIndex === fromSlotIndex) {
        return { ...slot, slotPolarity: toSlot.slotPolarity };
      }
      if (slot.slotIndex === toSlotIndex) {
        return { ...slot, slotPolarity: fromSlot.slotPolarity };
      }
      return slot;
    }),
  };
}

export function clearLoadoutDraftSlots(
  draft: LoadoutDraft,
  options?: { clearPolarities?: boolean },
): LoadoutDraft {
  const clearPolarities = options?.clearPolarities === true;
  return {
    ...draft,
    slots: draft.slots.map(slot => ({
      ...slot,
      itemId: null,
      rivenId: null,
      customRiven: null,
      targetRank: 0,
      unresolvedName: undefined,
      ...(clearPolarities ? { slotPolarity: 'none' as ModPolarity } : {}),
    })),
  };
}

export function duplicateLoadoutDraft(draft: LoadoutDraft, en: boolean): LoadoutDraft {
  const suffix = en ? ' (Copy)' : ' (副本)';
  const baseTitle = draft.title.trim() || draft.equipmentName || (en ? 'Build' : '配卡');
  return {
    ...draft,
    id: undefined,
    title: `${baseTitle}${suffix}`.slice(0, 80),
    ...(draft.customShards
      ? { customShards: draft.customShards.map(shard => ({ ...shard })) }
      : {}),
    ...(draft.tags ? { tags: [...draft.tags] } : {}),
    slots: draft.slots.map(s => ({
      ...s,
      ...(s.customRiven
        ? {
            customRiven: {
              ...s.customRiven,
              attributes: s.customRiven.attributes.map(a => ({ ...a })),
            },
          }
        : {}),
    })),
  };
}

export function isSlotEmpty(
  slot: Pick<LoadoutSlotDraft, 'itemId' | 'rivenId' | 'customRiven' | 'unresolvedName'>,
): boolean {
  return !slot.itemId && !slot.rivenId && !slot.customRiven && !slot.unresolvedName;
}

export function findFirstCompatibleEmptySlotIndex(
  resolved: ResolvedBuildLoadout,
  item: LoadoutCatalogItem,
  equipment: Pick<LoadoutCatalogItem, 'name' | 'zh' | 'category'>,
): number | null {
  const emptySlots = resolved.slots.filter(isSlotEmpty);
  if (emptySlots.length === 0) return null;

  const isArcane = (item.category ?? '').toLowerCase() === 'arcane';
  if (isArcane) {
    const hit = emptySlots.find(
      s => s.slotKind === 'arcane' && isModCompatibleWithEquipment(item, equipment, 'arcane'),
    );
    return hit ? hit.slotIndex : null;
  }

  for (const bonusKind of ['aura', 'stance', 'posture'] as const) {
    const bonusSlot = emptySlots.find(
      s => s.slotKind === bonusKind && isModCompatibleWithEquipment(item, equipment, bonusKind),
    );
    if (bonusSlot) return bonusSlot.slotIndex;
  }

  if (isExilusMod(item)) {
    const exilusSlot = emptySlots.find(
      s => s.slotKind === 'exilus' && isModCompatibleWithEquipment(item, equipment, 'exilus'),
    );
    if (exilusSlot) return exilusSlot.slotIndex;
  }

  const mainSlot = emptySlots.find(
    s => s.slotKind === 'main' && isModCompatibleWithEquipment(item, equipment, 'main'),
  );
  if (mainSlot) return mainSlot.slotIndex;

  if (isExilusMod(item)) {
    return null;
  }

  const fallbackExilus = emptySlots.find(
    s => s.slotKind === 'exilus' && isModCompatibleWithEquipment(item, equipment, 'exilus'),
  );
  return fallbackExilus ? fallbackExilus.slotIndex : null;
}

export function findNextEmptySlotIndex(
  slots: readonly ResolvedLoadoutSlot[],
  afterSlotIndex: number,
  sameKindOnly = false,
): number | null {
  const current = slots.find(s => s.slotIndex === afterSlotIndex);
  const candidates = slots.filter(
    s =>
      s.slotIndex !== afterSlotIndex &&
      isSlotEmpty(s) &&
      (!sameKindOnly || !current || s.slotKind === current.slotKind),
  );
  if (candidates.length === 0) return null;
  const after = candidates.find(s => s.slotIndex > afterSlotIndex);
  return (after ?? candidates[0]).slotIndex;
}

export function getAvailableTrayTabs(
  templateId: LoadoutTemplateId,
  options?: { hasPosture?: boolean; hasRivens?: boolean },
): readonly LoadoutTrayTab[] {
  const tabs: LoadoutTrayTab[] = ['all'];
  if (templateId === 'warframe') {
    tabs.push('aura', 'exilus', 'arcane');
  } else if (templateId === 'melee') {
    tabs.push('stance', 'exilus', 'arcane');
  } else if (templateId === 'gun') {
    tabs.push('exilus', 'arcane');
  } else if (templateId === 'companion_weapon' && options?.hasPosture) {
    tabs.push('posture');
  }
  if (options?.hasRivens) {
    tabs.push('riven');
  }
  tabs.push('owned', 'missing');
  return tabs;
}

function getItemOwnershipInfo(
  itemId: string,
  maxRank: number,
  isArcane: boolean,
  inventory: LoadoutInventoryInput,
): { owned: boolean; ownedHighestRank: number | null } {
  if (!inventory) return { owned: false, ownedHighestRank: null };
  const rankOwn = modRankOwnership(inventory.upgradeCountsByRank, itemId, maxRank);
  const countFallback = inventory.counts?.[itemId] ?? 0;
  const ownedCount = rankOwn.known ? (rankOwn.owned ?? 0) : countFallback;
  if (ownedCount <= 0) return { owned: false, ownedHighestRank: null };
  const highestRank = rankOwn.known
    ? rankOwn.highestRank
    : isArcane
      ? Math.min(maxRank, Math.max(0, Math.floor((Math.sqrt(8 * countFallback + 1) - 3) / 2)))
      : 0;
  return { owned: true, ownedHighestRank: highestRank };
}

export function filterLoadoutTrayItems(params: FilterLoadoutTrayParams): FilterLoadoutTrayResult {
  const {
    catalog,
    equipment,
    resolved,
    plannerMods = [],
    itemDetails = {},
    inventory,
    query,
    tab,
    polarityFilter,
    sort,
    targetSlot = null,
    en,
    limit = 120,
  } = params;

  const plannerById = new Map(plannerMods.map(m => [m.id, m]));
  const availableSlotKinds = new Set<LoadoutSlotKind>(resolved.slots.map(s => s.slotKind));

  const otherEquippedItemIds = new Set<string>();
  const otherEquippedFamilies = new Map<string, string>();
  for (const s of resolved.slots) {
    if (targetSlot && s.slotIndex === targetSlot.slotIndex) continue;
    if (s.itemId) otherEquippedItemIds.add(s.itemId);
    if (s.slotKind !== 'arcane' && s.itemId && s.name) {
      const fam = getModExclusionFamily(s.name);
      if (fam && !otherEquippedFamilies.has(fam)) {
        otherEquippedFamilies.set(fam, en ? s.name : s.zh || s.name);
      }
    }
  }

  const trimmedQuery = query.trim();
  const entries: LoadoutTrayEntry[] = [];

  for (const item of catalog) {
    const cat = (item.category ?? '').toLowerCase();
    const isArcane = cat === 'arcane';
    if (!isArcane && cat !== 'mod') continue;

    if (tab === 'arcane' && !isArcane) continue;
    if ((tab === 'aura' || tab === 'stance' || tab === 'posture' || tab === 'exilus') && isArcane) {
      continue;
    }
    if (tab === 'riven') continue;

    let compatible = false;
    if (targetSlot) {
      compatible = isModCompatibleWithEquipment(item, equipment, targetSlot.slotKind);
    } else if (tab === 'aura' || tab === 'stance' || tab === 'posture' || tab === 'arcane') {
      compatible =
        availableSlotKinds.has(tab) && isModCompatibleWithEquipment(item, equipment, tab);
    } else if (isArcane) {
      compatible =
        availableSlotKinds.has('arcane') && isModCompatibleWithEquipment(item, equipment, 'arcane');
    } else {
      for (const kind of availableSlotKinds) {
        if (kind === 'arcane') continue;
        if (isModCompatibleWithEquipment(item, equipment, kind)) {
          compatible = true;
          break;
        }
      }
    }
    if (!compatible) continue;

    const exilus = !isArcane && isExilusMod(item);
    if (tab === 'exilus' && !exilus) continue;

    const polarity: ModPolarity = isArcane ? 'none' : normalizePolarity(item.mod?.polarity);
    if (polarityFilter !== 'all' && polarity !== polarityFilter) continue;

    const pMod = plannerById.get(item.id);
    const modVariant = !isArcane
      ? classifyModVariant({
          id: item.id,
          name: item.name,
          rarity: pMod?.rarity ?? item.mod?.rarity,
          hidden: pMod?.hidden,
        })
      : 'standard';
    if (modVariant === 'legacy') continue;

    const maxRank = isArcane
      ? Math.max(0, item.arcane?.maximumRank ?? 5)
      : Math.max(0, pMod?.maximumRank ?? item.mod?.fusionLimit ?? 5);
    const baseDrain = isArcane ? 0 : (item.mod?.baseDrain ?? 4);
    const isBonusSlotMod =
      !isArcane &&
      ((item.mod?.compatName ?? '').trim().toLowerCase() === 'aura' || baseDrain < 0);
    const maxDrain = isArcane ? 0 : Math.abs(Math.round(baseDrain)) + maxRank;

    const { owned, ownedHighestRank } = getItemOwnershipInfo(item.id, maxRank, isArcane, inventory);
    if (modVariant === 'flawed' && !owned) continue;
    if (tab === 'owned' && !owned) continue;
    if (tab === 'missing' && owned) continue;

    const maxLevel = pMod?.levels?.find(l => l.rank === maxRank) ?? pMod?.levels?.at(-1);
    const effectPreview = sanitizeModEffectText(
      (!en && maxLevel?.textZh) ||
        maxLevel?.text ||
        item.mod?.levelStats?.at(-1)?.stats?.join(' · ') ||
        (isArcane ? itemDetails[item.id]?.description : undefined),
    );

    if (
      trimmedQuery &&
      !searchText(
        trimmedQuery,
        item.name,
        item.zh ?? '',
        item.mod?.compatName ?? '',
        item.arcane?.category ?? '',
        effectPreview ?? '',
      )
    ) {
      continue;
    }

    const baseDisplay = en ? item.name : item.zh || item.name;
    const displayName = !isArcane
      ? appendModVariantLabel(baseDisplay, { id: item.id, name: item.name, rarity: pMod?.rarity ?? item.mod?.rarity }, en)
      : baseDisplay;
    const secondaryName = en ? item.zh || '' : item.name;
    const rarityTier = classifyModRarityTier({
      name: item.name,
      rarity: pMod?.rarity ?? item.mod?.rarity,
      slotKind: isArcane ? 'arcane' : 'main',
    });

    const alreadyEquipped = otherEquippedItemIds.has(item.id);
    const family = !isArcane ? getModExclusionFamily(item.name) : null;
    const conflictWithName = family ? otherEquippedFamilies.get(family) : undefined;
    const status: LoadoutTrayItemStatus = alreadyEquipped
      ? 'equipped'
      : conflictWithName
        ? 'conflict'
        : 'available';

    const cardImageSources = resolveLoadoutCardImageSources(item);
    entries.push({
      item,
      displayName,
      secondaryName,
      isArcane,
      isExilus: exilus,
      isBonusSlotMod,
      rarityTier,
      polarity,
      maxRank,
      maxDrain,
      cardImage: cardImageSources[0],
      cardImageFallbacks: cardImageSources.slice(1),
      ...(effectPreview ? { effectPreview } : {}),
      owned,
      ownedHighestRank,
      status,
      ...(conflictWithName ? { conflictWithName } : {}),
    });
  }

  entries.sort((a, b) => {
    if (targetSlot?.slotKind === 'exilus' && a.isExilus !== b.isExilus) {
      return a.isExilus ? -1 : 1;
    }
    if (sort === 'owned') {
      if (a.owned !== b.owned) return a.owned ? -1 : 1;
      const rDiff = RARITY_SORT_WEIGHT[b.rarityTier] - RARITY_SORT_WEIGHT[a.rarityTier];
      if (rDiff !== 0) return rDiff;
      return a.displayName.localeCompare(b.displayName);
    }
    if (sort === 'drain_asc') {
      return a.maxDrain - b.maxDrain || a.displayName.localeCompare(b.displayName);
    }
    if (sort === 'drain_desc') {
      return b.maxDrain - a.maxDrain || a.displayName.localeCompare(b.displayName);
    }
    if (sort === 'rarity') {
      return (
        RARITY_SORT_WEIGHT[b.rarityTier] - RARITY_SORT_WEIGHT[a.rarityTier] ||
        a.displayName.localeCompare(b.displayName)
      );
    }
    return a.displayName.localeCompare(b.displayName);
  });

  return {
    items: limit > 0 ? entries.slice(0, limit) : entries,
    totalMatched: entries.length,
  };
}

export type HoverLoadoutDiffItem = {
  key: string;
  labelEn: string;
  labelZh: string;
  deltaText: string;
  pctText?: string;
  tone: StatDeltaTone;
};

export type HoverLoadoutDiff = {
  modName: string;
  items: HoverLoadoutDiffItem[];
};

export function computeHoverLoadoutDiff(
  base: ResolvedBuildLoadout,
  preview: ResolvedBuildLoadout,
  modName: string,
): HoverLoadoutDiff | null {
  const b = base.statSummary;
  const p = preview.statSummary;
  if (!b || !p || b.kind !== p.kind) return null;

  const items: HoverLoadoutDiffItem[] = [];
  const pushDelta = (
    key: string,
    labelEn: string,
    labelZh: string,
    bv: number,
    pv: number,
    suffix = '',
    decimals = 0,
  ) => {
    const diff = pv - bv;
    if (Math.abs(diff) < 0.05) return;
    const sign = diff > 0 ? '+' : '';
    const pct = bv > 0 ? Math.round((diff / bv) * 1000) / 10 : null;
    items.push({
      key,
      labelEn,
      labelZh,
      deltaText: `${sign}${formatNum(diff, decimals)}${suffix}`,
      ...(pct !== null && Math.abs(pct) >= 0.1 ? { pctText: `${pct > 0 ? '+' : ''}${pct}%` } : {}),
      tone: diff > 0 ? 'positive' : 'negative',
    });
  };

  if (b.kind === 'weapon' && p.kind === 'weapon') {
    pushDelta('burst_dps', 'Burst DPS', '爆发 DPS', b.burstDpsIndex, p.burstDpsIndex);
    pushDelta('sustained_dps', 'Sustained DPS', '持续 DPS', b.sustainedDpsIndex, p.sustainedDpsIndex);
    if (b.dotDpsIndex !== undefined && p.dotDpsIndex !== undefined) {
      pushDelta('dot_dps', 'DoT DPS', '持续异常 DPS', b.dotDpsIndex, p.dotDpsIndex);
    }
    pushDelta('crit_chance', 'Crit', '暴击', b.critChancePct, p.critChancePct, '%', 1);
    pushDelta('crit_mult', 'Crit Mult', '暴伤', b.critMultiplier, p.critMultiplier, 'x', 2);
    pushDelta('status_chance', 'Status', '触发', b.statusChancePct, p.statusChancePct, '%', 1);
  } else if (b.kind === 'warframe' && p.kind === 'warframe') {
    if (b.estimatedEhp && p.estimatedEhp) {
      pushDelta('ehp', 'EHP', '等效生命', b.estimatedEhp.totalEhp, p.estimatedEhp.totalEhp);
    }
    pushDelta('strength', 'Strength', '强度', b.strengthPct, p.strengthPct, '%');
    pushDelta('duration', 'Duration', '持续', b.durationPct, p.durationPct, '%');
    pushDelta('range', 'Range', '范围', b.rangePct, p.rangePct, '%');
    pushDelta('efficiency', 'Efficiency', '效率', b.efficiencyPct, p.efficiencyPct, '%');
  }

  return items.length > 0 ? { modName, items } : null;
}

export type LoadoutComparisonRow = {
  key: string;
  labelEn: string;
  labelZh: string;
  leftDisplay: string;
  rightDisplay: string;
  deltaDisplay: string;
  winner: 'left' | 'right' | 'tie';
};

export function compareResolvedLoadouts(
  left: ResolvedBuildLoadout,
  right: ResolvedBuildLoadout,
): LoadoutComparisonRow[] {
  const rows: LoadoutComparisonRow[] = [];
  const pushNum = (
    key: string,
    labelEn: string,
    labelZh: string,
    lv: number,
    rv: number,
    suffix = '',
    decimals = 0,
    lowerIsBetter = false,
  ) => {
    const diff = rv - lv;
    const sign = diff > 0 ? '+' : '';
    const winner: 'left' | 'right' | 'tie' =
      Math.abs(diff) < 0.01
        ? 'tie'
        : lowerIsBetter
          ? diff < 0
            ? 'right'
            : 'left'
          : diff > 0
            ? 'right'
            : 'left';
    rows.push({
      key,
      labelEn,
      labelZh,
      leftDisplay: `${formatNum(lv, decimals)}${suffix}`,
      rightDisplay: `${formatNum(rv, decimals)}${suffix}`,
      deltaDisplay: Math.abs(diff) < 0.01 ? '0' : `${sign}${formatNum(diff, decimals)}${suffix}`,
      winner,
    });
  };

  if (left.statSummary?.kind === 'weapon' && right.statSummary?.kind === 'weapon') {
    const l = left.statSummary;
    const r = right.statSummary;
    pushNum('burst_dps', 'Burst DPS', '爆发 DPS', l.burstDpsIndex, r.burstDpsIndex);
    pushNum('sustained_dps', 'Sustained DPS', '持续 DPS', l.sustainedDpsIndex, r.sustainedDpsIndex);
    if (l.vsArmoredDpsIndex !== undefined && r.vsArmoredDpsIndex !== undefined) {
      pushNum('armored_dps', 'Armored DPS', '对甲 DPS', l.vsArmoredDpsIndex, r.vsArmoredDpsIndex);
    }
    if (l.dotDpsIndex !== undefined && r.dotDpsIndex !== undefined) {
      pushNum('dot_dps', 'DoT DPS', '异常 DoT', l.dotDpsIndex, r.dotDpsIndex);
    }
    pushNum('crit_chance', 'Crit Chance', '暴击几率', l.critChancePct, r.critChancePct, '%', 1);
    pushNum('crit_mult', 'Crit Mult', '暴击倍率', l.critMultiplier, r.critMultiplier, 'x', 2);
    pushNum('status_chance', 'Status Chance', '触发几率', l.statusChancePct, r.statusChancePct, '%', 1);
  } else if (left.statSummary?.kind === 'warframe' && right.statSummary?.kind === 'warframe') {
    const l = left.statSummary;
    const r = right.statSummary;
    if (l.estimatedEhp && r.estimatedEhp) {
      pushNum('ehp', 'Effective HP', '等效生命 EHP', l.estimatedEhp.totalEhp, r.estimatedEhp.totalEhp);
    }
    pushNum('strength', 'Strength', '技能强度', l.strengthPct, r.strengthPct, '%');
    pushNum('duration', 'Duration', '技能持续', l.durationPct, r.durationPct, '%');
    pushNum('range', 'Range', '技能范围', l.rangePct, r.rangePct, '%');
    pushNum('efficiency', 'Efficiency', '技能效率', l.efficiencyPct, r.efficiencyPct, '%');
  }

  pushNum('forma', 'Est. Forma', '预计 Forma', left.estimatedFormaCount, right.estimatedFormaCount, '', 0, true);
  pushNum('cap_used', 'Capacity Used', '容量消耗', left.capacityUsed, right.capacityUsed, '', 0, true);
  pushNum(
    'missing_plat',
    'Missing Cost',
    '缺卡估价',
    left.summary.estimatedMissingPlatinum,
    right.summary.estimatedMissingPlatinum,
    'p',
    0,
    true,
  );
  return rows;
}

export type ParsedOverframeUrl = {
  url: string;
  buildId: string;
  equipmentSlug: string;
  buildSlug: string;
};

export function parseOverframeUrlHint(raw: string): ParsedOverframeUrl | null {
  const m = raw.trim().match(/https?:\/\/(?:www\.)?overframe\.gg\/build\/(\d+)\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?/i);
  if (!m) return null;
  return {
    url: m[0],
    buildId: m[1],
    equipmentSlug: m[2].replace(/-/g, ' '),
    buildSlug: (m[3] ?? '').replace(/-/g, ' '),
  };
}
