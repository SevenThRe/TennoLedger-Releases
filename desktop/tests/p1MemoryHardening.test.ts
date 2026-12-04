import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getLastOrbiterShipLog,
  listOrdisMemories,
  loadOrdisEmotionState,
  recordOrdisEmotionEvent,
  recordOrdisEpisode,
  runOrdisSleepTimeReflection,
  setOrdisAutoLearnEnabled,
} from '../src/assistant/memoryRuntime.ts';
import {
  guardExternalConsolidationOps,
  type MemoryConsolidationOp,
  type OrdisEpisodeEntry,
} from '../src/assistant/memoryModel.ts';
import {
  deleteOrdisGoal,
  evaluateAndNotifyActiveGoals,
  listOrdisGoals,
  updateOrdisGoalStatus,
  upsertOrdisGoal,
} from '../src/assistant/goalRuntime.ts';
import {
  discoverExternalMcpServerTools,
  loadExternalMcpServers,
  saveExternalMcpServers,
} from '../src/assistant/mcpRuntime.ts';
import type { ExternalMcpDiscoveryResult } from '../src/assistant/mcpModel.ts';
import { buildLocalHabitProfile } from '../src/assistant/habitProfilerModel.ts';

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
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value: mock,
    configurable: true,
    writable: true,
  });
  return () => {
    if (prev) {
      Object.defineProperty(globalThis, 'localStorage', prev);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => {
    resolve = r;
  });
  return { promise, resolve };
}

const DISCOVERY: ExternalMcpDiscoveryResult = {
  ok: true,
  serverName: 'Wiki Bridge',
  protocolVersion: '2025-06-18',
  tools: [{ name: 'get_drop_rate', description: 'Drop rate', annotations: { readOnlyHint: true } }],
};

test('recordOrdisEmotionEvent serializes concurrent calls per scope', async () => {
  const restore = installMockLocalStorage();
  try {
    const events = Array.from({ length: 6 }, () => ({ type: 'chat_turn' as const }));

    for (const event of events) {
      await recordOrdisEmotionEvent('p1-emo-seq', event);
    }
    const sequential = await loadOrdisEmotionState('p1-emo-seq');

    const results = await Promise.all(
      events.map(event => recordOrdisEmotionEvent('p1-emo-par', event)),
    );
    const concurrent = await loadOrdisEmotionState('p1-emo-par');

    assert.equal(concurrent.totalTurns, 6);
    assert.equal(concurrent.affinity, sequential.affinity);
    assert.deepEqual(
      results.map(r => r.totalTurns),
      [1, 2, 3, 4, 5, 6],
    );
  } finally {
    restore();
  }
});

test('discoverExternalMcpServerTools keeps servers added during pending discovery', async () => {
  const restore = installMockLocalStorage();
  try {
    saveExternalMcpServers([
      {
        id: 'wiki-bridge',
        name: 'Wiki Bridge',
        url: 'https://wiki-mcp.example.com/mcp',
        enabled: true,
        allowDirectRead: true,
        discoveredTools: [],
      },
    ]);
    const gate = deferred<ExternalMcpDiscoveryResult>();
    const invokeImpl = async <T,>(cmd: string): Promise<T> => {
      assert.equal(cmd, 'mcp_client_discover_tools');
      return (await gate.promise) as unknown as T;
    };

    const pending = discoverExternalMcpServerTools('wiki-bridge', {
      invokeImpl,
      forceNative: true,
    });
    saveExternalMcpServers([
      ...loadExternalMcpServers().map(s => (s.id === 'wiki-bridge' ? { ...s, enabled: false } : s)),
      {
        id: 'added-later',
        name: 'Added Later',
        url: 'https://other-mcp.example.com/mcp',
        enabled: true,
        allowDirectRead: false,
        discoveredTools: [],
      },
    ]);
    gate.resolve(DISCOVERY);
    const { server } = await pending;

    const stored = loadExternalMcpServers();
    assert.deepEqual(
      stored.map(s => s.id).sort(),
      ['added-later', 'wiki-bridge'],
    );
    const wiki = stored.find(s => s.id === 'wiki-bridge')!;
    assert.equal(wiki.discoveredTools.length, 1);
    assert.equal(wiki.enabled, false);
    assert.equal(server.enabled, false);
  } finally {
    restore();
  }
});

