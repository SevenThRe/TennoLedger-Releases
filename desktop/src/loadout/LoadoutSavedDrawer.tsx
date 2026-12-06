import { Copy, Download, Plus, Search, Trash2, X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MOTION_DURATIONS, MOTION_SPRINGS } from '../motionModel.ts';
import { useMotion } from '../MotionProvider.tsx';
import { useEscapeHandler } from '../escapeStack.ts';
import { useFocusTrap } from '../useFocusTrap.ts';
import { searchText } from '../searchText.ts';
import type { LoadoutDraft } from '../assistant/loadoutModel.ts';
import type { SavedLoadoutEntry } from '../assistant/loadoutRuntime.ts';

export type LoadoutSavedDrawerProps = {
  open: boolean;
  en: boolean;
  savedList: readonly SavedLoadoutEntry[];
  activeDraftId?: string;
  currentEquipmentId: string;
  hasPendingSwitch: boolean;
  onClose: () => void;
  onSelectSaved: (draft: LoadoutDraft) => void;
  onNewBuild: () => void;
  onDuplicateCurrent: () => void;
  onDuplicateEntry: (draft: LoadoutDraft) => void;
  onOpenImport: () => void;
  onDeleteSaved: (id: string) => void;
  onConfirmSaveAndSwitch: () => void;
  onConfirmDiscardAndSwitch: () => void;
  onCancelPendingSwitch: () => void;
};

