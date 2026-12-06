/**
 * Pure domain model for the 3-layer decoupled AI Puppet Director:
 *   Layer 1: Ultra-compact `[em:happy|smug|comfort|curious|glitch|showoff]` inline semantic tag
 *            (~30 prompt tokens, 0 tool schema overhead, works on every LLM).
 *   Layer 2: Deterministic business-tool result -> Rive performance compiler (0 tokens, 0 RTT).
 *   Layer 3: On-demand `ordis_perform` tool routing (loaded ONLY when user explicitly asks
 *            Ordis to perform/emote/choreograph, keeping 95% of queries at O(1) / 0 overhead).
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import type { OrdisSoundKind } from './ordisAudio.ts';
import { pickBorrowedCurrencyProp } from './ordisAutonomyModel.ts';
import type { OrdisBehavior, OrdisFacing, OrdisMood } from './ordisModel.ts';
import type { EconomySnapshotInput } from './ordisReactionModel.ts';
import type { OrdisPropKind } from './ordisRiveModel.ts';

export const ORDIS_DIRECTOR_EVENT = 'tennoledger-ordis-director-cue';
export const NATIVE_ORDIS_DIRECTOR_EVENT = 'ordis-director-cue';

export const ORDIS_DIRECTOR_MOODS = [
  'idle',
  'curious',
  'ready',
  'thinking',
  'glitch',
  'happy',
  'smug',
  'comfort',
] as const;

export type OrdisDirectorMood = (typeof ORDIS_DIRECTOR_MOODS)[number];

export const ORDIS_DIRECTOR_ACTIONS = [
  'none',
  'startle_wake',
  'spin_joy',
  'idle_glitch',
  'prop_juggle',
  'prop_dunk',
  'screen_bonk',
  'relic_crack',
  'scanner_sweep',
  'shawzin_jam',
  'scan_beam',
  'alert_pulse',
  'void_portal_blink',
  'look_around',
  'patrol_hop',
] as const;

export type OrdisDirectorAction = (typeof ORDIS_DIRECTOR_ACTIONS)[number];

export const ORDIS_DIRECTOR_PROP_NAMES = [
  'platinum',
  'ducats',
  'endo',
  'kuva',
] as const;

export type OrdisDirectorPropName = (typeof ORDIS_DIRECTOR_PROP_NAMES)[number];

export const ORDIS_DIRECTOR_SOUNDS = [
  'glitch_micro',
  'idle_glitch',
  'prop_juggle',
  'prop_dunk',
  'screen_bonk',
  'relic_crack',
  'scanner_sweep',
  'shawzin_jam',
  'scan_complete',
  'defeat_smug',
  'defeat_comfort',
] as const;

export type OrdisDirectorSound = (typeof ORDIS_DIRECTOR_SOUNDS)[number] & OrdisSoundKind;

export const ORDIS_SEMANTIC_EMOTIONS = [
  'happy',
  'smug',
  'comfort',
  'curious',
  'glitch',
  'showoff',
  'relic_crack',
  'scanner_sweep',
  'shawzin_jam',
] as const;

export type OrdisSemanticEmotion = (typeof ORDIS_SEMANTIC_EMOTIONS)[number];

export type OrdisDirectorStep = {
  mood?: OrdisDirectorMood;
  action?: OrdisDirectorAction;
  propKind?: OrdisPropKind;
  turnX?: number;
  lookY?: number;
  diveTilt?: number;
  facing?: OrdisFacing;
  blink?: boolean;
  sound?: OrdisDirectorSound;
  durationMs?: number;
};

export type OrdisDirectorCue = {
  id: string;
  source: 'tool' | 'inline_tag' | 'tool_result' | 'glitch_span' | 'custom_pack';
  steps: OrdisDirectorStep[];
  caption?: string;
};

const MOOD_SET: ReadonlySet<string> = new Set(ORDIS_DIRECTOR_MOODS);
const ACTION_SET: ReadonlySet<string> = new Set(ORDIS_DIRECTOR_ACTIONS);
const SOUND_SET: ReadonlySet<string> = new Set(ORDIS_DIRECTOR_SOUNDS);
const EMOTION_SET: ReadonlySet<string> = new Set(ORDIS_SEMANTIC_EMOTIONS);

const ACTION_ALIASES: Readonly<Record<string, OrdisDirectorAction>> = {
  poke: 'startle_wake',
  startle: 'startle_wake',
  spin: 'spin_joy',
  spinjoy: 'spin_joy',
  joy: 'spin_joy',
  glitch: 'idle_glitch',
  idleglitch: 'idle_glitch',
  juggle: 'prop_juggle',
  propjuggle: 'prop_juggle',
  dunk: 'prop_dunk',
  propdunk: 'prop_dunk',
  bonk: 'screen_bonk',
  screenbonk: 'screen_bonk',
  relic: 'relic_crack',
  reliccrack: 'relic_crack',
  crackrelic: 'relic_crack',
  scanner: 'scanner_sweep',
  scannersweep: 'scanner_sweep',
  sweep: 'scanner_sweep',
  shawzin: 'shawzin_jam',
  shawzinjam: 'shawzin_jam',
  jam: 'shawzin_jam',
  music: 'shawzin_jam',
  scan: 'scan_beam',
  alert: 'alert_pulse',
  void: 'void_portal_blink',
  portal: 'void_portal_blink',
  wormhole: 'void_portal_blink',
  look: 'look_around',
  patrol: 'patrol_hop',
};

const PROP_TO_KIND: Readonly<Record<string, OrdisPropKind>> = {
  '0': 0,
  plat: 0,
  platinum: 0,
  白金: 0,
  '1': 1,
  ducat: 1,
  ducats: 1,
  杜卡德: 1,
  '2': 2,
  endo: 2,
  内融核心: 2,
  '3': 3,
  kuva: 3,
  赤毒: 3,
};

const MAX_STEPS = 12;
const MIN_STEP_MS = 180;
const MAX_STEP_MS = 4500;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function parseFinite(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw.trim());
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

export function resolvePropKindValue(raw: unknown): OrdisPropKind | undefined {
  if (raw === 0 || raw === 1 || raw === 2 || raw === 3) return raw;
  if (typeof raw === 'string') {
    const key = raw.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(PROP_TO_KIND, key)) {
      return PROP_TO_KIND[key];
    }
  }
  return undefined;
}

export function resolveDirectorMood(raw: unknown): OrdisDirectorMood | undefined {
  if (typeof raw !== 'string') return undefined;
  const key = raw.trim().toLowerCase();
  if (MOOD_SET.has(key)) return key as OrdisDirectorMood;
  if (key === 'taunt' || key === 'cheeky') return 'smug';
  if (key === 'warm' || key === 'empathy' || key === 'gentle') return 'comfort';
  if (key === 'excited' || key === 'proud') return 'happy';
  return undefined;
}

export function resolveDirectorAction(raw: unknown): OrdisDirectorAction | undefined {
  if (typeof raw !== 'string') return undefined;
  const key = raw.trim().toLowerCase();
  if (ACTION_SET.has(key)) return key as OrdisDirectorAction;
  const compact = key.replace(/[\s_-]+/g, '');
  if (Object.prototype.hasOwnProperty.call(ACTION_ALIASES, compact)) {
    return ACTION_ALIASES[compact];
  }
  return undefined;
}

export function resolveDirectorSound(raw: unknown): OrdisDirectorSound | undefined {
  if (typeof raw !== 'string') return undefined;
  const key = raw.trim().toLowerCase();
  return SOUND_SET.has(key) ? (key as OrdisDirectorSound) : undefined;
}

export function defaultDurationForStep(step: OrdisDirectorStep): number {
  switch (step.action) {
    case 'prop_juggle':
      return 2550;
    case 'prop_dunk':
      return 2420;
    case 'screen_bonk':
      return 2100;
    case 'relic_crack':
      return 2520;
    case 'scanner_sweep':
      return 2320;
    case 'shawzin_jam':
      return 2620;
    case 'idle_glitch':
      return 1350;
    case 'void_portal_blink':
      return 1850;
    case 'alert_pulse':
      return 1700;
    case 'scan_beam':
      return 1550;
    case 'spin_joy':
      return 1000;
    case 'startle_wake':
      return 700;
    case 'look_around':
      return 2400;
    case 'patrol_hop':
      return 2600;
    default:
      return 1800;
  }
}

export function normalizeDirectorStep(raw: unknown): OrdisDirectorStep | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const mood = resolveDirectorMood(rec.mood);
  const action = resolveDirectorAction(rec.action);
  const propKind = resolvePropKindValue(rec.propKind ?? rec.prop);
  const turnXRaw = parseFinite(rec.turnX);
  const lookYRaw = parseFinite(rec.lookY);
  const diveTiltRaw = parseFinite(rec.diveTilt);
  const facing = rec.facing === 'left' || rec.facing === 'right' ? rec.facing : undefined;
  const blink = typeof rec.blink === 'boolean' ? rec.blink : undefined;
  const sound = resolveDirectorSound(rec.sound);
  const durationRaw = parseFinite(rec.durationMs);

  const step: OrdisDirectorStep = {
    ...(mood ? { mood } : {}),
    ...(action && action !== 'none' ? { action } : {}),
    ...(propKind !== undefined ? { propKind } : {}),
    ...(turnXRaw !== undefined ? { turnX: Math.round(clamp(turnXRaw, -1, 1) * 1000) / 1000 } : {}),
    ...(lookYRaw !== undefined ? { lookY: Math.round(clamp(lookYRaw, -1, 1) * 1000) / 1000 } : {}),
    ...(diveTiltRaw !== undefined
      ? { diveTilt: Math.round(clamp(diveTiltRaw, -1, 1) * 1000) / 1000 }
      : {}),
    ...(facing ? { facing } : {}),
    ...(blink ? { blink: true } : {}),
    ...(sound ? { sound } : {}),
  };

  const hasEffect =
    step.mood !== undefined ||
    step.action !== undefined ||
    step.propKind !== undefined ||
    step.turnX !== undefined ||
    step.lookY !== undefined ||
    step.diveTilt !== undefined ||
    step.facing !== undefined ||
    step.blink === true ||
    step.sound !== undefined;

  if (!hasEffect) return null;

  step.durationMs =
    durationRaw !== undefined
      ? Math.round(clamp(durationRaw, MIN_STEP_MS, MAX_STEP_MS))
      : defaultDurationForStep(step);
  return step;
}

export function buildDirectorCueFromToolArgs(
  args: unknown,
  idPrefix = 'dir',
): OrdisDirectorCue | null {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
  const rec = args as Record<string, unknown>;
  const steps: OrdisDirectorStep[] = [];

  if (Array.isArray(rec.sequence) && rec.sequence.length > 0) {
    for (const item of rec.sequence.slice(0, MAX_STEPS)) {
      const normalized = normalizeDirectorStep(item);
      if (normalized) steps.push(normalized);
    }
  } else {
    const single = normalizeDirectorStep(rec);
    if (single) steps.push(single);
  }

  if (steps.length === 0) return null;

  const caption =
    typeof rec.caption === 'string' && rec.caption.trim()
      ? rec.caption.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, 120)
      : undefined;

  return {
    id: `${idPrefix}-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
    source: 'tool',
    steps,
    ...(caption ? { caption } : {}),
  };
}

/**
 * Layer 1 Compiler: Translates a 1-word semantic emotion (`[em:...]`) + optional economy snapshot
 * into rich deterministic Rive choreography with zero extra LLM tokens or bone-math errors.
 */
