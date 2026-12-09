/**
 * Pure domain models & tiered-safety dispatchers for TennoLedger full-software
 * agentic capabilities (Arbitrations, Live Telemetry, Riven Comps, Alerts/Snipers,
 * Window/HUD Control, Sync, Routine Checkoffs, and Tier-2 Confirmation Proposals).
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */

import { searchText } from '../searchText.ts';

export const APP_ACTION_PROPOSAL_KINDS = [
  'riven_auction_create',
  'riven_auction_update',
  'riven_auction_close',
  'confirm_trade',
  'delete_arbitration_run',
  'delete_loadout',
  'update_alert_subscriptions',
  'update_riven_snipers',
  'update_overlay_prefs',
  'send_trade_reputation',
  'collector_toggle',
  'export_data',
  'ledger_delete_entry',
  'trade_inbox_dismiss',
] as const;

export const APP_OPEN_ITEM_DETAIL_EVENT = 'tennoledger-open-item-detail';
export const APP_LANGUAGE_UPDATED_EVENT = 'language-updated';
export const ORDIS_UI_SPOTLIGHT_EVENT = 'tennoledger:ordis-ui-spotlight';
export const ORDIS_UI_SPOTLIGHT_TAURI_EVENT = 'tennoledger:ordis-ui-spotlight';

export type OrdisUiSpotlightDetail = {
  targetSelector: string;
  page?: string;
  labelZh: string;
  labelEn: string;
  durationMs: number;
};

export type WikiArticleSummaryResult = {
  url: string;
  title: string;
  summary: string;
  sections: string[];
  sourceHost: string;
};

export function resolveOrdisSpotlightSelector(rawTarget: string): string {
  const clean = rawTarget.trim();
  if (!clean) return '';
  if (clean.startsWith('[') || clean.startsWith('.') || clean.startsWith('#')) {
    return clean;
  }
  const escaped = clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  if (/^[A-Za-z0-9_-]+$/.test(clean)) {
    return `[data-ordis-target="${escaped}"], [data-page="${escaped}"], #${escaped}`;
  }
  return `[data-ordis-target="${escaped}"]`;
}

export type AppExportKind =
  | 'backup'
  | 'inventory'
  | 'arbitration-json'
  | 'stats-csv'
  | 'trades-csv';

export const SAFE_DIRECT_APP_PREF_KEYS = [
  'warnOnClose',
  'closeAction',
  'launchOnSecondary',
  'statsTabEnabled',
  'rememberMarketStatus',
  'fullInventoryExperienceEnabled',
  'takeRankIntoAccount',
] as const;

export type AppPreferencePatchInput = {
  theme?: string;
  accent?: 'violet' | 'mint' | 'blue';
  language?: 'zh' | 'zh-CN' | 'en' | 'follow-warframe';
  reducedMotion?: boolean;
  uiZoom?: number;
  perfMonitor?: boolean;
  ordisVoice?: Record<string, unknown>;
  ordisReactions?: Record<string, unknown>;
  ordisIdleChatter?: Record<string, unknown>;
  ordisChoreography?: Record<string, unknown>;
  appPrefs?: Record<string, unknown>;
};

export type AppActionProposalOpKind = (typeof APP_ACTION_PROPOSAL_KINDS)[number];
export type AppActionRiskLevel = 'external' | 'destructive' | 'config';

export type AppActionProposalOperation = {
  opId: string;
  kind: AppActionProposalOpKind;
  risk: AppActionRiskLevel;
  targetId?: string;
  label: string;
  summary: string;
  payload: Record<string, unknown>;
  warnings: string[];
};

export type AppActionProposalPlan = {
  planId: string;
  title: string;
  summaryZh: string;
  summaryEn: string;
  accountScope?: string;
  operations: AppActionProposalOperation[];
  rejected: { index: number; reason: string }[];
};

export type AppActionExecutionReceipt = {
  opId: string;
  status: 'succeeded' | 'failed';
  cancelled?: boolean;
  messageZh: string;
  messageEn: string;
};

export type RawAppProposalOpInput = {
  kind: AppActionProposalOpKind;
  targetId?: string;
  label?: string;
  summary?: string;
  payload?: Record<string, unknown>;
};

export type ExtendedAppControlResult = {
  kind:
    | 'sync_inventory'
    | 'window_control'
    | 'routine_check'
    | 'system_status'
    | 'switch_account'
    | 'update_app_preference'
    | 'check_app_update'
    | 'open_item_detail'
    | 'highlight_ui';
  ok: boolean;
  summary: string;
  data?: Record<string, unknown>;
};

export type ArbitrationToolResult = {
  action: string;
  summary: string;
  data?: unknown;
  proposalPlan?: AppActionProposalPlan;
};

export type AlertsSniperToolResult = {
  domain: string;
  action: string;
  summary: string;
  data?: unknown;
  proposalPlan?: AppActionProposalPlan;
};

export type ProposalTargetPreview = {
  found: boolean;
  summaryZh: string;
  summaryEn: string;
};

export type AppCapabilitiesHooks = {
  readInventoryChanges?: () => Promise<unknown>;
  readTradeInbox?: () => Promise<unknown>;
  readRoutineState?: () => Promise<unknown>;
  toggleRoutineCheck?: (params: {
    taskId: string;
    resetKey?: string;
    done?: boolean;
  }) => Promise<Record<string, unknown>>;
  syncInventory?: () => Promise<Record<string, unknown>>;
  controlWindow?: (params: {
    target: 'todo_hud' | 'arbitration_live' | 'ordis_float' | 'main_window' | 'overlay_preview';
    action: 'open' | 'hide' | 'toggle' | 'focus' | 'status';
    overlayKind?: string;
  }) => Promise<Record<string, unknown>>;
  readSystemStatus?: () => Promise<Record<string, unknown>>;
  switchAccount?: (scope: string) => Promise<Record<string, unknown>>;
  updateAppPreference?: (patch: AppPreferencePatchInput) => Promise<Record<string, unknown>>;
  checkAppUpdate?: (params?: { includeNetworkCheck?: boolean }) => Promise<Record<string, unknown>>;
  openItemDetail?: (params: {
    itemId?: string;
    query?: string;
    page?: string;
  }) => Promise<Record<string, unknown>>;
  spotlightUi?: (params: {
    spotlightTarget: string;
    page?: string;
    spotlightLabel?: string;
    durationMs?: number;
  }) => Promise<Record<string, unknown>>;
  fetchWikiArticleSummary?: (params: {
    url: string;
    title?: string;
    lang?: 'zh' | 'en';
  }) => Promise<WikiArticleSummaryResult | null>;
  readMarketAnalytics?: (platform?: string) => Promise<unknown>;
  readRivenComps?: (params: {
    weaponSlug: string;
    weaponQuery?: string;
    positiveStats?: readonly string[];
    negativeStats?: readonly string[];
  }) => Promise<unknown>;
  resolveRivenWeaponSlug?: (weaponQuery: string) => { slug: string; name?: string } | null;
  arbitrationAction?: (params: {
    action: 'status' | 'history' | 'run_detail' | 'node_notes' | 'save_node_note' | 'open_live' | 'hide_live';
    runId?: string;
    node?: string;
    note?: string;
    query?: string;
    limit?: number;
  }) => Promise<unknown>;
  alertsAction?: (params: {
    domain: 'world_subscriptions' | 'bounty_subscriptions' | 'riven_sniper' | 'overlay_prefs';
    action: 'list' | 'test_notification';
  }) => Promise<unknown>;
  inspectAppProposalTarget?: (
    op: AppActionProposalOperation,
  ) => Promise<ProposalTargetPreview | null>;
  executeAppProposalOp?: (op: AppActionProposalOperation) => Promise<{
    ok: boolean;
    cancelled?: boolean;
    messageZh: string;
    messageEn: string;
  }>;
  memoryAction?: (params: {
    action: 'list' | 'remember' | 'forget';
    id?: string;
    category?: 'preference' | 'goal' | 'playstyle' | 'fact' | 'milestone';
    content?: string;
    importance?: number;
    pinned?: boolean;
    query?: string;
    limit?: number;
  }) => Promise<unknown>;
  goalsAction?: (params: {
    action: 'list' | 'create' | 'complete' | 'pause' | 'delete';
    id?: string;
    title?: string;
    goalType?: 'price_watch' | 'farm_target' | 'mastery_target' | 'craft_target' | 'custom';
    target?: Record<string, unknown>;
    status?: 'active' | 'paused' | 'completed';
    progressSummary?: string;
    limit?: number;
  }) => Promise<unknown>;
  searchPastSessions?: (params: {
    query: string;
    limit?: number;
  }) => Promise<unknown>;
  inspectGameScreen?: (params: {
    reason?: string;
    focus?: 'build' | 'riven' | 'relic' | 'trade' | 'general';
  }) => Promise<Record<string, unknown>>;
};

