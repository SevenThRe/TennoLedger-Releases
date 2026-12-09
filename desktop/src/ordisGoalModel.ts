/**
 * Pure domain model for persistent cross-time Ordis Goals and live market/collection evaluation.
 * Zero React/Tauri/DOM/localStorage dependencies (ARCH001 pure model).
 */

export const ORDIS_GOAL_TYPES = [
  'price_watch',
  'farm_target',
  'mastery_target',
  'craft_target',
  'custom',
] as const;

export type OrdisGoalType = (typeof ORDIS_GOAL_TYPES)[number];

export const ORDIS_GOAL_STATUSES = ['active', 'paused', 'completed'] as const;

export type OrdisGoalStatus = (typeof ORDIS_GOAL_STATUSES)[number];

export type OrdisGoalTarget = {
  itemSlug?: string;
  itemName?: string;
  maxPlat?: number;
  minPlat?: number;
  itemIds?: string[];
  requiredCount?: number;
  targetMr?: number;
  notes?: string;
};

export type OrdisGoalRecord = {
  id: string;
  accountScope?: string;
  title: string;
  goalType: OrdisGoalType;
  targetJson: string;
  status: OrdisGoalStatus;
  progressSummary: string;
  lastCheckedMs: number;
  lastNotifiedMs: number;
  createdAtMs: number;
  updatedAtMs: number;
};

export type OrdisGoalUpsertInput = {
  id: string;
  title: string;
  goalType: OrdisGoalType;
  targetJson: string;
  status: OrdisGoalStatus;
  progressSummary: string;
  lastCheckedMs: number;
  lastNotifiedMs: number;
  createdAtMs: number;
  updatedAtMs: number;
};

export type GoalLiveMarketRow = {
  slug: string;
  gameRef?: string | null;
  i18n?: Record<string, { name?: string }>;
  unitPrice?: number | null;
  minimumSell?: number | null;
  maximumBuy?: number | null;
  sellMin?: number | null;
  avg48h?: number | null;
};

export type GoalLiveCollection = {
  counts?: Record<string, number> | null;
  pending?: Record<string, number> | null;
  pendingRecipes?: Record<string, number> | null;
  masteryRank?: number | null;
  masteryAccount?: { rank?: number | null } | null;
  platinum?: number | null;
  credits?: number | null;
  endo?: number | null;
  ducats?: number | null;
  aya?: number | null;
  playerProfile?: {
    platinum?: number | null;
    credits?: number | null;
    endo?: number | null;
    ducats?: number | null;
    aya?: number | null;
    masteryRank?: number | null;
  } | null;
  balances?: {
    platinum?: number | null;
    credits?: number | null;
    endo?: number | null;
    ducats?: number | null;
    aya?: number | null;
  } | null;
};

export type GoalLiveWorldSummary = {
  cetusState?: string;
  vallisState?: string;
  cambionState?: string;
  arbitrationNode?: string;
  arbitrationTier?: string;
  baroActive?: boolean;
  steelPathCircuit?: readonly string[];
};

export type MarketSniperOrderInput = {
  ingameName: string;
  platinum: number;
  quantity: number;
  rank?: number;
  status: 'ingame' | 'online' | 'offline';
  reputation?: number;
};

export type MarketSniperRankedSeller = {
  ingameName: string;
  platinum: number;
  quantity: number;
  rank?: number;
  status: 'ingame' | 'online';
  reputation: number;
  whisper: string;
};

export type MarketSniperSellerBrief = {
  itemName: string;
  matched: boolean;
  overpricedRejectedCount: number;
  offlineExcludedCount: number;
  aboveMaxPlatExcludedCount: number;
  bestSeller: MarketSniperRankedSeller | null;
  candidates: MarketSniperRankedSeller[];
  whisper: string | null;
  summaryZh: string;
  summaryEn: string;
};

export type GoalEvaluationResult = {
  goalId: string;
  goalType: OrdisGoalType;
  matched: boolean;
  triggered: boolean;
  completed: boolean;
  progressSummaryZh: string;
  progressSummaryEn: string;
  alertTitleZh?: string;
  alertTitleEn?: string;
  alertDetailZh?: string;
  alertDetailEn?: string;
  currentValue?: number;
  targetValue?: number;
  shouldNotify: boolean;
  cooldownRemainingMs: number;
};

export const DEFAULT_GOAL_NOTIFY_COOLDOWN_MS = 30 * 60 * 1000;

const GOAL_TYPE_SET: ReadonlySet<string> = new Set(ORDIS_GOAL_TYPES);
const GOAL_STATUS_SET: ReadonlySet<string> = new Set(ORDIS_GOAL_STATUSES);

export function createOrdisGoalId(nowMs = Date.now(), suffix?: string): string {
  const rand = suffix ?? Math.random().toString(36).slice(2, 8);
  return `goal-${Math.max(0, Math.trunc(nowMs))}-${rand}`.slice(0, 96);
}

export function normalizeGoalType(raw: unknown): OrdisGoalType {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    if (GOAL_TYPE_SET.has(clean)) {
      return clean as OrdisGoalType;
    }
  }
  return 'custom';
}

export function normalizeGoalStatus(raw: unknown): OrdisGoalStatus {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase();
    if (GOAL_STATUS_SET.has(clean)) {
      return clean as OrdisGoalStatus;
    }
  }
  return 'active';
}

function toFinitePositive(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  return undefined;
}

function normalizeLookupKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ')
    .trim();
}

