import { Plus, Trash2, X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CUSTOM_RIVEN_STAT_OPTIONS,
  type LoadoutCustomRiven,
  type LoadoutCustomRivenAttr,
  type ModPolarity,
} from '../assistant/loadoutModel.ts';
import PolarityIcon from '../assistant/ui/PolarityIcon.tsx';
import { useEscapeHandler } from '../escapeStack.ts';
import { MOTION_DURATIONS, MOTION_SPRINGS } from '../motionModel.ts';
import { useMotion } from '../MotionProvider.tsx';
import ThemeSelect from '../ThemeSelect.tsx';
import { useFocusTrap } from '../useFocusTrap.ts';

export interface LoadoutCustomRivenModalProps {
  open: boolean;
  en: boolean;
  weaponName: string;
  disposition?: number;
  initialRiven?: LoadoutCustomRiven | null;
  onClose: () => void;
  onApply: (riven: LoadoutCustomRiven) => void;
}

const RIVEN_POLARITIES: readonly ModPolarity[] = ['madurai', 'vazarin', 'naramon'];

const DEFAULT_ATTRS: LoadoutCustomRivenAttr[] = [
  { slug: 'critical_chance', value: 150, positive: true },
  { slug: 'critical_damage', value: 120, positive: true },
  { slug: 'multishot', value: 90, positive: true },
  { slug: 'zoom', value: 45, positive: false },
];

