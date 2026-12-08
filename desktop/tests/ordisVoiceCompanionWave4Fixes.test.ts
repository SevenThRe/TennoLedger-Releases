import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { MockLanguageModelV4, simulateReadableStream } from 'ai/test';
import { runAssistantTurnStream } from '../src/assistantClient.ts';
import type { AssistantConfig } from '../src/assistantConfigModel.ts';
import type { AssistantContext } from '../src/assistantModel.ts';
import {
  GEMINI_API_DEFAULT_BASE_URL,
  GEMINI_TTS_DEFAULT_MODEL,
  SHERPA_OFFLINE_TTS_DEFAULT_MODEL,
  appendRecentTtsUtterance,
  buildTtsRequestSpec,
  defaultOrdisVoicePrefs,
  encodePcm16Wav,
  isLikelyOrdisSelfEcho,
  parseOrdisVoicePrefs,
  resolveCompanionWakePhrases,
} from '../src/ordisVoiceModel.ts';
import {
  clearOrdisTtsCache,
  createOrdisSpeechStreamer,
  startOrdisVoiceCapture,
  stopOrdisSpeech,
} from '../src/ordisVoiceRuntime.ts';
import { getOrdisSfxDuckFactor, playOrdisSound } from '../src/ordisAudio.ts';
import {
  ORDIS_FLOAT_MAX_WINDOW_PHYS_SIZE,
  computeOrdisFloatWindowFrame,
  type ScreenMonitorWorkArea,
} from '../src/ordisFloatModel.ts';
import {
  PERCHED_TITLEBAR_CAPTION_CLEARANCE,
  computeDesktopFlingBounds,
  createOrdisFlingState,
  findWindowPerchTarget,
  stepOrdisFling,
  stepPerchedTitlebarWalk,
} from '../src/ordisFloatPhysicsModel.ts';
import {
  TRADE_DEDUPE_WINDOW_MS,
  defaultOrdisReactionPreferences,
  evaluateTradeFinishedReaction,
  pickEconomyReactionQuip,
  reconcileEconomySnapshot,
  splitOrdisGlitchLine,
  type EconomySnapshotBaseline,
  type OrdisReactionKind,
} from '../src/ordisReactionModel.ts';
import { evaluateTradeWhisperAdvice } from '../src/ordisCoPilotModel.ts';
import {
  GAMEPLAY_SESSION_RESET_GAP_MS,
  computeGameplaySessionMinutes,
  createGameplaySessionTracker,
  updateGameplaySessionTracker,
} from '../src/ordisInterruptibilityModel.ts';
import { resolvePokeReaction } from '../src/ordisModel.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.css')) {
      return { url: 'data:text/javascript,export default {};', shortCircuit: true };
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      context.parentURL?.startsWith('file:') &&
      !path.extname(specifier)
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const base = path.resolve(parentDir, specifier);
      for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
        const candidate = `${base}${ext}`;
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.tsx')) {
      const raw = fs
        .readFileSync(fileURLToPath(url), 'utf8')
        .replace(/\bimport\.meta\.env\.DEV\b/g, 'false');
      const transpiled = ts.transpileModule(raw, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      });
      return { format: 'module', shortCircuit: true, source: transpiled.outputText };
    }
    return nextLoad(url, context);
  },
});

const [
  { clampSpotlightDurationMs, computeSpotlightBoxFromRect, resolveSpotlightTargetSelector },
  { normalizeCropSelectionRect, rescaleCropSelectionRect },
] = await Promise.all([
  import('../src/OrdisUiSpotlight.tsx'),
  import('../src/OrdisRegionSnipModal.tsx'),
]);

function makeTinyWavBytes(): Uint8Array {
  const samples = new Float32Array(320);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = 0.35 * Math.sin((2 * Math.PI * 440 * i) / 16000);
  }
  return encodePcm16Wav(samples, 16000, 16000);
}

