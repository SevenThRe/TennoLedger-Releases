/**
 * TennoLedger Always-On Alert Relay Service (`services/alert-relay`).
 *
 * Node 24 built-in `node:http` + `node:sqlite` (WAL mode), zero external dependencies.
 * Evaluates WorldState & price target rules and dispatches deduplicated alerts to
 * Discord, Telegram, Bark, and Web Push endpoints.
 */
import { randomUUID } from 'node:crypto';
import { lookup as defaultDnsLookup } from 'node:dns/promises';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import {
  BadRequestError,
  OWNER_ID_RE,
  SlidingWindowRateLimiter,
  buildChannelDispatchRequest,
  computeFailureBackoffMs,
  extractClientIp,
  isAuthorizedBearer,
  issueOwnerToken,
  matchRuleAgainstEvent,
  parsePositiveInt,
  parseRetryAfterMs,
  sendPinnedHttpsRequest,
  validateAlertRule,
  verifyOwnerToken,
} from './model.mjs';

const MAX_BODY_BYTES = 512 * 1024;
const DEFAULT_DISPATCH_CONCURRENCY = 4;

async function runWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const poolSize = Math.min(concurrency, items.length);
  const runners = Array.from({ length: poolSize }, async () => {
    while (true) {
      const current = nextIndex;
      nextIndex += 1;
      if (current >= items.length) break;
      results[current] = await worker(items[current], current);
    }
  });
  await Promise.all(runners);
  return results;
}

