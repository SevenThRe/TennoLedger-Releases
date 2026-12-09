/**
 * Pure domain model for Ordis persistent cross-session memory (`ARCH001` pure).
 * Includes deterministic post-turn candidate extraction, conflict-resolving
 * consolidation (`ADD / UPDATE / DELETE / NOOP`), pinned/manual immutability,
 * stale auto-memory decay & pruning, secret rejection, and LLM consolidation JSON parsing.
 * Zero React/Tauri/DOM/localStorage dependencies.
 */
import type { WikiLanguage } from '../wiki.ts';
import {
  cosineSimilarity,
  embedLocalText,
  isMemoryExpired,
  rankMemoriesHybridLocal as rankBaseMemoriesHybridLocal,
  type HybridMatchSource,
} from './semanticVectorModel.ts';

export const ORDIS_MEMORY_CATEGORIES = [
  'preference',
  'goal',
  'playstyle',
  'fact',
  'milestone',
] as const;

export type OrdisMemoryCategory = (typeof ORDIS_MEMORY_CATEGORIES)[number];

export const ORDIS_MEMORY_TYPES = ['semantic', 'episodic', 'procedural'] as const;

export type OrdisMemoryType = (typeof ORDIS_MEMORY_TYPES)[number];

export type OrdisMemorySource =
  | 'manual'
  | 'user'
  | 'assistant_tool'
  | 'agent'
  | 'auto_extracted'
  | 'habit_profile'
  | 'sleep_reflection'
  | 'procedural_habit'
  | (string & {});

export type MemoryRelationEdge = {
  source: string;
  relation: string;
  target: string;
};

export type OrdisMemoryEntry = {
  id: string;
  accountScope?: string;
  category: OrdisMemoryCategory;
  content: string;
  importance: number; // 1..5
  pinned: boolean;
  source: OrdisMemorySource;
  topicKey?: string;
  confidence?: number; // 0..1
  seenCount?: number; // >= 1
  memoryType?: OrdisMemoryType;
  validUntilMs?: number | null;
  supersededBy?: string | null;
  recallCount?: number;
  entities?: string[];
  relations?: MemoryRelationEdge[];
  createdAtMs: number;
  updatedAtMs: number;
  lastUsedAtMs: number;
};

export type OrdisEpisodeKind =
  | 'chat_turn'
  | 'trade'
  | 'build'
  | 'milestone'
  | 'goal'
  | 'alert'
  | 'reflection'
  | (string & {});

export type OrdisEpisodeEntry = {
  id: string;
  accountScope?: string;
  kind: OrdisEpisodeKind;
  title: string;
  summary: string;
  entities: string[];
  importance: number; // 1..5
  occurredAtMs: number;
  createdAtMs: number;
};

export type MemoryConsolidationAction = 'ADD' | 'UPDATE' | 'DELETE' | 'NOOP';

export type MemoryConsolidationOp = {
  action: MemoryConsolidationAction;
  targetId?: string;
  category: OrdisMemoryCategory;
  content: string;
  topicKey?: string;
  importance?: number;
  confidence?: number;
  memoryType?: OrdisMemoryType;
  supersedeTargetId?: string;
  reason?: string;
};

export type TurnMemoryCandidate = {
  category: OrdisMemoryCategory;
  content: string;
  topicKey?: string;
  importance: number;
  confidence: number;
  memoryType?: OrdisMemoryType;
  negation?: boolean;
  negationTarget?: string;
  negationKind?: 'farm' | 'play' | 'remind' | 'general';
  persistNegationRule?: boolean;
  replacesEntity?: string;
  reason?: string;
};

export const CORE_MEMORY_TOPIC_KEYS = ['core:persona', 'core:operator_bond'] as const;
export type CoreMemoryTopicKey = (typeof CORE_MEMORY_TOPIC_KEYS)[number];

const EXCLUSIVE_TOPIC_KEYS = new Set<string>([
  'core:persona',
  'core:operator_bond',
  'main_frame',
  'pref:warframe',
  'main_weapon',
  'pref:weapon',
  'reply_style',
  'play_mode',
  'platform',
  'focus_school',
  'trade_price_floor',
]);

export function isCoreMemoryTopicKey(topicKey: string | undefined): topicKey is CoreMemoryTopicKey {
  if (!topicKey) return false;
  const normalized = topicKey.trim().toLowerCase();
  return normalized === 'core:persona' || normalized === 'core:operator_bond';
}

export function extractCoreMemorySlotMarker(raw: string): {
  topicKey?: CoreMemoryTopicKey;
  content: string;
} {
  const match = raw.match(/^\s*\[core:(persona|operator_bond)\]\s*([\s\S]*)$/i);
  if (!match) {
    return { content: raw };
  }
  const slot = match[1].toLowerCase() === 'persona' ? 'core:persona' : 'core:operator_bond';
  return {
    topicKey: slot,
    content: match[2] ?? '',
  };
}

