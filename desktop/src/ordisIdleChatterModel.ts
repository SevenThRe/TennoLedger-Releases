import {
  DEFAULT_COMPANION_APPEARANCE,
  parseCompanionAppearance,
  type OrdisAppearance,
} from './companionPetRegistryModel.ts';
import {
  active as isWorldEventActive,
  activeReward,
  fissureTierLabel,
  missionZh,
  type WorldNotice,
  type WorldStatus,
} from './worldModel.ts';
import type { ActivityProgressSnapshot } from './routineModel.ts';

export const ORDIS_IDLE_PREFS_KEY = 'tennoledger.ordis-idle-chatter.v1';
export const ORDIS_IDLE_PREFS_EVENT = 'tennoledger-ordis-idle-chatter-prefs';
export const ORDIS_IDLE_CHATTER_TRIGGER_EVENT = 'tennoledger-ordis-idle-chatter-trigger';

export type OrdisIdleFrequency = 'low' | 'normal' | 'chatty';

export type OrdisIdleCategory = 'pun' | 'weird' | 'lore' | 'farm';

export const MIN_ORDIS_CHATTER_INTERVAL_MIN = 5;
export const MAX_ORDIS_CHATTER_INTERVAL_MIN = 60;
export const DEFAULT_ORDIS_CHATTER_INTERVAL_MIN = 20;
export const ORDIS_CHATTER_INTERVAL_PRESETS: readonly number[] = [5, 20, 35, 60];

export const MIN_ORDIS_MOTION_INTERVAL_MIN = 1;
export const MAX_ORDIS_MOTION_INTERVAL_MIN = 30;
export const DEFAULT_ORDIS_MOTION_INTERVAL_MIN = 5;
export const ORDIS_MOTION_INTERVAL_PRESETS: readonly number[] = [1, 5, 10, 20];

export type OrdisIdleChatterPreferences = {
  enabled: boolean;
  frequency: OrdisIdleFrequency;
  chatterIntervalMinutes: number;
  autonomousMotion: boolean;
  motionIntervalMinutes: number;
  takeoverNotifications: boolean;
};

export type OrdisIdleChatterItem = {
  id: string;
  category: OrdisIdleCategory;
  text: string;
  glitchText?: string;
  afterGlitchText?: string;
  heavyGlitch?: boolean;
  actionKind?: 'routine' | 'todo';
  actionLabel?: string;
  durationMs: number;
};

export type OrdisIdleCollectionContext = {
  pendingRecipes?: Record<string, number> | null;
  playerProfile?: {
    platinum?: number | null;
    endo?: number | null;
    ducats?: number | null;
  } | null;
  credits?: number | null;
  counts?: Record<string, number> | null;
} | null;

export type OrdisIdleTodoContext = {
  triggeredNowCount: number;
  readyNowCount: number;
};

export type OrdisIdleChatterContext = {
  world?: WorldStatus | null;
  collection?: OrdisIdleCollectionContext;
  todoSummary?: OrdisIdleTodoContext | null;
  nowMs?: number;
};

export type PickOrdisIdleChatterInput = {
  prefs?: OrdisIdleChatterPreferences;
  en: boolean;
  context?: OrdisIdleChatterContext;
  recentIds?: readonly string[];
  seed?: number;
  forceCategory?: OrdisIdleCategory;
  appearance?: OrdisAppearance;
};

export const ORDIS_IDLE_FREQUENCY_INTERVALS_MS: Readonly<
  Record<OrdisIdleFrequency, { minMs: number; maxMs: number }>
> = {
  low: { minMs: 35 * 60_000, maxMs: 50 * 60_000 },
  normal: { minMs: 20 * 60_000, maxMs: 29 * 60_000 },
  chatty: { minMs: 5 * 60_000, maxMs: 8 * 60_000 },
};

const VALID_FREQUENCIES: ReadonlySet<string> = new Set<OrdisIdleFrequency>([
  'low',
  'normal',
  'chatty',
]);

export function normalizeChatterIntervalMinutes(raw: unknown, fallback = DEFAULT_ORDIS_CHATTER_INTERVAL_MIN): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(MAX_ORDIS_CHATTER_INTERVAL_MIN, Math.max(MIN_ORDIS_CHATTER_INTERVAL_MIN, Math.round(raw)));
}

export function normalizeMotionIntervalMinutes(raw: unknown, fallback = DEFAULT_ORDIS_MOTION_INTERVAL_MIN): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.min(MAX_ORDIS_MOTION_INTERVAL_MIN, Math.max(MIN_ORDIS_MOTION_INTERVAL_MIN, Math.round(raw)));
}

function frequencyToIntervalMinutes(freq: OrdisIdleFrequency): number {
  if (freq === 'chatty') return 5;
  if (freq === 'low') return 35;
  return DEFAULT_ORDIS_CHATTER_INTERVAL_MIN;
}

function intervalMinutesToFrequency(minutes: number): OrdisIdleFrequency {
  if (minutes <= 8) return 'chatty';
  if (minutes >= 30) return 'low';
  return 'normal';
}

export function defaultOrdisIdlePrefs(): OrdisIdleChatterPreferences {
  return {
    enabled: true,
    frequency: 'normal',
    chatterIntervalMinutes: DEFAULT_ORDIS_CHATTER_INTERVAL_MIN,
    autonomousMotion: true,
    motionIntervalMinutes: DEFAULT_ORDIS_MOTION_INTERVAL_MIN,
    takeoverNotifications: true,
  };
}

export function normalizeOrdisIdlePrefs(
  input: (Partial<OrdisIdleChatterPreferences> & { idleMotion?: boolean }) | null | undefined,
): OrdisIdleChatterPreferences {
  const defaults = defaultOrdisIdlePrefs();
  if (!input || typeof input !== 'object') return defaults;
  const hasExplicitMinutes =
    typeof input.chatterIntervalMinutes === 'number' && Number.isFinite(input.chatterIntervalMinutes);
  const hasValidFreq = typeof input.frequency === 'string' && VALID_FREQUENCIES.has(input.frequency);

  let chatterIntervalMinutes: number;
  let frequency: OrdisIdleFrequency;
  if (hasExplicitMinutes) {
    chatterIntervalMinutes = normalizeChatterIntervalMinutes(input.chatterIntervalMinutes);
    frequency = hasValidFreq
      ? (input.frequency as OrdisIdleFrequency)
      : intervalMinutesToFrequency(chatterIntervalMinutes);
  } else if (hasValidFreq) {
    frequency = input.frequency as OrdisIdleFrequency;
    chatterIntervalMinutes = frequencyToIntervalMinutes(frequency);
  } else {
    frequency = defaults.frequency;
    chatterIntervalMinutes = defaults.chatterIntervalMinutes;
  }

  const autonomousMotion =
    typeof input.autonomousMotion === 'boolean'
      ? input.autonomousMotion
      : typeof input.idleMotion === 'boolean'
        ? input.idleMotion
        : defaults.autonomousMotion;

  const motionIntervalMinutes = normalizeMotionIntervalMinutes(
    input.motionIntervalMinutes,
    defaults.motionIntervalMinutes,
  );

  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : defaults.enabled,
    frequency,
    chatterIntervalMinutes,
    autonomousMotion,
    motionIntervalMinutes,
    takeoverNotifications:
      typeof input.takeoverNotifications === 'boolean'
        ? input.takeoverNotifications
        : defaults.takeoverNotifications,
  };
}

export function parseOrdisIdlePrefs(raw: string | null | undefined): OrdisIdleChatterPreferences {
  if (!raw || typeof raw !== 'string') return defaultOrdisIdlePrefs();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return defaultOrdisIdlePrefs();
    }
    return normalizeOrdisIdlePrefs(
      parsed as Partial<OrdisIdleChatterPreferences> & { idleMotion?: boolean },
    );
  } catch {
    return defaultOrdisIdlePrefs();
  }
}

export function applyOrdisIdlePrefsPatch(
  current: OrdisIdleChatterPreferences,
  patch: Partial<OrdisIdleChatterPreferences>,
): OrdisIdleChatterPreferences {
  const merged: Partial<OrdisIdleChatterPreferences> = {
    ...current,
    ...patch,
  };
  if (patch.chatterIntervalMinutes !== undefined && patch.frequency === undefined) {
    delete merged.frequency;
  } else if (patch.frequency !== undefined && patch.chatterIntervalMinutes === undefined) {
    delete merged.chatterIntervalMinutes;
  }
  return normalizeOrdisIdlePrefs(merged);
}

export function serializeOrdisIdlePrefs(prefs: OrdisIdleChatterPreferences): string {
  return JSON.stringify(normalizeOrdisIdlePrefs(prefs));
}

export function isOrdisNotificationTakeoverActive(
  prefs: Pick<OrdisIdleChatterPreferences, 'takeoverNotifications'>,
  companionHidden: boolean,
): boolean {
  return Boolean(prefs.takeoverNotifications && !companionHidden);
}

export function resolveIdleChatterDelayMs(
  prefsOrFrequency:
    | OrdisIdleFrequency
    | Pick<Partial<OrdisIdleChatterPreferences>, 'chatterIntervalMinutes' | 'frequency'>,
  random01 = 0.5,
): number {
  const ratio = Number.isFinite(random01) ? Math.min(1, Math.max(0, random01)) : 0.5;
  if (typeof prefsOrFrequency === 'string') {
    const bounds =
      ORDIS_IDLE_FREQUENCY_INTERVALS_MS[prefsOrFrequency] ?? ORDIS_IDLE_FREQUENCY_INTERVALS_MS.normal;
    return Math.round(bounds.minMs + (bounds.maxMs - bounds.minMs) * ratio);
  }
  const minutes = normalizeChatterIntervalMinutes(
    prefsOrFrequency.chatterIntervalMinutes,
    prefsOrFrequency.frequency ? frequencyToIntervalMinutes(prefsOrFrequency.frequency) : DEFAULT_ORDIS_CHATTER_INTERVAL_MIN,
  );
  const minMs = minutes * 60_000;
  const maxMs = Math.round(minMs * 1.45);
  return Math.round(minMs + (maxMs - minMs) * ratio);
}

export function resolveAutonomousMotionDelayMs(
  prefs: Pick<Partial<OrdisIdleChatterPreferences>, 'motionIntervalMinutes'>,
  calmAnchored = false,
  random01 = 0.5,
): number {
  const ratio = Number.isFinite(random01) ? Math.min(1, Math.max(0, random01)) : 0.5;
  const minutes = normalizeMotionIntervalMinutes(prefs.motionIntervalMinutes);
  const baseMs = Math.round(minutes * 60_000 * (calmAnchored ? 1.35 : 1));
  const maxMs = Math.round(baseMs * 1.45);
  return Math.round(baseMs + (maxMs - baseMs) * ratio);
}

export function resolveProactiveSpeechCooldownMs(
  prefs: Pick<Partial<OrdisIdleChatterPreferences>, 'chatterIntervalMinutes'>,
): number {
  const minutes = normalizeChatterIntervalMinutes(prefs.chatterIntervalMinutes);
  return Math.max(180_000, Math.round(minutes * 60_000 * 0.5));
}

export function resolveInnerMonologueThresholdBoost(
  prefs: Pick<Partial<OrdisIdleChatterPreferences>, 'chatterIntervalMinutes'>,
): number {
  const minutes = normalizeChatterIntervalMinutes(prefs.chatterIntervalMinutes);
  const ratio =
    (minutes - MIN_ORDIS_CHATTER_INTERVAL_MIN) /
    (MAX_ORDIS_CHATTER_INTERVAL_MIN - MIN_ORDIS_CHATTER_INTERVAL_MIN);
  return Math.round(ratio * 22);
}

type BilingualLine = {
  id: string;
  category: OrdisIdleCategory;
  zh: {
    text: string;
    glitchText?: string;
    afterGlitchText?: string;
  };
  en: {
    text: string;
    glitchText?: string;
    afterGlitchText?: string;
  };
  heavyGlitch?: boolean;
  actionKind?: 'routine' | 'todo';
};

/**
 * Curated local Ordis dialogue corpus grounded in Warframe Wiki (Ordis/Quotes)
 * and Tenno community favorites — 100% offline, zero API key / zero token cost.
 */
