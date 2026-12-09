import { AnimatePresence, m } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { computeCapacityBarState } from '../assistant/loadoutBuilderModel.ts';
import type { ModPolarity, ResolvedBuildLoadout } from '../assistant/loadoutModel.ts';
import { useEscapeHandler } from '../escapeStack.ts';
import { MOTION_DURATIONS } from '../motionModel.ts';
import { MotionNumber, useMotion } from '../MotionProvider.tsx';
import {
  LoadoutArcaneCard,
  LoadoutModCard,
  type LoadoutDragData,
  type LoadoutEditMode,
} from './LoadoutModCard.tsx';

export type { LoadoutDragData, LoadoutEditMode };

export interface LoadoutModCanvasProps {
  resolved: ResolvedBuildLoadout;
  en: boolean;
  editMode: LoadoutEditMode;
  targetedSlotIndex: number | null;
  swapSourceSlotIndex: number | null;
  activeDragData: LoadoutDragData | null;
  notice: string | null;
  onSelectTargetSlot: (slotIndex: number | null) => void;
  onSetSlotRank: (slotIndex: number, rank: number) => void;
  onSetSlotPolarity: (slotIndex: number, polarity: ModPolarity) => void;
  onClearSlot: (slotIndex: number) => void;
  onSwapSlotClick: (slotIndex: number) => void;
}

