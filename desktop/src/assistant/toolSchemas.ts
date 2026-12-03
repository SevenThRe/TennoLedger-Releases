/**
 * Canonical 10 cohesive, well-described Zod tool schemas for Ordis AI Copilot.
 * Designed for high first-try Tool Calling accuracy across frontier and smaller/local models
 * (DeepSeek, Qwen, GLM, Ollama, OpenAI, Anthropic, Gemini) while delegating execution
 * to TennoLedger's deterministic engines.
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import { z } from 'zod';
import {
  ORDIS_DIRECTOR_ACTIONS,
  ORDIS_DIRECTOR_MOODS,
  ORDIS_DIRECTOR_PROP_NAMES,
  ORDIS_DIRECTOR_SOUNDS,
} from '../ordisDirectorModel.ts';
import {
  executeAssistantTool,
  type AssistantContext,
  type AssistantToolHooks,
  type AssistantToolName,
  type AssistantToolResponse,
} from '../assistantModel.ts';

export const CANONICAL_COHESIVE_TOOL_NAMES = [
  'search_catalog',
  'query_account',
  'query_world',
  'plan_farming_and_mastery',
  'plan_relics_and_economy',
  'market_read',
  'propose_market_orders',
  'manage_todos',
  'app_control',
  'resolve_wiki',
] as const;

export type CanonicalCohesiveToolName = (typeof CANONICAL_COHESIVE_TOOL_NAMES)[number];

export const COHESIVE_TOOL_NAMES = [
  ...CANONICAL_COHESIVE_TOOL_NAMES,
  'web_search',
  'propose_build_loadout',
  'prepare_missing_purchases',
  'manage_loadouts',
] as const;

export type CohesiveToolName = (typeof COHESIVE_TOOL_NAMES)[number];

/**
 * Progressive-disclosure tools that are NOT sent on normal queries (zero permanent schema bloat),
 * and are only attached dynamically when the user's intent explicitly requires them.
 */
export const ON_DEMAND_TOOL_NAMES = ['ordis_perform'] as const;
export type OnDemandToolName = (typeof ON_DEMAND_TOOL_NAMES)[number];

export const searchCatalogSchema = z.object({
  itemId: z
    .string()
    .optional()
    .describe('Exact Lotus itemId (e.g. "/Lotus/Powersuits/...") to inspect full stats, abilities, recipe, drops, relics, price, and Wiki.'),
  queries: z
    .array(z.string().min(1))
    .max(8)
    .optional()
    .describe('Chinese or English item search terms (e.g. ["绝路 Prime", "Wisp Prime"]).'),
  category: z
    .string()
    .optional()
    .describe('Optional category filter such as Warframes, Primary, Secondary, Melee, Mods, Resources, Relics.'),
  detail: z
    .boolean()
    .optional()
    .describe('Set true when querying a single item to include full stats, recipe parts, drop tables, relics, and market price.'),
  limit: z.number().int().min(1).max(20).optional().describe('Maximum items to return (default 10, max 20).'),
  lang: z.enum(['auto', 'zh', 'en']).optional().describe('Preferred display language.'),
});

export const queryAccountSchema = z.object({
  section: z
    .enum(['balances', 'stock', 'foundry', 'vendors', 'rivens', 'shards', 'mods', 'ledger'])
    .describe(
      'Account dataset: balances (Plat/Credits/Endo/Ducats/Aya/Void Traces/Stela/MR), stock (owned items/favorites/unmastered), foundry (pending & claimable craft queue with completion timers), vendors (live Teshin/Acrithis/Bird 3/Palladino/Tenet/Coda & Steel Path weekly rotation), rivens (Riven stash with disposition & roll grades), shards (Archon Shards & fusion capacities), mods (Mod inventory), ledger (trade P&L & date-filtered trade history).',
    ),
  queries: z
    .array(z.string().min(1))
    .max(8)
    .optional()
    .describe('Optional item/weapon/partner/vendor filter keywords.'),
  ownedOnly: z.boolean().optional().describe('Only return items currently owned (qty > 0).'),
  favoriteOnly: z.boolean().optional().describe('Only return favorited/tracked items.'),
  veiled: z.boolean().optional().describe('For section="rivens": true=veiled only, false=unveiled only.'),
  status: z
    .string()
    .optional()
    .describe('Optional status filter (e.g. "claimable"|"crafting" for foundry; "sale"|"purchase" for ledger).'),
  days: z
    .number()
    .int()
    .min(1)
    .max(3650)
    .optional()
    .describe('For section="ledger": filter trades within the last N days.'),
  since: z
    .string()
    .optional()
    .describe('For section="ledger": inclusive ISO date/timestamp lower bound (e.g. "2026-11-01").'),
  until: z
    .string()
    .optional()
    .describe('For section="ledger": inclusive ISO date/timestamp upper bound (e.g. "2026-11-30").'),
  sortBy: z
    .string()
    .optional()
    .describe('Sort field (e.g. price, owned, disposition, grade, platinum, ts).'),
  sortDir: z.enum(['asc', 'desc']).optional().describe('Sort order (default desc).'),
  limit: z.number().int().min(1).max(100).optional().describe('Maximum rows to return (default 12, or 20 for ledger, max 100).'),
  lang: z.enum(['auto', 'zh', 'en']).optional().describe('Preferred display language.'),
});

