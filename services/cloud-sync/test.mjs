import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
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
  validateVaultRegistration,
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

test('cloud-sync rejects non-base64 payloads, returns 400 on malformed URI, and handles concurrent DELETE during push', async () => {
  const vaultToken = 'sync-secret-token-0123456789abcdef0123456789';
  assert.throws(
    () =>
      validateVaultRegistration({
        vaultId: 'vault_badb64_001',
        authToken: vaultToken,
        kdfSaltB64: `!!!${Buffer.alloc(16, 1).toString('base64')}###`,
      }),
    /Invalid kdfSaltB64/,
  );
  assert.throws(
    () =>
      validateCiphertextDelta({
        recordKey: 'ledger/entry1',
        deviceId: 'dev-1',
        nonceB64: `@@@${Buffer.alloc(24, 2).toString('base64')}***`,
        ciphertextB64: Buffer.alloc(24, 3).toString('base64'),
        updatedAtMs: 1700000000000,
        vectorClock: { 'dev-1': 1 },
      }),
    /Invalid nonceB64/,
  );

  const ctx = await start();
  try {
    const vaultId = 'vault_race_001';
    const reg = await fetch(`${ctx.baseUrl}/api/v1/vaults`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vaultId,
        authToken: vaultToken,
        kdfSaltB64: Buffer.alloc(16, 1).toString('base64'),
      }),
    });
    assert.equal(reg.status, 201);

    const badUri = await fetch(`${ctx.baseUrl}/api/v1/vaults/%E0%A4%A/pull`, {
      headers: { Authorization: `Bearer ${vaultToken}` },
    });
    assert.equal(badUri.status, 400);

    const payload = JSON.stringify({
      deltas: [
        {
          recordKey: 'ledger/entry1',
          deviceId: 'dev-1',
          nonceB64: Buffer.alloc(24, 2).toString('base64'),
          ciphertextB64: Buffer.alloc(24, 3).toString('base64'),
          updatedAtMs: 1700000000000,
          vectorClock: { 'dev-1': 1 },
        },
      ],
    });
    const { port } = ctx.server.address();
    const pushRes = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: `/api/v1/vaults/${vaultId}/push`,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${vaultToken}`,
            'Content-Length': Buffer.byteLength(payload),
          },
        },
        res => {
          let data = '';
          res.on('data', chunk => (data += chunk));
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }));
        },
      );
      req.on('error', reject);
      req.write(payload.slice(0, 1));
      setTimeout(async () => {
        const del = await fetch(`${ctx.baseUrl}/api/v1/vaults/${vaultId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${vaultToken}` },
        });
        assert.equal(del.status, 200);
        req.end(payload.slice(1));
      }, 30);
    });
    assert.equal(pushRes.status, 404);
    assert.equal(pushRes.body.ok, false);
  } finally {
    await ctx.close();
  }
});

test('cloud-sync returns HTTP 400 on invalid base64 kdfSaltB64, nonceB64, and ciphertextB64', async () => {
  const vaultToken = 'b'.repeat(40);
  const ctx = await start();
  try {
    const badSalt = await fetch(`${ctx.baseUrl}/api/v1/vaults`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vaultId: 'vault_bad_b64_http_01',
        authToken: vaultToken,
        kdfSaltB64: '!!!not-valid-base64!!!',
      }),
    });
    assert.equal(badSalt.status, 400);
    assert.match((await badSalt.json()).error, /Invalid kdfSaltB64/);

    const reg = await fetch(`${ctx.baseUrl}/api/v1/vaults`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vaultId: 'vault_good_b64_http_01',
        authToken: vaultToken,
        kdfSaltB64: Buffer.alloc(16, 1).toString('base64'),
      }),
    });
    assert.equal(reg.status, 201);

    const badNonce = await fetch(`${ctx.baseUrl}/api/v1/vaults/vault_good_b64_http_01/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vaultToken}` },
      body: JSON.stringify({
        deltas: [makeOpaqueDelta({ nonceB64: '!!!invalid-nonce!!!' })],
      }),
    });
    assert.equal(badNonce.status, 400);
    assert.match((await badNonce.json()).error, /Invalid nonceB64/);

    const badCipher = await fetch(`${ctx.baseUrl}/api/v1/vaults/vault_good_b64_http_01/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vaultToken}` },
      body: JSON.stringify({
        deltas: [makeOpaqueDelta({ ciphertextB64: '!!!invalid-cipher!!!' })],
      }),
    });
    assert.equal(badCipher.status, 400);
    assert.match((await badCipher.json()).error, /Invalid ciphertextB64/);
  } finally {
    await ctx.close();
  }
});

test('cloud-sync pull returns accurate hasMore and nextSinceSeq pagination across limit boundaries', async () => {
  const vaultId = 'vault_paginated_pull_01';
  const vaultToken = 'c'.repeat(40);
  const ctx = await start();
  try {
    await fetch(`${ctx.baseUrl}/api/v1/vaults`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vaultId,
        authToken: vaultToken,
        kdfSaltB64: Buffer.alloc(16, 4).toString('base64'),
      }),
    });

    await fetch(`${ctx.baseUrl}/api/v1/vaults/${vaultId}/push`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vaultToken}` },
      body: JSON.stringify({
        deltas: [
          makeOpaqueDelta({ recordKey: 'rec/1' }),
          makeOpaqueDelta({ recordKey: 'rec/2' }),
          makeOpaqueDelta({ recordKey: 'rec/3' }),
        ],
      }),
    });

    const page1 = await (
      await fetch(`${ctx.baseUrl}/api/v1/vaults/${vaultId}/pull?sinceSeq=0&limit=2`, {
        headers: { Authorization: `Bearer ${vaultToken}` },
      })
    ).json();
    assert.equal(page1.ok, true);
    assert.equal(page1.headSeq, 3);
    assert.equal(page1.hasMore, true);
    assert.equal(page1.deltas.length, 2);
    assert.equal(page1.nextSinceSeq, 2);

    const page2 = await (
      await fetch(
        `${ctx.baseUrl}/api/v1/vaults/${vaultId}/pull?sinceSeq=${page1.nextSinceSeq}&limit=2`,
        { headers: { Authorization: `Bearer ${vaultToken}` } },
      )
    ).json();
    assert.equal(page2.ok, true);
    assert.equal(page2.hasMore, false);
    assert.equal(page2.deltas.length, 1);
    assert.equal(page2.deltas[0].recordKey, 'rec/3');
    assert.equal(page2.nextSinceSeq, 3);

    const page3 = await (
      await fetch(
        `${ctx.baseUrl}/api/v1/vaults/${vaultId}/pull?sinceSeq=${page2.nextSinceSeq}&limit=2`,
        { headers: { Authorization: `Bearer ${vaultToken}` } },
      )
    ).json();
    assert.equal(page3.ok, true);
    assert.equal(page3.hasMore, false);
    assert.equal(page3.deltas.length, 0);
    assert.equal(page3.nextSinceSeq, 3);
  } finally {
    await ctx.close();
  }
});
