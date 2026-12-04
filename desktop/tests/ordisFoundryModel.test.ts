import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GENERIC_BLUEPRINT_ARTWORK,
  buildFoundryOfficialNameMap,
  classifyFoundryCategory,
  defaultOrdisFoundryPreferences,
  formatFoundryReadyBatchMessage,
  formatFoundryReadyMessage,
  parseOrdisFoundryPreferences,
  reconcileFoundryCompletions,
  selectPrimaryFoundryNotice,
  serializeOrdisFoundryPreferences,
  shouldNotifyFoundryItem,
  type FoundryCatalogItemLike,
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
  assert.match(formatFoundryReadyBatchMessage(single, false), /「猛虎」/);
  assert.match(formatFoundryReadyBatchMessage(single, true), /"Tigris" has finished/);

  const two = [
    mk('夜灵 Vazarin 晶体', 'Eidolon Vazarin Lens', GENERIC_BLUEPRINT_ARTWORK),
    mk('猛虎', 'Tigris', '/reference/artwork/tigris.png'),
  ];
  assert.match(formatFoundryReadyBatchMessage(two, false), /「夜灵 Vazarin 晶体」、「猛虎」/);
  assert.match(formatFoundryReadyBatchMessage(two, true), /"Eidolon Vazarin Lens" and "Tigris" have finished/);

  const three = [...two, mk('死亡魔方', 'Dethcube')];
  assert.match(formatFoundryReadyBatchMessage(three, false), /「夜灵 Vazarin 晶体」、「猛虎」、「死亡魔方」/);
  assert.match(formatFoundryReadyBatchMessage(three, true), /"Eidolon Vazarin Lens", "Tigris", and "Dethcube"/);

  const five = [...three, mk('蛟龙', 'Wyrm'), mk('阴影', 'Shade')];
  assert.match(formatFoundryReadyBatchMessage(five, false), /「夜灵 Vazarin 晶体」、「猛虎」、「死亡魔方」等 5 件道具/);
  assert.match(formatFoundryReadyBatchMessage(five, true), /"Eidolon Vazarin Lens", "Tigris", "Dethcube" and 2 more items/);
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
