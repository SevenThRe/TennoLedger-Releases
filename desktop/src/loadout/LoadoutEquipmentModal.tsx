import { Download, Search, X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Artwork from '../Artwork.tsx';
import { MOTION_DURATIONS, MOTION_SPRINGS } from '../motionModel.ts';
import { useMotion } from '../MotionProvider.tsx';
import { useEscapeHandler } from '../escapeStack.ts';
import { useFocusTrap } from '../useFocusTrap.ts';
import { searchText } from '../searchText.ts';
import type { LoadoutCatalogItem } from '../assistant/loadoutModel.ts';

const EQUIP_PAGE_SIZE = 80;

const EQUIP_CATEGORY_GROUPS: readonly {
  id: string;
  zh: string;
  en: string;
  cats: readonly string[];
}[] = [
  { id: 'all', zh: '全部', en: 'All', cats: [] },
  { id: 'warframe', zh: '战甲', en: 'Warframe', cats: ['warframe'] },
  { id: 'primary', zh: '主武器', en: 'Primary', cats: ['primary'] },
  { id: 'secondary', zh: '副武器', en: 'Secondary', cats: ['secondary'] },
  { id: 'melee', zh: '近战', en: 'Melee', cats: ['melee'] },
  { id: 'companion', zh: '同伴/守护', en: 'Companions', cats: ['sentinel', 'pet', 'sentinelweapon'] },
  { id: 'arch', zh: '曲翼/机甲/星舰', en: 'Arch / Mech / Railjack', cats: ['archwing', 'archgun', 'archmelee', 'necramech', 'amp', 'k-drive', 'plexus'] },
];

const CATEGORY_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  warframe: { zh: '战甲', en: 'Warframe' },
  primary: { zh: '主武器', en: 'Primary' },
  secondary: { zh: '副武器', en: 'Secondary' },
  melee: { zh: '近战', en: 'Melee' },
  sentinel: { zh: '守护', en: 'Sentinel' },
  pet: { zh: '同伴', en: 'Companion' },
  sentinelweapon: { zh: '同伴武器', en: 'Companion Weapon' },
  archwing: { zh: '曲翼', en: 'Archwing' },
  archgun: { zh: '曲翼枪械', en: 'Archgun' },
  archmelee: { zh: '曲翼近战', en: 'Archmelee' },
  necramech: { zh: '殁世机甲', en: 'Necramech' },
  amp: { zh: '增幅器', en: 'Amp' },
  'k-drive': { zh: 'K 式悬浮板', en: 'K-Drive' },
  plexus: { zh: '航道星舰丛集', en: 'Plexus' },
};

export type LoadoutEquipmentModalProps = {
  open: boolean;
  en: boolean;
  equipmentList: readonly LoadoutCatalogItem[];
  onClose: () => void;
  onSelectEquipment: (equip: LoadoutCatalogItem) => void;
};

