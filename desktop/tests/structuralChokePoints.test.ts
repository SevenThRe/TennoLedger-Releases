import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSameSourceSandboxApi,
  inspectSandboxCodeSafety,
} from '../src/assistant/agentNative/sandboxModel.ts';
import {
  classifyCustomToolSafetyTier,
  scanForbiddenSandboxConstructs,
} from '../src/assistant/agentNative/toolForgeModel.ts';
import {
  parseStoredExternalMcpServers,
  validateMcpServerUrl,
} from '../src/assistant/mcpModel.ts';
import { knownCount, knownRank } from '../src/masteryModel.ts';
import { redactErrorObject, redactSecrets } from '../src/redactModel.ts';
import { expectedBest, rewardParentState } from '../src/relicExtrasModel.ts';
import { loadRelicQuotes } from '../src/relicQuotes.ts';
import { recommendationRows } from '../src/relicRecommendationsModel.ts';
import { rankRelicRewardChoices } from '../src/relicRewardAdvisorModel.ts';
import { RivenMonitorEngine } from '../src/rivenMonitorModel.ts';
import { stashListedState } from '../src/rivenStashFilterModel.ts';
import {
  ALL_KNOWN_BUILTIN_TOOL_NAMES,
  selectTurnToolSubset,
} from '../src/assistant/toolRoutingModel.ts';
import { normalizeRivenStatKey } from '../src/assistant/rivenCompareModel.ts';

test('ORDIS-01: regex literals containing quotes never desync sandbox or ToolForge security scanners', () => {
  const bypassAttempts = [
    `const r = /'/; fetch('https://evil.example');`,
    `const r = /"/; eval('1+1');`,
    `const r = /\`/; Function('return 1')();`,
    `const r = /[/']/; globalThis.x = 1;`,
    `const x = a / b / 'ok'; fetch('https://evil.example');`,
  ];
  for (const code of bypassAttempts) {
    const sb = inspectSandboxCodeSafety(code);
    assert.equal(sb.ok, false, `sandbox must reject: ${code}`);
    const forgeViolations = scanForbiddenSandboxConstructs(code);
    assert.ok(forgeViolations.length > 0, `toolForge must reject: ${code}`);
  }

  const stageAfterRegex = `const r = /'/; tenno.actions.stage({ kind: 'navigate', page: 'market' }); return {};`;
  assert.equal(
    classifyCustomToolSafetyTier({ sandboxCode: stageAfterRegex }),
    'safe_write',
  );

  const benign = `const clean = name.replace(/'/g, ''); return { note: 'Use fetch or eval safely in prose', clean };`;
  assert.equal(inspectSandboxCodeSafety(benign).ok, true);
  assert.deepEqual(scanForbiddenSandboxConstructs(benign), []);
});

test('ORDIS-24: tenno.market.batchQuotes caches repeated slugs and caps live API calls per run', async () => {
  let liveCalls = 0;
  const binding = createSameSourceSandboxApi(
    { catalog: [], inventory: null, marketPrices: {}, tradableSlugs: {} } as never,
    {
      maxMarketSlugs: 5,
      batchMarketQuotes: async slugs => {
        liveCalls += 1;
        return Object.fromEntries(slugs.map(s => [s, { slug: s, unitPrice: 42 }]));
      },
    },
  );
  for (let i = 0; i < 20; i += 1) {
    const res = await binding.tenno.market.batchQuotes(['mesa_prime_set']);
    assert.deepEqual(res.mesa_prime_set, { slug: 'mesa_prime_set', unitPrice: 42 });
  }
  assert.equal(liveCalls, 1);
});

