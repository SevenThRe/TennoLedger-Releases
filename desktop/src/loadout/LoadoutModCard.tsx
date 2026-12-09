import { useDraggable, useDroppable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { Minus, Plus, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  LOADOUT_ARCANE_ARTWORK_FALLBACK,
  LOADOUT_MOD_ARTWORK_FALLBACK,
  classifyModRarityTier,
  getSlotPolarityChoices,
  isSlotEmpty,
  type LoadoutTrayEntry,
} from '../assistant/loadoutBuilderModel.ts';
import {
  isModCompatibleWithEquipment,
  type LoadoutSlotKind,
  type ModPolarity,
  type ResolvedBuildLoadout,
  type ResolvedLoadoutSlot,
} from '../assistant/loadoutModel.ts';
import PolarityIcon, { POLARITY_LABELS } from '../assistant/ui/PolarityIcon.tsx';
import type { Riven } from '../rivenModel.ts';

export type LoadoutEditMode = 'build' | 'forma' | 'swap';

export type LoadoutDragData =
  | { kind: 'slot'; slotIndex: number; slotKind: LoadoutSlotKind }
  | { kind: 'tray'; entry: LoadoutTrayEntry }
  | { kind: 'riven'; riven: Riven };

export interface LoadoutModCardProps {
  slot: ResolvedLoadoutSlot;
  resolved: ResolvedBuildLoadout;
  en: boolean;
  editMode: LoadoutEditMode;
  mainOrderIndex?: number;
  isTargeted: boolean;
  isSwapSource: boolean;
  isPolarityPopoverOpen: boolean;
  activeDragData: LoadoutDragData | null;
  onCardClick: () => void;
  onTogglePolarityPopover: () => void;
  onClosePolarityPopover: () => void;
  onSetPolarity: (polarity: ModPolarity) => void;
  onSetRank: (rank: number) => void;
  onClearSlot: () => void;
}

export interface LoadoutArcaneCardProps {
  slot: ResolvedLoadoutSlot;
  resolved: ResolvedBuildLoadout;
  en: boolean;
  isTargeted: boolean;
  activeDragData: LoadoutDragData | null;
  onCardClick: () => void;
  onSetRank: (rank: number) => void;
  onClearSlot: () => void;
}

export function LoadoutCardArtwork({
  src,
  fallbacks,
  defaultFallback,
  className,
  loading = 'lazy',
  fallbackNode = null,
}: {
  src?: string;
  fallbacks?: readonly string[];
  defaultFallback: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  fallbackNode?: ReactNode;
}) {
  const candidates = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const candidate of [src, ...(fallbacks ?? []), defaultFallback]) {
      if (typeof candidate !== 'string') continue;
      const trimmed = candidate.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
    }
    return out;
  }, [src, fallbacks, defaultFallback]);

  const candidatesKey = candidates.join('\n');
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
  }, [candidatesKey]);

  const current = candidates[index];
  if (!current) return <>{fallbackNode}</>;

  return (
    <img
      src={current}
      alt=""
      className={className}
      loading={loading}
      draggable={false}
      onError={() => {
        setIndex(prev => (prev < candidates.length ? prev + 1 : prev));
      }}
    />
  );
}

export interface LoadoutDragOverlayCardProps {
  dragData: LoadoutDragData | null;
  resolved: ResolvedBuildLoadout;
  en: boolean;
}

function slotKindLabel(kind: LoadoutSlotKind, en: boolean): string {
  switch (kind) {
    case 'aura':
      return en ? 'Aura' : '光环槽';
    case 'stance':
      return en ? 'Stance' : '架势槽';
    case 'posture':
      return en ? 'Posture' : '姿态槽';
    case 'exilus':
      return en ? 'Exilus' : '特殊功能槽';
    case 'arcane':
      return en ? 'Arcane' : '赋能槽';
    default:
      return en ? 'Mod Slot' : 'MOD 槽位';
  }
}

