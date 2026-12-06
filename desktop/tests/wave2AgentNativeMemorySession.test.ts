import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceMemoryScopeEpoch,
  getLastOrbiterShipLog,
  getMemoryScopeEpoch,
  listOrdisMemories,
  recordOrdisEpisode,
  runOrdisSleepTimeReflection,
  runPostTurnMemoryConsolidation,
  setActiveMemoryScope,
  upsertOrdisMemory,
  type MemoryRuntimeAdapter,
} from '../src/assistant/memoryRuntime.ts';
import {
  loadSessionBranches,
  pruneSessionBranchesFrom,
  saveAssistantTurn,
  saveSessionBranches,
  truncateAssistantSessionFrom,
  type SessionBranchMap,
} from '../src/assistant/sessionRuntime.ts';

function installMockLocalStorage(): {
  store: Map<string, string>;
  restore: () => void;
} {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
    getItem: key => (store.has(key) ? store.get(key)! : null),
    key: index => [...store.keys()][index] ?? null,
    removeItem: key => {
      store.delete(key);
    },
    setItem: (key, value) => {
      store.set(key, String(value));
    },
  };

  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });

  return {
    store,
    restore: () => {
      if (prev) {
        Object.defineProperty(globalThis, 'localStorage', prev);
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
    },
  };
}

function createFakeNativeMemoryAdapter(options?: {
  upsertDelayMs?: number;
  onEvent?: (event: string) => void;
}): {
  adapter: MemoryRuntimeAdapter;
  recordsByScope: Map<string, Map<string, Record<string, unknown>>>;
} {
  const recordsByScope = new Map<string, Map<string, Record<string, unknown>>>();
  const getScopeMap = (scope: unknown) => {
    const key = typeof scope === 'string' && scope.trim() ? scope.trim() : 'default';
    let map = recordsByScope.get(key);
    if (!map) {
      map = new Map();
      recordsByScope.set(key, map);
    }
    return map;
  };

  const invokeImpl = async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    const scopeMap = getScopeMap(args?.scope);
    if (cmd === 'assistant_memory_list') {
      const limit = typeof args?.limit === 'number' ? args.limit : 100;
      return [...scopeMap.values()].slice(0, limit) as unknown as T;
    }
    if (cmd === 'assistant_memory_upsert') {
      const mem = args?.memory as Record<string, unknown>;
      const id = String(mem.id);
      options?.onEvent?.(`upsert:start:${id}:${String(mem.content)}`);
      if (options?.upsertDelayMs) {
        await new Promise(resolve => setTimeout(resolve, options.upsertDelayMs));
      }
      scopeMap.set(id, { ...mem });
      options?.onEvent?.(`upsert:end:${id}:${String(mem.content)}`);
      return undefined as unknown as T;
    }
    if (cmd === 'assistant_memory_supersede') {
      const oldId = String(args?.oldId ?? '');
      const newId = String(args?.newId ?? '');
      const nowMs = Number(args?.nowMs ?? Date.now());
      const prev = scopeMap.get(oldId);
      if (!prev) return false as unknown as T;
      scopeMap.set(oldId, { ...prev, validUntilMs: nowMs, supersededBy: newId, updatedAtMs: nowMs });
      return true as unknown as T;
    }
    if (cmd === 'assistant_memory_delete') {
      const id = String(args?.id ?? '');
      return scopeMap.delete(id) as unknown as T;
    }
    if (cmd === 'assistant_memory_clear') {
      const count = scopeMap.size;
      scopeMap.clear();
      return count as unknown as T;
    }
    throw new Error(`Unexpected native command: ${cmd}`);
  };

  return {
    adapter: {
      forceNative: true,
      invokeImpl: invokeImpl as MemoryRuntimeAdapter['invokeImpl'],
      emitImpl: async () => {},
    },
    recordsByScope,
  };
}

