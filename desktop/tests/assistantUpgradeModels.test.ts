import test from 'node:test';
import assert from 'node:assert/strict';
import { queryAssistantData } from '../src/assistantDataModel.ts';
import {
  buildProfileKeySentinel,
  defaultAssistantConfigStore,
  getActiveAssistantProfile,
  isLikelyTextOnlyModel,
  parseStoredAssistantConfigStore,
  serializeAssistantConfigStore,
  switchActiveAssistantProfile,
  updateActiveAssistantProfile,
  updateActiveProfileCapabilities,
} from '../src/assistantConfigModel.ts';
import { classifyAssistantError, isAbortError } from '../src/assistant/errorModel.ts';
import {
  compactToolResultForModel,
  estimateTokens,
  resolveModelToolPayloadBudget,
} from '../src/assistant/payloadBudgetModel.ts';
import {
  buildDeterministicRollingSummary,
  buildModelMessagesForTurn,
  extractTurnWorkingMemory,
} from '../src/assistant/contextWindowModel.ts';
import { buildLayeredSystemPrompt, buildPromptSections } from '../src/assistant/promptModel.ts';
import {
  buildDynamicStarters,
  buildFollowUpChips,
  extractInlineFollowUpTags,
  splitStreamedFollowUpPrefix,
} from '../src/assistant/suggestionsModel.ts';
import {
  COHESIVE_TOOL_NAMES,
  COHESIVE_TOOL_SCHEMAS,
  ON_DEMAND_TOOL_NAMES,
  formatToolCallSummary,
  mapCohesiveToolToCanonical,
} from '../src/assistant/toolSchemas.ts';
import {
  encodeLoadoutShareCode,
  getRequiredPurchaseRank,
  isPurchaseItemOwnedInSnapshot,
  matchTradeReceivedForPurchaseItem,
  resolveBuildLoadout,
  resolveProposalToDraft,
  type LoadoutCatalogItem,
} from '../src/assistant/loadoutModel.ts';
import {
  buildBuiltinPublicSearchRequests,
  extractWebSearchDomainBadge,
  isAllowedExternalCommunityUrl,
} from '../src/assistant/webSearchModel.ts';
import { executeWebSearch, testWebSearchConnectivity } from '../src/assistant/webSearchRuntime.ts';
import { fetchMissingPurchaseQuotes, type SavedLoadoutEntry } from '../src/assistant/loadoutRuntime.ts';
import { executeManageLoadoutsAction } from '../src/assistantClient.ts';
import {
  executeAssistantTool,
  getMyMarketOrders,
  mapWithConcurrency,
  proposeMarketOrders,
  type AssistantContext,
} from '../src/assistantModel.ts';
import type { AssistantMarketProvider, WfmItemRecord, WfmOrderRecord, WfmSessionInfo } from '../src/assistantMarketModel.ts';

test('v2 multi-profile config store isolates provider settings and migrates v1 cleanly', () => {
  const legacyV1 = JSON.stringify({
    presetId: 'openai',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1',
    requiresApiKey: true,
  });

  const migrated = parseStoredAssistantConfigStore(null, legacyV1);
  assert.equal(migrated.activeProfileId, 'openai');
  assert.equal(getActiveAssistantProfile(migrated).model, 'gpt-4.1');
  assert.equal(migrated.persona, 'ordis');
  assert.equal(migrated.showDeveloperTrace, false);

  const switched = switchActiveAssistantProfile(migrated, 'deepseek');
  assert.equal(switched.activeProfileId, 'deepseek');
  assert.equal(getActiveAssistantProfile(switched).model, '');

  const updated = updateActiveAssistantProfile(switched, { model: 'deepseek-reasoner' });
  const withCaps = updateActiveProfileCapabilities(updated, {
    toolCalling: 'supported',
    checkedModel: 'deepseek-reasoner',
    checkedAt: '2026-12-01T00:00:00Z',
  });
  const roundTrip = parseStoredAssistantConfigStore(serializeAssistantConfigStore(withCaps));
  assert.equal(getActiveAssistantProfile(roundTrip).model, 'deepseek-reasoner');
  assert.equal(getActiveAssistantProfile(roundTrip).capabilities?.toolCalling, 'supported');

  // Switching back to openai preserves its custom gpt-4.1 model untouched.
  const backToOpenAi = switchActiveAssistantProfile(roundTrip, 'openai');
  assert.equal(getActiveAssistantProfile(backToOpenAi).model, 'gpt-4.1');

  assert.equal(buildProfileKeySentinel('deepseek'), '__TENNO_SAVED_KEY:deepseek__');
  assert.equal(defaultAssistantConfigStore().activeProfileId, 'deepseek');
});

test('classifyAssistantError maps all key failure categories to actionable guidance', () => {
  assert.equal(classifyAssistantError(new Error('HTTP 401 Invalid API key')).category, 'auth_invalid');
  assert.equal(classifyAssistantError(new Error('HTTP 402 Insufficient balance')).category, 'quota_exceeded');
  assert.equal(classifyAssistantError(new Error('HTTP 429 rate limit exceeded')).category, 'rate_limited');
  assert.equal(
    classifyAssistantError(
      new Error('Failed after 3 attempts. Last error: AI_APICallError: This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.'),
    ).category,
    'rate_limited',
  );
  assert.equal(classifyAssistantError(new Error('HTTP 503 Service Unavailable')).category, 'rate_limited');
  assert.equal(
    classifyAssistantError(new Error('This model does not support tools')).category,
    'tools_unsupported',
  );
  assert.equal(
    classifyAssistantError(new Error('maximum context length exceeded')).category,
    'context_too_long',
  );
  assert.equal(
    classifyAssistantError(new Error('ECONNREFUSED 127.0.0.1:11434'), { isLocalEndpoint: true }).category,
    'local_unreachable',
  );
  assert.equal(classifyAssistantError(new Error('Request timed out')).category, 'timeout');
  const abortErr = new Error('aborted');
  abortErr.name = 'AbortError';
  assert.equal(classifyAssistantError(abortErr).category, 'aborted');

  const retryWrappedQuota = Object.assign(
    new Error('Failed after 3 attempts. Last error: Resource has been exhausted (e.g. check quota).'),
    {
      name: 'AI_RetryError',
      lastError: Object.assign(new Error('Resource has been exhausted (e.g. check quota).'), {
        statusCode: 429,
        responseBody: JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message:
              'You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0',
          },
        }),
      }),
    },
  );
  const classifiedQuota = classifyAssistantError(retryWrappedQuota);
  assert.equal(classifiedQuota.category, 'quota_exceeded');
  assert.equal(classifiedQuota.statusCode, 429);
  assert.match(classifiedQuota.rawMessage, /exceeded your current quota/i);

  const bareCapacity400 = Object.assign(new Error('Invalid capacity parameter for request'), {
    statusCode: 400,
  });
  const classified400 = classifyAssistantError(bareCapacity400);
  assert.equal(classified400.category, 'invalid_request');
  assert.notEqual(classified400.category, 'rate_limited');
});

test('payload budgeter compacts oversized tool outputs deterministically', () => {
  const huge = {
    ok: true,
    items: Array.from({ length: 120 }, (_, i) => ({
      id: `/Lotus/Item/${i}`,
      name: `Item ${i}`,
      description: 'x'.repeat(240),
    })),
  };
  const compacted = compactToolResultForModel(huge, 3_000);
  assert.equal(compacted.truncated, true);
  assert.ok(compacted.compactedBytes <= 3_000);
  assert.ok(compacted.originalBytes > 30_000);
  assert.ok(estimateTokens('指挥官，阿耶换核桃收益最高') > 5);
});