export function LoadoutEquipmentModal({
  open,
  en,
  equipmentList,
  onClose,
  onSelectEquipment,
}: LoadoutEquipmentModalProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const modalRef = useRef<HTMLDivElement>(null);
  const [catFilter, setCatFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(EQUIP_PAGE_SIZE);

  useFocusTrap(open, modalRef, { autoFocus: false, restoreFocus: true });
  useEscapeHandler(open, () => {
    onClose();
    return true;
  });

  useEffect(() => {
    setVisibleLimit(EQUIP_PAGE_SIZE);
  }, [catFilter, query, open]);

  const allFiltered = useMemo(() => {
    const group = EQUIP_CATEGORY_GROUPS.find(g => g.id === catFilter);
    const cats = group?.cats ?? [];
    const q = query.trim();
    return equipmentList.filter(item => {
      if (cats.length > 0 && !cats.includes((item.category ?? '').toLowerCase())) {
        return false;
      }
      if (!q) return true;
      return searchText(q, item.name, item.zh ?? '');
    });
  }, [equipmentList, catFilter, query]);

  const filtered = useMemo(
    () => allFiltered.slice(0, visibleLimit),
    [allFiltered, visibleLimit],
  );

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="mlbPortalRoot">
      <AnimatePresence>
        {open && (
          <m.div
            key="mlb-equip-modal"
            className="mlbModalBackdrop"
            role="dialog"
            aria-modal="true"
            aria-label={L('选择装备', 'Select Equipment')}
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
                <h3>
                  {L('选择装备', 'Select Equipment')}{' '}
                  <small className="mlbTrayCount">
                    ({allFiltered.length > filtered.length
                      ? `${filtered.length} / ${allFiltered.length}`
                      : allFiltered.length})
                  </small>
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

              <div className="mlbFilterChips">
                {EQUIP_CATEGORY_GROUPS.map(g => (
                  <button
                    key={g.id}
                    type="button"
                    className={`mlbFilterChip ${catFilter === g.id ? 'is-active' : ''}`}
                    onClick={() => setCatFilter(g.id)}
                  >
                    {en ? g.en : g.zh}
                  </button>
                ))}
              </div>

              <div className="mlbTraySearch">
                <Search size={13} />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  placeholder={L(
                    '搜索战甲、武器、守护、同伴、曲翼…',
                    'Search Warframe, weapon, sentinel, pet, archwing…',
                  )}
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

              <div className="mlbEquipGrid">
                {filtered.map(item => {
                  const catKey = (item.category ?? '').toLowerCase();
                  const catMeta = CATEGORY_LABELS[catKey];
                  const catLabel = catMeta ? (en ? catMeta.en : catMeta.zh) : item.category ?? '';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="mlbEquipCard"
                      onClick={() => onSelectEquipment(item)}
                    >
                      {(item.image || item.imageUrl) && (
                        <Artwork item={item} />
                      )}
                      <div>
                        <strong>{en ? item.name : item.zh || item.name}</strong>
                        <small>{catLabel}</small>
                      </div>
                    </button>
                  );
                })}
                {allFiltered.length > filtered.length && (
                  <div
                    style={{
                      gridColumn: '1 / -1',
                      display: 'flex',
                      justifyContent: 'center',
                      gap: 8,
                      padding: '4px 0',
                    }}
                  >
                    <button
                      type="button"
                      className="mlbBtn is-compact"
                      onClick={() => setVisibleLimit(prev => prev + EQUIP_PAGE_SIZE)}
                    >
                      {L(
                        `加载更多 (${filtered.length} / ${allFiltered.length})`,
                        `Show more (${filtered.length} / ${allFiltered.length})`,
                      )}
                    </button>
                    <button
                      type="button"
                      className="mlbBtn is-compact is-ghost"
                      onClick={() => setVisibleLimit(allFiltered.length)}
                    >
                      {L(`显示全部 (${allFiltered.length})`, `Show all (${allFiltered.length})`)}
                    </button>
                  </div>
                )}
                {filtered.length === 0 && (
                  <div className="mlbEmptyState">{L('未找到匹配装备', 'No matching equipment')}</div>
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

export type LoadoutImportModalProps = {
  open: boolean;
  en: boolean;
  onClose: () => void;
  onSubmitText: (text: string) => void;
  onPasteImage: (file: File) => void;
};

export function LoadoutImportModal({
  open,
  en,
  onClose,
  onSubmitText,
  onPasteImage,
}: LoadoutImportModalProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const modalRef = useRef<HTMLDivElement>(null);
  const [importText, setImportText] = useState('');

  useFocusTrap(open, modalRef, { autoFocus: false, restoreFocus: true });
  useEscapeHandler(open, () => {
    onClose();
    return true;
  });

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="mlbPortalRoot">
      <AnimatePresence>
        {open && (
          <m.div
            key="mlb-import-modal"
            className="mlbModalBackdrop"
            role="dialog"
            aria-modal="true"
            aria-label={L('导入配卡', 'Import Loadout')}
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
                <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Download size={14} />
                  <span>{L('导入配卡', 'Import Loadout')}</span>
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

              <textarea
                className="mlbImportTextarea"
                autoFocus
                placeholder={L(
                  '粘贴 TLB1:... 分享码、文字配卡清单，或直接 Ctrl+V 粘贴游戏配卡截图交由 Ordis 识图…',
                  'Paste TLB1:... share code, build text, or press Ctrl+V with a screenshot for Ordis…',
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
                        onPasteImage(file);
                        return;
                      }
                    }
                  }
                }}
              />

              <p className="mlbImportHint">
                {L(
                  '支持 TLB1 分享码 / 文字配卡 / Ctrl+V 截图识图',
                  'Supports TLB1 share codes, text lists, or Ctrl+V screenshot OCR',
                )}
              </p>

              <div className="mlbModalFoot">
                <button type="button" className="mlbBtn is-ghost" onClick={onClose}>
                  {L('取消', 'Cancel')}
                </button>
                <button
                  type="button"
                  className="mlbBtn is-gold"
                  disabled={!importText.trim()}
                  onClick={() => {
                    const value = importText.trim();
                    if (!value) return;
                    onSubmitText(value);
                    setImportText('');
                  }}
                >
                  {L('解析导入', 'Import')}
                </button>
              </div>
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
