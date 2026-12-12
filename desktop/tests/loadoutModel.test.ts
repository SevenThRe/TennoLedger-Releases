import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeLoadoutStatSummary,
  computeSlotDrain,
  decodeLoadoutShareCode,
  encodeLoadoutShareCode,
  isModCompatibleWithEquipment,
  normalizePolarity,
  resolveBuildLoadout,
  sanitizeModEffectText,
  type LoadoutCatalogItem,
  type ModPolarity,
} from '../src/assistant/loadoutModel.ts';

const WARFRAME: LoadoutCatalogItem = {
  id: '/Lotus/Powersuits/Saryn/SarynPrime',
  name: 'Saryn Prime',
  zh: '剧毒之触 Prime',
  category: 'Warframe',
};

const MELEE: LoadoutCatalogItem = {
  id: '/Lotus/Weapons/Tenno/Melee/GlaivePrime',
  name: 'Glaive Prime',
  zh: '战刃 Prime',
  category: 'Melee',
};

const BEAST_CLAWS: LoadoutCatalogItem = {
  id: '/Lotus/Types/Friendly/Pets/KavatClaws',
  name: 'Smeeta Claws',
  zh: '柴郡库娃利爪',
  category: 'SentinelWeapon',
};

test('computeSlotDrain handles negative baseDrain on Aura, Stance, and Posture mods', () => {
  // Brief Respite in catalog.json has baseDrain: -2, fusionLimit: 5 -> raw = |(-2)| + 5 = 7
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'aura',
      slotPolarity: 'zenurik',
      modPolarity: 'zenurik',
      baseDrain: -2,
      rank: 5,
    }),
    { effectiveDrain: 14, match: 'match' },
  );
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'aura',
      slotPolarity: 'none',
      modPolarity: 'zenurik',
      baseDrain: -2,
      rank: 5,
    }),
    { effectiveDrain: 7, match: 'neutral' },
  );
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'aura',
      slotPolarity: 'madurai',
      modPolarity: 'zenurik',
      baseDrain: -2,
      rank: 5,
    }),
    { effectiveDrain: 5, match: 'mismatch' },
  );

  // Stance mod: baseDrain: -2, rank: 3 -> raw = 5, match = 10, neutral = 5, mismatch = 4
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'stance',
      slotPolarity: 'madurai',
      modPolarity: 'madurai',
      baseDrain: -2,
      rank: 3,
    }),
    { effectiveDrain: 10, match: 'match' },
  );
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'stance',
      slotPolarity: 'vazarin',
      modPolarity: 'madurai',
      baseDrain: -2,
      rank: 3,
    }),
    { effectiveDrain: 4, match: 'mismatch' },
  );

  // Beast Posture mod: baseDrain: -2, rank: 3, penjaga polarity match -> 10
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'posture',
      slotPolarity: 'penjaga',
      modPolarity: 'penjaga',
      baseDrain: -2,
      rank: 3,
    }),
    { effectiveDrain: 10, match: 'match' },
  );

  // Non-bonus slot clamps negative baseDrain to 0 instead of taking abs
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'main',
      slotPolarity: 'none',
      modPolarity: 'madurai',
      baseDrain: -2,
      rank: 5,
    }),
    { effectiveDrain: 5, match: 'neutral' },
  );
});

test('computeSlotDrain matches universal Aura polarity mod against any non-none Aura slot polarity', () => {
  const slotPolarities: ModPolarity[] = [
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
  for (const slotPolarity of slotPolarities) {
    assert.deepEqual(
      computeSlotDrain({
        slotKind: 'aura',
        slotPolarity,
        modPolarity: 'aura',
        baseDrain: -2,
        rank: 5,
      }),
      { effectiveDrain: 14, match: 'match' },
      `universal aura mod should match ${slotPolarity} aura slot`,
    );
  }

  // Unpolarized Aura slot remains neutral
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'aura',
      slotPolarity: 'none',
      modPolarity: 'aura',
      baseDrain: -2,
      rank: 5,
    }),
    { effectiveDrain: 7, match: 'neutral' },
  );
});

