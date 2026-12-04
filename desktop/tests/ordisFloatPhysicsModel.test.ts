import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ZERO_GAZE_LOOK,
  computeDesktopCursorGaze,
  computeDesktopFlingBounds,
  createOrdisFlingState,
  shouldLaunchOrdisFling,
  stepOrdisFling,
} from '../src/ordisFloatPhysicsModel.ts';

test('computeDesktopCursorGaze converts global physical cursor coords into bounded eye look and facing', () => {
  // Cursor 180 logical px to the right and 60 logical px above Ordis on a 1.5x DPI screen
  const res = computeDesktopCursorGaze({
    cursorX: 1000 + 46.5 + 270,
    cursorY: 500 + 46.5 - 90,
    petX: 1000,
    petY: 500,
    petSizeLogical: 62,
    scaleFactor: 1.5,
    isOnRightHalf: true,
    prevFacing: 'left',
  });
  assert.equal(res.engaged, true);
  assert.equal(res.facing, 'right');
  assert.ok(res.look.dx > 2 && res.look.dx <= 4.2);
  assert.ok(res.look.dy < 0 && res.look.dy >= -3.4);
  assert.ok(res.look.tiltDeg > 0 && res.look.tiltDeg <= 6);

  // Far away cursor disengages gaze and restores resting inward facing
  const far = computeDesktopCursorGaze({
    cursorX: 100,
    cursorY: 100,
    petX: 2200,
    petY: 1200,
    petSizeLogical: 62,
    scaleFactor: 1,
    isOnRightHalf: true,
    prevFacing: 'right',
    maxDistanceLogical: 500,
  });
  assert.equal(far.engaged, false);
  assert.deepEqual(far.look, ZERO_GAZE_LOOK);
  assert.equal(far.facing, 'left');
});

test('shouldLaunchOrdisFling and createOrdisFlingState enforce launch threshold and velocity cap', () => {
  assert.equal(shouldLaunchOrdisFling(1.2, 0.8), false);
  assert.equal(shouldLaunchOrdisFling(4.0, 1.5), true);
  assert.equal(shouldLaunchOrdisFling(Number.NaN, 10), false);

  const capped = createOrdisFlingState(100, 100, 120, 0, 40);
  assert.equal(capped.active, true);
  assert.ok(Math.abs(capped.vx - 40) < 0.001);
  assert.equal(capped.vy, 0);
});

test('stepOrdisFling glides, bounces off screen edges with restitution, and settles cleanly', () => {
  const bounds = { minX: 10, maxX: 300, minY: 20, maxY: 200 };
  let state = createOrdisFlingState(285, 100, 28, -14);
  let sawRightBounce = false;
  let steps = 0;

  while (state.active && steps < 200) {
    const out = stepOrdisFling(state, bounds, 16);
    if (out.hitEdge === 'right') sawRightBounce = true;
    state = out.state;
    assert.ok(state.x >= bounds.minX && state.x <= bounds.maxX);
    assert.ok(state.y >= bounds.minY && state.y <= bounds.maxY);
    steps += 1;
  }

  assert.equal(sawRightBounce, true);
  assert.ok(state.bounces >= 1);
  assert.equal(state.active, false);
  assert.equal(state.vx, 0);
  assert.equal(state.vy, 0);
  assert.ok(steps < 140, `expected fling to damp and settle quickly, took ${steps} frames`);
});

test('computeDesktopFlingBounds selects the containing monitor with DPI-scaled margins', () => {
  const monitors = [
    { x: 0, y: 0, width: 1920, height: 1080, scaleFactor: 1 },
    { x: 1920, y: 0, width: 2560, height: 1440, scaleFactor: 1.25 },
  ];
  const res = computeDesktopFlingBounds(monitors, 2100, 300, 62, 8);
  assert.ok(res);
  assert.equal(res.scaleFactor, 1.25);
  assert.equal(res.bounds.minX, 1930);
  assert.ok(res.bounds.maxX < 1920 + 2560);
});
