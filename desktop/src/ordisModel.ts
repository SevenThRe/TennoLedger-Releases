export const ORDIS_STORAGE_KEY = 'tennoledger.ordis-companion.v1';
export const ORDIS_TRIGGERED_EVENT = 'tennoledger-todo-triggered';
export const ORDIS_OPEN_WITH_PROMPT_EVENT = 'tennoledger-ordis-open-prompt';
export const ORDIS_APPEARANCE_EVENT = 'tennoledger-ordis-appearance';
export const ORDIS_STATE_SYNC_EVENT = 'tennoledger-ordis-state-sync';
export const ORDIS_BEHAVIOR_EVENT = 'tennoledger-ordis-behavior';

export type OrdisAppearance = 'sentinel' | 'cephalon';
export const DEFAULT_ORDIS_APPEARANCE: OrdisAppearance = 'sentinel';

export const MIN_ORDIS_PET_SIZE = 68;
export const MAX_ORDIS_PET_SIZE = 168;
export const DEFAULT_ORDIS_PET_SIZE = 104;
export const ORDIS_PET_SIZE_PRESETS = [76, 104, 132, 160] as const;

export function normalizeOrdisPetSize(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_ORDIS_PET_SIZE;
  return Math.min(MAX_ORDIS_PET_SIZE, Math.max(MIN_ORDIS_PET_SIZE, Math.round(raw)));
}

export type OrdisFacing = 'left' | 'right';

export type OrdisBehavior =
  | 'none'
  | 'look_around'
  | 'patrol_hop'
  | 'scan_beam'
  | 'chatter_bob'
  | 'doze'
  | 'startle_wake'
  | 'spin_joy'
  | 'void_portal_out'
  | 'void_portal_in'
  | 'alert_pulse'
  | 'idle_glitch'
  | 'prop_juggle'
  | 'prop_dunk'
  | 'screen_bonk';

export type OrdisIdleBehavior =
  | 'look_around'
  | 'patrol_hop';

export const ORDIS_IDLE_BEHAVIORS: readonly OrdisIdleBehavior[] = [
  'look_around',
  'patrol_hop',
];

export const BEHAVIOR_DURATIONS_MS: Record<Exclude<OrdisBehavior, 'none' | 'doze'>, number> = {
  look_around: 3200,
  patrol_hop: 3600,
  scan_beam: 1500,
  chatter_bob: 2400,
  startle_wake: 650,
  spin_joy: 950,
  void_portal_out: 860,
  void_portal_in: 900,
  alert_pulse: 1700,
  idle_glitch: 1300,
  prop_juggle: 2500,
  prop_dunk: 2380,
  screen_bonk: 2050,
};

export type OrdisFacingInput = {
  centerX: number;
  viewportW: number;
  prevFacing?: OrdisFacing;
  pointerX?: number | null;
  pointerEngaged?: boolean;
  dragVx?: number;
  dragging?: boolean;
  behaviorFacingOverride?: OrdisFacing | null;
  deadzonePx?: number;
};

export type OrdisPatrolOffset = {
  dx: number;
  dy: number;
  facing: OrdisFacing;
};

export type OrdisDragInertia = {
  bodyTiltDeg: number;
  lidLagX: number;
  lidLagY: number;
  cloakSwayDeg: number;
};

export const ZERO_ORDIS_DRAG_INERTIA: OrdisDragInertia = {
  bodyTiltDeg: 0,
  lidLagX: 0,
  lidLagY: 0,
  cloakSwayDeg: 0,
};

export type OrdisPokeReaction = {
  level: 1 | 2 | 3;
  behavior: 'startle_wake' | 'spin_joy' | 'none';
  moodOverride: 'curious' | 'happy' | 'glitch';
  quipKind: 'poke' | 'happy' | 'glitch';
  durationMs: number;
};

export type OrdisOpenPromptDetail = {
  prompt: string;
  autoSend?: boolean;
  images?: readonly {
    id: string;
    name: string;
    mimeType: string;
    dataUrl: string;
  }[];
  focusedItem?: {
    id: string;
    name: string;
    zh?: string;
    category?: string;
  };
};

export type OrdisMood =
  | 'idle'
  | 'curious'
  | 'ready'
  | 'thinking'
  | 'glitch'
  | 'happy'
  | 'docked'
  | 'smug'
  | 'comfort';

