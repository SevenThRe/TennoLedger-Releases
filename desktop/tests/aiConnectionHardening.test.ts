import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateText } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { z } from 'zod';
import {
  buildConnectivityProbeOptions,
  buildCohesiveSdkTools,
  buildStreamProviderOptions,
  createAssistantFetch,
  createNormalizedToolInputSchema,
  fetchProviderModels,
  isAnthropicThinkingCapableModelId,
  isGeminiMandatoryThinkingModelId,
  isGeminiThinkingModelId,
  normalizeToolJsonSchemaNode,
  testAssistantConnection,
} from '../src/assistantClient.ts';
import {
  buildCustomRelaySwitchPatch,
  buildModelsEndpointRequest,
  defaultAssistantConfig,
  defaultAssistantConfigStore,
  getActiveAssistantProfile,
  parseStoredAssistantConfig,
  parseStoredAssistantConfigStore,
  serializeAssistantConfig,
  serializeAssistantConfigStore,
  updateActiveAssistantProfile,
  validateAssistantBaseUrl,
  validateAssistantConfig,
  validateAssistantProxyUrl,
  type AssistantConfig,
} from '../src/assistantConfigModel.ts';
import { classifyAssistantError } from '../src/assistant/errorModel.ts';
import { DEFAULT_CAPABILITY_REGISTRY } from '../src/assistant/capabilities/index.ts';
import { createDeterministicEvalContext } from './evals/scorer.ts';

function makeConfig(overrides: Partial<AssistantConfig> = {}): AssistantConfig {
  return {
    ...defaultAssistantConfig(),
    presetId: 'openai',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    requiresApiKey: true,
    ...overrides,
  };
}

function collectForbiddenSchemaFindings(node: unknown, path: string, findings: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((item, idx) => collectForbiddenSchemaFindings(item, `${path}[${idx}]`, findings));
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
    const nextPath = `${path}.${key}`;
    if (key === '$schema') {
      findings.push(`forbidden $schema at ${nextPath}`);
    } else if (key === 'propertyNames') {
      findings.push(`forbidden propertyNames at ${nextPath}`);
    } else if (key === 'exclusiveMinimum' || key === 'exclusiveMaximum') {
      findings.push(`forbidden ${key} at ${nextPath}`);
    } else if (key === 'type' && Array.isArray(val)) {
      findings.push(`forbidden array type at ${nextPath}: ${JSON.stringify(val)}`);
    } else if (
      key === 'additionalProperties' &&
      val &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      Object.keys(val as Record<string, unknown>).length === 0
    ) {
      findings.push(`forbidden empty additionalProperties:{} at ${nextPath}`);
    } else {
      collectForbiddenSchemaFindings(val, nextPath, findings);
    }
  }
}

