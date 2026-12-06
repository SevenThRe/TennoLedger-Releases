import { X } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { MOTION_DURATIONS, MOTION_EASE, MOTION_SPRINGS } from '../motionModel.ts';
import { MotionNumber, useMotion } from '../MotionProvider.tsx';
import { useEscapeHandler } from '../escapeStack.ts';
import { useFocusTrap } from '../useFocusTrap.ts';
import type {
  MissingPurchaseItemPlan,
  ResolvedBuildLoadout,
} from '../assistant/loadoutModel.ts';
import MissingPurchaseCard from '../assistant/ui/MissingPurchaseCard.tsx';

export type LoadoutInventoryDockProps = {
  resolved: ResolvedBuildLoadout;
  en: boolean;
  mode: 'inline' | 'drawer';
  open: boolean;
  purchasePlans: MissingPurchaseItemPlan[] | null;
  purchaseGen: number;
  purchaseBusy: boolean;
  canFavorite: boolean;
  onClose: () => void;
  onStartMissingPurchase: () => void;
  onAddUnderleveledFavorites: () => void;
};

export default function LoadoutInventoryDock({
  resolved,
  en,
  mode,
  open,
  purchasePlans,
  purchaseGen,
  purchaseBusy,
  canFavorite,
  onClose,
  onStartMissingPurchase,
  onAddUnderleveledFavorites,
}: LoadoutInventoryDockProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const drawerRef = useRef<HTMLDivElement>(null);

  const drawerActive = mode === 'drawer' && open;
  useFocusTrap(drawerActive, drawerRef, { autoFocus: false, restoreFocus: true });
  useEscapeHandler(drawerActive, () => {
    onClose();
    return true;
  });

  const equipDisplay = en
    ? resolved.equipment.name
    : resolved.equipment.zh || resolved.equipment.name;
  const missingUntradable = resolved.slots.filter(s => s.status === 'missing_untradable');
  const { summary } = resolved;

  const content = (
    <>
      <div className="mlbDockHead">
        <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <img className="mlbAssetIcon" src="/reference/ui/misc.png" alt="" />
          <span>{L('库存核对与补齐', 'Inventory & Acquire')}</span>
        </h3>
        <button
          type="button"
          className="mlbIconBtn"
          aria-label={L('收起库存面板', 'Close inventory panel')}
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>

      <div className="mlbDockScroll">
        <div className="mlbKpiGrid">
          <div className="mlbKpiCard is-mint">
            <span>{L('已达标', 'Ready')}</span>
            <strong>
              <MotionNumber value={summary.ownedReadyCount} />
            </strong>
          </div>
          <div className="mlbKpiCard is-gold">
            <span>{L('未满级', 'Upgrade')}</span>
            <strong>
              <MotionNumber value={summary.underleveledCount} />
            </strong>
          </div>
          <div className="mlbKpiCard is-danger">
            <span>{L('缺失可购', 'Buyable')}</span>
            <strong>
              <MotionNumber value={summary.missingTradableCount} />
            </strong>
          </div>
          <div className="mlbKpiCard is-muted">
            <span>{L('不可交易', 'Farm')}</span>
            <strong>
              <MotionNumber value={summary.missingUntradableCount} />
            </strong>
          </div>
        </div>

        {(summary.totalEndoNeeded > 0 || summary.missingTradableCount > 0) && (
          <div className="mlbCostCard">
            {summary.totalEndoNeeded > 0 && (
              <>
                <div className="mlbCostRow">
                  <span>{L('升满需 Endo', 'Upgrade Endo')}</span>
                  <strong>
                    <MotionNumber value={summary.totalEndoNeeded} suffix=" Endo" />
                  </strong>
                </div>
                <div className="mlbCostRow">
                  <span>{L('升满需星币', 'Upgrade Credits')}</span>
                  <strong>
                    <MotionNumber
                      value={summary.totalCreditsNeeded}
                      suffix={L(' 星币', ' Cr')}
                    />
                  </strong>
                </div>
              </>
            )}

            {summary.missingTradableCount > 0 && (
              <div className="mlbCostRow">
                <span>{L('缺卡估价', 'Est. Market Cost')}</span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <strong>
                    ~<MotionNumber value={summary.estimatedMissingPlatinum} suffix="p" />
                  </strong>
                  {summary.platinumSufficient !== null && (
                    <span
                      className={`mlbPlatBadge ${summary.platinumSufficient ? 'is-ok' : 'is-short'}`}
                    >
                      {summary.platinumSufficient
                        ? L('白金充足', 'Covered')
                        : L('白金不足', 'Short')}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="mlbActionStack">
          {summary.missingTradableCount > 0 && (
            <button
              type="button"
              className="mlbBtn is-gold is-full"
              disabled={purchaseBusy}
              onClick={onStartMissingPurchase}
            >
              <img className="mlbAssetIcon" src="/reference/ui/wfMarketIcon.png" alt="" />
              <span>
                {purchaseBusy
                  ? L('正在查询 WM 实时最低价…', 'Fetching live WFM sellers…')
                  : L(
                      `一键查缺卡最低价 (${summary.missingTradableCount})`,
                      `Live WFM Check (${summary.missingTradableCount})`,
                    )}
              </span>
            </button>
          )}

          {summary.underleveledCount > 0 && canFavorite && (
            <button
              type="button"
              className="mlbBtn is-full"
              onClick={onAddUnderleveledFavorites}
            >
              <img className="mlbAssetIcon" src="/reference/ui/star2.png" alt="" />
              <span>
                {L(
                  `未满级加入升级计划 (${summary.underleveledCount})`,
                  `Add to Upgrade Plan (${summary.underleveledCount})`,
                )}
              </span>
            </button>
          )}
        </div>

        {!resolved.inventoryKnown && (
          <div className="mlbEmptyState">
            {L(
              '待同步游戏库存。同步后将自动核对已达标、未满级升满成本与缺卡实时最低价。',
              'Sync game inventory to check ownership, upgrade deficits, and live WFM prices.',
            )}
          </div>
        )}

        {resolved.inventoryKnown && summary.totalEquipped === 0 && (
          <div className="mlbEmptyState">
            {L(
              '在下方卡片库点击或拖拽 MOD 到槽位中，右侧会自动核对你的实时库存与缺口。',
              'Click or drag Mods from the tray below into slots to reconcile your live inventory and upgrade costs.',
            )}
          </div>
        )}

        {resolved.inventoryKnown &&
          summary.totalEquipped > 0 &&
          summary.missingTradableCount === 0 &&
          summary.underleveledCount === 0 &&
          summary.missingUntradableCount === 0 && (
            <div className="mlbNoticeBanner">
              {L('当前配卡所有卡片均已拥有且达到目标等级。', 'All equipped cards are owned at target rank.')}
            </div>
          )}

        {missingUntradable.length > 0 && (
          <div className="mlbFarmBox">
            <strong>{L('不可交易缺卡（仅刷取/声望）', 'Untradable Missing (Farm / Standing)')}</strong>
            <ul>
              {missingUntradable.map(s => (
                <li key={s.slotIndex}>
                  <span>{en ? s.name : s.zh || s.name}</span>
                  {s.dropHint && <small>{s.dropHint}</small>}
                </li>
              ))}
            </ul>
          </div>
        )}

        <AnimatePresence initial={false}>
          {purchasePlans && (
            <m.div
              key="mlb-purchase-queue"
              className="mlbPurchaseWrap"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{
                duration: reduced ? MOTION_DURATIONS.t1Fade : MOTION_DURATIONS.t2Enter,
                ease: MOTION_EASE.outExpo,
              }}
            >
              <MissingPurchaseCard
                key={`mlb-purchase-${purchaseGen}`}
                title={L(`${equipDisplay} · 缺卡采购队列`, `${equipDisplay} · Purchase Queue`)}
                initialItems={purchasePlans}
                initialPlayerPlatinum={summary.playerPlatinum}
                en={en}
              />
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </>
  );

  if (mode === 'inline') {
    if (!open) return null;
    return (
      <div
        className="mlbInventoryDock"
        role="region"
        aria-label={L('库存核对与补齐', 'Inventory & Acquire')}
      >
        {content}
      </div>
    );
  }

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="mlbPortalRoot">
      <AnimatePresence>
        {open && (
          <m.div
            key="mlb-inv-drawer-backdrop"
            className="mlbDrawerBackdrop is-right"
            role="dialog"
            aria-modal="true"
            aria-label={L('库存核对与补齐', 'Inventory & Acquire')}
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
              className="mlbDrawer is-right"
              initial={reduced ? { opacity: 0 } : { opacity: 0, x: 28 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, x: 24 }}
              transition={reduced ? { duration: MOTION_DURATIONS.t1Fade } : MOTION_SPRINGS.panel}
            >
              {content}
            </m.div>
          </m.div>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}
