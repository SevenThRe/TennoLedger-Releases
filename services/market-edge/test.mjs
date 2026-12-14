import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
  aggregateOhlcvCandles,
  calculateOrderbookQuote,
  computeAntiManipulationStats,
  decodePairingCode,
  encapsulatePqcEnvelope,
  encodePairingCode,
  evaluateRiven,
  generateStrongFeedKey,
  normalizeWfmOrders,
  rankDucatArbitrage,
  verifyFeedPayloadPqc,
  verifyPqcPublicIdentity,
} from './model.mjs';
import { createMarketEdgeServer, loadOrBootstrapContributeKey } from './server.mjs';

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

test('self-hosted feed enforces >=32-char tokens, closed default CORS, anti-Sybil slug-only refresh hints, and ETag 304/delta', async () => {
  assert.throws(
    () => createMarketEdgeServer({ logger: null, contributeToken: 'short-weak-key' }),
    /at least 32 characters/,
  );
  assert.throws(
    () => createMarketEdgeServer({ logger: null, readToken: 'too-short' }),
    /at least 32 characters/,
  );

  let clock = Date.parse('2026-12-10T10:00:00Z');
  const adminToken = 'admin-secret-token-for-market-edge-tests';
  const contributeToken = 'clan-contribute-secret-token-123456';
  const app = await start({
    adminToken,
    contributeToken,
    now: () => clock,
  });
  try {
    // 1. Default CORS header must be absent (no wildcard *)
    const healthRes = await fetch(`${app.baseUrl}/health`);
    assert.equal(healthRes.headers.get('access-control-allow-origin'), null);

    // 2. Unauthenticated status probe must not leak contribute authorization
    const anonStatus = await fetch(`${app.baseUrl}/api/v1/feed/status?platform=pc`);
    assert.equal(anonStatus.status, 200);
    assert.equal((await anonStatus.json()).canContribute, false);

    // 3. Authoritative admin ingest populates verified arcane_energize quote
    const ingestRes = await fetch(`${app.baseUrl}/api/v1/ingest/wfm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        platform: 'pc',
        orders: [
          { slug: 'arcane_energize', platinum: 175, quantity: 1, orderType: 'sell', userStatus: 'ingame' },
          { slug: 'arcane_energize', platinum: 215, quantity: 2, orderType: 'sell', userStatus: 'ingame' },
          { slug: 'arcane_energize', platinum: 220, quantity: 3, orderType: 'sell', userStatus: 'ingame' },
          { slug: 'arcane_energize', platinum: 225, quantity: 1, orderType: 'sell', userStatus: 'ingame' },
          { slug: 'arcane_energize', platinum: 200, quantity: 1, orderType: 'buy', userStatus: 'ingame' },
        ],
      }),
    });
    assert.equal(ingestRes.status, 201);
    const rev1 = (await ingestRes.json()).revision;
    assert.ok(rev1 >= 1);

    // 4. Snapshot.json.gz returns gzipped v2 snapshot and honors ETag 304
    const snapRes = await fetch(`${app.baseUrl}/api/v1/feed/snapshot.json.gz?platform=pc`);
    assert.equal(snapRes.status, 200);
    const etag = snapRes.headers.get('etag');
    assert.ok(etag);
    const gzBytes = Buffer.from(await snapRes.arrayBuffer());
    const snapJson = JSON.parse(gunzipSync(gzBytes).toString('utf8'));
    assert.equal(snapJson.schemaVersion, 2);
    assert.equal(snapJson.items.arcane_energize.quote.price, 220);
    assert.match(snapJson.items.arcane_energize.quote.samples[0].sellerId, /^s_[0-9a-f]{10}$/);

    const notModRes = await fetch(`${app.baseUrl}/api/v1/feed/snapshot.json.gz?platform=pc`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(notModRes.status, 304);

    // 5. Sybil poisoning attempt via /api/v1/feed/observations with 5 fake 1p sellers MUST NOT alter authoritative price
    clock += 180_000;
    const sybilRes = await fetch(`${app.baseUrl}/api/v1/feed/observations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${contributeToken}`,
      },
      body: JSON.stringify({
        platform: 'pc',
        observations: [
          {
            slug: 'arcane_energize',
            ordersTop: {
              sell: [1, 2, 3, 4, 5].map(i => ({
                platinum: 1,
                quantity: 5,
                user: { id: `sybil-${i}`, status: 'ingame' },
              })),
              buy: [],
            },
          },
          { slug: 'mesa_prime_set' },
        ],
      }),
    });
    assert.equal(sybilRes.status, 202);
    const sybilJson = await sybilRes.json();
    assert.equal(sybilJson.queued, 2);
    assert.equal(sybilJson.revision, rev1, 'client refresh hints must never mutate authoritative revision or prices');

    // Verify authoritative price stayed 220p (immune to Sybil 1p poisoning)
    const verifySnapRes = await fetch(`${app.baseUrl}/api/v1/feed/snapshot.json.gz?platform=pc`);
    const verifySnap = JSON.parse(gunzipSync(Buffer.from(await verifySnapRes.arrayBuffer())).toString('utf8'));
    assert.equal(verifySnap.items.arcane_energize.quote.price, 220);
    assert.equal(verifySnap.items.mesa_prime_set, undefined);

    // 6. Second authoritative ingest updates delta cleanly
    const ingest2 = await fetch(`${app.baseUrl}/api/v1/ingest/wfm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        platform: 'pc',
        orders: [
          { slug: 'mesa_prime_set', platinum: 80, quantity: 3, orderType: 'sell', userStatus: 'ingame' },
          { slug: 'mesa_prime_set', platinum: 85, quantity: 1, orderType: 'sell', userStatus: 'ingame' },
        ],
      }),
    });
    assert.equal(ingest2.status, 201);
    const deltaRes = await fetch(`${app.baseUrl}/api/v1/feed/delta?platform=pc&since=${rev1}`);
    assert.equal(deltaRes.status, 200);
    const deltaJson = await deltaRes.json();
    assert.equal(deltaJson.itemCount, 1);
    assert.equal(deltaJson.items.mesa_prime_set.quote.price, 80);
    assert.equal(deltaJson.items.arcane_energize, undefined);
  } finally {
    await app.close();
  }
});

