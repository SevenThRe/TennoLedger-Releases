import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  aggregateOhlcvCandles,
  computeAntiManipulationStats,
  evaluateRiven,
  rankDucatArbitrage,
} from './model.mjs';
import { createMarketEdgeServer } from './server.mjs';

async function start(options = {}) {
  const server = createMarketEdgeServer({ logger: null, ...options });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return {
    server,
    baseUrl,
    close: () => {
      server.closeAllConnections();
      return new Promise(resolve => server.close(resolve));
    },
  };
}

test('computeAntiManipulationStats discards extreme wash-trading outliers', () => {
  const stats = computeAntiManipulationStats([48, 50, 50, 52, 53, 55, 5000]);
  assert.equal(stats.outliersRemoved, 1);
  assert.equal(stats.median, 51);
  assert.equal(stats.max, 55);
  assert.equal(stats.manipulationRisk, 'low');
});

test('aggregateOhlcvCandles builds daily candles across 30d/90d/365d ranges', () => {
  const now = Date.parse('2026-10-30T12:00:00Z');
  const ticks = [
    { ts: '2026-10-28T01:00:00Z', platinum: 40, quantity: 2 },
    { ts: '2026-10-28T08:00:00Z', platinum: 45, quantity: 3 },
    { ts: '2026-10-28T16:00:00Z', platinum: 42, quantity: 1 },
    { ts: '2026-08-01T10:00:00Z', platinum: 60, quantity: 4 },
    { ts: '2026-01-15T10:00:00Z', platinum: 90, quantity: 1 },
  ];
  const c30 = aggregateOhlcvCandles(ticks, '30d', now);
  assert.equal(c30.length, 1);
  assert.equal(c30[0].open, 40);
  assert.equal(c30[0].high, 45);
  assert.equal(c30[0].low, 40);
  assert.equal(c30[0].close, 42);
  assert.equal(c30[0].volume, 6);

  assert.equal(aggregateOhlcvCandles(ticks, '90d', now).length, 1);
  assert.equal(aggregateOhlcvCandles(ticks, '365d', now).length, 3);
});

test('rankDucatArbitrage orders items by Ducats per Platinum & liquidity', () => {
  const ranked = rankDucatArbitrage([
    { slug: 'paris_prime_bp', name: 'Paris Prime BP', ducats: 15, medianPlat: 5, volume: 10 },
    { slug: 'braton_prime_receiver', name: 'Braton Prime Receiver', ducats: 45, medianPlat: 4, volume: 30 },
    { slug: 'lex_prime_barrel', name: 'Lex Prime Barrel', ducats: 100, medianPlat: 10, volume: 20 },
  ]);
  assert.equal(ranked[0].slug, 'braton_prime_receiver');
  assert.equal(ranked[0].ducatsPerPlat, 11.25);
});

test('evaluateRiven rewards god-roll synergy + harmless negative and fuses comps', () => {
  const comps = [
    { buyoutPlat: 400 },
    { buyoutPlat: 420 },
    { buyoutPlat: 450 },
    { buyoutPlat: 480 },
    { buyoutPlat: 500 },
  ];
  const godRoll = evaluateRiven(
    {
      weaponSlug: 'torid',
      positives: ['critical_chance', 'critical_damage', 'multishot'],
      negative: 'zoom',
      disposition: 1.3,
      rolls: 12,
    },
    comps,
  );
  const badRoll = evaluateRiven(
    {
      weaponSlug: 'torid',
      positives: ['impact', 'zoom'],
      negative: 'multishot',
      disposition: 1.3,
      rolls: 12,
    },
    comps,
  );
  assert.equal(godRoll.grade, 'S+');
  assert.equal(godRoll.confidence, 'medium');
  assert.ok(godRoll.estimatedMedian > badRoll.estimatedMedian * 2);
});

