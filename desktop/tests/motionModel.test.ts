import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveMotionTier,
  isExpressiveMotionEnabled,
  chartAnimationConfig,
  MOTION_SPRINGS,
  MOTION_DURATIONS,
} from '../src/motionModel.ts';

test('resolveMotionTier enables reduced mode when either user or OS requests it', () => {
  assert.equal(resolveMotionTier(false, false), 'full');
  assert.equal(resolveMotionTier(true, false), 'reduced');
  assert.equal(resolveMotionTier(false, true), 'reduced');
  assert.equal(resolveMotionTier(true, true), 'reduced');
});

test('isExpressiveMotionEnabled matches full tier only', () => {
  assert.equal(isExpressiveMotionEnabled('full'), true);
  assert.equal(isExpressiveMotionEnabled('reduced'), false);
});

test('chartAnimationConfig disables ECharts animations when reduced', () => {
  const full = chartAnimationConfig(false);
  assert.equal(full.animation, true);
  assert.ok(full.animationDuration > 0);
  assert.ok(full.animationDurationUpdate > 0);

  const reduced = chartAnimationConfig(true);
  assert.equal(reduced.animation, false);
  assert.equal(reduced.animationDuration, 0);
  assert.equal(reduced.animationDurationUpdate, 0);
});

test('spring and duration presets stay within responsive desktop budgets', () => {
  assert.ok(MOTION_SPRINGS.snappy.stiffness >= 400);
  assert.ok(MOTION_SPRINGS.panel.damping >= 28);
  assert.ok(MOTION_DURATIONS.t1Fade <= 0.12);
  assert.ok(MOTION_DURATIONS.t2Page <= 0.22);
});