function slugifyLookup(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function parseGoalTarget(raw: string | OrdisGoalTarget | null | undefined): OrdisGoalTarget {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return {};

  const itemSlug =
    typeof obj.itemSlug === 'string' && obj.itemSlug.trim()
      ? slugifyLookup(obj.itemSlug)
      : undefined;
  const itemName =
    typeof obj.itemName === 'string' && obj.itemName.trim()
      ? obj.itemName.trim().slice(0, 120)
      : undefined;
  const maxPlat = toFinitePositive(obj.maxPlat);
  const minPlat = toFinitePositive(obj.minPlat);
  const itemIds = Array.isArray(obj.itemIds)
    ? obj.itemIds
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map(s => s.trim().slice(0, 200))
        .slice(0, 32)
    : undefined;
  const requiredCountRaw = toFinitePositive(obj.requiredCount);
  const requiredCount = requiredCountRaw !== undefined ? Math.max(1, Math.round(requiredCountRaw)) : undefined;
  const targetMrRaw = toFinitePositive(obj.targetMr);
  const targetMr = targetMrRaw !== undefined ? Math.max(1, Math.min(40, Math.round(targetMrRaw))) : undefined;
  const notes =
    typeof obj.notes === 'string' && obj.notes.trim()
      ? obj.notes.trim().slice(0, 240)
      : undefined;

  return {
    ...(itemSlug ? { itemSlug } : {}),
    ...(itemName ? { itemName } : {}),
    ...(maxPlat !== undefined ? { maxPlat } : {}),
    ...(minPlat !== undefined ? { minPlat } : {}),
    ...(itemIds && itemIds.length > 0 ? { itemIds } : {}),
    ...(requiredCount !== undefined ? { requiredCount } : {}),
    ...(targetMr !== undefined ? { targetMr } : {}),
    ...(notes ? { notes } : {}),
  };
}

export function serializeGoalTarget(target: OrdisGoalTarget | null | undefined): string {
  const clean = parseGoalTarget(target);
  return JSON.stringify(clean);
}

function findMatchingMarketRow(
  rows: readonly GoalLiveMarketRow[] | null | undefined,
  target: OrdisGoalTarget,
  fallbackTitle: string,
): GoalLiveMarketRow | null {
  if (!rows || rows.length === 0) return null;
  const slugQuery = target.itemSlug ? slugifyLookup(target.itemSlug) : '';
  const nameQuery = target.itemName ? normalizeLookupKey(target.itemName) : '';
  const nameSlug = target.itemName ? slugifyLookup(target.itemName) : '';
  const titleQuery = normalizeLookupKey(fallbackTitle);

  if (slugQuery) {
    const exactSlug = rows.find(r => slugifyLookup(r.slug) === slugQuery);
    if (exactSlug) return exactSlug;
  }
  if (nameSlug) {
    const slugMatch = rows.find(r => slugifyLookup(r.slug) === nameSlug);
    if (slugMatch) return slugMatch;
  }
  if (nameQuery) {
    const exactName = rows.find(r => {
      const names = Object.values(r.i18n ?? {})
        .map(v => (typeof v?.name === 'string' ? normalizeLookupKey(v.name) : ''))
        .filter(Boolean);
      return names.includes(nameQuery);
    });
    if (exactName) return exactName;

    const partialName = rows.find(r => {
      const names = Object.values(r.i18n ?? {})
        .map(v => (typeof v?.name === 'string' ? normalizeLookupKey(v.name) : ''))
        .filter(Boolean);
      return names.some(n => n.includes(nameQuery) || nameQuery.includes(n));
    });
    if (partialName) return partialName;
  }

  if (titleQuery.length >= 4) {
    const byTitle = rows.find(r => {
      const enName = normalizeLookupKey(r.i18n?.en?.name ?? '');
      const zhName = normalizeLookupKey(r.i18n?.['zh-hans']?.name ?? r.i18n?.zh?.name ?? '');
      return (enName.length >= 4 && titleQuery.includes(enName)) || (zhName.length >= 2 && titleQuery.includes(zhName));
    });
    if (byTitle) return byTitle;
  }

  return null;
}

function resolveRowLiveSellPrice(row: GoalLiveMarketRow): {
  livePrice: number | null;
  avg48h: number | null;
} {
  const sellMin = toFinitePositive(row.sellMin) ?? toFinitePositive(row.minimumSell);
  const avg = toFinitePositive(row.avg48h) ?? toFinitePositive(row.unitPrice);
  return {
    livePrice: sellMin ?? avg ?? null,
    avg48h: avg ?? null,
  };
}

function extractProgressNumbers(summary: string): { current: number; total: number } | null {
  const m = summary.match(/(\d+)\s*\/\s*(\d+)/);
  if (!m) return null;
  const current = Number(m[1]);
  const total = Number(m[2]);
  if (!Number.isFinite(current) || !Number.isFinite(total) || total <= 0) return null;
  return { current, total };
}

type CustomMetricKind = 'platinum' | 'credits' | 'endo' | 'ducats' | 'aya' | 'mr';

type ParsedCustomMetricGoal = {
  metric: CustomMetricKind;
  comparator: '>=' | '<=';
  threshold: number;
};

function parseScaledNumber(rawDigits: string, rawUnitSuffix?: string): number | null {
  const cleaned = rawDigits.replace(/,/g, '').trim();
  const base = Number(cleaned);
  if (!Number.isFinite(base) || base <= 0) return null;
  const unit = (rawUnitSuffix ?? '').trim().toLowerCase();
  let mult = 1;
  if (unit === 'k' || unit === '千') mult = 1_000;
  else if (unit === 'w' || unit === '万') mult = 10_000;
  else if (unit === 'm' || unit === '百万') mult = 1_000_000;
  return base * mult;
}

function detectComparator(text: string): '>=' | '<=' {
  if (
    /(?:<=|≤|低于|不高于|少于|不足|跌到|降到|跌破|以内|以下|under|below|less\s+than|at\s+or\s+below|drop(?:s)?\s+(?:to|below)|max\b)/i.test(
      text,
    )
  ) {
    return '<=';
  }
  return '>=';
}

function extractPriceBoundsFromText(text: string): { maxPlat?: number; minPlat?: number } {
  const clean = text.replace(/,/g, '');
  const dropMatch =
    clean.match(
      /(?:<=|≤|低于|不高于|跌到|降到|跌破|under|below|at\s+or\s+below|drops?\s+to|max)\s*(\d+(?:\.\d+)?)\s*(?:(?:p|plat|platinum)\b|白金)?/i,
    ) ??
    clean.match(
      /(\d+(?:\.\d+)?)\s*(?:(?:p|plat|platinum)\b|白金)\s*(?:以下|以内|及以下|or\s+less\b|or\s+under\b|max\b)/i,
    );
  if (dropMatch) {
    const val = Number(dropMatch[1]);
    if (Number.isFinite(val) && val > 0) return { maxPlat: val };
  }

  const riseMatch =
    clean.match(
      /(?:>=|≥|涨到|升到|高于|above|over)\s*(\d+(?:\.\d+)?)\s*(?:(?:p|plat|platinum)\b|白金)/i,
    ) ??
    clean.match(
      /(\d+(?:\.\d+)?)\s*(?:(?:p|plat|platinum)\b|白金)\s*(?:以上|及以上|or\s+more\b)/i,
    );
  if (riseMatch) {
    const val = Number(riseMatch[1]);
    if (Number.isFinite(val) && val > 0) return { minPlat: val };
  }

  const barePlat = clean.match(/(\d+(?:\.\d+)?)\s*(?:(?:p|plat|platinum)(?![a-z])|白金)/i);
  if (barePlat) {
    const val = Number(barePlat[1]);
    if (Number.isFinite(val) && val > 0) {
      if (/(?:卖|出货|出售|涨到|升到|高于|以上|及以上|\bsell\b|\babove\b|\bover\b)/i.test(clean)) {
        return { minPlat: val };
      }
      return { maxPlat: val };
    }
  }
  return {};
}

function parseCustomCurrencyOrRankTarget(
  text: string,
  target: OrdisGoalTarget,
): ParsedCustomMetricGoal | null {
  const comparator = detectComparator(text);
  if (target.targetMr !== undefined) {
    return { metric: 'mr', comparator: '>=', threshold: target.targetMr };
  }

  const metricSpecs: readonly {
    metric: CustomMetricKind;
    numBeforeUnitRe: string;
    unitBeforeNumRe: string;
  }[] = [
    {
      metric: 'mr',
      numBeforeUnitRe: '(?:\\bmastery\\s*rank\\b|\\bmr\\b|精通段位|段位)',
      unitBeforeNumRe: '(?:\\bmastery\\s*rank\\b|\\bmr\\b|精通段位|段位)',
    },
    {
      metric: 'endo',
      numBeforeUnitRe: '(?:\\bendo\\b|内融核心|内融)',
      unitBeforeNumRe: '(?:\\bendo\\b|内融核心|内融)',
    },
    {
      metric: 'ducats',
      numBeforeUnitRe: '(?:\\bducats?\\b|杜卡德金币|杜卡德|奸商币)',
      unitBeforeNumRe: '(?:\\bducats?\\b|杜卡德金币|杜卡德|奸商币)',
    },
    {
      metric: 'aya',
      numBeforeUnitRe: '(?:\\baya\\b|阿耶精华|阿耶)',
      unitBeforeNumRe: '(?:\\baya\\b|阿耶精华|阿耶)',
    },
    {
      metric: 'credits',
      numBeforeUnitRe: '(?:\\bcredits?\\b|现金|星币)',
      unitBeforeNumRe: '(?:\\bcredits?\\b|现金|星币)',
    },
    {
      metric: 'platinum',
      numBeforeUnitRe: '(?:\\b(?:platinum|plat)\\b|白金|p(?![a-z]))',
      unitBeforeNumRe: '(?:\\b(?:platinum|plat)\\b|白金)',
    },
  ];

  for (const spec of metricSpecs) {
    if (spec.metric === 'mr') {
      const mrMatch =
        text.match(
          /(?:\bmastery\s*rank\b|\bmr\b|精通段位|段位)\s*(?:>=|<=|≥|≤|到|达到|升到|=|:)?\s*(\d{1,2})\b/i,
        ) ?? text.match(/(\d{1,2})\s*(?:段位|段)(?!\d)/);
      if (mrMatch) {
        const val = Number(mrMatch[1]);
        if (Number.isFinite(val) && val >= 1 && val <= 40) {
          return { metric: 'mr', comparator, threshold: Math.round(val) };
        }
      }
      continue;
    }

    const numBeforeUnit =
      spec.metric === 'platinum'
        ? /(\d[\d,]*(?:\.\d+)?)\s*(?:(k|w|m|千|万|百万)\s*(?:\b(?:platinum|plat)\b|白金)|(?:(千|万|百万)\s*)?(?:\b(?:platinum|plat)\b|白金|p(?![a-z])))/i
        : new RegExp(
            `(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k|w|m|千|万|百万)?\\s*${spec.numBeforeUnitRe}`,
            'i',
          );
    const m1 = text.match(numBeforeUnit);
    if (m1) {
      const scale = spec.metric === 'platinum' ? (m1[2] || m1[3]) : m1[2];
      const val = parseScaledNumber(m1[1], scale);
      if (val !== null) {
        return { metric: spec.metric, comparator, threshold: Math.round(val) };
      }
    }

    const unitBeforeNum = new RegExp(
      `${spec.unitBeforeNumRe}\\s*(?:>=|<=|≥|≤|达到|到|满|攒到|攒够|低于|不高于|少于|=|:|reaches?|at\\s+least|under|below)?\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k|w|m|千|万|百万)?`,
      'i',
    );
    const m2 = text.match(unitBeforeNum);
    if (m2) {
      const val = parseScaledNumber(m2[1], m2[2]);
      if (val !== null) {
        return { metric: spec.metric, comparator, threshold: Math.round(val) };
      }
    }
  }

  if (target.maxPlat !== undefined && !target.itemSlug && !target.itemName) {
    return { metric: 'platinum', comparator: '<=', threshold: target.maxPlat };
  }
  if (target.minPlat !== undefined && !target.itemSlug && !target.itemName) {
    return { metric: 'platinum', comparator: '>=', threshold: target.minPlat };
  }

  return null;
}

function readCollectionMetricValue(
  collection: GoalLiveCollection | null | undefined,
  metric: CustomMetricKind,
): number | null {
  if (!collection) return null;
  const pick = (...vals: (number | null | undefined)[]): number | null => {
    for (const v of vals) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
    }
    return null;
  };
  switch (metric) {
    case 'mr':
      return pick(
        collection.masteryRank,
        collection.masteryAccount?.rank,
        collection.playerProfile?.masteryRank,
      );
    case 'platinum':
      return pick(
        collection.platinum,
        collection.playerProfile?.platinum,
        collection.balances?.platinum,
      );
    case 'credits':
      return pick(
        collection.credits,
        collection.playerProfile?.credits,
        collection.balances?.credits,
      );
    case 'endo':
      return pick(
        collection.endo,
        collection.playerProfile?.endo,
        collection.balances?.endo,
      );
    case 'ducats':
      return pick(
        collection.ducats,
        collection.playerProfile?.ducats,
        collection.balances?.ducats,
      );
    case 'aya':
      return pick(
        collection.aya,
        collection.playerProfile?.aya,
        collection.balances?.aya,
      );
  }
}

