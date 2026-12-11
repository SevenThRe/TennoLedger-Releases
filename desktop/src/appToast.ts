export type AppToastTone = 'success' | 'info' | 'warning' | 'error';

export type AppToastAction = {
  label: string;
  onClick: () => void;
  dismissOnClick?: boolean;
};

export type AppToastInput = {
  tone: AppToastTone;
  message: string;
  title?: string;
  durationMs?: number;
  dedupeKey?: string;
  action?: AppToastAction;
  silentHistory?: boolean;
  persistHistory?: boolean;
};

export type AppToastDismissReason = 'user' | 'timeout' | 'evict';

export type AppToastDismissOptions = {
  reason?: AppToastDismissReason;
  markRead?: boolean;
};

export type AppToastItem = {
  id: string;
  tone: AppToastTone;
  message: string;
  title?: string;
  durationMs: number;
  remainingMs: number;
  paused: boolean;
  startedAt: number | null;
  createdAt: number;
  count: number;
  revision: number;
  dedupeKey?: string;
  action?: AppToastAction;
};

export type AppToastHistorySource = 'app' | 'world';

export type AppToastHistoryItem = {
  id: string;
  tone: AppToastTone;
  title?: string;
  message: string;
  count: number;
  createdAt: number;
  updatedAt: number;
  read: boolean;
  source: AppToastHistorySource;
  meta?: string;
  retained?: boolean;
};

export const DEFAULT_APP_TOAST_DURATION_MS: Record<AppToastTone, number> = {
  info: 3000,
  success: 3500,
  warning: 5000,
  error: 6500,
};

export function isWindowForeground(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.hidden) return false;
  if (typeof document.hasFocus === 'function') return document.hasFocus();
  return true;
}

export function shouldRecordAppToastHistory(
  input: Pick<AppToastInput, 'tone' | 'silentHistory' | 'persistHistory'>,
): boolean {
  if (input.silentHistory) return false;
  if (input.persistHistory === true) return true;
  return input.tone === 'warning' || input.tone === 'error';
}

type TimerHandle = ReturnType<typeof setTimeout>;

export type AppToastStoreOptions = {
  maxItems?: number;
  maxHistory?: number;
  now?: () => number;
  isForeground?: () => boolean;
  setTimer?: (fn: () => void, ms: number) => TimerHandle;
  clearTimer?: (handle: TimerHandle) => void;
};

export type AppToastStore = {
  show: (input: AppToastInput) => AppToastItem;
  dismiss: (id: string, options?: AppToastDismissOptions) => void;
  pause: (id: string) => void;
  resume: (id: string) => void;
  pauseAll: () => void;
  resumeAll: () => void;
  isPausedAll: () => boolean;
  clear: () => void;
  getSnapshot: () => readonly AppToastItem[];
  getHistory: () => readonly AppToastHistoryItem[];
  getUnreadCount: () => number;
  recordHistory: (entry: {
    id?: string;
    tone: AppToastTone;
    title?: string;
    message: string;
    source?: AppToastHistorySource;
    meta?: string;
    createdAt?: number;
    read?: boolean;
    retained?: boolean;
  }) => void;
  markHistoryRead: () => void;
  markHistoryItemRead: (id: string) => void;
  markHistoryItemsRead: (ids: readonly string[]) => void;
  removeHistoryItem: (id: string) => void;
  clearHistory: () => void;
  subscribe: (listener: () => void) => () => void;
};

