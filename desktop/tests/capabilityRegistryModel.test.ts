import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  APP_ACTION_PROPOSAL_KINDS,
  APP_OPEN_ITEM_DETAIL_EVENT,
  buildAppActionProposalPlan,
  classifyAppProposalRisk,
  resolveProposalTargetId,
} from '../src/assistant/appCapabilitiesModel.ts';
import { createAppCapabilitiesHooks } from '../src/assistant/appHooksRuntime.ts';
import {
  DEFAULT_CAPABILITY_REGISTRY,
  createDefaultCapabilityRegistry,
} from '../src/assistant/capabilities/index.ts';
import {
  CapabilityRegistry,
  compileRegistryToToolMap,
  createCapabilityRegistry,
} from '../src/assistant/capabilityRegistryModel.ts';
import { buildPromptSections, buildStaticPromptCore } from '../src/assistant/promptModel.ts';
import {
  COHESIVE_TOOL_NAMES,
  COHESIVE_TOOL_SCHEMAS,
  dispatchCohesiveTool,
  formatToolCallSummary,
} from '../src/assistant/toolSchemas.ts';
import { buildCohesiveSdkTools } from '../src/assistantClient.ts';
import type { AssistantToolRunRecord } from '../src/assistantConfigModel.ts';
import type { AssistantContext } from '../src/assistantModel.ts';
import {
  ORDIS_IDLE_PREFS_EVENT,
  ORDIS_IDLE_PREFS_KEY,
} from '../src/ordisIdleChatterModel.ts';
import {
  ORDIS_REACTION_PREFS_EVENT,
  ORDIS_REACTION_PREFS_KEY,
} from '../src/ordisReactionModel.ts';
import {
  ORDIS_VOICE_PREFS_EVENT,
  ORDIS_VOICE_PREFS_KEY,
} from '../src/ordisVoiceModel.ts';
import { appearanceKey, languageKey, zoomKey } from '../src/settingsModel.ts';
import { themeKey } from '../src/themeModel.ts';

const CJK_OR_FULLWIDTH_RE = /[\u3400-\u9FFF\u3000-\u303F\uFF00-\uFFEF]/;

function withMockWindowAndStorage<T>(
  fn: (env: {
    store: Map<string, string>;
    events: Array<{ type: string; detail?: unknown }>;
    setHandleItemDetail: (handled: boolean) => void;
  }) => Promise<T> | T,
): Promise<T> {
  const store = new Map<string, string>();
  const events: Array<{ type: string; detail?: unknown }> = [];
  let handleItemDetail = true;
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

  const mockWindow = {
    dispatchEvent(ev: Event) {
      const detail = (ev as CustomEvent).detail;
      events.push({ type: ev.type, ...(detail !== undefined ? { detail } : {}) });
      if (ev.type === APP_OPEN_ITEM_DETAIL_EVENT && handleItemDetail) {
        return false;
      }
      return true;
    },
  } as unknown as Window;

  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  const prevWindow = (globalThis as { window?: Window }).window;

  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });

  return Promise.resolve()
    .then(() =>
      fn({
        store,
        events,
        setHandleItemDetail: (handled: boolean) => {
          handleItemDetail = handled;
        },
      }),
    )
    .finally(() => {
      if (prevStorage === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        Object.defineProperty(globalThis, 'localStorage', {
          value: prevStorage,
          configurable: true,
          writable: true,
        });
      }
      if (prevWindow === undefined) {
        delete (globalThis as { window?: Window }).window;
      } else {
        Object.defineProperty(globalThis, 'window', {
          value: prevWindow,
          configurable: true,
          writable: true,
        });
      }
    });
}