export default function LoadoutCustomRivenModal({
  open,
  en,
  weaponName,
  disposition,
  initialRiven,
  onClose,
  onApply,
}: LoadoutCustomRivenModalProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const modalRef = useRef<HTMLDivElement>(null);

  const [name, setName] = useState('');
  const [polarity, setPolarity] = useState<ModPolarity>('madurai');
  const [rank, setRank] = useState(8);
  const [attrs, setAttrs] = useState<LoadoutCustomRivenAttr[]>(DEFAULT_ATTRS);

  useFocusTrap(open, modalRef, { autoFocus: false, restoreFocus: true });
  useEscapeHandler(open, () => {
    onClose();
    return true;
  });

  useEffect(() => {
    if (!open) return;
    if (initialRiven) {
      setName(initialRiven.name ?? '');
      setPolarity(initialRiven.polarity ?? 'madurai');
      setRank(initialRiven.rank ?? 8);
      setAttrs(initialRiven.attributes.length > 0 ? [...initialRiven.attributes] : [...DEFAULT_ATTRS]);
    } else {
      setName('');
      setPolarity('madurai');
      setRank(8);
      setAttrs([...DEFAULT_ATTRS]);
    }
  }, [open, initialRiven]);

  if (typeof document === 'undefined') return null;

  const updateAttr = (idx: number, patch: Partial<LoadoutCustomRivenAttr>) => {
    setAttrs(prev => prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
  };

  const addAttr = (positive: boolean) => {
    if (attrs.length >= 4) return;
    const used = new Set(attrs.map(a => a.slug));
    const fallback = CUSTOM_RIVEN_STAT_OPTIONS.find(o => !used.has(o.slug)) ?? CUSTOM_RIVEN_STAT_OPTIONS[0];
    setAttrs(prev => [...prev, { slug: fallback.slug, value: positive ? 100 : 40, positive }]);
  };

  const handleSave = () => {
    const cleaned = attrs
      .filter(a => Number.isFinite(a.value) && Math.abs(a.value) > 0)
      .map(a => ({
        slug: a.slug,
        value: Math.abs(Number(a.value)),
        positive: a.positive,
      }));
    if (cleaned.length === 0) return;
    onApply({
      name: name.trim() || `${weaponName} ${L('模拟紫卡', 'Sim Riven')}`,
      polarity,
      rank,
      attributes: cleaned,
    });
    onClose();
  };

  return createPortal(
    <div className="mlbPortalRoot">
      <AnimatePresence>
        {open && (
          <m.div
            key="mlb-riven-modal"
            className="mlbModalBackdrop"
            role="dialog"
            aria-modal="true"
            aria-label={L('自定义模拟紫卡', 'Custom Simulated Riven')}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? MOTION_DURATIONS.t1Fade : 0.16 }}
            onMouseDown={e => {
              if (e.target === e.currentTarget) onClose();
            }}
          >
            <m.div
              ref={modalRef}
              tabIndex={-1}
              className="mlbModalBox is-compact"
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: 6 }}
              transition={reduced ? { duration: MOTION_DURATIONS.t1Fade } : MOTION_SPRINGS.panel}
            >
              <div className="mlbModalHead">
                <h3>
                  {L('自定义模拟紫卡', 'Simulated Riven')} · {weaponName}
                  {disposition !== undefined && (
                    <small className="mlbTrayCount"> ({L('倾向', 'Disp')} {disposition.toFixed(2)})</small>
                  )}
                </h3>
                <button
                  type="button"
                  className="mlbIconBtn"
                  aria-label={L('关闭', 'Close')}
                  onClick={onClose}
                >
                  <X size={15} />
                </button>
              </div>

              <div className="mlbRivenForm">
                <div className="mlbRivenMetaRow">
                  <input
                    type="text"
                    className="mlbTitleInput"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder={L('紫卡名称（可选）', 'Riven name (optional)')}
                  />
                  <div className="mlbSimChips">
                    {RIVEN_POLARITIES.map(pol => (
                      <button
                        key={pol}
                        type="button"
                        className={`mlbMiniChip ${polarity === pol ? 'is-active' : ''}`}
                        onClick={() => setPolarity(pol)}
                      >
                        <PolarityIcon polarity={pol} size={11} />
                      </button>
                    ))}
                  </div>
                  <div className="mlbStepper">
                    <button type="button" onClick={() => setRank(r => Math.max(0, r - 1))}>
                      −
                    </button>
                    <strong>R{rank}</strong>
                    <button type="button" onClick={() => setRank(r => Math.min(8, r + 1))}>
                      +
                    </button>
                  </div>
                </div>

                <div className="mlbRivenAttrList">
                  {attrs.map((attr, idx) => {
                    const meta = CUSTOM_RIVEN_STAT_OPTIONS.find(o => o.slug === attr.slug);
                    return (
                      <div key={idx} className="mlbRivenAttrRow">
                        <button
                          type="button"
                          className={`mlbMiniChip ${attr.positive ? 'is-pos-chip' : 'is-neg-chip'}`}
                          onClick={() => updateAttr(idx, { positive: !attr.positive })}
                        >
                          {attr.positive ? '+' : '−'}
                        </button>
                        <ThemeSelect
                          className="mlbRivenSelect"
                          label={L('紫卡词条', 'Riven stat')}
                          value={attr.slug}
                          options={CUSTOM_RIVEN_STAT_OPTIONS.map(opt => [
                            opt.slug,
                            en ? opt.en : opt.zh,
                          ])}
                          onChange={val => updateAttr(idx, { slug: val })}
                        />
                        <input
                          type="number"
                          className="mlbRivenNumInput"
                          step="0.1"
                          value={attr.value}
                          onChange={e => updateAttr(idx, { value: Number(e.target.value) })}
                        />
                        <span className="mlbRivenUnit">{meta?.unit ?? '%'}</span>
                        <button
                          type="button"
                          className="mlbIconBtn"
                          aria-label={L('删除词条', 'Remove stat')}
                          onClick={() => setAttrs(prev => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>

                {attrs.length < 4 && (
                  <div className="mlbSimChips">
                    <button type="button" className="mlbBtn is-compact" onClick={() => addAttr(true)}>
                      <Plus size={12} /> {L('添加正词条', 'Add Positive')}
                    </button>
                    <button type="button" className="mlbBtn is-compact" onClick={() => addAttr(false)}>
                      <Plus size={12} /> {L('添加负词条', 'Add Negative')}
                    </button>
                  </div>
                )}

                <div className="mlbModalFoot">
                  <button type="button" className="mlbBtn is-ghost" onClick={onClose}>
                    {L('取消', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    className="mlbBtn is-primary"
                    disabled={attrs.length === 0}
                    onClick={handleSave}
                  >
                    {L('装配到槽位', 'Equip Riven')}
                  </button>
                </div>
              </div>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
