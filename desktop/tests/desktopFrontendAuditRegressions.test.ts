import assert from 'node:assert/strict';
import test from 'node:test';
import { stripJsCommentsForSecurityScan } from '../src/assistant/agentNative/jsScanModel.ts';
import { inspectSandboxCodeSafety } from '../src/assistant/agentNative/sandboxModel.ts';
import {
  executeAgentSandbox,
  type SandboxWorkerClientLike,
} from '../src/assistant/agentNative/sandboxRuntime.ts';
import {
  attachSandboxWorkerHost,
  evaluateSandboxLocally,
  type SandboxHostToWorkerMessage,
  type SandboxWorkerToHostMessage,
} from '../src/assistant/agentNative/sandboxWorker.ts';
import { scanForbiddenSandboxConstructs } from '../src/assistant/agentNative/toolForgeModel.ts';
import {
  clearOrdisEpisodes,
  listOrdisEpisodes,
  recordOrdisEpisode,
} from '../src/assistant/memoryRuntime.ts';
import type { AssistantContext } from '../src/assistantModel.ts';
import {
  anonymizeMarketSellerId,
  backfillTopBookVariantFields,
  matchingBulkPrice,
  type BulkOrder,
  type BulkQuote,
} from '../src/marketBulkModel.ts';

function minimalAssistantCtx(): AssistantContext {
  return {
    catalog: [],
    inventory: null,
    marketPrices: { meso_a1_relic: 12 },
    tradableSlugs: {},
    todos: [],
  };
}

test('jsScanModel decodes ECMAScript IdentityEscape sequences to block scanner bypasses', () => {
  const bypassSamples = [
    `const a = obj['c\\onstructor']; return a;`,
    `const a = obj['__pr\\oto__']; return a;`,
    `const a = 'ev\\al'; return a;`,
    `const a = 'Funct\\ion'; return a;`,
    `const a = '__TAU\\RI__'; return a;`,
    `const a = String['fr\\omCharCode'](65); return a;`,
    `const a = Object['getPr\\ototypeOf']({}); return a;`,
    `const a = obj['c\\o' + 'nstruct\\or']; return a;`,
    'const a = obj[`c\\onstructor`]; return a;',
  ];

  for (const code of bypassSamples) {
    const sandboxCheck = inspectSandboxCodeSafety(code);
    assert.equal(
      sandboxCheck.ok,
      false,
      `inspectSandboxCodeSafety must reject IdentityEscape payload: ${code}`,
    );
    const forgeViolations = scanForbiddenSandboxConstructs(code);
    assert.ok(
      forgeViolations.length > 0,
      `scanForbiddenSandboxConstructs must reject IdentityEscape payload: ${code}`,
    );
  }
});

test('jsScanModel preserves control escapes and escaped template dollars without false positives', () => {
  const benign = 'const msg = `price: \\${100}\\nline2\\t\\"ok\\"`; return msg;';
  const scanned = stripJsCommentsForSecurityScan(benign);
  assert.ok(scanned.rawStrings.includes('\\${100}'));
  assert.ok(scanned.rawStrings.includes('\\n'));
  assert.equal(inspectSandboxCodeSafety(benign).ok, true);
  assert.equal(scanForbiddenSandboxConstructs(benign).length, 0);
});

test('Node VM sandbox enforces timeout when sandbox code returns a looping function', async () => {
  const started = Date.now();
  const res = await evaluateSandboxLocally({
    code: '() => { while (true) {} }',
    ctx: minimalAssistantCtx(),
    timeoutCpuMs: 80,
    maxWallTimeoutMs: 500,
  });
  const elapsed = Date.now() - started;
  assert.equal(res.ok, false);
  assert.ok(elapsed < 2000, `Returned infinite-loop function should time out promptly (took ${elapsed}ms)`);
});

test('sandboxRuntime enforces host-side slug cap and array validation on untrusted Worker RPC requests', async () => {
  let hostBatchCalls = 0;
  const responses: SandboxHostToWorkerMessage[] = [];

  const workerFactory = (): SandboxWorkerClientLike => {
    let onMessage: ((event: { data: SandboxWorkerToHostMessage }) => void) | null = null;
    return {
      addEventListener(type: string, listener: unknown) {
        if (type === 'message') {
          onMessage = listener as (event: { data: SandboxWorkerToHostMessage }) => void;
        }
      },
      postMessage(msg: SandboxHostToWorkerMessage) {
        responses.push(msg);
        if (msg.kind === 'sandbox_run' && onMessage) {
          // 1. Send non-array slugs
          onMessage({
            data: {
              kind: 'sandbox_rpc_request',
              runId: msg.runId,
              callId: 'bad-type',
              method: 'market.batchQuotes',
              slugs: 'not-an-array' as unknown as string[],
            },
          });
          // 2. Send slugs exceeding maxMarketSlugs (2)
          onMessage({
            data: {
              kind: 'sandbox_rpc_request',
              runId: msg.runId,
              callId: 'over-cap',
              method: 'market.batchQuotes',
              slugs: ['slug_a', 'slug_b', 'slug_c'],
            },
          });
          // Finish run
          onMessage({
            data: {
              kind: 'sandbox_result',
              runId: msg.runId,
              result: {
                ok: true,
                value: 'done',
                trace: {
                  executedCode: msg.code,
                  cpuDurationMs: 1,
                  totalDurationMs: 1,
                  datasetsRead: [],
                  domainHelpersUsed: [],
                  rpcCalls: [],
                  logs: [],
                  emittedWidgets: [],
                  stagedActions: [],
                },
              },
            },
          });
        }
      },
      terminate() {},
    };
  };

  const res = await executeAgentSandbox({
    code: 'return 1;',
    ctx: minimalAssistantCtx(),
    maxMarketSlugs: 2,
    workerFactory,
    batchMarketQuotes: async slugs => {
      hostBatchCalls += 1;
      return Object.fromEntries(slugs.map(s => [s, { unitPrice: 10 }]));
    },
  });

  assert.equal(res.ok, true);
  assert.equal(hostBatchCalls, 0, 'Host batchMarketQuotes must not be called for invalid or over-cap RPCs');
  const rpcResponses = responses.filter(m => m.kind === 'sandbox_rpc_response');
  assert.equal(rpcResponses.length, 2);
  assert.equal(rpcResponses[0].ok, false);
  assert.equal(rpcResponses[1].ok, false);
});

