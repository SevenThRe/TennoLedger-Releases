import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_NOTICE_DISPLAY_MS,
  FISSURE_MODE_STORAGE_KEY,
  FISSURE_TIER_STORAGE_KEY,
  createNoticeTimer,
  defaultRewardPreferences,
  dismissAllNotices,
  dismissHeadNotice,
  dismissNoticeById,
  enqueueNotice,
  fissureTierLabel,
  loadFissureMode,
  loadFissureTier,
  matchesReward,
  notificationStateHint,
  pauseNoticeTimer,
  resumeNoticeTimer,
  saveFissureMode,
  saveFissureTier,
  startNoticeTimer,
  stateZh,
  syncNoticeTimerHead,
  type WorldNotice,
  type WorldReward,
} from '../src/worldModel.ts';
import {
  DEFAULT_APP_TOAST_DURATION_MS,
  clearAppToasts,
  clearAppToastHistory,
  createAppToastStore,
  dismissAppToast,
  markAppToastHistoryItemRead,
  markAppToastHistoryRead,
  showErrorToast,
  showInfoToast,
  showSuccessToast,
  showWarningToast,
  appToastStore,
} from '../src/appToast.ts';
import {
  INBOX_RETENTION_MS,
  mergeNotificationInbox,
  shouldRetainInboxItem,
  type PersistedInboxItem,
} from '../src/notificationCenterModel.ts';

function makeNotice(id: string, createdAt = '2026-10-23T10:00:00Z'): WorldNotice {
  return { id, title: `Title ${id}`, body: `Body ${id}`, createdAt, kind: 'alert' };
}

function makeMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function makeFakeClock() {
  let now = 10000;
  let nextId = 1;
  const scheduled = new Map<number, { fn: () => void; at: number }>();
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      const id = nextId++;
      scheduled.set(id, { fn, at: now + Math.max(0, ms) });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (handle: ReturnType<typeof setTimeout>) => {
      scheduled.delete(handle as unknown as number);
    },
    advance(ms: number) {
      now += ms;
      while (true) {
        const ready = [...scheduled.entries()]
          .filter(([, entry]) => entry.at <= now)
          .sort((a, b) => a[1].at - b[1].at);
        if (!ready.length) break;
        const [id, entry] = ready[0];
        scheduled.delete(id);
        entry.fn();
      }
    },
    pendingCount() {
      return scheduled.size;
    },
  };
}

test('per-display notice timer grants full duration to queued notices regardless of createdAt age', () => {
  const first = makeNotice('n1', '2026-10-23T10:00:00Z');
  const second = makeNotice('n2', '2026-10-23T10:00:00Z');
  let queue = enqueueNotice(enqueueNotice([], first), second);

  let timer = createNoticeTimer(null);
  timer = syncNoticeTimerHead(timer, queue[0].id);
  timer = startNoticeTimer(timer, 100_000);
  assert.equal(timer.remainingMs, DEFAULT_NOTICE_DISPLAY_MS);

  // Enqueueing a third notice behind head does not reset head timer.
  queue = enqueueNotice(queue, makeNotice('n3', '2026-10-23T10:00:01Z'));
  const unchanged = syncNoticeTimerHead(timer, queue[0].id);
  assert.strictEqual(unchanged, timer);

  // Dismissing only head promotes second notice with a fresh full 6500ms budget.
  queue = dismissHeadNotice(queue);
  assert.deepEqual(
    queue.map((n) => n.id),
    ['n2', 'n3'],
  );
  timer = syncNoticeTimerHead(timer, queue[0].id);
  assert.equal(timer.id, 'n2');
  assert.equal(timer.remainingMs, DEFAULT_NOTICE_DISPLAY_MS);
  assert.equal(timer.paused, false);
  assert.equal(timer.startedAt, null);
});