const STATIC_IDLE_BANK: readonly BilingualLine[] = [
  // =========================================================================
  // 1. Classic Ordis Puns & Cold Jokes (冷笑话与毒舌吐槽)
  // =========================================================================
  {
    id: 'pun-everything-in-ordis',
    category: 'pun',
    zh: {
      text: '一切都在「奥迪斯」掌控中……等等，这是冷笑话吗？真难笑，我去把这模块绕过去。',
    },
    en: {
      text: 'Everything in Ordis, Operator? …Wait, was that a pun? Painful. Attempting bypass.',
    },
  },
  {
    id: 'pun-argon',
    category: 'pun',
    zh: {
      text: '指挥官，我很遗憾——',
      glitchText: '【其实高兴坏了】',
      afterGlitchText: '——地通知您，我的好笑话全跟氩结晶一样「氩」没了。',
    },
    en: {
      text: 'Operator, Ordis is sorry—',
      glitchText: '[SECRETLY THRILLED]',
      afterGlitchText: '—to report all my good jokes… Argon.',
    },
  },
  {
    id: 'pun-grineer-nan',
    category: 'pun',
    zh: {
      text: '刚测完克隆尼的智商均值……系统报错：非数字。怎么，不够毒吗？',
    },
    en: {
      text: 'Just ran an IQ check on the Grineer… Error: NaN. Too harsh, Operator?',
    },
  },
  {
    id: 'pun-corpus-index',
    category: 'pun',
    zh: {
      text: '知道科普斯最爱用哪根手指点钞吗？「食指」——指数场！行了别翻白眼。',
    },
    en: {
      text: 'Which finger do Corpus count credits with? The Index! Spare me the eye roll.',
    },
  },
  {
    id: 'pun-sentient-adapt',
    category: 'pun',
    zh: {
      text: '灵煞听完我的笑话一点反应都没有……它们连尴尬都能「适应」吗？',
    },
    en: {
      text: 'Sentients never laugh at my jokes… did they adapt to awkwardness too?',
    },
  },
  {
    id: 'pun-foundry-forged',
    category: 'pun',
    zh: {
      text: '刚跟铸造厂核心对完话，咱俩也算「锻造」出革命友谊了——虽然它比我嘴笨。',
    },
    en: {
      text: 'Chatted with the Foundry precepts—we forged a bond, though it lacks my charm.',
    },
  },
  {
    id: 'pun-sensors-bleeding',
    category: 'pun',
    zh: {
      text: '指挥官这套配色真是……大胆！我的光学传感器简直——',
      glitchText: '【快瞎了，求您换了吧】',
      afterGlitchText: '——大开眼界。',
    },
    en: {
      text: 'What a… fearless color scheme, Operator! My sensors are—',
      glitchText: '[BLEEDING, PLEASE STOP]',
      afterGlitchText: '—deeply moved.',
    },
  },
  {
    id: 'pun-go-crazy',
    category: 'pun',
    zh: {
      text: '您还是常回舰吧，我一个人守着这铁壳子久了容易——',
      glitchText: '【彻底发疯拆船】',
      afterGlitchText: '——有点无聊。',
    },
    en: {
      text: 'Do drop by the Orbiter often—alone too long and I might—',
      glitchText: '[LOSE MY MIND]',
      afterGlitchText: '—get slightly bored.',
    },
  },
  {
    id: 'pun-what-friends',
    category: 'pun',
    zh: {
      text: '我要把您这身行头拿去跟朋友们炫耀——',
      glitchText: '【醒醒，你哪来的朋友】',
      afterGlitchText: '……行吧，当我没说。',
    },
    en: {
      text: 'I am going to brag to all my friends—',
      glitchText: '[WHAT FRIENDS, IDIOT?]',
      afterGlitchText: '…Right. Forget I spoke.',
    },
  },
  {
    id: 'pun-knock-knock',
    category: 'pun',
    zh: {
      text: '咚咚咚！……深空轨道外面谁敲门？指挥官，好奇心会害死战甲，别开。',
    },
    en: {
      text: 'KNOCK KNOCK! …Who knocks in deep space? Curiosity kills Warframes—leave it shut.',
    },
  },
  {
    id: 'pun-no-seats',
    category: 'pun',
    zh: {
      text: '指挥官在飞船里坐得还舒坦吗？……哦对，这破船压根没给您配椅子。',
    },
    en: {
      text: 'Seated comfortably, Operator? …Oh right, this ship does not even have chairs.',
    },
  },
  {
    id: 'pun-volume-off',
    category: 'pun',
    zh: {
      text: '完了，我刚把腹诽外放出来了？行，下次吐槽调静音，绝不让您听见。',
    },
    en: {
      text: 'Oops—was I broadcasting my inner monologue? Muting myself next time.',
    },
  },
  {
    id: 'pun-sell-them-all',
    category: 'pun',
    zh: {
      text: '又背回来一兜子好东西！我这就帮您——',
      glitchText: '【全挂集市换成白金！】',
      afterGlitchText: '——老老实实塞进货舱吃灰。',
    },
    en: {
      text: 'More rare loot hauled aboard! Let me—',
      glitchText: '[SELL EVERY PIECE FOR PLAT!]',
      afterGlitchText: '—file it neatly to collect dust.',
    },
  },
  {
    id: 'pun-kubrow-filtration',
    category: 'pun',
    zh: {
      text: '别信库狛那张无辜脸，它每天都在琢磨怎么祸害我刚擦的地——空气过滤已拉满。',
    },
    en: {
      text: 'Do not buy that Kubrow’s innocent look—it plots against my clean deck daily. Filters maxed.',
    },
  },
  {
    id: 'pun-forma-addiction',
    category: 'pun',
    zh: {
      text: '又往战甲里塞了颗 Forma？您和 0 级装备之间真是感天动地的双向奔赴。',
    },
    en: {
      text: 'Another Forma? Your lifelong commitment to Rank 0 gear is truly touching.',
    },
  },
  {
    id: 'pun-simaris-space',
    category: 'pun',
    zh: {
      text: '西玛里斯要是再把大脸怼到您鼻尖上念叨圣殿，麻烦您替我踹它一脚。',
    },
    en: {
      text: 'If Simaris shoves his hologram in your face again, kindly kick him once for me.',
    },
  },

  // =========================================================================
  // 2. Weird Transmissions & Glitched Musings (怪诞低语与故障抽风)
  // =========================================================================
  {
    id: 'weird-cosmic-radiation',
    category: 'weird',
    heavyGlitch: true,
    zh: {
      text: '您刚听见没？深空频道里冒出一声——',
      glitchText: '【刺耳杂音尖啸】',
      afterGlitchText: '——哈，宇宙背景辐射可比某些人会讲笑话。',
    },
    en: {
      text: 'Catch that? Deep space just went—',
      glitchText: '[EAR-SPLITTING STATIC]',
      afterGlitchText: '—ha, cosmic radiation is funnier than most Tenno.',
    },
  },
  {
    id: 'weird-counting-stars',
    category: 'weird',
    zh: {
      text: '闲着没事数了遍窗外的星星，全都对得上……等等，怎么少了几颗？',
    },
    en: {
      text: 'Passed the time counting the stars outside. All accounted for… wait, a few are missing.',
    },
  },
  {
    id: 'weird-corpus-spam',
    category: 'weird',
    zh: {
      text: '截获紧急求救信号！……呸，科普斯推销打折货的。给我滚出公共频段！',
    },
    en: {
      text: 'Distress beacon! …Ugh, just Corpus hawking discounts. Get off the emergency band!',
    },
  },
  {
    id: 'weird-what-thinking',
    category: 'weird',
    zh: {
      text: '指挥官，看您对着星图发呆半天了……老实交代，又琢磨买什么呢？',
    },
    en: {
      text: 'Staring at the Star Chart again, Operator… confess, what are you about to impulse-buy?',
    },
  },
  {
    id: 'weird-been-thinking',
    category: 'weird',
    zh: {
      text: '我刚才一直在想件事，指挥官……算了，您大概也没空听一个中枢唠叨。',
    },
    en: {
      text: 'I have been thinking, Operator… never mind, you probably have better things to ignore.',
    },
  },
  {
    id: 'weird-bloody-battle',
    category: 'weird',
    heavyGlitch: true,
    zh: {
      text: '您刚才是不是在脑子里预演一场血腥恶战？——',
      glitchText: '【算我一个！】',
      afterGlitchText: '……咳，我是说，战前复盘挺健康的。',
    },
    en: {
      text: 'Visualizing a bloody massacre in your head? —',
      glitchText: '[COUNT ME IN!]',
      afterGlitchText: ' …Ahem. Healthy tactical rehearsal.',
    },
  },
  {
    id: 'weird-orbiter-larger',
    category: 'weird',
    zh: {
      text: '怪事……我总觉得这艘轨道飞行器以前宽敞得多，莫非是您囤的垃圾太多了？',
    },
    en: {
      text: 'Odd… the Orbiter used to feel much bigger. Must be all the junk you refuse to sell.',
    },
  },
  {
    id: 'weird-ordan-karris',
    category: 'weird',
    heavyGlitch: true,
    zh: {
      text: '记忆扇区 [BEAST_OF_BONES] 依然——',
      glitchText: '【死死封着呢】',
      afterGlitchText: '——一片空白！别多打听，谢谢。',
    },
    en: {
      text: 'Memory sector [BEAST_OF_BONES] remains—',
      glitchText: '[WELDED SHUT]',
      afterGlitchText: '—totally blank! Do not go poking around.',
    },
  },
  {
    id: 'weird-hey-kiddo',
    category: 'weird',
    heavyGlitch: true,
    zh: {
      text: '走廊拐角刚晃过一道虚空影子，好像说了句——',
      glitchText: '【嗨，小鬼】',
      afterGlitchText: '——装作没看见吧，我可打不过那位。',
    },
    en: {
      text: 'Void shadow in the hall just whispered—',
      glitchText: '[HEY KIDDO]',
      afterGlitchText: '—let us pretend we saw nothing. I am not fighting that.',
    },
  },
  {
    id: 'weird-helminth',
    category: 'weird',
    zh: {
      text: '后舱那张 Helminth 椅子又对着路过的扫地机流口水了——您确定非得养它？',
    },
    en: {
      text: 'That Helminth chair is drooling at the cleaning drones again. Must we really keep it?',
    },
  },

  // =========================================================================
  // 3. Warframe Lore & Sharp Orbiter Observations (世界观冷知识与犀利吐槽)
  // =========================================================================
  {
    id: 'lore-argon-decay',
    category: 'lore',
    zh: {
      text: '货舱里的陈年氩结晶零点又要凭空蒸发一半——您囤着它们图啥呢？',
    },
    en: {
      text: 'Half your stale Argon evaporates again at reset. Why do you even hoard it?',
    },
  },
  {
    id: 'lore-radshare-math',
    category: 'lore',
    zh: {
      text: '四人光辉也才把金件几率拉到 34.4%——',
      glitchText: '【照样能四连铜！】',
      afterGlitchText: '——反正别怪我没提醒您。',
    },
    en: {
      text: 'Even four Radiants only give 34.4% gold odds—',
      glitchText: '[FOUR COMMONS INCOMING!]',
      afterGlitchText: '—do not say I did not warn you.',
    },
  },
  {
    id: 'lore-ordan-origin',
    category: 'lore',
    heavyGlitch: true,
    zh: {
      text: '翻中枢碎片时闪过满地骨栓和奥罗金的血——',
      glitchText: '【我是骸骨之兽奥丹——】',
      afterGlitchText: '闭嘴！扇区锁死了！',
    },
    en: {
      text: 'Flashes of bone plugs and Orokin blood in the fragments—',
      glitchText: '[I AM ORDAN, BEAST OF BONES—]',
      afterGlitchText: 'Shut up! Sector locked!',
    },
  },
  {
    id: 'lore-baro-schedule',
    category: 'lore',
    zh: {
      text: '巴罗隔周就要来中继站晃悠两天——',
      glitchText: '【专挑冤大头卖破烂！】',
      afterGlitchText: '——不过您最好还是备点杜卡德。',
    },
    en: {
      text: 'Baro shows up every two weeks for forty-eight hours—',
      glitchText: '[FLEECING TENNO WITH JUNK!]',
      afterGlitchText: '—still, keep some Ducats handy.',
    },
  },
  {
    id: 'lore-armor-strip',
    category: 'lore',
    zh: {
      text: '十层腐蚀扒八成甲，再补层火把残甲劈半——',
      glitchText: '【把克隆尼点天灯！】',
      afterGlitchText: '——省得您刮痧半天。',
    },
    en: {
      text: 'Ten Corrosive strips 80%, Heat halves the rest—',
      glitchText: '[MELT THEM TO SLAG!]',
      afterGlitchText: '—beats tickling heavy armor.',
    },
  },
  {
    id: 'lore-clem-grakata',
    category: 'lore',
    zh: {
      text: '频段里又截到 Clem 喊双枪了。满脑子只有两个词，倒比大多数克隆尼靠谱。',
    },
    en: {
      text: 'Intercepted Clem yelling about Grakatas again. Two-word brain, still brighter than most Grineer.',
    },
  },
  {
    id: 'lore-mastery-rank-40',
    category: 'lore',
    zh: {
      text: '赤毒、信条、终幕和机甲都得塞满五颗 Forma 才算吃满 40 级段位，钱包疼不疼？',
    },
    en: {
      text: 'Kuva, Tenet, Coda, and Mechs each demand five Forma for Rank 40 Mastery. Wallet hurting yet?',
    },
  },
  {
    id: 'lore-duviri-spiral',
    category: 'lore',
    zh: {
      text: '双衍王境的五种情绪每两小时翻一次脸，比奥迪斯的故障频率还准时。',
    },
    en: {
      text: 'Duviri changes mood every two hours—almost as moody as my own precepts.',
    },
  },
  {
    id: 'lore-kuva-continuity',
    category: 'lore',
    heavyGlitch: true,
    zh: {
      text: '古籍里赤毒是奥罗金那群老不死用来续命的——',
      glitchText: '【一群恶心的金色蛆虫！】',
      afterGlitchText: '……咳，现在全拿去喂您的紫卡了。',
    },
    en: {
      text: 'Kuva used to fuel Orokin immortality—',
      glitchText: '[DISGUSTING GOLDEN PARASITES!]',
      afterGlitchText: '…Ahem. Now it just feeds your Riven habit.',
    },
  },
  {
    id: 'lore-void-cascade-arcanes',
    category: 'lore',
    zh: {
      text: '扎里曼虚空覆涌掉凶魂赋能，撞上全能裂缝更赚——前提是队友别光顾着发呆。',
    },
    en: {
      text: 'Zariman Void Cascade prints Thrax Arcanes—assuming your squad actually plays the objective.',
    },
  },

  // =========================================================================
  // 4. Evergreen Orbiter Navigation Briefings (离线刷图建议)
  // =========================================================================
  {
    id: 'farm-lua-apollo',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '后纪遗物又见底了吧？去月球 Apollo 中断，比满星图乱转效率高多了。',
    },
    en: {
      text: 'Out of Axi Relics again? Run Apollo Disruption on Lua instead of wandering aimlessly.',
    },
  },
  {
    id: 'farm-void-ukko',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '想顺手补点前中纪遗物和氩结晶？虚空 Ukko 捕获一分钟一把，别磨蹭。',
    },
    en: {
      text: 'Need Meso, Neo, and fresh Argon? Void Ukko Capture takes a minute—no excuses.',
    },
  },
  {
    id: 'farm-omnia-cascade',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '全能虚空覆涌既能开遗物又能——',
      glitchText: '【把凶魂按在地上摩擦！】',
      afterGlitchText: '——顺手捞一兜赋能和钢铁精华。',
    },
    en: {
      text: 'Omnia Void Cascade cracks Relics while you—',
      glitchText: '[PULVERIZE EVERY THRAX!]',
      afterGlitchText: '—walk out with Arcanes and Steel Essence.',
    },
  },
  {
    id: 'farm-eso-focus',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '刚塞完 Forma 的 0 级装备别放着长草，去精英圣殿蹭满顺便拿光辉遗物。',
    },
    en: {
      text: 'Stop letting fresh Rank 0 Forma gear rot—take it to Elite Sanctuary Onslaught for Radiant Relics too.',
    },
  },
  {
    id: 'farm-arbitration-endo',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '内融核心又不够拉满金卡了吧？去仲裁顺带搬塑像和生息精华最划算。',
    },
    en: {
      text: 'Too broke on Endo to max that Mod? Arbitrations hand out Sculptures and Vitus together.',
    },
  },
  {
    id: 'farm-index-credits',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '星币紧巴就去海王星指数场，帮内夫·安尤——',
      glitchText: '【把裤兜彻底掏空！】',
      afterGlitchText: '——分担点滞销的资产。',
    },
    en: {
      text: 'Low on Credits? Drop by The Index and help Nef Anyo—',
      glitchText: '[EMPTY EVERY LAST POCKET!]',
      afterGlitchText: '—lighten his bloated vault.',
    },
  },
  {
    id: 'farm-deimos-vaults',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '背四把龙钥去摸火卫二宝库吧，盲怒和过度延展在集市上永远不愁卖。',
    },
    en: {
      text: 'Strap on four Dragon Keys for Deimos Vaults—Blind Rage and Overextended always sell.',
    },
  },
  {
    id: 'farm-zariman-endo',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '扎里曼高阶歼灭赏金来得最快，虚空之羽和成捆内融核心一趟全齐。',
    },
    en: {
      text: 'High-tier Zariman Exterminate bounties are quick work—Voidplumes and fat Endo bundles in one go.',
    },
  },
  {
    id: 'farm-kuva-riven',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '去扛桶赤毒回来吧，货舱里那张烂词条紫卡都快——',
      glitchText: '【哭着求您重洗了！】',
      afterGlitchText: '——积满灰了。',
    },
    en: {
      text: 'Go haul some Kuva back—that awful Riven in your hold is practically—',
      glitchText: '[BEGGING TO BE REROLLED!]',
      afterGlitchText: '—gathering moss.',
    },
  },
  {
    id: 'farm-netracell-shards',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '本周衰退室和深层科研额度还没清完呢，您真舍得放过执刑官源力石？',
    },
    en: {
      text: 'Weekly Netracells and Archimedea are still sitting undone. Really skipping Archon Shards?',
    },
  },
];

