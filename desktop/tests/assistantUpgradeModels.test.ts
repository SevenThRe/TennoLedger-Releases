import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProfileKeySentinel,
  defaultAssistantConfigStore,
  getActiveAssistantProfile,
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
  buildModelMessagesForTurn,
  extractTurnWorkingMemory,
} from '../src/assistant/contextWindowModel.ts';
import { buildLayeredSystemPrompt } from '../src/assistant/promptModel.ts';
import {
  buildDynamicStarters,
  buildFollowUpChips,
} from '../src/assistant/suggestionsModel.ts';
import {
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
  assert.equal(rivenStarters[0].id, 'riven-audit');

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
