/**
 * Pure domain model for TennoLedger Wiki & Patch-Notes RAG + AI Gateway (`services/wiki-rag`).
 *
 * Implements:
 *   - Hybrid EN + CJK bigram/unigram tokenizer
 *   - Heading-aware overlapping document chunker
 *   - Okapi BM25 + exact-phrase + title-boost hybrid ranker
 *   - Multi-provider AI gateway adapter (openai / anthropic / gemini / deepseek / openai-compatible)
 *   - Daily request & token quota enforcer
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export const ALLOWED_CATEGORIES = new Set(['wiki', 'patch_notes', 'build_guide', 'mechanics']);
export const ALLOWED_PROVIDERS = new Set(['openai', 'anthropic', 'gemini', 'deepseek', 'openai-compatible']);

export function parsePositiveInt(raw, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const text = typeof raw === 'string' ? raw.trim() : String(raw);
  if (!/^\d+$/.test(text)) return fallback;
  const parsed = Number(text);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

export function isAuthorizedBearer(header, expectedToken) {
  if (!expectedToken) return false;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const provided = header.slice(7).trim();
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(String(expectedToken), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function extractClientIp(
  { xForwardedFor, remoteAddress },
  { trustProxy = false, trustedProxyHops = 1 } = {},
) {
  if (trustProxy && typeof xForwardedFor === 'string' && xForwardedFor.trim()) {
    const hops = xForwardedFor
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    if (hops.length > 0) {
      const offset = parsePositiveInt(trustedProxyHops, 1, { min: 1, max: 16 });
      return hops[Math.max(0, hops.length - offset)];
    }
  }
  return remoteAddress || 'unknown';
}

export class SlidingWindowRateLimiter {
  constructor(maxRequests = 120, windowMs = 60_000, maxBuckets = 10_000) {
    this.maxRequests = parsePositiveInt(maxRequests, 120);
    this.windowMs = parsePositiveInt(windowMs, 60_000);
    this.maxBuckets = parsePositiveInt(maxBuckets, 10_000);
    this.buckets = new Map();
  }

  allow(ip, now = Date.now()) {
    const key = String(ip || 'unknown');
    const list = (this.buckets.get(key) ?? []).filter(ts => now - ts < this.windowMs);
    this.buckets.delete(key);
    if (this.buckets.size >= this.maxBuckets) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined) this.buckets.delete(oldest);
    }
    if (list.length >= this.maxRequests) {
      this.buckets.set(key, list);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.max(1, Math.ceil((this.windowMs - (now - list[0])) / 1000)),
      };
    }
    list.push(now);
    this.buckets.set(key, list);
    return { allowed: true, remaining: this.maxRequests - list.length, retryAfterSec: 0 };
  }
}

export function sha256Hex(value) {
  return createHash('sha256').update(String(value ?? '')).digest('hex');
}

/**
 * Hybrid tokenizer supporting Latin/alphanumeric words plus CJK unigrams & bigrams
 * so both English ("Torid Incarnon") and Chinese ("托里德 灵化") queries rank accurately.
 */
export function tokenizeHybrid(text) {
  const normalized = String(text ?? '').toLowerCase();
  const tokens = [];

  const latinMatches = normalized.match(/[a-z0-9]+(?:[-_][a-z0-9]+)*/g);
  if (latinMatches) {
    for (const m of latinMatches) {
      if (m.length >= 2 || /^\d+$/.test(m)) tokens.push(m);
    }
  }

  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      for (let i = 0; i < run.length; i += 1) {
        tokens.push(run[i]);
        if (i + 1 < run.length) {
          tokens.push(run.slice(i, i + 2));
        }
      }
    }
  }

  return tokens;
}

/**
 * Splits a markdown/text document into overlapping chunks while preserving section headings.
 */
