export const KUVA_ITEM_ID = '/Lotus/Types/Items/MiscItems/Kuva';
export const AYA_ITEM_ID = '/Lotus/Types/Items/MiscItems/SchismKey';
export const VITUS_ITEM_ID = '/Lotus/Types/Items/MiscItems/Elitium';
export const PLATINUM_TRADE_ITEM_ID = '/AF_Special/Platinum';

export const ORDIS_REACTION_PREFS_KEY = 'tennoledger.ordis-reactions.v1';
export const ORDIS_REACTION_PREFS_EVENT = 'tennoledger-ordis-reaction-prefs';
export const ORDIS_PREVIEW_REACTION_EVENT = 'tennoledger-ordis-preview-reaction';
export const ORDIS_LIVE_REACTION_EVENT = 'tennoledger-ordis-live-reaction';
export const ORDIS_QUIP_PACK_KEY = 'tennoledger.ordis-quip-pack.v1';
export const ORDIS_QUIP_PACK_EVENT = 'tennoledger-ordis-quip-pack';

export const TRADE_DEDUPE_WINDOW_MS = 12_000;
export const TRADE_DEDUPE_TOLERANCE_PLAT = 2;
export const COMBO_WINDOW_MS = 15_000;
export const MAX_REACTION_PARTICLES = 12;
export const MAX_AI_QUIP_LINE_LENGTH = 80;
export const MAX_AI_QUIPS_PER_KIND = 12;

export type OrdisReactionKind =
  | 'plat_gain'
  | 'plat_spend'
  | 'endo_gain'
  | 'endo_spend'
  | 'vitus_gain'
  | 'vitus_spend'
  | 'kuva_gain'
  | 'kuva_spend'
  | 'ducat_spend'
  | 'aya_exchange';

export const ORDIS_REACTION_KINDS: readonly OrdisReactionKind[] = [
  'plat_gain',
  'plat_spend',
  'endo_gain',
  'endo_spend',
  'vitus_gain',
  'vitus_spend',
  'kuva_gain',
  'kuva_spend',
  'ducat_spend',
  'aya_exchange',
] as const;

export type OrdisReactionTier = 'small' | 'medium' | 'large';

export type OrdisPreviewPreset =
  | 'plat_gain'
  | 'plat_gain_large'
  | 'plat_spend'
  | 'endo_gain'
  | 'endo_spend'
  | 'vitus_gain'
  | 'vitus_spend'
  | 'kuva_gain'
  | 'kuva_spend'
  | 'aya_exchange'
  | 'ducat_spend';

export type OrdisReactionPreferences = {
  enabled: boolean;
  useAiQuipPack: boolean;
  platGainMin: number;
  platSpendMin: number;
  endoGainMin: number;
  endoSpendMin: number;
  vitusGainMin: number;
  vitusSpendMin: number;
  kuvaGainMin: number;
  kuvaSpendMin: number;
  ducatSpendMin: number;
  ayaSpendMin: number;
};

export type OrdisReactionThresholdKey = Exclude<
  keyof OrdisReactionPreferences,
  'enabled' | 'useAiQuipPack'
>;

export const ORDIS_REACTION_THRESHOLD_BOUNDS: Readonly<
  Record<OrdisReactionThresholdKey, { min: number; max: number; step: number }>
> = {
  platGainMin: { min: 1, max: 100_000, step: 5 },
  platSpendMin: { min: 1, max: 100_000, step: 5 },
  endoGainMin: { min: 100, max: 500_000, step: 500 },
  endoSpendMin: { min: 100, max: 500_000, step: 500 },
  vitusGainMin: { min: 1, max: 10_000, step: 1 },
  vitusSpendMin: { min: 1, max: 10_000, step: 5 },
  kuvaGainMin: { min: 100, max: 500_000, step: 500 },
  kuvaSpendMin: { min: 100, max: 500_000, step: 500 },
  ducatSpendMin: { min: 10, max: 50_000, step: 50 },
  ayaSpendMin: { min: 1, max: 500, step: 1 },
};

export type OrdisQuipPack = {
  version: 1;
  lang: 'zh' | 'en';
  model?: string;
  generatedAt: string;
  lines: Partial<Record<OrdisReactionKind, string[]>>;
};

export type EconomySnapshotInput = {
  accountScope?: string | null;
  counts?: Record<string, number> | null;
  complete?: boolean | null;
  playerProfile?: {
    platinum?: number | null;
    endo?: number | null;
    ducats?: number | null;
  } | null;
} | null | undefined;

export type EconomySnapshotBaseline = {
  scope: string;
  platinum: number | null;
  endo: number | null;
  vitus: number | null;
  kuva: number | null;
  ducats: number | null;
  aya: number | null;
  capturedAtMs: number;
};

export type PendingTradeDedupeWindow = {
  deltaPlatinum: number;
  expiresAtMs: number;
};

export type ComboTracker = {
  kind: 'kuva_spend' | 'aya_exchange';
  count: number;
  totalSpent: number;
  initialBalance: number;
  latestBalance: number;
  lastAtMs: number;
};

export type OrdisReactionQuip = {
  text: string;
  glitchText?: string;
  afterGlitchText?: string;
  templateKey?: string;
};

export type OrdisReactionEvent = {
  id: string;
  kind: OrdisReactionKind;
  tier: OrdisReactionTier;
  oldValue: number | null;
  newValue: number | null;
  delta: number;
  comboCount?: number;
  partner?: string;
  itemName?: string;
  particleCount: number;
  quip: OrdisReactionQuip;
  durationMs: number;
  createdAtMs: number;
};

export type ParsedGameTradeFinished = {
  direction: 'sale' | 'purchase' | 'exchange';
  platinum: number;
  partner?: string;
  itemName?: string;
};

export type PickEconomyQuipOptions = {
  recentHistory?: readonly string[];
  aiQuipPack?: OrdisQuipPack | null;
  useAiQuipPack?: boolean;
};

export type EvaluateTradeFinishedInput = {
  baseline: EconomySnapshotBaseline | null;
  trade: ParsedGameTradeFinished | null;
  prefs: OrdisReactionPreferences;
  nowMs: number;
  en: boolean;
  seed?: number;
  recentHistory?: readonly string[];
  aiQuipPack?: OrdisQuipPack | null;
  existingPendingDedupe?: PendingTradeDedupeWindow | null;
};

export type EvaluateTradeFinishedResult = {
  reaction: OrdisReactionEvent | null;
  pendingDedupe: PendingTradeDedupeWindow | null;
};

export type ReconcileEconomySnapshotInput = {
  prevBaseline: EconomySnapshotBaseline | null;
  nextBaseline: EconomySnapshotBaseline;
  pendingDedupe: PendingTradeDedupeWindow | null;
  activeCombo: ComboTracker | null;
  prefs: OrdisReactionPreferences;
  nowMs: number;
  en: boolean;
  seed?: number;
  recentHistory?: readonly string[];
  aiQuipPack?: OrdisQuipPack | null;
};

export type ReconcileEconomySnapshotResult = {
  reaction: OrdisReactionEvent | null;
  nextBaseline: EconomySnapshotBaseline;
  pendingDedupe: PendingTradeDedupeWindow | null;
  nextCombo: ComboTracker | null;
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function readNonNegativeInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

function formatGrouped(value: number): string {
  const abs = Math.abs(Math.round(value));
  return abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function stripControlChars(raw: string): string {
  return raw.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function defaultOrdisReactionPreferences(): OrdisReactionPreferences {
  return {
    enabled: true,
    useAiQuipPack: true,
    platGainMin: 5,
    platSpendMin: 10,
    endoGainMin: 2000,
    endoSpendMin: 1500,
    vitusGainMin: 5,
    vitusSpendMin: 10,
    kuvaGainMin: 1500,
    kuvaSpendMin: 900,
    ducatSpendMin: 200,
    ayaSpendMin: 1,
  };
}

export function normalizeOrdisReactionPreferences(
  input: Partial<OrdisReactionPreferences> | null | undefined,
): OrdisReactionPreferences {
  const defaults = defaultOrdisReactionPreferences();
  if (!input || typeof input !== 'object') return defaults;
  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : defaults.enabled,
    useAiQuipPack:
      typeof input.useAiQuipPack === 'boolean' ? input.useAiQuipPack : defaults.useAiQuipPack,
    platGainMin: clampInt(
      input.platGainMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.platGainMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.platGainMin.max,
      defaults.platGainMin,
    ),
    platSpendMin: clampInt(
      input.platSpendMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.platSpendMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.platSpendMin.max,
      defaults.platSpendMin,
    ),
    endoGainMin: clampInt(
      input.endoGainMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.endoGainMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.endoGainMin.max,
      defaults.endoGainMin,
    ),
    endoSpendMin: clampInt(
      input.endoSpendMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.endoSpendMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.endoSpendMin.max,
      defaults.endoSpendMin,
    ),
    vitusGainMin: clampInt(
      input.vitusGainMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.vitusGainMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.vitusGainMin.max,
      defaults.vitusGainMin,
    ),
    vitusSpendMin: clampInt(
      input.vitusSpendMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.vitusSpendMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.vitusSpendMin.max,
      defaults.vitusSpendMin,
    ),
    kuvaGainMin: clampInt(
      input.kuvaGainMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.kuvaGainMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.kuvaGainMin.max,
      defaults.kuvaGainMin,
    ),
    kuvaSpendMin: clampInt(
      input.kuvaSpendMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.kuvaSpendMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.kuvaSpendMin.max,
      defaults.kuvaSpendMin,
    ),
    ducatSpendMin: clampInt(
      input.ducatSpendMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.ducatSpendMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.ducatSpendMin.max,
      defaults.ducatSpendMin,
    ),
    ayaSpendMin: clampInt(
      input.ayaSpendMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.ayaSpendMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.ayaSpendMin.max,
      defaults.ayaSpendMin,
    ),
  };
}

export function parseOrdisReactionPreferences(
  raw: string | null | undefined,
): OrdisReactionPreferences {
  if (!raw || typeof raw !== 'string') return defaultOrdisReactionPreferences();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaultOrdisReactionPreferences();
    }
    return normalizeOrdisReactionPreferences(parsed as Partial<OrdisReactionPreferences>);
  } catch {
    return defaultOrdisReactionPreferences();
  }
}

