import {useCallback,useEffect,useMemo,useReducer,useRef,useState} from 'react';
import {AnimatePresence,m} from 'motion/react';
import './farmRoutes.css';
import {fetchJsonCached} from './staticDataCache';
import Artwork from './Artwork';
import SearchInput from './SearchInput';
import FarmWorkflowView, {type WorkflowSourceFilter} from './FarmWorkflowView';
import StarChart3DCanvas, {type PlanetBadgeSummary} from './StarChart3DCanvas';
import {useEscapeHandler} from './escapeStack';
import {useMotionTier} from './useMotionTier';
import {popoverMotionProps,useMotion} from './MotionProvider';
import {craftingNames,itemName} from './itemNames';
import {searchText} from './searchText';
import {useDropLocation} from './useDropLocation';
import {active as isWorldEventActive,activeReward,fissureTierLabel,missionLabelZh,missionZh} from './worldModel';
import {useWorld} from './WorldProvider';
import {activeResurgence,resurgenceOffers} from './resurgenceModel';
import {vendorId} from './vendorCatalogModel';
import {useAccounts} from './AccountProvider';
import {accountStorageKey} from './accountScopeModel';
import {showErrorToast,showSuccessToast} from './appToast';
import {createTodoItem} from './todoModel';
import {loadTodos,saveTodos} from './todoRuntime';
import {duviriCycle} from './arbitrationModel';
import type {LocationData} from './dropLocation';
import type {DetailItem} from './ItemDetails';
import type {PlannerMod,ModPlannerSnapshot} from './modPlannerModel';
import type {Relic} from './relicModel';
import type {DemandCatalog} from './resourceDemand';
import {
  buildFarmWorkflow,
  buildWorkflowCatalog,
  buildWorkflowSourceIndex,
  suggestAutoGoalIds,
  swapVisibleStopOrder,
  type WorkflowBountyCatalogLike,
  type WorkflowItemDetail,
  type WorkflowLiveBountyReward,
  type WorkflowLiveWorldInput,
  type WorkflowNeedFilter,
  type WorkflowNeedNode,
  type WorkflowStopNode,
  type WorkflowTargetFilter,
} from './farmWorkflowModel';
import {
  buildPlanetNodeMap3D,
  classifyDuviriItemGate,
  DUVIRI_ARCHARBOR_GATE,
  DUVIRI_KULLERVO_GATE,
  duviriMoodProfile,
  evaluateDuviriGate,
  factionVisualProfile,
  formatSpiralDuration,
  missionIconPath,
  normalizeStarChartPlanetKey,
  planetLevelRange,
  relicEraIconPath,
  STAR_CHART_EXTERNAL_REALMS,
  STAR_CHART_PLANET_BY_KEY,
  type PlanetLiveFissureInput,
  type PlanetMapNode3D,
} from './starChartModel';

export type FarmRoutesSnapshot = ModPlannerSnapshot & {
  complete?: boolean;
  missingOwnedGroups?: string[] | null;
  counts?: Record<string, number>;
  pendingRecipes?: Record<string, number> | null;
  ranks?: Record<string, number>;
  masteryRank?: number | null;
  masteryAccount?: { ranksComplete?: boolean } | null;
};

type FarmViewMode = 'workflow' | 'starchart';

type SavedStarChartState = {
  initialized: boolean;
  viewMode: FarmViewMode;
  selectedIds: string[];
  directQuantities: Record<string, number>;
  sourceOverrides: Record<string, string>;
  stopOrder: string[];
  checkedItemIds: string[];
  needFilter: WorkflowNeedFilter;
};

const EMPTY_SAVED: SavedStarChartState = {
  initialized: false,
  viewMode: 'workflow',
  selectedIds: [],
  directQuantities: {},
  sourceOverrides: {},
  stopOrder: [],
  checkedItemIds: [],
  needFilter: 'hide-common',
};

type ExtraData = {
  resourceCatalog: DemandCatalog | null;
  resourceItems: DetailItem[];
  itemDetails: Record<string, WorkflowItemDetail>;
  relics: Relic[];
  worldNodes: LocationData | null;
  bountyCatalog: WorkflowBountyCatalogLike | null;
};

const EMPTY_EXTRA: ExtraData = {
  resourceCatalog: null,
  resourceItems: [],
  itemDetails: {},
  relics: [],
  worldNodes: null,
  bountyCatalog: null,
};

type RightDrawerMode =
  | null
  | 'prep'
  | 'special'
  | 'Duviri'
  | 'Veil'
  | 'Hollvania'
  | 'planet-resources';

const GENERIC_PART_ART = /\/(?:Blueprint|Generic(?:Weapon|Warframe|Component)|Component(?:Barrel|Blade|Handle|Link|Receiver|Stock|Grip|String|Limb|Pouch|Stars|Guard|Hilt|Gauntlet|Head|Ornament|Boot|Disc|Chain|Motor|Chassis|Helmet|Systems))\b/i;

const FILTER_TABS: readonly { id: WorkflowTargetFilter; zh: string; en: string; icon: string }[] = [
  { id: 'normal-frame', zh: '普通甲', en: 'Frames', icon: '/reference/ui/warframe.png' },
  { id: 'prime-frame', zh: 'Prime', en: 'Prime', icon: '/reference/ui/prime.png' },
  { id: 'weapon', zh: '武器', en: 'Weapons', icon: '/reference/ui/primary.png' },
  { id: 'companion', zh: '同伴', en: 'Companions', icon: '/reference/ui/companion.png' },
  { id: 'mod', zh: 'MOD', en: 'MODs', icon: '/reference/ui/mods.png' },
  { id: 'resource', zh: '材料', en: 'Resources', icon: '/reference/ui/sugar-cubes.png' },
];

const MAX_HISTORY = 40;

type StarChartHistory = {
  present: SavedStarChartState;
  past: SavedStarChartState[];
  future: SavedStarChartState[];
};

type StarChartHistoryAction =
  | { type: 'reset'; state: SavedStarChartState }
  | { type: 'replace'; updater: (prev: SavedStarChartState) => SavedStarChartState }
  | { type: 'commit'; updater: (prev: SavedStarChartState) => SavedStarChartState }
  | { type: 'undo' }
  | { type: 'redo' };

function starChartHistoryReducer(
  history: StarChartHistory,
  action: StarChartHistoryAction,
): StarChartHistory {
  if (action.type === 'reset') {
    return { present: action.state, past: [], future: [] };
  }
  if (action.type === 'replace') {
    const next = action.updater(history.present);
    if (next === history.present) return history;
    return { ...history, present: next };
  }
  if (action.type === 'commit') {
    const next = action.updater(history.present);
    if (next === history.present) return history;
    return {
      present: next,
      past: [...history.past.slice(-(MAX_HISTORY - 1)), history.present],
      future: [],
    };
  }
  if (action.type === 'undo') {
    if (history.past.length === 0) return history;
    const previous = history.past[history.past.length - 1];
    return {
      present: { ...previous, viewMode: history.present.viewMode },
      past: history.past.slice(0, -1),
      future: [history.present, ...history.future.slice(0, MAX_HISTORY - 1)],
    };
  }
  if (history.future.length === 0) return history;
  const next = history.future[0];
  return {
    present: { ...next, viewMode: history.present.viewMode },
    past: [...history.past.slice(-(MAX_HISTORY - 1)), history.present],
    future: history.future.slice(1),
  };
}

function loadSavedState(key: string): SavedStarChartState {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return EMPTY_SAVED;
    const parsed = JSON.parse(raw) as Partial<SavedStarChartState>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return EMPTY_SAVED;
    const selectedIds = Array.isArray(parsed.selectedIds)
      ? [...new Set(parsed.selectedIds.filter((s): s is string => typeof s === 'string'))].slice(0, 60)
      : [];
    const directQuantities: Record<string, number> = {};
    if (parsed.directQuantities && typeof parsed.directQuantities === 'object') {
      for (const [k, v] of Object.entries(parsed.directQuantities)) {
        if (typeof v === 'number' && Number.isFinite(v) && v >= 1) {
          directQuantities[k] = Math.min(1_000_000, Math.floor(v));
        }
      }
    }
    const sourceOverrides: Record<string, string> = {};
    if (parsed.sourceOverrides && typeof parsed.sourceOverrides === 'object') {
      for (const [k, v] of Object.entries(parsed.sourceOverrides)) {
        if (typeof v === 'string' && v) sourceOverrides[k] = v;
      }
    }
    const stopOrder = Array.isArray(parsed.stopOrder)
      ? [...new Set(parsed.stopOrder.filter((s): s is string => typeof s === 'string'))]
      : [];
    const checkedItemIds = Array.isArray(parsed.checkedItemIds)
      ? [...new Set(parsed.checkedItemIds.filter((s): s is string => typeof s === 'string'))]
      : [];
    const needFilter: WorkflowNeedFilter =
      parsed.needFilter === 'all' || parsed.needFilter === 'blueprints' || parsed.needFilter === 'hide-common'
        ? parsed.needFilter
        : 'hide-common';
    const viewMode: FarmViewMode = parsed.viewMode === 'starchart' ? 'starchart' : 'workflow';
    return {
      initialized: parsed.initialized === true || selectedIds.length > 0,
      viewMode,
      selectedIds,
      directQuantities,
      sourceOverrides,
      stopOrder,
      checkedItemIds,
      needFilter,
    };
  } catch {
    return EMPTY_SAVED;
  }
}

function humanizeFallbackId(id: string, en: boolean): string {
  const leaf = id.split('/').at(-1) || id;
  return leaf
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\bVOLT\b/g, 'Volt')
    .replace(/\bHelmet\b/g, en ? 'Neuroptics' : '头部神经光元')
    .replace(/\bChassis\b/g, en ? 'Chassis' : '机体')
    .replace(/\bSystems\b/g, en ? 'Systems' : '系统')
    .replace(/\bBlueprint\b/g, en ? 'Blueprint' : '蓝图')
    .trim();
}

function compactNumber(n: number): string {
  if (n >= 100000) return `${(n / 1000).toFixed(0)}k`;
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return n.toLocaleString();
}

function formatChance(chance: number | null | undefined): string {
  if (chance === null || chance === undefined) return '';
  if (chance < 0.01) return '<0.01%';
  return `${chance % 1 === 0 ? chance.toFixed(0) : chance.toFixed(1)}%`;
}

