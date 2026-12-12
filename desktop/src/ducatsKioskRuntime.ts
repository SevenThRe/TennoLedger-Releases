import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from './api';
import type { DucatsKioskSession } from './ducatsCalculatorModel';

export const DUCATS_KIOSK_STORAGE_KEY = 'tennoledger.ducats-kiosk.v1';
const LOCAL_SYNC_EVENT = 'tennoledger:ducats-kiosk-local-sync';
const LOCAL_OPEN_EVENT = 'tennoledger:ducats-kiosk-open-state';

let inlineOpenState = false;

export function loadDucatsKioskSession(): DucatsKioskSession | null {
  try {
    const raw = localStorage.getItem(DUCATS_KIOSK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DucatsKioskSession | null;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveDucatsKioskSession(session: DucatsKioskSession | null): void {
  try {
    if (session) {
      localStorage.setItem(DUCATS_KIOSK_STORAGE_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(DUCATS_KIOSK_STORAGE_KEY);
    }
  } catch {}
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCAL_SYNC_EVENT, { detail: session }));
  }
  if (native) {
    void emit('ducats-kiosk-sync', { session }).catch(() => {});
  }
}

export function subscribeDucatsKioskSession(
  listener: (session: DucatsKioskSession | null) => void,
): () => void {
  const onLocal = (e: Event) => {
    const detail = (e as CustomEvent<DucatsKioskSession | null>).detail;
    listener(detail ?? loadDucatsKioskSession());
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === DUCATS_KIOSK_STORAGE_KEY) {
      listener(loadDucatsKioskSession());
    }
  };
  window.addEventListener(LOCAL_SYNC_EVENT, onLocal);
  window.addEventListener('storage', onStorage);
  let unlistenTauri: (() => void) | null = null;
  if (native) {
    void listen<{ session?: DucatsKioskSession | null }>('ducats-kiosk-sync', (event) => {
      listener(event.payload?.session ?? loadDucatsKioskSession());
    })
      .then((fn) => {
        unlistenTauri = fn;
      })
      .catch(() => {});
  }
  return () => {
    window.removeEventListener(LOCAL_SYNC_EVENT, onLocal);
    window.removeEventListener('storage', onStorage);
    unlistenTauri?.();
  };
}

export async function openDucatsKioskHud(): Promise<boolean> {
  if (native) {
    return invoke<boolean>('ducats_hud_open', { focus: true });
  }
  inlineOpenState = true;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCAL_OPEN_EVENT, { detail: { open: true } }));
  }
  return true;
}

export async function hideDucatsKioskHud(): Promise<boolean> {
  if (native) {
    return invoke<boolean>('ducats_hud_hide');
  }
  inlineOpenState = false;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCAL_OPEN_EVENT, { detail: { open: false } }));
  }
  return false;
}

export function subscribeDucatsKioskOpenState(
  listener: (open: boolean) => void,
): () => void {
  if (native) {
    void invoke<boolean>('ducats_hud_is_open')
      .then((open) => listener(Boolean(open)))
      .catch(() => {});
    let unlisten: (() => void) | null = null;
    void listen<{ open?: boolean }>('ducats-hud-state', (e) => {
      listener(Boolean(e.payload?.open));
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }
  listener(inlineOpenState);
  const onLocal = (e: Event) => {
    const detail = (e as CustomEvent<{ open?: boolean }>).detail;
    listener(Boolean(detail?.open));
  };
  window.addEventListener(LOCAL_OPEN_EVENT, onLocal);
  return () => {
    window.removeEventListener(LOCAL_OPEN_EVENT, onLocal);
  };
}
