/**
 * Pure domain model for Warframe interruptibility gating and gameplay session tracking.
 * Zero React/Tauri/DOM/localStorage dependencies (ARCH001 pure model).
 */

export type GameMissionPhase = 'orbiter' | 'loading' | 'in_mission' | 'extraction';

export type DesktopWindowCategory =
  | 'warframe'
  | 'tennoledger'
  | 'browser'
  | 'media'
  | 'editor'
  | 'chat'
  | 'other';

export type DesktopInterruptibilitySnapshot = {
  gameRunning: boolean;
  gameForeground: boolean;
  notificationState: string;
  exclusiveFullscreen: boolean;
  busyOrPresentation: boolean;
  activeWindowCategory: string;
};

export type ProactivePriority = 'low' | 'normal' | 'high' | 'critical';

export type InterruptibilityAction =
  | 'allow_full'
  | 'audio_only_fullscreen'
  | 'audio_or_minimal_combat'
  | 'defer_to_orbiter'
  | 'suppress_combat'
  | 'suppress_busy';

export type InterruptibilityDecision = {
  action: InterruptibilityAction;
  allowVisualBubble: boolean;
  allowAudio: boolean;
  allowAutonomousMotion: boolean;
  deferUntilOrbiter: boolean;
  reason: string;
};

export type GameMissionStateEvent = {
  accountScope?: string;
  phase: GameMissionPhase;
  missionTag?: string | null;
  era?: string | null;
  capturedAt?: string;
};

export type GameplaySessionTracker = {
  activeSinceMs: number | null;
  lastActiveMs: number | null;
  accumulatedMs: number;
  lastPhase: GameMissionPhase;
};

export const GAMEPLAY_SESSION_RESET_GAP_MS = 20 * 60 * 1000;

const VALID_MISSION_PHASES: ReadonlySet<GameMissionPhase> = new Set([
  'orbiter',
  'loading',
  'in_mission',
  'extraction',
]);

export function normalizeGameMissionPhase(raw: unknown): GameMissionPhase {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase() as GameMissionPhase;
    if (VALID_MISSION_PHASES.has(clean)) {
      return clean;
    }
  }
  return 'orbiter';
}

export function parseGameMissionStatePayload(raw: unknown): GameMissionStateEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.phase !== 'string') return null;
  const phase = obj.phase.trim().toLowerCase() as GameMissionPhase;
  if (!VALID_MISSION_PHASES.has(phase)) return null;
  return {
    ...(typeof obj.accountScope === 'string' && obj.accountScope.trim()
      ? { accountScope: obj.accountScope.trim() }
      : {}),
    phase,
    ...(typeof obj.missionTag === 'string' && obj.missionTag.trim()
      ? { missionTag: obj.missionTag.trim().slice(0, 96) }
      : { missionTag: null }),
    ...(typeof obj.era === 'string' && obj.era.trim()
      ? { era: obj.era.trim().slice(0, 32) }
      : { era: null }),
    ...(typeof obj.capturedAt === 'string' && obj.capturedAt.trim()
      ? { capturedAt: obj.capturedAt.trim() }
      : {}),
  };
}

export function evaluateInterruptibility(input: {
  desktop: DesktopInterruptibilitySnapshot | null;
  missionPhase: GameMissionPhase;
  priority: ProactivePriority;
  userBusyInUi: boolean;
}): InterruptibilityDecision {
  const { desktop, missionPhase, priority, userBusyInUi } = input;
  const activeCategory = (desktop?.activeWindowCategory ?? '').trim().toLowerCase();

  if (desktop?.exclusiveFullscreen) {
    if (priority === 'critical' || priority === 'high') {
      return {
        action: 'audio_only_fullscreen',
        allowVisualBubble: false,
        allowAudio: true,
        allowAutonomousMotion: false,
        deferUntilOrbiter: false,
        reason: 'exclusive_fullscreen_audio_only',
      };
    }
    if (priority === 'normal') {
      return {
        action: 'defer_to_orbiter',
        allowVisualBubble: false,
        allowAudio: false,
        allowAutonomousMotion: false,
        deferUntilOrbiter: true,
        reason: 'exclusive_fullscreen_deferred',
      };
    }
    return {
      action: 'suppress_combat',
      allowVisualBubble: false,
      allowAudio: false,
      allowAutonomousMotion: false,
      deferUntilOrbiter: false,
      reason: 'exclusive_fullscreen_suppressed',
    };
  }

  const inActiveCombat =
    (missionPhase === 'in_mission' || missionPhase === 'loading') &&
    Boolean(desktop?.gameForeground);

  if (inActiveCombat) {
    if (priority === 'low') {
      return {
        action: 'suppress_combat',
        allowVisualBubble: false,
        allowAudio: false,
        allowAutonomousMotion: false,
        deferUntilOrbiter: false,
        reason: 'in_mission_foreground_suppressed',
      };
    }
    if (priority === 'normal') {
      return {
        action: 'defer_to_orbiter',
        allowVisualBubble: false,
        allowAudio: false,
        allowAutonomousMotion: false,
        deferUntilOrbiter: true,
        reason: 'in_mission_foreground_deferred',
      };
    }
    return {
      action: 'audio_or_minimal_combat',
      allowVisualBubble: !userBusyInUi,
      allowAudio: true,
      allowAutonomousMotion: false,
      deferUntilOrbiter: false,
      reason: 'in_mission_foreground_minimal',
    };
  }

  if (desktop?.busyOrPresentation || activeCategory === 'media') {
    if (priority === 'low') {
      return {
        action: 'suppress_busy',
        allowVisualBubble: false,
        allowAudio: false,
        allowAutonomousMotion: false,
        deferUntilOrbiter: false,
        reason: activeCategory === 'media' ? 'media_playback_suppressed' : 'busy_or_presentation_suppressed',
      };
    }
    if (priority === 'normal') {
      return {
        action: 'defer_to_orbiter',
        allowVisualBubble: false,
        allowAudio: false,
        allowAutonomousMotion: false,
        deferUntilOrbiter: true,
        reason: activeCategory === 'media' ? 'media_playback_deferred' : 'busy_or_presentation_deferred',
      };
    }
    return {
      action: 'audio_or_minimal_combat',
      allowVisualBubble: !userBusyInUi && !desktop?.busyOrPresentation,
      allowAudio: true,
      allowAutonomousMotion: false,
      deferUntilOrbiter: false,
      reason: 'busy_or_media_high_priority',
    };
  }

  if (userBusyInUi) {
    if (priority === 'low') {
      return {
        action: 'suppress_busy',
        allowVisualBubble: false,
        allowAudio: false,
        allowAutonomousMotion: false,
        deferUntilOrbiter: false,
        reason: 'user_busy_in_ui_suppressed',
      };
    }
    if (priority === 'normal') {
      return {
        action: 'defer_to_orbiter',
        allowVisualBubble: false,
        allowAudio: false,
        allowAutonomousMotion: false,
        deferUntilOrbiter: true,
        reason: 'user_busy_in_ui_deferred',
      };
    }
    return {
      action: 'audio_or_minimal_combat',
      allowVisualBubble: false,
      allowAudio: true,
      allowAutonomousMotion: false,
      deferUntilOrbiter: false,
      reason: 'user_busy_in_ui_audio_only',
    };
  }

  return {
    action: 'allow_full',
    allowVisualBubble: true,
    allowAudio: true,
    allowAutonomousMotion: true,
    deferUntilOrbiter: false,
    reason: 'clear_to_interact',
  };
}

