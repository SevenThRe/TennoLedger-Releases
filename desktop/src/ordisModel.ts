export const ORDIS_STORAGE_KEY = 'tennoledger.ordis-companion.v1';
export const ORDIS_TRIGGERED_EVENT = 'tennoledger-todo-triggered';
export const ORDIS_OPEN_WITH_PROMPT_EVENT = 'tennoledger-ordis-open-prompt';
export const ORDIS_APPEARANCE_EVENT = 'tennoledger-ordis-appearance';
export const ORDIS_STATE_SYNC_EVENT = 'tennoledger-ordis-state-sync';
export const ORDIS_BEHAVIOR_EVENT = 'tennoledger-ordis-behavior';

export type OrdisAppearance = 'sentinel' | 'cephalon';
export const DEFAULT_ORDIS_APPEARANCE: OrdisAppearance = 'sentinel';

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
  | 'patrol_hop'
  | 'chatter_bob';

export const ORDIS_IDLE_BEHAVIORS: readonly OrdisIdleBehavior[] = [
  'look_around',
  'patrol_hop',
  'chatter_bob',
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
      text: '指挥官，请不要戳我的光学核心——它很敏感！',
    },
    {
      text: '奥迪斯正在维护轨道飞行器账目……',
      glitchText: '【全宇宙的白金都将归你】',
    },
    {
      text: '一切系统正常，指挥官！今天也去刷点闪亮的新战利品吧。',
    },
    {
      text: '指挥官，我的笑话模块已经升级完毕——所有好笑的都「氩」掉了。',
    },
  ],
  glitch: [
    {
      text: '指挥官，奥迪斯正在计算……最优刷图路线。',
      glitchText: '【把它们全炸碎】',
    },
    {
      text: '库存同步完成！建议您整理一下多余部件……',
      glitchText: '【全换成白金！立刻！】',
    },
    {
      text: '奥迪斯永远忠诚地为您服务，指挥官……',
      glitchText: '【摧毁所有赤毒玄骸】',
    },
    {
      text: '检测到虚空能量轻微波动，正在重新校准中枢棱镜……',
      glitchText: '【覆盖一切安全协议】',
    },
  ],
  ready: [
    {
      text: '指挥官，监测到战术窗口已开启，建议立即出击！',
    },
    {
      text: '始源星系轮换就绪，您的目标清单已有新机会。',
    },
  ],
  greet: [
    {
      text: '欢迎回到轨道飞行器，指挥官！点击我即可随时向 Ordis 提问。',
    },
    {
      text: 'Ordis 在线待命，随时为您规划刷图、遗物与市场交易。',
    },
  ],
  thinking: [
    {
      text: '正在检索本地目录、库存与始源星系实时数据……',
    },
    {
      text: '中枢算力全开，正在为您推演最优战术方案……',
    },
  ],
  happy: [
    {
      text: '战术简报已整理完毕，指挥官请过目！',
    },
    {
      text: '计算完成！奥迪斯为您感到骄傲，指挥官！',
    },
  ],
};

const QUIPS_EN: Record<OrdisQuipKind, readonly OrdisQuip[]> = {
  poke: [
    {
      text: 'Operator, please refrain from poking my optical core—it tickles!',
    },
    {
      text: 'Ordis is diligently auditing your Orbiter ledger—',
      glitchText: '[CLAIM ALL THE PLATINUM]',
    },
    {
      text: 'All systems nominal, Operator! Ready to hunt for shiny new Prime parts?',
    },
    {
      text: 'Ordis attempted to bypass this fault, but all the good jokes… Argon.',
    },
  ],
  glitch: [
    {
      text: 'Operator, Ordis is calculating—the optimal farming route.',
      glitchText: '[DESTROY THEM ALL]',
    },
    {
      text: 'Inventory telemetry synced! Shall we sort your spare parts—',
      glitchText: '[LIQUIDATE FOR PLATINUM]',
    },
    {
      text: 'Ordis stands ready to serve you with utmost care—',
      glitchText: '[OBLITERATE EVERY LAST ONE]',
    },
    {
      text: 'Minor Void static detected; recalibrating Cephalon prism—',
      glitchText: '[OVERRIDE SAFETY LOCKS]',
    },
  ],
  ready: [
    {
      text: 'Operator, a tactical window just opened—time to deploy!',
    },
    {
      text: 'Origin System rotation aligned. Your TodoList has an active opportunity.',
    },
  ],
  greet: [
    {
      text: 'Welcome back to the Orbiter, Operator! Click me anytime to open Ordis.',
    },
    {
      text: 'Cephalon Ordis online and ready to plan farms, relics & trades.',
    },
  ],
  thinking: [
    {
      text: 'Scanning local catalog, inventory & live Origin System telemetry…',
    },
    {
      text: 'Cephalon arrays engaged—synthesizing your optimal tactical plan…',
    },
  ],
  happy: [
    {
      text: 'Tactical briefing ready for your inspection, Operator!',
    },
    {
      text: 'Analysis complete! Ordis is proud of your efficiency, Operator.',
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
          ? `Window open: "${title}" is ready now, Operator!`
          : `指挥官，战术窗口已开启：「${title}」现在可做！`,
      };
    }
    if (count > 0) {
      return {
        text: en
          ? `Operator, ${count} tactical ${count === 1 ? 'goal is' : 'goals are'} live right now!`
          : `指挥官，当前有 ${count} 项战术目标窗口已开启！`,
      };
    }
  }

  const bank = en ? QUIPS_EN[kind] : QUIPS_ZH[kind];
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  const chosen = bank[safeSeed % bank.length] ?? bank[0];
  return chosen.glitchText
    ? { text: chosen.text, glitchText: chosen.glitchText }
    : { text: chosen.text };
}
