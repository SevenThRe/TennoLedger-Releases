import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  CLIENT_CRYPTO_SPEC,
  compareVectorClocks,
  mergeVectorClocks,
  resolveDeltaConflict,
  validateCiphertextDelta,
  validateVectorClock,
} from './model.mjs';
import { createCloudSyncServer } from './server.mjs';

async function start(options = {}) {
  const server = createCloudSyncServer({ logger: null, ...options });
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

function makeOpaqueDelta(overrides = {}) {
  return {
    recordKey: 'trades/2026-10',
    deviceId: 'desktop-win-a',
    cipher: 'xchacha20-poly1305',
    nonceB64: randomBytes(24).toString('base64'),
    ciphertextB64: randomBytes(64).toString('base64'),
    updatedAtMs: 1_760_000_000_000,
    vectorClock: { 'desktop-win-a': 1 },
    deleted: false,
    ...overrides,
  };
}

test('vector clock comparison and LWW concurrent resolution are deterministic', () => {
  assert.equal(compareVectorClocks({ a: 2, b: 1 }, { a: 1, b: 1 }), 'after');
  assert.equal(compareVectorClocks({ a: 1, b: 1 }, { a: 2, b: 1 }), 'before');
  assert.equal(compareVectorClocks({ a: 2, b: 1 }, { a: 1, b: 2 }), 'concurrent');

  const existing = validateCiphertextDelta(
    makeOpaqueDelta({
      deviceId: 'device-a',
      updatedAtMs: 1000,
      vectorClock: { 'device-a': 2, 'device-b': 1 },
    }),
  );
  const newerConcurrent = validateCiphertextDelta(
    makeOpaqueDelta({
      deviceId: 'device-b',
      updatedAtMs: 2000,
      vectorClock: { 'device-a': 1, 'device-b': 2 },
    }),
  );
  const res = resolveDeltaConflict(existing, newerConcurrent);
  assert.equal(res.action, 'accept');
  assert.equal(res.conflict, true);
  assert.deepEqual(res.mergedClock, { 'device-a': 2, 'device-b': 2 });
});

test('validateCiphertextDelta enforces 24-byte XChaCha20-Poly1305 nonce and cipher name', () => {
  assert.throws(
    () =>
      validateCiphertextDelta(
        makeOpaqueDelta({ nonceB64: randomBytes(12).toString('base64') }),
      ),
    /24 bytes/,
  );
  assert.throws(
    () => validateCiphertextDelta(makeOpaqueDelta({ cipher: 'aes-128-ecb' })),
    /Unsupported cipher/,
  );
});

test('vector clock helpers resist prototype-property collisions', () => {
  assert.throws(() => validateVectorClock(JSON.parse('{"__proto__": 1}')), /Invalid device id/);
  assert.throws(() => validateVectorClock({ constructor: 1 }), /Invalid device id/);
  assert.throws(() => validateVectorClock({ prototype: 1 }), /Invalid device id/);

  assert.equal(compareVectorClocks({ toString: 2 }, {}), 'after');
  assert.equal(compareVectorClocks({}, { toString: 2 }), 'before');

  const mergedToString = mergeVectorClocks({}, { toString: 2 });
  assert.equal(mergedToString.toString, 2);

  const polluted = mergeVectorClocks(
    JSON.parse('{"__proto__": 9, "dev-a": 1}'),
    { constructor: 5, prototype: 3, 'dev-b': 2 },
  );
  assert.deepEqual(polluted, { 'dev-a': 1, 'dev-b': 2 });
  assert.equal(({}).polluted, undefined);
});

test('HTTP server registers vault, syncs opaque blobs across devices, resolves conflicts, and wipes vault on DELETE', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cloud-sync-'));
  const dbPath = join(dir, 'sync.sqlite');
  const ctx = await start({ dbPath });
  const vaultId = 'tenno_vault_001_alpha';
  const authToken = 'z'.repeat(48);
  const kdfSaltB64 = randomBytes(16).toString('base64');

  try {
    const specRes = await (await fetch(`${ctx.baseUrl}/api/v1/crypto-spec`)).json();
    assert.equal(specRes.spec.aead.cipher, CLIENT_CRYPTO_SPEC.aead.cipher);
    assert.equal(specRes.spec.kdf.algorithm, 'Argon2id');

    const regRes = await fetch(`${ctx.baseUrl}/api/v1/vaults`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vaultId, authToken, kdfSaltB64 }),
    });
    assert.equal(regRes.status, 201);

    // Wrong auth token rejected
    const badPush = await fetch(`${ctx.baseUrl}/api/v1/vaults/${vaultId}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
      body: JSON.stringify({ deltas: [makeOpaqueDelta()] }),
    });
    assert.equal(badPush.status, 401);

    // Push from device A
    const pushA = await (
      await fetch(`${ctx.baseUrl}/api/v1/vaults/${vaultId}/push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          deltas: [
            makeOpaqueDelta({
              recordKey: 'inventory/summary',
              deviceId: 'device-a',
              updatedAtMs: 1000,
              vectorClock: { 'device-a': 1 },
            }),
          ],
        }),
      })
    ).json();
    assert.equal(pushA.ok, true);
    assert.equal(pushA.headSeq, 1);

    // Concurrent edit from device B with newer LWW timestamp wins and merges clocks
    const pushB = await (
      await fetch(`${ctx.baseUrl}/api/v1/vaults/${vaultId}/push`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          deltas: [
            makeOpaqueDelta({
              recordKey: 'inventory/summary',
              deviceId: 'device-b',
              updatedAtMs: 2500,
              vectorClock: { 'device-b': 1 },
            }),
          ],
        }),
      })
    ).json();
    assert.equal(pushB.headSeq, 2);
    assert.equal(pushB.conflicts.length, 1);
    assert.deepEqual(pushB.accepted[0].vectorClock, { 'device-a': 1, 'device-b': 1 });

    // Pull deltas since seq 0
    const pulled = await (
      await fetch(`${ctx.baseUrl}/api/v1/vaults/${vaultId}/pull?sinceSeq=0`, {
        headers: { Authorization: `Bearer ${authToken}` },
      })
    ).json();
    assert.equal(pulled.ok, true);
    assert.equal(pulled.deltas.length, 1);
    assert.equal(pulled.deltas[0].seq, 2);
    assert.equal(pulled.kdfSaltB64, kdfSaltB64);

    // Verify raw authToken is never persisted on disk
    await ctx.close();
    const rawDisk = (await readFile(dbPath)).toString('latin1');
    assert.equal(rawDisk.includes(authToken), false);

    // Restart and wipe vault
    const ctx2 = await start({ dbPath });
    try {
      const delRes = await fetch(`${ctx2.baseUrl}/api/v1/vaults/${vaultId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      assert.equal(delRes.status, 200);

      const afterDel = await fetch(`${ctx2.baseUrl}/api/v1/vaults/${vaultId}/pull`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      assert.equal(afterDel.status, 401);
    } finally {
      await ctx2.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