export const queryWorldSchema = z.object({
  section: z
    .enum(['daily_brief', 'resurgence', 'baro'])
    .describe(
      'World telemetry section: daily_brief (open-world cycles, Arbitration, Fissures, Bounties, Circuit, Daily Standing, prioritized brief), resurgence (Varzia Prime Resurgence rotation & Aya relic offers), baro (Baro KiTeer Void Trader status & manifest).',
    ),
  queries: z
    .array(z.string().min(1))
    .max(6)
    .optional()
    .describe('Optional keyword filter for Baro or Resurgence offers.'),
  limit: z.number().int().min(1).max(25).optional().describe('Maximum entries to return.'),
  lang: z.enum(['auto', 'zh', 'en']).optional().describe('Preferred display language.'),
});

export const planFarmingAndMasterySchema = z.object({
  goalType: z
    .enum(['farming_route', 'mastery_rank', 'open_world_mining', 'mods_endo'])
    .describe(
      'Deterministic optimization engine: farming_route (missing crafting materials & overlapping farm nodes), mastery_rank (fastest Mastery XP picks: ready/relics/cheapest), open_world_mining (Cetus/Vallis/Deimos minerals & missing blueprints), mods_endo (Mod upgrade budget & duplicate dissolve Endo).',
    ),
  itemIds: z
    .array(z.string().min(1))
    .max(15)
    .optional()
    .describe('Optional target Lotus itemIds (for farming_route or mods_endo).'),
  useFavoritesIfEmpty: z
    .boolean()
    .optional()
    .describe('For farming_route: use player tracked favorites when itemIds is empty (default true).'),
  mode: z
    .string()
    .optional()
    .describe('Sub-mode: for mastery_rank ("all"|"ready"|"relics"|"cheapest"), for open_world_mining ("favorites"|"unmastered_weapons"|"unmastered_all"), for mods_endo ("upgrade"|"dissolve"|"both").'),
  category: z.string().optional().describe('Optional equipment category filter (e.g. Warframes, Primary).'),
  includeForma: z.boolean().optional().describe('For mastery_rank: include Kuva/Tenet/Coda rank-40 Forma XP.'),
  keepDuplicates: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('For mods_endo dissolve: how many spare copies of each mod to keep (default 1).'),
  limit: z.number().int().min(1).max(25).optional().describe('Maximum recommendations to return.'),
  lang: z.enum(['zh', 'en']).optional().describe('Preferred display language.'),
});

export const planRelicsAndEconomySchema = z.object({
  analysisType: z
    .enum(['aya_exchange', 'relic_advisor', 'relic_target', 'baro_value', 'inventory_value'])
    .describe(
      'Deterministic economy engine: aya_exchange (exact Aya -> Prime Resurgence Relic 4-man Radshare E[max] vs Intact vs Direct Sell Plat/Aya optimizer), relic_advisor (best owned relics to crack for Plat/Ducats/favorites), relic_target (find which relics drop a target Prime item), baro_value (Baro Plat per 100 Ducats ranking), inventory_value (complete sellable Prime sets & duplicate liquid Plat audit).',
    ),
  era: z
    .enum(['Lith', 'Meso', 'Neo', 'Axi', 'Requiem'])
    .optional()
    .describe('Filter relics by Void Era.'),
  vaulted: z.enum(['all', 'yes', 'no']).optional().describe('Filter relics by vaulted status.'),
  ownedOnly: z.boolean().optional().describe('Only consider owned relics (default true for relic_advisor).'),
  targetQuery: z
    .string()
    .optional()
    .describe('For relic_target: Chinese or English name of the desired Prime item/part.'),
  targetItemId: z.string().optional().describe('For relic_target: exact Lotus itemId.'),
  sortBy: z
    .enum(['platinum', 'ducats', 'owned', 'missing_favorites'])
    .optional()
    .describe('Sorting metric for relic_advisor.'),
  minPrice: z.number().min(0).optional().describe('Minimum Platinum threshold for inventory_value.'),
  limit: z.number().int().min(1).max(25).optional().describe('Maximum entries to return.'),
  lang: z.enum(['zh', 'en']).optional().describe('Preferred display language.'),
});

export const marketReadSchema = z.object({
  kind: z
    .enum(['book', 'my_orders', 'riven_search', 'my_auctions'])
    .describe(
      'book: fetch live Warframe.market in-game lowest sell, highest buy, spread, and suggested competitive price; my_orders: fetch user active WM orders (optionally checking undercuts); riven_search: search live WM Riven auctions by weapon/stats; my_auctions: fetch user WM Riven contracts.',
    ),
  query: z.string().optional().describe('Item name for kind="book", or weapon name for kind="riven_search".'),
  slug: z.string().optional().describe('For kind="book": exact Warframe.market URL slug (e.g. "rubico_prime_set").'),
  itemId: z.string().optional().describe('For kind="book": Lotus itemId.'),
  rank: z.number().int().min(0).max(100).optional().describe('Mod/Arcane rank filter (e.g. 0 or 5 or 10).'),
  subtype: z.string().optional().describe('Relic refinement (intact/radiant) or item subtype.'),
  orderType: z.enum(['all', 'sell', 'buy']).optional().describe('For kind="my_orders": filter by sell/buy.'),
  checkUndercuts: z
    .boolean()
    .optional()
    .describe('For kind="my_orders": set true to inspect live books and detect undercut sell orders.'),
  maxUndercutChecks: z.number().int().min(1).max(8).optional().describe('Max orders to undercut-check (default 6, max 8).'),
  weapon: z.string().optional().describe('For kind="riven_search": weapon name or WM weapon slug (e.g. "Torid", "torid").'),
  positiveStats: z.array(z.string().min(1)).max(3).optional().describe('For kind="riven_search": up to 3 required positive stat slugs/names.'),
  negativeStats: z.array(z.string().min(1)).max(3).optional().describe('For kind="riven_search": negative stat slug/name filter.'),
  masteryRankMin: z.number().int().min(0).max(18).optional().describe('For kind="riven_search": minimum Mastery Rank.'),
  masteryRankMax: z.number().int().min(0).max(18).optional().describe('For kind="riven_search": maximum Mastery Rank.'),
  reRollsMin: z.number().int().min(0).max(999999).optional().describe('For kind="riven_search": minimum reroll count.'),
  reRollsMax: z.number().int().min(0).max(999999).optional().describe('For kind="riven_search": maximum reroll count.'),
  polarity: z
    .enum(['madurai', 'vazarin', 'naramon', 'zenurik', 'unairu', 'penjaga'])
    .optional()
    .describe('For kind="riven_search": Riven polarity filter.'),
  buyoutPolicy: z
    .enum(['direct', 'with', 'without'])
    .optional()
    .describe('For kind="riven_search": buyout policy filter.'),
  sortBy: z
    .enum(['price_asc', 'price_desc'])
    .optional()
    .describe('For kind="riven_search": sort order (default price_asc).'),
  limit: z.number().int().min(1).max(50).optional().describe('For riven_search/my_auctions: max auctions to return.'),
  lang: z.enum(['zh', 'en']).optional().describe('Preferred display language.'),
});

