import { m } from 'motion/react';
import type { RefObject } from 'react';
import { MOTION_DURATIONS, MOTION_EASE } from '../motionModel';
import OrdisAvatar from '../OrdisAvatar';
import {
  getCompanionPetSpec,
  getCompanionShowcaseActions,
  type CompanionPetDescriptor,
  type CompanionShowcaseActionId,
} from '../companionPetRegistryModel';
import type { OrdisQuickAskShortcut } from '../ordisFloatModel';
import {
  ORDIS_PET_SIZE_PRESETS,
  type OrdisAppearance,
  type OrdisMood,
  type OrdisPosition,
} from '../ordisModel';
import './ordisCompanionIcons.css';

export type OrdisContextMenuProps = {
  en: boolean;
  reduced: boolean;
  menuRef: RefObject<HTMLDivElement | null>;
  resolvedMenuPos: OrdisPosition | null;
  mood: OrdisMood;
  ordisAppearance: OrdisAppearance;
  nextCompanionSpec: CompanionPetDescriptor;
  quickAskShortcut: OrdisQuickAskShortcut;
  hudOpen: boolean;
  petSize: number;
  onCloseMenu: () => void;
  onOpenQuickAsk: () => void;
  onExpandFullOrdis: () => void;
  onOpenAssistant: (tab: 'routine' | 'todo') => void;
  onToggleHud: () => void;
  onSpeakIdleChatter: () => void;
  performShowcaseAction: (actionId: CompanionShowcaseActionId) => void;
  onTriggerPokeGlitch: () => void;
  onSelectPetSize: (preset: number) => void;
  onToggleAppearance: () => void;
  onResetPosition: () => void;
  onHideOrdis: () => void;
};

