/**
 * Pure domain model for TennoLedger's declarative Ordis Choreography Pack Protocol v1.
 * Allows players and external/local AIs (Claude, Cursor, Ollama, DeepSeek, etc.) to author,
 * validate, import, export, and trigger custom multi-beat Ordis Rive performances via JSON
 * without writing code or bloating LLM tool schemas.
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import {
  ORDIS_DIRECTOR_ACTIONS,
  ORDIS_DIRECTOR_MOODS,
  ORDIS_DIRECTOR_PROP_NAMES,
  ORDIS_DIRECTOR_SOUNDS,
  normalizeDirectorStep,
  type OrdisDirectorCue,
  type OrdisDirectorStep,
} from './ordisDirectorModel.ts';

export const ORDIS_CHOREOGRAPHY_SCHEMA = 'tennoledger.ordis-choreography.v1' as const;
export const ORDIS_CHOREOGRAPHY_STORAGE_KEY = 'tennoledger.ordis-choreography-packs.v1';
export const ORDIS_CHOREOGRAPHY_SYNC_EVENT = 'tennoledger-ordis-choreography-sync';
export const NATIVE_ORDIS_CHOREOGRAPHY_SYNC_EVENT = 'ordis-choreography-sync';

export const MAX_CUSTOM_CHOREOGRAPHY_CLIPS = 48;
export const MAX_CHOREOGRAPHY_STEPS = 12;
export const MAX_CHOREOGRAPHY_TRIGGERS = 8;

export type OrdisChoreographyClip = {
  id: string;
  name: string;
  titleEn?: string;
  description?: string;
  descriptionEn?: string;
  triggers: string[];
  triggersEn?: string[];
  caption?: string;
  captionEn?: string;
  steps: OrdisDirectorStep[];
  source: 'builtin' | 'custom' | 'ai';
  createdAtMs: number;
};

export type OrdisChoreographyPackV1 = {
  schema: typeof ORDIS_CHOREOGRAPHY_SCHEMA;
  name?: string;
  exportedAt?: string;
  clips: OrdisChoreographyClip[];
};

export type ParseChoreographyPackResult =
  | {
      ok: true;
      clips: OrdisChoreographyClip[];
      warnings: string[];
    }
  | {
      ok: false;
      clips: [];
      warnings: string[];
      error: string;
    };

export const BUILTIN_ORDIS_CHOREOGRAPHY_CLIPS: readonly OrdisChoreographyClip[] = [
  {
    id: 'orokin-bow',
    name: '奥罗金礼仪鞠躬 / Orokin Salutation',
    titleEn: 'Orokin Salutation',
    description: '优雅歪头致意 + 眨眼 + 轻微低头鞠躬，适合打招呼或感谢指挥官',
    descriptionEn: 'Graceful head tilt, blink, and gentle bow for greeting or thanking the Operator',
    triggers: ['鞠躬', '行礼', '致敬', 'salute', 'take a bow', 'orokin bow'],
    triggersEn: ['salute', 'take a bow', 'orokin bow'],
    caption: '指挥官，奥迪斯随时听候调遣！',
    captionEn: 'Operator, Ordis stands ready at your command!',
    steps: [
      { mood: 'curious', turnX: -0.55, lookY: -0.25, blink: true, durationMs: 420 },
      { mood: 'happy', turnX: 0, lookY: 0.65, diveTilt: 0.45, durationMs: 780 },
      { mood: 'happy', turnX: 0.4, lookY: -0.15, blink: true, action: 'spin_joy', durationMs: 1050 },
    ],
    source: 'builtin',
    createdAtMs: 0,
  },
  {
    id: 'market-jackpot',
    name: '大单暴富炫耀 / Platinum Jackpot Show',
    titleEn: 'Platinum Jackpot Show',
    description: '借用白金杂耍热身 → 克隆尼篮筐暴扣 → 开心转圈庆祝',
    descriptionEn: 'Platinum juggle warm-up -> Grineer hoop slam dunk -> celebratory spin',
    triggers: ['炫富', '暴富', '庆祝大单', 'jackpot', 'show off'],
    triggersEn: ['jackpot', 'show off'],
    caption: '这波白金入账，奥迪斯的光学传感器都在发光！',
    captionEn: 'With that Platinum haul, Ordis optical sensors are glowing!',
    steps: [
      { mood: 'smug', action: 'prop_juggle', propKind: 0, durationMs: 2450 },
      { mood: 'happy', action: 'prop_dunk', propKind: 0, durationMs: 2420 },
      { mood: 'happy', action: 'spin_joy', blink: true, durationMs: 1000 },
    ],
    source: 'builtin',
    createdAtMs: 0,
  },
  {
    id: 'glitch-bonk-apology',
    name: '抽风撞屏道歉 / Glitch Bonk Apology',
    titleEn: 'Glitch Bonk Apology',
    description: '中枢信号抽风 → 一头撞上屏幕 → 歪头眨眼温柔道歉',
    descriptionEn: 'Cephalon signal glitch -> headfirst screen bonk -> gentle apologetic tilt and blink',
    triggers: ['撞屏道歉', '表演撞墙', '卖蠢', 'bonk apology'],
    triggersEn: ['bonk apology', 'screen bonk'],
    caption: '警告——系统过热——哎哟！指挥官，你的显示器还结实吧？',
    captionEn: 'Warning - system overheating - ouch! Operator, is your display still intact?',
    steps: [
      { mood: 'glitch', action: 'idle_glitch', durationMs: 1250 },
      { mood: 'glitch', action: 'screen_bonk', diveTilt: 0.75, durationMs: 2100 },
      { mood: 'comfort', turnX: -0.45, lookY: 0.35, blink: true, sound: 'defeat_comfort', durationMs: 1350 },
    ],
    source: 'builtin',
    createdAtMs: 0,
  },
  {
    id: 'void-relic-jackpot',
    name: '虚空开核桃庆典 / Void Relic Gold Drop',
    titleEn: 'Void Relic Gold Drop',
    description: '凝聚虚空反应物启封后纪遗物 → 金色稀有掉落破壳而出 → 欢呼转圈',
    descriptionEn: 'Gather Void Reactant to crack an Axi Relic -> gold rare drop bursts out -> celebratory spin',
    triggers: ['开核桃', '开遗物', '出金庆典', 'relic crack', 'gold drop'],
    triggersEn: ['relic crack', 'gold drop'],
    caption: '十份虚空反应物齐聚——金色稀有掉落析出！',
    captionEn: 'Ten Void Reactant gathered - a rare golden drop emerges!',
    steps: [
      { mood: 'curious', turnX: -0.35, lookY: -0.18, blink: true, durationMs: 420 },
      { mood: 'happy', action: 'relic_crack', durationMs: 2520 },
      { mood: 'happy', action: 'spin_joy', blink: true, durationMs: 1000 },
    ],
    source: 'builtin',
    createdAtMs: 0,
  },
  {
    id: 'owl-hunter-sweep',
    name: '夜枭猎手巡检 / Tactical Scanner Sweep',
    titleEn: 'Tactical Scanner Sweep',
    description: '展开全息锥形扫描阵列横掠左中右扇区 → 双重锁定确认 → 自信颔首',
    descriptionEn: 'Deploy holographic cone scanner across sectors -> double lock confirmation -> confident nod',
    triggers: ['全息扫描', '夜枭巡检', '战术扫描', 'scanner sweep', 'owl scan'],
    triggersEn: ['scanner sweep', 'owl scan'],
    caption: '全域光学探针巡检完毕，周边扇区轨迹已锁定。',
    captionEn: 'Full-spectrum optical sweep complete. Surrounding sector trajectories locked.',
    steps: [
      { mood: 'curious', action: 'scanner_sweep', durationMs: 2320 },
      { mood: 'smug', turnX: 0.36, lookY: -0.12, blink: true, durationMs: 950 },
    ],
    source: 'builtin',
    createdAtMs: 0,
  },
  {
    id: 'shawzin-chamber-jam',
    name: '三线琴摸鱼小调 / Orokin Shawzin Jam',
    titleEn: 'Orokin Shawzin Jam',
    description: '伴随五拍奥罗金五声音阶拨弦节拍律动摇摆 → 温柔致意收尾',
    descriptionEn: 'Sway along to a five-beat Orokin pentatonic Shawzin riff -> gentle closing nod',
    triggers: ['三线琴', '弹三线琴', '奏乐', 'shawzin', 'shawzin jam'],
    triggersEn: ['shawzin', 'shawzin jam'],
    caption: '拨一段奥罗金五声小调，愿弦音平复漫长航程。',
    captionEn: 'Strumming an Orokin pentatonic tune to ease a long voyage, Operator.',
    steps: [
      { mood: 'happy', action: 'shawzin_jam', durationMs: 2620 },
      { mood: 'comfort', turnX: -0.25, lookY: 0.18, blink: true, durationMs: 900 },
    ],
    source: 'builtin',
    createdAtMs: 0,
  },
];

export function localizeChoreographyClip(
  clip: OrdisChoreographyClip,
  en: boolean,
): {
  title: string;
  description?: string;
  caption?: string;
  triggers: string[];
} {
  const slashParts = clip.name.includes(' / ') ? clip.name.split(' / ') : null;
  const title = en
    ? clip.titleEn || (slashParts ? slashParts.slice(1).join(' / ').trim() : clip.name)
    : slashParts
      ? slashParts[0].trim()
      : clip.name;
  const description = en ? clip.descriptionEn ?? clip.description : clip.description;
  const caption = en ? clip.captionEn ?? clip.caption : clip.caption;
  const triggers = en
    ? clip.triggersEn && clip.triggersEn.length > 0
      ? [...clip.triggersEn]
      : [...clip.triggers]
    : [...clip.triggers];
  return {
    title,
    ...(description ? { description } : {}),
    ...(caption ? { caption } : {}),
    triggers,
  };
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function slugifyChoreographyId(raw: string, fallbackIndex = 1): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return cleaned || `custom-clip-${fallbackIndex}`;
}

export function normalizeChoreographyClip(
  raw: unknown,
  fallbackSource: 'custom' | 'ai' = 'custom',
  fallbackIndex = 1,
): { clip: OrdisChoreographyClip | null; warning?: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { clip: null, warning: `Clip #${fallbackIndex} is not an object.` };
  }
  const rec = raw as Record<string, unknown>;
  const rawSteps = Array.isArray(rec.steps)
    ? rec.steps
    : Array.isArray(rec.sequence)
      ? rec.sequence
      : [];

  const steps: OrdisDirectorStep[] = [];
  for (const item of rawSteps.slice(0, MAX_CHOREOGRAPHY_STEPS)) {
    const normalized = normalizeDirectorStep(item);
    if (normalized) steps.push(normalized);
  }
  if (steps.length === 0) {
    return {
      clip: null,
      warning: `Clip #${fallbackIndex} has no valid steps (need at least 1 valid beat).`,
    };
  }

  const name = sanitizeText(rec.name ?? rec.title ?? rec.id, 60) || `Custom Action #${fallbackIndex}`;
  const titleEn = sanitizeText(rec.titleEn, 60) || undefined;
  const rawId = sanitizeText(rec.id, 48);
  const id = slugifyChoreographyId(rawId || name, fallbackIndex);
  const description = sanitizeText(rec.description, 160) || undefined;
  const descriptionEn = sanitizeText(rec.descriptionEn, 160) || undefined;
  const caption = sanitizeText(rec.caption, 120) || undefined;
  const captionEn = sanitizeText(rec.captionEn, 120) || undefined;

  const parseTriggerList = (sourceList: unknown): string[] => {
    const items = Array.isArray(sourceList)
      ? sourceList
      : typeof sourceList === 'string'
        ? sourceList.split(/[,，\n]/)
        : [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of items) {
      const t = sanitizeText(item, 32);
      if (!t) continue;
      const key = t.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(t);
      if (out.length >= MAX_CHOREOGRAPHY_TRIGGERS) break;
    }
    return out;
  };
  const triggers = parseTriggerList(rec.triggers);
  const triggersEn = parseTriggerList(rec.triggersEn);

  const source: OrdisChoreographyClip['source'] =
    rec.source === 'builtin' || rec.source === 'custom' || rec.source === 'ai'
      ? rec.source
      : fallbackSource;
  const createdAtMs =
    typeof rec.createdAtMs === 'number' && Number.isFinite(rec.createdAtMs) && rec.createdAtMs > 0
      ? Math.round(rec.createdAtMs)
      : Date.now();

  return {
    clip: {
      id,
      name,
      ...(titleEn ? { titleEn } : {}),
      ...(description ? { description } : {}),
      ...(descriptionEn ? { descriptionEn } : {}),
      triggers,
      ...(triggersEn.length > 0 ? { triggersEn } : {}),
      ...(caption ? { caption } : {}),
      ...(captionEn ? { captionEn } : {}),
      steps,
      source,
      createdAtMs,
    },
  };
}

function findBalancedJsonEnd(text: string, start: number): number {
  const open = text[start];
  if (open !== '{' && open !== '[') return -1;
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

function isPreferredChoreographyJsonRoot(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== 'object') return false;
  if (!Array.isArray(parsed)) return true;
  return parsed.length > 0 && Boolean(parsed[0]) && typeof parsed[0] === 'object' && !Array.isArray(parsed[0]);
}

function scanBalancedJsonCandidate(text: string): { preferred: string | null; fallback: string | null } {
  let fallback: string | null = null;
  let attempts = 0;
  for (let i = 0; i < text.length && attempts < 64; i++) {
    const ch = text[i];
    if (ch !== '{' && ch !== '[') continue;
    const end = findBalancedJsonEnd(text, i);
    if (end <= i) continue;
    attempts += 1;
    const candidate = text.slice(i, end + 1);
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (isPreferredChoreographyJsonRoot(parsed)) {
        return { preferred: candidate, fallback: fallback ?? candidate };
      }
      if (fallback === null && parsed && typeof parsed === 'object') {
        fallback = candidate;
      }
    } catch {
      // Ignore non-JSON brace/bracket snippets like {delta} or [Note] in prose.
    }
  }
  return { preferred: null, fallback };
}

/**
 * Extracts a JSON payload from raw user input or LLM markdown output (```json ... ```),
 * stripping reasoning `<think>...</think>` blocks and using balanced brace/bracket scanning.
 */