export const proposeMarketOrdersSchema = z.object({
  operations: z
    .array(
      z.object({
        kind: z
          .enum(['create', 'update', 'delete', 'close', 'set_all_visibility'])
          .describe('Order operation kind.'),
        orderId: z.string().optional().describe('Required for update/delete/close: exact WM orderId from market_read(my_orders).'),
        wfmItemId: z.string().optional().describe('Optional exact WFM item ID for create.'),
        slug: z.string().optional().describe('WFM item slug for create (e.g. "wisp_prime_set").'),
        lotusItemId: z.string().optional().describe('Optional Lotus itemId for create.'),
        query: z.string().optional().describe('Chinese or English item name for create when slug is unknown.'),
        orderType: z.enum(['sell', 'buy']).optional().describe('Required for create: sell or buy.'),
        platinum: z.number().int().min(1).max(800000).optional().describe('Unit price in Platinum (required for create; optional for update).'),
        quantity: z.number().int().min(1).max(9998).optional().describe('Quantity (default 1 for create; optional for update/close).'),
        visible: z.boolean().optional().describe('Visibility flag (required for set_all_visibility; optional for create/update).'),
        rank: z.number().int().min(0).max(100).optional().describe('Mod/Arcane rank for create/update.'),
        subtype: z.string().optional().describe('Relic refinement or subtype.'),
        charges: z.number().int().min(0).max(100).optional().describe('Parazon/Req mod charges.'),
        amberStars: z.number().int().min(0).max(100).optional().describe('Ayatan Amber stars.'),
        cyanStars: z.number().int().min(0).max(100).optional().describe('Ayatan Cyan stars.'),
        perTrade: z.number().int().min(1).max(6).optional().describe('Bulk per-trade bundle size.'),
        reason: z.string().optional().describe('Short reason shown to the user on the review card (e.g. "Match lowest sell -1p").'),
      }),
    )
    .min(1)
    .max(10)
    .describe('List of 1 to 10 Warframe.market order operations for human review before execution.'),
  lang: z.enum(['zh', 'en']).optional().describe('Preferred display language.'),
});

export const manageTodosSchema = z.object({
  action: z
    .enum(['list', 'add', 'update', 'increment', 'complete', 'remove', 'reorder'])
    .describe('Tactical TodoList operation.'),
  todoId: z.string().optional().describe('Required for update/increment/complete/remove/reorder.'),
  title: z.string().optional().describe('Required for add: concise task title (e.g. "今日三傻 10 连").'),
  notes: z.string().optional().describe('Optional task notes.'),
  category: z
    .enum(['eidolon', 'bounty', 'arbitration', 'farming', 'mastery', 'relic', 'daily', 'custom'])
    .optional()
    .describe('Task category badge.'),
  priority: z.number().int().min(0).max(200).optional().describe('Sort priority (lower appears first).'),
  target: z.number().int().min(1).max(9999).optional().describe('Goal target count (default 1).'),
  current: z.number().int().min(0).max(9999).optional().describe('Current completed count.'),
  delta: z.number().int().optional().describe('For action="increment": count delta (default +1).'),
  completed: z.boolean().optional().describe('For action="complete": set completion state.'),
  resetPolicy: z.enum(['none', 'daily', 'weekly']).optional().describe('Auto-reset cadence.'),
  notifyEnabled: z.boolean().optional().describe('Send Windows toast + Ordis alert when trigger window opens.'),
  linkedItemId: z.string().optional().describe('Optional linked Lotus itemId.'),
  trigger: z
    .object({
      kind: z
        .enum(['always', 'cycle', 'bounty_reward', 'arbitration', 'fissure', 'reward_mission'])
        .describe('Live world trigger type.'),
      cycleId: z.enum(['cetus', 'earth', 'vallis', 'cambion', 'zariman', 'duviri']).optional().describe('For kind="cycle": open-world hub.'),
      targetState: z.string().optional().describe('For kind="cycle": e.g. "night", "warm", "fass".'),
      query: z.string().optional().describe('Reward/mission keyword for bounty_reward or reward_mission.'),
      itemId: z.string().optional().describe('Specific reward itemId for bounty_reward.'),
      syndicateTag: z.string().optional().describe('Syndicate tag for bounty_reward.'),
      tiers: z.array(z.string()).optional().describe('Arbitration rating tiers (e.g. ["S", "A"]).'),
      nodeQuery: z.string().optional().describe('Node keyword for arbitration/fissure.'),
      tier: z.string().optional().describe('Fissure era (Lith/Meso/Neo/Axi/Omnia).'),
      steelPath: z.boolean().optional().describe('Filter Steel Path fissures.'),
      missionType: z.string().optional().describe('Mission type (e.g. Capture, Cascade, Survival).'),
      rewardCategory: z.enum(['catalyst', 'reactor', 'exilus', 'weapon', 'any']).optional().describe('For kind="reward_mission".'),
    })
    .optional()
    .describe('Optional live Origin System window trigger (e.g. Cetus Night for Eidolons).'),
  targetIndex: z.number().int().min(0).max(200).optional().describe('For action="reorder": destination index.'),
  lang: z.enum(['zh', 'en']).optional().describe('Preferred display language.'),
});

