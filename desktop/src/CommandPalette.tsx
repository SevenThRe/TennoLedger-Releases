import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { Search, ArrowRight, Sparkles, Compass, SlidersHorizontal, RefreshCw, Layers, Bell, PictureInPicture2 } from 'lucide-react';
import { useEscapeHandler } from './escapeStack';
import { useFocusTrap } from './useFocusTrap';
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

const RECENT_STORAGE_KEY = 'tennoledger.palette.recent.v1';

function readRecentIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0).slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

function recordRecentId(id: string): string[] {
  const next = [id, ...readRecentIds().filter((existing) => existing !== id)].slice(0, 6);
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage failures.
  }
  return next;
}

export default function CommandPalette({
  open,
  statsTabEnabled,
  reducedMotionEnabled,
  onClose,
  onNavigate,
  onOpenItem,
  onAskItem,
  onToggleAssistant,
  onToggleReducedMotion,
  onSyncGame,
  onOpenNotifications,
  onOpenArbLive,
}: {
  open: boolean;
  statsTabEnabled: boolean;
  reducedMotionEnabled: boolean;
  onClose: () => void;
  onNavigate: (target: PaletteRouteTarget) => void;
  onOpenItem: (item: DetailItem, catalogMap: Map<string, DetailItem>) => void;
  onAskItem?: (item: DetailItem) => void;
  onToggleAssistant: () => void;
  onToggleReducedMotion: () => void;
  onSyncGame: () => void;
  onOpenNotifications?: () => void;
  onOpenArbLive?: () => void;
}) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [catalog, setCatalog] = useState<FullCatalogItem[]>(() => cachedCatalog ?? []);
  const [recentIds, setRecentIds] = useState<string[]>(() => readRecentIds());
  const dialogRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEscapeHandler(open, onClose);
  useFocusTrap(open, dialogRef, { autoFocus: false, restoreFocus: true });

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    setRecentIds(readRecentIds());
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

  const recentSet = useMemo(() => new Set(recentIds), [recentIds]);

  const results = useMemo(
    () => queryCommandPalette(query, catalog, { statsTabEnabled, maxItems: 12, recentIds }),
    [query, catalog, statsTabEnabled, recentIds],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const clampedIndex = results.length ? Math.min(activeIndex, results.length - 1) : -1;

  const execute = useCallback(
    (entry: PaletteEntry, secondary = false) => {
      setRecentIds(recordRecentId(entry.id));
      onClose();
      if (entry.kind === 'page') {
        onNavigate(entry.target);
        return;
      }
      if (entry.kind === 'item') {
        const full = catalogMap.get(entry.item.id);
        if (full) {
          if (secondary && onAskItem) onAskItem(full);
          else onOpenItem(full, catalogMap);
        }
        return;
      }
      if (entry.id === 'toggle-assistant') onToggleAssistant();
      else if (entry.id === 'toggle-reduced-motion') onToggleReducedMotion();
      else if (entry.id === 'sync-game') onSyncGame();
      else if (entry.id === 'open-settings') onNavigate({ page: 'settings' });
      else if (entry.id === 'open-notifications') onOpenNotifications?.();
      else if (entry.id === 'open-arb-live') onOpenArbLive?.();
    },
    [
      catalogMap,
      onAskItem,
      onClose,
      onNavigate,
      onOpenArbLive,
      onOpenItem,
      onOpenNotifications,
      onSyncGame,
      onToggleAssistant,
      onToggleReducedMotion,
    ],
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
      if (entry.id === 'open-notifications') return <Bell size={16} aria-hidden="true" />;
      if (entry.id === 'open-arb-live') return <PictureInPicture2 size={16} aria-hidden="true" />;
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
            ref={dialogRef}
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
                execute(results[clampedIndex], e.ctrlKey || e.metaKey);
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
                  const isRecent = !query.trim() && recentSet.has(entry.id);
                  const badge = isRecent
                    ? L('最近', 'Recent')
                    : entry.kind === 'item'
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
              {onAskItem && (
                <span>
                  <kbd>Ctrl</kbd>+<kbd>Enter</kbd> {L('问 AI 助手', 'Ask AI')}
                </span>
              )}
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