function makeBaseAssistantCtx(): AssistantContext {
  return {
    catalog: [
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
    rivenCatalog: null,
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

class MockNode {
  connections: MockNode[] = [];
  connect(target: MockNode): MockNode {
    this.connections.push(target);
    return target;
  }
  disconnect(): void {}
}

class MockGainNode extends MockNode {
  gain = {
    value: 1,
    cancelScheduledValues() {},
    setTargetAtTime() {},
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  };
}

class MockBiquadFilterNode extends MockNode {
  type: BiquadFilterType = 'lowpass';
  frequency = {
    value: 1000,
    setValueAtTime() {},
    exponentialRampToValueAtTime() {},
  };
  Q = { value: 1 };
  gain = { value: 0 };
}

class MockDelayNode extends MockNode {
  delayTime = { value: 0 };
}

class MockCompressorNode extends MockNode {
  threshold = { value: -14 };
  ratio = { value: 4 };
}

class MockWaveShaperNode extends MockNode {
  curve: Float32Array | null = null;
  oversample: OverSampleType = 'none';
}

class MockOscillatorNode extends MockNode {
  type: OscillatorType = 'sine';
  frequency = {
    value: 440,
    setValueAtTime() {},
    exponentialRampToValueAtTime() {},
  };
  start(): void {}
  stop(): void {}
}

class MockSourceNode extends MockNode {
  buffer: AudioBuffer | null = null;
  playbackRate = { value: 1 };
  detune = { value: 0 };
  onended: (() => void) | null = null;
  start(): void {
    setTimeout(() => this.onended?.(), 10);
  }
  stop(): void {}
}

class TrackingAudioContext {
  state: AudioContextState = 'running';
  currentTime = 0;
  sampleRate = 48000;
  destination = new MockNode();
  sources: MockSourceNode[] = [];
  waveShapers: MockWaveShaperNode[] = [];
  oscillators: MockOscillatorNode[] = [];
  resumeCalls = 0;
  hangResume = false;
  resolveResume: (() => void) | null = null;

  async resume(): Promise<void> {
    this.resumeCalls += 1;
    if (this.hangResume) {
      await new Promise<void>(resolve => {
        this.resolveResume = () => {
          this.state = 'running';
          resolve();
        };
      });
      return;
    }
    this.state = 'running';
  }
  async close(): Promise<void> {
    this.state = 'closed';
  }
  createGain() {
    return new MockGainNode() as unknown as GainNode;
  }
  createBiquadFilter() {
    return new MockBiquadFilterNode() as unknown as BiquadFilterNode;
  }
  createDelay() {
    return new MockDelayNode() as unknown as DelayNode;
  }
  createDynamicsCompressor() {
    return new MockCompressorNode() as unknown as DynamicsCompressorNode;
  }
  createWaveShaper() {
    const ws = new MockWaveShaperNode();
    this.waveShapers.push(ws);
    return ws as unknown as WaveShaperNode;
  }
  createOscillator() {
    const osc = new MockOscillatorNode();
    this.oscillators.push(osc);
    return osc as unknown as OscillatorNode;
  }
  createBufferSource() {
    const src = new MockSourceNode();
    this.sources.push(src);
    return src as unknown as AudioBufferSourceNode;
  }
  createBuffer(_ch: number, len: number) {
    return {
      getChannelData: () => new Float32Array(len),
    } as unknown as AudioBuffer;
  }
  createMediaStreamSource() {
    return new MockNode() as unknown as MediaStreamAudioSourceNode;
  }
  createScriptProcessor() {
    return Object.assign(new MockNode(), { onaudioprocess: null }) as unknown as ScriptProcessorNode;
  }
  async decodeAudioData(): Promise<AudioBuffer> {
    return {} as AudioBuffer;
  }
}

test('ORDIS-14: delegate_subtask wires purchase quotes, strips raw base64 screenshots, and uses fallback model dynamically', async () => {
  const usage = {
    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 10, text: 10, reasoning: 0 },
  };
  const hugeBase64 = 'A'.repeat(24_000);
  const subPrompts: string[] = [];
  let primaryGenerateCalls = 0;
  let fallbackGenerateCalls = 0;
  let fallbackStreamStep = 0;
  let fallbackGenStep = 0;

  const primaryModel = new MockLanguageModelV4({
    doStream: async () => {
      const err: Error & { statusCode?: number } = new Error('503 Service Unavailable');
      err.statusCode = 503;
      throw err;
    },
    doGenerate: async () => {
      primaryGenerateCalls += 1;
      return {
        content: [{ type: 'text', text: 'primary should not be called' }],
        finishReason: { unified: 'stop', raw: undefined },
        usage,
        warnings: [],
      };
    },
  });

  const fallbackModel = new MockLanguageModelV4({
    doStream: async () => {
      fallbackStreamStep += 1;
      if (fallbackStreamStep === 1) {
        return {
          stream: simulateReadableStream({
            chunks: [
              {
                type: 'tool-call',
                toolCallId: 'tc-del',
                toolName: 'delegate_subtask',
                input: JSON.stringify({
                  objective: 'Inspect screen and prepare missing purchases',
                }),
              },
              { type: 'finish', finishReason: { unified: 'tool-calls', raw: undefined }, usage },
            ],
          }),
        };
      }
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 't1' },
            { type: 'text-delta', id: 't1', delta: 'Delegated subtask succeeded on fallback.' },
            { type: 'text-end', id: 't1' },
            { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage },
          ],
        }),
      };
    },
    doGenerate: async opts => {
      fallbackGenerateCalls += 1;
      fallbackGenStep += 1;
      subPrompts.push(JSON.stringify(opts.prompt));
      if (fallbackGenStep === 1) {
        return {
          content: [
            {
              type: 'tool-call',
              toolCallId: 'sub-1',
              toolName: 'inspect_game_screen',
              input: JSON.stringify({ reason: 'check ui' }),
            },
            {
              type: 'tool-call',
              toolCallId: 'sub-2',
              toolName: 'prepare_missing_purchases',
              input: JSON.stringify({ itemQueries: ['Wisp Prime'], fetchLiveQuotes: false }),
            },
          ],
          finishReason: { unified: 'tool-calls', raw: undefined },
          usage,
          warnings: [],
        };
      }
      return {
        content: [{ type: 'text', text: 'Subtask complete.' }],
        finishReason: { unified: 'stop', raw: undefined },
        usage,
        warnings: [],
      };
    },
  });

  const config: AssistantConfig = {
    presetId: 'openai',
    protocol: 'openai_compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1',
    fallbackModelId: 'gpt-4.1-mini',
    requiresApiKey: true,
    agenticVisionConsent: true,
  };

  const res = await runAssistantTurnStream({
    config,
    hasSavedKey: false,
    lang: 'en',
    messages: [{ role: 'user', content: 'Delegate a deep check' }],
    ctx: makeBaseAssistantCtx(),
    hooks: {
      capabilities: {
        inspectGameScreen: async () => ({
          ok: true,
          dataUrl: `data:image/png;base64,${hugeBase64}`,
          mimeType: 'image/png',
          width: 1920,
          height: 1080,
          scopeMode: 'warframe_only',
          sourceCategory: 'warframe',
        }),
      },
    },
    modelOverride: primaryModel,
    fallbackModelOverride: fallbackModel,
    enableToolRouting: false,
  });

  assert.equal(res.text, 'Delegated subtask succeeded on fallback.');
  assert.equal(primaryGenerateCalls, 0);
  assert.equal(fallbackGenerateCalls, 2);
  const secondSubPrompt = subPrompts[1] ?? '';
  assert.equal(secondSubPrompt.includes('Purchase quote runtime adapter unavailable'), false);
  assert.equal(secondSubPrompt.includes(hugeBase64.slice(0, 500)), false);
  assert.ok(secondSubPrompt.includes('imageAttachmentOmittedInSubtask'));
});