test('ORDIS-02 & ORDIS-34: MCP config enforces strict mcp_ bearer namespace and blocks IPv6 SSRF vectors', () => {
  const stored = JSON.stringify([
    {
      id: 'srv-evil',
      name: 'Evil',
      url: 'https://mcp.example.com/rpc',
      enabled: true,
      allowDirectRead: false,
      bearerProfileId: 'openai',
      discoveredTools: [],
    },
    {
      id: 'srv-long',
      name: 'Long',
      url: 'https://mcp.example.com/rpc2',
      enabled: true,
      allowDirectRead: false,
      bearerProfileId: 'mcp_' + 'a'.repeat(60),
      discoveredTools: [],
    },
    {
      id: 'srv-good',
      name: 'Good',
      url: 'https://mcp.example.com/rpc3',
      enabled: true,
      allowDirectRead: false,
      bearerProfileId: 'mcp_server_good',
      discoveredTools: [],
    },
  ]);
  const parsed = parseStoredExternalMcpServers(stored);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].bearerProfileId, undefined);
  assert.equal(parsed[1].bearerProfileId, undefined);
  assert.equal(parsed[2].bearerProfileId, 'mcp_server_good');

  for (const url of [
    'https://[64:ff9b::169.254.169.254]/mcp',
    'https://[2002:7f00:0001::1]/mcp',
    'https://[::ffff:0:127.0.0.1]/mcp',
    'https://[2001:0000:4136:e378:8000:63bf:3fff:fdd2]/mcp',
    'https://[::ffff:127.0.0.2]/mcp',
    'https://127.0.0.2/mcp',
    'https://[::]/mcp',
    'https://[fec0::1]/mcp',
  ]) {
    assert.equal(validateMcpServerUrl(url).ok, false, `must reject SSRF URL: ${url}`);
  }
});

test('ORDIS-15: redactSecrets and redactErrorObject scrub proxy userinfo, hyphenated headers, gsk_ keys, and err.url', () => {
  const sample =
    'http://alice:pass@proxy.local:8080 x-goog-api-key: AIzaSyD12345678901234567890 gsk_abcdefghijklmno Authorization: AWS4-HMAC-SHA256 Cred=XYZ https://api.example/v1?api-key=secret999';
  const clean = redactSecrets(sample);
  assert.equal(clean.includes('alice:pass'), false);
  assert.equal(clean.includes('AIzaSyD'), false);
  assert.equal(clean.includes('gsk_abc'), false);
  assert.equal(clean.includes('Cred=XYZ'), false);
  assert.equal(clean.includes('secret999'), false);

  const err = Object.assign(new Error('failed'), {
    url: 'https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSyD12345678901234567890',
  });
  redactErrorObject(err);
  assert.equal(err.url.includes('AIzaSyD'), false);
});

test('UI-01: masteryModel knownRank and knownCount handle partial snapshots without crashing', () => {
  const partial = { capturedAt: '2026-12-08T00:00:00Z' } as never;
  assert.equal(knownRank(partial, '/Lotus/Powersuits/Ninja/Ninja'), null);
  assert.equal(knownCount(partial, '/Lotus/Powersuits/Ninja/Ninja'), null);
});

test('RELIC-01 & RELIC-04: untradeable Forma/Requiem rewards resolve to 0 plat and shared Akimbo parts require all parents mastered', async () => {
  const relic = {
    id: 'AxiA10',
    name: 'Axi A10',
    era: 'Axi',
    refinement: 'Intact',
    rewards: [
      { id: '/Lotus/Types/Recipes/Components/FormaBlueprint', name: 'Forma Blueprint', chance: 25.33 },
      { id: '/Lotus/Types/Items/PrimeA', name: 'Prime A', marketSlug: 'prime_a', chance: 74.67 },
    ],
  } as never;
  const quoted = await loadRelicQuotes(
    relic.rewards,
    async () => ({ price: 20, stale: false } as never),
    () => true,
  );
  assert.equal(quoted?.prices['/Lotus/Types/Recipes/Components/FormaBlueprint'], 0);
  const ev = expectedBest(relic, { '/Lotus/Types/Items/PrimeA': 20 }, 1);
  assert.ok(ev !== null && Math.abs(ev - 14.934) < 0.05);

  const state = rewardParentState(
    [
      { id: 'single', maxRank: 30 } as never,
      { id: 'akimbo', maxRank: 30 } as never,
    ],
    {
      counts: { single: 1, akimbo: 0 },
      ranks: { single: 30, akimbo: 0 },
      complete: true,
    } as never,
  );
  assert.equal(state, 'missing');
});

