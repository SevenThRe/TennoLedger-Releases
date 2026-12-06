import {
  ArrowUpRight,
  Copy,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import type { LiveCollectionWithUpgrades } from '../../assistantRuntime.ts';
import { modRankOwnership, modUpgradeCost } from '../../modUpgradePlan.ts';
import { MOTION_DURATIONS, MOTION_EASE } from '../../motionModel.ts';
import { MotionNumber, useMotion } from '../../MotionProvider.tsx';
import { useCollectionSnapshot } from '../../useCollectionSnapshot.ts';
import type {
  MissingPurchaseItemPlan,
  ResolvedBuildLoadout,
  ResolvedLoadoutSlot,
} from '../loadoutModel.ts';
import {
  computeLoadoutStatSummary,
  encodeLoadoutShareCode,
} from '../loadoutModel.ts';
import {
  fetchMissingPurchaseQuotes,
  openLoadoutInBuilder,
  saveAdoptedLoadout,
} from '../loadoutRuntime.ts';
import MissingPurchaseCard from './MissingPurchaseCard.tsx';
import PolarityIcon from './PolarityIcon.tsx';
import './ordisCards.css';

type BuildLoadoutCardProps = {
  loadout: ResolvedBuildLoadout;
  warnings?: readonly string[];
  accountScope?: string;
  en: boolean;
  initialAdopted?: boolean;
  initialAdoptedDraftId?: string;
  onAdoptedChange?: (adopted: boolean, adoptedDraftId?: string) => void;
  onCloseDrawer?: () => void;
  onAddFavorites?: (itemIds: string[]) => Promise<void> | void;
};

function rarityClass(rarity: string | undefined): string {
  const r = (rarity ?? '').toLowerCase();
  if (r.includes('legendary') || r.includes('prime') || r.includes('galvanized')) return 'is-legendary';
  if (r.includes('rare') || r.includes('gold') || r.includes('riven')) return 'is-rare';
  if (r.includes('uncommon') || r.includes('silver')) return 'is-uncommon';
  return 'is-common';
}

function critTierDisplay(
  tier: 'normal' | 'yellow' | 'orange' | 'red' | 'red_plus' | undefined,
  en: boolean,
): { text: string; toneClass: string } | null {
  switch (tier) {
    case 'yellow':
      return { text: en ? 'Yellow Crit' : '黄暴 T1', toneClass: 'is-gold' };
    case 'orange':
      return { text: en ? 'Orange Crit' : '橙暴 T2', toneClass: 'is-warn' };
    case 'red':
      return { text: en ? 'Red Crit' : '红暴 T3', toneClass: 'is-warn' };
    case 'red_plus':
      return { text: en ? 'Red+ Crit' : '超红暴 T4+', toneClass: 'is-warn' };
    case 'normal':
      return { text: en ? 'Normal Hit' : '普通命中', toneClass: '' };
    default:
      return null;
  }
}

function slotKindLabel(kind: ResolvedLoadoutSlot['slotKind'], en: boolean): string {
  switch (kind) {
    case 'aura':
      return en ? 'Aura' : '光环';
    case 'stance':
      return en ? 'Stance' : '架势';
    case 'posture':
      return en ? 'Posture' : '姿态';
    case 'exilus':
      return en ? 'Exilus' : '特殊';
    case 'arcane':
      return en ? 'Arcane' : '赋能';
    default:
      return '';
  }
}

export default function BuildLoadoutCard({
  loadout,
  warnings,
  accountScope,
  en,
  initialAdopted,
  initialAdoptedDraftId,
  onAdoptedChange,
  onCloseDrawer,
  onAddFavorites,
}: BuildLoadoutCardProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const snapshot = useCollectionSnapshot() as LiveCollectionWithUpgrades | null;
  const [adopted, setAdopted] = useState(Boolean(initialAdopted));
  const [adoptedDraftId, setAdoptedDraftId] = useState<string | undefined>(
    initialAdoptedDraftId ?? loadout.draft.id,
  );
  const [adopting, setAdopting] = useState(false);

  useEffect(() => {
    if (initialAdopted !== undefined) setAdopted(Boolean(initialAdopted));
  }, [initialAdopted]);

  useEffect(() => {
    if (initialAdoptedDraftId) setAdoptedDraftId(initialAdoptedDraftId);
  }, [initialAdoptedDraftId]);
  const [copiedCode, setCopiedCode] = useState(false);
  const [addedUpgradeFavs, setAddedUpgradeFavs] = useState(false);
  const [purchaseLoading, setPurchaseLoading] = useState(false);
  const [purchasePlans, setPurchasePlans] = useState<MissingPurchaseItemPlan[] | null>(null);
  const [statusNote, setStatusNote] = useState('');

  const liveLoadout = useMemo<ResolvedBuildLoadout>(() => {
    if (!snapshot || (snapshot.upgradeCountsByRank == null && snapshot.counts == null)) {
      return loadout;
    }

    let ownedReadyCount = 0;
    let underleveledCount = 0;
    let missingTradableCount = 0;
    let missingUntradableCount = 0;
    let totalEndoNeeded = 0;
    let totalCreditsNeeded = 0;
    let estimatedMissingPlatinum = 0;

    const slots: ResolvedLoadoutSlot[] = loadout.slots.map(slot => {
      if (slot.riven) {
        ownedReadyCount += 1;
        return slot;
      }
      if (!slot.itemId || slot.status === 'empty' || slot.status === 'unresolved') {
        return slot;
      }

      const isArcane = slot.slotKind === 'arcane';
      const rankOwn = modRankOwnership(snapshot.upgradeCountsByRank, slot.itemId, slot.maxRank);
      const countFallback = snapshot.counts?.[slot.itemId] ?? 0;
      const ownedCount = rankOwn.known ? (rankOwn.owned ?? 0) : countFallback;
      const ownedHighestRank = rankOwn.known
        ? rankOwn.highestRank
        : countFallback > 0
          ? slot.ownedHighestRank !== null && slot.ownedCount === countFallback
            ? slot.ownedHighestRank
            : isArcane
              ? Math.min(
                  slot.maxRank,
                  Math.max(0, Math.floor((Math.sqrt(8 * countFallback + 1) - 3) / 2)),
                )
              : 0
          : null;

      let status: ResolvedLoadoutSlot['status'];
      let endoNeeded = 0;
      let creditsNeeded = 0;

      if ((ownedCount ?? 0) <= 0) {
        if (slot.tradable) {
          status = 'missing_tradable';
          missingTradableCount += 1;
          if (slot.estimatedPrice !== null) estimatedMissingPlatinum += slot.estimatedPrice;
        } else {
          status = 'missing_untradable';
          missingUntradableCount += 1;
        }
      } else if (ownedHighestRank !== null && ownedHighestRank < slot.targetRank) {
        status = 'owned_underleveled';
        underleveledCount += 1;
        if (!isArcane) {
          const mult =
            slot.rarity === 'Legendary'
              ? 4
              : slot.rarity === 'Rare'
                ? 3
                : slot.rarity === 'Uncommon'
                  ? 2
                  : 1;
          const cost = modUpgradeCost(ownedHighestRank, slot.targetRank, mult);
          endoNeeded = cost?.endo ?? 0;
          creditsNeeded = cost?.credits ?? 0;
          totalEndoNeeded += endoNeeded;
          totalCreditsNeeded += creditsNeeded;
        }
      } else {
        status = 'owned_ready';
        ownedReadyCount += 1;
      }

      return {
        ...slot,
        status,
        ownedCount,
        ownedHighestRank,
        endoNeeded,
        creditsNeeded,
      };
    });

    const livePlat = snapshot.playerProfile?.platinum;
    const playerPlatinum =
      typeof livePlat === 'number' && Number.isFinite(livePlat)
        ? Math.round(livePlat)
        : loadout.summary.playerPlatinum;
    const platinumSufficient =
      playerPlatinum !== null ? playerPlatinum >= estimatedMissingPlatinum : null;

    return {
      ...loadout,
      inventoryKnown: true,
      slots,
      summary: {
        ...loadout.summary,
        ownedReadyCount,
        underleveledCount,
        missingTradableCount,
        missingUntradableCount,
        totalEndoNeeded,
        totalCreditsNeeded,
        estimatedMissingPlatinum,
        playerPlatinum,
        platinumSufficient,
      },
    };
  }, [loadout, snapshot]);

  const topSlots = useMemo(
    () => liveLoadout.slots.filter(s => s.slotKind === 'aura' || s.slotKind === 'stance' || s.slotKind === 'posture' || s.slotKind === 'exilus'),
    [liveLoadout.slots],
  );
  const mainSlots = useMemo(
    () => liveLoadout.slots.filter(s => s.slotKind === 'main'),
    [liveLoadout.slots],
  );
  const arcaneSlots = useMemo(
    () => liveLoadout.slots.filter(s => s.slotKind === 'arcane'),
    [liveLoadout.slots],
  );
  const missingTradableSlots = useMemo(
    () => liveLoadout.slots.filter(s => s.status === 'missing_tradable' && s.itemId && s.marketSlug),
    [liveLoadout.slots],
  );
  const missingUntradableSlots = useMemo(
    () => liveLoadout.slots.filter(s => s.status === 'missing_untradable'),
    [liveLoadout.slots],
  );
  const underleveledIds = useMemo(
    () =>
      liveLoadout.slots
        .filter(s => s.status === 'owned_underleveled' && s.itemId)
        .map(s => s.itemId!),
    [liveLoadout.slots],
  );
  const conflicts = liveLoadout.conflicts ?? [];
  const statSummary = useMemo(
    () =>
      liveLoadout.statSummary ??
      computeLoadoutStatSummary(liveLoadout.slots, liveLoadout.templateId, liveLoadout.archonShardFrame),
    [liveLoadout.statSummary, liveLoadout.slots, liveLoadout.templateId, liveLoadout.archonShardFrame],
  );

  const equipDisplay = en
    ? liveLoadout.equipment.name
    : liveLoadout.equipment.zh || liveLoadout.equipment.name;

  const handleAdopt = async () => {
    setAdopting(true);
    setStatusNote('');
    try {
      const draftToSave = adoptedDraftId
        ? { ...liveLoadout.draft, id: adoptedDraftId }
        : liveLoadout.draft;
      const saved = await saveAdoptedLoadout(accountScope, draftToSave);
      setAdoptedDraftId(saved.id);
      setAdopted(true);
      onAdoptedChange?.(true, saved.id);
      if (missingTradableSlots.length > 0) {
        setStatusNote(
          L(
            `已保存至「模组装配」库。检测到缺 ${missingTradableSlots.length} 张可交易卡，可一键拉取 WM 实时最低价采购队列。`,
            `Saved to Loadout Builder. ${missingTradableSlots.length} tradable cards missing—fetch live WFM quotes below.`,
          ),
        );
      } else {
        setStatusNote(L('已保存至「模组装配」库，全卡齐备！', 'Saved to Loadout Builder—all cards owned!'));
      }
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : String(err));
    } finally {
      setAdopting(false);
    }
  };

  const handleStartLiveQuotes = async () => {
    if (missingTradableSlots.length === 0 || purchaseLoading) return;
    setPurchaseLoading(true);
    setStatusNote('');
    try {
      const plans = await fetchMissingPurchaseQuotes({
        items: missingTradableSlots.map(s => ({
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
    } catch (err) {
      setStatusNote(
        err instanceof Error
          ? err.message
          : L('拉取 WM 实时报价失败，请稍后重试', 'Failed to fetch live WFM quotes. Please try again.'),
      );
    } finally {
      setPurchaseLoading(false);
    }
  };

  const handleCopyShareCode = async () => {
    const code = encodeLoadoutShareCode(loadout.draft);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(code).catch(() => {});
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    }
  };

  const handleOpenInBuilder = () => {
    openLoadoutInBuilder(
      adoptedDraftId ? { ...loadout.draft, id: adoptedDraftId } : loadout.draft,
    );
    onCloseDrawer?.();
  };

  const handleAddUnderleveledToPlan = async () => {
    if (underleveledIds.length === 0 || !onAddFavorites) return;
    setStatusNote('');
    try {
      await onAddFavorites(underleveledIds);
      setAddedUpgradeFavs(true);
    } catch (err) {
      setStatusNote(
        err instanceof Error
          ? err.message
          : L('加入升级计划失败，请稍后重试', 'Failed to add to upgrade plan. Please try again.'),
      );
    }
  };

  const renderSlotTile = (slot: ResolvedLoadoutSlot) => {
    const isEmpty = !slot.itemId && !slot.riven && !slot.rivenId && !slot.unresolvedName;
    const isArcane = slot.slotKind === 'arcane';
    const label = en ? slot.name : slot.zh || slot.name;
    const kindTag = slotKindLabel(slot.slotKind, en);

    const statusBadge = (() => {
      switch (slot.status) {
        case 'owned_ready':
          return <span className="ordisModStatus is-ready">✓</span>;
        case 'owned_underleveled':
          return (
            <span className="ordisModStatus is-under cmdTabular">
              R{slot.ownedHighestRank ?? 0}→{slot.targetRank}
            </span>
          );
        case 'missing_tradable':
          return (
            <span className="ordisModStatus is-missing cmdTabular">
              {slot.estimatedPrice !== null ? `${slot.estimatedPrice}p` : L('缺', 'Miss')}
            </span>
          );
        case 'missing_untradable':
          return <span className="ordisModStatus is-untradable">{L('不可交易', 'Farm')}</span>;
        case 'unresolved':
          return <span className="ordisModStatus is-warn">?</span>;
        default:
          return null;
      }
    })();

    return (
      <div
        key={`${slot.slotKind}-${slot.slotIndex}`}
        className={`ordisModTile ${rarityClass(slot.rarity)} ${isEmpty ? 'is-empty' : ''} ${isArcane ? 'is-arcane' : ''} is-status-${slot.status}`}
        title={
          isEmpty
            ? kindTag || L('空槽位', 'Empty')
            : `${label}${slot.effectPreview ? `\n${slot.effectPreview}` : ''}${slot.dropHint ? `\n${L('获取：', 'Drop: ')}${slot.dropHint}` : ''}`
        }
      >
        {!isEmpty && slot.cardImage && (
          <img
            src={slot.cardImage}
            alt=""
            className="ordisModArt"
            loading="lazy"
            draggable={false}
          />
        )}
        <div className="ordisModShade" />
        <div className="ordisModTop">
          {kindTag && <span className="ordisModKindTag">{kindTag}</span>}
          {!isEmpty && !isArcane && (
            <span
              className={`ordisModDrain cmdTabular is-${slot.polarityMatch}`}
            >
              {slot.slotKind === 'aura' || slot.slotKind === 'stance' || slot.slotKind === 'posture'
                ? `+${slot.effectiveDrain}`
                : slot.effectiveDrain}
              <PolarityIcon polarity={slot.modPolarity} size={10} />
            </span>
          )}
          {!isEmpty && isArcane && (
            <span className="ordisModDrain cmdTabular">R{slot.targetRank}</span>
          )}
        </div>
        <div className="ordisModBottom">
          <span className="ordisModName">{isEmpty ? kindTag || '—' : label}</span>
          <div className="ordisModMetaRow">
            {!isEmpty && !isArcane && slot.maxRank > 0 && (
              <span className="ordisModRankTxt cmdTabular">
                R{slot.targetRank}/{slot.maxRank}
              </span>
            )}
            {statusBadge}
          </div>
        </div>
      </div>
    );
  };

  const mainGridClass =
    loadout.templateId === 'companion' ? 'ordisModGrid is-cols-5' : 'ordisModGrid is-cols-4';

  return (
    <div className="ordisCardScope cmdBentoCard is-gold ordisLoadoutCard">
      <div className="cmdBentoStack">
        <div className="ordisLoadoutHeader">
          <div className="ordisLoadoutTitleWrap">
            {loadout.equipment.image && (
              <img
                src={loadout.equipment.image}
                alt={equipDisplay}
                className="ordisLoadoutThumb"
              />
            )}
            <div>
              <div className="cmdBentoTitleLine">
                <img className="cmdAssetIcon" src="/reference/ui/Modular.png" alt="" />
                <strong>{loadout.draft.title || equipDisplay}</strong>
              </div>
              <div className="ordisLoadoutSub cmdTabular">
                <span>{equipDisplay}</span>
                {loadout.draft.sourceLabel && <span>· {loadout.draft.sourceLabel}</span>}
                <span>
                  · {L('容量', 'Cap')} {loadout.capacityUsed}/{loadout.capacityTotal}
                </span>
                {loadout.estimatedFormaCount > 0 && (
                  <span>· ~{loadout.estimatedFormaCount} Forma</span>
                )}
              </div>
            </div>
          </div>

          <div className="cmdPillRow">
            <span className="cmdPillMicro is-mint cmdTabular">
              ✓ {liveLoadout.summary.ownedReadyCount}
            </span>
            {liveLoadout.summary.underleveledCount > 0 && (
              <span className="cmdPillMicro is-gold cmdTabular">
                ↑ {liveLoadout.summary.underleveledCount}
              </span>
            )}
            {liveLoadout.summary.missingTradableCount > 0 && (
              <span className="cmdPillMicro is-warn cmdTabular">
                {L(`缺 ${liveLoadout.summary.missingTradableCount} (~`, `-${liveLoadout.summary.missingTradableCount} (~`)}
                <MotionNumber value={liveLoadout.summary.estimatedMissingPlatinum} suffix="p)" />
              </span>
            )}
          </div>
        </div>

        {statSummary?.kind === 'warframe' && (
          <div className="ordisStatStrip cmdTabular" aria-label={L('战甲技能面板预估', 'Warframe Ability Stats Estimate')}>
            <span className="cmdRewardChip">
              {L('强度', 'STR')} <strong>{statSummary.strengthPct}%</strong>
            </span>
            <span className="cmdRewardChip">
              {L('持续', 'DUR')} <strong>{statSummary.durationPct}%</strong>
            </span>
            <span className="cmdRewardChip">
              {L('范围', 'RNG')} <strong>{statSummary.rangePct}%</strong>
            </span>
            <span className="cmdRewardChip">
              {L('效率', 'EFF')} <strong>{statSummary.efficiencyPct}%</strong>
            </span>
            {statSummary.estimatedEhp && (
              <span className="cmdPillMicro is-mint">
                EHP <strong>{Math.round(statSummary.estimatedEhp.totalEhp).toLocaleString()}</strong> ·{' '}
                {Math.round(statSummary.estimatedEhp.healthDrPct)}% DR
              </span>
            )}
            {statSummary.archonShardBonuses.length > 0 && (
              <span className="cmdPillMicro is-gold">
                {L('源力石', 'Shards')}: {statSummary.archonShardBonuses.join(' · ')}
              </span>
            )}
          </div>
        )}

        {statSummary?.kind === 'weapon' && (
          <div className="ordisStatStrip cmdTabular" aria-label={L('武器 DPS 与双暴预估', 'Weapon DPS & Crit/Status Estimate')}>
            <span className="cmdPillMicro is-gold">
              {L('爆发 DPS', 'Burst')} {statSummary.burstDpsIndex.toLocaleString()}
            </span>
            <span className="cmdPillMicro is-mint">
              {L('持续 DPS', 'Sustain')} {statSummary.sustainedDpsIndex.toLocaleString()}
            </span>
            {statSummary.vsArmoredDpsIndex !== undefined && (
              <span className="cmdRewardChip">
                {L('对甲 DPS', 'Armored DPS')} <strong>{statSummary.vsArmoredDpsIndex.toLocaleString()}</strong>
              </span>
            )}
            <span className="cmdRewardChip">
              {L('双暴', 'Crit')} {statSummary.critChancePct}% / {statSummary.critMultiplier}x
            </span>
            {(() => {
              const badge = critTierDisplay(statSummary.critTierLabel, en);
              return badge ? (
                <span className={`cmdPillMicro ${badge.toneClass}`.trim()}>
                  {badge.text}
                </span>
              ) : null;
            })()}
            <span className="cmdRewardChip">
              {L('触发', 'Status')} {statSummary.statusChancePct}%
              {statSummary.procsPerSecond !== undefined && (
                <> · {statSummary.procsPerSecond}/s</>
              )}
            </span>
            {statSummary.multishotMult > 1 && (
              <span className="cmdRewardChip">
                {L('多重', 'MS')} {statSummary.multishotMult}x
              </span>
            )}
            {statSummary.conditionOverloadActive && (
              <span className="cmdPillMicro is-gold">
                {L('异况超量', 'CO')}
              </span>
            )}
            {statSummary.activeElements.length > 0 && (
              <span className="cmdRewardChip">
                {statSummary.activeElements.join(' + ')}
              </span>
            )}
          </div>
        )}

        {topSlots.length > 0 && (
          <div className="ordisModTopRow">{topSlots.map(renderSlotTile)}</div>
        )}

        <div className={mainGridClass}>{mainSlots.map(renderSlotTile)}</div>

        {arcaneSlots.length > 0 && (
          <div className="ordisArcaneRow">{arcaneSlots.map(renderSlotTile)}</div>
        )}

        {liveLoadout.summary.totalEndoNeeded > 0 && (
          <div className="ordisLoadoutNote cmdTabular">
            <img className="cmdAssetIcon is-xs" src="/reference/ui/endo.png" alt="" />
            <span>
              {L(
                `未满级 MOD 补齐需 ${liveLoadout.summary.totalEndoNeeded.toLocaleString()} Endo + ${liveLoadout.summary.totalCreditsNeeded.toLocaleString()} 星币`,
                `Upgrade deficit: ${liveLoadout.summary.totalEndoNeeded.toLocaleString()} Endo + ${liveLoadout.summary.totalCreditsNeeded.toLocaleString()} Credits`,
              )}
            </span>
          </div>
        )}

        {missingUntradableSlots.length > 0 && (
          <div className="ordisUntradableStrip">
            <strong>{L('不可交易缺卡（仅掉落/声望获取）：', 'Untradable missing (farm/standing): ')}</strong>
            {missingUntradableSlots.map(s => (
              <span key={s.slotIndex} className="cmdRewardChip">
                {en ? s.name : s.zh || s.name}
                {s.dropHint ? ` · ${s.dropHint}` : ''}
              </span>
            ))}
          </div>
        )}

        {conflicts.length > 0 && (
          <div
            role="alert"
            className="ordisLoadoutWarn"
            style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}
          >
            <img className="cmdAssetIcon is-xs" src="/reference/ui/warning.png" alt="" style={{ marginTop: 1 }} />
            <span>{conflicts.join(' · ')}</span>
          </div>
        )}

        {warnings && warnings.length > 0 && (
          <div className="ordisLoadoutWarn">{warnings.join(' · ')}</div>
        )}

        {loadout.draft.notes && <p className="cmdBentoSub">{loadout.draft.notes}</p>}

        <div className="ordisLoadoutActionBar">
          <button
            type="button"
            className={`cmdGhostCardBtn ${adopted ? 'is-mint' : 'is-gold'}`}
            disabled={adopting}
            onClick={() => void handleAdopt()}
          >
            <img className="cmdAssetIcon is-xs" src="/reference/ui/tick.png" alt="" />
            <span>{adopted ? L('已采用保存', 'Adopted') : L('采用此配卡', 'Adopt Build')}</span>
          </button>

          {missingTradableSlots.length > 0 && !purchasePlans && (
            <button
              type="button"
              className="cmdGhostCardBtn is-gold"
              disabled={purchaseLoading}
              onClick={() => void handleStartLiveQuotes()}
            >
              <img className="cmdAssetIcon is-xs" src="/reference/ui/wfMarketIcon.png" alt="" />
              <span>
                {purchaseLoading
                  ? L('查询 WM 盘口…', 'Checking WFM…')
                  : L(`缺卡查价采购 (${missingTradableSlots.length})`, `Buy Missing (${missingTradableSlots.length})`)}
              </span>
            </button>
          )}

          <button
            type="button"
            className="cmdGhostCardBtn"
            onClick={handleOpenInBuilder}
          >
            <img className="cmdAssetIcon is-xs" src="/reference/ui/wrench.png" alt="" />
            <span>{L('在装配台打开', 'Open Builder')}</span>
            <ArrowUpRight size={11} />
          </button>

          <button
            type="button"
            className="cmdGhostCardBtn"
            onClick={() => void handleCopyShareCode()}
          >
            {copiedCode ? <img className="cmdAssetIcon is-xs" src="/reference/ui/tick.png" alt="" /> : <Copy size={12} />}
            <span>{copiedCode ? L('已复制分享码', 'Copied Code') : L('分享码', 'Share Code')}</span>
          </button>

          {underleveledIds.length > 0 && onAddFavorites && (
            <button
              type="button"
              className={`cmdGhostCardBtn ${addedUpgradeFavs ? 'is-mint' : ''}`}
              disabled={addedUpgradeFavs}
              onClick={() => void handleAddUnderleveledToPlan()}
            >
              <img className="cmdAssetIcon is-xs" src="/reference/ui/star2.png" alt="" />
              <span>
                {addedUpgradeFavs
                  ? L('已加入升级计划', 'Added to Plan')
                  : L(`加入升级计划 (${underleveledIds.length})`, `Track Upgrades (${underleveledIds.length})`)}
              </span>
            </button>
          )}
        </div>

        {statusNote && <div className="ordisLoadoutStatusNote">{statusNote}</div>}

        <AnimatePresence initial={false}>
          {purchasePlans && (
            <m.div
              key="embedded-purchase"
              className="ordisEmbeddedPurchase"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
              transition={{
                duration: reduced ? MOTION_DURATIONS.t1Fade : MOTION_DURATIONS.t2Enter,
                ease: MOTION_EASE.outExpo,
              }}
            >
              <MissingPurchaseCard
                title={L(
                  `${equipDisplay} · 缺卡实时采购队列`,
                  `${equipDisplay} · Missing Card Purchase Queue`,
                )}
                initialItems={purchasePlans}
                initialPlayerPlatinum={liveLoadout.summary.playerPlatinum}
                en={en}
              />
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
