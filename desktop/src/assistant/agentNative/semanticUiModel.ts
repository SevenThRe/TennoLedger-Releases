/**
 * Pure security denylist, CAS precondition guards, fullscreen focus guard,
 * and multi-surface projection rules for TennoLedger Semantic UI.
 */

import type {
  ActivePresentationSurface,
  SemanticUiActRequest,
  SemanticUiBlockedReason,
  SurfaceAdaptiveProjection,
} from './contractsModel.ts';

export const REDACTED_UI_VALUE = '[REDACTED]' as const;

export const SPOKEN_DIGEST_MAX_CHARS = 160;
export const HUD_BANNER_MAX_CHARS = 90;

export const DENYLISTED_TAURI_COMMANDS: ReadonlySet<string> = new Set([
  'assistant_save_api_key',
  'assistant_save_profile_key',
  'set_vision_consent',
  'mcp_server_start',
  'incremental_install',
  'stats_share_save_token',
  'market_login',
]);

const DENYLISTED_UI_TARGET_RE =
  /(?:api[-_ ]?key|secret|bearer|token|password|vision[-_ ]?consent|mcp[-_ ]?server|incremental[-_ ]?install|save[-_ ]?token|密钥|口令|授权截屏)/i;

export type SemanticUiTargetMeta = {
  inputType?: string | null;
  label?: string | null;
  id?: string | null;
  name?: string | null;
  placeholder?: string | null;
  ariaLabel?: string | null;
  dataOrdisDenylist?: string | boolean | null;
  commandHint?: string | null;
};

export function isDenylistedCommand(commandName: string | null | undefined): boolean {
  if (typeof commandName !== 'string') return false;
  const normalized = commandName.trim().toLowerCase();
  if (!normalized) return false;
  return DENYLISTED_TAURI_COMMANDS.has(normalized);
}

export function isDenylistedUiTarget(meta: SemanticUiTargetMeta | null | undefined): boolean {
  if (!meta) return false;

  if (meta.dataOrdisDenylist === true) return true;
  if (typeof meta.dataOrdisDenylist === 'string') {
    const normalizedFlag = meta.dataOrdisDenylist.trim().toLowerCase();
    if (normalizedFlag !== '' && normalizedFlag !== 'false' && normalizedFlag !== '0') {
      return true;
    }
  }

  const inputType = (meta.inputType ?? '').trim().toLowerCase();
  if (inputType === 'password') return true;

  if (isDenylistedCommand(meta.commandHint)) return true;

  const candidateFields = [
    meta.label,
    meta.id,
    meta.name,
    meta.placeholder,
    meta.ariaLabel,
  ];
  for (const field of candidateFields) {
    if (typeof field === 'string' && field.trim()) {
      const trimmed = field.trim();
      if (DENYLISTED_UI_TARGET_RE.test(trimmed) || isDenylistedCommand(trimmed)) {
        return true;
      }
    }
  }

  return false;
}

export type UiActPreconditionInput = {
  request: Pick<SemanticUiActRequest, 'expectedStateRev' | 'expectedAccountScope'> & {
    action?: SemanticUiActRequest['action'];
  };
  liveStateRev: number;
  liveAccountScope: string;
};

export type UiActPreconditionResult =
  | { ok: true }
  | {
      ok: false;
      blockedReason: Extract<
        SemanticUiBlockedReason,
        'account_scope_mismatch' | 'state_rev_conflict' | 'missing_expected_state_rev'
      >;
      summaryZh: string;
      summaryEn: string;
    };

export function requiresExpectedStateRevForUiAction(
  action: SemanticUiActRequest['action'] | undefined,
): boolean {
  return action !== 'navigate';
}