export const appControlSchema = z.object({
  kind: z
    .enum(['favorite', 'navigate', 'set_market_status'])
    .describe('favorite: list/add/remove tracked favorite items; navigate: switch TennoLedger page/sub-view or open a WM trade modal; set_market_status: update Warframe.market online presence status.'),
  action: z.enum(['list', 'add', 'remove']).optional().describe('Required for kind="favorite".'),
  itemIds: z.array(z.string().min(1)).optional().describe('Exact Lotus itemIds for favorite add/remove.'),
  queries: z.array(z.string().min(1)).optional().describe('Item names for favorite add/remove.'),
  page: z
    .enum([
      'foundry',
      'mastery',
      'inventory',
      'relic',
      'resources',
      'planner',
      'rivens',
      'market',
      'analytics',
      'arbitrations',
      'bounties',
      'overview',
      'world',
      'help',
    ])
    .optional()
    .describe('Target page for kind="navigate".'),
  view: z.string().optional().describe('Optional sub-view (e.g. orders/contracts, mining/shards, mods/endo, unveiled/veiled).'),
  openMarketItemId: z.string().optional().describe('Open WM trade modal directly for this Lotus itemId.'),
  openMarketQuery: z.string().optional().describe('Open WM trade modal directly by searching this item name.'),
  status: z
    .enum(['ingame', 'online', 'invisible', 'auto'])
    .optional()
    .describe('Required for kind="set_market_status": target Warframe.market presence status.'),
  lang: z.enum(['zh', 'en']).optional().describe('Preferred display language.'),
});

export const resolveWikiSchema = z.object({
  itemId: z.string().optional().describe('Exact Lotus itemId.'),
  query: z.string().optional().describe('Chinese or English item name.'),
  lang: z.enum(['auto', 'zh', 'en']).optional().describe('Preferred Wiki language (zh -> Huiji Wiki, en -> Official Wiki).'),
  openBrowser: z
    .boolean()
    .optional()
    .describe('Set true ONLY when the user explicitly asks to open the page in their external browser.'),
});

export const webSearchSchema = z.object({
  query: z
    .string()
    .min(1)
    .max(200)
    .describe('Warframe search query (e.g. "Torid Incarnon steel path build", "毒妈 钢铁 配卡").'),
  siteFocus: z
    .enum(['all', 'builds', 'overframe', 'bilibili', 'youtube', 'wiki'])
    .optional()
    .describe('Focus search scope (default "builds" for loadout queries, "wiki" for mechanics).'),
  maxResults: z.number().int().min(1).max(10).optional().describe('Maximum search results (default 6).'),
  lang: z.enum(['zh', 'en']).optional().describe('Preferred search language.'),
});

const loadoutSlotInputSchema = z.object({
  name: z.string().optional().describe('Chinese or English Mod/Arcane name (e.g. "镀层膛室", "Galvanized Chamber").'),
  itemId: z.string().optional().describe('Optional exact Lotus itemId if already known.'),
  rivenId: z
    .string()
    .optional()
    .describe('Optional exact player Riven stash ID (from query_account(section="rivens")) to bind into this mod slot.'),
  rank: z.number().int().min(0).max(10).optional().describe('Target Mod/Arcane rank (omit for max rank).'),
  slotPolarity: z
    .enum(['none', 'madurai', 'vazarin', 'naramon', 'zenurik', 'unairu', 'umbra', 'aura', 'universal'])
    .optional()
    .describe('Optional slot polarity if Forma-polarized.'),
});

export const proposeBuildLoadoutSchema = z.object({
  equipmentId: z.string().optional().describe('Exact Lotus equipment itemId if known.'),
  equipmentQuery: z
    .string()
    .optional()
    .describe('Equipment name in Chinese or English (Warframe, Primary, Secondary, Melee, Sentinel, Companion/Pet, Sentinel Weapon, Archwing/Archgun/Archmelee, Necramech, Amp, K-Drive, Plexus).'),
  title: z.string().optional().describe('Concise build title (e.g. "托里德灵化 · 钢铁腐蚀爆伤").'),
  sourceLabel: z.string().optional().describe('Source attribution label (e.g. "Overframe", "Bilibili", "玩家截图导入", "Ordis 推荐").'),
  sourceUrl: z.string().optional().describe('Optional verified reference URL from web_search.'),
  notes: z.string().optional().describe('Brief tactical notes, Helminth/Incarnon evolution tips, or caveats.'),
  hasCatalystOrReactor: z.boolean().optional().describe('Whether Orokin Catalyst/Reactor is installed (default true).'),
  auraOrStance: loadoutSlotInputSchema.optional().describe('Aura (Warframe), Stance (Melee), or Posture (Beast Claw) mod.'),
  exilus: loadoutSlotInputSchema.optional().describe('Exilus mod (Warframe/Weapon).'),
  mods: z
    .array(loadoutSlotInputSchema)
    .min(1)
    .max(10)
    .describe('Main mod slots (up to 8 for Warframe/Weapons/Arch, up to 10 for Companions/Sentinels).'),
  arcanes: z
    .array(
      z.object({
        name: z.string().optional().describe('Arcane Chinese or English name.'),
        itemId: z.string().optional().describe('Exact Arcane itemId if known.'),
        rank: z.number().int().min(0).max(5).optional().describe('Target Arcane rank (default 5).'),
      }),
    )
    .max(2)
    .optional()
    .describe('Arcane slots (up to 2 for Warframes, 1 for Primary/Secondary/Melee).'),
});

