import test from 'node:test';
import assert from 'node:assert/strict';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import {
  executeExtendedAppControl,
  executeExtendedMarketRead,
  resolveExtendedRivenWeaponSlug,
} from '../src/assistant/appCapabilitiesModel.ts';
import { createAppCapabilitiesHooks } from '../src/assistant/appHooksRuntime.ts';
import { appControlSchema } from '../src/assistant/capabilities/appAndCompanionCapabilitiesModel.ts';
import { createAgentNativeToolHandlers } from '../src/assistant/agentNative/agentNativeBridgeRuntime.ts';
import { runAssistantTurnStream } from '../src/assistantClient.ts';
import type { AssistantConfig } from '../src/assistantConfigModel.ts';
import type { AssistantContext } from '../src/assistantModel.ts';

function makeBaseCtx(): AssistantContext {
  return {
    catalog: [
      {
        id: '/Lotus/Weapons/Tenno/Rifle/Torid',
        name: 'Torid',
        zh: '托里德',
        category: 'primary',
        prime: false,
        vaulted: false,
      },
      {
        id: '/Lotus/Powersuits/Wisp/WispPrime',
        name: 'Wisp Prime',
        zh: 'Wisp Prime',
        category: 'warframe',
        prime: true,
        vaulted: false,
      },
    ],
    officialWikis: {},
    farmCatalog: [],
    itemDetails: {},
    relics: [],
    masterySources: null,
    marketPrices: {},
    tradableSlugs: {},
    inventorySets: [],
    plannerMods: [],
    demandCatalog: null,
    rivenCatalog: {
      weapons: [
        {
          id: '/Lotus/Weapons/Tenno/Rifle/Torid',
          slug: 'torid',
          name: 'Torid',
          category: 'rifle',
          omegaAtt: 1.3,
        },
      ],
      attributes: [],
    },
    vendorCatalog: [],
    inventory: {
      complete: true,
      counts: {},
      favorites: [],
      playerProfile: { platinum: 100, endo: 1000, ducats: 50 },
      credits: 10000,
      masteryRank: 15,
    },
    world: null,
    defaultLang: 'en',
  };
}

test('ORDIS-11: riven_comps resolves Chinese weapon names via catalog/rivenCatalog and rejects unresolved slugs', async () => {
  const ctx = makeBaseCtx();
  const resolved = resolveExtendedRivenWeaponSlug('托里德', ctx);
  assert.equal(resolved?.slug, 'torid');

  const invokeCalls: Array<{ cmd: string; args: unknown }> = [];
  const capHooksWithCatalog = createAppCapabilitiesHooks({
    forceNative: true,
    rivenLookupCtx: ctx,
    invokeImpl: (async (cmd: string, args?: unknown) => {
      invokeCalls.push({ cmd, args });
      return [];
    }) as never,
  });

  const okRes = await executeExtendedMarketRead(
    'riven_comps',
    { weapon: '托里德', lang: 'zh' },
    capHooksWithCatalog,
    false,
  );
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.data.weaponSlug, 'torid');
  }
  assert.ok(
    invokeCalls.some(c => c.cmd === 'riven_similar' && (c.args as { weaponSlug?: string })?.weaponSlug === 'torid'),
  );
  assert.ok(
    invokeCalls.some(c => c.cmd === 'riven_history' && (c.args as { weaponSlug?: string })?.weaponSlug === 'torid'),
  );

  const emptyInvokeCalls: Array<{ cmd: string; args: unknown }> = [];
  const capHooksNoCatalog = createAppCapabilitiesHooks({
    forceNative: true,
    invokeImpl: (async (cmd: string, args?: unknown) => {
      emptyInvokeCalls.push({ cmd, args });
      return [];
    }) as never,
  });
  const failRes = await executeExtendedMarketRead(
    'riven_comps',
    { weapon: '托里德', lang: 'zh' },
    capHooksNoCatalog,
    false,
  );
  assert.equal(failRes.ok, false);
  assert.equal(emptyInvokeCalls.length, 0);

  const directEmpty = (await capHooksNoCatalog.readRivenComps!({
    weaponSlug: '',
    weaponQuery: '未知武器',
  })) as Record<string, unknown>;
  assert.equal(directEmpty.ok, false);
  assert.equal(emptyInvokeCalls.length, 0);
});

