import {
  AlertTriangle,
  BookmarkCheck,
  Check,
  Copy,
  Download,
  Layers,
  Minus,
  Plus,
  Search,
  ShoppingCart,
  Sparkles,
  Star,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAccounts } from './AccountProvider.tsx';
import { describeShard, shardColors } from './archonModel.ts';
import { useEscapeHandler } from './escapeStack.ts';
import { useFocusTrap } from './useFocusTrap.ts';
import { MOTION_DURATIONS, MOTION_EASE, MOTION_SPRINGS } from './motionModel.ts';
import { MotionNumber, useMotion } from './MotionProvider.tsx';
import {
  ORDIS_OPEN_WITH_PROMPT_EVENT,
  type OrdisOpenPromptDetail,
} from './ordisModel.ts';
import type { PlannerMod } from './modPlannerModel.ts';
import { searchText } from './searchText.ts';
import { useCollectionSnapshot } from './useCollectionSnapshot.ts';
import type { LiveCollectionWithUpgrades } from './assistantRuntime.ts';
import { loadAssistantStaticData, type AssistantStaticData } from './assistantRuntime.ts';
import { compressImageFileForAssistant } from './assistant/imageImportRuntime.ts';
import {
  createBlankSlotsForTemplate,
  decodeLoadoutShareCode,
  encodeLoadoutShareCode,
  getModExclusionFamily,
  isModCompatibleWithEquipment,
  resolveBuildLoadout,
  resolveTemplateForCategory,
  type LoadoutCatalogItem,
  type LoadoutDraft,
  type LoadoutSlotDraft,
  type MissingPurchaseItemPlan,
  type ModPolarity,
  type ResolvedLoadoutSlot,
} from './assistant/loadoutModel.ts';
import {
  LOADOUT_SAVED_EVENT,
  deleteSavedLoadout,
  fetchMissingPurchaseQuotes,
  listSavedLoadouts,
  saveAdoptedLoadout,
  type SavedLoadoutEntry,
} from './assistant/loadoutRuntime.ts';
import MissingPurchaseCard from './assistant/ui/MissingPurchaseCard.tsx';
import PolarityIcon, { POLARITY_LABELS } from './assistant/ui/PolarityIcon.tsx';
import './modLoadoutBuilder.css';

type ModLoadoutBuilderProps = {
  plannerMods: readonly PlannerMod[];
  en: boolean;
  initialDraft?: LoadoutDraft | null;
  onConsumeInitialDraft?: () => void;
  onFavorite?: (id: string, enabled: boolean) => void;
};

type PendingSwitchAction =
  | { kind: 'load'; draft: LoadoutDraft }
  | { kind: 'equip'; equip: LoadoutCatalogItem };

const POLARITY_CYCLE: readonly ModPolarity[] = [
  'none',
  'madurai',
  'vazarin',
  'naramon',
  'zenurik',
  'unairu',
  'umbra',
  'universal',
];

const EQUIP_CATEGORY_GROUPS: readonly { id: string; zh: string; en: string; cats: readonly string[] }[] = [
  { id: 'all', zh: '全部', en: 'All', cats: [] },
  { id: 'warframe', zh: '战甲', en: 'Warframe', cats: ['warframe'] },
  { id: 'primary', zh: '主武器', en: 'Primary', cats: ['primary'] },
  { id: 'secondary', zh: '副武器', en: 'Secondary', cats: ['secondary'] },
  { id: 'melee', zh: '近战', en: 'Melee', cats: ['melee'] },
  { id: 'companion', zh: '同伴/守护', en: 'Companions', cats: ['sentinel', 'pet', 'sentinelweapon'] },
  { id: 'arch', zh: '曲翼', en: 'Archwing', cats: ['archwing', 'archgun', 'archmelee'] },
];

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
]);

function rarityClass(rarity: string | undefined): string {
  const r = (rarity ?? '').toLowerCase();
  if (r.includes('legendary') || r.includes('prime') || r.includes('galvanized')) return 'is-legendary';
  if (r.includes('rare') || r.includes('gold') || r.includes('riven')) return 'is-rare';
  if (r.includes('uncommon') || r.includes('silver')) return 'is-uncommon';
  return 'is-common';
}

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

