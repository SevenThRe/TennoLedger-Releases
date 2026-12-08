import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inCollectionCategory, inCollectionPage } from '../src/filterModel.ts';
import { summary, type MasteryItem, type MasterySnapshot } from '../src/masteryModel.ts';
import { craftingNames, itemName } from '../src/itemNames.ts';
import { buildFoundryPartAcquisition } from '../src/foundryPartAcquisitionModel.ts';
import { artworkSources } from '../src/artworkModel.ts';
import { classifyFoundryCategory } from '../src/ordisFoundryModel.ts';
import { normalizeCatalogCategory } from '../src/assistantModel.ts';

type CatalogItem = {
  id: string;
  name: string;
  zh: string;
  category: string;
  prime: boolean;
  masteryReq: number;
  maxRank: number;
  xpPerRank: number;
  image?: string;
  displayParts?: { itemId: string; quantity: number }[];
  recipe?: {
    output: number;
    credits: number;
    seconds: number;
    parts: { itemId: string; quantity: number; reusable?: boolean }[];
  };
};

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(TESTS_DIR, '../public');
const SRC_DIR = path.resolve(TESTS_DIR, '../src');

const catalog = JSON.parse(readFileSync(path.join(PUBLIC_DIR, 'catalog.json'), 'utf8')) as {
  items: CatalogItem[];
};
const detailsEn = JSON.parse(readFileSync(path.join(PUBLIC_DIR, 'item-details.json'), 'utf8')) as {
  items: Record<string, { description?: string; wiki?: string; components?: string[] }>;
};
const detailsZh = JSON.parse(
  readFileSync(path.join(PUBLIC_DIR, 'item-details-zh.json'), 'utf8'),
) as {
  items: Record<string, { description?: string }>;
};
const resourceIndex = JSON.parse(
  readFileSync(path.join(PUBLIC_DIR, 'resource-index.json'), 'utf8'),
) as {
  blueprintIds: string[];
  goalIds: string[];
  recipes: Record<string, unknown>;
};

const byId = new Map(catalog.items.map(item => [item.id, item]));

const SIROCCO_ID = '/Lotus/Weapons/Operator/Pistols/DrifterPistol/DrifterPistolPlayerWeapon';
const MOTE_PRISM_ID =
  '/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/SentAmpTrainingBarrel';
const MOTE_BP_ID =
  '/Lotus/Weapons/Sentients/OperatorAmplifiers/SentTrainingAmplifier/OperatorTrainingAmpBlueprint';

