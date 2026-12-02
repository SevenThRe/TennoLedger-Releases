/**
 * Context-aware dynamic Starter Cards and zero-latency deterministic Follow-up Chips.
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import type { AssistantResultCard, AssistantToolRunRecord } from '../assistantConfigModel.ts';
import type { WorldStatus } from '../worldModel.ts';
import type { AssistantAmbientContext } from './promptModel.ts';

export type DynamicStarterIcon =
  | 'sparkles'
  | 'clock'
  | 'award'
  | 'flame'
  | 'list_checks'
  | 'store'
  | 'coins'
  | 'compass';

export type DynamicStarterCard = {
  id: string;
  icon: DynamicStarterIcon;
  tone: 'gold' | 'mint' | 'accent';
  title: string;
  caption: string;
  prompt: string;
  priority: number;
};

export type FollowUpChip = {
  id: string;
  label: string;
  prompt: string;
};

function nextSeededFloat(state: { value: number }): number {
  let t = (state.value += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffleWithSeed<T>(items: readonly T[], seed: number): T[] {
  const arr = [...items];
  const prng = { value: (Math.floor(seed) || 1) >>> 0 };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextSeededFloat(prng) * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function buildDynamicStarters(params: {
  ambient?: AssistantAmbientContext;
  world?: WorldStatus | null;
  en: boolean;
  nowMs?: number;
  count?: number;
  seed?: number;
}): DynamicStarterCard[] {
  const { ambient, world, en, nowMs = Date.now(), count = 3, seed } = params;
  const L = (zh: string, english: string) => (en ? english : zh);
  const candidates: DynamicStarterCard[] = [];

  const baroPresent = Boolean(
    world?.voidTraders?.some(trader => {
      const actMs = Number(trader.Activation?.$date?.$numberLong ?? 0);
      const expMs = Number(trader.Expiry?.$date?.$numberLong ?? 0);
      return Number.isFinite(actMs) && Number.isFinite(expMs) && actMs <= nowMs && expMs > nowMs;
    }),
  );

  if (ambient?.focusedItem) {
    const label = en
      ? ambient.focusedItem.name
      : ambient.focusedItem.zh || ambient.focusedItem.name;
    candidates.push({
      id: `focus:${ambient.focusedItem.id}`,
      icon: 'compass',
      tone: 'gold',
      title: L(`分析「${label}」`, `Analyze "${label}"`),
      caption: L('查看配方缺口、最优刷取路线、关联遗物与实时盘口', 'Inspect recipe gaps, best farm route, relics & live WM price'),
      prompt: L(
        `帮我全面分析「${label}」（itemId: ${ambient.focusedItem.id}）：我目前差哪些材料、最快怎么刷、值多少白金？`,
        `Analyze "${label}" (itemId: ${ambient.focusedItem.id}): what parts am I missing, fastest farm route, and current Platinum value?`,
      ),
      priority: 100,
    });
  }

  if (baroPresent) {
    candidates.push({
      id: 'baro-live',
      icon: 'coins',
      tone: 'gold',
      title: L('巴罗奸商必买性价比排行', "Baro Ki'Teer Best Value Picks"),
      caption: L('巴罗当前在场 · 按每百杜卡德白金收益与未精通优先排序', 'Baro is live now · Ranked by Plat/100 Ducats & unmastered'),
      prompt: L(
        '虚空商人巴罗现在带来了哪些货？结合我当前杜卡德余额和库存，按每百杜卡德白金性价比和未精通优先级推荐必买清单',
        "What did Baro Ki'Teer bring right now? Rank the best buys by Plat per 100 Ducats and my unowned/unmastered items.",
      ),
      priority: 95,
    });
  }

  const page = ambient?.page;
  const subView = ambient?.subView;

  if (page === 'market' || page === 'analytics') {
    candidates.push({
      id: 'wfm-undercut',
      icon: 'store',
      tone: 'gold',
      title: L('WM 卖单压价检测与调价方案', 'WM Undercut Check & Reprice Plan'),
      caption: L('核对在售卖单实时盘口，生成可逐项微调与确认的批量调价卡片', 'Check live WM sell orders for undercuts & build a reviewable plan'),
      prompt: L(
        '检查我被压价的 WM 卖单并生成调价方案',
        'Check my undercut Warframe.market sell orders and build a repricing plan.',
      ),
      priority: 92,
    });
    candidates.push({
      id: 'ledger-review',
      icon: 'coins',
      tone: 'mint',
      title: L('复盘近期交易盈亏与热卖品', 'Audit Trade P&L & Top Sellers'),
      caption: L('汇总白金收支净流与高周转盈利物品', 'Summarize Platinum revenue, expenses, net flow & top items'),
      prompt: L(
        '帮我复盘最近的交易账目：总收入、支出、净流是多少？哪些物品赚得最多？',
        'Review my recent trade ledger: revenue, expenses, net Platinum flow, and top profitable items.',
      ),
      priority: 82,
    });
  }

  if (page === 'rivens') {
    candidates.push({
      id: 'riven-audit',
      icon: 'sparkles',
      tone: 'gold',
      title: L('紫卡仓库品质评级与洗练建议', 'Riven Stash Quality & Roll Advice'),
      caption: L('结合武器倾向性与词条评级，筛选高价值紫卡与待洗目标', 'Rank owned Rivens by disposition, grade & reroll potential'),
      prompt: L(
        '帮我盘点仓库里的紫卡：按极品评级和武器倾向性列出最值钱的卡，并指出哪些值得继续投入赤毒洗练',
        'Audit my Riven stash: list top-graded high-disposition Rivens and advise which ones are worth rolling with Kuva.',
      ),
      priority: 92,
    });
  }

  if (page === 'resources' && subView === 'shards') {
    candidates.push({
      id: 'shards-audit',
      icon: 'sparkles',
      tone: 'accent',
      title: L('执刑官源力石库存与融合规划', 'Archon Shards & Fusion Audit'),
      caption: L('核对各色源力石、陶熔库存、冥碑与紫/绿/黄融合上限', 'Check Tauforged stock, Stela & Coalescent fusion capacities'),
      prompt: L(
        '帮我盘点执刑官源力石库存、冥碑数量、各类融合上限以及战甲当前的源力石装配情况',
        'Audit my Archon Shards, Stela balance, fusion capacities, and current Warframe shard installations.',
      ),
      priority: 92,
    });
  }

  if (page === 'resources' && subView === 'mining') {
    candidates.push({
      id: 'mining-plan',
      icon: 'compass',
      tone: 'mint',
      title: L('开放世界挖矿路线与缺蓝图', 'Open-World Mining Plan'),
      caption: L('汇总夜灵平野/奥布山谷/魔胎之境缺口矿物与未购精炼蓝图', 'Missing Cetus/Vallis/Deimos minerals & unowned refined blueprints'),
      prompt: L(
        '帮我规划开放世界挖矿路线：我现在最缺哪些矿石和宝石？有没有漏买的精炼蓝图？',
        'Plan my open-world mining route: which ores/gems am I missing and are any refined blueprints unowned?',
      ),
      priority: 90,
    });
  }

  if (page === 'planner') {
    candidates.push({
      id: 'mods-endo',
      icon: 'award',
      tone: 'accent',
      title: L('MOD 升级预算与重复分解 Endo', 'Mod Upgrade & Dissolve Endo Plan'),
      caption: L('计算满级核心 MOD 所需 Endo/星币与安全分解多余重复卡收益', 'Estimate upgrade Endo/Credits budget & safe duplicate dissolve yield'),
      prompt: L(
        '帮我看看我仓库里的重复 MOD 如果每张保留 1 张能分解多少 Endo？顺便评估高优先级 MOD 升级预算',
        'How much Endo can I get by dissolving duplicate Mods (keeping 1 of each), and what is my upgrade budget?',
      ),
      priority: 90,
    });
  }

  // Always-useful evergreen baseline starters
  candidates.push(
    {
      id: 'aya-resurgence',
      icon: 'sparkles',
      tone: 'gold',
      title: L('阿耶置换重生核桃', 'Aya → Resurgence Optimizer'),
      caption: L('4人光辉车 E[max] vs 直卖核桃 · 结合阿耶与光体库存', '4-man Radshare E[max] vs Direct Sell · Aya & Void Traces'),
      prompt: L(
        '仓库里的阿耶怎么换当期重生核桃收益最高？',
        'How should I spend my Aya on the current Prime Resurgence relics for maximum Platinum?',
      ),
      priority: page === 'relic' ? 94 : 75,
    },
    {
      id: 'daily',
      icon: 'clock',
      tone: 'mint',
      title: L('今日优先简报', "Today's Tactical Brief"),
      caption: L('平原周期 · 仲裁 · 虚空裂缝 · 每日声望', 'Open-world cycles · Arbitration · Fissures · Standing'),
      prompt: L(
        '今天优先刷什么？帮我看看平原周期、仲裁、裂缝和每日声望，并给出时间排序建议',
        'What should I prioritize today? Check cycles, Arbitration, Fissures, and daily standing.',
      ),
      priority: page === 'routine' || page === 'world' || page === 'arbitrations' || page === 'bounties' ? 92 : 70,
    },
    {
      id: 'mastery',
      icon: 'award',
      tone: 'gold',
      title: L('精通升段规划', 'Mastery Rank Plan'),
      caption: L('立即能水 · 遗物高概率 · 最低白金成本', 'Ready to level · High-odds relics · Cheapest XP/Plat'),
      prompt: L(
        '我现在怎么升精通段位最快？推荐立即能水、遗物高概率或最便宜的目标',
        'How can I level up my Mastery Rank fastest right now? Show ready, relic, and cheapest picks.',
      ),
      priority: page === 'mastery' ? 94 : 65,
    },
    {
      id: 'relic',
      icon: 'flame',
      tone: 'accent',
      title: L('遗物开核与估值', 'Relic & Value Audit'),
      caption: L('库存最优白金 / 杜卡德期望与齐套可售 Prime', 'Best owned relics by Plat/Ducats & complete sets'),
      prompt: L(
        '我库存里开哪些遗物最赚白金或杜卡德？顺便帮我盘点下有哪些齐套 Prime 套装可卖',
        'Which owned Void Relics should I crack for Plat/Ducats, and what complete Prime sets can I sell?',
      ),
      priority: page === 'relic' || page === 'inventory' ? 88 : 60,
    },
    {
      id: 'todo-eidolon',
      icon: 'list_checks',
      tone: 'mint',
      title: L('三傻夜晚提醒目标', 'Eidolon Night Tracker'),
      caption: L('写入战术清单 · 地球夜晚自动置顶并弹窗提醒', 'Add to TodoList with Cetus Night auto-alert'),
      prompt: L(
        '帮我建个今日打 10 次三傻的夜晚提醒目标，并看看现在距夜灵平野夜晚还有多久',
        'Create a Todo goal for 10 Eidolon hunts today with a Cetus Night trigger alert, and check when Night starts.',
      ),
      priority: 55,
    },
    {
      id: 'wfm-undercut-fallback',
      icon: 'store',
      tone: 'gold',
      title: L('WM 卖单压价检测与调价方案', 'WM Undercut Check & Reprice Plan'),
      caption: L('核对我的 Warframe.market 在售卖单实时盘口，生成可逐项微调与确认的批量调价卡片', 'Check live Warframe.market sell orders for undercuts & draft a repricing plan'),
      prompt: L(
        '检查我被压价的 WM 卖单并生成调价方案',
        'Check my undercut Warframe.market sell orders and build a repricing plan.',
      ),
      priority: 50,
    },
  );

  // Deduplicate by prompt, sorted by priority descending.
  const seenPrompts = new Set<string>();
  const unique: DynamicStarterCard[] = [];
  for (const card of [...candidates].sort((a, b) => b.priority - a.priority)) {
    if (seenPrompts.has(card.prompt)) continue;
    seenPrompts.add(card.prompt);
    unique.push(card);
  }

  const limit = Math.max(1, Math.min(count, unique.length));
  if (seed === undefined || !Number.isFinite(seed)) {
    return unique.slice(0, limit);
  }

  // Pin at most 1 urgent contextual card (focused item or live Baro) and randomly sample the rest.
  const hasUrgentLead = unique.length > 0 && unique[0].priority >= 95;
  if (hasUrgentLead && limit > 1) {
    const rest = shuffleWithSeed(unique.slice(1), seed);
    return [unique[0], ...rest.slice(0, limit - 1)];
  }
  return shuffleWithSeed(unique, seed).slice(0, limit);
}

/**
 * Deterministically derives 2-3 high-value next-step chips from actual tool runs & cards
 * (zero extra LLM cost, zero latency, zero hallucination).
 */
