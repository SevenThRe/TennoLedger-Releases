/**
 * Pure domain contract for Ordis Desktop Environment Perception (4 grouped switches),
 * Unified Bubble-to-Chat Companion Utterance Ring, Live In-App Selection Context,
 * and On-Demand Multilingual Neural Embedding Pack status.
 * Zero React/Tauri/DOM/localStorage dependencies (ARCH001 pure model).
 */
import type { AgenticVisionConsent } from './assistantConfigModel.ts';

export const ORDIS_DESKTOP_ENV_STORAGE_KEY = 'tennoledger.ordis.desktopEnv.v1';
export const ORDIS_DESKTOP_ENV_SYNC_EVENT = 'ordis-desktop-env-updated';
export const ORDIS_LIVE_SELECTION_EVENT = 'ordis-live-ui-selection';
export const ORDIS_COMPANION_UTTERANCE_EVENT = 'ordis-companion-utterance';

export type DesktopEnvironmentPrefs = {
  /** Switch 1: Live OS window titlebar riding, Z-order culling, GetLastInputInfo AFK doze & welcome-back brief */
  windowAndPresence: boolean;
  /** Switch 2: System media playback awareness & WASAPI audio peak rhythm sway */
  mediaAndBeatSync: boolean;
  /** Switch 3: Screen inspection scope ('off' | 'warframe_only' | 'active_window') & drag-drop image feeding */
  visionConsent: AgenticVisionConsent;
  /** Switch 4: Opt-in clipboard Warframe.market whisper / build snippet quick-assist bubble */
  clipboardAssist: boolean;
};

export const DEFAULT_DESKTOP_ENVIRONMENT_PREFS: Readonly<DesktopEnvironmentPrefs> = {
  windowAndPresence: true,
  mediaAndBeatSync: false,
  visionConsent: 'off',
  clipboardAssist: false,
};

export type DesktopWindowCategory =
  | 'warframe'
  | 'browser'
  | 'editor'
  | 'media'
  | 'chat'
  | 'other';

export type TrackedWindowBounds = {
  hwnd: number;
  x: number;
  y: number;
  width: number;
  height: number;
  minimized: boolean;
  visible: boolean;
  category: DesktopWindowCategory;
};

export type DesktopEnvironmentSnapshot = {
  osIdleMs: number;
  trackedWindow: TrackedWindowBounds | null;
  mediaPlaying: boolean;
  mediaApp: string | null;
  mediaTitle: string | null;
  audioPeak: number;
  beatOnset?: boolean;
  bpmEstimate?: number;
};

export type CompanionUtteranceRecord = {
  id: string;
  kind: string;
  text: string;
  atMs: number;
};

export type LiveUiSelectionSurface =
  | 'riven'
  | 'loadout'
  | 'relic'
  | 'foundry'
  | 'market'
  | 'trade'
  | 'item';

export type LiveUiSelectionContext = {
  surface: LiveUiSelectionSurface;
  title: string;
  subtitle?: string;
  itemId?: string;
  details?: string;
  updatedAtMs: number;
};

export type MultilingualMirrorSource = 'hf_mirror' | 'huggingface';

export type MultilingualModelStatus = {
  installed: boolean;
  activeModelId: string;
  modelName: string;
  dimensions: number;
  totalBytes: number;
  downloading: boolean;
  progressPct: number;
  error: string | null;
};