export function serializeOrdisReactionPreferences(prefs: OrdisReactionPreferences): string {
  return JSON.stringify(normalizeOrdisReactionPreferences(prefs));
}

export function sanitizeOrdisQuipLine(raw: string): string {
  const cleaned = stripControlChars(raw);
  if (!cleaned) return '';
  return cleaned.length > MAX_AI_QUIP_LINE_LENGTH
    ? cleaned.slice(0, MAX_AI_QUIP_LINE_LENGTH).trim()
    : cleaned;
}

export function splitOrdisGlitchLine(raw: string): OrdisReactionQuip {
  const cleaned = sanitizeOrdisQuipLine(raw);
  if (!cleaned) return { text: '' };
  const zhMatch = cleaned.match(/^(.*?)(【[^】]{1,36}】)(.*)$/);
  if (zhMatch && (zhMatch[1].trim() || zhMatch[3].trim())) {
    const before = zhMatch[1].trimEnd();
    const glitch = zhMatch[2].trim();
    const after = zhMatch[3].trimStart();
    return after
      ? { text: before, glitchText: glitch, afterGlitchText: after }
      : { text: before.trim(), glitchText: glitch };
  }
  const enMatch = cleaned.match(/^(.*?)(\[[^\]]{1,40}\])(.*)$/);
  if (enMatch && (enMatch[1].trim() || enMatch[3].trim())) {
    const before = enMatch[1].trimEnd();
    const glitch = enMatch[2].trim();
    const after = enMatch[3].trimStart();
    return after
      ? { text: before, glitchText: glitch, afterGlitchText: after }
      : { text: before.trim(), glitchText: glitch };
  }
  return { text: cleaned };
}

function findBalancedJsonObjectEnd(text: string, start: number): number {
  if (text[start] !== '{') return -1;
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      stack.push('}');
    } else if (ch === '[') {
      stack.push(']');
    } else if (ch === '}' || ch === ']') {
      if (stack.length === 0 || stack[stack.length - 1] !== ch) {
        return -1;
      }
      stack.pop();
      if (stack.length === 0) {
        return i;
      }
    }
  }
  return -1;
}

function findFirstValidJsonObject(text: string): string | null {
  let attempts = 0;
  for (let i = 0; i < text.length && attempts < 64; i++) {
    if (text[i] !== '{') continue;
    const end = findBalancedJsonObjectEnd(text, i);
    if (end <= i) continue;
    attempts += 1;
    const candidate = text.slice(i, end + 1);
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return candidate;
      }
    } catch {
      // Ignore non-JSON brace tokens like {delta} in prose and keep scanning.
    }
  }
  return null;
}

function stripJsonCodeFences(raw: string): string {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let firstFenceContent: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(withoutThink)) !== null) {
    const inner = (match[1] ?? '').trim();
    if (!inner) continue;
    if (firstFenceContent === null) firstFenceContent = inner;
    try {
      const parsed: unknown = JSON.parse(inner);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return inner;
      }
    } catch {
      const extracted = findFirstValidJsonObject(inner);
      if (extracted) return extracted;
    }
  }

  const balanced = findFirstValidJsonObject(withoutThink);
  if (balanced) return balanced;

  return firstFenceContent ?? withoutThink;
}

export function parseOrdisQuipPack(
  raw: string | null | undefined,
  options?: {
    defaultLang?: 'zh' | 'en';
    defaultModel?: string;
    generatedAt?: string;
  },
): OrdisQuipPack | null {
  if (!raw || typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonCodeFences(raw));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;

  const rawLang =
    obj.lang === 'zh' || obj.lang === 'en'
      ? obj.lang
      : options?.defaultLang;
  if (rawLang !== 'zh' && rawLang !== 'en') return null;

  const linesSource =
    obj.lines && typeof obj.lines === 'object' && !Array.isArray(obj.lines)
      ? (obj.lines as Record<string, unknown>)
      : obj;

  const lines: Partial<Record<OrdisReactionKind, string[]>> = {};
  let totalCount = 0;

  for (const kind of ORDIS_REACTION_KINDS) {
    const rawList = linesSource[kind];
    if (!Array.isArray(rawList)) continue;
    const seen = new Set<string>();
    const cleanList: string[] = [];
    for (const entry of rawList) {
      if (typeof entry !== 'string') continue;
      const clean = sanitizeOrdisQuipLine(entry);
      if (!clean) continue;
      const dedupeKey = clean.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      cleanList.push(clean);
      if (cleanList.length >= MAX_AI_QUIPS_PER_KIND) break;
    }
    if (cleanList.length > 0) {
      lines[kind] = cleanList;
      totalCount += cleanList.length;
    }
  }

  if (totalCount === 0) return null;

  const rawModel =
    typeof obj.model === 'string' && stripControlChars(obj.model)
      ? stripControlChars(obj.model).slice(0, 80)
      : typeof options?.defaultModel === 'string' && stripControlChars(options.defaultModel)
        ? stripControlChars(options.defaultModel).slice(0, 80)
        : undefined;

  const generatedAt =
    typeof obj.generatedAt === 'string' && stripControlChars(obj.generatedAt)
      ? stripControlChars(obj.generatedAt).slice(0, 48)
      : options?.generatedAt ?? new Date(0).toISOString();

  return {
    version: 1,
    lang: rawLang,
    ...(rawModel ? { model: rawModel } : {}),
    generatedAt,
    lines,
  };
}

export function serializeOrdisQuipPack(pack: OrdisQuipPack): string {
  const sanitized = parseOrdisQuipPack(JSON.stringify(pack), {
    defaultLang: pack.lang,
    defaultModel: pack.model,
    generatedAt: pack.generatedAt,
  });
  return JSON.stringify(sanitized ?? pack);
}

export function countOrdisQuipPackLines(pack: OrdisQuipPack | null | undefined): number {
  if (!pack || !pack.lines) return 0;
  let total = 0;
  for (const kind of ORDIS_REACTION_KINDS) {
    const list = pack.lines[kind];
    if (Array.isArray(list)) total += list.length;
  }
  return total;
}

export function extractEconomyBaseline(
  scope: string,
  snapshot: EconomySnapshotInput,
  nowMs: number,
): EconomySnapshotBaseline {
  const safeScope = scope.trim() || snapshot?.accountScope?.trim() || 'default';
  const profile = snapshot?.playerProfile;
  const counts = snapshot?.counts;
  const isComplete = snapshot?.complete === true;
  const safeNow = Number.isFinite(nowMs) ? Math.round(nowMs) : 0;

  const readCountItem = (itemId: string): number | null => {
    if (counts && Object.prototype.hasOwnProperty.call(counts, itemId)) {
      return readNonNegativeInt(counts[itemId]);
    }
    return isComplete ? 0 : null;
  };

  return {
    scope: safeScope,
    platinum: readNonNegativeInt(profile?.platinum),
    endo: readNonNegativeInt(profile?.endo),
    vitus: readCountItem(VITUS_ITEM_ID),
    kuva: readCountItem(KUVA_ITEM_ID),
    ducats: readNonNegativeInt(profile?.ducats),
    aya: readCountItem(AYA_ITEM_ID),
    capturedAtMs: safeNow,
  };
}

function isPlatinumTradePart(part: Record<string, unknown>): boolean {
  const itemId =
    typeof part.itemId === 'string'
      ? part.itemId
      : typeof part.item_id === 'string'
        ? part.item_id
        : '';
  const rawName =
    typeof part.rawDisplayName === 'string'
      ? part.rawDisplayName.trim().toLowerCase()
      : typeof part.raw_display_name === 'string'
        ? part.raw_display_name.trim().toLowerCase()
        : '';
  return itemId === PLATINUM_TRADE_ITEM_ID || rawName === 'platinum' || rawName === '白金';
}

function sumTradePlatinum(parts: unknown): number {
  if (!Array.isArray(parts)) return 0;
  let total = 0;
  for (const item of parts) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const part = item as Record<string, unknown>;
    if (!isPlatinumTradePart(part)) continue;
    const qty = typeof part.quantity === 'number' && Number.isFinite(part.quantity)
      ? Math.max(0, Math.round(part.quantity))
      : 0;
    total += qty;
  }
  return total;
}

function extractPrimaryTradeItemName(parts: unknown): string | undefined {
  if (!Array.isArray(parts)) return undefined;
  for (const item of parts) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const part = item as Record<string, unknown>;
    if (isPlatinumTradePart(part)) continue;
    const rawName =
      typeof part.rawDisplayName === 'string'
        ? part.rawDisplayName
        : typeof part.raw_display_name === 'string'
          ? part.raw_display_name
          : typeof part.name === 'string'
            ? part.name
            : '';
    const cleaned = stripControlChars(rawName);
    if (cleaned) return cleaned.slice(0, 48);
  }
  return undefined;
}

