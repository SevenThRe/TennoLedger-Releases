import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PERCHED_PAUSE_MAX_MS,
  PERCHED_PAUSE_MIN_MS,
  computeActiveWindowAvoidanceOffset,
  computeDesktopCursorGaze,
  createOrdisFlingState,
  findWindowPerchTarget,
  shouldLaunchOrdisFling,
  stepOrdisFling,
  stepPerchedTitlebarWalk,
} from '../src/ordisFloatPhysicsModel.ts';
import {
  computeOrdisFloatWindowFrame,
  type ScreenMonitorWorkArea,
} from '../src/ordisFloatModel.ts';

test('stepPerchedTitlebarWalk stays within safe titlebar bounds away from Windows caption buttons', () => {
  const windowWidth = 1000;
  const petSize = 100;
  const maxAllowed = Math.max(24, windowWidth - petSize - 148);
  assert.equal(maxAllowed, 752);

  const clampedHigh = stepPerchedTitlebarWalk({
    currentOffsetX: 940,
    targetOffsetX: 980,
    nextPauseUntilMs: 0,
    windowWidth,
    petSize,
    nowMs: 1000,
    dtSec: 0.016,
    seed: 0.42,
  });
  assert.equal(clampedHigh.offsetX, maxAllowed);
  assert.equal(clampedHigh.walking, false);
  assert.ok(clampedHigh.nextPauseUntilMs >= 1000 + PERCHED_PAUSE_MIN_MS);
  assert.ok(clampedHigh.nextPauseUntilMs <= 1000 + PERCHED_PAUSE_MAX_MS);

  const clampedLow = stepPerchedTitlebarWalk({
    currentOffsetX: -20,
    targetOffsetX: null,
    nextPauseUntilMs: 5000,
    windowWidth,
    petSize,
    nowMs: 1000,
    dtSec: 0.016,
    seed: 0.25,
  });
  assert.equal(clampedLow.offsetX, 16);
  assert.equal(clampedLow.walking, false);
  assert.equal(clampedLow.walkBobY, 0);
});

test('stepPerchedTitlebarWalk strolls at ~42 px/s, produces step bobbing, and pauses calmly on arrival', () => {
  const step1 = stepPerchedTitlebarWalk({
    currentOffsetX: 100,
    targetOffsetX: 300,
    nextPauseUntilMs: 0,
    windowWidth: 1200,
    petSize: 96,
    nowMs: 2000,
    dtSec: 0.5,
    seed: 1,
  });
  assert.equal(step1.walking, true);
  assert.equal(step1.facing, 'right');
  assert.ok(Math.abs(step1.offsetX - 121) < 0.05);
  assert.ok(Math.abs(step1.walkBobY) <= 1.8);

  const stepLeft = stepPerchedTitlebarWalk({
    currentOffsetX: 300,
    targetOffsetX: 100,
    nextPauseUntilMs: 0,
    windowWidth: 1200,
    petSize: 96,
    nowMs: 2500,
    dtSec: 1.0,
    seed: 2,
  });
  assert.equal(stepLeft.walking, true);
  assert.equal(stepLeft.facing, 'left');
  assert.ok(Math.abs(stepLeft.offsetX - 258) < 0.05);

  let bobValues = new Set<number>();
  let offset = 80;
  let now = 3000;
  for (let i = 0; i < 8; i += 1) {
    const frame = stepPerchedTitlebarWalk({
      currentOffsetX: offset,
      targetOffsetX: 400,
      nextPauseUntilMs: 0,
      windowWidth: 1200,
      petSize: 96,
      nowMs: now,
      dtSec: 0.1,
      seed: i,
    });
    assert.equal(frame.walking, true);
    bobValues.add(frame.walkBobY);
    offset = frame.offsetX;
    now += 100;
  }
  assert.ok(bobValues.size >= 4);

  const arrive = stepPerchedTitlebarWalk({
    currentOffsetX: 295,
    targetOffsetX: 300,
    nextPauseUntilMs: 0,
    windowWidth: 1200,
    petSize: 96,
    nowMs: 5000,
    dtSec: 0.2,
    seed: 9,
  });
  assert.equal(arrive.offsetX, 300);
  assert.equal(arrive.targetOffsetX, null);
  assert.equal(arrive.walking, false);
  assert.equal(arrive.walkBobY, 0);
  assert.ok(
    arrive.nextPauseUntilMs >= 5000 + PERCHED_PAUSE_MIN_MS &&
      arrive.nextPauseUntilMs <= 5000 + PERCHED_PAUSE_MAX_MS,
  );
});

