import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSISTANT_PROVIDER_PRESETS,
  ASSISTANT_SAVED_KEY_SENTINEL,
  applyPresetToConfig,
  buildModelsEndpointRequest,
  defaultAssistantConfig,
  extractAssistantCardsFromToolResults,
  filterProviderModels,
  filterStreamingVisibleCards,
  formatCompactContextWindow,
  formatModelPricePair,
  getAssistantPreset,
  getOfficialPresetHostWarning,
  humanizeModelTitle,
  isChatCapableModelId,
  isOrdisAiReady,
  OFFICIAL_PRESET_HOST_SUFFIXES,
  parseProviderModelsResponse,
  parseStoredAssistantConfig,
  resolveModelPickerMeta,
  resolveModelVendorSlug,
  serializeAssistantConfig,
  stripPastedAssistantEndpointSuffix,
  validateAssistantBaseUrl,
  validateAssistantConfig,
  type AssistantToolRunRecord,
} from '../src/assistantConfigModel.ts';

test('ships all 16 expected multi-provider presets with valid protocols and defaults', () => {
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
    'groq',
    'xai',
    'volcengine',
    'minimax',
    'ollama',
    'lmstudio',
    'custom',
  ];
  assert.deepEqual(
    ASSISTANT_PROVIDER_PRESETS.map(p => p.id),
    expectedIds,
  );

  assert.equal(getAssistantPreset('deepseek')?.baseUrl, 'https://api.deepseek.com/v1');
  assert.equal(getAssistantPreset('deepseek')?.defaultModel, '');
  assert.equal(getAssistantPreset('openai')?.protocol, 'openai');
  assert.equal(getAssistantPreset('anthropic')?.protocol, 'anthropic');
  assert.equal(getAssistantPreset('google')?.protocol, 'google');
  assert.equal(getAssistantPreset('qwen')?.baseUrl, 'https://dashscope.aliyuncs.com/compatible-mode/v1');
  assert.equal(getAssistantPreset('kimi')?.baseUrl, 'https://api.moonshot.cn/v1');
  assert.equal(getAssistantPreset('glm')?.baseUrl, 'https://open.bigmodel.cn/api/paas/v4');
  assert.equal(getAssistantPreset('siliconflow')?.baseUrl, 'https://api.siliconflow.cn/v1');
  assert.equal(getAssistantPreset('openrouter')?.baseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(getAssistantPreset('groq')?.baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(getAssistantPreset('groq')?.defaultModel, '');
  assert.equal(getAssistantPreset('xai')?.baseUrl, 'https://api.x.ai/v1');
  assert.equal(getAssistantPreset('xai')?.defaultModel, '');
  assert.equal(getAssistantPreset('volcengine')?.baseUrl, 'https://ark.cn-beijing.volces.com/api/v3');
  assert.equal(getAssistantPreset('volcengine')?.defaultModel, '');
  assert.equal(getAssistantPreset('minimax')?.baseUrl, 'https://api.minimaxi.com/v1');
  assert.equal(getAssistantPreset('minimax')?.defaultModel, '');
  assert.equal(getAssistantPreset('ollama')?.requiresApiKey, false);
  assert.equal(getAssistantPreset('ollama')?.baseUrl, 'http://127.0.0.1:11434/v1');
  assert.equal(getAssistantPreset('lmstudio')?.requiresApiKey, false);
  assert.equal(getAssistantPreset('lmstudio')?.baseUrl, 'http://127.0.0.1:1234/v1');
  assert.equal(getAssistantPreset('custom')?.baseUrl, '');
  assert.equal(getAssistantPreset('custom')?.defaultModel, '');
  for (const preset of ASSISTANT_PROVIDER_PRESETS) {
    assert.equal(preset.defaultModel, '', `preset ${preset.id} must not hardcode defaultModel`);
    assert.equal(preset.suggestedModels, undefined, `preset ${preset.id} must not hardcode suggestedModels`);
  }
});

test('defaultAssistantConfig and applyPresetToConfig switch providers cleanly without hardcoded models', () => {
  const initial = defaultAssistantConfig();
  assert.equal(initial.presetId, 'deepseek');
  assert.equal(initial.protocol, 'openai-compatible');
  assert.equal(initial.model, '');

  const anthropic = applyPresetToConfig(initial, 'anthropic');
  assert.equal(anthropic.presetId, 'anthropic');
  assert.equal(anthropic.protocol, 'anthropic');
  assert.equal(anthropic.baseUrl, 'https://api.anthropic.com/v1');
  assert.equal(anthropic.model, '');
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
  const deepseek = { ...defaultAssistantConfig(), model: 'test-chat-model' };
  const missingKey = validateAssistantConfig(deepseek, false, '');
  assert.equal(missingKey.ok, false);
  assert.equal(missingKey.errors.some(e => e.field === 'apiKey'), true);

  assert.equal(validateAssistantConfig(deepseek, true, '').ok, true);
  assert.equal(validateAssistantConfig(deepseek, false, 'sk-inline-key').ok, true);

  const ollama = { ...applyPresetToConfig(deepseek, 'ollama'), model: 'local-chat-model' };
  assert.equal(validateAssistantConfig(ollama, false, '').ok, true);

  const emptyModel = validateAssistantConfig({ ...ollama, model: '  ' }, false, '');
  assert.equal(emptyModel.ok, false);
  assert.equal(emptyModel.errors.some(e => e.field === 'model'), true);
});

test('google preset has empty defaultModel until live models are fetched', () => {
  const google = getAssistantPreset('google');
  assert.equal(google?.defaultModel, '');
  assert.equal(google?.suggestedModels, undefined);
});

test('buildModelsEndpointRequest constructs protocol-specific URLs, auth headers, and Ollama fallback', () => {
  const openaiReq = buildModelsEndpointRequest(
    { protocol: 'openai', baseUrl: 'https://api.openai.com/v1/', requiresApiKey: true },
    ASSISTANT_SAVED_KEY_SENTINEL,
  );
  assert.equal(openaiReq.url, 'https://api.openai.com/v1/models');
  assert.equal(openaiReq.headers.Authorization, `Bearer ${ASSISTANT_SAVED_KEY_SENTINEL}`);
  assert.equal(openaiReq.fallbackUrls, undefined);

  const ollamaReq = buildModelsEndpointRequest(
    { protocol: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', requiresApiKey: false },
    '',
  );
  assert.equal(ollamaReq.url, 'http://127.0.0.1:11434/v1/models');
  assert.equal(ollamaReq.headers.Authorization, undefined);
  assert.deepEqual(ollamaReq.fallbackUrls, ['http://127.0.0.1:11434/api/tags']);

  const anthropicReq = buildModelsEndpointRequest(
    { protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', requiresApiKey: true },
    'sk-ant-123',
  );
  assert.equal(anthropicReq.url, 'https://api.anthropic.com/v1/models?limit=100');
  assert.equal(anthropicReq.headers['x-api-key'], 'sk-ant-123');
  assert.equal(anthropicReq.headers['anthropic-version'], '2023-06-01');

  const googleReq = buildModelsEndpointRequest(
    { protocol: 'google', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', requiresApiKey: true },
    ASSISTANT_SAVED_KEY_SENTINEL,
  );
  assert.equal(
    googleReq.url,
    'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
  );
  assert.deepEqual(googleReq.headers, { 'x-goog-api-key': ASSISTANT_SAVED_KEY_SENTINEL });
});

test('parseProviderModelsResponse parses OpenAI, Ollama, Anthropic, and Google Gemini formats and filters cleanly', () => {
  // OpenAI / OpenAI-compatible with duplicates & utility models (utility/embedding models filtered out)
  const openaiModels = parseProviderModelsResponse('openai', {
    data: [
      { id: 'text-embedding-3-large', owned_by: 'openai' },
      { id: 'gpt-4.1-mini', owned_by: 'openai', context_length: 1000000 },
      { id: 'gpt-4.1', owned_by: 'openai' },
      { id: 'gpt-4.1-mini', owned_by: 'openai' },
    ],
  });
  assert.deepEqual(
    openaiModels.map(m => m.id),
    ['gpt-4.1-mini', 'gpt-4.1'],
  );
  assert.equal(openaiModels[0].contextLength, 1000000);

  // Bare array format
  const bareArray = parseProviderModelsResponse('openai-compatible', [
    { id: 'deepseek-chat', name: 'DeepSeek Chat' },
    'deepseek-reasoner',
  ]);
  assert.equal(bareArray.length, 2);
  assert.equal(bareArray[0].label, 'DeepSeek Chat');
  assert.equal(bareArray[1].id, 'deepseek-reasoner');

  // Ollama /api/tags format
  const ollamaModels = parseProviderModelsResponse('openai-compatible', {
    models: [
      { name: 'qwen2.5:14b', model: 'qwen2.5:14b', details: { family: 'qwen2' } },
      { name: 'llama3.1:8b', details: { family: 'llama' } },
    ],
  });
  assert.deepEqual(
    ollamaModels.map(m => ({ id: m.id, ownedBy: m.ownedBy })),
    [
      { id: 'qwen2.5:14b', ownedBy: 'qwen2' },
      { id: 'llama3.1:8b', ownedBy: 'llama' },
    ],
  );

  // Anthropic format
  const anthropicModels = parseProviderModelsResponse('anthropic', {
    data: [
      { id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4' },
      { id: 'claude-3-5-haiku-latest', display_name: 'Claude 3.5 Haiku' },
    ],
  });
  assert.equal(anthropicModels.length, 2);
  assert.equal(anthropicModels[0].label, 'Claude Sonnet 4');
  assert.equal(anthropicModels[0].ownedBy, 'anthropic');

  // Google Gemini format: strips models/ prefix, filters out non-chat media/utility models & ranks flash-lite ahead of gemma/preview
  const googleModels = parseProviderModelsResponse('google', {
    models: [
      {
        name: 'models/gemini-2.5-flash-preview-tts',
        displayName: 'Gemini 2.5 Flash TTS',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/gemini-2.5-flash-image',
        displayName: 'Gemini 2.5 Flash Image',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/lyria-3.5',
        displayName: 'Lyria 3.5',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/gemini-robotics-er-2-preview',
        displayName: 'Gemini Robotics',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/gemma-4-26b-a4b-it',
        displayName: 'Gemma 4',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/gemini-3.5-flash-lite',
        displayName: 'Gemini 3.5 Flash Lite',
        inputTokenLimit: 1048576,
        supportedGenerationMethods: ['generateContent', 'countTokens'],
      },
      {
        name: 'models/text-embedding-004',
        displayName: 'Text Embedding 004',
        supportedGenerationMethods: ['embedContent'],
      },
      {
        name: 'models/gemini-2.5-pro',
        displayName: 'Gemini 2.5 Pro',
        supportedGenerationMethods: ['generateContent'],
      },
    ],
  });
  assert.deepEqual(
    googleModels.map(m => m.id),
    ['gemini-3.5-flash-lite', 'gemini-2.5-pro', 'gemma-4-26b-a4b-it'],
  );
  assert.equal(googleModels[0].label, 'Gemini 3.5 Flash Lite');
  assert.equal(googleModels[0].contextLength, 1048576);

  // filterProviderModels
  const all = [...openaiModels, ...anthropicModels, ...googleModels];
  assert.equal(filterProviderModels(all, '').length, all.length);
  assert.deepEqual(
    filterProviderModels(all, 'sonnet').map(m => m.id),
    ['claude-sonnet-4-20250514'],
  );
  assert.deepEqual(
    filterProviderModels(all, 'google flash').map(m => m.id),
    ['gemini-3.5-flash-lite'],
  );
});

test('extractAssistantCardsFromToolResults extracts validated wiki, farm route, and daily priority cards', () => {
  const toolRuns: AssistantToolRunRecord[] = [
    {
      tool: 'resolve_wiki',
      result: {
        ok: true,
        tool: 'resolve_wiki',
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
      tool: 'run_planner',
      result: {
        ok: true,
        tool: 'run_planner',
        data: {
          domain: 'farming',
          result: {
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
    },
    {
      tool: 'query_data',
      result: {
        ok: true,
        tool: 'query_data',
        data: {
          dataset: 'world',
          resurgenceSummary: { active: false, countdown: '—', totalOffers: 0, ayaRelicCount: 0 },
          snapshot: {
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
    },
    {
      tool: 'run_planner',
      result: { ok: false, tool: 'run_planner', error: 'ignored' },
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

test('extractAssistantCardsFromToolResults extracts cards from all 6 canonical primitives', () => {
  const toolRuns: AssistantToolRunRecord[] = [
    {
      tool: 'query_data',
      result: {
        ok: true,
        tool: 'query_data',
        data: {
          dataset: 'catalog',
          mode: 'detail',
          detail: {
            found: true,
            item: {
              id: '/Lotus/Powersuits/Runner/GaussPrime',
              name: 'Gauss Prime',
              zh: 'Gauss Prime',
              category: 'warframe',
              prime: true,
              vaulted: false,
              ownership: {
                inventoryKnown: true,
                owned: 1,
                rank: 30,
                mastered: true,
                pending: 0,
                favorite: true,
              },
              detail: {},
              recipe: null,
              usedIn: [],
              drops: [],
              relics: [
                {
                  base: 'Axi G12',
                  era: 'Axi',
                  vaulted: false,
                  rewardItemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint',
                  rewardName: 'Gauss Prime Systems Blueprint',
                  intactChance: 2,
                  radiantChance: 10,
                  ownedTotal: 3,
                  ownedByRefinement: { Intact: 3 },
                },
              ],
              market: { slug: 'gauss_prime_set', price: 48, tradable: true },
              wiki: {
                primary: {
                  provider: 'english',
                  url: 'https://wiki.warframe.com/w/Gauss/Prime',
                  direct: true,
                  labelZh: '英文 Wiki',
                  labelEn: 'English Wiki',
                },
                alternate: {
                  provider: 'huiji',
                  url: 'https://warframe.huijiwiki.com/wiki/Gauss_Prime',
                  direct: true,
                  labelZh: '灰机 Wiki',
                  labelEn: 'Huiji Wiki',
                },
              },
            },
          },
        },
      },
    },
    {
      tool: 'run_planner',
      result: {
        ok: true,
        tool: 'run_planner',
        data: {
          domain: 'mastery',
          result: {
            inventoryKnown: true,
            masteryRank: 18,
            nextRankProgress: { current: 50000, needed: 92500, remaining: 42500, percent: 54, approximate: false },
            categoryBreakdown: [],
            primeCompletionPercent: 62,
            totalCandidates: 12,
            ready: [
              {
                itemId: '/Lotus/Weapons/Tenno/Rifle/Braton',
                name: 'Braton',
                zh: '布莱顿',
                category: 'primary',
                prime: false,
                rank: 0,
                maxRank: 30,
                potentialXp: 3000,
                owned: true,
                ready: true,
                probability: null,
                cost: null,
                xpPerPlat: null,
                missingPartsCount: 0,
                masteryBlocked: false,
              },
            ],
            relics: [],
            cheapest: [],
          },
        },
      },
    },
    {
      tool: 'run_planner',
      result: {
        ok: true,
        tool: 'run_planner',
        data: {
          domain: 'relics',
          result: {
            workflow: 'cracking_advisor',
            inventoryKnown: true,
            totalMatched: 1,
            targetRelics: [],
            recommendedRelics: [
              {
                id: '/Lotus/Types/Game/Projections/T4VoidProjectionG12Radiant',
                base: 'Axi G12',
                name: 'Axi G12 Radiant',
                era: 'Axi',
                refinement: 'Radiant',
                vaulted: false,
                owned: 4,
                expectedPlatinum: 28.5,
                expectedDucats: 55.2,
                missingRewardsCount: 2,
                favoriteMatch: true,
                topRewards: [
                  {
                    itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSystemsBlueprint',
                    name: 'Gauss Prime Systems Blueprint',
                    chance: 10,
                    price: 35,
                    ducats: 100,
                    owned: 0,
                  },
                ],
              },
            ],
          },
        },
      },
    },
    {
      tool: 'run_planner',
      result: {
        ok: true,
        tool: 'run_planner',
        data: {
          domain: 'inventory_value',
          result: {
            inventoryKnown: true,
            balances: { platinum: 420, credits: 1500000, endo: 45000, ducats: 820 },
            completeSellableSets: [
              {
                setId: 'set-frost',
                slug: 'frost_prime_set',
                parentId: '/Lotus/Powersuits/Frost/FrostPrime',
                name: 'Frost Prime Set',
                readyCount: 2,
                unitPrice: 95,
                totalPrice: 190,
                ducatsEach: 260,
              },
            ],
            topSellableItems: [],
            estimatedLiquidPlatinum: {
              completeSetsTotal: 190,
              sellableItemsTotal: 310,
              duplicatesOnlyTotal: 120,
              unpricedSetsCount: 0,
              unpricedItemsCount: 0,
            },
          },
        },
      },
    },
    {
      tool: 'app_action',
      result: {
        ok: true,
        tool: 'app_action',
        data: {
          kind: 'favorite',
          result: {
            action: 'add',
            updated: [{ id: '/Lotus/Powersuits/Runner/GaussPrime', name: 'Gauss Prime' }],
            skipped: [],
            failed: [],
          },
        },
      },
    },
    {
      tool: 'app_action',
      result: {
        ok: true,
        tool: 'app_action',
        data: {
          kind: 'navigate',
          result: {
            page: 'resources',
            view: 'shards',
            pageLabelZh: '资源',
            pageLabelEn: 'Resources',
            viewLabelZh: '源力石',
            viewLabelEn: 'Archon shards',
            navigated: true,
            marketOpened: false,
          },
        },
      },
    },
  ];

  const cards = extractAssistantCardsFromToolResults(toolRuns);
  assert.equal(cards.filter(c => c.kind === 'item_inspect').length, 1);
  assert.equal(cards.filter(c => c.kind === 'mastery_summary').length, 1);
  assert.equal(cards.filter(c => c.kind === 'relic_plan').length, 1);
  assert.equal(cards.filter(c => c.kind === 'valuation_summary').length, 1);
  assert.equal(cards.filter(c => c.kind === 'action_notice').length, 2);

  const inspectCard = cards.find(c => c.kind === 'item_inspect');
  assert.ok(inspectCard && inspectCard.kind === 'item_inspect');
  assert.equal(inspectCard.tradeTarget?.slug, 'gauss_prime_set');
  assert.equal(inspectCard.price, 48);
  assert.equal(inspectCard.wikiUrl, 'https://wiki.warframe.com/w/Gauss/Prime');

  // Also extract todo_action card from app_action(kind:'todo')
  const todoCards = extractAssistantCardsFromToolResults([
    {
      tool: 'app_action',
      result: {
        ok: true,
        tool: 'app_action',
        data: {
          kind: 'todo',
          result: {
            action: 'add',
            saved: true,
            totalCount: 1,
            readyNowCount: 1,
            triggeredNowCount: 1,
            waitingCount: 0,
            completedCount: 0,
            affectedTodo: {
              todo: {
                id: 'todo-eidolon-1',
                title: '今日三傻',
                category: 'eidolon',
                priority: 0,
                current: 0,
                target: 3,
                completed: false,
                resetPolicy: 'daily',
                notifyEnabled: true,
                source: 'ai',
                trigger: { kind: 'cycle', cycleId: 'cetus', targetState: 'night' },
                createdAt: '2026-11-30T15:00:00.000Z',
                updatedAt: '2026-11-30T15:00:00.000Z',
              },
              evaluation: {
                status: 'ready',
                isTriggeredWindow: true,
                windowKey: 'cycle:cetus:night:2026-11-30T15:30:00.000Z',
                badgeZh: '夜灵平野·夜晚',
                badgeEn: 'Plains of Eidolon · Night',
                detailZh: '夜灵平野当前为夜晚，剩余 30m 00s',
                detailEn: 'Plains of Eidolon is Night (30m 00s left)',
                expiresAt: '2026-11-30T15:30:00.000Z',
                countdownZh: '30m 00s',
                countdownEn: '30m 00s',
              },
            },
            items: [],
          },
        },
      },
    },
  ]);
  assert.equal(todoCards.length, 1);
  assert.equal(todoCards[0].kind, 'todo_action');
  if (todoCards[0].kind === 'todo_action') {
    assert.equal(todoCards[0].saved, true);
    assert.equal(todoCards[0].isTriggeredWindow, true);
    assert.equal(todoCards[0].badgeZh, '夜灵平野·夜晚');
  }
});

test('getOfficialPresetHostWarning detects mismatched relay hosts and matches Rust suffix rules', () => {
  // All 13 cloud presets have official domain suffixes
  assert.equal(Object.keys(OFFICIAL_PRESET_HOST_SUFFIXES).length, 13);

  // Valid official hosts & subdomains (including alternate official domains & trailing dot)
  assert.equal(
    getOfficialPresetHostWarning({ presetId: 'deepseek', baseUrl: 'https://api.deepseek.com/v1' }).mismatch,
    false,
  );
  assert.equal(
    getOfficialPresetHostWarning({ presetId: 'openai', baseUrl: 'https://api.openai.com./v1' }).mismatch,
    false,
  );
  assert.equal(
    getOfficialPresetHostWarning({
      presetId: 'qwen',
      baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    }).mismatch,
    false,
  );
  assert.equal(
    getOfficialPresetHostWarning({ presetId: 'kimi', baseUrl: 'https://api.moonshot.ai/v1' }).mismatch,
    false,
  );
  assert.equal(
    getOfficialPresetHostWarning({ presetId: 'glm', baseUrl: 'https://api.z.ai/api/paas/v4' }).mismatch,
    false,
  );
  assert.equal(
    getOfficialPresetHostWarning({ presetId: 'minimax', baseUrl: 'https://api.minimax.io/v1' }).mismatch,
    false,
  );
  assert.equal(
    getOfficialPresetHostWarning({
      presetId: 'google',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    }).mismatch,
    false,
  );

  // Mismatched third-party relays, lookalike suffix spoofing, and loopback relays under official presets
  const relayWarn = getOfficialPresetHostWarning({
    presetId: 'openai',
    baseUrl: 'https://my-relay.example.com/v1',
  });
  assert.equal(relayWarn.mismatch, true);
  assert.equal(relayWarn.host, 'my-relay.example.com');
  assert.deepEqual(relayWarn.expectedDomains, ['openai.com']);

  const spoofWarn = getOfficialPresetHostWarning({
    presetId: 'openai',
    baseUrl: 'https://evilopenai.com/v1',
  });
  assert.equal(spoofWarn.mismatch, true);
  assert.equal(spoofWarn.host, 'evilopenai.com');

  const googleSubdomainWarn = getOfficialPresetHostWarning({
    presetId: 'google',
    baseUrl: 'https://proxy.googleapis.com/v1beta',
  });
  assert.equal(googleSubdomainWarn.mismatch, true);
  assert.deepEqual(googleSubdomainWarn.expectedDomains, ['generativelanguage.googleapis.com']);

  const loopbackOnOfficial = getOfficialPresetHostWarning({
    presetId: 'deepseek',
    baseUrl: 'http://127.0.0.1:8080/v1',
  });
  assert.equal(loopbackOnOfficial.mismatch, true);
  assert.equal(loopbackOnOfficial.host, '127.0.0.1');

  // Custom & local presets never warn; empty/invalid URLs do not double-warn
  assert.equal(
    getOfficialPresetHostWarning({ presetId: 'custom', baseUrl: 'https://my-relay.example.com/v1' }).mismatch,
    false,
  );
  assert.equal(
    getOfficialPresetHostWarning({ presetId: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' }).mismatch,
    false,
  );
  assert.equal(
    getOfficialPresetHostWarning({ presetId: 'lmstudio', baseUrl: 'http://127.0.0.1:1234/v1' }).mismatch,
    false,
  );
  assert.equal(getOfficialPresetHostWarning({ presetId: 'openai', baseUrl: '' }).mismatch, false);
  assert.equal(getOfficialPresetHostWarning({ presetId: 'openai', baseUrl: 'not-a-url' }).mismatch, false);
});

test('isOrdisAiReady disables AI cleanly when cloud API key or model is missing and enables on saved/inline/local config', () => {
  const unpickedCloud = defaultAssistantConfig();
  assert.equal(isOrdisAiReady(unpickedCloud, true), false);

  const cloudCfg = { ...unpickedCloud, model: 'test-chat-model' };
  assert.equal(isOrdisAiReady(cloudCfg, false), false);
  assert.equal(isOrdisAiReady(cloudCfg, false, '   '), false);
  assert.equal(isOrdisAiReady(cloudCfg, true), true);
  assert.equal(isOrdisAiReady(cloudCfg, false, 'sk-test-inline-key'), true);

  const ollamaCfg = { ...applyPresetToConfig(cloudCfg, 'ollama'), model: 'local-chat-model' };
  assert.equal(isOrdisAiReady(ollamaCfg, false), true);

  assert.equal(isOrdisAiReady({ ...cloudCfg, model: '   ' }, true), false);
  assert.equal(isOrdisAiReady({ ...cloudCfg, baseUrl: 'http://example.com/v1' }, true), false);
});

test('resolveModelPickerMeta and parseProviderModelsResponse format 2x2 title, vendor·id, live pricing, and context window', () => {
  const parsed = parseProviderModelsResponse('openai-compatible', {
    data: [
      {
        id: 'google/gemini-3.6-flash',
        name: 'Google: Gemini 3.6 Flash',
        pricing: { prompt: '0.00000075', completion: '0.00000375' },
        top_provider: { context_length: 1_048_576 },
      },
      {
        id: 'deepseek-chat',
        owned_by: 'system',
        context_length: 128_000,
      },
    ],
  });
  const gem = parsed.find(m => m.id === 'google/gemini-3.6-flash');
  assert.ok(gem);
  const gemMeta = resolveModelPickerMeta(gem, 'openrouter');
  assert.equal(gemMeta.title, 'Gemini 3.6 Flash');
  assert.equal(gemMeta.subtitle, 'google · gemini-3.6-flash');
  assert.equal(gemMeta.priceLabel, '$0.75/$3.75');
  assert.equal(gemMeta.contextLabel, '1M');

  const ds = parsed.find(m => m.id === 'deepseek-chat');
  assert.ok(ds);
  const dsMeta = resolveModelPickerMeta(ds, 'deepseek');
  assert.equal(dsMeta.title, 'DeepSeek Chat');
  assert.equal(dsMeta.subtitle, 'deepseek · deepseek-chat');
  assert.equal(dsMeta.contextLabel, '128K');
  assert.ok(dsMeta.priceLabel);

  assert.equal(humanizeModelTitle('claude-sonnet-4-20250514'), 'Claude Sonnet 4');
  assert.equal(resolveModelVendorSlug({ id: 'gpt-4.1-mini', ownedBy: 'system' }), 'openai');
  assert.equal(formatCompactContextWindow(1_000_000), '1M');
  assert.equal(formatCompactContextWindow(200_000), '200K');
  assert.equal(formatModelPricePair({ input: 0.3, output: 2.5 }), '$0.3/$2.50');
  assert.equal(formatModelPricePair({ input: 2, output: 10 }), '$2.00/$10.00');
});

test('extractAssistantCardsFromToolResults gates unrelated daily_priority and todo list cards and filterStreamingVisibleCards hides passive cards while waiting', () => {
  const toolRuns: AssistantToolRunRecord[] = [
    {
      tool: 'query_data',
      result: {
        ok: true,
        tool: 'query_data',
        data: {
          dataset: 'world',
          snapshot: {
            generatedAt: '2026-12-05T14:00:00.000Z',
            nextDailyReset: '2026-12-06T00:00:00.000Z',
            worldUpdatedAt: null,
            worldStale: false,
            cycles: [],
            arbitration: { current: null, nextHighValue: null, upcoming: [] },
            fissures: [],
            rewardMissions: [],
            bounties: [],
            voidTrader: null,
            circuit: null,
            standing: { current: true, capturedAt: null, remainingPools: [] },
            accountSummary: { favoritesCount: 0, pendingCraftsCount: 0, topFavorites: [] },
            suggestedPriorities: [
              {
                kind: 'cycle',
                urgency: 'medium',
                title: '夜灵平野夜晚中（剩余 1h 50m）',
                detail: '适合进行夜灵狩猎。',
              },
              {
                kind: 'standing',
                urgency: 'medium',
                title: '7 个集团尚有每日声望额度',
                detail: '坚守者 21,500',
              },
            ],
          },
        },
      },
    },
    {
      tool: 'query_data',
      result: {
        ok: true,
        tool: 'query_data',
        data: {
          dataset: 'todos',
          result: {
            action: 'list',
            saved: false,
            totalCount: 2,
            readyNowCount: 2,
            triggeredNowCount: 2,
            waitingCount: 0,
            completedCount: 0,
            items: [],
          },
        },
      },
    },
  ];

  // Unrelated market question MUST NOT emit daily_priority or read-only todo_action(list) cards.
  const unrelatedCards = extractAssistantCardsFromToolResults(toolRuns, {
    userPrompt: '4K卡现在哪个最值钱?',
  });
  assert.equal(unrelatedCards.length, 0);

  // Explicit daily brief question keeps daily_priority cards (still suppresses unrelated todo list).
  const dailyCards = extractAssistantCardsFromToolResults(toolRuns, {
    userPrompt: '今天优先刷什么？帮我看看夜灵平野和每日声望',
  });
  assert.equal(dailyCards.filter(c => c.kind === 'daily_priority').length, 2);
  assert.equal(dailyCards.filter(c => c.kind === 'todo_action').length, 0);

  // Explicit todo question keeps todo_action(list) card.
  const todoCards = extractAssistantCardsFromToolResults(toolRuns, {
    userPrompt: '看看我待办清单里有哪些 ready 的',
  });
  assert.equal(todoCards.filter(c => c.kind === 'todo_action').length, 1);

  // Mid-stream filter hides passive task cards while preserving interactive approval cards.
  const allCards = extractAssistantCardsFromToolResults(toolRuns);
  assert.equal(filterStreamingVisibleCards(allCards).length, 0);
  const mixed = [
    ...allCards,
    {
      kind: 'market_plan' as const,
      id: 'plan-1',
    },
  ];
  assert.deepEqual(
    filterStreamingVisibleCards(mixed).map(c => c.kind),
    ['market_plan'],
  );
});

test('stripPastedAssistantEndpointSuffix and validateAssistantBaseUrl clean pasted full endpoint URLs', () => {
  const teleai = stripPastedAssistantEndpointSuffix(
    'https://api-maas.teleai.com.cn/v1/chat/completions',
    'openai-compatible',
  );
  assert.deepEqual(teleai, {
    url: 'https://api-maas.teleai.com.cn/v1',
    strippedSuffix: '/chat/completions',
  });

  const validated = validateAssistantBaseUrl(
    'https://api-maas.teleai.com.cn/v1/chat/completions/',
    { protocol: 'openai-compatible' },
  );
  assert.equal(validated.ok, true);
  if (validated.ok) {
    assert.equal(validated.normalizedUrl, 'https://api-maas.teleai.com.cn/v1');
    assert.equal(validated.strippedEndpointSuffix, '/chat/completions');
  }

  assert.equal(isChatCapableModelId('Xing4.1-Preview'), true);

  const cases: readonly [string, string, string][] = [
    ['https://api.openai.com/v1/responses', 'https://api.openai.com/v1', '/responses'],
    ['https://api.openai.com/v1/completions', 'https://api.openai.com/v1', '/completions'],
    ['https://api.anthropic.com/v1/messages', 'https://api.anthropic.com/v1', '/messages'],
    ['https://api.openai.com/v1/embeddings', 'https://api.openai.com/v1', '/embeddings'],
    ['https://api.openai.com/v1/models', 'https://api.openai.com/v1', '/models'],
    ['https://open.bigmodel.cn/api/paas/v4/CHAT/COMPLETIONS', 'https://open.bigmodel.cn/api/paas/v4', '/CHAT/COMPLETIONS'],
    ['https://api-maas.teleai.com.cn/chat/completions', 'https://api-maas.teleai.com.cn', '/chat/completions'],
    [
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      'https://generativelanguage.googleapis.com/v1beta',
      '/models/gemini-2.5-flash:generateContent',
    ],
    [
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse',
      'https://generativelanguage.googleapis.com/v1beta',
      '/models/gemini-2.5-flash:streamGenerateContent',
    ],
  ];
  for (const [input, expectedUrl, expectedSuffix] of cases) {
    const res = stripPastedAssistantEndpointSuffix(input);
    assert.equal(res.url, expectedUrl, input);
    assert.equal(res.strippedSuffix, expectedSuffix, input);
  }

  const unchanged = stripPastedAssistantEndpointSuffix('https://api-maas.teleai.com.cn/v1/');
  assert.equal(unchanged.url, 'https://api-maas.teleai.com.cn/v1');
  assert.equal(unchanged.strippedSuffix, undefined);

  const healedStored = parseStoredAssistantConfig(
    JSON.stringify({
      presetId: 'custom',
      protocol: 'openai-compatible',
      baseUrl: 'https://api-maas.teleai.com.cn/v1/chat/completions',
      model: 'Xing4.1-Preview',
      requiresApiKey: true,
    }),
  );
  assert.equal(healedStored.baseUrl, 'https://api-maas.teleai.com.cn/v1');
  assert.equal(healedStored.model, 'Xing4.1-Preview');
});

test('buildModelsEndpointRequest normalizes pasted suffixes and adds /v1/models fallback for bare hosts', () => {
  const teleaiReq = buildModelsEndpointRequest(
    {
      protocol: 'openai-compatible',
      baseUrl: 'https://api-maas.teleai.com.cn/v1/chat/completions',
      requiresApiKey: true,
    },
    'sk-teleai',
  );
  assert.equal(teleaiReq.url, 'https://api-maas.teleai.com.cn/v1/models');
  assert.equal(teleaiReq.headers.Authorization, 'Bearer sk-teleai');
  assert.equal(teleaiReq.fallbackUrls, undefined);

  const bareHostReq = buildModelsEndpointRequest(
    {
      protocol: 'openai-compatible',
      baseUrl: 'https://api-maas.teleai.com.cn',
      requiresApiKey: true,
    },
    'sk-teleai',
  );
  assert.equal(bareHostReq.url, 'https://api-maas.teleai.com.cn/models');
  assert.deepEqual(bareHostReq.fallbackUrls, ['https://api-maas.teleai.com.cn/v1/models']);

  const bareOpenAiReq = buildModelsEndpointRequest(
    {
      protocol: 'openai',
      baseUrl: 'https://api-maas.teleai.com.cn/chat/completions',
      requiresApiKey: true,
    },
    'sk-teleai',
  );
  assert.equal(bareOpenAiReq.url, 'https://api-maas.teleai.com.cn/models');
  assert.deepEqual(bareOpenAiReq.fallbackUrls, ['https://api-maas.teleai.com.cn/v1/models']);

  const googlePastedReq = buildModelsEndpointRequest(
    {
      protocol: 'google',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      requiresApiKey: true,
    },
    'AIzaKey',
  );
  assert.equal(
    googlePastedReq.url,
    'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
  );
});

test('parseProviderModelsResponse supports nested MaaS envelopes and alternative model ID keys', () => {
  const envelopes: readonly [string, unknown][] = [
    ['data.data + model_id', { code: 0, data: { data: [{ model_id: 'Xing4.1-Preview', displayName: 'Xing 4.1 Preview', ownedBy: 'teleai' }] } }],
    ['data.list + modelId', { data: { list: [{ modelId: 'Xing4.1-Preview', provider: 'teleai' }] } }],
    ['data.models + modelName', { data: { models: [{ modelName: 'Xing4.1-Preview' }] } }],
    ['data.items + model', { data: { items: [{ model: 'Xing4.1-Preview' }] } }],
    ['top-level list + id', { list: [{ id: 'Xing4.1-Preview' }] }],
    ['top-level items + name', { items: [{ name: 'Xing4.1-Preview' }] }],
    ['top-level result + id', { result: [{ id: 'Xing4.1-Preview' }] }],
    ['top-level models with explicit id', { models: [{ id: 'Xing4.1-Preview', name: 'TeleAI Xing 4.1 Preview', owned_by: 'teleai' }] }],
  ];

  for (const [label, payload] of envelopes) {
    const parsed = parseProviderModelsResponse('openai-compatible', payload);
    assert.equal(parsed.length, 1, label);
    assert.equal(parsed[0].id, 'Xing4.1-Preview', label);
  }

  const explicitModelsResp = parseProviderModelsResponse('openai-compatible', {
    models: [{ id: 'Xing4.1-Preview', name: 'TeleAI Xing 4.1 Preview', owned_by: 'teleai' }],
  });
  assert.equal(explicitModelsResp[0].id, 'Xing4.1-Preview');
  assert.equal(explicitModelsResp[0].label, 'TeleAI Xing 4.1 Preview');
  assert.equal(explicitModelsResp[0].ownedBy, 'teleai');
});
