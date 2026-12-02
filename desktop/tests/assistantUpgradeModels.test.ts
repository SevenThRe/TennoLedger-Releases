import test from 'node:test';
import assert from 'node:assert/strict';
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
import { classifyAssistantError } from '../src/assistant/errorModel.ts';
import {
  compactToolResultForModel,
  estimateTokens,
} from '../src/assistant/payloadBudgetModel.ts';
import {
  buildDeterministicRollingSummary,
  buildModelMessagesForTurn,
  extractTurnWorkingMemory,
} from '../src/assistant/contextWindowModel.ts';
import { buildLayeredSystemPrompt } from '../src/assistant/promptModel.ts';
import {
  buildDynamicStarters,
  buildFollowUpChips,
} from '../src/assistant/suggestionsModel.ts';
import {
  COHESIVE_TOOL_NAMES,
  COHESIVE_TOOL_SCHEMAS,
  formatToolCallSummary,
  mapCohesiveToolToCanonical,
} from '../src/assistant/toolSchemas.ts';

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
  assert.equal(getActiveAssistantProfile(switched).model, 'deepseek-chat');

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
  assert.equal(COHESIVE_TOOL_NAMES.length, 14);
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
  assert.equal(
    COHESIVE_TOOL_SCHEMAS.manage_loadouts.safeParse({ action: 'delete' }).success,
    false,
  );

  assert.ok(formatToolCallSummary('manage_loadouts', { action: 'list', query: '托里德' }, false).includes('托里德'));
  assert.ok(formatToolCallSummary('manage_loadouts', { action: 'compare', loadoutIds: ['a', 'b'] }, true).includes('2'));

  const zhPrompt = buildLayeredSystemPrompt({ lang: 'zh', persona: 'ordis' });
  const enPrompt = buildLayeredSystemPrompt({ lang: 'en', persona: 'ordis' });
  assert.ok(zhPrompt.includes('14 个核心工具'));
  assert.ok(zhPrompt.includes('manage_loadouts'));
  assert.ok(enPrompt.includes('14 Canonical Tools'));
  assert.ok(enPrompt.includes('manage_loadouts'));
});