test('P0-AI-1: real AI SDK tool serialization across Google, OpenAI, OpenAI-compatible, and Anthropic emits zero forbidden schema keywords across all 27 tools', async () => {
  const registeredTools = DEFAULT_CAPABILITY_REGISTRY.list({ includeOnDemand: true });
  assert.equal(registeredTools.length, 27, 'Expected 27 built-in capability tools');

  const tools = buildCohesiveSdkTools({
    ctx: createDeterministicEvalContext(),
    lang: 'en',
    toolRuns: [],
    stepTraces: [],
  });
  assert.equal(Object.keys(tools).length, 27);

  const providers: Array<{
    name: string;
    buildModel: (spyFetch: typeof fetch) => ReturnType<ReturnType<typeof createOpenAI>['chat']> | ReturnType<ReturnType<typeof createGoogleGenerativeAI>> | ReturnType<ReturnType<typeof createOpenAICompatible>['chatModel']> | ReturnType<ReturnType<typeof createAnthropic>>;
    extractDecls: (body: Record<string, unknown>) => Array<{ name: string; schema: Record<string, unknown> }>;
  }> = [
    {
      name: 'google',
      buildModel: spyFetch =>
        createGoogleGenerativeAI({
          baseURL: 'https://generativelanguage.googleapis.com/v1beta',
          apiKey: 'test-key',
          fetch: spyFetch,
        })('gemini-2.5-flash'),
      extractDecls: body => {
        const groups = Array.isArray(body.tools) ? (body.tools as Array<Record<string, unknown>>) : [];
        const fns = Array.isArray(groups[0]?.functionDeclarations)
          ? (groups[0].functionDeclarations as Array<Record<string, unknown>>)
          : [];
        return fns.map(fn => ({
          name: String(fn.name ?? ''),
          schema: (fn.parametersJsonSchema ?? fn.parameters ?? {}) as Record<string, unknown>,
        }));
      },
    },
    {
      name: 'openai',
      buildModel: spyFetch =>
        createOpenAI({
          baseURL: 'https://api.openai.com/v1',
          apiKey: 'test-key',
          fetch: spyFetch,
        }).chat('gpt-4.1'),
      extractDecls: body => {
        const list = Array.isArray(body.tools) ? (body.tools as Array<Record<string, unknown>>) : [];
        return list.map(item => {
          const fn = (item.function ?? {}) as Record<string, unknown>;
          return {
            name: String(fn.name ?? ''),
            schema: (fn.parameters ?? {}) as Record<string, unknown>,
          };
        });
      },
    },
    {
      name: 'openai-compatible',
      buildModel: spyFetch =>
        createOpenAICompatible({
          name: 'custom',
          baseURL: 'https://relay.example.test/v1',
          apiKey: 'test-key',
          fetch: spyFetch,
        }).chatModel('deepseek-chat'),
      extractDecls: body => {
        const list = Array.isArray(body.tools) ? (body.tools as Array<Record<string, unknown>>) : [];
        return list.map(item => {
          const fn = (item.function ?? {}) as Record<string, unknown>;
          return {
            name: String(fn.name ?? ''),
            schema: (fn.parameters ?? {}) as Record<string, unknown>,
          };
        });
      },
    },
    {
      name: 'anthropic',
      buildModel: spyFetch =>
        createAnthropic({
          baseURL: 'https://api.anthropic.com/v1',
          apiKey: 'test-key',
          fetch: spyFetch,
        })('claude-sonnet-4-20250514'),
      extractDecls: body => {
        const list = Array.isArray(body.tools) ? (body.tools as Array<Record<string, unknown>>) : [];
        return list.map(item => ({
          name: String(item.name ?? ''),
          schema: (item.input_schema ?? {}) as Record<string, unknown>,
        }));
      },
    },
  ];

  for (const provider of providers) {
    let capturedBody: Record<string, unknown> | null = null;
    const spyFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBody = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      throw new Error('CAPTURE_DONE');
    }) as typeof fetch;

    await assert.rejects(
      () =>
        generateText({
          model: provider.buildModel(spyFetch),
          prompt: 'ping',
          tools,
          maxRetries: 0,
        }),
      /CAPTURE_DONE/,
    );

    assert.ok(capturedBody, `${provider.name} must emit a JSON request body`);
    const decls = provider.extractDecls(capturedBody);
    assert.equal(decls.length, 27, `${provider.name} must declare all 27 tools`);

    const findings: string[] = [];
    for (const decl of decls) {
      assert.equal(decl.schema.type, 'object', `${provider.name}:${decl.name} root schema must have type=object`);
      assert.ok(
        decl.schema.properties && typeof decl.schema.properties === 'object',
        `${provider.name}:${decl.name} root schema must have properties object`,
      );
      collectForbiddenSchemaFindings(decl.schema, `${provider.name}:${decl.name}`, findings);
    }
    assert.deepEqual(findings, [], `${provider.name} emitted forbidden JSON schema constructs`);

    const semanticUi = decls.find(d => d.name === 'semantic_ui')?.schema as {
      properties?: { value?: { type?: unknown; anyOf?: Array<{ type?: string }> } };
    };
    assert.equal(semanticUi?.properties?.value?.type, undefined);
    assert.deepEqual(semanticUi?.properties?.value?.anyOf, [
      { type: 'string' },
      { type: 'boolean' },
      { type: 'number' },
    ]);

    const manageGoals = decls.find(d => d.name === 'manage_goals')?.schema as {
      properties?: { target?: { properties?: { maxPlat?: Record<string, unknown>; minPlat?: Record<string, unknown> } } };
    };
    assert.equal(manageGoals?.properties?.target?.properties?.maxPlat?.minimum, 0.0001);
    assert.equal(manageGoals?.properties?.target?.properties?.maxPlat?.exclusiveMinimum, undefined);
    assert.equal(manageGoals?.properties?.target?.properties?.minPlat?.minimum, 0.0001);

    const sandboxExec = decls.find(d => d.name === 'sandbox_exec')?.schema as {
      properties?: { args?: Record<string, unknown> };
    };
    assert.equal(sandboxExec?.properties?.args?.type, 'object');
    assert.equal(sandboxExec?.properties?.args?.propertyNames, undefined);
    assert.equal(sandboxExec?.properties?.args?.additionalProperties, undefined);
  }

  // Integer exclusiveMinimum converts to minimum: 1
  const intNormalized = normalizeToolJsonSchemaNode({
    type: 'integer',
    exclusiveMinimum: 0,
  }) as Record<string, unknown>;
  assert.equal(intNormalized.minimum, 1);
  assert.equal(intNormalized.exclusiveMinimum, undefined);

  // Runtime Zod validation remains enforced on execute() and jsonSchema.validate()
  const goalsTool = tools.manage_goals as unknown as {
    inputSchema: { validate?: (val: unknown) => { success: boolean } };
    execute: (args: unknown, opts: unknown) => Promise<unknown>;
  };
  assert.equal(
    goalsTool.inputSchema.validate?.({ action: 'create', title: 'Test', target: { maxPlat: 0 } })?.success,
    false,
  );
  assert.equal(
    goalsTool.inputSchema.validate?.({ action: 'create', title: 'Test', target: { maxPlat: 50 } })?.success,
    true,
  );
  await assert.rejects(() =>
    goalsTool.execute({ action: 'create', title: 'Test', target: { maxPlat: -10 } }, {}),
  );

  // Normalized helper also preserves Zod defaults on safeParse
  const defaulted = createNormalizedToolInputSchema(
    z.object({ count: z.number().int().positive(), meta: z.record(z.string(), z.unknown()).default({}) }),
  );
  const validated = await defaulted.validate?.({ count: 3 });
  assert.equal(validated?.success, true);
  if (validated?.success) {
    assert.deepEqual(validated.value, { count: 3, meta: {} });
  }
});