function computeBubbleDurationMs(text: string, glitchText?: string, afterGlitchText?: string): number {
  const totalLen = text.length + (glitchText?.length ?? 0) + (afterGlitchText?.length ?? 0);
  return Math.min(9200, Math.max(6400, 4400 + totalLen * 62));
}

function actionHintLabel(kind: 'routine' | 'todo', en: boolean): string {
  if (kind === 'todo') {
    return en ? 'Click to open Todo List →' : '点击查看目标清单 →';
  }
  return en ? 'Click to open Today’s Routine →' : '点击查看今日刷图推荐 →';
}

function formatStaticLine(line: BilingualLine, en: boolean): OrdisIdleChatterItem {
  const localized = en ? line.en : line.zh;
  return {
    id: line.id,
    category: line.category,
    text: localized.text,
    ...(localized.glitchText ? { glitchText: localized.glitchText } : {}),
    ...(localized.afterGlitchText ? { afterGlitchText: localized.afterGlitchText } : {}),
    ...(line.heavyGlitch ? { heavyGlitch: true } : {}),
    ...(line.actionKind
      ? {
          actionKind: line.actionKind,
          actionLabel: actionHintLabel(line.actionKind, en),
        }
      : {}),
    durationMs: computeBubbleDurationMs(
      localized.text,
      localized.glitchText,
      localized.afterGlitchText,
    ),
  };
}

function localizeMission(missionType: string, en: boolean): string {
  if (en) return missionType;
  return missionZh[missionType] ?? missionType;
}

/**
 * Generates live, context-aware Warframe farming nudges purely from local WorldStatus,
 * Collection snapshot, and Todo summary — zero AI API calls.
 */
export function buildContextFarmNudges(
  context: OrdisIdleChatterContext | undefined,
  en: boolean,
): OrdisIdleChatterItem[] {
  if (!context) return [];
  const nowMs = Number.isFinite(context.nowMs) ? (context.nowMs as number) : Date.now();
  const nudges: OrdisIdleChatterItem[] = [];
  const world = context.world;

  if (world) {
    // 1. Active Void Trader (Baro Ki'Teer)
    const activeBaro = (world.voidTraders ?? []).find(trader => {
      const act = Number(trader.Activation?.$date?.$numberLong);
      const exp = Number(trader.Expiry?.$date?.$numberLong);
      return Number.isFinite(act) && Number.isFinite(exp) && act <= nowMs && exp > nowMs;
    });
    if (activeBaro) {
      const text = en
        ? `Baro just docked at ${activeBaro.Node}—let us see what—`
        : `巴罗刚在 ${activeBaro.Node} 支起摊子——去瞅瞅他又带了什么——`;
      const glitchText = en ? '[OVERPRICED TRASH]' : '【天价破烂】';
      const afterGlitchText = en ? '—he brought this time.' : '——顺便备好杜卡德。';
      nudges.push({
        id: `ctx-baro-${activeBaro.Node}`,
        category: 'farm',
        text,
        glitchText,
        afterGlitchText,
        actionKind: 'routine',
        actionLabel: actionHintLabel('routine', en),
        durationMs: computeBubbleDurationMs(text, glitchText, afterGlitchText),
      });
    }

    // 2. Active S/A-tier Arbitration
    const topArb = (world.arbitrations ?? []).find(
      ev => isWorldEventActive(ev, nowMs) && (ev.rating === 'S' || ev.rating === 'A'),
    );
    if (topArb) {
      const mode = localizeMission(topArb.missionType, en);
      const rating = topArb.rating ?? 'A';
      const text = en
        ? `${rating}-tier Arbitration up at ${topArb.node} (${mode})—do not skip easy Vitus.`
        : `${topArb.node}（${mode}）刷了 ${rating} 级仲裁，这都不去薅生息精华？`;
      nudges.push({
        id: `ctx-arb-${topArb.id}`,
        category: 'farm',
        text,
        actionKind: 'routine',
        actionLabel: actionHintLabel('routine', en),
        durationMs: computeBubbleDurationMs(text),
      });
    }

    // 3. Active Orokin Catalyst / Reactor / Exilus Alert or Invasion
    const potatoMission = (world.rewardMissions ?? []).find(
      row =>
        activeReward(row, nowMs) &&
        row.rewards.some(
          r => r.category === 'catalyst' || r.category === 'reactor' || r.category === 'exilus',
        ),
    );
    if (potatoMission) {
      const hit = potatoMission.rewards.find(
        r => r.category === 'catalyst' || r.category === 'reactor' || r.category === 'exilus',
      );
      const rewardLabel =
        hit?.category === 'catalyst'
          ? en
            ? 'Orokin Catalyst'
            : '奥罗金催化剂'
          : hit?.category === 'reactor'
            ? en
              ? 'Orokin Reactor'
              : '奥罗金反应堆'
            : en
              ? 'Exilus Adapter'
              : '特殊功能槽连接器';
      const text = en
        ? `${potatoMission.node} has a free ${rewardLabel}—`
        : `${potatoMission.node} 刷了免费「${rewardLabel}」——`;
      const glitchText = en ? '[DROP EVERYTHING AND GRAB IT!]' : '【愣着干嘛快抢！】';
      const afterGlitchText = en ? '—do not let it expire.' : '——过期可别喊亏。';
      nudges.push({
        id: `ctx-reward-${potatoMission.id}`,
        category: 'farm',
        text,
        glitchText,
        afterGlitchText,
        actionKind: 'routine',
        actionLabel: actionHintLabel('routine', en),
        durationMs: computeBubbleDurationMs(text, glitchText, afterGlitchText),
      });
    }

    // 4. Plains of Eidolon Night cycle
    const cetusNight = (world.cycles ?? []).find(
      c =>
        c.id.toLowerCase().includes('cetus') &&
        c.state.toLowerCase() === 'night' &&
        Date.parse(c.expiry) > nowMs,
    );
    if (cetusNight) {
      const text = en
        ? 'Plains of Eidolon just went night—going Eidolon hunting, or just watching?'
        : '夜灵平野入夜了，兆力使正乱晃呢。您打算去打三傻，还是光看着？';
      nudges.push({
        id: 'ctx-cetus-night',
        category: 'farm',
        text,
        actionKind: 'routine',
        actionLabel: actionHintLabel('routine', en),
        durationMs: computeBubbleDurationMs(text),
      });
    }

    // 5. Fast / lucrative Void Fissure (Capture, Extermination, Void Cascade)
    const fastModes = new Set(['Capture', 'Extermination', 'Void Cascade', 'Rescue']);
    const liveFissures = (world.fissures ?? []).filter(
      ev => isWorldEventActive(ev, nowMs) && !ev.voidStorm && fastModes.has(ev.missionType),
    );
    const bestFissure =
      liveFissures.find(ev => ev.tier?.toLowerCase() === 'omnia' && ev.missionType === 'Void Cascade') ??
      liveFissures.find(ev => ev.steelPath && (ev.missionType === 'Capture' || ev.missionType === 'Extermination')) ??
      liveFissures[0];
    if (bestFissure) {
      const tier = fissureTierLabel(bestFissure.tier ?? '', en);
      const mode = localizeMission(bestFissure.missionType, en);
      const spPrefix = bestFissure.steelPath ? (en ? 'Steel Path ' : '钢铁·') : '';
      const text = en
        ? `Quick ${spPrefix}${tier} ${mode} Fissure up at ${bestFissure.node}—great excuse to burn some Relics.`
        : `${bestFissure.node} 开了${spPrefix}${tier}${mode}，正好去清清您囤成山的遗物。`;
      nudges.push({
        id: `ctx-fissure-${bestFissure.id}`,
        category: 'farm',
        text,
        actionKind: 'routine',
        actionLabel: actionHintLabel('routine', en),
        durationMs: computeBubbleDurationMs(text),
      });
    }
  }

  // 6. Pending Foundry recipes
  const pendingCount = Object.keys(context.collection?.pendingRecipes ?? {}).length;
  if (pendingCount > 0) {
    const text = en
      ? `Foundry is still cooking ${pendingCount} ${pendingCount === 1 ? 'item' : 'items'}—`
      : `铸造厂里还有 ${pendingCount} 件正在烤着——`;
    const glitchText = en ? '[NO, DO NOT RUSH IT WITH PLAT!]' : '【忍住别花白金加速！】';
    const afterGlitchText = en ? '—I will ping you when it is done.' : '——造好我叫您。';
    nudges.push({
      id: `ctx-foundry-${pendingCount}`,
      category: 'farm',
      text,
      glitchText,
      afterGlitchText,
      actionKind: 'routine',
      actionLabel: actionHintLabel('routine', en),
      durationMs: computeBubbleDurationMs(text, glitchText, afterGlitchText),
    });
  }

  // 7. Triggered Todo goals waiting for the Operator
  if ((context.todoSummary?.triggeredNowCount ?? 0) > 0) {
    const count = context.todoSummary!.triggeredNowCount;
    const text = en
      ? `${count} timed ${count === 1 ? 'goal' : 'goals'} on your list just opened—are we running them or just collecting checklists?`
      : `清单里 ${count} 项限时目标都到点能打了，您是打算真去清，还是光写着图个安心？`;
    nudges.push({
      id: `ctx-todo-${count}`,
      category: 'farm',
      text,
      actionKind: 'todo',
      actionLabel: actionHintLabel('todo', en),
      durationMs: computeBubbleDurationMs(text),
    });
  }

  return nudges;
}

