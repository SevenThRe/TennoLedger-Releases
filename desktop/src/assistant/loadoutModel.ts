/**
 * Pure Overframe-style Mod Loadout Engine for TennoLedger & Ordis.
 * - Supports all 6 equipment templates (Warframe, Primary/Secondary, Melee, Companions/Sentinels 5x2,
 *   Sentinel Weapons/Claws, Archwing/Archgun/Archmelee).
 * - Exact Warframe capacity, polarity match/mismatch, Aura/Stance bonus & Forma count math.
 * - Three-state inventory reconciliation (owned_ready, owned_underleveled + Endo/Credits delta,
 *   missing_tradable vs missing_untradable with drop sources).
 * - Real Riven & Archon Shard attachment hooks.
 * - Zero-server compact share code (`TLB1:...`).
 * - Standard Warframe.market whisper builder & 1.5x overprice guard.
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import { describeShard, type ShardFrame } from '../archonModel.ts';
import { translateStaticDropLocationZh } from '../dropLocation.ts';
import type { PlannerMod } from '../modPlannerModel.ts';
import { modRankOwnership, modUpgradeCost } from '../modUpgradePlan.ts';
import type { Riven } from '../rivenModel.ts';
import { searchText } from '../searchText.ts';
import { findShardFrame } from '../shardFocus.ts';
import {
  computeConditionOverloadDamageMult,
  computeCritTierProfile,
  computeEnemyArmorMitigation,
  computeStatusProcDistribution,
  computeWarframeEhp,
  type CritTierLabel,
  type ElementalBonusEntry,
  type WarframeEhpResult,
} from './combatMathModel.ts';

export type ModPolarity =
  | 'none'
  | 'madurai'
  | 'vazarin'
  | 'naramon'
  | 'zenurik'
  | 'unairu'
  | 'penjaga'
  | 'umbra'
  | 'aura'
  | 'universal';

export type LoadoutTemplateId =
  | 'warframe'
  | 'gun'
  | 'melee'
  | 'companion'
  | 'companion_weapon'
  | 'arch';

export type LoadoutSlotKind = 'aura' | 'stance' | 'posture' | 'exilus' | 'main' | 'arcane';

export type LoadoutCatalogItem = {
  id: string;
  name: string;
  zh?: string;
  category?: string;
  prime?: boolean;
  maxRank?: number;
  image?: string;
  imageUrl?: string;
  mod?: {
    rarity?: string;
    polarity?: string;
    baseDrain?: number;
    fusionLimit?: number;
    compatName?: string;
    isExilus?: boolean;
    levelStats?: readonly { stats?: readonly string[] }[];
    levelStatsZh?: readonly { stats?: readonly string[] }[];
    cardImage?: string;
    wikiaThumbnail?: string;
  };
  arcane?: {
    maximumRank?: number;
    category?: string;
  };
};

export type LoadoutSlotDraft = {
  slotIndex: number;
  slotKind: LoadoutSlotKind;
  slotPolarity: ModPolarity;
  itemId: string | null;
  rivenId?: string | null;
  targetRank: number;
  unresolvedName?: string;
};

export type LoadoutDraft = {
  id?: string;
  title: string;
  equipmentId: string;
  equipmentName?: string;
  hasCatalystOrReactor: boolean;
  notes?: string;
  sourceLabel?: string;
  sourceUrl?: string;
  slots: LoadoutSlotDraft[];
};

export type LoadoutInventoryInput = {
  counts?: Readonly<Record<string, number>> | null;
  upgradeCountsByRank?: Readonly<Record<string, Readonly<Record<string, number>> | null>> | null;
  favorites?: readonly string[] | null;
  credits?: number | null;
  playerProfile?: {
    platinum?: number | null;
    endo?: number | null;
  } | null;
  rivens?: readonly Riven[] | null;
  archonShardFrames?: readonly ShardFrame[] | null;
} | null | undefined;

export type LoadoutOwnershipStatus =
  | 'empty'
  | 'unresolved'
  | 'owned_ready'
  | 'owned_underleveled'
  | 'missing_tradable'
  | 'missing_untradable'
  | 'unknown_inventory';

export type ResolvedLoadoutSlot = LoadoutSlotDraft & {
  name: string;
  zh?: string;
  rarity?: string;
  compatName?: string;
  modPolarity: ModPolarity;
  baseDrain: number;
  maxRank: number;
  effectiveDrain: number;
  polarityMatch: 'match' | 'mismatch' | 'neutral';
  cardImage?: string;
  cardImageFallbacks?: readonly string[];
  effectPreview?: string;
  status: LoadoutOwnershipStatus;
  ownedCount: number | null;
  ownedHighestRank: number | null;
  endoNeeded: number;
  creditsNeeded: number;
  tradable: boolean;
  marketSlug: string | null;
  estimatedPrice: number | null;
  dropHint?: string;
  favorite: boolean;
  riven?: Riven;
};

export type WarframeAbilityStatsEstimate = {
  kind: 'warframe';
  strengthPct: number;
  durationPct: number;
  rangePct: number;
  efficiencyPct: number;
  rawEfficiencyPct: number;
  archonShardBonuses: string[];
  estimatedEhp?: WarframeEhpResult;
  baseStatsKnown?: boolean;
  baseHealth?: number;
  moddedHealth?: number;
  baseShield?: number;
  moddedShield?: number;
  baseArmor?: number;
  moddedArmor?: number;
  baseEnergy?: number;
  moddedEnergy?: number;
  baseSprintSpeed?: number;
  moddedSprintSpeed?: number;
};

export type WeaponDpsEstimate = {
  kind: 'weapon';
  damageMult: number;
  multishotMult: number;
  critChancePct: number;
  critMultiplier: number;
  statusChancePct: number;
  elementalMult: number;
  fireRateMult: number;
  avgCritMult: number;
  burstDpsIndex: number;
  sustainedDpsIndex: number;
  activeElements: string[];
  critTierLabel?: CritTierLabel;
  guaranteedCritTier?: number;
  nextTierCritChancePct?: number;
  procsPerSecond?: number;
  vsArmoredDpsIndex?: number;
  conditionOverloadActive?: boolean;
  baseStatsKnown?: boolean;
  baseTotalDamage?: number;
  moddedTotalDamage?: number;
  baseCritChancePct?: number;
  baseCritMultiplier?: number;
  baseStatusChancePct?: number;
  baseFireRate?: number;
  moddedFireRate?: number;
  baseMagazineSize?: number;
  moddedMagazineSize?: number;
  baseReloadTime?: number;
  moddedReloadTime?: number;
  baseRange?: number;
  moddedRange?: number;
};

export type LoadoutStatSummary = WarframeAbilityStatsEstimate | WeaponDpsEstimate;

export type ResolvedBuildLoadout = {
  draft: LoadoutDraft;
  templateId: LoadoutTemplateId;
  equipment: {
    id: string;
    name: string;
    zh?: string;
    category: string;
    image?: string;
    imageUrl?: string;
    baseStats?: Readonly<Record<string, number>>;
  };
  inventoryKnown: boolean;
  capacityBase: number;
  capacityBonus: number;
  capacityTotal: number;
  capacityUsed: number;
  capacityRemaining: number;
  estimatedFormaCount: number;
  conflicts: string[];
  slots: ResolvedLoadoutSlot[];
  summary: {
    totalEquipped: number;
    ownedReadyCount: number;
    underleveledCount: number;
    missingTradableCount: number;
    missingUntradableCount: number;
    unresolvedCount: number;
    totalEndoNeeded: number;
    totalCreditsNeeded: number;
    estimatedMissingPlatinum: number;
    playerPlatinum: number | null;
    platinumSufficient: boolean | null;
  };
  archonShardFrame?: ShardFrame;
  statSummary?: LoadoutStatSummary;
};

export type RawBuildProposalSlotInput = {
  name?: string;
  itemId?: string;
  rank?: number;
  slotPolarity?: ModPolarity;
  rivenId?: string;
};

export type RawBuildProposalInput = {
  equipmentId?: string;
  equipmentQuery?: string;
  title?: string;
  sourceLabel?: string;
  sourceUrl?: string;
  notes?: string;
  hasCatalystOrReactor?: boolean;
  auraOrStance?: RawBuildProposalSlotInput;
  exilus?: RawBuildProposalSlotInput;
  mods: readonly RawBuildProposalSlotInput[];
  arcanes?: readonly { name?: string; itemId?: string; rank?: number }[];
};

export type LiveSellerOffer = {
  orderId: string;
  ingameName: string;
  platinum: number;
  quantity: number;
  rank?: number;
  status: 'ingame' | 'online' | 'offline';
  whisper: string;
};

export type MissingPurchaseItemPlan = {
  itemId: string;
  nameEn: string;
  nameZh: string;
  slug: string;
  category: 'mod' | 'arcane';
  targetRank: number;
  maxRank: number;
  rankMode: 'r0' | 'max';
  referencePrice: number | null;
  offers: LiveSellerOffer[];
  selectedOfferIndex: number;
  overpriced: boolean;
  overpriceRatio: number | null;
  ownedNow: boolean;
  error?: string;
};

const VALID_POLARITIES = new Set<ModPolarity>([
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
]);

export function normalizePolarity(raw: string | undefined | null): ModPolarity {
  if (!raw) return 'none';
  const lower = raw.trim().toLowerCase();
  if (lower === 'v' || lower === 'attack') return 'madurai';
  if (lower === 'd' || lower === 'defense') return 'vazarin';
  if (lower === '-' || lower === 'dash' || lower === 'tactic') return 'naramon';
  if (lower === '=' || lower === 'scratch' || lower === 'ability') return 'zenurik';
  if (lower === 'r' || lower === 'ward') return 'unairu';
  if (lower === 'y' || lower === 'precept') return 'penjaga';
  if (lower === 'u' || lower === 'umbral') return 'umbra';
  if (VALID_POLARITIES.has(lower as ModPolarity)) return lower as ModPolarity;
  return 'none';
}

export function resolveTemplateForCategory(category: string | undefined, itemName = ''): LoadoutTemplateId {
  const cat = (category ?? '').trim().toLowerCase();
  if (cat === 'warframe') return 'warframe';
  if (cat === 'melee') return 'melee';
  if (cat === 'sentinel' || cat === 'pet' || cat === 'necramech') return 'companion';
  if (cat === 'sentinelweapon') return 'companion_weapon';
  if (
    cat === 'archwing' ||
    cat === 'archgun' ||
    cat === 'archmelee' ||
    cat === 'k-drive' ||
    cat === 'plexus'
  ) {
    return 'arch';
  }
  if (/claws|利爪/i.test(itemName)) return 'companion_weapon';
  return 'gun';
}

export function createBlankSlotsForTemplate(
  templateId: LoadoutTemplateId,
  isBeastClaw = false,
): LoadoutSlotDraft[] {
  const slots: LoadoutSlotDraft[] = [];
  let idx = 0;

  if (templateId === 'warframe') {
    slots.push({ slotIndex: idx++, slotKind: 'aura', slotPolarity: 'none', itemId: null, targetRank: 5 });
    slots.push({ slotIndex: idx++, slotKind: 'exilus', slotPolarity: 'none', itemId: null, targetRank: 5 });
    for (let i = 0; i < 8; i++) {
      slots.push({ slotIndex: idx++, slotKind: 'main', slotPolarity: 'none', itemId: null, targetRank: 0 });
    }
    slots.push({ slotIndex: idx++, slotKind: 'arcane', slotPolarity: 'none', itemId: null, targetRank: 5 });
    slots.push({ slotIndex: idx++, slotKind: 'arcane', slotPolarity: 'none', itemId: null, targetRank: 5 });
    return slots;
  }

  if (templateId === 'melee') {
    slots.push({ slotIndex: idx++, slotKind: 'stance', slotPolarity: 'none', itemId: null, targetRank: 3 });
    slots.push({ slotIndex: idx++, slotKind: 'exilus', slotPolarity: 'none', itemId: null, targetRank: 3 });
    for (let i = 0; i < 8; i++) {
      slots.push({ slotIndex: idx++, slotKind: 'main', slotPolarity: 'none', itemId: null, targetRank: 0 });
    }
    slots.push({ slotIndex: idx++, slotKind: 'arcane', slotPolarity: 'none', itemId: null, targetRank: 5 });
    return slots;
  }

  if (templateId === 'gun') {
    slots.push({ slotIndex: idx++, slotKind: 'exilus', slotPolarity: 'none', itemId: null, targetRank: 5 });
    for (let i = 0; i < 8; i++) {
      slots.push({ slotIndex: idx++, slotKind: 'main', slotPolarity: 'none', itemId: null, targetRank: 0 });
    }
    slots.push({ slotIndex: idx++, slotKind: 'arcane', slotPolarity: 'none', itemId: null, targetRank: 5 });
    return slots;
  }

  if (templateId === 'companion') {
    for (let i = 0; i < 10; i++) {
      slots.push({ slotIndex: idx++, slotKind: 'main', slotPolarity: 'none', itemId: null, targetRank: 0 });
    }
    return slots;
  }

  if (templateId === 'companion_weapon') {
    if (isBeastClaw) {
      slots.push({ slotIndex: idx++, slotKind: 'posture', slotPolarity: 'none', itemId: null, targetRank: 3 });
    }
    for (let i = 0; i < 8; i++) {
      slots.push({ slotIndex: idx++, slotKind: 'main', slotPolarity: 'none', itemId: null, targetRank: 0 });
    }
    return slots;
  }

  // archwing / archgun / archmelee
  for (let i = 0; i < 8; i++) {
    slots.push({ slotIndex: idx++, slotKind: 'main', slotPolarity: 'none', itemId: null, targetRank: 0 });
  }
  return slots;
}

export function computeSlotDrain(params: {
  slotKind: LoadoutSlotKind;
  slotPolarity: ModPolarity;
  modPolarity: ModPolarity;
  baseDrain: number;
  rank: number;
}): { effectiveDrain: number; match: 'match' | 'mismatch' | 'neutral' } {
  const { slotKind, slotPolarity, modPolarity, baseDrain, rank } = params;
  if (slotKind === 'arcane') {
    return { effectiveDrain: 0, match: 'neutral' };
  }
  const isBonusSlot = slotKind === 'aura' || slotKind === 'stance' || slotKind === 'posture';
  const absBase = isBonusSlot ? Math.abs(Math.round(baseDrain)) : Math.max(0, Math.round(baseDrain));
  const raw = Math.max(0, absBase + Math.max(0, Math.round(rank)));

  if (slotPolarity === 'none' || modPolarity === 'none') {
    return { effectiveDrain: raw, match: 'neutral' };
  }

  const matches =
    slotPolarity === modPolarity ||
    slotPolarity === 'universal' ||
    (isBonusSlot && slotPolarity === 'aura') ||
    (slotKind === 'aura' && modPolarity === 'aura');

  if (matches) {
    return {
      effectiveDrain: isBonusSlot ? raw * 2 : Math.ceil(raw / 2),
      match: 'match',
    };
  }
  return {
    effectiveDrain: isBonusSlot ? Math.floor(raw * 0.8) : Math.round(raw * 1.25),
    match: 'mismatch',
  };
}

const EXILUS_MOD_NAMES = new Set<string>([
  'acrobat',
  'aerial ace',
  'aero vantage',
  'agility drift',
  'air recon',
  "amar's anguish",
  'ammo drum',
  'anti-grav array',
  'antitoxin',
  'armored acrobatics',
  'arrow mutation',
  'aviator',
  'battering maneuver',
  "boreal's anguish",
  'broad eye',
  'cautious shot',
  'coaction drift',
  "condition's perfection",
  'controlled slide',
  'cunning drift',
  'diamond skin',
  "discipline's merit",
  'dispatch overdrive',
  "dreamer's wrath",
  'eagle eye',
  'eject magazine',
  'endurance drift',
  'enemy sense',
  'energizing shot',
  'escape velocity',
  'fatal acceleration',
  'firewalker',
  'flame repellent',
  'focused acceleration',
  'focused defense',
  'fomorian accelerant',
  'gale kick',
  'galvanized acceleration',
  'handspring',
  'hawk eye',
  'heavy impact',
  'hush',
  'hysterical assault',
  'ice spring',
  'insulation',
  'intruder',
  'ironclad flight',
  "kavat's grace",
  'kinetic diversion',
  'lethal momentum',
  'lightning dash',
  'lightning rod',
  'lock and load',
  'maglev',
  "master's edge",
  'master thief',
  "mentor's legacy",
  "mesa's waltz",
  'mobilize',
  'motus signal',
  "nira's anguish",
  "opportunity's reach",
  'overview',
  'pain threshold',
  'parry',
  'patagium',
  'peculiar audience',
  'peculiar bloom',
  'peculiar growth',
  'piercing step',
  'pistol ammo mutation',
  'power drift',
  'preparation',
  'primed arrow mutation',
  'primed pistol ammo mutation',
  'primed rifle ammo mutation',
  'primed shotgun ammo mutation',
  'primed sniper ammo mutation',
  'primed sure footed',
  'proton pulse',
  'reflex draw',
  'rending turn',
  'retribution',
  'rifle ammo mutation',
  'ruinous extension',
  'rush',
  'shell compression',
  'shock absorbers',
  'shotgun ammo mutation',
  'silent battery',
  'sinister reach',
  'sniper ammo mutation',
  'soft hands',
  'speed drift',
  'spring-loaded broadhead',
  'stabilizer',
  'steady hands',
  'stealth drift',
  'streamlined form',
  'suppress',
  'sure footed',
  'tactical reload',
  'target acquired',
  'terminal velocity',
  "thief's wit",
  'toxic flight',
  'trick mag',
  'twitch',
  'vigilante pursuit',
  'vigilante supplies',
  'warm coat',
  'whirlwind',
]);

export function isExilusMod(item: Pick<LoadoutCatalogItem, 'id' | 'name' | 'mod'>): boolean {
  if (item.mod?.isExilus === true) return true;
  if (item.mod?.isExilus === false) return false;
  const name = (item.name ?? '').trim().toLowerCase().replace(/[’`]/g, "'");
  if (EXILUS_MOD_NAMES.has(name)) return true;
  if ((item.mod?.compatName ?? '').trim().toLowerCase() === 'tennokai') return true;
  const id = item.id ?? '';
  if (/Exilus|OrokinChallengeMod|AmmoMutation|ParkourTwoMod|EmpoweredHeavyMelee|Tennokai/i.test(id)) return true;
  return false;
}

const PRIMARY_SHOTGUN_FAMILIES = new Set<string>([
  'arca plasmor',
  'astilla',
  'bassocyst',
  'boar',
  'bubonico',
  'cedo',
  'convectrix',
  'corinth',
  'drakgoon',
  'exergis',
  'felarx',
  'hek',
  'kohm',
  'phage',
  'phantasma',
  'rauta',
  'sobek',
  'steflos',
  'strun',
  'tigris',
]);

const PRIMARY_BOW_FAMILIES = new Set<string>([
  'attica',
  'bramma',
  'cernos',
  'cinta',
  'daikyu',
  'dread',
  'evensong',
  'lenz',
  'nagantaka',
  'nataruk',
  'nunchasa',
  'paris',
  'zhuge',
]);

const PRIMARY_SNIPER_FAMILIES = new Set<string>([
  'komorex',
  'lanka',
  'perigale',
  'rubico',
  'snipetron',
  'sporothrix',
  'vectis',
  'vulkar',
]);

const WEAPON_VARIANT_TOKEN_RE =
  /(?:^|\s)(?:prime|kuva|tenet|prisma|vandal|wraith|coda|incarnon|dex|vaykor|telos|synoid|secura|rakta|sancti|mara|mutalist|carmine|ceti|proboscis)(?=\s|$)/gi;

export function classifyPrimaryWeaponSubtype(
  equipment: Pick<LoadoutCatalogItem, 'name'> & { id?: string },
): 'shotgun' | 'bow' | 'sniper' | 'rifle' {
  const id = equipment.id ?? '';
  const normalizedBase = (equipment.name ?? '')
    .toLowerCase()
    .replace(/\bmk1-/g, '')
    .replace(WEAPON_VARIANT_TOKEN_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (PRIMARY_SHOTGUN_FAMILIES.has(normalizedBase) || /shotgun/i.test(id) || /\bshotgun\b/i.test(normalizedBase)) {
    return 'shotgun';
  }
  if (PRIMARY_BOW_FAMILIES.has(normalizedBase) || /\/bows\//i.test(id)) {
    return 'bow';
  }
  if (PRIMARY_SNIPER_FAMILIES.has(normalizedBase) || /sniper/i.test(id)) {
    return 'sniper';
  }
  return 'rifle';
}

const MELEE_WEAPON_CLASS_COMPATS = new Set([
  'assault saw',
  'bayonet',
  'blade and whip',
  'claws',
  'daggers',
  'dual daggers',
  'dual nikanas',
  'dual swords',
  'fists',
  'glaives',
  'gunblade',
  'hammers',
  'heavy blade',
  'heavy scythe',
  'machetes',
  'nikanas',
  'nunchaku',
  'polearms',
  'rapiers',
  'scythes',
  'sparring',
  'staves',
  'sword and shield',
  'swords',
  'tonfas',
  'two-handed nikana',
  'warfans',
  'whips',
  // Singular / legacy aliases
  'stance',
  'sword',
  'nikana',
  'glaive',
]);

const NON_EQUIPPABLE_MOD_ID_RE =
  /\/Lotus\/Upgrades\/Focus\/|\/Lotus\/Upgrades\/Mods\/Randomized\/|InnateDamageRandomMod/i;

export function isNonEquippableCatalogMod(modItem: Pick<LoadoutCatalogItem, 'id' | 'mod'>): boolean {
  const id = modItem.id ?? '';
  if (NON_EQUIPPABLE_MOD_ID_RE.test(id)) return true;
  if (/SetMod$/i.test(id) && !modItem.mod?.rarity && !modItem.mod?.polarity) return true;
  return false;
}

export function isModCompatibleWithEquipment(
  modItem: LoadoutCatalogItem,
  equipment: Pick<LoadoutCatalogItem, 'name' | 'zh' | 'category'> & { id?: string },
  slotKind: LoadoutSlotKind,
): boolean {
  if (slotKind === 'arcane') {
    if ((modItem.category ?? '').toLowerCase() !== 'arcane') return false;
    const eqCat = (equipment.category ?? '').toLowerCase();
    const arcCat = (modItem.arcane?.category ?? '').toLowerCase();
    if (!arcCat) return true;
    if (eqCat === 'warframe') {
      return arcCat.includes('warframe') || !/(primary|secondary|melee|zaw|kitgun|amp|operator|bow|shotgun)/i.test(arcCat);
    }
    if (eqCat === 'primary') return arcCat.includes('primary') || arcCat.includes('bow') || arcCat.includes('shotgun');
    if (eqCat === 'secondary') return arcCat.includes('secondary') || arcCat.includes('kitgun');
    if (eqCat === 'melee') return arcCat.includes('melee') || arcCat.includes('zaw');
    return true;
  }

  if ((modItem.category ?? '').toLowerCase() !== 'mod') return false;
  if (isNonEquippableCatalogMod(modItem)) return false;

  const eqCat = (equipment.category ?? '').toLowerCase();
  if (/\/Lotus\/Upgrades\/Mods\/Railjack\//i.test(modItem.id ?? '') && eqCat !== 'plexus') {
    return false;
  }

  const compat = (modItem.mod?.compatName ?? '').trim().toLowerCase();
  const baseDrain = modItem.mod?.baseDrain;
  const hasNegativeDrain = typeof baseDrain === 'number' && Number.isFinite(baseDrain) && baseDrain < 0;
  const modPolarity = normalizePolarity(modItem.mod?.polarity);

  if (slotKind === 'aura') return compat === 'aura';
  if (compat === 'aura') return false;

  if (slotKind === 'stance') {
    if (eqCat !== 'melee' || !hasNegativeDrain) return false;
    if (compat === 'claws' && modPolarity === 'penjaga') return false;
    return compat === 'melee' || MELEE_WEAPON_CLASS_COMPATS.has(compat);
  }

  if (slotKind === 'posture') {
    if (!hasNegativeDrain) return false;
    return compat === 'claws' || compat === 'posture';
  }

  if (slotKind === 'exilus' && !isExilusMod(modItem)) return false;

  if (!compat) return false;
  if (compat === 'any') return true;

  const eqNameLower = equipment.name.toLowerCase();
  const eqBaseLower = eqNameLower.replace(/\s+(prime|umbra)$/i, '').trim();

  if (compat === eqNameLower || compat === eqBaseLower) return true;

  if (eqCat === 'warframe') {
    return compat === 'warframe';
  }
  if (eqCat === 'primary') {
    if (compat === 'primary') return true;
    const subtype = classifyPrimaryWeaponSubtype(equipment);
    if (compat === 'shotgun') return subtype === 'shotgun';
    if (compat === 'bow') return subtype === 'bow';
    if (compat === 'sniper') return subtype === 'sniper';
    if (['rifle', 'assault rifle', 'launcher', 'beam'].includes(compat)) {
      return subtype !== 'shotgun';
    }
    return false;
  }
  if (eqCat === 'secondary') {
    return ['secondary', 'pistol', 'tome', 'dual pistols'].includes(compat);
  }
  if (eqCat === 'melee') {
    if (hasNegativeDrain) return false;
    if (compat === 'claws') return false;
    return compat === 'melee' || compat === 'thrown melee' || MELEE_WEAPON_CLASS_COMPATS.has(compat);
  }
  if (eqCat === 'sentinel') {
    return ['companion', 'robotic', 'sentinel'].includes(compat);
  }
  if (eqCat === 'pet') {
    return ['companion', 'beast', 'kubrow', 'kavat', 'vulpaphyla', 'predasite', 'moa', 'hound', 'robotic'].includes(compat);
  }
  if (eqCat === 'sentinelweapon') {
    if (hasNegativeDrain) return false;
    return ['claws', 'rifle', 'shotgun', 'pistol', 'melee', 'primary', 'companion'].includes(compat);
  }
  if (eqCat === 'archwing') return compat === 'archwing';
  if (eqCat === 'archgun') return compat === 'archgun';
  if (eqCat === 'archmelee') return compat === 'archmelee';
  if (eqCat === 'necramech') return compat === 'necramech';
  if (eqCat === 'k-drive') return compat === 'k-drive' || compat === 'kdrive';
  if (eqCat === 'plexus') return compat === 'plexus' || compat === 'railjack';
  if (eqCat === 'amp') return compat === 'amp';
  return true;
}

const EXPLICIT_MOD_EXCLUSION_FAMILIES: Readonly<Record<string, string>> = {
  'galvanized chamber': 'split_chamber',
  'galvanized hell': 'hells_chamber',
  'galvanized diffusion': 'barrel_diffusion',
  'sacrificial pressure': 'pressure_point',
  'sacrificial steel': 'true_steel',
  'galvanized steel': 'true_steel',
  'steel fiber': 'fiber',
  'umbral fiber': 'fiber',
  'berserker fury': 'fury',
  'precision intensify': 'intensify',
  'critical delay': 'point_strike',
  'critical deceleration': 'blunderbuss',
  'creeping bullseye': 'pistol_gambit',
};

const BASE_MOD_EXCLUSION_FAMILIES: Readonly<Record<string, string>> = {
  serration: 'serration',
  'split chamber': 'split_chamber',
  'point blank': 'point_blank',
  'point strike': 'point_strike',
  blunderbuss: 'blunderbuss',
  "hell's chamber": 'hells_chamber',
  'hells chamber': 'hells_chamber',
  'barrel diffusion': 'barrel_diffusion',
  'hornet strike': 'hornet_strike',
  'pressure point': 'pressure_point',
  'true steel': 'true_steel',
  reach: 'reach',
  fury: 'fury',
  'target cracker': 'target_cracker',
  'pistol gambit': 'pistol_gambit',
  'heated charge': 'heated_charge',
  'cryo rounds': 'cryo_rounds',
  'infected clip': 'infected_clip',
  'fever strike': 'fever_strike',
  'north wind': 'north_wind',
  'molten impact': 'molten_impact',
  'shocking touch': 'shocking_touch',
  flow: 'flow',
  continuity: 'continuity',
  vitality: 'vitality',
  intensify: 'intensify',
  stretch: 'stretch',
  fiber: 'fiber',
  'steel fiber': 'fiber',
  'fast deflection': 'fast_deflection',
  adaptation: 'adaptation',
  'sure footed': 'sure_footed',
  vigor: 'vigor',
  'animal instinct': 'animal_instinct',
  'pack leader': 'pack_leader',
  regen: 'regen',
  firestorm: 'firestorm',
  fulmination: 'fulmination',
  'organ shatter': 'organ_shatter',
  ravage: 'ravage',
  redirection: 'redirection',
  shred: 'shred',
  'charged shell': 'charged_shell',
  'chilling grasp': 'chilling_grasp',
  convulsion: 'convulsion',
  'deep freeze': 'deep_freeze',
};

const MOD_VARIANT_PREFIX_RE =
  /^(?:primed|umbral|archon|galvanized|amalgam|sacrificial|flawed)\s+/i;

export function getModExclusionFamily(nameEn: string): string | null {
  if (!nameEn || typeof nameEn !== 'string') return null;
  const normalized = nameEn
    .trim()
    .toLowerCase()
    .replace(/[’'`]/g, "'")
    .replace(/\s+/g, ' ');
  if (!normalized) return null;

  const explicit = EXPLICIT_MOD_EXCLUSION_FAMILIES[normalized];
  if (explicit) return explicit;

  const stripped = normalized.replace(MOD_VARIANT_PREFIX_RE, '').trim();
  return BASE_MOD_EXCLUSION_FAMILIES[stripped] ?? null;
}

export type ConflictCheckSlot = {
  slotKind?: LoadoutSlotKind;
  itemId?: string | null;
  name: string;
  zh?: string;
  compatName?: string;
};

export type ConflictCheckEquipment = {
  name: string;
  zh?: string;
  category?: string;
};

const GENERIC_WARFRAME_COMPAT = new Set(['warframe', 'aura', 'any', 'exilus']);

export function detectLoadoutConflicts(
  slots: readonly ConflictCheckSlot[],
  equipment: ConflictCheckEquipment,
  en = false,
): string[] {
  const conflicts: string[] = [];
  const seenItemKeys = new Map<string, string>();
  const seenFamilies = new Map<string, { label: string; itemKey: string }>();
  const emittedFamilyPairs = new Set<string>();

  const eqCat = (equipment.category ?? '').trim().toLowerCase();
  const eqNameLower = (equipment.name ?? '').trim().toLowerCase();
  const eqBaseLower = eqNameLower.replace(/\s+(prime|umbra)$/i, '').trim();
  const eqZhLower = (equipment.zh ?? '').trim().toLowerCase();
  const eqLabel = en ? equipment.name : equipment.zh || equipment.name;

  for (const slot of slots) {
    const rawName = (slot.name ?? '').trim();
    if (!rawName && !slot.itemId) continue;

    const label = en ? rawName || slot.itemId || '' : slot.zh || rawName || slot.itemId || '';
    const itemKey = (slot.itemId?.trim() || rawName).toLowerCase();

    if (itemKey) {
      const existing = seenItemKeys.get(itemKey);
      if (existing) {
        conflicts.push(
          en
            ? `Duplicate card equipped: "${label}" cannot be installed in multiple slots.`
            : `重复卡片冲突：「${label}」不能在多个槽位重复装备。`,
        );
      } else {
        seenItemKeys.set(itemKey, label);
      }
    }

    if (slot.slotKind !== 'arcane' && rawName) {
      const family = getModExclusionFamily(rawName);
      if (family) {
        const prev = seenFamilies.get(family);
        if (prev && prev.itemKey !== itemKey) {
          const pairKey = [prev.itemKey, itemKey].sort().join('|');
          if (!emittedFamilyPairs.has(pairKey)) {
            emittedFamilyPairs.add(pairKey);
            conflicts.push(
              en
                ? `Mutually exclusive mods: "${prev.label}" and "${label}" cannot be equipped together.`
                : `同类互斥卡冲突：「${prev.label}」与「${label}」不能同时装备。`,
            );
          }
        } else if (!prev) {
          seenFamilies.set(family, { label, itemKey });
        }
      }
    }

    if (eqCat === 'warframe' && slot.slotKind !== 'arcane' && slot.compatName) {
      const compat = slot.compatName.trim();
      const compatLower = compat.toLowerCase();
      if (compatLower && !GENERIC_WARFRAME_COMPAT.has(compatLower)) {
        const compatBase = compatLower.replace(/\s+(prime|umbra)$/i, '').trim();
        const matchesFrame =
          compatLower === eqNameLower ||
          compatLower === eqBaseLower ||
          compatBase === eqBaseLower ||
          (Boolean(eqZhLower) && compatLower === eqZhLower);
        if (!matchesFrame) {
          conflicts.push(
            en
              ? `Warframe Augment mismatch: "${label}" is exclusive to ${compat}, incompatible with ${eqLabel}.`
              : `战甲专属/集团卡不匹配：「${label}」仅限 ${compat} 使用，与当前战甲「${eqLabel}」不符。`,
          );
        }
      }
    }
  }

  return conflicts;
}

const RANK40_EQUIPMENT_RE =
  /\b(kuva|tenet|coda|paracesis|necramech|voidrig|bonewidow)\b|赤毒|信条|科达|心智之殁|殁世机甲|虚空锐将|骨寡妇/i;

export function isRank40Equipment(equipment: {
  name?: string;
  zh?: string;
  category?: string;
  maxRank?: number;
}): boolean {
  if (equipment.maxRank === 40) return true;
  if ((equipment.category ?? '').trim().toLowerCase() === 'necramech') return true;
  const combined = `${equipment.name ?? ''} ${equipment.zh ?? ''} ${equipment.category ?? ''}`;
  return RANK40_EQUIPMENT_RE.test(combined);
}

function findBestCatalogMatch(
  catalog: readonly LoadoutCatalogItem[],
  queryOrId: { itemId?: string; name?: string },
  allowedCategories?: ReadonlySet<string>,
): LoadoutCatalogItem | undefined {
  const pool = allowedCategories
    ? catalog.filter(c => c.category && allowedCategories.has(c.category.toLowerCase()))
    : catalog;
  if (queryOrId.itemId) {
    const exact = pool.find(c => c.id === queryOrId.itemId);
    if (exact) return exact;
  }
  const raw = (queryOrId.name ?? '').trim();
  if (!raw) return undefined;
  const lower = raw.toLowerCase();

  const exactHit = pool.find(
    c =>
      c.name.toLowerCase() === lower ||
      (c.zh && c.zh.toLowerCase() === lower) ||
      c.id.toLowerCase() === lower,
  );
  if (exactHit) return exactHit;

  const fuzzy = pool.filter(c => searchText(raw, c.name, c.zh ?? ''));
  if (fuzzy.length === 0) return undefined;
  return fuzzy.sort((a, b) => a.name.length - b.name.length)[0];
}

const EQUIPMENT_CATEGORIES = new Set([
  'warframe',
  'primary',
  'secondary',
  'melee',
  'sentinel',
  'pet',
  'sentinelweapon',
  'archwing',
  'archgun',
  'archmelee',
  'necramech',
  'amp',
  'k-drive',
  'plexus',
]);

export function resolveProposalToDraft(
  catalog: readonly LoadoutCatalogItem[],
  proposal: RawBuildProposalInput,
): { draft: LoadoutDraft; matchedEquipment?: LoadoutCatalogItem } {
  const equipment = findBestCatalogMatch(
    catalog,
    { itemId: proposal.equipmentId, name: proposal.equipmentQuery },
    EQUIPMENT_CATEGORIES,
  );
  const templateId = resolveTemplateForCategory(
    equipment?.category,
    equipment?.name ?? proposal.equipmentQuery ?? '',
  );
  const isBeastClaw = /claws|利爪/i.test(equipment?.name ?? proposal.equipmentQuery ?? '');
  const slots = createBlankSlotsForTemplate(templateId, isBeastClaw);
  const modCats = new Set(['mod']);
  const arcaneCats = new Set(['arcane']);

  const fillSlot = (
    slot: LoadoutSlotDraft | undefined,
    spec: RawBuildProposalSlotInput | undefined,
    cats: ReadonlySet<string>,
  ) => {
    if (!slot || !spec) return;
    if (spec.slotPolarity) slot.slotPolarity = normalizePolarity(spec.slotPolarity);
    if (typeof spec.rivenId === 'string' && spec.rivenId.trim()) {
      slot.rivenId = spec.rivenId.trim();
      slot.itemId = null;
      if (spec.name?.trim()) {
        slot.unresolvedName = spec.name.trim();
      }
      slot.targetRank =
        typeof spec.rank === 'number' && Number.isFinite(spec.rank)
          ? Math.max(0, Math.min(8, Math.round(spec.rank)))
          : 8;
      return;
    }
    const hit = findBestCatalogMatch(catalog, spec, cats);
    if (hit) {
      slot.itemId = hit.id;
      const maxR =
        (hit.category ?? '').toLowerCase() === 'arcane'
          ? (hit.arcane?.maximumRank ?? 5)
          : (hit.mod?.fusionLimit ?? 5);
      slot.targetRank =
        typeof spec.rank === 'number' && Number.isFinite(spec.rank)
          ? Math.max(0, Math.min(maxR, Math.round(spec.rank)))
          : maxR;
    } else if (spec.name?.trim()) {
      slot.unresolvedName = spec.name.trim();
    }
  };

  if (proposal.auraOrStance) {
    const bonusSlot = slots.find(
      s => s.slotKind === 'aura' || s.slotKind === 'stance' || s.slotKind === 'posture',
    );
    fillSlot(bonusSlot, proposal.auraOrStance, modCats);
  }
  if (proposal.exilus) {
    fillSlot(slots.find(s => s.slotKind === 'exilus'), proposal.exilus, modCats);
  }

  const mainSlots = slots.filter(s => s.slotKind === 'main');
  for (let i = 0; i < Math.min(mainSlots.length, proposal.mods.length); i++) {
    fillSlot(mainSlots[i], proposal.mods[i], modCats);
  }

  const arcaneSlots = slots.filter(s => s.slotKind === 'arcane');
  for (let i = 0; i < Math.min(arcaneSlots.length, (proposal.arcanes ?? []).length); i++) {
    fillSlot(arcaneSlots[i], proposal.arcanes![i], arcaneCats);
  }

  const eqLabel = equipment ? equipment.zh || equipment.name : proposal.equipmentQuery?.trim() || 'Unknown';
  return {
    draft: {
      title: proposal.title?.trim() || `${eqLabel} 配卡方案`,
      equipmentId: equipment?.id ?? proposal.equipmentId ?? '',
      equipmentName: eqLabel,
      hasCatalystOrReactor: proposal.hasCatalystOrReactor !== false,
      ...(proposal.notes?.trim() ? { notes: proposal.notes.trim() } : {}),
      ...(proposal.sourceLabel?.trim() ? { sourceLabel: proposal.sourceLabel.trim() } : {}),
      ...(proposal.sourceUrl?.trim() ? { sourceUrl: proposal.sourceUrl.trim() } : {}),
      slots,
    },
    matchedEquipment: equipment,
  };
}

export type LoadoutItemDetailEntry = {
  description?: string;
  passive?: string;
  abilities?: readonly { name: string; description: string }[];
  stats?: Readonly<Record<string, number>>;
  drops?: readonly { location: string; chance?: number }[];
};

export function sanitizeModEffectText(raw: string | undefined): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const cleaned = raw
    .replace(/<LINE_SEPARATOR>/gi, ' · ')
    .replace(/<[^>]+>/g, '')
    .replace(/\\r\\n|\\n|\r\n|\n/g, ' · ')
    .replace(/\s*·\s*(?:·\s*)+/g, ' · ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^(?:\s*·\s*)+|(?:\s*·\s*)+$/g, '')
    .trim();
  return cleaned || undefined;
}

export function resolveRivenKey(riven: Pick<Riven, 'id'>, fallbackIndex: number): string {
  return riven.id?.trim() ? riven.id : `riven-${fallbackIndex}`;
}

export function resolveBuildLoadout(params: {
  draft: LoadoutDraft;
  catalog: readonly LoadoutCatalogItem[];
  plannerMods?: readonly PlannerMod[];
  tradableSlugs?: Readonly<Record<string, string>>;
  marketPrices?: Readonly<Record<string, number>>;
  itemDetails?: Readonly<Record<string, LoadoutItemDetailEntry>>;
  inventory?: LoadoutInventoryInput;
  en?: boolean;
  translateDropLocation?: (location: string) => string;
}): ResolvedBuildLoadout {
  const {
    draft,
    catalog,
    plannerMods = [],
    tradableSlugs = {},
    marketPrices = {},
    itemDetails = {},
    inventory,
    en = false,
    translateDropLocation,
  } = params;

  const formatDropLocation = (loc: string): string => {
    if (translateDropLocation) return translateDropLocation(loc);
    return en ? loc : translateStaticDropLocationZh(loc);
  };

  const byId = new Map(catalog.map(item => [item.id, item]));
  const plannerById = new Map(plannerMods.map(m => [m.id, m]));
  const favoriteSet = new Set(inventory?.favorites ?? []);
  const rivenById = new Map((inventory?.rivens ?? []).map((r, idx) => [resolveRivenKey(r, idx), r]));

  const eqItem = byId.get(draft.equipmentId);
  const eqName = eqItem?.name ?? draft.equipmentName ?? draft.equipmentId;
  const eqCat = eqItem?.category ?? 'warframe';
  const templateId = resolveTemplateForCategory(eqCat, eqName);

  const inventoryKnown = Boolean(inventory && (inventory.upgradeCountsByRank != null || inventory.counts != null));

  let capacityBonus = 0;
  let capacityUsed = 0;
  let ownedReadyCount = 0;
  let underleveledCount = 0;
  let missingTradableCount = 0;
  let missingUntradableCount = 0;
  let unresolvedCount = 0;
  let totalEquipped = 0;
  let totalEndoNeeded = 0;
  let totalCreditsNeeded = 0;
  let estimatedMissingPlatinum = 0;

  const resolvedSlots: ResolvedLoadoutSlot[] = draft.slots.map(slot => {
    // Bound real Riven from player stash
    if (slot.rivenId && rivenById.has(slot.rivenId)) {
      const riven = rivenById.get(slot.rivenId)!;
      totalEquipped += 1;
      ownedReadyCount += 1;
      const modPol = normalizePolarity(riven.polarity);
      const drain = computeSlotDrain({
        slotKind: slot.slotKind,
        slotPolarity: slot.slotPolarity,
        modPolarity: modPol,
        baseDrain: 10,
        rank: riven.rank,
      });
      capacityUsed += drain.effectiveDrain;
      return {
        ...slot,
        name: `${riven.weaponName} ${riven.name}`,
        zh: `${riven.weaponName} ${riven.name}`,
        rarity: 'Riven',
        modPolarity: modPol,
        baseDrain: 10,
        maxRank: 8,
        effectiveDrain: drain.effectiveDrain,
        polarityMatch: drain.match,
        status: 'owned_ready',
        ownedCount: 1,
        ownedHighestRank: riven.rank,
        endoNeeded: 0,
        creditsNeeded: 0,
        tradable: true,
        marketSlug: null,
        estimatedPrice: null,
        favorite: false,
        riven,
      };
    }

    if (!slot.itemId) {
      if (slot.rivenId || slot.unresolvedName) unresolvedCount += 1;
      return {
        ...slot,
        name: slot.unresolvedName ?? slot.rivenId ?? '',
        modPolarity: 'none',
        baseDrain: 0,
        maxRank: 0,
        effectiveDrain: 0,
        polarityMatch: 'neutral',
        status: slot.rivenId || slot.unresolvedName ? 'unresolved' : 'empty',
        ownedCount: null,
        ownedHighestRank: null,
        endoNeeded: 0,
        creditsNeeded: 0,
        tradable: Boolean(slot.rivenId),
        marketSlug: null,
        estimatedPrice: null,
        favorite: false,
      };
    }

    const item = byId.get(slot.itemId);
    const pMod = plannerById.get(slot.itemId);
    if (!item) {
      unresolvedCount += 1;
      return {
        ...slot,
        name: slot.unresolvedName || slot.itemId,
        modPolarity: 'none',
        baseDrain: 0,
        maxRank: 0,
        effectiveDrain: 0,
        polarityMatch: 'neutral',
        status: 'unresolved',
        ownedCount: null,
        ownedHighestRank: null,
        endoNeeded: 0,
        creditsNeeded: 0,
        tradable: false,
        marketSlug: null,
        estimatedPrice: null,
        favorite: false,
      };
    }

    totalEquipped += 1;
    const isArcane = (item.category ?? '').toLowerCase() === 'arcane' || slot.slotKind === 'arcane';
    const maxRank = isArcane
      ? (item.arcane?.maximumRank ?? 5)
      : (pMod?.maximumRank ?? item.mod?.fusionLimit ?? 5);
    const clampedRank = Math.max(0, Math.min(maxRank, Math.round(slot.targetRank)));
    const baseDrain = isArcane ? 0 : (item.mod?.baseDrain ?? 4);
    const modPolarity = isArcane ? 'none' : normalizePolarity(item.mod?.polarity);

    const drain = computeSlotDrain({
      slotKind: slot.slotKind,
      slotPolarity: slot.slotPolarity,
      modPolarity,
      baseDrain,
      rank: clampedRank,
    });
    const isBonusSlot =
      slot.slotKind === 'aura' || slot.slotKind === 'stance' || slot.slotKind === 'posture';
    if (isBonusSlot) capacityBonus += drain.effectiveDrain;
    else capacityUsed += drain.effectiveDrain;

    const slug = tradableSlugs[item.id] ?? null;
    const tradable = Boolean(slug);
    const estimatedPrice =
      (slug ? marketPrices[slug] : undefined) ?? marketPrices[item.id] ?? null;

    let status: LoadoutOwnershipStatus = 'unknown_inventory';
    let ownedCount: number | null = null;
    let ownedHighestRank: number | null = null;
    let endoNeeded = 0;
    let creditsNeeded = 0;

    if (inventoryKnown) {
      const rankOwn = modRankOwnership(inventory?.upgradeCountsByRank, item.id, maxRank);
      const countFallback = inventory?.counts?.[item.id] ?? 0;
      ownedCount = rankOwn.known ? (rankOwn.owned ?? 0) : countFallback;
      ownedHighestRank =
        (ownedCount ?? 0) <= 0
          ? null
          : rankOwn.known
            ? rankOwn.highestRank
            : isArcane
              ? Math.min(maxRank, Math.max(0, Math.floor((Math.sqrt(8 * countFallback + 1) - 3) / 2)))
              : 0;

      if ((ownedCount ?? 0) <= 0) {
        if (tradable) {
          status = 'missing_tradable';
          missingTradableCount += 1;
          if (estimatedPrice !== null) estimatedMissingPlatinum += estimatedPrice;
        } else {
          status = 'missing_untradable';
          missingUntradableCount += 1;
        }
      } else if (ownedHighestRank !== null && ownedHighestRank < clampedRank) {
        status = 'owned_underleveled';
        underleveledCount += 1;
        if (!isArcane) {
          const mult = pMod?.rarityMultiplier ?? (item.mod?.rarity === 'Legendary' ? 4 : item.mod?.rarity === 'Rare' ? 3 : item.mod?.rarity === 'Uncommon' ? 2 : 1);
          const cost = modUpgradeCost(ownedHighestRank, clampedRank, mult);
          endoNeeded = cost?.endo ?? 0;
          creditsNeeded = cost?.credits ?? 0;
          totalEndoNeeded += endoNeeded;
          totalCreditsNeeded += creditsNeeded;
        }
      } else {
        status = 'owned_ready';
        ownedReadyCount += 1;
      }
    }

    const levelEntry = pMod?.levels?.find(l => l.rank === clampedRank) ?? pMod?.levels?.at(-1);
    const effectPreview = sanitizeModEffectText(
      (!en && levelEntry?.textZh) ||
        levelEntry?.text ||
        item.mod?.levelStats?.[clampedRank]?.stats?.join(' · ') ||
        item.mod?.levelStats?.at(-1)?.stats?.join(' · ') ||
        (isArcane ? itemDetails[item.id]?.description : undefined),
    );

    const firstSource = pMod?.sources?.[0];
    const detailDrop = itemDetails[item.id]?.drops?.[0];
    const formatRotation = (rot: string) =>
      en ? rot : rot.replace(/^Rotation\s+([A-Z0-9]+)$/i, '轮次 $1');
    const dropHint = firstSource
      ? `${formatDropLocation(firstSource.location)}${firstSource.rotation ? ` (${formatRotation(firstSource.rotation)})` : ''}${firstSource.chance != null ? ` ${firstSource.chance}%` : ''}`
      : detailDrop
        ? `${formatDropLocation(detailDrop.location)}${detailDrop.chance != null ? ` ${Number(detailDrop.chance).toFixed(1)}%` : ''}`
        : undefined;

    const rawCardCandidates = isArcane
      ? [item.image, item.imageUrl]
      : [item.mod?.cardImage, item.mod?.wikiaThumbnail, item.imageUrl, item.image];
    const cardCandidates: string[] = [];
    for (const c of rawCardCandidates) {
      if (typeof c === 'string' && c.trim() && !cardCandidates.includes(c.trim())) {
        cardCandidates.push(c.trim());
      }
    }

    return {
      ...slot,
      targetRank: clampedRank,
      name: item.name,
      ...(item.zh ? { zh: item.zh } : {}),
      rarity: pMod?.rarity ?? item.mod?.rarity ?? (isArcane ? 'Arcane' : undefined),
      ...(item.mod?.compatName ? { compatName: item.mod.compatName } : {}),
      modPolarity,
      baseDrain,
      maxRank,
      effectiveDrain: drain.effectiveDrain,
      polarityMatch: drain.match,
      cardImage: cardCandidates[0],
      ...(cardCandidates.length > 1 ? { cardImageFallbacks: cardCandidates.slice(1) } : {}),
      ...(effectPreview ? { effectPreview } : {}),
      status,
      ownedCount,
      ownedHighestRank,
      endoNeeded,
      creditsNeeded,
      tradable,
      marketSlug: slug,
      estimatedPrice,
      ...(dropHint ? { dropHint } : {}),
      favorite: favoriteSet.has(item.id),
    };
  });

  const rank40 = isRank40Equipment({
    name: eqName,
    zh: eqItem?.zh,
    category: eqCat,
    maxRank: eqItem?.maxRank,
  });
  const capacityBase = rank40
    ? draft.hasCatalystOrReactor
      ? 80
      : 40
    : draft.hasCatalystOrReactor
      ? 60
      : 30;
  const capacityTotal = capacityBase + capacityBonus;
  const capacityRemaining = capacityTotal - capacityUsed;
  const polarizedSlots = resolvedSlots.filter(
    s => s.slotKind !== 'arcane' && s.slotPolarity !== 'none',
  ).length;
  const estimatedFormaCount = Math.max(
    0,
    polarizedSlots - (templateId === 'warframe' ? 2 : 1),
  );
  const conflicts = detectLoadoutConflicts(
    resolvedSlots,
    { name: eqName, zh: eqItem?.zh, category: eqCat },
    en,
  );

  const playerPlatinum =
    typeof inventory?.playerProfile?.platinum === 'number' &&
    Number.isFinite(inventory.playerProfile.platinum)
      ? Math.round(inventory.playerProfile.platinum)
      : null;
  const platinumSufficient =
    playerPlatinum !== null
      ? playerPlatinum >= estimatedMissingPlatinum
      : null;

  const archonShardFrame =
    templateId === 'warframe' && inventory?.archonShardFrames
      ? findShardFrame(inventory.archonShardFrames, { itemId: draft.equipmentId })
      : undefined;

  const equipmentBaseStats = itemDetails[eqItem?.id ?? draft.equipmentId]?.stats;
  const statSummary = computeLoadoutStatSummary(
    resolvedSlots,
    templateId,
    archonShardFrame,
    equipmentBaseStats,
  );

  return {
    draft,
    templateId,
    equipment: {
      id: eqItem?.id ?? draft.equipmentId,
      name: eqName,
      ...(eqItem?.zh ? { zh: eqItem.zh } : {}),
      category: eqCat,
      image: eqItem?.image ?? eqItem?.imageUrl,
      ...(eqItem?.imageUrl ? { imageUrl: eqItem.imageUrl } : {}),
      ...(equipmentBaseStats && Object.keys(equipmentBaseStats).length > 0
        ? { baseStats: equipmentBaseStats }
        : {}),
    },
    inventoryKnown,
    capacityBase,
    capacityBonus,
    capacityTotal,
    capacityUsed,
    capacityRemaining,
    estimatedFormaCount,
    conflicts,
    slots: resolvedSlots,
    summary: {
      totalEquipped,
      ownedReadyCount,
      underleveledCount,
      missingTradableCount,
      missingUntradableCount,
      unresolvedCount,
      totalEndoNeeded,
      totalCreditsNeeded,
      estimatedMissingPlatinum,
      playerPlatinum,
      platinumSufficient,
    },
    ...(archonShardFrame ? { archonShardFrame } : {}),
    ...(statSummary ? { statSummary } : {}),
  };
}

type WarframeModStatDelta = {
  strength?: number;
  duration?: number;
  range?: number;
  efficiency?: number;
};

type WeaponModStatDelta = {
  damagePct?: number;
  multishotPct?: number;
  critChancePct?: number;
  critDamagePct?: number;
  statusChancePct?: number;
  fireRatePct?: number;
  elemental?: { kind: 'heat' | 'cold' | 'electricity' | 'toxin'; pct: number };
};

const KNOWN_WARFRAME_MOD_STATS: Readonly<Record<string, WarframeModStatDelta>> = {
  intensify: { strength: 30 },
  'umbral intensify': { strength: 44 },
  'archon intensify': { strength: 30 },
  'precision intensify': { strength: 90 },
  'blind rage': { strength: 99, efficiency: -55 },
  'transient fortitude': { strength: 55, duration: -27.5 },
  'augur secrets': { strength: 24 },
  'power drift': { strength: 15 },
  'growing power': { strength: 25 },
  stretch: { range: 45 },
  overextended: { range: 90, strength: -60 },
  'augur reach': { range: 30 },
  'cunning drift': { range: 15 },
  continuity: { duration: 30 },
  'primed continuity': { duration: 55 },
  'archon continuity': { duration: 55 },
  'narrow minded': { duration: 99, range: -66 },
  'augur message': { duration: 24 },
  constitution: { duration: 28 },
  streamline: { efficiency: 30 },
  'fleeting expertise': { efficiency: 60, duration: -60 },
  'boreal\'s hatred': { efficiency: 15 },
  'amar\'s hatred': { strength: 15 },
  'nira\'s hatred': { duration: 15 },
};

const STACKED_WEAPON_MODS = new Set([
  'galvanized chamber',
  'galvanized hell',
  'galvanized diffusion',
  'blood rush',
  'weeping wounds',
  'berserker fury',
  'primary merciless',
  'primary deadhead',
  'secondary merciless',
  'secondary deadhead',
]);

const RIVEN_EXACT_SLUG_BUCKET: Readonly<
  Record<
    string,
    | 'crit_chance'
    | 'crit_damage'
    | 'multishot'
    | 'status_chance'
    | 'fire_rate'
    | 'magazine'
    | 'reload'
    | 'range'
    | 'toxin'
    | 'cold'
    | 'heat'
    | 'electricity'
    | 'damage'
  >
> = {
  critical_chance: 'crit_chance',
  crit_chance: 'crit_chance',
  critical_damage: 'crit_damage',
  crit_damage: 'crit_damage',
  multishot: 'multishot',
  status_chance: 'status_chance',
  'fire_rate_/_attack_speed': 'fire_rate',
  fire_rate_attack_speed: 'fire_rate',
  fire_rate: 'fire_rate',
  attack_speed: 'fire_rate',
  magazine_capacity: 'magazine',
  reload_speed: 'reload',
  range: 'range',
  toxin_damage: 'toxin',
  toxin: 'toxin',
  cold_damage: 'cold',
  cold: 'cold',
  heat_damage: 'heat',
  heat: 'heat',
  electric_damage: 'electricity',
  electricity: 'electricity',
  'base_damage_/_melee_damage': 'damage',
  base_damage_melee_damage: 'damage',
  base_damage: 'damage',
  melee_damage: 'damage',
  damage: 'damage',
};

function classifyRivenAttrBucket(
  slug: string | undefined,
  name: string | undefined,
): (typeof RIVEN_EXACT_SLUG_BUCKET)[string] | null {
  const normSlug = (slug ?? '').trim().toLowerCase();
  if (normSlug) {
    return RIVEN_EXACT_SLUG_BUCKET[normSlug] ?? null;
  }
  const tag = (name ?? '').trim().toLowerCase();
  if (!tag) return null;
  if (/slide|weak\s*point|holster|impact|puncture|slash|finisher|channel|slam|heavy\s*attack|status\s*damage|faction|grineer|corpus|infested|orokin|scaldra|techrot|damage\s+(?:to|vs)\b/i.test(tag)) {
    return null;
  }
  if (/crit(?:ical)?\s*chance/i.test(tag)) return 'crit_chance';
  if (/crit(?:ical)?\s*damage/i.test(tag)) return 'crit_damage';
  if (/multishot/i.test(tag)) return 'multishot';
  if (/status\s*chance/i.test(tag)) return 'status_chance';
  if (/fire\s*rate|attack\s*speed/i.test(tag)) return 'fire_rate';
  if (/magazine\s*capacity/i.test(tag)) return 'magazine';
  if (/reload\s*speed/i.test(tag)) return 'reload';
  if (/^\+?\s*range$|\bmelee\s*range\b/i.test(tag)) return 'range';
  if (/\btoxin\b/i.test(tag)) return 'toxin';
  if (/\bcold\b|\bfreeze\b/i.test(tag)) return 'cold';
  if (/\bheat\b|\bfire\b/i.test(tag)) return 'heat';
  if (/\belectric/i.test(tag)) return 'electricity';
  if (/^(?:base\s*)?(?:melee\s*)?damage$/i.test(tag)) return 'damage';
  return null;
}

const KNOWN_WEAPON_MOD_STATS: Readonly<Record<string, WeaponModStatDelta>> = {
  serration: { damagePct: 165 },
  'hornet strike': { damagePct: 220 },
  'point blank': { damagePct: 90 },
  'primed point blank': { damagePct: 165 },
  'pressure point': { damagePct: 120 },
  'primed pressure point': { damagePct: 165 },
  'sacrificial pressure': { damagePct: 110 },
  'heavy caliber': { damagePct: 165 },
  'split chamber': { multishotPct: 90 },
  'galvanized chamber': { multishotPct: 230 },
  "hell's chamber": { multishotPct: 120 },
  'galvanized hell': { multishotPct: 230 },
  'barrel diffusion': { multishotPct: 120 },
  'galvanized diffusion': { multishotPct: 230 },
  'lethal torrent': { multishotPct: 60, fireRatePct: 60 },
  'point strike': { critChancePct: 150 },
  'critical delay': { critChancePct: 200, fireRatePct: -20 },
  'creeping bullseye': { critChancePct: 200, fireRatePct: -20 },
  'critical deceleration': { critChancePct: 200, fireRatePct: -20 },
  'pistol gambit': { critChancePct: 120 },
  'primed pistol gambit': { critChancePct: 187 },
  'true steel': { critChancePct: 120 },
  'sacrificial steel': { critChancePct: 220 },
  'blood rush': { critChancePct: 440 },
  'vital sense': { critDamagePct: 120 },
  'target cracker': { critDamagePct: 60 },
  'primed target cracker': { critDamagePct: 110 },
  ravage: { critDamagePct: 60 },
  'primed ravage': { critDamagePct: 110 },
  'organ shatter': { critDamagePct: 90 },
  'galvanized aptitude': { statusChancePct: 80 },
  'galvanized savvy': { statusChancePct: 80 },
  'galvanized shot': { statusChancePct: 80 },
  'weeping wounds': { statusChancePct: 440 },
  'malignant force': { statusChancePct: 60, elemental: { kind: 'toxin', pct: 60 } },
  'rime rounds': { statusChancePct: 60, elemental: { kind: 'cold', pct: 60 } },
  'thermite rounds': { statusChancePct: 60, elemental: { kind: 'heat', pct: 60 } },
  'high voltage': { statusChancePct: 60, elemental: { kind: 'electricity', pct: 60 } },
  'infected clip': { elemental: { kind: 'toxin', pct: 90 } },
  'cryo rounds': { elemental: { kind: 'cold', pct: 90 } },
  'primed cryo rounds': { elemental: { kind: 'cold', pct: 165 } },
  hellfire: { elemental: { kind: 'heat', pct: 90 } },
  stormbringer: { elemental: { kind: 'electricity', pct: 90 } },
  'primed heated charge': { elemental: { kind: 'heat', pct: 165 } },
  'primed fever strike': { elemental: { kind: 'toxin', pct: 165 } },
  'speed trigger': { fireRatePct: 60 },
  'vile acceleration': { fireRatePct: 90, damagePct: -15 },
  shred: { fireRatePct: 30 },
  'primed shred': { fireRatePct: 55 },
  fury: { fireRatePct: 30 },
  'primed fury': { fireRatePct: 55 },
  'berserker fury': { fireRatePct: 70 },
  'quickening': { fireRatePct: 40 },
  'primary merciless': { damagePct: 360 },
  'primary deadhead': { damagePct: 360 },
  'secondary merciless': { damagePct: 360 },
  'secondary deadhead': { damagePct: 360 },
};

const COMBINED_ELEMENTS: Readonly<Record<string, string>> = {
  'cold+toxin': 'Viral',
  'toxin+cold': 'Viral',
  'electricity+toxin': 'Corrosive',
  'toxin+electricity': 'Corrosive',
  'electricity+heat': 'Radiation',
  'heat+electricity': 'Radiation',
  'cold+heat': 'Blast',
  'heat+cold': 'Blast',
  'cold+electricity': 'Magnetic',
  'electricity+cold': 'Magnetic',
  'heat+toxin': 'Gas',
  'toxin+heat': 'Gas',
};

const BASE_ELEMENT_LABELS: Readonly<Record<'heat' | 'cold' | 'electricity' | 'toxin', string>> = {
  heat: 'Heat',
  cold: 'Cold',
  electricity: 'Electricity',
  toxin: 'Toxin',
};

function rankScaleFactor(targetRank: number, maxRank: number): number {
  const safeMax = Math.max(0, maxRank);
  if (safeMax === 0) return 1;
  const clamped = Math.max(0, Math.min(safeMax, targetRank));
  return (clamped + 1) / (safeMax + 1);
}

function parseWarframeStatsFromText(text: string): WarframeModStatDelta {
  const out: WarframeModStatDelta = {};
  const addMatch = (re: RegExp, key: keyof WarframeModStatDelta) => {
    const m = text.match(re);
    if (!m) return;
    const val = Number(m[1]);
    if (Number.isFinite(val)) out[key] = (out[key] ?? 0) + val;
  };
  addMatch(/([+-]?\d+(?:\.\d+)?)%\s*(?:ability\s*strength|技能强度)/i, 'strength');
  addMatch(/([+-]?\d+(?:\.\d+)?)%\s*(?:ability\s*duration|技能持续时间)/i, 'duration');
  addMatch(/([+-]?\d+(?:\.\d+)?)%\s*(?:ability\s*range|技能范围)/i, 'range');
  addMatch(/([+-]?\d+(?:\.\d+)?)%\s*(?:ability\s*efficiency|技能效率)/i, 'efficiency');
  return out;
}

function parseWeaponStatsFromText(text: string): WeaponModStatDelta {
  const out: WeaponModStatDelta = {};
  const matchNum = (re: RegExp): number | null => {
    const m = text.match(re);
    if (!m) return null;
    const val = Number(m[1]);
    return Number.isFinite(val) ? val : null;
  };
  const ms = matchNum(/([+-]?\d+(?:\.\d+)?)%\s*(?:multishot|多重射击)/i);
  if (ms !== null) out.multishotPct = ms;
  const cc = matchNum(/([+-]?\d+(?:\.\d+)?)%\s*(?:critical\s*chance|暴击几率)/i);
  if (cc !== null) out.critChancePct = cc;
  const cd = matchNum(/([+-]?\d+(?:\.\d+)?)%\s*(?:critical\s*damage|暴击伤害)/i);
  if (cd !== null) out.critDamagePct = cd;
  const sc = matchNum(/([+-]?\d+(?:\.\d+)?)%\s*(?:status\s*chance|触发几率)/i);
  if (sc !== null) out.statusChancePct = sc;
  const fr = matchNum(/([+-]?\d+(?:\.\d+)?)%\s*(?:fire\s*rate|attack\s*speed|射速|攻击速度)/i);
  if (fr !== null) out.fireRatePct = fr;
  const dmg = matchNum(/([+-]?\d+(?:\.\d+)?)%\s*(?:melee\s*)?(?:damage|伤害)(?!\s*(?:to|vs|against|over))/i);
  if (dmg !== null && !/critical\s*damage|暴击伤害/i.test(text)) out.damagePct = dmg;

  const tox = matchNum(/([+-]?\d+(?:\.\d+)?)%\s*(?:toxin|毒素)/i);
  const cold = matchNum(/([+-]?\d+(?:\.\d+)?)%\s*(?:cold|冰冻)/i);
  const heat = matchNum(/([+-]?\d+(?:\.\d+)?)%\s*(?:heat|火焰)/i);
  const elec = matchNum(/([+-]?\d+(?:\.\d+)?)%\s*(?:electricity|电击)/i);
  if (tox !== null) out.elemental = { kind: 'toxin', pct: tox };
  else if (cold !== null) out.elemental = { kind: 'cold', pct: cold };
  else if (heat !== null) out.elemental = { kind: 'heat', pct: heat };
  else if (elec !== null) out.elemental = { kind: 'electricity', pct: elec };
  return out;
}

type WarframeSurvivabilityDelta = {
  healthPct?: number;
  armorPct?: number;
  shieldsPct?: number;
  energyPct?: number;
  sprintPct?: number;
  adaptationPct?: number;
};

const KNOWN_WARFRAME_SURVIVABILITY_MODS: Readonly<Record<string, WarframeSurvivabilityDelta>> = {
  vitality: { healthPct: 100 },
  'umbral vitality': { healthPct: 100 },
  'archon vitality': { healthPct: 100 },
  'parasitic vitality': { healthPct: 100 },
  'gladiator resolve': { healthPct: 40 },
  'steel fiber': { armorPct: 100 },
  'umbral fiber': { armorPct: 100 },
  'armored agility': { armorPct: 40, sprintPct: 15 },
  'gladiator aegis': { armorPct: 40 },
  'stand united': { armorPct: 25 },
  'carnis carapace': { armorPct: 55, healthPct: 20 },
  redirection: { shieldsPct: 100 },
  'primed redirection': { shieldsPct: 180 },
  vigor: { healthPct: 50, shieldsPct: 50 },
  'primed vigor': { healthPct: 75, shieldsPct: 75 },
  'augur accord': { shieldsPct: 70 },
  "boreal's hatred": { shieldsPct: 65 },
  "nira's hatred": { healthPct: 35 },
  flow: { energyPct: 100 },
  'primed flow': { energyPct: 185 },
  'archon flow': { energyPct: 185 },
  'endurance drift': { energyPct: 15 },
  rush: { sprintPct: 30 },
  'sprint boost': { sprintPct: 15 },
  'speed drift': { sprintPct: 12 },
  adaptation: { adaptationPct: 90 },
};

const CONDITION_OVERLOAD_MOD_BASE_PCT: Readonly<Record<string, number>> = {
  'condition overload': 80,
  'galvanized aptitude': 80,
  'galvanized savvy': 80,
  'galvanized shot': 80,
};

const ENEMY_DEBUFF_CLAUSE_RE =
  /\benem(?:y|ies)\b|\bfoes?\b|\btargets?\b|敌人|敌方|目标|失去.*(?:护甲|护盾|生命)|降低.*(?:护甲|护盾)/i;

function parseWarframeSurvivabilityFromText(text: string): WarframeSurvivabilityDelta {
  const out: WarframeSurvivabilityDelta = {};
  const clauses = text
    .split(/[·\n;。]+/)
    .map(c => c.trim())
    .filter(c => c.length > 0 && !ENEMY_DEBUFF_CLAUSE_RE.test(c));
  if (clauses.length === 0) return out;
  const selfText = clauses.join(' · ');

  const addMatch = (re: RegExp, key: keyof WarframeSurvivabilityDelta) => {
    const m = selfText.match(re);
    if (!m) return;
    const val = Number(m[1]);
    if (Number.isFinite(val)) out[key] = (out[key] ?? 0) + val;
  };
  addMatch(/([+-]?\d+(?:\.\d+)?)%\s*(?:max\s*)?(?:health|生命值)/i, 'healthPct');
  addMatch(/([+-]?\d+(?:\.\d+)?)%\s*(?:armor|护甲)/i, 'armorPct');
  addMatch(/([+-]?\d+(?:\.\d+)?)%\s*(?:shield\s*capacity|护盾容量)/i, 'shieldsPct');
  addMatch(/([+-]?\d+(?:\.\d+)?)%\s*(?:energy\s*max|max\s*energy|最大能量)/i, 'energyPct');
  addMatch(/([+-]?\d+(?:\.\d+)?)%\s*(?:sprint\s*speed|冲刺速度)/i, 'sprintPct');
  return out;
}

type WeaponUtilityDelta = {
  magPct?: number;
  reloadPct?: number;
  rangeFlat?: number;
};

const KNOWN_WEAPON_UTILITY_MODS: Readonly<Record<string, WeaponUtilityDelta>> = {
  'magazine warp': { magPct: 30 },
  'primed magazine warp': { magPct: 55 },
  wildfire: { magPct: 20 },
  'tainted mag': { magPct: 66, reloadPct: -33 },
  'slip magazine': { magPct: 30 },
  'primed slip magazine': { magPct: 55 },
  'ice storm': { magPct: 40 },
  'fast hands': { reloadPct: 30 },
  'primed fast hands': { reloadPct: 55 },
  'chilling reload': { reloadPct: 40 },
  quickdraw: { reloadPct: 48 },
  'primed quickdraw': { reloadPct: 88 },
  reach: { rangeFlat: 1.5 },
  'primed reach': { rangeFlat: 3.0 },
  'spring-loaded blade': { rangeFlat: 2.0 },
};

function parseWeaponUtilityFromText(text: string): WeaponUtilityDelta {
  const out: WeaponUtilityDelta = {};
  const mag = text.match(/([+-]?\d+(?:\.\d+)?)%\s*(?:magazine\s*capacity|弹匣容量)/i);
  if (mag && Number.isFinite(Number(mag[1]))) out.magPct = Number(mag[1]);
  const rel = text.match(/([+-]?\d+(?:\.\d+)?)%\s*(?:reload\s*speed|装填速度)/i);
  if (rel && Number.isFinite(Number(rel[1]))) out.reloadPct = Number(rel[1]);
  const rng = text.match(/([+-]?\d+(?:\.\d+)?)\s*(?:m\s*)?(?:range|攻击范围)/i);
  if (rng && !text.includes('%') && Number.isFinite(Number(rng[1]))) out.rangeFlat = Number(rng[1]);
  return out;
}

function finitePositiveStat(
  stats: Readonly<Record<string, number>> | undefined,
  key: string,
): number | undefined {
  const v = stats?.[key];
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
}

function finiteNonNegativeStat(
  stats: Readonly<Record<string, number>> | undefined,
  key: string,
): number | undefined {
  const v = stats?.[key];
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
}

export function computeLoadoutStatSummary(
  slots: readonly ResolvedLoadoutSlot[],
  templateId: LoadoutTemplateId,
  archonShardFrame?: ShardFrame,
  baseStats?: Readonly<Record<string, number>>,
): LoadoutStatSummary | undefined {
  const equipped = slots.filter(
    s => s.status !== 'empty' && s.status !== 'unresolved' && (s.itemId || s.riven),
  );

  const isArchwingFrame =
    templateId === 'arch' &&
    finitePositiveStat(baseStats, 'health') !== undefined &&
    finitePositiveStat(baseStats, 'totalDamage') === undefined;

  if (templateId === 'warframe' || isArchwingFrame) {
    let strength = 100;
    let duration = 100;
    let range = 100;
    let efficiency = 100;
    const archonShardBonuses: string[] = [];

    let healthPctBonus = 0;
    let armorPctBonus = 0;
    let shieldsPctBonus = 0;
    let energyPctBonus = 0;
    let sprintPctBonus = 0;
    let adaptationPct = 0;
    let flatHealthShard = 0;
    let flatArmorShard = 0;
    let flatShieldsShard = 0;
    let flatEnergyShard = 0;
    let hasSurvivabilityMod = false;

    const umbralEquippedCount = equipped.filter(s => {
      const lower = s.name.trim().toLowerCase();
      return (
        lower === 'umbral intensify' ||
        lower === 'umbral vitality' ||
        lower === 'umbral fiber'
      );
    }).length;

    for (const slot of equipped) {
      const lowerName = slot.name.trim().toLowerCase();
      const scale = rankScaleFactor(slot.targetRank, slot.maxRank);

      const fromText = slot.effectPreview ? parseWarframeStatsFromText(slot.effectPreview) : {};
      const hasTextStats =
        fromText.strength !== undefined ||
        fromText.duration !== undefined ||
        fromText.range !== undefined ||
        fromText.efficiency !== undefined;

      const umbralStrFactor =
        lowerName === 'umbral intensify'
          ? umbralEquippedCount >= 3
            ? 77 / 44
            : umbralEquippedCount === 2
              ? 55 / 44
              : 1
          : 1;
      const umbralSetFactor =
        lowerName === 'umbral vitality' || lowerName === 'umbral fiber'
          ? umbralEquippedCount >= 3
            ? 1.8
            : umbralEquippedCount === 2
              ? 1.3
              : 1
          : 1;

      if (hasTextStats) {
        strength += (fromText.strength ?? 0) * umbralStrFactor;
        duration += fromText.duration ?? 0;
        range += fromText.range ?? 0;
        efficiency += fromText.efficiency ?? 0;
      } else {
        const known = KNOWN_WARFRAME_MOD_STATS[lowerName];
        if (known) {
          if (known.strength) strength += known.strength * umbralStrFactor * scale;
          if (known.duration) duration += known.duration * scale;
          if (known.range) range += known.range * scale;
          if (known.efficiency) efficiency += known.efficiency * scale;
        }
      }

      const survText = slot.effectPreview ? parseWarframeSurvivabilityFromText(slot.effectPreview) : {};
      const hasSurvText =
        survText.healthPct !== undefined ||
        survText.armorPct !== undefined ||
        survText.shieldsPct !== undefined ||
        survText.energyPct !== undefined ||
        survText.sprintPct !== undefined;
      const knownSurv = KNOWN_WARFRAME_SURVIVABILITY_MODS[lowerName];

      if (hasSurvText) {
        if (
          survText.healthPct !== undefined ||
          survText.armorPct !== undefined ||
          survText.shieldsPct !== undefined
        ) {
          hasSurvivabilityMod = true;
        }
        healthPctBonus += (survText.healthPct ?? 0) * umbralSetFactor;
        armorPctBonus += (survText.armorPct ?? 0) * umbralSetFactor;
        shieldsPctBonus += survText.shieldsPct ?? 0;
        energyPctBonus += survText.energyPct ?? 0;
        sprintPctBonus += survText.sprintPct ?? 0;
      } else if (knownSurv) {
        if (knownSurv.healthPct || knownSurv.armorPct || knownSurv.shieldsPct) {
          hasSurvivabilityMod = true;
        }
        if (knownSurv.healthPct) healthPctBonus += knownSurv.healthPct * umbralSetFactor * scale;
        if (knownSurv.armorPct) armorPctBonus += knownSurv.armorPct * umbralSetFactor * scale;
        if (knownSurv.shieldsPct) shieldsPctBonus += knownSurv.shieldsPct * scale;
        if (knownSurv.energyPct) energyPctBonus += knownSurv.energyPct * scale;
        if (knownSurv.sprintPct) sprintPctBonus += knownSurv.sprintPct * scale;
      }
      if (knownSurv?.adaptationPct) {
        hasSurvivabilityMod = true;
        adaptationPct = Math.min(90, adaptationPct + knownSurv.adaptationPct * scale);
      }
    }

    if (archonShardFrame?.slots) {
      for (const rawShard of archonShardFrame.slots) {
        const desc = describeShard(rawShard);
        if (!desc.installed) continue;
        const eff = desc.effectId.trim();
        const rawKey = (eff.split('/').at(-1) ?? eff)
          .replace(/^ArchonCrystalUpgrade/i, '')
          .replace(/^Warframe/i, '')
          .replace(/Mythic$/i, '')
          .toLowerCase();
        const prefix = desc.tau ? 'Tau ' : '';
        if (
          rawKey === 'abilitystrength' ||
          rawKey === 'ability_strength' ||
          rawKey === 'strength' ||
          (desc.color === 'red' && !eff)
        ) {
          const bonus = desc.tau ? 15 : 10;
          strength += bonus;
          archonShardBonuses.push(`${prefix}+${bonus}% Str`);
        } else if (
          rawKey === 'abilityduration' ||
          rawKey === 'ability_duration' ||
          rawKey === 'duration'
        ) {
          const bonus = desc.tau ? 15 : 10;
          duration += bonus;
          archonShardBonuses.push(`${prefix}+${bonus}% Dur`);
        } else if (
          rawKey === 'castingspeed' ||
          rawKey === 'casting_speed' ||
          rawKey === 'cast_speed'
        ) {
          const bonus = desc.tau ? 37.5 : 25;
          archonShardBonuses.push(`${prefix}+${bonus}% Cast`);
        } else if (
          rawKey === 'energymax' ||
          rawKey === 'energy_max' ||
          rawKey === 'max_energy'
        ) {
          const bonus = desc.tau ? 75 : 50;
          flatEnergyShard += bonus;
          archonShardBonuses.push(`${prefix}+${bonus} Energy`);
        } else if (
          rawKey === 'healthmax' ||
          rawKey === 'health_max' ||
          rawKey === 'max_health'
        ) {
          const bonus = desc.tau ? 225 : 150;
          flatHealthShard += bonus;
          archonShardBonuses.push(`${prefix}+${bonus} HP`);
        } else if (
          rawKey === 'armourmax' ||
          rawKey === 'armormax' ||
          rawKey === 'armor_max' ||
          rawKey === 'max_armor' ||
          rawKey === 'armor' ||
          rawKey === 'armour'
        ) {
          const bonus = desc.tau ? 225 : 150;
          flatArmorShard += bonus;
          archonShardBonuses.push(`${prefix}+${bonus} Armor`);
        } else if (
          rawKey === 'shieldmax' ||
          rawKey === 'shield_max' ||
          rawKey === 'max_shield'
        ) {
          const bonus = desc.tau ? 225 : 150;
          flatShieldsShard += bonus;
          archonShardBonuses.push(`${prefix}+${bonus} Shield`);
        } else if (desc.color) {
          archonShardBonuses.push(`${prefix}${desc.color}`);
        }
      }
    }

    const realBaseHealth = finitePositiveStat(baseStats, 'health');
    const realBaseShield = finiteNonNegativeStat(baseStats, 'shield');
    const realBaseArmor = finiteNonNegativeStat(baseStats, 'armor');
    const realBaseEnergy = finiteNonNegativeStat(baseStats, 'power');
    const realBaseSprint = finitePositiveStat(baseStats, 'sprintSpeed');
    const baseStatsKnown = realBaseHealth !== undefined;

    const effBaseHealth = realBaseHealth ?? 370;
    const effBaseArmor = realBaseArmor ?? 225;
    const effBaseShield = realBaseShield ?? 370;

    const moddedHealth = Math.max(1, Math.round(effBaseHealth * (1 + healthPctBonus / 100) + flatHealthShard));
    const moddedArmor = Math.max(0, Math.round(effBaseArmor * (1 + armorPctBonus / 100) + flatArmorShard));
    const moddedShield = Math.max(0, Math.round(effBaseShield * (1 + shieldsPctBonus / 100) + flatShieldsShard));
    const moddedEnergy =
      realBaseEnergy !== undefined
        ? Math.max(0, Math.round(realBaseEnergy * (1 + energyPctBonus / 100) + flatEnergyShard))
        : undefined;
    const moddedSprintSpeed =
      realBaseSprint !== undefined
        ? Math.round(realBaseSprint * (1 + sprintPctBonus / 100) * 100) / 100
        : undefined;

    const rawEfficiencyPct = Math.round(efficiency);
    const estimatedEhp =
      hasSurvivabilityMod || baseStatsKnown
        ? computeWarframeEhp({
            health: moddedHealth,
            armor: moddedArmor,
            shields: moddedShield,
            adaptationStacksPct: adaptationPct,
          })
        : undefined;

    return {
      kind: 'warframe',
      strengthPct: Math.max(10, Math.round(strength)),
      durationPct: Math.max(10, Math.round(duration)),
      rangePct: Math.max(10, Math.round(range)),
      efficiencyPct: Math.max(45, Math.min(175, rawEfficiencyPct)),
      rawEfficiencyPct,
      archonShardBonuses,
      ...(estimatedEhp ? { estimatedEhp } : {}),
      ...(baseStatsKnown
        ? {
            baseStatsKnown: true,
            baseHealth: Math.round(realBaseHealth),
            moddedHealth,
            baseShield: Math.round(effBaseShield),
            moddedShield,
            baseArmor: Math.round(effBaseArmor),
            moddedArmor,
            ...(realBaseEnergy !== undefined && moddedEnergy !== undefined
              ? { baseEnergy: Math.round(realBaseEnergy), moddedEnergy }
              : {}),
            ...(realBaseSprint !== undefined && moddedSprintSpeed !== undefined
              ? { baseSprintSpeed: Math.round(realBaseSprint * 100) / 100, moddedSprintSpeed }
              : {}),
          }
        : {}),
    };
  }

  if (templateId === 'gun' || templateId === 'melee' || templateId === 'companion_weapon' || templateId === 'arch') {
    let damagePct = 0;
    let multishotPct = 0;
    let critChancePctBonus = 0;
    let critDamagePctBonus = 0;
    let statusChancePctBonus = 0;
    let fireRatePctBonus = 0;
    let magPctBonus = 0;
    let reloadPctBonus = 0;
    let rangeFlatBonus = 0;
    let elementalPctTotal = 0;
    let coPerStatusPct = 0;
    let factionBonusPct = 0;
    const elemOrder: ('heat' | 'cold' | 'electricity' | 'toxin')[] = [];
    const elemPctByKind: Record<'heat' | 'cold' | 'electricity' | 'toxin', number> = {
      heat: 0,
      cold: 0,
      electricity: 0,
      toxin: 0,
    };

    const pushElement = (kind: 'heat' | 'cold' | 'electricity' | 'toxin', pct: number) => {
      elementalPctTotal += pct;
      elemPctByKind[kind] += Math.max(0, pct);
      if (!elemOrder.includes(kind)) elemOrder.push(kind);
    };

    for (const slot of equipped) {
      if (slot.riven && Array.isArray(slot.riven.attributes)) {
        for (const attr of slot.riven.attributes) {
          const bucket = classifyRivenAttrBucket(attr.slug, attr.name);
          if (!bucket) continue;
          const rawVal = typeof attr.value === 'number' && Number.isFinite(attr.value) ? attr.value : 0;
          const val = attr.positive === false ? -Math.abs(rawVal) : rawVal;
          if (bucket === 'crit_chance') critChancePctBonus += val;
          else if (bucket === 'crit_damage') critDamagePctBonus += val;
          else if (bucket === 'multishot') multishotPct += val;
          else if (bucket === 'status_chance') statusChancePctBonus += val;
          else if (bucket === 'fire_rate') fireRatePctBonus += val;
          else if (bucket === 'magazine') magPctBonus += val;
          else if (bucket === 'reload') reloadPctBonus += val;
          else if (bucket === 'range') rangeFlatBonus += val;
          else if (bucket === 'toxin') pushElement('toxin', val);
          else if (bucket === 'cold') pushElement('cold', val);
          else if (bucket === 'heat') pushElement('heat', val);
          else if (bucket === 'electricity') pushElement('electricity', val);
          else if (bucket === 'damage') damagePct += val;
        }
        continue;
      }

      const lowerName = slot.name.trim().toLowerCase();
      const scale = rankScaleFactor(slot.targetRank, slot.maxRank);
      const coBase = CONDITION_OVERLOAD_MOD_BASE_PCT[lowerName];
      if (coBase !== undefined) {
        coPerStatusPct += coBase * scale;
      } else if (
        slot.effectPreview &&
        /direct\s*damage\s*per\s*status|每种异常状态.*直接伤害|异况超量/i.test(slot.effectPreview)
      ) {
        coPerStatusPct += 80 * scale;
      }

      if (/^(?:primed\s+)?(?:bane\s+of|cleanse|expel|smite)\s+/i.test(lowerName)) {
        factionBonusPct += (/^primed\s+/i.test(lowerName) ? 55 : 30) * scale;
      }

      const known = KNOWN_WEAPON_MOD_STATS[lowerName];
      const fromText = slot.effectPreview ? parseWeaponStatsFromText(slot.effectPreview) : {};
      const hasTextStats =
        fromText.damagePct !== undefined ||
        fromText.multishotPct !== undefined ||
        fromText.critChancePct !== undefined ||
        fromText.critDamagePct !== undefined ||
        fromText.statusChancePct !== undefined ||
        fromText.fireRatePct !== undefined ||
        fromText.elemental !== undefined;

      const preferStackedKnown = Boolean(known && STACKED_WEAPON_MODS.has(lowerName));
      if (hasTextStats && !preferStackedKnown) {
        damagePct += fromText.damagePct ?? 0;
        multishotPct += fromText.multishotPct ?? 0;
        critChancePctBonus += fromText.critChancePct ?? 0;
        critDamagePctBonus += fromText.critDamagePct ?? 0;
        statusChancePctBonus += fromText.statusChancePct ?? 0;
        fireRatePctBonus += fromText.fireRatePct ?? 0;
        if (fromText.elemental) pushElement(fromText.elemental.kind, fromText.elemental.pct);
      } else if (known) {
        if (known.damagePct) damagePct += known.damagePct * scale;
        if (known.multishotPct) multishotPct += known.multishotPct * scale;
        if (known.critChancePct) critChancePctBonus += known.critChancePct * scale;
        if (known.critDamagePct) critDamagePctBonus += known.critDamagePct * scale;
        if (known.statusChancePct) statusChancePctBonus += known.statusChancePct * scale;
        if (known.fireRatePct) fireRatePctBonus += known.fireRatePct * scale;
        if (known.elemental) pushElement(known.elemental.kind, known.elemental.pct * scale);
      }

      const utilText = slot.effectPreview ? parseWeaponUtilityFromText(slot.effectPreview) : {};
      const knownUtil = KNOWN_WEAPON_UTILITY_MODS[lowerName];
      if (utilText.magPct !== undefined || utilText.reloadPct !== undefined || utilText.rangeFlat !== undefined) {
        magPctBonus += utilText.magPct ?? 0;
        reloadPctBonus += utilText.reloadPct ?? 0;
        rangeFlatBonus += utilText.rangeFlat ?? 0;
      } else if (knownUtil) {
        if (knownUtil.magPct) magPctBonus += knownUtil.magPct * scale;
        if (knownUtil.reloadPct) reloadPctBonus += knownUtil.reloadPct * scale;
        if (knownUtil.rangeFlat) rangeFlatBonus += knownUtil.rangeFlat * scale;
      }
    }

    const activeElements: string[] = [];
    const combinedElementBonuses: ElementalBonusEntry[] = [];
    for (let i = 0; i < elemOrder.length; i += 2) {
      if (i + 1 < elemOrder.length) {
        const first = elemOrder[i];
        const second = elemOrder[i + 1];
        const pair = COMBINED_ELEMENTS[`${first}+${second}`];
        if (pair) {
          activeElements.push(pair);
          combinedElementBonuses.push({
            element: pair,
            pct: elemPctByKind[first] + elemPctByKind[second],
          });
        }
      } else {
        const single = elemOrder[i];
        const label = BASE_ELEMENT_LABELS[single];
        activeElements.push(label);
        combinedElementBonuses.push({
          element: label,
          pct: elemPctByKind[single],
        });
      }
    }

    const realDmg = finitePositiveStat(baseStats, 'totalDamage');
    const realCc = finiteNonNegativeStat(baseStats, 'criticalChance');
    const realCd = finitePositiveStat(baseStats, 'criticalMultiplier');
    const realSc = finiteNonNegativeStat(baseStats, 'procChance');
    const realRoF = finitePositiveStat(baseStats, 'fireRate');
    const realMag = finitePositiveStat(baseStats, 'magazineSize');
    const realReload = finitePositiveStat(baseStats, 'reloadTime');
    const realRange = finitePositiveStat(baseStats, 'range');
    const baseStatsKnown = realDmg !== undefined || realCc !== undefined;

    const baseCc = realCc !== undefined ? Math.round(realCc * 1000) / 10 : 25;
    const baseCd = realCd !== undefined ? Math.round(realCd * 100) / 100 : 2.0;
    const baseSc = realSc !== undefined ? Math.round(realSc * 1000) / 10 : 20;
    const baseDmg = realDmg !== undefined ? Math.round(realDmg * 10) / 10 : 100;
    const baseRoF =
      realRoF !== undefined
        ? Math.round(realRoF * 100) / 100
        : templateId === 'melee'
          ? 1.0
          : 5.0;

    const damageMult = Math.max(0.2, Math.round((1 + damagePct / 100) * 100) / 100);
    const multishotMult =
      templateId === 'melee'
        ? 1
        : Math.max(0.5, Math.round((1 + multishotPct / 100) * 100) / 100);
    const critChancePct = Math.max(0, Math.round(baseCc * (1 + critChancePctBonus / 100) * 10) / 10);
    const critMultiplier = Math.max(1.0, Math.round(baseCd * (1 + critDamagePctBonus / 100) * 100) / 100);
    const statusChancePct = Math.max(0, Math.round(baseSc * (1 + statusChancePctBonus / 100) * 10) / 10);
    const elementalMult = Math.max(1.0, Math.round((1 + elementalPctTotal / 100) * 100) / 100);
    const fireRateMult = Math.max(0.25, Math.round((1 + fireRatePctBonus / 100) * 100) / 100);
    const effectiveFireRate = Math.round(baseRoF * fireRateMult * 100) / 100;
    const moddedTotalDamage = Math.round(baseDmg * damageMult * multishotMult * elementalMult * 10) / 10;

    const moddedMagazineSize =
      realMag !== undefined ? Math.max(1, Math.round(realMag * (1 + magPctBonus / 100))) : undefined;
    const moddedReloadTime =
      realReload !== undefined
        ? Math.round((realReload / Math.max(0.25, 1 + reloadPctBonus / 100)) * 100) / 100
        : undefined;
    const moddedRange =
      realRange !== undefined
        ? Math.round(Math.max(0.5, realRange + rangeFlatBonus) * 100) / 100
        : undefined;

    const critProfile = computeCritTierProfile(critChancePct, critMultiplier);
    const avgCritMult = Math.round(critProfile.expectedMultiplier * 100) / 100;

    const procDist = computeStatusProcDistribution({
      ipsWeights: { impact: 20, puncture: 30, slash: 50 },
      elementalBonuses: combinedElementBonuses,
      statusChancePct,
      multishotMult,
      fireRate: effectiveFireRate,
    });
    const procsPerSecond = Math.round(procDist.expectedProcsPerSecond * 100) / 100;

    const conditionOverloadActive = coPerStatusPct > 0;
    const modeledStatusCount = Math.min(13, Math.max(2, activeElements.length + 2));
    const coDamage = computeConditionOverloadDamageMult({
      additiveBaseDamagePct: damagePct,
      coPerStatusPct,
      uniqueStatusCount: conditionOverloadActive ? modeledStatusCount : 0,
      factionBonusPct,
    });

    const armorMitigation = computeEnemyArmorMitigation({
      baseArmor: 2700,
      corrosiveStacks: activeElements.includes('Corrosive') ? 10 : 0,
      heatActive: activeElements.includes('Heat'),
    });

    const burstDpsIndex = Math.round(
      baseDmg * damageMult * multishotMult * elementalMult * avgCritMult * effectiveFireRate,
    );
    const sustainFactor =
      templateId === 'melee'
        ? 1.0
        : moddedMagazineSize !== undefined &&
            moddedReloadTime !== undefined &&
            effectiveFireRate > 0
          ? (moddedMagazineSize / effectiveFireRate) /
            (moddedMagazineSize / effectiveFireRate + moddedReloadTime)
          : 0.82;
    const sustainedDpsIndex = Math.round(burstDpsIndex * sustainFactor);
    const vsArmoredDpsIndex = Math.round(
      baseDmg *
        Math.max(0.2, coDamage.directHitMultiplier) *
        multishotMult *
        elementalMult *
        critProfile.expectedMultiplier *
        effectiveFireRate *
        armorMitigation.effectiveDamageMultiplier,
    );

    return {
      kind: 'weapon',
      damageMult,
      multishotMult,
      critChancePct,
      critMultiplier,
      statusChancePct,
      elementalMult,
      fireRateMult,
      avgCritMult,
      burstDpsIndex,
      sustainedDpsIndex,
      activeElements,
      critTierLabel: critProfile.dominantTierLabel,
      guaranteedCritTier: critProfile.guaranteedTier,
      nextTierCritChancePct: critProfile.nextTierChancePct,
      procsPerSecond,
      vsArmoredDpsIndex,
      conditionOverloadActive,
      ...(baseStatsKnown
        ? {
            baseStatsKnown: true,
            baseTotalDamage: baseDmg,
            moddedTotalDamage,
            baseCritChancePct: baseCc,
            baseCritMultiplier: baseCd,
            baseStatusChancePct: baseSc,
            baseFireRate: baseRoF,
            moddedFireRate: effectiveFireRate,
            ...(realMag !== undefined && moddedMagazineSize !== undefined
              ? { baseMagazineSize: Math.round(realMag), moddedMagazineSize }
              : {}),
            ...(realReload !== undefined && moddedReloadTime !== undefined
              ? { baseReloadTime: Math.round(realReload * 100) / 100, moddedReloadTime }
              : {}),
            ...(realRange !== undefined && moddedRange !== undefined
              ? { baseRange: Math.round(realRange * 100) / 100, moddedRange }
              : {}),
          }
        : {}),
    };
  }

  return undefined;
}

/**
 * Formats a standard Warframe.market buy whisper for a missing MOD or Arcane.
 */