test('stepPerchedTitlebarWalk picks a new target after pause expires and handles narrow or non-finite inputs', () => {
  const resumed = stepPerchedTitlebarWalk({
    currentOffsetX: 40,
    targetOffsetX: null,
    nextPauseUntilMs: 8000,
    windowWidth: 1100,
    petSize: 96,
    nowMs: 8500,
    dtSec: 0.05,
    seed: 0.73,
  });
  assert.equal(resumed.walking, true);
  assert.ok(resumed.targetOffsetX !== null);
  assert.ok(resumed.targetOffsetX >= 16 && resumed.targetOffsetX <= 1100 - 96 - 148);

  const narrow = stepPerchedTitlebarWalk({
    currentOffsetX: 20,
    targetOffsetX: null,
    nextPauseUntilMs: 0,
    windowWidth: 220,
    petSize: 96,
    nowMs: 1000,
    dtSec: 0.05,
    seed: 0.5,
  });
  assert.ok(narrow.offsetX >= 16 && narrow.offsetX <= 24);
  assert.equal(narrow.walking, false);

  const nonFinite = stepPerchedTitlebarWalk({
    currentOffsetX: Number.NaN,
    targetOffsetX: Number.POSITIVE_INFINITY,
    nextPauseUntilMs: Number.NaN,
    windowWidth: Number.NaN,
    petSize: Number.NaN,
    nowMs: Number.NaN,
    dtSec: Number.NaN,
    seed: Number.NaN,
  });
  assert.equal(Number.isFinite(nonFinite.offsetX), true);
  assert.equal(Number.isFinite(nonFinite.walkBobY), true);
});

test('gaze, fling, window perch, and foreground avoidance physics remain bounded and deterministic', () => {
  const gaze = computeDesktopCursorGaze({
    cursorX: 520,
    cursorY: 300,
    petX: 300,
    petY: 260,
    petSizeLogical: 96,
    scaleFactor: 1,
    isOnRightHalf: false,
    prevFacing: 'left',
  });
  assert.equal(gaze.engaged, true);
  assert.equal(gaze.facing, 'right');
  assert.ok(gaze.look.dx > 0);

  assert.equal(shouldLaunchOrdisFling(0.5, 0.5), false);
  assert.equal(shouldLaunchOrdisFling(8, -6), true);

  let fling = createOrdisFlingState(100, 100, -18, 6);
  const bounced = stepOrdisFling(fling, { minX: 95, maxX: 800, minY: 50, maxY: 600 }, 16);
  assert.equal(bounced.hitEdge, 'left');
  assert.ok(bounced.state.vx > 0);

  const perch = findWindowPerchTarget(420, 190, 96, [
    { x: 300, y: 292, width: 800, height: 500, isForeground: true, category: 'app' },
  ]);
  assert.ok(perch !== null);
  assert.equal(perch.y, 196);

  const avoid = computeActiveWindowAvoidanceOffset(
    { x: 500, y: 350, width: 96, height: 96 },
    { x: 200, y: 150, width: 900, height: 600, isForeground: true, category: 'game' },
    { minX: 8, maxX: 1800, minY: 8, maxY: 980 },
  );
  assert.equal(avoid.shouldMove, true);
});

