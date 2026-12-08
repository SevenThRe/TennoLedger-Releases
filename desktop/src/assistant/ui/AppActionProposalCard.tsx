import { useEffect, useState } from 'react';
import type { AssistantAppActionProposalCard } from '../../assistantConfigModel';
import {
  resolveProposalTargetId,
  type AppActionExecutionReceipt,
  type AppActionProposalOperation,
  type ProposalTargetPreview,
} from '../appCapabilitiesModel';
import { createAppCapabilitiesHooks } from '../appHooksRuntime';

const DESTRUCTIVE_TARGETED_KINDS = new Set<AppActionProposalOperation['kind']>([
  'ledger_delete_entry',
  'delete_loadout',
  'delete_arbitration_run',
  'trade_inbox_dismiss',
]);

function proposalRiskBadge(op: AppActionProposalOperation, en: boolean): string {
  if (op.kind === 'export_data') return en ? 'EXPORT' : '导出';
  if (op.kind === 'collector_toggle') return en ? 'COLLECTOR' : '采集器';
  if (op.kind === 'trade_inbox_dismiss') return en ? 'DISMISS' : '忽略';
  if (op.risk === 'destructive') return en ? 'DELETE' : '删除';
  if (op.risk === 'external') return en ? 'EXTERNAL' : '外部提交';
  return en ? 'CONFIG' : '配置修改';
}

