export type AppToastTone = 'success' | 'info' | 'error';

export type AppToastInput = {
  tone: AppToastTone;
  message: string;
  title?: string;
  durationMs?: number;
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
};

export const DEFAULT_APP_TOAST_DURATION_MS: Record<AppToastTone, number> = {
  success: 5000,
  info: 3000,
  error: 4000,
};

type TimerHandle = ReturnType<typeof setTimeout>;

export type AppToastStoreOptions = {
  maxItems?: number;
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
  subscribe: (listener: () => void) => () => void;
};

export function createAppToastStore(options: AppToastStoreOptions = {}): AppToastStore {
  const maxItems = Math.max(1, options.maxItems ?? 5);
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));

  let seq = 0;
  let items: AppToastItem[] = [];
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

  const dismiss = (id: string) => {
    stopTimer(id);
    const next = items.filter((item) => item.id !== id);
    if (next.length === items.length) return;
    items = next;
    emit();
  };

  const show = (input: AppToastInput): AppToastItem => {
    const createdAt = now();
    const durationMs =
      typeof input.durationMs === 'number' && Number.isFinite(input.durationMs)
        ? Math.max(0, input.durationMs)
        : DEFAULT_APP_TOAST_DURATION_MS[input.tone];
    const item: AppToastItem = {
      id: `app-toast-${++seq}-${createdAt}`,
      tone: input.tone,
      message: String(input.message ?? ''),
      title: input.title ? String(input.title) : undefined,
      durationMs,
      remainingMs: durationMs,
      paused: false,
      startedAt: durationMs > 0 ? createdAt : null,
      createdAt,
    };

    const next = [...items, item];
    while (next.length > maxItems) {
      const evicted = next.shift();
      if (evicted) stopTimer(evicted.id);
    }
    items = next;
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

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return { show, dismiss, pause, resume, clear, getSnapshot, subscribe };
}

export const appToastStore = createAppToastStore();

export function showAppToast(input: AppToastInput): AppToastItem {
  return appToastStore.show(input);
}

export function showSuccessToast(
  message: string,
  title?: string,
  durationMs?: number,
): AppToastItem {
  return appToastStore.show({ tone: 'success', message, title, durationMs });
}

export function showInfoToast(
  message: string,
  title?: string,
  durationMs?: number,
): AppToastItem {
  return appToastStore.show({ tone: 'info', message, title, durationMs });
}

export function showErrorToast(
  message: string,
  title?: string,
  durationMs?: number,
): AppToastItem {
  return appToastStore.show({ tone: 'error', message, title, durationMs });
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
