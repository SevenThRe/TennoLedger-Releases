import { invoke } from '@tauri-apps/api/core';
import { native } from './api.ts';
import {
  formatMarketPlanPatch,
  parseWfmOrdersPayload,
  type AssistantMarketProvider,
  type MarketOrderActionPlan,
  type MarketOrderExecutionReceipt,
  type MarketPlanOpOverride,
  type WfmItemRecord,
  type WfmOrderRecord,
  type WfmSessionInfo,
} from './assistantMarketModel.ts';
import { MarketActionGate, marketWriteDefinitelyRejected } from './marketActions.ts';
import { isGroupEndpointUnsupported } from './marketBulkModel.ts';
import { notifyMarketOrdersChanged } from './marketEvents.ts';

type RawMarketSession = {
  connected?: boolean;
  verified?: boolean | null;
  accountId?: string | null;
  ingameName?: string | null;
  platform?: string | null;
  status?: string | null;
  sessionGeneration?: number | null;
};

type MarketEnvelope<T = unknown> = {
  data: T;
  fetchedAt?: string;
};

export type ExecuteMarketOrderPlanResult = {
  receipts: MarketOrderExecutionReceipt[];
  succeededCount: number;
  failedCount: number;
  skippedCount: number;
  uncertainCount: number;
};

const WFM_ITEMS_CACHE_TTL_MS = 10 * 60 * 1000;
const WRITE_PACING_MS = 350;

const wfmItemsCache = new Map<string, { fetchedAt: number; items: WfmItemRecord[] }>();
const planExecutionGate = new MarketActionGate();

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function normalizeSession(raw: RawMarketSession | null | undefined): WfmSessionInfo {
  if (!raw || typeof raw !== 'object') {
    return { connected: false, platform: 'pc' };
  }
  return {
    connected: raw.connected === true,
    verified: raw.verified === true,
    accountId: typeof raw.accountId === 'string' && raw.accountId.trim() ? raw.accountId.trim() : null,
    ingameName: typeof raw.ingameName === 'string' && raw.ingameName.trim() ? raw.ingameName.trim() : null,
    platform: typeof raw.platform === 'string' && raw.platform.trim() ? raw.platform.trim() : 'pc',
    status: typeof raw.status === 'string' ? raw.status : null,
    sessionGeneration: typeof raw.sessionGeneration === 'number' ? raw.sessionGeneration : null,
  };
}

export async function fetchAssistantMarketSession(): Promise<WfmSessionInfo> {
  if (!native) {
    return { connected: false, platform: 'pc' };
  }
  const raw = await invoke<RawMarketSession>('market_session');
  return normalizeSession(raw);
}

async function invokeMarketRead<T>(
  session: WfmSessionInfo,
  action: 'items' | 'book' | 'mine',
  key: string,
  forceRefresh: boolean,
): Promise<MarketEnvelope<T>> {
  if (!native) {
    throw new Error('Warframe.market 实时接口仅在桌面客户端中可用');
  }
  const platform = session.platform || 'pc';
  if (session.connected && session.accountId) {
    return invoke<MarketEnvelope<T>>('market_request_scoped', {
      action,
      key,
      platform,
      body: {},
      expectedAccount: session.accountId,
      expectedPlatform: platform,
      ...(session.sessionGeneration != null ? { expectedGeneration: session.sessionGeneration } : {}),
      forceRefresh,
    });
  }
  if (action === 'mine') {
    throw new Error('请先在 Warframe.market 页面登录已验证账号');
  }
  return invoke<MarketEnvelope<T>>('market_request', {
    action,
    key,
    platform,
    token: '',
    body: {},
  });
}

export async function fetchAssistantWfmItems(session: WfmSessionInfo): Promise<WfmItemRecord[]> {
  const platform = session.platform || 'pc';
  const cached = wfmItemsCache.get(platform);
  if (cached && Date.now() - cached.fetchedAt < WFM_ITEMS_CACHE_TTL_MS && cached.items.length > 0) {
    return cached.items;
  }
  const res = await invokeMarketRead<unknown>(session, 'items', '', false);
  if (!Array.isArray(res?.data)) {
    throw new Error('Warframe.market 物品目录响应格式异常');
  }
  const items = res.data.filter(
    (entry): entry is WfmItemRecord =>
      Boolean(entry) &&
      typeof entry === 'object' &&
      typeof (entry as { id?: unknown }).id === 'string' &&
      typeof (entry as { slug?: unknown }).slug === 'string',
  );
  if (items.length > 0) {
    wfmItemsCache.set(platform, { fetchedAt: Date.now(), items });
  }
  return items;
}