export function compileSemanticEmotionCue(
  emotion: OrdisSemanticEmotion,
  snapshot?: EconomySnapshotInput,
  seed = 0,
): OrdisDirectorCue {
  const id = `em-${emotion}-${Date.now()}-${Math.round(Math.random() * 1e5)}`;
  switch (emotion) {
    case 'showoff': {
      const borrowed = pickBorrowedCurrencyProp(snapshot, false, seed);
      const propKind: OrdisPropKind = borrowed?.propKind ?? 0;
      const action: OrdisDirectorAction = Math.abs(Math.trunc(seed)) % 2 === 0 ? 'prop_dunk' : 'prop_juggle';
      return {
        id,
        source: 'inline_tag',
        steps: [
          {
            mood: 'smug',
            action,
            propKind,
            durationMs: action === 'prop_dunk' ? 2420 : 2550,
          },
        ],
      };
    }
    case 'happy':
      return {
        id,
        source: 'inline_tag',
        steps: [{ mood: 'happy', turnX: 0.22, lookY: -0.12, blink: true, durationMs: 1200 }],
      };
    case 'smug':
      return {
        id,
        source: 'inline_tag',
        steps: [
          {
            mood: 'smug',
            turnX: 0.32,
            lookY: -0.12,
            blink: true,
            durationMs: 1800,
          },
        ],
      };
    case 'comfort':
      return {
        id,
        source: 'inline_tag',
        steps: [
          {
            mood: 'comfort',
            lookY: 0.2,
            durationMs: 2000,
          },
        ],
      };
    case 'curious':
      return {
        id,
        source: 'inline_tag',
        steps: [
          {
            mood: 'curious',
            turnX: -0.45,
            lookY: -0.22,
            blink: true,
            durationMs: 1500,
          },
        ],
      };
    case 'glitch':
      return {
        id,
        source: 'inline_tag',
        steps: [{ action: 'idle_glitch', durationMs: 1320 }],
      };
    case 'relic_crack':
      return {
        id,
        source: 'inline_tag',
        steps: [{ mood: 'happy', action: 'relic_crack', durationMs: 2520 }],
      };
    case 'scanner_sweep':
      return {
        id,
        source: 'inline_tag',
        steps: [{ mood: 'curious', action: 'scanner_sweep', durationMs: 2320 }],
      };
    case 'shawzin_jam':
      return {
        id,
        source: 'inline_tag',
        steps: [{ mood: 'happy', action: 'shawzin_jam', durationMs: 2620 }],
      };
  }
}

