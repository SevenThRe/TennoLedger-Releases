import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LOADOUT_ARCANE_ARTWORK_FALLBACK,
  LOADOUT_MOD_ARTWORK_FALLBACK,
  buildLoadoutStatsPanelModel,
  classifyModRarityTier,
  clearLoadoutDraftSlots,
  computeCapacityBarState,
  detectActiveModSets,
  duplicateLoadoutDraft,
  filterLoadoutTrayItems,
  findFirstCompatibleEmptySlotIndex,
  findNextEmptySlotIndex,
  getAvailableTrayTabs,
  getSlotPolarityChoices,
  isExilusMod,
  resolveLoadoutCardImageSources,
  swapLoadoutSlotMods,
  swapLoadoutSlotPolarities,
} from '../src/assistant/loadoutBuilderModel.ts';
import {
  createBlankSlotsForTemplate,
  resolveBuildLoadout,
  type LoadoutCatalogItem,
  type LoadoutDraft,
} from '../src/assistant/loadoutModel.ts';

const ASH: LoadoutCatalogItem = {
  id: '/Lotus/Powersuits/Ninja/Ninja',
  name: 'Ash',
  zh: 'Ash',
  category: 'warframe',
};

const BRATON: LoadoutCatalogItem = {
  id: '/Lotus/Weapons/Tenno/Rifle/BratonPrime',
  name: 'Braton Prime',
  zh: '布莱顿 Prime',
  category: 'primary',
};

const HELIOS: LoadoutCatalogItem = {
  id: '/Lotus/Types/Sentinels/SentinelPowersuits/Helios',
  name: 'Helios',
  zh: '太阳神',
  category: 'sentinel',
};

const BRIEF_RESPITE: LoadoutCatalogItem = {
  id: '/Lotus/Upgrades/Mods/Aura/FairyQuest/FairyQuestAbilityToShieldsAuraMod',
  name: 'Brief Respite',
  zh: '快速休整',
  category: 'mod',
  mod: { rarity: 'Uncommon', polarity: 'zenurik', baseDrain: -2, fusionLimit: 5, compatName: 'AURA' },
};

const POWER_DRIFT: LoadoutCatalogItem = {
  id: '/Lotus/Upgrades/Mods/OrokinChallenge/OrokinChallengeModPower',
  name: 'Power Drift',
  zh: '力量窜升',
  category: 'mod',
  mod: { rarity: 'Rare', polarity: 'zenurik', baseDrain: 4, fusionLimit: 5, compatName: 'WARFRAME' },
};

const UMBRAL_INTENSIFY: LoadoutCatalogItem = {
  id: '/Lotus/Upgrades/Mods/Sets/Umbra/WarframeUmbraModB',
  name: 'Umbral Intensify',
  zh: '暗影 聚精会神',
  category: 'mod',
  mod: { rarity: 'Legendary', polarity: 'umbra', baseDrain: 6, fusionLimit: 10, compatName: 'WARFRAME' },
};

const UMBRAL_VITALITY: LoadoutCatalogItem = {
  id: '/Lotus/Upgrades/Mods/Sets/Umbra/WarframeUmbraModA',
  name: 'Umbral Vitality',
  zh: '暗影 生命力',
  category: 'mod',
  mod: { rarity: 'Legendary', polarity: 'umbra', baseDrain: 6, fusionLimit: 10, compatName: 'WARFRAME' },
};

const INTENSIFY: LoadoutCatalogItem = {
  id: '/Lotus/Upgrades/Mods/Warframe/AvatarAbilityStrengthMod',
  name: 'Intensify',
  zh: '聚精会神',
  category: 'mod',
  mod: { rarity: 'Rare', polarity: 'madurai', baseDrain: 6, fusionLimit: 5, compatName: 'WARFRAME' },
};

const AUGUR_SECRETS: LoadoutCatalogItem = {
  id: '/Lotus/Upgrades/Mods/Sets/Augur/WarframeAugurSecretsMod',
  name: 'Augur Secrets',
  zh: '预言 秘密',
  category: 'mod',
  mod: { rarity: 'Rare', polarity: 'naramon', baseDrain: 4, fusionLimit: 5, compatName: 'WARFRAME' },
};

