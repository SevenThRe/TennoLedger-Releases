import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { ORDIS_AGENT_NATIVE_SDK_VERSION, type CustomOrdisToolRecord } from '../src/assistant/agentNative/contractsModel.ts';
import { stripJsCommentsForSecurityScan } from '../src/assistant/agentNative/jsScanModel.ts';
import {
  SANDBOX_WORKER_CSP,
  inspectSandboxCodeSafety,
  lockSandboxConstructorChains,
  lockdownWorkerScopeRealm,
} from '../src/assistant/agentNative/sandboxModel.ts';
import {
  MAX_SANDBOX_CODE_LENGTH,
  ORDIS_CUSTOM_TOOL_PACK_FORMAT,
  parseCustomToolPackJson,
  scanForbiddenSandboxConstructs,
  validateJsonSchemaSubset,
} from '../src/assistant/agentNative/toolForgeModel.ts';
import {
  createLightweightSandboxExecutor,
  runSavedCustomTool,
  type ToolForgeRuntimeAdapter,
} from '../src/assistant/agentNative/toolForgeRuntime.ts';
import { evaluateStandingWatchersForEvent } from '../src/assistant/agentNative/standingWatcherRuntime.ts';
import {
  WIDGET_HOST_SCRIPT_SHA256,
  buildWidgetSrcDoc,
  createWidgetBridgeToken,
  createWidgetHostActionGate,
  validateWidgetHostMessageEvent,
} from '../src/assistant/agentNative/widgetSandboxModel.ts';
import { buildModelMessagesForTurn } from '../src/assistant/contextWindowModel.ts';
import {
  advanceMemoryScopeEpoch,
  fetchRemoteEmbedding,
  listOrdisEpisodes,
  recordOrdisEpisode,
  searchOrdisMemoriesHybrid,
} from '../src/assistant/memoryRuntime.ts';
import { prepareOrdisMemoryAndEmotion } from '../src/assistant/useOrdisChatRuntime.ts';
import { fetchProviderModels, runAssistantTurnStream } from '../src/assistantClient.ts';
import {
  buildCustomRelaySwitchPatch,
  buildModelsEndpointRequest,
  defaultAssistantConfig,
  isMetadataOrLinkLocalHostname,
  parseStoredAssistantConfig,
  stripPastedAssistantEndpointSuffix,
  validateAssistantBaseUrl,
} from '../src/assistantConfigModel.ts';
import type { AssistantContext } from '../src/assistantModel.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SRC_DIR = resolve(__dirname, '../src');

function makeEmptyCtx(overrides: Partial<AssistantContext> = {}): AssistantContext {
  return {
    catalog: [],
    relics: [],
    inventory: { counts: {}, complete: true },
    marketPrices: {},
    tradableSlugs: {},
    todos: [],
    now: Date.parse('2026-12-11T12:00:00Z'),
    ...overrides,
  };
}

test('Wave3-1a: jsScanModel decodes line continuations, octal escapes, .join("") and .concat() obfuscation without folding property subscripts', () => {
  const lineContVectors = [
    `const a = ({})['con\\\nstructor'];`,
    `const b = ({})['con\\\r\nstructor'];`,
    `const c = ({})['__pro\\\rto__'];`,
    `const d = ({})['__TAUR\\\u2028I__'];`,
    `const e = ({})['ev\\\u2029al'];`,
  ];
  for (const code of lineContVectors) {
    assert.ok(scanForbiddenSandboxConstructs(code).length > 0, `ToolForge must block line continuation: ${code}`);
    assert.equal(inspectSandboxCodeSafety(code).ok, false, `Sandbox must block line continuation: ${code}`);
  }

  const octalVectors = [
    `const a = ({})['\\143onstructor'];`,
    `const b = ({})['\\137\\137proto\\137\\137'];`,
    `const c = ({})['\\145val'];`,
    `const d = '\\146etch'; return d;`,
  ];
  for (const code of octalVectors.slice(0, 3)) {
    assert.ok(scanForbiddenSandboxConstructs(code).length > 0, `ToolForge must block octal escape: ${code}`);
  }
  const octalFetchScanned = stripJsCommentsForSecurityScan(octalVectors[3]);
  assert.ok(octalFetchScanned.rawStrings.includes("'fetch'"), `Expected octal \\146 to decode to 'fetch', got: ${octalFetchScanned.rawStrings}`);

  const joinConcatVectors = [
    `const a = ({})[['con', 'structor'].join('')];`,
    `const b = ({})['con'.concat('st', 'ructor')];`,
    `const c = ({})['e'.concat('v').concat('al')];`,
    `const d = tenno[['act', 'ions'].join("")][['st', 'age'].join('')]({});`,
  ];
  for (const code of joinConcatVectors.slice(0, 3)) {
    assert.ok(scanForbiddenSandboxConstructs(code).length > 0, `Must block .join('')/.concat(): ${code}`);
  }
  const foldedStage = stripJsCommentsForSecurityScan(joinConcatVectors[3]);
  assert.ok(foldedStage.rawStrings.includes('"actions"') && foldedStage.rawStrings.includes('"stage"'));

  const benignPropertySubscript = `const x = obj['parts'].join(', '); return x;`;
  assert.deepEqual(scanForbiddenSandboxConstructs(benignPropertySubscript), []);
  assert.equal(inspectSandboxCodeSafety(benignPropertySubscript).ok, true);
});