const SECRET_PATTERNS: readonly RegExp[] = [
  // Provider & platform tokens/keys
  /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b/i,
  /\bsk_(?:live|test)_[A-Za-z0-9]{12,}\b/i,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/i,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/i,
  // JWT & Discord tokens
  /\beyJ[A-Za-z0-9_-]{6,}\.eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/,
  /\b[MN][A-Za-z\d]{23,}\.[\w-]{6}\.[\w-]{27,}\b/,
  /-----BEGIN\s+(?:RSA\s+|EC\s+|OPENSSH\s+)?PRIVATE\s+KEY-----/i,
  // Emails & CN / international phone numbers
  /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i,
  /(?<!\d)1[3-9]\d{9}(?!\d)/,
  /(?:\+\d{1,3}[\s-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/,
  // Hard sensitive keywords (NO separator required)
  /\b(?:password|passwd|pw|passcode|2fa|otp|totp|cookie|jwt|apikey|api_key|api-key|client_secret|access_token|refresh_token|auth_token|private_key|credit\s*card|debit\s*card|card\s*number|cvv|ssn|backup\s*codes?|recovery\s*(?:phrase|codes?|key)|seed\s*phrase|mnemonic|security\s*(?:answer|question)|passport|iban|wxid_[a-z0-9_-]{4,}|home\s*address|street\s*address|steam\s*id|discord\s*tag)\b/i,
  /(?:密码|口令|密钥|邮箱|手机号|私钥|验证码|动态码|身份证|银行卡|信用卡|卡号|密保|助记词|恢复码|备用码|护照|家庭住址|住址|家住在?|微信号)/,
  // Keyword-proximity for context-sensitive credential / PII nouns (NO separator required)
  /\b(?:secret|token|session|login|pass|pin|qq|wechat|address)\b\s*(?:is|code|num|number|=|:|：|\s)\s*\S{3,}/i,
  /(?:my|our|the|auth|discord|wfm|api|wifi|wi-fi)\s+(?:secret|token|session|login|pass|2fa|otp|pin|qq|card|backup|recovery|seed|security|passport|iban|address|wechat)\b/i,
  /(?:登录|账号|令牌|会话|我的\s*qq|qq\s*号?|微信)\s*(?:是|为|=|:|：|\s)\s*\S{3,}/i,
  // 18-digit CN resident ID number & IBAN
  /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/,
  /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/,
];

const REMEMBER_PERSONAL_CODE_RE =
  /^(?:please\s+)?(?:remember|save|note|memorize)\s+(?:my|our)\s+([a-z0-9_-]+(?:\s+[a-z0-9_-]+){0,2})[\s:：=]+(.+)$/i;
const SAFE_GAME_REMEMBER_NOUNS =
  /\b(?:warframe|frame|weapon|build|loadout|riven|relic|mod|arcane|companion|focus|school|platform|goal|target|style|preference|playstyle|strategy|price|floor|budget|limit|rule|name|ign|clan|alliance|mr|mastery)\b/i;

const TRANSIENT_LOOKUP_PATTERNS: readonly RegExp[] = [
  /^(?:帮我|请)?(?:查一下|查询|看看|搜索|搜一下|算一下|查查)\s*/,
  /(?:现在|目前|今天|当前)?(?:多少钱|什么价|均价|价格是多少|市场价|掉落率|在哪刷|哪里刷|怎么刷|什么时候结束|还有多久)\s*[？?]*$/i,
  /^(?:what(?:'s| is)|how much|where (?:do i|to|can i)|when does|check|price check|pc)\b/i,
];

const ZH_INTERROGATIVE_RE =
  /[？?]|(?:吗|么|什么|怎么|咋样|怎么样|好使不|强不强|哪[里儿个些]?|是否|多少|谁|为什么|为何|好不好|比较好|会不会|是不是|有没有|算不算|值不值|该不该|行不行|可不可以|能不能|要不要|值不值得|推荐什么|玩什么|用什么)/;

const EN_LEADING_INTERROGATIVE_RE =
  /^(?:do|does|did|is|are|was|were|can|could|should|would|will|what|which|who|whom|whose|where|when|why|how)\b/i;

const KNOWN_WARFRAME_RE =
  /\b(?:ash|atlas|banshee|baruuk|caliban|chroma|citrine|cyte-?09|dagath|dante|ember|equinox|excalibur|frost|gara|garuda|gauss|grendel|gyre|harrow|hildryn|hydroid|inaros|ivara|jade|khora|koumei|kullervo|lavos|limbo|loki|mag|mesa|mirage|nekros|nezha|nidus|nova|nyx|oberon|octavia|protea|qorvex|revenant|rhino|saryn|sevagoth|styanax|temple|titania|trinity|valkyr|vauban|volt|voruna|wisp|wukong|xaku|yareli|zephyr)\b|(?:女枪|高斯|电男|花甲|毒妈|亡灵|音妈|猫甲|蝶妹|摸尸|加速娃|牛甲|小丑|但丁|猴子|哪吒|圣剑|冰男|火鸡|丑甲|沙甲|水男|土甲|龙甲|琴妈|鸟姐|主教|大嘴|蛆甲)/i;

const KNOWN_WEAPON_RE =
  /\b(?:torid|glaive|laetum|felarx|phenmor|burston|strun|latron|boar|lex|dual\s+toxocyst|incarnon|kuva\s+\w+|tenet\s+\w+|coda\s+\w+|acceltra|fulmin|ignis|bramma|zarr|nukor|epitaph|kronen|nikana|praedos|magistar|okina|ceramic\s+dagger|natara?uk|ocucor|vermisplicer|bubonico|cedo|proboscis|stropha|redeemer)\b|(?:托里德|战刃|灵化|赤毒|信条|布斯顿|斯特朗|拉特昂|野猪|双子毒囊|伊格尼斯|布拉玛|沙皇|努寇|墓碑|克洛诺斯|侍刃)/i;

const GENERIC_MODIFIER_TOKENS = new Set<string>([
  'prime',
  'umbra',
  'wraith',
  'vandal',
  'prisma',
  'kuva',
  'tenet',
  'coda',
  'dex',
  'incarnon',
  'set',
  'part',
  'parts',
  'blueprint',
  'mod',
  'mods',
  'arcane',
  'arcanes',
  'relic',
  'relics',
  'build',
  'builds',
  'loadout',
  'warframe',
  'frame',
  'weapon',
  'item',
  'items',
  '套装',
  '蓝图',
  '部件',
  '战甲',
  '武器',
  '配卡',
  '构筑',
  '东西',
]);

export function normalizeMemoryCategory(raw: unknown): OrdisMemoryCategory {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return (ORDIS_MEMORY_CATEGORIES as readonly string[]).includes(s)
    ? (s as OrdisMemoryCategory)
    : 'fact';
}

export function normalizeMemoryContent(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 400);
}

export function normalizeMemoryImportance(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 3;
  return Math.min(5, Math.max(1, Math.round(raw)));
}

export function normalizeMemoryConfidence(raw: unknown, fallback = 0.7): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  const clamped = Math.min(1, Math.max(0, raw));
  return Math.round(clamped * 1000) / 1000;
}

export function normalizeMemorySeenCount(raw: unknown, fallback = 1): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return Math.max(1, Math.round(fallback));
  return Math.max(1, Math.min(999, Math.round(raw)));
}

function hashNonAsciiKeySegment(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `u_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function normalizeMemoryTopicKey(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  const parts = trimmed.split(':').map(seg => {
    const rawSeg = seg.trim();
    if (!rawSeg) return '';
    const asciiSeg = rawSeg.replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
    if (/[^\x00-\x7f]/.test(rawSeg)) {
      const hashed = hashNonAsciiKeySegment(rawSeg);
      return asciiSeg ? `${asciiSeg.slice(0, 24)}_${hashed}` : hashed;
    }
    return asciiSeg || hashNonAsciiKeySegment(rawSeg);
  });
  const joined = parts
    .join(':')
    .replace(/^:+|:+$/g, '')
    .replace(/:{2,}/g, ':')
    .slice(0, 64);
  return joined || undefined;
}

export function normalizeMemoryType(
  raw: unknown,
  fallback: OrdisMemoryType = 'semantic',
): OrdisMemoryType {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return (ORDIS_MEMORY_TYPES as readonly string[]).includes(s)
    ? (s as OrdisMemoryType)
    : fallback;
}

export function normalizeMemoryRecallCount(raw: unknown, fallback = 0): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return Math.max(0, Math.round(fallback));
  }
  return Math.max(0, Math.min(999_999, Math.round(raw)));
}

export function isMemoryEntryExpired(
  entry: Pick<OrdisMemoryEntry, 'validUntilMs'>,
  nowMs = Date.now(),
): boolean {
  return isMemoryExpired(entry, nowMs);
}

export function createMemoryEntryId(nowMs = Date.now(), suffix?: string): string {
  const rand = suffix ?? Math.random().toString(36).slice(2, 8);
  return `mem-${nowMs}-${rand}`.slice(0, 128);
}

function passesLuhnCheck(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = digits.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function hasLuhnPaymentCardNumber(text: string): boolean {
  const candidates = text.match(/(?<!\d)(?:\d[\s-]?){13,19}(?!\d)/g);
  if (!candidates) return false;
  for (const raw of candidates) {
    const digits = raw.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && passesLuhnCheck(digits)) {
      return true;
    }
  }
  return false;
}

function looksLikeSensitiveRememberValue(text: string): boolean {
  const m = text.trim().match(REMEMBER_PERSONAL_CODE_RE);
  if (!m) return false;
  const noun = m[1].trim();
  const val = m[2].trim();
  if (SAFE_GAME_REMEMBER_NOUNS.test(noun)) return false;
  // Reject code-like tokens (digits+letters/hyphens), numeric IDs (>=5 digits), or multi-word recovery phrases (>=6 words)
  if (/(?:[A-Za-z0-9]{3,}-[A-Za-z0-9]{3,}|\b\d{5,}\b|(?=[A-Za-z0-9!@#$%^&*]{6,}\b)(?=.*\d)(?=.*[A-Za-z]))/.test(val)) {
    return true;
  }
  const wordCount = val.split(/\s+/).filter(Boolean).length;
  if (wordCount >= 6 && /\b(?:phrase|words?|seed|backup|recovery|code|key)\b/i.test(noun)) {
    return true;
  }
  return false;
}

export function containsSensitiveSecret(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  return (
    SECRET_PATTERNS.some(pattern => pattern.test(text)) ||
    hasLuhnPaymentCardNumber(text) ||
    looksLikeSensitiveRememberValue(text)
  );
}

export function isManualMemorySource(source: string | undefined): boolean {
  const s = (source ?? '').trim().toLowerCase();
  return s === 'manual' || s === 'user';
}

export function isAutoMemorySource(source: string | undefined): boolean {
  const s = (source ?? '').trim().toLowerCase();
  return (
    s === 'auto_extracted' ||
    s === 'habit_profile' ||
    s === 'sleep_reflection' ||
    s === 'procedural_habit'
  );
}

export function isProtectedFromAutoConsolidation(entry: OrdisMemoryEntry): boolean {
  return Boolean(entry.pinned) || isManualMemorySource(entry.source);
}

export function isExclusiveTopicKey(topicKey: string | undefined): boolean {
  if (!topicKey) return false;
  return EXCLUSIVE_TOPIC_KEYS.has(topicKey.trim().toLowerCase());
}

export function inferTopicKeyFromContent(
  content: string,
  category?: OrdisMemoryCategory,
): string | undefined {
  const marker = extractCoreMemorySlotMarker(content);
  if (marker.topicKey) return marker.topicKey;
  const clean = normalizeMemoryContent(marker.content);
  if (!clean) return undefined;
  const lower = clean.toLowerCase();

  if (
    /(?:^|[\s，,])(?:主玩|主要玩|本命战甲|常用战甲|改玩|转玩)/.test(clean) ||
    /\b(?:mains?|main\s+(?:warframe|frame)|switched\s+to\s+maining)\b/.test(lower)
  ) {
    return 'main_frame';
  }
  if (
    /(?:主用武器|主力武器|最常用武器)/.test(clean) ||
    /\bmain\s+weapon\b/.test(lower)
  ) {
    return 'main_weapon';
  }
  if (
    /(?:回复|回答)(?:简洁|简短|直接|详细|列数字|表格)|不要废话/.test(clean) ||
    /\b(?:concise|brief|detailed|short)\s+(?:replies|answers|responses)\b/.test(lower)
  ) {
    return 'reply_style';
  }
  if (
    /(?:低于|少于|不满)\s*\d+\s*[pP白金].*(?:不卖|不出|不挂|分解|换杜卡)/.test(clean) ||
    /\b(?:never|don'?t|do\s+not)\s+sell\s+(?:anything\s+)?(?:under|below)\s+\d+\s*p\b/i.test(lower)
  ) {
    return 'trade_price_floor';
  }
  if (
    /(?:只打单刷|偏好单刷|喜欢单刷|习惯单刷|偏好组队|喜欢组队)/.test(clean) ||
    /\b(?:prefer|prefers|play|plays)\s+(?:solo|squad|public\s+squads?)\b/.test(lower)
  ) {
    return 'play_mode';
  }
  if (
    /(?:平台是|游戏平台|在\s*(?:pc|ps5|ps4|playstation|xbox|switch|ios)\s*玩)/i.test(clean) ||
    /\bplays?\s+on\s+(?:pc|ps5|ps4|playstation|xbox|switch|ios)\b/i.test(lower)
  ) {
    return 'platform';
  }
  if (
    category === 'playstyle' &&
    /(?:专精|学派).*(?:zenurik|madurai|naramon|vazarin|unairu|泽努里|马杜莱|纳拉蒙|瓦扎林|乌奈鲁)/i.test(clean)
  ) {
    return 'focus_school';
  }
  if (
    /(?:偏好|更喜欢|最喜欢|习惯用|喜欢用|prefer|prefers|favorite\s+(?:warframe|frame))/i.test(clean) &&
    KNOWN_WARFRAME_RE.test(clean)
  ) {
    return 'pref:warframe';
  }
  if (
    /(?:偏好|更喜欢|最喜欢|习惯用|喜欢用|prefer|prefers|favorite\s+weapon)/i.test(clean) &&
    KNOWN_WEAPON_RE.test(clean)
  ) {
    return 'pref:weapon';
  }
  return undefined;
}

export const WARFRAME_MEMORY_ALIAS_GROUPS: readonly (readonly string[])[] = [
  ['saryn', '毒妈'],
  ['mirage', '小丑', '丑甲'],
  ['rhino', '牛甲', '犀牛'],
  ['equinox', '扶她', '阴阳甲', '双子'],
  ['frost', '冰男', '冰甲'],
  ['ember', '火鸡', '火女'],
  ['volt', '电男', '伏特'],
  ['wukong', '猴甲', '猴子', '齐天大圣'],
  ['khora', '猫甲', '鞭甲'],
  ['titania', '蝶妹', '蝴蝶'],
  ['mesa', '女枪', '枪妹'],
  ['zephyr', '鸟姐', '风女'],
  ['hydroid', '海盗', '水男'],
  ['harrow', '主教', '神父'],
  ['wisp', '花甲', '鬼火'],
  ['octavia', '音妈', 'DJ甲', 'dj甲'],
  ['nekros', '摸尸', '亡灵', '死灵'],
  ['nova', '加速娃', '减速娃', '诺娃'],
  ['gauss', '高斯', '跑男'],
  ['nezha', '哪吒', '吒甲'],
  ['excalibur', '圣剑', '咖喱'],
  ['chroma', '龙甲'],
  ['nidus', '蛆甲', '感染甲'],
  ['inaros', '沙甲', '木乃伊'],
  ['atlas', '土甲', '拳王'],
  ['revenant', '夜灵甲', '魂甲'],
  ['dante', '但丁'],
  ['protea', '茶妹', '炮台甲'],
  ['trinity', '奶妈', '老奶'],
  ['banshee', '琴妈', '音女'],
  ['loki', '洛基', '隐身甲'],
  ['ivara', '弓妹', '水母'],
  ['mag', '磁妹', '磁力'],
  ['defense', '塞防', '防御'],
  ['sanctuary', 'eso', '圣殿', '精英圣殿'],
  ['arbitration', '仲裁'],
  ['steel path', 'sp', '钢铁', '钢铁之路'],
  ['eidolon', '三傻', '夜灵'],
  ['profit-taker', '大蜘蛛', '利润收割者'],
  ['void cascade', '虚空覆涌', '覆涌'],
  ['circuit', '无尽回廊', '双衍王境', 'duviri'],
  ['riven', '紫卡', '裂罅'],
];

export function expandWarframeMemoryAliases(query: string): string[] {
  const lower = query.toLowerCase();
  const matched = new Set<string>();
  for (const group of WARFRAME_MEMORY_ALIAS_GROUPS) {
    let hit = false;
    for (const term of group) {
      if (/^[a-z0-9\s-]+$/i.test(term)) {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) {
          hit = true;
          break;
        }
      } else if (lower.includes(term.toLowerCase())) {
        hit = true;
        break;
      }
    }
    if (hit) {
      for (const term of group) {
        matched.add(term.toLowerCase());
      }
    }
  }
  return [...matched];
}

function tokenizeQuery(query: string): string[] {
  const cleaned = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .trim();
  if (!cleaned) return [];
  const rawTokens = cleaned.split(/\s+/).filter(Boolean);
  const out = new Set<string>();
  for (const tok of rawTokens) {
    out.add(tok);
    // Split contiguous CJK spans into 2-gram slices for better substring recall
    if (/^[\u4e00-\u9fff]{3,}$/.test(tok)) {
      for (let i = 0; i <= tok.length - 2; i += 1) {
        out.add(tok.slice(i, i + 2));
      }
    }
  }
  return [...out].slice(0, 32);
}

const MATCH_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'about',
  'from',
  'that',
  'this',
  'have',
  'will',
  'been',
  'into',
  'your',
  'just',
  'more',
  'user',
  'operator',
  'prefers',
  'prefer',
  'goal',
  'mains',
  'main',
  'remind',
  'reminding',
  'stop',
  '习惯',
  '偏好',
  '喜欢',
  '目标',
  '当前',
  '目前',
  '最近',
  '主要',
  '日常',
  '不再',
  '提醒',
]);

function significantTokens(text: string): string[] {
  return tokenizeQuery(text).filter(t => t.length >= 2 && !MATCH_STOPWORDS.has(t));
}

function specificEntityTokens(text: string): string[] {
  return significantTokens(text).filter(t => !GENERIC_MODIFIER_TOKENS.has(t));
}

function normalizedKeyText(text: string): string {
  return normalizeMemoryContent(text)
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, ' ')
    .trim();
}

function tokenJaccardSimilarity(a: string, b: string): number {
  const setA = new Set(significantTokens(a));
  const setB = new Set(significantTokens(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersect = 0;
  for (const tok of setA) {
    if (setB.has(tok)) intersect += 1;
  }
  const union = setA.size + setB.size - intersect;
  return union > 0 ? intersect / union : 0;
}

function cleanExtractedEntity(raw: string): string {
  return normalizeMemoryContent(
    raw
      .replace(/^[：:，,、\s]+/, '')
      .replace(/[。！!？?；;，,.\s]+$/, '')
      .replace(/(?:了|啦|吧|呢|啊|呀|哦)$/, '')
      .trim(),
  );
}

const CONDITIONAL_CLAUSE_RE =
  /^(?:如果|要是|假如|假设|万一|倘若|若是|if|suppose|assuming|what\s+if)\b/i;

const DEPENDENT_PREDICATE_QUESTION_RE =
  /^(?:会不会|好不好|行不行|强不强|值不值|算不算|好使不|可以吗|行吗|好吗|对不对|是不是|要不要|可不可以|能不能|该不该)/;

export function isInterrogativeClause(clause: string): boolean {
  const trimmed = clause.trim();
  if (!trimmed) return true;
  if (CONDITIONAL_CLAUSE_RE.test(trimmed)) return true;
  if (ZH_INTERROGATIVE_RE.test(trimmed)) return true;
  if (EN_LEADING_INTERROGATIVE_RE.test(trimmed)) return true;
  return TRANSIENT_LOOKUP_PATTERNS.some(re => re.test(trimmed));
}

/**
 * Splits multi-sentence text while PRESERVING sentence-ending punctuation
 * (especially `?` and `？`) so question detection runs before stripping delimiters.
 * Compound sentences ending in an independent question (e.g. "我刚回坑主玩毒妈，怎么配卡？")
 * preserve declarative leading subclauses while rejecting the trailing question subclause.
 */
function splitClausesPreservingDelimiters(text: string): string[] {
  const out: string[] = [];
  const lines = text.split(/[\r\n]+/);
  for (const line of lines) {
    const trimmedLine = line.trim();
    if (!trimmedLine) continue;
    const pieces = trimmedLine.match(/[^。！？!?;；]+(?:[。！？!?;；]+|$)/g) ?? [trimmedLine];
    for (const piece of pieces) {
      const subPieces = piece.split(/(?<=\S\.)\s+/);
      for (const sub of subPieces) {
        const s = sub.trim();
        if (s.length < 3) continue;
        if (/[，,]/.test(s) && isInterrogativeClause(s)) {
          const commaSubs = s
            .split(/[，,]+/)
            .map(part => part.trim())
            .filter(part => part.length >= 3);
          if (commaSubs.length >= 2) {
            const tail = commaSubs[commaSubs.length - 1];
            if (!DEPENDENT_PREDICATE_QUESTION_RE.test(tail)) {
              for (const part of commaSubs) {
                if (!isInterrogativeClause(part)) {
                  out.push(part);
                }
              }
              continue;
            }
          }
        }
        out.push(s);
      }
    }
  }
  return out;
}

function stripTrailingStatementPunct(clause: string): string {
  return clause.replace(/[。！!；;.\s]+$/, '').trim();
}

function inferCategoryFromText(text: string): OrdisMemoryCategory {
  const lower = text.toLowerCase();
  if (
    /(?:目标|想刷|正在刷|凑齐|攒|farm|grind|goal|saving up|working toward)/i.test(lower)
  ) {
    return 'goal';
  }
  if (
    /(?:主玩|流派|战甲|武器|单刷|组队|钢路|仲裁|三傻|配卡|main|playstyle|solo|squad|steel path|eidolon|arbitration|loadout)/i.test(
      lower,
    ) ||
    KNOWN_WARFRAME_RE.test(text)
  ) {
    return 'playstyle';
  }
  if (
    /(?:偏好|习惯|喜欢|讨厌|不要|回复|价格|白金|不卖|不买|prefer|dislike|avoid|never sell|concise|brief|stop reminding)/i.test(
      lower,
    )
  ) {
    return 'preference';
  }
  if (/(?:段位|满级|达成|通关|milestone|mr\s*\d+|mastery rank)/i.test(lower)) {
    return 'milestone';
  }
  return 'fact';
}

function extractCandidateFromClause(
  rawClause: string,
  lang: WikiLanguage,
): TurnMemoryCandidate | null {
  const en = lang === 'en';
  const withPunct = normalizeMemoryContent(rawClause);
  if (withPunct.length < 3 || containsSensitiveSecret(withPunct)) return null;

  // CRITICAL: Reject questions & interrogative clauses BEFORE BOTH negation AND extraction!
  if (isInterrogativeClause(withPunct)) return null;

  const clean = stripTrailingStatementPunct(withPunct);
  if (clean.length < 3) return null;

  // 1. Explicit negation / stop reminding / no longer doing X
  const zhNegRemind = clean.match(
    /^(?:请)?(?:我)?(?:不想再|不再|不用再|别再|不要再)(?:提醒我|推荐我|告诉我|问我)(?:关于)?\s*(.{2,60})$/,
  );
  if (zhNegRemind) {
    const target = cleanExtractedEntity(zhNegRemind[1]);
    if (target.length >= 2 && !containsSensitiveSecret(target)) {
      return {
        category: 'preference',
        content: en ? `Do not remind about ${target}` : `不再提醒：${target}`,
        importance: 4,
        confidence: 0.88,
        negation: true,
        negationTarget: target,
        negationKind: 'remind',
        persistNegationRule: true,
        reason: 'zh_stop_reminding',
      };
    }
  }

  const zhNeg = clean.match(
    /^(?:我)?(?:现在|已经)?(?:不想再|不再|不用再|别再|不要再|已经不|放弃|弃坑|停刷)(刷|打|玩|用|买|卖|关注|搞)?\s*(.{2,60})$/,
  );
  if (zhNeg) {
    const verb = zhNeg[1] ?? '';
    const target = cleanExtractedEntity(zhNeg[2]);
    if (target.length >= 2 && !containsSensitiveSecret(target)) {
      const negationKind: TurnMemoryCandidate['negationKind'] =
        verb === '刷' || verb === '打' || clean.includes('停刷')
          ? 'farm'
          : verb === '玩' || verb === '用'
            ? 'play'
            : 'general';
      return {
        category: negationKind === 'play' ? 'playstyle' : 'preference',
        content: en ? `No longer ${target}` : `不再关注：${target}`,
        importance: 4,
        confidence: 0.88,
        negation: true,
        negationTarget: target,
        negationKind,
        reason: 'zh_explicit_negation',
      };
    }
  }

  const enNegStop = clean.match(
    /^(?:please\s+)?(?:stop|don't|do\s+not)\s+(?:reminding|suggesting|recommending|asking|bugging)\s+(?:me\s+)?(?:about\s+|to\s+)?(.{2,60})$/i,
  );
  if (enNegStop) {
    const target = cleanExtractedEntity(enNegStop[1]);
    if (target.length >= 2 && !containsSensitiveSecret(target)) {
      return {
        category: 'preference',
        content: en ? `Do not remind about ${target}` : `不再提醒：${target}`,
        importance: 4,
        confidence: 0.88,
        negation: true,
        negationTarget: target,
        negationKind: 'remind',
        persistNegationRule: true,
        reason: 'en_stop_reminding',
      };
    }
  }

  const enNegNoLonger = clean.match(
    /^(?:i(?:'m|\s+am)?\s+)?(?:no\s+longer|not|stopped|quit)\s+(farming|grinding|playing|maining|using|interested\s+in|chasing|hunting)\s+(.{2,60})$/i,
  );
  if (enNegNoLonger) {
    const verb = enNegNoLonger[1].toLowerCase();
    const target = cleanExtractedEntity(enNegNoLonger[2]);
    if (target.length >= 2 && !containsSensitiveSecret(target)) {
      const negationKind: TurnMemoryCandidate['negationKind'] =
        /farm|grind|chas|hunt/.test(verb)
          ? 'farm'
          : /play|main|us/.test(verb)
            ? 'play'
            : 'general';
      return {
        category: 'playstyle',
        content: en ? `No longer ${target}` : `不再关注：${target}`,
        importance: 4,
        confidence: 0.86,
        negation: true,
        negationTarget: target,
        negationKind,
        reason: 'en_no_longer',
      };
    }
  }

  // 2. Main Weapon (exclusive topic: main_weapon)
  const zhMainWeapon = clean.match(
    /^(?:我)?(?:现在|最近)?(?:主用武器|主力武器|最常用武器|改用武器)(?:是|为|换成)?\s*(.{2,48})$/,
  );
  if (zhMainWeapon) {
    const weapon = cleanExtractedEntity(zhMainWeapon[1]);
    if (weapon.length >= 2) {
      return {
        category: 'playstyle',
        content: en ? `Main weapon: ${weapon}` : `主用武器：${weapon}`,
        topicKey: 'main_weapon',
        importance: 4,
        confidence: 0.86,
        reason: 'zh_main_weapon',
      };
    }
  }

  const enMainWeapon = clean.match(
    /^(?:my\s+(?:current\s+)?main\s+weapon\s+is|i\s+(?:now\s+)?main\s+the\s+weapon)\s+(.{2,48})$/i,
  );
  if (enMainWeapon) {
    const weapon = cleanExtractedEntity(enMainWeapon[1]);
    if (weapon.length >= 2) {
      return {
        category: 'playstyle',
        content: en ? `Main weapon: ${weapon}` : `主用武器：${weapon}`,
        topicKey: 'main_weapon',
        importance: 4,
        confidence: 0.86,
        reason: 'en_main_weapon',
      };
    }
  }

  // 3. Main Warframe / Playstyle switch (exclusive topic: main_frame)
  const zhMainFrame = clean.match(
    /^(?:我)?(?:刚回坑|回坑后?|回归后?|刚入坑)?[，,\s]*(?:现在|目前|最近|平时)?(?:改玩|换成玩|转玩|主玩|主要玩|常用战甲是?|本命战甲是?|最常玩)(?:的是|是)?\s*(.{2,48})$/,
  );
  if (zhMainFrame) {
    const frame = cleanExtractedEntity(zhMainFrame[1]);
    if (frame.length >= 2) {
      return {
        category: 'playstyle',
        content: en ? `Mains ${frame}` : `主玩 ${frame}`,
        topicKey: 'main_frame',
        importance: 4,
        confidence: 0.88,
        reason: 'zh_main_frame',
      };
    }
  }

  const enMainFrame = clean.match(
    /^(?:i\s+(?:just\s+(?:came|got)\s+back\s+and\s+|recently\s+|now\s+)?(?:switched\s+to\s+maining|switched\s+to|now\s+main|main|mostly\s+play)|my\s+(?:current\s+)?main\s+(?:warframe|frame)\s+is)\s+(.{2,48})$/i,
  );
  if (enMainFrame) {
    const frame = cleanExtractedEntity(enMainFrame[1]);
    if (frame.length >= 2) {
      return {
        category: 'playstyle',
        content: en ? `Mains ${frame}` : `主玩 ${frame}`,
        topicKey: 'main_frame',
        importance: 4,
        confidence: 0.88,
        reason: 'en_main_frame',
      };
    }
  }

  // 4. Explicit "Remember that..."
  const zhRemember = clean.match(/^(?:请)?(?:记住|帮我记一下|帮我记住|记下来)[：:，,\s]*(.{3,120})$/);
  if (zhRemember) {
    const fact = cleanExtractedEntity(zhRemember[1]);
    if (fact.length >= 3 && !containsSensitiveSecret(fact)) {
      const cat = inferCategoryFromText(fact);
      return {
        category: cat,
        content: fact,
        topicKey: inferTopicKeyFromContent(fact, cat),
        importance: 4,
        confidence: 0.9,
        reason: 'zh_explicit_remember',
      };
    }
  }

  const enRemember = clean.match(/^(?:please\s+)?remember\s+(?:that\s+)?(.{3,120})$/i);
  if (enRemember) {
    const fact = cleanExtractedEntity(enRemember[1]);
    if (fact.length >= 3 && !containsSensitiveSecret(fact)) {
      const cat = inferCategoryFromText(fact);
      return {
        category: cat,
        content: fact,
        topicKey: inferTopicKeyFromContent(fact, cat),
        importance: 4,
        confidence: 0.9,
        reason: 'en_explicit_remember',
      };
    }
  }

  // 5. Reply style preference (exclusive topic: reply_style)
  if (
    /(?:以后|平时|请)?(?:回复|回答|说话)(?:尽量|请|都)?(?:简洁|简短|直接|详细|列数字|用表格|少说废话|不要废话)/.test(
      clean,
    )
  ) {
    return {
      category: 'preference',
      content: clean,
      topicKey: 'reply_style',
      importance: 4,
      confidence: 0.85,
      reason: 'zh_reply_style',
    };
  }
  if (
    /\b(?:prefer|keep|always\s+give)\b.*\b(?:concise|brief|short|detailed|bullet(?:ed)?|direct)\b.*\b(?:replies|answers|responses)\b/i.test(
      clean,
    ) ||
    /\b(?:replies|answers|responses)\b.*\b(?:concise|brief|short|detailed|bullet(?:ed)?)\b/i.test(
      clean,
    )
  ) {
    return {
      category: 'preference',
      content: clean,
      topicKey: 'reply_style',
      importance: 4,
      confidence: 0.85,
      reason: 'en_reply_style',
    };
  }

  // 6. Trading / Pricing rule
  if (
    /(?:低于|少于|不满)\s*\d+\s*[pP白金].*(?:不卖|不出|不挂|分解|换杜卡)/.test(clean) ||
    /\b(?:i\s+)?(?:never|don'?t|do\s+not)\s+sell\s+(?:anything\s+)?(?:under|below)\s+\d+\s*p\b/i.test(
      clean,
    )
  ) {
    return {
      category: 'preference',
      content: clean,
      topicKey: 'trade_price_floor',
      importance: 4,
      confidence: 0.86,
      reason: 'trade_price_floor_rule',
    };
  }
  if (
    /^(?:我)?(?:从不|一般不|不习惯|习惯|通常|只)(?:买|卖|交易|挂单|出货|收).{3,80}$/.test(clean) ||
    /^i\s+(?:never|always|usually|only|prefer\s+to)\s+(?:buy|sell|trade|list|flip)\s+.{3,80}$/i.test(
      clean,
    )
  ) {
    return {
      category: 'preference',
      content: clean,
      importance: 4,
      confidence: 0.8,
      reason: 'trade_habit',
    };
  }

  // 7. Explicit Goals / Farm Targets
  const zhGoal = clean.match(
    /^(?:我的?)?(?:当前|目前|最近|接下来的?|短期|长期)?(?:目标是?|想刷|准备刷|正在刷|打算凑齐|正在攒|计划刷)\s*(.{2,80})$/,
  );
  if (zhGoal) {
    const goalText = cleanExtractedEntity(zhGoal[1]);
    if (goalText.length >= 2) {
      return {
        category: 'goal',
        content: en ? `Goal: ${goalText}` : `目标：${goalText}`,
        importance: 4,
        confidence: 0.82,
        reason: 'zh_goal',
      };
    }
  }

  const enGoal = clean.match(
    /^(?:my\s+(?:current\s+|next\s+|main\s+)?goal\s+is(?:\s+to)?|i(?:'m|\s+am)\s+(?:currently\s+)?(?:farming|grinding|saving\s+up|working\s+towards?)\s+(?:for\s+)?)\s*(.{2,80})$/i,
  );
  if (enGoal) {
    const goalText = cleanExtractedEntity(enGoal[1]);
    if (goalText.length >= 2) {
      return {
        category: 'goal',
        content: en ? `Goal: ${goalText}` : `目标：${goalText}`,
        importance: 4,
        confidence: 0.82,
        reason: 'en_goal',
      };
    }
  }

  // 8. General Preferences & Habits (with Warframe/weapon/over-X contradiction support)
  const zhPref = clean.match(
    /^(?:我)?(?:平时|一般|比较)?(?:习惯|偏好|更喜欢|最喜欢|只喜欢|喜欢用|讨厌|不喜欢|倾向于|只打)\s*(.{2,80})$/,
  );
  if (zhPref) {
    const prefText = cleanExtractedEntity(zhPref[1]);
    if (prefText.length >= 2) {
      const cat = inferCategoryFromText(clean);
      const topicKey = inferTopicKeyFromContent(clean, cat);
      const overMatch = prefText.match(/^(.+?)\s*(?:而不是|胜过|而非)\s*(.+)$/);
      return {
        category: cat === 'fact' ? 'preference' : cat,
        content: clean,
        ...(topicKey ? { topicKey } : {}),
        ...(overMatch?.[2] ? { replacesEntity: cleanExtractedEntity(overMatch[2]) } : {}),
        importance: 3,
        confidence: 0.78,
        reason: 'zh_preference',
      };
    }
  }

  const enPref = clean.match(
    /^i\s+(?:always\s+|usually\s+|generally\s+|now\s+)?(?:prefer|like\s+to|usually|tend\s+to|hate|dislike|avoid)\s+(.{2,80})$/i,
  );
  if (enPref) {
    const prefText = cleanExtractedEntity(enPref[1]);
    if (prefText.length >= 2) {
      const cat = inferCategoryFromText(clean);
      const topicKey = inferTopicKeyFromContent(clean, cat);
      const overMatch = prefText.match(/^(.+?)\s+(?:over|instead\s+of|rather\s+than)\s+(.+)$/i);
      return {
        category: cat === 'fact' ? 'preference' : cat,
        content: clean,
        ...(topicKey ? { topicKey } : {}),
        ...(overMatch?.[2] ? { replacesEntity: cleanExtractedEntity(overMatch[2]) } : {}),
        importance: 3,
        confidence: 0.78,
        reason: 'en_preference',
      };
    }
  }

  // 9. Platform facts
  const platformMatch = clean.match(
    /^(?:我(?:平时)?在|i\s+play\s+on)\s*(pc|ps5|ps4|playstation|xbox|switch|ios)\b/i,
  );
  if (platformMatch) {
    const plat = platformMatch[1].toUpperCase();
    return {
      category: 'fact',
      content: en ? `Plays on ${plat}` : `游戏平台：${plat}`,
      topicKey: 'platform',
      importance: 3,
      confidence: 0.85,
      reason: 'platform_fact',
    };
  }

  // 10. Companion life context (study, work, sleep, mood, pets, returning status)
  if (
    clean.length <= 80 &&
    /(?:期末考?|期中考?|挂科|考研|论文|毕设|学业压力|加班|赶工|出差|工作压力|失眠|通宵|熬夜|心情很差|压力好大|养了?(?:一只|只|条)?(?:猫|狗|小猫|小狗|宠物)|刚回坑|刚入坑)/.test(
      clean,
    )
  ) {
    return {
      category: 'fact',
      content: clean,
      importance: 3,
      confidence: 0.78,
      reason: 'zh_companion_life_context',
    };
  }
  if (
    clean.length <= 100 &&
    /^(?:i(?:'m|\s+am|\s+have|\s+just)?|lately\s+i|my\s+(?:cat|dog|exams?|finals?|work|job))\b/i.test(
      clean,
    ) &&
    /\b(?:exams?|finals?|midterms?|failed|flunked|thesis|overtime|deadlines?|burnout|insomnia|stressed|adopted\s+a\s+(?:cat|dog|kitten|puppy)|came\s+back\s+to\s+warframe|returning\s+player)\b/i.test(
      clean,
    )
  ) {
    return {
      category: 'fact',
      content: clean,
      importance: 3,
      confidence: 0.78,
      reason: 'en_companion_life_context',
    };
  }

  return null;
}

export function extractTurnMemoryCandidates(
  userText: string,
  assistantText: string,
  lang: WikiLanguage,
): TurnMemoryCandidate[] {
  if (!userText || typeof userText !== 'string') return [];
  void assistantText;
  const clauses = splitClausesPreservingDelimiters(userText);
  const out: TurnMemoryCandidate[] = [];
  const seenKeys = new Set<string>();

  const pushCandidate = (candidate: TurnMemoryCandidate | null) => {
    if (!candidate || out.length >= 4) return;
    const dedupKey = candidate.topicKey
      ? `topic:${candidate.topicKey}`
      : candidate.negation && candidate.negationTarget
        ? `neg:${normalizedKeyText(candidate.negationTarget)}`
        : `txt:${normalizedKeyText(candidate.content)}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);
    out.push(candidate);
  };

  for (const clause of clauses) {
    if (out.length >= 4) break;
    const whole = extractCandidateFromClause(clause, lang);
    if (whole) {
      pushCandidate(whole);
      continue;
    }
    if (/[，,]/.test(clause) && !isInterrogativeClause(clause)) {
      const subParts = clause
        .split(/[，,]+/)
        .map(p => p.trim())
        .filter(p => p.length >= 3);
      for (const part of subParts) {
        if (out.length >= 4) break;
        pushCandidate(extractCandidateFromClause(part, lang));
      }
    }
  }
  return out;
}

