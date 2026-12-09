/**
 * Pure capability descriptors for Catalog, Account, World, Planning, Wiki, and Web Search.
 * Zero React/Tauri/DOM/localStorage dependencies (ARCH001 pure model).
 */
import { z } from 'zod';
import {
  executeExtendedAccountQuery,
  executeExtendedAppControl,
  executeExtendedMarketRead,
  type AppCapabilitiesHooks,
} from '../appCapabilitiesModel.ts';
import {
  executeAssistantTool,
  normalizeCatalogCategory,
  type AssistantAppPage,
  type AssistantContext,
  type AssistantToolHooks,
  type AssistantToolName,
  type AssistantToolResponse,
} from '../../assistantModel.ts';
import { searchText } from '../../searchText.ts';
import type {
  AssistantExtendedToolResponse,
  AssistantToolRunRecord,
} from '../../assistantConfigModel.ts';
import type {
  CapabilityExecutionContext,
  CapabilityExecutionResult,
  OrdisCapabilityDescriptor,
} from '../capabilityRegistryModel.ts';

export const searchCatalogSchema = z.object({
  itemId: z
    .string()
    .optional()
    .describe(
      'Exact Lotus itemId (e.g. "/Lotus/Powersuits/...") to inspect full stats, abilities, recipe, drops, relics, price, and Wiki.',
    ),
  queries: z
    .array(z.string().min(1))
    .max(8)
    .optional()
    .describe('Chinese or English item search terms (e.g. ["绝路 Prime", "Wisp Prime"]).'),
  category: z
    .string()
    .optional()
    .describe(
      'Optional singular category filter such as warframe, primary, secondary, melee, mod, arcane, resource, component, pet, sentinel, archwing, necramech.',
    ),
  detail: z
    .boolean()
    .optional()
    .describe(
      'Set true when querying a single item to include full stats, recipe parts, drop tables, relics, and market price.',
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(20)
    .optional()
    .describe('Maximum items to return (default 10, max 20).'),
  lang: z.enum(['auto', 'zh', 'en']).optional().describe('Preferred display language.'),
});

export const queryAccountSchema = z.object({
  section: z
    .enum([
      'balances',
      'stock',
      'foundry',
      'vendors',
      'rivens',
      'shards',
      'mods',
      'ledger',
      'inventory_changes',
      'trade_inbox',
      'routine',
    ])
    .describe(
      'Account dataset: balances (Plat/Credits/Endo/Ducats/Aya/Void Traces/Stela/MR + active craft counts summary), stock (owned items/favorites/unmastered with filters), foundry (pending & claimable craft queue with completion timers), vendors (live Teshin/Acrithis/Bird 3/Palladino/Tenet/Coda & Steel Path weekly rotation), rivens (Riven stash with disposition & roll grades), shards (Archon Shards & fusion capacities), mods (Mod inventory), ledger (trade P&L & date-filtered trade history), inventory_changes (recent drops & rank gains since last sync), trade_inbox (recent detected in-game trades), routine (daily/weekly Routine Advisor progress & manual checkoffs).',
    ),
  queries: z
    .array(z.string().min(1))
    .max(8)
    .optional()
    .describe('Optional item/weapon/partner/vendor filter keywords.'),
  category: z
    .string()
    .optional()
    .describe(
      'Optional singular category filter (e.g. warframe, primary, secondary, melee, mod, arcane, component, resource, relic).',
    ),
  ownedOnly: z.boolean().optional().describe('Only return items currently owned (qty > 0).'),
  favoriteOnly: z.boolean().optional().describe('Only return favorited/tracked items.'),
  unmasteredOnly: z.boolean().optional().describe('Only return unmastered equipment/items.'),
  tradeableOnly: z.boolean().optional().describe('Only return Warframe.market tradable items.'),
  minPrice: z.number().min(0).optional().describe('Minimum Platinum price filter.'),
  maxPrice: z.number().min(0).optional().describe('Maximum Platinum price filter.'),
  veiled: z
    .boolean()
    .optional()
    .describe('For section="rivens": true=veiled only, false=unveiled only.'),
  status: z
    .string()
    .optional()
    .describe(
      'Optional status filter (e.g. "claimable"|"crafting" for foundry; "sale"|"purchase" for ledger).',
    ),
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
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Maximum rows to return (default 12, or 20 for ledger, max 100).'),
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
    .describe(
      'Sub-mode: for mastery_rank ("all"|"ready"|"relics"|"cheapest"), for open_world_mining ("favorites"|"unmastered_weapons"|"unmastered_all"), for mods_endo ("upgrade"|"dissolve"|"both").',
    ),
  category: z
    .string()
    .optional()
    .describe('Optional equipment category filter (e.g. warframe, primary, secondary, melee).'),
  includeForma: z
    .boolean()
    .optional()
    .describe('For mastery_rank: include Kuva/Tenet/Coda rank-40 Forma XP.'),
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
  ownedOnly: z
    .boolean()
    .optional()
    .describe('Only consider owned relics (default true for relic_advisor).'),
  targetQuery: z
    .string()
    .optional()
    .describe('For relic_target: Chinese or English name of the desired Prime item/part.'),
  targetItemId: z.string().optional().describe('For relic_target: exact Lotus itemId.'),
  sortBy: z
    .enum(['platinum', 'ducats', 'owned', 'missing_favorites'])
    .optional()
    .describe('Sorting metric for relic_advisor.'),
  minPrice: z
    .number()
    .min(0)
    .optional()
    .describe('Minimum Platinum threshold for inventory_value.'),
  limit: z.number().int().min(1).max(25).optional().describe('Maximum entries to return.'),
  lang: z.enum(['zh', 'en']).optional().describe('Preferred display language.'),
});

export const resolveWikiSchema = z.object({
  itemId: z.string().optional().describe('Exact Lotus itemId.'),
  query: z.string().optional().describe('Chinese or English item name.'),
  lang: z
    .enum(['auto', 'zh', 'en'])
    .optional()
    .describe('Preferred Wiki language (zh -> Huiji Wiki, en -> Official Wiki).'),
  includeSummary: z
    .boolean()
    .optional()
    .describe('Fetch live verified Wiki article text summary & mechanics sections (default true).'),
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

export type CanonicalToolName =
  | 'search_catalog'
  | 'query_account'
  | 'query_world'
  | 'plan_farming_and_mastery'
  | 'plan_relics_and_economy'
  | 'market_read'
  | 'propose_market_orders'
  | 'manage_todos'
  | 'app_control'
  | 'resolve_wiki';

export function extractFirstQuery(rec: Record<string, unknown>): string {
  if (Array.isArray(rec.queries) && typeof rec.queries[0] === 'string') {
    return rec.queries[0].trim();
  }
  if (typeof rec.query === 'string') return rec.query.trim();
  if (typeof rec.targetQuery === 'string') return rec.targetQuery.trim();
  if (typeof rec.slug === 'string') return rec.slug.trim();
  return '';
}

export function mapCanonicalArgs(
  toolName: CanonicalToolName,
  rawArgs: Record<string, unknown>,
): { canonicalTool: AssistantToolName; canonicalArgs: Record<string, unknown> } {
  switch (toolName) {
    case 'search_catalog': {
      const { category, ...rest } = rawArgs;
      const normalizedCategory =
        typeof category === 'string' ? normalizeCatalogCategory(category) : '';
      return {
        canonicalTool: 'query_data',
        canonicalArgs: {
          dataset: 'catalog',
          ...rest,
          ...(normalizedCategory ? { where: { category: normalizedCategory } } : {}),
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
      if (section === 'balances') where.summaryOnly = true;
      if (typeof rawArgs.category === 'string' && rawArgs.category.trim()) {
        const normalizedCategory = normalizeCatalogCategory(rawArgs.category);
        if (normalizedCategory) where.category = normalizedCategory;
      }
      if (typeof rawArgs.ownedOnly === 'boolean') where.ownedOnly = rawArgs.ownedOnly;
      if (typeof rawArgs.favoriteOnly === 'boolean') where.favoriteOnly = rawArgs.favoriteOnly;
      if (typeof rawArgs.unmasteredOnly === 'boolean') where.unmasteredOnly = rawArgs.unmasteredOnly;
      if (typeof rawArgs.tradeableOnly === 'boolean') where.tradeableOnly = rawArgs.tradeableOnly;
      if (typeof rawArgs.minPrice === 'number' && Number.isFinite(rawArgs.minPrice)) {
        where.minPrice = rawArgs.minPrice;
      }
      if (typeof rawArgs.maxPrice === 'number' && Number.isFinite(rawArgs.maxPrice)) {
        where.maxPrice = rawArgs.maxPrice;
      }
      if (typeof rawArgs.veiled === 'boolean') where.veiled = rawArgs.veiled;
      if (typeof rawArgs.status === 'string' && rawArgs.status.trim()) {
        where.status = rawArgs.status.trim();
      }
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

    case 'app_control': {
      const { spotlightTarget: _spotTarget, spotlightLabel: _spotLabel, ...canonicalArgs } = rawArgs;
      return {
        canonicalTool: 'app_action',
        canonicalArgs,
      };
    }

    case 'resolve_wiki': {
      const { includeSummary: _incSummary, ...canonicalArgs } = rawArgs;
      return { canonicalTool: 'resolve_wiki', canonicalArgs };
    }
  }
}

function firstValidHttpUrl(candidates: readonly unknown[]): string {
  for (const cand of candidates) {
    if (typeof cand === 'string') {
      const trimmed = cand.trim();
      if (/^https?:\/\//i.test(trimmed)) return trimmed;
    }
  }
  return '';
}

function extractVerifiedWikiTargetFromRecord(
  rec: Record<string, unknown>,
  lang: 'zh' | 'en',
  fallbackQuery?: string,
): { url: string; title?: string } | null {
  const primaryObj =
    rec.primary && typeof rec.primary === 'object' && !Array.isArray(rec.primary)
      ? (rec.primary as Record<string, unknown>)
      : undefined;
  const alternateObj =
    rec.alternate && typeof rec.alternate === 'object' && !Array.isArray(rec.alternate)
      ? (rec.alternate as Record<string, unknown>)
      : undefined;
  const itemObj =
    rec.item && typeof rec.item === 'object' && !Array.isArray(rec.item)
      ? (rec.item as Record<string, unknown>)
      : undefined;

  const directCandidates =
    lang === 'en'
      ? [
          primaryObj?.url,
          rec.officialUrl,
          rec.enUrl,
          rec.wikiUrlEn,
          rec.primaryUrl,
          rec.preferredUrl,
          rec.url,
          rec.wikiUrl,
          alternateObj?.url,
          rec.huijiUrl,
          rec.zhUrl,
        ]
      : [
          primaryObj?.url,
          rec.huijiUrl,
          rec.zhUrl,
          rec.wikiUrlZh,
          rec.primaryUrl,
          rec.preferredUrl,
          rec.url,
          rec.wikiUrl,
          alternateObj?.url,
          rec.officialUrl,
          rec.enUrl,
        ];
  let url = firstValidHttpUrl(directCandidates);

  if (!url && rec.wiki && typeof rec.wiki === 'object' && !Array.isArray(rec.wiki)) {
    const wikiObj = rec.wiki as Record<string, unknown>;
    url = firstValidHttpUrl(
      lang === 'en'
        ? [wikiObj.en, wikiObj.officialUrl, wikiObj.primaryUrl, wikiObj.url, wikiObj.zh, wikiObj.huijiUrl]
        : [wikiObj.zh, wikiObj.huijiUrl, wikiObj.primaryUrl, wikiObj.url, wikiObj.en, wikiObj.officialUrl],
    );
  }

  if (!url && rec.links) {
    if (Array.isArray(rec.links)) {
      const preferredLink = rec.links.find(
        item =>
          item &&
          typeof item === 'object' &&
          String((item as Record<string, unknown>).lang ?? '').toLowerCase() === lang &&
          typeof (item as Record<string, unknown>).url === 'string',
      ) as Record<string, unknown> | undefined;
      const fallbackLink = rec.links.find(
        item =>
          item &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).url === 'string',
      ) as Record<string, unknown> | undefined;
      url = firstValidHttpUrl([preferredLink?.url, fallbackLink?.url]);
    } else if (typeof rec.links === 'object') {
      const linksObj = rec.links as Record<string, unknown>;
      url = firstValidHttpUrl(
        lang === 'en'
          ? [linksObj.en, linksObj.official, linksObj.primary, linksObj.zh, linksObj.huiji]
          : [linksObj.zh, linksObj.huiji, linksObj.primary, linksObj.en, linksObj.official],
      );
    }
  }

  const rawTitleCandidates =
    lang === 'en'
      ? [rec.title, itemObj?.name, rec.name, rec.nameEn, rec.query, fallbackQuery, itemObj?.zh, rec.zh]
      : [rec.title, itemObj?.zh, rec.zh, rec.nameZh, itemObj?.name, rec.name, rec.query, fallbackQuery];
  let title: string | undefined;
  for (const t of rawTitleCandidates) {
    if (typeof t === 'string' && t.trim()) {
      title = t.trim();
      break;
    }
  }

  return url ? { url, ...(title ? { title } : {}) } : null;
}

function extractVerifiedWikiTarget(
  rawData: unknown,
  lang: 'zh' | 'en',
  fallbackQuery?: string,
): { url: string; title?: string } | null {
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) return null;
  const rec = rawData as Record<string, unknown>;
  const direct = extractVerifiedWikiTargetFromRecord(rec, lang, fallbackQuery);
  if (direct) return direct;

  for (const listKey of ['items', 'matches', 'results']) {
    const arr = rec[listKey];
    if (Array.isArray(arr) && arr.length > 0 && arr[0] && typeof arr[0] === 'object') {
      const nested = extractVerifiedWikiTargetFromRecord(
        arr[0] as Record<string, unknown>,
        lang,
        fallbackQuery,
      );
      if (nested) return nested;
    }
  }
  return null;
}

const EXTENDED_APP_CONTROL_KINDS = new Set([
  'sync_inventory',
  'window_control',
  'routine_check',
  'system_status',
  'switch_account',
  'update_app_preference',
  'check_app_update',
  'open_item_detail',
  'highlight_ui',
]);

export async function dispatchCanonicalToolWithSchema(
  ctx: AssistantContext,
  toolName: CanonicalToolName,
  schema: z.ZodTypeAny,
  args: unknown,
  hooks?: AssistantToolHooks,
): Promise<{
  canonicalTool: AssistantToolName;
  canonicalArgs: Record<string, unknown>;
  result: AssistantToolResponse | AssistantExtendedToolResponse;
}> {
  const parsed = schema.safeParse(args ?? {});
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const path = firstIssue?.path?.join('.') || 'input';
    const mapped = mapCanonicalArgs(toolName, {});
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

  const parsedRec = parsed.data as Record<string, unknown>;
  const en = (parsedRec.lang ?? ctx.defaultLang) === 'en';

  if (toolName === 'query_account') {
    const sec = String(parsedRec.section ?? '');
    if (sec === 'inventory_changes' || sec === 'trade_inbox' || sec === 'routine') {
      const extRes = await executeExtendedAccountQuery(sec, parsedRec, hooks?.capabilities, en);
      return {
        canonicalTool: 'query_data',
        canonicalArgs: { dataset: sec, ...parsedRec },
        result: extRes,
      };
    }
  }

  if (toolName === 'market_read') {
    const kind = String(parsedRec.kind ?? '');
    if (kind === 'market_analytics' || kind === 'riven_comps') {
      const extRes = await executeExtendedMarketRead(kind, parsedRec, hooks?.capabilities, en, ctx);
      return {
        canonicalTool: 'market_read',
        canonicalArgs: parsedRec,
        result: extRes,
      };
    }
  }

  if (toolName === 'app_control') {
    const kind = String(parsedRec.kind ?? '');
    if (EXTENDED_APP_CONTROL_KINDS.has(kind)) {
      let nextRec = parsedRec;
      if (kind === 'open_item_detail') {
        const rawItemId = typeof parsedRec.itemId === 'string' ? parsedRec.itemId.trim() : '';
        const rawQuery =
          typeof parsedRec.query === 'string'
            ? parsedRec.query.trim()
            : Array.isArray(parsedRec.queries) && typeof parsedRec.queries[0] === 'string'
              ? parsedRec.queries[0].trim()
              : '';
        if (!rawItemId && !rawQuery) {
          return {
            canonicalTool: 'app_action',
            canonicalArgs: parsedRec,
            result: {
              ok: false,
              tool: 'extended_app_control',
              error: en
                ? '`itemId` or `query` is required for open_item_detail'
                : '打开物品详情需要提供 `itemId` 或 `query`',
            },
          };
        }
        if (ctx.catalog.length > 0) {
          const lower = rawQuery.toLowerCase();
          const matched =
            (rawItemId ? ctx.catalog.find(item => item.id === rawItemId) : undefined) ??
            (lower
              ? ctx.catalog.find(
                  item =>
                    item.name.toLowerCase() === lower ||
                    (item.zh && item.zh.toLowerCase() === lower),
                ) ?? ctx.catalog.find(item => searchText(rawQuery, item.name, item.zh ?? ''))
              : undefined);
          if (!matched) {
            return {
              canonicalTool: 'app_action',
              canonicalArgs: parsedRec,
              result: {
                ok: false,
                tool: 'extended_app_control',
                error: en
                  ? `Could not find item "${rawQuery || rawItemId}" in catalog.`
                  : `未在物品目录中找到「${rawQuery || rawItemId}」。`,
              },
            };
          }
          nextRec = {
            ...parsedRec,
            itemId: matched.id,
            query: en ? matched.name : matched.zh || matched.name,
          };
        }
        if (hooks?.navigateApp) {
          const targetPage =
            typeof nextRec.page === 'string' && nextRec.page.trim()
              ? (nextRec.page.trim() as AssistantAppPage)
              : ('inventory' as AssistantAppPage);
          try {
            await Promise.resolve(
              hooks.navigateApp({
                page: targetPage,
                ...(typeof nextRec.view === 'string' && nextRec.view.trim()
                  ? { view: nextRec.view.trim() }
                  : {}),
              }),
            );
          } catch (err) {
            return {
              canonicalTool: 'app_action',
              canonicalArgs: nextRec,
              result: {
                ok: false,
                tool: 'extended_app_control',
                error: err instanceof Error ? err.message : String(err),
              },
            };
          }
        }
      }
      if (
        kind === 'highlight_ui' &&
        typeof nextRec.page === 'string' &&
        nextRec.page.trim() &&
        hooks?.navigateApp
      ) {
        try {
          await Promise.resolve(
            hooks.navigateApp({
              page: nextRec.page.trim() as AssistantAppPage,
              ...(typeof nextRec.view === 'string' && nextRec.view.trim()
                ? { view: nextRec.view.trim() }
                : {}),
            }),
          );
        } catch (err) {
          return {
            canonicalTool: 'app_action',
            canonicalArgs: nextRec,
            result: {
              ok: false,
              tool: 'extended_app_control',
              error: err instanceof Error ? err.message : String(err),
            },
          };
        }
      }
      const extRes = await executeExtendedAppControl(nextRec, hooks?.capabilities, en);
      return {
        canonicalTool: 'app_action',
        canonicalArgs: nextRec,
        result: extRes,
      };
    }
  }

  const mapped = mapCanonicalArgs(toolName, parsedRec);
  let result: AssistantToolResponse | AssistantExtendedToolResponse = await executeAssistantTool(
    ctx,
    mapped.canonicalTool,
    mapped.canonicalArgs,
    hooks,
  );

  if (
    toolName === 'app_control' &&
    parsedRec.kind === 'navigate' &&
    result.ok &&
    typeof parsedRec.spotlightTarget === 'string' &&
    parsedRec.spotlightTarget.trim() &&
    hooks?.capabilities?.spotlightUi
  ) {
    const spotRes = await hooks.capabilities
      .spotlightUi({
        spotlightTarget: parsedRec.spotlightTarget.trim(),
        ...(typeof parsedRec.page === 'string' && parsedRec.page.trim()
          ? { page: parsedRec.page.trim() }
          : {}),
        ...(typeof parsedRec.spotlightLabel === 'string' && parsedRec.spotlightLabel.trim()
          ? { spotlightLabel: parsedRec.spotlightLabel.trim() }
          : {}),
      })
      .catch(() => null);
    if (spotRes && result.data && typeof result.data === 'object' && !Array.isArray(result.data)) {
      const enrichedData: Record<string, unknown> = {
        ...(result.data as Record<string, unknown>),
        spotlight: spotRes,
      };
      result = {
        ...result,
        data: enrichedData,
      } as unknown as AssistantToolResponse;
    }
  }

  if (
    toolName === 'resolve_wiki' &&
    result.ok &&
    parsedRec.includeSummary !== false &&
    hooks?.capabilities?.fetchWikiArticleSummary
  ) {
    const resolvedLang: 'zh' | 'en' =
      parsedRec.lang === 'en' ? 'en' : parsedRec.lang === 'zh' ? 'zh' : en ? 'en' : 'zh';
    const fallbackQuery = typeof parsedRec.query === 'string' ? parsedRec.query.trim() : undefined;
    const wikiTarget = extractVerifiedWikiTarget(result.data, resolvedLang, fallbackQuery);
    if (wikiTarget) {
      const article = await hooks.capabilities
        .fetchWikiArticleSummary({
          url: wikiTarget.url,
          ...(wikiTarget.title ? { title: wikiTarget.title } : {}),
          lang: resolvedLang,
        })
        .catch(() => null);
      if (
        article &&
        typeof article.summary === 'string' &&
        article.summary.trim() &&
        result.data &&
        typeof result.data === 'object' &&
        !Array.isArray(result.data)
      ) {
        const enrichedWikiData: Record<string, unknown> = {
          ...(result.data as Record<string, unknown>),
          articleSummary: article.summary.trim(),
          articleSections: Array.isArray(article.sections) ? article.sections : [],
          untrustedExternalContent: true,
          ...(article.sourceHost ? { articleSourceHost: article.sourceHost } : {}),
          ...(article.title ? { articleTitle: article.title } : {}),
        };
        result = {
          ...result,
          data: enrichedWikiData,
        } as unknown as AssistantToolResponse;
      }
    }
  }

  return {
    canonicalTool: mapped.canonicalTool,
    canonicalArgs: mapped.canonicalArgs,
    result,
  };
}

export function createCanonicalExecutor(
  toolName: CanonicalToolName,
  schema: z.ZodTypeAny,
): (ctx: CapabilityExecutionContext, args: Record<string, unknown>) => Promise<CapabilityExecutionResult> {
  return async (ctx, args) => {
    const dispatched = await dispatchCanonicalToolWithSchema(
      ctx.assistantCtx,
      toolName,
      schema,
      args,
      ctx.hooks,
    );
    return {
      fullResult: dispatched.result,
      recordedToolName: dispatched.canonicalTool,
      recordedArgs: dispatched.canonicalArgs,
    };
  };
}

export const CORE_CAPABILITY_DESCRIPTORS: readonly OrdisCapabilityDescriptor<any, any>[] = [
  {
    id: 'core.search_catalog',
    toolName: 'search_catalog',
    domain: 'catalog',
    safetyTier: 'read',
    description:
      'Search Warframe catalog items/mods/relics by name or inspect full details (stats, abilities, recipe, drops, relics, market price, Wiki) via itemId or detail:true.',
    promptSummaryEn:
      'Search items/mods/relics and inspect stats, recipes, drop tables, relics, prices, and Wiki.',
    promptSummaryZh: '检索物品/MOD/遗物目录并查看属性、配方、掉落、关联遗物与价格。',
    inputSchema: searchCatalogSchema,
    formatCallSummary: (rec, en) => {
      const firstQuery = extractFirstQuery(rec);
      if (firstQuery) {
        return en ? `Searching catalog: ${firstQuery}` : `检索物品目录：${firstQuery}`;
      }
      return en ? 'Inspecting catalog item' : '检索物品目录与详情';
    },
    execute: createCanonicalExecutor('search_catalog', searchCatalogSchema),
  },
  {
    id: 'core.query_account',
    toolName: 'query_account',
    domain: 'account',
    safetyTier: 'read',
    description:
      'Query personal TennoLedger account data by section: balances (lean currency/MR/craft counts), stock (filtered inventory/favorites/unmastered), foundry, vendors, rivens, shards, mods, ledger, inventory_changes (recent drops & rank gains), trade_inbox (detected in-game trades), or routine (daily/weekly Routine Advisor progress).',
    promptSummaryEn:
      'Query personal balances, stock, foundry, weekly vendors, rivens, shards, mods, trade ledger, recent drops, trade inbox, or routine progress.',
    promptSummaryZh:
      '读取余额段位、库存收藏、铸造厂、每周商店、紫卡、源力石、MOD、交易账本、近期掉落、交易收件箱与例行进度。',
    inputSchema: queryAccountSchema,
    formatCallSummary: (rec, en) => {
      const firstQuery = extractFirstQuery(rec);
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
        inventory_changes: ['查看近期掉落与库存变动', 'Reading recent inventory changes'],
        trade_inbox: ['查看游戏内检测到的待确认交易', 'Checking trade inbox receipts'],
        routine: ['读取每日/每周例行与打卡进度', 'Reading Routine Advisor progress'],
      };
      const [zh, english] = map[sec] ?? ['读取本地账户数据', 'Querying account data'];
      if (firstQuery) {
        return en ? `${english}: ${firstQuery}` : `${zh}：${firstQuery}`;
      }
      return en ? english : zh;
    },
    execute: createCanonicalExecutor('query_account', queryAccountSchema),
  },
  {
    id: 'core.query_world',
    toolName: 'query_world',
    domain: 'catalog',
    safetyTier: 'read',
    description:
      'Query live Origin System telemetry by section: daily_brief (open-world cycles, Arbitration, Fissures, Bounties, Circuit, Standing), resurgence (Varzia Prime Resurgence rotation), or baro (Baro KiTeer Void Trader manifest).',
    promptSummaryEn:
      'Read live Origin System cycles, Arbitration, Fissures, Bounties, Prime Resurgence, and Baro manifest.',
    promptSummaryZh: '读取始源星系实时周期、仲裁、裂缝、赏金、Prime 重生与虚空商人巴罗清单。',
    inputSchema: queryWorldSchema,
    formatCallSummary: (rec, en) => {
      const sec = String(rec.section ?? 'daily_brief');
      if (sec === 'resurgence') return en ? 'Checking Prime Resurgence' : '查看当期 Prime 重生轮换';
      if (sec === 'baro') return en ? "Checking Baro Ki'Teer manifest" : '查看虚空商人（巴罗）清单';
      return en ? 'Scanning live Origin System telemetry' : '读取始源星系实时周期与事件';
    },
    execute: createCanonicalExecutor('query_world', queryWorldSchema),
  },
  {
    id: 'core.plan_farming_and_mastery',
    toolName: 'plan_farming_and_mastery',
    domain: 'planning',
    safetyTier: 'read',
    description:
      'Run deterministic progression planners by goalType: farming_route (missing materials & overlapping nodes), mastery_rank (fastest XP picks), open_world_mining (minerals & missing blueprints), or mods_endo (Mod upgrade budget & duplicate dissolve Endo).',
    promptSummaryEn:
      'Optimize overlapping farm routes, fastest Mastery Rank XP picks, open-world mining, and Mod/Endo budgets.',
    promptSummaryZh: '运行确定性规划器：重叠刷图路线、精通升段、开放世界挖矿与 MOD/Endo 预算。',
    inputSchema: planFarmingAndMasterySchema,
    formatCallSummary: (rec, en) => {
      const g = String(rec.goalType ?? 'farming_route');
      if (g === 'mastery_rank') return en ? 'Computing Mastery Rank plan' : '计算精通升段最优路径';
      if (g === 'open_world_mining') return en ? 'Planning open-world mining' : '规划开放世界挖矿与蓝图';
      if (g === 'mods_endo') return en ? 'Calculating Mod & Endo budget' : '测算 MOD 升级与分解 Endo';
      return en ? 'Planning overlapping farm routes' : '规划缺口材料与重叠刷图路线';
    },
    execute: createCanonicalExecutor('plan_farming_and_mastery', planFarmingAndMasterySchema),
  },
  {
    id: 'core.plan_relics_and_economy',
    toolName: 'plan_relics_and_economy',
    domain: 'planning',
    safetyTier: 'read',
    description:
      'Run deterministic economy & relic optimizers by analysisType: aya_exchange (exact Aya -> Resurgence Relic 4-man Radshare E[max] vs Intact vs Direct Sell Plat/Aya), relic_advisor, relic_target, baro_value (Plat per 100 Ducats), or inventory_value (sellable Prime sets & duplicates).',
    promptSummaryEn:
      'Optimize Aya -> Resurgence relics, owned Void Relics, target relic drops, Baro Ducat value, and liquid inventory value.',
    promptSummaryZh: '测算阿耶换重生核桃、库存开核收益、目标遗物反查、巴罗性价比与齐套估值。',
    inputSchema: planRelicsAndEconomySchema,
    formatCallSummary: (rec, en) => {
      const firstQuery = extractFirstQuery(rec);
      const a = String(rec.analysisType ?? 'aya_exchange');
      if (a === 'aya_exchange') {
        return en ? 'Optimizing Aya -> Resurgence relics' : '测算阿耶换重生核桃期望收益';
      }
      if (a === 'relic_target') {
        return firstQuery
          ? en
            ? `Finding relics for ${firstQuery}`
            : `反查掉落遗物：${firstQuery}`
          : en
            ? 'Finding target relics'
            : '反查目标遗物';
      }
      if (a === 'baro_value') return en ? 'Ranking Baro Plat/100 Ducats' : '计算巴罗每百杜卡德性价比';
      if (a === 'inventory_value') return en ? 'Auditing sellable Prime sets' : '盘点齐套 Prime 与库存估值';
      return en ? 'Ranking owned Void Relics' : '测算库存遗物开核期望收益';
    },
    execute: createCanonicalExecutor('plan_relics_and_economy', planRelicsAndEconomySchema),
  },
  {
    id: 'core.resolve_wiki',
    toolName: 'resolve_wiki',
    domain: 'catalog',
    safetyTier: 'read',
    isMutatingCall: args => Boolean(args.openBrowser),
    description:
      'Resolve verified Warframe Wiki links (Huiji Wiki for zh, Official Wiki for en) and optionally fetch verified live Wiki article summary & mechanics sections. Set openBrowser:true ONLY if the user explicitly asks to open it in their browser.',
    promptSummaryEn:
      'Resolve verified Huiji/Official Warframe Wiki links with live article summary & mechanics sections.',
    promptSummaryZh:
      '解析已核验的灰机/官方 Warframe Wiki 链接并读取词条摘要与机制章节（仅在用户要求时打开浏览器）。',
    inputSchema: resolveWikiSchema,
    formatCallSummary: (rec, en) => {
      const firstQuery = extractFirstQuery(rec);
      return firstQuery
        ? en
          ? `Resolving Wiki: ${firstQuery}`
          : `解析 Wiki 词条：${firstQuery}`
        : en
          ? 'Resolving verified Wiki links'
          : '解析已核验 Wiki 链接';
    },
    execute: async (ctx, args) => {
      const extraAppHooks = (ctx as { appHooks?: AppCapabilitiesHooks }).appHooks;
      const mergedHooks: AssistantToolHooks | undefined = extraAppHooks
        ? {
            ...ctx.hooks,
            capabilities: {
              ...extraAppHooks,
              ...ctx.hooks?.capabilities,
            },
          }
        : ctx.hooks;
      const dispatched = await dispatchCanonicalToolWithSchema(
        ctx.assistantCtx,
        'resolve_wiki',
        resolveWikiSchema,
        args,
        mergedHooks,
      );
      return {
        fullResult: dispatched.result,
        recordedToolName: dispatched.canonicalTool,
        recordedArgs: dispatched.canonicalArgs,
      };
    },
  },
  {
    id: 'core.web_search',
    toolName: 'web_search',
    domain: 'catalog',
    safetyTier: 'read',
    description:
      'Search external Warframe builds, community guides, and Wiki articles (Overframe, Bilibili, YouTube, Reddit, Huiji/Official Wiki). Automatically uses Windows system proxy when available.',
    promptSummaryEn: 'Search external Warframe builds, guides, and Wiki sources via system proxy.',
    promptSummaryZh: '联网检索 Overframe/B 站/YouTube/Wiki 等外部攻略与配卡资料。',
    inputSchema: webSearchSchema,
    formatCallSummary: (rec, en) => {
      const firstQuery = extractFirstQuery(rec);
      return firstQuery
        ? en
          ? `Searching web: ${firstQuery}`
          : `联网检索攻略/配卡：${firstQuery}`
        : en
          ? 'Searching web sources'
          : '联网检索外部攻略';
    },
    execute: async (ctx, rawArgs) => {
      const args = rawArgs as z.infer<typeof webSearchSchema>;
      if (!ctx.runtime?.executeWebSearch) {
        return {
          fullResult: {
            ok: false,
            tool: 'web_search',
            error: ctx.en ? 'Web search runtime adapter unavailable' : '联网检索运行时不可用',
          },
        };
      }
      const ws = await ctx.runtime.executeWebSearch({
        query: args.query,
        siteFocus: args.siteFocus ?? 'builds',
        maxResults: args.maxResults ?? 6,
        lang: args.lang ?? (ctx.en ? 'en' : 'zh'),
        fetchTopPages: true,
        abortSignal: ctx.abortSignal,
      });
      const fullResult: AssistantToolRunRecord['result'] =
        ws.ok || ws.results.length > 0 || ws.proxyHint
          ? { ok: true, tool: 'web_search', data: ws as never }
          : { ok: false, tool: 'web_search', error: ws.error ?? 'Web search failed' };
      return { fullResult };
    },
  },
];
