import { useCallback, useEffect, useRef, useState } from 'react';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from './api.ts';
import {
  NATIVE_ORDIS_VOICE_PREFS_EVENT,
  NATIVE_ORDIS_VOICE_SPEAKING_EVENT,
  ORDIS_VOICE_PREFS_EVENT,
  ORDIS_VOICE_PREFS_KEY,
  ORDIS_VOICE_SPEAKING_EVENT,
  defaultOrdisVoicePrefs,
  parseOrdisVoicePrefs,
  serializeOrdisVoicePrefs,
  type OrdisVoicePrefs,
} from './ordisVoiceModel.ts';
import {
  getLocalVoiceTelemetry,
  subscribeLocalVoiceLevel,
  type LocalVoiceTelemetry,
} from './ordisVoiceRuntime.ts';

export function readOrdisVoicePrefs(): OrdisVoicePrefs {
  if (typeof localStorage === 'undefined') return defaultOrdisVoicePrefs();
  try {
    return parseOrdisVoicePrefs(localStorage.getItem(ORDIS_VOICE_PREFS_KEY));
  } catch {
    return defaultOrdisVoicePrefs();
  }
}

export function writeOrdisVoicePrefs(prefs: OrdisVoicePrefs): OrdisVoicePrefs {
  const serialized = serializeOrdisVoicePrefs(prefs);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(ORDIS_VOICE_PREFS_KEY, serialized);
    } catch {
      // Ignore storage quota or private-mode errors.
    }
  }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent<OrdisVoicePrefs>(ORDIS_VOICE_PREFS_EVENT, { detail: prefs }),
      );
    } catch {
      // Ignore non-browser test environments.
    }
  }
  if (native) {
    void emit(NATIVE_ORDIS_VOICE_PREFS_EVENT, prefs).catch(() => {});
  }
  return prefs;
}

export function useOrdisVoicePrefs() {
  const [prefs, setPrefs] = useState<OrdisVoicePrefs>(readOrdisVoicePrefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  useEffect(() => {
    const reload = () => setPrefs(readOrdisVoicePrefs());
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<OrdisVoicePrefs | undefined>).detail;
      if (detail && typeof detail === 'object') {
        setPrefs(detail);
        return;
      }
      reload();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDIS_VOICE_PREFS_KEY || e.key === null) {
        reload();
      }
    };
    window.addEventListener(ORDIS_VOICE_PREFS_EVENT, onCustom);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offNative = native
      ? listen<OrdisVoicePrefs>(NATIVE_ORDIS_VOICE_PREFS_EVENT, event => {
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
      window.removeEventListener(ORDIS_VOICE_PREFS_EVENT, onCustom);
      window.removeEventListener('storage', onStorage);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, []);

  const update = useCallback((patch: Partial<OrdisVoicePrefs>) => {
    const next = { ...prefsRef.current, ...patch };
    prefsRef.current = next;
    setPrefs(next);
    writeOrdisVoicePrefs(next);
  }, []);

  const reset = useCallback(() => {
    const next = defaultOrdisVoicePrefs();
    prefsRef.current = next;
    writeOrdisVoicePrefs(next);
    setPrefs(next);
  }, []);

  return { prefs, update, reset };
}

export function useOrdisVoiceSpeaking(): boolean {
  const [speaking, setSpeaking] = useState(() => getLocalVoiceTelemetry().speaking);

  useEffect(() => {
    const onLocal = (e: Event) => {
      const detail = (e as CustomEvent<{ speaking?: boolean } | undefined>).detail;
      if (detail && typeof detail.speaking === 'boolean') {
        setSpeaking(detail.speaking);
      }
    };
    window.addEventListener(ORDIS_VOICE_SPEAKING_EVENT, onLocal);
    let disposed = false;
    const offNative = native
      ? listen<{ speaking?: boolean }>(NATIVE_ORDIS_VOICE_SPEAKING_EVENT, event => {
          if (disposed) return;
          if (event.payload && typeof event.payload.speaking === 'boolean') {
            setSpeaking(event.payload.speaking);
          }
        })
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ORDIS_VOICE_SPEAKING_EVENT, onLocal);
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, []);

  return speaking;
}

/**
 * React hook for local 60fps audio-reactive voice telemetry (`speaking`, `voiceLevel`, `glitchVoice`)
 * combined with coarse cross-window Tauri transition events (zero 18/s IPC spam).
 */
export function useOrdisVoiceTelemetry(): LocalVoiceTelemetry {
  const [telemetry, setTelemetry] = useState<LocalVoiceTelemetry>(getLocalVoiceTelemetry);

  useEffect(() => {
    const unsubLocal = subscribeLocalVoiceLevel(next => {
      setTelemetry(next);
    });
    let disposed = false;
    const offNative = native
      ? listen<{ speaking?: boolean; voiceLevel?: number; glitchVoice?: boolean }>(
          NATIVE_ORDIS_VOICE_SPEAKING_EVENT,
          event => {
            if (disposed || !event.payload) return;
            const localNow = getLocalVoiceTelemetry();
            // If this window is the local audio host, keep its 60fps RMS level authoritative.
            if (localNow.speaking && event.payload.speaking) return;
            if (typeof event.payload.speaking === 'boolean') {
              const speaking = event.payload.speaking;
              const remoteLevel =
                typeof event.payload.voiceLevel === 'number' && Number.isFinite(event.payload.voiceLevel)
                  ? Math.max(0, Math.min(1, event.payload.voiceLevel))
                  : 0.42;
              setTelemetry({
                speaking,
                voiceLevel: speaking ? remoteLevel : 0,
                glitchVoice: speaking ? Boolean(event.payload.glitchVoice) : false,
              });
            }
          },
        )
      : null;
    return () => {
      disposed = true;
      unsubLocal();
      void offNative?.then(fn => fn()).catch(() => {});
    };
  }, []);

  return telemetry;
}