test('Sirocco and Operator Amps are categorized under amp instead of primary', () => {
  const sirocco = byId.get(SIROCCO_ID);
  assert.ok(sirocco, 'Sirocco must exist in catalog.json');
  assert.equal(sirocco.category, 'amp');
  assert.equal(inCollectionCategory(sirocco, 'primary'), false);
  assert.equal(inCollectionCategory(sirocco, 'amp'), true);
  assert.equal(inCollectionPage(sirocco, 'foundry'), true);
  assert.equal(inCollectionPage(sirocco, 'mastery'), true);

  const amps = catalog.items.filter(item => item.category === 'amp');
  assert.equal(amps.length, 23, 'expected Sirocco + Mote Prism + 21 modular Amp parts');

  const masteryAmps = amps.filter(item => item.maxRank > 0);
  assert.equal(masteryAmps.length, 9, 'expected Sirocco + Mote Prism + 7 modular Prisms');
  for (const item of masteryAmps) {
    assert.equal(item.maxRank, 30, `${item.id} maxRank should be 30`);
    assert.equal(item.xpPerRank, 100, `${item.id} xpPerRank should be 100`);
  }

  for (const item of amps) {
    assert.ok(item.image, `${item.id} must have local artwork`);
    const diskPath = path.join(PUBLIC_DIR, item.image.replace(/^\//, ''));
    assert.equal(existsSync(diskPath), true, `missing artwork file for ${item.id}: ${diskPath}`);
  }
});

test('craftable Amps expose blueprint orbs, bilingual blueprint names, and vendor acquisition hints', () => {
  const describeZh = craftingNames(byId, false);
  const describeEn = craftingNames(byId, true);

  const craftableAmps = catalog.items.filter(item => item.category === 'amp' && item.id !== SIROCCO_ID);
  assert.equal(craftableAmps.length, 22, 'expected Mote Prism + 21 modular Amp parts');

  for (const amp of craftableAmps) {
    assert.ok(amp.recipe?.parts?.length, `${amp.id} must have a Foundry recipe`);
    assert.ok(amp.displayParts?.length, `${amp.id} must have displayParts for Foundry cards`);

    const bpPart = amp.displayParts[0];
    assert.ok(bpPart.itemId.endsWith('Blueprint'), `${amp.id} first displayPart must be its blueprint`);
    const bpItem = byId.get(bpPart.itemId);
    assert.ok(bpItem, `missing blueprint item ${bpPart.itemId}`);

    const zhName = itemName(bpItem, false);
    const enName = itemName(bpItem, true);
    assert.notEqual(zhName, '蓝图', `${bpItem.id} must not have bare ZH blueprint label`);
    assert.notEqual(enName, 'Blueprint', `${bpItem.id} must not have bare EN blueprint label`);
    assert.ok(zhName.includes('蓝图'), `${bpItem.id} ZH name should include 蓝图: ${zhName}`);
    assert.ok(enName.includes('Blueprint'), `${bpItem.id} EN name should include Blueprint: ${enName}`);
    assert.equal(describeZh(bpItem.id), zhName);
    assert.equal(describeEn(bpItem.id), enName);

    assert.equal(resourceIndex.blueprintIds.includes(bpItem.id), true, `resource-index missing blueprintId ${bpItem.id}`);
    assert.equal(resourceIndex.goalIds.includes(amp.id), true, `resource-index missing goalId ${amp.id}`);
    assert.equal(Object.hasOwn(resourceIndex.recipes, amp.id), true, `resource-index missing recipe ${amp.id}`);

    const previewZh = buildFoundryPartAcquisition({
      partId: bpItem.id,
      partNameEn: bpItem.name,
      partCategory: bpItem.category,
      mergedRelics: [],
      snapshot: null,
      descriptionZh: detailsZh.items[bpItem.id]?.description,
      descriptionEn: detailsEn.items[bpItem.id]?.description,
      en: false,
    });
    assert.equal(previewZh.kind, 'blueprint_non_drop');
    assert.ok(previewZh.locationHint, `missing ZH locationHint for ${bpItem.id}`);

    const previewEn = buildFoundryPartAcquisition({
      partId: bpItem.id,
      partNameEn: bpItem.name,
      partCategory: bpItem.category,
      mergedRelics: [],
      snapshot: null,
      descriptionZh: detailsZh.items[bpItem.id]?.description,
      descriptionEn: detailsEn.items[bpItem.id]?.description,
      en: true,
    });
    assert.equal(previewEn.kind, 'blueprint_non_drop');
    assert.ok(previewEn.locationHint, `missing EN locationHint for ${bpItem.id}`);
  }

  assert.ok(byId.get(MOTE_PRISM_ID)?.displayParts?.some(p => p.itemId === MOTE_BP_ID));
});

test('FoundryCategories, mastery summary, and models integrate the amp category cleanly', () => {
  const categoriesSource = readFileSync(path.join(SRC_DIR, 'FoundryCategories.tsx'), 'utf8');
  assert.equal(categoriesSource.includes("['amp','增幅器','Amps','tenno.webp'"), true);

  const snap: MasterySnapshot = {
    masteryRank: 20,
    credits: 100000,
    complete: true,
    counts: {},
    ranks: {
      [SIROCCO_ID]: 30,
    },
    favorites: [],
    masteryAccount: { ranksComplete: true },
  };
  const masteryAmps: MasteryItem[] = catalog.items.filter(item => item.category === 'amp');
  const result = summary(masteryAmps, snap, false);
  assert.equal(result.content[1].max, 9, 'mastery Weapons summary should include all 9 mastery Amps');
  assert.equal(result.content[1].current, 1, 'mastered Sirocco should count in Weapons summary');

  assert.equal(artworkSources({ id: 'test-amp', category: 'amp' }).at(-1), '/reference/ui/tenno.webp');
  assert.equal(classifyFoundryCategory({ itemId: MOTE_PRISM_ID, catalogCategory: 'amp' }), 'weapon');
  assert.equal(normalizeCatalogCategory('amps'), 'amp');
});
