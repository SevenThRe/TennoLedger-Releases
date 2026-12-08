import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import {
  classifyPrimaryWeaponSubtype,
  computeSlotDrain,
  createBlankSlotsForTemplate,
  decodeLoadoutShareCode,
  encodeLoadoutShareCode,
  isExilusMod,
  isModCompatibleWithEquipment,
  type LoadoutCatalogItem,
  type LoadoutDraft,
} from '../src/assistant/loadoutModel.ts';
import {
  swapLoadoutSlotPolarities,
} from '../src/assistant/loadoutBuilderModel.ts';
import { craftingDrops } from '../src/craftingDropModel.ts';
import type { TreeNode } from '../src/craftingDisplay.ts';
import { craftableQuantity, craftingDuration, type CraftingItem } from '../src/craftingNodeModel.ts';
import { dropLocationTranslator, translateStaticDropLocationZh, type LocationData } from '../src/dropLocation.ts';
import {
  buildFarmWorkflow,
  buildWorkflowCatalog,
  buildWorkflowSourceIndex,
  suggestAutoGoalIds,
  type WorkflowItemMeta,
  type WorkflowSnapshot,
} from '../src/farmWorkflowModel.ts';
import { cleanItemLabel, craftingNames, isBarePartName } from '../src/itemNames.ts';
import { summary, type MasteryItem, type MasterySnapshot } from '../src/masteryModel.ts';
import { masteryRows } from '../src/masteryRows.ts';
import type { Relic } from '../src/relicModel.ts';
import type { DemandCatalog } from '../src/resourceDemand.ts';
import { shardEffectDescription } from '../src/shardEffects.ts';
import { missionZh } from '../src/worldModel.ts';

const readPublic = (file: string) =>
  JSON.parse(readFileSync(new URL('../public/' + file, import.meta.url), 'utf8'));
const readSrc = (file: string) =>
  readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');

