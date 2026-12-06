import { useMemo, useState } from 'react';
import { native } from './api';
import type { AssistantMarketPlanCard } from './assistantConfigModel';
import {
  WFM_PLATINUM_MAX,
  WFM_PLATINUM_MIN,
  WFM_QUANTITY_MAX,
  WFM_QUANTITY_MIN,
  type MarketOrderExecutionReceipt,
  type MarketOrderPlannedOp,
  type MarketOrderWarning,
  type MarketPlanOpOverride,
} from './assistantMarketModel';
import { executeMarketOrderPlan } from './assistantMarketRuntime';
import { marketLoginEvent } from './marketLoginNavigation';
import { marketSubtypeLabel } from './marketSpecial';

type PlanPhase = 'idle' | 'executing' | 'completed' | 'cancelled';

function getOpBadge(
  op: MarketOrderPlannedOp,
  effectiveVisible: boolean | undefined,
  en: boolean,
): { label: string; tone: 'gold' | 'accent' | 'mint' | 'crimson' | 'slate' } {
  if (op.kind === 'create') {
    return op.orderType === 'buy'
      ? { label: en ? 'BUY' : '收购 BUY', tone: 'accent' }
      : { label: en ? 'SELL' : '上架 SELL', tone: 'gold' };
  }
  if (op.kind === 'delete') {
    return { label: en ? 'DELETE' : '下架 DELETE', tone: 'crimson' };
  }
  if (op.kind === 'close') {
    return { label: en ? 'CLOSE' : '成交 CLOSE', tone: 'mint' };
  }
  if (op.kind === 'set_all_visibility') {
    return effectiveVisible
      ? { label: en ? 'SHOW ALL' : '全部上架', tone: 'mint' }
      : { label: en ? 'HIDE ALL' : '全部隐藏', tone: 'slate' };
  }
  // update
  const priceChanged = op.platinum !== op.previousPlatinum;
  const qtyChanged = op.quantity !== op.previousQuantity;
  const visChanged = effectiveVisible !== undefined && effectiveVisible !== op.previousVisible;
  if (!priceChanged && !qtyChanged && visChanged) {
    return effectiveVisible
      ? { label: en ? 'SHOW' : '显示 SHOW', tone: 'mint' }
      : { label: en ? 'HIDE' : '隐藏 HIDE', tone: 'slate' };
  }
  return { label: en ? 'EDIT' : '改价/修改 EDIT', tone: 'gold' };
}

function computeLiveWarnings(
  op: MarketOrderPlannedOp,
  override: MarketPlanOpOverride | undefined,
): MarketOrderWarning[] {
  if (!override) return op.warnings;
  const baseWarnings = op.warnings.filter(
    w =>
      w.code !== 'price_far_below_market' &&
      w.code !== 'exceeds_owned_stock' &&
      w.code !== 'no_effective_change',
  );
  const next: MarketOrderWarning[] = [...baseWarnings];
  const platinum = override.platinum ?? op.platinum;
  const quantity = override.quantity ?? op.quantity;
  const visible = override.visible ?? op.visible;

  if (
    op.kind === 'update' &&
    platinum === op.previousPlatinum &&
    quantity === op.previousQuantity &&
    visible === op.previousVisible
  ) {
    next.push({
      severity: 'warn',
      code: 'no_effective_change',
      messageZh: '未检测到实际变更（价格、数量与显隐均与当前订单一致）',
      messageEn: 'No effective change detected (price, quantity, and visibility are unchanged)',
    });
  }

  if ((op.kind === 'create' || op.kind === 'update') && op.orderType === 'sell') {
    const perTrade =
      Number.isInteger(op.perTrade) && (op.perTrade ?? 1) > 0 ? (op.perTrade ?? 1) : 1;
    const effectiveLowest =
      op.marketLowestSell != null ? op.marketLowestSell * perTrade : null;
    if (
      typeof platinum === 'number' &&
      effectiveLowest != null &&
      effectiveLowest > 0 &&
      (platinum < effectiveLowest * 0.7 || (effectiveLowest >= 30 && platinum < 10))
    ) {
      const pct = Math.round((1 - platinum / effectiveLowest) * 100);
      const displayLowest = Number(effectiveLowest.toFixed(2));
      next.push({
        severity: 'danger',
        code: 'price_far_below_market',
        messageZh: `挂牌价 ${platinum}p 明显低于当前游戏内最低卖价 ${displayLowest}p（低约 ${pct}%，可能亏白金），请仔细核对`,
        messageEn: `Listed price ${platinum}p is ~${pct}% below the live in-game lowest sell (${displayLowest}p) — double-check to avoid losing Platinum`,
      });
    }
    if (
      typeof quantity === 'number' &&
      op.ownedCount != null &&
      quantity > op.ownedCount
    ) {
      next.push({
        severity: 'warn',
        code: 'exceeds_owned_stock',
        messageZh: `挂牌数量（${quantity}）超过当前同步库存（${op.ownedCount}）`,
        messageEn: `Listed quantity (${quantity}) exceeds currently synced stock (${op.ownedCount})`,
      });
    }
  }

  return next;
}

