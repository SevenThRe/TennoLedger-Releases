/**
 * TennoLedger Wiki & Patch-Notes RAG + AI Gateway Service (`services/wiki-rag`).
 *
 * Node 24 built-in `node:http` + `node:sqlite` (WAL mode), zero external dependencies.
 * Indexes chunked Warframe Wiki & patch-notes articles, serves hybrid BM25 retrieval,
 * and exposes an optional quota-enforced multi-provider AI gateway proxy.
 */
import { lookup as defaultDnsLookup } from 'node:dns/promises';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import {
  ALLOWED_CATEGORIES,
  ALLOWED_PROVIDERS,
  SlidingWindowRateLimiter,
  buildGatewayRequest,
  chunkDocument,
  extractClientIp,
  extractGatewayResponse,
  isAuthorizedBearer,
  isSafeUpstreamBaseUrl,
  parsePositiveInt,
  scoreBm25Chunks,
  sendPinnedHttpsRequest,
  sha256Hex,
} from './model.mjs';

const MAX_BODY_BYTES = 4 * 1024 * 1024;

function defaultLogger(entry) {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

function openRagDb(dbPath) {
  if (dbPath && dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath || ':memory:');
  if (dbPath && dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS documents (
      doc_id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      lang TEXT NOT NULL,
      source_url TEXT NOT NULL,
      version_tag TEXT NOT NULL,
      content_sha256 TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chunks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_id TEXT NOT NULL,
      chunk_index INTEGER NOT NULL,
      title TEXT NOT NULL,
      heading TEXT NOT NULL,
      category TEXT NOT NULL,
      lang TEXT NOT NULL,
      source_url TEXT NOT NULL,
      version_tag TEXT NOT NULL,
      text TEXT NOT NULL,
      UNIQUE(doc_id, chunk_index)
    );
    CREATE INDEX IF NOT EXISTS idx_chunks_filter ON chunks(category, lang);

    CREATE TABLE IF NOT EXISTS quota_usage (
      client_key TEXT NOT NULL,
      day TEXT NOT NULL,
      requests INTEGER NOT NULL DEFAULT 0,
      tokens INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (client_key, day)
    );
  `);
  return db;
}

async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      const err = new Error('Payload too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    const err = new Error('Invalid JSON');
    err.statusCode = 400;
    throw err;
  }
}

export function createWikiRagServer(options = {}) {
  const adminToken = String(options.adminToken ?? process.env.WIKI_ADMIN_TOKEN ?? '').trim();
  const gatewayApiKey = String(options.gatewayApiKey ?? process.env.GATEWAY_API_KEY ?? '').trim();
  const upstreamProvider = String(
    options.upstreamProvider ?? process.env.AI_PROVIDER ?? 'openai',
  )
    .trim()
    .toLowerCase();
  const upstreamApiKey = String(
    options.upstreamApiKey ?? process.env.AI_UPSTREAM_API_KEY ?? '',
  ).trim();
  const upstreamBaseUrl = String(
    options.upstreamBaseUrl ?? process.env.AI_UPSTREAM_BASE_URL ?? '',
  ).trim();
  const dailyRequestQuota = parsePositiveInt(
    options.dailyRequestQuota ?? process.env.DAILY_REQUEST_QUOTA,
    100,
  );
  const dailyTokenQuota = parsePositiveInt(
    options.dailyTokenQuota ?? process.env.DAILY_TOKEN_QUOTA,
    200_000,
  );
  const dbPath = String(options.dbPath ?? process.env.WIKI_RAG_DB_PATH ?? '').trim();
  const trustProxy =
    options.trustProxy !== undefined
      ? Boolean(options.trustProxy)
      : String(process.env.TRUST_PROXY ?? 'false').toLowerCase() === 'true';
  const trustedProxyHops = parsePositiveInt(
    options.trustedProxyHops ?? process.env.TRUSTED_PROXY_HOPS,
    1,
    { min: 1, max: 16 },
  );
  const rateLimitPerMin = parsePositiveInt(
    options.rateLimitPerMin ?? process.env.RATE_LIMIT_PER_MIN,
    120,
  );
  const corsOrigin = String(options.corsOrigin ?? process.env.CORS_ORIGIN ?? '*').trim() || '*';
  const upstreamTimeoutMs = parsePositiveInt(options.upstreamTimeoutMs, 20_000);
  const fetchImpl = options.fetchImpl ?? null;
  const httpsRequestImpl = options.httpsRequestImpl;
  const dnsLookupImpl = options.dnsLookup ?? (fetchImpl ? null : defaultDnsLookup);
  const nowFn = options.now ?? Date.now;
  const logger = options.logger === undefined ? defaultLogger : options.logger;

  const db = openRagDb(dbPath);
  const limiter = new SlidingWindowRateLimiter(rateLimitPerMin, 60_000);

  const upsertDocStmt = db.prepare(`
    INSERT INTO documents (doc_id, title, category, lang, source_url, version_tag, content_sha256, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(doc_id) DO UPDATE SET
      title=excluded.title,
      category=excluded.category,
      lang=excluded.lang,
      source_url=excluded.source_url,
      version_tag=excluded.version_tag,
      content_sha256=excluded.content_sha256,
      updated_at=excluded.updated_at
  `);
  const deleteDocChunksStmt = db.prepare('DELETE FROM chunks WHERE doc_id = ?');
  const insertChunkStmt = db.prepare(`
    INSERT INTO chunks (doc_id, chunk_index, title, heading, category, lang, source_url, version_tag, text)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const countChunksStmt = db.prepare('SELECT COUNT(*) AS count FROM chunks');
  const getQuotaStmt = db.prepare(
    'SELECT requests, tokens FROM quota_usage WHERE client_key = ? AND day = ?',
  );
  const bumpQuotaStmt = db.prepare(`
    INSERT INTO quota_usage (client_key, day, requests, tokens)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(client_key, day) DO UPDATE SET
      requests = quota_usage.requests + excluded.requests,
      tokens = quota_usage.tokens + excluded.tokens
  `);
  const refundQuotaStmt = db.prepare(
    'UPDATE quota_usage SET requests = MAX(0, requests - 1), tokens = MAX(0, tokens - ?) WHERE client_key = ? AND day = ?',
  );
  const reconcileQuotaTokensStmt = db.prepare(
    'UPDATE quota_usage SET tokens = MAX(0, tokens + ? - ?) WHERE client_key = ? AND day = ?',
  );
  const reserveQuotaSlot = (
    clientKey,
    day,
    { estimatedPromptTokens, requestedMaxTokens, hasExplicitMaxTokens },
  ) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const current = getQuotaStmt.get(clientKey, day) ?? { requests: 0, tokens: 0 };
      const usedRequests = Number(current.requests);
      const usedTokens = Number(current.tokens);
      const remainingTokens = dailyTokenQuota - usedTokens;
      const usage = {
        requests: usedRequests,
        tokens: usedTokens,
        dailyRequestQuota,
        dailyTokenQuota,
      };
      if (
        usedRequests >= dailyRequestQuota ||
        remainingTokens <= 0 ||
        remainingTokens < estimatedPromptTokens
      ) {
        db.exec('ROLLBACK');
        return { allowed: false, usage };
      }

      let effectiveMaxTokens;
      let reservedTokens;
      if (hasExplicitMaxTokens) {
        reservedTokens = estimatedPromptTokens + requestedMaxTokens;
        if (reservedTokens > remainingTokens) {
          db.exec('ROLLBACK');
          return { allowed: false, usage };
        }
        effectiveMaxTokens = requestedMaxTokens;
      } else {
        effectiveMaxTokens = Math.min(
          requestedMaxTokens,
          Math.max(16, remainingTokens - estimatedPromptTokens),
        );
        reservedTokens = Math.min(remainingTokens, estimatedPromptTokens + effectiveMaxTokens);
      }

      bumpQuotaStmt.run(clientKey, day, 1, reservedTokens);
      db.exec('COMMIT');
      return { allowed: true, reservedTokens, effectiveMaxTokens };
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  };

  const loadChunks = ({ category, lang }) => {
    const clauses = [];
    const params = [];
    if (category) {
      clauses.push('category = ?');
      params.push(category);
    }
    if (lang) {
      clauses.push('lang = ?');
      params.push(lang);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    return db
      .prepare(
        `SELECT doc_id AS docId, chunk_index AS chunkIndex, title, heading, category, lang, source_url AS sourceUrl, version_tag AS versionTag, text FROM chunks ${where}`,
      )
      .all(...params);
  };

  const respond = (req, res, startedAt, status, body, extraHeaders = {}) => {
    if (!res.writableEnded) {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        ...extraHeaders,
      });
      res.end(body === null ? '' : JSON.stringify(body));
    }
    if (typeof logger === 'function') {
      logger({
        ts: new Date(nowFn()).toISOString(),
        level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
        service: 'wiki-rag',
        method: req.method,
        path: req.url,
        status,
        durationMs: Math.max(0, nowFn() - startedAt),
      });
    }
  };

  const server = http.createServer(async (req, res) => {
    const startedAt = nowFn();
    try {
      if (req.method === 'OPTIONS') {
        respond(req, res, startedAt, 204, null);
        return;
      }

      const url = new URL(req.url || '/', 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/health') {
        respond(req, res, startedAt, 200, {
          ok: true,
          service: 'wiki-rag',
          storage: dbPath && dbPath !== ':memory:' ? 'sqlite-wal' : 'sqlite-memory',
          indexedChunks: Number(countChunksStmt.get()?.count ?? 0),
          gatewayConfigured: Boolean(upstreamApiKey),
          gatewayProvider: upstreamProvider,
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/index/documents') {
        if (!isAuthorizedBearer(req.headers.authorization, adminToken)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const body = await readJsonBody(req);
        const docs = Array.isArray(body.documents) ? body.documents : [];
        if (docs.length === 0 || docs.length > 200) {
          respond(req, res, startedAt, 400, {
            ok: false,
            error: 'documents must be a non-empty array (max 200)',
          });
          return;
        }
        const updatedAt = new Date(nowFn()).toISOString();
        let indexedDocs = 0;
        let indexedChunks = 0;

        db.exec('BEGIN IMMEDIATE');
        try {
          for (const doc of docs) {
            const docId = String(doc?.docId ?? '').trim();
            const title = String(doc?.title ?? '').trim();
            const content = String(doc?.content ?? '').trim();
            if (!docId || docId.length > 128 || !title || !content) continue;
            const category = ALLOWED_CATEGORIES.has(doc.category) ? doc.category : 'wiki';
            const lang = doc.lang === 'en' ? 'en' : 'zh';
            const sourceUrl = String(doc.sourceUrl ?? '').trim().slice(0, 512);
            const versionTag = String(doc.versionTag ?? '').trim().slice(0, 64);

            upsertDocStmt.run(
              docId,
              title.slice(0, 200),
              category,
              lang,
              sourceUrl,
              versionTag,
              sha256Hex(content),
              updatedAt,
            );
            deleteDocChunksStmt.run(docId);

            const pieces = chunkDocument(content, {
              chunkSize: doc.chunkSize ?? 480,
              overlap: doc.overlap ?? 80,
            });
            pieces.forEach((piece, idx) => {
              insertChunkStmt.run(
                docId,
                idx,
                title.slice(0, 200),
                piece.heading,
                category,
                lang,
                sourceUrl,
                versionTag,
                piece.text,
              );
              indexedChunks += 1;
            });
            indexedDocs += 1;
          }
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }

        respond(req, res, startedAt, 201, {
          ok: true,
          indexedDocs,
          indexedChunks,
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/retrieve') {
        const clientIp = extractClientIp(
          {
            xForwardedFor: req.headers['x-forwarded-for'],
            remoteAddress: req.socket?.remoteAddress,
          },
          { trustProxy, trustedProxyHops },
        );
        const rate = limiter.allow(clientIp, nowFn());
        if (!rate.allowed) {
          respond(
            req,
            res,
            startedAt,
            429,
            { ok: false, error: 'Rate limit exceeded' },
            { 'Retry-After': String(rate.retryAfterSec) },
          );
          return;
        }
        const body = await readJsonBody(req);
        const query = String(body?.query ?? '').trim();
        if (!query || query.length > 300) {
          respond(req, res, startedAt, 400, { ok: false, error: 'query (1-300 chars) is required' });
          return;
        }
        const category =
          typeof body.category === 'string' && ALLOWED_CATEGORIES.has(body.category)
            ? body.category
            : '';
        const lang = body.lang === 'en' || body.lang === 'zh' ? body.lang : '';
        const topK = parsePositiveInt(body.topK, 6, { min: 1, max: 20 });

        const candidates = loadChunks({ category, lang });
        const hits = scoreBm25Chunks(query, candidates, { topK });
        respond(req, res, startedAt, 200, {
          ok: true,
          query,
          hits,
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/gateway/chat') {
        const clientIp = extractClientIp(
          {
            xForwardedFor: req.headers['x-forwarded-for'],
            remoteAddress: req.socket?.remoteAddress,
          },
          { trustProxy, trustedProxyHops },
        );
        const rate = limiter.allow(clientIp, nowFn());
        if (!rate.allowed) {
          respond(
            req,
            res,
            startedAt,
            429,
            { ok: false, error: 'Rate limit exceeded' },
            { 'Retry-After': String(rate.retryAfterSec) },
          );
          return;
        }
        if (!isAuthorizedBearer(req.headers.authorization, gatewayApiKey)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        if (!upstreamApiKey) {
          respond(req, res, startedAt, 503, {
            ok: false,
            error: 'AI gateway upstream API key is not configured',
          });
          return;
        }

        const body = await readJsonBody(req);
        const messages = Array.isArray(body?.messages) ? body.messages : [];
        if (messages.length === 0 || messages.length > 40) {
          respond(req, res, startedAt, 400, { ok: false, error: 'messages array is required' });
          return;
        }
        if (messages.some(m => !m || typeof m !== 'object' || Array.isArray(m))) {
          respond(req, res, startedAt, 400, {
            ok: false,
            error: 'Each message in messages must be a JSON object',
          });
          return;
        }
        const requestedProvider =
          body.provider !== undefined && body.provider !== null && String(body.provider).trim() !== ''
            ? String(body.provider).trim().toLowerCase()
            : upstreamProvider;
        if (!ALLOWED_PROVIDERS.has(requestedProvider)) {
          respond(req, res, startedAt, 400, {
            ok: false,
            error: `Unsupported provider: ${requestedProvider}`,
          });
          return;
        }
        if (requestedProvider !== upstreamProvider) {
          respond(req, res, startedAt, 400, {
            ok: false,
            error: `Requested provider ${requestedProvider} does not match configured upstream provider`,
          });
          return;
        }
        const provider = upstreamProvider;

        let citations = [];
        const finalMessages = messages.map(m => ({
          role: m.role === 'system' || m.role === 'assistant' ? m.role : 'user',
          content: String(m.content ?? '').slice(0, 8000),
        }));

        if (body.rag !== false) {
          const lastUser = [...finalMessages].reverse().find(m => m.role === 'user');
          if (lastUser?.content) {
            citations = scoreBm25Chunks(lastUser.content, loadChunks({}), {
              topK: parsePositiveInt(body.topK, 4, { min: 1, max: 8 }),
            });
            if (citations.length > 0) {
              const contextBlock = citations
                .map((c, i) => `[${i + 1}] ${c.title}${c.heading ? ` > ${c.heading}` : ''}: ${c.text}`)
                .join('\n');
              finalMessages.unshift({
                role: 'system',
                content: `Use the following verified Warframe Wiki / patch-notes excerpts when relevant:\n${contextBlock}`,
              });
            }
          }
        }

        const totalPromptChars = finalMessages.reduce((sum, m) => sum + m.content.length, 0);
        const estimatedPromptTokens = Math.max(1, Math.ceil(totalPromptChars / 4));
        const hasExplicitMaxTokens =
          body.maxTokens !== undefined && body.maxTokens !== null && body.maxTokens !== '';
        const requestedMaxTokens = parsePositiveInt(body.maxTokens, 512, { min: 16, max: 4096 });

        const clientKey = String(clientIp || 'unknown').slice(0, 96);
        const day = new Date(nowFn()).toISOString().slice(0, 10);
        const reservation = reserveQuotaSlot(clientKey, day, {
          estimatedPromptTokens,
          requestedMaxTokens,
          hasExplicitMaxTokens,
        });
        if (!reservation.allowed) {
          respond(req, res, startedAt, 429, {
            ok: false,
            error: 'Daily AI gateway quota exceeded',
            usage: reservation.usage,
          });
          return;
        }

        let quotaRefunded = false;
        const refundSlot = () => {
          if (!quotaRefunded) {
            quotaRefunded = true;
            refundQuotaStmt.run(reservation.reservedTokens, clientKey, day);
          }
        };

        try {
          const upstreamReq = buildGatewayRequest(provider, upstreamApiKey, {
            model: body.model,
            messages: finalMessages,
            maxTokens: reservation.effectiveMaxTokens,
            customBaseUrl: upstreamBaseUrl,
          });

          if (!isSafeUpstreamBaseUrl(upstreamReq.url)) {
            refundSlot();
            respond(req, res, startedAt, 400, {
              ok: false,
              error: 'Blocked unsafe upstream URL',
            });
            return;
          }

          let upstreamRes;
          try {
            upstreamRes = await sendPinnedHttpsRequest(upstreamReq.url, {
              method: upstreamReq.method,
              headers: upstreamReq.headers,
              body: upstreamReq.body,
              timeoutMs: upstreamTimeoutMs,
              dnsLookupImpl,
              fetchImpl,
              httpsRequestImpl,
            });
          } catch (err) {
            if (err?.code === 'SSRF_BLOCKED') {
              refundSlot();
              respond(req, res, startedAt, 400, {
                ok: false,
                error: 'Blocked private or unresolvable upstream host',
              });
              return;
            }
            throw err;
          }
          if (!upstreamRes.ok) {
            refundSlot();
            respond(req, res, startedAt, 502, {
              ok: false,
              error: `Upstream AI HTTP ${upstreamRes.status}`,
            });
            return;
          }
          const upstreamJson = await upstreamRes.json();
          const extracted = extractGatewayResponse(provider, upstreamJson);
          const countedTokens = Math.max(1, extracted.totalTokens || Math.ceil(extracted.text.length / 4));
          reconcileQuotaTokensStmt.run(countedTokens, reservation.reservedTokens, clientKey, day);

          respond(req, res, startedAt, 200, {
            ok: true,
            provider,
            reply: extracted.text,
            tokensUsed: countedTokens,
            citations,
          });
          return;
        } catch (err) {
          refundSlot();
          throw err;
        }
      }

      respond(req, res, startedAt, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      const status =
        err?.statusCode === 413
          ? 413
          : err?.statusCode === 400 || err?.message?.startsWith('Invalid')
            ? 400
            : 500;
      respond(req, res, startedAt, status, {
        ok: false,
        error: status < 500 ? err.message : 'Internal server error',
      });
    }
  });

  server.requestTimeout = Math.max(25_000, upstreamTimeoutMs + 5_000);
  server.headersTimeout = 10_000;
  server.on('close', () => {
    try {
      db.close();
    } catch {
      // already closed
    }
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const host = process.env.HOST ?? '127.0.0.1';
  const port = parsePositiveInt(process.env.PORT, 8794, { min: 1, max: 65535 });
  const server = createWikiRagServer({
    dbPath: resolve(process.env.WIKI_RAG_DB_PATH ?? './data/wiki-rag.sqlite'),
  });
  const shutdown = signal => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'wiki-rag', event: 'shutdown', signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  server.listen(port, host, () => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'wiki-rag', event: 'listening', host, port });
  });
}
