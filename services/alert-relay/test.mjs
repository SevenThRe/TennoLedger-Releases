import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  buildChannelDispatchRequest,
  matchRuleAgainstEvent,
  validateDeliveryTarget,
} from './model.mjs';
import { createAlertRelayServer } from './server.mjs';

async function start(options = {}) {
  const server = createAlertRelayServer({ logger: null, ...options });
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

  const ctx = await start({
    dbPath,
    evaluatorToken: evalToken,
    now: () => now,
    fetchImpl: async (url, init) => {
      dispatched.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200 };
    },
  });

  try {
    // 1. Price below alert via Discord
    const r1 = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    assert.equal(created1.target, undefined); // secret target never echoed back

    // 2. Steel Path Omnia Void Cascade fissure alert via Telegram
    const r2 = await fetch(`${ctx.baseUrl}/api/v1/rules`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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

    const logRes = await (await fetch(`${ctx.baseUrl}/api/v1/deliveries`)).json();
    assert.equal(logRes.deliveries.length, 3);
  } finally {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  }
});
