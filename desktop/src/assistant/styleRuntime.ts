import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { native } from '../api.ts';
import type { OrdisEmotionMood } from '../ordisEmotionModel.ts';
import type { WikiLanguage } from '../wiki.ts';
import type { ModelCapabilityTier } from './agentNative/modelElasticProfileModel.ts';
import type { AssistantAmbientContext, AssistantSurface } from './promptModel.ts';
import {
  buildBuiltInSeedQuoteInputs,
  countCadenceChars,
  extractGlitchSpan,
  formatStyleReferenceBlock,
  inferRhetoricPattern,
  isSuspiciousStyleQuote,
  normalizeQuoteForHash,
  planStyleRetrieval,
  rankLocalFallbackStyleQuotes,
  sanitizeStyleQuoteText,
  selectDiverseStyleHits,
  type OrdisStyleQuote,
  type StyleQuoteSearchHit,
  type StyleQuoteSource,
  type StyleQuoteUpsertInput,
  type StyleRhetoricPattern,
  type StyleSceneTag,
} from './styleCorpusModel.ts';
import {
  normalizeStyleProfileId,
  resolveStyleProfile,
  type PersonaStyleProfile,
  type StyleProfileId,
  type StyleProfileOverrideRecord,
} from './styleProfileModel.ts';
import type { StyleReflectionRecord } from './styleReflectionModel.ts';

const FALLBACK_QUOTES_KEY_PREFIX = 'tennoledger.ordis-style-quotes.v1';
const hydratedSeedKeys = new Set<string>();

function fallbackStorageKey(scope: string | null | undefined, profileId: string, lang: WikiLanguage): string {
  const safeScope = (scope ?? 'default').trim() || 'default';
  return `${FALLBACK_QUOTES_KEY_PREFIX}:${safeScope}:${profileId}:${lang}`;
}

function readFallbackQuotes(
  scope: string | null | undefined,
  profileId: StyleProfileId,
  lang: WikiLanguage,
): OrdisStyleQuote[] {
  try {
    const raw = typeof localStorage !== 'undefined'
      ? localStorage.getItem(fallbackStorageKey(scope, profileId, lang))
      : null;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OrdisStyleQuote[]) : [];
  } catch {
    return [];
  }
}

function writeFallbackQuotes(
  scope: string | null | undefined,
  profileId: StyleProfileId,
  lang: WikiLanguage,
  quotes: readonly OrdisStyleQuote[],
): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(fallbackStorageKey(scope, profileId, lang), JSON.stringify(quotes));
    }
  } catch {
    // Ignore storage quota errors in browser fallback mode.
  }
}

function hashNormalizedQuote(normalized: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0')
  );
}

function materializeFallbackQuote(
  scope: string | null | undefined,
  input: StyleQuoteUpsertInput,
): OrdisStyleQuote {
  const now = Date.now();
  const cleanText = sanitizeStyleQuoteText(input.cleanText ?? input.rawText);
  const glitchSpan = input.glitchSpan !== undefined ? input.glitchSpan : extractGlitchSpan(cleanText);
  const norm = normalizeQuoteForHash(cleanText);
  const hash = hashNormalizedQuote(norm);
  return {
    id: input.id ?? `sq_${hash.slice(0, 12)}`,
    accountScope: input.source === 'seed' ? '__global__' : (scope ?? 'default'),
    styleProfileId: normalizeStyleProfileId(input.styleProfileId),
    lang: input.lang,
    source: input.source,
    rawText: sanitizeStyleQuoteText(input.rawText),
    cleanText,
    glitchSpan,
    rhetoricPattern: input.rhetoricPattern ?? inferRhetoricPattern(cleanText, glitchSpan),
    sceneTag: input.sceneTag ?? 'orbiter_idle',
    moodTag: input.moodTag ?? 'idle',
    cadenceChars: countCadenceChars(cleanText),
    hasGlitch: Boolean(glitchSpan),
    ocrConfidence: input.ocrConfidence ?? null,
    qualityScore: input.qualityScore ?? (input.source === 'seed' ? 0.92 : 0.8),
    seenCount: 1,
    enabled: input.enabled ?? true,
    userPinned: input.userPinned ?? false,
    contentHash: hash,
    firstSeenAtMs: now,
    lastSeenAtMs: now,
  };
}

