/**
 * Pure capability descriptors for Warframe.market, Riven Market, Build Loadouts,
 * and Missing Mod/Arcane Purchase Queues.
 * Zero React/Tauri/DOM/localStorage dependencies (ARCH001 pure model).
 */
import { z } from 'zod';
import type { AssistantToolRunRecord } from '../../assistantConfigModel.ts';
import { searchText } from '../../searchText.ts';
import { buildAppActionProposalPlan } from '../appCapabilitiesModel.ts';
import type { OrdisCapabilityDescriptor } from '../capabilityRegistryModel.ts';
import {
  resolveBuildLoadout,
  resolveProposalToDraft,
  type RawBuildProposalInput,
} from '../loadoutModel.ts';
import { compareRivenRolls } from '../rivenCompareModel.ts';
import {
  createCanonicalExecutor,
  extractFirstQuery,
} from './coreCapabilitiesModel.ts';

export const marketReadSchema = z.object({
  kind: z
    .enum(['book', 'my_orders', 'riven_search', 'my_auctions', 'market_analytics', 'riven_comps'])
    .describe(
      'book: fetch live Warframe.market in-game lowest sell, highest buy, spread, and suggested competitive price; my_orders: fetch user active WM orders (optionally checking undercuts); riven_search: search live WM Riven auctions by weapon/stats; my_auctions: fetch user WM Riven contracts; market_analytics: market-wide activity & profit rankings; riven_comps: merged WFM + Riven.market similar Riven comps & 15m historical price stats for a weapon.',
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

export const compareRivenRollsSchema = z.object({
  weapon: z.string().min(1).max(100).describe('Target weapon name (e.g. "Torid", "Rubico", "托里德").'),
  weaponCategory: z
    .enum(['primary', 'secondary', 'melee', 'kitgun', 'zaw', 'archgun', 'sentinelweapon'])
    .optional()
    .describe('Optional weapon category (e.g. "melee" gives extra weight to Range & Attack Speed).'),
  disposition: z.number().min(0.5).max(1.6).optional().describe('Optional Riven disposition (0.5..1.55).'),
  rollALabel: z.string().max(64).optional().describe('Label for Roll A (e.g. "旧洗 / Current").'),
  rollBLabel: z.string().max(64).optional().describe('Label for Roll B (e.g. "新洗 / New Roll").'),
  rollAStats: z
    .array(
      z.object({
        stat: z.string().min(1).describe('Stat name in CN or EN (e.g. "Crit Chance", "暴击伤害", "Zoom").'),
        value: z.number().describe('Signed percentage or flat stat value (negative for curse, e.g. -45 for -45% Zoom).'),
      }),
    )
    .min(1)
    .max(4)
    .describe('2-4 stats of Roll A.'),
  rollBStats: z
    .array(
      z.object({
        stat: z.string().min(1).describe('Stat name in CN or EN.'),
        value: z.number().describe('Signed percentage or flat stat value.'),
      }),
    )
    .min(1)
    .max(4)
    .describe('2-4 stats of Roll B.'),
});

export const MARKET_AND_BUILD_CAPABILITY_DESCRIPTORS: readonly OrdisCapabilityDescriptor<any, any>[] = [
  {
    id: 'market.market_read',
    toolName: 'market_read',
    domain: 'market',
    safetyTier: 'read',
    description:
      'Live read-only Warframe.market & Riven market query: book, my_orders (checkUndercuts), riven_search, my_auctions, market_analytics (market-wide activity & profit rankings), or riven_comps (merged WFM + Riven.market comps & 15m price history).',
    promptSummaryEn:
      'Query live WFM order books, my active orders & undercuts, Riven auctions/comps, and market analytics.',
    promptSummaryZh: '只读查询 WM 实时盘口、我的订单压价、紫卡拍卖/历史估值与全市场排行。',
    inputSchema: marketReadSchema,
    formatCallSummary: (rec, en) => {
      const firstQuery = extractFirstQuery(rec);
      if (rec.kind === 'my_orders') {
        return rec.checkUndercuts
          ? en
            ? 'Checking WM sell orders for undercuts'
            : '核对 WM 卖单与实时压价'
          : en
            ? 'Reading active WM orders'
            : '读取我的 WM 在售订单';
      }
      if (rec.kind === 'riven_search') {
        const w = typeof rec.weapon === 'string' && rec.weapon.trim() ? rec.weapon.trim() : firstQuery;
        return w
          ? en
            ? `Searching WM Riven auctions: ${w}`
            : `搜索 WM 紫卡挂牌：${w}`
          : en
            ? 'Searching WM Riven auctions'
            : '搜索 WM 紫卡挂牌';
      }
      if (rec.kind === 'my_auctions') {
        return en ? 'Reading my WM Riven contracts' : '读取我的 WM 紫卡合约';
      }
      if (rec.kind === 'market_analytics') {
        return en ? 'Reading market-wide analytics' : '读取全市场活跃与利润排行';
      }
      if (rec.kind === 'riven_comps') {
        const w = typeof rec.weapon === 'string' && rec.weapon.trim() ? rec.weapon.trim() : firstQuery;
        return w
          ? en
            ? `Fetching Riven comps & history: ${w}`
            : `查询紫卡历史与同类估值：${w}`
          : en
            ? 'Fetching Riven comps & history'
            : '查询紫卡历史与同类估值';
      }
      return firstQuery
        ? en
          ? `Fetching live WM book: ${firstQuery}`
          : `查询 WM 实时盘口：${firstQuery}`
        : en
          ? 'Fetching live WM order book'
          : '查询 WM 实时盘口';
    },
    execute: createCanonicalExecutor('market_read', marketReadSchema),
  },
  {
    id: 'market.propose_market_orders',
    toolName: 'propose_market_orders',
    domain: 'market',
    safetyTier: 'confirm_required',
    mutating: true,
    description:
      'Build a safe human-in-the-loop Warframe.market order plan (1-10 ops: create/update/delete/close/set_all_visibility). NEVER mutates live orders silently—always renders a reviewable confirmation card.',
    promptSummaryEn:
      'Draft 1-10 Warframe.market order ops (create/update/delete/close/visibility) on a confirmation card.',
    promptSummaryZh: '生成 1~10 项 WM 挂单/改价/下架/显隐审核卡片（必须经指挥官确认）。',
    inputSchema: proposeMarketOrdersSchema,
    formatCallSummary: (rec, en) => {
      const count = Array.isArray(rec.operations) ? rec.operations.length : 0;
      return en
        ? `Drafting WM order plan (${count} ops)`
        : `生成 WM 挂单/调价审核方案（${count} 项）`;
    },
    execute: createCanonicalExecutor('propose_market_orders', proposeMarketOrdersSchema),
  },
  {
    id: 'build.propose_build_loadout',
    toolName: 'propose_build_loadout',
    domain: 'build',
    safetyTier: 'read',
    description:
      'Validate a Warframe/Weapon/Companion/Sentinel/Archwing/Necramech/Amp/K-Drive/Plexus build (including optional bound rivenId) against local catalog.json, calculate exact capacity/Forma & 3-state owned/underleveled/missing reconciliation, and render an interactive Overframe-style card.',
    promptSummaryEn:
      'Validate a Warframe/Weapon/Companion build against catalog.json and reconcile owned/underleveled/missing Mods & Arcanes.',
    promptSummaryZh: '核验配卡容量/极化并比对个人库存三态（已拥有/未满级/缺失），渲染交互配卡卡片。',
    inputSchema: proposeBuildLoadoutSchema,
    formatCallSummary: (rec, en) => {
      const target =
        typeof rec.equipmentQuery === 'string' && rec.equipmentQuery.trim()
          ? rec.equipmentQuery.trim()
          : typeof rec.title === 'string' && rec.title.trim()
            ? rec.title.trim()
            : '';
      return target
        ? en
          ? `Building loadout card: ${target}`
          : `生成可视化配卡方案：${target}`
        : en
          ? 'Validating & rendering Mod loadout'
          : '核验并生成可视化配卡';
    },
    execute: async (ctx, rawArgs) => {
      const args = rawArgs as z.infer<typeof proposeBuildLoadoutSchema>;
      const liveCtx = ctx.assistantCtx;
      const en = ctx.en;
      const proposed = resolveProposalToDraft(liveCtx.catalog, args as RawBuildProposalInput);
      if (!proposed.matchedEquipment && !proposed.draft.equipmentId) {
        return {
          fullResult: {
            ok: false,
            tool: 'propose_build_loadout',
            error: en
              ? `Could not match equipment "${args.equipmentQuery || args.equipmentId || ''}" in local catalog.`
              : `未能从本地目录匹配到装备「${args.equipmentQuery || args.equipmentId || ''}」。`,
          },
        };
      }

      const loadout = resolveBuildLoadout({
        draft: proposed.draft,
        catalog: liveCtx.catalog,
        inventory: liveCtx.inventory,
        plannerMods: liveCtx.plannerMods,
        tradableSlugs: liveCtx.tradableSlugs,
        marketPrices: liveCtx.marketPrices,
        itemDetails: liveCtx.itemDetails,
        en,
      });

      const warnings = loadout.slots
        .filter(s => s.status === 'unresolved' && s.unresolvedName)
        .map(s =>
          en
            ? `Unmatched mod/arcane: "${s.unresolvedName}"`
            : `未在本地目录匹配到卡片：「${s.unresolvedName}」`,
        );

      const fullResult: AssistantToolRunRecord['result'] = {
        ok: true,
        tool: 'propose_build_loadout',
        data: { loadout, warnings },
      };

      const modelPayloadSource = {
        ok: true,
        tool: 'propose_build_loadout',
        equipment: {
          id: loadout.equipment.id,
          name: loadout.equipment.name,
          zh: loadout.equipment.zh,
          category: loadout.equipment.category,
          templateId: loadout.templateId,
        },
        title: loadout.draft.title,
        capacity: `${loadout.capacityUsed}/${loadout.capacityTotal} (remaining ${loadout.capacityRemaining})`,
        estimatedFormaCount: loadout.estimatedFormaCount,
        inventoryKnown: loadout.inventoryKnown,
        summary: loadout.summary,
        warnings,
        slots: loadout.slots
          .filter(s => s.itemId || s.rivenId || s.unresolvedName)
          .map(s => ({
            slotKind: s.slotKind,
            name: s.zh || s.name,
            nameEn: s.name,
            itemId: s.itemId,
            ...(s.rivenId ? { rivenId: s.rivenId } : {}),
            targetRank: s.targetRank,
            maxRank: s.maxRank,
            status: s.status,
            ownedHighestRank: s.ownedHighestRank,
            endoNeeded: s.endoNeeded,
            tradable: s.tradable,
            marketSlug: s.marketSlug,
            estimatedPrice: s.estimatedPrice,
            ...(s.dropHint ? { dropHint: s.dropHint } : {}),
          })),
      };

      return { fullResult, modelPayloadSource };
    },
  },
  {
    id: 'market.prepare_missing_purchases',
    toolName: 'prepare_missing_purchases',
    domain: 'market',
    safetyTier: 'read',
    description:
      'Fetch live lowest Warframe.market in-game sellers (default Rank 0, no WM login required) for tradable missing Mods/Arcanes and render an auto-advancing shopping queue card.',
    promptSummaryEn:
      'Fetch live lowest in-game WFM sellers for tradable missing Mods/Arcanes in a shopping queue.',
    promptSummaryZh: '为缺失的可交易 MOD/赋能拉取 WM 实时最低价在线卖家采购队列。',
    inputSchema: prepareMissingPurchasesSchema,
    formatCallSummary: (rec, en) => {
      const count = Array.isArray(rec.items) ? rec.items.length : 0;
      return en
        ? `Fetching live WFM sellers (${count} items)`
        : `拉取缺卡实时 WM 最低价卖家（${count} 项）`;
    },
    execute: async (ctx, rawArgs) => {
      const args = rawArgs as z.infer<typeof prepareMissingPurchasesSchema>;
      const abortErr = () =>
        ctx.runtime?.createAbortError?.() ?? Object.assign(new Error('Request aborted'), { name: 'AbortError' });
      if (ctx.abortSignal?.aborted) {
        throw abortErr();
      }
      const liveCtx = ctx.assistantCtx;
      const en = ctx.en;
      const byId = new Map(liveCtx.catalog.map(item => [item.id, item]));
      const tradableSlugs = liveCtx.tradableSlugs ?? {};
      const marketPrices = liveCtx.marketPrices ?? {};
      const slugToCatalog = new Map<string, (typeof liveCtx.catalog)[number]>();
      for (const [id, slug] of Object.entries(tradableSlugs)) {
        const cat = byId.get(id);
        if (cat && slug) slugToCatalog.set(slug.toLowerCase(), cat);
      }

      const modAndArcanes = liveCtx.catalog.filter(item => {
        const c = (item.category ?? '').toLowerCase();
        return c === 'mod' || c === 'arcane';
      });

      const resolvedTargets: {
        itemId: string;
        nameEn: string;
        nameZh: string;
        slug: string;
        category: 'mod' | 'arcane';
        targetRank: number;
        maxRank: number;
        referencePrice: number | null;
        rankMode: 'r0' | 'max';
      }[] = [];
      const skippedUntradable: string[] = [];
      const seenIds = new Set<string>();

      for (const reqItem of args.items) {
        let item = reqItem.itemId ? byId.get(reqItem.itemId) : undefined;
        if (!item && reqItem.slug) {
          const reqSlug = reqItem.slug.trim().toLowerCase();
          if (/^[a-z0-9_]+$/.test(reqSlug)) {
            item = slugToCatalog.get(reqSlug);
          }
        }
        if (!item && reqItem.name) {
          const lower = reqItem.name.trim().toLowerCase();
          item =
            modAndArcanes.find(
              m => m.name.toLowerCase() === lower || (m.zh && m.zh.toLowerCase() === lower),
            ) ?? modAndArcanes.find(m => searchText(reqItem.name!, m.name, m.zh ?? ''));
        }
        if (!item) {
          skippedUntradable.push(reqItem.name || reqItem.slug || reqItem.itemId || 'unknown');
          continue;
        }
        if (seenIds.has(item.id)) continue;
        seenIds.add(item.id);

        const authoritativeSlug = (tradableSlugs[item.id] ?? '').trim();
        const slug = /^[a-z0-9_]+$/.test(authoritativeSlug) ? authoritativeSlug : '';
        if (!slug) {
          skippedUntradable.push(en ? item.name : item.zh || item.name);
          continue;
        }
        const isArcane = (item.category ?? '').toLowerCase() === 'arcane';
        const maxRank = isArcane
          ? Math.max(0, item.arcane?.maximumRank ?? 5)
          : Math.max(0, item.mod?.fusionLimit ?? 5);
        const refPrice = marketPrices[item.id] ?? marketPrices[slug.toLowerCase()] ?? null;

        resolvedTargets.push({
          itemId: item.id,
          nameEn: item.name,
          nameZh: item.zh || item.name,
          slug,
          category: isArcane ? 'arcane' : 'mod',
          targetRank: maxRank,
          maxRank,
          referencePrice: typeof refPrice === 'number' && Number.isFinite(refPrice) ? refPrice : null,
          rankMode: reqItem.rankMode ?? 'r0',
        });
      }

      if (resolvedTargets.length === 0) {
        return {
          fullResult: {
            ok: false,
            tool: 'prepare_missing_purchases',
            error: en
              ? `None of the requested items are tradable on Warframe.market (${skippedUntradable.join(', ')}).`
              : `所选缺卡均不可在 Warframe.market 交易或未匹配到目录项（${skippedUntradable.join('、')}）。`,
          },
        };
      }

      if (!ctx.runtime?.fetchMissingPurchaseQuotes) {
        return {
          fullResult: {
            ok: false,
            tool: 'prepare_missing_purchases',
            error: en ? 'Purchase quote runtime adapter unavailable' : '实时询价运行时不可用',
          },
        };
      }

      const plans = await ctx.runtime.fetchMissingPurchaseQuotes({
        items: resolvedTargets,
        defaultRankMode: 'r0',
        abortSignal: ctx.abortSignal,
      });
      if (ctx.abortSignal?.aborted) {
        throw abortErr();
      }
      const playerPlatinum = liveCtx.inventory?.playerProfile?.platinum ?? null;
      const title =
        args.title?.trim() || (en ? 'Missing Loadout Purchase Queue' : '配卡缺卡实时采购清单');

      const fullResult: AssistantToolRunRecord['result'] = {
        ok: true,
        tool: 'prepare_missing_purchases',
        data: { title, items: plans as never, playerPlatinum },
      };

      const totalCost = plans.reduce((acc, p) => acc + (p.offers[0]?.platinum ?? 0), 0);
      const modelPayloadSource = {
        ok: true,
        tool: 'prepare_missing_purchases',
        title,
        playerPlatinum,
        totalEstimatedPlatinum: totalCost,
        skippedUntradable,
        items: plans.map(p => ({
          name: p.nameZh,
          nameEn: p.nameEn,
          rankMode: p.rankMode,
          lowestPlatinum: p.offers[0]?.platinum ?? null,
          sellerCount: p.offers.length,
          overpriced: p.overpriced,
          ...(p.error ? { error: p.error } : {}),
        })),
      };

      return { fullResult, modelPayloadSource };
    },
  },
  {
    id: 'build.manage_loadouts',
    toolName: 'manage_loadouts',
    domain: 'build',
    safetyTier: 'safe_write',
    mutating: true,
    isMutatingCall: args => {
      const act = typeof args.action === 'string' ? args.action.trim().toLowerCase() : 'list';
      return act === 'save' || act === 'rename';
    },
    description:
      'Manage saved Mod loadouts for the current account: list, compare (up to 3), save, rename, or delete (renders confirmation card before deleting).',
    promptSummaryEn: 'List, compare, save, rename, or propose deleting saved Mod loadouts.',
    promptSummaryZh: '管理当前账号已保存配卡（列出、对比、保存、重命名或生成删除确认卡）。',
    inputSchema: manageLoadoutsSchema,
    formatCallSummary: (rec, en) => {
      const firstQuery = extractFirstQuery(rec);
      const act = String(rec.action ?? 'list');
      if (act === 'compare') {
        const count = Array.isArray(rec.loadoutIds) ? rec.loadoutIds.length : 0;
        return count > 0
          ? en
            ? `Comparing ${count} saved loadouts`
            : `对比 ${count} 套已保存配卡`
          : en
            ? 'Comparing saved loadouts'
            : '横向对比已保存配卡';
      }
      if (act === 'save') {
        const rawTitle = typeof rec.title === 'string' ? rec.title.trim() : '';
        return rawTitle
          ? en
            ? `Saving loadout: ${rawTitle}`
            : `保存配卡方案：${rawTitle}`
          : en
            ? 'Saving loadout'
            : '保存配卡方案';
      }
      if (act === 'rename') {
        const rawTitle = typeof rec.title === 'string' ? rec.title.trim() : '';
        return rawTitle
          ? en
            ? `Renaming loadout: ${rawTitle}`
            : `重命名配卡：${rawTitle}`
          : en
            ? 'Renaming loadout'
            : '重命名配卡';
      }
      if (act === 'delete') {
        return en ? 'Preparing loadout delete confirmation' : '生成删除配卡确认方案';
      }
      return firstQuery
        ? en
          ? `Searching saved loadouts: ${firstQuery}`
          : `检索已保存配卡：${firstQuery}`
        : en
          ? 'Reading saved loadouts'
          : '读取已保存配卡列表';
    },
    execute: async (ctx, rawArgs) => {
      const args = rawArgs as z.infer<typeof manageLoadoutsSchema>;
      const en = ctx.en;
      if (args.action === 'delete') {
        const id = args.loadoutId?.trim() ?? '';
        const saved = ctx.runtime?.listSavedLoadouts
          ? await ctx.runtime.listSavedLoadouts(ctx.accountScope).catch(() => [])
          : [];
        const target = saved.find(e => e.id === id);
        const built = buildAppActionProposalPlan({
          title: en ? 'Delete Saved Loadout' : '确认删除已保存配卡',
          accountScope: ctx.accountScope,
          operations: [
            {
              kind: 'delete_loadout',
              targetId: id,
              label: target ? `${target.title} (${id})` : id,
              summary: en
                ? `Permanently delete saved loadout "${target?.title ?? id}"`
                : `永久删除已保存配卡「${target?.title ?? id}」`,
              payload: { loadoutId: id },
            },
          ],
          en,
        });
        return {
          fullResult: built.ok
            ? {
                ok: true,
                tool: 'manage_loadouts',
                data: {
                  action: 'delete',
                  totalSaved: saved.length,
                  affectedId: id,
                  proposalPlan: built.plan,
                  loadouts: [],
                },
              }
            : { ok: false, tool: 'manage_loadouts', error: built.error },
        };
      }

      if (!ctx.runtime?.executeManageLoadouts) {
        return {
          fullResult: {
            ok: false,
            tool: 'manage_loadouts',
            error: en ? 'Loadout store runtime adapter unavailable' : '配卡存储运行时不可用',
          },
        };
      }

      const fullResult = await ctx.runtime.executeManageLoadouts({
        args: args as Record<string, unknown>,
        catalog: ctx.assistantCtx.catalog,
        accountScope: ctx.accountScope,
        en,
      });
      return { fullResult };
    },
  },
  {
    id: 'build.compare_riven_rolls',
    toolName: 'compare_riven_rolls',
    domain: 'build',
    safetyTier: 'read',
    description:
      'Deterministically compare two Riven mod rolls (Roll A vs Roll B) using weighted Warframe meta stat scoring, harmless-negative scaling bonus, and harmful-negative penalties, rendering a side-by-side comparison card.',
    promptSummaryEn: 'Compare two Riven rolls (A vs B) deterministically with weighted meta scoring and harmless-negative bonuses.',
    promptSummaryZh: '确定性对比两洗紫卡（A vs B）的词条权重评分、无伤负面加成与留洗建议，渲染对比卡片。',
    inputSchema: compareRivenRollsSchema,
    formatCallSummary: (rec, en) => {
      const w = typeof rec.weapon === 'string' && rec.weapon.trim() ? rec.weapon.trim() : '';
      return w
        ? en
          ? `Comparing Riven rolls: ${w}`
          : `紫卡两洗评分对比：${w}`
        : en
          ? 'Comparing Riven rolls (A vs B)'
          : '紫卡两洗对比评分';
    },
    execute: async (_ctx, rawArgs) => {
      const args = rawArgs as z.infer<typeof compareRivenRollsSchema>;
      const comparison = compareRivenRolls({
        weapon: args.weapon,
        weaponCategory: args.weaponCategory,
        disposition: args.disposition,
        rollALabel: args.rollALabel,
        rollBLabel: args.rollBLabel,
        rollAStats: args.rollAStats,
        rollBStats: args.rollBStats,
      });
      return {
        fullResult: {
          ok: true,
          tool: 'compare_riven_rolls',
          data: comparison,
        },
      };
    },
  },
];