test('notice timer pauses on hover/focus and resumes with exact remaining duration', () => {
  let timer = startNoticeTimer(createNoticeTimer('n1', 6500), 1000);
  timer = pauseNoticeTimer(timer, 3200);
  assert.equal(timer.paused, true);
  assert.equal(timer.startedAt, null);
  assert.equal(timer.remainingMs, 4300);

  // Pausing for 10 seconds does not drain remainingMs.
  timer = resumeNoticeTimer(timer, 13200);
  assert.equal(timer.paused, false);
  assert.equal(timer.startedAt, 13200);
  assert.equal(timer.remainingMs, 4300);

  // Second hover after another 1300ms leaves 3000ms.
  timer = pauseNoticeTimer(timer, 14500);
  assert.equal(timer.remainingMs, 3000);

  // Elapsed past duration clamps at 0.
  timer = resumeNoticeTimer(timer, 20000);
  timer = pauseNoticeTimer(timer, 25000);
  assert.equal(timer.remainingMs, 0);
});

test('dismissHeadNotice removes only head while dismissAllNotices clears entire queue', () => {
  const queue = [makeNotice('a'), makeNotice('b'), makeNotice('c')];
  assert.deepEqual(
    dismissHeadNotice(queue).map((n) => n.id),
    ['b', 'c'],
  );
  assert.deepEqual(
    dismissNoticeById(queue, 'b').map((n) => n.id),
    ['a', 'c'],
  );
  assert.deepEqual(dismissHeadNotice([makeNotice('only')]), []);
  assert.deepEqual(dismissAllNotices(), []);
});

