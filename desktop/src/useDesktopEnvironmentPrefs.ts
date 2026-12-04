import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from './api.ts';
import type { AgenticVisionConsent } from './assistantConfigModel.ts';
import {
  ORDIS_COMPANION_UTTERANCE_EVENT,
  ORDIS_DESKTOP_ENV_STORAGE_KEY,
  ORDIS_DESKTOP_ENV_SYNC_EVENT,
  ORDIS_LIVE_SELECTION_EVENT,
  appendCompanionUtterance,
  parseDesktopEnvironmentPrefs,
  serializeDesktopEnvironmentPrefs,
  type CompanionUtteranceRecord,
  type DesktopEnvironmentPrefs,
  type DesktopEnvironmentSnapshot,
  type LiveUiSelectionContext,
} from './desktopEnvironmentModel.ts';

const NATIVE_DESKTOP_ENV_EVENT = 'ordis-desktop-env-native-sync';
const NATIVE_UTTERANCE_EVENT = 'ordis-companion-utterance-native';
const NATIVE_LIVE_SELECTION_EVENT = 'ordis-live-selection-native';
const UTTERANCE_STORAGE_KEY = 'tennoledger.ordis.recentUtterances.v1';

let memoryUtterances: CompanionUtteranceRecord[] = [];
let memorySelection: LiveUiSelectionContext | null = null;

export function readDesktopEnvironmentPrefs(
  fallbackVisionConsent?: AgenticVisionConsent,
): DesktopEnvironmentPrefs {
  if (typeof localStorage === 'undefined') {
    return parseDesktopEnvironmentPrefs(null, fallbackVisionConsent);
  }
  try {
    return parseDesktopEnvironmentPrefs(
      localStorage.getItem(ORDIS_DESKTOP_ENV_STORAGE_KEY),
      fallbackVisionConsent,
    );
  } catch {
    return parseDesktopEnvironmentPrefs(null, fallbackVisionConsent);
  }
}

export function writeDesktopEnvironmentPrefs(
  prefs: DesktopEnvironmentPrefs,
): DesktopEnvironmentPrefs {
  const serialized = serializeDesktopEnvironmentPrefs(prefs);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(ORDIS_DESKTOP_ENV_STORAGE_KEY, serialized);
    } catch {
      // Ignore storage quota errors.
    }
  }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent<DesktopEnvironmentPrefs>(ORDIS_DESKTOP_ENV_SYNC_EVENT, {
          detail: prefs,
        }),
      );
    } catch {
      // Ignore non-DOM test runtimes.
    }
  }
  if (native) {
    const rustConsent =
      prefs.visionConsent === 'active_window' ? 'active_foreground' : prefs.visionConsent;
    void invoke('set_vision_consent', { consent: rustConsent }).catch(() => {});
    void emit(NATIVE_DESKTOP_ENV_EVENT, prefs).catch(() => {});
  }
  return prefs;
}

