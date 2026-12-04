import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractAssistantCardsFromToolResults,
  type AssistantResultCard,
  type AssistantToolRunRecord,
} from '../src/assistantConfigModel.ts';
import type { AssistantContext } from '../src/assistantModel.ts';
import {
  buildCohesiveSdkTools,
  type AssistantStepTrace,
} from '../src/assistantClient.ts';
import { DEFAULT_CAPABILITY_REGISTRY } from '../src/assistant/capabilities/index.ts';
import {
  augmentRegistryWithVerifiedCustomTools,
  bindLiveContextToDefaultSandboxExecutor,
} from '../src/assistant/agentNative/agentNativeBridgeRuntime.ts';
import { resolveModelElasticProfile } from '../src/assistant/agentNative/modelElasticProfileModel.ts';
import { createStandingWatcherLoop } from '../src/assistant/agentNative/standingWatcherRuntime.ts';
import {
  clearToolForgeFallbackStore,
  listPalettePinnedCustomTools,
  runSavedCustomTool,
} from '../src/assistant/agentNative/toolForgeRuntime.ts';
import { queryCommandPalette } from '../src/commandPaletteModel.ts';

function buildFixtureAssistantContext(): AssistantContext {
  return {
    catalog: [
      {
        id: '/Lotus/Powersuits/Grendel/GrendelPrime',
        name: 'Grendel Prime',
        zh: '暴食者 Prime',
        category: 'Warframes',
        prime: true,
        vaulted: false,
      },
      {
        id: '/Lotus/Types/Recipes/WarframeParts/GrendelPrimeBlueprint',
        name: 'Grendel Prime Blueprint',
        zh: '暴食者 Prime 蓝图',
        category: 'Warframes',
        prime: true,
        vaulted: false,
      },
      {
        id: '/Lotus/Types/Recipes/WarframeParts/GrendelPrimeChassis',
        name: 'Grendel Prime Chassis',
        zh: '暴食者 Prime 机体',
        category: 'Warframes',
        prime: true,
        vaulted: false,
      },
    ],
    officialWikis: {},
    farmCatalog: [],
    itemDetails: {},
    relics: [],
    masterySources: null,
    marketPrices: {
      '/Lotus/Powersuits/Grendel/GrendelPrime': 95,
      '/Lotus/Types/Recipes/WarframeParts/GrendelPrimeBlueprint': 20,
      '/Lotus/Types/Recipes/WarframeParts/GrendelPrimeChassis': 18,
    },
    tradableSlugs: {
      '/Lotus/Powersuits/Grendel/GrendelPrime': 'grendel_prime_set',
      '/Lotus/Types/Recipes/WarframeParts/GrendelPrimeBlueprint': 'grendel_prime_blueprint',
      '/Lotus/Types/Recipes/WarframeParts/GrendelPrimeChassis': 'grendel_prime_chassis_blueprint',
    },
    inventorySets: [
      {
        id: '/Lotus/Powersuits/Grendel/GrendelPrime',
        slug: 'grendel_prime_set',
        parentId: '/Lotus/Powersuits/Grendel/GrendelPrime',
        name: 'Grendel Prime',
        unverifiedReason: null,
        parts: [
          {
            itemId: '/Lotus/Types/Recipes/WarframeParts/GrendelPrimeBlueprint',
            slug: 'grendel_prime_blueprint',
            quantity: 1,
            ducats: 45,
          },
          {
            itemId: '/Lotus/Types/Recipes/WarframeParts/GrendelPrimeChassis',
            slug: 'grendel_prime_chassis_blueprint',
            quantity: 1,
            ducats: 15,
          },
        ],
      },
    ],
    syndicates: [],
    plannerMods: [],
    demandCatalog: null,
    rivenCatalog: null,
    vendorCatalog: [],
    inventory: {
      complete: true,
      counts: {
        '/Lotus/Types/Recipes/WarframeParts/GrendelPrimeBlueprint': 1,
        '/Lotus/Types/Items/MiscItems/SchismKey': 14,
      },
      ranks: {},
      favorites: [],
      masteryRank: 28,
      credits: 2_500_000,
      playerProfile: {
        platinum: 420,
        endo: 65_000,
        ducats: 1_200,
      },
    },
    worldStatus: null,
    todos: [],
    ledger: {
      trades: [
        {
          id: 't1',
          ts: '2026-12-01T10:00:00Z',
          itemId: '/Lotus/Powersuits/Grendel/GrendelPrime',
          name: 'Grendel Prime',
          side: 'sale',
          quantity: 1,
          platinum: 95,
          partner: 'TennoAlpha',
          category: 'Warframes',
        },
      ],
      exchanges: [],
    },
    lang: 'zh',
  };
}

