/**
 * Working-memory entity extraction and token-budgeted conversation window assembly.
 * Preserves structured tool results (orderId, itemId, todoId, planner conclusions)
 * across turns so multi-turn follow-ups ("lower #2 by 2p") work reliably.
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import type { AssistantToolRunRecord } from '../assistantConfigModel.ts';
import { estimateTokens } from './payloadBudgetModel.ts';

export type WorkingMemoryItemRef = {
  id: string;
  name: string;
  zh?: string;
  slug?: string;
};

export type WorkingMemoryOrderRef = {
  index: number;
  orderId: string;
  itemName: string;
  type: 'sell' | 'buy';
  plat: number;
  qty: number;
};

export type WorkingMemoryTodoRef = {
  id: string;
  title: string;
  status: string;
};

export type TurnWorkingMemory = {
  items?: WorkingMemoryItemRef[];
  marketOrders?: WorkingMemoryOrderRef[];
  todos?: WorkingMemoryTodoRef[];
  plannerSummary?: string;
};

export type SessionModelInputMessage = {
  role: 'user' | 'assistant';
  content: string;
  error?: boolean;
  memory?: TurnWorkingMemory;
};

export type AssembledModelMessage = {
  role: 'user' | 'assistant';
  content: string;
};

export function extractTurnWorkingMemory(
  toolRuns: readonly AssistantToolRunRecord[],
): TurnWorkingMemory | undefined {
  const items: WorkingMemoryItemRef[] = [];
  const seenItemIds = new Set<string>();
  const marketOrders: WorkingMemoryOrderRef[] = [];
  const seenOrderIds = new Set<string>();
  const todos: WorkingMemoryTodoRef[] = [];
  const seenTodoIds = new Set<string>();
  const summaries: string[] = [];

  const pushItem = (item: WorkingMemoryItemRef) => {
    if (!item.id || seenItemIds.has(item.id) || items.length >= 12) return;
    seenItemIds.add(item.id);
    items.push(item);
  };

  for (const run of toolRuns) {
    if (!run.result || !run.result.ok) continue;

    if (run.result.tool === 'query_data') {
      const data = run.result.data;
      if (data.dataset === 'catalog' && data.mode === 'detail' && data.detail.found && data.detail.item) {
        const it = data.detail.item;
        pushItem({
          id: it.id,
          name: it.name,
          ...(it.zh ? { zh: it.zh } : {}),
          ...(it.market.slug ? { slug: it.market.slug } : {}),
        });
      } else if (data.dataset === 'catalog' && data.mode === 'list') {
        for (const it of data.items.slice(0, 6)) {
          pushItem({ id: it.id, name: it.name, ...(it.zh ? { zh: it.zh } : {}) });
        }
      } else if (data.dataset === 'todos') {
        for (const entry of data.result.items.slice(0, 8)) {
          if (seenTodoIds.has(entry.todo.id)) continue;
          seenTodoIds.add(entry.todo.id);
          todos.push({
            id: entry.todo.id,
            title: entry.todo.title,
            status: entry.evaluation.status,
          });
        }
      }
    } else if (run.result.tool === 'market_read') {
      const m = run.result.data;
      if (m.kind === 'book' && m.result.found && m.result.item) {
        pushItem({
          id: m.result.item.lotusItemId ?? m.result.item.wfmItemId,
          name: m.result.item.nameEn,
          zh: m.result.item.nameZh,
          slug: m.result.item.slug,
        });
      } else if (m.kind === 'my_orders' && !m.result.needsLogin && m.result.analysis) {
        const list = m.result.analysis.orders ?? [];
        for (let i = 0; i < Math.min(12, list.length); i++) {
          const ord = list[i];
          if (!ord.orderId || seenOrderIds.has(ord.orderId)) continue;
          seenOrderIds.add(ord.orderId);
          marketOrders.push({
            index: marketOrders.length + 1,
            orderId: ord.orderId,
            itemName: ord.itemNameZh || ord.itemNameEn || ord.slug || ord.wfmItemId,
            type: ord.type,
            plat: ord.platinum,
            qty: ord.quantity,
          });
        }
      }
    } else if (run.result.tool === 'app_action' && run.result.data.kind === 'todo') {
      const affected = run.result.data.result.affectedTodo;
      if (affected && !seenTodoIds.has(affected.todo.id)) {
        seenTodoIds.add(affected.todo.id);
        todos.push({
          id: affected.todo.id,
          title: affected.todo.title,
          status: affected.evaluation.status,
        });
      }
    } else if (run.result.tool === 'run_planner') {
      const planned = run.result.data;
      if (planned.domain === 'aya_exchange' && planned.result.recommendedRelics.length > 0) {
        const top = planned.result.recommendedRelics[0];
        summaries.push(
          `Aya top pick: ${top.relicBase} (${top.bestPlatPerAya.toFixed(1)}p/Aya, ${top.bestStrategy})`,
        );
      } else if (planned.domain === 'inventory_value') {
        const sets = planned.result.estimatedLiquidPlatinum.completeSetsTotal;
        const dupes = planned.result.estimatedLiquidPlatinum.duplicatesOnlyTotal;
        summaries.push(`Inventory liquid value: complete sets ${sets ?? 0}p, duplicates ${dupes ?? 0}p`);
      }
    }
  }

  const out: TurnWorkingMemory = {};
  if (items.length > 0) out.items = items;
  if (marketOrders.length > 0) out.marketOrders = marketOrders;
  if (todos.length > 0) out.todos = todos;
  if (summaries.length > 0) out.plannerSummary = summaries.join('; ');

  return Object.keys(out).length > 0 ? out : undefined;
}

export function formatWorkingMemoryBlock(memory: TurnWorkingMemory): string {
  const lines: string[] = [];
  if (memory.marketOrders && memory.marketOrders.length > 0) {
    const formatted = memory.marketOrders
      .slice(0, 10)
      .map(
        o =>
          `#${o.index} orderId=${o.orderId} (${o.itemName}, ${o.type} ${o.plat}p ×${o.qty})`,
      )
      .join('; ');
    lines.push(`- Active WM Orders: ${formatted}`);
  }
  if (memory.items && memory.items.length > 0) {
    const formatted = memory.items
      .slice(0, 8)
      .map(it => `${it.zh || it.name} [id=${it.id}${it.slug ? `, slug=${it.slug}` : ''}]`)
      .join('; ');
    lines.push(`- Items: ${formatted}`);
  }
  if (memory.todos && memory.todos.length > 0) {
    const formatted = memory.todos
      .slice(0, 6)
      .map(t => `${t.title} [todoId=${t.id}, status=${t.status}]`)
      .join('; ');
    lines.push(`- Todos: ${formatted}`);
  }
  if (memory.plannerSummary) {
    lines.push(`- Summary: ${memory.plannerSummary}`);
  }
  if (lines.length === 0) return '';
  return `\n\n[Resolved Context Entities]\n${lines.join('\n')}`;
}

export function buildModelMessagesForTurn(params: {
  history: readonly SessionModelInputMessage[];
  newUserPrompt: string;
  rollingSummary?: string | null;
  contextLength?: number;
  maxHistoryTokens?: number;
}): {
  messages: AssembledModelMessage[];
  estimatedTokens: number;
  droppedCount: number;
} {
  const { history, newUserPrompt, rollingSummary, contextLength } = params;
  const effectiveContext =
    typeof contextLength === 'number' && Number.isFinite(contextLength) && contextLength >= 4_000
      ? contextLength
      : 32_000;
  const budget =
    params.maxHistoryTokens ??
    Math.max(2_400, Math.min(16_000, Math.floor(effectiveContext * 0.45)));

  const cleanHistory = history.filter(m => !m.error && m.content.trim().length > 0);
  const assistantIndicesWithMemory = new Set<number>();
  let memorySlotsLeft = 2;
  for (let i = cleanHistory.length - 1; i >= 0 && memorySlotsLeft > 0; i--) {
    if (cleanHistory[i].role === 'assistant' && cleanHistory[i].memory) {
      assistantIndicesWithMemory.add(i);
      memorySlotsLeft -= 1;
    }
  }

  const promptMsg: AssembledModelMessage = { role: 'user', content: newUserPrompt.trim() };
  let usedTokens = estimateTokens(promptMsg.content) + 12;

  const summaryBlock =
    rollingSummary && rollingSummary.trim()
      ? `[Earlier Conversation Summary]\n${rollingSummary.trim()}`
      : '';
  if (summaryBlock) {
    usedTokens += estimateTokens(summaryBlock) + 12;
  }

  const selectedReversed: AssembledModelMessage[] = [];
  let droppedCount = 0;

  for (let i = cleanHistory.length - 1; i >= 0; i--) {
    const msg = cleanHistory[i];
    const memorySuffix =
      assistantIndicesWithMemory.has(i) && msg.memory
        ? formatWorkingMemoryBlock(msg.memory)
        : '';
    const fullContent = `${msg.content.trim()}${memorySuffix}`;
    const cost = estimateTokens(fullContent) + 12;

    if (usedTokens + cost > budget && selectedReversed.length >= 2) {
      droppedCount += i + 1;
      break;
    }
    usedTokens += cost;
    selectedReversed.push({ role: msg.role, content: fullContent });
  }

  const rawAssembled: AssembledModelMessage[] = [];
  if (summaryBlock) {
    rawAssembled.push({ role: 'user', content: summaryBlock });
  }
  for (let i = selectedReversed.length - 1; i >= 0; i--) {
    rawAssembled.push(selectedReversed[i]);
  }
  rawAssembled.push(promptMsg);

  // Coalesce consecutive same-role messages so strict endpoints (e.g. deepseek-reasoner)
  // never receive back-to-back user turns after errored assistant replies or rolling summaries.
  const assembled: AssembledModelMessage[] = [];
  for (const msg of rawAssembled) {
    const prev = assembled[assembled.length - 1];
    if (prev && prev.role === msg.role) {
      prev.content = `${prev.content}\n\n${msg.content}`;
    } else {
      assembled.push({ role: msg.role, content: msg.content });
    }
  }

  // Strict endpoints (Anthropic, deepseek-reasoner) require conversations to start with a user turn.
  while (assembled.length > 1 && assembled[0].role === 'assistant') {
    assembled.shift();
    droppedCount += 1;
  }

  return {
    messages: assembled,
    estimatedTokens: usedTokens,
    droppedCount,
  };
}
