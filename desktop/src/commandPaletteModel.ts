import { searchText } from './searchText.ts';

export type PaletteRouteTarget = {
  page: string;
  view?: string;
};

export type PaletteCatalogItem = {
  id: string;
  name: string;
  zh: string;
  category: string;
  prime?: boolean;
  image?: string;
  imageUrl?: string;
};

export type PaletteEntry =
  | {
      kind: 'page';
      id: string;
      zh: string;
      en: string;
      subtitleZh: string;
      subtitleEn: string;
      keywords: readonly string[];
      target: PaletteRouteTarget;
    }
  | {
      kind: 'action';
      id:
        | 'toggle-reduced-motion'
        | 'toggle-assistant'
        | 'sync-game'
        | 'open-settings'
        | 'open-notifications'
        | 'open-arb-live';
      zh: string;
      en: string;
      subtitleZh: string;
      subtitleEn: string;
      shortcut?: string;
      keywords: readonly string[];
    }
  | {
      kind: 'item';
      id: string;
      item: PaletteCatalogItem;
      zh: string;
      en: string;
      categoryZh: string;
      categoryEn: string;
    };

export const PALETTE_PAGES: readonly Extract<PaletteEntry, { kind: 'page' }>[] = [
  { kind: 'page', id: 'page:foundry', zh: '铸造厂', en: 'Foundry', subtitleZh: '查看可制造装备与蓝图进度', subtitleEn: 'Craftable gear and blueprint progress', keywords: ['zhucaochang', 'craft', 'blueprint'], target: { page: 'foundry' } },
  { kind: 'page', id: 'page:mastery', zh: '精通助手', en: 'Mastery Helper', subtitleZh: '段位进度、预段位与练级推荐', subtitleEn: 'MR progress, projected ranks, and XP ideas', keywords: ['jingtong', 'mr', 'xp', 'rank'], target: { page: 'mastery' } },
  { kind: 'page', id: 'page:inventory', zh: '库存', en: 'Inventory', subtitleZh: '部件、遗物、MOD、赋能与可挂售估值', subtitleEn: 'Parts, relics, mods, arcanes, and valuation', keywords: ['kucun', 'parts', 'mods', 'arcanes', 'sets'], target: { page: 'inventory' } },
  { kind: 'page', id: 'page:relic', zh: '遗物规划', en: 'Relic Planner', subtitleZh: '光体精炼收益与开核期望对比', subtitleEn: 'Refinement returns and expected drops', keywords: ['yiwu', 'hetao', 'void', 'traces'], target: { page: 'relic' } },
  { kind: 'page', id: 'page:market-orders', zh: '市场 · 挂单管理', en: 'Market · Orders', subtitleZh: '管理 Warframe Market 买单与卖单', subtitleEn: 'Manage Warframe Market orders', keywords: ['shichang', 'wfm', 'orders', 'trade'], target: { page: 'market', view: 'orders' } },
  { kind: 'page', id: 'page:market-contracts', zh: '市场 · 契约', en: 'Market · Contracts', subtitleZh: '查看紫卡与赤毒/信条契约', subtitleEn: 'Riven and adversary contracts', keywords: ['qiyue', 'contracts'], target: { page: 'market', view: 'contracts' } },
  { kind: 'page', id: 'page:rivens', zh: '紫卡工作台', en: 'Riven Market', subtitleZh: '紫卡估值、词条品质与查找器', subtitleEn: 'Riven stash, grades, and finder', keywords: ['zika', 'riven', 'sniper'], target: { page: 'rivens', view: 'unveiled' } },
  { kind: 'page', id: 'page:analytics', zh: '交易分析', en: 'Trade Analytics', subtitleZh: '白金收支、排行与交易伙伴', subtitleEn: 'Platinum P&L, rankings, and partners', keywords: ['fenxi', 'stats', 'platinum', 'pnl'], target: { page: 'analytics', view: 'personal' } },
  { kind: 'page', id: 'page:overview', zh: '资产总览', en: 'Asset History', subtitleZh: '白金、杜卡德、Endo 历史曲线', subtitleEn: 'Historical charts for balances', keywords: ['zichan', 'overview', 'charts'], target: { page: 'overview' } },
  { kind: 'page', id: 'page:resources-plan', zh: '资源 · 制造规划', en: 'Resources · Plan', subtitleZh: '材料缺口与刷取规划', subtitleEn: 'Material demand and farming plan', keywords: ['ziyuan', 'cailiao', 'farming'], target: { page: 'resources', view: 'plan' } },
  { kind: 'page', id: 'page:resources-shards', zh: '执刑官源力石', en: 'Archon Shards', subtitleZh: '源力石库存、镶嵌与融合实验室', subtitleEn: 'Shard inventory, slots, and fusion', keywords: ['yuanlishi', 'zhixingguan', 'archon', 'tau'], target: { page: 'resources', view: 'shards' } },
  { kind: 'page', id: 'page:planner-mods', zh: 'MOD 规划器', en: 'Mod Planner', subtitleZh: '满级预算与内融核心需求', subtitleEn: 'Max-rank budget and Endo needs', keywords: ['mod', 'guihua'], target: { page: 'planner', view: 'mods' } },
  { kind: 'page', id: 'page:planner-endo', zh: '内融核心助手', en: 'Endo Helper', subtitleZh: '重复 MOD 批量分解估算', subtitleEn: 'Duplicate mod Endo breakdown', keywords: ['endo', 'neirong'], target: { page: 'planner', view: 'endo' } },
  { kind: 'page', id: 'page:routine', zh: '日常与周常总览', en: 'Daily & Weekly Routine', subtitleZh: '未做日常/周常任务、永冻缺口与智能裂缝推荐', subtitleEn: 'Unfinished dailies/weeklies, Cryotic deficit, and fissure picks', keywords: ['richang', 'zhouchang', 'daily', 'weekly', 'sortie', 'netracell', 'cryotic', 'routine'], target: { page: 'routine' } },
  { kind: 'page', id: 'page:arbitrations', zh: '仲裁排期与记录', en: 'Arbitrations', subtitleZh: '未来排期、S 级节点提醒与历史', subtitleEn: 'Upcoming schedule, alerts, and history', keywords: ['zhongcai', 'vitus', 'arb'], target: { page: 'arbitrations', view: 'schedule' } },
  { kind: 'page', id: 'page:bounties', zh: '赏金看板', en: 'Bounties', subtitleZh: '六大势力轮换与奖励订阅', subtitleEn: 'Syndicate rotations and reward alerts', keywords: ['shangjin', 'cetus', 'zariman', 'hex'], target: { page: 'bounties', view: 'active' } },
  { kind: 'page', id: 'page:world', zh: '世界状态', en: 'World Timers', subtitleZh: '平原昼夜、虚空裂缝与突击', subtitleEn: 'Cycles, fissures, and sorties', keywords: ['shijie', 'fissures', 'baro', 'sortie'], target: { page: 'world' } },
  { kind: 'page', id: 'page:help', zh: '帮助与连接诊断', en: 'Help & Diagnostics', subtitleZh: '欢迎引导、日志与连接状态', subtitleEn: 'Welcome tour and connection checks', keywords: ['bangzhu', 'help', 'diagnostics'], target: { page: 'help' } },
];

