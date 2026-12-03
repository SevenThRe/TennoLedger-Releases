import { invoke } from '@tauri-apps/api/core';
import { native } from './api';
import { setStaticDataLoadObserver } from './staticDataCache';
import {
  appendRingBuffer,
  classifyPerfHealth,
  computeFrameStats,
  emptyPerfSnapshot,
  upsertCommitStat,
  upsertResourceStat,
  type IpcTimingStat,
  type PerfSample,
  type PerfSnapshot,
  type ReactCommitStat,
  type ResourceLoadStat,
  type SlowEventEntry,
} from './perfMonitorModel';

export const PERF_MONITOR_STORAGE_KEY = 'tennoledger.perfMonitor.enabled';
const MAX_FRAME_SAMPLES = 240;
const MAX_SLOW_EVENTS = 25;
const PUBLISH_INTERVAL_MS = 500;
const IPC_POLL_INTERVAL_MS = 2000;

type Listener = () => void;

const listeners = new Set<Listener>();
let enabled = false;
let startedAt = 0;
let frameSamples: PerfSample[] = [];
let slowEvents: SlowEventEntry[] = [];
let reactCommits: ReactCommitStat[] = [];
let resourceLoads: ResourceLoadStat[] = [];
let ipcStats: IpcTimingStat[] = [];
let longTaskCount = 0;
let maxLongTaskMs = 0;
let tbtMs = 0;
let maxInteractionMs = 0;
let domNodes = 0;
let jsHeapUsedMb: number | null = null;
let jsHeapTotalMb: number | null = null;

let rafId = 0;
let lastFrameTs = 0;
let publishTimer: number | null = null;
let ipcTimer: number | null = null;
let longTaskObserver: PerformanceObserver | null = null;
let eventObserver: PerformanceObserver | null = null;
let cachedSnapshot: PerfSnapshot = emptyPerfSnapshot(false, 0);

function readInitialEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const query = new URLSearchParams(window.location.search).get('perf');
    if (query === '1' || query === 'true') return true;
    const stored = window.localStorage.getItem(PERF_MONITOR_STORAGE_KEY);
    return stored === '1' || stored === 'true';
  } catch {
    return false;
  }
}

function readMemoryStats(): { usedMb: number | null; totalMb: number | null } {
  if (typeof performance === 'undefined') return { usedMb: null, totalMb: null };
  const perfWithMemory = performance as Performance & {
    memory?: { usedJSHeapSize?: number; totalJSHeapSize?: number };
  };
  const mem = perfWithMemory.memory;
  if (!mem || typeof mem.usedJSHeapSize !== 'number') {
    return { usedMb: null, totalMb: null };
  }
  const toMb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;
  return {
    usedMb: toMb(mem.usedJSHeapSize),
    totalMb: typeof mem.totalJSHeapSize === 'number' ? toMb(mem.totalJSHeapSize) : null,
  };
}

