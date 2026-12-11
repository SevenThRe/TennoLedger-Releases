import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAccounts } from './AccountProvider.tsx';
import { useDropLocation } from './useDropLocation.ts';
import { compressImageFileForAssistant } from './assistant/imageImportRuntime.ts';
import {
  clearLoadoutDraftSlots,
  computeHoverLoadoutDiff,
  duplicateLoadoutDraft,
  findFirstCompatibleEmptySlotIndex,
  findNextEmptySlotIndex,
  parseOverframeUrlHint,
  swapLoadoutSlotMods,
  swapLoadoutSlotPolarities,
  type LoadoutTrayEntry,
} from './assistant/loadoutBuilderModel.ts';
import {
  createBlankSlotsForTemplate,
  decodeLoadoutShareCode,
  encodeLoadoutShareCode,
  getModExclusionFamily,
  isModCompatibleWithEquipment,
  resolveBuildLoadout,
  resolveTemplateForCategory,
  type LoadoutCatalogItem,
  type LoadoutCustomRiven,
  type LoadoutDraft,
  type LoadoutSlotDraft,
  type MissingPurchaseItemPlan,
  type ModPolarity,
} from './assistant/loadoutModel.ts';
import {
  LOADOUT_SAVED_EVENT,
  deleteSavedLoadout,
  fetchMissingPurchaseQuotes,
  listSavedLoadouts,
  saveAdoptedLoadout,
  type SavedLoadoutEntry,
} from './assistant/loadoutRuntime.ts';
import {
  loadAssistantStaticData,
  type AssistantStaticData,
  type LiveCollectionWithUpgrades,
} from './assistantRuntime.ts';
import { useEscapeHandler } from './escapeStack.ts';
import LoadoutCompareModal from './loadout/LoadoutCompareModal.tsx';
import LoadoutCustomRivenModal from './loadout/LoadoutCustomRivenModal.tsx';
import {
  LoadoutEquipmentModal,
  LoadoutImportModal,
} from './loadout/LoadoutEquipmentModal.tsx';
import { exportLoadoutAsPng } from './loadout/loadoutSnapshotExport.ts';
import LoadoutHeaderBar from './loadout/LoadoutHeaderBar.tsx';
import LoadoutInventoryDock from './loadout/LoadoutInventoryDock.tsx';
import LoadoutModCanvas, {
  type LoadoutDragData,
  type LoadoutEditMode,
} from './loadout/LoadoutModCanvas.tsx';
import { LoadoutDragOverlayCard } from './loadout/LoadoutModCard.tsx';
import LoadoutModTray from './loadout/LoadoutModTray.tsx';
import LoadoutSavedDrawer from './loadout/LoadoutSavedDrawer.tsx';
import LoadoutStatsSidebar from './loadout/LoadoutStatsSidebar.tsx';
import './loadout/overframeLoadout.css';
import type { PlannerMod } from './modPlannerModel.ts';
import {
  ORDIS_OPEN_WITH_PROMPT_EVENT,
  type OrdisOpenPromptDetail,
} from './ordisModel.ts';
import { useCollectionSnapshot } from './useCollectionSnapshot.ts';

type ModLoadoutBuilderProps = {
  plannerMods: readonly PlannerMod[];
  en: boolean;
  initialDraft?: LoadoutDraft | null;
  onConsumeInitialDraft?: () => void;
  onFavorite?: (id: string, enabled: boolean) => void | Promise<void>;
  onFavoriteMany?: (ids: readonly string[], enabled: boolean) => Promise<number>;
};

type PendingSwitchAction =
  | { kind: 'load'; draft: LoadoutDraft }
  | { kind: 'equip'; equip: LoadoutCatalogItem };

const EQUIP_CAT_SET = new Set([
  'warframe',
  'primary',
  'secondary',
  'melee',
  'sentinel',
  'pet',
  'sentinelweapon',
  'archwing',
  'archgun',
  'archmelee',
  'necramech',
  'amp',
  'k-drive',
  'plexus',
]);

const WIDE_DOCK_MIN_WIDTH = 1380;

function makeBlankDraftForEquipment(equip: LoadoutCatalogItem, en: boolean): LoadoutDraft {
  const templateId = resolveTemplateForCategory(equip.category, equip.name);
  const isBeastClaw = /claws|利爪/i.test(`${equip.name} ${equip.zh ?? ''}`);
  return {
    title: en ? `${equip.name} Build` : `${equip.zh || equip.name} 配卡`,
    equipmentId: equip.id,
    equipmentName: equip.zh || equip.name,
    hasCatalystOrReactor: true,
    slots: createBlankSlotsForTemplate(templateId, isBeastClaw),
  };
}

function parseSlotIndexFromDndId(id: string): number | null {
  if (!id.startsWith('slot:')) return null;
  const num = Number(id.slice(5));
  return Number.isInteger(num) ? num : null;
}

