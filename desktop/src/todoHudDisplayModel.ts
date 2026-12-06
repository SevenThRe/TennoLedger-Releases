import type { RoutineTask, TodayQuickAction } from './routineModel.ts';
import type { EvaluatedTodo, TodoTrigger } from './todoModel.ts';

export type TodoTitleParts = {
  primary: string;
  subtitle: string | null;
};

export type TodoTriggerIconSpec = {
  primary: string;
  subBadge?: string;
};

export type RoutineActionVisual = {
  icon: string;
  subBadge?: string;
  accentKind: 'fissure' | 'daily' | 'weekly' | 'accent';
  primaryTitle: string;
  subtitle: string | null;
  visualKind: 'bar' | 'pips' | 'pill';
  ratio: number;
  current: number;
  target: number;
  metricText: string;
  fullTooltip: string;
};

export type PeekTodoSelection = {
  liveTriggered: EvaluatedTodo[];
  anytimeFallback: EvaluatedTodo[];
  items: EvaluatedTodo[];
  totalActiveCount: number;
};

/**
 * Splits a trailing parenthetical annotation into primary title + concise subtitle.
 */
export function splitTodoTitle(raw: string): TodoTitleParts {
  const trimmed = raw.trim();
  if (!trimmed) return { primary: '', subtitle: null };
  const match = /^(.*?)\s*[（(]([^()（）]+)[）)]\s*$/.exec(trimmed);
  if (!match) return { primary: trimmed, subtitle: null };
  const primary = match[1].trim();
  const subtitle = match[2].trim();
  if (!primary || !subtitle) {
    return { primary: trimmed, subtitle: null };
  }
  return { primary, subtitle };
}

function normalizeDedupToken(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s·•:：/|\\\-_,，。.!！?？()（）]+/g, '');
}

/**
 * Omits trigger badge text when the primary title already states the same cycle or window.
 */