test('penjaga polarity works in normalizePolarity, computeSlotDrain, and TLB1 share codes', () => {
  assert.equal(normalizePolarity('penjaga'), 'penjaga');
  assert.equal(normalizePolarity('Penjaga'), 'penjaga');
  assert.equal(normalizePolarity('y'), 'penjaga');
  assert.equal(normalizePolarity('precept'), 'penjaga');

  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'main',
      slotPolarity: 'penjaga',
      modPolarity: 'penjaga',
      baseDrain: 4,
      rank: 5,
    }),
    { effectiveDrain: 5, match: 'match' },
  );
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'main',
      slotPolarity: 'madurai',
      modPolarity: 'penjaga',
      baseDrain: 4,
      rank: 5,
    }),
    { effectiveDrain: 11, match: 'mismatch' },
  );

  const catalog: LoadoutCatalogItem[] = [
    BEAST_CLAWS,
    {
      id: '/Lotus/Types/Friendly/Pets/BeastWeapons/Stances/BeastVIPStance',
      name: 'Assassin Posture',
      category: 'Mod',
      mod: { polarity: 'penjaga', baseDrain: -2, fusionLimit: 3, compatName: 'Claws' },
    },
  ];
  const code = encodeLoadoutShareCode({
    title: 'Beast Claws',
    equipmentId: BEAST_CLAWS.id,
    hasCatalystOrReactor: true,
    slots: [
      {
        slotIndex: 0,
        slotKind: 'posture',
        slotPolarity: 'penjaga',
        itemId: catalog[1].id,
        targetRank: 3,
      },
    ],
  });
  const decoded = decodeLoadoutShareCode(code, catalog);
  assert.ok(decoded);
  assert.equal(decoded.slots[0].slotPolarity, 'penjaga');
  assert.equal(decoded.slots[0].itemId, catalog[1].id);
});

test('isModCompatibleWithEquipment supports all 27+ melee weapon-class compatNames and gates stance slots', () => {
  const meleeWeaponClasses = [
    'Assault Saw',
    'Bayonet',
    'Blade And Whip',
    'Claws',
    'Daggers',
    'Dual Daggers',
    'Dual Nikanas',
    'Dual Swords',
    'Fists',
    'Glaives',
    'Gunblade',
    'Hammers',
    'Heavy Blade',
    'Heavy Scythe',
    'Machetes',
    'Nikanas',
    'Nunchaku',
    'Polearms',
    'Rapiers',
    'Scythes',
    'Sparring',
    'Staves',
    'Sword And Shield',
    'Swords',
    'Tonfas',
    'Two-Handed Nikana',
    'Warfans',
    'Whips',
  ];

  for (const compatName of meleeWeaponClasses) {
    const stanceMod: LoadoutCatalogItem = {
      id: `/test/stance/${compatName}`,
      name: `${compatName} Stance`,
      category: 'Mod',
      mod: { compatName, baseDrain: -2, polarity: 'madurai', fusionLimit: 3 },
    };
    assert.equal(
      isModCompatibleWithEquipment(stanceMod, MELEE, 'stance'),
      true,
      `stance slot should accept ${compatName}`,
    );
    assert.equal(
      isModCompatibleWithEquipment(stanceMod, MELEE, 'main'),
      false,
      `main slot should reject negative-drain stance ${compatName}`,
    );
  }

  // Non-stance melee weapon-class mods (positive baseDrain) fit main slot, NOT stance slot
  const covertLethality: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Melee/CovertLethality',
    name: 'Covert Lethality',
    category: 'Mod',
    mod: { compatName: 'Daggers', baseDrain: 10, polarity: 'madurai', fusionLimit: 3 },
  };
  assert.equal(isModCompatibleWithEquipment(covertLethality, MELEE, 'main'), true);
  assert.equal(isModCompatibleWithEquipment(covertLethality, MELEE, 'stance'), false);

  const pressurePoint: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Melee/PressurePoint',
    name: 'Pressure Point',
    category: 'Mod',
    mod: { compatName: 'Melee', baseDrain: 4, polarity: 'madurai', fusionLimit: 5 },
  };
  assert.equal(isModCompatibleWithEquipment(pressurePoint, MELEE, 'main'), true);
  assert.equal(isModCompatibleWithEquipment(pressurePoint, MELEE, 'stance'), false);

  // Beast Claw Posture (penjaga) fits Beast Claws posture slot, NOT melee stance slot
  const assassinPosture: LoadoutCatalogItem = {
    id: '/Lotus/Types/Friendly/Pets/BeastWeapons/Stances/BeastVIPStance',
    name: 'Assassin Posture',
    category: 'Mod',
    mod: { compatName: 'Claws', baseDrain: -2, polarity: 'penjaga', fusionLimit: 3 },
  };
  assert.equal(isModCompatibleWithEquipment(assassinPosture, MELEE, 'stance'), false);
  assert.equal(isModCompatibleWithEquipment(assassinPosture, BEAST_CLAWS, 'posture'), true);

  // Archmelee mod must NOT match normal Melee
  const archmeleeMod: LoadoutCatalogItem = {
    id: '/test/archmelee',
    name: 'Astral Autopsy',
    category: 'Mod',
    mod: { compatName: 'Archmelee', baseDrain: 10, polarity: 'vazarin', fusionLimit: 0 },
  };
  assert.equal(isModCompatibleWithEquipment(archmeleeMod, MELEE, 'main'), false);
});

