import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ASSISTANT_TOOL_DEFINITIONS,
  analyzeInventoryValue,
  analyzeMastery,
  detectAssistantLanguage,
  executeAssistantTool,
  getDailySnapshot,
  inspectItem,
  manageFavorites,
  manageTodos,
  navigateApp,
  planFarming,
  planRelics,
  resolveWikiAction,
  searchItems,
  type AssistantCatalogItem,
  type AssistantContext,
  type AssistantInventorySet,
  type AssistantMarketTradeTarget,
  type AssistantNavigateTarget,
} from '../src/assistantModel.ts';
import type { FarmCatalogItem } from '../src/farmRoutesModel.ts';
import type { Sources } from '../src/masteryModel.ts';
import type { Relic } from '../src/relicModel.ts';
import type { SyndicateMeta } from '../src/standingModel.ts';
import { createTodoItem, type TodoItem } from '../src/todoModel.ts';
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

test('ASSISTANT_TOOL_DEFINITIONS exposes 6 canonical MCP/OpenAI-compatible primitives', () => {
  assert.equal(ASSISTANT_TOOL_DEFINITIONS.length, 6);
  const names = ASSISTANT_TOOL_DEFINITIONS.map(def => def.name);
  assert.deepEqual(names, [
    'query_data',
    'run_planner',
    'market_read',
    'propose_market_orders',
    'app_action',
    'resolve_wiki',
  ]);
  for (const def of ASSISTANT_TOOL_DEFINITIONS) {
    assert.ok(def.description.length > 20, `Missing description on ${def.name}`);
    assert.equal(def.inputSchema.type, 'object');
    assert.equal(def.inputSchema.additionalProperties, false);
    assert.ok(typeof def.inputSchema.properties === 'object' && def.inputSchema.properties !== null);
  }
  const queryDef = ASSISTANT_TOOL_DEFINITIONS.find(d => d.name === 'query_data');
  assert.deepEqual(queryDef?.inputSchema.required, ['dataset']);
  const plannerDef = ASSISTANT_TOOL_DEFINITIONS.find(d => d.name === 'run_planner');
  assert.deepEqual(plannerDef?.inputSchema.required, ['domain']);
  const marketReadDef = ASSISTANT_TOOL_DEFINITIONS.find(d => d.name === 'market_read');
  assert.deepEqual(marketReadDef?.inputSchema.required, ['kind']);
  const marketManageDef = ASSISTANT_TOOL_DEFINITIONS.find(d => d.name === 'propose_market_orders');
  assert.deepEqual(marketManageDef?.inputSchema.required, ['operations']);
  const appActionDef = ASSISTANT_TOOL_DEFINITIONS.find(d => d.name === 'app_action');
  assert.deepEqual(appActionDef?.inputSchema.required, ['kind']);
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

  // Category filter restricts strictly to requested categories (including plural/alias normalization)
  const onlyMods = searchItems(ctx, { queries: ['膛线', 'Gauss'], categories: ['mod'] });
  assert.equal(onlyMods.items.length, 1);
  assert.equal(onlyMods.items[0].category, 'mod');

  const pluralWarframes = searchItems(ctx, { queries: ['膛线', 'Gauss'], categories: ['Warframes'] });
  assert.ok(pluralWarframes.items.length >= 1);
  assert.ok(pluralWarframes.items.every(i => i.category === 'warframe'));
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
      affiliations: [
        { tag: 'ZarimanSyndicate', rank: 5, standing: 132000 },
        { tag: 'SteelMeridianSyndicate', rank: 3, standing: 50000 },
      ],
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
    'resolve_wiki',
    { query: 'Gauss Prime', lang: 'en', openBrowser: false },
    { openWikiUrl: url => { openedUrls.push(url); } },
  );
  assert.equal(noOpen.ok, true);
  assert.equal(openedUrls.length, 0);
  if (noOpen.ok && noOpen.tool === 'resolve_wiki') {
    assert.equal(noOpen.data.opened, false);
  }

  // executeAssistantTool with openBrowser: true invokes hook with validated URL
  const withOpen = await executeAssistantTool(
    ctx,
    'resolve_wiki',
    { query: 'Gauss Prime', lang: 'en', openBrowser: true },
    { openWikiUrl: async url => { openedUrls.push(url); } },
  );
  assert.equal(withOpen.ok, true);
  assert.deepEqual(openedUrls, ['https://wiki.warframe.com/w/Gauss/Prime']);
  if (withOpen.ok && withOpen.tool === 'resolve_wiki') {
    assert.equal(withOpen.data.opened, true);
    assert.equal(withOpen.data.openError, undefined);
  }

  // Hook error is caught cleanly without discarding resolved links
  const hookFail = await executeAssistantTool(
    ctx,
    'resolve_wiki',
    { query: 'Gauss Prime', lang: 'en', openBrowser: true },
    { openWikiUrl: async () => { throw new Error('shell open denied'); } },
  );
  assert.equal(hookFail.ok, true);
  if (hookFail.ok && hookFail.tool === 'resolve_wiki') {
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

  const badArgs = await executeAssistantTool(ctx, 'query_data', 'not-an-object');
  assert.equal(badArgs.ok, false);

  const badDataset = await executeAssistantTool(ctx, 'query_data', { dataset: 'nonexistent' });
  assert.equal(badDataset.ok, false);

  const badGoals = await executeAssistantTool(ctx, 'run_planner', {
    domain: 'farming',
    goals: [{ itemId: '/Lotus/Powersuits/Runner/GaussPrime', quantity: 0 }],
  });
  assert.equal(badGoals.ok, false);

  const badLang = await executeAssistantTool(ctx, 'query_data', { dataset: 'world', lang: 'jp' });
  assert.equal(badLang.ok, false);

  const missingWikiTarget = await executeAssistantTool(ctx, 'resolve_wiki', {
    openBrowser: true,
  });
  assert.equal(missingWikiTarget.ok, false);

  const okSearch = await executeAssistantTool(ctx, 'query_data', {
    dataset: 'catalog',
    queries: ['Gauss Prime'],
  });
  assert.equal(okSearch.ok, true);
  if (okSearch.ok && okSearch.tool === 'query_data' && okSearch.data.dataset === 'catalog' && okSearch.data.mode === 'list') {
    assert.equal(okSearch.data.items[0].id, '/Lotus/Powersuits/Runner/GaussPrime');
  }
});