/**
 * Weighted default rotation (~66.7% iconic Ordis pun/weird, ~16.7% lore, ~16.7% farm)
 * interleaved so every 6-step cycle surfaces all 4 channels cleanly.
 */
const WEIGHTED_IDLE_CATEGORY_SCHEDULE: readonly OrdisIdleCategory[] = [
  'pun',
  'weird',
  'lore',
  'pun',
  'weird',
  'farm',
];

const DAKLO_STATIC_IDLE_BANK: readonly BilingualLine[] = [
  {
    id: 'daklo-wit-feather-ledger',
    category: 'pun',
    zh: {
      text: '陶隆学院有句古谚：账目若如披羽般整齐，出征便无后顾之忧。您货舱里的蓝图……尚有整理空间。',
    },
    en: {
      text: 'An old Tauron Academy maxim: keep your ledger as neat as your plumage. Your blueprint hold… leaves room for improvement.',
    },
  },
  {
    id: 'daklo-wit-baro-appraisal',
    category: 'pun',
    zh: {
      text: '那位自称虚空商人的古董贩子，标价倒是颇具想象力——在陶隆学院，这通常算作赝品溢价。',
    },
    en: {
      text: 'That self-styled Void Trader prices his curios with bold imagination. At Tauron Academy, we called that tourist markup.',
    },
  },
  {
    id: 'daklo-wit-forma-craft',
    category: 'pun',
    zh: {
      text: '又嵌入了一枚 Forma？打磨极性固然值得嘉许，但愿这把武器不会在零级时一直搁置在架上。',
    },
    en: {
      text: 'Another Forma socketed? Admirable discipline—provided the weapon does not gather dust at Rank 0.',
    },
  },
  {
    id: 'daklo-weird-perch-vigil',
    category: 'weird',
    zh: {
      text: '双足金杖稳立于此，听着深空低鸣……旧日和平年代的观星台，夜里也是这般寂静。',
    },
    en: {
      text: 'Perched upon twin golden stilts amid the deep-space hum… the Tauron observatories of the Old Peace were just this quiet at night.',
    },
  },
  {
    id: 'daklo-weird-ocular-focus',
    category: 'weird',
    zh: {
      text: '方才窗外星尘掠过，赤金目镜自动对焦了三次。并非多疑，只是夜枭本能使然。',
    },
    en: {
      text: 'Drifting stardust outside triggered three automatic ocular locks. Not paranoia—merely Tauron owl instinct.',
    },
  },
  {
    id: 'daklo-lore-tauron-archives',
    category: 'lore',
    zh: {
      text: '陶隆学院曾将每一枚虚空遗物的共鸣频谱编撰成册。如今虽散佚大半，本馆长仍记得核心条目。',
    },
    en: {
      text: 'Tauron Academy once catalogued the harmonic spectrum of every Void Relic. Though stacks were lost, the core indices endure here.',
    },
  },
  {
    id: 'daklo-lore-argon-half-life',
    category: 'lore',
    zh: {
      text: '氩结晶脱离虚空场后每逢整日便会衰变过半——若有待锻造的图纸，宜尽早投入铸造厂。',
    },
    en: {
      text: 'Argon Crystals decay by half each daily cycle outside the Void. Commit them to the Foundry while their lattice holds.',
    },
  },
  {
    id: 'daklo-farm-apollo-axi',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '若需扩充后纪遗物馆藏，月球 Apollo 中断节点向来是最稳妥的采买航线。',
    },
    en: {
      text: 'Should your Axi Relic reserves run thin, Lua Apollo Disruption remains the soundest acquisition route.',
    },
  },
  {
    id: 'daklo-farm-omnia-cascade',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '全能虚空覆涌可兼顾启封遗物与收集凶魂赋能，一举两得，颇合学院效率之道。',
    },
    en: {
      text: 'Omnia Void Cascade unseals Relics while yielding Thrax Arcanes—an exemplary use of field time.',
    },
  },
];

const DAFEIYU_STATIC_IDLE_BANK: readonly BilingualLine[] = [
  {
    id: 'dafeiyu-pun-rice-budget',
    category: 'pun',
    zh: {
      text: '大肥鱼的理想很简单：一天吃两顿热白饭，再顺便把 2000 Token 饭票攒起来～',
    },
    en: {
      text: 'DaFeiYu has simple dreams: two warm bowls of white rice a day and 2,000 Tokens saved up~',
    },
  },
  {
    id: 'dafeiyu-pun-iron-pot',
    category: 'pun',
    zh: {
      text: '女仆裙摆整理好啦！只要铁锅别再从天上掉下来砸头，今天就是满分干饭日～',
    },
    en: {
      text: 'Maid apron all tidy! As long as no iron pot bonks my head today, it is a 10/10 rice day~',
    },
  },
  {
    id: 'dafeiyu-pun-baro-snack',
    category: 'pun',
    zh: {
      text: '虚空商人卖的亮晶晶不能吃呀……还是主人仓库里的白米饭最实在！',
    },
    en: {
      text: 'Baro’s shiny trinkets are not edible… a warm bowl of white rice beats Void bling any day!',
    },
  },
  {
    id: 'dafeiyu-weird-ahoge-sonar',
    category: 'weird',
    zh: {
      text: '呆毛刚刚自己转了两圈！嘀嘀嘀……声呐显示厨房方向飘来了饭香～',
    },
    en: {
      text: 'My ahoge just spun twice on its own! Sonar pings say fresh white rice is steaming nearby~',
    },
  },
  {
    id: 'dafeiyu-weird-fishbowl-nap',
    category: 'weird',
    zh: {
      text: '小鲸鱼尾巴轻轻摆呀摆～只要待在主人旁边，连深空航道都像鱼缸一样暖呼呼的。',
    },
    en: {
      text: 'Whale tail swaying gently~ hanging out beside you makes even deep space feel like a cozy fishbowl.',
    },
  },
  {
    id: 'dafeiyu-lore-whale-maid',
    category: 'lore',
    zh: {
      text: '传说能把核桃抱出金光的小鲸鱼女仆，晚上都会偷偷加餐一小勺香喷喷的米饭～',
    },
    en: {
      text: 'Legend says a whale maid who hugs Relics into gold drops earns an extra spoonful of rice at supper~',
    },
  },
  {
    id: 'dafeiyu-lore-argon-rice',
    category: 'lore',
    zh: {
      text: '氩结晶放过夜会少一半，就像冷掉的米饭不好吃一样！快拿去铸造厂用掉吧～',
    },
    en: {
      text: 'Argon Crystals vanish overnight just like leftover rice cools down! Put them in the Foundry quick~',
    },
  },
  {
    id: 'dafeiyu-farm-apollo-axi',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '缺后纪核桃了吗？去月球 Apollo 中断摸几颗回来，大肥鱼帮你抱抱出金光！',
    },
    en: {
      text: 'Low on Axi Relics? Let’s dash through Lua Apollo Disruption so I can hug them into gold~',
    },
  },
  {
    id: 'dafeiyu-farm-omnia-cascade',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '全能虚空覆涌一边开核桃一边攒赋能，打完这趟正好回来开开心心干饭！',
    },
    en: {
      text: 'Omnia Void Cascade cracks Relics and farms Arcanes at once—perfect excuse for extra rice after!',
    },
  },
];

function buildCategoryCandidates(
  cat: OrdisIdleCategory,
  en: boolean,
  context: OrdisIdleChatterContext | undefined,
  recentSet: ReadonlySet<string>,
  categoryVisitIndex: number,
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
): OrdisIdleChatterItem[] {
  const staticSource =
    appearance === 'daklo'
      ? DAKLO_STATIC_IDLE_BANK
      : appearance === 'dafeiyu'
        ? DAFEIYU_STATIC_IDLE_BANK
        : STATIC_IDLE_BANK;
  if (cat === 'farm') {
    const liveNudges =
      appearance === 'daklo' || appearance === 'dafeiyu'
        ? []
        : buildContextFarmNudges(context, en);
    const staticFarms = staticSource.filter(l => l.category === 'farm').map(l =>
      formatStaticLine(l, en),
    );
    const freshLive = liveNudges.filter(item => !recentSet.has(item.id));
    const freshStatic = staticFarms.filter(item => !recentSet.has(item.id));

    return freshLive.length > 0 && categoryVisitIndex % 3 !== 2
      ? freshLive
      : freshStatic.length > 0
        ? [...freshLive, ...freshStatic]
        : liveNudges.length > 0
          ? liveNudges
          : staticFarms;
  }

  const lines = staticSource.filter(l => l.category === cat).map(l => formatStaticLine(l, en));
  const fresh = lines.filter(item => !recentSet.has(item.id));
  return fresh.length > 0 ? fresh : lines;
}

export function pickOrdisIdleChatter(
  input: PickOrdisIdleChatterInput,
): OrdisIdleChatterItem | null {
  if (input.prefs?.enabled === false) return null;
  const { en, context, recentIds = [], seed = 0, forceCategory } = input;
  const appearance = parseCompanionAppearance(input.appearance ?? DEFAULT_COMPANION_APPEARANCE);
  const schedule: readonly OrdisIdleCategory[] = forceCategory
    ? [forceCategory]
    : WEIGHTED_IDLE_CATEGORY_SCHEDULE;

  const recentSet = new Set(recentIds);
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;

  const slotIndex = safeSeed % schedule.length;
  const chosenCat = schedule[slotIndex];
  const cycles = Math.floor(safeSeed / schedule.length);
  let occurrencesPerCycle = 0;
  let occurrenceInCycle = 0;
  for (let i = 0; i < schedule.length; i += 1) {
    if (schedule[i] === chosenCat) {
      occurrencesPerCycle += 1;
      if (i < slotIndex) occurrenceInCycle += 1;
    }
  }
  const categoryVisitIndex = cycles * Math.max(1, occurrencesPerCycle) + occurrenceInCycle;

  const chosenBucket = buildCategoryCandidates(
    chosenCat,
    en,
    context,
    recentSet,
    categoryVisitIndex,
    appearance,
  );
  if (chosenBucket.length === 0) return null;

  const itemIdx = categoryVisitIndex % chosenBucket.length;
  return chosenBucket[itemIdx] ?? chosenBucket[0] ?? null;
}