export default function LoadoutModCanvas({
  resolved,
  en,
  editMode,
  targetedSlotIndex,
  swapSourceSlotIndex,
  activeDragData,
  notice,
  onSelectTargetSlot,
  onSetSlotRank,
  onSetSlotPolarity,
  onClearSlot,
  onSwapSlotClick,
}: LoadoutModCanvasProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const [openPolaritySlotIndex, setOpenPolaritySlotIndex] = useState<number | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setOpenPolaritySlotIndex(null);
  }, [editMode, resolved.equipment.id]);

  useEscapeHandler(openPolaritySlotIndex !== null, () => {
    setOpenPolaritySlotIndex(null);
    return true;
  });

  useEffect(() => {
    if (openPolaritySlotIndex === null) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.mlbPolPopover') || target?.closest('.mlbPolBtn')) return;
      setOpenPolaritySlotIndex(null);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [openPolaritySlotIndex]);

  const cap = useMemo(() => computeCapacityBarState(resolved), [resolved]);

  const topSlots = useMemo(
    () =>
      resolved.slots.filter(
        s =>
          s.slotKind === 'aura' ||
          s.slotKind === 'stance' ||
          s.slotKind === 'posture' ||
          s.slotKind === 'exilus',
      ),
    [resolved.slots],
  );

  const mainSlots = useMemo(
    () => resolved.slots.filter(s => s.slotKind === 'main'),
    [resolved.slots],
  );

  const arcaneSlots = useMemo(
    () => resolved.slots.filter(s => s.slotKind === 'arcane'),
    [resolved.slots],
  );

  const baseCap = cap.isRank40 ? 40 : 30;
  const potatoFactor = resolved.draft.hasCatalystOrReactor ? '×2' : '';
  const bonusLabel =
    cap.bonus > 0
      ? en
        ? ` + ${cap.bonus} Bonus`
        : ` + ${cap.bonus} 加成`
      : '';
  const formulaText = en
    ? `Base ${baseCap}${potatoFactor}${bonusLabel}`
    : `基础 ${baseCap}${potatoFactor}${bonusLabel}`;

  const handleSlotPrimaryClick = (slotIndex: number, isArcane: boolean) => {
    if (editMode === 'forma') {
      if (!isArcane) {
        setOpenPolaritySlotIndex(prev => (prev === slotIndex ? null : slotIndex));
      }
      return;
    }
    if (editMode === 'swap') {
      if (!isArcane) {
        onSwapSlotClick(slotIndex);
      }
      return;
    }
    setOpenPolaritySlotIndex(null);
    onSelectTargetSlot(targetedSlotIndex === slotIndex ? null : slotIndex);
  };

  const renderModSlot = (slot: (typeof resolved.slots)[number], mainOrderIndex?: number) => (
    <LoadoutModCard
      key={slot.slotIndex}
      slot={slot}
      resolved={resolved}
      en={en}
      editMode={editMode}
      mainOrderIndex={mainOrderIndex}
      isTargeted={targetedSlotIndex === slot.slotIndex}
      isSwapSource={swapSourceSlotIndex === slot.slotIndex}
      isPolarityPopoverOpen={openPolaritySlotIndex === slot.slotIndex}
      activeDragData={activeDragData}
      onCardClick={() => handleSlotPrimaryClick(slot.slotIndex, false)}
      onTogglePolarityPopover={() =>
        setOpenPolaritySlotIndex(prev => (prev === slot.slotIndex ? null : slot.slotIndex))
      }
      onClosePolarityPopover={() => setOpenPolaritySlotIndex(null)}
      onSetPolarity={pol => onSetSlotPolarity(slot.slotIndex, pol)}
      onSetRank={rank => onSetSlotRank(slot.slotIndex, rank)}
      onClearSlot={() => onClearSlot(slot.slotIndex)}
    />
  );

  return (
    <div
      ref={canvasRef}
      className="mlbCanvas"
      role="region"
      aria-label={L('配卡槽位画布', 'Mod Loadout Grid')}
    >
      <div className="mlbCapacityBar">
        <div className="mlbCapacityHead">
          <div className="mlbCapacityNumbers">
            <span className="mlbCapacityLabel">{L('模组容量', 'Capacity')}</span>
            <strong className="mlbCapacityValue">
              <MotionNumber value={cap.used} /> / <MotionNumber value={cap.total} />
            </strong>
            <span className={`mlbCapacityRemain is-${cap.tone}`}>
              {cap.remaining < 0
                ? L(`超出 ${Math.abs(cap.remaining)}`, `Over ${Math.abs(cap.remaining)}`)
                : L(`剩余 +${cap.remaining}`, `+${cap.remaining} Left`)}
            </span>
          </div>

          <div className="mlbCapacityMeta">
            <span className="mlbCapacityFormula">{formulaText}</span>
            <span className="mlbFormaChip">
              <img className="mlbAssetIcon is-xs" src="/reference/ui/Modular.png" alt="" />
              <span>
                ~<MotionNumber value={cap.estimatedForma} /> Forma
              </span>
            </span>
          </div>
        </div>

        <div
          className="mlbCapacityTrack"
          role="progressbar"
          aria-label={L('容量使用率', 'Capacity usage')}
          aria-valuenow={cap.used}
          aria-valuemin={0}
          aria-valuemax={cap.total}
        >
          <div
            className={`mlbCapacityFill ${cap.tone !== 'normal' ? `is-${cap.tone}` : ''}`}
            style={{ transform: `scaleX(${cap.ratio})` }}
          />
        </div>
      </div>

      {resolved.conflicts.length > 0 && (
        <div role="alert" className="mlbConflictBanner">
          <strong className="mlbHeaderGroup">
            <img className="mlbAssetIcon is-xs" src="/reference/ui/warning.png" alt="" />
            <span>
              {L(
                `检测到 ${resolved.conflicts.length} 项配卡冲突`,
                `${resolved.conflicts.length} Loadout Conflict${resolved.conflicts.length > 1 ? 's' : ''}`,
              )}
            </span>
          </strong>
          <ul>
            {resolved.conflicts.map((msg, idx) => (
              <li key={idx}>{msg}</li>
            ))}
          </ul>
        </div>
      )}

      {topSlots.length > 0 && <div className="mlbTopRow">{topSlots.map(s => renderModSlot(s))}</div>}

      <div
        className={`mlbMainGrid ${resolved.templateId === 'companion' ? 'is-cols-5' : 'is-cols-4'}`}
      >
        {mainSlots.map((s, idx) => renderModSlot(s, idx + 1))}
      </div>

      {arcaneSlots.length > 0 && (
        <div className="mlbArcaneRow">
          {arcaneSlots.map(slot => (
            <LoadoutArcaneCard
              key={slot.slotIndex}
              slot={slot}
              resolved={resolved}
              en={en}
              isTargeted={targetedSlotIndex === slot.slotIndex}
              activeDragData={activeDragData}
              onCardClick={() => handleSlotPrimaryClick(slot.slotIndex, true)}
              onSetRank={rank => onSetSlotRank(slot.slotIndex, rank)}
              onClearSlot={() => onClearSlot(slot.slotIndex)}
            />
          ))}
        </div>
      )}

      <AnimatePresence initial={false}>
        {notice && (
          <m.div
            key={notice}
            role="status"
            className="mlbNoticeBanner"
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
  );
}