function isCategoryCompatibleForNegation(
  entry: OrdisMemoryEntry,
  negationKind: TurnMemoryCandidate['negationKind'],
): boolean {
  if (!negationKind || negationKind === 'general' || negationKind === 'remind') {
    return true;
  }
  if (negationKind === 'farm') {
    if (entry.category === 'goal' || entry.category === 'fact' || entry.category === 'milestone') {
      return true;
    }
    // Only match a playstyle entry for a farming negation if the entry actually describes farming/hunting
    return /(?:刷|打|狩猎|farm|grind|hunt|eidolon|arbitration|relic)/i.test(entry.content);
  }
  if (negationKind === 'play') {
    return (
      entry.category === 'playstyle' ||
      entry.category === 'preference' ||
      entry.category === 'goal'
    );
  }
  return true;
}

function findNegationTargetMatch(
  entries: readonly OrdisMemoryEntry[],
  candidate: TurnMemoryCandidate,
): OrdisMemoryEntry | null {
  const targetText = candidate.negationTarget || candidate.content;
  const targetEntityTokens = specificEntityTokens(targetText);
  // Refuse to delete based solely on generic modifiers like "Prime" or "Mod"
  if (targetEntityTokens.length === 0) return null;

  let best: { entry: OrdisMemoryEntry; score: number } | null = null;
  for (const entry of entries) {
    if (!isCategoryCompatibleForNegation(entry, candidate.negationKind)) continue;
    // Skip matching an already-stored "Do not remind" / "不再提醒" rule against itself
    if (
      candidate.persistNegationRule &&
      (/^(?:do\s+not\s+remind|不再提醒)/i.test(entry.content.trim()))
    ) {
      continue;
    }

    const entryTokens = new Set(specificEntityTokens(entry.content));
    const entryLower = entry.content.toLowerCase();
    let matchedSpecific = 0;

    for (const tok of targetEntityTokens) {
      const isAscii = /^[a-z0-9_-]+$/.test(tok);
      if (isAscii) {
        if (entryTokens.has(tok) || new RegExp(`\\b${tok}s?\\b`, 'i').test(entryLower)) {
          matchedSpecific += 1;
        }
      } else if (entryLower.includes(tok)) {
        matchedSpecific += 1;
      }
    }

    if (matchedSpecific === 0) continue;

    const coverage = matchedSpecific / targetEntityTokens.length;
    const sim = tokenJaccardSimilarity(targetText, entry.content);
    const score = coverage * 0.85 + sim * 0.4;

    if (coverage >= 0.5 && score >= 0.5 && (!best || score > best.score)) {
      best = { entry, score };
    }
  }
  return best ? best.entry : null;
}