const ARCANE_ENERGIZE: LoadoutCatalogItem = {
  id: '/Lotus/Upgrades/CosmeticEnhancers/Utility/ArcaneEnergize',
  name: 'Arcane Energize',
  zh: '充沛赋能',
  category: 'arcane',
  arcane: { maximumRank: 5, category: 'Warframe Arcane' },
};

const CATALOG: LoadoutCatalogItem[] = [
  ASH,
  BRATON,
  HELIOS,
  BRIEF_RESPITE,
  POWER_DRIFT,
  UMBRAL_INTENSIFY,
  UMBRAL_VITALITY,
  INTENSIFY,
  AUGUR_SECRETS,
  ARCANE_ENERGIZE,
];

test('classifyModRarityTier and isExilusMod categorize Warframe mod tiers accurately', () => {
  assert.equal(classifyModRarityTier({ name: 'Umbral Intensify', rarity: 'Legendary' }), 'umbral');
  assert.equal(classifyModRarityTier({ name: 'Archon Vitality', rarity: 'Legendary' }), 'archon');
  assert.equal(classifyModRarityTier({ name: 'Galvanized Chamber', rarity: 'Rare' }), 'galvanized');
  assert.equal(classifyModRarityTier({ name: 'Primed Continuity', rarity: 'Legendary' }), 'primed');
  assert.equal(classifyModRarityTier({ name: 'Blind Rage', rarity: 'Rare' }), 'rare');
  assert.equal(classifyModRarityTier({ name: 'Brief Respite', rarity: 'Uncommon' }), 'uncommon');
  assert.equal(classifyModRarityTier({ name: 'Vitality', rarity: 'Common' }), 'common');
  assert.equal(classifyModRarityTier({ name: 'Torid Visi-Critaata', isRiven: true }), 'riven');
  assert.equal(classifyModRarityTier({ name: 'Arcane Energize', slotKind: 'arcane' }), 'arcane');

  assert.equal(isExilusMod(POWER_DRIFT), true);
  assert.equal(isExilusMod(UMBRAL_INTENSIFY), false);
});

test('detectActiveModSets groups Umbral and Augur sets with equipped counts', () => {
  const slots = createBlankSlotsForTemplate('warframe');
  slots[2].itemId = UMBRAL_INTENSIFY.id;
  slots[2].targetRank = 10;
  slots[3].itemId = UMBRAL_VITALITY.id;
  slots[3].targetRank = 10;
  slots[4].itemId = AUGUR_SECRETS.id;
  slots[4].targetRank = 5;

  const resolved = resolveBuildLoadout({
    draft: { title: 'Ash Test', equipmentId: ASH.id, hasCatalystOrReactor: true, slots },
    catalog: CATALOG,
  });

  const sets = detectActiveModSets(resolved.slots);
  assert.equal(sets.length, 2);
  assert.equal(sets[0].setId, 'umbral');
  assert.equal(sets[0].equippedCount, 2);
  assert.equal(sets[0].maxCount, 3);
  assert.equal(sets[1].setId, 'augur');
  assert.equal(sets[1].equippedCount, 1);
  assert.equal(sets[1].maxCount, 6);
});

test('computeCapacityBarState computes ratio and normal/warning/overflow tones', () => {
  const slots = createBlankSlotsForTemplate('warframe');
  slots[2].itemId = UMBRAL_INTENSIFY.id;
  slots[2].targetRank = 10;

  const normalRes = resolveBuildLoadout({
    draft: { title: 'Normal', equipmentId: ASH.id, hasCatalystOrReactor: true, slots },
    catalog: CATALOG,
  });
  const normalBar = computeCapacityBarState(normalRes);
  assert.equal(normalBar.tone, 'normal');
  assert.equal(normalBar.used, 16);
  assert.equal(normalBar.total, 60);

  const overflowSlots = createBlankSlotsForTemplate('warframe');
  overflowSlots[2].itemId = UMBRAL_INTENSIFY.id;
  overflowSlots[2].targetRank = 10;
  overflowSlots[3].itemId = UMBRAL_VITALITY.id;
  overflowSlots[3].targetRank = 10;
  const overflowRes = resolveBuildLoadout({
    draft: { title: 'Overflow', equipmentId: ASH.id, hasCatalystOrReactor: false, slots: overflowSlots },
    catalog: CATALOG,
  });
  const overflowBar = computeCapacityBarState(overflowRes);
  assert.equal(overflowBar.tone, 'overflow');
  assert.equal(overflowBar.remaining, -2);
  assert.equal(overflowBar.ratio, 1);
});