export function stripDuplicateTriggerPrefix(
  triggerLabel: string,
  primaryTitle: string,
): string | null {
  const cleanTrigger = triggerLabel.trim();
  if (!cleanTrigger) return null;
  const normTrigger = normalizeDedupToken(cleanTrigger);
  const normPrimary = normalizeDedupToken(primaryTitle);
  if (!normTrigger || !normPrimary) return cleanTrigger;
  if (normPrimary.includes(normTrigger) || normTrigger.includes(normPrimary)) {
    return null;
  }
  return cleanTrigger;
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`;
  }
  if (abs >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(Math.round(value));
}

export function fissureIconForTier(tierText: string | null | undefined): string {
  const raw = (tierText ?? '').trim().toLowerCase();
  if (!raw) return '/reference/ui/fissure.webp';
  if (raw.includes('lith') || raw.includes('古纪')) return '/reference/ui/fissure-tier-lith.png';
  if (raw.includes('meso') || raw.includes('前纪')) return '/reference/ui/fissure-tier-meso.png';
  if (raw.includes('neo') || raw.includes('中纪')) return '/reference/ui/fissure-tier-neo.png';
  if (raw.includes('axi') || raw.includes('后纪')) return '/reference/ui/fissure-tier-axi.png';
  if (raw.includes('requiem') || raw.includes('安魂')) return '/reference/ui/fissure-tier-requiem.png';
  if (raw.includes('omnia') || raw.includes('全能')) return '/reference/ui/multiRelic2.png';
  return '/reference/ui/fissure.webp';
}

export function resolveTodoTriggerIcon(
  trigger: TodoTrigger,
  titleHint?: string,
): TodoTriggerIconSpec {
  switch (trigger.kind) {
    case 'cycle':
      if (trigger.cycleId === 'cetus' || trigger.cycleId === 'earth') {
        return { primary: '/reference/ui/earth.png' };
      }
      if (trigger.cycleId === 'vallis') return { primary: '/reference/ui/venus.png' };
      if (trigger.cycleId === 'cambion') return { primary: '/reference/ui/deimos.png' };
      if (trigger.cycleId === 'zariman') return { primary: '/syndicates/ZarimanSyndicate.png' };
      return { primary: '/reference/ui/duviriExperience.png' };
    case 'bounty_reward':
      return { primary: '/reference/bounties/bounty.png' };
    case 'arbitration':
      return { primary: '/reference/ui/Elitium.png' };
    case 'fissure': {
      const tierSource = trigger.tier || titleHint;
      const isSteel =
        trigger.steelPath === true || /steel|钢铁/i.test(titleHint ?? '');
      return {
        primary: fissureIconForTier(tierSource),
        ...(isSteel ? { subBadge: '/reference/ui/SteelEssence.webp' } : {}),
      };
    }
    case 'reward_mission':
      return { primary: '/reference/ui/treasure.png' };
    default: {
      const hint = (titleHint ?? '').toLowerCase();
      if (hint.includes('声望') || hint.includes('standing') || hint.includes('夜羽')) {
        return { primary: '/reference/ui/standing.svg' };
      }
      if (hint.includes('突击') || hint.includes('sortie')) {
        return { primary: '/reference/ui/Sortie_b.webp' };
      }
      if (hint.includes('衰退室') || hint.includes('netracell') || hint.includes('执刑官') || hint.includes('archon')) {
        return { primary: '/reference/ui/archonShards.svg' };
      }
      if (hint.includes('回廊') || hint.includes('circuit')) {
        return { primary: '/reference/ui/duviriCircuit.png' };
      }
      if (hint.includes('钢铁') || hint.includes('steel')) {
        return { primary: '/reference/ui/SteelEssence.webp' };
      }
      return { primary: '/reference/ui/star2.png' };
    }
  }
}

export function isTodoWindowUrgent(expiresAt: string | null, nowMs: number): boolean {
  if (!expiresAt) return false;
  const end = Date.parse(expiresAt);
  if (!Number.isFinite(end)) return false;
  const diff = end - nowMs;
  return diff > 0 && diff <= 10 * 60_000;
}

export function resolveTodoWindowProgressRatio(
  entry: EvaluatedTodo,
  defaultWindowMs = 2.5 * 3_600_000,
  nowMs = Date.now(),
): number | null {
  if (entry.todo.target > 1) {
    return Math.min(1, Math.max(0, entry.todo.current / Math.max(1, entry.todo.target)));
  }
  if (!entry.eval.isTriggeredWindow || !entry.eval.expiresAt) return null;
  const end = Date.parse(entry.eval.expiresAt);
  if (!Number.isFinite(end)) return null;
  const rem = Math.max(0, end - nowMs);
  return Math.min(1, Math.max(0.06, rem / defaultWindowMs));
}

function parseFirstInt(text: string): number | null {
  const m = /(\d[\d,]*)/.exec(text);
  if (!m) return null;
  const parsed = Number.parseInt(m[1].replace(/,/g, ''), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function extractCompactFissureMetric(
  subtitle: string,
  cryoticDeficit: number | undefined,
  en: boolean,
): string {
  const firstSegment = subtitle.split('·')[0]?.trim() ?? '';
  const cryoticNum =
    typeof cryoticDeficit === 'number' && cryoticDeficit > 0
      ? cryoticDeficit
      : /永冻|Cryotic/i.test(subtitle)
        ? parseFirstInt(subtitle)
        : null;
  if (cryoticNum && cryoticNum > 0) {
    const cryoticTag = `${en ? 'Cryo' : '永冻'} -${formatCompactNumber(cryoticNum)}`;
    return firstSegment ? `${firstSegment} · ${cryoticTag}` : cryoticTag;
  }
  if (/订阅|Subscribed/i.test(subtitle)) {
    return firstSegment ? `${firstSegment} · ${en ? 'Sub' : '已订阅'}` : en ? 'Sub' : '已订阅';
  }
  return firstSegment || subtitle;
}

export function resolveRoutineActionVisual(
  action: TodayQuickAction,
  options?: {
    task?: RoutineTask | null;
    cryoticDeficit?: number;
    en?: boolean;
  },
): RoutineActionVisual {
  const en = Boolean(options?.en);
  const task = options?.task ?? null;
  const rawTitle = en ? action.titleEn : action.titleZh;
  const rawSub = (en ? action.subtitleEn : action.subtitleZh).trim();
  const { primary, subtitle } = splitTodoTitle(rawTitle);
  const taskDetail = task ? (en ? task.detailEn : task.detailZh) : undefined;
  const fullTooltip = [rawTitle, rawSub, taskDetail].filter(Boolean).join(' · ');

  const current = task ? Math.max(0, task.current) : Math.max(0, action.todoTemplate.current ?? 0);
  const target = task ? Math.max(1, task.target) : Math.max(1, action.todoTemplate.target ?? 1);
  const safeRatio = Math.min(1, Math.max(0, current / target));

  if (action.kind === 'fissure') {
    const combinedTitle = `${action.titleZh} ${action.titleEn}`;
    const isSteel = /steel|钢铁/i.test(combinedTitle);
    return {
      icon: fissureIconForTier(combinedTitle),
      ...(isSteel ? { subBadge: '/reference/ui/SteelEssence.webp' } : {}),
      accentKind: 'fissure',
      primaryTitle: primary,
      subtitle,
      visualKind: 'pill',
      ratio: 1,
      current: 0,
      target: 1,
      metricText: extractCompactFissureMetric(rawSub, options?.cryoticDeficit, en),
      fullTooltip,
    };
  }

  if (action.kind === 'arbitration') {
    return {
      icon: '/reference/ui/Elitium.png',
      accentKind: 'accent',
      primaryTitle: primary,
      subtitle,
      visualKind: 'pill',
      ratio: 1,
      current: 0,
      target: 1,
      metricText: rawSub || (en ? 'Arb' : '仲裁'),
      fullTooltip,
    };
  }

  if (action.kind === 'reward') {
    return {
      icon: '/reference/ui/treasure.png',
      accentKind: 'accent',
      primaryTitle: primary,
      subtitle,
      visualKind: 'pill',
      ratio: 1,
      current: 0,
      target: 1,
      metricText: rawSub || (en ? 'Reward' : '奖励'),
      fullTooltip,
    };
  }

  const isWeekly =
    action.id.startsWith('weekly:') ||
    action.todoTemplate.resetPolicy === 'weekly' ||
    action.badgeEn === 'Weekly';
  const accentKind = isWeekly ? 'weekly' : 'daily';

  if (action.id === 'weekly:netracells') {
    const netraTarget = Math.max(5, target);
    return {
      icon: '/reference/ui/archonShards.svg',
      accentKind,
      primaryTitle: primary,
      subtitle,
      visualKind: 'pips',
      ratio: Math.min(1, current / netraTarget),
      current,
      target: netraTarget,
      metricText: `${current}/${netraTarget}`,
      fullTooltip,
    };
  }

  if (action.id === 'daily:standing') {
    const remMatch = /(?:剩余|left\)?\s*)([\d,]+)/i.exec(rawSub) ?? /\(([\d,]+)\s*left/i.exec(rawSub);
    const remStanding = remMatch ? Number.parseInt(remMatch[1].replace(/,/g, ''), 10) : null;
    const poolCountMatch = /(\d+)\s*(?:个声望池|pool)/i.exec(rawSub);
    const openPools = poolCountMatch ? Number.parseInt(poolCountMatch[1], 10) : null;
    const standingMetric =
      remStanding && Number.isFinite(remStanding)
        ? openPools !== null
          ? en
            ? `${openPools}p · ${formatCompactNumber(remStanding)}`
            : `${openPools}池 · ${formatCompactNumber(remStanding)}`
          : formatCompactNumber(remStanding)
        : `${current}/${target}`;
    return {
      icon: '/reference/ui/standing.svg',
      accentKind,
      primaryTitle: primary,
      subtitle,
      visualKind: 'bar',
      ratio: safeRatio,
      current,
      target,
      metricText: standingMetric,
      fullTooltip,
    };
  }

  if (action.id === 'daily:focus') {
    const remVal = target > current ? target - current : 0;
    const metricText =
      target > 1
        ? remVal > 0
          ? en
            ? `${formatCompactNumber(remVal)} left`
            : `剩 ${formatCompactNumber(remVal)}`
          : `${formatCompactNumber(current)}/${formatCompactNumber(target)}`
        : rawSub;
    return {
      icon: '/reference/ui/star2.png',
      accentKind,
      primaryTitle: primary,
      subtitle,
      visualKind: 'bar',
      ratio: safeRatio,
      current,
      target,
      metricText,
      fullTooltip,
    };
  }

  if (action.id === 'daily:sortie') {
    return {
      icon: '/reference/ui/Sortie_b.webp',
      accentKind,
      primaryTitle: primary,
      subtitle,
      visualKind: 'bar',
      ratio: safeRatio,
      current,
      target,
      metricText: `${current}/${target}`,
      fullTooltip,
    };
  }

  if (action.id === 'daily:steel-incursions') {
    return {
      icon: '/reference/ui/SteelEssence.webp',
      accentKind,
      primaryTitle: primary,
      subtitle,
      visualKind: 'bar',
      ratio: safeRatio,
      current,
      target,
      metricText: `${current}/${target}`,
      fullTooltip,
    };
  }

  if (action.id === 'weekly:archon') {
    return {
      icon: '/reference/ui/archonShards.svg',
      accentKind,
      primaryTitle: primary,
      subtitle,
      visualKind: 'bar',
      ratio: safeRatio,
      current,
      target,
      metricText: `${current}/${target}`,
      fullTooltip,
    };
  }

  if (action.id === 'weekly:circuit') {
    return {
      icon: '/reference/ui/duviriCircuit.png',
      accentKind,
      primaryTitle: primary,
      subtitle,
      visualKind: 'bar',
      ratio: safeRatio,
      current,
      target,
      metricText: `${current}/${target}`,
      fullTooltip,
    };
  }

  if (action.id === 'weekly:nightwave') {
    return {
      icon: '/reference/ui/star2.png',
      accentKind,
      primaryTitle: primary,
      subtitle,
      visualKind: 'bar',
      ratio: safeRatio,
      current,
      target,
      metricText: `${current}/${target}`,
      fullTooltip,
    };
  }

  if (action.id === 'weekly:maroo') {
    return {
      icon: '/reference/ui/aya.webp',
      accentKind,
      primaryTitle: primary,
      subtitle,
      visualKind: 'pill',
      ratio: safeRatio,
      current,
      target,
      metricText: en ? '1x / wk' : '周 1 次',
      fullTooltip,
    };
  }

  if (action.id === 'weekly:vendors') {
    return {
      icon: '/reference/ui/ducats.png',
      accentKind,
      primaryTitle: primary,
      subtitle,
      visualKind: 'bar',
      ratio: safeRatio,
      current,
      target,
      metricText: `${current}/${target}`,
      fullTooltip,
    };
  }

  if (action.id === 'daily:simaris') {
    return {
      icon: '/reference/ui/standing.svg',
      accentKind,
      primaryTitle: primary,
      subtitle,
      visualKind: 'pill',
      ratio: safeRatio,
      current,
      target,
      metricText: rawSub,
      fullTooltip,
    };
  }

  return {
    icon: isWeekly ? '/reference/ui/duviriExperience.png' : '/reference/ui/star2.png',
    accentKind,
    primaryTitle: primary,
    subtitle,
    visualKind: target > 1 ? 'bar' : 'pill',
    ratio: safeRatio,
    current,
    target,
    metricText: target > 1 ? `${current}/${target}` : rawSub,
    fullTooltip,
  };
}

/**
 * Selects top active triggered (or ready fallback) goals for the Ordis badge peek card.
 */
export function pickOrdisPeekTodos(
  sortedForHud: readonly EvaluatedTodo[],
  maxCount = 3,
): PeekTodoSelection {
  const cap = Math.max(1, maxCount);
  const liveTriggered: EvaluatedTodo[] = [];
  const anytimeFallback: EvaluatedTodo[] = [];

  for (const entry of sortedForHud) {
    if (entry.eval.status === 'completed') continue;
    if (entry.eval.status === 'ready' && entry.eval.isTriggeredWindow) {
      liveTriggered.push(entry);
    } else if (entry.eval.status === 'ready') {
      anytimeFallback.push(entry);
    }
  }

  const totalActiveCount = liveTriggered.length > 0 ? liveTriggered.length : anytimeFallback.length;
  const pool = liveTriggered.length > 0 ? liveTriggered : anytimeFallback;
  return {
    liveTriggered,
    anytimeFallback,
    items: pool.slice(0, cap),
    totalActiveCount,
  };
}
