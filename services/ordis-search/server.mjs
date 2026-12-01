/**
 * Optional zero-dependency Warframe Web Search Relay for TennoLedger Ordis.
 *
 * Environment variables:
 *   PORT=8788
 *   SEARCH_PROVIDER=tavily|bocha|brave|serper (default: tavily)
 *   SEARCH_API_KEY=<upstream key>
 *   CACHE_TTL_MS=86400000 (default 24h)
 *   RATE_LIMIT_PER_HOUR=60
 *   RESTRICT_DOMAINS=true|false (default: true)
 */
import http from 'node:http';
import {
  IpRateLimiter,
  MemoryTtlCache,
  buildUpstreamRequest,
  cacheKeyForQuery,
  normalizeSearchInput,
  parseUpstreamResponse,
} from './model.mjs';

const PORT = Number(process.env.PORT ?? 8788);
const PROVIDER = String(process.env.SEARCH_PROVIDER ?? 'tavily').trim().toLowerCase();
const API_KEY = String(process.env.SEARCH_API_KEY ?? '').trim();
const CACHE_TTL_MS = Number(process.env.CACHE_TTL_MS ?? 24 * 60 * 60 * 1000);
const RATE_LIMIT_PER_HOUR = Number(process.env.RATE_LIMIT_PER_HOUR ?? 60);
const RESTRICT_DOMAINS = String(process.env.RESTRICT_DOMAINS ?? 'true').toLowerCase() !== 'false';

const cache = new MemoryTtlCache(CACHE_TTL_MS);
const limiter = new IpRateLimiter(RATE_LIMIT_PER_HOUR, 60 * 60 * 1000);

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readJsonBody(req, maxBytes = 16_384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress ?? 'unknown';
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'GET' && url.pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      service: 'ordis-search',
      provider: PROVIDER,
      configured: Boolean(API_KEY),
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/search') {
    const rate = limiter.allow(clientIp(req));
    if (!rate.allowed) {
      sendJson(res, 429, { ok: false, error: 'Rate limit exceeded' });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Bad request' });
      return;
    }

    const normalized = normalizeSearchInput(body);
    if (!normalized.ok) {
      sendJson(res, 400, { ok: false, error: normalized.error });
      return;
    }

    const key = cacheKeyForQuery(normalized.value);
    const cached = cache.get(key);
    if (cached) {
      sendJson(res, 200, { ok: true, cached: true, results: cached });
      return;
    }

    if (!API_KEY) {
      sendJson(res, 503, { ok: false, error: 'Relay SEARCH_API_KEY is not configured' });
      return;
    }

    const upstreamReq = buildUpstreamRequest(PROVIDER, API_KEY, normalized.value);
    if (!upstreamReq) {
      sendJson(res, 500, { ok: false, error: `Unsupported SEARCH_PROVIDER: ${PROVIDER}` });
      return;
    }

    try {
      const upstreamRes = await fetch(upstreamReq.url, {
        method: upstreamReq.method,
        headers: upstreamReq.headers,
        ...(upstreamReq.body ? { body: upstreamReq.body } : {}),
      });
      if (!upstreamRes.ok) {
        sendJson(res, 502, { ok: false, error: `Upstream HTTP ${upstreamRes.status}` });
        return;
      }
      const upstreamJson = await upstreamRes.json();
      const results = parseUpstreamResponse(
        PROVIDER,
        upstreamJson,
        normalized.value.maxResults,
        RESTRICT_DOMAINS,
      );
      cache.set(key, results);
      sendJson(res, 200, { ok: true, cached: false, results });
    } catch (err) {
      sendJson(res, 502, {
        ok: false,
        error: err instanceof Error ? err.message : 'Upstream search failed',
      });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, () => {
  console.log(`[ordis-search] listening on http://0.0.0.0:${PORT} (provider=${PROVIDER})`);
});