test('cohesive 10-tool schemas validate inputs and map cleanly to canonical executors', () => {
  assert.equal(COHESIVE_TOOL_SCHEMAS.plan_relics_and_economy.safeParse({ analysisType: 'aya_exchange' }).success, true);
  assert.equal(COHESIVE_TOOL_SCHEMAS.plan_relics_and_economy.safeParse({ analysisType: 'invalid' }).success, false);

  const mapped = mapCohesiveToolToCanonical('plan_relics_and_economy', { analysisType: 'aya_exchange', limit: 5 });
  assert.equal(mapped.canonicalTool, 'run_planner');
  assert.equal(mapped.canonicalArgs.domain, 'aya_exchange');

  const todoMapped = mapCohesiveToolToCanonical('manage_todos', { action: 'add', title: '三傻 10 连' });
  assert.equal(todoMapped.canonicalTool, 'app_action');
  assert.equal(todoMapped.canonicalArgs.kind, 'todo');
  assert.equal(todoMapped.canonicalArgs.action, 'add');

  const summary = formatToolCallSummary('market_read', { kind: 'book', query: '绝路 Prime' }, false);
  assert.ok(summary.includes('绝路 Prime'));
});

test('working memory extraction and token-budgeted context window preserve entity IDs', () => {
  const mem = extractTurnWorkingMemory([
    {
      tool: 'market_read',
      result: {
        ok: true,
        tool: 'market_read',
        data: {
          kind: 'my_orders',
          result: {
            available: true,
            authenticated: true,
            verified: true,
            session: { connected: true, platform: 'pc' },
            undercutsChecked: 2,
            undercutsCapped: false,
            analysis: {
              totalOrders: 1,
              sellCount: 1,
              buyCount: 0,
              visibleCount: 1,
              hiddenCount: 0,
              totalSellPlatinum: 85,
              totalBuyPlatinum: 0,
              undercutCount: 1,
              orders: [
                {
                  orderId: 'ord-9988',
                  wfmItemId: 'wfm-1',
                  slug: 'rubico_prime_set',
                  lotusItemId: null,
                  itemNameZh: '绝路 Prime 套装',
                  itemNameEn: 'Rubico Prime Set',
                  type: 'sell',
                  platinum: 85,
                  quantity: 1,
                  perTrade: 1,
                  visible: true,
                  lowestSell: 80,
                  undercutBy: 5,
                  isUndercut: true,
                  suggestedPrice: 79,
                },
              ],
            },
          },
        },
      },
    },
  ]);

  assert.ok(mem?.marketOrders?.length === 1);
  assert.equal(mem?.marketOrders?.[0].orderId, 'ord-9988');

  const assembled = buildModelMessagesForTurn({
    history: [
      { role: 'user', content: '查我的卖单' },
      { role: 'assistant', content: '你有一单绝路 Prime 被压价', memory: mem },
    ],
    newUserPrompt: '把第 1 单改低 2p',
    contextLength: 16_000,
  });

  const assistantCtx = assembled.messages.find(m => m.role === 'assistant')?.content ?? '';
  assert.ok(assistantCtx.includes('orderId=ord-9988'));
});

test('layered prompt supports Ordis vs concise persona and injects live ambient telemetry', () => {
  const ordisPrompt = buildLayeredSystemPrompt({
    lang: 'zh',
    persona: 'ordis',
    ambient: {
      page: 'rivens',
      subView: 'unveiled',
      inventorySync: { synced: true, capturedAt: '2026-12-01T02:00:00Z', complete: true },
      worldHighlights: ["Baro Ki'Teer PRESENT"],
      recentReaction: { kind: 'kuva_spend', delta: -10500, comboCount: 3, atMs: Date.parse('2026-12-01T02:29:00Z') },
    },
    nowMs: Date.parse('2026-12-01T02:30:00Z'),
  });
  assert.ok(ordisPrompt.includes('Ordis'));
  assert.ok(ordisPrompt.includes('page=rivens, subView=unveiled'));
  assert.ok(ordisPrompt.includes('kuva_spend delta=-10500 (combo ×3)'));

  const concisePrompt = buildLayeredSystemPrompt({ lang: 'en', persona: 'concise' });
  assert.ok(concisePrompt.includes('Ordis (Concise mode)'));

  const floatingZhPrompt = buildLayeredSystemPrompt({ lang: 'zh', persona: 'ordis', surface: 'floating' });
  assert.ok(floatingZhPrompt.includes('[桌面悬浮快捷窗模式]'));
  const floatingEnPrompt = buildLayeredSystemPrompt({ lang: 'en', persona: 'ordis', surface: 'floating' });
  assert.ok(floatingEnPrompt.includes('[Floating Quick-Ask Surface]'));
});

test('dynamic starters adapt to current page & Baro and follow-up chips stay deterministic', () => {
  const rivenStarters = buildDynamicStarters({
    ambient: {
      page: 'rivens',
      subView: 'unveiled',
      inventorySync: { synced: true },
    },
    world: null,
    en: false,
  });
  assert.equal(rivenStarters.length, 3);
  assert.equal(rivenStarters[0].id, 'riven-audit');

  const seededA = buildDynamicStarters({
    ambient: { page: 'foundry', inventorySync: { synced: true } },
    world: null,
    en: false,
    seed: 101,
  });
  const seededB = buildDynamicStarters({
    ambient: { page: 'foundry', inventorySync: { synced: true } },
    world: null,
    en: false,
    seed: 20260417,
  });
  assert.equal(seededA.length, 3);
  assert.equal(seededB.length, 3);
  assert.notDeepEqual(
    seededA.map(c => c.id),
    seededB.map(c => c.id),
  );

  const chips = buildFollowUpChips(
    [],
    [
      {
        kind: 'aya_exchange',
        id: 'aya:1',
        active: true,
        rotationCountdown: '5d',
        totalAya: 12,
        voidTraces: 800,
        maxRefinableRadiants: 8,
        bestTotalEstimatedPlatinum: 420,
        topPicks: [
          {
            relicBase: 'Axi V10',
            era: 'Axi',
            ayaCost: 1,
            bestPlatPerAya: 38.5,
            radsharePlatPerAya: 38.5,
            directSellPlatPerAya: 12,
            bestStrategy: 'radshare',
            relicSlug: 'axi_v10_relic',
            missingFavoriteCount: 1,
          },
        ],
      },
    ],
    false,
  );
  assert.ok(chips.some(c => c.label.includes('Axi V10')));
});

test('buildModelMessagesForTurn coalesces consecutive user messages after errored turns and rolling summary', () => {
  const assembled = buildModelMessagesForTurn({
    history: [
      { role: 'user', content: '第一个问题' },
      { role: 'assistant', content: '网络报错', error: true },
    ],
    rollingSummary: '早期对话已讨论配卡与价格',
    newUserPrompt: '再查一次价格',
    contextLength: 16_000,
  });

  assert.equal(assembled.messages.length, 1);
  assert.equal(assembled.messages[0].role, 'user');
  assert.ok(assembled.messages[0].content.includes('[Earlier Conversation Summary]'));
  assert.ok(assembled.messages[0].content.includes('第一个问题'));
  assert.ok(assembled.messages[0].content.includes('再查一次价格'));
});