export default function ModLoadoutBuilder({
  plannerMods,
  en,
  initialDraft,
  onConsumeInitialDraft,
  onFavorite,
}: ModLoadoutBuilderProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const { scope: accountScope } = useAccounts();
  const snapshot = useCollectionSnapshot() as LiveCollectionWithUpgrades | null;

  const [staticData, setStaticData] = useState<AssistantStaticData | null>(null);
  const [savedList, setSavedList] = useState<SavedLoadoutEntry[]>([]);
  const [draft, setDraft] = useState<LoadoutDraft | null>(null);
  const [dirty, setDirty] = useState(false);

  const [equipPickerOpen, setEquipPickerOpen] = useState(false);
  const [equipCatFilter, setEquipCatFilter] = useState('all');
  const [equipQuery, setEquipQuery] = useState('');

  const [activeSlotIndex, setActiveSlotIndex] = useState<number | null>(null);
  const [slotSearch, setSlotSearch] = useState('');
  const [slotOwnedOnly, setSlotOwnedOnly] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<PendingSwitchAction | null>(null);

  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const [purchasePlans, setPurchasePlans] = useState<MissingPurchaseItemPlan[] | null>(null);
  const [purchaseGen, setPurchaseGen] = useState(0);
  const [purchaseBusy, setPurchaseBusy] = useState(false);
  const [savedLoadedScope, setSavedLoadedScope] = useState<string | null>(null);
  const prevAccountScopeRef = useRef<string>(accountScope);
  const activeAccountScopeRef = useRef<string>(accountScope);
  const equipPickerRef = useRef<HTMLDivElement>(null);
  const slotPickerRef = useRef<HTMLDivElement>(null);
  activeAccountScopeRef.current = accountScope;

  useFocusTrap(equipPickerOpen, equipPickerRef, { autoFocus: false, restoreFocus: true });
  useFocusTrap(activeSlotIndex !== null, slotPickerRef, { autoFocus: false, restoreFocus: true });

  // Escape key closes modals cleanly (LIFO escape stack)
  useEscapeHandler(equipPickerOpen || activeSlotIndex !== null, () => {
    if (activeSlotIndex !== null) {
      setActiveSlotIndex(null);
      return true;
    }
    if (equipPickerOpen) {
      setEquipPickerOpen(false);
      return true;
    }
    return false;
  });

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
      setActiveSlotIndex(null);
      setConfirmDeleteId(null);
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

  // Apply incoming draft from Ordis chat card ("在装配台打开") or seed a sensible default
  useEffect(() => {
    if (initialDraft) {
      setDraft(initialDraft);
      setDirty(false);
      setPendingSwitch(null);
      setPurchasePlans(null);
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
  }, [initialDraft, onConsumeInitialDraft, draft, equipmentList, savedList, savedLoadedScope, accountScope, en]);

  const resolved = useMemo(() => {
    if (!draft || !staticData) return null;
    return resolveBuildLoadout({
      draft,
      catalog: staticData.catalog,
      inventory: snapshot,
      plannerMods: plannerMods.length > 0 ? plannerMods : staticData.plannerMods,
      tradableSlugs: staticData.tradableSlugs,
      marketPrices: staticData.marketPrices,
      itemDetails: staticData.itemDetails,
      en,
    });
  }, [draft, staticData, snapshot, plannerMods, en]);

  const filteredEquipment = useMemo(() => {
    const group = EQUIP_CATEGORY_GROUPS.find(g => g.id === equipCatFilter);
    const cats = group?.cats ?? [];
    const q = equipQuery.trim();
    return equipmentList
      .filter(e => {
        if (cats.length > 0 && !cats.includes((e.category ?? '').toLowerCase())) return false;
        if (!q) return true;
        return searchText(q, e.name, e.zh ?? '');
      })
      .slice(0, 60);
  }, [equipmentList, equipCatFilter, equipQuery]);

  const activeSlot: ResolvedLoadoutSlot | null = useMemo(() => {
    if (activeSlotIndex === null || !resolved) return null;
    return resolved.slots.find(s => s.slotIndex === activeSlotIndex) ?? null;
  }, [activeSlotIndex, resolved]);

  // Prevent equipping duplicate Mods/Arcanes or mutually-exclusive Mod variants in other slots
  const otherEquippedItemIds = useMemo(() => {
    const set = new Set<string>();
    if (!draft) return set;
    for (const s of draft.slots) {
      if (s.slotIndex !== activeSlotIndex && s.itemId) {
        set.add(s.itemId);
      }
    }
    return set;
  }, [draft, activeSlotIndex]);

  const otherEquippedFamilies = useMemo(() => {
    const map = new Map<string, string>();
    if (!resolved) return map;
    for (const s of resolved.slots) {
      if (s.slotIndex === activeSlotIndex || s.slotKind === 'arcane' || !s.itemId) continue;
      const family = getModExclusionFamily(s.name);
      if (family && !map.has(family)) {
        map.set(family, en ? s.name : s.zh || s.name);
      }
    }
    return map;
  }, [resolved, activeSlotIndex, en]);

  const isItemOwned = useCallback(
    (itemId: string): boolean => {
      const counts = snapshot?.counts;
      if (counts && (counts[itemId] ?? 0) > 0) return true;
      const byRank = snapshot?.upgradeCountsByRank?.[itemId];
      return Boolean(byRank && Object.values(byRank).some(v => typeof v === 'number' && v > 0));
    },
    [snapshot],
  );

  const slotCandidates = useMemo(() => {
    if (!activeSlot || !resolved || !staticData) return [];
    const equipItem = staticData.catalog.find(c => c.id === resolved.equipment.id);
    const isArcane = activeSlot.slotKind === 'arcane';
    const q = slotSearch.trim();

    return staticData.catalog
      .filter(item => {
        const cat = (item.category ?? '').toLowerCase();
        if (isArcane) {
          if (cat !== 'arcane') return false;
        } else {
          if (cat !== 'mod') return false;
        }
        if (equipItem && !isModCompatibleWithEquipment(item, equipItem, activeSlot.slotKind)) {
          return false;
        }
        const owned = isItemOwned(item.id);
        if (slotOwnedOnly && !owned) return false;
        if (q && !searchText(q, item.name, item.zh ?? '', item.mod?.compatName ?? '')) return false;
        return true;
      })
      .slice(0, 80);
  }, [activeSlot, resolved, staticData, isItemOwned, slotSearch, slotOwnedOnly]);

  const ownedMatchingRivens = useMemo(() => {
    if (!resolved || !snapshot?.rivens || activeSlot?.slotKind !== 'main') return [];
    const baseName = resolved.equipment.name.replace(/\s+prime$/i, '').trim();
    return snapshot.rivens.filter(r => {
      const weapon = (r.weaponName ?? '').trim();
      if (!weapon || !baseName) return false;
      return searchText(baseName, weapon) || searchText(weapon, baseName);
    });
  }, [resolved, snapshot, activeSlot]);

  const updateDraft = (updater: (prev: LoadoutDraft) => LoadoutDraft) => {
    setDraft(prev => (prev ? updater(prev) : prev));
    setDirty(true);
    setPurchasePlans(null);
  };

  const updateSlot = (slotIndex: number, updater: (s: LoadoutSlotDraft) => LoadoutSlotDraft) => {
    updateDraft(prev => ({
      ...prev,
      slots: prev.slots.map(s => (s.slotIndex === slotIndex ? updater(s) : s)),
    }));
  };

  const applyPendingSwitch = (action: PendingSwitchAction) => {
    if (action.kind === 'load') {
      setDraft(action.draft);
    } else {
      setDraft(makeBlankDraftForEquipment(action.equip, en));
      setEquipPickerOpen(false);
    }
    setDirty(false);
    setPendingSwitch(null);
    setPurchasePlans(null);
    setActiveSlotIndex(null);
  };

  const requestSwitchToSaved = (targetDraft: LoadoutDraft) => {
    if (draft?.id && draft.id === targetDraft.id) return;
    if (dirty) {
      setPendingSwitch({ kind: 'load', draft: targetDraft });
      return;
    }
    applyPendingSwitch({ kind: 'load', draft: targetDraft });
  };

  const handleSelectEquipment = (equip: LoadoutCatalogItem) => {
    if (dirty && draft && draft.slots.some(s => s.itemId || s.rivenId)) {
      setEquipPickerOpen(false);
      setPendingSwitch({ kind: 'equip', equip });
      return;
    }
    applyPendingSwitch({ kind: 'equip', equip });
  };

  const handleCyclePolarity = (slot: ResolvedLoadoutSlot, direction: 1 | -1 = 1) => {
    if (slot.slotKind === 'arcane') return;
    const idx = POLARITY_CYCLE.indexOf(slot.slotPolarity);
    const nextPol =
      POLARITY_CYCLE[(idx + direction + POLARITY_CYCLE.length) % POLARITY_CYCLE.length];
    updateSlot(slot.slotIndex, s => ({ ...s, slotPolarity: nextPol }));
  };

  const handleAutoFormaMatch = () => {
    if (!resolved) return;
    const byIdx = new Map(resolved.slots.map(s => [s.slotIndex, s]));
    updateDraft(prev => ({
      ...prev,
      slots: prev.slots.map(s => {
        const res = byIdx.get(s.slotIndex);
        if (!res || s.slotKind === 'arcane' || (!s.itemId && !s.rivenId)) return s;
        if (res.modPolarity === 'none') return s;
        return { ...s, slotPolarity: res.modPolarity };
      }),
    }));
    setNotice(L('已按当前已装 MOD 极性一键匹配槽位极化', 'Auto-matched slot polarities to equipped Mods'));
  };

  const handleAdjustRank = (slot: ResolvedLoadoutSlot, delta: number) => {
    if (!slot.itemId) return;
    const nextRank = Math.max(0, Math.min(slot.maxRank, slot.targetRank + delta));
    updateSlot(slot.slotIndex, s => ({ ...s, targetRank: nextRank }));
  };

  const handlePickItemForSlot = (item: LoadoutCatalogItem) => {
    if (activeSlotIndex === null || otherEquippedItemIds.has(item.id)) return;
    const isArcane = (item.category ?? '').toLowerCase() === 'arcane';
    if (!isArcane) {
      const family = getModExclusionFamily(item.name);
      if (family && otherEquippedFamilies.has(family)) return;
    }
    const maxRank = isArcane
      ? Math.max(0, item.arcane?.maximumRank ?? 5)
      : Math.max(0, item.mod?.fusionLimit ?? 5);
    updateSlot(activeSlotIndex, s => ({
      ...s,
      itemId: item.id,
      rivenId: null,
      targetRank: maxRank,
      unresolvedName: undefined,
    }));
    setActiveSlotIndex(null);
  };

  const handlePickRivenForSlot = (rivenId: string) => {
    if (activeSlotIndex === null) return;
    updateSlot(activeSlotIndex, s => ({
      ...s,
      itemId: null,
      rivenId,
      targetRank: 8,
      unresolvedName: undefined,
    }));
    setActiveSlotIndex(null);
  };

  const handleSave = async (): Promise<boolean> => {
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
  };

  const handleConfirmDelete = async (id: string) => {
    await deleteSavedLoadout(accountScope, id);
    await refreshSaved();
    setConfirmDeleteId(null);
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
      setTimeout(() => setCopiedCode(false), 1800);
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
      setImportOpen(false);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportSubmit = () => {
    const text = importText.trim();
    if (!text) return;
    if (text.startsWith('TLB1:')) {
      const decoded = decodeLoadoutShareCode(text, staticData?.catalog ?? []);
      if (decoded) {
        setDraft(decoded);
        setDirty(true);
        setImportOpen(false);
        setImportText('');
        setNotice(L('已导入分享码配卡（记得点击保存）', 'Imported loadout from share code (click Save to keep)'));
        return;
      }
      setNotice(L('分享码无效或已损坏', 'Invalid or corrupted TLB1 share code'));
      return;
    }

    window.dispatchEvent(
      new CustomEvent<OrdisOpenPromptDetail>(ORDIS_OPEN_WITH_PROMPT_EVENT, {
        detail: {
          prompt: L(
            `请帮我把下面这段配卡文本解析并用 propose_build_loadout 生成可视化配卡卡片：\n\n${text}`,
            `Please parse this build text and call propose_build_loadout to render a validated loadout card:\n\n${text}`,
          ),
          autoSend: true,
        },
      }),
    );
    setImportOpen(false);
    setImportText('');
  };

  const handleAskOrdisOptimize = () => {
    if (!resolved) return;
    const equipName = en ? resolved.equipment.name : resolved.equipment.zh || resolved.equipment.name;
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

  const handleAddUnderleveledFavorites = () => {
    if (!resolved || !onFavorite) return;
    const ids = resolved.slots
      .filter(s => s.status === 'owned_underleveled' && s.itemId)
      .map(s => s.itemId!);
    for (const id of ids) {
      onFavorite(id, true);
    }
    setNotice(
      L(
        `已将 ${ids.length} 张未满级 MOD 加入升级计划收藏`,
        `Added ${ids.length} underleveled mods to upgrade plan`,
      ),
    );
  };

  if (!staticData || !resolved || !draft) {
    return (
      <div className="mlbLoading" role="status">
        {L('正在初始化模组装配台…', 'Loading Loadout Builder…')}
      </div>
    );
  }

  const topSlots = resolved.slots.filter(
    s =>
      s.slotKind === 'aura' ||
      s.slotKind === 'stance' ||
      s.slotKind === 'posture' ||
      s.slotKind === 'exilus',
  );
  const mainSlots = resolved.slots.filter(s => s.slotKind === 'main');
  const arcaneSlots = resolved.slots.filter(s => s.slotKind === 'arcane');
  const missingUntradable = resolved.slots.filter(s => s.status === 'missing_untradable');
  const equipDisplay = en ? resolved.equipment.name : resolved.equipment.zh || resolved.equipment.name;
  const capacityOverflow = resolved.capacityRemaining < 0;

  const renderCanvasSlot = (slot: ResolvedLoadoutSlot) => {
    const isEmpty = !slot.itemId && !slot.rivenId && !slot.unresolvedName;
    const isArcane = slot.slotKind === 'arcane';
    const isEditing = activeSlotIndex === slot.slotIndex;
    const displayName = slot.riven
      ? `${slot.riven.weaponName || slot.riven.name} (${L('紫卡', 'Riven')})`
      : en
        ? slot.name
        : slot.zh || slot.name;
    const emptyLabel =
      slot.slotKind === 'aura'
        ? L('光环槽', 'Aura')
        : slot.slotKind === 'stance'
          ? L('架势槽', 'Stance')
          : slot.slotKind === 'posture'
            ? L('姿态槽', 'Posture')
            : slot.slotKind === 'exilus'
              ? L('特殊功能槽', 'Exilus')
              : isArcane
                ? L('赋能槽', 'Arcane')
                : L('+ 选择 MOD', '+ Pick Mod');

    return (
      <div
        key={`${slot.slotKind}-${slot.slotIndex}`}
        className={`mlbSlot ${rarityClass(slot.rarity)} ${isEmpty ? 'is-empty' : ''} ${isArcane ? 'is-arcane' : ''} ${isEditing ? 'is-editing' : ''} is-status-${slot.status}`}
      >
        <button
          type="button"
          className="mlbSlotHitArea"
          aria-label={isEmpty ? emptyLabel : `${displayName} · ${L('点击更换', 'Click to replace')}`}
          onClick={() => {
            setActiveSlotIndex(slot.slotIndex);
            setSlotSearch('');
          }}
        />

        {!isEmpty && slot.cardImage && (
          <img src={slot.cardImage} alt="" className="mlbSlotArt" loading="lazy" draggable={false} />
        )}
        <div className="mlbSlotShade" />

        <div className="mlbSlotTop">
          {!isArcane && (
            <button
              type="button"
              className={`mlbPolBtn is-${slot.polarityMatch}`}
              title={L(
                `槽位极性：${POLARITY_LABELS[slot.slotPolarity].zh}（左键正向 / 右键反向切换）`,
                `Slot polarity: ${POLARITY_LABELS[slot.slotPolarity].en} (Left/Right click to cycle)`,
              )}
              onClick={() => handleCyclePolarity(slot, 1)}
              onContextMenu={e => {
                e.preventDefault();
                handleCyclePolarity(slot, -1);
              }}
            >
              {slot.slotPolarity === 'none' ? (
                <span className="mlbPolEmpty">○</span>
              ) : (
                <PolarityIcon polarity={slot.slotPolarity} size={11} />
              )}
            </button>
          )}

          {!isEmpty && !isArcane && (
            <span className={`mlbDrainPill cmdTabular is-${slot.polarityMatch}`}>
              {slot.slotKind === 'aura' || slot.slotKind === 'stance' || slot.slotKind === 'posture'
                ? `+${slot.effectiveDrain}`
                : slot.effectiveDrain}
              <PolarityIcon polarity={slot.modPolarity} size={10} />
            </span>
          )}

          {!isEmpty && (
            <button
              type="button"
              className="mlbClearSlotBtn"
              aria-label={L('清空槽位', 'Clear slot')}
              onClick={() => {
                updateSlot(slot.slotIndex, s => ({
                  ...s,
                  itemId: null,
                  rivenId: null,
                  unresolvedName: undefined,
                }));
              }}
            >
              <X size={11} />
            </button>
          )}
        </div>

        <div className="mlbSlotBottom">
          <strong className="mlbSlotName">{isEmpty ? emptyLabel : displayName}</strong>

          {!isEmpty && (
            <div className="mlbSlotControls">
              <div className="mlbRankStep">
                <button
                  type="button"
                  disabled={slot.targetRank <= 0}
                  onClick={() => handleAdjustRank(slot, -1)}
                  aria-label={L('降级', 'Rank down')}
                >
                  <Minus size={10} />
                </button>
                <span className="cmdTabular">
                  R{slot.targetRank}/{slot.maxRank}
                </span>
                <button
                  type="button"
                  disabled={slot.targetRank >= slot.maxRank}
                  onClick={() => handleAdjustRank(slot, 1)}
                  aria-label={L('升级', 'Rank up')}
                >
                  <Plus size={10} />
                </button>
              </div>

              <span className={`mlbOwnTag is-${slot.status}`}>
                {slot.status === 'owned_ready'
                  ? '✓'
                  : slot.status === 'owned_underleveled'
                    ? `R${slot.ownedHighestRank ?? 0}→${slot.targetRank}`
                    : slot.status === 'missing_tradable'
                      ? slot.estimatedPrice !== null
                        ? `${slot.estimatedPrice}p`
                        : L('缺', 'Miss')
                      : slot.status === 'missing_untradable'
                        ? L('刷取', 'Farm')
                        : ''}
              </span>
            </div>
          )}
        </div>
      </div>
    );
  };

  const modals =
    typeof document !== 'undefined'
      ? createPortal(
          <div className="mlbModalPortalRoot">
            <AnimatePresence>
              {equipPickerOpen && (
                <m.div
                  key="equip-picker-modal"
                  className="mlbModalBackdrop"
                  role="dialog"
                  aria-modal="true"
                  aria-label={L('选择装备', 'Select Equipment')}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reduced ? MOTION_DURATIONS.t1Fade : 0.16 }}
                  onMouseDown={e => {
                    if (e.target === e.currentTarget) setEquipPickerOpen(false);
                  }}
                >
                  <m.div
                    ref={equipPickerRef}
                    tabIndex={-1}
                    className="mlbModalBox"
                    initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: 6 }}
                    transition={reduced ? { duration: MOTION_DURATIONS.t1Fade } : MOTION_SPRINGS.panel}
                  >
                    <div className="mlbModalHead">
                      <h3>{L('选择装备（含战甲/武器/同伴/守护/曲翼）', 'Select Equipment')}</h3>
                      <button
                        type="button"
                        className="mlbTrashBtn"
                        aria-label={L('关闭', 'Close')}
                        onClick={() => setEquipPickerOpen(false)}
                      >
                        <X size={15} />
                      </button>
                    </div>
                    <div className="mlbFilterTabs">
                      {EQUIP_CATEGORY_GROUPS.map(g => (
                        <button
                          key={g.id}
                          type="button"
                          className={`mlbFilterChip ${equipCatFilter === g.id ? 'is-active' : ''}`}
                          onClick={() => setEquipCatFilter(g.id)}
                        >
                          {en ? g.en : g.zh}
                        </button>
                      ))}
                    </div>
                    <div className="mlbSearchRow">
                      <Search size={13} />
                      <input
                        type="text"
                        autoFocus
                        placeholder={L(
                          '搜索战甲、武器、守护、库娃、兽爪、曲翼…',
                          'Search Warframe, weapon, sentinel, pet, archwing…',
                        )}
                        value={equipQuery}
                        onChange={e => setEquipQuery(e.target.value)}
                      />
                    </div>
                    <div className="mlbPickerGrid">
                      {filteredEquipment.map(item => (
                        <button
                          key={item.id}
                          type="button"
                          className="mlbPickerCard"
                          onClick={() => handleSelectEquipment(item)}
                        >
                          {(item.image || item.imageUrl) && (
                            <img src={item.image || item.imageUrl} alt="" loading="lazy" />
                          )}
                          <div>
                            <strong>{en ? item.name : item.zh || item.name}</strong>
                            <small>{item.category}</small>
                          </div>
                        </button>
                      ))}
                    </div>
                  </m.div>
                </m.div>
              )}

              {activeSlot && (
                <m.div
                  key="slot-picker-modal"
                  className="mlbModalBackdrop"
                  role="dialog"
                  aria-modal="true"
                  aria-label={L('选择兼容卡片', 'Select Compatible Mod or Arcane')}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: reduced ? MOTION_DURATIONS.t1Fade : 0.16 }}
                  onMouseDown={e => {
                    if (e.target === e.currentTarget) setActiveSlotIndex(null);
                  }}
                >
                  <m.div
                    ref={slotPickerRef}
                    tabIndex={-1}
                    className="mlbModalBox"
                    initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 10 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: 6 }}
                    transition={reduced ? { duration: MOTION_DURATIONS.t1Fade } : MOTION_SPRINGS.panel}
                  >
                    <div className="mlbModalHead">
                      <h3>
                        {activeSlot.slotKind === 'arcane'
                          ? L('选择赋能', 'Select Arcane')
                          : L(`选择兼容 MOD（${equipDisplay}）`, `Select Compatible Mod (${equipDisplay})`)}
                      </h3>
                      <button
                        type="button"
                        className="mlbTrashBtn"
                        aria-label={L('关闭', 'Close')}
                        onClick={() => setActiveSlotIndex(null)}
                      >
                        <X size={15} />
                      </button>
                    </div>

                    <div className="mlbSearchRow">
                      <Search size={13} />
                      <input
                        type="text"
                        autoFocus
                        placeholder={L('输入中文或英文 MOD / 赋能名称…', 'Search Mod or Arcane name…')}
                        value={slotSearch}
                        onChange={e => setSlotSearch(e.target.value)}
                      />
                      <label className="mlbOwnedCheck">
                        <input
                          type="checkbox"
                          checked={slotOwnedOnly}
                          onChange={e => setSlotOwnedOnly(e.target.checked)}
                        />
                        <span>{L('仅看已拥有', 'Owned only')}</span>
                      </label>
                    </div>

                    {ownedMatchingRivens.length > 0 && (
                      <div className="mlbRivenSection">
                        <strong>{L('我的真实紫卡（点击直接装配）', 'Your Owned Rivens')}</strong>
                        <div className="mlbRivenRow">
                          {ownedMatchingRivens.map((rv, idx) => {
                            const id = rv.id || `riven-${idx}`;
                            return (
                              <button
                                key={id}
                                type="button"
                                className="mlbRivenChip"
                                onClick={() => handlePickRivenForSlot(id)}
                              >
                                <span>{rv.weaponName || rv.name}</span>
                                <small>
                                  {rv.attributes
                                    .slice(0, 3)
                                    .map(st => `${st.positive ? '+' : '-'}${Math.abs(st.value)} ${st.name}`)
                                    .join(' / ')}
                                </small>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="mlbPickerGrid">
                      {slotCandidates.map(item => {
                        const owned = isItemOwned(item.id);
                        const alreadyEquipped = otherEquippedItemIds.has(item.id);
                        const conflictFamily =
                          activeSlot.slotKind !== 'arcane'
                            ? getModExclusionFamily(item.name)
                            : null;
                        const conflictWithName = conflictFamily
                          ? otherEquippedFamilies.get(conflictFamily)
                          : undefined;
                        const blocked = alreadyEquipped || Boolean(conflictWithName);
                        const thumb = item.mod?.cardImage || item.image || item.imageUrl;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            disabled={blocked}
                            className={`mlbPickerCard ${owned ? 'is-owned' : ''} ${blocked ? 'is-equipped' : ''}`}
                            onClick={() => handlePickItemForSlot(item)}
                          >
                            {thumb && <img src={thumb} alt="" loading="lazy" />}
                            <div>
                              <strong>{en ? item.name : item.zh || item.name}</strong>
                              <small>
                                {alreadyEquipped
                                  ? L('已在其他槽位装备', 'Already equipped')
                                  : conflictWithName
                                    ? L(
                                        `同类互斥卡已装备 (${conflictWithName})`,
                                        `Mutually exclusive equipped (${conflictWithName})`,
                                      )
                                    : `${item.mod?.compatName || item.arcane?.category || item.category}${owned ? ` · ${L('已拥有', 'Owned')}` : ''}`}
                              </small>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </m.div>
                </m.div>
              )}
            </AnimatePresence>
          </div>,
          document.body,
        )
      : null;

  return (
    <section className="mlbWorkspace">
      {/* Left Sidebar: Saved Builds & Import */}
      <aside className="mlbLeftRail">
        <div className="mlbPanelHead">
          <div className="mlbPanelTitle">
            <Layers size={14} />
            <h3>{L('我的配卡库', 'Saved Builds')}</h3>
          </div>
          <div className="mlbHeadBtns">
            <button
              type="button"
              className="mlbMiniBtn is-gold"
              onClick={() => setEquipPickerOpen(true)}
            >
              <Plus size={12} />
              <span>{L('新建', 'New')}</span>
            </button>
            <button
              type="button"
              className="mlbMiniBtn"
              aria-expanded={importOpen}
              onClick={() => setImportOpen(v => !v)}
            >
              <Download size={12} />
              <span>{L('导入', 'Import')}</span>
            </button>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {importOpen && (
            <m.div
              key="mlb-import-box"
              className="mlbImportBox"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? MOTION_DURATIONS.t1Fade : 0.16, ease: MOTION_EASE.outExpo }}
            >
              <textarea
                rows={3}
                placeholder={L(
                  '粘贴 TLB1:... 分享码、文字配卡，或直接 Ctrl+V 粘贴截图交由 Ordis 识别…',
                  'Paste TLB1:... code, build text, or press Ctrl+V with a screenshot for Ordis…',
                )}
                value={importText}
                onChange={e => setImportText(e.target.value)}
                onPaste={e => {
                  const items = e.clipboardData?.items;
                  if (!items) return;
                  for (let i = 0; i < items.length; i++) {
                    if (items[i].kind === 'file' && items[i].type.startsWith('image/')) {
                      const file = items[i].getAsFile();
                      if (file) {
                        e.preventDefault();
                        void handleImportPasteImage(file);
                        return;
                      }
                    }
                  }
                }}
              />
              <p className="mlbImportHint">
                {L('支持 TLB1 分享码 / 文字清单 / Ctrl+V 截图识图', 'Supports TLB1 codes, text lists, or Ctrl+V screenshot')}
              </p>
              <div className="mlbImportActions">
                <button
                  type="button"
                  className="mlbMiniBtn is-gold"
                  disabled={!importText.trim()}
                  onClick={handleImportSubmit}
                >
                  {L('解析导入', 'Import')}
                </button>
                <button type="button" className="mlbMiniBtn" onClick={() => setImportOpen(false)}>
                  {L('取消', 'Cancel')}
                </button>
              </div>
            </m.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {pendingSwitch && (
            <m.div
              key="mlb-unsaved-confirm"
              className="mlbConfirmBanner"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? MOTION_DURATIONS.t1Fade : 0.15 }}
            >
              <span>{L('当前配卡有未保存修改，如何处理？', 'Unsaved changes on current build. Continue?')}</span>
              <div className="mlbImportActions">
                <button
                  type="button"
                  className="mlbMiniBtn is-gold"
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
                  className="mlbMiniBtn is-danger"
                  onClick={() => applyPendingSwitch(pendingSwitch)}
                >
                  {L('放弃修改', 'Discard')}
                </button>
                <button type="button" className="mlbMiniBtn" onClick={() => setPendingSwitch(null)}>
                  {L('取消', 'Cancel')}
                </button>
              </div>
            </m.div>
          )}
        </AnimatePresence>

        <div className="mlbSavedList">
          {savedList.length === 0 ? (
            <p className="mlbEmptyHint">
              {L(
                '尚未保存配卡。你可以直接在此装配，或让奥迪斯联网检索/识图后点击「采用此配卡」。',
                'No saved builds yet. Build one here or adopt a loadout from Ordis.',
              )}
            </p>
          ) : (
            savedList.map(entry => (
              <div
                key={entry.id}
                className={`mlbSavedItem ${draft.id === entry.id ? 'is-active' : ''}`}
              >
                <div className="mlbSavedRowMain">
                  <button
                    type="button"
                    className="mlbSavedSelectBtn"
                    onClick={() => requestSwitchToSaved(entry.draft)}
                  >
                    <strong>{entry.title}</strong>
                    <small>
                      {entry.draft.equipmentName || entry.equipmentId.split('/').at(-1)}
                      {entry.sourceLabel ? ` · ${entry.sourceLabel}` : ''}
                    </small>
                  </button>
                  <button
                    type="button"
                    className="mlbTrashBtn"
                    aria-label={L('删除配卡', 'Delete build')}
                    onClick={() =>
                      setConfirmDeleteId(prev => (prev === entry.id ? null : entry.id))
                    }
                  >
                    <Trash2 size={12} />
                  </button>
                </div>

                {confirmDeleteId === entry.id && (
                  <div className="mlbDeleteConfirmRow">
                    <span>{L('确认删除此配卡？', 'Delete this build?')}</span>
                    <div className="mlbHeadBtns">
                      <button
                        type="button"
                        className="mlbMiniBtn is-danger"
                        onClick={() => void handleConfirmDelete(entry.id)}
                      >
                        {L('删除', 'Delete')}
                      </button>
                      <button
                        type="button"
                        className="mlbMiniBtn"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        {L('取消', 'Cancel')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Center Canvas: Overframe-style Interactive Loadout Grid */}
      <div className="mlbCenterCanvas">
        <header className="mlbCanvasHeader">
          <div className="mlbEquipSummary">
            {resolved.equipment.image && (
              <img src={resolved.equipment.image} alt={equipDisplay} className="mlbEquipArt" />
            )}
            <div className="mlbEquipMeta">
              <div className="mlbTitleRow">
                <input
                  type="text"
                  className="mlbTitleInput"
                  value={draft.title}
                  onChange={e => updateDraft(prev => ({ ...prev, title: e.target.value }))}
                  aria-label={L('配卡标题', 'Build title')}
                />
                {dirty && <span className="mlbDirtyBadge">{L('未保存', 'Unsaved')}</span>}
              </div>
              <div className="mlbEquipSubRow">
                <button
                  type="button"
                  className="mlbMiniBtn"
                  onClick={() => setEquipPickerOpen(true)}
                >
                  {equipDisplay} · {L('切换装备', 'Change')}
                </button>
                <button
                  type="button"
                  className="mlbMiniBtn"
                  title={L('按已装 MOD 极性一键匹配槽位极化', 'Auto-match slot polarities to equipped Mods')}
                  onClick={handleAutoFormaMatch}
                >
                  <Wand2 size={11} />
                  <span>{L('一键匹配极化', 'Auto-Forma')}</span>
                </button>
                <label className="mlbCatalystToggle">
                  <input
                    type="checkbox"
                    checked={draft.hasCatalystOrReactor}
                    onChange={e =>
                      updateDraft(prev => ({ ...prev, hasCatalystOrReactor: e.target.checked }))
                    }
                  />
                  <span>{L('土豆/反应堆 (×2容量)', 'Potato (2× Cap)')}</span>
                </label>
              </div>
            </div>
          </div>

          <div className="mlbCapSummary">
            <div className={`mlbCapPill cmdTabular ${capacityOverflow ? 'is-over' : ''}`}>
              <span>{L('容量', 'Capacity')}</span>
              <strong>
                <MotionNumber value={resolved.capacityUsed} /> /{' '}
                <MotionNumber value={resolved.capacityTotal} />
              </strong>
              <small>
                (
                <MotionNumber
                  value={resolved.capacityRemaining}
                  prefix={resolved.capacityRemaining >= 0 ? '+' : ''}
                />
                )
              </small>
            </div>
            <span className="mlbFormaPill cmdTabular">
              ~<MotionNumber value={resolved.estimatedFormaCount} /> Forma
            </span>
          </div>
        </header>

        {resolved.archonShardFrame?.slots &&
          resolved.archonShardFrame.slots.some(sl => describeShard(sl).installed) && (
            <div className="mlbShardsStrip">
              <span>{L('当前战甲已装执刑官源力石：', 'Installed Archon Shards: ')}</span>
              {resolved.archonShardFrame.slots.map((sl, idx) => {
                const desc = describeShard(sl);
                if (!desc.installed) return null;
                const colorMeta = shardColors.find(c => c.key === desc.color);
                const colorLabel = en ? colorMeta?.name ?? desc.color : colorMeta?.zh ?? desc.color;
                return (
                  <span key={idx} className="mlbShardBadge">
                    {desc.tau ? '★ ' : ''}
                    {colorLabel}
                    {desc.effectId ? ` · ${desc.effectId.split('/').at(-1)}` : ''}
                  </span>
                );
              })}
            </div>
          )}

        {resolved.conflicts.length > 0 && (
          <div
            role="alert"
            className="mlbConfirmBanner"
            style={{
              borderColor: 'color-mix(in srgb, var(--mlb-danger) 50%, transparent)',
              background: 'color-mix(in srgb, var(--mlb-danger) 12%, var(--mlb-bg-1))',
              color: 'var(--mlb-danger)',
            }}
          >
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <AlertTriangle size={13} />
              <span>
                {L(
                  `检测到 ${resolved.conflicts.length} 项配卡冲突`,
                  `${resolved.conflicts.length} Loadout Conflict${resolved.conflicts.length > 1 ? 's' : ''}`,
                )}
              </span>
            </strong>
            <ul
              style={{
                margin: '4px 0 0',
                paddingLeft: 18,
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
              }}
            >
              {resolved.conflicts.map((msg, idx) => (
                <li key={idx}>{msg}</li>
              ))}
            </ul>
          </div>
        )}

        {topSlots.length > 0 && (
          <div className="mlbTopRow">{topSlots.map(renderCanvasSlot)}</div>
        )}

        <div className={`mlbMainGrid ${resolved.templateId === 'companion' ? 'is-cols-5' : 'is-cols-4'}`}>
          {mainSlots.map(renderCanvasSlot)}
        </div>

        {arcaneSlots.length > 0 && (
          <div className="mlbArcaneRow">{arcaneSlots.map(renderCanvasSlot)}</div>
        )}

        <AnimatePresence initial={false}>
          {notice && (
            <m.div
              key={notice}
              role="status"
              className="mlbNotice"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? MOTION_DURATIONS.t1Fade : 0.16 }}
            >
              {notice}
            </m.div>
          )}
        </AnimatePresence>
      </div>

      {/* Right Panel: 3-State Inventory Diff & Live WFM Purchase Queue */}
      <aside className="mlbRightRail">
        <div className="mlbPanelHead">
          <h3>{L('库存核对与补齐', 'Inventory & Acquire')}</h3>
        </div>

        <div className="mlbMetricsGrid cmdTabular">
          <div className="mlbMetric is-mint">
            <span>{L('已达标', 'Ready')}</span>
            <strong>
              <MotionNumber value={resolved.summary.ownedReadyCount} />
            </strong>
          </div>
          <div className="mlbMetric is-gold">
            <span>{L('未满级', 'Upgrade')}</span>
            <strong>
              <MotionNumber value={resolved.summary.underleveledCount} />
            </strong>
          </div>
          <div className="mlbMetric is-warn">
            <span>{L('缺失可购', 'Buyable')}</span>
            <strong>
              <MotionNumber value={resolved.summary.missingTradableCount} />
            </strong>
          </div>
          <div className="mlbMetric is-muted">
            <span>{L('不可交易', 'Farm')}</span>
            <strong>
              <MotionNumber value={resolved.summary.missingUntradableCount} />
            </strong>
          </div>
        </div>

        {resolved.summary.totalEndoNeeded > 0 && (
          <div className="mlbCostBox cmdTabular">
            <span>{L('未满级 MOD 升满缺口', 'Mod Upgrade Deficit')}</span>
            <strong>
              <MotionNumber value={resolved.summary.totalEndoNeeded} suffix=" Endo" /> ·{' '}
              <MotionNumber
                value={resolved.summary.totalCreditsNeeded}
                suffix={L(' 星币', ' Cr')}
              />
            </strong>
          </div>
        )}

        {resolved.summary.missingTradableCount > 0 && (
          <div className="mlbCostBox cmdTabular">
            <span>{L('缺失可交易卡片估算', 'Est. Missing Market Cost')}</span>
            <strong>
              ~<MotionNumber value={resolved.summary.estimatedMissingPlatinum} suffix="p" />
            </strong>
          </div>
        )}

        <div className="mlbActionStack">
          <button
            type="button"
            className="mlbPrimaryBtn"
            disabled={saving}
            onClick={() => void handleSave()}
          >
            <BookmarkCheck size={14} />
            <span>{saving ? L('保存中…', 'Saving…') : L('保存此配卡', 'Save Build')}</span>
          </button>

          {resolved.summary.missingTradableCount > 0 && (
            <button
              type="button"
              className="mlbGoldBtn"
              disabled={purchaseBusy}
              onClick={() => void handleStartMissingPurchase()}
            >
              <ShoppingCart size={14} />
              <span>
                {purchaseBusy
                  ? L('正在拉取 WM 最低价卖家…', 'Fetching live WFM sellers…')
                  : L(
                      `一键查缺卡最低价 (${resolved.summary.missingTradableCount})`,
                      `Live WFM Purchase Queue (${resolved.summary.missingTradableCount})`,
                    )}
              </span>
            </button>
          )}

          {resolved.summary.underleveledCount > 0 && onFavorite && (
            <button
              type="button"
              className="mlbSecBtn"
              onClick={handleAddUnderleveledFavorites}
            >
              <Star size={13} />
              <span>
                {L(
                  `未满级加入升级计划 (${resolved.summary.underleveledCount})`,
                  `Add Underleveled to Plan (${resolved.summary.underleveledCount})`,
                )}
              </span>
            </button>
          )}

          <div className="mlbActionRow2">
            <button
              type="button"
              className="mlbSecBtn"
              onClick={() => void handleCopyShareCode()}
            >
              {copiedCode ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedCode ? L('已复制码', 'Copied') : L('分享码', 'Share')}</span>
            </button>
            <button
              type="button"
              className="mlbSecBtn"
              onClick={handleAskOrdisOptimize}
            >
              <Sparkles size={13} />
              <span>{L('Ordis 优化', 'Ask Ordis')}</span>
            </button>
          </div>
        </div>

        {missingUntradable.length > 0 && (
          <div className="mlbUntradableBox">
            <strong>{L('不可交易缺卡（仅刷取/声望）：', 'Untradable Missing:')}</strong>
            <ul>
              {missingUntradable.map(s => (
                <li key={s.slotIndex}>
                  <span>{en ? s.name : s.zh || s.name}</span>
                  {s.dropHint && <small>{s.dropHint}</small>}
                </li>
              ))}
            </ul>
          </div>
        )}

        <AnimatePresence initial={false}>
          {purchasePlans && (
            <m.div
              key="mlb-purchase-queue"
              className="mlbPurchaseWrap"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{
                duration: reduced ? MOTION_DURATIONS.t1Fade : MOTION_DURATIONS.t2Enter,
                ease: MOTION_EASE.outExpo,
              }}
            >
              <MissingPurchaseCard
                key={`mlb-purchase-${purchaseGen}`}
                title={L(`${equipDisplay} · 缺卡采购队列`, `${equipDisplay} · Purchase Queue`)}
                initialItems={purchasePlans}
                initialPlayerPlatinum={resolved.summary.playerPlatinum}
                en={en}
              />
            </m.div>
          )}
        </AnimatePresence>
      </aside>

      {modals}
    </section>
  );
}