export default function AppActionProposalCard({
  card,
  en,
  accountScope,
  onCardStateChange,
  onAskFollowUp,
}: {
  card: AssistantAppActionProposalCard;
  en: boolean;
  accountScope?: string;
  onCardStateChange?: (cardId: string, patch: Partial<AssistantAppActionProposalCard>) => void;
  onAskFollowUp?: (prompt: string) => void;
}) {
  const L = (zh: string, english: string) => (en ? english : zh);
  const { plan } = card;
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(plan.operations.map(op => [op.opId, true])),
  );
  const [executing, setExecuting] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'completed' | 'cancelled'>(
    card.executionPhase ?? 'idle',
  );
  const [receipts, setReceipts] = useState<Record<string, AppActionExecutionReceipt>>(
    card.executionReceipts ?? {},
  );
  const [verifiedPreviews, setVerifiedPreviews] = useState<Record<string, ProposalTargetPreview>>(
    {},
  );

  useEffect(() => {
    setSelectedIds(Object.fromEntries(card.plan.operations.map(op => [op.opId, true])));
    setPhase(card.executionPhase ?? 'idle');
    setReceipts(card.executionReceipts ?? {});
    setVerifiedPreviews({});
    setExecuting(false);
  }, [card.id]);

  useEffect(() => {
    if (card.executionPhase) {
      setPhase(card.executionPhase);
    }
  }, [card.executionPhase]);

  useEffect(() => {
    if (card.executionReceipts && Object.keys(card.executionReceipts).length > 0) {
      setReceipts(prev => ({ ...prev, ...card.executionReceipts }));
    }
  }, [card.executionReceipts]);

  useEffect(() => {
    let alive = true;
    const targetOps = plan.operations.filter(
      op =>
        Boolean(resolveProposalTargetId(op)) &&
        (DESTRUCTIVE_TARGETED_KINDS.has(op.kind) || op.risk === 'destructive'),
    );
    if (targetOps.length === 0) return undefined;
    const effectiveScope = plan.accountScope ?? accountScope;
    const capHooks = createAppCapabilitiesHooks({ accountScope: effectiveScope });
    if (!capHooks.inspectAppProposalTarget) return undefined;
    void Promise.all(
      targetOps.map(async op => {
        try {
          const preview = await capHooks.inspectAppProposalTarget!(op);
          return [op.opId, preview] as const;
        } catch {
          return [op.opId, null] as const;
        }
      }),
    ).then(entries => {
      if (!alive) return;
      const next: Record<string, ProposalTargetPreview> = {};
      for (const [opId, preview] of entries) {
        if (preview) next[opId] = preview;
      }
      if (Object.keys(next).length > 0) {
        setVerifiedPreviews(next);
      }
    });
    return () => {
      alive = false;
    };
  }, [plan.operations, plan.accountScope, accountScope]);

  const effectivePhase = card.executionPhase ?? phase;
  const effectiveReceipts =
    card.executionReceipts && Object.keys(card.executionReceipts).length > 0
      ? { ...receipts, ...card.executionReceipts }
      : receipts;
  const selectedOps = plan.operations.filter(op => selectedIds[op.opId]);
  const locked = effectivePhase !== 'idle' || executing;

  const handleConfirm = async () => {
    if (locked || selectedOps.length === 0) return;
    setExecuting(true);
    const effectiveScope = plan.accountScope ?? accountScope;
    const capHooks = createAppCapabilitiesHooks({ accountScope: effectiveScope });
    const nextReceipts: Record<string, AppActionExecutionReceipt> = { ...effectiveReceipts };
    for (const op of selectedOps) {
      try {
        const res = await capHooks.executeAppProposalOp!(op);
        nextReceipts[op.opId] = {
          opId: op.opId,
          status: res.ok ? 'succeeded' : 'failed',
          ...(res.cancelled ? { cancelled: true } : {}),
          messageZh: res.messageZh,
          messageEn: res.messageEn,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        nextReceipts[op.opId] = {
          opId: op.opId,
          status: 'failed',
          messageZh: msg,
          messageEn: msg,
        };
      }
    }
    setReceipts(nextReceipts);
    setPhase('completed');
    setExecuting(false);
    onCardStateChange?.(card.id, {
      executionPhase: 'completed',
      executionReceipts: nextReceipts,
    });
  };

  const handleCancel = () => {
    if (locked) return;
    setPhase('cancelled');
    onCardStateChange?.(card.id, { executionPhase: 'cancelled' });
  };

  const buildFollowUpPrompt = () => {
    if (effectivePhase === 'cancelled') {
      return L(
        `我取消了操作方案「${plan.title}」（共 ${plan.operations.length} 项），请结合当前状态给出替代建议或下一步安排。`,
        `I cancelled the action proposal "${plan.title}" (${plan.operations.length} op(s)). Please suggest an alternative or next step.`,
      );
    }
    let succeededCount = 0;
    let failedCount = 0;
    const notes: string[] = [];
    for (const op of plan.operations) {
      const r = effectiveReceipts[op.opId];
      if (!r) continue;
      if (r.status === 'succeeded') {
        succeededCount += 1;
      } else if (!r.cancelled) {
        failedCount += 1;
        const detail = (en ? r.messageEn : r.messageZh).trim();
        if (notes.length < 3) {
          notes.push(`${op.label}: ${detail || L('失败', 'failed')}`);
        }
      }
    }
    const skippedCount = Math.max(0, plan.operations.length - succeededCount - failedCount);
    const detailText = notes.length > 0 ? ` (${notes.join('; ')})` : '';
    return L(
      `操作方案「${plan.title}」执行结果：成功 ${succeededCount} 项，失败 ${failedCount} 项，跳过 ${skippedCount} 项${detailText}。请根据结果帮我跟进下一步。`,
      `Action proposal "${plan.title}" execution result: ${succeededCount} succeeded, ${failedCount} failed, ${skippedCount} skipped${detailText}. Please follow up on the next step.`,
    );
  };

  return (
    <div className="cmdBentoCard is-accent">
      <div className="cmdBentoStack">
        <div className="cmdBentoRow">
          <div className="cmdBentoTitleLine">
            <img className="cmdAssetIcon" src="/reference/ui/warning.png" alt="" />
            <strong>{plan.title}</strong>
          </div>
          <span className="cmdPillMicro is-gold">
            {effectivePhase === 'completed'
              ? L('已执行', 'Completed')
              : effectivePhase === 'cancelled'
                ? L('已取消', 'Cancelled')
                : L('需确认执行', 'Confirm Required')}
          </span>
        </div>
        <p className="cmdBentoSub">{en ? plan.summaryEn : plan.summaryZh}</p>

        <div className="cmdMarketPlanList">
          {plan.operations.map(op => {
            const receipt = effectiveReceipts[op.opId];
            const verifiedTargetId = resolveProposalTargetId(op);
            const showAntiSpoofTarget =
              Boolean(verifiedTargetId) &&
              (DESTRUCTIVE_TARGETED_KINDS.has(op.kind) || op.risk === 'destructive');
            const toneClass =
              op.risk === 'destructive'
                ? 'is-crimson'
                : op.risk === 'external'
                  ? 'is-gold'
                  : 'is-accent';
            return (
              <label key={op.opId} className="cmdMarketPlanItem">
                <input
                  type="checkbox"
                  checked={Boolean(selectedIds[op.opId])}
                  disabled={locked}
                  onChange={e =>
                    setSelectedIds(prev => ({ ...prev, [op.opId]: e.target.checked }))
                  }
                />
                <div className="cmdMarketPlanItemBody">
                  <div className="cmdBentoTitleLine">
                    <span className={`cmdPillMicro ${toneClass}`}>
                      {proposalRiskBadge(op, en)}
                    </span>
                    <strong>{op.label}</strong>
                  </div>
                  <p className="cmdBentoSub">{op.summary}</p>
                  {showAntiSpoofTarget && (
                    <p className="cmdBentoSub">
                      <span>{L('实际执行目标：', 'Verified target: ')}</span>
                      <code>{op.kind}</code>
                      {' · '}
                      <code>{verifiedTargetId}</code>
                      {plan.accountScope ? (
                        <>
                          {' · '}
                          <code>{plan.accountScope}</code>
                        </>
                      ) : null}
                    </p>
                  )}
                  {showAntiSpoofTarget && verifiedPreviews[op.opId] && (
                    <p className="cmdBentoSub">
                      {verifiedPreviews[op.opId].found ? (
                        <img className="cmdAssetIcon is-xs" src="/reference/ui/tick.png" alt="" />
                      ) : (
                        <img className="cmdAssetIcon is-xs" src="/reference/ui/warning.png" alt="" />
                      )}{' '}
                      <span>
                        {verifiedPreviews[op.opId].found
                          ? L('本地核验记录：', 'Verified local record: ')
                          : L('本地核验警告：', 'Local verification warning: ')}
                      </span>
                      <span>
                        {en
                          ? verifiedPreviews[op.opId].summaryEn
                          : verifiedPreviews[op.opId].summaryZh}
                      </span>
                    </p>
                  )}
                  {op.warnings.length > 0 && (
                    <p className="cmdBentoSub">
                      <img className="cmdAssetIcon is-xs" src="/reference/ui/warning.png" alt="" /> {op.warnings.join(' · ')}
                    </p>
                  )}
                  {receipt && (
                    <p className="cmdBentoSub">
                      {receipt.status === 'succeeded' ? (
                        <img className="cmdAssetIcon is-xs" src="/reference/ui/tick.png" alt="" />
                      ) : (
                        <img className="cmdAssetIcon is-xs" src="/reference/ui/close.png" alt="" />
                      )}{' '}
                      {en ? receipt.messageEn : receipt.messageZh}
                    </p>
                  )}
                </div>
              </label>
            );
          })}
        </div>

        {effectivePhase === 'idle' && (
          <div className="cmdBentoActions">
            <button
              type="button"
              className="cmdGhostCardBtn is-accent"
              disabled={executing || selectedOps.length === 0}
              onClick={() => void handleConfirm()}
            >
              {executing ? (
                <img className="cmdAssetIcon is-xs cmdSpin" src="/reference/ui/repeat.png" alt="" />
              ) : (
                <img className="cmdAssetIcon is-xs" src="/reference/ui/tick.png" alt="" />
              )}
              <span>{L('确认并执行', 'Confirm & Execute')}</span>
            </button>
            <button
              type="button"
              className="cmdGhostCardBtn"
              disabled={executing}
              onClick={handleCancel}
            >
              <span>{L('取消', 'Dismiss')}</span>
            </button>
          </div>
        )}
        {(effectivePhase === 'completed' || effectivePhase === 'cancelled') && onAskFollowUp && (
          <div className="cmdBentoActions">
            <button
              type="button"
              className="cmdGhostCardBtn"
              onClick={() => onAskFollowUp(buildFollowUpPrompt())}
            >
              <img className="cmdAssetIcon is-xs" src="/reference/ui/notification.png" alt="" />
              <span>{L('让 Ordis 跟进结果', 'Ask Ordis to follow up')}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
