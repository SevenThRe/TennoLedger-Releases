import { lookup as defaultDnsLookup } from 'node:dns/promises';
import https from 'node:https';

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

function parseIpv4Bytes(text) {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i += 1) {
    const p = parts[i];
    if (!/^\d{1,3}$/.test(p)) return null;
    if (p.length > 1 && p.startsWith('0')) return null;
    const n = Number(p);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    out[i] = n;
  }
  return out;
}

function isPrivateOrReservedIpv4Bytes(b) {
  const [a, c, d] = [b[0], b[1], b[2]];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && c >= 64 && c <= 127) return true;
  if (a === 169 && c === 254) return true;
  if (a === 172 && c >= 16 && c <= 31) return true;
  if (a === 192 && c === 0 && d === 0) return true;
  if (a === 192 && c === 0 && d === 2) return true;
  if (a === 192 && c === 88 && d === 99) return true;
  if (a === 192 && c === 168) return true;
  if (a === 198 && (c === 18 || c === 19)) return true;
  if (a === 198 && c === 51 && d === 100) return true;
  if (a === 203 && c === 0 && d === 113) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv6Bytes(raw) {
  let ip = raw;
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx >= 0) ip = ip.slice(0, zoneIdx);
  if (!ip.includes(':')) return null;

  const doubleColonParts = ip.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSide = side => {
    if (!side) return [];
    const tokens = side.split(':');
    const words = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (!tok) return null;
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4Bytes(tok);
        if (!v4) return null;
        words.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        words.push(parseInt(tok, 16));
      }
    }
    return words;
  };

  let hextets;
  if (doubleColonParts.length === 2) {
    const left = parseSide(doubleColonParts[0]);
    const right = parseSide(doubleColonParts[1]);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    hextets = [...left, ...new Array(missing).fill(0), ...right];
  } else {
    hextets = parseSide(doubleColonParts[0]);
    if (!hextets || hextets.length !== 8) return null;
  }

  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i += 1) {
    bytes[i * 2] = (hextets[i] >> 8) & 0xff;
    bytes[i * 2 + 1] = hextets[i] & 0xff;
  }
  return bytes;
}

function isPrivateOrReservedIpv6Bytes(b) {
  const w0 = (b[0] << 8) | b[1];
  const w1 = (b[2] << 8) | b[3];
  const w2 = (b[4] << 8) | b[5];
  const w3 = (b[6] << 8) | b[7];
  const w4 = (b[8] << 8) | b[9];
  const w5 = (b[10] << 8) | b[11];

  const top96Zero = w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0;
  if (top96Zero) return true;

  if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0xffff) {
    return isPrivateOrReservedIpv4Bytes(b.subarray(12, 16));
  }
  if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0xffff && w5 === 0) {
    return true;
  }
  if (w0 === 0x0064 && w1 === 0xff9b && (w2 === 0 || w2 === 1)) return true;
  if (w0 === 0x0100 && w1 === 0 && w2 === 0 && w3 === 0) return true;
  if (w0 === 0x2001 && w1 === 0x0000) return true;
  if (w0 === 0x2001 && w1 === 0x0db8) return true;
  if (w0 === 0x2001 && w1 === 0x0002 && w2 === 0x0000) return true;
  if (w0 === 0x2002) return true;
  if ((b[0] & 0xfe) === 0xfc) return true;
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true;
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true;
  if (b[0] === 0xff) return true;
  return false;
}

export function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;

  if (ip.includes(':')) {
    const v6 = parseIpv6Bytes(ip);
    if (!v6) return true;
    return isPrivateOrReservedIpv6Bytes(v6);
  }

  const v4 = parseIpv4Bytes(ip);
  if (v4) return isPrivateOrReservedIpv4Bytes(v4);
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)(\.(0x[0-9a-f]+|0[0-7]+|\d+)){0,3}$/.test(ip)) return true;
  return false;
}

export function isPublicHttpsUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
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

