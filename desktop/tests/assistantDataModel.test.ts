import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shardId, stelaId } from '../src/archonModel.ts';
import { extractAssistantCardsFromToolResults } from '../src/assistantConfigModel.ts';
import {
  AYA_ITEM_ID,
  PLANNER_DOMAINS,
  QUERY_DATA_DATASETS,
  VOID_TRACES_ITEM_ID,
  computeExpectedMaxRewardValue,
  planAyaExchange,
  queryAssistantData,
  runAssistantPlanner,
} from '../src/assistantDataModel.ts';
import type { AssistantMarketProvider, WfmItemRecord, WfmOrderRecord, WfmSessionInfo } from '../src/assistantMarketModel.ts';
import {
  ASSISTANT_TOOL_DEFINITIONS,
  CANONICAL_ASSISTANT_TOOL_NAMES,
  executeAssistantTool,
  type AssistantCatalogItem,
  type AssistantContext,
} from '../src/assistantModel.ts';
import type { PlannerMod } from '../src/modPlannerModel.ts';
import type { Relic } from '../src/relicModel.ts';
import type { DemandCatalog } from '../src/resourceDemand.ts';
import type { Riven, RivenCatalog } from '../src/rivenModel.ts';
import { createTodoItem } from '../src/todoModel.ts';
import { emptyWorld, type WorldStatus } from '../src/worldModel.ts';

const NOW_MS = Date.parse('2026-11-30T16:00:00.000Z');
const NOW_ISO = new Date(NOW_MS).toISOString();

const RAW_ORE_ID = '/Lotus/Types/Items/Gems/Eidolon/CommonOreAItem'; // Pyrol
const RAW_GEM_ID = '/Lotus/Types/Items/Gems/Eidolon/EidolonGemAItem'; // Nyth (sunpoint drill)
const REFINED_ORE_ID = '/Lotus/Types/Items/Gems/Eidolon/CommonOreARefined';
const REFINED_BP_ID = '/Lotus/Types/Recipes/Ingredients/EidolonRecipes/PyroticAlloyBlueprint';
const ZAW_WEAPON_ID = '/Lotus/Weapons/Tenno/Melee/TestMiningBlade';

const CATALOG: AssistantCatalogItem[] = [
  {
    id: '/Lotus/Powersuits/Ember/EmberPrime',
    name: 'Ember Prime',
    zh: 'Ember Prime',
    category: 'warframe',
    prime: true,
    maxRank: 30,
    vaulted: true,
  },
  {
    id: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeBlueprint',
    name: 'Ember Prime Blueprint',
    zh: 'Ember Prime 蓝图',
    category: 'component',
    prime: true,
  },
  {
    id: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeSystemsBlueprint',
    name: 'Ember Prime Systems Blueprint',
    zh: 'Ember Prime 系统蓝图',
    category: 'component',
    prime: true,
  },
  {
    id: '/Lotus/Powersuits/Frost/FrostPrime',
    name: 'Frost Prime',
    zh: 'Frost Prime',
    category: 'warframe',
    prime: true,
    maxRank: 30,
    vaulted: true,
  },
  {
    id: '/Lotus/Types/Recipes/WarframeRecipes/FrostPrimeBlueprint',
    name: 'Frost Prime Blueprint',
    zh: 'Frost Prime 蓝图',
    category: 'component',
    prime: true,
  },
  {
    id: '/Lotus/Weapons/Tenno/Rifle/BratonPrime',
    name: 'Braton Prime',
    zh: '布莱顿 Prime',
    category: 'primary',
    prime: true,
    maxRank: 30,
    vaulted: false,
  },
  {
    id: '/Lotus/Types/Recipes/Weapons/BratonPrimeStock',
    name: 'Braton Prime Stock',
    zh: '布莱顿 Prime 枪托',
    category: 'component',
    prime: true,
  },
  {
    id: '/Lotus/Types/Recipes/Components/FormaBlueprint',
    name: 'Forma Blueprint',
    zh: 'Forma 蓝图',
    category: 'component',
  },
  {
    id: '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod',
    name: 'Serration',
    zh: '膛线',
    category: 'mod',
  },
  {
    id: '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds',
    name: 'Primed Cryo Rounds',
    zh: '低温弹头 Prime',
    category: 'mod',
  },
  {
    id: '/Lotus/Weapons/VoidTrader/PrismaSkana',
    name: 'Prisma Skana',
    zh: '棱晶 空刃',
    category: 'melee',
    maxRank: 30,
  },
  {
    id: '/Lotus/Weapons/Tenno/Rifle/Torid',
    name: 'Torid',
    zh: '托里德',
    category: 'primary',
    maxRank: 30,
  },
  {
    id: ZAW_WEAPON_ID,
    name: 'Test Mining Blade',
    zh: '测试挖矿刀',
    category: 'melee',
    maxRank: 30,
    xpPerRank: 100,
    recipe: {
      output: 1,
      credits: 15000,
      parts: [
        { itemId: REFINED_ORE_ID, quantity: 20 },
        { itemId: RAW_GEM_ID, quantity: 5 },
      ],
    },
  },
  {
    id: RAW_ORE_ID,
    name: 'Pyrol',
    zh: '炎晶',
    category: 'resource',
  },
  {
    id: RAW_GEM_ID,
    name: 'Nyth',
    zh: '夜晶',
    category: 'resource',
  },
  {
    id: REFINED_ORE_ID,
    name: 'Pyrotic Alloy',
    zh: '炎晶合金',
    category: 'resource',
  },
  {
    id: REFINED_BP_ID,
    name: 'Pyrotic Alloy Blueprint',
    zh: '炎晶合金蓝图',
    category: 'component',
  },
];

