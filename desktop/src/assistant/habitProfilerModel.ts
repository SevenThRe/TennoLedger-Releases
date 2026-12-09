/**
 * Zero-Token Local Behavioral & Telemetry Habit Profiler (`ARCH001` pure model).
 * Distills local TennoLedger telemetry (ledger trade history, saved loadouts,
 * active todos, favorites, recurring assistant query topics) into structured
 * `HabitSignal[]` and a strict-budget bilingual prompt block with ZERO LLM calls.
 * Zero React/Tauri/DOM/localStorage dependencies.
 */
import type { WikiLanguage } from '../wiki.ts';

export type HabitTradeSample = {
  side: 'purchase' | 'sale';
  platinum: number;
  quantity?: number;
  category?: string;
  name?: string;
  ts?: string;
};

export type HabitExchangeItemSample = {
  itemId: string;
  quantity: number;
};

export type HabitExchangeSample = {
  id?: string;
  ts?: string;
  partner?: string;
  kind: 'sale' | 'purchase' | 'exchange';
  sent: readonly HabitExchangeItemSample[];
  received: readonly HabitExchangeItemSample[];
  referenceItem?: HabitExchangeItemSample;
};

export type HabitDismissedAlertSample = {
  category: string;
  label?: string;
  count?: number;
};

export type HabitModSubstitutionSample = {
  from: string;
  to: string;
  count?: number;
};

export type HabitWorkflowActionSample = {
  action: string;
  count?: number;
};

export type HabitLoadoutSample = {
  equipmentId?: string;
  equipmentName?: string;
  title?: string;
  tags?: readonly string[];
  notes?: string;
};

export type HabitTodoSample = {
  title: string;
  category?: string;
  completed?: boolean;
};

export type HabitFavoriteSample =
  | string
  | {
      id?: string;
      name?: string;
      zh?: string;
      category?: string;
    };

export type LocalHabitTelemetryInput = {
  recentTrades?: readonly HabitTradeSample[];
  recentExchanges?: readonly HabitExchangeSample[];
  loadouts?: readonly HabitLoadoutSample[];
  todos?: readonly HabitTodoSample[];
  favorites?: readonly HabitFavoriteSample[];
  recentQueries?: readonly string[];
  dismissedAlerts?: readonly HabitDismissedAlertSample[];
  pricingUndercutOffsets?: readonly number[];
  modSubstitutions?: readonly HabitModSubstitutionSample[];
  workflowActions?: readonly HabitWorkflowActionSample[];
};

export type HabitSignal = {
  key: string;
  labelZh: string;
  labelEn: string;
  evidenceCount: number;
  confidence: number; // 0..1
};

export type LocalHabitSignal = HabitSignal;

export type ProceduralHabitSignal = {
  key: string;
  topicKey: string;
  category: 'preference' | 'playstyle';
  ruleZh: string;
  ruleEn: string;
  importance: number;
  confidence: number; // 0..1
  evidenceCount: number;
};

export type LocalHabitProfile = {
  signals: HabitSignal[];
  proceduralSignals: ProceduralHabitSignal[];
  promptBlock: string;
  charCount: number;
};

const CJK_CHAR_RE = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]+/g;

function sanitizeAsciiEn(raw: string): string {
  return raw
    .replace(CJK_CHAR_RE, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/\s+([,.;:])/g, '$1')
    .trim();
}

function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.round(Math.min(0.98, Math.max(0.25, value)) * 1000) / 1000;
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

type BilingualLabel = { zh: string; en: string };

const TRADE_CATEGORY_LABELS: Readonly<Record<string, BilingualLabel>> = {
  riven: { zh: '紫卡', en: 'Rivens' },
  prime: { zh: 'Prime 套装/部件', en: 'Prime Sets & Parts' },
  mod: { zh: 'MOD', en: 'Mods' },
  arcane: { zh: '赋能', en: 'Arcanes' },
  relic: { zh: '遗物', en: 'Relics' },
  weapon: { zh: '武器部件', en: 'Weapon Parts' },
  warframe: { zh: '战甲部件', en: 'Warframe Parts' },
  ayatan: { zh: '阿耶檀识', en: 'Ayatan' },
  lich: { zh: '赤毒/姐妹', en: 'Lich & Sister' },
};