test('ORDIS-12: update_app_preference removes sttEnabled from schema, validates atomically, propagates ok:false, and merges top-level + preferencePatch', async () => {
  const voiceDesc = appControlSchema.shape.ordisVoice.description ?? '';
  assert.equal(voiceDesc.includes('sttEnabled'), false);

  let themeWritten = false;
  let reactionsWritten = false;
  const storage = new Map<string, string>();
  const origLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      get length() {
        return storage.size;
      },
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k.includes('theme')) themeWritten = true;
        if (k.includes('reaction')) reactionsWritten = true;
        storage.set(k, String(v));
      },
      removeItem: (k: string) => {
        storage.delete(k);
      },
    } satisfies Storage,
  });

  try {
    const capHooks = createAppCapabilitiesHooks({ forceNative: false });

    const blockedRes = await executeExtendedAppControl(
      {
        kind: 'update_app_preference',
        preferencePatch: {
          theme: 'jade',
          ordisVoice: { sttEnabled: true },
          ordisReactions: { enabled: false },
        },
      },
      capHooks,
      true,
    );
    assert.equal(blockedRes.ok, false);
    assert.equal(themeWritten, false);
    assert.equal(reactionsWritten, false);

    const mergedRes = await executeExtendedAppControl(
      {
        kind: 'update_app_preference',
        preferencePatch: {},
        theme: 'jade',
      },
      capHooks,
      true,
    );
    assert.equal(mergedRes.ok, true);
    assert.equal(themeWritten, true);
  } finally {
    if (origLocalStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: origLocalStorage,
      });
    }
  }
});

