import { useDraggable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { Crosshair, Search, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useState, type RefObject } from 'react';
import {
  LOADOUT_ARCANE_ARTWORK_FALLBACK,
  LOADOUT_MOD_ARTWORK_FALLBACK,
  filterLoadoutTrayItems,
  getAvailableTrayTabs,
  type LoadoutTrayEntry,
  type LoadoutTraySort,
  type LoadoutTrayTab,
} from '../assistant/loadoutBuilderModel.ts';
import type {
  LoadoutCatalogItem,
  LoadoutInventoryInput,
  ModPolarity,
  ResolvedBuildLoadout,
} from '../assistant/loadoutModel.ts';
import PolarityIcon, { POLARITY_LABELS } from '../assistant/ui/PolarityIcon.tsx';
import type { PlannerMod } from '../modPlannerModel.ts';
import { TabPill } from '../MotionProvider.tsx';
import ThemeSelect from '../ThemeSelect.tsx';
import type { Riven } from '../rivenModel.ts';
import { searchText } from '../searchText.ts';
import { LoadoutCardArtwork, type LoadoutDragData } from './LoadoutModCard.tsx';

export interface LoadoutModTrayProps {
  resolved: ResolvedBuildLoadout;
  equipment?: LoadoutCatalogItem;
  catalog: readonly LoadoutCatalogItem[];
  plannerMods: readonly PlannerMod[];
  itemDetails: Readonly<Record<string, { description?: string }>>;
  inventory: LoadoutInventoryInput;
  en: boolean;
  targetedSlotIndex: number | null;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  onClearTargetSlot: () => void;
  onEquipTrayEntry: (entry: LoadoutTrayEntry) => void;
  onEquipRiven?: (rivenId: string) => void;
  onHoverEntry?: (entry: LoadoutTrayEntry | null) => void;
  onOpenCustomRivenModal?: () => void;
}

const TRAY_PAGE_SIZE = 60;

const RIVEN_VARIANT_RE =
  /\b(prime|kuva|tenet|prisma|vandal|wraith|coda|incarnon|dex|vaykor|telos|synoid|secura|rakta|sancti|mara|mutalist|carmine|ceti|umbra)\b/g;

export function normalizeRivenWeaponBase(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\bmk1-/g, '')
    .replace(RIVEN_VARIANT_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveRivenKey(riven: Pick<Riven, 'id'>, fallbackIndex: number): string {
  return riven.id?.trim() ? riven.id : `riven-${fallbackIndex}`;
}

export function doesRivenMatchEquipment(
  riven: Pick<Riven, 'veiled' | 'weaponName' | 'weaponSlug' | 'name' | 'weaponPreviews'>,
  equipment: { id?: string; name: string; zh?: string },
): boolean {
  if (riven.veiled) return false;
  if (
    equipment.id &&
    riven.weaponPreviews?.some(preview => preview.weaponId === equipment.id)
  ) {
    return true;
  }
  const eqBase = normalizeRivenWeaponBase(equipment.name);
  const eqZh = normalizeRivenWeaponBase(equipment.zh ?? '');

  const candidates: string[] = [];
  if (riven.weaponName?.trim()) candidates.push(riven.weaponName);
  if (riven.weaponSlug?.trim()) candidates.push(riven.weaponSlug);
  if (riven.weaponPreviews?.length) {
    for (const preview of riven.weaponPreviews) {
      if (preview.weaponName?.trim()) candidates.push(preview.weaponName);
    }
  }
  if (candidates.length === 0 && riven.name?.trim()) {
    candidates.push(riven.name);
  }

  for (const candidate of candidates) {
    const targetNorm = normalizeRivenWeaponBase(candidate);
    if (targetNorm.length < 2) continue;
    if (eqBase.length >= 2 && targetNorm === eqBase) return true;
    if (eqZh.length >= 2 && targetNorm === eqZh) return true;
  }
  return false;
}

const TRAY_POLARITY_FILTERS: readonly (ModPolarity | 'all')[] = [
  'all',
  'madurai',
  'vazarin',
  'naramon',
  'zenurik',
  'unairu',
  'penjaga',
  'umbra',
];

const TAB_LABELS: Readonly<Record<LoadoutTrayTab, { zh: string; en: string }>> = {
  all: { zh: '全部', en: 'All' },
  aura: { zh: '光环', en: 'Aura' },
  stance: { zh: '架势', en: 'Stance' },
  posture: { zh: '姿态', en: 'Posture' },
  exilus: { zh: '特殊功能', en: 'Exilus' },
  riven: { zh: '紫卡', en: 'Rivens' },
  arcane: { zh: '赋能', en: 'Arcanes' },
  owned: { zh: '已拥有', en: 'Owned' },
  missing: { zh: '未拥有', en: 'Missing' },
};

function DraggableTrayModCard({
  entry,
  en,
  onEquip,
  onHover,
}: {
  entry: LoadoutTrayEntry;
  en: boolean;
  onEquip: (entry: LoadoutTrayEntry) => void;
  onHover?: (entry: LoadoutTrayEntry | null) => void;
}) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const blocked = entry.status === 'equipped' || entry.status === 'conflict';
  const dragData: LoadoutDragData = { kind: 'tray', entry };
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `tray:${entry.item.id}`,
    data: dragData,
    disabled: blocked,
  });

  const dragStyle = transform
    ? { transform: CSS.Translate.toString(transform) }
    : undefined;

  const badgeText =
    entry.status === 'equipped'
      ? L('已装备', 'Equipped')
      : entry.status === 'conflict'
        ? L('互斥', 'Conflict')
        : entry.owned
          ? entry.ownedHighestRank !== null
            ? `R${entry.ownedHighestRank}`
            : L('已有', 'Owned')
          : L('未有', 'Missing');

  const badgeCls =
    entry.status === 'equipped'
      ? 'is-equipped'
      : entry.status === 'conflict'
        ? 'is-conflict'
        : entry.owned
          ? 'is-owned'
          : '';

  const drainLabel = entry.isArcane
    ? `R${entry.maxRank}`
    : `${entry.isBonusSlotMod ? '+' : ''}${entry.maxDrain}`;

  const titleHint =
    entry.status === 'conflict' && entry.conflictWithName
      ? L(`与 ${entry.conflictWithName} 互斥`, `Conflicts with ${entry.conflictWithName}`)
      : entry.effectPreview || entry.displayName;

  return (
    <div
      ref={setNodeRef}
      style={dragStyle}
      data-dnd-dragging={isDragging ? 'true' : undefined}
      className={`mlbTrayCardDragRoot ${isDragging ? 'is-dragging' : ''}`}
    >
      <button
        type="button"
        disabled={blocked}
        title={titleHint}
        className={[
          'mlbTrayCard',
          `is-rarity-${entry.rarityTier}`,
          entry.owned ? 'is-owned' : '',
          entry.status === 'equipped' ? 'is-equipped' : '',
          entry.status === 'conflict' ? 'is-conflict' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onClick={() => {
          if (!blocked) onEquip(entry);
        }}
        onMouseEnter={() => {
          if (!blocked && onHover) onHover(entry);
        }}
        onMouseLeave={() => {
          if (onHover) onHover(null);
        }}
        {...(blocked ? {} : attributes)}
        {...(blocked ? {} : listeners)}
      >
        {entry.cardImage && (
          <LoadoutCardArtwork
            src={entry.cardImage}
            fallbacks={entry.cardImageFallbacks}
            defaultFallback={
              entry.isArcane ? LOADOUT_ARCANE_ARTWORK_FALLBACK : LOADOUT_MOD_ARTWORK_FALLBACK
            }
            className="mlbTrayCardArt"
          />
        )}
        <div className="mlbTrayCardScrim" />
        <div className="mlbTrayCardTop">
          <span className="mlbTrayDrain">
            <span>{drainLabel}</span>
            {entry.polarity !== 'none' && <PolarityIcon polarity={entry.polarity} size={11} />}
          </span>
          <span className={`mlbTrayOwnBadge ${badgeCls}`}>{badgeText}</span>
        </div>
        <div className="mlbTrayCardBot">
          <strong className="mlbTrayName">{entry.displayName}</strong>
          {entry.effectPreview && (
            <span className="mlbTrayPreview">
              {entry.effectPreview
                .replace(/\\n/g, ' · ')
                .replace(/\n/g, ' · ')
                .replace(/<[^>]+>/g, '')}
            </span>
          )}
        </div>
      </button>
    </div>
  );
}

function DraggableTrayRivenCard({
  riven,
  rivenId,
  equipped,
  en,
  onEquipRiven,
}: {
  riven: Riven;
  rivenId: string;
  equipped: boolean;
  en: boolean;
  onEquipRiven?: (rivenId: string) => void;
}) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const dragData: LoadoutDragData = { kind: 'riven', riven };
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `riven:${rivenId}`,
    data: dragData,
    disabled: equipped,
  });

  const dragStyle = transform
    ? { transform: CSS.Translate.toString(transform) }
    : undefined;

  const statsLine = riven.attributes
    .slice(0, 3)
    .map(st => `${st.positive ? '+' : '-'}${Math.abs(st.value)} ${st.name}`)
    .join(' · ');

  return (
    <div
      ref={setNodeRef}
      style={dragStyle}
      data-dnd-dragging={isDragging ? 'true' : undefined}
      className={`mlbTrayCardDragRoot ${isDragging ? 'is-dragging' : ''}`}
    >
      <button
        type="button"
        disabled={equipped}
        title={statsLine}
        className={`mlbTrayCard is-rarity-riven is-owned ${equipped ? 'is-equipped' : ''}`}
        onClick={() => {
          if (!equipped) onEquipRiven?.(rivenId);
        }}
        {...(equipped ? {} : attributes)}
        {...(equipped ? {} : listeners)}
      >
        <div className="mlbTrayCardScrim" />
        <div className="mlbTrayCardTop">
          <span className="mlbTrayDrain">
            <Sparkles size={10} />
            <span>18</span>
          </span>
          <span className={`mlbTrayOwnBadge ${equipped ? 'is-equipped' : 'is-owned'}`}>
            {equipped ? L('已装备', 'Equipped') : L('紫卡', 'Riven')}
          </span>
        </div>
        <div className="mlbTrayCardBot">
          <strong className="mlbTrayName">{riven.weaponName || riven.name}</strong>
          {statsLine && <span className="mlbTrayPreview">{statsLine}</span>}
        </div>
      </button>
    </div>
  );
}

