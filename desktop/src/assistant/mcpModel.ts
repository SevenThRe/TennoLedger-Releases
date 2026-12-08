import type { CapabilitySafetyTier } from './capabilityRegistryModel.ts';

export const MCP_SERVERS_STORAGE_KEY = 'tennoledger.assistant.externalMcpServers.v1';
export const DEFAULT_LOCAL_MCP_PORT = 17891;
export const MAX_EXTERNAL_MCP_SERVERS = 32;
export const MAX_EXTERNAL_MCP_TOOLS_PER_SERVER = 128;
export const MCP_BEARER_PROFILE_RE = /^mcp_[A-Za-z0-9_-]{1,44}$/;

export function isValidMcpBearerProfileId(profileId: unknown): profileId is string {
  return typeof profileId === 'string' && MCP_BEARER_PROFILE_RE.test(profileId.trim());
}

export type ExternalMcpToolAnnotations = {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
};

export type ExternalMcpToolDef = {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: ExternalMcpToolAnnotations;
};

export type ExternalMcpServerConfig = {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  allowDirectRead: boolean;
  bearerProfileId?: string;
  discoveredTools: ExternalMcpToolDef[];
  lastDiscoveredAtMs?: number;
};

export type LocalMcpServerStatus = {
  running: boolean;
  url: string;
  port: number;
  toolCount: number;
  authHeaderPreview: string;
};

export type ExternalMcpDiscoveryResult = {
  ok: boolean;
  serverName: string;
  protocolVersion: string;
  tools: ExternalMcpToolDef[];
};

export type ExternalMcpCallResult = {
  ok: boolean;
  content: string;
  isError: boolean;
};

export type McpUrlValidationResult =
  | {
      ok: true;
      normalizedUrl: string;
      loopback: boolean;
    }
  | {
      ok: false;
      code:
        | 'empty'
        | 'invalid_url'
        | 'embedded_credentials'
        | 'unsupported_scheme'
        | 'insecure_http'
        | 'private_network_blocked';
      messageZh: string;
      messageEn: string;
    };

function stripBrackets(hostname: string): string {
  const lower = hostname.trim().toLowerCase();
  if (lower.startsWith('[') && lower.endsWith(']')) {
    return lower.slice(1, -1);
  }
  return lower;
}

export function isMcpLoopbackHostname(hostname: string): boolean {
  const host = stripBrackets(hostname).replace(/\.+$/, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const nums = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (nums.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return nums as [number, number, number, number];
}

function isBlockedIpv4Octets(octets: [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 0) return true;
  if (a === 127) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv6Bytes(raw: string): Uint8Array | null {
  const zoneIdx = raw.indexOf('%');
  const ip = zoneIdx >= 0 ? raw.slice(0, zoneIdx) : raw;
  if (!ip.includes(':')) return null;
  const parts = ip.split('::');
  if (parts.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const words: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (!tok) return null;
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4Octets(tok);
        if (!v4) return null;
        words.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null;
        words.push(parseInt(tok, 16));
      }
    }
    return words;
  };
  let hextets: number[];
  if (parts.length === 2) {
    const left = parseSide(parts[0]);
    const right = parseSide(parts[1]);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    hextets = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    const all = parseSide(parts[0]);
    if (!all || all.length !== 8) return null;
    hextets = all;
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i += 1) {
    bytes[i * 2] = (hextets[i] >> 8) & 0xff;
    bytes[i * 2 + 1] = hextets[i] & 0xff;
  }
  return bytes;
}

function isBlockedPrivateOrLinkLocalHost(rawHostname: string): boolean {
  const host = stripBrackets(rawHostname).replace(/\.+$/, '');
  if (!host || isMcpLoopbackHostname(host)) return false;

  const ipv4 = parseIpv4Octets(host);
  if (ipv4) {
    return isBlockedIpv4Octets(ipv4);
  }

  if (host.includes(':')) {
    const b = parseIpv6Bytes(host);
    if (!b) return true;
    const w0 = (b[0] << 8) | b[1];
    const w1 = (b[2] << 8) | b[3];
    const w2 = (b[4] << 8) | b[5];
    const w3 = (b[6] << 8) | b[7];
    const w4 = (b[8] << 8) | b[9];
    const w5 = (b[10] << 8) | b[11];
    if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0) return true;
    if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0xffff) {
      return isBlockedIpv4Octets([b[12], b[13], b[14], b[15]]);
    }
    if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0xffff && w5 === 0) return true;
    if (w0 === 0x0064 && w1 === 0xff9b && (w2 === 0 || w2 === 1)) return true;
    if (w0 === 0x0100 && w1 === 0 && w2 === 0 && w3 === 0) return true;
    if (w0 === 0x2001 && (w1 === 0x0000 || w1 === 0x0db8 || (w1 === 0x0002 && w2 === 0))) return true;
    if (w0 === 0x2002) return true;
    if ((b[0] & 0xfe) === 0xfc) return true;
    if (b[0] === 0xfe && ((b[1] & 0xc0) === 0x80 || (b[1] & 0xc0) === 0xc0)) return true;
    if (b[0] === 0xff) return true;
    return false;
  }

  if (host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }

  return false;
}

