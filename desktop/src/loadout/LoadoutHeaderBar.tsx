import {
  Camera,
  Check,
  ChevronDown,
  Copy,
  Download,
  GitCompare,
  Redo2,
  RotateCcw,
  Undo2,
} from 'lucide-react';
import { useState } from 'react';
import Artwork from '../Artwork.tsx';
import { MotionNumber, TabPill } from '../MotionProvider.tsx';
import type { ResolvedBuildLoadout } from '../assistant/loadoutModel.ts';
import type { LoadoutEditMode } from './LoadoutModCanvas.tsx';

export type LoadoutHeaderBarProps = {
  resolved: ResolvedBuildLoadout;
  title: string;
  dirty: boolean;
  saving: boolean;
  copiedCode: boolean;
  savedCount: number;
  hasCatalystOrReactor: boolean;
  editMode: LoadoutEditMode;
  inventoryOpen: boolean;
  en: boolean;
  onTitleChange: (title: string) => void;
  onOpenSavedDrawer: () => void;
  onOpenEquipmentModal: () => void;
  onSave: () => void;
  onOpenImportModal: () => void;
  onCopyShareCode: () => void;
  onAskOrdisOptimize: () => void;
  onToggleInventory: () => void;
  onToggleCatalystOrReactor: () => void;
  onChangeEditMode: (mode: LoadoutEditMode) => void;
  onAutoForma: () => void;
  onResetBuild: (clearPolarities: boolean) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onOpenCompareModal?: () => void;
  onExportPng?: () => void;
};

