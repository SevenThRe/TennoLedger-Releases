/**
 * Full-software TennoLedger capability hooks runtime for Ordis Agent.
 * Connects Ordis to Rust Tauri commands and frontend persistent stores
 * with tiered safety (direct safe execution vs. confirmed Tier-2 proposals).
 */
import { invoke } from '@tauri-apps/api/core';
import { emit } from '@tauri-apps/api/event';
import { native } from '../api.ts';
import { accountStorageKey, legacyScope, validAccountScope } from '../accountScopeModel.ts';
import {
  appPreferencesKey,
  parseAppPreferences,
  readAppPreferences,
  type AppPreferences,
} from '../appPreferencesModel.ts';
import {
  ASSISTANT_CONFIG_STORAGE_KEY,
  ASSISTANT_CONFIG_UPDATED_EVENT,
  ASSISTANT_PROFILES_STORAGE_KEY,
  getActiveAssistantProfile,
  parseStoredAssistantConfigStore,
  serializeAssistantConfigStore,
} from '../assistantConfigModel.ts';
import {
  ORDIS_IDLE_PREFS_EVENT,
  ORDIS_IDLE_PREFS_KEY,
  normalizeOrdisIdlePrefs,
  parseOrdisIdlePrefs,
  serializeOrdisIdlePrefs,
} from '../ordisIdleChatterModel.ts';
import {
  ORDIS_STATE_SYNC_EVENT,
  ORDIS_STORAGE_KEY,
  parseOrdisState,
  serializeOrdisState,
} from '../ordisModel.ts';
import {
  ORDIS_REACTION_PREFS_EVENT,
  ORDIS_REACTION_PREFS_KEY,
  normalizeOrdisReactionPreferences,
  parseOrdisReactionPreferences,
  serializeOrdisReactionPreferences,
} from '../ordisReactionModel.ts';
import {
  NATIVE_ORDIS_VOICE_PREFS_EVENT,
  ORDIS_VOICE_PREFS_EVENT,
  ORDIS_VOICE_PREFS_KEY,
  parseOrdisVoicePrefs,
  serializeOrdisVoicePrefs,
} from '../ordisVoiceModel.ts';
import {
  appearanceKey,
  languageKey,
  normalizeZoom,
  readAppearance,
  zoomKey,
} from '../settingsModel.ts';
import {
  parseTheme,
  readThemeLibrary,
  themeKey,
  themeLibraryKey,
  themePresets,
} from '../themeModel.ts';
import {
  APP_LANGUAGE_UPDATED_EVENT,
  APP_OPEN_ITEM_DETAIL_EVENT,
  ORDIS_UI_SPOTLIGHT_EVENT,
  ORDIS_UI_SPOTLIGHT_TAURI_EVENT,
  SAFE_DIRECT_APP_PREF_KEYS,
  formatVerifiedProposalRecordPreview,
  resolveExtendedRivenWeaponSlug,
  resolveOrdisSpotlightSelector,
  resolveProposalTargetId,
  type AppActionProposalOperation,
  type AppCapabilitiesHooks,
  type AppExportKind,
  type AppPreferencePatchInput,
  type ProposalTargetPreview,
  type RivenWeaponLookupContext,
  type WikiArticleSummaryResult,
} from './appCapabilitiesModel.ts';
import { fetchAssistantMarketSession } from '../assistantMarketRuntime.ts';
import { deleteSavedLoadout, listSavedLoadouts } from './loadoutRuntime.ts';
import {
  deleteOrdisGoal,
  listOrdisGoals,
  updateOrdisGoalStatus,
  upsertOrdisGoal,
} from './goalRuntime.ts';
import {
  deleteOrdisMemory,
  listOrdisMemories,
  searchOrdisMemoriesHybrid,
  upsertOrdisMemory,
} from './memoryRuntime.ts';
import { searchAssistantSessionsHybrid } from './sessionRuntime.ts';
import {
  ROUTINE_MANUAL_CHECKS_KEY,
  ROUTINE_PREFS_STORAGE_KEY,
} from '../routineModel.ts';
import { alecaRivenTag } from '../rivenMergedModel.ts';
import type { Wanted } from '../rivenModel.ts';
import type { MonitorConfig, RivenMonitorEngine } from '../rivenMonitorModel.ts';
import { isTodoHudOpen, openTodoHud, toggleTodoHud } from '../todoRuntime.ts';

const ROUTINE_SESSION_ACTIVITY_STORAGE_KEY = 'tennoledger.routineSessionActivity.v1';
const ROUTINE_MANUAL_SYNC_EVENT = 'tennoledger-routine-manual-sync';
const PERF_MONITOR_STORAGE_KEY_FALLBACK = 'tennoledger.perfMonitor.enabled';
const TRADE_INBOX_STORAGE_KEY = 'myframe.tradeInbox.v1';
const TRADE_INBOX_HANDLED_KEY = 'myframe.tradeInbox.handled.v1';
const VALID_ACCENTS = new Set(['violet', 'mint', 'blue']);
const SAFE_APP_PREF_KEY_SET = new Set<string>(SAFE_DIRECT_APP_PREF_KEYS);
const VALID_EXPORT_KINDS = new Set<AppExportKind>([
  'backup',
  'inventory',
  'arbitration-json',
  'stats-csv',
  'trades-csv',
]);

function sanitizeLoadoutScope(scope: string | null | undefined): string {
  const trimmed = (scope ?? '').trim();
  if (!trimmed) return 'default';
  return trimmed.replace(/[^a-zA-Z0-9._:-]/g, '_').slice(0, 96) || 'default';
}

function dispatchBrowserEvent(type: string, detail?: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    if (detail !== undefined && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent(type, { detail }));
    } else {
      window.dispatchEvent(new Event(type));
    }
  } catch {
    // Ignore non-browser test environments.
  }
}
const MELEE_ONLY_RIVEN_SLUGS = new Set([
  'chance_to_gain_combo_count',
  'chance_to_gain_extra_combo_count',
  'channeling_damage',
  'channeling_efficiency',
  'combo_duration',
  'critical_chance_on_slide_attack',
  'finisher_damage',
  'heavy_attack_wind_up_speed',
  'melee_damage_on_heavy_attack',
  'parry_angle',
  'range',
  'slam_attack_damage',
]);

