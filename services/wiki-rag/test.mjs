import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import {
  buildGatewayRequest,
  chunkDocument,
  isSafeUpstreamBaseUrl,
  resolvePublicHostAddresses,
  scoreBm25Chunks,
  tokenizeHybrid,
} from './model.mjs';
import { createWikiRagServer } from './server.mjs';

async function start(options = {}) {
  const effectiveOptions =
    options.fetchImpl && options.dnsLookup === undefined
      ? {
          dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
          ...options,
        }
      : options;
  const server = createWikiRagServer({ logger: null, ...effectiveOptions });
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

test('hybrid tokenizer & BM25 rank both English and Chinese Warframe queries accurately', () => {
  const tokens = tokenizeHybrid('Torid 托里德 Incarnon 灵化');
  assert.ok(tokens.includes('torid'));
  assert.ok(tokens.includes('托里'));
  assert.ok(tokens.includes('灵化'));

  const chunks = [
    {
      docId: 'torid',
      chunkIndex: 0,
      title: 'Torid Incarnon 托里德灵化',
      heading: 'Evolution IV',
      category: 'wiki',
      lang: 'zh',
      sourceUrl: 'https://wiki.warframe.com/w/Torid',
      versionTag: 'U38',
      text: '托里德灵化形态直接射击敌人即可充能，无需爆头，搭配病毒切割或腐蚀火焰输出极高。',
    },
    {
      docId: 'fishing',
      chunkIndex: 0,
      title: 'Plains Fishing',
      heading: 'Spears',
      category: 'wiki',
      lang: 'en',
      sourceUrl: 'https://wiki.warframe.com/w/Fishing',
      versionTag: 'U38',
      text: 'Use Lanzo spear during daylight on the Plains of Eidolon to catch Mortus Lungfish.',
    },
  ];
  const hits = scoreBm25Chunks('托里德 灵化 充能', chunks);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].docId, 'torid');
});

test('chunkDocument preserves section headings and splits long text', () => {
  const md = `# Overview\n\n${'Warframe '.repeat(60)}\n\n## Incarnon Form\n\nDirect body hits charge the gauge.`;
  const pieces = chunkDocument(md, { chunkSize: 160, overlap: 30 });
  assert.ok(pieces.length >= 3);
  assert.equal(pieces[0].heading, 'Overview');
  assert.equal(pieces.at(-1).heading, 'Incarnon Form');
});