const TEST_RELICS: Relic[] = [
  {
    id: '/Lotus/Types/Game/Projections/T4VoidProjectionG12Bronze',
    name: 'Axi G12 Intact',
    base: 'Axi G12',
    era: 'Axi',
    refinement: 'Intact',
    vaulted: false,
    marketSlug: 'axi_g12_relic',
    drops: [{ location: 'Lua/Apollo (Disruption), Rotation C', chance: 14.29 }],
    rewards: [
      {
        id: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint',
        name: 'Gauss Prime Chassis Blueprint',
        chance: 25.33,
        ducats: 15,
        marketSlug: 'gauss_prime_chassis_blueprint',
      },
      {
        id: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint',
        name: 'Gauss Prime Systems Blueprint',
        chance: 2,
        ducats: 100,
        marketSlug: 'gauss_prime_systems_blueprint',
      },
      {
        id: '/Lotus/Types/Recipes/Components/FormaBlueprint',
        name: 'Forma Blueprint',
        chance: 72.67,
        ducats: null,
      },
    ],
  },
  {
    id: '/Lotus/Types/Game/Projections/T4VoidProjectionG12Platinum',
    name: 'Axi G12 Radiant',
    base: 'Axi G12',
    era: 'Axi',
    refinement: 'Radiant',
    vaulted: false,
    marketSlug: 'axi_g12_relic',
    drops: [{ location: 'Lua/Apollo (Disruption), Rotation C', chance: 14.29 }],
    rewards: [
      {
        id: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint',
        name: 'Gauss Prime Chassis Blueprint',
        chance: 16.67,
        ducats: 15,
        marketSlug: 'gauss_prime_chassis_blueprint',
      },
      {
        id: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint',
        name: 'Gauss Prime Systems Blueprint',
        chance: 10,
        ducats: 100,
        marketSlug: 'gauss_prime_systems_blueprint',
      },
      {
        id: '/Lotus/Types/Recipes/Components/FormaBlueprint',
        name: 'Forma Blueprint',
        chance: 73.33,
        ducats: null,
      },
    ],
  },
  {
    id: '/Lotus/Types/Game/Projections/T1VoidProjectionL1Bronze',
    name: 'Lith L1 Intact',
    base: 'Lith L1',
    era: 'Lith',
    refinement: 'Intact',
    vaulted: true,
    marketSlug: 'lith_l1_relic',
    drops: [],
    rewards: [
      {
        id: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint',
        name: 'Gauss Prime Chassis Blueprint',
        chance: 50,
        ducats: 15,
        marketSlug: 'gauss_prime_chassis_blueprint',
      },
      {
        id: '/Lotus/Types/Recipes/Components/FormaBlueprint',
        name: 'Forma Blueprint',
        chance: 50,
        ducats: null,
      },
    ],
  },
];

