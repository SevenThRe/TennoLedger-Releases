import { useCallback, useEffect, useState } from 'react';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from './api';
import {
  NATIVE_ORDIS_FOUNDRY_PREFS_EVENT,
  ORDIS_FOUNDRY_PREFS_EVENT,
  ORDIS_FOUNDRY_PREFS_KEY,
  defaultOrdisFoundryPreferences,
  normalizeOrdisFoundryPreferences,
  parseOrdisFoundryPreferences,
  serializeOrdisFoundryPreferences,
  type OrdisFoundryCategory,
  type OrdisFoundryPreferences,
} from './ordisFoundryModel';

export function readOrdisFoundryPrefs(): OrdisFoundryPreferences {
  try {
    return parseOrdisFoundryPreferences(localStorage.getItem(ORDIS_FOUNDRY_PREFS_KEY));
  } catch {
    return defaultOrdisFoundryPreferences();
  }
}

export function writeOrdisFoundryPrefs(
  prefs: OrdisFoundryPreferences,
): OrdisFoundryPreferences {
  const normalized = normalizeOrdisFoundryPreferences(prefs);
  try {
    localStorage.setItem(ORDIS_FOUNDRY_PREFS_KEY, serializeOrdisFoundryPreferences(normalized));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
  try {
    window.dispatchEvent(
      new CustomEvent<OrdisFoundryPreferences>(ORDIS_FOUNDRY_PREFS_EVENT, {
        detail: normalized,
      }),
    );
  } catch {
    // Ignore non-browser environments.
  }
  if (native) {
    void emit(NATIVE_ORDIS_FOUNDRY_PREFS_EVENT, normalized).catch(() => {});
  }
  return normalized;
}

export function useOrdisFoundryPrefs() {
  const [prefs, setPrefs] = useState<OrdisFoundryPreferences>(readOrdisFoundryPrefs);

  useEffect(() => {
    const reload = () => setPrefs(readOrdisFoundryPrefs());
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<OrdisFoundryPreferences | undefined>).detail;
      setPrefs(detail ? normalizeOrdisFoundryPreferences(detail) : readOrdisFoundryPrefs());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_FOUNDRY_PREFS_KEY || e.key === null) reload();
    };
    window.addEventListener(ORDIS_FOUNDRY_PREFS_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offNative = native
      ? listen<Partial<OrdisFoundryPreferences>>(NATIVE_ORDIS_FOUNDRY_PREFS_EVENT, event => {
          if (disposed || !event.payload) return;
          setPrefs(normalizeOrdisFoundryPreferences(event.payload));
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_FOUNDRY_PREFS_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, []);

  const update = useCallback((patch: Partial<OrdisFoundryPreferences>) => {
    const current = readOrdisFoundryPrefs();
    const next = writeOrdisFoundryPrefs({
      ...current,
      ...patch,
      categories: patch.categories
        ? { ...current.categories, ...patch.categories }
        : current.categories,
    });
    setPrefs(next);
  }, []);

  const toggleCategory = useCallback((cat: OrdisFoundryCategory, enabled: boolean) => {
    const current = readOrdisFoundryPrefs();
    const next = writeOrdisFoundryPrefs({
      ...current,
      categories: {
        ...current.categories,
        [cat]: enabled,
      },
    });
    setPrefs(next);
  }, []);

  const addWhitelistId = useCallback((itemId: string) => {
    const trimmed = itemId.trim();
    if (!trimmed) return;
    const current = readOrdisFoundryPrefs();
    if (current.whitelistIds.includes(trimmed)) return;
    const next = writeOrdisFoundryPrefs({
      ...current,
      whitelistIds: [...current.whitelistIds, trimmed],
    });
    setPrefs(next);
  }, []);

  const removeWhitelistId = useCallback((itemId: string) => {
    const current = readOrdisFoundryPrefs();
    const next = writeOrdisFoundryPrefs({
      ...current,
      whitelistIds: current.whitelistIds.filter(id => id !== itemId),
    });
    setPrefs(next);
  }, []);

  const reset = useCallback(() => {
    const next = writeOrdisFoundryPrefs(defaultOrdisFoundryPreferences());
    setPrefs(next);
  }, []);

  return {
    prefs,
    update,
    toggleCategory,
    addWhitelistId,
    removeWhitelistId,
    reset,
  };
}
