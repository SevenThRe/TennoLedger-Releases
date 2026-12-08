/**
 * Pure domain zero-cost local direct mode for Ordis (ARCH001 pure model).
 * Allows users with no LLM API key configured to query inventory, live Warframe.Market books,
 * valuations, mastery plans, relics, Aya exchange, world cycles, Baro, farming routes, todos,
 * wiki links, and app navigation directly via TennoLedger's local tools and native result cards.
 */
import {
  extractAssistantCardsFromToolResults,
  type AssistantResultCard,
  type AssistantToolRunRecord,
} from '../assistantConfigModel.ts';
import {
  executeAssistantTool,
  type AssistantAppPage,
  type AssistantContext,
  type AssistantToolHooks,
  type AssistantToolName,
} from '../assistantModel.ts';
import type { AssistantPersona } from './promptModel.ts';
import type { DynamicStarterIcon, FollowUpChip } from './suggestionsModel.ts';
import type { OrdisMood } from '../ordisModel.ts';
import type { WikiLanguage } from '../wiki.ts';

export type LocalDirectIntentKind =
  | 'greeting'
  | 'help'
  | 'vision_unavailable'
  | 'navigate'
  | 'todo_list'
  | 'todo_add'
  | 'todo_complete'
  | 'market_my_orders'
  | 'market_book'
  | 'valuation'
  | 'mastery'
  | 'aya_exchange'
  | 'relics'
  | 'farming'
  | 'baro'
  | 'world_daily'
  | 'mods_endo'
  | 'mining'
  | 'rivens'
  | 'shards'
  | 'foundry'
  | 'wiki'
  | 'item_lookup'
  | 'llm_needed';

export type LocalDirectToolCall = {
  tool: AssistantToolName;
  args: Record<string, unknown>;
  labelZh: string;
  labelEn: string;
};

export type LocalDirectPlan = {
  kind: LocalDirectIntentKind;
  query?: string;
  targetPage?: AssistantAppPage;
  era?: 'Lith' | 'Meso' | 'Neo' | 'Axi' | 'Requiem';
  calls: LocalDirectToolCall[];
};

const GREETING_RE =
  /^(?:你好|您好|嗨|哈喽|早安|早上好|晚上好|在吗|在么|奥迪斯|hi|hello|hey|ordis|yo|gm|good\s+(?:morning|afternoon|evening))[\s!！?？~～,.，。]*$/i;

const HELP_RE =
  /^(?:\/help|help|帮助|功能|指令|你能干嘛|你能做什么|本地模式|怎么用|菜单|commands?|what\s+can\s+you\s+do)[\s!！?？?]*$/i;

const NAV_PREFIX_RE =
  /^(?:打开|前往|切到|切换到|跳转到|进入|去|看下|看看|open|go\s+to|switch\s+to|navigate\s+to|show\s+me)\s*/i;

const NAV_PAGE_RULES: readonly { page: AssistantAppPage; pattern: RegExp }[] = [
  { page: 'settings', pattern: /(?:设置|配置|settings?)/i },
  { page: 'market', pattern: /(?:市场|行情|交易市场|盘口|wfm|warframe\.?market|market)/i },
  { page: 'analytics', pattern: /(?:交易记录|账本|买卖记录|统计|资产走势|收益走势|trading|trades?|ledger|stats|analytics)/i },
  { page: 'foundry', pattern: /(?:铸造厂|铸造|锻造|foundry)/i },
  { page: 'inventory', pattern: /(?:库存|仓库|背包|内融|重复\s*mod|inventory|endo)/i },
  { page: 'mastery', pattern: /(?:段位|精通|mastery)/i },
  { page: 'relic', pattern: /(?:遗物|核桃|relics?)/i },
  { page: 'arbitrations', pattern: /(?:仲裁|arbitrations?)/i },
  { page: 'bounties', pattern: /(?:赏金|平原任务|bounties?)/i },
  { page: 'rivens', pattern: /(?:紫卡|裂罅|riven)/i },
  { page: 'world', pattern: /(?:世界|周期|平原|裂缝|裂隙|巴罗|奸商|world|baro|fissures?)/i },
  { page: 'routine', pattern: /(?:待办|清单|日程|日常|todos?|routine)/i },
  { page: 'overview', pattern: /(?:总览|首页|概览|overview|home)/i },
  { page: 'planner', pattern: /(?:配卡器|配卡模拟|构筑|刷图|刷取路线|掉落路线|源力石|执刑官|loadout|planner|farm(?:ing)?\s*routes?|shards?|archon)/i },
  { page: 'resources', pattern: /(?:资源|材料|挖矿|resources?|mining)/i },
  { page: 'help', pattern: /(?:帮助|文档|说明|help)/i },
];

