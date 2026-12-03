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
  const zhMatch = cleaned.match(/^(.*?)\s*(【[^】]{1,36}】)\s*$/);
  if (zhMatch && zhMatch[1].trim()) {
    return { text: zhMatch[1].trim(), glitchText: zhMatch[2].trim() };
  }
  const enMatch = cleaned.match(/^(.*?)\s*(\[[^\]]{1,40}\])\s*$/);
  if (enMatch && enMatch[1].trim()) {
    return { text: enMatch[1].trim(), glitchText: enMatch[2].trim() };
  }
  return { text: cleaned };
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) return fenced[1].trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    return trimmed.slice(start, end + 1);
  }
  return trimmed;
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
  const safeNow = Number.isFinite(nowMs) ? Math.round(nowMs) : 0;

  return {
    scope: safeScope,
    platinum: readNonNegativeInt(profile?.platinum),
    endo: readNonNegativeInt(profile?.endo),
    vitus: counts && Object.prototype.hasOwnProperty.call(counts, VITUS_ITEM_ID)
      ? readNonNegativeInt(counts[VITUS_ITEM_ID])
      : null,
    kuva: counts && Object.prototype.hasOwnProperty.call(counts, KUVA_ITEM_ID)
      ? readNonNegativeInt(counts[KUVA_ITEM_ID])
      : null,
    ducats: readNonNegativeInt(profile?.ducats),
    aya: counts && Object.prototype.hasOwnProperty.call(counts, AYA_ITEM_ID)
      ? readNonNegativeInt(counts[AYA_ITEM_ID])
      : null,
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
      { template: '售出 {item} 入账 +{delta}p！奥迪斯已将每一枚白金擦得锃亮。', requiresItem: true },
      { template: '与 {partner} 交割 {item}，净收 +{delta}p——轨道账本喜添一笔。', requiresItem: true, requiresPartner: true },
      { template: '与 {partner} 的交易已入账 +{delta}p！奥迪斯正为您核验入库清单。', requiresPartner: true },
      { template: '白金入库 +{delta}p！奥迪斯已把轨道金库账目记妥，指挥官。' },
      { template: '检测到 +{delta}p 进账——细水长流，早晚买下整座中继站！' },
      { template: '+{delta}p 稳稳落袋，指挥官的商队信誉在始源星系口碑极佳。' },
      { template: '轨道账户新增 +{delta}p。奥迪斯已将这笔盈余归入战术储备。' },
    ],
    medium: [
      { template: '{item} 顺利成交 +{delta}p！这行情拿捏得堪称教科书级别。', requiresItem: true },
      { template: '从 {partner} 处售出 {item} 收获 +{delta}p，金库传感器一片祥和！', requiresItem: true, requiresPartner: true },
      { template: '漂亮的一单！与 {partner} 结算 +{delta}p，轨道金库正在发光！', requiresPartner: true },
      { template: '清脆的成交声！+{delta}p 已入库，奥迪斯为您感到骄傲，指挥官。' },
      { template: '白金储备飙升 +{delta}p！奥迪斯的光学核心都在发亮……【垄断始源市场！】' },
      { template: '干得漂亮，指挥官！+{delta}p 进账足以再添几套华丽外观了。' },
      { template: '+{delta}p 交易结清！连帕尔沃斯看了这份流水都要点头称赞。' },
    ],
    large: [
      { template: '{item} 拍出 +{delta}p 高价！奥迪斯的记账核心快要过载了——【买下整片虚空！】', requiresItem: true },
      { template: '与 {partner} 结算 {item} 豪取 +{delta}p！请允许奥迪斯鸣放奥罗金礼炮！', requiresItem: true, requiresPartner: true },
      { template: '巨额成交！与 {partner} 结算 +{delta}p！金库护盾已超频——【尽归指挥官！】', requiresPartner: true },
      { template: '惊人的 +{delta}p 大单入账！轨道飞行器金库已进入超载状态——【买下整个虚空！】' },
      { template: '天呐，指挥官！一口气进账 +{delta}p！今天的中继站头条一定是您。' },
      { template: '传感器爆表！单笔 +{delta}p 汇入，奥迪斯建议立刻为金库加装双层防盗门。' },
      { template: '+{delta}p 巨额盈余已入账！奥迪斯已自动将您的飞船评级上调至“奥罗金显贵”。' },
    ],
  },
  plat_spend: {
    small: [
      { template: '购入 {item} 支出 {delta}p——合理投资，军械库配置更完善了。', requiresItem: true },
      { template: '向 {partner} 支付 {delta}p 拿下 {item}，愿它早日助您克敌制胜。', requiresItem: true, requiresPartner: true },
      { template: '向 {partner} 支付了 {delta}p——一笔精明干练的战术采买。', requiresPartner: true },
      { template: '支出 {delta}p，奥迪斯已更新您的军械库预算，指挥官。' },
      { template: '白金流出 {delta}p。别担心，下一趟裂罅很快就能赚回来！' },
      { template: '已划出 {delta}p。只要能提升出图效率，这笔开销就物超所值。' },
      { template: '-{delta}p 交易完成。奥迪斯已默默为您记入军备采购档案。' },
    ],
    medium: [
      { template: '花费 {delta}p 拿下 {item}！指挥官对配装的执着令奥迪斯敬佩。', requiresItem: true },
      { template: '与 {partner} 成交 {item} 支出 {delta}p……想必是心仪已久的珍品。', requiresItem: true, requiresPartner: true },
      { template: '与 {partner} 成交支出 {delta}p……指挥官一定挑中了心仪的战利品。', requiresPartner: true },
      { template: '-{delta}p 白金出库！奥迪斯会默默捂住账本，祝您配装大成。' },
      { template: '监测到 -{delta}p 消费波动……时尚战甲也是终局玩法对吧，指挥官？' },
      { template: '支出 {delta}p！奥迪斯已同步启动“多开核桃回血”提醒程序。' },
      { template: '{delta}p 已汇出。轨道金库略微瘦身，但您的战力曲线明显抬头了。' },
    ],
    large: [
      { template: '豪掷 {delta}p 购入 {item}！奥迪斯的心跳模拟模块差点停摆——【立刻卖货回血！】', requiresItem: true },
      { template: '向 {partner} 划出 {delta}p 购入 {item}！希望它能一枪秒杀执刑官……', requiresItem: true, requiresPartner: true },
      { template: '警告！向 {partner} 划出 {delta}p！奥迪斯的账本核心正在颤抖——【我的白金啊！】', requiresPartner: true },
      { template: '金库警报！单笔支出 {delta}p！奥迪斯的心脏模拟模块快停摆了——【我的白金啊！】' },
      { template: '-{delta}p 瞬间蒸发！指挥官，这笔重磅投资一定要发挥十倍威力。' },
      { template: '监测到 {delta}p 巨额出库！奥迪斯正在后台疯狂翻找库存里能卖的 Prime 散件。' },
      { template: '一次支出 {delta}p……指挥官，您这是要把整座道场交易站搬空吗？' },
    ],
  },
  endo_gain: {
    small: [
      { template: '入库 +{delta} Endo！聚变能量槽位读数稳步抬升，指挥官。' },
      { template: '收获 +{delta} Endo！又离下一张满级 Prime MOD 更近一步。' },
      { template: '检测到 +{delta} Endo 汇入轨道熔炉——雕像与仲裁的结晶！' },
      { template: '+{delta} Endo 已入库，奥迪斯已为您整理好聚变储备。' },
      { template: '新进 +{delta} Endo，随时可以为军械库核心注入火力！' },
    ],
    medium: [
      { template: '丰厚的 +{delta} Endo 收获！铸造炉的聚变指示灯一片湛蓝！' },
      { template: '一口气入账 +{delta} Endo！阿耶檀识塑像的辉光真迷人，指挥官。' },
      { template: '+{delta} Endo 涌入能量库——这趟扎里曼或仲裁收获颇丰！' },
      { template: '聚变核心充能 +{delta} Endo！奥迪斯已迫不及待想看下一套满级配卡。' },
      { template: '监测到 +{delta} Endo 大笔补给，随时可拉满高阶 MOD！' },
    ],
    large: [
      { template: '惊人的 +{delta} Endo 井喷入库！铸造炉几乎要过载了——【满级一切！】' },
      { template: '巨量 +{delta} Endo 汇入！指挥官，您刚把整座雕像博物馆熔了吗？' },
      { template: '史诗级聚变收获 +{delta} Endo！奥迪斯已启动最高等级能量储备协议！' },
      { template: '+{delta} Endo 涌进轨道飞行器！现在就算连拉三张十级金卡也游刃有余。' },
      { template: '传感器爆表！+{delta} Endo 入账——【把整套配装烧到极限！】' },
    ],
  },
  endo_spend: {
    small: [
      { template: '熔炉注入 {delta} Endo！MOD 矩阵能量正在稳步攀升，指挥官。' },
      { template: '消耗 {delta} Endo 完成强化——细微调校同样决定战局胜负。' },
      { template: '{delta} Endo 融合完毕，奥迪斯已重新校准您的配装极性数据。' },
      { template: '投入 {delta} Endo，模块化火力曲线又平滑了几分。' },
      { template: '已精炼 {delta} Endo，指挥官的军械库又多了一枚可靠核心。' },
    ],
    medium: [
      { template: '聚变核心满载！投入 {delta} Endo，这套配装的火力明显更致命了。' },
      { template: '{delta} Endo 已化作纯粹战力！奥迪斯已同步重算您的伤害曲线。' },
      { template: '消耗 {delta} Endo 完成高阶融合，钢铁之路的敌人要倒霉了。' },
      { template: 'MOD 熔炉读数飙升！{delta} Endo 倾注完毕，手感必定焕然一新。' },
      { template: '注入 {delta} Endo——仲裁刷来的每一份能量都用在了刀刃上。' },
    ],
    large: [
      { template: '史诗级熔炼！一口气灌注 {delta} Endo——满级核心模块已就绪！【碾成星尘！】' },
      { template: '高能警告！{delta} Endo 瞬间凝结成顶级战力，奥迪斯敬畏地记录下这一刻。' },
      { template: '震撼的 {delta} Endo 灌注！配装槽位发出耀眼金光——【满级 Prime 模块！】' },
      { template: '{delta} Endo 倾囊相授！飞船的铸造炉温度刚飙升了三百开尔文。' },
      { template: '满级融合达成（-{delta} Endo）！奥迪斯已提前为 Grineer 部队默哀三秒。' },
    ],
  },
  vitus_gain: {
    small: [
      { template: '收获 +{delta} 枚生息精华！仲裁无人机在您的火力下不堪一击。' },
      { template: '入库 +{delta} 生息精华——均衡仲裁者的试炼对指挥官而言轻而易举！' },
      { template: '+{delta} 生息精华已归档，中继站的镀层 MOD 正在向您招手。' },
      { template: '检测到 +{delta} 枚生息精华进账，奥迪斯已妥善封存于奥罗金保险匣。' },
      { template: '仲裁结算 +{delta} 生息精华，精准高效的无人机清除战绩！' },
    ],
    medium: [
      { template: '漂亮的仲裁战果！+{delta} 枚生息精华入库，均衡仲裁者必将肃然起敬！' },
      { template: '一口气收获 +{delta} 生息精华！这波爆率与节奏堪称完美，指挥官。' },
      { template: '+{delta} 生息精华璀璨入袋——随时可以去中继站换购赤毒或镀层核心！' },
      { template: '仲裁无人机全线溃散！+{delta} 枚生息精华已入库，奥迪斯为您喝彩。' },
      { template: '生息精华储备跃升 +{delta}！您的钢铁持久战效率令中枢惊叹。' },
    ],
    large: [
      { template: '震撼战果！单轮豪取 +{delta} 枚生息精华——【清空仲裁商店！】' },
      { template: '天呐，+{delta} 生息精华满载而归！均衡仲裁者都快跟不上您的刷图速度了！' },
      { template: '史诗级仲裁大丰收（+{delta} 生息精华）！奥迪斯已备好镀层与赤毒兑换清单！' },
      { template: '+{delta} 枚生息精华倾泻入库！无人机残骸估计已经堆满整个星区。' },
      { template: '传说级持久战 +{delta} 生息精华！中枢核心已将本局载入荣耀档案！' },
    ],
  },
  vitus_spend: {
    small: [
      { template: '交付 {delta} 枚生息精华——均衡仲裁者的荣誉兑换已完成，指挥官。' },
      { template: '消耗 {delta} 生息精华，奥迪斯已将仲裁新藏品录入清单。' },
      { template: '在中继站兑换支出 {delta} 生息精华，实用又精准的军备补强！' },
      { template: '-{delta} 生息精华结算完毕，每一枚精华都换出了应有价值。' },
      { template: '已划出 {delta} 枚生息精华，均衡仲裁者向您致以冷峻的敬意。' },
    ],
    medium: [
      { template: '支出 {delta} 生息精华！镀层 MOD 还是赤毒补给？无论哪样都战力爆棚！' },
      { template: '荣誉兑换 -{delta} 生息精华，奥迪斯已同步更新您的仲裁物资储备。' },
      { template: '在中继站投入 {delta} 枚生息精华——每一场仲裁坚守都开花结果了。' },
      { template: '{delta} 生息精华易主，这批仲裁荣誉战利品成色极佳，指挥官！' },
      { template: '消耗 {delta} 生息精华换取硬核补给，下一场配装测试一定更带感。' },
    ],
    large: [
      { template: '豪掷 {delta} 枚生息精华！您这是把均衡仲裁者的荣誉展柜搬空了吗——【全都要！】' },
      { template: '大手笔兑换 -{delta} 生息精华！货舱瞬间塞满镀层核心与精纯赤毒！' },
      { template: '单次结算 {delta} 生息精华！奥迪斯建议立刻再排一局高效率仲裁补货。' },
      { template: '{delta} 枚生息精华倾囊兑换！均衡仲裁者难得露出了赞许的神色。' },
      { template: '重磅荣誉采买（-{delta} 生息精华）！奥迪斯已为您的新战备留好槽位。' },
    ],
  },
  kuva_gain: {
    small: [
      { template: '入库 +{delta} 赤毒！猩红储备稳步增长，下一轮洗紫卡底气更足了。' },
      { template: '截获 +{delta} 赤毒！女皇的虹吸管今天又白忙活一场，指挥官。' },
      { template: '+{delta} 赤毒已密封入罐，奥迪斯正在监测能量稳定性。' },
      { template: '赤毒储备新增 +{delta}——洗出梦想词条的燃料正持续充盈！' },
      { template: '收获 +{delta} 赤毒！每一滴都在向完美三正一负招手。' },
    ],
    medium: [
      { template: '可观的 +{delta} 赤毒入库！赤毒洪流与钢铁精华兑换真香，指挥官！' },
      { template: '+{delta} 赤毒涌入储罐！奥迪斯隐约听见紫卡在军械库里蠢蠢欲动了。' },
      { template: '猩红能源激增 +{delta} 赤毒——足够连续重铸好几轮裂罅了！' },
      { template: '干得漂亮！+{delta} 赤毒归仓，钢铁之路与夜波补给到位。' },
      { template: '检测到 +{delta} 赤毒大笔入账，裂罅重铸模块已进入待命状态！' },
    ],
    large: [
      { template: '海量 +{delta} 赤毒倾泻入库！全舰猩红能量满溢——【洗出神级紫卡！】' },
      { template: '惊人的 +{delta} 赤毒大补给！指挥官，这下够一口气连洗几十轮了！' },
      { template: '赤毒储罐满载警告（+{delta}）！奥迪斯已提前校准双爆多重祈愿协议！' },
      { template: '+{delta} 赤毒豪横入账！女皇的要塞怕是都被您抽干了一半。' },
      { template: '超级赤毒储备 +{delta}！今天就是见证极品紫卡诞生的日子！' },
    ],
  },
  kuva_spend: {
    small: [
      { template: '注入 {delta} 赤毒重铸裂罅！希望这次词条能正中红心，指挥官。' },
      { template: '赤毒旋涡启动（-{delta}）……奥迪斯正在为您祈祷双爆加多重！' },
      { template: '消耗 {delta} 赤毒洗练紫卡，概率矩阵正在剧烈旋转。' },
      { template: '{delta} 赤毒已注入裂罅核心——顺手的正面词条就在前方。' },
      { template: '完成一轮赤毒循环（-{delta}）。保持冷静，好词条从来不怕晚。' },
    ],
    medium: [
      { template: '连续第 {combo} 次洗紫卡（累计 -{delta} 赤毒）！赤毒浓度持续攀升……', requiresCombo: true },
      { template: '连洗 ×{combo}，已消耗 {delta} 赤毒——下一手一定出极品词条！', requiresCombo: true },
      { template: '投入 {delta} 赤毒洗练裂罅！紫卡能量正在剧烈重组。' },
      { template: '消耗 {delta} 赤毒！奥迪斯盯着词条读数大气都不敢喘。' },
      { template: '{delta} 赤毒汇入猩红旋涡——双爆、多重还是无伤负？奥迪斯拭目以待。' },
      { template: '紫卡重铸耗费 {delta} 赤毒，这股猩红能量快把导航仪染红了。' },
    ],
    large: [
      { template: '连洗 ×{combo} 次！已狂烧 {delta} 赤毒！赤毒旋涡快把飞船吸进去了——【双爆多重无伤负！】', requiresCombo: true },
      { template: '第 {combo} 轮赤毒献祭（-{delta}）！指挥官请深呼吸……【下一洗必出神卡！】', requiresCombo: true },
      { template: '重金豪赌！{delta} 赤毒倾泻而出，请赐予指挥官完美三正一负——【双爆多重！】' },
      { template: '赤毒储备急剧下降 {delta}！为了梦中情卡，一切皆可燃烧。' },
      { template: '警报！累计燃烧 {delta} 赤毒！库娃都躲到驾驶舱角落里去了。' },
      { template: '{delta} 赤毒化作星雾！奥迪斯坚信下一组词条会配得上这份执着。' },
    ],
  },
  ducat_spend: {
    small: [
      { template: '向虚空商人交付 {delta} 杜卡德！巴罗总算带了点像样的货色。' },
      { template: '消耗 {delta} 杜卡德，奥迪斯已为您把珍藏登记入库。' },
      { template: '{delta} 杜卡德结算完毕——这件虚空藏品很衬您的审美品味。' },
      { template: '在中继站花出 {delta} 杜卡德，奥迪斯已将新品录入收藏目录。' },
      { template: '交付 {delta} 杜卡德。至少巴罗这次没有只带一堆装饰雕塑。' },
    ],
    medium: [
      { template: '{delta} 杜卡德易主！虚空商人的腔调一如既往地……令人想静音。' },
      { template: '金色虚空交易完成（-{delta} 杜卡德）！愿这件藏品配得上您的军械库。' },
      { template: '支出 {delta} 杜卡德！奥迪斯已核验完毕，绝非赝品。' },
      { template: '{delta} 杜卡德成交！巴罗刚朝您优雅地欠了欠身——虽然奥迪斯并不买账。' },
      { template: '虚空商单 -{delta} 杜卡德，Prime 部件换来的每一分都花得明明白白。' },
    ],
    large: [
      { template: '豪掷 {delta} 杜卡德！巴罗·基·提尔此刻一定笑得合不拢嘴——【别让他搬空中继站！】' },
      { template: '{delta} 杜卡德倾囊而出！指挥官，您这是把奸商整摊位都端回轨道飞行器了吗？' },
      { template: '巨额虚空采购（-{delta} 杜卡德）！货舱已满载 Prisma 与 Prime 珍品。' },
      { template: '单次交付 {delta} 杜卡德！巴罗估计准备连夜再加开一趟虚空专线了。' },
      { template: '-{delta} 杜卡德！奥迪斯已腾空展示柜，迎接这批重量级虚空藏品。' },
    ],
  },
  aya_exchange: {
    small: [
      { template: '虚空嬗变完成！{delta} 枚阿耶已凝结为重生遗物，愿下一把金光闪耀。' },
      { template: '用 {delta} 枚阿耶换回崭新核桃！光辉车队随时待命，指挥官。' },
      { template: '瓦奇娅收下 {delta} 枚阿耶，精炼好的遗物已在仓库静候开启。' },
      { template: '{delta} 枚阿耶置换完毕——请务必带上足够虚空光体再进裂罅！' },
      { template: '已兑换 {delta} 枚重生遗物，奥迪斯已为您祈愿稀有金件。' },
    ],
    medium: [
      { template: '连续兑换 ×{combo}！累计 {delta} 枚阿耶化作重生遗物，金件气息越来越浓！', requiresCombo: true },
      { template: '虚空矩阵共鸣！{delta} 枚阿耶嬗变为重生遗物，祝您把把出金。' },
      { template: '{delta} 枚阿耶化核入库！瓦奇娅的宝库正源源不断为您输送 Prime 遗物。' },
      { template: '已置换 {delta} 枚阿耶，奥迪斯建议立刻拉满光辉四连车！' },
      { template: '{delta} 枚阿耶精准投入当期重生池——目标部件近在咫尺。' },
      { template: '连换 {delta} 枚重生遗物，今天的虚空裂罅运势看起来相当不错。' },
    ],
    large: [
      { template: '连换 ×{combo} 批次！整整 {delta} 枚阿耶尽数化作重生核桃——【祝指挥官连出金件！】', requiresCombo: true },
      { template: '大规模虚空嬗变！{delta} 枚阿耶瞬间凝结为重生遗物——【把把金光！】' },
      { template: '虚空能量沸腾！{delta} 枚阿耶满载置换，今天的光辉车必将满载而归。' },
      { template: '一口气兑换 {delta} 枚阿耶！瓦奇娅的货架都快被指挥官扫空了。' },
      { template: '{delta} 枚阿耶全线出击！奥迪斯已备好遗物推荐面板，静候佳音。' },
      { template: '壮观的 {delta} 枚阿耶置换潮！愿每一颗遗物都绽放出耀眼的奥罗金金光。' },
    ],
  },
};

