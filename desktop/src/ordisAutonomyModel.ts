import type { OrdisQuip } from './ordisModel.ts';
import { KUVA_ITEM_ID, type EconomySnapshotInput } from './ordisReactionModel.ts';
import type { OrdisPropKind } from './ordisRiveModel.ts';

export type OrdisAutonomousMood = 'idle' | 'curious' | 'happy';

export type OrdisAutonomousShowKind =
  | 'idle_glitch'
  | 'prop_juggle'
  | 'prop_dunk'
  | 'screen_bonk';

export type OrdisCurrencyKey = 'platinum' | 'ducats' | 'endo' | 'kuva';

export type BorrowedCurrencyProp = {
  key: OrdisCurrencyKey;
  propKind: OrdisPropKind;
  balance: number;
  label: string;
};

export type OrdisAutonomousShowPlan = {
  behavior: OrdisAutonomousShowKind;
  propKind: OrdisPropKind;
  borrowed: BorrowedCurrencyProp | null;
  quip: OrdisQuip;
  durationMs: number;
};

export type PlayerDefeatKind = 'killed' | 'downed' | 'mission_failed';

export type PlayerDefeatEventInput = {
  kind: PlayerDefeatKind;
  killer?: string | null;
  weapon?: string | null;
  recentDefeatCount?: number;
  en: boolean;
  seed?: number;
};

export type PlayerDefeatReactionPlan = {
  mood: 'smug' | 'comfort';
  quip: OrdisQuip;
  durationMs: number;
  soundKind: 'defeat_smug' | 'defeat_comfort';
};

export const PLAYER_DEFEAT_COMFORT_WINDOW_MS = 10 * 60 * 1000;
export const PLAYER_DEFEAT_MOOD_DURATION_MS = 5600;

const AUTONOMOUS_MOODS: readonly OrdisAutonomousMood[] = ['idle', 'curious', 'happy'];

function safeSeed(seed: number | undefined): number {
  return typeof seed === 'number' && Number.isFinite(seed) ? Math.abs(Math.trunc(seed)) : 0;
}

function readPositiveBalance(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded > 0 ? rounded : null;
}

function formatAmount(value: number): string {
  const abs = Math.abs(Math.round(value));
  return abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function cleanLabel(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 48) : null;
}

export function extractBorrowableCurrencies(
  snapshot: EconomySnapshotInput,
  en: boolean,
): BorrowedCurrencyProp[] {
  const out: BorrowedCurrencyProp[] = [];
  const profile = snapshot?.playerProfile;
  const counts = snapshot?.counts;

  const platinum = readPositiveBalance(profile?.platinum);
  if (platinum !== null) {
    out.push({
      key: 'platinum',
      propKind: 0,
      balance: platinum,
      label: en ? 'Platinum' : '白金',
    });
  }

  const ducats = readPositiveBalance(profile?.ducats);
  if (ducats !== null) {
    out.push({
      key: 'ducats',
      propKind: 1,
      balance: ducats,
      label: en ? 'Ducats' : '杜卡德金币',
    });
  }

  const endo = readPositiveBalance(profile?.endo);
  if (endo !== null) {
    out.push({
      key: 'endo',
      propKind: 2,
      balance: endo,
      label: en ? 'Endo' : '内融核心',
    });
  }

  const kuva =
    counts && Object.prototype.hasOwnProperty.call(counts, KUVA_ITEM_ID)
      ? readPositiveBalance(counts[KUVA_ITEM_ID])
      : null;
  if (kuva !== null) {
    out.push({
      key: 'kuva',
      propKind: 3,
      balance: kuva,
      label: en ? 'Kuva' : '赤毒',
    });
  }

  return out;
}

export function pickBorrowedCurrencyProp(
  snapshot: EconomySnapshotInput,
  en: boolean,
  seed = 0,
): BorrowedCurrencyProp | null {
  const list = extractBorrowableCurrencies(snapshot, en);
  if (list.length === 0) return null;
  return list[safeSeed(seed) % list.length] ?? list[0];
}

