import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_ORDIS_APPEARANCE,
  ORDIS_APPEARANCE_EVENT,
  ORDIS_STORAGE_KEY,
  parseOrdisAppearance,
  parseOrdisState,
  serializeOrdisState,
  type OrdisAppearance,
} from './ordisModel';

export function readOrdisAppearance(): OrdisAppearance {
  try {
    return parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY)).appearance;
  } catch {
    return DEFAULT_ORDIS_APPEARANCE;
  }
}

export function writeOrdisAppearance(next: OrdisAppearance): OrdisAppearance {
  const normalized = parseOrdisAppearance(next);
  try {
    const existing = parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY));
    localStorage.setItem(
      ORDIS_STORAGE_KEY,
      serializeOrdisState({
        ...existing,
        appearance: normalized,
      }),
    );
    window.dispatchEvent(
      new CustomEvent<{ appearance: OrdisAppearance }>(ORDIS_APPEARANCE_EVENT, {
        detail: { appearance: normalized },
      }),
    );
  } catch {
    // Ignore storage quota or private-mode errors.
  }
  return normalized;
}

export function useOrdisAppearance(): [OrdisAppearance, (next: OrdisAppearance) => void] {
  const [appearance, setAppearanceState] = useState<OrdisAppearance>(readOrdisAppearance);

  useEffect(() => {
    const reload = () => setAppearanceState(readOrdisAppearance());
    const onAppearanceEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ appearance?: OrdisAppearance }>).detail;
      if (detail?.appearance) {
        setAppearanceState(parseOrdisAppearance(detail.appearance));
      } else {
        reload();
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_STORAGE_KEY || e.key === null) {
        reload();
      }
    };
    window.addEventListener(ORDIS_APPEARANCE_EVENT, onAppearanceEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(ORDIS_APPEARANCE_EVENT, onAppearanceEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setAppearance = useCallback((next: OrdisAppearance) => {
    const persisted = writeOrdisAppearance(next);
    setAppearanceState(persisted);
  }, []);

  return [appearance, setAppearance];
}
