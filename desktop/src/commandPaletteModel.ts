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

export type PaletteTrackerItem = {
  id: string;
  zh: string;
  en: string;
  subtitleZh: string;
  subtitleEn: string;
  kind: 'todo' | 'order';
  target: PaletteRouteTarget;
  keywords?: readonly string[];
};

export type PaletteScope = 'all' | 'action' | 'item' | 'tracker' | 'setting';

export type ParsedPaletteQuery = {
  scope: PaletteScope;
  term: string;
  prefix: '' | '>' | '@' | '#' | '?';
};

export function parsePaletteQuery(raw: string): ParsedPaletteQuery {
  const trimmed = raw.trim();
  if (trimmed.startsWith('>')) {
    return { scope: 'action', term: trimmed.slice(1).trim(), prefix: '>' };
  }
  if (trimmed.startsWith('@')) {
    return { scope: 'item', term: trimmed.slice(1).trim(), prefix: '@' };
  }
  if (trimmed.startsWith('#')) {
    return { scope: 'tracker', term: trimmed.slice(1).trim(), prefix: '#' };
  }
  if (trimmed.startsWith('?')) {
    return { scope: 'setting', term: trimmed.slice(1).trim(), prefix: '?' };
  }
  return { scope: 'all', term: trimmed, prefix: '' };
}