test('isModCompatibleWithEquipment excludes Operator, Bow, and Shotgun arcanes from Warframe arcane slots', () => {
  const warframeArcane: LoadoutCatalogItem = {
    id: '/test/arcane/energize',
    name: 'Arcane Energize',
    category: 'Arcane',
    arcane: { maximumRank: 5, category: 'Warframe Arcane' },
  };
  const genericArcane: LoadoutCatalogItem = {
    id: '/test/arcane/generic',
    name: 'Arcane Shield',
    category: 'Arcane',
    arcane: { maximumRank: 5, category: 'Arcane' },
  };
  const operatorArcane: LoadoutCatalogItem = {
    id: '/test/arcane/magus-elevate',
    name: 'Magus Elevate',
    category: 'Arcane',
    arcane: { maximumRank: 5, category: 'Operator Arcane' },
  };
  const bowArcane: LoadoutCatalogItem = {
    id: '/test/arcane/longbow',
    name: 'Longbow Sharpshot',
    category: 'Arcane',
    arcane: { maximumRank: 5, category: 'Bow Arcane' },
  };
  const shotgunArcane: LoadoutCatalogItem = {
    id: '/test/arcane/shotgun',
    name: 'Shotgun Vendetta',
    category: 'Arcane',
    arcane: { maximumRank: 5, category: 'Shotgun Arcane' },
  };

  assert.equal(isModCompatibleWithEquipment(warframeArcane, WARFRAME, 'arcane'), true);
  assert.equal(isModCompatibleWithEquipment(genericArcane, WARFRAME, 'arcane'), true);
  assert.equal(isModCompatibleWithEquipment(operatorArcane, WARFRAME, 'arcane'), false);
  assert.equal(isModCompatibleWithEquipment(bowArcane, WARFRAME, 'arcane'), false);
  assert.equal(isModCompatibleWithEquipment(shotgunArcane, WARFRAME, 'arcane'), false);
});

