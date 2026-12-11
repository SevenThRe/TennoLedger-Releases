import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createStandingWatcherLoop,
  evaluateStandingWatchersForEvent,
} from '../src/assistant/agentNative/standingWatcherRuntime.ts';
import {
  ORDIS_CUSTOM_TOOL_IPC,
  type OrdisStandingWatcherRecord,
} from '../src/assistant/agentNative/contractsModel.ts';
import type { ToolForgeRuntimeAdapter } from '../src/assistant/agentNative/toolForgeRuntime.ts';
import {
  requestMainWindowSemanticUiFromFloat,
  type SemanticUiRpcTransport,
} from '../src/assistant/agentNative/semanticUiRuntime.ts';
import {
  getActiveAssistantProfile,
  isLoopbackHostname,
  isMetadataOrLinkLocalHostname,
  isPrivateLanHostname,
  parseStoredAssistantConfigStore,
  serializeAssistantConfig,
  serializeAssistantConfigStore,
  switchActiveAssistantProfile,
  updateProfileCapabilities,
  validateAssistantBaseUrl,
} from '../src/assistantConfigModel.ts';
import {
  applyMemoryConsolidationOps,
  consolidateMemoryCandidates,
  extractTurnMemoryCandidates,
} from '../src/assistant/memoryModel.ts';
import {
  listOrdisMemories,
  runPostTurnMemoryConsolidation,
  searchOrdisMemoriesHybrid,
  storeOrdisMemoryVector,
  supersedeOrdisMemory,
  upsertOrdisMemory,
} from '../src/assistant/memoryRuntime.ts';
import { listOrdisGoals, upsertOrdisGoal } from '../src/assistant/goalRuntime.ts';
import {
  buildExternalMcpToolName,
  validateMcpServerUrl,
  type ExternalMcpServerConfig,
} from '../src/assistant/mcpModel.ts';
import { buildRegistryWithExternalMcpTools } from '../src/assistant/mcpRuntime.ts';
import { createDefaultCapabilityRegistry } from '../src/assistant/capabilities/index.ts';
import {
  cosineSimilarity,
  embedLocalText,
  normalizeVector,
  rankMemoriesHybridLocal,
  rankSessionsHybridLocal,
  rrfFuse,
} from '../src/assistant/semanticVectorModel.ts';

function withMockStorage<T>(fn: (store: Map<string, string>) => Promise<T> | T): Promise<T> {
  const store = new Map<string, string>();
  const mockStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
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
  } as Storage;

  const prev = (globalThis as { localStorage?: Storage }).localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  return Promise.resolve()
    .then(() => fn(store))
    .finally(() => {
      if (prev === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        Object.defineProperty(globalThis, 'localStorage', {
          value: prev,
          configurable: true,
          writable: true,
        });
      }
    });
}

function makeWatcher(id: string): OrdisStandingWatcherRecord {
  return {
    id,
    accountScope: 'default',
    watcherName: id.replace(/-/g, '_'),
    titleZh: `Watcher ${id}`,
    titleEn: `Watcher ${id}`,
    description: `Watcher ${id}`,
    triggerEventsJson: '["market_tick"]',
    conditionCode: 'return { matched: true, summaryEn: "hit" };',
    verificationCasesJson: '[]',
    cooldownMs: 60_000,
    enabled: true,
    sdkVersion: '1.0',
    createdByModel: 'test',
    lastVerifyStatus: 'verified',
    lastEvaluatedAtMs: 0,
    lastTriggeredAtMs: 0,
    lastTriggerSummary: '',
    createdAtMs: 1_000,
    updatedAtMs: 1_000,
  };
}

