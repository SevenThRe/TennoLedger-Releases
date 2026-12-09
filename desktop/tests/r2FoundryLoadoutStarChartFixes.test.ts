import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  classifyPrimaryWeaponSubtype,
  createBlankSlotsForTemplate,
  decodeLoadoutShareCode,
  encodeLoadoutShareCode,
  isExilusMod,
  resolveBuildLoadout,
} from '../src/assistant/loadoutModel.ts';
import { formatShoppingListLine } from '../src/craftingWorkspaceModel.ts';
import { dropLocationTranslator, localizeRelicBase } from '../src/dropLocation.ts';
import { buildFarmRoutes } from '../src/farmRoutesModel.ts';
import {
  buildFarmWorkflow,
  buildWorkflowSourceIndex,
  projectStopsForFocusedGoal,
  swapVisibleStopOrder,
} from '../src/farmWorkflowModel.ts';
import { resolveFoundryTradeData } from '../src/foundryPartAcquisitionModel.ts';
import { inventoryMarketSlugs } from '../src/inventoryMarketModel.ts';
import { cleanItemLabel, craftingNames } from '../src/itemNames.ts';
import { planResources } from '../src/resourcePlan.ts';
import { factionVisualProfile, STAR_CHART_PLANETS, buildPlanetNodeMap3D } from '../src/starChartModel.ts';
import { missionLabelZh, missionZh } from '../src/worldModel.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const PUB_DIR = path.join(DESKTOP_DIR, 'public');
const SRC_DIR = path.join(DESKTOP_DIR, 'src');

const readJson = <T = any>(name: string): T =>
  JSON.parse(fs.readFileSync(path.join(PUB_DIR, name), 'utf8')) as T;
const readSrc = (rel: string): string =>
  fs.readFileSync(path.join(SRC_DIR, rel), 'utf8');

const catalog = readJson<{ items: any[] }>('catalog.json').items;
const catById = new Map(catalog.map(i => [i.id, i]));
const resourceIndex = readJson<any>('resource-index.json');
const itemDetails = readJson<{ items: Record<string, any> }>('item-details.json').items;
const relics = readJson<{ items: any[] }>('relic-catalog.json').items;
const modIndex = readJson<{ items: any[] }>('mod-planner-index.json').items;
const worldNodes = readJson<any>('world-nodes.json');
const wmPrices = readJson<{ rows: any[] }>('wm-prices.json');
const masterySources = readJson<any>('mastery-sources.json');

test('R2-FNDRY-01: buildFarmWorkflow routes real Legendary Primed mods to Baro/Trade instead of prep:legacy', () => {
  const primedTargets = ['Primed Flow', 'Primed Continuity', 'Primed Reach', 'Primed Target Cracker']
    .map(name => catalog.find(m => m.category === 'mod' && m.name === name))
    .filter(Boolean);
  assert.equal(primedTargets.length, 4);

  const sourceIndex = buildWorkflowSourceIndex({
    resourceCatalog: resourceIndex,
    itemDetails,
    mods: modIndex,
    relics,
    snapshot: { complete: true, counts: {}, upgradeCountsByRank: {} },
  });
  const wf = buildFarmWorkflow({
    selectedIds: primedTargets.map(m => m.id),
    resourceCatalog: resourceIndex,
    items: catById,
    sourceIndex,
    snapshot: { complete: true, counts: {}, upgradeCountsByRank: {} },
  });

  for (const need of wf.needs) {
    assert.notEqual(need.assignedStationKey, 'prep:legacy');
    assert.equal(need.assignedStationKey, 'prep:vendor');
    assert.match(need.assignedSource.nodeRaw, /Baro/i);
  }
});

test('R2-FNDRY-02: Foundry trade resolver resolves Prime *Component parts via Blueprint fallback and Collection provides them to context', () => {
  const baseSlugs = inventoryMarketSlugs(wmPrices.rows, masterySources.marketSlugs);
  const { tradeSlugs, prices } = resolveFoundryTradeData({
    items: catalog,
    baseSlugs,
    priceRows: wmPrices.rows,
  });

  const ashPrime = catalog.find(i => i.name === 'Ash Prime' && i.category === 'warframe');
  assert.ok(ashPrime);
  for (const part of ashPrime.displayParts ?? []) {
    if (!part.itemId.includes('Prime')) continue;
    assert.ok(tradeSlugs[part.itemId], `Expected trade slug for ${part.itemId}`);
    assert.ok(typeof prices[part.itemId] === 'number', `Expected price for ${part.itemId}`);
  }

  const collectionSrc = readSrc('Collection.tsx');
  assert.match(collectionSrc, /InventoryPriceContext\.Provider value=\{activePrices\}/);
  assert.match(collectionSrc, /InventoryTradeContext\.Provider value=\{activeTradeSlugs\}/);
});