test('1-descriptor extensibility: registering demo_future_feature automatically wires SDK tools, prompt catalog, call summaries, MCP manifest, and fail-fast duplicate checks', async () => {
  const registry = createDefaultCapabilityRegistry();
  const baseCount = registry.size;
  assert.ok(baseCount >= 19, `Expected >= 19 built-in capabilities, got ${baseCount}`);

  // Single Source of Truth: toolSchemas derives names & schemas directly from registry
  const registryAlwaysOnNames = DEFAULT_CAPABILITY_REGISTRY.list({ includeOnDemand: false }).map(
    d => d.toolName,
  );
  assert.deepEqual([...COHESIVE_TOOL_NAMES], registryAlwaysOnNames);
  assert.deepEqual(Object.keys(COHESIVE_TOOL_SCHEMAS), registryAlwaysOnNames);

  registry.register({
    id: 'demo.future_feature',
    toolName: 'demo_future_feature',
    domain: 'data',
    safetyTier: 'read',
    description: 'Inspect synthetic future Kuva Lich valence fusion calculator.',
    promptSummaryEn: 'Calculate synthetic Kuva Lich valence fusion bonus.',
    promptSummaryZh: '计算合成赤毒玄骸融合属性加成。',
    inputSchema: z.object({
      weapon: z.string().min(1).describe('Kuva/Tenet weapon name.'),
      currentBonus: z.number().min(25).max(60).describe('Current elemental bonus percentage.'),
    }),
    formatCallSummary: (args, en) => {
      const weapon = typeof args.weapon === 'string' && args.weapon.trim() ? args.weapon.trim() : 'weapon';
      return en ? `Calculating valence fusion: ${weapon}` : `计算融合加成：${weapon}`;
    },
    execute: async (_ctx, rawArgs) => {
      const args = rawArgs as { weapon: string; currentBonus: number };
      const fused = Math.min(60, Number((args.currentBonus * 1.1).toFixed(1)));
      return {
        fullResult: {
          ok: true,
          tool: 'demo_future_feature',
          data: { weapon: args.weapon, nextBonus: fused } as never,
        },
      };
    },
  });

  assert.equal(registry.size, baseCount + 1);

  const toolRuns: AssistantToolRunRecord[] = [];
  const stepTraces: Parameters<typeof buildCohesiveSdkTools>[0]['stepTraces'] = [];
  const sdkTools = buildCohesiveSdkTools({
    ctx: { catalog: [] } as AssistantContext,
    lang: 'en',
    registry,
    toolRuns,
    stepTraces,
  });
  assert.ok('demo_future_feature' in sdkTools);
  const demoTool = sdkTools.demo_future_feature as unknown as {
    execute: (args: Record<string, unknown>, opts: unknown) => Promise<Record<string, unknown>>;
  };
  const execOutput = await demoTool.execute({ weapon: 'Kuva Bramma', currentBonus: 42 }, {});
  assert.equal(execOutput.ok, true);
  assert.equal(toolRuns.length, 1);
  assert.equal(toolRuns[0].tool, 'demo_future_feature');
  assert.equal(stepTraces[0].summary, 'Calculating valence fusion: Kuva Bramma');

  const pureMap = compileRegistryToToolMap({
    registry,
    toolFactory: def => def,
    executeDescriptor: async (desc, args) => desc.toolName + ':' + JSON.stringify(args),
  });
  assert.ok('demo_future_feature' in pureMap);

  const enPrompt = buildPromptSections({ lang: 'en', registry });
  const zhPrompt = buildPromptSections({ lang: 'zh', registry });
  assert.ok(enPrompt.staticPrefix.includes('demo_future_feature'));
  assert.ok(zhPrompt.staticPrefix.includes('demo_future_feature'));

  assert.equal(
    formatToolCallSummary('demo_future_feature', { weapon: 'Kuva Nukor' }, true, registry),
    'Calculating valence fusion: Kuva Nukor',
  );
  assert.equal(
    formatToolCallSummary('demo_future_feature', { weapon: '赤毒努寇微波枪' }, false, registry),
    '计算融合加成：赤毒努寇微波枪',
  );

  const manifest = registry.exportMcpToolManifest();
  const entry = manifest.find(item => item.name === 'demo_future_feature');
  assert.ok(entry);
  assert.equal(entry.annotations.readOnlyHint, true);
  assert.equal(entry.inputSchema.type, 'object');

  assert.throws(
    () =>
      registry.register({
        id: 'demo.future_feature',
        toolName: 'another_unique_name',
        domain: 'data',
        safetyTier: 'read',
        description: 'dup id',
        promptSummaryEn: 'dup',
        promptSummaryZh: '重复',
        inputSchema: z.object({}),
        formatCallSummary: () => 'dup',
      }),
    /Duplicate capability id/,
  );

  assert.throws(
    () =>
      registry.register({
        id: 'demo.another_unique_id',
        toolName: 'demo_future_feature',
        domain: 'data',
        safetyTier: 'read',
        description: 'dup toolName',
        promptSummaryEn: 'dup',
        promptSummaryZh: '重复',
        inputSchema: z.object({}),
        formatCallSummary: () => 'dup',
      }),
    /Duplicate capability toolName/,
  );

  const isolated: CapabilityRegistry = createCapabilityRegistry();
  assert.equal(isolated.size, 0);
  assert.equal(isolated.compilePromptCatalog('en'), '');
});