test('resolveBuildLoadout computes exact Arcane fallback rank, null unowned rank, and underleveled Arcane status without Endo/Credits cost', () => {
  const arcaneEnergize: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/CosmeticEnhancers/Utility/ArcaneEnergize',
    name: 'Arcane Energize',
    category: 'Arcane',
    arcane: { maximumRank: 5, category: 'Warframe Arcane' },
  };
  const arcaneAegis: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/CosmeticEnhancers/Defensive/ArcaneAegis',
    name: 'Arcane Aegis',
    category: 'Arcane',
    arcane: { maximumRank: 5, category: 'Warframe Arcane' },
  };
  const blindRage: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Warframe/BlindRage',
    name: 'Blind Rage',
    category: 'Mod',
    mod: { rarity: 'Rare', polarity: 'madurai', baseDrain: 6, fusionLimit: 10, compatName: 'WARFRAME' },
  };
  const catalog = [WARFRAME, arcaneEnergize, arcaneAegis, blindRage];

  // Verify exact triangular-number Arcane fallback rank boundaries (counts-only inventory)
  const expectedByCount: [number, number][] = [
    [1, 0],
    [2, 0],
    [3, 1],
    [5, 1],
    [6, 2],
    [9, 2],
    [10, 3],
    [14, 3],
    [15, 4],
    [20, 4],
    [21, 5],
    [40, 5], // clamped to maxRank = 5
  ];

  for (const [count, expectedRank] of expectedByCount) {
    const res = resolveBuildLoadout({
      draft: {
        title: 'Arcane Fallback Check',
        equipmentId: WARFRAME.id,
        hasCatalystOrReactor: true,
        slots: [
          {
            slotIndex: 0,
            slotKind: 'arcane',
            slotPolarity: 'none',
            itemId: arcaneEnergize.id,
            targetRank: 5,
          },
        ],
      },
      catalog,
      inventory: {
        counts: { [arcaneEnergize.id]: count },
      },
    });
    const slot = res.slots[0];
    assert.equal(slot.ownedCount, count);
    assert.equal(slot.ownedHighestRank, expectedRank, `count=${count} should map to R${expectedRank}`);
    assert.equal(slot.status, expectedRank < 5 ? 'owned_underleveled' : 'owned_ready');
    assert.equal(slot.endoNeeded, 0);
    assert.equal(slot.creditsNeeded, 0);
  }

  // Unowned items (both with upgradeCountsByRank known and counts fallback) MUST have ownedHighestRank === null
  const mixed = resolveBuildLoadout({
    draft: {
      title: 'Mixed Inventory Check',
      equipmentId: WARFRAME.id,
      hasCatalystOrReactor: true,
      slots: [
        { slotIndex: 0, slotKind: 'main', slotPolarity: 'none', itemId: blindRage.id, targetRank: 10 },
        { slotIndex: 1, slotKind: 'arcane', slotPolarity: 'none', itemId: arcaneEnergize.id, targetRank: 5 },
        { slotIndex: 2, slotKind: 'arcane', slotPolarity: 'none', itemId: arcaneAegis.id, targetRank: 5 },
      ],
    },
    catalog,
    tradableSlugs: { [arcaneAegis.id]: 'arcane_aegis' },
    marketPrices: { arcane_aegis: 300 },
    inventory: {
      counts: { [blindRage.id]: 1, [arcaneEnergize.id]: 1 },
      upgradeCountsByRank: {
        [blindRage.id]: { '6': 1 },
        [arcaneEnergize.id]: { '3': 1 },
      },
    },
  });

  const modSlot = mixed.slots[0];
  const underleveledArcaneSlot = mixed.slots[1];
  const unownedArcaneSlot = mixed.slots[2];

  // Underleveled mod has Endo + Credits cost
  assert.equal(modSlot.status, 'owned_underleveled');
  assert.equal(modSlot.ownedHighestRank, 6);
  assert.ok(modSlot.endoNeeded > 0);
  assert.ok(modSlot.creditsNeeded > 0);

  // Underleveled arcane is marked owned_underleveled with ZERO Endo/Credits cost
  assert.equal(underleveledArcaneSlot.status, 'owned_underleveled');
  assert.equal(underleveledArcaneSlot.ownedHighestRank, 3);
  assert.equal(underleveledArcaneSlot.endoNeeded, 0);
  assert.equal(underleveledArcaneSlot.creditsNeeded, 0);

  // Unowned arcane has ownedHighestRank === null (NOT 0!)
  assert.equal(unownedArcaneSlot.status, 'missing_tradable');
  assert.equal(unownedArcaneSlot.ownedCount, 0);
  assert.equal(unownedArcaneSlot.ownedHighestRank, null);

  assert.equal(mixed.summary.underleveledCount, 2);
  assert.equal(mixed.summary.missingTradableCount, 1);
  assert.equal(mixed.summary.totalEndoNeeded, modSlot.endoNeeded);
  assert.equal(mixed.summary.totalCreditsNeeded, modSlot.creditsNeeded);
});

test('isModCompatibleWithEquipment blocks Focus upgrades, Railjack mods, dummy set headers, and null-compat mods', () => {
  const affinitySpike: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Focus/Tactic/Residual/MeleeXpFocusUpgrade',
    name: 'Affinity Spike',
    category: 'Mod',
    mod: { rarity: 'Uncommon', polarity: 'naramon', baseDrain: 4, fusionLimit: 3 },
  };
  const dummySetMod: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Sets/Augur/AugurSetMod',
    name: 'Augursetmod',
    category: 'Mod',
    mod: {},
  };
  const railjackMod: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Railjack/Tactical/CrewShipBattleCraftingAbilityCard',
    name: 'Battle Forge',
    category: 'Mod',
    mod: { rarity: 'Uncommon', polarity: 'universal', baseDrain: 4, fusionLimit: 5 },
  };
  const veiledRivenPlaceholder: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Randomized/LotusArchgunRandomModRare',
    name: 'Archgun Riven Mod',
    category: 'Mod',
    mod: { rarity: 'Common', polarity: 'universal', baseDrain: 0, fusionLimit: 0 },
  };
  const emptyCompatMod: LoadoutCatalogItem = {
    id: '/Lotus/Weapons/CrewShip/CrewShipInnateDamageRandomMod',
    name: 'Unfused Artifact',
    category: 'Mod',
    mod: { rarity: 'Common', polarity: 'universal', baseDrain: 0, fusionLimit: 0 },
  };

  for (const bad of [
    affinitySpike,
    dummySetMod,
    railjackMod,
    veiledRivenPlaceholder,
    emptyCompatMod,
  ]) {
    assert.equal(isModCompatibleWithEquipment(bad, WARFRAME, 'main'), false, bad.name);
    assert.equal(isModCompatibleWithEquipment(bad, WARFRAME, 'exilus'), false, bad.name);
    assert.equal(isModCompatibleWithEquipment(bad, MELEE, 'main'), false, bad.name);
  }
});