export function parseGameTradeFinishedEvent(payload: unknown): ParsedGameTradeFinished | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const obj = payload as Record<string, unknown>;
  const rawPartner = typeof obj.partner === 'string' ? obj.partner.trim() : '';
  const partner = rawPartner.length > 0 ? rawPartner.slice(0, 64) : undefined;
  const rawKind = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : '';
  const sentPlat = sumTradePlatinum(obj.sent);
  const receivedPlat = sumTradePlatinum(obj.received);
  const explicitPlat =
    typeof obj.platinum === 'number' && Number.isFinite(obj.platinum) && obj.platinum > 0
      ? Math.round(obj.platinum)
      : 0;

  if (rawKind === 'sale') {
    const plat = receivedPlat > 0 ? receivedPlat : explicitPlat;
    if (plat <= 0) return null;
    const itemName = extractPrimaryTradeItemName(obj.sent);
    return {
      direction: 'sale',
      platinum: plat,
      partner,
      ...(itemName ? { itemName } : {}),
    };
  }

  if (rawKind === 'purchase') {
    const plat = sentPlat > 0 ? sentPlat : explicitPlat;
    if (plat <= 0) return null;
    const itemName = extractPrimaryTradeItemName(obj.received);
    return {
      direction: 'purchase',
      platinum: plat,
      partner,
      ...(itemName ? { itemName } : {}),
    };
  }

  if (rawKind === 'exchange' || sentPlat > 0 || receivedPlat > 0) {
    const netPlat = receivedPlat - sentPlat;
    const itemName =
      netPlat >= 0
        ? extractPrimaryTradeItemName(obj.sent) ?? extractPrimaryTradeItemName(obj.received)
        : extractPrimaryTradeItemName(obj.received) ?? extractPrimaryTradeItemName(obj.sent);
    return {
      direction: 'exchange',
      platinum: netPlat,
      partner,
      ...(itemName ? { itemName } : {}),
    };
  }

  return null;
}

export function resolveReactionTier(
  kind: OrdisReactionKind,
  absDelta: number,
  comboCount = 1,
): OrdisReactionTier {
  const amount = Math.max(0, Math.abs(Math.round(absDelta)));
  const combo = Math.max(1, Math.round(comboCount));
  switch (kind) {
    case 'plat_gain':
      if (amount >= 300) return 'large';
      if (amount >= 80) return 'medium';
      return 'small';
    case 'plat_spend':
      if (amount >= 200) return 'large';
      if (amount >= 60) return 'medium';
      return 'small';
    case 'endo_gain':
      if (amount >= 15_000) return 'large';
      if (amount >= 4_500) return 'medium';
      return 'small';
    case 'endo_spend':
      if (amount >= 20_000) return 'large';
      if (amount >= 5_000) return 'medium';
      return 'small';
    case 'vitus_gain':
      if (amount >= 50) return 'large';
      if (amount >= 18) return 'medium';
      return 'small';
    case 'vitus_spend':
      if (amount >= 50) return 'large';
      if (amount >= 20) return 'medium';
      return 'small';
    case 'kuva_gain':
      if (amount >= 15_000) return 'large';
      if (amount >= 5_000) return 'medium';
      return 'small';
    case 'kuva_spend':
      if (amount >= 10_500 || combo >= 3) return 'large';
      if (amount >= 3_500 || combo >= 2) return 'medium';
      return 'small';
    case 'ducat_spend':
      if (amount >= 500) return 'large';
      if (amount >= 300) return 'medium';
      return 'small';
    case 'aya_exchange':
      if (amount >= 6 || combo >= 3) return 'large';
      if (amount >= 3 || combo >= 2) return 'medium';
      return 'small';
  }
}

export function resolveReactionParticleCount(
  kind: OrdisReactionKind,
  tier: OrdisReactionTier,
  comboCount = 1,
): number {
  let base: number;
  switch (kind) {
    case 'plat_gain':
    case 'endo_gain':
    case 'vitus_gain':
    case 'kuva_gain':
      base = tier === 'large' ? 11 : tier === 'medium' ? 8 : 5;
      break;
    case 'plat_spend':
    case 'vitus_spend':
      base = tier === 'large' ? 10 : tier === 'medium' ? 7 : 4;
      break;
    case 'endo_spend':
      base = tier === 'large' ? 11 : tier === 'medium' ? 8 : 5;
      break;
    case 'kuva_spend':
      base =
        (tier === 'large' ? 10 : tier === 'medium' ? 7 : 5) +
        Math.min(2, Math.max(0, comboCount - 1));
      break;
    case 'ducat_spend':
      base = tier === 'large' ? 10 : tier === 'medium' ? 7 : 5;
      break;
    case 'aya_exchange':
      base = tier === 'large' ? 10 : tier === 'medium' ? 8 : 6;
      break;
  }
  return Math.min(MAX_REACTION_PARTICLES, Math.max(4, base));
}

export function resolveReactionDurationMs(
  kind: OrdisReactionKind,
  tier: OrdisReactionTier,
): number {
  if (kind === 'aya_exchange') {
    return tier === 'large' ? 5800 : tier === 'medium' ? 5300 : 4900;
  }
  if (kind === 'plat_gain') {
    return tier === 'large' ? 5600 : tier === 'medium' ? 5100 : 4600;
  }
  if (kind === 'kuva_spend') {
    return tier === 'large' ? 5600 : tier === 'medium' ? 5100 : 4700;
  }
  return tier === 'large' ? 5400 : tier === 'medium' ? 5000 : 4600;
}

type QuipContext = {
  comboCount?: number;
  partner?: string;
  itemName?: string;
};

type QuipSpec = {
  template: string;
  requiresItem?: boolean;
  requiresPartner?: boolean;
  requiresCombo?: boolean;
};