test('ZERO Chinese or full-width CJK leakage in English mode across ALL registered tools, prompt catalogs, and Tier-2 proposal kinds', () => {
  const allDescriptors = DEFAULT_CAPABILITY_REGISTRY.list({ includeOnDemand: true });
  assert.ok(allDescriptors.length >= 19, `Expected >= 19 registered capabilities, got ${allDescriptors.length}`);

  const enCatalogAll = DEFAULT_CAPABILITY_REGISTRY.compilePromptCatalog('en', {
    includeOnDemand: true,
  });
  assert.equal(CJK_OR_FULLWIDTH_RE.test(enCatalogAll), false);
  const enStaticCore = buildStaticPromptCore('en', 'ordis', 'classic');
  assert.equal(CJK_OR_FULLWIDTH_RE.test(enStaticCore), false);

  const sampleArgsByTool: Record<string, Record<string, unknown>[]> = {
    search_catalog: [{}, { queries: ['Wisp Prime'] }],
    query_account: [
      { section: 'balances' },
      { section: 'stock', queries: ['Torid'] },
      { section: 'foundry' },
      { section: 'vendors' },
      { section: 'rivens' },
      { section: 'shards' },
      { section: 'mods' },
      { section: 'ledger' },
      { section: 'inventory_changes' },
      { section: 'trade_inbox' },
      { section: 'routine' },
    ],
    query_world: [{ section: 'daily_brief' }, { section: 'resurgence' }, { section: 'baro' }],
    plan_farming_and_mastery: [
      { goalType: 'farming_route' },
      { goalType: 'mastery_rank' },
      { goalType: 'open_world_mining' },
      { goalType: 'mods_endo' },
    ],
    plan_relics_and_economy: [
      { analysisType: 'aya_exchange' },
      { analysisType: 'relic_advisor' },
      { analysisType: 'relic_target', targetQuery: 'Wisp Prime Blueprint' },
      { analysisType: 'baro_value' },
      { analysisType: 'inventory_value' },
    ],
    market_read: [
      { kind: 'book', query: 'Rubico Prime Set' },
      { kind: 'my_orders', checkUndercuts: true },
      { kind: 'riven_search', weapon: 'Torid' },
      { kind: 'my_auctions' },
      { kind: 'market_analytics' },
      { kind: 'riven_comps', weapon: 'Torid' },
    ],
    propose_market_orders: [{ operations: [{ kind: 'create' }] }],
    manage_todos: [
      { action: 'list' },
      { action: 'add', title: 'Eidolon 5x3' },
      { action: 'complete' },
    ],
    app_control: [
      { kind: 'favorite', queries: ['Wisp Prime'] },
      { kind: 'navigate', page: 'market' },
      { kind: 'set_market_status', status: 'ingame' },
      { kind: 'sync_inventory' },
      { kind: 'window_control', target: 'todo_hud' },
      { kind: 'routine_check' },
      { kind: 'system_status' },
      { kind: 'switch_account' },
      { kind: 'update_app_preference', theme: 'midnight' },
      { kind: 'check_app_update' },
      { kind: 'open_item_detail', query: 'Wisp Prime' },
    ],
    resolve_wiki: [{}, { query: 'Torid' }],
    web_search: [{}, { query: 'Torid Incarnon build' }],
    propose_build_loadout: [{}, { equipmentQuery: 'Torid' }],
    prepare_missing_purchases: [{ items: [{ name: 'Galvanized Chamber' }] }],
    manage_loadouts: [
      { action: 'list', query: 'Torid' },
      { action: 'compare', loadoutIds: ['a', 'b'] },
      { action: 'save', title: 'Steel Path' },
      { action: 'rename', title: 'New Name' },
      { action: 'delete' },
    ],
    manage_arbitrations: [
      { action: 'status' },
      { action: 'history' },
      { action: 'run_detail' },
      { action: 'save_node_note' },
      { action: 'open_live' },
      { action: 'propose_delete_run' },
    ],
    manage_alerts_and_snipers: [
      { domain: 'world_subscriptions', action: 'list' },
      { domain: 'riven_sniper', action: 'propose_update' },
      { domain: 'overlay_prefs', action: 'test_notification' },
    ],
    propose_app_actions: [{ operations: [{ kind: 'export_data' }] }],
    manage_memory: [
      { action: 'list', query: 'Torid' },
      { action: 'remember' },
      { action: 'forget' },
    ],
    manage_goals: [
      { action: 'list' },
      { action: 'create', title: 'Wisp Prime Set <= 70p', goalType: 'price_watch' },
      { action: 'complete', id: 'goal-1' },
      { action: 'pause', id: 'goal-1' },
      { action: 'delete', id: 'goal-1' },
    ],
    search_past_sessions: [
      { query: 'Torid crit build' },
      { query: 'Axi relic radshare', limit: 4 },
    ],
    compare_riven_rolls: [{}, { weapon: 'Torid' }],
    ordis_perform: [
      { mood: 'happy', action: 'spin_joy' },
      { sequence: [{ mood: 'curious' }, { action: 'prop_juggle' }] },
    ],
  };

  for (const desc of allDescriptors) {
    const samples = sampleArgsByTool[desc.toolName] ?? [{}];
    for (const args of samples) {
      const enSummary = formatToolCallSummary(desc.toolName, args, true);
      assert.equal(
        CJK_OR_FULLWIDTH_RE.test(enSummary),
        false,
        `Tool ${desc.toolName} leaked CJK/fullwidth in EN summary: "${enSummary}"`,
      );
    }
  }

  for (const kind of APP_ACTION_PROPOSAL_KINDS) {
    const built = buildAppActionProposalPlan({
      operations: [{ kind, targetId: 'target-123', payload: { enabled: true } }],
      accountScope: 'legacy-unassigned',
      en: true,
    });
    assert.equal(built.ok, true);
    if (built.ok) {
      assert.equal(built.plan.accountScope, 'legacy-unassigned');
      const joined = [
        built.plan.title,
        built.plan.summaryEn,
        built.plan.operations[0].label,
        built.plan.operations[0].summary,
        ...built.plan.operations[0].warnings,
      ].join(' | ');
      assert.equal(CJK_OR_FULLWIDTH_RE.test(joined), false);
    }
  }
});

