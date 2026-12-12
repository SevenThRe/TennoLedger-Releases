import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { HamburgerMenuIcon } from '@radix-ui/react-icons';
import { native } from './api';
import { MotionNumber, TabPill } from './MotionProvider';
import Artwork from './Artwork';
import ThemeSelect from './ThemeSelect';
import { copyCardNameAndAnnounce } from './InventoryCard';
import { openInventoryTrade } from './inventoryTrade';
import { searchText } from './searchText';
import { fetchJsonCached } from './staticDataCache';
import { craftingNames, itemName } from './itemNames';
import { countdown, type VoidTrader } from './worldModel';
import { useWorld } from './WorldProvider';
import {
  mergeVendorCatalogs,
  resolveVendorItem,
  vendorId,
  vendorOwnedCount,
  type VendorInventorySnapshot,
  type VendorItem,
  type VendorRelicRef,
} from './vendorCatalogModel';
import type { SaleSafetyData } from './InventorySaleTooltip';
import type { InventorySet } from './inventorySetsModel';
import DucatsKioskHud from './DucatsKioskHud';
import {
  hideDucatsKioskHud,
  openDucatsKioskHud,
  saveDucatsKioskSession,
  subscribeDucatsKioskOpenState,
} from './ducatsKioskRuntime';
import {
  DUCATS_PREFERENCES_KEY,
  buildDucatsPlan,
  buildWmDucatsIndex,
  computeBaroDeficit,
  computeCompleteSetReserves,
  createDucatsKioskSession,
  defaultDucatsOptions,
  formatKioskSearchTerm,
  kioskItemSearchTerm,
  readDucatsOptions,
  type BaroManifestCandidate,
  type DucatsCalculatorOptions,
  type DucatsCandidateInput,
  type DucatsReserveReason,
  type DucatsRow,
  type DucatsSortKey,
  type WmDucatsPayload,
  type WmMarketItemRef,
} from './ducatsCalculatorModel';
import './ducatsCalculator.css';

export interface DucatsCatalogItem {
  id: string;
  name: string;
  zh: string;
  category: string;
  image: string;
  imageUrl: string;
  prime: boolean;
  vaulted: boolean | null;
}

interface Props {
  items: readonly DucatsCatalogItem[];
  byId: ReadonlyMap<string, DucatsCatalogItem>;
  snapshot?: VendorInventorySnapshot | null;
  counts: Readonly<Record<string, number>> | null | undefined;
  favorites: readonly string[] | null | undefined;
  currentDucats: number | null | undefined;
  safety: ReadonlyMap<string, SaleSafetyData>;
  ducatsMap: Readonly<Record<string, number>>;
  prices: Readonly<Record<string, number>>;
  tradeSlugs: Readonly<Record<string, string>>;
  inventoryParents: ReadonlyMap<string, readonly DucatsCatalogItem[]>;
  describeName: (id: string) => string;
  search: string;
  platform: string;
  en: boolean;
  onTotals?: (totals: { platinum: number | null; ducats: number | null }) => void;
}

type RowTab = 'actionable' | 'selected' | 'reserved' | 'all';

const TARGET_PRESETS = [500, 1000, 2000, 3000] as const;

const qaBaroEnabled =
  import.meta.env.DEV &&
  typeof location !== 'undefined' &&
  new URLSearchParams(location.search).get('qaBaro') === '1';

const QA_BARO_TRADER: VoidTrader = {
  Activation: { $date: { $numberLong: String(Date.now() - 3600_000) } },
  Expiry: { $date: { $numberLong: String(Date.now() + 86400_000) } },
  Node: 'EarthHUB',
  Manifest: [
    {
      ItemType: '/Lotus/StoreItems/Upgrades/Mods/Warframe/Expert/AvatarPowerMaxModExpert',
      PrimePrice: 350,
      RegularPrice: 110000,
    },
    {
      ItemType: '/Lotus/StoreItems/Upgrades/Mods/Warframe/Expert/AvatarAbilityDurationModExpert',
      PrimePrice: 350,
      RegularPrice: 100000,
    },
    {
      ItemType: '/Lotus/StoreItems/Weapons/Grineer/LongGuns/VoidTraderGorgon/VTGorgon',
      PrimePrice: 600,
      RegularPrice: 50000,
    },
  ],
};

function parseTraderMs(v: VoidTrader['Activation']): number {
  const raw = v?.$date?.$numberLong;
  if (raw === undefined || raw === null || String(raw).trim() === '') return NaN;
  const ms = Number(raw);
  return Number.isFinite(ms) ? ms : NaN;
}

function reserveReasonLabel(reason: DucatsReserveReason, en: boolean): string {
  switch (reason) {
    case 'crafting':
      return en ? 'Crafting' : '制造';
    case 'listed':
      return en ? 'Listed' : '挂单';
    case 'favorite':
      return en ? 'Favorite' : '收藏';
    case 'completeSet':
      return en ? 'Full set' : '整套';
    case 'vaulted':
      return en ? 'Vaulted' : '入库';
    case 'minKeep':
      return en ? 'Min keep' : '保底';
    case 'priceCap':
      return en ? 'Above plat cap' : '高于白金上限';
  }
}

function tierLabel(tier: DucatsRow['tier'], en: boolean): string {
  switch (tier) {
    case 'best':
      return en ? 'Top pick' : '首选';
    case 'good':
      return en ? 'Good' : '推荐';
    case 'fair':
      return en ? 'Fair' : '一般';
    case 'keep':
      return en ? 'Sell plat' : '建议卖白金';
  }
}