test('buildDeterministicRollingSummary condenses dropped turns, merges existing summary, and respects maxChars', () => {
  const longHistory = [
    { role: 'user' as const, content: '帮我查一下托里德灵化钢铁配卡需要哪些缺卡？' },
    {
      role: 'assistant' as const,
      content: '托里德灵化配卡已核验，当前缺少镀层膛室与致命洪流，预计需要 45p。',
      memory: {
        items: [
          { id: '/Lotus/Weapons/Torid', name: 'Torid', zh: '托里德' },
          { id: '/Lotus/Mods/GalvanizedChamber', name: 'Galvanized Chamber', zh: '镀层膛室', slug: 'galvanized_chamber' },
        ],
        plannerSummary: 'Loadout "托里德灵化": 6 ready, 1 missing tradable (~45p)',
      },
    },
    { role: 'user' as const, content: '那帮我看看今日阿耶换什么遗物最赚？' },
    { role: 'assistant' as const, content: '今日推荐换取 Axi V10，4 人光辉车期望约 38.5p/阿耶。'.repeat(18) },
    { role: 'user' as const, content: '最近这轮保留问题 A' },
    { role: 'assistant' as const, content: '最近这轮保留回答 A' },
  ];

  const assembled = buildModelMessagesForTurn({
    history: longHistory,
    newUserPrompt: '继续帮我买缺卡',
    maxHistoryTokens: 160,
  });

  assert.equal(assembled.budgetTokens, 160);
  assert.ok(assembled.droppedCount > 0);
  assert.ok(assembled.droppedMessages.length > 0);

  const summary = buildDeterministicRollingSummary({
    droppedMessages: assembled.droppedMessages,
    existingSummary: 'U: 之前聊过绝路 Prime 套装价格\nA: 最低卖价 80p',
    maxChars: 900,
  });

  assert.ok(summary.length > 0 && summary.length <= 900);
  assert.ok(summary.includes('绝路 Prime'));
  assert.ok(summary.includes('镀层膛室') || summary.includes('托里德'));

  const tight = buildDeterministicRollingSummary({
    droppedMessages: longHistory,
    existingSummary: 'U: '.repeat(120),
    maxChars: 220,
  });
  assert.ok(tight.length <= 220);
  assert.ok(tight.length > 0);
});

test('extractTurnWorkingMemory captures propose_build_loadout, web_search, and prepare_missing_purchases entities', () => {
  const mem = extractTurnWorkingMemory([
    {
      tool: 'propose_build_loadout',
      result: {
        ok: true,
        tool: 'propose_build_loadout',
        data: {
          warnings: [],
          loadout: {
            draft: {
              title: '托里德灵化 · 钢铁爆伤',
              equipmentId: '/Lotus/Weapons/Torid',
              hasCatalystOrReactor: true,
              slots: [],
            },
            templateId: 'gun',
            equipment: {
              id: '/Lotus/Weapons/Torid',
              name: 'Torid',
              zh: '托里德',
              category: 'Primary',
            },
            inventoryKnown: true,
            capacityBase: 60,
            capacityBonus: 0,
            capacityTotal: 60,
            capacityUsed: 54,
            capacityRemaining: 6,
            estimatedFormaCount: 4,
            slots: [
              {
                slotIndex: 0,
                slotKind: 'main',
                slotPolarity: 'madurai',
                itemId: '/Lotus/Mods/GalvanizedChamber',
                targetRank: 10,
                name: 'Galvanized Chamber',
                zh: '镀层膛室',
                modPolarity: 'madurai',
                baseDrain: 6,
                maxRank: 10,
                effectiveDrain: 8,
                polarityMatch: 'match',
                status: 'missing_tradable',
                ownedCount: 0,
                ownedHighestRank: null,
                endoNeeded: 30690,
                creditsNeeded: 1482327,
                tradable: true,
                marketSlug: 'galvanized_chamber',
                estimatedPrice: 18,
                favorite: false,
              },
            ],
            summary: {
              totalEquipped: 8,
              ownedReadyCount: 6,
              underleveledCount: 1,
              missingTradableCount: 1,
              missingUntradableCount: 0,
              unresolvedCount: 0,
              totalEndoNeeded: 30690,
              totalCreditsNeeded: 1482327,
              estimatedMissingPlatinum: 18,
              playerPlatinum: 200,
              platinumSufficient: true,
            },
          },
        },
      },
    },
    {
      tool: 'web_search',
      result: {
        ok: true,
        tool: 'web_search',
        data: {
          ok: true,
          query: 'Torid Incarnon steel path build',
          siteFocus: 'builds',
          usedLayer: 'builtin_public',
          sources: [],
          results: [
            { title: 'Overframe Torid', url: 'https://overframe.gg/build/1/', snippet: '...', source: 'overframe.gg' },
            { title: 'Wiki Torid', url: 'https://wiki.warframe.com/w/Torid', snippet: '...', source: 'wiki.warframe.com' },
            { title: 'Extra 3rd', url: 'https://example.com/3', snippet: '...', source: 'example.com' },
          ],
        },
      },
    },
    {
      tool: 'prepare_missing_purchases',
      result: {
        ok: true,
        tool: 'prepare_missing_purchases',
        data: {
          title: '托里德缺卡采购清单',
          playerPlatinum: 200,
          items: [
            {
              itemId: '/Lotus/Mods/VitalSense',
              nameEn: 'Vital Sense',
              nameZh: '弱点感应',
              slug: 'vital_sense',
              category: 'mod',
              targetRank: 5,
              maxRank: 5,
              rankMode: 'r0',
              referencePrice: 5,
              offers: [],
              selectedOfferIndex: 0,
              overpriced: false,
              overpriceRatio: null,
              ownedNow: false,
            },
          ],
        },
      },
    },
  ]);

  assert.ok(mem);
  assert.ok(mem.items?.some(i => i.id === '/Lotus/Weapons/Torid' && i.zh === '托里德'));
  assert.ok(mem.items?.some(i => i.id === '/Lotus/Mods/GalvanizedChamber' && i.slug === 'galvanized_chamber'));
  assert.ok(mem.items?.some(i => i.id === '/Lotus/Mods/VitalSense' && i.slug === 'vital_sense'));
  assert.ok(mem.plannerSummary?.includes('托里德灵化 · 钢铁爆伤'));
  assert.ok(mem.plannerSummary?.includes('https://overframe.gg/build/1/'));
  assert.ok(mem.plannerSummary?.includes('https://wiki.warframe.com/w/Torid'));
  assert.ok(!mem.plannerSummary?.includes('https://example.com/3'));
});

test('isLikelyTextOnlyModel detects text-only models and allows vision-capable models', () => {
  for (const textOnly of [
    'deepseek-chat',
    'deepseek-reasoner',
    'deepseek-r1',
    'deepseek-ai/DeepSeek-V3',
    'qwen-turbo',
    'qwen-max-0428',
    'llama3',
    'llama3.1:8b',
    'mistral',
    'mistral-large-latest',
  ]) {
    assert.equal(isLikelyTextOnlyModel(textOnly), true, `expected text-only: ${textOnly}`);
  }

  for (const visionModel of [
    'gpt-4o',
    'gpt-4o-mini',
    'gpt-4.1',
    'gpt-4.1-mini',
    'claude-3-5-sonnet-latest',
    'claude-sonnet-4-20250514',
    'gemini-2.5-flash',
    'qwen2.5-vl-72b-instruct',
    'qwen-vl-max',
    'llama-3.2-11b-vision',
    'qvq-72b-preview',
    'o3-mini',
    'o4-mini',
    'kimi-latest',
    '',
  ]) {
    assert.equal(isLikelyTextOnlyModel(visionModel), false, `expected vision-capable/neutral: ${visionModel}`);
  }
});

