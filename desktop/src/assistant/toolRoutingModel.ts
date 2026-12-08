/**
 * Pure intent-aware tool routing for Ordis Agent turns.
 * Reduces per-step JSON schema token bloat by loading core tools always and
 * attaching domain-specific heavy schemas only when relevant to the turn.
 * Zero React/DOM/Tauri dependencies (ARCH001 pure model).
 */
import type { AssistantSurface } from './promptModel.ts';

export const CORE_ALWAYS_ON_TOOLS: readonly string[] = [
  'search_catalog',
  'query_account',
  'query_world',
  'manage_todos',
  'app_control',
  'manage_memory',
  'market_read',
  'resolve_wiki',
  'web_search',
];

import type { AssistantAppPage } from '../assistantModel.ts';

type DomainRule = {
  domain: string;
  tools: readonly string[];
  promptRe: RegExp;
  pages?: readonly AssistantAppPage[];
  includeOnImages?: boolean;
};

const DOMAIN_RULES: readonly DomainRule[] = [
  {
    domain: 'farming_relics',
    tools: ['plan_farming_and_mastery', 'plan_relics_and_economy'],
    promptRe:
      /刷|农|掉落|出处|路线|精通|段位|核桃|遗物|阿耶|杜卡德|奸商|虚空|裂缝|入库|出库|套|锻造|铸造|蓝图|部件|farm|drop|route|mastery|relic|aya|ducat|baro|fissure|prime|vault|craft|foundry|blueprint/i,
    pages: ['relic', 'mastery', 'foundry', 'resources', 'inventory'],
  },
  {
    domain: 'market_write',
    tools: ['propose_market_orders', 'prepare_missing_purchases'],
    promptRe:
      /挂单|上架|下架|改价|卖|买|交易|收件箱|补齐|缺卡|市场|白金|盘口|wfm|market|order|sell|buy|trade|plat|platinum|reprice|unlist|missing/i,
    pages: ['market', 'analytics', 'inventory'],
  },
  {
    domain: 'build_riven',
    tools: ['propose_build_loadout', 'manage_loadouts', 'compare_riven_rolls', 'prepare_missing_purchases'],
    promptRe:
      /配卡|配置|极化|紫卡|洗卡|洗紫|留旧|留新|属性|暴击|触发|伤害|赋能|战甲|武器|近战|主武器|副武器|配装|套路|mod|riven|roll|build|loadout|forma|arcane|crit|status|damage|weapon|warframe|screenshot|截图/i,
    pages: ['planner', 'rivens'],
    includeOnImages: true,
  },
  {
    domain: 'arbitration',
    tools: ['manage_arbitrations'],
    promptRe: /仲裁|生息|精华|节点笔记|轮换|arbitration|arbi|vitus/i,
    pages: ['arbitrations'],
  },
  {
    domain: 'alerts_proposals',
    tools: ['manage_alerts_and_snipers', 'propose_app_actions'],
    promptRe:
      /订阅|提醒|通知|蹲点|监控|狙击|浮窗|拍卖|导出|备份|删除|采集器|账目|忽略|确认|alert|subscrib|notify|sniper|overlay|auction|export|backup|delete|collector|ledger|dismiss|reputation|confirm/i,
  },
  {
    domain: 'goals_history',
    tools: ['manage_goals', 'search_past_sessions'],
    promptRe:
      /目标|长期|追踪|计划|进度|上次|之前|历史|回忆|聊过|说过|记得|goal|track|milestone|history|previous|past|session|earlier/i,
  },
  {
    domain: 'sandbox_compute',
    tools: ['sandbox_exec'],
    promptRe:
      /排行|最值钱|最贵|性价比|扫描|全量|批量|统计|计算|对比|分析|图表|模拟器|套利|凑套|脚本|4k|堕落|排序|汇总|卡片|微应用|rank|top\s*\d*|most\s+(?:valuable|expensive|profitable)|scan|batch|calc|chart|simulat|arbitrage|script|compare|sandbox|widget|corrupted/i,
  },
  {
    domain: 'tool_forge',
    tools: ['tool_forge'],
    promptRe:
      /造工具|自定义工具|创建工具|保存工具|固化|盯盘|后台监控|脚本工具|forge|custom\s*tool|watcher|reusable\s+tool/i,
  },
  {
    domain: 'semantic_ui',
    tools: ['semantic_ui'],
    promptRe:
      /界面|按钮|点击|筛选|输入框|标签页|页面上|控件|点一下|帮我点|semantic_ui|ui\s*control|button|click|filter|tab/i,
  },
  {
    domain: 'screen_inspect',
    tools: ['inspect_game_screen'],
    promptRe:
      /屏幕|截屏|画面|游戏里|看下屏幕|看屏幕|看看屏幕|看一眼|screen|capture|screenshot|ocr/i,
  },
  {
    domain: 'subtask_delegate',
    tools: ['delegate_subtask'],
    promptRe:
      /综合|全面|深入|调研|拆解|并行|同时查|顺便也查|comprehensive|in-depth|research|multi-step|delegate/i,
  },
];