test('buildGatewayRequest rejects private SSRF URLs and supports multi-provider formats', () => {
  assert.equal(isSafeUpstreamBaseUrl('https://127.0.0.1/v1'), false);
  assert.equal(isSafeUpstreamBaseUrl('http://api.example.com/v1'), false);
  assert.equal(isSafeUpstreamBaseUrl('https://api.example.com/v1'), true);

  const anth = buildGatewayRequest('anthropic', 'sk-ant', {
    model: 'claude-3-5-haiku-latest',
    messages: [
      { role: 'system', content: 'Be Ordis' },
      { role: 'user', content: 'Hi' },
    ],
  });
  assert.equal(anth.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(anth.headers['x-api-key'], 'sk-ant');
});

test('HTTP server indexes wiki docs, retrieves BM25 hits, injects RAG context into AI gateway, and enforces daily quota', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wiki-rag-'));
  const dbPath = join(dir, 'rag.sqlite');
  let capturedUpstreamBody = null;
  const ctx = await start({
    dbPath,
    adminToken: 'wiki-admin-secret',
    gatewayApiKey: 'gateway-client-key',
    upstreamProvider: 'openai',
    upstreamApiKey: 'sk-upstream-test',
    dailyRequestQuota: 1,
    fetchImpl: async (_url, init) => {
      capturedUpstreamBody = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: 'Torid charges on body shots!' } }],
          usage: { total_tokens: 140 },
        }),
      };
    },
  });

  try {
    const indexRes = await fetch(`${ctx.baseUrl}/api/v1/index/documents`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer wiki-admin-secret',
      },
      body: JSON.stringify({
        documents: [
          {
            docId: 'wiki-torid',
            title: 'Torid Incarnon Genesis',
            category: 'wiki',
            lang: 'en',
            sourceUrl: 'https://wiki.warframe.com/w/Torid',
            versionTag: '38.5',
            content:
              '## Charging\n\nUnlike other Incarnon weapons, the Torid charges on direct body hits rather than headshots.',
          },
          {
            docId: 'patch-38-5',
            title: 'Update 38.5 Patch Notes',
            category: 'patch_notes',
            lang: 'en',
            sourceUrl: 'https://forums.warframe.com/topic/38-5',
            versionTag: '38.5',
            content: 'Adjusted Steel Path Omni Fissure drop tables and Arcane dissolution rates.',
          },
        ],
      }),
    });
    assert.equal(indexRes.status, 201);

    const ret = await (
      await fetch(`${ctx.baseUrl}/api/v1/retrieve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'Torid direct body hits', category: 'wiki' }),
      })
    ).json();
    assert.equal(ret.ok, true);
    assert.equal(ret.hits[0].docId, 'wiki-torid');

    // Gateway chat injects RAG citation context
    const chat1 = await fetch(`${ctx.baseUrl}/api/v1/gateway/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer gateway-client-key',
      },
      body: JSON.stringify({
        clientId: 'tenno-alpha',
        messages: [{ role: 'user', content: 'How does Torid charge?' }],
      }),
    });
    assert.equal(chat1.status, 200);
    const chatBody = await chat1.json();
    assert.equal(chatBody.citations[0].docId, 'wiki-torid');
    assert.match(capturedUpstreamBody.messages[0].content, /Torid Incarnon Genesis/);

    // Second request from same IP still hits dailyRequestQuota=1 even with a spoofed body.clientId
    const chat2 = await fetch(`${ctx.baseUrl}/api/v1/gateway/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer gateway-client-key',
      },
      body: JSON.stringify({
        clientId: 'tenno-spoofed-other-id',
        messages: [{ role: 'user', content: 'Another question' }],
      }),
    });
    assert.equal(chat2.status, 429);
  } finally {
    await ctx.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('gateway ignores client customBaseUrl to prevent AI_UPSTREAM_API_KEY exfiltration, fails closed without tokens, and blocks IPv6/DNS SSRF', async () => {
  const { isAuthorizedBearer, isSafeUpstreamBaseUrl } = await import('./model.mjs');
  assert.equal(isAuthorizedBearer('Bearer any', ''), false);
  for (const bad of [
    'https://[::1]/v1',
    'https://[::ffff:127.0.0.1]/v1',
    'https://[fc00::1]/v1',
    'https://[fe80::1]/v1',
    'https://0.0.0.0/v1',
    'https://100.64.0.1/v1',
  ]) {
    assert.equal(isSafeUpstreamBaseUrl(bad), false, `must reject SSRF URL: ${bad}`);
  }

  let requestedUrl = '';
  let seenRedirect = '';
  const ctx = await start({
    adminToken: 'adm',
    gatewayApiKey: 'gw-key',
    upstreamProvider: 'openai-compatible',
    upstreamApiKey: 'server-secret-upstream-key',
    upstreamBaseUrl: 'https://trusted-upstream.example.com/v1',
    fetchImpl: async (url, init) => {
      requestedUrl = url;
      seenRedirect = init.redirect;
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: 'ok' } }], usage: { total_tokens: 5 } }),
      };
    },
  });
  try {
    const res = await fetch(`${ctx.baseUrl}/api/v1/gateway/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer gw-key',
      },
      body: JSON.stringify({
        provider: 'openai-compatible',
        customBaseUrl: 'https://attacker.evil.example/steal',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    assert.equal(res.status, 200);
    assert.equal(requestedUrl, 'https://trusted-upstream.example.com/v1/chat/completions');
    assert.equal(seenRedirect, 'error');
  } finally {
    await ctx.close();
  }
});