function defaultLogger(entry) {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

function openAlertDb(dbPath) {
  if (dbPath && dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath || ':memory:');
  if (dbPath && dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS alert_rules (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      label TEXT NOT NULL,
      rule_type TEXT NOT NULL,
      channel TEXT NOT NULL,
      target_json TEXT NOT NULL,
      condition_json TEXT NOT NULL,
      cooldown_sec INTEGER NOT NULL,
      last_triggered_at_ms INTEGER NOT NULL DEFAULT 0,
      next_eligible_at_ms INTEGER NOT NULL DEFAULT 0,
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_alert_rules_owner ON alert_rules(owner_id);

    CREATE TABLE IF NOT EXISTS delivery_log (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      http_status INTEGER NOT NULL DEFAULT 0,
      delivered_at TEXT NOT NULL
    );
  `);
  const cols = new Set(db.prepare('PRAGMA table_info(alert_rules)').all().map(c => c.name));
  if (!cols.has('next_eligible_at_ms')) {
    db.exec('ALTER TABLE alert_rules ADD COLUMN next_eligible_at_ms INTEGER NOT NULL DEFAULT 0');
  }
  if (!cols.has('consecutive_failures')) {
    db.exec('ALTER TABLE alert_rules ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0');
  }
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

export function createAlertRelayServer(options = {}) {
  const evaluatorToken = String(
    options.evaluatorToken ?? process.env.ALERT_EVALUATOR_TOKEN ?? '',
  ).trim();
  const ownerTokenSecret = String(
    options.ownerTokenSecret ??
      options.clientToken ??
      process.env.ALERT_OWNER_TOKEN_SECRET ??
      process.env.ALERT_CLIENT_TOKEN ??
      '',
  ).trim();
  const dbPath = String(options.dbPath ?? process.env.ALERT_RELAY_DB_PATH ?? '').trim();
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
  const dispatchTimeoutMs = parsePositiveInt(options.dispatchTimeoutMs, 8_000);
  const dispatchConcurrency = parsePositiveInt(
    options.dispatchConcurrency ?? process.env.ALERT_DISPATCH_CONCURRENCY,
    DEFAULT_DISPATCH_CONCURRENCY,
    { min: 1, max: 16 },
  );
  const corsOrigin = String(options.corsOrigin ?? process.env.CORS_ORIGIN ?? '*').trim() || '*';
  const fetchImpl = options.fetchImpl ?? null;
  const httpsRequestImpl = options.httpsRequestImpl;
  const dnsLookupImpl = options.dnsLookup ?? (fetchImpl ? null : defaultDnsLookup);
  const nowFn = options.now ?? Date.now;
  const logger = options.logger === undefined ? defaultLogger : options.logger;

  const db = openAlertDb(dbPath);
  const limiter = new SlidingWindowRateLimiter(rateLimitPerMin, 60_000);

  const insertRuleStmt = db.prepare(`
    INSERT INTO alert_rules (
      id, owner_id, label, rule_type, channel, target_json, condition_json,
      cooldown_sec, last_triggered_at_ms, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);
  const listOwnerRulesStmt = db.prepare(
    'SELECT id, owner_id AS ownerId, label, rule_type AS ruleType, channel, condition_json AS conditionJson, cooldown_sec AS cooldownSec, last_triggered_at_ms AS lastTriggeredAtMs, next_eligible_at_ms AS nextEligibleAtMs, consecutive_failures AS consecutiveFailures, created_at AS createdAt FROM alert_rules WHERE owner_id = ? ORDER BY created_at DESC',
  );
  const listAllRulesStmt = db.prepare(
    'SELECT id, owner_id AS ownerId, label, rule_type AS ruleType, channel, target_json AS targetJson, condition_json AS conditionJson, cooldown_sec AS cooldownSec, last_triggered_at_ms AS lastTriggeredAtMs, next_eligible_at_ms AS nextEligibleAtMs, consecutive_failures AS consecutiveFailures FROM alert_rules',
  );
  const deleteRuleStmt = db.prepare('DELETE FROM alert_rules WHERE id = ?');
  const deleteOwnerRuleStmt = db.prepare('DELETE FROM alert_rules WHERE id = ? AND owner_id = ?');
  const claimCooldownStmt = db.prepare(
    'UPDATE alert_rules SET last_triggered_at_ms = ?, next_eligible_at_ms = ? + cooldown_sec * 1000 WHERE id = ? AND next_eligible_at_ms <= ? AND (last_triggered_at_ms = 0 OR (? - last_triggered_at_ms) >= cooldown_sec * 1000)',
  );
  const markSuccessStmt = db.prepare(
    'UPDATE alert_rules SET consecutive_failures = 0 WHERE id = ? AND last_triggered_at_ms = ?',
  );
  const applyFailureBackoffStmt = db.prepare(
    'UPDATE alert_rules SET last_triggered_at_ms = ?, next_eligible_at_ms = ?, consecutive_failures = consecutive_failures + 1 WHERE id = ? AND last_triggered_at_ms = ?',
  );
  const insertDeliveryStmt = db.prepare(
    'INSERT INTO delivery_log (id, rule_id, channel, title, status, http_status, delivered_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const listDeliveriesStmt = db.prepare(
    'SELECT id, rule_id AS ruleId, channel, title, status, http_status AS httpStatus, delivered_at AS deliveredAt FROM delivery_log ORDER BY delivered_at DESC LIMIT ?',
  );
  const listOwnerDeliveriesStmt = db.prepare(
    `SELECT d.id, d.rule_id AS ruleId, d.channel, d.title, d.status, d.http_status AS httpStatus, d.delivered_at AS deliveredAt
     FROM delivery_log d
     INNER JOIN alert_rules r ON r.id = d.rule_id
     WHERE r.owner_id = ?
     ORDER BY d.delivered_at DESC
     LIMIT ?`,
  );
  const countRulesStmt = db.prepare('SELECT COUNT(*) AS count FROM alert_rules');

  const respond = (req, res, startedAt, status, body, extraHeaders = {}) => {
    if (!res.writableEnded) {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        ...extraHeaders,
      });
      res.end(body === null ? '' : JSON.stringify(body));
    }
    if (typeof logger === 'function') {
      logger({
        ts: new Date(nowFn()).toISOString(),
        level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
        service: 'alert-relay',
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
          service: 'alert-relay',
          storage: dbPath && dbPath !== ':memory:' ? 'sqlite-wal' : 'sqlite-memory',
          activeRules: Number(countRulesStmt.get()?.count ?? 0),
        });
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
          req,
          res,
          startedAt,
          429,
          { ok: false, error: 'Rate limit exceeded' },
          { 'Retry-After': String(rate.retryAfterSec) },
        );
        return;
      }

      const resolveCallerAuth = header => {
        if (isAuthorizedBearer(header, evaluatorToken)) {
          return { role: 'admin', ownerId: null };
        }
        const verifiedOwner = verifyOwnerToken(header, ownerTokenSecret);
        if (verifiedOwner) {
          return { role: 'owner', ownerId: verifiedOwner };
        }
        return null;
      };

      if (req.method === 'POST' && url.pathname === '/api/v1/admin/owner-tokens') {
        if (!isAuthorizedBearer(req.headers.authorization, evaluatorToken)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        if (!ownerTokenSecret) {
          respond(req, res, startedAt, 503, { ok: false, error: 'Owner token secret is not configured' });
          return;
        }
        const body = await readJsonBody(req);
        const targetOwner = String(body?.ownerId ?? '').trim();
        if (!OWNER_ID_RE.test(targetOwner)) {
          respond(req, res, startedAt, 400, { ok: false, error: 'Invalid ownerId' });
          return;
        }
        respond(req, res, startedAt, 201, {
          ok: true,
          ownerId: targetOwner,
          token: issueOwnerToken(targetOwner, ownerTokenSecret),
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/rules') {
        const auth = resolveCallerAuth(req.headers.authorization);
        if (!auth) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const rawBody = await readJsonBody(req);
        let rulePayload = rawBody;
        if (auth.role === 'owner') {
          const requestedOwner =
            rawBody && typeof rawBody === 'object' && rawBody.ownerId !== undefined
              ? String(rawBody.ownerId).trim()
              : '';
          if (requestedOwner && requestedOwner !== auth.ownerId) {
            respond(req, res, startedAt, 403, { ok: false, error: 'Forbidden: ownerId mismatch' });
            return;
          }
          rulePayload =
            rawBody && typeof rawBody === 'object' ? { ...rawBody, ownerId: auth.ownerId } : rawBody;
        }
        const clean = validateAlertRule(rulePayload);
        const id = randomUUID();
        const createdAt = new Date(nowFn()).toISOString();
        insertRuleStmt.run(
          id,
          clean.ownerId,
          clean.label,
          clean.ruleType,
          clean.channel,
          JSON.stringify(clean.target),
          JSON.stringify(clean.condition),
          clean.cooldownSec,
          createdAt,
        );
        // Never echo secret webhook/botToken back after creation
        respond(req, res, startedAt, 201, {
          ok: true,
          rule: {
            id,
            ownerId: clean.ownerId,
            label: clean.label,
            ruleType: clean.ruleType,
            channel: clean.channel,
            condition: clean.condition,
            cooldownSec: clean.cooldownSec,
            createdAt,
          },
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/rules') {
        const auth = resolveCallerAuth(req.headers.authorization);
        if (!auth) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const requestedOwnerId = (url.searchParams.get('ownerId') || '').trim();
        let ownerId;
        if (auth.role === 'owner') {
          if (requestedOwnerId && requestedOwnerId !== auth.ownerId) {
            respond(req, res, startedAt, 403, { ok: false, error: 'Forbidden: ownerId mismatch' });
            return;
          }
          ownerId = auth.ownerId;
        } else {
          if (!requestedOwnerId) {
            respond(req, res, startedAt, 400, { ok: false, error: 'ownerId query param is required' });
            return;
          }
          ownerId = requestedOwnerId;
        }
        const rows = listOwnerRulesStmt.all(ownerId);
        respond(req, res, startedAt, 200, {
          ok: true,
          rules: rows.map(r => ({
            id: r.id,
            ownerId: r.ownerId,
            label: r.label,
            ruleType: r.ruleType,
            channel: r.channel,
            condition: JSON.parse(r.conditionJson),
            cooldownSec: Number(r.cooldownSec),
            lastTriggeredAtMs: Number(r.lastTriggeredAtMs),
            createdAt: r.createdAt,
          })),
        });
        return;
      }

      const delMatch = url.pathname.match(/^\/api\/v1\/rules\/([a-f0-9-]{36})$/);
      if (req.method === 'DELETE' && delMatch) {
        const auth = resolveCallerAuth(req.headers.authorization);
        if (!auth) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const requestedOwnerId = (url.searchParams.get('ownerId') || '').trim();
        let info;
        if (auth.role === 'owner') {
          if (requestedOwnerId && requestedOwnerId !== auth.ownerId) {
            respond(req, res, startedAt, 403, { ok: false, error: 'Forbidden: ownerId mismatch' });
            return;
          }
          info = deleteOwnerRuleStmt.run(delMatch[1], auth.ownerId);
        } else {
          info = requestedOwnerId
            ? deleteOwnerRuleStmt.run(delMatch[1], requestedOwnerId)
            : deleteRuleStmt.run(delMatch[1]);
        }
        if (info.changes === 0) {
          respond(req, res, startedAt, 404, { ok: false, error: 'Rule not found' });
          return;
        }
        respond(req, res, startedAt, 200, { ok: true, deletedId: delMatch[1] });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/v1/evaluate') {
        if (!isAuthorizedBearer(req.headers.authorization, evaluatorToken)) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const body = await readJsonBody(req);
        const events = Array.isArray(body.events) ? body.events : body.event ? [body.event] : [];
        if (events.length === 0 || events.length > 200) {
          respond(req, res, startedAt, 400, { ok: false, error: 'events array is required' });
          return;
        }

        const rules = listAllRulesStmt.all().map(r => ({
          id: r.id,
          ownerId: r.ownerId,
          label: r.label,
          ruleType: r.ruleType,
          channel: r.channel,
          target: JSON.parse(r.targetJson),
          condition: JSON.parse(r.conditionJson),
          cooldownSec: Number(r.cooldownSec),
          lastTriggeredAtMs: Number(r.lastTriggeredAtMs),
          nextEligibleAtMs: Number(r.nextEligibleAtMs),
          consecutiveFailures: Number(r.consecutiveFailures),
        }));

        const nowMs = nowFn();
        const tasks = [];
        const matchedRuleIds = new Set();

        for (const event of events) {
          for (const rule of rules) {
            if (matchedRuleIds.has(rule.id)) continue;
            const alert = matchRuleAgainstEvent(rule, event, nowMs);
            if (!alert) continue;
            const claimed = claimCooldownStmt.run(nowMs, nowMs, rule.id, nowMs, nowMs);
            if (claimed.changes === 0) continue;
            matchedRuleIds.add(rule.id);
            tasks.push({ rule, alert, prevTriggeredAtMs: rule.lastTriggeredAtMs });
          }
        }

        const deliveries = await runWithConcurrency(
          tasks,
          dispatchConcurrency,
          async ({ rule, alert, prevTriggeredAtMs }) => {
            const dispatchReq = buildChannelDispatchRequest(rule.channel, rule.target, alert);
            let statusText = 'sent';
            let httpStatus = 200;
            let retryAfterMs = 0;
            let ssrfBlocked = false;
            try {
              const outRes = await sendPinnedHttpsRequest(dispatchReq.url, {
                method: dispatchReq.method,
                headers: dispatchReq.headers,
                body: dispatchReq.body,
                timeoutMs: dispatchTimeoutMs,
                dnsLookupImpl,
                fetchImpl,
                httpsRequestImpl,
              });
              httpStatus = outRes.status;
              if (!outRes.ok) {
                statusText = 'failed';
                const retryAfterHeader =
                  typeof outRes.headers?.get === 'function'
                    ? outRes.headers.get('retry-after')
                    : outRes.headers?.['retry-after'] ?? outRes.headers?.['Retry-After'];
                retryAfterMs = parseRetryAfterMs(retryAfterHeader, nowMs);
              }
            } catch (err) {
              statusText = 'error';
              httpStatus = 0;
              ssrfBlocked = err?.code === 'SSRF_BLOCKED';
            }

            if (statusText === 'sent') {
              rule.lastTriggeredAtMs = nowMs;
              markSuccessStmt.run(rule.id, nowMs);
            } else {
              const backoffMs = computeFailureBackoffMs({
                httpStatus,
                ssrfBlocked,
                retryAfterMs,
                cooldownSec: rule.cooldownSec,
                consecutiveFailures: rule.consecutiveFailures,
              });
              applyFailureBackoffStmt.run(prevTriggeredAtMs, nowMs + backoffMs, rule.id, nowMs);
            }
            const deliveryId = randomUUID();
            const deliveredAt = new Date(nowMs).toISOString();
            insertDeliveryStmt.run(
              deliveryId,
              rule.id,
              rule.channel,
              alert.title,
              statusText,
              httpStatus,
              deliveredAt,
            );
            return {
              id: deliveryId,
              ruleId: rule.id,
              channel: rule.channel,
              title: alert.title,
              status: statusText,
              httpStatus,
            };
          },
        );

        respond(req, res, startedAt, 200, {
          ok: true,
          evaluatedEvents: events.length,
          triggeredCount: deliveries.length,
          deliveries,
        });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/v1/deliveries') {
        const auth = resolveCallerAuth(req.headers.authorization);
        if (!auth) {
          respond(req, res, startedAt, 401, { ok: false, error: 'Unauthorized' });
          return;
        }
        const limit = parsePositiveInt(url.searchParams.get('limit'), 30, { min: 1, max: 100 });
        const requestedOwnerId = (url.searchParams.get('ownerId') || '').trim();
        let rows;
        if (auth.role === 'owner') {
          if (requestedOwnerId && requestedOwnerId !== auth.ownerId) {
            respond(req, res, startedAt, 403, { ok: false, error: 'Forbidden: ownerId mismatch' });
            return;
          }
          rows = listOwnerDeliveriesStmt.all(auth.ownerId, limit);
        } else {
          rows = requestedOwnerId
            ? listOwnerDeliveriesStmt.all(requestedOwnerId, limit)
            : listDeliveriesStmt.all(limit);
        }
        respond(req, res, startedAt, 200, { ok: true, deliveries: rows });
        return;
      }

      respond(req, res, startedAt, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      const status =
        err?.statusCode === 413
          ? 413
          : err?.statusCode === 400 || err instanceof BadRequestError
            ? 400
            : 500;
      respond(req, res, startedAt, status, {
        ok: false,
        error: status < 500 ? err.message : 'Internal server error',
      });
    }
  });

  server.requestTimeout = 15_000;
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
  const port = parsePositiveInt(process.env.PORT, 8796, { min: 1, max: 65535 });
  const server = createAlertRelayServer({
    dbPath: resolve(process.env.ALERT_RELAY_DB_PATH ?? './data/alert-relay.sqlite'),
  });
  const shutdown = signal => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'alert-relay', event: 'shutdown', signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  server.listen(port, host, () => {
    defaultLogger({ ts: new Date().toISOString(), level: 'info', service: 'alert-relay', event: 'listening', host, port });
  });
}