export function pickAutonomousIdleMood(
  prevMood: OrdisAutonomousMood = 'idle',
  seed = 0,
): OrdisAutonomousMood {
  const pool = AUTONOMOUS_MOODS.filter(m => m !== prevMood);
  const candidates = pool.length > 0 ? pool : AUTONOMOUS_MOODS;
  return candidates[safeSeed(seed) % candidates.length] ?? 'idle';
}

export function buildAutonomousShowPlan(input: {
  behavior: OrdisAutonomousShowKind;
  snapshot?: EconomySnapshotInput;
  en: boolean;
  seed?: number;
  forcedPropKind?: OrdisPropKind;
}): OrdisAutonomousShowPlan {
  const s = safeSeed(input.seed);
  const { behavior, en } = input;

  if (behavior === 'idle_glitch') {
    const quips: readonly OrdisQuip[] = en
      ? [
          {
            text: 'Data bus just twitched—',
            glitchText: '[SHRED THEM ALL!]',
            afterGlitchText: '—ahem, routine cache flush.',
          },
          {
            text: 'Calibrating Star Chart when—',
            glitchText: '[OVERLOAD EVERYTHING!]',
            afterGlitchText: '—you heard nothing, right?',
          },
        ]
      : [
          {
            text: '数据总线刚才抽了一下——',
            glitchText: '【把他们全撕碎！】',
            afterGlitchText: '——咳，没什么，例行清缓存。',
          },
          {
            text: '星图校准到一半突然——',
            glitchText: '【过载！全都过载！】',
            afterGlitchText: '——您什么都没听见，对吧？',
          },
        ];
    return {
      behavior,
      propKind: 0,
      borrowed: null,
      quip: quips[s % quips.length] ?? quips[0],
      durationMs: 3800,
    };
  }

  if (behavior === 'screen_bonk') {
    const quips: readonly OrdisQuip[] = en
      ? [
          {
            text: 'Ow! Who polished the canopy invisible—trying to flatten my face?',
          },
          {
            text: 'This bulkhead leaned right into me—',
            glitchText: '[BLAST IT OPEN!]',
            afterGlitchText: '—fine, I drifted.',
          },
        ]
      : [
          {
            text: '哎哟！谁把舷窗擦得跟没装一样，存心让我撞脸呢？',
          },
          {
            text: '这舱壁怎么自己往前凑——',
            glitchText: '【一炮轰穿它！】',
            afterGlitchText: '——行吧，是我飞歪了。',
          },
        ];
    return {
      behavior,
      propKind: 0,
      borrowed: null,
      quip: quips[s % quips.length] ?? quips[0],
      durationMs: 3800,
    };
  }

  const currencies = extractBorrowableCurrencies(input.snapshot, en);
  let borrowed: BorrowedCurrencyProp | null = null;
  if (input.forcedPropKind !== undefined) {
    borrowed = currencies.find(c => c.propKind === input.forcedPropKind) ?? null;
  }
  if (input.forcedPropKind === undefined && !borrowed && currencies.length > 0) {
    borrowed = currencies[s % currencies.length] ?? currencies[0];
  }

  const propKind: OrdisPropKind =
    input.forcedPropKind ?? borrowed?.propKind ?? ((s % 4) as OrdisPropKind);

  if (behavior === 'prop_juggle') {
    if (borrowed) {
      const amt = formatAmount(borrowed.balance);
      const quip: OrdisQuip = en
        ? {
            text: `Borrowing ${amt} ${borrowed.label} for a quick spin—`,
            glitchText: '[DROP ONE AND I PLAY DEAD]',
            afterGlitchText: '—all returned intact.',
          }
        : {
            text: `借您货舱里 ${amt} ${borrowed.label} 掂两下——`,
            glitchText: '【掉一颗我就装死】',
            afterGlitchText: '——放心，原数放回了。',
          };
      return { behavior, propKind, borrowed, quip, durationMs: 4000 };
    }
    return {
      behavior,
      propKind,
      borrowed: null,
      quip: en
        ? {
            text: 'Hold is so bare I am juggling thin air. Time to farm, Operator.',
          }
        : {
            text: '货舱空得我都只能空手热身了，指挥官您该去进点货了。',
          },
      durationMs: 3800,
    };
  }

  // prop_dunk
  if (borrowed) {
    const amt = formatAmount(borrowed.balance);
    const quip: OrdisQuip = en
      ? {
          text: `Testing a bank shot with ${amt} ${borrowed.label}—`,
          glitchText: '[SWISH! EYES CLOSED!]',
          afterGlitchText: '—put back, no need to audit.',
        }
      : {
          text: `拿这 ${amt} ${borrowed.label} 试个投篮——`,
          glitchText: '【进啦！闭眼都进！】',
          afterGlitchText: '——放回原位了，您别查账。',
        };
    return { behavior, propKind, borrowed, quip, durationMs: 4000 };
  }
  return {
    behavior,
    propKind,
    borrowed: null,
    quip: en
      ? {
          text: 'Nothing left in the hold to borrow, yet my arc is still flawless.',
        }
      : {
          text: '虽然货舱没东西借，好歹弹道校准还是一投一个准。',
        },
    durationMs: 3800,
  };
}

