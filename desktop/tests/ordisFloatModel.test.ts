import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampDesktopPetPosition,
  computeOrdisFloatWindowFrame,
  defaultDesktopPetPosition,
  parseDesktopPetPosition,
  parseQuickAskShortcut,
  serializeDesktopPetPosition,
  snapDesktopPetToEdge,
  type ScreenMonitorWorkArea,
} from '../src/ordisFloatModel.ts';

const DUAL_MONITORS: ScreenMonitorWorkArea[] = [
  { x: -1920, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: false },
  { x: 0, y: 0, width: 2560, height: 1400, scaleFactor: 1.25, primary: true },
];

test('defaultDesktopPetPosition places Ordis inside primary monitor bottom-right', () => {
  const pos = defaultDesktopPetPosition(DUAL_MONITORS);
  assert.equal(pos.dockedEdge, 'none');
  assert.ok(pos.petX > 2300 && pos.petX < 2560);
  assert.ok(pos.petY > 1200 && pos.petY < 1400);
});

test('clampDesktopPetPosition supports negative-coordinate secondary monitors and unplugged recovery', () => {
  const onLeft = clampDesktopPetPosition(-1200, 420, DUAL_MONITORS);
  assert.equal(onLeft.monitor.x, -1920);
  assert.equal(onLeft.petX, -1200);
  assert.equal(onLeft.petY, 420);

  const single: ScreenMonitorWorkArea[] = [
    { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: true },
  ];
  const recovered = clampDesktopPetPosition(-1200, 1500, single);
  assert.equal(recovered.petX, 0);
  assert.equal(recovered.petY, 1040 - 68);
});

test('snapDesktopPetToEdge snaps to active monitor left or right screen edges with DPI scaling', () => {
  const snappedLeft = snapDesktopPetToEdge(12, 400, DUAL_MONITORS);
  assert.equal(snappedLeft.dockedEdge, 'left');
  assert.equal(snappedLeft.petX, 0);

  const snappedRight = snapDesktopPetToEdge(2560 - 85 - 20, 400, DUAL_MONITORS);
  assert.equal(snappedRight.dockedEdge, 'right');
  assert.equal(snappedRight.petX, 2560 - 85);

  const middle = snapDesktopPetToEdge(1200, 400, DUAL_MONITORS);
  assert.equal(middle.dockedEdge, 'none');
  assert.equal(middle.petX, 1200);
});

test('computeOrdisFloatWindowFrame stays compact when idle and preserves exact screen anchor when expanding', () => {
  const single: ScreenMonitorWorkArea[] = [
    { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: true },
  ];
  const petX = 1780;
  const petY = 820;

  const idle = computeOrdisFloatWindowFrame({
    petX,
    petY,
    monitors: single,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    dragging: false,
  });
  assert.equal(idle.windowLogicalW, 116);
  assert.equal(idle.windowLogicalH, 116);
  assert.equal(idle.windowX + idle.petLocalX, petX);
  assert.equal(idle.windowY + idle.petLocalY, petY);
  assert.equal(idle.isOnRightHalf, true);
  assert.equal(idle.bubbleBelow, false);

  const withBubble = computeOrdisFloatWindowFrame({
    petX,
    petY,
    monitors: single,
    showHoverChip: false,
    hasBubble: true,
    hasReaction: false,
    hasMenu: false,
    dragging: false,
  });
  assert.ok(withBubble.windowLogicalW > 300);
  assert.ok(withBubble.windowLogicalH > 250);
  assert.equal(withBubble.windowX + withBubble.petLocalX, petX);
  assert.equal(withBubble.windowY + withBubble.petLocalY, petY);

  const withMenu = computeOrdisFloatWindowFrame({
    petX,
    petY,
    monitors: single,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: true,
    dragging: false,
  });
  assert.equal(withMenu.windowX + withMenu.petLocalX, petX);
  assert.equal(withMenu.windowY + withMenu.petLocalY, petY);
  assert.ok(withMenu.menuLocalPos.x >= 8);
  assert.ok(withMenu.menuLocalPos.y >= 8);
  assert.ok(withMenu.menuLocalPos.x + 240 <= withMenu.windowLogicalW);
  assert.ok(withMenu.menuLocalPos.y + 316 <= withMenu.windowLogicalH);

  const withQuickAsk = computeOrdisFloatWindowFrame({
    petX,
    petY,
    monitors: single,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    hasQuickAsk: true,
    dragging: false,
  });
  assert.ok(withQuickAsk.windowLogicalW > idle.windowLogicalW);
  assert.equal(withQuickAsk.windowX + withQuickAsk.petLocalX, petX);
  assert.equal(withQuickAsk.windowY + withQuickAsk.petLocalY, petY);
  assert.ok(withQuickAsk.quickAskLocalPos.x >= 8);
  assert.ok(withQuickAsk.quickAskLocalPos.y >= 8);
  assert.ok(withQuickAsk.quickAskLocalPos.x + 364 <= withQuickAsk.windowLogicalW);

  const withQuickAskConfirm = computeOrdisFloatWindowFrame({
    petX,
    petY,
    monitors: single,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    hasQuickAsk: true,
    hasQuickAskConfirm: true,
    dragging: false,
  });
  assert.ok(withQuickAskConfirm.windowLogicalH >= withQuickAsk.windowLogicalH);
  assert.equal(withQuickAskConfirm.windowX + withQuickAskConfirm.petLocalX, petX);
  assert.equal(withQuickAskConfirm.windowY + withQuickAskConfirm.petLocalY, petY);
  assert.ok(withQuickAskConfirm.quickAskLocalPos.y + 148 <= withQuickAskConfirm.windowLogicalH);
  assert.equal(parseQuickAskShortcut(null), 'double_shift');
  assert.equal(parseQuickAskShortcut('alt_space'), 'alt_space');
  assert.equal(parseQuickAskShortcut('ctrl_shift_space'), 'ctrl_shift_space');
  assert.equal(parseQuickAskShortcut('off'), 'off');
});

test('parseDesktopPetPosition and serializeDesktopPetPosition round-trip safely and reject malformed input', () => {
  const raw = serializeDesktopPetPosition({ petX: -512.4, petY: 220.6, dockedEdge: 'left' });
  assert.deepEqual(parseDesktopPetPosition(raw), { petX: -512, petY: 221, dockedEdge: 'left' });
  assert.equal(parseDesktopPetPosition('not-json'), null);
  assert.equal(parseDesktopPetPosition('{"petX":"bad","petY":10}'), null);
});
