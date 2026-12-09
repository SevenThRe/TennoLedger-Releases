import {
  Copy,
  Pause,
  Play,
  SkipForward,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { native } from '../../api.ts';
import { MOTION_DURATIONS, MOTION_EASE } from '../../motionModel.ts';
import { MotionNumber, useMotion } from '../../MotionProvider.tsx';
import { useCollectionSnapshot } from '../../useCollectionSnapshot.ts';
import {
  evaluateOverpriceGuard,
  getRequiredPurchaseRank,
  isPurchaseItemOwnedInSnapshot,
  matchTradeReceivedForPurchaseItem,
  type MissingPurchaseItemPlan,
} from '../loadoutModel.ts';
import { fetchMissingPurchaseQuotes } from '../loadoutRuntime.ts';
import './ordisCards.css';

type MissingPurchaseCardProps = {
  title: string;
  initialItems: readonly MissingPurchaseItemPlan[];
  initialPlayerPlatinum?: number | null;
  en: boolean;
};

type GameTradeFinishedPayload = {
  received?: {
    name?: string;
    rawName?: string;
    rawDisplayName?: string;
    itemId?: string;
    rank?: number | null;
    rankKnown?: boolean;
  }[];
  itemsReceived?: {
    name?: string;
    rawName?: string;
    rawDisplayName?: string;
    itemId?: string;
    rank?: number | null;
    rankKnown?: boolean;
  }[];
};

type ToastState = {
  text: string;
  tone: 'mint' | 'warn';
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Clipboard blocked or unavailable
  }
  return false;
}

function deriveInitialRankMode(list: readonly MissingPurchaseItemPlan[]): 'r0' | 'max' {
  const first = list.find(i => !i.ownedNow) ?? list[0];
  return first?.rankMode === 'max' ? 'max' : 'r0';
}