export function createGameplaySessionTracker(): GameplaySessionTracker {
  return {
    activeSinceMs: null,
    lastActiveMs: null,
    accumulatedMs: 0,
    lastPhase: 'orbiter',
  };
}

export function updateGameplaySessionTracker(
  tracker: GameplaySessionTracker,
  signal: {
    gameRunning: boolean;
    missionPhase: GameMissionPhase;
    nowMs: number;
  },
): GameplaySessionTracker {
  const nowMs = Number.isFinite(signal.nowMs) ? signal.nowMs : 0;
  const isPlaying =
    signal.gameRunning ||
    signal.missionPhase === 'loading' ||
    signal.missionPhase === 'in_mission';

  if (tracker.activeSinceMs !== null) {
    const refLast = tracker.lastActiveMs ?? tracker.activeSinceMs;
    const gapSinceLast = Math.max(0, nowMs - refLast);
    if (gapSinceLast >= GAMEPLAY_SESSION_RESET_GAP_MS) {
      if (isPlaying) {
        return {
          activeSinceMs: nowMs,
          lastActiveMs: nowMs,
          accumulatedMs: 0,
          lastPhase: signal.missionPhase,
        };
      }
      return {
        activeSinceMs: null,
        lastActiveMs: null,
        accumulatedMs: 0,
        lastPhase: signal.missionPhase,
      };
    }

    if (isPlaying) {
      return {
        activeSinceMs: tracker.activeSinceMs,
        lastActiveMs: Math.max(refLast, nowMs),
        accumulatedMs: tracker.accumulatedMs,
        lastPhase: signal.missionPhase,
      };
    }

    const segmentMs = Math.max(0, refLast - tracker.activeSinceMs);
    return {
      activeSinceMs: null,
      lastActiveMs: Math.max(refLast, nowMs),
      accumulatedMs: tracker.accumulatedMs + segmentMs,
      lastPhase: signal.missionPhase,
    };
  }

  const gapSincePaused =
    tracker.lastActiveMs !== null ? Math.max(0, nowMs - tracker.lastActiveMs) : Infinity;

  if (gapSincePaused >= GAMEPLAY_SESSION_RESET_GAP_MS) {
    if (isPlaying) {
      return {
        activeSinceMs: nowMs,
        lastActiveMs: nowMs,
        accumulatedMs: 0,
        lastPhase: signal.missionPhase,
      };
    }
    return {
      activeSinceMs: null,
      lastActiveMs: null,
      accumulatedMs: 0,
      lastPhase: signal.missionPhase,
    };
  }

  if (isPlaying) {
    return {
      activeSinceMs: nowMs,
      lastActiveMs: nowMs,
      accumulatedMs: tracker.accumulatedMs,
      lastPhase: signal.missionPhase,
    };
  }

  return {
    ...tracker,
    lastPhase: signal.missionPhase,
  };
}

export function computeGameplaySessionMinutes(
  tracker: GameplaySessionTracker,
  nowMs: number,
): number {
  if (!Number.isFinite(nowMs)) return 0;
  if (tracker.activeSinceMs !== null) {
    const refLast = tracker.lastActiveMs ?? tracker.activeSinceMs;
    if (nowMs - refLast >= GAMEPLAY_SESSION_RESET_GAP_MS) {
      return 0;
    }
    const activeMs = Math.max(0, nowMs - tracker.activeSinceMs);
    return Math.floor((tracker.accumulatedMs + activeMs) / 60_000);
  }
  if (tracker.lastActiveMs === null) return 0;
  if (nowMs - tracker.lastActiveMs >= GAMEPLAY_SESSION_RESET_GAP_MS) {
    return 0;
  }
  return Math.floor(Math.max(0, tracker.accumulatedMs) / 60_000);
}