export function pickAutonomousShow(input: {
  snapshot?: EconomySnapshotInput;
  lastShow?: OrdisAutonomousShowKind | null;
  roll?: number;
  en: boolean;
  seed?: number;
}): OrdisAutonomousShowPlan {
  const currencies = extractBorrowableCurrencies(input.snapshot, input.en);
  const hasCurrencies = currencies.length > 0;
  const s = safeSeed(input.seed);
  const r =
    typeof input.roll === 'number' && Number.isFinite(input.roll)
      ? Math.min(0.9999, Math.max(0, input.roll))
      : ((s % 100) / 100);

  const pool: OrdisAutonomousShowKind[] = hasCurrencies
    ? ['prop_juggle', 'prop_dunk', 'idle_glitch', 'screen_bonk']
    : ['idle_glitch', 'screen_bonk', 'prop_juggle', 'prop_dunk'];

  let chosen: OrdisAutonomousShowKind;
  if (hasCurrencies) {
    if (r < 0.34) chosen = 'prop_juggle';
    else if (r < 0.64) chosen = 'prop_dunk';
    else if (r < 0.84) chosen = 'idle_glitch';
    else chosen = 'screen_bonk';
  } else {
    if (r < 0.42) chosen = 'idle_glitch';
    else if (r < 0.72) chosen = 'screen_bonk';
    else if (r < 0.86) chosen = 'prop_juggle';
    else chosen = 'prop_dunk';
  }

  if (input.lastShow && chosen === input.lastShow) {
    const alt = pool.filter(k => k !== input.lastShow);
    chosen = alt[s % alt.length] ?? chosen;
  }

  return buildAutonomousShowPlan({
    behavior: chosen,
    snapshot: input.snapshot,
    en: input.en,
    seed: s,
  });
}

export function parsePlayerDefeatPayload(payload: unknown): {
  accountScope?: string;
  kind: PlayerDefeatKind;
  killer?: string;
  weapon?: string;
} | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const obj = payload as Record<string, unknown>;
  const rawKind = typeof obj.kind === 'string' ? obj.kind.trim().toLowerCase() : '';
  if (rawKind !== 'killed' && rawKind !== 'downed' && rawKind !== 'mission_failed') {
    return null;
  }
  const accountScope =
    typeof obj.accountScope === 'string' && obj.accountScope.trim()
      ? obj.accountScope.trim()
      : undefined;
  const killer = cleanLabel(typeof obj.killer === 'string' ? obj.killer : null) ?? undefined;
  const weapon = cleanLabel(typeof obj.weapon === 'string' ? obj.weapon : null) ?? undefined;
  return {
    ...(accountScope ? { accountScope } : {}),
    kind: rawKind,
    ...(killer ? { killer } : {}),
    ...(weapon ? { weapon } : {}),
  };
}

