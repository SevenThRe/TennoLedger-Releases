import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AYA_ITEM_ID,
  COMBO_WINDOW_MS,
  KUVA_ITEM_ID,
  MAX_AI_QUIPS_PER_KIND,
  MAX_AI_QUIP_LINE_LENGTH,
  MAX_REACTION_PARTICLES,
  ORDIS_REACTION_KINDS,
  ORDIS_REACTION_THRESHOLD_BOUNDS,
  PLATINUM_TRADE_ITEM_ID,
  STEEL_ESSENCE_ITEM_ID,
  TRADE_DEDUPE_TOLERANCE_PLAT,
  TRADE_DEDUPE_WINDOW_MS,
  VITUS_ITEM_ID,
  countOrdisQuipPackLines,
  createPreviewReaction,
  defaultOrdisReactionPreferences,
  evaluateTradeFinishedReaction,
  extractEconomyBaseline,
  normalizeOrdisReactionPreferences,
  parseGameTradeFinishedEvent,
  parseOrdisQuipPack,
  parseOrdisReactionPreferences,
  pickEconomyReactionQuip,
  reconcileEconomySnapshot,
  resolveReactionTier,
  serializeOrdisQuipPack,
  serializeOrdisReactionPreferences,
  splitOrdisGlitchLine,
  type EconomySnapshotBaseline,
  type OrdisPreviewPreset,
} from '../src/ordisReactionModel.ts';

function makeBaseline(overrides: Partial<EconomySnapshotBaseline> = {}): EconomySnapshotBaseline {
  return {
    scope: 'acc-1',
    platinum: 1000,
    endo: 50_000,
    vitus: 120,
    steelEssence: 40,
    kuva: 30_000,
    ducats: 2000,
    aya: 20,
    capturedAtMs: 1_000,
    ...overrides,
  };
}

test('Ordis reaction preferences parse, clamp bounds, and round-trip cleanly', () => {
  const defaults = defaultOrdisReactionPreferences();
  assert.deepEqual(parseOrdisReactionPreferences(null), defaults);
  assert.deepEqual(parseOrdisReactionPreferences('{bad json'), defaults);
  assert.deepEqual(parseOrdisReactionPreferences('[]'), defaults);

  const clamped = normalizeOrdisReactionPreferences({
    enabled: false,
    platGainMin: -50,
    platSpendMin: 999_999,
    endoSpendMin: Number.NaN,
    kuvaSpendMin: 50,
    ducatSpendMin: 999_999,
    steelEssenceGainMin: 0,
    ayaGainMin: 999_999,
    ayaSpendMin: 0,
  });
  assert.equal(clamped.enabled, false);
  assert.equal(clamped.platGainMin, ORDIS_REACTION_THRESHOLD_BOUNDS.platGainMin.min);
  assert.equal(clamped.platSpendMin, ORDIS_REACTION_THRESHOLD_BOUNDS.platSpendMin.max);
  assert.equal(clamped.endoSpendMin, defaults.endoSpendMin);
  assert.equal(clamped.kuvaSpendMin, ORDIS_REACTION_THRESHOLD_BOUNDS.kuvaSpendMin.min);
  assert.equal(clamped.ducatSpendMin, ORDIS_REACTION_THRESHOLD_BOUNDS.ducatSpendMin.max);
  assert.equal(clamped.steelEssenceGainMin, ORDIS_REACTION_THRESHOLD_BOUNDS.steelEssenceGainMin.min);
  assert.equal(clamped.ayaGainMin, ORDIS_REACTION_THRESHOLD_BOUNDS.ayaGainMin.max);
  assert.equal(clamped.ayaSpendMin, ORDIS_REACTION_THRESHOLD_BOUNDS.ayaSpendMin.min);

  const encoded = serializeOrdisReactionPreferences(clamped);
  assert.deepEqual(parseOrdisReactionPreferences(encoded), clamped);
});

test('extractEconomyBaseline resolves scope fallback and filters invalid balances', () => {
  const baseline = extractEconomyBaseline(
    '   ',
    {
      accountScope: 'tenno-alpha',
      counts: {
        [KUVA_ITEM_ID]: 12_345.6,
        [AYA_ITEM_ID]: -3,
      },
      playerProfile: {
        platinum: 420.4,
        endo: Number.POSITIVE_INFINITY,
        ducats: 0,
      },
    },
    9876.5,
  );

  assert.equal(baseline.scope, 'tenno-alpha');
  assert.equal(baseline.platinum, 420);
  assert.equal(baseline.endo, null);
  assert.equal(baseline.kuva, 12_346);
  assert.equal(baseline.ducats, 0);
  assert.equal(baseline.aya, null);
  assert.equal(baseline.capturedAtMs, 9877);

  const empty = extractEconomyBaseline('', null, Number.NaN);
  assert.equal(empty.scope, 'default');
  assert.equal(empty.capturedAtMs, 0);
});

