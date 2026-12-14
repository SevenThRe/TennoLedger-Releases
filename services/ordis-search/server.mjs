/**
 * Optional zero-dependency Warframe Web Search Relay for TennoLedger Ordis.
 *
 * Environment variables:
 *   HOST=127.0.0.1
 *   PORT=8788
 *   ORDIS_SEARCH_API_KEY=<optional Bearer token for relay clients>
 *   TRUST_PROXY=true|false (default: false)
 *   TRUSTED_PROXY_HOPS=1 (rightmost untrusted hop offset when TRUST_PROXY=true)
 *   SEARCH_PROVIDER=tavily|bocha|brave|serper (default: tavily)
 *   SEARCH_API_KEY=<upstream key>
 *   CACHE_TTL_MS=86400000 (default 24h)
 *   CACHE_MAX_ENTRIES=2000
 *   CACHE_PERSIST_PATH=<optional path to JSON cache snapshot>
 *   RATE_LIMIT_PER_HOUR=60
 *   RESTRICT_DOMAINS=true|false (default: true)
 */
import http from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  IpRateLimiter,
  MemoryTtlCache,
  buildUpstreamRequest,
  cacheKeyForQuery,
  extractClientIp,
  isAuthorizedBearer,
  normalizeSearchInput,
  parsePositiveInt,
  parseUpstreamResponse,
} from './model.mjs';

const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CACHE_MAX_ENTRIES = 2000;
const DEFAULT_RATE_LIMIT_PER_HOUR = 60;
const DEFAULT_RATE_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_MAX_BODY_BYTES = 16_384;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 15_000;

function defaultLogger(record) {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

function sendJson(res, status, data, { close = false, extraHeaders = {}, onFinished } = {}) {
  if (res.writableEnded) return;
  const payload = JSON.stringify(data);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  };
  if (close) {
    headers.Connection = 'close';
  }
  if (!res.headersSent) {
    res.writeHead(status, headers);
  }
  res.end(payload, onFinished);
}

function readJsonBody(req, maxBytes = DEFAULT_MAX_BODY_BYTES) {
  return new Promise((resolveBody, rejectBody) => {
    let size = 0;
    let settled = false;
    const chunks = [];

    const finishError = (message, statusCode) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      const err = new Error(message);
      err.statusCode = statusCode;
      rejectBody(err);
    };

    req.on('data', chunk => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        req.pause();
        finishError('Payload too large', 413);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        const err = new Error('Invalid JSON');
        err.statusCode = 400;
        rejectBody(err);
      }
    });

    req.on('error', err => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      rejectBody(err);
    });
  });
}

function parseValidatedRequestUrl(req) {
  const hostHeader = req.headers.host;
  if (Array.isArray(hostHeader)) {
    return null;
  }
  if (typeof hostHeader === 'string' && hostHeader.length > 0) {
    if (/\s/.test(hostHeader)) return null;
    try {
      const hostUrl = new URL(`http://${hostHeader}`);
      if (
        hostUrl.pathname !== '/' ||
        hostUrl.search ||
        hostUrl.hash ||
        hostUrl.username ||
        hostUrl.password
      ) {
        return null;
      }
    } catch {
      return null;
    }
  }
  try {
    return new URL(req.url || '/', 'http://localhost');
  } catch {
    return null;
  }
}

