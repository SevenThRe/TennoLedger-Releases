/**
 * Optional zero-dependency Warframe Web Search Relay for TennoLedger Ordis.
 *
 * Environment variables:
 *   HOST=127.0.0.1
 *   PORT=8788
 *   TRUST_PROXY=true|false (default: false)
 *   SEARCH_PROVIDER=tavily|bocha|brave|serper (default: tavily)
 *   SEARCH_API_KEY=<upstream key>
 *   CACHE_TTL_MS=86400000 (default 24h)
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
  normalizeSearchInput,
  parsePositiveInt,
  parseUpstreamResponse,
} from './model.mjs';

const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RATE_LIMIT_PER_HOUR = 60;
const DEFAULT_RATE_WINDOW_MS = 60 * 60 * 1000;
const DEFAULT_MAX_BODY_BYTES = 16_384;
const DEFAULT_UPSTREAM_TIMEOUT_MS = 15_000;

function sendJson(res, status, data, { close = false, onFinished } = {}) {
  if (res.writableEnded) return;
  const payload = JSON.stringify(data);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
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

function clientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim();
    }
  }
  return req.socket?.remoteAddress ?? 'unknown';
}

export function createSearchServer(options = {}) {
  const provider = String(options.provider ?? process.env.SEARCH_PROVIDER ?? 'tavily')
    .trim()
    .toLowerCase();
  const apiKey = String(options.apiKey ?? process.env.SEARCH_API_KEY ?? '').trim();
  const cacheTtlMs = parsePositiveInt(
    options.cacheTtlMs ?? process.env.CACHE_TTL_MS,
    DEFAULT_CACHE_TTL_MS,
  );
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
  const maxBodyBytes = parsePositiveInt(options.maxBodyBytes, DEFAULT_MAX_BODY_BYTES);
  const upstreamTimeoutMs = parsePositiveInt(
    options.upstreamTimeoutMs,
    DEFAULT_UPSTREAM_TIMEOUT_MS,
  );
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const nowFn = options.now ?? Date.now;

  const cache = new MemoryTtlCache(cacheTtlMs);
  const limiter = new IpRateLimiter(rateLimitPerHour, rateLimitWindowMs, maxRateLimitBuckets);

  const server = http.createServer(async (req, res) => {
    try {
      const url = parseValidatedRequestUrl(req);
      if (!url) {
        sendJson(res, 400, { ok: false, error: 'Invalid request URL or Host header' });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, {
          ok: true,
          service: 'ordis-search',
          provider,
          configured: Boolean(apiKey),
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/search') {
        const rate = limiter.allow(clientIp(req, trustProxy), nowFn());
        if (!rate.allowed) {
          sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' });
          return;
        }

        let body;
        try {
          body = await readJsonBody(req, maxBodyBytes);
        } catch (err) {
          const status = err && err.statusCode === 413 ? 413 : 400;
          const message = err instanceof Error ? err.message : 'Bad request';
          if (status === 413) {
            sendJson(res, 413, { ok: false, error: message }, {
              close: true,
              onFinished: () => req.destroy(),
            });
          } else {
            sendJson(res, status, { ok: false, error: message });
          }
          return;
        }

        const normalized = normalizeSearchInput(body);
        if (!normalized.ok) {
          sendJson(res, 400, { ok: false, error: normalized.error });
          return;
        }

        const key = cacheKeyForQuery(normalized.value);
        const cached = cache.get(key, nowFn());
        if (cached) {
          sendJson(res, 200, { ok: true, cached: true, results: cached });
          return;
        }

        if (!apiKey) {
          sendJson(res, 503, { ok: false, error: 'Relay SEARCH_API_KEY is not configured' });
          return;
        }

        const upstreamReq = buildUpstreamRequest(provider, apiKey, normalized.value);
        if (!upstreamReq) {
          sendJson(res, 500, { ok: false, error: `Unsupported SEARCH_PROVIDER: ${provider}` });
          return;
        }

        try {
          const upstreamRes = await fetchImpl(upstreamReq.url, {
            method: upstreamReq.method,
            headers: upstreamReq.headers,
            signal: AbortSignal.timeout(upstreamTimeoutMs),
            ...(upstreamReq.body ? { body: upstreamReq.body } : {}),
          });
          if (!upstreamRes.ok) {
            sendJson(res, 502, { ok: false, error: `Upstream HTTP ${upstreamRes.status}` });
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
          sendJson(res, 200, { ok: true, cached: false, results });
        } catch (err) {
          const timedOut =
            err &&
            typeof err === 'object' &&
            (err.name === 'TimeoutError' || err.name === 'AbortError');
          sendJson(res, timedOut ? 504 : 502, {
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

      sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch {
      if (!res.writableEnded) {
        sendJson(res, 500, { ok: false, error: 'Internal server error' }, { close: true });
      }
    }
  });

  server.requestTimeout = Math.max(20_000, upstreamTimeoutMs + 5_000);
  server.headersTimeout = 10_000;
  server.maxHeadersCount = 30;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const host = String(process.env.HOST ?? '127.0.0.1').trim() || '127.0.0.1';
  const port = parsePositiveInt(process.env.PORT, 8788, { min: 1, max: 65535 });
  const provider = String(process.env.SEARCH_PROVIDER ?? 'tavily').trim().toLowerCase();
  const server = createSearchServer();
  server.listen(port, host, () => {
    console.log(`[ordis-search] listening on http://${host}:${port} (provider=${provider})`);
  });
}