export function buildFollowUpChips(
  toolRuns: readonly AssistantToolRunRecord[],
  cards: readonly AssistantResultCard[],
  en: boolean,
): FollowUpChip[] {
  const L = (zh: string, english: string) => (en ? english : zh);
  const chips: FollowUpChip[] = [];
  const seen = new Set<string>();

  const pushChip = (id: string, label: string, prompt: string) => {
    if (seen.has(id) || chips.length >= 3) return;
    seen.add(id);
    chips.push({ id, label, prompt });
  };

  for (const card of cards) {
    if (card.kind === 'aya_exchange' && card.topPicks.length > 0) {
      const top = card.topPicks[0];
      pushChip(
        `aya-book:${top.relicBase}`,
        L(`查 ${top.relicBase} 实时盘口`, `Check ${top.relicBase} live book`),
        L(
          `帮我查一下 ${top.relicBase} 核桃以及它稀有金件在 Warframe.market 上的实时盘口价`,
          `Check the live Warframe.market order book for ${top.relicBase} and its rare drop.`,
        ),
      );
    } else if (card.kind === 'item_inspect') {
      const display = en ? card.name : card.zh || card.name;
      if (!card.favorite) {
        pushChip(
          `fav:${card.itemId}`,
          L(`收藏「${display}」`, `Favorite "${display}"`),
          L(`把「${display}」加入我的追踪收藏`, `Add "${display}" to my tracked favorites.`),
        );
      }
      pushChip(
        `farm:${card.itemId}`,
        L(`规划「${display}」刷图路线`, `Plan farm route for "${display}"`),
        L(
          `帮我规划「${display}」（${card.itemId}）缺口材料的最优刷图路线`,
          `Plan the optimal farming route for missing materials of "${display}" (${card.itemId}).`,
        ),
      );
    } else if (card.kind === 'market_book') {
      const display = en ? card.nameEn : card.nameZh || card.nameEn;
      if (card.owned !== null && card.owned > 0 && card.suggestedCompetitiveSell !== null) {
        pushChip(
          `list:${card.slug}`,
          L(`按 ${card.suggestedCompetitiveSell}p 生成卖单`, `Draft sell order @ ${card.suggestedCompetitiveSell}p`),
          L(
            `帮我为「${display}」（slug: ${card.slug}）生成一张 ${card.suggestedCompetitiveSell}p 的 WM 卖单审核方案（数量 1）`,
            `Draft a Warframe.market sell order plan for "${display}" (slug: ${card.slug}) at ${card.suggestedCompetitiveSell}p (qty 1).`,
          ),
        );
      }
    } else if (card.kind === 'valuation_summary' && card.completeSetsCount > 0) {
      pushChip(
        'val-reprice',
        L('查我当前 WM 压价卖单', 'Check my undercut WM orders'),
        L(
          '顺便检查下我现在 Warframe.market 上有没有被压价的卖单，如果有就生成调价方案',
          'Check if any of my active Warframe.market sell orders are undercut and draft a repricing plan.',
        ),
      );
    } else if (card.kind === 'build_loadout') {
      const equipName = en
        ? card.loadout.equipment.name
        : card.loadout.equipment.zh || card.loadout.equipment.name;
      if (card.loadout.summary.missingTradableCount > 0) {
        const missingNames = card.loadout.slots
          .filter(s => s.status === 'missing_tradable')
          .map(s => (en ? s.name : s.zh || s.name))
          .slice(0, 6)
          .join('、');
        pushChip(
          `loadout-buy:${card.id}`,
          L(
            `一键查缺卡最低价 (${card.loadout.summary.missingTradableCount}张)`,
            `Live WFM quotes (${card.loadout.summary.missingTradableCount} missing)`,
          ),
          L(
            `帮我查询刚才「${equipName}」配卡中缺失的可交易卡片（${missingNames}）在 Warframe.market 上的游戏内最低价卖家并生成采购队列`,
            `Fetch live lowest Warframe.market in-game sellers for the missing tradable cards in the "${equipName}" build (${missingNames}) and prepare a purchase queue.`,
          ),
        );
      }
      if (card.loadout.summary.missingUntradableCount > 0) {
        pushChip(
          `loadout-farm:${card.id}`,
          L('规划不可交易缺卡刷取路线', 'Plan farm route for untradable mods'),
          L(
            `帮我查询刚才「${equipName}」配卡中不可交易缺卡的获取途径和刷图建议`,
            `Show how to farm the untradable missing mods in the "${equipName}" build.`,
          ),
        );
      }
    } else if (card.kind === 'web_search' && card.results.length > 0) {
      pushChip(
        `ws-loadout:${card.id}`,
        L('整理成可视化配卡卡片', 'Turn into visual loadout card'),
        L(
          '如果上面检索结果包含完整 MOD 列表，请直接调用配卡工具整理成可视化配卡并比对我的库存；如果不完整请告诉我需要我贴哪些内容',
          'If the search results above contain a complete Mod list, render a visual loadout card reconciled with my inventory; otherwise let me know what to paste.',
        ),
      );
    }
  }

  for (const run of toolRuns) {
    if (!run.result?.ok) continue;
    if (run.result.tool === 'market_read' && run.result.data.kind === 'my_orders') {
      const undercutCount = run.result.data.result.analysis?.undercutCount ?? 0;
      if (undercutCount > 0) {
        pushChip(
          'reprice-undercuts',
          L(`一键生成 ${undercutCount} 单调价方案`, `Draft reprice plan (${undercutCount})`),
          L(
            '把刚才检测到的被压价卖单统一按低于当前游戏内最低卖价 1p 生成可审核调价方案',
            'Draft a reviewable repricing plan setting each undercut sell order to 1p below the live lowest in-game sell.',
          ),
        );
      }
    } else if (run.result.tool === 'query_data' && run.result.data.dataset === 'world') {
      pushChip(
        'world-add-todo',
        L('把今日高优目标写入待办', 'Add top priority to Todo'),
        L(
          '把刚才今日简报里最高优先级的一项目标添加到我的战术待办清单并配置合适提醒触发器',
          'Add the highest-priority item from that daily brief to my Tactical TodoList with an appropriate trigger.',
        ),
      );
    } else if (run.result.tool === 'run_planner' && run.result.data.domain === 'mastery') {
      pushChip(
        'mastery-fav',
        L('收藏前 3 个推荐升段目标', 'Favorite top 3 Mastery picks'),
        L(
          '把刚才推荐的前 3 个最值得优先制作的精通目标加入收藏，并规划它们的刷图路线',
          'Add the top 3 recommended Mastery targets to my favorites and plan their farming route.',
        ),
      );
    }
  }

  return chips;
}