test('Tier-1 software control hooks: preference hygiene, non-destructive updater peek, honest errors, and catalog-validated open_item_detail', async () => {
  // Removed unimplemented no-op apply_view_filter must be rejected by schema
  assert.equal(
    COHESIVE_TOOL_SCHEMAS.app_control.safeParse({ kind: 'apply_view_filter', page: 'inventory' })
      .success,
    false,
  );

  await withMockWindowAndStorage(async ({ store, events, setHandleItemDetail }) => {
    const invoked: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    const navigated: Array<{ page: string; view?: string }> = [];
    let failPeek = false;

    const capHooks = createAppCapabilitiesHooks({
      accountScope: 'legacy-unassigned',
      forceNative: true,
      invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
        invoked.push({ cmd, args });
        if (cmd === 'app_preferences') {
          return {
            warnOnClose: true,
            closeAction: 'ask',
            launchOnSecondary: false,
            recordStats: true,
            statsTabEnabled: true,
            rememberMarketStatus: false,
            fullInventoryExperienceEnabled: false,
            takeRankIntoAccount: true,
          } as T;
        }
        if (cmd === 'app_set_preferences') {
          return (args?.preferences ?? {}) as T;
        }
        if (cmd === 'update_configuration') {
          return { configured: true, version: '0.1.20', portable: false } as T;
        }
        if (cmd === 'incremental_peek_status') {
          if (failPeek) throw new Error('Updater service busy');
          return { hasPending: true, downloaded: true, version: '0.1.21', busy: false } as T;
        }
        if (cmd === 'incremental_check') {
          throw new Error('check_app_update must NEVER call destructive incremental_check');
        }
        if (cmd === 'update_network_check') {
          return { reachable: true } as T;
        }
        return {} as T;
      },
    });

    const ctx = {
      catalog: [
        {
          id: '/Lotus/Powersuits/Wisp/WispPrime',
          name: 'Wisp Prime',
          zh: 'Wisp Prime',
          category: 'Warframes',
        },
      ],
      defaultLang: 'en' as const,
    } as AssistantContext;

    const hooks = {
      capabilities: capHooks,
      navigateApp: (target: { page: string; view?: string }) => {
        navigated.push(target);
      },
    };

    // 1. Valid update_app_preference (normalizes out-of-range voice prefs, accepts safe appPrefs)
    const prefRes = await dispatchCohesiveTool(
      ctx,
      'app_control',
      {
        kind: 'update_app_preference',
        theme: 'midnight',
        accent: 'mint',
        language: 'en',
        reducedMotion: true,
        uiZoom: 123,
        perfMonitor: true,
        ordisVoice: { ttsEnabled: true, ttsRate: 99, ttsVolume: 5 },
        ordisReactions: { enabled: false },
        ordisIdleChatter: { frequency: 'chatty', autonomousMotion: false },
        ordisChoreography: { persona: 'concise' },
        appPrefs: { statsTabEnabled: false },
        lang: 'en',
      },
      hooks,
    );
    assert.equal(prefRes.result.ok, true);
    assert.ok(store.get(themeKey)?.includes('"midnight"'));
    assert.deepEqual(JSON.parse(store.get(appearanceKey)!), {
      accent: 'mint',
      reducedMotion: true,
    });
    assert.equal(store.get(zoomKey), '120');
    assert.equal(store.get(languageKey), 'en');
    assert.equal(store.get('tennoledger.perfMonitor.enabled'), '1');
    const savedVoice = JSON.parse(store.get(ORDIS_VOICE_PREFS_KEY)!);
    assert.equal(savedVoice.ttsEnabled, true);
    assert.ok(savedVoice.ttsRate <= 2, 'ttsRate must be clamped by parseOrdisVoicePrefs');
    assert.ok(savedVoice.ttsVolume <= 1, 'ttsVolume must be clamped by parseOrdisVoicePrefs');
    assert.equal(JSON.parse(store.get(ORDIS_REACTION_PREFS_KEY)!).enabled, false);
    assert.equal(JSON.parse(store.get(ORDIS_IDLE_PREFS_KEY)!).frequency, 'chatty');
    assert.ok(events.some(e => e.type === themeKey));
    assert.ok(events.some(e => e.type === appearanceKey));
    assert.ok(events.some(e => e.type === ORDIS_VOICE_PREFS_EVENT));
    assert.ok(events.some(e => e.type === ORDIS_REACTION_PREFS_EVENT));
    assert.ok(events.some(e => e.type === ORDIS_IDLE_PREFS_EVENT));
    assert.ok(invoked.some(c => c.cmd === 'app_set_preferences'));

    // Reject single-char fuzzy theme "a" and disallowed appPrefs key recordStats
    const badThemeRes = await dispatchCohesiveTool(
      ctx,
      'app_control',
      { kind: 'update_app_preference', theme: 'a', lang: 'en' },
      hooks,
    );
    assert.equal(badThemeRes.result.ok, false);

    const badAppPrefRes = await dispatchCohesiveTool(
      ctx,
      'app_control',
      { kind: 'update_app_preference', appPrefs: { recordStats: false }, lang: 'en' },
      hooks,
    );
    assert.equal(badAppPrefRes.result.ok, false);

    // Reject invalid accent directly at hook boundary
    await assert.rejects(
      () => capHooks.updateAppPreference!({ accent: 'neon' as never }),
      /Invalid accent/,
    );

    // 2. check_app_update uses non-destructive incremental_peek_status and surfaces errors honestly
    const updRes = await dispatchCohesiveTool(
      ctx,
      'app_control',
      { kind: 'check_app_update', includeNetworkCheck: true, lang: 'en' },
      hooks,
    );
    assert.equal(updRes.result.ok, true);
    assert.ok(invoked.some(c => c.cmd === 'incremental_peek_status'));
    assert.equal(invoked.some(c => c.cmd === 'incremental_check'), false);
    if (updRes.result.ok && updRes.result.tool === 'extended_app_control') {
      assert.equal(updRes.result.data.data?.updateAvailable, true);
      assert.equal(updRes.result.data.data?.availableVersion, '0.1.21');
    }

    failPeek = true;
    const updFailRes = await dispatchCohesiveTool(
      ctx,
      'app_control',
      { kind: 'check_app_update', lang: 'en' },
      hooks,
    );
    assert.equal(updFailRes.result.ok, false);

    // 3. open_item_detail validates against catalog, propagates nav errors, and emits event
    const missingItemRes = await dispatchCohesiveTool(
      ctx,
      'app_control',
      { kind: 'open_item_detail', query: 'Nonexistent Fake Frame XYZ', lang: 'en' },
      hooks,
    );
    assert.equal(missingItemRes.result.ok, false);

    const navFailRes = await dispatchCohesiveTool(
      ctx,
      'app_control',
      { kind: 'open_item_detail', query: 'Wisp Prime', page: 'foundry', lang: 'en' },
      {
        capabilities: capHooks,
        navigateApp: async () => {
          throw new Error('Navigation blocked');
        },
      },
    );
    assert.equal(navFailRes.result.ok, false);

    const detailRes = await dispatchCohesiveTool(
      ctx,
      'app_control',
      { kind: 'open_item_detail', query: 'Wisp Prime', page: 'foundry', lang: 'en' },
      hooks,
    );
    assert.equal(detailRes.result.ok, true);
    assert.deepEqual(navigated[0], { page: 'foundry' });
    const detailEvent = events.find(e => e.type === APP_OPEN_ITEM_DETAIL_EVENT);
    assert.ok(detailEvent);
    assert.equal(
      (detailEvent.detail as { itemId?: string })?.itemId,
      '/Lotus/Powersuits/Wisp/WispPrime',
    );

    setHandleItemDetail(false);
    const unhandledDetailRes = await dispatchCohesiveTool(
      ctx,
      'app_control',
      { kind: 'open_item_detail', query: 'Wisp Prime', page: 'foundry', lang: 'en' },
      hooks,
    );
    assert.equal(unhandledDetailRes.result.ok, false);

    // Auxiliary Ordis float window (?ordisFloat=1) relays via Tauri emit when not handled locally
    const nativeEmits: Array<{ event: string; payload: unknown }> = [];
    const floatCapHooks = createAppCapabilitiesHooks({
      accountScope: 'legacy-unassigned',
      forceNative: true,
      emitImpl: async (event, payload) => {
        nativeEmits.push({ event, payload });
      },
    });
    const winWithLoc = globalThis.window as unknown as { location?: { search?: string; hash?: string } };
    winWithLoc.location = { search: '?ordisFloat=1', hash: '' };
    const floatDetailRes = await dispatchCohesiveTool(
      ctx,
      'app_control',
      { kind: 'open_item_detail', query: 'Wisp Prime', page: 'foundry', lang: 'en' },
      { capabilities: floatCapHooks, navigateApp: async target => { navigated.push(target); } },
    );
    assert.equal(floatDetailRes.result.ok, true);
    assert.equal(nativeEmits.length, 1);
    assert.equal(nativeEmits[0].event, APP_OPEN_ITEM_DETAIL_EVENT);
    delete winWithLoc.location;
    setHandleItemDetail(true);
  });
});

