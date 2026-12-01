import {
  ArrowUpRight,
  BookmarkCheck,
  Check,
  Copy,
  Layers,
  ShoppingCart,
  Sparkles,
  Star,
  Wrench,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useMemo, useState } from 'react';
import { MOTION_DURATIONS, MOTION_EASE } from '../../motionModel.ts';
import { MotionNumber, useMotion } from '../../MotionProvider.tsx';
import type {
  MissingPurchaseItemPlan,
  ResolvedBuildLoadout,
  ResolvedLoadoutSlot,
} from '../loadoutModel.ts';
import { encodeLoadoutShareCode } from '../loadoutModel.ts';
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
  onCloseDrawer,
  onAddFavorites,
}: BuildLoadoutCardProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const [adopted, setAdopted] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [addedUpgradeFavs, setAddedUpgradeFavs] = useState(false);
  const [purchaseLoading, setPurchaseLoading] = useState(false);
  const [purchasePlans, setPurchasePlans] = useState<MissingPurchaseItemPlan[] | null>(null);
  const [statusNote, setStatusNote] = useState('');

  const topSlots = useMemo(
    () => loadout.slots.filter(s => s.slotKind === 'aura' || s.slotKind === 'stance' || s.slotKind === 'posture' || s.slotKind === 'exilus'),
    [loadout.slots],
  );
  const mainSlots = useMemo(
    () => loadout.slots.filter(s => s.slotKind === 'main'),
    [loadout.slots],
  );
  const arcaneSlots = useMemo(
    () => loadout.slots.filter(s => s.slotKind === 'arcane'),
    [loadout.slots],
  );
  const missingTradableSlots = useMemo(
    () => loadout.slots.filter(s => s.status === 'missing_tradable' && s.itemId && s.marketSlug),
    [loadout.slots],
  );
  const missingUntradableSlots = useMemo(
    () => loadout.slots.filter(s => s.status === 'missing_untradable'),
    [loadout.slots],
  );
  const underleveledIds = useMemo(
    () =>
      loadout.slots
        .filter(s => s.status === 'owned_underleveled' && s.itemId)
        .map(s => s.itemId!),
    [loadout.slots],
  );

  const equipDisplay = en
    ? loadout.equipment.name
    : loadout.equipment.zh || loadout.equipment.name;

  const handleAdopt = async () => {
    setAdopting(true);
    setStatusNote('');
    try {
      await saveAdoptedLoadout(accountScope, loadout.draft);
      setAdopted(true);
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
    openLoadoutInBuilder(loadout.draft);
    onCloseDrawer?.();
  };

  const handleAddUnderleveledToPlan = async () => {
    if (underleveledIds.length === 0 || !onAddFavorites) return;
    await onAddFavorites(underleveledIds);
    setAddedUpgradeFavs(true);
  };

  const renderSlotTile = (slot: ResolvedLoadoutSlot) => {
    const isEmpty = !slot.itemId && !slot.unresolvedName;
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
                <Layers size={13} className="cmdGoldIcon" />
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
              ✓ {loadout.summary.ownedReadyCount}
            </span>
            {loadout.summary.underleveledCount > 0 && (
              <span className="cmdPillMicro is-gold cmdTabular">
                ↑ {loadout.summary.underleveledCount}
              </span>
            )}
            {loadout.summary.missingTradableCount > 0 && (
              <span className="cmdPillMicro is-warn cmdTabular">
                {L(`缺 ${loadout.summary.missingTradableCount} (~`, `-${loadout.summary.missingTradableCount} (~`)}
                <MotionNumber value={loadout.summary.estimatedMissingPlatinum} suffix="p)" />
              </span>
            )}
          </div>
        </div>

        {topSlots.length > 0 && (
          <div className="ordisModTopRow">{topSlots.map(renderSlotTile)}</div>
        )}

        <div className={mainGridClass}>{mainSlots.map(renderSlotTile)}</div>

        {arcaneSlots.length > 0 && (
          <div className="ordisArcaneRow">{arcaneSlots.map(renderSlotTile)}</div>
        )}

        {loadout.summary.totalEndoNeeded > 0 && (
          <div className="ordisLoadoutNote cmdTabular">
            <Sparkles size={12} className="cmdGoldIcon" />
            <span>
              {L(
                `未满级 MOD 补齐需 ${loadout.summary.totalEndoNeeded.toLocaleString()} Endo + ${loadout.summary.totalCreditsNeeded.toLocaleString()} 星币`,
                `Upgrade deficit: ${loadout.summary.totalEndoNeeded.toLocaleString()} Endo + ${loadout.summary.totalCreditsNeeded.toLocaleString()} Credits`,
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
            {adopted ? <BookmarkCheck size={12} /> : <Check size={12} />}
            <span>{adopted ? L('已采用保存', 'Adopted') : L('采用此配卡', 'Adopt Build')}</span>
          </button>

          {missingTradableSlots.length > 0 && !purchasePlans && (
            <button
              type="button"
              className="cmdGhostCardBtn is-gold"
              disabled={purchaseLoading}
              onClick={() => void handleStartLiveQuotes()}
            >
              <ShoppingCart size={12} />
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
            <Wrench size={12} />
            <span>{L('在装配台打开', 'Open Builder')}</span>
            <ArrowUpRight size={11} />
          </button>

          <button
            type="button"
            className="cmdGhostCardBtn"
            onClick={() => void handleCopyShareCode()}
          >
            {copiedCode ? <Check size={12} /> : <Copy size={12} />}
            <span>{copiedCode ? L('已复制分享码', 'Copied Code') : L('分享码', 'Share Code')}</span>
          </button>

          {underleveledIds.length > 0 && onAddFavorites && (
            <button
              type="button"
              className={`cmdGhostCardBtn ${addedUpgradeFavs ? 'is-mint' : ''}`}
              disabled={addedUpgradeFavs}
              onClick={() => void handleAddUnderleveledToPlan()}
            >
              <Star size={12} />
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
                initialPlayerPlatinum={loadout.summary.playerPlatinum}
                en={en}
              />
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