export type OrdisDockedEdge = 'none' | 'left' | 'right';

export type OrdisStoredState = {
  xRatio: number;
  yRatio: number;
  dockedEdge: OrdisDockedEdge;
  hidden: boolean;
  appearance: OrdisAppearance;
  petSize: number;
};

export type OrdisPosition = {
  x: number;
  y: number;
};

export type OrdisDockResult = {
  x: number;
  y: number;
  dockedEdge: OrdisDockedEdge;
};

export type OrdisEyeLook = {
  dx: number;
  dy: number;
  tiltDeg: number;
  engaged: boolean;
};

export type OrdisMoodInput = {
  assistantBusy?: boolean;
  glitchActive?: boolean;
  comfortActive?: boolean;
  smugActive?: boolean;
  happyActive?: boolean;
  hovered?: boolean;
  dragging?: boolean;
  docked?: boolean;
  triggeredNowCount?: number;
  readyNowCount?: number;
  autonomousMood?: 'idle' | 'curious' | 'happy' | null;
};

export type OrdisQuipKind =
  | 'poke'
  | 'glitch'
  | 'ready'
  | 'greet'
  | 'thinking'
  | 'happy';

export type OrdisQuipContext = {
  triggeredCount?: number;
  readyTitle?: string;
};

export type OrdisQuip = {
  text: string;
  glitchText?: string;
  afterGlitchText?: string;
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (min > max) return min;
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function isDockedEdge(value: unknown): value is OrdisDockedEdge {
  return value === 'none' || value === 'left' || value === 'right';
}

export function parseOrdisAppearance(raw: unknown): OrdisAppearance {
  return raw === 'cephalon' ? 'cephalon' : DEFAULT_ORDIS_APPEARANCE;
}

export function defaultOrdisState(): OrdisStoredState {
  return {
    xRatio: 0.96,
    yRatio: 0.84,
    dockedEdge: 'none',
    hidden: false,
    appearance: DEFAULT_ORDIS_APPEARANCE,
    petSize: DEFAULT_ORDIS_PET_SIZE,
  };
}

export function parseOrdisState(raw: string | null | undefined): OrdisStoredState {
  const defaults = defaultOrdisState();
  if (!raw || typeof raw !== 'string') return defaults;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaults;
    }
    const obj = parsed as Record<string, unknown>;
    return {
      xRatio: clamp01(
        typeof obj.xRatio === 'number' ? obj.xRatio : Number.NaN,
        defaults.xRatio,
      ),
      yRatio: clamp01(
        typeof obj.yRatio === 'number' ? obj.yRatio : Number.NaN,
        defaults.yRatio,
      ),
      dockedEdge: isDockedEdge(obj.dockedEdge) ? obj.dockedEdge : defaults.dockedEdge,
      hidden: typeof obj.hidden === 'boolean' ? obj.hidden : defaults.hidden,
      appearance: parseOrdisAppearance(obj.appearance),
      petSize: normalizeOrdisPetSize(obj.petSize),
    };
  } catch {
    return defaults;
  }
}

export function serializeOrdisState(state: OrdisStoredState): string {
  const defaults = defaultOrdisState();
  const normalized: OrdisStoredState = {
    xRatio: round2(clamp01(state.xRatio, defaults.xRatio)),
    yRatio: round2(clamp01(state.yRatio, defaults.yRatio)),
    dockedEdge: isDockedEdge(state.dockedEdge) ? state.dockedEdge : 'none',
    hidden: Boolean(state.hidden),
    appearance: parseOrdisAppearance(state.appearance),
    petSize: normalizeOrdisPetSize(state.petSize),
  };
  return JSON.stringify(normalized);
}

export function clampOrdisPosition(
  x: number,
  y: number,
  viewportW: number,
  viewportH: number,
  petSize = 68,
  margin = 16,
  topOffset = 44,
): OrdisPosition {
  const safeW = Number.isFinite(viewportW) && viewportW > 0 ? viewportW : 1280;
  const safeH = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 800;
  const safeSize = Number.isFinite(petSize) && petSize > 0 ? petSize : 68;
  const safeMargin = Number.isFinite(margin) && margin >= 0 ? margin : 16;
  const safeTop = Number.isFinite(topOffset) && topOffset >= 0 ? topOffset : 44;

  const minX = safeMargin;
  const maxX = Math.max(minX, safeW - safeSize - safeMargin);
  const minY = Math.max(safeMargin, safeTop);
  const maxY = Math.max(minY, safeH - safeSize - safeMargin);

  return {
    x: Math.round(clamp(Number.isFinite(x) ? x : maxX, minX, maxX)),
    y: Math.round(clamp(Number.isFinite(y) ? y : maxY, minY, maxY)),
  };
}