export function createAppToastStore(options: AppToastStoreOptions = {}): AppToastStore {
  const maxItems = Math.max(1, options.maxItems ?? 5);
  const maxHistory = Math.max(5, options.maxHistory ?? 40);
  const now = options.now ?? (() => Date.now());
  const isForeground = options.isForeground ?? isWindowForeground;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));

  let seq = 0;
  let allPaused = false;
  let items: AppToastItem[] = [];
  let history: AppToastHistoryItem[] = [];
  const timers = new Map<string, TimerHandle>();
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const stopTimer = (id: string) => {
    const handle = timers.get(id);
    if (handle !== undefined) {
      clearTimer(handle);
      timers.delete(id);
    }
  };

  const armTimer = (id: string, delayMs: number) => {
    stopTimer(id);
    if (!Number.isFinite(delayMs) || delayMs <= 0) {
      dismiss(id, { reason: 'timeout' });
      return;
    }
    const handle = setTimer(() => {
      timers.delete(id);
      dismiss(id, { reason: 'timeout' });
    }, delayMs);
    timers.set(id, handle);
  };

  const pushHistory = (entry: {
    id?: string;
    tone: AppToastTone;
    title?: string;
    message: string;
    source?: AppToastHistorySource;
    meta?: string;
    createdAt?: number;
    read?: boolean;
    retained?: boolean;
    incrementTargetId?: string;
  }) => {
    const ts = entry.createdAt ?? now();
    const source = entry.source ?? 'app';

    if (entry.incrementTargetId) {
      const idx = history.findIndex((h) => h.id === entry.incrementTargetId);
      if (idx >= 0) {
        const target = history[idx];
        const updated: AppToastHistoryItem = {
          ...target,
          tone: entry.tone,
          title: entry.title,
          message: entry.message,
          count: target.count + 1,
          updatedAt: ts,
          read: entry.read ?? false,
          retained: target.retained || entry.retained ? true : undefined,
        };
        history = [updated, ...history.slice(0, idx), ...history.slice(idx + 1)].slice(0, maxHistory);
        return;
      }
    }

    if (entry.id) {
      const existingIdx = history.findIndex((h) => h.id === entry.id);
      if (existingIdx >= 0) {
        const prev = history[existingIdx];
        const nextRead = prev.read || Boolean(entry.read);
        if (
          source === 'world' &&
          (prev.tone !== entry.tone ||
            prev.title !== entry.title ||
            prev.message !== entry.message ||
            prev.meta !== (entry.meta ?? prev.meta) ||
            prev.read !== nextRead)
        ) {
          history = history.map((h, idx) =>
            idx === existingIdx
              ? {
                  ...h,
                  tone: entry.tone,
                  title: entry.title,
                  message: entry.message,
                  meta: entry.meta ?? h.meta,
                  read: nextRead,
                }
              : h,
          );
        } else if (nextRead !== prev.read) {
          history = history.map((h, idx) => (idx === existingIdx ? { ...h, read: true } : h));
        }
        return;
      }
    }

    const record: AppToastHistoryItem = {
      id: entry.id ?? `app-hist-${++seq}-${ts}`,
      tone: entry.tone,
      title: entry.title,
      message: entry.message,
      count: 1,
      createdAt: ts,
      updatedAt: ts,
      read: entry.read ?? false,
      source,
      meta: entry.meta,
      retained: entry.retained ? true : undefined,
    };
    history = [record, ...history].slice(0, maxHistory);
  };

  const markHistoryItemsRead = (ids: readonly string[]) => {
    if (!ids.length) return;
    const idSet = new Set(ids);
    if (!history.some((h) => !h.read && idSet.has(h.id))) return;
    history = history.map((h) => (!h.read && idSet.has(h.id) ? { ...h, read: true } : h));
    emit();
  };

  const markHistoryItemRead = (id: string) => {
    markHistoryItemsRead([id]);
  };

  const dismiss = (id: string, dismissOptions: AppToastDismissOptions = {}) => {
    stopTimer(id);
    const reason = dismissOptions.reason ?? 'user';
    const shouldMarkRead =
      typeof dismissOptions.markRead === 'boolean'
        ? dismissOptions.markRead
        : reason === 'user'
          ? true
          : reason === 'timeout'
            ? isForeground()
            : false;

    const next = items.filter((item) => item.id !== id);
    const removedActive = next.length !== items.length;
    if (removedActive) {
      items = next;
    }

    let markedHistoryRead = false;
    if (shouldMarkRead && history.some((h) => h.id === id && !h.read)) {
      history = history.map((h) => (h.id === id && !h.read ? { ...h, read: true } : h));
      markedHistoryRead = true;
    }

    if (removedActive || markedHistoryRead) {
      emit();
    }
  };

  const show = (input: AppToastInput): AppToastItem => {
    const createdAt = now();
    const message = String(input.message ?? '');
    const title = input.title ? String(input.title) : undefined;
    const durationMs =
      typeof input.durationMs === 'number' && Number.isFinite(input.durationMs)
        ? Math.max(0, input.durationMs)
        : DEFAULT_APP_TOAST_DURATION_MS[input.tone];
    const recordToHistory = shouldRecordAppToastHistory(input);

    const existingIndex = items.findIndex((existing) =>
      input.dedupeKey
        ? existing.dedupeKey === input.dedupeKey
        : !existing.dedupeKey &&
          existing.tone === input.tone &&
          existing.title === title &&
          existing.message === message,
    );

    if (existingIndex >= 0) {
      const existing = items[existingIndex];
      const nextPaused = allPaused || existing.paused;
      const updated: AppToastItem = {
        ...existing,
        tone: input.tone,
        message,
        title,
        durationMs,
        remainingMs: durationMs,
        paused: nextPaused,
        startedAt: !nextPaused && durationMs > 0 ? createdAt : null,
        count: existing.count + 1,
        revision: existing.revision + 1,
        action: input.action ?? existing.action,
      };
      items = [
        ...items.slice(0, existingIndex),
        ...items.slice(existingIndex + 1),
        updated,
      ];
      if (recordToHistory) {
        pushHistory({
          id: existing.id,
          tone: input.tone,
          title,
          message,
          createdAt,
          retained: input.persistHistory === true,
          incrementTargetId: existing.id,
        });
      }
      emit();
      if (!updated.paused && durationMs > 0) {
        armTimer(updated.id, durationMs);
      } else {
        stopTimer(updated.id);
      }
      return updated;
    }

    const item: AppToastItem = {
      id: `app-toast-${++seq}-${createdAt}`,
      tone: input.tone,
      message,
      title,
      durationMs,
      remainingMs: durationMs,
      paused: allPaused,
      startedAt: !allPaused && durationMs > 0 ? createdAt : null,
      createdAt,
      count: 1,
      revision: 1,
      dedupeKey: input.dedupeKey,
      action: input.action,
    };

    const next = [...items, item];
    while (next.length > maxItems) {
      const evicted = next.shift();
      if (evicted) stopTimer(evicted.id);
    }
    items = next;
    if (recordToHistory) {
      pushHistory({
        id: item.id,
        tone: item.tone,
        title: item.title,
        message: item.message,
        createdAt,
        retained: input.persistHistory === true,
      });
    }
    emit();

    if (!allPaused && durationMs > 0) {
      armTimer(item.id, durationMs);
    }
    return item;
  };

  const pause = (id: string) => {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return;
    const current = items[index];
    if (current.paused) return;
    stopTimer(id);
    const elapsed = current.startedAt !== null ? Math.max(0, now() - current.startedAt) : 0;
    const remainingMs = Math.max(0, current.remainingMs - elapsed);
    items = items.map((item) =>
      item.id === id ? { ...item, remainingMs, paused: true, startedAt: null } : item,
    );
    emit();
  };

  const resume = (id: string) => {
    if (allPaused) return;
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) return;
    const current = items[index];
    if (!current.paused) return;
    if (current.durationMs === 0) {
      items = items.map((item) =>
        item.id === id ? { ...item, paused: false, startedAt: null } : item,
      );
      emit();
      return;
    }
    if (current.remainingMs <= 0) {
      dismiss(id, { reason: 'timeout' });
      return;
    }
    const resumedAt = now();
    items = items.map((item) =>
      item.id === id ? { ...item, paused: false, startedAt: resumedAt } : item,
    );
    emit();
    armTimer(id, current.remainingMs);
  };

  const pauseAll = () => {
    allPaused = true;
    if (!items.length) return;
    const pausedAt = now();
    let changed = false;
    items = items.map((item) => {
      stopTimer(item.id);
      if (item.paused) return item;
      changed = true;
      const elapsed = item.startedAt !== null ? Math.max(0, pausedAt - item.startedAt) : 0;
      const remainingMs = Math.max(0, item.remainingMs - elapsed);
      return { ...item, remainingMs, paused: true, startedAt: null };
    });
    if (changed) emit();
  };

  const resumeAll = () => {
    if (!allPaused && !items.some((item) => item.paused)) return;
    allPaused = false;
    if (!items.length) return;
    const resumedAt = now();
    const expiredIds: string[] = [];
    const toArm: Array<{ id: string; remainingMs: number }> = [];
    let changed = false;

    items = items.map((item) => {
      if (!item.paused) return item;
      changed = true;
      if (item.durationMs === 0) {
        return { ...item, paused: false, startedAt: null };
      }
      if (item.remainingMs <= 0) {
        expiredIds.push(item.id);
        return item;
      }
      toArm.push({ id: item.id, remainingMs: item.remainingMs });
      return { ...item, paused: false, startedAt: resumedAt };
    });

    for (const id of expiredIds) {
      dismiss(id, { reason: 'timeout' });
    }
    if (changed && !expiredIds.length) {
      emit();
    }
    for (const entry of toArm) {
      armTimer(entry.id, entry.remainingMs);
    }
  };

  const isPausedAll = (): boolean => allPaused;

  const clear = () => {
    allPaused = false;
    for (const id of timers.keys()) {
      clearTimer(timers.get(id)!);
    }
    timers.clear();
    if (!items.length) return;
    items = [];
    emit();
  };

  const getSnapshot = (): readonly AppToastItem[] => items;

  const getHistory = (): readonly AppToastHistoryItem[] => history;

  const getUnreadCount = (): number => history.reduce((sum, h) => sum + (h.read ? 0 : 1), 0);

  const recordHistory: AppToastStore['recordHistory'] = (entry) => {
    const prevHistory = history;
    pushHistory(entry);
    if (history !== prevHistory) {
      emit();
    }
  };

  const markHistoryRead = () => {
    if (!history.some((h) => !h.read)) return;
    history = history.map((h) => (h.read ? h : { ...h, read: true }));
    emit();
  };

  const removeHistoryItem = (id: string) => {
    const next = history.filter((h) => h.id !== id);
    if (next.length === history.length) return;
    history = next;
    emit();
  };

  const clearHistory = () => {
    if (!history.length) return;
    history = [];
    emit();
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return {
    show,
    dismiss,
    pause,
    resume,
    pauseAll,
    resumeAll,
    isPausedAll,
    clear,
    getSnapshot,
    getHistory,
    getUnreadCount,
    recordHistory,
    markHistoryRead,
    markHistoryItemRead,
    markHistoryItemsRead,
    removeHistoryItem,
    clearHistory,
    subscribe,
  };
}

