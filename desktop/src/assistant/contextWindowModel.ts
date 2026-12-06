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

export type ActionExecutionReceipt = {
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

export type TurnWorkingMemory = {
  items?: WorkingMemoryItemRef[];
  marketOrders?: WorkingMemoryOrderRef[];
  todos?: WorkingMemoryTodoRef[];
  plannerSummary?: string;
  actionReceipts?: ActionExecutionReceipt[];
};

export type SessionModelInputMessage = {
  seq?: number;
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
      } else if (data.dataset === 'foundry') {
        summaries.push(
          `Foundry: ${data.claimableCount} claimable, ${data.craftingCount} crafting (${data.totalJobs} total)`,
        );
      } else if (data.dataset === 'rivens') {
        const sample = (data.rivens ?? [])
          .slice(0, 4)
          .map(r => `${r.weaponName || r.name}${r.letterGrade ? `(${r.letterGrade})` : ''}`)
          .join(', ');
        summaries.push(`Rivens: ${data.totalMatched} matched${sample ? ` [${sample}]` : ''}`);
      } else if (data.dataset === 'shards') {
        const reg = data.colors.reduce((acc, c) => acc + (c.available ?? 0) + (c.equipped ?? 0), 0);
        const tau = data.colors.reduce((acc, c) => acc + (c.availableTau ?? 0) + (c.equippedTau ?? 0), 0);
        summaries.push(
          `Archon Shards: ${reg} regular, ${tau} Tauforged, ${data.stela ?? 0} Stela`,
        );
      } else if (data.dataset === 'vendors') {
        summaries.push(`Vendors: ${data.vendors?.length ?? 0} inspected`);
      } else if (data.dataset === 'mods') {
        summaries.push(`Mods: ${data.totalMatched} matched`);
      } else if (data.dataset === 'ledger') {
        summaries.push(
          `Ledger: rev ${data.filteredSummary.revenue}p, exp ${data.filteredSummary.expenses}p, net ${data.filteredSummary.netFlow}p (${data.filteredSummary.tradeCount} trades)`,
        );
      } else if (data.dataset === 'relics') {
        const count = data.mode === 'list' ? data.totalMatched : data.plan.recommendedRelics.length;
        summaries.push(`Relics: ${count} matched`);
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
      } else if (m.kind === 'riven_search') {
        summaries.push(
          `Riven search (${m.result.weaponName || m.result.weaponSlug || 'query'}): ${m.result.auctions.length} auctions`,
        );
      } else if (m.kind === 'my_auctions') {
        summaries.push(`My Riven auctions: ${m.result.auctions.length} contracts`);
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
      } else if (planned.domain === 'farming') {
        summaries.push(`Farming plan: ${planned.result.missingMaterials?.length ?? 0} missing materials`);
      } else if (planned.domain === 'mastery') {
        summaries.push(
          `Mastery plan: MR ${planned.result.masteryRank ?? '?'}, ${planned.result.ready.length + planned.result.relics.length} picks`,
        );
      } else if (planned.domain === 'mining') {
        summaries.push(`Mining plan: ${planned.result.topMissingMinerals?.length ?? 0} minerals`);
      } else if (planned.domain === 'mods_endo') {
        summaries.push(`Mods/Endo plan: ${planned.result.upgradePlan?.totalEndoNeeded ?? 0} Endo needed`);
      } else if (planned.domain === 'baro_value') {
        summaries.push(`Baro value ranking: ${planned.result.bestValueItems?.length ?? 0} offers`);
      } else if (planned.domain === 'relics') {
        summaries.push(`Relic planner: ${planned.result.recommendedRelics?.length ?? 0} recommendations`);
      }
    } else if ((run.result as { tool?: string }).tool === 'manage_loadouts') {
      const resData = (run.result as { data?: Record<string, unknown> }).data;
      const saved = resData?.saved as { id?: string; title?: string } | undefined;
      const list = Array.isArray(resData?.loadouts) ? (resData.loadouts as { id?: string; title?: string }[]) : [];
      if (saved?.id) {
        summaries.push(`Saved loadout "${saved.title || saved.id}" [loadoutId=${saved.id}]`);
      } else if (list.length > 0) {
        const refs = list.slice(0, 4).map(l => `${l.title || l.id}[loadoutId=${l.id}]`).join(', ');
        summaries.push(`Loadouts: ${refs}`);
      }
    } else if (run.result.tool === 'propose_build_loadout') {
      const { loadout } = run.result.data;
      pushItem({
        id: loadout.equipment.id,
        name: loadout.equipment.name,
        ...(loadout.equipment.zh ? { zh: loadout.equipment.zh } : {}),
      });
      for (const slot of loadout.slots) {
        if (slot.status === 'missing_tradable' && slot.itemId) {
          pushItem({
            id: slot.itemId,
            name: slot.name,
            ...(slot.zh ? { zh: slot.zh } : {}),
            ...(slot.marketSlug ? { slug: slot.marketSlug } : {}),
          });
        }
      }
      const eqLabel = loadout.equipment.zh || loadout.equipment.name;
      summaries.push(
        `Loadout "${loadout.draft.title}" (${eqLabel}): ${loadout.summary.ownedReadyCount} ready, ${loadout.summary.underleveledCount} underleveled, ${loadout.summary.missingTradableCount} missing tradable (~${loadout.summary.estimatedMissingPlatinum}p), ${loadout.estimatedFormaCount} Forma`,
      );
    } else if (run.result.tool === 'web_search') {
      const ws = run.result.data;
      const topUrls = ws.results
        .slice(0, 2)
        .map(r => r.url)
        .filter(Boolean);
      summaries.push(
        topUrls.length > 0
          ? `Web search "${ws.query}": ${topUrls.join(', ')}`
          : `Web search "${ws.query}" (${ws.results.length} results)`,
      );
    } else if (run.result.tool === 'prepare_missing_purchases') {
      const data = run.result.data;
      for (const item of data.items.slice(0, 10)) {
        pushItem({
          id: item.itemId,
          name: item.nameEn,
          ...(item.nameZh ? { zh: item.nameZh } : {}),
          ...(item.slug ? { slug: item.slug } : {}),
        });
      }
      if (data.items.length > 0) {
        summaries.push(`Missing purchase queue "${data.title}": ${data.items.length} tradable items`);
      }
    } else if (run.result.tool === 'propose_market_orders') {
      const plan = run.result.data.plan;
      if (plan) {
        const opRefs: string[] = [];
        for (const op of plan.operations.slice(0, 8)) {
          if (op.orderId && !seenOrderIds.has(op.orderId)) {
            seenOrderIds.add(op.orderId);
            marketOrders.push({
              index: marketOrders.length + 1,
              orderId: op.orderId,
              itemName: op.itemNameZh || op.itemNameEn || op.slug || op.orderId,
              type: op.orderType === 'buy' ? 'buy' : 'sell',
              plat: op.platinum ?? 0,
              qty: op.quantity ?? 1,
            });
          }
          if (op.lotusItemId || op.wfmItemId) {
            pushItem({
              id: op.lotusItemId || op.wfmItemId || op.slug || op.opId,
              name: op.itemNameEn || op.slug || op.opId,
              ...(op.itemNameZh ? { zh: op.itemNameZh } : {}),
              ...(op.slug ? { slug: op.slug } : {}),
            });
          }
          opRefs.push(
            `${op.kind}${op.orderId ? `[orderId=${op.orderId}]` : op.slug ? `[slug=${op.slug}]` : ''}`,
          );
        }
        summaries.push(
          `Market order plan [planId=${plan.planId}]: ${opRefs.join(', ') || `${plan.operations.length} ops`}`,
        );
      }
    } else if (run.result.tool === 'propose_app_actions') {
      const plan = run.result.data.plan;
      if (plan) {
        const opRefs = plan.operations
          .slice(0, 6)
          .map(op => `${op.kind}${op.targetId ? `[targetId=${op.targetId}]` : ''}`)
          .join(', ');
        summaries.push(
          `App proposal "${plan.title}" [planId=${plan.planId}]: ${opRefs || `${plan.operations.length} ops`}`,
        );
      }
    } else if (run.result.tool === 'manage_arbitrations') {
      const arb = run.result.data;
      const runIds: string[] = [];
      const payload = arb.data;
      if (payload && typeof payload === 'object') {
        const rec = payload as Record<string, unknown>;
        const directId =
          typeof rec.runId === 'string'
            ? rec.runId
            : typeof rec.id === 'string'
              ? rec.id
              : '';
        if (directId) runIds.push(`runId=${directId}`);
        const list = Array.isArray(rec.runs)
          ? rec.runs
          : Array.isArray(rec.history)
            ? rec.history
            : Array.isArray(payload)
              ? payload
              : [];
        for (const item of list.slice(0, 5)) {
          if (item && typeof item === 'object') {
            const r = item as Record<string, unknown>;
            const id = typeof r.id === 'string' ? r.id : typeof r.runId === 'string' ? r.runId : '';
            const node = typeof r.node === 'string' ? r.node : '';
            if (id) runIds.push(node ? `${node}[runId=${id}]` : `runId=${id}`);
          }
        }
      }
      if (arb.proposalPlan) {
        for (const op of arb.proposalPlan.operations.slice(0, 4)) {
          if (op.targetId) runIds.push(`runId=${op.targetId}`);
        }
      }
      summaries.push(
        `Arbitrations (${arb.action})${runIds.length > 0 ? `: ${runIds.join(', ')}` : arb.summary ? `: ${arb.summary}` : ''}`,
      );
    } else if (run.result.tool === 'manage_alerts_and_snipers') {
      const alerts = run.result.data;
      const refs: string[] = [];
      const payload = alerts.data;
      if (payload && typeof payload === 'object') {
        const list = Array.isArray(payload)
          ? payload
          : Array.isArray((payload as { rules?: unknown[] }).rules)
            ? (payload as { rules: unknown[] }).rules
            : Array.isArray((payload as { snipers?: unknown[] }).snipers)
              ? (payload as { snipers: unknown[] }).snipers
              : [];
        for (const item of list.slice(0, 5)) {
          if (item && typeof item === 'object') {
            const r = item as Record<string, unknown>;
            const id = typeof r.id === 'string' ? r.id : typeof r.ruleId === 'string' ? r.ruleId : '';
            const label =
              typeof r.weaponSlug === 'string'
                ? r.weaponSlug
                : typeof r.name === 'string'
                  ? r.name
                  : '';
            if (id) refs.push(label ? `${label}[ruleId=${id}]` : `ruleId=${id}`);
          }
        }
      }
      if (alerts.proposalPlan) {
        refs.push(`planId=${alerts.proposalPlan.planId}`);
      }
      summaries.push(
        `Alerts/${alerts.domain} (${alerts.action})${refs.length > 0 ? `: ${refs.join(', ')}` : ''}`,
      );
    } else if (run.result.tool === 'manage_memory') {
      const memData = run.result.data as Record<string, unknown>;
      const memRefs: string[] = [];
      const collectMemory = (obj: unknown) => {
        if (!obj || typeof obj !== 'object') return;
        const r = obj as Record<string, unknown>;
        if (typeof r.id === 'string' && r.id.trim()) {
          const content = typeof r.content === 'string' ? r.content.slice(0, 40) : '';
          memRefs.push(content ? `${content}[memoryId=${r.id}]` : `memoryId=${r.id}`);
        }
      };
      const payload = memData.payload;
      if (Array.isArray(payload)) {
        for (const entry of payload.slice(0, 6)) collectMemory(entry);
      } else if (payload && typeof payload === 'object') {
        const p = payload as Record<string, unknown>;
        collectMemory(p);
        if (p.entry) collectMemory(p.entry);
        if (p.saved) collectMemory(p.saved);
        if (Array.isArray(p.memories)) {
          for (const entry of p.memories.slice(0, 6)) collectMemory(entry);
        }
        if (Array.isArray(p.entries)) {
          for (const entry of p.entries.slice(0, 6)) collectMemory(entry);
        }
        if (Array.isArray(p.removedIds)) {
          for (const id of p.removedIds.slice(0, 6)) {
            if (typeof id === 'string' && id.trim()) memRefs.push(`removed[memoryId=${id}]`);
          }
        }
      }
      const action = typeof memData.action === 'string' ? memData.action : 'list';
      summaries.push(
        `Memory (${action})${memRefs.length > 0 ? `: ${memRefs.slice(0, 6).join(', ')}` : ''}`,
      );
    } else if (run.result.tool === 'compare_riven_rolls') {
      const cmp = run.result.data;
      summaries.push(
        `Riven compare (${cmp.weapon}): winner=${cmp.winner} (A ${cmp.rollA.grade} ${cmp.rollA.score} vs B ${cmp.rollB.grade} ${cmp.rollB.score})`,
      );
    } else if (run.result.tool === 'search_past_sessions') {
      const ss = run.result.data as Record<string, unknown>;
      const hits = Array.isArray(ss.hits) ? ss.hits : [];
      const refs = hits
        .slice(0, 5)
        .map(h => {
          if (!h || typeof h !== 'object') return '';
          const rec = h as Record<string, unknown>;
          const id =
            typeof rec.sessionId === 'string'
              ? rec.sessionId
              : typeof rec.id === 'string'
                ? rec.id
                : '';
          const title = typeof rec.title === 'string' ? rec.title.slice(0, 40) : '';
          return id ? (title ? `"${title}"[sessionId=${id}]` : `sessionId=${id}`) : '';
        })
        .filter(Boolean);
      const q = typeof ss.query === 'string' ? ss.query : '';
      summaries.push(
        `Past sessions "${q}": ${refs.length > 0 ? refs.join(', ') : `${hits.length} hits`}`,
      );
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
  if (memory.actionReceipts && memory.actionReceipts.length > 0) {
    const formatted = memory.actionReceipts
      .slice(-6)
      .map(
        r =>
          `[${r.kind}:${r.phase}] "${r.title}" (ok=${r.succeededCount}, failed=${r.failedCount}, skipped=${r.skippedCount}${r.summary ? `; ${r.summary}` : ''})`,
      )
      .join('; ');
    lines.push(`- User Action Receipts: ${formatted}`);
  }
  if (memory.plannerSummary) {
    lines.push(`- Summary: ${memory.plannerSummary}`);
  }
  if (lines.length === 0) return '';
  return `\n\n[Resolved Context Entities]\n${lines.join('\n')}`;
}