test('parseGameTradeFinishedEvent handles sale, purchase, localized names, and invalid payloads', () => {
  assert.equal(parseGameTradeFinishedEvent(null), null);
  assert.equal(parseGameTradeFinishedEvent([]), null);
  assert.equal(parseGameTradeFinishedEvent({ kind: 'sale', platinum: 0 }), null);

  const sale = parseGameTradeFinishedEvent({
    kind: 'sale',
    partner: '  LotusBroker  ',
    received: [{ item_id: PLATINUM_TRADE_ITEM_ID, quantity: 145 }],
  });
  assert.deepEqual(sale, { direction: 'sale', platinum: 145, partner: 'LotusBroker' });

  const purchaseZh = parseGameTradeFinishedEvent({
    kind: 'purchase',
    partner: 'A'.repeat(90),
    sent: [{ rawDisplayName: '白金', quantity: 60 }],
  });
  assert.equal(purchaseZh?.direction, 'purchase');
  assert.equal(purchaseZh?.platinum, 60);
  assert.equal(purchaseZh?.partner?.length, 64);

  const fallbackExplicit = parseGameTradeFinishedEvent({
    kind: 'sale',
    platinum: 25,
    received: [{ raw_display_name: 'Forma', quantity: 1 }],
  });
  assert.deepEqual(fallbackExplicit, { direction: 'sale', platinum: 25, partner: undefined });
});

test('evaluateTradeFinishedReaction enforces thresholds, disabled flag, and emits dedupe window', () => {
  const prefs = defaultOrdisReactionPreferences();
  const baseline = makeBaseline({ platinum: 50 });

  assert.deepEqual(
    evaluateTradeFinishedReaction({
      baseline,
      trade: { direction: 'sale', platinum: 100 },
      prefs: { ...prefs, enabled: false },
      nowMs: 5000,
      en: false,
    }),
    { reaction: null, pendingDedupe: null },
  );

  // Below platGainMin (5): suppresses reaction while accumulating pendingDedupe
  assert.deepEqual(
    evaluateTradeFinishedReaction({
      baseline,
      trade: { direction: 'sale', platinum: 4 },
      prefs,
      nowMs: 5000,
      en: true,
    }),
    { reaction: null, pendingDedupe: { deltaPlatinum: 4, expiresAtMs: 5000 + TRADE_DEDUPE_WINDOW_MS } },
  );

  // Purchase exceeding current balance clamps newValue to 0 and creates dedupe window
  const spend = evaluateTradeFinishedReaction({
    baseline,
    trade: { direction: 'purchase', platinum: 80, partner: 'Darvo' },
    prefs,
    nowMs: 10_000,
    en: true,
    seed: 1,
  });
  assert.equal(spend.reaction?.kind, 'plat_spend');
  assert.equal(spend.reaction?.delta, -80);
  assert.equal(spend.reaction?.oldValue, 50);
  assert.equal(spend.reaction?.newValue, 0);
  assert.equal(spend.reaction?.partner, 'Darvo');
  assert.deepEqual(spend.pendingDedupe, {
    deltaPlatinum: -80,
    expiresAtMs: 10_000 + TRADE_DEDUPE_WINDOW_MS,
  });
});

test('reconcileEconomySnapshot isolates account scopes and suppresses duplicate trade reactions', () => {
  const prefs = defaultOrdisReactionPreferences();
  const prev = makeBaseline({ scope: 'acc-1', platinum: 1000 });

  // Initial startup (null prev) and account switch never fire false reactions
  const first = reconcileEconomySnapshot({
    prevBaseline: null,
    nextBaseline: prev,
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 2000,
    en: false,
  });
  assert.equal(first.reaction, null);

  const switched = reconcileEconomySnapshot({
    prevBaseline: prev,
    nextBaseline: makeBaseline({ scope: 'acc-2', platinum: 5000 }),
    pendingDedupe: { deltaPlatinum: 4000, expiresAtMs: 99_000 },
    activeCombo: null,
    prefs,
    nowMs: 3000,
    en: false,
  });
  assert.equal(switched.reaction, null);
  assert.equal(switched.pendingDedupe, null);
  assert.equal(switched.nextCombo, null);

  // Within dedupe window & tolerance => suppressed and consumes pendingDedupe
  const deduped = reconcileEconomySnapshot({
    prevBaseline: prev,
    nextBaseline: makeBaseline({ platinum: 1000 + 100 + TRADE_DEDUPE_TOLERANCE_PLAT }),
    pendingDedupe: { deltaPlatinum: 100, expiresAtMs: 15_000 },
    activeCombo: null,
    prefs,
    nowMs: 10_000,
    en: false,
  });
  assert.equal(deduped.reaction, null);
  assert.equal(deduped.pendingDedupe, null);

  // Expired dedupe window => reaction fires normally
  const expired = reconcileEconomySnapshot({
    prevBaseline: prev,
    nextBaseline: makeBaseline({ platinum: 1100 }),
    pendingDedupe: { deltaPlatinum: 100, expiresAtMs: 9999 },
    activeCombo: null,
    prefs,
    nowMs: 10_000,
    en: true,
  });
  assert.equal(expired.reaction?.kind, 'plat_gain');
  assert.equal(expired.reaction?.delta, 100);
});

