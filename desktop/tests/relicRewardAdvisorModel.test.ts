import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FORMA_BLUEPRINT_ID,
  buildIntactChanceMap,
  collectParentBlueprintIds,
  formatRelicRewardPrice,
  inferRelicRewardRarity,
  isRelicRewardInFoundry,
  mergeRelicRewardPrices,
  rankRelicRewardChoices,
  type RelicRewardCandidate,
} from '../src/relicRewardAdvisorModel.ts';

function makeCandidate(
  index: number,
  overrides: Partial<RelicRewardCandidate>,
): RelicRewardCandidate {
  return {
    index,
    itemId: `/Lotus/Types/Recipes/Test/Part${index}`,
    label: `Prime Part ${index}`,
    parentId: `/Lotus/Powersuits/Test/Frame${index}`,
    parentMaxRank: 30,
    parentRank: 30,
    ranksComplete: true,
    parentOwnedCount: 1,
    parentInFoundry: false,
    partOwnedCount: 0,
    partNeededCount: 1,
    favorite: false,
    vaulted: false,
    price: 10,
    ducats: 15,
    intactChance: 25.33,
    ...overrides,
  };
}

test('inferRelicRewardRarity classifies Forma, Gold, Silver, Bronze, and Unknown cleanly', () => {
  assert.deepEqual(inferRelicRewardRarity(FORMA_BLUEPRINT_ID, 0, 25.33), {
    rarity: 'forma',
    rank: 0,
  });
  assert.deepEqual(inferRelicRewardRarity('/part/gold', 100, 2), {
    rarity: 'gold',
    rank: 3,
  });
  assert.deepEqual(inferRelicRewardRarity('/part/gold-chance', null, 2), {
    rarity: 'gold',
    rank: 3,
  });
  assert.deepEqual(inferRelicRewardRarity('/part/silver', 45, 11), {
    rarity: 'silver',
    rank: 2,
  });
  assert.deepEqual(inferRelicRewardRarity('/part/silver-65', 65, 11), {
    rarity: 'silver',
    rank: 2,
  });
  assert.deepEqual(inferRelicRewardRarity('/part/bronze', 15, 25.33), {
    rarity: 'bronze',
    rank: 1,
  });
  assert.deepEqual(inferRelicRewardRarity('/part/unknown', null, null), {
    rarity: 'unknown',
    rank: 0,
  });
});

test('unmastered and not-in-foundry item beats higher-priced already-mastered item', () => {
  const advice = rankRelicRewardChoices([
    makeCandidate(0, {
      label: 'Glaive Prime Blade',
      parentRank: 30,
      parentOwnedCount: 1,
      vaulted: true,
      price: 85,
      ducats: 100,
      intactChance: 2,
    }),
    makeCandidate(1, {
      label: 'Gauss Prime Systems',
      parentRank: null,
      ranksComplete: true,
      parentOwnedCount: 0,
      parentInFoundry: false,
      partOwnedCount: 0,
      price: 25,
      ducats: 100,
      intactChance: 2,
    }),
  ]);

  assert.equal(advice.bestIndex, 1);
  assert.equal(advice.anyNeedsProgression, true);
  assert.equal(advice.best?.needsForProgression, true);
  assert.match(advice.bestReasonZh, /未精通且未在制造/);
  assert.match(advice.ordisLineZh, /Gauss Prime Systems/);
  assert.match(advice.ordisLineEn, /Unmastered & needed/);
});