// Two Resurgence relics:
// 1) Axi E1: High-value rare drop (Ember Prime BP = 100p), best strategy = 4-man Radshare
// 2) Lith F1: Sealed relic sells for 25p directly, higher than Radshare expected value -> best strategy = direct_sell
const RELICS: Relic[] = [
  {
    id: '/Lotus/Types/Game/Projections/T4VoidProjectionEmberPrimeABronze',
    name: 'Axi E1 Intact',
    base: 'Axi E1',
    era: 'Axi',
    refinement: 'Intact',
    vaulted: true,
    marketSlug: 'axi_e1_relic',
    rewards: [
      { id: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeBlueprint', name: 'Ember Prime Blueprint', chance: 2, ducats: 100, marketSlug: 'ember_prime_blueprint' },
      { id: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeSystemsBlueprint', name: 'Ember Prime Systems Blueprint', chance: 11, ducats: 45, marketSlug: 'ember_prime_systems_blueprint' },
      { id: '/Lotus/Types/Recipes/Weapons/BratonPrimeStock', name: 'Braton Prime Stock', chance: 11, ducats: 15, marketSlug: 'braton_prime_stock' },
      { id: '/Lotus/Types/Recipes/Components/FormaBlueprint', name: 'Forma Blueprint', chance: 25.33, ducats: null },
      { id: '/Lotus/Types/Recipes/Weapons/BratonPrimeStock', name: 'Braton Prime Stock', chance: 25.33, ducats: 15, marketSlug: 'braton_prime_stock' },
      { id: '/Lotus/Types/Recipes/Components/FormaBlueprint', name: 'Forma Blueprint', chance: 25.34, ducats: null },
    ],
  },
  {
    id: '/Lotus/Types/Game/Projections/T4VoidProjectionEmberPrimeAPlatinum',
    name: 'Axi E1 Radiant',
    base: 'Axi E1',
    era: 'Axi',
    refinement: 'Radiant',
    vaulted: true,
    marketSlug: 'axi_e1_relic',
    rewards: [
      { id: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeBlueprint', name: 'Ember Prime Blueprint', chance: 10, ducats: 100, marketSlug: 'ember_prime_blueprint' },
      { id: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeSystemsBlueprint', name: 'Ember Prime Systems Blueprint', chance: 20, ducats: 45, marketSlug: 'ember_prime_systems_blueprint' },
      { id: '/Lotus/Types/Recipes/Weapons/BratonPrimeStock', name: 'Braton Prime Stock', chance: 20, ducats: 15, marketSlug: 'braton_prime_stock' },
      { id: '/Lotus/Types/Recipes/Components/FormaBlueprint', name: 'Forma Blueprint', chance: 16.67, ducats: null },
      { id: '/Lotus/Types/Recipes/Weapons/BratonPrimeStock', name: 'Braton Prime Stock', chance: 16.67, ducats: 15, marketSlug: 'braton_prime_stock' },
      { id: '/Lotus/Types/Recipes/Components/FormaBlueprint', name: 'Forma Blueprint', chance: 16.66, ducats: null },
    ],
  },
  {
    id: '/Lotus/Types/Game/Projections/T1VoidProjectionFrostPrimeABronze',
    name: 'Lith F1 Intact',
    base: 'Lith F1',
    era: 'Lith',
    refinement: 'Intact',
    vaulted: true,
    marketSlug: 'lith_f1_relic',
    rewards: [
      { id: '/Lotus/Types/Recipes/WarframeRecipes/FrostPrimeBlueprint', name: 'Frost Prime Blueprint', chance: 2, ducats: 100, marketSlug: 'frost_prime_blueprint' },
      { id: '/Lotus/Types/Recipes/Weapons/BratonPrimeStock', name: 'Braton Prime Stock', chance: 22, ducats: 15, marketSlug: 'braton_prime_stock' },
      { id: '/Lotus/Types/Recipes/Components/FormaBlueprint', name: 'Forma Blueprint', chance: 76, ducats: null },
    ],
  },
  {
    id: '/Lotus/Types/Game/Projections/T1VoidProjectionFrostPrimeAPlatinum',
    name: 'Lith F1 Radiant',
    base: 'Lith F1',
    era: 'Lith',
    refinement: 'Radiant',
    vaulted: true,
    marketSlug: 'lith_f1_relic',
    rewards: [
      { id: '/Lotus/Types/Recipes/WarframeRecipes/FrostPrimeBlueprint', name: 'Frost Prime Blueprint', chance: 10, ducats: 100, marketSlug: 'frost_prime_blueprint' },
      { id: '/Lotus/Types/Recipes/Weapons/BratonPrimeStock', name: 'Braton Prime Stock', chance: 40, ducats: 15, marketSlug: 'braton_prime_stock' },
      { id: '/Lotus/Types/Recipes/Components/FormaBlueprint', name: 'Forma Blueprint', chance: 50, ducats: null },
    ],
  },
];

// Clean distinct-reward relic for exact closed-form E[max(X1..X4)] verification
const EXACT_RELICS: Relic[] = [
  {
    id: '/Lotus/Types/Game/Projections/T4VoidProjectionExactBronze',
    name: 'Axi T1 Intact',
    base: 'Axi T1',
    era: 'Axi',
    refinement: 'Intact',
    vaulted: true,
    marketSlug: 'axi_t1_relic',
    rewards: [
      { id: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeBlueprint', name: 'Ember Prime Blueprint', chance: 2, ducats: 100, marketSlug: 'ember_prime_blueprint' },
      { id: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeSystemsBlueprint', name: 'Ember Prime Systems Blueprint', chance: 22, ducats: 45, marketSlug: 'ember_prime_systems_blueprint' },
      { id: '/Lotus/Types/Recipes/Components/FormaBlueprint', name: 'Forma Blueprint', chance: 76, ducats: null },
    ],
  },
  {
    id: '/Lotus/Types/Game/Projections/T4VoidProjectionExactPlatinum',
    name: 'Axi T1 Radiant',
    base: 'Axi T1',
    era: 'Axi',
    refinement: 'Radiant',
    vaulted: true,
    marketSlug: 'axi_t1_relic',
    rewards: [
      { id: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeBlueprint', name: 'Ember Prime Blueprint', chance: 10, ducats: 100, marketSlug: 'ember_prime_blueprint' },
      { id: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeSystemsBlueprint', name: 'Ember Prime Systems Blueprint', chance: 40, ducats: 45, marketSlug: 'ember_prime_systems_blueprint' },
      { id: '/Lotus/Types/Recipes/Components/FormaBlueprint', name: 'Forma Blueprint', chance: 50, ducats: null },
    ],
  },
];

const PLANNER_MODS: PlannerMod[] = [
  {
    id: '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod',
    category: 'Primary',
    rarity: 'Uncommon',
    maximumRank: 10,
    rarityMultiplier: 2,
    upgradeSupported: true,
    hidden: false,
    description: '+165% Damage',
    levels: [],
    sources: [{ location: 'Earth / Coba', chance: 12.5 }],
  },
  {
    id: '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds',
    category: 'Primary',
    rarity: 'Legendary',
    maximumRank: 10,
    rarityMultiplier: 4,
    upgradeSupported: true,
    hidden: false,
    description: '+165% Cold',
    levels: [],
    sources: [{ location: 'Baro Ki’Teer', chance: null }],
  },
];

const DEMAND_CATALOG: DemandCatalog = {
  ids: [RAW_ORE_ID, RAW_GEM_ID, REFINED_ORE_ID],
  resourceIds: [RAW_ORE_ID, RAW_GEM_ID, REFINED_ORE_ID],
  blueprintIds: [REFINED_BP_ID],
  goalIds: [ZAW_WEAPON_ID],
  recipes: {
    [ZAW_WEAPON_ID]: {
      output: 1,
      credits: 15000,
      parts: [
        { itemId: REFINED_ORE_ID, quantity: 20 },
        { itemId: RAW_GEM_ID, quantity: 5 },
      ],
    },
    [REFINED_ORE_ID]: {
      output: 20,
      credits: 1000,
      parts: [
        { itemId: REFINED_BP_ID, quantity: 1, reusable: true },
        { itemId: RAW_ORE_ID, quantity: 20 },
      ],
    },
  },
};

const RIVEN_CATALOG: RivenCatalog = {
  weapons: [
    {
      id: '/Lotus/Weapons/Tenno/Rifle/Torid',
      slug: 'torid',
      name: 'Torid',
      category: 'rifle',
      omegaAtt: 1.3,
      goodRolls: {
        goodAttrs: [
          {
            mandatory: ['critical_damage'],
            optional: ['multishot', 'critical_chance'],
          },
        ],
        acceptedBadAttrs: ['zoom', 'impact_damage'],
      },
    },
  ],
  attributes: [
    { slug: 'critical_damage', name: 'Critical Damage', displayUnit: '%' },
    { slug: 'multishot', name: 'Multishot', displayUnit: '%' },
    { slug: 'zoom', name: 'Zoom', displayUnit: '%' },
  ],
};

const RIVENS: Riven[] = [
  {
    id: 'riven-torid-god',
    name: 'Torid Crita-satitis',
    weaponSlug: 'torid',
    weaponName: 'Torid',
    category: 'rifle',
    rank: 8,
    maxRank: 8,
    masteryLevel: 12,
    rerolls: 45,
    polarity: 'madurai',
    veiled: false,
    tradeable: true,
    attributes: [
      { slug: 'critical_damage', name: 'Critical Damage', value: 145.2, positive: true, rollQuality: 0.92 },
      { slug: 'multishot', name: 'Multishot', value: 112.8, positive: true, rollQuality: 0.88 },
      { slug: 'zoom', name: 'Zoom', value: 55.0, positive: false, rollQuality: 0.85 },
    ],
  },
  {
    id: 'riven-veiled-rifle',
    name: 'Rifle Riven Mod',
    category: 'rifle',
    rank: 0,
    maxRank: 8,
    masteryLevel: 0,
    rerolls: 0,
    polarity: 'vazarin',
    veiled: true,
    tradeable: true,
    attributes: [],
    challenge: {
      id: 'ch-1',
      group: 'stealth',
      description: 'Complete an Exterminate mission with level 30+ enemies without being detected',
      progress: 0,
      required: 1,
    },
  },
];

function makeFullContext(overrides: Partial<AssistantContext> = {}): AssistantContext {
  const world: WorldStatus = {
    ...emptyWorld(),
    updatedAt: NOW_ISO,
    stale: false,
    cycles: [
      {
        id: 'cetus',
        name: 'Plains of Eidolon',
        state: 'night',
        nextState: 'day',
        expiry: new Date(NOW_MS + 20 * 60_000).toISOString(),
      },
    ],
    primeVaultTraders: [
      {
        Activation: { $date: { $numberLong: String(NOW_MS - 3600_000) } },
        Expiry: { $date: { $numberLong: String(NOW_MS + 5 * 86_400_000) } },
        Node: 'TradeHUB1',
        Completed: false,
        Manifest: [
          { ItemType: '/Lotus/StoreItems/Types/Game/Projections/T4VoidProjectionEmberPrimeABronze', RegularPrice: 1 },
          { ItemType: '/Lotus/StoreItems/Powersuits/Ember/EmberPrime', PrimePrice: 3 },
        ],
        EvergreenManifest: [
          { ItemType: '/Lotus/StoreItems/Types/Game/Projections/T1VoidProjectionFrostPrimeABronze', RegularPrice: 1 },
        ],
      },
    ],
    voidTraders: [
      {
        Activation: { $date: { $numberLong: String(NOW_MS - 3600_000) } },
        Expiry: { $date: { $numberLong: String(NOW_MS + 24 * 3600_000) } },
        Node: 'Larunda Relay (Mercury)',
        Manifest: [
          { ItemType: '/Lotus/StoreItems/Upgrades/Mods/Rifle/PrimedCryoRounds', PrimePrice: 350, RegularPrice: 110000 },
          { ItemType: '/Lotus/StoreItems/Weapons/VoidTrader/PrismaSkana', PrimePrice: 510, RegularPrice: 175000 },
        ],
      },
    ],
  };

  return {
    catalog: CATALOG,
    relics: RELICS,
    plannerMods: PLANNER_MODS,
    demandCatalog: DEMAND_CATALOG,
    rivenCatalog: RIVEN_CATALOG,
    vendorCatalog: [
      { id: '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds', name: 'Primed Cryo Rounds', zh: '低温弹头 Prime', image: '', category: 'mod' },
      { id: '/Lotus/Weapons/VoidTrader/PrismaSkana', name: 'Prisma Skana', zh: '棱晶 空刃', image: '', category: 'melee' },
    ],
    tradableSlugs: {
      '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeBlueprint': 'ember_prime_blueprint',
      '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeSystemsBlueprint': 'ember_prime_systems_blueprint',
      '/Lotus/Types/Recipes/WarframeRecipes/FrostPrimeBlueprint': 'frost_prime_blueprint',
      '/Lotus/Types/Recipes/Weapons/BratonPrimeStock': 'braton_prime_stock',
      '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds': 'primed_cryo_rounds',
      '/Lotus/Weapons/VoidTrader/PrismaSkana': 'prisma_skana',
      '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod': 'serration',
    },
    marketPrices: {
      ember_prime_blueprint: 100,
      ember_prime_systems_blueprint: 30,
      frost_prime_blueprint: 20,
      braton_prime_stock: 4,
      axi_e1_relic: 15,
      lith_f1_relic: 25,
      primed_cryo_rounds: 90,
      prisma_skana: 75,
      serration: 8,
    },
    masterySources: {
      items: {
        '/Lotus/Powersuits/Ember/EmberPrime': {
          parts: [
            { itemId: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeBlueprint' },
            { itemId: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeSystemsBlueprint' },
          ],
        },
        '/Lotus/Powersuits/Frost/FrostPrime': {
          parts: [{ itemId: '/Lotus/Types/Recipes/WarframeRecipes/FrostPrimeBlueprint' }],
        },
      },
      marketSlugs: {},
    },
    inventory: {
      complete: true,
      masteryRank: 20,
      credits: 2_000_000,
      playerProfile: { platinum: 500, endo: 25_000, ducats: 900 },
      masteryAccount: { totalXp: 1_000_000, ranksComplete: true },
      favorites: ['/Lotus/Powersuits/Ember/EmberPrime', ZAW_WEAPON_ID, '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds'],
      ranks: {
        '/Lotus/Powersuits/Ember/EmberPrime': 0,
        '/Lotus/Powersuits/Frost/FrostPrime': 30,
      },
      counts: {
        [AYA_ITEM_ID]: 12,
        [VOID_TRACES_ITEM_ID]: 550,
        [stelaId]: 250,
        [shardId('red')]: 4,
        [shardId('red', true)]: 1,
        [shardId('yellow')]: 2,
        [shardId('blue')]: 2,
        [RAW_ORE_ID]: 5,
        [RAW_GEM_ID]: 1,
        '/Lotus/Types/Game/Projections/T4VoidProjectionEmberPrimeABronze': 2,
      },
      pending: {
        '/Lotus/Weapons/Tenno/Rifle/BratonPrime': 1,
      },
      upgradeCountsByRank: {
        '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod': { 0: 51, 10: 1 },
        '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds': { 5: 1 },
      },
      looseUnrankedMods: {
        '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod': 51,
      },
      archonShardFrames: [
        {
          itemId: '/Lotus/Powersuits/Ember/EmberPrime',
          instanceId: 'ember-1',
          slots: [
            { color: 'ACC_RED_MYTHIC', upgradeType: 'ACC_RED_ABILITY_STRENGTH' },
            { color: 'ACC_YELLOW', upgradeType: 'ACC_YELLOW_CASTING_SPEED' },
            null,
            null,
            null,
          ],
        },
      ],
      rivens: RIVENS,
    },
    world,
    todos: [
      createTodoItem(
        {
          id: 'todo-eidolon',
          title: '夜灵三傻 3 轮',
          category: 'eidolon',
          target: 3,
          trigger: { kind: 'cycle', cycleId: 'cetus', targetState: 'night' },
        },
        0,
        NOW_ISO,
      ),
    ],
    ledger: {
      data: {
        trades: [
          {
            id: 'tr-1',
            ts: '2026-11-29T10:00:00.000Z',
            itemId: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeBlueprint',
            name: 'Ember Prime Blueprint',
            side: 'sale',
            quantity: 1,
            platinum: 105,
            partner: 'BuyerA',
            category: 'component',
          },
          {
            id: 'tr-2',
            ts: '2026-11-28T09:00:00.000Z',
            itemId: '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds',
            name: 'Primed Cryo Rounds',
            side: 'purchase',
            quantity: 1,
            platinum: 45,
            partner: 'SellerB',
            category: 'mod',
          },
        ],
      },
      stats: {
        revenue: 105,
        expenses: 45,
        netFlow: 60,
        count: 2,
        items: [
          {
            itemId: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeBlueprint',
            name: 'Ember Prime Blueprint',
            bought: 0,
            sold: 1,
            spent: 0,
            received: 105,
          },
          {
            itemId: '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds',
            name: 'Primed Cryo Rounds',
            bought: 1,
            sold: 0,
            spent: 45,
            received: 0,
          },
        ],
      },
    },
    defaultLang: 'zh',
    ...overrides,
  };
}

test('Canonical 6-primitive tool surface: ASSISTANT_TOOL_DEFINITIONS exposes exactly 6 tools', () => {
  assert.equal(ASSISTANT_TOOL_DEFINITIONS.length, 6);
  assert.deepEqual(
    ASSISTANT_TOOL_DEFINITIONS.map(t => t.name),
    [...CANONICAL_ASSISTANT_TOOL_NAMES],
  );
  assert.deepEqual([...CANONICAL_ASSISTANT_TOOL_NAMES], [
    'query_data',
    'run_planner',
    'market_read',
    'propose_market_orders',
    'app_action',
    'resolve_wiki',
  ]);
  assert.equal(QUERY_DATA_DATASETS.length, 15);
  assert.equal(PLANNER_DOMAINS.length, 8);
});

test('query_data covers all 15 datasets with accurate filtering and enrichment', () => {
  const ctx = makeFullContext();

  // 1. schema
  const schema = queryAssistantData(ctx, { dataset: 'schema', now: NOW_MS });
  assert.equal(schema.dataset, 'schema');
  assert.equal(schema.datasets.length, 15);
  assert.equal(schema.planners.length, 8);

  // 2. catalog (list + detail)
  const catList = queryAssistantData(ctx, {
    dataset: 'catalog',
    queries: ['Ember'],
    where: { favoriteOnly: true },
  });
  assert.equal(catList.dataset, 'catalog');
  assert.equal(catList.mode, 'list');
  if (catList.mode === 'list') {
    assert.equal(catList.items.length, 1);
    assert.equal(catList.items[0].id, '/Lotus/Powersuits/Ember/EmberPrime');
  }

  const catDetail = queryAssistantData(ctx, {
    dataset: 'catalog',
    queries: ['Ember Prime'],
    detail: true,
  });
  assert.equal(catDetail.dataset, 'catalog');
  assert.equal(catDetail.mode, 'detail');
  if (catDetail.mode === 'detail') {
    assert.equal(catDetail.detail.found, true);
    assert.equal(catDetail.detail.item?.id, '/Lotus/Powersuits/Ember/EmberPrime');
  }

  // 3. inventory (including Aya, Void Traces, Stela)
  const inv = queryAssistantData(ctx, { dataset: 'inventory', now: NOW_MS });
  assert.equal(inv.dataset, 'inventory');
  assert.equal(inv.balances.platinum, 500);
  assert.equal(inv.balances.aya, 12);
  assert.equal(inv.balances.voidTraces, 550);
  assert.equal(inv.balances.stela, 250);
  assert.equal(inv.pendingCrafts.length, 1);

  // 4. world
  const world = queryAssistantData(ctx, { dataset: 'world', now: NOW_MS });
  assert.equal(world.dataset, 'world');
  assert.equal(world.resurgenceSummary.active, true);
  assert.equal(world.resurgenceSummary.ayaRelicCount, 2);

  // 5. resurgence
  const res = queryAssistantData(ctx, { dataset: 'resurgence', now: NOW_MS });
  assert.equal(res.dataset, 'resurgence');
  assert.equal(res.active, true);
  assert.equal(res.playerBudget.aya, 12);
  assert.equal(res.playerBudget.voidTraces, 550);
  assert.equal(res.playerBudget.maxRefinableRadiants, 5);
  assert.equal(res.relicOffersCount, 2);

  // 6. baro
  const baro = queryAssistantData(ctx, { dataset: 'baro', now: NOW_MS });
  assert.equal(baro.dataset, 'baro');
  assert.equal(baro.present, true);
  assert.equal(baro.totalOffers, 2);
  assert.equal(baro.items[0].itemId, '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds');
  assert.equal(baro.items[0].platPer100Ducats, 25.71);

  // 7. relics (list & target_lookup)
  const relicsList = queryAssistantData(ctx, {
    dataset: 'relics',
    where: { era: 'Axi', ownedOnly: true },
  });
  assert.equal(relicsList.dataset, 'relics');
  assert.equal(relicsList.mode, 'list');
  if (relicsList.mode === 'list') {
    assert.equal(relicsList.relics.length, 1);
    assert.equal(relicsList.relics[0].base, 'Axi E1');
    assert.equal(relicsList.relics[0].ownedTotal, 2);
  }

  const relicsTarget = queryAssistantData(ctx, {
    dataset: 'relics',
    itemId: '/Lotus/Powersuits/Ember/EmberPrime',
  });
  assert.equal(relicsTarget.dataset, 'relics');
  assert.equal(relicsTarget.mode, 'target_lookup');
  if (relicsTarget.mode === 'target_lookup') {
    assert.equal(relicsTarget.plan.targetRelics[0].base, 'Axi E1');
  }

  // 8. prices
  const prices = queryAssistantData(ctx, {
    dataset: 'prices',
    where: { minPrice: 80 },
  });
  assert.equal(prices.dataset, 'prices');
  assert.equal(prices.items[0].price, 100);

  // 9. rivens (disposition + goodRolls grade)
  const rivens = queryAssistantData(ctx, { dataset: 'rivens', where: { veiled: false } });
  assert.equal(rivens.dataset, 'rivens');
  assert.equal(rivens.available, true);
  assert.equal(rivens.totalCount, 2);
  assert.equal(rivens.veiledCount, 1);
  assert.equal(rivens.rivens.length, 1);
  assert.equal(rivens.rivens[0].weaponSlug, 'torid');
  assert.equal(rivens.rivens[0].disposition, 1.3);
  assert.equal(rivens.rivens[0].grade, 'Perfect');
  assert.equal(rivens.rivens[0].gradeZh, '完美');
  assert.ok(rivens.rivens[0].goodRollsHint?.acceptedBadAttrs.includes('zoom'));

  // 10. shards (fusion capacities + Warframe filter)
  const shards = queryAssistantData(ctx, { dataset: 'shards', queries: ['Ember'] });
  assert.equal(shards.dataset, 'shards');
  assert.equal(shards.rosterKnown, true);
  assert.equal(shards.stela, 250);
  const redColor = shards.colors.find(c => c.key === 'red');
  assert.equal(redColor?.available, 4);
  assert.equal(redColor?.equippedTau, 1);
  const ascentRed = shards.fusionCapacities.find(r => r.id === 'ascent-red');
  assert.equal(ascentRed?.capacity, 1); // 4 red shards & 250 stela -> floor(4/3) = 1
  assert.equal(shards.frames.length, 1);
  assert.equal(shards.frames[0].equipped, 2);
  assert.equal(shards.frames[0].tauforged, 1);

  // 11. mods
  const mods = queryAssistantData(ctx, { dataset: 'mods', where: { status: 'unmaxed' } });
  assert.equal(mods.dataset, 'mods');
  assert.equal(mods.inventoryKnown, true);
  assert.equal(mods.mods.length, 1);
  assert.equal(mods.mods[0].id, '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds');
  assert.equal(mods.mods[0].highestRank, 5);

  // 12. ledger
  const ledger = queryAssistantData(ctx, { dataset: 'ledger' });
  assert.equal(ledger.dataset, 'ledger');
  assert.equal(ledger.available, true);
  assert.equal(ledger.summary.revenue, 105);
  assert.equal(ledger.summary.expenses, 45);
  assert.equal(ledger.summary.netFlow, 60);
  assert.equal(ledger.topProfitableItems[0].netProfit, 105);
  assert.equal(ledger.recentTrades.length, 2);

  // 13. todos
  const todos = queryAssistantData(ctx, { dataset: 'todos', where: { status: 'ready' }, now: NOW_MS });
  assert.equal(todos.dataset, 'todos');
  assert.equal(todos.result.readyNowCount, 1);
  assert.equal(todos.result.items[0].todo.id, 'todo-eidolon');
});

test('run_planner(aya_exchange): exact E[max(X1..X4)] 4-man Radshare math, direct sell comparison, traces cap & graceful inactive', () => {
  // Exact closed-form verification on Axi T1 Radiant:
  // Rewards: 0p (50%), 30p (40%), 100p (10%)
  // CDF F = [0.5, 0.9, 1.0]
  // E[X] = 0*0.5 + 30*0.4 + 100*0.1 = 22.00
  // E[max(X1..X4)] = 0*(0.5^4 - 0) + 30*(0.9^4 - 0.5^4) + 100*(1^4 - 0.9^4)
  //                = 30*(0.6561 - 0.0625) + 100*(1 - 0.6561)
  //                = 30*0.5936 + 100*0.3439 = 17.808 + 34.39 = 52.198 -> 52.20
  const exactRadshare = computeExpectedMaxRewardValue(
    [
      { chance: 10, value: 100 },
      { chance: 40, value: 30 },
      { chance: 50, value: 0 },
    ],
    4,
  );
  assert.equal(Math.round(exactRadshare * 100) / 100, 52.2);

  const exactCtx = makeFullContext({
    relics: EXACT_RELICS,
    world: {
      ...emptyWorld(),
      primeVaultTraders: [
        {
          Activation: { $date: { $numberLong: String(NOW_MS - 1000) } },
          Expiry: { $date: { $numberLong: String(NOW_MS + 86_400_000) } },
          Node: 'TradeHUB1',
          Completed: false,
          Manifest: [
            { ItemType: '/Lotus/StoreItems/Types/Game/Projections/T4VoidProjectionExactBronze', RegularPrice: 1 },
          ],
        },
      ],
    },
  });

  const exactPlan = planAyaExchange(exactCtx, { now: NOW_MS });
  assert.equal(exactPlan.active, true);
  assert.equal(exactPlan.recommendedRelics.length, 1);
  const t1 = exactPlan.recommendedRelics[0];
  assert.equal(t1.radiantSoloPlatPerAya, 22);
  assert.equal(t1.radiantRadsharePlatPerAya, 52.2);
  // Intact: 0p (76%), 30p (22%), 100p (2%)
  // E[X_intact] = 30*0.22 + 100*0.02 = 8.60
  // E[max4_intact] = 30*(0.98^4 - 0.76^4) + 100*(1 - 0.98^4)
  //                = 30*(0.92236816 - 0.33362176) + 100*(0.07763184) = 17.662392 + 7.763184 = 25.425576 -> 25.43
  assert.equal(t1.intactSoloPlatPerAya, 8.6);
  assert.equal(t1.intact4ManPlatPerAya, 25.43);

  // Full context: Axi E1 (radshare wins) vs Lith F1 (direct_sell wins @ 25p)
  const ctx = makeFullContext();
  const plan = runAssistantPlanner(ctx, { domain: 'aya_exchange', now: NOW_MS });
  assert.equal(plan.domain, 'aya_exchange');
  assert.equal(plan.result.active, true);
  assert.equal(plan.result.totalAya, 12);
  assert.equal(plan.result.voidTraces, 550);
  assert.equal(plan.result.maxRefinableRadiants, 5);
  assert.equal(plan.result.maxRelicsAffordable, 12);
  assert.equal(plan.result.recommendedRelics.length, 2);

  const top = plan.result.recommendedRelics[0];
  const second = plan.result.recommendedRelics[1];
  assert.equal(top.relicBase, 'Axi E1');
  assert.equal(top.bestStrategy, 'radshare');
  assert.ok(top.radiantRadsharePlatPerAya > top.intact4ManPlatPerAya);
  assert.ok(top.missingFavoriteParts.length >= 1); // Ember Prime is favorited & unowned
  assert.ok(top.unmasteredPrimeParts.length >= 1);

  assert.equal(second.relicBase, 'Lith F1');
  assert.equal(second.bestStrategy, 'direct_sell');
  assert.equal(second.directRelicSellPlatPerAya, 25);

  // Refinable-now estimate respects Void Traces cap (5 radiants + 7 non-refined)
  assert.ok(
    plan.result.bestTotalEstimatedPlatinum !== null &&
      plan.result.refinableNowEstimatedPlatinum !== null &&
      plan.result.refinableNowEstimatedPlatinum < plan.result.bestTotalEstimatedPlatinum,
  );

  // No active resurgence -> graceful inactive response
  const inactive = planAyaExchange(
    makeFullContext({ world: { ...emptyWorld(), primeVaultTraders: [] } }),
    { now: NOW_MS },
  );
  assert.equal(inactive.active, false);
  assert.equal(inactive.recommendedRelics.length, 0);
  assert.equal(inactive.totalAya, 12);
});

test('run_planner covers baro_value, mining, mods_endo, farming, mastery, relics, and inventory_value', () => {
  const ctx = makeFullContext();

  // baro_value
  const baro = runAssistantPlanner(ctx, { domain: 'baro_value', now: NOW_MS });
  assert.equal(baro.domain, 'baro_value');
  assert.equal(baro.result.present, true);
  assert.equal(baro.result.ducatsBalance, 900);
  assert.equal(baro.result.bestValueItems[0].itemId, '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds');
  assert.equal(baro.result.bestValueItems[0].affordable, true);

  // mining
  const mining = runAssistantPlanner(ctx, { domain: 'mining', mode: 'favorites' });
  assert.equal(mining.domain, 'mining');
  assert.equal(mining.result.available, true);
  assert.equal(mining.result.scope, 'favorites');
  assert.ok(mining.result.topMissingMinerals.some(m => m.itemId === RAW_ORE_ID && m.missing === 15));
  assert.ok(mining.result.topMissingMinerals.some(m => m.itemId === RAW_GEM_ID && m.drillTier === 'sunpoint'));
  assert.ok(mining.result.missingBlueprints.some(bp => bp.blueprintId === REFINED_BP_ID));

  // mods_endo
  const modsEndo = runAssistantPlanner(ctx, {
    domain: 'mods_endo',
    mode: 'both',
    keepDuplicates: 1,
    protectFavorites: true,
  });
  assert.equal(modsEndo.domain, 'mods_endo');
  assert.equal(modsEndo.result.available, true);
  assert.equal(modsEndo.result.upgradePlan?.totalGoals, 1); // Primed Cryo Rounds (favorited)
  assert.ok((modsEndo.result.upgradePlan?.totalEndoNeeded ?? 0) > 0);
  assert.equal(modsEndo.result.dissolvePlan?.inventoryAvailable, true);
  // Serration has 51 loose unranked + 1 R10 (owned=52); keep=1 already covered by R10 -> 51 dissolvable * 10 Endo = 510 Endo
  assert.equal(modsEndo.result.dissolvePlan?.totalDissolvableDuplicates, 51);
  assert.equal(modsEndo.result.dissolvePlan?.totalRecoverableEndo, 510);

  // farming, mastery, relics, inventory_value
  const farming = runAssistantPlanner(ctx, { domain: 'farming', itemIds: [ZAW_WEAPON_ID] });
  assert.equal(farming.domain, 'farming');
  assert.equal(farming.result.goals.length, 1);

  const mastery = runAssistantPlanner(ctx, { domain: 'mastery', mode: 'all', limit: 5 });
  assert.equal(mastery.domain, 'mastery');
  assert.equal(mastery.result.masteryRank, 20);

  const relics = runAssistantPlanner(ctx, { domain: 'relics', targetQuery: 'Ember Prime' });
  assert.equal(relics.domain, 'relics');
  assert.equal(relics.result.workflow, 'target_lookup');

  const invVal = runAssistantPlanner(ctx, { domain: 'inventory_value', mode: 'overview' });
  assert.equal(invVal.domain, 'inventory_value');
  assert.equal(invVal.result.balances.platinum, 500);
});

test('executeAssistantTool routes all 6 canonical primitives cleanly and extracts rich cards including aya_exchange', async () => {
  const ctx = makeFullContext();
  const wfmItems: WfmItemRecord[] = [
    {
      id: 'wfm-ember-bp',
      slug: 'ember_prime_blueprint',
      gameRef: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeBlueprint',
      i18n: { en: { name: 'Ember Prime Blueprint' }, 'zh-hans': { name: 'Ember Prime 蓝图' } },
    },
  ];
  const session: WfmSessionInfo = {
    connected: true,
    verified: true,
    accountId: 'self-1',
    ingameName: 'TennoPilot',
    platform: 'pc',
    status: 'ingame',
  };
  const myOrders: WfmOrderRecord[] = [
    { id: 'ord-1', itemId: 'wfm-ember-bp', type: 'sell', platinum: 120, quantity: 1, visible: true },
  ];
  const marketProvider: AssistantMarketProvider = {
    getSession: async () => session,
    getItems: async () => wfmItems,
    getBook: async () => [
      {
        id: 'b-1',
        itemId: 'wfm-ember-bp',
        type: 'sell',
        platinum: 100,
        quantity: 2,
        visible: true,
        user: { id: 'other-1', ingameName: 'SellerX', status: 'ingame', locale: 'en' },
      },
    ],
    getMyOrders: async () => myOrders,
  };

  // 1. query_data
  const qRes = await executeAssistantTool(ctx, 'query_data', {
    dataset: 'catalog',
    itemId: '/Lotus/Powersuits/Ember/EmberPrime',
  });
  assert.equal(qRes.ok, true);

  // 2. run_planner (aya_exchange)
  const pRes = await executeAssistantTool(ctx, 'run_planner', {
    domain: 'aya_exchange',
    now: NOW_MS,
  });
  assert.equal(pRes.ok, true);

  // 3. market_read
  const mBookRes = await executeAssistantTool(
    ctx,
    'market_read',
    { kind: 'book', slug: 'ember_prime_blueprint' },
    { market: marketProvider },
  );
  assert.equal(mBookRes.ok, true);

  // 4. propose_market_orders
  const mPlanRes = await executeAssistantTool(
    ctx,
    'propose_market_orders',
    { operations: [{ kind: 'update', orderId: 'ord-1', platinum: 99 }] },
    { market: marketProvider },
  );
  assert.equal(mPlanRes.ok, true);

  // 5. app_action
  let navigatedPage = '';
  const actRes = await executeAssistantTool(
    ctx,
    'app_action',
    { kind: 'navigate', page: 'relic' },
    { navigateApp: t => { navigatedPage = t.page; } },
  );
  assert.equal(actRes.ok, true);
  assert.equal(navigatedPage, 'relic');

  // 6. resolve_wiki
  const wikiRes = await executeAssistantTool(ctx, 'resolve_wiki', {
    itemId: '/Lotus/Powersuits/Ember/EmberPrime',
    lang: 'zh',
  });
  assert.equal(wikiRes.ok, true);

  // Invalid / legacy tool names are rejected cleanly
  const badTool = await executeAssistantTool(ctx, 'search_items', { queries: ['Ember'] });
  assert.equal(badTool.ok, false);

  // Extract rich cards from all 6 primitives
  const cards = extractAssistantCardsFromToolResults([
    { tool: 'query_data', result: qRes },
    { tool: 'run_planner', result: pRes },
    { tool: 'market_read', result: mBookRes },
    { tool: 'propose_market_orders', result: mPlanRes },
    { tool: 'app_action', result: actRes },
    { tool: 'resolve_wiki', result: wikiRes },
  ]);
  assert.equal(cards.some(c => c.kind === 'item_inspect'), true);
  assert.equal(cards.some(c => c.kind === 'aya_exchange'), true);
  assert.equal(cards.some(c => c.kind === 'market_book'), true);
  assert.equal(cards.some(c => c.kind === 'market_plan'), true);
  assert.equal(cards.some(c => c.kind === 'action_notice'), true);
  assert.equal(cards.some(c => c.kind === 'wiki'), true);
});

test('query_data(foundry, vendors, ledger date-range) exposes timers, weekly vendors, and filtered P&L', () => {
  const ctx = makeFullContext();
  const manyPendingEntries = Array.from({ length: 18 }, (_, idx) => ({
    itemType: `/Lotus/Types/Recipes/TestItem${idx}`,
    completionAt:
      idx === 0
        ? new Date(NOW_MS - 60_000).toISOString()
        : new Date(NOW_MS + (idx + 1) * 3_600_000).toISOString(),
  }));

  const richCtx: AssistantContext = {
    ...ctx,
    inventory: {
      ...ctx.inventory!,
      pendingEntries: manyPendingEntries,
      vendors: [
        {
          id: 'teshin',
          capturedAt: NOW_ISO,
          expiry: new Date(NOW_MS + 3 * 86_400_000).toISOString(),
          error: null,
          offers: [
            {
              itemId: '/Lotus/Types/Recipes/Components/FormaBlueprint',
              expiry: new Date(NOW_MS + 3 * 86_400_000).toISOString(),
              quantity: 3,
              prices: [{ itemId: '/Lotus/Types/Items/MiscItems/SteelEssence', quantity: 75 }],
              purchaseLimit: 1,
              element: null,
              bonusPercent: null,
            },
          ],
        },
        {
          id: 'acrithis',
          capturedAt: NOW_ISO,
          expiry: new Date(NOW_MS + 3 * 86_400_000).toISOString(),
          error: null,
          offers: [],
        },
      ],
      activity: {
        capturedAt: NOW_ISO,
        recentVendorPurchases: [
          {
            vendorType: 'Bird3VendorManifest',
            itemId: '/Lotus/Types/Items/MiscItems/TauShard',
            numPurchased: 1,
            expiry: new Date(NOW_MS + 2 * 86_400_000).toISOString(),
          },
        ],
      },
    },
    ledger: {
      data: {
        trades: [
          {
            id: 't-new-sale',
            ts: new Date(NOW_MS - 2 * 86_400_000).toISOString(),
            itemId: '/Lotus/Types/Recipes/WarframeRecipes/EmberPrimeBlueprint',
            name: 'Ember Prime Blueprint',
            side: 'sale',
            quantity: 1,
            platinum: 120,
            partner: 'BuyerA',
            category: 'Warframes',
          },
          {
            id: 't-mid-buy',
            ts: new Date(NOW_MS - 10 * 86_400_000).toISOString(),
            itemId: '/Lotus/Upgrades/Mods/Rifle/PrimedCryoRounds',
            name: 'Primed Cryo Rounds',
            side: 'purchase',
            quantity: 1,
            platinum: 40,
            partner: 'SellerB',
            category: 'Mods',
          },
          {
            id: 't-old-sale',
            ts: new Date(NOW_MS - 45 * 86_400_000).toISOString(),
            itemId: '/Lotus/Weapons/Tenno/Rifle/BratonPrime',
            name: 'Braton Prime',
            side: 'sale',
            quantity: 1,
            platinum: 60,
            partner: 'BuyerC',
            category: 'Primary',
          },
        ],
      },
      stats: {
        revenue: 180,
        expenses: 40,
        netFlow: 140,
        count: 3,
        items: [],
      },
    },
  };

  // Foundry: no 15-item timeless truncation, exposes claimable + crafting timers
  const invRes = queryAssistantData(richCtx, { dataset: 'inventory', now: NOW_MS });
  assert.equal(invRes.dataset, 'inventory');
  if (invRes.dataset === 'inventory') {
    assert.equal(invRes.pendingCrafts.length, 18);
    assert.equal(invRes.pendingCrafts[0].phase, 'claimable');
    assert.equal(invRes.pendingCrafts[1].phase, 'crafting');
    assert.ok(invRes.pendingCrafts[1].remainingMs && invRes.pendingCrafts[1].remainingMs > 0);
  }

  const foundryRes = queryAssistantData(richCtx, { dataset: 'foundry', now: NOW_MS });
  assert.equal(foundryRes.dataset, 'foundry');
  if (foundryRes.dataset === 'foundry') {
    assert.equal(foundryRes.hasTimestamps, true);
    assert.equal(foundryRes.totalJobs, 18);
    assert.equal(foundryRes.claimableCount, 1);
    assert.equal(foundryRes.craftingCount, 17);
    assert.equal(foundryRes.jobs.length, 18);
  }

  // Vendors: exposes live vendor snapshots, Steel Path rotation & weekly checklist
  const vendorsRes = queryAssistantData(richCtx, { dataset: 'vendors', now: NOW_MS });
  assert.equal(vendorsRes.dataset, 'vendors');
  if (vendorsRes.dataset === 'vendors') {
    assert.equal(vendorsRes.vendors.length, 2);
    assert.equal(vendorsRes.vendors[0].offers[0].quantity, 3);
    assert.ok(vendorsRes.steelPathWeekly.currentName.length > 0);
    assert.equal(
      vendorsRes.weeklyChecklist.find(w => w.id === 'bird3')?.status,
      '本周已兑换',
    );
  }

  // Ledger date-range filtering
  const ledger7d = queryAssistantData(richCtx, {
    dataset: 'ledger',
    where: { days: 7 },
    now: NOW_MS,
  });
  assert.equal(ledger7d.dataset, 'ledger');
  if (ledger7d.dataset === 'ledger') {
    assert.equal(ledger7d.totalMatchedTrades, 1);
    assert.equal(ledger7d.filteredSummary.revenue, 120);
    assert.equal(ledger7d.filteredSummary.expenses, 0);
    assert.equal(ledger7d.filteredSummary.netFlow, 120);
  }

  const ledgerWindow = queryAssistantData(richCtx, {
    dataset: 'ledger',
    where: {
      since: new Date(NOW_MS - 15 * 86_400_000).toISOString().slice(0, 10),
      until: new Date(NOW_MS - 5 * 86_400_000).toISOString().slice(0, 10),
    },
    limit: 50,
    now: NOW_MS,
  });
  assert.equal(ledgerWindow.dataset, 'ledger');
  if (ledgerWindow.dataset === 'ledger') {
    assert.equal(ledgerWindow.totalMatchedTrades, 1);
    assert.equal(ledgerWindow.recentTrades[0].id, 't-mid-buy');
    assert.equal(ledgerWindow.filteredSummary.expenses, 40);
  }

  // Plural/alias category filters normalize cleanly in catalog & inventory queries
  const pluralFrames = queryAssistantData(richCtx, {
    dataset: 'catalog',
    where: { category: 'Warframes' },
  });
  assert.equal(pluralFrames.dataset, 'catalog');
  if (pluralFrames.dataset === 'catalog' && pluralFrames.mode === 'list') {
    assert.ok(pluralFrames.items.length >= 2);
    assert.ok(pluralFrames.items.every(i => i.category === 'warframe'));
  }

  const pluralResources = queryAssistantData(richCtx, {
    dataset: 'catalog',
    where: { category: 'Resources' },
  });
  assert.equal(pluralResources.dataset, 'catalog');
  if (pluralResources.dataset === 'catalog' && pluralResources.mode === 'list') {
    assert.ok(pluralResources.items.length >= 1);
    assert.ok(pluralResources.items.every(i => i.category === 'resource'));
  }

  const pluralInvMods = queryAssistantData(richCtx, {
    dataset: 'inventory',
    where: { category: 'Mods' },
  });
  assert.equal(pluralInvMods.dataset, 'inventory');
  if (pluralInvMods.dataset === 'inventory') {
    assert.ok(pluralInvMods.items.every(i => i.category === 'mod'));
  }
});