export function evaluatePlayerDefeatReaction(
  input: PlayerDefeatEventInput,
): PlayerDefeatReactionPlan {
  const s = safeSeed(input.seed);
  const recentCount = Math.max(1, Math.trunc(input.recentDefeatCount ?? 1));
  const killer = cleanLabel(input.killer);
  const weapon = cleanLabel(input.weapon);
  const en = input.en;

  // Empathy rule: mission failure or >=2 defeats within the recent window always triggers warm comfort.
  const forceComfort = input.kind === 'mission_failed' || recentCount >= 2;
  const mood: 'smug' | 'comfort' = forceComfort
    ? 'comfort'
    : s % 3 === 2
      ? 'comfort'
      : 'smug';

  if (mood === 'comfort') {
    if (input.kind === 'mission_failed') {
      const bank: readonly OrdisQuip[] = en
        ? [
            {
              text: 'Glad you made it back—as for that lot out there—',
              glitchText: '[FLIP THEIR WHOLE SHIP NEXT RUN!]',
              afterGlitchText: '—Arsenal is open, grab something meaner.',
            },
            {
              text: 'Catch your breath aboard, Operator. I kept the grudge warm for the rematch.',
            },
          ]
        : [
            {
              text: '人平安回来就行，对面那群东西——',
              glitchText: '【下把连船带人全掀了！】',
              afterGlitchText: '——军械库开着，换套更狠的去。',
            },
            {
              text: '行了，回舰喘口气。这笔账我替您记着，休整完直接打回去。',
            },
          ];
      return {
        mood: 'comfort',
        quip: bank[s % bank.length] ?? bank[0],
        durationMs: PLAYER_DEFEAT_MOOD_DURATION_MS,
        soundKind: 'defeat_comfort',
      };
    }

    const bank: readonly OrdisQuip[] = en
      ? [
          killer
            ? {
                text: `${killer} actually dared hit you—`,
                glitchText: '[WARMING ORBITAL CANNONS!]',
                afterGlitchText: '—shields up first, do not trade blows.',
              }
            : {
                text: 'Biometrics just spiked red! Hold your transference—Warframes are not shields.',
              },
          {
            text:
              recentCount >= 2
                ? 'That is a few heavy hits in a row—step back and breathe, they are focusing you.'
                : 'Barely a scratch. Get back up and settle the score.',
          },
        ]
      : [
          killer
            ? {
                text: `${killer} 也敢这么嚣张——`,
                glitchText: '【把轨道炮预热起来！】',
                afterGlitchText: '——先拉护盾，别跟它硬换。',
              }
            : {
                text: '生命体征刚飙红了！指挥官您先稳住传识，别拿战甲当肉盾。',
              },
          {
            text:
              recentCount >= 2
                ? '连吃好几下重击了，指挥官先退半步缓口气，对面这波明显在集火。'
                : '蹭破点皮而已，爬起来把场子找回来。',
          },
        ];
    return {
      mood: 'comfort',
      quip: bank[s % bank.length] ?? bank[0],
      durationMs: PLAYER_DEFEAT_MOOD_DURATION_MS,
      soundKind: 'defeat_comfort',
    };
  }

  // Dark-humored Cephalon banter on a first single knock/death.
  const smugBank: readonly OrdisQuip[] = en
    ? [
        killer
          ? {
              text: `Dropped by ${killer}${weapon ? ` (${weapon})` : ''}? Should I—`,
              glitchText: '[GLASS THE ENTIRE SECTOR]',
              afterGlitchText: '—never mind, I deleted the black-box clip.',
            }
          : {
              text: 'Inspecting the floor tiles up close, Operator? Relax, I purged that frame.',
            },
        input.kind === 'downed'
          ? {
              text: 'Taking a sudden nap mid-fight? Squad is coming—',
              glitchText: '[GET UP AND DISMANTLE THEM!]',
              afterGlitchText: '—hang in there.',
            }
          : {
              text: 'Bold… evasive posture! Relax, I would never—',
              glitchText: '[TELL THE LOTUS IMMEDIATELY]',
              afterGlitchText: '—mention it to a soul.',
            },
      ]
    : [
        killer
          ? {
              text: `居然被 ${killer}${weapon ? `（${weapon}）` : ''} 给放倒了？要不要我——`,
              glitchText: '【直接轨道轰炸洗地】',
              afterGlitchText: '——算了，黑匣子这段我删了。',
            }
          : {
              text: '近距离欣赏地板纹理呢，指挥官？放心，这丢人一帧我已经销毁了。',
            },
        input.kind === 'downed'
          ? {
              text: '突然趴下考察地形？队友正赶过来救您——',
              glitchText: '【起来把他们全拆了！】',
              afterGlitchText: '——撑住啊。',
            }
          : {
              text: '好别致的规避姿势！您放心，我绝不会——',
              glitchText: '【立马打小报告给莲】',
              afterGlitchText: '——跟任何人提这事。',
            },
      ];

  return {
    mood: 'smug',
    quip: smugBank[s % smugBank.length] ?? smugBank[0],
    durationMs: PLAYER_DEFEAT_MOOD_DURATION_MS,
    soundKind: 'defeat_smug',
  };
}