function findExistingReminderRule(
  entries: readonly OrdisMemoryEntry[],
  targetText: string,
): OrdisMemoryEntry | null {
  const targetTokens = specificEntityTokens(targetText);
  if (targetTokens.length === 0) return null;
  for (const entry of entries) {
    if (!/^(?:do\s+not\s+remind|不再提醒)/i.test(entry.content.trim())) continue;
    const entryLower = entry.content.toLowerCase();
    if (targetTokens.every(tok => entryLower.includes(tok))) {
      return entry;
    }
  }
  return null;
}

export function consolidateMemoryCandidates(
  existingEntries: readonly OrdisMemoryEntry[],
  candidates: readonly TurnMemoryCandidate[],
  nowMs = Date.now(),
): MemoryConsolidationOp[] {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  // Working copy of active (non-expired) memories so multiple candidates stay consistent.
  const working: OrdisMemoryEntry[] = existingEntries
    .filter(e => !isMemoryEntryExpired(e, nowMs))
    .map(e => ({
      ...e,
      topicKey: e.topicKey ?? inferTopicKeyFromContent(e.content, e.category),
    }));
  const ops: (MemoryConsolidationOp | null)[] = [];
  const pendingAddIndex = new Map<string, number>();
  const emitOp = (next: MemoryConsolidationOp): number => {
    if (next.action !== 'NOOP' && next.targetId !== undefined) {
      const addIdx = pendingAddIndex.get(next.targetId);
      if (addIdx !== undefined) {
        const queued = ops[addIdx];
        if (queued) {
          if (next.action === 'DELETE') {
            ops[addIdx] = null;
            pendingAddIndex.delete(next.targetId);
            return -1;
          }
          if (next.action === 'UPDATE') {
            ops[addIdx] = {
              action: 'ADD',
              category: next.category,
              content: next.content,
              ...(next.topicKey ?? queued.topicKey
                ? { topicKey: next.topicKey ?? queued.topicKey }
                : {}),
              importance: next.importance ?? queued.importance,
              confidence: next.confidence ?? queued.confidence,
              ...(next.memoryType ?? queued.memoryType
                ? { memoryType: next.memoryType ?? queued.memoryType }
                : {}),
              reason: queued.reason,
            };
            return addIdx;
          }
        }
      }
    }
    ops.push(next);
    return ops.length - 1;
  };

  for (const rawCandidate of candidates) {
    const content = normalizeMemoryContent(rawCandidate.content);
    const category = normalizeMemoryCategory(rawCandidate.category);
    const topicKey =
      normalizeMemoryTopicKey(rawCandidate.topicKey) ??
      inferTopicKeyFromContent(content, category);
    const importance = normalizeMemoryImportance(rawCandidate.importance);
    const confidence = normalizeMemoryConfidence(rawCandidate.confidence, 0.72);
    const memoryType = rawCandidate.memoryType
      ? normalizeMemoryType(rawCandidate.memoryType)
      : undefined;

    if (!content || content.length < 3) {
      ops.push({
        action: 'NOOP',
        category,
        content,
        reason: 'too_short',
      });
      continue;
    }

    if (containsSensitiveSecret(content)) {
      ops.push({
        action: 'NOOP',
        category,
        content: '',
        reason: 'rejected_secret',
      });
      continue;
    }

    // 1. Handle negation -> DELETE matching unpinned/non-manual memory (+ optional durable suppression rule)
    if (rawCandidate.negation) {
      const match = findNegationTargetMatch(working, rawCandidate);
      if (match) {
        if (isProtectedFromAutoConsolidation(match)) {
          ops.push({
            action: 'NOOP',
            targetId: match.id,
            category: match.category,
            content: match.content,
            ...(match.topicKey ? { topicKey: match.topicKey } : {}),
            reason: match.pinned ? 'pinned_protected' : 'manual_protected',
          });
          continue;
        }
        emitOp({
          action: 'DELETE',
          targetId: match.id,
          category: match.category,
          content: match.content,
          ...(match.topicKey ? { topicKey: match.topicKey } : {}),
          reason: 'negated_by_user',
        });
        const idx = working.findIndex(e => e.id === match.id);
        if (idx >= 0) working.splice(idx, 1);

        if (rawCandidate.persistNegationRule && rawCandidate.negationTarget) {
          const existingRule = findExistingReminderRule(working, rawCandidate.negationTarget);
          if (!existingRule) {
            const addIdx = emitOp({
              action: 'ADD',
              category: 'preference',
              content,
              importance,
              confidence,
              reason: 'durable_negation_rule',
            });
            const negId = createMemoryEntryId(nowMs, `neg${ops.length}`);
            pendingAddIndex.set(negId, addIdx);
            working.push({
              id: negId,
              category: 'preference',
              content,
              importance,
              pinned: false,
              source: 'auto_extracted',
              confidence,
              seenCount: 1,
              createdAtMs: nowMs,
              updatedAtMs: nowMs,
              lastUsedAtMs: nowMs,
            });
          }
        }
        continue;
      }

      // No prior memory matched: for explicit "stop reminding me about X", ADD the durable suppression rule
      if (rawCandidate.persistNegationRule && rawCandidate.negationTarget) {
        const existingRule = findExistingReminderRule(working, rawCandidate.negationTarget);
        if (existingRule) {
          ops.push({
            action: 'NOOP',
            targetId: existingRule.id,
            category: existingRule.category,
            content: existingRule.content,
            reason: 'already_identical',
          });
        } else {
          const addIdx = emitOp({
            action: 'ADD',
            category: 'preference',
            content,
            importance,
            confidence,
            reason: 'durable_negation_rule',
          });
          const negId = createMemoryEntryId(nowMs, `neg${ops.length}`);
          pendingAddIndex.set(negId, addIdx);
          working.push({
            id: negId,
            category: 'preference',
            content,
            importance,
            pinned: false,
            source: 'auto_extracted',
            confidence,
            seenCount: 1,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
            lastUsedAtMs: nowMs,
          });
        }
        continue;
      }

      ops.push({
        action: 'NOOP',
        category,
        content,
        reason: 'no_matching_memory_to_delete',
      });
      continue;
    }

    // 2. Exclusive topicKey match (e.g. main_frame / pref:warframe: Mesa -> Gauss replaces instead of duplicating)
    if (topicKey && isExclusiveTopicKey(topicKey)) {
      const sameTopic = working.find(e => e.topicKey === topicKey);
      if (sameTopic) {
        if (isProtectedFromAutoConsolidation(sameTopic)) {
          ops.push({
            action: 'NOOP',
            targetId: sameTopic.id,
            category: sameTopic.category,
            content: sameTopic.content,
            topicKey,
            reason: sameTopic.pinned ? 'pinned_protected' : 'manual_protected',
          });
          continue;
        }

        const sameText = normalizedKeyText(sameTopic.content) === normalizedKeyText(content);
        const prevConfidence = normalizeMemoryConfidence(sameTopic.confidence, 0.7);
        const recentlyUpdated = Math.abs(nowMs - sameTopic.updatedAtMs) < 60_000;

        if (sameText && (prevConfidence >= 0.92 || recentlyUpdated)) {
          ops.push({
            action: 'NOOP',
            targetId: sameTopic.id,
            category: sameTopic.category,
            content: sameTopic.content,
            topicKey,
            confidence: prevConfidence,
            reason: 'already_identical',
          });
          continue;
        }

        const nextConfidence = sameText
          ? normalizeMemoryConfidence(Math.min(0.98, Math.max(prevConfidence, confidence) + 0.08))
          : normalizeMemoryConfidence(Math.max(confidence, 0.82));
        const nextImportance = Math.max(sameTopic.importance, importance);

        emitOp({
          action: 'UPDATE',
          targetId: sameTopic.id,
          category,
          content,
          topicKey,
          importance: nextImportance,
          confidence: nextConfidence,
          ...(memoryType ? { memoryType } : {}),
          ...(!sameText ? { supersedeTargetId: sameTopic.id } : {}),
          reason: sameText ? 'reinforced_existing' : 'exclusive_topic_replacement',
        });

        sameTopic.category = category;
        sameTopic.content = content;
        sameTopic.importance = nextImportance;
        sameTopic.confidence = nextConfidence;
        sameTopic.seenCount = normalizeMemorySeenCount((sameTopic.seenCount ?? 1) + 1);
        sameTopic.updatedAtMs = nowMs;
        continue;
      }
    }

    // 2b. Explicit "prefer X over Y" replacement targeting an existing unpinned auto entry mentioning Y
    if (rawCandidate.replacesEntity) {
      const replacedTokens = specificEntityTokens(rawCandidate.replacesEntity);
      if (replacedTokens.length > 0) {
        const replacedEntry = working.find(entry => {
          if (entry.category !== 'preference' && entry.category !== 'playstyle') return false;
          const lower = entry.content.toLowerCase();
          return replacedTokens.every(tok => lower.includes(tok));
        });
        if (replacedEntry) {
          if (isProtectedFromAutoConsolidation(replacedEntry)) {
            ops.push({
              action: 'NOOP',
              targetId: replacedEntry.id,
              category: replacedEntry.category,
              content: replacedEntry.content,
              reason: replacedEntry.pinned ? 'pinned_protected' : 'manual_protected',
            });
            continue;
          }
          const nextConfidence = normalizeMemoryConfidence(Math.max(confidence, 0.82));
          emitOp({
            action: 'UPDATE',
            targetId: replacedEntry.id,
            category,
            content,
            ...(topicKey ? { topicKey } : {}),
            importance: Math.max(replacedEntry.importance, importance),
            confidence: nextConfidence,
            reason: 'preference_replacement',
          });
          replacedEntry.content = content;
          replacedEntry.confidence = nextConfidence;
          replacedEntry.seenCount = normalizeMemorySeenCount((replacedEntry.seenCount ?? 1) + 1);
          replacedEntry.updatedAtMs = nowMs;
          continue;
        }
      }
    }

    // 3. Exact or high-similarity match on same topicKey or overlapping content
    let bestOverlap: { entry: OrdisMemoryEntry; score: number; exact: boolean } | null = null;
    const candidateNorm = normalizedKeyText(content);
    for (const entry of working) {
      const entryNorm = normalizedKeyText(entry.content);
      const exact = entryNorm === candidateNorm;
      if (!exact && topicKey && entry.topicKey && topicKey !== entry.topicKey) {
        continue;
      }
      const sameTopic = Boolean(topicKey && entry.topicKey && topicKey === entry.topicKey);
      const jaccard = exact ? 1 : tokenJaccardSimilarity(content, entry.content);
      const contains =
        !exact &&
        candidateNorm.length >= 4 &&
        entryNorm.length >= 4 &&
        (entryNorm.includes(candidateNorm) || candidateNorm.includes(entryNorm));
      const score = exact
        ? 1.0
        : Math.max(jaccard, contains ? 0.72 : 0) + (sameTopic ? 0.2 : 0);

      if (score >= 0.55 && (!bestOverlap || score > bestOverlap.score)) {
        bestOverlap = { entry, score, exact };
      }
    }

    if (bestOverlap) {
      const target = bestOverlap.entry;
      if (isProtectedFromAutoConsolidation(target)) {
        ops.push({
          action: 'NOOP',
          targetId: target.id,
          category: target.category,
          content: target.content,
          ...(target.topicKey ? { topicKey: target.topicKey } : {}),
          reason: target.pinned ? 'pinned_protected' : 'manual_protected',
        });
        continue;
      }

      const prevConfidence = normalizeMemoryConfidence(target.confidence, 0.7);
      const recentlyUpdated = Math.abs(nowMs - target.updatedAtMs) < 60_000;

      if (bestOverlap.exact && (prevConfidence >= 0.92 || recentlyUpdated)) {
        ops.push({
          action: 'NOOP',
          targetId: target.id,
          category: target.category,
          content: target.content,
          ...(target.topicKey ? { topicKey: target.topicKey } : {}),
          confidence: prevConfidence,
          reason: 'already_identical',
        });
        continue;
      }

      const mergedContent =
        content.length >= target.content.length ? content : target.content;
      const nextConfidence = normalizeMemoryConfidence(
        Math.min(0.98, Math.max(prevConfidence, confidence) + 0.08),
      );
      const nextImportance = Math.max(target.importance, importance);
      const nextTopicKey = topicKey ?? target.topicKey;

      emitOp({
        action: 'UPDATE',
        targetId: target.id,
        category: target.category,
        content: mergedContent,
        ...(nextTopicKey ? { topicKey: nextTopicKey } : {}),
        importance: nextImportance,
        confidence: nextConfidence,
        reason: bestOverlap.exact ? 'reinforced_existing' : 'merged_similar_memory',
      });

      target.content = mergedContent;
      target.importance = nextImportance;
      target.confidence = nextConfidence;
      target.seenCount = normalizeMemorySeenCount((target.seenCount ?? 1) + 1);
      target.updatedAtMs = nowMs;
      continue;
    }

    // 4. Low-confidence candidate -> NOOP
    if (confidence < 0.45) {
      ops.push({
        action: 'NOOP',
        category,
        content,
        ...(topicKey ? { topicKey } : {}),
        confidence,
        reason: 'low_confidence',
      });
      continue;
    }

    // 5. Novel durable candidate -> ADD
    const addIdx = emitOp({
      action: 'ADD',
      category,
      content,
      ...(topicKey ? { topicKey } : {}),
      importance,
      confidence,
      ...(memoryType ? { memoryType } : {}),
      reason: rawCandidate.reason ?? 'novel_durable_fact',
    });

    const tmpId = createMemoryEntryId(nowMs, `tmp${ops.length}`);
    pendingAddIndex.set(tmpId, addIdx);
    working.push({
      id: tmpId,
      category,
      content,
      importance,
      pinned: false,
      source: 'auto_extracted',
      ...(topicKey ? { topicKey } : {}),
      ...(memoryType ? { memoryType } : {}),
      confidence,
      seenCount: 1,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      lastUsedAtMs: nowMs,
    });
  }

  return ops.filter((op): op is MemoryConsolidationOp => op !== null);
}