test('P0-AI-1 errorModel classifies HTTP 400 / INVALID_ARGUMENT / schema rejections and remote proxy/TLS/TCP failures', () => {
  const geminiSchema400 = classifyAssistantError(
    Object.assign(
      new Error(
        'Invalid JSON payload received. Unknown name "propertyNames" at \'tools[0].function_declarations[14].parameters_json_schema.properties[3].value\': Cannot find field.',
      ),
      { statusCode: 400 },
    ),
  );
  assert.equal(geminiSchema400.category, 'invalid_request');
  assert.equal(geminiSchema400.statusCode, 400);
  assert.match(geminiSchema400.detailEn, /propertyNames/i);
  assert.match(geminiSchema400.titleEn, /Tool schema rejected/i);

  const invalidArgErr = classifyAssistantError(
    new Error('INVALID_ARGUMENT: thinkingConfig is not supported by gemini-2.0-flash'),
  );
  assert.equal(invalidArgErr.category, 'invalid_request');
  assert.equal(invalidArgErr.action, 'open_settings');

  const remoteRefused = classifyAssistantError(
    new Error('ERR::AI_REQUEST_FAILED::{"detail":"error sending request: tcp connect error: os error 10061"}'),
    { isLocalEndpoint: false },
  );
  assert.equal(remoteRefused.category, 'network_error');
  assert.equal(remoteRefused.action, 'open_settings');
  assert.match(remoteRefused.detailEn, /10061/);

  const remoteTls = classifyAssistantError(
    new Error('error sending request: tls handshake eof: invalid peer certificate: UnknownIssuer'),
    { isLocalEndpoint: false },
  );
  assert.equal(remoteTls.category, 'network_error');
  assert.match(remoteTls.titleEn, /TLS/i);

  const remoteProxy = classifyAssistantError(
    new Error('error sending request: proxy connect error: ECONNREFUSED 127.0.0.1:7890'),
    { isLocalEndpoint: false },
  );
  assert.equal(remoteProxy.category, 'network_error');
  assert.equal(remoteProxy.action, 'open_settings');

  const remoteTimeout = classifyAssistantError(new Error('error sending request: operation timed out'), {
    isLocalEndpoint: false,
  });
  assert.equal(remoteTimeout.category, 'timeout');

  // Local loopback refusal still classifies as local_unreachable
  const localRefused = classifyAssistantError(new Error('tcp connect error: os error 10061'), {
    isLocalEndpoint: true,
  });
  assert.equal(localRefused.category, 'local_unreachable');
});

