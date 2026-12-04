import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAutonomousShowPlan,
  evaluateLateNightOrSessionCare,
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

test('buildAutonomousShowPlan does not fall back to another currency when forcedPropKind has zero balance', () => {
  // Player only has Platinum (propKind 0), but Kuva (propKind 3) is forced.
  const forcedMissing = buildAutonomousShowPlan({
    behavior: 'prop_dunk',
    snapshot: { playerProfile: { platinum: 120 } },
    en: true,
    seed: 0,
    forcedPropKind: 3,
  });
  assert.equal(forcedMissing.propKind, 3);
  assert.equal(forcedMissing.borrowed, null);
  assert.ok(!forcedMissing.quip.text.includes('Platinum'));

  // When forcedPropKind matches an available currency, borrow that matching currency.
  const forcedPresent = buildAutonomousShowPlan({
    behavior: 'prop_juggle',
    snapshot: { playerProfile: { platinum: 120 } },
    en: true,
    seed: 0,
    forcedPropKind: 0,
  });
  assert.equal(forcedPresent.propKind, 0);
  assert.equal(forcedPresent.borrowed?.key, 'platinum');
  assert.equal(forcedPresent.borrowed?.balance, 120);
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

test('autonomous show, defeat reactions, and care reminders stay strictly in authentic Ordis voice without banned slang or fourth-wall copy', () => {
  const bannedTerms = [
    '空心刷网',
    '借你档案里的',
    '屏幕自己凑过来了',
    '轨道账本模块',
    '翻车',
    '别上头',
    '稳住节奏',
    '战术躺平',
    '满分 10 分',
    '深夜肝图',
    '第一生产力',
    '护肝护眼',
    '稳爆红字',
    'ragdoll physics',
    'training wheels',
    'tactical nap',
    '10/10',
    'did the screen just move',
    'nothing but steel chain net',
  ];

  const assertClean = (label: string, quip: { text: string; glitchText?: string; afterGlitchText?: string }) => {
    const full = `${quip.text}${quip.glitchText ?? ''}${quip.afterGlitchText ?? ''}`;
    assert.ok(full.trim().length > 0, `${label} should not be empty`);
    for (const term of bannedTerms) {
      assert.equal(full.includes(term), false, `${label} contained banned term "${term}": ${full}`);
    }
  };

  const snapshot = {
    playerProfile: { platinum: 250, ducats: 800, endo: 15000 },
    counts: { [KUVA_ITEM_ID]: 5000 },
  };
  for (const en of [false, true]) {
    for (const behavior of ['idle_glitch', 'screen_bonk', 'prop_juggle', 'prop_dunk'] as const) {
      for (let seed = 0; seed < 4; seed += 1) {
        const withFunds = buildAutonomousShowPlan({ behavior, snapshot, en, seed });
        assertClean(`show/${behavior}/funds/${en ? 'en' : 'zh'}/${seed}`, withFunds.quip);
        if (behavior === 'prop_juggle' || behavior === 'prop_dunk') {
          assert.ok(withFunds.borrowed);
          assert.ok(withFunds.quip.text.includes(withFunds.borrowed.label));
        }
        const noFunds = buildAutonomousShowPlan({ behavior, snapshot: null, en, seed });
        assertClean(`show/${behavior}/empty/${en ? 'en' : 'zh'}/${seed}`, noFunds.quip);
      }
    }

    for (const kind of ['killed', 'downed', 'mission_failed'] as const) {
      for (const recentDefeatCount of [1, 2]) {
        for (const killer of [null, 'ARSON EXIMUS']) {
          for (let seed = 0; seed < 4; seed += 1) {
            const plan = evaluatePlayerDefeatReaction({
              kind,
              killer,
              weapon: killer ? 'Ignis' : null,
              recentDefeatCount,
              en,
              seed,
            });
            assertClean(`defeat/${kind}/${recentDefeatCount}/${en ? 'en' : 'zh'}/${seed}`, plan.quip);
            if (killer && seed % 2 === 0 && kind !== 'mission_failed') {
              assert.ok(plan.quip.text.includes(killer));
            }
          }
        }
      }
    }

    // Late night & long session care
    const lateNightMs = new Date(2026, 11, 4, 2, 30, 0).getTime();
    const daySessionMs = new Date(2026, 11, 4, 15, 0, 0).getTime();
    for (let seed = 0; seed < 2; seed += 1) {
      const night = evaluateLateNightOrSessionCare({
        nowMs: lateNightMs,
        sessionStartMs: lateNightMs - 30 * 60 * 1000,
        lastCareAtMs: 0,
        en,
        seed,
      });
      assert.ok(night);
      assertClean(`care/night/${en ? 'en' : 'zh'}/${seed}`, night.quip);

      const session = evaluateLateNightOrSessionCare({
        nowMs: daySessionMs,
        sessionStartMs: daySessionMs - 3 * 3_600_000,
        lastCareAtMs: 0,
        en,
        seed,
      });
      assert.ok(session);
      assertClean(`care/session/${en ? 'en' : 'zh'}/${seed}`, session.quip);
    }
  }
});