test('FNDRY-10: loadout validation enforces Exilus, primary weapon subtype, and mismatched Aura drain', () => {
  const warframe: LoadoutCatalogItem = {
    id: '/Lotus/Powersuits/Excalibur/Excalibur',
    name: 'Excalibur',
    category: 'warframe',
  };
  const bratonPrime: LoadoutCatalogItem = {
    id: '/Lotus/Weapons/Tenno/Rifle/BratonPrime',
    name: 'Braton Prime',
    category: 'primary',
  };
  const hek: LoadoutCatalogItem = {
    id: '/Lotus/Weapons/Grineer/LongGuns/GrnHek/GrnHek',
    name: 'Vaykor Hek',
    category: 'primary',
  };
  const parisPrime: LoadoutCatalogItem = {
    id: '/Lotus/Weapons/Tenno/Bows/PrimeParis',
    name: 'Paris Prime',
    category: 'primary',
  };
  const rubicoPrime: LoadoutCatalogItem = {
    id: '/Lotus/Weapons/Tenno/LongGuns/PrimeRubico',
    name: 'Rubico Prime',
    category: 'primary',
  };

  const blindRage: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Warframe/DualStat/CorruptedPowerEfficiencyWarframe',
    name: 'Blind Rage',
    category: 'mod',
    mod: { compatName: 'WARFRAME', baseDrain: 6, fusionLimit: 10, polarity: 'madurai' },
  };
  const serration: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod',
    name: 'Serration',
    category: 'mod',
    mod: { compatName: 'RIFLE', baseDrain: 4, fusionLimit: 10, polarity: 'madurai' },
  };
  const pointBlank: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Shotgun/WeaponDamageAmountMod',
    name: 'Point Blank',
    category: 'mod',
    mod: { compatName: 'SHOTGUN', baseDrain: 4, fusionLimit: 5, polarity: 'madurai' },
  };
  const splitFlights: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Bow/SplitFlightsMod',
    name: 'Split Flights',
    category: 'mod',
    mod: { compatName: 'BOW', baseDrain: 6, fusionLimit: 5, polarity: 'madurai' },
  };
  const primedChamber: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Sniper/PrimedChamberMod',
    name: 'Primed Chamber',
    category: 'mod',
    mod: { compatName: 'SNIPER', baseDrain: 4, fusionLimit: 3, polarity: 'madurai' },
  };
  const powerDrift: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/OrokinChallenge/OrokinChallengeModPower',
    name: 'Power Drift',
    category: 'mod',
    mod: { compatName: 'WARFRAME', baseDrain: 4, fusionLimit: 5, polarity: 'zenurik' },
  };
  const terminalVelocity: LoadoutCatalogItem = {
    id: '/Lotus/Upgrades/Mods/Rifle/WeaponProjectileSpeedMod',
    name: 'Terminal Velocity',
    category: 'mod',
    mod: { compatName: 'RIFLE', baseDrain: 4, fusionLimit: 3, polarity: 'madurai' },
  };

  assert.equal(isExilusMod(blindRage), false);
  assert.equal(isExilusMod(powerDrift), true);
  assert.equal(isModCompatibleWithEquipment(blindRage, warframe, 'exilus'), false);
  assert.equal(isModCompatibleWithEquipment(powerDrift, warframe, 'exilus'), true);
  assert.equal(isModCompatibleWithEquipment(serration, bratonPrime, 'exilus'), false);
  assert.equal(isModCompatibleWithEquipment(terminalVelocity, bratonPrime, 'exilus'), true);

  assert.equal(classifyPrimaryWeaponSubtype(bratonPrime), 'rifle');
  assert.equal(classifyPrimaryWeaponSubtype(hek), 'shotgun');
  assert.equal(classifyPrimaryWeaponSubtype(parisPrime), 'bow');
  assert.equal(classifyPrimaryWeaponSubtype(rubicoPrime), 'sniper');

  assert.equal(isModCompatibleWithEquipment(pointBlank, bratonPrime, 'main'), false);
  assert.equal(isModCompatibleWithEquipment(pointBlank, hek, 'main'), true);
  assert.equal(isModCompatibleWithEquipment(serration, hek, 'main'), false);
  assert.equal(isModCompatibleWithEquipment(serration, bratonPrime, 'main'), true);
  assert.equal(isModCompatibleWithEquipment(serration, parisPrime, 'main'), true);
  assert.equal(isModCompatibleWithEquipment(splitFlights, bratonPrime, 'main'), false);
  assert.equal(isModCompatibleWithEquipment(splitFlights, parisPrime, 'main'), true);
  assert.equal(isModCompatibleWithEquipment(primedChamber, bratonPrime, 'main'), false);
  assert.equal(isModCompatibleWithEquipment(primedChamber, rubicoPrime, 'main'), true);

  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'aura',
      slotPolarity: 'madurai',
      modPolarity: 'naramon',
      baseDrain: -2,
      rank: 5,
    }),
    { effectiveDrain: 5, match: 'mismatch' },
  );
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'aura',
      slotPolarity: 'naramon',
      modPolarity: 'madurai',
      baseDrain: -4,
      rank: 5,
    }),
    { effectiveDrain: 7, match: 'mismatch' },
  );
});

test('ORDIS-55: swapLoadoutSlotPolarities rejects swapping aura polarity onto main or exilus slots', () => {
  const slots = createBlankSlotsForTemplate('warframe');
  slots[0].slotPolarity = 'aura';
  slots[1].slotPolarity = 'naramon';
  slots[2].slotPolarity = 'madurai';
  const draft: LoadoutDraft = {
    title: 'Aura Forma Test',
    equipmentId: '/Lotus/Powersuits/Excalibur/Excalibur',
    hasCatalystOrReactor: true,
    slots,
  };

  assert.equal(swapLoadoutSlotPolarities(draft, 0, 2), null);
  assert.equal(swapLoadoutSlotPolarities(draft, 2, 0), null);
  assert.equal(swapLoadoutSlotPolarities(draft, 0, 1), null);

  slots[0].slotPolarity = 'vazarin';
  const validSwap = swapLoadoutSlotPolarities(draft, 0, 2);
  assert.ok(validSwap);
  assert.equal(validSwap.slots[0].slotPolarity, 'madurai');
  assert.equal(validSwap.slots[2].slotPolarity, 'vazarin');
});