test('resolveBuildLoadout wires real equipment base stats and Arcane descriptions from itemDetails', () => {
  const bratonPrime: LoadoutCatalogItem = {
    id: '/Lotus/Weapons/Tenno/Rifle/BratonPrime',
    name: 'Braton Prime',
    zh: '布莱顿 Prime',
    category: 'Primary',
  };
  const pointStrike: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Rifle/WeaponCritChanceMod',
    name: 'Point Strike',
    zh: '致命一击',
    category: 'Mod',
    mod: { rarity: 'Common', polarity: 'madurai', baseDrain: 4, fusionLimit: 5, compatName: 'Rifle' },
  };
  const arcaneEnergize: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/CosmeticEnhancers/Utility/ArcaneEnergize',
    name: 'Arcane Energize',
    zh: '充沛赋能',
    category: 'Arcane',
    arcane: { maximumRank: 5, category: 'Warframe Arcane' },
  };
  const vitality: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Warframe/Vitality',
    name: 'Vitality',
    zh: '生命力',
    category: 'Mod',
    mod: { rarity: 'Common', polarity: 'vazarin', baseDrain: 2, fusionLimit: 10, compatName: 'WARFRAME' },
  };

  const wfRes = resolveBuildLoadout({
    draft: {
      title: 'Saryn Stats',
      equipmentId: WARFRAME.id,
      hasCatalystOrReactor: true,
      slots: [
        { slotIndex: 0, slotKind: 'main', slotPolarity: 'none', itemId: vitality.id, targetRank: 10 },
        { slotIndex: 1, slotKind: 'arcane', slotPolarity: 'none', itemId: arcaneEnergize.id, targetRank: 5 },
      ],
    },
    catalog: [WARFRAME, vitality, arcaneEnergize],
    itemDetails: {
      [WARFRAME.id]: {
        stats: { health: 455, shield: 365, armor: 185, power: 100, sprintSpeed: 1.2 },
      },
      [arcaneEnergize.id]: {
        description: 'On Energy Pickup: 60% chance to replenish Energy.',
      },
    },
  });

  assert.equal(wfRes.slots[1].effectPreview, 'On Energy Pickup: 60% chance to replenish Energy.');
  assert.ok(wfRes.statSummary && wfRes.statSummary.kind === 'warframe');
  assert.equal(wfRes.statSummary.baseStatsKnown, true);
  assert.equal(wfRes.statSummary.baseHealth, 455);
  assert.equal(wfRes.statSummary.moddedHealth, 910);
  assert.equal(wfRes.statSummary.baseShield, 365);
  assert.equal(wfRes.statSummary.baseArmor, 185);
  assert.equal(wfRes.statSummary.baseEnergy, 100);
  assert.equal(wfRes.statSummary.baseSprintSpeed, 1.2);
  assert.ok(wfRes.statSummary.estimatedEhp && wfRes.statSummary.estimatedEhp.totalEhp > 1000);

  const gunRes = resolveBuildLoadout({
    draft: {
      title: 'Braton Stats',
      equipmentId: bratonPrime.id,
      hasCatalystOrReactor: true,
      slots: [
        { slotIndex: 0, slotKind: 'main', slotPolarity: 'none', itemId: pointStrike.id, targetRank: 5 },
      ],
    },
    catalog: [bratonPrime, pointStrike],
    itemDetails: {
      [bratonPrime.id]: {
        stats: {
          criticalChance: 0.12,
          criticalMultiplier: 2,
          procChance: 0.26,
          fireRate: 9.58,
          magazineSize: 75,
          reloadTime: 2.15,
          totalDamage: 35,
        },
      },
    },
  });

  assert.ok(gunRes.statSummary && gunRes.statSummary.kind === 'weapon');
  assert.equal(gunRes.statSummary.baseStatsKnown, true);
  assert.equal(gunRes.statSummary.baseCritChancePct, 12);
  assert.equal(gunRes.statSummary.critChancePct, 30);
  assert.equal(gunRes.statSummary.baseTotalDamage, 35);
  assert.equal(gunRes.statSummary.baseMagazineSize, 75);
  assert.equal(gunRes.statSummary.baseReloadTime, 2.15);
});