const QUIPS_ZH: Record<OrdisReactionKind, Record<OrdisReactionTier, readonly QuipSpec[]>> = {
  plat_gain: {
    small: [
      { template: '终于把吃灰的 {item} 卖了 +{delta}p，我还以为您要留着当传家宝。', requiresItem: true },
      { template: '{item} 甩给 {partner} 赚了 +{delta}p，货舱总算松快点。', requiresItem: true, requiresPartner: true },
      { template: '从 {partner} 那儿收了 +{delta}p，苍蝇腿也是肉。', requiresPartner: true },
      { template: '白金落袋了，省着点花，别转头又去买用不上的披风。' },
      { template: '小赚一笔——按这速度，买下中继站也就再过三百年吧。' },
      { template: '好歹进账了，总比您整天只出不进强。' },
      { template: '记好账了，这回应该够给战甲买两桶新颜料了吧？' },
    ],
    medium: [
      { template: '{item} 卖了 +{delta}p！总算有回没挂成慈善价了。', requiresItem: true },
      { template: '{item} 卖给 {partner} 净收 +{delta}p，对面估计还觉得捡了便宜。', requiresItem: true, requiresPartner: true },
      { template: '跟 {partner} 这单结了 +{delta}p，您今天砍价挺顺手啊。', requiresPartner: true },
      { template: '听见白金落袋这脆响没？我心情都跟着顺畅了。' },
      { template: '这笔白金进账，我心里简直——【把整座中继站买下来！】——替您高兴。' },
      { template: '进账挺厚实，但我赌三秒钟内您就会开始逛外观商店。' },
      { template: '这利润率连帕尔沃斯看了都得皱眉，干得漂亮。' },
    ],
    large: [
      { template: '{item} 居然拍出 +{delta}p！我记账核心都快——【这买家是冤大头吧？】——过载了！', requiresItem: true },
      { template: '跟 {partner} 结了 {item} 的 +{delta}p 大单，道场地板都要被您踩亮了！', requiresItem: true, requiresPartner: true },
      { template: '从 {partner} 口袋里掏出 +{delta}p，金库门都快撑爆了——【全归我们了！】', requiresPartner: true },
      { template: '这一单赚得我核心发烫——【买下整片虚空！】——我是说，很稳健的营收。' },
      { template: '一口气进账 +{delta}p！您快别藏了，今晚中继站头条归您。' },
      { template: '传感器都要爆表了，我建议给金库焊两道防盗门，顺便防着您自己乱花。' },
      { template: '单笔 +{delta}p，恭喜，这破船的资产评级勉强够上奥罗金暴发户了。' },
    ],
  },
  plat_spend: {
    small: [
      { template: '花 {delta}p 买 {item}，但愿它别在军械库里吃灰超过三天。', requiresItem: true },
      { template: '给 {partner} 转了 {delta}p 拿 {item}，行吧，至少没被宰太狠。', requiresItem: true, requiresPartner: true },
      { template: '付给 {partner} {delta}p，您这手松得比科普斯收税还快。', requiresPartner: true },
      { template: '又花出去了，行吧，反正不是花我的白金。' },
      { template: '别心疼，下把裂罅多卖两个金件就找补回来了——如果您出得了金的话。' },
      { template: '只要真能让我少看您倒地两次，这钱就不算白花。' },
      { template: '账记下了，下回买东西前能不能先看看货舱里是不是早有了？' },
    ],
    medium: [
      { template: '砸 {delta}p 收下 {item}，配装强迫症这下总算消停了吧？', requiresItem: true },
      { template: '从 {partner} 那儿花 {delta}p 买了 {item}，希望它对得起这身价。', requiresItem: true, requiresPartner: true },
      { template: '给 {partner} 划走 {delta}p，您买东西从来不还价的吗？', requiresPartner: true },
      { template: '我先闭眼不看账本了，反正花的是您的白金，您开心就好。' },
      { template: '又买外观？行，打不过怪至少死得好看，终局玩法嘛。' },
      { template: '金库刚胖两天又瘦回去了，您可真不让白金过夜。' },
      { template: '钱花得挺痛快，我已经默默把「开遗物回血」排进您明天日程了。' },
    ],
    large: [
      { template: '豪掷 {delta}p 买 {item}！我核心差点——【现在立刻去卖散件回血！】——停跳半拍。', requiresItem: true },
      { template: '给 {partner} 划了 {delta}p 买 {item}，它最好能一枪把执刑官送走。', requiresItem: true, requiresPartner: true },
      { template: '转给 {partner} {delta}p？我的账本核心正在——【救命，我的白金！】——剧烈抽搐。', requiresPartner: true },
      { template: '刚才那 {delta}p 划出去的时候，我差点——【快去开遗物回血啊！】——嗯，花在配装上不亏。' },
      { template: '一眨眼蒸发 {delta}p……指挥官，您这消费观让内夫·安尤都想给您鞠躬。' },
      { template: '别管我，我已经在翻您货舱里哪些 Prime 散件能拿去抵债了。' },
      { template: '一口气花 {delta}p，您是顺手把对面整座道场也盘下来了吗？' },
    ],
  },
  endo_gain: {
    small: [
      { template: '内融核心涨了一点，离拉满下张十级金卡还差得远呢。' },
      { template: '这点内融够塞牙缝了，继续攒吧。' },
      { template: '总算没白跑仲裁和拆塑像，货舱又厚了一层。' },
      { template: '替您收好了，省得您老喊缺内融升不动卡。' },
      { template: '慢慢攒吧，反正 Prime 卡永远吃不饱。' },
    ],
    medium: [
      { template: '熔炉指示灯都亮得晃眼了，这趟收获还算像样。' },
      { template: '一口气进账 +{delta} Endo，那些塑像总算没白堆在船舱里。' },
      { template: '扎里曼还是仲裁打来的？不管哪儿，多来几趟才够花。' },
      { template: '手头宽裕点了，说吧，又打算先喂饱哪张吞金兽？' },
      { template: '大笔内融到位，模组台都快馋哭了。' },
    ],
    large: [
      { template: '内融多得熔炉都快撑爆了——【把整套配卡全拉满！】——咳，储备相当充裕。' },
      { template: '您刚才是不是把整座阿耶檀识展柜一股脑全融了？' },
      { template: '这下连拉三张十级卡都不带喘气的，星币够不够就另说了。' },
      { template: '这么多内融倒进炉子，连 Prime 卡看了都得发抖。' },
      { template: '传感器都要过载了——【把伤害堆到溢出来！】——去升级吧指挥官。' },
    ],
  },
  endo_spend: {
    small: [
      { template: '模组稍微抬了两级，至少比白板看着体面。' },
      { template: '别小看这点提升，够您少刮两秒痧了。' },
      { template: '升完这张，记得看看配装容量是不是又爆了。' },
      { template: '内融花得挺克制，看来今天还算理智。' },
      { template: '模组台刚热身完，您这就停手了？' },
    ],
    medium: [
      { template: '熔炉嗡嗡响，这回这套配装总算能见人了。' },
      { template: '辛辛苦苦攒的内融一秒清零，不过火力确实狠了一截。' },
      { template: '钢铁之路的怪这下要倒大霉了——前提是您打得中。' },
      { template: '高阶融合搞定，快去幻影装置试两枪，别光在飞船里欣赏。' },
      { template: '仲裁搬回来的内融全砸刀刃上了，好歹没浪费。' },
    ],
    large: [
      { template: '一口气灌满十级——【把克隆尼碾成星尘！】——星币钱包顺便也瘦了一大圈吧？' },
      { template: '铸造炉温度刚飙了三百开尔文，满级金卡终于出炉了。' },
      { template: '槽位都在发烫，这波升级简直——【彻底超标了！】——相当扎实。' },
      { template: '重金砸满！先替下一局撞上您的倒霉蛋默哀三秒。' },
      { template: '花这么多内融拉满，要是下把输出还没拿第一，我可要笑话您了。' },
    ],
  },
  vitus_gain: {
    small: [
      { template: '仲裁无人机又白送人头了，它们什么时候长记性？' },
      { template: '均衡仲裁者那帮严肃脸难得对您点了个头。' },
      { template: '攒着吧，中继站那几张镀层卡可便宜不了。' },
      { template: '生息精华替您收好了，没在仲裁里躺平就值得表扬。' },
      { template: '清无人机清得挺干净，居然没让队友背锅。' },
    ],
    medium: [
      { template: '这把仲裁打得漂亮，均衡仲裁者那帮老古董都看呆了。' },
      { template: '这波爆率够意思，换镀层还是换赤毒，自己挑。' },
      { template: '护盾无人机全线暴毙，看来今天手感在线。' },
      { template: '生息储备涨得挺快，总算没白熬那么多波。' },
      { template: '中继站仲裁柜台都快等不及收您这批精华了。' },
    ],
    large: [
      { template: '单局薅回来这么多——【把仲裁商店搬空！】——均衡仲裁者都要怀疑人生了。' },
      { template: '仲裁那群老古董怕是没想到真有人这么能熬波次。' },
      { template: '无人机残骸估计能把整条航道堵死，收获真厚。' },
      { template: '镀层卡和赤毒这下随便换了，今天没白坐牢。' },
      { template: '这局持久战够吹一星期了，我帮您记进轨道日志。' },
    ],
  },
  vitus_spend: {
    small: [
      { template: '拿生息换回来的可都是硬通货，仲裁那帮老古董难得大方一回。' },
      { template: '新藏品替您记好账了，别换完又塞进仓库忘干净。' },
      { template: '中继站兑完货了，好歹每架打爆的无人机都没白费。' },
      { template: '均衡仲裁者冷着脸递完货，态度一如既往地讨打。' },
      { template: '换回来的硬货军械库笑纳了，记得装上去用。' },
    ],
    medium: [
      { template: '换镀层还是换赤毒？如果是换赤毒，我先替您的紫卡捏把汗。' },
      { template: '熬了那么久仲裁，总算换成能直接提战力的硬货了。' },
      { template: '这批仲裁货成色不赖，快拿去配装，别光收藏。' },
      { template: '生息花得挺干脆，看来您早就盯上柜台里那几样了。' },
      { template: '又往飞船搬回来一批仲裁硬货，货舱快塞不下了。' },
    ],
    large: [
      { template: '您这是打算把仲裁者展柜——【连玻璃一起搬回飞船！】——一次性清空吗？' },
      { template: '货舱瞬间塞满镀层和赤毒，这波采购看着真解气。' },
      { template: '花得这么狠，待会儿您又得回仲裁坐牢补货了。' },
      { template: '均衡仲裁者那张冰块脸居然露出一丝赞许，太阳打西边出来了。' },
      { template: '大宗兑货记完账了，我这就去给新战备腾地方。' },
    ],
  },
  kuva_gain: {
    small: [
      { template: '女皇的虹吸管又白忙活一趟，真替她们心酸——才怪。' },
      { template: '猩红储备涨了点，够您给紫卡再赌一把手气了。' },
      { template: '赤毒封进罐子了，闻着就一股要上头的味儿。' },
      { template: '多攒点吧，就紫卡那胃口，这点可不够塞牙缝。' },
      { template: '顺手捞回来一桶，货舱又红彤彤的了。' },
    ],
    medium: [
      { template: '赤毒刚倒进储罐，军械库里那几张烂紫卡就已经开始躁动了。' },
      { template: '这批够连洗好几轮了，但愿别全喂了狗。' },
      { template: '钢铁精华和赤毒洪流没白跑，红罐子总算鼓起来了。' },
      { template: '猩红能源管够，您确定今晚只洗两把就收手？我不信。' },
      { template: '新鲜赤毒到位，模组台已经准备好吞掉您的理智了。' },
    ],
    large: [
      { template: '全舰赤毒储罐都快溢出来了——【今晚洗不出神卡别下船！】——咳，慢慢洗。' },
      { template: '这么多赤毒够您一口气连洗几十轮，手指头保重。' },
      { template: '您刚才是不是把女皇要塞的管子直接接回咱们船上了？' },
      { template: '储罐拉满！双爆多重祈愿协议已上线，灵不灵我可不包售后。' },
      { template: '这么大一桶赤毒，今天总该轮到您见一回极品词条了吧？' },
    ],
  },
  kuva_spend: {
    small: [
      { template: '先洗一轮试试水，要是又歪出变焦我可要笑出声了。' },
      { template: '赤毒旋涡转起来了，给个双爆吧，别折磨指挥官了。' },
      { template: '词条正在疯狂乱跳……嗯，您先做好心理准备。' },
      { template: '又喂进去一勺赤毒，这紫卡比 Helminth 还能吃。' },
      { template: '一轮洗完，怎么样，保留旧的还是硬着头皮换？' },
    ],
    medium: [
      { template: '都连洗 ×{combo} 了！船舱里全是赤毒味，您手气醒了没？', requiresCombo: true },
      { template: '第 {combo} 轮还在硬刚，赌徒心理我已经帮您记录在案了。', requiresCombo: true },
      { template: '我盯着词条读数大气都不敢喘，生怕又冒出个负多重。' },
      { template: '双爆、多重、无伤负……梦里什么都有，再按一下试试？' },
      { template: '这股红光都快把导航仪染成警报灯了，还没出货吗？' },
      { template: '赤毒烧得挺欢，就是词条看着怎么不太争气呢？' },
    ],
    large: [
      { template: '连洗 ×{combo} 狂烧 {delta} 赤毒！您这是——【不给双爆多重就把控制台砸了！】——真够执着的。', requiresCombo: true },
      { template: '第 {combo} 轮献祭了！深呼吸，指挥官——【下把一定出神卡！】——至少我是这么骗自己的。', requiresCombo: true },
      { template: '这么多赤毒一把全烧进去了，虚空行行好——【求求赏张能看的词条吧！】' },
      { template: '连库娃都嫌您上头，早就躲进驾驶舱角落里装睡了。' },
      { template: '为了梦中情卡连家底都烧红了，但愿下组词条长点良心。' },
      { template: '赤毒全化星雾了，要不咱先停手歇两分钟，换个玄学姿势？' },
    ],
  },
  ducat_spend: {
    small: [
      { template: '哟，巴罗这次居然没全带垃圾来，太阳打西边出来了。' },
      { template: '虚空藏品替您记上账了，别又是买回来吃灰的装饰。' },
      { template: '这件眼光还行，至少没被巴罗那张嘴忽悠瘸。' },
      { template: '谢天谢地，巴罗这回没只端一排昂贵底座出来。' },
      { template: '杜卡德花出去了，权当给奸商发双周工资。' },
    ],
    medium: [
      { template: '巴罗说话那股拿腔拿调的味儿……真想帮您把他静音。' },
      { template: '验过货了，Prisma 漆面倒是真的，就是价格黑了点。' },
      { template: '巴罗冲您优雅鞠了个躬——心里肯定在盘算您还剩多少 Prime 散件。' },
      { template: '拿辛辛苦苦开的 Prime 散件换这些，希望您真用得上。' },
      { template: '金色虚空单结清，巴罗钱包又鼓了一圈。' },
    ],
    large: [
      { template: '巴罗笑得后槽牙都露出来了——【快看紧飞船别让他顺走零件！】——您花得真豪爽。' },
      { template: '指挥官，您这是把奸商整座摊位连帐篷一起搬回飞船了吗？' },
      { template: '货舱塞满 Prisma 和 Prime 货，就是您的杜卡德余额看着怪可怜的。' },
      { template: '冲您这消费力度，巴罗今晚怕是要连夜加开一趟虚空专线。' },
      { template: '展示柜腾出来了，我就坐等看您到底用不用得上这批货。' },
    ],
  },
  aya_exchange: {
    small: [
      { template: '阿耶换成重生遗物了，千万别忘了拉满光辉再进裂缝。' },
      { template: '瓦奇娅笑纳了，遗物在仓库里躺好了，祝您别全开铜件。' },
      { template: '换回来了，请一定带够虚空光体，别白糟蹋阿耶。' },
      { template: '重生遗物到手，找个靠谱光辉队去开吧。' },
      { template: '替您祈祷出金——虽然以您平时的手气，我也没太大把握。' },
    ],
    medium: [
      { template: '连换 ×{combo} 批！看这架势今晚是不出金件誓不罢休了？', requiresCombo: true },
      { template: '阿耶哗哗往里砸，但愿这批重生遗物别让您血本无归。' },
      { template: '瓦奇娅收阿耶收到手软，货舱里的遗物都快堆成山了。' },
      { template: '换够数了，拉满光辉四人同开，别一个人傻傻硬赌。' },
      { template: '目标部件肯定藏在这几颗里——大概、也许、可能吧。' },
      { template: '一口气换这么多，今天看起来信心爆棚啊，指挥官。' },
    ],
    large: [
      { template: '连换 ×{combo} 批把 {delta} 枚阿耶全砸进去了——【这要是不出金件我就去掀了裂缝！】——祝好运。', requiresCombo: true },
      { template: '这么大规模换遗物，虚空要是——【敢再出铜件就炸了它！】——也太不给面子了。' },
      { template: '瓦奇娅的货架都快被您扫秃了，她今晚肯定梦到您。' },
      { template: '阿耶囤了那么久一口气梭哈，今天怎么也得抬几件金的回船吧。' },
      { template: '全线梭哈完毕！遗物面板开着呢，开不出货可别怪中枢。' },
      { template: '整这么多颗重生遗物，今天但凡敢连出三把铜，我替您骂虚空。' },
    ],
  },
};