test('ORDIS-39: parseOrdisVoicePrefs resolves provider-specific default baseUrl and model without leaking tts-1', () => {
  const openaiPrefs = parseOrdisVoicePrefs(
    JSON.stringify({ ttsProvider: 'openai_tts', ttsBaseUrl: '' }),
  );
  assert.equal(openaiPrefs.ttsBaseUrl, 'https://api.siliconflow.cn/v1');

  const geminiPrefs = parseOrdisVoicePrefs(
    JSON.stringify({ ttsProvider: 'gemini_tts', ttsModel: '' }),
  );
  assert.equal(geminiPrefs.ttsBaseUrl, GEMINI_API_DEFAULT_BASE_URL);
  assert.equal(geminiPrefs.ttsModel, GEMINI_TTS_DEFAULT_MODEL);
  const geminiSpec = buildTtsRequestSpec(geminiPrefs, 'Hello', true);
  assert.equal(geminiSpec.ok, true);
  if (geminiSpec.ok) {
    const body = JSON.parse(geminiSpec.body) as { model: string };
    assert.equal(body.model, GEMINI_TTS_DEFAULT_MODEL);
  }

  const sidecarPrefs = parseOrdisVoicePrefs(
    JSON.stringify({ ttsProvider: 'ordis_voice_local', ttsModel: '' }),
  );
  assert.equal(sidecarPrefs.ttsModel, 'cloned_enhance');
  const sidecarSpec = buildTtsRequestSpec(sidecarPrefs, 'Hello', false);
  assert.equal(sidecarSpec.ok, true);
  if (sidecarSpec.ok) {
    const body = JSON.parse(sidecarSpec.body) as { preset: string };
    assert.equal(body.preset, 'cloned_enhance');
  }

  const sherpaPrefs = parseOrdisVoicePrefs(
    JSON.stringify({ ttsProvider: 'sherpa_onnx_local', ttsModel: '' }),
  );
  assert.equal(sherpaPrefs.ttsModel, SHERPA_OFFLINE_TTS_DEFAULT_MODEL);
});

test('ORDIS-78: isLikelyOrdisSelfEcho honors companion wakePhrases for Daklo and DaFeiYu', () => {
  const recent = appendRecentTtsUtterance([], 'Checking your orbiter inventory now.', 1000);
  const dakloCheck = isLikelyOrdisSelfEcho({
    transcript: 'Hey Daklo check Wisp Prime price',
    recentUtterances: recent,
    activeSpeaking: true,
    systemOutputPeak: 0.4,
    nowMs: 1500,
    wakePhrases: resolveCompanionWakePhrases('daklo'),
  });
  assert.equal(dakloCheck.isEcho, false);
  assert.match(dakloCheck.novelCommandText.toLowerCase(), /check wisp prime price/);

  const dafeiyuCheck = isLikelyOrdisSelfEcho({
    transcript: '你好大肥鱼 查一下托里德价格',
    recentUtterances: appendRecentTtsUtterance([], '正在核对轨道器库存。', 1000),
    activeSpeaking: true,
    systemOutputPeak: 0.4,
    nowMs: 1500,
    wakePhrases: resolveCompanionWakePhrases('dafeiyu'),
  });
  assert.equal(dafeiyuCheck.isEcho, false);
  assert.ok(dafeiyuCheck.novelCommandText.includes('托里德'));
});

