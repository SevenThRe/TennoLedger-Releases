import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { buildEndoRows } from '../src/endoModel.ts';
import {
  FORMA_BLUEPRINT_ID,
  buildIntactChanceMap,
  buildIntactChanceRangeMap,
  inferRelicRewardRarity,
  rankRelicRewardChoices,
  type RelicRewardCandidate,
} from '../src/relicRewardAdvisorModel.ts';
import { relicDucatValues } from '../src/relicOverviewModel.ts';
import { UNTRADEABLE_ZERO_PLAT_REWARD_IDS, expectedBest } from '../src/relicExtrasModel.ts';
import type { Relic } from '../src/relicModel.ts';
import { inventorySetState, type InventorySet } from '../src/inventorySetsModel.ts';
import { inventoryCompletion } from '../src/inventoryViewModel.ts';
import { craftingProgress } from '../src/craftingProgress.ts';
import { saleSnapshot } from '../src/saleSnapshot.ts';
import { buildParentIndex } from '../src/craftingUpstreamModel.ts';
import {
  clearLoadoutDraftSlots,
  duplicateLoadoutDraft,
  isSlotEmpty,
  swapLoadoutSlotMods,
} from '../src/assistant/loadoutBuilderModel.ts';
import {
  computeLoadoutStatSummary,
  computeSlotDrain,
  decodeLoadoutShareCode,
  encodeLoadoutShareCode,
  getModExclusionFamily,
  type LoadoutCatalogItem,
  type LoadoutDraft,
} from '../src/assistant/loadoutModel.ts';
import {
  buildPlanetNodeMap3D,
  canonicalMissionBaseKey,
  planetLevelRange,
} from '../src/starChartModel.ts';
import { applyTodoScheduledResets, parseTodoList } from '../src/todoModel.ts';
import { estimateSimultaneousEquippedModCopies } from '../src/modEquippedCountModel.ts';
import { normalizeCircuitKey } from '../src/circuitStatus.ts';

function readSrc(relFromSrc: string): string {
  return readFileSync(new URL(`../src/${relFromSrc}`, import.meta.url), 'utf8');
}

// ============================================================================
// Part A — Foundry, Inventory, Mastery, Relics & Rivens
// ============================================================================

test('Wave4A-A4: buildEndoRows protects simultaneous equipped copies across distinct slots while keeping 25 Warframes as 1 copy', () => {
  const catalog = [
    {
      id: '/Lotus/Upgrades/Mods/Warframe/Vitality',
      category: 'Warframe Mod',
      rarity: 'Common',
      maximumRank: 10,
      rarityMultiplier: 1,
      upgradeSupported: true,
      hidden: false,
      description: '',
      levels: [],
      sources: [],
    },
    {
      id: '/Lotus/Upgrades/Mods/Rifle/Serration',
      category: 'Primary Mod',
      rarity: 'Uncommon',
      maximumRank: 10,
      rarityMultiplier: 2,
      upgradeSupported: true,
      hidden: false,
      description: '',
      levels: [],
      sources: [],
    },
  ];

  const warframes = Array.from({ length: 25 }, (_, i) => `/Lotus/Powersuits/Frame${i}/Frame${i}`);
  const snapshot = {
    upgradeCountsByRank: {
      '/Lotus/Upgrades/Mods/Warframe/Vitality': { '0': 4 },
      '/Lotus/Upgrades/Mods/Rifle/Serration': { '0': 3 },
    },
    looseUnrankedMods: {
      '/Lotus/Upgrades/Mods/Warframe/Vitality': 4,
      '/Lotus/Upgrades/Mods/Rifle/Serration': 3,
    },
    modUsedBy: {
      '/Lotus/Upgrades/Mods/Warframe/Vitality': warframes,
      '/Lotus/Upgrades/Mods/Rifle/Serration': [
        '/Lotus/Weapons/Tenno/Rifle/SomaPrime',
        '/Lotus/Types/Sentinels/SentinelWeapons/LaserRifle',
      ],
    },
  };

  const result = buildEndoRows(catalog, snapshot, 1, true);
  const vitRow = result.rows.find(r => r.id.endsWith('/Vitality'));
  const serRow = result.rows.find(r => r.id.endsWith('/Serration'));
  assert.ok(vitRow);
  assert.ok(serRow);
  assert.equal(vitRow.duplicates, 3);
  assert.equal(vitRow.kept, 1);
  // Primary + SentinelWeapon require 2 simultaneous copies even when keep=1
  assert.equal(serRow.duplicates, 1);
  assert.equal(serRow.kept, 2);
});