const INLINE_DIRECTOR_TAG_RE = /\[(em|ordis):([^\]]{1,220})\]/gi;

function parseInlineTagBody(body: string): OrdisDirectorStep | null {
  const parts = body.split(/[;,]+/).map(s => s.trim()).filter(Boolean);
  const rawObj: Record<string, unknown> = {};
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim().toLowerCase();
    const value = part.slice(eqIdx + 1).trim();
    if (!value) continue;
    if (key === 'mood') rawObj.mood = value;
    else if (key === 'action' || key === 'act') rawObj.action = value;
    else if (key === 'prop' || key === 'propkind') rawObj.propKind = value;
    else if (key === 'turnx' || key === 'turn') rawObj.turnX = value;
    else if (key === 'looky' || key === 'look') rawObj.lookY = value;
    else if (key === 'divetilt' || key === 'tilt') rawObj.diveTilt = value;
    else if (key === 'facing') rawObj.facing = value.toLowerCase();
    else if (key === 'blink') rawObj.blink = value.toLowerCase() === 'true' || value === '1';
    else if (key === 'sound' || key === 'sfx') rawObj.sound = value;
    else if (key === 'ms' || key === 'duration' || key === 'durationms') rawObj.durationMs = value;
  }
  return normalizeDirectorStep(rawObj);
}

