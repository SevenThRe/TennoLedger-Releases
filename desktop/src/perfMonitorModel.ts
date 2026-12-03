export type PerfSample = {
  ts: number;
  frameMs: number;
};

export type SlowEventEntry = {
  kind: 'longtask' | 'interaction';
  name: string;
  durationMs: number;
  at: number;
};

export type ReactCommitStat = {
  id: string;
  commits: number;
  maxMs: number;
  totalMs: number;
  lastMs: number;
};

export type ResourceLoadStat = {
  url: string;
  count: number;
  lastMs: number;
  maxMs: number;
};

export type IpcTimingStat = {
  command: string;
  count: number;
  avgMs: number;
  maxMs: number;
  slowCount: number;
};

export type PerfHealthStatus = 'good' | 'warn' | 'jank';

export type FrameMetricsSummary = {
  sampleCount: number;
  fps: number;
  avgFrameMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  over20ms: number;
  over50ms: number;
  stutterRate: number;
};

export type PerfSnapshot = {
  enabled: boolean;
  startedAt: number;
  frames: FrameMetricsSummary;
  longTaskCount: number;
  maxLongTaskMs: number;
  tbtMs: number;
  maxInteractionMs: number;
  domNodes: number;
  jsHeapUsedMb: number | null;
  jsHeapTotalMb: number | null;
  slowEvents: readonly SlowEventEntry[];
  reactCommits: readonly ReactCommitStat[];
  resourceLoads: readonly ResourceLoadStat[];
  ipcStats: readonly IpcTimingStat[];
  health: PerfHealthStatus;
};

export function appendRingBuffer<T>(list: readonly T[], item: T, maxItems: number): T[] {
  if (maxItems <= 0) return [];
  if (list.length < maxItems) return [...list, item];
  return [...list.slice(list.length - maxItems + 1), item];
}

export function computePercentile(values: readonly number[], percentile: number): number {
  if (!values.length) return 0;
  const clamped = Math.max(0, Math.min(1, percentile));
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * clamped));
  return Math.round(sorted[idx] * 100) / 100;
}

export function computeFrameStats(samples: readonly PerfSample[]): FrameMetricsSummary {
  if (!samples.length) {
    return {
      sampleCount: 0,
      fps: 0,
      avgFrameMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      over20ms: 0,
      over50ms: 0,
      stutterRate: 0,
    };
  }
  const durations = samples.map(s => s.frameMs).filter(v => Number.isFinite(v) && v > 0);
  if (!durations.length) {
    return {
      sampleCount: 0,
      fps: 0,
      avgFrameMs: 0,
      p50Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
      over20ms: 0,
      over50ms: 0,
      stutterRate: 0,
    };
  }
  const total = durations.reduce((sum, v) => sum + v, 0);
  const avg = total / durations.length;
  const over20ms = durations.filter(v => v > 20).length;
  const over50ms = durations.filter(v => v > 50).length;
  return {
    sampleCount: durations.length,
    fps: avg > 0 ? Math.round((1000 / avg) * 10) / 10 : 0,
    avgFrameMs: Math.round(avg * 100) / 100,
    p50Ms: computePercentile(durations, 0.5),
    p95Ms: computePercentile(durations, 0.95),
    p99Ms: computePercentile(durations, 0.99),
    over20ms,
    over50ms,
    stutterRate: Math.round((over20ms / durations.length) * 1000) / 1000,
  };
}

export function classifyPerfHealth(snapshot: Pick<PerfSnapshot, 'frames' | 'maxLongTaskMs' | 'maxInteractionMs'>): PerfHealthStatus {
  if (snapshot.frames.p95Ms > 34 || snapshot.maxLongTaskMs >= 150 || snapshot.maxInteractionMs >= 150) {
    return 'jank';
  }
  if (snapshot.frames.p95Ms > 20 || snapshot.maxLongTaskMs >= 70 || snapshot.maxInteractionMs >= 70) {
    return 'warn';
  }
  return 'good';
}

export function upsertCommitStat(
  stats: readonly ReactCommitStat[],
  id: string,
  durationMs: number,
  maxEntries = 16,
): ReactCommitStat[] {
  const rounded = Math.round(durationMs * 100) / 100;
  const existing = stats.find(item => item.id === id);
  const next = existing
    ? stats.map(item =>
        item.id === id
          ? {
              id,
              commits: item.commits + 1,
              maxMs: Math.max(item.maxMs, rounded),
              totalMs: Math.round((item.totalMs + rounded) * 100) / 100,
              lastMs: rounded,
            }
          : item,
      )
    : [
        ...stats,
        {
          id,
          commits: 1,
          maxMs: rounded,
          totalMs: rounded,
          lastMs: rounded,
        },
      ];
  return next.sort((a, b) => b.totalMs - a.totalMs).slice(0, maxEntries);
}

export function upsertResourceStat(
  stats: readonly ResourceLoadStat[],
  url: string,
  durationMs: number,
  maxEntries = 20,
): ResourceLoadStat[] {
  const rounded = Math.round(durationMs * 100) / 100;
  const existing = stats.find(item => item.url === url);
  const next = existing
    ? stats.map(item =>
        item.url === url
          ? {
              url,
              count: item.count + 1,
              lastMs: rounded,
              maxMs: Math.max(item.maxMs, rounded),
            }
          : item,
      )
    : [...stats, { url, count: 1, lastMs: rounded, maxMs: rounded }];
  return next.sort((a, b) => b.maxMs - a.maxMs).slice(0, maxEntries);
}

export function emptyPerfSnapshot(enabled = false, now = 0): PerfSnapshot {
  return {
    enabled,
    startedAt: now,
    frames: computeFrameStats([]),
    longTaskCount: 0,
    maxLongTaskMs: 0,
    tbtMs: 0,
    maxInteractionMs: 0,
    domNodes: 0,
    jsHeapUsedMb: null,
    jsHeapTotalMb: null,
    slowEvents: [],
    reactCommits: [],
    resourceLoads: [],
    ipcStats: [],
    health: 'good',
  };
}

export function formatPerfReportJson(snapshot: PerfSnapshot): string {
  return JSON.stringify(snapshot, null, 2);
}