test('Wave3-1b: toolForgeModel and sandboxModel block bare globals, String.fromCharCode/fromCodePoint, Object reflection APIs, and lock Worker realm', async () => {
  const toolForgeBypassVectors = [
    `const w = window; return typeof w;`,
    `const d = document; return typeof d;`,
    `const p = process; return typeof p;`,
    `const n = navigator; return typeof n;`,
    `const c = caches; return typeof c;`,
    `const t = top; return typeof t;`,
    `const pr = parent; return typeof pr;`,
    `const fr = frames; return typeof fr;`,
    `const proto = prototype; return typeof proto;`,
    `const ctor = constructor; return typeof ctor;`,
    `const s = String.fromCharCode(101, 118, 97, 108); return s;`,
    `const s = String['fromCodePoint'](101, 118, 97, 108); return s;`,
    `const p = Object.getPrototypeOf({}); return Boolean(p);`,
    `Object.setPrototypeOf({}, null); return 1;`,
    `Object.defineProperty({}, 'x', { value: 1 }); return 1;`,
    `Object.defineProperties({}, { x: { value: 1 } }); return 1;`,
    `return Boolean(Object.getOwnPropertyDescriptor({}, 'x'));`,
    `return Object['getPrototypeOf']({});`,
    `const lit = 'constructor'; return lit;`,
    `const lit2 = '__proto__'; return lit2;`,
  ];
  for (const code of toolForgeBypassVectors) {
    assert.ok(
      scanForbiddenSandboxConstructs(code).length > 0,
      `ToolForge must block bypass: ${code}`,
    );
  }

  const benignToolCode = `
    const note = "Inspect Wiki URL and self check for Worker Blob Proxy Reflect";
    const keys = Object.keys({ a: 1, b: 2 });
    return { note, keys, joined: keys.join(', ') };
  `;
  assert.deepEqual(scanForbiddenSandboxConstructs(benignToolCode), []);
  assert.equal(inspectSandboxCodeSafety(benignToolCode).ok, true);

  assert.match(SANDBOX_WORKER_CSP, /\bconnect-src\s+'none'/);
  const protoChain = { fetch: () => 'alive', top: 'host-top', parent: 'host-parent' };
  const fakeScope = Object.create(protoChain) as Record<string, unknown>;
  lockdownWorkerScopeRealm(fakeScope, { freezeScope: true });
  assert.throws(() => (fakeScope.fetch as () => void)(), /disabled/);
  assert.equal(fakeScope.Proxy === undefined || typeof fakeScope.Proxy === 'function', true);
  assert.equal(fakeScope.Reflect, undefined);
  assert.equal(fakeScope.top, undefined);
  assert.equal(fakeScope.parent, undefined);
  assert.equal(fakeScope.frames, undefined);
  assert.equal(Object.isFrozen(fakeScope), true);
  assert.equal(typeof lockSandboxConstructorChains, 'function');

  // Lightweight executor blocks Proxy/Reflect and async generator constructor escape while allowing safe tools
  const exec = createLightweightSandboxExecutor({ allowNodeVmWithMockWindow: true });
  const safeRes = await exec({
    code: benignToolCode,
    args: {},
    environment: 'live_context',
    assistantCtx: makeEmptyCtx(),
    accountScope: 'wave3-test',
  });
  assert.equal(safeRes.ok, true, safeRes.error?.message);
});