test('Tier-2 proposal risk tiers, unified targetId, atomic ledger_delete_entry, cancel-aware export_data, and fail-closed delete_loadout/trade_inbox_dismiss', async () => {
  assert.equal(classifyAppProposalRisk('collector_toggle'), 'config');
  assert.equal(classifyAppProposalRisk('export_data'), 'config');
  assert.equal(classifyAppProposalRisk('ledger_delete_entry'), 'destructive');
  assert.equal(classifyAppProposalRisk('trade_inbox_dismiss'), 'destructive');

  // Unified targetId resolution works from payload fallback too
  assert.equal(
    resolveProposalTargetId({ kind: 'ledger_delete_entry', payload: { entryId: 'tr-9' } }),
    'tr-9',
  );
  const planFromPayload = buildAppActionProposalPlan({
    operations: [{ kind: 'ledger_delete_entry', payload: { entryId: 'tr-9' } }],
    accountScope: 'legacy-unassigned',
    en: true,
  });
  assert.equal(planFromPayload.ok, true);
  if (planFromPayload.ok) {
    assert.equal(planFromPayload.plan.operations[0].targetId, 'tr-9');
  }

  // Missing targetId fails closed
  assert.equal(
    buildAppActionProposalPlan({ operations: [{ kind: 'ledger_delete_entry' }], en: true }).ok,
    false,
  );
  assert.equal(
    buildAppActionProposalPlan({ operations: [{ kind: 'trade_inbox_dismiss' }], en: true }).ok,
    false,
  );

  await withMockWindowAndStorage(async ({ store, events, setHandleItemDetail }) => {
    const scope = 'legacy-unassigned';
    store.set(
      'myframe.tradeInbox.v1',
      JSON.stringify([
        { id: 'cand-1', name: 'Wisp Prime Set', quantity: 1, platinum: 80 },
        { id: 'cand-2', name: 'Gauss Prime Set', quantity: 1, platinum: 60 },
      ]),
    );

    let collectorEnabled: boolean | null = null;
    let exportReturn: string | null = 'C:\\Exports\\myframe-trades.csv';
    const atomicDeletedIds: string[] = [];

    const capHooks = createAppCapabilitiesHooks({
      accountScope: scope,
      forceNative: true,
      invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
        if (cmd === 'collector_set_enabled') {
          collectorEnabled = Boolean(args?.enabled);
          return {} as T;
        }
        if (cmd === 'export_data') {
          return exportReturn as T;
        }
        if (cmd === 'ledger_delete_entry') {
          const id = String(args?.id ?? '');
          if (id === 'tr-does-not-exist') {
            throw new Error('ERR::LEDGER_ENTRY_NOT_FOUND');
          }
          atomicDeletedIds.push(id);
          return { deleted: true, id } as T;
        }
        if (cmd === 'assistant_loadout_delete') {
          return (String(args?.id ?? '') === 'ld-exists') as T;
        }
        throw new Error(`Unexpected command: ${cmd}`);
      },
    });

    // 1. collector_toggle
    const togglePlan = buildAppActionProposalPlan({
      operations: [{ kind: 'collector_toggle', payload: { enabled: false } }],
      en: true,
    });
    assert.equal(togglePlan.ok, true);
    if (togglePlan.ok) {
      const res = await capHooks.executeAppProposalOp!(togglePlan.plan.operations[0]);
      assert.equal(res.ok, true);
      assert.equal(collectorEnabled, false);
    }

    // 2. export_data succeeded & cancelled
    const exportPlan = buildAppActionProposalPlan({
      operations: [{ kind: 'export_data', targetId: 'trades-csv', payload: { kind: 'trades-csv' } }],
      en: true,
    });
    assert.equal(exportPlan.ok, true);
    if (exportPlan.ok) {
      const res = await capHooks.executeAppProposalOp!(exportPlan.plan.operations[0]);
      assert.equal(res.ok, true);
      assert.ok(res.messageEn.includes('myframe-trades.csv'));

      exportReturn = null;
      const cancelRes = await capHooks.executeAppProposalOp!(exportPlan.plan.operations[0]);
      assert.equal(cancelRes.ok, false);
      assert.equal(cancelRes.cancelled, true);
    }

    // 3. Atomic ledger_delete_entry (succeeds on real ID, fails closed on missing ID)
    const ledgerPlan = buildAppActionProposalPlan({
      operations: [{ kind: 'ledger_delete_entry', targetId: 'tr-1' }],
      en: true,
    });
    assert.equal(ledgerPlan.ok, true);
    if (ledgerPlan.ok) {
      const res = await capHooks.executeAppProposalOp!(ledgerPlan.plan.operations[0]);
      assert.equal(res.ok, true);
      assert.deepEqual(atomicDeletedIds, ['tr-1']);
      assert.ok(events.some(e => e.type === 'trades-updated'));
    }

    const missingLedgerPlan = buildAppActionProposalPlan({
      operations: [{ kind: 'ledger_delete_entry', targetId: 'tr-does-not-exist' }],
      en: true,
    });
    assert.equal(missingLedgerPlan.ok, true);
    if (missingLedgerPlan.ok) {
      const res = await capHooks.executeAppProposalOp!(missingLedgerPlan.plan.operations[0]);
      assert.equal(res.ok, false);
    }

    // 4. delete_loadout fails closed when backend returns false
    const loadoutMissingPlan = buildAppActionProposalPlan({
      operations: [{ kind: 'delete_loadout', targetId: 'ld-missing' }],
      en: true,
    });
    assert.equal(loadoutMissingPlan.ok, true);
    if (loadoutMissingPlan.ok) {
      const res = await capHooks.executeAppProposalOp!(loadoutMissingPlan.plan.operations[0]);
      assert.equal(res.ok, false);
    }
    const loadoutOkPlan = buildAppActionProposalPlan({
      operations: [{ kind: 'delete_loadout', targetId: 'ld-exists' }],
      en: true,
    });
    assert.equal(loadoutOkPlan.ok, true);
    if (loadoutOkPlan.ok) {
      const res = await capHooks.executeAppProposalOp!(loadoutOkPlan.plan.operations[0]);
      assert.equal(res.ok, true);
    }

    // 5. trade_inbox_dismiss fails closed on hallucinated ID, succeeds on real pending ID
    const fakeInboxPlan = buildAppActionProposalPlan({
      operations: [{ kind: 'trade_inbox_dismiss', targetId: 'cand-hallucinated' }],
      en: true,
    });
    assert.equal(fakeInboxPlan.ok, true);
    if (fakeInboxPlan.ok) {
      const res = await capHooks.executeAppProposalOp!(fakeInboxPlan.plan.operations[0]);
      assert.equal(res.ok, false);
      assert.equal(store.has('myframe.tradeInbox.handled.v1'), false);
    }

    events.length = 0;
    const inboxPlan = buildAppActionProposalPlan({
      operations: [{ kind: 'trade_inbox_dismiss', targetId: 'cand-1' }],
      en: true,
    });
    assert.equal(inboxPlan.ok, true);
    if (inboxPlan.ok) {
      const res = await capHooks.executeAppProposalOp!(inboxPlan.plan.operations[0]);
      assert.equal(res.ok, true);
      const pendingAfter = JSON.parse(store.get('myframe.tradeInbox.v1')!) as { id: string }[];
      const handledAfter = JSON.parse(store.get('myframe.tradeInbox.handled.v1')!) as string[];
      assert.deepEqual(
        pendingAfter.map(r => r.id),
        ['cand-2'],
      );
      assert.ok(handledAfter.includes('cand-1'));
      assert.ok(events.some(e => e.type === 'trades-updated'));
    }
  });
});

