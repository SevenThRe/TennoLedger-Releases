import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
 buildFoundryCraftIndex,
 estimateCraftProgress,
 formatCraftCountdownClock,
 formatCraftRemaining,
 foundryFilterFacts,
 getComponentCraftBadge,
 getInventoryCraftBadge,
 inventoryFoundryFilterState,
 normalizePendingEntries,
 type CraftItemLike,
} from '../src/pendingFoundryModel.ts';
import { readFoundryCraftProgress } from '../src/settingsModel.ts';

const NOW_MS = Date.parse('2026-12-02T12:00:00Z');
const PAST_ISO = '2026-12-02T11:30:00Z';
const FUTURE_SOON_ISO = '2026-12-02T12:45:00Z';
const FUTURE_HOURS_ISO = '2026-12-02T17:30:00Z';
const FUTURE_DAYS_ISO = '2026-12-05T14:00:00Z';

const items: CraftItemLike[] = [
 {
  id: '/Lotus/Powersuits/Wisp/WispPrime',
  maxRank: 30,
  recipe: {
   parts: [
    {itemId: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint'},
    {itemId: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeChassisComponent'},
    {itemId: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeHelmetComponent'},
    {itemId: '/Lotus/Types/Items/MiscItems/OrokinCell'},
   ],
  },
 },
 {
  id: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeChassisComponent',
  maxRank: 0,
  recipe: {
   parts: [
    {itemId: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeChassisBlueprint'},
    {itemId: '/Lotus/Types/Items/MiscItems/Gallium'},
   ],
  },
 },
 {
  id: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeHelmetComponent',
  maxRank: 0,
  recipe: {
   parts: [
    {itemId: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeHelmetBlueprint'},
   ],
  },
 },
 {
  id: '/Lotus/Powersuits/YinYang/YinYang',
  maxRank: 30,
  recipe: {
   parts: [
    {itemId: '/Lotus/Types/Recipes/WarframeRecipes/AnimaAnimusBlueprint'},
    {itemId: '/Lotus/Types/Recipes/WarframeRecipes/AnimaComponent'},
    {itemId: '/Lotus/Types/Items/MiscItems/Forma'},
   ],
  },
 },
 {
  id: '/Lotus/Types/Recipes/WarframeRecipes/AnimaComponent',
  maxRank: 0,
  recipe: {
   parts: [
    {itemId: '/Lotus/Types/Recipes/WarframeRecipes/AnimaBlueprint'},
    {itemId: '/Lotus/Types/Recipes/WarframeRecipes/AnimaHelmetComponent'},
   ],
  },
 },
 {
  id: '/Lotus/Types/Recipes/WarframeRecipes/AnimaHelmetComponent',
  maxRank: 0,
  recipe: {
   parts: [
    {itemId: '/Lotus/Types/Recipes/WarframeRecipes/AnimaHelmetBlueprint'},
   ],
  },
 },
 {
  id: '/Lotus/Weapons/Tenno/Pistol/Lex',
  maxRank: 30,
  recipe: {
   parts: [{itemId: '/Lotus/Weapons/Tenno/Pistol/LexBlueprint'}],
  },
 },
 {
  id: '/Lotus/Weapons/Tenno/Pistol/Aklex',
  maxRank: 30,
  recipe: {
   parts: [
    {itemId: '/Lotus/Weapons/Tenno/Pistol/AklexBlueprint'},
    {itemId: '/Lotus/Weapons/Tenno/Pistol/Lex'},
   ],
  },
 },
 {
  id: '/Lotus/Powersuits/Excalibur/Excalibur',
  maxRank: 30,
  recipe: {
   parts: [{itemId: '/Lotus/Types/Items/MiscItems/Forma'}],
  },
 },
 {
  id: '/Lotus/Types/Items/MiscItems/Forma',
  maxRank: 0,
  recipe: {
   parts: [{itemId: '/Lotus/Types/Recipes/Components/FormaBlueprint'}],
  },
 },
 {
  id: '/Lotus/Types/Items/Gems/Deimos/DeimosCommonOreAAlloyItem',
  maxRank: 0,
  recipe: {
   parts: [
    {itemId: '/Lotus/Types/Recipes/DeimosRecipes/Prospecting/DeimosCommonOreAAlloyBlueprint'},
   ],
  },
 },
];

test('normalizePendingEntries preserves null for unknown queue and prefers timestamped entries over legacy counts', () => {
 assert.equal(normalizePendingEntries(null), null);
 assert.equal(normalizePendingEntries({}), null);

 const legacy = normalizePendingEntries({
  pendingRecipes: {'/Lotus/Types/Recipes/Components/FormaBlueprint': 2},
 });
 assert.deepEqual(legacy, {
  hasTimestamps: false,
  entries: [
   {itemType: '/Lotus/Types/Recipes/Components/FormaBlueprint', completionAt: null},
   {itemType: '/Lotus/Types/Recipes/Components/FormaBlueprint', completionAt: null},
  ],
 });

 const modern = normalizePendingEntries({
  pendingRecipes: {'/Lotus/Types/Recipes/Components/FormaBlueprint': 2},
  pendingRecipeEntries: [
   {itemType: '/Lotus/Types/Recipes/Components/FormaBlueprint', completionAt: PAST_ISO},
  ],
 });
 assert.equal(modern?.hasTimestamps, true);
 assert.equal(modern?.entries.length, 1);
});

test('buildFoundryCraftIndex resolves blueprints, propagates exclusive parts, and blocks shared/rankable propagation', () => {
 const index = buildFoundryCraftIndex(
  items,
  {
   pendingRecipeEntries: [
    {itemType: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeChassisBlueprint', completionAt: PAST_ISO},
    {itemType: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeHelmetBlueprint', completionAt: FUTURE_HOURS_ISO},
    {itemType: '/Lotus/Types/Recipes/WarframeRecipes/AnimaHelmetBlueprint', completionAt: PAST_ISO},
    {itemType: '/Lotus/Types/Recipes/Components/FormaBlueprint', completionAt: PAST_ISO},
    {itemType: '/Lotus/Weapons/Tenno/Pistol/LexBlueprint', completionAt: PAST_ISO},
    {itemType: '/Lotus/Types/Recipes/DeimosRecipes/Prospecting/DeimosCommonOreAAlloyBlueprint', completionAt: FUTURE_SOON_ISO},
   ],
  },
  NOW_MS,
  {
   pendingRecipeOutputs: {
    '/Lotus/Types/Recipes/Weapons/ExtraWeaponBlueprint': {
     itemId: '/Lotus/Weapons/ExtraWeapon',
     output: 1,
     reusable: false,
    },
   },
  }
 )!;

 assert.equal(index.hasTimestamps, true);
 assert.equal(index.hasTimedCrafting, true);

 // Wisp Prime gets both Chassis (claimable) and Neuroptics (crafting) propagated as exclusive parts.
 const wispFacts = foundryFilterFacts(index, '/Lotus/Powersuits/Wisp/WispPrime');
 assert.deepEqual(wispFacts, {claimable: true, crafting: true});
 const wispStatus = index.byItemId.get('/Lotus/Powersuits/Wisp/WispPrime')!;
 assert.equal(wispStatus.directClaimable, 0);
 assert.equal(wispStatus.partClaimable, 1);
 assert.equal(wispStatus.partCrafting, 1);
 assert.deepEqual(wispStatus.partItemIds.claimable, [
  '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeChassisComponent',
 ]);
 assert.deepEqual(wispStatus.partItemIds.crafting, [
  '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeHelmetComponent',
 ]);

 // Component orb badges reflect direct crafting status of the component item.
 assert.deepEqual(
  getComponentCraftBadge(index, '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeChassisComponent', NOW_MS, false, true),
  {phase: 'claimable', count: 1, remainingText: null}
 );
 assert.deepEqual(
  getComponentCraftBadge(index, '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeHelmetComponent', NOW_MS, true, true),
  {phase: 'crafting', count: 1, remainingText: '5h', completionMs: Date.parse(FUTURE_HOURS_ISO)}
 );

 // Equinox 2-level exclusive chain: AnimaHelmetComponent -> AnimaComponent -> YinYang.
 assert.deepEqual(foundryFilterFacts(index, '/Lotus/Powersuits/YinYang/YinYang'), {
  claimable: true,
  crafting: false,
 });
 assert.deepEqual(
  index.byItemId.get('/Lotus/Powersuits/YinYang/YinYang')!.partItemIds.claimable,
  ['/Lotus/Types/Recipes/WarframeRecipes/AnimaComponent']
 );

 // Forma is shared across multiple recipes -> does NOT propagate to Excalibur.
 assert.deepEqual(foundryFilterFacts(index, '/Lotus/Powersuits/Excalibur/Excalibur'), {
  claimable: false,
  crafting: false,
 });
 // Forma itself shows claimable in Inventory.
 assert.equal(inventoryFoundryFilterState(index, '/Lotus/Types/Items/MiscItems/Forma'), 'claimable');
 assert.deepEqual(
  getInventoryCraftBadge(index, '/Lotus/Types/Items/MiscItems/Forma', NOW_MS, false),
  {phase: 'claimable', count: 1, remainingText: null}
 );

 // Lex is rankable (maxRank: 30) -> does NOT propagate to Aklex, even though Lex only has 1 parent.
 assert.deepEqual(foundryFilterFacts(index, '/Lotus/Weapons/Tenno/Pistol/Aklex'), {
  claimable: false,
  crafting: false,
 });
 assert.deepEqual(foundryFilterFacts(index, '/Lotus/Weapons/Tenno/Pistol/Lex'), {
  claimable: true,
  crafting: false,
 });

 // Inventory raw blueprint card lookup (e.g., WispPrimeChassisBlueprint) works directly via byBlueprintId.
 assert.equal(
  inventoryFoundryFilterState(index, '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeChassisBlueprint'),
  'claimable'
 );
 // Inventory Misc resource (Adramal Alloy) resolves via blueprint -> output.
 assert.equal(
  inventoryFoundryFilterState(index, '/Lotus/Types/Items/Gems/Deimos/DeimosCommonOreAAlloyItem'),
  'crafting'
 );
}
);

test('live time progression flips crafting into claimable without resync and formats remaining durations', () => {
 assert.equal(formatCraftRemaining(Date.parse(PAST_ISO), NOW_MS, false), null);
 assert.equal(formatCraftRemaining(NOW_MS + 20_000, NOW_MS, false), '<1分');
 assert.equal(formatCraftRemaining(NOW_MS + 20_000, NOW_MS, true), '<1m');
 assert.equal(formatCraftRemaining(Date.parse(FUTURE_SOON_ISO), NOW_MS, false), '45分');
 assert.equal(formatCraftRemaining(Date.parse(FUTURE_HOURS_ISO), NOW_MS, false), '5时30分');
 assert.equal(formatCraftRemaining(Date.parse(FUTURE_DAYS_ISO), NOW_MS, true), '3d 2h');
 assert.equal(formatCraftRemaining(Date.parse(FUTURE_DAYS_ISO), NOW_MS, false, true), '3天');

 const snapshot = {
  pendingRecipeEntries: [
   {itemType: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint', completionAt: FUTURE_SOON_ISO},
  ],
 };
 const before = buildFoundryCraftIndex(items, snapshot, NOW_MS)!;
 assert.equal(before.hasTimedCrafting, true);
 assert.deepEqual(foundryFilterFacts(before, '/Lotus/Powersuits/Wisp/WispPrime'), {
  claimable: false,
  crafting: true,
 });

 const after = buildFoundryCraftIndex(items, snapshot, Date.parse(FUTURE_SOON_ISO))!;
 assert.equal(after.hasTimedCrafting, false);
 assert.deepEqual(foundryFilterFacts(after, '/Lotus/Powersuits/Wisp/WispPrime'), {
  claimable: true,
  crafting: false,
 });
});

test('legacy pendingRecipes without timestamps keeps claimable unknown and crafting true', () => {
 const legacyIndex = buildFoundryCraftIndex(
  items,
  {pendingRecipes: {'/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint': 1}},
  NOW_MS
 )!;
 assert.equal(legacyIndex.hasTimestamps, false);
 assert.deepEqual(foundryFilterFacts(legacyIndex, '/Lotus/Powersuits/Wisp/WispPrime'), {
  claimable: null,
  crafting: true,
 });
 assert.equal(inventoryFoundryFilterState(legacyIndex, '/Lotus/Types/Items/MiscItems/Forma'), 'none');
 assert.equal(inventoryFoundryFilterState(legacyIndex, '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint'), null);
});

test('estimateCraftProgress computes exact percentage from recipe seconds and category fallbacks, and readFoundryCraftProgress validates modes', () => {
 assert.equal(readFoundryCraftProgress(null), 'off');
 assert.equal(readFoundryCraftProgress('bar'), 'bar');
 assert.equal(readFoundryCraftProgress('card_fill'), 'card_fill');
 assert.equal(readFoundryCraftProgress('invalid'), 'off');

 const remainingShadeMs = (21 * 3600 + 7 * 60 + 22) * 1000;
 const shadeProgress = estimateCraftProgress({
  status: {
   directClaimable: 0,
   directCrafting: 1,
   directUnknown: 0,
   directNextCompletionMs: NOW_MS + remainingShadeMs,
   partClaimable: 0,
   partCrafting: 0,
   partUnknown: 0,
   partNextCompletionMs: null,
   partItemIds: { claimable: [], crafting: [], unknown: [] },
  },
  nowMs: NOW_MS,
  en: false,
  recipeSeconds: 86_400,
  category: 'companion',
 });
 assert.ok(shadeProgress);
 assert.equal(shadeProgress.phase, 'crafting');
 assert.equal(shadeProgress.percent, 11);
 assert.equal(shadeProgress.isPart, false);

 const claimableProgress = estimateCraftProgress({
  status: {
   directClaimable: 1,
   directCrafting: 0,
   directUnknown: 0,
   directNextCompletionMs: null,
   partClaimable: 0,
   partCrafting: 0,
   partUnknown: 0,
   partNextCompletionMs: null,
   partItemIds: { claimable: [], crafting: [], unknown: [] },
  },
  nowMs: NOW_MS,
  en: true,
  recipeSeconds: 259_200,
  category: 'warframe',
 });
 assert.ok(claimableProgress);
 assert.equal(claimableProgress.phase, 'claimable');
 assert.equal(claimableProgress.percent, 100);
});

test('formatCraftCountdownClock renders live second-precision countdowns and returns null when finished', () => {
 assert.equal(formatCraftCountdownClock(NOW_MS - 1000, NOW_MS, false), null);
 assert.equal(formatCraftCountdownClock(NOW_MS, NOW_MS, true), null);
 assert.equal(formatCraftCountdownClock(NOW_MS + 42_000, NOW_MS, false), '42秒');
 assert.equal(formatCraftCountdownClock(NOW_MS + 42_000, NOW_MS, true), '42s');
 assert.equal(formatCraftCountdownClock(NOW_MS + (7 * 60 + 5) * 1000, NOW_MS, false), '7分 05秒');
 assert.equal(formatCraftCountdownClock(NOW_MS + (21 * 3600 + 7 * 60 + 22) * 1000, NOW_MS, false), '21小时 07分 22秒');
 assert.equal(formatCraftCountdownClock(NOW_MS + (21 * 3600 + 7 * 60 + 22) * 1000, NOW_MS, true), '21h 07m 22s');
 assert.equal(formatCraftCountdownClock(NOW_MS + (27 * 3600 + 4 * 60 + 9) * 1000, NOW_MS, false), '1天 03时 04分 09秒');

 const index = buildFoundryCraftIndex(
  items,
  {
   pendingRecipeEntries: [
    { itemType: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint', completionAt: FUTURE_HOURS_ISO },
   ],
  },
  NOW_MS,
 )!;
 const badge = getInventoryCraftBadge(index, '/Lotus/Powersuits/Wisp/WispPrime', NOW_MS, false);
 assert.equal(badge?.phase, 'crafting');
 assert.equal(badge?.completionMs, Date.parse(FUTURE_HOURS_ISO));
});