export async function ensureStyleSeedQuotesHydrated(
  accountScope: string | null | undefined,
  styleProfileId: StyleProfileId,
  lang: WikiLanguage,
): Promise<void> {
  const safeId = normalizeStyleProfileId(styleProfileId);
  const key = `${accountScope ?? 'default'}:${safeId}:${lang}`;
  if (hydratedSeedKeys.has(key)) return;

  const seeds = buildBuiltInSeedQuoteInputs(safeId, lang);
  if (seeds.length === 0) {
    hydratedSeedKeys.add(key);
    return;
  }

  if (native) {
    try {
      await invoke<number>('ordis_style_seed_quotes', {
        scope: accountScope ?? null,
        quotes: seeds,
      });
      hydratedSeedKeys.add(key);
      return;
    } catch {
      return;
    }
  }

  const existing = readFallbackQuotes(accountScope, safeId, lang);
  const byHash = new Map(existing.map(q => [q.contentHash, q]));
  let changed = false;
  for (const seed of seeds) {
    const mat = materializeFallbackQuote(accountScope, seed);
    if (!byHash.has(mat.contentHash)) {
      byHash.set(mat.contentHash, mat);
      changed = true;
    }
  }
  if (changed) {
    writeFallbackQuotes(accountScope, safeId, lang, [...byHash.values()]);
  }
  hydratedSeedKeys.add(key);
}

export async function loadStyleProfileOverride(
  accountScope: string | null | undefined,
  profileId: StyleProfileId,
  lang: WikiLanguage,
): Promise<StyleProfileOverrideRecord | null> {
  if (!native) return null;
  try {
    return await invoke<StyleProfileOverrideRecord | null>('ordis_style_profile_get', {
      scope: accountScope ?? null,
      profileId: normalizeStyleProfileId(profileId),
      lang,
    });
  } catch {
    return null;
  }
}

export async function resolveActiveStyleProfile(params: {
  accountScope?: string | null;
  personaOrProfileId?: StyleProfileId | string | null;
  lang: WikiLanguage;
}): Promise<PersonaStyleProfile> {
  const safeId = normalizeStyleProfileId(params.personaOrProfileId);
  const override = await loadStyleProfileOverride(params.accountScope, safeId, params.lang);
  return resolveStyleProfile(safeId, override);
}

export async function upsertStyleQuote(
  accountScope: string | null | undefined,
  input: StyleQuoteUpsertInput,
): Promise<OrdisStyleQuote | null> {
  const cleanText = sanitizeStyleQuoteText(input.cleanText ?? input.rawText);
  if (isSuspiciousStyleQuote(cleanText)) return null;
  const glitchSpan = input.glitchSpan !== undefined ? input.glitchSpan : extractGlitchSpan(cleanText);
  const normalizedInput: StyleQuoteUpsertInput = {
    ...input,
    styleProfileId: normalizeStyleProfileId(input.styleProfileId),
    rawText: sanitizeStyleQuoteText(input.rawText),
    cleanText,
    glitchSpan,
    rhetoricPattern: input.rhetoricPattern ?? inferRhetoricPattern(cleanText, glitchSpan),
  };

  if (native) {
    try {
      return await invoke<OrdisStyleQuote>('ordis_style_upsert_quote', {
        scope: accountScope ?? null,
        quote: normalizedInput,
      });
    } catch {
      return null;
    }
  }

  const existing = readFallbackQuotes(accountScope, normalizedInput.styleProfileId, normalizedInput.lang);
  const mat = materializeFallbackQuote(accountScope, normalizedInput);
  const idx = existing.findIndex(q => q.contentHash === mat.contentHash);
  if (idx >= 0) {
    const updated: OrdisStyleQuote = {
      ...existing[idx],
      seenCount: existing[idx].seenCount + 1,
      lastSeenAtMs: Date.now(),
    };
    existing[idx] = updated;
    writeFallbackQuotes(accountScope, normalizedInput.styleProfileId, normalizedInput.lang, existing);
    return updated;
  }
  existing.push(mat);
  writeFallbackQuotes(accountScope, normalizedInput.styleProfileId, normalizedInput.lang, existing);
  return mat;
}

export async function searchStyleQuotes(params: {
  accountScope?: string | null;
  styleProfileId: StyleProfileId;
  lang: WikiLanguage;
  query: string;
  preferredScene?: StyleSceneTag | null;
  preferredMood?: OrdisEmotionMood | null;
  limit: number;
}): Promise<StyleQuoteSearchHit[]> {
  const safeId = normalizeStyleProfileId(params.styleProfileId);
  await ensureStyleSeedQuotesHydrated(params.accountScope, safeId, params.lang);

  if (native) {
    try {
      const hits = await invoke<StyleQuoteSearchHit[]>('ordis_style_search_quotes', {
        scope: params.accountScope ?? null,
        styleProfileId: safeId,
        lang: params.lang,
        query: params.query,
        preferredScene: params.preferredScene ?? null,
        preferredMood: params.preferredMood ?? null,
        limit: Math.max(params.limit * 3, 6),
      });
      return selectDiverseStyleHits(hits, params.limit);
    } catch {
      // Fall through to deterministic seed ranking if IPC fails.
    }
  }

  const localQuotes = readFallbackQuotes(params.accountScope, safeId, params.lang);
  const pool =
    localQuotes.length > 0
      ? localQuotes
      : buildBuiltInSeedQuoteInputs(safeId, params.lang).map(q =>
          materializeFallbackQuote(params.accountScope, q),
        );
  return rankLocalFallbackStyleQuotes({
    quotes: pool,
    query: params.query,
    preferredSceneTag: params.preferredScene,
    preferredMoodTag: params.preferredMood,
    limit: params.limit,
  });
}

