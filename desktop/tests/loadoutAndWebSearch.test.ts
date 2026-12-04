import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMissingPurchaseWhisper,
  computeSlotDrain,
  createBlankSlotsForTemplate,
  decodeLoadoutShareCode,
  detectLoadoutConflicts,
  encodeLoadoutShareCode,
  evaluateOverpriceGuard,
  getModExclusionFamily,
  isModCompatibleWithEquipment,
  resolveBuildLoadout,
  resolveProposalToDraft,
  resolveTemplateForCategory,
  type LoadoutCatalogItem,
} from '../src/assistant/loadoutModel.ts';
import {
  buildAdvancedProviderRequest,
  buildBuiltinPublicSearchRequests,
  buildRelaySearchRequest,
  classifyProxyHint,
  defaultWebSearchConfig,
  extractReadableExcerptFromHtmlOrJson,
  isAllowedExcerptUrl,
  parseSearchSourcePayload,
  parseStoredWebSearchConfig,
  serializeWebSearchConfig,
} from '../src/assistant/webSearchModel.ts';
import { classifyAssistantError } from '../src/assistant/errorModel.ts';
import { executeWebSearch, fetchWebPageExcerpt } from '../src/assistant/webSearchRuntime.ts';
import { extractAssistantCardsFromToolResults } from '../src/assistantConfigModel.ts';
import { buildFollowUpChips } from '../src/assistant/suggestionsModel.ts';

const MOCK_CATALOG: LoadoutCatalogItem[] = [
  {
    id: '/Lotus/Powersuits/Saryn/SarynPrime',
    name: 'Saryn Prime',
    zh: '剧毒之触 Prime',
    category: 'Warframe',
  },
  {
    id: '/Lotus/Weapons/Infested/LongGuns/Torid',
    name: 'Torid',
    zh: '托里德',
    category: 'Primary',
  },
  {
    id: '/Lotus/Weapons/Tenno/Melee/GlaivePrime',
    name: 'Glaive Prime',
    zh: '战刃 Prime',
    category: 'Melee',
  },
  {
    id: '/Lotus/Types/Sentinels/SentinelPowersuits/NautilusPrime',
    name: 'Nautilus Prime',
    zh: '鹦鹉螺 Prime',
    category: 'Sentinel',
  },
  {
    id: '/Lotus/Types/Friendly/Pets/KavatClaws',
    name: 'Smeeta Claws',
    zh: '柴郡库娃利爪',
    category: 'SentinelWeapon',
  },
  {
    id: '/Lotus/Powersuits/Archwing/Amesha',
    name: 'Amesha',
    zh: '阿梅莎',
    category: 'Archwing',
  },
  {
    id: '/Lotus/Upgrades/Mods/Rifle/GalvanizedChamber',
    name: 'Galvanized Chamber',
    zh: '镀层膛室',
    category: 'Mod',
    mod: {
      rarity: 'Rare',
      polarity: 'madurai',
      baseDrain: 6,
      fusionLimit: 10,
      compatName: 'RIFLE',
      cardImage: '/mods/galvanized-chamber.webp',
    },
  },
  {
    id: '/Lotus/Upgrades/Mods/Rifle/VitalSense',
    name: 'Vital Sense',
    zh: '弱点感应',
    category: 'Mod',
    mod: {
      rarity: 'Rare',
      polarity: 'madurai',
      baseDrain: 4,
      fusionLimit: 5,
      compatName: 'RIFLE',
    },
  },
  {
    id: '/Lotus/Upgrades/Mods/Rifle/PrimedFirestorm',
    name: 'Primed Firestorm',
    zh: '烈焰风暴 Prime',
    category: 'Mod',
    mod: {
      rarity: 'Legendary',
      polarity: 'madurai',
      baseDrain: 6,
      fusionLimit: 10,
      compatName: 'RIFLE',
    },
  },
  {
    id: '/Lotus/Upgrades/Mods/Rifle/UntradableQuestMod',
    name: 'Rifle Aptitude Prime Quest',
    zh: '任务专属步枪卡',
    category: 'Mod',
    mod: {
      rarity: 'Rare',
      polarity: 'vazarin',
      baseDrain: 4,
      fusionLimit: 5,
      compatName: 'RIFLE',
    },
  },
  {
    id: '/Lotus/Upgrades/Mods/Warframe/BriefRespite',
    name: 'Brief Respite',
    zh: '短暂喘息',
    category: 'Mod',
    mod: {
      rarity: 'Uncommon',
      polarity: 'zenurik',
      baseDrain: 2,
      fusionLimit: 5,
      compatName: 'AURA',
    },
  },
  {
    id: '/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryMerciless',
    name: 'Primary Merciless',
    zh: '主要·死首',
    category: 'Arcane',
    arcane: {
      maximumRank: 5,
      category: 'Primary',
    },
  },
];

