import {
  marketCatalogResolver,
  marketDisplayName,
  marketOrderQuotes,
  marketSlug,
  orderOwned,
  orderQuoteKey,
} from './marketModel.ts';
import { defaultMarketExtras, marketExtras } from './marketSpecial.ts';
import { searchText } from './searchText.ts';
import type { WikiLanguage } from './wiki.ts';

export const MAX_MARKET_PLAN_OPS = 10;
export const MAX_UNDERCUT_CHECKS = 8;
export const WFM_PLATINUM_MIN = 1;
export const WFM_PLATINUM_MAX = 800_000;
export const WFM_QUANTITY_MIN = 1;
export const WFM_QUANTITY_MAX = 9_998;

export type WfmSessionInfo = {
  connected: boolean;
  verified?: boolean;
  accountId?: string | null;
  ingameName?: string | null;
  platform: string;
  status?: string | null;
  sessionGeneration?: number | null;
};

export type WfmItemRecord = {
  id: string;
  slug: string;
  gameRef?: string;
  name?: string;
  maxRank?: number | null;
  subtypes?: string[];
  maxCharges?: number | null;
  maxAmberStars?: number | null;
  maxCyanStars?: number | null;
  bulkTradable?: boolean;
  tags?: string[];
  i18n?: Record<string, { name?: string }>;
};

export type WfmOrderRecord = {
  id: string;
  itemId: string;
  type: 'sell' | 'buy';
  platinum: number;
  quantity: number;
  perTrade?: number;
  visible?: boolean;
  rank?: number;
  subtype?: string;
  charges?: number;
  amberStars?: number;
  cyanStars?: number;
  updatedAt?: string;
  user?: {
    id?: string;
    ingameName?: string;
    status?: string;
    locale?: string;
  };
};

export type AssistantMarketProvider = {
  getSession: () => Promise<WfmSessionInfo>;
  getItems: (session: WfmSessionInfo) => Promise<WfmItemRecord[]>;
  getBook: (session: WfmSessionInfo, slug: string) => Promise<WfmOrderRecord[]>;
  getMyOrders: (session: WfmSessionInfo) => Promise<WfmOrderRecord[]>;
};

export type MarketCatalogItemLike = {
  id: string;
  name: string;
  zh?: string;
  category?: string;
  prime?: boolean;
  recipe?: {
    parts?: readonly { itemId: string; quantity: number }[];
  };
};

export type ResolvedWfmItem = {
  wfmItem: WfmItemRecord;
  catalogItem?: MarketCatalogItemLike;
  nameZh: string;
  nameEn: string;
};

export type MarketBookTarget = {
  rank?: number;
  subtype?: string;
  charges?: number;
  amberStars?: number;
  cyanStars?: number;
};

export type MarketBookQuote = {
  orderId: string;
  platinum: number;
  quantity: number;
  perTrade: number;
  unitPrice: number;
  ingameName: string;
  status: 'ingame' | 'online' | 'offline';
  locale?: string;
  rank?: number;
  subtype?: string;
};

export type MarketBookSummary = {
  topIngameSells: MarketBookQuote[];
  topIngameBuys: MarketBookQuote[];
  topOnlineSells: MarketBookQuote[];
  topOnlineBuys: MarketBookQuote[];
  lowestIngameSell: number | null;
  highestIngameBuy: number | null;
  lowestOnlineSell: number | null;
  highestOnlineBuy: number | null;
  spread: number | null;
  suggestedCompetitiveSell: number | null;
  totalIngameSellers: number;
  totalIngameBuyers: number;
  totalOnlineSellers: number;
  totalOnlineBuyers: number;
};

export type MyOrderAnalysisEntry = {
  orderId: string;
  wfmItemId: string;
  slug: string | null;
  lotusItemId: string | null;
  itemNameZh: string;
  itemNameEn: string;
  type: 'sell' | 'buy';
  platinum: number;
  quantity: number;
  perTrade: number;
  visible: boolean;
  rank?: number;
  subtype?: string;
  updatedAt?: string;
  lowestSell: number | null;
  undercutBy: number | null;
  isUndercut: boolean;
  suggestedPrice: number | null;
};

export type MyOrdersAnalysis = {
  totalOrders: number;
  sellCount: number;
  buyCount: number;
  visibleCount: number;
  hiddenCount: number;
  totalSellPlatinum: number;
  totalBuyPlatinum: number;
  undercutCount: number;
  orders: MyOrderAnalysisEntry[];
};

export type MarketOrderOperationKind =
  | 'create'
  | 'update'
  | 'delete'
  | 'close'
  | 'set_all_visibility';

export type MarketOrderWarning = {
  severity: 'warn' | 'danger';
  code:
    | 'price_far_below_market'
    | 'exceeds_owned_stock'
    | 'duplicate_sell_order'
    | 'no_effective_change';
  messageZh: string;
  messageEn: string;
};

export type MarketOrderPlannedOp = {
  opId: string;
  kind: MarketOrderOperationKind;
  orderId?: string;
  wfmItemId?: string;
  slug?: string;
  lotusItemId?: string;
  itemNameZh: string;
  itemNameEn: string;
  orderType?: 'sell' | 'buy';
  platinum?: number;
  previousPlatinum?: number | null;
  quantity?: number;
  previousQuantity?: number | null;
  visible?: boolean;
  previousVisible?: boolean | null;
  rank?: number;
  subtype?: string;
  charges?: number;
  amberStars?: number;
  cyanStars?: number;
  perTrade?: number;
  marketLowestSell?: number | null;
  ownedCount?: number | null;
  warnings: MarketOrderWarning[];
  reason?: string;
};

export type MarketOrderActionPlan = {
  planId: string;
  createdAt: string;
  summaryZh: string;
  summaryEn: string;
  platform: string;
  accountId: string;
  ingameName: string | null;
  sessionGeneration: number | null;
  operations: MarketOrderPlannedOp[];
  rejected: { index: number; messageZh: string; messageEn: string }[];
};

export type MarketPlanOpOverride = {
  platinum?: number;
  quantity?: number;
  visible?: boolean;
};

export type MarketOrderPatchRequest = {
  action: 'create' | 'update' | 'delete' | 'close' | 'update_group';
  key: string;
  body: Record<string, string | number | boolean>;
};

export type MarketOrderExecutionStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'skipped'
  | 'uncertain';