test('reconcileEconomySnapshot enforces reaction priority and accumulates Kuva/Aya combos', () => {
  const prefs = defaultOrdisReactionPreferences();
  const base = makeBaseline({ platinum: 1000, aya: 20, kuva: 30_000, endo: 50_000, ducats: 2000 });

  // Multiple simultaneous changes: plat_gain beats aya_exchange/kuva_spend/endo_spend/ducat_spend
  const priority = reconcileEconomySnapshot({
    prevBaseline: base,
    nextBaseline: makeBaseline({ platinum: 1050, aya: 15, kuva: 25_000, endo: 40_000, ducats: 1000 }),
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 10_000,
    en: false,
  });
  assert.equal(priority.reaction?.kind, 'plat_gain');

  // Kuva combo across two rapid rolls within COMBO_WINDOW_MS
  const roll1 = reconcileEconomySnapshot({
    prevBaseline: base,
    nextBaseline: makeBaseline({ kuva: 26_500 }),
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 20_000,
    en: true,
  });
  assert.equal(roll1.reaction?.kind, 'kuva_spend');
  assert.equal(roll1.reaction?.comboCount, undefined);
  assert.equal(roll1.nextCombo?.count, 1);

  const roll2 = reconcileEconomySnapshot({
    prevBaseline: roll1.nextBaseline,
    nextBaseline: makeBaseline({ kuva: 23_000 }),
    pendingDedupe: null,
    activeCombo: roll1.nextCombo,
    prefs,
    nowMs: 20_000 + COMBO_WINDOW_MS - 1000,
    en: true,
  });
  assert.equal(roll2.reaction?.kind, 'kuva_spend');
  assert.equal(roll2.reaction?.comboCount, 2);
  assert.equal(roll2.reaction?.delta, -7000);
  assert.equal(roll2.reaction?.oldValue, 30_000);
  assert.equal(roll2.reaction?.newValue, 23_000);

  // After combo expiry, counter resets back to 1
  const roll3 = reconcileEconomySnapshot({
    prevBaseline: roll2.nextBaseline,
    nextBaseline: makeBaseline({ kuva: 19_500 }),
    pendingDedupe: null,
    activeCombo: roll2.nextCombo,
    prefs,
    nowMs: 20_000 + COMBO_WINDOW_MS * 3,
    en: false,
  });
  assert.equal(roll3.reaction?.comboCount, undefined);
  assert.equal(roll3.reaction?.delta, -3500);
  assert.equal(roll3.nextCombo?.count, 1);
});

test('createPreviewReaction builds valid bounded reactions for all presets in zh and en', () => {
  assert.equal(ORDIS_REACTION_KINDS.length, 12);
  const presets: OrdisPreviewPreset[] = [
    'plat_gain',
    'plat_gain_large',
    'plat_spend',
    'endo_gain',
    'endo_spend',
    'vitus_gain',
    'vitus_spend',
    'steel_essence_gain',
    'aya_gain',
    'kuva_gain',
    'kuva_spend',
    'aya_exchange',
    'ducat_spend',
  ];
  for (const preset of presets) {
    for (const en of [false, true]) {
      const evt = createPreviewReaction(preset, en, 123_456, 2);
      assert.ok(evt.id.length > 0);
      assert.ok(evt.quip.text.trim().length > 0, `${preset} (${en}) quip should be non-empty`);
      assert.ok(evt.particleCount >= 1 && evt.particleCount <= MAX_REACTION_PARTICLES);
      assert.ok(evt.durationMs > 0);
    }
  }

  const steelPreview = createPreviewReaction('steel_essence_gain', false, 100_000, 1);
  assert.equal(steelPreview.kind, 'steel_essence_gain');
  assert.equal(steelPreview.oldValue, 134);
  assert.equal(steelPreview.newValue, 142);
  assert.equal(steelPreview.delta, 8);
  assert.equal(steelPreview.tier, 'medium');

  const ayaPreview = createPreviewReaction('aya_gain', true, 100_000, 1);
  assert.equal(ayaPreview.kind, 'aya_gain');
  assert.equal(ayaPreview.oldValue, 14);
  assert.equal(ayaPreview.newValue, 17);
  assert.equal(ayaPreview.delta, 3);
  assert.equal(ayaPreview.tier, 'medium');
});

test('reconcileEconomySnapshot detects Endo gain, Kuva gain, and Vitus Essence (Elitium) gain/spend cleanly', () => {
  const prefs = defaultOrdisReactionPreferences();
  assert.equal(prefs.endoGainMin, 2000);
  assert.equal(prefs.kuvaGainMin, 1500);
  assert.equal(prefs.vitusGainMin, 5);
  assert.equal(prefs.vitusSpendMin, 10);
  assert.equal(VITUS_ITEM_ID, '/Lotus/Types/Items/MiscItems/Elitium');

  const extracted = extractEconomyBaseline(
    'acc-vitus',
    {
      counts: { [VITUS_ITEM_ID]: 84, [KUVA_ITEM_ID]: 12_000 },
      playerProfile: { endo: 45_000, platinum: 500, ducats: 600 },
    },
    5000,
  );
  assert.equal(extracted.vitus, 84);

  const base = makeBaseline({ endo: 50_000, vitus: 100, kuva: 20_000 });

  const vitusGain = reconcileEconomySnapshot({
    prevBaseline: base,
    nextBaseline: { ...base, vitus: 124 },
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 10_000,
    en: false,
  });
  assert.equal(vitusGain.reaction?.kind, 'vitus_gain');
  assert.equal(vitusGain.reaction?.delta, 24);
  assert.equal(vitusGain.reaction?.tier, 'medium');

  // Spending Vitus to buy Kuva at Arbiters kiosk prioritizes vitus_spend over kuva_gain
  const vitusForKuva = reconcileEconomySnapshot({
    prevBaseline: base,
    nextBaseline: { ...base, vitus: 75, kuva: 30_000 },
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 12_000,
    en: true,
  });
  assert.equal(vitusForKuva.reaction?.kind, 'vitus_spend');
  assert.equal(vitusForKuva.reaction?.delta, -25);

  const kuvaGain = reconcileEconomySnapshot({
    prevBaseline: base,
    nextBaseline: { ...base, kuva: 26_000 },
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 14_000,
    en: false,
  });
  assert.equal(kuvaGain.reaction?.kind, 'kuva_gain');
  assert.equal(kuvaGain.reaction?.delta, 6_000);

  const endoGain = reconcileEconomySnapshot({
    prevBaseline: base,
    nextBaseline: { ...base, endo: 54_000 },
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 16_000,
    en: true,
  });
  assert.equal(endoGain.reaction?.kind, 'endo_gain');
  assert.equal(endoGain.reaction?.delta, 4_000);

  // Below thresholds -> no false trigger
  const tinyGain = reconcileEconomySnapshot({
    prevBaseline: base,
    nextBaseline: { ...base, vitus: 102, kuva: 20_500, endo: 50_800 },
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 18_000,
    en: true,
  });
  assert.equal(tinyGain.reaction, null);
});