test('inspectAppProposalTarget resolves real local records for destructive proposals and flags missing IDs', async () => {
  await withMockWindowAndStorage(async ({ store }) => {
    store.set(
      'myframe.tradeInbox.v1',
      JSON.stringify([
        { id: 'cand-real', partner: 'TennoBuyer', item: 'Mesa Prime Set', platinum: 95, date: '2026-12-04' },
      ]),
    );
    const capHooks = createAppCapabilitiesHooks({
      accountScope: 'legacy-unassigned',
      forceNative: true,
      invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
        if (cmd === 'load_ledger') {
          return {
            trades: [
              { id: 'tr-1', type: 'sell', item: 'Glaive Prime Set', platinum: 260, date: '2026-12-03' },
            ],
            exchanges: [],
          } as T;
        }
        if (cmd === 'assistant_loadout_list') {
          return [
            { id: 'ld-1', title: 'Steel Path Viral', equipmentName: 'Torid', updatedAtMs: 1733270400000 },
          ] as T;
        }
        if (cmd === 'arbitration_run') {
          if (args?.id === 'arb-1') {
            return { id: 'arb-1', node: 'Hydron (Sedna)', vitusEssence: 48, startedAt: '2026-12-02T10:00:00Z' } as T;
          }
          throw new Error('not found');
        }
        return {} as T;
      },
    });

    const ledgerPlan = buildAppActionProposalPlan({
      operations: [{ kind: 'ledger_delete_entry', targetId: 'tr-1', label: 'Spoofed LLM Label' }],
      en: true,
    });
    assert.equal(ledgerPlan.ok, true);
    if (ledgerPlan.ok) {
      const preview = await capHooks.inspectAppProposalTarget!(ledgerPlan.plan.operations[0]);
      assert.ok(preview && preview.found);
      assert.match(preview.summaryEn, /Sell · Glaive Prime Set · 260p · 2026-12-03/);
      assert.equal(CJK_OR_FULLWIDTH_RE.test(preview.summaryEn), false);
    }

    const missingLedger = buildAppActionProposalPlan({
      operations: [{ kind: 'ledger_delete_entry', targetId: 'tr-ghost' }],
      en: true,
    });
    assert.equal(missingLedger.ok, true);
    if (missingLedger.ok) {
      const preview = await capHooks.inspectAppProposalTarget!(missingLedger.plan.operations[0]);
      assert.ok(preview && !preview.found);
      assert.equal(CJK_OR_FULLWIDTH_RE.test(preview.summaryEn), false);
    }

    const loadoutPlan = buildAppActionProposalPlan({
      operations: [{ kind: 'delete_loadout', targetId: 'ld-1' }],
      en: true,
    });
    assert.equal(loadoutPlan.ok, true);
    if (loadoutPlan.ok) {
      const preview = await capHooks.inspectAppProposalTarget!(loadoutPlan.plan.operations[0]);
      assert.ok(preview && preview.found);
      assert.match(preview.summaryEn, /Steel Path Viral · Torid/);
    }

    const arbPlan = buildAppActionProposalPlan({
      operations: [{ kind: 'delete_arbitration_run', targetId: 'arb-1' }],
      en: true,
    });
    assert.equal(arbPlan.ok, true);
    if (arbPlan.ok) {
      const preview = await capHooks.inspectAppProposalTarget!(arbPlan.plan.operations[0]);
      assert.ok(preview && preview.found);
      assert.match(preview.summaryEn, /Hydron \(Sedna\) · 48 Vitus · 2026-12-02/);
    }

    const inboxPlan = buildAppActionProposalPlan({
      operations: [{ kind: 'trade_inbox_dismiss', targetId: 'cand-real' }],
      en: true,
    });
    assert.equal(inboxPlan.ok, true);
    if (inboxPlan.ok) {
      const preview = await capHooks.inspectAppProposalTarget!(inboxPlan.plan.operations[0]);
      assert.ok(preview && preview.found);
      assert.match(preview.summaryEn, /TennoBuyer · Mesa Prime Set · 95p · 2026-12-04/);
    }
  });
});