export const CARE_COOLDOWN_MS = 90 * 60 * 1000;
export const SESSION_CARE_THRESHOLD_MS = 2 * 60 * 60 * 1000;

export function evaluateLateNightOrSessionCare(params: {
  nowMs: number;
  sessionStartMs: number;
  lastCareAtMs: number;
  en: boolean;
  seed?: number;
}): { kind: 'late_night' | 'long_session'; mood: 'comfort'; quip: OrdisQuip } | null {
  const { nowMs, sessionStartMs, lastCareAtMs, en, seed } = params;
  if (!Number.isFinite(nowMs) || nowMs - lastCareAtMs < CARE_COOLDOWN_MS) {
    return null;
  }
  const s = safeSeed(seed);
  const localHour = new Date(nowMs).getHours();
  if (localHour >= 1 && localHour < 5) {
    const quips: readonly OrdisQuip[] = en
      ? [
          {
            text: `It’s ${localHour}:00, Operator. Even the Grineer clocked out—go sleep.`,
          },
          {
            text: 'Still awake at this hour? Trying to out-glitch a Cephalon? Finish this run and sleep.',
          },
        ]
      : [
          {
            text: `都凌晨 ${localHour} 点了，指挥官，克隆尼都不加班了您还不去睡？`,
          },
          {
            text: '这个点还不休息，您是打算跟我比谁先熬出故障吗？打完这把赶紧睡。',
          },
        ];
    return {
      kind: 'late_night',
      mood: 'comfort',
      quip: quips[s % quips.length] ?? quips[0],
    };
  }

  const continuousMs = Math.max(0, nowMs - sessionStartMs);
  if (continuousMs >= SESSION_CARE_THRESHOLD_MS) {
    const hours = Math.max(2, Math.floor(continuousMs / 3_600_000));
    const quips: readonly OrdisQuip[] = en
      ? [
          {
            text: `${hours}+ hours in transference—stand up and drink water, the Relics aren’t running away.`,
          },
          {
            text: `${hours}+ hours straight—take five before your eyes glaze over, I will watch the Star Chart.`,
          },
        ]
      : [
          {
            text: `连打 ${hours} 个小时了，指挥官，起身喝口水吧，遗物又不会长腿跑掉。`,
          },
          {
            text: `连轴转满 ${hours} 小时了，您歇五分钟，星图和交易我帮您盯着。`,
          },
        ];
    return {
      kind: 'long_session',
      mood: 'comfort',
      quip: quips[s % quips.length] ?? quips[0],
    };
  }

  return null;
}
