import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { Search, ArrowRight, Sparkles, Compass, SlidersHorizontal, RefreshCw, Layers } from 'lucide-react';
import { useEscapeHandler } from './escapeStack';
import { modalBackdropProps, modalPanelProps, TabPill, useMotion } from './MotionProvider';
import { queryCommandPalette, type PaletteCatalogItem, type PaletteEntry, type PaletteRouteTarget } from './commandPaletteModel';
import Artwork from './Artwork';
import type { DetailItem } from './ItemDetails';
import './commandPalette.css';

type FullCatalogItem = DetailItem & PaletteCatalogItem;

let cachedCatalog: FullCatalogItem[] | null = null;
let catalogPromise: Promise<FullCatalogItem[]> | null = null;

function loadPaletteCatalog(): Promise<FullCatalogItem[]> {
  if (cachedCatalog) return Promise.resolve(cachedCatalog);
  if (!catalogPromise) {
    catalogPromise = fetch('/catalog.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        const list = Array.isArray(data?.items) ? (data.items as FullCatalogItem[]) : [];
        cachedCatalog = list;
        return list;
      })
      .catch(() => {
        catalogPromise = null;
        return [];
      });
  }
  return catalogPromise;
}

export default function CommandPalette({
  open,
  statsTabEnabled,
  reducedMotionEnabled,
  onClose,
  onNavigate,
  onOpenItem,
  onToggleAssistant,
  onToggleReducedMotion,
  onSyncGame,
}: {
  open: boolean;
  statsTabEnabled: boolean;
  reducedMotionEnabled: boolean;
  onClose: () => void;
  onNavigate: (target: PaletteRouteTarget) => void;
  onOpenItem: (item: DetailItem, catalogMap: Map<string, DetailItem>) => void;
  onToggleAssistant: () => void;
  onToggleReducedMotion: () => void;
  onSyncGame: () => void;
}) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [catalog, setCatalog] = useState<FullCatalogItem[]>(() => cachedCatalog ?? []);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEscapeHandler(open, onClose);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    let active = true;
    void loadPaletteCatalog().then((list) => {
      if (active) setCatalog(list);
    });
    const timer = setTimeout(() => inputRef.current?.focus(), 10);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open]);

  const catalogMap = useMemo(
    () => new Map<string, DetailItem>(catalog.map((item) => [item.id, item])),
    [catalog],
  );

  const results = useMemo(
    () => queryCommandPalette(query, catalog, { statsTabEnabled, maxItems: 12 }),
    [query, catalog, statsTabEnabled],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const clampedIndex = results.length ? Math.min(activeIndex, results.length - 1) : -1;

  const execute = useCallback(
    (entry: PaletteEntry) => {
      onClose();
      if (entry.kind === 'page') {
        onNavigate(entry.target);
        return;
      }
      if (entry.kind === 'item') {
        const full = catalogMap.get(entry.item.id);
        if (full) onOpenItem(full, catalogMap);
        return;
      }
      if (entry.id === 'toggle-assistant') onToggleAssistant();
      else if (entry.id === 'toggle-reduced-motion') onToggleReducedMotion();
      else if (entry.id === 'sync-game') onSyncGame();
      else if (entry.id === 'open-settings') onNavigate({ page: 'settings' });
    },
    [catalogMap, onClose, onNavigate, onOpenItem, onSyncGame, onToggleAssistant, onToggleReducedMotion],
  );

  useEffect(() => {
    if (!open || clampedIndex < 0) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-palette-idx="${clampedIndex}"]`);
    node?.scrollIntoView?.({ block: 'nearest' });
  }, [open, clampedIndex]);

  const renderEntryIcon = (entry: PaletteEntry) => {
    if (entry.kind === 'item') {
      return (
        <span className="cmdPaletteArt">
          <Artwork item={entry.item} />
        </span>
      );
    }
    if (entry.kind === 'action') {
      if (entry.id === 'toggle-assistant') return <Compass size={16} aria-hidden="true" />;
      if (entry.id === 'sync-game') return <RefreshCw size={16} aria-hidden="true" />;
      if (entry.id === 'toggle-reduced-motion') return <Sparkles size={16} aria-hidden="true" />;
      return <SlidersHorizontal size={16} aria-hidden="true" />;
    }
    return <Layers size={16} aria-hidden="true" />;
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <m.div
          key="cmd-palette-shade"
          className="cmdPaletteShade"
          {...modalBackdropProps(reduced)}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <m.section
            role="dialog"
            aria-modal="true"
            aria-label={L('快捷命令面板', 'Quick Command Palette')}
            className="cmdPaletteDialog"
            {...modalPanelProps(reduced)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (!results.length) return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((idx) => (idx + 1) % results.length);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((idx) => (idx - 1 + results.length) % results.length);
              } else if (e.key === 'Enter' && clampedIndex >= 0) {
                e.preventDefault();
                execute(results[clampedIndex]);
              }
            }}
          >
            <div className="cmdPaletteSearchRow">
              <Search size={17} className="cmdPaletteSearchIcon" aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={L(
                  '搜索战甲/武器/MOD（支持拼音）、页面或快捷操作…',
                  'Search warframes, weapons, mods, pages, or actions…',
                )}
                aria-label={L('搜索命令与物品', 'Search commands and items')}
              />
              <kbd className="cmdPaletteEsc">ESC</kbd>
            </div>

            <div className="cmdPaletteList" ref={listRef} role="listbox">
              {results.length === 0 ? (
                <div className="cmdPaletteEmpty">
                  {L('未找到匹配的页面、命令或物品', 'No matching pages, actions, or items')}
                </div>
              ) : (
                results.map((entry, idx) => {
                  const active = idx === clampedIndex;
                  const title = en ? entry.en : entry.zh;
                  const subtitle =
                    entry.kind === 'item'
                      ? en
                        ? entry.categoryEn
                        : entry.categoryZh
                      : entry.kind === 'action' && entry.id === 'toggle-reduced-motion'
                        ? reducedMotionEnabled
                          ? L('当前已开启减少动效 · 点击恢复全动效', 'Currently reduced · switch to full motion')
                          : L('当前为全动效 · 点击切换轻量淡入', 'Currently full · switch to reduced motion')
                        : en
                          ? entry.subtitleEn
                          : entry.subtitleZh;
                  const badge =
                    entry.kind === 'item'
                      ? L('详情', 'Details')
                      : entry.kind === 'action'
                        ? entry.shortcut ?? L('操作', 'Action')
                        : L('页面', 'Page');

                  return (
                    <button
                      type="button"
                      key={entry.id}
                      role="option"
                      aria-selected={active}
                      data-palette-idx={idx}
                      className={'cmdPaletteRow motionTabBtn' + (active ? ' active' : '')}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => execute(entry)}
                    >
                      {active && <TabPill layoutId="cmd-palette-active" className="motionTabPill cmdPaletteActiveBg" />}
                      <span className="cmdPaletteRowIcon">{renderEntryIcon(entry)}</span>
                      <span className="cmdPaletteRowBody">
                        <strong>{title}</strong>
                        <small>{subtitle}</small>
                      </span>
                      <span className="cmdPaletteRowMeta">
                        <span className={'cmdPaletteBadge kind-' + entry.kind}>{badge}</span>
                        <ArrowRight size={13} className="cmdPaletteArrow" aria-hidden="true" />
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <footer className="cmdPaletteFooter">
              <span>
                <kbd>↑</kbd> <kbd>↓</kbd> {L('选择', 'Navigate')}
              </span>
              <span>
                <kbd>Enter</kbd> {L('打开', 'Open')}
              </span>
              <span>
                <kbd>Ctrl</kbd>+<kbd>K</kbd> {L('呼出 / 关闭', 'Toggle')}
              </span>
            </footer>
          </m.section>
        </m.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
