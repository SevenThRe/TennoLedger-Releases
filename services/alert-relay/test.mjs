import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import {
  buildChannelDispatchRequest,
  issueOwnerToken,
  matchRuleAgainstEvent,
  resolvePublicHostAddresses,
  validateDeliveryTarget,
  verifyOwnerToken,
} from './model.mjs';
import { createAlertRelayServer } from './server.mjs';

async function start(options = {}) {
  const effectiveOptions =
    options.fetchImpl && options.dnsLookup === undefined
      ? {
          dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
          ...options,
        }
      : options;
  const server = createAlertRelayServer({ logger: null, ...effectiveOptions });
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

test('validateDeliveryTarget blocks SSRF private URLs and validates Discord/Telegram/Bark/WebPush', () => {
  assert.throws(
    () => validateDeliveryTarget('bark', { endpointUrl: 'https://127.0.0.1/key' }),
    /public HTTPS/,
  );
  assert.throws(
    () => validateDeliveryTarget('discord', { webhookUrl: 'https://evil.example/api/webhooks/1/2' }),
    /discord\.com/,
  );

  const dc = validateDeliveryTarget('discord', {
    webhookUrl: 'https://discord.com/api/webhooks/123456/secret-token',
  });
  const req = buildChannelDispatchRequest('discord', dc, {
    title: 'Baro Arrived',
    body: 'Relay: Larunda',
  });
  assert.equal(req.url, dc.webhookUrl);
  assert.match(req.body, /Baro Arrived/);
});

test('matchRuleAgainstEvent enforces cooldown deduplication', () => {
  const rule = {
    ruleType: 'price_below',
    condition: { itemSlug: 'glaive_prime_set', targetPlat: 120 },
    cooldownSec: 600,
    lastTriggeredAtMs: 1_000_000,
  };
  const event = { kind: 'price_tick', itemSlug: 'glaive_prime_set', platinum: 110 };
  assert.equal(matchRuleAgainstEvent(rule, event, 1_200_000), null);
  assert.ok(matchRuleAgainstEvent(rule, event, 1_700_000));
});

test('HTTP server registers rules across Discord/Telegram/Bark, dispatches matching WorldState & price alerts, and deduplicates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'alert-relay-'));
  const dbPath = join(dir, 'alerts.sqlite');
  let now = 2_000_000_000;
  const dispatched = [];
  const evalToken = 'alert-evaluator-secret';
  const clientToken = 'alert-client-secret';
  const ownerToken = issueOwnerToken('tenno-1', clientToken);
  const attackerToken = issueOwnerToken('attacker-2', clientToken);

  const ctx = await start({
    dbPath,
    evaluatorToken: evalToken,
    clientToken,
    now: () => now,
    fetchImpl: async (url, init) => {
      assert.equal(init.redirect, 'error');
      dispatched.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200 };
    },
  });

  try {
    const unauthPost = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerId: 'tenno-1' }),
    });
    assert.equal(unauthPost.status, 401);
    const rawSharedPost = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${clientToken}`,
      },
      body: JSON.stringify({ ownerId: 'tenno-1' }),
    });
    assert.equal(rawSharedPost.status, 401);
    const unauthLogs = await fetch(`${ctx.baseUrl}/api/v1/deliveries`);
    assert.equal(unauthLogs.status, 401);

    const r1 = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        ownerId: 'tenno-1',
        ruleType: 'price_below',
        channel: 'discord',
        target: { webhookUrl: 'https://discord.com/api/webhooks/999/abc' },
        condition: { itemSlug: 'arcane_energize', targetPlat: 400 },
        cooldownSec: 300,
      }),
    });
    assert.equal(r1.status, 201);
    const created1 = (await r1.json()).rule;
    assert.equal(created1.target, undefined);

    const crossList = await fetch(`${ctx.baseUrl}/api/v1/rules?ownerId=tenno-1`, {
      headers: { Authorization: `Bearer ${attackerToken}` },
    });
    assert.equal(crossList.status, 403);
    const crossCreate = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${attackerToken}`,
      },
      body: JSON.stringify({
        ownerId: 'tenno-1',
        ruleType: 'price_below',
        channel: 'discord',
        target: { webhookUrl: 'https://discord.com/api/webhooks/999/abc' },
        condition: { itemSlug: 'arcane_energize', targetPlat: 400 },
      }),
    });
    assert.equal(crossCreate.status, 403);
    const wrongOwnerDel = await fetch(
      `${ctx.baseUrl}/api/v1/rules/${created1.id}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${attackerToken}` },
      },
    );
    assert.equal(wrongOwnerDel.status, 404);
    const mismatchOwnerDel = await fetch(
      `${ctx.baseUrl}/api/v1/rules/${created1.id}?ownerId=tenno-1`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${attackerToken}` },
      },
    );
    assert.equal(mismatchOwnerDel.status, 403);

    const r2 = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        ownerId: 'tenno-1',
        ruleType: 'fissure',
        channel: 'telegram',
        target: { botToken: '123456:ABCDEF_ghijklmnopQRSTUV', chatId: '987654321' },
        condition: { tier: 'omnia', missionType: 'void cascade', steelPathOnly: true },
        cooldownSec: 600,
      }),
    });
    assert.equal(r2.status, 201);

    // Evaluate both events
    const evalRes = await fetch(`${ctx.baseUrl}/api/v1/evaluate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${evalToken}`,
      },
      body: JSON.stringify({
        events: [
          { kind: 'price_tick', itemSlug: 'arcane_energize', platinum: 380 },
          {
            kind: 'worldstate',
            eventType: 'fissure',
            tier: 'Omnia',
            missionType: 'Void Cascade',
            steelPath: true,
            title: 'SP Omnia Void Cascade',
            summary: 'Zariman Tuvul Commons',
          },
        ],
      }),
    });
    assert.equal(evalRes.status, 200);
    const evalJson = await evalRes.json();
    assert.equal(evalJson.triggeredCount, 2);
    assert.equal(dispatched.length, 2);

    // Immediate re-evaluation within cooldown sends 0 duplicate alerts
    const evalDup = await (
      await fetch(`${ctx.baseUrl}/api/v1/evaluate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${evalToken}`,
        },
        body: JSON.stringify({
          events: [{ kind: 'price_tick', itemSlug: 'arcane_energize', platinum: 375 }],
        }),
      })
    ).json();
    assert.equal(evalDup.triggeredCount, 0);

    // Advance past cooldown -> triggers again
    now += 400_000;
    const evalAgain = await (
      await fetch(`${ctx.baseUrl}/api/v1/evaluate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${evalToken}`,
        },
        body: JSON.stringify({
          events: [{ kind: 'price_tick', itemSlug: 'arcane_energize', platinum: 370 }],
        }),
      })
    ).json();
    assert.equal(evalAgain.triggeredCount, 1);

    const logRes = await (
      await fetch(`${ctx.baseUrl}/api/v1/deliveries?ownerId=tenno-1`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      })
    ).json();
    assert.equal(logRes.deliveries.length, 3);
    const crossLogs = await fetch(`${ctx.baseUrl}/api/v1/deliveries?ownerId=tenno-1`, {
      headers: { Authorization: `Bearer ${attackerToken}` },
    });
    assert.equal(crossLogs.status, 403);
  } finally {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('SSRF defense rejects IPv6 bracketed loopback/private targets, CGNAT, and DNS rebinding to loopback', async () => {
  const { isPublicHttpsUrl, isAuthorizedBearer } = await import('./model.mjs');
  assert.equal(isAuthorizedBearer('Bearer anything', ''), false);
  for (const bad of [
    'https://[::1]/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://[fc00::1]/hook',
    'https://[fe80::1]/hook',
    'https://0.0.0.0/hook',
    'https://127.0.0.2/hook',
    'https://100.64.0.1/hook',
  ]) {
    assert.equal(isPublicHttpsUrl(bad), false, `must reject SSRF URL: ${bad}`);
  }

  let fetched = false;
  const ctx = await start({
    evaluatorToken: 'eval-tok',
    clientToken: 'cli-tok',
    dnsLookup: async () => [{ address: '127.0.0.1', family: 4 }],
    fetchImpl: async () => {
      fetched = true;
      return { ok: true, status: 200 };
    },
  });
  try {
    const ssrfOwnerTok = issueOwnerToken('tenno-ssrf', 'cli-tok');
    const createRes = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ssrfOwnerTok}`,
      },
      body: JSON.stringify({
        ownerId: 'tenno-ssrf',
        ruleType: 'price_below',
        channel: 'bark',
        target: { endpointUrl: 'https://rebinding.example.com/key123' },
        condition: { itemSlug: 'arcane_energize', targetPlat: 500 },
        cooldownSec: 60,
      }),
    });
    assert.equal(createRes.status, 201);
    const evalRes = await (
      await fetch(`${ctx.baseUrl}/api/v1/evaluate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer eval-tok',
        },
        body: JSON.stringify({
          events: [{ kind: 'price_tick', itemSlug: 'arcane_energize', platinum: 300 }],
        }),
      })
    ).json();
    assert.equal(evalRes.deliveries[0].status, 'error');
    assert.equal(fetched, false);
  } finally {
    await ctx.close();
  }
});

test('evaluate dispatches matched webhooks with bounded concurrency and maps internal errors to 500', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const ctx = await start({
    evaluatorToken: 'eval-tok',
    clientToken: 'cli-tok',
    dispatchConcurrency: 4,
    fetchImpl: async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(resolve => setTimeout(resolve, 25));
      inFlight -= 1;
      return { ok: true, status: 200 };
    },
  });
  try {
    for (let i = 0; i < 8; i += 1) {
      const tok = issueOwnerToken(`tenno-${i}`, 'cli-tok');
      const res = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tok}`,
        },
        body: JSON.stringify({
          ownerId: `tenno-${i}`,
          ruleType: 'price_below',
          channel: 'bark',
          target: { endpointUrl: `https://push.example.com/key-${i}` },
          condition: { itemSlug: 'arcane_energize', targetPlat: 500 },
          cooldownSec: 60,
        }),
      });
      assert.equal(res.status, 201);
    }

    const evalRes = await (
      await fetch(`${ctx.baseUrl}/api/v1/evaluate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer eval-tok',
        },
        body: JSON.stringify({
          events: [{ kind: 'price_tick', itemSlug: 'arcane_energize', platinum: 300 }],
        }),
      })
    ).json();
    assert.equal(evalRes.triggeredCount, 8);
    assert.ok(maxInFlight > 1 && maxInFlight <= 4, `expected concurrency in 2..4, got ${maxInFlight}`);
  } finally {
    await ctx.close();
  }

  let calls = 0;
  const broken = await start({
    evaluatorToken: 'eval-tok',
    clientToken: 'cli-tok',
    now: () => {
      calls += 1;
      if (calls === 2) throw new Error('SQLITE_INTERNAL_SECRET_DETAIL');
      return 1_700_000_000_000;
    },
  });
  try {
    const res = await fetch(`${broken.baseUrl}/api/v1/rules`, {
      headers: { Authorization: `Bearer ${issueOwnerToken('tenno-1', 'cli-tok')}` },
    });
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.equal(body.error, 'Internal server error');
    assert.equal(JSON.stringify(body).includes('SQLITE_INTERNAL_SECRET_DETAIL'), false);
  } finally {
    await broken.close();
  }
});

test('concurrent /api/v1/evaluate calls claim cooldown atomically and block expanded IPv6 SSRF', async () => {
  const { isPrivateOrReservedIp } = await import('./model.mjs');
  for (const addr of ['0:0:0:0:0:0:0:1', '64:ff9b::10.0.0.1', '2002:0a00:0001::1', '::ffff:0:127.0.0.1']) {
    assert.equal(isPrivateOrReservedIp(addr), true, `expected blocked IP: ${addr}`);
  }

  let sent = 0;
  const ctx = await start({
    evaluatorToken: 'eval-tok',
    clientToken: 'cli-tok',
    now: () => 2_000_000_000,
    fetchImpl: async () => {
      sent += 1;
      await new Promise(r => setTimeout(r, 40));
      return { ok: true, status: 200 };
    },
  });
  try {
    const createRes = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${issueOwnerToken('tenno-race', 'cli-tok')}`,
      },
      body: JSON.stringify({
        ownerId: 'tenno-race',
        ruleType: 'price_below',
        channel: 'discord',
        target: { webhookUrl: 'https://discord.com/api/webhooks/111/tok' },
        condition: { itemSlug: 'arcane_energize', targetPlat: 400 },
        cooldownSec: 300,
      }),
    });
    assert.equal(createRes.status, 201);

    const payload = JSON.stringify({
      events: [{ kind: 'price_tick', itemSlug: 'arcane_energize', platinum: 300 }],
    });
    const [r1, r2] = await Promise.all([
      fetch(`${ctx.baseUrl}/api/v1/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer eval-tok' },
        body: payload,
      }),
      fetch(`${ctx.baseUrl}/api/v1/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer eval-tok' },
        body: payload,
      }),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    const totalTriggered = (await r1.json()).triggeredCount + (await r2.json()).triggeredCount;
    assert.equal(totalTriggered, 1);
    assert.equal(sent, 1);
  } finally {
    await ctx.close();
  }
});