test('P0-AI-3: proxyMode, proxyUrl, and allowPrivateNetwork persist cleanly, gate RFC1918/Tailscale while always blocking 169.254.x.x, and forward over IPC', async () => {
  // Base URL private network rules
  for (const lanUrl of [
    'http://192.168.1.25:11434/v1',
    'https://10.0.0.8/v1',
    'http://172.16.5.2:1234/v1',
    'http://172.31.255.1:8080/v1',
    'http://100.64.0.12:11434/v1',
    'http://100.127.255.254:11434/v1',
    'http://[fd00::1]:11434/v1',
  ]) {
    const blocked = validateAssistantBaseUrl(lanUrl);
    assert.equal(blocked.ok, false, `Expected ${lanUrl} blocked by default`);
    if (!blocked.ok) assert.equal(blocked.code, 'private_network_blocked');

    const allowed = validateAssistantBaseUrl(lanUrl, { allowPrivateNetwork: true });
    assert.equal(allowed.ok, true, `Expected ${lanUrl} allowed with allowPrivateNetwork=true`);
    if (allowed.ok) assert.equal(allowed.privateNetwork, true);
  }

  // Metadata, link-local, unspecified, and public HTTP remain unconditionally blocked
  for (const forbiddenUrl of [
    'http://169.254.169.254/latest/meta-data',
    'https://169.254.169.254/v1',
    'http://[::ffff:169.254.169.254]/v1',
    'http://[fe80::1]:8080/v1',
    'http://0.0.0.0:11434/v1',
    'http://[::]:11434/v1',
  ]) {
    const res = validateAssistantBaseUrl(forbiddenUrl, { allowPrivateNetwork: true });
    assert.equal(res.ok, false, `Expected ${forbiddenUrl} blocked even with allowPrivateNetwork=true`);
    if (!res.ok) assert.equal(res.code, 'private_network_blocked');
  }

  const publicHttp = validateAssistantBaseUrl('http://api.openai.com/v1', { allowPrivateNetwork: true });
  assert.equal(publicHttp.ok, false);
  if (!publicHttp.ok) assert.equal(publicHttp.code, 'insecure_http');

  // Proxy URL validation
  assert.equal(validateAssistantProxyUrl('http://127.0.0.1:7897').ok, true);
  assert.equal(validateAssistantProxyUrl('https://proxy.example.com:8443').ok, true);
  assert.equal(validateAssistantProxyUrl('socks5://127.0.0.1:7897').ok, true);
  assert.equal(validateAssistantProxyUrl('socks5h://127.0.0.1:1080').ok, true);
  assert.equal(validateAssistantProxyUrl('').ok, false);
  assert.equal(validateAssistantProxyUrl('ftp://127.0.0.1:21').ok, false);

  // Config & store round-trip persistence
  const customCfg: AssistantConfig = makeConfig({
    presetId: 'custom',
    baseUrl: 'http://192.168.1.50:11434/v1',
    model: 'qwen2.5:14b',
    requiresApiKey: false,
    proxyMode: 'custom',
    proxyUrl: 'socks5://127.0.0.1:7897',
    allowPrivateNetwork: true,
  });
  assert.equal(validateAssistantConfig(customCfg, false, '').ok, true);
  assert.equal(
    validateAssistantConfig({ ...customCfg, proxyUrl: '' }, false, '').errors.some(
      e => e.field === 'proxyUrl',
    ),
    true,
  );

  const parsedCfg = parseStoredAssistantConfig(serializeAssistantConfig(customCfg));
  assert.equal(parsedCfg.proxyMode, 'custom');
  assert.equal(parsedCfg.proxyUrl, 'socks5://127.0.0.1:7897');
  assert.equal(parsedCfg.allowPrivateNetwork, true);

  const store = updateActiveAssistantProfile(defaultAssistantConfigStore(), {
    proxyMode: 'direct',
    allowPrivateNetwork: true,
  });
  const parsedStore = parseStoredAssistantConfigStore(serializeAssistantConfigStore(store));
  assert.equal(getActiveAssistantProfile(parsedStore).proxyMode, 'direct');
  assert.equal(getActiveAssistantProfile(parsedStore).allowPrivateNetwork, true);

  // IPC forwarding on both assistant_http_request and assistant_http_stream
  const recordedCalls: Array<{ cmd: string; request: Record<string, unknown> }> = [];
  const reqFetch = createAssistantFetch({
    forceNative: true,
    stream: false,
    timeoutMs: 12_000,
    proxyMode: 'custom',
    proxyUrl: 'socks5h://127.0.0.1:7897',
    allowPrivateNetwork: true,
    invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>) => {
      recordedCalls.push({ cmd, request: (args?.request ?? {}) as Record<string, unknown> });
      return { status: 200, headers: {}, body: '{"ok":true}' } as T;
    },
  });
  await reqFetch('http://192.168.1.50:11434/v1/models', { method: 'GET' });
  assert.equal(recordedCalls[0].cmd, 'assistant_http_request');
  assert.equal(recordedCalls[0].request.proxyMode, 'custom');
  assert.equal(recordedCalls[0].request.proxyUrl, 'socks5h://127.0.0.1:7897');
  assert.equal(recordedCalls[0].request.allowPrivateNetwork, true);

  const streamFetch = createAssistantFetch({
    forceNative: true,
    stream: true,
    timeoutMs: 30_000,
    proxyMode: 'direct',
    allowPrivateNetwork: true,
    createChannel: () => ({ onmessage: null }),
    invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>) => {
      recordedCalls.push({ cmd, request: (args?.request ?? {}) as Record<string, unknown> });
      const ch = args?.onEvent as { onmessage?: (evt: unknown) => void };
      ch?.onmessage?.({ event: 'headers', status: 200, headers: {} });
      ch?.onmessage?.({ event: 'end' });
      return undefined as T;
    },
  });
  await streamFetch('https://api.openai.com/v1/chat/completions', { method: 'POST', body: '{}' });
  assert.equal(recordedCalls[1].cmd, 'assistant_http_stream');
  assert.equal(recordedCalls[1].request.proxyMode, 'direct');
  assert.equal(recordedCalls[1].request.proxyUrl, undefined);
  assert.equal(recordedCalls[1].request.allowPrivateNetwork, true);
});