const METRIC_LABELS: Readonly<Record<CustomMetricKind, { zh: string; en: string; unit: string }>> = {
  platinum: { zh: '白金', en: 'Platinum', unit: 'p' },
  credits: { zh: '星币', en: 'Credits', unit: '' },
  endo: { zh: '内融核心', en: 'Endo', unit: '' },
  ducats: { zh: '杜卡德金币', en: 'Ducats', unit: '' },
  aya: { zh: '阿耶精华', en: 'Aya', unit: '' },
  mr: { zh: '段位 MR', en: 'MR', unit: '' },
};

function evaluateCustomWorldGoal(
  goal: OrdisGoalRecord,
  combinedText: string,
  worldSummary: GoalLiveWorldSummary | null | undefined,
  cooldownRemainingMs: number,
): GoalEvaluationResult | null {
  const lower = combinedText.toLowerCase();

  const wantsCetus =
    /(?:希图斯|夜灵平原|平原(?:入夜|夜晚|黑夜|白天|白昼)|\bcetus\b|plains\s+of\s+eidolon)/i.test(
      combinedText,
    ) ||
    /(?:\beidolons?\b|三傻|夜灵).*(?:\bnight\b|\bday\b|入夜|夜晚|黑夜|白天|周期|\bcycle\b)|(?:\bnight\b|\bday\b|入夜|夜晚|黑夜|白天).*(?:\beidolons?\b|三傻|夜灵)/i.test(
      combinedText,
    );
  if (wantsCetus) {
    const wantsDay = /(?:白天|白昼|\bday\b)/i.test(combinedText) && !/(?:入夜|夜晚|晚上|三傻|\bnight\b|\beidolons?\b)/i.test(combinedText);
    const expectedState = wantsDay ? 'day' : 'night';
    if (!worldSummary || typeof worldSummary.cetusState !== 'string') {
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: false,
        triggered: false,
        completed: false,
        progressSummaryZh: '等待希图斯昼夜状态',
        progressSummaryEn: 'Waiting for Cetus cycle state',
        shouldNotify: false,
        cooldownRemainingMs,
      };
    }
    const current = worldSummary.cetusState.trim().toLowerCase();
    const hit = current === expectedState;
    const stateZh = expectedState === 'night' ? '夜晚' : '白昼';
    const curZh = current === 'night' ? '夜晚' : current === 'day' ? '白昼' : worldSummary.cetusState;
    return {
      goalId: goal.id,
      goalType: goal.goalType,
      matched: true,
      triggered: hit,
      completed: false,
      progressSummaryZh: hit ? `希图斯已进入${stateZh}` : `希图斯当前为${curZh}（等待${stateZh}）`,
      progressSummaryEn: hit
        ? `Cetus is now ${expectedState}`
        : `Cetus is ${current} (waiting for ${expectedState})`,
      ...(hit
        ? {
            alertTitleZh: `世界周期触发：希图斯${stateZh}`,
            alertTitleEn: `World Cycle Hit: Cetus ${expectedState}`,
            alertDetailZh: `目标「${goal.title}」已触发，希图斯现已进入${stateZh}窗口。`,
            alertDetailEn: `Goal "${goal.title}" triggered. Cetus is now in ${expectedState} phase.`,
          }
        : {}),
      shouldNotify: goal.status === 'active' && hit && cooldownRemainingMs === 0,
      cooldownRemainingMs,
    };
  }

  if (/(?:奥布山谷|福尔图娜|金星平原|\bvallis\b|\bfortuna\b)/i.test(combinedText)) {
    const expectedState = /(?:寒冷|极寒|冷|\bcold\b)/i.test(combinedText) ? 'cold' : 'warm';
    if (!worldSummary || typeof worldSummary.vallisState !== 'string') {
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: false,
        triggered: false,
        completed: false,
        progressSummaryZh: '等待奥布山谷温度周期',
        progressSummaryEn: 'Waiting for Orb Vallis cycle state',
        shouldNotify: false,
        cooldownRemainingMs,
      };
    }
    const current = worldSummary.vallisState.trim().toLowerCase();
    const hit = current === expectedState;
    const stateZh = expectedState === 'warm' ? '温暖' : '寒冷';
    return {
      goalId: goal.id,
      goalType: goal.goalType,
      matched: true,
      triggered: hit,
      completed: false,
      progressSummaryZh: hit ? `奥布山谷已进入${stateZh}期` : `奥布山谷当前为 ${current}（等待${stateZh}）`,
      progressSummaryEn: hit
        ? `Orb Vallis is now ${expectedState}`
        : `Orb Vallis is ${current} (waiting for ${expectedState})`,
      ...(hit
        ? {
            alertTitleZh: `世界周期触发：奥布山谷${stateZh}`,
            alertTitleEn: `World Cycle Hit: Orb Vallis ${expectedState}`,
            alertDetailZh: `奥布山谷已进入${stateZh}阶段，可前往执行目标「${goal.title}」。`,
            alertDetailEn: `Orb Vallis entered ${expectedState} phase for "${goal.title}".`,
          }
        : {}),
      shouldNotify: goal.status === 'active' && hit && cooldownRemainingMs === 0,
      cooldownRemainingMs,
    };
  }

  if (/(?:魔胎之境|火卫二|\bcambion\b|\bfass\b|\bvome\b|法斯|沃姆)/i.test(combinedText)) {
    const expectedState = /(?:\bvome\b|沃姆)/i.test(combinedText) ? 'vome' : 'fass';
    if (!worldSummary || typeof worldSummary.cambionState !== 'string') {
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: false,
        triggered: false,
        completed: false,
        progressSummaryZh: '等待魔胎之境周期状态',
        progressSummaryEn: 'Waiting for Cambion Drift cycle state',
        shouldNotify: false,
        cooldownRemainingMs,
      };
    }
    const current = worldSummary.cambionState.trim().toLowerCase();
    const hit = current === expectedState;
    return {
      goalId: goal.id,
      goalType: goal.goalType,
      matched: true,
      triggered: hit,
      completed: false,
      progressSummaryZh: hit
        ? `魔胎之境当前为 ${expectedState.toUpperCase()}`
        : `魔胎之境当前为 ${current.toUpperCase()}（等待 ${expectedState.toUpperCase()}）`,
      progressSummaryEn: hit
        ? `Cambion Drift is now ${expectedState}`
        : `Cambion Drift is ${current} (waiting for ${expectedState})`,
      ...(hit
        ? {
            alertTitleZh: `世界周期触发：魔胎之境 ${expectedState.toUpperCase()}`,
            alertTitleEn: `World Cycle Hit: Cambion ${expectedState.toUpperCase()}`,
            alertDetailZh: `魔胎之境已切换至 ${expectedState.toUpperCase()} 周期。`,
            alertDetailEn: `Cambion Drift switched to ${expectedState.toUpperCase()}.`,
          }
        : {}),
      shouldNotify: goal.status === 'active' && hit && cooldownRemainingMs === 0,
      cooldownRemainingMs,
    };
  }

  if (/(?:虚空商人|巴罗|奸商|\bbaro\b|void\s+trader)/i.test(combinedText)) {
    if (!worldSummary || typeof worldSummary.baroActive !== 'boolean') {
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: false,
        triggered: false,
        completed: false,
        progressSummaryZh: '等待虚空商人状态',
        progressSummaryEn: "Waiting for Baro Ki'Teer status",
        shouldNotify: false,
        cooldownRemainingMs,
      };
    }
    const hit = worldSummary.baroActive;
    return {
      goalId: goal.id,
      goalType: goal.goalType,
      matched: true,
      triggered: hit,
      completed: false,
      progressSummaryZh: hit ? '虚空商人巴罗已抵达中继站' : '虚空商人尚未抵达',
      progressSummaryEn: hit ? "Baro Ki'Teer is currently active" : "Baro Ki'Teer has not arrived yet",
      ...(hit
        ? {
            alertTitleZh: '虚空商人巴罗已抵达',
            alertTitleEn: "Baro Ki'Teer Arrived",
            alertDetailZh: `目标「${goal.title}」已触发，巴罗现已在中继站开放交易。`,
            alertDetailEn: `Goal "${goal.title}" triggered. Baro Ki'Teer is now open at the Relay.`,
          }
        : {}),
      shouldNotify: goal.status === 'active' && hit && cooldownRemainingMs === 0,
      cooldownRemainingMs,
    };
  }

  if (/(?:仲裁|\barbitrations?\b)/i.test(combinedText)) {
    if (
      !worldSummary ||
      (worldSummary.arbitrationTier === undefined && worldSummary.arbitrationNode === undefined)
    ) {
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: false,
        triggered: false,
        completed: false,
        progressSummaryZh: '等待实时仲裁轮换数据',
        progressSummaryEn: 'Waiting for live Arbitration data',
        shouldNotify: false,
        cooldownRemainingMs,
      };
    }
    const tierMatch =
      combinedText.match(/\b([SABCDF])(?:\s*[/、,]\s*([SABCDF]))?\s*(?:级|-?\s*tier)/i) ??
      combinedText.match(/\btier\s*([SABCDF])\b/i);
    const wantedTiers = tierMatch
      ? [tierMatch[1], tierMatch[2]]
          .filter((x): x is string => Boolean(x))
          .map(s => s.toUpperCase())
      : [];
    const liveTier = (worldSummary.arbitrationTier ?? '').trim().toUpperCase();
    const liveNode = (worldSummary.arbitrationNode ?? '').trim();
    const tierHit = wantedTiers.length === 0 || wantedTiers.includes(liveTier);
    const candidateNodeWords = (combinedText.match(/\b([a-z]{4,18})\b/gi) ?? []).filter(
      w =>
        !/^(?:arbitration|arbitrations|tier|alert|notify|when|active|node|good|high|farm|essence|vitus)$/i.test(
          w,
        ),
    );
    const hasSpecificNodeFilter = candidateNodeWords.length > 0 && wantedTiers.length === 0;
    const nodeHit = hasSpecificNodeFilter
      ? Boolean(liveNode) &&
        candidateNodeWords.some(tok => liveNode.toLowerCase().includes(tok.toLowerCase()))
      : true;
    const hit = Boolean(liveTier || liveNode) && tierHit && nodeHit;
    const statusLabel = [liveTier ? `${liveTier}-Tier` : '', liveNode].filter(Boolean).join(' · ') || 'None';
    const statusLabelZh = [liveTier ? `${liveTier}级` : '', liveNode].filter(Boolean).join(' · ') || '暂无';
    return {
      goalId: goal.id,
      goalType: goal.goalType,
      matched: true,
      triggered: hit,
      completed: false,
      progressSummaryZh: hit ? `仲裁命中：${statusLabelZh}` : `当前仲裁：${statusLabelZh}`,
      progressSummaryEn: hit ? `Arbitration hit: ${statusLabel}` : `Current Arbitration: ${statusLabel}`,
      ...(hit
        ? {
            alertTitleZh: `高优仲裁触发：${statusLabelZh}`,
            alertTitleEn: `Arbitration Alert: ${statusLabel}`,
            alertDetailZh: `当前仲裁节点为 ${statusLabelZh}，符合目标「${goal.title}」。`,
            alertDetailEn: `Active Arbitration (${statusLabel}) matches "${goal.title}".`,
          }
        : {}),
      shouldNotify: goal.status === 'active' && hit && cooldownRemainingMs === 0,
      cooldownRemainingMs,
    };
  }

  if (/(?:无尽回廊|回廊|灵化轮换|\bcircuit\b)/i.test(combinedText)) {
    if (!worldSummary || !Array.isArray(worldSummary.steelPathCircuit)) {
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: false,
        triggered: false,
        completed: false,
        progressSummaryZh: '等待钢铁回廊轮换数据',
        progressSummaryEn: 'Waiting for Steel Path Circuit rotation',
        shouldNotify: false,
        cooldownRemainingMs,
      };
    }
    const matchedWeapon = worldSummary.steelPathCircuit.find(
      w => typeof w === 'string' && w.trim().length >= 2 && lower.includes(w.trim().toLowerCase()),
    );
    const hit = Boolean(matchedWeapon);
    return {
      goalId: goal.id,
      goalType: goal.goalType,
      matched: true,
      triggered: hit,
      completed: false,
      progressSummaryZh: hit
        ? `本周回廊包含 ${matchedWeapon}`
        : `本周回廊：${worldSummary.steelPathCircuit.join(' / ') || '无'}`,
      progressSummaryEn: hit
        ? `Circuit includes ${matchedWeapon} this week`
        : `Current Circuit: ${worldSummary.steelPathCircuit.join(', ') || 'none'}`,
      ...(hit
        ? {
            alertTitleZh: `回廊轮换命中：${matchedWeapon}`,
            alertTitleEn: `Circuit Rotation Hit: ${matchedWeapon}`,
            alertDetailZh: `本周钢铁之路无尽回廊已轮换至 ${matchedWeapon}。`,
            alertDetailEn: `${matchedWeapon} is available in this week's Steel Path Circuit.`,
          }
        : {}),
      shouldNotify: goal.status === 'active' && hit && cooldownRemainingMs === 0,
      cooldownRemainingMs,
    };
  }

  return null;
}