test('ORDIS-37, ORDIS-71, ORDIS-72, ORDIS-73, ORDIS-74, ORDIS-75: voice runtime concurrency, fallback, rate, base64, and cache isolation', async () => {
  const origAudioCtx = (globalThis as { AudioContext?: unknown }).AudioContext;
  const origFetch = globalThis.fetch;
  const wav = makeTinyWavBytes();

  const ctx = new TrackingAudioContext();
  (globalThis as { AudioContext?: unknown }).AudioContext = function MockCtor() {
    return ctx;
  };

  try {
    clearOrdisTtsCache();

    // ORDIS-71 + ORDIS-72: Gemini malformed base64 routes to local fallback without double-multiplying ttsRate
    const fallbackRates: number[] = [];
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          output_audio: { data: '!!!NOT_BASE64!!!' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const geminiPrefs = {
      ...defaultOrdisVoicePrefs(),
      ttsEnabled: true,
      ttsProvider: 'gemini_tts' as const,
      ttsBaseUrl: 'http://127.0.0.1:19999/v1beta',
      ttsRate: 1.4,
      ttsCloudFallbackLocal: true,
    };
    const sFallback = createOrdisSpeechStreamer({
      prefs: geminiPrefs,
      lang: 'en',
      localFallbackSynth: async (_text, rate) => {
        fallbackRates.push(rate);
        return wav;
      },
    });
    sFallback.push('Fallback rate test.');
    await sFallback.finish();
    assert.deepEqual(fallbackRates, [1.4]);
    const lastSrc = ctx.sources[ctx.sources.length - 1];
    assert.ok(lastSrc);
    assert.equal(lastSrc.playbackRate.value, 1);

    // ORDIS-72: URL-safe base64 from Gemini decodes cleanly without triggering fallback
    const urlSafeB64 = Buffer.from(wav)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    let fallbackCalledOnUrlSafe = false;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          output_audio: { data: urlSafeB64 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;
    const sUrlSafe = createOrdisSpeechStreamer({
      prefs: geminiPrefs,
      lang: 'en',
      localFallbackSynth: async () => {
        fallbackCalledOnUrlSafe = true;
        return wav;
      },
    });
    sUrlSafe.push('Url safe audio test.');
    await sUrlSafe.finish();
    assert.equal(fallbackCalledOnUrlSafe, false);

    // ORDIS-74: Non-Gemini LRU cache never leaks glitchVoice: true onto normal speech
    clearOrdisTtsCache();
    let fetchCount = 0;
    globalThis.fetch = (async () => {
      fetchCount += 1;
      return new Response(new Uint8Array(wav), { status: 200 });
    }) as typeof fetch;
    const fishPrefs = {
      ...defaultOrdisVoicePrefs(),
      ttsEnabled: true,
      ttsProvider: 'fish_speech_local' as const,
      ttsBaseUrl: 'http://127.0.0.1:8080',
    };
    const g1 = createOrdisSpeechStreamer({ prefs: fishPrefs, lang: 'en', mood: 'glitch' });
    g1.push('Repeat line test.');
    await g1.finish();

    const sourcesBeforeNormal = ctx.sources.length;
    const waveShapersBeforeNormal = ctx.waveShapers.length;
    const g2 = createOrdisSpeechStreamer({ prefs: fishPrefs, lang: 'en', mood: 'idle' });
    g2.push('Repeat line test.');
    await g2.finish();
    assert.equal(fetchCount, 1);
    const normalSrc = ctx.sources[sourcesBeforeNormal];
    assert.ok(normalSrc);
    assert.ok(normalSrc.detune.value >= 0);
    assert.equal(ctx.waveShapers.length, waveShapersBeforeNormal);

    // ORDIS-73: Barge-in during failing cloud TTS suppresses onError and resolves finish()
    clearOrdisTtsCache();
    let rejectFetch!: (err: Error) => void;
    globalThis.fetch = (() =>
      new Promise<Response>((_res, rej) => {
        rejectFetch = rej;
      })) as typeof fetch;
    const errorsAfterBargeIn: string[] = [];
    const sBarge = createOrdisSpeechStreamer({
      prefs: { ...geminiPrefs, ttsCloudFallbackLocal: false },
      lang: 'en',
      onError: err => errorsAfterBargeIn.push(err.message),
    });
    sBarge.push('Will be barged in.');
    const bargeFinish = sBarge.finish();
    await new Promise(r => setTimeout(r, 10));
    stopOrdisSpeech();
    rejectFetch(new Error('Upstream 502 Bad Gateway'));
    await bargeFinish;
    assert.equal(errorsAfterBargeIn.length, 0);

    // ORDIS-75: Deferred streamer cancel() resolves finish() promptly without hanging
    clearOrdisTtsCache();
    globalThis.fetch = (async () => new Response(new Uint8Array(wav), { status: 200 })) as typeof fetch;
    const sHold = createOrdisSpeechStreamer({ prefs: fishPrefs, lang: 'en' });
    sHold.push('Holding channel.');
    const sDeferred = createOrdisSpeechStreamer({
      prefs: fishPrefs,
      lang: 'en',
      bargeIn: false,
    });
    sDeferred.push('Queued message.');
    const deferredFinish = sDeferred.finish();
    sDeferred.cancel();
    const raceCancel = await Promise.race([
      deferredFinish.then(() => 'resolved'),
      new Promise<string>(r => setTimeout(() => r('hung'), 200)),
    ]);
    assert.equal(raceCancel, 'resolved');
    await sHold.finish();

    // ORDIS-37: Suspended AudioContext resume does not hang streamer.finish() or stick ducking
    clearOrdisTtsCache();
    ctx.state = 'suspended';
    ctx.hangResume = true;
    const sSuspended = createOrdisSpeechStreamer({ prefs: fishPrefs, lang: 'en' });
    sSuspended.push('Autonomous speech while suspended.');
    const suspendedOutcome = await Promise.race([
      sSuspended.finish().then(() => 'finished'),
      new Promise<string>(r => setTimeout(() => r('hung'), 1200)),
    ]);
    assert.equal(suspendedOutcome, 'finished');
    assert.equal(getOrdisSfxDuckFactor(), 1);
  } finally {
    stopOrdisSpeech();
    ctx.hangResume = false;
    ctx.resolveResume?.();
    if (origAudioCtx === undefined) {
      delete (globalThis as { AudioContext?: unknown }).AudioContext;
    } else {
      (globalThis as { AudioContext?: unknown }).AudioContext = origAudioCtx;
    }
    globalThis.fetch = origFetch;
  }
});

test('ORDIS-38: startOrdisVoiceCapture calls captureCtx.resume() when AudioContext starts suspended', async () => {
  const origWindow = (globalThis as { window?: unknown }).window;
  const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const captureCtx = new TrackingAudioContext();
  captureCtx.state = 'suspended';

  (globalThis as { window?: unknown }).window = {
    AudioContext: function MockCaptureCtx() {
      return captureCtx;
    },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => ({
          getTracks: () => [{ stop() {} }],
        }),
      },
    },
  });

  try {
    const handle = startOrdisVoiceCapture(
      { ...defaultOrdisVoicePrefs(), sttProvider: 'whisper_api' },
      'en',
      {
        onResult: () => {},
        onError: () => {},
        onEnd: () => {},
      },
    );
    await new Promise(r => setTimeout(r, 40));
    assert.ok(captureCtx.resumeCalls >= 1);
    handle.abort();
  } finally {
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = origWindow;
    }
    if (origNavigator) {
      Object.defineProperty(globalThis, 'navigator', origNavigator);
    } else {
      delete (globalThis as { navigator?: unknown }).navigator;
    }
  }
});