export const PALETTE_ACTIONS: readonly Extract<PaletteEntry, { kind: 'action' }>[] = [
  { kind: 'action', id: 'toggle-assistant', zh: '打开 / 收起 Ordis', en: 'Toggle Ordis', subtitleZh: 'Ordis 中枢助手与目标清单', subtitleEn: 'Ordis Cephalon assistant and todo list', shortcut: 'Ctrl+Shift+A', keywords: ['ordis', 'aodisi', 'ai', 'todo', 'assistant'] },
  { kind: 'action', id: 'sync-game', zh: '立即同步游戏数据', en: 'Sync game data now', subtitleZh: '请求采集器刷新当前库存与段位', subtitleEn: 'Request collector refresh from Warframe', keywords: ['tongbu', 'refresh', 'sync', 'collector'] },
  { kind: 'action', id: 'open-notifications', zh: '打开通知历史', en: 'Open Notification History', subtitleZh: '查看近期提示、错误记录与世界提醒', subtitleEn: 'Review recent toasts, errors, and world alerts', keywords: ['tongzhi', 'xiaoxi', 'lishi', 'notification', 'toast', 'history', 'alert'] },
  { kind: 'action', id: 'open-arb-live', zh: '唤醒实时仲裁置顶小窗', en: 'Open Live Arbitration Window', subtitleZh: '打开或唤起置顶仲裁监控浮窗', subtitleEn: 'Launch or focus floating Arbitration monitor', keywords: ['zhongcai', 'live', 'floating', 'arbitration', 'xiaochuang'] },
  { kind: 'action', id: 'toggle-reduced-motion', zh: '切换「减少动效」模式', en: 'Toggle Reduce Motion', subtitleZh: '在全动效与轻量淡入模式间切换', subtitleEn: 'Switch between expressive and subtle motion', keywords: ['dongxiao', 'animation', 'motion', 'reduced'] },
  { kind: 'action', id: 'open-settings', zh: '打开应用设置', en: 'Open Settings', subtitleZh: '通用、覆盖层、通知、主题与数据', subtitleEn: 'General, overlays, notifications, themes, data', keywords: ['shezhi', 'theme', 'zhuti', 'settings', 'zoom'] },
];

