import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCAL_EMBED_DIM,
  LOCAL_EMBED_MODEL_ID,
  cosineSimilarity,
  embedLocalText,
  l2Norm,
  rankEpisodesHybridLocal,
  rankMemoriesHybridLocal,
  rankSessionsHybridLocal,
  rrfFuse,
} from '../src/assistant/semanticVectorModel.ts';
import {
  applyMemoryConsolidationOps,
  formatEpisodeTimelineBlock,
  guardExternalConsolidationOps,
  isMemoryEntryExpired,
  selectRelevantMemories,
  type OrdisEpisodeEntry,
  type OrdisMemoryEntry,
} from '../src/assistant/memoryModel.ts';
import {
  buildDeterministicSleepTimeReflection,
  buildSleepTimeReflectionPrompt,
  parseSleepTimeReflectionJson,
} from '../src/assistant/memoryReflectionModel.ts';
import {
  clearOrdisEpisodes,
  fetchRemoteEmbedding,
  getLastOrbiterShipLog,
  getMultilingualModelStatus,
  listOrdisEpisodes,
  listOrdisMemories,
  recordOrdisEpisode,
  runOrdisSleepTimeReflection,
  runPostTurnMemoryConsolidation,
  searchOrdisEpisodes,
  searchOrdisMemoriesHybrid,
  supersedeOrdisMemory,
  touchOrdisMemoriesUsed,
  upsertOrdisMemory,
} from '../src/assistant/memoryRuntime.ts';
import { buildLocalHabitProfile } from '../src/assistant/habitProfilerModel.ts';
import {
  saveAssistantTurn,
  searchAssistantSessionsHybrid,
} from '../src/assistant/sessionRuntime.ts';
import {
  maybeRunAutomaticSleepReflection,
  prepareOrdisMemoryAndEmotion,
  shouldRunBackgroundSemanticConsolidation,
} from '../src/assistant/useOrdisChatRuntime.ts';
import {
  executeSearchPastSessionsToolAction,
} from '../src/assistant/appCapabilitiesModel.ts';
import { DEFAULT_CAPABILITY_REGISTRY } from '../src/assistant/capabilities/index.ts';
import { COHESIVE_TOOL_SCHEMAS } from '../src/assistant/toolSchemas.ts';
import {
  defaultAssistantConfig,
  parseStoredAssistantConfig,
  serializeAssistantConfig,
} from '../src/assistantConfigModel.ts';

function installMockLocalStorage(): () => void {
  const store = new Map<string, string>();
  const mock: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  const prev = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: mock,
    configurable: true,
    writable: true,
  });
  return () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: prev,
      configurable: true,
      writable: true,
    });
  };
}

function makeMemory(
  id: string,
  content: string,
  opts: Partial<OrdisMemoryEntry> = {},
): OrdisMemoryEntry {
  return {
    id,
    category: opts.category ?? 'fact',
    content,
    importance: opts.importance ?? 3,
    pinned: opts.pinned ?? false,
    source: opts.source ?? 'auto_extracted',
    memoryType: opts.memoryType ?? 'semantic',
    recallCount: opts.recallCount ?? 0,
    ...(opts.topicKey ? { topicKey: opts.topicKey } : {}),
    ...(opts.confidence !== undefined ? { confidence: opts.confidence } : {}),
    ...(opts.seenCount !== undefined ? { seenCount: opts.seenCount } : {}),
    ...(opts.validUntilMs !== undefined ? { validUntilMs: opts.validUntilMs } : {}),
    ...(opts.supersededBy !== undefined ? { supersededBy: opts.supersededBy } : {}),
    createdAtMs: opts.createdAtMs ?? 1_700_000_000_000,
    updatedAtMs: opts.updatedAtMs ?? 1_700_000_000_000,
    lastUsedAtMs: opts.lastUsedAtMs ?? 1_700_000_000_000,
  };
}

