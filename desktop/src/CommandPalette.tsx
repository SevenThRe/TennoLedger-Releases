import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import { useTranslation } from 'react-i18next';
import {
  Search,
  ArrowRight,
  Sparkles,
  Compass,
  SlidersHorizontal,
  RefreshCw,
  Layers,
  Bell,
  PictureInPicture2,
  Keyboard,
  PanelLeft,
  PanelRight,
  ListChecks,
  Loader2,
  Wrench,
} from 'lucide-react';
import { showErrorToast, showInfoToast, showSuccessToast } from './appToast';
import type { CustomOrdisToolRecord } from './assistant/agentNative/contractsModel';
import {
  listPalettePinnedCustomTools,
  runSavedCustomTool,
  subscribeCustomTools,
} from './assistant/agentNative/toolForgeRuntime';
import { useEscapeHandler } from './escapeStack';
import { useFocusTrap } from './useFocusTrap';
import { modalBackdropProps, modalPanelProps, useMotion } from './MotionProvider';
import {
  parsePaletteQuery,
  queryCommandPalette,
  resolveRecentAliasId,
  type PaletteCatalogItem,
  type PaletteEntry,
  type PaletteRouteTarget,
  type PaletteTrackerItem,
} from './commandPaletteModel';
import Artwork from './Artwork';
import type { DetailItem } from './ItemDetails';
import { useTodos } from './useTodos';
import './commandPalette.css';

type FullCatalogItem = DetailItem & PaletteCatalogItem;

let cachedCatalog: FullCatalogItem[] | null = null;
let catalogPromise: Promise<FullCatalogItem[]> | null = null;

