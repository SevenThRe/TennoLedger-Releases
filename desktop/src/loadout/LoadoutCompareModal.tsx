import { X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { compareResolvedLoadouts } from '../assistant/loadoutBuilderModel.ts';
import type { LoadoutDraft, ResolvedBuildLoadout } from '../assistant/loadoutModel.ts';
import type { SavedLoadoutEntry } from '../assistant/loadoutRuntime.ts';
import { useEscapeHandler } from '../escapeStack.ts';
import { MOTION_DURATIONS, MOTION_SPRINGS } from '../motionModel.ts';
import { useMotion } from '../MotionProvider.tsx';
import ThemeSelect from '../ThemeSelect.tsx';
import { useFocusTrap } from '../useFocusTrap.ts';

export interface LoadoutCompareModalProps {
  open: boolean;
  en: boolean;
  current: ResolvedBuildLoadout;
  savedList: readonly SavedLoadoutEntry[];
  resolveDraft: (draft: LoadoutDraft) => ResolvedBuildLoadout | null;
  onClose: () => void;
}

export default function LoadoutCompareModal({
  open,
  en,
  current,
  savedList,
  resolveDraft,
  onClose,
}: LoadoutCompareModalProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const modalRef = useRef<HTMLDivElement>(null);

  const candidates = useMemo(() => {
    const serializedCurrent = JSON.stringify(current.draft);
    const isSameSavedUnchanged = (e: SavedLoadoutEntry) =>
      e.id === current.draft.id && JSON.stringify(e.draft) === serializedCurrent;
    const sameEq = savedList.filter(
      e => e.draft.equipmentId === current.equipment.id && !isSameSavedUnchanged(e),
    );
    const others = savedList.filter(
      e => e.draft.equipmentId !== current.equipment.id && !isSameSavedUnchanged(e),
    );
    return [...sameEq, ...others];
  }, [savedList, current.equipment.id, current.draft]);

  const [selectedId, setSelectedId] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    setSelectedId(candidates[0]?.id ?? '');
  }, [open, candidates]);

  useFocusTrap(open, modalRef, { autoFocus: false, restoreFocus: true });
  useEscapeHandler(open, () => {
    onClose();
    return true;
  });

  const targetEntry = candidates.find(c => c.id === selectedId) ?? candidates[0];
  const targetResolved = useMemo(
    () => (targetEntry ? resolveDraft(targetEntry.draft) : null),
    [targetEntry, resolveDraft],
  );

  const rows = useMemo(
    () => (targetResolved ? compareResolvedLoadouts(current, targetResolved) : []),
    [current, targetResolved],
  );

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="mlbPortalRoot">
      <AnimatePresence>
        {open && (
          <m.div
            key="mlb-compare-modal"
            className="mlbModalBackdrop"
            role="dialog"
            aria-modal="true"
            aria-label={L('配卡 A/B 对比', 'Compare Loadouts')}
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
              className="mlbModalBox"
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: 6 }}
              transition={reduced ? { duration: MOTION_DURATIONS.t1Fade } : MOTION_SPRINGS.panel}
            >
              <div className="mlbModalHead">
                <h3>{L('配卡 A/B 对比', 'A/B Build Comparison')}</h3>
                <button
                  type="button"
                  className="mlbIconBtn"
                  aria-label={L('关闭', 'Close')}
                  onClick={onClose}
                >
                  <X size={15} />
                </button>
              </div>

              {candidates.length === 0 ? (
                <div className="mlbEmptyState">
                  {L(
                    '配卡库中暂无其他已保存配卡可供对比。先保存两套方案即可并排比较。',
                    'Save at least one other build to compare stats side by side.',
                  )}
                </div>
              ) : (
                <div className="mlbCompareBody">
                  <div className="mlbComparePicker">
                    <span>{L('对比目标方案', 'Compare against')}</span>
                    <ThemeSelect
                      className="mlbRivenSelect"
                      label={L('对比目标方案', 'Compare against')}
                      value={selectedId}
                      options={candidates.map(c => [
                        c.id,
                        `${c.draft.title} (${c.draft.equipmentName || c.draft.equipmentId})`,
                      ])}
                      onChange={setSelectedId}
                    />
                  </div>

                  {targetResolved && (
                    <table className="mlbCompareTable">
                      <thead>
                        <tr>
                          <th>{L('指标', 'Metric')}</th>
                          <th>{current.draft.title}</th>
                          <th>{targetResolved.draft.title}</th>
                          <th>{L('差值', 'Delta')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map(row => (
                          <tr key={row.key}>
                            <td>{en ? row.labelEn : row.labelZh}</td>
                            <td className={row.winner === 'left' ? 'is-win' : ''}>
                              {row.leftDisplay}
                            </td>
                            <td className={row.winner === 'right' ? 'is-win' : ''}>
                              {row.rightDisplay}
                            </td>
                            <td
                              className={
                                row.winner === 'right'
                                  ? 'is-pos'
                                  : row.winner === 'left'
                                    ? 'is-neg'
                                    : ''
                              }
                            >
                              {row.deltaDisplay}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