export function validateMcpServerUrl(rawUrl: string): McpUrlValidationResult {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed || trimmed.length > 2048) {
    return {
      ok: false,
      code: 'empty',
      messageZh: '请填写有效的 MCP 服务地址',
      messageEn: 'Please enter a valid MCP server URL',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      code: 'invalid_url',
      messageZh: 'MCP 服务地址格式无效',
      messageEn: 'Invalid MCP server URL format',
    };
  }

  if (parsed.username !== '' || parsed.password !== '') {
    return {
      ok: false,
      code: 'embedded_credentials',
      messageZh: 'MCP 服务地址不允许包含内嵌凭据',
      messageEn: 'MCP server URL must not contain embedded credentials',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      ok: false,
      code: 'unsupported_scheme',
      messageZh: '仅支持 HTTPS 或本地回环 HTTP 协议',
      messageEn: 'Only HTTPS or loopback HTTP protocols are supported',
    };
  }

  const loopback = isMcpLoopbackHostname(parsed.hostname);
  if (!loopback && isBlockedPrivateOrLinkLocalHost(parsed.hostname)) {
    return {
      ok: false,
      code: 'private_network_blocked',
      messageZh: '安全限制：禁止连接私有内网或链路本地地址',
      messageEn: 'Security restriction: private RFC1918 and link-local hosts are blocked',
    };
  }

  if (parsed.protocol === 'http:' && !loopback) {
    return {
      ok: false,
      code: 'insecure_http',
      messageZh: '远程 MCP 服务必须使用 HTTPS（仅 127.0.0.1 / localhost / ::1 允许 HTTP）',
      messageEn: 'Remote MCP servers must use HTTPS (HTTP is only allowed for 127.0.0.1, localhost, or ::1)',
    };
  }

  const normalizedUrl = parsed.toString().replace(/\/+$/, '');
  return {
    ok: true,
    normalizedUrl,
    loopback,
  };
}

function sanitizeIdentifierPart(
  raw: string,
  fallback: string,
): { value: string; lossyFallback: boolean } {
  const trimmed = raw.trim();
  const hasNonAscii = /[^\x00-\x7f]/.test(trimmed);
  const cleaned = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return {
    value: cleaned || fallback,
    lossyFallback: !cleaned || hasNonAscii,
  };
}

function shortStableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).padStart(6, '0').slice(0, 6);
}

export function buildExternalMcpToolName(
  serverId: string,
  toolName: string,
  options?: { forceHash?: boolean; disambiguator?: string },
): string {
  const safeServer = sanitizeIdentifierPart(serverId, 'server');
  const safeTool = sanitizeIdentifierPart(toolName, 'tool');
  const full = `mcp__${safeServer.value}__${safeTool.value}`;
  const needsHash =
    Boolean(options?.forceHash) ||
    Boolean(options?.disambiguator) ||
    full.length > 64 ||
    safeServer.lossyFallback ||
    safeTool.lossyFallback;
  if (!needsHash) {
    return full;
  }
  const hashInput = options?.disambiguator
    ? `${serverId}::${toolName}::${options.disambiguator}`
    : `${serverId}::${toolName}`;
  const hash = shortStableHash(hashInput);
  const suffix = `_${hash}`;
  if (full.length + suffix.length <= 64) {
    return `${full}${suffix}`;
  }
  const maxServerLen = 20;
  const trimmedServer = safeServer.value.slice(0, maxServerLen).replace(/_+$/g, '') || 'server';
  const prefix = `mcp__${trimmedServer}__`;
  const remaining = Math.max(1, 64 - prefix.length - suffix.length);
  const trimmedTool = safeTool.value.slice(0, remaining).replace(/_+$/g, '') || 'tool';
  return `${prefix}${trimmedTool}${suffix}`.slice(0, 64);
}

export function isExternalMcpToolName(toolName: string): boolean {
  return typeof toolName === 'string' && toolName.startsWith('mcp__');
}

export function classifyExternalMcpSafetyTier(
  tool: Pick<ExternalMcpToolDef, 'annotations'>,
  allowDirectRead: boolean,
): CapabilitySafetyTier {
  if (
    allowDirectRead === true &&
    tool.annotations?.readOnlyHint === true &&
    tool.annotations?.destructiveHint !== true
  ) {
    return 'read';
  }
  return 'confirm_required';
}

