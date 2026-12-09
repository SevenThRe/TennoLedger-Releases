import { useCallback, useEffect, useRef, useState } from 'react';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from './api.ts';
import {
  NATIVE_ORDIS_CHOREOGRAPHY_SYNC_EVENT,
  ORDIS_CHOREOGRAPHY_STORAGE_KEY,
  ORDIS_CHOREOGRAPHY_SYNC_EVENT,
  compileChoreographyClipToCue,
  parseStoredChoreographyClips,
  serializeChoreographyPack,
  upsertChoreographyClips,
  type OrdisChoreographyClip,
} from './ordisChoreographyPackModel.ts';
import {
  NATIVE_ORDIS_DIRECTOR_EVENT,
  ORDIS_DIRECTOR_EVENT,
} from './ordisDirectorModel.ts';

export function readStoredOrdisChoreographyClips(): OrdisChoreographyClip[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    return parseStoredChoreographyClips(localStorage.getItem(ORDIS_CHOREOGRAPHY_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function writeStoredOrdisChoreographyClips(clips: readonly OrdisChoreographyClip[]): void {
  const serialized = serializeChoreographyPack(clips);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(ORDIS_CHOREOGRAPHY_STORAGE_KEY, serialized);
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent<OrdisChoreographyClip[]>(ORDIS_CHOREOGRAPHY_SYNC_EVENT, {
          detail: [...clips],
        }),
      );
    } catch {
      // Ignore non-browser test environments.
    }
  }
  if (native) {
    void emit(NATIVE_ORDIS_CHOREOGRAPHY_SYNC_EVENT, { clips: [...clips] }).catch(() => {});
  }
}

export function playOrdisChoreographyClip(clip: OrdisChoreographyClip, en = false): void {
  const cue = compileChoreographyClipToCue(clip, Boolean(en));
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(ORDIS_DIRECTOR_EVENT, { detail: cue }));
    } catch {
      // Ignore non-browser test environments.
    }
  }
  if (native) {
    void emit(NATIVE_ORDIS_DIRECTOR_EVENT, cue).catch(() => {});
  }
}

export function useOrdisChoreographyPacks() {
  const [clips, setClips] = useState<OrdisChoreographyClip[]>(readStoredOrdisChoreographyClips);
  const clipsRef = useRef(clips);
  clipsRef.current = clips;

  useEffect(() => {
    const reload = () => setClips(readStoredOrdisChoreographyClips());
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<OrdisChoreographyClip[] | undefined>).detail;
      if (Array.isArray(detail)) {
        setClips(detail);
        return;
      }
      reload();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_CHOREOGRAPHY_STORAGE_KEY || e.key === null) {
        reload();
      }
    };
    window.addEventListener(ORDIS_CHOREOGRAPHY_SYNC_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offNative = native
      ? listen<{ clips?: OrdisChoreographyClip[] }>(NATIVE_ORDIS_CHOREOGRAPHY_SYNC_EVENT, event => {
          if (disposed) return;
          if (event.payload && Array.isArray(event.payload.clips)) {
            setClips(event.payload.clips);
          } else {
            reload();
          }
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_CHOREOGRAPHY_SYNC_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, []);

  const importClips = useCallback((incoming: readonly OrdisChoreographyClip[]) => {
    const next = upsertChoreographyClips(clipsRef.current, incoming);
    clipsRef.current = next;
    setClips(next);
    writeStoredOrdisChoreographyClips(next);
  }, []);

  const removeClip = useCallback((clipId: string) => {
    const next = clipsRef.current.filter(c => c.id !== clipId);
    clipsRef.current = next;
    setClips(next);
    writeStoredOrdisChoreographyClips(next);
  }, []);

  const clearAll = useCallback(() => {
    clipsRef.current = [];
    setClips([]);
    writeStoredOrdisChoreographyClips([]);
  }, []);

  return {
    clips,
    importClips,
    removeClip,
    clearAll,
    playClip: playOrdisChoreographyClip,
  };
}