export default function DucatsCalculator({
  items,
  byId,
  snapshot,
  counts,
  favorites,
  currentDucats,
  safety,
  ducatsMap,
  prices,
  tradeSlugs,
  inventoryParents,
  describeName,
  search,
  platform,
  en,
  onTotals,
}: Props) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const world = useWorld();
  const [options, setOptions] = useState<DucatsCalculatorOptions>(() => {
    try {
      return readDucatsOptions(localStorage.getItem(DUCATS_PREFERENCES_KEY));
    } catch {
      return { ...defaultDucatsOptions };
    }
  });
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [tab, setTab] = useState<RowTab>('actionable');
  const [rulesOpen, setRulesOpen] = useState(true);
  const [targetInput, setTargetInput] = useState(() =>
    options.targetDucats ? String(options.targetDucats) : '',
  );
  const [maxPlatInput, setMaxPlatInput] = useState(() =>
    options.maxUnitPlat ? String(options.maxUnitPlat) : '',
  );
  const [sets, setSets] = useState<InventorySet[]>([]);
  const [wmPayload, setWmPayload] = useState<WmDucatsPayload | null>(null);
  const [wmItems, setWmItems] = useState<WmMarketItemRef[]>([]);
  const [wmFetchedAt, setWmFetchedAt] = useState<string | null>(null);
  const [wmLoading, setWmLoading] = useState(false);
  const [wmError, setWmError] = useState('');

  // Single-row copy state
  const [copiedRowId, setCopiedRowId] = useState<string | null>(null);
  const copiedRowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Kiosk HUD state
  const [kioskOpen, setKioskOpen] = useState(false);

  // Baro Ki'Teer catalog & selection state
  const [vendorLookup, setVendorLookup] = useState<Map<string, VendorItem>>(() => new Map());
  const [vendorRelics, setVendorRelics] = useState<Map<string, VendorRelicRef>>(() => new Map());
  const [baroExpanded, setBaroExpanded] = useState(false);
  const [baroSelection, setBaroSelection] = useState<Set<string> | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(DUCATS_PREFERENCES_KEY, JSON.stringify(options));
    } catch {}
  }, [options]);

  useEffect(
    () => () => {
      if (copiedRowTimerRef.current !== null) clearTimeout(copiedRowTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    return subscribeDucatsKioskOpenState(setKioskOpen);
  }, []);

  useEffect(() => {
    if (sets.length > 0) return;
    let alive = true;
    void fetchJsonCached<{ sets?: InventorySet[] }>('/inventory-sets.json')
      .then((doc) => {
        if (alive && Array.isArray(doc?.sets)) setSets(doc.sets);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [sets.length]);

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const activeBaroTrader = useMemo(() => {
    const traders = qaBaroEnabled
      ? [QA_BARO_TRADER]
      : (world.status.voidTraders ?? []);
    return traders
      .filter((t) => {
        const exp = parseTraderMs(t.Expiry);
        const act = parseTraderMs(t.Activation);
        return Number.isFinite(exp) && exp > nowMs && Number.isFinite(act);
      })
      .sort((a, b) => parseTraderMs(a.Activation) - parseTraderMs(b.Activation))[0];
  }, [world.status.voidTraders, nowMs]);

  const baroPresent =
    !!activeBaroTrader && parseTraderMs(activeBaroTrader.Activation) <= nowMs;
  const baroTargetIso = useMemo(() => {
    if (!activeBaroTrader) return null;
    const ms = parseTraderMs(
      baroPresent ? activeBaroTrader.Expiry : activeBaroTrader.Activation,
    );
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }, [activeBaroTrader, baroPresent]);

  useEffect(() => {
    if (!baroPresent || vendorLookup.size > 0) return;
    let alive = true;
    void Promise.all([
      fetchJsonCached<{ items: VendorItem[] }>('/vendor-catalog.json', 'catalog'),
      fetchJsonCached<{ items: VendorItem[] }>('/catalog.json', 'catalog'),
      fetchJsonCached<{ items: VendorRelicRef[] }>('/relic-catalog.json', 'catalog').catch(
        () => ({ items: [] }),
      ),
    ])
      .then(([vendorDoc, catalogDoc, relicDoc]) => {
        if (!alive) return;
        setVendorLookup(mergeVendorCatalogs(vendorDoc.items ?? [], catalogDoc.items ?? []));
        setVendorRelics(new Map((relicDoc.items ?? []).map((r) => [r.id, r])));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [baroPresent, vendorLookup.size]);

  const baroCandidates = useMemo<(BaroManifestCandidate & { artItem?: VendorItem })[]>(() => {
    if (!baroPresent || !activeBaroTrader?.Manifest?.length) return [];
    const effectiveSnapshot: VendorInventorySnapshot | null =
      snapshot ?? (counts ? { counts } : null);
    return activeBaroTrader.Manifest.filter((row) => (row.PrimePrice ?? 0) > 0).map(
      (row, idx) => {
        const id = vendorId(row.ItemType);
        const resolved = resolveVendorItem(vendorLookup, row.ItemType, vendorRelics);
        const ownedCount = vendorOwnedCount(effectiveSnapshot, row.ItemType, resolved?.id);
        const owned = (ownedCount ?? 0) > 0;
        const label = resolved ? itemName(resolved, en) : id.split('/').at(-1) || id;
        return {
          key: `${row.ItemType}:${idx}`,
          itemId: resolved?.id ?? id,
          name: label,
          ducatsCost: row.PrimePrice ?? 0,
          creditsCost: row.RegularPrice ?? 0,
          ownedCount,
          owned,
          artItem: resolved,
        };
      },
    );
  }, [baroPresent, activeBaroTrader, vendorLookup, vendorRelics, snapshot, counts, en]);

  const effectiveBaroSelection = useMemo(() => {
    if (baroSelection !== null) return baroSelection;
    return new Set(baroCandidates.filter((c) => !c.owned).map((c) => c.key));
  }, [baroSelection, baroCandidates]);

  const baroDeficit = useMemo(
    () => computeBaroDeficit(baroCandidates, effectiveBaroSelection, currentDucats),
    [baroCandidates, effectiveBaroSelection, currentDucats],
  );

  const canFetchWm = native || import.meta.env.DEV;

  const fetchWmDucats = useCallback(
    async (forceRefresh = false) => {
      if (!canFetchWm) return;
      setWmLoading(true);
      setWmError('');
      try {
        if (native) {
          const [ducatsRes, itemsRes] = await Promise.all([
            invoke<{ data?: WmDucatsPayload; fetchedAt?: string }>('market_request', {
              action: 'ducats',
              key: '',
              platform,
              token: '',
              body: {},
              forceRefresh,
            }),
            invoke<{ data?: WmMarketItemRef[] }>('market_request', {
              action: 'items',
              key: '',
              platform,
              token: '',
              body: {},
              forceRefresh: false,
            }),
          ]);
          if (ducatsRes?.data) {
            setWmPayload(ducatsRes.data);
            setWmFetchedAt(ducatsRes.fetchedAt ?? new Date().toISOString());
          }
          if (Array.isArray(itemsRes?.data)) {
            setWmItems(itemsRes.data);
          }
        } else {
          const headers = { Platform: platform, Language: 'en' };
          const [ducatsResp, itemsResp] = await Promise.all([
            fetch('/wm-dev-proxy/v1/tools/ducats', { headers }),
            fetch('/wm-dev-proxy/v2/items', { headers }),
          ]);
          if (!ducatsResp.ok) throw new Error(`WM ducats HTTP ${ducatsResp.status}`);
          if (!itemsResp.ok) throw new Error(`WM items HTTP ${itemsResp.status}`);
          const [ducatsJson, itemsJson] = await Promise.all([
            ducatsResp.json(),
            itemsResp.json(),
          ]);
          if (ducatsJson?.payload) {
            setWmPayload(ducatsJson.payload as WmDucatsPayload);
            setWmFetchedAt(new Date().toISOString());
          }
          if (Array.isArray(itemsJson?.data)) {
            setWmItems(itemsJson.data as WmMarketItemRef[]);
          }
        }
      } catch (err) {
        setWmError(String(err));
      } finally {
        setWmLoading(false);
      }
    },
    [canFetchWm, platform],
  );

  useEffect(() => {
    if (!canFetchWm) return;
    if (wmPayload && wmItems.length > 0) return;
    void fetchWmDucats(false);
  }, [canFetchWm, platform, wmPayload, wmItems.length, fetchWmDucats]);

  useEffect(() => {
    setWmPayload(null);
    setWmItems([]);
    setWmFetchedAt(null);
  }, [platform]);

  const wmIndex = useMemo(
    () => buildWmDucatsIndex(wmPayload, wmItems, options.window),
    [wmPayload, wmItems, options.window],
  );

  const hasWmLive = wmIndex.byGameRef.size > 0 || wmIndex.bySlug.size > 0;

  const completeSetReserves = useMemo(
    () => computeCompleteSetReserves(sets, counts),
    [sets, counts],
  );

  const favoriteSet = useMemo(() => new Set(favorites ?? []), [favorites]);
  const describeZh = useMemo(() => craftingNames(byId, false), [byId]);
  const describeEn = useMemo(() => craftingNames(byId, true), [byId]);

  const candidates = useMemo<DucatsCandidateInput[]>(() => {
    if (!counts) return [];
    const list: DucatsCandidateInput[] = [];
    for (const item of items) {
      if (item.category !== 'component') continue;
      const owned = counts[item.id] ?? 0;
      if (owned <= 0) continue;
      const ducats = ducatsMap[item.id] ?? 0;
      const slug = tradeSlugs[item.id] ?? null;
      const parents = inventoryParents.get(item.id) ?? [];
      const primaryParent = parents.find((p) => p.prime) ?? parents[0] ?? null;
      const vaulted = primaryParent ? primaryParent.vaulted : item.vaulted;
      const isFav =
        favoriteSet.has(item.id) || parents.some((p) => favoriteSet.has(p.id));
      const rowSafety = safety.get(item.id);
      const keepForCrafting = rowSafety?.keepForCrafting ?? 0;
      const listedForSale = rowSafety?.listedForSale ?? 0;
      const localPrice =
        typeof prices[item.id] === 'number' &&
        Number.isFinite(prices[item.id]) &&
        prices[item.id] > 0
          ? prices[item.id]
          : null;

      if (ducats <= 0 && !wmIndex.byGameRef.has(item.id) && !(slug && wmIndex.bySlug.has(slug))) {
        continue;
      }

      list.push({
        id: item.id,
        name: describeName(item.id),
        zhName: describeZh(item.id),
        englishName: describeEn(item.id),
        slug,
        parentId: primaryParent?.id ?? null,
        owned,
        ducats,
        vaulted,
        favorite: isFav,
        keepForCrafting,
        listedForSale,
        completeSetReserve: completeSetReserves.get(item.id) ?? 0,
        localPrice,
      });
    }
    return list;
  }, [
    counts,
    items,
    ducatsMap,
    tradeSlugs,
    inventoryParents,
    favoriteSet,
    safety,
    prices,
    wmIndex,
    describeName,
    completeSetReserves,
  ]);

  const plan = useMemo(
    () => buildDucatsPlan(candidates, wmIndex, options, overrides),
    [candidates, wmIndex, options, overrides],
  );

  useEffect(() => {
    onTotals?.({
      platinum: counts ? Math.round(plan.planPlat) : null,
      ducats: counts ? plan.planDucats : null,
    });
  }, [onTotals, counts, plan.planPlat, plan.planDucats]);

  const tabCounts = useMemo(() => {
    let actionable = 0;
    let selected = 0;
    let reserved = 0;
    for (const row of plan.rows) {
      if (row.sellable > 0 && !row.blockedByPriceCap) actionable++;
      else reserved++;
      if (row.planQty > 0) selected++;
    }
    return { actionable, selected, reserved, all: plan.rows.length };
  }, [plan.rows]);

  const visibleRows = useMemo(() => {
    return plan.rows.filter((row) => {
      if (tab === 'actionable' && (row.sellable <= 0 || row.blockedByPriceCap)) return false;
      if (tab === 'selected' && row.planQty <= 0) return false;
      if (tab === 'reserved' && row.sellable > 0 && !row.blockedByPriceCap) return false;
      if (search && !searchText(search, row.name, row.englishName, row.id)) return false;
      return true;
    });
  }, [plan.rows, tab, search]);

  const hasOverrides = Object.keys(overrides).length > 0;

  const updateOption = <K extends keyof DucatsCalculatorOptions>(
    key: K,
    value: DucatsCalculatorOptions[K],
  ) => {
    setOptions((prev) => ({ ...prev, [key]: value }));
  };

  const applyTargetPreset = (target: number | null) => {
    setOverrides({});
    setTargetInput(target ? String(target) : '');
    updateOption('targetDucats', target);
  };

  const clearAllSelected = () => {
    const next: Record<string, number> = {};
    for (const row of plan.rows) {
      if (row.recommendedQty > 0 || row.planQty > 0) next[row.id] = 0;
    }
    setOverrides(next);
  };

  const setRowQty = (row: DucatsRow, qty: number) => {
    const clamped = Math.max(0, Math.min(row.owned, Math.floor(qty)));
    setOverrides((prev) => {
      const next = { ...prev };
      if (clamped === row.recommendedQty) {
        delete next[row.id];
      } else {
        next[row.id] = clamped;
      }
      return next;
    });
  };

  const copySingleRowName = (row: DucatsRow) => {
    const term = formatKioskSearchTerm(row.name, row.englishName, en ? 'en' : 'zh');
    void copyCardNameAndAnnounce(term, en).then((ok) => {
      if (!ok) return;
      if (copiedRowTimerRef.current !== null) clearTimeout(copiedRowTimerRef.current);
      setCopiedRowId(row.id);
      copiedRowTimerRef.current = setTimeout(() => {
        copiedRowTimerRef.current = null;
        setCopiedRowId((cur) => (cur === row.id ? null : cur));
      }, 1300);
    });
  };

  const launchKioskHud = () => {
    if (kioskOpen && plan.planCount <= 0) {
      void hideDucatsKioskHud();
      return;
    }
    const lang = en ? 'en' : 'zh';
    const session = createDucatsKioskSession(plan, byId, lang);
    saveDucatsKioskSession(session);
    const first = session.items[0];
    if (first) {
      void copyCardNameAndAnnounce(kioskItemSearchTerm(first, lang), en);
    }
    void openDucatsKioskHud();
  };

  const toggleBaroItem = (key: string) => {
    setBaroSelection((prev) => {
      const next = new Set(prev ?? effectiveBaroSelection);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const targetProgress =
    options.targetDucats && options.targetDucats > 0
      ? Math.min(100, Math.round((plan.planDucats / options.targetDucats) * 100))
      : null;

  const sortOptions: readonly [DucatsSortKey, string][] = [
    ['recommended', L('WM 推荐优先', 'WM recommended')],
    ['ducatsPerPlat', L('杜卡德 / 白金', 'Ducats / Plat')],
    ['totalDucats', L('可换总额', 'Total Ducats')],
    ['unitDucats', L('单件杜卡德', 'Unit Ducats')],
    ['unitPlat', L('白金单价', 'Plat price')],
    ['sellable', L('可卖数量', 'Sellable qty')],
  ];

  const tabItems: readonly [RowTab, string, number][] = [
    ['actionable', L('推荐可卖', 'Recommended'), tabCounts.actionable],
    ['selected', L('已选清单', 'Selected'), tabCounts.selected],
    ['reserved', L('已保留', 'Reserved'), tabCounts.reserved],
    ['all', L('全部', 'All'), tabCounts.all],
  ];

  return (
    <section className="ducatsWorkspace" aria-label={L('杜卡德计算器', 'Ducats calculator')}>
      <div className="dcTopStrip">
        <div className="dcSourceGroup">
          <span className={'dcSourceBadge ' + (hasWmLive ? 'is-live' : 'is-fallback')}>
            <img src="/reference/ui/wfMarketIconBW.png" alt="" />
            <span>
              {wmLoading
                ? L('正在同步 WM 杜卡德推荐…', 'Syncing WM Ducanator…')
                : hasWmLive
                  ? options.window === 'hour'
                    ? L('WM 推荐 · 近 1 小时', 'WM Ducanator · 1h')
                    : L('WM 推荐 · 近 24 小时', 'WM Ducanator · 24h')
                  : L('本地报价估算', 'Local price estimate')}
            </span>
            {wmFetchedAt && hasWmLive && !wmLoading && (
              <time>
                {new Date(wmFetchedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
            )}
          </span>

          <div className="dcWindowToggle" role="group" aria-label={L('WM 统计窗口', 'WM window')}>
            {(['hour', 'day'] as const).map((w) => (
              <button
                key={w}
                type="button"
                aria-pressed={options.window === w}
                onClick={() => updateOption('window', w)}
              >
                {w === 'hour' ? L('近 1 小时', '1h') : L('近 24 小时', '24h')}
              </button>
            ))}
          </div>

          {canFetchWm && (
            <button
              type="button"
              className="dcGhostBtn"
              disabled={wmLoading}
              onClick={() => void fetchWmDucats(true)}
            >
              <img src="/reference/ui/repeat.png" alt="" />
              <span>{L('刷新 WM', 'Refresh WM')}</span>
            </button>
          )}

          {wmError && (
            <span className="dcErrorHint" role="status" title={wmError}>
              {L('WM 同步失败，已使用本地报价', 'WM sync failed; using local prices')}
            </span>
          )}
        </div>

        <div className="dcTopActions">
          <button
            type="button"
            className="dcGhostBtn"
            aria-expanded={rulesOpen}
            onClick={() => setRulesOpen((v) => !v)}
          >
            <img src="/reference/ui/filter.png" alt="" />
            <span>{rulesOpen ? L('收起规则', 'Hide rules') : L('保留规则', 'Reserve rules')}</span>
          </button>

          {kioskOpen && (
            <button
              type="button"
              className="dcGhostBtn"
              onClick={() => void hideDucatsKioskHud()}
            >
              <img src="/reference/ui/close.png" alt="" />
              <span>{L('关闭小窗', 'Close HUD')}</span>
            </button>
          )}

          <button
            type="button"
            className={'dcPrimaryBtn' + (kioskOpen ? ' is-active-hud' : '')}
            disabled={plan.planCount <= 0}
            onClick={launchKioskHud}
          >
            <img src="/reference/ui/ducats.png" alt="" />
            <span>
              {kioskOpen
                ? L('同步到兑换小窗', 'Sync Kiosk HUD')
                : L('开启兑换小窗', 'Kiosk HUD')}
            </span>
          </button>
        </div>
      </div>

      <div className="dcSummaryGrid">
        <div className="dcStatCard is-ducats">
          <div className="dcStatHead">
            <img src="/reference/ui/ducats.png" alt="" />
            <span>{L('计划兑换', 'Planned Ducats')}</span>
          </div>
          <strong className="dcStatValue">
            +<MotionNumber value={plan.planDucats} locales={en ? 'en' : 'zh-CN'} />
          </strong>
          <small className="dcStatSub">
            {options.targetDucats
              ? plan.targetReached
                ? L(
                    `已达目标 ${options.targetDucats.toLocaleString()}`,
                    `Target ${options.targetDucats.toLocaleString()} met`,
                  )
                : L(
                    `距目标差 ${plan.targetShortfall.toLocaleString()}`,
                    `${plan.targetShortfall.toLocaleString()} short of target`,
                  )
              : L(
                  `可卖上限 ${plan.totalSellableDucats.toLocaleString()}`,
                  `Sellable max ${plan.totalSellableDucats.toLocaleString()}`,
                )}
          </small>
          {targetProgress !== null && (
            <div className="dcProgressTrack" aria-hidden="true">
              <span
                className={'dcProgressFill' + (plan.targetReached ? ' is-done' : '')}
                style={{ width: `${targetProgress}%` }}
              />
            </div>
          )}
        </div>

        <div className="dcStatCard">
          <div className="dcStatHead">
            <img src="/reference/ui/platinum.png" alt="" />
            <span>{L('预计白金成本', 'Est. Plat value')}</span>
          </div>
          <strong className="dcStatValue">
            <MotionNumber value={Math.round(plan.planPlat)} locales={en ? 'en' : 'zh-CN'} />
            <em>p</em>
          </strong>
          <small className="dcStatSub">
            {plan.planUnpricedItems > 0
              ? L(`另有 ${plan.planUnpricedItems} 件暂无报价`, `+${plan.planUnpricedItems} unpriced`)
              : L(
                  `${plan.planKinds} 种 · 共 ${plan.planCount} 件`,
                  `${plan.planKinds} types · ${plan.planCount} pcs`,
                )}
          </small>
        </div>

        <div className="dcStatCard">
          <div className="dcStatHead">
            <img src="/reference/ui/wfMarketIcon.png" alt="" />
            <span>{L('综合性价比', 'Avg efficiency')}</span>
          </div>
          <strong className="dcStatValue">
            {plan.averageDucatsPerPlat !== null ? (
              <>
                <MotionNumber
                  value={plan.averageDucatsPerPlat}
                  format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                  locales={en ? 'en' : 'zh-CN'}
                />
                <em>{L(' 杜/p', ' D/p')}</em>
              </>
            ) : (
              '—'
            )}
          </strong>
          <small className="dcStatSub">
            {L('数值越高越适合换杜卡德', 'Higher = better to melt')}
          </small>
        </div>

        <div className="dcStatCard">
          <div className="dcStatHead">
            <img src="/reference/ui/ducats.png" alt="" />
            <span>{L('当前持有', 'Current Ducats')}</span>
          </div>
          <strong className="dcStatValue">
            {currentDucats != null ? (
              <MotionNumber value={currentDucats} locales={en ? 'en' : 'zh-CN'} />
            ) : (
              '—'
            )}
          </strong>
          <small className="dcStatSub">
            {currentDucats != null
              ? L(
                  `兑换后 ${(currentDucats + plan.planDucats).toLocaleString()}`,
                  `After: ${(currentDucats + plan.planDucats).toLocaleString()}`,
                )
              : L(
                  `部件总值 ${plan.totalOwnedDucats.toLocaleString()}`,
                  `Total parts ${plan.totalOwnedDucats.toLocaleString()}`,
                )}
          </small>
        </div>
      </div>

      {baroPresent && baroCandidates.length > 0 && (
        <div className="dcBaroSection">
          <div className="dcBaroBar">
            <div className="dcBaroInfo">
              <img src="/reference/ui/ducats.png" alt="" />
              <strong>{L('虚空商人当期货单', 'Baro Ki’Teer manifest')}</strong>
              <span>
                {L(
                  `已勾选 ${baroDeficit.selectedCount} 件 · 需 ${baroDeficit.selectedDucats.toLocaleString()}`,
                  `${baroDeficit.selectedCount} picked · ${baroDeficit.selectedDucats.toLocaleString()} needed`,
                )}
              </span>
              {baroTargetIso && (
                <small>
                  {L('剩余 ', 'Leaves in ') + countdown(baroTargetIso, nowMs, en)}
                </small>
              )}
            </div>
            <div className="dcBaroActions">
              <button
                type="button"
                className="dcGhostBtn"
                aria-expanded={baroExpanded}
                onClick={() => setBaroExpanded((v) => !v)}
              >
                <span>
                  {baroExpanded
                    ? L('收起商品', 'Hide goods')
                    : L(`勾选商品 (${baroCandidates.length})`, `Pick goods (${baroCandidates.length})`)}
                </span>
              </button>
              <button
                type="button"
                className="dcBaroFillBtn"
                disabled={baroDeficit.deficitDucats <= 0}
                onClick={() => applyTargetPreset(baroDeficit.deficitDucats)}
              >
                {baroDeficit.deficitDucats > 0
                  ? L(
                      `填入缺口 (${baroDeficit.deficitDucats.toLocaleString()})`,
                      `Fill deficit (${baroDeficit.deficitDucats.toLocaleString()})`,
                    )
                  : L('持有杜卡德已足够', 'Enough Ducats held')}
              </button>
            </div>
          </div>

          {baroExpanded && (
            <div className="dcBaroDrawer">
              <div className="dcBaroQuickRow">
                <button
                  type="button"
                  onClick={() =>
                    setBaroSelection(
                      new Set(baroCandidates.filter((c) => !c.owned).map((c) => c.key)),
                    )
                  }
                >
                  {L(`仅未拥有 (${baroDeficit.unownedCount})`, `Unowned only (${baroDeficit.unownedCount})`)}
                </button>
                <button
                  type="button"
                  onClick={() => setBaroSelection(new Set(baroCandidates.map((c) => c.key)))}
                >
                  {L('全选', 'Select all')}
                </button>
                <button type="button" onClick={() => setBaroSelection(new Set())}>
                  {L('全不选', 'Clear')}
                </button>
              </div>
              <div className="dcBaroGoodsGrid">
                {baroCandidates.map((good) => {
                  const checked = effectiveBaroSelection.has(good.key);
                  return (
                    <button
                      key={good.key}
                      type="button"
                      aria-pressed={checked}
                      className={
                        'dcBaroGoodChip' +
                        (checked ? ' is-selected' : '') +
                        (good.owned ? ' is-owned' : '')
                      }
                      onClick={() => toggleBaroItem(good.key)}
                    >
                      <div className="dcBaroGoodArt">
                        <Artwork item={good.artItem ?? { id: good.itemId }} />
                      </div>
                      <div className="dcBaroGoodCopy">
                        <strong title={good.name}>{good.name}</strong>
                        <small>
                          <img src="/reference/ui/ducats.png" alt="" />
                          {good.ducatsCost.toLocaleString()}
                          {good.owned ? ` · ${L('已拥有', 'Owned')}` : ''}
                        </small>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="dcTargetRow">
        <div className="dcTargetInputWrap">
          <label htmlFor="dc-target-input">{L('目标杜卡德', 'Target Ducats')}</label>
          <input
            id="dc-target-input"
            type="number"
            min={0}
            max={999999}
            step={50}
            placeholder={L('不限（全部可卖）', 'Any (all sellable)')}
            value={targetInput}
            onChange={(e) => {
              const raw = e.target.value;
              setTargetInput(raw);
              const num = Number(raw);
              if (!raw.trim() || !Number.isFinite(num) || num <= 0) {
                setOverrides({});
                updateOption('targetDucats', null);
              } else {
                setOverrides({});
                updateOption('targetDucats', Math.round(num));
              }
            }}
          />
        </div>
        <div className="dcPresetGroup" role="group" aria-label={L('快捷目标', 'Quick targets')}>
          {TARGET_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={
                options.targetDucats === preset && !hasOverrides ? 'is-active' : undefined
              }
              onClick={() => applyTargetPreset(preset)}
            >
              {preset.toLocaleString()}
            </button>
          ))}
          <button
            type="button"
            className={options.targetDucats === null && !hasOverrides ? 'is-active' : undefined}
            onClick={() => applyTargetPreset(null)}
          >
            {L('全部可卖', 'All sellable')}
          </button>
          <button type="button" onClick={clearAllSelected}>
            {L('清零', 'Clear')}
          </button>
          {hasOverrides && (
            <button
              type="button"
              className="dcResetOverrideBtn"
              onClick={() => setOverrides({})}
            >
              {L('恢复推荐', 'Reset picks')}
            </button>
          )}
        </div>

        {!baroPresent && activeBaroTrader && baroTargetIso && (
          <span className="dcBaroUpcomingPill">
            <img src="/reference/ui/ducats.png" alt="" />
            <span>
              {L('虚空商人：', 'Baro: ') + countdown(baroTargetIso, nowMs, en)}
            </span>
          </span>
        )}
      </div>

      {rulesOpen && (
        <div className="dcRulesBar">
          <div className="dcSwitchGroup">
            <label className="dcSwitchChip">
              <input
                type="checkbox"
                role="switch"
                checked={options.keepCrafting}
                onChange={(e) => updateOption('keepCrafting', e.target.checked)}
              />
              <span>{L('制造预留', 'Keep crafting')}</span>
            </label>
            <label className="dcSwitchChip">
              <input
                type="checkbox"
                role="switch"
                checked={options.keepListed}
                onChange={(e) => updateOption('keepListed', e.target.checked)}
              />
              <span>{L('保留已挂单', 'Keep listed')}</span>
            </label>
            <label className="dcSwitchChip">
              <input
                type="checkbox"
                role="switch"
                checked={options.keepCompleteSets}
                onChange={(e) => updateOption('keepCompleteSets', e.target.checked)}
              />
              <span>{L('保留完整套装', 'Keep full sets')}</span>
            </label>
            <label className="dcSwitchChip">
              <input
                type="checkbox"
                role="switch"
                checked={options.keepFavorites}
                onChange={(e) => updateOption('keepFavorites', e.target.checked)}
              />
              <span>{L('保留收藏', 'Keep favorites')}</span>
            </label>
            <label className="dcSwitchChip">
              <input
                type="checkbox"
                role="switch"
                checked={options.keepVaulted}
                onChange={(e) => updateOption('keepVaulted', e.target.checked)}
              />
              <span>{L('保留已入库', 'Keep vaulted')}</span>
            </label>
          </div>
          <div className="dcNumericRules">
            <label className="dcNumField">
              <span>{L('至少保留', 'Min keep')}</span>
              <input
                type="number"
                min={0}
                max={10}
                step={1}
                value={options.minKeep}
                onChange={(e) => {
                  const v = Math.max(0, Math.min(10, Math.floor(Number(e.target.value) || 0)));
                  updateOption('minKeep', v);
                }}
              />
            </label>
            <label className="dcNumField">
              <span>{L('白金上限', 'Max plat')}</span>
              <input
                type="number"
                min={1}
                max={9999}
                step={1}
                placeholder={L('不限', 'Any')}
                value={maxPlatInput}
                onChange={(e) => {
                  const raw = e.target.value;
                  setMaxPlatInput(raw);
                  const v = Number(raw);
                  updateOption(
                    'maxUnitPlat',
                    raw.trim() && Number.isFinite(v) && v > 0 ? Math.round(v) : null,
                  );
                }}
              />
              <em>p</em>
            </label>
          </div>
        </div>
      )}

      <div className="dcTableToolbar">
        <div className="dcTabs" role="tablist" aria-label={L('筛选视图', 'Filter view')}>
          {tabItems.map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={'dcTabBtn motionTabBtn' + (tab === key ? ' is-selected' : '')}
              onClick={() => setTab(key)}
            >
              {tab === key && <TabPill layoutId="ducats-calc-tab-pill" />}
              <span className="motionTabLabel">{label}</span>
              <b>{count}</b>
            </button>
          ))}
        </div>
        <div className="dcTableActions">
          <div className="dcSortBox">
            <button
              type="button"
              aria-label={L('反转排序', 'Reverse sort')}
              title={
                options.descending ? L('从高到低', 'Descending') : L('从低到高', 'Ascending')
              }
              onClick={() => updateOption('descending', !options.descending)}
            >
              <HamburgerMenuIcon
                style={{ transform: options.descending ? undefined : 'rotate(180deg)' }}
              />
            </button>
            <ThemeSelect
              label={L('排序方式', 'Sort by')}
              value={options.sort}
              onChange={(v) => updateOption('sort', v as DucatsSortKey)}
              options={sortOptions}
            />
          </div>
        </div>
      </div>

      <div className="dcTableWrap">
        <div className="dcTableHead">
          <span>#</span>
          <span>{L('Prime 部件', 'Prime part')}</span>
          <span className="is-num">{L('杜卡德', 'Ducats')}</span>
          <span className="is-num">{L('WM 均价', 'WM plat')}</span>
          <span className="is-num">{L('杜卡德/白金', 'Ducats/Plat')}</span>
          <span className="is-num">{L('库存 / 可卖', 'Owned / Safe')}</span>
          <span className="is-num">{L('卖出数量', 'Sell qty')}</span>
        </div>

        {visibleRows.length === 0 ? (
          <div className="dcEmpty">
            <img src="/reference/ui/ducats.png" alt="" />
            <p>
              {!counts
                ? L('等待库存数据同步', 'Waiting for inventory snapshot')
                : tab === 'actionable'
                  ? L(
                      '当前规则下没有可安全出售的 Prime 部件',
                      'No sellable Prime parts under current reserve rules',
                    )
                  : L('没有符合条件的部件', 'No matching Prime parts')}
            </p>
          </div>
        ) : (
          <div className="dcTableBody">
            {visibleRows.map((row, idx) => {
              const catalogItem = byId.get(row.id);
              const parentItem = row.parentId ? byId.get(row.parentId) : undefined;
              const artItem = parentItem ?? catalogItem;
              const isRowCopied = copiedRowId === row.id;
              return (
                <div
                  key={row.id}
                  className={
                    'dcRow' +
                    (row.planQty > 0 ? ' is-picked' : '') +
                    (row.sellable <= 0 || row.blockedByPriceCap ? ' is-reserved' : '')
                  }
                >
                  <span
                    className="dcRankCell"
                    title={row.wmRank ? `WM #${row.wmRank}` : undefined}
                  >
                    {idx + 1}
                  </span>

                  <div className="dcItemCell">
                    <div className="dcItemArt">
                      <Artwork item={artItem} />
                    </div>
                    <div className="dcItemMeta">
                      <button
                        type="button"
                        className={'dcItemNameBtn cardCopyName' + (isRowCopied ? ' is-copied' : '')}
                        title={
                          (en ? 'Click to copy search name: ' : '点击复制搜索名：') + row.name
                        }
                        onClick={() => copySingleRowName(row)}
                      >
                        <span>{row.name}</span>
                        {isRowCopied && (
                          <em className="dcCopiedTag">{L('已复制', 'Copied')}</em>
                        )}
                      </button>
                      <div className="dcBadges">
                        {row.vaulted === true && (
                          <span className="dcBadge is-vaulted">
                            <img src="/reference/ui/vaulted.png" alt="" />
                            {L('已入库', 'Vaulted')}
                          </span>
                        )}
                        {row.favorite && (
                          <span className="dcBadge is-fav">
                            <img src="/reference/ui/star2.png" alt="" />
                            {L('收藏', 'Fav')}
                          </span>
                        )}
                        {row.wmRank !== null && row.wmRank <= 50 && (
                          <span className="dcBadge is-wm">WM #{row.wmRank}</span>
                        )}
                        {row.reserveReasons.map((reason) => (
                          <span key={reason} className="dcBadge is-reserve">
                            {reserveReasonLabel(reason, en)}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="dcNumCell is-ducat">
                    <img src="/reference/ui/ducats.png" alt="" />
                    <strong>{row.unitDucats}</strong>
                  </div>

                  <div className="dcNumCell is-plat">
                    {row.unitPlat !== null ? (
                      <>
                        <img src="/reference/ui/platinum.png" alt="" />
                        <strong>
                          {row.unitPlat < 10 ? row.unitPlat.toFixed(1) : Math.round(row.unitPlat)}
                        </strong>
                        {row.volume !== null && (
                          <small title={L('成交量', 'Volume')}>· {row.volume}</small>
                        )}
                      </>
                    ) : (
                      <span className="dcMuted">—</span>
                    )}
                  </div>

                  <div className="dcRatioCell">
                    {row.ducatsPerPlat !== null ? (
                      <div className="dcRatioStack">
                        <span className={'dcTierPill is-' + row.tier}>
                          <strong>{row.ducatsPerPlat.toFixed(1)}</strong>
                          <small>{tierLabel(row.tier, en)}</small>
                        </span>
                        {row.tier === 'keep' && row.slug && (
                          <button
                            type="button"
                            className="dcSellPlatBtn"
                            onClick={() =>
                              openInventoryTrade({
                                id: row.id,
                                slug: row.slug!,
                                name: row.name,
                                englishName: row.englishName,
                                platform,
                              })
                            }
                          >
                            <img src="/reference/ui/platinum.png" alt="" />
                            <span>{L('卖白金 ›', 'Sell plat ›')}</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="dcMuted">—</span>
                    )}
                  </div>

                  <div className="dcStockCell">
                    <strong>
                      {row.owned} / <em>{row.sellable}</em>
                    </strong>
                    {row.reserved > 0 && (
                      <small>{L(`留 ${row.reserved}`, `Keep ${row.reserved}`)}</small>
                    )}
                  </div>

                  <div className="dcQtyCell">
                    <div className="dcStepper">
                      <button
                        type="button"
                        aria-label={L('减少数量', 'Decrease quantity')}
                        disabled={row.planQty <= 0}
                        onClick={() => setRowQty(row, row.planQty - 1)}
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={row.owned}
                        aria-label={L(
                          `${row.name} 卖出数量`,
                          `Sell quantity for ${row.name}`,
                        )}
                        value={row.planQty}
                        onChange={(e) => setRowQty(row, Number(e.target.value) || 0)}
                      />
                      <button
                        type="button"
                        aria-label={L('增加数量', 'Increase quantity')}
                        disabled={row.planQty >= row.owned}
                        onClick={() => setRowQty(row, row.planQty + 1)}
                      >
                        +
                      </button>
                      <button
                        type="button"
                        className="dcMaxBtn"
                        disabled={row.sellable <= 0 || row.planQty === row.sellable}
                        onClick={() => setRowQty(row, row.sellable)}
                        title={L(
                          `设为安全可卖上限 (${row.sellable})`,
                          `Set to safe max (${row.sellable})`,
                        )}
                      >
                        {L('全卖', 'Max')}
                      </button>
                    </div>
                    {row.planQty > 0 && (
                      <small className="dcRowSubtotal">
                        +{row.planDucats.toLocaleString()}D
                        {row.planPlat !== null ? ` · ~${Math.round(row.planPlat)}p` : ''}
                      </small>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {!native && kioskOpen && createPortal(<DucatsKioskHud inlineFloating />, document.body)}
    </section>
  );
}