export default function FarmRoutes({
  catalog,
  items,
  snapshot,
  en,
  preferencesKey = 'tennoledger.farm-workflow.v1',
  incomingGoalIds,
  onConsumeIncomingGoalIds,
  onSelectedIdsChange,
}: {
  catalog: PlannerMod[];
  items: Map<string, DetailItem>;
  snapshot: FarmRoutesSnapshot | null;
  en: boolean;
  preferencesKey?: string;
  incomingGoalIds?: readonly string[];
  onConsumeIncomingGoalIds?: () => void;
  onSelectedIdsChange?: (ids: readonly string[]) => void;
}) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { scope } = useAccounts();
  const world = useWorld();
  const storageKey = accountStorageKey(preferencesKey, scope);
  const locationName = useDropLocation(en);
  const motion = useMotionTier();
  const motionState = useMotion();

  const [history, dispatchHistory] = useReducer(
    starChartHistoryReducer,
    storageKey,
    (key): StarChartHistory => ({ present: loadSavedState(key), past: [], future: [] }),
  );
  const { present: state, past, future } = history;

  const [workflowSidebarOpen, setWorkflowSidebarOpen] = useState(true);
  const [starChartPickerOpen, setStarChartPickerOpen] = useState(false);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<WorkflowSourceFilter>('all');
  const [hideChecked, setHideChecked] = useState(false);
  const [hideVaulted, setHideVaulted] = useState(false);
  const [filterTab, setFilterTab] = useState<WorkflowTargetFilter>('normal-frame');
  const [unownedOnly, setUnownedOnly] = useState(true);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerLimit, setPickerLimit] = useState(80);
  const [focusedGoalId, setFocusedGoalId] = useState<string | null>(null);
  const filterMenuRef = useRef<HTMLDivElement | null>(null);
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!filterMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (filterMenuRef.current?.contains(target) || filterTriggerRef.current?.contains(target))
      ) {
        return;
      }
      setFilterMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [filterMenuOpen]);

  const activeFilterCount =
    (sourceFilter !== 'all' ? 1 : 0) +
    (hideChecked ? 1 : 0) +
    (hideVaulted ? 1 : 0) +
    (state.needFilter !== 'hide-common' ? 1 : 0);

  const resetWorkflowFilters = useCallback(() => {
    setSourceFilter('all');
    setHideChecked(false);
    setHideVaulted(false);
    dispatchHistory({
      type: 'commit',
      updater: prev => (prev.needFilter === 'hide-common' ? prev : { ...prev, needFilter: 'hide-common' }),
    });
  }, []);

  // 3D Star Chart Navigation State
  const [activePlanetKey, setActivePlanetKey] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [rightDrawer, setRightDrawer] = useState<RightDrawerMode>(null);

  // Floating Warframe Hover Card State
  const [hoverPlanet, setHoverPlanet] = useState<{ key: string; x: number; y: number } | null>(null);
  const [hoverNode, setHoverNode] = useState<{ node: PlanetMapNode3D; x: number; y: number } | null>(null);
  const [hoverDuviri, setHoverDuviri] = useState(false);

  // Live Duviri Mood Spiral Clock (auto-updates every 30s)
  const [duviriNow, setDuviriNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setDuviriNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const duviriState = useMemo(() => {
    const cyc = duviriCycle(duviriNow);
    const profile = duviriMoodProfile(cyc.state);
    const nextProfile = duviriMoodProfile(cyc.nextState);
    const remainingMs = Math.max(0, new Date(cyc.expiry).getTime() - duviriNow);
    const kullervoGate = evaluateDuviriGate(DUVIRI_KULLERVO_GATE, profile.key, cyc.expiry, duviriNow);
    const archarborGate = evaluateDuviriGate(DUVIRI_ARCHARBOR_GATE, profile.key, cyc.expiry, duviriNow);
    return { cyc, profile, nextProfile, remainingMs, kullervoGate, archarborGate };
  }, [duviriNow]);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const zoomCommandRef = useRef<((action: 'in' | 'out' | 'reset') => void) | null>(null);

  const [extra, setExtra] = useState<ExtraData>(EMPTY_EXTRA);
  const [loadingExtra, setLoadingExtra] = useState(true);
  const [pushingTodo, setPushingTodo] = useState(false);

  const setViewMode = useCallback((mode: FarmViewMode) => {
    dispatchHistory({
      type: 'replace',
      updater: prev => (prev.viewMode === mode ? prev : { ...prev, viewMode: mode }),
    });
    if (mode === 'starchart') {
      setFilterMenuOpen(false);
    }
    setHoverPlanet(null);
    setHoverNode(null);
    setRightDrawer(null);
  }, []);

  const openPlanet = useCallback((planetKey: string) => {
    const norm = normalizeStarChartPlanetKey(planetKey);
    if (!norm || !STAR_CHART_PLANET_BY_KEY.has(norm)) return;
    setRightDrawer(null);
    setHoverPlanet(null);
    setHoverNode(null);
    setSelectedNodeId(null);
    setActivePlanetKey(norm);
  }, []);

  const jumpToPlanet3D = useCallback(
    (planetKey: string) => {
      const norm = normalizeStarChartPlanetKey(planetKey);
      if (!norm || !STAR_CHART_PLANET_BY_KEY.has(norm)) return;
      dispatchHistory({
        type: 'replace',
        updater: prev => (prev.viewMode === 'starchart' ? prev : { ...prev, viewMode: 'starchart' }),
      });
      setFilterMenuOpen(false);
      setStarChartPickerOpen(false);
      setRightDrawer(null);
      setHoverPlanet(null);
      setHoverNode(null);
      setSelectedNodeId(null);
      setActivePlanetKey(norm);
    },
    [],
  );

  const exitPlanet = useCallback(() => {
    setActivePlanetKey(null);
    setSelectedNodeId(null);
    setHoverNode(null);
    setRightDrawer(curr => (curr === 'planet-resources' ? null : curr));
  }, []);

  // Esc backs out step-by-step: filter popover -> pinned node / drawer -> picker -> zoomed planet -> goal focus
  useEscapeHandler(
    filterMenuOpen ||
      selectedNodeId !== null ||
      rightDrawer !== null ||
      starChartPickerOpen ||
      activePlanetKey !== null ||
      focusedGoalId !== null,
    () => {
      if (filterMenuOpen) {
        setFilterMenuOpen(false);
        return;
      }
      if (selectedNodeId !== null) {
        setSelectedNodeId(null);
        return;
      }
      if (rightDrawer !== null) {
        setRightDrawer(null);
        return;
      }
      if (starChartPickerOpen) {
        setStarChartPickerOpen(false);
        return;
      }
      if (activePlanetKey !== null) {
        exitPlanet();
        return;
      }
      if (focusedGoalId !== null) {
        setFocusedGoalId(null);
      }
    },
  );

  useEffect(() => {
    dispatchHistory({ type: 'reset', state: loadSavedState(storageKey) });
    setFilterMenuOpen(false);
    setSourceFilter('all');
    setHideChecked(false);
    setHideVaulted(false);
    setFocusedGoalId(null);
    setActivePlanetKey(null);
    setSelectedNodeId(null);
    setHoverPlanet(null);
    setHoverNode(null);
    setRightDrawer(null);
  }, [storageKey]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors
    }
  }, [storageKey, state]);

  useEffect(() => {
    onSelectedIdsChange?.(state.selectedIds);
  }, [state.selectedIds, onSelectedIdsChange]);

  const commitState = useCallback((updater: (prev: SavedStarChartState) => SavedStarChartState) => {
    dispatchHistory({ type: 'commit', updater });
  }, []);

  useEffect(() => {
    if (!incomingGoalIds || incomingGoalIds.length === 0) return;
    const uniqueIncoming = [...new Set(incomingGoalIds.filter(Boolean))];
    if (!uniqueIncoming.length) {
      onConsumeIncomingGoalIds?.();
      return;
    }
    const existingSet = new Set(state.selectedIds);
    const addedCount = uniqueIncoming.filter(id => !existingSet.has(id)).length;
    commitState(prev => {
      const existing = new Set(prev.selectedIds);
      const toAdd = uniqueIncoming.filter(id => !existing.has(id));
      if (!toAdd.length && prev.initialized) return prev;
      const merged = [...toAdd, ...prev.selectedIds];
      return {
        ...prev,
        initialized: true,
        selectedIds: merged,
      };
    });
    const modSet = new Set(catalog.map(m => m.id));
    if (uniqueIncoming.some(id => modSet.has(id))) {
      setFilterTab('mod');
    }
    if (uniqueIncoming.length === 1) {
      setFocusedGoalId(uniqueIncoming[0]);
    } else {
      setFocusedGoalId(null);
    }
    setActivePlanetKey(null);
    setSelectedNodeId(null);
    setRightDrawer(null);
    showSuccessToast(
      addedCount > 0
        ? en
          ? `Added ${addedCount} target${addedCount === 1 ? '' : 's'} to Farm Routes`
          : `已将 ${addedCount} 项加入刷取路线`
        : en
          ? 'Focused existing target in Farm Routes'
          : '已在刷取路线中定位该目标',
    );
    onConsumeIncomingGoalIds?.();
  }, [incomingGoalIds, onConsumeIncomingGoalIds, commitState, catalog, en, state.selectedIds]);

  const undo = useCallback(() => {
    dispatchHistory({ type: 'undo' });
  }, []);

  const redo = useCallback(() => {
    dispatchHistory({ type: 'redo' });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (past.length > 0) {
          e.preventDefault();
          undo();
        }
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        if (future.length > 0) {
          e.preventDefault();
          redo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [past.length, future.length, undo, redo]);

  useEffect(() => {
    let live = true;
    setLoadingExtra(true);
    const loadJson = async <T,>(url: string): Promise<T | null> => {
      try {
        return await fetchJsonCached<T>(url);
      } catch {
        return null;
      }
    };
    void Promise.all([
      loadJson<DemandCatalog & { items?: DetailItem[] }>('/resource-index.json'),
      loadJson<{ items?: Record<string, WorkflowItemDetail> }>('/item-details.json'),
      loadJson<{ items?: Relic[] }>('/relic-catalog.json'),
      loadJson<LocationData>('/world-nodes.json'),
      loadJson<WorkflowBountyCatalogLike>('/bounty-catalog.json'),
    ]).then(([resourceIndex, details, relics, worldNodes, bountyCatalog]) => {
      if (!live) return;
      setExtra({
        resourceCatalog: resourceIndex,
        resourceItems: Array.isArray(resourceIndex?.items) ? resourceIndex.items : [],
        itemDetails: details?.items ?? {},
        relics: Array.isArray(relics?.items) ? relics.items : [],
        worldNodes,
        bountyCatalog,
      });
      setLoadingExtra(false);
    });
    return () => {
      live = false;
    };
  }, []);

  const allItems = useMemo(() => {
    const merged = new Map<string, DetailItem>(items);
    for (const item of extra.resourceItems) {
      if (!merged.has(item.id)) merged.set(item.id, item);
    }
    return merged;
  }, [items, extra.resourceItems]);

  const describeItem = useMemo(() => craftingNames(allItems, en), [allItems, en]);

  const displayName = useCallback(
    (id: string) => {
      const described = describeItem(id);
      if (described && described !== '—') {
        if (/^[A-Za-z0-9]+Blueprint$/.test(described) && !described.includes(' ')) {
          return humanizeFallbackId(described, en);
        }
        return described;
      }
      const item = allItems.get(id);
      if (item) return itemName(item, en);
      return humanizeFallbackId(id, en);
    },
    [describeItem, allItems, en],
  );

  const liveWorldInput = useMemo<WorkflowLiveWorldInput>(() => {
    const status = world.status;
    const now = duviriNow;

    const resurgenceRelicPrices = new Map<string, number>();
    const activeTrader = activeResurgence(status.primeVaultTraders ?? [], now);
    if (activeTrader) {
      const relicById = new Map(extra.relics.map(r => [r.id, r]));
      for (const offer of resurgenceOffers(activeTrader)) {
        const price = offer.RegularPrice;
        if (typeof price === 'number' && price > 0) {
          resurgenceRelicPrices.set(offer.id, price);
          const matchedRelic = relicById.get(offer.id);
          if (matchedRelic) {
            const baseKey = matchedRelic.base.toLowerCase();
            const prev = resurgenceRelicPrices.get(baseKey);
            if (prev === undefined || price < prev) resurgenceRelicPrices.set(baseKey, price);
          }
        }
      }
    }

    const activeFissures = (status.fissures ?? [])
      .filter(ev => isWorldEventActive(ev, now) && Boolean(ev.tier))
      .map(ev => ({
        nodeId: ev.nodeId,
        node: ev.node,
        planet: ev.planet,
        missionType: ev.missionType,
        tier: ev.tier ?? '',
        steelPath: ev.steelPath,
        voidStorm: ev.voidStorm,
        expiry: ev.expiry,
      }));

    const activeInvasions = (status.rewardMissions ?? [])
      .filter(rm => rm.kind === 'invasion' && activeReward(rm, now))
      .map(rm => ({
        node: rm.node,
        planet: rm.planet,
        missionType: rm.missionType,
        faction: rm.faction,
        progressPercent: rm.progressPercent,
        rewardItemIds: rm.rewards.map(r => r.id).filter(id => id && id !== '@credits'),
      }))
      .filter(inv => inv.rewardItemIds.length > 0);

    const syndicatePlanet: Record<string, string> = {
      CetusSyndicate: 'Earth',
      SolarisSyndicate: 'Venus',
      EntratiSyndicate: 'Deimos',
      ZarimanSyndicate: 'Zariman',
      EntratiLabSyndicate: 'Entrati Labs',
      HexSyndicate: 'Hollvania',
      TauFornaxCasino: 'FORNAX',
      TauFornaxDocks: 'FORNAX',
      TauFornaxJunkyard: 'FORNAX',
    };
    const activeBountyRewards = new Map<string, WorkflowLiveBountyReward[]>();
    for (const syn of status.bounties ?? []) {
      const planetKey = syndicatePlanet[syn.tag];
      if (!planetKey) continue;
      for (const job of syn.jobs ?? []) {
        const expMs = Date.parse(job.expiry || syn.expiry);
        if (Number.isFinite(expMs) && expMs <= now) continue;
        for (const rw of job.rewards ?? []) {
          if (!rw.itemId) continue;
          const list = activeBountyRewards.get(rw.itemId) ?? [];
          list.push({
            syndicate: syn.tag,
            planetKey,
            tierLabelEn: job.tierLabelEn || job.titleEn,
            tierLabelZh: job.tierLabelZh || job.titleZh,
            rotation: job.rotation ?? syn.rotation ?? null,
            expiry: job.expiry || syn.expiry,
          });
          activeBountyRewards.set(rw.itemId, list);
        }
      }
    }

    const baroManifestItemIds = new Set<string>();
    for (const vt of status.voidTraders ?? []) {
      const act = Number(vt.Activation?.$date?.$numberLong);
      const exp = Number(vt.Expiry?.$date?.$numberLong);
      if (Number.isFinite(act) && Number.isFinite(exp) && act <= now && exp > now) {
        for (const item of vt.Manifest ?? []) {
          baroManifestItemIds.add(vendorId(item.ItemType));
        }
      }
    }

    return {
      resurgenceRelicPrices,
      activeFissures,
      activeInvasions,
      activeBountyRewards,
      baroManifestItemIds,
    };
  }, [world.status, extra.relics, duviriNow]);

  const sourceIndex = useMemo(
    () =>
      buildWorkflowSourceIndex({
        resourceCatalog: extra.resourceCatalog,
        itemDetails: extra.itemDetails,
        mods: catalog,
        relics: extra.relics,
        snapshot,
        bountyCatalog: extra.bountyCatalog,
        liveWorld: liveWorldInput,
        translateLocation: locationName,
      }),
    [extra.resourceCatalog, extra.itemDetails, catalog, extra.relics, snapshot, extra.bountyCatalog, liveWorldInput, locationName],
  );

  const workflowCatalog = useMemo(
    () =>
      buildWorkflowCatalog({
        resourceCatalog: extra.resourceCatalog,
        items: allItems,
        mods: catalog,
        sourceIndex,
        snapshot,
      }),
    [extra.resourceCatalog, allItems, catalog, sourceIndex, snapshot],
  );

  useEffect(() => {
    if (loadingExtra || state.initialized || workflowCatalog.length === 0) return;
    const favIds = suggestAutoGoalIds(workflowCatalog, 'favorites', 8);
    const initialIds = favIds.length > 0 ? favIds : suggestAutoGoalIds(workflowCatalog, 'normal-frames', 3);
    if (initialIds.length > 0) {
      dispatchHistory({
        type: 'replace',
        updater: prev =>
          prev.initialized
            ? prev
            : { ...prev, initialized: true, selectedIds: initialIds },
      });
    }
  }, [loadingExtra, state.initialized, workflowCatalog]);

  const selectedSet = useMemo(() => new Set(state.selectedIds), [state.selectedIds]);
  const checkedSet = useMemo(() => new Set(state.checkedItemIds), [state.checkedItemIds]);

  const workflow = useMemo(
    () =>
      buildFarmWorkflow({
        selectedIds: state.selectedIds,
        directQuantities: state.directQuantities,
        sourceOverrides: state.sourceOverrides,
        stopOrder: state.stopOrder,
        checkedItemIds: state.checkedItemIds,
        needFilter: state.needFilter,
        resourceCatalog: extra.resourceCatalog,
        items: allItems,
        sourceIndex,
        snapshot,
      }),
    [
      state.selectedIds,
      state.directQuantities,
      state.sourceOverrides,
      state.stopOrder,
      state.checkedItemIds,
      state.needFilter,
      extra.resourceCatalog,
      allItems,
      sourceIndex,
      snapshot,
    ],
  );

  const needByItemId = useMemo(
    () => new Map(workflow.needs.map(n => [n.itemId, n])),
    [workflow.needs],
  );

  const prepStops = useMemo(
    () =>
      workflow.stops.filter(
        s => s.kind === 'prep' && (!focusedGoalId || s.goalIds.includes(focusedGoalId)),
      ),
    [workflow.stops, focusedGoalId],
  );
  const prepRemainingCount = useMemo(
    () => prepStops.reduce((sum, s) => sum + (s.itemIds.length - s.checkedCount), 0),
    [prepStops],
  );

  const stopsByOriginPlanet = useMemo(() => {
    const map = new Map<string, WorkflowStopNode[]>();
    for (const s of workflow.stops) {
      if (s.kind === 'prep') continue;
      if (focusedGoalId && !s.goalIds.includes(focusedGoalId)) continue;
      const normKey = normalizeStarChartPlanetKey(s.planetKey);
      if (normKey && STAR_CHART_PLANET_BY_KEY.has(normKey)) {
        const list = map.get(normKey) ?? [];
        list.push(s);
        map.set(normKey, list);
      }
    }
    return map;
  }, [workflow.stops, focusedGoalId]);

  const activeOriginPlanetKeys = useMemo(
    () => [...stopsByOriginPlanet.keys()],
    [stopsByOriginPlanet],
  );

  const matchedLiveFissures = useMemo<PlanetLiveFissureInput[]>(() => {
    const ownedByEra = new Map<string, { itemIds: Set<string>; relicNames: Set<string> }>();
    for (const need of workflow.needs) {
      if (need.checked) continue;
      if (focusedGoalId && !need.usedByGoalIds.includes(focusedGoalId)) continue;
      if (need.assignedSource.stationKind === 'relic' && need.assignedSource.relicEra) {
        const eraKey = need.assignedSource.relicEra.toLowerCase();
        let entry = ownedByEra.get(eraKey);
        if (!entry) {
          entry = { itemIds: new Set(), relicNames: new Set() };
          ownedByEra.set(eraKey, entry);
        }
        entry.itemIds.add(need.itemId);
        if (need.assignedSource.relicName) entry.relicNames.add(need.assignedSource.relicName);
      }
    }
    if (ownedByEra.size === 0) return [];
    const out: PlanetLiveFissureInput[] = [];
    for (const f of liveWorldInput.activeFissures ?? []) {
      if (f.voidStorm) continue;
      const hit = ownedByEra.get(f.tier.toLowerCase());
      if (!hit) continue;
      const normPlanet = normalizeStarChartPlanetKey(f.planet);
      if (!normPlanet || !STAR_CHART_PLANET_BY_KEY.has(normPlanet)) continue;
      out.push({
        nodeId: f.nodeId,
        node: f.node,
        planet: normPlanet,
        missionType: f.missionType,
        tier: f.tier,
        steelPath: f.steelPath,
        expiry: f.expiry,
        relicNames: [...hit.relicNames],
        itemIds: [...hit.itemIds],
      });
    }
    return out;
  }, [workflow.needs, focusedGoalId, liveWorldInput.activeFissures]);

  const planetBadges = useMemo(() => {
    const out = new Map<string, PlanetBadgeSummary>();
    for (const [k, stops] of stopsByOriginPlanet) {
      const ids = new Set<string>();
      let hasLiveInvasion = false;
      for (const s of stops) {
        for (const id of s.itemIds) ids.add(id);
        if (s.missions.some(m => m.liveKind === 'invasion')) hasLiveInvasion = true;
      }
      let checked = 0;
      for (const id of ids) {
        if (checkedSet.has(id)) checked++;
      }
      out.set(k, {
        total: ids.size,
        remaining: ids.size - checked,
        allChecked: ids.size > 0 && checked === ids.size,
        hasLiveInvasion,
      });
    }
    for (const f of matchedLiveFissures) {
      const prev = out.get(f.planet);
      if (prev) {
        out.set(f.planet, { ...prev, hasLiveFissure: true });
      } else {
        const rem = f.itemIds.filter(id => !checkedSet.has(id)).length;
        out.set(f.planet, {
          total: f.itemIds.length,
          remaining: rem,
          allChecked: rem === 0,
          hasLiveFissure: rem > 0,
        });
      }
    }
    return out;
  }, [stopsByOriginPlanet, checkedSet, matchedLiveFissures]);

  const externalRealmStops = useMemo(() => {
    const byRealm: Record<'Duviri' | 'Veil' | 'Hollvania', WorkflowStopNode[]> = {
      Duviri: [],
      Veil: [],
      Hollvania: [],
    };
    for (const s of workflow.stops) {
      if (s.kind === 'prep') continue;
      if (focusedGoalId && !s.goalIds.includes(focusedGoalId)) continue;
      if (s.planetKey === 'Duviri') byRealm.Duviri.push(s);
      else if (s.planetKey === 'Veil') byRealm.Veil.push(s);
      else if (s.planetKey === 'Hollvania') byRealm.Hollvania.push(s);
    }
    return byRealm;
  }, [workflow.stops, focusedGoalId]);

  const specialStops = useMemo(
    () =>
      workflow.stops.filter(s => {
        if (s.kind === 'prep') return false;
        if (focusedGoalId && !s.goalIds.includes(focusedGoalId)) return false;
        const normKey = normalizeStarChartPlanetKey(s.planetKey);
        if (normKey && STAR_CHART_PLANET_BY_KEY.has(normKey)) return false;
        if (s.planetKey === 'Duviri' || s.planetKey === 'Veil' || s.planetKey === 'Hollvania') return false;
        return true;
      }),
    [workflow.stops, focusedGoalId],
  );

  const allActiveStops = useMemo(
    () =>
      workflow.stops.filter(
        s => s.kind !== 'prep' && s.kind !== 'vaulted' && (!focusedGoalId || s.goalIds.includes(focusedGoalId)),
      ),
    [workflow.stops, focusedGoalId],
  );

  const activePlanetDef = activePlanetKey ? STAR_CHART_PLANET_BY_KEY.get(activePlanetKey) ?? null : null;
  const activePlanetStops = useMemo(
    () => (activePlanetKey ? stopsByOriginPlanet.get(activePlanetKey) ?? [] : []),
    [activePlanetKey, stopsByOriginPlanet],
  );
  const activePlanetBadge = activePlanetKey ? planetBadges.get(activePlanetKey) ?? null : null;

  const planetNodeMap = useMemo(() => {
    if (!activePlanetKey) return null;
    return buildPlanetNodeMap3D({
      planetKey: activePlanetKey,
      stops: activePlanetStops,
      worldNodes: extra.worldNodes,
      checkedSet,
      liveFissures: matchedLiveFissures,
    });
  }, [activePlanetKey, activePlanetStops, extra.worldNodes, checkedSet, matchedLiveFissures]);

  const selectedPlanetNode = useMemo(
    () => planetNodeMap?.nodes.find(n => n.id === selectedNodeId) ?? null,
    [planetNodeMap, selectedNodeId],
  );

  const inspectorPinned = Boolean(
    activePlanetKey && (selectedPlanetNode?.active || rightDrawer === 'planet-resources'),
  );

  const remainingNeedsCount = useMemo(
    () => workflow.needs.filter(n => !n.checked).length,
    [workflow.needs],
  );

  const favoriteCount = useMemo(
    () => suggestAutoGoalIds(workflowCatalog, 'favorites', 20).length,
    [workflowCatalog],
  );

  const filteredCatalog = useMemo(() => {
    const q = pickerSearch.trim();
    return workflowCatalog
      .filter(entry => {
        if (selectedOnly) return selectedSet.has(entry.id);
        if (entry.filterGroup !== filterTab) return false;
        if (unownedOnly && (entry.owned || entry.mastered)) return false;
        if (q && !searchText(q, displayName(entry.id), entry.name, entry.zh ?? '', entry.id)) {
          return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          Number(selectedSet.has(b.id)) - Number(selectedSet.has(a.id)) ||
          Number(b.favorite) - Number(a.favorite) ||
          Number(b.hasStarChartDrops) - Number(a.hasStarChartDrops) ||
          displayName(a.id).localeCompare(displayName(b.id)),
      );
  }, [workflowCatalog, selectedOnly, selectedSet, filterTab, unownedOnly, pickerSearch, displayName]);

  useEffect(() => {
    setPickerLimit(80);
  }, [filterTab, unownedOnly, selectedOnly, pickerSearch]);

  useEffect(() => {
    if (focusedGoalId && !state.selectedIds.includes(focusedGoalId)) {
      setFocusedGoalId(null);
    }
  }, [focusedGoalId, state.selectedIds]);

  const toggleSelect = (id: string) => {
    commitState(prev => {
      const exists = prev.selectedIds.includes(id);
      const next = exists ? prev.selectedIds.filter(x => x !== id) : [...prev.selectedIds, id];
      return { ...prev, initialized: true, selectedIds: next };
    });
  };

  const applyPreset = (mode: 'favorites' | 'normal-frames' | 'weapons') => {
    if (mode === 'normal-frames' || mode === 'weapons') {
      const existing = new Set(state.selectedIds);
      const ids = suggestAutoGoalIds(
        workflowCatalog.filter(entry => !existing.has(entry.id)),
        mode,
        4,
      );
      if (!ids.length) return;
      setFocusedGoalId(null);
      setRightDrawer(null);
      exitPlanet();
      commitState(prev => {
        const seen = new Set(prev.selectedIds);
        const toAdd = ids.filter(id => !seen.has(id));
        if (!toAdd.length) return prev;
        return {
          ...prev,
          initialized: true,
          selectedIds: [...prev.selectedIds, ...toAdd],
        };
      });
      return;
    }
    const ids = suggestAutoGoalIds(workflowCatalog, mode, 12);
    if (!ids.length) return;
    setFocusedGoalId(null);
    setRightDrawer(null);
    exitPlanet();
    commitState(prev => ({
      ...prev,
      initialized: true,
      selectedIds: ids,
      checkedItemIds: [],
    }));
  };

  const clearSelection = () => {
    setFocusedGoalId(null);
    setRightDrawer(null);
    exitPlanet();
    commitState(prev => ({
      ...prev,
      initialized: true,
      selectedIds: [],
      sourceOverrides: {},
      stopOrder: [],
      checkedItemIds: [],
    }));
  };

  const setSourceOverride = (itemId: string, stationKey: string) => {
    commitState(prev => {
      if (prev.sourceOverrides[itemId] === stationKey) return prev;
      return {
        ...prev,
        sourceOverrides: { ...prev.sourceOverrides, [itemId]: stationKey },
      };
    });
  };

  const toggleCheckedItem = (itemId: string) => {
    commitState(prev => {
      const exists = prev.checkedItemIds.includes(itemId);
      const next = exists
        ? prev.checkedItemIds.filter(x => x !== itemId)
        : [...prev.checkedItemIds, itemId];
      return { ...prev, checkedItemIds: next };
    });
  };

  const toggleStopComplete = (stop: WorkflowStopNode) => {
    commitState(prev => {
      const set = new Set(prev.checkedItemIds);
      if (stop.allChecked) {
        for (const id of stop.itemIds) set.delete(id);
      } else {
        for (const id of stop.itemIds) set.add(id);
      }
      return { ...prev, checkedItemIds: [...set] };
    });
  };

  const togglePlanetComplete = (stops: readonly WorkflowStopNode[]) => {
    const ids = new Set<string>();
    for (const s of stops) {
      for (const id of s.itemIds) ids.add(id);
    }
    if (!ids.size) return;
    const allDone = [...ids].every(id => checkedSet.has(id));
    commitState(prev => {
      const set = new Set(prev.checkedItemIds);
      if (allDone) {
        for (const id of ids) set.delete(id);
      } else {
        for (const id of ids) set.add(id);
      }
      return { ...prev, checkedItemIds: [...set] };
    });
  };

  const moveStopOrder = (stationKey: string, delta: -1 | 1, visibleKeys?: readonly string[]) => {
    const keys = workflow.stops.filter(s => s.kind !== 'prep').map(s => s.stationKey);
    const reordered = swapVisibleStopOrder(keys, stationKey, delta, visibleKeys);
    if (!reordered) return;
    commitState(prev => ({ ...prev, stopOrder: reordered }));
  };

  const stepActivePlanet = (delta: number) => {
    if (!activePlanetKey || activeOriginPlanetKeys.length < 2) return;
    const idx = activeOriginPlanetKeys.indexOf(activePlanetKey);
    if (idx < 0) return;
    const nextKey = activeOriginPlanetKeys[(idx + delta + activeOriginPlanetKeys.length) % activeOriginPlanetKeys.length];
    openPlanet(nextKey);
  };

  const formatNodeLabel = useCallback(
    (node: PlanetMapNode3D, planetLabel: string) => {
      if (node.kind === 'junction' && node.targetPlanetKey) {
        const target = STAR_CHART_PLANET_BY_KEY.get(node.targetPlanetKey);
        const targetName = target ? (en ? target.en : target.zh) : node.nameRaw;
        return en ? `TO ${targetName}` : `前往 ${targetName}`;
      }
      const translated = locationName(node.nameRaw);
      const prefix = `${planetLabel}/`;
      const short = translated.startsWith(prefix) ? translated.slice(prefix.length) : translated;
      const slash = short.indexOf('/');
      return slash > 0 ? short.slice(slash + 1) : short;
    },
    [en, locationName],
  );

  const pushStopsToTodoHud = async (targetStops: readonly WorkflowStopNode[]) => {
    const activeStops = targetStops.filter(s => !s.allChecked);
    if (!activeStops.length || pushingTodo) return;
    setPushingTodo(true);
    try {
      const existing = await loadTodos(scope);
      const next = [...existing];
      let addedCount = 0;
      for (const stop of activeStops) {
        const routineKey = `farm-route:${stop.stationKey}`;
        const uncompletedItems = stop.itemIds
          .map(id => needByItemId.get(id))
          .filter((n): n is WorkflowNeedNode => Boolean(n && !n.checked));
        if (!uncompletedItems.length) continue;
        const stopName = en
          ? stop.nameEn
          : stop.kind === 'activity'
            ? locationName(stop.nameEn)
            : stop.nameZh;
        const topNodes = stop.missions
          .slice(0, 2)
          .map(m => (m.isPlanetPool ? L('星球资源', 'Resources') : locationName(m.nodeRaw).split('/').at(-1) || m.nodeRaw))
          .join(' / ');
        const title = `${stopName} · ${topNodes} (${uncompletedItems.length})`;
        const notes = uncompletedItems
          .map(n => `${displayName(n.itemId)} ×${n.missing}`)
          .join(en ? ', ' : '、');
        const idx = next.findIndex(t => t.routineKey === routineKey);
        if (idx >= 0) {
          next[idx] = {
            ...next[idx],
            title,
            notes,
            target: uncompletedItems.length,
            completed: false,
            updatedAt: new Date().toISOString(),
          };
        } else {
          next.unshift(
            createTodoItem({
              title,
              notes,
              category: 'farming',
              target: uncompletedItems.length,
              routineKey,
              source: 'user',
              trigger: { kind: 'always' },
            }),
          );
        }
        addedCount += 1;
      }
      await saveTodos(scope, next);
      showSuccessToast(
        L(`已同步 ${addedCount} 个刷取站点到待办 HUD`, `Synced ${addedCount} farming stops to Todo HUD`),
      );
    } catch (e) {
      showErrorToast(e instanceof Error ? e.message : String(e));
    } finally {
      setPushingTodo(false);
    }
  };

  const artFor = (id: string, fallbackGoalId?: string) => {
    const item = allItems.get(id);
    if (fallbackGoalId && item && GENERIC_PART_ART.test(item.imageUrl ?? '')) {
      const parent = allItems.get(fallbackGoalId);
      if (parent) return <Artwork item={parent} />;
    }
    return <Artwork item={item?.mod?.wikiaThumbnail ? { ...item, image: item.mod.wikiaThumbnail } : item} />;
  };

  const clampHoverPos = useCallback((clientX: number, clientY: number, cardW = 246, cardH = 148) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 20, y: 80 };
    const relX = clientX - rect.left;
    const relY = clientY - rect.top;
    const x = relX + 20 + cardW > rect.width ? Math.max(12, relX - cardW - 18) : Math.max(12, relX + 20);
    const y = Math.max(52, Math.min(rect.height - cardH - 14, relY - 22));
    return { x, y };
  }, []);

  const handleHoverPlanet = useCallback(
    (key: string | null, clientX: number, clientY: number) => {
      if (!key) {
        setHoverPlanet(null);
        return;
      }
      const pos = clampHoverPos(clientX, clientY, 332, 276);
      setHoverPlanet({ key, x: pos.x, y: pos.y });
    },
    [clampHoverPos],
  );

  const handleHoverNode = useCallback(
    (node: PlanetMapNode3D | null, clientX: number, clientY: number) => {
      if (!node) {
        setHoverNode(null);
        return;
      }
      const isJunction = node.kind === 'junction';
      const cardW = isJunction ? 196 : 332;
      const cardH = isJunction ? 46 : node.active ? 316 : 226;
      const pos = clampHoverPos(clientX, clientY, cardW, cardH);
      setHoverNode({ node, x: pos.x, y: pos.y });
    },
    [clampHoverPos],
  );

  const inspectedItemIds = useMemo(() => {
    if (!activePlanetKey) return [];
    if (selectedPlanetNode?.active) return selectedPlanetNode.itemIds;
    if (rightDrawer === 'planet-resources' && planetNodeMap) return planetNodeMap.planetPoolItemIds;
    return [];
  }, [activePlanetKey, selectedPlanetNode, rightDrawer, planetNodeMap]);

  const inspectedNeeds = useMemo(
    () =>
      inspectedItemIds
        .map(id => needByItemId.get(id))
        .filter((n): n is WorkflowNeedNode => Boolean(n))
        .filter(n => !focusedGoalId || n.usedByGoalIds.includes(focusedGoalId)),
    [inspectedItemIds, needByItemId, focusedGoalId],
  );

  const rightDrawerStops = useMemo(() => {
    if (rightDrawer === 'prep') return prepStops;
    if (rightDrawer === 'special') return specialStops;
    if (rightDrawer === 'Duviri' || rightDrawer === 'Veil' || rightDrawer === 'Hollvania') {
      return externalRealmStops[rightDrawer];
    }
    return [];
  }, [rightDrawer, prepStops, specialStops, externalRealmStops]);

  const specialCount = specialStops.reduce((sum, s) => sum + s.itemIds.length, 0);
  const planetPoolCount = planetNodeMap?.planetPoolItemIds.length ?? 0;

  // Shared Target Pool Catalog Body (reused in both Workflow sidebar & 3D Star Chart floating drawer)
  const renderCatalogBody = () => (
    <>
      <div className="fwSideSearch">
        <SearchInput
          className="fwSearchInput"
          value={pickerSearch}
          onChange={setPickerSearch}
          placeholder={L('搜索战甲 / 武器 / MOD / 材料', 'Search frames, weapons, mods')}
          ariaLabel={L('搜索目标', 'Search targets')}
          clearLabel={L('清空', 'Clear')}
        />
      </div>

      <div className="fwCatTabs" role="tablist">
        {FILTER_TABS.map(tab => {
          const label = en ? tab.en : tab.zh;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              title={label}
              aria-label={label}
              aria-selected={!selectedOnly && filterTab === tab.id}
              onClick={() => {
                setSelectedOnly(false);
                setFilterTab(tab.id);
              }}
            >
              <img src={tab.icon} alt="" />
            </button>
          );
        })}
      </div>

      <div className="fwSideFilters">
        <label className="fwCheckToggle">
          <input
            type="checkbox"
            checked={unownedOnly}
            onChange={e => setUnownedOnly(e.target.checked)}
          />
          <span className="fwCheckBox" aria-hidden="true" />
          <span>{L('仅未拥有', 'Unowned')}</span>
        </label>
        <button
          type="button"
          className={'fwSelectedToggle' + (selectedOnly ? ' is-active' : '')}
          onClick={() => setSelectedOnly(v => !v)}
        >
          {L('已选', 'Picked')} <b>{state.selectedIds.length}</b>
        </button>
      </div>

      <div className="fwCatalogList">
        {loadingExtra && !workflowCatalog.length && (
          <div className="fwSideEmpty">{L('加载中…', 'Loading…')}</div>
        )}
        {!loadingExtra && filteredCatalog.length === 0 && (
          <div className="fwSideEmpty">{L('无匹配项', 'No matches')}</div>
        )}
        {filteredCatalog.slice(0, pickerLimit).map(entry => {
          const checked = selectedSet.has(entry.id);
          const statusTag = entry.mastered
            ? L('满级', 'MR')
            : entry.pending
              ? L('在造', 'Bld')
              : entry.owned
                ? entry.craftable
                  ? L('已有', 'Own')
                  : compactNumber(entry.ownedCount ?? 0)
                : entry.known
                  ? L('未有', '0')
                  : '';
          return (
            <button
              key={entry.id}
              type="button"
              className={'fwCatalogRow' + (checked ? ' is-checked' : '')}
              onClick={() => toggleSelect(entry.id)}
            >
              <span className={'fwCheckBox' + (checked ? ' is-checked' : '')} aria-hidden="true" />
              <span className="fwRowThumb">{artFor(entry.id)}</span>
              <span className="fwRowName" title={displayName(entry.id)}>
                {displayName(entry.id)}
              </span>
              {statusTag && (
                <span
                  className={
                    'fwRowStatus' +
                    (entry.owned || entry.mastered
                      ? ' is-owned'
                      : entry.pending
                        ? ' is-pending'
                        : ' is-missing')
                  }
                >
                  {statusTag}
                </span>
              )}
            </button>
          );
        })}
        {filteredCatalog.length > pickerLimit && (
          <button
            type="button"
            className="fwLoadMore"
            onClick={() => setPickerLimit(n => n + 80)}
          >
            {L(`展开更多 (${filteredCatalog.length - pickerLimit})`, `More (${filteredCatalog.length - pickerLimit})`)}
          </button>
        )}
      </div>
    </>
  );

  // MODE 1: WORKFLOW PIPELINE VIEW (Default)
  if (state.viewMode === 'workflow') {
    return (
      <section className="fwWorkspace is-workflow">
        <div className="wfTopbar">
          <div className="wfTopGroup">
            <div className="wfModeSwitch" role="group" aria-label={L('视图切换', 'View mode')}>
              <button
                type="button"
                aria-pressed={true}
                onClick={() => setViewMode('workflow')}
              >
                {L('工作流', 'Workflow')}
              </button>
              <button
                type="button"
                aria-pressed={false}
                onClick={() => setViewMode('starchart')}
              >
                {L('3D 星图', '3D Chart')}
              </button>
            </div>
            <span className="wfDivider" aria-hidden="true" />
            <button
              type="button"
              className={'wfToolBtn' + (workflowSidebarOpen ? ' is-active' : '')}
              onClick={() => setWorkflowSidebarOpen(v => !v)}
            >
              <img src="/reference/ui/book.png" alt="" />
              <span>{L('目标池', 'Targets')}</span>
              <em>{state.selectedIds.length}</em>
            </button>
            <button
              ref={filterTriggerRef}
              type="button"
              className={
                'wfToolBtn' +
                (filterMenuOpen || activeFilterCount > 0 ? ' is-active' : '')
              }
              aria-expanded={filterMenuOpen}
              aria-haspopup="dialog"
              onClick={() => setFilterMenuOpen(v => !v)}
            >
              <img src="/reference/ui/filter.png" alt="" />
              <span>{L('筛选', 'Filters')}</span>
              {activeFilterCount > 0 && <em>{activeFilterCount}</em>}
            </button>
            {favoriteCount > 0 && (
              <button
                type="button"
                className="wfToolBtn"
                onClick={() => applyPreset('favorites')}
              >
                <img src="/reference/ui/star2.png" alt="" />
                <span>{L('导入收藏', 'Favorites')}</span>
                <em>{favoriteCount}</em>
              </button>
            )}
            {state.selectedIds.length > 0 && (
              <button type="button" className="wfToolBtn is-muted" onClick={clearSelection}>
                <span>{L('清空', 'Clear')}</span>
              </button>
            )}
          </div>

          <div className="wfTopGroup">
            <div className="wfSegSwitch" role="group" aria-label={L('缺口筛选', 'Need filter')}>
              {(
                [
                  ['hide-common', L('关键', 'Key')],
                  ['blueprints', L('蓝图', 'BPs')],
                  ['all', L('全部', 'All')],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={state.needFilter === mode}
                  onClick={() => commitState(prev => ({ ...prev, needFilter: mode }))}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="wfTelemetry">
              <span>
                {L('站点', 'Stops')} <b>{allActiveStops.length}</b>
              </span>
              <span>
                {L('缺口', 'Left')} <b>{remainingNeedsCount}</b>
              </span>
              {workflow.creditsNeeded > 0 && (
                <span className="scCreditsInline">
                  <img src="/reference/ui/credits.png" alt="" />
                  <b>{compactNumber(workflow.creditsNeeded)}</b>
                </span>
              )}
              {!workflow.inventoryKnown && (
                <span
                  className="fwSyncDot"
                  title={L('未同步库存（显示全量需求）', 'Inventory unsynced (showing full requirements)')}
                />
              )}
            </div>
            <button
              type="button"
              className="wfIconBtn"
              disabled={past.length === 0}
              title={L('撤销 (Ctrl+Z)', 'Undo (Ctrl+Z)')}
              aria-label={L('撤销', 'Undo')}
              onClick={undo}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 14 4 9l5-5" />
                <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
              </svg>
            </button>
            <button
              type="button"
              className="wfIconBtn"
              disabled={future.length === 0}
              title={L('重做 (Ctrl+Y)', 'Redo (Ctrl+Y)')}
              aria-label={L('重做', 'Redo')}
              onClick={redo}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m15 14 5-5-5-5" />
                <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
              </svg>
            </button>
            <button
              type="button"
              className="wfToolBtn is-primary"
              disabled={pushingTodo || allActiveStops.every(s => s.allChecked)}
              onClick={() => void pushStopsToTodoHud(allActiveStops)}
            >
              <img src="/reference/ui/notification.png" alt="" />
              <span>{L('同步 HUD', 'To HUD')}</span>
            </button>
          </div>
        </div>

        <AnimatePresence>
          {filterMenuOpen && (
            <m.div
              ref={filterMenuRef}
              key="wf-filter-popover"
              className="wfFilterPopover"
              role="dialog"
              aria-label={L('刷取路线筛选', 'Farm route filters')}
              {...popoverMotionProps(motionState, 'bottom')}
            >
              <div className="wfFilterGroup">
                <span className="wfFilterGroupLabel">{L('缺口范围', 'Need Scope')}</span>
                <div className="wfFilterChips">
                  {(
                    [
                      ['hide-common', L('关键掉落', 'Key drops')],
                      ['blueprints', L('仅蓝图', 'Blueprints only')],
                      ['all', L('全部（含常规材料）', 'All (with materials)')],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      className={'wfFilterChip' + (state.needFilter === mode ? ' is-selected' : '')}
                      onClick={() => commitState(prev => ({ ...prev, needFilter: mode }))}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="wfFilterGroup">
                <span className="wfFilterGroupLabel">{L('获取渠道', 'Source Channel')}</span>
                <div className="wfFilterChips">
                  {(
                    [
                      ['all', L('全部渠道', 'All sources')],
                      ['planet', L('星图任务', 'Star Chart')],
                      ['live', L('实时事件 / 裂缝 / 重生', 'Live / Fissures / Aya')],
                      ['prep', L('商城 / 道场 / 商店', 'Market / Dojo / Vendors')],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      className={'wfFilterChip' + (sourceFilter === mode ? ' is-selected' : '')}
                      onClick={() => setSourceFilter(mode)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="wfFilterGroup">
                <span className="wfFilterGroupLabel">{L('显示选项', 'Display')}</span>
                <div className="wfFilterToggles">
                  <label className="fwCheckToggle">
                    <input
                      type="checkbox"
                      checked={hideChecked}
                      onChange={e => setHideChecked(e.target.checked)}
                    />
                    <span className="fwCheckBox" aria-hidden="true" />
                    <span>{L('隐藏已完成项', 'Hide completed')}</span>
                  </label>
                  <label className="fwCheckToggle">
                    <input
                      type="checkbox"
                      checked={hideVaulted}
                      onChange={e => setHideVaulted(e.target.checked)}
                    />
                    <span className="fwCheckBox" aria-hidden="true" />
                    <span>{L('隐藏已入库 Prime', 'Hide vaulted Primes')}</span>
                  </label>
                </div>
              </div>

              {activeFilterCount > 0 && (
                <div className="wfFilterFooter">
                  <button
                    type="button"
                    className="wfResetInlineBtn"
                    onClick={() => {
                      resetWorkflowFilters();
                      setFilterMenuOpen(false);
                    }}
                  >
                    {L('重置筛选', 'Reset filters')}
                  </button>
                </div>
              )}
            </m.div>
          )}
        </AnimatePresence>

        {(sourceFilter !== 'all' || hideChecked || hideVaulted || state.needFilter !== 'hide-common') && (
          <div className="wfActiveFiltersBar">
            {state.needFilter !== 'hide-common' && (
              <button
                type="button"
                className="wfActivePill"
                onClick={() =>
                  commitState(prev =>
                    prev.needFilter === 'hide-common' ? prev : { ...prev, needFilter: 'hide-common' },
                  )
                }
              >
                <span>
                  {state.needFilter === 'blueprints'
                    ? L('缺口范围: 仅蓝图', 'Scope: Blueprints only')
                    : L('缺口范围: 全部（含常规材料）', 'Scope: All (with materials)')}
                </span>
                <img src="/reference/ui/close.png" alt="" />
              </button>
            )}
            {sourceFilter !== 'all' && (
              <button
                type="button"
                className="wfActivePill"
                onClick={() => setSourceFilter('all')}
              >
                <span>
                  {sourceFilter === 'planet'
                    ? L('渠道: 星图任务', 'Source: Star Chart')
                    : sourceFilter === 'live'
                      ? L('渠道: 实时事件', 'Source: Live Events')
                      : L('渠道: 商城与商店', 'Source: Vendors & Dojo')}
                </span>
                <img src="/reference/ui/close.png" alt="" />
              </button>
            )}
            {hideChecked && (
              <button
                type="button"
                className="wfActivePill"
                onClick={() => setHideChecked(false)}
              >
                <span>{L('隐藏已完成', 'Hide completed')}</span>
                <img src="/reference/ui/close.png" alt="" />
              </button>
            )}
            {hideVaulted && (
              <button
                type="button"
                className="wfActivePill"
                onClick={() => setHideVaulted(false)}
              >
                <span>{L('隐藏已入库', 'Hide vaulted')}</span>
                <img src="/reference/ui/close.png" alt="" />
              </button>
            )}
            <button type="button" className="wfActiveClear" onClick={resetWorkflowFilters}>
              {L('清除筛选', 'Clear filters')}
            </button>
          </div>
        )}

        <div className="wfBody">
          {workflowSidebarOpen && <div className="wfSidebar">{renderCatalogBody()}</div>}
          <FarmWorkflowView
            en={en}
            workflow={workflow}
            needByItemId={needByItemId}
            focusedGoalId={focusedGoalId}
            sourceFilter={sourceFilter}
            hideChecked={hideChecked}
            hideVaulted={hideVaulted}
            pushingTodo={pushingTodo}
            displayName={displayName}
            locationName={locationName}
            artFor={artFor}
            onFocusGoal={setFocusedGoalId}
            onRemoveGoal={toggleSelect}
            onToggleChecked={toggleCheckedItem}
            onToggleStopComplete={toggleStopComplete}
            onSetSourceOverride={setSourceOverride}
            onMoveStop={moveStopOrder}
            onPushStopsToHud={stops => void pushStopsToTodoHud(stops)}
            onJumpToPlanet3D={jumpToPlanet3D}
            onShowAllMaterials={() => commitState(prev => ({ ...prev, needFilter: 'all' }))}
            onResetFilters={resetWorkflowFilters}
          />
        </div>
      </section>
    );
  }

  // MODE 2: FULL-BLEED 3D THREE.JS WARFRAME STAR CHART NAVIGATION
  return (
    <section ref={stageRef} className="fwWorkspace scFullBleed">
      <StarChart3DCanvas
        en={en}
        reducedMotion={motion.reduced}
        activePlanetKey={activePlanetKey}
        selectedNodeId={selectedNodeId}
        inspectorPinned={inspectorPinned}
        planetNodeMap={planetNodeMap}
        planetBadges={planetBadges}
        onSelectPlanet={openPlanet}
        onExitPlanet={exitPlanet}
        onHoverPlanet={handleHoverPlanet}
        onSelectNode={id => {
          setSelectedNodeId(id);
          if (id) setRightDrawer(null);
        }}
        onHoverNode={handleHoverNode}
        formatNodeLabel={formatNodeLabel}
        zoomCommandRef={zoomCommandRef}
      />

      {/* TOP-LEFT FLOATING WARFRAME SQUAD / GOAL BAR + MODE SWITCH */}
      <div className="scHudTopLeft">
        <div className="scFilterSeg" role="group" aria-label={L('视图切换', 'View mode')}>
          <button type="button" aria-pressed={false} onClick={() => setViewMode('workflow')}>
            {L('工作流', 'FLOW')}
          </button>
          <button type="button" aria-pressed={true} onClick={() => setViewMode('starchart')}>
            {L('3D 星图', '3D')}
          </button>
        </div>

        {!activePlanetDef ? (
          <>
            <button
              type="button"
              className={'scWfBtn' + (starChartPickerOpen ? ' is-active' : '')}
              onClick={() => setStarChartPickerOpen(v => !v)}
            >
              <img src="/reference/ui/filter.png" alt="" />
              <span>{L('目标池', 'TARGETS')}</span>
              <em>{state.selectedIds.length}</em>
            </button>

            {workflow.goals.length > 0 && (
              <div className="scSquadBar" role="list">
                {workflow.goals.map(goal => {
                  const focused = focusedGoalId === goal.itemId;
                  const ratio = goal.totalParts > 0 ? Math.min(1, goal.readyParts / goal.totalParts) : 0;
                  return (
                    <button
                      key={goal.id}
                      type="button"
                      className={'scSquadTile' + (focused ? ' is-focused' : '') + (goal.done ? ' is-done' : '')}
                      title={`${displayName(goal.itemId)} (${
                        goal.waiting
                          ? L('锻造中', 'Crafting')
                          : goal.done
                            ? L('已齐备', 'Ready')
                            : goal.missingNeedIds.length === 0 && goal.hiddenMissingCount > 0
                              ? L(`仅缺常见资源 (${goal.hiddenMissingCount})`, `Common mats only (${goal.hiddenMissingCount})`)
                              : `${L('缺', 'Need')} ${goal.missingNeedIds.length}`
                      })`}
                      onClick={() => setFocusedGoalId(curr => (curr === goal.itemId ? null : goal.itemId))}
                    >
                      <span className="scSquadThumb">{artFor(goal.itemId)}</span>
                      <span className="scSquadProg">
                        <i style={{ transform: `scaleX(${ratio})` }} />
                      </span>
                    </button>
                  );
                })}
                {focusedGoalId && (
                  <button
                    type="button"
                    className="scWfIconBtn"
                    title={L('取消目标聚焦', 'Clear goal filter')}
                    onClick={() => setFocusedGoalId(null)}
                  >
                    <img src="/reference/ui/close.png" alt="" width="10" height="10" />
                  </button>
                )}
              </div>
            )}

            {(past.length > 0 || future.length > 0) && (
              <div className="scUndoGroup">
                <button
                  type="button"
                  className="scWfIconBtn"
                  disabled={past.length === 0}
                  title={L('撤销 (Ctrl+Z)', 'Undo (Ctrl+Z)')}
                  aria-label={L('撤销', 'Undo')}
                  onClick={undo}
                >
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M9 14 4 9l5-5" />
                    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="scWfIconBtn"
                  disabled={future.length === 0}
                  title={L('重做 (Ctrl+Y)', 'Redo (Ctrl+Y)')}
                  aria-label={L('重做', 'Redo')}
                  onClick={redo}
                >
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m15 14 5-5-5-5" />
                    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
                  </svg>
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="scPlanetHudBar">
            <button type="button" className="scWfBtn" onClick={exitPlanet}>
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" />
              </svg>
              <span>{L('始源星系', 'ORIGIN SYSTEM')}</span>
            </button>
            <div className="scPlanetCrumb">
              <strong>{en ? activePlanetDef.en.toUpperCase() : activePlanetDef.zh}</strong>
              {activePlanetBadge && (
                <span className="scProgressTag">
                  {activePlanetBadge.total - activePlanetBadge.remaining}/{activePlanetBadge.total}
                </span>
              )}
            </div>
            {activeOriginPlanetKeys.length > 1 && activePlanetBadge && (
              <div className="scStepArrows">
                <button
                  type="button"
                  className="scWfIconBtn"
                  title={L('上一颗目标星', 'Previous planet')}
                  aria-label={L('上一颗目标星', 'Previous planet')}
                  onClick={() => stepActivePlanet(-1)}
                >
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M15 18l-6-6 6-6" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="scWfIconBtn"
                  title={L('下一颗目标星', 'Next planet')}
                  aria-label={L('下一颗目标星', 'Next planet')}
                  onClick={() => stepActivePlanet(1)}
                >
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M9 18l6-6-6-6" />
                  </svg>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* TOP-RIGHT WARFRAME WORLD-STATE GOLD BAR + ILLUSTRATED REALM BANNER CARDS */}
      <div className="scHudTopRight">
        <div className="scWfWorldBar">
          <div className="scWfBarGroup" role="group" aria-label={L('缺口筛选', 'Need filter')}>
            {(
              [
                ['hide-common', L('关键', 'KEY')],
                ['blueprints', L('蓝图', 'BP')],
                ['all', L('全部', 'ALL')],
              ] as const
            ).map(([mode, label]) => (
              <button
                key={mode}
                type="button"
                className="scWfBarSegBtn"
                aria-pressed={state.needFilter === mode}
                onClick={() => commitState(prev => ({ ...prev, needFilter: mode }))}
              >
                {label}
              </button>
            ))}
          </div>

          {!activePlanetDef && prepStops.length > 0 && (
            <button
              type="button"
              className={
                'scWfBarCell' +
                (rightDrawer === 'prep' ? ' is-active' : '') +
                (prepRemainingCount === 0 ? ' is-done' : '')
              }
              title={L('非掉落获取（商城总图 / 道场 / 集团 / 任务）', 'Non-Drop Sources (Market BP / Dojo / Vendors / Quests)')}
              onClick={() => setRightDrawer(curr => (curr === 'prep' ? null : 'prep'))}
            >
              <img src="/reference/ui/market.png" alt="" />
              <span>{L('非掉落', 'SOURCES')}</span>
              <b>{prepRemainingCount}</b>
            </button>
          )}

          {!activePlanetDef && specialCount > 0 && (() => {
            const hasAya = specialStops.some(s => s.kind === 'resurgence');
            return (
              <button
                type="button"
                className={'scWfBarCell' + (rightDrawer === 'special' ? ' is-active' : '')}
                title={L('遗物 / 阿耶重生 / 入库', 'Relics / Aya / Vaulted')}
                onClick={() => setRightDrawer(curr => (curr === 'special' ? null : 'special'))}
              >
                <img src={hasAya ? '/reference/ui/aya.webp' : '/reference/ui/prime.png'} alt="" />
                <span>{hasAya ? L('遗物 / 阿耶', 'RELICS · AYA') : L('遗物', 'RELICS')}</span>
                <b>{specialCount}</b>
              </button>
            );
          })()}

          {!activePlanetDef && (() => {
            const hexRealm = STAR_CHART_EXTERNAL_REALMS.find(r => r.key === 'Hollvania');
            if (!hexRealm) return null;
            const hexCount = externalRealmStops.Hollvania.reduce(
              (sum, s) => sum + (s.itemIds.length - s.checkedCount),
              0,
            );
            return (
              <button
                type="button"
                className={'scWfBarCell' + (rightDrawer === 'Hollvania' ? ' is-active' : '')}
                title={en ? hexRealm.en : hexRealm.zh}
                onClick={() => setRightDrawer(curr => (curr === 'Hollvania' ? null : 'Hollvania'))}
              >
                <img src={hexRealm.iconUrl} alt="" />
                <span>1999</span>
                {hexCount > 0 && <b>{hexCount}</b>}
              </button>
            );
          })()}

          <button
            type="button"
            className="scWfBarCell is-sync"
            disabled={pushingTodo || allActiveStops.every(s => s.allChecked)}
            onClick={() => void pushStopsToTodoHud(allActiveStops)}
          >
            <img src="/reference/ui/notification.png" alt="" />
            <span>{L('同步 HUD', 'SYNC HUD')}</span>
          </button>
        </div>

        {!activePlanetDef && (
          <div className="scRealmCardStrip" role="group" aria-label={L('外部星域切换', 'External realms')}>
            {STAR_CHART_EXTERNAL_REALMS.filter(r => r.key === 'Duviri' || r.key === 'Veil').map(realm => {
              const stops = externalRealmStops[realm.key];
              const count = stops.reduce((sum, s) => sum + (s.itemIds.length - s.checkedCount), 0);
              const active = rightDrawer === realm.key;
              const isDuviri = realm.key === 'Duviri';
              const artUrl = isDuviri ? duviriState.profile.buttonArtUrl : realm.cardArtUrl;
              const title = isDuviri
                ? `${en ? realm.en : realm.zh} · ${en ? duviriState.profile.en : duviriState.profile.zh}`
                : en
                  ? realm.en
                  : realm.zh;
              return (
                <button
                  key={realm.key}
                  type="button"
                  data-duviri-mood={isDuviri ? duviriState.profile.key : undefined}
                  className={
                    'scRealmBannerCard' +
                    (active ? ' is-active' : '') +
                    (count > 0 ? ' has-drops' : '')
                  }
                  title={title}
                  aria-label={title}
                  aria-pressed={active}
                  onMouseEnter={isDuviri ? () => setHoverDuviri(true) : undefined}
                  onMouseLeave={isDuviri ? () => setHoverDuviri(false) : undefined}
                  onClick={() => {
                    if (isDuviri) setHoverDuviri(false);
                    setRightDrawer(curr => (curr === realm.key ? null : realm.key));
                  }}
                >
                  <img src={artUrl} alt="" className="scRealmCardArt" />
                  {count > 0 && <b className="scRealmCardCount">{count}</b>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* FLOATING ON-DEMAND LEFT TARGET PICKER DRAWER (3D Star Chart mode) */}
      <AnimatePresence>
        {starChartPickerOpen && (
          <m.div
            className="scTargetDrawer"
            initial={motion.reduced ? { opacity: 0 } : { opacity: 0, x: -24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={motion.reduced ? { opacity: 0 } : { opacity: 0, x: -24 }}
            transition={{ duration: motion.reduced ? 0.08 : 0.2, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="scDrawerHead">
              <strong>{L('规划目标池', 'Target Pool')}</strong>
              <button
                type="button"
                className="scWfIconBtn"
                aria-label={L('关闭', 'Close')}
                onClick={() => setStarChartPickerOpen(false)}
              >
                <img src="/reference/ui/close.png" alt="" width="10" height="10" />
              </button>
            </div>
            <div className="scDrawerPresetBar">
              <div className="scPresetRow">
                {favoriteCount > 0 && (
                  <button
                    type="button"
                    className="scMiniPreset"
                    title={L('导入收藏', 'Load favorites')}
                    onClick={() => applyPreset('favorites')}
                  >
                    <img src="/reference/ui/star2.png" alt="" />
                    <span>{L('收藏', 'Fav')}</span>
                  </button>
                )}
                {state.selectedIds.length > 0 && (
                  <button type="button" className="scMiniPreset is-muted" onClick={clearSelection}>
                    {L('清空', 'Clr')}
                  </button>
                )}
              </div>
            </div>
            {renderCatalogBody()}
          </m.div>
        )}
      </AnimatePresence>

      {/* FLOATING WARFRAME DUVIRI MOOD SPIRAL POPUP CARD */}
      {!activePlanetDef && hoverDuviri && rightDrawer !== 'Duviri' && (() => {
        const { profile, nextProfile, remainingMs, kullervoGate, archarborGate } = duviriState;
        const duviriGoalIds = [...new Set(externalRealmStops.Duviri.flatMap(s => s.goalIds))];
        const kNext = duviriMoodProfile(kullervoGate.nextOpenMood);
        const aNext = duviriMoodProfile(archarborGate.nextOpenMood);
        return (
          <div className="scWfMissionPopup is-duviri-hover">
            <div className="scWfPopupBanner">
              <img src={profile.bannerUrl} alt="" className="scWfPopupBannerImg" />
              <div className="scWfPopupBannerScrim" />
              <div className="scWfPopupBannerBar">
                <strong className="scWfPopupTitle">
                  {en ? `DUVIRI · ${profile.en.toUpperCase()}` : `双衍王境 · ${profile.zh}`}
                </strong>
                <span className="scDuviriTimerChip">{formatSpiralDuration(remainingMs, en)}</span>
              </div>
            </div>

            <div className="scWfPopupBody">
              <div className="scWfPopupMissionLine">
                <strong>
                  {en
                    ? `${profile.courtierEn} · Next: ${nextProfile.en}`
                    : `${profile.courtierZh} · 下个心旋：${nextProfile.zh}`}
                </strong>
                <img
                  src={profile.damageIcon.iconUrl}
                  alt={en ? profile.damageIcon.en : profile.damageIcon.zh}
                  className="scDuviriMoodDmgIcon"
                />
              </div>

              <div className="scDuviriGateList">
                <div className="scDuviriGateRow">
                  <span>{L('库勒沃的牢房 · 库勒沃 / 锐铁', "Kullervo's Hold · Kullervo / Rauta")}</span>
                  <em className={kullervoGate.availableNow ? 'is-open' : 'is-locked'}>
                    {kullervoGate.availableNow
                      ? L('开放', 'OPEN')
                      : `${formatSpiralDuration(kullervoGate.waitMs, en)} · ${en ? kNext.en : kNext.zh}`}
                  </em>
                </div>
                <div className="scDuviriGateRow">
                  <span>{L('阿克港 · 遂心 / 奥理刻珠', 'Archarbor · Cinta / Enigma')}</span>
                  <em className={archarborGate.availableNow ? 'is-open' : 'is-locked'}>
                    {archarborGate.availableNow
                      ? L('开放', 'OPEN')
                      : `${formatSpiralDuration(archarborGate.waitMs, en)} · ${en ? aNext.en : aNext.zh}`}
                  </em>
                </div>
              </div>

              {duviriGoalIds.length > 0 && (
                <div className="scWfPopupDrops">
                  <div className="scTipGoals">
                    {duviriGoalIds.slice(0, 4).map(gid => (
                      <span key={gid} className="scTipGoalChip">
                        <span className="scTipThumb">{artFor(gid)}</span>
                        <span>{displayName(gid)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* FLOATING WARFRAME PLANET OVERVIEW POPUP CARD */}
      {!activePlanetDef && hoverPlanet && (() => {
        const def = STAR_CHART_PLANET_BY_KEY.get(hoverPlanet.key);
        if (!def) return null;
        const stops = stopsByOriginPlanet.get(def.key) ?? [];
        const badge = planetBadges.get(def.key);
        const goalIds = [...new Set(stops.flatMap(s => s.goalIds))];
        const profile = factionVisualProfile(undefined, def.key);
        const lvlRange = planetLevelRange(def.key, extra.worldNodes);
        const levelText = lvlRange
          ? lvlRange.minLevel === lvlRange.maxLevel
            ? `${lvlRange.minLevel}`
            : `${lvlRange.minLevel}-${lvlRange.maxLevel}`
          : '';
        return (
          <div
            className="scWfMissionPopup is-planet"
            style={{ transform: `translate3d(${hoverPlanet.x}px, ${hoverPlanet.y}px, 0)` }}
          >
            <div className="scWfPopupBanner">
              <img src={profile.bannerUrl} alt="" className="scWfPopupBannerImg" />
              <div className="scWfPopupBannerScrim" />
              <div className="scWfPopupBannerBar">
                <strong className="scWfPopupTitle">{en ? def.en.toUpperCase() : def.zh}</strong>
                <img
                  src={profile.emblemUrl}
                  alt={profile.factionLabel}
                  className="scWfPopupFactionEmblem"
                />
              </div>
            </div>

            <div className="scWfPopupBody">
              <div className="scWfPopupMissionLine">
                <strong>{L('始源星系 · 星球节点', 'Origin System · Planet')}</strong>
                {badge && (
                  <span className={'scWfPopupTargetBadge' + (badge.allChecked ? ' is-done' : '')}>
                    {badge.allChecked
                      ? L('已完成', 'CLEARED')
                      : `${badge.remaining} ${L('项待刷', 'TARGETS')}`}
                  </span>
                )}
              </div>

              <div className="scWfPopupFactionLine">
                <span>{profile.factionLabel}</span>
                {levelText && <b>{levelText}</b>}
              </div>

              <div className="scWfPopupDamageLine">
                <span>{L('推荐使用的伤害', 'Recommended Damage')}</span>
                <div className="scWfPopupDamageIcons">
                  {profile.recommendedDamage.map(dmg => (
                    <img
                      key={dmg.key}
                      src={dmg.iconUrl}
                      alt={en ? dmg.en : dmg.zh}
                      title={en ? dmg.en : dmg.zh}
                    />
                  ))}
                </div>
              </div>

              {goalIds.length > 0 && (
                <div className="scWfPopupDrops">
                  <div className="scTipGoals">
                    {goalIds.slice(0, 4).map(gid => (
                      <span key={gid} className="scTipGoalChip">
                        <span className="scTipThumb">{artFor(gid)}</span>
                        <span>{displayName(gid)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {activePlanetDef && hoverNode && (() => {
        const node = hoverNode.node;
        const pName = en ? activePlanetDef.en : activePlanetDef.zh;

        // Authentic Warframe Junction Hover Bar ([mouse-icon 接合点信息])
        if (node.kind === 'junction') {
          const targetDef = node.targetPlanetKey ? STAR_CHART_PLANET_BY_KEY.get(node.targetPlanetKey) : null;
          return (
            <div
              className="scJunctionTooltip"
              style={{ transform: `translate3d(${hoverNode.x}px, ${hoverNode.y}px, 0)` }}
            >
              <svg viewBox="0 0 16 22" width="14" height="19" className="scJunctionMouseIcon" aria-hidden="true">
                <rect x="1.2" y="1.2" width="13.6" height="19.6" rx="6.8" fill="none" stroke="currentColor" strokeWidth="1.6" />
                <path d="M8 1.2V10H1.2V8A6.8 6.8 0 0 1 8 1.2Z" fill="currentColor" />
                <line x1="1.2" y1="10" x2="14.8" y2="10" stroke="currentColor" strokeWidth="1.4" />
                <line x1="8" y1="1.2" x2="8" y2="10" stroke="currentColor" strokeWidth="1.4" />
              </svg>
              <span className="scJunctionTipText">
                {L('接合点信息', 'JUNCTION INFO')}
                {targetDef ? ` · ${en ? targetDef.en : targetDef.zh}` : ''}
              </span>
            </div>
          );
        }

        // Authentic Warframe Mission Hover Popup Card (banner + gold title + faction emblem + mission + levels + damage icons + drops)
        const fullLabel = formatNodeLabel(node, pName);
        const nodeTitle = (fullLabel.split(' (')[0] || fullLabel).toUpperCase();
        const profile = factionVisualProfile(node.faction, activePlanetDef.key, node.tileset);
        const rawMissionType =
          node.kind === 'landscape'
            ? 'Free Roam'
            : node.missionType ||
              (node.kind === 'assassination'
                ? 'Assassination'
                : node.kind === 'relay'
                  ? 'Relay'
                  : '');
        const cleanMissionEn = (() => {
          if (!rawMissionType) return '';
          if (!rawMissionType.startsWith('MT_')) return rawMissionType;
          const mtMap: Record<string, string> = {
            MT_PVP: 'Relay',
            MT_PVPVE: 'Faceoff',
            MT_ASSASSINATION: 'Assassination',
            MT_ARENA: 'Arena',
            MT_RAILJACK: 'Skirmish',
            MT_LANDSCAPE: 'Free Roam',
            MT_OFFERING: 'Shrine Defense',
            MT_ENDLESS_CAPTURE: 'Legacyte Harvest',
            MT_ENDLESS_EXTERMINATION: 'Sanctuary Onslaught',
            MT_JUNCTION: 'Junction',
            MT_DESCENT: 'Descent',
          };
          return (
            mtMap[rawMissionType] ??
            rawMissionType
              .slice(3)
              .toLowerCase()
              .replace(/_/g, ' ')
              .replace(/\b\w/g, c => c.toUpperCase())
          );
        })();
        const missionLabel =
          node.kind === 'landscape'
            ? L('自由探索 / 赏金任务', 'Free Roam / Bounties')
            : cleanMissionEn
              ? en
                ? cleanMissionEn
                : missionLabelZh(cleanMissionEn)
              : L('星图任务', 'Mission');
        const levelText =
          typeof node.minLevel === 'number' && typeof node.maxLevel === 'number'
            ? node.minLevel === node.maxLevel
              ? `${node.minLevel}`
              : `${node.minLevel}-${node.maxLevel}`
            : '';

        return (
          <div
            className="scWfMissionPopup"
            style={{ transform: `translate3d(${hoverNode.x}px, ${hoverNode.y}px, 0)` }}
          >
            <div className="scWfPopupBanner">
              <img src={profile.bannerUrl} alt="" className="scWfPopupBannerImg" />
              <div className="scWfPopupBannerScrim" />
              <div className="scWfPopupBannerBar">
                <strong className="scWfPopupTitle">{nodeTitle}</strong>
                <img
                  src={profile.emblemUrl}
                  alt={profile.factionLabel}
                  className="scWfPopupFactionEmblem"
                />
              </div>
            </div>

            <div className="scWfPopupBody">
              <div className="scWfPopupMissionLine">
                <strong>
                  {node.liveFissure
                    ? `${fissureTierLabel(node.liveFissure.tier, en)}${en ? ' Fissure' : '裂缝'} · ${missionLabel}`
                    : missionLabel}
                </strong>
                {node.active && (
                  <span className={'scWfPopupTargetBadge' + (node.allChecked ? ' is-done' : '')}>
                    {node.allChecked
                      ? L('已完成', 'CLEARED')
                      : `${node.itemIds.length - node.checkedCount} ${L('项待刷', 'TARGETS')}`}
                  </span>
                )}
              </div>

              {node.relicNames && node.relicNames.length > 0 && (
                <div className="scWfPopupRelicStrip">
                  {node.relicNames.slice(0, 3).map(rn => (
                    <span key={rn} className="fwRelicTag">
                      <img src={relicEraIconPath(rn)} alt="" />
                      <span>{locationName(rn)}</span>
                    </span>
                  ))}
                </div>
              )}

              <div className="scWfPopupFactionLine">
                <span>{profile.factionLabel}</span>
                {levelText && <b>{levelText}</b>}
              </div>

              {profile.recommendedDamage.length > 0 && (
                <div className="scWfPopupDamageLine">
                  <span>{L('推荐使用的伤害', 'Recommended Damage')}</span>
                  <div className="scWfPopupDamageIcons">
                    {profile.recommendedDamage.map(dmg => (
                      <img
                        key={dmg.key}
                        src={dmg.iconUrl}
                        alt={en ? dmg.en : dmg.zh}
                        title={en ? dmg.en : dmg.zh}
                      />
                    ))}
                  </div>
                </div>
              )}

              {node.active && node.itemIds.length > 0 && (
                <div className="scWfPopupDrops">
                  {node.itemIds.slice(0, 4).map(id => {
                    const need = needByItemId.get(id);
                    if (!need) return null;
                    const fallbackGoal =
                      need.usedByGoalIds.length === 1 ? need.usedByGoalIds[0] : undefined;
                    return (
                      <div key={id} className={'scTipDropRow' + (need.checked ? ' is-checked' : '')}>
                        <span className="scTipThumb">{artFor(id, fallbackGoal)}</span>
                        <span className="scTipDropName">{displayName(id)}</span>
                        <em>−{compactNumber(need.missing)}</em>
                      </div>
                    );
                  })}
                  {node.itemIds.length > 4 && (
                    <div className="scTipMuted">
                      +{node.itemIds.length - 4}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* RIGHT TRANSLUCENT MISSION BRIEFING / RESOURCE DRONES / REALM DRAWER */}
      <AnimatePresence>
        {(inspectorPinned || (rightDrawer !== null && rightDrawer !== 'planet-resources')) && (
          <m.div
            className={'scBriefingDrawer' + (activePlanetDef ? ' is-planet' : '')}
            initial={motion.reduced ? { opacity: 0 } : { opacity: 0, x: 26 }}
            animate={{ opacity: 1, x: 0 }}
            exit={motion.reduced ? { opacity: 0 } : { opacity: 0, x: 26 }}
            transition={{ duration: motion.reduced ? 0.08 : 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="scDrawerHead">
              <div className="scBriefingTitle">
                {selectedPlanetNode?.active &&
                  missionIconPath(selectedPlanetNode.kind, selectedPlanetNode.nameRaw) && (
                    <img
                      src={missionIconPath(selectedPlanetNode.kind, selectedPlanetNode.nameRaw)!}
                      alt=""
                      className="scBriefingIcon"
                    />
                  )}
                <div>
                  <strong>
                    {selectedPlanetNode?.active && activePlanetDef
                      ? formatNodeLabel(selectedPlanetNode, en ? activePlanetDef.en : activePlanetDef.zh)
                      : rightDrawer === 'planet-resources' && activePlanetDef
                        ? `${en ? activePlanetDef.en : activePlanetDef.zh} · ${L('星球资源', 'Planet Resources')}`
                        : rightDrawer === 'prep'
                          ? L('非星图掉落途径', 'Non-Drop Sources')
                          : rightDrawer === 'special'
                            ? L('遗物 / 特殊来源', 'Relics / Special')
                            : rightDrawer === 'Duviri'
                              ? `${L('双衍王境', 'Duviri')} · ${en ? duviriState.profile.en : duviriState.profile.zh}`
                              : rightDrawer === 'Veil'
                                ? L('九重天 · 比邻星', 'Railjack · Proxima')
                                : L('1999 · 霍瓦尼亚', '1999 · Höllvania')}
                  </strong>
                  {rightDrawer === 'Duviri' && !inspectorPinned && (
                    <small>
                      {L(
                        `剩余 ${formatSpiralDuration(duviriState.remainingMs, false)} · 下个：${duviriState.nextProfile.zh}`,
                        `${formatSpiralDuration(duviriState.remainingMs, true)} left · Next: ${duviriState.nextProfile.en}`,
                      )}
                    </small>
                  )}
                  {selectedPlanetNode?.active && (
                    <small>
                      {[
                        selectedPlanetNode.rotations.length > 0
                          ? `${L('轮次', 'Rot')} ${selectedPlanetNode.rotations.join('/')}`
                          : '',
                        formatChance(selectedPlanetNode.bestChance),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="scWfIconBtn"
                aria-label={L('关闭', 'Close')}
                onClick={() => {
                  setSelectedNodeId(null);
                  setRightDrawer(null);
                }}
              >
                <img src="/reference/ui/close.png" alt="" width="10" height="10" />
              </button>
            </div>

            {rightDrawer === 'Duviri' && !inspectorPinned && (() => {
              const { profile, kullervoGate, archarborGate } = duviriState;
              const kNext = duviriMoodProfile(kullervoGate.nextOpenMood);
              const aNext = duviriMoodProfile(archarborGate.nextOpenMood);
              return (
                <div className="scDuviriDrawerMood">
                  <div className="scDuviriDrawerBanner">
                    <img src={profile.bannerUrl} alt="" />
                    <div className="scDuviriDrawerBannerScrim" />
                    <span className="scDuviriDrawerMoodName" style={{ color: profile.accentColor }}>
                      {en ? `${profile.en.toUpperCase()} SPIRAL` : `${profile.zh}心旋`}
                    </span>
                  </div>
                  <div className="scDuviriGateList">
                    <div className="scDuviriGateRow">
                      <span>{L('库勒沃的牢房 · 库勒沃 / 锐铁', "Kullervo's Hold · Kullervo / Rauta")}</span>
                      <em className={kullervoGate.availableNow ? 'is-open' : 'is-locked'}>
                        {kullervoGate.availableNow
                          ? L('开放', 'OPEN')
                          : `${formatSpiralDuration(kullervoGate.waitMs, en)} · ${en ? kNext.en : kNext.zh}`}
                      </em>
                    </div>
                    <div className="scDuviriGateRow">
                      <span>{L('阿克港 · 遂心 / 奥理刻珠', 'Archarbor · Cinta / Enigma')}</span>
                      <em className={archarborGate.availableNow ? 'is-open' : 'is-locked'}>
                        {archarborGate.availableNow
                          ? L('开放', 'OPEN')
                          : `${formatSpiralDuration(archarborGate.waitMs, en)} · ${en ? aNext.en : aNext.zh}`}
                      </em>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div className="scInspectorList">
              {inspectorPinned ? (
                inspectedNeeds.length === 0 ? (
                  <div className="fwSideEmpty">{L('暂无待刷项', 'No drops')}</div>
                ) : (
                  inspectedNeeds.map(need => {
                    const fallbackGoal =
                      need.usedByGoalIds.length === 1 ? need.usedByGoalIds[0] : undefined;
                    const srcRotation = need.assignedSource.rotation;
                    const srcChance = need.assignedSource.chance;
                    return (
                      <div
                        key={need.id}
                        className={'scInspectCard' + (need.checked ? ' is-checked' : '')}
                      >
                        <div className="scInspectRow">
                          <button
                            type="button"
                            className="fwRowCheckBtn"
                            onClick={() => toggleCheckedItem(need.itemId)}
                          >
                            <span className={'fwCheckBox' + (need.checked ? ' is-checked' : '')} />
                          </button>
                          <span className="fwDropThumb">{artFor(need.itemId, fallbackGoal)}</span>
                          <div className="scInspectMeta">
                            <strong title={displayName(need.itemId)}>{displayName(need.itemId)}</strong>
                            <small>
                              {[
                                `${compactNumber(need.owned)}/${compactNumber(need.needed)}`,
                                srcRotation ? `${L('轮次', 'Rot')} ${srcRotation}` : '',
                                formatChance(srcChance),
                                need.usedByGoalIds.slice(0, 2).map(displayName).join(', '),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </small>
                          </div>
                          <span className="fwShortageVal">−{compactNumber(need.missing)}</span>
                        </div>

                        {need.alternatives.length > 1 && (
                          <div className="scInspectAlts">
                            {need.alternatives.slice(0, 5).map(alt => {
                              const picked = alt.stationKey === need.assignedSource.stationKey;
                              return (
                                <button
                                  key={alt.stationKey}
                                  type="button"
                                  className={'fwAltChip' + (picked ? ' is-selected' : '')}
                                  onClick={() => setSourceOverride(need.itemId, alt.stationKey)}
                                >
                                  {en ? alt.stationNameEn : alt.stationNameZh}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })
                )
              ) : rightDrawerStops.length === 0 ? (
                <div className="fwSideEmpty">{L('当前目标池无该区域掉落', 'No targets in this realm')}</div>
              ) : (
                rightDrawerStops.map(stop =>
                  stop.itemIds.map(id => {
                    const need = needByItemId.get(id);
                    if (!need) return null;
                    const fallbackGoal =
                      need.usedByGoalIds.length === 1 ? need.usedByGoalIds[0] : undefined;
                    const gate = rightDrawer === 'Duviri' ? classifyDuviriItemGate(id, need.assignedSource.nodeRaw) : null;
                    const gateStatus = gate
                      ? evaluateDuviriGate(gate, duviriState.profile.key, duviriState.cyc.expiry, duviriNow)
                      : null;
                    const nextMoodLabel = gateStatus
                      ? en
                        ? duviriMoodProfile(gateStatus.nextOpenMood).en
                        : duviriMoodProfile(gateStatus.nextOpenMood).zh
                      : '';
                    const isSpiralLocked = Boolean(gateStatus && !gateStatus.availableNow);
                    return (
                      <div
                        key={`${stop.stationKey}:${id}`}
                        className={
                          'scInspectCard' +
                          (need.checked ? ' is-checked' : '') +
                          (isSpiralLocked ? ' is-spiral-locked' : '')
                        }
                      >
                        <div className="scInspectRow">
                          <button
                            type="button"
                            className="fwRowCheckBtn"
                            onClick={() => toggleCheckedItem(id)}
                          >
                            <span className={'fwCheckBox' + (need.checked ? ' is-checked' : '')} />
                          </button>
                          <span className="fwDropThumb">{artFor(id, fallbackGoal)}</span>
                          <div className="scInspectMeta">
                            <strong title={displayName(id)}>{displayName(id)}</strong>
                            <small>
                              {rightDrawer === 'prep'
                                ? en
                                  ? `${stop.nameEn} · ${need.assignedSource.nodeRaw}`
                                  : `${stop.nameZh} · ${need.assignedSource.nodeRawZh ?? need.assignedSource.nodeRaw}`
                                : need.assignedSource.stationKind === 'resurgence'
                                  ? en
                                    ? `Varzia · ${need.assignedSource.nodeRaw}`
                                    : `瓦奇娅 · ${need.assignedSource.nodeRawZh ?? locationName(need.assignedSource.nodeRaw)}`
                                  : en
                                    ? locationName(need.assignedSource.nodeRaw)
                                    : need.assignedSource.nodeRawZh ??
                                      (need.assignedSource.nodeRaw === 'Duviri'
                                        ? '双衍王境'
                                        : locationName(need.assignedSource.nodeRaw))}
                            </small>
                          </div>
                          {need.assignedSource.ayaPrice ? (
                            <span className="fwAyaTag">
                              <img src="/reference/ui/aya.webp" alt="" />
                              <span>{need.assignedSource.ayaPrice}</span>
                            </span>
                          ) : need.assignedSource.relicName && rightDrawer === 'special' ? (
                            <span className="fwRelicTag">
                              <img src={relicEraIconPath(need.assignedSource.relicEra ?? need.assignedSource.relicName)} alt="" />
                              <span>{locationName(need.assignedSource.relicName)}</span>
                            </span>
                          ) : null}
                          {isSpiralLocked && gateStatus && (
                            <span className="scDuviriLockPill">
                              {`${formatSpiralDuration(gateStatus.waitMs, en)} · ${nextMoodLabel}`}
                            </span>
                          )}
                          <span className="fwShortageVal">−{compactNumber(need.missing)}</span>
                        </div>
                      </div>
                    );
                  }),
                )
              )}
            </div>
          </m.div>
        )}
      </AnimatePresence>

      {/* BOTTOM-LEFT STATUS TELEMETRY */}
      <div className="scHudBottomLeft">
        <span>
          {L('星球', 'PLANETS')} <b>{activeOriginPlanetKeys.length}</b>
        </span>
        <span>
          {L('缺口', 'NEEDED')} <b>{remainingNeedsCount}</b>
        </span>
        {workflow.creditsNeeded > 0 && (
          <span className="scCreditsInline">
            <img src="/reference/ui/credits.png" alt="" />
            <b>{compactNumber(workflow.creditsNeeded)}</b>
          </span>
        )}
        {!workflow.inventoryKnown && (
          <span
            className="fwSyncDot"
            title={L('未同步库存（显示全量需求）', 'Inventory unsynced (showing full requirements)')}
          />
        )}
      </div>

      {/* BOTTOM-RIGHT WARFRAME NAVIGATION ACTION BAR */}
      <div className={'scHudBottomRight' + (inspectorPinned ? ' is-shifted' : '')}>
        {activePlanetDef ? (
          <>
            {planetPoolCount > 0 && (
              <button
                type="button"
                className={'scWfBtn' + (rightDrawer === 'planet-resources' ? ' is-active' : '')}
                onClick={() => {
                  setSelectedNodeId(null);
                  setRightDrawer(curr => (curr === 'planet-resources' ? null : 'planet-resources'));
                }}
              >
                <img src="/reference/ui/sugar-cubes.png" alt="" />
                <span>{L('星球资源', 'RESOURCE DRONES')}</span>
                <em>{planetPoolCount}</em>
              </button>
            )}
            {activePlanetStops.length > 0 && (
              <>
                <button
                  type="button"
                  className="scWfBtn"
                  onClick={() => togglePlanetComplete(activePlanetStops)}
                >
                  <img src="/reference/ui/tick.png" alt="" />
                  <span>{activePlanetBadge?.allChecked ? L('已完成', 'CLEARED') : L('整星完成', 'COMPLETE')}</span>
                </button>
                <button
                  type="button"
                  className="scWfBtn"
                  disabled={pushingTodo || activePlanetBadge?.allChecked}
                  onClick={() => void pushStopsToTodoHud(activePlanetStops)}
                >
                  <img src="/reference/ui/notification.png" alt="" />
                  <span>{L('待办', 'HUD')}</span>
                </button>
              </>
            )}
            <button type="button" className="scWfBtn is-emphasis" onClick={exitPlanet}>
              <span>{L('缩小返回', 'ZOOM OUT')}</span>
            </button>
          </>
        ) : (
          <div className="scZoomBtns">
            <button
              type="button"
              className="scWfIconBtn"
              title={L('放大', 'Zoom in')}
              aria-label={L('放大', 'Zoom in')}
              onClick={() => zoomCommandRef.current?.('in')}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden="true">
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
            <button
              type="button"
              className="scWfIconBtn"
              title={L('缩小', 'Zoom out')}
              aria-label={L('缩小', 'Zoom out')}
              onClick={() => zoomCommandRef.current?.('out')}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden="true">
                <path d="M5 12h14" />
              </svg>
            </button>
            <button
              type="button"
              className="scWfIconBtn"
              title={L('重置始源星系视角', 'Reset view')}
              aria-label={L('重置视角', 'Reset view')}
              onClick={() => zoomCommandRef.current?.('reset')}
            >
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
              </svg>
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