test('Wave4A-A5: relicRewardAdvisorModel handles mixed 65/25 ducats, Intact ranges, and quantity >= 2 (2x Forma)', () => {
  const rangeMap = buildIntactChanceRangeMap([
    {
      refinement: 'Radiant',
      rewards: [{ id: '/part/mixed65', chance: 20 }],
    },
    {
      refinement: 'Intact',
      rewards: [
        { id: '/part/mixed65', chance: 2 },
        { id: '/part/mixed25', chance: 11 },
        { id: FORMA_BLUEPRINT_ID, chance: 25.33 },
      ],
    },
    {
      refinement: 'Intact',
      rewards: [
        { id: '/part/mixed65', chance: 11 },
        { id: '/part/mixed25', chance: 25.33 },
      ],
    },
  ]);

  assert.deepEqual(rangeMap['/part/mixed65'], { minChance: 2, maxChance: 11 });
  assert.deepEqual(rangeMap['/part/mixed25'], { minChance: 11, maxChance: 25.33 });
  assert.equal(rangeMap[FORMA_BLUEPRINT_ID], undefined);

  // Average map remains backward compatible for existing callers
  const avgMap = buildIntactChanceMap([
    { refinement: 'Intact', rewards: [{ id: '/part/mixed25', chance: 11 }] },
    { refinement: 'Intact', rewards: [{ id: '/part/mixed25', chance: 25.33 }] },
  ]);
  assert.equal(avgMap['/part/mixed25'], 18.17);

  // Ambiguous 65 -> rank 2.5 when range spans 2%..11% or midpoint avg 6.5, exact 2% -> 3, exact 11% -> 2
  assert.equal(inferRelicRewardRarity('/part/mixed65', 65, null, rangeMap['/part/mixed65']).rank, 2.5);
  assert.equal(inferRelicRewardRarity('/part/mixed65', 65, 6.5).rank, 2.5);
  assert.equal(inferRelicRewardRarity('/part/mixed65', 65, 2, rangeMap['/part/mixed65']).rank, 3);
  assert.equal(inferRelicRewardRarity('/part/mixed65', 65, 11).rank, 2);

  // Ambiguous 25 -> rank 1.5 when range spans 11%..25.33% or midpoint avg 18.17, exact 11% -> 2, exact 25.33% -> 1
  assert.equal(inferRelicRewardRarity('/part/mixed25', 25, null, rangeMap['/part/mixed25']).rank, 1.5);
  assert.equal(inferRelicRewardRarity('/part/mixed25', 25, 18.17).rank, 1.5);
  assert.equal(inferRelicRewardRarity('/part/mixed25', 25, 11, rangeMap['/part/mixed25']).rank, 2);
  assert.equal(inferRelicRewardRarity('/part/mixed25', 25, 25.33).rank, 1);

  // 2x Forma gets silver/rank 2 and beats 1x Forma and low-value owned Bronze
  const formaAdvice = rankRelicRewardChoices([
    {
      index: 0,
      itemId: FORMA_BLUEPRINT_ID,
      label: 'Forma Blueprint',
      quantity: 1,
    },
    {
      index: 1,
      itemId: FORMA_BLUEPRINT_ID,
      label: '2X Forma Blueprint',
      quantity: 2,
    },
  ]);
  assert.equal(formaAdvice.bestIndex, 1);
  assert.equal(formaAdvice.best?.rarity, 'silver');
  assert.equal(formaAdvice.best?.rarityRank, 2);

  // Quantity multiplies effectivePrice and effectiveDucats, and bQty - aQty breaks ties before index
  const baseCand: Omit<RelicRewardCandidate, 'index' | 'quantity'> = {
    itemId: '/part/common',
    label: 'Common Part',
    parentOwnedCount: 1,
    partOwnedCount: 1,
    price: 5,
    ducats: 15,
    intactChance: 25.33,
  };
  const qtyAdvice = rankRelicRewardChoices([
    { ...baseCand, index: 0, quantity: 1 },
    { ...baseCand, index: 1, quantity: 2 },
  ]);
  assert.equal(qtyAdvice.bestIndex, 1);
  assert.equal(qtyAdvice.best?.effectivePrice, 10);
  assert.equal(qtyAdvice.best?.effectiveDucats, 30);

  const qtyTieAdvice = rankRelicRewardChoices([
    { index: 0, itemId: '/part/a', label: 'A', parentOwnedCount: 1, partOwnedCount: 1, price: null, ducats: 15, intactChance: 25.33, quantity: 1 },
    { index: 1, itemId: '/part/b', label: 'B', parentOwnedCount: 1, partOwnedCount: 1, price: null, ducats: 15, intactChance: 25.33, quantity: 1 },
    { index: 2, itemId: '/part/c', label: 'C', parentOwnedCount: 1, partOwnedCount: 1, price: null, ducats: null, intactChance: 25.33, quantity: 3 },
    { index: 3, itemId: '/part/d', label: 'D', parentOwnedCount: 1, partOwnedCount: 1, price: null, ducats: null, intactChance: 25.33, quantity: 1 },
  ]);
  const cItem = qtyTieAdvice.ranked.find(r => r.index === 2)!;
  const dItem = qtyTieAdvice.ranked.find(r => r.index === 3)!;
  assert.ok(qtyTieAdvice.ranked.indexOf(cItem) < qtyTieAdvice.ranked.indexOf(dItem));
});