export function buildMissingPurchaseWhisper(params: {
  sellerIngameName: string;
  itemNameEn: string;
  platinum: number;
  rank?: number;
}): string {
  const player = params.sellerIngameName.trim();
  const item = params.itemNameEn.replace(/[\r\n"]/g, ' ').trim();
  const plat = Math.max(1, Math.round(params.platinum));
  const rankTag =
    typeof params.rank === 'number' && Number.isFinite(params.rank) && params.rank >= 0
      ? ` (rank ${Math.round(params.rank)})`
      : '';
  return `/w ${player} Hi! I want to buy: "${item}"${rankTag} for ${plat} platinum. (warframe.market)`;
}

/**
 * Flags abnormally overpriced live quotes (>= 1.5x reference price and >= 10p delta).
 */
export function evaluateOverpriceGuard(
  livePrice: number | null,
  referencePrice: number | null,
): { overpriced: boolean; ratio: number | null } {
  if (
    livePrice === null ||
    referencePrice === null ||
    !Number.isFinite(livePrice) ||
    !Number.isFinite(referencePrice) ||
    referencePrice <= 0
  ) {
    return { overpriced: false, ratio: null };
  }
  const ratio = Math.round((livePrice / referencePrice) * 100) / 100;
  const overpriced = ratio >= 1.5 && livePrice - referencePrice >= 10;
  return { overpriced, ratio };
}

// Compact zero-server share code (`TLB1:<base64url>`)
const SHARE_CODE_PREFIX = 'TLB1:';
const POLARITY_TO_SHORT: Record<ModPolarity, string> = {
  none: '',
  madurai: 'm',
  vazarin: 'v',
  naramon: 'n',
  zenurik: 'z',
  unairu: 'r',
  penjaga: 'p',
  umbra: 'u',
  aura: 'a',
  universal: 'w',
};
const SHORT_TO_POLARITY: Record<string, ModPolarity> = {
  m: 'madurai',
  v: 'vazarin',
  n: 'naramon',
  z: 'zenurik',
  r: 'unairu',
  p: 'penjaga',
  u: 'umbra',
  a: 'aura',
  w: 'universal',
};

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  const b64 =
    typeof btoa === 'function'
      ? btoa(bin)
      : (() => {
          const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
          let out = '';
          for (let i = 0; i < bytes.length; i += 3) {
            const b0 = bytes[i];
            const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
            const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
            out += chars[b0 >> 2];
            out += chars[((b0 & 3) << 4) | (b1 >> 4)];
            out += i + 1 < bytes.length ? chars[((b1 & 15) << 2) | (b2 >> 6)] : '=';
            out += i + 2 < bytes.length ? chars[b2 & 63] : '=';
          }
          return out;
        })();
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(encoded: string): string {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((encoded.length + 3) % 4);
  if (typeof atob === 'function') {
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = padded.replace(/[^A-Za-z0-9+/=]/g, '');
  const padLen = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const out = new Uint8Array(Math.max(0, Math.floor((clean.length * 3) / 4) - padLen));
  let ptr = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = chars.indexOf(clean[i]);
    const c1 = chars.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? 0 : chars.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? 0 : chars.indexOf(clean[i + 3]);
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (ptr < out.length) out[ptr++] = (triple >> 16) & 0xff;
    if (ptr < out.length) out[ptr++] = (triple >> 8) & 0xff;
    if (ptr < out.length) out[ptr++] = triple & 0xff;
  }
  return new TextDecoder().decode(out);
}

export function encodeLoadoutShareCode(draft: LoadoutDraft): string {
  const compactSlots: [number, string, number, string?][] = [];
  for (const s of draft.slots) {
    if (!s.itemId && s.slotPolarity === 'none') continue;
    const pol = POLARITY_TO_SHORT[s.slotPolarity] || '';
    compactSlots.push(
      pol
        ? [s.slotIndex, s.itemId ?? '', s.targetRank, pol]
        : [s.slotIndex, s.itemId ?? '', s.targetRank],
    );
  }
  const payload = {
    v: 1,
    eq: draft.equipmentId,
    ...(draft.title ? { n: draft.title.slice(0, 80) } : {}),
    ...(draft.hasCatalystOrReactor ? {} : { o: 0 }),
    s: compactSlots,
  };
  return `${SHARE_CODE_PREFIX}${toBase64Url(JSON.stringify(payload))}`;
}

export function decodeLoadoutShareCode(
  rawCode: string,
  catalog: readonly LoadoutCatalogItem[],
  en = false,
): LoadoutDraft | null {
  const trimmed = rawCode.trim();
  const match = trimmed.match(/TLB1:[A-Za-z0-9_-]+/);
  if (!match) return null;
  try {
    const json = fromBase64Url(match[0].slice(SHARE_CODE_PREFIX.length));
    const parsed = JSON.parse(json) as {
      v?: unknown;
      eq?: unknown;
      n?: unknown;
      o?: unknown;
      s?: unknown;
    };
    if (parsed.v !== 1 || typeof parsed.eq !== 'string' || !parsed.eq.trim()) return null;
    const eq = catalog.find(c => c.id === parsed.eq);
    const templateId = resolveTemplateForCategory(eq?.category, eq?.name ?? '');
    const slots = createBlankSlotsForTemplate(templateId, /claws|利爪/i.test(eq?.name ?? ''));
    if (Array.isArray(parsed.s)) {
      for (const entry of parsed.s) {
        if (!Array.isArray(entry) || typeof entry[0] !== 'number') continue;
        const targetSlot = slots.find(s => s.slotIndex === entry[0]);
        if (!targetSlot) continue;
        if (typeof entry[1] === 'string' && entry[1].trim()) {
          targetSlot.itemId = entry[1].trim();
        }
        if (typeof entry[2] === 'number' && Number.isFinite(entry[2])) {
          targetSlot.targetRank = Math.max(0, Math.min(20, Math.round(entry[2])));
        }
        if (
          typeof entry[3] === 'string' &&
          Object.hasOwn(SHORT_TO_POLARITY, entry[3])
        ) {
          const decodedPolarity = SHORT_TO_POLARITY[entry[3]];
          const allowed =
            targetSlot.slotKind === 'arcane'
              ? false
              : targetSlot.slotKind === 'aura'
                ? true
                : decodedPolarity !== 'aura';
          if (allowed) {
            targetSlot.slotPolarity = decodedPolarity;
          }
        }
      }
    }
    const eqLabel = en ? eq?.name || eq?.zh : eq?.zh || eq?.name;
    return {
      title:
        typeof parsed.n === 'string' && parsed.n.trim()
          ? parsed.n.trim().slice(0, 80)
          : en
            ? `${eqLabel || 'Imported'} Build`
            : `${eqLabel || '导入'} 配卡`,
      equipmentId: parsed.eq.trim(),
      equipmentName: eqLabel,
      hasCatalystOrReactor: parsed.o !== 0,
      sourceLabel: en ? 'Share code import' : '分享码导入',
      slots,
    };
  } catch {
    return null;
  }
}

export type PurchaseSnapshotLike = {
  counts?: Readonly<Record<string, number>> | null;
  upgradeCountsByRank?: Readonly<Record<string, Readonly<Record<string, number>> | null>> | null;
} | null | undefined;

export type TradeReceivedItemLike = {
  name?: string;
  rawName?: string;
  rawDisplayName?: string;
  itemId?: string;
  rank?: number | null;
  rankKnown?: boolean;
};

export function getRequiredPurchaseRank(
  item: Pick<MissingPurchaseItemPlan, 'rankMode' | 'targetRank' | 'maxRank'>,
): number {
  if (item.rankMode !== 'max') return 0;
  const target = item.targetRank > 0 ? item.targetRank : item.maxRank;
  const cap = item.maxRank > 0 ? item.maxRank : target;
  return Math.max(0, Math.min(cap, Math.round(target)));
}

export function isPurchaseItemOwnedInSnapshot(
  item: Pick<MissingPurchaseItemPlan, 'itemId' | 'rankMode' | 'targetRank' | 'maxRank'>,
  snapshot: PurchaseSnapshotLike,
): boolean {
  if (!snapshot) return false;
  const requiredRank = getRequiredPurchaseRank(item);
  const byRank = snapshot.upgradeCountsByRank as
    | Record<string, Record<string, number> | null>
    | null
    | undefined;

  if (requiredRank <= 0) {
    if (snapshot.counts && (snapshot.counts[item.itemId] ?? 0) > 0) return true;
    const ranksForItem = byRank?.[item.itemId];
    return Boolean(
      ranksForItem &&
        Object.values(ranksForItem).some(v => typeof v === 'number' && v > 0),
    );
  }

  const maxCheck = Math.max(item.maxRank, requiredRank);
  const rankOwn = modRankOwnership(byRank, item.itemId, maxCheck);
  if (rankOwn.known) {
    return (rankOwn.owned ?? 0) > 0 && (rankOwn.highestRank ?? -1) >= requiredRank;
  }
  return false;
}

function normalizePurchaseTradeName(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function matchTradeReceivedForPurchaseItem(
  item: Pick<MissingPurchaseItemPlan, 'itemId' | 'nameEn' | 'nameZh' | 'rankMode' | 'targetRank' | 'maxRank'>,
  received: readonly TradeReceivedItemLike[],
): 'none' | 'confirmed' | 'needs_rank_verify' {
  const itemEn = normalizePurchaseTradeName(item.nameEn);
  const itemZh = normalizePurchaseTradeName(item.nameZh);
  const matches = received.filter(r => {
    if (r.itemId && r.itemId === item.itemId) return true;
    const rName = normalizePurchaseTradeName(r.name);
    const rRaw = normalizePurchaseTradeName(r.rawName);
    const rDisp = normalizePurchaseTradeName(r.rawDisplayName);
    return (
      (Boolean(itemEn) && (rName === itemEn || rRaw === itemEn || rDisp === itemEn)) ||
      (Boolean(itemZh) && (rName === itemZh || rRaw === itemZh || rDisp === itemZh))
    );
  });
  if (matches.length === 0) return 'none';

  const requiredRank = getRequiredPurchaseRank(item);
  if (requiredRank <= 0) return 'confirmed';

  const confirmedRanked = matches.some(
    r =>
      r.rankKnown !== false &&
      typeof r.rank === 'number' &&
      Number.isFinite(r.rank) &&
      r.rank >= requiredRank,
  );
  return confirmedRanked ? 'confirmed' : 'needs_rank_verify';
}