export async function listStyleQuotes(params: {
  accountScope?: string | null;
  styleProfileId: StyleProfileId;
  lang: WikiLanguage;
  source?: StyleQuoteSource | null;
  limit?: number;
}): Promise<OrdisStyleQuote[]> {
  const safeId = normalizeStyleProfileId(params.styleProfileId);
  await ensureStyleSeedQuotesHydrated(params.accountScope, safeId, params.lang);
  if (native) {
    try {
      return await invoke<OrdisStyleQuote[]>('ordis_style_list_quotes', {
        scope: params.accountScope ?? null,
        styleProfileId: safeId,
        lang: params.lang,
        source: params.source ?? null,
        limit: params.limit ?? 200,
      });
    } catch {
      return [];
    }
  }
  const all = readFallbackQuotes(params.accountScope, safeId, params.lang);
  return params.source ? all.filter(q => q.source === params.source) : all;
}

export async function updateStyleQuote(
  accountScope: string | null | undefined,
  id: string,
  update: {
    enabled?: boolean;
    userPinned?: boolean;
    sceneTag?: StyleSceneTag;
    rhetoricPattern?: StyleRhetoricPattern;
  },
): Promise<boolean> {
  if (!native) return false;
  try {
    return await invoke<boolean>('ordis_style_update_quote', {
      scope: accountScope ?? null,
      id,
      update,
    });
  } catch {
    return false;
  }
}

export async function deleteStyleQuote(
  accountScope: string | null | undefined,
  id: string,
): Promise<boolean> {
  if (!native) return false;
  try {
    return await invoke<boolean>('ordis_style_delete_quote', {
      scope: accountScope ?? null,
      id,
    });
  } catch {
    return false;
  }
}

export async function listStyleReflections(params: {
  accountScope?: string | null;
  styleProfileId: StyleProfileId;
  lang: WikiLanguage;
  limit?: number;
}): Promise<StyleReflectionRecord[]> {
  if (!native) return [];
  try {
    return await invoke<StyleReflectionRecord[]>('ordis_style_reflection_list', {
      scope: params.accountScope ?? null,
      styleProfileId: normalizeStyleProfileId(params.styleProfileId),
      lang: params.lang,
      limit: params.limit ?? 20,
    });
  } catch {
    return [];
  }
}

export type SubtitleObserverStatus = {
  enabled: boolean;
  banterEnabled: boolean;
  styleProfileId: string;
  observerSpeaker: string;
  lang: WikiLanguage;
  visionConsentGranted: boolean;
  winrtOcrSupported: boolean;
  currentMissionPhase: string;
  totalCapturedSession: number;
  lastObservedText: string | null;
  lastObservedAtMs: number | null;
  lastErrorCode: string | null;
};

export type SubtitleObserverConfigInput = {
  enabled: boolean;
  banterEnabled?: boolean;
  styleProfileId?: StyleProfileId;
  observerSpeaker?: string;
  lang?: WikiLanguage;
  accountScope?: string | null;
};

export type SubtitleProbeResult = {
  ok: boolean;
  matchedPortrait: boolean;
  hasGlitchRed: boolean;
  rawOcrText: string;
  savedQuote: OrdisStyleQuote | null;
  reason: string;
};

export type ObservedQuotePayload = {
  quote: OrdisStyleQuote;
  isNew: boolean;
  banterEnabled: boolean;
  hasGlitchRed: boolean;
  trigger: string;
};

export async function saveStyleProfileOverride(
  accountScope: string | null | undefined,
  input: {
    profileId: StyleProfileId;
    displayName: string;
    lang: WikiLanguage;
    styleDnaVersion?: string;
    voiceRulesText: string;
    antiSlopJson?: string;
    enableStyleRag?: boolean;
    observerEnabled?: boolean;
    observerSpeaker?: string | null;
  },
): Promise<StyleProfileOverrideRecord | null> {
  if (!native) return null;
  try {
    return await invoke<StyleProfileOverrideRecord>('ordis_style_profile_upsert', {
      scope: accountScope ?? null,
      profile: input,
    });
  } catch {
    return null;
  }
}