function condenseSingleLine(text: string, maxLen: number): string {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export function buildDeterministicRollingSummary(params: {
  droppedMessages: readonly SessionModelInputMessage[];
  existingSummary?: string | null;
  maxChars?: number;
}): string {
  const maxChars = Math.max(120, Math.min(2_000, Math.round(params.maxChars ?? 900)));
  const lines: string[] = [];
  const seen = new Set<string>();

  const pushLine = (raw: string) => {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    lines.push(clean);
  };

  if (params.existingSummary && params.existingSummary.trim()) {
    for (const part of params.existingSummary.split(/\r?\n/)) {
      pushLine(part);
    }
  }

  for (const msg of params.droppedMessages) {
    if (msg.error || !msg.content.trim()) continue;
    if (msg.role === 'user') {
      pushLine(`U: ${condenseSingleLine(msg.content, 92)}`);
      continue;
    }

    const firstMeaningful =
      msg.content
        .split(/\r?\n/)
        .map(l => l.trim())
        .find(l => l.length > 0 && !l.startsWith('```')) ?? msg.content;
    const conclusion = condenseSingleLine(firstMeaningful, 110);
    if (conclusion) {
      pushLine(`A: ${conclusion}`);
    }

    if (msg.memory) {
      const entityParts: string[] = [];
      if (msg.memory.items && msg.memory.items.length > 0) {
        const names = msg.memory.items
          .slice(0, 4)
          .map(it => `${it.zh || it.name}${it.slug ? `(${it.slug})` : ''}`);
        entityParts.push(`Items: ${names.join(', ')}`);
      }
      if (msg.memory.marketOrders && msg.memory.marketOrders.length > 0) {
        const orders = msg.memory.marketOrders
          .slice(0, 3)
          .map(o => `#${o.index} ${o.itemName} ${o.plat}p`);
        entityParts.push(`Orders: ${orders.join(', ')}`);
      }
      if (msg.memory.todos && msg.memory.todos.length > 0) {
        const todos = msg.memory.todos.slice(0, 3).map(t => `${t.title}[${t.status}]`);
        entityParts.push(`Todos: ${todos.join(', ')}`);
      }
      if (msg.memory.actionReceipts && msg.memory.actionReceipts.length > 0) {
        const receipts = msg.memory.actionReceipts
          .slice(-3)
          .map(r => `${r.title}[${r.phase}:${r.succeededCount}/${r.failedCount}/${r.skippedCount}]`);
        entityParts.push(`Receipts: ${receipts.join(', ')}`);
      }
      if (msg.memory.plannerSummary) {
        entityParts.push(condenseSingleLine(msg.memory.plannerSummary, 140));
      }
      if (entityParts.length > 0) {
        pushLine(`Entities: ${condenseSingleLine(entityParts.join(' | '), 180)}`);
      }
    }
  }

  if (lines.length === 0) return '';

  const joined = lines.join('\n');
  if (joined.length <= maxChars) return joined;

  // Keep the most recent lines within maxChars so active context stays freshest.
  const keptReversed: string[] = [];
  let total = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const extra = keptReversed.length > 0 ? 1 : 0;
    if (total + extra + line.length <= maxChars) {
      keptReversed.push(line);
      total += extra + line.length;
    } else if (keptReversed.length === 0) {
      keptReversed.push(condenseSingleLine(line, maxChars));
      break;
    } else {
      break;
    }
  }
  return keptReversed.reverse().join('\n');
}

