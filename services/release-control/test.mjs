import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  compareSemver,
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

test('compareSemver enforces SemVer prerelease precedence', () => {
  assert.equal(compareSemver('1.0.0', '1.0.0-canary.1'), 1);
  assert.equal(compareSemver('1.0.0-canary.1', '1.0.0'), -1);
  assert.equal(compareSemver('1.0.0-canary.10', '1.0.0-canary.2'), 1);
  assert.equal(compareSemver('1.0.0-beta', '1.0.0-alpha'), 1);
  assert.equal(compareSemver('1.0.0-alpha.1', '1.0.0-alpha'), 1);
  assert.equal(compareSemver('1.0.0-alpha', '1.0.0-1'), 1);
  assert.equal(compareSemver('1.0.0+build.1', '1.0.0+build.2'), 0);
});

test('HTTP server serves staged percentage rollout, signed remote config, privacy-scrubbed crash reports, and auto-halts on crash spike', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'release-control-'));
  const dbPath = join(dir, 'control.sqlite');
  const adminToken = 'release-control-admin-secret';
  const telemetryToken = 'release-control-telemetry-secret';
  const kp = generateControlKeypair();
  const ctx = await start({
    dbPath,
    adminToken,
    telemetryToken,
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

    // Unauthorized telemetry and crash reports must be rejected and cannot trigger auto-halt
    const unauthSession = await fetch(`${ctx.baseUrl}/api/v1/telemetry/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'canary', version: '0.2.0-canary.1', count: 50 }),
    });
    assert.equal(unauthSession.status, 401);

    const unauthCrash = await fetch(`${ctx.baseUrl}/api/v1/crash-reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channel: 'canary',
        version: '0.2.0-canary.1',
        errorCode: 'SPAM_HALT',
        message: 'Anonymous spam',
      }),
    });
    assert.equal(unauthCrash.status, 401);

    // Record 5 sessions, then 2 crashes with valid telemetry token -> auto-halt engages
    const sessionRes = await fetch(`${ctx.baseUrl}/api/v1/telemetry/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${telemetryToken}`,
      },
      body: JSON.stringify({ channel: 'canary', version: '0.2.0-canary.1', count: 5 }),
    });
    assert.equal(sessionRes.status, 200);

    const crash1 = await (
      await fetch(`${ctx.baseUrl}/api/v1/crash-reports`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${telemetryToken}`,
        },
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${telemetryToken}`,
        },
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

test('check-update sorts candidates by SemVer descending so backports never shadow newer releases', async () => {
  const adminToken = 'release-control-admin-secret';
  let clock = Date.parse('2026-12-01T00:00:00.000Z');
  const ctx = await start({ adminToken, now: () => clock });
  try {
    const publish = async version => {
      clock += 60_000;
      const res = await fetch(`${ctx.baseUrl}/api/v1/admin/releases`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          channel: 'stable',
          version,
          rolloutPercent: 100,
          downloadUrl: `https://releases.tennoledger.example/${version}.zip`,
          sha256: 'a'.repeat(64),
        }),
      });
      assert.equal(res.status, 201);
    };

    await publish('1.0.0');
    await publish('0.9.5');
    await publish('1.0.0-canary.1');

    const checkFromOld = await (
      await fetch(`${ctx.baseUrl}/api/v1/check-update?channel=stable&currentVersion=0.9.0&deviceId=dev-1`)
    ).json();
    assert.equal(checkFromOld.updateAvailable, true);
    assert.equal(checkFromOld.update.manifest.version, '1.0.0');

    const checkFromCanary = await (
      await fetch(
        `${ctx.baseUrl}/api/v1/check-update?channel=stable&currentVersion=1.0.0-canary.1&deviceId=dev-1`,
      )
    ).json();
    assert.equal(checkFromCanary.updateAvailable, true);
    assert.equal(checkFromCanary.update.manifest.version, '1.0.0');
  } finally {
    await ctx.close();
  }
});

test('unexpected internal errors map to 500 without leaking raw exception details', async () => {
  let calls = 0;
  const ctx = await start({
    adminToken: 'release-control-admin-secret',
    now: () => {
      calls += 1;
      if (calls === 2) throw new Error('SQLITE_INTERNAL_SECRET_DETAIL');
      return 1_700_000_000_000;
    },
  });
  try {
    const res = await fetch(`${ctx.baseUrl}/api/v1/config?channel=stable`);
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.equal(body.error, 'Internal server error');
    assert.equal(JSON.stringify(body).includes('SQLITE_INTERNAL_SECRET_DETAIL'), false);
  } finally {
    await ctx.close();
  }
});

test('check-update controlSignature verifies full update.manifest including signature and notes', async () => {
  const kp = generateControlKeypair();
  const ctx = await start({
    adminToken: 'release-control-admin-secret',
    signingPrivateKeyPem: kp.privateKeyPem,
    signingPublicKeyPem: kp.publicKeyPem,
  });
  try {
    const pub = await fetch(`${ctx.baseUrl}/api/v1/admin/releases`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer release-control-admin-secret',
      },
      body: JSON.stringify({
        channel: 'stable',
        version: '0.2.5',
        rolloutPercent: 100,
        downloadUrl: 'https://releases.tennoledger.example/0.2.5.zip',
        sha256: 'a'.repeat(64),
        signature: 'RWQ-minisign-sig-authentic',
        notes: 'Security update',
      }),
    });
    assert.equal(pub.status, 201);

    const chk = await (
      await fetch(`${ctx.baseUrl}/api/v1/check-update?channel=stable&currentVersion=0.2.0&deviceId=dev-sig`)
    ).json();
    assert.equal(chk.updateAvailable, true);
    assert.equal(verifyControlPayload(chk.update.manifest, chk.update.controlSignature, kp.publicKeyPem), true);
    assert.equal(
      verifyControlPayload(
        { ...chk.update.manifest, signature: 'RWQ-tampered' },
        chk.update.controlSignature,
        kp.publicKeyPem,
      ),
      false,
    );
    assert.equal(
      verifyControlPayload(
        { ...chk.update.manifest, notes: 'tampered' },
        chk.update.controlSignature,
        kp.publicKeyPem,
      ),
      false,
    );
  } finally {
    await ctx.close();
  }
});