test('loadout templates cover all 6 equipment classes including Companions & Sentinels', () => {
  assert.equal(resolveTemplateForCategory('Warframe'), 'warframe');
  assert.equal(resolveTemplateForCategory('Primary'), 'gun');
  assert.equal(resolveTemplateForCategory('Secondary'), 'gun');
  assert.equal(resolveTemplateForCategory('Melee'), 'melee');
  assert.equal(resolveTemplateForCategory('Sentinel'), 'companion');
  assert.equal(resolveTemplateForCategory('Pet'), 'companion');
  assert.equal(resolveTemplateForCategory('SentinelWeapon'), 'companion_weapon');
  assert.equal(resolveTemplateForCategory('Archwing'), 'arch');

  assert.equal(createBlankSlotsForTemplate('warframe').length, 12); // aura + exilus + 8 main + 2 arcane
  assert.equal(createBlankSlotsForTemplate('gun').length, 10); // exilus + 8 main + 1 arcane
  assert.equal(createBlankSlotsForTemplate('melee').length, 11); // stance + exilus + 8 main + 1 arcane
  assert.equal(createBlankSlotsForTemplate('companion').length, 10); // 10 main (5x2)
  assert.equal(createBlankSlotsForTemplate('companion_weapon', true).length, 9); // posture + 8 main
  assert.equal(createBlankSlotsForTemplate('companion_weapon', false).length, 8); // 8 main
  assert.equal(createBlankSlotsForTemplate('arch').length, 8);
});

test('computeSlotDrain implements exact Warframe match/mismatch and Aura bonus rules', () => {
  // Normal slot: base 6 + rank 10 = 16
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'main',
      slotPolarity: 'none',
      modPolarity: 'madurai',
      baseDrain: 6,
      rank: 10,
    }),
    { effectiveDrain: 16, match: 'neutral' },
  );
  // Match halves (ceil): 16 -> 8
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'main',
      slotPolarity: 'madurai',
      modPolarity: 'madurai',
      baseDrain: 6,
      rank: 10,
    }),
    { effectiveDrain: 8, match: 'match' },
  );
  // Mismatch adds +25% (round): 16 -> 20
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'main',
      slotPolarity: 'vazarin',
      modPolarity: 'madurai',
      baseDrain: 6,
      rank: 10,
    }),
    { effectiveDrain: 20, match: 'mismatch' },
  );
  // Aura match doubles bonus: (2+5)*2 = 14
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'aura',
      slotPolarity: 'zenurik',
      modPolarity: 'zenurik',
      baseDrain: 2,
      rank: 5,
    }),
    { effectiveDrain: 14, match: 'match' },
  );
  // Aura universal polarity matches any aura
  assert.deepEqual(
    computeSlotDrain({
      slotKind: 'aura',
      slotPolarity: 'aura',
      modPolarity: 'madurai',
      baseDrain: 2,
      rank: 5,
    }),
    { effectiveDrain: 14, match: 'match' },
  );
});

