import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import {
  OPTIONAL_PROGRESSION_OWNED_GROUPS,
  isInventoryAvailable,
  resourceDemand,
  type DemandCatalog,
  type DemandSnapshot,
} from '../src/resourceDemand.ts';
import {
  cleanResourceDescription,
  collectRecipeIngredientIds,
  filterAndSortInventoryResources,
  resourceConsumers,
} from '../src/resourceUsageModel.ts';
import { itemName } from '../src/itemNames.ts';
import { searchText } from '../src/searchText.ts';
import * as baroDucatsModel from '../src/baroDucatsModel.ts';

type ResourceIndexItem = {
  id: string;
  name: string;
  zh: string;
  category: string;
  image?: string;
  imageUrl?: string;
  maxRank?: number;
  masteryReq?: number;
  detail?: {
    description: string;
    wiki: string;
    stats: Record<string, number>;
    components: string[];
    drops: { location: string; chance: number | null; reward?: string; rotation?: string }[];
  };
};

type ShippedResourceIndex = DemandCatalog & {
  schemaVersion: number;
  items: ResourceIndexItem[];
};

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(TESTS_DIR, '../public');
const TAURI_SRC_DIR = path.resolve(TESTS_DIR, '../src-tauri/src');

const resourceIndex = JSON.parse(
  readFileSync(path.join(PUBLIC_DIR, 'resource-index.json'), 'utf8'),
) as ShippedResourceIndex;
const catalogJson = JSON.parse(
  readFileSync(path.join(PUBLIC_DIR, 'catalog.json'), 'utf8'),
) as { items: ResourceIndexItem[] };

const mergedItems = new Map<string, ResourceIndexItem>();
for (const item of [...catalogJson.items, ...resourceIndex.items]) {
  const prev = mergedItems.get(item.id);
  mergedItems.set(
    item.id,
    prev
      ? {
          ...prev,
          ...item,
          zh: item.zh || prev.zh,
          image: item.image || prev.image,
          imageUrl: item.imageUrl || prev.imageUrl,
          detail: item.detail ?? prev.detail,
        }
      : item,
  );
}

function hasValidImageMagic(buf: Buffer): boolean {
  if (buf.length < 24) return false;
  const isPng =
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a;
  const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const isWebp =
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP';
  return isPng || isJpeg || isWebp;
}

function loadTsx(relativePath: string, mocks: Record<string, unknown>) {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8').replace(
    /\bimport\.meta\.env\.DEV\b/g,
    'false',
  );
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(transpiled, {
    exports,
    document: { body: {}, querySelector: () => null },
    AbortController,
    setTimeout,
    clearTimeout,
    require: (name: string) => {
      if (name === 'react') return React;
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react-dom') return { createPortal: (node: unknown) => node };
      if (name.endsWith('.css')) return {};
      if (Object.hasOwn(mocks, name)) return mocks[name];
      throw Error(`Unexpected require in ${relativePath}: ${name}`);
    },
  });
  return exports;
}