function readJsonLocalStorage(key: string): unknown {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function generateSniperConfigId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sniper-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function buildMonitorConfigFromPatch(
  raw: Record<string, unknown>,
  existing?: MonitorConfig,
): MonitorConfig {
  const rawWanted = isPlainRecord(raw.wanted) ? raw.wanted : raw;
  const baseWanted: Wanted = existing
    ? structuredClone(existing.wanted)
    : {
        weaponSlug: '',
        required: [],
        optional: [],
        negative: '',
        maxPrice: null,
        maxRerolls: null,
        maxMastery: null,
      };

  const toStringArray = (value: unknown, fallback: string[]): string[] =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string').map(s => s.trim()).filter(Boolean)
      : fallback;

  const toNullableNumber = (value: unknown, fallback: number | null): number | null => {
    if (value === null) return null;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    return fallback;
  };

  const wanted: Wanted = {
    ...baseWanted,
    weaponSlug:
      typeof rawWanted.weaponSlug === 'string'
        ? rawWanted.weaponSlug.trim().toLowerCase()
        : baseWanted.weaponSlug,
    required: toStringArray(rawWanted.required, baseWanted.required),
    optional: toStringArray(rawWanted.optional, baseWanted.optional),
    negative:
      typeof rawWanted.negative === 'string'
        ? rawWanted.negative.trim()
        : baseWanted.negative,
    maxPrice: toNullableNumber(rawWanted.maxPrice, baseWanted.maxPrice),
    maxRerolls: toNullableNumber(rawWanted.maxRerolls, baseWanted.maxRerolls),
    maxMastery: toNullableNumber(rawWanted.maxMastery, baseWanted.maxMastery),
  };

  if ('minPrice' in rawWanted) {
    wanted.minPrice = toNullableNumber(rawWanted.minPrice, baseWanted.minPrice ?? null);
  }
  if ('minRerolls' in rawWanted) {
    wanted.minRerolls = toNullableNumber(rawWanted.minRerolls, baseWanted.minRerolls ?? null);
  }
  if ('minSimilarity' in rawWanted) {
    wanted.minSimilarity = toNullableNumber(rawWanted.minSimilarity, baseWanted.minSimilarity ?? null);
  }
  if (typeof rawWanted.negativeRequired === 'boolean') {
    wanted.negativeRequired = rawWanted.negativeRequired;
  }
  if (typeof rawWanted.negativeOptional === 'boolean') {
    wanted.negativeOptional = rawWanted.negativeOptional;
  }

  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : existing?.id ?? generateSniperConfigId();
  const name =
    typeof raw.name === 'string' && raw.name.trim()
      ? raw.name.trim()
      : existing?.name ?? wanted.weaponSlug;

  return {
    id,
    name,
    wanted,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : existing?.enabled ?? true,
    intervalSeconds:
      typeof raw.intervalSeconds === 'number' ? raw.intervalSeconds : existing?.intervalSeconds ?? 180,
    createdAt:
      typeof raw.createdAt === 'string' && raw.createdAt.trim()
        ? raw.createdAt.trim()
        : existing?.createdAt ?? new Date().toISOString(),
    notifySystem:
      typeof raw.notifySystem === 'boolean' ? raw.notifySystem : existing?.notifySystem ?? false,
  };
}

export function createAppCapabilitiesHooks(options: {
  accountScope?: string | null;
  forceNative?: boolean;
  invokeImpl?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  emitImpl?: (event: string, payload?: unknown) => Promise<void>;
  getRivenMonitorEngine?: () => RivenMonitorEngine | Promise<RivenMonitorEngine>;
  rivenLookupCtx?: RivenWeaponLookupContext;
  getRivenLookupCtx?: () => RivenWeaponLookupContext | undefined;
}): AppCapabilitiesHooks {
  const scope = options.accountScope ?? '';
  const isNative = options.forceNative ?? native;
  const invokeFn =
    options.invokeImpl ??
    (<T>(cmd: string, args?: Record<string, unknown>) => invoke<T>(cmd, args));
  const emitFn = options.emitImpl ?? ((event: string, payload?: unknown) => emit(event, payload));
  const getLookupCtx = (): RivenWeaponLookupContext | undefined =>
    options.getRivenLookupCtx?.() ?? options.rivenLookupCtx;
  const resolveRivenMonitorEngine = async (): Promise<RivenMonitorEngine> => {
    if (options.getRivenMonitorEngine) {
      return await options.getRivenMonitorEngine();
    }
    const mod = await import('../RivenMonitor.tsx');
    return mod.rivenMonitorEngine();
  };
  const manualKey = `${ROUTINE_MANUAL_CHECKS_KEY}:${scope || 'default'}`;
  const sessionKey = `${ROUTINE_SESSION_ACTIVITY_STORAGE_KEY}:${scope || 'default'}`;
  let ordisFloatHiddenState = false;

  return {
    async readInventoryChanges() {
      if (!isNative) return { available: false, changes: [] };
      return invokeFn('inventory_changes', { expectedScope: scope });
    },

    async readTradeInbox() {
      if (!isNative) return { available: false, trades: [] };
      const rows = await invokeFn<unknown[]>('game_recent_trade_finishes', { expectedScope: scope });
      return { available: true, trades: Array.isArray(rows) ? rows : [] };
    },

    async readRoutineState() {
      return {
        prefs: readJsonLocalStorage(ROUTINE_PREFS_STORAGE_KEY),
        manualChecks:
          readJsonLocalStorage(manualKey) ?? readJsonLocalStorage(ROUTINE_MANUAL_CHECKS_KEY) ?? {},
        sessionActivity: readJsonLocalStorage(sessionKey),
      };
    },

    async toggleRoutineCheck({ taskId, resetKey, done }) {
      const prev =
        (readJsonLocalStorage(manualKey) as Record<string, string> | null) ??
        (readJsonLocalStorage(ROUTINE_MANUAL_CHECKS_KEY) as Record<string, string> | null) ??
        {};
      const next = { ...prev };
      const key = resetKey?.trim() || new Date().toISOString().slice(0, 10);
      const shouldMark = done ?? next[taskId] !== key;
      if (shouldMark) {
        next[taskId] = key;
      } else {
        delete next[taskId];
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(manualKey, JSON.stringify(next));
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event(ROUTINE_MANUAL_SYNC_EVENT));
      }
      return { taskId, resetKey: key, done: shouldMark };
    },

    async syncInventory() {
      if (!isNative) {
        return { requested: false, reason: 'desktop_required' };
      }
      const requested = await invokeFn<boolean>('collector_request_refresh');
      const status = await invokeFn<Record<string, unknown>>('collector_status').catch(() => ({}));
      return { requested, status };
    },

    async controlWindow({ target, action, overlayKind }) {
      if (!isNative) {
        return { ok: false, desktopRequired: true, target, action };
      }
      if (target === 'todo_hud') {
        if (action === 'status') return { target, open: await isTodoHudOpen() };
        if (action === 'toggle') return { target, open: await toggleTodoHud() };
        if (action === 'hide') {
          await invokeFn('todo_hud_hide');
          return { target, open: false };
        }
        await openTodoHud();
        return { target, open: true };
      }
      if (target === 'arbitration_live') {
        if (action === 'hide') {
          await invokeFn('arbitration_hide_live');
          return { target, open: false };
        }
        if (action === 'status') {
          return (await invokeFn<Record<string, unknown>>('arbitration_capture_status', {
            expectedScope: scope,
          })) ?? {};
        }
        if (action === 'toggle') {
          const status =
            (await invokeFn<Record<string, unknown>>('arbitration_capture_status', {
              expectedScope: scope,
            })) ?? {};
          const currentlyVisible = Boolean(status.liveWindowVisible);
          if (currentlyVisible) {
            await invokeFn('arbitration_hide_live');
            return { target, open: false };
          }
          await invokeFn('arbitration_open_live');
          return { target, open: true };
        }
        await invokeFn('arbitration_open_live');
        return { target, open: true };
      }
      if (target === 'ordis_float') {
        const readOrdisHiddenState = (): boolean => {
          if (typeof localStorage !== 'undefined') {
            try {
              const raw = localStorage.getItem(ORDIS_STORAGE_KEY);
              if (raw !== null) return parseOrdisState(raw).hidden;
            } catch {
              // Ignore storage read error
            }
          }
          return ordisFloatHiddenState;
        };
        const setOrdisHiddenState = (hidden: boolean) => {
          ordisFloatHiddenState = hidden;
          let prev = parseOrdisState(null);
          if (typeof localStorage !== 'undefined') {
            try {
              prev = parseOrdisState(localStorage.getItem(ORDIS_STORAGE_KEY));
            } catch {
              // Ignore storage read error
            }
          }
          const next = { ...prev, hidden };
          if (typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(ORDIS_STORAGE_KEY, serializeOrdisState(next));
            } catch {
              // Ignore storage write error
            }
          }
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(ORDIS_STATE_SYNC_EVENT, { detail: next }));
          }
        };
        if (action === 'hide') {
          await invokeFn('ordis_float_hide');
          setOrdisHiddenState(true);
          return { target, open: false };
        }
        if (action === 'focus') {
          await invokeFn('ordis_float_focus');
          return { target, focused: true };
        }
        if (action === 'status') {
          return {
            target,
            open: !readOrdisHiddenState(),
            geometry: await invokeFn('ordis_float_geometry'),
          };
        }
        if (action === 'toggle') {
          const currentlyHidden = readOrdisHiddenState();
          if (currentlyHidden) {
            await invokeFn('ordis_float_show');
            setOrdisHiddenState(false);
            return { target, open: true };
          }
          await invokeFn('ordis_float_hide');
          setOrdisHiddenState(true);
          return { target, open: false };
        }
        await invokeFn('ordis_float_show');
        setOrdisHiddenState(false);
        return { target, open: true };
      }
      if (target === 'main_window') {
        if (action === 'open' || action === 'focus') {
          await invokeFn('app_focus_main_window');
          return { target, focused: true };
        }
        return {
          ok: false,
          target,
          action,
          error: `Action "${action}" is not supported for main_window; use "open" or "focus".`,
        };
      }
      if (target === 'overlay_preview') {
        const kind = overlayKind || 'relic-recommendations';
        await invokeFn('overlay_preview', { kind });
        return { target, overlayKind: kind, previewed: true };
      }
      return { target, action };
    },

    async readSystemStatus() {
      if (!isNative) {
        return { native: false };
      }
      const [collector, diagnostics, preferences, profiles, overlays, updater, themes] = await Promise.all([
        invokeFn('collector_status').catch(e => ({ error: String(e) })),
        invokeFn('app_diagnostics').catch(e => ({ error: String(e) })),
        invokeFn('app_preferences').catch(e => ({ error: String(e) })),
        invokeFn('account_profiles').catch(e => ({ error: String(e) })),
        invokeFn('overlay_preferences').catch(e => ({ error: String(e) })),
        invokeFn('update_configuration').catch(e => ({ error: String(e) })),
        invokeFn('theme_presets_list').catch(e => ({ error: String(e) })),
      ]);
      return {
        native: true,
        activeScope: scope,
        collector,
        diagnostics,
        preferences,
        profiles,
        overlays,
        updater,
        themes,
      };
    },

    async switchAccount(targetScope) {
      if (!isNative) {
        throw new Error('切换账号仅在桌面版可用');
      }
      const snap = await invokeFn('select_account', {
        scope: targetScope,
        expectedScope: scope || null,
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('myframe-account-changed'));
        window.dispatchEvent(new Event('myframe-collection-updated'));
        window.dispatchEvent(new Event('trades-updated'));
      }
      return { switchedTo: targetScope, hasSnapshot: Boolean(snap) };
    },

    async updateAppPreference(patch: AppPreferencePatchInput) {
      const SAFE_DIRECT_ORDIS_VOICE_KEYS = new Set<string>([
        'ttsEnabled',
        'ttsAutoReadReplies',
        'ttsRate',
        'ttsPitch',
        'ttsVolume',
        'ttsCephalonFilter',
        'duckGameAudio',
        'muteOnVoiceChat',
        'fastReflexEnabled',
        'bargeInEnabled',
        'ttsVoiceName',
      ]);

      // Phase 1: Validate all patch fields atomically before mutating any persisted store.
      let plannedTheme:
        | { kind: 'reset' }
        | { kind: 'preset'; canonical: ReturnType<typeof parseTheme> }
        | null = null;
      if (typeof patch.theme === 'string' && patch.theme.trim()) {
        const raw = patch.theme.trim();
        const lower = raw.toLowerCase();
        if (lower === 'default' || lower === 'reset' || lower === 'none') {
          plannedTheme = { kind: 'reset' };
        } else {
          const savedLibrary =
            typeof localStorage !== 'undefined'
              ? readThemeLibrary(localStorage.getItem(themeLibraryKey))
              : [];
          const candidates = [...themePresets, ...savedLibrary];
          const matched =
            candidates.find(
              t => t.id.toLowerCase() === lower || t.name.toLowerCase() === lower,
            ) ??
            (lower.length >= 2
              ? candidates.find(
                  t =>
                    t.id.toLowerCase().startsWith(lower) ||
                    t.name.toLowerCase().startsWith(lower),
                )
              : undefined);
          if (!matched) {
            throw new Error(
              `Unknown theme "${raw}". Available presets: ${themePresets.map(t => `${t.id} (${t.name})`).join(', ')}`,
            );
          }
          plannedTheme = { kind: 'preset', canonical: parseTheme(matched) };
        }
      }

      if (patch.accent !== undefined) {
        if (typeof patch.accent !== 'string' || !VALID_ACCENTS.has(patch.accent)) {
          throw new Error(
            `Invalid accent "${String(patch.accent)}". Expected one of: violet, mint, blue.`,
          );
        }
      }

      let plannedLang: 'zh-CN' | 'en' | 'follow-warframe' | null = null;
      if (typeof patch.language === 'string' && patch.language.trim()) {
        const rawLang = patch.language.trim();
        if (
          rawLang !== 'zh' &&
          rawLang !== 'zh-CN' &&
          rawLang !== 'en' &&
          rawLang !== 'follow-warframe'
        ) {
          throw new Error(
            `Invalid language "${rawLang}". Expected "zh", "zh-CN", "en", or "follow-warframe".`,
          );
        }
        plannedLang =
          rawLang === 'zh' || rawLang === 'zh-CN'
            ? 'zh-CN'
            : rawLang === 'en'
              ? 'en'
              : 'follow-warframe';
      }

      let plannedVoicePatch: {
        filtered: Record<string, unknown>;
        blockedKeys: string[];
      } | null = null;
      if (isPlainRecord(patch.ordisVoice) && Object.keys(patch.ordisVoice).length > 0) {
        const filteredVoicePatch: Record<string, unknown> = {};
        const blockedVoiceKeys: string[] = [];
        for (const [k, v] of Object.entries(patch.ordisVoice)) {
          if (SAFE_DIRECT_ORDIS_VOICE_KEYS.has(k)) {
            filteredVoicePatch[k] = v;
          } else {
            blockedVoiceKeys.push(k);
          }
        }
        if (Object.keys(filteredVoicePatch).length === 0) {
          return {
            ok: false,
            error: `Blocked restricted voice preference keys: ${blockedVoiceKeys.join(', ')}. Ask the Operator to change endpoint URLs, providers, or microphone capture settings manually in Voice Settings.`,
            rejectedVoiceKeys: blockedVoiceKeys,
          };
        }
        plannedVoicePatch = { filtered: filteredVoicePatch, blockedKeys: blockedVoiceKeys };
      }

      if (isPlainRecord(patch.appPrefs) && Object.keys(patch.appPrefs).length > 0) {
        const disallowedKeys = Object.keys(patch.appPrefs).filter(k => !SAFE_APP_PREF_KEY_SET.has(k));
        if (disallowedKeys.length > 0) {
          throw new Error(
            `Disallowed direct appPrefs keys: ${disallowedKeys.join(', ')}. Allowed keys: ${SAFE_DIRECT_APP_PREF_KEYS.join(', ')}.`,
          );
        }
      }

      // Phase 2: Apply validated mutations.
      const updatedKeys: string[] = [];
      const applied: Record<string, unknown> = {};

      if (plannedTheme) {
        if (plannedTheme.kind === 'reset') {
          if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(themeKey);
          }
          dispatchBrowserEvent(themeKey);
          if (isNative) {
            void emit('theme-updated', null).catch(() => {});
          }
          updatedKeys.push('theme');
          applied.theme = 'default';
        } else {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(themeKey, JSON.stringify(plannedTheme.canonical));
          }
          dispatchBrowserEvent(themeKey);
          if (isNative) {
            void emit('theme-updated', plannedTheme.canonical).catch(() => {});
          }
          updatedKeys.push('theme');
          applied.theme = plannedTheme.canonical.id;
        }
      }

      if (patch.accent !== undefined || patch.reducedMotion !== undefined) {
        const current = readAppearance(
          typeof localStorage !== 'undefined' ? localStorage.getItem(appearanceKey) : null,
        );
        const next = {
          accent:
            patch.accent === 'violet' || patch.accent === 'mint' || patch.accent === 'blue'
              ? patch.accent
              : current.accent,
          reducedMotion:
            typeof patch.reducedMotion === 'boolean'
              ? patch.reducedMotion
              : current.reducedMotion,
        };
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(appearanceKey, JSON.stringify(next));
        }
        dispatchBrowserEvent(appearanceKey);
        if (patch.accent !== undefined) {
          updatedKeys.push('accent');
          applied.accent = next.accent;
        }
        if (patch.reducedMotion !== undefined) {
          updatedKeys.push('reducedMotion');
          applied.reducedMotion = next.reducedMotion;
        }
      }

      if (typeof patch.uiZoom === 'number' && Number.isFinite(patch.uiZoom)) {
        const normalized = normalizeZoom(patch.uiZoom);
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(zoomKey, String(normalized));
        }
        dispatchBrowserEvent(zoomKey);
        updatedKeys.push('uiZoom');
        applied.uiZoom = normalized;
      }

      if (plannedLang) {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(languageKey, plannedLang);
        }
        try {
          if (typeof document !== 'undefined') {
            const mod = await import('../i18n.ts');
            await mod.changeUiLanguage(plannedLang);
          }
        } catch {
          // Non-DOM test environment: storage key and event already updated.
        }
        dispatchBrowserEvent(languageKey, { language: plannedLang });
        if (isNative) {
          void emit(APP_LANGUAGE_UPDATED_EVENT, { language: plannedLang }).catch(() => {});
        }
        updatedKeys.push('language');
        applied.language = plannedLang;
      }

      if (typeof patch.perfMonitor === 'boolean') {
        let perfStorageKey = PERF_MONITOR_STORAGE_KEY_FALLBACK;
        let handledByRuntime = false;
        try {
          if (typeof document !== 'undefined') {
            const mod = await import('../perfMonitor.ts');
            perfStorageKey = mod.PERF_MONITOR_STORAGE_KEY;
            mod.setPerfMonitorEnabled(patch.perfMonitor);
            handledByRuntime = true;
          }
        } catch {
          // Non-DOM test environment: persist directly below.
        }
        if (!handledByRuntime && typeof localStorage !== 'undefined') {
          if (patch.perfMonitor) {
            localStorage.setItem(perfStorageKey, '1');
          } else {
            localStorage.removeItem(perfStorageKey);
          }
        }
        dispatchBrowserEvent(perfStorageKey, { enabled: patch.perfMonitor });
        updatedKeys.push('perfMonitor');
        applied.perfMonitor = patch.perfMonitor;
      }

      if (plannedVoicePatch) {
        const current = parseOrdisVoicePrefs(
          typeof localStorage !== 'undefined' ? localStorage.getItem(ORDIS_VOICE_PREFS_KEY) : null,
        );
        const next = parseOrdisVoicePrefs(
          JSON.stringify({ ...current, ...plannedVoicePatch.filtered }),
        );
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(ORDIS_VOICE_PREFS_KEY, serializeOrdisVoicePrefs(next));
        }
        dispatchBrowserEvent(ORDIS_VOICE_PREFS_EVENT, next);
        if (isNative) {
          void emit(NATIVE_ORDIS_VOICE_PREFS_EVENT, next).catch(() => {});
        }
        updatedKeys.push('ordisVoice');
        applied.ordisVoice = next;
        if (plannedVoicePatch.blockedKeys.length > 0) {
          applied.rejectedVoiceKeys = plannedVoicePatch.blockedKeys;
        }
      }

      if (isPlainRecord(patch.ordisReactions) && Object.keys(patch.ordisReactions).length > 0) {
        const current = parseOrdisReactionPreferences(
          typeof localStorage !== 'undefined'
            ? localStorage.getItem(ORDIS_REACTION_PREFS_KEY)
            : null,
        );
        const next = normalizeOrdisReactionPreferences({ ...current, ...patch.ordisReactions });
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(ORDIS_REACTION_PREFS_KEY, serializeOrdisReactionPreferences(next));
        }
        dispatchBrowserEvent(ORDIS_REACTION_PREFS_EVENT);
        if (isNative) {
          void emit('ordis-reaction-prefs-updated', { prefs: next }).catch(() => {});
        }
        updatedKeys.push('ordisReactions');
        applied.ordisReactions = next;
      }

      if (isPlainRecord(patch.ordisIdleChatter) && Object.keys(patch.ordisIdleChatter).length > 0) {
        const current = parseOrdisIdlePrefs(
          typeof localStorage !== 'undefined' ? localStorage.getItem(ORDIS_IDLE_PREFS_KEY) : null,
        );
        const next = normalizeOrdisIdlePrefs({ ...current, ...patch.ordisIdleChatter });
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(ORDIS_IDLE_PREFS_KEY, serializeOrdisIdlePrefs(next));
        }
        dispatchBrowserEvent(ORDIS_IDLE_PREFS_EVENT, next);
        if (isNative) {
          void emit('ordis-idle-prefs-sync', next).catch(() => {});
          void invokeFn('ordis_set_notification_takeover', {
            enabled: next.takeoverNotifications,
          }).catch(() => {});
        }
        updatedKeys.push('ordisIdleChatter');
        applied.ordisIdleChatter = next;
      }

      if (
        isPlainRecord(patch.ordisChoreography) &&
        Object.keys(patch.ordisChoreography).length > 0
      ) {
        const choreo = patch.ordisChoreography;
        const appliedChoreo: Record<string, unknown> = {};
        if (typeof choreo.autonomousMotion === 'boolean') {
          const currentIdle = parseOrdisIdlePrefs(
            typeof localStorage !== 'undefined'
              ? localStorage.getItem(ORDIS_IDLE_PREFS_KEY)
              : null,
          );
          const nextIdle = normalizeOrdisIdlePrefs({
            ...currentIdle,
            autonomousMotion: choreo.autonomousMotion,
          });
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(ORDIS_IDLE_PREFS_KEY, serializeOrdisIdlePrefs(nextIdle));
          }
          dispatchBrowserEvent(ORDIS_IDLE_PREFS_EVENT, nextIdle);
          appliedChoreo.autonomousMotion = nextIdle.autonomousMotion;
        }
        if (choreo.persona === 'ordis' || choreo.persona === 'concise') {
          const persona: 'ordis' | 'concise' = choreo.persona;
          const store = parseStoredAssistantConfigStore(
            typeof localStorage !== 'undefined'
              ? localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY)
              : null,
            typeof localStorage !== 'undefined'
              ? localStorage.getItem(ASSISTANT_CONFIG_STORAGE_KEY)
              : null,
          );
          const nextStore = { ...store, persona };
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(
              ASSISTANT_PROFILES_STORAGE_KEY,
              serializeAssistantConfigStore(nextStore),
            );
          }
          dispatchBrowserEvent(ASSISTANT_CONFIG_UPDATED_EVENT);
          appliedChoreo.persona = persona;
        }
        updatedKeys.push('ordisChoreography');
        applied.ordisChoreography = appliedChoreo;
      }

      if (isPlainRecord(patch.appPrefs) && Object.keys(patch.appPrefs).length > 0) {
        const currentRaw = isNative
          ? await invokeFn<AppPreferences>('app_preferences')
          : readAppPreferences(
              typeof localStorage !== 'undefined' ? localStorage.getItem(appPreferencesKey) : null,
            );
        const next = parseAppPreferences({ ...currentRaw, ...patch.appPrefs });
        const saved = isNative
          ? await invokeFn<AppPreferences>('app_set_preferences', { preferences: next })
          : next;
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(appPreferencesKey, JSON.stringify(saved));
        }
        dispatchBrowserEvent(appPreferencesKey);
        updatedKeys.push('appPrefs');
        applied.appPrefs = saved;
      }

      return { updatedKeys, applied };
    },

    async checkAppUpdate(params) {
      if (!isNative) {
        return {
          ok: false,
          native: false,
          configured: false,
          updateAvailable: false,
          error: 'Update check is only available in the desktop app.',
        };
      }
      const config: Record<string, unknown> = await invokeFn<Record<string, unknown>>(
        'update_configuration',
      );
      const peek: Record<string, unknown> = await invokeFn<Record<string, unknown>>(
        'incremental_peek_status',
      );
      const network: Record<string, unknown> | undefined = params?.includeNetworkCheck
        ? await invokeFn<Record<string, unknown>>('update_network_check')
        : undefined;
      const availableVersion =
        typeof peek.version === 'string' && peek.version.trim() ? peek.version.trim() : null;
      const hasPending = Boolean(peek.hasPending) && Boolean(availableVersion);
      return {
        ok: true,
        native: true,
        currentVersion: typeof config.version === 'string' ? config.version : undefined,
        configured: Boolean(config.configured) && !Boolean(peek.disabled),
        portable: Boolean(config.portable),
        busy: Boolean(peek.busy),
        hasPending,
        downloaded: Boolean(peek.downloaded),
        updateAvailable: hasPending,
        ...(availableVersion ? { availableVersion } : {}),
        status: peek,
        ...(network ? { network } : {}),
      };
    },

    async openItemDetail({ itemId, query, page }) {
      const cleanId = itemId?.trim() || '';
      const cleanQuery = query?.trim() || '';
      if (!cleanId && !cleanQuery) {
        return { ok: false, dispatched: false, error: '`itemId` or `query` is required' };
      }
      const targetPage = page?.trim() || 'inventory';
      const detail = {
        ...(cleanId ? { itemId: cleanId } : {}),
        ...(cleanQuery ? { query: cleanQuery } : {}),
        page: targetPage,
      };
      let handledLocally = false;
      let hasLocalDom = false;
      if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
        hasLocalDom = true;
        try {
          const ev = new CustomEvent(APP_OPEN_ITEM_DETAIL_EVENT, { detail, cancelable: true });
          handledLocally = !window.dispatchEvent(ev);
        } catch {
          handledLocally = false;
        }
      }
      // Only relay across Tauri windows when NOT already handled locally (prevents double-open in main window).
      let emittedNative = false;
      const searchStr =
        hasLocalDom && typeof window.location?.search === 'string' ? window.location.search : '';
      const hashStr =
        hasLocalDom && typeof window.location?.hash === 'string' ? window.location.hash : '';
      const sp = new URLSearchParams(searchStr);
      const isAuxiliaryWindow =
        sp.get('ordisFloat') === '1' ||
        sp.get('todoHud') === '1' ||
        sp.get('arbLive') === '1' ||
        hashStr.includes('ordis-float') ||
        hashStr.includes('todo-hud');
      if (!handledLocally && isNative && (!hasLocalDom || isAuxiliaryWindow)) {
        try {
          await emitFn(APP_OPEN_ITEM_DETAIL_EVENT, detail);
          emittedNative = true;
        } catch {
          emittedNative = false;
        }
      }
      if (!handledLocally && !emittedNative) {
        return {
          ok: false,
          dispatched: false,
          error: 'Item detail could not be opened or matched by an active window handler',
          event: APP_OPEN_ITEM_DETAIL_EVENT,
          ...detail,
        };
      }
      return {
        ok: true,
        dispatched: true,
        event: APP_OPEN_ITEM_DETAIL_EVENT,
        ...detail,
      };
    },

    async spotlightUi({ spotlightTarget, page, spotlightLabel, durationMs }) {
      const cleanTarget = spotlightTarget?.trim() || '';
      if (!cleanTarget) {
        return { ok: false, dispatched: false, error: '`spotlightTarget` is required' };
      }
      const targetSelector = resolveOrdisSpotlightSelector(cleanTarget);
      const cleanLabel = spotlightLabel?.trim() || '';
      const labelZh = cleanLabel || `请查看此处：${cleanTarget}`;
      const labelEn = cleanLabel || `Focus here: ${cleanTarget}`;
      const effectiveDurationMs =
        typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
          ? Math.round(durationMs)
          : 6500;
      const cleanPage = page?.trim() || undefined;
      const detail = {
        targetSelector,
        page: cleanPage,
        labelZh,
        labelEn,
        durationMs: effectiveDurationMs,
      };
      dispatchBrowserEvent(ORDIS_UI_SPOTLIGHT_EVENT, detail);
      const hasLocalDom = typeof window !== 'undefined';
      const searchStr =
        hasLocalDom && typeof window.location?.search === 'string' ? window.location.search : '';
      const hashStr =
        hasLocalDom && typeof window.location?.hash === 'string' ? window.location.hash : '';
      const sp = new URLSearchParams(searchStr);
      const isAuxiliaryWindow =
        sp.get('ordisFloat') === '1' ||
        sp.get('todoHud') === '1' ||
        sp.get('arbLive') === '1' ||
        hashStr.includes('ordis-float') ||
        hashStr.includes('todo-hud');
      if (isNative && (!hasLocalDom || isAuxiliaryWindow)) {
        void emitFn(ORDIS_UI_SPOTLIGHT_TAURI_EVENT, detail).catch(() => {});
      }
      return {
        ok: true,
        dispatched: true,
        event: ORDIS_UI_SPOTLIGHT_EVENT,
        ...detail,
      };
    },

    async fetchWikiArticleSummary({ url, title, lang }) {
      if (!isNative) return null;
      const cleanUrl = url?.trim() || '';
      if (!cleanUrl) return null;
      try {
        const res = await invokeFn<WikiArticleSummaryResult | null>('fetch_wiki_article_summary', {
          url: cleanUrl,
          title: title?.trim() || null,
          lang: lang ?? null,
        });
        if (!res || typeof res !== 'object' || typeof res.summary !== 'string') {
          return null;
        }
        return {
          url: typeof res.url === 'string' ? res.url : cleanUrl,
          title: typeof res.title === 'string' ? res.title : (title ?? ''),
          summary: res.summary,
          sections: Array.isArray(res.sections)
            ? res.sections.filter((s): s is string => typeof s === 'string')
            : [],
          sourceHost: typeof res.sourceHost === 'string' ? res.sourceHost : '',
        };
      } catch {
        return null;
      }
    },

    async readMarketAnalytics(platform) {
      if (!isNative) return { available: false, rankings: [] };
      return invokeFn('market_analytics', { platform: platform ?? null });
    },

    resolveRivenWeaponSlug(weaponQuery) {
      return resolveExtendedRivenWeaponSlug(weaponQuery, getLookupCtx());
    },

    async readRivenComps({ weaponSlug, weaponQuery, positiveStats, negativeStats }) {
      if (!isNative) return { available: false };
      const trimmedSlug = typeof weaponSlug === 'string' ? weaponSlug.trim().toLowerCase() : '';
      const effectiveSlug =
        trimmedSlug && /^[a-z0-9_]+$/.test(trimmedSlug)
          ? trimmedSlug
          : weaponQuery
            ? (resolveExtendedRivenWeaponSlug(weaponQuery, getLookupCtx())?.slug ?? '')
            : '';
      if (!effectiveSlug || !/^[a-z0-9_]+$/.test(effectiveSlug)) {
        return {
          ok: false,
          available: false,
          error: `Could not resolve a valid Riven weapon slug for "${weaponQuery || weaponSlug || ''}".`,
        };
      }
      const normalizedPos = (positiveStats ?? []).map(s => s.trim().toLowerCase()).filter(Boolean);
      const normalizedNeg = (negativeStats ?? []).map(s => s.trim().toLowerCase()).filter(Boolean);
      const isMelee = [...normalizedPos, ...normalizedNeg].some(slug => MELEE_ONLY_RIVEN_SLUGS.has(slug));
      const attrs: { name: string; positive: boolean; required: boolean }[] = [];
      const seen = new Set<string>();
      const pushAttr = (rawSlug: string, positive: boolean) => {
        if (attrs.length >= 4) return;
        const name = alecaRivenTag(rawSlug, isMelee);
        if (!name || seen.has(name)) return;
        seen.add(name);
        attrs.push({ name, positive, required: true });
      };
      for (const slug of normalizedPos) pushAttr(slug, true);
      for (const slug of normalizedNeg) pushAttr(slug, false);
      const filters = {
        minPrice: 0,
        maxPrice: 10_000_000,
        minSimilarity: 0,
        minRerolls: 0,
        maxRerolls: 10_000_000,
        negativeRequired: attrs.some(a => !a.positive),
      };
      const [similar, history] = await Promise.all([
        invokeFn('riven_similar', { weaponSlug: effectiveSlug, attrs, filters }).catch(e => ({ error: String(e) })),
        invokeFn('riven_history', { weaponSlug: effectiveSlug }).catch(e => ({ error: String(e) })),
      ]);
      return { weaponSlug: effectiveSlug, similar, history };
    },

    async arbitrationAction({ action, runId, node, note, query, limit }) {
      if (!isNative) {
        throw new Error('仲裁追踪系统仅在桌面版可用');
      }
      if (action === 'status') {
        return invokeFn('arbitration_capture_status', { expectedScope: scope });
      }
      if (action === 'history') {
        return invokeFn('arbitration_history', {
          expectedScope: scope,
          filter: {
            query: query ?? '',
            limit: limit ?? 20,
            offset: 0,
          },
        });
      }
      if (action === 'run_detail') {
        if (!runId) throw new Error('`runId` is required');
        return invokeFn('arbitration_run', { expectedScope: scope, id: runId });
      }
      if (action === 'node_notes') {
        const notes = await invokeFn<Record<string, string>>('arbitration_node_notes', {
          expectedScope: scope,
        });
        if (!query?.trim()) return notes;
        const q = query.trim().toLowerCase();
        return Object.fromEntries(
          Object.entries(notes).filter(
            ([k, v]) => k.toLowerCase().includes(q) || v.toLowerCase().includes(q),
          ),
        );
      }
      if (action === 'save_node_note') {
        if (!node?.trim()) throw new Error('`node` is required');
        await invokeFn('arbitration_save_node_note', {
          expectedScope: scope,
          node: node.trim(),
          note: note ?? '',
        });
        return { saved: true, node: node.trim() };
      }
      if (action === 'open_live') {
        await invokeFn('arbitration_open_live');
        return { open: true };
      }
      if (action === 'hide_live') {
        await invokeFn('arbitration_hide_live');
        return { open: false };
      }
      throw new Error(`Unsupported arbitration action: ${action}`);
    },

    async alertsAction({ domain, action }) {
      if (action === 'test_notification') {
        if (!isNative) return { sent: false, reason: 'desktop_required' };
        if (domain === 'bounty_subscriptions') {
          await invokeFn('world_test_bounty_notification');
        } else {
          await invokeFn('world_test_notification');
        }
        return { sent: true, domain };
      }
      if (domain === 'riven_sniper') {
        const monitor = await resolveRivenMonitorEngine();
        const snapshot = monitor.getSnapshot();
        return {
          domain,
          scope: snapshot.scope,
          running: snapshot.running,
          error: snapshot.error || null,
          configs: snapshot.data.configs,
          receipts: snapshot.data.receipts,
          states: snapshot.data.states,
        };
      }
      if (domain === 'overlay_prefs') {
        if (!isNative) return { domain, prefs: null };
        return { domain, prefs: await invokeFn('overlay_preferences') };
      }
      if (!isNative) return { domain, subscriptions: null };
      const status = await invokeFn<{ subscriptions?: unknown }>('world_status');
      const subscriptions = isPlainRecord(status?.subscriptions) ? status.subscriptions : null;
      return { domain, subscriptions };
    },

    async inspectAppProposalTarget(
      op: AppActionProposalOperation,
    ): Promise<ProposalTargetPreview | null> {
      const targetId = resolveProposalTargetId(op);
      if (!targetId) return null;

      if (op.kind === 'trade_inbox_dismiss') {
        const effectiveScope = validAccountScope(scope) ? scope : legacyScope;
        const pendingStorage = accountStorageKey(TRADE_INBOX_STORAGE_KEY, effectiveScope);
        const prevPendingRaw = readJsonLocalStorage(pendingStorage);
        const prevPending = Array.isArray(prevPendingRaw) ? prevPendingRaw : [];
        const matched = prevPending.find(
          row => isPlainRecord(row) && String(row.id ?? '') === targetId,
        );
        return formatVerifiedProposalRecordPreview(
          op.kind,
          isPlainRecord(matched) ? matched : null,
        );
      }

      if (op.kind === 'delete_loadout') {
        try {
          const rows = isNative
            ? await invokeFn<unknown[]>('assistant_loadout_list', {
                scope: sanitizeLoadoutScope(scope),
              })
            : await listSavedLoadouts(scope);
          const list = Array.isArray(rows) ? rows : [];
          const matched = list.find(
            row => isPlainRecord(row) && String(row.id ?? '') === targetId,
          );
          return formatVerifiedProposalRecordPreview(
            op.kind,
            isPlainRecord(matched) ? matched : null,
          );
        } catch {
          return null;
        }
      }

      if (!isNative) return null;

      if (op.kind === 'ledger_delete_entry') {
        try {
          const ledger = await invokeFn<{ trades?: unknown[]; exchanges?: unknown[] }>(
            'load_ledger',
            scope ? { expectedScope: scope } : undefined,
          );
          const trades = Array.isArray(ledger?.trades) ? ledger.trades : [];
          const matchedTrade = trades.find(
            row => isPlainRecord(row) && String(row.id ?? '') === targetId,
          );
          if (isPlainRecord(matchedTrade)) {
            return formatVerifiedProposalRecordPreview(op.kind, matchedTrade);
          }
          const exchanges = Array.isArray(ledger?.exchanges) ? ledger.exchanges : [];
          const matchedExchange = exchanges.find(
            row => isPlainRecord(row) && String(row.id ?? '') === targetId,
          );
          if (isPlainRecord(matchedExchange)) {
            return formatVerifiedProposalRecordPreview(op.kind, {
              ...matchedExchange,
              type: 'exchange',
            });
          }
          return formatVerifiedProposalRecordPreview(op.kind, null);
        } catch {
          return null;
        }
      }

      if (op.kind === 'delete_arbitration_run') {
        try {
          const run = await invokeFn<unknown>('arbitration_run', {
            expectedScope: scope,
            id: targetId,
          });
          return formatVerifiedProposalRecordPreview(op.kind, isPlainRecord(run) ? run : null);
        } catch {
          return formatVerifiedProposalRecordPreview(op.kind, null);
        }
      }

      return null;
    },

    async executeAppProposalOp(op: AppActionProposalOperation) {
      if (op.kind === 'delete_loadout') {
        const id = resolveProposalTargetId(op);
        if (!id) {
          return {
            ok: false,
            messageZh: '删除配卡需要提供有效的 loadoutId',
            messageEn: 'Deleting a loadout requires a valid loadoutId',
          };
        }
        if (isNative) {
          const deleted = await invokeFn<boolean>('assistant_loadout_delete', {
            scope: sanitizeLoadoutScope(scope),
            id,
          });
          if (!deleted) {
            return {
              ok: false,
              messageZh: `未找到要删除的配卡 ${id}`,
              messageEn: `Saved loadout "${id}" not found`,
            };
          }
        } else {
          const existing = await listSavedLoadouts(scope);
          if (!existing.some(entry => entry.id === id)) {
            return {
              ok: false,
              messageZh: `未找到要删除的配卡 ${id}`,
              messageEn: `Saved loadout "${id}" not found`,
            };
          }
          await deleteSavedLoadout(scope, id);
        }
        return {
          ok: true,
          messageZh: `已删除配卡 ${id}`,
          messageEn: `Deleted loadout ${id}`,
        };
      }

      if (op.kind === 'trade_inbox_dismiss') {
        const candidateId = resolveProposalTargetId(op);
        if (!candidateId) {
          return {
            ok: false,
            messageZh: '忽略交易收件箱候选需要提供 candidateId / targetId',
            messageEn: 'Dismissing a Trade Inbox candidate requires a candidateId / targetId',
          };
        }
        const effectiveScope = validAccountScope(scope) ? scope : legacyScope;
        const pendingStorage = accountStorageKey(TRADE_INBOX_STORAGE_KEY, effectiveScope);
        const handledStorage = accountStorageKey(TRADE_INBOX_HANDLED_KEY, effectiveScope);
        const prevPendingRaw = readJsonLocalStorage(pendingStorage);
        const prevPending = Array.isArray(prevPendingRaw) ? prevPendingRaw : [];
        const matched = prevPending.some(
          row => isPlainRecord(row) && String(row.id ?? '') === candidateId,
        );
        if (!matched) {
          return {
            ok: false,
            messageZh: `未在交易收件箱中找到候选记录 ${candidateId}`,
            messageEn: `Pending Trade Inbox candidate "${candidateId}" not found`,
          };
        }
        const prevHandledRaw = readJsonLocalStorage(handledStorage);
        const prevHandled = Array.isArray(prevHandledRaw)
          ? prevHandledRaw.filter((x): x is string => typeof x === 'string')
          : [];
        const nextHandled = [...new Set([...prevHandled, candidateId])].slice(-2000);
        const nextPending = prevPending.filter(
          row => !(isPlainRecord(row) && String(row.id ?? '') === candidateId),
        );
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(handledStorage, JSON.stringify(nextHandled));
          localStorage.setItem(pendingStorage, JSON.stringify(nextPending));
        }
        dispatchBrowserEvent('trades-updated', { dismissedCandidateId: candidateId });
        return {
          ok: true,
          messageZh: `已忽略交易收件箱候选 ${candidateId}`,
          messageEn: `Dismissed Trade Inbox candidate ${candidateId}`,
        };
      }

      if (op.kind === 'update_riven_snipers') {
        const patch = isPlainRecord(op.payload.patch) ? op.payload.patch : op.payload;
        if (!isPlainRecord(patch) || Object.keys(patch).length === 0) {
          return {
            ok: false,
            messageZh: '紫卡蹲点规则更新内容无效',
            messageEn: 'Invalid Riven sniper update payload',
          };
        }
        const monitor = await resolveRivenMonitorEngine();
        const snapshot = monitor.getSnapshot();
        if (!snapshot.scope) {
          return {
            ok: false,
            messageZh: '请先登录 Warframe.market 账号后再管理紫卡蹲点规则',
            messageEn: 'Sign in to Warframe.market before managing Riven sniper rules',
          };
        }
        if (snapshot.error) {
          return {
            ok: false,
            messageZh: snapshot.error,
            messageEn: snapshot.error,
          };
        }
        try {
          const action = typeof patch.action === 'string' ? patch.action.trim().toLowerCase() : '';
          const fallbackTargetId =
            op.targetId && op.targetId !== 'riven_sniper' ? op.targetId : undefined;
          const idFromPatch =
            typeof patch.id === 'string' && patch.id.trim()
              ? patch.id.trim()
              : fallbackTargetId;

          if (action === 'remove' || action === 'delete' || typeof patch.removeId === 'string') {
            const removeId = typeof patch.removeId === 'string' ? patch.removeId.trim() : idFromPatch;
            if (!removeId) {
              return {
                ok: false,
                messageZh: '删除紫卡蹲点规则需要提供规则 ID',
                messageEn: 'Removing a Riven sniper rule requires a config id',
              };
            }
            monitor.remove(removeId);
            return {
              ok: true,
              messageZh: `已删除紫卡蹲点规则 ${removeId}`,
              messageEn: `Removed Riven sniper rule ${removeId}`,
            };
          }

          if (Array.isArray(patch.removeIds) && patch.removeIds.length > 0) {
            const ids = patch.removeIds
              .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
              .map(s => s.trim());
            if (ids.length === 0) {
              return {
                ok: false,
                messageZh: '删除列表不包含有效的规则 ID',
                messageEn: 'removeIds contains no valid rule IDs',
              };
            }
            for (const id of ids) {
              monitor.remove(id);
            }
            return {
              ok: true,
              messageZh: `已删除 ${ids.length} 条紫卡蹲点规则`,
              messageEn: `Removed ${ids.length} Riven sniper rule(s)`,
            };
          }

          if (action === 'toggle' || typeof patch.toggleId === 'string') {
            const toggleId = typeof patch.toggleId === 'string' ? patch.toggleId.trim() : idFromPatch;
            if (!toggleId || !snapshot.data.configs.some(c => c.id === toggleId)) {
              return {
                ok: false,
                messageZh: '未找到要切换状态的紫卡蹲点规则',
                messageEn: 'Riven sniper rule to toggle was not found',
              };
            }
            monitor.toggle(toggleId);
            return {
              ok: true,
              messageZh: `已切换紫卡蹲点规则 ${toggleId} 状态`,
              messageEn: `Toggled Riven sniper rule ${toggleId}`,
            };
          }

          if (action === 'mark_read' || typeof patch.markReadId === 'string') {
            const receiptId =
              typeof patch.markReadId === 'string' ? patch.markReadId.trim() : idFromPatch;
            if (!receiptId) {
              return {
                ok: false,
                messageZh: '标记已读需要提供回执 ID',
                messageEn: 'Marking receipt read requires a receipt id',
              };
            }
            monitor.markRead(receiptId);
            return {
              ok: true,
              messageZh: '已标记紫卡蹲点通知为已读',
              messageEn: 'Marked Riven sniper receipt as read',
            };
          }

          const rawConfigs: Record<string, unknown>[] = [];
          if (Array.isArray(patch.configs)) {
            for (const item of patch.configs) {
              if (isPlainRecord(item)) rawConfigs.push(item);
            }
          } else if (isPlainRecord(patch.config)) {
            rawConfigs.push(patch.config);
          } else if (
            action === 'save' ||
            action === 'upsert' ||
            action === 'add' ||
            action === 'update' ||
            'wanted' in patch ||
            'weaponSlug' in patch ||
            'name' in patch ||
            'enabled' in patch ||
            'intervalSeconds' in patch ||
            'notifySystem' in patch
          ) {
            rawConfigs.push(patch);
          }

          if (rawConfigs.length === 0) {
            return {
              ok: false,
              messageZh: '未识别的紫卡蹲点规则更新内容',
              messageEn: 'Unrecognized Riven sniper update payload',
            };
          }

          for (const rawConfig of rawConfigs) {
            const candidateId =
              typeof rawConfig.id === 'string' && rawConfig.id.trim()
                ? rawConfig.id.trim()
                : undefined;
            const existing = candidateId
              ? monitor.getSnapshot().data.configs.find(c => c.id === candidateId)
              : undefined;
            const nextConfig = buildMonitorConfigFromPatch(rawConfig, existing);
            monitor.save(nextConfig);
          }

          return {
            ok: true,
            messageZh: '已更新紫卡蹲点规则',
            messageEn: 'Updated Riven sniper rules',
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return {
            ok: false,
            messageZh: `更新紫卡蹲点规则失败：${msg}`,
            messageEn: `Failed to update Riven sniper rules: ${msg}`,
          };
        }
      }

      if (!isNative) {
        return {
          ok: false,
          messageZh: '此操作需要桌面客户端环境',
          messageEn: 'Requires TennoLedger desktop runtime',
        };
      }

      if (op.kind === 'collector_toggle') {
        const enabled =
          typeof op.payload.enabled === 'boolean'
            ? op.payload.enabled
            : op.targetId === 'enable' || op.targetId === 'true'
              ? true
              : op.targetId === 'disable' || op.targetId === 'false'
                ? false
                : null;
        if (enabled === null) {
          return {
            ok: false,
            messageZh: '切换采集器需要明确指定 enabled (true/false)',
            messageEn: 'Toggling collector requires an explicit boolean `enabled` value',
          };
        }
        await invokeFn('collector_set_enabled', { enabled });
        return {
          ok: true,
          messageZh: enabled ? '已开启游戏数据采集器' : '已暂停游戏数据采集器',
          messageEn: enabled ? 'Enabled game data collector' : 'Disabled game data collector',
        };
      }

      if (op.kind === 'export_data') {
        const rawKind = String(op.payload.kind ?? op.targetId ?? 'backup').trim() as AppExportKind;
        if (!VALID_EXPORT_KINDS.has(rawKind)) {
          return {
            ok: false,
            messageZh: `不支持的数据导出类型：${rawKind}`,
            messageEn: `Unsupported export kind: ${rawKind}`,
          };
        }
        const savedPath = await invokeFn<string | null>('export_data', {
          kind: rawKind,
          expectedScope: scope || null,
        });
        if (!savedPath) {
          return {
            ok: false,
            cancelled: true,
            messageZh: `已取消导出（${rawKind}）`,
            messageEn: `Export cancelled by user (${rawKind})`,
          };
        }
        return {
          ok: true,
          messageZh: `已导出 ${rawKind} 至 ${savedPath}`,
          messageEn: `Exported ${rawKind} to ${savedPath}`,
        };
      }

      if (op.kind === 'ledger_delete_entry') {
        const entryId = resolveProposalTargetId(op);
        if (!entryId) {
          return {
            ok: false,
            messageZh: '删除交易账目记录需要提供 entryId / targetId',
            messageEn: 'Deleting a ledger entry requires an entryId / targetId',
          };
        }
        try {
          await invokeFn('ledger_delete_entry', {
            id: entryId,
            expectedScope: scope || null,
          });
          dispatchBrowserEvent('trades-updated', { deletedEntryId: entryId });
          return {
            ok: true,
            messageZh: `已从账本删除记录 ${entryId}`,
            messageEn: `Deleted ledger entry ${entryId}`,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return {
            ok: false,
            messageZh: `删除账本记录失败：${msg}`,
            messageEn: `Failed to delete ledger entry: ${msg}`,
          };
        }
      }

      if (op.kind === 'delete_arbitration_run') {
        const runId = resolveProposalTargetId(op);
        if (!runId) {
          return {
            ok: false,
            messageZh: '删除仲裁记录需要提供有效的 runId',
            messageEn: 'Deleting an Arbitration run requires a valid runId',
          };
        }
        try {
          await invokeFn('arbitration_delete', { expectedScope: scope, id: runId });
          return {
            ok: true,
            messageZh: `已删除仲裁记录 ${runId}`,
            messageEn: `Deleted Arbitration run ${runId}`,
          };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return {
            ok: false,
            messageZh: `删除仲裁记录失败：${msg}`,
            messageEn: `Failed to delete Arbitration run: ${msg}`,
          };
        }
      }

      if (op.kind === 'confirm_trade') {
        const input = typeof op.payload.input === 'string'
          ? op.payload.input
          : JSON.stringify({ generalDataPoints: [], trades: [op.payload.trade ?? op.payload], exchanges: [] });
        await invokeFn('confirm_trade', { input, expectedScope: scope || null });
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('trades-updated'));
        }
        return {
          ok: true,
          messageZh: '已写入交易账目',
          messageEn: 'Trade recorded in Ledger',
        };
      }

      if (op.kind === 'update_overlay_prefs') {
        const current = await invokeFn<Record<string, unknown>>('overlay_preferences');
        const patch = (op.payload.patch ?? op.payload) as Record<string, unknown>;
        await invokeFn('overlay_set_preferences', { preferences: { ...current, ...patch } });
        return {
          ok: true,
          messageZh: '已保存游戏内浮窗设置',
          messageEn: 'Saved overlay preferences',
        };
      }

      if (op.kind === 'update_alert_subscriptions') {
        const world = await invokeFn<{ subscriptions?: unknown }>('world_status');
        const current = isPlainRecord(world?.subscriptions) ? world.subscriptions : null;
        if (!current) {
          return {
            ok: false,
            messageZh: '无法读取现有始源星系提醒订阅，已中止更新以避免清空原有配置',
            messageEn: 'Failed to read existing alert subscriptions; aborted update to prevent wiping settings',
          };
        }
        const patch = isPlainRecord(op.payload.patch) ? op.payload.patch : op.payload;
        if (!isPlainRecord(patch) || Object.keys(patch).length === 0) {
          return {
            ok: false,
            messageZh: '提醒订阅更新内容无效',
            messageEn: 'Invalid alert subscription update payload',
          };
        }
        await invokeFn('world_set_subscriptions', { settings: { ...current, ...patch } });
        return {
          ok: true,
          messageZh: '已更新始源星系提醒订阅',
          messageEn: 'Updated alert subscriptions',
        };
      }

      if (
        op.kind === 'riven_auction_create' ||
        op.kind === 'riven_auction_update' ||
        op.kind === 'riven_auction_close' ||
        op.kind === 'send_trade_reputation'
      ) {
        const session = await fetchAssistantMarketSession();
        if (!session.connected || !session.accountId || !session.verified) {
          return {
            ok: false,
            messageZh: '需要已登录并完成游戏内验证的 Warframe.market 账号',
            messageEn: 'Requires signed-in and verified Warframe.market account',
          };
        }
        const platform = session.platform || 'pc';
        const actionMap: Record<string, string> = {
          riven_auction_create: 'auction_create',
          riven_auction_update: 'auction_update',
          riven_auction_close: 'auction_close',
          send_trade_reputation: 'review',
        };
        await invokeFn('market_request_scoped', {
          action: actionMap[op.kind],
          key: op.targetId ?? String(op.payload.key ?? ''),
          platform,
          body: op.payload.body ?? op.payload,
          expectedAccount: session.accountId,
          expectedPlatform: platform,
          ...(session.sessionGeneration != null ? { expectedGeneration: session.sessionGeneration } : {}),
        });
        return {
          ok: true,
          messageZh: `已执行 ${op.label}`,
          messageEn: `Executed ${op.label}`,
        };
      }

      return {
        ok: false,
        messageZh: `未知操作类型：${op.kind}`,
        messageEn: `Unsupported operation: ${op.kind}`,
      };
    },

    async memoryAction({ action, id, category, content, importance, pinned, query, limit }) {
      if (action === 'remember') {
        const saved = await upsertOrdisMemory({
          accountScope: scope,
          ...(id ? { id } : {}),
          category: category ?? 'fact',
          content: content ?? '',
          importance: importance ?? 3,
          pinned: Boolean(pinned),
          source: 'agent',
        });
        return { saved };
      }
      if (action === 'forget') {
        if (id) {
          const deleted = await deleteOrdisMemory({ accountScope: scope, id });
          return { deleted, ids: deleted ? [id] : [] };
        }
        const matches = await listOrdisMemories({
          accountScope: scope,
          query,
          limit: limit ?? 10,
        });
        const deletedIds: string[] = [];
        for (const item of matches.slice(0, 5)) {
          const ok = await deleteOrdisMemory({ accountScope: scope, id: item.id });
          if (ok) deletedIds.push(item.id);
        }
        return { deleted: deletedIds.length > 0, ids: deletedIds };
      }
      if (query?.trim()) {
        const hits = await searchOrdisMemoriesHybrid({
          accountScope: scope,
          query: query.trim(),
          limit: limit ?? 15,
          touchRecalled: true,
        });
        const memories = hits.map(h => h.record);
        return { count: memories.length, memories, hits };
      }
      const memories = await listOrdisMemories({
        accountScope: scope,
        limit: limit ?? 30,
      });
      return { count: memories.length, memories };
    },

    async goalsAction({ action, id, title, goalType, target, status, progressSummary, limit }) {
      const adapter = { forceNative: isNative, invokeImpl: invokeFn };
      if (action === 'create') {
        const saved = await upsertOrdisGoal({
          accountScope: scope,
          ...(id ? { id } : {}),
          title: title ?? '',
          goalType: goalType ?? 'custom',
          target,
          status: status ?? 'active',
          progressSummary,
          adapter,
        });
        return { saved };
      }
      if (action === 'complete') {
        const updated = await updateOrdisGoalStatus({
          accountScope: scope,
          id: id ?? '',
          status: 'completed',
          ...(progressSummary !== undefined ? { progressSummary } : {}),
          adapter,
        });
        return { updated, id, status: 'completed' };
      }
      if (action === 'pause') {
        const updated = await updateOrdisGoalStatus({
          accountScope: scope,
          id: id ?? '',
          status: 'paused',
          ...(progressSummary !== undefined ? { progressSummary } : {}),
          adapter,
        });
        return { updated, id, status: 'paused' };
      }
      if (action === 'delete') {
        const deleted = await deleteOrdisGoal({
          accountScope: scope,
          id: id ?? '',
          adapter,
        });
        return { deleted, id };
      }
      const goals = await listOrdisGoals({
        accountScope: scope,
        ...(status ? { status } : {}),
        limit: limit ?? 30,
        adapter,
      });
      return { count: goals.length, goals };
    },

    async searchPastSessions({ query, limit }) {
      const hits = await searchAssistantSessionsHybrid(scope, query, {
        limit: limit ?? 6,
      });
      return { count: hits.length, hits };
    },

    async inspectGameScreen({ reason, focus }) {
      let consent: 'off' | 'warframe_only' | 'active_window' = 'off';
      if (typeof localStorage !== 'undefined') {
        try {
          const store = parseStoredAssistantConfigStore(
            localStorage.getItem(ASSISTANT_PROFILES_STORAGE_KEY),
            localStorage.getItem(ASSISTANT_CONFIG_STORAGE_KEY),
          );
          const profile = getActiveAssistantProfile(store);
          if (
            profile.agenticVisionConsent === 'warframe_only' ||
            profile.agenticVisionConsent === 'active_window'
          ) {
            consent = profile.agenticVisionConsent;
          }
        } catch {
          consent = 'off';
        }
      }

      if (consent === 'off') {
        return {
          ok: false,
          consentRequired: true,
          messageZh:
            '未开启看屏授权。请前往「设置 → Ordis AI 助手 → 隐私与看屏授权」选择「仅允许 Warframe 窗口」或「允许前景窗口」后再使用。',
          messageEn:
            'Agentic screen inspection consent is disabled. Enable "Warframe Window Only" or "Active Foreground Window" in Settings -> Ordis AI -> Privacy & Vision Consent first.',
        };
      }

      if (!isNative) {
        return {
          ok: false,
          consentRequired: false,
          messageZh: '授权截屏仅在桌面端应用中可用。',
          messageEn: 'Authorized window capture requires the desktop runtime.',
        };
      }

      const scopeMode = consent === 'active_window' ? 'active_foreground' : 'warframe_only';
      const captured = await invokeFn<{
        ok?: boolean;
        mimeType?: string;
        dataUrl?: string;
        width?: number;
        height?: number;
        scopeMode?: string;
        sourceCategory?: string;
      }>('capture_authorized_window_image', { scopeMode });

      return {
        ok: captured?.ok !== false,
        mimeType: captured?.mimeType ?? 'image/png',
        ...(captured?.dataUrl ? { dataUrl: captured.dataUrl } : {}),
        width: captured?.width,
        height: captured?.height,
        scopeMode: captured?.scopeMode ?? scopeMode,
        sourceCategory: captured?.sourceCategory ?? (scopeMode === 'warframe_only' ? 'warframe' : 'other'),
        hasImageData: Boolean(captured?.dataUrl),
        focus: focus ?? 'general',
        ...(reason ? { reason } : {}),
      };
    },
  };
}