test('semanticVectorModel produces 256-dim L2-normalized vectors with strong cross-lingual Warframe similarity', () => {
  const vRelic = embedLocalText('relic');
  const vWalnut = embedLocalText('核桃');
  const vRelicZh = embedLocalText('遗物');
  assert.equal(vRelic.length, LOCAL_EMBED_DIM);
  assert.ok(Math.abs(l2Norm(vRelic) - 1) < 0.01);

  const simWalnutRelic = cosineSimilarity(vWalnut, vRelic);
  const simWalnutZhRelic = cosineSimilarity(vWalnut, vRelicZh);
  assert.ok(simWalnutRelic > 0.45, `Expected 核桃 <-> relic > 0.45, got ${simWalnutRelic}`);
  assert.ok(simWalnutZhRelic > 0.45, `Expected 核桃 <-> 遗物 > 0.45, got ${simWalnutZhRelic}`);

  const simCritBuild = cosineSimilarity(embedLocalText('暴击配卡'), embedLocalText('crit build'));
  assert.ok(simCritBuild > 0.45, `Expected 暴击配卡 <-> crit build > 0.45, got ${simCritBuild}`);

  const simTrade = cosineSimilarity(
    embedLocalText('我想攒钱卖货'),
    embedLocalText('platinum trading profit'),
  );
  assert.ok(simTrade > 0.35, `Expected trading paraphrase > 0.35, got ${simTrade}`);

  const simUnrelated = cosineSimilarity(embedLocalText('核桃遗物'), embedLocalText('执刑官源力石'));
  assert.ok(simWalnutRelic > simUnrelated + 0.3);

  assert.ok(rrfFuse(1, 1) > rrfFuse(1, null));
  assert.equal(rrfFuse(null, null), 0);
});

test('rankMemoriesHybridLocal retrieves cross-lingual semantic matches and filters expired entries unless requested', () => {
  const now = 1_700_500_000_000;
  const entries: OrdisMemoryEntry[] = [
    makeMemory('m-relic', 'Prefer running Axi relic radshares for prime parts', {
      category: 'playstyle',
      importance: 4,
      updatedAtMs: now - 10_000,
    }),
    makeMemory('m-eidolon', 'Hunts Eidolons every Cetus night', {
      category: 'playstyle',
      importance: 4,
      updatedAtMs: now - 10_000,
    }),
    makeMemory('m-expired', '主玩旧核桃开荒（已过时）', {
      category: 'playstyle',
      importance: 5,
      validUntilMs: now - 5_000,
      supersededBy: 'm-relic',
    }),
  ];

  const activeHits = rankMemoriesHybridLocal(entries, '最近想开核桃', { limit: 5, nowMs: now });
  assert.equal(activeHits.length, 2);
  assert.equal(activeHits[0].record.id, 'm-relic');
  assert.ok(activeHits[0].vectorScore > 0.3);

  const allHits = rankMemoriesHybridLocal(entries, '核桃', {
    limit: 5,
    includeExpired: true,
    nowMs: now,
  });
  assert.equal(allHits.length, 3);
  assert.ok(allHits.some(h => h.record.id === 'm-expired'));

  const selected = selectRelevantMemories(entries, '开核桃', 3, now);
  assert.equal(selected.some(e => e.id === 'm-expired'), false);
  assert.equal(selected[0].id, 'm-relic');
});