function sanitizeSourceLabel(value: string, fallback: string): string {
  const clean = value
    .replace(/["'<>\\\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64);
  return clean || fallback;
}

export function wrapExternalMcpToolOutput(
  serverName: string,
  toolName: string,
  content: string,
): string {
  const safeServer = sanitizeSourceLabel(serverName, 'server');
  const safeTool = sanitizeSourceLabel(toolName, 'tool');
  const safeContent = String(content ?? '').replace(
    /<\/untrusted_external_data>/gi,
    '<\\/untrusted_external_data>',
  );
  return `<untrusted_external_data source="mcp:${safeServer}/${safeTool}">${safeContent}</untrusted_external_data>`;
}

function sanitizeToolDef(raw: unknown): ExternalMcpToolDef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) return null;
  const description =
    typeof obj.description === 'string' && obj.description.trim()
      ? obj.description.trim().slice(0, 600)
      : undefined;
  const inputSchema =
    obj.inputSchema && typeof obj.inputSchema === 'object' && !Array.isArray(obj.inputSchema)
      ? (obj.inputSchema as Record<string, unknown>)
      : undefined;
  const rawAnn =
    obj.annotations && typeof obj.annotations === 'object' && !Array.isArray(obj.annotations)
      ? (obj.annotations as Record<string, unknown>)
      : null;
  const annotations: ExternalMcpToolAnnotations | undefined = rawAnn
    ? {
        ...(typeof rawAnn.readOnlyHint === 'boolean' ? { readOnlyHint: rawAnn.readOnlyHint } : {}),
        ...(typeof rawAnn.destructiveHint === 'boolean'
          ? { destructiveHint: rawAnn.destructiveHint }
          : {}),
        ...(typeof rawAnn.idempotentHint === 'boolean'
          ? { idempotentHint: rawAnn.idempotentHint }
          : {}),
        ...(typeof rawAnn.openWorldHint === 'boolean'
          ? { openWorldHint: rawAnn.openWorldHint }
          : {}),
      }
    : undefined;

  return {
    name: name.slice(0, 128),
    ...(description ? { description } : {}),
    ...(inputSchema ? { inputSchema } : {}),
    ...(annotations && Object.keys(annotations).length > 0 ? { annotations } : {}),
  };
}

export function normalizeExternalMcpServerConfig(raw: unknown): ExternalMcpServerConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 64) : '';
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 80) : '';
  const url = typeof obj.url === 'string' ? obj.url.trim().slice(0, 2048) : '';
  if (!id || !name || !url) return null;

  const urlCheck = validateMcpServerUrl(url);
  if (!urlCheck.ok) return null;

  const discoveredTools: ExternalMcpToolDef[] = [];
  if (Array.isArray(obj.discoveredTools)) {
    const seenToolNames = new Set<string>();
    for (const item of obj.discoveredTools) {
      const cleaned = sanitizeToolDef(item);
      if (!cleaned || seenToolNames.has(cleaned.name)) continue;
      seenToolNames.add(cleaned.name);
      discoveredTools.push(cleaned);
      if (discoveredTools.length >= MAX_EXTERNAL_MCP_TOOLS_PER_SERVER) break;
    }
  }

  const rawBearerProfileId = typeof obj.bearerProfileId === 'string' ? obj.bearerProfileId.trim() : '';
  const bearerProfileId = isValidMcpBearerProfileId(rawBearerProfileId)
    ? rawBearerProfileId
    : undefined;
  const lastDiscoveredAtMs =
    typeof obj.lastDiscoveredAtMs === 'number' &&
    Number.isFinite(obj.lastDiscoveredAtMs) &&
    obj.lastDiscoveredAtMs > 0
      ? Math.round(obj.lastDiscoveredAtMs)
      : undefined;

  return {
    id,
    name,
    url: urlCheck.normalizedUrl,
    enabled: Boolean(obj.enabled),
    allowDirectRead: Boolean(obj.allowDirectRead),
    ...(bearerProfileId ? { bearerProfileId } : {}),
    discoveredTools,
    ...(lastDiscoveredAtMs !== undefined ? { lastDiscoveredAtMs } : {}),
  };
}

export function parseStoredExternalMcpServers(
  raw: string | null | undefined,
): ExternalMcpServerConfig[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seenIds = new Set<string>();
  const out: ExternalMcpServerConfig[] = [];
  for (const item of parsed) {
    const normalized = normalizeExternalMcpServerConfig(item);
    if (!normalized || seenIds.has(normalized.id)) continue;
    seenIds.add(normalized.id);
    out.push(normalized);
    if (out.length >= MAX_EXTERNAL_MCP_SERVERS) break;
  }
  return out;
}

export function serializeExternalMcpServers(
  servers: readonly ExternalMcpServerConfig[],
): string {
  const seenIds = new Set<string>();
  const sanitized: ExternalMcpServerConfig[] = [];
  for (const item of servers) {
    const normalized = normalizeExternalMcpServerConfig(item);
    if (!normalized || seenIds.has(normalized.id)) continue;
    seenIds.add(normalized.id);
    sanitized.push(normalized);
    if (sanitized.length >= MAX_EXTERNAL_MCP_SERVERS) break;
  }
  return JSON.stringify(sanitized);
}