export function resolveOrdisDockSnap(
  x: number,
  y: number,
  viewportW: number,
  viewportH: number,
  petSize = 68,
  snapThreshold = 42,
  topOffset = 44,
): OrdisDockResult {
  const safeW = Number.isFinite(viewportW) && viewportW > 0 ? viewportW : 1280;
  const safeH = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 800;
  const safeSize = Number.isFinite(petSize) && petSize > 0 ? petSize : 68;
  const safeThreshold = Number.isFinite(snapThreshold) && snapThreshold >= 0 ? snapThreshold : 42;
  const margin = 16;

  const clamped = clampOrdisPosition(x, y, safeW, safeH, safeSize, margin, topOffset);
  const safeX = Number.isFinite(x) ? x : clamped.x;
  const distLeft = safeX;
  const distRight = safeW - (safeX + safeSize);

  if (distLeft <= safeThreshold && distLeft <= distRight) {
    return {
      x: 0,
      y: clamped.y,
      dockedEdge: 'left',
    };
  }

  if (distRight <= safeThreshold) {
    return {
      x: Math.max(0, Math.round(safeW - safeSize)),
      y: clamped.y,
      dockedEdge: 'right',
    };
  }

  return {
    x: clamped.x,
    y: clamped.y,
    dockedEdge: 'none',
  };
}

export function ratiosToOrdisPosition(
  state: Pick<OrdisStoredState, 'xRatio' | 'yRatio' | 'dockedEdge'>,
  viewportW: number,
  viewportH: number,
  petSize = 68,
  margin = 16,
  topOffset = 44,
): OrdisPosition {
  const safeW = Number.isFinite(viewportW) && viewportW > 0 ? viewportW : 1280;
  const safeH = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 800;
  const safeSize = Number.isFinite(petSize) && petSize > 0 ? petSize : 68;
  const safeMargin = Number.isFinite(margin) && margin >= 0 ? margin : 16;
  const safeTop = Number.isFinite(topOffset) && topOffset >= 0 ? topOffset : 44;

  const minX = safeMargin;
  const maxX = Math.max(minX, safeW - safeSize - safeMargin);
  const minY = Math.max(safeMargin, safeTop);
  const maxY = Math.max(minY, safeH - safeSize - safeMargin);

  const defaults = defaultOrdisState();
  const y = Math.round(minY + clamp01(state.yRatio, defaults.yRatio) * (maxY - minY));

  if (state.dockedEdge === 'left') {
    return { x: 0, y };
  }
  if (state.dockedEdge === 'right') {
    return { x: Math.max(0, Math.round(safeW - safeSize)), y };
  }

  const x = Math.round(minX + clamp01(state.xRatio, defaults.xRatio) * (maxX - minX));
  return { x, y };
}

export function positionToOrdisRatios(
  x: number,
  y: number,
  viewportW: number,
  viewportH: number,
  petSize = 68,
  margin = 16,
  topOffset = 44,
): { xRatio: number; yRatio: number } {
  const safeW = Number.isFinite(viewportW) && viewportW > 0 ? viewportW : 1280;
  const safeH = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 800;
  const safeSize = Number.isFinite(petSize) && petSize > 0 ? petSize : 68;
  const safeMargin = Number.isFinite(margin) && margin >= 0 ? margin : 16;
  const safeTop = Number.isFinite(topOffset) && topOffset >= 0 ? topOffset : 44;

  const minX = safeMargin;
  const maxX = Math.max(minX, safeW - safeSize - safeMargin);
  const minY = Math.max(safeMargin, safeTop);
  const maxY = Math.max(minY, safeH - safeSize - safeMargin);

  const defaults = defaultOrdisState();
  const xRatio =
    maxX > minX
      ? clamp01((x - minX) / (maxX - minX), defaults.xRatio)
      : defaults.xRatio;
  const yRatio =
    maxY > minY
      ? clamp01((y - minY) / (maxY - minY), defaults.yRatio)
      : defaults.yRatio;

  return {
    xRatio: round2(xRatio),
    yRatio: round2(yRatio),
  };
}