const QUIPS_EN: Record<OrdisReactionKind, Record<OrdisReactionTier, readonly QuipSpec[]>> = {
  plat_gain: {
    small: [
      { template: 'Finally sold that dusty {item} for +{delta}p—thought you were keeping it forever.', requiresItem: true },
      { template: 'Handed {item} to {partner} for +{delta}p. More breathing room in the hold.', requiresItem: true, requiresPartner: true },
      { template: 'Collected +{delta}p from {partner}. Pocket change still spends.', requiresPartner: true },
      { template: 'Platinum in—try not to blow it on another cape you will never wear.' },
      { template: 'Modest profit. At this pace we will afford a Relay in three centuries.' },
      { template: 'Money actually coming in for once. Refreshing.' },
      { template: 'Logged cleanly—almost enough for a new color palette, yes?' },
    ],
    medium: [
      { template: '{item} sold for +{delta}p! Nice to see you not pricing like a charity.', requiresItem: true },
      { template: 'Closed {item} with {partner} for +{delta}p—they probably think they got a steal.', requiresItem: true, requiresPartner: true },
      { template: 'Pulled +{delta}p off {partner}. Sharp haggling today, Operator.', requiresPartner: true },
      { template: 'Hear that crisp clink? Even my mood circuits perked up.' },
      { template: 'Watching that Platinum land makes me want to—[BUY THE WHOLE RELAY!]—smile politely.' },
      { template: 'Solid payout. I give it three seconds before you open the Market cosmetic tab.' },
      { template: 'Even Parvos Granum would squint at that profit margin.' },
    ],
    large: [
      { template: '{item} went for +{delta}p! My core is—[WHO PAID THAT MUCH?!]—positively glowing!', requiresItem: true },
      { template: 'Massive {item} deal with {partner} for +{delta}p! The Dojo floor is practically shining.', requiresItem: true, requiresPartner: true },
      { template: 'Lifted +{delta}p from {partner}! Vault doors can barely—[IT IS ALL OURS!]—stay shut.', requiresPartner: true },
      { template: 'That payout has my core overheating—[BUY THE ENTIRE VOID!]—ahem, sound revenue.' },
      { template: '+{delta}p in one swing! Relay gossip is going to be unbearable tonight.' },
      { template: 'Sensors peaking—welding extra vault doors shut, mostly to keep you out.' },
      { template: 'Single +{delta}p deposit. Upgrading ship status to Nouveau-Riche Orokin.' },
    ],
  },
  plat_spend: {
    small: [
      { template: 'Dropped {delta}p on {item}—please actually use it longer than three days.', requiresItem: true },
      { template: 'Paid {partner} {delta}p for {item}. At least you were not robbed blind.', requiresItem: true, requiresPartner: true },
      { template: 'Sent {delta}p to {partner}. You part with Platinum faster than Corpus collect tax.', requiresPartner: true },
      { template: 'Out it goes. Fine, it is your Platinum anyway.' },
      { template: 'One lucky Fissure will cover that—assuming you ever roll gold.' },
      { template: 'If it stops you kissing the floor twice a mission, money well spent.' },
      { template: 'Logged. Next time maybe check if you already own one first?' },
    ],
    medium: [
      { template: 'Spent {delta}p on {item}—is the build obsession finally satisfied?', requiresItem: true },
      { template: 'Bought {item} from {partner} for {delta}p. Hope it earns its keep.', requiresItem: true, requiresPartner: true },
      { template: 'Wired {delta}p to {partner}. Do you ever negotiate, Operator?', requiresPartner: true },
      { template: 'Covering my optical core so I do not have to watch the balance drop.' },
      { template: 'More cosmetics? Fair enough—if you go down, at least die fashionable.' },
      { template: 'The vault stayed chubby for all of two days. Impressive.' },
      { template: 'Smooth spending. Already penciled in Relic farming on your schedule tomorrow.' },
    ],
    large: [
      { template: '{delta}p for {item}! My core just—[GO SELL SPARE PRIMES RIGHT NOW!]—skipped a beat.', requiresItem: true },
      { template: 'Wired {partner} {delta}p for {item}—it had better vaporize Archons in one shot.', requiresItem: true, requiresPartner: true },
      { template: '{delta}p to {partner}?! My ledger core is—[MY PRECIOUS PLATINUM!]—mildly trembling.', requiresPartner: true },
      { template: 'Watching -{delta}p vanish almost made me—[START CRACKING RELICS IMMEDIATELY!]—respect your boldness.' },
      { template: '-{delta}p gone in a blink… Nef Anyo himself would bow to that impulse buying.' },
      { template: 'Mind me not, just rifling through your spare Prime parts to pay the rent.' },
      { template: '{delta}p in one trade—did you buy the seller’s whole Dojo along with it?' },
    ],
  },
  endo_gain: {
    small: [
      { template: 'Endo ticked up—still miles shy of maxing the next rank-10 Mod.' },
      { template: 'Barely a snack for your Mod bench, keep farming.' },
      { template: 'Sculptures and Arbitrations finally paying off.' },
      { template: 'Stowed safely—maybe you will stop complaining about Endo for five minutes.' },
      { template: 'Keep stacking it; Primed Mods are bottomless pits.' },
    ],
    medium: [
      { template: 'Mod Foundry lights are blindingly cyan—decent haul for once.' },
      { template: 'Nice +{delta} Endo bump. Good thing you dissolved those dusty Sculptures.' },
      { template: 'Zariman or Arbitration? Either way, run a few more.' },
      { template: 'Pockets looking heavier—which rank-10 money pit are we feeding next?' },
      { template: 'Fat Endo drop. The Mod bench is practically salivating.' },
    ],
    large: [
      { template: 'Fusion gauge pegged at max—[MAX EVERY SINGLE MOD!]—ahem, healthy stockpile.' },
      { template: 'Did you just melt an entire museum of Ayatan Sculptures?' },
      { template: 'Enough to max three rank-10 Mods—whether your Credits survive is another question.' },
      { template: 'Even Primed Mods look nervous around that Endo pile.' },
      { template: 'Sensors overloaded—[CRANK THE DAMAGE PAST REASON!]—go fuse something.' },
    ],
  },
  endo_spend: {
    small: [
      { template: 'Bumped a Mod up a couple ranks—beats running it unranked.' },
      { template: 'Small tune-up, slightly less tickling enemies.' },
      { template: 'Fused cleanly—go check if your Mod capacity just exploded.' },
      { template: 'Suspiciously restrained Endo spending today.' },
      { template: 'The Mod bench barely warmed up and you stopped?' },
    ],
    medium: [
      { template: 'Forge roaring—that build is finally presentable.' },
      { template: 'Weeks of Endo gone in a click, though it hits noticeably harder.' },
      { template: 'Steel Path enemies are in trouble—assuming your aim holds.' },
      { template: 'High-rank fusion done. Go test it in battle instead of admiring numbers.' },
      { template: 'Arbitration Endo put to sharp use instead of rotting.' },
    ],
    large: [
      { template: 'Maxed rank 10 in one shot—[GRIND THEM TO STARDUST!]—how are your Credits holding up?' },
      { template: 'Foundry core spiked 300 Kelvin. That rank-10 Mod is finally done.' },
      { template: 'Slots glowing hot—this build is—[COMPLETELY UNREASONABLE!]—quite formidable.' },
      { template: 'Full send! Brief moment of silence for the next Grineer squad.' },
      { template: 'Spend that much Endo and you had better top the damage chart next mission.' },
    ],
  },
  vitus_gain: {
    small: [
      { template: 'Arbitration drones lined up to die again. Slow learners.' },
      { template: 'Even the stern Arbiters of Hexis gave a microscopic nod.' },
      { template: 'Keep saving—those Galvanized Mods are not cheap.' },
      { template: 'Vitus stowed. Bonus points for not face-planting with no revives.' },
      { template: 'Clean drone sweep, and nobody had to carry you.' },
    ],
    medium: [
      { template: 'Sharp Arbitration run—those uptight Arbiters look genuinely rattled.' },
      { template: 'Generous drop rate. Galvanized Mods or Kuva, pick your poison.' },
      { template: 'Shield drones melted cleanly. Your aim actually showed up today.' },
      { template: 'Vitus pile climbing fast—endurance runs finally paid off.' },
      { template: 'The Hexis kiosk is waiting to separate you from that stash.' },
    ],
    large: [
      { template: 'Hauling that much Vitus in one go—[CLEAN OUT THEIR KIOSK!]—Hexis is speechless.' },
      { template: 'Those fossils never expected anyone to sit through that many waves.' },
      { template: 'Enough drone scrap to clog the whole sector. Splendid work.' },
      { template: 'Galvanized Mods and Kuva galore—worth every grueling minute.' },
      { template: 'One for the glory log. Try not to let it go to your head.' },
    ],
  },
  vitus_spend: {
    small: [
      { template: 'Solid Relay pickup—rare for those Hexis fossils to part with anything good.' },
      { template: 'Logged your new honors gear. Do not forget it in storage.' },
      { template: 'Redeemed cleanly; every popped drone paid its rent.' },
      { template: 'The Arbiters handed it over with their usual brick-wall charm.' },
      { template: 'Arsenal accepts the upgrade—now actually equip it.' },
    ],
    medium: [
      { template: 'Galvanized Mods or Kuva? If Kuva, I already pity your Rivens.' },
      { template: 'All those sweaty Arbitration waves finally turned into real firepower.' },
      { template: 'Quality honors haul—go slot it into a build already.' },
      { template: 'Decisive spending. You clearly had your eye on that shelf.' },
      { template: 'More Arbitration hardware hauled aboard. Hold is getting tight.' },
    ],
    large: [
      { template: 'Planning to haul the Arbiters kiosk—[GLASS DISPLAY AND ALL!]—back to the Orbiter?' },
      { template: 'Cargo bay stuffed with Galvanized power and Kuva. Satisfying.' },
      { template: 'Spend that hard and you are straight back into Arbitration jail.' },
      { template: 'An Arbiter almost cracked a smile. Truly ominous.' },
      { template: 'Heavy redemption logged—making room in the Arsenal.' },
    ],
  },
  kuva_gain: {
    small: [
      { template: 'The Queens’ siphons came up empty again. Tragic—not really.' },
      { template: 'Crimson stash nudged up—just enough to tempt another Riven roll.' },
      { template: 'Kuva sealed in containment. Smells like poor decisions ahead.' },
      { template: 'Keep farming; Rivens chew through that in two clicks.' },
      { template: 'Fresh crimson canister tucked into the hold.' },
    ],
    medium: [
      { template: 'Kuva hit the tanks and your bad Rivens immediately started rattling.' },
      { template: 'Enough for several cycles—try not to waste it all on +Zoom.' },
      { template: 'Steel Essence and Floods paying off; tanks look healthy.' },
      { template: 'Plenty of Kuva now. Swearing you will stop after two rolls? Sure.' },
      { template: 'Crimson fuel loaded—the Riven slot machine awaits.' },
    ],
    large: [
      { template: 'Kuva tanks overflowing—[DO NOT LEAVE UNTIL YOU ROLL A GOD RIVEN!]—ahem, pace yourself.' },
      { template: 'Enough for dozens of straight cycles. Condolences to your mouse button.' },
      { template: 'Did you pipe the Kuva Fortress straight into our cargo hold?' },
      { template: 'Tanks maxed! Activating crit-multishot luck protocols—no warranty included.' },
      { template: 'With a mountain of Kuva like that, surely one decent roll shows up today.' },
    ],
  },
  kuva_spend: {
    small: [
      { template: 'Testing the waters—if it rolls +Zoom again I am laughing out loud.' },
      { template: 'Crimson vortex spinning… come on, give the Operator double crit.' },
      { template: 'Twisting the probability matrix… brace for disappointment.' },
      { template: 'Another scoop of Kuva gone. Rivens eat worse than Helminth.' },
      { template: 'One cycle down—keeping the old stats or coping with the new ones?' },
    ],
    medium: [
      { template: 'Streak ×{combo}! The cabin reeks of Kuva—is your luck awake yet?', requiresCombo: true },
      { template: 'Roll #{combo} and still swinging. Officially logging this as a gambling habit.', requiresCombo: true },
      { template: 'Holding my breath here—please do not be negative multishot.' },
      { template: 'Crit, multishot, harmless neg… keep dreaming, click again?' },
      { template: 'The navigation console is glowing crimson and still no keeper?' },
      { template: 'Burning Kuva nicely; shame the stats refuse to cooperate.' },
    ],
    large: [
      { template: '×{combo} streak burning {delta} Kuva! You are—[SMASH THE CONSOLE IF IT BRICKS!]—truly stubborn.', requiresCombo: true },
      { template: 'Sacrifice #{combo}! Breathe, Operator—[NEXT ROLL IS THE GOD ROLL!]—or so we tell ourselves.', requiresCombo: true },
      { template: 'High-stakes crimson gamble—[VOID, HAVE MERCY JUST ONCE!]—steady hands.' },
      { template: 'Even the Kubrow got secondhand tilt and hid in the cockpit.' },
      { template: 'Burning the whole stash for one dream card—next roll better behave.' },
      { template: 'All that Kuva up in smoke. Maybe step away for two minutes?' },
    ],
  },
  ducat_spend: {
    small: [
      { template: 'Baro actually brought something usable? Check the stars for anomalies.' },
      { template: 'Void purchase logged—hopefully not another overpriced paperweight.' },
      { template: 'Decent pick. At least Baro did not talk you into total junk.' },
      { template: 'Mercifully, Baro did not bring just decorative pedestals this time.' },
      { template: 'Ducats spent—consider it Baro’s biweekly allowance.' },
    ],
    medium: [
      { template: 'Baro’s smug cadence… I am begging you to let me mute him.' },
      { template: 'Verified the Prisma finish—authentic, if outrageously marked up.' },
      { template: 'Baro bowed politely while eyeing whatever Prime junk you have left.' },
      { template: 'Hard-earned Prime parts turned into Baro goods—hope you actually use it.' },
      { template: 'Golden Relay deal done. Baro’s pockets grow fatter.' },
    ],
    large: [
      { template: 'Baro is grinning like a shark—[LOCK THE SHIP BEFORE HE STEALS PARTS!]—bold spree.' },
      { template: 'Did you buy out Baro’s entire stall, awning and all, Operator?' },
      { template: 'Bay full of Prisma and Primed goods; your Ducat balance looks tragic.' },
      { template: 'Spend like that and Baro will schedule an extra Void trip just for you.' },
      { template: 'Display shelf cleared—curious if half of it ever sees a mission.' },
    ],
  },
  aya_exchange: {
    small: [
      { template: 'Aya turned into Relics—do not forget Void Traces before cracking them.' },
      { template: 'Varzia happily took your Aya. Try not to roll all bronze.' },
      { template: 'Fresh Resurgence Relics stowed. Refine them properly, please.' },
      { template: 'Relics ready—find a real Radshare squad instead of soloing.' },
      { template: 'Wishing you gold drops, though your track record makes me nervous.' },
    ],
    medium: [
      { template: '×{combo} batches in—refusing to log off until gold drops, I take it?', requiresCombo: true },
      { template: 'Aya pouring straight into Varzia’s pocket. Hope the odds behave.' },
      { template: 'Varzia is thrilled; meanwhile my Relic shelf is buckling.' },
      { template: 'Stocked up—get four Radiants together and stop gambling solo.' },
      { template: 'Your target Prime part is definitely in this batch… probably.' },
      { template: 'Bulk Relic exchange—feeling dangerously optimistic today, Operator?' },
    ],
    large: [
      { template: '×{combo} wave—{delta} Aya all-in! If this—[DROPS BRONZE I AM BLOWING THE FISSURE!]—good luck.', requiresCombo: true },
      { template: 'Transmuting that much Aya, the Void would be—[ASKING FOR A FIGHT]—to hand out commons.' },
      { template: 'Varzia’s shelves are practically bare; she will be dreaming about you tonight.' },
      { template: 'All that saved Aya in one swing—surely a few gold drops show up.' },
      { template: 'Full Aya deployment! Relic Advisor is open; do not blame me for RNG.' },
      { template: 'With that many Relics, three bronze rolls in a row and I am cursing the Void myself.' },
    ],
  },
};

