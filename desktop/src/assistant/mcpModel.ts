import type { CapabilitySafetyTier } from './capabilityRegistryModel.ts';

export const MCP_SERVERS_STORAGE_KEY = 'tennoledger.assistant.externalMcpServers.v1';
export const DEFAULT_LOCAL_MCP_PORT = 17891;
export const MAX_EXTERNAL_MCP_SERVERS = 32;
export const MAX_EXTERNAL_MCP_TOOLS_PER_SERVER = 128;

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
  const host = stripBrackets(hostname);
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

function isBlockedPrivateOrLinkLocalHost(rawHostname: string): boolean {
  const host = stripBrackets(rawHostname);
  if (!host || isMcpLoopbackHostname(host)) return false;

  const ipv4 = parseIpv4Octets(host);
  if (ipv4) {
    return isBlockedIpv4Octets(ipv4);
  }

  if (host.includes(':')) {
    if (host === '::' || host === '0:0:0:0:0:0:0:0') return true;
    if (host.startsWith('fe80:') || host.startsWith('fe9') || host.startsWith('fea') || host.startsWith('feb')) {
      return true;
    }
    if (host.startsWith('fc') || host.startsWith('fd')) {
      return true;
    }
    if (host.startsWith('ff')) {
      return true;
    }
    const mappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(host);
    if (mappedDotted) {
      const mapped = parseIpv4Octets(mappedDotted[1]);
      return mapped ? isBlockedIpv4Octets(mapped) : true;
    }
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      const octets: [number, number, number, number] = [
        (hi >> 8) & 0xff,
        hi & 0xff,
        (lo >> 8) & 0xff,
        lo & 0xff,
      ];
      return isBlockedIpv4Octets(octets);
    }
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

function sanitizeIdentifierPart(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function shortStableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36).padStart(6, '0').slice(0, 6);
}

export function buildExternalMcpToolName(serverId: string, toolName: string): string {
  const safeServer = sanitizeIdentifierPart(serverId, 'server');
  const safeTool = sanitizeIdentifierPart(toolName, 'tool');
  const full = `mcp__${safeServer}__${safeTool}`;
  if (full.length <= 64) {
    return full;
  }
  const hash = shortStableHash(`${serverId}::${toolName}`);
  const maxServerLen = 20;
  const trimmedServer = safeServer.slice(0, maxServerLen).replace(/_+$/g, '') || 'server';
  const prefix = `mcp__${trimmedServer}__`;
  const suffix = `_${hash}`;
  const remaining = Math.max(1, 64 - prefix.length - suffix.length);
  const trimmedTool = safeTool.slice(0, remaining).replace(/_+$/g, '') || 'tool';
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

  const bearerProfileId =
    typeof obj.bearerProfileId === 'string' && obj.bearerProfileId.trim()
      ? obj.bearerProfileId.trim().slice(0, 64)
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