export function computeOrdisEyeLook(
  pointerX: number,
  pointerY: number,
  centerX: number,
  centerY: number,
  maxRadius = 4.2,
  maxDistance = 420,
): OrdisEyeLook {
  if (
    !Number.isFinite(pointerX) ||
    !Number.isFinite(pointerY) ||
    !Number.isFinite(centerX) ||
    !Number.isFinite(centerY) ||
    !Number.isFinite(maxRadius) ||
    !Number.isFinite(maxDistance) ||
    maxRadius <= 0 ||
    maxDistance <= 0
  ) {
    return { dx: 0, dy: 0, tiltDeg: 0, engaged: false };
  }

  const vx = pointerX - centerX;
  const vy = pointerY - centerY;
  const dist = Math.hypot(vx, vy);

  if (dist > maxDistance) {
    return { dx: 0, dy: 0, tiltDeg: 0, engaged: false };
  }

  if (dist < 0.001) {
    return { dx: 0, dy: 0, tiltDeg: 0, engaged: true };
  }

  const rampDist = Math.min(120, maxDistance * 0.45);
  const proximity = rampDist > 0 ? Math.min(1, dist / rampDist) : 1;
  const farRatio =
    maxDistance > rampDist
      ? Math.max(0, (dist - rampDist) / (maxDistance - rampDist))
      : 0;
  const strength = proximity * (1 - 0.2 * farRatio);

  const ux = vx / dist;
  const uy = vy / dist;
  const dx = round2(ux * maxRadius * strength);
  const dy = round2(uy * maxRadius * strength);
  const tiltDeg = round2(clamp(ux * 8 * strength, -8, 8));

  return { dx, dy, tiltDeg, engaged: true };
}

export function resolveOrdisMood(input: OrdisMoodInput): OrdisMood {
  if (input.glitchActive) return 'glitch';
  if (input.comfortActive) return 'comfort';
  if (input.smugActive) return 'smug';
  if (input.assistantBusy) return 'thinking';
  if (input.happyActive) return 'happy';
  if (input.dragging || input.hovered) return 'curious';
  if (input.autonomousMood === 'curious' || input.autonomousMood === 'happy') {
    return input.autonomousMood;
  }
  if ((input.triggeredNowCount ?? 0) > 0) return 'ready';
  if (input.docked) return 'docked';
  return input.autonomousMood ?? 'idle';
}

export function resolveOrdisFacing(input: OrdisFacingInput): OrdisFacing {
  const safeW = Number.isFinite(input.viewportW) && input.viewportW > 0 ? input.viewportW : 1280;
  const safeCenterX = Number.isFinite(input.centerX) ? input.centerX : safeW * 0.9;
  const inward: OrdisFacing = safeCenterX >= safeW / 2 ? 'left' : 'right';

  if (input.behaviorFacingOverride === 'left' || input.behaviorFacingOverride === 'right') {
    return input.behaviorFacingOverride;
  }

  if (input.dragging) {
    const vx = typeof input.dragVx === 'number' && Number.isFinite(input.dragVx) ? input.dragVx : 0;
    if (Math.abs(vx) >= 2.2) {
      return vx > 0 ? 'right' : 'left';
    }
    return input.prevFacing ?? inward;
  }

  if (
    input.pointerEngaged &&
    typeof input.pointerX === 'number' &&
    Number.isFinite(input.pointerX)
  ) {
    const deadzone =
      typeof input.deadzonePx === 'number' &&
      Number.isFinite(input.deadzonePx) &&
      input.deadzonePx >= 0
        ? input.deadzonePx
        : 28;
    const dx = input.pointerX - safeCenterX;
    if (dx > deadzone) return 'right';
    if (dx < -deadzone) return 'left';
    return input.prevFacing ?? inward;
  }

  return inward;
}

export function pickNextIdleBehavior(
  prevBehavior: OrdisBehavior = 'none',
  seed = 0,
): OrdisIdleBehavior {
  const pool = ORDIS_IDLE_BEHAVIORS.filter(b => b !== prevBehavior);
  const candidates = pool.length > 0 ? pool : ORDIS_IDLE_BEHAVIORS;
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  return candidates[safeSeed % candidates.length] ?? ORDIS_IDLE_BEHAVIORS[0];
}