test('calculateOrderbookQuote strips high-value isolated bait and anonymizes sellers', () => {
  const quote = calculateOrderbookQuote({
    sell: [
      { platinum: 170, quantity: 1, user: { id: 'raw-user-a', status: 'ingame' } },
      { platinum: 215, quantity: 1, user: { id: 'raw-user-b', status: 'ingame' } },
      { platinum: 220, quantity: 2, user: { id: 'raw-user-c', status: 'ingame' } },
      { platinum: 224, quantity: 1, user: { id: 'raw-user-d', status: 'ingame' } },
    ],
    buy: [{ platinum: 195, quantity: 1, user: { id: 'buyer-x', status: 'ingame' } }],
  });
  assert.equal(quote.price, 220);
  assert.equal(quote.credibleTopBid, 195);
  assert.ok(!JSON.stringify(quote.samples).includes('raw-user-a'));
});

test('PQC ML-DSA-65 signed snapshots, ML-KEM-768+AES-256-GCM encrypted auth/observations, anti-replay, and auto-bootstrapped key persistence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'market-edge-pqc-'));
  const dbPath = join(dir, 'market.sqlite');
  const keyFilePath = join(dir, 'market-edge.key');
  const pqcKeyFilePath = join(dir, 'market-edge-pqc.json');
  let clock = Date.parse('2026-12-10T12:00:00Z');
  const readToken = generateStrongFeedKey();
  const adminToken = generateStrongFeedKey();

  const booted = loadOrBootstrapContributeKey(keyFilePath);
  assert.equal(booted.created, true);
  assert.ok(booted.key.startsWith('tlk_') && booted.key.length >= 44);
  assert.equal(loadOrBootstrapContributeKey(keyFilePath).key, booted.key);

  const app = await start({
    dbPath,
    keyFilePath,
    pqcKeyFilePath,
    autoBootstrapKey: true,
    readToken,
    adminToken,
    now: () => clock,
  });
  try {
    // 1. Public PQC key endpoint works before read auth so zero-Bearer ML-KEM handshake succeeds
    const keysRes = await fetch(`${app.baseUrl}/api/v1/feed/pqc-keys`);
    assert.equal(keysRes.status, 200);
    const keysBody = await keysRes.json();
    assert.equal(verifyPqcPublicIdentity(keysBody.pqc), true);

    // 2. Unauthenticated status returns 401 while still advertising PQC public keys
    const unauthStatus = await fetch(`${app.baseUrl}/api/v1/feed/status?platform=pc`);
    assert.equal(unauthStatus.status, 401);

    // 3. Status authenticated via X-TL-PQC-Envelope without plaintext Bearer header
    const readEnv = encapsulatePqcEnvelope(
      {
        authKey: readToken,
        tsMs: clock,
        jti: 'jti_status_read_0001_valid',
        purpose: 'feed-read',
      },
      keysBody.pqc,
    );
    const pqcStatusRes = await fetch(`${app.baseUrl}/api/v1/feed/status?platform=pc`, {
      headers: {
        'X-TL-PQC-Envelope': Buffer.from(JSON.stringify(readEnv), 'utf8').toString('base64'),
      },
    });
    assert.equal(pqcStatusRes.status, 200);
    const pqcStatusJson = await pqcStatusRes.json();
    assert.equal(pqcStatusJson.pqc.keyId, keysBody.pqc.keyId);

    // Replaying the exact same X-TL-PQC-Envelope MUST be rejected (401)
    const replayStatusRes = await fetch(`${app.baseUrl}/api/v1/feed/status?platform=pc`, {
      headers: {
        'X-TL-PQC-Envelope': Buffer.from(JSON.stringify(readEnv), 'utf8').toString('base64'),
      },
    });
    assert.equal(replayStatusRes.status, 401);

    // 4. Ingest an item and verify ML-DSA-65 signature on snapshot & tamper detection
    const ingestRes = await fetch(`${app.baseUrl}/api/v1/ingest/wfm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        platform: 'pc',
        orders: [
          { slug: 'glaive_prime_set', platinum: 140, quantity: 3, orderType: 'sell', userStatus: 'ingame' },
          { slug: 'glaive_prime_set', platinum: 145, quantity: 2, orderType: 'sell', userStatus: 'ingame' },
        ],
      }),
    });
    assert.equal(ingestRes.status, 201);

    const snapEnv = encapsulatePqcEnvelope(
      {
        authKey: readToken,
        tsMs: clock,
        jti: 'jti_snap_read_0002_valid',
        purpose: 'feed-read',
      },
      keysBody.pqc,
    );
    const snapRes = await fetch(`${app.baseUrl}/api/v1/feed/snapshot?platform=pc`, {
      headers: {
        'X-TL-PQC-Envelope': Buffer.from(JSON.stringify(snapEnv), 'utf8').toString('base64'),
      },
    });
    assert.equal(snapRes.status, 200);
    const snapJson = await snapRes.json();
    assert.equal(verifyFeedPayloadPqc(snapJson, keysBody.pqc.dsaPublicKeyB64), true);

    const tampered = structuredClone(snapJson);
    tampered.items.glaive_prime_set.quote.price = 1;
    assert.equal(verifyFeedPayloadPqc(tampered, keysBody.pqc.dsaPublicKeyB64), false);

    // 5. Post-quantum encrypted observations uplink using auto-bootstrapped contribute key
    const obsEnv = encapsulatePqcEnvelope(
      {
        authKey: booted.key,
        tsMs: clock,
        jti: 'jti_obs_contrib_0003_valid',
        purpose: 'feed-contribute',
        platform: 'pc',
        slugs: ['nikana_prime_set', 'volt_prime_set'],
      },
      keysBody.pqc,
    );
    const obsRes = await fetch(`${app.baseUrl}/api/v1/feed/pqc-observations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json;charset=UTF-8' },
      body: JSON.stringify({ envelope: obsEnv }),
    });
    assert.equal(obsRes.status, 202);
    const obsJson = await obsRes.json();
    assert.equal(obsJson.pqcProtected, true);
    assert.equal(obsJson.queued, 2);

    // Replay of PQC observation envelope MUST be rejected
    const replayObsRes = await fetch(`${app.baseUrl}/api/v1/feed/pqc-observations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json;charset=UTF-8' },
      body: JSON.stringify({ envelope: obsEnv }),
    });
    assert.equal(replayObsRes.status, 401);
  } finally {
    await app.close();
  }

  // 6. Restarting server preserves persistent PQC keyId & auto-bootstrapped key
  const app2 = await start({
    dbPath,
    keyFilePath,
    pqcKeyFilePath,
    autoBootstrapKey: true,
    now: () => clock,
  });
  try {
    assert.equal(app2.server.pqcPublicIdentity.keyId, app.server.pqcPublicIdentity.keyId);
  } finally {
    await app2.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('install.sh preserves strict LF line endings, passes bash -n, and blocks invalid domain/port/key injections', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const scriptPath = join(here, 'install.sh');
  const raw = readFileSync(scriptPath);
  assert.equal(raw.includes(0x0d), false, 'install.sh must use strict LF line endings for curl | bash');

  const bashCandidates = ['C:\\Program Files\\Git\\bin\\bash.exe', '/bin/bash', '/usr/bin/bash'];
  const bashBin = bashCandidates.find(p => existsSync(p));
  if (!bashBin) return;

  execFileSync(bashBin, ['-n', scriptPath], { stdio: 'pipe' });
  const dryOut = execFileSync(
    bashBin,
    [scriptPath, '--dry-run', '--domain', 'https://Market.Clan.Example.com/', '--private-read'],
    { encoding: 'utf8', stdio: 'pipe' },
  );
  assert.match(dryOut, /Endpoint\s+:\s+https:\/\/market\.clan\.example\.com/);
  assert.match(dryOut, /Auto-Start\s+:\s+enabled on boot/);

  const ipDryOut = execFileSync(
    bashBin,
    [scriptPath, '--dry-run', '--ip', 'auto', '--port', '8799'],
    { encoding: 'utf8', stdio: 'pipe' },
  );
  assert.match(ipDryOut, /Endpoint\s+:\s+https:\/\/203\.0\.113\.10:8799/);
  assert.match(ipDryOut, /Direct IP TLS 1\.3 \+ Dedicated Pinned CA/);
  assert.match(ipDryOut, /Auto-Start\s+:\s+enabled on boot/);

  const k = generateStrongFeedKey();
  const fakeDer = Buffer.from('3082010a0282010100', 'hex');
  const code = encodePairingCode({ url: 'https://47.100.20.30:8791', authKey: k, caCertDer: fakeDer });
  const decoded = decodePairingCode(code);
  assert.equal(decoded.url, 'https://47.100.20.30:8791');
  assert.equal(decoded.authKey, k);
  assert.equal(decoded.caCertDer.equals(fakeDer), true);

  assert.throws(() =>
    execFileSync(
      bashBin,
      [scriptPath, '--dry-run', '--domain', 'market.example.com', '--ip', '47.100.20.30'],
      { stdio: 'pipe' },
    ),
  );
  assert.throws(() =>
    execFileSync(bashBin, [scriptPath, '--dry-run', '--domain', 'evil.com; rm -rf /'], {
      stdio: 'pipe',
    }),
  );
  assert.throws(() =>
    execFileSync(bashBin, [scriptPath, '--dry-run', '--port', '70000'], { stdio: 'pipe' }),
  );
  assert.throws(() =>
    execFileSync(bashBin, [scriptPath, '--dry-run', '--key', 'too-short-key'], { stdio: 'pipe' }),
  );
  const ipv6DryOut = execFileSync(
    bashBin,
    [scriptPath, '--dry-run', '--ip', '[2001:db8::1]', '--port', '8791'],
    { encoding: 'utf8', stdio: 'pipe' },
  );
  assert.match(ipv6DryOut, /Endpoint\s+:\s+https:\/\/\[2001:db8::1\]:8791/);
  assert.throws(() =>
    execFileSync(bashBin, [scriptPath, '--dry-run', '--ip', 'deadbeef'], { stdio: 'pipe' }),
  );
  assert.throws(() =>
    execFileSync(bashBin, [scriptPath, '--dry-run', '--ip', '999.0.0.1'], { stdio: 'pipe' }),
  );
  assert.throws(() =>
    execFileSync(bashBin, [scriptPath, '--dry-run', '--ip', '192.168.01.1'], { stdio: 'pipe' }),
  );
});

test('PQC purpose separation, pre-auth replay immunity, public-read jti consumption, and fail-closed replay capacity', async () => {
  let clock = Date.parse('2026-12-10T12:00:00Z');
  const readToken = generateStrongFeedKey();
  const contributeToken = generateStrongFeedKey();
  const sharedApp = await start({
    readToken,
    contributeToken,
    maxSeenPqcJti: 3,
    now: () => clock,
  });
  try {
    const pqc = sharedApp.server.pqcPublicIdentity;
    const mkHdr = payload =>
      Buffer.from(JSON.stringify(encapsulatePqcEnvelope(payload, pqc)), 'utf8').toString('base64');

    // 1. Unauthorized token or wrong/blank purpose must fail BEFORE consuming jti
    const wrongKeyHdr = mkHdr({
      authKey: 'wrong_key_01234567890123456789012345',
      tsMs: clock,
      jti: 'jti_poison_attempt_01',
      purpose: 'feed-read',
    });
    assert.equal(
      (await fetch(`${sharedApp.baseUrl}/api/v1/feed/status?platform=pc`, { headers: { 'X-TL-PQC-Envelope': wrongKeyHdr } })).status,
      401,
    );

    const wrongPurposeHdr = mkHdr({
      authKey: readToken,
      tsMs: clock,
      jti: 'jti_wrong_purpose_01',
      purpose: 'feed-contribute',
    });
    assert.equal(
      (await fetch(`${sharedApp.baseUrl}/api/v1/feed/status?platform=pc`, { headers: { 'X-TL-PQC-Envelope': wrongPurposeHdr } })).status,
      401,
    );

    const blankPurposeRes = await fetch(`${sharedApp.baseUrl}/api/v1/feed/pqc-observations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        envelope: encapsulatePqcEnvelope(
          { authKey: contributeToken, tsMs: clock, jti: 'jti_blank_purpose_01', purpose: '', slugs: ['volt_prime_set'] },
          pqc,
        ),
      }),
    });
    assert.equal(blankPurposeRes.status, 401);

    // 2. Same jti previously sent with wrong purpose/key was NOT poisoned into seenPqcJti, and valid purpose succeeds once
    const goodSameJtiHdr = mkHdr({
      authKey: readToken,
      tsMs: clock,
      jti: 'jti_poison_attempt_01',
      purpose: 'feed-read',
    });
    assert.equal(
      (await fetch(`${sharedApp.baseUrl}/api/v1/feed/status?platform=pc`, { headers: { 'X-TL-PQC-Envelope': goodSameJtiHdr } })).status,
      200,
    );

    // 3. Fill replay cache to capacity (3 live entries total: jti_poison_attempt_01 + 2 more)
    const liveHdr2 = mkHdr({ authKey: readToken, tsMs: clock, jti: 'jti_live_slot_00002', purpose: 'feed-read' });
    const liveHdr3 = mkHdr({ authKey: readToken, tsMs: clock, jti: 'jti_live_slot_00003', purpose: 'feed-read' });
    assert.equal(
      (await fetch(`${sharedApp.baseUrl}/api/v1/feed/status?platform=pc`, { headers: { 'X-TL-PQC-Envelope': liveHdr2 } })).status,
      200,
    );
    assert.equal(
      (await fetch(`${sharedApp.baseUrl}/api/v1/feed/status?platform=pc`, { headers: { 'X-TL-PQC-Envelope': liveHdr3 } })).status,
      200,
    );

    // 4. Fourth distinct unexpired envelope MUST fail closed (503) rather than evicting live jti entries
    const overflowHdr = mkHdr({ authKey: readToken, tsMs: clock, jti: 'jti_live_slot_00004', purpose: 'feed-read' });
    assert.equal(
      (await fetch(`${sharedApp.baseUrl}/api/v1/feed/status?platform=pc`, { headers: { 'X-TL-PQC-Envelope': overflowHdr } })).status,
      503,
    );
    // Live entry #1 is still in cache and rejected as replay (within window -> 401)
    assert.equal(
      (await fetch(`${sharedApp.baseUrl}/api/v1/feed/status?platform=pc`, { headers: { 'X-TL-PQC-Envelope': goodSameJtiHdr } })).status,
      401,
    );

    // 5. Advance past 240s expiry window -> expired entries evict and new valid request succeeds
    clock += 245_000;
    const afterExpiryHdr = mkHdr({ authKey: readToken, tsMs: clock, jti: 'jti_after_expiry_005', purpose: 'feed-read' });
    assert.equal(
      (await fetch(`${sharedApp.baseUrl}/api/v1/feed/status?platform=pc`, { headers: { 'X-TL-PQC-Envelope': afterExpiryHdr } })).status,
      200,
    );
  } finally {
    await sharedApp.close();
  }

  // 6. Public-read server (!readToken) still consumes jti when X-TL-PQC-Envelope is attached and rejects cross-endpoint replay
  const pubApp = await start({ readToken: '', contributeToken, now: () => clock });
  try {
    const pqc = pubApp.server.pqcPublicIdentity;
    const readHdr = Buffer.from(
      JSON.stringify(
        encapsulatePqcEnvelope(
          { authKey: contributeToken, tsMs: clock, jti: 'jti_pub_read_00001', purpose: 'feed-read' },
          pqc,
        ),
      ),
      'utf8',
    ).toString('base64');
    assert.equal(
      (await fetch(`${pubApp.baseUrl}/api/v1/feed/snapshot?platform=pc`, { headers: { 'X-TL-PQC-Envelope': readHdr } })).status,
      200,
    );
    // Replaying same read envelope on /snapshot or /observations is rejected
    assert.equal(
      (await fetch(`${pubApp.baseUrl}/api/v1/feed/snapshot?platform=pc`, { headers: { 'X-TL-PQC-Envelope': readHdr } })).status,
      401,
    );
    assert.equal(
      (
        await fetch(`${pubApp.baseUrl}/api/v1/feed/observations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-TL-PQC-Envelope': readHdr },
          body: JSON.stringify({ platform: 'pc', slugs: ['volt_prime_set'] }),
        })
      ).status,
      401,
    );
  } finally {
    await pubApp.close();
  }
});

test('normalizeWfmOrders & calculateOrderbookQuote filter base variants, support intact relics, deduplicate sellers, and divide by perTrade', async () => {
  const normalized = normalizeWfmOrders([
    { slug: 'primed_flow', platinum: 450, quantity: 1, rank: 10, orderType: 'sell', user: { id: 'u1', status: 'ingame' } },
    { slug: 'primed_flow', platinum: 25, quantity: 1, rank: 0, orderType: 'sell', user: { id: 'u2', status: 'ingame' } },
    { slug: 'axi_a1_relic', platinum: 90, quantity: 1, subtype: 'radiant', orderType: 'sell', user: { id: 'u3', status: 'ingame' } },
    { slug: 'axi_a1_relic', platinum: 10, quantity: 1, subtype: 'intact', orderType: 'sell', user: { id: 'u4', status: 'ingame' } },
    { slug: 'axi_a1_relic', platinum: 12, quantity: 1, subtype: 'Intact', orderType: 'sell', user: { id: 'u5', status: 'ingame' } },
    { slug: 'requiem_mod', platinum: 20, quantity: 1, charges: 1, orderType: 'sell', user: { id: 'u6', status: 'ingame' } },
    { slug: 'requiem_mod', platinum: 14, quantity: 1, charges: 3, orderType: 'sell', user: { id: 'u7', status: 'ingame' } },
    { slug: 'ayatan_anasa', platinum: 15, quantity: 1, amberStars: 2, orderType: 'sell', user: { id: 'u8', status: 'ingame' } },
    { slug: 'bulk_parts', platinum: 50, quantity: 10, perTrade: 5, orderType: 'sell', user: { id: 'same_seller', status: 'ingame' } },
    { slug: 'bulk_parts', platinum: 60, quantity: 10, perTrade: 5, orderType: 'sell', user: { id: 'same_seller', status: 'ingame' } },
    { slug: 'hidden_item', platinum: 5, quantity: 1, visible: false, orderType: 'sell', user: { id: 'u9', status: 'ingame' } },
  ]);

  assert.deepEqual(
    normalized.map(o => o.slug),
    ['primed_flow', 'axi_a1_relic', 'axi_a1_relic', 'requiem_mod', 'bulk_parts', 'bulk_parts'],
  );
  assert.equal(normalized[4].unitPrice, 10);
  assert.equal(normalized[4].packPlatinum, 50);
  assert.equal(normalized[4].perTrade, 5);
  assert.equal(normalized[4].sellerId, 'same_seller');

  // Quote from normalized orders does NOT double-divide and deduplicates same_seller
  const bulkQuote = calculateOrderbookQuote(normalized.filter(o => o.slug === 'bulk_parts'));
  assert.equal(bulkQuote.price, 10);
  assert.equal(bulkQuote.sampleCount, 1);
  assert.equal(bulkQuote.samples[0].platinum, 50);
  assert.equal(bulkQuote.samples[0].perTrade, 5);

  // Intact Void Relic pricing ignores radiant
  const relicQuote = calculateOrderbookQuote([
    { platinum: 90, quantity: 1, subtype: 'radiant', orderType: 'sell', user: { id: 'r1', status: 'ingame' } },
    { platinum: 10, quantity: 1, subtype: 'intact', orderType: 'sell', user: { id: 'r2', status: 'ingame' } },
    { platinum: 12, quantity: 1, subtype: 'Intact', orderType: 'sell', user: { id: 'r3', status: 'ingame' } },
  ]);
  assert.equal(relicQuote.price, 11);
  assert.equal(relicQuote.sampleCount, 2);

  // HTTP /api/v1/ingest/wfm drops rank:10 orders so maxed rank never pollutes base snapshots
  const adminToken = generateStrongFeedKey();
  const app = await start({ adminToken });
  try {
    const ingestRes = await fetch(`${app.baseUrl}/api/v1/ingest/wfm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        platform: 'pc',
        orders: [
          { slug: 'primed_flow', platinum: 500, quantity: 1, rank: 10, orderType: 'sell', user: { id: 'm1', status: 'ingame' } },
          { slug: 'primed_flow', platinum: 30, quantity: 1, rank: 0, orderType: 'sell', user: { id: 'm2', status: 'ingame' } },
          { slug: 'primed_flow', platinum: 32, quantity: 1, rank: 0, orderType: 'sell', user: { id: 'm3', status: 'ingame' } },
        ],
      }),
    });
    assert.equal(ingestRes.status, 201);
    const snap = await (await fetch(`${app.baseUrl}/api/v1/feed/snapshot?platform=pc`)).json();
    assert.equal(snap.items.primed_flow.quote.price, 31);
  } finally {
    await app.close();
  }
});