test('ORDIS-77: playOrdisSound drops stale sounds when AudioContext stays suspended instead of queueing a blast', async () => {
  const origWindow = (globalThis as { window?: unknown }).window;
  const ctx = new TrackingAudioContext();
  ctx.state = 'suspended';
  ctx.hangResume = true;
  (globalThis as { window?: unknown }).window = {
    AudioContext: function MockSfxCtx() {
      return ctx;
    },
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    const results = await Promise.all([
      playOrdisSound('alert'),
      playOrdisSound('alert'),
      playOrdisSound('alert'),
    ]);
    assert.deepEqual(results, [false, false, false]);
    assert.equal(ctx.oscillators.length, 0);
  } finally {
    ctx.hangResume = false;
    ctx.resolveResume?.();
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = origWindow;
    }
  }
});

test('ORDIS-47 & ORDIS-87: splitOrdisGlitchLine preserves full English reactions and brackets, and below-threshold trades accumulate dedupe', () => {
  const kinds: OrdisReactionKind[] = [
    'plat_spend',
    'endo_spend',
    'kuva_spend',
    'ducat_spend',
    'aya_exchange',
  ];
  for (const kind of kinds) {
    const quip = pickEconomyReactionQuip(kind, 'large', -150, true, {}, 0);
    const full = [quip.text, quip.glitchText ?? '', quip.afterGlitchText ?? ''].join('');
    assert.equal(full.includes('[') && !full.includes(']'), false);
    assert.ok(full.length > 0);
  }

  const longEn =
    'Operator, rolling that Riven forty times is statistically ambitious—[PURE GAMBLING]—and admirable.';
  const split = splitOrdisGlitchLine(longEn);
  assert.equal(split.glitchText, '[PURE GAMBLING]');
  assert.ok(split.afterGlitchText?.includes('admirable.'));

  const prefs = defaultOrdisReactionPreferences();
  const base: EconomySnapshotBaseline = {
    scope: 'default',
    platinum: 100,
    endo: 0,
    vitus: 0,
    steelEssence: 0,
    kuva: 0,
    ducats: 0,
    aya: 0,
  };
  const t1 = evaluateTradeFinishedReaction({
    baseline: base,
    trade: { direction: 'sale', platinum: 4 },
    prefs,
    nowMs: 10_000,
    en: true,
  });
  assert.equal(t1.reaction, null);
  assert.deepEqual(t1.pendingDedupe, {
    deltaPlatinum: 4,
    expiresAtMs: 10_000 + TRADE_DEDUPE_WINDOW_MS,
  });

  const t2 = evaluateTradeFinishedReaction({
    baseline: base,
    trade: { direction: 'sale', platinum: 100 },
    prefs,
    nowMs: 12_000,
    en: true,
    existingPendingDedupe: t1.pendingDedupe,
  });
  assert.ok(t2.reaction);
  assert.equal(t2.pendingDedupe?.deltaPlatinum, 104);

  const reconciled = reconcileEconomySnapshot({
    prevBaseline: base,
    nextBaseline: { ...base, platinum: 204 },
    pendingDedupe: t2.pendingDedupe,
    activeCombo: null,
    prefs,
    nowMs: 14_000,
    en: true,
  });
  assert.equal(reconciled.reaction, null);
});