export type MarketOrderExecutionReceipt = {
  opId: string;
  status: MarketOrderExecutionStatus;
  messageZh: string;
  messageEn: string;
  createdOrderId?: string;
};

export type RawMarketOrderOperationInput = {
  kind: MarketOrderOperationKind;
  orderId?: string;
  wfmItemId?: string;
  slug?: string;
  lotusItemId?: string;
  query?: string;
  orderType?: 'sell' | 'buy';
  platinum?: number;
  quantity?: number;
  visible?: boolean;
  rank?: number;
  subtype?: string;
  charges?: number;
  amberStars?: number;
  cyanStars?: number;
  perTrade?: number;
  reason?: string;
};

export type BuildMarketOrderActionPlanInput = {
  planId?: string;
  createdAt?: string;
  session: WfmSessionInfo;
  operations: readonly RawMarketOrderOperationInput[];
  wfmItems: readonly WfmItemRecord[];
  myOrders: readonly WfmOrderRecord[];
  catalog: readonly MarketCatalogItemLike[];
  tradableSlugs?: Readonly<Record<string, string>>;
  inventory?: Record<string, unknown> | null;
  masterySources?: Record<string, unknown> | null;
  lowestSellByQuoteKey?: Readonly<Record<string, number | null | undefined>>;
  lowestSellBySlug?: Readonly<Record<string, number | null | undefined>>;
};

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeTerm(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

function compactTerm(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function englishNameOf(item: WfmItemRecord): string {
  return cleanString(item.i18n?.en?.name) || cleanString(item.name) || item.slug || item.id;
}

function isValidInt(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export function parseWfmOrdersPayload(data: unknown): WfmOrderRecord[] {
  if (Array.isArray(data)) {
    return data.filter((row): row is WfmOrderRecord => Boolean(row && typeof row === 'object'));
  }
  if (data && typeof data === 'object') {
    const obj = data as { sell?: unknown; buy?: unknown };
    if (Array.isArray(obj.sell) && Array.isArray(obj.buy)) {
      return [...obj.sell, ...obj.buy].filter(
        (row): row is WfmOrderRecord => Boolean(row && typeof row === 'object'),
      );
    }
  }
  return [];
}

export function computeCompetitiveSellPrice(lowestIngameSell: number | null): number | null {
  if (lowestIngameSell === null || !Number.isFinite(lowestIngameSell) || lowestIngameSell <= 0) {
    return null;
  }
  const rounded = Math.floor(lowestIngameSell);
  if (rounded <= 1) return 1;
  return Math.max(1, rounded - 1);
}

export function resolveWfmItem(
  queryOrSlugOrId: string,
  wfmItems: readonly WfmItemRecord[],
  catalog: readonly MarketCatalogItemLike[],
  tradableSlugs: Readonly<Record<string, string>> = {},
): ResolvedWfmItem | null {
  const raw = cleanString(queryOrSlugOrId);
  if (!raw || wfmItems.length === 0) return null;

  const catalogResolver = marketCatalogResolver(
    catalog as unknown as Record<string, unknown>[],
    tradableSlugs as Record<string, string>,
  );

  const wrap = (wfmItem: WfmItemRecord, explicitCatalog?: MarketCatalogItemLike): ResolvedWfmItem => {
    const local = (explicitCatalog ?? catalogResolver(wfmItem)) as MarketCatalogItemLike | undefined;
    const nameEn = englishNameOf(wfmItem);
    const nameZh = marketDisplayName(wfmItem, local, 'zh-CN');
    return {
      wfmItem,
      ...(local ? { catalogItem: local } : {}),
      nameZh,
      nameEn,
    };
  };

  const lower = raw.toLowerCase();
  const slugified = marketSlug(raw);
  const byId = new Map<string, WfmItemRecord>();
  const bySlug = new Map<string, WfmItemRecord>();
  const byGameRef = new Map<string, WfmItemRecord>();

  for (const item of wfmItems) {
    if (item.id) byId.set(item.id.toLowerCase(), item);
    if (item.slug) bySlug.set(item.slug.toLowerCase(), item);
    if (item.gameRef) byGameRef.set(item.gameRef.toLowerCase(), item);
  }

  // 1. Direct exact matches: WFM ID, slug, gameRef, or tradableSlugs mapping.
  const exactId = byId.get(lower);
  if (exactId) return wrap(exactId);

  const exactSlug = bySlug.get(lower) ?? (slugified ? bySlug.get(slugified) : undefined);
  if (exactSlug) return wrap(exactSlug);

  const exactRef = byGameRef.get(lower);
  if (exactRef) return wrap(exactRef);

  const mappedSlug = Object.prototype.hasOwnProperty.call(tradableSlugs, raw)
    ? tradableSlugs[raw]
    : Object.prototype.hasOwnProperty.call(tradableSlugs, lower)
      ? tradableSlugs[lower]
      : undefined;
  if (typeof mappedSlug === 'string' && mappedSlug) {
    const mapped = bySlug.get(mappedSlug.toLowerCase());
    if (mapped) return wrap(mapped);
  }

  // Detect set suffix intent ("套装" / "set" / "_set").
  const wantsSet = /(?:^|[\s_])set$|套装$/i.test(raw);
  const strippedBase = raw
    .replace(/(?:[\s_]+set|套装)\s*$/i, '')
    .trim();
  const strippedSlug = strippedBase ? marketSlug(strippedBase) : '';

  if (wantsSet && strippedSlug) {
    const setItem = bySlug.get(`${strippedSlug}_set`);
    if (setItem) return wrap(setItem);
  }
  if (!wantsSet && slugified) {
    const setCandidate = bySlug.get(`${slugified}_set`);
    if (setCandidate && !bySlug.has(slugified)) {
      return wrap(setCandidate);
    }
  }

  // 2. Match against local catalog (handles Chinese names, aliases, and Lotus IDs).
  const normQuery = normalizeTerm(raw);
  const compactQuery = compactTerm(raw);
  const normStripped = strippedBase ? normalizeTerm(strippedBase) : '';
  const compactStripped = strippedBase ? compactTerm(strippedBase) : '';

  let bestCatalog: { item: MarketCatalogItemLike; score: number } | null = null;
  for (const cat of catalog) {
    const idLower = cat.id.toLowerCase();
    const nameNorm = normalizeTerm(cat.name);
    const zhNorm = cat.zh ? normalizeTerm(cat.zh) : '';
    const nameCompact = compactTerm(cat.name);
    const zhCompact = cat.zh ? compactTerm(cat.zh) : '';

    let score = 0;
    if (idLower === lower) score = 1000;
    else if (nameNorm === normQuery || (zhNorm && zhNorm === normQuery)) score = 950;
    else if (
      normStripped &&
      (nameNorm === normStripped || (zhNorm && zhNorm === normStripped))
    ) {
      score = 920;
    } else if (
      compactQuery &&
      (nameCompact === compactQuery || (zhCompact && zhCompact === compactQuery))
    ) {
      score = 900;
    } else if (
      compactStripped &&
      (nameCompact === compactStripped || (zhCompact && zhCompact === compactStripped))
    ) {
      score = 880;
    } else if (searchText(strippedBase || raw, cat.name, cat.zh ?? '', cat.id)) {
      const shortest = Math.min(
        nameNorm.length || 999,
        zhNorm ? zhNorm.length : 999,
      );
      score = 500 - Math.min(200, shortest);
    }

    if (score > 0 && (!bestCatalog || score > bestCatalog.score)) {
      bestCatalog = { item: cat, score };
    }
  }

  if (bestCatalog) {
    const cat = bestCatalog.item;
    const catSlug = marketSlug(cat.name);
    const rawSlugFromMap = Object.hasOwn(tradableSlugs, cat.id) ? tradableSlugs[cat.id] : undefined;
    const slugFromMap = typeof rawSlugFromMap === 'string' ? rawSlugFromMap.toLowerCase() : undefined;
    const candidates: (WfmItemRecord | undefined)[] = wantsSet
      ? [
          bySlug.get(`${catSlug}_set`),
          slugFromMap ? bySlug.get(slugFromMap.endsWith('_set') ? slugFromMap : `${slugFromMap}_set`) : undefined,
          slugFromMap ? bySlug.get(slugFromMap) : undefined,
          byGameRef.get(cat.id.toLowerCase()),
          bySlug.get(catSlug),
        ]
      : [
          byGameRef.get(cat.id.toLowerCase()),
          slugFromMap ? bySlug.get(slugFromMap) : undefined,
          bySlug.get(catSlug),
          bySlug.get(`${catSlug}_set`),
        ];

    for (const candidate of candidates) {
      if (candidate) return wrap(candidate, cat);
    }
  }

  // 3. Fallback fuzzy search directly across WFM items (EN + ZH i18n + slug).
  let bestWfm: { item: WfmItemRecord; score: number } | null = null;
  for (const item of wfmItems) {
    const enName = englishNameOf(item);
    const local = catalogResolver(item) as MarketCatalogItemLike | undefined;
    const zhName = marketDisplayName(item, local, 'zh-CN');
    const enNorm = normalizeTerm(enName);
    const zhNorm = normalizeTerm(zhName);
    const enCompact = compactTerm(enName);
    const zhCompact = compactTerm(zhName);

    let score = 0;
    if (enNorm === normQuery || zhNorm === normQuery) score = 950;
    else if (enCompact === compactQuery || zhCompact === compactQuery) score = 900;
    else if (
      normStripped &&
      wantsSet &&
      item.slug.endsWith('_set') &&
      (enNorm === `${normStripped} set` || zhNorm.startsWith(normStripped))
    ) {
      score = 880;
    } else if (searchText(raw, enName, zhName, item.slug)) {
      score = 450 - Math.min(200, enNorm.length);
      if (wantsSet && item.slug.endsWith('_set')) score += 60;
      if (!wantsSet && !item.slug.endsWith('_set')) score += 20;
    }

    if (score > 0 && (!bestWfm || score > bestWfm.score)) {
      bestWfm = { item, score };
    }
  }

  return bestWfm ? wrap(bestWfm.item) : null;
}

function toMarketBookQuote(row: WfmOrderRecord): MarketBookQuote {
  const perTrade = Number.isInteger(row.perTrade) && (row.perTrade ?? 1) > 0 ? (row.perTrade ?? 1) : 1;
  const statusRaw = row.user?.status;
  const status: 'ingame' | 'online' | 'offline' =
    statusRaw === 'ingame' ? 'ingame' : statusRaw === 'online' ? 'online' : 'offline';
  return {
    orderId: String(row.id ?? ''),
    platinum: row.platinum,
    quantity: row.quantity,
    perTrade,
    unitPrice: row.platinum / perTrade,
    ingameName: cleanString(row.user?.ingameName) || 'Unknown',
    status,
    ...(row.user?.locale ? { locale: row.user.locale } : {}),
    ...(row.rank !== undefined ? { rank: row.rank } : {}),
    ...(row.subtype ? { subtype: row.subtype } : {}),
  };
}

export function summarizeMarketBook(
  rows: readonly WfmOrderRecord[],
  target: MarketBookTarget = {},
  selfAccountId?: string | null,
): MarketBookSummary {
  const selfId = cleanString(selfAccountId);
  const filteredInput = selfId
    ? rows.filter(row => row?.user?.id !== selfId)
    : [...rows];

  const onlineQuotes = marketOrderQuotes(
    filteredInput as Record<string, unknown>[],
    target as Record<string, unknown>,
    false,
  ) as WfmOrderRecord[];

  const onlineSells = onlineQuotes.filter(q => q.type === 'sell');
  const onlineBuys = onlineQuotes.filter(q => q.type === 'buy');
  const ingameSells = onlineSells.filter(q => q.user?.status === 'ingame');
  const ingameBuys = onlineBuys.filter(q => q.user?.status === 'ingame');

  const topIngameSells = ingameSells.slice(0, 5).map(toMarketBookQuote);
  const topIngameBuys = ingameBuys.slice(0, 5).map(toMarketBookQuote);
  const topOnlineSells = onlineSells.slice(0, 5).map(toMarketBookQuote);
  const topOnlineBuys = onlineBuys.slice(0, 5).map(toMarketBookQuote);

  const lowestIngameSell = topIngameSells[0]?.unitPrice ?? null;
  const highestIngameBuy = topIngameBuys[0]?.unitPrice ?? null;
  const lowestOnlineSell = topOnlineSells[0]?.unitPrice ?? null;
  const highestOnlineBuy = topOnlineBuys[0]?.unitPrice ?? null;

  const spread =
    lowestIngameSell !== null && highestIngameBuy !== null
      ? Number((lowestIngameSell - highestIngameBuy).toFixed(2))
      : null;

  const suggestedCompetitiveSell = computeCompetitiveSellPrice(lowestIngameSell);

  return {
    topIngameSells,
    topIngameBuys,
    topOnlineSells,
    topOnlineBuys,
    lowestIngameSell,
    highestIngameBuy,
    lowestOnlineSell,
    highestOnlineBuy,
    spread,
    suggestedCompetitiveSell,
    totalIngameSellers: ingameSells.length,
    totalIngameBuyers: ingameBuys.length,
    totalOnlineSellers: onlineSells.length,
    totalOnlineBuyers: onlineBuys.length,
  };
}

export function analyzeMyOrders(
  myOrders: readonly WfmOrderRecord[],
  wfmItems: readonly WfmItemRecord[],
  catalog: readonly MarketCatalogItemLike[],
  lowestByOrderKey: Readonly<Record<string, number | null | undefined>>,
  _lang: WikiLanguage = 'zh',
  tradableSlugs: Readonly<Record<string, string>> = {},
): MyOrdersAnalysis {
  const byWfmId = new Map<string, WfmItemRecord>();
  for (const item of wfmItems) {
    if (item.id) byWfmId.set(item.id, item);
  }
  const catalogResolver = marketCatalogResolver(
    catalog as unknown as Record<string, unknown>[],
    tradableSlugs as Record<string, string>,
  );

  let sellCount = 0;
  let buyCount = 0;
  let visibleCount = 0;
  let hiddenCount = 0;
  let totalSellPlatinum = 0;
  let totalBuyPlatinum = 0;
  let undercutCount = 0;

  const entries: MyOrderAnalysisEntry[] = [];

  for (const order of myOrders) {
    if (!order || !order.id || (order.type !== 'sell' && order.type !== 'buy')) continue;
    const wfmItem = byWfmId.get(order.itemId);
    const local = wfmItem
      ? (catalogResolver(wfmItem) as MarketCatalogItemLike | undefined)
      : undefined;
    const itemNameEn = wfmItem ? englishNameOf(wfmItem) : order.itemId;
    const itemNameZh = wfmItem ? marketDisplayName(wfmItem, local, 'zh-CN') : itemNameEn;
    const visible = order.visible !== false;
    const perTrade =
      Number.isInteger(order.perTrade) && (order.perTrade ?? 1) > 0 ? (order.perTrade ?? 1) : 1;
    const orderTotal = (order.platinum / perTrade) * order.quantity;

    if (order.type === 'sell') {
      sellCount += 1;
      if (Number.isFinite(orderTotal)) totalSellPlatinum += orderTotal;
    } else {
      buyCount += 1;
      if (Number.isFinite(orderTotal)) totalBuyPlatinum += orderTotal;
    }
    if (visible) visibleCount += 1;
    else hiddenCount += 1;

    const key = orderQuoteKey(order);
    const rawLowest = lowestByOrderKey[key];
    const lowestSell =
      typeof rawLowest === 'number' && Number.isFinite(rawLowest) && rawLowest > 0
        ? rawLowest
        : null;

    const unitPrice = order.platinum / perTrade;
    const undercutBy =
      order.type === 'sell' && lowestSell !== null && unitPrice > lowestSell
        ? Number((unitPrice - lowestSell).toFixed(2))
        : null;
    const isUndercut = undercutBy !== null && undercutBy > 0;
    if (isUndercut) undercutCount += 1;

    const suggestedPrice =
      order.type === 'sell' && lowestSell !== null
        ? computeCompetitiveSellPrice(lowestSell * perTrade)
        : null;

    entries.push({
      orderId: order.id,
      wfmItemId: order.itemId,
      slug: wfmItem?.slug ?? null,
      lotusItemId: wfmItem?.gameRef ?? local?.id ?? null,
      itemNameZh,
      itemNameEn,
      type: order.type,
      platinum: order.platinum,
      quantity: order.quantity,
      perTrade,
      visible,
      ...(order.rank !== undefined ? { rank: order.rank } : {}),
      ...(order.subtype ? { subtype: order.subtype } : {}),
      ...(order.updatedAt ? { updatedAt: order.updatedAt } : {}),
      lowestSell,
      undercutBy,
      isUndercut,
      suggestedPrice,
    });
  }

  entries.sort((a, b) => {
    if (a.isUndercut !== b.isUndercut) return a.isUndercut ? -1 : 1;
    if (a.isUndercut && b.isUndercut) {
      const diff = (b.undercutBy ?? 0) - (a.undercutBy ?? 0);
      if (diff !== 0) return diff;
    }
    if (a.type !== b.type) return a.type === 'sell' ? -1 : 1;
    if (a.visible !== b.visible) return a.visible ? -1 : 1;
    return b.platinum - a.platinum || a.itemNameEn.localeCompare(b.itemNameEn);
  });

  return {
    totalOrders: entries.length,
    sellCount,
    buyCount,
    visibleCount,
    hiddenCount,
    totalSellPlatinum: Math.round(totalSellPlatinum),
    totalBuyPlatinum: Math.round(totalBuyPlatinum),
    undercutCount,
    orders: entries,
  };
}

function buildPriceAnomalyWarning(
  platinum: number,
  marketLowestSell: number | null,
  perTrade = 1,
): MarketOrderWarning | null {
  if (marketLowestSell === null || !Number.isFinite(marketLowestSell) || marketLowestSell <= 0) {
    return null;
  }
  const normalizedPerTrade = Number.isInteger(perTrade) && perTrade > 0 ? perTrade : 1;
  const effectiveLowest = marketLowestSell * normalizedPerTrade;
  const threshold = effectiveLowest * 0.7;
  if (platinum < threshold || (effectiveLowest >= 30 && platinum < 10)) {
    const pct = Math.round((1 - platinum / effectiveLowest) * 100);
    const displayLowest = Number(effectiveLowest.toFixed(2));
    return {
      severity: 'danger',
      code: 'price_far_below_market',
      messageZh: `挂牌价 ${platinum}p 明显低于当前游戏内最低卖价 ${displayLowest}p（低约 ${pct}%，可能亏白金），请仔细核对`,
      messageEn: `Listed price ${platinum}p is ~${pct}% below the live in-game lowest sell (${displayLowest}p) — double-check to avoid losing Platinum`,
    };
  }
  return null;
}

function hasVariantDimensions(wfmItem: WfmItemRecord | undefined): boolean {
  if (!wfmItem) return false;
  return (
    wfmItem.maxRank != null ||
    (wfmItem.subtypes?.length ?? 0) > 0 ||
    wfmItem.maxCharges != null ||
    wfmItem.maxAmberStars != null ||
    wfmItem.maxCyanStars != null
  );
}

function resolveMarketLowestSell(
  wfmItem: WfmItemRecord | undefined,
  quoteKey: string,
  lowestSellByQuoteKey: Readonly<Record<string, number | null | undefined>>,
  lowestSellBySlug: Readonly<Record<string, number | null | undefined>>,
): number | null {
  const rawLowest = hasVariantDimensions(wfmItem)
    ? (lowestSellByQuoteKey[quoteKey] ?? null)
    : (lowestSellByQuoteKey[quoteKey] ??
        (wfmItem?.slug ? lowestSellBySlug[wfmItem.slug] : undefined) ??
        null);
  return typeof rawLowest === 'number' && Number.isFinite(rawLowest) && rawLowest > 0
    ? rawLowest
    : null;
}

function buildStockWarning(quantity: number, ownedCount: number | null): MarketOrderWarning | null {
  if (ownedCount === null || !Number.isFinite(ownedCount)) return null;
  if (quantity > ownedCount) {
    return {
      severity: 'warn',
      code: 'exceeds_owned_stock',
      messageZh: `挂牌数量（${quantity}）超过当前同步库存（${ownedCount}）`,
      messageEn: `Listed quantity (${quantity}) exceeds currently synced stock (${ownedCount})`,
    };
  }
  return null;
}

function sameVariantForDuplicate(
  order: WfmOrderRecord,
  wfmItemId: string,
  rank?: number,
  subtype?: string,
): boolean {
  if (order.itemId !== wfmItemId) return false;
  if ((order.rank ?? 0) !== (rank ?? 0)) return false;
  if ((order.subtype ?? '') !== (subtype ?? '')) return false;
  return true;
}

export function buildMarketOrderActionPlan(
  input: BuildMarketOrderActionPlanInput,
): MarketOrderActionPlan {
  const {
    session,
    operations: rawOps,
    wfmItems,
    myOrders,
    catalog,
    tradableSlugs = {},
    inventory = null,
    masterySources = null,
    lowestSellByQuoteKey = {},
    lowestSellBySlug = {},
  } = input;

  const byWfmId = new Map<string, WfmItemRecord>();
  for (const item of wfmItems) {
    if (item.id) byWfmId.set(item.id, item);
  }
  const myOrderById = new Map<string, WfmOrderRecord>();
  for (const order of myOrders) {
    if (order?.id) myOrderById.set(order.id, order);
  }
  const catalogResolver = marketCatalogResolver(
    catalog as unknown as Record<string, unknown>[],
    tradableSlugs as Record<string, string>,
  );

  const planId =
    input.planId ??
    `wfm-plan-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const createdAt = input.createdAt ?? new Date().toISOString();

  const planned: MarketOrderPlannedOp[] = [];
  const rejected: { index: number; messageZh: string; messageEn: string }[] = [];

  for (let index = 0; index < rawOps.length; index++) {
    const op = rawOps[index];
    if (planned.length >= MAX_MARKET_PLAN_OPS) {
      rejected.push({
        index,
        messageZh: `单次方案最多支持 ${MAX_MARKET_PLAN_OPS} 项操作，超出部分已忽略`,
        messageEn: `A single plan supports at most ${MAX_MARKET_PLAN_OPS} operations; extra item skipped`,
      });
      continue;
    }

    const opId = `${planId}:op:${index + 1}`;
    const reason = cleanString(op.reason) || undefined;

    if (op.kind === 'set_all_visibility') {
      if (typeof op.visible !== 'boolean') {
        rejected.push({
          index,
          messageZh: '全部显隐操作缺少有效的 visible 布尔值',
          messageEn: 'set_all_visibility requires a boolean visible flag',
        });
        continue;
      }
      const affectedCount = myOrders.filter(o => (o.visible !== false) !== op.visible).length;
      const warnings: MarketOrderWarning[] = [];
      if (myOrders.length === 0) {
        warnings.push({
          severity: 'warn',
          code: 'no_effective_change',
          messageZh: '当前账号暂无挂单可切换可见性',
          messageEn: 'No active orders on this account to update visibility',
        });
      } else if (affectedCount === 0) {
        warnings.push({
          severity: 'warn',
          code: 'no_effective_change',
          messageZh: op.visible
            ? '所有订单目前均已处于上架显示状态'
            : '所有订单目前均已处于隐藏状态',
          messageEn: op.visible
            ? 'All orders are already visible'
            : 'All orders are already hidden',
        });
      }

      planned.push({
        opId,
        kind: 'set_all_visibility',
        itemNameZh: op.visible
          ? `全部订单上架显示（影响 ${affectedCount}/${myOrders.length} 笔）`
          : `全部订单隐藏下架（影响 ${affectedCount}/${myOrders.length} 笔）`,
        itemNameEn: op.visible
          ? `Show all orders (${affectedCount}/${myOrders.length} affected)`
          : `Hide all orders (${affectedCount}/${myOrders.length} affected)`,
        visible: op.visible,
        warnings,
        ...(reason ? { reason } : {}),
      });
      continue;
    }

    if (op.kind === 'create') {
      const orderType = op.orderType;
      if (orderType !== 'sell' && orderType !== 'buy') {
        rejected.push({
          index,
          messageZh: '新建订单必须指定 orderType 为 sell（出售）或 buy（收购）',
          messageEn: 'create requires orderType to be "sell" or "buy"',
        });
        continue;
      }
      if (!isValidInt(op.platinum, WFM_PLATINUM_MIN, WFM_PLATINUM_MAX)) {
        rejected.push({
          index,
          messageZh: `价格须为 ${WFM_PLATINUM_MIN}–${WFM_PLATINUM_MAX} 的整数白金`,
          messageEn: `platinum must be an integer between ${WFM_PLATINUM_MIN} and ${WFM_PLATINUM_MAX}`,
        });
        continue;
      }
      const quantity = op.quantity ?? 1;
      if (!isValidInt(quantity, WFM_QUANTITY_MIN, WFM_QUANTITY_MAX)) {
        rejected.push({
          index,
          messageZh: `数量须为 ${WFM_QUANTITY_MIN}–${WFM_QUANTITY_MAX} 的整数`,
          messageEn: `quantity must be an integer between ${WFM_QUANTITY_MIN} and ${WFM_QUANTITY_MAX}`,
        });
        continue;
      }

      const lookupKey =
        cleanString(op.wfmItemId) ||
        cleanString(op.slug) ||
        cleanString(op.lotusItemId) ||
        cleanString(op.query);
      const resolved = lookupKey
        ? resolveWfmItem(lookupKey, wfmItems, catalog, tradableSlugs)
        : null;
      if (!resolved) {
        rejected.push({
          index,
          messageZh: `未能匹配 Warframe.market 物品：${lookupKey || '（未提供）'}`,
          messageEn: `Could not resolve Warframe.market item: ${lookupKey || '(empty)'}`,
        });
        continue;
      }

      const { wfmItem, catalogItem, nameZh, nameEn } = resolved;
      let rank: number | undefined;
      if (wfmItem.maxRank != null) {
        const chosenRank = op.rank ?? 0;
        if (!isValidInt(chosenRank, 0, wfmItem.maxRank)) {
          rejected.push({
            index,
            messageZh: `${nameZh} 的等级须为 0–${wfmItem.maxRank} 的整数`,
            messageEn: `rank for ${nameEn} must be an integer between 0 and ${wfmItem.maxRank}`,
          });
          continue;
        }
        rank = chosenRank;
      }

      const itemForExtras = {
        maxRank: wfmItem.maxRank ?? undefined,
        subtypes: wfmItem.subtypes,
        maxCharges: wfmItem.maxCharges ?? undefined,
        maxAmberStars: wfmItem.maxAmberStars ?? undefined,
        maxCyanStars: wfmItem.maxCyanStars ?? undefined,
        bulkTradable: wfmItem.bulkTradable,
      };
      const defaultExtras = defaultMarketExtras(itemForExtras);
      const rawExtras = {
        ...defaultExtras,
        ...(op.subtype !== undefined ? { subtype: op.subtype } : {}),
        ...(op.charges !== undefined ? { charges: op.charges } : {}),
        ...(op.amberStars !== undefined ? { amberStars: op.amberStars } : {}),
        ...(op.cyanStars !== undefined ? { cyanStars: op.cyanStars } : {}),
        ...(op.perTrade !== undefined ? { perTrade: op.perTrade } : {}),
      };

      let validatedExtras: ReturnType<typeof marketExtras>;
      try {
        validatedExtras = marketExtras(itemForExtras, rawExtras, quantity);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        rejected.push({
          index,
          messageZh: `${nameZh} 规格参数无效：${msg}`,
          messageEn: `Invalid variant options for ${nameEn}: ${msg}`,
        });
        continue;
      }

      const syntheticOrder = {
        itemId: wfmItem.id,
        ...(rank !== undefined ? { rank } : {}),
        ...validatedExtras,
      };
      const quoteKey = orderQuoteKey(syntheticOrder);
      const marketLowestSell = resolveMarketLowestSell(
        wfmItem,
        quoteKey,
        lowestSellByQuoteKey,
        lowestSellBySlug,
      );

      const ownedCount = inventory
        ? orderOwned(wfmItem, catalogItem, inventory, masterySources, syntheticOrder)
        : null;

      const warnings: MarketOrderWarning[] = [];
      if (orderType === 'sell') {
        const priceWarn = buildPriceAnomalyWarning(
          op.platinum,
          marketLowestSell,
          validatedExtras.perTrade ?? 1,
        );
        if (priceWarn) warnings.push(priceWarn);
        const stockWarn = buildStockWarning(quantity, ownedCount);
        if (stockWarn) warnings.push(stockWarn);
        const duplicate = myOrders.some(
          existing =>
            existing.type === 'sell' &&
            sameVariantForDuplicate(existing, wfmItem.id, rank, validatedExtras.subtype),
        );
        if (duplicate) {
          warnings.push({
            severity: 'warn',
            code: 'duplicate_sell_order',
            messageZh: '你已有同规格的在售卖单，建议直接修改已有订单而非重复上架',
            messageEn:
              'You already have an active sell order for this variant; consider updating it instead of duplicating',
          });
        }
      }

      planned.push({
        opId,
        kind: 'create',
        wfmItemId: wfmItem.id,
        slug: wfmItem.slug,
        ...(wfmItem.gameRef || catalogItem?.id
          ? { lotusItemId: wfmItem.gameRef ?? catalogItem?.id }
          : {}),
        itemNameZh: nameZh,
        itemNameEn: nameEn,
        orderType,
        platinum: op.platinum,
        quantity,
        visible: op.visible ?? true,
        ...(rank !== undefined ? { rank } : {}),
        ...(validatedExtras.subtype ? { subtype: validatedExtras.subtype } : {}),
        ...(validatedExtras.charges !== undefined ? { charges: validatedExtras.charges } : {}),
        ...(validatedExtras.amberStars !== undefined
          ? { amberStars: validatedExtras.amberStars }
          : {}),
        ...(validatedExtras.cyanStars !== undefined
          ? { cyanStars: validatedExtras.cyanStars }
          : {}),
        ...(validatedExtras.perTrade !== undefined ? { perTrade: validatedExtras.perTrade } : {}),
        marketLowestSell,
        ownedCount,
        warnings,
        ...(reason ? { reason } : {}),
      });
      continue;
    }

    // Remaining kinds: 'update' | 'delete' | 'close' all require an existing orderId.
    const orderId = cleanString(op.orderId);
    if (!orderId) {
      rejected.push({
        index,
        messageZh: `${op.kind} 操作缺少 orderId`,
        messageEn: `${op.kind} operation requires a valid orderId`,
      });
      continue;
    }
    const existing = myOrderById.get(orderId);
    if (!existing) {
      rejected.push({
        index,
        messageZh: `未在当前账号订单中找到订单 ID：${orderId}`,
        messageEn: `Order ID not found in your active orders: ${orderId}`,
      });
      continue;
    }

    const wfmItem = byWfmId.get(existing.itemId);
    const local = wfmItem
      ? (catalogResolver(wfmItem) as MarketCatalogItemLike | undefined)
      : undefined;
    const itemNameEn = wfmItem ? englishNameOf(wfmItem) : existing.itemId;
    const itemNameZh = wfmItem ? marketDisplayName(wfmItem, local, 'zh-CN') : itemNameEn;
    const quoteKey = orderQuoteKey(existing);
    const marketLowestSell = resolveMarketLowestSell(
      wfmItem,
      quoteKey,
      lowestSellByQuoteKey,
      lowestSellBySlug,
    );
    const ownedCount =
      inventory && wfmItem
        ? orderOwned(wfmItem, local, inventory, masterySources, existing)
        : null;

    if (op.kind === 'delete') {
      planned.push({
        opId,
        kind: 'delete',
        orderId: existing.id,
        wfmItemId: existing.itemId,
        ...(wfmItem?.slug ? { slug: wfmItem.slug } : {}),
        ...(wfmItem?.gameRef || local?.id ? { lotusItemId: wfmItem?.gameRef ?? local?.id } : {}),
        itemNameZh,
        itemNameEn,
        orderType: existing.type,
        previousPlatinum: existing.platinum,
        previousQuantity: existing.quantity,
        previousVisible: existing.visible !== false,
        ...(existing.rank !== undefined ? { rank: existing.rank } : {}),
        ...(existing.subtype ? { subtype: existing.subtype } : {}),
        ...(existing.perTrade !== undefined ? { perTrade: existing.perTrade } : {}),
        marketLowestSell,
        ownedCount,
        warnings: [],
        ...(reason ? { reason } : {}),
      });
      continue;
    }

    if (op.kind === 'close') {
      const closeQty = op.quantity ?? 1;
      if (!isValidInt(closeQty, 1, existing.quantity)) {
        rejected.push({
          index,
          messageZh: `成交数量须为 1–${existing.quantity} 的整数（当前挂单剩余 ${existing.quantity}）`,
          messageEn: `close quantity must be an integer between 1 and ${existing.quantity}`,
        });
        continue;
      }
      planned.push({
        opId,
        kind: 'close',
        orderId: existing.id,
        wfmItemId: existing.itemId,
        ...(wfmItem?.slug ? { slug: wfmItem.slug } : {}),
        ...(wfmItem?.gameRef || local?.id ? { lotusItemId: wfmItem?.gameRef ?? local?.id } : {}),
        itemNameZh,
        itemNameEn,
        orderType: existing.type,
        platinum: existing.platinum,
        previousPlatinum: existing.platinum,
        quantity: closeQty,
        previousQuantity: existing.quantity,
        previousVisible: existing.visible !== false,
        ...(existing.rank !== undefined ? { rank: existing.rank } : {}),
        ...(existing.subtype ? { subtype: existing.subtype } : {}),
        ...(existing.perTrade !== undefined ? { perTrade: existing.perTrade } : {}),
        marketLowestSell,
        ownedCount,
        warnings: [],
        ...(reason ? { reason } : {}),
      });
      continue;
    }

    // op.kind === 'update'
    const nextPlatinum = op.platinum ?? existing.platinum;
    const nextQuantity = op.quantity ?? existing.quantity;
    const prevVisible = existing.visible !== false;
    const nextVisible = op.visible ?? prevVisible;

    if (!isValidInt(nextPlatinum, WFM_PLATINUM_MIN, WFM_PLATINUM_MAX)) {
      rejected.push({
        index,
        messageZh: `更新价格须为 ${WFM_PLATINUM_MIN}–${WFM_PLATINUM_MAX} 的整数白金`,
        messageEn: `updated platinum must be an integer between ${WFM_PLATINUM_MIN} and ${WFM_PLATINUM_MAX}`,
      });
      continue;
    }
    if (!isValidInt(nextQuantity, WFM_QUANTITY_MIN, WFM_QUANTITY_MAX)) {
      rejected.push({
        index,
        messageZh: `更新数量须为 ${WFM_QUANTITY_MIN}–${WFM_QUANTITY_MAX} 的整数`,
        messageEn: `updated quantity must be an integer between ${WFM_QUANTITY_MIN} and ${WFM_QUANTITY_MAX}`,
      });
      continue;
    }

    const warnings: MarketOrderWarning[] = [];
    if (
      nextPlatinum === existing.platinum &&
      nextQuantity === existing.quantity &&
      nextVisible === prevVisible
    ) {
      warnings.push({
        severity: 'warn',
        code: 'no_effective_change',
        messageZh: '未检测到实际变更（价格、数量与显隐均与当前订单一致）',
        messageEn: 'No effective change detected (price, quantity, and visibility are unchanged)',
      });
    }
    if (existing.type === 'sell') {
      const priceWarn = buildPriceAnomalyWarning(
        nextPlatinum,
        marketLowestSell,
        existing.perTrade ?? 1,
      );
      if (priceWarn) warnings.push(priceWarn);
      const stockWarn = buildStockWarning(nextQuantity, ownedCount);
      if (stockWarn) warnings.push(stockWarn);
    }

    planned.push({
      opId,
      kind: 'update',
      orderId: existing.id,
      wfmItemId: existing.itemId,
      ...(wfmItem?.slug ? { slug: wfmItem.slug } : {}),
      ...(wfmItem?.gameRef || local?.id ? { lotusItemId: wfmItem?.gameRef ?? local?.id } : {}),
      itemNameZh,
      itemNameEn,
      orderType: existing.type,
      platinum: nextPlatinum,
      previousPlatinum: existing.platinum,
      quantity: nextQuantity,
      previousQuantity: existing.quantity,
      visible: nextVisible,
      previousVisible: prevVisible,
      ...(existing.rank !== undefined ? { rank: existing.rank } : {}),
      ...(existing.subtype ? { subtype: existing.subtype } : {}),
      ...(existing.perTrade !== undefined ? { perTrade: existing.perTrade } : {}),
      marketLowestSell,
      ownedCount,
      warnings,
      ...(reason ? { reason } : {}),
    });
  }

  const countByKind = {
    create: planned.filter(o => o.kind === 'create').length,
    update: planned.filter(o => o.kind === 'update').length,
    delete: planned.filter(o => o.kind === 'delete').length,
    close: planned.filter(o => o.kind === 'close').length,
    set_all_visibility: planned.filter(o => o.kind === 'set_all_visibility').length,
  };

  const partsZh: string[] = [];
  const partsEn: string[] = [];
  if (countByKind.create > 0) {
    partsZh.push(`新建挂单 ${countByKind.create} 笔`);
    partsEn.push(`create ${countByKind.create}`);
  }
  if (countByKind.update > 0) {
    partsZh.push(`调价/修改 ${countByKind.update} 笔`);
    partsEn.push(`update ${countByKind.update}`);
  }
  if (countByKind.close > 0) {
    partsZh.push(`登记成交 ${countByKind.close} 笔`);
    partsEn.push(`close ${countByKind.close}`);
  }
  if (countByKind.delete > 0) {
    partsZh.push(`下架删除 ${countByKind.delete} 笔`);
    partsEn.push(`delete ${countByKind.delete}`);
  }
  if (countByKind.set_all_visibility > 0) {
    partsZh.push('批量切换订单显隐');
    partsEn.push('toggle all visibility');
  }

  const summaryZh =
    partsZh.length > 0
      ? `Warframe.market 操作方案：${partsZh.join('、')}`
      : 'Warframe.market 操作方案（无可执行的有效项）';
  const summaryEn =
    partsEn.length > 0
      ? `Warframe.market order plan: ${partsEn.join(', ')}`
      : 'Warframe.market order plan (no valid operations)';

  return {
    planId,
    createdAt,
    summaryZh,
    summaryEn,
    platform: session.platform || 'pc',
    accountId: session.accountId ?? '',
    ingameName: session.ingameName ?? null,
    sessionGeneration: session.sessionGeneration ?? null,
    operations: planned,
    rejected,
  };
}

export function formatMarketPlanPatch(
  op: MarketOrderPlannedOp,
  override?: MarketPlanOpOverride,
): MarketOrderPatchRequest {
  if (op.kind === 'set_all_visibility') {
    const visible = override?.visible ?? op.visible;
    if (typeof visible !== 'boolean') {
      throw new Error('全部显隐操作缺少有效可见性标志 / Missing visibility flag');
    }
    return {
      action: 'update_group',
      key: 'all',
      body: { visible },
    };
  }

  if (op.kind === 'delete') {
    if (!op.orderId) {
      throw new Error('下架删除操作缺少订单 ID / Missing orderId for delete');
    }
    return {
      action: 'delete',
      key: op.orderId,
      body: {},
    };
  }

  if (op.kind === 'close') {
    if (!op.orderId) {
      throw new Error('登记成交操作缺少订单 ID / Missing orderId for close');
    }
    const maxQty =
      typeof op.previousQuantity === 'number' && op.previousQuantity > 0
        ? op.previousQuantity
        : WFM_QUANTITY_MAX;
    const quantity = override?.quantity ?? op.quantity ?? 1;
    if (!isValidInt(quantity, 1, maxQty)) {
      throw new Error(
        `成交数量须为 1–${maxQty} 的整数 / Close quantity must be an integer between 1 and ${maxQty}`,
      );
    }
    // WFM v2 /v2/order/{id}/close accepts ONLY { quantity }.
    return {
      action: 'close',
      key: op.orderId,
      body: { quantity },
    };
  }

  if (op.kind === 'create') {
    if (!op.wfmItemId || (op.orderType !== 'sell' && op.orderType !== 'buy')) {
      throw new Error('新建订单缺少物品 ID 或交易方向 / Missing itemId or orderType');
    }
    const platinum = override?.platinum ?? op.platinum;
    const quantity = override?.quantity ?? op.quantity;
    const visible = override?.visible ?? op.visible ?? true;

    if (!isValidInt(platinum, WFM_PLATINUM_MIN, WFM_PLATINUM_MAX)) {
      throw new Error(
        `白金价格须为 ${WFM_PLATINUM_MIN}–${WFM_PLATINUM_MAX} 的整数 / Price must be ${WFM_PLATINUM_MIN}–${WFM_PLATINUM_MAX}`,
      );
    }
    if (!isValidInt(quantity, WFM_QUANTITY_MIN, WFM_QUANTITY_MAX)) {
      throw new Error(
        `订单数量须为 ${WFM_QUANTITY_MIN}–${WFM_QUANTITY_MAX} 的整数 / Quantity must be ${WFM_QUANTITY_MIN}–${WFM_QUANTITY_MAX}`,
      );
    }
    if (op.perTrade !== undefined && (!isValidInt(op.perTrade, 1, 6) || op.perTrade > quantity)) {
      throw new Error('每组交易数量须为 1–6 且不超过总数量 / Invalid perTrade');
    }

    const body: Record<string, string | number | boolean> = {
      itemId: op.wfmItemId,
      type: op.orderType,
      platinum,
      quantity,
      visible,
    };
    if (op.rank !== undefined) body.rank = op.rank;
    if (op.subtype) body.subtype = op.subtype;
    if (op.charges !== undefined) body.charges = op.charges;
    if (op.amberStars !== undefined) body.amberStars = op.amberStars;
    if (op.cyanStars !== undefined) body.cyanStars = op.cyanStars;
    if (op.perTrade !== undefined) body.perTrade = op.perTrade;

    return {
      action: 'create',
      key: '',
      body,
    };
  }

  // op.kind === 'update'
  if (!op.orderId) {
    throw new Error('更新订单操作缺少订单 ID / Missing orderId for update');
  }
  const platinum = override?.platinum ?? op.platinum;
  const quantity = override?.quantity ?? op.quantity;
  const visible = override?.visible ?? op.visible;

  const body: Record<string, string | number | boolean> = {};
  if (platinum !== undefined) {
    if (!isValidInt(platinum, WFM_PLATINUM_MIN, WFM_PLATINUM_MAX)) {
      throw new Error(
        `白金价格须为 ${WFM_PLATINUM_MIN}–${WFM_PLATINUM_MAX} 的整数 / Price must be ${WFM_PLATINUM_MIN}–${WFM_PLATINUM_MAX}`,
      );
    }
    if (platinum !== op.previousPlatinum || override?.platinum !== undefined) {
      body.platinum = platinum;
    }
  }
  if (quantity !== undefined) {
    if (!isValidInt(quantity, WFM_QUANTITY_MIN, WFM_QUANTITY_MAX)) {
      throw new Error(
        `订单数量须为 ${WFM_QUANTITY_MIN}–${WFM_QUANTITY_MAX} 的整数 / Quantity must be ${WFM_QUANTITY_MIN}–${WFM_QUANTITY_MAX}`,
      );
    }
    if (quantity !== op.previousQuantity || override?.quantity !== undefined) {
      body.quantity = quantity;
    }
  }
  if (visible !== undefined && (visible !== op.previousVisible || override?.visible !== undefined)) {
    body.visible = visible;
  }

  // Ensure PATCH body is never completely empty if user explicitly confirms an unchanged row.
  if (Object.keys(body).length === 0) {
    if (platinum !== undefined) body.platinum = platinum;
    else if (quantity !== undefined) body.quantity = quantity;
    else if (visible !== undefined) body.visible = visible;
  }

  return {
    action: 'update',
    key: op.orderId,
    body,
  };
}