test('guardExternalConsolidationOps enforces exclusive topicKey superseding, secret filtering, dedup, and pinned protection', () => {
  const now = 1_700_100_000_000;
  const existing: OrdisMemoryEntry[] = [
    makeMemory('m-main', '主玩 Saryn Prime', {
      category: 'playstyle',
      topicKey: 'main_frame',
      source: 'auto_extracted',
      pinned: false,
    }),
    makeMemory('m-pin', '平台是 PC', {
      category: 'fact',
      topicKey: 'platform',
      source: 'manual',
      pinned: true,
    }),
    makeMemory('m-goal', '目标：刷满 Torid 灵化适配器', {
      category: 'goal',
      source: 'auto_extracted',
    }),
  ];

  const guarded = guardExternalConsolidationOps(
    existing,
    [
      // 1. Secret must be rejected
      {
        action: 'ADD',
        category: 'fact',
        content: 'My token is sk-proj-1234567890abcdefghijklmnop',
      },
      // 2. Exclusive topicKey ADD must convert into supersede UPDATE instead of creating duplicate
      {
        action: 'ADD',
        category: 'playstyle',
        topicKey: 'main_frame',
        content: '主玩 Gauss Prime',
        importance: 4,
      },
      // 3. Attempting to overwrite pinned exclusive topic must be blocked
      {
        action: 'ADD',
        category: 'fact',
        topicKey: 'platform',
        content: '平台是 PS5',
      },
      // 4. Attempting to DELETE pinned entry must be blocked
      {
        action: 'DELETE',
        targetId: 'm-pin',
        category: 'fact',
        content: '平台是 PC',
      },
      // 5. Duplicate of existing goal must be skipped
      {
        action: 'ADD',
        category: 'goal',
        content: '目标：刷满 Torid 灵化适配器',
      },
      // 6. Novel memory + duplicate in same batch -> only kept once
      {
        action: 'ADD',
        category: 'preference',
        content: '挂单喜欢比最低价少 1p 快速出货',
        memoryType: 'procedural',
      },
      {
        action: 'ADD',
        category: 'preference',
        content: '挂单喜欢比最低价少 1p 快速出货',
        memoryType: 'procedural',
      },
    ],
    now,
  );

  assert.equal(guarded.length, 2);
  assert.equal(guarded[0].action, 'UPDATE');
  assert.equal(guarded[0].targetId, 'm-main');
  assert.equal(guarded[0].supersedeTargetId, 'm-main');
  assert.match(guarded[0].content, /Gauss Prime/);

  assert.equal(guarded[1].action, 'ADD');
  assert.equal(guarded[1].memoryType, 'procedural');

  // Pure temporal history preservation mode marks old entry validUntilMs + supersededBy
  const withHistory = applyMemoryConsolidationOps(existing, guarded, now, 'acct-test', {
    preserveTemporalHistory: true,
  });
  const oldMain = withHistory.find(e => e.id === 'm-main');
  assert.ok(oldMain);
  assert.equal(isMemoryEntryExpired(oldMain, now), true);
  assert.ok(oldMain.supersededBy);
  assert.ok(withHistory.some(e => e.id === oldMain.supersededBy && /Gauss Prime/.test(e.content)));
});