test('RFC-AI-5: memoryWriteQueues serializes concurrent consolidation and upsertOrdisMemory with 0 lost updates and no native 200-cap localStorage shadow', async () => {
  const { store, restore } = installMockLocalStorage();
  try {
    const timeline: string[] = [];
    const { adapter, recordsByScope } = createFakeNativeMemoryAdapter({
      upsertDelayMs: 15,
      onEvent: ev => timeline.push(ev),
    });

    const scope = 'acct-native-queue';
    // Pre-populate 205 unpinned memories in SQLite (> MAX_LOCAL_MEMORIES = 200)
    const scopeMap = new Map<string, Record<string, unknown>>();
    const baseTs = 1_700_000_000_000;
    for (let i = 0; i < 205; i += 1) {
      const id = `mem-seed-${i}`;
      scopeMap.set(id, {
        id,
        category: 'preference',
        content: `Seed memory entry number ${i}`,
        importance: 3,
        pinned: false,
        source: 'manual',
        createdAtMs: baseTs + i,
        updatedAtMs: baseTs + i,
        lastUsedAtMs: baseTs + i,
      });
    }
    recordsByScope.set(scope, scopeMap);

    // Launch consolidation and manual upsert concurrently on the same scope
    const [consRes, userSaved] = await Promise.all([
      runPostTurnMemoryConsolidation({
        accountScope: scope,
        userText: 'I main Gauss Prime.',
        assistantText: 'Noted!',
        lang: 'en',
        maxEntries: 500,
        adapter,
      }),
      upsertOrdisMemory({
        accountScope: scope,
        id: 'mem-user-concurrent',
        category: 'goal',
        content: 'Buy Glaive Prime Set under 300p',
        pinned: true,
        source: 'manual',
        adapter,
      }),
    ]);

    assert.equal(consRes.applied.length, 1);
    assert.equal(userSaved.id, 'mem-user-concurrent');

    // Verify strict serialization: second upsert:start occurs strictly after first upsert:end
    assert.equal(timeline.length, 4);
    assert.ok(timeline[0].startsWith('upsert:start:'));
    assert.ok(timeline[1].startsWith('upsert:end:'));
    assert.ok(timeline[2].startsWith('upsert:start:'));
    assert.ok(timeline[3].startsWith('upsert:end:'));

    // Both concurrent writes exist in SQLite and all 205 seed memories remain intact
    assert.equal(scopeMap.size, 207);
    assert.ok(scopeMap.has('mem-user-concurrent'));
    assert.ok([...scopeMap.values()].some(r => String(r.content).includes('Gauss Prime')));

    // Native SQLite mode never writes a 200-cap localStorage shadow copy
    assert.equal(store.has(`tennoledger.ordis-memories.v1:${scope}`), false);
  } finally {
    restore();
  }
});

test('RFC-AI-5: consolidation and sleep reflection re-read fresh state after async LLM proposals and abort commit on scope change or AbortSignal', async () => {
  const { restore } = installMockLocalStorage();
  try {
    const scopeA = 'acct-scope-a';
    const scopeB = 'acct-scope-b';

    // 1. Re-read fresh state inside queued critical section protects concurrent user pin/edit
    const initial = await upsertOrdisMemory({
      accountScope: scopeA,
      category: 'playstyle',
      content: 'Main frame is Saryn Prime',
      source: 'auto_extracted',
      topicKey: 'main_frame',
    });

    let releaseProposal: (() => void) | null = null;
    const proposalStarted = new Promise<void>(resolve => {
      releaseProposal = resolve;
    });
    let continueProposal!: () => void;
    const proposalGate = new Promise<void>(resolve => {
      continueProposal = resolve;
    });

    const consPromise = runPostTurnMemoryConsolidation({
      accountScope: scopeA,
      userText: '',
      assistantText: '',
      lang: 'en',
      proposeExtraOps: async () => {
        releaseProposal?.();
        await proposalGate;
        return [
          {
            action: 'UPDATE',
            targetId: initial.id,
            category: 'playstyle',
            content: 'Main frame is Volt Prime',
            topicKey: 'main_frame',
          },
          {
            action: 'ADD',
            category: 'goal',
            content: 'Farm Torid Incarnon adapter',
            importance: 4,
          },
        ];
      },
    });

    await proposalStarted;

    // While LLM proposal is pending, user edits and pins the memory without blocking on the LLM
    await upsertOrdisMemory({
      accountScope: scopeA,
      id: initial.id,
      category: 'playstyle',
      content: 'Main frame is Mesa Prime',
      pinned: true,
      source: 'manual',
      topicKey: 'main_frame',
    });

    continueProposal();
    const consResult = await consPromise;
    assert.equal(consResult.aborted, undefined);
    assert.equal(consResult.applied.length, 1);
    assert.equal(consResult.applied[0].action, 'ADD');

    const latestA = await listOrdisMemories({ accountScope: scopeA });
    const pinnedMain = latestA.find(m => m.id === initial.id);
    assert.equal(pinnedMain?.content, 'Main frame is Mesa Prime');
    assert.equal(pinnedMain?.pinned, true);
    assert.ok(latestA.some(m => m.content.includes('Torid Incarnon')));

    // 2. Scope switch mid-LLM proposal aborts consolidation commit cleanly
    const epochBeforeSwitch = setActiveMemoryScope(scopeA);
    assert.equal(getMemoryScopeEpoch(), epochBeforeSwitch);

    const abortedByScope = await runPostTurnMemoryConsolidation({
      accountScope: scopeA,
      userText: 'I prefer solo Steel Path survival.',
      assistantText: 'Understood.',
      lang: 'en',
      scopeEpoch: epochBeforeSwitch,
      proposeExtraOps: async () => {
        setActiveMemoryScope(scopeB);
        return [
          {
            action: 'ADD',
            category: 'preference',
            content: 'Stale cross-scope leak entry',
          },
        ];
      },
    });
    assert.equal(abortedByScope.aborted, true);
    assert.equal(abortedByScope.applied.length, 0);
    const afterAbortA = await listOrdisMemories({ accountScope: scopeA });
    assert.equal(afterAbortA.some(m => m.content.includes('Stale cross-scope')), false);
    assert.equal(afterAbortA.some(m => m.content.includes('Steel Path survival')), false);

    // 3. Sleep reflection aborts on AbortSignal or scopeEpoch advance without saving memories or ShipLog
    const sleepScope = 'acct-sleep-abort';
    await recordOrdisEpisode({
      accountScope: sleepScope,
      episode: {
        kind: 'milestone',
        title: 'Unlocked Steel Path Duviri',
        summary: 'Completed Lone Story and Steel Path Circuit rotation',
        entities: ['Duviri', 'Steel Path'],
        importance: 5,
      },
    });
    const abortCtrl = new AbortController();
    const sleepEpoch = advanceMemoryScopeEpoch(sleepScope);
    const abortedSleep = await runOrdisSleepTimeReflection({
      accountScope: sleepScope,
      lang: 'en',
      scopeEpoch: sleepEpoch,
      abortSignal: abortCtrl.signal,
      llmReflector: async () => {
        abortCtrl.abort();
        return JSON.stringify({
          ops: [{ action: 'ADD', category: 'goal', content: 'Should never commit', importance: 4 }],
          shipLogSummary: 'Should never be saved',
        });
      },
    });
    assert.equal(abortedSleep.aborted, true);
    assert.equal(abortedSleep.addedCount, 0);
    assert.equal(abortedSleep.applied.length, 0);
    assert.equal((await listOrdisMemories({ accountScope: sleepScope })).length, 0);
    assert.equal(getLastOrbiterShipLog(sleepScope), null);
  } finally {
    restore();
  }
});