/**
 * Guards external/LLM consolidation ops against bypassing exclusive topicKey conflict
 * resolution, secret filtering, dedup, or pinned/manual protection.
 */
export function guardExternalConsolidationOps(
  existingEntries: readonly OrdisMemoryEntry[],
  rawOps: readonly MemoryConsolidationOp[],
  nowMs = Date.now(),
): MemoryConsolidationOp[] {
  if (!Array.isArray(rawOps) || rawOps.length === 0) return [];

  const working: OrdisMemoryEntry[] = existingEntries
    .filter(e => !isMemoryEntryExpired(e, nowMs))
    .map(e => ({
      ...e,
      topicKey: e.topicKey ?? inferTopicKeyFromContent(e.content, e.category),
    }));
  const guarded: (MemoryConsolidationOp | null)[] = [];
  // Temp id of a queued ADD -> its index in guarded
  const pendingAddIndex = new Map<string, number>();
  const emit = (next: MemoryConsolidationOp): void => {
    const addIdx = next.targetId !== undefined ? pendingAddIndex.get(next.targetId) : undefined;
    if (addIdx === undefined) {
      guarded.push(next);
      return;
    }
    const queued = guarded[addIdx];
    if (!queued) return;
    if (next.action === 'DELETE') {
      guarded[addIdx] = null;
      pendingAddIndex.delete(next.targetId!);
      return;
    }
    guarded[addIdx] = {
      action: 'ADD',
      category: next.category,
      content: next.content,
      ...(next.topicKey ?? queued.topicKey ? { topicKey: next.topicKey ?? queued.topicKey } : {}),
      importance: next.importance ?? queued.importance,
      confidence: next.confidence ?? queued.confidence,
      ...(next.memoryType ?? queued.memoryType
        ? { memoryType: next.memoryType ?? queued.memoryType }
        : {}),
      reason: queued.reason,
    };
  };

  for (const op of rawOps) {
    if (!op || op.action === 'NOOP') continue;

    if (op.action === 'DELETE') {
      if (!op.targetId) continue;
      const idx = working.findIndex(e => e.id === op.targetId);
      if (idx < 0) continue;
      const target = working[idx];
      if (isProtectedFromAutoConsolidation(target)) continue;
      emit({
        action: 'DELETE',
        targetId: target.id,
        category: target.category,
        content: target.content,
        ...(target.topicKey ? { topicKey: target.topicKey } : {}),
        reason: op.reason ?? 'guarded_delete',
      });
      working.splice(idx, 1);
      continue;
    }

    const content = normalizeMemoryContent(op.content);
    if (!content || content.length < 3 || containsSensitiveSecret(content)) continue;
    const category = normalizeMemoryCategory(op.category);
    const topicKey =
      normalizeMemoryTopicKey(op.topicKey) ?? inferTopicKeyFromContent(content, category);
    const importance = normalizeMemoryImportance(op.importance);
    const confidence = normalizeMemoryConfidence(op.confidence, 0.78);
    const memoryType = op.memoryType ? normalizeMemoryType(op.memoryType) : undefined;

    if (op.action === 'UPDATE') {
      const target = op.targetId ? working.find(e => e.id === op.targetId) : undefined;
      if (!target || isProtectedFromAutoConsolidation(target)) continue;

      // Enforce exclusive topicKey conflict if the UPDATE switches into another exclusive entry
      if (topicKey && isExclusiveTopicKey(topicKey)) {
        const conflict = working.find(e => e.topicKey === topicKey && e.id !== target.id);
        if (conflict) {
          if (isProtectedFromAutoConsolidation(conflict)) continue;
          const sameText = normalizedKeyText(conflict.content) === normalizedKeyText(content);
          if (sameText) continue;
          emit({
            action: 'UPDATE',
            targetId: conflict.id,
            category,
            content,
            topicKey,
            importance: Math.max(conflict.importance, importance),
            confidence: Math.max(normalizeMemoryConfidence(conflict.confidence, 0.7), confidence),
            ...(memoryType ? { memoryType } : {}),
            supersedeTargetId: conflict.id,
            reason: 'exclusive_topic_supersede',
          });
          conflict.category = category;
          conflict.content = content;
          conflict.updatedAtMs = nowMs;
          continue;
        }
      }

      const sameText = normalizedKeyText(target.content) === normalizedKeyText(content);
      const effectiveTopic = topicKey ?? target.topicKey;
      const shouldSupersede = Boolean(
        !sameText && effectiveTopic && isExclusiveTopicKey(effectiveTopic),
      );
      emit({
        action: 'UPDATE',
        targetId: target.id,
        category,
        content,
        ...(effectiveTopic ? { topicKey: effectiveTopic } : {}),
        importance: Math.max(target.importance, importance),
        confidence,
        ...(memoryType ? { memoryType } : {}),
        ...(shouldSupersede ? { supersedeTargetId: target.id } : {}),
        reason: shouldSupersede
          ? 'exclusive_topic_supersede'
          : op.reason ?? (sameText ? 'reinforced_existing' : 'guarded_update'),
      });
      target.category = category;
      target.content = content;
      target.topicKey = effectiveTopic;
      target.importance = Math.max(target.importance, importance);
      target.confidence = confidence;
      target.seenCount = normalizeMemorySeenCount((target.seenCount ?? 1) + 1);
      target.updatedAtMs = nowMs;
      continue;
    }

    if (op.action === 'ADD') {
      // 1. Exclusive topicKey check: never duplicate exclusive topics; supersede or block protected
      if (topicKey && isExclusiveTopicKey(topicKey)) {
        const sameTopic = working.find(e => e.topicKey === topicKey);
        if (sameTopic) {
          if (isProtectedFromAutoConsolidation(sameTopic)) continue;
          const sameText = normalizedKeyText(sameTopic.content) === normalizedKeyText(content);
          if (sameText) continue;
          const nextImp = Math.max(sameTopic.importance, importance);
          const nextConf = normalizeMemoryConfidence(Math.max(confidence, 0.8));
          emit({
            action: 'UPDATE',
            targetId: sameTopic.id,
            category,
            content,
            topicKey,
            importance: nextImp,
            confidence: nextConf,
            ...(memoryType ? { memoryType } : {}),
            supersedeTargetId: sameTopic.id,
            reason: 'exclusive_topic_supersede',
          });
          sameTopic.category = category;
          sameTopic.content = content;
          sameTopic.importance = nextImp;
          sameTopic.confidence = nextConf;
          sameTopic.seenCount = normalizeMemorySeenCount((sameTopic.seenCount ?? 1) + 1);
          sameTopic.updatedAtMs = nowMs;
          continue;
        }
      }

      // 2. Dedup against existing active memories and earlier guarded ops
      const candNorm = normalizedKeyText(content);
      let duplicate: OrdisMemoryEntry | null = null;
      let bestScore = 0;
      for (const entry of working) {
        const entryNorm = normalizedKeyText(entry.content);
        if (entryNorm === candNorm) {
          duplicate = entry;
          bestScore = 1;
          break;
        }
        if (topicKey && entry.topicKey && topicKey !== entry.topicKey) {
          continue;
        }
        const jaccard = tokenJaccardSimilarity(content, entry.content);
        const contains =
          candNorm.length >= 6 &&
          entryNorm.length >= 6 &&
          (entryNorm.includes(candNorm) || candNorm.includes(entryNorm));
        const sameTopic = Boolean(topicKey && entry.topicKey && topicKey === entry.topicKey);
        const score = Math.max(jaccard, contains ? 0.72 : 0) + (sameTopic ? 0.15 : 0);
        if (score >= 0.65 && score > bestScore) {
          bestScore = score;
          duplicate = entry;
        }
      }

      if (duplicate) {
        if (isProtectedFromAutoConsolidation(duplicate)) continue;
        if (bestScore >= 0.99 || normalizedKeyText(duplicate.content) === candNorm) continue;
        const merged = content.length > duplicate.content.length ? content : duplicate.content;
        const nextConf = normalizeMemoryConfidence(
          Math.min(0.98, Math.max(normalizeMemoryConfidence(duplicate.confidence, 0.7), confidence) + 0.05),
        );
        emit({
          action: 'UPDATE',
          targetId: duplicate.id,
          category: duplicate.category,
          content: merged,
          ...(topicKey ?? duplicate.topicKey ? { topicKey: topicKey ?? duplicate.topicKey } : {}),
          importance: Math.max(duplicate.importance, importance),
          confidence: nextConf,
          ...(memoryType ?? duplicate.memoryType ? { memoryType: memoryType ?? duplicate.memoryType } : {}),
          reason: 'guarded_dedup_merge',
        });
        duplicate.content = merged;
        duplicate.confidence = nextConf;
        duplicate.updatedAtMs = nowMs;
        continue;
      }

      guarded.push({
        action: 'ADD',
        category,
        content,
        ...(topicKey ? { topicKey } : {}),
        importance,
        confidence,
        ...(memoryType ? { memoryType } : {}),
        reason: op.reason ?? 'guarded_add',
      });
      const tempId = createMemoryEntryId(nowMs, `grd${guarded.length}`);
      pendingAddIndex.set(tempId, guarded.length - 1);
      working.push({
        id: tempId,
        category,
        content,
        importance,
        pinned: false,
        source: 'auto_extracted',
        ...(topicKey ? { topicKey } : {}),
        ...(memoryType ? { memoryType } : {}),
        confidence,
        seenCount: 1,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
        lastUsedAtMs: nowMs,
      });
    }
  }

  return guarded.filter((op): op is MemoryConsolidationOp => op !== null);
}

export function applyMemoryConsolidationOps(
  existingEntries: readonly OrdisMemoryEntry[],
  ops: readonly MemoryConsolidationOp[],
  nowMs = Date.now(),
  accountScope?: string,
  options?: { preserveTemporalHistory?: boolean },
): OrdisMemoryEntry[] {
  const next: OrdisMemoryEntry[] = existingEntries.map(e => ({ ...e }));
  const preserveTemporal = Boolean(options?.preserveTemporalHistory);

  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    if (op.action === 'NOOP') continue;
    if (op.action === 'DELETE') {
      if (!op.targetId) continue;
      const idx = next.findIndex(e => e.id === op.targetId);
      if (idx >= 0 && !isProtectedFromAutoConsolidation(next[idx])) {
        next.splice(idx, 1);
      }
      continue;
    }
    if (op.action === 'UPDATE') {
      if (!op.targetId) continue;
      const idx = next.findIndex(e => e.id === op.targetId);
      if (idx < 0) continue;
      const prev = next[idx];
      if (isProtectedFromAutoConsolidation(prev)) continue;
      const clean = normalizeMemoryContent(op.content);
      if (!clean || containsSensitiveSecret(clean)) continue;
      if (preserveTemporal && op.supersedeTargetId === prev.id) {
        const replacementId = createMemoryEntryId(nowMs, `sup${i}`);
        next[idx] = {
          ...prev,
          validUntilMs: nowMs,
          supersededBy: replacementId,
          updatedAtMs: nowMs,
        };
        const replacementGraph = extractMemoryEntitiesAndRelations(clean, op.category ?? prev.category);
        next.push({
          id: replacementId,
          ...(accountScope ?? prev.accountScope ? { accountScope: accountScope ?? prev.accountScope } : {}),
          category: normalizeMemoryCategory(op.category ?? prev.category),
          content: clean,
          importance: normalizeMemoryImportance(op.importance ?? prev.importance),
          pinned: false,
          source: prev.source,
          topicKey: normalizeMemoryTopicKey(op.topicKey) ?? prev.topicKey,
          memoryType: op.memoryType ? normalizeMemoryType(op.memoryType) : (prev.memoryType ?? 'semantic'),
          confidence: normalizeMemoryConfidence(
            op.confidence,
            Math.min(0.98, normalizeMemoryConfidence(prev.confidence, 0.7) + 0.08),
          ),
          seenCount: normalizeMemorySeenCount((prev.seenCount ?? 1) + 1),
          recallCount: 0,
          entities: replacementGraph.entities,
          relations: replacementGraph.relations,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
          lastUsedAtMs: nowMs,
        });
        continue;
      }
      const updatedGraph = extractMemoryEntitiesAndRelations(clean, op.category ?? prev.category);
      next[idx] = {
        ...prev,
        category: normalizeMemoryCategory(op.category ?? prev.category),
        content: clean,
        importance: normalizeMemoryImportance(op.importance ?? prev.importance),
        topicKey: normalizeMemoryTopicKey(op.topicKey) ?? prev.topicKey,
        ...(op.memoryType ? { memoryType: normalizeMemoryType(op.memoryType) } : {}),
        confidence: normalizeMemoryConfidence(
          op.confidence,
          Math.min(0.98, normalizeMemoryConfidence(prev.confidence, 0.7) + 0.08),
        ),
        seenCount: normalizeMemorySeenCount((prev.seenCount ?? 1) + 1),
        entities: updatedGraph.entities,
        relations: updatedGraph.relations,
        updatedAtMs: nowMs,
        lastUsedAtMs: nowMs,
      };
      continue;
    }
    if (op.action === 'ADD') {
      const clean = normalizeMemoryContent(op.content);
      if (!clean || containsSensitiveSecret(clean)) continue;
      const addedGraph = extractMemoryEntitiesAndRelations(clean, op.category);
      next.push({
        id: createMemoryEntryId(nowMs, `op${i}`),
        ...(accountScope ? { accountScope } : {}),
        category: normalizeMemoryCategory(op.category),
        content: clean,
        importance: normalizeMemoryImportance(op.importance),
        pinned: false,
        source: 'auto_extracted',
        ...(op.topicKey ? { topicKey: normalizeMemoryTopicKey(op.topicKey) } : {}),
        ...(op.memoryType ? { memoryType: normalizeMemoryType(op.memoryType) } : {}),
        confidence: normalizeMemoryConfidence(op.confidence, 0.75),
        seenCount: 1,
        entities: addedGraph.entities,
        relations: addedGraph.relations,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
        lastUsedAtMs: nowMs,
      });
    }
  }

  return next;
}