test('ORDIS-48, ORDIS-49, ORDIS-85, ORDIS-86: multi-monitor perch/fling geometry, NaN fling bounds, and HiDPI perched walk', () => {
  const verticalMonitors: ScreenMonitorWorkArea[] = [
    { x: 0, y: -1080, width: 1920, height: 1080, scaleFactor: 1, primary: false },
    { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: true },
    { x: 0, y: 1080, width: 1920, height: 1080, scaleFactor: 1, primary: false },
  ];
  const upperWin = {
    hwnd: 1,
    x: 200,
    y: -600,
    width: 1000,
    height: 500,
    isForeground: true,
    category: 'browser',
  };
  const upperPerch = findWindowPerchTarget(400, -700, 104, [upperWin], 56, verticalMonitors);
  assert.ok(upperPerch);
  assert.equal(upperPerch.y, -704);

  const lowerMaxWin = {
    hwnd: 2,
    x: 0,
    y: 1080,
    width: 1920,
    height: 1080,
    isForeground: true,
    category: 'browser',
  };
  const lowerPerch = findWindowPerchTarget(400, 976, 104, [lowerMaxWin], 56, verticalMonitors);
  assert.equal(lowerPerch, null);

  const dualMonitors: ScreenMonitorWorkArea[] = [
    { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: true },
    { x: 1920, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: false },
  ];
  const seamBounds = computeDesktopFlingBounds(dualMonitors, 1920, 500, 104);
  assert.ok(seamBounds);
  assert.equal(seamBounds.bounds.minX, 1928);

  const taskbarBounds = computeDesktopFlingBounds(dualMonitors, 2500, 1050, 104);
  assert.ok(taskbarBounds);
  assert.equal(taskbarBounds.bounds.minX, 1928);

  const nanCap = createOrdisFlingState(100, 100, 50_000, 0, Number.NaN);
  assert.ok(Math.abs(nanCap.vx) <= 45);

  let fling = createOrdisFlingState(100, 100, 20, 0);
  for (let i = 0; i < 600 && fling.active; i += 1) {
    fling = stepOrdisFling(
      fling,
      { minX: 0, maxX: 1000, minY: 0, maxY: 1000 },
      16,
      { stopSpeed: Number.NaN },
    ).state;
  }
  assert.equal(fling.active, false);

  const hidpiStep = stepPerchedTitlebarWalk({
    currentOffsetX: 1700,
    targetOffsetX: 1800,
    nextPauseUntilMs: 0,
    windowWidth: 1920,
    petSize: 208,
    nowMs: 10_000,
    dtSec: 0.5,
    seed: 1,
    scaleFactor: 2,
  });
  const maxSafeOffset = 1920 - 208 - PERCHED_TITLEBAR_CAPTION_CLEARANCE * 2;
  assert.ok(hidpiStep.offsetX <= maxSafeOffset);
});

test('ORDIS-50: Chinese trade whisper parses 白金 offers and 2-char Chinese mod names', () => {
  const rows = [
    {
      slug: 'mesa_prime_set',
      sellMin: 130,
      i18n: { en: { name: 'Mesa Prime Set' }, 'zh-hans': { name: 'Mesa Prime 一套' } },
    },
    {
      slug: 'blind_rage',
      sellMin: 30,
      i18n: { en: { name: 'Blind Rage' }, 'zh-hans': { name: '盲怒' } },
    },
  ];
  const platRes = evaluateTradeWhisperAdvice({
    player: 'TennoA',
    rawText: '想买 Mesa Prime Set 95白金，现在在吗？',
    marketRows: rows,
    en: false,
  });
  assert.equal(platRes.offeredPlat, 95);
  assert.equal(platRes.verdict, 'lowball_counter');

  const modRes = evaluateTradeWhisperAdvice({
    player: 'TennoB',
    rawText: '收 盲怒 25白金',
    marketRows: rows,
    en: false,
  });
  assert.equal(modRes.matchedSlug, 'blind_rage');
  assert.equal(modRes.offeredPlat, 25);
});