const TEST_MASTERY_SOURCES: Sources = {
  items: {
    '/Lotus/Powersuits/Runner/GaussPrime': {
      parts: [
        {
          itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint',
          quantity: 1,
          ownedItemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisComponent',
          drops: [
            { relicId: '/Lotus/Types/Game/Projections/T4VoidProjectionG12Bronze', chance: 0.2533 },
            { relicId: '/Lotus/Types/Game/Projections/T4VoidProjectionG12Platinum', chance: 0.1667 },
          ],
        },
        {
          itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint',
          quantity: 1,
          ownedItemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsComponent',
          drops: [
            { relicId: '/Lotus/Types/Game/Projections/T4VoidProjectionG12Platinum', chance: 0.1 },
          ],
        },
      ],
    },
  },
  marketSlugs: {
    '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint': 'gauss_prime_chassis_blueprint',
    '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint': 'gauss_prime_systems_blueprint',
  },
};

const TEST_INVENTORY_SETS: AssistantInventorySet[] = [
  {
    id: 'set-gauss-prime',
    slug: 'gauss_prime_set',
    parentId: '/Lotus/Powersuits/Runner/GaussPrime',
    name: 'Gauss Prime Set',
    zh: 'Gauss Prime 套装',
    parts: [
      {
        itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint',
        quantity: 1,
        slug: 'gauss_prime_chassis_blueprint',
        ducats: 15,
      },
      {
        itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint',
        quantity: 1,
        slug: 'gauss_prime_systems_blueprint',
        ducats: 100,
      },
    ],
    unverifiedReason: null,
  },
];

function makeRichContext(overrides: Partial<AssistantContext> = {}): AssistantContext {
  return makeBaseContext({
    itemDetails: {
      '/Lotus/Powersuits/Runner/GaussPrime': {
        description: 'High-speed thermal kinetic Warframe.',
        passive: '<DT_ELECTRICITY_COLOR>Battery charges while moving.',
        abilities: [
          { name: 'Mach Rush', description: 'Burst into a hyper-sprint.' },
          { name: 'Redline', description: 'Push battery beyond the redline.' },
        ],
        stats: { health: 370, shield: 555, armor: 185, sprintSpeed: 1.5 },
        wiki: 'https://wiki.warframe.com/w/Gauss/Prime',
      },
      '/Lotus/Types/Items/MiscItems/OrokinCell': {
        description: 'Ancient energy cell from the Orokin era.',
        drops: [{ location: 'Saturn/Helene (Defense)', chance: 14.5, rarity: 'Rare' }],
      },
    },
    relics: TEST_RELICS,
    masterySources: TEST_MASTERY_SOURCES,
    inventorySets: TEST_INVENTORY_SETS,
    tradableSlugs: {
      '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod': 'serration',
      '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint': 'gauss_prime_chassis_blueprint',
      '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint': 'gauss_prime_systems_blueprint',
    },
    marketPrices: {
      gauss_prime_set: 55,
      gauss_prime_chassis_blueprint: 10,
      gauss_prime_systems_blueprint: 40,
      '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint': 10,
      '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint': 40,
      serration: 12,
    },
    inventory: {
      complete: true,
      masteryRank: 15,
      credits: 2500000,
      playerProfile: { name: 'TennoTester', platinum: 340, endo: 28000, ducats: 615 },
      masteryAccount: { totalXp: 600000, ranksComplete: true },
      counts: {
        '/Lotus/Powersuits/Runner/Runner': 1,
        '/Lotus/Weapons/Tenno/Rifle/Braton': 1,
        '/Lotus/Types/Items/MiscItems/OrokinCell': 2,
        '/Lotus/Types/Items/MiscItems/AlloyPlate': 400,
        '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeChassisBlueprint': 3,
        '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint': 2,
        '/Lotus/Types/Game/Projections/T4VoidProjectionG12Bronze': 5,
        '/Lotus/Types/Game/Projections/T4VoidProjectionG12Platinum': 2,
        '/Lotus/Types/Game/Projections/T1VoidProjectionL1Bronze': 8,
      },
      upgradeCountsByRank: {
        '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod': { '0': 4, '10': 1 },
      },
      ranks: {
        '/Lotus/Powersuits/Runner/Runner': 30,
        '/Lotus/Weapons/Tenno/Rifle/Braton': 12,
      },
      pending: {
        '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsComponent': 1,
      },
      favorites: ['/Lotus/Powersuits/Runner/GaussPrime'],
    },
    ...overrides,
  });
}