test('RFC-AI-5: truncateAssistantSessionFrom prunes SessionBranchMap entries with forkSeq >= fromSeq synchronously', async () => {
  const { store, restore } = installMockLocalStorage();
  try {
    const scope = 'acct-branch-prune';
    const sessionId = 'sess-branch-1';
    const now = 1_700_500_000_000;

    await saveAssistantTurn(
      scope,
      {
        id: sessionId,
        title: 'Branch test',
        createdAtMs: now,
        updatedAtMs: now,
      },
      [
        { id: 'u1', seq: 1, role: 'user', content: 'q1', createdAtMs: now },
        { id: 'a1', seq: 2, role: 'assistant', content: 'a1', createdAtMs: now + 1 },
        { id: 'u2', seq: 3, role: 'user', content: 'q2', createdAtMs: now + 2 },
        { id: 'a2', seq: 4, role: 'assistant', content: 'a2', createdAtMs: now + 3 },
        { id: 'u3', seq: 5, role: 'user', content: 'q3', createdAtMs: now + 4 },
        { id: 'a3', seq: 6, role: 'assistant', content: 'a3', createdAtMs: now + 5 },
      ],
    );

    const branches: SessionBranchMap = {
      1: {
        activeIndex: 0,
        branches: [
          {
            id: 'br-1-a',
            forkSeq: 1,
            createdAtMs: now,
            label: 'q1',
            messages: [{ id: 'u1', seq: 1, role: 'user', content: 'q1', createdAtMs: now }],
          },
        ],
      },
      3: {
        activeIndex: 0,
        branches: [
          {
            id: 'br-3-a',
            forkSeq: 3,
            createdAtMs: now + 2,
            label: 'q2',
            messages: [{ id: 'u2', seq: 3, role: 'user', content: 'q2', createdAtMs: now + 2 }],
          },
        ],
      },
      5: {
        activeIndex: 0,
        branches: [
          {
            id: 'br-5-a',
            forkSeq: 5,
            createdAtMs: now + 4,
            label: 'q3',
            messages: [{ id: 'u3', seq: 5, role: 'user', content: 'q3', createdAtMs: now + 4 }],
          },
        ],
      },
    };
    saveSessionBranches(scope, sessionId, branches);

    // Pure helper preserves forkSeq when explicitly requested (used during fork/switch)
    const preservedFork3 = pruneSessionBranchesFrom(branches, 3, { preserveForkSeq: 3 });
    assert.deepEqual(Object.keys(preservedFork3).map(Number).sort((a, b) => a - b), [1, 3]);

    // Default truncateAssistantSessionFrom(scope, id, 3) prunes all forkSeq >= 3
    await truncateAssistantSessionFrom(scope, sessionId, 3);
    const afterTrunc3 = loadSessionBranches(scope, sessionId);
    assert.deepEqual(Object.keys(afterTrunc3).map(Number), [1]);
    assert.equal(afterTrunc3[3], undefined);
    assert.equal(afterTrunc3[5], undefined);

    // Truncating from seq 1 prunes remaining branch and deletes storage key
    await truncateAssistantSessionFrom(scope, sessionId, 1);
    const afterTrunc1 = loadSessionBranches(scope, sessionId);
    assert.deepEqual(afterTrunc1, {});
    assert.equal(store.has(`tennoledger.assistant.branches.v1:${scope}:${sessionId}`), false);
  } finally {
    restore();
  }
});