test('canonicalJson handles undefined properties and array slots as valid JSON', async () => {
  const { canonicalJson } = await import('./model.mjs');
  assert.deepEqual(JSON.parse(canonicalJson({ b: undefined, a: 1 })), { a: 1 });
  assert.deepEqual(JSON.parse(canonicalJson([1, undefined, 2])), [1, null, 2]);
});

test('POST /api/v1/admin/releases preserves halted state unless explicit and re-evaluates kill switch', async () => {
  const ctx = await start({ adminToken: 'release-control-admin-secret' });
  try {
    const auth = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer release-control-admin-secret',
    };
    const base = {
      channel: 'beta',
      version: '0.3.0',
      rolloutPercent: 50,
      downloadUrl: 'https://releases.tennoledger.example/0.3.0.zip',
      sha256: 'b'.repeat(64),
      signature: 'RWQ-sig',
      notes: 'initial',
      minSessions: 20,
      maxCrashRate: 0.2,
    };

    const created = await (
      await fetch(`${ctx.baseUrl}/api/v1/admin/releases`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify(base),
      })
    ).json();
    assert.equal(created.ok, true);
    const id = created.release.id;

    // Record 10 sessions and 1 crash (10% < 20% initial threshold, below minSessions=20).
    await fetch(`${ctx.baseUrl}/api/v1/telemetry/session`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ channel: 'beta', version: '0.3.0', count: 10 }),
    });
    await fetch(`${ctx.baseUrl}/api/v1/crash-reports`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ channel: 'beta', version: '0.3.0', message: 'boom' }),
    });

    // Tightening maxCrashRate/minSessions without specifying halted re-evaluates kill switch -> halts!
    const reevaluated = await (
      await fetch(`${ctx.baseUrl}/api/v1/admin/releases`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ ...base, minSessions: 5, maxCrashRate: 0.05, notes: 'tightened' }),
      })
    ).json();
    assert.equal(reevaluated.release.halted, true);
    assert.match(reevaluated.release.haltReason, /auto_crash_rate_exceeded/);

    // Manual halt via /halt, followed by re-upsert omitting halted -> preserves halted & reason!
    await fetch(`${ctx.baseUrl}/api/v1/admin/releases/${id}/halt`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ halted: true, reason: 'manual_investigating' }),
    });
    const metadataEdit = await (
      await fetch(`${ctx.baseUrl}/api/v1/admin/releases`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ ...base, rolloutPercent: 75, notes: 'metadata edit' }),
      })
    ).json();
    assert.equal(metadataEdit.release.halted, true);
    assert.equal(metadataEdit.release.haltReason, 'manual_investigating');

    // Explicit halted: false overrides halt when requested.
    const unhalted = await (
      await fetch(`${ctx.baseUrl}/api/v1/admin/releases`, {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({ ...base, halted: false }),
      })
    ).json();
    assert.equal(unhalted.release.halted, false);
    assert.equal(unhalted.release.haltReason, '');
  } finally {
    await ctx.close();
  }
});

test('release-control CLI entrypoint rejects short/missing RELEASE_ADMIN_TOKEN or missing signing PEM', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const serverFile = join(dirname(fileURLToPath(import.meta.url)), 'server.mjs');
  const kp = generateControlKeypair();

  const shortTokenRun = spawnSync(process.execPath, [serverFile], {
    encoding: 'utf8',
    env: {
      ...process.env,
      RELEASE_ADMIN_TOKEN: 'release-control-admin-secret',
      CONTROL_SIGNING_PRIVATE_KEY_PEM: kp.privateKeyPem,
    },
  });
  assert.notEqual(shortTokenRun.status, 0);
  assert.match(shortTokenRun.stderr, /at least 32 characters/);

  const missingKeyRun = spawnSync(process.execPath, [serverFile], {
    encoding: 'utf8',
    env: {
      ...process.env,
      RELEASE_ADMIN_TOKEN: 'a'.repeat(32),
      CONTROL_SIGNING_PRIVATE_KEY_PEM: '',
    },
  });
  assert.notEqual(missingKeyRun.status, 0);
  assert.match(missingKeyRun.stderr, /CONTROL_SIGNING_PRIVATE_KEY_PEM/);
});

test('validateReleaseSubmission rejects downloadUrl with embedded credentials', async () => {
  const { validateReleaseSubmission } = await import('./model.mjs');
  assert.throws(
    () =>
      validateReleaseSubmission({
        channel: 'stable',
        version: '1.2.3',
        rolloutPercent: 100,
        downloadUrl: 'https://user:pass@releases.tennoledger.example/1.2.3.zip',
        sha256: 'c'.repeat(64),
      }),
    /credential-free https:\/\//,
  );
});