test('resolveProposalToDraft & resolveBuildLoadout compute 3-state inventory reconciliation', () => {
  const proposed = resolveProposalToDraft(MOCK_CATALOG, {
    equipmentQuery: '托里德',
    title: '托里德钢铁配卡',
    mods: [
      { name: '弱点感应', rank: 5 },
      { name: '镀层膛室', rank: 10, slotPolarity: 'madurai' },
      { name: '烈焰风暴 Prime', rank: 10 },
      { name: '任务专属步枪卡', rank: 5 },
    ],
    arcanes: [{ name: '主要·死首', rank: 5 }],
  });
  assert.ok(proposed.matchedEquipment);

  const resolved = resolveBuildLoadout({
    draft: proposed.draft,
    catalog: MOCK_CATALOG,
    inventory: {
      counts: {
        '/Lotus/Upgrades/Mods/Rifle/VitalSense': 2,
        '/Lotus/Upgrades/Mods/Rifle/GalvanizedChamber': 1,
      },
      upgradeCountsByRank: {
        '/Lotus/Upgrades/Mods/Rifle/VitalSense': { '5': 1, '0': 1 },
        '/Lotus/Upgrades/Mods/Rifle/GalvanizedChamber': { '6': 1 },
      },
      playerProfile: { platinum: 120, endo: 50_000 },
    },
    tradableSlugs: {
      '/Lotus/Upgrades/Mods/Rifle/PrimedFirestorm': 'primed_firestorm',
      '/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryMerciless': 'primary_merciless',
    },
    marketPrices: {
      '/Lotus/Upgrades/Mods/Rifle/PrimedFirestorm': 55,
      '/Lotus/Upgrades/CosmeticEnhancers/Offensive/PrimaryMerciless': 20,
    },
    itemDetails: {
      '/Lotus/Upgrades/Mods/Rifle/UntradableQuestMod': {
        drops: [{ location: 'Zariman Bounty Tier 4', chance: 0.12 }],
      },
    },
  });

  assert.equal(resolved.templateId, 'gun');
  assert.equal(resolved.summary.ownedReadyCount, 1); // Vital Sense R5
  assert.equal(resolved.summary.underleveledCount, 1); // Galvanized Chamber R6 -> R10
  assert.equal(resolved.summary.missingTradableCount, 2); // Primed Firestorm + Primary Merciless
  assert.equal(resolved.summary.missingUntradableCount, 1); // UntradableQuestMod
  assert.equal(resolved.summary.estimatedMissingPlatinum, 75);
  assert.equal(resolved.summary.platinumSufficient, true);
  assert.ok(resolved.summary.totalEndoNeeded > 0);
  const untradableSlot = resolved.slots.find(s => s.status === 'missing_untradable');
  assert.ok(untradableSlot?.dropHint?.includes('Zariman'));
});

test('TLB1 share code encodes and decodes losslessly', () => {
  const proposed = resolveProposalToDraft(MOCK_CATALOG, {
    equipmentQuery: 'Torid',
    title: 'Steel Path Viral',
    mods: [
      { name: 'Galvanized Chamber', rank: 10, slotPolarity: 'madurai' },
      { name: 'Vital Sense', rank: 5 },
    ],
    arcanes: [{ name: 'Primary Merciless', rank: 5 }],
  });
  assert.ok(proposed.matchedEquipment);

  const code = encodeLoadoutShareCode(proposed.draft);
  assert.ok(code.startsWith('TLB1:'));
  const decoded = decodeLoadoutShareCode(code, MOCK_CATALOG);
  assert.ok(decoded);
  assert.equal(decoded?.equipmentId, proposed.draft.equipmentId);
  assert.equal(decoded?.title, 'Steel Path Viral');
  assert.equal(decoded?.slots.length, proposed.draft.slots.length);
  assert.equal(decodeLoadoutShareCode('INVALID:123', MOCK_CATALOG), null);
});

test('WFM whisper format and 1.5x overprice guard behave deterministically', () => {
  const w0 = buildMissingPurchaseWhisper({
    sellerIngameName: 'TennoSeller',
    itemNameEn: 'Galvanized Chamber',
    platinum: 14,
    rank: 0,
  });
  assert.equal(
    w0,
    '/w TennoSeller Hi! I want to buy: "Galvanized Chamber" (rank 0) for 14 platinum. (warframe.market)',
  );

  const guardOk = evaluateOverpriceGuard(15, 14);
  assert.equal(guardOk.overpriced, false);

  const guardHigh = evaluateOverpriceGuard(40, 20);
  assert.equal(guardHigh.overpriced, true);
  assert.equal(guardHigh.ratio, 2);
});

test('isModCompatibleWithEquipment enforces Aura and weapon category filters', () => {
  const torid = MOCK_CATALOG.find(i => i.name === 'Torid')!;
  const saryn = MOCK_CATALOG.find(i => i.name === 'Saryn Prime')!;
  const galv = MOCK_CATALOG.find(i => i.name === 'Galvanized Chamber')!;
  const aura = MOCK_CATALOG.find(i => i.name === 'Brief Respite')!;

  assert.equal(isModCompatibleWithEquipment(galv, torid, 'main'), true);
  assert.equal(isModCompatibleWithEquipment(galv, saryn, 'main'), false);
  assert.equal(isModCompatibleWithEquipment(aura, saryn, 'aura'), true);
  assert.equal(isModCompatibleWithEquipment(galv, saryn, 'aura'), false);
});