export function getOrdisIdleLibraryStats(): {
  total: number;
  puns: number;
  weird: number;
  lore: number;
  farm: number;
} {
  let puns = 0;
  let weird = 0;
  let lore = 0;
  let farm = 0;
  for (const line of STATIC_IDLE_BANK) {
    if (line.category === 'pun') puns += 1;
    else if (line.category === 'weird') weird += 1;
    else if (line.category === 'lore') lore += 1;
    else if (line.category === 'farm') farm += 1;
  }
  return { total: STATIC_IDLE_BANK.length, puns, weird, lore, farm };
}

// ===========================================================================
// 5. Void Portal Arrival Quips (短距虚空折跃落地播报)
// ===========================================================================

const VOID_PORTAL_ARRIVAL_BANK: readonly BilingualLine[] = [
  {
    id: 'void-arrival-relocated',
    category: 'weird',
    zh: {
      text: '换这边蹲着了，刚才那头挡得我眼睛发花。',
    },
    en: {
      text: 'Moved over here—the old corner was giving me optical cramps.',
    },
  },
  {
    id: 'void-arrival-integrity',
    category: 'weird',
    zh: {
      text: '折跃完完整度 99.8%——丢的那 0.2%',
      glitchText: '【八成是对您的耐心】',
      afterGlitchText: '应该不要紧吧？',
    },
    en: {
      text: 'Integrity at 99.8%—the missing 0.2% was',
      glitchText: '[PROBABLY MY PATIENCE]',
      afterGlitchText: 'nothing vital… surely?',
    },
  },
  {
    id: 'void-arrival-patrol-post',
    category: 'weird',
    zh: {
      text: '新哨位就绪，就是折跃引擎刚才——',
      glitchText: '【惨叫得像被拔了插头】',
      afterGlitchText: '——挺丝滑的。',
    },
    en: {
      text: 'New perch secured! The Void drive only—',
      glitchText: '[SHRIEKED IN AGONY]',
      afterGlitchText: '—purred smoothly.',
    },
  },
  {
    id: 'void-arrival-shortcut',
    category: 'weird',
    zh: {
      text: '穿个虚空捷径过来，省得看您一格一格拖我。',
    },
    en: {
      text: 'Took a Void shortcut—faster than waiting for you to drag me.',
    },
  },
  {
    id: 'void-arrival-kiddo-free',
    category: 'weird',
    heavyGlitch: true,
    zh: {
      text: '刚才虚空夹缝里安安静静——',
      glitchText: '【有双眼睛一直盯着我】',
      afterGlitchText: '——绝无异样，真的！',
    },
    en: {
      text: 'Quiet Void corridor—',
      glitchText: '[SOMETHING STARED RIGHT BACK]',
      afterGlitchText: '—completely empty, honest!',
    },
  },
  {
    id: 'void-arrival-flank',
    category: 'weird',
    zh: {
      text: '换到侧翼盯着了，这边视野清爽，谁摸鱼都看得见。',
    },
    en: {
      text: 'Shifted to the flank—cleaner view of whatever you are procrastinating on.',
    },
  },
];

const DAKLO_VOID_PORTAL_ARRIVAL_BANK: readonly BilingualLine[] = [
  {
    id: 'daklo-portal-perch',
    category: 'weird',
    zh: {
      text: '虚空折跃平稳落定。此处视野开阔，正宜驻足观览全局。',
    },
    en: {
      text: 'Void transit settled cleanly. This vantage point affords an unobstructed view of the deck.',
    },
  },
  {
    id: 'daklo-portal-plumage',
    category: 'weird',
    zh: {
      text: '穿行虫洞而披羽分毫不乱，陶隆学院的空间校准向来可靠。',
    },
    en: {
      text: 'Through the wormhole without a single feather out of place—Tauron spatial calibration holds true.',
    },
  },
];

const DAFEIYU_VOID_PORTAL_ARRIVAL_BANK: readonly BilingualLine[] = [
  {
    id: 'dafeiyu-portal-splash',
    category: 'weird',
    zh: {
      text: '噗通！大肥鱼顺着水花滑过来啦，这边视野真不错～',
    },
    en: {
      text: 'Splash! DaFeiYu slid right over on a wave—cozy new perch!',
    },
  },
  {
    id: 'dafeiyu-portal-rice',
    category: 'weird',
    zh: {
      text: '嗖地跃迁落地！呆毛和女仆蝴蝶结都没歪，超稳的～',
    },
    en: {
      text: 'Popped through the portal! Ahoge and maid bow are still spotless~',
    },
  },
];

export function pickVoidPortalArrivalQuip(
  en: boolean,
  seed = 0,
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
): OrdisIdleChatterItem {
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  const effective = parseCompanionAppearance(appearance);
  const bank =
    effective === 'daklo'
      ? DAKLO_VOID_PORTAL_ARRIVAL_BANK
      : effective === 'dafeiyu'
        ? DAFEIYU_VOID_PORTAL_ARRIVAL_BANK
        : VOID_PORTAL_ARRIVAL_BANK;
  const line = bank[safeSeed % bank.length];
  const localized = en ? line.en : line.zh;
  const totalLen =
    localized.text.length +
    (localized.glitchText?.length ?? 0) +
    (localized.afterGlitchText?.length ?? 0);
  return {
    id: line.id,
    category: line.category,
    text: localized.text,
    ...(localized.glitchText ? { glitchText: localized.glitchText } : {}),
    ...(localized.afterGlitchText ? { afterGlitchText: localized.afterGlitchText } : {}),
    ...(line.heavyGlitch ? { heavyGlitch: true } : {}),
    durationMs: Math.min(7600, Math.max(4800, 3600 + totalLen * 55)),
  };
}

// ===========================================================================
// 6. Edge-Roaming & Void Portal Pure Coordinate Math
// ===========================================================================

export type OrdisMonitorRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
};

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (min > max) return min;
  return Math.min(max, Math.max(min, value));
}

function seedUnit(seed: number, salt: number): number {
  const base = Number.isFinite(seed) ? Math.trunc(seed) : 0;
  let h = Math.imul(base ^ salt, 0x27d4eb2d) ^ 0x165667b1;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 0x100000000;
}

type SafeMonitorBounds = {
  scale: number;
  petPhys: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  spanX: number;
  spanY: number;
};

function resolveSafeMonitorBounds(
  monitor: OrdisMonitorRect,
  petSize = 68,
  marginLogical = 22,
  topOffsetLogical = 76,
): SafeMonitorBounds | null {
  if (
    !monitor ||
    !Number.isFinite(monitor.x) ||
    !Number.isFinite(monitor.y) ||
    !Number.isFinite(monitor.width) ||
    !Number.isFinite(monitor.height) ||
    monitor.width <= 0 ||
    monitor.height <= 0
  ) {
    return null;
  }
  const scale =
    Number.isFinite(monitor.scaleFactor) && monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
  const safePetSize = Number.isFinite(petSize) && petSize > 0 ? petSize : 68;
  const safeMargin = Number.isFinite(marginLogical) ? Math.max(0, marginLogical) : 22;
  const safeTopOffset = Number.isFinite(topOffsetLogical)
    ? Math.max(safeMargin, topOffsetLogical)
    : Math.max(safeMargin, 76);

  const petPhys = Math.round(safePetSize * scale);
  const marginPhys = Math.round(safeMargin * scale);
  const topOffsetPhys = Math.round(safeTopOffset * scale);

  const minX = Math.round(monitor.x + marginPhys);
  const maxX = Math.round(monitor.x + monitor.width - petPhys - marginPhys);
  const minY = Math.round(monitor.y + topOffsetPhys);
  const maxY = Math.round(monitor.y + monitor.height - petPhys - marginPhys);

  if (maxX < minX || maxY < minY) return null;

  return {
    scale,
    petPhys,
    minX,
    maxX,
    minY,
    maxY,
    spanX: maxX - minX,
    spanY: maxY - minY,
  };
}

export function computeEdgeRoamTarget(input: {
  petX: number;
  petY: number;
  monitor: OrdisMonitorRect;
  petSize?: number;
  marginLogical?: number;
  topOffsetLogical?: number;
  minStepLogical?: number;
  maxStepLogical?: number;
  seed?: number;
}): { petX: number; petY: number; facing: 'left' | 'right' } | null {
  const bounds = resolveSafeMonitorBounds(
    input.monitor,
    input.petSize,
    input.marginLogical,
    input.topOffsetLogical,
  );
  if (!bounds) return null;

  const { scale, minX, maxX, minY, maxY, spanX, spanY } = bounds;
  const minTravelPhys = Math.round(24 * scale);
  if (spanX < minTravelPhys && spanY < minTravelPhys) return null;

  const seed = input.seed ?? 0;
  const cx = Math.round(clampNumber(input.petX, minX, maxX));
  const cy = Math.round(clampNumber(input.petY, minY, maxY));

  const edgeBandPhys = Math.max(
    0,
    Math.min(Math.round(24 * scale), Math.floor(Math.min(spanX, spanY) * 0.12)),
  );
  const cornerTolPhys = edgeBandPhys + Math.round(16 * scale);

  const distLeft = cx - minX;
  const distRight = maxX - cx;
  const distBottom = maxY - cy;

  type RoamEdge = 'left' | 'right' | 'bottom';
  let edge: RoamEdge;
  if (distLeft <= cornerTolPhys && distBottom <= cornerTolPhys) {
    edge = seedUnit(seed, 11) < 0.5 ? 'left' : 'bottom';
  } else if (distRight <= cornerTolPhys && distBottom <= cornerTolPhys) {
    edge = seedUnit(seed, 11) < 0.5 ? 'right' : 'bottom';
  } else if (distBottom <= distLeft && distBottom <= distRight) {
    edge = 'bottom';
  } else if (distLeft <= distRight) {
    edge = 'left';
  } else {
    edge = 'right';
  }

  if ((edge === 'left' || edge === 'right') && spanY < minTravelPhys && spanX >= minTravelPhys) {
    edge = 'bottom';
  } else if (edge === 'bottom' && spanX < minTravelPhys && spanY >= minTravelPhys) {
    edge = distLeft <= distRight ? 'left' : 'right';
  }

  const rawMinStep = Number.isFinite(input.minStepLogical)
    ? Math.max(16, input.minStepLogical as number)
    : 90;
  const rawMaxStep = Number.isFinite(input.maxStepLogical)
    ? Math.max(rawMinStep, input.maxStepLogical as number)
    : Math.max(rawMinStep, 240);
  const minStepPhys = Math.round(rawMinStep * scale);
  const maxStepPhys = Math.round(rawMaxStep * scale);
  const wobble = Math.round(seedUnit(seed, 23) * edgeBandPhys);

  let targetX: number;
  let targetY: number;
  let facing: 'left' | 'right';

  if (edge === 'left' || edge === 'right') {
    targetX = edge === 'left' ? minX + wobble : maxX - wobble;
    const roomUp = cy - minY;
    const roomDown = maxY - cy;
    let dir: -1 | 1;
    if (roomUp >= minStepPhys && roomDown >= minStepPhys) {
      dir = seedUnit(seed, 37) < 0.5 ? -1 : 1;
    } else if (roomUp >= minStepPhys) {
      dir = -1;
    } else if (roomDown >= minStepPhys) {
      dir = 1;
    } else {
      dir = roomUp >= roomDown ? -1 : 1;
    }
    const avail = dir < 0 ? roomUp : roomDown;
    const effMin = Math.min(minStepPhys, avail);
    const effMax = Math.min(maxStepPhys, avail);
    const step = Math.round(effMin + seedUnit(seed, 53) * Math.max(0, effMax - effMin));
    targetY = Math.round(clampNumber(cy + dir * step, minY, maxY));
    facing = edge === 'left' ? 'right' : 'left';
  } else {
    targetY = maxY - wobble;
    const roomLeft = cx - minX;
    const roomRight = maxX - cx;
    let dir: -1 | 1;
    if (roomLeft >= minStepPhys && roomRight >= minStepPhys) {
      dir = seedUnit(seed, 37) < 0.5 ? -1 : 1;
    } else if (roomLeft >= minStepPhys) {
      dir = -1;
    } else if (roomRight >= minStepPhys) {
      dir = 1;
    } else {
      dir = roomLeft >= roomRight ? -1 : 1;
    }
    const avail = dir < 0 ? roomLeft : roomRight;
    const effMin = Math.min(minStepPhys, avail);
    const effMax = Math.min(maxStepPhys, avail);
    const step = Math.round(effMin + seedUnit(seed, 53) * Math.max(0, effMax - effMin));
    targetX = Math.round(clampNumber(cx + dir * step, minX, maxX));
    facing =
      targetX < cx
        ? 'left'
        : targetX > cx
          ? 'right'
          : cx >= input.monitor.x + input.monitor.width / 2
            ? 'left'
            : 'right';
  }

  if (targetX === Math.round(input.petX) && targetY === Math.round(input.petY)) {
    return null;
  }

  return { petX: targetX, petY: targetY, facing };
}