test('sanitizeModEffectText strips Warframe DT tags and literal newlines, and Corrosive Projection does not reduce self armor', () => {
  assert.equal(
    sanitizeModEffectText(
      '+55% Ability Duration\\nAbilities that inflict a <DT_POISON_COLOR>Toxin Status Effect also apply <DT_CORROSIVE_COLOR>Corrosive.',
    ),
    '+55% Ability Duration · Abilities that inflict a Toxin Status Effect also apply Corrosive.',
  );

  const corrosiveProjection: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Aura/EnemyArmorReductionAuraMod',
    name: 'Corrosive Projection',
    zh: '腐蚀投射',
    category: 'Mod',
    mod: {
      rarity: 'Uncommon',
      polarity: 'naramon',
      baseDrain: -2,
      fusionLimit: 5,
      compatName: 'AURA',
      levelStats: [{ stats: ['Enemies lose -18% Armor'] }],
    },
  };

  const res = resolveBuildLoadout({
    draft: {
      title: 'Ash Aura Check',
      equipmentId: WARFRAME.id,
      hasCatalystOrReactor: true,
      slots: [
        { slotIndex: 0, slotKind: 'aura', slotPolarity: 'naramon', itemId: corrosiveProjection.id, targetRank: 5 },
      ],
    },
    catalog: [WARFRAME, corrosiveProjection],
    itemDetails: {
      [WARFRAME.id]: { stats: { health: 455, shield: 270, armor: 105, power: 100, sprintSpeed: 1.15 } },
    },
  });

  assert.ok(res.statSummary && res.statSummary.kind === 'warframe');
  assert.equal(res.statSummary.baseArmor, 105);
  assert.equal(res.statSummary.moddedArmor, 105);
});

test('Overframe parity: Valence bonus, innate element combining order, conditionals toggle, and DoT DPS', () => {
  const kuvaBramma: LoadoutCatalogItem = {
    id: '/test/weapon/kuva-bramma',
    name: 'Kuva Bramma',
    category: 'Primary',
    maxRank: 40,
  };
  const cryoRounds: LoadoutCatalogItem = {
    id: '/test/mod/cryo-rounds',
    name: 'Cryo Rounds',
    category: 'Mod',
    mod: { rarity: 'Uncommon', polarity: 'vazarin', baseDrain: 6, fusionLimit: 5, compatName: 'PRIMARY' },
  };
  const galvChamber: LoadoutCatalogItem = {
    id: '/test/mod/galvanized-chamber',
    name: 'Galvanized Chamber',
    category: 'Mod',
    mod: { rarity: 'Rare', polarity: 'madurai', baseDrain: 6, fusionLimit: 10, compatName: 'PRIMARY' },
  };
  const primaryMerciless: LoadoutCatalogItem = {
    id: '/test/arcane/primary-merciless',
    name: 'Primary Merciless',
    category: 'Arcane',
    arcane: { maximumRank: 5, category: 'Primary Arcane' },
  };

  const baseDraft = {
    title: 'Kuva Bramma Viral',
    equipmentId: kuvaBramma.id,
    hasCatalystOrReactor: true,
    valenceBonus: { element: 'toxin' as const, pct: 60 },
    slots: [
      { slotIndex: 0, slotKind: 'main' as const, slotPolarity: 'none' as const, itemId: cryoRounds.id, targetRank: 5 },
      { slotIndex: 1, slotKind: 'main' as const, slotPolarity: 'none' as const, itemId: galvChamber.id, targetRank: 10 },
      { slotIndex: 2, slotKind: 'arcane' as const, slotPolarity: 'none' as const, itemId: primaryMerciless.id, targetRank: 5 },
    ],
  };

  const details = {
    [kuvaBramma.id]: {
      stats: { totalDamage: 200, criticalChance: 0.35, criticalMultiplier: 2.1, procChance: 0.21, fireRate: 1.5, multishot: 1, disposition: 0.65 },
      damageBreakdown: { impact: 40, puncture: 20, slash: 140 },
    },
  };

  const withCond = resolveBuildLoadout({
    draft: { ...baseDraft, applyConditionals: true },
    catalog: [kuvaBramma, cryoRounds, galvChamber, primaryMerciless],
    itemDetails: details,
  });
  const withoutCond = resolveBuildLoadout({
    draft: { ...baseDraft, applyConditionals: false },
    catalog: [kuvaBramma, cryoRounds, galvChamber, primaryMerciless],
    itemDetails: details,
  });

  assert.equal(withCond.equipment.isValenceWeapon, true);
  assert.equal(withCond.statSummary?.kind, 'weapon');
  assert.equal(withoutCond.statSummary?.kind, 'weapon');
  if (withCond.statSummary?.kind === 'weapon' && withoutCond.statSummary?.kind === 'weapon') {
    // Cryo Rounds (Cold) + 60% Toxin Valence (appended last) -> Viral!
    assert.ok(withCond.statSummary.activeElements.includes('Viral'));
    assert.ok((withCond.statSummary.damageBreakdown?.length ?? 0) >= 3);
    assert.ok((withCond.statSummary.dotDpsIndex ?? 0) > 0);
    // Turning off conditionals drops Galvanized Chamber (230% -> 80%) and Primary Merciless (+360% -> 0%)
    assert.ok(withCond.statSummary.burstDpsIndex > withoutCond.statSummary.burstDpsIndex * 3);
    assert.equal(withCond.statSummary.disposition, 0.65);
  }
});