export function classifyAppProposalRisk(kind: AppActionProposalOpKind): AppActionRiskLevel {
  switch (kind) {
    case 'riven_auction_create':
    case 'riven_auction_update':
    case 'riven_auction_close':
    case 'send_trade_reputation':
      return 'external';
    case 'delete_arbitration_run':
    case 'delete_loadout':
    case 'ledger_delete_entry':
    case 'trade_inbox_dismiss':
      return 'destructive';
    case 'confirm_trade':
    case 'update_alert_subscriptions':
    case 'update_riven_snipers':
    case 'update_overlay_prefs':
    case 'collector_toggle':
    case 'export_data':
      return 'config';
  }
}

function defaultProposalLabel(
  kind: AppActionProposalOpKind,
  targetId: string | undefined,
  en: boolean,
): string {
  switch (kind) {
    case 'riven_auction_create':
      return en
        ? targetId
          ? `Create WFM Riven Auction (${targetId})`
          : 'Create WFM Riven Auction'
        : targetId
          ? `创建 WFM 紫卡拍卖（${targetId}）`
          : '创建 WFM 紫卡拍卖';
    case 'riven_auction_update':
      return en
        ? targetId
          ? `Update WFM Riven Auction (${targetId})`
          : 'Update WFM Riven Auction'
        : targetId
          ? `更新 WFM 紫卡拍卖（${targetId}）`
          : '更新 WFM 紫卡拍卖';
    case 'riven_auction_close':
      return en
        ? targetId
          ? `Close WFM Riven Auction (${targetId})`
          : 'Close WFM Riven Auction'
        : targetId
          ? `关闭 WFM 紫卡拍卖（${targetId}）`
          : '关闭 WFM 紫卡拍卖';
    case 'confirm_trade':
      return en
        ? targetId
          ? `Confirm Trade into Ledger (${targetId})`
          : 'Confirm Trade into Ledger'
        : targetId
          ? `确认交易写入账本（${targetId}）`
          : '确认交易写入账本';
    case 'delete_arbitration_run':
      return en
        ? targetId
          ? `Delete Arbitration Run (${targetId})`
          : 'Delete Arbitration Run'
        : targetId
          ? `删除仲裁历史记录（${targetId}）`
          : '删除仲裁历史记录';
    case 'delete_loadout':
      return en
        ? targetId
          ? `Delete Saved Loadout (${targetId})`
          : 'Delete Saved Loadout'
        : targetId
          ? `删除已保存配卡（${targetId}）`
          : '删除已保存配卡';
    case 'update_alert_subscriptions':
      return en ? 'Update World & Bounty Alert Subscriptions' : '更新始源星系与赏金提醒订阅';
    case 'update_riven_snipers':
      return en ? 'Update Riven Sniper Watch Rules' : '更新紫卡蹲点监控规则';
    case 'update_overlay_prefs':
      return en ? 'Update In-Game Overlay Preferences' : '更新游戏内浮窗设置';
    case 'send_trade_reputation':
      return en
        ? targetId
          ? `Send +1 WFM Reputation (${targetId})`
          : 'Send +1 WFM Reputation'
        : targetId
          ? `发送 +1 WFM 交易好评（${targetId}）`
          : '发送 +1 WFM 交易好评';
    case 'collector_toggle':
      return en ? 'Toggle Game Data Collector' : '切换游戏数据采集器开关';
    case 'export_data':
      return en
        ? targetId
          ? `Export TennoLedger Data (${targetId})`
          : 'Export TennoLedger Data'
        : targetId
          ? `导出 TennoLedger 数据（${targetId}）`
          : '导出 TennoLedger 数据';
    case 'ledger_delete_entry':
      return en
        ? targetId
          ? `Delete Ledger Entry (${targetId})`
          : 'Delete Ledger Entry'
        : targetId
          ? `删除交易账目记录（${targetId}）`
          : '删除交易账目记录';
    case 'trade_inbox_dismiss':
      return en
        ? targetId
          ? `Dismiss Trade Inbox Candidate (${targetId})`
          : 'Dismiss Trade Inbox Candidate'
        : targetId
          ? `忽略交易收件箱候选（${targetId}）`
          : '忽略交易收件箱候选';
  }
}

/**
 * Unified target-ID extractor shared across proposal validation, UI anti-spoofing cards,
 * and runtime execution so validation and execution can never disagree on which ID is acted on.
 */
export function resolveProposalTargetId(input: {
  kind: AppActionProposalOpKind;
  targetId?: string;
  payload?: Record<string, unknown>;
}): string | undefined {
  const direct = typeof input.targetId === 'string' ? input.targetId.trim() : '';
  if (direct) return direct;
  const payload = input.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const candidateKeys: Record<AppActionProposalOpKind, readonly string[]> = {
    riven_auction_create: ['key', 'auctionId', 'id'],
    riven_auction_update: ['auctionId', 'key', 'id'],
    riven_auction_close: ['auctionId', 'key', 'id'],
    confirm_trade: ['tradeId', 'id'],
    delete_arbitration_run: ['runId', 'id'],
    delete_loadout: ['loadoutId', 'id'],
    update_alert_subscriptions: ['domain', 'id'],
    update_riven_snipers: ['id', 'removeId', 'toggleId', 'markReadId'],
    update_overlay_prefs: ['domain', 'id'],
    send_trade_reputation: ['key', 'partner', 'id'],
    collector_toggle: ['id'],
    export_data: ['kind', 'id'],
    ledger_delete_entry: ['entryId', 'tradeId', 'id'],
    trade_inbox_dismiss: ['candidateId', 'tradeId', 'id'],
  };
  for (const key of candidateKeys[input.kind] ?? ['id']) {
    const val = payload[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
}

function cleanPreviewText(raw: unknown, maxLen = 48): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, maxLen);
}

function formatPreviewDate(raw: unknown): string {
  if (typeof raw === 'string' && raw.trim()) {
    const iso = raw.trim();
    const dateMatch = iso.match(/^(\d{4}-\d{2}-\d{2})/);
    if (dateMatch) return dateMatch[1];
    return iso.slice(0, 16);
  }
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    try {
      return new Date(ms).toISOString().slice(0, 10);
    } catch {
      return '';
    }
  }
  return '';
}

/**
 * Pure bilingual formatter for locally verified destructive-target records.
 * Used by `AppActionProposalCard` so users verify actual local data instead of trusting LLM labels.
 */
