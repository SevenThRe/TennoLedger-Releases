import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyFoundryCategory,
  defaultOrdisFoundryPreferences,
  formatFoundryReadyMessage,
  parseOrdisFoundryPreferences,
  reconcileFoundryCompletions,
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