test('14th cohesive tool manage_loadouts validates schema, formats summary, and appears in layered prompt', () => {
  assert.ok(COHESIVE_TOOL_NAMES.length >= 18);
  assert.ok(ON_DEMAND_TOOL_NAMES.length >= 1);
  assert.ok(ON_DEMAND_TOOL_NAMES.includes('ordis_perform'));
  assert.ok(COHESIVE_TOOL_NAMES.includes('manage_loadouts'));

  assert.equal(
    COHESIVE_TOOL_SCHEMAS.manage_loadouts.safeParse({ action: 'list', query: 'Torid' }).success,
    true,
  );
  assert.equal(
    COHESIVE_TOOL_SCHEMAS.manage_loadouts.safeParse({
      action: 'compare',
      loadoutIds: ['ld-1', 'ld-2', 'ld-3'],
    }).success,
    true,
  );
  assert.equal(
    COHESIVE_TOOL_SCHEMAS.manage_loadouts.safeParse({
      action: 'compare',
      loadoutIds: ['ld-1', 'ld-2', 'ld-3', 'ld-4'],
    }).success,
    false,
  );
  // delete/rename/save fail closed when required fields are omitted
  assert.equal(
    COHESIVE_TOOL_SCHEMAS.manage_loadouts.safeParse({ action: 'delete' }).success,
    false,
  );
  assert.equal(
    COHESIVE_TOOL_SCHEMAS.manage_loadouts.safeParse({ action: 'delete', loadoutId: 'ld-1' }).success,
    true,
  );
  assert.equal(
    COHESIVE_TOOL_SCHEMAS.manage_loadouts.safeParse({ action: 'rename', loadoutId: 'ld-1', title: 'New Name' }).success,
    true,
  );
  assert.equal(
    COHESIVE_TOOL_SCHEMAS.manage_loadouts.safeParse({ action: 'save', shareCode: 'TLB1:abc' }).success,
    true,
  );

  assert.ok(formatToolCallSummary('manage_loadouts', { action: 'list', query: '托里德' }, false).includes('托里德'));
  assert.ok(formatToolCallSummary('manage_loadouts', { action: 'compare', loadoutIds: ['a', 'b'] }, true).includes('2'));
  assert.ok(formatToolCallSummary('manage_loadouts', { action: 'save', title: 'Steel Path' }, true).includes('Steel Path'));

  const zhSections = buildPromptSections({
    lang: 'zh',
    persona: 'ordis',
    glitchIntensity: 'classic',
    ambient: {
      page: 'market',
      inventorySync: { synced: true, capturedAt: '2026-12-01T02:00:00Z' },
      balances: { platinum: 1200, credits: 500000, endo: 25000, ducats: 400, aya: 12, masteryRank: 28 },
    },
    nowMs: Date.parse('2026-12-01T02:30:00Z'),
  });
  const zhSectionsLater = buildPromptSections({
    lang: 'zh',
    persona: 'ordis',
    glitchIntensity: 'classic',
    ambient: {
      page: 'rivens',
      inventorySync: { synced: true, capturedAt: '2026-12-01T02:00:00Z' },
      balances: { platinum: 9999, credits: 500000, endo: 25000, ducats: 400, aya: 12, masteryRank: 28 },
    },
    nowMs: Date.parse('2026-12-01T09:45:00Z'),
  });
  // Static prefix stays byte-identical across time, page, and balances for true Prompt Caching
  assert.equal(zhSections.staticPrefix, zhSectionsLater.staticPrefix);
  assert.ok(zhSections.staticPrefix.includes('——'));
  assert.ok(zhSections.dynamicContext.includes('Plat=1200'));
  assert.ok(zhSectionsLater.dynamicContext.includes('Plat=9999'));

  const enSections = buildPromptSections({ lang: 'en', persona: 'ordis', glitchIntensity: 'classic' });
  assert.ok(enSections.staticPrefix.includes('Operator'));
  assert.ok(enSections.staticPrefix.includes('[QUESTIONABLE FINANCIAL DECISION]'));
  assert.ok(enSections.staticPrefix.includes('propose_build_loadout'));
});

test('new schemas, Riven binding, new equipment categories, and manage_loadouts CRUD work end-to-end', async () => {
  // 1. query_account schemas & canonical mapping
  assert.equal(COHESIVE_TOOL_SCHEMAS.query_account.safeParse({ section: 'foundry' }).success, true);
  assert.equal(COHESIVE_TOOL_SCHEMAS.query_account.safeParse({ section: 'vendors' }).success, true);
  assert.equal(
    COHESIVE_TOOL_SCHEMAS.query_account.safeParse({
      section: 'ledger',
      days: 30,
      since: '2026-11-01',
      until: '2026-11-30',
      limit: 100,
    }).success,
    true,
  );
  const mappedLedger = mapCohesiveToolToCanonical('query_account', {
    section: 'ledger',
    days: 14,
    since: '2026-11-01',
    limit: 50,
  });
  assert.equal(mappedLedger.canonicalArgs.dataset, 'ledger');
  assert.equal((mappedLedger.canonicalArgs.where as Record<string, unknown>).days, 14);
  assert.equal((mappedLedger.canonicalArgs.where as Record<string, unknown>).since, '2026-11-01');

  // 2. Loadout Riven binding & new equipment categories (necramech, amp, k-drive, plexus)
  const catalog: LoadoutCatalogItem[] = [
    { id: '/Lotus/Powersuits/EntratiMech/NechroTech', name: 'Voidrig', zh: '虚空锐将', category: 'necramech', maxRank: 40 },
    { id: '/Lotus/Weapons/Corpus/Operator/Amp', name: '777 Amp', zh: '777 增幅器', category: 'amp', maxRank: 30 },
    { id: '/Lotus/Vehicles/Hoverboard/KDrive', name: 'K-Drive', zh: 'K 式悬浮板', category: 'k-drive', maxRank: 30 },
    { id: '/Lotus/Ships/Crewship/Plexus', name: 'Plexus', zh: '星舰 Mod 槽位', category: 'plexus', maxRank: 30 },
    { id: '/Lotus/Weapons/Tenno/Rifle/Torid', name: 'Torid', zh: '托里德', category: 'primary', maxRank: 30 },
    { id: '/Lotus/Upgrades/Mods/Rifle/Serration', name: 'Serration', zh: '膛线', category: 'mod', mod: { fusionLimit: 10, baseDrain: 4, polarity: 'madurai' } },
  ];

  for (const eqQuery of ['Voidrig', '777 Amp', 'K-Drive', 'Plexus']) {
    const res = resolveProposalToDraft(catalog, {
      equipmentQuery: eqQuery,
      mods: [{ name: 'Serration' }],
    });
    assert.ok(res.matchedEquipment, `expected equipment match for ${eqQuery}`);
  }

  const rivenProposal = resolveProposalToDraft(catalog, {
    equipmentQuery: 'Torid',
    mods: [
      { rivenId: 'riv-torid-1', slotPolarity: 'madurai' },
      { name: 'Serration', rank: 10 },
    ],
  });
  assert.equal(rivenProposal.draft.slots.some(s => s.rivenId === 'riv-torid-1'), true);
  const resolvedWithRiven = resolveBuildLoadout({
    draft: rivenProposal.draft,
    catalog,
    inventory: {
      counts: { '/Lotus/Upgrades/Mods/Rifle/Serration': 1 },
      upgradeCountsByRank: { '/Lotus/Upgrades/Mods/Rifle/Serration': { '10': 1 } },
      rivens: [
        {
          id: 'riv-torid-1',
          name: 'Critacan',
          weaponName: 'Torid',
          weaponSlug: 'torid',
          rank: 8,
          maxRank: 8,
          masteryLevel: 12,
          rerolls: 15,
          polarity: 'madurai',
          attributes: [],
          veiled: false,
          tradeable: true,
        },
      ],
    },
  });
  const rivenSlot = resolvedWithRiven.slots.find(s => s.rivenId === 'riv-torid-1');
  assert.ok(rivenSlot);
  assert.equal(rivenSlot.status, 'owned_ready');
  assert.equal(rivenSlot.name, 'Torid Critacan');

  // 3. manage_loadouts save/rename/delete CRUD with mock persistence store
  const storeRows: SavedLoadoutEntry[] = [];
  const store = {
    async list() {
      return [...storeRows];
    },
    async save(_scope: string | null | undefined, draft: typeof rivenProposal.draft) {
      const id = draft.id ?? `ld-${storeRows.length + 1}`;
      const entry: SavedLoadoutEntry = {
        id,
        accountScope: 'test',
        equipmentId: draft.equipmentId,
        title: draft.title,
        draft: { ...draft, id },
        createdAtMs: 1000,
        updatedAtMs: 2000,
      };
      const idx = storeRows.findIndex(r => r.id === id);
      if (idx >= 0) storeRows[idx] = entry;
      else storeRows.push(entry);
      return entry;
    },
    async rename(_scope: string | null | undefined, id: string, title: string) {
      const idx = storeRows.findIndex(r => r.id === id);
      if (idx < 0) return null;
      storeRows[idx] = {
        ...storeRows[idx],
        title,
        draft: { ...storeRows[idx].draft, title },
        updatedAtMs: 3000,
      };
      return storeRows[idx];
    },
    async remove(_scope: string | null | undefined, id: string) {
      const idx = storeRows.findIndex(r => r.id === id);
      if (idx >= 0) storeRows.splice(idx, 1);
    },
  };

  const shareCode = encodeLoadoutShareCode(rivenProposal.draft);
  const saveRes = await executeManageLoadoutsAction({
    args: { action: 'save', shareCode, title: 'Torid Custom' },
    catalog,
    en: true,
    store,
  });
  assert.equal(saveRes.ok, true);
  if (saveRes.ok && saveRes.tool === 'manage_loadouts') {
    assert.equal(saveRes.data.action, 'save');
    assert.equal(saveRes.data.totalSaved, 1);
    const savedId = saveRes.data.loadouts[0].id;

    const renameRes = await executeManageLoadoutsAction({
      args: { action: 'rename', loadoutId: savedId, title: 'Torid Renamed' },
      catalog,
      en: true,
      store,
    });
    assert.equal(renameRes.ok, true);
    assert.equal(storeRows[0].title, 'Torid Renamed');

    const delRes = await executeManageLoadoutsAction({
      args: { action: 'delete', loadoutId: savedId },
      catalog,
      en: true,
      store,
    });
    assert.equal(delRes.ok, true);
    assert.equal(storeRows.length, 0);
  }
});