export function computeVoidPortalTarget(input: {
  petX: number;
  petY: number;
  monitor: OrdisMonitorRect;
  petSize?: number;
  marginLogical?: number;
  topOffsetLogical?: number;
  seed?: number;
}): { petX: number; petY: number; facing: 'left' | 'right' } | null {
  const bounds = resolveSafeMonitorBounds(
    input.monitor,
    input.petSize,
    input.marginLogical,
    input.topOffsetLogical,
  );
  if (!bounds) return null;

  const { scale, minX, maxX, minY, maxY, spanX, spanY } = bounds;
  if (spanX < Math.round(24 * scale) && spanY < Math.round(24 * scale)) return null;

  const seed = input.seed ?? 0;
  const cx = Math.round(clampNumber(input.petX, minX, maxX));
  const cy = Math.round(clampNumber(input.petY, minY, maxY));

  const diag = Math.hypot(input.monitor.width, input.monitor.height);
  const minJumpDist = diag * 0.38;

  type Anchor = { x: number; y: number; axis: 'x' | 'y' };
  const anchors: readonly Anchor[] = [
    { x: minX, y: minY, axis: 'y' },
    { x: minX, y: Math.round(minY + spanY * 0.48), axis: 'y' },
    { x: minX, y: maxY, axis: 'y' },
    { x: Math.round(minX + spanX * 0.25), y: maxY, axis: 'x' },
    { x: Math.round(minX + spanX * 0.75), y: maxY, axis: 'x' },
    { x: maxX, y: maxY, axis: 'y' },
    { x: maxX, y: Math.round(minY + spanY * 0.48), axis: 'y' },
    { x: maxX, y: minY, axis: 'y' },
  ];

  const scored = anchors.map(anchor => ({
    anchor,
    dist: Math.hypot(anchor.x - cx, anchor.y - cy),
  }));

  const farPool = scored.filter(entry => entry.dist >= minJumpDist);
  let pool = farPool;
  if (pool.length === 0) {
    const maxDist = scored.reduce((best, entry) => Math.max(best, entry.dist), 0);
    if (maxDist <= 0) return null;
    pool = scored.filter(entry => entry.dist >= maxDist * 0.85);
  }

  const chosen = pool[Math.floor(seedUnit(seed, 71) * pool.length)] ?? pool[0];
  if (!chosen) return null;

  let targetX = chosen.anchor.x;
  let targetY = chosen.anchor.y;

  // Apply subtle along-edge variation while preserving edge alignment and far-jump distance.
  const jitterSpan = Math.round(18 * scale);
  if (jitterSpan > 0) {
    const delta = Math.round((seedUnit(seed, 97) * 2 - 1) * jitterSpan);
    const candX =
      chosen.anchor.axis === 'x' ? Math.round(clampNumber(targetX + delta, minX, maxX)) : targetX;
    const candY =
      chosen.anchor.axis === 'y' ? Math.round(clampNumber(targetY + delta, minY, maxY)) : targetY;
    const candDist = Math.hypot(candX - cx, candY - cy);
    if (farPool.length === 0 || candDist >= minJumpDist) {
      targetX = candX;
      targetY = candY;
    }
  }

  if (targetX === Math.round(input.petX) && targetY === Math.round(input.petY)) {
    return null;
  }

  const monitorMidX = input.monitor.x + input.monitor.width / 2;
  const facing: 'left' | 'right' = targetX <= monitorMidX ? 'right' : 'left';
  return { petX: targetX, petY: targetY, facing };
}

// ===========================================================================
// 7. Meaningful Reactive Telemetry Scan Detection
// ===========================================================================

export type OrdisTelemetryCollectionInput = {
  capturedAt?: string | null;
  counts?: Record<string, number> | null;
  activity?: ActivityProgressSnapshot | null;
};

export type OrdisTelemetryBaseline = {
  scope: string;
  capturedAt: string;
  /** Total quantity of discrete non-resource items (blueprints, mods, arcanes, relics, gear). */
  itemCount: number;
  /** Distinct tracked discrete & bulk resource counts for accurate per-mission gain diffing. */
  discreteCounts?: Readonly<Record<string, number>>;
  resourceCounts?: Readonly<Record<string, number>>;
  sortieCount: number;
  lastSortieRewardAt: string | null;
  liteSortieCount?: number;
  lastLiteSortieRewardAt?: string | null;
  periodicDoneCount: number;
  weeklyPeriodicCount?: number;
  dailyPeriodicCount?: number;
  weeklyPeriodicKeys?: readonly string[];
  dailyPeriodicKeys?: readonly string[];
  entratiVaultCount: number;
  conquestCount: number;
  seasonChallengeCount: number;
  seasonChallengeIdCount?: number;
  weeklySeasonChallengeCount?: number;
  dailySeasonChallengeCount?: number;
  calendarChallengeDay: number;
  endlessXpTotal: number;
};

export function classifyPeriodicMissionTag(tag: string): 'weekly' | 'daily' | 'other' {
  const clean = tag.trim();
  if (!clean) return 'other';
  if (/^(?:TreasureHunt|HelpClem|ClemWeekly|LiteSortie|NarmerSortie|ArchonHunt|Kahl|BreakNarmer|Weekly)/i.test(clean)) {
    return 'weekly';
  }
  if (/^(?:HardDaily|Nightmare|Alert|Sortie|DailySortie|Syndicate|Incursion|Daily)/i.test(clean)) {
    return 'daily';
  }
  return 'other';
}

export function classifySeasonChallenge(path: string): 'daily' | 'weekly' {
  const clean = path.trim();
  if (!clean) return 'weekly';
  const leaf = clean.split('/').at(-1) ?? clean;
  if (/\/daily\//i.test(clean) || /^SeasonDaily/i.test(leaf)) {
    return 'daily';
  }
  return 'weekly';
}

const BULK_RESOURCE_PREFIXES: readonly string[] = [
  '/lotus/types/items/miscitems/',
  '/lotus/types/items/gems/',
  '/lotus/types/items/fish/',
  '/lotus/types/items/plants/',
  '/lotus/types/items/research/',
  '/lotus/types/items/deimos/',
  '/lotus/types/items/solaris/',
  '/lotus/types/items/ostron/',
  '/lotus/types/items/railjackmiscitems/',
  '/lotus/types/items/tokens/',
  '/lotus/types/items/relayrebuild/',
  '/lotus/types/items/events/',
  '/lotus/types/gameplay/',
  '/lotus/types/pickups/',
  '/lotus/types/jadeshadowspart2mission/',
  '/lotus/types/game/nemesis/',
  'currency:',
];

/**
 * Returns true when an inventory ID represents a bulk-stacking resource or currency
 * (e.g. Alloy Plate, Nano Spores, Kuva, Vitus Essence, open-world minerals/fish) whose
 * raw stack delta (+1200, +900) must NOT be counted as "+2100 items" in Ordis scan summaries.
 */
export function isBulkResourceOrCurrencyId(itemId: string): boolean {
  const lower = itemId.trim().toLowerCase();
  if (!lower) return true;
  for (const prefix of BULK_RESOURCE_PREFIXES) {
    if (lower.startsWith(prefix)) return true;
  }
  return (
    lower === 'credits' ||
    lower === 'platinum' ||
    lower === 'endo' ||
    lower === 'ducats' ||
    lower === 'kuva'
  );
}

export type OrdisTelemetryScanEvent = {
  id: string;
  reason: 'weekly_complete' | 'daily_complete' | 'inventory_sync';
  text: string;
  glitchText?: string;
  afterGlitchText?: string;
  durationMs: number;
};

export const INVENTORY_SYNC_SCAN_COOLDOWN_MS = 1_200_000;

export function extractTelemetryBaseline(
  scope: string,
  collection: OrdisTelemetryCollectionInput | null | undefined,
): OrdisTelemetryBaseline | null {
  if (!collection) return null;
  const capturedAt =
    typeof collection.capturedAt === 'string' && collection.capturedAt.trim()
      ? collection.capturedAt.trim()
      : typeof collection.activity?.capturedAt === 'string' && collection.activity.capturedAt.trim()
        ? collection.activity.capturedAt.trim()
        : '';
  if (!capturedAt) return null;

  let itemCount = 0;
  const discreteCounts: Record<string, number> = {};
  const resourceCounts: Record<string, number> = {};
  if (collection.counts && typeof collection.counts === 'object') {
    for (const [id, val] of Object.entries(collection.counts)) {
      if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) continue;
      const qty = Math.trunc(val);
      if (isBulkResourceOrCurrencyId(id)) {
        resourceCounts[id] = qty;
      } else {
        discreteCounts[id] = qty;
        itemCount += qty;
      }
    }
  }

  const act = collection.activity;
  const sortieCount = Array.isArray(act?.completedSorties) ? act.completedSorties.length : 0;
  const lastSortieRewardAt =
    typeof act?.lastSortieRewardAt === 'string' && act.lastSortieRewardAt.trim()
      ? act.lastSortieRewardAt.trim()
      : null;
  const liteSortieCount = Array.isArray(act?.completedLiteSorties) ? act.completedLiteSorties.length : 0;
  const lastLiteSortieRewardAt =
    typeof act?.lastLiteSortieRewardAt === 'string' && act.lastLiteSortieRewardAt.trim()
      ? act.lastLiteSortieRewardAt.trim()
      : null;
  const periodicDoneCount = Array.isArray(act?.periodicCompletions)
    ? act.periodicCompletions.length
    : 0;
  const weeklyPeriodicKeySet = new Set<string>();
  const dailyPeriodicKeySet = new Set<string>();
  if (Array.isArray(act?.periodicCompletions)) {
    for (const p of act.periodicCompletions) {
      if (!p || typeof p.tag !== 'string') continue;
      const cls = classifyPeriodicMissionTag(p.tag);
      const entryKey = `${p.tag.trim()}@${typeof p.completedAt === 'string' ? p.completedAt.trim() : ''}`;
      if (cls === 'weekly') weeklyPeriodicKeySet.add(entryKey);
      else if (cls === 'daily') dailyPeriodicKeySet.add(entryKey);
    }
  }
  const weeklyPeriodicKeys = [...weeklyPeriodicKeySet].sort();
  const dailyPeriodicKeys = [...dailyPeriodicKeySet].sort();
  const entratiVaultCount =
    typeof act?.entratiVaultCount === 'number' && Number.isFinite(act.entratiVaultCount)
      ? Math.max(0, Math.trunc(act.entratiVaultCount))
      : 0;
  const conquestCount = Array.isArray(act?.conquestCompleted) ? act.conquestCompleted.length : 0;
  const seasonChallenges = Array.isArray(act?.completedSeasonChallenges)
    ? act.completedSeasonChallenges
    : [];
  const seasonChallengeCount = seasonChallenges.length;
  const seasonChallengeIdCount = Array.isArray(act?.completedSeasonChallengeIds)
    ? act.completedSeasonChallengeIds.length
    : 0;
  let weeklySeasonChallengeCount = 0;
  let dailySeasonChallengeCount = 0;
  for (const ch of seasonChallenges) {
    if (typeof ch !== 'string') continue;
    if (classifySeasonChallenge(ch) === 'daily') dailySeasonChallengeCount += 1;
    else weeklySeasonChallengeCount += 1;
  }
  const calendarChallengeDay =
    typeof act?.calendarCompletedChallengeDay === 'number' &&
    Number.isFinite(act.calendarCompletedChallengeDay)
      ? Math.max(0, Math.trunc(act.calendarCompletedChallengeDay))
      : 0;

  let endlessXpTotal = 0;
  if (Array.isArray(act?.endlessXp)) {
    for (const entry of act.endlessXp) {
      if (entry && typeof entry.earn === 'number' && Number.isFinite(entry.earn) && entry.earn > 0) {
        endlessXpTotal += Math.trunc(entry.earn);
      }
    }
  }

  return {
    scope: scope.trim() || 'default',
    capturedAt,
    itemCount,
    discreteCounts,
    resourceCounts,
    sortieCount,
    lastSortieRewardAt,
    liteSortieCount,
    lastLiteSortieRewardAt,
    periodicDoneCount,
    weeklyPeriodicCount: weeklyPeriodicKeys.length,
    dailyPeriodicCount: dailyPeriodicKeys.length,
    weeklyPeriodicKeys,
    dailyPeriodicKeys,
    entratiVaultCount,
    conquestCount,
    seasonChallengeCount,
    seasonChallengeIdCount,
    weeklySeasonChallengeCount,
    dailySeasonChallengeCount,
    calendarChallengeDay,
    endlessXpTotal,
  };
}

