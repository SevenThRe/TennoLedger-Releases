import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  areOrdisFloatBoundsEqual,
  clampDesktopPetPosition,
  computeHoverBridgeHitRect,
  computeOrdisFloatWindowFrame,
  computePaddedHitRect,
  computePetEllipseHitRegion,
  defaultDesktopPetPosition,
  doesViewportMatchFloatFrame,
  isOrdisFloatFrameResizing,
  isPointInOrdisHitRegions,
  ORDIS_CHAT_EXPANDED_H,
  ORDIS_CHAT_EXPANDED_W,
  ordisFloatBoundsSignature,
  ordisHitRegionsSignature,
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
  assert.ok(withQuickAskConfirm.quickAskLocalPos.y + 212 <= withQuickAskConfirm.windowLogicalH);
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

test('hasQuickReply expands the floating window above Ordis with pixel-locked anchor and flips below near top edge', () => {
  const monitors = [{ x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: true }];
  const lowPet = computeOrdisFloatWindowFrame({
    petX: 1680,
    petY: 720,
    monitors,
    showHoverChip: false,
    hasBubble: false,
    hasQuickReply: true,
    hasReaction: false,
    hasMenu: false,
    dragging: false,
  });
  assert.equal(lowPet.bubbleBelow, false);
  assert.ok(lowPet.windowLogicalW >= 380);
  assert.ok(lowPet.windowLogicalH >= 380);
  assert.equal(lowPet.windowX + lowPet.petLocalX, 1680);
  assert.equal(lowPet.windowY + lowPet.petLocalY, 720);

  const highPet = computeOrdisFloatWindowFrame({
    petX: 1680,
    petY: 180,
    monitors,
    showHoverChip: false,
    hasBubble: false,
    hasQuickReply: true,
    hasReaction: false,
    hasMenu: false,
    dragging: false,
  });
  assert.equal(highPet.bubbleBelow, true);
  assert.equal(highPet.windowX + highPet.petLocalX, 1680);
  assert.equal(highPet.windowY + highPet.petLocalY, 180);
});

test('hasChatHistory expands the unified floating chat bubble cleanly upward and downward without shifting pet anchor', () => {
  const monitors: ScreenMonitorWorkArea[] = [
    { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: true },
  ];

  // Bottom-right pet: expands upward and leftward
  const bottomRight = computeOrdisFloatWindowFrame({
    petX: 1780,
    petY: 820,
    monitors,
    showHoverChip: false,
    hasBubble: false,
    hasQuickAsk: true,
    hasChatHistory: true,
    hasReaction: false,
    hasMenu: false,
    dragging: false,
  });
  assert.equal(bottomRight.windowX + bottomRight.petLocalX, 1780);
  assert.equal(bottomRight.windowY + bottomRight.petLocalY, 820);
  assert.ok(bottomRight.windowLogicalW >= ORDIS_CHAT_EXPANDED_W + 68 + 16);
  assert.ok(bottomRight.windowLogicalH >= ORDIS_CHAT_EXPANDED_H + 16);
  assert.ok(bottomRight.quickAskLocalPos.x >= 8);
  assert.ok(bottomRight.quickAskLocalPos.y >= 8);
  assert.ok(bottomRight.quickAskLocalPos.x + ORDIS_CHAT_EXPANDED_W <= bottomRight.windowLogicalW);
  assert.ok(bottomRight.quickAskLocalPos.y + ORDIS_CHAT_EXPANDED_H <= bottomRight.windowLogicalH);
  assert.ok(bottomRight.quickAskLocalPos.x + ORDIS_CHAT_EXPANDED_W < bottomRight.petLocalX);

  // Top-left pet: expands downward and rightward
  const topLeft = computeOrdisFloatWindowFrame({
    petX: 40,
    petY: 36,
    monitors,
    showHoverChip: false,
    hasBubble: false,
    hasQuickAsk: true,
    hasChatHistory: true,
    hasReaction: false,
    hasMenu: false,
    dragging: false,
  });
  assert.equal(topLeft.windowX + topLeft.petLocalX, 40);
  assert.equal(topLeft.windowY + topLeft.petLocalY, 36);
  assert.ok(topLeft.quickAskLocalPos.x >= topLeft.petLocalX + 68);
  assert.ok(topLeft.quickAskLocalPos.y >= 8);
  assert.ok(topLeft.quickAskLocalPos.x + ORDIS_CHAT_EXPANDED_W <= topLeft.windowLogicalW);
  assert.ok(topLeft.quickAskLocalPos.y + ORDIS_CHAT_EXPANDED_H <= topLeft.windowLogicalH);
});

