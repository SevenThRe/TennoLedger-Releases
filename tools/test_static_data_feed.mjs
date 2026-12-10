import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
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