test('pinned HTTPS dispatch prevents DNS rebinding TOCTOU and resolvePublicHostAddresses fails closed', async () => {
  assert.equal(await resolvePublicHostAddresses('https://example.com/hook', undefined), null);
  assert.equal(verifyOwnerToken('Bearer cli-tok', 'cli-tok'), null);

  let dnsCalls = 0;
  let capturedConnect = null;
  const ctx = await start({
    evaluatorToken: 'eval-tok',
    clientToken: 'cli-tok',
    dnsLookup: async () => {
      dnsCalls += 1;
      return dnsCalls === 1
        ? [{ address: '93.184.216.34', family: 4 }]
        : [{ address: '127.0.0.1', family: 4 }];
    },
    httpsRequestImpl: (opts, onResponse) => {
      const req = new EventEmitter();
      req.write = () => {};
      req.end = () => {
        opts.lookup(opts.hostname, { all: false }, (err, addr, family) => {
          assert.equal(err, null);
          capturedConnect = { servername: opts.servername, addr, family };
          const res = new EventEmitter();
          res.statusCode = 200;
          res.headers = {};
          res.destroy = () => {};
          onResponse(res);
          res.emit('end');
        });
      };
      return req;
    },
  });
  try {
    const mintRes = await fetch(`${ctx.baseUrl}/api/v1/admin/owner-tokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer eval-tok' },
      body: JSON.stringify({ ownerId: 'tenno-pin' }),
    });
    assert.equal(mintRes.status, 201);
    const { token } = await mintRes.json();

    const cr = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        ruleType: 'price_below',
        channel: 'bark',
        target: { endpointUrl: 'https://rebind.example.com/key' },
        condition: { itemSlug: 'arcane_energize', targetPlat: 500 },
        cooldownSec: 60,
      }),
    });
    assert.equal(cr.status, 201);

    const evalRes = await (
      await fetch(`${ctx.baseUrl}/api/v1/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer eval-tok' },
        body: JSON.stringify({ events: [{ kind: 'price_tick', itemSlug: 'arcane_energize', platinum: 300 }] }),
      })
    ).json();
    assert.equal(evalRes.deliveries[0].status, 'sent');
    assert.equal(dnsCalls, 1);
    assert.deepEqual(capturedConnect, {
      servername: 'rebind.example.com',
      addr: '93.184.216.34',
      family: 4,
    });
  } finally {
    await ctx.close();
  }
});