export function computeAutoMemoryRetentionScore(
  entry: OrdisMemoryEntry,
  nowMs = Date.now(),
): number {
  const refMs = Math.max(entry.lastUsedAtMs || 0, entry.updatedAtMs || 0);
  const ageDays = Math.max(0, (nowMs - refMs) / 86_400_000);
  const confidence = normalizeMemoryConfidence(entry.confidence, 0.65);
  const seenCount = normalizeMemorySeenCount(entry.seenCount, 1);
  return (
    entry.importance * 12 +
    confidence * 30 +
    Math.min(6, seenCount) * 6 -
    ageDays * 0.8
  );
}

export function pruneStaleAutoMemories(
  entries: readonly OrdisMemoryEntry[],
  maxEntries = 60,
  nowMs = Date.now(),
): { kept: OrdisMemoryEntry[]; prunedIds: string[] } {
  const safeMaxEntries =
    typeof maxEntries === 'number' && Number.isFinite(maxEntries) ? maxEntries : 60;
  const cap = Math.max(1, Math.floor(safeMaxEntries));
  if (!Array.isArray(entries) || entries.length <= cap) {
    return { kept: [...entries], prunedIds: [] };
  }

  const prunableEntries: OrdisMemoryEntry[] = [];
  for (const entry of entries) {
    if (
      !isProtectedFromAutoConsolidation(entry) &&
      !isCoreMemoryTopicKey(entry.topicKey) &&
      isAutoMemorySource(entry.source)
    ) {
      prunableEntries.push(entry);
    }
  }

  const excess = entries.length - cap;
  if (excess <= 0 || prunableEntries.length === 0) {
    return { kept: [...entries], prunedIds: [] };
  }

  const ranked = prunableEntries
    .map(entry => ({ entry, score: computeAutoMemoryRetentionScore(entry, nowMs) }))
    .sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (a.entry.lastUsedAtMs !== b.entry.lastUsedAtMs) {
        return a.entry.lastUsedAtMs - b.entry.lastUsedAtMs;
      }
      return a.entry.updatedAtMs - b.entry.updatedAtMs;
    });

  const pruneCount = Math.min(excess, ranked.length);
  const prunedSet = new Set(ranked.slice(0, pruneCount).map(r => r.entry.id));

  const kept = entries.filter(e => !prunedSet.has(e.id));
  const prunedIds = ranked.slice(0, pruneCount).map(r => r.entry.id);
  return { kept, prunedIds };
}

function stripThinkAndFences(rawText: string): string {
  let cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^[\s\S]*<\/think>/i, '')
    .trim();

  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }
  return cleaned;
}

function extractBalancedJsonSnippet(text: string): string | null {
  const startArr = text.indexOf('[');
  const startObj = text.indexOf('{');
  let start = -1;
  if (startArr >= 0 && startObj >= 0) start = Math.min(startArr, startObj);
  else start = Math.max(startArr, startObj);
  if (start < 0) return null;

  const endArr = text.lastIndexOf(']');
  const endObj = text.lastIndexOf('}');
  const end = text[start] === '[' ? endArr : endObj;
  if (end <= start) return null;
  return text.slice(start, end + 1);
}

export function buildLlmMemoryConsolidationPrompt(params: {
  existingEntries: readonly OrdisMemoryEntry[];
  userText: string;
  assistantText: string;
  lang: WikiLanguage;
}): { system: string; prompt: string } {
  const existingSummary = params.existingEntries
    .slice(0, 30)
    .map(
      e =>
        `- id=${e.id} [${e.category}${e.pinned ? ',pinned' : ''}${e.topicKey ? `,topic=${e.topicKey}` : ''}]: ${e.content}`,
    )
    .join('\n');
  const system =
    params.lang === 'en'
      ? 'Extract durable Operator preferences, goals, playstyle habits, real-life context (mood, exams/work schedule, pets, returning status), rapport milestones (use topicKey "core:persona" or "core:operator_bond" only when core companion rapport or Operator bond genuinely evolves), or explicit negations as a JSON array of MemoryConsolidationOp ({action:"ADD"|"UPDATE"|"DELETE"|"NOOP", targetId?, category, content, topicKey?, importance?, confidence?}). Never store secrets, passwords, API keys, emails, phone numbers, addresses, or one-off lookup questions. Never update or delete pinned memories. Return ONLY valid JSON.'
      : '从对话中提取持久的指挥官偏好、目标、玩法习惯、真实生活近况与情绪背景（学业考试、加班作息、宠物、回坑状态等）、核心陪伴默契变化（仅在关系或互动基调发生明确演进时使用 topicKey="core:persona" 或 "core:operator_bond"）或明确否定，仅返回合法 JSON 数组 MemoryConsolidationOp（{action:"ADD"|"UPDATE"|"DELETE"|"NOOP", targetId?, category, content, topicKey?, importance?, confidence?}）。严禁保存密码、密钥、邮箱、手机号、住址或临时查价问句，严禁修改/删除 pinned 记忆。';
  const prompt = [
    existingSummary ? `Existing memories:\n${existingSummary}` : 'Existing memories: (none)',
    `User turn:\n${params.userText.slice(0, 800)}`,
    `Assistant reply:\n${params.assistantText.slice(0, 600)}`,
    'Output JSON array (or [] if nothing durable should change):',
  ].join('\n\n');
  return { system, prompt };
}

export function parseLlmConsolidationJson(rawText: string): MemoryConsolidationOp[] {
  if (!rawText || typeof rawText !== 'string') return [];
  const stripped = stripThinkAndFences(rawText);
  const snippet = extractBalancedJsonSnippet(stripped) ?? stripped;
  if (!snippet) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(snippet);
  } catch {
    return [];
  }

  let rawList: unknown[] = [];
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.ops)) rawList = obj.ops;
    else if (Array.isArray(obj.operations)) rawList = obj.operations;
    else if (Array.isArray(obj.memories)) rawList = obj.memories;
  }

  const out: MemoryConsolidationOp[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawAction = typeof rec.action === 'string' ? rec.action.trim().toUpperCase() : '';
    if (
      rawAction !== 'ADD' &&
      rawAction !== 'UPDATE' &&
      rawAction !== 'DELETE' &&
      rawAction !== 'NOOP'
    ) {
      continue;
    }

    const action = rawAction as MemoryConsolidationAction;
    const targetId =
      typeof rec.targetId === 'string' && rec.targetId.trim()
        ? rec.targetId.trim().slice(0, 128)
        : typeof rec.id === 'string' && rec.id.trim()
          ? rec.id.trim().slice(0, 128)
          : undefined;
    const content = normalizeMemoryContent(typeof rec.content === 'string' ? rec.content : '');

    if ((action === 'UPDATE' || action === 'DELETE') && !targetId) continue;
    if ((action === 'ADD' || action === 'UPDATE') && (!content || containsSensitiveSecret(content))) {
      continue;
    }

    const category = normalizeMemoryCategory(rec.category);
    const topicKey = normalizeMemoryTopicKey(rec.topicKey);
    const importance =
      typeof rec.importance === 'number' ? normalizeMemoryImportance(rec.importance) : undefined;
    const confidence =
      typeof rec.confidence === 'number' ? normalizeMemoryConfidence(rec.confidence) : undefined;
    const memoryType =
      typeof rec.memoryType === 'string' ? normalizeMemoryType(rec.memoryType) : undefined;
    const reason =
      typeof rec.reason === 'string' && rec.reason.trim()
        ? rec.reason.trim().slice(0, 120)
        : undefined;

    out.push({
      action,
      ...(targetId ? { targetId } : {}),
      category,
      content,
      ...(topicKey ? { topicKey } : {}),
      ...(importance !== undefined ? { importance } : {}),
      ...(confidence !== undefined ? { confidence } : {}),
      ...(memoryType ? { memoryType } : {}),
      ...(reason ? { reason } : {}),
    });
  }

  return out;
}

export type ExtractedEntityKind =
  | 'equipment'
  | 'mod'
  | 'stat'
  | 'activity'
  | 'friend'
  | 'build';

const GRAPH_KNOWN_FRAMES: readonly string[] = [
  'Ash',
  'Atlas',
  'Banshee',
  'Baruuk',
  'Caliban',
  'Chroma',
  'Citrine',
  'Cyte-09',
  'Dagath',
  'Dante',
  'Ember',
  'Equinox',
  'Excalibur',
  'Frost',
  'Gara',
  'Garuda',
  'Gauss',
  'Grendel',
  'Gyre',
  'Harrow',
  'Hildryn',
  'Hydroid',
  'Inaros',
  'Ivara',
  'Jade',
  'Khora',
  'Koumei',
  'Kullervo',
  'Lavos',
  'Limbo',
  'Loki',
  'Mag',
  'Mesa',
  'Mirage',
  'Nekros',
  'Nezha',
  'Nidus',
  'Nova',
  'Nyx',
  'Oberon',
  'Octavia',
  'Protea',
  'Qorvex',
  'Revenant',
  'Rhino',
  'Saryn',
  'Sevagoth',
  'Styanax',
  'Temple',
  'Titania',
  'Trinity',
  'Valkyr',
  'Vauban',
  'Volt',
  'Voruna',
  'Wisp',
  'Wukong',
  'Xaku',
  'Yareli',
  'Zephyr',
];

const GRAPH_KNOWN_WEAPONS: readonly string[] = [
  'Torid',
  'Glaive',
  'Laetum',
  'Felarx',
  'Phenmor',
  'Burston',
  'Strun',
  'Latron',
  'Boar',
  'Lex',
  'Dual Toxocyst',
  'Acceltra',
  'Fulmin',
  'Ignis',
  'Bramma',
  'Zarr',
  'Nukor',
  'Epitaph',
  'Kronen',
  'Nikana',
  'Praedos',
  'Magistar',
  'Okina',
  'Ceramic Dagger',
  'Nataruk',
  'Ocucor',
  'Vermisplicer',
  'Bubonico',
  'Cedo',
  'Proboscis Cernos',
  'Stropha',
  'Redeemer',
  'Rubico',
  'Phantasma',
  'Amprex',
  'Glaxion',
  'Soma',
  'Vectis',
  'Furis',
  'Hate',
  'Dread',
  'Despair',
];

const GRAPH_ZH_EQUIPMENT_MAP: readonly [RegExp, string][] = [
  [/花甲|鬼火/, 'Wisp'],
  [/毒妈/, 'Saryn'],
  [/高斯|跑男/, 'Gauss'],
  [/女枪|枪妹/, 'Mesa'],
  [/电男|伏特/, 'Volt'],
  [/主教|神父/, 'Harrow'],
  [/龙甲/, 'Chroma'],
  [/蝶妹|蝴蝶/, 'Titania'],
  [/猫甲|鞭甲/, 'Khora'],
  [/摸尸|死灵/, 'Nekros'],
  [/但丁/, 'Dante'],
  [/小丑|丑甲/, 'Mirage'],
  [/牛甲|犀牛/, 'Rhino'],
  [/加速娃|减速娃|诺娃/, 'Nova'],
  [/魂甲|夜灵甲/, 'Revenant'],
  [/奶妈|老奶/, 'Trinity'],
  [/猴甲|齐天大圣/, 'Wukong'],
  [/哪吒|吒甲/, 'Nezha'],
  [/茶妹|炮台甲/, 'Protea'],
  [/音妈/, 'Octavia'],
  [/托里德/, 'Torid'],
  [/战刃/, 'Glaive'],
  [/奏凯/, 'Laetum'],
  [/双子毒囊/, 'Dual Toxocyst'],
  [/绝路/, 'Rubico'],
  [/墓碑/, 'Epitaph'],
  [/努寇/, 'Nukor'],
];

const GRAPH_MOD_PATTERNS: readonly [RegExp, string][] = [
  [/\barcane\s+energize\b|充沛赋能/i, 'Arcane Energize'],
  [/\barcane\s+avenger\b|复仇者赋能/i, 'Arcane Avenger'],
  [/\barcane\s+fury\b|狂怒赋能/i, 'Arcane Fury'],
  [/\barcane\s+grace\b|优雅赋能/i, 'Arcane Grace'],
  [/\bmolt\s+augmented\b|蜕化增强/i, 'Molt Augmented'],
  [/\bmolt\s+efficiency\b|蜕化效能/i, 'Molt Efficiency'],
  [/\bmelee\s+influence\b|近战涡流/i, 'Melee Influence'],
  [/\bcascadia\s+flare\b|卡斯卡迪亚耀炎/i, 'Cascadia Flare'],
  [/\bcondition\s+overload\b|异况超量/i, 'Condition Overload'],
  [/\brolling\s+guard\b|翻滚防护/i, 'Rolling Guard'],
  [/\bbrief\s+respite\b|短暂喘息/i, 'Brief Respite'],
  [/\badaptation\b|适应(?:卡|模组)?/i, 'Adaptation'],
  [/\bcorrosive\s+projection\b|腐蚀投射/i, 'Corrosive Projection'],
  [/\bgalvanized\s+chamber\b|镀层膛室/i, 'Galvanized Chamber'],
  [/\bgalvanized\s+aptitude\b|镀层巧思/i, 'Galvanized Aptitude'],
  [/\bprimed\s+continuity\b|持久力\s*prime/i, 'Primed Continuity'],
  [/\bprimed\s+sure\s+footed\b|顶天立地\s*prime/i, 'Primed Sure Footed'],
  [/\bblind\s+rage\b|盲怒/i, 'Blind Rage'],
  [/\bfleeting\s+expertise\b|弹指瞬技/i, 'Fleeting Expertise'],
  [/\bcritical\s+delay\b|关键延迟/i, 'Critical Delay'],
  [/\bvital\s+sense\b|致命一击/i, 'Vital Sense'],
  [/\bblood\s+rush\b|急进猛突/i, 'Blood Rush'],
  [/\bweeping\s+wounds\b|创口溃烂/i, 'Weeping Wounds'],
];