export function OrdisContextMenu(props: OrdisContextMenuProps) {
  const {
    en,
    reduced,
    menuRef,
    resolvedMenuPos,
    mood,
    ordisAppearance,
    nextCompanionSpec,
    quickAskShortcut,
    hudOpen,
    petSize,
    onCloseMenu,
    onOpenQuickAsk,
    onExpandFullOrdis,
    onOpenAssistant,
    onToggleHud,
    onSpeakIdleChatter,
    performShowcaseAction,
    onTriggerPokeGlitch,
    onSelectPetSize,
    onToggleAppearance,
    onResetPosition,
    onHideOrdis,
  } = props;

  const L = (zh: string, english: string) => (en ? english : zh);
  const activePetSpec = getCompanionPetSpec(ordisAppearance);
  const activeShowcaseActions = getCompanionShowcaseActions(ordisAppearance);

  return (
    <m.div
      key="ordis-context-menu"
      ref={menuRef}
      className="ordisMenu"
      role="menu"
      aria-label={L('奥迪斯快捷菜单', 'Ordis quick actions')}
      style={
        resolvedMenuPos
          ? {
              left: resolvedMenuPos.x,
              top: resolvedMenuPos.y,
              maxHeight: `calc(100vh - ${Math.max(8, Math.round(resolvedMenuPos.y) + 8)}px)`,
            }
          : undefined
      }
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98, y: -3 }}
      transition={
        reduced
          ? { duration: MOTION_DURATIONS.t1Fade, ease: 'easeOut' }
          : { duration: 0.15, ease: MOTION_EASE.outExpo }
      }
    >
      <div className="ordisMenuHeader">
        <OrdisAvatar size={20} mood={mood} appearance={ordisAppearance} reduced={true} />
        <span>{L(activePetSpec.menuTitleZh, activePetSpec.menuTitleEn)}</span>
      </div>

      <button
        type="button"
        role="menuitem"
        className="ordisMenuItem"
        onClick={() => {
          onCloseMenu();
          onOpenQuickAsk();
        }}
      >
        <img src="/reference/ui/companion.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
        <span>{L('桌面对话', 'Chat with Ordis')}</span>
        {quickAskShortcut !== 'off' && (
          <span className="ordisMenuShortcut">
            {quickAskShortcut === 'double_shift'
              ? '2×Shift'
              : quickAskShortcut === 'alt_space'
                ? 'Alt+Space'
                : 'Ctrl+Shift+Space'}
          </span>
        )}
      </button>

      <button
        type="button"
        role="menuitem"
        className="ordisMenuItem"
        onClick={() => {
          onCloseMenu();
          onExpandFullOrdis();
        }}
      >
        <img src="/reference/ui/expand.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
        <span>{L('打开完整工作台', 'Open Full Workspace')}</span>
        <span className="ordisMenuShortcut">Ctrl+Shift+A</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="ordisMenuItem"
        onClick={() => {
          onCloseMenu();
          onOpenAssistant('routine');
        }}
      >
        <img src="/reference/ui/time.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
        <span>{L('日常与周常推荐', 'Daily & Weekly Routine')}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="ordisMenuItem"
        onClick={() => {
          onCloseMenu();
          onOpenAssistant('todo');
        }}
      >
        <img src="/reference/ui/ordering.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
        <span>{L('目标清单', 'Todo List')}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="ordisMenuItem"
        onClick={onToggleHud}
      >
        <img src="/reference/ui/eye.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
        <span>
          {hudOpen
            ? L('隐藏置顶 Todo 浮窗', 'Hide Pinned Todo HUD')
            : L('置顶 Todo 浮窗', 'Show Pinned Todo HUD')}
        </span>
        <span className="ordisMenuShortcut">Alt+Shift+T</span>
      </button>

      <div className="ordisMenuDivider" role="separator" />

      <button
        type="button"
        role="menuitem"
        className="ordisMenuItem"
        onClick={() => {
          onCloseMenu();
          onSpeakIdleChatter();
        }}
      >
        <img src="/reference/ui/notification.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
        <span>{L('随机唠一句 / 讲个冷笑话', 'Say something random')}</span>
      </button>

      <div
        className="ordisMenuActionSection"
        role="group"
        aria-label={L('互动演出', 'Perform Action')}
      >
        <div className="ordisMenuActionHead">
          <img src="/reference/ui/platinum.png" alt="" className="ordisUiIcon is-sm" aria-hidden="true" />
          <span>{L('互动演出', 'Perform')}</span>
        </div>
        <div className="ordisMenuActionGrid">
          {activeShowcaseActions.map(act => (
            <button
              key={act.id}
              type="button"
              role="menuitem"
              disabled={reduced}
              className="ordisMenuActionChip"
              title={
                reduced
                  ? L('减少动效已开启，演出动作已停用', 'Disabled while Reduce Motion is active')
                  : en
                    ? act.titleEn
                    : act.titleZh
              }
              onClick={() => {
                onCloseMenu();
                performShowcaseAction(act.id);
              }}
            >
              {en ? act.shortEn : act.shortZh}
            </button>
          ))}
        </div>
      </div>

      <button
        type="button"
        role="menuitem"
        className="ordisMenuItem"
        onClick={() => {
          onCloseMenu();
          onTriggerPokeGlitch();
        }}
      >
        <img src="/reference/ui/star2.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
        <span>{L(activePetSpec.pokeLabelZh, activePetSpec.pokeLabelEn)}</span>
      </button>

      <div className="ordisMenuSizeRow" role="group" aria-label={L('悬浮尺寸', 'Companion size')}>
        <span>{L('尺寸', 'Size')}</span>
        <div className="ordisMenuSizeChips">
          {ORDIS_PET_SIZE_PRESETS.map(preset => {
            const active = petSize === preset;
            const shortLabel =
              preset === 76 ? 'S' : preset === 104 ? 'M' : preset === 132 ? 'L' : 'XL';
            return (
              <button
                key={preset}
                type="button"
                className={'ordisMenuSizeChip' + (active ? ' is-active' : '')}
                onClick={() => onSelectPetSize(preset)}
              >
                {shortLabel}
              </button>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        role="menuitem"
        className="ordisMenuItem"
        onClick={onToggleAppearance}
      >
        <img src="/reference/ui/repeat.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
        <span>
          {L(
            `切换外观：${nextCompanionSpec.shortTitleZh}`,
            `Switch to ${nextCompanionSpec.shortTitleEn}`,
          )}
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="ordisMenuItem"
        onClick={onResetPosition}
      >
        <img src="/reference/ui/wrench.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
        <span>{L('复位位置', 'Reset Position')}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        className="ordisMenuItem is-muted"
        onClick={onHideOrdis}
      >
        <img src="/reference/ui/eyeLine.png" alt="" className="ordisUiIcon is-md" aria-hidden="true" />
        <span>{L('隐藏悬浮 Ordis', 'Hide Floating Ordis')}</span>
      </button>
    </m.div>
  );
}