test('FNDRY-13: craftingDrops pairs Intact relic with Intact chance and resolves stripped-Blueprint weapon parts', () => {
  const details = readPublic('item-details.json').items;
  const relics = readPublic('relic-catalog.json').items as Relic[];
  const sources = readPublic('mastery-sources.json');

  const acceltraBarrel = '/Lotus/Types/Recipes/Weapons/WeaponParts/AcceltraPrimeBarrel';
  const relicRows = craftingDrops(acceltraBarrel, false, details, relics, sources, {
    counts: {},
    complete: true,
  }).filter(r => r.relic);
  assert.ok(relicRows.length > 0);
  for (const row of relicRows) {
    assert.equal(row.relic?.refinement, 'Intact');
  }

  for (const bpId of [
    '/Lotus/Types/Recipes/Weapons/WeaponParts/NaginataHandleBlueprint',
    '/Lotus/Types/Recipes/Weapons/WeaponParts/OrionScytheHandleBlueprint',
    '/Lotus/Types/Recipes/Weapons/WeaponParts/SiriusScytheHandleBlueprint',
    '/Lotus/Types/Recipes/Weapons/WeaponParts/EnkausStockBlueprint',
  ]) {
    const drops = craftingDrops(bpId, false, details, relics, sources, {
      counts: {},
      complete: true,
    });
    assert.ok(drops.length > 0, `Expected drop locations for ${bpId}`);
  }
});

test('FNDRY-14: FarmRoutes bestOwnedRelic and upsertOption are order-independent and deduplicate relic aliases', () => {
  const rewardId = '/Lotus/Types/Recipes/Weapons/WeaponParts/AkstilettoPrimeBarrel';
  const relicLowChance: Relic = {
    id: '/Lotus/Types/Game/Projections/T4VoidProjectionA1Bronze',
    base: 'Axi A1',
    era: 'Axi',
    refinement: 'Intact',
    vaulted: false,
    rewards: [{ id: rewardId, name: 'Barrel', chance: 11 }],
    drops: [],
  };
  const relicHighChance: Relic = {
    id: '/Lotus/Types/Game/Projections/T2VoidProjectionV6Bronze',
    base: 'Meso V6',
    era: 'Meso',
    refinement: 'Intact',
    vaulted: false,
    rewards: [{ id: rewardId, name: 'Barrel', chance: 25.33 }],
    drops: [],
  };
  const relicAliasA: Relic = {
    id: '/Lotus/Types/Game/Projections/T1VoidProjectionG12Bronze',
    base: 'Lith G12',
    era: 'Lith',
    refinement: 'Intact',
    vaulted: false,
    rewards: [{ id: rewardId, name: 'Barrel', chance: 2 }],
    drops: [],
  };
  const relicAliasB: Relic = {
    ...relicAliasA,
    id: '/Lotus/Types/Game/Projections/T1VoidProjectionG12BronzeAlias',
  };

  const snapshot: WorkflowSnapshot = {
    complete: true,
    counts: {
      [relicLowChance.id]: 100,
      [relicHighChance.id]: 1,
      [relicAliasA.id]: 3,
      [relicAliasB.id]: 2,
    },
  };

  const idx1 = buildWorkflowSourceIndex({
    resourceCatalog: null,
    itemDetails: {},
    mods: [],
    relics: [relicLowChance, relicHighChance],
    snapshot,
  });
  const idx2 = buildWorkflowSourceIndex({
    resourceCatalog: null,
    itemDetails: {},
    mods: [],
    relics: [relicHighChance, relicLowChance],
    snapshot,
  });

  const opt1 = idx1.optionsByItemId.get(rewardId)?.[0];
  const opt2 = idx2.optionsByItemId.get(rewardId)?.[0];
  assert.ok(opt1 && opt2);
  assert.equal(opt1.relicName, opt2.relicName);
  assert.equal(opt1.relicName, 'Meso V6 Relic');
  assert.equal(opt1.chance, 25.33);

  const aliasIdx = buildWorkflowSourceIndex({
    resourceCatalog: null,
    itemDetails: {},
    mods: [],
    relics: [relicAliasA, relicAliasB],
    snapshot: { complete: true, counts: { [relicAliasA.id]: 3, [relicAliasB.id]: 2 } },
  });
  assert.equal(aliasIdx.optionsByItemId.get(rewardId)?.[0]?.relicOwnedCount, 5);
});

