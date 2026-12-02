import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import {
  IpRateLimiter,
  MemoryTtlCache,
  buildUpstreamRequest,
  cacheKeyForQuery,
  isAllowedResultUrl,
  isSafeHttpUrl,
  normalizeSearchInput,
  parsePositiveInt,
  parseUpstreamResponse,
} from './model.mjs';
import { createSearchServer } from './server.mjs';

async function startServer(options = {}) {
  const server = createSearchServer(options);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    server,
    port: address.port,
    baseUrl,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

function sendRawHttp(port, rawRequest) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port }, () => {
      socket.write(rawRequest);
    });
    const chunks = [];
    socket.on('data', chunk => chunks.push(chunk));
    socket.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    socket.on('error', reject);
  });
}

test('normalizeSearchInput validates query and clamps maxResults', () => {
  assert.equal(normalizeSearchInput({}).ok, false);
  const res = normalizeSearchInput({
    query: '  Torid   Incarnon   build  ',
    siteFocus: 'builds',
    maxResults: 99,
    lang: 'en',
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.value, {
    query: 'Torid Incarnon build',
    siteFocus: 'builds',
    maxResults: 10,
    lang: 'en',
  });
});

test('isAllowedResultUrl and isSafeHttpUrl reject unsafe schemes and credentials', () => {
  assert.equal(isAllowedResultUrl('https://overframe.gg/build/12345/torid/steel-path'), true);
  assert.equal(isAllowedResultUrl('https://www.bilibili.com/video/BV1xx'), true);
  assert.equal(isAllowedResultUrl('https://warframe.huijiwiki.com/wiki/托里德'), true);
  assert.equal(isAllowedResultUrl('https://evil.example.com/phishing'), false);
  assert.equal(isAllowedResultUrl('javascript:alert(1)'), false);
  assert.equal(isAllowedResultUrl('https://user:pass@overframe.gg/build/1'), false);
  assert.equal(isSafeHttpUrl('https://example.com/path'), true);
  assert.equal(isSafeHttpUrl('http://example.com/path'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeHttpUrl('file:///C:/Windows/win.ini'), false);
  assert.equal(isSafeHttpUrl('https://user:pass@example.com/'), false);
});

test('parseUpstreamResponse filters disallowed domains and dedupes URLs', () => {
  const results = parseUpstreamResponse(
    'tavily',
    {
      results: [
        {
          title: 'Torid Steel Path',
          url: 'https://overframe.gg/build/1/',
          content: '<b>Galvanized Chamber</b> + Vital Sense',
        },
        {
          title: 'Duplicate',
          url: 'https://overframe.gg/build/1',
          content: 'Dup',
        },
        {
          title: 'Spam site',
          url: 'https://spam.example.org/torid',
          content: 'Ignore',
        },
      ],
    },
    5,
    true,
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].source, 'overframe.gg');
  assert.equal(results[0].snippet, 'Galvanized Chamber + Vital Sense');
});

test('parseUpstreamResponse unconditionally blocks non-http(s) and credentialed URLs when restrictToAllowlist=false', () => {
  const results = parseUpstreamResponse(
    'tavily',
    {
      results: [
        { title: 'XSS', url: 'javascript:alert(1)', content: 'bad' },
        { title: 'Data', url: 'data:text/html,<h1>x</h1>', content: 'bad' },
        { title: 'File', url: 'file:///C:/Users/test/secret.txt', content: 'bad' },
        { title: 'Creds', url: 'https://alice:secret@example.com/a', content: 'bad' },
        { title: 'Good', url: 'https://example.com/warframe-guide', content: 'safe' },
      ],
    },
    10,
    false,
  );
  assert.equal(results.length, 1);
  assert.equal(results[0].url, 'https://example.com/warframe-guide');
  assert.equal(results[0].source, 'example.com');
});

test('buildUpstreamRequest supports tavily/bocha/brave/serper', () => {
  const input = { query: 'Torid build', siteFocus: 'overframe', maxResults: 4, lang: 'zh' };
  const t = buildUpstreamRequest('tavily', 'k1', input);
  assert.equal(t.url, 'https://api.tavily.com/search');
  assert.equal(t.headers.Authorization, 'Bearer k1');
  const b = buildUpstreamRequest('bocha', 'k2', input);
  assert.equal(b.url, 'https://api.bochaai.com/v1/web-search');
});

test('MemoryTtlCache expires entries and IpRateLimiter enforces quotas, bounds keys, and sanitizes NaN', () => {
  const cache = new MemoryTtlCache(1000, 10);
  const k = cacheKeyForQuery({ query: 'Torid', siteFocus: 'builds', maxResults: 5, lang: 'zh' });
  cache.set(k, [{ url: 'https://overframe.gg/build/1' }], 100);
  assert.equal(cache.get(k, 500)?.length, 1);
  assert.equal(cache.get(k, 1200), null);

  const limiter = new IpRateLimiter(2, 10_000, 3);
  assert.equal(limiter.allow('1.2.3.4', 1000).allowed, true);
  assert.equal(limiter.allow('1.2.3.4', 2000).allowed, true);
  assert.equal(limiter.allow('1.2.3.4', 3000).allowed, false);
  assert.equal(limiter.allow('1.2.3.4', 12_000).allowed, true);

  // Rotating IPs must stay bounded at maxBuckets (3)
  for (let i = 0; i < 50; i += 1) {
    limiter.allow(`10.0.0.${i}`, 12_000 + i);
    assert.ok(limiter.buckets.size <= 3, `buckets grew to ${limiter.buckets.size}`);
  }

  // Invalid numeric config falls back safely instead of disabling rate limits
  assert.equal(parsePositiveInt('not-a-number', 60), 60);
  assert.equal(parsePositiveInt('-5', 60), 60);
  assert.equal(parsePositiveInt('0', 60), 60);
  assert.equal(parsePositiveInt('42', 60), 42);
  const safeLimiter = new IpRateLimiter(Number('abc'), Number('xyz'));
  assert.equal(safeLimiter.maxRequests, 30);
  assert.equal(safeLimiter.windowMs, 60 * 60 * 1000);
});

test('HTTP server handles malformed Host header with 400 and stays alive', async () => {
  const ctx = await startServer({ apiKey: 'test-key' });
  try {
    const raw = await sendRawHttp(
      ctx.port,
      'GET /health HTTP/1.1\r\nHost: bad:host:123\r\nConnection: close\r\n\r\n',
    );
    assert.match(raw, /^HTTP\/1\.1 400 /);
    const healthRes = await fetch(`${ctx.baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const body = await healthRes.json();
    assert.equal(body.ok, true);
    assert.equal(body.configured, true);
  } finally {
    await ctx.close();
  }
});

test('HTTP server ignores X-Forwarded-For unless trustProxy=true', async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ results: [{ title: 'T', url: 'https://overframe.gg/build/1', content: 'ok' }] }),
  });

  // trustProxy=false (default): rotating X-Forwarded-For does NOT bypass rate limit
  const untrusted = await startServer({
    apiKey: 'test-key',
    rateLimitPerHour: 2,
    trustProxy: false,
    fetchImpl: mockFetch,
  });
  try {
    for (let i = 1; i <= 2; i += 1) {
      const res = await fetch(`${untrusted.baseUrl}/api/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${i}` },
        body: JSON.stringify({ query: `Torid build ${i}` }),
      });
      assert.equal(res.status, 200);
    }
    const blocked = await fetch(`${untrusted.baseUrl}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.99' },
      body: JSON.stringify({ query: 'Torid build 3' }),
    });
    assert.equal(blocked.status, 429);
  } finally {
    await untrusted.close();
  }

  // trustProxy=true: distinct X-Forwarded-For IPs receive distinct buckets
  const trusted = await startServer({
    apiKey: 'test-key',
    rateLimitPerHour: 1,
    trustProxy: true,
    fetchImpl: mockFetch,
  });
  try {
    const r1 = await fetch(`${trusted.baseUrl}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1' },
      body: JSON.stringify({ query: 'Torid A' }),
    });
    assert.equal(r1.status, 200);
    const r2 = await fetch(`${trusted.baseUrl}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.2' },
      body: JSON.stringify({ query: 'Torid B' }),
    });
    assert.equal(r2.status, 200);
    const r3 = await fetch(`${trusted.baseUrl}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '198.51.100.1' },
      body: JSON.stringify({ query: 'Torid C' }),
    });
    assert.equal(r3.status, 429);
  } finally {
    await trusted.close();
  }
});

test('HTTP server falls back on invalid rateLimitPerHour and caches search responses', async () => {
  let upstreamCalls = 0;
  const ctx = await startServer({
    apiKey: 'test-key',
    rateLimitPerHour: 'invalid-nan',
    cacheTtlMs: 'bad-ttl',
    fetchImpl: async () => {
      upstreamCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [{ title: 'Torid', url: 'https://overframe.gg/build/42', content: 'Steel Path' }],
        }),
      };
    },
  });
  try {
    assert.ok(ctx.server.requestTimeout >= 20_000);
    assert.equal(ctx.server.headersTimeout, 10_000);
    assert.equal(ctx.server.maxHeadersCount, 30);

    const first = await fetch(`${ctx.baseUrl}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Torid Steel Path' }),
    });
    assert.equal(first.status, 200);
    const d1 = await first.json();
    assert.equal(d1.ok, true);
    assert.equal(d1.cached, false);
    assert.equal(d1.results.length, 1);

    const second = await fetch(`${ctx.baseUrl}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Torid Steel Path' }),
    });
    assert.equal(second.status, 200);
    const d2 = await second.json();
    assert.equal(d2.cached, true);
    assert.equal(upstreamCalls, 1);
  } finally {
    await ctx.close();
  }
});

test('HTTP server returns 413 JSON cleanly on >16 KiB body without crashing', async () => {
  const ctx = await startServer({ apiKey: 'test-key' });
  try {
    const oversized = JSON.stringify({ query: 'Torid', padding: 'x'.repeat(20_000) });
    const res = await fetch(`${ctx.baseUrl}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: oversized,
    });
    assert.equal(res.status, 413);
    const data = await res.json();
    assert.equal(data.ok, false);
    assert.match(data.error, /too large/i);

    const health = await fetch(`${ctx.baseUrl}/health`);
    assert.equal(health.status, 200);
  } finally {
    await ctx.close();
  }
});

test('HTTP server aborts hanging upstream fetch and returns 504', async () => {
  const ctx = await startServer({
    apiKey: 'test-key',
    upstreamTimeoutMs: 80,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          reject(init.signal.reason ?? Object.assign(new Error('Aborted'), { name: 'TimeoutError' }));
        });
      }),
  });
  try {
    const res = await fetch(`${ctx.baseUrl}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'Torid timeout test' }),
    });
    assert.ok(res.status === 502 || res.status === 504, `expected 502/504, got ${res.status}`);
    const data = await res.json();
    assert.equal(data.ok, false);
  } finally {
    await ctx.close();
  }
});
