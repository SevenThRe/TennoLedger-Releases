import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BARO_DUCAT_OFFERINGS,
  DUCATS_ITEM_ID,
  collectBaroDucatDemand,
  mergeBaroDucatRequirement,
  summarizeDucatBreakdown,
} from '../src/baroDucatsModel.ts';
import type { DemandSnapshot } from '../src/resourceDemand.ts';
import type { ResourcePlanSummary } from '../src/resourceUsageModel.ts';

type CatalogItem = {
  id: string;
  name: string;
  zh?: string;
  category?: string;
  maxRank?: number;
  image?: string;
  imageUrl?: string;
  mod?: { cardImage?: string; wikiaThumbnail?: string };
};

const catalogItems: CatalogItem[] = JSON.parse(
  readFileSync(new URL('../public/catalog.json', import.meta.url), 'utf8'),
).items;
const catalogById = new Map(catalogItems.map((item) => [item.id, item]));

test('every Baro Ducat offering maps cleanly to catalog.json with zh name and artwork', () => {
  const seen = new Set<string>();
  let weaponCount = 0;
  let modCount = 0;
  for (const offering of BARO_DUCAT_OFFERINGS) {
    assert.ok(!seen.has(offering.id), `Duplicate Baro offering ID: ${offering.id}`);
    seen.add(offering.id);
    assert.ok(Number.isSafeInteger(offering.ducats) && offering.ducats > 0, `Invalid ducats for ${offering.id}`);
    const item = catalogById.get(offering.id);
    assert.ok(item, `Missing catalog entry for Baro offering: ${offering.id}`);
    assert.ok(item.zh && item.zh.trim().length > 0, `Missing zh name for ${offering.id}`);
    assert.ok(
      item.image || item.imageUrl || item.mod?.cardImage || item.mod?.wikiaThumbnail,
      `Missing artwork for ${offering.id}`,
    );
    if (offering.kind === 'weapon') weaponCount += 1;
    else modCount += 1;
  }
  assert.equal(weaponCount, 30);
  assert.equal(modCount, 88);
});

test('remaining scope excludes owned and mastered Baro weapons and owned Baro mods', () => {
  const prismaGrakata = '/Lotus/Weapons/VoidTrader/PrismaGrakata';
  const maraDetron = '/Lotus/Weapons/VoidTrader/VTDetron';
  const primedFlow = '/Lotus/Upgrades/Mods/Warframe/Expert/AvatarPowerMaxModExpert';

  const snapshot: DemandSnapshot = {
    complete: true,
    counts: {
      [prismaGrakata]: 1,
      [primedFlow]: 2,
    },
    ranks: {
      [maraDetron]: 30,
    },
    credits: 0,
    pendingRecipes: {},
    favorites: [],
    masteryAccount: { ranksComplete: true },
  };

  const needed = collectBaroDucatDemand(snapshot, catalogById, 'remaining');
  const ids = new Set(needed.map((n) => n.id));
  assert.equal(ids.has(prismaGrakata), false, 'owned Baro weapon should be excluded');
  assert.equal(ids.has(maraDetron), false, 'mastered sold Baro weapon should be excluded');
  assert.equal(ids.has(primedFlow), false, 'owned Baro mod should be excluded');
  assert.equal(needed.length, BARO_DUCAT_OFFERINGS.length - 3);
});

test('favorites scope counts only favorited unowned Baro items', () => {
  const prismaGrakata = '/Lotus/Weapons/VoidTrader/PrismaGrakata';
  const primedFlow = '/Lotus/Upgrades/Mods/Warframe/Expert/AvatarPowerMaxModExpert';
  const primedContinuity = '/Lotus/Upgrades/Mods/Warframe/Expert/AvatarAbilityDurationModExpert';

  const snapshot: DemandSnapshot = {
    complete: true,
    counts: {
      [primedFlow]: 1,
    },
    ranks: {
      [prismaGrakata]: 30,
    },
    credits: 0,
    pendingRecipes: {},
    favorites: [prismaGrakata, primedFlow, primedContinuity],
    masteryAccount: { ranksComplete: true },
  };

  const favNeeded = collectBaroDucatDemand(snapshot, catalogById, 'favorites');
  assert.deepEqual(
    favNeeded.map((entry) => entry.id).sort(),
    [primedContinuity, prismaGrakata].sort(),
  );
});

test('mergeBaroDucatRequirement combines Foundry crafting with Baro weapons and mods and calculates shortage', () => {
  const paracesis = '/Lotus/Weapons/Orokin/BallasSword/BallasSwordWeapon';
  const basePlan: ResourcePlanSummary = {
    inventoryKnown: true,
    incomplete: false,
    requirements: {
      [DUCATS_ITEM_ID]: {
        needed: 1000,
        owned: 2500,
        allocated: 1000,
        pending: 0,
        fromBatches: 0,
        missing: 0,
        crafts: 0,
        usedBy: [paracesis],
        demandByGoal: { [paracesis]: 1000 },
      },
    },
  };

  const snapshot: DemandSnapshot = {
    complete: true,
    counts: {
      [DUCATS_ITEM_ID]: 2500,
    },
    ranks: {},
    credits: 0,
    pendingRecipes: {},
    favorites: [],
    masteryAccount: { ranksComplete: true },
  };

  const merged = mergeBaroDucatRequirement(basePlan, snapshot, catalogById, 'remaining', true)!;
  const req = merged.requirements[DUCATS_ITEM_ID];
  const expectedBaroTotal = BARO_DUCAT_OFFERINGS.reduce((sum, entry) => sum + entry.ducats, 0);

  assert.equal(req.needed, 1000 + expectedBaroTotal);
  assert.equal(req.owned, 2500);
  assert.equal(req.allocated, 2500);
  assert.equal(req.missing, 1000 + expectedBaroTotal - 2500);
  assert.equal(req.usedBy.length, 1 + BARO_DUCAT_OFFERINGS.length);

  const breakdown = summarizeDucatBreakdown(req);
  assert.equal(breakdown.craftingCount, 1);
  assert.equal(breakdown.craftingNeeded, 1000);
  assert.equal(breakdown.weaponCount, 30);
  assert.equal(breakdown.weaponNeeded, 14965);
  assert.equal(breakdown.modCount, 88);
  assert.equal(breakdown.modNeeded, 33013);
  assert.equal(breakdown.totalNeeded, 1000 + 14965 + 33013);

  const unknownPlan: ResourcePlanSummary = { ...basePlan, inventoryKnown: false };
  assert.equal(mergeBaroDucatRequirement(unknownPlan, snapshot, catalogById, 'remaining', true), unknownPlan);
});
