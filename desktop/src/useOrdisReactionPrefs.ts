import { useCallback, useEffect, useState } from 'react';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from './api';
import {
  ORDIS_LIVE_REACTION_EVENT,
  ORDIS_QUIP_PACK_EVENT,
  ORDIS_QUIP_PACK_KEY,
  ORDIS_REACTION_PREFS_EVENT,
  ORDIS_REACTION_PREFS_KEY,
  defaultOrdisReactionPreferences,
  normalizeOrdisReactionPreferences,
  parseOrdisQuipPack,
  parseOrdisReactionPreferences,
  serializeOrdisQuipPack,
  serializeOrdisReactionPreferences,
  type OrdisQuipPack,
  type OrdisReactionEvent,
  type OrdisReactionPreferences,
} from './ordisReactionModel';

export function readOrdisReactionPrefs(): OrdisReactionPreferences {
  try {
    return parseOrdisReactionPreferences(localStorage.getItem(ORDIS_REACTION_PREFS_KEY));
  } catch {
    return defaultOrdisReactionPreferences();
  }
}

export function writeOrdisReactionPrefs(prefs: OrdisReactionPreferences): OrdisReactionPreferences {
  const normalized = normalizeOrdisReactionPreferences(prefs);
  try {
    localStorage.setItem(ORDIS_REACTION_PREFS_KEY, serializeOrdisReactionPreferences(normalized));
    window.dispatchEvent(new Event(ORDIS_REACTION_PREFS_EVENT));
    if (native) {
      void emit('ordis-reaction-prefs-updated', { prefs: normalized }).catch(() => {});
    }
  } catch {
    // Ignore storage quota or private-mode errors.
  }
  return normalized;
}

export function useOrdisReactionPrefs() {
  const [prefs, setPrefs] = useState<OrdisReactionPreferences>(readOrdisReactionPrefs);

  useEffect(() => {
    const reload = () => setPrefs(readOrdisReactionPrefs());
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_REACTION_PREFS_KEY || e.key === null) reload();
    };
    window.addEventListener(ORDIS_REACTION_PREFS_EVENT, reload);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offNative = native
      ? listen<{ prefs?: Partial<OrdisReactionPreferences> }>('ordis-reaction-prefs-updated', event => {
          if (disposed) return;
          if (event.payload?.prefs) {
            setPrefs(normalizeOrdisReactionPreferences(event.payload.prefs));
          } else {
            reload();
          }
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_REACTION_PREFS_EVENT, reload);
      window.removeEventListener('storage', onStorage);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, []);

  const update = useCallback((patch: Partial<OrdisReactionPreferences>) => {
    const next = writeOrdisReactionPrefs({ ...readOrdisReactionPrefs(), ...patch });
    setPrefs(next);
  }, []);

  const reset = useCallback(() => {
    const next = writeOrdisReactionPrefs(defaultOrdisReactionPreferences());
    setPrefs(next);
  }, []);

  return { prefs, update, reset };
}

export function readOrdisQuipPack(): OrdisQuipPack | null {
  try {
    return parseOrdisQuipPack(localStorage.getItem(ORDIS_QUIP_PACK_KEY));
  } catch {
    return null;
  }
}

export function writeOrdisQuipPack(pack: OrdisQuipPack | null): OrdisQuipPack | null {
  try {
    if (!pack) {
      localStorage.removeItem(ORDIS_QUIP_PACK_KEY);
      window.dispatchEvent(new Event(ORDIS_QUIP_PACK_EVENT));
      if (native) {
        void emit('ordis-quip-pack-updated', { cleared: true }).catch(() => {});
      }
      return null;
    }
    const serialized = serializeOrdisQuipPack(pack);
    const parsed = parseOrdisQuipPack(serialized);
    if (!parsed) {
      localStorage.removeItem(ORDIS_QUIP_PACK_KEY);
      window.dispatchEvent(new Event(ORDIS_QUIP_PACK_EVENT));
      if (native) {
        void emit('ordis-quip-pack-updated', { cleared: true }).catch(() => {});
      }
      return null;
    }
    localStorage.setItem(ORDIS_QUIP_PACK_KEY, serialized);
    window.dispatchEvent(new Event(ORDIS_QUIP_PACK_EVENT));
    if (native) {
      void emit('ordis-quip-pack-updated', { pack: parsed }).catch(() => {});
    }
    return parsed;
  } catch {
    return pack;
  }
}

export function useOrdisQuipPack() {
  const [pack, setPack] = useState<OrdisQuipPack | null>(readOrdisQuipPack);

  useEffect(() => {
    const reload = () => setPack(readOrdisQuipPack());
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_QUIP_PACK_KEY || e.key === null) reload();
    };
    window.addEventListener(ORDIS_QUIP_PACK_EVENT, reload);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offNative = native
      ? listen<{ pack?: OrdisQuipPack | null; cleared?: boolean }>('ordis-quip-pack-updated', event => {
          if (disposed) return;
          if (event.payload?.cleared) {
            setPack(null);
          } else if (event.payload?.pack) {
            const normalized = parseOrdisQuipPack(serializeOrdisQuipPack(event.payload.pack));
            setPack(normalized);
          } else {
            reload();
          }
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_QUIP_PACK_EVENT, reload);
      window.removeEventListener('storage', onStorage);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, []);

  const savePack = useCallback((next: OrdisQuipPack) => {
    const persisted = writeOrdisQuipPack(next);
    setPack(persisted);
    return persisted;
  }, []);

  const clearPack = useCallback(() => {
    writeOrdisQuipPack(null);
    setPack(null);
  }, []);

  return { pack, savePack, clearPack };
}

let currentLiveReaction: OrdisReactionEvent | null = null;

export function broadcastOrdisLiveReaction(reaction: OrdisReactionEvent | null): void {
  currentLiveReaction = reaction;
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<{ reaction: OrdisReactionEvent | null }>(ORDIS_LIVE_REACTION_EVENT, {
      detail: { reaction },
    }),
  );
  if (native) {
    void emit('ordis-live-reaction', { reaction }).catch(() => {});
  }
}

export function useOrdisLiveReaction(): OrdisReactionEvent | null {
  const [reaction, setReaction] = useState<OrdisReactionEvent | null>(() => currentLiveReaction);

  useEffect(() => {
    const onLive = (e: Event) => {
      const detail = (e as CustomEvent<{ reaction: OrdisReactionEvent | null }>).detail;
      setReaction(detail?.reaction ?? null);
    };
    window.addEventListener(ORDIS_LIVE_REACTION_EVENT, onLive);
    let disposed = false;
    const offNative = native
      ? listen<{ reaction?: OrdisReactionEvent | null }>('ordis-live-reaction', event => {
          if (disposed) return;
          const next = event.payload?.reaction ?? null;
          currentLiveReaction = next;
          setReaction(next);
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_LIVE_REACTION_EVENT, onLive);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, []);

  return reaction;
}