test('ORDIS-13 & ORDIS-15 tail: synthesis pass avoids consecutive user turns, keeps primary on failed fallback synthesis, and redacts err.url & err.data', async () => {
  const usage = {
    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 10, text: 10, reasoning: 0 },
  };
  const config: AssistantConfig = {
    presetId: 'anthropic',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-5',
    fallbackModelId: 'claude-haiku-4-5',
    requiresApiKey: true,
  };

  const primaryCalls: string[][] = [];
  const fallbackCalls: string[][] = [];
  let primaryStep = 0;

  const primaryModel = new MockLanguageModelV4({
    doStream: async opts => {
      primaryStep += 1;
      const roles = (opts.prompt as Array<{ role: string }>).map(m => m.role);
      primaryCalls.push(roles);
      if (primaryStep === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: 'tc-1',
                toolName: 'search_catalog',
                input: JSON.stringify({ queries: ['Wisp Prime'] }),
              },
              {
                type: 'tool-call',
                toolCallId: 'tc-2',
                toolName: 'query_account',
                input: JSON.stringify({ section: 'balances' }),
              },
              {
                type: 'tool-call',
                toolCallId: 'tc-3',
                toolName: 'query_world',
                input: JSON.stringify({ section: 'daily_brief' }),
              },
              {
                type: 'finish',
                finishReason: { unified: 'tool-calls', raw: undefined },
                usage,
              },
            ],
          }),
        };
      }
      if (primaryStep === 2) {
        const err: Error & { statusCode?: number } = new Error('503 Service Unavailable');
        err.statusCode = 503;
        throw err;
      }
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt-p' },
            { type: 'text-delta', id: 'txt-p', delta: 'Recovered on primary model.' },
            { type: 'text-end', id: 'txt-p' },
            { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage },
          ],
        }),
      };
    },
  });

  const fallbackModel = new MockLanguageModelV4({
    doStream: async opts => {
      const roles = (opts.prompt as Array<{ role: string }>).map(m => m.role);
      fallbackCalls.push(roles);
      const err: Error & { statusCode?: number } = new Error('503 fallback overloaded');
      err.statusCode = 503;
      throw err;
    },
  });

  const turnRes = await runAssistantTurnStream({
    config,
    hasSavedKey: false,
    lang: 'en',
    messages: [{ role: 'user', content: 'Check Wisp Prime, balances, and world' }],
    ctx: makeBaseCtx(),
    modelOverride: primaryModel,
    fallbackModelOverride: fallbackModel,
    enableToolRouting: false,
  });

  assert.equal(fallbackCalls.length, 1);
  assert.equal(primaryCalls.length, 3);
  assert.equal(turnRes.text, 'Recovered on primary model.');
  assert.equal(turnRes.telemetry.modelId, 'claude-sonnet-4-5');
  assert.equal(turnRes.telemetry.fallbackModelUsed, undefined);
  for (const roles of [...fallbackCalls, primaryCalls[2]]) {
    const hasConsecutiveUser = roles.some((r, i) => i > 0 && r === 'user' && roles[i - 1] === 'user');
    assert.equal(hasConsecutiveUser, false);
  }

  const geminiSecret = 'AIzaSySecretKey12345678901234567890';
  const proxyPass = 'ProxySecretPass9876';
  const errModel = new MockLanguageModelV4({
    doStream: async () => {
      const apiErr: Error & { url?: string; statusCode?: number; data?: Record<string, unknown> } =
        new Error('Bad Request');
      apiErr.url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?key=${geminiSecret}`;
      apiErr.statusCode = 400;
      apiErr.data = {
        detail: `Proxy auth failed for http://user:${proxyPass}@proxy.local:8080 with key ${geminiSecret}`,
      };
      throw apiErr;
    },
  });

  let caught: (Error & { url?: string; data?: { detail?: string } }) | null = null;
  try {
    await runAssistantTurnStream({
      config: {
        presetId: 'google',
        protocol: 'google',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'gemini-2.5-flash',
        fallbackModelId: '',
        proxyMode: 'custom',
        proxyUrl: `http://user:${proxyPass}@proxy.local:8080`,
        requiresApiKey: true,
      },
      hasSavedKey: false,
      inlineApiKey: geminiSecret,
      lang: 'en',
      messages: [{ role: 'user', content: 'hi' }],
      ctx: makeBaseCtx(),
      modelOverride: errModel,
    });
  } catch (e) {
    caught = e as Error & { url?: string; data?: { detail?: string } };
  }
  assert.ok(caught);
  assert.equal(caught.url?.includes(geminiSecret), false);
  assert.match(caught.url ?? '', /\[REDACTED\]/);
  assert.equal(caught.data?.detail?.includes(geminiSecret), false);
  assert.equal(caught.data?.detail?.includes(proxyPass), false);
});

test('ORDIS-21: executeToolForge catches invalid/reserved tool and watcher names cleanly without throwing', async () => {
  const handlers = createAgentNativeToolHandlers({
    liveCtx: { catalog: [] },
    activeModelId: 'test',
    en: true,
    sandboxExecutor: async () => ({
      ok: true,
      value: {},
      trace: {
        executedCode: '',
        cpuDurationMs: 0,
        totalDurationMs: 0,
        datasetsRead: [],
        domainHelpersUsed: [],
        rpcCalls: [],
        logs: [],
        emittedWidgets: [],
        stagedActions: [],
      },
    }),
  });

  for (const action of ['verify_only', 'create_or_update_tool', 'create_or_update_watcher'] as const) {
    const res = await handlers.executeToolForge({
      rawArgs: {
        action,
        toolName: 'sandbox_exec',
        watcherName: 'bad name!',
      },
      taintedByExternalData: false,
    });
    assert.equal(res.fullResult.ok, false);
    assert.ok(!res.fullResult.ok && typeof res.fullResult.error === 'string' && res.fullResult.error.length > 0);
  }
});