test('computeOrdisFloatWindowFrame expands to centered work-area frame for hasRegionSnip and restores compact bounds on close', () => {
  const monitors: ScreenMonitorWorkArea[] = [
    { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: true },
  ];

  const quickAskOnly = computeOrdisFloatWindowFrame({
    petX: 1780,
    petY: 880,
    monitors,
    petSize: 76,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    hasQuickAsk: true,
    hasRegionSnip: false,
    dragging: false,
  });

  const withSnip = computeOrdisFloatWindowFrame({
    petX: 1780,
    petY: 880,
    monitors,
    petSize: 76,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    hasQuickAsk: true,
    hasRegionSnip: true,
    dragging: false,
  });

  assert.equal(withSnip.windowLogicalW, Math.round(1920 * 0.88));
  assert.equal(withSnip.windowLogicalH, Math.round(1040 * 0.88));
  assert.ok(withSnip.windowLogicalW >= 720);
  assert.ok(withSnip.windowLogicalH >= 520);
  assert.equal(withSnip.windowX, Math.round((1920 - withSnip.windowPhysW) / 2));
  assert.equal(withSnip.windowY, Math.round((1040 - withSnip.windowPhysH) / 2));
  assert.ok(withSnip.windowLogicalW > quickAskOnly.windowLogicalW);
  assert.ok(withSnip.windowLogicalH > quickAskOnly.windowLogicalH);

  const restored = computeOrdisFloatWindowFrame({
    petX: 1780,
    petY: 880,
    monitors,
    petSize: 76,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    hasQuickAsk: false,
    hasRegionSnip: false,
    dragging: false,
  });
  assert.ok(restored.windowLogicalW <= 160);
  assert.ok(restored.windowLogicalH <= 160);

  // Compact 800x600 display enforces at least 720x520 when monitor permits
  const smallMonitor: ScreenMonitorWorkArea[] = [
    { x: 100, y: 50, width: 800, height: 600, scaleFactor: 1, primary: true },
  ];
  const smallSnip = computeOrdisFloatWindowFrame({
    petX: 700,
    petY: 480,
    monitors: smallMonitor,
    petSize: 68,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    hasRegionSnip: true,
    dragging: false,
  });
  assert.equal(smallSnip.windowLogicalW, 720);
  assert.equal(smallSnip.windowLogicalH, Math.round(600 * 0.88));
  assert.ok(smallSnip.windowX >= 100 && smallSnip.windowX + smallSnip.windowPhysW <= 900);
  assert.ok(smallSnip.windowY >= 50 && smallSnip.windowY + smallSnip.windowPhysH <= 650);
});

test('ordisCompanion.css and OrdisCompanion include docked hit-bridge, hover gap bridge, and paused docked bobbing', () => {
  const css = readFileSync(new URL('../src/ordisCompanion.css', import.meta.url), 'utf8');
  const tsx = [
    readFileSync(new URL('../src/OrdisCompanion.tsx', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisFloatSync.ts', import.meta.url), 'utf8'),
    readFileSync(new URL('../src/ordis/useOrdisPointerPhysics.ts', import.meta.url), 'utf8'),
  ].join('\n');

  assert.match(css, /\.ordisDockHitBridge\s*\{[\s\S]*?pointer-events:\s*auto;/);
  assert.match(css, /\.ordisPetRoot\.is-docked-left\s+\.ordisDockHitBridge\s*\{[\s\S]*?left:\s*-36%;/);
  assert.match(css, /\.ordisPetRoot\.is-docked-right\s+\.ordisDockHitBridge\s*\{[\s\S]*?right:\s*-36%;/);

  assert.match(css, /\.ordisHoverDock::after\s*\{[\s\S]*?width:\s*12px;[\s\S]*?pointer-events:\s*auto;/);
  assert.match(css, /\.ordisHoverDock\.is-left::after\s*\{[\s\S]*?left:\s*100%;/);
  assert.match(css, /\.ordisHoverDock\.is-right::after\s*\{[\s\S]*?right:\s*100%;/);

  const dockedBobRule = css.match(
    /\.ordisPetRoot\.is-docked-left:not\(\.is-hovered\)\s+\.ordisFloatBody,\s*\.ordisPetRoot\.is-docked-right:not\(\.is-hovered\)\s+\.ordisFloatBody\s*\{([^}]*)\}/,
  );
  assert.ok(dockedBobRule, 'expected dedicated docked hover float-bob rule');
  assert.match(dockedBobRule[1], /animation-play-state:\s*paused/);
  assert.doesNotMatch(dockedBobRule[1], /animation:\s*none/);

  assert.match(tsx, /className="ordisDockHitBridge"/);
  assert.match(tsx, /HOVER_CHIP_ENTER_DELAY_MS/);
  assert.match(tsx, /HOVER_LEAVE_GRACE_MS/);
  assert.match(tsx, /appliedDesktopFrame/);
  assert.match(tsx, /hoverChipVisible/);
});