export const ALL_KNOWN_BUILTIN_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...CORE_ALWAYS_ON_TOOLS,
  ...DOMAIN_RULES.flatMap(r => r.tools),
  'ordis_perform',
]);

export type TurnToolRoutingResult = {
  toolNames: Set<string>;
  routedDomains: string[];
};

export function selectTurnToolSubset(params: {
  userPrompt: string;
  hasImages?: boolean;
  activePage?: string;
  surface?: AssistantSurface;
  enableOrdisPerform?: boolean;
  enableRivenCompare?: boolean;
  previouslyUsedTools?: readonly string[];
  allToolNames: readonly string[];
  alwaysIncludeToolNames?: readonly string[];
}): TurnToolRoutingResult {
  const available = new Set(params.allToolNames);
  const selected = new Set<string>();
  const routedDomains: string[] = [];

  const addIfAvailable = (name: string) => {
    if (available.has(name)) {
      selected.add(name);
    }
  };

  for (const core of CORE_ALWAYS_ON_TOOLS) {
    addIfAvailable(core);
  }

  if (params.enableOrdisPerform) {
    addIfAvailable('ordis_perform');
  }

  for (const extra of params.alwaysIncludeToolNames ?? []) {
    addIfAvailable(extra);
  }

  for (const prev of params.previouslyUsedTools ?? []) {
    addIfAvailable(prev);
  }

  const prompt = (params.userPrompt ?? '').trim();
  const activePage = (params.activePage ?? '').trim().toLowerCase();

  // Direct mention of any exact tool name always includes it.
  if (prompt) {
    for (const toolName of available) {
      if (prompt.includes(toolName)) {
        selected.add(toolName);
      }
    }
  }

  for (const rule of DOMAIN_RULES) {
    const matchedPrompt = prompt.length > 0 && rule.promptRe.test(prompt);
    const matchedPage =
      Boolean(activePage) &&
      Array.isArray(rule.pages) &&
      (rule.pages as readonly string[]).includes(activePage);
    const matchedImages = Boolean(params.hasImages && rule.includeOnImages);

    if (matchedPrompt || matchedPage || matchedImages) {
      let addedAny = false;
      for (const t of rule.tools) {
        if (t === 'compare_riven_rolls' && params.enableRivenCompare === false) {
          continue;
        }
        if (available.has(t)) {
          selected.add(t);
          addedAny = true;
        }
      }
      if (addedAny) {
        routedDomains.push(rule.domain);
      }
    }
  }

  if (prompt.length >= 110 && available.has('delegate_subtask') && !selected.has('delegate_subtask')) {
    selected.add('delegate_subtask');
    routedDomains.push('subtask_delegate');
  }

  return {
    toolNames: selected,
    routedDomains,
  };
}