export async function fetchAssistantWfmBook(
  session: WfmSessionInfo,
  slug: string,
): Promise<WfmOrderRecord[]> {
  const res = await invokeMarketRead<unknown>(session, 'book', slug, true);
  return parseWfmOrdersPayload(res?.data);
}

export async function fetchAssistantWfmMyOrders(session: WfmSessionInfo): Promise<WfmOrderRecord[]> {
  if (!session.connected || !session.accountId) {
    throw new Error('尚未登录 Warframe.market 账号');
  }
  if (session.verified !== true) {
    throw new Error('当前 Warframe.market 账号尚未完成游戏内验证');
  }
  const res = await invokeMarketRead<unknown>(session, 'mine', '', true);
  return parseWfmOrdersPayload(res?.data);
}

export function createTauriMarketProvider(): AssistantMarketProvider {
  return {
    getSession: fetchAssistantMarketSession,
    getItems: fetchAssistantWfmItems,
    getBook: fetchAssistantWfmBook,
    getMyOrders: fetchAssistantWfmMyOrders,
  };
}

async function invokeScopedWrite(
  session: WfmSessionInfo,
  action: 'create' | 'update' | 'delete' | 'close' | 'update_group',
  key: string,
  body: Record<string, string | number | boolean>,
): Promise<MarketEnvelope<unknown>> {
  const platform = session.platform || 'pc';
  if (!session.accountId) {
    throw new Error('市场会话缺少账号标识，请重新登录');
  }
  return invoke<MarketEnvelope<unknown>>('market_request_scoped', {
    action,
    key,
    platform,
    body,
    expectedAccount: session.accountId,
    expectedPlatform: platform,
    ...(session.sessionGeneration != null ? { expectedGeneration: session.sessionGeneration } : {}),
  });
}