test('evaluateRiven and aggregateOhlcvCandles ignore prototype-property stat and range collisions', () => {
  const res = evaluateRiven({
    weaponSlug: 'torid',
    positives: ['constructor', '__proto__', 'prototype', 'toString'],
    negative: 'constructor',
    disposition: 1.0,
    rolls: 0,
  });
  assert.ok(Number.isFinite(res.synergyScore) && res.synergyScore > 0);
  assert.ok(Number.isFinite(res.estimatedMin) && res.estimatedMin >= 10);
  assert.ok(Number.isFinite(res.estimatedMedian) && res.estimatedMedian >= 15);
  assert.ok(Number.isFinite(res.estimatedMax) && res.estimatedMax >= res.estimatedMedian);

  const now = Date.parse('2026-10-30T12:00:00Z');
  const candles = aggregateOhlcvCandles(
    [{ ts: '2026-10-28T01:00:00Z', platinum: 40, quantity: 2 }],
    'constructor',
    now,
  );
  assert.equal(candles.length, 1);
});

test('HTTP server ingests WFM orders & rivens into SQLite WAL and serves summaries, candles, arbitrage, and valuations', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'market-edge-'));
  const dbPath = join(dir, 'market.sqlite');
  const now = Date.parse('2026-10-30T12:00:00Z');
  const adminToken = 'market-admin-secret-token';
  const ctx = await start({ dbPath, adminToken, now: () => now });
  try {
    const health = await (await fetch(`${ctx.baseUrl}/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.storage, 'sqlite-wal');

    // Unauthorized ingest rejected
    const unauth = await fetch(`${ctx.baseUrl}/api/v1/ingest/wfm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orders: [] }),
    });
    assert.equal(unauth.status, 401);

    // Authorized WFM ingest
    const ingestRes = await fetch(`${ctx.baseUrl}/api/v1/ingest/wfm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        orders: [
          { slug: 'glaive_prime_set', orderType: 'sell', platinum: 120, quantity: 1, ts: '2026-10-29T10:00:00Z' },
          { slug: 'glaive_prime_set', orderType: 'sell', platinum: 125, quantity: 2, ts: '2026-10-29T15:00:00Z' },
          { slug: 'glaive_prime_set', orderType: 'sell', platinum: 130, quantity: 1, ts: '2026-10-30T09:00:00Z' },
          { slug: 'glaive_prime_set', orderType: 'sell', platinum: 9999, quantity: 1, ts: '2026-10-30T10:00:00Z' },
          { slug: 'glaive_prime_set', orderType: 'buy', platinum: 110, quantity: 1, ts: '2026-10-30T10:00:00Z' },
          { slug: 'braton_prime_receiver', orderType: 'sell', platinum: 4, quantity: 5, ts: '2026-10-30T10:00:00Z' },
        ],
        ducatItems: [
          { slug: 'braton_prime_receiver', name: 'Braton Prime Receiver', ducats: 45 },
        ],
      }),
    });
    assert.equal(ingestRes.status, 201);

    const summary = await (await fetch(`${ctx.baseUrl}/api/v1/items/glaive_prime_set/summary`)).json();
    assert.equal(summary.ok, true);
    assert.equal(summary.sell.outliersRemoved, 1);
    assert.equal(summary.sell.median, 125);
    assert.equal(summary.bestBid, 110);

    const candles = await (
      await fetch(`${ctx.baseUrl}/api/v1/items/glaive_prime_set/candles?range=30d`)
    ).json();
    assert.equal(candles.ok, true);
    assert.equal(candles.candles.length, 2);

    const arb = await (await fetch(`${ctx.baseUrl}/api/v1/arbitrage/ducats?limit=5`)).json();
    assert.equal(arb.ok, true);
    assert.equal(arb.items[0].slug, 'braton_prime_receiver');

    // Ingest Riven comps and evaluate
    const rivenIngest = await fetch(`${ctx.baseUrl}/api/v1/ingest/rivens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        auctions: [
          { weaponSlug: 'torid', buyoutPlat: 500, rolls: 5, positives: ['critical_chance', 'multishot'] },
          { weaponSlug: 'torid', buyoutPlat: 550, rolls: 0, positives: ['damage'] },
          { weaponSlug: 'torid', buyoutPlat: 520, rolls: 3, positives: ['critical_damage'] },
        ],
      }),
    });
    assert.equal(rivenIngest.status, 201);

    const evalRes = await (
      await fetch(`${ctx.baseUrl}/api/v1/rivens/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weaponSlug: 'torid',
          positives: ['critical_chance', 'critical_damage', 'multishot'],
          negative: 'zoom',
          disposition: 1.3,
          rolls: 0,
        }),
      })
    ).json();
    assert.equal(evalRes.ok, true);
    assert.equal(evalRes.valuation.matchedAuctions, 3);
    assert.equal(evalRes.valuation.grade, 'S+');

    const badUri = await fetch(`${ctx.baseUrl}/api/v1/items/%E0%A4%A/summary`);
    assert.equal(badUri.status, 400);
    const badCandlesUri = await fetch(`${ctx.baseUrl}/api/v1/items/%E0%A4%A/candles`);
    assert.equal(badCandlesUri.status, 400);
  } finally {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('aggregateOhlcvCandles strips wash-trade spikes from high/close and evaluateRiven deduplicates stats & normalizes WFM slugs', () => {
  const ts = Date.UTC(2026, 0, 1, 12, 0, 0);
  const ticks = [100, 102, 101, 100, 101, 99999].map((price, idx) => ({
    ts: new Date(ts + idx * 1000).toISOString(),
    price,
    volume: 1,
  }));
  const candles = aggregateOhlcvCandles(ticks, '30d', ts + 60_000);
  assert.equal(candles.length, 1);
  assert.equal(candles[0].open, 100);
  assert.equal(candles[0].high, 102);
  assert.equal(candles[0].low, 100);
  assert.equal(candles[0].close, 101);
  assert.equal(candles[0].median, 101);
  assert.equal(candles[0].outliersRemoved, 1);

  const dup = evaluateRiven({
    weapon: 'torid',
    positives: ['multishot', 'multishot', 'multishot'],
    negative: 'zoom',
    disposition: 1.5,
  });
  const single = evaluateRiven({
    weapon: 'torid',
    positives: ['multishot'],
    negative: 'zoom',
    disposition: 1.5,
  });
  assert.equal(dup.synergyScore, single.synergyScore);
  assert.notEqual(dup.grade, 'S+');

  const wfmSlugs = evaluateRiven({
    weapon: 'mara_detron',
    positives: ['base_damage_/_melee_damage', 'toxin_damage', 'fire_rate_/_attack_speed'],
    negative: 'impact_damage',
    disposition: 1.5,
  });
  const shortSlugs = evaluateRiven({
    weapon: 'mara_detron',
    positives: ['damage', 'toxin', 'fire_rate'],
    negative: 'impact',
    disposition: 1.5,
  });
  assert.equal(wfmSlugs.grade, shortSlugs.grade);
  assert.equal(wfmSlugs.synergyScore, shortSlugs.synergyScore);
  assert.equal(wfmSlugs.breakdown.negativeAssessment, 'harmless_boost');
});

test('flat-market IQR=0 rejects wash-trade spikes and >1M ticks never emit undefined OHLC candles', () => {
  const stats = computeAntiManipulationStats([10, 10, 10, 10, 10, 99999]);
  assert.equal(stats.outliersRemoved, 1);
  assert.equal(stats.max, 10);
  assert.equal(stats.mean, 10);
  assert.equal(stats.median, 10);

  const now = Date.parse('2026-06-10T12:00:00Z');
  const flatCandles = aggregateOhlcvCandles(
    [
      { ts: '2026-06-10T01:00:00Z', platinum: 10 },
      { ts: '2026-06-10T02:00:00Z', platinum: 10 },
      { ts: '2026-06-10T03:00:00Z', platinum: 10 },
      { ts: '2026-06-10T04:00:00Z', platinum: 10 },
      { ts: '2026-06-10T05:00:00Z', platinum: 10 },
      { ts: '2026-06-10T06:00:00Z', platinum: 99999 },
    ],
    '30d',
    now,
  );
  assert.equal(flatCandles.length, 1);
  assert.equal(flatCandles[0].high, 10);
  assert.equal(flatCandles[0].close, 10);
  assert.equal(flatCandles[0].outliersRemoved, 1);

  const hugeCandles = aggregateOhlcvCandles(
    [{ ts: '2026-06-10T01:00:00Z', platinum: 2_000_000, quantity: 3 }],
    '30d',
    now,
  );
  assert.deepEqual(hugeCandles, []);
});