export function formatVerifiedProposalRecordPreview(
  kind: AppActionProposalOpKind,
  record: Record<string, unknown> | null | undefined,
): ProposalTargetPreview {
  if (!record) {
    return {
      found: false,
      summaryZh: '本地未找到对应记录（目标 ID 可能无效或已被删除）',
      summaryEn: 'Record not found locally (target ID may be invalid or already removed)',
    };
  }

  if (kind === 'ledger_delete_entry') {
    const item =
      cleanPreviewText(record.item) ||
      cleanPreviewText(record.name) ||
      cleanPreviewText(record.title) ||
      cleanPreviewText(record.notes) ||
      cleanPreviewText(record.from);
    const tradeType = cleanPreviewText(record.type || record.kind || record.side).toLowerCase();
    const typeZh =
      tradeType === 'sell' || tradeType === 'sale'
        ? '卖出'
        : tradeType === 'buy' || tradeType === 'purchase'
          ? '买入'
          : tradeType === 'exchange'
            ? '兑换'
            : '账目';
    const typeEn =
      tradeType === 'sell' || tradeType === 'sale'
        ? 'Sell'
        : tradeType === 'buy' || tradeType === 'purchase'
          ? 'Buy'
          : tradeType === 'exchange'
            ? 'Exchange'
            : 'Entry';
    const platRaw = record.platinum ?? record.plat ?? record.price ?? record.netPlat;
    const plat = typeof platRaw === 'number' && Number.isFinite(platRaw) ? `${platRaw}p` : '';
    const date = formatPreviewDate(record.date ?? record.timestamp ?? record.createdAt);
    const zhParts = [typeZh, item, plat, date].filter(Boolean);
    const enParts = [typeEn, item, plat, date].filter(Boolean);
    return {
      found: true,
      summaryZh: zhParts.join(' · ') || '已核验本地账目记录',
      summaryEn: enParts.join(' · ') || 'Verified local ledger entry',
    };
  }

  if (kind === 'delete_loadout') {
    const title = cleanPreviewText(record.title) || cleanPreviewText(record.name);
    const equip = cleanPreviewText(record.equipmentName) || cleanPreviewText(record.equipment);
    const updated = formatPreviewDate(record.updatedAtMs ?? record.updatedAt);
    const parts = [title, equip, updated].filter(Boolean);
    return {
      found: true,
      summaryZh: parts.join(' · ') || '已核验本地配卡方案',
      summaryEn: parts.join(' · ') || 'Verified local saved loadout',
    };
  }

  if (kind === 'delete_arbitration_run') {
    const node =
      cleanPreviewText(record.node) ||
      cleanPreviewText(record.nodeName) ||
      cleanPreviewText(record.mission);
    const essenceRaw = record.vitusEssence ?? record.essence ?? record.vitus;
    const essence =
      typeof essenceRaw === 'number' && Number.isFinite(essenceRaw) ? `${essenceRaw} Vitus` : '';
    const date = formatPreviewDate(record.startedAt ?? record.endedAt ?? record.date);
    const parts = [node, essence, date].filter(Boolean);
    return {
      found: true,
      summaryZh: parts.join(' · ') || '已核验本地仲裁记录',
      summaryEn: parts.join(' · ') || 'Verified local Arbitration run',
    };
  }

  if (kind === 'trade_inbox_dismiss') {
    const partner = cleanPreviewText(record.partner) || cleanPreviewText(record.player);
    const item =
      cleanPreviewText(record.item) ||
      cleanPreviewText(record.summary) ||
      (Array.isArray(record.items) && record.items.length > 0
        ? cleanPreviewText(
            typeof record.items[0] === 'string'
              ? record.items[0]
              : (record.items[0] as Record<string, unknown>)?.name,
          )
        : '');
    const platRaw = record.platinum ?? record.plat;
    const plat = typeof platRaw === 'number' && Number.isFinite(platRaw) ? `${platRaw}p` : '';
    const date = formatPreviewDate(record.timestamp ?? record.date);
    const parts = [partner, item, plat, date].filter(Boolean);
    return {
      found: true,
      summaryZh: parts.join(' · ') || '已核验交易收件箱候选',
      summaryEn: parts.join(' · ') || 'Verified Trade Inbox candidate',
    };
  }

  return {
    found: true,
    summaryZh: '已核验本地记录',
    summaryEn: 'Verified local record',
  };
}

export function buildAppActionProposalPlan(params: {
  title?: string;
  operations: readonly RawAppProposalOpInput[];
  accountScope?: string;
  en?: boolean;
}): { ok: true; plan: AppActionProposalPlan } | { ok: false; error: string } {
  const ops: AppActionProposalOperation[] = [];
  const rejected: { index: number; reason: string }[] = [];

  for (let i = 0; i < Math.min(10, params.operations.length); i++) {
    const raw = params.operations[i];
    if (!raw || !APP_ACTION_PROPOSAL_KINDS.includes(raw.kind)) {
      rejected.push({ index: i, reason: `Unsupported operation kind: ${String(raw?.kind)}` });
      continue;
    }
    const payload =
      raw.payload && typeof raw.payload === 'object' && !Array.isArray(raw.payload)
        ? { ...raw.payload }
        : {};
    const targetId = resolveProposalTargetId({
      kind: raw.kind,
      targetId: raw.targetId,
      payload,
    });
    if (
      (raw.kind === 'riven_auction_update' ||
        raw.kind === 'riven_auction_close' ||
        raw.kind === 'delete_arbitration_run' ||
        raw.kind === 'delete_loadout' ||
        raw.kind === 'ledger_delete_entry' ||
        raw.kind === 'trade_inbox_dismiss') &&
      !targetId
    ) {
      rejected.push({ index: i, reason: `${raw.kind} requires targetId` });
      continue;
    }
    const risk = classifyAppProposalRisk(raw.kind);
    const warnings: string[] = [];
    if (risk === 'external') {
      warnings.push(
        params.en
          ? 'Modifies live Warframe.market external state'
          : '将向 Warframe.market 线上账号提交变更',
      );
    } else if (raw.kind === 'trade_inbox_dismiss') {
      warnings.push(
        params.en
          ? 'Dismisses pending trade candidate from Trade Inbox'
          : '将从交易收件箱中永久忽略该条待确认候选',
      );
    } else if (risk === 'destructive') {
      warnings.push(
        params.en ? 'Permanent local deletion (cannot undo)' : '本地永久删除，不可撤销',
      );
    } else if (raw.kind === 'export_data') {
      warnings.push(
        params.en
          ? 'Opens OS Save Dialog to write local export file'
          : '将弹出系统保存对话框并导出本地数据文件',
      );
    }

    const label = raw.label?.trim() || defaultProposalLabel(raw.kind, targetId, Boolean(params.en));
    const summary =
      raw.summary?.trim() ||
      (targetId ? `${label} · ${targetId}` : label);
    ops.push({
      opId: `app-op-${i + 1}-${raw.kind}`,
      kind: raw.kind,
      risk,
      ...(targetId ? { targetId } : {}),
      label,
      summary,
      payload,
      warnings,
    });
  }

  if (ops.length === 0) {
    return {
      ok: false,
      error: rejected[0]?.reason ?? 'No valid operations in proposal',
    };
  }

  const title =
    params.title?.trim() ||
    (params.en
      ? `Review ${ops.length} App Action${ops.length === 1 ? '' : 's'}`
      : `待确认执行 ${ops.length} 项高风险/外部操作`);
  return {
    ok: true,
    plan: {
      planId: `app-plan-${Date.now()}-${Math.round(Math.random() * 1e5)}`,
      title,
      summaryZh: `已生成 ${ops.length} 项操作草案，请核对后确认提交。`,
      summaryEn: `Prepared ${ops.length} action(s) for Operator review before execution.`,
      ...(params.accountScope ? { accountScope: params.accountScope } : {}),
      operations: ops,
      rejected,
    },
  };
}

