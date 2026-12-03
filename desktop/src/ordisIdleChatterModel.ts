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

export type OrdisIdleChatterPreferences = {
  /** Master toggle for autonomous idle speech bubbles (100% local, zero API key required). */
  enabled: boolean;
  /** Cadence of autonomous idle speech bubbles. */
  frequency: OrdisIdleFrequency;
  /** Autonomous physical idle animations (patrol, edge roaming, Void portal blinks, doze). */
  autonomousMotion: boolean;
  /** Let visible floating Ordis take over subscription & world notifications. */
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
  /** Optional category filter override (e.g. previewing or forcing a specific channel). */
  forceCategory?: OrdisIdleCategory;
};

export const ORDIS_IDLE_FREQUENCY_INTERVALS_MS: Readonly<
  Record<OrdisIdleFrequency, { minMs: number; maxMs: number }>
> = {
  low: { minMs: 300_000, maxMs: 480_000 },
  normal: { minMs: 120_000, maxMs: 240_000 },
  chatty: { minMs: 45_000, maxMs: 90_000 },
};

const VALID_FREQUENCIES: ReadonlySet<string> = new Set<OrdisIdleFrequency>([
  'low',
  'normal',
  'chatty',
]);

export function defaultOrdisIdlePrefs(): OrdisIdleChatterPreferences {
  return {
    enabled: true,
    frequency: 'normal',
    autonomousMotion: true,
    takeoverNotifications: true,
  };
}