export const prepareMissingPurchasesSchema = z.object({
  title: z.string().optional().describe('Shopping queue title (e.g. "托里德配卡缺卡采购清单").'),
  items: z
    .array(
      z.object({
        itemId: z.string().optional().describe('Exact Lotus itemId of the missing Mod or Arcane.'),
        name: z.string().optional().describe('Chinese or English name of the missing Mod or Arcane.'),
        slug: z.string().optional().describe('Optional exact Warframe.market URL slug.'),
        rankMode: z.enum(['r0', 'max']).optional().describe('Default "r0" (rank 0) unless user explicitly asks for max rank.'),
      }),
    )
    .min(1)
    .max(10)
    .describe('Tradable missing Mods/Arcanes to fetch live lowest Warframe.market in-game sellers for.'),
});

export const manageLoadoutsSchema = z
  .object({
    action: z
      .enum(['list', 'compare', 'save', 'rename', 'delete'])
      .describe(
        'list: read saved build loadouts; compare: side-by-side comparison of up to 3 saved loadouts; save: save/update a build loadout (via shareCode or loadout payload); rename: rename a saved loadout by loadoutId + title; delete: delete a saved loadout by loadoutId.',
      ),
    query: z
      .string()
      .max(120)
      .optional()
      .describe('Optional keyword filter matching loadout title, equipment name, or source label.'),
    loadoutIds: z
      .array(z.string().min(1))
      .max(3)
      .optional()
      .describe('For action="compare": up to 3 saved loadout IDs to compare side by side.'),
    loadoutId: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('Required for action="rename" or "delete"; optional for action="save" to overwrite an existing ID.'),
    title: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('Required for action="rename"; optional title override for action="save".'),
    shareCode: z
      .string()
      .max(4000)
      .optional()
      .describe('For action="save": TLB1:... share code to decode and save.'),
    loadout: proposeBuildLoadoutSchema
      .optional()
      .describe('For action="save": structured build loadout input when shareCode is omitted.'),
  })
  .superRefine((val, ctx) => {
    if (val.action === 'rename') {
      if (!val.loadoutId?.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['loadoutId'],
          message: 'loadoutId is required for action="rename"',
        });
      }
      if (!val.title?.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['title'],
          message: 'title is required for action="rename"',
        });
      }
    } else if (val.action === 'delete') {
      if (!val.loadoutId?.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['loadoutId'],
          message: 'loadoutId is required for action="delete"',
        });
      }
    } else if (val.action === 'save') {
      if (!val.shareCode?.trim() && !val.loadout) {
        ctx.addIssue({
          code: 'custom',
          path: ['loadout'],
          message: 'Either shareCode or loadout is required for action="save"',
        });
      }
    }
  });

export const ordisPerformStepSchema = z.object({
  mood: z
    .enum(ORDIS_DIRECTOR_MOODS)
    .optional()
    .describe('Ordis expression/posture: idle, curious, ready, thinking, glitch, happy, smug (cheeky taunt), comfort (warm empathy).'),
  action: z
    .enum(ORDIS_DIRECTOR_ACTIONS)
    .optional()
    .describe('One-shot Rive performance: startle_wake, spin_joy, idle_glitch, prop_juggle, prop_dunk (Grineer hoop), screen_bonk, scan_beam, alert_pulse, void_portal_blink (Nova Worm Hole), look_around, patrol_hop.'),
  prop: z
    .enum(ORDIS_DIRECTOR_PROP_NAMES)
    .optional()
    .describe('Warframe currency texture for prop_juggle / prop_dunk: platinum, ducats, endo, or kuva.'),
  turnX: z
    .number()
    .min(-1)
    .max(1)
    .optional()
    .describe('Direct 2.5D head/body horizontal turn (-1 full left to +1 full right) for custom non-preset choreography.'),
  lookY: z
    .number()
    .min(-1)
    .max(1)
    .optional()
    .describe('Direct vertical gaze/lid pitch (-1 look up to +1 look down) for custom choreography.'),
  diveTilt: z
    .number()
    .min(-1)
    .max(1)
    .optional()
    .describe('Direct flight banking/wing-sweep tilt (-1 left bank to +1 right bank) for custom choreography.'),
  facing: z.enum(['left', 'right']).optional().describe('Explicit facing direction for this beat.'),
  blink: z.boolean().optional().describe('Trigger a crisp eye blink at the start of this beat.'),
  sound: z
    .enum(ORDIS_DIRECTOR_SOUNDS)
    .optional()
    .describe('Optional paired procedural Web Audio SFX cue.'),
  durationMs: z
    .number()
    .int()
    .min(180)
    .max(4500)
    .optional()
    .describe('Duration of this choreography beat in milliseconds (180..4500).'),
});

export const ordisPerformSchema = ordisPerformStepSchema.extend({
  sequence: z
    .array(ordisPerformStepSchema)
    .min(1)
    .max(6)
    .optional()
    .describe('Optional multi-beat custom choreography (1 to 6 sequential beats combining turnX, lookY, diveTilt, blink, moods, and actions beyond single presets).'),
  caption: z
    .string()
    .max(120)
    .optional()
    .describe('Optional brief floating companion caption to accompany the performance.'),
});

