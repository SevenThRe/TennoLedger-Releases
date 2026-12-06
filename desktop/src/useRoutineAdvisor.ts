import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { emit, listen } from '@tauri-apps/api/event';
import { native } from './api';
import { useAccounts } from './AccountProvider';
import { useWorldNodes } from './useArbitrations';
import { useCollectionSnapshot } from './useCollectionSnapshot';
import { useWorld } from './WorldProvider';
import { fetchJsonCached } from './staticDataCache';
import { worldResetTimes } from './worldRailModel';
import type { SyndicateMeta } from './standingModel';
import {
  ROUTINE_MANUAL_CHECKS_KEY,
  ROUTINE_PREFS_STORAGE_KEY,
  buildTodayRecommendation,
  defaultRoutineAdvisorPreferences,
  evaluateRoutineUnlocks,
  importPreferencesFromSubscriptions,
  parseRoutineAdvisorPreferences,
  utcDayKey,
  utcWeekKey,
  type ManualRoutineChecks,
  type RoutineAdvisorPreferences,
  type RoutineCatalogItem,
  type SessionActivityCompletions,
  type TodayRecommendation,
} from './routineModel';

const ROUTINE_PREFS_SYNC_EVENT = 'tennoledger-routine-prefs-sync';
const ROUTINE_MANUAL_SYNC_EVENT = 'tennoledger-routine-manual-sync';
const ROUTINE_SESSION_SYNC_EVENT = 'tennoledger-routine-session-sync';
const ROUTINE_SESSION_NATIVE_EVENT = 'routine-session-activity-updated';
const ROUTINE_SESSION_STORAGE_KEY = 'tennoledger.routineSessionActivity.v1';

const EMPTY_RECOMMENDATION: TodayRecommendation = {
  headlineZh: '',
  headlineEn: '',
  unlocks: evaluateRoutineUnlocks(null),
  cryotic: {
    known: false,
    owned: 0,
    totalNeeded: 0,
    deficit: 0,
    insufficient: false,
    remainingGearCount: 0,
    topItems: [],
  },
  fissures: {
    strategy: 'preferred_modes',
    cryoticExcavationActive: false,
    noExcavationAvailable: false,
    items: [],
  },
  tasks: [],
  unfinishedDailyCount: 0,
  unfinishedWeeklyCount: 0,
  quickActions: [],
};

let cachedCatalog: RoutineCatalogItem[] | null = null;
let cachedSyndicates: SyndicateMeta[] | null = null;
let pendingStaticLoad: Promise<{ catalog: RoutineCatalogItem[]; syndicates: SyndicateMeta[] }> | null = null;

export function loadRoutineStaticData(): Promise<{ catalog: RoutineCatalogItem[]; syndicates: SyndicateMeta[] }> {
  if (cachedCatalog && cachedSyndicates) {
    return Promise.resolve({ catalog: cachedCatalog, syndicates: cachedSyndicates });
  }
  if (!pendingStaticLoad) {
    const req = Promise.all([
      cachedCatalog
        ? Promise.resolve<RoutineCatalogItem[] | null>(cachedCatalog)
        : fetchJsonCached<{ items?: RoutineCatalogItem[] } | RoutineCatalogItem[]>('/catalog.json')
            .then(obj => (Array.isArray(obj) ? obj : Array.isArray(obj?.items) ? obj.items : []))
            .catch(() => null),
      cachedSyndicates
        ? Promise.resolve<SyndicateMeta[] | null>(cachedSyndicates)
        : fetchJsonCached<{ items?: SyndicateMeta[] } | SyndicateMeta[]>('/syndicate-catalog.json')
            .then(obj => (Array.isArray(obj) ? obj : Array.isArray(obj?.items) ? obj.items : []))
            .catch(() => null),
    ]).then(([catalog, syndicates]) => {
      if (catalog !== null) cachedCatalog = catalog;
      if (syndicates !== null) cachedSyndicates = syndicates;
      if (pendingStaticLoad === req) pendingStaticLoad = null;
      return {
        catalog: catalog ?? cachedCatalog ?? [],
        syndicates: syndicates ?? cachedSyndicates ?? [],
      };
    });
    pendingStaticLoad = req;
  }
  return pendingStaticLoad;
}