test('ORDIS-22: standingWatcherRuntime isolates per-watcher failures, stamps cooldown only after persistence, and catches debounced rejections', async () => {
  const w1 = makeWatcher('watcher_one');
  const w2 = makeWatcher('watcher_two');
  const lastFired = new Map<string, number>();
  const adapter: ToolForgeRuntimeAdapter = {
    forceNative: true,
    invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      if (cmd === ORDIS_CUSTOM_TOOL_IPC.listWatchers) {
        return [w1, w2] as T;
      }
      if (cmd === ORDIS_CUSTOM_TOOL_IPC.recordWatcherEval) {
        if (args?.id === 'watcher_one') {
          throw new Error('SQLite busy');
        }
        return { ...w2, lastTriggeredAtMs: Number(args?.triggeredAtMs ?? 0) } as T;
      }
      throw new Error(`Unexpected cmd: ${cmd}`);
    },
    emitImpl: async () => {},
  };

  const nowMs = 500_000;
  const summary = await evaluateStandingWatchersForEvent({
    eventKind: 'market_tick',
    nowMs,
    lastFiredByWatcherId: lastFired,
    adapter,
    eventTarget: null,
    sandboxExecutor: async () => ({
      ok: true,
      value: { matched: true, summaryEn: 'price drop' },
      trace: { codeHash: 'h', durationMs: 1, ops: 1, stdout: [], calls: [] },
    }),
  });

  assert.equal(summary.evaluatedCount, 2);
  assert.equal(summary.failedCount, 1);
  assert.equal(summary.fired.length, 1);
  assert.equal(summary.fired[0].watcher.id, 'watcher_two');
  assert.equal(lastFired.has('watcher_one'), false);
  assert.equal(lastFired.get('watcher_two'), nowMs);

  let unhandled = false;
  const onUnhandled = () => {
    unhandled = true;
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    const failingAdapter: ToolForgeRuntimeAdapter = {
      forceNative: true,
      invokeImpl: async () => {
        throw new Error('IPC offline');
      },
    };
    const listeners = new Map<string, Set<(ev: Event) => void>>();
    const mockTarget = {
      addEventListener(type: string, fn: (ev: Event) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: (ev: Event) => void) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(ev: Event) {
        for (const fn of listeners.get(ev.type) ?? []) fn(ev);
        return true;
      },
    };
    const loop = createStandingWatcherLoop({
      debounceMs: 5,
      adapter: failingAdapter,
      eventTarget: mockTarget,
    });
    loop.start();
    mockTarget.dispatchEvent(new CustomEvent('market_tick'));
    await new Promise(resolve => setTimeout(resolve, 40));
    loop.stop();
    assert.equal(unhandled, false);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('ORDIS-23: requestMainWindowSemanticUiFromFloat cleans up late listen() after timeout and skips stale emit()', async () => {
  let resolveListen!: (off: () => void) => void;
  let unlistenCalls = 0;
  let emitCalls = 0;

  const transport: SemanticUiRpcTransport = {
    listen: () =>
      new Promise<() => void>(resolve => {
        resolveListen = resolve;
      }),
    emit: async () => {
      emitCalls += 1;
    },
  };

  await assert.rejects(
    () =>
      requestMainWindowSemanticUiFromFloat(
        { kind: 'snapshot' },
        { timeoutMs: 100, transport },
      ),
    /timed out/,
  );

  resolveListen(() => {
    unlistenCalls += 1;
  });
  await new Promise(resolve => setTimeout(resolve, 20));

  assert.equal(unlistenCalls, 1);
  assert.equal(emitCalls, 0);
});

test('ORDIS-26: assistantConfigModel rejects prototype keys and guards profile lookups with Object.hasOwn', () => {
  for (const protoKey of ['toString', 'constructor', 'prototype', 'valueOf', '__proto__']) {
    const raw = JSON.stringify({
      version: 2,
      activeProfileId: protoKey,
      profiles: {
        deepseek: { presetId: 'deepseek', model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com/v1' },
      },
    });
    const parsed = parseStoredAssistantConfigStore(raw);
    assert.equal(parsed.activeProfileId, 'deepseek');
    const active = getActiveAssistantProfile(parsed);
    assert.equal(typeof active, 'object');
    assert.equal(active.id, 'deepseek');
    assert.doesNotThrow(() => serializeAssistantConfig(active));
    assert.doesNotThrow(() => serializeAssistantConfigStore(parsed));
  }

  const poisonedStore = parseStoredAssistantConfigStore(
    `{"version":2,"activeProfileId":"__proto__","profiles":{"__proto__":{"presetId":"custom"},"constructor":{"presetId":"custom"},"openai":{"presetId":"openai","model":"gpt-4.1","baseUrl":"https://api.openai.com/v1"}}}`,
  );
  assert.equal(poisonedStore.activeProfileId, 'openai');
  assert.equal(Object.hasOwn(poisonedStore.profiles, 'constructor'), false);

  const forcedBadStore = { ...poisonedStore, activeProfileId: 'toString' };
  assert.equal(getActiveAssistantProfile(forcedBadStore).id, 'openai');
  assert.doesNotThrow(() => serializeAssistantConfigStore(forcedBadStore));
  assert.equal(
    updateProfileCapabilities(forcedBadStore, 'toString', { toolCalling: 'supported' }),
    forcedBadStore,
  );
  assert.equal(
    switchActiveAssistantProfile(forcedBadStore, 'deepseek').activeProfileId,
    'deepseek',
  );
});

test('ORDIS-27: core memory exclusive supersede never self-expires when updating core:persona or core:operator_bond', async () => {
  await withMockStorage(async () => {
    const initial = await upsertOrdisMemory({
      accountScope: 'w3-core',
      category: 'preference',
      content: '喜欢沉稳简练的奥迪斯语气',
      topicKey: 'core:persona',
      source: 'auto_extracted',
      importance: 4,
    });

    const selfSupersede = await supersedeOrdisMemory({
      accountScope: 'w3-core',
      oldId: initial.id,
      newId: initial.id,
    });
    assert.equal(selfSupersede, false);

    const res = await runPostTurnMemoryConsolidation({
      accountScope: 'w3-core',
      userText: '',
      assistantText: '',
      lang: 'zh',
      nowMs: Date.now(),
      extraOps: [
        {
          action: 'UPDATE',
          targetId: initial.id,
          category: 'preference',
          content: '喜欢带一点幽默故障感的奥迪斯语气',
          topicKey: 'core:persona',
          supersedeTargetId: initial.id,
          reason: 'exclusive_topic_replacement',
        },
      ],
    });
    assert.equal(res.applied.length, 1);

    const activeAfter = await listOrdisMemories({
      accountScope: 'w3-core',
      includeExpired: false,
    });
    assert.equal(activeAfter.length, 1);
    assert.equal(activeAfter[0].content, '喜欢带一点幽默故障感的奥迪斯语气');
    assert.notEqual(activeAfter[0].id, initial.id);

    const allAfter = await listOrdisMemories({
      accountScope: 'w3-core',
      includeExpired: true,
    });
    const oldRec = allAfter.find(e => e.id === initial.id);
    assert.ok(oldRec);
    assert.equal(oldRec.supersededBy, activeAfter[0].id);

    // Native SQLite adapter path must never receive identical oldId === newId
    const supersedePairs: Array<{ oldId: string; newId: string }> = [];
    const nativeRows: Record<string, unknown>[] = [
      {
        id: 'core-bond-1',
        category: 'fact',
        content: '刚回坑的指挥官',
        importance: 4,
        pinned: false,
        source: 'auto_extracted',
        topicKey: 'core:operator_bond',
        confidence: 0.8,
        seenCount: 1,
        memoryType: 'semantic',
        createdAtMs: 1000,
        updatedAtMs: 1000,
        lastUsedAtMs: 1000,
      },
    ];
    await runPostTurnMemoryConsolidation({
      accountScope: 'w3-core-native',
      userText: '',
      assistantText: '',
      lang: 'zh',
      nowMs: 2000,
      adapter: {
        forceNative: true,
        invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
          if (cmd === 'assistant_memory_list') return nativeRows as T;
          if (cmd === 'assistant_memory_upsert') {
            nativeRows.push(args?.memory as Record<string, unknown>);
            return true as T;
          }
          if (cmd === 'assistant_memory_supersede') {
            supersedePairs.push({
              oldId: String(args?.oldId),
              newId: String(args?.newId),
            });
            return true as T;
          }
          return true as T;
        },
      },
      extraOps: [
        {
          action: 'UPDATE',
          targetId: 'core-bond-1',
          category: 'fact',
          content: '已经稳定刷钢铁之路的老指挥官',
          topicKey: 'core:operator_bond',
          supersedeTargetId: 'core-bond-1',
          reason: 'exclusive_topic_replacement',
        },
      ],
    });
    assert.equal(supersedePairs.length, 1);
    assert.equal(supersedePairs[0].oldId, 'core-bond-1');
    assert.notEqual(supersedePairs[0].newId, 'core-bond-1');
  });
});

test('ORDIS-28: consolidateMemoryCandidates cancels or folds same-batch ops targeting pending synthetic tmp IDs', () => {
  const nowMs = 1_700_000_000_000;
  const selfCorrectionCandidates = extractTurnMemoryCandidates(
    '我准备刷 Wisp Prime。不想再刷 Wisp Prime 了',
    '',
    'zh',
  );
  const ops = consolidateMemoryCandidates([], selfCorrectionCandidates, nowMs);
  const applied = applyMemoryConsolidationOps([], ops, nowMs);
  assert.equal(applied.entries.length, 0);

  const exclusiveOps = consolidateMemoryCandidates(
    [],
    [
      {
        category: 'playstyle',
        content: '主玩 Mesa Prime',
        topicKey: 'main_frame',
        importance: 4,
        confidence: 0.85,
      },
      {
        category: 'playstyle',
        content: '主玩 Gauss Prime',
        topicKey: 'main_frame',
        importance: 4,
        confidence: 0.9,
      },
    ],
    nowMs,
  );
  assert.equal(exclusiveOps.length, 1);
  assert.equal(exclusiveOps[0].action, 'ADD');
  assert.equal(exclusiveOps[0].content, '主玩 Gauss Prime');
  assert.equal(exclusiveOps[0].targetId, undefined);
});

test('ORDIS-31: native upsertOrdisGoal loads authoritative SQLite record before merging omitted fields', async () => {
  await withMockStorage(async () => {
    const sqliteGoal = {
      id: 'goal-100',
      title: 'Buy Glaive Prime under 200p',
      goalType: 'price_watch',
      targetJson: '{"itemSlug":"glaive_prime_set","maxPricePlat":200}',
      status: 'paused',
      progressSummary: 'Current min 240p',
      lastCheckedMs: 111_000,
      lastNotifiedMs: 100_000,
      createdAtMs: 50_000,
      updatedAtMs: 111_000,
    };
    let capturedPayload: Record<string, unknown> | null = null;
    const adapter = {
      forceNative: true,
      invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
        if (cmd === 'assistant_goal_list') {
          if (args?.status === 'active') return [] as T;
          return [sqliteGoal] as T;
        }
        if (cmd === 'assistant_goal_upsert') {
          capturedPayload = args?.goal as Record<string, unknown>;
          return capturedPayload as T;
        }
        throw new Error(`Unexpected cmd: ${cmd}`);
      },
    };

    // Filtered list does not populate localStorage mirror
    await listOrdisGoals({ accountScope: 'w3-goal', status: 'active', adapter });

    const saved = await upsertOrdisGoal({
      accountScope: 'w3-goal',
      id: 'goal-100',
      title: 'Buy Glaive Prime under 200p (Renamed)',
      adapter,
    });

    assert.ok(capturedPayload);
    assert.equal(capturedPayload.goalType, 'price_watch');
    assert.equal(capturedPayload.targetJson, sqliteGoal.targetJson);
    assert.equal(capturedPayload.status, 'paused');
    assert.equal(capturedPayload.progressSummary, 'Current min 240p');
    assert.equal(capturedPayload.lastCheckedMs, 111_000);
    assert.equal(capturedPayload.lastNotifiedMs, 100_000);
    assert.equal(capturedPayload.createdAtMs, 50_000);
    assert.equal(saved.title, 'Buy Glaive Prime under 200p (Renamed)');
  });
});

test('ORDIS-32: colliding external MCP tool names disambiguate cleanly without dropping tools', () => {
  const cjk1 = buildExternalMcpToolName('srv-1', '查询价格');
  const cjk2 = buildExternalMcpToolName('srv-1', '查询库存');
  assert.notEqual(cjk1, cjk2);
  assert.ok(cjk1.length <= 64);
  assert.ok(cjk2.length <= 64);

  const servers: ExternalMcpServerConfig[] = [
    {
      id: 'srv-1',
      name: 'Server Dash',
      url: 'https://mcp-a.example.com/mcp',
      enabled: true,
      allowDirectRead: true,
      discoveredTools: [
        { name: 'get-price', annotations: { readOnlyHint: true } },
        { name: 'get_price', annotations: { readOnlyHint: true } },
        { name: 'Search', annotations: { readOnlyHint: true } },
        { name: 'search', annotations: { readOnlyHint: true } },
        { name: '查询价格', annotations: { readOnlyHint: true } },
        { name: '查询库存', annotations: { readOnlyHint: true } },
      ],
    },
    {
      id: 'srv_1',
      name: 'Server Underscore',
      url: 'https://mcp-b.example.com/mcp',
      enabled: true,
      allowDirectRead: true,
      discoveredTools: [{ name: 'get_price', annotations: { readOnlyHint: true } }],
    },
  ];

  const baseReg = createDefaultCapabilityRegistry();
  const extended = buildRegistryWithExternalMcpTools(baseReg, servers);
  const mounted = extended
    .list({ includeOnDemand: true })
    .map(d => d.toolName)
    .filter(name => name.startsWith('mcp__'));

  assert.equal(mounted.length, 7);
  assert.equal(new Set(mounted).size, 7);
  for (const name of mounted) {
    assert.ok(name.length <= 64);
    assert.match(name, /^mcp__[a-z0-9_]+$/);
  }
});

test('ORDIS-33: semanticVectorModel isolates vector spaces, handles extreme magnitudes/NaN, and memoryRuntime tags/invalidates local vector cache', async () => {
  assert.equal(cosineSimilarity([1e-7, 0], [1e-7, 0]), 1);
  assert.equal(cosineSimilarity([1e200, 0], [1e200, 0]), 1);
  const normBig = normalizeVector([1e200, 0]);
  assert.deepEqual(normBig, [1, 0]);
  assert.equal(Number.isFinite(rrfFuse(1, 1, Number.NaN)), true);

  const sessions = [
    {
      id: 's1',
      title: 'Relic farm',
      updatedAtMs: 10_000,
      messages: [{ role: 'user', content: 'Let us crack radiant Axi relics for platinum' }],
    },
  ];
  const baseline = rankSessionsHybridLocal(sessions, '遗物裂隙白金');
  const remote1536 = new Array<number>(1536).fill(0);
  remote1536[0] = 1;
  const withRemoteQuery = rankSessionsHybridLocal(sessions, '遗物裂隙白金', {
    queryVector: remote1536,
  });
  assert.equal(baseline.length, 1);
  assert.equal(withRemoteQuery.length, 1);
  assert.equal(withRemoteQuery[0].vectorScore, baseline[0].vectorScore);
  assert.ok(withRemoteQuery[0].vectorScore > 0.3);

  const memHits = rankMemoriesHybridLocal(
    [
      {
        id: 'm1',
        category: 'goal',
        content: 'Farm Wisp Prime',
        importance: Number.NaN,
        pinned: false,
        confidence: Number.NaN,
        seenCount: Number.NaN,
        recallCount: Number.NaN,
        updatedAtMs: Number.NaN,
        lastUsedAtMs: 0,
      },
    ],
    'Wisp Prime',
    { nowMs: Number.NaN },
  );
  assert.equal(memHits.length, 1);
  assert.equal(Number.isFinite(memHits[0].hybridScore), true);

  // Local vector cache tags by modelId and invalidates on content edit
  await withMockStorage(async () => {
    const entry = await upsertOrdisMemory({
      accountScope: 'w3-vec',
      category: 'goal',
      content: '刷赤毒玄骸武器',
    });
    const fakeRemoteVec = embedLocalText('完全无关的测试主题');
    await storeOrdisMemoryVector({
      accountScope: 'w3-vec',
      memoryId: entry.id,
      modelId: 'text-embedding-3-small',
      vector: fakeRemoteVec,
    });
    // Local search must NOT compare local query vector against a remote-model-tagged cached vector
    const localSearch = await searchOrdisMemoriesHybrid({
      accountScope: 'w3-vec',
      query: '刷赤毒玄骸武器',
    });
    assert.equal(localSearch.length, 1);
    assert.ok(localSearch[0].vectorScore > 0.8);

    // Content edit invalidates cached local vector entry
    await upsertOrdisMemory({
      accountScope: 'w3-vec',
      id: entry.id,
      content: '攒白金买紫卡',
    });
    const afterEdit = await searchOrdisMemoriesHybrid({
      accountScope: 'w3-vec',
      query: '白金紫卡',
    });
    assert.equal(afterEdit.length, 1);
    assert.ok(afterEdit[0].vectorScore > 0.5);
  });
});

test('ORDIS-34: SSRF validation blocks fe80::/10, IPv4-compatible IPv6, trailing-dot internal FQDNs, recognizes 127/8 loopback, and aligns LAN hostnames with Rust', () => {
  for (const blockedMcp of [
    'https://[fe81::1]/mcp',
    'https://[febf::1]/mcp',
    'https://[::169.254.169.254]/mcp',
    'https://[::10.0.0.1]/mcp',
    'https://[::127.0.0.1]/mcp',
    'https://secret.local./mcp',
    'https://metadata.internal./mcp',
  ]) {
    const res = validateMcpServerUrl(blockedMcp);
    assert.equal(res.ok, false, `Expected MCP URL rejected: ${blockedMcp}`);
  }

  for (const blockedMeta of [
    'https://[::169.254.169.254]/v1',
    'https://[::10.0.0.1]/v1',
    'https://[::127.0.0.1]/v1',
    'https://[fe81::1]/v1',
    'https://[febf::1]/v1',
    'https://metadata.google.internal./v1',
  ]) {
    const res = validateAssistantBaseUrl(blockedMeta, { allowPrivateNetwork: true });
    assert.equal(res.ok, false, `Expected metadata/compat URL blocked even with opt-in: ${blockedMeta}`);
    if (!res.ok) assert.equal(res.code, 'private_network_blocked');
  }

  assert.equal(isMetadataOrLinkLocalHostname('[::169.254.169.254]'), true);
  assert.equal(isMetadataOrLinkLocalHostname('[fe81::1]'), true);
  assert.equal(isLoopbackHostname('127.0.0.1'), true);
  assert.equal(isLoopbackHostname('localhost'), true);
  assert.equal(isLoopbackHostname('[::1]'), true);
  assert.equal(isLoopbackHostname('127.0.0.2'), false);
  assert.equal(isLoopbackHostname('[::ffff:127.0.0.1]'), false);
  assert.equal(isLoopbackHostname('[::127.0.0.1]'), false);

  const lbExact = validateAssistantBaseUrl('http://127.0.0.1:11434/v1');
  assert.equal(lbExact.ok, true);
  if (lbExact.ok) assert.equal(lbExact.loopback, true);

  const lb1 = validateAssistantBaseUrl('http://127.0.0.2:11434/v1');
  assert.equal(lb1.ok, false);

  const lb2 = validateAssistantBaseUrl('http://[::ffff:127.0.0.1]:11434/v1');
  assert.equal(lb2.ok, false);

  for (const lanUrl of [
    'http://ollama.local:11434/v1',
    'http://gpu-box.ts.net:11434/v1',
    'http://homelab.lan:11434/v1',
    'http://myserver:11434/v1',
    'https://secret.local./v1',
    'https://metadata.internal./v1',
  ]) {
    const blockedDefault = validateAssistantBaseUrl(lanUrl);
    assert.equal(blockedDefault.ok, false, `Expected LAN URL blocked by default: ${lanUrl}`);
    if (!blockedDefault.ok) assert.equal(blockedDefault.code, 'private_network_blocked');

    const allowedOptIn = validateAssistantBaseUrl(lanUrl, { allowPrivateNetwork: true });
    assert.equal(allowedOptIn.ok, true, `Expected LAN URL allowed with allowPrivateNetwork=true: ${lanUrl}`);
    if (allowedOptIn.ok) assert.equal(allowedOptIn.privateNetwork, true);
  }
  assert.equal(isPrivateLanHostname('ollama.local.'), true);
  assert.equal(isPrivateLanHostname('gpu-box.ts.net'), true);
  assert.equal(isPrivateLanHostname('api.openai.com'), false);
});