export const COHESIVE_TOOL_SCHEMAS = {
  search_catalog: searchCatalogSchema,
  query_account: queryAccountSchema,
  query_world: queryWorldSchema,
  plan_farming_and_mastery: planFarmingAndMasterySchema,
  plan_relics_and_economy: planRelicsAndEconomySchema,
  market_read: marketReadSchema,
  propose_market_orders: proposeMarketOrdersSchema,
  manage_todos: manageTodosSchema,
  app_control: appControlSchema,
  resolve_wiki: resolveWikiSchema,
  web_search: webSearchSchema,
  propose_build_loadout: proposeBuildLoadoutSchema,
  prepare_missing_purchases: prepareMissingPurchasesSchema,
  manage_loadouts: manageLoadoutsSchema,
} as const;

export const ON_DEMAND_TOOL_SCHEMAS = {
  ordis_perform: ordisPerformSchema,
} as const;

/**
 * Translates a cohesive tool call into the underlying canonical TennoLedger engine call,
 * preserving full compatibility with `extractAssistantCardsFromToolResults` and all deterministic tests.
 */
export function mapCohesiveToolToCanonical(
  toolName: CanonicalCohesiveToolName,
  rawArgs: Record<string, unknown>,
): { canonicalTool: AssistantToolName; canonicalArgs: Record<string, unknown> } {
  switch (toolName) {
    case 'search_catalog': {
      const { category, ...rest } = rawArgs;
      return {
        canonicalTool: 'query_data',
        canonicalArgs: {
          dataset: 'catalog',
          ...rest,
          ...(typeof category === 'string' && category.trim()
            ? { where: { category: category.trim() } }
            : {}),
        },
      };
    }

    case 'query_account': {
      const section = String(rawArgs.section ?? 'balances');
      const dataset =
        section === 'balances' || section === 'stock'
          ? 'inventory'
          : (section as 'foundry' | 'vendors' | 'rivens' | 'shards' | 'mods' | 'ledger');
      const where: Record<string, unknown> = {};
      if (typeof rawArgs.ownedOnly === 'boolean') where.ownedOnly = rawArgs.ownedOnly;
      if (typeof rawArgs.favoriteOnly === 'boolean') where.favoriteOnly = rawArgs.favoriteOnly;
      if (typeof rawArgs.veiled === 'boolean') where.veiled = rawArgs.veiled;
      if (typeof rawArgs.status === 'string' && rawArgs.status.trim()) where.status = rawArgs.status.trim();
      if (typeof rawArgs.days === 'number' && Number.isFinite(rawArgs.days)) where.days = rawArgs.days;
      if (typeof rawArgs.since === 'string' && rawArgs.since.trim()) where.since = rawArgs.since.trim();
      if (typeof rawArgs.until === 'string' && rawArgs.until.trim()) where.until = rawArgs.until.trim();
      return {
        canonicalTool: 'query_data',
        canonicalArgs: {
          dataset,
          ...(rawArgs.queries ? { queries: rawArgs.queries } : {}),
          ...(Object.keys(where).length > 0 ? { where } : {}),
          ...(rawArgs.sortBy ? { sortBy: rawArgs.sortBy } : {}),
          ...(rawArgs.sortDir ? { sortDir: rawArgs.sortDir } : {}),
          ...(rawArgs.limit !== undefined ? { limit: rawArgs.limit } : {}),
          ...(rawArgs.lang ? { lang: rawArgs.lang } : {}),
        },
      };
    }

    case 'query_world': {
      const section = String(rawArgs.section ?? 'daily_brief');
      const dataset = section === 'daily_brief' ? 'world' : section;
      return {
        canonicalTool: 'query_data',
        canonicalArgs: {
          dataset,
          ...(rawArgs.queries ? { queries: rawArgs.queries } : {}),
          ...(rawArgs.limit !== undefined ? { limit: rawArgs.limit } : {}),
          ...(rawArgs.lang ? { lang: rawArgs.lang } : {}),
        },
      };
    }

    case 'plan_farming_and_mastery': {
      const goalType = String(rawArgs.goalType ?? 'farming_route');
      const domain =
        goalType === 'farming_route'
          ? 'farming'
          : goalType === 'mastery_rank'
            ? 'mastery'
            : goalType === 'open_world_mining'
              ? 'mining'
              : 'mods_endo';
      const { goalType: _ignored, ...rest } = rawArgs;
      let normalizedMode = rest.mode;
      if (typeof normalizedMode === 'string') {
        if (domain === 'mining') {
          if (normalizedMode === 'unmastered') normalizedMode = 'unmastered_weapons';
          else if (normalizedMode === 'all') normalizedMode = 'unmastered_all';
        } else if (domain === 'mods_endo') {
          if (normalizedMode === 'budget') normalizedMode = 'upgrade';
        }
      }
      return {
        canonicalTool: 'run_planner',
        canonicalArgs: {
          domain,
          ...rest,
          ...(normalizedMode !== undefined ? { mode: normalizedMode } : {}),
        },
      };
    }

    case 'plan_relics_and_economy': {
      const analysisType = String(rawArgs.analysisType ?? 'aya_exchange');
      const domain =
        analysisType === 'relic_advisor' || analysisType === 'relic_target'
          ? 'relics'
          : analysisType;
      const { analysisType: _ignored, ...rest } = rawArgs;
      return {
        canonicalTool: 'run_planner',
        canonicalArgs: {
          domain,
          ...rest,
        },
      };
    }

    case 'market_read':
      return { canonicalTool: 'market_read', canonicalArgs: rawArgs };

    case 'propose_market_orders':
      return { canonicalTool: 'propose_market_orders', canonicalArgs: rawArgs };

    case 'manage_todos':
      return {
        canonicalTool: 'app_action',
        canonicalArgs: {
          kind: 'todo',
          ...rawArgs,
        },
      };

    case 'app_control':
      return {
        canonicalTool: 'app_action',
        canonicalArgs: rawArgs,
      };

    case 'resolve_wiki':
      return { canonicalTool: 'resolve_wiki', canonicalArgs: rawArgs };
  }
}