export type ExtractedDirectorClauseTag = {
  cue: OrdisDirectorCue;
  textOffset: number;
};

export function extractAllOrdisDirectorTags(
  rawText: string,
  options?: { snapshot?: EconomySnapshotInput; seed?: number },
): {
  cleanText: string;
  cues: OrdisDirectorCue[];
  steps: OrdisDirectorStep[];
  clauseTags: ExtractedDirectorClauseTag[];
} {
  if (!rawText || !/\[(?:em|ordis):/i.test(rawText)) {
    return { cleanText: rawText, cues: [], steps: [], clauseTags: [] };
  }

  const cues: OrdisDirectorCue[] = [];
  const steps: OrdisDirectorStep[] = [];
  const clauseTags: ExtractedDirectorClauseTag[] = [];
  const baseSeed = options?.seed ?? 0;

  let cleanAccum = '';
  let lastIndex = 0;
  let tagOrdinal = 0;
  INLINE_DIRECTOR_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_DIRECTOR_TAG_RE.exec(rawText)) !== null) {
    cleanAccum += rawText.slice(lastIndex, match.index);
    lastIndex = match.index + match[0].length;
    const prefix = match[1].toLowerCase();
    const body = match[2].trim();
    const textOffset = cleanAccum.replace(/^\s+/, '').length;

    if (prefix === 'em') {
      const rawKey = body.toLowerCase().replace(/[\s-]+/g, '_');
      const resolvedKey: OrdisSemanticEmotion | null = EMOTION_SET.has(rawKey)
        ? (rawKey as OrdisSemanticEmotion)
        : rawKey === 'relic' || rawKey === 'reliccrack'
          ? 'relic_crack'
          : rawKey === 'scanner' || rawKey === 'scannersweep'
            ? 'scanner_sweep'
            : rawKey === 'shawzin' || rawKey === 'shawzinjam'
              ? 'shawzin_jam'
              : null;
      if (resolvedKey && steps.length < MAX_STEPS) {
        const cue = compileSemanticEmotionCue(
          resolvedKey,
          options?.snapshot,
          baseSeed + tagOrdinal,
        );
        tagOrdinal += 1;
        cues.push(cue);
        clauseTags.push({ cue, textOffset });
        for (const s of cue.steps) {
          if (steps.length < MAX_STEPS) steps.push(s);
        }
      }
    } else if (steps.length < MAX_STEPS) {
      const step = parseInlineTagBody(body);
      if (step) {
        const cue: OrdisDirectorCue = {
          id: `tag-${Date.now()}-${tagOrdinal}-${Math.round(Math.random() * 1e6)}`,
          source: 'inline_tag',
          steps: [step],
        };
        tagOrdinal += 1;
        cues.push(cue);
        clauseTags.push({ cue, textOffset });
        steps.push(step);
      }
    }
  }

  cleanAccum += rawText.slice(lastIndex);
  const cleanText = cleanAccum.replace(/^\s+/, '').replace(/[ \t]{2,}/g, ' ');
  return { cleanText, cues, steps, clauseTags };
}