export type PaletteActionId =
  | 'toggle-reduced-motion'
  | 'toggle-assistant'
  | 'sync-game'
  | 'open-settings'
  | 'open-notifications'
  | 'open-arb-live'
  | 'open-shortcuts'
  | 'toggle-nav-rail'
  | 'toggle-world-rail'
  | `custom-tool:${string}`;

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
      kind: 'setting';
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
      id: PaletteActionId;
      zh: string;
      en: string;
      subtitleZh: string;
      subtitleEn: string;
      shortcut?: string;
      keywords: readonly string[];
    }
  | {
      kind: 'tracker';
      id: string;
      trackerKind: 'todo' | 'order';
      zh: string;
      en: string;
      subtitleZh: string;
      subtitleEn: string;
      target: PaletteRouteTarget;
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
  { kind: 'page', id: 'page:market-orders', zh: '市场 · 我的订单', en: 'Market · My Orders', subtitleZh: '管理 Warframe Market 买单与卖单', subtitleEn: 'Manage Warframe Market orders', keywords: ['shichang', 'wfm', 'orders', 'trade'], target: { page: 'market', view: 'orders' } },
  { kind: 'page', id: 'page:market-contracts', zh: '市场 · 我的合约', en: 'Market · Contracts', subtitleZh: '查看紫卡与赤毒/信条契约', subtitleEn: 'Riven and adversary contracts', keywords: ['qiyue', 'heyue', 'contracts'], target: { page: 'market', view: 'contracts' } },
  { kind: 'page', id: 'page:rivens', zh: '紫卡 · 已揭示库存', en: 'Rivens · Unveiled Stash', subtitleZh: '紫卡估值、词条品质与快速挂售', subtitleEn: 'Unveiled riven stash, grades, and listings', keywords: ['zika', 'riven', 'unveiled'], target: { page: 'rivens', view: 'unveiled' } },
  { kind: 'page', id: 'page:rivens-veiled', zh: '紫卡 · 未揭示库存', en: 'Rivens · Veiled Stash', subtitleZh: '管理未揭示紫卡并挂售至市场', subtitleEn: 'Manage and list veiled rivens', keywords: ['zika', 'riven', 'veiled', 'weijieshi'], target: { page: 'rivens', view: 'veiled' } },
  { kind: 'page', id: 'page:rivens-finder', zh: '紫卡 · 查找器', en: 'Rivens · Finder', subtitleZh: '按武器、词条与价格区间筛选市场挂牌', subtitleEn: 'Search market rivens by weapon and stats', keywords: ['zika', 'riven', 'finder', 'chazhao'], target: { page: 'rivens', view: 'finder' } },
  { kind: 'page', id: 'page:rivens-sniper', zh: '紫卡 · 监控狙击', en: 'Rivens · Sniper', subtitleZh: '持续监控符合目标词条的新挂牌', subtitleEn: 'Monitor live listings matching target rolls', keywords: ['zika', 'riven', 'sniper', 'jiankong', 'juji'], target: { page: 'rivens', view: 'sniper' } },
  { kind: 'page', id: 'page:analytics', zh: '交易分析 · 我的交易', en: 'Trade Analytics · Personal', subtitleZh: '个人白金收支、排行与交易伙伴', subtitleEn: 'Personal Platinum P&L, rankings, and partners', keywords: ['fenxi', 'stats', 'platinum', 'pnl'], target: { page: 'analytics', view: 'personal' } },
  { kind: 'page', id: 'page:analytics-market', zh: '交易分析 · 市场活动', en: 'Trade Analytics · Market Activity', subtitleZh: '全市场成交量与价格波动趋势', subtitleEn: 'Market-wide volume and price trends', keywords: ['fenxi', 'shichang', 'market', 'activity', 'trends'], target: { page: 'analytics', view: 'market' } },
  { kind: 'page', id: 'page:overview', zh: '资产总览', en: 'Asset History', subtitleZh: '白金、杜卡德、Endo 历史曲线', subtitleEn: 'Historical charts for balances', keywords: ['zichan', 'overview', 'charts'], target: { page: 'overview' } },
  { kind: 'page', id: 'page:resources-inventory', zh: '资源 · 资源库存', en: 'Resources · Inventory', subtitleZh: '查看所有材料数量与掉落来源', subtitleEn: 'Browse material counts and drop sources', keywords: ['ziyuan', 'kucun', 'materials', 'resources'], target: { page: 'resources', view: 'inventory' } },
  { kind: 'page', id: 'page:resources-plan', zh: '资源 · 制造助手', en: 'Resources · Crafting Helper', subtitleZh: '材料缺口与刷取购物清单', subtitleEn: 'Material demand and crafting shopping list', keywords: ['ziyuan', 'cailiao', 'farming', 'plan'], target: { page: 'resources', view: 'plan' } },
  { kind: 'page', id: 'page:resources-mining', zh: '资源 · 采矿规划', en: 'Resources · Mining Planner', subtitleZh: '三大平原原矿/宝石缺口与蓝图追踪', subtitleEn: 'Open-world ore & gem deficits and blueprints', keywords: ['caikuang', 'mining', 'ore', 'gem', 'eidolon', 'orb', 'deimos'], target: { page: 'resources', view: 'mining' } },
  { kind: 'page', id: 'page:resources-shards', zh: '资源 · 执刑官源力石', en: 'Resources · Archon Shards', subtitleZh: '源力石库存、镶嵌与融合实验室', subtitleEn: 'Shard inventory, slots, and fusion', keywords: ['yuanlishi', 'zhixingguan', 'archon', 'tau'], target: { page: 'resources', view: 'shards' } },
  { kind: 'page', id: 'page:planner-mods', zh: '规划 · MOD 规划器', en: 'Planner · Mod Planner', subtitleZh: '满级预算与内融核心需求', subtitleEn: 'Max-rank budget and Endo needs', keywords: ['mod', 'guihua', 'planner'], target: { page: 'planner', view: 'mods' } },
  { kind: 'page', id: 'page:planner-endo', zh: '规划 · 内融核心助手', en: 'Planner · Endo Helper', subtitleZh: '重复 MOD 批量分解估算', subtitleEn: 'Duplicate mod Endo breakdown', keywords: ['endo', 'neirong'], target: { page: 'planner', view: 'endo' } },
  { kind: 'page', id: 'page:planner-loadout', zh: '规划 · 模组装配台', en: 'Planner · Loadout Builder', subtitleZh: '交互式战甲/武器配卡与缺卡采购队列', subtitleEn: 'Interactive Warframe/weapon loadout builder', keywords: ['peika', 'zhuangpei', 'loadout', 'build', 'forma'], target: { page: 'planner', view: 'loadout' } },
  { kind: 'page', id: 'page:planner-farm-routes', zh: '规划 · 刷取路线', en: 'Planner · Farm Routes', subtitleZh: '3D 星图导航与多目标联合刷取路线规划', subtitleEn: '3D Star Chart and multi-target farm route workflow', keywords: ['shuaqu', 'luxian', 'xingtu', 'farm', 'routes', 'starchart', 'workflow'], target: { page: 'planner', view: 'farm-routes' } },
  { kind: 'page', id: 'page:routine', zh: '日常与周常总览', en: 'Daily & Weekly Routine', subtitleZh: '未做日常/周常任务、永冻缺口与智能裂缝推荐', subtitleEn: 'Unfinished dailies/weeklies, Cryotic deficit, and fissure picks', keywords: ['richang', 'zhouchang', 'daily', 'weekly', 'sortie', 'netracell', 'cryotic', 'routine'], target: { page: 'routine' } },
  { kind: 'page', id: 'page:arbitrations', zh: '仲裁 · 排期预测', en: 'Arbitrations · Schedule', subtitleZh: '未来七日排期与 S 级节点筛选', subtitleEn: '7-day forecast and S-tier node filters', keywords: ['zhongcai', 'vitus', 'arb', 'schedule'], target: { page: 'arbitrations', view: 'schedule' } },
  { kind: 'page', id: 'page:arbitrations-history', zh: '仲裁 · 运行历史', en: 'Arbitrations · Run History', subtitleZh: '个人历史报告、节点战绩与实得效率', subtitleEn: 'Personal run reports, node stats, and Vitus rate', keywords: ['zhongcai', 'lishi', 'history', 'report'], target: { page: 'arbitrations', view: 'history' } },
  { kind: 'page', id: 'page:arbitrations-prefs', zh: '仲裁 · 提醒与收藏', en: 'Arbitrations · Alerts & Favorites', subtitleZh: '自定义仲裁匹配提醒条件与收藏节点', subtitleEn: 'Configure Arbitration match alerts and favorites', keywords: ['zhongcai', 'tixing', 'alerts', 'preferences'], target: { page: 'arbitrations', view: 'preferences' } },
  { kind: 'page', id: 'page:bounties', zh: '赏金 · 当前轮换', en: 'Bounties · Active Rotations', subtitleZh: '六大势力赏金轮换与奖励池', subtitleEn: 'Syndicate bounty rotations and reward tables', keywords: ['shangjin', 'cetus', 'zariman', 'hex', 'bounties'], target: { page: 'bounties', view: 'active' } },
  { kind: 'page', id: 'page:bounties-subs', zh: '赏金 · 追踪列表', en: 'Bounties · Tracked Rewards', subtitleZh: '管理赏金奖励订阅与通知提醒', subtitleEn: 'Manage tracked bounty reward alerts', keywords: ['shangjin', 'zhuizong', 'subscriptions', 'tracked'], target: { page: 'bounties', view: 'subscriptions' } },
  { kind: 'page', id: 'page:world', zh: '世界状态', en: 'World Timers', subtitleZh: '平原昼夜、虚空裂缝与突击', subtitleEn: 'Cycles, fissures, and sorties', keywords: ['shijie', 'fissures', 'baro', 'sortie'], target: { page: 'world' } },
  { kind: 'page', id: 'page:ordis', zh: 'Ordis 中枢工作台', en: 'Ordis Cephalon Workspace', subtitleZh: 'AI 战术助手、配卡生成与目标待办', subtitleEn: 'AI copilot, build advisor, and tactical todos', keywords: ['ordis', 'aodisi', 'ai', 'copilot', 'chat'], target: { page: 'ordis' } },
  { kind: 'page', id: 'page:help', zh: '帮助与连接诊断', en: 'Help & Diagnostics', subtitleZh: '欢迎引导、日志与连接状态', subtitleEn: 'Welcome tour and connection checks', keywords: ['bangzhu', 'help', 'diagnostics'], target: { page: 'help' } },
];