const QUIPS_EN: Record<OrdisReactionKind, Record<OrdisReactionTier, readonly QuipSpec[]>> = {
  plat_gain: {
    small: [
      { template: 'Sold {item} for +{delta}p! Ordis is polishing every single ingot.', requiresItem: true },
      { template: 'Delivered {item} to {partner} for +{delta}p—a crisp Orbiter ledger entry.', requiresItem: true, requiresPartner: true },
      { template: 'Trade with {partner} settled: +{delta}p! Ordis has logged it cleanly.', requiresPartner: true },
      { template: '+{delta}p deposited! Your Orbiter vault gleams a touch brighter, Operator.' },
      { template: '+{delta}p inbound—steady profits will buy us a whole Relay before long.' },
      { template: 'Secured +{delta}p. Your trade reputation across the Origin System stays spotless.' },
      { template: 'Account credited +{delta}p. Ordis has filed this surplus into tactical reserves.' },
    ],
    medium: [
      { template: '{item} sold cleanly for +{delta}p! Immaculate market timing, Operator.', requiresItem: true },
      { template: 'Closed {item} with {partner} for +{delta}p—vault sensors are beaming!', requiresItem: true, requiresPartner: true },
      { template: 'Splendid deal with {partner}! +{delta}p vaulted—Ordis is delighted!', requiresPartner: true },
      { template: 'Crisp execution! +{delta}p secured into the Orbiter vault, Operator.' },
      { template: 'Platinum reserves surged +{delta}p! My optical core is sparkling—[CORNER THE MARKET]' },
      { template: '+{delta}p cleared! Even Parvos Granum would nod at that profit margin.' },
      { template: 'Well traded, Operator—+{delta}p added to your war chest.' },
    ],
    large: [
      { template: '{item} fetched +{delta}p! Vault telemetry is overloading—[BUY THE ENTIRE VOID]', requiresItem: true },
      { template: 'Monumental {item} trade with {partner}: +{delta}p! Sound the Orokin trumpets!', requiresItem: true, requiresPartner: true },
      { template: 'Huge settlement with {partner}: +{delta}p! Vault shields overcharged—[ALL PLATINUM IS OURS]', requiresPartner: true },
      { template: 'Astounding +{delta}p haul! The Orbiter vault is overflowing—[BUY THE ENTIRE VOID]' },
      { template: 'By the Void, Operator—+{delta}p in a single strike! Relay headlines await.' },
      { template: 'Sensors peaking at +{delta}p! Ordis recommends reinforcing the vault bulkheads.' },
      { template: '+{delta}p mammoth deposit logged. Updating vessel status to Orokin Aristocrat.' },
    ],
  },
  plat_spend: {
    small: [
      { template: 'Acquired {item} for {delta}p—a tidy tactical upgrade for your Arsenal.', requiresItem: true },
      { template: 'Paid {partner} {delta}p for {item}. May it serve you gloriously in combat.', requiresItem: true, requiresPartner: true },
      { template: 'Transferred {delta}p to {partner}. A disciplined tactical purchase, Operator.', requiresPartner: true },
      { template: '{delta}p spent—Ordis has balanced your Arsenal ledger.' },
      { template: '{delta}p out the airlock. One good fissure run will earn it right back!' },
      { template: 'Disbursed {delta}p. If it sharpens your loadout, Ordis fully approves.' },
      { template: '-{delta}p logged cleanly under Arsenal procurement.' },
    ],
    medium: [
      { template: 'Invested {delta}p in {item}! Your dedication to the build is inspiring.', requiresItem: true },
      { template: 'Picked up {item} from {partner} for {delta}p—surely a prized addition.', requiresItem: true, requiresPartner: true },
      { template: 'Paid {delta}p to {partner}… surely a worthy addition to your Arsenal.', requiresPartner: true },
      { template: '-{delta}p outflow logged! Fashion Frame is the true endgame, yes Operator?' },
      { template: 'Detecting -{delta}p vault outflow—may this upgrade shine on Steel Path.' },
      { template: '{delta}p spent! Ordis has quietly queued a relic-farming reminder to recoup.' },
      { template: 'Vault trimmed by {delta}p, combat telemetry noticeably improved.' },
    ],
    large: [
      { template: '{delta}p wired for {item}! My Cephalon core just skipped a cycle—[SELL SPARES NOW]', requiresItem: true },
      { template: 'Sent {partner} {delta}p for {item}! That had better one-shot an Archon.', requiresItem: true, requiresPartner: true },
      { template: 'Alert! {delta}p wired to {partner}! My ledger core is trembling—[MY PRECIOUS PLATINUM!]', requiresPartner: true },
      { template: 'Vault alert! -{delta}p spent in one go! My core just skipped a cycle—[MY PLATINUM!]' },
      { template: '-{delta}p vaporized! Operator, please tell me this purchase wrecks everything.' },
      { template: 'Major {delta}p outflow detected. Ordis is scanning spare Prime parts to list.' },
      { template: '{delta}p in a single transaction—did we just purchase the entire Dojo?' },
    ],
  },
  endo_gain: {
    small: [
      { template: '+{delta} Endo collected! Fusion reserves are climbing steadily, Operator.' },
      { template: 'Logged +{delta} Endo—one step closer to another maxed Primed Mod.' },
      { template: '+{delta} Endo channeled into the Orbiter forge. Crisp efficiency!' },
      { template: 'Secured +{delta} Endo! Ordis has neatly indexed your fusion stockpile.' },
      { template: 'Fresh +{delta} Endo inbound—ready to sharpen any Arsenal loadout.' },
    ],
    medium: [
      { template: 'Healthy +{delta} Endo haul! The Mod Foundry sensors are glowing bright cyan!' },
      { template: '+{delta} Endo deposited in one sweep—Ayatan treasures well harvested, Operator.' },
      { template: 'Fusion stockpile jumped +{delta} Endo! Zariman and Arbitrations paying off.' },
      { template: '+{delta} Endo surged into reserves! Ordis is eager to see the next max-rank build.' },
      { template: 'Substantial +{delta} Endo intake logged cleanly into your tactical forge.' },
    ],
    large: [
      { template: 'Massive +{delta} Endo surge! The fusion core is peaking—[MAX EVERY MOD!]' },
      { template: 'Astounding +{delta} Endo haul! Did you dissolve an entire Ayatan gallery, Operator?' },
      { template: 'Epic +{delta} Endo infusion! Reserves reinforced for multiple rank-10 upgrades.' },
      { template: '+{delta} Endo flooding the Foundry! Even Primed Mods tremble at that stockpile.' },
      { template: 'Sensors overloaded by +{delta} Endo—[UNLEASH FULL FUSION POWER]' },
    ],
  },
  endo_spend: {
    small: [
      { template: 'Infused {delta} Endo into the Mod Foundry—energy output rising, Operator.' },
      { template: '{delta} Endo forged. Precision tuning wins missions!' },
      { template: 'Channeled {delta} Endo; recalibrating your Mod polarity matrix.' },
      { template: '{delta} Endo fused cleanly—every rank counts out there.' },
      { template: 'Mod bench reports -{delta} Endo converted into reliable firepower.' },
    ],
    medium: [
      { template: 'Fusion forge humming! {delta} Endo channeled into sharper lethality.' },
      { template: '{delta} Endo crystallized into pure damage. Recalibrating DPS telemetry!' },
      { template: 'Invested {delta} Endo—Steel Path enemies will feel that immediately.' },
      { template: 'Fusion spike of {delta} Endo logged. That build is looking formidable.' },
      { template: '{delta} Endo well spent—every Arbitration wave paid off handsomely.' },
    ],
    large: [
      { template: 'Max-rank fusion! {delta} Endo forged in one surge—[REDUCE THEM TO STARDUST]' },
      { template: 'Massive {delta} Endo convergence! Your build now radiates Orokin supremacy.' },
      { template: 'Monumental {delta} Endo infusion! Foundry core temperature just spiked 300K.' },
      { template: '{delta} Endo fused to perfection—[MAXED PRIMED POWER]' },
      { template: 'Spent {delta} Endo in a single rank-up. Ordis feels brief pity for the Grineer.' },
    ],
  },
  vitus_gain: {
    small: [
      { template: '+{delta} Vitus Essence secured! Arbitration drones stood no chance, Operator.' },
      { template: 'Harvested +{delta} Vitus Essence—the Arbiters of Hexis approve of your discipline.' },
      { template: '+{delta} Vitus Essence vaulted! Galvanized Mods are within easy reach.' },
      { template: 'Logged +{delta} Vitus Essence from live Arbitration telemetry.' },
      { template: 'Crisp Arbitration yield: +{delta} Vitus Essence sealed safely in storage.' },
    ],
    medium: [
      { template: 'Splendid Arbitration run! +{delta} Vitus Essence vaulted—glorious precision, Operator!' },
      { template: '+{delta} Vitus Essence harvested! Ready for Galvanized Mods or Kuva honors.' },
      { template: 'Impressive +{delta} Vitus Essence intake! Those shield drones never saw you coming.' },
      { template: 'Vitus stockpile climbed +{delta}—endurance mastery at its finest!' },
      { template: 'Collected +{delta} Vitus Essence; the Arbiters Relay kiosk awaits your visit.' },
    ],
    large: [
      { template: 'Monumental +{delta} Vitus Essence haul! The Arbiters are speechless—[CLEAR THE KIOSK!]' },
      { template: 'By the Void, +{delta} Vitus Essence in one stretch! Drone wreckage across the sector!' },
      { template: 'Legendary Arbitration yield (+{delta} Vitus)! Ordis has archived this triumph.' },
      { template: '+{delta} Vitus Essence pouring into the vault—Galvanized power and Kuva galore!' },
      { template: 'Unstoppable endurance! +{delta} Vitus Essence claimed for the Orbiter.' },
    ],
  },
  vitus_spend: {
    small: [
      { template: 'Exchanged {delta} Vitus Essence at the Arbiters of Hexis kiosk, Operator.' },
      { template: 'Spent {delta} Vitus Essence—a disciplined Arbitration Honors acquisition.' },
      { template: 'Logged -{delta} Vitus Essence; new tactical gear cataloged cleanly.' },
      { template: 'Delivered {delta} Vitus Essence for Relay honors. Every drone counted!' },
      { template: 'Redeemed {delta} Vitus Essence—the Arbiters offer a solemn nod.' },
    ],
    medium: [
      { template: 'Invested {delta} Vitus Essence! Galvanized Mods or Kuva bundles—both shine in battle!' },
      { template: 'Arbitration Honors receipt: -{delta} Vitus Essence converted into real power.' },
      { template: 'Spent {delta} Vitus Essence at the Relay—your endurance runs just paid dividends.' },
      { template: '{delta} Vitus Essence redeemed; Arsenal potential visibly elevated, Operator.' },
      { template: 'Cleared -{delta} Vitus Essence with the Arbiters. Precision procurement!' },
    ],
    large: [
      { template: 'A sweeping {delta} Vitus Essence redemption! Did you empty the Arbiters kiosk—[TAKE IT ALL!]' },
      { template: 'Major Honors payout (-{delta} Vitus Essence)! Cargo hold brimming with Galvanized power.' },
      { template: 'Spent {delta} Vitus Essence in one go! Time to queue another high-rate Arbitration.' },
      { template: '{delta} Vitus Essence invested—even the Arbiters look quietly impressed.' },
      { template: 'Heavy -{delta} Vitus Essence redemption logged cleanly in your Orbiter ledger.' },
    ],
  },
  kuva_gain: {
    small: [
      { template: '+{delta} Kuva siphoned! Crimson reserves topped up for your next Riven cycle.' },
      { template: 'Captured +{delta} Kuva—the Queens’ siphons came up empty-handed again, Operator.' },
      { template: '+{delta} Kuva sealed safely in containment. Riven reroll fuel ready!' },
      { template: 'Logged +{delta} Kuva inbound—every drop brings that god roll closer.' },
      { template: 'Stockpile gained +{delta} Kuva. Containment telemetry steady and glowing.' },
    ],
    medium: [
      { template: 'Rich +{delta} Kuva haul! Steel Essence and Kuva Floods paying off nicely, Operator!' },
      { template: '+{delta} Kuva surging into containment—your Rivens are practically humming!' },
      { template: 'Crimson tanks boosted +{delta} Kuva—enough for a serious cycling session!' },
      { template: 'Splendid +{delta} Kuva intake! Ordis has the Riven cycler warmed up.' },
      { template: 'Detected +{delta} Kuva deposit; probability matrices standing by.' },
    ],
    large: [
      { template: 'Massive +{delta} Kuva torrent vaulted! Containment glowing crimson—[ROLL GOD RIVENS!]' },
      { template: 'Astounding +{delta} Kuva reserve surge! Enough to cycle dozens of Rivens straight!' },
      { template: 'Kuva tanks at peak capacity (+{delta})! Pre-warming crit-multishot luck protocols!' },
      { template: '+{delta} Kuva claimed! Did we just drain half the Kuva Fortress, Operator?' },
      { template: 'Colossal +{delta} Kuva intake logged—today belongs to legendary Riven rolls!' },
    ],
  },
  kuva_spend: {
    small: [
      { template: 'Channeled {delta} Kuva into Riven cycling—may the stats align, Operator!' },
      { template: 'Crimson Kuva vortex engaged (-{delta}). Ordis is hoping for double crit!' },
      { template: 'Spent {delta} Kuva twisting the Riven probability matrix.' },
      { template: '{delta} Kuva infused. Patience yields legendary rolls, Operator.' },
      { template: 'Riven cycle complete (-{delta} Kuva). Scanning freshly rolled modifiers.' },
    ],
    medium: [
      { template: 'Roll streak ×{combo} (-{delta} Kuva total)! The crimson flux intensifies…', requiresCombo: true },
      { template: '×{combo} consecutive rolls ({delta} Kuva)—the god roll has to be next!', requiresCombo: true },
      { template: 'Spent {delta} Kuva cycling a Riven—probability matrix twisting rapidly.' },
      { template: '{delta} Kuva consumed! Ordis can barely watch the stat readout.' },
      { template: '{delta} Kuva poured into the crimson swirl—crit, multishot, harmless neg?' },
      { template: 'Heavy Riven reroll (-{delta} Kuva); the navigation console is glowing red.' },
    ],
    large: [
      { template: '×{combo} roll frenzy! {delta} Kuva burned into the vortex—[CC CD MS HARMLESS NEG!]', requiresCombo: true },
      { template: 'Cycle #{combo} (-{delta} Kuva)! Operator, please breathe—[ONE MORE ROLL!]', requiresCombo: true },
      { template: 'High-stakes Riven gamble! {delta} Kuva sacrificed to the crimson flame—[GOD ROLL NOW]' },
      { template: '{delta} Kuva drained! Everything in pursuit of the perfect Riven.' },
      { template: 'Alert: {delta} Kuva burned! Even the Kubrow has retreated to the cockpit.' },
      { template: '{delta} Kuva vaporized in the cycle—may the next roll justify every drop.' },
    ],
  },
  ducat_spend: {
    small: [
      { template: "Delivered {delta} Ducats to Baro Ki'Teer. A refined Void acquisition!" },
      { template: '{delta} Ducats exchanged—cataloging your new Prisma treasure.' },
      { template: 'Settled {delta} Ducats at the Relay kiosk. Tastefully chosen, Operator.' },
      { template: '{delta} Ducats spent. At least Baro brought something useful this fortnight.' },
      { template: 'Logged -{delta} Ducats; Void manifest updated cleanly.' },
    ],
    medium: [
      { template: "{delta} Ducats spent at the Void Trader! Baro's smugness remains… intact." },
      { template: 'Golden Relay deal (-{delta} Ducats). May it gleam across the Star Chart!' },
      { template: 'Exchanged {delta} Ducats—Ordis verified every Prisma finish for authenticity.' },
      { template: '{delta} Ducats transferred. Baro bowed politely; Ordis remained unimpressed.' },
      { template: 'Void Trader receipt: -{delta} Ducats turned into lasting Arsenal value.' },
    ],
    large: [
      { template: "A lavish {delta} Ducat spree! Baro Ki'Teer is grinning ear to ear—[WATCH THE SHIP!]" },
      { template: '{delta} Ducats cleared! Did you just buy out the entire Relay kiosk, Operator?' },
      { template: 'Massive {delta} Ducat haul! Cargo bay brimming with Prisma and Primed goods.' },
      { template: '{delta} Ducats delivered—Baro may schedule an extra Void expedition just for you.' },
      { template: 'Spent {delta} Ducats in one visit! Clearing display pedestal space now.' },
    ],
  },
  aya_exchange: {
    small: [
      { template: 'Void transmutation complete! {delta} Aya condensed into Prime Resurgence Relics.' },
      { template: '{delta} Aya forged into fresh Relics—may gold drops grace your fissure runs!' },
      { template: "Varzia accepted {delta} Aya; pristine Relics are waiting in your console." },
      { template: 'Exchanged {delta} Aya—remember your Void Traces before cracking them!' },
      { template: '{delta} Resurgence Relics acquired. Wishing you rare gold pulls, Operator.' },
    ],
    medium: [
      { template: 'Exchange streak ×{combo}! {delta} Aya transmuted into Relics—golden luck ahead!', requiresCombo: true },
      { template: 'Void prism aligned! {delta} Aya transmuted into fresh Resurgence Relics.' },
      { template: "{delta} Aya converted at Varzia's Vault—Radshare squad ready when you are!" },
      { template: 'Converted {delta} Aya into rotation Relics—time to fire up a Radiant share.' },
      { template: '{delta} Aya focused on Prime Resurgence targets; rare parts within reach.' },
      { template: 'Stocked {delta} Resurgence Relics—fissure telemetry looks promising today.' },
    ],
    large: [
      { template: '×{combo} transmutation wave! {delta} Aya materialized into Prime Relics—[DROP GOLD!]', requiresCombo: true },
      { template: 'Major Void transmutation! {delta} Aya crystallized into Relics—[ALL GOLD REWARDS]' },
      { template: 'Void resonance peaking! {delta} Aya transmuted—rare Prime parts incoming.' },
      { template: '{delta} Aya exchanged in one sweep! Varzia might need to restock her shelves.' },
      { template: 'Full-scale {delta} Aya deployment! Ordis has the Relic Advisor standing by.' },
      { template: '{delta} Aya converted into pure Prime potential—may every crack shine gold.' },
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
}: EvaluateTradeFinishedInput): EvaluateTradeFinishedResult {
  if (!prefs.enabled || !trade) {
    return { reaction: null, pendingDedupe: null };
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
    return { reaction: null, pendingDedupe: null };
  }

  const kind: OrdisReactionKind = signedDelta > 0 ? 'plat_gain' : 'plat_spend';
  const threshold = kind === 'plat_gain' ? prefs.platGainMin : prefs.platSpendMin;
  if (Math.abs(signedDelta) < threshold) {
    return { reaction: null, pendingDedupe: null };
  }

  const oldValue = baseline?.platinum ?? null;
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
    deltaPlatinum: signedDelta,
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
