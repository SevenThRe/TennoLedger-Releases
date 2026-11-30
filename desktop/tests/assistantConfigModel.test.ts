import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSISTANT_PROVIDER_PRESETS,
  applyPresetToConfig,
  buildAssistantSystemPrompt,
  defaultAssistantConfig,
  extractAssistantCardsFromToolResults,
  getAssistantPreset,
  parseStoredAssistantConfig,
  serializeAssistantConfig,
  validateAssistantBaseUrl,
  validateAssistantConfig,
  type AssistantToolRunRecord,
} from '../src/assistantConfigModel.ts';

test('ships all 12 expected multi-provider presets with valid protocols and defaults', () => {
  const expectedIds = [
    'deepseek',
    'openai',
    'anthropic',
    'google',
    'qwen',
    'kimi',
    'glm',
    'siliconflow',
    'openrouter',
    'ollama',
    'lmstudio',
    'custom',
  ];
  assert.deepEqual(
    ASSISTANT_PROVIDER_PRESETS.map(p => p.id),
    expectedIds,
  );

  assert.equal(getAssistantPreset('deepseek')?.baseUrl, 'https://api.deepseek.com/v1');
  assert.equal(getAssistantPreset('deepseek')?.defaultModel, 'deepseek-chat');
  assert.equal(getAssistantPreset('openai')?.protocol, 'openai');
  assert.equal(getAssistantPreset('anthropic')?.protocol, 'anthropic');
  assert.equal(getAssistantPreset('google')?.protocol, 'google');
  assert.equal(getAssistantPreset('qwen')?.baseUrl, 'https://dashscope.aliyuncs.com/compatible-mode/v1');
  assert.equal(getAssistantPreset('kimi')?.baseUrl, 'https://api.moonshot.cn/v1');
  assert.equal(getAssistantPreset('glm')?.baseUrl, 'https://open.bigmodel.cn/api/paas/v4');
  assert.equal(getAssistantPreset('siliconflow')?.baseUrl, 'https://api.siliconflow.cn/v1');
  assert.equal(getAssistantPreset('openrouter')?.baseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(getAssistantPreset('ollama')?.requiresApiKey, false);
  assert.equal(getAssistantPreset('ollama')?.baseUrl, 'http://127.0.0.1:11434/v1');
  assert.equal(getAssistantPreset('lmstudio')?.requiresApiKey, false);
  assert.equal(getAssistantPreset('lmstudio')?.baseUrl, 'http://127.0.0.1:1234/v1');
  assert.equal(getAssistantPreset('custom')?.baseUrl, '');
  assert.equal(getAssistantPreset('custom')?.defaultModel, '');
});

test('defaultAssistantConfig and applyPresetToConfig switch providers cleanly', () => {
  const initial = defaultAssistantConfig();
  assert.equal(initial.presetId, 'deepseek');
  assert.equal(initial.protocol, 'openai-compatible');
  assert.equal(initial.model, 'deepseek-chat');

  const anthropic = applyPresetToConfig(initial, 'anthropic');
  assert.equal(anthropic.presetId, 'anthropic');
  assert.equal(anthropic.protocol, 'anthropic');
  assert.equal(anthropic.baseUrl, 'https://api.anthropic.com/v1');
  assert.equal(anthropic.model, 'claude-sonnet-4-20250514');
  assert.equal(anthropic.requiresApiKey, true);

  const ollama = applyPresetToConfig(anthropic, 'ollama');
  assert.equal(ollama.presetId, 'ollama');
  assert.equal(ollama.protocol, 'openai-compatible');
  assert.equal(ollama.requiresApiKey, false);

  const custom = applyPresetToConfig(ollama, 'custom');
  assert.equal(custom.presetId, 'custom');
  assert.equal(custom.baseUrl, '');
  assert.equal(custom.model, '');
});

test('parseStoredAssistantConfig and serializeAssistantConfig handle round-trip, corruption, and never persist secrets', () => {
  const cfg = applyPresetToConfig(defaultAssistantConfig(), 'google');
  const serialized = serializeAssistantConfig({
    ...cfg,
    model: ' gemini-2.5-pro ',
    // Simulate an accidental extra field at runtime
    ...({ apiKey: 'sk-should-never-serialize' } as Record<string, unknown>),
  });
  assert.ok(!serialized.includes('sk-should-never-serialize'));

  const parsed = parseStoredAssistantConfig(serialized);
  assert.equal(parsed.presetId, 'google');
  assert.equal(parsed.protocol, 'google');
  assert.equal(parsed.model, 'gemini-2.5-pro');

  assert.deepEqual(parseStoredAssistantConfig(null), defaultAssistantConfig());
  assert.deepEqual(parseStoredAssistantConfig('not-json{'), defaultAssistantConfig());
  assert.deepEqual(parseStoredAssistantConfig('[]'), defaultAssistantConfig());

  const unknownPreset = parseStoredAssistantConfig(
    JSON.stringify({ presetId: 'nonexistent', protocol: 'openai', baseUrl: 'https://x.test/v1', model: 'm1' }),
  );
  assert.equal(unknownPreset.presetId, 'custom');
  assert.equal(unknownPreset.protocol, 'openai');
  assert.equal(unknownPreset.baseUrl, 'https://x.test/v1');
  assert.equal(unknownPreset.model, 'm1');
});

test('validateAssistantBaseUrl enforces HTTPS for remote hosts and allows HTTP only on loopback', () => {
  assert.equal(validateAssistantBaseUrl('https://api.deepseek.com/v1/').ok, true);
  assert.equal(validateAssistantBaseUrl('http://127.0.0.1:11434/v1').ok, true);
  assert.equal(validateAssistantBaseUrl('http://localhost:1234/v1').ok, true);
  assert.equal(validateAssistantBaseUrl('http://[::1]:11434/v1').ok, true);

  const insecure = validateAssistantBaseUrl('http://api.deepseek.com/v1');
  assert.equal(insecure.ok, false);
  if (!insecure.ok) assert.equal(insecure.code, 'insecure_http');

  const fileUrl = validateAssistantBaseUrl('file:///C:/secret');
  assert.equal(fileUrl.ok, false);
  if (!fileUrl.ok) assert.equal(fileUrl.code, 'unsupported_scheme');

  const creds = validateAssistantBaseUrl('https://user:pass@api.openai.com/v1');
  assert.equal(creds.ok, false);
  if (!creds.ok) assert.equal(creds.code, 'embedded_credentials');

  const empty = validateAssistantBaseUrl('   ');
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.code, 'empty');
});