export const PALETTE_SETTINGS: readonly Extract<PaletteEntry, { kind: 'setting' }>[] = [
  { kind: 'setting', id: 'setting:general', zh: '设置 · 通用与显示', en: 'Settings · General & Display', subtitleZh: '界面缩放、减少动效、语言与关闭行为', subtitleEn: 'UI scale, reduce motion, language, close action', keywords: ['shezhi', 'general', 'zoom', 'language', 'motion'], target: { page: 'settings', view: 'general' } },
  { kind: 'setting', id: 'setting:overlays', zh: '设置 · 游戏覆盖层', en: 'Settings · Overlays', subtitleZh: '游戏覆盖层总控、鼠标穿透、菜单缩放校准', subtitleEn: 'Overlay master switch, click-through, menu scale', keywords: ['shezhi', 'overlay', 'fugai', 'clickthrough', 'hud'], target: { page: 'settings', view: 'overlays' } },
  { kind: 'setting', id: 'setting:notifications', zh: '设置 · 通知与提醒', en: 'Settings · Notifications', subtitleZh: '系统通知、提示音与 Webhook 推送', subtitleEn: 'Desktop alerts, sound chimes, and webhooks', keywords: ['shezhi', 'notification', 'sound', 'webhook', 'tongzhi'], target: { page: 'settings', view: 'notifications' } },
  { kind: 'setting', id: 'setting:ordis', zh: '设置 · Ordis 与 AI / 语音', en: 'Settings · Ordis AI & Voice', subtitleZh: 'AI 模型、密钥、语音播报、悬浮外观与经济反应', subtitleEn: 'AI provider, keys, voice TTS/STT, companion form', keywords: ['shezhi', 'ordis', 'ai', 'voice', 'tts', 'stt', 'aodisi'], target: { page: 'settings', view: 'ordis' } },
  { kind: 'setting', id: 'setting:themes', zh: '设置 · 主题与配色', en: 'Settings · Themes & Contrast', subtitleZh: '17 套社区主题、22 色槽自定义与对比度检查', subtitleEn: 'Community themes, 22 color slots & WCAG contrast', keywords: ['shezhi', 'theme', 'zhuti', 'color', 'light', 'dark', 'wcag'], target: { page: 'settings', view: 'themes' } },
  { kind: 'setting', id: 'setting:premium', zh: '设置 · 数据与自动同步', en: 'Settings · Data & Auto-Sync', subtitleZh: '自动同步游戏数据、账户档案与备份导入导出', subtitleEn: 'Auto-sync game data, account profiles, backup', keywords: ['shezhi', 'data', 'sync', 'backup', 'export', 'import', 'tongbu', 'shuju'], target: { page: 'settings', view: 'premium' } },
];