test('FNDRY-15: ready-to-craft goals set done=true, suggestAutoGoalIds honors limit, and direct+recipe needs add up', () => {
  const catalog: DemandCatalog = {
    ids: ['OrokinCell'],
    resourceIds: ['OrokinCell'],
    blueprintIds: ['RhinoBP'],
    goalIds: ['Rhino'],
    descriptionsZh: { OrokinCell: '获取地点：谷神星，土星' },
    dropSources: {},
    recipes: {
      Rhino: {
        output: 1,
        credits: 25000,
        parts: [
          { itemId: 'RhinoBP', quantity: 1 },
          { itemId: 'OrokinCell', quantity: 1 },
        ],
      },
    },
  };
  const items = new Map<string, WorkflowItemMeta>([
    ['Rhino', { id: 'Rhino', name: 'Rhino', zh: 'Rhino', category: 'warframe', prime: false, maxRank: 30 }],
    ['RhinoBP', { id: 'RhinoBP', name: 'Rhino Blueprint', category: 'component' }],
    ['OrokinCell', { id: 'OrokinCell', name: 'Orokin Cell', zh: '奥罗金电池', category: 'resource' }],
  ]);

  const readySnapshot: WorkflowSnapshot = {
    complete: true,
    counts: { Rhino: 0, RhinoBP: 1, OrokinCell: 2 },
    credits: 100000,
  };
  const sourceIndex = buildWorkflowSourceIndex({
    resourceCatalog: catalog,
    itemDetails: {},
    mods: [],
    relics: [],
    snapshot: readySnapshot,
  });

  const readyWf = buildFarmWorkflow({
    selectedIds: ['Rhino'],
    resourceCatalog: catalog,
    items,
    sourceIndex,
    snapshot: readySnapshot,
  });
  assert.equal(readyWf.goals[0].done, true);
  assert.equal(readyWf.goals[0].missingNeedIds.length, 0);

  const combinedWf = buildFarmWorkflow({
    selectedIds: ['Rhino', 'OrokinCell'],
    directQuantities: { OrokinCell: 5 },
    resourceCatalog: catalog,
    items,
    sourceIndex,
    snapshot: { complete: true, counts: { Rhino: 0, RhinoBP: 1, OrokinCell: 0 }, credits: 100000 },
  });
  const cellNeed = combinedWf.needs.find(n => n.itemId === 'OrokinCell');
  assert.ok(cellNeed);
  assert.equal(cellNeed.needed, 6);
  assert.equal(cellNeed.missing, 6);

  const entries = Array.from({ length: 20 }, (_, i) => ({
    id: `fav-${i}`,
    name: `Fav ${i}`,
    category: 'warframe',
    prime: false,
    filterGroup: 'normal-frame' as const,
    craftable: true,
    owned: false,
    mastered: false,
    pending: false,
    favorite: true,
    known: true,
    ownedCount: 0,
    hasStarChartDrops: true,
  }));
  assert.equal(suggestAutoGoalIds(entries, 'favorites', 4).length, 4);
});

test('FNDRY-17: Mastery summary().prime includes Prime Sentinels and Sentinel Weapons', () => {
  const catalogItems = readPublic('catalog.json').items as MasteryItem[];
  const nonSentinelPrimes = catalogItems.filter(
    i => (i.maxRank ?? 0) > 0 && i.prime && !['sentinel', 'sentinelweapon'].includes(i.category),
  );
  const s: MasterySnapshot = {
    masteryRank: 30,
    credits: 0,
    complete: true,
    counts: Object.fromEntries(nonSentinelPrimes.map(i => [i.id, 1])),
    ranks: Object.fromEntries(nonSentinelPrimes.map(i => [i.id, i.maxRank])),
    favorites: [],
    masteryAccount: { totalXp: 2500000, ranksComplete: true },
  };
  const res = summary(catalogItems, s);
  assert.equal(res.prime, 93);
});