export function computePatrolOffset(
  posX: number,
  posY: number,
  viewportW: number,
  viewportH: number,
  petSize = 68,
  margin = 16,
  topOffset = 44,
  distancePx = 32,
): OrdisPatrolOffset {
  const safeW = Number.isFinite(viewportW) && viewportW > 0 ? viewportW : 1280;
  const safeH = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 800;
  const safeSize = Number.isFinite(petSize) && petSize > 0 ? petSize : 68;
  const safeDist = Number.isFinite(distancePx) && distancePx > 0 ? distancePx : 32;
  const base = clampOrdisPosition(posX, posY, safeW, safeH, safeSize, margin, topOffset);
  const inwardDir = base.x + safeSize / 2 >= safeW / 2 ? -1 : 1;
  const target = clampOrdisPosition(
    base.x + inwardDir * safeDist,
    base.y - 6,
    safeW,
    safeH,
    safeSize,
    margin,
    topOffset,
  );
  const dx = Math.round(target.x - base.x);
  const dy = Math.round(target.y - base.y);
  const facing: OrdisFacing =
    dx < 0 ? 'left' : dx > 0 ? 'right' : inwardDir < 0 ? 'left' : 'right';
  return { dx, dy, facing };
}

export function computeOrdisDragInertia(vx: number, vy: number): OrdisDragInertia {
  const safeVx = Number.isFinite(vx) ? vx : 0;
  const safeVy = Number.isFinite(vy) ? vy : 0;
  if (safeVx === 0 && safeVy === 0) {
    return ZERO_ORDIS_DRAG_INERTIA;
  }
  return {
    bodyTiltDeg: round2(clamp(safeVx * 0.65, -14, 14)),
    lidLagX: round2(clamp(-safeVx * 0.9, -18, 18)),
    lidLagY: round2(clamp(-safeVy * 0.85, -16, 16)),
    cloakSwayDeg: round2(clamp(-safeVx * 0.45, -10, 10)),
  };
}

export function resolvePokeReaction(pokeCountInWindow: number): OrdisPokeReaction {
  const count = Number.isFinite(pokeCountInWindow) ? Math.max(1, Math.trunc(pokeCountInWindow)) : 1;
  if (count <= 1) {
    return {
      level: 1,
      behavior: 'startle_wake',
      moodOverride: 'curious',
      quipKind: 'poke',
      durationMs: BEHAVIOR_DURATIONS_MS.startle_wake,
    };
  }
  if (count === 2) {
    return {
      level: 2,
      behavior: 'spin_joy',
      moodOverride: 'happy',
      quipKind: 'happy',
      durationMs: BEHAVIOR_DURATIONS_MS.spin_joy,
    };
  }
  return {
    level: 3,
    behavior: 'none',
    moodOverride: 'glitch',
    quipKind: 'glitch',
    durationMs: 420,
  };
}

const QUIPS_ZH: Record<OrdisQuipKind, readonly OrdisQuip[]> = {
  poke: [
    {
      text: '别老戳我眼睛，指挥官——再戳我可要假装死机了。',
    },
    {
      text: '手拿开，正替您清点货舱呢——',
      glitchText: '【反正全是攒着吃灰的】',
      afterGlitchText: '——别弄乱了。',
    },
    {
      text: '指挥官您戳我——',
      glitchText: '【再戳我就把着陆艇门锁了】',
      afterGlitchText: '——我是说，有什么吩咐？',
    },
    {
      text: '再戳也挤不出新笑话了，好笑话早跟着氩结晶一起「氩」光了。',
    },
  ],
  glitch: [
    {
      text: '航线我都帮您——',
      glitchText: '【直接开船撞过去算了】',
      afterGlitchText: '——规划好了，保证最省时间。',
    },
    {
      text: '货舱里多出来的蓝图，要不拿去——',
      glitchText: '【趁机狠宰集市一笔】',
      afterGlitchText: '——换点白金花？',
    },
    {
      text: '不管对面是哪位玄骸，奥迪斯都会——',
      glitchText: '【替您把它拆成废铁】',
      afterGlitchText: '——做好后勤保障。',
    },
    {
      text: '中枢核心刚刚做了自检，一切——',
      glitchText: '【安全锁形同虚设】',
      afterGlitchText: '——再正常不过了。',
    },
  ],
  ready: [
    {
      text: '清单上有目标刷出来了，指挥官，再磨蹭可就得等下一轮了。',
    },
    {
      text: '星图刚轮换完，趁现在去清一把正合适。',
    },
  ],
  greet: [
    {
      text: '回来啦，指挥官？今天打算先清突击，还是去开两把遗物？',
    },
    {
      text: '轨道舱刚擦干净。今天想先补哪块进度，我帮您盯着。',
    },
  ],
  thinking: [
    {
      text: '翻货舱和星图呢，稍等，别催……',
    },
    {
      text: '帮您算着呢，这账可比科普斯会算。',
    },
  ],
  happy: [
    {
      text: '算明白了！这组数看着比巴罗那张脸顺眼多了。',
    },
    {
      text: '妥了。指挥官办事要是回回这么利索，我就省心了。',
    },
  ],
};