test('webSearchModel builds layered requests, parses payloads, and classifies proxy hints', () => {
  const cfg = parseStoredWebSearchConfig(
    serializeWebSearchConfig({
      ...defaultWebSearchConfig(),
      relayUrl: 'https://search.example.com/',
      advancedProvider: 'bocha',
    }),
  );
  assert.equal(cfg.relayUrl, 'https://search.example.com/');
  assert.equal(cfg.advancedProvider, 'bocha');

  const relayReq = buildRelaySearchRequest({
    relayUrl: cfg.relayUrl,
    query: 'Torid build',
    siteFocus: 'builds',
    maxResults: 5,
    lang: 'zh',
  });
  assert.equal(relayReq?.url, 'https://search.example.com/api/search');

  const builtin = buildBuiltinPublicSearchRequests({
    query: '托里德 配卡',
    siteFocus: 'builds',
    maxResults: 4,
  });
  assert.equal(builtin.length, 4);
  assert.deepEqual(
    builtin.map(r => r.id),
    ['reddit_warframe', 'bilibili_public', 'huiji_wiki', 'official_wiki'],
  );
  assert.equal(builtin[1].region, 'domestic');
  assert.ok(builtin[1].url.startsWith('https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword='));

  const bilibiliFocused = buildBuiltinPublicSearchRequests({
    query: '托里德 配卡',
    siteFocus: 'bilibili',
    maxResults: 4,
  });
  assert.equal(bilibiliFocused[0].id, 'bilibili_public');

  const wikiOnly = buildBuiltinPublicSearchRequests({
    query: 'Torid',
    siteFocus: 'wiki',
    maxResults: 4,
  });
  assert.deepEqual(
    wikiOnly.map(r => r.id),
    ['huiji_wiki', 'official_wiki'],
  );
  assert.equal(wikiOnly.some(r => r.id === 'bilibili_public'), false);

  const overframeFallback = buildBuiltinPublicSearchRequests({
    query: 'Torid',
    siteFocus: 'overframe',
    maxResults: 4,
  });
  assert.equal(overframeFallback.some(r => r.id === 'bilibili_public'), true);

  const youtubeFallback = buildBuiltinPublicSearchRequests({
    query: 'Torid',
    siteFocus: 'youtube',
    maxResults: 4,
  });
  assert.equal(youtubeFallback.some(r => r.id === 'bilibili_public'), true);

  const advReq = buildAdvancedProviderRequest({
    config: cfg,
    query: 'Torid build',
    siteFocus: 'overframe',
    maxResults: 5,
    apiKeyToken: '__TENNO_SAVED_KEY:websearch_bocha__',
  });
  assert.equal(advReq?.url, 'https://api.bochaai.com/v1/web-search');

  const wikiItems = parseSearchSourcePayload('huiji_wiki', {
    query: { search: [{ title: '托里德', snippet: '<b>感染步枪</b>' }] },
  });
  assert.equal(wikiItems.length, 1);
  assert.equal(wikiItems[0].snippet, '感染步枪');

  const hint = classifyProxyHint([
    { id: 'huiji_wiki', region: 'domestic', ok: true, count: 3 },
    { id: 'official_wiki', region: 'international', ok: false, count: 0, errorKind: 'timeout' },
    { id: 'reddit_warframe', region: 'international', ok: false, count: 0, errorKind: 'network' },
  ]);
  assert.equal(hint, 'international_unreachable');

  const noHint = classifyProxyHint([
    { id: 'huiji_wiki', region: 'domestic', ok: true, count: 3 },
    { id: 'official_wiki', region: 'international', ok: true, count: 2 },
  ]);
  assert.equal(noHint, undefined);
});

test('errorModel classifies image_input_unsupported and card extraction covers new cards', () => {
  const err = classifyAssistantError(new Error('HTTP 400: unknown variant `image_url`, expected `text`'));
  assert.equal(err.category, 'image_input_unsupported');
  assert.equal(err.action, 'open_settings');

  const cards = extractAssistantCardsFromToolResults([
    {
      tool: 'web_search',
      result: {
        ok: true,
        tool: 'web_search',
        data: {
          ok: true,
          query: 'Torid build',
          siteFocus: 'builds',
          usedLayer: 'builtin_public',
          results: [
            {
              title: 'Torid Wiki',
              url: 'https://warframe.huijiwiki.com/wiki/托里德',
              snippet: 'Incarnon beam',
              source: 'warframe.huijiwiki.com',
            },
          ],
          sources: [],
          proxyHint: 'international_unreachable',
        },
      },
    },
  ]);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].kind, 'web_search');

  const chips = buildFollowUpChips([], cards, false);
  assert.ok(chips.some(c => c.id.startsWith('ws-loadout:')));
});