export function useDesktopEnvironmentPrefs(fallbackVisionConsent?: AgenticVisionConsent) {
  const [prefs, setPrefs] = useState<DesktopEnvironmentPrefs>(() =>
    readDesktopEnvironmentPrefs(fallbackVisionConsent),
  );

  useEffect(() => {
    if (!native) return;
    const rustConsent =
      prefs.visionConsent === 'active_window' ? 'active_foreground' : prefs.visionConsent;
    void invoke('set_vision_consent', { consent: rustConsent }).catch(() => {});
  }, [prefs.visionConsent]);

  useEffect(() => {
    const reload = () => setPrefs(readDesktopEnvironmentPrefs(fallbackVisionConsent));
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<DesktopEnvironmentPrefs | undefined>).detail;
      if (detail && typeof detail === 'object') {
        setPrefs(detail);
        return;
      }
      reload();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_DESKTOP_ENV_STORAGE_KEY || e.key === null) {
        reload();
      }
    };
    window.addEventListener(ORDIS_DESKTOP_ENV_SYNC_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offNative = native
      ? listen<DesktopEnvironmentPrefs>(NATIVE_DESKTOP_ENV_EVENT, event => {
          if (disposed) return;
          if (event.payload && typeof event.payload === 'object') {
            setPrefs(event.payload);
          } else {
            reload();
          }
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_DESKTOP_ENV_SYNC_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [fallbackVisionConsent]);

  const update = useCallback((patch: Partial<DesktopEnvironmentPrefs>) => {
    setPrefs(prev => {
      const next: DesktopEnvironmentPrefs = { ...prev, ...patch };
      writeDesktopEnvironmentPrefs(next);
      return next;
    });
  }, []);

  return { prefs, update };
}

export function readRecentCompanionUtterances(): CompanionUtteranceRecord[] {
  if (memoryUtterances.length > 0) return [...memoryUtterances];
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(UTTERANCE_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: CompanionUtteranceRecord[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (
        typeof rec.id === 'string' &&
        typeof rec.kind === 'string' &&
        typeof rec.text === 'string' &&
        typeof rec.atMs === 'number'
      ) {
        valid.push({
          id: rec.id,
          kind: rec.kind,
          text: rec.text,
          atMs: rec.atMs,
        });
      }
    }
    memoryUtterances = valid.slice(-8);
    return [...memoryUtterances];
  } catch {
    return [];
  }
}

export function recordCompanionUtterance(entry: CompanionUtteranceRecord): CompanionUtteranceRecord[] {
  const current = readRecentCompanionUtterances();
  const next = appendCompanionUtterance(current, entry, 8);
  memoryUtterances = next;
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(UTTERANCE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota issues.
    }
  }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent<CompanionUtteranceRecord[]>(ORDIS_COMPANION_UTTERANCE_EVENT, {
          detail: next,
        }),
      );
    } catch {
      // Ignore non-DOM runtimes.
    }
  }
  if (native) {
    void emit(NATIVE_UTTERANCE_EVENT, next).catch(() => {});
  }
  return next;
}

export function publishLiveUiSelection(selection: LiveUiSelectionContext | null): void {
  memorySelection = selection;
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent<LiveUiSelectionContext | null>(ORDIS_LIVE_SELECTION_EVENT, {
          detail: selection,
        }),
      );
    } catch {
      // Ignore non-DOM runtimes.
    }
  }
  if (native) {
    void emit(NATIVE_LIVE_SELECTION_EVENT, selection).catch(() => {});
  }
}

export function getLiveUiSelection(): LiveUiSelectionContext | null {
  return memorySelection;
}

export async function fetchDesktopEnvironmentSnapshot(options: {
  includeWindowPerch: boolean;
  includeMedia: boolean;
  trackedHwnd?: number | null;
}): Promise<DesktopEnvironmentSnapshot | null> {
  if (!native) return null;
  try {
    const raw = await invoke<Partial<DesktopEnvironmentSnapshot>>('ordis_environment_snapshot', {
      includeWindowPerch: options.includeWindowPerch,
      includeMedia: options.includeMedia,
      trackedHwnd:
        typeof options.trackedHwnd === 'number' && Number.isFinite(options.trackedHwnd)
          ? Math.trunc(options.trackedHwnd)
          : null,
    });
    if (!raw || typeof raw !== 'object') return null;
    return {
      osIdleMs: typeof raw.osIdleMs === 'number' && Number.isFinite(raw.osIdleMs) ? raw.osIdleMs : 0,
      trackedWindow: raw.trackedWindow ?? null,
      mediaPlaying: Boolean(raw.mediaPlaying),
      mediaApp: typeof raw.mediaApp === 'string' ? raw.mediaApp : null,
      mediaTitle: typeof raw.mediaTitle === 'string' ? raw.mediaTitle : null,
      audioPeak:
        typeof raw.audioPeak === 'number' && Number.isFinite(raw.audioPeak)
          ? Math.max(0, Math.min(1, raw.audioPeak))
          : 0,
      beatOnset: Boolean(raw.beatOnset),
      bpmEstimate:
        typeof raw.bpmEstimate === 'number' && Number.isFinite(raw.bpmEstimate)
          ? Math.max(0, Math.round(raw.bpmEstimate))
          : 0,
    };
  } catch {
    return null;
  }
}