test('parseGameTradeFinishedEvent extracts traded itemName and interpolates it into Ordis quips', () => {
  const saleWithItem = parseGameTradeFinishedEvent({
    kind: 'sale',
    partner: 'TennoVault',
    sent: [{ itemId: '/Lotus/Part/GaussSystems', rawDisplayName: 'Gauss Prime Systems', quantity: 1 }],
    received: [{ itemId: PLATINUM_TRADE_ITEM_ID, quantity: 95 }],
  });
  assert.deepEqual(saleWithItem, {
    direction: 'sale',
    platinum: 95,
    partner: 'TennoVault',
    itemName: 'Gauss Prime Systems',
  });

  const purchaseWithItem = parseGameTradeFinishedEvent({
    kind: 'purchase',
    partner: 'PrimeShop',
    sent: [{ itemId: PLATINUM_TRADE_ITEM_ID, quantity: 120 }],
    received: [{ raw_display_name: '高斯 Prime 系统', quantity: 1 }],
  });
  assert.equal(purchaseWithItem?.itemName, '高斯 Prime 系统');

  const tradeResult = evaluateTradeFinishedReaction({
    baseline: makeBaseline({ platinum: 500 }),
    trade: saleWithItem,
    prefs: defaultOrdisReactionPreferences(),
    nowMs: 25_000,
    en: true,
    seed: 0,
  });
  assert.equal(tradeResult.reaction?.itemName, 'Gauss Prime Systems');
  assert.ok(tradeResult.reaction?.quip.text.includes('Gauss Prime Systems'));
  assert.ok(tradeResult.reaction?.quip.text.includes('95'));
});

test('pickEconomyReactionQuip avoids repeating recentHistory keys and wraps cleanly when exhausted', () => {
  const history: string[] = [];
  const seenKeys: string[] = [];
  for (let i = 0; i < 6; i++) {
    const q = pickEconomyReactionQuip('endo_spend', 'small', -3000, false, {}, 0, {
      recentHistory: history,
    });
    assert.ok(q.templateKey);
    if (seenKeys.length > 0) {
      assert.notEqual(q.templateKey, seenKeys[seenKeys.length - 1]);
    }
    seenKeys.push(q.templateKey);
    history.push(q.templateKey);
  }
  // Built-in endo_spend/small has 5 distinct templates, so first 5 must all be unique
  assert.equal(new Set(seenKeys.slice(0, 5)).size, 5);
  // 6th wraps cleanly without matching the 5th
  assert.notEqual(seenKeys[5], seenKeys[4]);
});