test('FNDRY-21 & UI-13: dropLocation.ts localizes relics, endgame bounties, missions, Void Storms, and Raknoid/Narmer enemies in zh-CN', () => {
  const shipped = readPublic('world-nodes.json') as LocationData;
  const tr = dropLocationTranslator(shipped, false, missionZh);

  assert.equal(tr('Axi I3 Relic'), '后纪 I3 遗物');
  assert.equal(tr('Lith V7 Relic (Radiant)'), '古纪 V7 遗物 (光辉)');
  assert.equal(tr('Höllvania (Level  55 - 60 WF1999 Bounty), Rotation C'), '霍瓦尼亚 (等级 55-60 1999 赏金), 轮次 C');
  assert.equal(tr('Zariman Ten Zero (Level  110 - 115 Zariman Bounty), Rotation C'), '扎里曼号 (等级 110-115 扎里曼赏金), 轮次 C');
  assert.equal(tr('Duviri/Endless: Tier 1 (Hard)'), '双衍王境/无尽回廊：第 1 阶 (困难)');
  assert.equal(tr('Duviri/The Circuit (The Circuit), Rotation C'), '双衍王境/无尽回廊 (无尽回廊), 轮次 C');
  assert.equal(tr('Uranus/Brutus (Ascension)'), '天王星/布鲁图斯 (扬升)');
  assert.equal(tr("Earth/Saya's Visions (Shrine Defense)"), '地球/萨娅的异象 (神殿防御)');
  assert.equal(tr('Void Storm (Veil Proxima)'), '虚空风暴 (面纱比邻星域)');
  assert.equal(tr('Entrati Netracell Coffer'), '英择谛纺络密室宝箱');
  assert.equal(tr('Exploiter Orb'), '剥削者圆蛛');
  assert.equal(tr('Profit-Taker'), '利润收割者');
  assert.equal(tr('Derelict Vault'), '奥罗金遗迹宝库');
  assert.equal(tr('Mite Raknoid'), '微螨蛛形机');
  assert.equal(tr('Narmer Mite'), '合一众微螨蛛形机');
  assert.equal(tr('Narmer Scyto Raknoid'), '合一众赛托蛛形机');
  assert.equal(tr('Scyto Raknoid'), '赛托蛛形机');
  assert.equal(tr('Kyta Raknoid'), '凯塔蛛形机');
  assert.equal(translateStaticDropLocationZh('Sanctuary Onslaught'), '圣殿突袭');

  const sourceIdx = buildWorkflowSourceIndex({
    resourceCatalog: null,
    itemDetails: {
      '/test/khora-part': { drops: [{ location: 'Sanctuary Onslaught', chance: 11.28 }] },
      '/test/raknoid-mod': { drops: [{ location: 'Mite Raknoid', chance: 5 }] },
    },
    mods: [],
    relics: [],
    snapshot: null,
  });
  assert.equal(sourceIdx.optionsByItemId.get('/test/khora-part')?.[0]?.stationNameZh, '圣殿突袭');
  assert.equal(sourceIdx.optionsByItemId.get('/test/raknoid-mod')?.[0]?.stationNameZh, '微螨蛛形机');
});

test('FNDRY-25: decodeLoadoutShareCode respects English locale when en=true', () => {
  const excal: LoadoutCatalogItem = {
    id: '/Lotus/Powersuits/Excalibur/Excalibur',
    name: 'Excalibur',
    zh: '圣剑',
    category: 'warframe',
  };
  const code = encodeLoadoutShareCode({
    title: '',
    equipmentId: excal.id,
    hasCatalystOrReactor: true,
    slots: createBlankSlotsForTemplate('warframe'),
  });
  const enDecoded = decodeLoadoutShareCode(code, [excal], true);
  assert.ok(enDecoded);
  assert.equal(enDecoded.title, 'Excalibur Build');
  assert.equal(enDecoded.sourceLabel, 'Share code import');

  const zhDecoded = decodeLoadoutShareCode(code, [excal], false);
  assert.ok(zhDecoded);
  assert.equal(zhDecoded.title, '圣剑 配卡');
  assert.equal(zhDecoded.sourceLabel, '分享码导入');
});

