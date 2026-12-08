import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Loader2, RefreshCw, X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import {
  filterProviderModels,
  humanizeModelTitle,
  resolveModelPickerMeta,
  type AssistantRemoteModel,
} from './assistantConfigModel';
import { useEscapeHandler } from './escapeStack';
import { popoverMotionProps, useMotion } from './MotionProvider';
import './modelPickerSelect.css';

export type ModelPickerSelectProps = {
  label: string;
  value: string;
  models: readonly AssistantRemoteModel[];
  presetId?: string;
  disabled?: boolean;
  loading?: boolean;
  en: boolean;
  placeholder?: string;
  disabledPlaceholder?: string;
  subtleEmpty?: boolean;
  allowClear?: boolean;
  clearOptionLabel?: string;
  clearOptionSubLabel?: string;
  onChange: (modelId: string) => void;
  onRequestFetch?: () => void;
};

export default function ModelPickerSelect({
  label,
  value,
  models,
  presetId,
  disabled = false,
  loading = false,
  en,
  placeholder,
  disabledPlaceholder,
  subtleEmpty = false,
  allowClear = false,
  clearOptionLabel,
  clearOptionSubLabel,
  onChange,
  onRequestFetch,
}: ModelPickerSelectProps) {
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const motion = useMotion(); const { reduced } = motion;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState<{
    left: number;
    top: number;
    width: number;
    maxHeight: number;
    up: boolean;
  }>({
    left: 0,
    top: 0,
    width: 360,
    maxHeight: 360,
    up: false,
  });

  const L = (zh: string, english: string) => (en ? english : zh);
  const trimmedValue = value.trim();

  const selectedModel = useMemo<AssistantRemoteModel | null>(() => {
    if (!trimmedValue) return null;
    const found = models.find(item => item.id === trimmedValue);
    if (found) return found;
    return { id: trimmedValue, label: humanizeModelTitle(trimmedValue) };
  }, [models, trimmedValue]);

  const selectedMeta = useMemo(
    () => (selectedModel ? resolveModelPickerMeta(selectedModel, presetId) : null),
    [selectedModel, presetId],
  );

  const filteredModels = useMemo(
    () => filterProviderModels(models, query).slice(0, 150),
    [models, query],
  );

  const customCandidateId = useMemo(() => {
    const clean = query.trim();
    if (!clean || /\s/.test(clean)) return '';
    if (models.some(item => item.id.toLowerCase() === clean.toLowerCase())) return '';
    return clean;
  }, [models, query]);

  const close = (restoreFocus = false) => {
    setOpen(false);
    setQuery('');
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  };

  useEscapeHandler(open && !disabled, () => {
    close(true);
    return true;
  });

  useEffect(() => {
    if (disabled && open) {
      close(false);
    }
  }, [disabled, open]);

  const handleToggleOpen = () => {
    if (disabled) return;
    if (open) {
      close(false);
      return;
    }
    setOpen(true);
    setQuery('');
    setActiveIndex(0);
    if (models.length === 0 && !loading && onRequestFetch) {
      onRequestFetch();
    }
  };

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus({ preventScroll: true });
    }, 15);
    return () => window.clearTimeout(timer);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || disabled) return;
    const updatePosition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const viewportW = window.innerWidth;
      const viewportH = window.innerHeight;
      const width = Math.min(Math.max(rect.width, 340), Math.max(260, viewportW - 20));
      const spaceBelow = viewportH - rect.bottom - 12;
      const spaceAbove = rect.top - 12;
      const up = spaceBelow < 240 && spaceAbove > spaceBelow;
      const maxHeight = Math.min(380, Math.max(180, up ? spaceAbove : spaceBelow));
      const left = Math.max(10, Math.min(rect.left, viewportW - width - 10));
      const popHeight = popoverRef.current?.offsetHeight ?? Math.min(340, maxHeight);
      const top = up ? Math.max(10, rect.top - Math.min(popHeight, maxHeight) - 6) : rect.bottom + 6;
      setCoords({ left, top, width, maxHeight, up });
    };
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      close(false);
    };
    const onScrollOrResize = (e: Event) => {
      if (e.type === 'scroll' && popoverRef.current && e.target instanceof Node && popoverRef.current.contains(e.target)) {
        return;
      }
      updatePosition();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open, disabled, filteredModels.length, loading]);

  const totalOptions =
    (allowClear && !query.trim() ? 1 : 0) +
    filteredModels.length +
    (customCandidateId ? 1 : 0);

  useEffect(() => {
    if (activeIndex >= totalOptions) {
      setActiveIndex(Math.max(0, totalOptions - 1));
    }
  }, [activeIndex, totalOptions]);

  const selectAtIndex = (idx: number) => {
    let cursor = 0;
    if (allowClear && !query.trim()) {
      if (idx === 0) {
        onChange('');
        close(true);
        return;
      }
      cursor = 1;
    }
    const modelIdx = idx - cursor;
    if (modelIdx >= 0 && modelIdx < filteredModels.length) {
      onChange(filteredModels[modelIdx].id);
      close(true);
      return;
    }
    if (customCandidateId && modelIdx === filteredModels.length) {
      onChange(customCandidateId);
      close(true);
    }
  };

  const handleKeyDown = (e: ReactKeyboardEvent) => {
    if (e.nativeEvent?.isComposing) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (totalOptions === 0) return;
      const next = (activeIndex + 1) % totalOptions;
      setActiveIndex(next);
      const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('button.mpOption');
      buttons?.[next]?.scrollIntoView?.({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (totalOptions === 0) return;
      const prev = (activeIndex - 1 + totalOptions) % totalOptions;
      setActiveIndex(prev);
      const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('button.mpOption');
      buttons?.[prev]?.scrollIntoView?.({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      if (totalOptions > 0) {
        e.preventDefault();
        selectAtIndex(activeIndex);
      } else if (customCandidateId) {
        e.preventDefault();
        onChange(customCandidateId);
        close(true);
      }
    }
  };

  const emptyText = disabled
    ? disabledPlaceholder ?? L('请先填写并保存 API Key', 'Save API key first')
    : placeholder ?? L('选择模型...', 'Pick a model...');

  const popoverNode = (
    <AnimatePresence>
      {open && !disabled && (
        <m.div
          key="model-picker-popover"
          ref={popoverRef}
          id={listboxId}
          role="listbox"
          aria-label={label}
          className="mpPopover"
          style={{
            left: coords.left,
            top: coords.top,
            width: coords.width,
            maxHeight: coords.maxHeight,
          }}
          {...popoverMotionProps(motion, coords.up ? 'top' : 'bottom')}
        >
          <div className="mpSearchHeader">
            <div className="mpSearchBox">
              <input
                ref={searchInputRef}
                type="text"
                className="mpSearchInput"
                aria-label={L('搜索模型', 'Search models')}
                placeholder={L('搜索模型名称或 ID...', 'Search models...')}
                value={query}
                onChange={e => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleKeyDown}
              />
              {query && (
                <button
                  type="button"
                  className="mpIconBtn"
                  aria-label={L('清空搜索', 'Clear search')}
                  onClick={() => {
                    setQuery('');
                    searchInputRef.current?.focus();
                  }}
                >
                  <X size={13} />
                </button>
              )}
              {onRequestFetch && (
                <button
                  type="button"
                  className="mpIconBtn"
                  disabled={loading}
                  title={L('从服务商重新拉取实时模型列表', 'Refresh live models from provider')}
                  aria-label={L('刷新模型列表', 'Refresh models')}
                  onClick={() => onRequestFetch()}
                >
                  {loading ? <Loader2 size={13} className="ordisSpin" /> : <RefreshCw size={13} />}
                </button>
              )}
            </div>
          </div>

          <div ref={listRef} className="mpList">
            {allowClear && !query.trim() && (
              <button
                type="button"
                role="option"
                aria-selected={!trimmedValue}
                className={
                  'mpOption' +
                  (!trimmedValue ? ' is-selected' : '') +
                  (activeIndex === 0 ? ' is-focused' : '')
                }
                onMouseEnter={() => setActiveIndex(0)}
                onClick={() => {
                  onChange('');
                  close(true);
                }}
              >
                <span className="mpOptTitle">
                  {clearOptionLabel ?? L('不单独指定（默认）', 'Default (Unset)')}
                  {!trimmedValue && <Check size={13} />}
                </span>
                <span className="mpOptPrice">—</span>
                <span className="mpOptSub">
                  {clearOptionSubLabel ?? L('留空时自动沿用默认策略', 'Uses default routing')}
                </span>
                <span className="mpOptCtx" />
              </button>
            )}

            {loading && filteredModels.length === 0 ? (
              <div className="mpEmptyState">
                <Loader2 size={15} className="ordisSpin" style={{ verticalAlign: '-3px', marginRight: 6 }} />
                {L('正在从服务商拉取实时可用模型…', 'Fetching live models from provider…')}
              </div>
            ) : filteredModels.length === 0 && !customCandidateId ? (
              <div className="mpEmptyState">
                {models.length === 0
                  ? L(
                      '暂未获取到在线列表，可点右上角刷新，或直接输入模型 ID 按回车使用',
                      'No live list yet—click refresh or type any model ID and press Enter',
                    )
                  : L('未找到匹配的模型，可直接输入完整模型 ID 按回车', 'No matching models—type a custom ID and press Enter')}
              </div>
            ) : (
              filteredModels.map((item, i) => {
                const optionIdx = (allowClear && !query.trim() ? 1 : 0) + i;
                const selected = trimmedValue === item.id;
                const focused = activeIndex === optionIdx;
                const meta = resolveModelPickerMeta(item, presetId);
                const topRight =
                  item.availability === 'busy'
                    ? meta.priceLabel
                      ? `${L('繁忙', 'Busy')} · ${meta.priceLabel}`
                      : L('繁忙', 'Busy')
                    : meta.priceLabel
                      ? item.availability === 'available'
                        ? `● ${meta.priceLabel}`
                        : meta.priceLabel
                      : item.availability === 'available'
                        ? item.latencyMs
                          ? `${item.latencyMs}ms`
                          : L('可用', 'OK')
                        : '';
                const topRightTone =
                  item.availability === 'available'
                    ? ' is-avail'
                    : item.availability === 'busy'
                      ? ' is-busy'
                      : '';
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={
                      'mpOption' +
                      (selected ? ' is-selected' : '') +
                      (focused ? ' is-focused' : '')
                    }
                    onMouseEnter={() => setActiveIndex(optionIdx)}
                    onClick={() => {
                      onChange(item.id);
                      close(true);
                    }}
                  >
                    <span className="mpOptTitle">
                      <span>{meta.title}</span>
                      {selected && <Check size={13} />}
                    </span>
                    <span className={'mpOptPrice' + topRightTone}>{topRight}</span>
                    <span className="mpOptSub">{meta.subtitle}</span>
                    <span className="mpOptCtx">{meta.contextLabel ?? ''}</span>
                  </button>
                );
              })
            )}

            {customCandidateId && (
              <button
                type="button"
                role="option"
                aria-selected={trimmedValue === customCandidateId}
                className={
                  'mpOption mpCustomOption' +
                  (activeIndex === (allowClear && !query.trim() ? 1 : 0) + filteredModels.length
                    ? ' is-focused'
                    : '')
                }
                onMouseEnter={() =>
                  setActiveIndex((allowClear && !query.trim() ? 1 : 0) + filteredModels.length)
                }
                onClick={() => {
                  onChange(customCandidateId);
                  close(true);
                }}
              >
                <span className="mpOptTitle">
                  {L(`使用自定义模型 ID "${customCandidateId}"`, `Use custom ID "${customCandidateId}"`)}
                </span>
                <span className="mpOptPrice">{L('手动指定', 'Custom')}</span>
                <span className="mpOptSub">{`${presetId ?? 'custom'} · ${customCandidateId}`}</span>
                <span className="mpOptCtx">↵</span>
              </button>
            )}
          </div>
        </m.div>
      )}
    </AnimatePresence>
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        disabled={disabled}
        className={
          'mpTrigger' +
          (!selectedMeta && subtleEmpty ? ' is-subtle-empty' : '')
        }
        onClick={handleToggleOpen}
        onKeyDown={e => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            handleToggleOpen();
          }
        }}
      >
        {selectedMeta && !disabled ? (
          <span className="mpTriggerSelected">
            <span className="mpTriggerTitle">{selectedMeta.title}</span>
            <span className="mpTriggerSub">{selectedMeta.subtitle}</span>
          </span>
        ) : (
          <span className="mpTriggerEmpty">{emptyText}</span>
        )}
        <span className="mpTriggerRight">
          {loading ? (
            <Loader2 size={13} className="ordisSpin" />
          ) : (
            <>
              {selectedMeta && !disabled && selectedMeta.contextLabel && (
                <span className="mpTriggerMetaTag">{selectedMeta.contextLabel}</span>
              )}
              <ChevronDown
                size={13}
                className={'mpTriggerCaret' + (open ? ' is-open' : '')}
                aria-hidden="true"
              />
            </>
          )}
        </span>
      </button>
      {typeof document !== 'undefined' ? createPortal(popoverNode, document.body) : null}
    </>
  );
}