function loadPaletteCatalog(): Promise<FullCatalogItem[]> {
  if (cachedCatalog) return Promise.resolve(cachedCatalog);
  if (!catalogPromise) {
    catalogPromise = fetch('/catalog.json')
      .then((r) => {
        if (!r.ok) throw Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data) => {
        if (!Array.isArray(data?.items)) throw Error('Invalid catalog format');
        const list = data.items as FullCatalogItem[];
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
  const canonical = resolveRecentAliasId(id);
  const next = [canonical, ...readRecentIds().map(resolveRecentAliasId).filter((existing) => existing !== canonical)].slice(0, 6);
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage failures.
  }
  return next;
}

type SectionKey = 'recent' | 'page' | 'setting' | 'action' | 'tracker' | 'item';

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
  onOpenShortcuts,
  onToggleNavRail,
  onToggleWorldRail,
  accountScope,
  onOpenOrdisPrompt,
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
  onOpenShortcuts?: () => void;
  onToggleNavRail?: () => void;
  onToggleWorldRail?: () => void;
  accountScope?: string;
  onOpenOrdisPrompt?: (prompt: string) => void;
}) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);
  const motion = useMotion(); const { reduced } = motion;
  const todoStore = useTodos();

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [catalog, setCatalog] = useState<FullCatalogItem[]>(() => cachedCatalog ?? []);
  const [catalogLoading, setCatalogLoading] = useState(() => !cachedCatalog);
  const [recentIds, setRecentIds] = useState<string[]>(() => readRecentIds());
  const [pinnedCustomTools, setPinnedCustomTools] = useState<CustomOrdisToolRecord[]>([]);
  const dialogRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEscapeHandler(open, onClose, 'command-palette');
  useFocusTrap(open, dialogRef, { autoFocus: false, restoreFocus: true });

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    setRecentIds(readRecentIds());
    let active = true;
    if (!cachedCatalog) setCatalogLoading(true);
    void loadPaletteCatalog()
      .then((list) => {
        if (active) setCatalog(list);
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });
    const timer = setTimeout(() => inputRef.current?.focus(), 10);
    void listPalettePinnedCustomTools(accountScope)
      .then((tools) => {
        if (active) setPinnedCustomTools(tools);
      })
      .catch(() => {});
    const unsubTools = subscribeCustomTools({
      accountScope,
      onChange: () => {
        void listPalettePinnedCustomTools(accountScope)
          .then((tools) => {
            if (active) setPinnedCustomTools(tools);
          })
          .catch(() => {});
      },
    });
    return () => {
      active = false;
      clearTimeout(timer);
      unsubTools();
    };
  }, [open, accountScope]);

  const catalogMap = useMemo(
    () => new Map<string, DetailItem>(catalog.map((item) => [item.id, item])),
    [catalog],
  );

  const trackers = useMemo<PaletteTrackerItem[]>(() => {
    return todoStore.todos
      .filter((todo) => !todo.completed)
      .slice(0, 20)
      .map((todo) => ({
        id: `todo:${todo.id}`,
        kind: 'todo' as const,
        zh: todo.title,
        en: todo.title,
        subtitleZh: todo.notes || (todo.resetPolicy !== 'none' ? '循环目标 · 前往日常与待办' : '战术待办目标 · 前往 Ordis'),
        subtitleEn: todo.notes || (todo.resetPolicy !== 'none' ? 'Recurring goal · Open Routine' : 'Tactical todo · Open Ordis'),
        target: todo.resetPolicy !== 'none' ? { page: 'routine' } : { page: 'ordis' },
        keywords: [todo.category, String(todo.priority), todo.resetPolicy],
      }));
  }, [todoStore.todos]);

  const parsedQuery = useMemo(() => parsePaletteQuery(query), [query]);

  const customToolActions = useMemo<Extract<PaletteEntry, { kind: 'action' }>[]>(() => {
    return pinnedCustomTools.map((tool) => ({
      kind: 'action' as const,
      id: `custom-tool:${tool.toolName}` as const,
      zh: `AI 工具 · ${tool.titleZh}`,
      en: `AI Tool · ${tool.titleEn}`,
      subtitleZh: `零 Token 沙箱直执 · ${tool.description}`,
      subtitleEn: `0-Token Sandbox Run · ${tool.description}`,
      keywords: [tool.toolName, tool.titleZh, tool.titleEn, 'custom', 'tool', 'ordis', 'gongju'],
    }));
  }, [pinnedCustomTools]);

  const results = useMemo(
    () =>
      queryCommandPalette(query, catalog, {
        statsTabEnabled,
        maxItems: 12,
        recentIds,
        trackers,
        customActions: customToolActions,
      }),
    [query, catalog, statsTabEnabled, recentIds, trackers, customToolActions],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const clampedIndex = results.length ? Math.min(activeIndex, results.length - 1) : -1;
  const activeOptionId = clampedIndex >= 0 ? `cmd-palette-opt-${clampedIndex}` : undefined;

  const recentIdsPrefixSet = useMemo(() => {
    if (query.trim()) return new Set<string>();
    const allowed = new Set(recentIds.map(resolveRecentAliasId));
    const leading = new Set<string>();
    for (const entry of results) {
      if (allowed.has(entry.id) && leading.size < 6) {
        leading.add(entry.id);
      } else {
        break;
      }
    }
    return leading;
  }, [query, recentIds, results]);

  const sectionForEntry = useCallback(
    (entry: PaletteEntry): SectionKey => {
      if (!query.trim() && recentIdsPrefixSet.has(entry.id)) return 'recent';
      return entry.kind;
    },
    [query, recentIdsPrefixSet],
  );

  const sectionTitle = (key: SectionKey): string => {
    if (key === 'recent') return L('最近使用', 'Recent');
    if (key === 'action') return L('快捷操作', 'Actions');
    if (key === 'page') return L('页面与子视图', 'Pages & Views');
    if (key === 'setting') return L('设置直达', 'Settings');
    if (key === 'tracker') return L('待办与追踪', 'Todos & Trackers');
    return L('物品与图鉴', 'Catalog Items');
  };

  const execute = useCallback(
    (entry: PaletteEntry, secondary = false) => {
      setRecentIds(recordRecentId(entry.id));
      onClose();
      if (entry.kind === 'page' || entry.kind === 'setting' || entry.kind === 'tracker') {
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
      else if (entry.id === 'open-settings') onNavigate({ page: 'settings', view: 'general' });
      else if (entry.id === 'open-notifications') onOpenNotifications?.();
      else if (entry.id === 'open-arb-live') onOpenArbLive?.();
      else if (entry.id === 'open-shortcuts') onOpenShortcuts?.();
      else if (entry.id === 'toggle-nav-rail') onToggleNavRail?.();
      else if (entry.id === 'toggle-world-rail') onToggleWorldRail?.();
      else if (entry.id.startsWith('custom-tool:')) {
        const toolName = entry.id.slice('custom-tool:'.length);
        void runSavedCustomTool({ accountScope, idOrToolName: toolName })
          .then((res) => {
            if (!res.ok) {
              if (res.validationErrors && res.validationErrors.length > 0 && onOpenOrdisPrompt) {
                onOpenOrdisPrompt(
                  en
                    ? `Run ${toolName} and ask me for any required parameters.`
                    : `请调用自定义工具 ${toolName}（如需参数请向我确认）。`,
                );
                return;
              }
              showErrorToast(
                res.error || (en ? 'Custom tool execution failed' : '自定义工具运行失败'),
              );
              return;
            }
            const hasWidgets = (res.result?.trace.emittedWidgets.length ?? 0) > 0;
            let preview = '';
            try {
              preview =
                typeof res.result?.value === 'string'
                  ? res.result.value.slice(0, 140)
                  : JSON.stringify(res.result?.value ?? '').slice(0, 140);
            } catch {
              preview = '';
            }
            const titleLabel = res.tool ? (en ? res.tool.titleEn : res.tool.titleZh) : toolName;
            if (hasWidgets && onOpenOrdisPrompt) {
              showInfoToast(
                preview || (en ? 'Interactive widget ready' : '已生成交互结果'),
                titleLabel,
                undefined,
                {
                  action: {
                    label: en ? 'Open in Ordis' : '在 Ordis 查看面板',
                    onClick: () =>
                      onOpenOrdisPrompt(
                        en
                          ? `Run ${toolName} and display its interactive panel.`
                          : `请运行 ${toolName} 并展示交互面板。`,
                      ),
                  },
                },
              );
              return;
            }
            showSuccessToast(
              preview || (en ? 'Completed in 0-token local sandbox' : '零 Token 本地沙箱执行完毕'),
              titleLabel,
            );
          })
          .catch((err) => {
            showErrorToast(String(err));
          });
      }
    },
    [
      accountScope,
      catalogMap,
      en,
      onAskItem,
      onClose,
      onNavigate,
      onOpenArbLive,
      onOpenItem,
      onOpenNotifications,
      onOpenOrdisPrompt,
      onOpenShortcuts,
      onSyncGame,
      onToggleAssistant,
      onToggleNavRail,
      onToggleReducedMotion,
      onToggleWorldRail,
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
    if (entry.kind === 'setting') {
      return <SlidersHorizontal size={16} aria-hidden="true" />;
    }
    if (entry.kind === 'tracker') {
      return <ListChecks size={16} aria-hidden="true" />;
    }
    if (entry.kind === 'action') {
      if (entry.id === 'toggle-assistant') return <Compass size={16} aria-hidden="true" />;
      if (entry.id === 'sync-game') return <RefreshCw size={16} aria-hidden="true" />;
      if (entry.id === 'toggle-reduced-motion') return <Sparkles size={16} aria-hidden="true" />;
      if (entry.id === 'open-notifications') return <Bell size={16} aria-hidden="true" />;
      if (entry.id === 'open-arb-live') return <PictureInPicture2 size={16} aria-hidden="true" />;
      if (entry.id === 'open-shortcuts') return <Keyboard size={16} aria-hidden="true" />;
      if (entry.id === 'toggle-nav-rail') return <PanelLeft size={16} aria-hidden="true" />;
      if (entry.id === 'toggle-world-rail') return <PanelRight size={16} aria-hidden="true" />;
      if (entry.id.startsWith('custom-tool:')) return <Wrench size={16} aria-hidden="true" />;
      return <SlidersHorizontal size={16} aria-hidden="true" />;
    }
    return <Layers size={16} aria-hidden="true" />;
  };

  const applyScopePrefix = (prefix: '' | '>' | '@' | '#' | '?') => {
    const clean = parsedQuery.term;
    setQuery(prefix ? `${prefix} ${clean}`.trimEnd() + (clean ? '' : ' ') : clean);
    inputRef.current?.focus();
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <m.div
          key="cmd-palette-shade"
          className="cmdPaletteShade"
          {...modalBackdropProps(motion)}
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
            {...modalPanelProps(motion)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (!results.length) return;
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((idx) => (idx + 1) % results.length);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((idx) => (idx - 1 + results.length) % results.length);
              } else if (e.key === 'Home') {
                e.preventDefault();
                setActiveIndex(0);
              } else if (e.key === 'End') {
                e.preventDefault();
                setActiveIndex(results.length - 1);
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
                role="combobox"
                aria-expanded={open}
                aria-controls="cmd-palette-listbox"
                aria-activedescendant={activeOptionId}
                aria-autocomplete="list"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={L(
                  '搜索战甲/武器/MOD、子视图，或输入 > 操作 / @ 物品 / # 待办 / ? 设置…',
                  'Search items, views, or prefix > actions / @ items / # todos / ? settings…',
                )}
                aria-label={L('搜索命令与物品', 'Search commands and items')}
              />
              {catalogLoading && (
                <span className="cmdPaletteLoading" role="status" aria-label={L('正在加载目录…', 'Loading catalog…')}>
                  <Loader2 size={14} className="cmdPaletteSpin" aria-hidden="true" />
                </span>
              )}
              <kbd className="cmdPaletteEsc">ESC</kbd>
            </div>

            <div className="cmdPaletteScopes" role="group" aria-label={L('范围筛选', 'Scope filters')}>
              {(
                [
                  ['', L('全部', 'All')],
                  ['>', L('> 操作', '> Actions')],
                  ['@', L('@ 物品', '@ Items')],
                  ['#', L('# 待办/订单', '# Todos/Orders')],
                  ['?', L('? 设置', '? Settings')],
                ] as const
              ).map(([prefix, label]) => (
                <button
                  key={prefix || 'all'}
                  type="button"
                  className={'cmdPaletteScopeChip' + (parsedQuery.prefix === prefix ? ' is-active' : '')}
                  aria-pressed={parsedQuery.prefix === prefix}
                  onClick={() => applyScopePrefix(prefix)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div
              id="cmd-palette-listbox"
              className="cmdPaletteList"
              ref={listRef}
              role="listbox"
              aria-label={L('命令面板结果', 'Command palette results')}
            >
              {results.length === 0 ? (
                <div className="cmdPaletteEmpty">
                  {catalogLoading && (parsedQuery.scope === 'item' || parsedQuery.term.length > 0)
                    ? L('正在加载物品目录…', 'Loading catalog items…')
                    : L('未找到匹配的页面、命令或物品', 'No matching pages, actions, or items')}
                </div>
              ) : (
                results.map((entry, idx) => {
                  const active = idx === clampedIndex;
                  const section = sectionForEntry(entry);
                  const prevSection = idx > 0 ? sectionForEntry(results[idx - 1]) : null;
                  const showHeader = section !== prevSection;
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
                  const isRecent = !query.trim() && recentIdsPrefixSet.has(entry.id);
                  const badge = isRecent
                    ? L('最近', 'Recent')
                    : entry.kind === 'item'
                      ? L('详情', 'Details')
                      : entry.kind === 'setting'
                        ? L('设置', 'Settings')
                        : entry.kind === 'tracker'
                          ? entry.trackerKind === 'todo'
                            ? L('待办', 'Todo')
                            : L('订单', 'Order')
                          : entry.kind === 'action'
                            ? entry.shortcut ?? L('操作', 'Action')
                            : L('页面', 'Page');

                  return (
                    <div key={entry.id} className="cmdPaletteItemWrap">
                      {showHeader && (
                        <div className="cmdPaletteSectionHeader" role="presentation">
                          {sectionTitle(section)}
                        </div>
                      )}
                      <button
                        type="button"
                        id={`cmd-palette-opt-${idx}`}
                        role="option"
                        aria-selected={active}
                        data-palette-idx={idx}
                        className={'cmdPaletteRow' + (active ? ' active' : '')}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => execute(entry)}
                      >
                        <span className="cmdPaletteRowIcon">{renderEntryIcon(entry)}</span>
                        <span className="cmdPaletteRowBody">
                          <strong>{title}</strong>
                          <small>{subtitle}</small>
                        </span>
                        <span className="cmdPaletteRowMeta">
                          {entry.kind === 'item' && onAskItem && active && (
                            <span
                              className="cmdPaletteSecondaryAction"
                              role="button"
                              tabIndex={-1}
                              onClick={(e) => {
                                e.stopPropagation();
                                execute(entry, true);
                              }}
                              title={L('向 Ordis 提问此物品 (Ctrl+Enter)', 'Ask Ordis about this item (Ctrl+Enter)')}
                            >
                              {L('问 Ordis', 'Ask AI')}
                            </span>
                          )}
                          <span className={'cmdPaletteBadge kind-' + entry.kind}>{badge}</span>
                          <ArrowRight size={13} className="cmdPaletteArrow" aria-hidden="true" />
                        </span>
                      </button>
                    </div>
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