test('FNDRY-12: craftableQuantity propagates unknown grandchild inventory and craftingDuration carries 60m to next hour', () => {
  const items = new Map<string, CraftingItem>([
    [
      'frame',
      {
        id: 'frame',
        name: 'Ash',
        zh: 'Ash',
        image: '',
        imageUrl: '',
        recipe: {
          output: 1,
          parts: [
            { itemId: 'bp', quantity: 1 },
            { itemId: 'chassis', quantity: 1 },
          ],
        },
      },
    ],
    [
      'chassis',
      {
        id: 'chassis',
        name: 'Chassis',
        zh: '机体',
        image: '',
        imageUrl: '',
        recipe: {
          output: 1,
          parts: [{ itemId: 'ferrite', quantity: 1000 }],
        },
      },
    ],
    ['bp', { id: 'bp', name: 'Blueprint', zh: '蓝图', image: '', imageUrl: '' }],
    ['ferrite', { id: 'ferrite', name: 'Ferrite', zh: '铁氧体', image: '', imageUrl: '' }],
  ]);

  const unknownGrandchildTree: TreeNode = {
    itemId: 'frame',
    needed: 1,
    owned: 0,
    allocated: 0,
    missing: 1,
    status: 'missing',
    children: [
      { itemId: 'bp', needed: 1, owned: 1, allocated: 1, missing: 0, status: 'owned', children: [] },
      {
        itemId: 'chassis',
        needed: 1,
        owned: 0,
        allocated: 0,
        missing: 1,
        status: 'unknown',
        children: [
          { itemId: 'ferrite', needed: 1000, owned: null, allocated: null, missing: null, status: 'unknown', children: [] },
        ],
      },
    ],
  };

  assert.equal(craftableQuantity(unknownGrandchildTree.children[1], items), null);
  assert.equal(craftableQuantity(unknownGrandchildTree, items), null);

  const coveredChassisTree: TreeNode = {
    ...unknownGrandchildTree,
    children: [
      unknownGrandchildTree.children[0],
      {
        ...unknownGrandchildTree.children[1],
        owned: 1,
        allocated: 1,
        missing: 0,
        status: 'owned',
      },
    ],
  };
  assert.equal(craftableQuantity(coveredChassisTree, items), 1);

  assert.equal(craftingDuration(7199), '2h');
  assert.equal(craftingDuration(3599), '1h');
  assert.equal(craftingDuration(86399), '1d');
  assert.equal(craftingDuration(5400), '1h 30m');
  assert.equal(craftingDuration(0), '0');
  assert.equal(craftingDuration(null), '—');
});