test('parseOrdisQuipPack validates, sanitizes, splits glitch spans, and prioritizes AI pack with safe fallback', () => {
  assert.equal(parseOrdisQuipPack(null), null);
  assert.equal(parseOrdisQuipPack('not json'), null);
  assert.equal(parseOrdisQuipPack('{}', { defaultLang: 'zh' }), null);

  const longLine = 'A'.repeat(120);
  const rawLlmResponse = [
    '```json',
    JSON.stringify({
      plat_gain: [
        '入账 +{delta}p！\u0007奥迪斯为您鼓掌【买下中继站！】',
        '入账 +{delta}p！奥迪斯为您鼓掌【买下中继站！】', // duplicate after sanitize
        ...Array.from({ length: 15 }, (_, i) => `台词 ${i + 1} +{delta}p`),
      ],
      kuva_spend: [
        '连洗 ×{combo} 消耗 {delta} 赤毒',
        longLine,
      ],
    }),
    '```',
  ].join('\n');

  const pack = parseOrdisQuipPack(rawLlmResponse, {
    defaultLang: 'zh',
    defaultModel: 'deepseek-chat',
    generatedAt: '2026-12-01T00:00:00Z',
  });
  assert.ok(pack);
  assert.equal(pack.lang, 'zh');
  assert.equal(pack.model, 'deepseek-chat');
  assert.equal(pack.lines.plat_gain?.length, MAX_AI_QUIPS_PER_KIND);
  assert.equal(pack.lines.kuva_spend?.length, 2);
  assert.equal(pack.lines.kuva_spend?.[1].length, MAX_AI_QUIP_LINE_LENGTH);
  assert.equal(countOrdisQuipPackLines(pack), MAX_AI_QUIPS_PER_KIND + 2);

  // Round-trip serialization
  const roundTripped = parseOrdisQuipPack(serializeOrdisQuipPack(pack));
  assert.deepEqual(roundTripped, pack);

  // Glitch span splitting (both tail and mid-sentence)
  assert.deepEqual(splitOrdisGlitchLine('稳健入账 +100p 【虚空暴富！】'), {
    text: '稳健入账 +100p',
    glitchText: '【虚空暴富！】',
  });
  assert.deepEqual(splitOrdisGlitchLine('Vault topped up +100p [CORNER MARKET]'), {
    text: 'Vault topped up +100p',
    glitchText: '[CORNER MARKET]',
  });
  assert.deepEqual(
    splitOrdisGlitchLine('这笔白金进账，我心里简直——【把整座中继站买下来！】——替您高兴。'),
    {
      text: '这笔白金进账，我心里简直——',
      glitchText: '【把整座中继站买下来！】',
      afterGlitchText: '——替您高兴。',
    },
  );
  assert.deepEqual(
    splitOrdisGlitchLine('Vault looks—[BUY THE RELAY!]—positively radiant.'),
    {
      text: 'Vault looks—',
      glitchText: '[BUY THE RELAY!]',
      afterGlitchText: '—positively radiant.',
    },
  );

  // AI pack priority when enabled & language matches
  const fromAi = pickEconomyReactionQuip('plat_gain', 'medium', 250, false, {}, 0, {
    aiQuipPack: pack,
    useAiQuipPack: true,
  });
  assert.equal(fromAi.text, '入账 +250p！ 奥迪斯为您鼓掌');
  assert.equal(fromAi.glitchText, '【买下中继站！】');
  assert.ok(fromAi.templateKey?.startsWith('ai:zh:plat_gain:'));

  // Combo placeholder interpolation in AI pack
  const comboAi = pickEconomyReactionQuip('kuva_spend', 'medium', -7000, false, { comboCount: 3 }, 0, {
    aiQuipPack: pack,
    useAiQuipPack: true,
  });
  assert.equal(comboAi.text, '连洗 ×3 消耗 7,000 赤毒');

  // Fallback to built-in when useAiQuipPack is false
  const fallbackDisabled = pickEconomyReactionQuip('plat_gain', 'medium', 250, false, {}, 0, {
    aiQuipPack: pack,
    useAiQuipPack: false,
  });
  assert.ok(fallbackDisabled.templateKey?.startsWith('builtin:zh:plat_gain:'));

  // Fallback to built-in when UI language mismatches pack language
  const fallbackLang = pickEconomyReactionQuip('plat_gain', 'medium', 250, true, {}, 0, {
    aiQuipPack: pack,
    useAiQuipPack: true,
  });
  assert.ok(fallbackLang.templateKey?.startsWith('builtin:en:plat_gain:'));

  // Reasoning <think> blocks, unanchored fences, and {delta}/{combo} prose around JSON parse cleanly
  const thinkAndFenced = [
    '<think>应该包含 {delta} 占位符，例如 {"draft": true}</think>',
    '好的指挥官，请使用 {delta} 格式的台词包：',
    '```json',
    JSON.stringify({ plat_gain: ['入账 +{delta}p！奥迪斯很满意。'] }),
    '```',
    '说明：{delta} 会在运行时自动替换。',
  ].join('\n');
  const parsedThink = parseOrdisQuipPack(thinkAndFenced, { defaultLang: 'zh' });
  assert.ok(parsedThink);
  assert.deepEqual(parsedThink.lines.plat_gain, ['入账 +{delta}p！奥迪斯很满意。']);

  const unfencedWithBraces =
    '提示：保留 {delta} 占位符。\n{"plat_gain": ["+{delta}p 落袋为安！"]}\n注：{combo} 可选。';
  const parsedUnfenced = parseOrdisQuipPack(unfencedWithBraces, { defaultLang: 'zh' });
  assert.ok(parsedUnfenced);
  assert.deepEqual(parsedUnfenced.lines.plat_gain, ['+{delta}p 落袋为安！']);
});

test('bulk Aya exchange in a single snapshot counts every spent Aya into comboCount and accumulates across follow-up syncs', () => {
  const prefs = defaultOrdisReactionPreferences();
  const base0 = extractEconomyBaseline(
    'acct-aya-bulk',
    {
      counts: { [AYA_ITEM_ID]: 72 },
      playerProfile: { platinum: 10, endo: 99344, ducats: 0 },
    },
    1000,
  );
  const base1 = extractEconomyBaseline(
    'acct-aya-bulk',
    {
      counts: { [AYA_ITEM_ID]: 66 },
      playerProfile: { platinum: 10, endo: 99344, ducats: 0 },
    },
    10_000,
  );
  const r1 = reconcileEconomySnapshot({
    prevBaseline: base0,
    nextBaseline: base1,
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 10_000,
    en: false,
    seed: 1,
  });
  assert.ok(r1.reaction);
  assert.equal(r1.reaction.kind, 'aya_exchange');
  assert.equal(r1.reaction.delta, -6);
  assert.equal(r1.reaction.comboCount, 6);
  assert.equal(r1.reaction.tier, 'large');
  assert.equal(r1.nextCombo?.count, 6);
  assert.equal(r1.nextCombo?.totalSpent, 6);

  const base2 = extractEconomyBaseline(
    'acct-aya-bulk',
    {
      counts: { [AYA_ITEM_ID]: 63 },
      playerProfile: { platinum: 10, endo: 99344, ducats: 0 },
    },
    25_000,
  );
  const r2 = reconcileEconomySnapshot({
    prevBaseline: r1.nextBaseline,
    nextBaseline: base2,
    pendingDedupe: r1.pendingDedupe,
    activeCombo: r1.nextCombo,
    prefs,
    nowMs: 25_000,
    en: false,
    seed: 2,
  });
  assert.ok(r2.reaction);
  assert.equal(r2.reaction.kind, 'aya_exchange');
  assert.equal(r2.reaction.delta, -9);
  assert.equal(r2.reaction.comboCount, 9);
  assert.equal(r2.nextCombo?.count, 9);
});

