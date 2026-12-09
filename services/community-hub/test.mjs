import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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

test('package listing ranks via SQL LEFT JOIN ratings with LIMIT and maps internal errors to 500', async () => {
  const modToken = 'hub-moderator-secret-token';
  const ctx = await start({ moderatorToken: modToken });
  try {
    const createApproved = async (slug, title, tags) => {
      const res = await fetch(`${ctx.baseUrl}/api/v1/packages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${modToken}`,
        },
        body: JSON.stringify({
          kind: 'theme',
          slug,
          title,
          author: 'Tenno',
          version: '1.0.0',
          tags,
          payload: { format: 'alecatheme', tokens: { '--bg': '#0c1018' } },
        }),
      });
      assert.equal(res.status, 201);
      return (await res.json()).package;
    };

    const low = await createApproved('theme-low', 'Low Rated Theme', ['dark']);
    const high = await createApproved('theme-high', 'High Rated Theme', ['dark', 'orokin']);
    const unrated = await createApproved('theme-unrated', 'Unrated Theme', ['dark']);

    await fetch(`${ctx.baseUrl}/api/v1/packages/${low.id}/rate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voterId: 'v-1', stars: 2 }),
    });
    await fetch(`${ctx.baseUrl}/api/v1/packages/${high.id}/rate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voterId: 'v-1', stars: 5 }),
    });
    await fetch(`${ctx.baseUrl}/api/v1/packages/${high.id}/rate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voterId: 'v-2', stars: 5 }),
    });
    await fetch(`${ctx.baseUrl}/api/v1/packages/${unrated.id}/download`, { method: 'POST' });

    const topTwo = await (await fetch(`${ctx.baseUrl}/api/v1/packages?limit=2`)).json();
    assert.equal(topTwo.packages.length, 2);
    assert.equal(topTwo.packages[0].slug, 'theme-high');
    assert.equal(topTwo.packages[1].slug, 'theme-low');

    const byTag = await (await fetch(`${ctx.baseUrl}/api/v1/packages?q=orokin`)).json();
    assert.equal(byTag.packages.length, 1);
    assert.equal(byTag.packages[0].slug, 'theme-high');
  } finally {
    await ctx.close();
  }

  let calls = 0;
  const broken = await start({
    moderatorToken: modToken,
    now: () => {
      calls += 1;
      if (calls === 2) throw new Error('SQLITE_INTERNAL_SECRET_DETAIL');
      return 1_700_000_000_000;
    },
  });
  try {
    const res = await fetch(`${broken.baseUrl}/api/v1/packages`);
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.equal(body.error, 'Internal server error');
    assert.equal(JSON.stringify(body).includes('SQLITE_INTERNAL_SECRET_DETAIL'), false);
  } finally {
    await broken.close();
  }
});

test('rejected submissions release their slug for legitimate publishing while active slugs still conflict', async () => {
  const modToken = 'hub-moderator-secret-token';
  const ctx = await start({ moderatorToken: modToken });
  try {
    const spamRes = await fetch(`${ctx.baseUrl}/api/v1/packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'theme',
        slug: 'orokin-gold-official',
        title: 'Spam Theme',
        author: 'anon',
        version: '1.0.0',
        tags: ['spam'],
        payload: { format: 'alecatheme', tokens: { '--bg': '#0c1018' } },
      }),
    });
    assert.equal(spamRes.status, 201);
    const spamPkg = (await spamRes.json()).package;

    const dupPending = await fetch(`${ctx.baseUrl}/api/v1/packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'theme',
        slug: 'orokin-gold-official',
        title: 'Duplicate Pending',
        author: 'anon2',
        version: '1.0.0',
        payload: { format: 'alecatheme', tokens: { '--bg': '#0c1018' } },
      }),
    });
    assert.equal(dupPending.status, 409);

    const rejRes = await fetch(`${ctx.baseUrl}/api/v1/admin/packages/${spamPkg.id}/moderate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${modToken}`,
      },
      body: JSON.stringify({ status: 'rejected', note: 'spam' }),
    });
    assert.equal(rejRes.status, 200);

    const legitRes = await fetch(`${ctx.baseUrl}/api/v1/packages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${modToken}`,
      },
      body: JSON.stringify({
        kind: 'theme',
        slug: 'orokin-gold-official',
        title: 'Official Orokin Gold',
        author: 'moderator',
        version: '1.0.0',
        tags: ['orokin'],
        payload: { format: 'alecatheme', tokens: { '--bg': '#101420' } },
      }),
    });
    assert.equal(legitRes.status, 201);
    const legitPkg = (await legitRes.json()).package;
    assert.equal(legitPkg.status, 'approved');
    assert.equal(legitPkg.slug, 'orokin-gold-official');

    // Un-rejecting the earlier package whose slug was reclaimed must return 409 Conflict, not 500
    const unrejectRes = await fetch(`${ctx.baseUrl}/api/v1/admin/packages/${spamPkg.id}/moderate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${modToken}`,
      },
      body: JSON.stringify({ status: 'approved', note: 'oops' }),
    });
    assert.equal(unrejectRes.status, 409);
  } finally {
    await ctx.close();
  }
});

test('openHubDb migrates legacy table-level UNIQUE slug constraint so rejected slugs can be reclaimed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'community-hub-mig-'));
  const dbPath = join(dir, 'legacy-hub.sqlite');
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    CREATE TABLE packages (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      version TEXT NOT NULL,
      description TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      payload_sha256 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      moderation_note TEXT NOT NULL DEFAULT '',
      downloads INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  legacyDb.close();

  const modToken = 'hub-moderator-secret-token';
  const ctx = await start({ dbPath, moderatorToken: modToken });
  try {
    const sub = {
      kind: 'theme',
      slug: 'legacy-reclaim-slug',
      title: 'Legacy 1',
      author: 'Spammer',
      version: '1.0.0',
      description: 'Spam',
      payload: { format: 'alecatheme', tokens: { '--accent': '#112233' } },
    };
    const r1 = await fetch(`${ctx.baseUrl}/api/v1/packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sub),
    });
    assert.equal(r1.status, 201);
    const p1 = (await r1.json()).package;

    const rej = await fetch(`${ctx.baseUrl}/api/v1/admin/packages/${p1.id}/moderate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${modToken}` },
      body: JSON.stringify({ status: 'rejected' }),
    });
    assert.equal(rej.status, 200);

    const r2 = await fetch(`${ctx.baseUrl}/api/v1/packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...sub, author: 'LegitUser' }),
    });
    assert.equal(r2.status, 201);
  } finally {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  }
});
