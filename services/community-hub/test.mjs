import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  computeBayesianRating,
  validatePackageSubmission,
  validateThemePayload,
} from './model.mjs';
import { createCommunityHubServer } from './server.mjs';

async function start(options = {}) {
  const server = createCommunityHubServer({ logger: null, ...options });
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

test('validateThemePayload rejects CSS url()/@import injection and accepts valid .alecatheme tokens', () => {
  const clean = validateThemePayload({
    format: 'alecatheme',
    mode: 'dark',
    tokens: {
      '--bg-primary': '#0c1018',
      '--accent-gold': 'rgb(212, 175, 55)',
    },
  });
  assert.equal(clean.tokens['--bg-primary'], '#0c1018');

  assert.throws(
    () =>
      validateThemePayload({
        format: 'alecatheme',
        tokens: { '--bg': 'url(https://evil.example/leak.png)' },
      }),
    /Unsafe or invalid CSS/,
  );
});

test('validatePackageSubmission validates Ordis presets and build loadouts', () => {
  const preset = validatePackageSubmission({
    kind: 'ordis_preset',
    slug: 'ordis-prime-glitch',
    title: 'Ordis Prime Glitch Pack',
    author: 'CephalonDev',
    version: '1.2.0',
    payload: {
      voicePreset: 'cephalon-glitch',
      glitchRatio: 0.4,
      actions: [{ trigger: 'trade.complete', cue: 'celebrate_glitch', sfx: 'chime' }],
    },
  });
  assert.equal(preset.kind, 'ordis_preset');
  assert.equal(preset.payloadSha256.length, 64);

  const rating = computeBayesianRating(10, 2);
  assert.equal(rating.average, 5);
  assert.ok(rating.bayesian > 4 && rating.bayesian < 5);
});

test('HTTP server moderates submissions, publishes approved packages, tracks downloads and ratings', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'community-hub-'));
  const dbPath = join(dir, 'hub.sqlite');
  const modToken = 'hub-moderator-secret-token';
  const ctx = await start({ dbPath, moderatorToken: modToken });

  try {
    // Public user submits a build loadout -> enters pending queue
    const submitRes = await fetch(`${ctx.baseUrl}/api/v1/packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'build_loadout',
        slug: 'torid-sp-viral-hunter',
        title: 'Torid SP Viral Hunter',
        author: 'TennoAlpha',
        version: '1.0.0',
        tags: ['torid', 'steel-path'],
        payload: {
          targetItem: 'Torid Incarnon',
          formaCount: 5,
          mods: [
            { name: 'Galvanized Chamber', rank: 10 },
            { name: 'Vital Sense', rank: 5 },
          ],
          arcanes: ['Primary Merciless'],
          steelPathViable: true,
        },
      }),
    });
    assert.equal(submitRes.status, 201);
    const submitted = (await submitRes.json()).package;
    assert.equal(submitted.status, 'pending');

    // Not visible in public listing until approved
    const beforeMod = await (await fetch(`${ctx.baseUrl}/api/v1/packages`)).json();
    assert.equal(beforeMod.packages.length, 0);

    // Moderator approves package
    const approveRes = await fetch(
      `${ctx.baseUrl}/api/v1/admin/packages/${submitted.id}/moderate`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${modToken}`,
        },
        body: JSON.stringify({ status: 'approved', note: 'Verified build' }),
      },
    );
    assert.equal(approveRes.status, 200);

    // Now visible, downloadable, and ratable
    const afterMod = await (await fetch(`${ctx.baseUrl}/api/v1/packages?q=torid`)).json();
    assert.equal(afterMod.packages.length, 1);

    const rateRes = await (
      await fetch(`${ctx.baseUrl}/api/v1/packages/${submitted.id}/rate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voterId: 'voter-01', stars: 5, comment: 'Melts acolytes' }),
      })
    ).json();
    assert.equal(rateRes.rating.votes, 1);
    assert.equal(rateRes.rating.average, 5);

    const dlRes = await (
      await fetch(`${ctx.baseUrl}/api/v1/packages/${submitted.id}/download`, {
        method: 'POST',
      })
    ).json();
    assert.equal(dlRes.package.downloads, 1);
  } finally {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  }
});