/**
 * Strips `[em:...]` and `[ordis:...]` control tags across all clauses in document order
 * and compiles the combined Rive choreography sequence.
 */
export function extractOrdisDirectorTags(
  rawText: string,
  options?: { snapshot?: EconomySnapshotInput; seed?: number },
): {
  cleanText: string;
  cue: OrdisDirectorCue | null;
} {
  const { cleanText, cues, steps } = extractAllOrdisDirectorTags(rawText, options);
  if (steps.length === 0) {
    return { cleanText, cue: null };
  }
  if (cues.length === 1) {
    return { cleanText, cue: cues[0] };
  }
  return {
    cleanText,
    cue: {
      id: `multi-${Date.now()}-${Math.round(Math.random() * 1e6)}`,
      source: 'inline_tag',
      steps,
    },
  };
}

/**
 * Detects whether a streamed assistant prefix is still mid-tag (`[em:...` or `[ordis:...`)
 * so the UI never flashes raw bracket syntax while tokens stream in.
 */
export function splitStreamedDirectorPrefix(
  accumulatedRaw: string,
  options?: { snapshot?: EconomySnapshotInput; seed?: number },
): {
  visibleText: string;
  cue: OrdisDirectorCue | null;
  pendingTag: boolean;
} {
  const lastOpen = accumulatedRaw.lastIndexOf('[');
  if (lastOpen >= 0 && accumulatedRaw.indexOf(']', lastOpen) === -1) {
    const tail = accumulatedRaw.slice(lastOpen);
    const tailLower = tail.toLowerCase();
    if (tail.length < 240) {
      const maybeEm = '[em:'.startsWith(tailLower) || tailLower.startsWith('[em:');
      const maybeOrdis = '[ordis:'.startsWith(tailLower) || tailLower.startsWith('[ordis:');
      if (maybeEm || maybeOrdis) {
        const prefix = accumulatedRaw.slice(0, lastOpen);
        if (!prefix.trim()) {
          return { visibleText: '', cue: null, pendingTag: true };
        }
        const { cleanText, cue } = extractOrdisDirectorTags(prefix, options);
        return { visibleText: cleanText, cue, pendingTag: true };
      }
    }
  }
  const { cleanText, cue } = extractOrdisDirectorTags(accumulatedRaw, options);
  return { visibleText: cleanText, cue, pendingTag: false };
}

/**
 * Layer 2 Deterministic Business-Tool -> Choreography Mapper (0 LLM tokens, 0 extra RTT).
 * Maps meaningful Warframe tool outcomes directly to expressive Ordis reactions.
 */