test('Overframe parity: Custom Simulated Riven, Helminth subsume, Custom Shards, and TLB1 round-trip', () => {
  const wf: LoadoutCatalogItem = {
    id: '/test/wf/wisp-prime',
    name: 'Wisp Prime',
    category: 'Warframe',
  };
  const moltAug: LoadoutCatalogItem = {
    id: '/test/arcane/molt-augmented',
    name: 'Molt Augmented',
    category: 'Arcane',
    arcane: { maximumRank: 5, category: 'Warframe Arcane' },
  };
  const draft = {
    title: 'Roar Wisp',
    equipmentId: wf.id,
    hasCatalystOrReactor: true,
    helminth: { replacedSlot: 3 as const, abilityName: 'Roar', abilityNameZh: '战吼' },
    customShards: [
      { color: 'red' as const, tau: true, effectKey: 'strength' },
      { color: 'red' as const, tau: true, effectKey: 'strength' },
    ],
    tags: ['Steel Path', 'Endurance'],
    notes: 'Keep motes up',
    slots: [
      { slotIndex: 0, slotKind: 'arcane' as const, slotPolarity: 'none' as const, itemId: moltAug.id, targetRank: 5 },
    ],
  };

  const res = resolveBuildLoadout({
    draft,
    catalog: [wf, moltAug],
    itemDetails: {
      [wf.id]: {
        stats: { health: 270, shield: 270, armor: 210, power: 200 },
        abilities: [
          { name: 'Reservoirs', description: 'Motes', energyCost: 25 },
          { name: 'Wil-O-Wisp', description: 'Clone', energyCost: 35 },
          { name: 'Breach Surge', description: 'Sparks', energyCost: 50 },
          { name: 'Sol Gate', description: 'Beam', energyCost: 25 },
        ],
      },
    },
  });

  assert.equal(res.statSummary?.kind, 'warframe');
  if (res.statSummary?.kind === 'warframe') {
    // 100 base + 60 Molt Augmented + 30 (2x Tau Red Str) = 190%
    assert.equal(res.statSummary.strengthPct, 190);
    assert.equal(res.statSummary.abilities?.[3]?.replacedByHelminth, true);
    assert.equal(res.statSummary.abilities?.[3]?.helminthName, 'Roar');
  }

  const code = encodeLoadoutShareCode(draft);
  const decoded = decodeLoadoutShareCode(code, [wf, moltAug], false);
  assert.ok(decoded);
  assert.equal(decoded?.helminth?.abilityName, 'Roar');
  assert.equal(decoded?.helminth?.replacedSlot, 3);
  assert.deepEqual(decoded?.tags, ['Steel Path', 'Endurance']);
  assert.equal(decoded?.notes, 'Keep motes up');

  // Custom Riven on weapon slot
  const rifle: LoadoutCatalogItem = { id: '/test/weapon/torid', name: 'Torid', category: 'Primary' };
  const rivenRes = resolveBuildLoadout({
    draft: {
      title: 'Torid Sim',
      equipmentId: rifle.id,
      hasCatalystOrReactor: true,
      slots: [
        {
          slotIndex: 0,
          slotKind: 'main',
          slotPolarity: 'madurai',
          itemId: null,
          targetRank: 8,
          customRiven: {
            name: 'Torid Crita-satitis',
            polarity: 'madurai',
            rank: 8,
            attributes: [
              { slug: 'critical_chance', value: 180, positive: true },
              { slug: 'critical_damage', value: 140, positive: true },
              { slug: 'multishot', value: 110, positive: true },
            ],
          },
        },
      ],
    },
    catalog: [rifle],
    itemDetails: { [rifle.id]: { stats: { totalDamage: 100, criticalChance: 0.2, criticalMultiplier: 2.0, procChance: 0.2, fireRate: 5 } } },
  });
  assert.equal(rivenRes.slots[0].rarity, 'Riven');
  assert.equal(rivenRes.slots[0].effectiveDrain, 9); // 18 halved by Madurai polarity match
  assert.equal(rivenRes.statSummary?.kind, 'weapon');
  if (rivenRes.statSummary?.kind === 'weapon') {
    assert.equal(rivenRes.statSummary.critChancePct, 56); // 20 * (1 + 1.8)
    assert.equal(rivenRes.statSummary.multishotMult, 2.1);
  }
});