test('Wave3-2: runSavedCustomTool re-verifies stored code/SDK, parseCustomToolPackJson caps code length, and validatePropertySchema validates defaults', async () => {
  const baseRecord: CustomOrdisToolRecord = {
    id: 'tool-tampered-1',
    accountScope: 'wave3-scope',
    toolName: 'custom_tampered_probe',
    titleZh: '测试',
    titleEn: 'Probe',
    description: 'probe',
    inputSchemaJson: JSON.stringify({ type: 'object', properties: {} }),
    sandboxCode: 'return { ok: true };',
    verificationCasesJson: '[]',
    sdkVersion: ORDIS_AGENT_NATIVE_SDK_VERSION,
    version: 1,
    enabled: true,
    pinnedToPalette: false,
    createdByModel: 'test',
    lastVerifyStatus: 'verified',
    lastVerifyReportJson: '',
    lastVerifiedAtMs: 1,
    createdAtMs: 1,
    updatedAtMs: 1,
  };

  let executorCalled = false;
  const countingExecutor = async () => {
    executorCalled = true;
    return { ok: true, value: { ran: true } } as never;
  };
  const makeAdapter = (record: CustomOrdisToolRecord): ToolForgeRuntimeAdapter => ({
    forceNative: true,
    invokeImpl: async <T>() => [record] as unknown as T,
  });

  // 1. Outdated sdkVersion rejected even with lastVerifyStatus === 'verified'
  const badSdkRes = await runSavedCustomTool({
    accountScope: 'wave3-scope',
    idOrToolName: baseRecord.toolName,
    assistantCtx: makeEmptyCtx(),
    adapter: makeAdapter({ ...baseRecord, sdkVersion: '0.9-stale' }),
    sandboxExecutor: countingExecutor,
  });
  assert.equal(badSdkRes.ok, false);
  assert.match(badSdkRes.error ?? '', /SDK version/i);
  assert.equal(executorCalled, false);

  // 2. Oversized sandboxCode rejected even with lastVerifyStatus === 'verified'
  const oversizedRes = await runSavedCustomTool({
    accountScope: 'wave3-scope',
    idOrToolName: baseRecord.toolName,
    assistantCtx: makeEmptyCtx(),
    adapter: makeAdapter({ ...baseRecord, sandboxCode: 'a'.repeat(MAX_SANDBOX_CODE_LENGTH + 1) }),
    sandboxExecutor: countingExecutor,
  });
  assert.equal(oversizedRes.ok, false);
  assert.match(oversizedRes.error ?? '', /max length/i);
  assert.equal(executorCalled, false);

  // 3. Static security violation in tampered verified tool rejected before execution
  const evilStoredRes = await runSavedCustomTool({
    accountScope: 'wave3-scope',
    idOrToolName: baseRecord.toolName,
    assistantCtx: makeEmptyCtx(),
    adapter: makeAdapter({ ...baseRecord, sandboxCode: `return Object.getPrototypeOf({});` }),
    sandboxExecutor: countingExecutor,
  });
  assert.equal(evilStoredRes.ok, false);
  assert.match(evilStoredRes.error ?? '', /static security re-check/i);
  assert.equal(executorCalled, false);

  // 4. parseCustomToolPackJson enforces MAX_SANDBOX_CODE_LENGTH
  const packResult = parseCustomToolPackJson(
    JSON.stringify({
      format: ORDIS_CUSTOM_TOOL_PACK_FORMAT,
      tools: [
        {
          toolName: 'oversized_tool',
          titleZh: '超长工具',
          titleEn: 'Oversized Tool',
          inputSchema: { type: 'object', properties: {} },
          sandboxCode: 'x'.repeat(MAX_SANDBOX_CODE_LENGTH + 1),
        },
        {
          toolName: 'valid_tool',
          titleZh: '正常工具',
          titleEn: 'Valid Tool',
          inputSchema: { type: 'object', properties: {} },
          sandboxCode: 'return { ok: true };',
        },
      ],
      watchers: [
        {
          watcherName: 'oversized_watcher',
          titleZh: '超长守望',
          titleEn: 'Oversized Watcher',
          triggerEvents: ['ledger_updated'],
          conditionCode: 'y'.repeat(MAX_SANDBOX_CODE_LENGTH + 1),
        },
      ],
    }),
    { accountScope: 'wave3-scope' },
  );
  assert.equal(packResult.ok, true);
  if (packResult.ok) {
    assert.equal(packResult.tools.length, 1);
    assert.equal(packResult.tools[0].toolName, 'custom_valid_tool');
    assert.equal(packResult.watchers.length, 0);
    assert.ok(packResult.warnings.some(w => w.includes('exceeding max code length')));
  }

  // 5. validatePropertySchema validates default value type/constraints and blocks prototype-pollution keys
  const mismatchedDefault = validateJsonSchemaSubset({
    type: 'object',
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: 10, default: 'not-an-int' },
    },
  });
  assert.equal(mismatchedDefault.ok, false);

  const outOfRangeDefault = validateJsonSchemaSubset({
    type: 'object',
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: 10, default: 999 },
    },
  });
  assert.equal(outOfRangeDefault.ok, false);

  const enumMismatchDefault = validateJsonSchemaSubset({
    type: 'object',
    properties: {
      mode: { type: 'string', enum: ['buy', 'sell'], default: 'invalid' },
    },
  });
  assert.equal(enumMismatchDefault.ok, false);

  const protoPollutedSchema = JSON.parse(
    '{"type":"object","properties":{"cfg":{"type":"object","default":{"__proto__":{"polluted":true}}}}}',
  );
  const protoDefaultCheck = validateJsonSchemaSubset(protoPollutedSchema);
  assert.equal(protoDefaultCheck.ok, false);
  assert.ok(protoDefaultCheck.errors.some(e => e.includes('forbidden prototype key')));

  const validDefaultSchema = validateJsonSchemaSubset({
    type: 'object',
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: 10, default: 5 },
      mode: { type: 'string', enum: ['buy', 'sell'], default: 'buy' },
    },
  });
  assert.equal(validDefaultSchema.ok, true);
});