test('validateAssistantConfig checks baseUrl, model, and API key rules across cloud and local presets', () => {
  const deepseek = defaultAssistantConfig();
  const missingKey = validateAssistantConfig(deepseek, false, '');
  assert.equal(missingKey.ok, false);
  assert.equal(missingKey.errors.some(e => e.field === 'apiKey'), true);

  assert.equal(validateAssistantConfig(deepseek, true, '').ok, true);
  assert.equal(validateAssistantConfig(deepseek, false, 'sk-inline-key').ok, true);

  const ollama = applyPresetToConfig(deepseek, 'ollama');
  assert.equal(validateAssistantConfig(ollama, false, '').ok, true);

  const emptyModel = validateAssistantConfig({ ...ollama, model: '  ' }, false, '');
  assert.equal(emptyModel.ok, false);
  assert.equal(emptyModel.errors.some(e => e.field === 'model'), true);
});

test('buildAssistantSystemPrompt returns localized tool-grounded instructions', () => {
  const zh = buildAssistantSystemPrompt('zh');
  assert.ok(zh.includes('search_items'));
  assert.ok(zh.includes('plan_farming'));
  assert.ok(zh.includes('get_daily_snapshot'));
  assert.ok(zh.includes('resolve_and_open_wiki'));

  const en = buildAssistantSystemPrompt('en');
  assert.ok(en.includes('TennoLedger Assistant'));
  assert.ok(en.includes('openBrowser: true'));
});

