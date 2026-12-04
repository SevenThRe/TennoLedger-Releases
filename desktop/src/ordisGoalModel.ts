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

export function evaluateGoalAgainstLiveData(
  goal: OrdisGoalRecord,
  live: {
    marketRows?: readonly GoalLiveMarketRow[] | null;
    collection?: GoalLiveCollection | null;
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

    if (itemIds.length === 1 && target.requiredCount && target.requiredCount > 1) {
      const id = itemIds[0];
      const owned = Math.max(0, Math.floor(counts[id] ?? 0));
      const inFoundry = Math.max(0, Math.floor(pending?.[id] ?? 0));
      total = target.requiredCount;
      current = Math.min(total, owned + inFoundry);
      pendingCount = inFoundry;
    } else {
      total = target.requiredCount ?? itemIds.length;
      for (const id of itemIds) {
        const owned = Math.max(0, Math.floor(counts[id] ?? 0));
        const inFoundry = Math.max(0, Math.floor(pending?.[id] ?? 0));
        if (owned > 0 || inFoundry > 0) {
          current += 1;
        }
        if (inFoundry > 0) {
          pendingCount += 1;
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
    const currentMr =
      live.collection?.masteryRank ?? live.collection?.masteryAccount?.rank ?? null;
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

  return {
    goalId: goal.id,
    goalType: goal.goalType,
    matched: true,
    triggered: false,
    completed: goal.status === 'completed',
    progressSummaryZh: goal.progressSummary || target.notes || '',
    progressSummaryEn: goal.progressSummary || target.notes || '',
    shouldNotify: false,
    cooldownRemainingMs,
  };
}