test('P1-AI-1: fetchProviderModels preserves full catalog with verified:false when probes fail or hit rate limits', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/models')) {
      return new Response(
        JSON.stringify({
          data: [
            { id: 'deepseek-chat', owned_by: 'deepseek' },
            { id: 'deepseek-reasoner', owned_by: 'deepseek' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({ error: { message: 'Temporary upstream probe failure' } }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const result = await fetchProviderModels({
      config: makeConfig({
        presetId: 'deepseek',
        protocol: 'openai-compatible',
        baseUrl: 'https://api.deepseek.com/v1',
        model: '',
      }),
      hasSavedKey: false,
      inlineApiKey: 'sk-test-catalog-keep',
      lang: 'en',
      verifyAvailability: true,
    });
    assert.equal(result.verified, false);
    assert.equal(result.models.length, 2);
    assert.equal(result.recommendedModelId, result.models[0].id);
    assert.ok(result.probeWarningEn && result.probeWarningEn.length > 0);
    assert.ok(result.probeWarningZh && result.probeWarningZh.length > 0);
    assert.equal(result.models[0].availability, 'unavailable');
    assert.ok(result.models[0].availabilityNote);
  } finally {
    globalThis.fetch = origFetch;
  }

  // Fatal 401 during probes must still throw
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/models')) {
      return new Response(JSON.stringify({ data: [{ id: 'gpt-4.1-mini' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await assert.rejects(() =>
      fetchProviderModels({
        config: makeConfig(),
        hasSavedKey: false,
        inlineApiKey: 'sk-bad-key',
        lang: 'en',
        verifyAvailability: true,
      }),
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('P1-AI-2: custom relay switch preserves key requirements for remote HTTPS relays and OrdisAiSettings avoids empty-model deadlock & key wipe', () => {
  const remotePatch = buildCustomRelaySwitchPatch({
    protocol: 'openai-compatible',
    baseUrl: 'https://my-relay.example.com/v1',
    model: 'gpt-4.1-mini',
    proxyMode: 'direct',
    allowPrivateNetwork: false,
  });
  assert.equal(remotePatch.presetId, 'custom');
  assert.equal(remotePatch.requiresApiKey, true);
  assert.equal(remotePatch.proxyMode, 'direct');

  const localPatch = buildCustomRelaySwitchPatch({
    protocol: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:8080/v1',
    model: 'local-llm',
  });
  assert.equal(localPatch.requiresApiKey, false);

  const lanPatch = buildCustomRelaySwitchPatch({
    protocol: 'openai-compatible',
    baseUrl: 'http://192.168.1.99:8080/v1',
    model: 'lan-llm',
    allowPrivateNetwork: true,
  });
  assert.equal(lanPatch.requiresApiKey, false);
  assert.equal(lanPatch.allowPrivateNetwork, true);

  const settingsSrc = readFileSync(new URL('../src/settings/ai/AiProvidersSection.tsx', import.meta.url), 'utf8');
  const switchBlock = settingsSrc.slice(
    settingsSrc.indexOf('const handleSwitchToCustomRelay ='),
    settingsSrc.indexOf('const handleConfigChange ='),
  );
  assert.equal(
    switchBlock.includes("setInlineKey('')"),
    false,
    'handleSwitchToCustomRelay must not wipe unsaved inlineKey',
  );
  assert.match(settingsSrc, /!prevModel \|\|/);
  assert.match(settingsSrc, /else if \(result\.verified && availableModels\.length > 0 && prevModel\)/);
});

test('P1-AI-3: thinking capability gating and token budget invariants prevent Gemini 2.0/2.5 and Anthropic budget violations', async () => {
  // Gemini thinking capability classification
  assert.equal(isGeminiThinkingModelId('gemini-2.5-flash'), true);
  assert.equal(isGeminiThinkingModelId('gemini-2.5-flash-lite'), true);
  assert.equal(isGeminiThinkingModelId('gemini-2.5-pro'), true);
  assert.equal(isGeminiThinkingModelId('gemini-3-pro-preview'), true);
  assert.equal(isGeminiThinkingModelId('gemini-2.0-flash-thinking-exp'), true);
  assert.equal(isGeminiThinkingModelId('gemini-2.0-flash'), false);
  assert.equal(isGeminiThinkingModelId('gemini-1.5-pro'), false);
  assert.equal(isGeminiMandatoryThinkingModelId('gemini-2.5-flash'), false);
  assert.equal(isGeminiMandatoryThinkingModelId('gemini-2.5-pro'), true);
  assert.equal(isGeminiMandatoryThinkingModelId('gemini-3-flash'), true);

  // buildStreamProviderOptions gates Google thinkingConfig strictly to thinking-capable Gemini models
  const g20 = buildStreamProviderOptions({
    config: makeConfig({ presetId: 'google', protocol: 'google', reasoningEffort: 'high' }),
    activeModelId: 'gemini-2.0-flash',
    lang: 'en',
    persona: 'ordis',
  });
  assert.equal(g20.providerOptions, undefined);

  const g15 = buildStreamProviderOptions({
    config: makeConfig({ presetId: 'google', protocol: 'google', reasoningEffort: 'low' }),
    activeModelId: 'gemini-1.5-pro',
    lang: 'en',
    persona: 'ordis',
  });
  assert.equal(g15.providerOptions, undefined);

  const g25 = buildStreamProviderOptions({
    config: makeConfig({ presetId: 'google', protocol: 'google', reasoningEffort: 'medium' }),
    activeModelId: 'gemini-2.5-flash',
    lang: 'en',
    persona: 'ordis',
  });
  assert.equal(g25.providerOptions?.google?.thinkingConfig?.thinkingBudget, 4096);

  // Connectivity probe options for Gemini 2.5 Flash vs Pro vs 2.0
  const flashProbe = buildConnectivityProbeOptions('google', 'gemini-2.5-flash');
  assert.equal(flashProbe.providerOptions?.google?.thinkingConfig?.thinkingBudget, 0);
  assert.ok(flashProbe.maxOutputTokens >= 128);

  const proProbe = buildConnectivityProbeOptions('google', 'gemini-2.5-pro');
  assert.equal(proProbe.providerOptions?.google?.thinkingConfig?.thinkingBudget, 128);
  assert.ok(proProbe.maxOutputTokens >= 128);

  const g4Probe = buildConnectivityProbeOptions('google', 'gemini-4-hydrogen');
  assert.equal(g4Probe.providerOptions?.google?.thinkingConfig?.thinkingBudget, 128);
  assert.ok(g4Probe.maxOutputTokens >= 256);

  const g20Probe = buildConnectivityProbeOptions('google', 'gemini-2.0-flash');
  assert.equal(g20Probe.providerOptions, undefined);

  // Verify real Gemini 2.5 Flash testAssistantConnection wire request includes thinkingBudget: 0 and clean Stage B ping_engine schema
  const origFetch = globalThis.fetch;
  const capturedGeminiBodies: Array<Record<string, unknown>> = [];
  let geminiCallCount = 0;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    geminiCallCount += 1;
    const parsedBody =
      typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    capturedGeminiBodies.push(parsedBody);
    if (geminiCallCount === 1) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'OK' }] },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 1, totalTokenCount: 5 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ functionCall: { name: 'ping_engine', args: { value: 'ok' } } }],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4, totalTokenCount: 12 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    const conn = await testAssistantConnection({
      config: makeConfig({
        presetId: 'google',
        protocol: 'google',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'gemini-2.5-flash',
      }),
      hasSavedKey: false,
      inlineApiKey: 'AIzaTestFakeKeyForUnitTestOnly12345',
      probeTools: true,
    });
    assert.equal(conn.ok, true);
    assert.equal(conn.toolCalling, 'supported');
    const genConfig = (capturedGeminiBodies[0] as {
      generationConfig?: { maxOutputTokens?: number; thinkingConfig?: { thinkingBudget?: number } };
    })?.generationConfig;
    assert.equal(genConfig?.thinkingConfig?.thinkingBudget, 0);
    assert.ok((genConfig?.maxOutputTokens ?? 0) >= 128);
    const stageBFindings: string[] = [];
    collectForbiddenSchemaFindings(capturedGeminiBodies[1]?.tools, 'stageB.tools', stageBFindings);
    assert.deepEqual(stageBFindings, []);
  } finally {
    globalThis.fetch = origFetch;
  }

  // Anthropic thinking capability & maxOutputTokens > budgetTokens guarantee
  assert.equal(isAnthropicThinkingCapableModelId('claude-3-haiku-20240307'), false);
  assert.equal(isAnthropicThinkingCapableModelId('claude-3-5-sonnet-20241022'), false);
  assert.equal(isAnthropicThinkingCapableModelId('claude-sonnet-4-20250514'), true);

  const compactFloatingAnthropic = buildStreamProviderOptions({
    config: makeConfig({ presetId: 'anthropic', protocol: 'anthropic', reasoningEffort: 'high' }),
    activeModelId: 'claude-sonnet-4-20250514',
    lang: 'en',
    persona: 'ordis',
    maxOutputTokens: 800,
  });
  const compactBudget = compactFloatingAnthropic.providerOptions?.anthropic?.thinking?.budgetTokens as number;
  assert.ok(compactBudget >= 1024);
  assert.ok(
    (compactFloatingAnthropic.effectiveMaxOutputTokens ?? 0) > compactBudget,
    'effectiveMaxOutputTokens must strictly exceed thinking.budgetTokens',
  );

  const boundedAnthropic = buildStreamProviderOptions({
    config: makeConfig({ presetId: 'anthropic', protocol: 'anthropic', reasoningEffort: 'high' }),
    activeModelId: 'claude-sonnet-4-20250514',
    lang: 'en',
    persona: 'ordis',
    maxOutputTokens: 4096,
  });
  const boundedBudget = boundedAnthropic.providerOptions?.anthropic?.thinking?.budgetTokens as number;
  assert.ok(boundedBudget >= 1024);
  assert.ok((boundedAnthropic.effectiveMaxOutputTokens ?? 0) > boundedBudget);

  // Verify real @ai-sdk/anthropic wire payload strictly has max_tokens > thinking.budget_tokens
  let capturedAnthropicBody: Record<string, unknown> | null = null;
  const spyAnthropicFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedAnthropicBody = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    throw new Error('CAPTURE_ANTHROPIC_DONE');
  }) as typeof fetch;

  await assert.rejects(
    () =>
      generateText({
        model: createAnthropic({
          baseURL: 'https://api.anthropic.com/v1',
          apiKey: 'sk-ant-test',
          fetch: spyAnthropicFetch,
        })('claude-sonnet-4-20250514'),
        prompt: 'hi',
        maxOutputTokens: compactFloatingAnthropic.effectiveMaxOutputTokens,
        providerOptions: compactFloatingAnthropic.providerOptions,
        maxRetries: 0,
      }),
    /CAPTURE_ANTHROPIC_DONE/,
  );

  const anthMaxTokens = Number(capturedAnthropicBody?.max_tokens ?? 0);
  const anthBudget = Number(
    ((capturedAnthropicBody?.thinking as Record<string, unknown> | undefined)?.budget_tokens) ?? 0,
  );
  assert.ok(anthBudget >= 1024);
  assert.ok(anthMaxTokens > anthBudget, `Anthropic max_tokens (${anthMaxTokens}) must exceed budget_tokens (${anthBudget})`);
});

test('P0-AI-3 / P1: buildModelsEndpointRequest & fetchProviderModels honor allowPrivateNetwork and LAN Ollama fallback', async () => {
  assert.throws(
    () =>
      buildModelsEndpointRequest(
        {
          protocol: 'openai-compatible',
          baseUrl: 'http://192.168.1.50:11434/v1',
          requiresApiKey: false,
          allowPrivateNetwork: false,
        },
        '',
      ),
    /Private\/LAN endpoints are blocked/,
  );

  const lanOllamaReq = buildModelsEndpointRequest(
    {
      protocol: 'openai-compatible',
      baseUrl: 'http://192.168.1.50:11434/v1',
      requiresApiKey: false,
      allowPrivateNetwork: true,
    },
    '',
  );
  assert.equal(lanOllamaReq.url, 'http://192.168.1.50:11434/v1/models');
  assert.deepEqual(lanOllamaReq.fallbackUrls, ['http://192.168.1.50:11434/api/tags']);

  const tailscaleReq = buildModelsEndpointRequest(
    {
      protocol: 'openai-compatible',
      baseUrl: 'http://100.64.0.12:8080/v1',
      requiresApiKey: true,
      allowPrivateNetwork: true,
    },
    'sk-tailscale',
  );
  assert.equal(tailscaleReq.url, 'http://100.64.0.12:8080/v1/models');
  assert.equal(tailscaleReq.headers.Authorization, 'Bearer sk-tailscale');

  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === 'http://192.168.1.50:11434/v1/models') {
      return new Response('not found', { status: 404 });
    }
    if (url === 'http://192.168.1.50:11434/api/tags') {
      return new Response(
        JSON.stringify({ models: [{ name: 'qwen2.5:14b' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('unexpected', { status: 500 });
  }) as typeof fetch;

  try {
    const result = await fetchProviderModels({
      config: makeConfig({
        presetId: 'custom',
        protocol: 'openai-compatible',
        baseUrl: 'http://192.168.1.50:11434/v1',
        requiresApiKey: false,
        allowPrivateNetwork: true,
        model: '',
      }),
      hasSavedKey: false,
      inlineApiKey: '',
      lang: 'en',
      verifyAvailability: false,
    });
    assert.equal(result.models.length, 1);
    assert.equal(result.models[0].id, 'qwen2.5:14b');
  } finally {
    globalThis.fetch = origFetch;
  }
});