function interpolateQuipTemplate(
  template: string,
  deltaAbs: number,
  ctx: QuipContext,
  en: boolean,
): OrdisReactionQuip {
  const deltaText = formatGrouped(deltaAbs);
  const comboText = String(Math.max(1, Math.round(ctx.comboCount ?? 1)));
  const itemFallback = en ? 'Prime item' : '战利品';
  const partnerFallback = en ? 'trader' : '交易对象';
  const rendered = template
    .replace(/\{delta\}/gi, deltaText)
    .replace(/\{combo\}/gi, comboText)
    .replace(/\{item\}/gi, ctx.itemName?.trim() || itemFallback)
    .replace(/\{partner\}/gi, ctx.partner?.trim() || partnerFallback);
  return splitOrdisGlitchLine(rendered);
}

function selectWithoutRecent<T extends { key: string; textPreview?: string }>(
  candidates: readonly T[],
  seed: number,
  recentHistory?: readonly string[],
): T {
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  if (!recentHistory || recentHistory.length === 0 || candidates.length <= 1) {
    return candidates[safeSeed % candidates.length] ?? candidates[0];
  }
  const recentSet = new Set(recentHistory);
  const fresh = candidates.filter(
    c => !recentSet.has(c.key) && (!c.textPreview || !recentSet.has(c.textPreview)),
  );
  if (fresh.length > 0) {
    return fresh[safeSeed % fresh.length];
  }
  const lastKey = recentHistory[recentHistory.length - 1];
  const notLast = candidates.filter(c => c.key !== lastKey && c.textPreview !== lastKey);
  if (notLast.length > 0) {
    return notLast[safeSeed % notLast.length];
  }
  return candidates[safeSeed % candidates.length] ?? candidates[0];
}

