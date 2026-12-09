import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { digest, filterSnapshot, validateCreation } from './model.mjs';
import {
  calendar,
  grouped,
  parseDay,
  periodDetails,
  rangePreset,
  series,
  summarize,
  validateStats,
} from './public/stats-model.mjs';
import { createShareServer } from './server.mjs';

const admin = 'a'.repeat(43);
const at = Date.parse('2026-10-25T00:00:00Z');
const payload = {
  clientTag: 'synthetic-client-tag-1234',
  fields: ['plat'],
  expiresAt: '2026-11-01T00:00:00Z',
  title: '测试统计',
  snapshot: {
    generalDataPoints: [
      { ts: '2026-10-25T00:00:00Z', plat: 12, credits: 999, partner: 'DO_NOT_PUBLISH' },
    ],
    trades: [{ partner: 'private' }],
  },
};

const request = (url, path, method = 'GET', body, token = admin, extraHeaders = {}) =>
  fetch(url + path, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  });

async function serve(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

async function stop(server) {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}

test('publication has exact authorized fields and rejects invalid scopes or amounts', () => {
  const v = filterSnapshot(payload.snapshot, ['plat']);
  assert.equal(v.generalDataPoints[0].plat, 12);
  assert.equal(v.generalDataPoints[0].credits, undefined);
  assert.equal(v.trades, undefined);
  assert.throws(() => filterSnapshot(payload.snapshot, ['partner']));
  assert.throws(() => filterSnapshot(payload.snapshot, ['plat', 'plat']));
  assert.throws(() => filterSnapshot({ generalDataPoints: [{ ts: 'bad', plat: 1 }] }, ['plat']));
  assert.throws(() =>
    filterSnapshot({ generalDataPoints: [{ ts: '2026-10-25', plat: -1 }] }, ['plat']),
  );
  assert.throws(() => validateCreation({ ...payload, expiresAt: '2026-10-24' }, at));
});

test('public API is read-only, expires, revokes, persists hashes in SQLite WAL and never publishes private fields', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'myframe-share-'));
  const dbPath = join(dir, 'shares.sqlite');
  let now = at;
  let server = await createShareServer({
    adminToken: admin,
    storagePath: dbPath,
    now: () => now,
    logger: null,
  });
  let url = await serve(server);
  try {
    assert.equal((await request(url, '/api/admin/shares', 'POST', payload, 'wrong')).status, 401);
    const createdResponse = await request(url, '/api/admin/shares', 'POST', payload);
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.match(created.readToken, /^[A-Za-z0-9_-]{43}$/);
    assert.match(created.link, /^\/s#/);

    const read = await request(url, '/api/stats', 'GET', undefined, created.readToken);
    const data = await read.json();
    assert.equal(data.generalDataPoints[0].plat, 12);
    assert(!JSON.stringify(data).includes('DO_NOT_PUBLISH'));
    assert.equal(data.generalDataPoints[0].credits, undefined);
    assert.equal((await request(url, '/api/admin/shares', 'GET', undefined, created.readToken)).status, 401);

    // Restart server to flush WAL and verify persistence + zero token/private leakage on disk.
    await stop(server);
    const diskBytes = await readFile(dbPath);
    const diskText = diskBytes.toString('latin1');
    assert(!diskText.includes(created.readToken));
    assert(!diskText.includes(admin));
    assert(!diskText.includes('DO_NOT_PUBLISH'));

    server = await createShareServer({
      adminToken: admin,
      storagePath: dbPath,
      now: () => now,
      logger: null,
    });
    url = await serve(server);

    const list = await (await request(url, '/api/admin/shares')).json();
    assert.equal(list.shares[0].tokenHash, undefined);
    assert.equal(list.shares[0].snapshot, undefined);

    await request(url, `/api/admin/shares/${created.id}`, 'PUT', {
      snapshot: { generalDataPoints: [{ ts: '2026-10-26', plat: 25, credits: 999 }] },
    });
    assert.equal(
      (await (await request(url, '/api/stats', 'GET', undefined, created.readToken)).json())
        .generalDataPoints[0].plat,
      25,
    );

    await stop(server);
    server = await createShareServer({
      adminToken: admin,
      storagePath: dbPath,
      now: () => now,
      logger: null,
    });
    url = await serve(server);
    assert.equal((await request(url, '/api/stats', 'GET', undefined, created.readToken)).status, 200);

    now = Date.parse('2026-11-02');
    assert.equal((await request(url, '/api/stats', 'GET', undefined, created.readToken)).status, 404);
    now = at;

    assert.equal((await request(url, `/api/admin/shares/${created.id}`, 'DELETE')).status, 200);
    assert.equal((await request(url, '/api/stats', 'GET', undefined, created.readToken)).status, 404);
    assert.equal(
      (await request(url, `/api/admin/shares/${created.id}`, 'PUT', { snapshot: payload.snapshot }))
        .status,
      400,
    );
  } finally {
    await stop(server);
    await rm(dir, { recursive: true, force: true });
  }
});