const GRAPH_STAT_PATTERNS: readonly [RegExp, string][] = [
  [/\b(?:crit(?:ical)?\s*(?:damage|dmg))\b|暴击伤害|暴伤/i, 'Crit Damage'],
  [/\b(?:crit(?:ical)?\s*chance)\b|暴击几率|暴率/i, 'Crit Chance'],
  [/\bmultishot\b|多重射击|多重/i, 'Multishot'],
  [/\bstatus\s*chance\b|触发几率/i, 'Status Chance'],
  [/\bfire\s*rate\b|射速/i, 'Fire Rate'],
  [/\battack\s*speed\b|攻击速度|攻速/i, 'Attack Speed'],
  [/\bviral\b|病毒/i, 'Viral'],
  [/\bcorrosive\b|腐蚀/i, 'Corrosive'],
  [/\bslash\b|切割/i, 'Slash'],
  [/\bheat\b|火焰/i, 'Heat'],
  [/\btoxin\b|毒素/i, 'Toxin'],
  [/\bradiation\b|辐射/i, 'Radiation'],
  [/\bmagnetic\b|磁力/i, 'Magnetic'],
];

const GRAPH_ACTIVITY_PATTERNS: readonly [RegExp, string][] = [
  [/\b(?:eidolons?|tridolons?)\b|三傻|夜灵(?:狩猎|平原)?/i, 'Eidolon'],
  [/\bsteel\s+path\b|钢铁之路|钢路/i, 'Steel Path'],
  [/\barbitrations?\b|仲裁/i, 'Arbitration'],
  [/\bvoid\s+cascade\b|虚空覆涌|覆涌/i, 'Void Cascade'],
  [/\bprofit[-\s]?taker\b|大蜘蛛|利润收割者/i, 'Profit-Taker'],
  [/\barchon\s+hunts?\b|执刑官猎杀/i, 'Archon Hunt'],
  [/\bnetracells?\b|衰退室/i, 'Netracells'],
  [/\bdeep\s+archimedea\b|深层科研/i, 'Deep Archimedea'],
  [/\b(?:sanctuary\s+onslaught|eso)\b|精英圣殿/i, 'Sanctuary Onslaught'],
  [/\b(?:duviri\s+circuit|circuit)\b|无尽回廊|双衍王境/i, 'Duviri Circuit'],
  [/\blevel\s+cap\b|9999\s*级|满级中断/i, 'Level Cap'],
  [/\bdisruption\b|中断/i, 'Disruption'],
  [/\b(?:void\s+fissures?|relic\s+runs?)\b|开核桃|虚空裂隙/i, 'Void Fissure'],
  [/\bindex\b|指数之场/i, 'Index'],
];

const GRAPH_BUILD_PATTERNS: readonly [RegExp, string][] = [
  [/\bmadurai\b|马杜莱/i, 'Madurai'],
  [/\bzenurik\b|泽努里/i, 'Zenurik'],
  [/\bnaramon\b|纳拉蒙/i, 'Naramon'],
  [/\bvazarin\b|瓦扎林/i, 'Vazarin'],
  [/\bunairu\b|乌奈鲁/i, 'Unairu'],
  [/\bshield\s*gat(?:e|ing)\b|盾门|护盾保险/i, 'Shield Gate'],
  [/\bslam\s+build\b|震地流/i, 'Slam Build'],
  [/\bnuke\s+build\b|地图炮|核弹流/i, 'Nuke Build'],
];

const LEADING_VERB_STOPWORDS = new Set([
  'i',
  'my',
  'main',
  'mains',
  'maining',
  'farm',
  'farming',
  'buy',
  'buying',
  'sell',
  'selling',
  'prefer',
  'prefers',
  'use',
  'uses',
  'using',
  'play',
  'plays',
  'playing',
  'build',
  'for',
  'with',
  'and',
  'the',
  'need',
  'want',
]);

const FRIEND_STOPWORDS = new Set([
  'me',
  'my',
  'you',
  'him',
  'her',
  'them',
  'he',
  'she',
  'they',
  'user',
  'operator',
  'ordis',
  'solo',
  'squad',
  'squads',
  'public',
  'randoms',
  'friends',
  'clan',
  'warframe',
]);

function canonicalizeGraphEntityKeys(label: string): string[] {
  const lower = label
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!lower || lower === 'operator') return [];
  const keys = new Set<string>([lower]);
  const stripped = lower
    .replace(/\b(?:prime|incarnon|umbra|wraith|vandal|prisma|kuva|tenet|coda)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (stripped.length >= 2) {
    keys.add(stripped);
  }
  for (const group of WARFRAME_MEMORY_ALIAS_GROUPS) {
    const groupLower = group.map(g => g.toLowerCase());
    if (groupLower.some(g => g === lower || g === stripped)) {
      keys.add(groupLower[0]);
    }
  }
  return [...keys];
}

export function extractMemoryEntitiesAndRelations(
  content: string,
  category?: string,
): { entities: string[]; relations: MemoryRelationEdge[] } {
  if (!content || typeof content !== 'string') {
    return { entities: [], relations: [] };
  }
  const markerStripped = extractCoreMemorySlotMarker(content).content;
  const clean = normalizeMemoryContent(markerStripped);
  if (!clean || containsSensitiveSecret(clean)) {
    return { entities: [], relations: [] };
  }

  const typedEntities: { label: string; kind: ExtractedEntityKind; baseKey: string }[] = [];
  const seenBaseKeys = new Set<string>();

  const addEntity = (rawLabel: string, kind: ExtractedEntityKind) => {
    const label = rawLabel.trim().replace(/\s+/g, ' ');
    if (label.length < 2) return;
    const baseKey = label
      .toLowerCase()
      .replace(/\b(?:prime|incarnon|umbra|wraith|vandal)\b/g, '')
      .replace(/\s+/g, ' ')
      .trim() || label.toLowerCase();
    const dedupKey = `${kind}:${baseKey}`;
    if (seenBaseKeys.has(dedupKey)) return;
    seenBaseKeys.add(dedupKey);
    typedEntities.push({ label, kind, baseKey });
  };

  for (const baseName of [...GRAPH_KNOWN_FRAMES, ...GRAPH_KNOWN_WEAPONS]) {
    const escaped = baseName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const prefixedRe = new RegExp(`\\b(Kuva|Tenet|Coda|Prisma)\\s+(${escaped})\\b`, 'i');
    const pm = clean.match(prefixedRe);
    if (pm) {
      const pfx = pm[1].charAt(0).toUpperCase() + pm[1].slice(1).toLowerCase();
      addEntity(`${pfx} ${baseName}`, 'equipment');
      continue;
    }
    const suffixedRe = new RegExp(
      `\\b(${escaped})(?:\\s+(Prime|Incarnon|Umbra|Wraith|Vandal))?\\b`,
      'i',
    );
    const sm = clean.match(suffixedRe);
    if (sm) {
      const sfx = sm[2] ? ` ${sm[2].charAt(0).toUpperCase()}${sm[2].slice(1).toLowerCase()}` : '';
      addEntity(`${baseName}${sfx}`, 'equipment');
    }
  }

  const genericPrimeRe = /\b([A-Z][a-z0-9-]+(?:\s+[A-Z][a-z0-9-]+)?)\s+(Prime|Incarnon)\b/g;
  let gpMatch: RegExpExecArray | null;
  while ((gpMatch = genericPrimeRe.exec(clean)) !== null) {
    const words = gpMatch[1].split(/\s+/);
    while (words.length > 1 && LEADING_VERB_STOPWORDS.has(words[0].toLowerCase())) {
      words.shift();
    }
    const stem = words.join(' ').trim();
    if (stem && !LEADING_VERB_STOPWORDS.has(stem.toLowerCase())) {
      addEntity(`${stem} ${gpMatch[2]}`, 'equipment');
    }
  }

  for (const [zhRe, canonicalEn] of GRAPH_ZH_EQUIPMENT_MAP) {
    if (zhRe.test(clean)) {
      const hasPrime = new RegExp(`${zhRe.source}\\s*Prime`, 'i').test(clean);
      addEntity(hasPrime ? `${canonicalEn} Prime` : canonicalEn, 'equipment');
    }
  }

  for (const [re, modLabel] of GRAPH_MOD_PATTERNS) {
    if (re.test(clean)) addEntity(modLabel, 'mod');
  }
  const genericModRe = /\b(Arcane|Primed|Galvanized|Archon|Umbral)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/g;
  let gmMatch: RegExpExecArray | null;
  while ((gmMatch = genericModRe.exec(clean)) !== null) {
    addEntity(`${gmMatch[1]} ${gmMatch[2]}`, 'mod');
  }

  for (const [re, statLabel] of GRAPH_STAT_PATTERNS) {
    if (re.test(clean)) addEntity(statLabel, 'stat');
  }

  for (const [re, actLabel] of GRAPH_ACTIVITY_PATTERNS) {
    if (re.test(clean)) addEntity(actLabel, 'activity');
  }

  for (const [re, buildLabel] of GRAPH_BUILD_PATTERNS) {
    if (re.test(clean)) addEntity(buildLabel, 'build');
  }

  const enFriendRe =
    /\b(?:friend|squadmate|teammate|clanmate|partner|duo\s+(?:partner|with)|plays?\s+with)\s+([A-Za-z][A-Za-z0-9_.-]{1,23})\b/gi;
  let fm: RegExpExecArray | null;
  while ((fm = enFriendRe.exec(clean)) !== null) {
    const name = fm[1].trim();
    if (!FRIEND_STOPWORDS.has(name.toLowerCase())) {
      addEntity(name, 'friend');
    }
  }

  const enSubjectPlaysRe =
    /\b([A-Z][A-Za-z0-9_.-]{2,23})\s+(?:mains|plays|runs|brings)\b/g;
  while ((fm = enSubjectPlaysRe.exec(clean)) !== null) {
    const name = fm[1].trim();
    const lowerName = name.toLowerCase();
    const isKnownEquip =
      GRAPH_KNOWN_FRAMES.some(f => f.toLowerCase() === lowerName) ||
      GRAPH_KNOWN_WEAPONS.some(w => w.toLowerCase() === lowerName);
    if (!FRIEND_STOPWORDS.has(lowerName) && !LEADING_VERB_STOPWORDS.has(lowerName) && !isKnownEquip) {
      addEntity(name, 'friend');
    }
  }

  const zhFriendRe =
    /(?:好友|队友|固定队友?|搭档|氏族好友|经常和|常和)\s*([A-Za-z0-9_\u4e00-\u9fff.-]{2,16}?)(?=\s*(?:一起|组队|打|刷|玩|用|主玩|喜欢|常玩|专门|负责|的|$|[，,。！]))/g;
  while ((fm = zhFriendRe.exec(clean)) !== null) {
    const name = fm[1].trim();
    if (name && !FRIEND_STOPWORDS.has(name.toLowerCase())) {
      addEntity(name, 'friend');
    }
  }

  const entities = typedEntities.slice(0, 16).map(e => e.label);
  const equipments = typedEntities.filter(e => e.kind === 'equipment').map(e => e.label);
  const mods = typedEntities.filter(e => e.kind === 'mod').map(e => e.label);
  const stats = typedEntities.filter(e => e.kind === 'stat').map(e => e.label);
  const activities = typedEntities.filter(e => e.kind === 'activity').map(e => e.label);
  const friends = typedEntities.filter(e => e.kind === 'friend').map(e => e.label);
  const builds = typedEntities.filter(e => e.kind === 'build').map(e => e.label);

  const relations: MemoryRelationEdge[] = [];
  const seenEdges = new Set<string>();
  const addEdge = (source: string, relation: string, target: string) => {
    if (!source || !target || source.toLowerCase() === target.toLowerCase()) return;
    const key = `${source.toLowerCase()}|${relation}|${target.toLowerCase()}`;
    if (seenEdges.has(key) || relations.length >= 20) return;
    seenEdges.add(key);
    relations.push({ source, relation, target });
  };

  const isRivenContext = /\brivens?\b|紫卡|裂罅/i.test(clean);
  const isGoalContext =
    category === 'goal' ||
    /(?:goal|farm|farming|grind|saving|目标|想刷|正在刷|凑齐|攒)/i.test(clean);
  const isMainContext =
    /(?:\bmains?\b|main\s+(?:frame|warframe|weapon)|主玩|主用武器|主力武器|本命战甲)/i.test(
      clean,
    );

  for (const eq of equipments) {
    for (const act of activities) {
      addEdge(eq, 'build_focus', act);
    }
    for (const mod of mods) {
      addEdge(eq, 'uses_mod', mod);
    }
    for (const st of stats) {
      addEdge(eq, isRivenContext ? 'riven_stat' : 'stat_focus', st);
    }
    for (const b of builds) {
      addEdge(eq, 'build_archetype', b);
    }
  }

  for (const friend of friends) {
    addEdge('Operator', 'plays_with', friend);
    for (const eq of equipments) {
      addEdge(friend, 'plays_equipment', eq);
    }
    for (const act of activities) {
      addEdge(friend, 'plays_activity', act);
    }
  }

  if (friends.length === 0) {
    if (isMainContext && equipments.length > 0) {
      addEdge('Operator', 'mains', equipments[0]);
    } else if (isGoalContext && entities.length > 0) {
      addEdge('Operator', 'goal_target', entities[0]);
    }
  }

  if (entities.length >= 2) {
    const anchor = entities[0];
    for (let i = 1; i < entities.length; i += 1) {
      const other = entities[i];
      const alreadyLinked = relations.some(
        r =>
          (r.source === anchor && r.target === other) ||
          (r.source === other && r.target === anchor),
      );
      if (!alreadyLinked) {
        addEdge(anchor, 'associated_with', other);
      }
    }
  }

  return { entities, relations };
}

export function parseMemoryEntitiesJson(raw: unknown): string[] {
  let list: unknown[] | null = null;
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return [];
    }
  }
  if (!list) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const clean = normalizeMemoryContent(item).slice(0, 80);
    if (clean.length < 2 || containsSensitiveSecret(clean)) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(clean);
    if (out.length >= 24) break;
  }
  return out;
}