export function pickEconomyReactionQuip(
  kind: OrdisReactionKind,
  tier: OrdisReactionTier,
  delta: number,
  en: boolean,
  context: QuipContext = {},
  seed = 0,
  options: PickEconomyQuipOptions = {},
): OrdisReactionQuip {
  const deltaAbs = Math.abs(Math.round(delta));
  const targetLang: 'zh' | 'en' = en ? 'en' : 'zh';
  const useAi = options.useAiQuipPack !== false;
  const aiLines =
    useAi && options.aiQuipPack && options.aiQuipPack.lang === targetLang
      ? options.aiQuipPack.lines[kind]
      : undefined;

  if (aiLines && aiLines.length > 0) {
    const entries = aiLines.map((line, idx) => {
      const rendered = interpolateQuipTemplate(line, deltaAbs, context, en);
      return {
        key: `ai:${targetLang}:${kind}:${idx}`,
        textPreview: rendered.text,
        rendered,
      };
    });
    const chosen = selectWithoutRecent(entries, seed, options.recentHistory);
    return chosen.rendered.glitchText
      ? {
          text: chosen.rendered.text,
          glitchText: chosen.rendered.glitchText,
          templateKey: chosen.key,
        }
      : { text: chosen.rendered.text, templateKey: chosen.key };
  }

  const bank = en ? QUIPS_EN[kind][tier] : QUIPS_ZH[kind][tier];
  const hasItem = Boolean(context.itemName?.trim());
  const hasPartner = Boolean(context.partner?.trim());
  const hasCombo = (context.comboCount ?? 1) >= 2;

  const eligible = bank
    .map((spec, idx) => ({ spec, idx }))
    .filter(({ spec }) => {
      if (spec.requiresItem && !hasItem) return false;
      if (spec.requiresPartner && !hasPartner) return false;
      if (spec.requiresCombo && !hasCombo) return false;
      return true;
    });

  // When item or combo context is present, prefer contextual templates if available & fresh,
  // while still mixing with the full eligible pool to prevent repeats.
  const contextRich = eligible.filter(
    ({ spec }) =>
      (hasItem && spec.requiresItem) ||
      (hasCombo && spec.requiresCombo) ||
      (hasPartner && spec.requiresPartner && !hasItem),
  );

  const buildEntries = (list: readonly { spec: QuipSpec; idx: number }[]) =>
    list.map(({ spec, idx }) => {
      const rendered = interpolateQuipTemplate(spec.template, deltaAbs, context, en);
      return {
        key: `builtin:${targetLang}:${kind}:${tier}:${idx}`,
        textPreview: rendered.text,
        rendered,
      };
    });

  const recentSet = new Set(options.recentHistory ?? []);
  const richEntries = buildEntries(contextRich);
  const freshRich = richEntries.filter(
    e => !recentSet.has(e.key) && !recentSet.has(e.textPreview),
  );
  const pool = freshRich.length > 0 ? freshRich : buildEntries(eligible.length > 0 ? eligible : bank.map((spec, idx) => ({ spec, idx })));
  const chosen = selectWithoutRecent(pool, seed, options.recentHistory);

  return chosen.rendered.glitchText
    ? {
        text: chosen.rendered.text,
        glitchText: chosen.rendered.glitchText,
        templateKey: chosen.key,
      }
    : { text: chosen.rendered.text, templateKey: chosen.key };
}

function makeReactionId(kind: OrdisReactionKind, nowMs: number, seed: number): string {
  const safeNow = Number.isFinite(nowMs) ? Math.trunc(nowMs) : 0;
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  return `${kind}-${safeNow}-${safeSeed}`;
}

export function evaluateTradeFinishedReaction({
  baseline,
  trade,
  prefs,
  nowMs,
  en,
  seed = 0,
  recentHistory,
  aiQuipPack,
  existingPendingDedupe = null,
}: EvaluateTradeFinishedInput): EvaluateTradeFinishedResult {
  const activePendingDedupe =
    existingPendingDedupe && nowMs <= existingPendingDedupe.expiresAtMs
      ? existingPendingDedupe
      : null;

  if (!prefs.enabled || !trade) {
    return { reaction: null, pendingDedupe: activePendingDedupe };
  }

  let signedDelta = 0;
  if (trade.direction === 'sale') {
    signedDelta = Math.abs(Math.round(trade.platinum));
  } else if (trade.direction === 'purchase') {
    signedDelta = -Math.abs(Math.round(trade.platinum));
  } else {
    signedDelta = Math.round(trade.platinum);
  }

  if (signedDelta === 0) {
    return { reaction: null, pendingDedupe: activePendingDedupe };
  }

  const kind: OrdisReactionKind = signedDelta > 0 ? 'plat_gain' : 'plat_spend';
  const threshold = kind === 'plat_gain' ? prefs.platGainMin : prefs.platSpendMin;
  if (Math.abs(signedDelta) < threshold) {
    return {
      reaction: null,
      pendingDedupe: activePendingDedupe
        ? {
            deltaPlatinum: activePendingDedupe.deltaPlatinum + signedDelta,
            expiresAtMs: nowMs + TRADE_DEDUPE_WINDOW_MS,
          }
        : null,
    };
  }

  const priorDelta = activePendingDedupe ? activePendingDedupe.deltaPlatinum : 0;
  const oldValue =
    baseline?.platinum !== null && baseline?.platinum !== undefined
      ? Math.max(0, baseline.platinum + priorDelta)
      : null;
  const newValue = oldValue !== null ? Math.max(0, oldValue + signedDelta) : null;
  const tier = resolveReactionTier(kind, signedDelta);
  const particleCount = resolveReactionParticleCount(kind, tier);
  const durationMs = resolveReactionDurationMs(kind, tier);
  const quip = pickEconomyReactionQuip(
    kind,
    tier,
    signedDelta,
    en,
    { partner: trade.partner, itemName: trade.itemName },
    seed,
    {
      recentHistory,
      aiQuipPack,
      useAiQuipPack: prefs.useAiQuipPack,
    },
  );

  const reaction: OrdisReactionEvent = {
    id: makeReactionId(kind, nowMs, seed),
    kind,
    tier,
    oldValue,
    newValue,
    delta: signedDelta,
    partner: trade.partner,
    ...(trade.itemName ? { itemName: trade.itemName } : {}),
    particleCount,
    quip,
    durationMs,
    createdAtMs: nowMs,
  };

  const pendingDedupe: PendingTradeDedupeWindow = {
    deltaPlatinum: priorDelta + signedDelta,
    expiresAtMs: nowMs + TRADE_DEDUPE_WINDOW_MS,
  };

  return { reaction, pendingDedupe };
}

function diffBalance(prev: number | null, next: number | null): number | null {
  if (prev === null || next === null) return null;
  return next - prev;
}

