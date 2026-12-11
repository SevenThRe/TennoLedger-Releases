import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAppToastStackLayout,
  orderToastsNewestFirst,
  TOAST_COLLAPSED_PEEK_PX,
  TOAST_COLLAPSED_SCALE_STEP,
  TOAST_EXPANDED_GAP_PX,
} from '../src/appToastStackModel.ts';
import { createAppToastStore } from '../src/appToast.ts';

test('orderToastsNewestFirst puts latest toast at index 0 without mutating source', () => {
  const source = ['first', 'second', 'third'];
  const ordered = orderToastsNewestFirst(source);
  assert.deepEqual(ordered, ['third', 'second', 'first']);
  assert.deepEqual(source, ['first', 'second', 'third']);
});

test('computeAppToastStackLayout handles empty and single-toast layouts', () => {
  const empty = computeAppToastStackLayout({ heights: [], expanded: false });
  assert.equal(empty.cards.length, 0);
  assert.equal(empty.containerHeight, 0);
  assert.equal(empty.isCollapsible, false);
  assert.equal(empty.isCollapsed, false);

  const single = computeAppToastStackLayout({ heights: [64], expanded: false });
  assert.equal(single.cards.length, 1);
  assert.equal(single.containerHeight, 64);
  assert.equal(single.isCollapsible, false);
  assert.equal(single.isCollapsed, false);
  assert.equal(single.cards[0].y, 0);
  assert.equal(single.cards[0].scale, 1);
  assert.equal(single.cards[0].contentOpacity, 1);
});

test('computeAppToastStackLayout produces uniform collapsed deck lips and scaled depth', () => {
  const layout = computeAppToastStackLayout({
    heights: [68, 68, 68, 68, 68],
    expanded: false,
  });

  assert.equal(layout.isCollapsible, true);
  assert.equal(layout.isCollapsed, true);
  assert.equal(layout.containerHeight, 68 + 4 * TOAST_COLLAPSED_PEEK_PX);

  for (let i = 0; i < 5; i += 1) {
    const card = layout.cards[i];
    assert.equal(card.isFront, i === 0);
    assert.equal(card.zIndex, 5 - i);
    assert.equal(card.contentOpacity, i === 0 ? 1 : 0);
    const expectedScale = Number((1 - i * TOAST_COLLAPSED_SCALE_STEP).toFixed(4));
    assert.equal(card.scale, expectedScale);
    const visualBottom = Math.round(card.y + 68 * card.scale);
    assert.equal(visualBottom, 68 + i * TOAST_COLLAPSED_PEEK_PX);
    assert.equal(card.clipTopPx, 0);
  }
});

test('computeAppToastStackLayout aligns mismatched card heights cleanly when collapsed', () => {
  // Short card behind tall front card: bottom still peeks out by exact peekPx, no top clip needed.
  const shortBehindTall = computeAppToastStackLayout({
    heights: [104, 48],
    expanded: false,
  });
  assert.ok(shortBehindTall.cards[1].y > 0);
  assert.equal(shortBehindTall.cards[1].clipTopPx, 0);
  assert.equal(
    Math.round(shortBehindTall.cards[1].y + 48 * shortBehindTall.cards[1].scale),
    104 + TOAST_COLLAPSED_PEEK_PX,
  );

  // Tall card behind short front card: top overhang is clipped so nothing protrudes above y=0.
  const tallBehindShort = computeAppToastStackLayout({
    heights: [48, 112],
    expanded: false,
  });
  assert.ok(tallBehindShort.cards[1].y < 0);
  assert.ok(tallBehindShort.cards[1].clipTopPx > 0);
  const visibleTop =
    tallBehindShort.cards[1].y + tallBehindShort.cards[1].clipTopPx * tallBehindShort.cards[1].scale;
  assert.ok(visibleTop >= 0);
  assert.equal(
    Math.round(tallBehindShort.cards[1].y + 112 * tallBehindShort.cards[1].scale),
    48 + TOAST_COLLAPSED_PEEK_PX,
  );
});

test('computeAppToastStackLayout expands into full vertical list with exact gap', () => {
  const expanded = computeAppToastStackLayout({
    heights: [56, 84, 62],
    expanded: true,
  });
  assert.equal(expanded.isCollapsible, true);
  assert.equal(expanded.isCollapsed, false);
  assert.equal(expanded.cards[0].y, 0);
  assert.equal(expanded.cards[1].y, 56 + TOAST_EXPANDED_GAP_PX);
  assert.equal(expanded.cards[2].y, 56 + TOAST_EXPANDED_GAP_PX + 84 + TOAST_EXPANDED_GAP_PX);
  assert.equal(expanded.containerHeight, 56 + 84 + 62 + 2 * TOAST_EXPANDED_GAP_PX);
  for (const card of expanded.cards) {
    assert.equal(card.scale, 1);
    assert.equal(card.contentOpacity, 1);
    assert.equal(card.clipTopPx, 0);
  }
});

test('appToastStore pauseAll/resumeAll freezes entire stack including newly arrived toasts and promotes deduped toast to front', () => {
  let clock = 1000;
  let nextHandle = 1;
  const scheduled = new Map<number, { fn: () => void; ms: number }>();

  const store = createAppToastStore({
    now: () => clock,
    isForeground: () => true,
    setTimer: (fn, ms) => {
      const id = nextHandle++;
      scheduled.set(id, { fn, ms });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (handle) => {
      scheduled.delete(handle as unknown as number);
    },
  });

  const t1 = store.show({ tone: 'success', message: 'Saved rule A', durationMs: 3000 });
  clock += 500;
  const t2 = store.show({ tone: 'info', message: 'Saved rule B', durationMs: 3000 });
  assert.equal(scheduled.size, 2);

  clock += 500;
  store.pauseAll();
  assert.equal(store.isPausedAll(), true);
  assert.equal(scheduled.size, 0);
  const pausedSnap = store.getSnapshot();
  assert.equal(pausedSnap[0].paused, true);
  assert.equal(pausedSnap[0].remainingMs, 2000);
  assert.equal(pausedSnap[1].paused, true);
  assert.equal(pausedSnap[1].remainingMs, 2500);

  // Toast arriving while stack is hovered/paused starts paused with full duration.
  clock += 400;
  const t3 = store.show({ tone: 'warning', message: 'Low stock', durationMs: 5000 });
  assert.equal(t3.paused, true);
  assert.equal(scheduled.size, 0);

  // Re-triggering t1 promotes it to the end (newest/front slot) and keeps it paused while allPaused.
  const t1Updated = store.show({ tone: 'success', message: 'Saved rule A', durationMs: 3000 });
  assert.equal(t1Updated.id, t1.id);
  assert.equal(t1Updated.count, 2);
  assert.equal(t1Updated.paused, true);
  const ordered = orderToastsNewestFirst(store.getSnapshot());
  assert.equal(ordered[0].id, t1.id);
  assert.equal(ordered[1].id, t3.id);
  assert.equal(ordered[2].id, t2.id);

  // Resuming the stack arms timers for all 3 active toasts with their preserved remainingMs.
  clock += 200;
  store.resumeAll();
  assert.equal(store.isPausedAll(), false);
  assert.equal(scheduled.size, 3);
  const delays = [...scheduled.values()].map((entry) => entry.ms).sort((a, b) => a - b);
  assert.deepEqual(delays, [2500, 3000, 5000]);
});