function classifyTradeCategory(category?: string, name?: string): string | null {
  const text = `${category ?? ''} ${name ?? ''}`.toLowerCase();
  if (!text.trim()) return null;
  if (/riven|紫卡/.test(text)) return 'riven';
  if (/arcane|赋能/.test(text)) return 'arcane';
  if (/relic|lith|meso|neo|axi|requiem|遗物|核桃/.test(text)) return 'relic';
  if (/ayatan|阿耶檀识|雕像/.test(text)) return 'ayatan';
  if (/lich|sister|kuva|tenet|赤毒|信条/.test(text)) return 'lich';
  if (/prime|set|套装|蓝图|机体|系统|视光器/.test(text)) return 'prime';
  if (/mod|振幅晶体|金卡|银卡|川流|盲怒/.test(text)) return 'mod';
  if (/warframe|战甲/.test(text)) return 'warframe';
  if (/weapon|rifle|melee|pistol|shotgun|武器/.test(text)) return 'weapon';
  return null;
}

const PLATINUM_EXCHANGE_ID = '/AF_Special/Platinum';

function normalizeExchangeToTradeSamples(
  exchanges: readonly HabitExchangeSample[] | undefined,
): HabitTradeSample[] {
  if (!Array.isArray(exchanges) || exchanges.length === 0) return [];
  const out: HabitTradeSample[] = [];
  for (const ex of exchanges) {
    if (!ex || (ex.kind !== 'sale' && ex.kind !== 'purchase')) continue;
    const platItems = ex.kind === 'sale' ? ex.received : ex.sent;
    const itemSide = ex.kind === 'sale' ? ex.sent : ex.received;
    const platinum = (Array.isArray(platItems) ? platItems : [])
      .filter(item => item && item.itemId === PLATINUM_EXCHANGE_ID)
      .reduce((sum, item) => sum + (Number.isFinite(item.quantity) ? Math.max(0, item.quantity) : 0), 0);
    const primaryItem =
      ex.referenceItem ??
      (Array.isArray(itemSide) ? itemSide.find(item => item && item.itemId !== PLATINUM_EXCHANGE_ID) : undefined);
    const itemId = primaryItem?.itemId ?? '';
    const humanName = itemId ? itemId.split('/').filter(Boolean).at(-1) ?? itemId : '';
    out.push({
      side: ex.kind,
      platinum,
      quantity: primaryItem?.quantity ?? 1,
      category: itemId,
      name: humanName,
      ts: ex.ts,
    });
  }
  return out;
}

