import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, m } from 'motion/react';
import { Keyboard, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { topEscapeTag, useEscapeHandler } from './escapeStack';
import { useFocusTrap } from './useFocusTrap';
import { modalBackdropProps, modalPanelProps, useMotion } from './MotionProvider';

type ShortcutEntry = {
  keys: readonly string[];
  zh: string;
  en: string;
};

type ShortcutGroup = {
  titleZh: string;
  titleEn: string;
  sequence?: boolean;
  items: readonly ShortcutEntry[];
};

const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    titleZh: '全局与搜索',
    titleEn: 'Global & Search',
    items: [
      { keys: ['Ctrl', 'K'], zh: '打开 / 关闭快捷命令面板', en: 'Toggle Command Palette' },
      { keys: ['/'], zh: '聚焦当前页面搜索框', en: 'Focus current page search' },
      { keys: ['Ctrl', 'Shift', 'A'], zh: '打开 / 返回 Ordis 工作台', en: 'Toggle Ordis Workspace' },
      { keys: ['Ctrl', ','], zh: '打开应用设置', en: 'Open Settings' },
      { keys: ['?'], zh: '显示快捷键一览', en: 'Show keyboard shortcuts' },
      { keys: ['Esc'], zh: '逐层关闭当前弹窗或浮层', en: 'Close topmost dialog or popover' },
    ],
  },
  {
    titleZh: '工作区与历史导航',
    titleEn: 'Workspace & History',
    items: [
      { keys: ['Alt', '←'], zh: '后退至上一页面（支持鼠标侧键）', en: 'Navigate back (or Mouse Back)' },
      { keys: ['Alt', '→'], zh: '前进至下一页面（支持鼠标侧键）', en: 'Navigate forward (or Mouse Forward)' },
      { keys: ['Ctrl', 'B'], zh: '折叠 / 展开左侧导航栏', en: 'Toggle left navigation rail' },
      { keys: ['Ctrl', 'Shift', 'B'], zh: '折叠 / 展开右侧世界事件栏', en: 'Toggle right World Rail' },
      { keys: ['Ctrl', '+ / − / 0'], zh: '缩放界面 / 重置 100%', en: 'Zoom interface / Reset 100%' },
    ],
  },
  {
    titleZh: '快速跳转（先按 G，再按字母）',
    titleEn: 'Go-To Chords (Press G, then key)',
    sequence: true,
    items: [
      { keys: ['G', 'F'], zh: '铸造厂', en: 'Foundry' },
      { keys: ['G', 'M'], zh: '精通助手', en: 'Mastery Helper' },
      { keys: ['G', 'I'], zh: '库存', en: 'Inventory' },
      { keys: ['G', 'R'], zh: '遗物规划', en: 'Relic Planner' },
      { keys: ['G', 'S'], zh: '资源与源力石', en: 'Resources & Shards' },
      { keys: ['G', 'T'], zh: 'Warframe Market 订单', en: 'Warframe Market' },
      { keys: ['G', 'V'], zh: '紫卡工作台', en: 'Riven Market' },
      { keys: ['G', 'A'], zh: '仲裁排期', en: 'Arbitrations' },
      { keys: ['G', 'B'], zh: '赏金看板', en: 'Bounties' },
      { keys: ['G', 'D'], zh: '日常与周常总览', en: 'Daily & Weekly Routine' },
      { keys: ['G', 'P'], zh: 'MOD 与配卡规划', en: 'Mod & Loadout Planner' },
      { keys: ['G', 'O'], zh: 'Ordis 中枢工作台', en: 'Ordis Workspace' },
    ],
  },
  {
    titleZh: '命令面板范围前缀',
    titleEn: 'Command Palette Scope Prefixes',
    items: [
      { keys: ['>'], zh: '仅筛选快捷操作', en: 'Filter actions only' },
      { keys: ['@'], zh: '仅搜索战甲 / 武器 / MOD / 物品', en: 'Search items, gear & mods only' },
      { keys: ['#'], zh: '搜索待办目标与快捷视图', en: 'Search todos & active trackers' },
      { keys: ['?'], zh: '直达设置分区', en: 'Jump to Settings tabs' },
    ],
  },
];

export default function ShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { i18n } = useTranslation();
  const en = i18n.language.startsWith('en');
  const L = (zh: string, english: string) => (en ? english : zh);
  const motion = useMotion(); const { reduced } = motion;
  const dialogRef = useRef<HTMLElement>(null);

  useEscapeHandler(open, onClose, 'shortcuts-modal');
  useFocusTrap(open, dialogRef, { autoFocus: true, restoreFocus: true });

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== '?' || topEscapeTag() !== 'shortcuts-modal') return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <m.div
          key="shortcuts-modal-shade"
          className="shortcutsModalShade"
          {...modalBackdropProps(motion)}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <m.section
            ref={dialogRef}
            className="shortcutsModalDialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-modal-title"
            tabIndex={-1}
            {...modalPanelProps(motion)}
          >
            <header className="shortcutsModalHeader">
              <div className="shortcutsModalTitle">
                <Keyboard size={18} aria-hidden="true" />
                <h2 id="shortcuts-modal-title">{L('键盘快捷键', 'Keyboard Shortcuts')}</h2>
              </div>
              <button
                type="button"
                className="shortcutsModalClose"
                aria-label={L('关闭快捷键说明', 'Close keyboard shortcuts')}
                onClick={onClose}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </header>

            <div className="shortcutsModalBody">
              {SHORTCUT_GROUPS.map((group) => (
                <section key={group.titleEn} className="shortcutsGroup">
                  <h3>{en ? group.titleEn : group.titleZh}</h3>
                  <div className="shortcutsList">
                    {group.items.map((item) => (
                      <div key={item.en} className="shortcutsRow">
                        <span>{en ? item.en : item.zh}</span>
                        <span className="shortcutsKeys">
                          {item.keys.map((key, idx) => (
                            <span key={`${key}-${idx}`} className="shortcutsKeySeq">
                              {idx > 0 && <em className="shortcutsKeySep">{group.sequence ? L('再按', 'then') : '+'}</em>}
                              <kbd>{key}</kbd>
                            </span>
                          ))}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </m.section>
        </m.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