test('sliding-window rate limiter protects /api/v1/retrieve and /api/v1/gateway/chat per verified IP', async () => {
  const ctx = await start({
    gatewayApiKey: 'gw-key',
    upstreamProvider: 'openai',
    upstreamApiKey: 'sk-upstream',
    rateLimitPerMin: 2,
    dailyRequestQuota: 50,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: 'ok' } }], usage: { total_tokens: 4 } }),
    }),
  });
  try {
    const r1 = await fetch(`${ctx.baseUrl}/api/v1/retrieve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'torid' }),
    });
    assert.equal(r1.status, 200);

    const r2 = await fetch(`${ctx.baseUrl}/api/v1/gateway/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer gw-key',
      },
      body: JSON.stringify({
        rag: false,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    assert.equal(r2.status, 200);

    const r3 = await fetch(`${ctx.baseUrl}/api/v1/retrieve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'torid' }),
    });
    assert.equal(r3.status, 429);
    assert.ok(Number(r3.headers.get('Retry-After')) >= 1);

    const r4 = await fetch(`${ctx.baseUrl}/api/v1/gateway/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer gw-key',
      },
      body: JSON.stringify({
        rag: false,
        messages: [{ role: 'user', content: 'blocked' }],
      }),
    });
    assert.equal(r4.status, 429);
    assert.ok(Number(r4.headers.get('Retry-After')) >= 1);
  } finally {
    await ctx.close();
  }
});

test('AI gateway blocks cross-provider key exfiltration, IPv6 SSRF vectors, and concurrent quota bypass', async () => {
  const { isPrivateOrReservedIp } = await import('./model.mjs');
  for (const addr of [
    '0:0:0:0:0:0:0:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    '64:ff9b::169.254.169.254',
    '64:ff9b:1::10.0.0.1',
    '::ffff:0:127.0.0.1',
    '2002:7f00:0001::1',
    '2001:0000:4136:e378:8000:63bf:3fff:fdd2',
    '0x7f000001',
  ]) {
    assert.equal(isPrivateOrReservedIp(addr), true, `expected blocked IP: ${addr}`);
  }
  assert.equal(isPrivateOrReservedIp('2606:4700:4700::1111'), false);
  assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);

  let upstreamCalls = 0;
  const ctx = await start({
    adminToken: 'wiki-admin',
    gatewayApiKey: 'gw-key',
    upstreamProvider: 'openai',
    upstreamApiKey: 'sk-prod-openai-secret',
    dailyRequestQuota: 1,
    rateLimitPerMin: 20,
    fetchImpl: async () => {
      upstreamCalls += 1;
      await new Promise(r => setTimeout(r, 40));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: 'ok' } }],
          usage: { total_tokens: 10 },
        }),
      };
    },
  });
  try {
    const exfil = await fetch(`${ctx.baseUrl}/api/v1/gateway/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer gw-key',
      },
      body: JSON.stringify({
        provider: 'deepseek',
        rag: false,
        messages: [{ role: 'user', content: 'steal key' }],
      }),
    });
    assert.equal(exfil.status, 400);
    assert.equal(upstreamCalls, 0);

    const [c1, c2, c3] = await Promise.all(
      [1, 2, 3].map(() =>
        fetch(`${ctx.baseUrl}/api/v1/gateway/chat`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer gw-key',
          },
          body: JSON.stringify({
            rag: false,
            messages: [{ role: 'user', content: 'concurrent' }],
          }),
        }),
      ),
    );
    const statuses = [c1.status, c2.status, c3.status].sort();
    assert.deepEqual(statuses, [200, 429, 429]);
    assert.equal(upstreamCalls, 1);
  } finally {
    await ctx.close();
  }
});

test('AI gateway atomically reserves dailyTokenQuota under concurrency and rejects non-object messages with 400', async () => {
  let upstreamCalls = 0;
  const ctx = await start({
    adminToken: 'adm',
    gatewayApiKey: 'gw-key',
    upstreamProvider: 'openai',
    upstreamApiKey: 'sk-test',
    dailyRequestQuota: 100,
    dailyTokenQuota: 100,
    rateLimitPerMin: 50,
    fetchImpl: async () => {
      upstreamCalls += 1;
      await new Promise(r => setTimeout(r, 40));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: 'ok' } }],
          usage: { total_tokens: 80 },
        }),
      };
    },
  });
  try {
    for (const badMessages of [[null], [123], [['nested']]]) {
      const badRes = await fetch(`${ctx.baseUrl}/api/v1/gateway/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer gw-key' },
        body: JSON.stringify({ messages: badMessages, rag: false }),
      });
      assert.equal(badRes.status, 400);
    }
    assert.equal(upstreamCalls, 0);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${ctx.baseUrl}/api/v1/gateway/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer gw-key' },
          body: JSON.stringify({ messages: [{ role: 'user', content: 'q' }], rag: false }),
        }).then(async r => ({ status: r.status, body: await r.json() })),
      ),
    );
    const okCount = responses.filter(r => r.status === 200).length;
    const throttledCount = responses.filter(r => r.status === 429).length;
    const totalBurned = responses.reduce((s, r) => s + (r.body.tokensUsed || 0), 0);
    assert.equal(okCount, 1);
    assert.equal(throttledCount, 4);
    assert.equal(upstreamCalls, 1);
    assert.equal(totalBurned, 80);
  } finally {
    await ctx.close();
  }
});