function rebuildSnapshot(): void {
  const frames = computeFrameStats(frameSamples);
  const next: PerfSnapshot = {
    enabled,
    startedAt,
    frames,
    longTaskCount,
    maxLongTaskMs: Math.round(maxLongTaskMs * 100) / 100,
    tbtMs: Math.round(tbtMs * 100) / 100,
    maxInteractionMs: Math.round(maxInteractionMs * 100) / 100,
    domNodes,
    jsHeapUsedMb,
    jsHeapTotalMb,
    slowEvents,
    reactCommits,
    resourceLoads,
    ipcStats,
    health: classifyPerfHealth({
      frames,
      maxLongTaskMs,
      maxInteractionMs,
    }),
  };
  cachedSnapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

function sampleRuntimeVitals(): void {
  if (typeof document !== 'undefined') {
    domNodes = document.getElementsByTagName('*').length;
  }
  const mem = readMemoryStats();
  jsHeapUsedMb = mem.usedMb;
  jsHeapTotalMb = mem.totalMb;
}

async function pollNativeIpcStats(): Promise<void> {
  if (!enabled || !native) return;
  try {
    const raw = await invoke<{
      commands?: Array<{
        command?: string;
        count?: number;
        avgMs?: number;
        maxMs?: number;
        slowCount?: number;
      }>;
    }>('diagnostics_perf_snapshot');
    if (!enabled || !raw || !Array.isArray(raw.commands)) return;
    ipcStats = raw.commands
      .filter((entry): entry is Required<NonNullable<typeof raw.commands>[number]> => typeof entry.command === 'string')
      .map(entry => ({
        command: entry.command,
        count: Number(entry.count ?? 0),
        avgMs: Number(entry.avgMs ?? 0),
        maxMs: Number(entry.maxMs ?? 0),
        slowCount: Number(entry.slowCount ?? 0),
      }))
      .slice(0, 12);
    rebuildSnapshot();
  } catch {
    // Ignore native IPC polling errors if backend command is unavailable
  }
}

function startCollectors(): void {
  if (typeof window === 'undefined') return;
  startedAt = Date.now();
  setStaticDataLoadObserver(recordResourceLoadTiming);
  sampleRuntimeVitals();

  if (typeof PerformanceObserver !== 'undefined') {
    try {
      longTaskObserver = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          const duration = entry.duration;
          longTaskCount += 1;
          if (duration > maxLongTaskMs) maxLongTaskMs = duration;
          tbtMs += Math.max(0, duration - 50);
          slowEvents = appendRingBuffer(
            slowEvents,
            {
              kind: 'longtask',
              name: entry.name || 'longtask',
              durationMs: Math.round(duration * 100) / 100,
              at: Date.now(),
            },
            MAX_SLOW_EVENTS,
          );
        }
      });
      longTaskObserver.observe({ type: 'longtask', buffered: false });
    } catch {
      longTaskObserver = null;
    }

    try {
      eventObserver = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          const duration = entry.duration;
          if (duration > maxInteractionMs) maxInteractionMs = duration;
          if (duration >= 32) {
            slowEvents = appendRingBuffer(
              slowEvents,
              {
                kind: 'interaction',
                name: entry.name,
                durationMs: Math.round(duration * 100) / 100,
                at: Date.now(),
              },
              MAX_SLOW_EVENTS,
            );
          }
        }
      });
      eventObserver.observe({ type: 'event', durationThreshold: 16, buffered: false } as PerformanceObserverInit);
    } catch {
      eventObserver = null;
    }
  }

  lastFrameTs = performance.now();
  const tick = (ts: number) => {
    if (!enabled) return;
    if (typeof document === 'undefined' || !document.hidden) {
      const dt = ts - lastFrameTs;
      if (dt > 0 && dt < 2000) {
        frameSamples = appendRingBuffer(frameSamples, { ts: Date.now(), frameMs: dt }, MAX_FRAME_SAMPLES);
      }
    }
    lastFrameTs = ts;
    rafId = window.requestAnimationFrame(tick);
  };
  rafId = window.requestAnimationFrame(tick);

  publishTimer = window.setInterval(() => {
    if (!enabled) return;
    sampleRuntimeVitals();
    rebuildSnapshot();
  }, PUBLISH_INTERVAL_MS);

  if (native) {
    void pollNativeIpcStats();
    ipcTimer = window.setInterval(() => {
      void pollNativeIpcStats();
    }, IPC_POLL_INTERVAL_MS);
  }

  rebuildSnapshot();
}

function stopCollectors(): void {
  setStaticDataLoadObserver(null);
  if (typeof window !== 'undefined' && rafId) {
    window.cancelAnimationFrame(rafId);
  }
  rafId = 0;
  if (publishTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(publishTimer);
  }
  publishTimer = null;
  if (ipcTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(ipcTimer);
  }
  ipcTimer = null;
  if (longTaskObserver) {
    longTaskObserver.disconnect();
    longTaskObserver = null;
  }
  if (eventObserver) {
    eventObserver.disconnect();
    eventObserver = null;
  }
  rebuildSnapshot();
}

export function isPerfMonitorEnabled(): boolean {
  return enabled;
}

export function setPerfMonitorEnabled(next: boolean): void {
  if (next === enabled) return;
  enabled = next;
  if (typeof window !== 'undefined') {
    try {
      if (next) window.localStorage.setItem(PERF_MONITOR_STORAGE_KEY, '1');
      else window.localStorage.removeItem(PERF_MONITOR_STORAGE_KEY);
    } catch {
      // Ignore storage failures
    }
  }
  if (next) startCollectors();
  else stopCollectors();
}

export function resetPerfMonitor(): void {
  startedAt = Date.now();
  frameSamples = [];
  slowEvents = [];
  reactCommits = [];
  resourceLoads = [];
  longTaskCount = 0;
  maxLongTaskMs = 0;
  tbtMs = 0;
  maxInteractionMs = 0;
  sampleRuntimeVitals();
  rebuildSnapshot();
}

export function onPerfProfilerRender(
  id: string,
  _phase: 'mount' | 'update' | 'nested-update',
  actualDuration: number,
): void {
  if (!enabled) return;
  if (!Number.isFinite(actualDuration) || actualDuration < 0.5) return;
  reactCommits = upsertCommitStat(reactCommits, id, actualDuration);
}

export function recordResourceLoadTiming(url: string, durationMs: number): void {
  if (!enabled) return;
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  resourceLoads = upsertResourceStat(resourceLoads, url, durationMs);
}

export function subscribePerfMonitor(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPerfSnapshot(): PerfSnapshot {
  return cachedSnapshot;
}

if (readInitialEnabled()) {
  enabled = true;
  startCollectors();
}