export default function MissingPurchaseCard({
  title,
  initialItems,
  initialPlayerPlatinum = null,
  en,
}: MissingPurchaseCardProps) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { reduced } = useMotion();
  const snapshot = useCollectionSnapshot();

  const [items, setItems] = useState<MissingPurchaseItemPlan[]>(() =>
    initialItems.map(item => ({ ...item })),
  );
  const [globalRankMode, setGlobalRankMode] = useState<'r0' | 'max'>(() =>
    deriveInitialRankMode(initialItems),
  );
  const [refreshingIds, setRefreshingIds] = useState<Set<string>>(() => new Set());
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [autoCopyActive, setAutoCopyActive] = useState(false);
  const [confirmLowPlat, setConfirmLowPlat] = useState(false);
  const [tradeAcquiredIds, setTradeAcquiredIds] = useState<Record<string, boolean>>({});
  const [tradeVerifyRankIds, setTradeVerifyRankIds] = useState<Record<string, boolean>>({});
  const [justOwnedIds, setJustOwnedIds] = useState<Record<string, boolean>>({});
  const [copiedItemId, setCopiedItemId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const lastAutoCopiedKeyRef = useRef<string>('');
  const prevOwnedSetRef = useRef<Set<string>>(
    new Set(initialItems.filter(i => i.ownedNow).map(i => i.itemId)),
  );
  const prevItemIdsSigRef = useRef<string>(initialItems.map(i => i.itemId).join('|'));
  const itemRankReqSeqRef = useRef<Map<string, number>>(new Map());
  const globalRankReqSeqRef = useRef<number>(0);

  const initialOffersSig = initialItems
    .map(i => `${i.itemId}:${i.rankMode}:${i.offers.map(o => `${o.orderId}@${o.platinum}`).join(',')}`)
    .join('|');

  useEffect(() => {
    setItems(initialItems.map(item => ({ ...item })));
    setGlobalRankMode(deriveInitialRankMode(initialItems));
    const nextItemIdsSig = initialItems.map(i => i.itemId).join('|');
    if (prevItemIdsSigRef.current !== nextItemIdsSig) {
      prevItemIdsSigRef.current = nextItemIdsSig;
      setTradeAcquiredIds({});
      setTradeVerifyRankIds({});
      lastAutoCopiedKeyRef.current = '';
    }
    prevOwnedSetRef.current = new Set(initialItems.filter(i => i.ownedNow).map(i => i.itemId));
  }, [initialOffersSig]);

  const showToast = useCallback((text: string, tone: 'mint' | 'warn' = 'mint') => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(timer);
  }, [toast]);

  const playerPlatinum = useMemo(() => {
    const live = snapshot?.playerProfile?.platinum;
    if (typeof live === 'number' && Number.isFinite(live)) return live;
    return initialPlayerPlatinum;
  }, [snapshot, initialPlayerPlatinum]);

  const enrichedItems = useMemo(() => {
    const purchaseSnap = snapshot as
      | {
          counts?: Record<string, number> | null;
          upgradeCountsByRank?: Record<string, Record<string, number> | null> | null;
        }
      | null;

    return items.map(item => {
      const fromSnapshot = isPurchaseItemOwnedInSnapshot(item, purchaseSnap);
      const requiredRank = getRequiredPurchaseRank(item);
      const ownedNow =
        item.ownedNow ||
        fromSnapshot ||
        Boolean(tradeAcquiredIds[item.itemId]);
      const needsRankVerify = !ownedNow && Boolean(tradeVerifyRankIds[item.itemId]);
      return { ...item, ownedNow, needsRankVerify, requiredRank };
    });
  }, [items, snapshot, tradeAcquiredIds, tradeVerifyRankIds]);

  const remainingItems = useMemo(
    () => enrichedItems.filter(item => !item.ownedNow),
    [enrichedItems],
  );

  const totalCost = useMemo(
    () =>
      remainingItems.reduce((sum, item) => {
        const offer = item.offers[item.selectedOfferIndex] ?? item.offers[0];
        return sum + (offer?.platinum ?? 0);
      }, 0),
    [remainingItems],
  );

  const platinumSufficient =
    playerPlatinum === null ? null : playerPlatinum >= totalCost;

  // Listen to instant `game-trade-finished` Tauri event for zero-latency trade detection
  useEffect(() => {
    if (!native) return;
    let active = true;
    let unlisten: (() => void) | null = null;

    void listen<GameTradeFinishedPayload>('game-trade-finished', event => {
      if (!active) return;
      const payload = event.payload;
      const received = [
        ...(Array.isArray(payload?.received) ? payload.received : []),
        ...(Array.isArray(payload?.itemsReceived) ? payload.itemsReceived : []),
      ];
      if (received.length === 0) return;

      const confirmedIds: string[] = [];
      const verifyRankItems: MissingPurchaseItemPlan[] = [];

      for (const item of items) {
        const outcome = matchTradeReceivedForPurchaseItem(item, received);
        if (outcome === 'confirmed') {
          confirmedIds.push(item.itemId);
        } else if (outcome === 'needs_rank_verify') {
          verifyRankItems.push(item);
        }
      }

      if (confirmedIds.length > 0) {
        setTradeAcquiredIds(prev => {
          let changed = false;
          const next = { ...prev };
          for (const id of confirmedIds) {
            if (!next[id]) {
              next[id] = true;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
        setTradeVerifyRankIds(prev => {
          let changed = false;
          const next = { ...prev };
          for (const id of confirmedIds) {
            if (next[id]) {
              delete next[id];
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      }

      if (verifyRankItems.length > 0) {
        setTradeVerifyRankIds(prev => {
          let changed = false;
          const next = { ...prev };
          for (const item of verifyRankItems) {
            if (!next[item.itemId]) {
              next[item.itemId] = true;
              changed = true;
            }
          }
          return changed ? next : prev;
        });
        const first = verifyRankItems[0];
        const label = en ? first.nameEn : first.nameZh;
        const reqRank = getRequiredPurchaseRank(first);
        showToast(
          L(
            `收到「${label}」交易，但未确认其等级 >= R${reqRank}；请核对等级并同步库存`,
            `Trade received "${label}", but rank >= R${reqRank} is unconfirmed. Verify rank or sync inventory.`,
          ),
          'warn',
        );
      }
    })
      .then(fn => {
        if (!active) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      unlisten?.();
    };
  }, [items, en, showToast]);

  // Automatic queue advancement + newly-owned visual highlight
  useEffect(() => {
    const currentOwned = new Set(enrichedItems.filter(i => i.ownedNow).map(i => i.itemId));
    const newlyAcquired = enrichedItems.filter(
      i => i.ownedNow && !prevOwnedSetRef.current.has(i.itemId),
    );
    prevOwnedSetRef.current = currentOwned;

    if (newlyAcquired.length > 0) {
      const ids = newlyAcquired.map(i => i.itemId);
      setJustOwnedIds(prev => {
        const next = { ...prev };
        for (const id of ids) next[id] = true;
        return next;
      });
      setTimeout(() => {
        setJustOwnedIds(prev => {
          const next = { ...prev };
          for (const id of ids) delete next[id];
          return next;
        });
      }, 1800);
    }

    if (!autoCopyActive) return;

    if (remainingItems.length === 0) {
      if (newlyAcquired.length > 0) {
        setAutoCopyActive(false);
        showToast(
          L(
            '全部缺卡已入库！配卡采购队列完成。',
            'All missing cards are now in your inventory! Purchase queue complete.',
          ),
        );
      }
      return;
    }

    const nextItem = remainingItems.find(i => i.offers.length > 0);
    if (!nextItem) return;
    const offer = nextItem.offers[nextItem.selectedOfferIndex] ?? nextItem.offers[0];
    if (!offer) return;

    const autoKey = `${nextItem.itemId}:${offer.orderId}:${nextItem.rankMode}`;
    if (lastAutoCopiedKeyRef.current === autoKey) return;

    if (newlyAcquired.length > 0 || !lastAutoCopiedKeyRef.current) {
      lastAutoCopiedKeyRef.current = autoKey;
      void copyTextToClipboard(offer.whisper).then(ok => {
        const nextName = en ? nextItem.nameEn : nextItem.nameZh;
        if (!ok) {
          showToast(
            L(
              `剪贴板写入被拦截，请手动点击「复制密语」复制 ${nextName}`,
              `Clipboard write blocked—click Copy Whisper for ${nextName}.`,
            ),
            'warn',
          );
          return;
        }
        setCopiedItemId(nextItem.itemId);
        const prevName = newlyAcquired[0]
          ? en
            ? newlyAcquired[0].nameEn
            : newlyAcquired[0].nameZh
          : null;
        showToast(
          prevName
            ? L(
                `检测到「${prevName}」已入库，已自动复制下一张「${nextName}」(${offer.platinum}p) 密语`,
                `Detected "${prevName}" in inventory. Auto-copied whisper for "${nextName}" (${offer.platinum}p)`,
              )
            : L(
                `已自动复制「${nextName}」(${offer.platinum}p) 最低价卖家密语`,
                `Copied lowest whisper for "${nextName}" (${offer.platinum}p)`,
              ),
        );
      });
    }
  }, [enrichedItems, remainingItems, autoCopyActive, en, showToast]);

  const handleCopyWhisper = async (item: MissingPurchaseItemPlan) => {
    const offer = item.offers[item.selectedOfferIndex] ?? item.offers[0];
    if (!offer) return;
    const ok = await copyTextToClipboard(offer.whisper);
    if (!ok) {
      showToast(
        L('无法写入系统剪贴板，请检查窗口权限后重试', 'Clipboard write failed—please try again.'),
        'warn',
      );
      return;
    }
    setCopiedItemId(item.itemId);
    setTimeout(() => setCopiedItemId(prev => (prev === item.itemId ? null : prev)), 1800);
    showToast(
      L(
        `已复制 ${offer.ingameName} (${offer.platinum}p) 交易密语`,
        `Copied whisper for ${offer.ingameName} (${offer.platinum}p)`,
      ),
    );
  };

  const handleNextSeller = (itemId: string) => {
    const current = items.find(i => i.itemId === itemId);
    if (!current || current.offers.length <= 1) return;
    const nextIdx = (current.selectedOfferIndex + 1) % current.offers.length;
    const nextOffer = current.offers[nextIdx];
    setItems(prev =>
      prev.map(item =>
        item.itemId === itemId && item.offers.length > 1
          ? { ...item, selectedOfferIndex: nextIdx }
          : item,
      ),
    );
    if (nextOffer) {
      lastAutoCopiedKeyRef.current = `${current.itemId}:${nextOffer.orderId}:${current.rankMode}`;
      void copyTextToClipboard(nextOffer.whisper).then(ok => {
        if (!ok) {
          showToast(
            L('已切换卖家，但剪贴板写入失败，请手动点复制密语', 'Switched seller, but clipboard write failed.'),
            'warn',
          );
          return;
        }
        setCopiedItemId(current.itemId);
        showToast(
          L(
            `已切换至第 ${nextIdx + 1}/${current.offers.length} 位卖家 ${nextOffer.ingameName} (${nextOffer.platinum}p) 并复制密语`,
            `Switched to seller ${nextIdx + 1}/${current.offers.length} (${nextOffer.ingameName}, ${nextOffer.platinum}p) & copied whisper`,
          ),
        );
      });
    }
  };

  const handleSwitchItemRank = async (itemId: string, nextMode: 'r0' | 'max') => {
    const target = items.find(i => i.itemId === itemId);
    if (!target || target.rankMode === nextMode) return;
    const nextItemSeq = (itemRankReqSeqRef.current.get(itemId) ?? 0) + 1;
    itemRankReqSeqRef.current.set(itemId, nextItemSeq);
    const globalSeqAtStart = globalRankReqSeqRef.current;
    setRefreshingIds(prev => {
      const next = new Set(prev);
      next.add(itemId);
      return next;
    });
    try {
      const [refreshed] = await fetchMissingPurchaseQuotes({
        items: [
          {
            itemId: target.itemId,
            nameEn: target.nameEn,
            nameZh: target.nameZh,
            slug: target.slug,
            category: target.category,
            targetRank: target.targetRank,
            maxRank: target.maxRank,
            referencePrice: target.referencePrice,
            rankMode: nextMode,
          },
        ],
        defaultRankMode: nextMode,
      });
      if (
        itemRankReqSeqRef.current.get(itemId) !== nextItemSeq ||
        globalRankReqSeqRef.current !== globalSeqAtStart
      ) {
        return;
      }
      if (refreshed) {
        setItems(prev => prev.map(i => (i.itemId === itemId ? refreshed : i)));
      }
    } catch (err) {
      if (
        itemRankReqSeqRef.current.get(itemId) === nextItemSeq &&
        globalRankReqSeqRef.current === globalSeqAtStart
      ) {
        showToast(
          err instanceof Error
            ? err.message
            : L('拉取报价失败，请稍后重试', 'Failed to refresh quote'),
          'warn',
        );
      }
    } finally {
      if (itemRankReqSeqRef.current.get(itemId) === nextItemSeq) {
        setRefreshingIds(prev => {
          if (!prev.has(itemId)) return prev;
          const next = new Set(prev);
          next.delete(itemId);
          return next;
        });
      }
    }
  };

  const handleSwitchGlobalRank = async (nextMode: 'r0' | 'max') => {
    if (refreshingAll) return;
    const pending = enrichedItems.filter(i => !i.ownedNow);
    const allAlreadyNextMode = pending.length > 0 && pending.every(i => i.rankMode === nextMode);
    if (globalRankMode === nextMode && allAlreadyNextMode) return;
    const prevMode = globalRankMode;
    const reqSeq = (globalRankReqSeqRef.current += 1);
    setRefreshingIds(new Set());
    setGlobalRankMode(nextMode);
    setRefreshingAll(true);
    try {
      if (pending.length === 0) return;
      const refreshed = await fetchMissingPurchaseQuotes({
        items: pending.map(t => ({
          itemId: t.itemId,
          nameEn: t.nameEn,
          nameZh: t.nameZh,
          slug: t.slug,
          category: t.category,
          targetRank: t.targetRank,
          maxRank: t.maxRank,
          referencePrice: t.referencePrice,
          rankMode: nextMode,
        })),
        defaultRankMode: nextMode,
      });
      if (globalRankReqSeqRef.current !== reqSeq) return;
      const byId = new Map(refreshed.map(r => [r.itemId, r]));
      setItems(prev => prev.map(i => byId.get(i.itemId) ?? i));
    } catch (err) {
      if (globalRankReqSeqRef.current === reqSeq) {
        setGlobalRankMode(prevMode);
        showToast(
          err instanceof Error
            ? err.message
            : L('批量切换等级失败，请稍后重试', 'Failed to switch rank quotes'),
          'warn',
        );
      }
    } finally {
      if (globalRankReqSeqRef.current === reqSeq) {
        setRefreshingAll(false);
      }
    }
  };

  const activateAutoQueue = () => {
    setConfirmLowPlat(false);
    lastAutoCopiedKeyRef.current = '';
    setAutoCopyActive(true);
  };

  const handleToggleAutoQueue = () => {
    if (autoCopyActive) {
      setAutoCopyActive(false);
      setConfirmLowPlat(false);
      showToast(L('已暂停自动复制队列', 'Auto-copy queue paused'));
      return;
    }
    if (platinumSufficient === false) {
      setConfirmLowPlat(true);
      return;
    }
    activateAutoQueue();
  };

  const allDone = enrichedItems.length > 0 && remainingItems.length === 0;
  const activeAutoTargetId = autoCopyActive
    ? (remainingItems.find(i => i.offers.length > 0)?.itemId ?? null)
    : null;

  return (
    <div className="ordisCardScope cmdBentoCard is-gold ordisPurchaseCard">
      <div className="cmdBentoStack">
        <div className="cmdBentoRow">
          <div className="cmdBentoTitleLine">
            <img className="cmdAssetIcon" src="/reference/ui/wfMarketIcon.png" alt="" />
            <strong>{title}</strong>
          </div>
          <div className="ordisRankSwitch" role="group" aria-label={L('采购等级', 'Purchase rank')}>
            <button
              type="button"
              className={`ordisRankSwitchBtn ${globalRankMode === 'r0' ? 'is-active' : ''}`}
              disabled={refreshingAll}
              onClick={() => void handleSwitchGlobalRank('r0')}
            >
              {L('0 级', 'R0')}
            </button>
            <button
              type="button"
              className={`ordisRankSwitchBtn ${globalRankMode === 'max' ? 'is-active' : ''}`}
              disabled={refreshingAll}
              onClick={() => void handleSwitchGlobalRank('max')}
            >
              {L('满级', 'Max')}
            </button>
          </div>
        </div>

        <div className="ordisPurchaseSummaryBar">
          <div className="cmdPillRow">
            <span className="cmdPillMicro is-gold cmdTabular">
              <img className="cmdAssetIcon is-xs" src="/reference/ui/platinum.png" alt="" />
              {L(`待购 ${remainingItems.length} 项 · 约 `, `${remainingItems.length} left · ~`)}
              <MotionNumber value={totalCost} suffix="p" />
            </span>
            {playerPlatinum !== null && (
              <span
                className={`cmdPillMicro cmdTabular ${platinumSufficient ? 'is-mint' : 'is-warn'}`}
              >
                {L('白金余额 ', 'Balance ')}
                <MotionNumber value={playerPlatinum} suffix="p" />
                {platinumSufficient === false ? L('（不足）', ' (Short)') : ''}
              </span>
            )}
          </div>

          {!allDone && (
            <button
              type="button"
              className={`cmdGhostCardBtn ${autoCopyActive ? 'is-mint' : 'is-gold'}`}
              disabled={remainingItems.every(i => i.offers.length === 0)}
              onClick={handleToggleAutoQueue}
            >
              {autoCopyActive ? <Pause size={12} /> : <Play size={12} />}
              <span>
                {autoCopyActive
                  ? L('暂停自动复制', 'Pause Auto-Copy')
                  : L('开始采购（自动推进）', 'Start Queue (Auto-Copy)')}
              </span>
            </button>
          )}
        </div>

        <AnimatePresence initial={false}>
          {confirmLowPlat && (
            <m.div
              key="low-plat-confirm"
              className="ordisPurchaseConfirmBar"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? MOTION_DURATIONS.t1Fade : 0.16, ease: MOTION_EASE.outExpo }}
            >
              <span>
                {L(
                  `当前白金余额 (${playerPlatinum}p) 低于待购总价 (${totalCost}p)，仍要按序开始自动复制密语吗？`,
                  `Balance (${playerPlatinum}p) is below total (${totalCost}p). Start auto-copy queue anyway?`,
                )}
              </span>
              <div className="cmdBentoActions">
                <button type="button" className="cmdGhostCardBtn is-gold" onClick={activateAutoQueue}>
                  {L('继续开始', 'Start Anyway')}
                </button>
                <button type="button" className="cmdGhostCardBtn" onClick={() => setConfirmLowPlat(false)}>
                  {L('取消', 'Cancel')}
                </button>
              </div>
            </m.div>
          )}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {toast && (
            <m.div
              key={toast.text}
              role="status"
              className={`ordisPurchaseToast ${toast.tone === 'warn' ? 'is-warn' : ''}`}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reduced ? MOTION_DURATIONS.t1Fade : 0.16, ease: MOTION_EASE.outExpo }}
            >
              {toast.text}
            </m.div>
          )}
        </AnimatePresence>

        <div className="ordisPurchaseList">
          {enrichedItems.map((item, idx) => {
            const offer = item.offers[item.selectedOfferIndex] ?? item.offers[0] ?? null;
            const overpriceCheck = offer
              ? evaluateOverpriceGuard(offer.platinum, item.referencePrice)
              : { overpriced: false, ratio: null };
            const isActiveTarget =
              activeAutoTargetId !== null && !item.ownedNow && activeAutoTargetId === item.itemId;
            const isBusy = refreshingIds.has(item.itemId) || refreshingAll;
            const isCopied = copiedItemId === item.itemId;
            const isJustOwned = Boolean(justOwnedIds[item.itemId]);

            return (
              <div
                key={item.itemId}
                className={`ordisPurchaseRow ${item.ownedNow ? 'is-owned' : ''} ${isJustOwned ? 'is-just-owned' : ''} ${isActiveTarget ? 'is-current' : ''}`}
              >
                <div className="ordisPurchaseRowTop">
                  <div className="ordisPurchaseNameWrap">
                    <span className="ordisPurchaseIndex cmdTabular">{idx + 1}</span>
                    <strong>{en ? item.nameEn : item.nameZh}</strong>
                    {!en && item.nameZh !== item.nameEn && (
                      <span className="ordisPurchaseSubEn">{item.nameEn}</span>
                    )}
                    {item.ownedNow ? (
                      <span className="cmdPillMicro is-mint">
                        <img className="cmdAssetIcon is-xs" src="/reference/ui/tick.png" alt="" />
                        {L('已入库', 'Owned')}
                      </span>
                    ) : (
                      <div className="ordisRankMiniSwitch">
                        <button
                          type="button"
                          className={item.rankMode === 'r0' ? 'is-active' : ''}
                          disabled={isBusy}
                          onClick={() => void handleSwitchItemRank(item.itemId, 'r0')}
                        >
                          {L('0 级', 'R0')}
                        </button>
                        <button
                          type="button"
                          className={item.rankMode === 'max' ? 'is-active' : ''}
                          disabled={isBusy}
                          onClick={() => void handleSwitchItemRank(item.itemId, 'max')}
                        >
                          {L('满级', 'Max')}
                        </button>
                      </div>
                    )}
                    {item.needsRankVerify && (
                      <span
                        className="cmdPillMicro is-warn"
                        title={L(
                          `交易事件未确认等级 >= R${item.requiredRank}，请核对等级或同步库存`,
                          `Trade event did not confirm rank >= R${item.requiredRank}; verify rank or sync inventory`,
                        )}
                      >
                        <img className="cmdAssetIcon is-xs" src="/reference/ui/warning.png" alt="" />
                        {L(`需核对 R${item.requiredRank}`, `Verify R${item.requiredRank}`)}
                      </span>
                    )}
                  </div>

                  {!item.ownedNow && offer && (
                    <div className="cmdPillRow">
                      <span className="cmdPillMicro is-gold cmdTabular">
                        <MotionNumber value={offer.platinum} suffix="p" />
                      </span>
                      {overpriceCheck.overpriced && (
                        <span
                          className="cmdPillMicro is-warn"
                          title={
                            item.referencePrice !== null
                              ? L(
                                  `高于参考价 ${item.referencePrice}p（${overpriceCheck.ratio}×）`,
                                  `Above ref ${item.referencePrice}p (${overpriceCheck.ratio}x)`,
                                )
                              : undefined
                          }
                        >
                          <img className="cmdAssetIcon is-xs" src="/reference/ui/warning.png" alt="" />
                          {L('偏贵', 'High')}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {!item.ownedNow && (
                  <div className="ordisPurchaseRowBottom">
                    {isBusy ? (
                      <span className="ordisPurchaseMeta">
                        <img className="cmdAssetIcon is-xs ordisSpinIcon" src="/reference/ui/repeat.png" alt="" />
                        {L('拉取实时盘口…', 'Fetching live sellers…')}
                      </span>
                    ) : offer ? (
                      <>
                        <span className="ordisPurchaseMeta cmdTabular">
                          {offer.ingameName} · {offer.status === 'ingame' ? L('游戏内', 'In-Game') : L('在线', 'Online')} ·{' '}
                          {item.selectedOfferIndex + 1}/{item.offers.length}
                        </span>
                        <div className="cmdBentoActions">
                          <button
                            type="button"
                            className="cmdGhostCardBtn is-gold"
                            onClick={() => void handleCopyWhisper(item)}
                          >
                            {isCopied ? <img className="cmdAssetIcon is-xs" src="/reference/ui/tick.png" alt="" /> : <Copy size={11} />}
                            <span>{isCopied ? L('已复制', 'Copied') : L('复制密语', 'Copy Whisper')}</span>
                          </button>
                          {item.offers.length > 1 && (
                            <button
                              type="button"
                              className="cmdGhostCardBtn"
                              onClick={() => handleNextSeller(item.itemId)}
                              title={L('卖家挂机时换下一位最低价', 'Try next lowest seller if AFK')}
                            >
                              <SkipForward size={11} />
                              <span>{L('换下一位', 'Next')}</span>
                            </button>
                          )}
                        </div>
                      </>
                    ) : (
                      <span className="ordisPurchaseMeta">
                        {item.error || L('当前无游戏内在线卖家', 'No in-game sellers right now')}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <p className="ordisPurchaseFootNote">
          {L(
            '交易完成后软件会自动识别入库并推进下一张密语；无需手动勾选。',
            'Completed trades are auto-detected from game events & inventory sync to advance the queue automatically.',
          )}
        </p>
      </div>
    </div>
  );
}