test('Tool 5 (inspect_item): returns stats, abilities, recipe, upstream uses, drops, relics, price, and wiki links', () => {
  const ctx = makeRichContext();

  const res = inspectItem(ctx, { query: 'Gauss Prime', lang: 'en' });
  assert.equal(res.found, true);
  assert.ok(res.item);
  assert.equal(res.item.id, '/Lotus/Powersuits/Runner/GaussPrime');
  assert.equal(res.item.ownership.favorite, true);
  assert.equal(res.item.ownership.owned, 0);
  assert.equal(res.item.detail.stats?.sprintSpeed, 1.5);
  assert.equal(res.item.detail.abilities?.length, 2);
  assert.ok(!res.item.detail.passive?.includes('<DT_'));
  assert.equal(res.item.recipe?.parts.length, 3);
  assert.equal(res.item.market.slug, 'gauss_prime_set');
  assert.equal(res.item.market.price, 55);
  assert.equal(res.item.market.tradable, true);
  assert.equal(res.item.wiki.primary.url, 'https://wiki.warframe.com/w/Gauss/Prime');
  assert.ok(res.item.relics.length >= 2);
  const axiEntry = res.item.relics.find(r => r.base === 'Axi G12');
  assert.ok(axiEntry);
  assert.equal(axiEntry.ownedTotal, 7);
  assert.equal(axiEntry.ownedByRefinement.Intact, 5);
  assert.equal(axiEntry.ownedByRefinement.Radiant, 2);

  // Upstream uses + direct drops on Orokin Cell
  const cellRes = inspectItem(ctx, { itemId: '/Lotus/Types/Items/MiscItems/OrokinCell' });
  assert.equal(cellRes.found, true);
  assert.ok(cellRes.item);
  assert.ok(cellRes.item.usedIn.some(u => u.itemId === '/Lotus/Powersuits/Runner/GaussPrime'));
  assert.ok(cellRes.item.drops.some(d => d.location.includes('Helene') || d.location.includes('Gabii')));

  // Missing item returns found: false with suggestions
  const missing = inspectItem(ctx, { query: 'CompletelyNonexistentXYZ123' });
  assert.equal(missing.found, false);
});

test('Tool 6 (analyze_mastery): computes MR progress, category summary, and ready/relics/cheapest recommendations', () => {
  const ctx = makeRichContext();
  // Remove Gauss Prime parts from owned so relics & cheapest modes have unowned prime parts
  const ctxForMastery = makeRichContext({
    inventory: {
      ...ctx.inventory!,
      counts: {
        '/Lotus/Powersuits/Runner/Runner': 1,
        '/Lotus/Weapons/Tenno/Rifle/Braton': 1,
        '/Lotus/Types/Game/Projections/T4VoidProjectionG12Bronze': 5,
        '/Lotus/Types/Game/Projections/T4VoidProjectionG12Platinum': 4,
      },
    },
  });

  const res = analyzeMastery(ctxForMastery, { mode: 'all', lang: 'en' });
  assert.equal(res.inventoryKnown, true);
  assert.equal(res.masteryRank, 15);
  assert.ok(res.nextRankProgress);
  assert.equal(res.nextRankProgress.needed, 77500);
  assert.equal(res.categoryBreakdown.length, 3);
  assert.ok(res.ready.some(r => r.itemId === '/Lotus/Weapons/Tenno/Rifle/Braton'));
  assert.ok(res.relics.some(r => r.itemId === '/Lotus/Powersuits/Runner/GaussPrime' && (r.probability ?? 0) > 0));
  assert.ok(res.cheapest.some(r => r.itemId === '/Lotus/Powersuits/Runner/GaussPrime' && r.cost === 50));

  // Mode + category filter
  const onlyPrimary = analyzeMastery(ctxForMastery, { mode: 'ready', category: 'primary' });
  assert.equal(onlyPrimary.relics.length, 0);
  assert.equal(onlyPrimary.cheapest.length, 0);
  assert.ok(onlyPrimary.ready.every(r => r.category === 'primary'));
});