export function buildMarketSniperSellerBrief(params: {
  itemName: string;
  maxPlat?: number;
  referencePrice?: number | null;
  orders: readonly MarketSniperOrderInput[];
}): MarketSniperSellerBrief {
  const cleanItemName = params.itemName.replace(/[\r\n"]/g, ' ').trim() || 'Unknown Item';
  const refPrice =
    typeof params.referencePrice === 'number' &&
    Number.isFinite(params.referencePrice) &&
    params.referencePrice > 0
      ? params.referencePrice
      : null;
  const maxPlat =
    typeof params.maxPlat === 'number' && Number.isFinite(params.maxPlat) && params.maxPlat > 0
      ? params.maxPlat
      : undefined;

  let offlineExcludedCount = 0;
  let overpricedRejectedCount = 0;
  let aboveMaxPlatExcludedCount = 0;
  const validOnline: MarketSniperRankedSeller[] = [];

  for (const order of params.orders) {
    const seller = typeof order.ingameName === 'string' ? order.ingameName.trim() : '';
    if (!seller || !Number.isFinite(order.platinum) || order.platinum <= 0 || order.quantity <= 0) {
      continue;
    }
    if (order.status !== 'ingame' && order.status !== 'online') {
      offlineExcludedCount += 1;
      continue;
    }
    if (refPrice !== null && order.platinum / refPrice >= 1.5) {
      overpricedRejectedCount += 1;
      continue;
    }
    if (maxPlat !== undefined && order.platinum > maxPlat) {
      aboveMaxPlatExcludedCount += 1;
      continue;
    }

    const platInt = Math.max(1, Math.round(order.platinum));
    const rankTag =
      typeof order.rank === 'number' && Number.isFinite(order.rank) && order.rank >= 0
        ? ` (rank ${Math.round(order.rank)})`
        : '';
    const whisper = `/w ${seller} Hi! I want to buy: "${cleanItemName}"${rankTag} for ${platInt} platinum. (warframe.market)`;
    const reputation =
      typeof order.reputation === 'number' && Number.isFinite(order.reputation)
        ? Math.max(0, Math.round(order.reputation))
        : 0;

    validOnline.push({
      ingameName: seller,
      platinum: platInt,
      quantity: Math.max(1, Math.round(order.quantity)),
      ...(typeof order.rank === 'number' && Number.isFinite(order.rank)
        ? { rank: Math.round(order.rank) }
        : {}),
      status: order.status,
      reputation,
      whisper,
    });
  }

  validOnline.sort((a, b) => {
    if (a.platinum !== b.platinum) return a.platinum - b.platinum;
    if (b.reputation !== a.reputation) return b.reputation - a.reputation;
    const aStatusRank = a.status === 'ingame' ? 0 : 1;
    const bStatusRank = b.status === 'ingame' ? 0 : 1;
    if (aStatusRank !== bStatusRank) return aStatusRank - bStatusRank;
    return b.quantity - a.quantity;
  });

  const bestSeller = validOnline[0] ?? null;
  if (!bestSeller) {
    const reasonZh =
      overpricedRejectedCount > 0
        ? `已拦截 ${overpricedRejectedCount} 条 >=1.5x 溢价挂单`
        : aboveMaxPlatExcludedCount > 0
          ? `在线挂单均高于目标上限 ${maxPlat}p`
          : '当前无在线卖家挂单';
    const reasonEn =
      overpricedRejectedCount > 0
        ? `Blocked ${overpricedRejectedCount} overpriced (>=1.5x ref) listing(s)`
        : aboveMaxPlatExcludedCount > 0
          ? `All online listings exceed ${maxPlat}p ceiling`
          : 'No online or in-game sellers available';
    return {
      itemName: cleanItemName,
      matched: false,
      overpricedRejectedCount,
      offlineExcludedCount,
      aboveMaxPlatExcludedCount,
      bestSeller: null,
      candidates: [],
      whisper: null,
      summaryZh: `${cleanItemName} 暂无可成交报价（${reasonZh}）。`,
      summaryEn: `${cleanItemName}: no actionable quote (${reasonEn}).`,
    };
  }

  const presenceZh = bestSeller.status === 'ingame' ? '游戏内在线' : '网页在线';
  return {
    itemName: cleanItemName,
    matched: true,
    overpricedRejectedCount,
    offlineExcludedCount,
    aboveMaxPlatExcludedCount,
    bestSeller,
    candidates: validOnline,
    whisper: bestSeller.whisper,
    summaryZh: `${cleanItemName} 最优卖家 ${bestSeller.ingameName}（${bestSeller.platinum}p · 信誉 ${bestSeller.reputation} · ${presenceZh}），可直接复制 /w 私聊。`,
    summaryEn: `${cleanItemName} best seller ${bestSeller.ingameName} (${bestSeller.platinum}p, rep ${bestSeller.reputation}, ${bestSeller.status}). Whisper ready to copy.`,
  };
}

export function evaluateGoalAgainstLiveData(
  goal: OrdisGoalRecord,
  live: {
    marketRows?: readonly GoalLiveMarketRow[] | null;
    collection?: GoalLiveCollection | null;
    worldSummary?: GoalLiveWorldSummary | null;
    nowMs?: number;
    notifyCooldownMs?: number;
  },
): GoalEvaluationResult {
  const nowMs = live.nowMs ?? Date.now();
  const cooldownMs = live.notifyCooldownMs ?? DEFAULT_GOAL_NOTIFY_COOLDOWN_MS;
  const elapsedSinceNotify = Math.max(0, nowMs - (goal.lastNotifiedMs || 0));
  const cooldownRemainingMs =
    goal.lastNotifiedMs > 0 ? Math.max(0, cooldownMs - elapsedSinceNotify) : 0;
  const target = parseGoalTarget(goal.targetJson);

  if (goal.goalType === 'price_watch') {
    const row = findMatchingMarketRow(live.marketRows, target, goal.title);
    if (!row) {
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: false,
        triggered: false,
        completed: false,
        progressSummaryZh: goal.progressSummary || '等待实时行情数据',
        progressSummaryEn: goal.progressSummary || 'Waiting for live market data',
        shouldNotify: false,
        cooldownRemainingMs,
      };
    }

    const { livePrice, avg48h } = resolveRowLiveSellPrice(row);
    const labelZh = row.i18n?.['zh-hans']?.name || row.i18n?.zh?.name || target.itemName || row.i18n?.en?.name || row.slug;
    const labelEn = row.i18n?.en?.name || target.itemName || row.slug;

    if (livePrice === null) {
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: true,
        triggered: false,
        completed: false,
        progressSummaryZh: `${labelZh} 暂无实时挂单报价`,
        progressSummaryEn: `${labelEn}: no live sell quotes yet`,
        shouldNotify: false,
        cooldownRemainingMs,
      };
    }

    const roundedLive = Math.round(livePrice);
    const avgNoteZh = avg48h !== null ? `（48h 均价 ${Math.round(avg48h)}p）` : '';
    const avgNoteEn = avg48h !== null ? ` (48h avg ${Math.round(avg48h)}p)` : '';

    if (target.maxPlat !== undefined) {
      const hit = livePrice <= target.maxPlat;
      const progressSummaryZh = hit
        ? `${labelZh} 当前 ${roundedLive}p <= 目标 ${target.maxPlat}p`
        : `${labelZh} 当前 ${roundedLive}p，目标 <= ${target.maxPlat}p`;
      const progressSummaryEn = hit
        ? `${labelEn} at ${roundedLive}p <= target ${target.maxPlat}p`
        : `${labelEn} at ${roundedLive}p (target <= ${target.maxPlat}p)`;
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: true,
        triggered: hit,
        completed: false,
        progressSummaryZh,
        progressSummaryEn,
        ...(hit
          ? {
              alertTitleZh: `低价目标触发：${labelZh}`,
              alertTitleEn: `Buy Watch Hit: ${labelEn}`,
              alertDetailZh: `${labelZh} 最低卖价已到 ${roundedLive}p${avgNoteZh}，低于您设定的 ${target.maxPlat}p 线！`,
              alertDetailEn: `${labelEn} hit ${roundedLive}p${avgNoteEn}, at or below your ${target.maxPlat}p target!`,
            }
          : {}),
        currentValue: roundedLive,
        targetValue: target.maxPlat,
        shouldNotify: goal.status === 'active' && hit && cooldownRemainingMs === 0,
        cooldownRemainingMs,
      };
    }

    if (target.minPlat !== undefined) {
      const hit = livePrice >= target.minPlat;
      const progressSummaryZh = hit
        ? `${labelZh} 当前 ${roundedLive}p >= 目标 ${target.minPlat}p`
        : `${labelZh} 当前 ${roundedLive}p，目标 >= ${target.minPlat}p`;
      const progressSummaryEn = hit
        ? `${labelEn} at ${roundedLive}p >= target ${target.minPlat}p`
        : `${labelEn} at ${roundedLive}p (target >= ${target.minPlat}p)`;
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: true,
        triggered: hit,
        completed: false,
        progressSummaryZh,
        progressSummaryEn,
        ...(hit
          ? {
              alertTitleZh: `高价出货目标触发：${labelZh}`,
              alertTitleEn: `Sell Watch Hit: ${labelEn}`,
              alertDetailZh: `${labelZh} 现价已涨至 ${roundedLive}p${avgNoteZh}，达到您设定的 ${target.minPlat}p 出货线！`,
              alertDetailEn: `${labelEn} reached ${roundedLive}p${avgNoteEn}, meeting your ${target.minPlat}p sell target!`,
            }
          : {}),
        currentValue: roundedLive,
        targetValue: target.minPlat,
        shouldNotify: goal.status === 'active' && hit && cooldownRemainingMs === 0,
        cooldownRemainingMs,
      };
    }

    return {
      goalId: goal.id,
      goalType: goal.goalType,
      matched: true,
      triggered: false,
      completed: false,
      progressSummaryZh: `${labelZh} 实时参考 ${roundedLive}p${avgNoteZh}`,
      progressSummaryEn: `${labelEn} live ${roundedLive}p${avgNoteEn}`,
      currentValue: roundedLive,
      shouldNotify: false,
      cooldownRemainingMs,
    };
  }

  if (goal.goalType === 'farm_target' || goal.goalType === 'craft_target') {
    const counts = live.collection?.counts ?? null;
    const pending = live.collection?.pending ?? live.collection?.pendingRecipes ?? null;
    const itemIds = target.itemIds ?? [];

    if (!counts || itemIds.length === 0) {
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: false,
        triggered: false,
        completed: false,
        progressSummaryZh: goal.progressSummary || '等待库存同步',
        progressSummaryEn: goal.progressSummary || 'Waiting for inventory sync',
        shouldNotify: false,
        cooldownRemainingMs,
      };
    }

    let current = 0;
    let total = 0;
    let pendingCount = 0;

    const idMultiplicity = new Map<string, number>();
    for (const id of itemIds) {
      idMultiplicity.set(id, (idMultiplicity.get(id) ?? 0) + 1);
    }

    if (idMultiplicity.size === 1) {
      const [id, mult] = [...idMultiplicity.entries()][0];
      const owned = Math.max(0, Math.floor(counts[id] ?? 0));
      const inFoundry = Math.max(0, Math.floor(pending?.[id] ?? 0));
      total = target.requiredCount ?? mult;
      current = Math.min(total, owned + inFoundry);
      pendingCount = inFoundry;
    } else if (target.requiredCount !== undefined && target.requiredCount > itemIds.length) {
      total = target.requiredCount;
      for (const id of idMultiplicity.keys()) {
        const owned = Math.max(0, Math.floor(counts[id] ?? 0));
        const inFoundry = Math.max(0, Math.floor(pending?.[id] ?? 0));
        current += owned + inFoundry;
        pendingCount += inFoundry;
      }
      current = Math.min(total, current);
    } else {
      total = target.requiredCount ?? itemIds.length;
      for (const [id, needed] of idMultiplicity.entries()) {
        const owned = Math.max(0, Math.floor(counts[id] ?? 0));
        const inFoundry = Math.max(0, Math.floor(pending?.[id] ?? 0));
        current += Math.min(needed, owned + inFoundry);
        if (inFoundry > 0) {
          pendingCount += Math.min(needed, inFoundry);
        }
      }
      current = Math.min(total, current);
    }

    const completed = total > 0 && current >= total;
    const prevProgress = extractProgressNumbers(goal.progressSummary);
    const progressed =
      prevProgress !== null && prevProgress.total === total && current > prevProgress.current;
    const triggered = completed || progressed;
    const foundrySuffixZh = pendingCount > 0 ? `（铸造中 ${pendingCount}）` : '';
    const foundrySuffixEn = pendingCount > 0 ? ` (${pendingCount} crafting)` : '';
    const progressSummaryZh = `${current}/${total} 部件已齐${foundrySuffixZh}`;
    const progressSummaryEn = `${current}/${total} parts ready${foundrySuffixEn}`;

    return {
      goalId: goal.id,
      goalType: goal.goalType,
      matched: true,
      triggered,
      completed,
      progressSummaryZh,
      progressSummaryEn,
      ...(triggered
        ? {
            alertTitleZh: completed ? `刷取目标已齐：${goal.title}` : `刷取目标推进：${goal.title}`,
            alertTitleEn: completed ? `Farm Goal Complete: ${goal.title}` : `Farm Goal Progress: ${goal.title}`,
            alertDetailZh: completed
              ? `${goal.title} 已达成（${progressSummaryZh}），可以前往铸造厂收尾了！`
              : `${goal.title} 有新进展：${progressSummaryZh}。`,
            alertDetailEn: completed
              ? `${goal.title} is complete (${progressSummaryEn}) and ready for the Foundry!`
              : `${goal.title} progressed to ${progressSummaryEn}.`,
          }
        : {}),
      currentValue: current,
      targetValue: total,
      shouldNotify: goal.status === 'active' && triggered && cooldownRemainingMs === 0,
      cooldownRemainingMs,
    };
  }

  if (goal.goalType === 'mastery_target') {
    const currentMr = readCollectionMetricValue(live.collection, 'mr');
    const targetMr = target.targetMr;
    if (typeof currentMr !== 'number' || !Number.isFinite(currentMr) || targetMr === undefined) {
      return {
        goalId: goal.id,
        goalType: goal.goalType,
        matched: false,
        triggered: false,
        completed: false,
        progressSummaryZh: goal.progressSummary || '等待段位同步',
        progressSummaryEn: goal.progressSummary || 'Waiting for mastery sync',
        shouldNotify: false,
        cooldownRemainingMs,
      };
    }

    const completed = currentMr >= targetMr;
    const progressSummaryZh = `当前 MR ${currentMr}/${targetMr}`;
    const progressSummaryEn = `MR ${currentMr}/${targetMr}`;
    return {
      goalId: goal.id,
      goalType: goal.goalType,
      matched: true,
      triggered: completed,
      completed,
      progressSummaryZh,
      progressSummaryEn,
      ...(completed
        ? {
            alertTitleZh: `精通段位达标：MR ${currentMr}`,
            alertTitleEn: `Mastery Goal Reached: MR ${currentMr}`,
            alertDetailZh: `指挥官已达到目标段位 MR ${currentMr}（目标 MR ${targetMr}）！`,
            alertDetailEn: `Operator reached Mastery Rank ${currentMr} (target MR ${targetMr})!`,
          }
        : {}),
      currentValue: currentMr,
      targetValue: targetMr,
      shouldNotify: goal.status === 'active' && completed && cooldownRemainingMs === 0,
      cooldownRemainingMs,
    };
  }

  const combinedText = [goal.title, target.itemName, target.notes].filter(Boolean).join(' ');

  if (target.itemIds && target.itemIds.length > 0) {
    return {
      ...evaluateGoalAgainstLiveData(
        { ...goal, goalType: 'farm_target' },
        live,
      ),
      goalType: 'custom',
    };
  }

  const textPriceBounds = extractPriceBoundsFromText(combinedText);
  const customMaxPlat = target.maxPlat ?? textPriceBounds.maxPlat;
  const customMinPlat = target.minPlat ?? textPriceBounds.minPlat;
  const matchedMarketRow = findMatchingMarketRow(live.marketRows, target, combinedText);
  if (matchedMarketRow && (customMaxPlat !== undefined || customMinPlat !== undefined)) {
    const delegatedTarget: OrdisGoalTarget = {
      ...target,
      itemSlug: matchedMarketRow.slug,
      ...(customMaxPlat !== undefined ? { maxPlat: customMaxPlat } : {}),
      ...(customMaxPlat === undefined && customMinPlat !== undefined
        ? { minPlat: customMinPlat }
        : {}),
    };
    return {
      ...evaluateGoalAgainstLiveData(
        {
          ...goal,
          goalType: 'price_watch',
          targetJson: serializeGoalTarget(delegatedTarget),
        },
        live,
      ),
      goalType: 'custom',
    };
  }

  const looksLikeItemPriceWatch =
    (customMaxPlat !== undefined || customMinPlat !== undefined) &&
    /(?:\b(?:prime|set|blueprint|chassis|neuroptics|systems|barrel|receiver|stock|blade|handle|link|riven|arcane|mod|relic)\b|套装|蓝图|部件|机体|头部神经光元|系统|枪管|枪机|枪托|紫卡|赋能|遗物|核桃|跌到|涨到|跌破)/i.test(
      combinedText,
    ) &&
    !/(?:攒|存|余额|钱包|手头|持有|\b(?:save|bank|wallet|balance)\b)/i.test(combinedText);

  if (target.itemSlug || target.itemName || looksLikeItemPriceWatch) {
    const worldEvalForNamedItem = evaluateCustomWorldGoal(
      goal,
      combinedText,
      live.worldSummary,
      cooldownRemainingMs,
    );
    if (worldEvalForNamedItem) {
      return worldEvalForNamedItem;
    }
    return {
      goalId: goal.id,
      goalType: 'custom',
      matched: false,
      triggered: false,
      completed: false,
      progressSummaryZh: goal.progressSummary || '等待实时行情数据',
      progressSummaryEn: goal.progressSummary || 'Waiting for live market data',
      shouldNotify: false,
      cooldownRemainingMs,
    };
  }

  const parsedMetric = parseCustomCurrencyOrRankTarget(combinedText, target);
  if (parsedMetric) {
    const currentVal = readCollectionMetricValue(live.collection, parsedMetric.metric);
    const meta = METRIC_LABELS[parsedMetric.metric];
    if (currentVal === null) {
      return {
        goalId: goal.id,
        goalType: 'custom',
        matched: false,
        triggered: false,
        completed: false,
        progressSummaryZh: goal.progressSummary || `等待${meta.zh}数据同步`,
        progressSummaryEn: goal.progressSummary || `Waiting for ${meta.en} sync`,
        shouldNotify: false,
        cooldownRemainingMs,
      };
    }

    const roundedCurrent = Math.round(currentVal);
    const hit =
      parsedMetric.comparator === '<='
        ? currentVal <= parsedMetric.threshold
        : currentVal >= parsedMetric.threshold;
    const completed = parsedMetric.comparator === '>=' && hit;
    const progressSummaryZh = `${meta.zh} ${roundedCurrent.toLocaleString()}${meta.unit} ${parsedMetric.comparator} ${parsedMetric.threshold.toLocaleString()}${meta.unit}`;
    const progressSummaryEn = `${meta.en} ${roundedCurrent.toLocaleString()}${meta.unit} ${parsedMetric.comparator} ${parsedMetric.threshold.toLocaleString()}${meta.unit}`;

    return {
      goalId: goal.id,
      goalType: 'custom',
      matched: true,
      triggered: hit,
      completed,
      progressSummaryZh,
      progressSummaryEn,
      ...(hit
        ? {
            alertTitleZh: completed ? `目标达成：${goal.title}` : `阈值提醒：${goal.title}`,
            alertTitleEn: completed ? `Goal Reached: ${goal.title}` : `Threshold Hit: ${goal.title}`,
            alertDetailZh: `当前${progressSummaryZh}，已满足您设定的目标条件。`,
            alertDetailEn: `Current ${progressSummaryEn} meets your target condition.`,
          }
        : {}),
      currentValue: roundedCurrent,
      targetValue: parsedMetric.threshold,
      shouldNotify: goal.status === 'active' && hit && cooldownRemainingMs === 0,
      cooldownRemainingMs,
    };
  }

  const worldEval = evaluateCustomWorldGoal(
    goal,
    combinedText,
    live.worldSummary,
    cooldownRemainingMs,
  );
  if (worldEval) {
    return worldEval;
  }

  return {
    goalId: goal.id,
    goalType: goal.goalType,
    matched: false,
    triggered: false,
    completed: goal.status === 'completed',
    progressSummaryZh: goal.progressSummary || target.notes || '',
    progressSummaryEn: goal.progressSummary || target.notes || '',
    shouldNotify: false,
    cooldownRemainingMs,
  };
}