test('attachSandboxWorkerHost cleans up aborted RPC calls without hanging', async () => {
  const posted: SandboxWorkerToHostMessage[] = [];
  let messageListener: ((event: { data: SandboxHostToWorkerMessage }) => void) | null = null;
  const fakeScope = {
    postMessage(msg: SandboxWorkerToHostMessage) {
      posted.push(msg);
    },
    addEventListener(type: 'message', listener: (event: { data: SandboxHostToWorkerMessage }) => void) {
      if (type === 'message') messageListener = listener;
    },
  };

  attachSandboxWorkerHost(fakeScope);
  assert.ok(messageListener !== null);

  messageListener!({
    data: {
      kind: 'sandbox_run',
      runId: 'run-abort-rpc',
      code: 'return await tenno.market.batchQuotes(["meso_a1_relic"]);',
      ctx: minimalAssistantCtx(),
      timeoutCpuMs: 200,
      rpcTimeoutMs: 40,
      maxWallTimeoutMs: 200,
    },
  });

  // Wait for RPC lease timeout to settle and post sandbox_result
  await new Promise(r => setTimeout(r, 150));
  const resultMsg = posted.find(m => m.kind === 'sandbox_result');
  assert.ok(resultMsg && resultMsg.kind === 'sandbox_result');
  assert.equal(resultMsg.result.ok, false);
  assert.equal(resultMsg.result.error?.name, 'SandboxTimeoutError');
});

test('matchingBulkPrice excludes anonymized self-seller quotes from market-edge', () => {
  const accountId = 'acc-self-12345';
  const anonSelf = anonymizeMarketSellerId(accountId);
  assert.match(anonSelf, /^s_[0-9a-f]{10}$/);

  const order: BulkOrder = {
    id: 'own-order-1',
    itemId: 'item-1',
    type: 'sell',
    platinum: 50,
    quantity: 1,
    visible: true,
  };
  const quotes: BulkQuote[] = [
    // Self listing with anonymized seller ID and different order ID (e.g. from snapshot/edge)
    {
      id: 'edge-self-order',
      itemId: 'item-1',
      type: 'sell',
      platinum: 10,
      quantity: 5,
      visible: true,
      user: { id: anonSelf, status: 'ingame' },
    },
    {
      id: 'comp-1',
      itemId: 'item-1',
      type: 'sell',
      platinum: 45,
      quantity: 3,
      visible: true,
      user: { id: 's_1111111111', status: 'ingame' },
    },
  ];

  const price = matchingBulkPrice(order, quotes, new Set(['own-order-1']), accountId);
  assert.equal(price, 45, 'Anonymized self-seller quote (10p) must be excluded');
});

test('backfillTopBookVariantFields preserves rank and subtype for /top listing quotes', () => {
  const modRows = backfillTopBookVariantFields(
    [{ id: 'q1', itemId: 'mod-1', type: 'sell', platinum: 25, quantity: 1 }],
    { rank: 10 },
  );
  assert.equal(modRows[0].rank, 10);

  const relicRows = backfillTopBookVariantFields(
    [{ id: 'q2', itemId: 'relic-1', type: 'sell', platinum: 8, quantity: 2 }],
    { subtype: 'radiant' },
  );
  assert.equal(relicRows[0].subtype, 'radiant');
});

test('clearOrdisEpisodes serializes behind queued recordOrdisEpisode writes', async () => {
  const store = new Map<string, string>();
  const origLocalStorage = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  });
  try {
    const scope = 'test-episode-clear-race';
    const recPromise = recordOrdisEpisode({
      accountScope: scope,
      episode: {
        kind: 'chat_turn',
        title: 'Queued episode',
        summary: 'Should be cleared by subsequent clearOrdisEpisodes',
      },
    });
    const clearPromise = clearOrdisEpisodes({ accountScope: scope });
    await Promise.all([recPromise, clearPromise]);
    const remaining = await listOrdisEpisodes({ accountScope: scope });
    assert.equal(remaining.length, 0);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: origLocalStorage,
    });
  }
});