export function reconcileEconomySnapshot({
  prevBaseline,
  nextBaseline,
  pendingDedupe,
  activeCombo,
  prefs,
  nowMs,
  en,
  seed = 0,
  recentHistory,
  aiQuipPack,
}: ReconcileEconomySnapshotInput): ReconcileEconomySnapshotResult {
  // Scope-isolated: zero false triggers on initial startup or account switch.
  if (!prevBaseline || prevBaseline.scope !== nextBaseline.scope) {
    return {
      reaction: null,
      nextBaseline,
      pendingDedupe: null,
      nextCombo: null,
    };
  }

  let nextDedupe: PendingTradeDedupeWindow | null =
    pendingDedupe && nowMs <= pendingDedupe.expiresAtMs ? pendingDedupe : null;

  const retainedCombo: ComboTracker | null =
    activeCombo && nowMs >= activeCombo.lastAtMs && nowMs - activeCombo.lastAtMs <= COMBO_WINDOW_MS
      ? activeCombo
      : null;

  const deltaPlat = diffBalance(prevBaseline.platinum, nextBaseline.platinum);
  const deltaEndo = diffBalance(prevBaseline.endo, nextBaseline.endo);
  const deltaVitus = diffBalance(prevBaseline.vitus, nextBaseline.vitus);
  const deltaKuva = diffBalance(prevBaseline.kuva, nextBaseline.kuva);
  const deltaDucats = diffBalance(prevBaseline.ducats, nextBaseline.ducats);
  const deltaAya = diffBalance(prevBaseline.aya, nextBaseline.aya);

  // Anti-double-fire: suppress snapshot platinum reaction when matching a recent trade event.
  let platSuppressed = false;
  if (
    nextDedupe &&
    deltaPlat !== null &&
    deltaPlat !== 0 &&
    Math.abs(deltaPlat - nextDedupe.deltaPlatinum) <= TRADE_DEDUPE_TOLERANCE_PLAT
  ) {
    platSuppressed = true;
    nextDedupe = null;
  }

  if (!prefs.enabled) {
    return {
      reaction: null,
      nextBaseline,
      pendingDedupe: nextDedupe,
      nextCombo: null,
    };
  }

  // Priority order:
  // plat_gain > plat_spend > aya_exchange > kuva_spend > endo_spend > vitus_spend > ducat_spend > vitus_gain > kuva_gain > endo_gain
  let chosenKind: OrdisReactionKind | null = null;
  let oldValue: number | null = null;
  let newValue: number | null = null;
  let delta = 0;

  if (!platSuppressed && deltaPlat !== null && deltaPlat >= prefs.platGainMin) {
    chosenKind = 'plat_gain';
    oldValue = prevBaseline.platinum;
    newValue = nextBaseline.platinum;
    delta = deltaPlat;
  } else if (!platSuppressed && deltaPlat !== null && deltaPlat <= -prefs.platSpendMin) {
    chosenKind = 'plat_spend';
    oldValue = prevBaseline.platinum;
    newValue = nextBaseline.platinum;
    delta = deltaPlat;
  } else if (deltaAya !== null && deltaAya <= -prefs.ayaSpendMin) {
    chosenKind = 'aya_exchange';
    oldValue = prevBaseline.aya;
    newValue = nextBaseline.aya;
    delta = deltaAya;
  } else if (deltaKuva !== null && deltaKuva <= -prefs.kuvaSpendMin) {
    chosenKind = 'kuva_spend';
    oldValue = prevBaseline.kuva;
    newValue = nextBaseline.kuva;
    delta = deltaKuva;
  } else if (deltaEndo !== null && deltaEndo <= -prefs.endoSpendMin) {
    chosenKind = 'endo_spend';
    oldValue = prevBaseline.endo;
    newValue = nextBaseline.endo;
    delta = deltaEndo;
  } else if (deltaVitus !== null && deltaVitus <= -prefs.vitusSpendMin) {
    chosenKind = 'vitus_spend';
    oldValue = prevBaseline.vitus;
    newValue = nextBaseline.vitus;
    delta = deltaVitus;
  } else if (deltaDucats !== null && deltaDucats <= -prefs.ducatSpendMin) {
    chosenKind = 'ducat_spend';
    oldValue = prevBaseline.ducats;
    newValue = nextBaseline.ducats;
    delta = deltaDucats;
  } else if (deltaVitus !== null && deltaVitus >= prefs.vitusGainMin) {
    chosenKind = 'vitus_gain';
    oldValue = prevBaseline.vitus;
    newValue = nextBaseline.vitus;
    delta = deltaVitus;
  } else if (deltaKuva !== null && deltaKuva >= prefs.kuvaGainMin) {
    chosenKind = 'kuva_gain';
    oldValue = prevBaseline.kuva;
    newValue = nextBaseline.kuva;
    delta = deltaKuva;
  } else if (deltaEndo !== null && deltaEndo >= prefs.endoGainMin) {
    chosenKind = 'endo_gain';
    oldValue = prevBaseline.endo;
    newValue = nextBaseline.endo;
    delta = deltaEndo;
  }

  if (!chosenKind) {
    return {
      reaction: null,
      nextBaseline,
      pendingDedupe: nextDedupe,
      nextCombo: retainedCombo,
    };
  }

  let nextCombo: ComboTracker | null = null;
  let comboCount: number | undefined;
  let effectiveOld = oldValue;
  let effectiveNew = newValue;
  let effectiveDelta = delta;

  if (chosenKind === 'kuva_spend' || chosenKind === 'aya_exchange') {
    const spentNow = Math.abs(delta);
    const exchangeUnits = chosenKind === 'aya_exchange' ? Math.max(1, spentNow) : 1;
    const prevBal = oldValue ?? 0;
    const nextBal = newValue ?? 0;
    if (retainedCombo && retainedCombo.kind === chosenKind) {
      nextCombo = {
        kind: chosenKind,
        count: retainedCombo.count + exchangeUnits,
        totalSpent: retainedCombo.totalSpent + spentNow,
        initialBalance: retainedCombo.initialBalance,
        latestBalance: nextBal,
        lastAtMs: nowMs,
      };
    } else {
      nextCombo = {
        kind: chosenKind,
        count: exchangeUnits,
        totalSpent: spentNow,
        initialBalance: prevBal,
        latestBalance: nextBal,
        lastAtMs: nowMs,
      };
    }
    effectiveOld = nextCombo.initialBalance;
    effectiveNew = nextCombo.latestBalance;
    effectiveDelta = -nextCombo.totalSpent;
    if (nextCombo.count >= 2) {
      comboCount = nextCombo.count;
    }
  }

  const tier = resolveReactionTier(chosenKind, effectiveDelta, nextCombo?.count ?? 1);
  const particleCount = resolveReactionParticleCount(chosenKind, tier, nextCombo?.count ?? 1);
  const durationMs = resolveReactionDurationMs(chosenKind, tier);
  const quip = pickEconomyReactionQuip(
    chosenKind,
    tier,
    effectiveDelta,
    en,
    { comboCount: nextCombo?.count },
    seed,
    {
      recentHistory,
      aiQuipPack,
      useAiQuipPack: prefs.useAiQuipPack,
    },
  );

  const reaction: OrdisReactionEvent = {
    id: makeReactionId(chosenKind, nowMs, seed),
    kind: chosenKind,
    tier,
    oldValue: effectiveOld,
    newValue: effectiveNew,
    delta: effectiveDelta,
    comboCount,
    particleCount,
    quip,
    durationMs,
    createdAtMs: nowMs,
  };

  return {
    reaction,
    nextBaseline,
    pendingDedupe: nextDedupe,
    nextCombo,
  };
}

export function createPreviewReaction(
  preset: OrdisPreviewPreset,
  en: boolean,
  nowMs: number,
  seed = 0,
): OrdisReactionEvent {
  switch (preset) {
    case 'plat_gain': {
      const kind: OrdisReactionKind = 'plat_gain';
      const delta = 120;
      const tier = resolveReactionTier(kind, delta);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 1840,
        newValue: 1960,
        delta,
        partner: 'TennoTrader',
        particleCount: resolveReactionParticleCount(kind, tier),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, { partner: 'TennoTrader' }, seed),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'plat_gain_large': {
      const kind: OrdisReactionKind = 'plat_gain';
      const delta = 480;
      const tier = resolveReactionTier(kind, delta);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 2120,
        newValue: 2600,
        delta,
        partner: 'OrokinBroker',
        particleCount: resolveReactionParticleCount(kind, tier),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, { partner: 'OrokinBroker' }, seed),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'plat_spend': {
      const kind: OrdisReactionKind = 'plat_spend';
      const delta = -220;
      const tier = resolveReactionTier(kind, delta);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 1960,
        newValue: 1740,
        delta,
        partner: 'PrimeMerchant',
        particleCount: resolveReactionParticleCount(kind, tier),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, { partner: 'PrimeMerchant' }, seed),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'endo_gain': {
      const kind: OrdisReactionKind = 'endo_gain';
      const delta = 8_400;
      const tier = resolveReactionTier(kind, delta);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 55_730,
        newValue: 64_130,
        delta,
        particleCount: resolveReactionParticleCount(kind, tier),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'endo_spend': {
      const kind: OrdisReactionKind = 'endo_spend';
      const delta = -30_690;
      const tier = resolveReactionTier(kind, delta);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 86_420,
        newValue: 55_730,
        delta,
        particleCount: resolveReactionParticleCount(kind, tier),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'vitus_gain': {
      const kind: OrdisReactionKind = 'vitus_gain';
      const delta = 36;
      const tier = resolveReactionTier(kind, delta);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 142,
        newValue: 178,
        delta,
        particleCount: resolveReactionParticleCount(kind, tier),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'vitus_spend': {
      const kind: OrdisReactionKind = 'vitus_spend';
      const delta = -25;
      const tier = resolveReactionTier(kind, delta);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 178,
        newValue: 153,
        delta,
        particleCount: resolveReactionParticleCount(kind, tier),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'kuva_gain': {
      const kind: OrdisReactionKind = 'kuva_gain';
      const delta = 10_000;
      const tier = resolveReactionTier(kind, delta);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 48_500,
        newValue: 58_500,
        delta,
        particleCount: resolveReactionParticleCount(kind, tier),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'kuva_spend': {
      const kind: OrdisReactionKind = 'kuva_spend';
      const delta = -14_000;
      const comboCount = 4;
      const tier = resolveReactionTier(kind, delta, comboCount);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 62_500,
        newValue: 48_500,
        delta,
        comboCount,
        particleCount: resolveReactionParticleCount(kind, tier, comboCount),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, { comboCount }, seed),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'aya_exchange': {
      const kind: OrdisReactionKind = 'aya_exchange';
      const delta = -8;
      const comboCount = 8;
      const tier = resolveReactionTier(kind, delta, comboCount);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 26,
        newValue: 18,
        delta,
        comboCount,
        particleCount: resolveReactionParticleCount(kind, tier, comboCount),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, { comboCount }, seed),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'ducat_spend': {
      const kind: OrdisReactionKind = 'ducat_spend';
      const delta = -550;
      const tier = resolveReactionTier(kind, delta);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 1680,
        newValue: 1130,
        delta,
        particleCount: resolveReactionParticleCount(kind, tier),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
  }
}