test('buildLoadoutStatsPanelModel builds Warframe, Weapon, and Companion stat rows cleanly', () => {
  const wfSlots = createBlankSlotsForTemplate('warframe');
  wfSlots[2].itemId = UMBRAL_INTENSIFY.id;
  wfSlots[2].targetRank = 10;
  wfSlots[3].itemId = UMBRAL_VITALITY.id;
  wfSlots[3].targetRank = 10;

  const wfRes = resolveBuildLoadout({
    draft: { title: 'Ash', equipmentId: ASH.id, hasCatalystOrReactor: true, slots: wfSlots },
    catalog: CATALOG,
    itemDetails: {
      [ASH.id]: { stats: { health: 455, shield: 270, armor: 105, power: 100, sprintSpeed: 1.15 } },
    },
  });
  const wfPanel = buildLoadoutStatsPanelModel(wfRes, false);
  assert.equal(wfPanel.kind, 'warframe');
  assert.equal(wfPanel.baseStatsKnown, true);
  assert.ok(wfPanel.rows.some(r => r.key === 'health' && r.tone === 'positive'));
  assert.ok(wfPanel.rows.some(r => r.key === 'strength' && r.tone === 'positive'));
  assert.equal(wfPanel.activeSets.length, 1);

  const gunRes = resolveBuildLoadout({
    draft: {
      title: 'Braton',
      equipmentId: BRATON.id,
      hasCatalystOrReactor: true,
      slots: createBlankSlotsForTemplate('gun'),
    },
    catalog: CATALOG,
    itemDetails: {
      [BRATON.id]: {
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
  const gunPanel = buildLoadoutStatsPanelModel(gunRes, true);
  assert.equal(gunPanel.kind, 'weapon');
  assert.equal(gunPanel.baseStatsKnown, true);
  assert.ok(gunPanel.heroMetrics.some(m => m.key === 'burst_dps'));
  assert.ok(gunPanel.rows.some(r => r.key === 'magazine' && r.moddedDisplay === '75'));

  const compRes = resolveBuildLoadout({
    draft: {
      title: 'Helios',
      equipmentId: HELIOS.id,
      hasCatalystOrReactor: true,
      slots: createBlankSlotsForTemplate('companion'),
    },
    catalog: CATALOG,
  });
  const compPanel = buildLoadoutStatsPanelModel(compRes, false);
  assert.equal(compPanel.kind, 'companion');
  assert.equal(compPanel.baseStatsKnown, false);
  assert.ok(compPanel.rows.some(r => r.key === 'capacity_used'));
});

test('swapLoadoutSlotMods, swapLoadoutSlotPolarities, clearLoadoutDraftSlots, and duplicateLoadoutDraft mutate immutably', () => {
  const slots = createBlankSlotsForTemplate('warframe');
  slots[0].slotPolarity = 'zenurik';
  slots[0].itemId = BRIEF_RESPITE.id;
  slots[0].targetRank = 5;
  slots[2].slotPolarity = 'umbra';
  slots[2].itemId = UMBRAL_INTENSIFY.id;
  slots[2].targetRank = 10;
  slots[3].slotPolarity = 'madurai';
  slots[3].itemId = AUGUR_SECRETS.id;
  slots[3].targetRank = 5;
  slots[10].itemId = ARCANE_ENERGIZE.id;
  slots[10].targetRank = 5;

  const draft: LoadoutDraft = {
    id: 'saved-1',
    title: 'Ash Prime',
    equipmentId: ASH.id,
    hasCatalystOrReactor: true,
    slots,
  };

  // Swapping two main slots moves mods while preserving slot polarities
  const swappedMods = swapLoadoutSlotMods(draft, 2, 3, CATALOG);
  assert.ok(swappedMods);
  assert.equal(swappedMods.slots[2].itemId, AUGUR_SECRETS.id);
  assert.equal(swappedMods.slots[2].slotPolarity, 'umbra');
  assert.equal(swappedMods.slots[3].itemId, UMBRAL_INTENSIFY.id);
  assert.equal(swappedMods.slots[3].slotPolarity, 'madurai');

  // Cannot swap Aura mod into Main slot or Arcane into Main slot
  assert.equal(swapLoadoutSlotMods(draft, 0, 2, CATALOG), null);
  assert.equal(swapLoadoutSlotMods(draft, 10, 2, CATALOG), null);

  // Swapping polarities preserves mods and rejects arcane slots
  const swappedPol = swapLoadoutSlotPolarities(draft, 2, 3);
  assert.ok(swappedPol);
  assert.equal(swappedPol.slots[2].slotPolarity, 'madurai');
  assert.equal(swappedPol.slots[2].itemId, UMBRAL_INTENSIFY.id);
  assert.equal(swappedPol.slots[3].slotPolarity, 'umbra');
  assert.equal(swapLoadoutSlotPolarities(draft, 2, 10), null);

  const cleared = clearLoadoutDraftSlots(draft, { clearPolarities: true });
  assert.ok(cleared.slots.every(s => s.itemId === null && s.slotPolarity === 'none'));

  const dup = duplicateLoadoutDraft(draft, false);
  assert.equal(dup.id, undefined);
  assert.equal(dup.title, 'Ash Prime (副本)');
  assert.equal(getSlotPolarityChoices('aura').includes('aura'), true);
  assert.equal(getSlotPolarityChoices('main').includes('aura'), false);
  assert.equal(getSlotPolarityChoices('arcane').length, 0);
});

test('filterLoadoutTrayItems and empty-slot helpers support tabs, polarity, conflicts, and auto-targeting', () => {
  const slots = createBlankSlotsForTemplate('warframe');
  slots[2].itemId = UMBRAL_INTENSIFY.id;
  slots[2].targetRank = 10;

  const resolved = resolveBuildLoadout({
    draft: { title: 'Ash', equipmentId: ASH.id, hasCatalystOrReactor: true, slots },
    catalog: CATALOG,
    inventory: {
      counts: {
        [BRIEF_RESPITE.id]: 1,
        [POWER_DRIFT.id]: 1,
        [UMBRAL_INTENSIFY.id]: 1,
      },
    },
  });

  // Auto-target finds Aura slot for Brief Respite, Exilus for Power Drift, Arcane for Arcane Energize
  assert.equal(findFirstCompatibleEmptySlotIndex(resolved, BRIEF_RESPITE, ASH), 0);
  assert.equal(findFirstCompatibleEmptySlotIndex(resolved, POWER_DRIFT, ASH), 1);
  assert.equal(findFirstCompatibleEmptySlotIndex(resolved, AUGUR_SECRETS, ASH), 3);
  assert.equal(findFirstCompatibleEmptySlotIndex(resolved, ARCANE_ENERGIZE, ASH), 10);
  assert.equal(findNextEmptySlotIndex(resolved.slots, 2, true), 3);

  // Tray marks Umbral Intensify as equipped and Intensify as mutually exclusive conflict
  const allTray = filterLoadoutTrayItems({
    catalog: CATALOG,
    equipment: ASH,
    resolved,
    inventory: {
      counts: {
        [BRIEF_RESPITE.id]: 1,
        [POWER_DRIFT.id]: 1,
        [UMBRAL_INTENSIFY.id]: 1,
      },
    },
    query: '',
    tab: 'all',
    polarityFilter: 'all',
    sort: 'owned',
    en: false,
  });

  const umbralEntry = allTray.items.find(e => e.item.id === UMBRAL_INTENSIFY.id);
  const intensifyEntry = allTray.items.find(e => e.item.id === INTENSIFY.id);
  assert.equal(umbralEntry?.status, 'equipped');
  assert.equal(intensifyEntry?.status, 'conflict');
  assert.equal(intensifyEntry?.conflictWithName, '暗影 聚精会神');

  const exilusOnly = filterLoadoutTrayItems({
    catalog: CATALOG,
    equipment: ASH,
    resolved,
    query: '',
    tab: 'exilus',
    polarityFilter: 'all',
    sort: 'name',
    en: true,
  });
  assert.deepEqual(
    exilusOnly.items.map(e => e.item.id),
    [POWER_DRIFT.id],
  );

  const arcaneOnly = filterLoadoutTrayItems({
    catalog: CATALOG,
    equipment: ASH,
    resolved,
    query: '',
    tab: 'arcane',
    polarityFilter: 'all',
    sort: 'name',
    en: true,
  });
  assert.deepEqual(
    arcaneOnly.items.map(e => e.item.id),
    [ARCANE_ENERGIZE.id],
  );

  const tabs = getAvailableTrayTabs('warframe', { hasRivens: false });
  assert.deepEqual(tabs, ['all', 'aura', 'exilus', 'arcane', 'owned', 'missing']);
});

test('resolveLoadoutCardImageSources prefers mod.cardImage then wikiaThumbnail and imageUrl ahead of missing local artwork', () => {
  const umbralSources = resolveLoadoutCardImageSources({
    category: 'mod',
    image: '/reference/artwork/missing-umbral.png',
    imageUrl: 'https://cdn.alecaframe.com/warframeData/img/WarframeUmbraModC.jpg',
    mod: { wikiaThumbnail: 'https://wiki.warframe.com/images/UmbralIntensifyMod.png' },
  });
  assert.deepEqual(umbralSources, [
    'https://wiki.warframe.com/images/UmbralIntensifyMod.png',
    'https://cdn.alecaframe.com/warframeData/img/WarframeUmbraModC.jpg',
    '/reference/artwork/missing-umbral.png',
    LOADOUT_MOD_ARTWORK_FALLBACK,
  ]);

  const archonSources = resolveLoadoutCardImageSources({
    category: 'mod',
    image: '/reference/mod-cards/archon.webp',
    imageUrl: 'https://warframe.market/archon.webp',
    mod: {
      cardImage: '/reference/mod-cards/archon.webp',
      wikiaThumbnail: 'https://wiki.warframe.com/images/ArchonVitalityMod.png',
    },
  });
  assert.equal(archonSources[0], '/reference/mod-cards/archon.webp');
  assert.equal(archonSources[1], 'https://wiki.warframe.com/images/ArchonVitalityMod.png');

  const arcaneSources = resolveLoadoutCardImageSources({
    category: 'arcane',
    image: '/reference/artwork/arcane-energize.png',
    imageUrl: 'https://wiki.warframe.com/images/ArcaneEnergize.png',
  });
  assert.deepEqual(arcaneSources, [
    '/reference/artwork/arcane-energize.png',
    'https://wiki.warframe.com/images/ArcaneEnergize.png',
    LOADOUT_ARCANE_ARTWORK_FALLBACK,
  ]);

  const slots = createBlankSlotsForTemplate('warframe');
  slots[2].itemId = '/Lotus/Upgrades/Mods/Sets/Umbra/WarframeUmbraModB';
  slots[2].targetRank = 10;
  const resolved = resolveBuildLoadout({
    draft: { title: 'Ash', equipmentId: ASH.id, hasCatalystOrReactor: true, slots },
    catalog: [
      ASH,
      {
        ...UMBRAL_INTENSIFY,
        image: '/reference/artwork/missing-umbral.png',
        imageUrl: 'https://cdn.alecaframe.com/warframeData/img/WarframeUmbraModC.jpg',
        mod: {
          ...UMBRAL_INTENSIFY.mod,
          wikiaThumbnail: 'https://wiki.warframe.com/images/UmbralIntensifyMod.png',
        },
      },
    ],
  });
  assert.equal(
    resolved.slots[2].cardImage,
    'https://wiki.warframe.com/images/UmbralIntensifyMod.png',
  );
});
