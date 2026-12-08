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
    .replace(/\b((?:https?|socks5h?|socks4a?|wss?):\/\/)[^/\s@"'<>]+@/gi, `$1${REDACTION_TOKEN}@`)
    .replace(
      /([?&](?:key|api[_-]?key|apikey|token|access[_-]?token|auth|secret|password|sig)=)(?!\[REDACTED\])[^&\s"'<>)\]\[]+/gi,
      `$1${REDACTION_TOKEN}`,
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
      /\b(x-api-key|api-key|api_key|x-goog-api-key|x-auth-token|access-token|access_token)\s*[:=]\s*(?!\[REDACTED\])[^\s,;'"<>)\]\[]+/gi,
      `$1: ${REDACTION_TOKEN}`,
    )
    .replace(
      /\b(?:sk-(?:ant-|proj-|svcacct-)?[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{16,}|(?:gsk_|xai-|hf_|ghp_|gho_|github_pat_|tvly-)[A-Za-z0-9_-]{12,})\b/g,
      REDACTION_TOKEN,
    );

  return out;
}

export function redactErrorObject<T>(
  err: T,
  secrets?: readonly (string | null | undefined)[],
): T {
  if (!err || typeof err !== 'object') return err;
  const rec = err as Record<string, unknown>;
  for (const field of ['message', 'url', 'responseBody', 'stack']) {
    if (typeof rec[field] === 'string') {
      try {
        rec[field] = redactSecrets(rec[field] as string, secrets);
      } catch {
        // Ignore read-only properties
      }
    }
  }
  return err;
}