function ownStatusText(slot: ResolvedLoadoutSlot, en: boolean): string {
  if (slot.status === 'owned_ready') return '✓';
  if (slot.status === 'owned_underleveled') {
    return `R${slot.ownedHighestRank ?? 0}→${slot.targetRank}`;
  }
  if (slot.status === 'missing_tradable') {
    return slot.estimatedPrice !== null ? `${slot.estimatedPrice}p` : en ? 'Miss' : '缺';
  }
  if (slot.status === 'missing_untradable') {
    return en ? 'Farm' : '刷取';
  }
  return '';
}

function canAcceptDragOnSlot(
  slot: ResolvedLoadoutSlot,
  dragData: LoadoutDragData | null,
  resolved: ResolvedBuildLoadout,
): boolean {
  if (!dragData) return false;
  if (dragData.kind === 'slot') {
    if (dragData.slotIndex === slot.slotIndex) return false;
    if (slot.slotKind === 'arcane' || dragData.slotKind === 'arcane') {
      return slot.slotKind === 'arcane' && dragData.slotKind === 'arcane';
    }
    return true;
  }
  if (dragData.kind === 'riven') {
    return slot.slotKind === 'main';
  }
  if (dragData.kind === 'tray') {
    return isModCompatibleWithEquipment(dragData.entry.item, resolved.equipment, slot.slotKind);
  }
  return false;
}