test('Update 45 Sensate (Tau), Caustic (standalone Corrosive), and Kinbound mods compute cleanly', () => {
  const baseStats = { totalDamage: 100, criticalChance: 0.25, criticalMultiplier: 2.0, procChance: 0.2, fireRate: 5 };
  const summary = computeLoadoutStatSummary(
    [
      {
        slotIndex: 0,
        slotKind: 'main',
        slotPolarity: 'naramon',
        itemId: '/Lotus/Upgrades/Mods/Rifle/WeaponTauDamageMod',
        targetRank: 5,
        name: 'Sensate Rounds',
        modPolarity: 'naramon',
        baseDrain: 6,
        maxRank: 5,
        effectiveDrain: 6,
        polarityMatch: 'match',
        effectPreview: '+90% <DT_SENTIENT_COLOR>Tau Damage',
        status: 'owned_ready',
        ownedCount: 1,
        ownedHighestRank: 5,
        endoNeeded: 0,
        creditsNeeded: 0,
        tradable: false,
        marketSlug: null,
        estimatedPrice: null,
        favorite: false,
      },
      {
        slotIndex: 1,
        slotKind: 'main',
        slotPolarity: 'madurai',
        itemId: '/Lotus/Upgrades/Mods/Shotgun/DualStat/CorrosiveCritDamageShotgunMod',
        targetRank: 3,
        name: 'Caustic Ruinate',
        modPolarity: 'madurai',
        baseDrain: 4,
        maxRank: 3,
        effectiveDrain: 4,
        polarityMatch: 'match',
        effectPreview: '+60% <DT_CORROSIVE_COLOR>Corrosive · +40% Critical Damage',
        status: 'owned_ready',
        ownedCount: 1,
        ownedHighestRank: 3,
        endoNeeded: 0,
        creditsNeeded: 0,
        tradable: false,
        marketSlug: null,
        estimatedPrice: null,
        favorite: false,
      },
      {
        slotIndex: 2,
        slotKind: 'main',
        slotPolarity: 'naramon',
        itemId: '/Lotus/Upgrades/Mods/Rifle/ColdDamageMod',
        targetRank: 5,
        name: 'Cryo Rounds',
        modPolarity: 'naramon',
        baseDrain: 6,
        maxRank: 5,
        effectiveDrain: 6,
        polarityMatch: 'match',
        status: 'owned_ready',
        ownedCount: 1,
        ownedHighestRank: 5,
        endoNeeded: 0,
        creditsNeeded: 0,
        tradable: false,
        marketSlug: null,
        estimatedPrice: null,
        favorite: false,
      },
      {
        slotIndex: 3,
        slotKind: 'main',
        slotPolarity: 'umbra',
        itemId: '/Lotus/Upgrades/Mods/Sets/Alliance/PistolAllianceModA',
        targetRank: 10,
        name: 'Kinbound Hornet Strike',
        modPolarity: 'umbra',
        baseDrain: 4,
        maxRank: 10,
        effectiveDrain: 4,
        polarityMatch: 'match',
        status: 'owned_ready',
        ownedCount: 1,
        ownedHighestRank: 10,
        endoNeeded: 0,
        creditsNeeded: 0,
        tradable: false,
        marketSlug: null,
        estimatedPrice: null,
        favorite: false,
      },
    ],
    'gun',
    undefined,
    baseStats,
  );
  assert.ok(summary && summary.kind === 'weapon');
  assert.equal(summary.damageMult, 3.2);
  assert.equal(summary.critMultiplier, 2.8);
  assert.equal(summary.elementalMult, 3.4);
  assert.deepEqual(summary.activeElements, ['Cold', 'Tau', 'Corrosive']);
  assert.equal(summary.moddedTotalDamage, 1088);
});