test('delta sync enforces minTrackedRevision, stale-above-head, pqcKeyId, and instanceId reset detection', async () => {
  const adminToken = generateStrongFeedKey();
  const app = await start({ adminToken, minTrackedRevision: { pc: 3 } });
  try {
    for (const platPrice of [10, 11, 12, 13]) {
      const r = await fetch(`${app.baseUrl}/api/v1/ingest/wfm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          platform: 'pc',
          orders: [{ slug: 'volt_prime_set', platinum: platPrice, quantity: 1, orderType: 'sell', user: { id: `u_${platPrice}`, status: 'ingame' } }],
        }),
      });
      assert.equal(r.status, 201);
    }

    const pqcId = app.server.pqcPublicIdentity.keyId;
    const instId = app.server.instanceId;

    // Below minTrackedRevision (since=2 < 3) -> fullResetRequired: true
    const belowMin = await (
      await fetch(`${app.baseUrl}/api/v1/feed/delta?platform=pc&since=2&pqcKeyId=${pqcId}&instanceId=${instId}`)
    ).json();
    assert.equal(belowMin.fullResetRequired, true);

    // Stale-above-head (since=99 > 4) -> fullResetRequired: true
    const aboveHead = await (
      await fetch(`${app.baseUrl}/api/v1/feed/delta?platform=pc&since=99&pqcKeyId=${pqcId}&instanceId=${instId}`)
    ).json();
    assert.equal(aboveHead.fullResetRequired, true);

    // pqcKeyId mismatch -> fullResetRequired: true
    const badPqc = await (
      await fetch(`${app.baseUrl}/api/v1/feed/delta?platform=pc&since=3&pqcKeyId=pqc_wrong&instanceId=${instId}`)
    ).json();
    assert.equal(badPqc.fullResetRequired, true);

    // instanceId mismatch -> fullResetRequired: true
    const badInst = await (
      await fetch(`${app.baseUrl}/api/v1/feed/delta?platform=pc&since=3&pqcKeyId=${pqcId}&instanceId=other_inst`)
    ).json();
    assert.equal(badInst.fullResetRequired, true);

    // Exact match at since=3 returns revision 4 delta
    const okDelta = await (
      await fetch(`${app.baseUrl}/api/v1/feed/delta?platform=pc&since=3&pqcKeyId=${pqcId}&instanceId=${instId}`)
    ).json();
    assert.equal(okDelta.fullResetRequired, false);
    assert.equal(okDelta.itemCount, 1);
    assert.equal(okDelta.items.volt_prime_set.quote.price, 13);
    assert.equal(okDelta.instanceId, instId);
  } finally {
    await app.close();
  }
});

test('adaptive poller queries all scheduled platforms with Platform/Crossplay headers and ?rank=0/?subtype=intact', async () => {
  const seenCalls = [];
  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    if (u === 'https://api.warframe.market/v2/items') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            { slug: 'primed_continuity', maxRank: 10, tags: ['mod'], i18n: { en: { name: 'Primed Continuity' } } },
            { slug: 'axi_a1_relic', subtypes: ['intact', 'exceptional', 'flawless', 'radiant'], tags: ['relic'], i18n: { en: { name: 'Axi A1 Relic' } } },
          ],
        }),
      };
    }
    seenCalls.push({ url: u, headers: init.headers || {} });
    const isPs4 = init.headers?.Platform === 'ps4';
    const platPrice = isPs4 ? 55 : 40;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          sell: [
            { platinum: platPrice, quantity: 2, user: { id: `p1_${platPrice}`, status: 'ingame' } },
            { platinum: platPrice + 2, quantity: 1, user: { id: `p2_${platPrice}`, status: 'ingame' } },
          ],
          buy: [],
        },
      }),
    };
  };

  let clock = Date.parse('2026-12-10T12:00:00Z');
  const app = await start({
    enablePoller: true,
    pollPlatforms: ['pc', 'ps4'],
    pollIntervalMs: 380,
    fetchImpl: mockFetch,
    now: () => clock,
  });
  try {
    // Advance virtual clock slightly after initial catalog seed jitter & let poller drain 4 jobs
    const deadline = Date.now() + 5000;
    while (seenCalls.length < 4 && Date.now() < deadline) {
      clock += 6000;
      await new Promise(r => setTimeout(r, 80));
    }
    assert.ok(seenCalls.length >= 4, `expected >= 4 /top polls, saw ${seenCalls.length}`);
    const contCall = seenCalls.find(c => c.url.includes('primed_continuity'));
    const relicCall = seenCalls.find(c => c.url.includes('axi_a1_relic'));
    assert.ok(contCall && contCall.url.endsWith('/top?rank=0'));
    assert.ok(relicCall && relicCall.url.endsWith('/top?subtype=intact'));
    assert.ok(seenCalls.some(c => c.headers.Platform === 'pc' && c.headers.Crossplay === 'true'));
    assert.ok(seenCalls.some(c => c.headers.Platform === 'ps4' && c.headers.Crossplay === 'true'));

    const ps4Snap = await (await fetch(`${app.baseUrl}/api/v1/feed/snapshot?platform=ps4`)).json();
    assert.ok(ps4Snap.itemCount >= 1);
  } finally {
    await app.close();
  }
});

test('install.sh verifies IPv4/IPv6 SAN canonicalization, umask-safe TLS perms, .env escaping, reinstall token preservation, and pairing JSON escaping', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const scriptPath = join(here, 'install.sh');
  const bashCandidates = ['C:\\Program Files\\Git\\bin\\bash.exe', '/bin/bash', '/usr/bin/bash'];
  const bashBin = bashCandidates.find(p => existsSync(p));
  if (!bashBin) return;

  const tmp = await mkdtemp(join(tmpdir(), 'tl-install-unit-'));
  try {
    const out = execFileSync(
      bashBin,
      [
        '-euo',
        'pipefail',
        '-c',
        `
        export TL_INSTALL_LIB_ONLY=1
        source "$1"
        INSTALL_DIR="$2"

        # 1. PQC capability check
        node_supports_pqc "$(command -v node)"

        # 2. Strict IPv4 / IPv6 & canonical SAN matching
        is_valid_ipv4 "203.0.113.10"
        ! is_valid_ipv4 "192.168.01.1"
        ! is_valid_ipv4 "256.1.1.1"
        is_valid_ipv6 "2001:db8::1"
        is_valid_ipv6 "::ffff:192.0.2.1"
        ! is_valid_ipv6 "deadbeef"
        ! is_valid_ipv6 "2001:db8:::1"
        [ "$(canonical_ip '2001:0db8:0000:0000::0001')" = "2001:DB8:0:0:0:0:0:1" ]

        # 3. Umask 077 cert gen + exact SAN check (192.168.1.100 must NOT match 192.168.1.1)
        umask 077
        generate_ip_tls_certs "192.168.1.100"
        san_has_ip "\${INSTALL_DIR}/tls/server.crt" "192.168.1.100"
        ! san_has_ip "\${INSTALL_DIR}/tls/server.crt" "192.168.1.1"
        [ "$(stat -c '%a' "\${INSTALL_DIR}/tls")" = "755" ]
        [ "$(stat -c '%a' "\${INSTALL_DIR}/tls/server.key")" = "644" ]
        [ "$(stat -c '%a' "\${INSTALL_DIR}/tls/ca.key")" = "600" ]

        # Regenerate for IPv6 and verify IP:::1 SAN & canonical compressed/expanded match
        generate_ip_tls_certs "2001:db8::1"
        san_has_ip "\${INSTALL_DIR}/tls/server.crt" "2001:0db8:0:0:0:0:0:1"
        san_has_ip "\${INSTALL_DIR}/tls/server.crt" "::1"

        # 4. .env special-character roundtrip + reinstall MARKET_READ_TOKEN preservation
        CUSTOM_KEY='tlk_secret_with_$dollar_#hash_"dq"_'\''sq'\''_\\bs_0123456789'
        PRIVATE_READ="true"
        EXPLICIT_PRIVATE_READ="1"
        PUBLIC_IP="2001:db8::1"
        MODE="docker"
        load_or_init_env_secrets
        got_contrib="$(read_env_val MARKET_CONTRIBUTE_TOKEN)"
        got_read="$(read_env_val MARKET_READ_TOKEN)"
        [ "$got_contrib" = "$CUSTOM_KEY" ]
        [ "$got_read" = "$CUSTOM_KEY" ]

        # Simulate --yes reinstall without --private-read / --public-read: MARKET_READ_TOKEN must be preserved
        CUSTOM_KEY=""
        PRIVATE_READ="false"
        EXPLICIT_PRIVATE_READ="0"
        load_or_init_env_secrets
        [ "$(read_env_val MARKET_READ_TOKEN)" = "$got_read" ]

        # Simulate --public-read: MARKET_READ_TOKEN is cleared
        EXPLICIT_PRIVATE_READ="1"
        load_or_init_env_secrets
        [ -z "$(read_env_val MARKET_READ_TOKEN)" ]

        # 5. Pairing JSON escaping
        build_pairing_code 'https://[2001:db8::1]:8791' 'tlk_quote"and\\slash_012345678901234567890123' "\${INSTALL_DIR}/tls/ca.crt"
        `,
        'install-unit-test',
        scriptPath,
        tmp,
      ],
      { encoding: 'utf8', stdio: 'pipe' },
    ).trim();

    const pairingCode = out.split(/\r?\n/).pop();
    const decoded = decodePairingCode(pairingCode);
    assert.equal(decoded.url, 'https://[2001:db8::1]:8791');
    assert.equal(decoded.authKey, 'tlk_quote"and\\slash_012345678901234567890123');
    assert.ok(decoded.caCertDer.length > 100);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('install.sh validate_inputs rejects multiline domain, key, port, and IP injection payloads', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const scriptPath = join(here, 'install.sh');
  const bashCandidates = ['C:\\Program Files\\Git\\bin\\bash.exe', '/bin/bash', '/usr/bin/bash'];
  const bashBin = bashCandidates.find(p => existsSync(p));
  if (!bashBin) return;

  execFileSync(
    bashBin,
    [
      '-euo',
      'pipefail',
      '-c',
      `
      export TL_INSTALL_LIB_ONLY=1
      source "$1"

      # Multiline domain must be rejected (prevents Caddyfile directive injection)
      ! ( DOMAIN=$'market.example.com\\n}\\nexec evil'; validate_inputs ) 2>/dev/null
      ! ( DOMAIN=$'market.example.com\\r\\nfoo'; validate_inputs ) 2>/dev/null

      # Multiline CUSTOM_KEY must be rejected
      ! ( CUSTOM_KEY=$'tlk_01234567890123456789012345678901\\nEVIL=1'; validate_inputs ) 2>/dev/null

      # Multiline PORT and PUBLIC_IP must be rejected
      ! ( PORT=$'8791\\n9999'; validate_inputs ) 2>/dev/null
      ! ( PUBLIC_IP=$'203.0.113.10\\n127.0.0.1'; validate_inputs ) 2>/dev/null

      # Backslash escapes must not be interpreted by awk in IP validators
      ! is_valid_ipv4 '203.0.113.\\61'
      ! is_valid_ipv6 '2001:db8::\\61'

      # Valid single-line inputs still pass
      ( DOMAIN="market.example.com"; PORT="8791"; CUSTOM_KEY="tlk_01234567890123456789012345678901"; validate_inputs )
      `,
      'install-injection-test',
      scriptPath,
    ],
    { encoding: 'utf8', stdio: 'pipe' },
  );
});