export const PALETTE_ACTIONS: readonly Extract<PaletteEntry, { kind: 'action' }>[] = [
  { kind: 'action', id: 'toggle-assistant', zh: '打开 / 收起 Ordis', en: 'Toggle Ordis', subtitleZh: 'Ordis 中枢助手与目标清单', subtitleEn: 'Ordis Cephalon assistant and todo list', shortcut: 'Ctrl+Shift+A', keywords: ['ordis', 'aodisi', 'ai', 'todo', 'assistant'] },
  { kind: 'action', id: 'sync-game', zh: '立即同步游戏数据', en: 'Sync game data now', subtitleZh: '请求采集器刷新当前库存与段位', subtitleEn: 'Request collector refresh from Warframe', keywords: ['tongbu', 'refresh', 'sync', 'collector'] },
  { kind: 'action', id: 'open-notifications', zh: '打开通知中心', en: 'Open Notification Center', subtitleZh: '查看近期提示、错误记录与世界提醒', subtitleEn: 'Review recent toasts, errors, and world alerts', keywords: ['通知历史', 'tongzhi', 'xiaoxi', 'lishi', 'notification', 'toast', 'history', 'alert'] },
  { kind: 'action', id: 'open-arb-live', zh: '唤醒实时仲裁置顶小窗', en: 'Open Live Arbitration Window', subtitleZh: '打开或唤起置顶仲裁监控浮窗', subtitleEn: 'Launch or focus floating Arbitration monitor', keywords: ['zhongcai', 'live', 'floating', 'arbitration', 'xiaochuang'] },
  { kind: 'action', id: 'toggle-reduced-motion', zh: '切换「减少动效」模式', en: 'Toggle Reduce Motion', subtitleZh: '在全动效与轻量淡入模式间切换', subtitleEn: 'Switch between expressive and subtle motion', keywords: ['dongxiao', 'animation', 'motion', 'reduced'] },
  { kind: 'action', id: 'open-settings', zh: '打开应用设置', en: 'Open Settings', subtitleZh: '通用、覆盖层、通知、Ordis、主题与数据', subtitleEn: 'General, overlays, notifications, Ordis, themes, data', shortcut: 'Ctrl+,', keywords: ['shezhi', 'theme', 'zhuti', 'settings', 'zoom'] },
  { kind: 'action', id: 'open-shortcuts', zh: '查看键盘快捷键一览', en: 'Keyboard Shortcuts', subtitleZh: '浏览导航和弦键、历史前进后退与命令范围前缀', subtitleEn: 'View G chords, navigation history, and scope prefixes', shortcut: '?', keywords: ['kuaijiejian', 'shortcut', 'hotkey', 'keyboard', 'keybind'] },
  { kind: 'action', id: 'toggle-nav-rail', zh: '折叠 / 展开左侧导航栏', en: 'Toggle Left Navigation Rail', subtitleZh: '切换紧凑图标导航模式以释放主工作区宽度', subtitleEn: 'Switch compact icon rail to maximize main workspace', shortcut: 'Ctrl+B', keywords: ['daohang', 'sidebar', 'collapse', 'nav', 'rail', 'zhedie'] },
  { kind: 'action', id: 'toggle-world-rail', zh: '折叠 / 展开右侧世界事件栏', en: 'Toggle Right World Rail', subtitleZh: '收起或展开右侧世界计时/裂缝/买卖边栏', subtitleEn: 'Collapse or expand right timers/fissures/trade rail', shortcut: 'Ctrl+Shift+B', keywords: ['shijie', 'rail', 'sidebar', 'collapse', 'zhedie', 'world'] },
];