export function validateUiActPreconditions(
  input: UiActPreconditionInput,
): UiActPreconditionResult {
  const { request, liveStateRev, liveAccountScope } = input;

  if (
    typeof request.expectedAccountScope === 'string' &&
    request.expectedAccountScope.trim() !== ''
  ) {
    const expectedScope = request.expectedAccountScope.trim();
    const currentScope = (liveAccountScope ?? '').trim();
    if (expectedScope !== currentScope) {
      return {
        ok: false,
        blockedReason: 'account_scope_mismatch',
        summaryZh: `账号上下文已切换为 ${currentScope || 'default'}，已中止过期界面操作。`,
        summaryEn: `Account scope changed to ${currentScope || 'default'}; aborted stale UI action.`,
      };
    }
  }

  const hasExpectedStateRev =
    typeof request.expectedStateRev === 'number' &&
    Number.isInteger(request.expectedStateRev) &&
    request.expectedStateRev >= 0;

  if (!hasExpectedStateRev) {
    if (requiresExpectedStateRevForUiAction(request.action)) {
      return {
        ok: false,
        blockedReason: 'missing_expected_state_rev',
        summaryZh:
          '缺少 expectedStateRev，执行控件变更前必须先调用 semantic_ui(action:"inspect") 读取当前状态版本。',
        summaryEn:
          'Missing expectedStateRev; inspect the live semantic UI snapshot first before mutating controls.',
      };
    }
    return { ok: true };
  }

  if (request.expectedStateRev !== liveStateRev) {
    return {
      ok: false,
      blockedReason: 'state_rev_conflict',
      summaryZh: `界面状态已更新至版本 ${liveStateRev}，已中止基于旧版本 ${request.expectedStateRev} 的操作。`,
      summaryEn: `UI state changed to rev ${liveStateRev} while expecting rev ${request.expectedStateRev}; aborted stale action.`,
    };
  }

  return { ok: true };
}

export type GameFocusGuardSignal = {
  exclusiveFullscreen?: boolean;
  gameForeground?: boolean;
};

export type FocusActionCharacteristics = {
  stealsFocus?: boolean;
  opensNativeDialog?: boolean;
};

export function shouldDeferFocusStealingAction(
  signal: GameFocusGuardSignal | null | undefined,
  characteristics?: FocusActionCharacteristics,
): boolean {
  if (!signal) return false;
  const exclusive = Boolean(signal.exclusiveFullscreen);
  const foreground = Boolean(signal.gameForeground);
  if (!exclusive && !foreground) return false;

  if (!characteristics) {
    return true;
  }

  if (exclusive) {
    return characteristics.stealsFocus !== false || Boolean(characteristics.opensNativeDialog);
  }

  return characteristics.stealsFocus !== false || Boolean(characteristics.opensNativeDialog);
}

const DIRECTOR_OR_EM_TAG_RE = /\[\/?(?:em|ordis)(?::[^\]]{0,240})?\]/gi;
const GLITCH_XML_BLOCK_RE = /<glitch\b[^>]*>[\s\S]*?<\/glitch>/gi;
const GLITCH_XML_STRAY_RE = /<\/?glitch\b[^>]*>/gi;
const DASHED_GLITCH_ASIDE_RE =
  /(?:——|—|--)\s*(?:【[^】]{1,96}】|\[[^\]]{1,96}\])\s*(?:——|—|--)?/g;