function parseIntInRange(raw: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const num = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(num) || num < min || num > max) return null;
  return num;
}

function isReceiptSettled(receipt: MarketOrderExecutionReceipt | undefined): boolean {
  return receipt?.status === 'succeeded' || receipt?.status === 'uncertain';
}

export default function MarketPlanCard({
  card,
  en,
  onCloseDrawer,
  onCardStateChange,
  onAskFollowUp,
}: {
  card: AssistantMarketPlanCard;
  en: boolean;
  onCloseDrawer: () => void;
  onCardStateChange?: (patch: Partial<AssistantMarketPlanCard>) => void;
  onAskFollowUp?: (prompt: string) => void;
}) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const plan = card.plan;

  const [receipts, setReceipts] = useState<Record<string, MarketOrderExecutionReceipt>>(() => {
    if (card.executionReceipts && Object.keys(card.executionReceipts).length > 0) {
      return { ...card.executionReceipts };
    }
    if (card.executionReceipt) {
      return { [card.executionReceipt.opId]: card.executionReceipt };
    }
    return {};
  });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () =>
      new Set(
        (plan?.operations ?? [])
          .filter(op => !isReceiptSettled(receipts[op.opId]))
          .map(op => op.opId),
      ),
  );
  const [overrides, setOverrides] = useState<Record<string, MarketPlanOpOverride>>({});
  const [platinumDrafts, setPlatinumDrafts] = useState<Record<string, string>>({});
  const [quantityDrafts, setQuantityDrafts] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<PlanPhase>(() => card.executionPhase ?? 'idle');
  const [globalError, setGlobalError] = useState('');

  const selectedCount = useMemo(
    () => (plan ? plan.operations.filter(op => selectedIds.has(op.opId)).length : 0),
    [plan, selectedIds],
  );

  function handleOpenMarketSignIn() {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(marketLoginEvent));
    }
    onCloseDrawer();
  }

  if (card.needsLogin || !plan) {
    return (
      <div className="cmdBentoCard is-gold cmdMarketPlanCard">
        <div className="cmdBentoRow">
          <div className="cmdBentoMain">
            <div className="cmdBentoTitleLine">
              <img className="cmdAssetIcon" src="/reference/ui/wfMarketIcon.png" alt="" />
              <strong>
                {L('需要登录 Warframe.market 账号', 'Warframe.market Sign-In Required')}
              </strong>
            </div>
            <p className="cmdBentoSub">
              {card.error ||
                L(
                  '请先在「市场」页面登录已验证的 Warframe.market 账号，再查看或提交订单变更。',
                  'Sign in to a verified Warframe.market account on the Market page to view or manage orders.',
                )}
            </p>
          </div>
          <div className="cmdBentoActions">
            <button
              type="button"
              className="cmdMarketPrimaryBtn"
              onClick={handleOpenMarketSignIn}
            >
              <img className="cmdAssetIcon is-xs" src="/reference/ui/wfMarketIcon.png" alt="" />
              <span>{L('前往市场登录', 'Go to Market Sign-In')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const locked = phase !== 'idle';

  function persistCardState(
    nextPhase: 'completed' | 'cancelled' | undefined,
    nextReceipts: Record<string, MarketOrderExecutionReceipt>,
  ) {
    const primaryReceipt =
      Object.values(nextReceipts).find(
        r => r.status !== 'skipped' && r.status !== 'running',
      ) ?? Object.values(nextReceipts)[0];
    onCardStateChange?.({
      executionPhase: nextPhase,
      executionReceipts: { ...nextReceipts },
      ...(primaryReceipt ? { executionReceipt: primaryReceipt } : {}),
    });
  }

  function toggleRow(opId: string) {
    if (locked || isReceiptSettled(receipts[opId])) return;
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(opId)) next.delete(opId);
      else next.add(opId);
      return next;
    });
  }

  function updateOverride(opId: string, patch: Partial<MarketPlanOpOverride>) {
    if (locked || isReceiptSettled(receipts[opId])) return;
    setGlobalError('');
    setOverrides(prev => ({
      ...prev,
      [opId]: { ...prev[opId], ...patch },
    }));
  }

  async function handleConfirmExecute() {
    if (!plan || locked || selectedCount === 0) return;
    const preservedReceipts: Record<string, MarketOrderExecutionReceipt> = {};
    for (const [opId, r] of Object.entries(receipts)) {
      if (isReceiptSettled(r)) {
        preservedReceipts[opId] = r;
      }
    }
    let liveReceipts: Record<string, MarketOrderExecutionReceipt> = { ...preservedReceipts };
    setPhase('executing');
    setGlobalError('');
    setPlatinumDrafts({});
    setQuantityDrafts({});
    setReceipts(liveReceipts);
    persistCardState(undefined, liveReceipts);
    try {
      const result = await executeMarketOrderPlan(
        plan,
        [...selectedIds],
        overrides,
        receipt => {
          if (receipt.status === 'skipped' && preservedReceipts[receipt.opId]) {
            return;
          }
          liveReceipts = { ...liveReceipts, [receipt.opId]: receipt };
          setReceipts(liveReceipts);
          if (receipt.status !== 'running') {
            persistCardState(undefined, liveReceipts);
          }
        },
      );
      const finalReceipts: Record<string, MarketOrderExecutionReceipt> = {
        ...preservedReceipts,
      };
      for (const r of result.receipts) {
        if (r.status === 'skipped' && preservedReceipts[r.opId]) {
          continue;
        }
        finalReceipts[r.opId] = r;
      }
      setReceipts(finalReceipts);

      const finalValues = Object.values(finalReceipts);
      const hasUncertain = finalValues.some(r => r.status === 'uncertain');
      const hasDefiniteFailure = finalValues.some(r => r.status === 'failed');

      if (hasDefiniteFailure && !hasUncertain) {
        setSelectedIds(prev => {
          const next = new Set(prev);
          for (const r of finalValues) {
            if (isReceiptSettled(r)) {
              next.delete(r.opId);
            }
          }
          return next;
        });
        setPhase('idle');
        persistCardState(undefined, finalReceipts);
      } else {
        setPhase('completed');
        persistCardState('completed', finalReceipts);
      }
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : String(err));
      setPhase('idle');
      persistCardState(undefined, liveReceipts);
    }
  }

  const receiptValues = Object.values(receipts);
  const succeededCount = receiptValues.filter(r => r.status === 'succeeded').length;
  const failedCount = receiptValues.filter(
    r => r.status === 'failed' || r.status === 'uncertain',
  ).length;
  const skippedCount = Math.max(0, plan.operations.length - succeededCount - failedCount);

  function buildFollowUpPrompt(): string {
    if (!plan) return '';
    const title = en ? plan.summaryEn : plan.summaryZh;
    if (phase === 'cancelled') {
      return L(
        `我取消了市场订单方案「${title}」（共 ${plan.operations.length} 项），请帮我重新评估或调整挂单策略。`,
        `I cancelled the market order plan "${title}" (${plan.operations.length} op(s)). Please reassess or adjust the listing strategy.`,
      );
    }
    const notes: string[] = [];
    for (const op of plan.operations) {
      const r = receipts[op.opId];
      if (!r || r.status === 'succeeded' || r.status === 'skipped') continue;
      const itemTitle = en ? op.itemNameEn : op.itemNameZh;
      const msg = (en ? r.messageEn : r.messageZh).trim();
      if (notes.length < 3) {
        notes.push(`${itemTitle}: ${msg || r.status}`);
      }
    }
    const detailText = notes.length > 0 ? ` (${notes.join('; ')})` : '';
    return L(
      `市场订单方案「${title}」执行结果：成功 ${succeededCount} 项，失败/待核对 ${failedCount} 项，跳过 ${skippedCount} 项${detailText}。请根据执行结果帮我跟进下一步。`,
      `Market order plan "${title}" result: ${succeededCount} succeeded, ${failedCount} failed/uncertain, ${skippedCount} skipped${detailText}. Please follow up on the next step.`,
    );
  }
  const hasDangerWarning = plan.operations.some(
    op =>
      selectedIds.has(op.opId) &&
      computeLiveWarnings(op, overrides[op.opId]).some(w => w.severity === 'danger'),
  );

  return (
    <div
      className={
        'cmdBentoCard cmdMarketPlanCard ' +
        (phase === 'completed'
          ? 'is-mint'
          : hasDangerWarning
            ? 'is-crimson'
            : 'is-gold')
      }
    >
      <div className="cmdMarketPlanHeader">
        <div className="cmdBentoTitleLine">
          <img className="cmdAssetIcon" src="/reference/ui/wfMarketIcon.png" alt="" />
          <strong>{en ? plan.summaryEn : plan.summaryZh}</strong>
        </div>
        <div className="cmdPillRow">
          <span className="cmdPillMicro is-slate">
            {plan.ingameName || plan.accountId} · {plan.platform.toUpperCase()}
          </span>
          <span className="cmdPillMicro is-gold cmdTabular">
            {selectedCount}/{plan.operations.length}
          </span>
        </div>
      </div>

      {plan.operations.length > 0 && (
        <div className="cmdMarketOpList">
          {plan.operations.map(op => {
            const checked = selectedIds.has(op.opId);
            const override = overrides[op.opId];
            const effectivePlatinum = override?.platinum ?? op.platinum;
            const effectiveQuantity = override?.quantity ?? op.quantity;
            const effectiveVisible = override?.visible ?? op.visible;
            const badge = getOpBadge(op, effectiveVisible, en);
            const liveWarnings = computeLiveWarnings(op, override);
            const receipt = receipts[op.opId];
            const itemTitle = en ? op.itemNameEn : op.itemNameZh;
            const itemSub = en
              ? op.itemNameZh !== op.itemNameEn
                ? op.itemNameZh
                : ''
              : op.itemNameEn !== op.itemNameZh
                ? op.itemNameEn
                : '';

            const canEditPlatinum = op.kind === 'create' || op.kind === 'update';
            const canEditQuantity =
              op.kind === 'create' || op.kind === 'update' || op.kind === 'close';
            const maxQuantity =
              op.kind === 'close' && op.previousQuantity != null
                ? op.previousQuantity
                : WFM_QUANTITY_MAX;
            const rowLocked = locked || isReceiptSettled(receipt);

            return (
              <div
                key={op.opId}
                className={
                  'cmdMarketOpRow' +
                  (!checked ? ' is-unchecked' : '') +
                  (receipt?.status === 'succeeded' ? ' is-succeeded' : '') +
                  (receipt?.status === 'failed' || receipt?.status === 'uncertain'
                    ? ' is-failed'
                    : '')
                }
              >
                <div className="cmdMarketOpTop">
                  <label className="cmdMarketCheckWrap">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={rowLocked}
                      aria-label={L(`选择 ${itemTitle}`, `Select ${itemTitle}`)}
                      onChange={() => toggleRow(op.opId)}
                    />
                  </label>

                  <span className={`cmdPillMicro is-${badge.tone} cmdMarketOpPill`}>
                    {badge.label}
                  </span>

                  <div className="cmdMarketOpIdentity">
                    <span className="cmdMarketOpName">{itemTitle}</span>
                    {itemSub && <span className="cmdMarketOpSub">{itemSub}</span>}
                    {op.rank !== undefined && (
                      <span className="cmdPillMicro is-slate cmdTabular">R{op.rank}</span>
                    )}
                    {op.subtype && (
                      <span className="cmdPillMicro is-slate">
                        {en ? op.subtype : marketSubtypeLabel(op.subtype)}
                      </span>
                    )}
                    {op.perTrade != null && op.perTrade > 1 && (
                      <span className="cmdPillMicro is-slate cmdTabular">
                        ×{op.perTrade}/{L('组', 'trade')}
                      </span>
                    )}
                  </div>

                  {receipt && (
                    <span className={`cmdMarketReceipt is-${receipt.status}`}>
                      {receipt.status === 'running' && (
                        <img className="cmdAssetIcon is-xs cmdSpin" src="/reference/ui/repeat.png" alt="" />
                      )}
                      {receipt.status === 'succeeded' && (
                        <img className="cmdAssetIcon is-xs" src="/reference/ui/tick.png" alt="" />
                      )}
                      {(receipt.status === 'failed' || receipt.status === 'uncertain') && (
                        <img className="cmdAssetIcon is-xs" src="/reference/ui/close.png" alt="" />
                      )}
                      <span>{en ? receipt.messageEn : receipt.messageZh}</span>
                    </span>
                  )}
                </div>

                <div className="cmdMarketOpControls">
                  {canEditPlatinum && effectivePlatinum !== undefined && (
                    <div className="cmdMarketFieldGroup cmdTabular">
                      {op.kind === 'update' && op.previousPlatinum != null && (
                        <>
                          <span className="cmdMarketBefore">{op.previousPlatinum}p</span>
                          <span className="cmdMarketArrow" aria-hidden="true">→</span>
                        </>
                      )}
                      <label className="cmdMarketInlineField">
                        <input
                          type="number"
                          min={WFM_PLATINUM_MIN}
                          max={WFM_PLATINUM_MAX}
                          step={1}
                          disabled={rowLocked || !checked}
                          aria-label={L(`${itemTitle} 白金价格`, `${itemTitle} Platinum price`)}
                          value={platinumDrafts[op.opId] ?? String(effectivePlatinum)}
                          onChange={e => {
                            const raw = e.target.value;
                            setPlatinumDrafts(prev => ({ ...prev, [op.opId]: raw }));
                            const num = parseIntInRange(raw, WFM_PLATINUM_MIN, WFM_PLATINUM_MAX);
                            if (num !== null) {
                              updateOverride(op.opId, { platinum: num });
                            }
                          }}
                          onBlur={() => {
                            setPlatinumDrafts(prev => {
                              if (!Object.hasOwn(prev, op.opId)) return prev;
                              const next = { ...prev };
                              delete next[op.opId];
                              return next;
                            });
                          }}
                        />
                        <span>p</span>
                      </label>
                    </div>
                  )}

                  {canEditQuantity && effectiveQuantity !== undefined && (
                    <div className="cmdMarketFieldGroup cmdTabular">
                      {op.kind === 'update' && op.previousQuantity != null && (
                        <>
                          <span className="cmdMarketBefore">×{op.previousQuantity}</span>
                          <span className="cmdMarketArrow" aria-hidden="true">→</span>
                        </>
                      )}
                      {op.kind === 'close' && (
                        <span className="cmdMarketRefChip">
                          {L('成交数量', 'Close qty')}
                        </span>
                      )}
                      <label className="cmdMarketInlineField is-qty">
                        <span>×</span>
                        <input
                          type="number"
                          min={WFM_QUANTITY_MIN}
                          max={maxQuantity}
                          step={1}
                          disabled={rowLocked || !checked}
                          aria-label={L(`${itemTitle} 数量`, `${itemTitle} quantity`)}
                          value={quantityDrafts[op.opId] ?? String(effectiveQuantity)}
                          onChange={e => {
                            const raw = e.target.value;
                            setQuantityDrafts(prev => ({ ...prev, [op.opId]: raw }));
                            const num = parseIntInRange(raw, WFM_QUANTITY_MIN, maxQuantity);
                            if (num !== null) {
                              updateOverride(op.opId, { quantity: num });
                            }
                          }}
                          onBlur={() => {
                            setQuantityDrafts(prev => {
                              if (!Object.hasOwn(prev, op.opId)) return prev;
                              const next = { ...prev };
                              delete next[op.opId];
                              return next;
                            });
                          }}
                        />
                      </label>
                      {op.kind === 'close' && op.previousQuantity != null && (
                        <span className="cmdMarketRefChip">
                          / {op.previousQuantity} · {op.previousPlatinum}p
                        </span>
                      )}
                    </div>
                  )}

                  {op.kind === 'update' && effectiveVisible !== undefined && (
                    <button
                      type="button"
                      className={
                        'cmdMarketVisToggle ' + (effectiveVisible ? 'is-visible' : 'is-hidden')
                      }
                      disabled={rowLocked || !checked}
                      title={L('切换订单在市场上的显示/隐藏状态', 'Toggle order visibility')}
                      onClick={() => updateOverride(op.opId, { visible: !effectiveVisible })}
                    >
                      <img
                        className={'cmdAssetIcon is-xs' + (effectiveVisible ? '' : ' is-muted')}
                        src={effectiveVisible ? '/reference/ui/wfMarketIcon.png' : '/reference/ui/wfMarketIconBW.png'}
                        alt=""
                      />
                      <span>{effectiveVisible ? L('显示', 'Visible') : L('隐藏', 'Hidden')}</span>
                    </button>
                  )}

                  {op.kind === 'delete' && (
                    <span className="cmdMarketDeleteMeta cmdTabular">
                      {op.previousPlatinum != null ? `${op.previousPlatinum}p` : ''}
                      {op.previousQuantity != null ? ` ×${op.previousQuantity}` : ''}
                    </span>
                  )}

                  <div className="cmdMarketRefRow cmdTabular">
                    {op.marketLowestSell != null && (
                      <span className="cmdMarketRefChip is-gold">
                        <img className="cmdAssetIcon is-xs" src="/reference/ui/platinum.png" alt="" />
                        {L(`当前最低 ${op.marketLowestSell}p`, `Lowest ${op.marketLowestSell}p`)}
                      </span>
                    )}
                    {op.ownedCount != null && (
                      <span className="cmdMarketRefChip">
                        {L(`库存 ×${op.ownedCount}`, `Stock ×${op.ownedCount}`)}
                      </span>
                    )}
                  </div>
                </div>

                {op.reason && <p className="cmdMarketOpReason">{op.reason}</p>}

                {liveWarnings.length > 0 && (
                  <div className="cmdMarketWarnList">
                    {liveWarnings.map((warn, idx) => (
                      <div
                        key={`${op.opId}-warn-${idx}`}
                        className={`cmdMarketWarnBanner is-${warn.severity}`}
                        role="alert"
                      >
                        <img className="cmdAssetIcon is-xs" src="/reference/ui/warning.png" alt="" />
                        <span>{en ? warn.messageEn : warn.messageZh}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {plan.rejected.length > 0 && (
        <div className="cmdMarketRejectedBox">
          {plan.rejected.map(item => (
            <div key={`rej-${item.index}`} className="cmdMarketWarnBanner is-warn">
              <img className="cmdAssetIcon is-xs" src="/reference/ui/warning.png" alt="" />
              <span>{en ? item.messageEn : item.messageZh}</span>
            </div>
          ))}
        </div>
      )}

      {globalError && (
        <div className="cmdMarketWarnBanner is-danger" role="alert">
          <img className="cmdAssetIcon is-xs" src="/reference/ui/warning.png" alt="" />
          <span>{globalError}</span>
        </div>
      )}

      {phase === 'idle' && failedCount > 0 && (
        <div className="cmdMarketWarnBanner is-warn" role="status">
          <img className="cmdAssetIcon is-xs" src="/reference/ui/warning.png" alt="" />
          <span>
            {L(
              `部分操作失败：${succeededCount} 项已生效，${failedCount} 项失败 — 可修改或勾选剩余项后重试提交`,
              `Partial failure: ${succeededCount} succeeded, ${failedCount} failed — adjust or select remaining items to retry`,
            )}
          </span>
        </div>
      )}

      <div className="cmdMarketPlanFooter">
        {phase === 'idle' && (
          <>
            <button
              type="button"
              className="cmdMarketPrimaryBtn"
              disabled={!native || selectedCount === 0}
              onClick={() => void handleConfirmExecute()}
            >
              <img className="cmdAssetIcon is-xs" src="/reference/ui/wfMarketIcon.png" alt="" />
              <span className="cmdTabular">
                {L(
                  `确认提交至 Warframe.market (${selectedCount})`,
                  `Confirm & Submit to Warframe.market (${selectedCount})`,
                )}
              </span>
            </button>
            <button
              type="button"
              className="cmdGhostCardBtn"
              onClick={() => {
                setPhase('cancelled');
                persistCardState('cancelled', receipts);
              }}
            >
              {L('取消', 'Cancel')}
            </button>
          </>
        )}

        {phase === 'executing' && (
          <div className="cmdMarketPhaseStatus is-running">
            <img className="cmdAssetIcon is-xs cmdSpin" src="/reference/ui/repeat.png" alt="" />
            <span>
              {L('正在安全提交至 Warframe.market…', 'Submitting safely to Warframe.market…')}
            </span>
          </div>
        )}

        {phase === 'completed' && (
          <div className="cmdMarketPhaseStatus is-done cmdTabular">
            <img className="cmdAssetIcon is-xs" src="/reference/ui/tick.png" alt="" />
            <span>
              {failedCount > 0
                ? L(
                    `提交完成：${succeededCount} 项已生效，${failedCount} 项失败/待核对`,
                    `Completed: ${succeededCount} succeeded, ${failedCount} failed/uncertain`,
                  )
                : succeededCount > 0
                  ? L(
                      `已全部提交生效（${succeededCount} 项），市场订单列表已同步刷新`,
                      `All ${succeededCount} changes applied and Market orders synced`,
                    )
                  : L(
                      '该操作方案已提交执行，已锁定防止重复操作',
                      'Plan executed and locked to prevent duplicate submission',
                    )}
            </span>
          </div>
        )}

        {phase === 'cancelled' && (
          <div className="cmdMarketPhaseStatus is-cancelled">
            <span>{L('已取消该操作方案，未对市场订单做任何改动。', 'Plan cancelled. No live orders were modified.')}</span>
          </div>
        )}

        {(phase === 'completed' || phase === 'cancelled') && onAskFollowUp && (
          <button
            type="button"
            className="cmdGhostCardBtn"
            onClick={() => onAskFollowUp(buildFollowUpPrompt())}
          >
            <img className="cmdAssetIcon is-xs" src="/reference/ui/notification.png" alt="" />
            <span>{L('让 Ordis 跟进结果', 'Ask Ordis to follow up')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
