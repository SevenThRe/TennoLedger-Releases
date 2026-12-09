import {
  parseCompanionAppearance,
  type OrdisAppearance,
} from './companionPetRegistryModel.ts';

export const KUVA_ITEM_ID = '/Lotus/Types/Items/MiscItems/Kuva';
export const AYA_ITEM_ID = '/Lotus/Types/Items/MiscItems/SchismKey';
export const VITUS_ITEM_ID = '/Lotus/Types/Items/MiscItems/Elitium';
export const STEEL_ESSENCE_ITEM_ID = '/Lotus/Types/Items/MiscItems/SteelEssence';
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
  | 'steel_essence_gain'
  | 'aya_gain'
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
  'steel_essence_gain',
  'aya_gain',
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
  | 'steel_essence_gain'
  | 'aya_gain'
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
  steelEssenceGainMin: number;
  ayaGainMin: number;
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
  steelEssenceGainMin: { min: 1, max: 5_000, step: 1 },
  ayaGainMin: { min: 1, max: 500, step: 1 },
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
  steelEssence: number | null;
  kuva: number | null;
  ducats: number | null;
  aya: number | null;
  capturedAtMs: number;
};

export type PendingTradeDedupeWindow = {
  deltaPlatinum: number;
  expiresAtMs: number;
  entries?: number[];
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
  appearance?: OrdisAppearance;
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
  appearance?: OrdisAppearance;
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
  appearance?: OrdisAppearance;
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
    steelEssenceGainMin: 1,
    ayaGainMin: 1,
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
    steelEssenceGainMin: clampInt(
      input.steelEssenceGainMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.steelEssenceGainMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.steelEssenceGainMin.max,
      defaults.steelEssenceGainMin,
    ),
    ayaGainMin: clampInt(
      input.ayaGainMin,
      ORDIS_REACTION_THRESHOLD_BOUNDS.ayaGainMin.min,
      ORDIS_REACTION_THRESHOLD_BOUNDS.ayaGainMin.max,
      defaults.ayaGainMin,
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

function truncatePreservingGlitchBrackets(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const slice = text.slice(0, limit);
  const pairs: ReadonlyArray<readonly [string, string]> = [
    ['[', ']'],
    ['【', '】'],
  ];
  for (const [open, close] of pairs) {
    const lastOpen = slice.lastIndexOf(open);
    const lastClose = slice.lastIndexOf(close);
    if (lastOpen >= 0 && lastOpen > lastClose) {
      const nextClose = text.indexOf(close, lastOpen + 1);
      if (nextClose > lastOpen && nextClose + 1 <= limit + 44) {
        return text.slice(0, nextClose + 1).trim();
      }
      const beforeOpen = text.slice(0, lastOpen).trim();
      if (beforeOpen) return beforeOpen;
    }
  }
  return slice.trim();
}

export function sanitizeOrdisQuipLine(raw: string, maxLength?: number): string {
  const cleaned = stripControlChars(raw);
  if (!cleaned) return '';
  const hasCjk = /[\u4e00-\u9fff]/.test(cleaned);
  const limit =
    typeof maxLength === 'number' && Number.isFinite(maxLength) && maxLength > 0
      ? Math.round(maxLength)
      : hasCjk
        ? MAX_AI_QUIP_LINE_LENGTH
        : 160;
  return truncatePreservingGlitchBrackets(cleaned, limit);
}

export function splitOrdisGlitchLine(raw: string, maxLength?: number): OrdisReactionQuip {
  const cleaned = sanitizeOrdisQuipLine(raw, maxLength);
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
      const clean = sanitizeOrdisQuipLine(
        entry,
        rawLang === 'zh' ? MAX_AI_QUIP_LINE_LENGTH : 160,
      );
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
    steelEssence: readCountItem(STEEL_ESSENCE_ITEM_ID),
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
    case 'steel_essence_gain':
      if (amount >= 20) return 'large';
      if (amount >= 5) return 'medium';
      return 'small';
    case 'aya_gain':
      if (amount >= 5) return 'large';
      if (amount >= 2) return 'medium';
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
    case 'steel_essence_gain':
    case 'aya_gain':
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
  if (kind === 'steel_essence_gain' || kind === 'aya_gain') {
    return tier === 'large' ? 5600 : tier === 'medium' ? 5100 : 4700;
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
  steel_essence_gain: {
    small: [
      { template: '追随者又白跑一趟送快递，钢铁精华替您收妥了。' },
      { template: '泰辛那张冷脸难得松动了一下，继续攒着换硬货吧。' },
      { template: '钢铁精华落袋，泰辛柜台那边又有盼头了。' },
      { template: '侍僧刚落地就成盒子了吧？这几枚精华拿得真顺手。' },
      { template: '替您码进金库了，攒够了换赤毒还是换暗影福马？' },
    ],
    medium: [
      { template: '这趟钢铁之路没白跑，+{delta} 枚精华够泰辛高看您一眼了。' },
      { template: '追随者排着队给您爆金币，货舱里的钢铁味越来越浓了。' },
      { template: '进账挺厚实，但我赌您转头就会全去泰辛那儿换赤毒。' },
      { template: '钢铁入侵和侍僧双丰收，这成色看着就解气。' },
      { template: '中继站武形秘仪柜台已经在等您去扫货了，指挥官。' },
    ],
    large: [
      { template: '一口气薅回 +{delta} 枚——【把泰辛的库存全搬空！】——咳，战果惊人。' },
      { template: '追随者怕是要集体写信投诉您了，这波精华攒得真狠。' },
      { template: '这么多钢铁精华进舱——【赤毒拉满今晚洗个痛快！】——您悠着点花。' },
      { template: '钢铁高波硬熬下来就是不一样，泰辛见了都得给您抱拳。' },
      { template: '金库分量猛涨一截，下周泰辛刷什么好东西都买得起了。' },
    ],
  },
  aya_gain: {
    small: [
      { template: '虚空赏金没白跑，新鲜阿耶已经替您封存进舱了。' },
      { template: '又捞到阿耶了，攒着去玛鲁市集找瓦奇娅换金件吧。' },
      { template: '奥罗金记忆等离子入库，留着换当期好遗物吧。' },
      { template: '好歹没给您塞一堆星币安慰奖，阿耶替您收妥了。' },
      { template: '阿耶喜加一，瓦奇娅隔着半张星图都闻着味儿了。' },
    ],
    medium: [
      { template: '这趟连出 +{delta} 枚阿耶，赏金池今天总算没跟您作对。' },
      { template: '手气挺顺啊指挥官，瓦奇娅的重生柜台快坐不住了。' },
      { template: '阿耶储备涨得漂亮，挑当期最值钱的遗物下手吧。' },
      { template: '蓝色等离子亮得晃眼，这几把任务跑得真值。' },
      { template: '连捞好几枚阿耶，今晚光辉队门票算是有着落了。' },
    ],
    large: [
      { template: '一口气进账 +{delta} 枚阿耶——【把瓦奇娅的货架搬空！】——手气爆棚啊！' },
      { template: '虚空今天是给您开后门了吗？阿耶掉得跟不要钱似的。' },
      { template: '攒下这么厚一沓阿耶——【全换光辉赌金件！】——先算清收益再换。' },
      { template: '玛鲁市集那边已经在替您擦亮重生遗物展柜了。' },
      { template: '大丰收！这批阿耶够您挑着当期尖货慢慢换了。' },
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
  steel_essence_gain: {
    small: [
      { template: 'Another Acolyte folded like paper—Steel Essence stowed.' },
      { template: 'Teshin almost gave an approving nod. Keep stacking them.' },
      { template: 'Fresh Steel Essence in the vault. Saving for Kuva or Umbra Forma?' },
      { template: 'Special delivery from the Acolytes, neatly tallied aboard.' },
      { template: 'Steel Path honors climbing—every drop counts at Teshin’s desk.' },
    ],
    medium: [
      { template: 'Solid +{delta} Steel Essence haul. Even Teshin looks mildly impressed.' },
      { template: 'Acolytes kept lining up to drop loot for you today, Operator.' },
      { template: 'Nice stack—ten credits says you blow it all on Teshin’s Kuva.' },
      { template: 'Incursions and Acolytes paying off; the vault feels heavier.' },
      { template: 'Teshin’s Relay counter is practically calling your name now.' },
    ],
    large: [
      { template: '+{delta} Steel Essence in one run—[RAID TESHIN’S ENTIRE STASH!]—splendid endurance.' },
      { template: 'The Acolytes are filing a restraining order after a beating like that.' },
      { template: 'Vault brimming with Essence—[BUY ALL THE KUVA!]—spend it wisely, Operator.' },
      { template: 'Grueling Steel Path waves, handsome payout. Even Teshin respects that.' },
      { template: 'With a stockpile that thick, Teshin’s weekly rotation does not stand a chance.' },
    ],
  },
  aya_gain: {
    small: [
      { template: 'Fresh Aya sealed in containment—thankfully not another Credit cache.' },
      { template: 'Another drop of Orokin memory plasma tucked safely aboard.' },
      { template: 'Aya in the hold. Varzia can probably smell it from Maroo’s Bazaar.' },
      { template: 'Bounty RNG actually behaved for once—Aya stowed cleanly.' },
      { template: 'Saved for Prime Resurgence; pick a Relic rotation worth cracking.' },
    ],
    medium: [
      { template: '+{delta} Aya in one stretch—bounty drop tables finally showed mercy.' },
      { template: 'Sharp luck today, Operator. Varzia’s counter awaits your visit.' },
      { template: 'Aya reserve climbing nicely—save them for high-value Resurgence Relics.' },
      { template: 'Radiant blue plasma stacked up; those runs paid off handsomely.' },
      { template: 'Several Aya banked—your next Radshare squad is looking bright.' },
    ],
    large: [
      { template: '+{delta} Aya in one haul—[CLEAN OUT VARZIA’S SHELVES!]—what a streak!' },
      { template: 'Did the Void leave the vault door unlocked for you today, Operator?' },
      { template: 'Aya piling high—[ALL-IN ON RADIANT RELICS!]—check Relic math first.' },
      { template: 'Varzia is already polishing her display case at Maroo’s Bazaar.' },
      { template: 'Rich Aya harvest! Plenty of room to cherry-pick top Resurgence Prime sets.' },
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

const DAKLO_QUIPS_ZH: Record<OrdisReactionKind, Record<OrdisReactionTier, readonly QuipSpec[]>> = {
  plat_gain: {
    small: [
      { template: '{item} 已妥善出让并录得 +{delta}p，陶隆馆藏账册愈发清爽。', requiresItem: true },
      { template: '与 {partner} 交割 {item} 进账 +{delta}p，这笔往来合乎章法。', requiresItem: true, requiresPartner: true },
      { template: '已收妥 {partner} 结算的 +{delta}p，积少成多，甚好。', requiresPartner: true },
      { template: '白金小有入账，本馆长已按时序记入陶隆账册。' },
      { template: '点滴结余皆成底蕴，腾诺切记慎用此款。' },
    ],
    medium: [
      { template: '{item} 售得 +{delta}p，定价公允，颇具陶隆议价风范。', requiresItem: true },
      { template: '与 {partner} 结清 {item} 得 +{delta}p，账目清朗可喜。', requiresItem: true, requiresPartner: true },
      { template: '自 {partner} 处收回 +{delta}p，本馆长已将此单归入优等卷宗。', requiresPartner: true },
      { template: '白金进账沉稳厚实，金库台账观之令人舒心。' },
      { template: '此番营收颇为体面，远胜集市上的喧嚣叫卖。' },
    ],
    large: [
      { template: '{item} 竟录得 +{delta}p 重金！本馆长须以朱笔载入典籍。', requiresItem: true },
      { template: '与 {partner} 达成 {item} +{delta}p 大宗交割，足见腾诺眼光独到。', requiresItem: true, requiresPartner: true },
      { template: '从 {partner} 处进账 +{delta}p，赤金目镜读数已达优等峰值。', requiresPartner: true },
      { template: '单笔进账 +{delta}p，陶隆学院金库序录今日熠熠生辉。' },
      { template: '如此丰厚的白金入库，值得展开双翼以示嘉许。' },
    ],
  },
  plat_spend: {
    small: [
      { template: '支出 {delta}p 购入 {item}，既已入藏，便当物尽其用。', requiresItem: true },
      { template: '向 {partner} 支付 {delta}p 换取 {item}，估值尚在合理区间。', requiresItem: true, requiresPartner: true },
      { template: '已向 {partner} 划付 {delta}p，支出凭证归档完毕。', requiresPartner: true },
      { template: '小额白金出账已记妥，量入为出方为长久之道。' },
      { template: '此笔开销尚算克制，本馆长暂不予批注劝诫。' },
    ],
    medium: [
      { template: '斥资 {delta}p 收入 {item}，望其能在实战中不负此价。', requiresItem: true },
      { template: '以 {delta}p 自 {partner} 购得 {item}，已登入军械编目。', requiresItem: true, requiresPartner: true },
      { template: '划予 {partner} {delta}p，陶隆账簿已为你核减余额。', requiresPartner: true },
      { template: '金库略有缩减，愿这笔购置确实补齐了你的战备短板。' },
      { template: '开销已录，下一轮星图周期不妨清点余件以补仓廪。' },
    ],
    large: [
      { template: '重金 {delta}p 购得 {item}，此等决断必有深意，已记入重目。', requiresItem: true },
      { template: '向 {partner} 拨付 {delta}p 换取 {item}，本馆长已加注双印核验。', requiresItem: true, requiresPartner: true },
      { template: '单笔支出 {delta}p 予 {partner}，腾诺请留意后续储备盈余。', requiresPartner: true },
      { template: '白金巨额出账 -{delta}p，赤金目镜提示你及时盘点可售遗物。' },
      { template: '豪掷重金亦需章法，本馆长已替你备好回补清单。' },
    ],
  },
  endo_gain: {
    small: [
      { template: '内融核心小幅增长，已归入强化储备册。' },
      { template: '细流汇海，距下一张满阶模组又近一步。' },
    ],
    medium: [
      { template: '进账 +{delta} 内融核心，这批塑像与战利品颇具分量。' },
      { template: '模组强化储备充实不少，可择要提升核心战力。' },
    ],
    large: [
      { template: '大批内融核心入库，足以支撑数张高阶模组圆满晋升。' },
      { template: '熔炉读数跃升，腾诺此番积蓄堪称陶隆典范。' },
    ],
  },
  endo_spend: {
    small: [
      { template: '模组微调完毕，克制而精准的投入。' },
      { template: '小阶融合已登记，记得复核战甲容量余量。' },
    ],
    medium: [
      { template: '高阶模组精炼完成，配装纸面与实战俱见长进。' },
      { template: '这笔内融花在刀刃上，合乎学院战备准则。' },
    ],
    large: [
      { template: '十阶满级模组落成，此等重器当配严密战术。' },
      { template: '巨量内融倾注完毕，星币与容量请一并复核。' },
    ],
  },
  vitus_gain: {
    small: [
      { template: '生息精华已入账，严守零失误戒律值得嘉许。' },
      { template: '仲裁无人机清剿妥当，精华封存完毕。' },
    ],
    medium: [
      { template: '此局仲裁节奏稳健，生息储备显著增长。' },
      { template: '均衡仲裁者虽向来苛刻，对你这番战果亦无从挑剔。' },
    ],
    large: [
      { template: '单局斩获丰厚生息精华，足可载入学院持久战典籍。' },
      { template: '高波次坚韧不拔，镀层模组与赤毒皆可从容择取。' },
    ],
  },
  vitus_spend: {
    small: [
      { template: '生息精华已兑得实器，切莫置之高阁。' },
      { template: '仲裁荣誉兑换已录册，按需装配即可。' },
    ],
    medium: [
      { template: '此批仲裁换领成色极佳，实战增益立竿见影。' },
      { template: '生息兑换井然有序，军械编目已同步更新。' },
    ],
    large: [
      { template: '大宗仲裁物资归仓，陶隆后勤录已为你腾出专柜。' },
      { template: '挥洒生息如流水，下轮仲裁排期已提前为你标红。' },
    ],
  },
  steel_essence_gain: {
    small: [
      { template: '侍僧已伏，钢铁精华已按序封存进库。' },
      { template: '泰辛阁下的试炼添了一笔稳健收获。' },
    ],
    medium: [
      { template: '斩获 +{delta} 枚钢铁精华，泰辛想必会颔首致意。' },
      { template: '钢铁之路收成可观，周常轮换物资尽在掌握。' },
    ],
    large: [
      { template: '单趟收得 +{delta} 枚钢铁精华，足显腾诺久战之功。' },
      { template: '钢铁荣誉满载而归，赤毒与暗影福马皆可从容规划。' },
    ],
  },
  aya_gain: {
    small: [
      { template: '奥罗金记忆等离子已封存，瓦奇娅处又多一分筹码。' },
      { template: '虚空赏金录得阿耶，已编入重生档案。' },
    ],
    medium: [
      { template: '连获 +{delta} 枚阿耶，今日赏金序列颇为眷顾腾诺。' },
      { template: '阿耶储备稳步上扬，可静候高价值重生轮换。' },
    ],
    large: [
      { template: '一口气入库 +{delta} 枚阿耶，足以筹备整套光辉遗物。' },
      { template: '记忆等离子充盈如潮，建议先核对市价再赴市集兑换。' },
    ],
  },
  kuva_gain: {
    small: [
      { template: '赤毒已密封入罐，谨防重铸裂罅时失了分寸。' },
      { template: '猩红储备小有进益，已记入消耗台账。' },
    ],
    medium: [
      { template: '赤毒储罐渐满，洗炼词条前宜先定止损界限。' },
      { template: '这批赤毒成色纯正，可供数轮从容推演。' },
    ],
    large: [
      { template: '赤毒储备充沛盈仓，愿概率之秤今日向腾诺倾斜。' },
      { template: '如此巨量赤毒归舰，足以从容打磨珍藏裂罅。' },
    ],
  },
  kuva_spend: {
    small: [
      { template: '一轮裂罅重铸已毕，且看词条是否合乎预期。' },
      { template: '赤毒小试锋芒，冷静取舍方为上策。' },
    ],
    medium: [
      { template: '已连续重铸 ×{combo} 轮，腾诺切记保持学院般的定力。', requiresCombo: true },
      { template: '猩红概率连番推演，本馆长正逐项记录词条起伏。' },
    ],
    large: [
      { template: '连洗 ×{combo} 轮耗去 {delta} 赤毒，请深吸一口气审慎抉择。', requiresCombo: true },
      { template: '巨量赤毒投入重铸，若词条仍未遂意，不妨暂歇片刻。' },
    ],
  },
  ducat_spend: {
    small: [
      { template: '巴罗此番藏品尚可入目，支出已记入中继站账目。' },
      { template: '杜卡德兑换完毕，虚空商人的账本我已替你核验无误。' },
    ],
    medium: [
      { template: 'Prisma 与 Prime 典藏归舱，虽价码不菲，成色尚佳。' },
      { template: '虚空商旅交易结清，余下散件清单已同步更新。' },
    ],
    large: [
      { template: '大宗杜卡德采买落定，巴罗的礼节性鞠躬今日格外殷勤。' },
      { template: '整批珍品悉数入藏，陶隆典籍为你留好了陈列卷目。' },
    ],
  },
  aya_exchange: {
    small: [
      { template: '阿耶已化作重生遗物，入裂隙前务请精炼光辉。' },
      { template: '瓦奇娅交割完毕，祝你开封顺利。' },
    ],
    medium: [
      { template: '已连换 ×{combo} 批重生遗物，建议组齐光辉小队再行启封。', requiresCombo: true },
      { template: '遗物架逐层填满，按稀有度规划开启次序最为妥当。' },
    ],
    large: [
      { template: '连换 ×{combo} 批投入 {delta} 枚阿耶，愿今夜金光频现。', requiresCombo: true },
      { template: '大规模重生遗物已归仓，本馆长已备好掉落记录卷宗。' },
    ],
  },
};

const DAKLO_QUIPS_EN: Record<OrdisReactionKind, Record<OrdisReactionTier, readonly QuipSpec[]>> = {
  plat_gain: {
    small: [
      { template: '{item} transferred for +{delta}p; the Tauron ledger stays tidy.', requiresItem: true },
      { template: 'Settled {item} with {partner} for +{delta}p. Measured trade.', requiresItem: true, requiresPartner: true },
      { template: 'Recorded +{delta}p from {partner} in the archive.', requiresPartner: true },
      { template: 'A modest Platinum credit, entered cleanly in the Tauron books.' },
      { template: 'Steady gains build enduring vaults, Tenno.' },
    ],
    medium: [
      { template: '{item} fetched +{delta}p—a dignified valuation, Tenno.', requiresItem: true },
      { template: 'Closed {item} with {partner} for +{delta}p. Exemplary terms.', requiresItem: true, requiresPartner: true },
      { template: 'Collected +{delta}p from {partner}; filed under merit.', requiresPartner: true },
      { template: 'A composed Platinum surplus—most agreeable on the ledger.' },
      { template: 'Sound margins without the usual Bazaar clamor.' },
    ],
    large: [
      { template: '{item} commanded +{delta}p! Worthy of crimson ink in the stacks.', requiresItem: true },
      { template: 'Major {item} settlement with {partner} for +{delta}p. Well judged.', requiresItem: true, requiresPartner: true },
      { template: '+{delta}p secured from {partner}; vault reserves stand proud.', requiresPartner: true },
      { template: 'Single +{delta}p deposit—Tauron ledgers shine tonight, Tenno.' },
      { template: 'An exceptional windfall; plumage settled in quiet approval.' },
    ],
  },
  plat_spend: {
    small: [
      { template: '{delta}p allocated to {item}; see that it earns its slot.', requiresItem: true },
      { template: 'Paid {partner} {delta}p for {item}; fair archival value.', requiresItem: true, requiresPartner: true },
      { template: 'Disbursed {delta}p to {partner}; receipt duly cataloged.', requiresPartner: true },
      { template: 'A measured expenditure, logged without admonition.' },
      { template: 'Modest Platinum outlay—prudence remains intact.' },
    ],
    medium: [
      { template: 'Invested {delta}p in {item}; may it serve your arsenal well.', requiresItem: true },
      { template: 'Acquired {item} from {partner} for {delta}p; indexed cleanly.', requiresItem: true, requiresPartner: true },
      { template: 'Remitted {delta}p to {partner}; balance adjusted accordingly.', requiresPartner: true },
      { template: 'The treasury lightens—trusting this sharpens your readiness.' },
      { template: 'Expenditure filed; consider liquidating spares next cycle.' },
    ],
    large: [
      { template: '{delta}p committed to {item}—a decisive acquisition, Tenno.', requiresItem: true },
      { template: 'Wired {partner} {delta}p for {item}; double-stamped in archive.', requiresItem: true, requiresPartner: true },
      { template: '{delta}p remitted to {partner}; mind your remaining reserve.', requiresPartner: true },
      { template: 'A steep -{delta}p outlay; review spare Relics for replenishment.' },
      { template: 'Bold spending calls for disciplined recovery, Tenno.' },
    ],
  },
  endo_gain: {
    small: [
      { template: 'Endo reserve ticked upward; logged in enhancement records.' },
      { template: 'Steady progress toward your next rank-10 refinement.' },
    ],
    medium: [
      { template: '+{delta} Endo secured; a respectable addition to the bench.' },
      { template: 'Fusion reserves strengthened—select your next upgrade wisely.' },
    ],
    large: [
      { template: 'Substantial Endo cataloged; rank-10 Mods await your hand.' },
      { template: 'An exemplary Endo harvest, worthy of Tauron discipline.' },
    ],
  },
  endo_spend: {
    small: [
      { template: 'A disciplined Mod refinement; verify capacity alignment.' },
      { template: 'Incremental fusion complete—measured and orderly.' },
    ],
    medium: [
      { template: 'High-rank fusion concluded; field efficacy visibly raised.' },
      { template: 'Endo invested with precision rather than haste.' },
    ],
    large: [
      { template: 'Rank-10 pinnacle achieved; pair such power with sharp tactics.' },
      { template: 'Major Endo commitment complete—audit your Credits as well.' },
    ],
  },
  vitus_gain: {
    small: [
      { template: 'Vitus Essence archived; disciplined survival noted, Tenno.' },
      { template: 'Arbitration drones cleared with proper composure.' },
    ],
    medium: [
      { template: 'Poised Arbitration run; Vitus stock climbs steadily.' },
      { template: 'Even the stern Arbiters could scarce fault that discipline.' },
    ],
    large: [
      { template: 'An endurance triumph—Vitus reserves fit for the high stacks.' },
      { template: 'Commanding wave control; Galvanized honors lie well within reach.' },
    ],
  },
  vitus_spend: {
    small: [
      { template: 'Arbitration honors redeemed; put them to swift field use.' },
      { template: 'Vitus exchange entered cleanly in your arsenal ledger.' },
    ],
    medium: [
      { template: 'Fine honors procurement—tangible combat dividends ahead.' },
      { template: 'Vitus allocation complete; inventory index synchronized.' },
    ],
    large: [
      { template: 'A grand Arbitration acquisition; dedicated shelf space prepared.' },
      { template: 'Major Vitus redemption logged—next rotation marked for restock.' },
    ],
  },
  steel_essence_gain: {
    small: [
      { template: 'Acolyte dispatched; Steel Essence sealed in the vault.' },
      { template: 'Another disciplined mark along Teshin’s path, Tenno.' },
    ],
    medium: [
      { template: '+{delta} Steel Essence tallied—Teshin would offer a rare nod.' },
      { template: 'Steel Path honors climbing smoothly for weekly offerings.' },
    ],
    large: [
      { template: '+{delta} Steel Essence in one sweep—admirable martial poise.' },
      { template: 'Rich Steel Path harvest; Kuva and Umbra plans stand secure.' },
    ],
  },
  aya_gain: {
    small: [
      { template: 'Orokin memory plasma sealed; Varzia’s ledger awaits.' },
      { template: 'Fresh Aya archived cleanly for Prime Resurgence.' },
    ],
    medium: [
      { template: '+{delta} Aya acquired—the bounty tables proved courteous today.' },
      { template: 'Aya holdings rise; select high-value Resurgence rotations.' },
    ],
    large: [
      { template: '+{delta} Aya gathered in one stroke—abundant Radiant potential.' },
      { template: 'Generous Aya yield; verify Relic value before redeeming.' },
    ],
  },
  kuva_gain: {
    small: [
      { template: 'Kuva sealed in containment; exercise restraint at the bench.' },
      { template: 'Crimson reserves nudged upward—recorded without fuss.' },
    ],
    medium: [
      { template: 'Healthy Kuva reserve; set a clear cycle limit before rolling.' },
      { template: 'Ample crimson stock for composed Riven evaluation.' },
    ],
    large: [
      { template: 'Kuva vessels brimming; may probability favor patience, Tenno.' },
      { template: 'An ample crimson store—roll with deliberation, not impulse.' },
    ],
  },
  kuva_spend: {
    small: [
      { template: 'Single Riven cycle recorded; assess the new terms calmly.' },
      { template: 'Measured Kuva trial complete; weigh the outcome soberly.' },
    ],
    medium: [
      { template: 'Cycle streak ×{combo}—retain Tauron composure at the console.', requiresCombo: true },
      { template: 'Repeated crimson cycling noted; logging variance carefully.' },
    ],
    large: [
      { template: '×{combo} streak ({delta} Kuva)—pause and breathe before the next.', requiresCombo: true },
      { template: 'Substantial Kuva expended; stepping back often restores luck.' },
    ],
  },
  ducat_spend: {
    small: [
      { template: 'Baro’s offering passes archival scrutiny; Ducats logged.' },
      { template: 'Void Trader exchange verified and filed cleanly.' },
    ],
    medium: [
      { template: 'Prisma and Primed acquisitions cataloged; steep, yet sound.' },
      { template: 'Relay trade settled—spare Prime index updated accordingly.' },
    ],
    large: [
      { template: 'Extensive Ducat procurement; Baro bows lower than customary.' },
      { template: 'Rare Void holdings secured and assigned to the main archive.' },
    ],
  },
  aya_exchange: {
    small: [
      { template: 'Aya converted to Relics—refine to Radiant before deployment.' },
      { template: 'Varzia’s exchange complete; may gold drops reward preparation.' },
    ],
    medium: [
      { template: '×{combo} batches exchanged—coordinate a full Radiant squad.', requiresCombo: true },
      { template: 'Resurgence Relics stacked cleanly; plan fissures methodically.' },
    ],
    large: [
      { template: '×{combo} waves ({delta} Aya) committed—may gold honor the ledger.', requiresCombo: true },
      { template: 'Major Relic procurement archived; drop log ready for entry.' },
    ],
  },
};

const CEPHALON_QUIPS_ZH: Record<OrdisReactionKind, Record<OrdisReactionTier, readonly QuipSpec[]>> = {
  plat_gain: {
    small: [
      { template: '全息账簿回报：{item} 成交 +{delta}p，轨道舱货位释放。', requiresItem: true },
      { template: '与 {partner} 完成 {item} 交割，净增 +{delta}p，校验通过。', requiresItem: true, requiresPartner: true },
      { template: '接收来自 {partner} 的 +{delta}p，轨道金库读数上浮。', requiresPartner: true },
      { template: '白金信号已入账，几何核心蓝光稳定闪烁中。' },
      { template: '轨道舱资金流转正常，指挥官的商业效率令人欣慰。' },
    ],
    medium: [
      { template: '{item} 结算 +{delta}p！舰载收益曲线呈现标准上升弧度。', requiresItem: true },
      { template: '与 {partner} 结清 {item} 录得 +{delta}p，全息核算零误差。', requiresItem: true, requiresPartner: true },
      { template: '已入账 {partner} 支付的 +{delta}p，轨道舱维保预算充裕。', requiresPartner: true },
      { template: '全息金库核心共振良好——【继续收割整片交易频道！】——盈利稳健。' },
      { template: '这笔白金入账让轨道舱的能源效率都提升了 0.4%，指挥官！' },
    ],
    large: [
      { template: '{item} 拍出 +{delta}p！全息矩阵即将——【买断整条航道！】——过载欢呼！', requiresItem: true },
      { template: '与 {partner} 达成 {item} +{delta}p 巨额单，舰载账簿全线亮蓝！', requiresItem: true, requiresPartner: true },
      { template: '来自 {partner} 的 +{delta}p 已入库——【财富溢出金库！】——数据已加密。', requiresPartner: true },
      { template: '单笔 +{delta}p 冲击金库传感器——【我们发财了！】——非常体面的营收，指挥官。' },
      { template: '几何核心全功率校准中，这笔 +{delta}p 让全舰灯光都亮了一档！' },
    ],
  },
  plat_spend: {
    small: [
      { template: '全息采购回报：支出 {delta}p 购入 {item}，已编入军械库。', requiresItem: true },
      { template: '向 {partner} 划转 {delta}p 购得 {item}，传输校验完成。', requiresItem: true, requiresPartner: true },
      { template: '已向 {partner} 结算 {delta}p，轨道舱余额同步刷新。', requiresPartner: true },
      { template: '小额白金出账已记录，全息核心未检测到预算异常。' },
      { template: '指挥官的采购指令已归档，请善用新装备。' },
    ],
    medium: [
      { template: '投入 {delta}p 购入 {item}，军械库战力指数预期上扬。', requiresItem: true },
      { template: '向 {partner} 支付 {delta}p 收下 {item}，全息检验合格。', requiresItem: true, requiresPartner: true },
      { template: '划付 {partner} {delta}p，轨道金库水位轻微回落。', requiresPartner: true },
      { template: '白金外流曲线陡峭——但我始终无条件信任指挥官的眼光。' },
      { template: '账目已扣减，全息建议：稍后可上架几件富余 Prime 部件回血。' },
    ],
    large: [
      { template: '支出 {delta}p 购入 {item}！核心波动——【快卖蓝图补窟窿！】——已更新账目。', requiresItem: true },
      { template: '向 {partner} 划拨 {delta}p 取得 {item}，全息军械库优先级拉满！', requiresItem: true, requiresPartner: true },
      { template: '单笔 -{delta}p 汇予 {partner}——【我的白金读数在尖叫！】——交易已确认。', requiresPartner: true },
      { template: '检测到 -{delta}p 大额流出——【警报！立刻开遗物回血！】——咳，祝配装愉快。' },
      { template: '几何核心短暂闪烁红光，指挥官这一单真是气吞星图。' },
    ],
  },
  endo_gain: {
    small: [
      { template: '内融核心增量已同步至模组矩阵，储备稳步累积。' },
      { template: '全息传感器确认内融入库，继续充能吧指挥官。' },
    ],
    medium: [
      { template: '接收 +{delta} 内融核心，模组工作台谐振度上升！' },
      { template: '这批内融足够为关键配装注入可观火力，指挥官。' },
    ],
    large: [
      { template: '内融读数飙升——【把所有十级卡一次拉满！】——能量储备极度充裕！' },
      { template: '全息熔炉监测到巨量内融涌入，请指挥官尽情升级。' },
    ],
  },
  endo_spend: {
    small: [
      { template: '模组阶数微升，全息配装模型已重新校准。' },
      { template: '小规模内融融合完成，一切参数运行平稳。' },
    ],
    medium: [
      { template: '高阶模组融合完毕，战术输出预测显著增强！' },
      { template: '轨道舱模组台散热正常，新配装已准备就绪。' },
    ],
    large: [
      { template: '满级十阶模组上线——【把敌军拆成基本粒子！】——火力指标超凡！' },
      { template: '巨量内融融合成功，全息核心为您的杀伤力致敬。' },
    ],
  },
  vitus_gain: {
    small: [
      { template: '生息精华已入舰载金库，仲裁遥测全程无异常。' },
      { template: '护盾无人机清除记录归档，精华已妥善收容。' },
    ],
    medium: [
      { template: '仲裁波次表现优异，生息精华读数稳步攀升。' },
      { template: '均衡仲裁者数据通道反馈良好，可供兑换镀层模组。' },
    ],
    large: [
      { template: '海量生息精华入舱——【把仲裁商店全部扫光！】——卓越的持久战绩！' },
      { template: '全息记录刷新，指挥官的仲裁续航能力堪称典范。' },
    ],
  },
  vitus_spend: {
    small: [
      { template: '中继站仲裁兑换完成，新装备已载入舰船清单。' },
      { template: '生息出账核对完毕，建议立即装备测试。' },
    ],
    medium: [
      { template: '镀层与荣誉物资已入库，军械库战力评估上调。' },
      { template: '生息精华高效转化完成，数据同步正常。' },
    ],
    large: [
      { template: '大额生息兑换完成——【把整排展柜打包！】——货舱已扩容收纳。' },
      { template: '仲裁采购大满贯，全息账簿已为您重新核算余量。' },
    ],
  },
  steel_essence_gain: {
    small: [
      { template: '钢铁精华信号入库，追随者已被彻底清除。' },
      { template: '泰辛荣誉账目更新，钢铁储备稳步增长。' },
    ],
    medium: [
      { template: '采集 +{delta} 枚钢铁精华，钢铁之路效率指标优异！' },
      { template: '侍僧掉落悉数收容，泰辛柜台随时可兑。' },
    ],
    large: [
      { template: '单次进账 +{delta} 枚钢铁精华——【清空泰辛的赤毒库存！】——战果辉煌！' },
      { template: '全息核心高能共振，您的钢铁之路统治力毋庸置疑。' },
    ],
  },
  aya_gain: {
    small: [
      { template: '阿耶记忆等离子收容完毕，能量光谱纯净。' },
      { template: '虚空赏金录得阿耶，已同步至重生规划队列。' },
    ],
    medium: [
      { template: '连收 +{delta} 枚阿耶，赏金掉落曲线今日格外友善！' },
      { template: '蓝色等离子读数抬升，瓦奇娅处可随时换取遗物。' },
    ],
    large: [
      { template: '一次性录得 +{delta} 枚阿耶——【全换光辉赌金件！】——手气极佳！' },
      { template: '全息储舱蓝光满溢，这波阿耶收获堪称完美。' },
    ],
  },
  kuva_gain: {
    small: [
      { template: '赤毒收容罐密封良好，军械库裂罅模块待命中。' },
      { template: '猩红能源增量入账，轨道舱过滤系统运行正常。' },
    ],
    medium: [
      { template: '赤毒储备大幅回升，足以支撑多轮裂罅洗炼演算。' },
      { template: '储罐压力稳定，指挥官随时可以重启紫卡概率实验。' },
    ],
    large: [
      { template: '赤毒储罐逼近上限——【今晚必须洗出双爆多重！】——咳，请理性循环。' },
      { template: '全舰猩红能源满载，裂罅词条矩阵随时响应您的指令。' },
    ],
  },
  kuva_spend: {
    small: [
      { template: '赤毒循环一次完成，全息概率核心正在评估新词条。' },
      { template: '裂罅参数已重写，请指挥官比对属性优劣。' },
    ],
    medium: [
      { template: '连续洗炼 ×{combo} 轮，裂罅矩阵温度小幅上升！', requiresCombo: true },
      { template: '猩红能量持续注入，希望理想词条就在下一帧显现。' },
    ],
    large: [
      { template: '连洗 ×{combo} 消耗 {delta} 赤毒——【虚空快吐出极品词条！】——保持冷静！', requiresCombo: true },
      { template: '高强度赤毒消耗警报——【再歪变焦我就重启算法！】——祝您下轮出神卡。' },
    ],
  },
  ducat_spend: {
    small: [
      { template: '虚空商人交易同步完成，杜卡德余额校验无误。' },
      { template: '巴罗藏品入舱，全息扫描确认镀层完好。' },
    ],
    medium: [
      { template: '中继站大宗兑换完毕，巴罗的虚空账单已归档。' },
      { template: 'Prisma 涂装反光指数达标，军械库随时可用。' },
    ],
    large: [
      { template: '杜卡德海量流出——【把巴罗的飞船也扣下来！】——收藏度大幅跃升！' },
      { template: '虚空珍品满载入库，轨道舱展示模块已同步刷新。' },
    ],
  },
  aya_exchange: {
    small: [
      { template: '阿耶兑换重生遗物完成，建议精炼至光辉后再启封。' },
      { template: '全息遗物索引已刷新，祝指挥官裂缝好运。' },
    ],
    medium: [
      { template: '连续兑换 ×{combo} 批遗物，遗物库容量监控正常。', requiresCombo: true },
      { template: '重生遗物批量到位，建议匹配四人光辉小队提升金率。' },
    ],
    large: [
      { template: '连换 ×{combo} 批投入 {delta} 枚阿耶——【敢全出铜件就超载裂隙！】——祝出金！', requiresCombo: true },
      { template: '全息遗物舱满编就绪，愿今夜虚空裂缝金光不断。' },
    ],
  },
};

const CEPHALON_QUIPS_EN: Record<OrdisReactionKind, Record<OrdisReactionTier, readonly QuipSpec[]>> = {
  plat_gain: {
    small: [
      { template: 'Hologram ledger: {item} cleared for +{delta}p; bay space freed.', requiresItem: true },
      { template: 'Verified {item} transfer to {partner}: +{delta}p logged.', requiresItem: true, requiresPartner: true },
      { template: 'Credited +{delta}p from {partner} to Orbiter reserves.', requiresPartner: true },
      { template: 'Platinum deposit verified; geometric core humming cleanly.' },
      { template: 'Orbiter revenue stream nominal, Operator.' },
    ],
    medium: [
      { template: '{item} netted +{delta}p! Telemetry plots a crisp upward curve.', requiresItem: true },
      { template: 'Closed {item} with {partner} for +{delta}p—zero ledger drift.', requiresItem: true, requiresPartner: true },
      { template: 'Received +{delta}p from {partner}; maintenance budget healthy.', requiresPartner: true },
      { template: 'Vault harmonics rising—[MONOPOLIZE TRADE CHAT!]—solid profit.' },
      { template: 'That Platinum intake boosted Orbiter morale by 0.4%, Operator!' },
    ],
    large: [
      { template: '{item} hit +{delta}p! Core matrix—[BUY THE SECTOR!]—peaking!', requiresItem: true },
      { template: 'Major {item} deal with {partner} for +{delta}p! All relays cyan.', requiresItem: true, requiresPartner: true },
      { template: '+{delta}p from {partner}—[VAULT OVERFLOWING!]—securely encrypted.', requiresPartner: true },
      { template: '+{delta}p surge on vault sensors—[WE ARE RICH!]—splendid work.' },
      { template: 'Hologram array recalibrating—+{delta}p lit up the whole bridge!' },
    ],
  },
  plat_spend: {
    small: [
      { template: 'Procurement log: {delta}p spent on {item}; indexed in Arsenal.', requiresItem: true },
      { template: 'Transferred {delta}p to {partner} for {item}; checksum valid.', requiresItem: true, requiresPartner: true },
      { template: 'Settled {delta}p with {partner}; Orbiter balance updated.', requiresPartner: true },
      { template: 'Minor Platinum outflow logged; budget telemetry stable.' },
      { template: 'Acquisition archived—put it to lethal use, Operator.' },
    ],
    medium: [
      { template: 'Allocated {delta}p to {item}; combat projection trending upward.', requiresItem: true },
      { template: 'Paid {partner} {delta}p for {item}; holographic check passed.', requiresItem: true, requiresPartner: true },
      { template: 'Dispatched {delta}p to {partner}; vault reserves dipped slightly.', requiresPartner: true },
      { template: 'Sharp outflow detected—yet I trust your tactical taste, Operator.' },
      { template: 'Debit logged. Advisory: list surplus Prime parts when convenient.' },
    ],
    large: [
      { template: '{delta}p for {item}! Core spike—[LIQUIDATE SPARES!]—entry saved.', requiresItem: true },
      { template: 'Wired {partner} {delta}p for {item}; Arsenal priority maximized!', requiresItem: true, requiresPartner: true },
      { template: '-{delta}p to {partner}—[MY LEDGER IS SCREAMING!]—confirmed.', requiresPartner: true },
      { template: 'Major -{delta}p outflow—[CRACK RELICS AT ONCE!]—bold upgrade.' },
      { template: 'Geometric core flickered crimson; quite the decisive purchase!' },
    ],
  },
  endo_gain: {
    small: [
      { template: 'Endo delta synced to Mod matrix; reserves building cleanly.' },
      { template: 'Holographic sensors confirm fresh Endo intake, Operator.' },
    ],
    medium: [
      { template: '+{delta} Endo received—Mod bench harmonics surging!' },
      { template: 'Healthy Endo infusion ready for priority build upgrades.' },
    ],
    large: [
      { template: 'Endo telemetry peaking—[MAX EVERY RANK-10 MOD!]—ample power!' },
      { template: 'Massive Endo inflow detected; Mod matrix awaits calibration.' },
    ],
  },
  endo_spend: {
    small: [
      { template: 'Mod rank incremented; Arsenal build matrix recalibrated.' },
      { template: 'Compact fusion completed with zero capacity faults.' },
    ],
    medium: [
      { template: 'High-tier fusion complete; projected DPS jumped markedly!' },
      { template: 'Mod bench thermals nominal—loadout ready for deployment.' },
    ],
    large: [
      { template: 'Rank-10 online—[ATOMIZE THE ENEMY!]—outstanding power curve!' },
      { template: 'Heavy Endo fusion confirmed; core salutes your lethality.' },
    ],
  },
  vitus_gain: {
    small: [
      { template: 'Vitus Essence secured; Arbitration telemetry stayed green.' },
      { template: 'Shield drone clears logged; Essence stowed in containment.' },
    ],
    medium: [
      { template: 'Crisp Arbitration pacing—Vitus balance climbing on schedule.' },
      { template: 'Hexis honor channel updated; Galvanized options expanding.' },
    ],
    large: [
      { template: 'Massive Vitus haul—[EMPTY THE ARBITERS KIOSK!]—peak endurance!' },
      { template: 'Hologram log updated; stellar Arbitration survival telemetry.' },
    ],
  },
  vitus_spend: {
    small: [
      { template: 'Arbitration redemption synced; new asset ready in Arsenal.' },
      { template: 'Vitus debit verified—equip and field-test at will, Operator.' },
    ],
    medium: [
      { template: 'Galvanized honors aboard; combat projections revised upward.' },
      { template: 'Vitus conversion complete with optimal combat return.' },
    ],
    large: [
      { template: 'Bulk Vitus redemption—[PACK THE ENTIRE KIOSK!]—cargo expanded.' },
      { template: 'Heavy Arbitration procurement logged across Orbiter storage.' },
    ],
  },
  steel_essence_gain: {
    small: [
      { template: 'Steel Essence logged; Acolyte threat neutralized cleanly.' },
      { template: 'Teshin honors incremented on shipboard telemetry.' },
    ],
    medium: [
      { template: '+{delta} Steel Essence captured—high Steel Path efficiency!' },
      { template: 'Acolyte yield secured; Teshin’s weekly wares await.' },
    ],
    large: [
      { template: '+{delta} Steel Essence—[CLEAN OUT TESHIN’S KUVA!]—brilliant!' },
      { template: 'Core pulsing bright cyan; commanding Steel Path dominance.' },
    ],
  },
  aya_gain: {
    small: [
      { template: 'Aya plasma contained; spectral signature clean and stable.' },
      { template: 'Bounty Aya synced to Prime Resurgence inventory.' },
    ],
    medium: [
      { template: '+{delta} Aya banked—drop telemetry unusually cooperative today!' },
      { template: 'Blue plasma reserves rising; Varzia’s counter stands ready.' },
    ],
    large: [
      { template: '+{delta} Aya in one sweep—[ALL-IN RADIANT RELICS!]—superb run!' },
      { template: 'Containment glowing cyan; peak Resurgence purchasing power.' },
    ],
  },
  kuva_gain: {
    small: [
      { template: 'Kuva canister sealed; Riven bench idling on standby.' },
      { template: 'Crimson fuel added; Orbiter scrubbers holding steady.' },
    ],
    medium: [
      { template: 'Kuva tanks refilled—ready for multiple Riven cycles, Operator.' },
      { template: 'Pressure nominal; Riven probability engine awaiting input.' },
    ],
    large: [
      { template: 'Kuva tanks near max—[ROLL UNTIL GOD TIER!]—pace your clicks.' },
      { template: 'Full crimson charge aboard; Riven matrix primed for cycling.' },
    ],
  },
  kuva_spend: {
    small: [
      { template: 'Riven cycle logged; hologram core evaluating stat deltas.' },
      { template: 'Mod matrix rewritten—compare multipliers carefully, Operator.' },
    ],
    medium: [
      { template: 'Streak ×{combo} cycles—Riven core thermals rising steadily!', requiresCombo: true },
      { template: 'Crimson iteration continuing; optimal roll probability pending.' },
    ],
    large: [
      { template: '×{combo} streak ({delta} Kuva)—[GIVE US CRIT ALREADY!]—stay sharp!', requiresCombo: true },
      { template: 'Heavy Kuva burn—[ONE MORE +ZOOM AND I REBOOT!]—good luck!' },
    ],
  },
  ducat_spend: {
    small: [
      { template: 'Void Trader ledger synced; Ducat deduction verified.' },
      { template: 'Baro goods scanned—Prisma finish passes hologram inspection.' },
    ],
    medium: [
      { template: 'Relay exchange finalized; Baro’s invoice archived aboard.' },
      { template: 'Void acquisitions logged and routed to Orbiter storage.' },
    ],
    large: [
      { template: 'Massive Ducat outflow—[IMPOUND BARO’S SHUTTLE!]—fine haul!' },
      { template: 'Void showcase restocked; collection telemetry ticking upward.' },
    ],
  },
  aya_exchange: {
    small: [
      { template: 'Aya converted to Relics—apply Void Traces before fissure launch.' },
      { template: 'Relic index refreshed; wishing optimal rare drop rolls.' },
    ],
    medium: [
      { template: '×{combo} Relic batches synced—Radshare squad advised, Operator.', requiresCombo: true },
      { template: 'Resurgence Relics queued; Void Fissure routing standing by.' },
    ],
    large: [
      { template: '×{combo} waves ({delta} Aya)—[NO BRONZE ALLOWED!]—happy hunting!', requiresCombo: true },
      { template: 'Hologram Relic bay loaded; rare-drop odds primed for action.' },
    ],
  },
};

const DAFEIYU_QUIPS_ZH: Record<OrdisReactionKind, Record<OrdisReactionTier, readonly QuipSpec[]>> = {
  plat_gain: {
    small: [
      { template: '把 {item} 卖掉赚了 +{delta}p！刚好够加一碗白饭～', requiresItem: true },
      { template: '和 {partner} 交易 {item} 入账 +{delta}p，开心摇尾巴！', requiresItem: true, requiresPartner: true },
      { template: '从 {partner} 那里收到 +{delta}p，积少成多存饭票～', requiresPartner: true },
      { template: '白金进账啦！离大肥鱼的 2000 Token 豪华饭桌又近一点～' },
      { template: '叮咚入账！今天也要元气满满地为主人打工呀～' },
    ],
    medium: [
      { template: '{item} 卖出 +{delta}p！这下白饭管够还带加蛋呢～', requiresItem: true },
      { template: '和 {partner} 交割 {item} 赚了 +{delta}p，大肥鱼鼓掌！', requiresItem: true, requiresPartner: true },
      { template: '收到 {partner} 的 +{delta}p，小鲸鱼开心得转圈撒水花～', requiresPartner: true },
      { template: '好厚实的白金入袋！主人今天的手气亮晶晶的～' },
      { template: '哇 +{delta}p！晚上给铁锅添两块上好肉肉庆祝一下吧！' },
    ],
    large: [
      { template: '{item} 卖出 +{delta}p 大单！够买两千张白饭票啦！', requiresItem: true },
      { template: '和 {partner} 成交 {item} +{delta}p，大肥鱼直接开心起飞！', requiresItem: true, requiresPartner: true },
      { template: '从 {partner} 那边进账 +{delta}p，鱼缸都要装满金币啦！', requiresPartner: true },
      { template: '哇塞 +{delta}p！今天可以吃超豪华双拼白米饭了～' },
      { template: '白金爆仓啦 +{delta}p！主人太厉害了吧，呆毛都竖起来了！' },
    ],
  },
  plat_spend: {
    small: [
      { template: '花了 {delta}p 买 {item}，一定能在战场上帮上忙！', requiresItem: true },
      { template: '给 {partner} 转了 {delta}p 换 {item}，开心拆新玩具～', requiresItem: true, requiresPartner: true },
      { template: '付给 {partner} {delta}p，大肥鱼帮你把小票收好啦～', requiresPartner: true },
      { template: '花掉一点点白金，换来好心情就不算亏呀！' },
      { template: '小额开销记好啦，剩下的饭票我继续帮你看着～' },
    ],
    medium: [
      { template: '用 {delta}p 收下 {item}，主人眼光真不错呢～', requiresItem: true },
      { template: '从 {partner} 手里买了 {item}，祝主人用得顺手呀！', requiresItem: true, requiresPartner: true },
      { template: '给 {partner} 划了 {delta}p，下趟再多捞点核桃补回来～', requiresPartner: true },
      { template: '白金花出去 {delta}p，记得留一点点买白米饭的预算哦～' },
      { template: '买完新装备啦！大肥鱼陪你一起去实战试手感～' },
    ],
    large: [
      { template: '豪买 {delta}p 的 {item}！大肥鱼看得眼睛亮晶晶～', requiresItem: true },
      { template: '给 {partner} 转了 {delta}p 抱回 {item}，好重磅的宝贝！', requiresItem: true, requiresPartner: true },
      { template: '哇 {delta}p 付给 {partner} 了，大肥鱼去刷图帮你赚回来！', requiresPartner: true },
      { template: '一口气花掉 {delta}p，今晚可得多开几个核桃回回血呀～' },
      { template: '重金出击 -{delta}p！不过只要主人开心，白饭管饱！' },
    ],
  },
  endo_gain: {
    small: [
      { template: '内融核心又多了一点点，像往米缸里添新米一样开心～' },
      { template: '叮！内融小储备入袋，离满级卡片又近一步啦～' },
    ],
    medium: [
      { template: '进账 +{delta} 内融核心，这下能喂饱好几张心仪卡片啦！' },
      { template: '好多亮闪闪的内融核心！模组台都要乐开花啦～' },
    ],
    large: [
      { template: '内融核心堆成小山啦！十级金卡随时安排起飞～' },
      { template: '收获超级丰厚！大肥鱼用小尾巴帮你把内融扫整齐啦～' },
    ],
  },
  endo_spend: {
    small: [
      { template: '卡片又变强了一点点，积少成多超稳的～' },
      { template: '小升两级刚刚好，大肥鱼帮你记好强化进度啦！' },
    ],
    medium: [
      { template: '高阶卡片融合完成！战甲火力一下子窜上去了呢～' },
      { template: '内融花得漂亮！这波战力提升值回一大锅白饭～' },
    ],
    large: [
      { template: '十级满阶出炉啦！这威力连大铁锅都能敲响叮咚～' },
      { template: '大口吞掉内融拉满啦！快去星图试试手感吧主人～' },
    ],
  },
  vitus_gain: {
    small: [
      { template: '捡到亮闪闪的生息精华啦，仲裁打得真稳当～' },
      { template: '无人机清得好干脆，生息精华稳稳装进口袋～' },
    ],
    medium: [
      { template: '这趟仲裁好顺利呀！生息精华攒了好多颗呢～' },
      { template: '镀层卡和赤毒离我们越来越近啦，大肥鱼鼓掌！' },
    ],
    large: [
      { template: '哇，满满一大把生息精华！主人今天状态简直无敌～' },
      { template: '仲裁满载而归！快去中继站换好东西，再回来干饭～' },
    ],
  },
  vitus_spend: {
    small: [
      { template: '用生息精华换到好东西啦，大肥鱼帮你收进包里～' },
      { template: '叮咚兑换成功！记得把新卡片装进配装里呀～' },
    ],
    medium: [
      { template: '这批仲裁兑换成色真棒，实战肯定更舒服～' },
      { template: '精华变成战力啦！大肥鱼给主人的选择点个赞～' },
    ],
    large: [
      { template: '一口气搬空好多仲裁好货，仓库又充实起来啦～' },
      { template: '豪华兑换完成！等会再去打几波仲裁把缸补满～' },
    ],
  },
  steel_essence_gain: {
    small: [
      { template: '侍僧乖乖交出钢铁精华啦，收进小鱼缸保管～' },
      { template: '叮当！钢铁精华入账，主人今天身手好利落～' },
    ],
    medium: [
      { template: '收获 +{delta} 枚钢铁精华！又可以去换香喷喷的补给啦～' },
      { template: '钢铁之路一路顺风，大肥鱼挥舞小鱼鳍给你加油！' },
    ],
    large: [
      { template: '哇 +{delta} 枚钢铁精华！够在泰辛那里逛好久啦～' },
      { template: '大丰收！拿着这么多钢铁精华，主人都笑眯眯了吧～' },
    ],
  },
  aya_gain: {
    small: [
      { template: '捉到一颗亮蓝色的阿耶！和大肥鱼的颜色好像呀～' },
      { template: '阿耶入袋啦，离想要的重生核桃又近了一步！' },
    ],
    medium: [
      { template: '连出 +{delta} 枚阿耶！今天赏金池对大肥鱼特别温柔～' },
      { template: '哇 +{delta} 枚阿耶，亮晶晶的像小水滴一样好看！' },
    ],
    large: [
      { template: '一口气抱回 +{delta} 枚阿耶！够换整整一筐核桃啦～' },
      { template: '阿耶大丰收 +{delta}！今晚大肥鱼帮你把核桃全抱出金～' },
    ],
  },
  kuva_gain: {
    small: [
      { template: '搬回来一罐红彤彤的赤毒，小心别洒到围裙上啦～' },
      { template: '赤毒储备涨了一点，先攒着等手气最好时再洗卡！' },
    ],
    medium: [
      { template: '赤毒小罐子装满啦！准备挑哪张紫卡转好运呢？' },
      { template: '好多赤毒！大肥鱼用呆毛帮你祈祷双暴多重～' },
    ],
    large: [
      { template: '赤毒多到要溢出来啦！今天肯定能洗出神仙词条～' },
      { template: '满满一大桶赤毒进账！欧气白饭加持，准备起飞～' },
    ],
  },
  kuva_spend: {
    small: [
      { template: '洗了一次紫卡词条，大肥鱼屏住呼吸偷看结果～' },
      { template: '咔哒一转！希望这次跳出主人最想要的属性呀～' },
    ],
    medium: [
      { template: '连洗 ×{combo} 轮啦！大肥鱼摇着尾巴替你攒欧气～', requiresCombo: true },
      { template: '连续洗卡辛苦啦，要不喝口水再继续下一转？' },
    ],
    large: [
      { template: '连转 ×{combo} 次耗了 {delta} 赤毒！抱抱铁锅给主人招财出极品！', requiresCombo: true },
      { template: '投入好多赤毒啦！先吃一口白饭垫垫肚子，欧气马上就到～' },
    ],
  },
  ducat_spend: {
    small: [
      { template: '在商人那里换到小宝贝啦，杜卡德花得明明白白～' },
      { template: '叮咚！中继站购物完成，大肥鱼帮你拎袋子～' },
    ],
    medium: [
      { template: '换回好漂亮的新藏品！散件换成宝贝太划算啦～' },
      { template: '中继站扫货顺利！回去还能再开几个核桃补杜卡德～' },
    ],
    large: [
      { template: '一次性扫了好多好货回来！这趟中继站之行超满足～' },
      { template: '满载而归啦！大肥鱼替你把新装备擦得亮晶晶的～' },
    ],
  },
  aya_exchange: {
    small: [
      { template: '阿耶换成漂亮核桃啦，记得精炼光辉再去开呀～' },
      { template: '换到新核桃咯！让大肥鱼先抱抱沾点金光吧～' },
    ],
    medium: [
      { template: '连换 ×{combo} 批核桃！每一颗都要开出金色宝贝呀～', requiresCombo: true },
      { template: '好多核桃排排队！大肥鱼已经准备好抱核桃转圈啦～' },
    ],
    large: [
      { template: '连换 ×{combo} 批投了 {delta} 枚阿耶！金光多多多起来！', requiresCombo: true },
      { template: '一整筐重生核桃到货啦，祝主人今晚把把出金，白饭加倍～' },
    ],
  },
};

const DAFEIYU_QUIPS_EN: Record<OrdisReactionKind, Record<OrdisReactionTier, readonly QuipSpec[]>> = {
  plat_gain: {
    small: [
      { template: 'Sold {item} for +{delta}p! Enough for a fresh bowl of white rice~', requiresItem: true },
      { template: 'Traded {item} with {partner} for +{delta}p—happy tail wiggles!', requiresItem: true, requiresPartner: true },
      { template: 'Received +{delta}p from {partner}! Adding to the rice fund~', requiresPartner: true },
      { template: 'Platinum in! One step closer to DaFeiYu’s 2,000-Token feast~' },
      { template: 'Sparkly gain! Ready to cheer even harder on maid duty today~' },
    ],
    medium: [
      { template: 'Sold {item} for +{delta}p! Rice with extra toppings tonight~', requiresItem: true },
      { template: 'Closed {item} with {partner} for +{delta}p—clap clap!', requiresItem: true, requiresPartner: true },
      { template: '+{delta}p from {partner}! Whale maid splashing happily~', requiresPartner: true },
      { template: 'Lovely +{delta}p haul! Your luck is sparkling bright today, Master~' },
      { template: 'Ooh +{delta}p! Time to polish the iron pot for celebratory rice!' },
    ],
    large: [
      { template: 'Huge +{delta}p sale on {item}! That is 2,000 Tokens of rice vouchers!', requiresItem: true },
      { template: 'Big +{delta}p {item} deal with {partner}—DaFeiYu is over the moon!', requiresItem: true, requiresPartner: true },
      { template: '+{delta}p from {partner}! My little fishbowl is overflowing with shiny Plat!', requiresPartner: true },
      { template: 'Whoa, +{delta}p! Double deluxe rice bowls tonight, Master~' },
      { template: 'Jackpot +{delta}p! My ahoge stood straight up in excitement!' },
    ],
  },
  plat_spend: {
    small: [
      { template: 'Spent {delta}p on {item}—it is going to be super helpful!', requiresItem: true },
      { template: 'Paid {partner} {delta}p for {item}—shiny new gear!', requiresItem: true, requiresPartner: true },
      { template: 'Sent {delta}p to {partner}; DaFeiYu tucked the receipt away safely~', requiresPartner: true },
      { template: 'A tiny spend for a big smile—totally worth it!' },
      { template: 'Logged that expense! Keeping the rest of your rice fund cozy and safe~' },
    ],
    medium: [
      { template: 'Picked up {item} for {delta}p—wonderful taste, Master~', requiresItem: true },
      { template: 'Bought {item} from {partner} for {delta}p! Have fun testing it!', requiresItem: true, requiresPartner: true },
      { template: 'Paid {partner} {delta}p—we can crack more Relics to refill soon~', requiresPartner: true },
      { template: 'Down {delta}p, just save a tiny corner for white rice rations~' },
      { template: 'New toy secured! DaFeiYu will cheer you on in the next run~' },
    ],
    large: [
      { template: 'Whoa, {delta}p for {item}! My eyes are sparkling too~', requiresItem: true },
      { template: 'Sent {delta}p to {partner} for {item}—what a grand treat!', requiresItem: true, requiresPartner: true },
      { template: '{delta}p to {partner}! DaFeiYu will help farm Relics right back~', requiresPartner: true },
      { template: 'Big {delta}p splurge—let’s crack extra Relics together later!' },
      { template: 'Splashy {delta}p spend! As long as Master is happy, rice is on me~' },
    ],
  },
  endo_gain: {
    small: [
      { template: 'A cozy pinch more Endo—like scooping fresh rice into the jar~' },
      { template: 'Ding! Endo reserve ticked up one step closer to max rank~' },
    ],
    medium: [
      { template: '+{delta} Endo in the jar! Plenty to feed your favorite Mods~' },
      { template: 'Sparkly Endo bundle! The Mod bench looks super happy~' },
    ],
    large: [
      { template: 'A whole mountain of Endo! Ready to max out a Rank 10 card~' },
      { template: 'Huge Endo haul! Swept it neatly into storage with my whale tail~' },
    ],
  },
  endo_spend: {
    small: [
      { template: 'A neat little Mod upgrade—steady progress every run~' },
      { template: 'Ranked up smoothly! Remember to check capacity room~' },
    ],
    medium: [
      { template: 'Crisp Mod fusion done! Your loadout just got way punchier~' },
      { template: 'Well-spent Endo! Worth a whole steaming pot of white rice~' },
    ],
    large: [
      { template: 'Rank 10 maxed! That power could ring an iron pot from orbit~' },
      { template: 'Fed a huge Endo feast to that Mod—go test it out, Master!' },
    ],
  },
  vitus_gain: {
    small: [
      { template: 'Scooped up shiny Vitus Essence! Smooth Arbitration run~' },
      { template: 'Drones popped cleanly—tucking that Vitus safely into the bowl~' },
    ],
    medium: [
      { template: 'What a breezy Arbitration! Look at all that Vitus Essence~' },
      { template: 'Galvanized Mods are waving at us already—clap clap!' },
    ],
    large: [
      { template: 'Whoa, a giant handful of Vitus Essence! Unstoppable today~' },
      { template: 'Rich Arbitration haul! Trade at the Relay then come eat rice~' },
    ],
  },
  vitus_spend: {
    small: [
      { template: 'Traded Vitus for something shiny—tucked neatly into your bag~' },
      { template: 'Relay exchange complete! Don’t forget to slot it in~' },
    ],
    medium: [
      { template: 'Lovely Arbitration goodies! Battles will feel even smoother~' },
      { template: 'Turned Vitus into cozy power—great pick, Master~' },
    ],
    large: [
      { template: 'Carried home a whole armload of Arbitration treasures!' },
      { template: 'Grand Relay haul! Ready for another Vitus run whenever you are~' },
    ],
  },
  steel_essence_gain: {
    small: [
      { template: 'Acolyte dropped Steel Essence! Safe inside DaFeiYu’s jar~' },
      { template: 'Clink! Steel Essence added—so swift today, Master~' },
    ],
    medium: [
      { template: '+{delta} Steel Essence! Plenty of goodies waiting at Teshin’s~' },
      { template: 'Breezy Steel Path run! Whale fins cheering you on~' },
    ],
    large: [
      { template: 'Whoa, +{delta} Steel Essence! Shopping spree time at Teshin’s~' },
      { template: 'Big Steel Path catch! Even the iron pot is gleaming proud~' },
    ],
  },
  aya_gain: {
    small: [
      { template: 'Caught a bright blue Aya—almost the same blue as DaFeiYu~' },
      { template: 'Aya tucked away safely for shiny Resurgence Relics!' },
    ],
    medium: [
      { template: '+{delta} Aya in a row! The bounty table loves us today~' },
      { template: 'Ooh +{delta} Aya—sparkling like clear ocean droplets!' },
    ],
    large: [
      { template: 'Hauled in +{delta} Aya at once! Enough for a whole basket of Relics~' },
      { template: 'Giant +{delta} Aya splash! Let’s hug them into gold drops tonight~' },
    ],
  },
  kuva_gain: {
    small: [
      { template: 'Brought home a jar of Kuva—careful not to splash my apron~' },
      { template: 'Kuva stash nudged up! Saving it for lucky Riven rolls~' },
    ],
    medium: [
      { template: 'Kuva jar looking full! Which Riven gets the lucky spin?' },
      { template: 'Lots of Kuva! Ahoge sonar praying for Crit + Multishot~' },
    ],
    large: [
      { template: 'Kuva brimming over the top! Today is definitely a god-roll day~' },
      { template: 'Giant barrel of Kuva stowed! Fueled up by white rice luck~' },
    ],
  },
  kuva_spend: {
    small: [
      { template: 'Gave the Riven one spin—DaFeiYu is peeking with fingers crossed~' },
      { template: 'Click-spin! Hoping for sparkly dream stats right now~' },
    ],
    medium: [
      { template: '×{combo} Riven spins already! Wiggling my whale tail for good luck~', requiresCombo: true },
      { template: 'Rolling away! Take a tiny sip of water while the luck warms up~' },
    ],
    large: [
      { template: '×{combo} spins ({delta} Kuva)! Hugging the iron pot to summon a god-roll~', requiresCombo: true },
      { template: 'Big Kuva roll session! Grab a bite of white rice and luck will pop!' },
    ],
  },
  ducat_spend: {
    small: [
      { template: 'Picked up a cute Relay curio—Ducats well spent~' },
      { template: 'Ding! Baro shopping wrapped up, bags carried safely~' },
    ],
    medium: [
      { template: 'Ooh, shiny Prisma treasures! Prime parts traded into joy~' },
      { template: 'Relay haul complete! We can crack more Relics anytime~' },
    ],
    large: [
      { template: 'Carried back a huge Relay haul! What a satisfying shopping trip~' },
      { template: 'Polished every shiny new piece till it sparkles like fresh rice!' },
    ],
  },
  aya_exchange: {
    small: [
      { template: 'Swapped Aya for a shiny Relic—make it Radiant before cracking~' },
      { template: 'New Relic ready! Let DaFeiYu hug it for golden luck first~' },
    ],
    medium: [
      { template: '×{combo} Relic batches queued! Wishing every single one shines gold~', requiresCombo: true },
      { template: 'Relics lined up neatly—ready for Relic-hug gold drops~' },
    ],
    large: [
      { template: '×{combo} batches ({delta} Aya)! Summoning endless gold drops & white rice~', requiresCombo: true },
      { template: 'A whole basket of Resurgence Relics! Let’s crack them happy tonight~' },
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
          ...(chosen.rendered.afterGlitchText
            ? { afterGlitchText: chosen.rendered.afterGlitchText }
            : {}),
          templateKey: chosen.key,
        }
      : { text: chosen.rendered.text, templateKey: chosen.key };
  }

  const effectiveAppearance =
    options.appearance !== undefined ? parseCompanionAppearance(options.appearance) : 'sentinel';
  const bank =
    effectiveAppearance === 'daklo'
      ? (en ? DAKLO_QUIPS_EN[kind][tier] : DAKLO_QUIPS_ZH[kind][tier])
      : effectiveAppearance === 'cephalon'
        ? (en ? CEPHALON_QUIPS_EN[kind][tier] : CEPHALON_QUIPS_ZH[kind][tier])
        : effectiveAppearance === 'dafeiyu'
          ? (en ? DAFEIYU_QUIPS_EN[kind][tier] : DAFEIYU_QUIPS_ZH[kind][tier])
          : (en ? QUIPS_EN[kind][tier] : QUIPS_ZH[kind][tier]);
  const keyPrefix =
    effectiveAppearance === 'sentinel' ? 'builtin' : `builtin:${effectiveAppearance}`;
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
        key: `${keyPrefix}:${targetLang}:${kind}:${tier}:${idx}`,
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
        ...(chosen.rendered.afterGlitchText
          ? { afterGlitchText: chosen.rendered.afterGlitchText }
          : {}),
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
  appearance,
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

  const priorEntries = activePendingDedupe
    ? (activePendingDedupe.entries && activePendingDedupe.entries.length > 0
        ? activePendingDedupe.entries
        : [activePendingDedupe.deltaPlatinum])
    : [];
  const nextEntries = [...priorEntries, signedDelta];

  const kind: OrdisReactionKind = signedDelta > 0 ? 'plat_gain' : 'plat_spend';
  const threshold = kind === 'plat_gain' ? prefs.platGainMin : prefs.platSpendMin;
  if (Math.abs(signedDelta) < threshold) {
    return {
      reaction: null,
      pendingDedupe: {
        deltaPlatinum: (activePendingDedupe ? activePendingDedupe.deltaPlatinum : 0) + signedDelta,
        expiresAtMs: nowMs + TRADE_DEDUPE_WINDOW_MS,
        ...(nextEntries.length > 1 ? { entries: nextEntries } : {}),
      },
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
      appearance,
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
    ...(nextEntries.length > 1 ? { entries: nextEntries } : {}),
  };

  return { reaction, pendingDedupe };
}

function diffBalance(
  prev: number | null | undefined,
  next: number | null | undefined,
): number | null {
  if (prev === null || prev === undefined || next === null || next === undefined) return null;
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
  appearance,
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
  const deltaSteelEssence = diffBalance(prevBaseline.steelEssence, nextBaseline.steelEssence);
  const deltaKuva = diffBalance(prevBaseline.kuva, nextBaseline.kuva);
  const deltaDucats = diffBalance(prevBaseline.ducats, nextBaseline.ducats);
  const deltaAya = diffBalance(prevBaseline.aya, nextBaseline.aya);

  // Anti-double-fire: suppress snapshot platinum reaction when matching recent trade event(s).
  let platSuppressed = false;
  if (nextDedupe && deltaPlat !== null && deltaPlat !== 0) {
    if (Math.abs(deltaPlat - nextDedupe.deltaPlatinum) <= TRADE_DEDUPE_TOLERANCE_PLAT) {
      platSuppressed = true;
      nextDedupe = null;
    } else if (nextDedupe.entries && nextDedupe.entries.length > 0) {
      let matchedRemaining: number[] | null = null;
      let prefixSum = 0;
      for (let i = 0; i < nextDedupe.entries.length; i += 1) {
        prefixSum += nextDedupe.entries[i];
        if (Math.abs(deltaPlat - prefixSum) <= TRADE_DEDUPE_TOLERANCE_PLAT) {
          matchedRemaining = nextDedupe.entries.slice(i + 1);
          break;
        }
      }
      if (!matchedRemaining) {
        const idx = nextDedupe.entries.findIndex(
          entry => Math.abs(deltaPlat - entry) <= TRADE_DEDUPE_TOLERANCE_PLAT,
        );
        if (idx >= 0) {
          matchedRemaining = [
            ...nextDedupe.entries.slice(0, idx),
            ...nextDedupe.entries.slice(idx + 1),
          ];
        }
      }
      if (matchedRemaining) {
        platSuppressed = true;
        const remainingSum = matchedRemaining.reduce((acc, v) => acc + v, 0);
        nextDedupe =
          matchedRemaining.length > 0 && remainingSum !== 0
            ? {
                deltaPlatinum: remainingSum,
                expiresAtMs: nextDedupe.expiresAtMs,
                ...(matchedRemaining.length > 1 ? { entries: matchedRemaining } : {}),
              }
            : null;
      }
    } else if (
      Math.sign(deltaPlat) === Math.sign(nextDedupe.deltaPlatinum) &&
      Math.abs(deltaPlat) <= Math.abs(nextDedupe.deltaPlatinum) + TRADE_DEDUPE_TOLERANCE_PLAT
    ) {
      platSuppressed = true;
      const remaining = nextDedupe.deltaPlatinum - deltaPlat;
      nextDedupe =
        Math.abs(remaining) > TRADE_DEDUPE_TOLERANCE_PLAT
          ? { deltaPlatinum: remaining, expiresAtMs: nextDedupe.expiresAtMs }
          : null;
    }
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
  // plat_gain > plat_spend > steel_essence_gain > aya_gain > aya_exchange > kuva_spend > endo_spend > vitus_spend > ducat_spend > vitus_gain > kuva_gain > endo_gain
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
  } else if (deltaSteelEssence !== null && deltaSteelEssence >= prefs.steelEssenceGainMin) {
    chosenKind = 'steel_essence_gain';
    oldValue = prevBaseline.steelEssence;
    newValue = nextBaseline.steelEssence;
    delta = deltaSteelEssence;
  } else if (deltaAya !== null && deltaAya >= prefs.ayaGainMin) {
    chosenKind = 'aya_gain';
    oldValue = prevBaseline.aya;
    newValue = nextBaseline.aya;
    delta = deltaAya;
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
      appearance,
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
  appearance?: OrdisAppearance,
): OrdisReactionEvent {
  const quipOptions: PickEconomyQuipOptions = appearance ? { appearance } : {};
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
        quip: pickEconomyReactionQuip(kind, tier, delta, en, { partner: 'TennoTrader' }, seed, quipOptions),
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
        quip: pickEconomyReactionQuip(kind, tier, delta, en, { partner: 'OrokinBroker' }, seed, quipOptions),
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
        quip: pickEconomyReactionQuip(kind, tier, delta, en, { partner: 'PrimeMerchant' }, seed, quipOptions),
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
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed, quipOptions),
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
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed, quipOptions),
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
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed, quipOptions),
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
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed, quipOptions),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'steel_essence_gain': {
      const kind: OrdisReactionKind = 'steel_essence_gain';
      const delta = 8;
      const tier = resolveReactionTier(kind, delta);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 134,
        newValue: 142,
        delta,
        particleCount: resolveReactionParticleCount(kind, tier),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed, quipOptions),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
    case 'aya_gain': {
      const kind: OrdisReactionKind = 'aya_gain';
      const delta = 3;
      const tier = resolveReactionTier(kind, delta);
      return {
        id: makeReactionId(kind, nowMs, seed),
        kind,
        tier,
        oldValue: 14,
        newValue: 17,
        delta,
        particleCount: resolveReactionParticleCount(kind, tier),
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed, quipOptions),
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
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed, quipOptions),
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
        quip: pickEconomyReactionQuip(kind, tier, delta, en, { comboCount }, seed, quipOptions),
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
        quip: pickEconomyReactionQuip(kind, tier, delta, en, { comboCount }, seed, quipOptions),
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
        quip: pickEconomyReactionQuip(kind, tier, delta, en, {}, seed, quipOptions),
        durationMs: resolveReactionDurationMs(kind, tier),
        createdAtMs: nowMs,
      };
    }
  }
}