export async function executeExtendedAccountQuery(
  section: 'inventory_changes' | 'trade_inbox' | 'routine',
  _args: Record<string, unknown>,
  capHooks: AppCapabilitiesHooks | undefined,
  en: boolean,
): Promise<{ ok: true; tool: 'extended_account_query'; data: { dataset: 'inventory_changes' | 'trade_inbox' | 'routine'; payload: unknown } } | { ok: false; tool: 'extended_account_query'; error: string }> {
  try {
    if (section === 'inventory_changes') {
      if (!capHooks?.readInventoryChanges) {
        return {
          ok: false,
          tool: 'extended_account_query',
          error: en ? 'Inventory changes hook unavailable' : '近期库存变动接口不可用（仅桌面版可用）',
        };
      }
      const changes = await capHooks.readInventoryChanges();
      return {
        ok: true,
        tool: 'extended_account_query',
        data: { dataset: 'inventory_changes', payload: changes },
      };
    }
    if (section === 'trade_inbox') {
      if (!capHooks?.readTradeInbox) {
        return {
          ok: false,
          tool: 'extended_account_query',
          error: en ? 'Trade inbox hook unavailable' : '交易收件箱接口不可用（仅桌面版可用）',
        };
      }
      const trades = await capHooks.readTradeInbox();
      return {
        ok: true,
        tool: 'extended_account_query',
        data: { dataset: 'trade_inbox', payload: trades },
      };
    }
    if (!capHooks?.readRoutineState) {
      return {
        ok: false,
        tool: 'extended_account_query',
        error: en ? 'Routine Advisor reader unavailable' : '例行清单状态接口不可用',
      };
    }
    const routine = await capHooks.readRoutineState();
    return {
      ok: true,
      tool: 'extended_account_query',
      data: { dataset: 'routine', payload: routine },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'extended_account_query',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export type RivenWeaponLookupContext = {
  catalog?: readonly { id: string; name: string; zh?: string }[];
  rivenCatalog?: {
    weapons?: readonly { id?: string; slug?: string | null; name: string; zh?: string }[];
  } | null;
};

const CJK_CHAR_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

function deriveAsciiWeaponSlug(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
}

const RIVEN_VARIANT_SUFFIX_RE =
  /(?:\s+(?:prime|wraith|vandal|prisma|dex|mara|ceti|carmine|rakta|sancti|secura|synoid|telos|vaykor|umbral?)|\s*(?:圣装|亡魂|破坏者|棱晶|赤毒|信条|终幕))$/i;
const RIVEN_VARIANT_PREFIX_RE =
  /^(?:mk1-|prisma\s+|dex\s+|mara\s+|kuva\s+|tenet\s+|coda\s+|wraith\s+|vandal\s+|carmine\s+|ceti\s+|rakta\s+|sancti\s+|secura\s+|synoid\s+|telos\s+|vaykor\s+|赤毒\s*|信条\s*|终幕\s*|棱晶\s*)/i;

function collectRivenBaseCandidates(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const out: string[] = [];
  const add = (val: string) => {
    const clean = val.trim();
    if (clean && clean.toLowerCase() !== trimmed.toLowerCase() && !out.includes(clean)) {
      out.push(clean);
    }
  };
  const zhShortP = trimmed.replace(/([\u3400-\u9fff])\s*[pP]$/, '$1');
  add(zhShortP);
  const strippedSuffix = trimmed.replace(RIVEN_VARIANT_SUFFIX_RE, '');
  add(strippedSuffix);
  const strippedPrefix = trimmed.replace(RIVEN_VARIANT_PREFIX_RE, '');
  add(strippedPrefix);
  const strippedBoth = strippedSuffix.replace(RIVEN_VARIANT_PREFIX_RE, '');
  add(strippedBoth);
  return out;
}

function matchWeaponInRivenList(
  query: string,
  weapons: readonly { id?: string; name: string; zh?: string; slug?: string | null }[],
  catalog: readonly { id: string; name: string; zh?: string }[],
): { slug: string; name?: string } | null {
  const lower = query.toLowerCase();
  const exactSlug = weapons.find(w => w.slug && w.slug.toLowerCase() === lower);
  if (exactSlug?.slug) return { slug: exactSlug.slug, name: exactSlug.name };

  const exactWeaponName = weapons.find(
    w =>
      w.slug &&
      (w.name.toLowerCase() === lower ||
        (typeof w.zh === 'string' && w.zh.trim().toLowerCase() === lower)),
  );
  if (exactWeaponName?.slug) return { slug: exactWeaponName.slug, name: exactWeaponName.name };

  const catMatch =
    catalog.find(
      c =>
        c.name.toLowerCase() === lower ||
        (typeof c.zh === 'string' && c.zh.trim().toLowerCase() === lower),
    ) ??
    catalog.find(c => searchText(query, c.name, c.zh ?? ''));
  if (catMatch) {
    const byId = weapons.find(w => w.id && w.id === catMatch.id && w.slug);
    if (byId?.slug) return { slug: byId.slug, name: byId.name };
    const byName = weapons.find(
      w => w.name.toLowerCase() === catMatch.name.toLowerCase() && w.slug,
    );
    if (byName?.slug) return { slug: byName.slug, name: byName.name };
    for (const baseName of collectRivenBaseCandidates(catMatch.name)) {
      const byBase = weapons.find(
        w => w.name.toLowerCase() === baseName.toLowerCase() && w.slug,
      );
      if (byBase?.slug) return { slug: byBase.slug, name: byBase.name };
    }
    const baseAsciiName = collectRivenBaseCandidates(catMatch.name)[0] ?? catMatch.name;
    const derivedFromCatalog = deriveAsciiWeaponSlug(baseAsciiName);
    if (derivedFromCatalog && /^[a-z0-9_]+$/.test(derivedFromCatalog)) {
      return { slug: derivedFromCatalog, name: baseAsciiName };
    }
  }
  return null;
}

export function resolveExtendedRivenWeaponSlug(
  rawWeapon: string,
  lookupCtx?: RivenWeaponLookupContext,
): { slug: string; name?: string } | null {
  const input = rawWeapon.trim();
  if (!input) return null;
  const weapons = lookupCtx?.rivenCatalog?.weapons ?? [];
  const catalog = lookupCtx?.catalog ?? [];

  const direct = matchWeaponInRivenList(input, weapons, catalog);
  if (direct) return direct;

  for (const baseCandidate of collectRivenBaseCandidates(input)) {
    const strippedMatch = matchWeaponInRivenList(baseCandidate, weapons, catalog);
    if (strippedMatch) return strippedMatch;
  }

  const fuzzyWeapon = weapons.find(
    w => w.slug && searchText(input, w.name, w.zh ?? '', w.slug),
  );
  if (fuzzyWeapon?.slug) return { slug: fuzzyWeapon.slug, name: fuzzyWeapon.name };

  if (CJK_CHAR_RE.test(input)) {
    return null;
  }
  const baseForSlug = collectRivenBaseCandidates(input)[0] ?? input;
  const slugCandidate = deriveAsciiWeaponSlug(baseForSlug.toLowerCase());
  if (slugCandidate && /^[a-z0-9_]+$/.test(slugCandidate)) {
    return { slug: slugCandidate };
  }
  return null;
}

export async function executeExtendedMarketRead(
  kind: 'market_analytics' | 'riven_comps',
  args: Record<string, unknown>,
  capHooks: AppCapabilitiesHooks | undefined,
  en: boolean,
  lookupCtx?: RivenWeaponLookupContext,
): Promise<{ ok: true; tool: 'extended_market_read'; data: { kind: 'market_analytics' | 'riven_comps'; weapon?: string; weaponSlug?: string; payload: unknown } } | { ok: false; tool: 'extended_market_read'; error: string }> {
  try {
    if (kind === 'market_analytics') {
      if (!capHooks?.readMarketAnalytics) {
        return {
          ok: false,
          tool: 'extended_market_read',
          error: en ? 'Market analytics hook unavailable' : '全市场排行接口不可用',
        };
      }
      const analytics = await capHooks.readMarketAnalytics();
      return {
        ok: true,
        tool: 'extended_market_read',
        data: { kind: 'market_analytics', payload: analytics },
      };
    }

    const weaponRaw = String(args.weapon ?? args.query ?? '').trim();
    if (!weaponRaw) {
      return {
        ok: false,
        tool: 'extended_market_read',
        error: en ? '`weapon` or `query` is required for riven_comps' : '查询紫卡同类估值需要提供 `weapon` 或 `query`',
      };
    }
    if (!capHooks?.readRivenComps) {
      return {
        ok: false,
        tool: 'extended_market_read',
        error: en ? 'Riven comps hook unavailable' : '紫卡同类估值接口不可用',
      };
    }
    const resolvedWeapon =
      resolveExtendedRivenWeaponSlug(weaponRaw, lookupCtx) ??
      capHooks.resolveRivenWeaponSlug?.(weaponRaw) ??
      null;
    const weaponSlug = resolvedWeapon?.slug ?? '';
    if (!weaponSlug || !/^[a-z0-9_]+$/.test(weaponSlug)) {
      return {
        ok: false,
        tool: 'extended_market_read',
        error: en
          ? `Could not resolve a valid Riven weapon slug for "${weaponRaw}".`
          : `无法将「${weaponRaw}」解析为有效的紫卡武器标识，请使用英文武器名/slug 或检查武器目录。`,
      };
    }
    const comps = await capHooks.readRivenComps({
      weaponSlug,
      weaponQuery: weaponRaw,
      positiveStats: Array.isArray(args.positiveStats)
        ? args.positiveStats.filter((x): x is string => typeof x === 'string')
        : undefined,
      negativeStats: Array.isArray(args.negativeStats)
        ? args.negativeStats.filter((x): x is string => typeof x === 'string')
        : undefined,
    });
    if (
      comps &&
      typeof comps === 'object' &&
      !Array.isArray(comps) &&
      (comps as Record<string, unknown>).ok === false
    ) {
      const errRec = comps as Record<string, unknown>;
      return {
        ok: false,
        tool: 'extended_market_read',
        error:
          typeof errRec.error === 'string' && errRec.error.trim()
            ? errRec.error.trim()
            : en
              ? `Failed to read Riven comps for "${weaponRaw}".`
              : `查询「${weaponRaw}」紫卡同类估值失败。`,
      };
    }
    return {
      ok: true,
      tool: 'extended_market_read',
      data: { kind: 'riven_comps', weapon: weaponRaw, weaponSlug, payload: comps },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'extended_market_read',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function executeExtendedAppControl(
  args: Record<string, unknown>,
  capHooks: AppCapabilitiesHooks | undefined,
  en: boolean,
): Promise<{ ok: true; tool: 'extended_app_control'; data: ExtendedAppControlResult } | { ok: false; tool: 'extended_app_control'; error: string }> {
  const kind = String(args.kind ?? '') as ExtendedAppControlResult['kind'];
  try {
    if (kind === 'sync_inventory') {
      if (!capHooks?.syncInventory) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en ? 'Inventory sync requires desktop app' : '库存实时同步仅桌面版可用',
        };
      }
      const res = await capHooks.syncInventory();
      if (res && res.requested === false) {
        const resRec = res as Record<string, unknown>;
        const errMsg =
          (typeof resRec.error === 'string' && resRec.error.trim()) ||
          (typeof resRec.message === 'string' && resRec.message.trim()) ||
          (typeof resRec.reason === 'string' && resRec.reason.trim()) ||
          (en ? 'Inventory sync requires desktop app' : '库存实时同步仅桌面版可用');
        return {
          ok: false,
          tool: 'extended_app_control',
          error: errMsg,
        };
      }
      return {
        ok: true,
        tool: 'extended_app_control',
        data: {
          kind: 'sync_inventory',
          ok: true,
          summary: en ? 'Requested live game inventory sync' : '已触发游戏库存实时同步请求',
          data: res,
        },
      };
    }

    if (kind === 'window_control') {
      const target = String(args.target ?? 'todo_hud') as
        | 'todo_hud'
        | 'arbitration_live'
        | 'ordis_float'
        | 'main_window'
        | 'overlay_preview';
      const windowAction = String(args.windowAction ?? 'open') as
        | 'open'
        | 'hide'
        | 'toggle'
        | 'focus'
        | 'status';
      if (!capHooks?.controlWindow) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en ? 'Window control hook unavailable' : '窗口控制接口不可用',
        };
      }
      const res = await capHooks.controlWindow({
        target,
        action: windowAction,
        ...(typeof args.overlayKind === 'string' ? { overlayKind: args.overlayKind } : {}),
      });
      if (res && typeof res === 'object' && (res as { ok?: unknown }).ok === false) {
        const errText =
          typeof (res as { error?: unknown }).error === 'string' &&
          ((res as { error: string }).error).trim()
            ? (res as { error: string }).error.trim()
            : en
              ? `Window ${target} action "${windowAction}" failed`
              : `窗口 ${target} 执行 ${windowAction} 失败`;
        return {
          ok: false,
          tool: 'extended_app_control',
          error: errText,
        };
      }
      return {
        ok: true,
        tool: 'extended_app_control',
        data: {
          kind: 'window_control',
          ok: true,
          summary: en ? `Window ${target}: ${windowAction}` : `窗口 ${target} 执行 ${windowAction} 完成`,
          data: res,
        },
      };
    }

    if (kind === 'routine_check') {
      const taskId = typeof args.routineTaskId === 'string' ? args.routineTaskId.trim() : '';
      if (!taskId) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en ? '`routineTaskId` is required' : '例行打卡需要提供 `routineTaskId`',
        };
      }
      if (!capHooks?.toggleRoutineCheck) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en ? 'Routine check hook unavailable' : '例行打卡接口不可用',
        };
      }
      const res = await capHooks.toggleRoutineCheck({
        taskId,
        ...(typeof args.routineResetKey === 'string' ? { resetKey: args.routineResetKey } : {}),
        ...(typeof args.routineDone === 'boolean' ? { done: args.routineDone } : {}),
      });
      return {
        ok: true,
        tool: 'extended_app_control',
        data: {
          kind: 'routine_check',
          ok: true,
          summary: en ? `Updated routine task ${taskId}` : `已更新例行任务 ${taskId}`,
          data: res,
        },
      };
    }

    if (kind === 'system_status') {
      if (!capHooks?.readSystemStatus) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en ? 'System status hook unavailable' : '系统状态读取接口不可用',
        };
      }
      const res = await capHooks.readSystemStatus();
      return {
        ok: true,
        tool: 'extended_app_control',
        data: {
          kind: 'system_status',
          ok: true,
          summary: en ? 'Collected system, collector & profile status' : '已读取同步器、诊断、账号与设置状态',
          data: res,
        },
      };
    }

    if (kind === 'switch_account') {
      const targetScope = typeof args.targetScope === 'string' ? args.targetScope.trim() : '';
      if (!targetScope) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en ? '`targetScope` is required' : '切换账号需要提供 `targetScope`',
        };
      }
      if (!capHooks?.switchAccount) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en ? 'Account switch hook unavailable' : '账号切换接口不可用',
        };
      }
      const res = await capHooks.switchAccount(targetScope);
      return {
        ok: true,
        tool: 'extended_app_control',
        data: {
          kind: 'switch_account',
          ok: true,
          summary: en ? `Switched active account to ${targetScope}` : `已切换当前账号档案至 ${targetScope}`,
          data: res,
        },
      };
    }

    if (kind === 'update_app_preference') {
      if (!capHooks?.updateAppPreference) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en ? 'App preference update hook unavailable' : '应用偏好设置更新接口不可用',
        };
      }
      const topLevelPatch: AppPreferencePatchInput = {
        ...(typeof args.theme === 'string' ? { theme: args.theme } : {}),
        ...(args.accent !== undefined ? { accent: args.accent as AppPreferencePatchInput['accent'] } : {}),
        ...(args.language !== undefined
          ? { language: args.language as AppPreferencePatchInput['language'] }
          : {}),
        ...(typeof args.reducedMotion === 'boolean'
          ? { reducedMotion: args.reducedMotion }
          : {}),
        ...(typeof args.uiZoom === 'number' ? { uiZoom: args.uiZoom } : {}),
        ...(typeof args.perfMonitor === 'boolean'
          ? { perfMonitor: args.perfMonitor }
          : {}),
        ...(args.ordisVoice && typeof args.ordisVoice === 'object' && !Array.isArray(args.ordisVoice)
          ? { ordisVoice: args.ordisVoice as Record<string, unknown> }
          : {}),
        ...(args.ordisReactions && typeof args.ordisReactions === 'object' && !Array.isArray(args.ordisReactions)
          ? { ordisReactions: args.ordisReactions as Record<string, unknown> }
          : {}),
        ...(args.ordisIdleChatter && typeof args.ordisIdleChatter === 'object' && !Array.isArray(args.ordisIdleChatter)
          ? { ordisIdleChatter: args.ordisIdleChatter as Record<string, unknown> }
          : {}),
        ...(args.ordisChoreography && typeof args.ordisChoreography === 'object' && !Array.isArray(args.ordisChoreography)
          ? { ordisChoreography: args.ordisChoreography as Record<string, unknown> }
          : {}),
        ...(args.appPrefs && typeof args.appPrefs === 'object' && !Array.isArray(args.appPrefs)
          ? { appPrefs: args.appPrefs as Record<string, unknown> }
          : {}),
      };
      const nestedPatch: AppPreferencePatchInput =
        args.preferencePatch &&
        typeof args.preferencePatch === 'object' &&
        !Array.isArray(args.preferencePatch)
          ? (Object.fromEntries(
              Object.entries(args.preferencePatch as Record<string, unknown>).filter(
                ([, value]) => value !== undefined,
              ),
            ) as AppPreferencePatchInput)
          : {};
      const patchRaw: AppPreferencePatchInput = {
        ...topLevelPatch,
        ...nestedPatch,
      };
      if (Object.keys(patchRaw).length === 0) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en
            ? 'Provide at least one preference field (theme, accent, language, reducedMotion, uiZoom, perfMonitor, ordisVoice, ordisReactions, ordisIdleChatter, ordisChoreography, or appPrefs).'
            : '请至少提供一项需要更新的偏好设置（theme、accent、language、reducedMotion、uiZoom、perfMonitor、ordisVoice、ordisReactions、ordisIdleChatter、ordisChoreography 或 appPrefs）。',
        };
      }
      const res = await capHooks.updateAppPreference(patchRaw);
      if (res.ok === false) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error:
            typeof res.error === 'string' && res.error.trim()
              ? res.error.trim()
              : en
                ? 'Failed to update app preferences.'
                : '更新应用偏好设置失败。',
        };
      }
      const updatedKeys = Array.isArray(res.updatedKeys)
        ? (res.updatedKeys as string[]).join(', ')
        : Object.keys(patchRaw).join(', ');
      return {
        ok: true,
        tool: 'extended_app_control',
        data: {
          kind: 'update_app_preference',
          ok: true,
          summary: en
            ? `Updated preferences: ${updatedKeys}`
            : `已更新应用偏好设置：${updatedKeys}`,
          data: res,
        },
      };
    }

    if (kind === 'check_app_update') {
      if (!capHooks?.checkAppUpdate) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en ? 'Update check hook unavailable' : '更新检查接口不可用',
        };
      }
      const res = await capHooks.checkAppUpdate({
        includeNetworkCheck: Boolean(args.includeNetworkCheck),
      });
      if (res.ok === false) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error:
            typeof res.error === 'string' && res.error.trim()
              ? res.error.trim()
              : en
                ? 'Update check failed'
                : '更新检查失败',
        };
      }
      const hasUpdate = Boolean(res.updateAvailable);
      const isBusy = Boolean(res.busy);
      const configured = res.configured !== false;
      const nextVersion = typeof res.availableVersion === 'string' ? res.availableVersion : '';
      const summary = isBusy
        ? en
          ? 'Updater is currently busy checking or downloading'
          : '更新器正在检查或下载中'
        : hasUpdate
          ? en
            ? `Update available: v${nextVersion}`
            : `检测到待安装更新：v${nextVersion}`
          : !configured
            ? en
              ? 'Updater is disabled or unconfigured in this build'
              : '当前版本未启用或未配置自动更新'
            : en
              ? 'Checked TennoLedger update status (no pending update)'
              : '已检查 TennoLedger 更新状态（暂无待安装更新）';
      return {
        ok: true,
        tool: 'extended_app_control',
        data: {
          kind: 'check_app_update',
          ok: true,
          summary,
          data: res,
        },
      };
    }

    if (kind === 'open_item_detail') {
      const itemId = typeof args.itemId === 'string' ? args.itemId.trim() : '';
      const query =
        typeof args.query === 'string'
          ? args.query.trim()
          : Array.isArray(args.queries) && typeof args.queries[0] === 'string'
            ? args.queries[0].trim()
            : '';
      if (!itemId && !query) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en
            ? '`itemId` or `query` is required for open_item_detail'
            : '打开物品详情需要提供 `itemId` 或 `query`',
        };
      }
      if (!capHooks?.openItemDetail) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en ? 'Item detail hook unavailable' : '物品详情弹窗接口不可用',
        };
      }
      const res = await capHooks.openItemDetail({
        ...(itemId ? { itemId } : {}),
        ...(query ? { query } : {}),
        ...(typeof args.page === 'string' ? { page: args.page } : {}),
      });
      if (res.ok === false || res.dispatched === false) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error:
            typeof res.error === 'string' && res.error.trim()
              ? res.error.trim()
              : en
                ? `Could not open item detail for "${query || itemId}"`
                : `无法打开「${query || itemId}」的物品详情`,
        };
      }
      return {
        ok: true,
        tool: 'extended_app_control',
        data: {
          kind: 'open_item_detail',
          ok: true,
          summary: en
            ? `Opened item detail: ${query || itemId}`
            : `已打开物品详情：${query || itemId}`,
          data: res,
        },
      };
    }

    if (kind === 'highlight_ui') {
      const spotlightTarget =
        typeof args.spotlightTarget === 'string' && args.spotlightTarget.trim()
          ? args.spotlightTarget.trim()
          : typeof args.query === 'string' && args.query.trim()
            ? args.query.trim()
            : typeof args.page === 'string' && args.page.trim()
              ? args.page.trim()
              : '';
      if (!spotlightTarget) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en
            ? '`spotlightTarget` is required for highlight_ui'
            : '视觉聚光指引需要提供 `spotlightTarget`',
        };
      }
      if (!capHooks?.spotlightUi) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error: en ? 'UI spotlight hook unavailable' : '界面视觉聚光接口不可用',
        };
      }
      const res = await capHooks.spotlightUi({
        spotlightTarget,
        ...(typeof args.page === 'string' && args.page.trim() ? { page: args.page.trim() } : {}),
        ...(typeof args.spotlightLabel === 'string' && args.spotlightLabel.trim()
          ? { spotlightLabel: args.spotlightLabel.trim() }
          : {}),
      });
      if (res.ok === false) {
        return {
          ok: false,
          tool: 'extended_app_control',
          error:
            typeof res.error === 'string' && res.error.trim()
              ? res.error.trim()
              : en
                ? `Could not highlight UI target "${spotlightTarget}"`
                : `无法聚光标记「${spotlightTarget}」`,
        };
      }
      return {
        ok: true,
        tool: 'extended_app_control',
        data: {
          kind: 'highlight_ui',
          ok: true,
          summary: en
            ? `Spotlit UI element: ${spotlightTarget}`
            : `已在界面高亮指引：${spotlightTarget}`,
          data: res,
        },
      };
    }

    return {
      ok: false,
      tool: 'extended_app_control',
      error: `Unsupported extended app_control kind: ${kind}`,
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'extended_app_control',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function executeArbitrationToolAction(
  args: Record<string, unknown>,
  capHooks: AppCapabilitiesHooks | undefined,
  en: boolean,
  accountScope?: string,
): Promise<{ ok: true; tool: 'manage_arbitrations'; data: ArbitrationToolResult } | { ok: false; tool: 'manage_arbitrations'; error: string }> {
  const action = String(args.action ?? 'status');
  if (action === 'propose_delete_run') {
    const runId = typeof args.runId === 'string' ? args.runId.trim() : '';
    if (!runId) {
      return {
        ok: false,
        tool: 'manage_arbitrations',
        error: en ? '`runId` is required for propose_delete_run' : '删除仲裁记录需要提供 `runId`',
      };
    }
    const built = buildAppActionProposalPlan({
      title: en ? 'Delete Saved Arbitration Run' : '确认删除仲裁历史记录',
      accountScope,
      operations: [
        {
          kind: 'delete_arbitration_run',
          targetId: runId,
          label: en ? `Delete Arbitration Run ${runId}` : `删除仲裁记录 ${runId}`,
          summary: en
            ? `Permanently delete saved Arbitration run ${runId}`
            : `永久删除仲裁战绩记录 ${runId}`,
          payload: { runId },
        },
      ],
      en,
    });
    if (!built.ok) {
      return { ok: false, tool: 'manage_arbitrations', error: built.error };
    }
    return {
      ok: true,
      tool: 'manage_arbitrations',
      data: {
        action,
        summary: en ? built.plan.summaryEn : built.plan.summaryZh,
        proposalPlan: built.plan,
      },
    };
  }

  if (!capHooks?.arbitrationAction) {
    return {
      ok: false,
      tool: 'manage_arbitrations',
      error: en ? 'Arbitration engine hook unavailable' : '仲裁数据接口不可用（仅桌面版可用）',
    };
  }

  try {
    const data = await capHooks.arbitrationAction({
      action: action as 'status' | 'history' | 'run_detail' | 'node_notes' | 'save_node_note' | 'open_live' | 'hide_live',
      ...(typeof args.runId === 'string' ? { runId: args.runId } : {}),
      ...(typeof args.node === 'string' ? { node: args.node } : {}),
      ...(typeof args.note === 'string' ? { note: args.note } : {}),
      ...(typeof args.query === 'string' ? { query: args.query } : {}),
      ...(typeof args.limit === 'number' ? { limit: args.limit } : {}),
    });

    return {
      ok: true,
      tool: 'manage_arbitrations',
      data: {
        action,
        summary: en ? `Arbitration ${action} completed` : `已执行仲裁操作：${action}`,
        data,
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'manage_arbitrations',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function executeAlertsAndSnipersToolAction(
  args: Record<string, unknown>,
  capHooks: AppCapabilitiesHooks | undefined,
  en: boolean,
  accountScope?: string,
): Promise<{ ok: true; tool: 'manage_alerts_and_snipers'; data: AlertsSniperToolResult } | { ok: false; tool: 'manage_alerts_and_snipers'; error: string }> {
  const domain = String(args.domain ?? 'world_subscriptions') as
    | 'world_subscriptions'
    | 'bounty_subscriptions'
    | 'riven_sniper'
    | 'overlay_prefs';
  const action = String(args.action ?? 'list');

  if (action === 'propose_update') {
    const patch =
      args.patch && typeof args.patch === 'object' && !Array.isArray(args.patch)
        ? (args.patch as Record<string, unknown>)
        : null;
    if (!patch || Object.keys(patch).length === 0) {
      return {
        ok: false,
        tool: 'manage_alerts_and_snipers',
        error: en ? '`patch` object is required for propose_update' : '提议修改订阅或规则需要提供非空 `patch` 对象',
      };
    }
    const kind: AppActionProposalOpKind =
      domain === 'riven_sniper'
        ? 'update_riven_snipers'
        : domain === 'overlay_prefs'
          ? 'update_overlay_prefs'
          : 'update_alert_subscriptions';
    const reason = typeof args.reason === 'string' && args.reason.trim() ? args.reason.trim() : '';
    const built = buildAppActionProposalPlan({
      title: en ? `Update ${domain}` : `确认更新 ${domain} 规则`,
      accountScope,
      operations: [
        {
          kind,
          targetId: domain,
          label: en ? `Update ${domain}` : `更新 ${domain}`,
          summary: reason || JSON.stringify(patch).slice(0, 140),
          payload: { domain, patch },
        },
      ],
      en,
    });
    if (!built.ok) {
      return { ok: false, tool: 'manage_alerts_and_snipers', error: built.error };
    }
    return {
      ok: true,
      tool: 'manage_alerts_and_snipers',
      data: {
        domain,
        action,
        summary: en ? built.plan.summaryEn : built.plan.summaryZh,
        proposalPlan: built.plan,
      },
    };
  }

  if (!capHooks?.alertsAction) {
    return {
      ok: false,
      tool: 'manage_alerts_and_snipers',
      error: en ? 'Alerts & sniper hook unavailable' : '订阅与蹲点读取接口不可用',
    };
  }

  try {
    const data = await capHooks.alertsAction({
      domain,
      action: action as 'list' | 'test_notification',
    });
    return {
      ok: true,
      tool: 'manage_alerts_and_snipers',
      data: {
        domain,
        action,
        summary: en ? `${domain} (${action}) ready` : `已完成 ${domain}（${action}）`,
        data,
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'manage_alerts_and_snipers',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function executeMemoryToolAction(
  args: Record<string, unknown>,
  capHooks: AppCapabilitiesHooks | undefined,
  en: boolean,
): Promise<
  | { ok: true; tool: 'manage_memory'; data: Record<string, unknown> }
  | { ok: false; tool: 'manage_memory'; error: string }
> {
  if (!capHooks?.memoryAction) {
    return {
      ok: false,
      tool: 'manage_memory',
      error: en ? 'Long-term memory store unavailable' : 'Ordis 长期记忆存储当前不可用',
    };
  }
  const action = String(args.action ?? 'list') as 'list' | 'remember' | 'forget';
  if (action === 'remember') {
    const content = typeof args.content === 'string' ? args.content.trim() : '';
    if (!content) {
      return {
        ok: false,
        tool: 'manage_memory',
        error: en ? '`content` is required when action="remember"' : 'action="remember" 时必须提供 content 记忆内容',
      };
    }
  }
  if (action === 'forget') {
    const id = typeof args.id === 'string' ? args.id.trim() : '';
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (!id && !query) {
      return {
        ok: false,
        tool: 'manage_memory',
        error: en ? '`id` or `query` is required when action="forget"' : 'action="forget" 时请提供 id 或 query',
      };
    }
  }
  try {
    const payload = await capHooks.memoryAction({
      action,
      ...(typeof args.id === 'string' ? { id: args.id } : {}),
      ...(typeof args.category === 'string'
        ? { category: args.category as 'preference' | 'goal' | 'playstyle' | 'fact' | 'milestone' }
        : {}),
      ...(typeof args.content === 'string' ? { content: args.content } : {}),
      ...(typeof args.importance === 'number' ? { importance: args.importance } : {}),
      ...(typeof args.pinned === 'boolean' ? { pinned: args.pinned } : {}),
      ...(typeof args.query === 'string' ? { query: args.query } : {}),
      ...(typeof args.limit === 'number' ? { limit: args.limit } : {}),
    });
    return {
      ok: true,
      tool: 'manage_memory',
      data: {
        action,
        summary:
          action === 'remember'
            ? en ? 'Saved to Ordis long-term memory' : '已写入 Ordis 长期记忆'
            : action === 'forget'
              ? en ? 'Removed from Ordis long-term memory' : '已从 Ordis 长期记忆移除'
              : en ? 'Listed Ordis long-term memories' : '已读取 Ordis 长期记忆',
        payload,
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'manage_memory',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function executeSearchPastSessionsToolAction(
  args: Record<string, unknown>,
  capHooks: AppCapabilitiesHooks | undefined,
  en: boolean,
): Promise<
  | { ok: true; tool: 'search_past_sessions'; data: Record<string, unknown> }
  | { ok: false; tool: 'search_past_sessions'; error: string }
> {
  if (!capHooks?.searchPastSessions) {
    return {
      ok: false,
      tool: 'search_past_sessions',
      error: en
        ? 'Past session search is currently unavailable'
        : '历史对话检索服务当前不可用',
    };
  }
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) {
    return {
      ok: false,
      tool: 'search_past_sessions',
      error: en ? '`query` is required to search past sessions' : '检索历史对话必须提供 query 关键词',
    };
  }
  const limit =
    typeof args.limit === 'number' && Number.isFinite(args.limit)
      ? Math.max(1, Math.min(20, Math.round(args.limit)))
      : 6;
  try {
    const payload = await capHooks.searchPastSessions({ query, limit });
    const hits = Array.isArray(payload)
      ? payload
      : payload && typeof payload === 'object' && Array.isArray((payload as { hits?: unknown[] }).hits)
        ? (payload as { hits: unknown[] }).hits
        : [];
    return {
      ok: true,
      tool: 'search_past_sessions',
      data: {
        query,
        count: hits.length,
        hits,
        summary: en
          ? `Found ${hits.length} matching past session(s)`
          : `检索到 ${hits.length} 条相关历史对话`,
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'search_past_sessions',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function executeGoalsToolAction(
  args: Record<string, unknown>,
  capHooks: AppCapabilitiesHooks | undefined,
  en: boolean,
): Promise<
  | { ok: true; tool: 'manage_goals'; data: Record<string, unknown> }
  | { ok: false; tool: 'manage_goals'; error: string }
> {
  if (!capHooks?.goalsAction) {
    return {
      ok: false,
      tool: 'manage_goals',
      error: en ? 'Persistent goals store unavailable' : 'Ordis 长期目标存储当前不可用',
    };
  }
  const action = String(args.action ?? 'list') as 'list' | 'create' | 'complete' | 'pause' | 'delete';
  if (action === 'create') {
    const title = typeof args.title === 'string' ? args.title.trim() : '';
    if (!title) {
      return {
        ok: false,
        tool: 'manage_goals',
        error: en ? '`title` is required when action="create"' : 'action="create" 时必须提供 title 目标标题',
      };
    }
  }
  if (action === 'complete' || action === 'pause' || action === 'delete') {
    const id = typeof args.id === 'string' ? args.id.trim() : '';
    if (!id) {
      return {
        ok: false,
        tool: 'manage_goals',
        error: en ? `\`id\` is required when action="${action}"` : `action="${action}" 时必须提供目标 id`,
      };
    }
  }
  try {
    const payload = await capHooks.goalsAction({
      action,
      ...(typeof args.id === 'string' ? { id: args.id.trim() } : {}),
      ...(typeof args.title === 'string' ? { title: args.title.trim() } : {}),
      ...(typeof args.goalType === 'string'
        ? {
            goalType: args.goalType as
              | 'price_watch'
              | 'farm_target'
              | 'mastery_target'
              | 'craft_target'
              | 'custom',
          }
        : {}),
      ...(args.target && typeof args.target === 'object' && !Array.isArray(args.target)
        ? { target: args.target as Record<string, unknown> }
        : {}),
      ...(typeof args.status === 'string'
        ? { status: args.status as 'active' | 'paused' | 'completed' }
        : {}),
      ...(typeof args.progressSummary === 'string' ? { progressSummary: args.progressSummary } : {}),
      ...(typeof args.limit === 'number' ? { limit: args.limit } : {}),
    });
    const summaryMap: Record<typeof action, { zh: string; en: string }> = {
      list: { zh: '已读取 Ordis 长期目标列表', en: 'Listed persistent Ordis goals' },
      create: { zh: '已创建 Ordis 长期追踪目标', en: 'Created persistent Ordis goal' },
      complete: { zh: '已将长期目标标记为完成', en: 'Marked persistent goal as completed' },
      pause: { zh: '已暂停该长期目标追踪', en: 'Paused persistent goal tracking' },
      delete: { zh: '已删除该长期目标', en: 'Deleted persistent goal' },
    };
    return {
      ok: true,
      tool: 'manage_goals',
      data: {
        action,
        summary: en ? summaryMap[action].en : summaryMap[action].zh,
        payload,
      },
    };
  } catch (err) {
    return {
      ok: false,
      tool: 'manage_goals',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const VISION_CONSENT_DENIED_ZH =
  '未开启看屏授权。请先在「设置 → Ordis AI 助手 → 隐私与看屏授权」中选择「仅允许 Warframe 窗口」或「允许前景窗口」。';
const VISION_CONSENT_DENIED_EN =
  'Screen inspection consent is off. Enable "Warframe Window Only" or "Active Foreground Window" in Settings -> Ordis AI -> Privacy & Vision Consent first.';

export type CapturedScreenImage = {
  mediaType: string;
  base64: string;
};

export function parseImageDataUrl(
  rawDataUrl: unknown,
  fallbackMimeType = 'image/png',
): CapturedScreenImage | null {
  if (typeof rawDataUrl !== 'string') return null;
  const trimmed = rawDataUrl.trim();
  if (!trimmed) return null;
  const match = /^data:([^;,\s]+);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(trimmed);
  if (!match) return null;
  const mediaType = match[1].trim().toLowerCase() || fallbackMimeType;
  const base64 = match[2].replace(/\s+/g, '');
  if (!base64) return null;
  return { mediaType, base64 };
}

export type InspectGameScreenActionResult =
  | { ok: true; tool: 'inspect_game_screen'; data: Record<string, unknown> }
  | {
      ok: false;
      tool: 'inspect_game_screen';
      error: string;
      consentRequired?: boolean;
      messageZh?: string;
      messageEn?: string;
    };

export async function executeInspectGameScreenWithImage(
  args: Record<string, unknown>,
  capHooks: AppCapabilitiesHooks | undefined,
  en: boolean,
): Promise<{
  fullResult: InspectGameScreenActionResult;
  capturedImage?: CapturedScreenImage;
}> {
  if (!capHooks?.inspectGameScreen) {
    return {
      fullResult: {
        ok: false,
        tool: 'inspect_game_screen',
        consentRequired: true,
        messageZh: VISION_CONSENT_DENIED_ZH,
        messageEn: VISION_CONSENT_DENIED_EN,
        error: en ? VISION_CONSENT_DENIED_EN : VISION_CONSENT_DENIED_ZH,
      },
    };
  }

  const rawFocus = typeof args.focus === 'string' ? args.focus.trim().toLowerCase() : 'general';
  const focus = (
    rawFocus === 'build' ||
    rawFocus === 'riven' ||
    rawFocus === 'relic' ||
    rawFocus === 'trade'
      ? rawFocus
      : 'general'
  ) as 'build' | 'riven' | 'relic' | 'trade' | 'general';
  const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 160) : undefined;

  try {
    const payload = await capHooks.inspectGameScreen({
      ...(reason ? { reason } : {}),
      focus,
    });
    if (payload.ok === false) {
      const consentRequired = Boolean(payload.consentRequired);
      const messageZh =
        typeof payload.messageZh === 'string' && payload.messageZh.trim()
          ? payload.messageZh.trim()
          : VISION_CONSENT_DENIED_ZH;
      const messageEn =
        typeof payload.messageEn === 'string' && payload.messageEn.trim()
          ? payload.messageEn.trim()
          : VISION_CONSENT_DENIED_EN;
      return {
        fullResult: {
          ok: false,
          tool: 'inspect_game_screen',
          ...(consentRequired ? { consentRequired: true } : {}),
          messageZh,
          messageEn,
          error: en ? messageEn : messageZh,
        },
      };
    }

    const width = typeof payload.width === 'number' ? payload.width : undefined;
    const height = typeof payload.height === 'number' ? payload.height : undefined;
    const mimeType = typeof payload.mimeType === 'string' ? payload.mimeType : 'image/png';
    const scopeMode = typeof payload.scopeMode === 'string' ? payload.scopeMode : 'warframe_only';
    const sourceCategory = typeof payload.sourceCategory === 'string' ? payload.sourceCategory : 'warframe';
    const dims = width && height ? `${width}x${height}` : '';
    const capturedImage = parseImageDataUrl(payload.dataUrl, mimeType) ?? undefined;

    return {
      fullResult: {
        ok: true,
        tool: 'inspect_game_screen',
        data: {
          ok: true,
          captured: true,
          focus,
          ...(reason ? { reason } : {}),
          mimeType,
          hasImageData: Boolean(capturedImage || payload.hasImageData),
          ...(width !== undefined ? { width } : {}),
          ...(height !== undefined ? { height } : {}),
          scopeMode,
          sourceCategory,
          summary: en
            ? `Captured authorized ${sourceCategory} window (${dims || scopeMode})`
            : `已截取授权画面（${sourceCategory}${dims ? ` · ${dims}` : ''}）`,
        },
      },
      ...(capturedImage ? { capturedImage } : {}),
    };
  } catch (err) {
    return {
      fullResult: {
        ok: false,
        tool: 'inspect_game_screen',
        error: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

export async function executeInspectGameScreenToolAction(
  args: Record<string, unknown>,
  capHooks: AppCapabilitiesHooks | undefined,
  en: boolean,
): Promise<InspectGameScreenActionResult> {
  const { fullResult } = await executeInspectGameScreenWithImage(args, capHooks, en);
  return fullResult;
}