test('Wave4A-A6: relicDucatValues defaults untradeables, Ayatan Amber Star, and Requiem mods to 0 and expectedBest avoids slot collisions', () => {
  const requiemRelic: Relic = {
    id: 'requiem-test',
    name: 'Requiem I',
    base: 'Requiem I',
    era: 'Requiem',
    refinement: 'Intact',
    vaulted: false,
    rewards: [
      { id: '/Lotus/Types/Items/FusionTreasures/AyatanStarAmber', name: 'Ayatan Amber Star', chance: 25.33, ducats: null },
      { id: '/Lotus/Types/Items/MiscItems/RivenFragment', name: 'Riven Sliver', chance: 25.33, ducats: null },
      { id: '/Lotus/Types/Recipes/Components/WeaponUtilityUnlockerBlueprint', name: 'Exilus Weapon Adapter Blueprint', chance: 11, ducats: null },
      { id: '/Lotus/Upgrades/Mods/Immortal/ImmortalOneMod', name: 'Lohk', chance: 11, ducats: null },
      { id: '/Lotus/Types/Items/MiscItems/Kuva', name: '1200X Kuva', chance: 25.33, ducats: null },
      { id: '/Lotus/Types/Items/FusionTreasures/OroFusexOrnamentB', name: 'Ayatan Amber Star Alt', chance: 2, ducats: null },
    ],
  };

  const ducats = relicDucatValues(requiemRelic);
  for (const rw of requiemRelic.rewards) {
    assert.equal(ducats[rw.id], 0, `${rw.id} should default to 0 ducats`);
  }
  assert.equal(expectedBest(requiemRelic, ducats, 1), 0);
  assert.ok(UNTRADEABLE_ZERO_PLAT_REWARD_IDS.has('/Lotus/Types/Items/MiscItems/Kuva'));

  // Slot collision case: 1x Forma (0 ducats) + 2x Forma sharing FormaBlueprint ID
  const duplicateFormaRelic: Relic = {
    id: 'meso-d1-test',
    name: 'Meso D1',
    base: 'Meso D1',
    era: 'Meso',
    refinement: 'Intact',
    vaulted: false,
    rewards: [
      { id: FORMA_BLUEPRINT_ID, name: 'Forma Blueprint', chance: 25.33, ducats: 0 },
      { id: FORMA_BLUEPRINT_ID, name: '2X Forma Blueprint', chance: 25.33, ducats: null },
      { id: '/Lotus/Types/Items/MiscItems/PrimePart', name: 'Prime Part', chance: 49.34, ducats: 100 },
    ],
  };
  const dValues = relicDucatValues(duplicateFormaRelic);
  assert.equal(expectedBest(duplicateFormaRelic, dValues, 1), 49.34);

  // Per-slot distinct values when same item ID occupies two slots with different ducat/slot overrides
  const splitValuesRelic: Relic = {
    id: 'split-slot',
    name: 'Split Slot',
    base: 'Split Slot',
    era: 'Lith',
    refinement: 'Intact',
    vaulted: false,
    rewards: [
      { id: FORMA_BLUEPRINT_ID, name: '1X Forma', chance: 50, ducats: 0 },
      { id: FORMA_BLUEPRINT_ID, name: '2X Forma', chance: 50, ducats: 45 },
    ],
  };
  assert.equal(expectedBest(splitValuesRelic, relicDucatValues(splitValuesRelic), 1), 22.5);
});

