import { useCallback, useEffect, useRef, useState } from 'react';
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

export function sameOrdisReactionPrefs(
  a: OrdisReactionPreferences,
  b: OrdisReactionPreferences,
): boolean {
  return serializeOrdisReactionPreferences(a) === serializeOrdisReactionPreferences(b);
}

export function sameOrdisQuipPack(a: OrdisQuipPack | null, b: OrdisQuipPack | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return serializeOrdisQuipPack(a) === serializeOrdisQuipPack(b);
}

export function sameOrdisLiveReaction(
  a: OrdisReactionEvent | null,
  b: OrdisReactionEvent | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export function useOrdisReactionPrefs() {
  const [prefs, setPrefs] = useState<OrdisReactionPreferences>(readOrdisReactionPrefs);
  const serializedRef = useRef<string>(serializeOrdisReactionPreferences(prefs));

  const applyPrefs = useCallback((next: OrdisReactionPreferences) => {
    const normalized = normalizeOrdisReactionPreferences(next);
    const nextSerialized = serializeOrdisReactionPreferences(normalized);
    if (nextSerialized === serializedRef.current) return;
    serializedRef.current = nextSerialized;
    setPrefs(prev =>
      serializeOrdisReactionPreferences(prev) === nextSerialized ? prev : normalized,
    );
  }, []);

  useEffect(() => {
    const reload = () => applyPrefs(readOrdisReactionPrefs());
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
            applyPrefs(normalizeOrdisReactionPreferences(event.payload.prefs));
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
  }, [applyPrefs]);

  const update = useCallback(
    (patch: Partial<OrdisReactionPreferences>) => {
      const next = writeOrdisReactionPrefs({ ...readOrdisReactionPrefs(), ...patch });
      applyPrefs(next);
    },
    [applyPrefs],
  );

  const reset = useCallback(() => {
    const next = writeOrdisReactionPrefs(defaultOrdisReactionPreferences());
    applyPrefs(next);
  }, [applyPrefs]);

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
  const serializedRef = useRef<string>(pack ? serializeOrdisQuipPack(pack) : '');

  const applyPack = useCallback((next: OrdisQuipPack | null) => {
    const nextSerialized = next ? serializeOrdisQuipPack(next) : '';
    if (nextSerialized === serializedRef.current) return;
    serializedRef.current = nextSerialized;
    setPack(prev => ((prev ? serializeOrdisQuipPack(prev) : '') === nextSerialized ? prev : next));
  }, []);

  useEffect(() => {
    const reload = () => applyPack(readOrdisQuipPack());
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
            applyPack(null);
          } else if (event.payload?.pack) {
            const normalized = parseOrdisQuipPack(serializeOrdisQuipPack(event.payload.pack));
            applyPack(normalized);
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
  }, [applyPack]);

  const savePack = useCallback(
    (next: OrdisQuipPack) => {
      const persisted = writeOrdisQuipPack(next);
      applyPack(persisted);
      return persisted;
    },
    [applyPack],
  );

  const clearPack = useCallback(() => {
    writeOrdisQuipPack(null);
    applyPack(null);
  }, [applyPack]);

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
  const serializedRef = useRef<string>(reaction ? JSON.stringify(reaction) : '');

  const applyReaction = useCallback((next: OrdisReactionEvent | null) => {
    const nextSerialized = next ? JSON.stringify(next) : '';
    if (nextSerialized === serializedRef.current) return;
    serializedRef.current = nextSerialized;
    setReaction(prev => (sameOrdisLiveReaction(prev, next) ? prev : next));
  }, []);

  useEffect(() => {
    const onLive = (e: Event) => {
      const detail = (e as CustomEvent<{ reaction: OrdisReactionEvent | null }>).detail;
      applyReaction(detail?.reaction ?? null);
    };
    window.addEventListener(ORDIS_LIVE_REACTION_EVENT, onLive);
    let disposed = false;
    const offNative = native
      ? listen<{ reaction?: OrdisReactionEvent | null }>('ordis-live-reaction', event => {
          if (disposed) return;
          const next = event.payload?.reaction ?? null;
          currentLiveReaction = next;
          applyReaction(next);
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_LIVE_REACTION_EVENT, onLive);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, [applyReaction]);

  return reaction;
}