function analyzeTradeSignal(
  trades: readonly HabitTradeSample[] | undefined,
  exchanges?: readonly HabitExchangeSample[],
): HabitSignal | null {
  const merged: HabitTradeSample[] = [
    ...(Array.isArray(trades) ? trades : []),
    ...normalizeExchangeToTradeSamples(exchanges),
  ];
  if (merged.length < 2) return null;

  let sales = 0;
  let purchases = 0;
  const platValues: number[] = [];
  const catCounts = new Map<string, number>();

  for (const t of merged) {
    if (t.side === 'sale') sales += 1;
    else if (t.side === 'purchase') purchases += 1;
    if (typeof t.platinum === 'number' && Number.isFinite(t.platinum) && t.platinum > 0) {
      platValues.push(t.platinum);
    }
    const cat = classifyTradeCategory(t.category, t.name);
    if (cat) catCounts.set(cat, (catCounts.get(cat) ?? 0) + 1);
  }

  const total = sales + purchases;
  if (total < 2) return null;

  const sellRatio = sales / total;
  const role: BilingualLabel =
    sellRatio >= 0.65
      ? { zh: '出货变现为主', en: 'Seller-leaning' }
      : sellRatio <= 0.35
        ? { zh: '收购补缺为主', en: 'Buyer-leaning' }
        : { zh: '买卖均衡', en: 'Balanced trader' };

  const medPlat = median(platValues);
  const bracket: BilingualLabel | null =
    platValues.length >= 2
      ? medPlat >= 150
        ? { zh: `高单价(中位 ${Math.round(medPlat)}p)`, en: `high-ticket (~${Math.round(medPlat)}p)` }
        : medPlat >= 30
          ? { zh: `中档(中位 ${Math.round(medPlat)}p)`, en: `mid-ticket (~${Math.round(medPlat)}p)` }
          : { zh: `小额高频(中位 ${Math.round(medPlat)}p)`, en: `small-ticket (~${Math.round(medPlat)}p)` }
      : null;

  const topCat = [...catCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const topCatLabel = topCat && topCat[1] >= 2 ? TRADE_CATEGORY_LABELS[topCat[0]] : null;

  const zhParts = [role.zh];
  const enParts = [role.en];
  if (bracket) {
    zhParts.push(bracket.zh);
    enParts.push(bracket.en);
  }
  if (topCatLabel) {
    zhParts.push(`常交易${topCatLabel.zh}`);
    enParts.push(`top: ${topCatLabel.en}`);
  }

  return {
    key: 'trade_style',
    labelZh: `交易习惯：${zhParts.join('，')}`,
    labelEn: sanitizeAsciiEn(`Trading: ${enParts.join(', ')}`),
    evidenceCount: total,
    confidence: clampConfidence(0.55 + Math.min(0.38, total * 0.03)),
  };
}

function humanizeEquipmentId(equipmentId: string | undefined): string {
  if (!equipmentId) return '';
  const seg = equipmentId.split('/').filter(Boolean).at(-1) ?? '';
  if (!seg) return '';
  return seg
    .replace(/(Prime|Umbra|Wraith|Vandal|Prisma|Kuva|Tenet|Dex|Coda)$/i, ' $1')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const LOADOUT_TAG_PATTERNS: readonly { key: string; re: RegExp; zh: string; en: string }[] = [
  { key: 'steel_path', re: /\b(?:steel\s*path|sp)\b|钢铁|钢路/i, zh: '钢铁之路', en: 'Steel Path' },
  { key: 'endurance', re: /\b(?:endurance|level\s*cap|cascade)\b|持久|等级上限|联结/i, zh: '持久/高波', en: 'Endurance' },
  { key: 'speedrun', re: /\b(?:speed\s*run|fast|capture|thermal|titania)\b|速刷|跑图|捕获/i, zh: '速刷跑图', en: 'Speedrun' },
  { key: 'eidolon', re: /\b(?:eidolon|tridolon)\b|三傻|夜灵/i, zh: '三傻狩猎', en: 'Eidolon' },
  { key: 'arbitration', re: /\b(?:arbitration|arbi)\b|仲裁/i, zh: '仲裁', en: 'Arbitration' },
  { key: 'nuke', re: /\b(?:nuke|aoe|map\s*clear)\b|核弹|清图|地图炮/i, zh: '范围清图', en: 'Map-clear' },
  { key: 'solo', re: /\b(?:solo)\b|单刷/i, zh: '单刷', en: 'Solo' },
];

function analyzeLoadoutSignal(loadouts: readonly HabitLoadoutSample[] | undefined): HabitSignal | null {
  if (!Array.isArray(loadouts) || loadouts.length === 0) return null;

  const eqCounts = new Map<string, { zh: string; en: string; count: number }>();
  const tagCounts = new Map<string, { zh: string; en: string; count: number }>();

  for (const item of loadouts) {
    const rawName = (item.equipmentName ?? '').trim();
    const idHuman = humanizeEquipmentId(item.equipmentId);
    const rawHasNonAscii = /[^\x00-\x7f]/.test(rawName);
    const enName = rawHasNonAscii
      ? rawName
      : sanitizeAsciiEn(rawName) || sanitizeAsciiEn(idHuman);
    const zhName = rawName || idHuman;
    const normKey = (rawName || enName || zhName).toLowerCase();
    if (normKey) {
      const prev = eqCounts.get(normKey);
      if (prev) prev.count += 1;
      else eqCounts.set(normKey, { zh: zhName, en: enName || 'Custom Build', count: 1 });
    }

    const blob = [item.title ?? '', item.notes ?? '', ...(item.tags ?? [])].join(' ');
    for (const pat of LOADOUT_TAG_PATTERNS) {
      if (pat.re.test(blob)) {
        const prev = tagCounts.get(pat.key);
        if (prev) prev.count += 1;
        else tagCounts.set(pat.key, { zh: pat.zh, en: pat.en, count: 1 });
      }
    }
  }

  const topEquip = [...eqCounts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 2);
  const topTag = [...tagCounts.values()].sort((a, b) => b.count - a.count)[0];

  if (topEquip.length === 0 && !topTag) return null;

  const eqZh = topEquip.map(e => e.zh).join(' / ');
  const eqEn = topEquip
    .map(e => sanitizeAsciiEn(e.en))
    .filter(Boolean)
    .join(' / ');

  const zhParts: string[] = [];
  const enParts: string[] = [];
  if (eqZh) zhParts.push(`常用 ${eqZh}`);
  if (eqEn) enParts.push(`frequent ${eqEn}`);
  if (topTag) {
    zhParts.push(`偏${topTag.zh}`);
    enParts.push(topTag.en);
  }

  if (zhParts.length === 0 || enParts.length === 0) return null;

  return {
    key: 'loadout_focus',
    labelZh: `配卡倾向：${zhParts.join('，')}`,
    labelEn: sanitizeAsciiEn(`Loadouts: ${enParts.join(', ')}`),
    evidenceCount: loadouts.length,
    confidence: clampConfidence(0.55 + Math.min(0.35, loadouts.length * 0.08)),
  };
}

const TODO_CATEGORY_LABELS: Readonly<Record<string, BilingualLabel>> = {
  eidolon: { zh: '三傻狩猎', en: 'Eidolon hunts' },
  arbitration: { zh: '仲裁', en: 'Arbitrations' },
  relic: { zh: '遗物开核', en: 'Relic runs' },
  bounty: { zh: '平原赏金', en: 'Bounties' },
  mastery: { zh: '段位经验', en: 'Mastery grind' },
  farming: { zh: '资源刷取', en: 'Resource farming' },
  daily: { zh: '日常周常', en: 'Daily routines' },
  custom: { zh: '自定义目标', en: 'Custom goals' },
};

function inferTodoCategory(todo: HabitTodoSample): string {
  const cat = (todo.category ?? '').trim().toLowerCase();
  if (cat && cat !== 'custom' && TODO_CATEGORY_LABELS[cat]) return cat;
  const text = todo.title.toLowerCase();
  if (/eidolon|tridolon|三傻|夜灵/.test(text)) return 'eidolon';
  if (/arbitration|仲裁|生息/.test(text)) return 'arbitration';
  if (/relic|aya|核桃|遗物|阿耶/.test(text)) return 'relic';
  if (/bounty|赏金/.test(text)) return 'bounty';
  if (/mastery|段位|水经验/.test(text)) return 'mastery';
  if (/daily|sortie|archon|突击|执刑官|日常|周常/.test(text)) return 'daily';
  return cat && TODO_CATEGORY_LABELS[cat] ? cat : 'farming';
}

function analyzeTodoSignal(todos: readonly HabitTodoSample[] | undefined): HabitSignal | null {
  if (!Array.isArray(todos) || todos.length === 0) return null;
  const active = todos.filter(t => !t.completed && t.title && t.title.trim().length > 0);
  if (active.length === 0) return null;

  const counts = new Map<string, number>();
  for (const todo of active) {
    const key = inferTodoCategory(todo);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2);

  const zhList = top.map(([k]) => TODO_CATEGORY_LABELS[k]?.zh ?? '刷取').join(' / ');
  const enList = top.map(([k]) => TODO_CATEGORY_LABELS[k]?.en ?? 'Farming').join(' / ');

  return {
    key: 'active_todo_focus',
    labelZh: `当前待办重心：${zhList}（${active.length} 项进行中）`,
    labelEn: sanitizeAsciiEn(`Active goals: ${enList} (${active.length} open)`),
    evidenceCount: active.length,
    confidence: clampConfidence(0.58 + Math.min(0.32, active.length * 0.06)),
  };
}

const FAVORITE_GROUP_LABELS: Readonly<Record<string, BilingualLabel>> = {
  warframe: { zh: '战甲', en: 'Warframes' },
  weapon: { zh: '武器', en: 'Weapons' },
  mod: { zh: 'MOD', en: 'Mods' },
  arcane: { zh: '赋能', en: 'Arcanes' },
  relic: { zh: '遗物', en: 'Relics' },
  item: { zh: '核心物品', en: 'Tracked items' },
};

function classifyFavoriteGroup(fav: HabitFavoriteSample): string {
  const raw =
    typeof fav === 'string'
      ? fav
      : `${fav.category ?? ''} ${fav.id ?? ''} ${fav.name ?? ''} ${fav.zh ?? ''}`;
  const lower = raw.toLowerCase();
  if (/powersuits|warframe|战甲/.test(lower)) return 'warframe';
  if (/projections|relic|lith|meso|neo|axi|遗物/.test(lower)) return 'relic';
  if (/cosmeticenhancers|arcane|赋能/.test(lower)) return 'arcane';
  if (/upgrades\/mods|\bmod\b|振幅晶体/.test(lower)) return 'mod';
  if (/weapons|primary|secondary|melee|武器/.test(lower)) return 'weapon';
  return 'item';
}

function analyzeFavoritesSignal(
  favorites: readonly HabitFavoriteSample[] | undefined,
): HabitSignal | null {
  if (!Array.isArray(favorites) || favorites.length < 2) return null;

  const counts = new Map<string, number>();
  for (const fav of favorites) {
    const grp = classifyFavoriteGroup(fav);
    counts.set(grp, (counts.get(grp) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const topLabel = top ? FAVORITE_GROUP_LABELS[top[0]] : FAVORITE_GROUP_LABELS.item;

  return {
    key: 'favorites_watch',
    labelZh: `收藏关注：${favorites.length} 项（以${topLabel.zh}为主）`,
    labelEn: sanitizeAsciiEn(`Watchlist: ${favorites.length} favorites (mostly ${topLabel.en})`),
    evidenceCount: favorites.length,
    confidence: clampConfidence(0.5 + Math.min(0.32, favorites.length * 0.04)),
  };
}

const QUERY_DOMAINS: readonly { key: string; re: RegExp; zh: string; en: string }[] = [
  {
    key: 'market_pricing',
    re: /\b(?:price|plat|platinum|wfm|market|sell|buy|order|profit|ducat)\b|价格|行情|白金|挂单|卖|买|赚|杜卡/i,
    zh: '市场行情与交易',
    en: 'Market & pricing',
  },
  {
    key: 'builds_modding',
    re: /\b(?:build|mod|loadout|forma|arcane|shard|helminth)\b|配卡|构筑|极化|赋能|执刑官源力石|大嘴/i,
    zh: '配卡与构筑',
    en: 'Builds & modding',
  },
  {
    key: 'riven_trading',
    re: /\b(?:riven|kuva|reroll|roll|disposition)\b|紫卡|赤毒|洗卡|词条|倾向/i,
    zh: '紫卡估值与洗卡',
    en: 'Rivens & rolling',
  },
  {
    key: 'relics_aya',
    re: /\b(?:relic|aya|radshare|vault|resurgence|varzia)\b|遗物|核桃|阿耶|光辉|重生|瓦奇娅/i,
    zh: '遗物与阿耶收益',
    en: 'Relics & Aya',
  },
  {
    key: 'endgame_modes',
    re: /\b(?:arbitration|steel\s*path|eidolon|archon|circuit|netracell|eda)\b|仲裁|钢路|钢铁|三傻|执刑官|回廊|深渊/i,
    zh: '高难玩法与仲裁',
    en: 'Endgame & Arbitrations',
  },
  {
    key: 'farming_mastery',
    re: /\b(?:farm|drop|craft|foundry|mastery|mr\b|standing|bounty)\b|刷|掉落|铸造|段位|声望|赏金/i,
    zh: '掉落刷取与段位',
    en: 'Farming & mastery',
  },
];

function analyzeQueryDomainsSignal(
  recentQueries: readonly string[] | undefined,
): HabitSignal | null {
  if (!Array.isArray(recentQueries) || recentQueries.length < 2) return null;

  const seenQueries = new Set<string>();
  const counts = new Map<string, { zh: string; en: string; count: number }>();
  for (const q of recentQueries) {
    if (typeof q !== 'string') continue;
    const norm = q.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!norm || seenQueries.has(norm)) continue;
    seenQueries.add(norm);
    for (const dom of QUERY_DOMAINS) {
      if (dom.re.test(q)) {
        const prev = counts.get(dom.key);
        if (prev) prev.count += 1;
        else counts.set(dom.key, { zh: dom.zh, en: dom.en, count: 1 });
      }
    }
  }

  const ranked = [...counts.values()]
    .filter(d => d.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 2);

  if (ranked.length === 0) return null;

  const totalEvidence = ranked.reduce((sum, d) => sum + d.count, 0);
  return {
    key: 'query_domains',
    labelZh: `高频咨询主题：${ranked.map(d => d.zh).join(' / ')}`,
    labelEn: sanitizeAsciiEn(`Frequent topics: ${ranked.map(d => d.en).join(' / ')}`),
    evidenceCount: totalEvidence,
    confidence: clampConfidence(0.55 + Math.min(0.35, totalEvidence * 0.05)),
  };
}

const WORKFLOW_HABIT_LABELS: Readonly<Record<string, { zh: string; en: string; topicKey: string }>> = {
  wfm_undercut: {
    zh: '挂单习惯：倾向略微压价以加速成交',
    en: 'Listing workflow: prefers slight undercut for faster sales',
    topicKey: 'proc:workflow_undercut',
  },
  relic_radshare: {
    zh: '遗物习惯：优先光辉车队或高白金回报遗物',
    en: 'Relic workflow: prioritizes radiant shares and high-platinum relics',
    topicKey: 'proc:workflow_relic',
  },
  arbitration_check: {
    zh: '高频流程：常追踪 S/A 级仲裁节点',
    en: 'Routine workflow: frequently tracks S/A-tier Arbitration nodes',
    topicKey: 'proc:workflow_arbitration',
  },
  market_bulk_sell: {
    zh: '交易流程：偏好批量整理与上架冗余物品',
    en: 'Trading workflow: prefers bulk listing surplus items',
    topicKey: 'proc:workflow_bulk_sell',
  },
  riven_roll_compare: {
    zh: '紫卡流程：洗卡后习惯对比词条收益再定去留',
    en: 'Riven workflow: compares stat rolls systematically before choosing',
    topicKey: 'proc:workflow_riven_compare',
  },
  build_loadout_plan: {
    zh: '配卡流程：常通过结构化配卡方案迭代装备构筑',
    en: 'Build workflow: iterates equipment mod builds via structured loadouts',
    topicKey: 'proc:workflow_build_plan',
  },
  screen_vision_check: {
    zh: '看屏协同：习惯直接截图投喂面板或洗卡界面',
    en: 'Vision workflow: shares live screen captures for builds and rolls',
    topicKey: 'proc:workflow_screen_vision',
  },
};

export function deriveWorkflowActionsFromToolRuns(
  runs: readonly { tool: string; args?: unknown }[] | null | undefined,
): HabitWorkflowActionSample[] {
  if (!Array.isArray(runs) || runs.length === 0) return [];
  const counts = new Map<string, number>();
  const bump = (action: string) => {
    counts.set(action, (counts.get(action) ?? 0) + 1);
  };

  for (const run of runs) {
    if (!run || typeof run.tool !== 'string') continue;
    const tool = run.tool.trim();
    const args =
      run.args && typeof run.args === 'object' && !Array.isArray(run.args)
        ? (run.args as Record<string, unknown>)
        : null;

    if (tool === 'compare_riven_rolls') {
      bump('riven_roll_compare');
    } else if (tool === 'manage_arbitrations') {
      bump('arbitration_check');
    } else if (tool === 'plan_relics_and_economy' || tool === 'run_planner') {
      const domain = typeof args?.domain === 'string' ? args.domain : typeof args?.mode === 'string' ? args.mode : '';
      if (domain === 'inventory_value' || domain === 'sellable') {
        bump('market_bulk_sell');
      } else if (!domain || domain === 'relics' || domain === 'aya_exchange' || domain === 'radshare') {
        bump('relic_radshare');
      }
    } else if (tool === 'market_read') {
      const mode = typeof args?.mode === 'string' ? args.mode : typeof args?.kind === 'string' ? args.kind : '';
      if (mode === 'undercuts' || mode === 'undercut') {
        bump('wfm_undercut');
      }
    } else if (tool === 'propose_market_orders') {
      const ops = Array.isArray(args?.operations) ? args.operations : [];
      const rawJson = args ? JSON.stringify(args).toLowerCase() : '';
      if (rawJson.includes('undercut')) {
        bump('wfm_undercut');
      }
      if (ops.length >= 2 || (!rawJson.includes('undercut') && ops.length > 0)) {
        bump('market_bulk_sell');
      }
    } else if (tool === 'propose_build_loadout') {
      bump('build_loadout_plan');
    } else if (tool === 'inspect_game_screen') {
      bump('screen_vision_check');
    }
  }

  return [...counts.entries()].map(([action, count]) => ({ action, count }));
}

function hashProceduralSegment(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `u_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function normalizeProceduralKey(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return '';
  const ascii = trimmed
    .replace(/[^a-z0-9_:-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  if (/[^\x00-\x7f]/.test(trimmed)) {
    const hashed = hashProceduralSegment(trimmed);
    return ascii && /[a-z0-9]/.test(ascii) ? `${ascii.slice(0, 24)}_${hashed}` : hashed;
  }
  if (ascii && /[a-z0-9]/.test(ascii)) {
    return ascii;
  }
  return hashProceduralSegment(trimmed);
}

function analyzeProceduralHabitSignals(input: LocalHabitTelemetryInput): ProceduralHabitSignal[] {
  const out: ProceduralHabitSignal[] = [];

  // 1. Dismissed alert categories -> suppression preference rules
  if (Array.isArray(input.dismissedAlerts) && input.dismissedAlerts.length > 0) {
    const counts = new Map<string, { label: string; count: number }>();
    for (const item of input.dismissedAlerts) {
      const cat = normalizeProceduralKey(item.category);
      if (!cat) continue;
      const inc = typeof item.count === 'number' && Number.isFinite(item.count) ? Math.max(1, Math.round(item.count)) : 1;
      const prev = counts.get(cat);
      if (prev) prev.count += inc;
      else counts.set(cat, { label: (item.label ?? item.category).trim().slice(0, 48), count: inc });
    }
    for (const [cat, info] of counts.entries()) {
      if (info.count < 3) continue;
      const hasNonAsciiLabel = /[^\x00-\x7f]/.test(info.label);
      const displayLabel = hasNonAsciiLabel ? info.label : sanitizeAsciiEn(info.label) || cat;
      out.push({
        key: `dismissed_alert:${cat}`,
        topicKey: `proc:mute_alert:${cat}`,
        category: 'preference',
        ruleZh: `通常忽略「${info.label}」类提醒（已忽略 ${info.count} 次），避免重复打扰`,
        ruleEn: hasNonAsciiLabel
          ? `Usually dismisses "${displayLabel}" alerts (${info.count}x); keep quiet unless asked`
          : sanitizeAsciiEn(`Usually dismisses "${displayLabel}" alerts (${info.count}x); keep quiet unless asked`),
        importance: 3,
        confidence: clampConfidence(0.62 + Math.min(0.32, info.count * 0.06)),
        evidenceCount: info.count,
      });
    }
  }

  // 2. Pricing undercut offsets (e.g. [-1, -2, -1] => typically undercuts market floor by ~1p)
  if (Array.isArray(input.pricingUndercutOffsets) && input.pricingUndercutOffsets.length >= 3) {
    const valid = input.pricingUndercutOffsets.filter(
      n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 200,
    );
    if (valid.length >= 3) {
      const med = Math.round(median(valid));
      const undercutCount = valid.filter(n => n < 0).length;
      const premiumCount = valid.filter(n => n > 0).length;
      if (undercutCount >= Math.ceil(valid.length * 0.6) && med < 0) {
        const diff = Math.abs(med);
        out.push({
          key: 'pricing_undercut_offset',
          topicKey: 'proc:pricing_strategy',
          category: 'preference',
          ruleZh: `挂单定价习惯：通常比市场最低卖价压低 ${diff}p 快速出货`,
          ruleEn: sanitizeAsciiEn(`Pricing habit: typically undercuts lowest seller by ${diff}p for faster sales`),
          importance: 4,
          confidence: clampConfidence(0.65 + Math.min(0.28, valid.length * 0.04)),
          evidenceCount: valid.length,
        });
      } else if (premiumCount >= Math.ceil(valid.length * 0.6) && med > 0) {
        out.push({
          key: 'pricing_premium_offset',
          topicKey: 'proc:pricing_strategy',
          category: 'preference',
          ruleZh: `挂单定价习惯：倾向高于最低价 +${med}p 稳价挂单`,
          ruleEn: sanitizeAsciiEn(`Pricing habit: typically lists +${med}p above market floor for higher margin`),
          importance: 4,
          confidence: clampConfidence(0.65 + Math.min(0.28, valid.length * 0.04)),
          evidenceCount: valid.length,
        });
      }
    }
  }

  // 3. Mod substitution patterns (e.g. frequently swaps Primed Sure Footed -> Handspring or Blind Rage -> Transient Fortitude)
  if (Array.isArray(input.modSubstitutions) && input.modSubstitutions.length > 0) {
    const subMap = new Map<string, { from: string; to: string; count: number }>();
    for (const sub of input.modSubstitutions) {
      const from = sub.from?.trim().slice(0, 48);
      const to = sub.to?.trim().slice(0, 48);
      if (!from || !to || from.toLowerCase() === to.toLowerCase()) continue;
      const key = `${from.toLowerCase()}->${to.toLowerCase()}`;
      const inc = typeof sub.count === 'number' && Number.isFinite(sub.count) ? Math.max(1, Math.round(sub.count)) : 1;
      const prev = subMap.get(key);
      if (prev) prev.count += inc;
      else subMap.set(key, { from, to, count: inc });
    }
    const topSubs = [...subMap.values()]
      .filter(s => s.count >= 2)
      .sort((a, b) => b.count - a.count)
      .slice(0, 2);
    for (const sub of topSubs) {
      const keySlug = normalizeProceduralKey(`${sub.from}_${sub.to}`);
      const hasNonAsciiFrom = /[^\x00-\x7f]/.test(sub.from);
      const hasNonAsciiTo = /[^\x00-\x7f]/.test(sub.to);
      const fromAscii = hasNonAsciiFrom ? '' : sanitizeAsciiEn(sub.from);
      const toAscii = hasNonAsciiTo ? '' : sanitizeAsciiEn(sub.to);
      const fromEn = fromAscii || sub.from;
      const toEn = toAscii || sub.to;
      out.push({
        key: `mod_sub:${keySlug}`,
        topicKey: `proc:mod_sub:${normalizeProceduralKey(sub.from)}`,
        category: 'playstyle',
        ruleZh: `配卡替换习惯：常将 ${sub.from} 替换为 ${sub.to}`,
        ruleEn:
          fromAscii && toAscii
            ? sanitizeAsciiEn(`Mod substitution habit: frequently swaps ${fromEn} for ${toEn}`)
            : `Mod substitution habit: frequently swaps "${fromEn}" for "${toEn}"`,
        importance: 3,
        confidence: clampConfidence(0.64 + Math.min(0.3, sub.count * 0.08)),
        evidenceCount: sub.count,
      });
    }
  }

  // 4. High-frequency workflow actions
  if (Array.isArray(input.workflowActions) && input.workflowActions.length > 0) {
    const counts = new Map<string, number>();
    for (const act of input.workflowActions) {
      const key = normalizeProceduralKey(act.action);
      if (!key) continue;
      const inc = typeof act.count === 'number' && Number.isFinite(act.count) ? Math.max(1, Math.round(act.count)) : 1;
      counts.set(key, (counts.get(key) ?? 0) + inc);
    }
    const topWorkflows = [...counts.entries()]
      .filter(([, count]) => count >= 3)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2);
    for (const [actKey, count] of topWorkflows) {
      const known = WORKFLOW_HABIT_LABELS[actKey];
      out.push({
        key: `workflow:${actKey}`,
        topicKey: known?.topicKey ?? `proc:workflow:${actKey}`,
        category: 'playstyle',
        ruleZh: known?.zh ?? `高频工作流习惯：经常执行 ${actKey}（${count} 次）`,
        ruleEn: sanitizeAsciiEn(
          known?.en ?? `Frequent workflow habit: regularly runs ${actKey} (${count}x)`,
        ),
        importance: 3,
        confidence: clampConfidence(0.6 + Math.min(0.32, count * 0.05)),
        evidenceCount: count,
      });
    }
  }

  return out.sort((a, b) => b.confidence - a.confidence || b.evidenceCount - a.evidenceCount);
}

export function buildLocalHabitProfile(
  input: LocalHabitTelemetryInput | null | undefined,
  lang: WikiLanguage,
  maxChars = 320,
): LocalHabitProfile {
  const safeMax = Math.max(0, Math.floor(maxChars));
  if (!input || safeMax === 0) {
    return { signals: [], proceduralSignals: [], promptBlock: '', charCount: 0 };
  }

  const proceduralSignals = analyzeProceduralHabitSignals(input);

  const rawSignals = [
    analyzeTradeSignal(input.recentTrades, input.recentExchanges),
    analyzeLoadoutSignal(input.loadouts),
    analyzeTodoSignal(input.todos),
    analyzeFavoritesSignal(input.favorites),
    analyzeQueryDomainsSignal(input.recentQueries),
  ].filter((s): s is HabitSignal => s !== null);

  if (rawSignals.length === 0 && proceduralSignals.length === 0) {
    return { signals: [], proceduralSignals: [], promptBlock: '', charCount: 0 };
  }

  const signals = rawSignals
    .map(sig => ({
      ...sig,
      labelEn: sanitizeAsciiEn(sig.labelEn),
    }))
    .sort((a, b) => {
      if (b.confidence !== a.confidence) return b.confidence - a.confidence;
      return b.evidenceCount - a.evidenceCount;
    });

  const en = lang === 'en';
  const header = en ? '[Local Habit Profile]' : '[本地习惯画像]';
  if (header.length >= safeMax) {
    const trimmed = header.slice(0, safeMax);
    return { signals, proceduralSignals, promptBlock: trimmed, charCount: trimmed.length };
  }

  const lines: string[] = [header];
  let used = header.length;

  const displayItems: { labelZh: string; labelEn: string }[] = [
    ...signals,
    ...proceduralSignals.slice(0, 2).map(p => ({ labelZh: p.ruleZh, labelEn: p.ruleEn })),
  ];

  for (const sig of displayItems) {
    const rawLabel = en ? sig.labelEn : sig.labelZh;
    const label = en ? sanitizeAsciiEn(rawLabel) : rawLabel.trim();
    if (!label) continue;
    const line = `- ${label}`;
    const needed = 1 + line.length;
    if (used + needed <= safeMax) {
      lines.push(line);
      used += needed;
    } else {
      const remaining = safeMax - used - 1;
      if (remaining >= 18) {
        const clipped = `${line.slice(0, remaining - 1).trimEnd()}…`;
        lines.push(clipped);
        used += 1 + clipped.length;
      }
      break;
    }
  }

  if (lines.length <= 1) {
    return { signals, proceduralSignals, promptBlock: '', charCount: 0 };
  }

  const promptBlock = en ? lines.map(line => sanitizeAsciiEn(line)).join('\n') : lines.join('\n');
  const finalBlock = promptBlock.length > safeMax ? promptBlock.slice(0, safeMax) : promptBlock;

  return {
    signals,
    proceduralSignals,
    promptBlock: finalBlock,
    charCount: finalBlock.length,
  };
}