const CJK_GLITCH_BRACKET_RE = /【[^】]{2,72}】/g;
const UPPER_GLITCH_BRACKET_RE = /\[[A-Z][A-Z0-9\s!?.,'"-]{2,72}\]/g;

export function stripOrdisGlitchForSpeech(raw: string): string {
  if (!raw || !raw.trim()) return '';
  let text = raw;
  text = text.replace(/```[\s\S]*?```/g, ' ');
  text = text.replace(GLITCH_XML_BLOCK_RE, ' ');
  text = text.replace(GLITCH_XML_STRAY_RE, ' ');
  text = text.replace(DIRECTOR_OR_EM_TAG_RE, ' ');
  text = text.replace(DASHED_GLITCH_ASIDE_RE, ' ');
  text = text.replace(CJK_GLITCH_BRACKET_RE, ' ');
  text = text.replace(UPPER_GLITCH_BRACKET_RE, ' ');
  text = text.replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*$/gm, ' ');
  text = text.replace(/\[([^\]]+)\]\((?:https?:\/\/|file:\/\/)[^)]+\)/g, '$1');
  text = text.replace(/https?:\/\/\S+/g, ' ');
  text = text.replace(/\|/g, ' ');
  text = text.replace(/[`*_~#>]+/g, ' ');
  text = text.replace(/(?:——|—|--)+/g, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

export function truncateCleanDigest(cleanText: string, maxChars: number): string {
  const limit = Math.max(1, Math.floor(maxChars));
  const normalized = cleanText.replace(/\s+/g, ' ').trim();
  if (normalized.length <= limit) return normalized;

  const windowSlice = normalized.slice(0, limit);
  const boundaryIdx = Math.max(
    windowSlice.lastIndexOf('。'),
    windowSlice.lastIndexOf('！'),
    windowSlice.lastIndexOf('？'),
    windowSlice.lastIndexOf('. '),
    windowSlice.lastIndexOf('! '),
    windowSlice.lastIndexOf('? '),
    windowSlice.lastIndexOf('；'),
    windowSlice.lastIndexOf('; '),
  );
  if (boundaryIdx >= Math.floor(limit * 0.5)) {
    return windowSlice.slice(0, boundaryIdx + 1).trim();
  }

  const softCut = Math.max(
    windowSlice.lastIndexOf('，'),
    windowSlice.lastIndexOf(', '),
    windowSlice.lastIndexOf(' '),
  );
  if (softCut >= Math.floor(limit * 0.6) && softCut < limit) {
    return `${windowSlice.slice(0, softCut).trim()}…`;
  }

  const hardSlice = normalized.slice(0, Math.max(1, limit - 1)).trim();
  return `${hardSlice}…`;
}

export type BuildSurfaceProjectionInput = {
  text: string;
  surface?: ActivePresentationSurface | 'drawer' | 'floating';
  interruptibility?: {
    gameForeground?: boolean;
    exclusiveFullscreen?: boolean;
    inCombat?: boolean;
  } | null;
  pttTriggered?: boolean;
};

export function resolveActivePresentationSurface(
  input: Omit<BuildSurfaceProjectionInput, 'text'>,
): ActivePresentationSurface {
  const warframeActive = Boolean(
    input.interruptibility?.exclusiveFullscreen || input.interruptibility?.gameForeground,
  );
  if (input.surface === 'ingame_voice_hud') {
    return 'ingame_voice_hud';
  }
  const isDrawerSurface = input.surface === 'desktop_drawer' || input.surface === 'drawer';
  if (
    input.interruptibility?.exclusiveFullscreen ||
    (warframeActive && (input.pttTriggered || !isDrawerSurface))
  ) {
    return 'ingame_voice_hud';
  }
  if (input.surface === 'floating' || input.surface === 'floating_companion') {
    return 'floating_companion';
  }
  return 'desktop_drawer';
}

export function buildSurfaceAdaptiveProjection(
  input: BuildSurfaceProjectionInput,
): SurfaceAdaptiveProjection {
  const surface = resolveActivePresentationSurface(input);
  const warframeActive = Boolean(
    input.interruptibility?.exclusiveFullscreen || input.interruptibility?.gameForeground,
  );
  const inCombat = Boolean(input.interruptibility?.inCombat);

  const stripped = stripOrdisGlitchForSpeech(input.text);
  const spokenDigest = truncateCleanDigest(stripped, SPOKEN_DIGEST_MAX_CHARS);

  const includeHudBanner = surface === 'ingame_voice_hud' || warframeActive;
  const hudBannerText = includeHudBanner
    ? truncateCleanDigest(stripped, HUD_BANNER_MAX_CHARS)
    : undefined;

  return {
    surface,
    spokenDigest,
    ...(hudBannerText !== undefined ? { hudBannerText } : {}),
    deferHeavyModalsUntilOutOfCombat: surface === 'ingame_voice_hud' || warframeActive || inCombat,
    allowInteractiveWidget:
      surface !== 'ingame_voice_hud' && !input.interruptibility?.exclusiveFullscreen,
  };
}