test('discoverExternalMcpServerTools does not resurrect a server deleted during discovery', async () => {
  const restore = installMockLocalStorage();
  try {
    saveExternalMcpServers([
      {
        id: 'wiki-bridge',
        name: 'Wiki Bridge',
        url: 'https://wiki-mcp.example.com/mcp',
        enabled: true,
        allowDirectRead: true,
        discoveredTools: [],
      },
      {
        id: 'keeper',
        name: 'Keeper',
        url: 'https://keeper-mcp.example.com/mcp',
        enabled: true,
        allowDirectRead: false,
        discoveredTools: [],
      },
    ]);
    const gate = deferred<ExternalMcpDiscoveryResult>();
    const invokeImpl = async <T,>(): Promise<T> => (await gate.promise) as unknown as T;

    const pending = discoverExternalMcpServerTools('wiki-bridge', {
      invokeImpl,
      forceNative: true,
    });
    saveExternalMcpServers(loadExternalMcpServers().filter(s => s.id !== 'wiki-bridge'));
    gate.resolve(DISCOVERY);
    await pending;

    assert.deepEqual(
      loadExternalMcpServers().map(s => s.id),
      ['keeper'],
    );
  } finally {
    restore();
  }
});

test('guardExternalConsolidationOps merges same-batch follow-ups into the queued ADD', () => {
  const nowMs = 1_700_000_000_000;
  const exclusive = guardExternalConsolidationOps(
    [],
    [
      { action: 'ADD', category: 'preference', content: 'Main frame is Wisp Prime', topicKey: 'main_frame', importance: 3, confidence: 0.8 },
      { action: 'ADD', category: 'preference', content: 'Main frame is Saryn Prime now', topicKey: 'main_frame', importance: 4, confidence: 0.85 },
    ],
    nowMs,
  );
  assert.equal(exclusive.length, 1);
  assert.equal(exclusive[0].action, 'ADD');
  assert.equal(exclusive[0].targetId, undefined);
  assert.equal(exclusive[0].supersedeTargetId, undefined);
  assert.equal(exclusive[0].content, 'Main frame is Saryn Prime now');
  assert.equal(exclusive[0].topicKey, 'main_frame');

  const base = 'Prefers farming Void Fissures with friends';
  const dedup = guardExternalConsolidationOps(
    [],
    [
      { action: 'ADD', category: 'playstyle', content: base, importance: 3 },
      { action: 'ADD', category: 'playstyle', content: `${base} on weekends`, importance: 4 },
    ] satisfies MemoryConsolidationOp[],
    nowMs,
  );
  assert.equal(dedup.length, 1);
  assert.equal(dedup[0].action, 'ADD');
  assert.equal(dedup[0].content, `${base} on weekends`);
  assert.equal(dedup.some(op => op.action === 'UPDATE'), false);
});

