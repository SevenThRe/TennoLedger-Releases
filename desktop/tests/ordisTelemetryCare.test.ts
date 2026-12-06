import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CARE_COOLDOWN_MS,
  SESSION_CARE_THRESHOLD_MS,
  evaluateLateNightOrSessionCare,
} from '../src/ordisAutonomyModel.ts';
import {
  createArbitrationCompletedQuip,
  createRivenOpenedQuip,
  evaluateInventoryDropHighlight,
  formatOrdisWorldNotice,
} from '../src/ordisIdleChatterModel.ts';

test('evaluateLateNightOrSessionCare detects late-night hours, 2h+ sessions, and enforces cooldown', () => {
  const lateNight = new Date(2026, 11, 4, 2, 30, 0).getTime();
  const careNight = evaluateLateNightOrSessionCare({
    nowMs: lateNight,
    sessionStartMs: lateNight - 15 * 60_000,
    lastCareAtMs: 0,
    en: false,
    seed: 1,
  });
  assert.equal(careNight?.kind, 'late_night');
  assert.equal(careNight?.mood, 'comfort');
  assert.match(careNight?.quip.text ?? '', /凌晨|休息|睡|航道/);

  // Cooldown suppresses back-to-back care messages
  const suppressed = evaluateLateNightOrSessionCare({
    nowMs: lateNight + CARE_COOLDOWN_MS - 10_000,
    sessionStartMs: lateNight - SESSION_CARE_THRESHOLD_MS - 1_000,
    lastCareAtMs: lateNight,
    en: true,
    seed: 1,
  });
  assert.equal(suppressed, null);

  // Daytime 2.5h session after cooldown expires triggers long_session care
  const afternoon = new Date(2026, 11, 4, 15, 0, 0).getTime();
  const careSession = evaluateLateNightOrSessionCare({
    nowMs: afternoon,
    sessionStartMs: afternoon - SESSION_CARE_THRESHOLD_MS - 30 * 60_000,
    lastCareAtMs: 0,
    en: true,
    seed: 0,
  });
  assert.equal(careSession?.kind, 'long_session');
  assert.match(careSession?.quip.text ?? '', /2\+ hours/i);
});

test('wfm-message world notices, arbitration completion, riven open, and rare/Harrow drop highlights format cleanly', () => {
  const wfmAlert = formatOrdisWorldNotice(
    {
      id: 'wfm-1',
      kind: 'wfm-message',
      title: 'TennoBuyer',
      body: 'wtb Rubico Prime Set 95p',
      createdAt: '2026-12-04T09:00:00Z',
    },
    false,
  );
  assert.equal(wfmAlert.accent, 'conversation');
  assert.equal(wfmAlert.clickable, true);
  assert.match(wfmAlert.tag, /WFM/);

  const arbText = createArbitrationCompletedQuip(
    { node: 'Ose', durationSec: 1200, actualVitus: 34 },
    false,
  );
  assert.match(arbText, /Ose/);
  assert.match(arbText, /34 生息精华/);

  const rivenText = createRivenOpenedQuip('reroll', true, 0);
  assert.match(rivenText, /Kuva/i);

  const harrow = evaluateInventoryDropHighlight({
    prevDiscreteCounts: { '/Lotus/Types/Recipes/WarframeRecipes/PriestChassisBlueprint': 41 },
    nextDiscreteCounts: { '/Lotus/Types/Recipes/WarframeRecipes/PriestChassisBlueprint': 42 },
    en: false,
  });
  assert.equal(harrow?.kind, 'harrow_chassis');
  assert.match(harrow?.text ?? '', /Harrow 机体/);

  const rare = evaluateInventoryDropHighlight({
    prevDiscreteCounts: { '/Lotus/Weapons/Tenno/Rifle/PrimeTorid': 0 },
    nextDiscreteCounts: { '/Lotus/Weapons/Tenno/Rifle/PrimeTorid': 1 },
    en: true,
  });
  assert.equal(rare?.kind, 'rare_drop');
  assert.match(rare?.text ?? '', /PrimeTorid/);

  // Void relics (e.g. T1VoidProjectionGyrePrimeDBronze) must never trigger rare_drop banter
  const relicDrop = evaluateInventoryDropHighlight({
    prevDiscreteCounts: { '/Lotus/Types/Game/Projections/T1VoidProjectionGyrePrimeDBronze': 2 },
    nextDiscreteCounts: { '/Lotus/Types/Game/Projections/T1VoidProjectionGyrePrimeDBronze': 3 },
    en: false,
  });
  assert.equal(relicDrop, null);

  // Localized item label resolver formats real drops in Chinese and skips unmapped raw Lotus IDs
  const localized = evaluateInventoryDropHighlight({
    prevDiscreteCounts: {
      '/Lotus/Types/Recipes/WarframeRecipes/GyrePrimeChassisComponent': 0,
      '/Lotus/Types/Items/MiscItems/UnmappedPrimeThing': 0,
    },
    nextDiscreteCounts: {
      '/Lotus/Types/Recipes/WarframeRecipes/GyrePrimeChassisComponent': 1,
      '/Lotus/Types/Items/MiscItems/UnmappedPrimeThing': 1,
    },
    en: false,
    seed: 0,
    resolveItemLabel: id =>
      id.endsWith('GyrePrimeChassisComponent') ? 'Gyre Prime 机体' : null,
  });
  assert.equal(localized?.kind, 'rare_drop');
  assert.match(localized?.text ?? '', /Gyre Prime 机体/);
  assert.doesNotMatch(localized?.text ?? '', /UnmappedPrimeThing/);
});