export default function LoadoutModTray({
  resolved,
  equipment,
  catalog,
  plannerMods,
  itemDetails,
  inventory,
  en,
  targetedSlotIndex,
  searchInputRef,
  onClearTargetSlot,
  onEquipTrayEntry,
  onEquipRiven,
  onHoverEntry,
  onOpenCustomRivenModal,
}: LoadoutModTrayProps) {
  const L = (zh: string, english: string) => (en ? english : zh);

  const [query, setQuery] = useState('');
  const [tab, setTab] = useState<LoadoutTrayTab>('all');
  const [polarityFilter, setPolarityFilter] = useState<ModPolarity | 'all'>('all');
  const [sort, setSort] = useState<LoadoutTraySort>('owned');
  const [limit, setLimit] = useState(TRAY_PAGE_SIZE);

  const resolvedEquipment: LoadoutCatalogItem = useMemo(
    () =>
      equipment ??
      catalog.find(item => item.id === resolved.equipment.id) ?? {
        id: resolved.equipment.id,
        name: resolved.equipment.name,
        zh: resolved.equipment.zh,
        category: resolved.equipment.category,
        image: resolved.equipment.image,
      },
    [equipment, catalog, resolved.equipment],
  );

  const targetSlot = useMemo(
    () =>
      targetedSlotIndex !== null
        ? resolved.slots.find(s => s.slotIndex === targetedSlotIndex) ?? null
        : null,
    [resolved.slots, targetedSlotIndex],
  );

  const ownedMatchingRivens = useMemo(() => {
    const allRivens = inventory?.rivens ?? [];
    if (allRivens.length === 0) return [];
    const matched: { riven: Riven; rivenId: string }[] = [];
    for (let idx = 0; idx < allRivens.length; idx += 1) {
      const rv = allRivens[idx];
      if (doesRivenMatchEquipment(rv, resolvedEquipment)) {
        matched.push({ riven: rv, rivenId: resolveRivenKey(rv, idx) });
      }
    }
    return matched;
  }, [inventory?.rivens, resolvedEquipment]);

  const hasPosture = useMemo(
    () => resolved.slots.some(s => s.slotKind === 'posture'),
    [resolved.slots],
  );

  const availableTabs = useMemo(
    () =>
      getAvailableTrayTabs(resolved.templateId, {
        hasPosture,
        hasRivens: ownedMatchingRivens.length > 0,
      }),
    [resolved.templateId, hasPosture, ownedMatchingRivens.length],
  );

  useEffect(() => {
    setLimit(TRAY_PAGE_SIZE);
  }, [query, tab, polarityFilter, sort, targetedSlotIndex, resolved.equipment.id]);

  useEffect(() => {
    if (!availableTabs.includes(tab)) {
      setTab('all');
    }
  }, [availableTabs, tab]);

  useEffect(() => {
    if (!targetSlot) return;
    if (targetSlot.slotKind === 'arcane' && availableTabs.includes('arcane')) {
      setTab('arcane');
    } else if (targetSlot.slotKind === 'aura' && availableTabs.includes('aura')) {
      setTab('aura');
    } else if (targetSlot.slotKind === 'stance' && availableTabs.includes('stance')) {
      setTab('stance');
    } else if (targetSlot.slotKind === 'posture' && availableTabs.includes('posture')) {
      setTab('posture');
    } else if (targetSlot.slotKind === 'exilus' && availableTabs.includes('exilus')) {
      setTab('exilus');
    } else if (
      targetSlot.slotKind === 'main' &&
      (tab === 'arcane' ||
        tab === 'aura' ||
        tab === 'stance' ||
        tab === 'posture' ||
        tab === 'exilus')
    ) {
      setTab('all');
    }
  }, [targetSlot, availableTabs]);

  const filteredRivens = useMemo(() => {
    if (tab !== 'riven') return [];
    const q = query.trim();
    if (!q) return ownedMatchingRivens;
    return ownedMatchingRivens.filter(({ riven: rv }) =>
      searchText(
        q,
        rv.weaponName ?? '',
        rv.name ?? '',
        rv.attributes.map(a => a.name).join(' '),
      ),
    );
  }, [tab, query, ownedMatchingRivens]);

  const equippedRivenIds = useMemo(
    () =>
      new Set(
        resolved.slots
          .filter(s => s.rivenId && (!targetSlot || s.slotIndex !== targetSlot.slotIndex))
          .map(s => s.rivenId as string),
      ),
    [resolved.slots, targetSlot],
  );

  const trayResult = useMemo(() => {
    if (tab === 'riven') {
      return { items: [] as LoadoutTrayEntry[], totalMatched: filteredRivens.length };
    }
    return filterLoadoutTrayItems({
      catalog,
      equipment: resolvedEquipment,
      resolved,
      plannerMods,
      itemDetails,
      inventory,
      query,
      tab,
      polarityFilter,
      sort,
      targetSlot,
      en,
      limit,
    });
  }, [
    tab,
    filteredRivens.length,
    catalog,
    resolvedEquipment,
    resolved,
    plannerMods,
    itemDetails,
    inventory,
    query,
    polarityFilter,
    sort,
    targetSlot,
    en,
    limit,
  ]);

  const targetSlotSummary = useMemo(() => {
    if (!targetSlot) return '';
    const kindNames: Record<string, { zh: string; en: string }> = {
      aura: { zh: '光环槽', en: 'Aura Slot' },
      stance: { zh: '架势槽', en: 'Stance Slot' },
      posture: { zh: '姿态槽', en: 'Posture Slot' },
      exilus: { zh: '特殊功能槽', en: 'Exilus Slot' },
      arcane: { zh: '赋能槽', en: 'Arcane Slot' },
      main: { zh: `MOD 槽位 ${targetSlot.slotIndex + 1}`, en: `Mod Slot ${targetSlot.slotIndex + 1}` },
    };
    const base = kindNames[targetSlot.slotKind] ?? kindNames.main;
    const pol =
      targetSlot.slotPolarity !== 'none'
        ? ` · ${en ? POLARITY_LABELS[targetSlot.slotPolarity].en : POLARITY_LABELS[targetSlot.slotPolarity].zh}`
        : '';
    return `${en ? base.en : base.zh}${pol}`;
  }, [targetSlot, en]);

  return (
    <div
      className="mlbTray"
      role="region"
      aria-label={L('MOD 与赋能卡片库', 'Mod & Arcane Library')}
    >
      {targetSlot && (
        <div className="mlbTrayTargetBar">
          <span className="mlbHeaderGroup">
            <Crosshair size={13} />
            <span>
              {L(`正在为 [${targetSlotSummary}] 选择兼容卡片`, `Targeting [${targetSlotSummary}]`)}
            </span>
          </span>
          <button
            type="button"
            className="mlbBtn is-compact is-ghost"
            onClick={onClearTargetSlot}
          >
            <X size={12} />
            <span>{L('取消定向', 'Clear Target')}</span>
          </button>
        </div>
      )}

      <div className="mlbTrayToolbar">
        <div className="mlbTraySearch">
          <Search size={13} />
          <input
            ref={searchInputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            aria-label={L('搜索兼容 MOD 或赋能', 'Search compatible mods or arcanes')}
            placeholder={L('搜索 MOD / 赋能 / 属性效果 (按 / 聚焦)…', 'Search mods, arcanes, effects (/ to focus)…')}
          />
          {query && (
            <button
              type="button"
              className="mlbIconBtn"
              aria-label={L('清空搜索', 'Clear search')}
              onClick={() => setQuery('')}
            >
              <X size={12} />
            </button>
          )}
        </div>

        <div className="mlbTrayTabs" role="tablist" aria-label={L('卡片库分类', 'Library categories')}>
          {availableTabs.map(t => {
            const active = tab === t;
            return (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={active}
                className={`mlbTrayTab motionTabBtn ${active ? 'is-active' : ''}`}
                onClick={() => setTab(t)}
              >
                {active && <TabPill layoutId="mlb-tray-tabs" />}
                <span className="motionTabLabel">
                  {en ? TAB_LABELS[t].en : TAB_LABELS[t].zh}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="mlbTraySubRow">
        {tab !== 'arcane' && tab !== 'riven' && (
          <div className="mlbTrayPolStrip" role="group" aria-label={L('按极性筛选', 'Filter by polarity')}>
            {TRAY_POLARITY_FILTERS.map(pol => (
              <button
                key={pol}
                type="button"
                className={`mlbTrayPolBtn ${polarityFilter === pol ? 'is-active' : ''}`}
                aria-pressed={polarityFilter === pol}
                title={
                  pol === 'all'
                    ? L('全部极性', 'All polarities')
                    : en
                      ? POLARITY_LABELS[pol].en
                      : POLARITY_LABELS[pol].zh
                }
                onClick={() => setPolarityFilter(pol)}
              >
                {pol === 'all' ? (
                  L('全极性', 'All')
                ) : (
                  <PolarityIcon polarity={pol} size={12} />
                )}
              </button>
            ))}
          </div>
        )}

        <div className="mlbTrayRightMeta">
          <span className="mlbTrayCount">
            {L(`共 ${trayResult.totalMatched} 项`, `${trayResult.totalMatched} items`)}
          </span>
          {tab !== 'riven' && (
            <ThemeSelect
              className="mlbTraySort"
              label={L('卡片排序', 'Sort cards')}
              value={sort}
              options={[
                ['owned', L('已拥有优先', 'Owned First')],
                ['drain_asc', L('消耗升序', 'Drain ↑')],
                ['drain_desc', L('消耗降序', 'Drain ↓')],
                ['rarity', L('稀有度优先', 'Rarity')],
                ['name', L('名称排序', 'Name A-Z')],
              ]}
              onChange={v => setSort(v as LoadoutTraySort)}
            />
          )}
        </div>
      </div>

      <div className="mlbTrayScroll">
        {tab === 'riven' ? (
          <div>
            {onOpenCustomRivenModal && (
              <div className="mlbSimChips" style={{ marginBottom: 8 }}>
                <button
                  type="button"
                  className="mlbBtn is-compact is-accent"
                  onClick={onOpenCustomRivenModal}
                >
                  <Sparkles size={12} />
                  <span>{L('创建模拟紫卡', 'Create Simulated Riven')}</span>
                </button>
              </div>
            )}
            {filteredRivens.length === 0 ? (
              <p className="mlbTrayEmpty">{L('当前武器暂无匹配的已拥有紫卡', 'No matching owned Rivens for this weapon')}</p>
            ) : (
              <div className="mlbTrayGrid">
                {filteredRivens.map(({ riven: rv, rivenId }) => (
                  <DraggableTrayRivenCard
                    key={rivenId}
                    riven={rv}
                    rivenId={rivenId}
                    equipped={equippedRivenIds.has(rivenId)}
                    en={en}
                    onEquipRiven={onEquipRiven}
                  />
                ))}
              </div>
            )}
          </div>
        ) : trayResult.items.length === 0 ? (
          <p className="mlbTrayEmpty">
            {L('没有符合当前筛选条件的兼容卡片', 'No compatible mods or arcanes match the current filter')}
          </p>
        ) : (
          <>
            <div className="mlbTrayGrid">
              {trayResult.items.map(entry => (
                <DraggableTrayModCard
                  key={entry.item.id}
                  entry={entry}
                  en={en}
                  onEquip={onEquipTrayEntry}
                  onHover={onHoverEntry}
                />
              ))}
            </div>
            {trayResult.totalMatched > trayResult.items.length && (
              <button
                type="button"
                className="mlbBtn is-compact mlbTrayMoreBtn"
                onClick={() => setLimit(prev => prev + TRAY_PAGE_SIZE)}
              >
                {L(
                  `加载更多 (${trayResult.items.length} / ${trayResult.totalMatched})`,
                  `Load more (${trayResult.items.length} / ${trayResult.totalMatched})`,
                )}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