export default function LoadoutSavedDrawer({
  open,
  en,
  savedList,
  activeDraftId,
  currentEquipmentId,
  hasPendingSwitch,
  onClose,
  onSelectSaved,
  onNewBuild,
  onDuplicateCurrent,
  onDuplicateEntry,
  onOpenImport,
  onDeleteSaved,
  onConfirmSaveAndSwitch,
  onConfirmDiscardAndSwitch,
  onCancelPendingSwitch,
}: LoadoutSavedDrawerProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const drawerRef = useRef<HTMLDivElement>(null);

  const [query, setQuery] = useState('');
  const [currentGearOnly, setCurrentGearOnly] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useFocusTrap(open, drawerRef, { autoFocus: false, restoreFocus: true });
  useEscapeHandler(open, () => {
    onClose();
    return true;
  });

  const filteredList = useMemo(() => {
    const q = query.trim();
    return savedList.filter(entry => {
      if (currentGearOnly && entry.equipmentId !== currentEquipmentId) return false;
      if (!q) return true;
      return searchText(
        q,
        entry.title,
        entry.draft.equipmentName ?? '',
        entry.sourceLabel ?? '',
      );
    });
  }, [savedList, query, currentGearOnly, currentEquipmentId]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="mlbPortalRoot">
      <AnimatePresence>
        {open && (
          <m.div
            key="mlb-saved-drawer-backdrop"
            className="mlbDrawerBackdrop"
            role="dialog"
            aria-modal="true"
            aria-label={L('我的配卡库', 'Saved Builds')}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? MOTION_DURATIONS.t1Fade : 0.16 }}
            onMouseDown={e => {
              if (e.target === e.currentTarget) onClose();
            }}
          >
            <m.div
              ref={drawerRef}
              tabIndex={-1}
              className="mlbDrawer"
              initial={reduced ? { opacity: 0 } : { opacity: 0, x: -28 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, x: -24 }}
              transition={reduced ? { duration: MOTION_DURATIONS.t1Fade } : MOTION_SPRINGS.panel}
            >
              <div className="mlbDockHead">
                <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <img className="mlbAssetIcon" src="/reference/ui/mods.png" alt="" />
                  <span>{L('我的配卡库', 'Saved Builds')}</span>
                  <span className="mlbCountBadge">{savedList.length}</span>
                </h3>
                <button
                  type="button"
                  className="mlbIconBtn"
                  aria-label={L('关闭配卡库', 'Close Saved Builds')}
                  onClick={onClose}
                >
                  <X size={14} />
                </button>
              </div>

              <div className="mlbSavedToolbar">
                <div className="mlbTraySearch">
                  <Search size={13} />
                  <input
                    type="text"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder={L('搜索配卡标题或装备…', 'Search build title or gear…')}
                    aria-label={L('搜索已保存配卡', 'Search saved builds')}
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

                <div className="mlbSavedActions">
                  <button
                    type="button"
                    className="mlbBtn is-compact is-gold"
                    onClick={() => {
                      onClose();
                      onNewBuild();
                    }}
                  >
                    <Plus size={12} />
                    <span>{L('新建', 'New')}</span>
                  </button>
                  <button
                    type="button"
                    className="mlbBtn is-compact"
                    onClick={() => {
                      onDuplicateCurrent();
                      onClose();
                    }}
                  >
                    <Copy size={12} />
                    <span>{L('复制当前', 'Duplicate')}</span>
                  </button>
                  <button
                    type="button"
                    className="mlbBtn is-compact"
                    onClick={() => {
                      onClose();
                      onOpenImport();
                    }}
                  >
                    <Download size={12} />
                    <span>{L('导入', 'Import')}</span>
                  </button>
                  <button
                    type="button"
                    className={`mlbFilterChip ${currentGearOnly ? 'is-active' : ''}`}
                    aria-pressed={currentGearOnly}
                    onClick={() => setCurrentGearOnly(v => !v)}
                  >
                    {L('仅当前装备', 'Current Gear')}
                  </button>
                </div>

                {hasPendingSwitch && (
                  <div className="mlbConfirmBanner">
                    <span>
                      {L(
                        '当前配卡有未保存修改，切换前如何处理？',
                        'Unsaved changes on current build. Continue?',
                      )}
                    </span>
                    <div className="mlbSavedActions">
                      <button
                        type="button"
                        className="mlbBtn is-compact is-primary"
                        onClick={onConfirmSaveAndSwitch}
                      >
                        {L('保存并切换', 'Save & Switch')}
                      </button>
                      <button
                        type="button"
                        className="mlbBtn is-compact is-danger"
                        onClick={onConfirmDiscardAndSwitch}
                      >
                        {L('放弃修改', 'Discard')}
                      </button>
                      <button
                        type="button"
                        className="mlbBtn is-compact is-ghost"
                        onClick={onCancelPendingSwitch}
                      >
                        {L('取消', 'Cancel')}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="mlbSavedList">
                {filteredList.length === 0 ? (
                  <div className="mlbEmptyState">
                    {savedList.length === 0
                      ? L(
                          '尚未保存配卡。你可以直接在此装配，或让奥迪斯联网检索/识图后点击「采用此配卡」。',
                          'No saved builds yet. Build one here or adopt a loadout from Ordis.',
                        )
                      : L('没有匹配的配卡记录', 'No matching saved builds')}
                  </div>
                ) : (
                  filteredList.map(entry => {
                    const equippedCount = entry.draft.slots.filter(
                      s => s.slotKind !== 'arcane' && (s.itemId || s.rivenId),
                    ).length;
                    const nonArcaneTotal = entry.draft.slots.filter(
                      s => s.slotKind !== 'arcane',
                    ).length;
                    const polarizedCount = entry.draft.slots.filter(
                      s => s.slotKind !== 'arcane' && s.slotPolarity !== 'none',
                    ).length;
                    const isActive = activeDraftId === entry.id;

                    return (
                      <div
                        key={entry.id}
                        className={`mlbSavedCard ${isActive ? 'is-active' : ''}`}
                      >
                        <div className="mlbSavedCardMain">
                          <button
                            type="button"
                            className="mlbSavedSelectBtn"
                            onClick={() => onSelectSaved(entry.draft)}
                          >
                            <strong>{entry.title}</strong>
                            <span className="mlbSavedMeta">
                              {entry.draft.equipmentName || entry.equipmentId.split('/').at(-1)} ·{' '}
                              {equippedCount}/{nonArcaneTotal}
                              {polarizedCount > 0 ? ` · ${polarizedCount} Pol` : ''}
                              {entry.sourceLabel ? ` · ${entry.sourceLabel}` : ''}
                            </span>
                          </button>

                          <div className="mlbSavedRowBtns">
                            <button
                              type="button"
                              className="mlbIconBtn"
                              title={L('复制此配卡', 'Duplicate build')}
                              aria-label={L('复制此配卡', 'Duplicate build')}
                              onClick={() => {
                                onDuplicateEntry(entry.draft);
                                onClose();
                              }}
                            >
                              <Copy size={12} />
                            </button>
                            <button
                              type="button"
                              className="mlbIconBtn is-danger"
                              title={L('删除配卡', 'Delete build')}
                              aria-label={L('删除配卡', 'Delete build')}
                              onClick={() =>
                                setConfirmDeleteId(prev => (prev === entry.id ? null : entry.id))
                              }
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>

                        {confirmDeleteId === entry.id && (
                          <div className="mlbDeleteConfirm">
                            <span>{L('确认删除此配卡？', 'Delete this build?')}</span>
                            <div className="mlbSavedRowBtns">
                              <button
                                type="button"
                                className="mlbBtn is-compact is-danger"
                                onClick={() => {
                                  onDeleteSaved(entry.id);
                                  setConfirmDeleteId(null);
                                }}
                              >
                                {L('删除', 'Delete')}
                              </button>
                              <button
                                type="button"
                                className="mlbBtn is-compact is-ghost"
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                {L('取消', 'Cancel')}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