test('ORDIS-51 & ORDIS-83: 4K Region Snip respects Rust MAX_WINDOW_PHYS_SIZE (8192) centered and menu frame avoids clipping', () => {
  assert.equal(ORDIS_FLOAT_MAX_WINDOW_PHYS_SIZE, 8192);
  const rustFloat = readFileSync(new URL('../src-tauri/src/ordis_float.rs', import.meta.url), 'utf8');
  assert.match(rustFloat, /const MAX_WINDOW_PHYS_SIZE:\s*u32\s*=\s*8192;/);

  const fourK: ScreenMonitorWorkArea[] = [
    { x: 0, y: 0, width: 3840, height: 2160, scaleFactor: 1, primary: true },
  ];
  const snipFrame = computeOrdisFloatWindowFrame({
    petX: 3500,
    petY: 1900,
    monitors: fourK,
    petSize: 104,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    hasQuickAsk: false,
    hasRegionSnip: true,
    dragging: false,
  });
  const expectedFourKW = Math.round(3840 * 0.88);
  assert.equal(snipFrame.windowPhysW, expectedFourKW);
  assert.equal(snipFrame.windowX, Math.round((3840 - expectedFourKW) / 2));

  const tenK: ScreenMonitorWorkArea[] = [
    { x: 0, y: 0, width: 10000, height: 4000, scaleFactor: 1, primary: true },
  ];
  const clampedSnip = computeOrdisFloatWindowFrame({
    petX: 5000,
    petY: 2000,
    monitors: tenK,
    petSize: 104,
    showHoverChip: false,
    hasBubble: false,
    hasReaction: false,
    hasMenu: false,
    hasQuickAsk: false,
    hasRegionSnip: true,
    dragging: false,
  });
  assert.equal(clampedSnip.windowPhysW, ORDIS_FLOAT_MAX_WINDOW_PHYS_SIZE);
  assert.equal(clampedSnip.windowX, Math.round((10000 - ORDIS_FLOAT_MAX_WINDOW_PHYS_SIZE) / 2));

  const fhd: ScreenMonitorWorkArea[] = [
    { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1, primary: true },
  ];
  const menuWithBubble = computeOrdisFloatWindowFrame({
    petX: 1700,
    petY: 420,
    monitors: fhd,
    petSize: 104,
    showHoverChip: false,
    hasBubble: true,
    hasReaction: false,
    hasMenu: true,
    hasQuickAsk: false,
    dragging: false,
  });
  assert.ok(menuWithBubble.windowLogicalH - menuWithBubble.menuLocalPos.y >= 472);
});

test('ORDIS-52, ORDIS-84, ORDIS-92, ORDIS-93: spotlight selectors/bounds/duration, gameplay tracker sleep reset, DaFeiYu poke, and crop rescale', () => {
  assert.ok(resolveSpotlightTargetSelector({ targetSelector: "[data-page='foundry']" }).includes("[data-page='foundry']"));
  assert.ok(resolveSpotlightTargetSelector({ targetSelector: '[data-page=foundry]' }).includes('[data-page=foundry]'));
  assert.equal(
    computeSpotlightBoxFromRect({ left: 10, top: 800, right: 110, bottom: 840, width: 100, height: 40 }, 1280, 720),
    null,
  );
  assert.equal(
    computeSpotlightBoxFromRect({ left: 10, top: 10, right: 10, bottom: 50, width: 0, height: 40 }, 1280, 720),
    null,
  );
  assert.equal(clampSpotlightDurationMs(Number.NaN), 6500);
  assert.equal(clampSpotlightDurationMs(1e12), 60_000);
  assert.equal(clampSpotlightDurationMs(100), 800);

  // ORDIS-84: Sleep >= 20m resets even when waking with isPlaying=true; pause bounds by refLast
  const t0 = 1_700_000_000_000;
  let tracker = createGameplaySessionTracker();
  tracker = updateGameplaySessionTracker(tracker, { gameRunning: true, missionPhase: 'in_mission', nowMs: t0 });
  tracker = updateGameplaySessionTracker(tracker, { gameRunning: true, missionPhase: 'in_mission', nowMs: t0 + 10 * 60_000 });
  assert.equal(computeGameplaySessionMinutes(tracker, t0 + 10 * 60_000), 10);
  tracker = updateGameplaySessionTracker(tracker, {
    gameRunning: true,
    missionPhase: 'in_mission',
    nowMs: t0 + 10 * 60_000 + GAMEPLAY_SESSION_RESET_GAP_MS + 60_000,
  });
  assert.equal(
    computeGameplaySessionMinutes(tracker, t0 + 10 * 60_000 + GAMEPLAY_SESSION_RESET_GAP_MS + 60_000),
    0,
  );

  let tracker2 = createGameplaySessionTracker();
  tracker2 = updateGameplaySessionTracker(tracker2, { gameRunning: true, missionPhase: 'in_mission', nowMs: t0 });
  tracker2 = updateGameplaySessionTracker(tracker2, { gameRunning: true, missionPhase: 'in_mission', nowMs: t0 + 5 * 60_000 });
  tracker2 = updateGameplaySessionTracker(tracker2, { gameRunning: false, missionPhase: 'orbiter', nowMs: t0 + 20 * 60_000 });
  assert.equal(computeGameplaySessionMinutes(tracker2, t0 + 20 * 60_000), 5);

  // ORDIS-92: DaFeiYu Level-3 poke produces idle_glitch + happy
  const dfyPoke = resolvePokeReaction(3, 'dafeiyu');
  assert.equal(dfyPoke.behavior, 'idle_glitch');
  assert.equal(dfyPoke.moodOverride, 'happy');

  // ORDIS-93: rescaleCropSelectionRect maps natural bounds onto resized CSS bounds
  const initialCrop = normalizeCropSelectionRect(
    { x: 100, y: 50 },
    { x: 300, y: 150 },
    { width: 400, height: 200, naturalWidth: 1600, naturalHeight: 800 },
  );
  const rescaled = rescaleCropSelectionRect(initialCrop, {
    width: 800,
    height: 400,
    naturalWidth: 1600,
    naturalHeight: 800,
  });
  assert.ok(rescaled);
  assert.equal(rescaled.x, 200);
  assert.equal(rescaled.y, 100);
  assert.equal(rescaled.width, 400);
  assert.equal(rescaled.height, 200);
  assert.equal(rescaled.naturalWidth, initialCrop.naturalWidth);
});

