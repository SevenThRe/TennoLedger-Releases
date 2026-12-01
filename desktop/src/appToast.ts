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
};

export const DEFAULT_APP_TOAST_DURATION_MS: Record<AppToastTone, number> = {
  info: 3000,
  success: 3500,
  warning: 5000,
  error: 6500,
};

type TimerHandle = ReturnType<typeof setTimeout>;

export type AppToastStoreOptions = {
  maxItems?: number;
  maxHistory?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => TimerHandle;
  clearTimer?: (handle: TimerHandle) => void;
};

export type AppToastStore = {
  show: (input: AppToastInput) => AppToastItem;
  dismiss: (id: string) => void;
  pause: (id: string) => void;
  resume: (id: string) => void;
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
  }) => void;
  markHistoryRead: () => void;
  removeHistoryItem: (id: string) => void;
  clearHistory: () => void;
  subscribe: (listener: () => void) => () => void;
};

export function createAppToastStore(options: AppToastStoreOptions = {}): AppToastStore {
  const maxItems = Math.max(1, options.maxItems ?? 5);
  const maxHistory = Math.max(5, options.maxHistory ?? 40);
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));

  let seq = 0;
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
      dismiss(id);
      return;
    }
    const handle = setTimer(() => {
      timers.delete(id);
      dismiss(id);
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
          read: false,
        };
        history = [updated, ...history.slice(0, idx), ...history.slice(idx + 1)].slice(0, maxHistory);
        return;
      }
    }

    if (entry.id && history.some((h) => h.id === entry.id)) {
      return;
    }

    const record: AppToastHistoryItem = {
      id: entry.id ?? `app-hist-${++seq}-${ts}`,
      tone: entry.tone,
      title: entry.title,
      message: entry.message,
      count: 1,
      createdAt: ts,
      updatedAt: ts,
      read: false,
      source,
      meta: entry.meta,
    };
    history = [record, ...history].slice(0, maxHistory);
  };

  const dismiss = (id: string) => {
    stopTimer(id);
    const next = items.filter((item) => item.id !== id);
    if (next.length === items.length) return;
    items = next;
    emit();
  };

  const show = (input: AppToastInput): AppToastItem => {
    const createdAt = now();
    const message = String(input.message ?? '');
    const title = input.title ? String(input.title) : undefined;
    const durationMs =
      typeof input.durationMs === 'number' && Number.isFinite(input.durationMs)
        ? Math.max(0, input.durationMs)
        : DEFAULT_APP_TOAST_DURATION_MS[input.tone];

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
      const updated: AppToastItem = {
        ...existing,
        tone: input.tone,
        message,
        title,
        durationMs,
        remainingMs: durationMs,
        startedAt: !existing.paused && durationMs > 0 ? createdAt : null,
        count: existing.count + 1,
        revision: existing.revision + 1,
        action: input.action ?? existing.action,
      };
      items = items.map((item, idx) => (idx === existingIndex ? updated : item));
      if (!input.silentHistory) {
        pushHistory({
          tone: input.tone,
          title,
          message,
          createdAt,
          incrementTargetId: existing.id,
        });
      }
      emit();
      if (!updated.paused && durationMs > 0) {
        armTimer(updated.id, durationMs);
      } else if (durationMs === 0) {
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
      paused: false,
      startedAt: durationMs > 0 ? createdAt : null,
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
    if (!input.silentHistory) {
      pushHistory({
        id: item.id,
        tone: item.tone,
        title: item.title,
        message: item.message,
        createdAt,
      });
    }
    emit();

    if (durationMs > 0) {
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
      dismiss(id);
      return;
    }
    const resumedAt = now();
    items = items.map((item) =>
      item.id === id ? { ...item, paused: false, startedAt: resumedAt } : item,
    );
    emit();
    armTimer(id, current.remainingMs);
  };

  const clear = () => {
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
    const prevLen = history.length;
    const prevHead = history[0];
    pushHistory(entry);
    if (history.length !== prevLen || history[0] !== prevHead) {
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
    clear,
    getSnapshot,
    getHistory,
    getUnreadCount,
    recordHistory,
    markHistoryRead,
    removeHistoryItem,
    clearHistory,
    subscribe,
  };
}

export const appToastStore = createAppToastStore();

export function showAppToast(input: AppToastInput): AppToastItem {
  return appToastStore.show(input);
}

export function showSuccessToast(
  message: string,
  title?: string,
  durationMs?: number,
  options?: Pick<AppToastInput, 'dedupeKey' | 'action' | 'silentHistory'>,
): AppToastItem {
  return appToastStore.show({ tone: 'success', message, title, durationMs, ...options });
}

export function showInfoToast(
  message: string,
  title?: string,
  durationMs?: number,
  options?: Pick<AppToastInput, 'dedupeKey' | 'action' | 'silentHistory'>,
): AppToastItem {
  return appToastStore.show({ tone: 'info', message, title, durationMs, ...options });
}

export function showWarningToast(
  message: string,
  title?: string,
  durationMs?: number,
  options?: Pick<AppToastInput, 'dedupeKey' | 'action' | 'silentHistory'>,
): AppToastItem {
  return appToastStore.show({ tone: 'warning', message, title, durationMs, ...options });
}

export function showErrorToast(
  message: string,
  title?: string,
  durationMs?: number,
  options?: Pick<AppToastInput, 'dedupeKey' | 'action' | 'silentHistory'>,
): AppToastItem {
  return appToastStore.show({ tone: 'error', message, title, durationMs, ...options });
}

export function dismissAppToast(id: string): void {
  appToastStore.dismiss(id);
}

export function pauseAppToast(id: string): void {
  appToastStore.pause(id);
}

export function resumeAppToast(id: string): void {
  appToastStore.resume(id);
}

export function clearAppToasts(): void {
  appToastStore.clear();
}

export function markAppToastHistoryRead(): void {
  appToastStore.markHistoryRead();
}

export function clearAppToastHistory(): void {
  appToastStore.clearHistory();
}

export function removeAppToastHistoryItem(id: string): void {
  appToastStore.removeHistoryItem(id);
}