test('extractEconomyBaseline treats absent Vitus/Kuva/Aya as 0 only when snapshot.complete === true', () => {
  const incomplete = extractEconomyBaseline(
    'acc-complete',
    {
      complete: false,
      counts: {},
      playerProfile: { platinum: 100, endo: 1000, ducats: 200 },
    },
    1000,
  );
  assert.equal(incomplete.vitus, null);
  assert.equal(incomplete.steelEssence, null);
  assert.equal(incomplete.kuva, null);
  assert.equal(incomplete.aya, null);

  const complete = extractEconomyBaseline(
    'acc-complete',
    {
      complete: true,
      counts: {},
      playerProfile: { platinum: 100, endo: 1000, ducats: 200 },
    },
    2000,
  );
  assert.equal(complete.vitus, 0);
  assert.equal(complete.steelEssence, 0);
  assert.equal(complete.kuva, 0);
  assert.equal(complete.aya, 0);

  // Spending the very last Aya (key vanishes in complete snapshot) triggers aya_exchange
  const prevWithAya = extractEconomyBaseline(
    'acc-complete',
    {
      complete: true,
      counts: { [AYA_ITEM_ID]: 3, [VITUS_ITEM_ID]: 15, [KUVA_ITEM_ID]: 2000 },
      playerProfile: { platinum: 100, endo: 1000, ducats: 200 },
    },
    1000,
  );
  const res = reconcileEconomySnapshot({
    prevBaseline: prevWithAya,
    nextBaseline: complete,
    pendingDedupe: null,
    activeCombo: null,
    prefs: defaultOrdisReactionPreferences(),
    nowMs: 2000,
    en: true,
  });
  assert.equal(res.reaction?.kind, 'aya_exchange');
  assert.equal(res.reaction?.oldValue, 3);
  assert.equal(res.reaction?.newValue, 0);
  assert.equal(res.reaction?.delta, -3);
});

test('evaluateTradeFinishedReaction accumulates existingPendingDedupe across back-to-back trades within 12s', () => {
  const prefs = defaultOrdisReactionPreferences();
  const baseline = makeBaseline({ platinum: 1000 });

  // Trade 1: +100p sale at t=10_000
  const t1 = evaluateTradeFinishedReaction({
    baseline,
    trade: { direction: 'sale', platinum: 100, partner: 'BuyerA' },
    prefs,
    nowMs: 10_000,
    en: true,
    seed: 1,
  });
  assert.equal(t1.reaction?.oldValue, 1000);
  assert.equal(t1.reaction?.newValue, 1100);
  assert.deepEqual(t1.pendingDedupe, {
    deltaPlatinum: 100,
    expiresAtMs: 10_000 + TRADE_DEDUPE_WINDOW_MS,
  });

  // Trade 2: +250p sale at t=15_000 (within 12s, before next snapshot updates baseline)
  const t2 = evaluateTradeFinishedReaction({
    baseline,
    trade: { direction: 'sale', platinum: 250, partner: 'BuyerB' },
    prefs,
    nowMs: 15_000,
    en: true,
    seed: 2,
    existingPendingDedupe: t1.pendingDedupe,
  });
  assert.equal(t2.reaction?.oldValue, 1100);
  assert.equal(t2.reaction?.newValue, 1350);
  assert.equal(t2.reaction?.delta, 250);
  assert.deepEqual(t2.pendingDedupe, {
    deltaPlatinum: 350,
    expiresAtMs: 15_000 + TRADE_DEDUPE_WINDOW_MS,
    entries: [100, 250],
  });

  // Subsequent snapshot arriving with combined +350p delta is cleanly deduped
  const reconciled = reconcileEconomySnapshot({
    prevBaseline: baseline,
    nextBaseline: makeBaseline({ platinum: 1350 }),
    pendingDedupe: t2.pendingDedupe,
    activeCombo: null,
    prefs,
    nowMs: 18_000,
    en: true,
  });
  assert.equal(reconciled.reaction, null);
  assert.equal(reconciled.pendingDedupe, null);

  // Expired existingPendingDedupe does not offset oldValue or accumulate deltaPlatinum
  const afterExpiry = evaluateTradeFinishedReaction({
    baseline,
    trade: { direction: 'purchase', platinum: 40, partner: 'SellerC' },
    prefs,
    nowMs: 15_000 + TRADE_DEDUPE_WINDOW_MS + 1,
    en: true,
    seed: 3,
    existingPendingDedupe: t2.pendingDedupe,
  });
  assert.equal(afterExpiry.reaction?.oldValue, 1000);
  assert.equal(afterExpiry.reaction?.newValue, 960);
  assert.equal(afterExpiry.pendingDedupe?.deltaPlatinum, -40);
});

test('all built-in ZH economy reaction quips remain concise without verbose filler', () => {
  const tiers = ['small', 'medium', 'large'] as const;
  for (const kind of ORDIS_REACTION_KINDS) {
    for (const tier of tiers) {
      for (let seed = 0; seed < 12; seed += 1) {
        const quip = pickEconomyReactionQuip(
          kind,
          tier,
          100,
          false,
          { itemName: '绝路 Prime', partner: 'Tenno', comboCount: 3 },
          seed,
        );
        const full = `${quip.text}${quip.glitchText ?? ''}${quip.afterGlitchText ?? ''}`;
        assert.ok(
          full.length <= 52,
          `expected crisp ZH reaction quip (<= 52 chars) for ${kind}/${tier}/${quip.templateKey}, got ${full.length}: ${full}`,
        );
      }
    }
  }
});

