import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEmotionEvent,
  decayEmotionState,
  defaultOrdisEmotionState,
  formatEmotionBlockForPrompt,
  localDayKey,
  mapEmotionMoodToAvatarMood,
  resolveAffinityTier,
} from '../src/ordisEmotionModel.ts';

test('emotion engine increments streaks, clamps metrics, and advances affinity tiers', () => {
  const day1 = new Date('2026-12-01T14:00:00Z').getTime();
  const day2 = new Date('2026-12-02T14:00:00Z').getTime();
  const day5 = new Date('2026-12-05T14:00:00Z').getTime();

  let state = defaultOrdisEmotionState(day1);
  assert.equal(resolveAffinityTier(state.affinity).tier, 1);

  state = applyEmotionEvent(state, { type: 'chat_turn', sentimentHint: 'positive' }, day1);
  assert.equal(state.totalTurns, 1);
  assert.equal(state.streakDays, 1);
  assert.equal(state.lastInteractionDay, localDayKey(day1));

  state = applyEmotionEvent(state, { type: 'arbitration_win', vitusCount: 24 }, day2);
  assert.equal(state.mood, 'proud');
  assert.equal(state.streakDays, 2);

  state = applyEmotionEvent(state, { type: 'rare_drop', platinumValue: 180 }, day2 + 60_000);
  assert.equal(state.mood, 'excited');
  assert.ok(state.valence <= 1 && state.valence >= -1);
  assert.ok(state.energy <= 1 && state.energy >= 0);

  // Gap of 3 days resets streak to 1
  state = applyEmotionEvent(state, { type: 'chat_turn' }, day5);
  assert.equal(state.streakDays, 1);

  // Negative feedback softens mood without punishing affinity
  const beforeAffinity = state.affinity;
  state = applyEmotionEvent(state, { type: 'negative_feedback' }, day5 + 5_000);
  assert.equal(state.mood, 'concerned');
  assert.ok(state.affinity >= beforeAffinity);

  // Prompt formatting reflects bond tier & streak
  const prompt = formatEmotionBlockForPrompt(state, 'zh', day5 + 10_000);
  assert.match(prompt, /羁绊=/);
  assert.match(prompt, /Lv\./);
});

test('emotion decay shifts mood softly over idle hours and reset preserves glitch preference', () => {
  const t0 = 1_700_000_000_000;
  let state = defaultOrdisEmotionState(t0);
  state = { ...state, mood: 'excited', valence: 0.9, energy: 0.95, glitchIntensity: 'subtle' };

  const after3h = decayEmotionState(state, t0 + 3 * 3_600_000);
  assert.equal(after3h.mood, 'idle');
  assert.ok(after3h.valence < state.valence);

  const after7h = decayEmotionState(state, t0 + 7 * 3_600_000);
  assert.equal(after7h.mood, 'sleepy');

  const after30h = decayEmotionState(state, t0 + 30 * 3_600_000);
  assert.equal(after30h.mood, 'concerned');

  const reset = applyEmotionEvent(state, { type: 'reset' }, t0 + 40 * 3_600_000);
  assert.equal(reset.mood, 'idle');
  assert.equal(reset.affinity, 50);
  assert.equal(reset.glitchIntensity, 'subtle');
});

test('mapEmotionMoodToAvatarMood maps sleepy to doze, formatEmotionBlockForPrompt includes valence/energy, and rapid fling spam nudges affinity by -1', () => {
  assert.equal(mapEmotionMoodToAvatarMood('sleepy') as string, 'doze');
  assert.notEqual(mapEmotionMoodToAvatarMood('sleepy'), 'docked');
  assert.equal(mapEmotionMoodToAvatarMood('proud'), 'smug');
  assert.equal(mapEmotionMoodToAvatarMood('concerned'), 'comfort');

  const t0 = 1_700_000_000_000;
  let state = defaultOrdisEmotionState(t0);
  const enBlock = formatEmotionBlockForPrompt(state, 'en', t0);
  const zhBlock = formatEmotionBlockForPrompt(state, 'zh', t0);
  assert.match(enBlock, /valence=\+0\.20/);
  assert.match(enBlock, /energy=0\.55/);
  assert.match(zhBlock, /效价=\+0\.20/);
  assert.match(zhBlock, /活力=0\.55/);

  state = applyEmotionEvent(state, { type: 'physical_fling', bounceCount: 4 }, t0 + 1_000);
  const afterFirstHarsh = state.affinity;
  state = applyEmotionEvent(state, { type: 'physical_fling', bounceCount: 4 }, t0 + 4_000);
  assert.equal(state.affinity, afterFirstHarsh - 1);
  assert.equal(state.mood, 'glitched');

  const beforeConstructive = state.affinity;
  state = applyEmotionEvent(state, { type: 'negative_feedback' }, t0 + 8_000);
  assert.ok(state.affinity >= beforeConstructive);
});
