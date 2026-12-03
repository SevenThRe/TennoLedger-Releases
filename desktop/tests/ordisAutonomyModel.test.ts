import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAutonomousShowPlan,
  evaluatePlayerDefeatReaction,
  extractBorrowableCurrencies,
  parsePlayerDefeatPayload,
  pickAutonomousIdleMood,
  pickAutonomousShow,
} from '../src/ordisAutonomyModel.ts';
import { KUVA_ITEM_ID } from '../src/ordisReactionModel.ts';

test('extractBorrowableCurrencies extracts only positive real balances with matching propKind', () => {
  const list = extractBorrowableCurrencies(
    {
      playerProfile: { platinum: 30, ducats: 0, endo: 12500 },
      counts: { [KUVA_ITEM_ID]: 3500 },
    },
    false,
  );
  assert.deepEqual(
    list.map(c => [c.key, c.propKind, c.balance]),
    [
      ['platinum', 0, 30],
      ['endo', 2, 12500],
      ['kuva', 3, 3500],
    ],
  );
  assert.deepEqual(extractBorrowableCurrencies(null, true), []);
});

test('buildAutonomousShowPlan borrows real balance for prop_juggle and prop_dunk', () => {
  const plan = buildAutonomousShowPlan({
    behavior: 'prop_juggle',
    snapshot: { playerProfile: { platinum: 30 } },
    en: false,
    seed: 0,
  });
  assert.equal(plan.behavior, 'prop_juggle');
  assert.equal(plan.propKind, 0);
  assert.equal(plan.borrowed?.balance, 30);
  assert.ok(plan.quip.text.includes('30'));

  const dunkPlan = buildAutonomousShowPlan({
    behavior: 'prop_dunk',
    snapshot: { counts: { [KUVA_ITEM_ID]: 4200 } },
    en: true,
    seed: 1,
  });
  assert.equal(dunkPlan.propKind, 3);
  assert.equal(dunkPlan.borrowed?.key, 'kuva');
  assert.ok(dunkPlan.quip.text.includes('4,200'));
});

test('pickAutonomousShow avoids repeating lastShow and pickAutonomousIdleMood rotates', () => {
  const first = pickAutonomousShow({
    snapshot: { playerProfile: { platinum: 50 } },
    lastShow: 'prop_juggle',
    roll: 0.1,
    en: false,
    seed: 3,
  });
  assert.notEqual(first.behavior, 'prop_juggle');

  const nextMood = pickAutonomousIdleMood('curious', 2);
  assert.notEqual(nextMood, 'curious');
});

test('evaluatePlayerDefeatReaction forces comfort on mission_failed or repeated defeats', () => {
  const missionFail = evaluatePlayerDefeatReaction({
    kind: 'mission_failed',
    recentDefeatCount: 1,
    en: false,
    seed: 0,
  });
  assert.equal(missionFail.mood, 'comfort');
  assert.equal(missionFail.soundKind, 'defeat_comfort');

  const repeatedDeath = evaluatePlayerDefeatReaction({
    kind: 'killed',
    killer: 'CORRUPTED BOMBARD',
    recentDefeatCount: 2,
    en: false,
    seed: 0,
  });
  assert.equal(repeatedDeath.mood, 'comfort');
  assert.equal(repeatedDeath.soundKind, 'defeat_comfort');

  const firstDeath = evaluatePlayerDefeatReaction({
    kind: 'killed',
    killer: 'ARSON EXIMUS',
    weapon: 'Ignis',
    recentDefeatCount: 1,
    en: true,
    seed: 0,
  });
  assert.equal(firstDeath.mood, 'smug');
  assert.equal(firstDeath.soundKind, 'defeat_smug');
  assert.ok(firstDeath.quip.text.includes('ARSON EXIMUS'));
});

test('parsePlayerDefeatPayload validates kind and sanitizes fields', () => {
  assert.equal(parsePlayerDefeatPayload(null), null);
  assert.equal(parsePlayerDefeatPayload({ kind: 'unknown' }), null);
  assert.deepEqual(
    parsePlayerDefeatPayload({
      accountScope: 'acc1',
      kind: 'killed',
      killer: '  Stalker\n',
      weapon: 'Dread',
    }),
    {
      accountScope: 'acc1',
      kind: 'killed',
      killer: 'Stalker',
      weapon: 'Dread',
    },
  );
});