export function deriveDirectorCueFromToolResult(
  toolName: string,
  result: { ok: boolean; data?: unknown } | null | undefined,
): OrdisDirectorCue | null {
  if (!result?.ok || !result.data || typeof result.data !== 'object') return null;
  const data = result.data as Record<string, unknown>;
  const id = `tr-${toolName}-${Date.now()}`;

  if (toolName === 'market_read') {
    const resultObj =
      data.result && typeof data.result === 'object'
        ? (data.result as Record<string, unknown>)
        : null;
    const analysisObj =
      resultObj?.analysis && typeof resultObj.analysis === 'object'
        ? (resultObj.analysis as Record<string, unknown>)
        : null;
    const undercuts = Array.isArray(data.undercuts) ? data.undercuts.length : 0;
    const undercutCount =
      typeof analysisObj?.undercutCount === 'number'
        ? analysisObj.undercutCount
        : typeof data.undercutCount === 'number'
          ? data.undercutCount
          : undercuts;
    if (undercutCount > 0) {
      return {
        id,
        source: 'tool_result',
        steps: [{ mood: 'curious', action: 'alert_pulse', durationMs: 1650 }],
      };
    }
  }

  if (toolName === 'propose_build_loadout') {
    const loadoutObj =
      data.loadout && typeof data.loadout === 'object'
        ? (data.loadout as Record<string, unknown>)
        : null;
    const summary =
      loadoutObj?.summary && typeof loadoutObj.summary === 'object'
        ? (loadoutObj.summary as Record<string, unknown>)
        : data.summary && typeof data.summary === 'object'
          ? (data.summary as Record<string, unknown>)
          : null;
    const missing =
      summary &&
      (typeof summary.missingTradableCount === 'number' ||
        typeof summary.missingUntradableCount === 'number')
        ? (typeof summary.missingTradableCount === 'number' ? summary.missingTradableCount : 0) +
          (typeof summary.missingUntradableCount === 'number' ? summary.missingUntradableCount : 0)
        : typeof summary?.missingCount === 'number'
          ? summary.missingCount
          : null;
    if (missing === 0) {
      return {
        id,
        source: 'tool_result',
        steps: [{ mood: 'happy', action: 'spin_joy', durationMs: 1050 }],
      };
    }
    if (missing !== null && missing >= 4) {
      return {
        id,
        source: 'tool_result',
        steps: [{ mood: 'comfort', lookY: 0.2, durationMs: 1800 }],
      };
    }
  }

  if (toolName === 'manage_todos') {
    return {
      id,
      source: 'tool_result',
      steps: [{ mood: 'happy', action: 'spin_joy', durationMs: 950 }],
    };
  }

  if (toolName === 'plan_relics_and_economy') {
    const resultObj =
      data.result && typeof data.result === 'object'
        ? (data.result as Record<string, unknown>)
        : null;
    const liquidObj =
      resultObj?.estimatedLiquidPlatinum && typeof resultObj.estimatedLiquidPlatinum === 'object'
        ? (resultObj.estimatedLiquidPlatinum as Record<string, unknown>)
        : null;
    const totalPlat =
      typeof resultObj?.bestTotalEstimatedPlatinum === 'number'
        ? resultObj.bestTotalEstimatedPlatinum
        : typeof liquidObj?.completeSetsTotal === 'number'
          ? liquidObj.completeSetsTotal
          : typeof data.totalEstimatedPlatinum === 'number'
            ? data.totalEstimatedPlatinum
            : typeof data.totalPlatinum === 'number'
              ? data.totalPlatinum
              : 0;
    if (totalPlat >= 500) {
      return {
        id,
        source: 'tool_result',
        steps: [{ mood: 'happy', action: 'prop_juggle', propKind: 0, durationMs: 2500 }],
      };
    }
  }

  return null;
}

const EXPLICIT_PERFORM_INTENT_RE =
  /(表演|杂耍|投篮|扣篮|篮筐|撞屏|撞击屏幕|撞玻璃|开核桃|全息扫描|战术扫描|三线琴|弹琴|奏乐|虫洞|虚空跃迁|转圈|转个圈|抽风|短路|眨眼|歪头|卖萌|整活|做个动作|编排动作|自定义动作|演一下|炫技|安慰我|嘲讽我|开心点|\bjuggle\b|\bdunk\b|\bbonk\b|\brelic\s+crack\b|\bscanner\s+sweep\b|\bshawzin\b|\bwormhole\b|\bperform\b|\bchoreograph\b|\bemote\b|\bdo a trick\b|\bspin\s+around\b)/i;

/**
 * Layer 3 On-Demand Progressive Disclosure Gate:
 * Returns `true` ONLY when the player explicitly asks Ordis to perform, emote, or choreograph
 * an action, keeping 95% of normal Warframe queries completely free of puppet tool schemas.
 */
export function shouldEnableOrdisPerformTool(latestUserText: string | null | undefined): boolean {
  if (!latestUserText || typeof latestUserText !== 'string') return false;
  return EXPLICIT_PERFORM_INTENT_RE.test(latestUserText);
}

/**
 * Parses an untrusted event payload back into a validated OrdisDirectorCue.
 */