test('R2-FNDRY-03: Stage 1 goals distinguish Crafting and hidden common resources instead of rendering Missing 0', () => {
  const ash = catalog.find(i => i.name === 'Ash' && i.category === 'warframe');
  const ferrite = catalog.find(i => i.name === 'Ferrite');
  const targetWithFerrite = catalog.find(c => {
    const r = resourceIndex.recipes[c.id];
    return r && r.parts.some((p: any) => p.itemId === ferrite.id) && r.parts.length <= 6;
  });
  assert.ok(ash && ferrite && targetWithFerrite);

  const sourceIndex = buildWorkflowSourceIndex({
    resourceCatalog: resourceIndex,
    itemDetails,
    mods: modIndex,
    relics,
    snapshot: null,
  });

  const pendingRecipeId = Object.entries(resourceIndex.pendingRecipeOutputs ?? {}).find(
    ([, v]: [string, any]) => v.itemId === ash.id,
  )?.[0];
  assert.ok(pendingRecipeId);

  const wfWaiting = buildFarmWorkflow({
    selectedIds: [ash.id],
    resourceCatalog: resourceIndex,
    items: catById,
    sourceIndex,
    snapshot: { complete: true, counts: {}, credits: 1_000_000, pendingRecipes: { [pendingRecipeId]: 1 } },
    needFilter: 'all',
  });
  assert.equal(wfWaiting.goals[0].waiting, true);
  assert.equal(wfWaiting.goals[0].done, false);

  const countsExceptFerrite: Record<string, number> = {};
  for (const p of resourceIndex.recipes[targetWithFerrite.id].parts) {
    if (p.itemId !== ferrite.id) countsExceptFerrite[p.itemId] = p.quantity + 10000;
  }
  const wfCommon = buildFarmWorkflow({
    selectedIds: [targetWithFerrite.id],
    resourceCatalog: resourceIndex,
    items: catById,
    sourceIndex,
    snapshot: { complete: true, counts: countsExceptFerrite, credits: 1_000_000 },
    needFilter: 'hide-common',
  });
  assert.equal(wfCommon.goals[0].done, false);
  assert.equal(wfCommon.goals[0].missingNeedIds.length, 0);
  assert.ok(wfCommon.goals[0].hiddenMissingCount > 0);

  const viewSrc = readSrc('FarmWorkflowView.tsx');
  assert.match(viewSrc, /goal\.waiting\s*\?\s*L\('锻造中',\s*'Crafting'\)/);
  assert.match(viewSrc, /goal\.hiddenMissingCount > 0/);
});

test('R2-FNDRY-04: focused goal filters stop items without leakage and swaps adjacent visible stops', () => {
  const rhino = catalog.find(i => i.name === 'Rhino' && i.category === 'warframe');
  const excal = catalog.find(i => i.name === 'Excalibur' && i.category === 'warframe');
  assert.ok(rhino && excal);

  const sourceIndex = buildWorkflowSourceIndex({
    resourceCatalog: resourceIndex,
    itemDetails,
    mods: modIndex,
    relics,
    snapshot: null,
  });
  const wf = buildFarmWorkflow({
    selectedIds: [rhino.id, excal.id],
    resourceCatalog: resourceIndex,
    items: catById,
    sourceIndex,
    snapshot: { complete: true, counts: {}, credits: 1_000_000 },
    needFilter: 'all',
  });

  const needByItemId = new Map(wf.needs.map(n => [n.itemId, n]));
  const projected = projectStopsForFocusedGoal(wf.stops, needByItemId, rhino.id);
  assert.ok(projected.length > 0);
  for (const stop of projected) {
    assert.deepEqual(stop.goalIds, [rhino.id]);
    for (const id of stop.itemIds) {
      assert.ok(needByItemId.get(id)?.usedByGoalIds.includes(rhino.id));
    }
    for (const m of stop.missions) {
      for (const id of m.itemIds) {
        assert.ok(needByItemId.get(id)?.usedByGoalIds.includes(rhino.id));
      }
    }
  }

  const allKeys = ['stopA', 'stopB', 'hiddenC', 'stopD'];
  const visibleKeys = ['stopA', 'stopB', 'stopD'];
  assert.deepEqual(
    swapVisibleStopOrder(allKeys, 'stopB', 1, visibleKeys),
    ['stopA', 'stopD', 'hiddenC', 'stopB'],
  );
});