function extractRelicEra(text: string): 'Lith' | 'Meso' | 'Neo' | 'Axi' | 'Requiem' | undefined {
  if (/古纪|\blith\b/i.test(text)) return 'Lith';
  if (/前纪|\bmeso\b/i.test(text)) return 'Meso';
  if (/中纪|\bneo\b/i.test(text)) return 'Neo';
  if (/后纪|\baxi\b/i.test(text)) return 'Axi';
  if (/安魂|\brequiem\b/i.test(text)) return 'Requiem';
  return undefined;
}

function cleanQuerySubject(raw: string, stripPatterns: readonly RegExp[]): string {
  let out = raw.trim();
  for (const re of stripPatterns) {
    out = out.replace(re, ' ');
  }
  return out
    .replace(/[？?！!。，,、:："'`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isPureNavigationIntent(text: string): AssistantAppPage | null {
  if (!NAV_PREFIX_RE.test(text)) return null;
  const rest = text.replace(NAV_PREFIX_RE, '').trim();
  if (!rest || rest.length > 24) return null;
  if (/(?:价格|多少钱|多少白金|行情怎么|估值|压价|怎么刷|换什么|wiki|百科)/i.test(rest)) {
    return null;
  }
  for (const rule of NAV_PAGE_RULES) {
    if (rule.pattern.test(rest)) {
      return rule.page;
    }
  }
  return null;
}

export function planLocalDirectIntent(
  rawPrompt: string,
  lang: WikiLanguage,
  hasImages = false,
): LocalDirectPlan {
  const prompt = rawPrompt.trim();
  if (hasImages) {
    return { kind: 'vision_unavailable', calls: [] };
  }
  if (!prompt || GREETING_RE.test(prompt)) {
    return { kind: 'greeting', calls: [] };
  }
  if (HELP_RE.test(prompt)) {
    return { kind: 'help', calls: [] };
  }

  // 1. Explicit page navigation
  const navPage = isPureNavigationIntent(prompt);
  if (navPage) {
    return {
      kind: 'navigate',
      targetPage: navPage,
      calls: [
        {
          tool: 'app_action',
          args: { kind: 'navigate', page: navPage, lang },
          labelZh: '切换应用页面',
          labelEn: 'Navigating page',
        },
      ],
    };
  }

  // 2. Todo management (add / complete / list)
  const addTodoMatch =
    /^(?:添加|新增|新建|创建|记一下|记个|加个)\s*(?:待办|提醒|任务)?\s*[:：]?\s*(.+)$/i.exec(prompt) ||
    /^(?:add|create|new)\s+(?:todo|task|reminder)\s*[:：]?\s*(.+)$/i.exec(prompt);
  if (addTodoMatch && /(?:待办|提醒|任务|todo|task|reminder)/i.test(prompt)) {
    const title = addTodoMatch[1].trim().replace(/^[「【"']|[」】"']$/g, '').trim();
    if (title) {
      return {
        kind: 'todo_add',
        query: title,
        calls: [
          {
            tool: 'app_action',
            args: { kind: 'todo', action: 'add', title, lang },
            labelZh: '添加待办任务',
            labelEn: 'Adding todo item',
          },
        ],
      };
    }
  }

  const completeTodoMatch =
    /^(?:完成|勾选|划掉|标记完成)\s*(?:待办|任务)?\s*[:：]?\s*(.+)$/i.exec(prompt) ||
    /^(?:complete|finish|done|check\s+off)\s+(?:todo|task)\s*[:：]?\s*(.+)$/i.exec(prompt);
  if (completeTodoMatch && /(?:待办|任务|todo|task)/i.test(prompt)) {
    const title = completeTodoMatch[1].trim();
    if (title) {
      return {
        kind: 'todo_complete',
        query: title,
        calls: [
          {
            tool: 'app_action',
            args: { kind: 'todo', action: 'complete', title, lang },
            labelZh: '更新待办状态',
            labelEn: 'Completing todo item',
          },
        ],
      };
    }
  }

  if (/(?:待办|任务清单|todo\s*list|my\s+todos?|今日待办|未完成任务)/i.test(prompt)) {
    return {
      kind: 'todo_list',
      calls: [
        {
          tool: 'app_action',
          args: { kind: 'todo', action: 'list', lang },
          labelZh: '读取待办清单',
          labelEn: 'Reading todo list',
        },
      ],
    };
  }

  // 3. Explicit Wiki lookup
  if (/^(?:\/wiki\b|wiki\b|百科|查百科|查词条)/i.test(prompt) || /(?:wiki|百科)\s*(?:链接|词条|页面)?$/i.test(prompt)) {
    const subject = cleanQuerySubject(prompt, [
      /^\/wiki\b/i,
      /\bwiki\b/gi,
      /(?:查一下|查下|帮我查|搜索|打开|百科|词条|链接|页面|的)/g,
    ]);
    if (subject) {
      return {
        kind: 'wiki',
        query: subject,
        calls: [
          {
            tool: 'resolve_wiki',
            args: { query: subject, lang },
            labelZh: '检索官方 Wiki',
            labelEn: 'Resolving Warframe Wiki',
          },
        ],
      };
    }
  }

  // 4. My WFM orders / undercut check
  if (/(?:我的挂单|我的订单|查挂单|查压价|有没有被压价|被压价|my\s+orders?|undercut)/i.test(prompt)) {
    return {
      kind: 'market_my_orders',
      calls: [
        {
          tool: 'market_read',
          args: { kind: 'my_orders', lang },
          labelZh: '检查 WM 挂单与压价',
          labelEn: 'Checking WFM orders',
        },
      ],
    };
  }

  // 5. Inventory / Set valuation
  if (/(?:库存估值|资产估值|仓库值多少|能卖多少白金|库存值多少|查估值|重复套装|inventory\s+value|valuation|worth\s+selling)/i.test(prompt)) {
    return {
      kind: 'valuation',
      calls: [
        {
          tool: 'run_planner',
          args: { domain: 'inventory_value', lang },
          labelZh: '核算库存与套装估值',
          labelEn: 'Calculating inventory valuation',
        },
      ],
    };
  }

  // 6. Mastery plan
  if (/(?:段位|升段|水什么|水经验|精通进度|差多少经验|mastery\s*(?:rank|plan|progress)?|what\s+to\s+master)/i.test(prompt)) {
    return {
      kind: 'mastery',
      calls: [
        {
          tool: 'run_planner',
          args: { domain: 'mastery', lang },
          labelZh: '分析段位与升段路径',
          labelEn: 'Planning mastery rank',
        },
      ],
    };
  }

  // 7. Aya exchange
  if (/(?:阿耶|瓦奇娅|Prime\s*重生|\baya\b|varzia|resurgence)/i.test(prompt)) {
    return {
      kind: 'aya_exchange',
      calls: [
        {
          tool: 'run_planner',
          args: { domain: 'aya_exchange', lang },
          labelZh: '测算阿耶兑换收益',
          labelEn: 'Calculating Aya exchange EV',
        },
      ],
    };
  }

  // 8. Baro Ki'Teer & Ducat value
  if (/(?:巴罗|奸商|虚空商人|杜卡德|\bbaro\b|\bducats?\b)/i.test(prompt)) {
    return {
      kind: 'baro',
      calls: [
        {
          tool: 'query_data',
          args: { dataset: 'baro', lang },
          labelZh: '读取虚空商人清单',
          labelEn: 'Reading Baro inventory',
        },
        {
          tool: 'run_planner',
          args: { domain: 'baro_value', lang, limit: 8 },
          labelZh: '计算杜卡德换算推荐',
          labelEn: 'Calculating Ducat value picks',
        },
      ],
    };
  }

  // 9. Relics advisor
  if (/(?:开什么核桃|核桃推荐|开遗物|遗物推荐|遗物收益|砸核桃|relics?\s*(?:plan|advisor|value|crack)?|best\s+relics?)/i.test(prompt)) {
    const era = extractRelicEra(prompt);
    return {
      kind: 'relics',
      era,
      calls: [
        {
          tool: 'run_planner',
          args: {
            domain: 'relics',
            ownedOnly: true,
            ...(era ? { era } : {}),
            lang,
            limit: 8,
          },
          labelZh: '测算高收益遗物',
          labelEn: 'Analyzing relic EV',
        },
      ],
    };
  }

  // 10. Mods & Endo helper
  if (/(?:重复\s*mod|分解\s*mod|内融核心|换内融|endo\s*(?:plan|helper|value)?|duplicate\s+mods?)/i.test(prompt)) {
    return {
      kind: 'mods_endo',
      calls: [
        {
          tool: 'run_planner',
          args: { domain: 'mods_endo', lang, limit: 10 },
          labelZh: '测算重复 MOD 内融收益',
          labelEn: 'Calculating duplicate Mod Endo',
        },
      ],
    };
  }

  // 11. Mining / resources
  if (/(?:挖矿|矿石规划|去哪挖矿|mining\s*(?:plan|route)?)/i.test(prompt)) {
    return {
      kind: 'mining',
      calls: [
        {
          tool: 'run_planner',
          args: { domain: 'mining', lang },
          labelZh: '规划矿石采集路线',
          labelEn: 'Planning mining targets',
        },
      ],
    };
  }

  // 12. Farming routes
  if (/(?:刷图路线|怎么刷|去哪刷|掉落路线|收藏目标刷|farm(?:ing)?\s*(?:route|plan|where)?|where\s+to\s+farm)/i.test(prompt)) {
    const subject = cleanQuerySubject(prompt, [
      /(?:帮我查|帮我看看|查一下|请问|刷图路线|怎么刷|去哪刷|哪里刷|在哪里刷|掉落路线|收藏目标|的)/g,
      /\b(?:how\s+to\s+farm|where\s+to\s+farm|farm(?:ing)?\s*(?:route|plan)?|for|the)\b/gi,
    ]);
    return {
      kind: 'farming',
      ...(subject ? { query: subject } : {}),
      calls: subject
        ? [
            {
              tool: 'query_data',
              args: { dataset: 'inventory', queries: [subject], detail: true, limit: 3, lang },
              labelZh: '匹配目标物品',
              labelEn: 'Matching target item',
            },
            {
              tool: 'run_planner',
              args: { domain: 'farming', targetQuery: subject, useFavoritesIfEmpty: true, lang },
              labelZh: '规划刷图路线',
              labelEn: 'Planning farming routes',
            },
          ]
        : [
            {
              tool: 'run_planner',
              args: { domain: 'farming', useFavoritesIfEmpty: true, lang },
              labelZh: '规划收藏目标刷图路线',
              labelEn: 'Planning favorite farming routes',
            },
          ],
    };
  }

  // 13. World cycles / Daily priorities / Bounties / Fissures / Arbitration
  if (
    /(?:世界周期|平原时间|希图斯|夜灵平原|奥布山谷|魔胎之境|白天还是黑夜|今天做什么|今日日常|今日优先|日常优先|突击|裂缝|裂隙|赏金|仲裁|无尽回廊|双衍王境|world\s*(?:cycle|status)|cetus|vallis|cambion|daily\s*priorit|what\s+to\s+do\s+today|fissures?|arbitration|circuit)/i.test(
      prompt,
    )
  ) {
    return {
      kind: 'world_daily',
      calls: [
        {
          tool: 'query_data',
          args: { dataset: 'world', lang },
          labelZh: '读取实时世界状态与周期',
          labelEn: 'Reading live world cycles',
        },
      ],
    };
  }

  // 14. Rivens / Archon shards / Foundry
  if (/(?:我的紫卡|紫卡库存|裂罅库存|有多少紫卡|my\s+rivens?|riven\s+stash)/i.test(prompt)) {
    return {
      kind: 'rivens',
      calls: [
        {
          tool: 'query_data',
          args: { dataset: 'rivens', limit: 12, lang },
          labelZh: '读取紫卡库存',
          labelEn: 'Reading Riven stash',
        },
      ],
    };
  }

  if (/(?:源力石|执刑官碎片|archon\s+shards?)/i.test(prompt)) {
    return {
      kind: 'shards',
      calls: [
        {
          tool: 'query_data',
          args: { dataset: 'shards', lang },
          labelZh: '读取源力石库存',
          labelEn: 'Reading Archon Shards',
        },
      ],
    };
  }

  if (/(?:铸造厂|正在造什么|锻造进度|在造什么|foundry\s*(?:status|pending)?|what.*crafting)/i.test(prompt)) {
    return {
      kind: 'foundry',
      calls: [
        {
          tool: 'query_data',
          args: { dataset: 'foundry', limit: 12, lang },
          labelZh: '读取铸造厂队列',
          labelEn: 'Reading Foundry queue',
        },
      ],
    };
  }

  // 15. Market price lookup for a specific item
  const priceIntent =
    /(?:^\/price\b|价格|多少钱|多少白金|卖多少|买多少|行情|盘口|报价|\bprice\b|\bplat(?:inum)?\b|\bwfm\b|how\s+much)/i.test(
      prompt,
    );
  if (priceIntent) {
    const subject = cleanQuerySubject(prompt, [
      /^\/price\b/i,
      /^(?:请问|帮我|帮忙)?\s*(?:查一下|查下|查|看看|看下|问一下|搜一下|搜)\s*/,
      /(?:帮我查一下|帮我查下|帮我查|查一下|查下|看看|问一下|请问|现在|目前|实时|市场|行情|盘口|价格|报价|多少钱|多少白金|能卖多少|卖多少|买多少|值多少|一套|整套|的)/g,
      /\b(?:check|price|of|for|how\s+much|is|worth|wfm|market|book|plat|platinum|live)\b/gi,
    ]);
    if (subject.length >= 2) {
      return {
        kind: 'market_book',
        query: subject,
        calls: [
          {
            tool: 'market_read',
            args: { kind: 'book', query: subject, lang },
            labelZh: `查询 ${subject} 实时盘口`,
            labelEn: `Checking live WFM book for ${subject}`,
          },
          {
            tool: 'query_data',
            args: { dataset: 'inventory', queries: [subject], detail: true, limit: 2, lang },
            labelZh: `核对 ${subject} 库存`,
            labelEn: `Checking inventory for ${subject}`,
          },
        ],
      };
    }
  }

  // 16. Freeform item lookup (short item name or "查 XXX" / "我有 XXX 吗")
  const looksComplexLlmTask =
    prompt.length > 48 ||
    /(?:配卡|构筑|怎么配|推荐配|对比.*紫卡|洗卡|留哪|为什么|怎么打|攻略|机制|聊天|讲个笑话|写个|总结|build\s+for|mod\s+config|compare\s+riven|why\s+|explain\s+)/i.test(
      prompt,
    );
  if (!looksComplexLlmTask) {
    const subject = cleanQuerySubject(prompt, [
      /^(?:我有多少|我有没有|我有|查一下|查下|查|看看|看下|搜一下|搜|找一下|找|查询)/,
      /(?:库存|数量|详情|信息|吗|呢|么)$/,
      /^(?:check|inspect|lookup|find|search|do\s+i\s+(?:have|own))\s+/i,
    ]);
    if (subject.length >= 2 && subject.length <= 36) {
      return {
        kind: 'item_lookup',
        query: subject,
        calls: [
          {
            tool: 'query_data',
            args: { dataset: 'inventory', queries: [subject], detail: true, limit: 3, lang },
            labelZh: `检索本地图鉴与库存：${subject}`,
            labelEn: `Inspecting catalog & inventory: ${subject}`,
          },
        ],
      };
    }
  }

  return { kind: 'llm_needed', query: prompt, calls: [] };
}

export function getLocalDirectStarterPrompts(lang: WikiLanguage): readonly {
  id: string;
  title: string;
  caption: string;
  prompt: string;
  icon: DynamicStarterIcon;
}[] {
  if (lang === 'en') {
    return [
      {
        id: 'local-world',
        title: 'World Cycles & Daily',
        caption: 'Live Cetus / Vallis / Cambion cycles, Sortie, Arbitration & Baro (0 cost)',
        prompt: 'Check live world cycles and daily status',
        icon: 'compass',
      },
      {
        id: 'local-valuation',
        title: 'Inventory Valuation',
        caption: 'Calculate Prime sets & duplicate Platinum value locally',
        prompt: 'Check my inventory valuation',
        icon: 'coins',
      },
      {
        id: 'local-mastery',
        title: 'Mastery Rank Plan',
        caption: 'See remaining Mastery XP and easiest items to level next',
        prompt: 'Check my mastery progress',
        icon: 'award',
      },
      {
        id: 'local-aya',
        title: 'Aya Exchange EV',
        caption: 'Rank current Prime Resurgence relics by Platinum per Aya',
        prompt: 'Best Aya exchange relics right now',
        icon: 'sparkles',
      },
      {
        id: 'local-relics',
        title: 'Best Relics to Crack',
        caption: 'Rank your owned Void Relics by expected Platinum / Ducats',
        prompt: 'Best relics to crack from my inventory',
        icon: 'flame',
      },
      {
        id: 'local-todos',
        title: 'My Todo List',
        caption: 'Inspect and manage your Warframe checklist locally',
        prompt: 'Show my todo list',
        icon: 'list_checks',
      },
    ];
  }
  return [
    {
      id: 'local-world',
      title: '世界周期与日常',
      caption: '0 元直查平原昼夜、突击、仲裁与当前世界状态',
      prompt: '查一下现在世界周期和平原时间',
      icon: 'compass',
    },
    {
      id: 'local-valuation',
      title: '库存资产估值',
      caption: '本地秒算仓库整套 Prime 与重复散件白金估值',
      prompt: '查一下我库存值多少白金',
      icon: 'coins',
    },
    {
      id: 'local-mastery',
      title: '段位升段规划',
      caption: '本地分析升段缺口与最容易补齐的精通装备',
      prompt: '查一下我的段位进度和升段推荐',
      icon: 'award',
    },
    {
      id: 'local-aya',
      title: '阿耶兑换收益',
      caption: '本地测算当前 Prime 重生瓦奇娅最赚遗物',
      prompt: '阿耶换什么遗物最赚',
      icon: 'sparkles',
    },
    {
      id: 'local-relics',
      title: '高收益核桃推荐',
      caption: '按白金与杜卡德期望排序你持有的遗物',
      prompt: '帮我推荐现在开什么核桃最赚',
      icon: 'flame',
    },
    {
      id: 'local-todos',
      title: '查看待办清单',
      caption: '本地直连管理日常/周常刷图待办',
      prompt: '查看我的待办清单',
      icon: 'list_checks',
    },
  ];
}

function defaultLocalFollowUps(lang: WikiLanguage): FollowUpChip[] {
  if (lang === 'en') {
    return [
      { id: 'local-fu-world', label: 'World Cycles', prompt: 'Check live world cycles' },
      { id: 'local-fu-valuation', label: 'Inventory Value', prompt: 'Check my inventory valuation' },
      { id: 'local-fu-mastery', label: 'Mastery Plan', prompt: 'Check my mastery progress' },
      { id: 'local-fu-aya', label: 'Aya Exchange', prompt: 'Best Aya exchange relics right now' },
    ];
  }
  return [
    { id: 'local-fu-world', label: '查世界周期', prompt: '查一下现在世界周期和平原时间' },
    { id: 'local-fu-valuation', label: '算库存估值', prompt: '查一下我库存值多少白金' },
    { id: 'local-fu-mastery', label: '段位规划', prompt: '查一下我的段位进度' },
    { id: 'local-fu-aya', label: '阿耶兑换', prompt: '阿耶换什么遗物最赚' },
  ];
}

function summarizeWorldData(data: unknown, lang: WikiLanguage): string {
  const rec = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const world = (rec.world && typeof rec.world === 'object' ? rec.world : rec) as Record<string, unknown>;
  const cycles = Array.isArray(world.cycles)
    ? (world.cycles as Array<Record<string, unknown>>)
    : [];
  const lines: string[] = [];
  if (cycles.length > 0) {
    lines.push(lang === 'en' ? '**Live World Cycles**' : '**当前世界周期**');
    for (const c of cycles.slice(0, 6)) {
      const name = String(c.label ?? c.name ?? c.id ?? '').trim();
      const state = String(c.stateLabel ?? c.state ?? '').trim();
      const left = String(c.timeLeft ?? c.remaining ?? '').trim();
      if (name) {
        lines.push(`- ${name}：${state || '—'}${left ? `（${left}）` : ''}`);
      }
    }
  }
  const baro = world.voidTrader as Record<string, unknown> | undefined;
  if (baro && typeof baro === 'object') {
    const active = Boolean(baro.active);
    const loc = String(baro.location ?? '').trim();
    const eta = String(baro.timeLeft ?? baro.startsIn ?? baro.endsIn ?? '').trim();
    lines.push(
      lang === 'en'
        ? `- Baro Ki'Teer: ${active ? `Active${loc ? ` @ ${loc}` : ''}` : 'Away'}${eta ? ` (${eta})` : ''}`
        : `- 虚空商人巴罗：${active ? `已抵达${loc ? `（${loc}）` : ''}` : '尚未抵达'}${eta ? `（${eta}）` : ''}`,
    );
  }
  if (lines.length === 0) {
    return lang === 'en'
      ? 'Live world status has not finished syncing yet. Open the World page to refresh telemetry.'
      : '实时世界状态尚未同步完成，可以切换到「世界」页刷新最新周期与活动数据。';
  }
  return lines.join('\n');
}

function summarizeToolRunsForLocalDirect(params: {
  plan: LocalDirectPlan;
  toolRuns: readonly AssistantToolRunRecord[];
  cards: readonly AssistantResultCard[];
  lang: WikiLanguage;
  persona: AssistantPersona;
}): { text: string; followUps: FollowUpChip[] } {
  const { plan, toolRuns, cards, lang, persona } = params;
  const en = lang === 'en';
  const prefix =
    persona === 'ordis'
      ? en
        ? 'Operator! '
        : '指挥官！'
      : '';

  if (plan.kind === 'vision_unavailable') {
    return {
      text: en
        ? `${prefix}Local mode does not support image analysis. Configure a vision-capable AI model in Settings.`
        : `${prefix}当前为本地模式，暂不支持识图；请在设置中配置支持视觉的 AI 模型。`,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  if (plan.kind === 'greeting' || plan.kind === 'help') {
    return {
      text: en
        ? `${prefix}Local mode is ready. Available commands:\n- **Market**: \`price of Wisp Prime\` / \`my orders\`\n- **Inventory**: \`Wisp Prime\` / \`inventory valuation\`\n- **Planners**: \`mastery\` / \`Aya exchange\` / \`best relics\` / \`farming route\`\n- **World & Actions**: \`world cycles\` / \`Baro\` / \`my todos\` / \`wiki Torid\` / \`open market\``
        : `${prefix}本地模式可用指令：\n- **行情**：\`查 Wisp Prime 价格\` / \`我的挂单\`\n- **库存**：直接输入物品名 / \`库存估值\`\n- **规划**：\`段位规划\` / \`阿耶兑换\` / \`推荐核桃\` / \`刷图路线\`\n- **日常与跳转**：\`世界周期\` / \`巴罗\` / \`查看待办\` / \`百科 托里德\` / \`打开市场\``,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  if (plan.kind === 'llm_needed') {
    return {
      text: en
        ? `${prefix}Local mode only handles prices, inventory, relics, planners, world cycles, todos, and navigation. Configure an AI model in Settings → Ordis for freeform chat.`
        : `${prefix}本地模式仅支持查价、库存、遗物、规划、世界周期、待办与页面跳转；自由对话请在「设置 → Ordis」配置 AI 模型。`,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  const firstOk = toolRuns.find(r => r.result.ok);
  const firstErr = toolRuns.find(r => !r.result.ok);

  if (plan.kind === 'world_daily' && firstOk && firstOk.result.ok) {
    return {
      text: `${prefix}${summarizeWorldData(firstOk.result.data, lang)}`,
      followUps: en
        ? [
            { id: 'local-fu-baro', label: 'Baro & Ducats', prompt: 'Check Baro status' },
            { id: 'local-fu-todos', label: 'My Todos', prompt: 'Show my todo list' },
            { id: 'local-fu-relics', label: 'Best Relics', prompt: 'Best relics to crack' },
          ]
        : [
            { id: 'local-fu-baro', label: '查巴罗奸商', prompt: '巴罗来了吗' },
            { id: 'local-fu-todos', label: '查看待办', prompt: '查看我的待办清单' },
            { id: 'local-fu-relics', label: '推荐开核桃', prompt: '开什么核桃最赚' },
          ],
    };
  }

  if (plan.kind === 'item_lookup' && cards.length === 0) {
    return {
      text: en
        ? `${prefix}I couldn't find an exact local catalog match for "${plan.query ?? ''}". Try checking the spelling, searching on Warframe Wiki (\`wiki ${plan.query ?? ''}\`), or asking for a live market price (\`price of ${plan.query ?? ''}\`).`
        : `${prefix}在本地图鉴与库存中未精确匹配到「${plan.query ?? ''}」。你可以尝试补全名称、直接查实时行情（\`查 ${plan.query ?? ''} 价格\`）或查官方百科（\`百科 ${plan.query ?? ''}\`）。`,
      followUps: plan.query
        ? [
            { id: 'local-fu-price', label: en ? 'Check Live Price' : '查实时行情', prompt: en ? `price of ${plan.query}` : `查 ${plan.query} 价格` },
            { id: 'local-fu-wiki', label: en ? 'Search Wiki' : '查官方百科', prompt: en ? `wiki ${plan.query}` : `百科 ${plan.query}` },
          ]
        : defaultLocalFollowUps(lang),
    };
  }

  if (cards.length > 0) {
    const labelMap: Partial<Record<LocalDirectIntentKind, { zh: string; en: string }>> = {
      navigate: { zh: '已为你切换至对应页面。', en: 'Navigated to the requested page.' },
      todo_list: { zh: '以下是你当前的待办清单摘要：', en: 'Here is your current todo list summary:' },
      todo_add: { zh: `已为你添加待办「${plan.query ?? ''}」：`, en: `Added todo "${plan.query ?? ''}":` },
      todo_complete: { zh: `已更新待办「${plan.query ?? ''}」的状态：`, en: `Updated todo "${plan.query ?? ''}":` },
      market_book: { zh: `已为你拉取「${plan.query ?? ''}」的实时盘口与库存情况：`, en: `Here is the live Warframe.Market book & inventory for "${plan.query ?? ''}":` },
      market_my_orders: { zh: '已核对你的 Warframe.Market 挂单状态：', en: 'Checked your Warframe.Market orders:' },
      valuation: { zh: '本地已为你核算完仓库资产与 Prime 套装估值：', en: 'Calculated your local inventory & Prime set valuation:' },
      mastery: { zh: '以下是你的本地段位进度与优先升段建议：', en: 'Here is your Mastery progress and top next picks:' },
      aya_exchange: { zh: '已为你测算当前 Prime 重生阿耶精华兑换收益：', en: 'Calculated current Prime Resurgence Aya exchange EV:' },
      relics: { zh: '已按白金/杜卡德期望为你筛选出高收益遗物：', en: 'Ranked your highest-value Void Relics:' },
      farming: { zh: '已为你规划好本地刷图路线：', en: 'Planned your local farming routes:' },
      baro: { zh: '已读取巴罗虚空商人状态与杜卡德换算推荐：', en: 'Checked Baro Ki’Teer status and Ducat picks:' },
      wiki: { zh: `已为你定位「${plan.query ?? ''}」的官方 Wiki 词条：`, en: `Resolved the Warframe Wiki entry for "${plan.query ?? ''}":` },
      item_lookup: { zh: `已在本地图鉴与仓库中找到「${plan.query ?? ''}」：`, en: `Found "${plan.query ?? ''}" in your local catalog & inventory:` },
    };
    const msg = labelMap[plan.kind];
    return {
      text: `${prefix}${msg ? (en ? msg.en : msg.zh) : en ? 'Here are the local query results:' : '已完成本地直达查询：'}`,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  if (firstOk && firstOk.result.ok) {
    const raw = firstOk.result.data as Record<string, unknown> | undefined;
    const count =
      typeof raw?.total === 'number'
        ? raw.total
        : Array.isArray(raw?.rows)
          ? raw.rows.length
          : Array.isArray(raw?.items)
            ? raw.items.length
            : null;
    return {
      text: en
        ? `${prefix}Local query completed${count !== null ? ` (${count} records matched)` : ''}. Open the corresponding page to inspect full details.`
        : `${prefix}本地直达查询已完成${count !== null ? `（共匹配 ${count} 条记录）` : ''}，你也可以直接让我「打开对应页面」查看完整明细。`,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  const errText = firstErr && !firstErr.result.ok ? firstErr.result.error : '';
  return {
    text: en
      ? `${prefix}Local direct query could not be completed${errText ? `: ${errText}` : '.'}`
      : `${prefix}本地直达查询未能完成${errText ? `：${errText}` : '。'}`,
    followUps: defaultLocalFollowUps(lang),
  };
}

export async function runLocalDirectOrdisTurn(params: {
  prompt: string;
  lang: WikiLanguage;
  persona?: AssistantPersona;
  hasImages?: boolean;
  ctx: AssistantContext;
  hooks?: AssistantToolHooks;
  onTextDelta?: (delta: string, fullText: string) => void;
  onRawTextDelta?: (delta: string, fullRawText: string, mood: OrdisMood) => void;
  onToolActivity?: (activity: {
    toolCallId?: string;
    tool: string;
    detail?: string;
    summary?: string;
    status: 'running' | 'done' | 'error';
    durationMs?: number;
  }) => void;
  onCardsUpdate?: (cards: AssistantResultCard[]) => void;
}): Promise<{
  text: string;
  reasoning: string;
  toolRuns: AssistantToolRunRecord[];
  cards: AssistantResultCard[];
  followUps: FollowUpChip[];
  telemetry: {
    profileId: string;
    modelId: string;
    finishReason: string;
    totalDurationMs: number;
    firstTokenMs: number;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd: number;
    steps: {
      stepIndex: number;
      toolName: string;
      summary: string;
      argsPreview: string;
      originalBytes: number;
      compactedBytes: number;
      truncatedForModel: boolean;
      durationMs: number;
      ok: boolean;
      error?: string;
    }[];
  };
  finishReason: string;
  hitStepLimit: boolean;
}> {
  const startedAt = Date.now();
  const plan = planLocalDirectIntent(params.prompt, params.lang, Boolean(params.hasImages));
  const toolRuns: AssistantToolRunRecord[] = [];
  const steps: {
    stepIndex: number;
    toolName: string;
    summary: string;
    argsPreview: string;
    originalBytes: number;
    compactedBytes: number;
    truncatedForModel: boolean;
    durationMs: number;
    ok: boolean;
    error?: string;
  }[] = [];

  for (let i = 0; i < plan.calls.length; i += 1) {
    const call = plan.calls[i];
    const callId = `local-direct-${i + 1}`;
    const label = params.lang === 'en' ? call.labelEn : call.labelZh;
    params.onToolActivity?.({
      toolCallId: callId,
      tool: call.tool,
      detail: label,
      summary: label,
      status: 'running',
    });

    const stepStart = Date.now();
    const result = await executeAssistantTool(params.ctx, call.tool, call.args, params.hooks);
    const durationMs = Math.max(1, Date.now() - stepStart);
    toolRuns.push({ tool: call.tool, args: call.args, result });
    const serializedBytes = JSON.stringify(result).length;
    steps.push({
      stepIndex: i + 1,
      toolName: call.tool,
      summary: label,
      argsPreview: JSON.stringify(call.args).slice(0, 140),
      originalBytes: serializedBytes,
      compactedBytes: serializedBytes,
      truncatedForModel: false,
      durationMs,
      ok: result.ok,
      ...(!result.ok ? { error: result.error } : {}),
    });

    params.onToolActivity?.({
      toolCallId: callId,
      tool: call.tool,
      detail: label,
      summary: label,
      status: result.ok ? 'done' : 'error',
      durationMs,
    });
  }

  const cards = extractAssistantCardsFromToolResults(toolRuns, { userPrompt: params.prompt });
  if (cards.length > 0) {
    params.onCardsUpdate?.(cards);
  }

  const { text, followUps } = summarizeToolRunsForLocalDirect({
    plan,
    toolRuns,
    cards,
    lang: params.lang,
    persona: params.persona ?? 'ordis',
  });

  if (text) {
    params.onTextDelta?.(text, text);
    params.onRawTextDelta?.(text, text, 'idle');
  }

  const totalDurationMs = Math.max(1, Date.now() - startedAt);
  return {
    text,
    reasoning: '',
    toolRuns,
    cards,
    followUps,
    telemetry: {
      profileId: 'local-direct',
      modelId: 'local-direct',
      finishReason: 'stop',
      totalDurationMs,
      firstTokenMs: totalDurationMs,
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
      steps,
    },
    finishReason: 'stop',
    hitStepLimit: false,
  };
}