test('Tool 7 (plan_relics): supports target lookup and cracking advisor rankings', () => {
  const ctx = makeRichContext();

  // Target lookup for Gauss Prime
  const lookup = planRelics(ctx, { targetQuery: 'Gauss Prime' });
  assert.equal(lookup.workflow, 'target_lookup');
  assert.ok(lookup.targetRelics.length >= 2);
  const axi = lookup.targetRelics.find(r => r.base === 'Axi G12');
  assert.ok(axi);
  assert.equal(axi.ownedTotal, 7);
  assert.ok(axi.matchingRewards.some(r => r.radiantChance === 10 && r.intactChance === 2));

  // Cracking advisor sorted by Platinum (Radiant Axi G12 beats Intact Lith L1)
  const byPlat = planRelics(ctx, { ownedOnly: true, sortBy: 'platinum' });
  assert.equal(byPlat.workflow, 'cracking_advisor');
  assert.ok(byPlat.recommendedRelics.length >= 2);
  assert.equal(byPlat.recommendedRelics[0].id, '/Lotus/Types/Game/Projections/T4VoidProjectionG12Platinum');
  assert.ok((byPlat.recommendedRelics[0].expectedPlatinum ?? 0) > (byPlat.recommendedRelics[1].expectedPlatinum ?? 0));

  // Cracking advisor sorted by Ducats and owned quantity
  const byDucats = planRelics(ctx, { ownedOnly: true, sortBy: 'ducats', era: 'Axi' });
  assert.ok(byDucats.recommendedRelics.every(r => r.era === 'Axi'));
  assert.ok((byDucats.recommendedRelics[0].expectedDucats ?? 0) > 0);

  const byOwned = planRelics(ctx, { ownedOnly: true, sortBy: 'owned' });
  assert.equal(byOwned.recommendedRelics[0].base, 'Lith L1');
  assert.equal(byOwned.recommendedRelics[0].owned, 8);
});

test('Tool 8 (analyze_inventory_value): values complete sellable sets, duplicates, and liquid Platinum', () => {
  const ctx = makeRichContext();

  const res = analyzeInventoryValue(ctx, { mode: 'overview' });
  assert.equal(res.inventoryKnown, true);
  assert.equal(res.balances.platinum, 340);
  assert.equal(res.balances.credits, 2500000);
  assert.equal(res.balances.endo, 28000);
  assert.equal(res.balances.ducats, 615);

  // Player owns 3 Chassis BP + 2 Systems BP => 2 complete Gauss Prime Sets @ 55p = 110p
  assert.equal(res.completeSellableSets.length, 1);
  assert.equal(res.completeSellableSets[0].readyCount, 2);
  assert.equal(res.completeSellableSets[0].totalPrice, 110);
  assert.equal(res.estimatedLiquidPlatinum.completeSetsTotal, 110);

  // Individual tradables include Systems BP (2x40=80p), Serration (5x12=60p), Chassis BP (3x10=30p) => 170p total
  assert.equal(res.estimatedLiquidPlatinum.sellableItemsTotal, 170);
  // Duplicates only: Systems BP (1x40=40p), Serration (4x12=48p), Chassis BP (2x10=20p) => 108p
  assert.equal(res.estimatedLiquidPlatinum.duplicatesOnlyTotal, 108);
  assert.equal(res.topSellableItems[0].itemId, '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint');
  assert.equal(res.topSellableItems[0].isDuplicate, true);

  // minPrice filter
  const highOnly = analyzeInventoryValue(ctx, { mode: 'items', minPrice: 30 });
  assert.equal(highOnly.completeSellableSets.length, 0);
  assert.equal(highOnly.topSellableItems.length, 1);
  assert.equal(highOnly.topSellableItems[0].unitPrice, 40);
});