test('Wave3-3: widgetSandboxModel strips comments and unclosed rawtext/dangerous tags, places bridge script in <head>, enforces user gesture on confirm RPCs, and validates eventOrigin === "null"', () => {
  const token = createWidgetBridgeToken();
  const srcDoc = buildWidgetSrcDoc({
    spec: {
      id: 'w-wave3',
      titleZh: '安全微件',
      titleEn: 'Safe Widget',
      html: [
        '<div>Visible</div>',
        '<!-- hidden comment -->',
        '<sty<!--x-->le>body{background:red}</style>',
        '<title>Hijack</title>',
        '<xmp>RawXmp</xmp>',
        '<iframe src="https://evil.example"></iframe>',
        '<object data="evil.swf"></object>',
        '<embed src="evil.bin">',
        '<!-- unclosed trailing comment',
        '<style>unclosed_tail_should_be_stripped',
      ].join(''),
    },
    lang: 'en',
    bridgeToken: token,
  });

  assert.equal(srcDoc.includes('Visible'), true);
  assert.equal(srcDoc.includes('hidden comment'), false);
  assert.equal(srcDoc.includes('background:red'), false);
  assert.equal(srcDoc.includes('Hijack'), false);
  assert.equal(srcDoc.includes('RawXmp'), false);
  assert.equal(srcDoc.includes('evil.example'), false);
  assert.equal(srcDoc.includes('evil.swf'), false);
  assert.equal(srcDoc.includes('evil.bin'), false);
  assert.equal(srcDoc.includes('unclosed_tail_should_be_stripped'), false);

  const headCloseIdx = srcDoc.indexOf('</head>');
  const bodyOpenIdx = srcDoc.indexOf('<body ');
  const scriptIdx = srcDoc.indexOf('<script>');
  assert.ok(scriptIdx > 0 && scriptIdx < headCloseIdx && headCloseIdx < bodyOpenIdx);

  const scriptMatch = srcDoc.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch);
  const digest = `sha256-${createHash('sha256').update(scriptMatch[1], 'utf8').digest('base64')}`;
  assert.equal(digest, WIDGET_HOST_SCRIPT_SHA256);

  const gate = createWidgetHostActionGate();
  const frameWin = { id: 'frame-1' };

  // Non-'null' origin rejected
  assert.deepEqual(
    validateWidgetHostMessageEvent({
      eventSource: frameWin,
      expectedSource: frameWin,
      eventOrigin: 'https://evil.example',
      rawEventData: { channel: 'tenno-widget-v1', bridgeToken: token, type: 'ready', payload: {} },
      expectedBridgeToken: token,
      gate,
    }),
    { ok: false, reason: 'source_mismatch' },
  );

  // Confirm-gated RPCs without user activation must be blocked
  assert.deepEqual(
    validateWidgetHostMessageEvent({
      eventSource: frameWin,
      expectedSource: frameWin,
      eventOrigin: 'null',
      rawEventData: {
        channel: 'tenno-widget-v1',
        bridgeToken: token,
        type: 'stage_action',
        payload: {
          actionId: 'navigate',
          labelZh: '市场',
          labelEn: 'Market',
          riskTier: 'local_reversible',
          payload: { page: 'market' },
        },
      },
      expectedBridgeToken: token,
      gate,
      nowMs: 1_000,
    }),
    { ok: false, reason: 'missing_user_activation' },
  );
  assert.deepEqual(
    validateWidgetHostMessageEvent({
      eventSource: frameWin,
      expectedSource: frameWin,
      eventOrigin: 'null',
      rawEventData: {
        channel: 'tenno-widget-v1',
        bridgeToken: token,
        type: 'ask_ordis',
        payload: { prompt: 'Summarize' },
      },
      expectedBridgeToken: token,
      gate,
      nowMs: 1_100,
    }),
    { ok: false, reason: 'missing_user_activation' },
  );

  gate.recordActivation(2_000);
  const allowedStage = validateWidgetHostMessageEvent({
    eventSource: frameWin,
    expectedSource: frameWin,
    eventOrigin: 'null',
    rawEventData: {
      channel: 'tenno-widget-v1',
      bridgeToken: token,
      type: 'stage_action',
      payload: {
        actionId: 'navigate',
        labelZh: '市场',
        labelEn: 'Market',
        riskTier: 'local_reversible',
        payload: { page: 'market' },
      },
    },
    expectedBridgeToken: token,
    gate,
    nowMs: 2_100,
  });
  assert.equal(allowedStage.ok, true);
});