test('extractAssistantCardsFromToolResults extracts validated wiki, farm route, and daily priority cards', () => {
  const toolRuns: AssistantToolRunRecord[] = [
    {
      tool: 'resolve_and_open_wiki',
      result: {
        ok: true,
        tool: 'resolve_and_open_wiki',
        data: {
          language: 'zh',
          matchedItem: { id: '/Lotus/Items/OrokinCell', name: 'Orokin Cell', zh: '奥罗金电池' },
          primary: {
            provider: 'huiji',
            url: 'https://warframe.huijiwiki.com/wiki/Special:Search?search=%E5%A5%A5%E7%BD%97%E9%87%91%E7%94%B5%E6%B1%A0',
            direct: false,
            labelZh: '灰机 Wiki',
            labelEn: 'Huiji Wiki',
          },
          alternate: {
            provider: 'english',
            url: 'https://wiki.warframe.com/w/Orokin_Cell',
            direct: true,
            labelZh: '英文 Wiki',
            labelEn: 'English Wiki',
          },
          openRequested: true,
          openAllowed: true,
          opened: true,
        },
      },
    },
    {
      tool: 'search_items',
      result: {
        ok: true,
        tool: 'search_items',
        data: {
          queryList: ['Orokin Cell'],
          totalMatched: 2,
          items: [
            {
              id: '/Lotus/Items/OrokinCell',
              name: 'Orokin Cell',
              zh: '奥罗金电池',
              category: 'resource',
              owned: 12,
              favorite: false,
              // Duplicate URL should be deduplicated
              wikiUrl:
                'https://warframe.huijiwiki.com/wiki/Special:Search?search=%E5%A5%A5%E7%BD%97%E9%87%91%E7%94%B5%E6%B1%A0',
            },
            {
              id: '/Lotus/Items/Evil',
              name: 'Evil',
              owned: 0,
              favorite: false,
              // Untrusted URL must be rejected
              wikiUrl: 'https://evil.example.com/wiki/Orokin_Cell',
            },
          ],
        },
      },
    },
    {
      tool: 'plan_farming',
      result: {
        ok: true,
        tool: 'plan_farming',
        data: {
          inventoryKnown: true,
          goals: [],
          missingMaterials: [],
          recommendedRoutes: [
            {
              key: 'saturn-helena',
              location: 'Saturn / Helena (Defense)',
              rotation: null,
              sourceKind: 'region',
              targetCount: 2,
              combinedChance: 0.15,
              suggested: true,
              rewards: [
                {
                  itemId: '/Lotus/Items/OrokinCell',
                  name: 'Orokin Cell',
                  zh: '奥罗金电池',
                  missing: 10,
                  bestChance: 0.15,
                  expectedLoops: 7,
                },
              ],
            },
          ],
          uncoveredTargets: [],
        },
      },
    },
    {
      tool: 'get_daily_snapshot',
      result: {
        ok: true,
        tool: 'get_daily_snapshot',
        data: {
          generatedAt: '2026-11-30T12:00:00Z',
          nextDailyReset: '2026-12-01T00:00:00Z',
          worldUpdatedAt: '2026-11-30T11:59:00Z',
          worldStale: false,
          cycles: [],
          arbitration: { current: null, next: null, nextHighValue: null, upcoming: [] },
          fissures: [],
          rewardMissions: [],
          bounties: [],
          voidTrader: null,
          circuit: null,
          standing: { current: true, capturedAt: null, remainingPools: [] },
          accountSummary: { favoritesCount: 0, pendingCraftsCount: 0, topFavorites: [] },
          suggestedPriorities: [
            {
              kind: 'reward_mission',
              urgency: 'high',
              title: '奥罗金催化剂警报',
              detail: '剩余 45m',
            },
          ],
        },
      },
    },
    {
      tool: 'plan_farming',
      result: { ok: false, tool: 'plan_farming', error: 'ignored' },
    },
  ];

  const cards = extractAssistantCardsFromToolResults(toolRuns);
  const wikiCards = cards.filter(c => c.kind === 'wiki');
  const routeCards = cards.filter(c => c.kind === 'farm_route');
  const priorityCards = cards.filter(c => c.kind === 'daily_priority');

  assert.equal(wikiCards.length, 2);
  assert.equal(wikiCards[0].provider, 'huiji');
  assert.equal(wikiCards[0].opened, true);
  assert.equal(wikiCards[1].provider, 'english');
  assert.equal(routeCards.length, 1);
  assert.equal(routeCards[0].location, 'Saturn / Helena (Defense)');
  assert.equal(priorityCards.length, 1);
  assert.equal(priorityCards[0].urgency, 'high');
});