test('computeOrdisFloatWindowFrame scales compact padding cleanly for custom petSize presets and preserves anchor lock', () => {
  const monitors: ScreenMonitorWorkArea[] = [
    { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1.5, primary: true },
  ];
  for (const petSize of [76, 104, 132, 160]) {
    const idle = computeOrdisFloatWindowFrame({
      petX: 1500,
      petY: 700,
      petSize,
      monitors,
      showHoverChip: false,
      hasBubble: false,
      hasReaction: false,
      hasMenu: false,
      dragging: false,
    });
    const expectedPad = Math.max(24, Math.round(petSize * 0.28));
    assert.equal(idle.windowLogicalW, petSize + expectedPad * 2);
    assert.equal(idle.windowLogicalH, petSize + expectedPad * 2);
    assert.ok(Math.abs(idle.windowX + Math.round(idle.petLocalX * 1.5) - 1500) <= 1);
    assert.ok(Math.abs(idle.windowY + Math.round(idle.petLocalY * 1.5) - 700) <= 1);
  }
});

test('hovering while a bubble or reaction is open causes zero change to window bounds or petLocal coordinates', () => {
  const cases: Array<{
    monitors: ScreenMonitorWorkArea[];
    petX: number;
    petY: number;
    petSize: number;
  }> = [
    {
      monitors: [{ x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: true }],
      petX: 1852,
      petY: 760,
      petSize: 68,
    },
    {
      monitors: [{ x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: true }],
      petX: 0,
      petY: 760,
      petSize: 104,
    },
    {
      monitors: [{ x: 0, y: 0, width: 2560, height: 1400, scaleFactor: 1.25, primary: true }],
      petX: 2430,
      petY: 900,
      petSize: 104,
    },
    {
      monitors: [{ x: 0, y: 0, width: 2560, height: 1400, scaleFactor: 1.5, primary: true }],
      petX: 180,
      petY: 200,
      petSize: 160,
    },
  ];

  for (const c of cases) {
    for (const overlay of [
      { hasBubble: true, hasReaction: false },
      { hasBubble: false, hasReaction: true },
    ]) {
      const base = computeOrdisFloatWindowFrame({
        petX: c.petX,
        petY: c.petY,
        petSize: c.petSize,
        monitors: c.monitors,
        showHoverChip: false,
        hasBubble: overlay.hasBubble,
        hasReaction: overlay.hasReaction,
        hasMenu: false,
        dragging: false,
      });
      const hovered = computeOrdisFloatWindowFrame({
        petX: c.petX,
        petY: c.petY,
        petSize: c.petSize,
        monitors: c.monitors,
        showHoverChip: true,
        hasBubble: overlay.hasBubble,
        hasReaction: overlay.hasReaction,
        hasMenu: false,
        dragging: false,
      });

      assert.equal(hovered.windowX, base.windowX);
      assert.equal(hovered.windowY, base.windowY);
      assert.equal(hovered.windowPhysW, base.windowPhysW);
      assert.equal(hovered.windowPhysH, base.windowPhysH);
      assert.equal(hovered.windowLogicalW, base.windowLogicalW);
      assert.equal(hovered.windowLogicalH, base.windowLogicalH);
      assert.equal(hovered.petLocalX, base.petLocalX);
      assert.equal(hovered.petLocalY, base.petLocalY);
      assert.equal(areOrdisFloatBoundsEqual(base, hovered), true);
      assert.equal(ordisFloatBoundsSignature(base), ordisFloatBoundsSignature(hovered));
      assert.equal(isOrdisFloatFrameResizing(base, hovered), false);
    }
  }
});

