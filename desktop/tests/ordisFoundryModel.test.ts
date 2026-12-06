import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  GENERIC_BLUEPRINT_ARTWORK,
  buildFoundryOfficialNameMap,
  classifyFoundryCategory,
  computeFoundryCardFan,
  defaultOrdisFoundryPreferences,
  formatFoundryReadyBatchMessage,
  formatFoundryReadyMessage,
  parseOrdisFoundryPreferences,
  reconcileFoundryCompletions,
  selectFoundryPreviewNotices,
  selectPrimaryFoundryNotice,
  serializeOrdisFoundryPreferences,
  shouldNotifyFoundryItem,
  type FoundryCatalogItemLike,
  type FoundryExtraMeta,
  type OrdisFoundryReadyNotice,
} from '../src/ordisFoundryModel.ts';

const SAMPLE_CATALOG: readonly FoundryCatalogItemLike[] = [
  {
    id: '/Lotus/Powersuits/Wisp/WispPrime',
    name: 'Wisp Prime',
    zh: 'Wisp Prime',
    category: 'warframe',
    image: '/reference/artwork/wisp-prime.png',
    recipe: {
      parts: [{ itemId: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint' }],
    },
  },
  {
    id: '/Lotus/Types/Items/MiscItems/Forma',
    name: 'Forma',
    zh: 'Forma',
    category: 'misc',
    image: '/reference/artwork/forma.png',
    recipe: {
      parts: [{ itemId: '/Lotus/Types/Recipes/Components/FormaBlueprint' }],
    },
  },
];

test('reconcileFoundryCompletions suppresses items finished before app startup and notifies live completions once', () => {
  const t0 = Date.parse('2026-12-03T10:00:00Z');
  const prefs = defaultOrdisFoundryPreferences();

  // Startup hydration: Wisp Prime finished 2 hours ago (must NOT notify), Forma finishes in 5 minutes (track).
  const initial = reconcileFoundryCompletions({
    prevState: null,
    scope: 'acc-1',
    entries: [
      {
        itemType: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint',
        completionAt: '2026-12-03T08:00:00Z',
      },
      {
        itemType: '/Lotus/Types/Recipes/Components/FormaBlueprint',
        completionAt: '2026-12-03T10:05:00Z',
      },
    ],
    catalog: SAMPLE_CATALOG,
    prefs,
    nowMs: t0,
  });

  assert.equal(initial.completedNotices.length, 0);
  assert.ok(initial.nextState);
  assert.equal(initial.nextState.trackedJobs.size, 1);

  // 2 minutes later: still crafting -> zero notices.
  const mid = reconcileFoundryCompletions({
    prevState: initial.nextState,
    scope: 'acc-1',
    entries: [
      {
        itemType: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint',
        completionAt: '2026-12-03T08:00:00Z',
      },
      {
        itemType: '/Lotus/Types/Recipes/Components/FormaBlueprint',
        completionAt: '2026-12-03T10:05:00Z',
      },
    ],
    catalog: SAMPLE_CATALOG,
    prefs,
    nowMs: t0 + 2 * 60_000,
  });
  assert.equal(mid.completedNotices.length, 0);

  // 6 minutes later: Forma finishes live -> emits ONE notice for Forma, still ignores pre-finished Wisp Prime!
  const finished = reconcileFoundryCompletions({
    prevState: mid.nextState,
    scope: 'acc-1',
    entries: [
      {
        itemType: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint',
        completionAt: '2026-12-03T08:00:00Z',
      },
      {
        itemType: '/Lotus/Types/Recipes/Components/FormaBlueprint',
        completionAt: '2026-12-03T10:05:00Z',
      },
    ],
    catalog: SAMPLE_CATALOG,
    prefs,
    nowMs: t0 + 6 * 60_000,
  });

  assert.equal(finished.completedNotices.length, 1);
  assert.equal(finished.completedNotices[0].itemId, '/Lotus/Types/Items/MiscItems/Forma');
  assert.equal(finished.completedNotices[0].foundryCategory, 'upgrade');
  assert.equal(finished.completedNotices[0].image, '/reference/artwork/forma.png');
  assert.ok(formatFoundryReadyMessage(finished.completedNotices[0], false).includes('Forma'));

  // Subsequent ticks must NEVER re-fire the same completed Forma.
  const repeat = reconcileFoundryCompletions({
    prevState: finished.nextState,
    scope: 'acc-1',
    entries: [
      {
        itemType: '/Lotus/Types/Recipes/Components/FormaBlueprint',
        completionAt: '2026-12-03T10:05:00Z',
      },
    ],
    catalog: SAMPLE_CATALOG,
    prefs,
    nowMs: t0 + 7 * 60_000,
  });
  assert.equal(repeat.completedNotices.length, 0);
});

test('Foundry reminder preferences support master mute, category filtering, whitelist bypass, and serialization', () => {
  const base = defaultOrdisFoundryPreferences();
  assert.equal(
    classifyFoundryCategory({
      itemId: '/Lotus/Types/Items/MiscItems/Forma',
      name: 'Forma',
      catalogCategory: 'misc',
    }),
    'upgrade',
  );
  assert.equal(
    classifyFoundryCategory({
      itemId: '/Lotus/Powersuits/Wisp/WispPrime',
      name: 'Wisp Prime',
      catalogCategory: 'warframe',
    }),
    'warframe',
  );

  // Master disabled blocks everything, even whitelisted items.
  assert.equal(
    shouldNotifyFoundryItem(
      { ...base, enabled: false, whitelistIds: ['/Lotus/Types/Items/MiscItems/Forma'] },
      '/Lotus/Types/Items/MiscItems/Forma',
      '/Lotus/Types/Recipes/Components/FormaBlueprint',
      'upgrade',
    ),
    false,
  );

  // Muted category blocks normal item, but whitelist still passes!
  const mutedUpgrade = {
    ...base,
    categories: { ...base.categories, upgrade: false },
    whitelistIds: ['/Lotus/Types/Items/MiscItems/Forma'],
  };
  assert.equal(
    shouldNotifyFoundryItem(mutedUpgrade, '/Lotus/Types/Items/MiscItems/OrokinCatalyst', 'bp', 'upgrade'),
    false,
  );
  assert.equal(
    shouldNotifyFoundryItem(
      mutedUpgrade,
      '/Lotus/Types/Items/MiscItems/Forma',
      '/Lotus/Types/Recipes/Components/FormaBlueprint',
      'upgrade',
    ),
    true,
  );

  // Whitelist-only mode blocks non-whitelisted warframes.
  const whitelistOnly = {
    ...base,
    mode: 'whitelist' as const,
    whitelistIds: ['/Lotus/Types/Items/MiscItems/Forma'],
  };
  assert.equal(
    shouldNotifyFoundryItem(whitelistOnly, '/Lotus/Powersuits/Wisp/WispPrime', 'bp', 'warframe'),
    false,
  );
  assert.equal(
    shouldNotifyFoundryItem(whitelistOnly, '/Lotus/Types/Items/MiscItems/Forma', 'bp', 'upgrade'),
    true,
  );

  const roundTrip = parseOrdisFoundryPreferences(serializeOrdisFoundryPreferences(whitelistOnly));
  assert.deepEqual(roundTrip, whitelistOnly);
});

test('reconcileFoundryCompletions resolves official names for generic Blueprint stubs and bare weapon parts', () => {
  const t0 = Date.parse('2026-12-03T13:50:00Z');
  const prefs = defaultOrdisFoundryPreferences();

  const catalogWithGenericStubAndPart: readonly FoundryCatalogItemLike[] = [
    ...SAMPLE_CATALOG,
    {
      id: '/Lotus/Types/Recipes/Lens/DefenseLensOstronBlueprint',
      name: 'Blueprint',
      zh: '',
      category: 'component',
      image: GENERIC_BLUEPRINT_ARTWORK,
    },
    {
      id: '/Lotus/Types/Recipes/Weapons/WeaponParts/DuviriRifleReceiver',
      name: 'Receiver',
      zh: '枪机',
      category: 'component',
      image: '/reference/artwork/aeolak-receiver.png',
    },
    {
      id: '/Lotus/Weapons/Tenno/LongGuns/DuviriRifle/DuviriRifle',
      name: 'Aeolak',
      zh: '风鸣',
      category: 'Primary',
      recipe: {
        parts: [
          { itemId: '/Lotus/Types/Recipes/Weapons/WeaponParts/DuviriRifleReceiver' },
        ],
      },
    },
  ];

  const officialNames = buildFoundryOfficialNameMap([
    ['/Lotus/Upgrades/Focus/DefenseLensOstron', 'Eidolon Vazarin Lens', '夜灵 Vazarin 晶体'],
    ['/Lotus/Types/Recipes/Weapons/WeaponParts/DuviriRifleReceiver', 'Aeolak Receiver', '风鸣 枪机'],
  ]);

  const initial = reconcileFoundryCompletions({
    prevState: null,
    scope: 'acc-2',
    entries: [
      {
        itemType: '/Lotus/Types/Recipes/Lens/DefenseLensOstronBlueprint',
        completionAt: '2026-12-03T13:53:41Z',
      },
      {
        itemType: '/Lotus/Types/Recipes/Weapons/WeaponParts/DuviriRifleReceiverBlueprint',
        completionAt: '2026-12-03T13:53:44Z',
      },
    ],
    catalog: catalogWithGenericStubAndPart,
    extraMeta: {
      pendingRecipeOutputs: {
        '/Lotus/Types/Recipes/Lens/DefenseLensOstronBlueprint': {
          itemId: '/Lotus/Upgrades/Focus/DefenseLensOstron',
          output: 1,
          reusable: false,
        },
        '/Lotus/Types/Recipes/Weapons/WeaponParts/DuviriRifleReceiverBlueprint': {
          itemId: '/Lotus/Types/Recipes/Weapons/WeaponParts/DuviriRifleReceiver',
          output: 1,
          reusable: false,
        },
      },
    },
    officialNames,
    prefs,
    nowMs: t0,
  });

  const finished = reconcileFoundryCompletions({
    prevState: initial.nextState,
    scope: 'acc-2',
    entries: [
      {
        itemType: '/Lotus/Types/Recipes/Lens/DefenseLensOstronBlueprint',
        completionAt: '2026-12-03T13:53:41Z',
      },
      {
        itemType: '/Lotus/Types/Recipes/Weapons/WeaponParts/DuviriRifleReceiverBlueprint',
        completionAt: '2026-12-03T13:53:44Z',
      },
    ],
    catalog: catalogWithGenericStubAndPart,
    extraMeta: {
      pendingRecipeOutputs: {
        '/Lotus/Types/Recipes/Lens/DefenseLensOstronBlueprint': {
          itemId: '/Lotus/Upgrades/Focus/DefenseLensOstron',
          output: 1,
          reusable: false,
        },
        '/Lotus/Types/Recipes/Weapons/WeaponParts/DuviriRifleReceiverBlueprint': {
          itemId: '/Lotus/Types/Recipes/Weapons/WeaponParts/DuviriRifleReceiver',
          output: 1,
          reusable: false,
        },
      },
    },
    officialNames,
    prefs,
    nowMs: t0 + 5 * 60_000,
  });

  assert.equal(finished.completedNotices.length, 2);
  assert.equal(finished.completedNotices[0].nameEn, 'Eidolon Vazarin Lens');
  assert.equal(finished.completedNotices[0].nameZh, '夜灵 Vazarin 晶体');
  assert.equal(finished.completedNotices[1].nameEn, 'Aeolak Receiver');
  assert.equal(finished.completedNotices[1].nameZh, '风鸣 枪机');

  const primary = selectPrimaryFoundryNotice(finished.completedNotices);
  assert.equal(primary.nameEn, 'Aeolak Receiver');
});

test('formatFoundryReadyBatchMessage formats single, 2-3 item, and 5 item completion batches cleanly', () => {
  const mk = (nameZh: string, nameEn: string, image?: string) => ({
    id: `n-${nameEn}`,
    itemId: `/Lotus/${nameEn}`,
    itemType: `/Lotus/Bp/${nameEn}`,
    nameEn,
    nameZh,
    foundryCategory: 'weapon' as const,
    ...(image ? { image } : {}),
    completedAtMs: 1_000,
  });

  const single = [mk('猛虎', 'Tigris', '/reference/artwork/tigris.png')];
  const singleZh = formatFoundryReadyBatchMessage(single, false);
  const singleEn = formatFoundryReadyBatchMessage(single, true);
  assert.equal(singleZh, '中枢奥迪斯完成了「猛虎」的蓝图。去铸造厂看看吧！');
  assert.equal(singleEn, 'Ordis has completed the "Tigris" blueprint. Check the Foundry!');

  const two = [
    mk('夜灵 Vazarin 晶体', 'Eidolon Vazarin Lens', GENERIC_BLUEPRINT_ARTWORK),
    mk('猛虎', 'Tigris', '/reference/artwork/tigris.png'),
  ];
  const twoZh = formatFoundryReadyBatchMessage(two, false);
  const twoEn = formatFoundryReadyBatchMessage(two, true);
  assert.equal(twoZh, '中枢奥迪斯完成了「夜灵 Vazarin 晶体」、「猛虎」的蓝图。去铸造厂看看吧！');
  assert.equal(
    twoEn,
    'Ordis has completed the "Eidolon Vazarin Lens" and "Tigris" blueprints. Check the Foundry!',
  );

  const three = [...two, mk('死亡魔方', 'Dethcube')];
  const threeZh = formatFoundryReadyBatchMessage(three, false);
  const threeEn = formatFoundryReadyBatchMessage(three, true);
  assert.equal(
    threeZh,
    '中枢奥迪斯完成了「夜灵 Vazarin 晶体」、「猛虎」、「死亡魔方」的蓝图。去铸造厂看看吧！',
  );
  assert.equal(
    threeEn,
    'Ordis has completed the "Eidolon Vazarin Lens", "Tigris", and "Dethcube" blueprints. Check the Foundry!',
  );

  const four = [...three, mk('蛟龙', 'Wyrm')];
  const fourZh = formatFoundryReadyBatchMessage(four, false);
  const fourEn = formatFoundryReadyBatchMessage(four, true);
  assert.equal(
    fourZh,
    '中枢奥迪斯完成了「夜灵 Vazarin 晶体」、「猛虎」、「死亡魔方」等 4 份蓝图。去铸造厂看看吧！',
  );
  assert.equal(
    fourEn,
    'Ordis has completed "Eidolon Vazarin Lens", "Tigris", "Dethcube" and 1 more item. Check the Foundry!',
  );

  const five = [...four, mk('阴影', 'Shade')];
  const fiveZh = formatFoundryReadyBatchMessage(five, false);
  const fiveEn = formatFoundryReadyBatchMessage(five, true);
  assert.equal(
    fiveZh,
    '中枢奥迪斯完成了「夜灵 Vazarin 晶体」、「猛虎」、「死亡魔方」等 5 份蓝图。去铸造厂看看吧！',
  );
  assert.equal(
    fiveEn,
    'Ordis has completed "Eidolon Vazarin Lens", "Tigris", "Dethcube" and 2 more items. Check the Foundry!',
  );

  const bannedRe = /占着炉子|占炉子|炉子吃灰|嫌挤|开仓库|蹲好了|crowd the bench|gathers dust/i;
  for (const text of [singleZh, singleEn, twoZh, twoEn, threeZh, threeEn, fourZh, fourEn, fiveZh, fiveEn]) {
    assert.doesNotMatch(text, bannedRe);
  }
});

test('reconcileFoundryCompletions resolves quest/key/gear items from resource-index foundryItems with on-disk artwork', () => {
  const publicDir = path.resolve(import.meta.dirname, '..', 'public');
  const resourceIndex = JSON.parse(
    fs.readFileSync(path.join(publicDir, 'resource-index.json'), 'utf8'),
  ) as NonNullable<FoundryExtraMeta>;

  const t0 = Date.parse('2026-12-06T00:00:00Z');
  const prefs = defaultOrdisFoundryPreferences();

  const probeRecipes = [
    {
      itemType: '/Lotus/Types/Recipes/WarframeRecipes/ChromaBeaconABlueprint',
      expectedZh: '焦灼信标',
      expectedEn: 'Scorched Beacon',
    },
    {
      itemType: '/Lotus/Types/Recipes/WarframeRecipes/ChromaBeaconBBlueprint',
      expectedZh: 'CHROMA 印记',
      expectedEn: 'Chroma Signal',
    },
    {
      itemType: '/Lotus/Types/StoreItems/Consumables/CipherBlueprint',
      expectedZh: '破解器',
      expectedEn: 'Cipher',
    },
  ];

  const entries = probeRecipes.map((r, idx) => ({
    itemType: r.itemType,
    completionAt: new Date(t0 + (idx + 1) * 60_000).toISOString(),
  }));

  const initial = reconcileFoundryCompletions({
    prevState: null,
    scope: 'acc-quest',
    entries,
    catalog: SAMPLE_CATALOG,
    extraMeta: resourceIndex,
    prefs,
    nowMs: t0,
  });
  assert.equal(initial.completedNotices.length, 0);

  const finished = reconcileFoundryCompletions({
    prevState: initial.nextState,
    scope: 'acc-quest',
    entries,
    catalog: SAMPLE_CATALOG,
    extraMeta: resourceIndex,
    prefs,
    nowMs: t0 + 10 * 60_000,
  });

  assert.equal(finished.completedNotices.length, probeRecipes.length);
  for (const probe of probeRecipes) {
    const notice = finished.completedNotices.find(n => n.itemType === probe.itemType);
    assert.ok(notice, `missing notice for ${probe.itemType}`);
    assert.equal(notice.nameZh, probe.expectedZh);
    assert.equal(notice.nameEn, probe.expectedEn);
    assert.ok(notice.image, `missing artwork path for ${probe.itemType}`);
    assert.notEqual(notice.image, GENERIC_BLUEPRINT_ARTWORK);
    const artworkDiskPath = path.join(publicDir, notice.image.replace(/^\/+/, ''));
    assert.ok(fs.existsSync(artworkDiskPath), `artwork missing on disk: ${artworkDiskPath}`);
    assert.ok(fs.statSync(artworkDiskPath).size > 100);
  }

  const beaconNotice = finished.completedNotices.find(
    n => n.itemType === '/Lotus/Types/Recipes/WarframeRecipes/ChromaBeaconABlueprint',
  )!;
  assert.equal(
    formatFoundryReadyMessage(beaconNotice, false),
    '中枢奥迪斯完成了「焦灼信标」的蓝图。去铸造厂看看吧！',
  );
  assert.equal(
    formatFoundryReadyMessage(beaconNotice, true),
    'Ordis has completed the "Scorched Beacon" blueprint. Check the Foundry!',
  );
});

test('reconcileFoundryCompletions upgrades generic blueprint artwork using foundryItems metadata', () => {
  const t0 = Date.parse('2026-12-06T01:00:00Z');
  const prefs = defaultOrdisFoundryPreferences();
  const catalogWithGenericImage: readonly FoundryCatalogItemLike[] = [
    {
      id: '/Lotus/Types/Recipes/WarframeRecipes/ChromaBeaconAComponent',
      name: 'Blueprint',
      zh: '',
      category: 'misc',
      image: GENERIC_BLUEPRINT_ARTWORK,
    },
  ];
  const extraMeta: FoundryExtraMeta = {
    pendingRecipeOutputs: {
      '/Lotus/Types/Recipes/WarframeRecipes/ChromaBeaconABlueprint': {
        itemId: '/Lotus/Types/Recipes/WarframeRecipes/ChromaBeaconAComponent',
        output: 1,
        reusable: false,
      },
    },
    foundryItems: {
      '/Lotus/Types/Recipes/WarframeRecipes/ChromaBeaconAComponent': {
        en: 'Scorched Beacon',
        zh: '焦灼信标',
        image: '/reference/artwork/3e2ece21942e38b655d9502b.png',
      },
    },
  };
  const entries = [
    {
      itemType: '/Lotus/Types/Recipes/WarframeRecipes/ChromaBeaconABlueprint',
      completionAt: new Date(t0 + 60_000).toISOString(),
    },
  ];

  const initial = reconcileFoundryCompletions({
    prevState: null,
    scope: 'acc-upgrade-img',
    entries,
    catalog: catalogWithGenericImage,
    extraMeta,
    prefs,
    nowMs: t0,
  });
  const finished = reconcileFoundryCompletions({
    prevState: initial.nextState,
    scope: 'acc-upgrade-img',
    entries,
    catalog: catalogWithGenericImage,
    extraMeta,
    prefs,
    nowMs: t0 + 120_000,
  });

  assert.equal(finished.completedNotices.length, 1);
  assert.equal(finished.completedNotices[0].nameZh, '焦灼信标');
  assert.equal(finished.completedNotices[0].nameEn, 'Scorched Beacon');
  assert.equal(finished.completedNotices[0].image, '/reference/artwork/3e2ece21942e38b655d9502b.png');
});

test('classifyFoundryCategory classifies Excalibur Umbra, Skiajati, Umbra Forma, and explicit categories accurately', () => {
  assert.equal(
    classifyFoundryCategory({
      itemId: '/Lotus/Powersuits/Excalibur/ExcaliburUmbra',
      name: 'Excalibur Umbra',
      catalogCategory: 'warframe',
    }),
    'warframe',
  );
  assert.equal(
    classifyFoundryCategory({
      itemId: '/Lotus/Weapons/Tenno/Melee/Swords/UmbraKatana/UmbraKatana',
      itemType: '/Lotus/Types/Recipes/Weapons/UmbraKatanaBlueprint',
      name: 'Skiajati',
      catalogCategory: 'Melee',
    }),
    'weapon',
  );
  // Even without catalogCategory, bare "umbra" must not trigger upgrade classification.
  assert.equal(
    classifyFoundryCategory({
      itemId: '/Lotus/Powersuits/Excalibur/ExcaliburUmbra',
      name: 'Excalibur Umbra',
    }),
    'misc',
  );
  // Real Umbra Forma and other Forma variants still classify as upgrade.
  assert.equal(
    classifyFoundryCategory({
      itemId: '/Lotus/Types/Items/MiscItems/UmbraForma',
      name: 'Umbra Forma',
      catalogCategory: 'misc',
    }),
    'upgrade',
  );
  assert.equal(
    classifyFoundryCategory({
      itemId: '/Lotus/Types/Recipes/Components/FormaBlueprint',
      catalogCategory: 'misc',
    }),
    'upgrade',
  );
  assert.equal(
    classifyFoundryCategory({
      itemId: '/Lotus/Types/Items/MiscItems/AuraForma',
      name: 'Aura Forma',
    }),
    'upgrade',
  );
  // Substring "forma" inside another word must not trigger upgrade classification.
  assert.equal(
    classifyFoundryCategory({
      itemId: '/Lotus/Types/Items/MiscItems/TransformationCore',
      name: 'Transformation Core',
      catalogCategory: 'misc',
    }),
    'misc',
  );
  // Explicit companion category takes precedence over heuristic regex.
  assert.equal(
    classifyFoundryCategory({
      itemId: '/Lotus/Types/Sentinels/SentinelPowersuits/ExilusDrone',
      name: 'Exilus Drone',
      catalogCategory: 'Sentinel',
    }),
    'companion',
  );
});

test('selectFoundryPreviewNotices handles 0, 1, 2, 3, and 5 items, deduplicates by itemId, prioritizes non-generic artwork, and computes overflowCount', () => {
  const mkNotice = (
    suffix: string,
    opts: { itemId?: string; image?: string; imageUrl?: string } = {},
  ): OrdisFoundryReadyNotice => ({
    id: `foundry-${suffix}`,
    itemId: opts.itemId ?? `/Lotus/Items/${suffix}`,
    itemType: `/Lotus/Recipes/${suffix}Blueprint`,
    nameEn: `Item ${suffix}`,
    nameZh: `物品 ${suffix}`,
    foundryCategory: 'weapon',
    ...(opts.image !== undefined ? { image: opts.image } : {}),
    ...(opts.imageUrl !== undefined ? { imageUrl: opts.imageUrl } : {}),
    completedAtMs: 1_000,
  });

  // 0 items
  assert.deepEqual(selectFoundryPreviewNotices([]), {
    items: [],
    totalCount: 0,
    overflowCount: 0,
  });

  // 1 item
  const one = [mkNotice('A', { image: '/reference/artwork/a.png' })];
  const sel1 = selectFoundryPreviewNotices(one);
  assert.equal(sel1.items.length, 1);
  assert.equal(sel1.items[0].itemId, '/Lotus/Items/A');
  assert.equal(sel1.totalCount, 1);
  assert.equal(sel1.overflowCount, 0);

  // 2 items
  const two = [
    mkNotice('A', { image: '/reference/artwork/a.png' }),
    mkNotice('B', { image: '/reference/artwork/b.png' }),
  ];
  const sel2 = selectFoundryPreviewNotices(two);
  assert.deepEqual(
    sel2.items.map(n => n.itemId),
    ['/Lotus/Items/A', '/Lotus/Items/B'],
  );
  assert.equal(sel2.totalCount, 2);
  assert.equal(sel2.overflowCount, 0);

  // 3 items
  const three = [...two, mkNotice('C', { image: '/reference/artwork/c.png' })];
  const sel3 = selectFoundryPreviewNotices(three);
  assert.deepEqual(
    sel3.items.map(n => n.itemId),
    ['/Lotus/Items/A', '/Lotus/Items/B', '/Lotus/Items/C'],
  );
  assert.equal(sel3.totalCount, 3);
  assert.equal(sel3.overflowCount, 0);

  // 5 items: capped at 3 with overflowCount = 2
  const five = [
    ...three,
    mkNotice('D', { image: '/reference/artwork/d.png' }),
    mkNotice('E', { image: '/reference/artwork/e.png' }),
  ];
  const sel5 = selectFoundryPreviewNotices(five);
  assert.deepEqual(
    sel5.items.map(n => n.itemId),
    ['/Lotus/Items/A', '/Lotus/Items/B', '/Lotus/Items/C'],
  );
  assert.equal(sel5.totalCount, 5);
  assert.equal(sel5.overflowCount, 2);

  // Non-generic artwork priority (including imageUrl) over GENERIC_BLUEPRINT_ARTWORK and missing artwork
  const mixed = [
    mkNotice('Gen1', { image: GENERIC_BLUEPRINT_ARTWORK }),
    mkNotice('NoImg'),
    mkNotice('Art1', { image: '/reference/artwork/art1.png' }),
    mkNotice('ArtUrl', { image: GENERIC_BLUEPRINT_ARTWORK, imageUrl: 'https://cdn.example/art2.png' }),
    mkNotice('Gen2', { image: GENERIC_BLUEPRINT_ARTWORK }),
  ];
  const selMixed = selectFoundryPreviewNotices(mixed);
  assert.deepEqual(
    selMixed.items.map(n => n.itemId),
    ['/Lotus/Items/Art1', '/Lotus/Items/ArtUrl', '/Lotus/Items/Gen1'],
  );
  assert.equal(selMixed.totalCount, 5);
  assert.equal(selMixed.overflowCount, 2);

  // Deduplication by itemId upgrades generic artwork to non-generic and tracks totalCount/overflowCount
  const withDupes = [
    mkNotice('Forma1', { itemId: '/Lotus/Items/Forma', image: GENERIC_BLUEPRINT_ARTWORK }),
    mkNotice('Forma2', { itemId: '/Lotus/Items/Forma', image: '/reference/artwork/forma.png' }),
    mkNotice('Wisp', { itemId: '/Lotus/Items/Wisp', image: '/reference/artwork/wisp.png' }),
    mkNotice('WispDup', { itemId: '/Lotus/Items/Wisp' }),
  ];
  const selDupes = selectFoundryPreviewNotices(withDupes);
  assert.equal(selDupes.items.length, 2);
  assert.equal(selDupes.items[0].itemId, '/Lotus/Items/Forma');
  assert.equal(selDupes.items[0].image, '/reference/artwork/forma.png');
  assert.equal(selDupes.items[1].itemId, '/Lotus/Items/Wisp');
  assert.equal(selDupes.items[1].image, '/reference/artwork/wisp.png');
  assert.equal(selDupes.totalCount, 4);
  assert.equal(selDupes.overflowCount, 2);

  // maxCount clamping: caps at 3 max and 1 min
  assert.equal(selectFoundryPreviewNotices(five, 10).items.length, 3);
  assert.equal(selectFoundryPreviewNotices(five, 2).items.length, 2);
  assert.equal(selectFoundryPreviewNotices(five, 2).overflowCount, 3);
  assert.equal(selectFoundryPreviewNotices(five, 0).items.length, 1);
  assert.equal(selectFoundryPreviewNotices(five, Number.NaN).items.length, 3);
});

test('computeFoundryCardFan returns non-flat fanned transforms for 0, 1, 2, 3, and 5 cards', () => {
  // 0 / negative / NaN -> empty
  assert.deepEqual(computeFoundryCardFan(0), []);
  assert.deepEqual(computeFoundryCardFan(-2), []);
  assert.deepEqual(computeFoundryCardFan(Number.NaN), []);

  // 1 card -> centered flat pose
  const fan1 = computeFoundryCardFan(1);
  assert.equal(fan1.length, 1);
  assert.equal(fan1[0].tx, 0);
  assert.equal(fan1[0].ty, 0);
  assert.equal(fan1[0].rotDeg, 0);
  assert.equal(fan1[0].scale, 1);
  assert.equal(fan1[0].zIndex, 1);

  // 2 cards -> opposing fan tilt & offset, non-flat, front card on top
  const fan2 = computeFoundryCardFan(2);
  assert.equal(fan2.length, 2);
  assert.ok(fan2[0].tx < 0 && fan2[1].tx > 0);
  assert.ok(fan2[0].rotDeg < 0 && fan2[1].rotDeg > 0);
  assert.notEqual(fan2[0].ty, fan2[1].ty);
  assert.ok(fan2[1].zIndex > fan2[0].zIndex);
  assert.ok(fan2[0].hoverTx < fan2[0].tx && fan2[1].hoverTx > fan2[1].tx);
  assert.ok(fan2[0].hoverRotDeg < fan2[0].rotDeg && fan2[1].hoverRotDeg > fan2[1].rotDeg);

  // 3 cards -> center hero on top (zIndex 3), symmetric tilted left/right wings
  const fan3 = computeFoundryCardFan(3);
  assert.equal(fan3.length, 3);
  const [center, left, right] = fan3;
  assert.equal(center.tx, 0);
  assert.equal(center.rotDeg, 0);
  assert.equal(center.zIndex, 3);
  assert.ok(center.zIndex > left.zIndex && center.zIndex > right.zIndex);
  assert.ok(center.ty < left.ty && center.ty < right.ty);
  assert.ok(left.tx < 0 && right.tx > 0);
  assert.equal(Math.abs(left.tx), Math.abs(right.tx));
  assert.ok(left.rotDeg < 0 && right.rotDeg > 0);
  assert.equal(Math.abs(left.rotDeg), Math.abs(right.rotDeg));
  assert.ok(left.hoverTx < left.tx && right.hoverTx > right.tx);
  assert.ok(left.hoverRotDeg < left.rotDeg && right.hoverRotDeg > right.rotDeg);
  assert.ok(center.hoverTy < center.ty);

  // 5 cards -> clamped to 3-card fan poses
  const fan5 = computeFoundryCardFan(5);
  assert.equal(fan5.length, 3);
  assert.deepEqual(fan5, fan3);
});

test('formatFoundryReadyMessage and formatFoundryReadyBatchMessage support daklo and cephalon while keeping sentinel unchanged', () => {
  const mk = (nameZh: string, nameEn: string): OrdisFoundryReadyNotice => ({
    id: `n-${nameEn}`,
    itemId: `/Lotus/${nameEn}`,
    itemType: `/Lotus/Bp/${nameEn}`,
    nameEn,
    nameZh,
    foundryCategory: 'warframe',
    completedAtMs: 1_000,
  });

  const single = mk('Wisp Prime', 'Wisp Prime');
  const two = [single, mk('福马', 'Forma')];
  const four = [...two, mk('猛虎', 'Tigris'), mk('蛟龙', 'Wyrm')];
  const bannedRe = /占着炉子|占炉子|炉子吃灰|嫌挤|开仓库|蹲好了|crowd the bench|gathers dust/i;
  const ordisLeakRe = /奥迪斯|中枢|指挥官|Ordis|Cephalon|Operator/i;

  for (const en of [false, true]) {
    assert.equal(formatFoundryReadyMessage(single, en), formatFoundryReadyMessage(single, en, 'sentinel'));
    assert.equal(formatFoundryReadyBatchMessage(two, en), formatFoundryReadyBatchMessage(two, en, 'sentinel'));
    assert.equal(formatFoundryReadyBatchMessage(four, en), formatFoundryReadyBatchMessage(four, en, 'sentinel'));

    for (const batch of [[single], two, four]) {
      const sentinelVariants = new Set<string>();
      const cephalonVariants = new Set<string>();

      for (const seed of [0, 1, 2, 3, -1, Number.NaN]) {
        const sentinelMsg = formatFoundryReadyBatchMessage(batch, en, 'sentinel', seed);
        const cephalonMsg = formatFoundryReadyBatchMessage(batch, en, 'cephalon', seed);
        sentinelVariants.add(sentinelMsg);
        cephalonVariants.add(cephalonMsg);

        assert.notEqual(sentinelMsg, cephalonMsg);
        assert.ok(sentinelMsg.includes('Wisp Prime'));
        assert.ok(cephalonMsg.includes('Wisp Prime'));
        if (batch.length > 1) {
          assert.ok(sentinelMsg.includes(en ? 'Forma' : '福马'));
          assert.ok(cephalonMsg.includes(en ? 'Forma' : '福马'));
        }
        assert.doesNotMatch(sentinelMsg, bannedRe);
        assert.doesNotMatch(cephalonMsg, bannedRe);
        assert.ok(cephalonMsg.includes(en ? 'Operator' : '指挥官'));
      }

      assert.equal(sentinelVariants.size, 4);
      assert.equal(cephalonVariants.size, 3);
      assert.equal(
        formatFoundryReadyBatchMessage(batch, en, 'sentinel', Number.NaN),
        formatFoundryReadyBatchMessage(batch, en, 'sentinel', 0),
      );
      assert.equal(
        formatFoundryReadyBatchMessage(batch, en, 'cephalon', Number.NaN),
        formatFoundryReadyBatchMessage(batch, en, 'cephalon', 0),
      );

      const sentinelMsg = formatFoundryReadyBatchMessage(batch, en);
      const dakloMsg = formatFoundryReadyBatchMessage(batch, en, 'daklo');
      const cephalonMsg = formatFoundryReadyBatchMessage(batch, en, 'cephalon');
      const dafeiyuMsg = formatFoundryReadyBatchMessage(batch, en, 'dafeiyu');

      assert.notEqual(dakloMsg, sentinelMsg);
      assert.notEqual(cephalonMsg, sentinelMsg);
      assert.notEqual(dafeiyuMsg, sentinelMsg);
      assert.notEqual(dakloMsg, cephalonMsg);
      assert.notEqual(dafeiyuMsg, dakloMsg);
      assert.ok(dakloMsg.includes('Wisp Prime'));
      assert.ok(cephalonMsg.includes('Wisp Prime'));
      assert.ok(dafeiyuMsg.includes('Wisp Prime'));
      assert.doesNotMatch(dakloMsg, bannedRe);
      assert.doesNotMatch(cephalonMsg, bannedRe);
      assert.doesNotMatch(dafeiyuMsg, bannedRe);
      assert.doesNotMatch(dakloMsg, ordisLeakRe);
      assert.doesNotMatch(dafeiyuMsg, ordisLeakRe);
      if (en) {
        assert.ok(dakloMsg.includes('Tenno'));
        assert.ok(cephalonMsg.includes('Operator'));
      } else {
        assert.ok(dakloMsg.includes('腾诺'));
        assert.ok(cephalonMsg.includes('指挥官'));
        assert.ok(dafeiyuMsg.includes('主人'));
      }
    }
  }
});
