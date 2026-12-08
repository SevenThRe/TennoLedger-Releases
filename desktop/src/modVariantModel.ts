export type ModVariantKind = 'standard' | 'flawed' | 'legacy';

export type ModVariantInput = {
  id: string;
  name?: string | null;
  rarity?: string | null;
  hidden?: boolean;
};

const FLAWED_MOD_RE = /(?:\/Beginner\/|Beginner$)/i;
const INTERMEDIATE_MOD_RE = /(?:\/Intermediate\/|Intermediate$)/i;
const EXPERT_LEGACY_RE = /(?:\/Expert\/.*Expert$|Expert$)/i;
const RAILJACK_UNFUSED_RE =
  /(?:Innate(?:Damage|FireRate)RandomMod$|\/Railjack\/(?:Engineering|Gunnery|Piloting)\/Base)/i;

const INTERNAL_LEGACY_MOD_IDS = new Set<string>([
  '/Lotus/Upgrades/Mods/Melee/WeaponMeleeDamageOnHeavyKillMod',
  '/Lotus/Upgrades/Tau/HealthPickupGivesArmourMax',
  '/Lotus/Upgrades/Mods/Nemesis/AvatarSentientArmourMod',
]);

// Known real obtainable MODs placed under /Expert/ that should never be hidden as legacy
const OBTAINABLE_EXPERT_OVERRIDE_IDS = new Set<string>([
  '/Lotus/Upgrades/Mods/Melee/Expert/WeaponCritChanceSPMod',
]);

export function classifyModVariant(input: ModVariantInput): ModVariantKind {
  const id = input.id ?? '';
  if (!id) return 'standard';
  if (OBTAINABLE_EXPERT_OVERRIDE_IDS.has(id)) return 'standard';
  if (INTERNAL_LEGACY_MOD_IDS.has(id)) return 'legacy';

  const name = (input.name ?? '').trim();
  if (name === 'Unfused Artifact' || RAILJACK_UNFUSED_RE.test(id)) {
    return 'legacy';
  }
  if (FLAWED_MOD_RE.test(id)) {
    return 'flawed';
  }
  if (INTERMEDIATE_MOD_RE.test(id)) {
    return 'legacy';
  }

  const isRealPrimedOrGalvanized =
    input.rarity === 'Legendary' ||
    /^(?:Primed|Galvanized)\b/i.test(name) ||
    /SPMod$/i.test(id);
  if (!isRealPrimedOrGalvanized && EXPERT_LEGACY_RE.test(id)) {
    return 'legacy';
  }

  return 'standard';
}

export function isLegacyOrFlawedMod(input: ModVariantInput): boolean {
  return classifyModVariant(input) !== 'standard';
}

export function isObtainableMod(input: ModVariantInput): boolean {
  if (OBTAINABLE_EXPERT_OVERRIDE_IDS.has(input.id)) return true;
  if (input.hidden) return false;
  return classifyModVariant(input) === 'standard';
}

export function modVariantSuffix(kind: ModVariantKind, en: boolean): string {
  if (kind === 'flawed') return en ? ' (Flawed)' : '（瑕）';
  if (kind === 'legacy') return en ? ' (Legacy)' : '（旧版）';
  return '';
}

export function modVariantBadge(kind: ModVariantKind, en: boolean): string {
  if (kind === 'flawed') {
    return en ? 'Flawed · Untradable / Retired' : '瑕 · 不可交易 / 旧版';
  }
  if (kind === 'legacy') {
    return en ? 'Legacy Variant · Unobtainable' : '旧版变体 · 无法获取';
  }
  return '';
}

export function appendModVariantLabel(
  label: string,
  input: ModVariantInput,
  en: boolean,
): string {
  const kind = classifyModVariant(input);
  if (kind === 'standard' || !label) return label;
  const suffix = modVariantSuffix(kind, en);
  if (label.endsWith(suffix)) return label;
  if (en && /\((?:Flawed|Legacy)\)$/i.test(label)) return label;
  if (!en && /（(?:瑕|旧版)）$/.test(label)) return label;
  return `${label}${suffix}`;
}