test('Narmer Isoplast (合一众塑讯块) has exact localization, artwork, acquisition info, Pinyin search, and 94-unit sub-recipe demand', () => {
  const narmerId = '/Lotus/Types/Items/MiscItems/NarmerBountyResource';
  assert.ok(resourceIndex.ids.includes(narmerId), 'Narmer Isoplast must be in resource-index.json ids');
  assert.ok(
    resourceIndex.resourceIds?.includes(narmerId),
    'Narmer Isoplast must be in resource-index.json resourceIds',
  );

  const item = mergedItems.get(narmerId);
  assert.ok(item, 'Narmer Isoplast item entry must exist');
  assert.equal(item.name, 'Narmer Isoplast');
  assert.equal(item.zh, '合一众塑讯块');
  assert.equal(item.category, 'resource');
  assert.ok(item.image?.startsWith('/reference/artwork/'));

  const artPath = path.join(PUBLIC_DIR, item.image!.replace(/^\//, ''));
  assert.equal(existsSync(artPath), true, `Missing Narmer Isoplast artwork: ${artPath}`);
  const artBytes = readFileSync(artPath);
  assert.equal(hasValidImageMagic(artBytes), true);

  const descZh = cleanResourceDescription(resourceIndex.descriptionsZh?.[narmerId]);
  const descEn = cleanResourceDescription(resourceIndex.descriptions?.[narmerId]);
  assert.ok(descZh.includes('合一众') && descZh.includes('夜羽') && descZh.includes('索拉里斯之声'));
  assert.ok(descEn.includes('Narmer') && descEn.includes('The Quills') && descEn.includes('Vox Solaris'));

  const drops = resourceIndex.dropSources?.[narmerId] ?? [];
  assert.ok(drops.length > 0, 'Narmer Isoplast must include bounty drop rows');
  assert.ok(drops.some((row) => row.location.includes('Narmer Bounty')));

  for (const query of ['合一众塑讯块', '塑讯块', 'hyzsxk', 'heyi', 'Narmer Isoplast', 'isoplast']) {
    assert.equal(
      searchText(query, itemName(item, false), itemName(item, true), item.name, item.zh, item.id),
      true,
      `Expected query "${query}" to match 合一众塑讯块`,
    );
  }

  const calibanId = '/Lotus/Powersuits/Sentient/Sentient';
  const venatoId = '/Lotus/Weapons/Sentients/SentJointedScythe/SentJointedScytheWeapon';
  const korummId = '/Lotus/Weapons/Archon/Melee/Trident/ArchonTridentPlayerWep';
  const verdilacId = '/Lotus/Weapons/Archon/Melee/Whip/ArchonWhipPlayerWep';
  const nepheriId = '/Lotus/Weapons/Archon/Melee/DualDaggers/ArchonDualDaggersPlayerWep';

  const snapshot48: DemandSnapshot = {
    complete: true,
    counts: { [narmerId]: 48 },
    credits: 1_000_000,
    pendingRecipes: {},
    favorites: [calibanId],
    ranks: {},
    masteryAccount: { ranksComplete: true },
  };

  const demand = resourceDemand(resourceIndex, snapshot48, mergedItems);
  const rem = demand.remaining.requirements[narmerId];
  assert.ok(rem, 'Narmer Isoplast must have remaining crafting demand');
  assert.equal(rem.needed, 94);
  assert.equal(rem.owned, 48);
  assert.equal(rem.allocated, 48);
  assert.equal(rem.missing, 46);
  assert.deepEqual(rem.demandByGoal, {
    [calibanId]: 40,
    [venatoId]: 16,
    [korummId]: 16,
    [verdilacId]: 12,
    [nepheriId]: 10,
  });

  const fav = demand.favorites.requirements[narmerId];
  assert.ok(fav, 'Caliban favorite must reserve 40 Narmer Isoplast via component blueprints');
  assert.equal(fav.needed, 40);
  assert.equal(fav.missing, 0);

  const consumers = resourceConsumers(rem, mergedItems, (id) => mergedItems.get(id)?.name ?? id);
  assert.equal(consumers.length, 5);
  assert.equal(consumers[0].id, calibanId);
  assert.equal(consumers[0].quantity, 40);
});

test('resource-index.json covers collectible resources across all Warframe eras and regions', () => {
  const namesInIds = new Set(
    resourceIndex.ids.map((id) => mergedItems.get(id)?.name.toLowerCase()).filter(Boolean),
  );

  const expectedEraResources: Record<string, readonly string[]> = {
    narmer: ['Narmer Isoplast'],
    cetusAndQuills: [
      'Cetus Wisp',
      'Breath of the Eidolon',
      'Eidolon Shard',
      'Brilliant Eidolon Shard',
      'Radiant Eidolon Shard',
      'Synthetic Eidolon Shard',
      'Hemocyte Cystolith',
      'Intact Sentient Core',
      'Exceptional Sentient Core',
      'Flawless Sentient Core',
      'Grokdrul',
      'Iradite',
      'Nistlepod',
      'Maprico',
      'Condroc Wing',
      'Kuaka Spinal Claw',
      'Auron',
      'Auroxium Alloy',
      'Pyrol',
      'Pyrotic Alloy',
      'Coprun',
      'Coprite Alloy',
      'Ferros',
      'Fersteel Alloy',
      'Sentirum',
      'Radian Sentirum',
      'Nyth',
      'Heart Nyth',
      'Murkray Liver',
      'Norg Brain',
      'Cuthol Tendrils',
    ],
    fortunaAndVoxSolaris: [
      'Vega Toroid',
      'Calda Toroid',
      'Sola Toroid',
      'Crisma Toroid',
      'Lazulite Toroid',
      'Gyromag Systems',
      'Atmo Systems',
      'Repeller Systems',
      'Training Debt-Bond',
      'Shelter Debt-Bond',
      'Medical Debt-Bond',
      'Advances Debt-Bond',
      'Familial Debt-Bond',
      'Thermal Sludge',
      'Diluted Thermia',
      'Travocyte Alloy',
      'Venerdo Alloy',
      'Hespazym Alloy',
      'Zodian',
      'Radiant Zodian',
      'Thyst',
      'Marquise Thyst',
      'Scrap',
      'Echowinder Anoscopic Sensor',
      'Tink Dissipator Coil',
      'Synathid Ecosynth Analyzer',
      'Tromyzon Entroplasma',
      'Scrubber Exa Brain',
      'Longwinder Lathe Coagulant',
      'Brickie Muon Battery',
      'Mirewinder Parallel Biode',
      'Eye-Eye Rotoblade',
      'Charamote Sagan Module',
      'Kriller Thermal Laser',
      'Sapcaddy Venedo Case',
      'Recaster Neural Relay',
    ],
    deimosAndNecraloid: [
      'Scintillant',
      'Mother Token',
      'Father Token',
      'Son Token',
      'Daughter Token',
      'Otak Token',
      'Grandmother Token',
      'Seriglass Shard',
      'Orokin Orientation Matrix',
      'Orokin Ballistics Matrix',
      'Orokin Animus Matrix',
      'Thaumica',
      'Thaumic Distillate',
      'Necrathene',
      'Stellated Necrathene',
      'Embolos',
      'Cabochon Embolos',
      'Xenorhast',
      'Trapezium Xenorhast',
      'Fass Residue',
      'Vome Residue',
      'Ganglion',
      'Pustulite',
      'Lucent Teroglobe',
    ],
    zariman: [
      'Voidplume Down',
      'Voidplume Vane',
      'Voidplume Crest',
      'Voidplume Quill',
      'Voidplume Pinion',
      'Entrati Lanthorn',
      'Thrax Plasm',
      'Voidgel Orb',
    ],
    duviri: [
      'Pathos Clamp',
      'Enigma Gyrum',
      "Kullervo's Bane",
      'Maw Fang',
      'Nacreous Pebble',
      'Ariette Scale',
      'Tasoma Extract',
      'Yao Shrub',
      'Silphsela',
      'Dracroot',
      'Connla Sprout',
      'Eevani',
      'Kovnik',
      'Ueymag',
      'Rune Marrow',
      'Lamentus',
      'Aggristone',
      'Saggen Pearl',
      'Temporal Dust',
      'Scuttler Husk',
      'Dominus Aureus',
    ],
    luaDagathCitrineJadeKoumeiDante: [
      'Lua Thrax Plasm',
      'Vainthorn',
      'Belric Crystal Fragment',
      'Rania Crystal Fragment',
      'Vestigial Motes',
      'Volatile Motes',
      'Bioplasma',
      'Cortichrome',
      'Fate Pearl',
      'Vessel Capillaries',
      'Stela',
      'Fergolyte',
    ],
    sanctumAndCavia: [
      'Shrill Voca',
      'Bellow Voca',
      'Echo Voca',
      'Necracoil',
      'Entrati Obols',
      'Vosfor',
    ],
    hollvania1999: [
      'Efervon Sample',
      'Höllvanian Pitchweave Fragment',
      'Techrot Chitin',
      'Experimental Arc-Relay',
      'Techrot Motherboard',
      'Beating Heartstrings',
      'Pix Chip',
      'Live Heartcell',
      'Big Bytes Pizza',
      'Argon Burger Meal',
      'Cheddar Crowns Cereal',
      'The Countessa Comic',
      'On-lyne CD',
      "Chuggin' Along Sixpack",
      'Mood Crystal',
      '35mm Film',
    ],
    railjackSyndicateAndEndgame: [
      'Anomaly Shard',
      'Corrupted Holokey',
      'Steel Essence',
      'Vitus Essence',
      'Aya',
      'Kuva',
      'Riven Sliver',
      'Veiled Riven Cipher',
      'Riven Transmuter',
      'Nitain Extract',
      'Tellurium',
      'Argon Crystal',
      'Orokin Cell',
      'Cryotic',
      'Oxium',
      'Plastids',
      'Polymer Bundle',
      'Ferrite',
      'Neurodes',
      'Ayatan Amber Star',
      'Ayatan Cyan Star',
      'Ayatan Anasa Sculpture',
      'Asterite',
      'Titanium',
      'Nullstones',
      'Komms',
      'Aucrux Capacitors',
      'Isos',
      'Gallos Rods',
      'Bracoid',
      'Kesslers',
      'Fresnels',
      'Trachons',
      'Crimson Archon Shard',
      'Tauforged Crimson Archon Shard',
      'Universal Medallion',
      'Zenith Granum Crown',
      'Stock',
      'Orokin Ducats',
      'Forma',
      'Omni Forma',
      'Umbra Forma',
      'Kavat Genetic Code',
      'Razorback Cipher',
    ],
  };

  for (const [era, names] of Object.entries(expectedEraResources)) {
    for (const expected of names) {
      assert.equal(
        namesInIds.has(expected.toLowerCase()),
        true,
        `Missing expected ${era} resource "${expected}" in resource-index.json ids`,
      );
    }
  }
});

test('resource-index.json enforces anti-junk hygiene, 100% valid disk icons, complete leaf ingredients, and clean dropSources', () => {
  const ids = resourceIndex.ids;
  const idSet = new Set(ids);
  assert.ok(ids.length >= 500, `Expected >= 500 collectible resources, got ${ids.length}`);
  assert.equal(ids.length, idSet.size, 'resource-index.json ids must contain zero duplicates');

  const forbiddenPrefixes = [
    '/Lotus/Upgrades/Mods/FusionBundles/',
    '/Lotus/StoreItems/',
    '/Lotus/Types/StoreItems/',
    '/Lotus/Types/Gameplay/1999Wf/Gifts/',
    '/Lotus/Types/Items/ShipDecos/',
    '/Lotus/Types/Items/PhotoBooth/',
    '/Lotus/Types/Items/MiscItems/PhotoboothTile',
    '/Lotus/Types/Items/MiscItems/IncarnonAdapters/',
    '/Lotus/Types/Items/InfestedFoundry/',
  ];
  const forbiddenExact = new Set([
    '/Lotus/Types/JadeShadowsPart2Mission/Gameplay/Resources/HunhowTrinketMiscItem',
    '/Lotus/Types/Gameplay/Duviri/Resource/DuviriEndlessItem',
    '/Lotus/Types/Gameplay/Duviri/Resource/DuviriMushroomSeed',
    '/Lotus/Types/Gameplay/EntratiLab/Resources/EntratiLanthornBundle',
    '/Lotus/Types/Items/MiscItems/SteelEssence20Pack',
  ]);

  const seenNamePairs = new Map<string, string>();
  for (const id of ids) {
    assert.equal(id.startsWith('/Lotus/'), true, `Invalid non-Lotus ID: ${id}`);
    assert.equal(forbiddenExact.has(id), false, `Forbidden non-inventory/cut item leaked: ${id}`);
    for (const prefix of forbiddenPrefixes) {
      assert.equal(id.startsWith(prefix), false, `Forbidden prefix ${prefix} leaked via ${id}`);
    }

    const item = mergedItems.get(id);
    assert.ok(item, `Missing item metadata for ${id}`);
    const en = item.name.trim();
    const zh = item.zh.trim();
    assert.ok(en.length > 0 && zh.length > 0, `Missing EN/ZH name for ${id}`);
    assert.equal(en.includes('[PH]') || zh.includes('[PH]'), false, `Placeholder name leaked: ${id}`);
    assert.equal(en.startsWith('/Lotus/') || zh.startsWith('/Lotus/'), false, `Raw path name leaked: ${id}`);
    assert.equal(/<[^>]+>/.test(en) || /<[^>]+>/.test(zh), false, `Markup leaked in label: ${id}`);

    const words = en.split(' ');
    for (const word of words.slice(1)) {
      assert.equal(
        ['Of', 'The', 'And', 'In', 'For', 'To', 'Cd', 'Alu'].includes(word),
        false,
        `Casing anomaly "${word}" in "${en}" (${id})`,
      );
    }

    const pairKey = `${en}|||${zh}`;
    assert.equal(
      seenNamePairs.has(pairKey),
      false,
      `Duplicate (EN, ZH) resource pair "${en}" / "${zh}": ${seenNamePairs.get(pairKey)} vs ${id}`,
    );
    seenNamePairs.set(pairKey, id);

    assert.ok(
      (resourceIndex.descriptions?.[id] ?? '').trim().length > 0,
      `Missing EN description for ${id}`,
    );
    assert.ok(
      (resourceIndex.descriptionsZh?.[id] ?? '').trim().length > 0,
      `Missing ZH description for ${id}`,
    );
    assert.ok(
      (resourceIndex.dropSources?.[id] ?? []).length > 0,
      `Missing dropSources acquisition entries for ${id}`,
    );
  }

  for (const item of resourceIndex.items) {
    assert.ok(item.image, `Missing image path on resource-index item ${item.id}`);
    const diskPath = path.join(PUBLIC_DIR, item.image.replace(/^\//, ''));
    assert.equal(existsSync(diskPath), true, `Missing icon file on disk for ${item.id}: ${item.image}`);
    const size = statSync(diskPath).size;
    assert.ok(size > 0, `Zero-byte icon file for ${item.id}: ${item.image}`);
    assert.equal(
      hasValidImageMagic(readFileSync(diskPath)),
      true,
      `Invalid image header for ${item.id}: ${item.image}`,
    );
  }

  const blueprintSet = new Set(resourceIndex.blueprintIds);
  for (const recipe of Object.values(resourceIndex.recipes)) {
    for (const part of recipe.parts) {
      const pid = part.itemId;
      if (pid === 'credits' || pid in resourceIndex.recipes || blueprintSet.has(pid)) continue;
      const meta = mergedItems.get(pid);
      if ((meta?.maxRank ?? 0) > 0) continue;
      if (
        pid.startsWith('/Lotus/Types/Recipes/Weapons/WeaponParts/') ||
        pid.startsWith('/Lotus/Types/Recipes/Kubrow/') ||
        pid.startsWith('/Lotus/Types/Keys/')
      ) {
        continue;
      }
      assert.equal(idSet.has(pid), true, `Leaf crafting resource ${pid} missing from resource-index ids`);
    }
  }

  for (const [itemId, rows] of Object.entries(resourceIndex.dropSources ?? {})) {
    const byLocChance = new Map<string, typeof rows>();
    for (const row of rows) {
      const key = `${row.location}|||${row.chance ?? 'null'}`;
      const bucket = byLocChance.get(key) ?? [];
      bucket.push(row);
      byLocChance.set(key, bucket);
    }
    for (const bucket of byLocChance.values()) {
      const hasReward = bucket.some((r) => Boolean(r.reward));
      const missingReward = bucket.some((r) => !r.reward);
      assert.equal(
        hasReward && missingReward,
        false,
        `Shadowed no-reward duplicate drop row in ${itemId}`,
      );
    }
  }
});

test('Rust inventory sync STACKS and OPTIONAL_PROGRESSION_OWNED_GROUPS stay in strict parity with TypeScript', () => {
  const rustCollection = readFileSync(path.join(TAURI_SRC_DIR, 'collection.rs'), 'utf8');
  const rustInventory = readFileSync(path.join(TAURI_SRC_DIR, 'inventory_data.rs'), 'utf8');

  const optionalMatch = rustCollection.match(
    /pub const OPTIONAL_PROGRESSION_OWNED_GROUPS:\s*&\[&str\]\s*=\s*&\[([\s\S]*?)\];/,
  );
  assert.ok(optionalMatch, 'Could not locate OPTIONAL_PROGRESSION_OWNED_GROUPS in collection.rs');
  const rustOptionalGroups = Array.from(optionalMatch[1].matchAll(/"([^"]+)"/g), (m) => m[1]);
  assert.deepEqual(
    new Set(rustOptionalGroups),
    OPTIONAL_PROGRESSION_OWNED_GROUPS,
    'Rust and TS OPTIONAL_PROGRESSION_OWNED_GROUPS must match exactly',
  );
  assert.equal(OPTIONAL_PROGRESSION_OWNED_GROUPS.has('FusionTreasures'), true);

  const stacksMatch = rustInventory.match(/const STACKS:\s*&\[&str\]\s*=\s*&\[([\s\S]*?)\];/);
  assert.ok(stacksMatch, 'Could not locate STACKS in inventory_data.rs');
  const rustStacks = new Set(Array.from(stacksMatch[1].matchAll(/"([^"]+)"/g), (m) => m[1]));
  for (const requiredStack of ['MiscItems', 'FusionTreasures', 'Consumables', 'Recipes']) {
    assert.equal(rustStacks.has(requiredStack), true, `Missing ${requiredStack} in Rust STACKS`);
  }
  assert.match(
    rustInventory,
    /\*field\s*==\s*"FusionTreasures"[\s\S]{0,260}Some\(1\)/,
    'FusionTreasures must fallback to Some(1) for socketed sculptures omitting ItemCount',
  );

  assert.equal(
    isInventoryAvailable({ complete: false, missingOwnedGroups: ['FusionTreasures'] }),
    true,
  );
});

test('zero-recipe standing/endgame resources never leak into missing filter and render cleanly in ResourceSources SSR', () => {
  const recipeIngs = collectRecipeIngredientIds(resourceIndex.recipes);
  const steelEssenceId = '/Lotus/Types/Items/MiscItems/SteelEssence';
  const narmerId = '/Lotus/Types/Items/MiscItems/NarmerBountyResource';
  assert.equal(recipeIngs.has(steelEssenceId), false);
  assert.equal(recipeIngs.has(narmerId), true);

  const snap: DemandSnapshot = {
    complete: true,
    counts: { [narmerId]: 48, [steelEssenceId]: 250 },
    credits: 500_000,
    pendingRecipes: {},
    favorites: [],
    ranks: {},
    masteryAccount: { ranksComplete: true },
  };
  const demand = resourceDemand(resourceIndex, snap, mergedItems);
  const resourceRows = resourceIndex.ids
    .map((id) => mergedItems.get(id))
    .filter((item): item is ResourceIndexItem => Boolean(item));

  const missingOnly = filterAndSortInventoryResources(resourceRows, {
    filter: 'missing',
    order: 'shortage',
    search: '',
    matchesSearch: () => true,
    owned: (id) => snap.counts[id] ?? 0,
    remainingPlan: demand.remaining,
    displayName: (item) => item.zh || item.name,
  });
  assert.ok(missingOnly.some((item) => item.id === narmerId));
  assert.equal(
    missingOnly.some((item) => !recipeIngs.has(item.id)),
    false,
    'Zero-recipe standing/exchange tokens must never appear under Missing filter',
  );

  const ResourceSourcesMod = loadTsx('../src/ResourceSources.tsx', {
    'motion/react': {
      m: new Proxy(
        {},
        {
          get:
            (_t, tag: string) =>
            ({ children, initial: _i, animate: _a, exit: _e, transition: _tr, ...rest }: Record<string, unknown>) =>
              React.createElement(tag, rest, children as React.ReactNode),
        },
      ),
    },
    './MotionProvider': {
      useMotion: () => ({ tier: 'full', reduced: false }),
      modalBackdropProps: () => ({}),
      modalPanelProps: () => ({}),
    },
    './resourceDemand': { isInventoryAvailable },
    './baroDucatsModel': baroDucatsModel,
    './resourceSourceModel': { resourceSources: (drops: unknown[]) => drops },
    './pendingCrafts': {
      pendingCrafts: (
        _recipes: unknown,
        _bps: unknown,
        _pending: unknown,
        counts: Record<string, number>,
      ) => ({
        known: true,
        queueCaptured: true,
        ambiguous: [],
        stock: counts,
        outputs: {},
      }),
    },
    './itemNames': {
      craftingNames: (map: ReadonlyMap<string, ResourceIndexItem>, en: boolean) => (id: string) => {
        const it = map.get(id);
        return it ? (en ? it.name : it.zh || it.name) : id;
      },
    },
    './useDropLocation': { useDropLocation: () => (loc: string) => loc },
    './searchText': { searchText },
    './SearchInput': {
      default: ({ ariaLabel, className }: { ariaLabel?: string; className?: string }) =>
        React.createElement('input', { 'aria-label': ariaLabel, className }),
      __esModule: true,
    },
    './escapeStack': { useEscapeHandler: () => {} },
    './useFocusTrap': { useFocusTrap: () => {} },
    './relicImage': { relicImage: () => '/relic.png' },
    './Artwork': {
      default: ({ item }: { item?: ResourceIndexItem }) =>
        React.createElement('img', { src: item?.image ?? '', alt: item?.name ?? '' }),
      __esModule: true,
    },
    './WikiLinks': { default: () => null, __esModule: true },
    './wiki': { resolveWikiParent: () => undefined },
    './useOfficialWiki': { useOfficialWiki: () => undefined },
    './craftingUpstreamModel': { buildParentIndex: () => new Map() },
    './RelicOverview': { default: () => null, __esModule: true },
    './craftingSources': {
      loadResourceSourceData: () => Promise.resolve({ relics: [], sources: { items: {} }, failed: false }),
    },
    './miningCatalogModel': {
      MINING_ALT_SOURCE_LABELS: {},
      MINING_VENDOR_LABELS: {},
      MINING_ZONE_LABELS: {},
      RAW_MINERAL_BY_ID: new Map(),
    },
    './resourceUsageModel': {
      cleanResourceDescription,
      collectRecipeIngredientIds,
      resourceConsumers,
      resourceProgress: () => ({
        known: true,
        incomplete: false,
        needed: 94,
        covered: 48,
        missing: 46,
        percent: 51,
      }),
    },
  });

  const narmerHtml = renderToStaticMarkup(
    React.createElement(ResourceSourcesMod.default, {
      item: mergedItems.get(narmerId)!,
      items: mergedItems,
      catalog: resourceIndex,
      snapshot: snap,
      en: false,
      remainingPlan: demand.remaining,
      favoritePlan: demand.favorites,
      defaultScope: 'remaining',
      onClose: () => {},
    }),
  );
  assert.ok(narmerHtml.includes('合一众塑讯块'));
  assert.ok(narmerHtml.includes('48'));
  assert.ok(narmerHtml.includes('94'));
  assert.ok(narmerHtml.includes('46'));
  assert.ok(narmerHtml.includes('全毕业消耗'));
  assert.ok(narmerHtml.includes('Caliban'));
  assert.ok(narmerHtml.includes('夜羽'));
  assert.ok(narmerHtml.includes('resourceSourceScopeBar'));

  const steelHtml = renderToStaticMarkup(
    React.createElement(ResourceSourcesMod.default, {
      item: mergedItems.get(steelEssenceId)!,
      items: mergedItems,
      catalog: resourceIndex,
      snapshot: snap,
      en: false,
      remainingPlan: demand.remaining,
      favoritePlan: demand.favorites,
      defaultScope: 'remaining',
      onClose: () => {},
    }),
  );
  assert.ok(steelHtml.includes('钢铁精华'));
  assert.ok(steelHtml.includes('250'));
  assert.ok(steelHtml.includes('无蓝图需求'));
  assert.equal(steelHtml.includes('resourceSourceScopeBar'), false);
});

test('resource-index.json covers U45 Tau resources, PNG icons, descriptions, dropSources, and U45 equipment recipes', () => {
  const idSet = new Set(resourceIndex.ids);
  const expectedTauResources: Array<[string, string]> = [
    ['/Lotus/Types/Gameplay/TauFornax/Resources/TauFornaxResourceUniversalAmniotika', '通用羊水'],
    ['/Lotus/Types/Gameplay/TauFornax/Resources/TauFornaxResourceChimericDistillate', '嵌合蒸馏液'],
    ['/Lotus/Types/Gameplay/TauFornax/Resources/TauFornaxResourceHydraulysticFluid', '液压流体'],
    ['/Lotus/Types/Gameplay/TauFornax/Resources/TauFornaxResourceSentientVitalizer', 'Sentient 活化剂'],
    ['/Lotus/Types/Gameplay/TauPerita/Resources/TauPeritaResourceRare', '自由派感应器'],
    ['/Lotus/Types/Gameplay/TauPerita/Resources/TauPeritaResourceUncommon', '提纯拉沙利'],
    ['/Lotus/Types/Gameplay/Zariman/Resources/EntropicKuvaItem', '熵之赤毒'],
    ['/Lotus/Types/Items/MiscItems/RivenSplicer', '裂罅熔接器'],
  ];

  for (const [id, expectedZh] of expectedTauResources) {
    assert.equal(idSet.has(id), true, `Missing U45 resource ${id} in resource-index.json ids`);
    const item = mergedItems.get(id);
    assert.ok(item, `Missing U45 item metadata for ${id}`);
    assert.equal(item.zh, expectedZh);
    assert.ok(item.image, `Missing image for U45 resource ${id}`);
    const diskPath = path.join(PUBLIC_DIR, item.image.replace(/^\//, ''));
    assert.equal(existsSync(diskPath), true, `Missing disk PNG for ${id}: ${item.image}`);
    assert.equal(hasValidImageMagic(readFileSync(diskPath)), true, `Invalid image bytes for ${id}`);
    assert.ok((resourceIndex.descriptions?.[id] ?? '').trim().length > 0, `Missing EN desc for ${id}`);
    assert.ok((resourceIndex.descriptionsZh?.[id] ?? '').trim().length > 0, `Missing ZH desc for ${id}`);
    assert.ok((resourceIndex.dropSources?.[id] ?? []).length > 0, `Missing dropSources for ${id}`);
  }

  for (const eqId of [
    '/Lotus/Powersuits/Brysko/Brysko',
    '/Lotus/Powersuits/PaxDuviricus/KullervoPrime',
    '/Lotus/Weapons/Tenno/LongGuns/PrimeRauta/PrimeRauta',
    '/Lotus/Weapons/Tenno/Melee/Swords/PrimeVitrica/PrimeVitrica',
    '/Lotus/Weapons/Sentients/SentBryskoShotgun/SentBryskoShotgunPlayer',
    '/Lotus/Weapons/Sentients/SentEntBryskoFists/SentEntBryskoFistWeaponPlayer',
    '/Lotus/Weapons/Sentients/SentEntTonfa/SentEntTonfaWeapon',
  ]) {
    assert.ok(resourceIndex.recipes[eqId], `Missing U45 recipe for ${eqId}`);
  }
});