export function extractJsonCandidate(raw: string): string {
  const withoutThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let firstFenceContent: string | null = null;
  let fallbackJson: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = fenceRe.exec(withoutThink)) !== null) {
    const inner = (match[1] ?? '').trim();
    if (!inner) continue;
    if (firstFenceContent === null) firstFenceContent = inner;
    try {
      const parsed: unknown = JSON.parse(inner);
      if (isPreferredChoreographyJsonRoot(parsed)) {
        return inner;
      }
      if (fallbackJson === null && parsed && typeof parsed === 'object') {
        fallbackJson = inner;
      }
    } catch {
      const scanned = scanBalancedJsonCandidate(inner);
      if (scanned.preferred) return scanned.preferred;
      if (fallbackJson === null && scanned.fallback) fallbackJson = scanned.fallback;
    }
  }

  const firstObj = withoutThink.indexOf('{');
  const firstArr = withoutThink.indexOf('[');
  const start =
    firstObj >= 0 && firstArr >= 0
      ? Math.min(firstObj, firstArr)
      : Math.max(firstObj, firstArr);
  if (start >= 0) {
    const scanned = scanBalancedJsonCandidate(withoutThink.slice(start));
    if (scanned.preferred) return scanned.preferred;
    if (fallbackJson === null && scanned.fallback) fallbackJson = scanned.fallback;
  }

  return fallbackJson ?? firstFenceContent ?? withoutThink;
}

