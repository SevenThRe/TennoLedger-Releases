import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { native } from './api';
import {
  normalizeZoom,
  zoomKey,
  appearanceKey,
  readAppearance,
  foundryCraftProgressKey,
  readFoundryCraftProgress,
  type Appearance,
  type FoundryCraftProgressStyle,
} from './settingsModel';

function stored(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function useStoredPreference<T>(
  key: string,
  read: (raw: string | null) => T,
  serialize: (value: T) => string,
) {
  const [value, setValue] = useState(() => read(stored(key)));
  useEffect(() => {
    const sync = () => setValue(read(stored(key)));
    const storage = (e: StorageEvent) => {
      if (e.key === key || e.key === null) sync();
    };
    window.addEventListener(key, sync);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener(key, sync);
      window.removeEventListener('storage', storage);
    };
  }, [key]);
  return [
    value,
    (next: T) => {
      try {
        localStorage.setItem(key, serialize(next));
      } catch {
        // Ignore storage errors in restricted previews.
      }
      setValue(next);
      window.dispatchEvent(new Event(key));
    },
  ] as const;
}

let lastAppliedNativeZoom: number | null = null;

function applyWebViewOrPreviewZoom(percent: number): void {
  const normalized = normalizeZoom(percent);
  const scale = normalized / 100;
  if (native) {
    if (lastAppliedNativeZoom === scale) return;
    lastAppliedNativeZoom = scale;
    void invoke('set_window_zoom', { scale }).catch(() => {
      // Graceful fallback when running against an older backend binary without set_window_zoom.
      if (typeof document !== 'undefined') {
        document.documentElement.style.fontSize =
          normalized === 100 ? '' : `${(scale * 16).toFixed(2)}px`;
      }
    });
    return;
  }
  if (typeof document !== 'undefined') {
    document.documentElement.style.fontSize =
      normalized === 100 ? '' : `${(scale * 16).toFixed(2)}px`;
  }
}

export const useZoom = () => {
  const [zoom, setZoom] = useStoredPreference(zoomKey, normalizeZoom, String);
  useEffect(() => {
    applyWebViewOrPreviewZoom(zoom);
  }, [zoom]);
  return [zoom, setZoom] as const;
};

export const useAppearance = () =>
  useStoredPreference<Appearance>(appearanceKey, readAppearance, JSON.stringify);

export const useFoundryCraftProgress = () =>
  useStoredPreference<FoundryCraftProgressStyle>(
    foundryCraftProgressKey,
    readFoundryCraftProgress,
    String,
  );