export async function executeMarketOrderPlan(
  plan: MarketOrderActionPlan,
  selectedOpIds: readonly string[],
  overrides: Readonly<Record<string, MarketPlanOpOverride>> = {},
  onRowProgress?: (receipt: MarketOrderExecutionReceipt) => void,
): Promise<ExecuteMarketOrderPlanResult> {
  let finalResult: ExecuteMarketOrderPlanResult | null = null;

  await planExecutionGate.run(async () => {
    if (!native) {
      throw new Error('提交 Warframe.market 订单变更仅在桌面客户端中可用');
    }

    const freshSession = await fetchAssistantMarketSession();
    if (!freshSession.connected || freshSession.verified !== true) {
      throw new Error(
        'Warframe.market 登录状态已失效或账号未验证，请先重新登录后再提交变更',
      );
    }
    if (!freshSession.accountId || freshSession.accountId !== plan.accountId) {
      throw new Error(
        '当前登录的 Warframe.market 账号与生成方案时不一致，已中止提交以防误操作',
      );
    }
    if (freshSession.platform !== plan.platform) {
      throw new Error(
        '当前 Warframe.market 平台与生成方案时不一致，已中止提交',
      );
    }
    if (
      plan.sessionGeneration != null &&
      freshSession.sessionGeneration != null &&
      freshSession.sessionGeneration !== plan.sessionGeneration
    ) {
      throw new Error(
        'Warframe.market 登录会话已刷新变化，请重新生成方案后再提交',
      );
    }

    const selectedSet = new Set(selectedOpIds);
    const selectedOrderOps = plan.operations.filter(
      op =>
        selectedSet.has(op.opId) &&
        (op.kind === 'update' || op.kind === 'delete' || op.kind === 'close'),
    );
    if (selectedOrderOps.length > 0) {
      const latestOrders = await fetchAssistantWfmMyOrders(freshSession);
      const liveById = new Map(latestOrders.map(row => [row.id, row]));
      for (const op of selectedOrderOps) {
        const live = op.orderId ? liveById.get(op.orderId) : undefined;
        const label = op.itemNameZh || op.itemNameEn || op.orderId || op.opId;
        if (!live) {
          throw new Error(
            `订单「${label}」已不存在或已成交下架，请重新生成挂单方案`,
          );
        }
        const priceChanged =
          op.previousPlatinum != null && live.platinum !== op.previousPlatinum;
        const qtyChanged =
          op.previousQuantity != null && live.quantity !== op.previousQuantity;
        const visChanged =
          op.previousVisible != null && (live.visible !== false) !== op.previousVisible;
        if (priceChanged || qtyChanged || visChanged) {
          throw new Error(
            `订单「${label}」已在其他位置被修改（当前 ${live.platinum}p ×${live.quantity}），已中止提交，请重新生成方案`,
          );
        }
      }
    }

    const receipts: MarketOrderExecutionReceipt[] = [];
    let sentAnyWrite = false;
    let needsRefresh = false;

    for (const op of plan.operations) {
      if (!selectedSet.has(op.opId)) {
        const skipped: MarketOrderExecutionReceipt = {
          opId: op.opId,
          status: 'skipped',
          messageZh: '已取消勾选',
          messageEn: 'Skipped',
        };
        receipts.push(skipped);
        onRowProgress?.(skipped);
        continue;
      }

      onRowProgress?.({
        opId: op.opId,
        status: 'running',
        messageZh: '提交中…',
        messageEn: 'Submitting…',
      });

      let patch: ReturnType<typeof formatMarketPlanPatch>;
      try {
        patch = formatMarketPlanPatch(op, overrides[op.opId]);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const failed: MarketOrderExecutionReceipt = {
          opId: op.opId,
          status: 'failed',
          messageZh: msg,
          messageEn: msg,
        };
        receipts.push(failed);
        onRowProgress?.(failed);
        continue;
      }

      if (sentAnyWrite) {
        await delay(WRITE_PACING_MS);
      }

      let attemptedNetwork = false;
      try {
        attemptedNetwork = true;
        sentAnyWrite = true;

        if (patch.action === 'update_group') {
          const visible = Boolean(patch.body.visible);
          try {
            await invokeScopedWrite(freshSession, 'update_group', 'all', { visible });
            needsRefresh = true;
          } catch (err) {
            if (!isGroupEndpointUnsupported(err)) throw err;
            attemptedNetwork = false;
            const latestOrders = await fetchAssistantWfmMyOrders(freshSession);
            const targets = latestOrders.filter(row => (row.visible !== false) !== visible);
            for (const target of targets) {
              await delay(WRITE_PACING_MS);
              attemptedNetwork = true;
              await invokeScopedWrite(freshSession, 'update', target.id, { visible });
              needsRefresh = true;
            }
          }
          const okReceipt: MarketOrderExecutionReceipt = {
            opId: op.opId,
            status: 'succeeded',
            messageZh: visible ? '全部订单已设为显示' : '全部订单已设为隐藏',
            messageEn: visible ? 'All orders shown' : 'All orders hidden',
          };
          receipts.push(okReceipt);
          onRowProgress?.(okReceipt);
          continue;
        }

        const envelope = await invokeScopedWrite(
          freshSession,
          patch.action,
          patch.key,
          patch.body,
        );
        needsRefresh = true;
        const createdOrderId =
          patch.action === 'create' &&
          envelope?.data &&
          typeof envelope.data === 'object' &&
          typeof (envelope.data as { id?: unknown }).id === 'string'
            ? (envelope.data as { id: string }).id
            : undefined;

        const okReceipt: MarketOrderExecutionReceipt = {
          opId: op.opId,
          status: 'succeeded',
          messageZh: createdOrderId ? `已生效 · #${createdOrderId.slice(0, 6)}` : '已生效',
          messageEn: createdOrderId ? `Done · #${createdOrderId.slice(0, 6)}` : 'Done',
          ...(createdOrderId ? { createdOrderId } : {}),
        };
        receipts.push(okReceipt);
        onRowProgress?.(okReceipt);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const uncertain = attemptedNetwork && !marketWriteDefinitelyRejected(err);
        if (uncertain) needsRefresh = true;
        const errReceipt: MarketOrderExecutionReceipt = {
          opId: op.opId,
          status: uncertain ? 'uncertain' : 'failed',
          messageZh: uncertain ? `${msg}（结果待核对，请刷新订单确认）` : msg,
          messageEn: uncertain ? `${msg} (uncertain — refresh orders to verify)` : msg,
        };
        receipts.push(errReceipt);
        onRowProgress?.(errReceipt);
      }
    }

    if (needsRefresh) {
      await notifyMarketOrdersChanged({ kind: 'mutated', source: 'assistant-market' });
    }

    finalResult = {
      receipts,
      succeededCount: receipts.filter(r => r.status === 'succeeded').length,
      failedCount: receipts.filter(r => r.status === 'failed').length,
      skippedCount: receipts.filter(r => r.status === 'skipped').length,
      uncertainCount: receipts.filter(r => r.status === 'uncertain').length,
    };
  });

  if (!finalResult) {
    throw new Error('已有另一笔市场操作正在提交中，请稍候');
  }
  return finalResult;
}