test('Wave4A-A7: Prime set completion weights by required units, uses isInventoryAvailable, skips ResourceBlueprint, and sorts relics numerically', () => {
  const dualSet: InventorySet = {
    id: 'dual-set',
    slug: 'dual_set',
    parentId: 'parent-frame',
    name: 'Dual Set',
    unverifiedReason: null,
    parts: [
      { itemId: 'barrel', quantity: 2, slug: 'barrel', ducats: 15 },
      { itemId: 'blueprint', quantity: 1, slug: 'bp', ducats: 45 },
    ],
  };

  // Optional missingOwnedGroups still marks inventory available
  const partialSnap = {
    complete: false,
    missingOwnedGroups: ['Sentinels'],
    counts: { barrel: 1, blueprint: 3 },
  };
  const st = inventorySetState(dualSet, partialSnap);
  assert.equal(st.ready, 0);
  assert.ok(Math.abs((st.completion ?? 0) - 2 / 3) < 1e-9);

  // Required missingOwnedGroups keeps uncaptured counts null
  const blockedSnap = {
    complete: false,
    missingOwnedGroups: ['MiscItems'],
    counts: { barrel: 1 },
  };
  assert.equal(inventorySetState(dualSet, blockedSnap).completion, null);

  assert.ok(
    Math.abs(
      (inventoryCompletion(
        [
          { itemId: 'a', quantity: 2 },
          { itemId: 'a', quantity: 1 },
          { itemId: 'b', quantity: 1 },
        ],
        id => (id === 'a' ? 2 : 1),
      ) ?? 0) - 0.75,
    ) < 1e-9,
  );

  assert.equal(craftingProgress({ id: 'missing-item', maxRank: 30 }, partialSnap).owned, 0);
  assert.equal(craftingProgress({ id: 'missing-item', maxRank: 30 }, blockedSnap).owned, null);

  const saleRes = saleSnapshot(
    [{ id: 'part', owned: 2, ducats: 15, price: 10 }],
    [{ id: 'goal', components: [{ id: 'part', needed: 1, output: 0, kind: 'blueprint', components: [] }] }],
    new Map([['goal', { id: 'goal', maxRank: 30 }]]),
    {
      complete: false,
      missingOwnedGroups: ['Sentinels'],
      counts: { part: 2 },
      ranks: {},
      pendingRecipes: {},
      masteryAccount: { ranksComplete: true },
    },
  );
  assert.equal(saleRes.find(r => r.id === 'part')?.safeToSell, 1);

  const blockedSaleRes = saleSnapshot(
    [{ id: 'part', owned: 2, ducats: 15, price: 10 }],
    [{ id: 'goal', components: [{ id: 'part', needed: 1, output: 0, kind: 'blueprint', components: [] }] }],
    new Map([['goal', { id: 'goal', maxRank: 30 }]]),
    {
      complete: false,
      missingOwnedGroups: ['MiscItems'],
      counts: { part: 2 },
      ranks: {},
      pendingRecipes: {},
      masteryAccount: { ranksComplete: true },
    },
  );
  assert.equal(blockedSaleRes.find(r => r.id === 'part')?.safeToSell, null);

  const upstream = buildParentIndex([
    {
      id: '/Lotus/Types/Items/MiscItems/OrokinCell',
      name: 'Orokin Cell',
      recipe: {
        output: 1,
        parts: [
          { itemId: '/Lotus/Types/Recipes/Components/OrokinCellResourceBlueprint', quantity: 1, reusable: true },
          { itemId: '/Lotus/Types/Items/MiscItems/AlloyPlate', quantity: 50000 },
        ],
      },
    },
    {
      id: '/Lotus/Weapons/RealWeapon',
      name: 'Real Weapon',
      recipe: {
        output: 1,
        parts: [{ itemId: '/Lotus/Types/Items/MiscItems/AlloyPlate', quantity: 500 }],
      },
    },
  ]);
  assert.deepEqual(
    upstream.get('/Lotus/Types/Items/MiscItems/AlloyPlate')?.map(e => e.itemId),
    ['/Lotus/Weapons/RealWeapon'],
  );

  const collectionSrc = readSrc('Collection.tsx');
  assert.match(collectionSrc, /parent&&parent\.maxRank>0&&r!==null&&r>=parent\.maxRank/);
  const relicsSrc = readSrc('InventoryRelics.tsx');
  assert.match(relicsSrc, /new Intl\.Collator\(undefined,\{numeric:true\}\)/);
  assert.match(relicsSrc, /isInventoryAvailable\(snapshot\)/);
});

// ============================================================================
// Part B — Loadout, StarChart, World, Todo & Bounties
// ============================================================================

