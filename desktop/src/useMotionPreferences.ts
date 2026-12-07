import { useCallback, useEffect, useState } from 'react';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from './api';
import { appearanceKey, readAppearance } from './settingsModel';
import {
  motionPreferencesKey,
  parseMotionPreferences,
  readMotionPreferences,
  serializeMotionPreferences,
  type MotionAuthorityMode,
  type MotionPreferences,
  type ThemeMotionConfig,
} from './motionModel';

export const MOTION_PREFERENCES_NATIVE_EVENT = 'motion-preferences-updated';

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function loadPreferences(): MotionPreferences {
  const legacyReduced = readAppearance(readStored(appearanceKey)).reducedMotion;
  return readMotionPreferences(readStored(motionPreferencesKey), legacyReduced);
}

function persistLegacyAppearanceReduced(reduced: boolean): void {
  try {
    const current = readAppearance(readStored(appearanceKey));
    if (current.reducedMotion !== reduced) {
      localStorage.setItem(
        appearanceKey,
        JSON.stringify({ ...current, reducedMotion: reduced }),
      );
      window.dispatchEvent(new Event(appearanceKey));
    }
  } catch {
    // Ignore storage errors in restricted previews.
  }
}

export function saveMotionPreferences(next: MotionPreferences): MotionPreferences {
  const canonical = parseMotionPreferences(next);
  try {
    localStorage.setItem(motionPreferencesKey, serializeMotionPreferences(canonical));
  } catch {
    // Ignore storage errors in restricted previews.
  }
  persistLegacyAppearanceReduced(canonical.mode === 'reduced');
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(motionPreferencesKey));
  }
  if (native) {
    void emit(MOTION_PREFERENCES_NATIVE_EVENT, canonical).catch(() => {});
  }
  return canonical;
}

export function useMotionPreferences() {
  const [preferences, setPreferencesState] = useState<MotionPreferences>(loadPreferences);

  useEffect(() => {
    const sync = () => setPreferencesState(loadPreferences());
    const onAppearance = () => {
      const legacyReduced = readAppearance(readStored(appearanceKey)).reducedMotion;
      const current = loadPreferences();
      if (legacyReduced && current.mode !== 'reduced') {
        const next: MotionPreferences = { ...current, mode: 'reduced' };
        try {
          localStorage.setItem(motionPreferencesKey, serializeMotionPreferences(next));
        } catch {
          // Ignore storage errors in restricted previews.
        }
        setPreferencesState(next);
      } else if (!legacyReduced && current.mode === 'reduced') {
        const next: MotionPreferences = { ...current, mode: 'follow-theme' };
        try {
          localStorage.setItem(motionPreferencesKey, serializeMotionPreferences(next));
        } catch {
          // Ignore storage errors in restricted previews.
        }
        setPreferencesState(next);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === motionPreferencesKey || e.key === null) sync();
      else if (e.key === appearanceKey) onAppearance();
    };
    window.addEventListener(motionPreferencesKey, sync);
    window.addEventListener(appearanceKey, onAppearance);
    window.addEventListener('storage', onStorage);
    let alive = true;
    const off = native
      ? listen<MotionPreferences>(MOTION_PREFERENCES_NATIVE_EVENT, (event) => {
          if (!alive) return;
          try {
            const parsed = parseMotionPreferences(event.payload);
            setPreferencesState(parsed);
          } catch {
            // Ignore malformed cross-window payloads.
          }
        })
      : null;
    return () => {
      alive = false;
      window.removeEventListener(motionPreferencesKey, sync);
      window.removeEventListener(appearanceKey, onAppearance);
      window.removeEventListener('storage', onStorage);
      void off?.then((fn) => fn()).catch(() => {});
    };
  }, []);

  const setPreferences = useCallback((next: MotionPreferences) => {
    const canonical = saveMotionPreferences(next);
    setPreferencesState(canonical);
  }, []);

  const setMode = useCallback((mode: MotionAuthorityMode) => {
    const current = loadPreferences();
    setPreferences({ ...current, mode });
  }, [setPreferences]);

  const setCustomMotion = useCallback((custom: ThemeMotionConfig) => {
    const current = loadPreferences();
    setPreferences({ ...current, mode: 'custom', custom });
  }, [setPreferences]);

  return { preferences, setPreferences, setMode, setCustomMotion } as const;
}