test('goal native false is authoritative and failed persist does not trigger', async () => {
  const restore = installMockLocalStorage();
  try {
    const scope = 'p1-goals';
    const local = await upsertOrdisGoal({
      accountScope: scope,
      title: 'Wisp Prime Set <= 70p',
      goalType: 'price_watch',
      target: { itemSlug: 'wisp_prime_set', maxPlat: 70 },
      adapter: { forceNative: false },
    });
    const [rawGoal] = await listOrdisGoals({ accountScope: scope, adapter: { forceNative: false } });
    assert.equal(rawGoal.id, local.id);

    let updateCalls = 0;
    let nativeUpdateResult = false;
    const invokeImpl = async <T,>(cmd: string): Promise<T> => {
      if (cmd === 'assistant_goal_list') return [rawGoal] as unknown as T;
      if (cmd === 'assistant_goal_update_status') {
        updateCalls += 1;
        return nativeUpdateResult as unknown as T;
      }
      if (cmd === 'assistant_goal_delete') return false as unknown as T;
      throw new Error(`unexpected ${cmd}`);
    };
    const adapter = { forceNative: true, invokeImpl };

    assert.equal(
      await updateOrdisGoalStatus({ accountScope: scope, id: local.id, status: 'paused', adapter }),
      false,
    );
    assert.equal(await deleteOrdisGoal({ accountScope: scope, id: local.id, adapter }), false);

    const marketRows = [
      {
        slug: 'wisp_prime_set',
        i18n: { en: { name: 'Wisp Prime Set' } },
        minimumSell: 60,
        unitPrice: 64,
      },
    ];
    const first = await evaluateAndNotifyActiveGoals({
      accountScope: scope,
      marketRows,
      lang: 'en',
      nowMs: 1_700_000_000_000,
      adapter,
    });
    const second = await evaluateAndNotifyActiveGoals({
      accountScope: scope,
      marketRows,
      lang: 'en',
      nowMs: 1_700_000_060_000,
      adapter,
    });
    assert.equal(first.triggered.length, 0);
    assert.equal(second.triggered.length, 0);
    assert.ok(updateCalls >= 3);

    nativeUpdateResult = true;
    const persisted = await evaluateAndNotifyActiveGoals({
      accountScope: scope,
      marketRows,
      lang: 'en',
      nowMs: 1_700_000_120_000,
      adapter,
    });
    assert.equal(persisted.triggered.length, 1);
  } finally {
    restore();
  }
});

test('recordOrdisEpisode reports false when nothing was stored', async () => {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value: undefined,
    configurable: true,
    writable: true,
  });
  try {
    const ok = await recordOrdisEpisode({
      accountScope: 'p1-episode',
      episode: { kind: 'chat_turn', title: 'Checked Torid prices', summary: 'Looked up Torid parts' },
    });
    assert.equal(ok, false);
  } finally {
    if (prev) {
      Object.defineProperty(globalThis, 'localStorage', prev);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
});

test('runOrdisSleepTimeReflection honors auto-learn unless forceManual', async () => {
  const restore = installMockLocalStorage();
  try {
    const now = 1_700_800_000_000;
    const scope = 'p1-sleep';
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
    ];
    for (const ep of episodes) {
      assert.equal(await recordOrdisEpisode({ accountScope: scope, episode: ep }), true);
    }
    const habitProfile = buildLocalHabitProfile({ pricingUndercutOffsets: [-2, -1, -2, -1] }, 'zh');
    let reflectorCalls = 0;
    const llmReflector = async () => {
      reflectorCalls += 1;
      return '{"ops":[]}';
    };

    setOrdisAutoLearnEnabled(scope, false);
    const blocked = await runOrdisSleepTimeReflection({
      accountScope: scope,
      lang: 'zh',
      habitProfile,
      llmReflector,
      nowMs: now,
    });
    assert.equal(blocked.applied.length, 0);
    assert.equal(blocked.addedCount, 0);
    assert.equal(blocked.prunedCount, 0);
    assert.equal(reflectorCalls, 0);
    assert.equal((await listOrdisMemories({ accountScope: scope })).length, 0);
    assert.ok(getLastOrbiterShipLog(scope));

    const manual = await runOrdisSleepTimeReflection({
      accountScope: scope,
      lang: 'zh',
      habitProfile,
      llmReflector,
      forceManual: true,
      nowMs: now,
    });
    assert.ok(manual.addedCount >= 1);
    assert.equal(reflectorCalls, 1);
    assert.ok((await listOrdisMemories({ accountScope: scope })).length >= 1);
  } finally {
    restore();
  }
});