test('Tool 9 (manage_favorites): lists, adds, removes via mock hook, rejects invalid IDs, and enforces batch cap', async () => {
  const ctx = makeRichContext();

  const listed = manageFavorites(ctx, { action: 'list' });
  assert.equal(listed.action, 'list');
  assert.equal(listed.totalFavorites, 1);
  assert.equal(listed.items?.[0].id, '/Lotus/Powersuits/Runner/GaussPrime');

  // Add via itemIds + queries + invalid ID + already favorited skip
  const calls: { id: string; enabled: boolean }[] = [];
  const addRes = await executeAssistantTool(
    ctx,
    'app_action',
    {
      kind: 'favorite',
      action: 'add',
      itemIds: [
        '/Lotus/Powersuits/Runner/GaussPrime', // already favorited -> skipped
        '/Lotus/Powersuits/Ninja/Ninja',
        '/Lotus/Fake/InvalidId',
      ],
      queries: ['骨骸寡妇'],
    },
    {
      setFavorite: async (id, enabled) => {
        calls.push({ id, enabled });
      },
    },
  );
  assert.equal(addRes.ok, true);
  if (addRes.ok && addRes.tool === 'app_action' && addRes.data.kind === 'favorite') {
    assert.equal(addRes.data.result.updated.length, 2);
    assert.equal(addRes.data.result.skipped.some(s => s.reason === 'already_favorited'), true);
    assert.equal(addRes.data.result.failed.some(f => f.id === '/Lotus/Fake/InvalidId' && f.reason === 'unknown_item_id'), true);
  }
  assert.deepEqual(calls, [
    { id: '/Lotus/Powersuits/Ninja/Ninja', enabled: true },
    { id: '/Lotus/Powersuits/EntratiMech/ThanoTech', enabled: true },
  ]);

  // Remove via mock hook
  const removeCalls: { id: string; enabled: boolean }[] = [];
  const remRes = await executeAssistantTool(
    ctx,
    'app_action',
    { kind: 'favorite', action: 'remove', itemIds: ['/Lotus/Powersuits/Runner/GaussPrime'] },
    { setFavorite: (id, enabled) => { removeCalls.push({ id, enabled }); } },
  );
  assert.equal(remRes.ok, true);
  assert.deepEqual(removeCalls, [{ id: '/Lotus/Powersuits/Runner/GaussPrime', enabled: false }]);

  // Batch cap of 10
  const manyCatalog: AssistantCatalogItem[] = Array.from({ length: 15 }, (_, idx) => ({
    id: `/Lotus/Items/TestItem${idx}`,
    name: `Test Item ${idx}`,
    category: 'resource',
  }));
  const batchCalls: string[] = [];
  const capRes = await executeAssistantTool(
    makeRichContext({ catalog: manyCatalog, inventory: { complete: true, counts: {}, favorites: [] } }),
    'app_action',
    { kind: 'favorite', action: 'add', itemIds: manyCatalog.map(i => i.id) },
    { setFavorite: id => { batchCalls.push(id); } },
  );
  assert.equal(capRes.ok, true);
  assert.equal(batchCalls.length, 10);
  if (capRes.ok && capRes.tool === 'app_action' && capRes.data.kind === 'favorite') {
    assert.equal(capRes.data.result.updated.length, 10);
    assert.equal(capRes.data.result.skipped.filter(s => s.reason === 'batch_limit_exceeded').length, 5);
  }
});

test('Tool 10 (navigate_app): validates pages/views, rejects invalid routes, and invokes navigate + trade hooks', async () => {
  const ctx = makeRichContext();

  const navTargets: AssistantNavigateTarget[] = [];
  const tradeTargets: AssistantMarketTradeTarget[] = [];

  const okNav = await executeAssistantTool(
    ctx,
    'app_action',
    { kind: 'navigate', page: 'resources', view: 'shards', openMarketQuery: 'Serration' },
    {
      navigateApp: target => { navTargets.push(target); },
      openMarketTrade: target => { tradeTargets.push(target); },
    },
  );
  assert.equal(okNav.ok, true);
  assert.deepEqual(navTargets, [{ page: 'resources', view: 'shards' }]);
  assert.equal(tradeTargets.length, 1);
  assert.equal(tradeTargets[0].slug, 'serration');
  if (okNav.ok && okNav.tool === 'app_action' && okNav.data.kind === 'navigate') {
    assert.equal(okNav.data.result.navigated, true);
    assert.equal(okNav.data.result.marketOpened, true);
    assert.equal(okNav.data.result.viewLabelEn, 'Archon shards');
  }

  // Reject invalid page & invalid view
  const badPage = navigateApp(ctx, { page: 'secret_admin' as unknown as 'foundry' });
  assert.equal(badPage.ok, false);

  const badView = navigateApp(ctx, { page: 'resources', view: 'nonexistent_tab' });
  assert.equal(badView.ok, false);

  const emptyCall = await executeAssistantTool(ctx, 'app_action', { kind: 'navigate' });
  assert.equal(emptyCall.ok, false);
});