test('bilibili_public parser strips keyword tags and constructs video URLs', () => {
  const items = parseSearchSourcePayload('bilibili_public', {
    code: 0,
    data: {
      result: [
        {
          bvid: 'BV1Ab4y1c7De',
          title: '<em class="keyword">Warframe</em> 托里德 钢铁<em class="keyword">配卡</em>教学',
          description: '零紫卡也能秒杀，<em class="keyword">镀层膛室</em> + 弱点感应',
          author: 'TennoGuide',
          pubdate: 1710000000,
        },
        {
          bvid: '',
          title: 'Missing bvid should be skipped',
          description: 'ignored',
        },
      ],
    },
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Warframe 托里德 钢铁配卡教学');
  assert.equal(items[0].snippet, '零紫卡也能秒杀，镀层膛室 + 弱点感应');
  assert.equal(items[0].url, 'https://www.bilibili.com/video/BV1Ab4y1c7De');
  assert.equal(items[0].source, 'bilibili.com');
  assert.equal(items[0].publishedAt, '2024-03-09');

  // Non-zero Bilibili risk-control codes (-412 / -352) must yield empty results
  assert.deepEqual(
    parseSearchSourcePayload('bilibili_public', {
      code: -412,
      message: '由于触发哔哩哔哩安全风控策略，该次访问请求被拒绝。',
      data: { result: [{ bvid: 'BV1Ab4y1c7De', title: 'Should be ignored' }] },
    }),
    [],
  );
  assert.deepEqual(
    parseSearchSourcePayload('bilibili_public', { code: -352, message: '风控校验失败' }),
    [],
  );
});

test('isAllowedExcerptUrl enforces Warframe allowlist and blocks untrusted hosts', () => {
  assert.equal(isAllowedExcerptUrl('https://warframe.huijiwiki.com/wiki/托里德'), true);
  assert.equal(isAllowedExcerptUrl('https://wiki.warframe.com/w/Torid'), true);
  assert.equal(isAllowedExcerptUrl('https://overframe.gg/build/12345/torid/steel-path'), true);
  assert.equal(isAllowedExcerptUrl('https://www.reddit.com/r/Warframe/comments/abc123/torid/'), true);
  assert.equal(isAllowedExcerptUrl('https://old.reddit.com/r/Warframe/comments/abc123/'), true);
  assert.equal(isAllowedExcerptUrl('https://forums.warframe.com/topic/12345-guide/'), true);

  assert.equal(isAllowedExcerptUrl('https://evil-reddit.com/r/Warframe'), false);
  assert.equal(isAllowedExcerptUrl('https://example.com/torid'), false);
  assert.equal(isAllowedExcerptUrl('http://127.0.0.1:8788/health'), false);
  assert.equal(isAllowedExcerptUrl('javascript:alert(1)'), false);
  assert.equal(isAllowedExcerptUrl('not a url'), false);
});

test('extractReadableExcerptFromHtmlOrJson handles Reddit JSON and HTML pages cleanly', () => {
  const redditPayload = JSON.stringify([
    {
      data: {
        children: [
          {
            data: {
              title: 'Best Torid Incarnon Build?',
              selftext: 'Looking for Viral + Slash or Blast setup for Steel Path.',
            },
          },
        ],
      },
    },
    {
      data: {
        children: [
          { data: { author: 'AutoModerator', body: 'Welcome to r/Warframe!' } },
          { data: { author: 'Tenno1', body: 'Run Galvanized Chamber, Vital Sense, and Critical Delay.' } },
          { data: { author: 'DeletedUser', body: '[deleted]' } },
          { data: { author: 'Tenno2', body: 'Primary Merciless or Primary Blight both shred.' } },
        ],
      },
    },
  ]);

  const redditExcerpt = extractReadableExcerptFromHtmlOrJson(
    'https://www.reddit.com/r/Warframe/comments/xyz/torid.json',
    redditPayload,
    1800,
  );
  assert.ok(redditExcerpt.includes('Best Torid Incarnon Build?'));
  assert.ok(redditExcerpt.includes('Galvanized Chamber'));
  assert.ok(redditExcerpt.includes('Primary Merciless'));
  assert.equal(redditExcerpt.includes('AutoModerator'), false);
  assert.equal(redditExcerpt.includes('[deleted]'), false);

  const htmlPage = `
    <html>
      <head>
        <style>.hidden { display: none; }</style>
        <script>console.log("ignore me");</script>
      </head>
      <body>
        <nav>Site Nav</nav>
        <article>
          <h1>Torid Steel Path</h1>
          <p>Equip <b>Galvanized Chamber</b> &amp; Vital Sense.</p>
          <p>Arcane: Primary Merciless.</p>
        </article>
        <footer>Footer links</footer>
      </body>
    </html>
  `;
  const htmlExcerpt = extractReadableExcerptFromHtmlOrJson(
    'https://overframe.gg/build/123/',
    htmlPage,
    1800,
  );
  assert.ok(htmlExcerpt.includes('Torid Steel Path'));
  assert.ok(htmlExcerpt.includes('Galvanized Chamber & Vital Sense.'));
  assert.equal(htmlExcerpt.includes('ignore me'), false);
  assert.equal(htmlExcerpt.includes('Site Nav'), false);
  assert.equal(htmlExcerpt.includes('Footer links'), false);

  const capped = extractReadableExcerptFromHtmlOrJson(
    'https://wiki.warframe.com/w/Torid',
    `<p>${'A'.repeat(500)}</p>`,
    150,
  );
  assert.equal(capped.length, 150);
});

test('getModExclusionFamily & detectLoadoutConflicts catch mutually-exclusive variants and avoid false positives', () => {
  assert.equal(getModExclusionFamily('Split Chamber'), 'split_chamber');
  assert.equal(getModExclusionFamily('Galvanized Chamber'), 'split_chamber');
  assert.equal(getModExclusionFamily('Serration'), 'serration');
  assert.equal(getModExclusionFamily('Amalgam Serration'), 'serration');
  assert.equal(getModExclusionFamily("Hell's Chamber"), 'hells_chamber');
  assert.equal(getModExclusionFamily('Galvanized Hell'), 'hells_chamber');
  assert.equal(getModExclusionFamily('Barrel Diffusion'), 'barrel_diffusion');
  assert.equal(getModExclusionFamily('Galvanized Diffusion'), 'barrel_diffusion');
  assert.equal(getModExclusionFamily('Pressure Point'), 'pressure_point');
  assert.equal(getModExclusionFamily('Primed Pressure Point'), 'pressure_point');
  assert.equal(getModExclusionFamily('Sacrificial Pressure'), 'pressure_point');
  assert.equal(getModExclusionFamily('True Steel'), 'true_steel');
  assert.equal(getModExclusionFamily('Sacrificial Steel'), 'true_steel');
  assert.equal(getModExclusionFamily('Fury'), 'fury');
  assert.equal(getModExclusionFamily('Primed Fury'), 'fury');
  assert.equal(getModExclusionFamily('Berserker Fury'), 'fury');
  assert.equal(getModExclusionFamily('Flow'), 'flow');
  assert.equal(getModExclusionFamily('Primed Flow'), 'flow');
  assert.equal(getModExclusionFamily('Archon Flow'), 'flow');
  assert.equal(getModExclusionFamily('Steel Fiber'), 'fiber');
  assert.equal(getModExclusionFamily('Umbral Fiber'), 'fiber');
  assert.equal(getModExclusionFamily('Intensify'), 'intensify');
  assert.equal(getModExclusionFamily('Umbral Intensify'), 'intensify');
  assert.equal(getModExclusionFamily('Archon Intensify'), 'intensify');
  assert.equal(getModExclusionFamily('Precision Intensify'), 'intensify');
  assert.equal(getModExclusionFamily('Primed Sure Footed'), 'sure_footed');
  assert.equal(getModExclusionFamily('Primed Animal Instinct'), 'animal_instinct');
  assert.equal(getModExclusionFamily('Primed Pack Leader'), 'pack_leader');
  assert.equal(getModExclusionFamily('Primed Regen'), 'regen');

  // Non-exclusive lookalikes must NOT collide
  assert.equal(getModExclusionFamily('Augur Reach'), null);
  assert.equal(getModExclusionFamily('Vigilante Vigor'), null);
  assert.equal(getModExclusionFamily('Charged Chamber'), null);

  const conflicts = detectLoadoutConflicts(
    [
      { slotKind: 'main', itemId: 'm1', name: 'Primed Flow', zh: '川流不息 Prime', compatName: 'WARFRAME' },
      { slotKind: 'main', itemId: 'm2', name: 'Archon Flow', zh: '执刑官 川流不息', compatName: 'WARFRAME' },
      { slotKind: 'main', itemId: 'm3', name: 'Vitality', zh: '生命力', compatName: 'WARFRAME' },
    ],
    { name: 'Saryn Prime', zh: '剧毒之触 Prime', category: 'Warframe' },
    true,
  );
  assert.equal(conflicts.length, 1);
  assert.ok(conflicts[0].includes('Primed Flow'));
  assert.ok(conflicts[0].includes('Archon Flow'));
});

test('detectLoadoutConflicts & resolveBuildLoadout flag Warframe Augment mismatches', () => {
  const augmentCatalog: LoadoutCatalogItem[] = [
    ...MOCK_CATALOG,
    {
      id: '/Lotus/Upgrades/Mods/Warframe/SarynAugment',
      name: 'Venom Dose',
      zh: '猛毒附加',
      category: 'Mod',
      mod: { rarity: 'Rare', polarity: 'zenurik', baseDrain: 6, fusionLimit: 3, compatName: 'Saryn' },
    },
    {
      id: '/Lotus/Upgrades/Mods/Warframe/ExcalAugment',
      name: 'Chromatic Blade',
      zh: '华彩刀剑',
      category: 'Mod',
      mod: { rarity: 'Rare', polarity: 'zenurik', baseDrain: 6, fusionLimit: 3, compatName: 'Excalibur' },
    },
    {
      id: '/Lotus/Powersuits/Excalibur/ExcaliburUmbra',
      name: 'Excalibur Umbra',
      zh: 'Excalibur Umbra',
      category: 'Warframe',
    },
  ];

  const badProposal = resolveProposalToDraft(augmentCatalog, {
    equipmentQuery: 'Saryn Prime',
    auraOrStance: { name: 'Brief Respite', rank: 5 },
    mods: [
      { name: 'Venom Dose', rank: 3 },
      { name: 'Chromatic Blade', rank: 3 },
    ],
  });
  const badResolved = resolveBuildLoadout({
    draft: badProposal.draft,
    catalog: augmentCatalog,
    en: true,
  });
  assert.equal(badResolved.conflicts.length, 1);
  assert.ok(badResolved.conflicts[0].includes('Chromatic Blade'));
  assert.ok(badResolved.conflicts[0].includes('Excalibur'));

  const okUmbraProposal = resolveProposalToDraft(augmentCatalog, {
    equipmentQuery: 'Excalibur Umbra',
    mods: [{ name: 'Chromatic Blade', rank: 3 }],
  });
  const okUmbraResolved = resolveBuildLoadout({
    draft: okUmbraProposal.draft,
    catalog: augmentCatalog,
    en: true,
  });
  assert.equal(okUmbraResolved.conflicts.length, 0);
});

test('resolveBuildLoadout calculates 80/40 capacity for Kuva/Tenet/Coda/Paracesis/Necramech and keeps 60/30 for normal items', () => {
  const rank40Catalog: LoadoutCatalogItem[] = [
    ...MOCK_CATALOG,
    {
      id: '/Lotus/Weapons/Grineer/KuvaLich/LongGuns/KuvaBramma',
      name: 'Kuva Bramma',
      zh: '赤毒 布拉玛',
      category: 'Primary',
    },
    {
      id: '/Lotus/Weapons/Corpus/Tenet/Shotguns/TenetArcaPlasmor',
      name: 'Tenet Arca Plasmor',
      zh: '信条 弧电离子枪',
      category: 'Primary',
    },
    {
      id: '/Lotus/Weapons/Tenno/Melee/Paracesis',
      name: 'Paracesis',
      zh: '心智之殁',
      category: 'Melee',
      maxRank: 40,
    },
    {
      id: '/Lotus/Weapons/Infested/Coda/CodaBassocyst',
      name: 'Coda Bassocyst',
      zh: '科达 低音囊肿',
      category: 'Primary',
    },
    {
      id: '/Lotus/Powersuits/EntratiMech/Voidrig',
      name: 'Voidrig',
      zh: '虚空锐将',
      category: 'Necramech',
    },
  ];

  // Kuva with catalyst -> 80
  const kuvaWithCat = resolveBuildLoadout({
    draft: resolveProposalToDraft(rank40Catalog, {
      equipmentQuery: 'Kuva Bramma',
      hasCatalystOrReactor: true,
      mods: [],
    }).draft,
    catalog: rank40Catalog,
  });
  assert.equal(kuvaWithCat.capacityBase, 80);
  assert.equal(kuvaWithCat.capacityTotal, 80);

  // Tenet without catalyst -> 40
  const tenetNoCat = resolveBuildLoadout({
    draft: resolveProposalToDraft(rank40Catalog, {
      equipmentQuery: 'Tenet Arca Plasmor',
      hasCatalystOrReactor: false,
      mods: [],
    }).draft,
    catalog: rank40Catalog,
  });
  assert.equal(tenetNoCat.capacityBase, 40);
  assert.equal(tenetNoCat.capacityTotal, 40);

  // Coda with catalyst -> 80
  const codaWithCat = resolveBuildLoadout({
    draft: resolveProposalToDraft(rank40Catalog, {
      equipmentQuery: 'Coda Bassocyst',
      hasCatalystOrReactor: true,
      mods: [],
    }).draft,
    catalog: rank40Catalog,
  });
  assert.equal(codaWithCat.capacityBase, 80);

  // Paracesis with maxRank: 40 -> 80
  const paracesisWithCat = resolveBuildLoadout({
    draft: resolveProposalToDraft(rank40Catalog, {
      equipmentQuery: 'Paracesis',
      hasCatalystOrReactor: true,
      mods: [],
    }).draft,
    catalog: rank40Catalog,
  });
  assert.equal(paracesisWithCat.capacityBase, 80);

  // Necramech Voidrig -> 80
  const mechWithReactor = resolveBuildLoadout({
    draft: {
      title: 'Voidrig Build',
      equipmentId: '/Lotus/Powersuits/EntratiMech/Voidrig',
      hasCatalystOrReactor: true,
      slots: [],
    },
    catalog: rank40Catalog,
  });
  assert.equal(mechWithReactor.capacityBase, 80);

  // Normal weapon stays 60/30
  const toridWithCat = resolveBuildLoadout({
    draft: resolveProposalToDraft(rank40Catalog, {
      equipmentQuery: 'Torid',
      hasCatalystOrReactor: true,
      mods: [],
    }).draft,
    catalog: rank40Catalog,
  });
  assert.equal(toridWithCat.capacityBase, 60);

  const toridNoCat = resolveBuildLoadout({
    draft: resolveProposalToDraft(rank40Catalog, {
      equipmentQuery: 'Torid',
      hasCatalystOrReactor: false,
      mods: [],
    }).draft,
    catalog: rank40Catalog,
  });
  assert.equal(toridNoCat.capacityBase, 30);
});

test('native web_search and fetchWebPageExcerpt pass requestId and invoke assistant_http_cancel on abort', async () => {
  // 1. executeWebSearch native cancellation
  const searchRequestIds: string[] = [];
  const searchCancelledIds: string[] = [];
  const searchCtrl = new AbortController();

  const searchPromise = executeWebSearch({
    query: 'Torid incarnon build',
    siteFocus: 'builds',
    configOverride: { ...defaultWebSearchConfig(), enabled: true },
    abortSignal: searchCtrl.signal,
    nativeTransport: {
      forceNative: true,
      invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
        if (cmd === 'assistant_http_request') {
          const rid = typeof args?.requestId === 'string' ? args.requestId : '';
          assert.ok(rid.startsWith('ws-req-'), `Expected ws-req-* requestId, got ${rid}`);
          searchRequestIds.push(rid);
          return await new Promise<T>(() => {
            // Hang until aborted
          });
        }
        if (cmd === 'assistant_http_cancel') {
          searchCancelledIds.push(String(args?.requestId ?? ''));
          return true as T;
        }
        throw new Error(`Unexpected command: ${cmd}`);
      },
    },
  });

  await new Promise(r => setTimeout(r, 15));
  searchCtrl.abort();
  const searchRes = await searchPromise;
  assert.equal(searchRes.ok, false);
  assert.ok(searchRequestIds.length > 0, 'Should issue native assistant_http_request calls');
  assert.deepEqual(
    [...searchCancelledIds].sort(),
    [...searchRequestIds].sort(),
    'Every in-flight native web search request must be cancelled via assistant_http_cancel',
  );

  // 2. fetchWebPageExcerpt native cancellation
  const excerptRequestIds: string[] = [];
  const excerptCancelledIds: string[] = [];
  const excerptCtrl = new AbortController();

  const excerptPromise = fetchWebPageExcerpt(
    'https://wiki.warframe.com/w/Torid',
    6_000,
    excerptCtrl.signal,
    {
      forceNative: true,
      invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
        if (cmd === 'assistant_http_request') {
          const rid = typeof args?.requestId === 'string' ? args.requestId : '';
          assert.ok(rid.startsWith('ws-req-'));
          excerptRequestIds.push(rid);
          return await new Promise<T>(() => {
            // Hang until aborted
          });
        }
        if (cmd === 'assistant_http_cancel') {
          excerptCancelledIds.push(String(args?.requestId ?? ''));
          return true as T;
        }
        throw new Error(`Unexpected command: ${cmd}`);
      },
    },
  );

  await new Promise(r => setTimeout(r, 15));
  excerptCtrl.abort();
  const excerptRes = await excerptPromise;
  assert.equal(excerptRes, null);
  assert.equal(excerptRequestIds.length, 1);
  assert.deepEqual(excerptCancelledIds, excerptRequestIds);
});