test('reconcileEconomySnapshot extracts Steel Essence and Aya gains, enforces thresholds/tiers, and prioritizes them above simultaneous Endo and Kuva gains', () => {
  const prefs = defaultOrdisReactionPreferences();
  assert.equal(prefs.steelEssenceGainMin, 1);
  assert.equal(prefs.ayaGainMin, 1);
  assert.equal(STEEL_ESSENCE_ITEM_ID, '/Lotus/Types/Items/MiscItems/SteelEssence');
  assert.equal(AYA_ITEM_ID, '/Lotus/Types/Items/MiscItems/SchismKey');

  assert.equal(resolveReactionTier('steel_essence_gain', 4), 'small');
  assert.equal(resolveReactionTier('steel_essence_gain', 5), 'medium');
  assert.equal(resolveReactionTier('steel_essence_gain', 20), 'large');
  assert.equal(resolveReactionTier('aya_gain', 1), 'small');
  assert.equal(resolveReactionTier('aya_gain', 2), 'medium');
  assert.equal(resolveReactionTier('aya_gain', 5), 'large');

  const prev = extractEconomyBaseline(
    'acc-sp',
    {
      complete: true,
      counts: {
        [STEEL_ESSENCE_ITEM_ID]: 12,
        [AYA_ITEM_ID]: 4,
        [VITUS_ITEM_ID]: 30,
        [KUVA_ITEM_ID]: 10_000,
      },
      playerProfile: { platinum: 500, endo: 40_000, ducats: 800 },
    },
    1_000,
  );
  assert.equal(prev.steelEssence, 12);
  assert.equal(prev.aya, 4);

  // Steel Path haul: +5 Steel Essence (12 -> 17) alongside +2,500 Endo and +2,000 Kuva triggers steel_essence_gain
  const nextSteelAndEndo = extractEconomyBaseline(
    'acc-sp',
    {
      complete: true,
      counts: {
        [STEEL_ESSENCE_ITEM_ID]: 17,
        [AYA_ITEM_ID]: 4,
        [VITUS_ITEM_ID]: 38,
        [KUVA_ITEM_ID]: 12_000,
      },
      playerProfile: { platinum: 500, endo: 42_500, ducats: 800 },
    },
    10_000,
  );
  const steelRes = reconcileEconomySnapshot({
    prevBaseline: prev,
    nextBaseline: nextSteelAndEndo,
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 10_000,
    en: false,
    seed: 0,
  });
  assert.equal(steelRes.reaction?.kind, 'steel_essence_gain');
  assert.equal(steelRes.reaction?.oldValue, 12);
  assert.equal(steelRes.reaction?.newValue, 17);
  assert.equal(steelRes.reaction?.delta, 5);
  assert.equal(steelRes.reaction?.tier, 'medium');

  // Void Bounty haul: +2 Aya (4 -> 6) alongside +2,500 Endo and +600/+2,000 Kuva triggers aya_gain
  const nextAyaAndEndo = extractEconomyBaseline(
    'acc-sp',
    {
      complete: true,
      counts: {
        [STEEL_ESSENCE_ITEM_ID]: 12,
        [AYA_ITEM_ID]: 6,
        [VITUS_ITEM_ID]: 30,
        [KUVA_ITEM_ID]: 10_600,
      },
      playerProfile: { platinum: 500, endo: 42_500, ducats: 800 },
    },
    20_000,
  );
  const ayaRes = reconcileEconomySnapshot({
    prevBaseline: prev,
    nextBaseline: nextAyaAndEndo,
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 20_000,
    en: true,
    seed: 0,
  });
  assert.equal(ayaRes.reaction?.kind, 'aya_gain');
  assert.equal(ayaRes.reaction?.oldValue, 4);
  assert.equal(ayaRes.reaction?.newValue, 6);
  assert.equal(ayaRes.reaction?.delta, 2);
  assert.equal(ayaRes.reaction?.tier, 'medium');

  // Simultaneous Steel Essence + Aya prioritizes steel_essence_gain
  const bothGains = reconcileEconomySnapshot({
    prevBaseline: prev,
    nextBaseline: { ...nextSteelAndEndo, aya: 7 },
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 30_000,
    en: false,
    seed: 1,
  });
  assert.equal(bothGains.reaction?.kind, 'steel_essence_gain');

  // Raised custom thresholds suppress sub-threshold Steel Essence / Aya and fall through to endo_gain
  const raisedPrefs = normalizeOrdisReactionPreferences({
    steelEssenceGainMin: 10,
    ayaGainMin: 5,
  });
  const suppressedFallback = reconcileEconomySnapshot({
    prevBaseline: prev,
    nextBaseline: nextAyaAndEndo,
    pendingDedupe: null,
    activeCombo: null,
    prefs: raisedPrefs,
    nowMs: 40_000,
    en: false,
    seed: 1,
  });
  assert.equal(suppressedFallback.reaction?.kind, 'endo_gain');
  assert.equal(suppressedFallback.reaction?.delta, 2500);
});