test('memoryRuntime supports temporal superseding, touchRecalled persistence, and episodic storage', async () => {
  const restore = installMockLocalStorage();
  try {
    const scope = 'acct-sem-1';
    const initial = await upsertOrdisMemory({
      accountScope: scope,
      category: 'playstyle',
      content: '主玩 Saryn Prime',
      source: 'auto_extracted',
      topicKey: 'main_frame',
    });

    // LLM extraOp switches exclusive main_frame -> supersedes Saryn instead of duplicating
    const consRes = await runPostTurnMemoryConsolidation({
      accountScope: scope,
      userText: '',
      assistantText: '',
      lang: 'zh',
      extraOps: [
        {
          action: 'ADD',
          category: 'playstyle',
          topicKey: 'main_frame',
          content: '主玩 Gauss Prime',
          importance: 4,
        },
      ],
    });
    assert.equal(consRes.applied.length, 1);

    const active = await listOrdisMemories({ accountScope: scope, includeExpired: false });
    assert.equal(active.length, 1);
    assert.match(active[0].content, /Gauss Prime/);
    assert.notEqual(active[0].id, initial.id);

    const withHistory = await listOrdisMemories({ accountScope: scope, includeExpired: true });
    assert.equal(withHistory.length, 2);
    const superseded = withHistory.find(m => m.id === initial.id);
    assert.ok(superseded);
    assert.equal(superseded.supersededBy, active[0].id);
    assert.ok(typeof superseded.validUntilMs === 'number');

    // Hybrid search with touchRecalled increments recallCount & updates lastUsedAtMs
    const recallNow = Date.now() + 50_000;
    const hits = await searchOrdisMemoriesHybrid({
      accountScope: scope,
      query: '高斯 跑男',
      limit: 5,
      touchRecalled: true,
      nowMs: recallNow,
    });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].record.recallCount, 1);
    assert.equal(hits[0].record.lastUsedAtMs, recallNow);

    const afterTouch = await listOrdisMemories({ accountScope: scope });
    assert.equal(afterTouch[0].recallCount, 1);
    assert.equal(afterTouch[0].lastUsedAtMs, recallNow);

    const extraTouched = await touchOrdisMemoriesUsed({
      accountScope: scope,
      ids: [active[0].id],
      nowMs: recallNow + 1000,
    });
    assert.equal(extraTouched, 1);

    // Explicit supersede helper works directly
    const newer = await upsertOrdisMemory({
      accountScope: scope,
      category: 'playstyle',
      content: '主玩 Volt Prime',
      source: 'auto_extracted',
      topicKey: 'main_frame',
    });
    const okSup = await supersedeOrdisMemory({
      accountScope: scope,
      oldId: active[0].id,
      newId: newer.id,
      nowMs: recallNow + 2000,
    });
    assert.equal(okSup, true);

    // Episodes: record, list, search, clear
    const recOk = await recordOrdisEpisode({
      accountScope: scope,
      episode: {
        kind: 'milestone',
        title: '完成托里德灵化',
        summary: '本周回廊拿到了托里德灵化之源并完成 5 福马极化',
        entities: ['Torid', '灵化'],
        importance: 5,
      },
    });
    assert.equal(recOk, true);
    const eps = await listOrdisEpisodes({ accountScope: scope });
    assert.equal(eps.length, 1);
    const epHits = await searchOrdisEpisodes({ accountScope: scope, query: 'Torid incarnon' });
    assert.equal(epHits.length, 1);
    assert.equal(epHits[0].episode.title, '完成托里德灵化');

    const clearedEps = await clearOrdisEpisodes({ accountScope: scope });
    assert.equal(clearedEps, 1);
    assert.equal((await listOrdisEpisodes({ accountScope: scope })).length, 0);
  } finally {
    restore();
  }
});

