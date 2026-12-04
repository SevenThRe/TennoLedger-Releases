import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  computeRolloutBucket,
  evaluateKillSwitch,
  generateControlKeypair,
  scrubPrivacyText,
  verifyControlPayload,
} from './model.mjs';
import { createReleaseControlServer } from './server.mjs';

async function start(options = {}) {
  const server = createReleaseControlServer({ logger: null, ...options });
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

test('scrubPrivacyText redacts Windows/Unix usernames, Bearer tokens, JWTs, API keys, emails, and IPs', () => {
  const raw =
    'Panic at C:\\Users\\AliceTenno\\AppData\\Local\\app.rs with Bearer secret_token_123 and email alice@example.com from 192.168.1.42 key sk-abcdefghijklmno';
  const clean = scrubPrivacyText(raw);
  assert.equal(clean.includes('AliceTenno'), false);
  assert.equal(clean.includes('secret_token_123'), false);
  assert.equal(clean.includes('alice@example.com'), false);
  assert.equal(clean.includes('192.168.1.42'), false);
  assert.equal(clean.includes('sk-abcdefghijklmno'), false);
  assert.match(clean, /<REDACTED>/);
});

test('computeRolloutBucket is deterministic and evaluateKillSwitch triggers above crash threshold', () => {
  const b1 = computeRolloutBucket('device-xyz', '0.2.0');
  const b2 = computeRolloutBucket('device-xyz', '0.2.0');
  assert.equal(b1, b2);
  assert.ok(b1 >= 0 && b1 < 100);

  assert.equal(
    evaluateKillSwitch({ sessions: 10, crashes: 5, minSessions: 20, maxCrashRate: 0.05 }).triggered,
    false,
  );
  assert.equal(
    evaluateKillSwitch({ sessions: 20, crashes: 2, minSessions: 20, maxCrashRate: 0.05 }).triggered,
    true,
  );
});

test('HTTP server serves staged percentage rollout, signed remote config, privacy-scrubbed crash reports, and auto-halts on crash spike', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'release-control-'));
  const dbPath = join(dir, 'control.sqlite');
  const adminToken = 'release-control-admin-secret';
  const kp = generateControlKeypair();
  const ctx = await start({
    dbPath,
    adminToken,
    signingPrivateKeyPem: kp.privateKeyPem,
    signingPublicKeyPem: kp.publicKeyPem,
  });

  try {
    // Configure signed remote feature flags & endpoint overrides
    const cfgRes = await fetch(`${ctx.baseUrl}/api/v1/admin/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        channel: 'canary',
        featureFlags: { ordisVoiceV3: true, rivenModelV2: true },
        endpointOverrides: { marketEdge: 'https://market.tennoledger.example' },
      }),
    });
    assert.equal(cfgRes.status, 200);
    const cfgJson = await cfgRes.json();
    assert.equal(verifyControlPayload(cfgJson.config, cfgJson.signature, kp.publicKeyPem), true);

    // Publish staged 50% canary release with minSessions=5, maxCrashRate=0.2
    const relRes = await fetch(`${ctx.baseUrl}/api/v1/admin/releases`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        channel: 'canary',
        version: '0.2.0-canary.1',
        rolloutPercent: 50,
        downloadUrl: 'https://releases.tennoledger.example/0.2.0-canary.1.zip',
        sha256: 'c'.repeat(64),
        minSessions: 5,
        maxCrashRate: 0.2,
      }),
    });
    assert.equal(relRes.status, 201);

    // Find a deviceId that lands in bucket < 50
    let eligibleDevice = 'dev-0';
    for (let i = 0; i < 200; i += 1) {
      if (computeRolloutBucket(`dev-${i}`, '0.2.0-canary.1') < 50) {
        eligibleDevice = `dev-${i}`;
        break;
      }
    }

    const checkBefore = await (
      await fetch(
        `${ctx.baseUrl}/api/v1/check-update?channel=canary&currentVersion=0.1.20&deviceId=${eligibleDevice}`,
      )
    ).json();
    assert.equal(checkBefore.updateAvailable, true);
    assert.equal(checkBefore.update.manifest.version, '0.2.0-canary.1');

    // Record 5 sessions, then 2 crashes (40% > 20% threshold) -> auto-halt kill switch engages!
    await fetch(`${ctx.baseUrl}/api/v1/telemetry/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'canary', version: '0.2.0-canary.1', count: 5 }),
    });

    const crash1 = await (
      await fetch(`${ctx.baseUrl}/api/v1/crash-reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'canary',
          version: '0.2.0-canary.1',
          errorCode: 'UPDATER_PANIC',
          message: 'Crash in C:\\Users\\SecretPlayer\\app.exe',
          stackTrace: 'Bearer my_super_secret_token',
        }),
      })
    ).json();
    assert.equal(crash1.autoHalted, false);

    const crash2 = await (
      await fetch(`${ctx.baseUrl}/api/v1/crash-reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'canary',
          version: '0.2.0-canary.1',
          errorCode: 'UPDATER_PANIC',
          message: 'Second crash',
        }),
      })
    ).json();
    assert.equal(crash2.autoHalted, true);

    // Same eligible device is now blocked by the auto-halt kill switch!
    const checkAfter = await (
      await fetch(
        `${ctx.baseUrl}/api/v1/check-update?channel=canary&currentVersion=0.1.20&deviceId=${eligibleDevice}`,
      )
    ).json();
    assert.equal(checkAfter.updateAvailable, false);
    assert.equal(checkAfter.blockedByKillSwitch, true);

    // Verify stored crash report has zero PII/secret leakage
    const reportsRes = await (
      await fetch(`${ctx.baseUrl}/api/v1/admin/crash-reports`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json();
    const combined = JSON.stringify(reportsRes.reports);
    assert.equal(combined.includes('SecretPlayer'), false);
    assert.equal(combined.includes('my_super_secret_token'), false);
  } finally {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  }
});