export function parseMemoryRelationsJson(raw: unknown): MemoryRelationEdge[] {
  let list: unknown[] | null = null;
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      return [];
    }
  }
  if (!list) return [];
  const out: MemoryRelationEdge[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const source =
      typeof rec.source === 'string' ? normalizeMemoryContent(rec.source).slice(0, 80) : '';
    const relation =
      typeof rec.relation === 'string'
        ? rec.relation
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_:-]+/g, '_')
            .slice(0, 48)
        : '';
    const target =
      typeof rec.target === 'string' ? normalizeMemoryContent(rec.target).slice(0, 80) : '';
    if (!source || !relation || !target) continue;
    if (containsSensitiveSecret(source) || containsSensitiveSecret(target)) continue;
    const key = `${source.toLowerCase()}|${relation}|${target.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ source, relation, target });
    if (out.length >= 24) break;
  }
  return out;
}

export function serializeMemoryEntitiesJson(entities: readonly string[] | undefined): string {
  return JSON.stringify(parseMemoryEntitiesJson(entities ?? []));
}

export function serializeMemoryRelationsJson(
  relations: readonly MemoryRelationEdge[] | undefined,
): string {
  return JSON.stringify(parseMemoryRelationsJson(relations ?? []));
}

export type HybridMemoryRankOptions = {
  limit?: number;
  includeExpired?: boolean;
  nowMs?: number;
  queryVector?: readonly number[];
  vectorsById?: ReadonlyMap<string, readonly number[]>;
};

export type RankedHybridMemoryHit = {
  record: OrdisMemoryEntry;
  hybridScore: number;
  lexicalRank: number | null;
  vectorScore: number;
  graphBoost?: number;
  matchSource: HybridMatchSource;
};

export function rankMemoriesHybridLocal(
  entries: readonly OrdisMemoryEntry[],
  query: string,
  options?: HybridMemoryRankOptions,
): RankedHybridMemoryHit[] {
  const limit = Math.max(1, Math.min(200, options?.limit ?? 8));
  const includeExpired = Boolean(options?.includeExpired);
  const nowMs = options?.nowMs ?? Date.now();
  const activePool = includeExpired
    ? [...entries]
    : entries.filter(entry => !isMemoryEntryExpired(entry, nowMs));
  if (activePool.length === 0) return [];

  const baseHits = rankBaseMemoriesHybridLocal(activePool, query, {
    ...options,
    includeExpired: true,
    nowMs,
    limit: activePool.length,
  });

  const cleanQuery = query.trim();
  if (!cleanQuery || baseHits.length <= 1) {
    return baseHits.slice(0, limit);
  }

  const entryEntityKeys = new Map<string, Set<string>>();
  const adjacency = new Map<string, Set<string>>();

  const addUndirectedEdge = (k1: string, k2: string) => {
    if (!k1 || !k2 || k1 === k2) return;
    let s1 = adjacency.get(k1);
    if (!s1) {
      s1 = new Set<string>();
      adjacency.set(k1, s1);
    }
    s1.add(k2);
    let s2 = adjacency.get(k2);
    if (!s2) {
      s2 = new Set<string>();
      adjacency.set(k2, s2);
    }
    s2.add(k1);
  };

  for (const entry of activePool) {
    const hasPrecomputed =
      (Array.isArray(entry.entities) && entry.entities.length > 0) ||
      (Array.isArray(entry.relations) && entry.relations.length > 0);
    const derived = hasPrecomputed
      ? {
          entities: entry.entities ?? [],
          relations: entry.relations ?? [],
        }
      : extractMemoryEntitiesAndRelations(entry.content, entry.category);

    const keySet = new Set<string>();
    for (const ent of derived.entities) {
      for (const k of canonicalizeGraphEntityKeys(ent)) {
        keySet.add(k);
      }
    }
    for (const edge of derived.relations) {
      const srcKeys = canonicalizeGraphEntityKeys(edge.source);
      const dstKeys = canonicalizeGraphEntityKeys(edge.target);
      for (const sk of srcKeys) keySet.add(sk);
      for (const dk of dstKeys) keySet.add(dk);
      for (const sk of srcKeys) {
        for (const dk of dstKeys) {
          addUndirectedEdge(sk, dk);
        }
      }
    }
    entryEntityKeys.set(entry.id, keySet);
  }

  const queryLower = cleanQuery.toLowerCase();
  const queryExtracted = extractMemoryEntitiesAndRelations(cleanQuery);
  const queryEntityKeys = new Set<string>();
  for (const ent of queryExtracted.entities) {
    for (const k of canonicalizeGraphEntityKeys(ent)) {
      queryEntityKeys.add(k);
    }
  }
  for (const alias of expandWarframeMemoryAliases(cleanQuery)) {
    for (const k of canonicalizeGraphEntityKeys(alias)) {
      queryEntityKeys.add(k);
    }
  }
  for (const keySet of entryEntityKeys.values()) {
    for (const k of keySet) {
      if (k.length >= 3 && queryLower.includes(k)) {
        queryEntityKeys.add(k);
      }
    }
  }

  const seedEntitySources = new Map<string, Set<string>>();
  const registerSeedSource = (entityKey: string, sourceId: string) => {
    let set = seedEntitySources.get(entityKey);
    if (!set) {
      set = new Set<string>();
      seedEntitySources.set(entityKey, set);
    }
    set.add(sourceId);
  };

  for (const qk of queryEntityKeys) {
    registerSeedSource(qk, '__query__');
  }

  const seedCandidates = baseHits
    .filter(h => h.lexicalRank !== null || h.vectorScore >= 0.25)
    .slice(0, 2);
  for (const seed of seedCandidates) {
    const keys = entryEntityKeys.get(seed.record.id);
    if (!keys) continue;
    for (const k of keys) {
      registerSeedSource(k, seed.record.id);
    }
  }

  if (seedEntitySources.size === 0) {
    return baseHits.slice(0, limit);
  }

  const oneHopSources = new Map<string, Set<string>>();
  for (const [seedKey, sources] of seedEntitySources.entries()) {
    const neighbors = adjacency.get(seedKey);
    if (!neighbors) continue;
    for (const nb of neighbors) {
      let set = oneHopSources.get(nb);
      if (!set) {
        set = new Set<string>();
        oneHopSources.set(nb, set);
      }
      for (const src of sources) {
        set.add(src);
      }
    }
  }

  const expanded: RankedHybridMemoryHit[] = baseHits.map(hit => {
    const id = hit.record.id;
    const keys = new Set<string>(entryEntityKeys.get(id) ?? []);
    const contentLower = hit.record.content.toLowerCase();

    for (const seedKey of seedEntitySources.keys()) {
      if (seedKey.length >= 3 && contentLower.includes(seedKey)) {
        keys.add(seedKey);
      }
    }
    for (const hopKey of oneHopSources.keys()) {
      if (hopKey.length >= 3 && contentLower.includes(hopKey)) {
        keys.add(hopKey);
      }
    }

    if (keys.size === 0) {
      return hit;
    }

    let sharedSeedCount = 0;
    let oneHopMatchCount = 0;

    for (const k of keys) {
      const directSrcs = seedEntitySources.get(k);
      if (directSrcs) {
        const hasOtherMemorySeed = [...directSrcs].some(
          src => src !== id && src !== '__query__',
        );
        const hasAliasQuerySeed = directSrcs.has('__query__') && hit.lexicalRank === null;
        if (hasOtherMemorySeed || hasAliasQuerySeed) {
          sharedSeedCount += 1;
        }
      }

      const hopSrcs = oneHopSources.get(k);
      if (hopSrcs && [...hopSrcs].some(src => src !== id)) {
        oneHopMatchCount += 1;
      }
    }

    if (sharedSeedCount === 0 && oneHopMatchCount === 0) {
      return hit;
    }

    let rawBoost = 0;
    if (sharedSeedCount > 0 && oneHopMatchCount > 0) {
      rawBoost = 0.21 + Math.min(0.03, (sharedSeedCount + oneHopMatchCount - 2) * 0.015);
    } else if (sharedSeedCount > 0) {
      rawBoost = 0.18 + Math.min(0.06, (sharedSeedCount - 1) * 0.02);
    } else {
      rawBoost = 0.14 + Math.min(0.06, (oneHopMatchCount - 1) * 0.02);
    }
    const graphBoost = Math.round(Math.min(0.24, Math.max(0.14, rawBoost)) * 10000) / 10000;
    const boostedScore = Math.round((hit.hybridScore + graphBoost) * 10000) / 10000;

    return {
      ...hit,
      hybridScore: boostedScore,
      graphBoost,
      matchSource: hit.matchSource === 'fallback' ? 'hybrid' : hit.matchSource,
    };
  });

  expanded.sort((a, b) => {
    if (b.hybridScore !== a.hybridScore) return b.hybridScore - a.hybridScore;
    if (a.record.pinned !== b.record.pinned) return a.record.pinned ? -1 : 1;
    if (b.record.importance !== a.record.importance) {
      return b.record.importance - a.record.importance;
    }
    return b.record.updatedAtMs - a.record.updatedAtMs;
  });

  return expanded.slice(0, limit);
}

export function selectRelevantMemories(
  entries: readonly OrdisMemoryEntry[],
  query: string,
  maxItems = 8,
  nowMs = Date.now(),
): OrdisMemoryEntry[] {
  if (!Array.isArray(entries) || entries.length === 0 || maxItems <= 0) return [];
  const active = entries.filter(e => !isMemoryEntryExpired(e, nowMs));
  if (active.length === 0) return [];

  const baseTokens = tokenizeQuery(query);
  const aliasTokens = expandWarframeMemoryAliases(query);
  const tokens = [...new Set([...baseTokens, ...aliasTokens])];
  const queryVec = query.trim() ? embedLocalText(query) : null;
  const cap = Math.max(1, Math.min(20, maxItems));

  const scored = active.map(entry => {
    const contentLower = entry.content.toLowerCase();
    const confidence = normalizeMemoryConfidence(entry.confidence, 0.75);
    const seenBoost = Math.min(5, Math.max(0, (entry.seenCount ?? 1) - 1)) * 2.5;
    const recallBoost = Math.min(6, Math.max(0, entry.recallCount ?? 0)) * 1.2;
    const coreBoost = isCoreMemoryTopicKey(entry.topicKey) ? 95 : 0;
    let score =
      (entry.pinned ? 100 : 0) +
      coreBoost +
      entry.importance * 12 +
      confidence * 8 +
      seenBoost +
      recallBoost;

    if (tokens.length > 0) {
      let overlap = 0;
      for (const tok of tokens) {
        if (tok.length >= 2 && contentLower.includes(tok)) {
          overlap += tok.length >= 4 ? 14 : 9;
        }
      }
      score += overlap;
    }

    if (queryVec) {
      const vecSim = Math.max(
        0,
        cosineSimilarity(queryVec, embedLocalText(`${entry.category} ${entry.topicKey ?? ''} ${entry.content}`)),
      );
      score += vecSim * 38;
    }

    const ageDays = Math.max(0, (nowMs - entry.updatedAtMs) / 86_400_000);
    const recencyBoost = Math.max(0, 10 - ageDays * 0.4);
    score += recencyBoost;

    return { entry, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.entry.pinned !== b.entry.pinned) return a.entry.pinned ? -1 : 1;
    if (b.entry.importance !== a.entry.importance) return b.entry.importance - a.entry.importance;
    return b.entry.updatedAtMs - a.entry.updatedAtMs;
  });

  return scored.slice(0, cap).map(s => s.entry);
}

const CATEGORY_LABEL_ZH: Record<OrdisMemoryCategory, string> = {
  preference: '偏好',
  goal: '目标',
  playstyle: '流派',
  fact: '背景',
  milestone: '里程碑',
};

const CATEGORY_LABEL_EN: Record<OrdisMemoryCategory, string> = {
  preference: 'preference',
  goal: 'goal',
  playstyle: 'playstyle',
  fact: 'fact',
  milestone: 'milestone',
};

export function formatMemoryPromptBlock(
  entries: readonly OrdisMemoryEntry[],
  lang: WikiLanguage,
  maxChars = 1200,
): string {
  if (!entries.length || maxChars <= 0) return '';
  const en = lang === 'en';
  const lines: string[] = [];
  let charCount = 0;

  const tryPushLine = (line: string): boolean => {
    const sepLen = lines.length > 0 ? 1 : 0;
    if (charCount + sepLen + line.length > maxChars) return false;
    lines.push(line);
    charCount += sepLen + line.length;
    return true;
  };

  const personaCore: string[] = [];
  const bondCore: string[] = [];
  const generalEntries: OrdisMemoryEntry[] = [];

  for (const entry of entries) {
    const marker = extractCoreMemorySlotMarker(entry.content);
    const clean = normalizeMemoryContent(marker.content);
    if (!clean || containsSensitiveSecret(clean)) continue;
    const effectiveTopic = entry.topicKey ?? marker.topicKey;
    if (effectiveTopic === 'core:persona') {
      personaCore.push(clean);
    } else if (effectiveTopic === 'core:operator_bond') {
      bondCore.push(clean);
    } else {
      generalEntries.push(entry);
    }
  }

  if (personaCore.length > 0) {
    const header = '[Core Persona Evolution]';
    const firstBullet = `- ${personaCore[0]}`;
    if (header.length + 1 + firstBullet.length <= maxChars) {
      tryPushLine(header);
      for (const item of personaCore) {
        if (!tryPushLine(`- ${item}`)) break;
      }
    }
  }

  if (bondCore.length > 0) {
    const header = '[Operator Relationship Bond]';
    const firstBullet = `- ${bondCore[0]}`;
    const sep = lines.length > 0 ? 1 : 0;
    if (charCount + sep + header.length + 1 + firstBullet.length <= maxChars) {
      tryPushLine(header);
      for (const item of bondCore) {
        if (!tryPushLine(`- ${item}`)) break;
      }
    }
  }

  for (const entry of generalEntries) {
    const clean = normalizeMemoryContent(extractCoreMemorySlotMarker(entry.content).content);
    if (!clean || containsSensitiveSecret(clean)) continue;
    const label = en ? CATEGORY_LABEL_EN[entry.category] : CATEGORY_LABEL_ZH[entry.category];
    const pinPrefix = entry.pinned ? '★ ' : '';
    const line = `- [${label}] ${pinPrefix}${clean}`;
    if (!tryPushLine(line)) break;
  }

  return lines.join('\n');
}

export const formatMemoryBlockForPrompt = formatMemoryPromptBlock;

export function formatEpisodeTimelineBlock(
  episodes: readonly OrdisEpisodeEntry[],
  lang: WikiLanguage,
  maxChars = 360,
): string {
  if (!Array.isArray(episodes) || episodes.length === 0 || maxChars <= 0) return '';
  const en = lang === 'en';
  const header = en ? '[Recent Episodic Timeline]' : '[近期情景时间线]';
  if (header.length >= maxChars) return '';

  const lines: string[] = [header];
  let used = header.length;

  for (const ep of episodes) {
    const title = normalizeMemoryContent(ep.title).slice(0, 80);
    const summary = normalizeMemoryContent(ep.summary).slice(0, 140);
    if ((!title && !summary) || containsSensitiveSecret(title) || containsSensitiveSecret(summary)) {
      continue;
    }
    const d = Number.isFinite(ep.occurredAtMs) ? new Date(ep.occurredAtMs) : null;
    const day = d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : 'unknown';
    const body = title && summary && summary !== title ? `${title}: ${summary}` : (title || summary);
    const line = `- (${day}) ${body}`;
    if (used + 1 + line.length > maxChars) {
      const rem = maxChars - used - 1;
      if (rem >= 24) {
        lines.push(`${line.slice(0, rem - 1).trimEnd()}…`);
      }
      break;
    }
    lines.push(line);
    used += 1 + line.length;
  }

  return lines.length > 1 ? lines.join('\n') : '';
}