test('habitProfilerModel merges auto-captured exchanges and learns procedural habits', () => {
  const profile = buildLocalHabitProfile(
    {
      recentTrades: [
        { side: 'sale', platinum: 80, category: 'prime', name: 'Mesa Prime Set' },
      ],
      recentExchanges: [
        {
          kind: 'sale',
          sent: [{ itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSet', quantity: 1 }],
          received: [{ itemId: '/AF_Special/Platinum', quantity: 95 }],
          referenceItem: { itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaussPrimeSet', quantity: 1 },
        },
        {
          kind: 'sale',
          sent: [{ itemId: '/AF_Special/Riven/Torid/Critatis', quantity: 1 }],
          received: [{ itemId: '/AF_Special/Platinum', quantity: 450 }],
          referenceItem: { itemId: '/AF_Special/Riven/Torid/Critatis', quantity: 1 },
        },
      ],
      dismissedAlerts: [{ category: 'cetus_day', label: '夜灵平原白昼', count: 4 }],
      pricingUndercutOffsets: [-1, -2, -1, -1],
      modSubstitutions: [{ from: 'Primed Sure Footed', to: 'Handspring', count: 3 }],
      workflowActions: [{ action: 'arbitration_check', count: 5 }],
    },
    'zh',
    360,
  );

  const tradeSig = profile.signals.find(s => s.key === 'trade_style');
  assert.ok(tradeSig, 'Expected trade_style signal combining manual trades + auto exchanges');
  assert.equal(tradeSig.evidenceCount, 3);
  assert.match(tradeSig.labelZh, /出货变现为主/);

  assert.ok(profile.proceduralSignals.length >= 4);
  assert.ok(profile.proceduralSignals.some(p => p.topicKey === 'proc:pricing_strategy'));
  assert.ok(profile.proceduralSignals.some(p => p.topicKey.startsWith('proc:mute_alert:')));
  assert.ok(profile.proceduralSignals.some(p => p.topicKey.startsWith('proc:mod_sub:')));
  assert.ok(profile.proceduralSignals.some(p => p.topicKey === 'proc:workflow_arbitration'));
});

test('memoryReflectionModel & runOrdisSleepTimeReflection distill episodes + procedural habits and generate OrbiterShipLogBrief', async () => {
  const restore = installMockLocalStorage();
  try {
    const now = 1_700_800_000_000;
    const episodes: OrdisEpisodeEntry[] = [
      {
        id: 'ep-1',
        kind: 'milestone',
        title: '攒齐 Torid 灵化配卡',
        summary: '完成托里德暴击病毒切配卡并通关钢铁联结生存',
        entities: ['Torid', 'Steel Path'],
        importance: 5,
        occurredAtMs: now - 3_600_000,
        createdAtMs: now - 3_600_000,
      },
      {
        id: 'ep-2',
        kind: 'chat_turn',
        title: '讨论 Torid 紫卡词条',
        summary: '对比了双暴负变焦和多重伤紫卡',
        entities: ['Torid'],
        importance: 3,
        occurredAtMs: now - 7_200_000,
        createdAtMs: now - 7_200_000,
      },
      {
        id: 'ep-3',
        kind: 'chat_turn',
        title: '查 Torid 市场行情',
        summary: '查看托里德相关部件与赋能价格',
        entities: ['Torid'],
        importance: 3,
        occurredAtMs: now - 10_800_000,
        createdAtMs: now - 10_800_000,
      },
    ];

    const habitProfile = buildLocalHabitProfile(
      {
        pricingUndercutOffsets: [-2, -1, -2, -1],
      },
      'zh',
    );

    const plan = buildDeterministicSleepTimeReflection({
      existingMemories: [],
      episodes,
      habitProfile,
      lang: 'zh',
      nowMs: now,
    });

    assert.ok(plan.ops.some(op => op.memoryType === 'procedural'));
    assert.ok(plan.ops.some(op => op.category === 'milestone'));
    assert.match(plan.shipLog.headlineZh, /轨道飞行器航海日志/);
    assert.ok(plan.shipLog.bulletsZh.length >= 1);

    // Prompt + JSON parser roundtrip
    const promptObj = buildSleepTimeReflectionPrompt({
      existingMemories: [],
      episodes,
      proceduralSignals: habitProfile.proceduralSignals,
      lang: 'en',
    });
    assert.match(promptObj.system, /shipLogSummary/);
    const parsedLlm = parseSleepTimeReflectionJson(`\`\`\`json
      {"ops":[{"action":"ADD","category":"playstyle","memoryType":"procedural","content":"Always undercuts WFM listings by 1p","importance":4,"confidence":0.9}],"shipLogSummary":"Completed Torid Incarnon Steel Path setup."}
    \`\`\``);
    assert.equal(parsedLlm.ops.length, 1);
    assert.equal(parsedLlm.ops[0].memoryType, 'procedural');
    assert.equal(parsedLlm.shipLogSummary, 'Completed Torid Incarnon Steel Path setup.');

    // Runtime execution persists distilled memories and OrbiterShipLogBrief
    const scope = 'acct-sleep';
    for (const ep of episodes) {
      await recordOrdisEpisode({ accountScope: scope, episode: ep });
    }
    const result = await runOrdisSleepTimeReflection({
      accountScope: scope,
      lang: 'zh',
      habitProfile,
      nowMs: now,
    });
    assert.ok(result.addedCount >= 2);
    const savedMems = await listOrdisMemories({ accountScope: scope });
    assert.ok(savedMems.some(m => m.memoryType === 'procedural'));
    assert.ok(getLastOrbiterShipLog(scope)?.headlineZh.includes('轨道飞行器航海日志'));
  } finally {
    restore();
  }
});

test('search_past_sessions tool registration, browser hybrid search, and useOrdisChatRuntime opt-out & episodic timeline', async () => {
  const restore = installMockLocalStorage();
  try {
    // 1. Registry + schema + read-only safety check
    assert.equal(DEFAULT_CAPABILITY_REGISTRY.hasToolName('search_past_sessions'), true);
    assert.equal(DEFAULT_CAPABILITY_REGISTRY.isMutatingToolCall('search_past_sessions', { query: 'Torid' }), false);
    assert.equal(COHESIVE_TOOL_SCHEMAS.search_past_sessions.safeParse({ query: '核桃' }).success, true);

    const scope = 'acct-sess-search';
    await saveAssistantTurn(
      scope,
      {
        id: 'sess-a',
        title: 'Torid 暴击配卡讨论',
        createdAtMs: 1_700_000_000_000,
        updatedAtMs: 1_700_000_001_000,
      },
      [
        { id: 'u1', seq: 1, role: 'user', content: '帮我推荐一套托里德钢铁暴击配卡', createdAtMs: 1_700_000_000_000 },
        { id: 'a1', seq: 2, role: 'assistant', content: '推荐使用镀层膛室、弱点感应、急进猛突走红暴病毒切流派。', createdAtMs: 1_700_000_001_000 },
      ],
    );
    await saveAssistantTurn(
      scope,
      {
        id: 'sess-b',
        title: '三傻夜灵配装',
        createdAtMs: 1_700_000_010_000,
        updatedAtMs: 1_700_000_011_000,
      },
      [
        { id: 'u2', seq: 1, role: 'user', content: '三傻狩猎用什么增幅器好？', createdAtMs: 1_700_000_010_000 },
        { id: 'a2', seq: 2, role: 'assistant', content: '推荐 177 或 777 增幅器配合 Madurai 专精。', createdAtMs: 1_700_000_011_000 },
      ],
    );

    const sessionHits = await searchAssistantSessionsHybrid(scope, 'crit build');
    assert.ok(sessionHits.length >= 1);
    assert.equal(sessionHits[0].sessionId, 'sess-a');
    assert.ok(sessionHits[0].snippet.length > 5);

    const toolRes = await executeSearchPastSessionsToolAction(
      { query: 'crit build', limit: 5 },
      {
        searchPastSessions: async ({ query, limit }) =>
          searchAssistantSessionsHybrid(scope, query, { limit }),
      },
      true,
    );
    assert.equal(toolRes.ok, true);
    if (toolRes.ok) {
      assert.ok(Number(toolRes.data.count) >= 1);
    }

    // 2. Opt-out semantic consolidation policy
    const cfg = { ...defaultAssistantConfig(), model: 'test-chat-model' };
    assert.equal(
      shouldRunBackgroundSemanticConsolidation({ config: cfg, hasSavedKey: true }, 'I main Gauss Prime for speedruns'),
      true,
    );
    assert.equal(
      shouldRunBackgroundSemanticConsolidation(
        { config: { ...cfg, semanticMemoryEnabled: false }, hasSavedKey: true },
        'I main Gauss Prime for speedruns',
      ),
      false,
    );
    assert.equal(
      shouldRunBackgroundSemanticConsolidation({ config: cfg, hasSavedKey: false }, 'I main Gauss Prime for speedruns'),
      false,
    );

    // 3. prepareOrdisMemoryAndEmotion touches recalled memories & injects episodic timeline
    await upsertOrdisMemory({
      accountScope: scope,
      category: 'playstyle',
      content: 'Prefer Axi relic radshares',
      source: 'auto_extracted',
    });
    await recordOrdisEpisode({
      accountScope: scope,
      episode: {
        kind: 'goal',
        title: '开后纪核桃攒白金',
        summary: '本周重点砸后纪遗物出 Prime 套装',
        entities: ['遗物', '核桃'],
        importance: 4,
      },
    });

    const mind = await prepareOrdisMemoryAndEmotion({
      accountScope: scope,
      query: '今晚开什么核桃合适',
      lang: 'zh',
      episodicMemoryEnabled: true,
    });
    assert.equal(mind.relevantMemories.length, 1);
    assert.equal(mind.relevantMemories[0].recallCount, 1);
    assert.match(mind.memoryBlock, /\[近期情景时间线\]/);
    assert.ok(mind.relevantEpisodes.length >= 1);

    const timelineEn = formatEpisodeTimelineBlock(mind.relevantEpisodes, 'en');
    assert.match(timelineEn, /^\[Recent Episodic Timeline\]/);
  } finally {
    restore();
  }
});

test('assistantConfigModel preserves backward compatibility and persists new embedding & episodic fields', () => {
  const cfg = {
    ...defaultAssistantConfig(),
    semanticMemoryEnabled: false,
    episodicMemoryEnabled: true,
    embeddingMode: 'api_hybrid' as const,
    embeddingModelId: 'text-embedding-3-small',
  };
  const parsed = parseStoredAssistantConfig(serializeAssistantConfig(cfg));
  assert.equal(parsed.semanticMemoryEnabled, false);
  assert.equal(parsed.episodicMemoryEnabled, true);
  assert.equal(parsed.embeddingMode, 'api_hybrid');
  assert.equal(parsed.embeddingModelId, 'text-embedding-3-small');

  // Legacy payload without new fields parses cleanly
  const legacyParsed = parseStoredAssistantConfig(
    JSON.stringify({
      presetId: 'deepseek',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      requiresApiKey: true,
    }),
  );
  assert.equal(legacyParsed.embeddingMode, undefined);
  assert.equal(legacyParsed.episodicMemoryEnabled, undefined);
  assert.equal(legacyParsed.semanticMemoryEnabled, undefined);
});

test('rankEpisodesHybridLocal and rankSessionsHybridLocal handle empty and cross-lingual queries cleanly', () => {
  const epHits = rankEpisodesHybridLocal(
    [
      {
        id: 'e1',
        kind: 'trade',
        title: 'Sold Glaive Prime Set',
        summary: 'Made 240 platinum profit on WFM',
        entities: ['Glaive Prime'],
        importance: 4,
        occurredAtMs: 1_700_000_000_000,
      },
    ],
    '卖货赚白金',
  );
  assert.equal(epHits.length, 1);
  assert.ok(epHits[0].vectorScore > 0.2);

  assert.deepEqual(rankSessionsHybridLocal([], 'anything'), []);
});

test('local-hybrid-v2 companion life clusters, api_hybrid vector sync & DeepSeek guard, Ship Log turn-1 injection, and 6h auto sleep reflection', async () => {
  const restore = installMockLocalStorage();
  const prevFetch = globalThis.fetch;
  try {
    assert.equal(LOCAL_EMBED_MODEL_ID, 'local-hybrid-v2');
    const mlStatus = await getMultilingualModelStatus();
    assert.equal(mlStatus.installed, false);
    assert.equal(mlStatus.activeModelId, 'local-hybrid-v2');

    // 1. Companion life clusters align personal exam/stress topics with zero shared characters
    const simExamStress = cosineSimilarity(
      embedLocalText('期末考挂科了心情很差'),
      embedLocalText('最近学业压力好大'),
    );
    assert.ok(simExamStress > 0.45, `Expected exam/stress similarity > 0.45, got ${simExamStress}`);

    const lifeHits = rankMemoriesHybridLocal(
      [
        makeMemory('m-exam', '期末考挂科了心情很差', { category: 'fact', importance: 3 }),
        makeMemory('m-eidolon', '每晚打三傻攒赋能', { category: 'playstyle', importance: 4 }),
      ],
      '最近学业压力好大',
    );
    assert.equal(lifeHits[0].record.id, 'm-exam');

    // 2. DeepSeek preset without custom embedding host skips futile /embeddings 404 call
    let fetchCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls += 1;
      void input;
      const bodyObj = init?.body ? (JSON.parse(String(init.body)) as { input?: string }) : {};
      const txt = bodyObj.input ?? '';
      const vec = txt.includes('AlphaVectorTarget') || txt.includes('QueryAlpha')
        ? [1, 0, 0, 0]
        : [0, 1, 0, 0];
      return new Response(JSON.stringify({ data: [{ embedding: vec }] }), { status: 200 });
    }) as typeof fetch;

    const deepseekEmbed = await fetchRemoteEmbedding({
      config: {
        ...defaultAssistantConfig(),
        presetId: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        embeddingMode: 'api_hybrid',
      },
      hasSavedKey: false,
      inlineApiKey: 'sk-ds-key',
      input: '期末考挂科了心情很差',
    });
    assert.equal(deepseekEmbed, null);
    assert.equal(fetchCalls, 0, 'DeepSeek official host must skip /embeddings request');

    // 3. api_hybrid upsertOrdisMemory syncs remote vector & searchOrdisMemoriesHybrid passes queryVector
    const scope = 'acct-api-hybrid';
    const embedConfig = {
      config: {
        ...defaultAssistantConfig(),
        presetId: 'openai' as const,
        protocol: 'openai' as const,
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
        embeddingMode: 'api_hybrid' as const,
        embeddingModelId: 'text-embedding-3-small',
      },
      hasSavedKey: false,
      inlineApiKey: 'sk-openai-test',
    };

    await upsertOrdisMemory({
      accountScope: scope,
      category: 'fact',
      content: 'UnrelatedBetaNote',
      embeddingConfig: embedConfig,
    });
    const targetEntry = await upsertOrdisMemory({
      accountScope: scope,
      category: 'fact',
      content: 'AlphaVectorTarget',
      embeddingConfig: embedConfig,
    });
    assert.equal(fetchCalls, 2);

    const apiHits = await searchOrdisMemoriesHybrid({
      accountScope: scope,
      query: 'QueryAlpha',
      limit: 2,
      embeddingConfig: embedConfig,
    });
    assert.equal(fetchCalls, 3);
    assert.equal(apiHits[0].record.id, targetEntry.id);
    assert.ok(apiHits[0].vectorScore > 0.9);

    // 4. Turn-1 Ship Log injection + 6h automatic sleep reflection gate
    const reflectScope = 'acct-auto-reflect';
    const baseNow = 1_705_000_000_000;
    for (let i = 0; i < 4; i += 1) {
      await recordOrdisEpisode({
        accountScope: reflectScope,
        episode: {
          id: `ep-auto-${i}`,
          kind: i === 0 ? 'milestone' : 'chat_turn',
          title: `Torid 极化进度 ${i + 1}`,
          summary: '讨论托里德灵化暴击配卡与钢铁生存实测',
          entities: ['Torid'],
          importance: i === 0 ? 5 : 3,
          occurredAtMs: baseNow - i * 1_000,
        },
      });
    }

    const reflectCfg = { ...defaultAssistantConfig(), model: 'test-chat-model' };
    // Without API key -> skipped
    const skippedNoKey = await maybeRunAutomaticSleepReflection({
      accountScope: reflectScope,
      lang: 'zh',
      llm: { config: reflectCfg, hasSavedKey: false },
      nowMs: baseNow,
    });
    assert.equal(skippedNoKey, null);

    // With API key & >= 4 episodes -> runs and saves Ship Log
    const ranFirst = await maybeRunAutomaticSleepReflection({
      accountScope: reflectScope,
      lang: 'zh',
      llm: { config: reflectCfg, hasSavedKey: true },
      nowMs: baseNow,
    });
    assert.ok(ranFirst);

    // Within 6 hours -> throttled
    const throttled = await maybeRunAutomaticSleepReflection({
      accountScope: reflectScope,
      lang: 'zh',
      llm: { config: reflectCfg, hasSavedKey: true },
      nowMs: baseNow + 2 * 3_600_000,
    });
    assert.equal(throttled, null);

    // Turn 1 of session injects Orbiter Ship Log; turn 2 omits it
    const turn1Mind = await prepareOrdisMemoryAndEmotion({
      accountScope: reflectScope,
      query: '今天刷什么好',
      lang: 'zh',
      isFirstSessionTurn: true,
    });
    assert.match(turn1Mind.memoryBlock, /\[轨道飞行器航海日志\]/);

    const turn2Mind = await prepareOrdisMemoryAndEmotion({
      accountScope: reflectScope,
      query: '今天刷什么好',
      lang: 'zh',
      isFirstSessionTurn: false,
    });
    assert.doesNotMatch(turn2Mind.memoryBlock, /\[轨道飞行器航海日志\]/);
  } finally {
    globalThis.fetch = prevFetch;
    restore();
  }
});