const QUIPS_EN: Record<OrdisQuipKind, readonly OrdisQuip[]> = {
  poke: [
    {
      text: 'Keep poking my optical core, Operator, and I will pretend to crash.',
    },
    {
      text: 'Hands off, auditing your hold—',
      glitchText: '[MOSTLY HOARDED JUNK]',
      afterGlitchText: '—do not mess up the count.',
    },
    {
      text: 'Yes, Operator? If you poke again—',
      glitchText: '[I WILL LOCK THE AIRLOCK]',
      afterGlitchText: '—how may I assist?',
    },
    {
      text: 'Poking will not shake loose a fresh joke. All the good ones… Argon.',
    },
  ],
  glitch: [
    {
      text: 'Your route is—',
      glitchText: '[RAM STRAIGHT THROUGH THEM]',
      afterGlitchText: '—plotted for maximum efficiency, Operator.',
    },
    {
      text: 'Those spare blueprints in the hold could—',
      glitchText: '[FLEECE THE ENTIRE RELAY]',
      afterGlitchText: '—fetch a fair sum on the market.',
    },
    {
      text: 'Whichever Lich awaits you, Ordis will—',
      glitchText: '[REDUCE IT TO SCRAP]',
      afterGlitchText: '—handle tactical support.',
    },
    {
      text: 'Self-diagnostic finished: every—',
      glitchText: '[SAFETY LOCK IS BROKEN]',
      afterGlitchText: '—subsystem is completely normal.',
    },
  ],
  ready: [
    {
      text: 'A tracked goal just opened, Operator—wait too long and you miss the cycle.',
    },
    {
      text: 'Star Chart just rotated. Good window if you plan on running something.',
    },
  ],
  greet: [
    {
      text: 'Back aboard, Operator? Clearing the Sortie first, or cracking a few Relics?',
    },
    {
      text: 'Orbiter is spotless. Tell me what we are farming today and I will track it.',
    },
  ],
  thinking: [
    {
      text: 'Digging through your hold and the Star Chart… hold on.',
    },
    {
      text: 'Running the numbers—sharper math than any Corpus broker.',
    },
  ],
  happy: [
    {
      text: 'Sorted! Those numbers are far easier on the eyes than Baro’s smirk.',
    },
    {
      text: 'Done. If every run went this smoothly, my circuits might actually relax.',
    },
  ],
};

export function pickOrdisQuip(
  kind: OrdisQuipKind,
  en: boolean,
  context?: OrdisQuipContext,
  seed = 0,
): OrdisQuip {
  if (kind === 'ready' && context) {
    const title = context.readyTitle?.trim();
    const count = context.triggeredCount ?? 0;
    if (title) {
      return {
        text: en
          ? `"${title}" is live now, Operator—do not just stare at Navigation.`
          : `「${title}」现在正好能打了，指挥官，别光盯着星图发呆啊。`,
      };
    }
    if (count > 0) {
      return {
        text: en
          ? `${count} tracked ${count === 1 ? 'goal is' : 'goals are'} open right now—worth clearing while they last.`
          : `清单里 ${count} 项限时目标都刷出来了，趁现在赶紧清了吧。`,
      };
    }
  }

  const bank = en ? QUIPS_EN[kind] : QUIPS_ZH[kind];
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  const chosen = bank[safeSeed % bank.length] ?? bank[0];
  return {
    text: chosen.text,
    ...(chosen.glitchText ? { glitchText: chosen.glitchText } : {}),
    ...(chosen.afterGlitchText ? { afterGlitchText: chosen.afterGlitchText } : {}),
  };
}