test('market_read(riven_search, my_auctions), app_control(set_market_status), and bounded concurrency work cleanly', async () => {
  const ctx: AssistantContext = {
    catalog: [{ id: '/Lotus/Weapons/Tenno/Rifle/Torid', name: 'Torid', zh: '托里德', category: 'primary' }],
    rivenCatalog: {
      weapons: [{ id: '/Lotus/Weapons/Tenno/Rifle/Torid', slug: 'torid', name: 'Torid', omegaAtt: 1.3 }],
      attributes: [{ slug: 'critical_chance', name: 'Critical Chance' }],
    },
  };

  const session: WfmSessionInfo = {
    connected: true,
    verified: true,
    accountId: 'acc-1',
    ingameName: 'Operator',
    platform: 'pc',
  };

  let inFlightBooks = 0;
  let maxInFlightBooks = 0;
  const items: WfmItemRecord[] = [1, 2, 3, 4, 5, 6].map(n => ({
    id: `wfm-${n}`,
    slug: `item_${n}`,
    i18n: { en: { name: `Item ${n}` } },
  }));
  const myOrders: WfmOrderRecord[] = [1, 2, 3, 4, 5, 6].map(n => ({
    id: `ord-${n}`,
    itemId: `wfm-${n}`,
    type: 'sell',
    platinum: 50,
    quantity: 1,
    visible: true,
  }));

  const marketProvider: AssistantMarketProvider = {
    async getSession() {
      return session;
    },
    async getItems() {
      return items;
    },
    async getBook(_s, _slug) {
      inFlightBooks += 1;
      maxInFlightBooks = Math.max(maxInFlightBooks, inFlightBooks);
      await new Promise(resolve => setTimeout(resolve, 15));
      inFlightBooks -= 1;
      return [
        {
          id: 'b-1',
          itemId: 'wfm-1',
          type: 'sell',
          platinum: 35,
          quantity: 1,
          visible: true,
          user: { id: 'other', ingameName: 'Seller', status: 'ingame' },
        },
      ];
    },
    async getMyOrders() {
      return myOrders;
    },
  };

  // Bounded concurrency on getMyMarketOrders (cap 3, >1 concurrent)
  const ordersRes = await getMyMarketOrders(ctx, { checkUndercuts: true }, marketProvider);
  assert.equal(ordersRes.undercutsChecked, 6);
  assert.ok(maxInFlightBooks >= 2 && maxInFlightBooks <= 3, `expected bounded concurrency 2..3, got ${maxInFlightBooks}`);

  // Bounded concurrency on proposeMarketOrders
  inFlightBooks = 0;
  maxInFlightBooks = 0;
  const planRes = await proposeMarketOrders(
    ctx,
    {
      operations: [1, 2, 3, 4, 5].map(n => ({
        kind: 'create' as const,
        slug: `item_${n}`,
        orderType: 'sell' as const,
        platinum: 40,
      })),
    },
    marketProvider,
  );
  assert.equal(planRes.plan?.operations.length, 5);
  assert.ok(maxInFlightBooks >= 2 && maxInFlightBooks <= 3);

  // Bounded concurrency in mapWithConcurrency & fetchMissingPurchaseQuotes preview
  let mapPeak = 0;
  let mapActive = 0;
  const mapped = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async x => {
    mapActive += 1;
    mapPeak = Math.max(mapPeak, mapActive);
    await new Promise(r => setTimeout(r, 10));
    mapActive -= 1;
    return x * 2;
  });
  assert.deepEqual(mapped, [2, 4, 6, 8, 10]);
  assert.equal(mapPeak, 2);

  const quotes = await fetchMissingPurchaseQuotes({
    items: [
      {
        itemId: '/Lotus/Upgrades/Mods/Rifle/Serration',
        nameEn: 'Serration',
        nameZh: '膛线',
        slug: 'serration',
        category: 'mod',
        targetRank: 10,
        maxRank: 10,
        referencePrice: 15,
      },
    ],
  });
  assert.equal(quotes.length, 1);

  // riven_search & my_auctions & set_market_status
  const rivenRes = await executeAssistantTool(
    ctx,
    'market_read',
    { kind: 'riven_search', query: '托里德', positiveStats: ['Critical Chance'] },
    {
      market: marketProvider,
      async searchRivenAuctions(p) {
        assert.equal(p.weaponSlug, 'torid');
        assert.deepEqual(p.positiveStats, ['critical_chance']);
        return [
          {
            id: 'auc-1',
            visible: true,
            closed: false,
            starting_price: 400,
            buyout_price: 550,
            item: {
              type: 'riven',
              weapon_url_name: 'torid',
              name: 'Critacan',
              mod_rank: 8,
              mastery_level: 14,
              re_rolls: 12,
              polarity: 'madurai',
              attributes: [{ url_name: 'critical_chance', value: 150, positive: true }],
            },
            owner: { ingame_name: 'RivenSeller', status: 'ingame' },
          },
        ];
      },
    },
  );
  assert.equal(rivenRes.ok, true);
  if (rivenRes.ok && rivenRes.tool === 'market_read' && rivenRes.data.kind === 'riven_search') {
    assert.equal(rivenRes.data.result.found, true);
    assert.equal(rivenRes.data.result.minBuyout, 550);
  }

  const myAucRes = await executeAssistantTool(
    ctx,
    'market_read',
    { kind: 'my_auctions' },
    {
      market: marketProvider,
      async getMyAuctions() {
        return [];
      },
    },
  );
  assert.equal(myAucRes.ok, true);
  if (myAucRes.ok && myAucRes.tool === 'market_read' && myAucRes.data.kind === 'my_auctions') {
    assert.equal(myAucRes.data.result.authenticated, true);
    assert.equal(myAucRes.data.result.totalAuctions, 0);
  }

  const statusRes = await executeAssistantTool(
    ctx,
    'app_action',
    { kind: 'set_market_status', status: 'ingame' },
    {
      async setMarketStatus({ status }) {
        return {
          available: true,
          authenticated: true,
          verified: true,
          requestedStatus: status,
          applied: true,
          currentStatus: status,
          autoMode: false,
          connected: true,
          ready: true,
        };
      },
    },
  );
  assert.equal(statusRes.ok, true);
  if (statusRes.ok && statusRes.tool === 'app_action' && statusRes.data.kind === 'set_market_status') {
    assert.equal(statusRes.data.result.applied, true);
    assert.equal(statusRes.data.result.currentStatus, 'ingame');
  }
});