test('End-to-end Agent-Native flow: sandbox_exec + Widget card -> buggy tool rejection -> self-repaired tool_forge -> dynamic registry + 0-token Ctrl+K CommandPalette + Standing Watcher', async () => {
  clearToolForgeFallbackStore();
  const scope = 'acct-e2e-agent-native';
  const ctx = buildFixtureAssistantContext();
  const toolRuns: AssistantToolRunRecord[] = [];
  const stepTraces: AssistantStepTrace[] = [];
  const streamedCardSnapshots: AssistantResultCard[][] = [];

  const elastic = resolveModelElasticProfile({
    modelId: 'claude-sonnet-4-5',
    protocol: 'anthropic',
    contextLength: 200_000,
    surface: 'floating',
  });
  assert.equal(elastic.tier, 'frontier_agentic');
  assert.equal(elastic.floatingMaxOutputTokens, undefined);
  assert.equal(elastic.maxToolPayloadChars, 96_000);
  assert.equal(elastic.maxAgentSteps, 28);

  const sdkTools = buildCohesiveSdkTools({
    ctx,
    lang: 'zh',
    accountScope: scope,
    contextLength: 200_000,
    activeModelId: 'claude-sonnet-4-5',
    surface: 'drawer',
    elasticProfile: elastic,
    registry: DEFAULT_CAPABILITY_REGISTRY,
    toolRuns,
    stepTraces,
    onCardsUpdate: cards => streamedCardSnapshots.push(cards),
  });

  assert.ok(sdkTools.sandbox_exec, 'sandbox_exec must be compiled into SDK tools');
  assert.ok(sdkTools.tool_forge, 'tool_forge must be compiled into SDK tools');
  assert.ok(sdkTools.semantic_ui, 'semantic_ui must be compiled into SDK tools');
  assert.ok(sdkTools.delegate_subtask, 'delegate_subtask must be compiled into SDK tools');

  // 1. Run `sandbox_exec` computing missing-1 Prime arbitrage + emitting an interactive micro-app widget
  const sandboxOut = (await sdkTools.sandbox_exec.execute!(
    {
      purpose: 'Scan Prime sets missing 1 part and render arbitrage simulator widget',
      code: `
        const summary = tenno.accountSummary();
        const sets = tenno.datasets.inventorySets();
        const prices = tenno.datasets.marketPrices();
        const opportunities = [];
        for (const s of sets) {
          const st = tenno.domain.inventorySets.inventorySetState(s);
          const missing = st.parts.filter(p => (p.owned ?? 0) < p.quantity);
          if (missing.length === 1) {
            const setPrice = prices[s.id] ?? 0;
            const buyCost = prices[missing[0].id] ?? 0;
            const partsSeparate = st.parts
              .filter(p => (p.owned ?? 0) > 0)
              .reduce((acc, p) => acc + (prices[p.id] ?? 0), 0);
            const netGain = setPrice - buyCost - partsSeparate;
            opportunities.push({ setId: s.id, name: s.zh || s.name, missingPartId: missing[0].id, buyCost, setPrice, netGain });
          }
        }
        tenno.ui.renderWidget({
          id: 'prime-arb-sim',
          titleZh: 'Prime 差一凑套套利模拟器',
          titleEn: 'Prime Set Arbitrage Simulator',
          html: '<div id="app">Arbitrage Ready</div>',
          initialData: { aya: summary.aya, opportunities },
        });
        return { aya: summary.aya, opportunities };
      `,
    },
    { toolCallId: 'tc-1', messages: [] },
  )) as { ok: boolean; value: { aya: number; opportunities: { netGain: number }[] } };

  assert.equal(sandboxOut.ok, true);
  assert.equal(sandboxOut.value.aya, 14);
  assert.equal(sandboxOut.value.opportunities.length, 1);
  assert.equal(sandboxOut.value.opportunities[0].netGain, 57); // 95 - 18 - 20 = 57p!

  // 2. AI attempts to save a BUGGY tool via `tool_forge` (forgets null check on `tenno.datasets.collection().counts`!)
  const buggyForgeOut = (await sdkTools.tool_forge.execute!(
    {
      action: 'create_or_update_tool',
      toolName: 'prime_arbitrage_scanner',
      titleZh: 'Prime 凑套套利扫描器',
      titleEn: 'Prime Arbitrage Scanner',
      description: 'Scans Prime sets missing at most maxMissing parts and ranks net arbitrage gain.',
      inputSchema: {
        type: 'object',
        properties: {
          minNetGain: { type: 'number' },
        },
      },
      // Deliberate bug: `tenno.datasets.collection().counts` throws TypeError in Stage-4 Empty-Account Resilience!
      sandboxCode: `
        const counts = tenno.datasets.collection().counts;
        return { ownedKeys: Object.keys(counts).length };
      `,
      verificationCases: [
        {
          name: 'basic scan',
          args: { minNetGain: 20 },
          assertions: { expectType: 'object', requiredKeys: ['ownedKeys'] },
        },
      ],
    },
    { toolCallId: 'tc-2', messages: [] },
  )) as { ok: boolean; saved: boolean; verificationReport: { passed: boolean; repairGuidance?: string } };

  assert.equal(buggyForgeOut.ok, false, 'Buggy tool crashing on empty account MUST be rejected');
  assert.equal(buggyForgeOut.saved, false);
  assert.equal(buggyForgeOut.verificationReport.passed, false);
  assert.ok(
    (buggyForgeOut.verificationReport.repairGuidance ?? '').length > 10,
    'Must provide actionable repairGuidance back to the model',
  );

  // 3. AI reads repairGuidance, fixes null-handling, and re-submits to `tool_forge` -> PASSES all 4 stages!
  const repairedForgeOut = (await sdkTools.tool_forge.execute!(
    {
      action: 'create_or_update_tool',
      toolName: 'prime_arbitrage_scanner',
      titleZh: 'Prime 凑套套利扫描器',
      titleEn: 'Prime Arbitrage Scanner',
      description: 'Scans Prime sets missing 1 part and computes net Platinum arbitrage vs selling loose parts.',
      inputSchema: {
        type: 'object',
        properties: {
          minNetGain: { type: 'number' },
        },
      },
      sandboxCode: `
        const minGain = typeof args.minNetGain === 'number' ? args.minNetGain : 10;
        const col = tenno.datasets.collection();
        if (!col) {
          return { synced: false, candidates: [] };
        }
        const prices = tenno.datasets.marketPrices();
        const candidates = [];
        for (const s of tenno.datasets.inventorySets()) {
          const st = tenno.domain.inventorySets.inventorySetState(s);
          const missing = st.parts.filter(p => (p.owned ?? 0) < p.quantity);
          if (missing.length === 1) {
            const netGain = (prices[s.id] ?? 0) - (prices[missing[0].id] ?? 0) -
              st.parts.filter(p => (p.owned ?? 0) > 0).reduce((sum, p) => sum + (prices[p.id] ?? 0), 0);
            if (netGain >= minGain) {
              candidates.push({ name: s.zh || s.name, netGain });
            }
          }
        }
        return { synced: true, candidates };
      `,
      verificationCases: [
        {
          name: 'finds profitable Grendel Prime arbitrage',
          args: { minNetGain: 30 },
          assertions: {
            expectType: 'object',
            requiredKeys: ['synced', 'candidates'],
            predicateExpr: 'Array.isArray(result.candidates)',
          },
        },
      ],
      pinnedToPalette: true,
    },
    { toolCallId: 'tc-3', messages: [] },
  )) as { ok: boolean; saved: boolean; toolName: string };

  assert.equal(repairedForgeOut.ok, true);
  assert.equal(repairedForgeOut.saved, true);
  assert.equal(repairedForgeOut.toolName, 'custom_prime_arbitrage_scanner');

  // Verify extracted UI cards contain BOTH `widget_sandbox` and `tool_forge_verification`!
  const cards = extractAssistantCardsFromToolResults(toolRuns);
  assert.ok(cards.some(c => c.kind === 'widget_sandbox' && c.spec.id === 'prime-arb-sim'));
  assert.ok(
    cards.some(
      c =>
        c.kind === 'tool_forge_verification' &&
        c.target.kind === 'tool' &&
        c.target.record.toolName === 'custom_prime_arbitrage_scanner',
    ),
  );

  // 4. Next turn: dynamically mount verified custom tools into `CapabilityRegistry` and call `custom_prime_arbitrage_scanner` directly!
  const sandboxExecutor = bindLiveContextToDefaultSandboxExecutor(ctx);
  const augmentedRegistry = await augmentRegistryWithVerifiedCustomTools({
    baseRegistry: DEFAULT_CAPABILITY_REGISTRY,
    accountScope: scope,
    sandboxExecutor,
  });
  assert.equal(augmentedRegistry.hasToolName('custom_prime_arbitrage_scanner'), true);

  const nextTurnTools = buildCohesiveSdkTools({
    ctx,
    lang: 'zh',
    accountScope: scope,
    registry: augmentedRegistry,
    toolRuns: [],
    stepTraces: [],
  });
  const directCustomCall = (await nextTurnTools.custom_prime_arbitrage_scanner.execute!(
    { minNetGain: 50 },
    { toolCallId: 'tc-4', messages: [] },
  )) as { ok: boolean; value: { synced: boolean; candidates: { name: string; netGain: number }[] } };
  assert.equal(directCustomCall.ok, true);
  assert.equal(directCustomCall.value.candidates.length, 1);
  assert.equal(directCustomCall.value.candidates[0].netGain, 57);

  // 5. Human UI `Ctrl+K` Command Palette 0-token discovery & execution!
  const pinnedTools = await listPalettePinnedCustomTools(scope);
  assert.equal(pinnedTools.length, 1);
  const paletteEntries = queryCommandPalette(
    '> 凑套套利',
    [],
    {
      customActions: pinnedTools.map(t => ({
        kind: 'action' as const,
        id: `custom-tool:${t.toolName}` as const,
        zh: `AI 工具 · ${t.titleZh}`,
        en: `AI Tool · ${t.titleEn}`,
        subtitleZh: t.description,
        subtitleEn: t.description,
        keywords: [t.toolName],
      })),
    },
  );
  assert.equal(paletteEntries.length, 1);
  assert.equal(paletteEntries[0].id, 'custom-tool:custom_prime_arbitrage_scanner');

  const zeroTokenRun = await runSavedCustomTool({
    accountScope: scope,
    idOrToolName: 'custom_prime_arbitrage_scanner',
    args: { minNetGain: 40 },
  });
  assert.equal(zeroTokenRun.ok, true);
  assert.equal(
    (zeroTokenRun.result?.value as { candidates: unknown[] }).candidates.length,
    1,
  );

  // 6. AI creates an event-driven Standing Watcher & verifies 0-token firing!
  const watcherForgeOut = (await sdkTools.tool_forge.execute!(
    {
      action: 'create_or_update_watcher',
      watcherName: 'aya_threshold_watch',
      titleZh: '阿耶精华充裕提醒',
      titleEn: 'Aya Stock Ready Alert',
      description: 'Fires when Aya stock >= 10 so Operator can exchange Resurgence relics.',
      triggerEvents: ['inventory_sync'],
      cooldownMs: 60_000,
      conditionCode: `
        const aya = tenno.accountSummary().aya ?? 0;
        if (aya >= 10) {
          return {
            matched: true,
            titleZh: '阿耶精华已攒够 ' + aya + ' 个',
            titleEn: 'Aya reached ' + aya,
            summaryZh: '可以前往虚空重现兑换高收益核桃',
            summaryEn: 'Ready to exchange Prime Resurgence relics',
          };
        }
        return { matched: false };
      `,
      verificationCases: [
        {
          name: 'evaluates aya threshold cleanly',
          args: {},
          assertions: { expectType: 'object', requiredKeys: ['matched'] },
        },
      ],
    },
    { toolCallId: 'tc-5', messages: [] },
  )) as { ok: boolean; saved: boolean };
  assert.equal(watcherForgeOut.ok, true);
  assert.equal(watcherForgeOut.saved, true);

  let firedCount = 0;
  const watcherLoop = createStandingWatcherLoop({
    accountScope: scope,
    sandboxExecutor,
    onWatcherFired: () => {
      firedCount += 1;
    },
  });
  const tickSummary = await watcherLoop.triggerEvent('inventory_sync', undefined, Date.now() + 120_000);
  assert.equal(tickSummary.fired.length, 1);
  assert.equal(firedCount, 1);
});
