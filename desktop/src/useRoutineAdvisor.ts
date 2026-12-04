import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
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
  type ManualRoutineChecks,
  type RoutineAdvisorPreferences,
  type RoutineCatalogItem,
  type SessionActivityCompletions,
  type TodayRecommendation,
} from './routineModel';

const ROUTINE_PREFS_SYNC_EVENT = 'tennoledger-routine-prefs-sync';
const ROUTINE_MANUAL_SYNC_EVENT = 'tennoledger-routine-manual-sync';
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

function loadRoutineStaticData(): Promise<{ catalog: RoutineCatalogItem[]; syndicates: SyndicateMeta[] }> {
  if (cachedCatalog && cachedSyndicates) {
    return Promise.resolve({ catalog: cachedCatalog, syndicates: cachedSyndicates });
  }
  if (!pendingStaticLoad) {
    pendingStaticLoad = Promise.all([
      fetchJsonCached<{ items?: RoutineCatalogItem[] } | RoutineCatalogItem[]>('/catalog.json')
        .then(obj => (Array.isArray(obj) ? obj : Array.isArray(obj?.items) ? obj.items : []))
        .catch(() => [] as RoutineCatalogItem[]),
      fetchJsonCached<{ items?: SyndicateMeta[] } | SyndicateMeta[]>('/syndicate-catalog.json')
        .then(obj => (Array.isArray(obj) ? obj : Array.isArray(obj?.items) ? obj.items : []))
        .catch(() => [] as SyndicateMeta[]),
    ]).then(([catalog, syndicates]) => {
      cachedCatalog = catalog;
      cachedSyndicates = syndicates;
      pendingStaticLoad = null;
      return { catalog, syndicates };
    });
  }
  return pendingStaticLoad;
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

function readSessionActivity(
  scope: string,
  now: number,
  activeSortieKey: string,
): SessionActivityCompletions {
  const dayKey = utcDayKey(now);
  try {
    const raw = localStorage.getItem(`${ROUTINE_SESSION_STORAGE_KEY}:${scope || 'default'}`);
    if (!raw) {
      return { dayKey, sortieKey: activeSortieKey, sortieStages: [], hardDailyTags: [], updatedAt: null };
    }
    const parsed = JSON.parse(raw) as Partial<SessionActivityCompletions>;
    const keepSortie = parsed.sortieKey
      ? parsed.sortieKey === activeSortieKey
      : parsed.dayKey === dayKey;
    const keepHardDaily = parsed.dayKey === dayKey;
    return {
      dayKey,
      sortieKey: activeSortieKey,
      sortieStages:
        keepSortie && Array.isArray(parsed.sortieStages)
          ? parsed.sortieStages.filter((n): n is number => typeof n === 'number' && n >= 1 && n <= 3)
          : [],
      hardDailyTags:
        keepHardDaily && Array.isArray(parsed.hardDailyTags)
          ? parsed.hardDailyTags.filter((s): s is string => typeof s === 'string')
          : [],
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch {
    return { dayKey, sortieKey: activeSortieKey, sortieStages: [], hardDailyTags: [], updatedAt: null };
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
  const sortieKeyRef = useRef(activeSortieKey);
  sortieKeyRef.current = activeSortieKey;
  const [catalog, setCatalog] = useState<RoutineCatalogItem[]>(() => cachedCatalog ?? []);
  const [syndicates, setSyndicates] = useState<SyndicateMeta[]>(() => cachedSyndicates ?? []);
  const [loadingStatic, setLoadingStatic] = useState(() => enabled && !(cachedCatalog && cachedSyndicates));
  const [prefs, setPrefs] = useState<RoutineAdvisorPreferences>(() => readStoredPrefs());
  const [manualChecks, setManualChecks] = useState<ManualRoutineChecks>(() => readManualChecks(scope));
  const [sessionActivity, setSessionActivity] = useState<SessionActivityCompletions>(() =>
    readSessionActivity(scope, Date.now(), activeSortieKey),
  );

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
    setSessionActivity(readSessionActivity(scope, Date.now(), sortieKeyRef.current));
  }, [scope, activeSortieKey]);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [enabled]);

  useEffect(() => {
    const onPrefsSync = () => setPrefs(readStoredPrefs());
    const onManualSync = () => setManualChecks(readManualChecks(scope));
    const onStorage = (e: StorageEvent) => {
      if (e.key === ROUTINE_PREFS_STORAGE_KEY || e.key === null) onPrefsSync();
      if (e.key === manualChecksKey(scope) || e.key === null) onManualSync();
    };
    window.addEventListener(ROUTINE_PREFS_SYNC_EVENT, onPrefsSync);
    window.addEventListener(ROUTINE_MANUAL_SYNC_EVENT, onManualSync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(ROUTINE_PREFS_SYNC_EVENT, onPrefsSync);
      window.removeEventListener(ROUTINE_MANUAL_SYNC_EVENT, onManualSync);
      window.removeEventListener('storage', onStorage);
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
      const dayKey = utcDayKey(nowMs);
      const currentKey = sortieKeyRef.current;
      setSessionActivity(prev => {
        const keepSortie = prev.sortieKey ? prev.sortieKey === currentKey : prev.dayKey === dayKey;
        const keepHardDaily = prev.dayKey === dayKey;
        const next: SessionActivityCompletions = {
          dayKey,
          sortieKey: currentKey,
          sortieStages: keepSortie ? [...prev.sortieStages] : [],
          hardDailyTags: keepHardDaily ? [...prev.hardDailyTags] : [],
          updatedAt: p.capturedAt ?? new Date(nowMs).toISOString(),
        };
        if (p.kind === 'sortie' && typeof p.stage === 'number' && !next.sortieStages.includes(p.stage)) {
          next.sortieStages.push(p.stage);
        }
        if (p.kind === 'hardDaily' && typeof p.tag === 'string' && !next.hardDailyTags.includes(p.tag)) {
          next.hardDailyTags.push(p.tag);
        }
        try {
          localStorage.setItem(
            `${ROUTINE_SESSION_STORAGE_KEY}:${scope || 'default'}`,
            JSON.stringify(next),
          );
        } catch {
          // ignore quota error
        }
        return next;
      });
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
