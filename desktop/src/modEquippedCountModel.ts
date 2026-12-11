/**
 * Pure helper estimating how many distinct physical copies of a Mod are needed
 * simultaneously based on Warframe loadout equip-slot compatibility buckets
 * (ARCH001 pure model: no React/Tauri/DOM imports).
 *
 * A single physical Mod can be shared freely across any number of owned Warframes
 * or rifles, because only one Warframe and one Primary are equipped per mission.
 * Separate physical copies are only required across distinct simultaneous mission
 * slots (e.g., player Primary weapon vs. Sentinel weapon, or Warframe vs. Exalted
 * weapon).
 */

function equipSlotBucket(equipId: string): string {
  const id = equipId.trim();
  if (!id) return '';
  if (
    id.includes('/SentinelWeapons/') ||
    id.includes('/BeastClaws/') ||
    id.includes('/PetWeapons/') ||
    id.includes('/Scoops/') ||
    /\/Friendly\/Pets\/.*Claws/i.test(id) ||
    /\/ZanukaPets\/.*Weapon/i.test(id) ||
    /\/MoaPetComponents\/.*Weapon/i.test(id)
  ) {
    return 'companion_weapon';
  }
  if (
    id.includes('/Sentinels/') ||
    id.includes('/KubrowPets/') ||
    id.includes('/KubrowPet/') ||
    id.includes('/CatbrowPet/') ||
    id.includes('/MoaPets/') ||
    id.includes('/KavatPets/') ||
    id.includes('/Friendly/Pets/CreaturePets/') ||
    id.includes('/Friendly/Pets/ZanukaPets/') ||
    id.includes('/Powersuits/Khora/Kavat/')
  ) {
    return 'companion';
  }
  if (id.includes('/MechSuits/') || id.includes('/Powersuits/EntratiMech/')) {
    return 'necramech';
  }
  if (id.includes('/CrewShip/')) {
    return 'plexus';
  }
  if (id.includes('/HackingDevices/') || id.includes('/DataKnife')) {
    return 'parazon';
  }
  if (
    id.includes('/SpaceSuits/') ||
    id.includes('/SpaceGuns/') ||
    id.includes('/SpaceMelee/') ||
    id.includes('/Powersuits/Archwing/') ||
    id.includes('/Weapons/Tenno/Archwing/Primary/') ||
    (id.includes('/Weapons/Tenno/Archwing/Melee/') && !id.includes('/ExaltedArchScythe/'))
  ) {
    return 'archwing';
  }
  if (
    id.includes('/SpecialItems/') ||
    /\/Powersuits\/(?!Archwing\/|EntratiMech\/|Khora\/Kavat\/).+\/(?:Pistols|Rifle|Shotgun|Bow|Melee|Staff|Whip|Claws|Sword|Dagger|Fist|Exalted)/i.test(
      id,
    )
  ) {
    return 'exalted';
  }
  return 'player_main';
}

export function estimateSimultaneousEquippedModCopies(
  usedByEquipIds: readonly string[] | null | undefined,
): number {
  if (!Array.isArray(usedByEquipIds) || usedByEquipIds.length === 0) return 0;
  const buckets = new Set<string>();
  for (const rawId of usedByEquipIds) {
    if (typeof rawId !== 'string') continue;
    const bucket = equipSlotBucket(rawId);
    if (bucket) buckets.add(bucket);
  }
  return buckets.size;
}
