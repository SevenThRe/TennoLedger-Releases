import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import {
  isPrivateOrReservedIp,
  isPublicHttpsUrl,
  resolvePublicHostAddresses,
  sendPinnedHttpsRequest,
} from './net-guard.mjs';

test('isPrivateOrReservedIp and isPublicHttpsUrl block loopback, RFC1918, CGNAT, and non-https targets', () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.5',
    '172.16.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '169.254.169.254',
    '::1',
    '::ffff:127.0.0.1',
    'fe80::1',
    'fc00::1',
    '0x7f000001',
    '2130706433',
  ]) {
    assert.equal(isPrivateOrReservedIp(ip), true, `expected ${ip} to be blocked`);
  }
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);
  assert.equal(isPrivateOrReservedIp('2606:4700:4700::1111'), false);

  assert.equal(isPublicHttpsUrl('http://example.com/hook'), false);
  assert.equal(isPublicHttpsUrl('https://localhost/hook'), false);
  assert.equal(isPublicHttpsUrl('https://api.internal/hook'), false);
  assert.equal(isPublicHttpsUrl('https://user:pass@example.com/hook'), false);
  assert.equal(isPublicHttpsUrl('https://127.0.0.1/hook'), false);
  assert.equal(isPublicHttpsUrl('https://example.com/hook'), true);
});

test('resolvePublicHostAddresses stays fail-closed when dnsLookupImpl is missing or returns private IPs', async () => {
  assert.equal(await resolvePublicHostAddresses('https://example.com/hook', undefined), null);
  assert.equal(await resolvePublicHostAddresses('https://example.com/hook', null), null);
  assert.equal(
    await resolvePublicHostAddresses('https://example.com/hook', async () => [
      { address: '127.0.0.1', family: 4 },
    ]),
    null,
  );
  assert.deepEqual(
    await resolvePublicHostAddresses('https://example.com/hook', async () => [
      { address: '93.184.216.34', family: 4 },
    ]),
    ['93.184.216.34'],
  );
});

test('sendPinnedHttpsRequest always resolves DNS even when custom fetchImpl is supplied', async () => {
  let fetchCalled = false;
  await assert.rejects(
    () =>
      sendPinnedHttpsRequest('https://rebind.example/webhook', {
        dnsLookupImpl: async () => [{ address: '169.254.169.254', family: 4 }],
        fetchImpl: async () => {
          fetchCalled = true;
          return new Response('ok', { status: 200 });
        },
      }),
    err => err?.code === 'SSRF_BLOCKED',
  );
  assert.equal(fetchCalled, false, 'custom fetchImpl must never bypass DNS SSRF check');

  // Calling with fetchImpl and NO dnsLookupImpl defaults to node:dns/promises lookup (failing closed on unresolvable host).
  await assert.rejects(
    () =>
      sendPinnedHttpsRequest('https://nonexistent.tennoledger.invalid/webhook', {
        fetchImpl: async () => {
          fetchCalled = true;
          return new Response('ok', { status: 200 });
        },
      }),
    err => err?.code === 'SSRF_BLOCKED',
  );
  assert.equal(fetchCalled, false, 'default DNS lookup must block unresolvable hosts before calling fetchImpl');

  let receivedInit = null;
  const res = await sendPinnedHttpsRequest('https://hooks.example/webhook', {
    dnsLookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: async (_url, init) => {
      receivedInit = init;
      return new Response('ok', { status: 200 });
    },
  });
  assert.equal(res.status, 200);
  assert.equal(receivedInit.pinnedAddress, '93.184.216.34');
  assert.equal(receivedInit.redirect, 'error');
});

test('sendPinnedHttpsRequest pins resolved IP and blocks redirects on direct https transport', async () => {
  await assert.rejects(
    () =>
      sendPinnedHttpsRequest('https://hooks.example/redirect', {
        dnsLookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
        httpsRequestImpl: (opts, cb) => {
          const req = new EventEmitter();
          req.write = () => {};
          req.end = () => {
            const res = new EventEmitter();
            res.statusCode = 302;
            res.headers = { location: 'https://127.0.0.1/secret' };
            res.destroy = () => {};
            cb(res);
          };
          assert.equal(opts.hostname, 'hooks.example');
          return req;
        },
      }),
    /Blocked outbound redirect HTTP 302/,
  );
});

test('net-guard rejects non-IP DNS results, omits SNI for IP literals, and fails fast on aborted responses', async () => {
  const nonIp = await resolvePublicHostAddresses('https://hooks.example/webhook', async () => [
    { address: 'not-an-ip.example', family: 4 },
  ]);
  assert.equal(nonIp, null);

  let capturedOpts = null;
  const okRes = await sendPinnedHttpsRequest('https://93.184.216.34/hook', {
    dnsLookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
    httpsRequestImpl: (opts, cb) => {
      capturedOpts = opts;
      const req = new EventEmitter();
      req.write = () => {};
      req.end = () => {
        const res = new EventEmitter();
        res.statusCode = 200;
        res.headers = {};
        res.complete = true;
        cb(res);
        res.emit('data', Buffer.from('ok'));
        res.emit('end');
      };
      return req;
    },
  });
  assert.equal(okRes.status, 200);
  assert.equal(capturedOpts.servername, undefined, 'SNI servername must be omitted for IP literals');

  await assert.rejects(
    () =>
      sendPinnedHttpsRequest('https://hooks.example/aborted', {
        timeoutMs: 5_000,
        dnsLookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
        httpsRequestImpl: (_opts, cb) => {
          const req = new EventEmitter();
          req.write = () => {};
          req.end = () => {
            const res = new EventEmitter();
            res.statusCode = 200;
            res.headers = {};
            res.complete = false;
            cb(res);
            res.emit('close');
          };
          return req;
        },
      }),
    /Outbound response aborted/,
  );
});