export async function saveStyleReflection(
  accountScope: string | null | undefined,
  reflection: {
    id?: string;
    styleProfileId: StyleProfileId;
    lang: WikiLanguage;
    styleDnaVersion: string;
    observedQuoteCount: number;
    evaluatedReplyCount: number;
    metricsJson: string;
    aiSlopFindingsJson: string;
    proposedRulesJson: string;
    status?: 'draft' | 'applied' | 'dismissed';
  },
): Promise<StyleReflectionRecord | null> {
  if (!native) return null;
  try {
    return await invoke<StyleReflectionRecord>('ordis_style_reflection_save', {
      scope: accountScope ?? null,
      reflection,
    });
  } catch {
    return null;
  }
}

export async function getSubtitleObserverStatus(): Promise<SubtitleObserverStatus | null> {
  if (!native) return null;
  try {
    return await invoke<SubtitleObserverStatus>('ordis_style_observer_get_status');
  } catch {
    return null;
  }
}

export async function configureSubtitleObserver(
  config: SubtitleObserverConfigInput,
): Promise<SubtitleObserverStatus | null> {
  if (!native) return null;
  try {
    return await invoke<SubtitleObserverStatus>('ordis_style_observer_configure', {
      config,
    });
  } catch {
    return null;
  }
}

export async function probeSubtitleObserverNow(): Promise<SubtitleProbeResult> {
  if (!native) {
    return {
      ok: false,
      matchedPortrait: false,
      hasGlitchRed: false,
      rawOcrText: '',
      savedQuote: null,
      reason: 'desktop_only',
    };
  }
  return invoke<SubtitleProbeResult>('ordis_style_observer_probe_now');
}

export async function hydrateStyleObserverOnStartup(params: {
  accountScope?: string | null;
  personaOrProfileId?: StyleProfileId | string | null;
  lang: WikiLanguage;
}): Promise<SubtitleObserverStatus | null> {
  if (!native) return null;
  const profileId = normalizeStyleProfileId(params.personaOrProfileId);
  const override = await loadStyleProfileOverride(params.accountScope, profileId, params.lang);
  if (!override || !override.observerEnabled) {
    return getSubtitleObserverStatus();
  }
  return configureSubtitleObserver({
    enabled: true,
    styleProfileId: profileId,
    observerSpeaker: override.observerSpeaker ?? 'ordis',
    lang: params.lang,
    accountScope: params.accountScope ?? null,
  });
}

export function subscribeOrdisStyleUpdated(onUpdate: () => void): () => void {
  if (!native) return () => {};
  let active = true;
  const unlistenPromise = listen('ordis-style-updated', () => {
    if (active) onUpdate();
  });
  return () => {
    active = false;
    void unlistenPromise.then(fn => fn()).catch(() => {});
  };
}

export function subscribeOrdisQuoteObserved(
  onObserved: (payload: ObservedQuotePayload) => void,
): () => void {
  if (!native) return () => {};
  let active = true;
  const unlistenPromise = listen<ObservedQuotePayload>('ordis-quote-observed', event => {
    if (active && event.payload?.quote) {
      onObserved(event.payload);
    }
  });
  return () => {
    active = false;
    void unlistenPromise.then(fn => fn()).catch(() => {});
  };
}

export async function prepareOrdisStyleContext(params: {
  accountScope?: string | null;
  personaOrProfileId?: StyleProfileId | string | null;
  lang: WikiLanguage;
  query: string;
  sentimentHint?: 'positive' | 'negative' | 'neutral';
  ambient?: AssistantAmbientContext;
  surface?: AssistantSurface;
  elasticTier?: ModelCapabilityTier;
}): Promise<{
  styleProfile: PersonaStyleProfile;
  styleBlock: string;
  matchedQuotes: StyleQuoteSearchHit[];
}> {
  const styleProfile = await resolveActiveStyleProfile({
    accountScope: params.accountScope,
    personaOrProfileId: params.personaOrProfileId,
    lang: params.lang,
  });

  const plan = planStyleRetrieval({
    query: params.query,
    styleProfile,
    sentimentHint: params.sentimentHint,
    ambient: params.ambient,
    surface: params.surface,
    elasticTier: params.elasticTier,
  });

  if (!plan.shouldRetrieve || plan.limit <= 0) {
    return {
      styleProfile,
      styleBlock: '',
      matchedQuotes: [],
    };
  }

  const matchedQuotes = await searchStyleQuotes({
    accountScope: params.accountScope,
    styleProfileId: styleProfile.id,
    lang: params.lang,
    query: plan.searchQuery,
    preferredScene: plan.preferredSceneTag,
    preferredMood: plan.preferredMoodTag,
    limit: plan.limit,
  }).catch(() => []);

  const styleBlock = formatStyleReferenceBlock(matchedQuotes, params.lang, plan.maxChars);
  return {
    styleProfile,
    styleBlock,
    matchedQuotes,
  };
}