export function createSearchServer(options = {}) {
  const provider = String(options.provider ?? process.env.SEARCH_PROVIDER ?? 'tavily')
    .trim()
    .toLowerCase();
  const apiKey = String(options.apiKey ?? process.env.SEARCH_API_KEY ?? '').trim();
  const relayApiKey = String(
    options.relayApiKey ?? process.env.ORDIS_SEARCH_API_KEY ?? '',
  ).trim();
  const cacheTtlMs = parsePositiveInt(
    options.cacheTtlMs ?? process.env.CACHE_TTL_MS,
    DEFAULT_CACHE_TTL_MS,
  );
  const cacheMaxEntries = parsePositiveInt(
    options.cacheMaxEntries ?? process.env.CACHE_MAX_ENTRIES,
    DEFAULT_CACHE_MAX_ENTRIES,
  );
  const cachePersistPath = String(
    options.cachePersistPath ?? process.env.CACHE_PERSIST_PATH ?? '',
  ).trim();
  const rateLimitPerHour = parsePositiveInt(
    options.rateLimitPerHour ?? process.env.RATE_LIMIT_PER_HOUR,
    DEFAULT_RATE_LIMIT_PER_HOUR,
  );
  const rateLimitWindowMs = parsePositiveInt(options.rateLimitWindowMs, DEFAULT_RATE_WINDOW_MS);
  const maxRateLimitBuckets = parsePositiveInt(options.maxRateLimitBuckets, 10_000);
  const restrictDomains =
    options.restrictDomains !== undefined
      ? Boolean(options.restrictDomains)
      : String(process.env.RESTRICT_DOMAINS ?? 'true').toLowerCase() !== 'false';
  const trustProxy =
    options.trustProxy !== undefined
      ? Boolean(options.trustProxy)
      : String(process.env.TRUST_PROXY ?? 'false').toLowerCase() === 'true';
  const trustedProxyHops = parsePositiveInt(
    options.trustedProxyHops ?? process.env.TRUSTED_PROXY_HOPS,
    1,
    { min: 1, max: 16 },
  );
  const maxBodyBytes = parsePositiveInt(options.maxBodyBytes, DEFAULT_MAX_BODY_BYTES);
  const upstreamTimeoutMs = parsePositiveInt(
    options.upstreamTimeoutMs,
    DEFAULT_UPSTREAM_TIMEOUT_MS,
  );
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const nowFn = options.now ?? Date.now;
  const logger = options.logger === undefined ? defaultLogger : options.logger;

  const cachePersistDebounceMs =
    options.cachePersistDebounceMs !== undefined
      ? Math.max(0, Math.floor(Number(options.cachePersistDebounceMs) || 0))
      : 250;
  const cache = new MemoryTtlCache(cacheTtlMs, cacheMaxEntries, {
    persistPath: cachePersistPath,
    now: nowFn,
    persistDebounceMs: cachePersistDebounceMs,
  });
  const limiter = new IpRateLimiter(rateLimitPerHour, rateLimitWindowMs, maxRateLimitBuckets);

  const logRequest = (req, status, startedAt, extra = {}) => {
    if (typeof logger !== 'function') return;
    logger({
      ts: new Date(nowFn()).toISOString(),
      level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
      service: 'ordis-search',
      method: req.method,
      path: req.url,
      status,
      durationMs: Math.max(0, nowFn() - startedAt),
      ip: extractClientIp(
        {
          xForwardedFor: req.headers['x-forwarded-for'],
          remoteAddress: req.socket?.remoteAddress,
        },
        { trustProxy, trustedProxyHops },
      ),
      ...extra,
    });
  };

  const server = http.createServer(async (req, res) => {
    const startedAt = nowFn();
    const respond = (status, data, opts = {}, logExtra = {}) => {
      sendJson(res, status, data, opts);
      logRequest(req, status, startedAt, logExtra);
    };

    try {
      const url = parseValidatedRequestUrl(req);
      if (!url) {
        respond(400, { ok: false, error: 'Invalid request URL or Host header' });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        respond(200, {
          ok: true,
          service: 'ordis-search',
          provider,
          configured: Boolean(apiKey),
          authRequired: Boolean(relayApiKey),
          cacheEntries: cache.size,
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/search') {
        if (!isAuthorizedBearer(req.headers.authorization, relayApiKey)) {
          respond(
            401,
            { ok: false, error: 'Unauthorized' },
            { extraHeaders: { 'WWW-Authenticate': 'Bearer realm="ordis-search"' } },
          );
          return;
        }

        const ip = extractClientIp(
          {
            xForwardedFor: req.headers['x-forwarded-for'],
            remoteAddress: req.socket?.remoteAddress,
          },
          { trustProxy, trustedProxyHops },
        );
        const rate = limiter.allow(ip, nowFn());
        if (!rate.allowed) {
          respond(
            429,
            { ok: false, error: 'Rate limit exceeded' },
            { extraHeaders: { 'Retry-After': String(rate.retryAfterSec) } },
          );
          return;
        }

        let body;
        try {
          body = await readJsonBody(req, maxBodyBytes);
        } catch (err) {
          const status = err && err.statusCode === 413 ? 413 : 400;
          const message = err instanceof Error ? err.message : 'Bad request';
          if (status === 413) {
            respond(413, { ok: false, error: message }, {
              close: true,
              onFinished: () => req.destroy(),
            });
          } else {
            respond(status, { ok: false, error: message });
          }
          return;
        }

        const normalized = normalizeSearchInput(body);
        if (!normalized.ok) {
          respond(400, { ok: false, error: normalized.error });
          return;
        }

        const key = cacheKeyForQuery(normalized.value);
        const cached = cache.get(key, nowFn());
        if (cached) {
          respond(200, { ok: true, cached: true, results: cached }, {}, { cached: true });
          return;
        }

        if (!apiKey) {
          respond(503, { ok: false, error: 'Relay SEARCH_API_KEY is not configured' });
          return;
        }

        const upstreamReq = buildUpstreamRequest(provider, apiKey, normalized.value);
        if (!upstreamReq) {
          respond(500, { ok: false, error: `Unsupported SEARCH_PROVIDER: ${provider}` });
          return;
        }

        try {
          const upstreamRes = await fetchImpl(upstreamReq.url, {
            method: upstreamReq.method,
            headers: upstreamReq.headers,
            redirect: 'error',
            signal: AbortSignal.timeout(upstreamTimeoutMs),
            ...(upstreamReq.body ? { body: upstreamReq.body } : {}),
          });
          if (!upstreamRes.ok) {
            respond(502, { ok: false, error: `Upstream HTTP ${upstreamRes.status}` });
            return;
          }
          const upstreamJson = await upstreamRes.json();
          const results = parseUpstreamResponse(
            provider,
            upstreamJson,
            normalized.value.maxResults,
            restrictDomains,
          );
          cache.set(key, results, nowFn());
          respond(
            200,
            { ok: true, cached: false, results },
            {},
            { cached: false, resultCount: results.length },
          );
        } catch (err) {
          const timedOut =
            err &&
            typeof err === 'object' &&
            (err.name === 'TimeoutError' || err.name === 'AbortError');
          respond(timedOut ? 504 : 502, {
            ok: false,
            error: timedOut
              ? 'Upstream search timed out'
              : err instanceof Error
                ? err.message
                : 'Upstream search failed',
          });
        }
        return;
      }

      respond(404, { ok: false, error: 'Not found' });
    } catch {
      if (!res.writableEnded) {
        respond(500, { ok: false, error: 'Internal server error' }, { close: true });
      }
    }
  });

  server.requestTimeout = Math.max(20_000, upstreamTimeoutMs + 5_000);
  server.headersTimeout = 10_000;
  server.maxHeadersCount = 30;
  server.flushCache = () => cache.saveToDisk(nowFn());
  server.on('close', () => {
    cache.cancelScheduledPersist();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const host = String(process.env.HOST ?? '127.0.0.1').trim() || '127.0.0.1';
  const port = parsePositiveInt(process.env.PORT, 8788, { min: 1, max: 65535 });
  const provider = String(process.env.SEARCH_PROVIDER ?? 'tavily').trim().toLowerCase();
  const server = createSearchServer();

  const shutdown = signal => {
    defaultLogger({
      ts: new Date().toISOString(),
      level: 'info',
      service: 'ordis-search',
      event: 'shutdown',
      signal,
    });
    server.flushCache();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  server.listen(port, host, () => {
    defaultLogger({
      ts: new Date().toISOString(),
      level: 'info',
      service: 'ordis-search',
      event: 'listening',
      host,
      port,
      provider,
    });
  });
}