test('float frame sync helpers classify resizes, pure moves, and DPI-scaled viewport matches', () => {
  const monitors: ScreenMonitorWorkArea[] = [
    { x: 0, y: 0, width: 2560, height: 1400, scaleFactor: 1.25, primary: true },
  ];
  const idle = computeOrdisFloatWindowFrame({
    petX: 2300,
    petY: 900,
    petSize: 104,
    monitors,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    dragging: false,
  });
  const moved = computeOrdisFloatWindowFrame({
    petX: 2100,
    petY: 860,
    petSize: 104,
    monitors,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    dragging: false,
  });
  const hovered = computeOrdisFloatWindowFrame({
    petX: 2300,
    petY: 900,
    petSize: 104,
    monitors,
    showHoverChip: true,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    dragging: false,
  });

  assert.equal(isOrdisFloatFrameResizing(null, idle), false);
  assert.equal(isOrdisFloatFrameResizing(idle, moved), false);
  assert.equal(isOrdisFloatFrameResizing(idle, hovered), true);
  assert.equal(isOrdisFloatFrameResizing(hovered, idle), true);
  assert.equal(areOrdisFloatBoundsEqual(idle, hovered), false);

  assert.equal(
    doesViewportMatchFloatFrame(hovered.windowLogicalW, hovered.windowLogicalH, 1.25, hovered),
    true,
  );
  assert.equal(
    doesViewportMatchFloatFrame(
      Math.round(hovered.windowPhysW / 1.5),
      Math.round(hovered.windowPhysH / 1.5),
      1.5,
      hovered,
    ),
    true,
  );
  assert.equal(
    doesViewportMatchFloatFrame(idle.windowLogicalW, idle.windowLogicalH, 1.25, hovered),
    false,
  );
  assert.equal(doesViewportMatchFloatFrame(0, 0, 1, hovered), false);
});

test('hit-region geometry uses tight circular pet silhouette so transparent padding and square corners click through', () => {
  const petRect = { left: 29, top: 29, width: 104, height: 104 };
  const petEllipse = computePetEllipseHitRegion(petRect);
  assert.ok(petEllipse && petEllipse.kind === 'ellipse');
  const regions = [petEllipse];

  // Center of Ordis is interactive
  assert.equal(isPointInOrdisHitRegions(81, 81, regions), true);
  // Outer transparent window margin clicks through
  assert.equal(isPointInOrdisHitRegions(10, 81, regions), false);
  assert.equal(isPointInOrdisHitRegions(155, 81, regions), false);
  // Square corners of the pet bounding box click through
  assert.equal(isPointInOrdisHitRegions(31, 31, regions), false);
  assert.equal(isPointInOrdisHitRegions(131, 131, regions), false);
  // captureAll overrides transparent click-through during drag/snip
  assert.equal(isPointInOrdisHitRegions(10, 10, regions, true), true);

  // Hover chip rect + narrow horizontal bridge keep mouse glide smooth while leaving vertical margin click-through
  const chipRect = { left: 145, top: 64, width: 180, height: 34 };
  const chipRegion = computePaddedHitRect(chipRect, 3);
  const bridgeRegion = computeHoverBridgeHitRect(petRect, chipRect);
  assert.ok(chipRegion && bridgeRegion);
  const hoverRegions = [petEllipse, chipRegion, bridgeRegion];
  assert.equal(isPointInOrdisHitRegions(200, 80, hoverRegions), true);
  assert.equal(isPointInOrdisHitRegions(139, 80, hoverRegions), true);
  assert.equal(isPointInOrdisHitRegions(200, 12, hoverRegions), false);

  assert.equal(
    ordisHitRegionsSignature(hoverRegions, false, 1.25),
    ordisHitRegionsSignature(hoverRegions, false, 1.25),
  );
  assert.notEqual(
    ordisHitRegionsSignature(hoverRegions, false, 1.25),
    ordisHitRegionsSignature(hoverRegions, true, 1.25),
  );
});

test('computeOrdisFloatWindowFrame expands asymmetrically for showTodoPeek while locking pet anchor', () => {
  const single: ScreenMonitorWorkArea[] = [
    { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: true },
  ];
  const petX = 1780;
  const petY = 820;

  const peek = computeOrdisFloatWindowFrame({
    petX,
    petY,
    monitors: single,
    showHoverChip: false,
    showTodoPeek: true,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    dragging: false,
  });

  assert.equal(peek.windowX + peek.petLocalX, petX);
  assert.equal(peek.windowY + peek.petLocalY, petY);
  assert.ok(peek.windowLogicalW >= 68 + 296, `expected peek width clearance >= 364, got ${peek.windowLogicalW}`);
  assert.ok(peek.windowLogicalH >= 68 + 176, `expected peek height clearance >= 244, got ${peek.windowLogicalH}`);
});
