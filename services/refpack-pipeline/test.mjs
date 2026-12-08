import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  buildDeltaManifest,
  computeCatalogDiff,
  generateEd25519Keypair,
  signManifestPayload,
  verifyManifestSignature,
} from './model.mjs';
import { createRefpackServer } from './server.mjs';

async function start(options = {}) {
  const server = createRefpackServer({ logger: null, ...options });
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

test('computeCatalogDiff detects added, updated, and removed items deterministically', () => {
  const prev = {
    '/Lotus/Weapons/Torid': { name: 'Torid', masteryReq: 4 },
    '/Lotus/Weapons/OldGun': { name: 'OldGun', masteryReq: 2 },
  };
  const next = {
    '/Lotus/Weapons/Torid': { name: 'Torid', masteryReq: 7 },
    '/Lotus/Weapons/Laetum': { name: 'Laetum', masteryReq: 14 },
  };
  const diff = computeCatalogDiff(prev, next);
  assert.deepEqual(diff.counts, { added: 1, updated: 1, removed: 1, totalRecords: 2 });
  assert.deepEqual(diff.patch.removed, ['/Lotus/Weapons/OldGun']);
  assert.equal(diff.patch.updated['/Lotus/Weapons/Torid'].masteryReq, 7);
  assert.equal(diff.patch.added['/Lotus/Weapons/Laetum'].masteryReq, 14);
});

test('computeCatalogDiff blocks prototype keys and diffs Object.prototype names safely', () => {
  const prev = JSON.parse('{"__proto__": {"evil": 1}, "toString": {"name": "v1"}}');
  const next = JSON.parse(
    '{"__proto__": {"evil": 2}, "constructor": {"bad": true}, "prototype": {"bad": true}, "toString": {"name": "v2"}, "valueOf": {"name": "v1"}}',
  );
  const diff = computeCatalogDiff(prev, next);
  assert.equal(Object.getPrototypeOf(diff.patch.added), null);
  assert.equal(Object.getPrototypeOf(diff.patch.updated), null);
  assert.deepEqual(diff.counts, { added: 1, updated: 1, removed: 0, totalRecords: 2 });
  assert.deepEqual(diff.patch.added.valueOf, { name: 'v1' });
  assert.deepEqual(diff.patch.updated.toString, { name: 'v2' });
  assert.equal(Object.hasOwn(diff.patch.added, '__proto__'), false);
  assert.equal(Object.hasOwn(diff.patch.added, 'constructor'), false);
  assert.equal(Object.hasOwn(diff.patch.added, 'prototype'), false);
  assert.equal(({}).evil, undefined);
});

test('Ed25519 minisign-ready manifest signing rejects tampered manifests', () => {
  const kp = generateEd25519Keypair();
  const manifest = buildDeltaManifest({
    channel: 'stable',
    version: '2026.10.30.1',
    fromVersion: null,
    source: 'public-export',
    snapshotSha256: 'a'.repeat(64),
    deltaSha256: 'b'.repeat(64),
    deltaByteSize: 128,
    counts: { added: 2, updated: 0, removed: 0, totalRecords: 2 },
    publishedAt: '2026-10-30T00:00:00.000Z',
    deltaPath: '/api/v1/delta?channel=stable&to=2026.10.30.1',
  });
  const sig = signManifestPayload(manifest, kp.privateKeyPem);
  assert.equal(verifyManifestSignature(manifest, sig, kp.publicKeyPem).valid, true);
  assert.equal(
    verifyManifestSignature({ ...manifest, version: 'tampered' }, sig, kp.publicKeyPem).valid,
    false,
  );
});

test('HTTP server ingests PublicExport snapshots, serves signed manifests, and computes multi-hop deltas', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'refpack-'));
  const dbPath = join(dir, 'refpack.sqlite');
  const adminToken = 'refpack-admin-secret-token';
  const kp = generateEd25519Keypair();
  const ctx = await start({
    dbPath,
    adminToken,
    signingPrivateKeyPem: kp.privateKeyPem,
    signingPublicKeyPem: kp.publicKeyPem,
  });

  try {
    const r1 = await fetch(`${ctx.baseUrl}/api/v1/ingest/snapshot`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        channel: 'stable',
        version: '2026.10.01',
        source: 'public-export',
        records: {
          torid: { name: 'Torid', ducats: 0 },
          braton_prime: { name: 'Braton Prime', ducats: 45 },
        },
      }),
    });
    assert.equal(r1.status, 201);

    const r2 = await fetch(`${ctx.baseUrl}/api/v1/ingest/snapshot`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        channel: 'stable',
        version: '2026.10.15',
        source: 'browse-wf',
        records: {
          torid: { name: 'Torid Incarnon', ducats: 0 },
          braton_prime: { name: 'Braton Prime', ducats: 45 },
          laetum: { name: 'Laetum', ducats: 0 },
        },
      }),
    });
    assert.equal(r2.status, 201);

    const r3 = await fetch(`${ctx.baseUrl}/api/v1/ingest/snapshot`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        channel: 'stable',
        version: '2026.10.30',
        source: 'wfm-v2',
        records: {
          torid: { name: 'Torid Incarnon', ducats: 0 },
          laetum: { name: 'Laetum', ducats: 0 },
        },
      }),
    });
    assert.equal(r3.status, 201);

    const latest = await (await fetch(`${ctx.baseUrl}/api/v1/manifest/latest?channel=stable`)).json();
    assert.equal(latest.ok, true);
    assert.equal(latest.manifest.version, '2026.10.30');
    assert.equal(latest.manifest.fromVersion, '2026.10.15');
    assert.equal(latest.manifest.counts.removed, 1);

    const verifyRes = await fetch(`${ctx.baseUrl}/api/v1/manifest/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        manifest: latest.manifest,
        signature: latest.signature,
      }),
    });
    assert.equal(verifyRes.status, 200);
    assert.equal((await verifyRes.json()).valid, true);

    // Forged manifest signed with an attacker keypair MUST be rejected even if attacker passes publicKeyPem
    const { generateEd25519Keypair, signManifestPayload } = await import('./model.mjs');
    const attackerKeys = generateEd25519Keypair();
    const forgedSig = signManifestPayload(latest.manifest, attackerKeys.privateKeyPem);
    const forgedVerify = await fetch(`${ctx.baseUrl}/api/v1/manifest/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        manifest: latest.manifest,
        signature: forgedSig,
        publicKeyPem: attackerKeys.publicKeyPem,
      }),
    });
    assert.equal(forgedVerify.status, 400);
    assert.equal((await forgedVerify.json()).valid, false);

    // Multi-hop delta directly from 2026.10.01 -> 2026.10.30
    const delta = await (
      await fetch(`${ctx.baseUrl}/api/v1/delta?channel=stable&from=2026.10.01&to=2026.10.30`)
    ).json();
    assert.equal(delta.ok, true);
    assert.deepEqual(delta.patch.removed, ['braton_prime']);
    assert.equal(delta.patch.updated.torid.name, 'Torid Incarnon');
    assert.equal(delta.patch.added.laetum.name, 'Laetum');

    const releases = await (await fetch(`${ctx.baseUrl}/api/v1/releases?channel=stable`)).json();
    assert.equal(releases.releases.length, 3);
  } finally {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('canonicalJson omits undefined object keys, maps undefined array elements to null, and ingest strips forbidden keys before hashing', async () => {
  const { canonicalJson, sha256Hex } = await import('./model.mjs');
  assert.deepEqual(JSON.parse(canonicalJson({ a: 1, b: undefined })), { a: 1 });
  assert.deepEqual(JSON.parse(canonicalJson([1, undefined, 2])), [1, null, 2]);

  const ctx = await start({ adminToken: 'rp-admin-secret' });
  try {
    const rawBody =
      '{"version":"1.0.0","records":{"__proto__":{"polluted":1},"constructor":"evil","itemA":{"name":"A"}}}';
    const postRes = await fetch(`${ctx.baseUrl}/api/v1/ingest/snapshot`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer rp-admin-secret',
      },
      body: rawBody,
    });
    assert.equal(postRes.status, 201);
    const posted = await postRes.json();
    const delta = await (
      await fetch(`${ctx.baseUrl}/api/v1/delta?channel=stable&from=&to=1.0.0`)
    ).json();
    const applied = { ...(delta.patch.added ?? {}), ...(delta.patch.updated ?? {}) };
    assert.deepEqual(Object.keys(applied), ['itemA']);
    assert.equal(posted.manifest.snapshotSha256, sha256Hex(applied));
  } finally {
    await ctx.close();
  }
});