test('Wave4A-B1: customRiven lifecycle in isSlotEmpty, swapLoadoutSlotMods, clearLoadoutDraftSlots, duplicateLoadoutDraft, and ModLoadoutBuilder', () => {
  const customRiven = {
    name: 'Torid Crita',
    polarity: 'madurai' as const,
    rank: 8,
    attributes: [{ slug: 'critical_chance', value: 180, positive: true }],
  };
  const draft: LoadoutDraft = {
    title: 'Torid Build',
    equipmentId: '/wep/torid',
    hasCatalystOrReactor: true,
    customShards: [{ color: 'red', tau: true, effectKey: 'strength' }],
    slots: [
      { slotIndex: 0, slotKind: 'main', slotPolarity: 'none', itemId: null, customRiven, targetRank: 8 },
      { slotIndex: 1, slotKind: 'main', slotPolarity: 'none', itemId: null, targetRank: 0 },
      { slotIndex: 2, slotKind: 'exilus', slotPolarity: 'none', itemId: null, targetRank: 0 },
    ],
  };

  assert.equal(isSlotEmpty(draft.slots[0]), false);
  assert.equal(isSlotEmpty(draft.slots[1]), true);

  // Main <-> Exilus swap rejected for customRiven
  assert.equal(swapLoadoutSlotMods(draft, 0, 2, []), null);

  // Main <-> Main swap copies customRiven cleanly
  const swapped = swapLoadoutSlotMods(draft, 0, 1, []);
  assert.ok(swapped);
  assert.equal(swapped.slots[0].customRiven, null);
  assert.equal(swapped.slots[1].customRiven?.name, 'Torid Crita');

  // Duplicate deep clones customRiven and attributes + customShards
  const dup = duplicateLoadoutDraft(draft, true);
  assert.notStrictEqual(dup.slots[0].customRiven, draft.slots[0].customRiven);
  assert.notStrictEqual(dup.slots[0].customRiven?.attributes, draft.slots[0].customRiven?.attributes);
  assert.notStrictEqual(dup.customShards, draft.customShards);

  // Clear wipes customRiven
  const cleared = clearLoadoutDraftSlots(draft);
  assert.equal(cleared.slots[0].customRiven, null);

  // Source guards for ModLoadoutBuilder undo history and customRiven clearing
  const mlbSrc = readSrc('ModLoadoutBuilder.tsx');
  assert.match(mlbSrc, /s\.itemId \|\| s\.rivenId \|\| s\.customRiven/);
  assert.match(mlbSrc, /updateDraft\(prev => clearLoadoutDraftSlots\(prev/);
  assert.match(mlbSrc, /swapLoadoutSlotMods\(/);
  assert.doesNotMatch(mlbSrc, /setDraft\(clearLoadoutDraftSlots/);
});

test('Wave4A-B2: Universal polarity drain, Valence IPS 20/30/50 + DoT non-double-count, exclusion families, TLB1 round-trip, and Compare modal', () => {
  // Omni Forma vs Umbra is neutral
  assert.deepEqual(
    computeSlotDrain({ slotKind: 'main', slotPolarity: 'universal', modPolarity: 'umbra', baseDrain: 6, rank: 10 }),
    { effectiveDrain: 16, match: 'neutral' },
  );
  assert.deepEqual(
    computeSlotDrain({ slotKind: 'main', slotPolarity: 'umbra', modPolarity: 'universal', baseDrain: 6, rank: 10 }),
    { effectiveDrain: 16, match: 'neutral' },
  );
  assert.deepEqual(
    computeSlotDrain({ slotKind: 'main', slotPolarity: 'madurai', modPolarity: 'universal', baseDrain: 6, rank: 4 }),
    { effectiveDrain: 5, match: 'match' },
  );
  assert.deepEqual(
    computeSlotDrain({ slotKind: 'stance', slotPolarity: 'madurai', modPolarity: 'aura', baseDrain: -2, rank: 3 }),
    { effectiveDrain: 10, match: 'match' },
  );

  // Valence without raw damageBreakdown seeds 20/30/50 IPS weights (not 100% Valence)
  const kuvaWep: LoadoutCatalogItem = { id: '/wep/kuva', name: 'Kuva Heck', category: 'Primary', maxRank: 40 };
  const heatMod: LoadoutCatalogItem = {
    id: '/mod/hellfire',
    name: 'Hellfire',
    category: 'Mod',
    mod: { rarity: 'Uncommon', polarity: 'naramon', baseDrain: 4, fusionLimit: 5, compatName: 'PRIMARY' },
  };
  const valenceOnlyRes = resolveBuildLoadoutSafe(kuvaWep, [], { element: 'heat', pct: 60 });
  assert.ok(valenceOnlyRes.statSummary?.kind === 'weapon');
  if (valenceOnlyRes.statSummary?.kind === 'weapon') {
    const heatSlice = valenceOnlyRes.statSummary.damageBreakdown?.find(d => d.type === 'Heat');
    assert.ok(heatSlice);
    // 60 / (100 + 60) = 37.5%
    assert.ok(Math.abs(heatSlice.sharePct - 37.5) < 0.2, `expected ~37.5% Valence share, got ${heatSlice.sharePct}`);
  }

  // Innate Heat Valence share must NOT boost heatElemMult DoT scaling a second time
  const valenceDotRes = resolveBuildLoadoutSafe(
    kuvaWep,
    [],
    { element: 'heat', pct: 60 },
    { totalDamage: 100, criticalChance: 0, criticalMultiplier: 1, procChance: 1, fireRate: 1 },
    0,
  );
  assert.ok(valenceDotRes.statSummary?.kind === 'weapon');
  if (valenceDotRes.statSummary?.kind === 'weapon') {
    // baseDmg=160, slash=31.25% (105 DPS), heat=37.5% with modded heatElemMult=1.0 (180 DPS) -> 285 exact
    assert.equal(valenceDotRes.statSummary.dotDpsIndex, 285);
  }

  // With Hellfire (+90% Heat) + 60% Heat Valence, moddedElemPctByKind.heat stays 90% (heatElemMult=1.9, not 2.275)
  const withHeatMod = resolveBuildLoadoutSafe(
    kuvaWep,
    [heatMod],
    { element: 'heat', pct: 60 },
    { totalDamage: 100, criticalChance: 0, criticalMultiplier: 1, procChance: 1, fireRate: 1 },
    0,
  );
  assert.ok(withHeatMod.statSummary?.kind === 'weapon');
  if (withHeatMod.statSummary?.kind === 'weapon') {
    // baseDmg=160, ips=62.5%, heat=127.5%, total=190%; slashWeight=31.25/190 (55.26 DPS), heatWeight=127.5/190*1.9*480=612 -> 667
    assert.equal(withHeatMod.statSummary.dotDpsIndex, 667);
  }

  // Mod exclusion families
  assert.equal(getModExclusionFamily('Parasitic Vitality'), getModExclusionFamily('Vitality'));
  assert.equal(getModExclusionFamily('Spectral Serration'), getModExclusionFamily('Serration'));
  assert.equal(getModExclusionFamily('Galvanized Scope'), getModExclusionFamily('Argon Scope'));
  assert.equal(getModExclusionFamily('Galvanized Crosshairs'), getModExclusionFamily('Hydraulic Crosshairs'));
  assert.equal(getModExclusionFamily('Galvanized Reflex'), getModExclusionFamily('Corrupt Charge'));
  assert.equal(getModExclusionFamily('Galvanized Elementalist'), getModExclusionFamily('Primed Melee Elementalist'));
  assert.equal(getModExclusionFamily('Galvanized Shot'), getModExclusionFamily('Sure Shot'));
  assert.equal(getModExclusionFamily('Galvanized Savvy'), getModExclusionFamily('Shotgun Savvy'));
  assert.equal(getModExclusionFamily('Galvanized Acceleration'), getModExclusionFamily('Fatal Acceleration'));
  assert.equal(getModExclusionFamily('Primed Bane of Grineer'), getModExclusionFamily('Bane of Grineer'));
  assert.equal(getModExclusionFamily('Primed Cleanse Corrupted'), getModExclusionFamily('Cleanse Corrupted'));
  assert.equal(getModExclusionFamily('Primed Expel Corpus'), getModExclusionFamily('Expel Corpus'));
  assert.equal(getModExclusionFamily('Primed Smite Infested'), getModExclusionFamily('Smite Infested'));

  // TLB1 share code round-trip preserves customRiven on none-polarity slot and customShards
  const shareDraft: LoadoutDraft = {
    title: 'Share Sim',
    equipmentId: kuvaWep.id,
    hasCatalystOrReactor: true,
    customShards: [{ color: 'purple', tau: true, effectKey: 'melee_crit' }],
    slots: [
      {
        slotIndex: 1,
        slotKind: 'main',
        slotPolarity: 'none',
        itemId: null,
        targetRank: 8,
        customRiven: {
          name: 'Heck Visi-crita',
          polarity: 'vazarin',
          rank: 8,
          attributes: [
            { slug: 'base_damage_/_melee_damage', value: 165, positive: true },
            { slug: 'critical_chance', value: 110, positive: true },
          ],
        },
      },
    ],
  };
  const code = encodeLoadoutShareCode(shareDraft);
  const decoded = decodeLoadoutShareCode(code, [kuvaWep], true);
  assert.ok(decoded);
  assert.deepEqual(decoded.customShards, shareDraft.customShards);
  assert.equal(decoded.slots[1].customRiven?.name, 'Heck Visi-crita');
  assert.equal(decoded.slots[1].customRiven?.polarity, 'vazarin');
  assert.equal(decoded.slots[1].customRiven?.attributes.length, 2);

  // LoadoutCompareModal source checks unsaved differences before excluding matching ID
  const compareSrc = readSrc('loadout/LoadoutCompareModal.tsx');
  assert.match(compareSrc, /isSameSavedUnchanged/);
  assert.match(compareSrc, /JSON\.stringify\(e\.draft\)\s*===\s*serializedCurrent/);
});

function resolveBuildLoadoutSafe(
  eq: LoadoutCatalogItem,
  mods: LoadoutCatalogItem[],
  valenceBonus?: { element: 'heat' | 'toxin'; pct: number },
  baseStats: Readonly<Record<string, number>> = {
    totalDamage: 100,
    criticalChance: 0.2,
    criticalMultiplier: 2,
    procChance: 0.25,
    fireRate: 2,
  },
  enemyArmor?: number,
) {
  const slots = mods.map((m, idx) => ({
    slotIndex: idx,
    slotKind: 'main' as const,
    slotPolarity: 'none' as const,
    itemId: m.id,
    targetRank: m.mod?.fusionLimit ?? 5,
    name: m.name,
    rarity: m.mod?.rarity ?? 'Common',
    modPolarity: m.mod?.polarity ?? ('none' as const),
    baseDrain: m.mod?.baseDrain ?? 4,
    maxRank: m.mod?.fusionLimit ?? 5,
    effectiveDrain: 4,
    polarityMatch: 'neutral' as const,
    status: 'owned_ready' as const,
    ownedCount: 1,
    ownedHighestRank: m.mod?.fusionLimit ?? 5,
    endoNeeded: 0,
    creditsNeeded: 0,
    tradable: true,
    marketSlug: null,
    estimatedPrice: null,
    favorite: false,
    effectPreview: '',
  }));
  return {
    statSummary: computeLoadoutStatSummary(
      slots,
      eq.category === 'Warframe' ? 'warframe' : 'gun',
      undefined,
      baseStats,
      {
        valenceBonus,
        enemyArmor,
        itemDetail: {
          id: eq.id,
          name: eq.name,
          category: eq.category,
          stats: baseStats,
        },
      },
    ),
  };
}

test('Wave4A-B3: starChartModel canonical keys, Zariman/Deimos aliases, nodeId fissure matching, FarmRoutes & StarChart3DCanvas guards', () => {
  assert.equal(canonicalMissionBaseKey('Deimos/Sanctum Bounty').baseLower, 'sanctum anatomica');
  assert.equal(canonicalMissionBaseKey('Zariman Bounty').baseLower, 'chrysalith');
  assert.equal(canonicalMissionBaseKey('Zariman/Chrysalith (Mobile Defense)').baseLower, 'chrysalith');

  const worldNodes = {
    nodes: {
      SolNodeZariman1: { name: 'Everview Arc', planet: 'Zariman Ten Zero', missionType: 'Void Flood', minLevel: 50, maxLevel: 55 },
      SolNodeDeimosDark: { name: 'Armatus', planet: 'Dark Refractory, Deimos', missionType: 'Disruption', minLevel: 45, maxLevel: 50 },
    },
  };
  assert.deepEqual(planetLevelRange('Deimos', worldNodes), { minLevel: 45, maxLevel: 50 });

  const zarimanMap = buildPlanetNodeMap3D({
    planetKey: 'Zariman',
    stops: [],
    worldNodes,
    checkedSet: new Set(),
    liveFissures: [
      {
        nodeId: 'SolNodeZariman1',
        node: 'Zariman Flood Raw',
        planet: 'Zariman Ten Zero',
        missionType: 'Void Flood',
        tier: 'Omnia',
        steelPath: false,
        expiry: '2026-12-12T00:00:00Z',
        relicNames: ['Axi A1'],
        itemIds: ['/part/x'],
      },
    ],
  });
  const fissureNode = zarimanMap.nodes.find(n => n.id === 'fissure:everview arc');
  assert.ok(fissureNode, 'Zariman fissure should resolve via worldNodes[nodeId].name -> everview arc');
  assert.equal(fissureNode.kind, 'relic');

  const farmRoutesSrc = readSrc('FarmRoutes.tsx');
  assert.match(farmRoutesSrc, /window\.addEventListener\('pointerdown', onPointerDown\)/);
  assert.match(farmRoutesSrc, /if \(mode === 'starchart'\)\s*\{\s*setFilterMenuOpen\(false\);/);
  assert.match(farmRoutesSrc, /state\.needFilter !== 'hide-common'/);
  assert.match(farmRoutesSrc, /nodeId: ev\.nodeId/);
  assert.match(farmRoutesSrc, /nodeId: f\.nodeId/);

  const canvasSrc = readSrc('StarChart3DCanvas.tsx');
  assert.match(canvasSrc, /let contextLost = false/);
  assert.match(canvasSrc, /if \(!contextLost\)\s*\{\s*renderer\.render\(scene, camera\)/);
  assert.match(canvasSrc, /dragRef\.current = null;\s*suppressClickRef\.current = false;/);
});

test('Wave4A-B4: todoModel timestamp fallback reset, WorldProvider notification scoping, WorldRail bounty gate, and Circuit rollover fallback', () => {
  // Persisted daily todo missing lastResetKey derives reset key from updatedAt (yesterday) rather than stamping today
  const yesterdayIso = '2026-12-10T10:00:00.000Z';
  const todayMs = Date.parse('2026-12-11T10:00:00.000Z');
  const loaded = parseTodoList([
    {
      id: 'daily-legacy',
      title: 'Sortie',
      current: 1,
      target: 1,
      completed: true,
      resetPolicy: 'daily',
      createdAt: '2026-12-09T08:00:00.000Z',
      updatedAt: yesterdayIso,
    },
  ]);
  assert.equal(loaded[0].lastResetKey, '2026-12-10');
  const resetRes = applyTodoScheduledResets(loaded, todayMs);
  assert.equal(resetRes.changed, true);
  assert.equal(resetRes.todos[0].completed, false);
  assert.equal(resetRes.todos[0].current, 0);
  assert.equal(resetRes.todos[0].lastResetKey, '2026-12-11');

  const worldProviderSrc = readSrc('WorldProvider.tsx');
  assert.match(worldProviderSrc, /world-notification-update[\s\S]*noticeForScope\(e\.payload,scopeRef\.current\)/);
  assert.match(worldProviderSrc, /ordisTakeoverRef\.current\|\|e\.payload\.systemState==='ordis-takeover'/);
  assert.match(worldProviderSrc, /window\.addEventListener\('pointerup',clearPointerSelecting\)/);

  const worldRailSrc = readSrc('WorldRail.tsx');
  assert.match(worldRailSrc, /bountyPrefs\.enabled\?findActiveBountyMatches\(bounties,bountyPrefs,a\.now\):\[\]/);

  const circuitSrc = readSrc('CircuitPanel.tsx');
  assert.match(circuitSrc, /NORMAL_CIRCUIT_ROTATIONS/);
  assert.match(circuitSrc, /STEEL_PATH_CIRCUIT_ROTATIONS/);
  assert.match(circuitSrc, /resolveCircuitScheduleWithRollover/);
});

test('ReAudit: modEquippedCountModel distinguishes real ItemType paths, inferRelicRewardRarity prioritizes mixed ranges, and CircuitPanel normalizes Ack & Brunt', () => {
  // Hound melee + Tenno melee -> 2 simultaneous slots
  assert.equal(
    estimateSimultaneousEquippedModCopies([
      '/Lotus/Weapons/Tenno/Melee/Swords/Skana',
      '/Lotus/Types/Friendly/Pets/ZanukaPets/ZanukaPetMeleeWeaponPS',
    ]),
    2,
  );
  // Beast Claws + KavatPowerSuit + MOA weapon + Regular Melee -> 3 simultaneous slots
  assert.equal(
    estimateSimultaneousEquippedModCopies([
      '/Lotus/Types/Friendly/Pets/KavatClaws',
      '/Lotus/Powersuits/Khora/Kavat/KhoraKavatPowerSuit',
      '/Lotus/Types/Friendly/Pets/MoaPets/MoaPetComponents/CryoxionWeapon',
      '/Lotus/Weapons/Tenno/Melee/Scythes/Reaper',
    ]),
    3,
  );
  // Corufell (ExaltedArchScythe) stays player_main and does NOT collide with Archgun
  assert.equal(
    estimateSimultaneousEquippedModCopies([
      '/Lotus/Weapons/Tenno/Archwing/Melee/ExaltedArchScythe/ExaltedAWScytheWeapon',
      '/Lotus/Weapons/Tenno/Archwing/Primary/Imperator/ImperatorArchGun',
    ]),
    2,
  );
  // Real mixed catalog averages (e.g. Baruuk 65d avg 3.5, Fragor Handle 65d avg 9.71, Vauban 25d avg 7.39, Braton Stock 25d avg 22.59)
  assert.equal(inferRelicRewardRarity('/part/baruuk65', 65, 3.5, { minChance: 2, maxChance: 11 }).rank, 2.5);
  assert.equal(inferRelicRewardRarity('/part/fragor65', 65, 9.71, { minChance: 2, maxChance: 11 }).rank, 2.5);
  assert.equal(inferRelicRewardRarity('/part/vauban25', 25, 7.39, { minChance: 2, maxChance: 25.33 }).rank, 1.5);
  assert.equal(inferRelicRewardRarity('/part/braton25', 25, 22.59, { minChance: 11, maxChance: 25.33 }).rank, 1.5);

  const overlaySrc = readSrc('GameOverlay.tsx');
  assert.match(overlaySrc, /buildIntactChanceRangeMap/);
  assert.match(overlaySrc, /intactChanceRange:\s*c\.itemId\?intactChanceRanges\[c\.itemId\]\?\?null:null/);
  assert.match(overlaySrc, /c\.quantity\?\?1/);
  assert.match(overlaySrc, /isInventoryAvailable\(snapshot\)/);

  const directorSrc = readSrc('ordis/useOrdisAutonomousDirector.ts');
  assert.match(directorSrc, /buildIntactChanceRangeMap/);
  assert.match(directorSrc, /intactChanceRange:\s*itemId \? \(staticData\.intactChanceRanges\[itemId\] \?\? null\) : null/);
  assert.match(directorSrc, /isInventoryAvailable\(snapshot\)/);

  assert.equal(normalizeCircuitKey('Ack & Brunt'), normalizeCircuitKey('AckAndBrunt'));
  const circuitSrc = readSrc('CircuitPanel.tsx');
  assert.match(circuitSrc, /import[\s\S]*normalizeCircuitKey[\s\S]*from '\.\/circuitStatus'/);
});