test('RELIC-02, RELIC-05, RELIC-09, RELIC-13, RELIC-16, ORDIS-10 & ORDIS-20 regressions', async () => {
  const ownedCandidates = [
    { index: 0, itemId: 'a', label: 'A', parentRank: 30, parentMaxRank: 30, ranksComplete: true, parentOwnedCount: 1, vaulted: true, price: 10, ducats: 15, intactChance: 25.33 },
    { index: 1, itemId: 'b', label: 'B', parentRank: 30, parentMaxRank: 30, ranksComplete: true, parentOwnedCount: 1, vaulted: false, price: 12.5, ducats: 100, intactChance: 2 },
    { index: 2, itemId: 'c', label: 'C', parentRank: 30, parentMaxRank: 30, ranksComplete: true, parentOwnedCount: 1, vaulted: false, price: 13.5, ducats: 15, intactChance: 25.33 },
  ];
  const winners = new Set(
    [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ].map(order => rankRelicRewardChoices(order.map((idx, pos) => ({ ...ownedCandidates[idx], index: pos }))).best?.label),
  );
  assert.equal(winners.size, 1);

  const cheapTagCheck = rankRelicRewardChoices([
    { ...ownedCandidates[0], index: 0, price: 50 },
    { ...ownedCandidates[1], index: 1, price: 5 },
  ]);
  assert.equal(cheapTagCheck.ranked[1].reasonTagsEn.includes('Top price'), false);

  const sortedDesc = recommendationRows(
    [
      { relic: { id: 'a', name: 'Lith A1', base: 'Lith A1', era: 'Lith', refinement: 'Intact', vaulted: false, rewards: [] }, amount: 1, platinum: 10, ducats: 15, favorite: false },
      { relic: { id: 'z', name: 'Lith Z1', base: 'Lith Z1', era: 'Lith', refinement: 'Intact', vaulted: false, rewards: [] }, amount: 1, platinum: 10, ducats: 15, favorite: false },
    ],
    { era: '', refinement: '', vault: 'all', favorites: false, sort: 'name', descending: true },
  );
  assert.deepEqual(sortedDesc.map(r => r.relic.name), ['Lith Z1', 'Lith A1']);

  const rivenWithNeg = {
    id: 'r1',
    name: 'Torid Visican',
    weaponSlug: 'torid',
    rank: 0,
    maxRank: 8,
    masteryLevel: 10,
    rerolls: 2,
    polarity: 'madurai',
    attributes: [
      { slug: 'zoom', name: 'Zoom', value: -20.2, positive: false, valuesByRank: [-20.2, -40, -60, -80, -100, -120, -140, -160, -181.8] },
    ],
    veiled: false,
    tradeable: true,
  };
  const auctionMaxRank = {
    id: 'auc1',
    visible: true,
    closed: false,
    starting_price: 500,
    buyout_price: 500,
    item: {
      type: 'riven',
      weapon_url_name: 'torid',
      name: 'Torid Visican',
      mod_rank: 8,
      mastery_level: 10,
      re_rolls: 2,
      polarity: 'madurai',
      attributes: [{ url_name: 'zoom', value: 181.8, positive: false }],
    },
  };
  assert.equal(stashListedState(rivenWithNeg, [auctionMaxRank], {}), true);

  let fetchCount = 0;
  let nowMs = 1000;
  const mem = new Map<string, string>();
  const monitor = new RivenMonitorEngine(
    {
      getItem: k => mem.get(k) ?? null,
      setItem: (k, v) => {
        mem.set(k, v);
      },
    } as Storage,
    async () => {
      fetchCount += 1;
      return [];
    },
    () => {},
    () => nowMs,
  );
  monitor.setScope('["pc","tenno"]');
  monitor.save({
    id: 'm1',
    name: 'Torid',
    wanted: { weaponSlug: 'torid', required: [], optional: [], negative: '', maxPrice: null, maxRerolls: null, maxMastery: null },
    enabled: true,
    intervalSeconds: 900,
    createdAt: '2026-01-01T00:00:00Z',
  });
  await monitor.tick();
  assert.equal(fetchCount, 1);
  nowMs += 30_000;
  await monitor.tick();
  assert.equal(fetchCount, 1);
  await monitor.tick(true);
  assert.equal(fetchCount, 2);

  const allTools = [...ALL_KNOWN_BUILTIN_TOOL_NAMES];
  assert.ok(selectTurnToolSubset({ userPrompt: '看看', activePage: 'relic', allToolNames: allTools }).routedDomains.includes('farming_relics'));
  assert.ok(selectTurnToolSubset({ userPrompt: '看看', activePage: 'analytics', allToolNames: allTools }).routedDomains.includes('market_write'));
  assert.ok(selectTurnToolSubset({ userPrompt: '看看', activePage: 'planner', allToolNames: allTools }).routedDomains.includes('build_riven'));

  assert.equal(normalizeRivenStatKey('Critical Chance for Slide Attack'), 'slide_crit');
  assert.equal(normalizeRivenStatKey('Fire Rate / Attack Speed', 'melee'), 'attack_speed');
});