test('Real desktop/public/*.json smoke test: all 6 new tools work against live shipped datasets', async () => {
  const pubDir = path.resolve(__dirname, '..', 'public');
  const catalogJson = JSON.parse(fs.readFileSync(path.join(pubDir, 'catalog.json'), 'utf8')) as {
    items: AssistantCatalogItem[];
  };
  const detailsJson = JSON.parse(fs.readFileSync(path.join(pubDir, 'item-details.json'), 'utf8')) as {
    items: Record<string, { description?: string; passive?: string; abilities?: { name: string; description: string }[]; wiki?: string; stats?: Record<string, number>; drops?: { location: string; chance: number; type?: string; rarity?: string }[] }>;
  };
  const relicsJson = JSON.parse(fs.readFileSync(path.join(pubDir, 'relic-catalog.json'), 'utf8')) as {
    items: Relic[];
  };
  const sourcesJson = JSON.parse(fs.readFileSync(path.join(pubDir, 'mastery-sources.json'), 'utf8')) as Sources;
  const setsJson = JSON.parse(fs.readFileSync(path.join(pubDir, 'inventory-sets.json'), 'utf8')) as {
    sets: AssistantInventorySet[];
  };
  const tradablesJson = JSON.parse(
    fs.readFileSync(path.join(pubDir, 'inventory-tradables.json'), 'utf8'),
  ) as Record<string, string>;
  const marketPricesJson = JSON.parse(
    fs.readFileSync(path.join(pubDir, 'market-prices.json'), 'utf8'),
  ) as { rows: { slug?: string; gameRef?: string; unitPrice?: number | null }[] };

  const marketPrices: Record<string, number> = {};
  for (const row of marketPricesJson.rows) {
    if (typeof row.unitPrice === 'number' && row.unitPrice > 0) {
      if (row.slug) marketPrices[row.slug] = row.unitPrice;
      if (row.gameRef) marketPrices[row.gameRef] = row.unitPrice;
    }
  }

  const sampleRelic = relicsJson.items[0];
  const sampleSet = setsJson.sets.find(s => Array.isArray(s.parts) && s.parts.length > 0)!;
  const sampleCounts: Record<string, number> = {
    [sampleRelic.id]: 3,
    '/Lotus/Powersuits/Ninja/Ninja': 1,
  };
  for (const part of sampleSet.parts ?? []) {
    sampleCounts[part.itemId] = part.quantity + 1;
  }

  const realCtx: AssistantContext = {
    catalog: catalogJson.items,
    itemDetails: detailsJson.items,
    relics: relicsJson.items,
    masterySources: sourcesJson,
    inventorySets: setsJson.sets,
    tradableSlugs: tradablesJson,
    marketPrices,
    inventory: {
      complete: true,
      masteryRank: 16,
      credits: 1000000,
      playerProfile: { platinum: 200, endo: 15000, ducats: 400 },
      masteryAccount: { totalXp: 680000, ranksComplete: true },
      counts: sampleCounts,
      ranks: { '/Lotus/Powersuits/Ninja/Ninja': 10 },
      favorites: ['/Lotus/Powersuits/Ninja/Ninja'],
    },
    defaultLang: 'zh',
  };

  const inspected = inspectItem(realCtx, { query: 'Ash', lang: 'en' });
  assert.equal(inspected.found, true);
  assert.ok(inspected.item && inspected.item.detail.abilities && inspected.item.detail.abilities.length > 0);

  const mastery = analyzeMastery(realCtx, { mode: 'all', limit: 5 });
  assert.equal(mastery.masteryRank, 16);
  assert.ok(mastery.totalCandidates > 0);
  assert.ok(mastery.ready.length > 0);

  const relicAdvice = planRelics(realCtx, { ownedOnly: true, limit: 5 });
  assert.equal(relicAdvice.workflow, 'cracking_advisor');
  assert.ok(relicAdvice.recommendedRelics.length >= 1);

  const relicLookup = planRelics(realCtx, { targetQuery: 'Frost Prime', limit: 5 });
  assert.equal(relicLookup.workflow, 'target_lookup');
  assert.ok(relicLookup.targetRelics.length >= 1);

  const valuation = analyzeInventoryValue(realCtx, { mode: 'overview', limit: 5 });
  assert.ok(valuation.completeSellableSets.some(s => s.setId === sampleSet.id));

  const favList = manageFavorites(realCtx, { action: 'list' });
  assert.equal(favList.totalFavorites, 1);

  const navRes = navigateApp(realCtx, { page: 'relic' });
  assert.equal(navRes.ok, true);
});

