import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ASSISTANT_TOOL_DEFINITIONS,
  detectAssistantLanguage,
  executeAssistantTool,
  getDailySnapshot,
  planFarming,
  resolveWikiAction,
  searchItems,
  type AssistantCatalogItem,
  type AssistantContext,
} from '../src/assistantModel.ts';
import type { FarmCatalogItem } from '../src/farmRoutesModel.ts';
import type { SyndicateMeta } from '../src/standingModel.ts';
import { isSupportedWikiUrl } from '../src/wiki.ts';
import { emptyWorld, type WorldStatus } from '../src/worldModel.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const TEST_CATALOG: AssistantCatalogItem[] = [
  {
    id: '/Lotus/Powersuits/Runner/GaussPrime',
    name: 'Gauss Prime',
    zh: 'Gauss Prime',
    category: 'warframe',
    prime: true,
    maxRank: 30,
    recipe: {
      output: 1,
      credits: 25000,
      parts: [
        { itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisComponent', quantity: 1 },
        { itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsComponent', quantity: 1 },
        { itemId: '/Lotus/Types/Items/MiscItems/OrokinCell', quantity: 5 },
      ],
    },
  },
  {
    id: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisComponent',
    name: 'Gauss Prime Chassis',
    zh: 'Gauss Prime 机体',
    category: 'component',
    recipe: {
      output: 1,
      credits: 15000,
      parts: [
        { itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint', quantity: 1 },
        { itemId: '/Lotus/Types/Items/MiscItems/AlloyPlate', quantity: 1000 },
        { itemId: '/Lotus/Types/Items/MiscItems/OrokinCell', quantity: 2 },
      ],
    },
  },
  {
    id: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint',
    name: 'Gauss Prime Chassis Blueprint',
    zh: 'Gauss Prime 机体蓝图',
    category: 'component',
  },
  {
    id: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsComponent',
    name: 'Gauss Prime Systems',
    zh: 'Gauss Prime 系统',
    category: 'component',
    recipe: {
      output: 1,
      credits: 15000,
      parts: [
        { itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint', quantity: 1 },
        { itemId: '/Lotus/Types/Items/MiscItems/NeuralSensors', quantity: 3 },
      ],
    },
  },
  {
    id: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint',
    name: 'Gauss Prime Systems Blueprint',
    zh: 'Gauss Prime 系统蓝图',
    category: 'component',
  },
  {
    id: '/Lotus/Powersuits/Runner/Runner',
    name: 'Gauss',
    zh: 'Gauss',
    category: 'warframe',
    prime: false,
    maxRank: 30,
  },
  {
    id: '/Lotus/Powersuits/EntratiMech/ThanoTech',
    name: 'Bonewidow',
    zh: '骨骸寡妇',
    category: 'warframe',
    prime: false,
    maxRank: 40,
  },
  {
    id: '/Lotus/Weapons/Tenno/Rifle/Braton',
    name: 'Braton',
    zh: '布莱顿',
    category: 'primary',
    prime: false,
    maxRank: 30,
  },
  {
    id: '/Lotus/Weapons/Tenno/Melee/DualSkana',
    name: 'Torid',
    zh: '托里德',
    category: 'primary',
    prime: false,
    maxRank: 30,
  },
  {
    id: '/Lotus/Powersuits/Ninja/Ninja',
    name: 'Ash',
    zh: 'Ash',
    category: 'warframe',
    prime: false,
    maxRank: 30,
  },
  {
    id: '/Lotus/Powersuits/Frost/Frost',
    name: 'Frost',
    zh: 'Frost',
    category: 'warframe',
    prime: false,
    maxRank: 30,
  },
  {
    id: '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod',
    name: 'Serration',
    zh: '膛线',
    category: 'mod',
  },
  {
    id: '/Lotus/Types/Items/MiscItems/OrokinCell',
    name: 'Orokin Cell',
    zh: '奥罗金电池',
    category: 'resource',
  },
  {
    id: '/Lotus/Types/Items/MiscItems/AlloyPlate',
    name: 'Alloy Plate',
    zh: '合金板',
    category: 'resource',
  },
  {
    id: '/Lotus/Types/Items/MiscItems/NeuralSensors',
    name: 'Neural Sensors',
    zh: '神经传感器',
    category: 'resource',
  },
  {
    id: '/Lotus/Types/Items/MiscItems/RareUnfarmable',
    name: 'Vaulted Relic Shard',
    zh: '入库碎片',
    category: 'resource',
  },
];

const TEST_OFFICIAL_WIKIS: Record<string, string> = {
  '/Lotus/Powersuits/Runner/GaussPrime': 'https://wiki.warframe.com/w/Gauss/Prime',
  '/Lotus/Powersuits/EntratiMech/ThanoTech': 'https://wiki.warframe.com/w/Bonewidow',
  '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod': 'https://wiki.warframe.com/w/Serration',
};

const TEST_FARM_CATALOG: FarmCatalogItem[] = [
  {
    id: '/Lotus/Types/Items/MiscItems/OrokinCell',
    name: 'Orokin Cell',
    zh: '奥罗金电池',
    kind: 'resource',
    category: 'resource',
    drops: [
      { location: 'Ceres/Gabii (Survival)', chance: 18.5, rotation: 'A' },
      { location: 'Saturn/Helene (Defense)', chance: 12.0, rotation: 'A' },
    ],
  },
  {
    id: '/Lotus/Types/Items/MiscItems/AlloyPlate',
    name: 'Alloy Plate',
    zh: '合金板',
    kind: 'resource',
    category: 'resource',
    drops: [
      { location: 'Ceres/Gabii (Survival)', chance: 45.0, rotation: 'A' },
      { location: 'Venus/Venera', chance: 30.0, rotation: null },
    ],
  },
  {
    id: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint',
    name: 'Gauss Prime Chassis Blueprint',
    zh: 'Gauss Prime 机体蓝图',
    kind: 'item',
    category: 'component',
    drops: [
      {
        location: 'Apollo (Lua), Rotation C',
        chance: 14.29,
        reward: 'Axi G12 Relic',
        relicName: 'Axi G12 Relic',
      },
    ],
  },
  {
    id: '/Lotus/Types/Items/MiscItems/NeuralSensors',
    name: 'Neural Sensors',
    zh: '神经传感器',
    kind: 'resource',
    category: 'resource',
    drops: [],
  },
  {
    id: '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod',
    name: 'Serration',
    zh: '膛线',
    kind: 'mod',
    category: 'mod',
    drops: [
      { location: 'Ceres/Gabii (Survival)', chance: 9.09, rotation: 'A' },
    ],
  },
];

function makeBaseContext(overrides: Partial<AssistantContext> = {}): AssistantContext {
  return {
    catalog: TEST_CATALOG,
    officialWikis: TEST_OFFICIAL_WIKIS,
    farmCatalog: TEST_FARM_CATALOG,
    inventory: {
      complete: true,
      counts: {
        '/Lotus/Powersuits/Runner/Runner': 1,
        '/Lotus/Types/Items/MiscItems/OrokinCell': 2,
        '/Lotus/Types/Items/MiscItems/AlloyPlate': 400,
      },
      pending: {
        '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsComponent': 1,
      },
      favorites: ['/Lotus/Powersuits/Runner/GaussPrime'],
    },
    defaultLang: 'zh',
    ...overrides,
  };
}

test('ASSISTANT_TOOL_DEFINITIONS exposes 4 valid MCP/OpenAI-compatible schemas', () => {
  assert.equal(ASSISTANT_TOOL_DEFINITIONS.length, 4);
  const names = ASSISTANT_TOOL_DEFINITIONS.map(def => def.name);
  assert.deepEqual(names, [
    'search_items',
    'plan_farming',
    'get_daily_snapshot',
    'resolve_and_open_wiki',
  ]);
  for (const def of ASSISTANT_TOOL_DEFINITIONS) {
    assert.ok(def.description.length > 20, `Missing description on ${def.name}`);
    assert.equal(def.inputSchema.type, 'object');
    assert.equal(def.inputSchema.additionalProperties, false);
    assert.ok(typeof def.inputSchema.properties === 'object' && def.inputSchema.properties !== null);
  }
  const searchDef = ASSISTANT_TOOL_DEFINITIONS.find(d => d.name === 'search_items');
  assert.deepEqual(searchDef?.inputSchema.required, ['queries']);
});

test('detectAssistantLanguage classifies Chinese, English, mixed, and fallback inputs', () => {
  assert.equal(detectAssistantLanguage('骨骸寡妇'), 'zh');
  assert.equal(detectAssistantLanguage('高斯 Prime'), 'zh');
  assert.equal(detectAssistantLanguage('Gauss Prime'), 'en');
  assert.equal(detectAssistantLanguage('12345', 'zh'), 'zh');
  assert.equal(detectAssistantLanguage('   ', 'en'), 'en');
  assert.equal(detectAssistantLanguage(undefined, 'zh'), 'zh');
});

test('search_items ranks exact EN/ZH, pinyin, multi-query dedupe, category filter, and component priority', () => {
  const ctx = makeBaseContext();

  // Multi-query candidate list deduplicates and ranks exact non-component match first
  const multi = searchItems(ctx, { queries: ['Gauss Prime', '高斯 Prime', 'gauss prime'] });
  assert.deepEqual(multi.queryList, ['Gauss Prime', '高斯 Prime']);
  assert.equal(multi.items[0].id, '/Lotus/Powersuits/Runner/GaussPrime');
  assert.equal(multi.items[0].favorite, true);
  assert.equal(multi.items[0].owned, 0);
  assert.equal(isSupportedWikiUrl(multi.items[0].wikiUrl), true);
  // Deduplicated IDs
  const ids = multi.items.map(i => i.id);
  assert.equal(new Set(ids).size, ids.length);

  // Exact ZH name and pinyin search via searchText.ts
  const byZh = searchItems(ctx, { queries: ['骨骸寡妇'] });
  assert.equal(byZh.items[0].id, '/Lotus/Powersuits/EntratiMech/ThanoTech');
  const byPinyin = searchItems(ctx, { queries: ['guhaiguafu'] });
  assert.equal(byPinyin.items[0].id, '/Lotus/Powersuits/EntratiMech/ThanoTech');
  const byInitials = searchItems(ctx, { queries: ['ghgf'] });
  assert.equal(byInitials.items[0].id, '/Lotus/Powersuits/EntratiMech/ThanoTech');

  // Component de-prioritization when searching "Gauss" (warframes rank ahead of component parts)
  const genericGauss = searchItems(ctx, { queries: ['Gauss'] });
  assert.equal(genericGauss.items[0].id, '/Lotus/Powersuits/Runner/Runner');
  assert.equal(genericGauss.items[1].id, '/Lotus/Powersuits/Runner/GaussPrime');
  assert.equal(genericGauss.items[2].category, 'component');

  // Explicit component query ranks the component first
  const explicitPart = searchItems(ctx, { queries: ['Gauss Prime Systems'] });
  assert.equal(
    explicitPart.items[0].id,
    '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsComponent',
  );

  // Category filter restricts strictly to requested categories
  const onlyMods = searchItems(ctx, { queries: ['膛线', 'Gauss'], categories: ['mod'] });
  assert.equal(onlyMods.totalMatched, 1);
  assert.equal(onlyMods.items[0].id, '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod');

  // Limit capping enforces max 20 and custom limits
  const capped = searchItems(ctx, { queries: ['a', 'e', 'o'], limit: 2 });
  assert.equal(capped.items.length, 2);
});

test('search_items smoke test against real desktop/public/catalog.json', () => {
  const catalogPath = path.resolve(__dirname, '../public/catalog.json');
  const raw = JSON.parse(fs.readFileSync(catalogPath, 'utf-8')) as {
    items: AssistantCatalogItem[];
  };
  assert.ok(raw.items.length > 500, 'Expected real catalog.json to contain items');

  const ctx: AssistantContext = { catalog: raw.items, defaultLang: 'zh' };

  const gauss = searchItems(ctx, { queries: ['Gauss Prime', '高斯 Prime'], limit: 5 });
  assert.equal(gauss.items[0].name, 'Gauss Prime');
  assert.equal(gauss.items[0].category, 'warframe');
  assert.equal(isSupportedWikiUrl(gauss.items[0].wikiUrl), true);

  const bonewidow = searchItems(ctx, { queries: ['guhaiguafu'], limit: 5 });
  assert.equal(bonewidow.items[0].name, 'Bonewidow');
  assert.equal(bonewidow.items[0].zh, '骨骸寡妇');

  const capped = searchItems(ctx, { queries: ['Prime'], limit: 99 });
  assert.equal(capped.items.length, 20);
});

test('plan_farming expands multi-level recipes with owned/pending stock and computes overlapping routes', () => {
  const ctx = makeBaseContext();

  // Gauss Prime needs:
  // - Chassis (0 owned) -> expands to Chassis Blueprint (1), Alloy Plate (1000, owned 400 => missing 600), Orokin Cell (2)
  // - Systems (1 pending!) -> satisfied by pending, so Neural Sensors (3) should NOT be missing!
  // - Direct Orokin Cell (5) => total Orokin Cell needed = 7, owned = 2 => missing = 5
  const plan = planFarming(ctx, {
    goals: [
      { itemId: '/Lotus/Powersuits/Runner/GaussPrime', quantity: 1 },
      { itemId: '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod', quantity: 1 },
    ],
    lang: 'zh',
  });

  assert.equal(plan.inventoryKnown, true);
  assert.equal(plan.goals.length, 2);

  const gpGoal = plan.goals.find(g => g.itemId === '/Lotus/Powersuits/Runner/GaussPrime');
  assert.ok(gpGoal);
  assert.equal(gpGoal.owned, 0);
  assert.equal(gpGoal.toCraft, 1);
  assert.equal(gpGoal.unknown, false);

  const modGoal = plan.goals.find(
    g => g.itemId === '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod',
  );
  assert.ok(modGoal);
  assert.equal(modGoal.unknown, false);
  assert.equal(modGoal.toCraft, 1);

  const missingById = new Map(plan.missingMaterials.map(m => [m.itemId, m]));
  assert.equal(missingById.get('/Lotus/Types/Items/MiscItems/OrokinCell')?.missing, 5);
  assert.equal(missingById.get('/Lotus/Types/Items/MiscItems/OrokinCell')?.owned, 2);
  assert.equal(missingById.get('/Lotus/Types/Items/MiscItems/AlloyPlate')?.missing, 600);
  assert.equal(
    missingById.get('/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint')?.missing,
    1,
  );
  // Systems is pending, so Neural Sensors is NOT missing
  assert.equal(missingById.has('/Lotus/Types/Items/MiscItems/NeuralSensors'), false);
  // Synthetic 'credits' is excluded from farmable materials
  assert.equal(missingById.has('credits'), false);

  // Ceres/Gabii overlaps Orokin Cell + Alloy Plate + Serration (3 targets!) so it must be route #1 and suggested
  assert.ok(plan.recommendedRoutes.length >= 2);
  assert.equal(plan.recommendedRoutes[0].location, 'Ceres/Gabii (Survival)');
  assert.equal(plan.recommendedRoutes[0].targetCount, 3);
  assert.equal(plan.recommendedRoutes[0].suggested, true);
  assert.ok((plan.recommendedRoutes[0].combinedChance ?? 0) > 50);

  // Apollo (Lua) covers Gauss Prime Chassis Blueprint via relic
  const apollo = plan.recommendedRoutes.find(r => r.location === 'Apollo (Lua)');
  assert.ok(apollo);
  assert.equal(apollo.rotation, 'C');
  assert.equal(apollo.suggested, true);
  assert.equal(plan.uncoveredTargets.length, 0);
});

test('plan_farming handles useFavoritesIfEmpty, uncovered targets, unknown inventory, and output caps', () => {
  const ctx = makeBaseContext({
    inventory: {
      complete: true,
      counts: {},
      pending: {},
      favorites: ['/Lotus/Powersuits/Runner/GaussPrime'],
    },
  });

  // Fallback to favorites when no goals provided
  const fromFav = planFarming(ctx, {});
  assert.equal(fromFav.goals.length, 1);
  assert.equal(fromFav.goals[0].itemId, '/Lotus/Powersuits/Runner/GaussPrime');
  // Neural Sensors has empty drops in TEST_FARM_CATALOG => appears in uncoveredTargets
  assert.ok(
    fromFav.uncoveredTargets.some(
      t => t.itemId === '/Lotus/Types/Items/MiscItems/NeuralSensors' && t.missing === 3,
    ),
  );

  // Explicit useFavoritesIfEmpty: false returns empty plan
  const emptyPlan = planFarming(ctx, { useFavoritesIfEmpty: false });
  assert.equal(emptyPlan.goals.length, 0);
  assert.equal(emptyPlan.missingMaterials.length, 0);

  // Unknown inventory still expands recipes while reporting inventoryKnown: false
  const noInvPlan = planFarming(
    makeBaseContext({ inventory: null }),
    { itemIds: ['/Lotus/Powersuits/Runner/GaussPrime'], maxMaterials: 2, maxRoutes: 1 },
  );
  assert.equal(noInvPlan.inventoryKnown, false);
  assert.equal(noInvPlan.missingMaterials.length, 2);
  assert.equal(noInvPlan.recommendedRoutes.length, 1);

  // Target completely absent from farmCatalog lands in uncoveredTargets
  const missingDropPlan = planFarming(ctx, {
    itemIds: ['/Lotus/Types/Items/MiscItems/RareUnfarmable'],
  });
  assert.equal(missingDropPlan.uncoveredTargets.length, 1);
  assert.equal(
    missingDropPlan.uncoveredTargets[0].itemId,
    '/Lotus/Types/Items/MiscItems/RareUnfarmable',
  );
});

test('get_daily_snapshot aggregates world state, Duviri, arbitrations, fissures, rewards, bounties, Baro, Circuit, standing, and priorities', () => {
  const now = Date.parse('2026-06-15T14:30:00.000Z');
  const iso = (offsetMin: number) => new Date(now + offsetMin * 60_000).toISOString();
  const mongo = (offsetMin: number) => ({
    $date: { $numberLong: String(now + offsetMin * 60_000) },
  });

  const world: WorldStatus = {
    ...emptyWorld(),
    updatedAt: iso(-2),
    stale: false,
    cycles: [
      { id: 'cetus', name: 'Cetus', state: 'night', nextState: 'day', expiry: iso(25) },
      { id: 'cambion', name: 'Cambion Drift', state: 'fass', nextState: 'vome', expiry: iso(40) },
    ],
    arbitrations: [
      {
        id: 'arby-cur',
        kind: 'arbitration',
        nodeId: 'SolNode1',
        node: 'Seimeni',
        planet: 'Ceres',
        missionType: 'Defense',
        faction: 'Infested',
        steelPath: false,
        activation: iso(-20),
        expiry: iso(40),
        rewards: [],
        rating: 'S',
        predicted: false,
      },
      {
        id: 'arby-next',
        kind: 'arbitration',
        nodeId: 'SolNode2',
        node: 'Hydron',
        planet: 'Sedna',
        missionType: 'Defense',
        faction: 'Grineer',
        steelPath: false,
        activation: iso(40),
        expiry: iso(100),
        rewards: [],
        rating: 'C',
        predicted: true,
      },
      {
        id: 'arby-hv',
        kind: 'arbitration',
        nodeId: 'SolNode3',
        node: 'Casta',
        planet: 'Ceres',
        missionType: 'Defense',
        faction: 'Grineer',
        steelPath: false,
        activation: iso(100),
        expiry: iso(160),
        rewards: [],
        rating: 'A',
        predicted: true,
      },
      {
        id: 'arby-late',
        kind: 'arbitration',
        nodeId: 'SolNode4',
        node: 'Odin',
        planet: 'Mercury',
        missionType: 'Interception',
        faction: 'Grineer',
        steelPath: false,
        activation: iso(160),
        expiry: iso(220),
        rewards: [],
        rating: 'D',
        predicted: true,
      },
    ],
    fissures: [
      {
        id: 'fis-expired',
        kind: 'fissure',
        nodeId: 'N0',
        node: 'OldNode',
        planet: 'Earth',
        missionType: 'Capture',
        faction: 'Grineer',
        tier: 'Lith',
        steelPath: true,
        activation: iso(-90),
        expiry: iso(-10),
        rewards: [],
        predicted: false,
      },
      {
        id: 'fis-slow',
        kind: 'fissure',
        nodeId: 'N1',
        node: 'E Prime',
        planet: 'Earth',
        missionType: 'Mobile Defense',
        faction: 'Grineer',
        tier: 'Lith',
        steelPath: false,
        activation: iso(-10),
        expiry: iso(30),
        rewards: [],
        predicted: false,
      },
      {
        id: 'fis-sp-omnia',
        kind: 'fissure',
        nodeId: 'N2',
        node: 'Tuvul Commons',
        planet: 'Zariman',
        missionType: 'Void Cascade',
        faction: 'Corrupted',
        tier: 'Omnia',
        steelPath: true,
        activation: iso(-5),
        expiry: iso(55),
        rewards: [],
        predicted: false,
      },
      {
        id: 'fis-sp-cap',
        kind: 'fissure',
        nodeId: 'N3',
        node: 'Hepit',
        planet: 'Void',
        missionType: 'Capture',
        faction: 'Corrupted',
        tier: 'Lith',
        steelPath: true,
        activation: iso(-5),
        expiry: iso(45),
        rewards: [],
        predicted: false,
      },
    ],
    rewardMissions: [
      {
        id: 'inv-catalyst',
        kind: 'invasion',
        nodeId: 'N4',
        node: 'Adaro',
        planet: 'Sedna',
        missionType: 'Extermination',
        activation: iso(-60),
        expiry: null,
        side: 'attacker',
        faction: 'Grineer',
        progressPercent: 42,
        requiredCompletions: 3,
        eventTarget: null,
        rewards: [
          {
            id: '/Lotus/Types/Recipes/Components/OrokinCatalystBlueprint',
            name: 'Orokin Catalyst Blueprint',
            quantity: 1,
            category: 'catalyst',
          },
        ],
      },
      {
        id: 'inv-expired',
        kind: 'alert',
        nodeId: 'N5',
        node: 'Expired',
        planet: 'Mars',
        missionType: 'Capture',
        activation: iso(-120),
        expiry: iso(-1),
        side: null,
        faction: 'Grineer',
        progressPercent: null,
        requiredCompletions: null,
        eventTarget: null,
        rewards: [
          {
            id: '/Lotus/Types/Recipes/Components/OrokinReactorBlueprint',
            name: 'Orokin Reactor Blueprint',
            quantity: 1,
            category: 'reactor',
          },
        ],
      },
      {
        id: 'inv-other',
        kind: 'invasion',
        nodeId: 'N6',
        node: 'LowValue',
        planet: 'Venus',
        missionType: 'Capture',
        activation: iso(-30),
        expiry: null,
        side: 'defender',
        faction: 'Corpus',
        progressPercent: 10,
        requiredCompletions: 3,
        eventTarget: null,
        rewards: [{ id: '@credits', name: 'Credits', quantity: 25000, category: 'other' }],
      },
    ],
    bounties: [
      {
        tag: 'ZarimanSyndicate',
        nameZh: '坚守者',
        nameEn: 'The Holdfasts',
        hubZh: '扎里曼十零号',
        hubEn: 'Zariman',
        rotatesRewards: false,
        rotation: null,
        vaultRotation: null,
        activation: iso(-30),
        expiry: iso(90),
        jobs: [
          {
            id: 'zar-t5',
            syndicate: 'ZarimanSyndicate',
            jobType: 'VoidCascade',
            titleZh: '虚空覆涌',
            titleEn: 'Void Cascade',
            tierKey: 'tier5',
            tierIndex: 5,
            tierLabelZh: '5级',
            tierLabelEn: 'T5',
            minLevel: 110,
            maxLevel: 115,
            masteryReq: 0,
            standingStages: [5000],
            standingTotal: 5000,
            rewardDeck: 'deck',
            rotation: null,
            isSteelPath: false,
            isNarmer: false,
            isVault: false,
            isEndless: true,
            nodeId: null,
            nodeZh: null,
            nodeEn: null,
            missionType: 'Void Cascade',
            challengeId: null,
            challengeZh: null,
            challengeEn: null,
            allyZh: null,
            allyEn: null,
            activation: iso(-30),
            expiry: iso(90),
            rewards: [],
          },
        ],
      },
      {
        tag: 'CetusSyndicate',
        nameZh: 'Ostron',
        nameEn: 'Ostron',
        hubZh: '夜灵平野',
        hubEn: 'Plains of Eidolon',
        rotatesRewards: true,
        rotation: 'B',
        vaultRotation: null,
        activation: iso(-20),
        expiry: iso(100),
        jobs: [
          {
            id: 'cet-sp',
            syndicate: 'CetusSyndicate',
            jobType: 'Bounty',
            titleZh: '钢铁赏金',
            titleEn: 'Steel Path Bounty',
            tierKey: 'steelPath',
            tierIndex: 6,
            tierLabelZh: '钢铁之路',
            tierLabelEn: 'Steel Path',
            minLevel: 100,
            maxLevel: 100,
            masteryReq: 0,
            standingStages: [1200, 1200, 1200, 1200, 1590],
            standingTotal: 6390,
            rewardDeck: 'deck',
            rotation: 'B',
            isSteelPath: true,
            isNarmer: false,
            isVault: false,
            isEndless: false,
            nodeId: null,
            nodeZh: null,
            nodeEn: null,
            missionType: null,
            challengeId: null,
            challengeZh: null,
            challengeEn: null,
            allyZh: null,
            allyEn: null,
            activation: iso(-20),
            expiry: iso(100),
            rewards: [],
          },
        ],
      },
    ],
    voidTraders: [
      {
        Activation: mongo(-120),
        Expiry: mongo(1440),
        Node: 'Strata Relay (Earth)',
        Manifest: [
          { ItemType: '/Lotus/StoreItems/PrimedFlow', PrimePrice: 350, RegularPrice: 110000 },
        ],
      },
    ],
    circuit: [
      {
        Activation: mongo(-1440),
        Expiry: mongo(4320),
        CategoryChoices: [
          { Category: 'EXC_NORMAL', Choices: ['Ash', 'Frost'] },
          { Category: 'EXC_HARD', Choices: ['Braton', 'Torid'] },
        ],
      },
    ],
  };

  const syndicates: SyndicateMeta[] = [
    {
      tag: 'SteelMeridianSyndicate',
      zh: '钢铁防线',
      name: 'Steel Meridian',
      image: '',
      dailyKey: 'DailyAffiliation',
      group: 'pledge',
      weekly: false,
      titles: [],
    },
    {
      tag: 'RedVeilSyndicate',
      zh: '血色面纱',
      name: 'Red Veil',
      image: '',
      dailyKey: 'DailyAffiliation',
      group: 'pledge',
      weekly: false,
      titles: [],
    },
    {
      tag: 'ZarimanSyndicate',
      zh: '坚守者',
      name: 'The Holdfasts',
      image: '',
      dailyKey: 'DailyAffiliationZariman',
      group: 'openWorld',
      weekly: false,
      titles: [],
    },
  ];

  const ctx = makeBaseContext({
    world,
    syndicates,
    standing: {
      capturedAt: iso(-15),
      affiliations: [{ tag: 'ZarimanSyndicate', rank: 5, standing: 132000 }],
      dailyRemaining: {
        DailyAffiliation: 18500,
        DailyAffiliationZariman: 25000,
        DailyAffiliationCetus: 0,
      },
    },
    inventory: {
      complete: true,
      counts: { '/Lotus/Weapons/Tenno/Rifle/Braton': 1 },
      pending: { '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsComponent': 1 },
      favorites: ['/Lotus/Powersuits/Runner/GaussPrime'],
      ranks: { '/Lotus/Powersuits/Ninja/Ninja': 30 },
      helminth: ['/Lotus/Powersuits/Ninja/Ninja'],
      incarnonInstalled: ['/Lotus/Weapons/Tenno/Melee/DualSkana'],
    },
  });

  const snap = getDailySnapshot(ctx, {
    lang: 'zh',
    now,
    maxFissures: 2,
    maxArbitrations: 2,
    maxBounties: 6,
  });

  assert.equal(snap.generatedAt, '2026-06-15T14:30:00.000Z');
  assert.equal(snap.nextDailyReset, '2026-06-16T00:00:00.000Z');
  assert.equal(snap.worldStale, false);

  // Cycles include Cetus (zh: 夜), Cambion, and auto-computed Duviri
  assert.equal(snap.cycles.length, 3);
  const cetus = snap.cycles.find(c => c.id === 'cetus');
  assert.equal(cetus?.state, '夜');
  const duviri = snap.cycles.find(c => c.id === 'duviri');
  assert.ok(duviri);
  assert.equal(duviri.name, '双衍王境');

  // Arbitration summary
  assert.equal(snap.arbitration.current?.id, 'arby-cur');
  assert.equal(snap.arbitration.current?.highValue, true);
  assert.equal(snap.arbitration.next?.id, 'arby-next');
  assert.equal(snap.arbitration.nextHighValue?.id, 'arby-hv');
  assert.equal(snap.arbitration.upcoming.length, 2);

  // Fissures: expired dropped, Steel Path Omnia Void Cascade ranked #1, capped at 2
  assert.equal(snap.fissures.length, 2);
  assert.equal(snap.fissures[0].id, 'fis-sp-omnia');
  assert.equal(snap.fissures[0].tierLabel, '全能');
  assert.equal(snap.fissures[1].id, 'fis-sp-cap');

  // Reward missions: only active high-value catalyst mission included
  assert.equal(snap.rewardMissions.length, 1);
  assert.equal(snap.rewardMissions[0].id, 'inv-catalyst');
  assert.equal(snap.rewardMissions[0].rewards[0].name, '奥罗金催化剂蓝图');

  // Bounties ordered by BOUNTY_SYNDICATE_ORDER (Cetus before Zariman)
  assert.equal(snap.bounties.length, 2);
  assert.equal(snap.bounties[0].tag, 'CetusSyndicate');
  assert.equal(snap.bounties[0].rotation, 'B');
  assert.equal(snap.bounties[0].topTier?.standingTotal, 6390);
  assert.equal(snap.bounties[1].tag, 'ZarimanSyndicate');

  // Void Trader
  assert.ok(snap.voidTrader);
  assert.equal(snap.voidTrader.present, true);
  assert.equal(snap.voidTrader.manifestCount, 1);

  // Circuit annotated with mastery/helminth and incarnon install status
  assert.ok(snap.circuit);
  const ash = snap.circuit.normalWarframes.find(w => w.name === 'Ash');
  const frost = snap.circuit.normalWarframes.find(w => w.name === 'Frost');
  assert.equal(ash?.mastered, true);
  assert.equal(ash?.subsumed, true);
  assert.equal(ash?.complete, true);
  assert.equal(frost?.complete, false);

  const torid = snap.circuit.steelPathIncarnons.find(i => i.name === 'Torid');
  const braton = snap.circuit.steelPathIncarnons.find(i => i.name === 'Braton');
  assert.equal(torid?.installed, true);
  assert.equal(braton?.installed, false);
  assert.equal(braton?.owned, true);

  // Standing merges shared pledge syndicates into one pool and drops 0-remaining pools
  assert.equal(snap.standing.current, true);
  assert.equal(snap.standing.remainingPools.length, 2);
  assert.equal(snap.standing.remainingPools[0].dailyKey, 'DailyAffiliationZariman');
  assert.equal(snap.standing.remainingPools[0].rank, 5);
  assert.equal(snap.standing.remainingPools[1].dailyKey, 'DailyAffiliation');
  assert.equal(snap.standing.remainingPools[1].name, '六大宣誓集团');

  // Account summary
  assert.equal(snap.accountSummary.favoritesCount, 1);
  assert.equal(snap.accountSummary.pendingCraftsCount, 1);
  assert.equal(snap.accountSummary.topFavorites[0].id, '/Lotus/Powersuits/Runner/GaussPrime');

  // Suggested priorities ordered with high-urgency items first
  assert.ok(snap.suggestedPriorities.length >= 5);
  assert.equal(snap.suggestedPriorities[0].kind, 'reward_mission');
  assert.equal(snap.suggestedPriorities[0].urgency, 'high');
  assert.equal(snap.suggestedPriorities[1].kind, 'arbitration');
  assert.equal(snap.suggestedPriorities[1].urgency, 'high');
  assert.ok(snap.suggestedPriorities.some(p => p.kind === 'void_trader'));
  assert.ok(snap.suggestedPriorities.some(p => p.kind === 'cycle'));
  assert.ok(snap.suggestedPriorities.some(p => p.kind === 'standing'));

  // Stale standing from previous UTC day yields current: false and empty remainingPools
  const staleSnap = getDailySnapshot(
    makeBaseContext({
      world,
      syndicates,
      standing: {
        capturedAt: '2026-06-14T23:00:00.000Z',
        affiliations: [],
        dailyRemaining: { DailyAffiliation: 20000 },
      },
    }),
    { lang: 'en', now },
  );
  assert.equal(staleSnap.standing.current, false);
  assert.equal(staleSnap.standing.remainingPools.length, 0);
});

test('resolve_and_open_wiki respects lang auto/override, parent fallback, and openBrowser hook safety', async () => {
  const ctx = makeBaseContext({
    huijiMap: {
      '/Lotus/Powersuits/EntratiMech/ThanoTech': '骨骸寡妇',
    },
  });

  // Auto language: Chinese query -> Huiji primary
  const zhRes = resolveWikiAction(ctx, { query: '骨骸寡妇', lang: 'auto' });
  assert.equal(zhRes.language, 'zh');
  assert.equal(zhRes.primary.provider, 'huiji');
  assert.equal(zhRes.primary.direct, true);
  assert.equal(zhRes.alternate.provider, 'english');
  assert.equal(zhRes.alternate.url, 'https://wiki.warframe.com/w/Bonewidow');
  assert.equal(zhRes.matchedItem?.id, '/Lotus/Powersuits/EntratiMech/ThanoTech');
  assert.equal(zhRes.openAllowed, true);
  assert.equal(zhRes.opened, false);

  // Auto language: English query -> Official Wiki primary
  const enRes = resolveWikiAction(ctx, { query: 'Gauss Prime', lang: 'auto' });
  assert.equal(enRes.language, 'en');
  assert.equal(enRes.primary.provider, 'english');
  assert.equal(enRes.primary.url, 'https://wiki.warframe.com/w/Gauss/Prime');
  assert.equal(enRes.alternate.provider, 'huiji');

  // Explicit language override: force English on Chinese query
  const overrideRes = resolveWikiAction(ctx, { query: '骨骸寡妇', lang: 'en' });
  assert.equal(overrideRes.language, 'en');
  assert.equal(overrideRes.primary.provider, 'english');
  assert.equal(overrideRes.primary.url, 'https://wiki.warframe.com/w/Bonewidow');

  // Component itemId resolves parent Warframe wiki (2-hop: ChassisBlueprint -> Chassis -> Gauss Prime)
  const compRes = resolveWikiAction(ctx, {
    itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint',
    lang: 'en',
  });
  assert.equal(compRes.primary.provider, 'english');
  assert.equal(compRes.primary.url, 'https://wiki.warframe.com/w/Gauss/Prime');
  assert.equal(compRes.primary.resolvedFromParent, true);

  // Unmatched general topic falls back cleanly to safe search URLs
  const topicRes = resolveWikiAction(ctx, { query: 'Steel Path', lang: 'auto' });
  assert.equal(topicRes.matchedItem, undefined);
  assert.equal(topicRes.primary.provider, 'english');
  assert.equal(topicRes.primary.direct, false);
  assert.equal(isSupportedWikiUrl(topicRes.primary.url), true);

  // executeAssistantTool with openBrowser: false NEVER invokes openWikiUrl hook
  const openedUrls: string[] = [];
  const noOpen = await executeAssistantTool(
    ctx,
    'resolve_and_open_wiki',
    { query: 'Gauss Prime', lang: 'en', openBrowser: false },
    { openWikiUrl: url => { openedUrls.push(url); } },
  );
  assert.equal(noOpen.ok, true);
  assert.equal(openedUrls.length, 0);
  if (noOpen.ok && noOpen.tool === 'resolve_and_open_wiki') {
    assert.equal(noOpen.data.opened, false);
  }

  // executeAssistantTool with openBrowser: true invokes hook with validated URL
  const withOpen = await executeAssistantTool(
    ctx,
    'resolve_and_open_wiki',
    { query: 'Gauss Prime', lang: 'en', openBrowser: true },
    { openWikiUrl: async url => { openedUrls.push(url); } },
  );
  assert.equal(withOpen.ok, true);
  assert.deepEqual(openedUrls, ['https://wiki.warframe.com/w/Gauss/Prime']);
  if (withOpen.ok && withOpen.tool === 'resolve_and_open_wiki') {
    assert.equal(withOpen.data.opened, true);
    assert.equal(withOpen.data.openError, undefined);
  }

  // Hook error is caught cleanly without discarding resolved links
  const hookFail = await executeAssistantTool(
    ctx,
    'resolve_and_open_wiki',
    { query: 'Gauss Prime', lang: 'en', openBrowser: true },
    { openWikiUrl: async () => { throw new Error('shell open denied'); } },
  );
  assert.equal(hookFail.ok, true);
  if (hookFail.ok && hookFail.tool === 'resolve_and_open_wiki') {
    assert.equal(hookFail.data.opened, false);
    assert.equal(hookFail.data.openError, 'shell open denied');
    assert.equal(hookFail.data.primary.url, 'https://wiki.warframe.com/w/Gauss/Prime');
  }
});

test('executeAssistantTool validates tool names and argument shapes cleanly', async () => {
  const ctx = makeBaseContext();

  const unknown = await executeAssistantTool(ctx, 'delete_account', {});
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.match(unknown.error, /Unknown assistant tool/);

  const badArgs = await executeAssistantTool(ctx, 'search_items', 'not-an-object');
  assert.equal(badArgs.ok, false);

  const emptyQueries = await executeAssistantTool(ctx, 'search_items', { queries: ['   '] });
  assert.equal(emptyQueries.ok, false);

  const badGoals = await executeAssistantTool(ctx, 'plan_farming', {
    goals: [{ itemId: '/Lotus/Powersuits/Runner/GaussPrime', quantity: 0 }],
  });
  assert.equal(badGoals.ok, false);

  const badLang = await executeAssistantTool(ctx, 'get_daily_snapshot', { lang: 'jp' });
  assert.equal(badLang.ok, false);

  const missingWikiTarget = await executeAssistantTool(ctx, 'resolve_and_open_wiki', {
    openBrowser: true,
  });
  assert.equal(missingWikiTarget.ok, false);

  const okSearch = await executeAssistantTool(ctx, 'search_items', { queries: ['Gauss Prime'] });
  assert.equal(okSearch.ok, true);
  if (okSearch.ok && okSearch.tool === 'search_items') {
    assert.equal(okSearch.data.items[0].id, '/Lotus/Powersuits/Runner/GaussPrime');
  }
});