export function parseDesktopEnvironmentPrefs(
  raw: string | null | undefined,
  fallbackVisionConsent?: AgenticVisionConsent,
): DesktopEnvironmentPrefs {
  const baseVision: AgenticVisionConsent =
    fallbackVisionConsent === 'warframe_only' ||
    fallbackVisionConsent === 'active_window' ||
    fallbackVisionConsent === 'off'
      ? fallbackVisionConsent
      : DEFAULT_DESKTOP_ENVIRONMENT_PREFS.visionConsent;

  if (!raw || !raw.trim()) {
    return {
      ...DEFAULT_DESKTOP_ENVIRONMENT_PREFS,
      visionConsent: baseVision,
    };
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ...DEFAULT_DESKTOP_ENVIRONMENT_PREFS,
        visionConsent: baseVision,
      };
    }
    const rec = parsed as Record<string, unknown>;
    const visionConsent: AgenticVisionConsent =
      rec.visionConsent === 'off' ||
      rec.visionConsent === 'warframe_only' ||
      rec.visionConsent === 'active_window'
        ? rec.visionConsent
        : baseVision;

    return {
      windowAndPresence:
        typeof rec.windowAndPresence === 'boolean'
          ? rec.windowAndPresence
          : DEFAULT_DESKTOP_ENVIRONMENT_PREFS.windowAndPresence,
      mediaAndBeatSync:
        typeof rec.mediaAndBeatSync === 'boolean'
          ? rec.mediaAndBeatSync
          : DEFAULT_DESKTOP_ENVIRONMENT_PREFS.mediaAndBeatSync,
      visionConsent,
      clipboardAssist:
        typeof rec.clipboardAssist === 'boolean'
          ? rec.clipboardAssist
          : DEFAULT_DESKTOP_ENVIRONMENT_PREFS.clipboardAssist,
    };
  } catch {
    return {
      ...DEFAULT_DESKTOP_ENVIRONMENT_PREFS,
      visionConsent: baseVision,
    };
  }
}

export function serializeDesktopEnvironmentPrefs(prefs: DesktopEnvironmentPrefs): string {
  return JSON.stringify({
    windowAndPresence: Boolean(prefs.windowAndPresence),
    mediaAndBeatSync: Boolean(prefs.mediaAndBeatSync),
    visionConsent: prefs.visionConsent,
    clipboardAssist: Boolean(prefs.clipboardAssist),
  });
}

export function appendCompanionUtterance(
  existing: readonly CompanionUtteranceRecord[],
  entry: CompanionUtteranceRecord,
  maxEntries = 8,
): CompanionUtteranceRecord[] {
  const cleanText = entry.text.replace(/\s+/g, ' ').trim().slice(0, 260);
  if (!cleanText) return [...existing];
  const deduped = existing.filter(
    prev => !(prev.text === cleanText && Math.abs(entry.atMs - prev.atMs) < 15_000),
  );
  const next = [
    ...deduped,
    {
      id: entry.id,
      kind: entry.kind,
      text: cleanText,
      atMs: entry.atMs,
    },
  ];
  return next.slice(-Math.max(1, maxEntries));
}

export type AfkPresenceTransition = {
  isAfk: boolean;
  afkStartedAtMs: number | null;
  shouldDoze: boolean;
  returnedAfterMs: number | null;
};

export function evaluateAfkPresenceTransition(params: {
  prevIsAfk: boolean;
  prevAfkStartedAtMs: number | null;
  osIdleMs: number;
  nowMs: number;
  afkEnterThresholdMs?: number;
  welcomeBackMinAwayMs?: number;
}): AfkPresenceTransition {
  const enterMs = params.afkEnterThresholdMs ?? 5 * 60_000;
  const welcomeMinMs = params.welcomeBackMinAwayMs ?? 15 * 60_000;
  const idleMs = Math.max(0, params.osIdleMs);

  if (idleMs >= enterMs) {
    const startedAt =
      params.prevIsAfk && params.prevAfkStartedAtMs !== null
        ? params.prevAfkStartedAtMs
        : params.nowMs - idleMs;
    return {
      isAfk: true,
      afkStartedAtMs: startedAt,
      shouldDoze: true,
      returnedAfterMs: null,
    };
  }

  if (params.prevIsAfk) {
    const awayDuration =
      params.prevAfkStartedAtMs !== null
        ? Math.max(0, params.nowMs - params.prevAfkStartedAtMs)
        : 0;
    return {
      isAfk: false,
      afkStartedAtMs: null,
      shouldDoze: false,
      returnedAfterMs: awayDuration >= welcomeMinMs ? awayDuration : null,
    };
  }

  return {
    isAfk: false,
    afkStartedAtMs: null,
    shouldDoze: false,
    returnedAfterMs: null,
  };
}