export default function ModLoadoutBuilder({
  plannerMods,
  en,
  initialDraft,
  onConsumeInitialDraft,
  onFavorite,
  onFavoriteMany,
}: ModLoadoutBuilderProps) {
  const L = useCallback((zh: string, english: string) => (en ? english : zh), [en]);
  const { scope: accountScope } = useAccounts();
  const snapshot = useCollectionSnapshot() as LiveCollectionWithUpgrades | null;

  const [staticData, setStaticData] = useState<AssistantStaticData | null>(null);
  const [savedList, setSavedList] = useState<SavedLoadoutEntry[]>([]);
  const [draft, setDraft] = useState<LoadoutDraft | null>(null);
  const [dirty, setDirty] = useState(false);

  const [editMode, setEditMode] = useState<LoadoutEditMode>('build');
  const [targetedSlotIndex, setTargetedSlotIndex] = useState<number | null>(null);
  const [swapSourceSlotIndex, setSwapSourceSlotIndex] = useState<number | null>(null);
  const [activeDragData, setActiveDragData] = useState<LoadoutDragData | null>(null);

  const [savedDrawerOpen, setSavedDrawerOpen] = useState(false);
  const [equipModalOpen, setEquipModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [customRivenModalOpen, setCustomRivenModalOpen] = useState(false);
  const [hoveredTrayEntry, setHoveredTrayEntry] = useState<LoadoutTrayEntry | null>(null);
  const [undoStack, setUndoStack] = useState<LoadoutDraft[]>([]);
  const [redoStack, setRedoStack] = useState<LoadoutDraft[]>([]);
  const [mobileStatsCollapsed, setMobileStatsCollapsed] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<PendingSwitchAction | null>(null);

  const [isWideDock, setIsWideDock] = useState(false);
  const [inlineDockOpen, setInlineDockOpen] = useState(true);
  const [drawerDockOpen, setDrawerDockOpen] = useState(false);

  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [purchasePlans, setPurchasePlans] = useState<MissingPurchaseItemPlan[] | null>(null);
  const [purchaseGen, setPurchaseGen] = useState(0);
  const [purchaseBusy, setPurchaseBusy] = useState(false);
  const [savedLoadedScope, setSavedLoadedScope] = useState<string | null>(null);

  const workspaceRef = useRef<HTMLElement | null>(null);
  const traySearchRef = useRef<HTMLInputElement | null>(null);
  const prevAccountScopeRef = useRef<string>(accountScope);
  const activeAccountScopeRef = useRef<string>(accountScope);
  activeAccountScopeRef.current = accountScope;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );

  useEffect(() => {
    const el = workspaceRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const sync = (width: number) => {
      setIsWideDock(width >= WIDE_DOCK_MIN_WIDTH);
    };
    sync(el.getBoundingClientRect().width);
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        sync(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [Boolean(staticData && draft)]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    let alive = true;
    void loadAssistantStaticData()
      .then(data => {
        if (alive) setStaticData(data);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const refreshSaved = useCallback(async () => {
    const targetScope = accountScope;
    try {
      const list = await listSavedLoadouts(targetScope);
      if (activeAccountScopeRef.current === targetScope) {
        setSavedList(list);
        setSavedLoadedScope(targetScope);
      }
    } catch {
      if (activeAccountScopeRef.current === targetScope) {
        setSavedLoadedScope(targetScope);
      }
    }
  }, [accountScope]);

  useEffect(() => {
    if (prevAccountScopeRef.current !== accountScope) {
      prevAccountScopeRef.current = accountScope;
      setDraft(null);
      setDirty(false);
      setPendingSwitch(null);
      setPurchasePlans(null);
      setTargetedSlotIndex(null);
      setSwapSourceSlotIndex(null);
      setUndoStack([]);
      setRedoStack([]);
      setHoveredTrayEntry(null);
      setEditMode('build');
      setNotice('');
      setSavedList([]);
      setSavedLoadedScope(null);
    }
    void refreshSaved();
  }, [accountScope, refreshSaved]);

  useEffect(() => {
    const onSaved = () => void refreshSaved();
    window.addEventListener(LOADOUT_SAVED_EVENT, onSaved);
    return () => window.removeEventListener(LOADOUT_SAVED_EVENT, onSaved);
  }, [refreshSaved]);

  const equipmentList = useMemo<LoadoutCatalogItem[]>(() => {
    if (!staticData) return [];
    return staticData.catalog.filter(item =>
      EQUIP_CAT_SET.has((item.category ?? '').toLowerCase()),
    );
  }, [staticData]);

  useEffect(() => {
    if (initialDraft) {
      setDraft(initialDraft);
      setDirty(false);
      setPendingSwitch(null);
      setPurchasePlans(null);
      setTargetedSlotIndex(null);
      setSwapSourceSlotIndex(null);
      setUndoStack([]);
      setRedoStack([]);
      setHoveredTrayEntry(null);
      setEditMode('build');
      onConsumeInitialDraft?.();
      return;
    }
    if (!draft && equipmentList.length > 0 && savedLoadedScope === accountScope) {
      if (savedList.length > 0) {
        setDraft(savedList[0].draft);
      } else {
        const defaultEquip =
          equipmentList.find(e => (e.category ?? '').toLowerCase() === 'warframe') ??
          equipmentList[0];
        setDraft(makeBlankDraftForEquipment(defaultEquip, en));
      }
      setDirty(false);
    }
  }, [
    initialDraft,
    onConsumeInitialDraft,
    draft,
    equipmentList,
    savedList,
    savedLoadedScope,
    accountScope,
    en,
  ]);

  const translateDropLocation = useDropLocation(en);

  const resolveDraftWithEnv = useCallback(
    (targetDraft: LoadoutDraft) => {
      if (!staticData) return null;
      return resolveBuildLoadout({
        draft: targetDraft,
        catalog: staticData.catalog,
        inventory: snapshot,
        plannerMods: plannerMods.length > 0 ? plannerMods : staticData.plannerMods,
        tradableSlugs: staticData.tradableSlugs,
        marketPrices: staticData.marketPrices,
        itemDetails: staticData.itemDetails,
        en,
        translateDropLocation,
      });
    },
    [staticData, snapshot, plannerMods, en, translateDropLocation],
  );

  const resolved = useMemo(() => {
    if (!draft) return null;
    return resolveDraftWithEnv(draft);
  }, [draft, resolveDraftWithEnv]);

  const activeEquipment = useMemo<LoadoutCatalogItem | undefined>(() => {
    if (!resolved || !staticData) return undefined;
    return staticData.catalog.find(c => c.id === resolved.equipment.id);
  }, [resolved, staticData]);

  const hoverDiff = useMemo(() => {
    if (!hoveredTrayEntry || !resolved || !draft) return null;
    const targetIdx =
      targetedSlotIndex !== null
        ? targetedSlotIndex
        : findFirstCompatibleEmptySlotIndex(resolved, hoveredTrayEntry.item, activeEquipment ?? resolved.equipment);
    if (targetIdx === null) return null;
    const previewDraft: LoadoutDraft = {
      ...draft,
      slots: draft.slots.map(s =>
        s.slotIndex === targetIdx
          ? {
              ...s,
              itemId: hoveredTrayEntry.item.id,
              rivenId: null,
              customRiven: null,
              targetRank: hoveredTrayEntry.maxRank,
              unresolvedName: undefined,
            }
          : s,
      ),
    };
    const previewResolved = resolveDraftWithEnv(previewDraft);
    if (!previewResolved) return null;
    return computeHoverLoadoutDiff(resolved, previewResolved, hoveredTrayEntry.displayName);
  }, [hoveredTrayEntry, resolved, draft, targetedSlotIndex, activeEquipment, resolveDraftWithEnv]);

  const updateDraft = useCallback((updater: (prev: LoadoutDraft) => LoadoutDraft) => {
    setDraft(prev => {
      if (!prev) return prev;
      const next = updater(prev);
      if (next === prev) return prev;
      setUndoStack(stack => [...stack.slice(-39), prev]);
      setRedoStack([]);
      return next;
    });
    setDirty(true);
    setPurchasePlans(null);
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack(stack => {
      if (stack.length === 0 || !draft) return stack;
      const previous = stack[stack.length - 1];
      setRedoStack(r => [...r.slice(-39), draft]);
      setDraft(previous);
      setDirty(true);
      setPurchasePlans(null);
      return stack.slice(0, -1);
    });
  }, [draft]);

  const handleRedo = useCallback(() => {
    setRedoStack(stack => {
      if (stack.length === 0 || !draft) return stack;
      const next = stack[stack.length - 1];
      setUndoStack(u => [...u.slice(-39), draft]);
      setDraft(next);
      setDirty(true);
      setPurchasePlans(null);
      return stack.slice(0, -1);
    });
  }, [draft]);

  const updateSlot = useCallback(
    (slotIndex: number, updater: (s: LoadoutSlotDraft) => LoadoutSlotDraft) => {
      updateDraft(prev => ({
        ...prev,
        slots: prev.slots.map(s => (s.slotIndex === slotIndex ? updater(s) : s)),
      }));
    },
    [updateDraft],
  );

  const handleSave = useCallback(async (): Promise<boolean> => {
    if (!draft) return false;
    setSaving(true);
    setNotice('');
    try {
      const saved = await saveAdoptedLoadout(accountScope, draft);
      setDraft(saved.draft);
      setDirty(false);
      setNotice(L('配卡已保存至本地账户库', 'Loadout saved to your account library'));
      return true;
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setSaving(false);
    }
  }, [accountScope, draft, L]);

  useEscapeHandler(
    editMode !== 'build' || targetedSlotIndex !== null || swapSourceSlotIndex !== null,
    () => {
      if (editMode !== 'build') {
        setEditMode('build');
        setSwapSourceSlotIndex(null);
        return true;
      }
      if (targetedSlotIndex !== null) {
        setTargetedSlotIndex(null);
        return true;
      }
      return false;
    },
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleSave();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          e.preventDefault();
          handleUndo();
          return;
        }
      }
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z')
      ) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          e.preventDefault();
          handleRedo();
          return;
        }
      }
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !savedDrawerOpen &&
        !equipModalOpen &&
        !importModalOpen
      ) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        e.preventDefault();
        traySearchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSave, handleUndo, handleRedo, savedDrawerOpen, equipModalOpen, importModalOpen]);

  const applyPendingSwitch = useCallback(
    (action: PendingSwitchAction) => {
      if (action.kind === 'load') {
        setDraft(action.draft);
        setSavedDrawerOpen(false);
      } else {
        setDraft(makeBlankDraftForEquipment(action.equip, en));
        setEquipModalOpen(false);
      }
      setDirty(false);
      setPendingSwitch(null);
      setPurchasePlans(null);
      setTargetedSlotIndex(null);
      setSwapSourceSlotIndex(null);
      setUndoStack([]);
      setRedoStack([]);
      setHoveredTrayEntry(null);
      setEditMode('build');
    },
    [en],
  );

  const requestSwitchToSaved = (targetDraft: LoadoutDraft) => {
    if (draft?.id && draft.id === targetDraft.id) {
      setSavedDrawerOpen(false);
      return;
    }
    if (dirty) {
      setPendingSwitch({ kind: 'load', draft: targetDraft });
      return;
    }
    applyPendingSwitch({ kind: 'load', draft: targetDraft });
  };

  const handleSelectEquipment = (equip: LoadoutCatalogItem) => {
    if (dirty && draft && draft.slots.some(s => s.itemId || s.rivenId || s.customRiven)) {
      setEquipModalOpen(false);
      setPendingSwitch({ kind: 'equip', equip });
      return;
    }
    applyPendingSwitch({ kind: 'equip', equip });
  };

  const equipCatalogItemIntoSlot = useCallback(
    (item: LoadoutCatalogItem, slotIndex: number, advanceTarget: boolean) => {
      if (!resolved || !draft) return false;
      const targetSlot = resolved.slots.find(s => s.slotIndex === slotIndex);
      if (!targetSlot) return false;
      const equipCtx = activeEquipment ?? {
        name: resolved.equipment.name,
        zh: resolved.equipment.zh,
        category: resolved.equipment.category,
      };
      if (!isModCompatibleWithEquipment(item, equipCtx, targetSlot.slotKind)) {
        setNotice(L('该卡片与目标槽位不兼容', 'Card is incompatible with the target slot'));
        return false;
      }

      const duplicate = resolved.slots.some(
        s => s.slotIndex !== slotIndex && s.itemId === item.id,
      );
      if (duplicate) {
        setNotice(L('该卡片已在其他槽位装备', 'Already equipped in another slot'));
        return false;
      }

      const isArcane = (item.category ?? '').toLowerCase() === 'arcane';
      if (!isArcane) {
        const family = getModExclusionFamily(item.name);
        if (family) {
          const conflict = resolved.slots.find(
            s =>
              s.slotIndex !== slotIndex &&
              s.slotKind !== 'arcane' &&
              s.itemId &&
              getModExclusionFamily(s.name) === family,
          );
          if (conflict) {
            const cname = en ? conflict.name : conflict.zh || conflict.name;
            setNotice(
              L(`与已装卡片「${cname}」互斥`, `Mutually exclusive with "${cname}"`),
            );
            return false;
          }
        }
      }

      const pMod = (plannerMods.length > 0 ? plannerMods : staticData?.plannerMods ?? []).find(
        m => m.id === item.id,
      );
      const maxRank = isArcane
        ? Math.max(0, item.arcane?.maximumRank ?? 5)
        : Math.max(0, pMod?.maximumRank ?? item.mod?.fusionLimit ?? 5);

      updateSlot(slotIndex, s => ({
        ...s,
        itemId: item.id,
        rivenId: null,
        customRiven: null,
        targetRank: maxRank,
        unresolvedName: undefined,
      }));

      if (advanceTarget) {
        const simulatedSlots = resolved.slots.map(s =>
          s.slotIndex === slotIndex
            ? { ...s, itemId: item.id, rivenId: null, customRiven: null }
            : s,
        );
        const nextIdx = findNextEmptySlotIndex(simulatedSlots, slotIndex, true);
        setTargetedSlotIndex(nextIdx);
      }
      return true;
    },
    [resolved, draft, activeEquipment, plannerMods, staticData, en, L, updateSlot],
  );

  const equipRivenIntoSlot = useCallback(
    (rivenId: string, slotIndex: number, advanceTarget: boolean) => {
      if (!resolved) return false;
      const targetSlot = resolved.slots.find(s => s.slotIndex === slotIndex);
      if (!targetSlot || targetSlot.slotKind !== 'main') {
        setNotice(L('紫卡只能装配到主槽位', 'Rivens can only be equipped in main slots'));
        return false;
      }
      const duplicate = resolved.slots.some(
        s => s.slotIndex !== slotIndex && s.rivenId === rivenId,
      );
      if (duplicate) {
        setNotice(L('该紫卡已在其他槽位装备', 'Riven is already equipped'));
        return false;
      }

      updateSlot(slotIndex, s => ({
        ...s,
        itemId: null,
        rivenId,
        customRiven: null,
        targetRank: 8,
        unresolvedName: undefined,
      }));

      if (advanceTarget) {
        const simulatedSlots = resolved.slots.map(s =>
          s.slotIndex === slotIndex ? { ...s, itemId: null, rivenId, customRiven: null } : s,
        );
        setTargetedSlotIndex(findNextEmptySlotIndex(simulatedSlots, slotIndex, true));
      }
      return true;
    },
    [resolved, L, updateSlot],
  );

  const handleEquipTrayEntry = useCallback(
    (entry: LoadoutTrayEntry) => {
      if (!resolved) return;
      if (targetedSlotIndex !== null) {
        equipCatalogItemIntoSlot(entry.item, targetedSlotIndex, true);
        return;
      }
      const equipCtx = activeEquipment ?? {
        name: resolved.equipment.name,
        zh: resolved.equipment.zh,
        category: resolved.equipment.category,
      };
      const slotIdx = findFirstCompatibleEmptySlotIndex(resolved, entry.item, equipCtx);
      if (slotIdx === null) {
        setNotice(
          L(
            '没有空闲的兼容槽位，请先点击选中目标槽位或拖拽替换',
            'No empty compatible slot available; select a target slot or drag to replace',
          ),
        );
        return;
      }
      equipCatalogItemIntoSlot(entry.item, slotIdx, false);
    },
    [resolved, targetedSlotIndex, activeEquipment, equipCatalogItemIntoSlot, L],
  );

  const handleEquipRiven = useCallback(
    (rivenId: string) => {
      if (!resolved) return;
      if (targetedSlotIndex !== null) {
        equipRivenIntoSlot(rivenId, targetedSlotIndex, true);
        return;
      }
      const emptyMain = resolved.slots.find(
        s => s.slotKind === 'main' && !s.itemId && !s.rivenId && !s.customRiven && !s.unresolvedName,
      );
      if (!emptyMain) {
        setNotice(L('没有空闲主槽位可装配紫卡', 'No empty main slot available for this Riven'));
        return;
      }
      equipRivenIntoSlot(rivenId, emptyMain.slotIndex, false);
    },
    [resolved, targetedSlotIndex, equipRivenIntoSlot, L],
  );

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current as LoadoutDragData | undefined;
    setActiveDragData(data ?? null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragData(null);
    const { active, over } = event;
    if (!over || !draft || !staticData) return;

    const targetSlotIndex = parseSlotIndexFromDndId(String(over.id));
    if (targetSlotIndex === null) return;

    const dragData = active.data.current as LoadoutDragData | undefined;
    if (!dragData) return;

    if (dragData.kind === 'slot') {
      if (dragData.slotIndex === targetSlotIndex) return;
      if (editMode === 'swap') {
        let applied = false;
        updateDraft(prev => {
          const next = swapLoadoutSlotPolarities(prev, dragData.slotIndex, targetSlotIndex);
          if (!next) return prev;
          applied = true;
          return next;
        });
        if (applied) {
          setNotice(L('已交换两个槽位极性', 'Swapped slot polarities'));
        }
        return;
      }
      let swapped = false;
      updateDraft(prev => {
        const next = swapLoadoutSlotMods(
          prev,
          dragData.slotIndex,
          targetSlotIndex,
          staticData.catalog,
          activeEquipment,
        );
        if (!next) return prev;
        swapped = true;
        return next;
      });
      if (!swapped) {
        setNotice(L('这两个槽位类型不兼容，无法互换', 'Incompatible slot types cannot be swapped'));
      }
      return;
    }

    if (dragData.kind === 'tray') {
      equipCatalogItemIntoSlot(dragData.entry.item, targetSlotIndex, false);
      return;
    }

    if (dragData.kind === 'riven') {
      const activeId = String(active.id);
      const rivenId =
        dragData.riven.id?.trim() ||
        (activeId.startsWith('riven:') ? activeId.slice(6) : '');
      if (rivenId) {
        equipRivenIntoSlot(rivenId, targetSlotIndex, false);
      }
    }
  };

  const handleSwapSlotClick = (slotIndex: number) => {
    if (!draft) return;
    if (swapSourceSlotIndex === null) {
      setSwapSourceSlotIndex(slotIndex);
      return;
    }
    if (swapSourceSlotIndex === slotIndex) {
      setSwapSourceSlotIndex(null);
      return;
    }
    const fromIdx = swapSourceSlotIndex;
    setSwapSourceSlotIndex(null);
    let swapped = false;
    updateDraft(prev => {
      const next = swapLoadoutSlotPolarities(prev, fromIdx, slotIndex);
      if (!next) return prev;
      swapped = true;
      return next;
    });
    if (swapped) {
      setNotice(L('已交换槽位极性', 'Swapped slot polarities'));
    }
  };

  const handleAutoFormaMatch = () => {
    if (!resolved) return;
    const byIdx = new Map(resolved.slots.map(s => [s.slotIndex, s]));
    updateDraft(prev => ({
      ...prev,
      slots: prev.slots.map(s => {
        const res = byIdx.get(s.slotIndex);
        if (!res || s.slotKind === 'arcane' || (!s.itemId && !s.rivenId && !s.customRiven)) return s;
        if (res.modPolarity === 'none') return s;
        return { ...s, slotPolarity: res.modPolarity };
      }),
    }));
    setNotice(L('已按当前已装 MOD 极性一键匹配槽位极化', 'Auto-matched slot polarities to equipped Mods'));
  };

  const handleResetBuild = (clearPolarities: boolean) => {
    if (!draft) return;
    updateDraft(prev => clearLoadoutDraftSlots(prev, { clearPolarities }));
    setTargetedSlotIndex(null);
    setNotice(
      clearPolarities
        ? L('已清空所有卡片与极性', 'Cleared all cards and polarities')
        : L('已清空所有已装卡片', 'Cleared all equipped cards'),
    );
  };

  const handleDuplicateDraft = (sourceDraft: LoadoutDraft) => {
    setDraft(duplicateLoadoutDraft(sourceDraft, en));
    setDirty(true);
    setPurchasePlans(null);
    setNotice(L('已创建配卡副本（记得点击保存）', 'Created build copy (click Save to keep)'));
  };

  const handleDeleteSaved = async (id: string) => {
    await deleteSavedLoadout(accountScope, id);
    await refreshSaved();
    if (draft?.id === id) {
      setDraft(prev => (prev ? { ...prev, id: undefined } : prev));
    }
  };

  const handleCopyShareCode = async () => {
    if (!draft) return;
    const code = encodeLoadoutShareCode(draft);
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      setNotice(L('无法写入剪贴板，请手动重试', 'Could not copy to clipboard'));
    }
  };

  const handleImportPasteImage = async (file: File) => {
    try {
      const compressed = await compressImageFileForAssistant(file);
      window.dispatchEvent(
        new CustomEvent<OrdisOpenPromptDetail>(ORDIS_OPEN_WITH_PROMPT_EVENT, {
          detail: {
            prompt: L(
              '请识别这张截图中的装备与所有 MOD/赋能，生成可视化配卡卡片并核对我的库存缺口。',
              'Identify the equipment and all Mods/Arcanes in this screenshot, render a visual loadout card, and reconcile with my inventory.',
            ),
            autoSend: true,
            images: [
              {
                id: compressed.id,
                name: file.name || `build-${Date.now()}.webp`,
                mimeType: compressed.mimeType,
                dataUrl: compressed.dataUrl,
              },
            ],
          },
        }),
      );
      setImportModalOpen(false);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportSubmit = (text: string) => {
    if (text.startsWith('TLB1:')) {
      const decoded = decodeLoadoutShareCode(text, staticData?.catalog ?? [], en);
      if (decoded) {
        setDraft(decoded);
        setDirty(true);
        setImportModalOpen(false);
        setNotice(L('已导入分享码配卡（记得点击保存）', 'Imported loadout from share code (click Save to keep)'));
        return;
      }
      setNotice(L('分享码无效或已损坏', 'Invalid or corrupted TLB1 share code'));
      return;
    }

    const overframeHint = parseOverframeUrlHint(text);
    window.dispatchEvent(
      new CustomEvent<OrdisOpenPromptDetail>(ORDIS_OPEN_WITH_PROMPT_EVENT, {
        detail: {
          prompt: overframeHint
            ? L(
                `请抓取并解析这个 Overframe 配卡链接（装备：${overframeHint.equipmentSlug}，标题：${overframeHint.buildSlug || overframeHint.buildId}），并用 propose_build_loadout 生成可视化配卡卡片：\n${overframeHint.url}`,
                `Fetch and parse this Overframe build URL (equipment: ${overframeHint.equipmentSlug}, build: ${overframeHint.buildSlug || overframeHint.buildId}) and call propose_build_loadout to render a validated loadout card:\n${overframeHint.url}`,
              )
            : L(
                `请帮我把下面这段配卡文本解析并用 propose_build_loadout 生成可视化配卡卡片：\n\n${text}`,
                `Please parse this build text and call propose_build_loadout to render a validated loadout card:\n\n${text}`,
              ),
          autoSend: true,
        },
      }),
    );
    setImportModalOpen(false);
  };

  const handleApplyCustomRiven = (customRiven: LoadoutCustomRiven) => {
    if (!resolved) return;
    const mainTarget =
      targetedSlotIndex !== null &&
      resolved.slots.find(s => s.slotIndex === targetedSlotIndex)?.slotKind === 'main'
        ? targetedSlotIndex
        : (resolved.slots.find(
            s => s.slotKind === 'main' && !s.itemId && !s.riven && !s.rivenId && !s.customRiven,
          )?.slotIndex ??
            resolved.slots.find(s => s.slotKind === 'main')?.slotIndex ??
            null);
    if (mainTarget === null) return;
    updateSlot(mainTarget, s => ({
      ...s,
      itemId: null,
      rivenId: null,
      customRiven,
      targetRank: customRiven.rank ?? 8,
      unresolvedName: undefined,
    }));
    setNotice(L('已装配模拟紫卡', 'Equipped simulated Riven'));
  };

  const handleJumpToEquipmentId = (equipmentId: string) => {
    if (!staticData) return;
    const hit = staticData.catalog.find(
      c => c.id === equipmentId || c.id.replace('/Lotus/StoreItems/', '/Lotus/') === equipmentId,
    );
    if (!hit) {
      setNotice(L('未在目录中找到对应显赫武器', 'Exalted weapon not found in catalog'));
      return;
    }
    if (dirty) {
      setPendingSwitch({ kind: 'equip', equip: hit });
    } else {
      applyPendingSwitch({ kind: 'equip', equip: hit });
    }
  };

  const handleAskOrdisOptimize = () => {
    if (!resolved) return;
    const equipName = en
      ? resolved.equipment.name
      : resolved.equipment.zh || resolved.equipment.name;
    const equippedMods = resolved.slots
      .filter(s => s.itemId)
      .map(s => `${en ? s.name : s.zh || s.name}(R${s.targetRank})`)
      .join('、');
    window.dispatchEvent(
      new CustomEvent<OrdisOpenPromptDetail>(ORDIS_OPEN_WITH_PROMPT_EVENT, {
        detail: {
          prompt: L(
            `请结合我的库存和当前版本环境，评估并优化我的「${equipName}」配卡（当前已装：${equippedMods || '空配卡'}），给出改进建议并生成新版可视化配卡卡片。`,
            `Review and optimize my "${equipName}" build (currently: ${equippedMods || 'empty'}) using my real inventory and latest meta, then render an improved loadout card.`,
          ),
          autoSend: true,
        },
      }),
    );
  };

  const handleStartMissingPurchase = async () => {
    if (!resolved || purchaseBusy) return;
    const missingTradable = resolved.slots.filter(
      s => s.status === 'missing_tradable' && s.itemId && s.marketSlug,
    );
    if (missingTradable.length === 0) return;
    setPurchaseBusy(true);
    try {
      const plans = await fetchMissingPurchaseQuotes({
        items: missingTradable.map(s => ({
          itemId: s.itemId!,
          nameEn: s.name,
          nameZh: s.zh || s.name,
          slug: s.marketSlug!,
          category: s.slotKind === 'arcane' ? 'arcane' : 'mod',
          targetRank: s.targetRank,
          maxRank: s.maxRank,
          referencePrice: s.estimatedPrice,
          rankMode: 'r0',
        })),
        defaultRankMode: 'r0',
      });
      setPurchasePlans(plans);
      setPurchaseGen(g => g + 1);
    } finally {
      setPurchaseBusy(false);
    }
  };

  const handleAddUnderleveledFavorites = async () => {
    if (!resolved || (!onFavoriteMany && !onFavorite)) return;
    const ids = [
      ...new Set(
        resolved.slots
          .filter(s => s.status === 'owned_underleveled' && s.itemId)
          .map(s => s.itemId!),
      ),
    ];
    if (ids.length === 0) return;
    let added = 0;
    if (onFavoriteMany) {
      added = await onFavoriteMany(ids, true);
    } else if (onFavorite) {
      for (const id of ids) {
        await onFavorite(id, true);
        added += 1;
      }
    }
    if (added > 0) {
      setNotice(
        L(
          `已将 ${added} 张未满级 MOD 加入升级计划收藏`,
          `Added ${added} underleveled mods to upgrade plan`,
        ),
      );
    }
  };

  if (!staticData || !resolved || !draft) {
    return (
      <div className="mlbLoading" role="status">
        {L('正在初始化模组装配台…', 'Loading Loadout Builder…')}
      </div>
    );
  }

  const inventoryOpen = isWideDock ? inlineDockOpen : drawerDockOpen;
  const handleToggleInventory = () => {
    if (isWideDock) {
      setInlineDockOpen(v => !v);
    } else {
      setDrawerDockOpen(v => !v);
    }
  };

  return (
    <section
      ref={workspaceRef}
      className="mlbWorkspace"
      aria-label={L('模组装配台', 'Mod Loadout Builder')}
    >
      <LoadoutHeaderBar
        resolved={resolved}
        title={draft.title}
        dirty={dirty}
        saving={saving}
        copiedCode={copiedCode}
        savedCount={savedList.length}
        hasCatalystOrReactor={draft.hasCatalystOrReactor}
        editMode={editMode}
        inventoryOpen={inventoryOpen}
        en={en}
        onTitleChange={nextTitle => updateDraft(prev => ({ ...prev, title: nextTitle }))}
        onOpenSavedDrawer={() => setSavedDrawerOpen(true)}
        onOpenEquipmentModal={() => setEquipModalOpen(true)}
        onSave={() => void handleSave()}
        onOpenImportModal={() => setImportModalOpen(true)}
        onCopyShareCode={() => void handleCopyShareCode()}
        onAskOrdisOptimize={handleAskOrdisOptimize}
        onToggleInventory={handleToggleInventory}
        onToggleCatalystOrReactor={() =>
          updateDraft(prev => ({
            ...prev,
            hasCatalystOrReactor: !prev.hasCatalystOrReactor,
          }))
        }
        onChangeEditMode={mode => {
          setEditMode(mode);
          setSwapSourceSlotIndex(null);
          if (mode !== 'build') setTargetedSlotIndex(null);
        }}
        onAutoForma={handleAutoFormaMatch}
        onResetBuild={handleResetBuild}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenCompareModal={() => setCompareModalOpen(true)}
        onExportPng={() => {
          if (exportLoadoutAsPng(resolved, en)) {
            setNotice(L('已导出配卡长图 (PNG)', 'Exported loadout PNG snapshot'));
          }
        }}
      />

      {pendingSwitch && !savedDrawerOpen && (
        <div className="mlbConfirmBanner">
          <span>
            {L(
              '当前配卡有未保存修改，切换装备前如何处理？',
              'Unsaved changes on current build. Continue?',
            )}
          </span>
          <div className="mlbSavedActions">
            <button
              type="button"
              className="mlbBtn is-compact is-primary"
              onClick={() => {
                void handleSave().then(ok => {
                  if (ok) applyPendingSwitch(pendingSwitch);
                });
              }}
            >
              {L('保存并切换', 'Save & Switch')}
            </button>
            <button
              type="button"
              className="mlbBtn is-compact is-danger"
              onClick={() => applyPendingSwitch(pendingSwitch)}
            >
              {L('放弃修改', 'Discard')}
            </button>
            <button
              type="button"
              className="mlbBtn is-compact is-ghost"
              onClick={() => setPendingSwitch(null)}
            >
              {L('取消', 'Cancel')}
            </button>
          </div>
        </div>
      )}

      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveDragData(null)}
      >
        <div className={`mlbBody ${!inlineDockOpen ? 'is-dock-collapsed' : ''}`}>
          <LoadoutStatsSidebar
            resolved={resolved}
            en={en}
            mobileCollapsed={mobileStatsCollapsed}
            hoverDiff={hoverDiff}
            onToggleMobileCollapsed={() => setMobileStatsCollapsed(v => !v)}
            onUpdateDraftOptions={updateDraft}
            onJumpToEquipmentId={handleJumpToEquipmentId}
          />

          <div className="mlbCenterCol">
            <LoadoutModCanvas
              resolved={resolved}
              en={en}
              editMode={editMode}
              targetedSlotIndex={targetedSlotIndex}
              swapSourceSlotIndex={swapSourceSlotIndex}
              activeDragData={activeDragData}
              notice={notice || null}
              onSelectTargetSlot={setTargetedSlotIndex}
              onSetSlotRank={(slotIndex, rank) =>
                updateSlot(slotIndex, s => ({ ...s, targetRank: rank }))
              }
              onSetSlotPolarity={(slotIndex, polarity: ModPolarity) =>
                updateSlot(slotIndex, s => ({ ...s, slotPolarity: polarity }))
              }
              onClearSlot={slotIndex =>
                updateSlot(slotIndex, s => ({
                  ...s,
                  itemId: null,
                  rivenId: null,
                  customRiven: null,
                  unresolvedName: undefined,
                }))
              }
              onSwapSlotClick={handleSwapSlotClick}
            />

            <LoadoutModTray
              resolved={resolved}
              equipment={activeEquipment}
              catalog={staticData.catalog}
              plannerMods={plannerMods.length > 0 ? plannerMods : staticData.plannerMods}
              itemDetails={staticData.itemDetails}
              inventory={snapshot}
              en={en}
              targetedSlotIndex={targetedSlotIndex}
              searchInputRef={traySearchRef}
              onClearTargetSlot={() => setTargetedSlotIndex(null)}
              onEquipTrayEntry={handleEquipTrayEntry}
              onEquipRiven={handleEquipRiven}
              onHoverEntry={setHoveredTrayEntry}
              onOpenCustomRivenModal={() => setCustomRivenModalOpen(true)}
            />
          </div>

          {isWideDock && (
            <LoadoutInventoryDock
              resolved={resolved}
              en={en}
              mode="inline"
              open={inlineDockOpen}
              purchasePlans={purchasePlans}
              purchaseGen={purchaseGen}
              purchaseBusy={purchaseBusy}
              canFavorite={Boolean(onFavorite)}
              onClose={() => setInlineDockOpen(false)}
              onStartMissingPurchase={() => void handleStartMissingPurchase()}
              onAddUnderleveledFavorites={handleAddUnderleveledFavorites}
            />
          )}
        </div>

        <DragOverlay dropAnimation={null}>
          <LoadoutDragOverlayCard dragData={activeDragData} resolved={resolved} en={en} />
        </DragOverlay>
      </DndContext>

      {!isWideDock && (
        <LoadoutInventoryDock
          resolved={resolved}
          en={en}
          mode="drawer"
          open={drawerDockOpen}
          purchasePlans={purchasePlans}
          purchaseGen={purchaseGen}
          purchaseBusy={purchaseBusy}
          canFavorite={Boolean(onFavorite)}
          onClose={() => setDrawerDockOpen(false)}
          onStartMissingPurchase={() => void handleStartMissingPurchase()}
          onAddUnderleveledFavorites={handleAddUnderleveledFavorites}
        />
      )}

      <LoadoutSavedDrawer
        open={savedDrawerOpen}
        en={en}
        savedList={savedList}
        activeDraftId={draft.id}
        currentEquipmentId={draft.equipmentId}
        hasPendingSwitch={Boolean(pendingSwitch)}
        onClose={() => setSavedDrawerOpen(false)}
        onSelectSaved={requestSwitchToSaved}
        onNewBuild={() => setEquipModalOpen(true)}
        onDuplicateCurrent={() => handleDuplicateDraft(draft)}
        onDuplicateEntry={handleDuplicateDraft}
        onOpenImport={() => setImportModalOpen(true)}
        onDeleteSaved={id => void handleDeleteSaved(id)}
        onConfirmSaveAndSwitch={() => {
          if (!pendingSwitch) return;
          void handleSave().then(ok => {
            if (ok) applyPendingSwitch(pendingSwitch);
          });
        }}
        onConfirmDiscardAndSwitch={() => {
          if (pendingSwitch) applyPendingSwitch(pendingSwitch);
        }}
        onCancelPendingSwitch={() => setPendingSwitch(null)}
      />

      <LoadoutEquipmentModal
        open={equipModalOpen}
        en={en}
        equipmentList={equipmentList}
        onClose={() => setEquipModalOpen(false)}
        onSelectEquipment={handleSelectEquipment}
      />

      <LoadoutImportModal
        open={importModalOpen}
        en={en}
        onClose={() => setImportModalOpen(false)}
        onSubmitText={handleImportSubmit}
        onPasteImage={file => void handleImportPasteImage(file)}
      />

      <LoadoutCustomRivenModal
        open={customRivenModalOpen}
        en={en}
        weaponName={en ? resolved.equipment.name : resolved.equipment.zh || resolved.equipment.name}
        disposition={resolved.statSummary?.kind === 'weapon' ? resolved.statSummary.disposition : undefined}
        onClose={() => setCustomRivenModalOpen(false)}
        onApply={handleApplyCustomRiven}
      />

      <LoadoutCompareModal
        open={compareModalOpen}
        en={en}
        current={resolved}
        savedList={savedList}
        resolveDraft={resolveDraftWithEnv}
        onClose={() => setCompareModalOpen(false)}
      />
    </section>
  );
}