export async function dispatchCohesiveTool(
  ctx: AssistantContext,
  toolName: CanonicalCohesiveToolName,
  args: unknown,
  hooks?: AssistantToolHooks,
): Promise<{
  canonicalTool: AssistantToolName;
  canonicalArgs: Record<string, unknown>;
  result: AssistantToolResponse;
}> {
  const schema = COHESIVE_TOOL_SCHEMAS[toolName];
  const parsed = schema.safeParse(args ?? {});
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const path = firstIssue?.path?.join('.') || 'input';
    const mapped = mapCohesiveToolToCanonical(toolName, {});
    return {
      canonicalTool: mapped.canonicalTool,
      canonicalArgs: mapped.canonicalArgs,
      result: {
        ok: false,
        tool: mapped.canonicalTool,
        error: `Invalid parameter \`${path}\`: ${firstIssue?.message ?? 'validation failed'}`,
      },
    };
  }

  const mapped = mapCohesiveToolToCanonical(toolName, parsed.data as Record<string, unknown>);
  const result = await executeAssistantTool(ctx, mapped.canonicalTool, mapped.canonicalArgs, hooks);
  return {
    canonicalTool: mapped.canonicalTool,
    canonicalArgs: mapped.canonicalArgs,
    result,
  };
}

/**
 * Generates a human-friendly live progress label for a tool call including key arguments,
 * e.g. "查询实时盘口：绝路 Prime 套装" instead of generic "读取 WM 实时行情".
 */