export function parseOrdisDirectorCue(payload: unknown): OrdisDirectorCue | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const rec = payload as Record<string, unknown>;
  if (!Array.isArray(rec.steps) || rec.steps.length === 0) return null;
  const steps: OrdisDirectorStep[] = [];
  for (const item of rec.steps.slice(0, MAX_STEPS)) {
    const normalized = normalizeDirectorStep(item);
    if (normalized) steps.push(normalized);
  }
  if (steps.length === 0) return null;
  const source =
    rec.source === 'tool' ||
    rec.source === 'inline_tag' ||
    rec.source === 'tool_result' ||
    rec.source === 'glitch_span' ||
    rec.source === 'custom_pack'
      ? rec.source
      : 'tool';
  const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `cue-${Date.now()}`;
  const caption =
    typeof rec.caption === 'string' && rec.caption.trim()
      ? rec.caption.trim().slice(0, 120)
      : undefined;
  return { id, source, steps, ...(caption ? { caption } : {}) };
}

export type AssistantActivityPhase = 'idle' | 'thinking' | 'tooling' | 'streaming';

const STREAM_MOOD_GLITCH_RE =
  /【[^】]{2,36}】|——[^——\n]{2,24}——|\[[A-Z][A-Z0-9\s!?.,'"-]{2,36}\]/;
const STREAM_MOOD_COMFORT_RE =
  /抱歉|不好意思|对不起|别灰心|别难过|没事的|安慰|可惜|运气差|没出|暂不可用|拥堵|失败|无法|sorry|apologize|unlucky|don't worry|unfortunately/i;
const STREAM_MOOD_HAPPY_RE =
  /太好了|恭喜|大赚|血赚|已订阅|已添加|已完成|已保存|已更新|搞定|成功|极品|好消息|兴奋|期待|太棒|congrats|awesome|completed|subscribed|saved|added|great news|profit/i;
const STREAM_MOOD_SMUG_RE =
  /轻轻松松|小菜一碟|区区|当然|交给我|哈哈|嘿嘿|得意|游刃有余|easy|effortless|of course|leave it to me|piece of cake/i;
const STREAM_MOOD_CURIOUS_RE =
  /需要.{0,12}吗|要不要|请问|哪一个|哪种|哪个|想要.{0,12}吗|which one|would you like|do you want/i;

export function inferStreamingOrdisMood(text: string): OrdisDirectorMood | null {
  const trimmed = (text ?? '').trim();
  if (trimmed.length < 4) return null;
  const recent = trimmed.slice(-180);
  if (STREAM_MOOD_GLITCH_RE.test(recent)) return 'glitch';
  if (STREAM_MOOD_COMFORT_RE.test(recent)) return 'comfort';
  if (STREAM_MOOD_SMUG_RE.test(recent)) return 'smug';
  if (STREAM_MOOD_HAPPY_RE.test(recent)) return 'happy';
  if (STREAM_MOOD_CURIOUS_RE.test(recent)) return 'curious';
  return null;
}

export function resolveAssistantAvatarPresentation(params: {
  phase: AssistantActivityPhase;
  directorMood: OrdisDirectorMood | null;
  inferredMood: OrdisDirectorMood | null;
  baseMood: OrdisMood;
  directorBehavior: OrdisBehavior;
  voiceSpeaking: boolean;
  reduced: boolean;
}): {
  mood: OrdisMood;
  talking: boolean;
  behavior: OrdisBehavior;
} {
  const {
    phase,
    directorMood,
    inferredMood,
    baseMood,
    directorBehavior,
    voiceSpeaking,
    reduced,
  } = params;

  if (phase === 'thinking') {
    return {
      mood: 'thinking',
      talking: !reduced && voiceSpeaking,
      behavior: directorBehavior,
    };
  }

  if (phase === 'tooling') {
    return {
      mood: 'thinking',
      talking: !reduced && voiceSpeaking,
      behavior:
        directorBehavior !== 'none'
          ? directorBehavior
          : reduced
            ? 'none'
            : 'scan_beam',
    };
  }

  if (phase === 'streaming') {
    const fallbackSpeakingMood: OrdisMood =
      baseMood === 'thinking' || baseMood === 'docked' ? 'idle' : baseMood;
    return {
      mood: directorMood ?? inferredMood ?? fallbackSpeakingMood,
      talking: !reduced,
      behavior: directorBehavior,
    };
  }

  return {
    mood: directorMood ?? baseMood,
    talking: !reduced && voiceSpeaking,
    behavior: directorBehavior,
  };
}