export function resetRoutineStaticCache(): void {
  cachedCatalog = null;
  cachedSyndicates = null;
  pendingStaticLoad = null;
}

function readStoredPrefs(): RoutineAdvisorPreferences {
  try {
    const raw = localStorage.getItem(ROUTINE_PREFS_STORAGE_KEY);
    if (!raw) return defaultRoutineAdvisorPreferences();
    return parseRoutineAdvisorPreferences(JSON.parse(raw));
  } catch {
    return defaultRoutineAdvisorPreferences();
  }
}

function manualChecksKey(scope: string): string {
  return `${ROUTINE_MANUAL_CHECKS_KEY}:${scope || 'default'}`;
}

export function sessionActivityKey(scope: string): string {
  return `${ROUTINE_SESSION_STORAGE_KEY}:${scope || 'default'}`;
}

function readManualChecks(scope: string): ManualRoutineChecks {
  try {
    const raw = localStorage.getItem(manualChecksKey(scope));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length <= 64) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function currentSortieKey(sortie: { id?: string; expiry?: string } | null | undefined, now: number): string {
  if (sortie?.id) return sortie.id;
  const resetIso = sortie?.expiry ?? new Date(worldResetTimes(now).sortie).toISOString();
  return `sortie-${resetIso.slice(0, 10)}`;
}

function currentArchonKey(archon: { id?: string } | null | undefined, now: number): string {
  if (archon?.id) return archon.id;
  return `archon-${utcWeekKey(now)}`;
}

export function normalizeSessionActivity(
  parsed: Partial<SessionActivityCompletions> | null | undefined,
  now: number,
  activeSortieKey: string,
  activeArchonKey: string,
): SessionActivityCompletions {
  const dayKey = utcDayKey(now);
  const weekKey = utcWeekKey(now);
  if (!parsed || typeof parsed !== 'object') {
    return {
      dayKey,
      weekKey,
      sortieKey: activeSortieKey,
      sortieStages: [],
      archonKey: activeArchonKey,
      archonStages: [],
      hardDailyTags: [],
      updatedAt: null,
    };
  }
  const keepSortie = parsed.sortieKey
    ? parsed.sortieKey === activeSortieKey
    : parsed.dayKey === dayKey;
  const keepArchon = parsed.archonKey
    ? parsed.archonKey === activeArchonKey
    : parsed.weekKey
      ? parsed.weekKey === weekKey
      : parsed.dayKey === dayKey;
  const keepHardDaily = parsed.dayKey === dayKey;
  return {
    dayKey,
    weekKey,
    sortieKey: activeSortieKey,
    sortieStages:
      keepSortie && Array.isArray(parsed.sortieStages)
        ? [...new Set(parsed.sortieStages.filter((n): n is number => typeof n === 'number' && n >= 1 && n <= 3))]
        : [],
    archonKey: activeArchonKey,
    archonStages:
      keepArchon && Array.isArray(parsed.archonStages)
        ? [...new Set(parsed.archonStages.filter((n): n is number => typeof n === 'number' && n >= 1 && n <= 3))]
        : [],
    hardDailyTags:
      keepHardDaily && Array.isArray(parsed.hardDailyTags)
        ? [...new Set(parsed.hardDailyTags.filter((s): s is string => typeof s === 'string'))]
        : [],
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
  };
}

export function sameSessionActivity(
  a: SessionActivityCompletions,
  b: SessionActivityCompletions,
): boolean {
  const aArchon = a.archonStages ?? [];
  const bArchon = b.archonStages ?? [];
  return (
    a.dayKey === b.dayKey &&
    a.weekKey === b.weekKey &&
    a.sortieKey === b.sortieKey &&
    a.archonKey === b.archonKey &&
    a.updatedAt === b.updatedAt &&
    a.sortieStages.length === b.sortieStages.length &&
    a.sortieStages.every((v, i) => v === b.sortieStages[i]) &&
    aArchon.length === bArchon.length &&
    aArchon.every((v, i) => v === bArchon[i]) &&
    a.hardDailyTags.length === b.hardDailyTags.length &&
    a.hardDailyTags.every((v, i) => v === b.hardDailyTags[i])
  );
}

export function applySessionActivityEvent(
  base: SessionActivityCompletions,
  payload: { capturedAt?: string; kind?: string; stage?: number; tag?: string },
  nowMs: number,
  activeSortieKey: string,
  activeArchonKey: string,
): SessionActivityCompletions {
  const normalized = normalizeSessionActivity(base, nowMs, activeSortieKey, activeArchonKey);
  const sortieStages = [...normalized.sortieStages];
  const archonStages = [...(normalized.archonStages ?? [])];
  const hardDailyTags = [...normalized.hardDailyTags];
  let changed =
    normalized.dayKey !== base.dayKey ||
    normalized.weekKey !== base.weekKey ||
    normalized.sortieKey !== base.sortieKey ||
    normalized.archonKey !== base.archonKey;

  if (
    payload.kind === 'sortie' &&
    typeof payload.stage === 'number' &&
    payload.stage >= 1 &&
    payload.stage <= 3 &&
    !sortieStages.includes(payload.stage)
  ) {
    sortieStages.push(payload.stage);
    changed = true;
  }
  if (
    payload.kind === 'archon' &&
    typeof payload.stage === 'number' &&
    payload.stage >= 1 &&
    payload.stage <= 3 &&
    !archonStages.includes(payload.stage)
  ) {
    archonStages.push(payload.stage);
    changed = true;
  }
  if (
    payload.kind === 'hardDaily' &&
    typeof payload.tag === 'string' &&
    !hardDailyTags.includes(payload.tag)
  ) {
    hardDailyTags.push(payload.tag);
    changed = true;
  }
  if (!changed) return base;
  return {
    dayKey: normalized.dayKey,
    weekKey: normalized.weekKey,
    sortieKey: activeSortieKey,
    sortieStages,
    archonKey: activeArchonKey,
    archonStages,
    hardDailyTags,
    updatedAt: payload.capturedAt ?? new Date(nowMs).toISOString(),
  };
}

function readSessionActivity(
  scope: string,
  now: number,
  activeSortieKey: string,
  activeArchonKey: string,
): SessionActivityCompletions {
  try {
    const raw = localStorage.getItem(sessionActivityKey(scope));
    if (!raw) {
      return normalizeSessionActivity(null, now, activeSortieKey, activeArchonKey);
    }
    const parsed = JSON.parse(raw) as Partial<SessionActivityCompletions>;
    return normalizeSessionActivity(parsed, now, activeSortieKey, activeArchonKey);
  } catch {
    return normalizeSessionActivity(null, now, activeSortieKey, activeArchonKey);
  }
}

export type UseRoutineAdvisorResult = {
  recommendation: TodayRecommendation;
  prefs: RoutineAdvisorPreferences;
  updatePrefs: (patch: Partial<RoutineAdvisorPreferences>) => void;
  resetPrefs: () => void;
  syncFromSubscriptions: () => void;
  toggleManualCheck: (taskId: string, resetKey: string) => void;
  now: number;
  loadingStatic: boolean;
};

export function useRoutineAdvisor(
  en: boolean,
  options?: { enabled?: boolean },
): UseRoutineAdvisorResult {
  const enabled = options?.enabled !== false;
  const { scope } = useAccounts();
  const collection = useCollectionSnapshot();
  const { status: world } = useWorld();
  const worldNodes = useWorldNodes();
  const [now, setNow] = useState(() => Date.now());
  const activeSortieKey = currentSortieKey(world.sortie, now);
  const activeArchonKey = currentArchonKey(world.archonHunt, now);
  const sortieKeyRef = useRef(activeSortieKey);
  sortieKeyRef.current = activeSortieKey;
  const archonKeyRef = useRef(activeArchonKey);
  archonKeyRef.current = activeArchonKey;
  const [catalog, setCatalog] = useState<RoutineCatalogItem[]>(() => cachedCatalog ?? []);
  const [syndicates, setSyndicates] = useState<SyndicateMeta[]>(() => cachedSyndicates ?? []);
  const [loadingStatic, setLoadingStatic] = useState(() => enabled && !(cachedCatalog && cachedSyndicates));
  const [prefs, setPrefs] = useState<RoutineAdvisorPreferences>(() => readStoredPrefs());
  const [manualChecks, setManualChecks] = useState<ManualRoutineChecks>(() => readManualChecks(scope));
  const [sessionActivity, setSessionActivity] = useState<SessionActivityCompletions>(() =>
    readSessionActivity(scope, Date.now(), activeSortieKey, activeArchonKey),
  );
  const sessionActivityRef = useRef(sessionActivity);
  sessionActivityRef.current = sessionActivity;

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    if (cachedCatalog && cachedSyndicates) {
      setCatalog(cachedCatalog);
      setSyndicates(cachedSyndicates);
      setLoadingStatic(false);
    } else {
      setLoadingStatic(true);
      void loadRoutineStaticData().then(data => {
        if (!alive) return;
        setCatalog(data.catalog);
        setSyndicates(data.syndicates);
        setLoadingStatic(false);
      });
    }
    return () => {
      alive = false;
    };
  }, [enabled]);

  useEffect(() => {
    setManualChecks(readManualChecks(scope));
    setSessionActivity(readSessionActivity(scope, Date.now(), sortieKeyRef.current, archonKeyRef.current));
  }, [scope, activeSortieKey, activeArchonKey]);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [enabled]);

  useEffect(() => {
    const onPrefsSync = () => {
      const next = readStoredPrefs();
      setPrefs(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    const onManualSync = () => {
      const next = readManualChecks(scope);
      setManualChecks(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    const applySessionActivity = (next: SessionActivityCompletions) => {
      setSessionActivity(prev => (sameSessionActivity(prev, next) ? prev : next));
    };
    const onSessionSync = () => {
      applySessionActivity(
        readSessionActivity(scope, Date.now(), sortieKeyRef.current, archonKeyRef.current),
      );
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === ROUTINE_PREFS_STORAGE_KEY || e.key === null) onPrefsSync();
      if (e.key === manualChecksKey(scope) || e.key === null) onManualSync();
      if (e.key === sessionActivityKey(scope) || e.key === null) onSessionSync();
    };
    window.addEventListener(ROUTINE_PREFS_SYNC_EVENT, onPrefsSync);
    window.addEventListener(ROUTINE_MANUAL_SYNC_EVENT, onManualSync);
    window.addEventListener(ROUTINE_SESSION_SYNC_EVENT, onSessionSync);
    window.addEventListener('storage', onStorage);
    let disposed = false;
    const offSessionNative = native
      ? listen<{ scope?: string; activity?: Partial<SessionActivityCompletions> }>(
          ROUTINE_SESSION_NATIVE_EVENT,
          event => {
            if (disposed) return;
            const targetScope = scope || 'default';
            if (event.payload?.scope && event.payload.scope !== targetScope) return;
            if (event.payload?.activity) {
              applySessionActivity(
                normalizeSessionActivity(
                  event.payload.activity,
                  Date.now(),
                  sortieKeyRef.current,
                  archonKeyRef.current,
                ),
              );
            } else {
              onSessionSync();
            }
          },
        )
      : null;
    return () => {
      disposed = true;
      window.removeEventListener(ROUTINE_PREFS_SYNC_EVENT, onPrefsSync);
      window.removeEventListener(ROUTINE_MANUAL_SYNC_EVENT, onManualSync);
      window.removeEventListener(ROUTINE_SESSION_SYNC_EVENT, onSessionSync);
      window.removeEventListener('storage', onStorage);
      void offSessionNative?.then(fn => fn()).catch(() => {});
    };
  }, [scope]);

  useEffect(() => {
    if (!native) return;
    let alive = true;
    const off = listen<{
      accountScope?: string;
      capturedAt?: string;
      kind?: string;
      stage?: number;
      tag?: string;
    }>('game-activity-completed', event => {
      if (!alive) return;
      const p = event.payload;
      if (p.accountScope && scope && p.accountScope !== scope) return;
      const nowMs = Date.now();
      const currentKey = sortieKeyRef.current;
      const currentArchon = archonKeyRef.current;
      const stored = readSessionActivity(scope, nowMs, currentKey, currentArchon);
      const local = normalizeSessionActivity(sessionActivityRef.current, nowMs, currentKey, currentArchon);
      const mergedBase: SessionActivityCompletions = {
        dayKey: stored.dayKey,
        weekKey: stored.weekKey,
        sortieKey: currentKey,
        sortieStages: [...new Set([...stored.sortieStages, ...local.sortieStages])],
        archonKey: currentArchon,
        archonStages: [...new Set([...(stored.archonStages ?? []), ...(local.archonStages ?? [])])],
        hardDailyTags: [...new Set([...stored.hardDailyTags, ...local.hardDailyTags])],
        updatedAt: stored.updatedAt ?? local.updatedAt,
      };
      const next = applySessionActivityEvent(mergedBase, p, nowMs, currentKey, currentArchon);
      const persistedChanged = !sameSessionActivity(stored, next);
      if (persistedChanged) {
        try {
          localStorage.setItem(sessionActivityKey(scope), JSON.stringify(next));
        } catch {
          // ignore quota error
        }
      }
      setSessionActivity(prev => (sameSessionActivity(prev, next) ? prev : next));
      if (persistedChanged) {
        window.dispatchEvent(new Event(ROUTINE_SESSION_SYNC_EVENT));
        void emit(ROUTINE_SESSION_NATIVE_EVENT, {
          scope: scope || 'default',
          activity: next,
        }).catch(() => {});
      }
    });
    return () => {
      alive = false;
      void off.then(fn => fn()).catch(() => {});
    };
  }, [scope]);

  const updatePrefs = useCallback((patch: Partial<RoutineAdvisorPreferences>) => {
    setPrefs(prev => {
      const next = parseRoutineAdvisorPreferences({ ...prev, ...patch });
      try {
        localStorage.setItem(ROUTINE_PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      window.dispatchEvent(new Event(ROUTINE_PREFS_SYNC_EVENT));
      return next;
    });
  }, []);

  const resetPrefs = useCallback(() => {
    const next = defaultRoutineAdvisorPreferences();
    setPrefs(next);
    try {
      localStorage.setItem(ROUTINE_PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    window.dispatchEvent(new Event(ROUTINE_PREFS_SYNC_EVENT));
  }, []);

  const syncFromSubscriptions = useCallback(() => {
    setPrefs(prev => {
      const next = importPreferencesFromSubscriptions(prev, world.subscriptions);
      try {
        localStorage.setItem(ROUTINE_PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      window.dispatchEvent(new Event(ROUTINE_PREFS_SYNC_EVENT));
      return next;
    });
  }, [world.subscriptions]);

  const toggleManualCheck = useCallback(
    (taskId: string, resetKey: string) => {
      setManualChecks(prev => {
        const next: Record<string, string> = { ...prev };
        if (next[taskId] === resetKey) {
          delete next[taskId];
        } else {
          next[taskId] = resetKey;
        }
        try {
          localStorage.setItem(manualChecksKey(scope), JSON.stringify(next));
        } catch {
          // ignore
        }
        window.dispatchEvent(new Event(ROUTINE_MANUAL_SYNC_EVENT));
        return next;
      });
    },
    [scope],
  );

  const recommendation = useMemo(
    () =>
      enabled
        ? buildTodayRecommendation({
            inventory: collection,
            catalog,
            world,
            syndicates,
            worldNodes,
            prefs,
            sessionActivity,
            manualChecks,
            now,
            en,
          })
        : EMPTY_RECOMMENDATION,
    [enabled, collection, catalog, world, syndicates, worldNodes, prefs, sessionActivity, manualChecks, now, en],
  );

  return {
    recommendation,
    prefs,
    updatePrefs,
    resetPrefs,
    syncFromSubscriptions,
    toggleManualCheck,
    now,
    loadingStatic: enabled ? loadingStatic : false,
  };
}