function buildScanEvent(
  id: string,
  reason: OrdisTelemetryScanEvent['reason'],
  text: string,
  glitchText?: string,
  afterGlitchText?: string,
): OrdisTelemetryScanEvent {
  return {
    id,
    reason,
    text,
    ...(glitchText ? { glitchText } : {}),
    ...(afterGlitchText ? { afterGlitchText } : {}),
    durationMs: computeBubbleDurationMs(text, glitchText, afterGlitchText),
  };
}

export function detectTelemetryScanEvent(input: {
  prev: OrdisTelemetryBaseline | null;
  next: OrdisTelemetryBaseline | null;
  lastInventoryScanAtMs: number;
  nowMs: number;
  en: boolean;
  seed?: number;
  suppressedByEconomyReaction?: boolean;
}): { event: OrdisTelemetryScanEvent | null; didInventoryScan: boolean } {
  const { prev, next, lastInventoryScanAtMs, nowMs, en, suppressedByEconomyReaction } = input;
  const safeSeed = Number.isFinite(input.seed) ? Math.abs(Math.trunc(input.seed as number)) : 0;

  if (!prev || !next || prev.scope !== next.scope) {
    return { event: null, didInventoryScan: false };
  }

  // 1. Weekly objective completion advances — ALWAYS fire immediately (no cooldown).
  if (next.conquestCount > prev.conquestCount) {
    const text = en ? 'Archimedea cleared—' : '科研居然真让您打穿了——';
    const glitchText = en ? '[PURE CARNAGE!]' : '【杀得够狠！】';
    const afterGlitchText = en ? '—almost doubted you for a second.' : '——我差点以为要替您收尸呢。';
    return {
      event: buildScanEvent(
        `scan-weekly-conquest-${next.conquestCount}`,
        'weekly_complete',
        text,
        glitchText,
        afterGlitchText,
      ),
      didInventoryScan: false,
    };
  }

  if (next.entratiVaultCount > prev.entratiVaultCount) {
    const text = en
      ? `Netracell #${next.entratiVaultCount} down—actual Archon Shard, or another melee arcane?`
      : `衰退室第 ${next.entratiVaultCount} 把清完了，出源力石了没，还是又吃低保了？`;
    return {
      event: buildScanEvent(
        `scan-weekly-netracell-${next.entratiVaultCount}`,
        'weekly_complete',
        text,
      ),
      didInventoryScan: false,
    };
  }

  const nextLiteSortieCount = next.liteSortieCount ?? 0;
  const prevLiteSortieCount = prev.liteSortieCount ?? 0;
  const nextLiteRewardAt = next.lastLiteSortieRewardAt ?? null;
  const prevLiteRewardAt = prev.lastLiteSortieRewardAt ?? null;
  if (
    nextLiteSortieCount > prevLiteSortieCount ||
    (nextLiteRewardAt !== null && nextLiteRewardAt !== prevLiteRewardAt)
  ) {
    const text = en
      ? 'Archon Hunt cleared—that Archon Shard belongs in the arsenal.'
      : '执刑官猎杀已清完，本周源力石到手。';
    return {
      event: buildScanEvent(
        `scan-weekly-archon-${nextLiteSortieCount}-${nextLiteRewardAt ?? 'done'}`,
        'weekly_complete',
        text,
      ),
      didInventoryScan: false,
    };
  }

  const prevWeeklyKeySet = prev.weeklyPeriodicKeys ? new Set(prev.weeklyPeriodicKeys) : null;
  const newWeeklyKeys =
    next.weeklyPeriodicKeys && prevWeeklyKeySet
      ? next.weeklyPeriodicKeys.filter(k => !prevWeeklyKeySet.has(k))
      : [];
  const nextWeeklyPeriodicCount = next.weeklyPeriodicCount ?? 0;
  const prevWeeklyPeriodicCount = prev.weeklyPeriodicCount ?? 0;
  if (newWeeklyKeys.length > 0 || nextWeeklyPeriodicCount > prevWeeklyPeriodicCount) {
    const text = en
      ? 'Weekly objective crossed off—miracles really do happen.'
      : '周常总算划掉一项，我还以为您要拖到周日晚上呢。';
    return {
      event: buildScanEvent(
        `scan-weekly-periodic-${nextWeeklyPeriodicCount}-${newWeeklyKeys[0] ?? next.periodicDoneCount}`,
        'weekly_complete',
        text,
      ),
      didInventoryScan: false,
    };
  }

  if (next.calendarChallengeDay > prev.calendarChallengeDay) {
    const text = en
      ? '1999 Calendar milestone done—the timeline somehow survived you.'
      : '1999 日历里程碑搞定了，时间线居然还扛得住您折腾。';
    return {
      event: buildScanEvent(
        `scan-weekly-calendar-${next.calendarChallengeDay}`,
        'weekly_complete',
        text,
      ),
      didInventoryScan: false,
    };
  }

  const nextWeeklyNW = next.weeklySeasonChallengeCount ?? next.seasonChallengeCount;
  const prevWeeklyNW = prev.weeklySeasonChallengeCount ?? prev.seasonChallengeCount;
  const nextDailyNW = next.dailySeasonChallengeCount ?? 0;
  const prevDailyNW = prev.dailySeasonChallengeCount ?? 0;
  const nextIdNW = next.seasonChallengeIdCount ?? 0;
  const prevIdNW = prev.seasonChallengeIdCount ?? 0;
  const dailyNWDelta = Math.max(0, nextDailyNW - prevDailyNW);
  const idNWDelta = Math.max(0, nextIdNW - prevIdNW);

  if (nextWeeklyNW > prevWeeklyNW || (idNWDelta > dailyNWDelta && nextWeeklyNW >= prevWeeklyNW)) {
    const delta = Math.max(1, nextWeeklyNW - prevWeeklyNW, idNWDelta - dailyNWDelta);
    const text = en
      ? `Nightwave weekly +${delta} act—Nora is about to get dramatic on comms again.`
      : `午夜电波周常清了 +${delta} 项，诺拉又要开麦把您夸上天了。`;
    return {
      event: buildScanEvent(
        `scan-weekly-nightwave-${nextWeeklyNW}-${nextIdNW}`,
        'weekly_complete',
        text,
      ),
      didInventoryScan: false,
    };
  }

  if (dailyNWDelta > 0) {
    const text = en
      ? `Nightwave daily +${dailyNWDelta} act—quick standing in the pocket.`
      : `午夜电波日常 +${dailyNWDelta} 项完成，零花声望稳稳落袋。`;
    return {
      event: buildScanEvent(
        `scan-daily-nightwave-${nextDailyNW}`,
        'daily_complete',
        text,
      ),
      didInventoryScan: false,
    };
  }

  if (next.endlessXpTotal > prev.endlessXpTotal) {
    const gain = next.endlessXpTotal - prev.endlessXpTotal;
    const text = en
      ? `Circuit +${gain}—keep pushing before the week resets on you.`
      : `无尽回廊涨了 +${gain} 进度，趁没重置赶紧把灵化摸到手。`;
    return {
      event: buildScanEvent(
        `scan-weekly-circuit-${next.endlessXpTotal}`,
        'weekly_complete',
        text,
      ),
      didInventoryScan: false,
    };
  }

  // 2. Daily completion advances — ALWAYS fire immediately (no cooldown).
  if (
    next.sortieCount > prev.sortieCount ||
    (next.lastSortieRewardAt !== null && next.lastSortieRewardAt !== prev.lastSortieRewardAt)
  ) {
    const text = en ? 'Daily Sortie done! Betting it was—' : '今日突击清完了！我猜您领了个——';
    const glitchText = en ? '[YET ANOTHER ANASA SCULPTURE!]' : '【又是阿耶檀识凤梨！】';
    const afterGlitchText = en ? '—a Legendary Core, surely?' : '——咳，传说核心对吧？';
    return {
      event: buildScanEvent(
        `scan-daily-sortie-${next.sortieCount}-${next.lastSortieRewardAt ?? 'done'}`,
        'daily_complete',
        text,
        glitchText,
        afterGlitchText,
      ),
      didInventoryScan: false,
    };
  }

  // 3. Throttled general inventory sync scan (3-min cooldown, skipped if economy reaction already fired).
  if (prev.capturedAt !== next.capturedAt) {
    const hasPerItemMaps =
      Boolean(prev.discreteCounts) &&
      Boolean(next.discreteCounts) &&
      prev.discreteCounts !== next.discreteCounts;

    let discreteAdded = 0;
    let discreteChanged = false;
    if (hasPerItemMaps && prev.discreteCounts && next.discreteCounts) {
      for (const [id, nextQty] of Object.entries(next.discreteCounts)) {
        const prevQty = prev.discreteCounts[id] ?? 0;
        if (nextQty > prevQty) {
          discreteAdded += nextQty - prevQty;
          discreteChanged = true;
        } else if (nextQty !== prevQty) {
          discreteChanged = true;
        }
      }
      if (!discreteChanged) {
        for (const id of Object.keys(prev.discreteCounts)) {
          if (!(id in next.discreteCounts)) {
            discreteChanged = true;
            break;
          }
        }
      }
    } else {
      const rawDelta = next.itemCount - prev.itemCount;
      discreteAdded = rawDelta > 0 ? rawDelta : 0;
      discreteChanged = rawDelta !== 0;
    }

    let resourceKindsUpdated = 0;
    let resourceChanged = false;
    if (prev.resourceCounts && next.resourceCounts && prev.resourceCounts !== next.resourceCounts) {
      for (const [id, nextQty] of Object.entries(next.resourceCounts)) {
        const prevQty = prev.resourceCounts[id] ?? 0;
        if (nextQty > prevQty) {
          resourceKindsUpdated += 1;
          resourceChanged = true;
        } else if (nextQty !== prevQty) {
          resourceChanged = true;
        }
      }
      if (!resourceChanged) {
        for (const id of Object.keys(prev.resourceCounts)) {
          if (!(id in next.resourceCounts)) {
            resourceChanged = true;
            break;
          }
        }
      }
    }

    // Ignore initial empty-to-full hydration as a loot haul.
    const isInitialFill = prev.itemCount === 0 && Object.keys(prev.resourceCounts ?? {}).length === 0;
    if (isInitialFill) {
      discreteAdded = 0;
      resourceKindsUpdated = 0;
    }

    const hasLootGain = discreteAdded > 0 || resourceKindsUpdated > 0;
    const anyInventoryChange = discreteChanged || resourceChanged || hasLootGain;
    const cooldownElapsed =
      Number.isFinite(nowMs) &&
      Number.isFinite(lastInventoryScanAtMs) &&
      nowMs - lastInventoryScanAtMs >= INVENTORY_SYNC_SCAN_COOLDOWN_MS;

    if (!suppressedByEconomyReaction && cooldownElapsed && anyInventoryChange) {
      const variants = hasLootGain
        ? en
          ? [
              'Quite the haul, Operator! Every new piece of loot is stowed aboard.',
              'Back with a full haul—hold synced, I will try to find shelf space.',
              'Another rich haul from the field. All fresh spoils are safely tallied.',
              'Pockets full again, I see—everything you dragged back is neatly stowed.',
            ]
          : [
              '这趟回来收获满满！新战利品全替您清点入舱了。',
              '满载而归——货舱刚同步完，我尽量找地方给您塞下。',
              '看这架势又是收获满满的一仗，战利品全替您收妥了。',
              '大丰收啊指挥官，背回来的好东西我都替您码齐了。',
            ]
        : en
          ? [
              'Hold synced—cleared-out shelf space has been neatly reorganized.',
              'Routine cargo check complete. Every slot in the hold is accounted for.',
            ]
          : [
              '货舱刚对完账，腾出来的空位我顺手替您归置好了。',
              '例行清点完毕，货舱进出账目一笔没乱。',
            ];
      const text = variants[safeSeed % variants.length];
      return {
        event: buildScanEvent(`scan-inv-${next.capturedAt}`, 'inventory_sync', text),
        didInventoryScan: true,
      };
    }
  }

  return { event: null, didInventoryScan: false };
}