const CATEGORY_LABELS: Record<string, [string, string]> = {
  warframe: ['战甲', 'Warframe'],
  primary: ['主武器', 'Primary'],
  secondary: ['副武器', 'Secondary'],
  melee: ['近战武器', 'Melee'],
  amp: ['增幅器', 'Amp'],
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
  relic: ['遗物', 'Relic'],
};

const CATEGORY_PRIORITY: Record<string, number> = {
  warframe: 5,
  primary: 4,
  secondary: 4,
  melee: 4,
  amp: 4,
  archwing: 3,
  companion: 3,
  pet: 3,
  sentinel: 3,
  arcane: 2,
  mod: 2,
  relic: 2,
  component: 1,
  resource: 0,
};

function scoreCatalogItems(
  term: string,
  catalog: readonly PaletteCatalogItem[],
  maxItems: number,
): Extract<PaletteEntry, { kind: 'item' }>[] {
  const lower = term.toLowerCase();
  const scoredItems: { score: number; entry: Extract<PaletteEntry, { kind: 'item' }> }[] = [];

  for (const item of catalog) {
    if (!item.name && !item.zh) continue;
    if (term && !searchText(term, item.zh || '', item.name || '')) continue;
    const zhLower = (item.zh || '').toLowerCase();
    const enLower = (item.name || '').toLowerCase();
    let score = CATEGORY_PRIORITY[item.category] ?? 0;
    if (!term) {
      score += 10;
    } else if (zhLower === lower || enLower === lower) {
      score += 100;
    } else if (zhLower.startsWith(lower) || enLower.startsWith(lower)) {
      score += 45;
    } else if (zhLower.includes(lower) || enLower.includes(lower)) {
      score += 20;
    } else {
      score += 10;
    }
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
  return scoredItems.slice(0, maxItems).map((x) => x.entry);
}

const RECENT_PAGE_ID_ALIASES: Readonly<Record<string, string>> = {
  'page:rivens-unveiled': 'page:rivens',
  'page:analytics-personal': 'page:analytics',
  'page:arbitrations-schedule': 'page:arbitrations',
  'page:bounties-active': 'page:bounties',
};

export function resolveRecentAliasId(id: string): string {
  return RECENT_PAGE_ID_ALIASES[id] ?? id;
}

export function queryCommandPalette(
  query: string,
  catalog: readonly PaletteCatalogItem[],
  options: {
    statsTabEnabled?: boolean;
    maxItems?: number;
    recentIds?: readonly string[];
    trackers?: readonly PaletteTrackerItem[];
    customActions?: readonly Extract<PaletteEntry, { kind: 'action' }>[] ;
  } = {},
): PaletteEntry[] {
  const { scope, term } = parsePaletteQuery(query);
  const statsTabEnabled = options.statsTabEnabled ?? true;
  const maxItems = options.maxItems ?? 12;
  const recentIds = options.recentIds ?? [];
  const trackers = options.trackers ?? [];
  const allActions: readonly Extract<PaletteEntry, { kind: 'action' }>[] =
    options.customActions && options.customActions.length > 0
      ? [...options.customActions, ...PALETTE_ACTIONS]
      : PALETTE_ACTIONS;

  const allowedPages = PALETTE_PAGES.filter(
    (entry) => statsTabEnabled || entry.target.page !== 'overview',
  );

  // Scoped prefix modes
  if (scope === 'action') {
    return term
      ? allActions.filter((a) =>
          searchText(term, a.zh, a.en, a.subtitleZh, a.subtitleEn, ...a.keywords),
        )
      : [...allActions];
  }

  if (scope === 'setting') {
    return term
      ? PALETTE_SETTINGS.filter((s) =>
          searchText(term, s.zh, s.en, s.subtitleZh, s.subtitleEn, ...s.keywords),
        )
      : [...PALETTE_SETTINGS];
  }

  if (scope === 'item') {
    return scoreCatalogItems(term, catalog, Math.max(maxItems, 20));
  }

  if (scope === 'tracker') {
    const trackerEntries: Extract<PaletteEntry, { kind: 'tracker' }>[] = trackers
      .filter(
        (t) =>
          !term ||
          searchText(term, t.zh, t.en, t.subtitleZh, t.subtitleEn, ...(t.keywords ?? [])),
      )
      .slice(0, 16)
      .map((t) => ({
        kind: 'tracker',
        id: `tracker:${t.id}`,
        trackerKind: t.kind,
        zh: t.zh,
        en: t.en,
        subtitleZh: t.subtitleZh,
        subtitleEn: t.subtitleEn,
        target: t.target,
      }));
    const quickTrackerPages = allowedPages.filter(
      (p) =>
        ['page:market-orders', 'page:market-contracts', 'page:routine', 'page:bounties-subs', 'page:ordis'].includes(p.id) &&
        (!term || searchText(term, p.zh, p.en, p.subtitleZh, p.subtitleEn, ...p.keywords)),
    );
    return [...trackerEntries, ...quickTrackerPages];
  }

  // Default unscoped empty query
  if (!term) {
    const recentEntries: PaletteEntry[] = [];
    const seen = new Set<string>();
    if (recentIds.length > 0) {
      const pageMap = new Map<string, Extract<PaletteEntry, { kind: 'page' }>>(
        allowedPages.map((p) => [p.id, p]),
      );

      const settingMap = new Map<string, Extract<PaletteEntry, { kind: 'setting' }>>(
        PALETTE_SETTINGS.map((s) => [s.id, s]),
      );
      const actionMap = new Map<string, Extract<PaletteEntry, { kind: 'action' }>>(
        allActions.map((a) => [a.id, a]),
      );
      const trackerMap = new Map<string, PaletteTrackerItem>(
        trackers.map((t) => [`tracker:${t.id}`, t]),
      );
      const catalogMap = new Map<string, PaletteCatalogItem>(
        catalog.map((item) => [`item:${item.id}`, item]),
      );
      for (const rawId of recentIds) {
        const id = resolveRecentAliasId(rawId);
        if (seen.has(id) || recentEntries.length >= 6) continue;
        const page = pageMap.get(id);
        if (page) {
          seen.add(page.id);
          seen.add(rawId);
          recentEntries.push(page);
          continue;
        }
        const setting = settingMap.get(id);
        if (setting) {
          seen.add(id);
          recentEntries.push(setting);
          continue;
        }
        const action = actionMap.get(id);
        if (action) {
          seen.add(id);
          recentEntries.push(action);
          continue;
        }
        const tracker = trackerMap.get(id);
        if (tracker) {
          seen.add(id);
          recentEntries.push({
            kind: 'tracker',
            id,
            trackerKind: tracker.kind,
            zh: tracker.zh,
            en: tracker.en,
            subtitleZh: tracker.subtitleZh,
            subtitleEn: tracker.subtitleEn,
            target: tracker.target,
          });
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
    const restActions = allActions.filter((a) => !seen.has(a.id));
    const restPages = allowedPages.filter((p) => !seen.has(p.id)).slice(0, 8);
    return [...recentEntries, ...restActions, ...restPages];
  }

  // Default unscoped search across pages, settings, actions, trackers, items
  const matchedPages = allowedPages.filter((p) =>
    searchText(term, p.zh, p.en, p.subtitleZh, p.subtitleEn, ...p.keywords),
  );
  const matchedSettings = PALETTE_SETTINGS.filter((s) =>
    searchText(term, s.zh, s.en, s.subtitleZh, s.subtitleEn, ...s.keywords),
  );
  const matchedActions = allActions.filter((a) =>
    searchText(term, a.zh, a.en, a.subtitleZh, a.subtitleEn, ...a.keywords),
  );
  const matchedTrackers: Extract<PaletteEntry, { kind: 'tracker' }>[] = trackers
    .filter((t) =>
      searchText(term, t.zh, t.en, t.subtitleZh, t.subtitleEn, ...(t.keywords ?? [])),
    )
    .slice(0, 6)
    .map((t) => ({
      kind: 'tracker',
      id: `tracker:${t.id}`,
      trackerKind: t.kind,
      zh: t.zh,
      en: t.en,
      subtitleZh: t.subtitleZh,
      subtitleEn: t.subtitleEn,
      target: t.target,
    }));
  const matchedItems = scoreCatalogItems(term, catalog, maxItems);

  return [...matchedPages, ...matchedSettings, ...matchedActions, ...matchedTrackers, ...matchedItems];
}