function sanitizeEffectText(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/\\n/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function ModHoverTooltip({
  slot,
  en,
  anchorRect,
}: {
  slot: ResolvedLoadoutSlot;
  en: boolean;
  anchorRect: DOMRect;
}) {
  if (typeof document === 'undefined') return null;
  const L = (zh: string, english: string) => (en ? english : zh);
  const displayName = en ? slot.name : slot.zh || slot.name;
  const lines = slot.riven
    ? slot.riven.attributes.map(
        a => `${a.positive ? '+' : '-'}${Math.abs(a.value)} ${a.name}`,
      )
    : sanitizeEffectText(slot.effectPreview)
        .split(/\n|·/)
        .map(s => s.trim())
        .filter(Boolean);

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const tipWidth = 268;
  const left = Math.max(10, Math.min(vw - tipWidth - 10, anchorRect.right + 10));
  const useLeftSide = anchorRect.right + tipWidth + 16 > vw;
  const finalLeft = useLeftSide
    ? Math.max(10, anchorRect.left - tipWidth - 10)
    : left;
  const finalTop = Math.max(10, Math.min(vh - 180, anchorRect.top));

  return createPortal(
    <div className="mlbPortalRoot">
      <div
        className="mlbModTooltip"
        role="tooltip"
        style={{ left: `${finalLeft}px`, top: `${finalTop}px` }}
      >
        <div className="mlbModTooltipHead">
          <strong>{displayName}</strong>
          <span className="mlbOwnPill is-owned_ready">
            R{slot.targetRank}/{slot.maxRank}
          </span>
        </div>
        {lines.length > 0 && (
          <ul className="mlbModTooltipStats">
            {lines.slice(0, 6).map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        )}
        <div className="mlbModTooltipMeta">
          {slot.compatName && (
            <span>
              {L('兼容：', 'Compat: ')}
              {slot.compatName}
            </span>
          )}
          {slot.endoNeeded > 0 && (
            <span>
              {L('升至目标等级需：', 'Upgrade needed: ')}
              {slot.endoNeeded.toLocaleString()} Endo · {slot.creditsNeeded.toLocaleString()}{' '}
              {L('星币', 'Cr')}
            </span>
          )}
          {slot.dropHint && (
            <span>
              {L('来源：', 'Source: ')}
              {slot.dropHint}
            </span>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function LoadoutModCard({
  slot,
  resolved,
  en,
  editMode,
  mainOrderIndex,
  isTargeted,
  isSwapSource,
  isPolarityPopoverOpen,
  activeDragData,
  onCardClick,
  onTogglePolarityPopover,
  onClosePolarityPopover,
  onSetPolarity,
  onSetRank,
  onClearSlot,
}: LoadoutModCardProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const empty = isSlotEmpty(slot);
  const dndId = `slot:${slot.slotIndex}`;
  const dragData: LoadoutDragData = {
    kind: 'slot',
    slotIndex: slot.slotIndex,
    slotKind: slot.slotKind,
  };

  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    transform,
    isDragging,
  } = useDraggable({
    id: dndId,
    data: dragData,
    disabled: empty || editMode !== 'build',
  });

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: dndId,
    data: dragData,
  });

  const rootRef = useRef<HTMLDivElement | null>(null);
  const setCombinedRef = useCallback(
    (node: HTMLDivElement | null) => {
      rootRef.current = node;
      setDragRef(node);
      setDropRef(node);
    },
    [setDragRef, setDropRef],
  );

  const [tooltipRect, setTooltipRect] = useState<DOMRect | null>(null);
  const tooltipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTooltip = useCallback(() => {
    if (tooltipTimerRef.current) {
      clearTimeout(tooltipTimerRef.current);
      tooltipTimerRef.current = null;
    }
    setTooltipRect(null);
  }, []);

  useEffect(() => () => clearTooltip(), [clearTooltip]);
  useEffect(() => {
    if (isDragging || isPolarityPopoverOpen) clearTooltip();
  }, [isDragging, isPolarityPopoverOpen, clearTooltip]);

  const handleMouseEnter = () => {
    if (empty || isDragging || isPolarityPopoverOpen) return;
    if (tooltipTimerRef.current) clearTimeout(tooltipTimerRef.current);
    tooltipTimerRef.current = setTimeout(() => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (rect) setTooltipRect(rect);
    }, 200);
  };

  const rarityTier = empty
    ? 'common'
    : classifyModRarityTier({
        name: slot.name,
        rarity: slot.rarity,
        slotKind: slot.slotKind,
        isRiven: Boolean(slot.rivenId || slot.riven),
      });

  const isDropAcceptable = isOver && canAcceptDragOnSlot(slot, activeDragData, resolved);
  const isDropRejected =
    activeDragData !== null &&
    !(activeDragData.kind === 'slot' && activeDragData.slotIndex === slot.slotIndex) &&
    !canAcceptDragOnSlot(slot, activeDragData, resolved);

  const displayName = empty
    ? slotKindLabel(slot.slotKind, en)
    : slot.riven
      ? `${slot.riven.weaponName || slot.riven.name}`
      : en
        ? slot.name
        : slot.zh || slot.name;

  const previewLine = slot.riven
    ? slot.riven.attributes
        .slice(0, 2)
        .map(a => `${a.positive ? '+' : '-'}${Math.abs(a.value)} ${a.name}`)
        .join(' · ')
    : sanitizeEffectText(slot.effectPreview).split('\n')[0] ?? '';

  const isBonusSlot =
    slot.slotKind === 'aura' || slot.slotKind === 'stance' || slot.slotKind === 'posture';
  const drainSign = isBonusSlot ? '+' : '';
  const drainCls =
    slot.polarityMatch === 'match'
      ? 'is-match'
      : slot.polarityMatch === 'mismatch'
        ? 'is-mismatch'
        : '';

  const polarityChoices = getSlotPolarityChoices(slot.slotKind);
  const ownText = ownStatusText(slot, en);
  const showPips = !empty && slot.maxRank > 0 && slot.maxRank <= 10;

  const dragStyle = transform
    ? { transform: CSS.Translate.toString(transform) }
    : undefined;

  const cardClasses = [
    'mlbSlotCard',
    empty ? 'is-empty' : `is-rarity-${rarityTier}`,
    isTargeted ? 'is-targeted' : '',
    editMode === 'forma' ? 'is-forma-mode' : '',
    isSwapSource ? 'is-swap-source' : '',
    editMode === 'swap' && !isSwapSource ? 'is-swap-target' : '',
    isDropAcceptable ? 'is-drop-valid' : '',
    isDropRejected ? 'is-drop-invalid' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={setCombinedRef}
      style={dragStyle}
      data-dnd-dragging={isDragging ? 'true' : undefined}
      className={`mlbSlotDragRoot ${isDragging ? 'is-dragging' : ''}`}
    >
      <div
        className={cardClasses}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={clearTooltip}
        onContextMenu={e => {
          if (!empty && editMode === 'build') {
            e.preventDefault();
            onClearSlot();
          }
        }}
      >
        {!empty && slot.cardImage && (
          <LoadoutCardArtwork
            src={slot.cardImage}
            fallbacks={slot.cardImageFallbacks}
            defaultFallback={LOADOUT_MOD_ARTWORK_FALLBACK}
            className="mlbSlotArt"
          />
        )}
        {!empty && <div className="mlbSlotScrim" />}

        <button
          type="button"
          className="mlbSlotHitArea"
          aria-label={
            empty
              ? `${slotKindLabel(slot.slotKind, en)} · ${L('点击选择 MOD', 'Click to select mod')}`
              : `${displayName} · R${slot.targetRank}/${slot.maxRank}`
          }
          onClick={onCardClick}
          {...(empty || editMode !== 'build' ? {} : attributes)}
          {...(empty || editMode !== 'build' ? {} : listeners)}
        />

        <div className="mlbSlotTop">
          {mainOrderIndex !== undefined && (
            <span
              className="mlbSlotOrderIdx"
              title={L(`元素合并顺位 #${mainOrderIndex}`, `Element order #${mainOrderIndex}`)}
            >
              {mainOrderIndex}
            </span>
          )}
          <button
            type="button"
            className="mlbPolBtn"
            aria-label={L(
              `槽位极性：${POLARITY_LABELS[slot.slotPolarity].zh}`,
              `Slot polarity: ${POLARITY_LABELS[slot.slotPolarity].en}`,
            )}
            aria-expanded={isPolarityPopoverOpen}
            title={L(
              `槽位极性：${POLARITY_LABELS[slot.slotPolarity].zh}（点击修改）`,
              `Slot polarity: ${POLARITY_LABELS[slot.slotPolarity].en}`,
            )}
            onClick={e => {
              e.stopPropagation();
              onTogglePolarityPopover();
            }}
          >
            {slot.slotPolarity === 'none' ? (
              <span className="mlbPolEmpty">○</span>
            ) : (
              <PolarityIcon polarity={slot.slotPolarity} size={12} />
            )}
          </button>

          {!empty && (
            <span className={`mlbDrainPill ${drainCls}`}>
              <span>
                {drainSign}
                {slot.effectiveDrain}
              </span>
              {slot.modPolarity !== 'none' && <PolarityIcon polarity={slot.modPolarity} size={11} />}
            </span>
          )}

          {!empty && editMode === 'build' && (
            <button
              type="button"
              className="mlbRemoveBtn"
              aria-label={L(`卸下 ${displayName}`, `Remove ${displayName}`)}
              title={L('卸下（或右键点击卡片）', 'Remove (or right-click)')}
              onClick={e => {
                e.stopPropagation();
                onClearSlot();
              }}
            >
              <X size={12} />
            </button>
          )}
        </div>

        {empty ? (
          <div className="mlbEmptySlotBody">
            <span className="mlbEmptySlotKind">{slotKindLabel(slot.slotKind, en)}</span>
            <span className="mlbEmptySlotHint">
              {editMode === 'forma'
                ? L('点击设置极性', 'Set polarity')
                : editMode === 'swap'
                  ? isSwapSource
                    ? L('已选源槽位', 'Selected')
                    : L('点击交换极性', 'Swap polarity')
                  : L('点击或拖入卡片', 'Click or drop')}
            </span>
          </div>
        ) : (
          <>
            <div className="mlbSlotMid">
              <strong className="mlbSlotName" title={displayName}>
                {displayName}
              </strong>
              {previewLine && <span className="mlbSlotPreview">{previewLine}</span>}
            </div>

            <div className="mlbSlotFoot">
              <div className="mlbSlotControls">
                <div className="mlbRankStepper" onClick={e => e.stopPropagation()}>
                  <button
                    type="button"
                    disabled={slot.targetRank <= 0}
                    aria-label={L('降级', 'Rank down')}
                    onClick={() => onSetRank(Math.max(0, slot.targetRank - 1))}
                  >
                    <Minus size={10} />
                  </button>
                  <span>
                    R{slot.targetRank}/{slot.maxRank}
                  </span>
                  <button
                    type="button"
                    disabled={slot.targetRank >= slot.maxRank}
                    aria-label={L('升级', 'Rank up')}
                    onClick={() => onSetRank(Math.min(slot.maxRank, slot.targetRank + 1))}
                  >
                    <Plus size={10} />
                  </button>
                </div>

                {ownText && <span className={`mlbOwnPill is-${slot.status}`}>{ownText}</span>}
              </div>

              {showPips && (
                <div
                  className="mlbRankPips"
                  role="group"
                  aria-label={L('等级刻度', 'Rank pips')}
                  onClick={e => e.stopPropagation()}
                >
                  {Array.from({ length: slot.maxRank }, (_, idx) => {
                    const rankVal = idx + 1;
                    const filled = rankVal <= slot.targetRank;
                    return (
                      <button
                        key={rankVal}
                        type="button"
                        className={`mlbRankPipBtn ${filled ? 'is-filled' : ''}`}
                        aria-label={`R${rankVal}`}
                        title={`R${rankVal}`}
                        onClick={() =>
                          onSetRank(rankVal === slot.targetRank ? rankVal - 1 : rankVal)
                        }
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {isPolarityPopoverOpen && polarityChoices.length > 0 && (
        <div
          className="mlbPolPopover"
          role="dialog"
          aria-label={L('选择槽位极性', 'Choose Slot Polarity')}
          onClick={e => e.stopPropagation()}
        >
          <span className="mlbPolPopoverTitle">{L('设置极性', 'Set Polarity')}</span>
          <div className="mlbPolPopoverGrid">
            {polarityChoices.map(pol => (
              <button
                key={pol}
                type="button"
                className={`mlbPolOption ${slot.slotPolarity === pol ? 'is-active' : ''}`}
                title={en ? POLARITY_LABELS[pol].en : POLARITY_LABELS[pol].zh}
                aria-label={en ? POLARITY_LABELS[pol].en : POLARITY_LABELS[pol].zh}
                onClick={() => {
                  onSetPolarity(pol);
                  onClosePolarityPopover();
                }}
              >
                {pol === 'none' ? (
                  <span className="mlbPolEmpty">○</span>
                ) : (
                  <PolarityIcon polarity={pol} size={13} />
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      {tooltipRect && !empty && (
        <ModHoverTooltip slot={slot} en={en} anchorRect={tooltipRect} />
      )}
    </div>
  );
}

export function LoadoutArcaneCard({
  slot,
  resolved,
  en,
  isTargeted,
  activeDragData,
  onCardClick,
  onSetRank,
  onClearSlot,
}: LoadoutArcaneCardProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const empty = isSlotEmpty(slot);
  const dndId = `slot:${slot.slotIndex}`;
  const dragData: LoadoutDragData = {
    kind: 'slot',
    slotIndex: slot.slotIndex,
    slotKind: 'arcane',
  };

  const {
    attributes,
    listeners,
    setNodeRef: setDragRef,
    transform,
    isDragging,
  } = useDraggable({
    id: dndId,
    data: dragData,
    disabled: empty,
  });

  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: dndId,
    data: dragData,
  });

  const setCombinedRef = useCallback(
    (node: HTMLDivElement | null) => {
      setDragRef(node);
      setDropRef(node);
    },
    [setDragRef, setDropRef],
  );

  const isDropAcceptable = isOver && canAcceptDragOnSlot(slot, activeDragData, resolved);
  const displayName = empty
    ? L('赋能槽位', 'Arcane Slot')
    : en
      ? slot.name
      : slot.zh || slot.name;
  const maxRank = Math.max(1, slot.maxRank || 5);
  const ownText = ownStatusText(slot, en);
  const dragStyle = transform
    ? { transform: CSS.Translate.toString(transform) }
    : undefined;

  return (
    <div
      ref={setCombinedRef}
      style={dragStyle}
      data-dnd-dragging={isDragging ? 'true' : undefined}
      className={`mlbSlotDragRoot ${isDragging ? 'is-dragging' : ''}`}
    >
      <div
        className={[
          'mlbArcaneCard',
          empty ? 'is-empty' : '',
          isTargeted ? 'is-targeted' : '',
          isDropAcceptable ? 'is-drop-valid' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onContextMenu={e => {
          if (!empty) {
            e.preventDefault();
            onClearSlot();
          }
        }}
      >
        <button
          type="button"
          className="mlbSlotHitArea"
          aria-label={
            empty
              ? L('赋能槽位 · 点击选择赋能', 'Arcane Slot · Click to select arcane')
              : `${displayName} · R${slot.targetRank}/${maxRank}`
          }
          onClick={onCardClick}
          {...(empty ? {} : attributes)}
          {...(empty ? {} : listeners)}
        />

        <div className="mlbArcaneHex">
          {!empty && slot.cardImage ? (
            <LoadoutCardArtwork
              src={slot.cardImage}
              fallbacks={slot.cardImageFallbacks}
              defaultFallback={LOADOUT_ARCANE_ARTWORK_FALLBACK}
              fallbackNode={<Sparkles size={18} />}
            />
          ) : (
            <Sparkles size={18} />
          )}
        </div>

        <div className="mlbArcaneBody">
          <div className="mlbArcaneHead">
            <strong className="mlbArcaneName" title={displayName}>
              {displayName}
            </strong>
            {!empty && (
              <button
                type="button"
                className="mlbRemoveBtn"
                style={{ opacity: 1 }}
                aria-label={L(`卸下 ${displayName}`, `Remove ${displayName}`)}
                onClick={e => {
                  e.stopPropagation();
                  onClearSlot();
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>

          {empty ? (
            <span className="mlbEmptySlotHint">
              {L('点击或从下方赋能库拖入', 'Click or drop an Arcane')}
            </span>
          ) : (
            <>
              {slot.effectPreview && (
                <span className="mlbSlotPreview" title={slot.effectPreview}>
                  {slot.effectPreview}
                </span>
              )}
              <div className="mlbArcaneFoot">
                <div className="mlbArcanePips" onClick={e => e.stopPropagation()}>
                  {Array.from({ length: maxRank }, (_, idx) => {
                    const rankVal = idx + 1;
                    return (
                      <button
                        key={rankVal}
                        type="button"
                        className={`mlbArcanePip ${rankVal <= slot.targetRank ? 'is-filled' : ''}`}
                        aria-label={`R${rankVal}`}
                        title={`R${rankVal}`}
                        onClick={() =>
                          onSetRank(rankVal === slot.targetRank ? rankVal - 1 : rankVal)
                        }
                      />
                    );
                  })}
                </div>
                <div className="mlbHeaderGroup">
                  <div className="mlbRankStepper" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      disabled={slot.targetRank <= 0}
                      aria-label={L('降级', 'Rank down')}
                      onClick={() => onSetRank(Math.max(0, slot.targetRank - 1))}
                    >
                      <Minus size={10} />
                    </button>
                    <span>
                      R{slot.targetRank}/{maxRank}
                    </span>
                    <button
                      type="button"
                      disabled={slot.targetRank >= maxRank}
                      aria-label={L('升级', 'Rank up')}
                      onClick={() => onSetRank(Math.min(maxRank, slot.targetRank + 1))}
                    >
                      <Plus size={10} />
                    </button>
                  </div>
                  {ownText && <span className={`mlbOwnPill is-${slot.status}`}>{ownText}</span>}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function LoadoutDragOverlayCard({
  dragData,
  resolved,
  en,
}: LoadoutDragOverlayCardProps) {
  if (!dragData) return null;

  let title = '';
  let preview = '';
  let image: string | undefined;
  let imageFallbacks: readonly string[] | undefined;
  let isArcaneDrag = false;
  let rarityTier = 'common';
  let polarity: ModPolarity = 'none';
  let drainLabel = '';

  if (dragData.kind === 'slot') {
    const slot = resolved.slots.find(s => s.slotIndex === dragData.slotIndex);
    if (!slot || isSlotEmpty(slot)) return null;
    title = slot.riven
      ? slot.riven.weaponName || slot.riven.name
      : en
        ? slot.name
        : slot.zh || slot.name;
    preview = (slot.effectPreview ?? '').split('\n')[0] ?? '';
    image = slot.cardImage;
    imageFallbacks = slot.cardImageFallbacks;
    isArcaneDrag = slot.slotKind === 'arcane';
    rarityTier = classifyModRarityTier({
      name: slot.name,
      rarity: slot.rarity,
      slotKind: slot.slotKind,
      isRiven: Boolean(slot.rivenId || slot.riven),
    });
    polarity = slot.modPolarity;
    drainLabel = slot.slotKind === 'arcane' ? `R${slot.targetRank}` : `${slot.effectiveDrain}`;
  } else if (dragData.kind === 'tray') {
    title = dragData.entry.displayName;
    preview = dragData.entry.effectPreview ?? '';
    image = dragData.entry.cardImage;
    imageFallbacks = dragData.entry.cardImageFallbacks;
    isArcaneDrag = dragData.entry.isArcane;
    rarityTier = dragData.entry.rarityTier;
    polarity = dragData.entry.polarity;
    drainLabel = dragData.entry.isArcane
      ? `R${dragData.entry.maxRank}`
      : `${dragData.entry.isBonusSlotMod ? '+' : ''}${dragData.entry.maxDrain}`;
  } else {
    title = dragData.riven.weaponName || dragData.riven.name;
    preview = dragData.riven.attributes
      .slice(0, 2)
      .map(a => `${a.positive ? '+' : '-'}${Math.abs(a.value)} ${a.name}`)
      .join(' · ');
    rarityTier = 'riven';
    drainLabel = '18';
  }

  return (
    <div className="mlbDragOverlay">
      <div className={`mlbTrayCard is-rarity-${rarityTier}`}>
        {image && (
          <LoadoutCardArtwork
            src={image}
            fallbacks={imageFallbacks}
            defaultFallback={
              isArcaneDrag ? LOADOUT_ARCANE_ARTWORK_FALLBACK : LOADOUT_MOD_ARTWORK_FALLBACK
            }
            className="mlbTrayCardArt"
            loading="eager"
          />
        )}
        <div className="mlbTrayCardScrim" />
        <div className="mlbTrayCardTop">
          <span className="mlbTrayDrain">
            <span>{drainLabel}</span>
            {polarity !== 'none' && <PolarityIcon polarity={polarity} size={11} />}
          </span>
        </div>
        <div className="mlbTrayCardBot">
          <strong className="mlbTrayName">{title}</strong>
          {preview && <span className="mlbTrayPreview">{preview}</span>}
        </div>
      </div>
    </div>
  );
}