test('web search Reddit intent, Layer 3 degradedNote/Bilibili, external URL allowlist, and MissingPurchaseCard rank verification', async () => {
  // Non-build query with siteFocus: 'all' must NOT append " build" to Reddit query
  const loreReqs = buildBuiltinPublicSearchRequests({
    query: '1999 Hex lore quest',
    siteFocus: 'all',
    maxResults: 4,
  });
  const redditLore = loreReqs.find(r => r.id === 'reddit_warframe');
  assert.ok(redditLore);
  assert.equal(decodeURIComponent(redditLore.url).includes('build'), false);

  // Build query with siteFocus: 'builds' DOES append " build"
  const buildReqs = buildBuiltinPublicSearchRequests({
    query: 'Torid Incarnon',
    siteFocus: 'builds',
    maxResults: 4,
  });
  const redditBuild = buildReqs.find(r => r.id === 'reddit_warframe');
  assert.ok(redditBuild && decodeURIComponent(redditBuild.url).includes('build'));

  // overframe / youtube still include Bilibili in zero-key Layer 3
  const overframeReqs = buildBuiltinPublicSearchRequests({
    query: 'Torid',
    siteFocus: 'overframe',
    maxResults: 4,
  });
  assert.ok(overframeReqs.some(r => r.id === 'bilibili_public'));

  // Layer 3 returns unsupportedSiteFocus & degradedNote on overframe/youtube
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ query: { search: [] }, data: { children: [], result: [] } }), {
      status: 200,
    })) as typeof fetch;
  try {
    const ws = await executeWebSearch({
      query: 'Torid',
      siteFocus: 'overframe',
      lang: 'en',
      configOverride: { enabled: true, relayUrl: '', advancedProvider: 'none', searxngUrl: '' },
    });
    assert.equal(ws.usedLayer, 'builtin_public');
    assert.equal(ws.unsupportedSiteFocus, 'overframe');
    assert.ok(ws.degradedNote && ws.degradedNote.includes('Overframe'));
  } finally {
    globalThis.fetch = origFetch;
  }

  // Allowlisted external community URLs
  assert.equal(isAllowedExternalCommunityUrl('https://overframe.gg/build/123/'), true);
  assert.equal(isAllowedExternalCommunityUrl('https://www.bilibili.com/video/BV1xx411c7mD'), true);
  assert.equal(isAllowedExternalCommunityUrl('https://www.reddit.com/r/Warframe/comments/abc/'), true);
  assert.equal(isAllowedExternalCommunityUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isAllowedExternalCommunityUrl('https://evil.example.com/phish'), false);
  assert.equal(isAllowedExternalCommunityUrl('http://overframe.gg/build/123/'), false);
  assert.equal(extractWebSearchDomainBadge('https://www.bilibili.com/video/BV1'), 'bilibili.com');

  // A-P2-1: MissingPurchaseCard rank verification
  const maxPlan = {
    itemId: '/Lotus/Upgrades/Mods/Rifle/Serration',
    nameEn: 'Serration',
    nameZh: '膛线',
    rankMode: 'max' as const,
    targetRank: 10,
    maxRank: 10,
  };
  assert.equal(getRequiredPurchaseRank(maxPlan), 10);

  // Owning only R0 must NOT mark max-rank item as ownedNow
  assert.equal(
    isPurchaseItemOwnedInSnapshot(maxPlan, {
      counts: { '/Lotus/Upgrades/Mods/Rifle/Serration': 2 },
      upgradeCountsByRank: { '/Lotus/Upgrades/Mods/Rifle/Serration': { '0': 2 } },
    }),
    false,
  );
  // Owning R10 DOES satisfy targetRank 10
  assert.equal(
    isPurchaseItemOwnedInSnapshot(maxPlan, {
      counts: { '/Lotus/Upgrades/Mods/Rifle/Serration': 2 },
      upgradeCountsByRank: { '/Lotus/Upgrades/Mods/Rifle/Serration': { '0': 1, '10': 1 } },
    }),
    true,
  );
  // Trade event without confirmed >= rank must NOT mark ownedNow
  assert.equal(
    matchTradeReceivedForPurchaseItem(maxPlan, [
      { itemId: '/Lotus/Upgrades/Mods/Rifle/Serration', rank: null, rankKnown: false },
    ]),
    'needs_rank_verify',
  );
  assert.equal(
    matchTradeReceivedForPurchaseItem(maxPlan, [
      { itemId: '/Lotus/Upgrades/Mods/Rifle/Serration', rank: 0, rankKnown: true },
    ]),
    'needs_rank_verify',
  );
  assert.equal(
    matchTradeReceivedForPurchaseItem(maxPlan, [
      { itemId: '/Lotus/Upgrades/Mods/Rifle/Serration', rank: 10, rankKnown: true },
    ]),
    'confirmed',
  );
});

test('payloadBudgetModel preserves deep nested tool structures and keeps hard-cap fallback status & size exact', () => {
  const deepPayload = {
    ok: true,
    tool: 'run_planner',
    data: {
      result: {
        recommendedRelics: Array.from({ length: 18 }, (_, i) => ({
          relicBase: `Axi V${i}`,
          rewards: [
            { itemId: `/Lotus/Part/${i}`, name: `Prime Part ${i}`, price: 45 },
          ],
        })),
        recommendedRoutes: [
          {
            location: 'Sedna/Hydron',
            rewards: [{ itemId: '/Lotus/Res/1', name: 'Orokin Cell', missing: 4 }],
          },
        ],
      },
      vendors: [
        {
          id: 'teshin',
          offers: [
            {
              itemId: '/Lotus/Offer/1',
              prices: [{ itemId: '/Lotus/SE', currency: 'Steel Essence', quantity: 55 }],
            },
          ],
        },
      ],
      rivens: [
        {
          id: 'riv-1',
          goodRollsHint: {
            mandatorySets: [['critical_chance', 'critical_damage']],
            acceptedBadAttrs: ['zoom'],
          },
        },
      ],
      snapshot: {
        rewardMissions: [
          {
            id: 'inv-1',
            rewards: [{ id: '/Lotus/Cat', name: 'Orokin Catalyst', quantity: 1, category: 'catalyst' }],
          },
        ],
      },
      detail: {
        item: {
          recipe: {
            parts: [{ itemId: '/Lotus/Part/Chassis', name: 'Chassis', quantity: 1 }],
          },
        },
      },
      padding: 'z'.repeat(4000),
    },
  };

  const compacted = compactToolResultForModel(deepPayload, 6_000);
  assert.equal(compacted.truncated, true);
  assert.ok(compacted.compactedBytes <= 6_000);
  const serialized = JSON.stringify(compacted.payload);
  assert.equal(serialized.includes('"[nested]"'), false, 'Real nested tool data must not collapse into [nested]');
  const outData = (compacted.payload as { data: typeof deepPayload.data }).data;
  assert.equal(outData.result.recommendedRelics[0].rewards[0].name, 'Prime Part 0');
  assert.equal(outData.result.recommendedRoutes[0].rewards[0].name, 'Orokin Cell');
  assert.equal(outData.vendors[0].offers[0].prices[0].currency, 'Steel Essence');
  assert.deepEqual(outData.rivens[0].goodRollsHint.mandatorySets[0], ['critical_chance', 'critical_damage']);
  assert.equal(outData.snapshot.rewardMissions[0].rewards[0].name, 'Orokin Catalyst');
  assert.equal(outData.detail.item.recipe.parts[0].name, 'Chassis');

  // Hard-cap fallback preserves ok:false, tool, error, and stays <= maxChars even with heavy quote escaping
  const hugeErrorPayload = {
    ok: false,
    tool: 'query_data',
    error: 'Upstream query failed with "quoted" detail',
    data: Array.from({ length: 50 }, (_, i) => ({
      a: `"quoted_${i}"`.repeat(20),
      b: `\\backslash_${i}\\`.repeat(20),
    })),
  };
  const hardCapped = compactToolResultForModel(hugeErrorPayload, 320);
  assert.equal(hardCapped.truncated, true);
  assert.ok(hardCapped.compactedBytes <= 320, `expected <= 320, got ${hardCapped.compactedBytes}`);
  assert.equal(JSON.stringify(hardCapped.payload).length, hardCapped.compactedBytes);
  const fb = hardCapped.payload as { ok?: boolean; tool?: string; error?: string };
  assert.equal(fb.ok, false, 'Fallback must preserve ok:false');
  assert.equal(fb.tool, 'query_data');
  assert.equal(fb.error, 'Upstream query failed with "quoted" detail');
});