test('FNDRY-20: owned Riven matcher supports 2-letter bases, rejects cross-family weapons, and keeps synthetic keys consistent across click and drag', () => {
  const traySrc = readSrc('loadout/LoadoutModTray.tsx');
  const start = traySrc.indexOf('const RIVEN_VARIANT_RE');
  const end = traySrc.indexOf('const TRAY_POLARITY_FILTERS');
  assert.ok(start >= 0 && end > start, 'Expected Riven matching helpers in LoadoutModTray.tsx');
  const helperTs = traySrc
    .slice(start, end)
    .replace(/export\s+function\s+/g, 'function ')
    .replace(/Pick<Riven,[^>]+>/g, 'any');
  const helperJs = ts.transpileModule(helperTs, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const { normalizeRivenWeaponBase, resolveRivenKey, doesRivenMatchEquipment } = new Function(
    `${helperJs}\nreturn { normalizeRivenWeaponBase, resolveRivenKey, doesRivenMatchEquipment };`,
  )() as {
    normalizeRivenWeaponBase: (raw: string) => string;
    resolveRivenKey: (riven: { id: string }, fallbackIndex: number) => string;
    doesRivenMatchEquipment: (
      riven: {
        veiled: boolean;
        weaponName?: string | null;
        weaponSlug?: string | null;
        name: string;
        weaponPreviews?: { weaponId: string; weaponName: string }[];
      },
      equipment: { id?: string; name: string; zh?: string },
    ) => boolean;
  };

  assert.equal(normalizeRivenWeaponBase('Bo Prime'), 'bo');
  assert.equal(normalizeRivenWeaponBase('MK1-Bo'), 'bo');
  assert.equal(normalizeRivenWeaponBase('Vaykor Hek'), 'hek');

  assert.equal(
    doesRivenMatchEquipment({ veiled: false, weaponName: 'Bo', name: 'Visi-satiata' }, { name: 'Bo Prime' }),
    true,
  );
  assert.equal(
    doesRivenMatchEquipment({ veiled: false, weaponName: 'Bo', name: 'Visi-satiata' }, { name: 'MK1-Bo' }),
    true,
  );
  assert.equal(
    doesRivenMatchEquipment({ veiled: false, weaponName: 'Hek', name: 'Crita-satiata' }, { name: 'Vaykor Hek' }),
    true,
  );
  assert.equal(
    doesRivenMatchEquipment({ veiled: false, weaponName: 'Aklex', name: 'Visi-crita' }, { name: 'Lex Prime' }),
    false,
  );
  assert.equal(
    doesRivenMatchEquipment({ veiled: false, weaponName: 'Boltor', name: 'Acri-croni' }, { name: 'Bolto' }),
    false,
  );
  assert.equal(
    doesRivenMatchEquipment({ veiled: false, weaponName: 'Dual Skana', name: 'Locti-visiada' }, { name: 'Skana' }),
    false,
  );
  assert.equal(
    doesRivenMatchEquipment({ veiled: false, weaponName: 'Twin Grakatas', name: 'Sati-crita' }, { name: 'Grakata' }),
    false,
  );
  assert.equal(
    doesRivenMatchEquipment({ veiled: true, weaponName: 'Bo', name: 'Rifle Riven Mod' }, { name: 'Bo Prime' }),
    false,
  );
  assert.equal(resolveRivenKey({ id: '' }, 3), 'riven-3');
  assert.equal(resolveRivenKey({ id: 'rv-1' }, 3), 'rv-1');

  const builderSrc = readSrc('ModLoadoutBuilder.tsx');
  assert.match(builderSrc, /activeId\.startsWith\('riven:'\)/);
});

test('FNDRY-22: single-parent bare parts qualify in craftingNames, multi-word Prime duplicates collapse, and FoundryPartTooltip qualifies trade englishName', () => {
  const catalog = readPublic('catalog.json').items as {
    id: string;
    name: string;
    zh?: string;
    category: string;
    recipe?: { parts: { itemId: string }[] };
    displayParts?: { itemId: string }[];
  }[];
  const byId = new Map(catalog.map(i => [i.id, i]));
  const cnEn = craftingNames(byId, true);
  const cnZh = craftingNames(byId, false);

  assert.equal(cnEn('/Lotus/Types/Recipes/Weapons/WeaponParts/GrnGhoulSawEngine'), 'Ghoulsaw Engine');
  assert.equal(cnZh('/Lotus/Types/Recipes/Weapons/WeaponParts/GrnGhoulSawEngine'), '尸鬼电锯 引擎');
  assert.equal(cnEn('/Lotus/Types/Recipes/Weapons/WeaponParts/InfBoomerangDisc'), 'Pathocyst Subcortex');
  assert.equal(cnZh('/Lotus/Types/Recipes/Weapons/WeaponParts/InfBoomerangDisc'), '病囊飞刃 下皮层');
  assert.equal(cnEn('/Lotus/Types/Recipes/Weapons/WeaponParts/CrpGhostCatcherGlaivePartCore'), 'Xoris Core');
  assert.equal(cnZh('/Lotus/Types/Recipes/Weapons/WeaponParts/CrpGhostCatcherGlaivePartCore'), '驱魔之刃 核心');
  assert.equal(cnEn('/Lotus/Types/Recipes/LandingCraftRecipes/Mantys/MantysStarChartComponent'), 'Mantis Avionics');
  assert.equal(cnZh('/Lotus/Types/Recipes/LandingCraftRecipes/Mantys/MantysStarChartComponent'), 'Mantis 飞航系统');
  assert.equal(cnEn('/Lotus/Types/Recipes/Weapons/WeaponParts/ThrowingHammerMotor'), 'Wolf Sledge Motor');
  assert.equal(
    cnEn('/Lotus/Types/Recipes/ArchwingRecipes/PrimeArchwing/PrimeArchwingChassisComponent'),
    'Odonata Prime Harness',
  );
  assert.equal(
    cnEn('/Lotus/Types/Recipes/ArchwingRecipes/PrimeArchwing/PrimeArchwingWingsComponent'),
    'Odonata Prime Wings',
  );

  assert.equal(cleanItemLabel('席瓦 & 神盾 Prime 席瓦 & 神盾 Prime 握柄'), '席瓦 & 神盾 Prime 握柄');
  assert.equal(cleanItemLabel('Dual Kamas Prime Dual Kamas Prime Blade'), 'Dual Kamas Prime Blade');
  assert.equal(isBarePartName('Harness'), true);
  assert.equal(isBarePartName('Engine'), true);
  assert.equal(isBarePartName('Orokin Cell'), false);

  const tooltipSrc = readSrc('FoundryPartTooltip.tsx');
  assert.match(tooltipSrc, /qualifyPartWithParent\(/);
  assert.doesNotMatch(tooltipSrc, /englishName:\s*target\.partItem\?\.name\?\?target\.partName/);
});

test('FNDRY-23: ResourceSources and ResourceMining portal modals to document.body and avoid stale preference patches', () => {
  const sourcesSrc = readSrc('ResourceSources.tsx');
  const miningSrc = readSrc('ResourceMining.tsx');
  assert.doesNotMatch(sourcesSrc, /querySelector\(['"]\.resourceWorkspace['"]\)/);
  assert.match(sourcesSrc, /,\s*document\.body\)/);
  assert.doesNotMatch(miningSrc, /querySelector\(['"]\.resourceWorkspace['"]\)/);
  assert.match(miningSrc, /prefsRef\.current/);
});

test('FNDRY-24: shardEffectDescription resolves zh-CN descriptions even when raw text is null', () => {
  assert.equal(
    shardEffectDescription(
      '/Lotus/Upgrades/Invigorations/ArchonCrystalUpgrades/ArchonCrystalUpgradeWarframeHealthMax',
      null,
      false,
    ),
    '+150 生命值',
  );
  assert.equal(shardEffectDescription('', undefined, false), null);
});

test('FNDRY-25 tail: masteryRows localizes intrinsics and Mining/Loadout UI contracts close residual leaks', () => {
  const zhRows = masteryRows(
    [],
    'normal',
    { duviri: { current: 5, max: 40 }, railjack: { current: 10, max: 50 } },
    false,
  );
  const enRows = masteryRows(
    [],
    'normal',
    { duviri: { current: 5, max: 40 }, railjack: { current: 10, max: 50 } },
    true,
  );
  assert.deepEqual(
    zhRows.map(r => (r.kind === 'intrinsic' ? r.name : '')),
    ['双衍王境', '九重天'],
  );
  assert.deepEqual(
    enRows.map(r => (r.kind === 'intrinsic' ? r.name : '')),
    ['Duviri', 'Railjack'],
  );

  const miningSrc = readSrc('ResourceMining.tsx');
  assert.match(miningSrc, /masteryRankLabel\(snapshot\.masteryRank,\s*en\)/);
  assert.doesNotMatch(miningSrc, />MR \{snapshot\.masteryRank\}</);

  const equipModalSrc = readSrc('loadout/LoadoutEquipmentModal.tsx');
  assert.doesNotMatch(equipModalSrc, /\.slice\(0,\s*80\)/);
  assert.match(equipModalSrc, /setVisibleLimit/);

  const statsSidebarSrc = readSrc('loadout/LoadoutStatsSidebar.tsx');
  assert.match(statsSidebarSrc, /shardEffectDescription\(/);
  assert.doesNotMatch(statsSidebarSrc, /desc\.effectId\.split\('\/'\)\.at\(-1\)/);

  const modCanvasSrc = readSrc('loadout/LoadoutModCanvas.tsx');
  assert.match(modCanvasSrc, /useEscapeHandler\(/);
  assert.doesNotMatch(modCanvasSrc, /addEventListener\('keydown'/);

  const builderSrc = readSrc('ModLoadoutBuilder.tsx');
  assert.match(builderSrc, /decodeLoadoutShareCode\(text,\s*staticData\?\.catalog\s*\?\?\s*\[\],\s*en\)/);
});