const RETRY_CONTINUATION_PROMPT_RE =
  /^(?:再试一次|重试|再试|再查一次|再查|继续|接着|再来一次|重新生成|刚才那个|上面那个|继续刚才|retry|try\s+again|again|continue|go\s+on|same\s+question|one\s+more\s+time)(?:[\s!！。.~～?？]|.{0,12}$)/i;

function isRetryOrContinuationPrompt(prompt: string): boolean {
  const clean = prompt.trim();
  if (!clean || clean.length > 36) return false;
  return RETRY_CONTINUATION_PROMPT_RE.test(clean);
}

export function buildModelMessagesForTurn(params: {
  history: readonly SessionModelInputMessage[];
  newUserPrompt: string;
  rollingSummary?: string | null;
  summaryUptoSeq?: number;
  contextLength?: number;
  maxHistoryTokens?: number;
}): {
  messages: AssembledModelMessage[];
  estimatedTokens: number;
  budgetTokens: number;
  droppedCount: number;
  droppedMessages: SessionModelInputMessage[];
} {
  const { history, newUserPrompt, rollingSummary, summaryUptoSeq, contextLength } = params;
  const effectiveContext =
    typeof contextLength === 'number' && Number.isFinite(contextLength) && contextLength >= 4_000
      ? contextLength
      : 32_000;
  const budget =
    params.maxHistoryTokens ??
    Math.max(2_400, Math.min(16_000, Math.floor(effectiveContext * 0.45)));

  const summaryBlock =
    rollingSummary && rollingSummary.trim()
      ? `[Earlier Conversation Summary]\n${rollingSummary.trim()}`
      : '';
  const effectiveSummaryUptoSeq =
    summaryBlock && typeof summaryUptoSeq === 'number' && Number.isFinite(summaryUptoSeq) && summaryUptoSeq > 0
      ? summaryUptoSeq
      : 0;

  const keepImmediatelyPrecedingFailedUser = isRetryOrContinuationPrompt(newUserPrompt);
  const droppedFailedUserIndices = new Set<number>();
  const keptRetryUserIndices = new Set<number>();
  for (let i = 0; i < history.length - 1; i++) {
    if (history[i].role === 'user' && history[i + 1].role === 'assistant' && history[i + 1].error) {
      const isImmediatelyPreceding = i + 1 === history.length - 1;
      if (isImmediatelyPreceding && keepImmediatelyPrecedingFailedUser) {
        keptRetryUserIndices.add(i);
      } else {
        droppedFailedUserIndices.add(i);
      }
    }
  }

  const cleanHistory: Array<{ msg: SessionModelInputMessage; followedByError: boolean }> = [];
  for (let i = 0; i < history.length; i++) {
    if (droppedFailedUserIndices.has(i)) continue;
    const m = history[i];
    if (
      !m.error &&
      m.content.trim().length > 0 &&
      (effectiveSummaryUptoSeq === 0 || typeof m.seq !== 'number' || m.seq > effectiveSummaryUptoSeq)
    ) {
      cleanHistory.push({ msg: m, followedByError: keptRetryUserIndices.has(i) });
    }
  }
  const assistantIndicesWithMemory = new Set<number>();
  let memorySlotsLeft = 4;
  for (let i = cleanHistory.length - 1; i >= 0 && memorySlotsLeft > 0; i--) {
    if (cleanHistory[i].msg.role === 'assistant' && cleanHistory[i].msg.memory) {
      assistantIndicesWithMemory.add(i);
      memorySlotsLeft -= 1;
    }
  }

  const promptMsg: AssembledModelMessage = { role: 'user', content: newUserPrompt.trim() };
  let usedTokens = estimateTokens(promptMsg.content) + 12;

  if (summaryBlock) {
    usedTokens += estimateTokens(summaryBlock) + 12;
  }

  const selectedReversed: Array<AssembledModelMessage & { followedByError?: boolean }> = [];
  let droppedCount = 0;
  let droppedEndExclusive = 0;

  for (let i = cleanHistory.length - 1; i >= 0; i--) {
    const { msg, followedByError } = cleanHistory[i];
    const memorySuffix =
      assistantIndicesWithMemory.has(i) && msg.memory
        ? formatWorkingMemoryBlock(msg.memory)
        : '';
    const trimmedContent = msg.content.trim();
    const fullContent =
      msg.role === 'user' && followedByError
        ? `[Earlier failed turn — do not re-run tools or answer unless the latest request explicitly continues it]\n${trimmedContent}`
        : `${trimmedContent}${memorySuffix}`;
    const cost = estimateTokens(fullContent) + 12;

    if (usedTokens + cost > budget && selectedReversed.length >= 2) {
      droppedCount += i + 1;
      droppedEndExclusive = i + 1;
      break;
    }
    usedTokens += cost;
    selectedReversed.push({ role: msg.role, content: fullContent, followedByError });
  }

  const droppedMessages: SessionModelInputMessage[] =
    droppedEndExclusive > 0 ? cleanHistory.slice(0, droppedEndExclusive).map(e => e.msg) : [];

  // Strict endpoints (Anthropic, deepseek-reasoner) require conversations to start with a user turn.
  // Drop leading assistant messages BEFORE coalescing so every dropped message is recorded accurately.
  if (!summaryBlock) {
    while (
      selectedReversed.length > 0 &&
      selectedReversed[selectedReversed.length - 1].role === 'assistant'
    ) {
      selectedReversed.pop();
      droppedCount += 1;
      if (
        droppedEndExclusive < cleanHistory.length &&
        cleanHistory[droppedEndExclusive]?.msg.role === 'assistant'
      ) {
        droppedMessages.push(cleanHistory[droppedEndExclusive].msg);
        droppedEndExclusive += 1;
      }
    }
  }

  const rawAssembled: Array<AssembledModelMessage & { followedByError?: boolean; isCurrentPrompt?: boolean }> = [];
  if (summaryBlock) {
    rawAssembled.push({ role: 'user', content: summaryBlock });
  }
  for (let i = selectedReversed.length - 1; i >= 0; i--) {
    rawAssembled.push(selectedReversed[i]);
  }
  rawAssembled.push({ ...promptMsg, isCurrentPrompt: true });

  // Coalesce consecutive same-role messages so strict endpoints (e.g. deepseek-reasoner)
  // never receive back-to-back user turns after errored assistant replies or rolling summaries.
  const assembled: AssembledModelMessage[] = [];
  let prevWasFailedUser = false;
  for (const msg of rawAssembled) {
    const prev = assembled[assembled.length - 1];
    if (prev && prev.role === msg.role) {
      const nextChunk =
        msg.isCurrentPrompt && prevWasFailedUser
          ? `[Current Operator Request]\n${msg.content}`
          : msg.content;
      prev.content = `${prev.content}\n\n${nextChunk}`;
    } else {
      assembled.push({ role: msg.role, content: msg.content });
    }
    prevWasFailedUser = Boolean(msg.followedByError);
  }

  return {
    messages: assembled,
    estimatedTokens: usedTokens,
    budgetTokens: budget,
    droppedCount,
    droppedMessages,
  };
}