test('unmastered item already being crafted in Foundry (pendingRecipes) does not override a truly needed item', () => {
  const pendingRecipes = {
    '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint': 1,
    '/Lotus/Types/Recipes/WarframeRecipes/ProteaPrimeSystemsBlueprint': 1,
  };
  const bpIds = collectParentBlueprintIds(
    [{ itemId: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint' }],
    'wisp_prime_set',
    [{ itemId: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeBlueprint', slug: 'wisp_prime_blueprint' }],
  );

  assert.equal(
    isRelicRewardInFoundry(pendingRecipes, {
      parentId: '/Lotus/Powersuits/Wisp/WispPrime',
      itemId: '/Lotus/Types/Recipes/WarframeRecipes/WispPrimeChassisBlueprint',
      parentBlueprintIds: bpIds,
    }),
    true,
  );
  assert.equal(
    isRelicRewardInFoundry(pendingRecipes, {
      parentId: '/Lotus/Powersuits/Protea/ProteaPrime',
      itemId: '/Lotus/Types/Recipes/WarframeRecipes/ProteaPrimeSystemsBlueprint',
      parentBlueprintIds: [],
    }),
    true,
  );

  const advice = rankRelicRewardChoices([
    makeCandidate(0, {
      label: 'Wisp Prime Chassis',
      parentRank: 0,
      parentOwnedCount: 0,
      parentInFoundry: true,
      price: 60,
      ducats: 100,
      intactChance: 2,
    }),
    makeCandidate(1, {
      label: 'Sevagoth Prime Neuroptics',
      parentRank: 0,
      parentOwnedCount: 0,
      parentInFoundry: false,
      partOwnedCount: 0,
      price: 15,
      ducats: 45,
      intactChance: 11,
    }),
  ]);

  assert.equal(advice.bestIndex, 1);
  assert.equal(advice.best?.label, 'Sevagoth Prime Neuroptics');
});

test('3 options with 2 unmastered: prefers higher rarity, applies vaulted bonus on close prices, and allows huge price override', () => {
  // Gold beats Silver when both are unmastered and price difference is moderate
  const byRarity = rankRelicRewardChoices([
    makeCandidate(0, {
      label: 'Owned Expensive',
      parentRank: 30,
      parentOwnedCount: 1,
      price: 90,
      ducats: 100,
      intactChance: 2,
    }),
    makeCandidate(1, {
      label: 'Unmastered Silver',
      parentRank: 0,
      parentOwnedCount: 0,
      price: 22,
      ducats: 45,
      intactChance: 11,
    }),
    makeCandidate(2, {
      label: 'Unmastered Gold',
      parentRank: 0,
      parentOwnedCount: 0,
      price: 30,
      ducats: 100,
      intactChance: 2,
    }),
  ]);
  assert.equal(byRarity.bestIndex, 2);

  // Same rarity: vaulted wins tie or close price within 4p
  const byVaultedTie = rankRelicRewardChoices([
    makeCandidate(0, {
      label: 'Unvaulted Silver 20p',
      parentRank: 0,
      parentOwnedCount: 0,
      vaulted: false,
      price: 20,
      ducats: 45,
      intactChance: 11,
    }),
    makeCandidate(1, {
      label: 'Vaulted Silver 18p',
      parentRank: 0,
      parentOwnedCount: 0,
      vaulted: true,
      price: 18,
      ducats: 45,
      intactChance: 11,
    }),
  ]);
  assert.equal(byVaultedTie.bestIndex, 1);

  // Overwhelming price advantage (>= 25p diff AND >= 2x price) overrides lower rarity
  const byHugePrice = rankRelicRewardChoices([
    makeCandidate(0, {
      label: 'Cheap Gold',
      parentRank: 0,
      parentOwnedCount: 0,
      price: 15,
      ducats: 100,
      intactChance: 2,
    }),
    makeCandidate(1, {
      label: 'Expensive Vaulted Silver',
      parentRank: 0,
      parentOwnedCount: 0,
      vaulted: true,
      price: 55,
      ducats: 45,
      intactChance: 11,
    }),
  ]);
  assert.equal(byHugePrice.bestIndex, 1);
});

test('all items owned or mastered: chooses highest price, with vaulted winning ties and close prices', () => {
  const byPrice = rankRelicRewardChoices([
    makeCandidate(0, { label: 'Part A', price: 12, ducats: 15, vaulted: true }),
    makeCandidate(1, { label: 'Part B', price: 48, ducats: 100, vaulted: false }),
    makeCandidate(2, { label: 'Part C', price: 24, ducats: 45, vaulted: true }),
  ]);
  assert.equal(byPrice.bestIndex, 1);
  assert.equal(byPrice.anyNeedsProgression, false);
  assert.match(byPrice.bestReasonZh, /全员已有\/已精通/);
  assert.match(byPrice.bestReasonZh, /最高价/);

  // Close price within <= 3p: vaulted wins
  const byCloseVaulted = rankRelicRewardChoices([
    makeCandidate(0, { label: 'Unvaulted 32p', price: 32, ducats: 45, vaulted: false }),
    makeCandidate(1, { label: 'Vaulted 30p', price: 30, ducats: 45, vaulted: true }),
  ]);
  assert.equal(byCloseVaulted.bestIndex, 1);
  assert.match(byCloseVaulted.bestReasonZh, /已入库/);

  // Larger gap (> 3p): higher price wins even over vaulted
  const byClearPrice = rankRelicRewardChoices([
    makeCandidate(0, { label: 'Unvaulted 35p', price: 35, ducats: 45, vaulted: false }),
    makeCandidate(1, { label: 'Vaulted 30p', price: 30, ducats: 45, vaulted: true }),
  ]);
  assert.equal(byClearPrice.bestIndex, 0);
});

test('Forma Blueprint is never flagged as unmastered Prime progression and loses to priced Prime parts', () => {
  const advice = rankRelicRewardChoices([
    makeCandidate(0, {
      itemId: FORMA_BLUEPRINT_ID,
      label: 'Forma Blueprint',
      parentId: '/Lotus/Types/Items/MiscItems/Forma',
      parentMaxRank: 30,
      parentRank: 0,
      parentOwnedCount: 0,
      price: null,
      ducats: null,
      intactChance: 25.33,
    }),
    makeCandidate(1, {
      label: 'Lex Prime Barrel',
      parentRank: 30,
      parentOwnedCount: 1,
      price: 5,
      ducats: 15,
      intactChance: 25.33,
    }),
  ]);

  assert.equal(advice.bestIndex, 1);
  assert.equal(advice.anyNeedsProgression, false);
  const formaEval = advice.ranked.find(r => r.index === 0);
  assert.equal(formaEval?.isForma, true);
  assert.equal(formaEval?.needsForProgression, false);
});

test('missing ranksComplete / unknown inventory degrades safely to price + vaulted without false unmastered claims', () => {
  const advice = rankRelicRewardChoices([
    makeCandidate(0, {
      label: 'Cheap Unsynced Part',
      parentRank: null,
      ranksComplete: false,
      parentOwnedCount: null,
      partOwnedCount: null,
      price: 8,
      ducats: 100,
      intactChance: 2,
      vaulted: false,
    }),
    makeCandidate(1, {
      label: 'Expensive Vaulted Part',
      parentRank: null,
      ranksComplete: false,
      parentOwnedCount: null,
      partOwnedCount: null,
      price: 42,
      ducats: 45,
      intactChance: 11,
      vaulted: true,
    }),
  ]);

  assert.equal(advice.anyNeedsProgression, false);
  assert.equal(advice.bestIndex, 1);
  assert.equal(advice.best?.parentMastered, null);
  assert.doesNotMatch(advice.bestReasonZh, /未精通/);
  assert.doesNotMatch(advice.bestReasonZh, /全员已有/);
});

test('buildIntactChanceMap averages Intact relic chances and ignores non-Intact refinements and Forma', () => {
  const map = buildIntactChanceMap([
    {
      refinement: 'Radiant',
      rewards: [{ id: '/part/a', chance: 10 }],
    },
    {
      refinement: 'Intact',
      rewards: [
        { id: '/part/a', chance: 2 },
        { id: '/part/b', chance: 11 },
        { id: FORMA_BLUEPRINT_ID, chance: 25.33 },
      ],
    },
    {
      refinement: 'Intact',
      rewards: [
        { id: '/part/a', chance: 2 },
        { id: '/part/b', chance: 25.33 },
      ],
    },
  ]);

  assert.equal(map['/part/a'], 2);
  assert.equal(map['/part/b'], 18.17);
  assert.equal(map[FORMA_BLUEPRINT_ID], undefined);
});

test('all-owned ducat tie-break prefers 65/100 ducats over 15 ducats when prices are within 1p, and screenshot scenario picks Baza Prime BP', () => {
  // Exact screenshot scenario once Athodai Prime Blueprint is accurately priced (4.5p instead of 17p)
  const screenshotAdvice = rankRelicRewardChoices([
    makeCandidate(0, {
      label: '苍鹰 Prime 蓝图',
      parentOwnedCount: 0,
      partOwnedCount: 1,
      partNeededCount: 1,
      vaulted: true,
      price: 7,
      ducats: 65,
      intactChance: 4,
    }),
    makeCandidate(1, {
      label: '逐电 Prime 枪机',
      parentOwnedCount: 1,
      partOwnedCount: 1,
      vaulted: true,
      price: 5,
      ducats: 15,
      intactChance: 25.33,
    }),
    makeCandidate(2, {
      label: '阿索代 Prime 蓝图',
      parentOwnedCount: 1,
      partOwnedCount: 0,
      vaulted: false,
      price: 4.5,
      ducats: 15,
      intactChance: 25.33,
    }),
    makeCandidate(3, {
      label: '布莱顿 Prime 蓝图',
      parentOwnedCount: 1,
      partOwnedCount: 0,
      vaulted: false,
      price: 2,
      ducats: 25,
      intactChance: 25.33,
    }),
  ]);
  assert.equal(screenshotAdvice.bestIndex, 0);
  assert.equal(screenshotAdvice.best?.label, '苍鹰 Prime 蓝图');

  // Same vaulted status, 1p apart: 65 ducats at 7p beats 15 ducats at 8p
  const ducatTieBreak = rankRelicRewardChoices([
    makeCandidate(0, { label: 'Bronze 8p', vaulted: false, price: 8, ducats: 15, intactChance: 25.33 }),
    makeCandidate(1, { label: 'Silver-65 7p', vaulted: false, price: 7, ducats: 65, intactChance: 11 }),
  ]);
  assert.equal(ducatTieBreak.bestIndex, 1);
  assert.match(ducatTieBreak.bestReasonZh, /同价高杜卡德/);
  assert.match(ducatTieBreak.bestReasonEn, /Ducat tie-break/);

  // Larger gap (2p apart): higher price still wins over 65 ducats
  const clearPriceWins = rankRelicRewardChoices([
    makeCandidate(0, { label: 'Bronze 9p', vaulted: false, price: 9, ducats: 15, intactChance: 25.33 }),
    makeCandidate(1, { label: 'Silver-65 7p', vaulted: false, price: 7, ducats: 65, intactChance: 11 }),
  ]);
  assert.equal(clearPriceWins.bestIndex, 0);
});

test('mergeRelicRewardPrices never clobbers live SQLite quotes with null and always picks the newer timestamp', () => {
  const burstonId = '/Lotus/Types/Recipes/Weapons/WeaponParts/BurstonPrimeReceiver';
  const formaId = FORMA_BLUEPRINT_ID;

  // Snapshot missing/null must not overwrite a valid live rewardQuote result.
  const nullSafe = mergeRelicRewardPrices(
    { [burstonId]: null, [formaId]: null },
    { [burstonId]: { price: 4, fetchedAt: '2026-12-06T14:05:00Z' } },
  );
  assert.equal(nullSafe[burstonId], 4);
  assert.equal(nullSafe[formaId], null);

  // Stale startup snapshot (2p) is superseded by newer SQLite rewardQuote (4p).
  const liveNewer = mergeRelicRewardPrices(
    { [burstonId]: 2 },
    { [burstonId]: { price: 4, fetchedAt: '2026-12-06T14:08:00Z' } },
    { [burstonId]: '2026-12-06T11:00:00Z' },
  );
  assert.equal(liveNewer[burstonId], 4);

  // Fresh market-prices-updated snapshot (5p) supersedes an earlier live quote (4p).
  const snapshotNewer = mergeRelicRewardPrices(
    { [burstonId]: 5 },
    { [burstonId]: { price: 4, fetchedAt: '2026-12-06T14:08:00Z' } },
    { [burstonId]: '2026-12-06T14:09:00Z' },
  );
  assert.equal(snapshotNewer[burstonId], 5);

  // Newer empty live quote (null with newer fetchedAt) clears a stale cached price.
  const newerNullClearsStale = mergeRelicRewardPrices(
    { [burstonId]: 2 },
    { [burstonId]: { price: null, fetchedAt: '2026-12-06T14:10:00Z' } },
    { [burstonId]: '2026-12-06T11:00:00Z' },
  );
  assert.equal(newerNullClearsStale[burstonId], null);

  // Unfetched live quote (empty fetchedAt, null price) preserves a valid reference price.
  const unfetchedLiveKeepsRef = mergeRelicRewardPrices(
    { [burstonId]: 4 },
    { [burstonId]: { price: null, fetchedAt: '' } },
    { [burstonId]: '2026-12-06T14:08:00Z' },
  );
  assert.equal(unfetchedLiveKeepsRef[burstonId], 4);

  // Fractional prices stay exact in Ordis advice text instead of rounding away from card display.
  assert.equal(formatRelicRewardPrice(4), '4p');
  assert.equal(formatRelicRewardPrice(4.5), '4.5p');
  const fractionalAdvice = rankRelicRewardChoices([
    makeCandidate(0, { label: 'Burston Prime Receiver', price: 3.5 }),
  ]);
  assert.match(fractionalAdvice.ordisLineZh, /3\.5p/);
});

test('Ordis relic advisor and GameOverlay share live SQLite quote resolution without polling 3893 rows in OrdisFloatWindow', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const floatWin = read('../src/OrdisFloatWindow.tsx');
  const overlay = read('../src/GameOverlay.tsx');
  const director = read('../src/ordis/useOrdisAutonomousDirector.ts');
  const overlaysRs = read('../src-tauri/src/overlays.rs');
  const collectorMainRs = read('../../collector-rs/src/main.rs');

  assert.doesNotMatch(floatWin, /startMarketPrices/);
  assert.match(overlay, /mergeRelicRewardPrices\(/);
  assert.match(overlay, /rewardQuote\(/);
  assert.match(director, /mergeRelicRewardPrices\(/);
  assert.match(director, /rewardQuote\(/);
  assert.match(director, /listen\('market-prices-updated'/);
  assert.doesNotMatch(overlaysRs, /WDA_EXCLUDEFROMCAPTURE|SetWindowDisplayAffinity/);
  assert.match(collectorMainRs, /mask_own_overlays\(/);
});

test('GameOverlay hides bottom Ordis advice strip when desktop pet is enabled and keeps card pick highlight', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const overlay = read('../src/GameOverlay.tsx');
  const idlePrefs = read('../src/useOrdisIdlePrefs.ts');

  assert.match(overlay, /useOrdisCompanionHidden/);
  assert.match(overlay, /advice\.best&&ordisCompanionHidden&&<div className="overlayOrdisStrip"/);
  assert.match(overlay, /overlayOrdisPickBadge/);
  assert.match(idlePrefs, /export function useOrdisCompanionHidden/);
  assert.match(idlePrefs, /listen<\{ hidden\?: boolean \}>\('ordis-float-state'/);
});