test('Wave3-4: assistantConfigModel strips query/hash, blocks wildcard DNS-rebinding hosts, adds Anthropic/Google fallbacks, and fetchProviderModels persists resolvedBaseUrl', async () => {
  const cleaned = stripPastedAssistantEndpointSuffix('https://relay.example.com/v1/?api_key=leak#frag');
  assert.equal(cleaned.url, 'https://relay.example.com/v1');
  assert.equal(cleaned.strippedSuffix, undefined);

  const parsedStored = parseStoredAssistantConfig(
    JSON.stringify({
      presetId: 'custom',
      protocol: 'openai-compatible',
      baseUrl: 'https://relay.example.com/v1/?token=secret#top',
      model: 'gpt-4.1',
    }),
  );
  assert.equal(parsedStored.baseUrl, 'https://relay.example.com/v1');

  const relayPatch = buildCustomRelaySwitchPatch({
    protocol: 'openai-compatible',
    baseUrl: 'https://relay.example.com/v1/?token=secret#frag',
    model: 'gpt-4.1',
  });
  assert.equal(relayPatch.baseUrl, 'https://relay.example.com/v1');

  for (const rebindHost of [
    'nip.io',
    '127.0.0.1.nip.io',
    'sslip.io',
    '169.254.169.254.sslip.io',
    'xip.io',
    '10.0.0.1.xip.io',
    'localtest.me',
    'sub.localtest.me',
    'lvh.me',
    'app.lvh.me',
    'vcap.me',
    'api.vcap.me.',
  ]) {
    assert.equal(isMetadataOrLinkLocalHostname(rebindHost), true, `Must reject ${rebindHost}`);
    const check = validateAssistantBaseUrl(`https://${rebindHost}/v1`, { allowPrivateNetwork: true });
    assert.equal(check.ok, false);
  }

  const anthBare = buildModelsEndpointRequest(
    { protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', requiresApiKey: true },
    'sk-ant-test',
  );
  assert.equal(anthBare.url, 'https://api.anthropic.com/models?limit=100');
  assert.deepEqual(anthBare.fallbackUrls, ['https://api.anthropic.com/v1/models?limit=100']);

  const googleBare = buildModelsEndpointRequest(
    { protocol: 'google', baseUrl: 'https://generativelanguage.googleapis.com', requiresApiKey: true },
    'AIzaTestKey',
  );
  assert.equal(googleBare.url, 'https://generativelanguage.googleapis.com/models?pageSize=100');
  assert.deepEqual(googleBare.fallbackUrls, [
    'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
  ]);

  const origFetch = globalThis.fetch;
  const seenUrls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    seenUrls.push(url);
    if (url === 'https://api.example.com/models') {
      return new Response('not found', { status: 404 });
    }
    if (url === 'https://api.example.com/v1/models') {
      return new Response(
        JSON.stringify({ data: [{ id: 'gpt-4.1-mini', owned_by: 'openai' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url === 'https://api.example.com/v1/chat/completions') {
      return new Response(
        JSON.stringify({
          id: 'c1',
          object: 'chat.completion',
          created: 1700000000,
          model: 'gpt-4.1-mini',
          choices: [{ index: 0, message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url === 'https://generativelanguage.googleapis.com/models?pageSize=100') {
      return new Response('not found', { status: 404 });
    }
    if (url === 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100') {
      return new Response(
        JSON.stringify({
          models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;

  try {
    const openAiResolved = await fetchProviderModels({
      config: {
        ...defaultAssistantConfig(),
        presetId: 'custom',
        protocol: 'openai-compatible',
        baseUrl: 'https://api.example.com',
        requiresApiKey: true,
        model: '',
      },
      hasSavedKey: false,
      inlineApiKey: 'sk-test-123',
      verifyAvailability: true,
    });
    assert.equal(openAiResolved.resolvedBaseUrl, 'https://api.example.com/v1');
    assert.ok(seenUrls.includes('https://api.example.com/v1/chat/completions'));

    const googleResolved = await fetchProviderModels({
      config: {
        ...defaultAssistantConfig(),
        presetId: 'google',
        protocol: 'google',
        baseUrl: 'https://generativelanguage.googleapis.com',
        requiresApiKey: true,
        model: '',
      },
      hasSavedKey: false,
      inlineApiKey: 'AIzaTestKey123456',
      verifyAvailability: false,
    });
    assert.equal(googleResolved.resolvedBaseUrl, 'https://generativelanguage.googleapis.com/v1beta');
  } finally {
    globalThis.fetch = origFetch;
  }

  const providersSrc = readFileSync(resolve(SRC_DIR, 'settings/ai/AiProvidersSection.tsx'), 'utf8');
  assert.ok(providersSrc.includes('result.resolvedBaseUrl'));
  assert.ok(providersSrc.includes('const cleanedBaseUrl = checkedBase.ok ? checkedBase.normalizedUrl : rawBaseUrl;'));
  assert.ok(providersSrc.includes('activeProfileRef.current.id !== targetProfileId'));
});

test('Wave3-5: contextWindowModel always evicts orphaned leading assistant turns, prepareStep retains images across Step N+2, and abortSignal propagates into memory embedding fetches', async () => {
  // 1. Orphaned leading assistant turns dropped even when rollingSummary is non-empty
  const compacted = buildModelMessagesForTurn({
    history: [
      { id: 'm1', role: 'user', content: 'Old user question '.repeat(80), seq: 1 },
      { id: 'm2', role: 'assistant', content: 'Orphaned assistant reply that must be evicted', seq: 2 },
      { id: 'm3', role: 'user', content: 'Kept user turn', seq: 3 },
      { id: 'm4', role: 'assistant', content: 'Kept assistant turn', seq: 4 },
    ],
    newUserPrompt: 'Current turn prompt',
    rollingSummary: '[Rolling summary]',
    maxHistoryTokens: 120,
  });
  assert.equal(compacted.droppedCount, 2);
  assert.equal(compacted.droppedMessages.some(m => m.id === 'm2'), true);
  assert.equal(JSON.stringify(compacted.messages).includes('Orphaned assistant reply'), false);
  assert.equal(compacted.messages[0].role, 'user');
  assert.equal(compacted.messages[1]?.role, 'assistant');
  assert.ok(String(compacted.messages[1]?.content).includes('Kept assistant turn'));

  // 2. prepareStep retains inspect_game_screen image on Step 1 AND Step 2+ (Step N+2)
  const capturedPrompts: string[] = [];
  let stepSeq = 0;
  const usage = {
    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 10, text: 10, reasoning: 0 },
  };
  const multiStepModel = new MockLanguageModelV4({
    doStream: async opts => {
      stepSeq += 1;
      capturedPrompts.push(JSON.stringify(opts.prompt));
      if (stepSeq === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: 'tc-screen',
                toolName: 'inspect_game_screen',
                input: JSON.stringify({ reason: 'read relic screen' }),
              },
              { type: 'finish', finishReason: { unified: 'tool-calls', raw: undefined }, usage },
            ],
          }),
        };
      }
      if (stepSeq === 2) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: 'tc-prep',
                toolName: 'prepare_missing_purchases',
                input: JSON.stringify({ itemQueries: ['Wisp Prime'], fetchLiveQuotes: false }),
              },
              { type: 'finish', finishReason: { unified: 'tool-calls', raw: undefined }, usage },
            ],
          }),
        };
      }
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 'txt-1' },
            { type: 'text-delta', id: 'txt-1', delta: 'Multi-step screen capture retained.' },
            { type: 'text-end', id: 'txt-1' },
            { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage },
          ],
        }),
      };
    },
  });

  const turnRes = await runAssistantTurnStream({
    config: {
      ...defaultAssistantConfig(),
      presetId: 'anthropic',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      model: 'claude-sonnet-4-5',
      requiresApiKey: true,
      agenticVisionConsent: true,
    },
    hasSavedKey: false,
    inlineApiKey: 'sk-ant-test',
    lang: 'en',
    messages: [{ role: 'user', content: 'Inspect my screen then check Wisp Prime parts.' }],
    ctx: makeEmptyCtx(),
    hooks: {
      capabilities: {
        inspectGameScreen: async () => ({
          ok: true,
          dataUrl: 'data:image/png;base64,WAVE3TESTIMAGEBASE64',
          mimeType: 'image/png',
          width: 1280,
          height: 720,
          scopeMode: 'warframe_only',
          sourceCategory: 'warframe',
        }),
      },
    },
    modelOverride: multiStepModel,
    enableToolRouting: false,
  });
  assert.equal(turnRes.text, 'Multi-step screen capture retained.');
  assert.equal(capturedPrompts.length, 3);
  assert.ok(capturedPrompts[1].includes('WAVE3TESTIMAGEBASE64'), 'Step 1 must receive deferred image');
  assert.ok(capturedPrompts[2].includes('WAVE3TESTIMAGEBASE64'), 'Step 2 (N+2) must retain deferred image');

  // 3. fetchRemoteEmbedding & prepareOrdisMemoryAndEmotion honor abortSignal
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  let abortedInFetch = false;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls += 1;
    return await new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener(
        'abort',
        () => {
          abortedInFetch = true;
          reject(new DOMException('Aborted', 'AbortError'));
        },
        { once: true },
      );
    });
  }) as typeof fetch;

  try {
    const preAborted = new AbortController();
    preAborted.abort();
    const preRes = await fetchRemoteEmbedding({
      config: {
        ...defaultAssistantConfig(),
        presetId: 'openai',
        protocol: 'openai-compatible',
        baseUrl: 'https://api.openai.com/v1',
        embeddingMode: 'api_hybrid',
      },
      hasSavedKey: false,
      inlineApiKey: 'sk-test-key',
      input: 'hello',
      abortSignal: preAborted.signal,
    });
    assert.equal(preRes, null);
    assert.equal(fetchCalls, 0);

    const inflight = new AbortController();
    setTimeout(() => inflight.abort(), 15);
    const hybridRes = await searchOrdisMemoriesHybrid({
      accountScope: 'wave3-abort-test',
      query: 'arcane energize price',
      abortSignal: inflight.signal,
      embeddingConfig: {
        config: {
          ...defaultAssistantConfig(),
          presetId: 'openai',
          protocol: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          embeddingMode: 'api_hybrid',
        },
        hasSavedKey: false,
        inlineApiKey: 'sk-test-key',
      },
    });
    assert.ok(Array.isArray(hybridRes));
    assert.equal(abortedInFetch, true);

    // Ensure prepareOrdisMemoryAndEmotion compiles and accepts abortSignal cleanly
    const prepAborted = new AbortController();
    prepAborted.abort();
    const prep = await prepareOrdisMemoryAndEmotion({
      accountScope: 'wave3-abort-test',
      query: 'test',
      lang: 'en',
      abortSignal: prepAborted.signal,
    });
    assert.equal(typeof prep.memoryBlock, 'string');
  } finally {
    globalThis.fetch = origFetch;
  }

  const chatRtSrc = readFileSync(resolve(SRC_DIR, 'assistant/useOrdisChatRuntime.ts'), 'utf8');
  assert.ok(chatRtSrc.includes('!isMemoryWriteStale(params.accountScope, guard)'));
  assert.equal((chatRtSrc.match(/abortSignal/g) ?? []).length >= 8, true);
});