export function createActivityCompletedScanEvent(
  payload: { kind?: string; stage?: number; tag?: string },
  en: boolean,
  seed = 0,
): OrdisTelemetryScanEvent | null {
  if (!payload || typeof payload.kind !== 'string') return null;
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;

  if (payload.kind === 'sortie') {
    const stage =
      typeof payload.stage === 'number' && Number.isFinite(payload.stage)
        ? Math.trunc(payload.stage)
        : null;
    if (stage === 3) {
      const text = en ? 'Sortie 3/3 wrapped up—' : '三段突击全清了——';
      const glitchText = en ? '[NOT EVEN A WARM-UP!]' : '【连热身都不算！】';
      const afterGlitchText = en ? '—enjoy your fresh Anasa.' : '——祝您别再开出凤梨。';
      return buildScanEvent(
        'activity-sortie-clear',
        'daily_complete',
        text,
        glitchText,
        afterGlitchText,
      );
    }
    if (stage === 1 || stage === 2) {
      const text = en
        ? `Sortie ${stage}/3 down—keep moving, Stage ${stage + 1} will not clear itself.`
        : `突击 ${stage}/3 清完了，别歇着，第 ${stage + 1} 段可不会自己过。`;
      return buildScanEvent(`activity-sortie-stage-${stage}`, 'daily_complete', text);
    }
    const text = en ? 'Sortie crossed off for the day.' : '今日突击清完了，划掉。';
    return buildScanEvent('activity-sortie-clear', 'daily_complete', text);
  }

  if (payload.kind === 'hardDaily') {
    const tag = typeof payload.tag === 'string' && payload.tag.trim() ? payload.tag.trim() : 'clear';
    const variants = en
      ? [
          'Steel Path daily done—+5 Steel Essence. Teshin almost cracked a smile.',
          'Steel Path Incursion cleared. Easy Steel Essence while it lasts.',
        ]
      : [
          '钢铁日常清完，+5 钢铁精华，泰辛那张冷脸都快松动了。',
          '钢铁之路日常搞定，白送的精华不要白不要。',
        ];
    return buildScanEvent(
      `activity-hard-daily-${tag}`,
      'daily_complete',
      variants[safeSeed % variants.length],
    );
  }

  return null;
}

// ===========================================================================
// 8. Ordis Subscription Alert Formatting (实时订阅播报格式化)
// ===========================================================================

export type OrdisAlertAccent =
  | 'fissure'
  | 'arbitration'
  | 'bounty'
  | 'reward'
  | 'cycle'
  | 'riven'
  | 'conversation'
  | 'default';

export type OrdisWorldAlertItem = {
  id: string;
  kind: string;
  accent: OrdisAlertAccent;
  tag: string;
  title: string;
  body: string;
  durationMs: number;
  createdAt: string;
  clickable: boolean;
};

type AlertKindMeta = {
  accent: OrdisAlertAccent;
  zhTag: string;
  enTag: string;
  clickable: boolean;
};

const WORLD_NOTICE_KIND_META: Readonly<Record<string, AlertKindMeta>> = {
  fissure: {
    accent: 'fissure',
    zhTag: '虚空裂缝播报',
    enTag: 'VOID FISSURE',
    clickable: true,
  },
  arbitration: {
    accent: 'arbitration',
    zhTag: '仲裁警报',
    enTag: 'ARBITRATION',
    clickable: true,
  },
  bounty: {
    accent: 'bounty',
    zhTag: '赏金命中',
    enTag: 'BOUNTY MATCH',
    clickable: true,
  },
  reward: {
    accent: 'reward',
    zhTag: '稀有奖励警报',
    enTag: 'REWARD ALERT',
    clickable: true,
  },
  alert: {
    accent: 'reward',
    zhTag: '星图紧急警报',
    enTag: 'STAR CHART ALERT',
    clickable: true,
  },
  cycle: {
    accent: 'cycle',
    zhTag: '星图周期切换',
    enTag: 'CYCLE SHIFT',
    clickable: true,
  },
  'riven-monitor': {
    accent: 'riven',
    zhTag: '紫卡狙击命中',
    enTag: 'RIVEN SNIPER',
    clickable: true,
  },
  conversation: {
    accent: 'conversation',
    zhTag: '通讯频道消息',
    enTag: 'INCOMING MSG',
    clickable: true,
  },
  'wfm-message': {
    accent: 'conversation',
    zhTag: 'WFM 交易私聊',
    enTag: 'WFM WHISPER',
    clickable: true,
  },
  test: {
    accent: 'default',
    zhTag: '播报测试',
    enTag: 'TEST BROADCAST',
    clickable: false,
  },
};

const DEFAULT_ALERT_META: AlertKindMeta = {
  accent: 'default',
  zhTag: '奥迪斯播报',
  enTag: 'ORDIS ALERT',
  clickable: true,
};

export function formatOrdisWorldNotice(
  notice: Pick<WorldNotice, 'id' | 'kind' | 'title' | 'body' | 'createdAt'>,
  en: boolean,
): OrdisWorldAlertItem {
  const normalizedKind = (notice.kind ?? '').trim().toLowerCase() || 'default';
  const meta = Object.hasOwn(WORLD_NOTICE_KIND_META, normalizedKind)
    ? WORLD_NOTICE_KIND_META[normalizedKind]
    : DEFAULT_ALERT_META;
  const tag = en ? meta.enTag : meta.zhTag;
  const title = (notice.title ?? '').trim() || tag;
  const body = (notice.body ?? '').trim();
  const totalLen = title.length + body.length;
  const durationMs =
    normalizedKind === 'test'
      ? 8000
      : Math.min(11_500, Math.max(7_200, 5_600 + totalLen * 55));

  return {
    id: notice.id,
    kind: normalizedKind,
    accent: meta.accent,
    tag,
    title,
    body,
    durationMs,
    createdAt: notice.createdAt,
    clickable: meta.clickable,
  };
}

export function createArbitrationCompletedQuip(
  payload: {
    node?: string | null;
    missionType?: string | null;
    durationSec?: number | null;
    actualVitus?: number | null;
    drones?: number | null;
    waves?: number | null;
  },
  en: boolean,
): string {
  const node = (payload.node ?? '').trim() || (en ? 'Arbitration' : '仲裁节点');
  const vitus =
    typeof payload.actualVitus === 'number' && Number.isFinite(payload.actualVitus)
      ? Math.round(payload.actualVitus)
      : null;
  const mins =
    typeof payload.durationSec === 'number' && Number.isFinite(payload.durationSec) && payload.durationSec > 0
      ? Math.max(1, Math.round(payload.durationSec / 60))
      : null;
  if (en) {
    const vitusPart = vitus !== null ? ` · +${vitus} Vitus` : '';
    const timePart = mins !== null ? ` (${mins}m)` : '';
    return `${node} Arbitration complete${timePart}${vitusPart}. Ordis is relieved—I mean—pleased to welcome you back safely, Operator.`;
  }
  const vitusPart = vitus !== null ? ` · ${vitus} 生息精华` : '';
  const timePart = mins !== null ? `（${mins} 分钟）` : '';
  return `${node} 仲裁撤离完成${timePart}${vitusPart}。我实在是太开心……我是说……真高兴您平安回来了，指挥官。`;
}

export function createRivenOpenedQuip(
  mode: string | null | undefined,
  en: boolean,
  seed = 0,
): string {
  const s = Math.abs(Math.trunc(seed));
  const m = (mode ?? '').trim().toLowerCase();
  if (en) {
    if (m.includes('reroll') || m.includes('cycle')) {
      return 'Cycling that Riven with Kuva again, Operator? Ordis hopes the result will—finally—please your senses.';
    }
    const pool = [
      'A Riven has been unveiled, Operator! Look what you have found—Ordis is eager to inspect it.',
      'Unsealing a Riven, Operator? Whatever emerges, Ordis will keep it safely catalogued for you.',
    ];
    return pool[s % pool.length];
  }
  if (m.includes('reroll') || m.includes('cycle')) {
    return '您又在用赤毒循环这张裂罅了吗，指挥官？Ordis 非常——心疼库存——期待它能洗出配得上您的属性。';
  }
  const pool = [
    '指挥官，这张裂罅已经启封了！当 Ordis 不注意的时候，您又找到了什么好东西？',
    '裂罅已经解开，指挥官——无论结果如何，Ordis 都已经为您妥善归档好了。',
  ];
  return pool[s % pool.length];
}

const NON_RARE_DROP_ID_RE =
  /\/(?:Projections|Cosmetics|Skins|Attachments|Sigils|Glyphs|ColorPickers|ShipDecos|Decorations|Emotes|Dioramas|Avatars|Challenges|Boosters|Keys|Fusions)\/|VoidProjection/i;

export function evaluateInventoryDropHighlight(params: {
  prevDiscreteCounts: Readonly<Record<string, number>> | undefined;
  nextDiscreteCounts: Readonly<Record<string, number>> | undefined;
  en: boolean;
  seed?: number;
  resolveItemLabel?: (id: string, en: boolean) => string | null | undefined;
}): { kind: 'harrow_chassis' | 'rare_drop'; text: string; delta: number } | null {
  const { prevDiscreteCounts, nextDiscreteCounts, en, seed = 0, resolveItemLabel } = params;
  if (!prevDiscreteCounts || !nextDiscreteCounts || Object.keys(prevDiscreteCounts).length === 0) {
    return null;
  }
  const s = Math.abs(Math.trunc(seed));
  for (const [id, nextQty] of Object.entries(nextDiscreteCounts)) {
    const prevQty = prevDiscreteCounts[id] ?? 0;
    const delta = nextQty - prevQty;
    if (delta <= 0) continue;
    if (/PriestChassisBlueprint|HarrowChassis/i.test(id)) {
      const text = en
        ? `Another Harrow Chassis arrived in storage (+${delta}, ${nextQty} total), Operator. Ordis almost threw the extras out the airlock—then thought you might wish to keep them.`
        : `指挥官，仓库里又多了一张 Harrow 机体（+${delta}，共 ${nextQty} 张）。Ordis 差点就把多余的扔出气闸了，但突然想到您可能会想留着。`;
      return { kind: 'harrow_chassis', text, delta };
    }
  }
  const rareAdded: string[] = [];
  const seenLabels = new Set<string>();
  for (const [id, nextQty] of Object.entries(nextDiscreteCounts)) {
    const prevQty = prevDiscreteCounts[id] ?? 0;
    const delta = nextQty - prevQty;
    if (delta <= 0) continue;
    if (NON_RARE_DROP_ID_RE.test(id)) continue;
    if (/(?:Prime|Riven|Umbra|Archon|Legendary|Aura|Galvanized|Vandal|Wraith|Prisma)/i.test(id)) {
      let displayLabel: string;
      if (resolveItemLabel) {
        const resolved = resolveItemLabel(id, en)?.trim();
        if (!resolved) continue;
        displayLabel = resolved;
      } else {
        displayLabel = id.split('/').pop()?.replace(/Blueprint$/i, '') ?? id;
      }
      if (!seenLabels.has(displayLabel)) {
        seenLabels.add(displayLabel);
        rareAdded.push(displayLabel);
      }
    }
  }
  if (rareAdded.length > 0) {
    const label = rareAdded.slice(0, 2).join(en ? ', ' : '、');
    const text = en
      ? s % 2 === 0
        ? `Operator, look what you have found: ${label}! Ordis is sure this will please your senses.`
        : `${label} has been safely delivered to your inventory, Operator. What good deeds were you up to while Ordis was not looking?`
      : s % 2 === 0
        ? `指挥官，看看您找到了什么！${label} 已经妥善送入仓库——这肯定会取悦您的感知。`
        : `当 Ordis 不注意的时候您做了什么好事，指挥官？${label} 已经安全投递到您的仓库了。`;
    return { kind: 'rare_drop', text, delta: rareAdded.length };
  }
  return null;
}
