import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IpRateLimiter,
  MemoryTtlCache,
  buildUpstreamRequest,
  cacheKeyForQuery,
  isAllowedResultUrl,
  normalizeSearchInput,
  parseUpstreamResponse,
} from './model.mjs';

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

test('isAllowedResultUrl allows Warframe domains and rejects arbitrary sites', () => {
  assert.equal(isAllowedResultUrl('https://overframe.gg/build/12345/torid/steel-path'), true);
  assert.equal(isAllowedResultUrl('https://www.bilibili.com/video/BV1xx'), true);
  assert.equal(isAllowedResultUrl('https://warframe.huijiwiki.com/wiki/托里德'), true);
  assert.equal(isAllowedResultUrl('https://evil.example.com/phishing'), false);
  assert.equal(isAllowedResultUrl('javascript:alert(1)'), false);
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

test('buildUpstreamRequest supports tavily/bocha/brave/serper', () => {
  const input = { query: 'Torid build', siteFocus: 'overframe', maxResults: 4, lang: 'zh' };
  const t = buildUpstreamRequest('tavily', 'k1', input);
  assert.equal(t.url, 'https://api.tavily.com/search');
  assert.equal(t.headers.Authorization, 'Bearer k1');
  const b = buildUpstreamRequest('bocha', 'k2', input);
  assert.equal(b.url, 'https://api.bochaai.com/v1/web-search');
});

test('MemoryTtlCache expires entries and IpRateLimiter enforces quotas', () => {
  const cache = new MemoryTtlCache(1000, 10);
  const k = cacheKeyForQuery({ query: 'Torid', siteFocus: 'builds', maxResults: 5, lang: 'zh' });
  cache.set(k, [{ url: 'https://overframe.gg/build/1' }], 100);
  assert.equal(cache.get(k, 500)?.length, 1);
  assert.equal(cache.get(k, 1200), null);

  const limiter = new IpRateLimiter(2, 10_000);
  assert.equal(limiter.allow('1.2.3.4', 1000).allowed, true);
  assert.equal(limiter.allow('1.2.3.4', 2000).allowed, true);
  assert.equal(limiter.allow('1.2.3.4', 3000).allowed, false);
  assert.equal(limiter.allow('1.2.3.4', 12_000).allowed, true);
});
