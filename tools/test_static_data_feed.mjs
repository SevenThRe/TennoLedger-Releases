import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify as cryptoVerify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  canonicalJson,
  generateEd25519Keypair,
  verifyManifestSignature,
} from '../services/refpack-pipeline/model.mjs';
import {
  buildMarketStaticFeed,
  buildRefpackStaticFeed,
  fetchLiveWfmBatch,
  mergeRollingMarketHistory,
  parseArgs,
  readGzipJson,
  writeStaticFeedBundle,
} from './build-static-data-feed.mjs';

test('static data feed builds anti-manipulation market snapshot, rolling OHLCV history, signed refpack delta, and valid SHA256SUMS', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tennoledger-static-feed-'));
  try {
    const keypair = generateEd25519Keypair();
    const day1Fixture = path.join(tmp, 'day1.json');
    const day2Fixture = path.join(tmp, 'day2.json');
    const out1 = path.join(tmp, 'out1');
    const out2 = path.join(tmp, 'out2');

    writeFileSync(
      day1Fixture,
      JSON.stringify({
        itemsMeta: {
          mesa_prime_set: { name: 'Mesa Prime Set', ducats: 200 },
          arcane_energize: { name: 'Arcane Energize', ducats: 0 },
        },
        ordersBySlug: {
          mesa_prime_set: [
            { platinum: 80, orderType: 'sell', userStatus: 'ingame' },
            { platinum: 82, orderType: 'sell', userStatus: 'ingame' },
            { platinum: 84, orderType: 'sell', userStatus: 'ingame' },
            { platinum: 85, orderType: 'sell', userStatus: 'ingame' },
            { platinum: 9999, orderType: 'sell', userStatus: 'ingame' }, // wash-trade outlier
            { platinum: 72, orderType: 'buy', userStatus: 'ingame' },
          ],
          arcane_energize: [
            { platinum: 450, orderType: 'sell', userStatus: 'ingame' },
            { platinum: 460, orderType: 'sell', userStatus: 'online' },
            { platinum: 470, orderType: 'sell', userStatus: 'ingame' },
            { platinum: 400, orderType: 'sell', userStatus: 'offline' }, // ignored
          ],
        },
        catalogItems: [
          { id: '/Lotus/AshPrime', name: 'Ash Prime', zh: 'Ash Prime', category: 'warframe', prime: true, vaulted: true, masteryReq: 0 },
          { id: '/Lotus/MesaPrime', name: 'Mesa Prime', zh: 'Mesa Prime', category: 'warframe', prime: true, vaulted: true, masteryReq: 2 },
        ],
      }),
    );

    const res1 = await writeStaticFeedBundle({
      mode: 'all',
      outDir: out1,
      fixturePath: day1Fixture,
      signingKeyPem: keypair.privateKeyPem,
      nowIso: '2026-12-03T12:00:00.000Z',
    });

    assert.equal(res1.files.market.itemCount, 2);
    assert.equal(res1.files.refpack.counts.added, 2);

    const snap1 = readGzipJson(path.join(out1, 'market-snapshot.json.gz'));
    assert.equal(snap1.items.mesa_prime_set.outliersRemoved, 1);
    assert.ok(snap1.items.mesa_prime_set.medianPlat < 100);
    assert.equal(snap1.ducatArbitrage.length, 1);
    assert.equal(snap1.ducatArbitrage[0].slug, 'mesa_prime_set');

    const refEnv1 = JSON.parse(readFileSync(path.join(out1, 'refpack-manifest.json'), 'utf8'));
    assert.equal(verifyManifestSignature(refEnv1.manifest, refEnv1.signature, keypair.publicKeyPem).valid, true);
    assert.equal(
      verifyManifestSignature({ ...refEnv1.manifest, version: 'tampered' }, refEnv1.signature, keypair.publicKeyPem).valid,
      false,
    );

    // Day 2 rolls forward history & computes minimal hotfix delta (1 updated, 1 added, 0 removed)
    writeFileSync(
      day2Fixture,
      JSON.stringify({
        itemsMeta: {
          mesa_prime_set: { name: 'Mesa Prime Set', ducats: 200 },
        },
        ordersBySlug: {
          mesa_prime_set: [
            { platinum: 90, orderType: 'sell', userStatus: 'ingame' },
            { platinum: 92, orderType: 'sell', userStatus: 'ingame' },
            { platinum: 94, orderType: 'sell', userStatus: 'ingame' },
            { platinum: 95, orderType: 'sell', userStatus: 'ingame' },
          ],
        },
        catalogItems: [
          { id: '/Lotus/AshPrime', name: 'Ash Prime', zh: 'Ash Prime', category: 'warframe', prime: true, vaulted: false, masteryReq: 0 },
          { id: '/Lotus/MesaPrime', name: 'Mesa Prime', zh: 'Mesa Prime', category: 'warframe', prime: true, vaulted: true, masteryReq: 2 },
          { id: '/Lotus/SevagothPrime', name: 'Sevagoth Prime', zh: 'Sevagoth Prime', category: 'warframe', prime: true, vaulted: false, masteryReq: 0 },
        ],
      }),
    );

    const res2 = await writeStaticFeedBundle({
      mode: 'all',
      outDir: out2,
      fixturePath: day2Fixture,
      prevSnapshotPath: path.join(out1, 'market-snapshot.json.gz'),
      prevHistoryPath: path.join(out1, 'market-history.json.gz'),
      prevRefpackPath: path.join(out1, 'refpack-snapshot.json.gz'),
      signingKeyPem: keypair.privateKeyPem,
      nowIso: '2026-12-04T12:00:00.000Z',
    });

    const snap2 = readGzipJson(path.join(out2, 'market-snapshot.json.gz'));
    assert.equal(snap2.schemaVersion, 2);
    assert.equal(snap2.items.mesa_prime_set.quote.price, 92);
    // Rolling merge retains <24h arcane_energize from prior snapshot even though day2 only sampled mesa_prime_set
    assert.equal(snap2.items.arcane_energize.quote.price, 460);

    assert.equal(res2.files.refpack.counts.added, 1);
    assert.equal(res2.files.refpack.counts.updated, 1);
    assert.equal(res2.files.refpack.counts.removed, 0);

    const hist2 = readGzipJson(path.join(out2, 'market-history.json.gz'));
    assert.equal(hist2.candles.mesa_prime_set.length, 2);
    assert.equal(hist2.candles.mesa_prime_set[0].day, '2026-12-03');
    assert.equal(hist2.candles.mesa_prime_set[1].day, '2026-12-04');
    // Unrefreshed item's prior history is preserved cleanly
    assert.equal(hist2.candles.arcane_energize.length, 1);

    // Verify every file listed in DATA_SHA256SUMS.txt matches its SHA-256 digest
    const sums = readFileSync(path.join(out2, 'DATA_SHA256SUMS.txt'), 'utf8').trim().split('\n');
    assert.equal(sums.length, 6);
    for (const line of sums) {
      const [expectedHash, fileName] = line.split('  ');
      const actualHash = createHash('sha256').update(readFileSync(path.join(out2, fileName))).digest('hex');
      assert.equal(actualHash, expectedHash, `checksum mismatch for ${fileName}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('parseArgs accepts --delay-ms 0 and falls back on invalid values', () => {
  assert.equal(parseArgs(['--delay-ms', '0']).delayMs, 0);
  assert.equal(parseArgs(['--delay-ms=0']).delayMs, 0);
  assert.equal(parseArgs(['--delay-ms', '-1']).delayMs, 420);
  assert.equal(parseArgs(['--delay-ms=abc']).delayMs, 420);
  assert.equal(parseArgs(['--delay-ms=']).delayMs, 420);
});

test('writeStaticFeedBundle fails fast on empty refpack catalog without clobbering existing files', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tennoledger-empty-refpack-'));
  try {
    const emptyFixture = path.join(tmp, 'empty.json');
    const outDir = path.join(tmp, 'out');
    writeFileSync(emptyFixture, JSON.stringify({ catalogItems: [] }));

    await assert.rejects(
      () =>
        writeStaticFeedBundle({
          mode: 'refpack',
          outDir,
          fixturePath: emptyFixture,
        }),
      /Empty refpack catalog/,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('live market mode logs non-429 fetch errors and fails fast when snapshot has 0 items', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tennoledger-live-outage-'));
  try {
    const warnings = [];
    const mockFetch = async url => {
      if (String(url).endsWith('/v2/items')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [{ slug: 'mesa_prime_set', ducats: 100, tags: ['prime'], i18n: { en: { name: 'Mesa Prime Set' } } }],
          }),
        };
      }
      return { ok: false, status: 503, json: async () => ({}) };
    };

    const batch = await fetchLiveWfmBatch({
      maxItems: 5,
      delayMs: 0,
      fetchImpl: mockFetch,
      logger: { warn: msg => warnings.push(msg) },
    });
    assert.deepEqual(batch.ordersBySlug, {});
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /mesa_prime_set/);
    assert.match(warnings[0], /503/);

    await assert.rejects(
      () =>
        writeStaticFeedBundle({
          mode: 'market',
          outDir: path.join(tmp, 'out'),
          delayMs: 0,
          fetchImpl: mockFetch,
          logger: { warn: () => {} },
        }),
      /Empty live market snapshot/,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('static data feed preserves null ducats and weights rolling daily history by sample count', () => {
  const { snapshot: marketSnap } = buildMarketStaticFeed({
    ordersBySlug: {
      serration: [
        { order_type: 'sell', platinum: 10, quantity: 1, user: { status: 'ingame' } },
        { order_type: 'sell', platinum: 10, quantity: 1, user: { status: 'ingame' } },
      ],
    },
    itemsMeta: {
      serration: { name: 'Serration', ducats: null },
    },
    nowIso: '2026-01-01T12:00:00Z',
  });
  assert.strictEqual(marketSnap.items.serration.ducats, null);

  const { snapshot: refpackSnap } = buildRefpackStaticFeed({
    catalogItems: [{ id: '1', slug: 'serration', name: 'Serration', zh: '膛线', category: 'mod', ducats: null }],
    nowIso: '2026-01-01T12:00:00Z',
  });
  assert.strictEqual(refpackSnap.records['1'].ducats, null);

  const merged = mergeRollingMarketHistory(
    {
      schemaVersion: 1,
      candles: {
        serration: [
          { day: '2026-01-01', open: 100, high: 105, low: 95, close: 100, median: 100, volume: 20, samples: 10 },
        ],
      },
    },
    { serration: { medianPlat: 200, sellCount: 5 } },
    '2026-01-01T23:00:00Z',
  );
  assert.equal(merged.candles.serration[0].samples, 11);
  assert.equal(merged.candles.serration[0].median, 109.09);
});

test('buildMarketStaticFeed drops non-base/empty quotes instead of falling back, prices intact relics & perTrade packs cleanly', () => {
  const { snapshot } = buildMarketStaticFeed({
    ordersBySlug: {
      // Only rank 10 orders -> must NOT leak maxed-rank prices into base feed
      maxed_only_mod: [
        { platinum: 500, quantity: 1, rank: 10, orderType: 'sell', user: { id: 's1', status: 'ingame' } },
      ],
      // Only buy orders -> quote.price is null -> must be skipped cleanly
      buy_only_item: [
        { platinum: 20, quantity: 1, orderType: 'buy', user: { id: 'b1', status: 'ingame' } },
      ],
      // Intact Void Relic must be priced while ignoring radiant
      lith_g1_relic: [
        { platinum: 50, quantity: 1, subtype: 'radiant', orderType: 'sell', user: { id: 'r1', status: 'ingame' } },
        { platinum: 8, quantity: 1, subtype: 'intact', orderType: 'sell', user: { id: 'r2', status: 'ingame' } },
        { platinum: 10, quantity: 1, subtype: 'Intact', orderType: 'sell', user: { id: 'r3', status: 'ingame' } },
      ],
      // Pack orders with perTrade=5 divide unit price to 10p while preserving raw platinum=50 for desktop audit
      bulk_ayatan_star: [
        { platinum: 50, quantity: 10, perTrade: 5, orderType: 'sell', user: { id: 'p1', status: 'ingame' } },
        { platinum: 50, quantity: 10, perTrade: 5, orderType: 'sell', user: { id: 'p2', status: 'ingame' } },
      ],
    },
    itemsMeta: {
      lith_g1_relic: { name: 'Lith G1 Relic', ducats: null },
      bulk_ayatan_star: { name: 'Bulk Ayatan Star', ducats: null },
    },
    nowIso: '2026-12-10T12:00:00Z',
  });

  assert.equal(snapshot.items.maxed_only_mod, undefined);
  assert.equal(snapshot.items.buy_only_item, undefined);
  assert.equal(snapshot.items.lith_g1_relic.quote.price, 9);
  assert.equal(snapshot.items.bulk_ayatan_star.quote.price, 10);
  assert.equal(snapshot.items.bulk_ayatan_star.quote.samples[0].platinum, 50);
  assert.equal(snapshot.items.bulk_ayatan_star.quote.samples[0].perTrade, 5);
});

test('fetchLiveWfmBatch passes ?rank=0/?subtype=intact and writeStaticFeedBundle signs manifests with canonicalJson PQC', async () => {
  const seenUrls = [];
  const mockFetch = async url => {
    const u = String(url);
    if (u.endsWith('/v2/items')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            { slug: 'primed_flow', maxRank: 10, tags: ['mod'], i18n: { en: { name: 'Primed Flow' } } },
            { slug: 'axi_k1_relic', subtypes: ['intact', 'radiant'], tags: ['relic'], i18n: { en: { name: 'Axi K1 Relic' } } },
          ],
        }),
      };
    }
    seenUrls.push(u);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          sell: [
            { platinum: 25, quantity: 1, user: { id: 'u1', status: 'ingame' } },
            { platinum: 27, quantity: 1, user: { id: 'u2', status: 'ingame' } },
          ],
          buy: [],
        },
      }),
    };
  };

  const batch = await fetchLiveWfmBatch({ maxItems: 5, delayMs: 0, fetchImpl: mockFetch });
  assert.ok(seenUrls.some(u => u.endsWith('/primed_flow/top?rank=0')));
  assert.ok(seenUrls.some(u => u.endsWith('/axi_k1_relic/top?subtype=intact')));
  assert.equal(Object.keys(batch.ordersBySlug).length, 2);

  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tennoledger-pqc-manifest-'));
  try {
    const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-65');
    const pqcPrivPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const outDir = path.join(tmp, 'out');
    await writeStaticFeedBundle({
      mode: 'market',
      outDir,
      delayMs: 0,
      fetchImpl: mockFetch,
      pqcSigningKeyPem: pqcPrivPem,
      nowIso: '2026-12-10T12:00:00Z',
    });
    const env = JSON.parse(readFileSync(path.join(outDir, 'market-manifest.json'), 'utf8'));
    assert.equal(env.pqcSignature.alg, 'ML-DSA-65');
    const verified = cryptoVerify(
      null,
      Buffer.from(`TL-MANIFEST-PQC-V1|${canonicalJson(env.manifest)}`, 'utf8'),
      publicKey,
      Buffer.from(env.pqcSignature.signatureB64, 'base64'),
    );
    assert.equal(verified, true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('writeStaticFeedBundle rejects invalid mode and preserves existing files if signing fails', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'tennoledger-atomic-feed-'));
  try {
    const outDir = path.join(tmp, 'out');
    const fixturePath = path.join(tmp, 'fixture.json');
    writeFileSync(
      fixturePath,
      JSON.stringify({
        itemsMeta: { mesa_prime_set: { name: 'Mesa Prime Set', ducats: 200 } },
        ordersBySlug: {
          mesa_prime_set: [
            { platinum: 80, orderType: 'sell', userStatus: 'ingame' },
            { platinum: 82, orderType: 'sell', userStatus: 'ingame' },
          ],
        },
        catalogItems: [{ id: '/Lotus/MesaPrime', name: 'Mesa Prime', zh: 'Mesa Prime', category: 'warframe' }],
      }),
    );

    await assert.rejects(
      () => writeStaticFeedBundle({ mode: 'invalid-mode', outDir, fixturePath }),
      /Invalid static data feed mode/,
    );

    // Seed an existing valid bundle, then trigger a signing failure and verify existing files remain untouched.
    await writeStaticFeedBundle({
      mode: 'market',
      outDir,
      fixturePath,
      nowIso: '2026-12-03T12:00:00.000Z',
    });
    const origSums = readFileSync(path.join(outDir, 'DATA_SHA256SUMS.txt'), 'utf8');
    const origSnap = readFileSync(path.join(outDir, 'market-snapshot.json.gz'));

    await assert.rejects(
      () =>
        writeStaticFeedBundle({
          mode: 'market',
          outDir,
          fixturePath,
          signingKeyPem: 'NOT-A-VALID-PEM-KEY',
          nowIso: '2026-12-04T12:00:00.000Z',
        }),
    );

    assert.equal(readFileSync(path.join(outDir, 'DATA_SHA256SUMS.txt'), 'utf8'), origSums);
    assert.deepEqual(readFileSync(path.join(outDir, 'market-snapshot.json.gz')), origSnap);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

