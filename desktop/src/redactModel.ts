const REDACTION_TOKEN = '[REDACTED]';

export function redactSecrets(
  text: string,
  secrets?: readonly (string | null | undefined)[],
): string {
  if (!text) return text;
  let out = text;

  if (secrets && secrets.length > 0) {
    for (const rawSecret of secrets) {
      const token = typeof rawSecret === 'string' ? rawSecret.trim() : '';
      if (!token) continue;
      out = out.replaceAll(token, REDACTION_TOKEN);
      try {
        const encoded = encodeURIComponent(token);
        if (encoded && encoded !== token) {
          out = out.replaceAll(encoded, REDACTION_TOKEN);
        }
      } catch {
        // Ignore malformed surrogate pairs
      }
    }
  }

  out = out
    .replace(/\b((?:https?|socks5h?|socks4a?|wss?):\/\/)[^\s"'<>\/]+@/gi, `$1${REDACTION_TOKEN}@`)
    .replace(
      /([?&](?:key|api[_-]?key|apikey|token|access[_-]?token|refresh[_-]?token|api[_-]?token|auth[_-]?token|auth|secret|client[_-]?secret|password|sig|x-api-key)=)(?!\[REDACTED\])[^&\s"'<>)\]\[]+/gi,
      `$1${REDACTION_TOKEN}`,
    )
    .replace(
      /(["'])(authorization|proxy-authorization)\1\s*:\s*(["'])(?!\[REDACTED\])[^"']*\3/gi,
      `$1$2$1:$3${REDACTION_TOKEN}$3`,
    )
    .replace(
      /\b(authorization|proxy-authorization)\s*[:=]\s*(["'])(?!\[REDACTED\])[^"']*\2/gi,
      `$1: $2${REDACTION_TOKEN}$2`,
    )
    .replace(
      /\b(authorization|proxy-authorization)\s*[:=]\s*(?!\[REDACTED\])[^\r\n,;'"<>)\]\[]+/gi,
      `$1: ${REDACTION_TOKEN}`,
    )
    .replace(
      /\b(Bearer|Basic|Token)(\s+)(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{6,}/gi,
      `$1$2${REDACTION_TOKEN}`,
    )
    .replace(
      /(["'])(x-api-key|api-key|api_key|x-goog-api-key|x-auth-token|access-token|access_token)\1\s*:\s*(["'])(?!\[REDACTED\])[^"']*\3/gi,
      `$1$2$1:$3${REDACTION_TOKEN}$3`,
    )
    .replace(
      /\b(x-api-key|api-key|api_key|x-goog-api-key|x-auth-token|access-token|access_token)\s*[:=]\s*(["'])(?!\[REDACTED\])[^"']*\2/gi,
      `$1: $2${REDACTION_TOKEN}$2`,
    )
    .replace(
      /\b(x-api-key|api-key|api_key|x-goog-api-key|x-auth-token|access-token|access_token)\s*[:=]\s*(?!\[REDACTED\])[^\s,;'"<>)\]\[]+/gi,
      `$1: ${REDACTION_TOKEN}`,
    )
    .replace(
      /\b(?:sk-(?:ant-|proj-|svcacct-)?[A-Za-z0-9_-]{12,}|sk_[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,}|(?:gsk_|xai-|hf_|ghp_|gho_|github_pat_|tvly-)[A-Za-z0-9_-]{12,})\b/g,
      REDACTION_TOKEN,
    );

  return out;
}

const SENSITIVE_HEADER_KEY_RE =
  /^(?:authorization|proxy-authorization|x-api-key|api-key|api_key|x-goog-api-key|x-auth-token|access-token|access_token|x-subscription-token|cookie|set-cookie)$/i;

function scrubUnknownValue(
  value: unknown,
  secrets: readonly (string | null | undefined)[] | undefined,
  seen: WeakSet<object>,
  depth: number,
): unknown {
  if (typeof value === 'string') {
    return redactSecrets(value, secrets);
  }
  if (!value || typeof value !== 'object' || depth > 8) {
    return value;
  }
  if (seen.has(value)) {
    return value;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      try {
        value[i] = scrubUnknownValue(value[i], secrets, seen, depth + 1);
      } catch {
        // Ignore read-only slots
      }
    }
    return value;
  }

  const rec = value as Record<string, unknown>;
  for (const field of ['message', 'url', 'responseBody', 'stack']) {
    if (typeof rec[field] === 'string') {
      try {
        rec[field] = redactSecrets(rec[field] as string, secrets);
      } catch {
        // Ignore read-only properties
      }
    }
  }

  for (const nestedField of ['cause', 'data', 'errors', 'responseHeaders', 'requestBodyValues']) {
    if (nestedField in rec && rec[nestedField] !== undefined) {
      try {
        rec[nestedField] = scrubUnknownValue(rec[nestedField], secrets, seen, depth + 1);
      } catch {
        // Ignore read-only properties
      }
    }
  }

  for (const key of Object.keys(rec)) {
    const val = rec[key];
    if (typeof val === 'string') {
      try {
        rec[key] = SENSITIVE_HEADER_KEY_RE.test(key)
          ? REDACTION_TOKEN
          : redactSecrets(val, secrets);
      } catch {
        // Ignore read-only properties
      }
    } else if (val && typeof val === 'object') {
      scrubUnknownValue(val, secrets, seen, depth + 1);
    }
  }

  return value;
}

export function redactErrorObject<T>(
  err: T,
  secrets?: readonly (string | null | undefined)[],
): T {
  if (!err || typeof err !== 'object') return err;
  scrubUnknownValue(err, secrets, new WeakSet<object>(), 0);
  return err;
}