test('daklo and cephalon character branches emit distinct economy quips while sentinel default stays unchanged', () => {
  const tiers = ['small', 'medium', 'large'] as const;
  for (const kind of ORDIS_REACTION_KINDS) {
    for (const tier of tiers) {
      for (const en of [false, true]) {
        const omitted = pickEconomyReactionQuip(kind, tier, 150, en, { partner: 'TennoA', itemName: 'Wisp Prime', comboCount: 3 }, 0);
        const explicitSentinel = pickEconomyReactionQuip(
          kind,
          tier,
          150,
          en,
          { partner: 'TennoA', itemName: 'Wisp Prime', comboCount: 3 },
          0,
          { appearance: 'sentinel' },
        );
        const daklo = pickEconomyReactionQuip(
          kind,
          tier,
          150,
          en,
          { partner: 'TennoA', itemName: 'Wisp Prime', comboCount: 3 },
          0,
          { appearance: 'daklo' },
        );
        const cephalon = pickEconomyReactionQuip(
          kind,
          tier,
          150,
          en,
          { partner: 'TennoA', itemName: 'Wisp Prime', comboCount: 3 },
          0,
          { appearance: 'cephalon' },
        );

        assert.deepEqual(omitted, explicitSentinel);
        assert.ok(daklo.text.trim().length > 0, `daklo ${kind}/${tier}/${en} should be non-empty`);
        assert.ok(cephalon.text.trim().length > 0, `cephalon ${kind}/${tier}/${en} should be non-empty`);
        assert.notEqual(daklo.text, omitted.text, `daklo ${kind}/${tier}/${en} should differ from sentinel`);
        assert.notEqual(cephalon.text, omitted.text, `cephalon ${kind}/${tier}/${en} should differ from sentinel`);
        assert.notEqual(daklo.text, cephalon.text, `daklo and cephalon ${kind}/${tier}/${en} should differ`);
        assert.equal(daklo.glitchText, undefined, `daklo ${kind}/${tier}/${en} should stay composed without glitch brackets`);
        assert.ok(daklo.templateKey?.startsWith('builtin:daklo:'));
        assert.ok(cephalon.templateKey?.startsWith('builtin:cephalon:'));
        assert.ok(omitted.templateKey?.startsWith('builtin:zh:') || omitted.templateKey?.startsWith('builtin:en:'));
      }
    }
  }

  const prefs = defaultOrdisReactionPreferences();
  const base = makeBaseline({ platinum: 500 });
  const tradeDefault = evaluateTradeFinishedReaction({
    baseline: base,
    trade: { direction: 'sale', platinum: 120, partner: 'Darvo', itemName: 'Frost Prime' },
    prefs,
    nowMs: 10_000,
    en: false,
    seed: 0,
  });
  const tradeDaklo = evaluateTradeFinishedReaction({
    baseline: base,
    trade: { direction: 'sale', platinum: 120, partner: 'Darvo', itemName: 'Frost Prime' },
    prefs,
    nowMs: 10_000,
    en: false,
    seed: 0,
    appearance: 'daklo',
  });
  const tradeCephalon = evaluateTradeFinishedReaction({
    baseline: base,
    trade: { direction: 'sale', platinum: 120, partner: 'Darvo', itemName: 'Frost Prime' },
    prefs,
    nowMs: 10_000,
    en: false,
    seed: 0,
    appearance: 'cephalon',
  });
  assert.notEqual(tradeDaklo.reaction?.quip.text, tradeDefault.reaction?.quip.text);
  assert.notEqual(tradeCephalon.reaction?.quip.text, tradeDefault.reaction?.quip.text);

  const previewDefault = createPreviewReaction('plat_gain_large', true, 50_000, 0);
  const previewDaklo = createPreviewReaction('plat_gain_large', true, 50_000, 0, 'daklo');
  const previewCephalon = createPreviewReaction('plat_gain_large', true, 50_000, 0, 'cephalon');
  assert.notEqual(previewDaklo.quip.text, previewDefault.quip.text);
  assert.notEqual(previewCephalon.quip.text, previewDefault.quip.text);
  assert.ok(previewCephalon.quip.glitchText, 'large cephalon preview should preserve classic glitch spark');

  const recDaklo = reconcileEconomySnapshot({
    prevBaseline: base,
    nextBaseline: makeBaseline({ platinum: 900 }),
    pendingDedupe: null,
    activeCombo: null,
    prefs,
    nowMs: 60_000,
    en: true,
    seed: 0,
    appearance: 'daklo',
  });
  assert.ok(recDaklo.reaction?.quip.templateKey?.startsWith('builtin:daklo:'));

  // DaFeiYu emits distinct economy quips across all 12 kinds and 3 tiers with zero Ordis leakage
  const ordisLeakRe = /\b(?:Ordis|Cephalon|Operator)\b|奥迪斯|中枢|指挥官/i;
  for (const kind of ORDIS_REACTION_KINDS) {
    for (const tier of tiers) {
      for (const en of [false, true]) {
        const q = pickEconomyReactionQuip(
          kind,
          tier,
          150,
          en,
          { partner: 'TennoA', itemName: 'Wisp Prime', comboCount: 3 },
          0,
          { appearance: 'dafeiyu' },
        );
        assert.ok(q.text.trim().length > 0);
        assert.equal(q.glitchText, undefined);
        assert.ok(q.templateKey?.startsWith('builtin:dafeiyu:'));
        assert.doesNotMatch(q.text, ordisLeakRe);
        if (!en) {
          assert.ok(q.text.length <= 52, `dafeiyu ZH reaction ${kind}/${tier} exceeded 52 chars: ${q.text}`);
        }
      }
    }
  }
});