test('webSearchRuntime round-robin interleaves sources and marks Bilibili risk-control code !== 0 as failed', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('huijiwiki.com')) {
      return new Response(
        JSON.stringify({
          query: {
            search: Array.from({ length: 6 }, (_, i) => ({
              title: `Huiji_${i}`,
              snippet: `Huiji snippet ${i}`,
            })),
          },
        }),
        { status: 200 },
      );
    }
    if (url.includes('wiki.warframe.com')) {
      return new Response(
        JSON.stringify({
          query: {
            search: Array.from({ length: 3 }, (_, i) => ({
              title: `Official_${i}`,
              snippet: `Official snippet ${i}`,
            })),
          },
        }),
        { status: 200 },
      );
    }
    if (url.includes('reddit.com')) {
      return new Response(
        JSON.stringify({
          data: {
            children: Array.from({ length: 3 }, (_, i) => ({
              data: { title: `Reddit_${i}`, permalink: `/r/Warframe/comments/r${i}/post/`, selftext: 'build guide' },
            })),
          },
        }),
        { status: 200 },
      );
    }
    if (url.includes('bilibili.com')) {
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            result: Array.from({ length: 3 }, (_, i) => ({
              bvid: `BV1Test0000${i}`,
              title: `Bili_${i}`,
              description: '配卡教学',
            })),
          },
        }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    const ws = await executeWebSearch({
      query: 'Torid',
      siteFocus: 'all',
      maxResults: 6,
      fetchTopPages: false,
      configOverride: { enabled: true, relayUrl: '', advancedProvider: 'none', searxngUrl: '' },
    });
    assert.equal(ws.ok, true);
    assert.equal(ws.results.length, 6);
    const sources = new Set(ws.results.map(r => r.source));
    assert.ok(sources.has('warframe.huijiwiki.com'));
    assert.ok(sources.has('wiki.warframe.com'));
    assert.ok(sources.has('reddit.com/r/Warframe'));
    assert.ok(sources.has('bilibili.com'));

    // With siteFocus: 'builds', Reddit & Bilibili appear first
    const wsBuilds = await executeWebSearch({
      query: 'Torid build',
      siteFocus: 'builds',
      maxResults: 4,
      fetchTopPages: false,
      configOverride: { enabled: true, relayUrl: '', advancedProvider: 'none', searxngUrl: '' },
    });
    assert.deepEqual(
      wsBuilds.results.map(r => r.source),
      ['reddit.com/r/Warframe', 'bilibili.com', 'warframe.huijiwiki.com', 'wiki.warframe.com'],
    );
  } finally {
    globalThis.fetch = origFetch;
  }

  // Bilibili -412 risk control must be marked ok:false, errorKind:'http' (not ok:true / domesticOk:true)
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('bilibili.com')) {
      return new Response(JSON.stringify({ code: -412, message: 'risk control blocked' }), { status: 200 });
    }
    return new Response('Service Unavailable', { status: 503 });
  }) as typeof fetch;

  try {
    const report = await testWebSearchConnectivity({
      enabled: true,
      relayUrl: '',
      advancedProvider: 'none',
      searxngUrl: '',
    });
    const biliStatus = report.sources.find(s => s.id === 'bilibili_public');
    assert.ok(biliStatus);
    assert.equal(biliStatus.ok, false);
    assert.equal(biliStatus.errorKind, 'http');
    assert.equal(report.domesticOk, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('errorModel matches CJK errors without word-boundary traps, classifies host-binding errors, and unwraps AbortError', () => {
  // CJK auth / quota / local_unreachable errors without ASCII boundaries
  const missingKeyZh = classifyAssistantError(
    new Error('尚未为当前服务商保存 API 密钥，请在 AI 助手设置中输入并保存 API 密钥'),
  );
  assert.equal(missingKeyZh.category, 'auth_invalid');
  assert.equal(missingKeyZh.action, 'open_settings');

  assert.equal(classifyAssistantError(new Error('未保存有效密钥')).category, 'auth_invalid');
  assert.equal(classifyAssistantError(new Error('服务端返回鉴权失败')).category, 'auth_invalid');
  assert.equal(classifyAssistantError(new Error('当前账户余额不足，请充值')).category, 'quota_exceeded');
  assert.equal(classifyAssistantError(new Error('账号已欠费停机')).category, 'quota_exceeded');
  assert.equal(
    classifyAssistantError(new Error('由于目标计算机积极拒绝，无法连接。'), { isLocalEndpoint: true }).category,
    'local_unreachable',
  );

  // Rust official-domain host-binding error guides user to Custom preset with open_settings
  const hostBound = classifyAssistantError(
    new Error(
      '安全限制：服务商密钥（openai）仅允许发送至官方域名（api.openai.com），已拦截发往 relay.example.com 的跨站请求',
    ),
  );
  assert.equal(hostBound.action, 'open_settings');
  assert.equal(hostBound.category, 'auth_invalid');
  assert.match(hostBound.detailZh, /自定义|Custom/);
  assert.match(hostBound.detailEn, /Custom/i);

  // isAbortError unwraps lastError, errors, and cause (and handles cycles safely)
  const rawAbort = Object.assign(new Error('aborted'), { name: 'AbortError' });
  assert.equal(isAbortError({ name: 'AI_RetryError', lastError: rawAbort }), true);
  assert.equal(isAbortError({ name: 'AggregateError', errors: [new Error('x'), rawAbort] }), true);
  assert.equal(isAbortError(new Error('outer', { cause: rawAbort })), true);
  assert.equal(
    classifyAssistantError({ name: 'AI_RetryError', lastError: new Error('mid', { cause: rawAbort }) }).category,
    'aborted',
  );
  const cyclic: Record<string, unknown> = { name: 'OtherError' };
  cyclic.cause = cyclic;
  assert.equal(isAbortError(cyclic), false);
});

test('toolSchemas normalizes plural categories, lists singular catalog categories without Relics, and accepts routine page', () => {
  const catDesc = COHESIVE_TOOL_SCHEMAS.search_catalog.shape.category.description ?? '';
  assert.match(catDesc, /warframe/);
  assert.match(catDesc, /mod/);
  assert.equal(/\bRelics\b/i.test(catDesc), false);

  const pairs: [string, string][] = [
    ['Warframes', 'warframe'],
    ['Mods', 'mod'],
    ['Resources', 'resource'],
    ['Arcanes', 'arcane'],
    ['Companions', 'pet'],
    ['Pets', 'pet'],
    ['Sentinels', 'sentinel'],
    ['Components', 'component'],
  ];
  for (const [inputCat, expectedCat] of pairs) {
    const mapped = mapCohesiveToolToCanonical('search_catalog', { category: inputCat });
    assert.equal((mapped.canonicalArgs.where as Record<string, unknown>).category, expectedCat);
  }

  assert.equal(
    COHESIVE_TOOL_SCHEMAS.app_control.safeParse({ kind: 'navigate', page: 'routine' }).success,
    true,
  );
});

test('Unit 1: query_account filters, lean balances, trimArrayDeep non-expansion, and extended working memory', () => {
  // 1. query_account forwards filters and marks balances as summaryOnly
  const balMapped = mapCohesiveToolToCanonical('query_account', { section: 'balances' });
  assert.equal((balMapped.canonicalArgs.where as Record<string, unknown>).summaryOnly, true);

  const stockMapped = mapCohesiveToolToCanonical('query_account', {
    section: 'stock',
    category: 'Warframes',
    unmasteredOnly: true,
    tradeableOnly: true,
    minPrice: 20,
    maxPrice: 300,
  });
  const stockWhere = stockMapped.canonicalArgs.where as Record<string, unknown>;
  assert.equal(stockWhere.category, 'warframe');
  assert.equal(stockWhere.unmasteredOnly, true);
  assert.equal(stockWhere.tradeableOnly, true);
  assert.equal(stockWhere.minPrice, 20);
  assert.equal(stockWhere.maxPrice, 300);

  // 2. queryAssistantData with summaryOnly returns lean balances without dumping pendingCrafts or items
  const leanCtx = {
    catalog: [
      { id: '/Lotus/Items/NanoSpores', name: 'Nano Spores', category: 'Resources' },
      { id: '/Lotus/Items/Forma', name: 'Forma', category: 'Misc' },
    ],
    inventory: {
      counts: { '/Lotus/Items/NanoSpores': 99999 },
      pending: { '/Lotus/Items/Forma': 1 },
      pendingEntries: [{ itemType: '/Lotus/Items/Forma', completionAt: null }],
      favorites: ['/Lotus/Items/Forma'],
      masteryRank: 30,
      credits: 1_234_567,
      playerProfile: { platinum: 450, endo: 12000, ducats: 800 },
    },
  };
  const leanBalances = queryAssistantData(leanCtx as any, {
    dataset: 'inventory',
    where: { summaryOnly: true },
  });
  assert.equal(leanBalances.dataset, 'inventory');
  if (leanBalances.dataset === 'inventory') {
    assert.equal(leanBalances.balances.platinum, 450);
    assert.equal(leanBalances.pendingCrafts.length, 0);
    assert.equal(leanBalances.items.length, 0);
    assert.equal(leanBalances.pendingCraftCounts?.total, 1);
  }

  // 3. compactToolResultForModel child array must not expand larger than parent maxItems=3
  const nestedRows = Array.from({ length: 10 }, (_, idx) => ({
    id: idx,
    tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
    big: 'x'.repeat(240),
  }));
  const compacted = compactToolResultForModel({ ok: true, rows: nestedRows }, 1600);
  assert.equal(compacted.truncated, true);
  const payload = compacted.payload as { rows?: { tags?: string[] }[] };
  if (Array.isArray(payload.rows) && payload.rows[0]?.tags) {
    assert.ok(payload.rows[0].tags.length <= payload.rows.length || payload.rows[0].tags.length <= 3);
  }

  // 4. resolveModelToolPayloadBudget scales smoothly with contextLength
  assert.equal(resolveModelToolPayloadBudget(undefined), 7_200);
  assert.equal(resolveModelToolPayloadBudget(128_000), 14_000);

  // 5. extractTurnWorkingMemory captures rivens, shards, foundry, ledger, manage_loadouts
  const mem = extractTurnWorkingMemory([
    {
      tool: 'query_data',
      result: {
        ok: true,
        tool: 'query_data',
        data: {
          dataset: 'foundry',
          inventoryKnown: true,
          hasTimestamps: true,
          totalJobs: 3,
          claimableCount: 1,
          craftingCount: 2,
          unknownCount: 0,
          jobs: [],
        },
      },
    },
    {
      tool: 'manage_loadouts' as any,
      result: {
        ok: true,
        tool: 'manage_loadouts' as any,
        data: {
          saved: { id: 'ld-42', title: 'Torid Steel Path' },
        },
      } as any,
    },
  ]);
  assert.ok(mem?.plannerSummary?.includes('Foundry: 1 claimable'));
  assert.ok(mem?.plannerSummary?.includes('loadoutId=ld-42'));
});

test('inline [followups: ...] streaming parser strips tags cleanly and contextual buildFollowUpChips stays on-topic', () => {
  // Partial tail during streaming must be held back so raw tag syntax never flashes.
  const partial = splitStreamedFollowUpPrefix('目前最值钱的 4K 卡是 **盲怒**。\n[followups: 查我仓库');
  assert.equal(partial.pendingTag, true);
  assert.equal(partial.visibleText, '目前最值钱的 4K 卡是 **盲怒**。');

  // Completed inline tag extracts chips and removes the tag from visible text.
  const done = extractInlineFollowUpTags(
    '目前最值钱的 4K 卡是 **盲怒** (25p) 和 **瞬时坚毅** (22p)。\n[followups: 查我仓库里有哪些4K卡 | 怎么刷4K卡最快 | 给盲怒查实时盘口]',
  );
  assert.equal(done.cleanText, '目前最值钱的 4K 卡是 **盲怒** (25p) 和 **瞬时坚毅** (22p)。');
  assert.deepEqual(
    done.chips.map(c => c.label),
    ['查我仓库里有哪些4K卡', '怎么刷4K卡最快', '给盲怒查实时盘口'],
  );

  // Contextual fallback (no inline tag): 4K mod price query gets relevant chips, NEVER unrelated world/todo tasks.
  const worldToolRuns = [
    {
      tool: 'query_data',
      result: {
        ok: true,
        tool: 'query_data',
        data: { dataset: 'world', snapshot: { suggestedPriorities: [] } },
      },
    },
  ] as any;
  const fallbackChips = buildFollowUpChips(worldToolRuns, [], false, {
    userPrompt: '4K卡现在哪个最值钱?',
    assistantText: '目前最值钱的 4K 卡是 **盲怒** (25p)、**瞬时坚毅** (22p) 和 **过度延展** (18p)。',
  });
  assert.ok(fallbackChips.length >= 2 && fallbackChips.length <= 3);
  assert.ok(fallbackChips.every(c => c.id !== 'world-add-todo'));
  assert.ok(fallbackChips.some(c => c.label.includes('盲怒')));

  // Casual greeting produces no forced chips.
  const greetingChips = buildFollowUpChips([], [], false, {
    userPrompt: '你好',
    assistantText: '指挥官你好！有什么我可以帮你的？',
  });
  assert.equal(greetingChips.length, 0);

  // Errored prior turn MUST be completely dropped when the user asks a new unrelated question.
  const newTopicAfterError = buildModelMessagesForTurn({
    history: [
      { role: 'user', content: '今天优先刷什么？帮我看看平原周期、仲裁、裂缝和每日声望' },
      { role: 'assistant', content: '请求超时', error: true },
    ],
    newUserPrompt: '4K卡现在哪个最值钱?',
    contextLength: 16_000,
  });
  assert.equal(newTopicAfterError.messages.length, 1);
  assert.equal(newTopicAfterError.messages[0].content, '4K卡现在哪个最值钱?');
  assert.ok(!newTopicAfterError.messages[0].content.includes('今天优先刷什么'));

  // Explicit retry/continuation right after an error preserves the failed turn context.
  const retryAfterError = buildModelMessagesForTurn({
    history: [
      { role: 'user', content: '今天优先刷什么？' },
      { role: 'assistant', content: '请求超时', error: true },
    ],
    newUserPrompt: '再试一次',
    contextLength: 16_000,
  });
  assert.equal(retryAfterError.messages.length, 1);
  assert.ok(retryAfterError.messages[0].content.includes('今天优先刷什么'));
  assert.ok(retryAfterError.messages[0].content.includes('再试一次'));
});