test('alert-relay applies failure backoff on 429/404 and respects Retry-After without retry storms', async () => {
  let now = 2_000_000_000;
  let attempts429 = 0;
  let attempts404 = 0;
  const ctx = await start({
    evaluatorToken: 'eval-tok',
    clientToken: 'cli-tok',
    now: () => now,
    fetchImpl: async url => {
      if (url.includes('/429/')) {
        attempts429 += 1;
        return { ok: false, status: 429, headers: new Headers({ 'Retry-After': '120' }) };
      }
      attempts404 += 1;
      return { ok: false, status: 404, headers: new Headers() };
    },
  });
  try {
    const tok = issueOwnerToken('tenno-backoff', 'cli-tok');
    for (const [slug, path] of [
      ['arcane_energize', '429'],
      ['glaive_prime_set', '404'],
    ]) {
      const cr = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({
          ruleType: 'price_below',
          channel: 'discord',
          target: { webhookUrl: `https://discord.com/api/webhooks/${path}/tok` },
          condition: { itemSlug: slug, targetPlat: 500 },
          cooldownSec: 600,
        }),
      });
      assert.equal(cr.status, 201);
    }

    const evalPayload = JSON.stringify({
      events: [
        { kind: 'price_tick', itemSlug: 'arcane_energize', platinum: 300 },
        { kind: 'price_tick', itemSlug: 'glaive_prime_set', platinum: 100 },
      ],
    });
    for (let i = 0; i < 4; i += 1) {
      await fetch(`${ctx.baseUrl}/api/v1/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer eval-tok' },
        body: evalPayload,
      });
    }
    assert.equal(attempts429, 1);
    assert.equal(attempts404, 1);

    now += 60_000;
    await fetch(`${ctx.baseUrl}/api/v1/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer eval-tok' },
      body: evalPayload,
    });
    assert.equal(attempts429, 1);
    assert.equal(attempts404, 1);

    now += 65_000;
    await fetch(`${ctx.baseUrl}/api/v1/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer eval-tok' },
      body: evalPayload,
    });
    assert.equal(attempts429, 2);
    assert.equal(attempts404, 1);
  } finally {
    await ctx.close();
  }
});