export function formatToolCallSummary(
  toolName: string,
  args: unknown,
  en: boolean,
): string {
  const rec = args && typeof args === 'object' && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : {};
  const firstQuery =
    Array.isArray(rec.queries) && typeof rec.queries[0] === 'string'
      ? rec.queries[0].trim()
      : typeof rec.query === 'string'
        ? rec.query.trim()
        : typeof rec.targetQuery === 'string'
          ? rec.targetQuery.trim()
          : typeof rec.slug === 'string'
            ? rec.slug.trim()
            : '';

  switch (toolName) {
    case 'search_catalog':
      if (firstQuery) return en ? `Searching catalog: ${firstQuery}` : `检索物品目录：${firstQuery}`;
      return en ? 'Inspecting catalog item' : '检索物品目录与详情';

    case 'query_account': {
      const sec = String(rec.section ?? 'balances');
      const map: Record<string, [string, string]> = {
        balances: ['读取账户余额与段位', 'Reading account balances & MR'],
        stock: ['检索个人库存与收藏', 'Querying personal stock'],
        foundry: ['查看铸造厂制作队列与倒计时', 'Checking Foundry craft timers'],
        vendors: ['查看每周商店与轮换清单', 'Checking weekly & rotating vendors'],
        rivens: ['分析紫卡仓库与品质', 'Inspecting Riven stash'],
        shards: ['读取执刑官源力石配置', 'Reading Archon Shards'],
        mods: ['检索 MOD 仓库', 'Querying Mod inventory'],
        ledger: ['分析交易账目与盈亏', 'Analyzing trade ledger'],
      };
      const [zh, english] = map[sec] ?? ['读取本地账户数据', 'Querying account data'];
      return firstQuery ? `${en ? english : zh}：${firstQuery}` : en ? english : zh;
    }

    case 'query_world': {
      const sec = String(rec.section ?? 'daily_brief');
      if (sec === 'resurgence') return en ? 'Checking Prime Resurgence' : '查看当期 Prime 重生轮换';
      if (sec === 'baro') return en ? "Checking Baro Ki'Teer manifest" : '查看虚空商人（巴罗）清单';
      return en ? 'Scanning live Origin System telemetry' : '读取始源星系实时周期与事件';
    }

    case 'plan_farming_and_mastery': {
      const g = String(rec.goalType ?? 'farming_route');
      if (g === 'mastery_rank') return en ? 'Computing Mastery Rank plan' : '计算精通升段最优路径';
      if (g === 'open_world_mining') return en ? 'Planning open-world mining' : '规划开放世界挖矿与蓝图';
      if (g === 'mods_endo') return en ? 'Calculating Mod & Endo budget' : '测算 MOD 升级与分解 Endo';
      return en ? 'Planning overlapping farm routes' : '规划缺口材料与重叠刷图路线';
    }

    case 'plan_relics_and_economy': {
      const a = String(rec.analysisType ?? 'aya_exchange');
      if (a === 'aya_exchange') return en ? 'Optimizing Aya → Resurgence relics' : '测算阿耶换重生核桃期望收益';
      if (a === 'relic_target') {
        return firstQuery
          ? en ? `Finding relics for ${firstQuery}` : `反查掉落遗物：${firstQuery}`
          : en ? 'Finding target relics' : '反查目标遗物';
      }
      if (a === 'baro_value') return en ? 'Ranking Baro Plat/100 Ducats' : '计算巴罗每百杜卡德性价比';
      if (a === 'inventory_value') return en ? 'Auditing sellable Prime sets' : '盘点齐套 Prime 与库存估值';
      return en ? 'Ranking owned Void Relics' : '测算库存遗物开核期望收益';
    }

    case 'market_read':
      if (rec.kind === 'my_orders') {
        return rec.checkUndercuts
          ? en ? 'Checking WM sell orders for undercuts' : '核对 WM 卖单与实时压价'
          : en ? 'Reading active WM orders' : '读取我的 WM 在售订单';
      }
      if (rec.kind === 'riven_search') {
        const w = typeof rec.weapon === 'string' && rec.weapon.trim() ? rec.weapon.trim() : firstQuery;
        return w
          ? en ? `Searching WM Riven auctions: ${w}` : `搜索 WM 紫卡挂牌：${w}`
          : en ? 'Searching WM Riven auctions' : '搜索 WM 紫卡挂牌';
      }
      if (rec.kind === 'my_auctions') {
        return en ? 'Reading my WM Riven contracts' : '读取我的 WM 紫卡合约';
      }
      return firstQuery
        ? en ? `Fetching live WM book: ${firstQuery}` : `查询 WM 实时盘口：${firstQuery}`
        : en ? 'Fetching live WM order book' : '查询 WM 实时盘口';

    case 'propose_market_orders': {
      const count = Array.isArray(rec.operations) ? rec.operations.length : 0;
      return en
        ? `Drafting WM order plan (${count} ops)`
        : `生成 WM 挂单/调价审核方案（${count} 项）`;
    }

    case 'manage_todos': {
      const act = String(rec.action ?? 'list');
      const title = typeof rec.title === 'string' && rec.title.trim() ? `：${rec.title.trim()}` : '';
      if (act === 'add') return en ? `Adding tactical Todo${title}` : `创建战术待办${title}`;
      if (act === 'list') return en ? 'Reading tactical TodoList' : '读取战术待办清单';
      return en ? `Updating tactical Todo (${act})` : `更新战术待办（${act}）`;
    }

    case 'app_control':
      if (rec.kind === 'favorite') {
        return firstQuery
          ? en ? `Updating favorites: ${firstQuery}` : `管理收藏：${firstQuery}`
          : en ? 'Managing favorites' : '管理追踪收藏';
      }
      if (rec.kind === 'set_market_status') {
        const st = typeof rec.status === 'string' ? rec.status : '';
        return st
          ? en ? `Setting WM status: ${st}` : `切换 WM 在线状态：${st}`
          : en ? 'Updating WM online status' : '切换 WM 在线状态';
      }
      return en ? 'Navigating TennoLedger view' : '切换软件视图 / 打开交易';

    case 'resolve_wiki':
      return firstQuery
        ? en ? `Resolving Wiki: ${firstQuery}` : `解析 Wiki 词条：${firstQuery}`
        : en ? 'Resolving verified Wiki links' : '解析已核验 Wiki 链接';

    case 'web_search':
      return firstQuery
        ? en ? `Searching web: ${firstQuery}` : `联网检索攻略/配卡：${firstQuery}`
        : en ? 'Searching web sources' : '联网检索外部攻略';

    case 'propose_build_loadout': {
      const target =
        typeof rec.equipmentQuery === 'string' && rec.equipmentQuery.trim()
          ? rec.equipmentQuery.trim()
          : typeof rec.title === 'string' && rec.title.trim()
            ? rec.title.trim()
            : '';
      return target
        ? en ? `Building loadout card: ${target}` : `生成可视化配卡方案：${target}`
        : en ? 'Validating & rendering Mod loadout' : '核验并生成可视化配卡';
    }

    case 'prepare_missing_purchases': {
      const count = Array.isArray(rec.items) ? rec.items.length : 0;
      return en
        ? `Fetching live WFM sellers (${count} items)`
        : `拉取缺卡实时 WM 最低价卖家（${count} 项）`;
    }

    case 'manage_loadouts': {
      const act = String(rec.action ?? 'list');
      if (act === 'compare') {
        const count = Array.isArray(rec.loadoutIds) ? rec.loadoutIds.length : 0;
        return count > 0
          ? en ? `Comparing ${count} saved loadouts` : `对比 ${count} 套已保存配卡`
          : en ? 'Comparing saved loadouts' : '横向对比已保存配卡';
      }
      if (act === 'save') {
        const label = typeof rec.title === 'string' && rec.title.trim() ? `：${rec.title.trim()}` : '';
        return en ? `Saving loadout${label}` : `保存配卡方案${label}`;
      }
      if (act === 'rename') {
        const label = typeof rec.title === 'string' && rec.title.trim() ? `：${rec.title.trim()}` : '';
        return en ? `Renaming loadout${label}` : `重命名配卡${label}`;
      }
      if (act === 'delete') {
        return en ? 'Deleting saved loadout' : '删除已保存配卡';
      }
      return firstQuery
        ? en ? `Searching saved loadouts: ${firstQuery}` : `检索已保存配卡：${firstQuery}`
        : en ? 'Reading saved loadouts' : '读取已保存配卡列表';
    }

    case 'ordis_perform': {
      const seqLen = Array.isArray(rec.sequence) ? rec.sequence.length : 0;
      if (seqLen > 1) {
        return en
          ? `Choreographing Ordis (${seqLen}-beat performance)`
          : `编排 Ordis 自定义演出（${seqLen} 拍动作）`;
      }
      const act = typeof rec.action === 'string' && rec.action !== 'none' ? rec.action : '';
      const mood = typeof rec.mood === 'string' ? rec.mood : '';
      const detail = [mood, act].filter(Boolean).join(' · ');
      return detail
        ? en ? `Ordis performing: ${detail}` : `Ordis 演出：${detail}`
        : en ? 'Directing Ordis puppet' : '操控 Ordis 人偶表演';
    }

    default:
      return toolName;
  }
}