function isValidIpLiteral(rawIp) {
  const ip = String(rawIp ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return false;
  if (ip.includes(':')) return parseIpv6Bytes(ip) !== null;
  return parseIpv4Bytes(ip) !== null;
}

export async function resolvePublicHostAddresses(rawUrl, dnsLookupImpl) {
  if (!isPublicHttpsUrl(rawUrl)) return null;
  if (typeof dnsLookupImpl !== 'function') return null;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  const resolved = await dnsLookupImpl(host, { all: true }).catch(() => []);
  if (
    !Array.isArray(resolved) ||
    resolved.length === 0 ||
    resolved.some(entry => !isValidIpLiteral(entry?.address) || isPrivateOrReservedIp(entry?.address))
  ) {
    return null;
  }
  return resolved.map(entry => String(entry.address));
}

function toHeaders(rawHeaders) {
  const out = new Headers();
  if (!rawHeaders || typeof rawHeaders !== 'object') return out;
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) out.append(key, String(item));
    } else {
      out.set(key, String(value));
    }
  }
  return out;
}

function performPinnedHttpsRequest(
  parsed,
  pinnedAddress,
  { method = 'POST', headers = {}, body, timeoutMs = 10_000, httpsRequestImpl = https.request },
) {
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  const family = pinnedAddress.includes(':') ? 6 : 4;
  const reqHeaders = { ...headers };
  if (!Object.keys(reqHeaders).some(k => k.toLowerCase() === 'host')) {
    reqHeaders.Host = parsed.host;
  }
  const bodyBuf = body === undefined || body === null
    ? null
    : Buffer.isBuffer(body)
      ? body
      : Buffer.from(String(body), 'utf8');
  if (bodyBuf && !Object.keys(reqHeaders).some(k => k.toLowerCase() === 'content-length')) {
    reqHeaders['Content-Length'] = String(bodyBuf.byteLength);
  }

  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (err) rejectPromise(err);
      else resolvePromise(val);
    };

    const reqOptions = {
      protocol: 'https:',
      hostname: host,
      port: parsed.port ? Number(parsed.port) : 443,
      path: `${parsed.pathname}${parsed.search}`,
      method,
      headers: reqHeaders,
      lookup: (_hostname, lookupOpts, cb) => {
        if (typeof lookupOpts === 'function') {
          lookupOpts(null, pinnedAddress, family);
          return;
        }
        if (lookupOpts?.all) {
          cb(null, [{ address: pinnedAddress, family }]);
          return;
        }
        cb(null, pinnedAddress, family);
      },
      signal: AbortSignal.timeout(timeoutMs),
    };
    if (!isValidIpLiteral(host)) {
      reqOptions.servername = host;
    }

    const req = httpsRequestImpl(
      reqOptions,
      res => {
        const status = Number(res.statusCode ?? 0);
        if (status >= 300 && status < 400) {
          res.destroy();
          finish(new Error(`Blocked outbound redirect HTTP ${status}`));
          return;
        }
        let total = 0;
        const chunks = [];
        res.on('data', chunk => {
          total += chunk.length;
          if (total > MAX_RESPONSE_BYTES) {
            res.destroy();
            finish(new Error('Outbound response too large'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('error', err => finish(err));
        res.on('close', () => {
          if (!res.complete) {
            finish(new Error('Outbound response aborted'));
          }
        });
        res.on('end', () => {
          const textBody = Buffer.concat(chunks).toString('utf8');
          finish(null, {
            ok: status >= 200 && status < 300,
            status,
            headers: toHeaders(res.headers),
            text: async () => textBody,
            json: async () => JSON.parse(textBody),
          });
        });
      },
    );

    req.on('error', err => finish(err));
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

export async function sendPinnedHttpsRequest(
  rawUrl,
  {
    method = 'POST',
    headers = {},
    body,
    timeoutMs = 10_000,
    dnsLookupImpl = defaultDnsLookup,
    fetchImpl = null,
    httpsRequestImpl = https.request,
  } = {},
) {
  if (!isPublicHttpsUrl(rawUrl)) {
    const err = new Error('Blocked unsafe outbound URL');
    err.code = 'SSRF_BLOCKED';
    throw err;
  }

  const addresses = await resolvePublicHostAddresses(rawUrl, dnsLookupImpl);
  if (!addresses || addresses.length === 0) {
    const err = new Error('Blocked private or unresolvable host');
    err.code = 'SSRF_BLOCKED';
    throw err;
  }
  const pinnedAddress = addresses[0];

  if (typeof fetchImpl === 'function') {
    return fetchImpl(rawUrl, {
      method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      pinnedAddress,
    });
  }

  const parsed = new URL(rawUrl);
  return performPinnedHttpsRequest(parsed, pinnedAddress, {
    method,
    headers,
    body,
    timeoutMs,
    httpsRequestImpl,
  });
}