export const appToastStore = createAppToastStore();

export function showAppToast(input: AppToastInput): AppToastItem {
  return appToastStore.show(input);
}

type ToastHelperOptions = Pick<AppToastInput, 'dedupeKey' | 'action' | 'silentHistory' | 'persistHistory'>;

export function showSuccessToast(
  message: string,
  title?: string,
  durationMs?: number,
  options?: ToastHelperOptions,
): AppToastItem {
  return appToastStore.show({ tone: 'success', message, title, durationMs, ...options });
}

export function showInfoToast(
  message: string,
  title?: string,
  durationMs?: number,
  options?: ToastHelperOptions,
): AppToastItem {
  return appToastStore.show({ tone: 'info', message, title, durationMs, ...options });
}

export function showWarningToast(
  message: string,
  title?: string,
  durationMs?: number,
  options?: ToastHelperOptions,
): AppToastItem {
  return appToastStore.show({ tone: 'warning', message, title, durationMs, ...options });
}

export function showErrorToast(
  message: string,
  title?: string,
  durationMs?: number,
  options?: ToastHelperOptions,
): AppToastItem {
  return appToastStore.show({ tone: 'error', message, title, durationMs, ...options });
}

export function dismissAppToast(id: string, options?: AppToastDismissOptions): void {
  appToastStore.dismiss(id, options);
}

export function pauseAppToast(id: string): void {
  appToastStore.pause(id);
}

export function resumeAppToast(id: string): void {
  appToastStore.resume(id);
}

export function pauseAllAppToasts(): void {
  appToastStore.pauseAll();
}

export function resumeAllAppToasts(): void {
  appToastStore.resumeAll();
}

export function clearAppToasts(): void {
  appToastStore.clear();
}

export function markAppToastHistoryRead(): void {
  appToastStore.markHistoryRead();
}

export function markAppToastHistoryItemRead(id: string): void {
  appToastStore.markHistoryItemRead(id);
}

export function markAppToastHistoryItemsRead(ids: readonly string[]): void {
  appToastStore.markHistoryItemsRead(ids);
}

export function clearAppToastHistory(): void {
  appToastStore.clearHistory();
}

export function removeAppToastHistoryItem(id: string): void {
  appToastStore.removeHistoryItem(id);
}