export type ClipboardCompanionHint = {
  kind: 'wfm_whisper' | 'build_snippet';
  fingerprint: string;
  itemName?: string;
  platinum?: number;
  player?: string;
  summaryZh: string;
  summaryEn: string;
  suggestedPromptZh: string;
  suggestedPromptEn: string;
};

const WFM_WHISPER_RE =
  /^\/w\s+([^\s]+)\s+Hi!\s*I\s+want\s+to\s+(buy|sell):\s*(?:x(\d+)\s+)?["\[]?([^"\](\r\n]+?)(?:\s*\([^)\r\n]*\))?["\]]?(?:\s*\([^)\r\n]*\))?\s+for\s+(\d+)\s+platinum/i;

const SENSITIVE_CLIPBOARD_RE =
  /(?:sk-[a-zA-Z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{16,}|AIza[0-9A-Za-z_-]{20,}|password\s*[:=])/i;

export function detectClipboardCompanionHint(rawText: string): ClipboardCompanionHint | null {
  if (typeof rawText !== 'string') return null;
  const trimmed = rawText.trim();
  if (trimmed.length < 12 || trimmed.length > 600) return null;
  if (SENSITIVE_CLIPBOARD_RE.test(trimmed)) return null;

  const wfmMatch = WFM_WHISPER_RE.exec(trimmed);
  if (wfmMatch) {
    const player = wfmMatch[1].trim();
    const action = wfmMatch[2].toLowerCase();
    const itemName = wfmMatch[4].trim();
    const platinum = Number.parseInt(wfmMatch[5], 10);
    if (!itemName || !Number.isFinite(platinum) || platinum <= 0) return null;
    const isBuy = action === 'buy';
    return {
      kind: 'wfm_whisper',
      fingerprint: `wfm:${player}:${action}:${itemName.toLowerCase()}:${platinum}`,
      itemName,
      platinum,
      player,
      summaryZh: isBuy
        ? `检测到交易密语：拟以 ${platinum}p 向 ${player} 购买 ${itemName}`
        : `检测到交易密语：拟以 ${platinum}p 出售 ${itemName}`,
      summaryEn: isBuy
        ? `WFM whisper detected: buying ${itemName} for ${platinum}p from ${player}`
        : `WFM whisper detected: selling ${itemName} for ${platinum}p`,
      suggestedPromptZh: `帮我核对一下 ${itemName} 当前市场底价和我的库存，${platinum}p 划算吗？`,
      suggestedPromptEn: `Check current market floor and my stock for ${itemName} — is ${platinum}p a good deal?`,
    };
  }

  if (
    /overframe\.gg\/build\//i.test(trimmed) ||
    (/(?:镀层|Galvanized|Primed|执刑官|Archon)/i.test(trimmed) &&
      trimmed.split(/[,，\n+]/).length >= 5)
  ) {
    const preview = trimmed.replace(/\s+/g, ' ').slice(0, 48);
    return {
      kind: 'build_snippet',
      fingerprint: `build:${preview.toLowerCase()}`,
      summaryZh: '检测到剪贴板配卡方案，点击让 Ordis 核验缺卡与极化',
      summaryEn: 'Build snippet copied — click to let Ordis verify owned mods & polarities',
      suggestedPromptZh: `帮我分析并核验这套配卡：\n${trimmed.slice(0, 420)}`,
      suggestedPromptEn: `Analyze and verify my inventory for this build:\n${trimmed.slice(0, 420)}`,
    };
  }

  return null;
}