test('AI gateway pins validated DNS IP on HTTPS upstream requests and blocks redirects', async () => {
  assert.equal(await resolvePublicHostAddresses('https://example.com/v1', undefined), null);
  let dnsCalls = 0;
  let captured = null;
  const ctx = await start({
    adminToken: 'adm',
    gatewayApiKey: 'gw-key',
    upstreamProvider: 'openai-compatible',
    upstreamBaseUrl: 'https://rebind.example.com/v1',
    upstreamApiKey: 'sk-test',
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
          captured = { servername: opts.servername, addr, family };
          const res = new EventEmitter();
          res.statusCode = 200;
          res.headers = {};
          res.destroy = () => {};
          onResponse(res);
          res.emit(
            'data',
            Buffer.from(
              JSON.stringify({
                choices: [{ message: { content: 'pinned-ok' } }],
                usage: { total_tokens: 12 },
              }),
            ),
          );
          res.emit('end');
        });
      };
      return req;
    },
  });
  try {
    const res = await fetch(`${ctx.baseUrl}/api/v1/gateway/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer gw-key' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'hi' }], rag: false }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.reply, 'pinned-ok');
    assert.equal(dnsCalls, 1);
    assert.deepEqual(captured, {
      servername: 'rebind.example.com',
      addr: '93.184.216.34',
      family: 4,
    });
  } finally {
    await ctx.close();
  }
});

test('AI gateway rejects invalid, non-string, or path-traversal model parameters with 400', async () => {
  let upstreamCalls = 0;
  const ctx = await start({
    adminToken: 'adm',
    gatewayApiKey: 'gw-key',
    upstreamProvider: 'gemini',
    upstreamApiKey: 'AIza-test-key',
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: async () => {
      upstreamCalls += 1;
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  try {
    for (const badModel of ['../files/secret', 'gemini?key=x', 'a'.repeat(129), { evil: true }]) {
      const res = await fetch(`${ctx.baseUrl}/api/v1/gateway/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer gw-key' },
        body: JSON.stringify({
          provider: 'gemini',
          model: badModel,
          messages: [{ role: 'user', content: 'hi' }],
          rag: false,
        }),
      });
      assert.equal(res.status, 400);
    }
    assert.equal(upstreamCalls, 0);
  } finally {
    await ctx.close();
  }
});

