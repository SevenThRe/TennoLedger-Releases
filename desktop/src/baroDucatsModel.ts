import type { DemandSnapshot } from './resourceDemand.ts';
import type { ResourceRequirement } from './resourcePlan.ts';
import type { ResourcePlanSummary } from './resourceUsageModel.ts';

export const DUCATS_ITEM_ID = '/Lotus/Types/Items/MiscItems/PrimeBucks';

export type BaroOfferingKind = 'weapon' | 'mod';

export type BaroDucatOffering = {
  id: string;
  kind: BaroOfferingKind;
  ducats: number;
  primed?: boolean;
};

export type BaroDucatBreakdown = {
  craftingNeeded: number;
  craftingCount: number;
  weaponNeeded: number;
  weaponCount: number;
  modNeeded: number;
  modCount: number;
  totalNeeded: number;
};

// Official Baro Ki'Teer weapons, sentinel, and mods with Ducat costs.
export const BARO_DUCAT_OFFERINGS: readonly BaroDucatOffering[] = [
  { id: '/Lotus/Types/Sentinels/SentinelPowersuits/PrismaShadePowerSuit', kind: 'weapon', ducats: 500 },
  { id: '/Lotus/Weapons/ClanTech/Chemical/FlameThrowerWraith', kind: 'weapon', ducats: 550 },
  { id: '/Lotus/Weapons/ClanTech/Energy/VandalElectroProd', kind: 'weapon', ducats: 410 },
  { id: '/Lotus/Weapons/Corpus/Bow/Longbow/PrismaLenz/PrismaLenzWeapon', kind: 'weapon', ducats: 575 },
  { id: '/Lotus/Weapons/Corpus/LongGuns/CorpusUMP/PrismaCorpusUMP', kind: 'weapon', ducats: 400 },
  { id: '/Lotus/Weapons/Corpus/LongGuns/CrpBFG/Vandal/VandalCrpBFG', kind: 'weapon', ducats: 650 },
  { id: '/Lotus/Weapons/Corpus/LongGuns/CrpFreezeRay/Vandal/CrpFreezeRayVandalRifle', kind: 'weapon', ducats: 475 },
  { id: '/Lotus/Weapons/Corpus/LongGuns/CrpShockRifle/QuantaVandal', kind: 'weapon', ducats: 450 },
  { id: '/Lotus/Weapons/Corpus/LongGuns/Machinegun/SupraVandal', kind: 'weapon', ducats: 500 },
  { id: '/Lotus/Weapons/Corpus/Melee/CrpTonfa/CrpPrismaTonfa', kind: 'weapon', ducats: 450 },
  { id: '/Lotus/Weapons/Corpus/Melee/KickAndPunch/PrismaObex', kind: 'weapon', ducats: 500 },
  { id: '/Lotus/Weapons/Corpus/Pistols/CrpHandRL/PrismaAngstrum', kind: 'weapon', ducats: 475 },
  { id: '/Lotus/Weapons/Grineer/LongGuns/GrineerLeverActionRifle/PrismaGrinlokWeapon', kind: 'weapon', ducats: 500 },
  { id: '/Lotus/Weapons/Grineer/LongGuns/GrineerSniperRifle/VulkarWraith', kind: 'weapon', ducats: 450 },
  { id: '/Lotus/Weapons/Grineer/LongGuns/GrnOrokinRifle/GrnOrokinRifleWeapon', kind: 'weapon', ducats: 675 },
  { id: '/Lotus/Weapons/Grineer/LongGuns/VoidTraderGorgon/VTGorgon', kind: 'weapon', ducats: 600 },
  { id: '/Lotus/Weapons/Grineer/Melee/GrineerMachetteAndCleaver/PrismaDualCleavers', kind: 'weapon', ducats: 490 },
  { id: '/Lotus/Weapons/Grineer/Melee/GrineerMachetteAndCleaver/PrismaMachete', kind: 'weapon', ducats: 400 },
  { id: '/Lotus/Weapons/Grineer/Melee/GrineerMachetteAndCleaver/WraithMacheteWeapon', kind: 'weapon', ducats: 410 },
  { id: '/Lotus/Weapons/Grineer/Melee/GrnBoomerang/HalikarWraithWeapon', kind: 'weapon', ducats: 450 },
  { id: '/Lotus/Weapons/Grineer/Melee/GunBlade/GrnGunBlade/GrnGunblade', kind: 'weapon', ducats: 550 },
  { id: '/Lotus/Weapons/Grineer/Pistols/GrineerBulbousSMG/Prisma/PrismaTwinGremlinsWeapon', kind: 'weapon', ducats: 500 },
  { id: '/Lotus/Weapons/Grineer/Pistols/WraithSingleViper/WraithSingleViper', kind: 'weapon', ducats: 400 },
  { id: '/Lotus/Weapons/Tenno/Archwing/Melee/VoidTraderArchsword/VTArchSwordWeapon', kind: 'weapon', ducats: 550 },
  { id: '/Lotus/Weapons/Tenno/Archwing/Primary/ArchwingHeavyPistols/Prisma/PrismaArchHeavyPistols', kind: 'weapon', ducats: 525 },
  { id: '/Lotus/Weapons/Tenno/Melee/Warfan/TnMoonWarfan/MoonWarfanWeapon', kind: 'weapon', ducats: 410 },
  { id: '/Lotus/Weapons/Tenno/Pistols/ConclaveLeverPistol/ConclaveLeverPistol', kind: 'weapon', ducats: 500 },
  { id: '/Lotus/Weapons/VoidTrader/PrismaGrakata', kind: 'weapon', ducats: 610 },
  { id: '/Lotus/Weapons/VoidTrader/PrismaSkana', kind: 'weapon', ducats: 510 },
  { id: '/Lotus/Weapons/VoidTrader/VTDetron', kind: 'weapon', ducats: 500 },
  { id: '/Lotus/Types/Sentinels/SentinelPrecepts/PrimedRegen', kind: 'mod', ducats: 300, primed: true },
  { id: '/Lotus/Upgrades/CosmeticEnhancers/Peculiars/DissolveEnemyMod', kind: 'mod', ducats: 228 },
  { id: '/Lotus/Upgrades/CosmeticEnhancers/Peculiars/EvilSpiritMod', kind: 'mod', ducats: 250 },
  { id: '/Lotus/Upgrades/Mods/Archwing/Expert/ArchwingSuitAbilityStrengthModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Archwing/Rifle/Expert/ArchwingRifleAmmoMaxModExpert', kind: 'mod', ducats: 390, primed: true },
  { id: '/Lotus/Upgrades/Mods/Archwing/Rifle/Expert/ArchwingRifleDamageAmountModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Archwing/Rifle/Expert/ArchwingWeaponFireDamageModExpert', kind: 'mod', ducats: 390, primed: true },
  { id: '/Lotus/Upgrades/Mods/Archwing/Rifle/Expert/ArchwingWeaponFreezeDamageModExpert', kind: 'mod', ducats: 390, primed: true },
  { id: '/Lotus/Upgrades/Mods/Archwing/Rifle/Expert/ArchwingWeaponToxinDamageModExpert', kind: 'mod', ducats: 390, primed: true },
  { id: '/Lotus/Upgrades/Mods/Archwing/Rifle/PrimedArchwingDamageOnReloadMod', kind: 'mod', ducats: 375, primed: true },
  { id: '/Lotus/Upgrades/Mods/Archwing/Rifle/PrimedArchwingRifleFireIterationsMod', kind: 'mod', ducats: 400, primed: true },
  { id: '/Lotus/Upgrades/Mods/Melee/DualStat/ElectEventMeleeMod', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Melee/DualStat/FireEventMeleeMod', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Melee/Expert/WeaponImpactDamageModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeDamageModExpert', kind: 'mod', ducats: 385, primed: true },
  { id: '/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeFactionDamageCorpusExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeFactionDamageCorruptedExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeFactionDamageGrineerExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeFactionDamageInfestedExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeFactionDamageMurmursExpert', kind: 'mod', ducats: 375, primed: true },
  { id: '/Lotus/Upgrades/Mods/Melee/Expert/WeaponMeleeRangeIncModExpert', kind: 'mod', ducats: 300, primed: true },
  { id: '/Lotus/Upgrades/Mods/Melee/Expert/WeaponToxinDamageModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Melee/WeaponEventMeleeImpactDamageMod', kind: 'mod', ducats: 400 },
  { id: '/Lotus/Upgrades/Mods/Melee/WeaponEventSlashDamageMod', kind: 'mod', ducats: 375 },
  { id: '/Lotus/Upgrades/Mods/Melee/WeaponGlaiveOnKillBuffSecondary', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Melee/WeaponGlaiveOnSixKillsBuffSecondary', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Melee/WeaponGlaiveSecondaryHeadshotKillMod', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Pistol/DualStat/ElectEventPistolMod', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Pistol/DualStat/FireEventPistolMod', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Pistol/Event/AmbulasEvent/Expert/SecondaryExplosionRadiusModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/PrimedWeaponCritDamageMod', kind: 'mod', ducats: 400, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/PrimedWeaponElectricityDamageMod', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/WeaponClipMaxModExpert', kind: 'mod', ducats: 280, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/WeaponCritChanceModBeginnerExpert', kind: 'mod', ducats: 400, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/WeaponFireDamageModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/WeaponPistolConvertAmmoModExpert', kind: 'mod', ducats: 400, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/WeaponPistolFactionDamageCorpusExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/WeaponPistolFactionDamageCorruptedExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/WeaponPistolFactionDamageGrineerExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/WeaponPistolFactionDamageInfestedExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/WeaponPistolFactionDamageMurmursExpert', kind: 'mod', ducats: 375, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/WeaponRecoilReductionModExpert', kind: 'mod', ducats: 300, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/Expert/WeaponReloadSpeedModExpert', kind: 'mod', ducats: 375, primed: true },
  { id: '/Lotus/Upgrades/Mods/Pistol/WeaponEventPistolImpactDamageMod', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Pistol/WeaponEventSlashDamageMod', kind: 'mod', ducats: 375 },
  { id: '/Lotus/Upgrades/Mods/Rifle/BowMultiShotOnHitMod', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Rifle/DualStat/ElectEventRifleMod', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Rifle/DualStat/FireEventRifleMod', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Rifle/EventSniperReloadDamageMod', kind: 'mod', ducats: 2995 },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/PrimedWeaponFactionDamageCorpus', kind: 'mod', ducats: 400, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/PrimedWeaponFactionDamageCorrupted', kind: 'mod', ducats: 400, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/PrimedWeaponFactionDamageGrineer', kind: 'mod', ducats: 400, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/PrimedWeaponFactionDamageInfested', kind: 'mod', ducats: 400, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/PrimedWeaponFactionDamageMurmurs', kind: 'mod', ducats: 375, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/WeaponClipMaxModExpert', kind: 'mod', ducats: 280, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/WeaponFreezeDamageModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/WeaponIncreaseRadialExplosionModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/WeaponRecoilReductionModExpert', kind: 'mod', ducats: 300, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/WeaponReloadSpeedModExpert', kind: 'mod', ducats: 375, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/WeaponRifleConvertAmmoModExpert', kind: 'mod', ducats: 400, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/Expert/WeaponSnipersConvertAmmoModExpert', kind: 'mod', ducats: 400, primed: true },
  { id: '/Lotus/Upgrades/Mods/Rifle/WeaponEventRifleImpactDamageMod', kind: 'mod', ducats: 330 },
  { id: '/Lotus/Upgrades/Mods/Rifle/WeaponEventSlashDamageMod', kind: 'mod', ducats: 375 },
  { id: '/Lotus/Upgrades/Mods/Sentinel/Kubrow/Expert/KubrowPackLeaderExpertMod', kind: 'mod', ducats: 300, primed: true },
  { id: '/Lotus/Upgrades/Mods/Sentinel/SentinelLootRadarEnemyRadarExpertMod', kind: 'mod', ducats: 300, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/DualStat/ElectEventShotgunMod', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Shotgun/DualStat/FireEventShotgunMod', kind: 'mod', ducats: 300 },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponClipMaxModExpert', kind: 'mod', ducats: 280, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponCritDamageModExpert', kind: 'mod', ducats: 280, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponDamageAmountModExpert', kind: 'mod', ducats: 300, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponElectricityDamageModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponFreezeDamageModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponRecoilReductionModExpert', kind: 'mod', ducats: 300, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponReloadSpeedModExpert', kind: 'mod', ducats: 300, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponShotgunConvertAmmoModExpert', kind: 'mod', ducats: 400, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponShotgunFactionDamageCorpusExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponShotgunFactionDamageCorruptedExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponShotgunFactionDamageGrineerExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponShotgunFactionDamageInfestedExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/Expert/WeaponShotgunFactionDamageMurmursExpert', kind: 'mod', ducats: 375, primed: true },
  { id: '/Lotus/Upgrades/Mods/Shotgun/WeaponEventShotgunImpactDamageMod', kind: 'mod', ducats: 365 },
  { id: '/Lotus/Upgrades/Mods/Shotgun/WeaponEventSlashDamageMod', kind: 'mod', ducats: 375 },
  { id: '/Lotus/Upgrades/Mods/Warframe/Expert/AvatarAbilityDurationModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Warframe/Expert/AvatarPowerMaxModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Upgrades/Mods/Warframe/Expert/AvatarShieldMaxModExpert', kind: 'mod', ducats: 350, primed: true },
  { id: '/Lotus/Weapons/Tenno/Melee/MeleeTrees/AxeCmbThreeMeleeTree', kind: 'mod', ducats: 385 },
  { id: '/Lotus/Weapons/Tenno/Melee/MeleeTrees/ClawCmbTwoMeleeTree', kind: 'mod', ducats: 385 },
  { id: '/Lotus/Weapons/Tenno/Melee/MeleeTrees/GlaiveCmbTwoMeleeTree', kind: 'mod', ducats: 385 },
];

export const BARO_OFFERING_BY_ID: ReadonlyMap<string, BaroDucatOffering> = new Map(
  BARO_DUCAT_OFFERINGS.map((entry) => [entry.id, entry]),
);

export function isBaroOfferingSatisfied(
  offering: BaroDucatOffering,
  snapshot: DemandSnapshot | null | undefined,
  items: ReadonlyMap<string, { maxRank?: number }>,
  scope: 'remaining' | 'favorites',
): boolean {
  const ownedCount = snapshot?.counts?.[offering.id] ?? 0;
  if (ownedCount > 0) return true;
  if (scope === 'remaining' && offering.kind === 'weapon') {
    const maxRank = items.get(offering.id)?.maxRank ?? 0;
    if (maxRank > 0 && (snapshot?.ranks?.[offering.id] ?? 0) >= maxRank) return true;
  }
  return false;
}

export function collectBaroDucatDemand(
  snapshot: DemandSnapshot | null | undefined,
  items: ReadonlyMap<string, { maxRank?: number }>,
  scope: 'remaining' | 'favorites',
): BaroDucatOffering[] {
  if (!snapshot) return [];
  const favoriteSet = scope === 'favorites' ? new Set(snapshot.favorites ?? []) : null;
  const needed: BaroDucatOffering[] = [];
  for (const offering of BARO_DUCAT_OFFERINGS) {
    if (favoriteSet && !favoriteSet.has(offering.id)) continue;
    if (isBaroOfferingSatisfied(offering, snapshot, items, scope)) continue;
    needed.push(offering);
  }
  return needed;
}

export function mergeBaroDucatRequirement(
  plan: ResourcePlanSummary | null | undefined,
  snapshot: DemandSnapshot | null | undefined,
  items: ReadonlyMap<string, { maxRank?: number }>,
  scope: 'remaining' | 'favorites',
  includeBaro = true,
): ResourcePlanSummary | null | undefined {
  if (!plan || !plan.inventoryKnown || !includeBaro) return plan;
  const baroNeeds = collectBaroDucatDemand(snapshot, items, scope);
  if (!baroNeeds.length) return plan;

  const base = plan.requirements[DUCATS_ITEM_ID];
  const owned = snapshot?.counts?.[DUCATS_ITEM_ID] ?? base?.owned ?? 0;
  const pending = base?.pending ?? 0;
  const fromBatches = base?.fromBatches ?? 0;
  const usedBy = base ? [...base.usedBy] : [];
  const usedSet = new Set(usedBy);
  const demandByGoal: Record<string, number> = base?.demandByGoal ? { ...base.demandByGoal } : {};

  let extraNeeded = 0;
  for (const entry of baroNeeds) {
    if (usedSet.has(entry.id)) continue;
    usedSet.add(entry.id);
    usedBy.push(entry.id);
    demandByGoal[entry.id] = entry.ducats;
    extraNeeded += entry.ducats;
  }
  if (extraNeeded <= 0) return plan;

  const needed = (base?.needed ?? 0) + extraNeeded;
  const allocated = Math.min(owned, needed);
  const missing = Math.max(0, needed - allocated - pending - fromBatches);
  const merged: ResourceRequirement = {
    needed,
    owned,
    allocated,
    pending,
    fromBatches,
    missing,
    crafts: base?.crafts ?? 0,
    usedBy,
    ...(base?.reusable ? { reusable: true } : {}),
    demandByGoal,
  };
  return {
    ...plan,
    requirements: {
      ...plan.requirements,
      [DUCATS_ITEM_ID]: merged,
    },
  };
}

export function summarizeDucatBreakdown(
  requirement: ResourceRequirement | null | undefined,
): BaroDucatBreakdown {
  let craftingNeeded = 0;
  let craftingCount = 0;
  let weaponNeeded = 0;
  let weaponCount = 0;
  let modNeeded = 0;
  let modCount = 0;
  if (!requirement?.usedBy.length) {
    return { craftingNeeded, craftingCount, weaponNeeded, weaponCount, modNeeded, modCount, totalNeeded: 0 };
  }
  const byGoal = requirement.demandByGoal;
  for (const id of requirement.usedBy) {
    const qty = byGoal?.[id] ?? 0;
    const baro = BARO_OFFERING_BY_ID.get(id);
    if (baro?.kind === 'weapon') {
      weaponCount += 1;
      weaponNeeded += qty;
    } else if (baro?.kind === 'mod') {
      modCount += 1;
      modNeeded += qty;
    } else {
      craftingCount += 1;
      craftingNeeded += qty;
    }
  }
  return {
    craftingNeeded,
    craftingCount,
    weaponNeeded,
    weaponCount,
    modNeeded,
    modCount,
    totalNeeded: craftingNeeded + weaponNeeded + modNeeded,
  };
}
