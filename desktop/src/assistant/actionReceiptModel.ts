import type { AssistantResultCard } from '../assistantConfigModel.ts';
import type { TurnWorkingMemory } from './contextWindowModel.ts';

export type ActionReceipt = {
  cardId: string;
  kind: 'app_proposal' | 'market_plan';
  title: string;
  phase: 'completed' | 'cancelled';
  succeededCount: number;
  failedCount: number;
  skippedCount: number;
  summary: string;
  atMs: number;
};

export type ExtendedTurnWorkingMemory = TurnWorkingMemory & {
  actionReceipts?: ActionReceipt[];
};

export function buildCardActionReceipt(
  card: AssistantResultCard,
  en: boolean,
  atMs = Date.now(),
): ActionReceipt | null {
  if (card.kind === 'market_plan') {
    const phase = card.executionPhase;
    if (phase !== 'completed' && phase !== 'cancelled') return null;
    const ops = card.plan?.operations ?? [];
    const recMap =
      card.executionReceipts ??
      (card.executionReceipt ? { [card.executionReceipt.opId]: card.executionReceipt } : {});
    const values = Object.values(recMap);
    const succeededCount = values.filter(r => r.status === 'succeeded').length;
    const failedCount = values.filter(r => r.status === 'failed' || r.status === 'uncertain').length;
    const skippedCount = Math.max(0, ops.length - succeededCount - failedCount);
    const title = (en ? card.plan?.summaryEn : card.plan?.summaryZh)?.trim() || 'Market plan';
    const notes: string[] = [];
    for (const r of values) {
      if (r.status === 'failed' || r.status === 'uncertain') {
        const msg = (en ? r.messageEn : r.messageZh).trim();
        if (msg && notes.length < 2) notes.push(msg);
      }
    }
    const detail = notes.length > 0 ? ` (${notes.join('; ')})` : '';
    const summary =
      phase === 'cancelled'
        ? `market_plan "${title}" cancelled (${ops.length} op(s))`
        : `market_plan "${title}" completed: ${succeededCount} ok, ${failedCount} failed, ${skippedCount} skipped${detail}`;
    return {
      cardId: card.id,
      kind: 'market_plan',
      title,
      phase,
      succeededCount,
      failedCount,
      skippedCount,
      summary,
      atMs,
    };
  }
  if (card.kind === 'app_action_proposal') {
    const phase = card.executionPhase;
    if (phase !== 'completed' && phase !== 'cancelled') return null;
    const ops = card.plan.operations;
    const recMap = card.executionReceipts ?? {};
    const values = Object.values(recMap);
    const succeededCount = values.filter(r => r.status === 'succeeded').length;
    const failedCount = values.filter(r => r.status === 'failed' && !r.cancelled).length;
    const skippedCount = Math.max(0, ops.length - succeededCount - failedCount);
    const title = card.plan.title.trim() || 'Action proposal';
    const notes: string[] = [];
    for (const r of values) {
      if (r.status === 'failed' && !r.cancelled) {
        const msg = (en ? r.messageEn : r.messageZh).trim();
        if (msg && notes.length < 2) notes.push(msg);
      }
    }
    const detail = notes.length > 0 ? ` (${notes.join('; ')})` : '';
    const summary =
      phase === 'cancelled'
        ? `app_proposal "${title}" cancelled (${ops.length} op(s))`
        : `app_proposal "${title}" completed: ${succeededCount} ok, ${failedCount} failed, ${skippedCount} skipped${detail}`;
    return {
      cardId: card.id,
      kind: 'app_proposal',
      title,
      phase,
      succeededCount,
      failedCount,
      skippedCount,
      summary,
      atMs,
    };
  }
  return null;
}

export function mergeActionReceiptIntoMemory(
  existing: TurnWorkingMemory | undefined,
  receipt: ActionReceipt,
): ExtendedTurnWorkingMemory {
  const prev = (existing ?? {}) as ExtendedTurnWorkingMemory;
  const prevList = Array.isArray(prev.actionReceipts) ? prev.actionReceipts : [];
  const nextList = [...prevList.filter(r => r.cardId !== receipt.cardId), receipt].slice(-8);
  const receiptTag = `[Action Receipt: ${receipt.summary}]`;
  const prevSummary = (prev.plannerSummary ?? '').trim();
  const nextSummary = prevSummary.includes(receiptTag)
    ? prevSummary
    : prevSummary
      ? `${prevSummary} | ${receiptTag}`
      : receiptTag;
  return {
    ...prev,
    actionReceipts: nextList,
    plannerSummary: nextSummary.slice(0, 800),
  };
}

export function mergeSettledCardReceiptsIntoMemory(
  existing: TurnWorkingMemory | undefined,
  cards: readonly AssistantResultCard[],
  en: boolean,
  atMs = Date.now(),
): TurnWorkingMemory | undefined {
  let merged: TurnWorkingMemory | undefined = existing;
  for (const card of cards) {
    const receipt = buildCardActionReceipt(card, en, atMs);
    if (receipt) {
      merged = mergeActionReceiptIntoMemory(merged, receipt);
    }
  }
  return merged;
}