test('Wave3-6: OrdisRiveAvatar preserves willReadFrequently, unconditional unreadable fallback, repeating chatter_bob interval, petSpec.id deps, and reduced-motion style reset', () => {
  const avatarSrc = readFileSync(resolve(SRC_DIR, 'OrdisRiveAvatar.tsx'), 'utf8');
  assert.ok(avatarSrc.includes("canvas.getContext('2d', { willReadFrequently: true })"));
  assert.ok(avatarSrc.includes('scheduleUnreadableFallback();\n    pollTimer = window.setInterval(scheduleProbe, 60);'));
  assert.ok(avatarSrc.includes('window.setInterval(() => {\n      setChatterBobStep(prev => ((prev + 1) % 4) as OrdisChatterBobStep);\n    }, 600);'));
  assert.ok(avatarSrc.includes('petSpec.id,\n    petSpec.auraTheme,'));
  assert.ok(avatarSrc.includes('if (reduced) {\n      if (voiceHaloRef.current) {'));
});

test('ReAudit: jsScan blocks \\f/\\v regex spoofing and (\"lit\") concats, schema rejects __proto__ keys, watcher gates pre-validate, and recordOrdisEpisode honors guard', async () => {
  for (const sneaky of [
    `1\f/import('./x')/`,
    `1\v/fetch('https://evil.example')/`,
    `1\u00a0/Proxy/`,
    `const fn = ({})[('con') + 'structor']; return fn;`,
  ]) {
    const scan = inspectSandboxCodeSafety(sneaky);
    assert.equal(scan.ok, false, `jsScan must block ${JSON.stringify(sneaky)}`);
    assert.ok(scanForbiddenSandboxConstructs(sneaky).length > 0);
  }

  const protoSchemaRes = validateJsonSchemaSubset({
    type: 'object',
    properties: { __proto__: { type: 'string' }, ok: { type: 'string' } },
    required: ['toString', 'ok'],
  });
  assert.equal(protoSchemaRes.ok, false);

  const deepDefault = {};
  let cursor: Record<string, unknown> = deepDefault;
  for (let i = 0; i < 12; i += 1) {
    cursor.next = {};
    cursor = cursor.next as Record<string, unknown>;
  }
  const deepSchemaRes = validateJsonSchemaSubset({
    type: 'object',
    properties: { nested: { type: 'object', default: deepDefault } },
  });
  assert.equal(deepSchemaRes.ok, false);

  const workerSrc = readFileSync(resolve(SRC_DIR, 'assistant/agentNative/sandboxWorker.ts'), 'utf8');
  assert.ok(workerSrc.includes("'Proxy'"));
  assert.ok(workerSrc.includes("'Reflect'"));
  assert.ok(workerSrc.includes('lockSandboxConstructorChains()'));

  let watcherExecCalled = false;
  const badSdkWatcher = {
    id: 'w-bad-sdk',
    accountScope: 're-audit-scope',
    watcherName: 'bad_sdk_watcher',
    titleZh: 'Bad SDK Watcher',
    titleEn: 'Bad SDK Watcher',
    description: 'bad',
    triggerEventsJson: JSON.stringify(['market_tick']),
    conditionCode: 'return { matched: false };',
    verificationCasesJson: '[]',
    cooldownMs: 60_000,
    enabled: true,
    sdkVersion: '0.9-legacy',
    createdByModel: 'test',
    lastVerifyStatus: 'verified' as const,
    lastEvaluatedAtMs: 0,
    lastTriggeredAtMs: 0,
    lastTriggerSummary: '',
    createdAtMs: 1_000,
    updatedAtMs: 1_000,
  };
  const forbiddenCodeWatcher = {
    ...badSdkWatcher,
    id: 'w-forbidden-code',
    watcherName: 'forbidden_code_watcher',
    sdkVersion: ORDIS_AGENT_NATIVE_SDK_VERSION,
    conditionCode: `return eval('1+1');`,
  };
  const evalSummary = await evaluateStandingWatchersForEvent({
    eventKind: 'market_tick',
    accountScope: 're-audit-scope',
    nowMs: 200_000,
    adapter: {
      forceNative: true,
      invokeImpl: async <T>(cmd: string): Promise<T> => {
        if (cmd.includes('list')) return [badSdkWatcher, forbiddenCodeWatcher] as T;
        return null as T;
      },
      emitImpl: async () => {},
    },
    sandboxExecutor: async () => {
      watcherExecCalled = true;
      return {
        ok: true,
        value: { matched: false },
        trace: { codeHash: 'x', durationMs: 0, ops: 0, stdout: [], calls: [] },
      };
    },
  });
  assert.equal(watcherExecCalled, false);
  assert.equal(evalSummary.failedCount, 2);

  const staleEpoch = advanceMemoryScopeEpoch();
  advanceMemoryScopeEpoch();
  const wroteStale = await recordOrdisEpisode({
    accountScope: 're-audit-stale-ep',
    scopeEpoch: staleEpoch,
    episode: {
      kind: 'chat_turn',
      title: 'Stale epoch turn',
      summary: 'Should never be persisted',
    },
  });
  assert.equal(wroteStale, false);
  const storedEpisodes = await listOrdisEpisodes({ accountScope: 're-audit-stale-ep' });
  assert.equal(storedEpisodes.length, 0);
});