export function parseChoreographyPackJson(
  raw: string,
  fallbackSource: 'custom' | 'ai' = 'custom',
): ParseChoreographyPackResult {
  if (!raw || !raw.trim()) {
    return { ok: false, clips: [], warnings: [], error: 'JSON 内容为空' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(extractJsonCandidate(raw));
  } catch (err) {
    return {
      ok: false,
      clips: [],
      warnings: [],
      error: `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const warnings: string[] = [];
  let candidates: unknown[] = [];

  if (Array.isArray(parsed)) {
    candidates = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const rec = parsed as Record<string, unknown>;
    if (Array.isArray(rec.clips)) {
      if (typeof rec.schema === 'string' && rec.schema !== ORDIS_CHOREOGRAPHY_SCHEMA) {
        warnings.push(`Unknown schema "${rec.schema}", attempting v1 compatible import.`);
      }
      candidates = rec.clips;
    } else if (Array.isArray(rec.steps) || Array.isArray(rec.sequence)) {
      candidates = [rec];
    } else {
      return {
        ok: false,
        clips: [],
        warnings,
        error: '未找到有效的 clips 数组或 steps 动作序列',
      };
    }
  } else {
    return { ok: false, clips: [], warnings, error: 'JSON 根节点必须是对象或数组' };
  }

  const clips: OrdisChoreographyClip[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < Math.min(candidates.length, MAX_CUSTOM_CHOREOGRAPHY_CLIPS); i++) {
    const res = normalizeChoreographyClip(candidates[i], fallbackSource, i + 1);
    if (res.warning) warnings.push(res.warning);
    if (!res.clip) continue;
    let uniqueId = res.clip.id;
    let suffix = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${res.clip.id.slice(0, 42)}-${suffix++}`;
    }
    seenIds.add(uniqueId);
    clips.push({ ...res.clip, id: uniqueId });
  }

  if (clips.length === 0) {
    return {
      ok: false,
      clips: [],
      warnings,
      error: warnings[0] || '未能解析出任何有效动作片段（至少需要 1 个有效 steps 节拍）',
    };
  }

  return { ok: true, clips, warnings };
}

export function parseStoredChoreographyClips(raw: string | null | undefined): OrdisChoreographyClip[] {
  if (!raw || !raw.trim()) return [];
  const res = parseChoreographyPackJson(raw, 'custom');
  return res.ok ? res.clips : [];
}

export function serializeChoreographyPack(
  clips: readonly OrdisChoreographyClip[],
  packName = 'My Ordis Choreography Pack',
): string {
  const payload: OrdisChoreographyPackV1 = {
    schema: ORDIS_CHOREOGRAPHY_SCHEMA,
    name: packName,
    exportedAt: new Date().toISOString(),
    clips: clips.slice(0, MAX_CUSTOM_CHOREOGRAPHY_CLIPS),
  };
  return JSON.stringify(payload, null, 2);
}

export function upsertChoreographyClips(
  existing: readonly OrdisChoreographyClip[],
  incoming: readonly OrdisChoreographyClip[],
): OrdisChoreographyClip[] {
  const byId = new Map<string, OrdisChoreographyClip>();
  for (const clip of existing) {
    byId.set(clip.id, clip);
  }
  for (const clip of incoming) {
    byId.set(clip.id, { ...clip, source: clip.source === 'builtin' ? 'custom' : clip.source });
  }
  return Array.from(byId.values()).slice(-MAX_CUSTOM_CHOREOGRAPHY_CLIPS);
}

export function compileChoreographyClipToCue(
  clip: OrdisChoreographyClip,
  en = false,
): OrdisDirectorCue {
  const caption = localizeChoreographyClip(clip, en).caption;
  return {
    id: `pack-${clip.id}-${Date.now()}-${Math.round(Math.random() * 1e5)}`,
    source: 'custom_pack',
    steps: clip.steps.map(step => ({ ...step })),
    ...(caption ? { caption } : {}),
  };
}

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesChoreographyPhrase(lowerText: string, rawPhrase: string | undefined): boolean {
  if (!rawPhrase) return false;
  const phrase = rawPhrase.trim().toLowerCase();
  if (phrase.length < 2) return false;
  const startsAscii = /^[a-z0-9]/.test(phrase);
  const endsAscii = /[a-z0-9]$/.test(phrase);
  if (startsAscii || endsAscii) {
    const prefix = startsAscii ? '(?:^|[^a-z0-9])' : '';
    const suffix = endsAscii ? '(?:$|[^a-z0-9])' : '';
    return new RegExp(`${prefix}${escapeRegexLiteral(phrase)}${suffix}`).test(lowerText);
  }
  return lowerText.includes(phrase);
}

/**
 * Matches a user message against saved custom/built-in choreography clips by trigger phrase,
 * exact clip name, or `#clip-id` / `/play <id>` syntax.
 */
export function matchChoreographyClipByText(
  userText: string | null | undefined,
  clips: readonly OrdisChoreographyClip[],
): OrdisChoreographyClip | null {
  if (!userText || !userText.trim() || clips.length === 0) return null;
  const trimmed = userText.trim();
  const lower = trimmed.toLowerCase();

  // Direct slash/hash invocation: `/play orokin-bow` or `#orokin-bow` (with optional trailing text)
  const direct = lower.match(/^(?:\/play|\/act|#)\s*([a-z0-9\u4e00-\u9fa5_-]+)(?:$|\s)/i);
  if (direct && direct[1]) {
    const idTarget = direct[1].toLowerCase();
    const hit = clips.find(c => c.id.toLowerCase() === idTarget);
    if (hit) return hit;
  }

  for (const clip of clips) {
    if (matchesChoreographyPhrase(lower, clip.name)) {
      return clip;
    }
    if (matchesChoreographyPhrase(lower, clip.titleEn)) {
      return clip;
    }
    for (const trig of [...clip.triggers, ...(clip.triggersEn ?? [])]) {
      if (matchesChoreographyPhrase(lower, trig)) {
        return clip;
      }
    }
  }
  return null;
}

/**
 * Generates a self-contained protocol prompt + JSON template that players can copy into ANY
 * local or cloud AI (Claude Code, Cursor, Ollama, DeepSeek, ChatGPT) to author custom Ordis
 * choreography packs without needing any external SDK.
 */
export function buildLocalAiChoreographySpec(lang: 'zh' | 'en' = 'zh'): string {
  const moods = ORDIS_DIRECTOR_MOODS.join(' | ');
  const actions = ORDIS_DIRECTOR_ACTIONS.join(' | ');
  const props = ORDIS_DIRECTOR_PROP_NAMES.join(' | ');
  const sounds = ORDIS_DIRECTOR_SOUNDS.join(' | ');

  if (lang === 'en') {
    return [
      '# TennoLedger Ordis Choreography Pack Protocol (v1)',
      '',
      'You are choreographing a live 2.5D Rive Ordis Sentinel desktop companion.',
      'Return ONLY a valid JSON object matching `tennoledger.ordis-choreography.v1` (no extra prose):',
      '',
      '```json',
      '{',
      `  "schema": "${ORDIS_CHOREOGRAPHY_SCHEMA}",`,
      '  "clips": [',
      '    {',
      '      "id": "my-custom-show",',
      '      "name": "Short Display Name",',
      '      "description": "What this choreography expresses",',
      '      "triggers": ["keyword1", "keyword2"],',
      '      "caption": "Optional short Ordis floating line (<=120 chars)",',
      '      "steps": [',
      '        { "mood": "curious", "turnX": -0.6, "lookY": -0.3, "blink": true, "durationMs": 450 },',
      '        { "mood": "smug", "action": "prop_dunk", "prop": "platinum", "durationMs": 2400 },',
      '        { "mood": "happy", "action": "spin_joy", "diveTilt": 0.35, "durationMs": 1000 }',
      '      ]',
      '    }',
      '  ]',
      '}',
      '```',
      '',
      'Allowed step fields (1 to 12 beats per clip):',
      `- mood: ${moods}`,
      `- action: ${actions}`,
      `- prop: ${props} (for prop_juggle / prop_dunk)`,
      '- turnX: number (-1.0 left .. 1.0 right) — 2.5D body yaw',
      '- lookY: number (-1.0 up .. 1.0 down) — optical eye pitch',
      '- diveTilt: number (-1.0 .. 1.0) — aerodynamic pitch/nod',
      '- facing: "left" | "right"',
      '- blink: true (crisp eye blink at beat start)',
      `- sound: ${sounds}`,
      '- durationMs: integer 180..4500',
    ].join('\n');
  }

  return [
    '# TennoLedger Ordis 自定义动作包协议（v1）',
    '',
    '你正在为桌面 2.5D Rive 守护人偶 Ordis 编排多拍自定义演出。',
    '请严格只输出符合 `tennoledger.ordis-choreography.v1` 协议的 JSON（可直接粘贴回 TennoLedger 导入）：',
    '',
    '```json',
    '{',
    `  "schema": "${ORDIS_CHOREOGRAPHY_SCHEMA}",`,
    '  "clips": [',
    '    {',
    '      "id": "my-custom-show",',
    '      "name": "动作名称（如：福马狂喜三连跳）",',
    '      "description": "简要说明这套演出的情绪与节奏",',
    '      "triggers": ["触发词1", "触发词2"],',
    '      "caption": "可选：演出时 Ordis 浮现的一句台词（<=120字）",',
    '      "steps": [',
    '        { "mood": "curious", "turnX": -0.6, "lookY": -0.3, "blink": true, "durationMs": 450 },',
    '        { "mood": "smug", "action": "prop_dunk", "prop": "platinum", "durationMs": 2400 },',
    '        { "mood": "happy", "action": "spin_joy", "diveTilt": 0.35, "durationMs": 1000 }',
    '      ]',
    '    }',
    '  ]',
    '}',
    '```',
    '',
    '每个动作片段支持 1~12 拍（steps），每拍可用字段：',
    `- mood（表情情绪）：${moods}`,
    `- action（骨骼演出）：${actions}`,
    `- prop（道具，配合 prop_juggle / prop_dunk）：${props}`,
    '- turnX：-1.0（左转）~ 1.0（右转）的 2.5D 机身偏航',
    '- lookY：-1.0（抬头）~ 1.0（低头）的光学眼俯仰',
    '- diveTilt：-1.0 ~ 1.0 的俯冲/点头倾角',
    '- facing："left" | "right"',
    '- blink：true（本拍开始时触发一次眨眼）',
    `- sound（可选配对音效）：${sounds}`,
    '- durationMs：180 ~ 4500 毫秒',
  ].join('\n');
}