test('Tool 11 (manage_todos): lists with live world evaluation, adds Eidolon night trigger, increments, reorders, and removes', async () => {
  const nowMs = Date.parse('2026-11-30T15:00:00.000Z');
  const nowIso = new Date(nowMs).toISOString();
  let persistedTodos: TodoItem[] = [
    createTodoItem(
      {
        id: 'todo-existing',
        title: '每日突击',
        category: 'daily',
        priority: 0,
        resetPolicy: 'daily',
        trigger: { kind: 'always' },
      },
      0,
      nowIso,
    ),
  ];

  const makeCtx = () =>
    makeRichContext({
      todos: persistedTodos,
      world: {
        ...emptyWorld(),
        updatedAt: nowIso,
        stale: false,
        cycles: [
          {
            id: 'cetus',
            name: 'Plains of Eidolon',
            state: 'night',
            nextState: 'day',
            expiry: new Date(nowMs + 25 * 60_000).toISOString(),
          },
        ],
      },
    });

  // 1. Add Eidolon night-trigger todo via executeAssistantTool
  const added = await executeAssistantTool(
    makeCtx(),
    'app_action',
    {
      kind: 'todo',
      action: 'add',
      title: '今晚三傻 5 轮',
      category: 'eidolon',
      target: 5,
      resetPolicy: 'daily',
      notifyEnabled: true,
      trigger: { kind: 'cycle', cycleId: 'cetus', targetState: 'night' },
      now: nowMs,
    },
    {
      saveTodos: next => {
        persistedTodos = next;
      },
    },
  );
  assert.equal(added.ok, true);
  assert.equal(persistedTodos.length, 2);
  let eidolonId = '';
  if (added.ok && added.tool === 'app_action' && added.data.kind === 'todo') {
    assert.equal(added.data.result.saved, true);
    assert.equal(added.data.result.totalCount, 2);
    assert.equal(added.data.result.triggeredNowCount, 1);
    assert.equal(added.data.result.affectedTodo?.todo.source, 'ai');
    assert.equal(added.data.result.affectedTodo?.evaluation.isTriggeredWindow, true);
    assert.equal(added.data.result.affectedTodo?.evaluation.badgeZh, '夜灵平野·夜晚');
    eidolonId = added.data.result.affectedTodo!.todo.id;
  }

  // 2. List evaluates live state and ranks triggered Eidolon first
  const listed = manageTodos(makeCtx(), { action: 'list', now: nowMs });
  assert.equal(listed.ok, true);
  if (listed.ok) {
    assert.equal(listed.data.items[0].todo.id, eidolonId);
    assert.equal(listed.data.readyNowCount, 2);
  }

  // 3. Increment progress by +2
  const inc = await executeAssistantTool(
    makeCtx(),
    'app_action',
    { kind: 'todo', action: 'increment', todoId: eidolonId, delta: 2, now: nowMs },
    {
      saveTodos: next => {
        persistedTodos = next;
      },
    },
  );
  assert.equal(inc.ok, true);
  if (inc.ok && inc.tool === 'app_action' && inc.data.kind === 'todo') {
    assert.equal(inc.data.result.saved, true);
    assert.equal(inc.data.result.affectedTodo?.todo.current, 2);
    assert.equal(inc.data.result.affectedTodo?.todo.completed, false);
  }

  // 4. Reorder Eidolon todo to priority 0
  const reordered = await executeAssistantTool(
    makeCtx(),
    'app_action',
    { kind: 'todo', action: 'reorder', todoId: eidolonId, targetIndex: 0, now: nowMs },
    {
      saveTodos: next => {
        persistedTodos = next;
      },
    },
  );
  assert.equal(reordered.ok, true);
  assert.equal(persistedTodos[0].id, eidolonId);
  assert.equal(persistedTodos[0].priority, 0);
  assert.equal(persistedTodos[1].priority, 1);

  // 5. Remove Eidolon todo
  const removed = await executeAssistantTool(
    makeCtx(),
    'app_action',
    { kind: 'todo', action: 'remove', todoId: eidolonId, now: nowMs },
    {
      saveTodos: next => {
        persistedTodos = next;
      },
    },
  );
  assert.equal(removed.ok, true);
  assert.equal(persistedTodos.length, 1);
  assert.equal(persistedTodos[0].id, 'todo-existing');
});