export function chunkDocument(content, { chunkSize = 480, overlap = 80 } = {}) {
  const text = String(content ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) return [];
  const targetSize = parsePositiveInt(chunkSize, 480, { min: 100, max: 4000 });
  const stepOverlap = Math.min(Math.floor(targetSize / 2), parsePositiveInt(overlap, 80, { min: 0 }));

  const paragraphs = text.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const chunks = [];
  let currentHeading = '';
  let buffer = '';

  const flush = () => {
    const trimmed = buffer.trim();
    if (!trimmed) return;
    chunks.push({
      heading: currentHeading,
      text: trimmed,
    });
    if (stepOverlap > 0 && trimmed.length > stepOverlap) {
      buffer = trimmed.slice(trimmed.length - stepOverlap);
    } else {
      buffer = '';
    }
  };

  for (const para of paragraphs) {
    const headingMatch = para.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      if (buffer.trim()) flush();
      buffer = '';
      currentHeading = headingMatch[1].trim().slice(0, 120);
      continue;
    }

    if ((buffer ? buffer.length + 2 : 0) + para.length <= targetSize) {
      buffer = buffer ? `${buffer}\n\n${para}` : para;
      continue;
    }

    if (buffer.trim()) flush();
    if (para.length <= targetSize) {
      buffer = buffer ? `${buffer}\n\n${para}` : para;
    } else {
      let cursor = 0;
      while (cursor < para.length) {
        const slice = para.slice(cursor, cursor + targetSize).trim();
        if (slice) {
          chunks.push({ heading: currentHeading, text: slice });
        }
        if (cursor + targetSize >= para.length) break;
        cursor += Math.max(1, targetSize - stepOverlap);
      }
      buffer = '';
    }
  }

  if (buffer.trim()) {
    chunks.push({ heading: currentHeading, text: buffer.trim() });
  }

  return chunks;
}

/**
 * Ranks stored chunks against query using Okapi BM25 + title/heading boost + exact phrase boost.
 */
export function scoreBm25Chunks(query, chunks, { k1 = 1.5, b = 0.75, topK = 6 } = {}) {
  const queryTokens = [...new Set(tokenizeHybrid(query))];
  if (queryTokens.length === 0 || !Array.isArray(chunks) || chunks.length === 0) {
    return [];
  }
  const normalizedQuery = String(query).trim().toLowerCase();

  const docs = chunks.map(chunk => {
    const bodyTokens = tokenizeHybrid(chunk.text);
    const titleTokens = tokenizeHybrid(`${chunk.title ?? ''} ${chunk.heading ?? ''}`);
    const tf = new Map();
    for (const tok of bodyTokens) {
      tf.set(tok, (tf.get(tok) ?? 0) + 1);
    }
    const titleTf = new Map();
    for (const tok of titleTokens) {
      titleTf.set(tok, (titleTf.get(tok) ?? 0) + 1);
    }
    return {
      chunk,
      len: Math.max(1, bodyTokens.length),
      tf,
      titleTf,
    };
  });

  const N = docs.length;
  const avgDl = docs.reduce((sum, d) => sum + d.len, 0) / N;
  const df = new Map();
  for (const qTok of queryTokens) {
    let count = 0;
    for (const d of docs) {
      if (d.tf.has(qTok) || d.titleTf.has(qTok)) count += 1;
    }
    df.set(qTok, count);
  }

  const scored = [];
  for (const d of docs) {
    let score = 0;
    for (const qTok of queryTokens) {
      const freq = d.tf.get(qTok) ?? 0;
      const titleFreq = d.titleTf.get(qTok) ?? 0;
      if (freq === 0 && titleFreq === 0) continue;
      const docFreq = df.get(qTok) ?? 0;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const bm25Term =
        freq > 0
          ? idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + (b * d.len) / avgDl)))
          : 0;
      const titleBoost = titleFreq > 0 ? idf * 1.4 : 0;
      score += bm25Term + titleBoost;
    }

    if (score > 0) {
      const hay = `${d.chunk.title ?? ''}\n${d.chunk.heading ?? ''}\n${d.chunk.text}`.toLowerCase();
      if (normalizedQuery.length >= 3 && hay.includes(normalizedQuery)) {
        score *= 1.35;
      }
      scored.push({
        docId: d.chunk.docId,
        chunkIndex: d.chunk.chunkIndex,
        title: d.chunk.title,
        heading: d.chunk.heading,
        category: d.chunk.category,
        lang: d.chunk.lang,
        sourceUrl: d.chunk.sourceUrl,
        versionTag: d.chunk.versionTag,
        text: d.chunk.text,
        score: Number(score.toFixed(4)),
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.docId.localeCompare(b.docId))
    .slice(0, parsePositiveInt(topK, 6, { min: 1, max: 30 }));
}

export function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;
  if (ip === '::' || ip === '::1') return true;

  // Handle IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (ip.startsWith('::ffff:')) {
    const tail = ip.slice(7);
    if (tail.includes('.')) return isPrivateOrReservedIp(tail);
    const hexParts = tail.split(':');
    if (hexParts.length === 2) {
      const hi = parseInt(hexParts[0], 16);
      const lo = parseInt(hexParts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const mapped = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
        return isPrivateOrReservedIp(mapped);
      }
    }
    return true;
  }

  // IPv6 private/reserved ranges: fc00::/7, fe80::/10, fec0::/10, ff00::/8, 64:ff9b::/96
  if (ip.includes(':')) {
    if (
      /^f[cd][0-9a-f]{2}:/.test(ip) ||
      /^fe[89ab][0-9a-f]:/.test(ip) ||
      /^fe[cdef][0-9a-f]:/.test(ip) ||
      /^ff[0-9a-f]{2}:/.test(ip) ||
      ip.startsWith('64:ff9b:') ||
      ip.startsWith('::')
    ) {
      return true;
    }
    return false;
  }

  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!ipv4Match) return false;
  const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

export function isSafeUpstreamBaseUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^\d+$/.test(host) ||
      isPrivateOrReservedIp(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function buildGatewayRequest(
  provider,
  apiKey,
  { model, messages, maxTokens = 512, customBaseUrl = '' },
) {
  const safeMax = parsePositiveInt(maxTokens, 512, { min: 16, max: 4096 });
  switch (provider) {
    case 'openai':
      return {
        url: 'https://api.openai.com/v1/chat/completions',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ model: model || 'gpt-4o-mini', messages, max_tokens: safeMax }),
      };
    case 'deepseek':
      return {
        url: 'https://api.deepseek.com/chat/completions',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ model: model || 'deepseek-chat', messages, max_tokens: safeMax }),
      };
    case 'anthropic': {
      const systemText = messages
        .filter(m => m.role === 'system')
        .map(m => m.content)
        .join('\n\n');
      const userMessages = messages
        .filter(m => m.role !== 'system')
        .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
      return {
        url: 'https://api.anthropic.com/v1/messages',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: model || 'claude-3-5-haiku-latest',
          max_tokens: safeMax,
          ...(systemText ? { system: systemText } : {}),
          messages: userMessages,
        }),
      };
    }
    case 'gemini': {
      const targetModel = encodeURIComponent(model || 'gemini-2.0-flash');
      const contents = messages
        .filter(m => m.role !== 'system')
        .map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        }));
      const systemText = messages
        .filter(m => m.role === 'system')
        .map(m => m.content)
        .join('\n\n');
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
          contents,
          generationConfig: { maxOutputTokens: safeMax },
        }),
      };
    }
    case 'openai-compatible': {
      if (!isSafeUpstreamBaseUrl(customBaseUrl)) {
        throw Error('Invalid customBaseUrl for openai-compatible provider');
      }
      const base = customBaseUrl.replace(/\/+$/, '');
      return {
        url: `${base}/chat/completions`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({ model: model || 'default', messages, max_tokens: safeMax }),
      };
    }
    default:
      throw Error(`Unsupported provider: ${provider}`);
  }
}

export function extractGatewayResponse(provider, json) {
  if (!json || typeof json !== 'object') {
    return { text: '', totalTokens: 0 };
  }
  if (provider === 'anthropic') {
    const text = Array.isArray(json.content)
      ? json.content.map(c => (typeof c?.text === 'string' ? c.text : '')).join('')
      : '';
    const totalTokens =
      Number(json.usage?.input_tokens ?? 0) + Number(json.usage?.output_tokens ?? 0);
    return { text, totalTokens };
  }
  if (provider === 'gemini') {
    const parts = json.candidates?.[0]?.content?.parts ?? [];
    const text = parts.map(p => (typeof p?.text === 'string' ? p.text : '')).join('');
    const totalTokens = Number(json.usageMetadata?.totalTokenCount ?? 0);
    return { text, totalTokens };
  }
  const text = String(json.choices?.[0]?.message?.content ?? '');
  const totalTokens = Number(json.usage?.total_tokens ?? 0);
  return { text, totalTokens };
}
