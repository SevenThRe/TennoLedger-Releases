import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from './api';
import {
  ORDIS_STATE_SYNC_EVENT,
  ORDIS_STORAGE_KEY,
  parseOrdisState,
  type OrdisStoredState,
} from './ordisModel';
import {
  ORDIS_IDLE_CHATTER_TRIGGER_EVENT,
  ORDIS_IDLE_PREFS_EVENT,
  ORDIS_IDLE_PREFS_KEY,
  defaultOrdisIdlePrefs,
  isOrdisNotificationTakeoverActive,
  normalizeOrdisIdlePrefs,
  parseOrdisIdlePrefs,
  serializeOrdisIdlePrefs,
  type OrdisIdleCategory,
  type OrdisIdleChatterPreferences,
} from './ordisIdleChatterModel';

const NATIVE_IDLE_PREFS_SYNC_EVENT = 'ordis-idle-prefs-sync';
const NATIVE_ORDIS_STATE_SYNC_EVENT = 'ordis-state-sync';
export const NATIVE_IDLE_CHATTER_TRIGGER_EVENT = 'ordis-idle-chatter-trigger';

function syncNativeNotificationTakeover(enabled: boolean): void {
  if (!native) return;
  void invoke('ordis_set_notification_takeover', { enabled }).catch(() => {});
}

export function readOrdisIdlePrefs(): OrdisIdleChatterPreferences {
  try {
    return parseOrdisIdlePrefs(localStorage.getItem(ORDIS_IDLE_PREFS_KEY));
  } catch {
    return defaultOrdisIdlePrefs();
  }
}

export function writeOrdisIdlePrefs(
  prefs: OrdisIdleChatterPreferences,
): OrdisIdleChatterPreferences {
  const normalized = normalizeOrdisIdlePrefs(prefs);
  try {
    localStorage.setItem(ORDIS_IDLE_PREFS_KEY, serializeOrdisIdlePrefs(normalized));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
  try {
    window.dispatchEvent(
      new CustomEvent<OrdisIdleChatterPreferences>(ORDIS_IDLE_PREFS_EVENT, {
        detail: normalized,
      }),
    );
  } catch {
    // Ignore non-browser test environments.
  }
  if (native) {
    void emit(NATIVE_IDLE_PREFS_SYNC_EVENT, normalized).catch(() => {});
    syncNativeNotificationTakeover(normalized.takeoverNotifications);
  }
  return normalized;
}

export function triggerOrdisIdleChatterNow(category?: OrdisIdleCategory): void {
  const detail = category ? { category } : {};
  try {
    window.dispatchEvent(
      new CustomEvent<{ category?: OrdisIdleCategory }>(ORDIS_IDLE_CHATTER_TRIGGER_EVENT, {
        detail,
      }),
    );
  } catch {
    // Ignore non-browser environments.
  }
  if (native) {
    void emit(NATIVE_IDLE_CHATTER_TRIGGER_EVENT, detail).catch(() => {});
  }
}

export function readOrdisCompanionHidden(): boolean {
  try {
    return parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY)).hidden;
  } catch {
    return false;
  }
}

export function useOrdisIdlePrefs() {
  const [prefs, setPrefs] = useState<OrdisIdleChatterPreferences>(readOrdisIdlePrefs);

  useEffect(() => {
    const reload = () => setPrefs(readOrdisIdlePrefs());
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<OrdisIdleChatterPreferences | undefined>).detail;
      setPrefs(detail ? normalizeOrdisIdlePrefs(detail) : readOrdisIdlePrefs());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_IDLE_PREFS_KEY || e.key === null) reload();
    };
    window.addEventListener(ORDIS_IDLE_PREFS_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offNative = native
      ? listen<Partial<OrdisIdleChatterPreferences>>(NATIVE_IDLE_PREFS_SYNC_EVENT, event => {
          if (disposed || !event.payload) return;
          setPrefs(normalizeOrdisIdlePrefs(event.payload));
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_IDLE_PREFS_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    syncNativeNotificationTakeover(prefs.takeoverNotifications);
  }, [prefs.takeoverNotifications]);

  const update = useCallback((patch: Partial<OrdisIdleChatterPreferences>) => {
    const current = readOrdisIdlePrefs();
    const merged: Partial<OrdisIdleChatterPreferences> = {
      ...current,
      ...patch,
    };
    if (patch.chatterIntervalMinutes !== undefined && patch.frequency === undefined) {
      delete merged.frequency;
    }
    const next = writeOrdisIdlePrefs(normalizeOrdisIdlePrefs(merged));
    setPrefs(next);
  }, []);

  const reset = useCallback(() => {
    const next = writeOrdisIdlePrefs(defaultOrdisIdlePrefs());
    setPrefs(next);
  }, []);

  return { prefs, update, reset };
}

export function useOrdisCompanionHidden(): boolean {
  const [companionHidden, setCompanionHidden] = useState<boolean>(readOrdisCompanionHidden);

  useEffect(() => {
    const reloadHidden = () => setCompanionHidden(readOrdisCompanionHidden());
    const onStateSync = (e: Event) => {
      const detail = (e as CustomEvent<Partial<OrdisStoredState> | undefined>).detail;
      if (detail && typeof detail.hidden === 'boolean') {
        setCompanionHidden(detail.hidden);
        return;
      }
      reloadHidden();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_STORAGE_KEY || e.key === null) {
        reloadHidden();
      }
    };
    window.addEventListener(ORDIS_STATE_SYNC_EVENT, onStateSync);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offNative = native
      ? listen<Partial<OrdisStoredState>>(NATIVE_ORDIS_STATE_SYNC_EVENT, event => {
          if (disposed || !event.payload) return;
          if (typeof event.payload.hidden === 'boolean') {
            setCompanionHidden(event.payload.hidden);
            return;
          }
          reloadHidden();
        })
      : null;
    const offFloatState = native
      ? listen<{ hidden?: boolean }>('ordis-float-state', event => {
          if (disposed || typeof event.payload?.hidden !== 'boolean') return;
          setCompanionHidden(event.payload.hidden);
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_STATE_SYNC_EVENT, onStateSync);
      window.removeEventListener('storage', onStorage);
      void offNative?.then(fn => fn()).catch(() => {});
      void offFloatState?.then(fn => fn()).catch(() => {});
    };
  }, []);

  return companionHidden;
}

export function useOrdisNotificationTakeover(): boolean {
  const { prefs } = useOrdisIdlePrefs();
  const companionHidden = useOrdisCompanionHidden();

  return isOrdisNotificationTakeoverActive(prefs, companionHidden);
}
