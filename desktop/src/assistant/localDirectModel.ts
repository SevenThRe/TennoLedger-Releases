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

const STRICT_NAV_PREFIX_RE =
  /^(?:打开|前往|切到|切换到|跳转到|进入|open|go\s+to|switch\s+to|navigate\s+to)\s*/i;
const SOFT_NAV_PREFIX_RE = /^(?:去|看下|看看|show\s+me)\s*/i;
const EXPLICIT_PAGE_SUFFIX_RE = /(?:页面|页|界面|面板|标签|\bpage\b|\btab\b|\bview\b|\bpanel\b)$/i;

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
  let rest = '';
  if (STRICT_NAV_PREFIX_RE.test(text)) {
    rest = text.replace(STRICT_NAV_PREFIX_RE, '').trim();
  } else if (SOFT_NAV_PREFIX_RE.test(text)) {
    if (/^(?:去哪|去哪里)|(?:我的|\bmy\b|\bbest\b|\blist\b)/i.test(text)) {
      return null;
    }
    rest = text.replace(SOFT_NAV_PREFIX_RE, '').trim();
    if (!EXPLICIT_PAGE_SUFFIX_RE.test(rest)) {
      return null;
    }
  } else {
    return null;
  }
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
    const title = completeTodoMatch[1].trim().replace(/^[「【"']|[」】"']$/g, '').trim();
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

  // Complex multi-clause or build/explanation prompts require an LLM rather than rigid local planners
  const looksComplexLlmTask =
    prompt.length > 64 ||
    /(?:配卡|构筑|怎么配|推荐配|对比.*紫卡|洗卡|留哪|为什么|怎么打|攻略|机制|聊天|讲个笑话|写个|总结|\bbuild\s+for\b|\bmod\s+config\b|\bcompare\s+riven\b|\bwhy\s+|\bexplain\s+)/i.test(
      prompt,
    );
  if (looksComplexLlmTask) {
    return { kind: 'llm_needed', calls: [] };
  }

  // 4. My WFM orders / undercut check
  if (/(?:我的挂单|我的订单|查挂单|查压价|有没有被压价|被压价|my\s+orders?|undercut)/i.test(prompt)) {
    return {
      kind: 'market_my_orders',
      calls: [
        {
          tool: 'market_read',
          args: { kind: 'my_orders', checkUndercuts: true, lang },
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

  // 9. Explicit market price lookup for a specific item (prioritized ahead of bare planner keywords)
  const priceIntent =
    /(?:^\/price\b|价格|多少钱|多少白金|卖多少|买多少|行情|盘口|报价|\bprice\b|\bplat(?:inum)?\b|\bwfm\b|how\s+much)/i.test(
      prompt,
    );
  if (priceIntent) {
    const subject = cleanQuerySubject(prompt, [
      /^\/price\b/i,
      /^(?:请问|帮我|帮忙)?\s*(?:查一下|查下|查|看看|看下|问一下|搜一下|搜)\s*/,
      /的(?=\s*(?:实时|市场|行情|盘口|价格|报价|多少钱|多少白金|能卖多少|卖多少|买多少|值多少))/g,
      /(?:帮我查一下|帮我查下|帮我查|查一下|查下|看看|问一下|请问|现在|目前|实时|市场|行情|盘口|价格|报价|多少钱|多少白金|能卖多少|卖多少|买多少|值多少|一套|整套)/g,
      /\b(?:check|price|of|for|how\s+much|is|worth|wfm|market|book|plat|platinum|live)\b/gi,
      /^的+|的+$/g,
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
            args: { dataset: 'catalog', queries: [subject], detail: true, limit: 2, lang },
            labelZh: `核对 ${subject} 库存`,
            labelEn: `Checking inventory for ${subject}`,
          },
        ],
      };
    }
  }

  // 10. Mining / resources
  if (/(?:挖矿|矿石规划|去哪挖矿|\bmining\s*(?:plan|route)?\b)/i.test(prompt)) {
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

  // 11. Farming routes
  if (/(?:刷图路线|怎么刷|去哪刷|掉落路线|收藏目标刷|\bfarm(?:ing)?\s*(?:route|plan|where)?\b|\bwhere\s+to\s+farm\b)/i.test(prompt)) {
    const subject = cleanQuerySubject(prompt, [
      /的(?=\s*(?:刷图路线|怎么刷|去哪刷|哪里刷|在哪里刷|掉落路线))/g,
      /(?:帮我查|帮我看看|查一下|请问|刷图路线|怎么刷|去哪刷|哪里刷|在哪里刷|掉落路线|收藏目标)/g,
      /\b(?:how\s+to\s+farm|where\s+to\s+farm|farm(?:ing)?\s*(?:route|plan)?|for|the)\b/gi,
      /^的+|的+$/g,
    ]);
    return {
      kind: 'farming',
      ...(subject ? { query: subject } : {}),
      calls: subject
        ? [
            {
              tool: 'query_data',
              args: { dataset: 'catalog', queries: [subject], detail: true, limit: 3, lang },
              labelZh: '匹配目标物品',
              labelEn: 'Matching target item',
            },
            {
              tool: 'run_planner',
              args: { domain: 'farming', useFavoritesIfEmpty: false, lang },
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

  // 12. Relics advisor
  if (
    /(?:开什么核桃|核桃推荐|开遗物|遗物推荐|遗物收益|砸核桃|\brelics?\s+(?:plan|advisor|value|crack)\b|\bbest\s+relics?\b|\bcrack(?:ing)?\s+relics?\b|^(?:my\s+)?relics?$)/i.test(
      prompt,
    )
  ) {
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

  // 13. Mods & Endo helper
  if (/(?:重复\s*mod|分解\s*mod|内融核心|换内融|\bendo(?:\s+(?:plan|helper|value))?\b|\bduplicate\s+mods?\b)/i.test(prompt)) {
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

  // 14. World cycles / Daily priorities / Bounties / Fissures / Arbitration
  if (
    !/\bcetus\s+wisp\b/i.test(prompt) &&
    /(?:世界周期|平原时间|希图斯|夜灵平原|奥布山谷|魔胎之境|白天还是黑夜|今天做什么|今日日常|今日优先|日常优先|突击|裂缝|裂隙|赏金|仲裁|无尽回廊|双衍王境|\bworld\s*(?:cycles?|status)\b|\bcetus\b|\bvallis\b|\bcambion\b|\bdaily\s*priorit|\bwhat\s+to\s+do\s+today\b|\bfissures?\b|\barbitrations?\b|\bcircuit\b)/i.test(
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

  // 15. Rivens / Archon shards / Foundry
  if (/(?:我的紫卡|紫卡库存|裂罅库存|有多少紫卡|\bmy\s+rivens?\b|\briven\s+stash\b)/i.test(prompt)) {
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

  if (/(?:源力石|执刑官碎片|\barchon\s+shards?\b)/i.test(prompt)) {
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

  if (/(?:铸造厂|正在造什么|锻造进度|在造什么|\bfoundry\s*(?:status|pending)?\b|what.*crafting)/i.test(prompt)) {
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

  // 16. Freeform item lookup (short item name or "查 XXX" / "我有 XXX 吗")
  if (prompt.length <= 48) {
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
            args: { dataset: 'catalog', queries: [subject], detail: true, limit: 3, lang },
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

function displayBilingualName(
  item: { name?: unknown; zh?: unknown } | null | undefined,
  lang: WikiLanguage,
): string {
  if (!item) return '';
  const name = typeof item.name === 'string' ? item.name.trim() : '';
  const zh = typeof item.zh === 'string' ? item.zh.trim() : '';
  return lang === 'en' ? name || zh : zh || name;
}

function resolveIncompleteTodoByTitle(
  todos: AssistantContext['todos'],
  rawTitle: string,
): { id: string; title: string } | null {
  const clean = rawTitle.trim().replace(/^[「【"']|[」】"']$/g, '').trim();
  if (!clean || !Array.isArray(todos) || todos.length === 0) return null;
  const lower = clean.toLowerCase();
  const incomplete = todos.filter(t => t && !t.completed);
  const exact = incomplete.find(
    t => t.id === clean || t.title.trim().toLowerCase() === lower,
  );
  if (exact) return { id: exact.id, title: exact.title };
  const partial = incomplete
    .filter(t => {
      const titleLower = t.title.trim().toLowerCase();
      return titleLower.length > 0 && (titleLower.includes(lower) || lower.includes(titleLower));
    })
    .sort((a, b) => Math.abs(a.title.length - clean.length) - Math.abs(b.title.length - clean.length));
  return partial[0] ? { id: partial[0].id, title: partial[0].title } : null;
}

function extractCatalogItemIdsFromToolRun(run: AssistantToolRunRecord | undefined): string[] {
  if (!run || !run.result.ok || run.result.tool !== 'query_data') return [];
  const data = run.result.data;
  if (data.dataset !== 'catalog') return [];
  if (data.mode === 'detail') {
    if (data.detail.found && data.detail.item?.id) {
      return [data.detail.item.id];
    }
    if (Array.isArray(data.detail.suggestions) && data.detail.suggestions[0]?.id) {
      return [data.detail.suggestions[0].id];
    }
    return [];
  }
  return data.items.slice(0, 3).map(item => item.id).filter(Boolean);
}

function summarizeWorldData(data: unknown, lang: WikiLanguage): string {
  const rec = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const world = (
    rec.snapshot && typeof rec.snapshot === 'object'
      ? rec.snapshot
      : rec.world && typeof rec.world === 'object'
        ? rec.world
        : rec
  ) as Record<string, unknown>;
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
        lines.push(
          lang === 'en'
            ? `- ${name}: ${state || '—'}${left ? ` (${left})` : ''}`
            : `- ${name}：${state || '—'}${left ? `（${left}）` : ''}`,
        );
      }
    }
  }
  const baro = world.voidTrader as Record<string, unknown> | undefined;
  if (baro && typeof baro === 'object') {
    const active = Boolean(baro.present ?? baro.active);
    const loc = String(baro.node ?? baro.location ?? '').trim();
    const eta = String(baro.remaining ?? baro.timeLeft ?? baro.startsIn ?? baro.endsIn ?? '').trim();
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

function summarizeBaroData(
  toolRuns: readonly AssistantToolRunRecord[],
  lang: WikiLanguage,
): string {
  const en = lang === 'en';
  const plannerRun = toolRuns.find(
    r => r.result.ok && r.result.tool === 'run_planner' && r.result.data.domain === 'baro_value',
  );
  const queryRun = toolRuns.find(
    r => r.result.ok && r.result.tool === 'query_data' && r.result.data.dataset === 'baro',
  );
  const planData =
    plannerRun?.result.ok &&
    plannerRun.result.tool === 'run_planner' &&
    plannerRun.result.data.domain === 'baro_value'
      ? plannerRun.result.data.result
      : null;
  const queryData =
    queryRun?.result.ok &&
    queryRun.result.tool === 'query_data' &&
    queryRun.result.data.dataset === 'baro'
      ? queryRun.result.data
      : null;

  const available = Boolean(planData?.available ?? queryData?.available);
  if (!available) {
    return en
      ? '**Baro Ki\'Teer**: Schedule is not synced yet. Open the World page to refresh telemetry.'
      : '**虚空商人巴罗**：当前尚未同步到访排期，请打开「世界」页刷新实时状态。';
  }
  const present = Boolean(planData?.present ?? queryData?.present);
  const node = String(planData?.node ?? queryData?.node ?? '').trim();
  const cd = String(planData?.countdown ?? queryData?.countdown ?? '').trim();
  const ducats = planData?.ducatsBalance ?? queryData?.playerBudget?.ducats ?? null;
  const totalOffers = planData?.totalOffers ?? queryData?.totalOffers ?? 0;
  const items = planData?.bestValueItems?.length ? planData.bestValueItems : (queryData?.items ?? []);

  const lines: string[] = [
    en
      ? `**Baro Ki'Teer** — ${present ? `Active${node ? ` @ ${node}` : ''}` : 'Away'}${cd && cd !== '—' ? ` (${cd})` : ''}`
      : `**虚空商人巴罗** — ${present ? `已抵达${node ? ` ${node}` : ''}` : '尚未抵达'}${cd && cd !== '—' ? `（${cd}）` : ''}`,
  ];
  const metaParts: string[] = [];
  if (typeof ducats === 'number') {
    metaParts.push(en ? `Ducats: ${ducats.toLocaleString()}` : `杜卡德余额：${ducats.toLocaleString()}`);
  }
  if (totalOffers > 0) {
    metaParts.push(en ? `${totalOffers} offers` : `共 ${totalOffers} 件商品`);
  }
  if (planData && planData.unownedCount > 0) {
    metaParts.push(en ? `${planData.unownedCount} unowned` : `${planData.unownedCount} 件未拥有`);
  }
  if (metaParts.length > 0) {
    lines.push(metaParts.join(' · '));
  }
  for (const item of items.slice(0, 5)) {
    const label = displayBilingualName(item, lang) || item.itemId;
    const pricePart =
      typeof item.marketPrice === 'number'
        ? ` · ${item.marketPrice}p${typeof item.platPer100Ducats === 'number' ? ` (${item.platPer100Ducats}p/100D)` : ''}`
        : '';
    lines.push(
      en
        ? `- ${label}: ${item.ducats} Ducats${pricePart}`
        : `- ${label}：${item.ducats} 杜卡德${pricePart}`,
    );
  }
  return lines.join('\n');
}

function summarizeFoundryData(data: unknown, lang: WikiLanguage): string {
  const en = lang === 'en';
  const rec = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const totalJobs = typeof rec.totalJobs === 'number' ? rec.totalJobs : 0;
  const claimableCount = typeof rec.claimableCount === 'number' ? rec.claimableCount : 0;
  const craftingCount = typeof rec.craftingCount === 'number' ? rec.craftingCount : 0;
  const nextRemainingText = typeof rec.nextRemainingText === 'string' ? rec.nextRemainingText.trim() : '';
  const jobs = Array.isArray(rec.jobs) ? (rec.jobs as Array<Record<string, unknown>>) : [];

  if (totalJobs === 0 && jobs.length === 0) {
    return en
      ? '**Foundry Queue**: No active or claimable builds right now.'
      : '**铸造厂队列**：当前没有正在锻造或待领取的物品。';
  }
  const lines: string[] = [
    en
      ? `**Foundry Queue** — ${totalJobs} job(s) (${claimableCount} ready, ${craftingCount} crafting)${nextRemainingText ? ` · next ready in ${nextRemainingText}` : ''}`
      : `**铸造厂队列** — 共 ${totalJobs} 项（可领取 ${claimableCount}，锻造中 ${craftingCount}）${nextRemainingText ? ` · 最快完成 ${nextRemainingText}` : ''}`,
  ];
  for (const job of jobs.slice(0, 8)) {
    const label = displayBilingualName(job, lang) || String(job.itemId ?? '');
    const qty = typeof job.quantity === 'number' && job.quantity > 1 ? ` ×${job.quantity}` : '';
    const phase = String(job.phase ?? '');
    const rem = typeof job.remainingText === 'string' ? job.remainingText.trim() : '';
    const status =
      phase === 'claimable'
        ? en
          ? 'Ready to claim'
          : '可领取'
        : phase === 'crafting'
          ? rem || (en ? 'Crafting' : '锻造中')
          : en
            ? 'Pending'
            : '待确认';
    lines.push(en ? `- ${label}${qty}: ${status}` : `- ${label}${qty}：${status}`);
  }
  return lines.join('\n');
}

function summarizeRivensData(data: unknown, lang: WikiLanguage): string {
  const en = lang === 'en';
  const rec = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  if (rec.available === false) {
    return en
      ? '**Riven Stash**: Riven inventory has not synced yet.'
      : '**紫卡库存**：尚未同步到裂罅 MOD 库存数据。';
  }
  const totalCount = typeof rec.totalCount === 'number' ? rec.totalCount : 0;
  const unveiledCount = typeof rec.unveiledCount === 'number' ? rec.unveiledCount : 0;
  const veiledCount = typeof rec.veiledCount === 'number' ? rec.veiledCount : 0;
  const rivens = Array.isArray(rec.rivens) ? (rec.rivens as Array<Record<string, unknown>>) : [];

  if (totalCount === 0 && rivens.length === 0) {
    return en
      ? '**Riven Stash**: 0 Rivens in inventory.'
      : '**紫卡库存**：当前仓库共有 0 张裂罅 MOD。';
  }
  const lines: string[] = [
    en
      ? `**Riven Stash** — ${totalCount} total (${unveiledCount} unveiled, ${veiledCount} veiled)`
      : `**紫卡库存** — 共 ${totalCount} 张（已解开 ${unveiledCount}，未开 ${veiledCount}）`,
  ];
  for (const r of rivens.slice(0, 8)) {
    const weapon =
      !en && typeof r.weaponZh === 'string' && r.weaponZh.trim()
        ? r.weaponZh.trim()
        : typeof r.weaponName === 'string' && r.weaponName.trim()
          ? r.weaponName.trim()
          : '';
    const rivenTitle = String(r.name ?? '').trim();
    const label = weapon && rivenTitle && !rivenTitle.toLowerCase().includes(weapon.toLowerCase())
      ? `${weapon} (${rivenTitle})`
      : rivenTitle || weapon || String(r.id ?? '');
    const rolls = typeof r.rerolls === 'number' ? r.rerolls : 0;
    const grade = en
      ? typeof r.grade === 'string' && r.grade !== 'Unknown'
        ? r.grade
        : ''
      : typeof r.gradeZh === 'string' && r.gradeZh && r.grade !== 'Unknown'
        ? r.gradeZh
        : '';
    const attrs = Array.isArray(r.attributes)
      ? (r.attributes as Array<Record<string, unknown>>)
          .map(a => String(a.formatted ?? a.name ?? '').trim())
          .filter(Boolean)
          .slice(0, 4)
          .join(', ')
      : '';
    const meta = [
      en ? `${rolls} rolls` : `${rolls} 洗`,
      grade,
    ].filter(Boolean).join(' · ');
    lines.push(`- ${label} — ${meta}${attrs ? ` (${attrs})` : ''}`);
  }
  return lines.join('\n');
}

function summarizeShardsData(data: unknown, lang: WikiLanguage): string {
  const en = lang === 'en';
  const rec = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const stela = typeof rec.stela === 'number' ? rec.stela : null;
  const colors = Array.isArray(rec.colors) ? (rec.colors as Array<Record<string, unknown>>) : [];
  const frames = Array.isArray(rec.frames) ? (rec.frames as Array<Record<string, unknown>>) : [];

  const nonZeroColors = colors.filter(
    c =>
      Number(c.available ?? 0) > 0 ||
      Number(c.availableTau ?? 0) > 0 ||
      Number(c.equipped ?? 0) > 0 ||
      Number(c.equippedTau ?? 0) > 0,
  );
  const lines: string[] = [
    en
      ? `**Archon Shards**${stela !== null ? ` — Stela: ${stela.toLocaleString()}` : ''}`
      : `**执刑官源力石**${stela !== null ? ` — 石碑余额：${stela.toLocaleString()}` : ''}`,
  ];
  if (nonZeroColors.length === 0) {
    lines.push(
      en
        ? 'No Archon Shards recorded in current inventory.'
        : '当前库存中尚未检测到执刑官源力石。',
    );
  } else {
    for (const c of nonZeroColors) {
      const label = displayBilingualName(c, lang) || String(c.key ?? '');
      const avail = Number(c.available ?? 0);
      const availTau = Number(c.availableTau ?? 0);
      const eq = Number(c.equipped ?? 0);
      const eqTau = Number(c.equippedTau ?? 0);
      lines.push(
        en
          ? `- ${label}: ${avail} avail (${availTau} Tau) · ${eq} equipped (${eqTau} Tau)`
          : `- ${label}：库存 ${avail}（陶融 ${availTau}）· 已镶嵌 ${eq}（陶融 ${eqTau}）`,
      );
    }
  }
  const equippedFrames = frames.filter(f => Number(f.equipped ?? 0) > 0);
  if (equippedFrames.length > 0) {
    const summary = equippedFrames
      .slice(0, 4)
      .map(f => `${displayBilingualName(f, lang)} (${Number(f.equipped ?? 0)})`)
      .join(', ');
    lines.push(en ? `Equipped Warframes: ${summary}` : `已镶嵌战甲：${summary}`);
  }
  return lines.join('\n');
}

function summarizeModsEndoData(data: unknown, lang: WikiLanguage): string {
  const en = lang === 'en';
  const wrapper = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const result = (
    wrapper.result && typeof wrapper.result === 'object' ? wrapper.result : wrapper
  ) as Record<string, unknown>;
  const balances = (result.balances && typeof result.balances === 'object'
    ? result.balances
    : {}) as Record<string, unknown>;
  const endoBal = typeof balances.endo === 'number' ? balances.endo : null;

  if (result.available === false) {
    return en
      ? `**Mods & Endo**${endoBal !== null ? ` — Balance: ${endoBal.toLocaleString()} Endo` : ''}\nMod catalog is not loaded yet. Open the Mods page to inspect duplicate Endo.`
      : `**重复 MOD 与内融核心**${endoBal !== null ? ` — 当前余额：${endoBal.toLocaleString()} 内融核心` : ''}\nMOD 规划目录尚未加载完成，请打开「MOD / 内融」页查看明细。`;
  }
  const dissolve = (result.dissolvePlan && typeof result.dissolvePlan === 'object'
    ? result.dissolvePlan
    : null) as Record<string, unknown> | null;
  const upgrade = (result.upgradePlan && typeof result.upgradePlan === 'object'
    ? result.upgradePlan
    : null) as Record<string, unknown> | null;
  const recoverable = typeof dissolve?.totalRecoverableEndo === 'number' ? dissolve.totalRecoverableEndo : 0;
  const dupCount =
    typeof dissolve?.totalDissolvableDuplicates === 'number' ? dissolve.totalDissolvableDuplicates : 0;
  const topCandidates = Array.isArray(dissolve?.topCandidates)
    ? (dissolve.topCandidates as Array<Record<string, unknown>>)
    : [];

  const lines: string[] = [
    en
      ? `**Mods & Endo**${endoBal !== null ? ` — Balance: ${endoBal.toLocaleString()} Endo` : ''}`
      : `**重复 MOD 与内融核心**${endoBal !== null ? ` — 当前余额：${endoBal.toLocaleString()} 内融核心` : ''}`,
    en
      ? `Dissolvable duplicates: ${dupCount.toLocaleString()} mods → +${recoverable.toLocaleString()} Endo`
      : `可分解重复 MOD：${dupCount.toLocaleString()} 张 → 预计回收 +${recoverable.toLocaleString()} 内融核心`,
  ];
  for (const mod of topCandidates.slice(0, 5)) {
    const label = displayBilingualName(mod, lang) || String(mod.itemId ?? '');
    const dups = Number(mod.duplicates ?? 0);
    const endo = Number(mod.endo ?? 0);
    lines.push(`- ${label} ×${dups} → +${endo.toLocaleString()} Endo`);
  }
  if (upgrade && Number(upgrade.totalGoals ?? 0) > 0) {
    lines.push(
      en
        ? `Tracked upgrade goals: ${Number(upgrade.totalGoals)} (${Number(upgrade.totalEndoNeeded ?? 0).toLocaleString()} Endo needed)`
        : `追踪升级目标：${Number(upgrade.totalGoals)} 项（共需 ${Number(upgrade.totalEndoNeeded ?? 0).toLocaleString()} 内融核心）`,
    );
  }
  return lines.join('\n');
}

function summarizeMiningData(data: unknown, lang: WikiLanguage): string {
  const en = lang === 'en';
  const wrapper = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const result = (
    wrapper.result && typeof wrapper.result === 'object' ? wrapper.result : wrapper
  ) as Record<string, unknown>;

  if (result.available === false) {
    return en
      ? '**Mining Plan**: Resource demand catalog is not loaded yet. Open the Resources page to inspect mining targets.'
      : '**矿石采集规划**：矿石需求目录尚未加载完成，请打开「资源 / 挖矿」页查看明细。';
  }
  const goalsUsingMining = Number(result.goalsUsingMining ?? 0);
  const totalGoals = Number(result.totalGoals ?? 0);
  const topMissing = Array.isArray(result.topMissingMinerals)
    ? (result.topMissingMinerals as Array<Record<string, unknown>>)
    : [];
  const missingBps = Array.isArray(result.missingBlueprints)
    ? (result.missingBlueprints as Array<Record<string, unknown>>)
    : [];

  const lines: string[] = [
    en
      ? `**Mining Plan** — ${goalsUsingMining}/${totalGoals} goal(s) need mined resources`
      : `**矿石采集规划** — ${goalsUsingMining}/${totalGoals} 个目标涉及平原矿石`,
  ];
  if (topMissing.length === 0) {
    lines.push(
      en
        ? 'All minerals needed for your tracked targets are already stocked.'
        : '当前追踪目标所需矿石均已备齐。',
    );
  } else {
    for (const m of topMissing.slice(0, 6)) {
      const label = displayBilingualName(m, lang) || String(m.itemId ?? '');
      const zoneName = String(m.zoneName ?? m.zone ?? '').trim();
      const missing = Number(m.missing ?? 0);
      const owned = Number(m.owned ?? 0);
      const needed = Number(m.needed ?? 0);
      lines.push(
        en
          ? `- ${label}${zoneName ? ` (${zoneName})` : ''}: need ${missing} more (${owned}/${needed})`
          : `- ${label}${zoneName ? `（${zoneName}）` : ''}：缺 ${missing}（${owned}/${needed}）`,
      );
    }
  }
  if (missingBps.length > 0) {
    const bpNames = missingBps
      .slice(0, 4)
      .map(bp => String(bp.blueprintName ?? '').trim())
      .filter(Boolean)
      .join(', ');
    if (bpNames) {
      lines.push(en ? `Missing alloy/gem blueprints: ${bpNames}` : `缺失精炼蓝图：${bpNames}`);
    }
  }
  return lines.join('\n');
}

function summarizeMyOrdersData(data: unknown, lang: WikiLanguage): string {
  const en = lang === 'en';
  const wrapper = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  const result = (
    wrapper.result && typeof wrapper.result === 'object' ? wrapper.result : wrapper
  ) as Record<string, unknown>;

  if (typeof result.error === 'string' && result.error.trim()) {
    return result.error.trim();
  }
  const session = (result.session && typeof result.session === 'object'
    ? result.session
    : {}) as Record<string, unknown>;
  const analysis = (result.analysis && typeof result.analysis === 'object'
    ? result.analysis
    : null) as Record<string, unknown> | null;
  if (!analysis) {
    return en
      ? '**Warframe.Market Orders**: Unable to read active order summary.'
      : '**Warframe.Market 挂单状态**：暂未读取到有效挂单数据。';
  }
  const totalOrders = Number(analysis.totalOrders ?? 0);
  const sellCount = Number(analysis.sellCount ?? 0);
  const buyCount = Number(analysis.buyCount ?? 0);
  const visibleCount = Number(analysis.visibleCount ?? 0);
  const totalSellPlat = Number(analysis.totalSellPlatinum ?? 0);
  const undercutCount = Number(analysis.undercutCount ?? 0);
  const undercutsChecked = Number(result.undercutsChecked ?? 0);
  const ingameName = typeof session.ingameName === 'string' ? session.ingameName.trim() : '';
  const orders = Array.isArray(analysis.orders)
    ? (analysis.orders as Array<Record<string, unknown>>)
    : [];

  const headerTag = ingameName ? ` (${ingameName})` : '';
  if (totalOrders === 0) {
    return en
      ? `**Warframe.Market Orders${headerTag}**: You have no active orders right now.`
      : `**Warframe.Market 挂单状态${headerTag}**：你当前没有活跃挂单。`;
  }
  const lines: string[] = [
    en
      ? `**Warframe.Market Orders${headerTag}** — ${totalOrders} total (${sellCount} sell / ${buyCount} buy, ${visibleCount} visible · ${totalSellPlat}p sell value)`
      : `**Warframe.Market 挂单状态${headerTag}** — 共 ${totalOrders} 单（卖单 ${sellCount} / 买单 ${buyCount}，公开 ${visibleCount} · 卖单总计 ${totalSellPlat}p）`,
    en
      ? `Undercut check: ${undercutCount} undercut out of ${undercutsChecked} sell order(s) checked`
      : `压价核验：已核验 ${undercutsChecked} 笔公开卖单，发现 ${undercutCount} 笔被压价`,
  ];
  const undercutOrders = orders.filter(o => o.isUndercut === true);
  if (undercutOrders.length > 0) {
    for (const o of undercutOrders.slice(0, 6)) {
      const label = en
        ? String(o.itemNameEn || o.itemNameZh || o.slug || '')
        : String(o.itemNameZh || o.itemNameEn || o.slug || '');
      const mine = Number(o.platinum ?? 0);
      const lowest = o.lowestSell !== null && o.lowestSell !== undefined ? Number(o.lowestSell) : null;
      const suggested =
        o.suggestedPrice !== null && o.suggestedPrice !== undefined ? Number(o.suggestedPrice) : null;
      lines.push(
        en
          ? `- **Undercut** ${label}: yours ${mine}p vs lowest ${lowest ?? '—'}p${suggested !== null ? ` (suggest ${suggested}p)` : ''}`
          : `- **被压价** ${label}：当前 ${mine}p，最低 ${lowest ?? '—'}p${suggested !== null ? `（建议 ${suggested}p）` : ''}`,
      );
    }
  } else {
    for (const o of orders.slice(0, 5)) {
      const label = en
        ? String(o.itemNameEn || o.itemNameZh || o.slug || '')
        : String(o.itemNameZh || o.itemNameEn || o.slug || '');
      const side = o.type === 'buy' ? (en ? 'Buy' : '买') : en ? 'Sell' : '卖';
      lines.push(`- [${side}] ${label}: ${Number(o.platinum ?? 0)}p ×${Number(o.quantity ?? 1)}`);
    }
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

  if (plan.kind === 'baro' && firstOk && firstOk.result.ok) {
    return {
      text: `${prefix}${summarizeBaroData(toolRuns, lang)}`,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  if (plan.kind === 'foundry' && firstOk && firstOk.result.ok) {
    return {
      text: `${prefix}${summarizeFoundryData(firstOk.result.data, lang)}`,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  if (plan.kind === 'rivens' && firstOk && firstOk.result.ok) {
    return {
      text: `${prefix}${summarizeRivensData(firstOk.result.data, lang)}`,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  if (plan.kind === 'shards' && firstOk && firstOk.result.ok) {
    return {
      text: `${prefix}${summarizeShardsData(firstOk.result.data, lang)}`,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  if (plan.kind === 'mods_endo' && firstOk && firstOk.result.ok) {
    return {
      text: `${prefix}${summarizeModsEndoData(firstOk.result.data, lang)}`,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  if (plan.kind === 'mining' && firstOk && firstOk.result.ok) {
    return {
      text: `${prefix}${summarizeMiningData(firstOk.result.data, lang)}`,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  if (plan.kind === 'market_my_orders' && cards.length === 0 && firstOk && firstOk.result.ok) {
    return {
      text: `${prefix}${summarizeMyOrdersData(firstOk.result.data, lang)}`,
      followUps: defaultLocalFollowUps(lang),
    };
  }

  if (plan.kind === 'farming' && plan.query && cards.length === 0) {
    const plannerRun = toolRuns.find(
      r => r.result.ok && r.result.tool === 'run_planner' && r.result.data.domain === 'farming',
    );
    if (!plannerRun) {
      return {
        text: en
          ? `${prefix}I couldn't find an exact local catalog match for "${plan.query}" to plan farming routes. Try checking the spelling or searching on Warframe Wiki (\`wiki ${plan.query}\`).`
          : `${prefix}在本地图鉴中未匹配到「${plan.query}」，暂时无法为其规划刷图路线。你可以尝试补全名称或查官方百科（\`百科 ${plan.query}\`）。`,
        followUps: [
          {
            id: 'local-fu-wiki',
            label: en ? 'Search Wiki' : '查官方百科',
            prompt: en ? `wiki ${plan.query}` : `百科 ${plan.query}`,
          },
          ...defaultLocalFollowUps(lang).slice(0, 2),
        ],
      };
    }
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

function createLocalDirectAbortError(): Error {
  const err = new Error('Local direct turn aborted');
  err.name = 'AbortError';
  return err;
}

function awaitWithAbortSignal<T>(promise: Promise<T>, abortSignal?: AbortSignal): Promise<T> {
  if (!abortSignal) return promise;
  if (abortSignal.aborted) {
    promise.catch(() => {});
    return Promise.reject(createLocalDirectAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createLocalDirectAbortError());
    };
    abortSignal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => {
        abortSignal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      err => {
        abortSignal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export async function runLocalDirectOrdisTurn(params: {
  prompt: string;
  lang: WikiLanguage;
  persona?: AssistantPersona;
  hasImages?: boolean;
  ctx: AssistantContext;
  hooks?: AssistantToolHooks;
  abortSignal?: AbortSignal;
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
  if (params.abortSignal?.aborted) {
    throw createLocalDirectAbortError();
  }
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

  const en = params.lang === 'en';
  const prefix = (params.persona ?? 'ordis') === 'ordis' ? (en ? 'Operator! ' : '指挥官！') : '';

  if (plan.kind === 'todo_complete') {
    const matchedTodo = resolveIncompleteTodoByTitle(params.ctx.todos, plan.query ?? '');
    if (!matchedTodo) {
      const targetTitle = plan.query ?? '';
      const text = en
        ? `${prefix}Could not find an incomplete todo matching "${targetTitle}". Say "Show my todo list" to inspect your active tasks.`
        : `${prefix}在未完成待办中未找到与「${targetTitle}」匹配的任务，你可以先说「查看待办」核对当前清单。`;
      params.onTextDelta?.(text, text);
      params.onRawTextDelta?.(text, text, 'idle');
      const totalDurationMs = Math.max(1, Date.now() - startedAt);
      return {
        text,
        reasoning: '',
        toolRuns,
        cards: [],
        followUps: en
          ? [
              { id: 'local-fu-todos', label: 'My Todos', prompt: 'Show my todo list' },
              ...defaultLocalFollowUps(params.lang).slice(0, 2),
            ]
          : [
              { id: 'local-fu-todos', label: '查看待办', prompt: '查看我的待办清单' },
              ...defaultLocalFollowUps(params.lang).slice(0, 2),
            ],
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
    plan.calls[0] = {
      ...plan.calls[0],
      args: {
        ...plan.calls[0].args,
        todoId: matchedTodo.id,
        title: matchedTodo.title,
        completed: true,
      },
    };
  }

  for (let i = 0; i < plan.calls.length; i += 1) {
    if (params.abortSignal?.aborted) {
      throw createLocalDirectAbortError();
    }
    const call = plan.calls[i];
    let effectiveArgs = call.args;
    if (
      plan.kind === 'farming' &&
      plan.query &&
      call.tool === 'run_planner' &&
      call.args.domain === 'farming'
    ) {
      const resolvedItemIds = extractCatalogItemIdsFromToolRun(toolRuns[0]);
      if (resolvedItemIds.length === 0) {
        continue;
      }
      effectiveArgs = {
        ...call.args,
        itemIds: resolvedItemIds,
        useFavoritesIfEmpty: false,
      };
    }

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
    const result = await awaitWithAbortSignal(
      executeAssistantTool(params.ctx, call.tool, effectiveArgs, params.hooks),
      params.abortSignal,
    );
    if (params.abortSignal?.aborted) {
      throw createLocalDirectAbortError();
    }
    const durationMs = Math.max(1, Date.now() - stepStart);
    toolRuns.push({ tool: call.tool, args: effectiveArgs, result });
    const serializedBytes = JSON.stringify(result).length;
    steps.push({
      stepIndex: i + 1,
      toolName: call.tool,
      summary: label,
      argsPreview: JSON.stringify(effectiveArgs).slice(0, 140),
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

  if (params.abortSignal?.aborted) {
    throw createLocalDirectAbortError();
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