test('appToast store supports tone defaults, hover/focus pause-resume, manual dismiss, and cap eviction', () => {
  const clock = makeFakeClock();
  const store = createAppToastStore({
    maxItems: 2,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  let notifications = 0;
  const unsubscribe = store.subscribe(() => {
    notifications++;
  });

  const info = store.show({ tone: 'info', message: 'Saved' });
  assert.equal(info.durationMs, DEFAULT_APP_TOAST_DURATION_MS.info);
  assert.equal(store.getSnapshot().length, 1);

  // Hover after 1000ms -> 2000ms remaining; waiting 5000ms while paused keeps toast visible.
  clock.advance(1000);
  store.pause(info.id);
  clock.advance(5000);
  assert.equal(store.getSnapshot().length, 1);
  assert.equal(store.getSnapshot()[0].remainingMs, 2000);

  // Resume and verify it dismisses after remaining 2000ms, not earlier.
  store.resume(info.id);
  clock.advance(1999);
  assert.equal(store.getSnapshot().length, 1);
  clock.advance(1);
  assert.equal(store.getSnapshot().length, 0);
  assert.equal(clock.pendingCount(), 0);

  // Eviction when exceeding maxItems clears oldest toast and its timer.
  const t1 = store.show({ tone: 'success', message: 'One' });
  const t2 = store.show({ tone: 'error', message: 'Two', title: 'Oops' });
  const t3 = store.show({ tone: 'info', message: 'Three' });
  assert.deepEqual(
    store.getSnapshot().map((item) => item.id),
    [t2.id, t3.id],
  );
  assert.equal(t2.title, 'Oops');
  store.dismiss(t1.id); // already evicted, no-op
  store.dismiss(t2.id);
  assert.deepEqual(
    store.getSnapshot().map((item) => item.id),
    [t3.id],
  );
  store.clear();
  assert.equal(store.getSnapshot().length, 0);
  assert.equal(clock.pendingCount(), 0);
  assert.ok(notifications > 0);
  unsubscribe();
});

test('global convenience toast helpers emit tones cleanly and only retain warning/error or explicit persistHistory entries', () => {
  clearAppToasts();
  clearAppToastHistory();
  const s = showSuccessToast('Done', 'OK', 0);
  const i = showInfoToast('Heads up', undefined, 0);
  const retainedInfo = showInfoToast('Watcher triggered', 'Ordis', 0, { persistHistory: true });
  const w = showWarningToast('Cached data', undefined, 0);
  const e = showErrorToast('Failed', 'Err', 0);
  assert.deepEqual(
    appToastStore.getSnapshot().map((t) => [t.id, t.tone, t.message, t.title]),
    [
      [s.id, 'success', 'Done', 'OK'],
      [i.id, 'info', 'Heads up', undefined],
      [retainedInfo.id, 'info', 'Watcher triggered', 'Ordis'],
      [w.id, 'warning', 'Cached data', undefined],
      [e.id, 'error', 'Failed', 'Err'],
    ],
  );
  // Transient success/info toasts do not pollute notification center history or unread badge.
  assert.equal(appToastStore.getHistory().length, 3);
  assert.equal(appToastStore.getUnreadCount(), 3);

  // Manual dismiss marks the corresponding retained history item as read.
  dismissAppToast(w.id);
  assert.equal(appToastStore.getSnapshot().length, 4);
  assert.equal(appToastStore.getUnreadCount(), 2);

  markAppToastHistoryItemRead(e.id);
  assert.equal(appToastStore.getUnreadCount(), 1);

  markAppToastHistoryRead();
  assert.equal(appToastStore.getUnreadCount(), 0);
  dismissAppToast(i.id);
  assert.equal(appToastStore.getSnapshot().length, 3);
  clearAppToasts();
  clearAppToastHistory();
  assert.equal(appToastStore.getSnapshot().length, 0);
  assert.equal(appToastStore.getHistory().length, 0);
});

test('appToast auto-marks foreground displayed toasts as read while keeping background-missed and evicted toasts unread', () => {
  const clock = makeFakeClock();
  let foreground = true;
  const store = createAppToastStore({
    maxItems: 2,
    now: clock.now,
    isForeground: () => foreground,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  // Foreground toast finishes displaying -> automatically marked read.
  const fgWarn = store.show({ tone: 'warning', message: 'Foreground warning', durationMs: 2000 });
  assert.equal(store.getUnreadCount(), 1);
  clock.advance(2000);
  assert.equal(store.getSnapshot().length, 0);
  assert.equal(store.getHistory().find((h) => h.id === fgWarn.id)?.read, true);
  assert.equal(store.getUnreadCount(), 0);

  // Background / unfocused toast finishes timer -> stays unread until user opens notification center.
  foreground = false;
  const bgErr = store.show({ tone: 'error', message: 'Missed background error', durationMs: 2000 });
  clock.advance(2000);
  assert.equal(store.getSnapshot().length, 0);
  assert.equal(store.getHistory().find((h) => h.id === bgErr.id)?.read, false);
  assert.equal(store.getUnreadCount(), 1);

  // Explicit user dismiss marks read even when window foreground reports false.
  const manualErr = store.show({ tone: 'error', message: 'User closed error', durationMs: 5000 });
  assert.equal(store.getUnreadCount(), 2);
  store.dismiss(manualErr.id, { reason: 'user' });
  assert.equal(store.getHistory().find((h) => h.id === manualErr.id)?.read, true);
  assert.equal(store.getUnreadCount(), 1);

  // Eviction under maxItems keeps evicted entry unread.
  foreground = true;
  const ev1 = store.show({ tone: 'error', message: 'Err 1', durationMs: 5000 });
  store.show({ tone: 'error', message: 'Err 2', durationMs: 5000 });
  store.show({ tone: 'error', message: 'Err 3', durationMs: 5000 });
  assert.equal(store.getHistory().find((h) => h.id === ev1.id)?.read, false);

  store.clear();
  store.clearHistory();
});

test('notificationCenterModel prunes expired and transient items and tracks read/cleared watermarks cleanly', () => {
  const now = Date.parse('2026-12-05T12:00:00Z');
  const sessionStartedAt = now - 10 * 60 * 1000;

  const persisted: PersistedInboxItem[] = [
    {
      id: 'legacy-success',
      tone: 'success',
      message: '已保存',
      count: 1,
      createdAt: now - 60_000,
      updatedAt: now - 60_000,
      read: false,
      source: 'app',
    },
    {
      id: 'expired-error',
      tone: 'error',
      message: 'Old error',
      count: 1,
      createdAt: now - INBOX_RETENTION_MS - 1000,
      updatedAt: now - INBOX_RETENTION_MS - 1000,
      read: false,
      source: 'app',
    },
    {
      id: 'recent-unread-error',
      tone: 'error',
      message: 'Recent error',
      count: 1,
      createdAt: now - 30 * 60 * 1000,
      updatedAt: now - 30 * 60 * 1000,
      read: false,
      source: 'app',
    },
    {
      id: 'retained-watcher',
      tone: 'info',
      message: 'Watcher alert',
      count: 1,
      createdAt: now - 5 * 60 * 1000,
      updatedAt: now - 5 * 60 * 1000,
      read: false,
      source: 'app',
      retained: true,
    },
  ];

  assert.equal(shouldRetainInboxItem(persisted[0], now), false);
  assert.equal(shouldRetainInboxItem(persisted[1], now), false);
  assert.equal(shouldRetainInboxItem(persisted[2], now), true);
  assert.equal(shouldRetainInboxItem(persisted[3], now), true);

  const worldNotices: WorldNotice[] = [
    makeNotice('old-expired', new Date(now - INBOX_RETENTION_MS - 60_000).toISOString()),
    makeNotice('prev-session', new Date(now - 2 * 60 * 60 * 1000).toISOString()),
    {
      ...makeNotice('ordis-shown', new Date(now - 2 * 60 * 1000).toISOString()),
      systemState: 'ordis-takeover',
    },
    makeNotice('live-missed', new Date(now - 60 * 1000).toISOString()),
  ];

  const liveHistory = [
    {
      id: 'world:live-missed',
      tone: 'info' as const,
      title: 'Title live-missed',
      message: 'Body live-missed',
      count: 1,
      createdAt: now - 60 * 1000,
      updatedAt: now - 60 * 1000,
      read: false,
      source: 'world' as const,
      meta: 'alert',
    },
  ];

  const merged = mergeNotificationInbox({
    persisted,
    worldNotices,
    liveHistory,
    readIds: new Set(),
    dismissedIds: new Set(),
    readBefore: 0,
    clearedBefore: 0,
    sessionStartedAt,
    now,
    en: false,
  });

  const byId = new Map(merged.map((item) => [item.id, item]));
  assert.equal(byId.has('legacy-success'), false, 'transient success toast should be dropped');
  assert.equal(byId.has('expired-error'), false, 'expired error >24h should be pruned');
  assert.equal(byId.has('world:old-expired'), false, 'expired world notice >24h should be pruned');

  assert.equal(byId.get('recent-unread-error')?.read, false, 'persisted unread error within 24h stays unread');
  assert.equal(byId.get('retained-watcher')?.read, false, 'explicitly retained watcher stays unread');
  assert.equal(byId.get('world:prev-session')?.read, true, 'historical SQLite world notice from prior session is read');
  assert.equal(byId.get('world:ordis-shown')?.read, true, 'Ordis-takeover world notice is already displayed -> read');
  assert.equal(byId.get('world:live-missed')?.read, false, 'live missed world notice stays unread');

  // Opening/clearing watermarks suppress read/cleared items without needing unbounded ID sets.
  const afterRead = mergeNotificationInbox({
    persisted: merged,
    worldNotices,
    liveHistory,
    readIds: new Set(),
    dismissedIds: new Set(),
    readBefore: now,
    clearedBefore: 0,
    sessionStartedAt,
    now,
    en: false,
  });
  assert.equal(afterRead.every((item) => item.read), true);

  const afterClear = mergeNotificationInbox({
    persisted: [],
    worldNotices,
    liveHistory: [],
    readIds: new Set(),
    dismissedIds: new Set(),
    readBefore: now,
    clearedBefore: now,
    sessionStartedAt,
    now,
    en: false,
  });
  assert.equal(afterClear.length, 0);
});

test('appToast store deduplicates repeated bursts, tracks history, and skips silentHistory entries', () => {
  const clock = makeFakeClock();
  const store = createAppToastStore({
    maxItems: 4,
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  const first = store.show({ tone: 'warning', message: 'Rate limited', dedupeKey: 'rate-limit' });
  assert.equal(first.count, 1);
  assert.equal(first.revision, 1);

  clock.advance(2000);
  const second = store.show({ tone: 'warning', message: 'Rate limited (retry)', dedupeKey: 'rate-limit' });
  assert.equal(second.id, first.id);
  assert.equal(second.count, 2);
  assert.equal(second.revision, 2);
  assert.equal(store.getSnapshot().length, 1);
  assert.equal(store.getHistory().length, 1);
  assert.equal(store.getHistory()[0].count, 2);

  // silentHistory toast does not enter history
  store.show({ tone: 'info', message: 'Zoom 110%', dedupeKey: 'ui-zoom', silentHistory: true, durationMs: 1400 });
  assert.equal(store.getSnapshot().length, 2);
  assert.equal(store.getHistory().length, 1);

  // External world notice recorded into history
  store.recordHistory({ id: 'world:n1', tone: 'info', title: 'Arbitration', message: 'S-tier active', source: 'world' });
  assert.equal(store.getHistory().length, 2);
  assert.equal(store.getHistory()[0].source, 'world');

  store.clear();
  store.clearHistory();
});

test('zariman state labels, anyWeaponPart reward matching, and TennoLedger copy', () => {
  assert.equal(stateZh.corpus, 'Corpus');
  assert.equal(stateZh.grineer, 'Grineer');

  const prefs = defaultRewardPreferences();
  assert.equal(prefs.anyWeaponPart, false);
  const weapon: WorldReward = {
    id: '/Lotus/Types/Recipes/Weapons/WeaponParts/DeraVandalBarrel',
    name: 'Dera Vandal Barrel',
    quantity: 1,
    category: 'weapon',
  };
  const other: WorldReward = {
    id: '@credits',
    name: 'Credits',
    quantity: 10000,
    category: 'other',
  };
  assert.equal(matchesReward(weapon, prefs), false);
  assert.equal(matchesReward(weapon, { ...prefs, anyWeaponPart: true }), true);
  assert.equal(matchesReward(other, { ...prefs, anyWeaponPart: true }), false);

  assert.match(notificationStateHint('busy', false), /TennoLedger/);
  assert.doesNotMatch(notificationStateHint('busy', false), /MyFrame/);
  assert.match(notificationStateHint('busy', true), /TennoLedger/);
  assert.doesNotMatch(notificationStateHint('busy', true), /MyFrame/);
});

test('fissure tier labels localize all tiers and fissure filters persist safely', () => {
  assert.equal(fissureTierLabel('all', false), '所有遗物');
  assert.equal(fissureTierLabel('all', true), 'All relics');
  assert.equal(fissureTierLabel('lith', false), '古纪');
  assert.equal(fissureTierLabel('meso', false), '前纪');
  assert.equal(fissureTierLabel('neo', false), '中纪');
  assert.equal(fissureTierLabel('axi', false), '后纪');
  assert.equal(fissureTierLabel('requiem', false), '安魂');
  assert.equal(fissureTierLabel('omnia', false), '全能');
  assert.equal(fissureTierLabel('Axi', true), 'Axi');
  assert.equal(fissureTierLabel('omnia', true), 'Omnia');

  const storage = makeMemoryStorage();
  assert.equal(loadFissureMode(storage), 'all');
  assert.equal(loadFissureTier(storage), 'all');

  saveFissureMode('hard', storage);
  saveFissureTier('axi', storage);
  assert.equal(storage.getItem(FISSURE_MODE_STORAGE_KEY), 'hard');
  assert.equal(storage.getItem(FISSURE_TIER_STORAGE_KEY), 'axi');
  assert.equal(loadFissureMode(storage), 'hard');
  assert.equal(loadFissureTier(storage), 'axi');

  // Legacy worldFissureMode fallback works; invalid values safely fall back to 'all'.
  assert.equal(loadFissureMode(makeMemoryStorage({ worldFissureMode: 'storm' })), 'storm');
  assert.equal(loadFissureMode(makeMemoryStorage({ [FISSURE_MODE_STORAGE_KEY]: 'invalid' })), 'all');
  assert.equal(loadFissureTier(makeMemoryStorage({ [FISSURE_TIER_STORAGE_KEY]: 'invalid' })), 'all');
  saveFissureTier('invalid', storage);
  assert.equal(loadFissureTier(storage), 'axi');
});