test('legacy shares.json is automatically migrated to SQLite WAL on startup', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'myframe-share-migrate-'));
  const legacyPath = join(dir, 'shares.json');
  const readToken = 'legacy-read-token-12345678901234567890123456';
  const legacyDb = {
    schemaVersion: 1,
    grants: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        tokenHash: digest(readToken),
        clientTag: 'synthetic-client-tag-1234',
        title: 'Legacy Share',
        fields: ['plat'],
        expiresAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-10-25T00:00:00.000Z',
        revoked: false,
        snapshot: filterSnapshot(payload.snapshot, ['plat']),
      },
    ],
  };
  await writeFile(legacyPath, JSON.stringify(legacyDb), 'utf8');

  const server = await createShareServer({
    adminToken: admin,
    storagePath: legacyPath,
    now: () => at,
    logger: null,
  });
  const url = await serve(server);
  try {
    const res = await request(url, '/api/stats', 'GET', undefined, readToken);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.title, 'Legacy Share');
    assert.equal(data.generalDataPoints[0].plat, 12);
  } finally {
    await stop(server);
    await rm(dir, { recursive: true, force: true });
  }
});

test('per-IP sliding-window rate limiter protects /api/stats and /api/admin/*', async () => {
  const logs = [];
  const server = await createShareServer({
    adminToken: admin,
    now: () => at,
    statsRateLimitPerMin: 2,
    adminRateLimitPerMin: 2,
    trustProxy: true,
    trustedProxyHops: 1,
    logger: entry => logs.push(entry),
  });
  const url = await serve(server);
  try {
    const createRes = await request(url, '/api/admin/shares', 'POST', payload, admin, {
      'X-Forwarded-For': '198.51.100.10',
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();

    assert.equal(
      (
        await request(url, '/api/admin/shares', 'GET', undefined, admin, {
          'X-Forwarded-For': '1.2.3.4, 198.51.100.10',
        })
      ).status,
      200,
    );
    // 3rd admin call from same rightmost IP must be rate-limited even with spoofed left XFF IP
    const adminBlocked = await request(url, '/api/admin/shares', 'GET', undefined, admin, {
      'X-Forwarded-For': '5.6.7.8, 198.51.100.10',
    });
    assert.equal(adminBlocked.status, 429);
    assert.ok(Number(adminBlocked.headers.get('Retry-After')) >= 1);

    // /api/stats has its own per-IP bucket
    assert.equal(
      (
        await request(url, '/api/stats', 'GET', undefined, created.readToken, {
          'X-Forwarded-For': '198.51.100.20',
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await request(url, '/api/stats', 'GET', undefined, created.readToken, {
          'X-Forwarded-For': '198.51.100.20',
        })
      ).status,
      200,
    );
    const statsBlocked = await request(url, '/api/stats', 'GET', undefined, created.readToken, {
      'X-Forwarded-For': '198.51.100.20',
    });
    assert.equal(statsBlocked.status, 429);
    assert.ok(logs.some(l => l.service === 'stats-share' && l.status === 429));
  } finally {
    await stop(server);
  }
});

test('service refuses weak admin keys and public page has restrictive headers', async () => {
  await assert.rejects(createShareServer({ adminToken: 'weak', logger: null }));
  const s = await createShareServer({ adminToken: admin, logger: null });
  const url = await serve(s);
  try {
    const r = await fetch(`${url}/s`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/);
    assert.equal(r.headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal((await request(url, '/api/stats?token=bad')).status, 400);
  } finally {
    await stop(s);
  }
});

test('UTC grouping preserves known partial counters, absent vs unknown balance and field metadata authorization', () => {
  const rows = [
    { ts: '2026-10-25T01:00:00+08:00', plat: 12, relicOpened: 3, trades: 2 },
    { ts: '2026-10-24T18:00:00Z', plat: 15 },
    { ts: '2026-10-24T19:00:00Z', credits: 50 },
    { ts: '2026-10-25T19:00:00Z', plat: null },
  ];
  const result = filterSnapshot({ generalDataPoints: rows }, ['plat', 'relicOpened', 'trades']);
  assert.equal(result.generalDataPoints.length, 2);
  assert.equal(result.generalDataPoints[0].plat, 15);
  assert.equal(result.generalDataPoints[0].relicOpened, 3);
  assert.equal(result.generalDataPoints[0].relicOpenedPartial, true);
  assert.equal(result.generalDataPoints[1].plat, null);
  assert.equal(result.generalDataPoints[1].relicOpened, null);
  assert.equal(result.generalDataPoints[0].credits, undefined);
  const narrow = filterSnapshot(result, ['plat']);
  assert.equal(narrow.generalDataPoints[0].tradesPartial, undefined);
  assert.equal(narrow.generalDataPoints[0].relicOpenedPartial, undefined);
  assert.deepEqual(filterSnapshot(result, result.fields), result);
});

test('public charts and summaries keep unknowns, use pre-range baseline, and group UTC periods', () => {
  const data = validateStats(
    filterSnapshot(
      {
        generalDataPoints: [
          { ts: '2026-01-01', plat: 10, relicOpened: 2 },
          { ts: '2026-01-02', plat: 0, relicOpened: null },
          { ts: '2026-01-03', plat: null, relicOpened: 3 },
          { ts: '2026-01-04', plat: 20, relicOpened: 4 },
          { ts: '2026-01-05', balanceSample: false, plat: null, relicOpened: null },
        ],
      },
      ['plat', 'relicOpened'],
    ),
  );
  const range = { start: parseDay('2026-01-02'), end: parseDay('2026-01-05') };
  const changes = series(data, 'plat', range, 'change');
  assert.deepEqual(
    changes.map(r => r.value),
    [-10, null, null],
  );
  const balance = series(data, 'plat', range);
  assert.equal(summarize(balance, 'plat').value, 20);
  assert.equal(summarize(balance, 'plat').partial, true);
  assert.equal(grouped(balance, 'monthly', true)[0].value, 20);
  const relics = series(data, 'relicOpened', range);
  assert.equal(summarize(relics, 'relicOpened').value, 7);
  assert.equal(summarize(relics, 'relicOpened').partial, true);
  assert.equal(grouped(relics, 'weekly')[0].value, 7);
  assert.equal(parseDay('2026-02-30'), null);
  assert.equal(calendar(2026, range, data.generalDataPoints)[0].count, 4);
  assert.deepEqual(rangePreset(data.generalDataPoints, 7, Date.parse('2026-01-07T23:00:00Z')), {
    start: parseDay('2026-01-01'),
    end: parseDay('2026-01-07'),
  });
  const unknown = series(data, 'plat', {
    start: parseDay('2026-01-03'),
    end: parseDay('2026-01-03'),
  });
  assert.equal(summarize(unknown, 'plat').value, null);
});

test('public page loads dynamic service, does not embed user data, and serves chart model', async () => {
  const s = await createShareServer({ adminToken: admin, logger: null });
  const url = await serve(s);
  try {
    const page = await (await fetch(`${url}/s`)).text();
    const script = await (await fetch(`${url}/stats.js`)).text();
    assert.match(page, /id="preset"/);
    assert.match(page, /id="group"/);
    assert.match(page, /id="year"/);
    assert.match(page, /id="detail"/);
    assert.match(script, /fetch\('\/api\/stats'/);
    assert.match(script, /getReader\(/);
    assert(!page.includes('DO_NOT_PUBLISH'));
    assert.equal((await fetch(`${url}/stats-model.mjs`)).status, 200);
  } finally {
    await stop(s);
  }
});

test('parallel mutations are durable in SQLite and read keys cannot mutate grants', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'myframe-share-parallel-'));
  const dbPath = join(dir, 'shares.sqlite');
  const s = await createShareServer({
    adminToken: admin,
    storagePath: dbPath,
    now: () => at,
    logger: null,
  });
  const url = await serve(s);
  try {
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        request(url, '/api/admin/shares', 'POST', { ...payload, title: `synthetic-${i}` }).then(r =>
          r.json(),
        ),
      ),
    );
    assert.equal(new Set(results.map(r => r.id)).size, 6);
    assert.equal(
      (await request(url, `/api/admin/shares/${results[0].id}`, 'DELETE', undefined, results[0].readToken))
        .status,
      401,
    );
    assert.equal(
      (await request(url, '/api/stats', 'PUT', { snapshot: payload.snapshot }, results[0].readToken))
        .status,
      404,
    );
    assert.equal(
      (await request(url, '/api/stats', 'GET', undefined, results[0].readToken)).status,
      200,
    );
    await stop(s);
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      assert.equal(Number(db.prepare('SELECT COUNT(*) AS count FROM grants').get().count), 6);
    } finally {
      db.close();
    }
  } finally {
    await stop(s);
    await rm(dir, { recursive: true, force: true });
  }
});

test('invalid public origins, oversized data and malformed timestamps are rejected', async () => {
  await assert.rejects(
    createShareServer({ adminToken: admin, publicBaseUrl: 'http://public.example.com', logger: null }),
  );
  await assert.rejects(
    createShareServer({
      adminToken: admin,
      publicBaseUrl: 'https://stats.example.com?token=x',
      logger: null,
    }),
  );
  assert.throws(() =>
    filterSnapshot({ generalDataPoints: [{ ts: '2026-01-01T01:00:00', plat: 1 }] }, ['plat']),
  );
  assert.throws(() =>
    filterSnapshot({ generalDataPoints: [{ ts: '2026-01-01', plat: 1, tradesPartial: 'secret' }] }, [
      'trades',
    ]),
  );
  assert.throws(
    () =>
      filterSnapshot(
        {
          generalDataPoints: Array.from({ length: 30000 }, (_, i) => ({
            ts: new Date(Date.UTC(2000, 0, 1) + i * 86400000).toISOString(),
            plat: 9007199254740991,
            ducats: 1,
            endo: 1,
            credits: 1,
            aya: 1,
            vitus: 1,
            trades: 1,
            relicOpened: 1,
            played: 1,
          })),
        },
        ['plat', 'ducats', 'endo', 'credits', 'aya', 'vitus', 'trades', 'relicOpened', 'played'],
      ),
    /Snapshot too large/,
  );
});

test('error status mapping separates 400 client errors, 413 oversized bodies, and 500 internal failures', async () => {
  const s = await createShareServer({
    adminToken: admin,
    now: () => at,
    maxBodyBytes: 128,
    logger: null,
  });
  const url = await serve(s);
  try {
    const badJson = await fetch(`${url}/api/admin/shares`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin}`,
        'Content-Type': 'application/json',
      },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);

    const tooLarge = await fetch(`${url}/api/admin/shares`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${admin}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ pad: 'x'.repeat(256) }),
    });
    assert.equal(tooLarge.status, 413);
  } finally {
    await stop(s);
  }

  let calls = 0;
  const broken = await createShareServer({
    adminToken: admin,
    now: () => {
      calls += 1;
      if (calls === 2) throw new Error('SQLITE_INTERNAL_SECRET_DETAIL');
      return at;
    },
    logger: null,
  });
  const brokenUrl = await serve(broken);
  try {
    const res = await request(brokenUrl, '/api/admin/shares', 'GET');
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.equal(body.error, 'Internal server error');
    assert.equal(JSON.stringify(body).includes('SQLITE_INTERNAL_SECRET_DETAIL'), false);
  } finally {
    await stop(broken);
  }
});

test('revoked and expired grants do not exhaust active MAX_SHARES quota', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'myframe-share-quota-'));
  const dbPath = join(dir, 'shares.sqlite');
  let now = at;
  const server = await createShareServer({
    adminToken: admin,
    storagePath: dbPath,
    now: () => now,
    adminRateLimitPerMin: 5000,
    logger: null,
  });
  const url = await serve(server);
  try {
    const db = new DatabaseSync(dbPath);
    const insert = db.prepare(
      'INSERT INTO grants (id, token_hash, client_tag, title, fields_json, expires_at, updated_at, revoked, snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)',
    );
    db.exec('BEGIN IMMEDIATE');
    for (let i = 0; i < 1000; i += 1) {
      const revoked = i < 500 ? 1 : 0;
      const expiresAt = i < 500 ? '2026-12-01T00:00:00Z' : '2026-10-01T00:00:00Z';
      insert.run(
        `g-${i}`,
        `h-${i}`,
        'tag',
        'old',
        '["plat"]',
        expiresAt,
        '2026-09-01T00:00:00Z',
        revoked,
      );
    }
    db.exec('COMMIT');
    db.close();

    const created = await request(url, '/api/admin/shares', 'POST', payload);
    assert.equal(created.status, 201);
  } finally {
    await stop(server);
    await rm(dir, { recursive: true, force: true });
  }
});

test('periodDetails resolves weekly, monthly, and yearly grouped buckets without missing-day fallback', () => {
  const data = validateStats(
    filterSnapshot(
      {
        generalDataPoints: [
          { ts: '2026-10-25T00:00:00Z', plat: 120, trades: 2 },
          { ts: '2026-10-27T00:00:00Z', plat: 180, trades: 5 },
        ],
      },
      ['plat', 'trades'],
    ),
  );
  const daily = series(
    data,
    'plat',
    { start: parseDay('2026-10-01'), end: parseDay('2026-10-31') },
    'balance',
  );
  const monthly = grouped(daily, 'monthly', true);
  assert.equal(monthly.length, 1);
  assert.equal(monthly[0].date, '2026-10-01');
  assert.deepEqual(monthly[0].dates, ['2026-10-25', '2026-10-27']);

  const detail = periodDetails(data, monthly[0], 'monthly');
  assert.equal(detail.empty, false);
  assert.equal(detail.count, 2);
  assert.equal(detail.values.plat.value, 180);
  assert.equal(detail.values.trades.value, 7);
});

test('periodDetails keeps activity-only days on balance bars and computes balance partial only over balance samples', () => {
  const data = {
    fields: ['played', 'trades', 'plat'],
    generalDataPoints: [
      { ts: '2026-06-01T00:00:00Z', played: 1, trades: 2, plat: 100, balanceSample: true },
      { ts: '2026-06-02T00:00:00Z', played: 1, trades: 15, plat: null, balanceSample: false },
      { ts: '2026-06-03T00:00:00Z', played: 1, trades: 3, plat: 180, balanceSample: true },
    ],
  };
  const range = { start: parseDay('2026-06-01'), end: parseDay('2026-06-30') };

  const platBars = grouped(series(data, 'plat', range, 'balance'), 'weekly', true);
  const detFromPlat = periodDetails(data, platBars[0], 'weekly', range);
  assert.equal(detFromPlat.values.trades.value, 20);
  assert.equal(detFromPlat.values.played.value, 3);
  assert.equal(detFromPlat.values.plat.value, 180);
  assert.equal(detFromPlat.values.plat.partial, false);

  const tradeBars = grouped(series(data, 'trades', range, 'balance'), 'weekly', false);
  const detFromTrades = periodDetails(data, tradeBars[0], 'weekly', range);
  assert.equal(detFromTrades.values.trades.value, 20);
  assert.equal(detFromTrades.values.plat.value, 180);
  assert.equal(detFromTrades.values.plat.partial, false);

  // Range intersection excludes days outside the active chart range
  const clippedRange = { start: parseDay('2026-06-01'), end: parseDay('2026-06-02') };
  const detClipped = periodDetails(data, platBars[0], 'weekly', clippedRange);
  assert.equal(detClipped.values.trades.value, 17);
  assert.equal(detClipped.values.played.value, 2);
  assert.equal(detClipped.values.plat.value, 100);
  assert.equal(detClipped.values.plat.partial, false);
});
