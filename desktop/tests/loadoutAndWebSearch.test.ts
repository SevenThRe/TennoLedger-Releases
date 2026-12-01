import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMissingPurchaseWhisper,
  computeSlotDrain,
  createBlankSlotsForTemplate,
  decodeLoadoutShareCode,
  encodeLoadoutShareCode,
  evaluateOverpriceGuard,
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
  parseSearchSourcePayload,
  parseStoredWebSearchConfig,
  serializeWebSearchConfig,
} from '../src/assistant/webSearchModel.ts';
import { classifyAssistantError } from '../src/assistant/errorModel.ts';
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
  assert.equal(builtin.length, 3);
  assert.equal(builtin[0].id, 'huiji_wiki');
  assert.equal(builtin[1].id, 'official_wiki');
  assert.equal(builtin[2].id, 'reddit_warframe');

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