const CATEGORY_LABELS: Record<string, [string, string]> = {
  warframe: ['战甲', 'Warframe'],
  primary: ['主武器', 'Primary'],
  secondary: ['副武器', 'Secondary'],
  melee: ['近战武器', 'Melee'],
  archwing: ['曲翼', 'Archwing'],
  archgun: ['曲翼枪械', 'Archgun'],
  archmelee: ['曲翼近战', 'Archmelee'],
  companion: ['同伴', 'Companion'],
  pet: ['宠物', 'Companion'],
  sentinel: ['守护', 'Sentinel'],
  mod: ['MOD', 'Mod'],
  arcane: ['赋能', 'Arcane'],
  component: ['部件', 'Component'],
  resource: ['资源', 'Resource'],
};

const CATEGORY_PRIORITY: Record<string, number> = {
  warframe: 5,
  primary: 4,
  secondary: 4,
  melee: 4,
  archwing: 3,
  companion: 3,
  pet: 3,
  sentinel: 3,
  arcane: 2,
  mod: 2,
  component: 1,
  resource: 0,
};

export function queryCommandPalette(
  query: string,
  catalog: readonly PaletteCatalogItem[],
  options: { statsTabEnabled?: boolean; maxItems?: number; recentIds?: readonly string[] } = {},
): PaletteEntry[] {
  const trimmed = query.trim();
  const statsTabEnabled = options.statsTabEnabled ?? true;
  const maxItems = options.maxItems ?? 12;
  const recentIds = options.recentIds ?? [];

  const allowedPages = PALETTE_PAGES.filter(
    (entry) => statsTabEnabled || entry.target.page !== 'overview',
  );

  if (!trimmed) {
    const recentEntries: PaletteEntry[] = [];
    const seen = new Set<string>();
    if (recentIds.length > 0) {
      const pageMap = new Map<string, Extract<PaletteEntry, { kind: 'page' }>>(
        allowedPages.map((p) => [p.id, p]),
      );
      const actionMap = new Map<string, Extract<PaletteEntry, { kind: 'action' }>>(
        PALETTE_ACTIONS.map((a) => [a.id, a]),
      );
      const catalogMap = new Map<string, PaletteCatalogItem>(
        catalog.map((item) => [`item:${item.id}`, item]),
      );
      for (const id of recentIds) {
        if (seen.has(id) || recentEntries.length >= 4) continue;
        const page = pageMap.get(id);
        if (page) {
          seen.add(id);
          recentEntries.push(page);
          continue;
        }
        const action = actionMap.get(id);
        if (action) {
          seen.add(id);
          recentEntries.push(action);
          continue;
        }
        const item = catalogMap.get(id);
        if (item) {
          const [catZh, catEn] = CATEGORY_LABELS[item.category] ?? [item.category, item.category];
          seen.add(id);
          recentEntries.push({
            kind: 'item',
            id,
            item,
            zh: item.zh || item.name,
            en: item.name || item.zh,
            categoryZh: catZh,
            categoryEn: catEn,
          });
        }
      }
    }
    const restActions = PALETTE_ACTIONS.filter((a) => !seen.has(a.id));
    const restPages = allowedPages.filter((p) => !seen.has(p.id)).slice(0, 8);
    return [...recentEntries, ...restActions, ...restPages];
  }

  const matchedActions = PALETTE_ACTIONS.filter((a) =>
    searchText(trimmed, a.zh, a.en, a.subtitleZh, a.subtitleEn, ...a.keywords),
  );
  const matchedPages = allowedPages.filter((p) =>
    searchText(trimmed, p.zh, p.en, p.subtitleZh, p.subtitleEn, ...p.keywords),
  );

  const lower = trimmed.toLowerCase();
  const scoredItems: { score: number; entry: Extract<PaletteEntry, { kind: 'item' }> }[] = [];

  for (const item of catalog) {
    if (!item.name && !item.zh) continue;
    if (!searchText(trimmed, item.zh || '', item.name || '')) continue;
    const zhLower = (item.zh || '').toLowerCase();
    const enLower = (item.name || '').toLowerCase();
    let score = CATEGORY_PRIORITY[item.category] ?? 0;
    if (zhLower === lower || enLower === lower) score += 100;
    else if (zhLower.startsWith(lower) || enLower.startsWith(lower)) score += 45;
    else if (zhLower.includes(lower) || enLower.includes(lower)) score += 20;
    else score += 10;
    if (item.prime) score += 2;

    const [catZh, catEn] = CATEGORY_LABELS[item.category] ?? [item.category, item.category];
    scoredItems.push({
      score,
      entry: {
        kind: 'item',
        id: `item:${item.id}`,
        item,
        zh: item.zh || item.name,
        en: item.name || item.zh,
        categoryZh: catZh,
        categoryEn: catEn,
      },
    });
  }

  scoredItems.sort((a, b) => b.score - a.score || a.entry.en.localeCompare(b.entry.en));
  const matchedItems = scoredItems.slice(0, maxItems).map((x) => x.entry);

  return [...matchedPages, ...matchedActions, ...matchedItems];
}