export default function LoadoutHeaderBar({
  resolved,
  title,
  dirty,
  saving,
  copiedCode,
  savedCount,
  hasCatalystOrReactor,
  editMode,
  inventoryOpen,
  en,
  onTitleChange,
  onOpenSavedDrawer,
  onOpenEquipmentModal,
  onSave,
  onOpenImportModal,
  onCopyShareCode,
  onAskOrdisOptimize,
  onToggleInventory,
  onToggleCatalystOrReactor,
  onChangeEditMode,
  onAutoForma,
  onResetBuild,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onOpenCompareModal,
  onExportPng,
}: LoadoutHeaderBarProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const [confirmReset, setConfirmReset] = useState(false);

  const equipDisplay = en
    ? resolved.equipment.name
    : resolved.equipment.zh || resolved.equipment.name;
  const isReactor =
    resolved.templateId === 'warframe' ||
    resolved.templateId === 'companion' ||
    (resolved.equipment.category ?? '').toLowerCase() === 'archwing';
  const potatoLabel = isReactor
    ? L('反应堆 ×2', 'Reactor 2×')
    : L('催化剂 ×2', 'Catalyst 2×');

  const missingTradable = resolved.summary.missingTradableCount;
  const underleveled = resolved.summary.underleveledCount;
  const missingUntradable = resolved.summary.missingUntradableCount;
  const allReady =
    resolved.inventoryKnown &&
    resolved.summary.totalEquipped > 0 &&
    missingTradable === 0 &&
    underleveled === 0 &&
    missingUntradable === 0;
  const hasGaps =
    resolved.inventoryKnown && (missingTradable > 0 || underleveled > 0 || missingUntradable > 0);

  const telemetryText = (() => {
    if (!resolved.inventoryKnown) return L('库存核对', 'Inventory');
    if (allReady) return L('已齐 ✓', 'Ready ✓');
    if (missingTradable > 0) {
      const plat = resolved.summary.estimatedMissingPlatinum;
      return plat > 0
        ? L(`补齐 · 缺${missingTradable} · ~${plat}p`, `Acquire · ${missingTradable} Miss · ~${plat}p`)
        : L(`补齐 · 缺${missingTradable}`, `Acquire · ${missingTradable} Miss`);
    }
    if (underleveled > 0) {
      return L(`补齐 · 升${underleveled}`, `Acquire · ${underleveled} Up`);
    }
    if (missingUntradable > 0) {
      return L(`补齐 · 刷${missingUntradable}`, `Acquire · ${missingUntradable} Farm`);
    }
    return L('库存补齐', 'Acquire');
  })();

  const modeHint =
    editMode === 'forma'
      ? L('点击槽位极化 · Esc 返回', 'Click slot to polarize · Esc to exit')
      : editMode === 'swap'
        ? L('依次点击两个槽位交换极性 · Esc 返回', 'Click two slots to swap polarities · Esc')
        : null;

  return (
    <header className="mlbHeader">
      <div className="mlbHeaderRow">
        <div className="mlbHeaderGroup is-grow">
          <button
            type="button"
            className="mlbBtn"
            onClick={onOpenSavedDrawer}
            aria-label={L('打开我的配卡库', 'Open Saved Builds')}
          >
            <img className="mlbAssetIcon" src="/reference/ui/mods.png" alt="" />
            <span>{L('配卡库', 'Builds')}</span>
            <span className="mlbCountBadge">{savedCount}</span>
          </button>

          <button
            type="button"
            className="mlbEquipTrigger"
            onClick={onOpenEquipmentModal}
            title={L('切换装备', 'Change equipment')}
          >
            {(resolved.equipment.image || resolved.equipment.imageUrl) && (
              <Artwork
                item={resolved.equipment}
                className="mlbEquipTriggerArt"
                draggable={false}
              />
            )}
            <span className="mlbEquipTriggerName">{equipDisplay}</span>
            <ChevronDown size={13} />
          </button>

          <div className="mlbTitleWrap">
            <input
              type="text"
              className="mlbTitleInput"
              value={title}
              onChange={e => onTitleChange(e.target.value)}
              placeholder={L('配卡名称', 'Build title')}
              aria-label={L('配卡标题', 'Build title')}
            />
            {dirty && <span className="mlbDirtyPill">{L('未保存', 'Unsaved')}</span>}
          </div>
        </div>

        <div className="mlbHeaderGroup">
          <button
            type="button"
            className="mlbBtn is-primary"
            disabled={saving}
            onClick={onSave}
            title={L('保存配卡 (Ctrl+S)', 'Save build (Ctrl+S)')}
          >
            <img className="mlbAssetIcon" src="/reference/ui/tick.png" alt="" />
            <span>{saving ? L('保存中…', 'Saving…') : L('保存', 'Save')}</span>
          </button>

          <button type="button" className="mlbBtn" onClick={onOpenImportModal}>
            <Download size={13} />
            <span>{L('导入', 'Import')}</span>
          </button>

          <button type="button" className="mlbBtn" onClick={onCopyShareCode}>
            {copiedCode ? <Check size={13} /> : <Copy size={13} />}
            <span>{copiedCode ? L('已复制', 'Copied') : L('分享码', 'Share')}</span>
          </button>

          {onExportPng && (
            <button
              type="button"
              className="mlbBtn"
              onClick={onExportPng}
              title={L('导出配卡长图 (PNG)', 'Export build snapshot (PNG)')}
            >
              <Camera size={13} />
              <span>PNG</span>
            </button>
          )}

          {onOpenCompareModal && (
            <button
              type="button"
              className="mlbBtn"
              onClick={onOpenCompareModal}
              title={L('与已保存配卡 A/B 对比', 'Compare against a saved build')}
            >
              <GitCompare size={13} />
              <span>{L('对比', 'Compare')}</span>
            </button>
          )}

          <button type="button" className="mlbBtn is-accent" onClick={onAskOrdisOptimize}>
            <img className="mlbAssetIcon" src="/reference/ui/prime.png" alt="" />
            <span>{L('Ordis 优化', 'Ask Ordis')}</span>
          </button>

          <button
            type="button"
            className={`mlbTelemetryPill ${inventoryOpen ? 'is-open' : ''} ${allReady ? 'is-ready' : hasGaps ? 'is-warn' : ''}`}
            aria-expanded={inventoryOpen}
            onClick={onToggleInventory}
          >
            <img className="mlbAssetIcon" src="/reference/ui/misc.png" alt="" />
            <span>{telemetryText}</span>
          </button>
        </div>
      </div>

      <div className="mlbHeaderRow is-toolbar">
        <div className="mlbHeaderGroup">
          <button
            type="button"
            role="switch"
            aria-checked={hasCatalystOrReactor}
            className={`mlbTogglePill ${hasCatalystOrReactor ? 'is-active' : ''}`}
            onClick={onToggleCatalystOrReactor}
          >
            <span className="mlbToggleTrack" aria-hidden="true">
              <span className="mlbToggleThumb" />
            </span>
            <span>{potatoLabel}</span>
          </button>

          <div
            className="mlbModeGroup"
            role="radiogroup"
            aria-label={L('编辑模式', 'Builder mode')}
          >
            {(
              [
                { id: 'build', iconSrc: '/reference/ui/wrench.png', zh: '装配', en: 'Build' },
                { id: 'forma', iconSrc: '/reference/ui/Modular.png', zh: '极化', en: 'Forma' },
                { id: 'swap', iconSrc: '/reference/ui/repeat.png', zh: '交换极性', en: 'Swap' },
              ] as const
            ).map(mode => {
              const active = editMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`mlbModeBtn motionTabBtn ${active ? 'is-active' : ''}`}
                  onClick={() => onChangeEditMode(mode.id)}
                >
                  {active && <TabPill layoutId="mlb-edit-mode" />}
                  <img className="mlbAssetIcon is-xs" src={mode.iconSrc} alt="" />
                  <span className="motionTabLabel">{en ? mode.en : mode.zh}</span>
                </button>
              );
            })}
          </div>

          {onUndo && onRedo && (
            <div className="mlbHeaderGroup">
              <button
                type="button"
                className="mlbBtn is-compact is-ghost"
                disabled={!canUndo}
                onClick={onUndo}
                title={L('撤销 (Ctrl+Z)', 'Undo (Ctrl+Z)')}
                aria-label={L('撤销', 'Undo')}
              >
                <Undo2 size={12} />
              </button>
              <button
                type="button"
                className="mlbBtn is-compact is-ghost"
                disabled={!canRedo}
                onClick={onRedo}
                title={L('重做 (Ctrl+Y)', 'Redo (Ctrl+Y)')}
                aria-label={L('重做', 'Redo')}
              >
                <Redo2 size={12} />
              </button>
            </div>
          )}

          <button
            type="button"
            className="mlbBtn is-compact"
            title={L('按已装 MOD 极性一键匹配槽位极化', 'Auto-match slot polarities to equipped Mods')}
            onClick={onAutoForma}
          >
            <img className="mlbAssetIcon is-xs" src="/reference/ui/build.png" alt="" />
            <span>{L('一键极化', 'Auto-Forma')}</span>
          </button>

          {confirmReset ? (
            <>
              <button
                type="button"
                className="mlbBtn is-compact is-danger"
                onClick={() => {
                  onResetBuild(false);
                  setConfirmReset(false);
                }}
              >
                <span>{L('清空卡片', 'Clear Mods')}</span>
              </button>
              <button
                type="button"
                className="mlbBtn is-compact is-danger"
                onClick={() => {
                  onResetBuild(true);
                  setConfirmReset(false);
                }}
              >
                <span>{L('含极性重置', 'Reset All')}</span>
              </button>
              <button
                type="button"
                className="mlbBtn is-compact is-ghost"
                onClick={() => setConfirmReset(false)}
              >
                <span>{L('取消', 'Cancel')}</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              className="mlbBtn is-compact is-ghost"
              onClick={() => setConfirmReset(true)}
            >
              <RotateCcw size={12} />
              <span>{L('重置', 'Reset')}</span>
            </button>
          )}
        </div>

        <div className="mlbHeaderGroup">
          {modeHint && <span className="mlbModeHint">{modeHint}</span>}
          <span className="mlbFormaChip">
            ~<MotionNumber value={resolved.estimatedFormaCount} /> Forma
          </span>
        </div>
      </div>
    </header>
  );
}
