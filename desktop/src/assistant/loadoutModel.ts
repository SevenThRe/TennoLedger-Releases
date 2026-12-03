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
import type { ShardFrame } from '../archonModel.ts';
import type { PlannerMod } from '../modPlannerModel.ts';
import { modRankOwnership, modUpgradeCost } from '../modUpgradePlan.ts';
import type { Riven } from '../rivenModel.ts';
import { searchText } from '../searchText.ts';

export type ModPolarity =
  | 'none'
  | 'madurai'
  | 'vazarin'
  | 'naramon'
  | 'zenurik'
  | 'unairu'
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

export type ResolvedBuildLoadout = {
  draft: LoadoutDraft;
  templateId: LoadoutTemplateId;
  equipment: {
    id: string;
    name: string;
    zh?: string;
    category: string;
    image?: string;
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
  const raw = Math.max(0, Math.round(baseDrain) + Math.max(0, Math.round(rank)));
  const isBonusSlot = slotKind === 'aura' || slotKind === 'stance' || slotKind === 'posture';

  if (slotPolarity === 'none' || modPolarity === 'none') {
    return { effectiveDrain: raw, match: 'neutral' };
  }

  const matches =
    slotPolarity === modPolarity ||
    slotPolarity === 'universal' ||
    (isBonusSlot && slotPolarity === 'aura');

  if (matches) {
    return {
      effectiveDrain: isBonusSlot ? raw * 2 : Math.ceil(raw / 2),
      match: 'match',
    };
  }
  return {
    effectiveDrain: isBonusSlot ? Math.round(raw * 0.8) : Math.round(raw * 1.25),
    match: 'mismatch',
  };
}

export function isModCompatibleWithEquipment(
  modItem: LoadoutCatalogItem,
  equipment: Pick<LoadoutCatalogItem, 'name' | 'zh' | 'category'>,
  slotKind: LoadoutSlotKind,
): boolean {
  if (slotKind === 'arcane') {
    if ((modItem.category ?? '').toLowerCase() !== 'arcane') return false;
    const eqCat = (equipment.category ?? '').toLowerCase();
    const arcCat = (modItem.arcane?.category ?? '').toLowerCase();
    if (!arcCat) return true;
    if (eqCat === 'warframe') return arcCat.includes('warframe') || !/(primary|secondary|melee|zaw|kitgun|amp)/i.test(arcCat);
    if (eqCat === 'primary') return arcCat.includes('primary') || arcCat.includes('bow') || arcCat.includes('shotgun');
    if (eqCat === 'secondary') return arcCat.includes('secondary') || arcCat.includes('kitgun');
    if (eqCat === 'melee') return arcCat.includes('melee') || arcCat.includes('zaw');
    return true;
  }

  if ((modItem.category ?? '').toLowerCase() !== 'mod') return false;
  const compat = (modItem.mod?.compatName ?? '').trim().toLowerCase();
  if (!compat || compat === 'any') return true;

  if (slotKind === 'aura') return compat === 'aura';
  if (compat === 'aura') return false;
  const eqCat = (equipment.category ?? '').toLowerCase();
  const eqNameLower = equipment.name.toLowerCase();
  const eqBaseLower = eqNameLower.replace(/\s+(prime|umbra)$/i, '').trim();

  if (compat === eqNameLower || compat === eqBaseLower) return true;

  if (eqCat === 'warframe') {
    return compat === 'warframe';
  }
  if (eqCat === 'primary') {
    return ['primary', 'rifle', 'shotgun', 'bow', 'sniper', 'assault rifle', 'launcher', 'beam'].includes(compat);
  }
  if (eqCat === 'secondary') {
    return ['secondary', 'pistol', 'tome', 'dual pistols'].includes(compat);
  }
  if (eqCat === 'melee') {
    return compat.includes('melee') || compat === 'stance' || compat === 'sword' || compat === 'nikana' || compat === 'glaive';
  }
  if (eqCat === 'sentinel') {
    return ['companion', 'robotic', 'sentinel'].includes(compat);
  }
  if (eqCat === 'pet') {
    return ['companion', 'beast', 'kubrow', 'kavat', 'vulpaphyla', 'predasite', 'moa', 'hound', 'robotic'].includes(compat);
  }
  if (eqCat === 'sentinelweapon') {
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
};

const BASE_MOD_EXCLUSION_FAMILIES: Readonly<Record<string, string>> = {
  serration: 'serration',
  'split chamber': 'split_chamber',
  'point blank': 'point_blank',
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

export function resolveBuildLoadout(params: {
  draft: LoadoutDraft;
  catalog: readonly LoadoutCatalogItem[];
  plannerMods?: readonly PlannerMod[];
  tradableSlugs?: Readonly<Record<string, string>>;
  marketPrices?: Readonly<Record<string, number>>;
  itemDetails?: Readonly<Record<string, { drops?: readonly { location: string; chance?: number }[] }>>;
  inventory?: LoadoutInventoryInput;
  en?: boolean;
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
  } = params;

  const byId = new Map(catalog.map(item => [item.id, item]));
  const plannerById = new Map(plannerMods.map(m => [m.id, m]));
  const favoriteSet = new Set(inventory?.favorites ?? []);
  const rivenById = new Map((inventory?.rivens ?? []).map(r => [r.id, r]));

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
      ownedHighestRank = rankOwn.known
        ? rankOwn.highestRank
        : countFallback > 0
          ? (isArcane ? Math.min(maxRank, Math.floor(Math.sqrt(countFallback * 2))) : 0)
          : null;

      if ((ownedCount ?? 0) <= 0) {
        if (tradable) {
          status = 'missing_tradable';
          missingTradableCount += 1;
          if (estimatedPrice !== null) estimatedMissingPlatinum += estimatedPrice;
        } else {
          status = 'missing_untradable';
          missingUntradableCount += 1;
        }
      } else if (!isArcane && ownedHighestRank !== null && ownedHighestRank < clampedRank) {
        status = 'owned_underleveled';
        underleveledCount += 1;
        const mult = pMod?.rarityMultiplier ?? (item.mod?.rarity === 'Legendary' ? 4 : item.mod?.rarity === 'Rare' ? 3 : item.mod?.rarity === 'Uncommon' ? 2 : 1);
        const cost = modUpgradeCost(ownedHighestRank, clampedRank, mult);
        endoNeeded = cost?.endo ?? 0;
        creditsNeeded = cost?.credits ?? 0;
        totalEndoNeeded += endoNeeded;
        totalCreditsNeeded += creditsNeeded;
      } else {
        status = 'owned_ready';
        ownedReadyCount += 1;
      }
    }

    const levelEntry = pMod?.levels?.find(l => l.rank === clampedRank) ?? pMod?.levels?.at(-1);
    const effectPreview =
      (!en && levelEntry?.textZh) ||
      levelEntry?.text ||
      item.mod?.levelStats?.[clampedRank]?.stats?.join(' · ') ||
      item.mod?.levelStats?.at(-1)?.stats?.join(' · ');

    const firstSource = pMod?.sources?.[0];
    const detailDrop = itemDetails[item.id]?.drops?.[0];
    const dropHint = firstSource
      ? `${firstSource.location}${firstSource.rotation ? ` (${firstSource.rotation})` : ''}${firstSource.chance != null ? ` ${firstSource.chance}%` : ''}`
      : detailDrop
        ? `${detailDrop.location}${detailDrop.chance != null ? ` ${(detailDrop.chance * 100).toFixed(1)}%` : ''}`
        : undefined;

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
      cardImage: item.mod?.cardImage ?? item.image ?? item.mod?.wikiaThumbnail ?? item.imageUrl,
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
    templateId === 'warframe'
      ? inventory?.archonShardFrames?.find(f => f.itemId === draft.equipmentId)
      : undefined;

  return {
    draft,
    templateId,
    equipment: {
      id: eqItem?.id ?? draft.equipmentId,
      name: eqName,
      ...(eqItem?.zh ? { zh: eqItem.zh } : {}),
      category: eqCat,
      image: eqItem?.image ?? eqItem?.imageUrl,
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
  };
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
        if (typeof entry[3] === 'string' && SHORT_TO_POLARITY[entry[3]]) {
          targetSlot.slotPolarity = SHORT_TO_POLARITY[entry[3]];
        }
      }
    }
    return {
      title:
        typeof parsed.n === 'string' && parsed.n.trim()
          ? parsed.n.trim().slice(0, 80)
          : `${eq?.zh || eq?.name || 'Imported'} 配卡`,
      equipmentId: parsed.eq.trim(),
      equipmentName: eq?.zh || eq?.name,
      hasCatalystOrReactor: parsed.o !== 0,
      sourceLabel: '分享码导入',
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