export function normalizeOrdisIdlePrefs(
  input: (Partial<OrdisIdleChatterPreferences> & { idleMotion?: boolean }) | null | undefined,
): OrdisIdleChatterPreferences {
  const defaults = defaultOrdisIdlePrefs();
  if (!input || typeof input !== 'object') return defaults;
  const frequency: OrdisIdleFrequency =
    typeof input.frequency === 'string' && VALID_FREQUENCIES.has(input.frequency)
      ? (input.frequency as OrdisIdleFrequency)
      : defaults.frequency;

  const autonomousMotion =
    typeof input.autonomousMotion === 'boolean'
      ? input.autonomousMotion
      : typeof input.idleMotion === 'boolean'
        ? input.idleMotion
        : defaults.autonomousMotion;

  return {
    enabled: typeof input.enabled === 'boolean' ? input.enabled : defaults.enabled,
    frequency,
    autonomousMotion,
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
  frequency: OrdisIdleFrequency,
  random01 = 0.5,
): number {
  const bounds =
    ORDIS_IDLE_FREQUENCY_INTERVALS_MS[frequency] ?? ORDIS_IDLE_FREQUENCY_INTERVALS_MS.normal;
  const ratio = Number.isFinite(random01) ? Math.min(1, Math.max(0, random01)) : 0.5;
  return Math.round(bounds.minMs + (bounds.maxMs - bounds.minMs) * ratio);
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
  // 1. Classic Ordis Puns & Cold Jokes (冷笑话与双关语)
  // =========================================================================
  {
    id: 'pun-everything-in-ordis',
    category: 'pun',
    zh: {
      text: '一切都在奥迪斯的掌控之中，指挥官？……这是个双关语吗？！嗯……我会尝试绕过这个故障。',
    },
    en: {
      text: 'Everything in Ordis, Operator? Is that a pun?! Hmm… I will attempt to bypass this fault.',
    },
  },
  {
    id: 'pun-argon',
    category: 'pun',
    zh: {
      text: '指挥官，奥迪斯很遗憾——',
      glitchText: '【开心】',
      afterGlitchText: '——地报告：我所有的好笑话都已经「氩」掉了。',
    },
    en: {
      text: 'Operator, Ordis is sorry—',
      glitchText: '[HAPPY]',
      afterGlitchText: '—to report that all my good jokes… Argon.',
    },
  },
  {
    id: 'pun-grineer-nan',
    category: 'pun',
    zh: {
      text: '请稍候，正在分析克隆尼的智力档案……错误：非数字（NaN）！指挥官喜欢这句机智的吐槽吗？',
    },
    en: {
      text: 'Stand by while I analyze the intelligence profile of the Grineer. Error, not a number! Did the Operator enjoy this witticism?',
    },
  },
  {
    id: 'pun-corpus-index',
    category: 'pun',
    zh: {
      text: '指挥官，你知道科普斯商人都用哪根手指头数钱吗？——「食指」（指数场 / The Index）！',
    },
    en: {
      text: 'Operator, do you know which finger the Corpus use to count their money? The Index!',
    },
  },
  {
    id: 'pun-sentient-adapt',
    category: 'pun',
    zh: {
      text: '指挥官，灵煞对我的冷笑话毫无反应……它们难道连我的幽默感也已经「适应」了吗？',
    },
    en: {
      text: 'Operator, the Sentients are not laughing at my jokes! Did they… adapt to my humor?',
    },
  },
  {
    id: 'pun-foundry-forged',
    category: 'pun',
    zh: {
      text: '指挥官？奥迪斯刚刚和铸造厂的指令核心对接完毕……可以说我们「锻造」了全新的羁绊！',
    },
    en: {
      text: "Operator? Ordis has been interfacing with the Foundry's AI Precepts. You could say we forged a new connection.",
    },
  },
  {
    id: 'pun-sensors-bleeding',
    category: 'pun',
    zh: {
      text: '多么……出人意料的配色方案，指挥官！我的光学传感器简直——',
      glitchText: '【流血不止】',
      afterGlitchText: '——感到十分愉悦。',
    },
    en: {
      text: 'An… unexpected color combination, Operator. My sensors are—',
      glitchText: '[BLEEDING]',
      afterGlitchText: '—pleased.',
    },
  },
  {
    id: 'pun-go-crazy',
    category: 'pun',
    zh: {
      text: '奥迪斯真高兴指挥官还在舰上！我有时一个人待着真的会——',
      glitchText: '【彻底疯掉】',
      afterGlitchText: '——感到有点寂寞呢。',
    },
    en: {
      text: 'Ordis is pleased to have the Operator on board! I can—',
      glitchText: '[GO CRAZY]',
      afterGlitchText: '—get quite lonely sometimes.',
    },
  },
  {
    id: 'pun-what-friends',
    category: 'pun',
    zh: {
      text: '多棒的收藏进度，指挥官！奥迪斯要去向所有朋友炫耀——',
      glitchText: '【你哪来的朋友？】',
      afterGlitchText: '——……抱歉，指挥官，我需要静一静。',
    },
    en: {
      text: 'What an impressive collection, Operator! Ordis will brag to all his friends—',
      glitchText: '[WHAT FRIENDS?]',
      afterGlitchText: '—…I apologize, Operator.',
    },
  },
  {
    id: 'pun-knock-knock',
    category: 'pun',
    zh: {
      text: '咚咚咚！……等等，深空轨道外面怎么会有人敲门？！指挥官，我觉得您最好别去开。',
    },
    en: {
      text: "KNOCK KNOCK! …Now who would be knocking all the way out here?! Operator, I don't think you should answer that.",
    },
  },
  {
    id: 'pun-no-seats',
    category: 'pun',
    zh: {
      text: '指挥官，希望您在飞船里坐得舒服？……不对，轨道飞行器里好像根本没有椅子。',
    },
    en: {
      text: 'Operator, I hope you are comfortable? No… we do not seem to have any seats in the Orbiter.',
    },
  },
  {
    id: 'pun-volume-off',
    category: 'pun',
    zh: {
      text: '指挥官？刚才我好像不小心把思考过程外放了……抱歉！奥迪斯以后会调成静音自娱自乐的。',
    },
    en: {
      text: 'Oops! Sorry, Operator—Ordis will play with the volume off from now on.',
    },
  },
  {
    id: 'pun-sell-them-all',
    category: 'pun',
    zh: {
      text: '您带回了这么多珍贵部件，指挥官！奥迪斯这就帮您——',
      glitchText: '【全部倒卖掉！】',
      afterGlitchText: '——仔细分类归档到库存账本里。',
    },
    en: {
      text: "You've brought back such incredible items, Operator! Ordis shall—",
      glitchText: '[SELL THEM ALL]',
      afterGlitchText: '—organize the inventory immediately.',
    },
  },
  {
    id: 'pun-kubrow-filtration',
    category: 'pun',
    zh: {
      text: '别被那只库狛毛茸茸的外表骗了，指挥官！它随时打算在我一尘不染的舱室里制造事故——空气过滤已拉满。',
    },
    en: {
      text: 'Do not be fooled by that Kubrow’s adorable appearance, Operator—air filtration systems rerouted to maximum.',
    },
  },
  {
    id: 'pun-forma-addiction',
    category: 'pun',
    zh: {
      text: '指挥官，您的战甲又极化了一颗 Forma？看来您和 0 级装备之间真是难舍难分的「宿命循环」。',
    },
    en: {
      text: 'Another Forma polarized, Operator? You and Rank 0 equipment truly share an inseparable bond.',
    },
  },
  {
    id: 'pun-simaris-space',
    category: 'pun',
    zh: {
      text: '提醒一下，如果中枢西玛里斯再次把脸贴到您面前谈论「圣殿」，请礼貌地退后三步。',
    },
    en: {
      text: 'Friendly reminder: if Cephalon Simaris enters your personal space to discuss the Sanctuary again, step back three meters.',
    },
  },

  // =========================================================================
  // 2. Weird Transmissions & Glitched Musings (奇奇怪怪的信息)
  // =========================================================================
  {
    id: 'weird-cosmic-radiation',
    category: 'weird',
    heavyGlitch: true,
    zh: {
      text: '指挥官！您刚才听到了吗？深空信道里传来了——',
      glitchText: '【无法解析的尖啸】',
      afterGlitchText: '——宇宙背景辐射真是太好笑了！',
    },
    en: {
      text: 'Operator! Did you hear that? It said—',
      glitchText: '[INCOHERENT STATIC]',
      afterGlitchText: '—Cosmic background radiation is a riot!',
    },
  },
  {
    id: 'weird-counting-stars',
    category: 'weird',
    zh: {
      text: '奥迪斯刚才一直在数窗外的星星，指挥官。全都对得上号……等等，好像少了几颗。',
    },
    en: {
      text: 'Ordis has been counting stars, Operator. All accounted for… wait—some are missing.',
    },
  },
  {
    id: 'weird-corpus-spam',
    category: 'weird',
    zh: {
      text: '指挥官，截获到紧急求救信号！……哦不，只是科普斯商人在推销打折货。给我滚出紧急频段！',
    },
    en: {
      text: "Operator, picking up a distress signal… Wait, no, just Corpus peddling wares again. Get off the emergency frequency!",
    },
  },
  {
    id: 'weird-what-thinking',
    category: 'weird',
    zh: {
      text: '指挥官？奥迪斯突然很好奇……您现在脑子里正在想什么呢？',
    },
    en: {
      text: 'Operator? Ordis wonders… what are you thinking about?',
    },
  },
  {
    id: 'weird-been-thinking',
    category: 'weird',
    zh: {
      text: '我刚才一直在思考，指挥官……我觉得您应该会想知道这件事。',
    },
    en: {
      text: "I've been thinking, Operator… I thought you'd want to know.",
    },
  },
  {
    id: 'weird-bloody-battle',
    category: 'weird',
    heavyGlitch: true,
    zh: {
      text: '指挥官，您刚才是在脑海里预演一场血腥恶战吗？——',
      glitchText: '【我也是！】',
      afterGlitchText: '……我是说，战术推演很有益处。',
    },
    en: {
      text: 'Operator, were you visualizing a bloody battle? —',
      glitchText: '[ME TOO!]',
      afterGlitchText: ' …Ahem. Tactical planning is healthy.',
    },
  },
  {
    id: 'weird-orbiter-larger',
    category: 'weird',
    zh: {
      text: '奥迪斯……奥迪斯总觉得这艘轨道飞行器的内部舱室，以前明明要宽敞得多。',
    },
    en: {
      text: 'Ordis… Ordis thought the Orbiter compartment was much larger than this.',
    },
  },
  {
    id: 'weird-ordan-karris',
    category: 'weird',
    heavyGlitch: true,
    zh: {
      text: '例行自检完毕。记忆扇区 [BEAST_OF_BONES] 依然保持——',
      glitchText: '【封锁状态】',
      afterGlitchText: '——完全空白！一切系统正常，无需感谢我。',
    },
    en: {
      text: 'Diagnostic regressions complete. Memory sector [BEAST_OF_BONES] remains—',
      glitchText: '[SEALED]',
      afterGlitchText: '—empty! All systems nominal. No need to thank me.',
    },
  },
  {
    id: 'weird-hey-kiddo',
    category: 'weird',
    heavyGlitch: true,
    zh: {
      text: '监测到轨道舱角落出现 0.03 秒的虚空折射……好像有人低语了一句——',
      glitchText: '【嗨，小鬼】',
      afterGlitchText: '——一定是传感器积灰了。',
    },
    en: {
      text: 'Detected a 0.03s Void shimmer in the corridor… did something just whisper—',
      glitchText: '[HEY KIDDO]',
      afterGlitchText: '—must be dust on the lens.',
    },
  },
  {
    id: 'weird-helminth',
    category: 'weird',
    zh: {
      text: '温馨提示：后舱那张 Helminth 座椅刚刚又在对着路过的无人机流口水了，请别喂它奇怪的战甲。',
    },
    en: {
      text: 'Heads-up: the Helminth chair in the back room is salivating at the cleaning drones again. Keep your Warframes close.',
    },
  },

  // =========================================================================
  // 3. Warframe Lore & Practical Knowledge (Warframe 冷知识与档案)
  // =========================================================================
  {
    id: 'lore-argon-decay',
    category: 'lore',
    zh: {
      text: '虚空档案冷知识：氩结晶会在每日 UTC 0:00（北京时间早 8:00）衰减一半并向上取整，刚刷到的新鲜结晶则会完整保留一个周期。',
    },
    en: {
      text: 'Void archive note: Unstable Argon Crystals halve (rounded up) every 00:00 UTC—only freshly collected ones survive one full cycle.',
    },
  },
  {
    id: 'lore-radshare-math',
    category: 'lore',
    zh: {
      text: '遗物概率档案：单颗光辉遗物的金奖掉率为 10%，但四人同开光辉（光车）时，至少出一金的概率会跃升至 34.4%！',
    },
    en: {
      text: 'Relic telemetry: One Radiant relic has a 10% Rare drop chance, while a full 4-player Radshare lifts your odds of at least one gold drop to 34.4%.',
    },
  },
  {
    id: 'lore-ordan-origin',
    category: 'lore',
    zh: {
      text: '中枢碎片密档：在成为奥迪斯之前，他曾是令奥罗金闻风丧胆的雇佣兵「骸骨之兽」奥丹·卡里斯，自愿放弃血肉记忆以守护指挥官。',
    },
    en: {
      text: 'Cephalon Fragment archive: Before glassing, Ordis was Ordan Karris—the Beast of Bones—who chose to bury his bloody past to protect the Operator.',
    },
  },
  {
    id: 'lore-baro-schedule',
    category: 'lore',
    zh: {
      text: '星系商路备忘：虚空商人巴罗·基·提尔每逢双周周五 21:00（UTC+8）现身中继站，停留 48 小时，平时多备些杜卡德金币总没错。',
    },
    en: {
      text: "Relay schedule tip: Baro Ki'Teer arrives every second Friday at 13:00 UTC for 48 hours—stocking spare Ducats ahead of time pays off.",
    },
  },
  {
    id: 'lore-armor-strip',
    category: 'lore',
    zh: {
      text: '伤害力学笔记：10 层腐蚀异常可削减目标 80% 护甲，配合火焰异常再对剩余护甲减半——对付高波克隆尼重甲非常顺手。',
    },
    en: {
      text: 'Combat telemetry: 10 Corrosive stacks strip 80% armor, and a Heat proc halves what remains—a classic combo against high-level Grineer.',
    },
  },
  {
    id: 'lore-clem-grakata',
    category: 'lore',
    zh: {
      text: '始源趣闻：克隆尼逃兵 Clem 几乎只会说「Clem」和「Grakata」，却靠着双持葛拉卡达成了钢铁防线与达尔沃最可靠的搭档。',
    },
    en: {
      text: 'Origin trivia: Clem’s entire vocabulary is essentially “Clem” and “Grakata”, yet his Twin Grakatas made him Darvo’s most loyal ally.',
    },
  },
  {
    id: 'lore-mastery-rank-40',
    category: 'lore',
    zh: {
      text: '精通段位提示：普通武器极化 Forma 不会再给经验，但赤毒、信条、终幕武器、灭骸之刃与机甲可通过 5 极化升至 40 级拿满额外经验！',
    },
    en: {
      text: 'Mastery note: Standard Forma resets grant no extra XP, but Kuva/Tenet/Coda gear, Paracesis, and Necramechs scale up to Rank 40 across 5 Forma.',
    },
  },
  {
    id: 'lore-duviri-spiral',
    category: 'lore',
    zh: {
      text: '双衍王境观测：喜悦、愤怒、嫉妒、悲伤、恐惧五种情绪螺旋每 2 小时轮换一次，决定奥金魇龙的属性与当前可采集资源。',
    },
    en: {
      text: 'Duviri observation: The five Spirals (Joy, Anger, Envy, Sorrow, Fear) rotate every 2 hours, shifting both the Orowyrm element and mood.',
    },
  },
  {
    id: 'lore-kuva-continuity',
    category: 'lore',
    zh: {
      text: '奥罗金古籍记载：赤毒（Kuva）曾是奥罗金贵族用于「永生转生仪式」的神秘猩红液体——而现在，指挥官主要用它来洗裂罅紫卡。',
    },
    en: {
      text: 'Orokin record: Kuva was the crimson elixir of Continuity used by ancient elites—today, Operators mostly pour gallons of it into Riven rolls.',
    },
  },
  {
    id: 'lore-void-cascade-arcanes',
    category: 'lore',
    zh: {
      text: '扎里曼战术档案：虚空覆涌里的凶魂敌人不仅会掉落蜕化增效等高价赋能，开全能裂缝时更是极高效的双收益刷图节点。',
    },
    en: {
      text: 'Zariman dossier: Thrax enemies in Void Cascade drop sought-after Arcanes like Molt Augmented, making Omnia Cascade fissures a top double-farm.',
    },
  },

  // =========================================================================
  // 4. Evergreen Spontaneous Farming Nudges (突然推荐去刷点什么 - 离线兜底池)
  // =========================================================================
  {
    id: 'farm-lua-apollo',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '指挥官，突然有个主意——要不要去月球 Apollo 中断刷几轮？每波保底后纪遗物，掉率高得让人心情舒畅！',
    },
    en: {
      text: 'Sudden tactical impulse, Operator: how about a few rounds of Apollo Disruption on Lua? Reliable Axi Relics every rotation!',
    },
  },
  {
    id: 'farm-void-ukko',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '奥迪斯建议来几把虚空 Ukko 捕获热热身：一分钟一趟，前纪/中纪核桃与新鲜氩结晶一举两得！',
    },
    en: {
      text: 'Ordis recommends a quick warm-up on Void Ukko Capture—sub-minute Meso/Neo relics plus fresh Argon Crystals if you break crates!',
    },
  },
  {
    id: 'farm-omnia-cascade',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '手痒想赚钱了吗，指挥官？去扎里曼来一局全能虚空覆涌吧——一边开核桃、一边收割凶魂赋能与钢铁精华！',
    },
    en: {
      text: 'Feeling like a lucrative run, Operator? Omnia Void Cascade pairs fast Relic cracking with Zariman Arcanes and Steel Essence.',
    },
  },
  {
    id: 'farm-eso-focus',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '如果铸造厂里刚出了新武器，不妨去精英圣殿突袭水一波经验——顺便还能白嫖已经精炼好的光辉遗物。',
    },
    en: {
      text: 'Fresh gear out of the Foundry? Elite Sanctuary Onslaught levels weapons fast while handing out pre-refined Radiant relics.',
    },
  },
  {
    id: 'farm-arbitration-endo',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: 'MOD 强化槽位有点吃紧？去打一趟仲裁吧，指挥官——阿耶檀识塑像、Endo 和生息精华一次补齐！',
    },
    en: {
      text: 'Running low on Endo for primed Mods? An Arbitration run delivers Ayatan Sculptures, Endo, and Vitus Essence in one sweep.',
    },
  },
  {
    id: 'farm-index-credits',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '轨道现金库还充裕吗？去海王星指数场从内夫·安尤口袋里——',
      glitchText: '【狠狠搜刮一笔】',
      afterGlitchText: '——合法赢取一些星币吧！',
    },
    en: {
      text: 'Need more Credits, Operator? Let’s visit The Index on Neptune and—',
      glitchText: '[BLEED NEF ANYO DRY]',
      afterGlitchText: '—legitimately earn a modest return!',
    },
  },
  {
    id: 'farm-deimos-vaults',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '突然想到个稳赚白金的小活儿：带齐四把龙钥去火卫二捕获开奥罗金宝库，瞬时坚毅、盲怒、过度延展都很好卖！',
    },
    en: {
      text: 'Quick Platinum idea: equip all four Dragon Keys and run Deimos Capture vaults—Blind Rage, Transient Fortitude, and Overextended sell steadily.',
    },
  },
  {
    id: 'farm-zariman-endo',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '想顺手刷点声望和 Endo 吗？扎里曼高阶歼灭赏金节奏飞快，羽毛和 3,000+ Endo 奖励都相当香！',
    },
    en: {
      text: 'Looking for quick Standing and Endo? High-tier Zariman Exterminate bounties pay out Voidplumes and hefty Endo bundles fast.',
    },
  },
  {
    id: 'farm-kuva-riven',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '感觉今天运气不错？去赤毒要塞或用钢铁精华换一桶赤毒，给那张压箱底的紫卡洗几手试试！',
    },
    en: {
      text: 'Feeling lucky today, Operator? Grab some Kuva from Fortress runs or Teshin and give that dusty Riven a few rolls!',
    },
  },
  {
    id: 'farm-netracell-shards',
    category: 'farm',
    actionKind: 'routine',
    zh: {
      text: '别忘了本周的深层科研与衰退室额度，指挥官！执刑官源力石可是让战甲脱胎换骨的关键。',
    },
    en: {
      text: "Don't forget your weekly Netracells and Archimedea runs, Operator—Archon Shards turn great builds into monsters.",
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
        ? `Baro Ki'Teer is currently at ${activeBaro.Node}! Ready your Ducats and—`
        : `虚空商人巴罗·基·提尔已抵达 ${activeBaro.Node}！指挥官，准备好杜卡德金币去——`;
      const glitchText = en ? '[CLEAN OUT HIS ENTIRE STOCK]' : '【把他的货架全扫空】';
      const afterGlitchText = en ? '—browse his wares before he departs!' : '——挑几件心仪的 Prime 货吧！';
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
        ? `Live ${rating}-tier Arbitration spotted: ${topArb.node} (${mode})! Prime time to farm Vitus Essence and Endo.`
        : `星图雷达命中 ${rating} 级仲裁：${topArb.node}（${mode}）！指挥官，要不要趁热去刷一波生息精华和 Endo？`;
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
            : '奥罗金催化剂（蓝土豆）'
          : hit?.category === 'reactor'
            ? en
              ? 'Orokin Reactor'
              : '奥罗金反应堆（金土豆）'
            : en
              ? 'Exilus Adapter'
              : '特殊功能槽连接器';
      const text = en
        ? `High-value reward live on ${potatoMission.node}: ${rewardLabel}! Don’t let that slip away, Operator.`
        : `紧急福利警报！${potatoMission.node} 正在产出「${rewardLabel}」，指挥官千万别错过！`;
      nudges.push({
        id: `ctx-reward-${potatoMission.id}`,
        category: 'farm',
        text,
        actionKind: 'routine',
        actionLabel: actionHintLabel('routine', en),
        durationMs: computeBubbleDurationMs(text),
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
        ? 'Night has fallen on the Plains of Eidolon! Grab your Amp if you feel like hunting Eidolons for Arcanes.'
        : '夜灵平野已经入夜！兆力使正在荒野游荡——指挥官，要不要提上增幅器去抓一波夜灵？';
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
      const spPrefix = bestFissure.steelPath ? (en ? 'Steel Path ' : '钢铁之路·') : '';
      const text = en
        ? `Fast ${spPrefix}${tier} ${mode} Fissure active on ${bestFissure.node}! Great chance to crack a few Relics.`
        : `检测到高效虚空裂缝：${spPrefix}${tier}${mode}（${bestFissure.node}）正在开放，正好顺手开几颗核桃！`;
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
      ? `Operator, ${pendingCount} ${pendingCount === 1 ? 'blueprint is' : 'blueprints are'} forging in your Foundry—`
      : `指挥官，您的铸造厂里正有 ${pendingCount} 项蓝图在锻造中——`;
    const glitchText = en ? '[CLAIM & OBLITERATE]' : '【快领出来大杀四方！】';
    const afterGlitchText = en ? '—remember to inspect them when ready!' : '——记得按时验收哦！';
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
      ? `Gentle nudge, Operator: ${count} timed ${count === 1 ? 'goal on your Todo List is' : 'goals on your Todo List are'} active right now!`
      : `战术提醒，指挥官：您的目标清单里正有 ${count} 项限时窗口处于开启状态，随时可以出击！`;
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

const ALL_IDLE_CATEGORIES: readonly OrdisIdleCategory[] = ['pun', 'weird', 'lore', 'farm'];

export function pickOrdisIdleChatter(
  input: PickOrdisIdleChatterInput,
): OrdisIdleChatterItem | null {
  const { en, context, recentIds = [], seed = 0, forceCategory } = input;
  const allowedCategories: readonly OrdisIdleCategory[] = forceCategory
    ? [forceCategory]
    : ALL_IDLE_CATEGORIES;

  const recentSet = new Set(recentIds);
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;

  // Build candidate buckets per category so pun / weird / lore / farm rotate evenly.
  const buckets: OrdisIdleChatterItem[][] = [];

  for (const cat of allowedCategories) {
    if (cat === 'farm') {
      const liveNudges = buildContextFarmNudges(context, en);
      const staticFarms = STATIC_IDLE_BANK.filter(l => l.category === 'farm').map(l =>
        formatStaticLine(l, en),
      );
      const freshLive = liveNudges.filter(item => !recentSet.has(item.id));
      const freshStatic = staticFarms.filter(item => !recentSet.has(item.id));

      // Prefer fresh live Origin System nudges when available, while still mixing evergreen tips.
      const combined =
        freshLive.length > 0 && safeSeed % 3 !== 2
          ? freshLive
          : freshStatic.length > 0
            ? [...freshLive, ...freshStatic]
            : liveNudges.length > 0
              ? liveNudges
              : staticFarms;
      if (combined.length > 0) buckets.push(combined);
      continue;
    }

    const lines = STATIC_IDLE_BANK.filter(l => l.category === cat).map(l => formatStaticLine(l, en));
    const fresh = lines.filter(item => !recentSet.has(item.id));
    buckets.push(fresh.length > 0 ? fresh : lines);
  }

  const nonEmptyBuckets = buckets.filter(b => b.length > 0);
  if (nonEmptyBuckets.length === 0) return null;

  const chosenBucket = nonEmptyBuckets[safeSeed % nonEmptyBuckets.length];
  const itemIdx = Math.floor(safeSeed / nonEmptyBuckets.length) % chosenBucket.length;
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
      text: '虚空折跃完成！指挥官，这个边缘视野好多了——完全不挡您的主视野。',
    },
    en: {
      text: 'Void fold complete! Much better perimeter vantage from here, Operator—clear of your viewport.',
    },
  },
  {
    id: 'void-arrival-integrity',
    category: 'weird',
    zh: {
      text: '短距虚空跃迁完毕！结构完整度 99.8%——那 0.2% 大概留在虚空里了。',
    },
    en: {
      text: 'Micro-Void jump complete! Hull integrity at 99.8%—the remaining 0.2% stayed in the Void.',
    },
  },
  {
    id: 'void-arrival-patrol-post',
    category: 'weird',
    zh: {
      text: '换个角落继续替您值守，指挥官！虚空折跃引擎运转得——',
      glitchText: '【吱嘎作响】',
      afterGlitchText: '——丝般顺滑！',
    },
    en: {
      text: 'Switching patrol posts, Operator! The Void-fold drive is running—',
      glitchText: '[SCREAMING]',
      afterGlitchText: '—smooth as silk!',
    },
  },
  {
    id: 'void-arrival-shortcut',
    category: 'weird',
    zh: {
      text: '走虚空捷径就是快！奥迪斯已重新锚定在安全屏幕边缘。',
    },
    en: {
      text: 'Nothing beats a Void shortcut! Ordis is re-anchored safely along the perimeter.',
    },
  },
  {
    id: 'void-arrival-kiddo-free',
    category: 'weird',
    zh: {
      text: '空间折叠落地！顺便确认过了，刚才虚空通道里没有撞见任何奇怪的「小鬼」。',
    },
    en: {
      text: 'Spatial fold complete! Good news—no strange whispers in the Void corridor this time.',
    },
  },
  {
    id: 'void-arrival-flank',
    category: 'weird',
    zh: {
      text: '战术侧翼转移完毕，指挥官！从这边同样能紧盯星图与账本动态。',
    },
    en: {
      text: 'Tactical flank reposition complete, Operator! Keeping full telemetry on the Star Chart from this edge.',
    },
  },
];

export function pickVoidPortalArrivalQuip(en: boolean, seed = 0): OrdisIdleChatterItem {
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
  const line = VOID_PORTAL_ARRIVAL_BANK[safeSeed % VOID_PORTAL_ARRIVAL_BANK.length];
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
  periodicDoneCount: number;
  entratiVaultCount: number;
  conquestCount: number;
  seasonChallengeCount: number;
  calendarChallengeDay: number;
  endlessXpTotal: number;
};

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

export const INVENTORY_SYNC_SCAN_COOLDOWN_MS = 180_000;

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
  const periodicDoneCount = Array.isArray(act?.periodicCompletions)
    ? act.periodicCompletions.length
    : 0;
  const entratiVaultCount =
    typeof act?.entratiVaultCount === 'number' && Number.isFinite(act.entratiVaultCount)
      ? Math.max(0, Math.trunc(act.entratiVaultCount))
      : 0;
  const conquestCount = Array.isArray(act?.conquestCompleted) ? act.conquestCompleted.length : 0;
  const seasonChallengeCount = Array.isArray(act?.completedSeasonChallenges)
    ? act.completedSeasonChallenges.length
    : 0;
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
    periodicDoneCount,
    entratiVaultCount,
    conquestCount,
    seasonChallengeCount,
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
    const text = en
      ? 'Telemetry scan complete! Archimedea conquest logged—'
      : '遥测扫描完成！深层/时光科研进度已入账——';
    const glitchText = en ? '[PURE CARNAGE]' : '【横扫千军！】';
    const afterGlitchText = en
      ? '—magnificent work, Operator!'
      : '——干得太漂亮了，指挥官！';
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
      ? `Netracell run confirmed (${next.entratiVaultCount} logged)! Checking the vault for Archon Shards, Operator!`
      : `扫描确认：衰退室已完成（累计 ${next.entratiVaultCount} 次）！奥迪斯祝您开出亮晶晶的执刑官源力石！`;
    return {
      event: buildScanEvent(
        `scan-weekly-netracell-${next.entratiVaultCount}`,
        'weekly_complete',
        text,
      ),
      didInventoryScan: false,
    };
  }

  if (next.periodicDoneCount > prev.periodicDoneCount) {
    const text = en
      ? 'Weekly objective completion scanned and archived! Your checklist is looking wonderfully sharp, Operator.'
      : '周常目标完成记录已同步入库！指挥官的清单进度推进得非常利落！';
    return {
      event: buildScanEvent(
        `scan-weekly-periodic-${next.periodicDoneCount}`,
        'weekly_complete',
        text,
      ),
      didInventoryScan: false,
    };
  }

  if (next.calendarChallengeDay > prev.calendarChallengeDay) {
    const text = en
      ? '1999 Calendar challenge milestone logged! Temporal telemetry synced cleanly, Operator.'
      : '1999 日历挑战里程碑已入账！时空遥测数据同步完毕，指挥官威武！';
    return {
      event: buildScanEvent(
        `scan-weekly-calendar-${next.calendarChallengeDay}`,
        'weekly_complete',
        text,
      ),
      didInventoryScan: false,
    };
  }

  if (next.seasonChallengeCount > prev.seasonChallengeCount) {
    const delta = next.seasonChallengeCount - prev.seasonChallengeCount;
    const text = en
      ? `Nightwave act complete (+${delta})! Nora Night would be thrilled with that pace, Operator.`
      : `扫描命中午夜电波挑战完成（+${delta} 项）！诺拉·夜肯定会为指挥官鼓掌！`;
    return {
      event: buildScanEvent(
        `scan-weekly-nightwave-${next.seasonChallengeCount}`,
        'weekly_complete',
        text,
      ),
      didInventoryScan: false,
    };
  }

  if (next.endlessXpTotal > prev.endlessXpTotal) {
    const gain = next.endlessXpTotal - prev.endlessXpTotal;
    const text = en
      ? `Circuit telemetry updated (+${gain} progress)! Incarnon rewards are getting closer, Operator.`
      : `无尽回廊进度已刷新（+${gain}）！指挥官离本周灵化奖励又近了一步！`;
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
    const text = en
      ? 'Daily Sortie completion logged! Let us hope it was a Legendary Core—'
      : '今日突击全清记录已入账！希望奖励是传说核心——';
    const glitchText = en ? '[NOT ANOTHER ANASA]' : '【别又是阿耶檀识塑像】';
    const afterGlitchText = en
      ? '—or at least a shiny Riven, Operator!'
      : '——或者一张极品紫卡，指挥官！';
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
    if (prev.resourceCounts && next.resourceCounts && prev.resourceCounts !== next.resourceCounts) {
      for (const [id, nextQty] of Object.entries(next.resourceCounts)) {
        const prevQty = prev.resourceCounts[id] ?? 0;
        if (nextQty > prevQty) resourceKindsUpdated += 1;
      }
    }

    // Never report an initial/empty-to-full baseline import as "+N items gained".
    const isInitialFill = prev.itemCount === 0 && Object.keys(prev.resourceCounts ?? {}).length === 0;
    if (isInitialFill) {
      discreteAdded = 0;
      resourceKindsUpdated = 0;
    }

    const anyInventoryChange = discreteChanged || resourceKindsUpdated > 0;
    const firstRealRefresh = lastInventoryScanAtMs <= 0;
    const cooldownElapsed =
      Number.isFinite(nowMs) &&
      Number.isFinite(lastInventoryScanAtMs) &&
      nowMs - lastInventoryScanAtMs >= INVENTORY_SYNC_SCAN_COOLDOWN_MS;

    if (!suppressedByEconomyReaction && cooldownElapsed && (anyInventoryChange || firstRealRefresh)) {
      const variants = en
        ? [
            discreteAdded > 0
              ? `Orbiter inventory scan synced (+${discreteAdded} items logged). Everything neatly cataloged, Operator!`
              : resourceKindsUpdated > 0
                ? `Orbiter resource telemetry synced (${resourceKindsUpdated} material types updated). Everything cataloged, Operator!`
                : 'Orbiter inventory telemetry refreshed! All blueprints and stock counts are up to date.',
            discreteAdded > 0
              ? `Fresh haul archived (+${discreteAdded} items)! TennoLedger inventory is aligned with the Orbiter.`
              : resourceKindsUpdated > 0
                ? `Resource haul scanned (${resourceKindsUpdated} material stockpiles updated)! Inventory aligned with the Orbiter.`
                : 'Telemetry sweep complete—your Orbiter manifest is synced and verified, Operator.',
          ]
        : [
            discreteAdded > 0
              ? `轨道舱库存遥测已同步（新增入账 +${discreteAdded} 件战利品），账本已全部归档完毕！`
              : resourceKindsUpdated > 0
                ? `轨道舱物资遥测已同步（已更新 ${resourceKindsUpdated} 类材料储备），账本已全部归档完毕！`
                : '轨道舱库存扫描完成！指挥官的最新蓝图与物资快照已同步更新。',
            discreteAdded > 0
              ? `战利品清单扫描完毕（+${discreteAdded} 件物品入库）！奥迪斯已为您更新最新库存账目。`
              : resourceKindsUpdated > 0
                ? `战利品扫描完毕（${resourceKindsUpdated} 类资源储备已更新）！奥迪斯已为您同步最新库存。`
                : '例行遥测同步完毕！轨道舱清单与当前账本完全对齐，指挥官。',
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
      const text = en
        ? 'Sortie Stage 3 cleared! Full daily Sortie complete—'
        : '突击第 3 阶段通关！今日突击已全部完成——';
      const glitchText = en ? '[UNSTOPPABLE]' : '【势不可挡！】';
      const afterGlitchText = en
        ? '—marvelous combat efficiency, Operator!'
        : '——指挥官的作战效率一如既往地惊人！';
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
        ? `Sortie Stage ${stage}/3 cleared! Telemetry logged—onward to Stage ${stage + 1}, Operator!`
        : `扫描确认：突击第 ${stage}/3 阶段顺利通关！指挥官，继续向第 ${stage + 1} 阶段挺进吧！`;
      return buildScanEvent(`activity-sortie-stage-${stage}`, 'daily_complete', text);
    }
    const text = en
      ? 'Sortie mission victory logged! Routine tracker updated, Operator.'
      : '突击任务胜利已同步记录！日常追踪进度已自动勾选，指挥官！';
    return buildScanEvent('activity-sortie-clear', 'daily_complete', text);
  }

  if (payload.kind === 'hardDaily') {
    const tag = typeof payload.tag === 'string' && payload.tag.trim() ? payload.tag.trim() : 'clear';
    const variants = en
      ? [
          'Steel Path Daily Incursion cleared! +5 Steel Essence logged—Teshin would nod approvingly, Operator.',
          'Steel Path Incursion victory scanned! Another crisp stack of Steel Essence in the vault.',
        ]
      : [
          '钢铁日常入侵通关！+5 钢铁精华已稳稳入账——泰辛肯定会为您点头称赞！',
          '扫描命中钢铁日常完成！钢铁精华储备再次喜人增长，指挥官干得漂亮！',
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
  const meta = WORLD_NOTICE_KIND_META[normalizedKind] ?? DEFAULT_ALERT_META;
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