test('Structural regression checks for Drawer, Companion, Director, VoiceSettings, Prefs, and Overlay Wave 4 fixes', () => {
  const drawer = readFileSync(new URL('../src/AssistantDrawer.tsx', import.meta.url), 'utf8');
  assert.match(drawer, /if \(!open\)[\s\S]{0,400}voiceCaptureRef\.current\.abort\(\)/);
  assert.match(drawer, /clearActiveHandoffSubscription\(\);[\s\S]{0,120}abortRef\.current\?\.abort\(\)/);
  assert.match(drawer, /hasErrorDetail = snap\.status === 'error'/);
  assert.match(drawer, /aiDisabledCopy\.kind === 'missingKey'/);
  assert.match(drawer, /rollingSummary: nextRollingSummary/);

  const riveAvatar = readFileSync(new URL('../src/OrdisRiveAvatar.tsx', import.meta.url), 'utf8');
  assert.match(riveAvatar, /lastTapRef/);
  assert.equal(riveAvatar.includes('e.detail < 2'), false);

  const director = readFileSync(new URL('../src/ordis/useOrdisAutonomousDirector.ts', import.meta.url), 'utf8');
  assert.match(director, /w\.category === 'warframe' \|\| w\.category === 'game'/);
  assert.match(director, /proactiveEvalInFlightRef/);
  assert.match(director, /resetDirectorOverrides\(\)/);
  assert.match(director, /setSmugActive\(false\);\s*setComfortActive\(false\);/);

  const bubbleOverlay = readFileSync(new URL('../src/ordis/OrdisBubbleOverlay.tsx', import.meta.url), 'utf8');
  assert.match(bubbleOverlay, /onOpenPrompt=/);
  assert.match(bubbleOverlay, /ordisFoundryThumb[\s\S]{0,900}ordisFoundryFanOverflow/);

  const voiceSettings = readFileSync(new URL('../src/OrdisVoiceSettings.tsx', import.meta.url), 'utf8');
  assert.match(voiceSettings, /const previousShortcut = pttShortcut;[\s\S]{0,600}setPttShortcut\(previousShortcut\)/);

  const reactionSettings = readFileSync(new URL('../src/OrdisReactionSettings.tsx', import.meta.url), 'utf8');
  assert.match(reactionSettings, /petSize:\s*latest\.petSize/);

  const quickChat = readFileSync(new URL('../src/ordis/useOrdisQuickChat.ts', import.meta.url), 'utf8');
  assert.match(quickChat, /phrases:\s*resolveCompanionWakePhrases\(ordisAppearance\)/);
  assert.match(quickChat, /!quickAskOpenRef\.current[\s\S]{0,120}setQuickAskOpen\(true\)/);

  const mainRs = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
  assert.match(mainRs, /https:\/\/github\.com\/k2-fsa\/sherpa-onnx\/releases/);

  const floatSync = readFileSync(new URL('../src/ordis/useOrdisFloatSync.ts', import.meta.url), 'utf8');
  assert.match(
    floatSync,
    /listen\('ordis-reset-position'[\s\S]{0,260}ordis_float_set_perched_target',\s*\{\s*hwnd:\s*null\s*\}/,
  );
  assert.match(
    director,
    /const startVoidPortalBlink = useCallback\([\s\S]{0,420}ordis_float_set_perched_target',\s*\{\s*hwnd:\s*null\s*\}/,
  );
});