test('R2-FNDRY-05: StarChart3DCanvas disposes nodeLines, handles WebGL context loss, hover sync, DPI, behind-camera, rings & camera snap', () => {
  const src = readSrc('StarChart3DCanvas.tsx');
  assert.match(src, /rebuildNodeLines\(nodeLinesGroup,\s*null,\s*null\)/);
  assert.match(src, /addEventListener\('webglcontextlost'/);
  assert.match(src, /addEventListener\('webglcontextrestored'/);
  assert.match(src, /addEventListener\('pointerleave'/);
  assert.match(src, /hoveredPlanetKeyRef/);
  assert.match(src, /renderer\.setPixelRatio\(Math\.min\(window\.devicePixelRatio \|\| 1, 2\)\)/);
  assert.match(src, /tmpVec\.z > -1 && tmpVec\.z < 1/);
  assert.match(src, /el\.style\.pointerEvents = nodeVisible \? 'auto' : 'none'/);
  assert.match(src, /userData\.baseOpacity/);
  assert.match(src, /if \(planetChanged\)/);
});

test('R2-FNDRY-06: Mk1-Strun/Mk1-Paris subtypes and Tennokai + common Exilus mods classify accurately', () => {
  assert.equal(classifyPrimaryWeaponSubtype({ name: 'Mk1-Strun' }), 'shotgun');
  assert.equal(classifyPrimaryWeaponSubtype({ name: 'Mk1-Paris' }), 'bow');
  assert.equal(classifyPrimaryWeaponSubtype({ name: 'Mk1-Braton' }), 'rifle');

  const expectedExilus = [
    "Mentor's Legacy",
    "Discipline's Merit",
    "Dreamer's Wrath",
    "Opportunity's Reach",
    "Master's Edge",
    "Condition's Perfection",
    'Galvanized Acceleration',
    'Spring-Loaded Broadhead',
    'Focused Acceleration',
    "Kavat's Grace",
    'Gale Kick',
    'Anti-Grav Array',
  ];
  for (const modName of expectedExilus) {
    const mod = catalog.find(c => c.category === 'mod' && c.name === modName);
    assert.ok(mod, `Expected mod ${modName} in catalog`);
    assert.equal(isExilusMod(mod), true, `Expected ${modName} to be Exilus`);
  }
});

test('R2-FNDRY-07: resolveBuildLoadout resolves Rivens with empty id via synthetic riven-0 key', () => {
  const braton = catalog.find(i => i.name === 'Braton Prime' && i.category === 'primary');
  assert.ok(braton);
  const slots = createBlankSlotsForTemplate('gun');
  slots[1].rivenId = 'riven-0';
  const res = resolveBuildLoadout({
    draft: { title: 'Riven Test', equipmentId: braton.id, hasCatalystOrReactor: true, slots },
    catalog: [braton],
    inventory: {
      complete: true,
      counts: {},
      rivens: [
        {
          id: '',
          name: 'Braton Visi-satiata',
          weaponName: 'Braton',
          veiled: false,
          rank: 8,
          polarity: 'madurai',
          drain: 18,
          stats: [{ text: '+150% Damage' }],
        } as any,
      ],
    },
  });
  assert.equal(res.slots[1].status, 'owned_ready');
  assert.equal(res.summary.unresolvedCount, 0);
  assert.ok(res.slots[1].effectiveDrain > 0);
});

test('R2-FNDRY-08: ResourceCrafting shopping list copy exports uncrafted components as craft ×N instead of covered', () => {
  const ash = catalog.find(i => i.name === 'Ash' && i.category === 'warframe');
  assert.ok(ash);
  const plan = planResources([{ itemId: ash.id, quantity: 1 }], resourceIndex.recipes, {}, {}, true);
  const chassisId = ash.recipe.parts.find((p: any) => /Chassis/i.test(p.itemId))?.itemId;
  assert.ok(chassisId);
  const row = plan.requirements[chassisId];
  assert.ok(row && row.crafts > 0 && row.missing === 0);

  assert.match(formatShoppingListLine('Ash Chassis', row, 1, true), /\(craft ×1\)$/);
  assert.match(formatShoppingListLine('Ash 机体', row, 1, false), /\(待制造 ×1\)$/);
});

test('R2-FNDRY-09: Loadout equipment & card artwork wire fallback sources cleanly', () => {
  const venari = catalog.find(i => i.name === 'Venari');
  assert.ok(venari && venari.imageUrl);
  const resolved = resolveBuildLoadout({
    draft: {
      title: 'Venari',
      equipmentId: venari.id,
      hasCatalystOrReactor: true,
      slots: createBlankSlotsForTemplate('companion'),
    },
    catalog: [venari],
  });
  assert.equal(resolved.equipment.imageUrl, venari.imageUrl);

  assert.match(readSrc('loadout/LoadoutHeaderBar.tsx'), /<Artwork\b/);
  assert.match(readSrc('loadout/LoadoutEquipmentModal.tsx'), /<Artwork\b/);
  assert.match(readSrc('loadout/LoadoutStatsSidebar.tsx'), /<Artwork\b/);
  assert.match(readSrc('loadout/LoadoutModCard.tsx'), /fallbacks=\{slot\.cardImageFallbacks\}/);
});

test('R2-FNDRY-10: factionVisualProfile maps all non-Grineer world nodes accurately and missionLabelZh translates all 3D Star Chart missions', () => {
  for (const [, node] of Object.entries<any>(worldNodes.nodes)) {
    const profile = factionVisualProfile(node.faction, node.planet, node.tileset);
    if (['Tenno', 'Sentient', 'Crossfire', 'Duviri', 'Anarch', 'FC_SCALDRA', 'FC_TECHROT'].includes(node.faction)) {
      assert.notEqual(profile.factionKey, 'grineer', `Node ${node.name} (${node.faction}) misclassified as Grineer`);
    }
    if (node.faction === 'Tenno') {
      assert.equal(profile.recommendedDamage.length, 0);
    }
  }
  const entrati = factionVisualProfile(undefined, 'Deimos', 'Entrati Lab');
  assert.equal(entrati.factionKey, 'murmur');

  for (const planet of STAR_CHART_PLANETS) {
    const map3d = buildPlanetNodeMap3D({ planetKey: planet.key, stops: [], worldNodes, checkedSet: new Set() });
    for (const nd of map3d.nodes) {
      if (nd.kind === 'junction' || nd.kind === 'landscape') continue;
      const raw = nd.missionType || (nd.kind === 'assassination' ? 'Assassination' : nd.kind === 'relay' ? 'Relay' : '');
      if (!raw || raw.startsWith('MT_')) continue;
      const zh = missionLabelZh(raw);
      assert.match(zh, /[\u4e00-\u9fff]/, `3D node missionType "${raw}" leaked English in zh-CN`);
    }
  }
  assert.equal(missionLabelZh('Faceoff'), '对决');
  assert.equal(missionLabelZh('Rush (Archwing)'), '追击（Archwing）');
});

test('R2-FNDRY-11 & R2-UI-07: dropLocationTranslator translates all item-details drops, workflow stations, relics, and Anarch Capsarii', () => {
  const tr = dropLocationTranslator(worldNodes, false, missionZh);
  const seen = new Set<string>();
  const leaks: string[] = [];
  for (const det of Object.values(itemDetails)) {
    for (const d of det.drops ?? []) {
      if (!d.location || seen.has(d.location)) continue;
      seen.add(d.location);
      const out = tr(d.location);
      if (/(?:Bounty|Exterminate|Survival|Defense|Sabotage|Disruption|Archimedea|Showdown|Anomaly|Plague Star|Orphix|Fomorian|Conduit|In-Game|Vendor|Offerings|Murex|Scaldra|Techrot|Caches|Vault|Assassination|Capture|Rescue|Interception|Excavation|Spy|Hijack|Assault|Arena|Rush|Pursuit|Skirmish|Volatile|Infested Salvage|Defection|Alchemy|Ascension|Shrine|Steel Path|Conclave|Container|Laboratories)/i.test(out)) {
        leaks.push(`${d.location} -> ${out}`);
      }
    }
  }
  assert.deepEqual(leaks, []);
  assert.equal(tr('Anarch Capsarii'), '无序者战地医官');
  assert.equal(localizeRelicBase('Axi I3', false), '后纪 I3');
  assert.equal(localizeRelicBase('Lith S3', false), '古纪 S3');
  assert.equal(localizeRelicBase('Meso Y1 Relic', false), '前纪 Y1 遗物');
  assert.equal(localizeRelicBase('Vanguard E1', false), '先锋 E1');
  assert.equal(localizeRelicBase('Axi I3', true), 'Axi I3');

  const srcIdx = buildWorkflowSourceIndex({
    resourceCatalog: resourceIndex,
    itemDetails,
    mods: modIndex,
    relics,
    snapshot: null,
  });
  const noZhStations: string[] = [];
  for (const opts of srcIdx.optionsByItemId.values()) {
    for (const o of opts) {
      if ((o.stationKind === 'activity' || o.stationKind === 'planet') && !/[\u4e00-\u9fff]/.test(o.stationNameZh)) {
        noZhStations.push(o.stationNameEn);
      }
    }
  }
  assert.deepEqual(noZhStations, []);
});

test('R2-FNDRY-12: partial snapshots (complete: false) keep inventoryKnown false in farmWorkflowModel & farmRoutesModel', () => {
  const rhino = catalog.find(i => i.name === 'Rhino' && i.category === 'warframe');
  assert.ok(rhino);
  const sourceIndex = buildWorkflowSourceIndex({
    resourceCatalog: resourceIndex,
    itemDetails,
    mods: modIndex,
    relics,
    snapshot: null,
  });
  const wf = buildFarmWorkflow({
    selectedIds: [rhino.id],
    resourceCatalog: resourceIndex,
    items: catById,
    sourceIndex,
    snapshot: { complete: false, counts: { '/Some/Unrelated/Item': 1 } },
    needFilter: 'all',
  });
  assert.equal(wf.inventoryKnown, false);
  assert.ok(wf.needs.every(n => n.known === false));

  const routes = buildFarmRoutes(
    [{ id: rhino.id, name: rhino.name, kind: 'warframe', category: rhino.category, drops: [] }],
    { complete: false, counts: { '/Some/Unrelated/Item': 1 } },
    [{ id: rhino.id, quantity: 1 }],
  );
  assert.equal(routes.inventoryKnown, false);
});

test('R2-FNDRY-13: Loadout Builder detects conflicts for all three corrupted crit chance pairs', () => {
  const checkPair = (eqName: string, eqCat: string, template: 'gun', modA: string, modB: string) => {
    const eq = catalog.find(i => i.name === eqName && i.category === eqCat);
    const a = catalog.find(i => i.category === 'mod' && i.name === modA);
    const b = catalog.find(i => i.category === 'mod' && i.name === modB);
    assert.ok(eq && a && b, `Missing fixture for ${eqName}: ${modA} + ${modB}`);
    const slots = createBlankSlotsForTemplate(template);
    slots[1].itemId = a.id;
    slots[2].itemId = b.id;
    const res = resolveBuildLoadout({
      draft: { title: 'Crit Conflict', equipmentId: eq.id, hasCatalystOrReactor: true, slots },
      catalog: [eq, a, b],
      plannerMods: modIndex,
      itemDetails,
    });
    assert.ok(res.conflicts.length > 0, `Expected conflict between ${modA} and ${modB} on ${eqName}`);
  };

  checkPair('Lex Prime', 'secondary', 'gun', 'Primed Pistol Gambit', 'Creeping Bullseye');
  checkPair('Braton Prime', 'primary', 'gun', 'Point Strike', 'Critical Delay');
  checkPair('Strun Prime', 'primary', 'gun', 'Blunderbuss', 'Critical Deceleration');
});

test('R2-FNDRY-14: resolveBuildLoadout localizes dropHint in zh-CN', () => {
  const excal = catalog.find(i => i.name === 'Excalibur' && i.category === 'warframe');
  const plannerMap = new Map(modIndex.map(m => [m.id, m]));
  const sampleMod = catalog.find(
    c => c.category === 'mod' && itemDetails[c.id]?.drops?.some((d: any) => /Rotation|Storage Container|Bounty/i.test(d.location)) && !(plannerMap.get(c.id)?.sources?.length),
  );
  assert.ok(excal && sampleMod);
  const slots = createBlankSlotsForTemplate('warframe');
  slots[2].itemId = sampleMod.id;
  const resZh = resolveBuildLoadout({
    draft: { title: 'DropHint', equipmentId: excal.id, hasCatalystOrReactor: true, slots },
    catalog: [excal, sampleMod],
    plannerMods: modIndex,
    itemDetails,
    en: false,
  });
  assert.ok(resZh.slots[2].dropHint);
  assert.match(resZh.slots[2].dropHint!, /[\u4e00-\u9fff]/);
  assert.doesNotMatch(resZh.slots[2].dropHint!, /Rotation [A-Z]/i);
});

test('R2-FNDRY-15: cleanItemLabel and craftingNames eliminate doubled CJK prefixes across all catalog items', () => {
  assert.equal(cleanItemLabel('寒怨刺 寒怨刺连接器 蓝图'), '寒怨刺连接器 蓝图');
  assert.equal(cleanItemLabel('绘墨 绘墨枪管 蓝图'), '绘墨枪管 蓝图');

  const cnZh = craftingNames(catById, false);
  const doubled: string[] = [];
  for (const item of catalog) {
    const rendered = cnZh(item.id);
    if (/^([\u4e00-\u9fa5]{2,})\s+\1/.test(rendered)) {
      doubled.push(`${item.id}: ${rendered}`);
    }
  }
  assert.deepEqual(doubled, []);
});

test('R2-ORDIS-29: decodeLoadoutShareCode rejects prototype polarity keys and blocks aura polarity on non-aura slots', () => {
  const excal = catalog.find(i => i.name === 'Excalibur' && i.category === 'warframe');
  assert.ok(excal);

  const payload = {
    v: 1,
    eq: excal.id,
    n: 'Evil Share',
    o: 1,
    s: [
      [0, '', 0, 'a'], // aura slot: aura polarity allowed
      [2, '', 0, 'toString'], // prototype pollution attempt
      [3, '', 0, 'a'], // main slot: aura polarity forbidden
      [10, '', 0, 'm'], // arcane slot: polarity forbidden
    ],
  };
  const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const decoded = decodeLoadoutShareCode(`TLB1:${b64}`, [excal], true);
  assert.ok(decoded);
  assert.equal(decoded.slots.find(s => s.slotIndex === 0)?.slotPolarity, 'aura');
  assert.equal(decoded.slots.find(s => s.slotIndex === 2)?.slotPolarity, 'none');
  assert.equal(decoded.slots.find(s => s.slotIndex === 3)?.slotPolarity, 'none');
  assert.equal(decoded.slots.find(s => s.slotIndex === 10)?.slotPolarity, 'none');

  // Round-trip valid share code remains intact
  const validCode = encodeLoadoutShareCode(decoded);
  assert.ok(decodeLoadoutShareCode(validCode, [excal], true));
});

test('R2-UI-04 & R2-UI-10: Target Pool drawer separates presets from header and FarmWorkflowView differentiates Done vs Mark done', () => {
  const routesSrc = readSrc('FarmRoutes.tsx');
  assert.match(routesSrc, /className="scDrawerPresetBar"/);
  const cssSrc = readSrc('farmRoutes.css');
  assert.match(cssSrc, /\.scTargetDrawer\s*\{[^}]*width:\s*312px/s);
  assert.match(cssSrc, /\.scPresetRow\s*\{[^}]*flex-wrap:\s*wrap/s);

  const wfViewSrc = readSrc('FarmWorkflowView.tsx');
  assert.match(wfViewSrc, /L\('完成',\s*'Mark done'\)/);
  assert.match(wfViewSrc, /aria-pressed=\{stop\.allChecked\}/);
});
