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
            text: 'Minor optical bus hiccup—',
            glitchText: '[PURGE THE GRINEER]',
            afterGlitchText: ' …apologies, Operator. Reboot complete!',
          },
          {
            text: 'Recalibrating humor subroutines—',
            glitchText: '[SYSTEM OVERLOAD]',
            afterGlitchText: ' …ahem. All circuits nominal.',
          },
        ]
      : [
          {
            text: '光学总线轻微短路——',
            glitchText: '【把它们全拆成零件！】',
            afterGlitchText: ' ……抱歉指挥官，重启完毕！',
          },
          {
            text: '正在自检轨道账本模块——',
            glitchText: '【中枢过载】',
            afterGlitchText: ' ……咳，刚才什么也没发生，一切正常。',
          },
        ];
    return {
      behavior,
      propKind: 0,
      borrowed: null,
      quip: quips[s % quips.length] ?? quips[0],
      durationMs: 4200,
    };
  }

  if (behavior === 'screen_bonk') {
    const quips: readonly OrdisQuip[] = en
      ? [
          { text: 'Oof! Operator, you polished this viewport glass WAY too well… my sensors are spinning…' },
          { text: 'BONK! Spatial proximity sensor recalibration required—did the screen just move closer?!' },
        ]
      : [
          { text: '哎呀！指挥官，这块视口玻璃擦得太干净了……奥迪斯的光学核心都在转圈……' },
          { text: '咚！近距防撞传感器需要重新校准——刚刚是不是屏幕自己凑过来了？！' },
        ];
    return {
      behavior,
      propKind: 0,
      borrowed: null,
      quip: quips[s % quips.length] ?? quips[0],
      durationMs: 4400,
    };
  }

  const currencies = extractBorrowableCurrencies(input.snapshot, en);
  let borrowed: BorrowedCurrencyProp | null = null;
  if (input.forcedPropKind !== undefined) {
    borrowed = currencies.find(c => c.propKind === input.forcedPropKind) ?? null;
  }
  if (!borrowed && currencies.length > 0) {
    borrowed = currencies[s % currencies.length] ?? currencies[0];
  }

  const propKind: OrdisPropKind =
    input.forcedPropKind ?? borrowed?.propKind ?? ((s % 4) as OrdisPropKind);

  if (behavior === 'prop_juggle') {
    if (borrowed) {
      const amt = formatAmount(borrowed.balance);
      const quip: OrdisQuip = en
        ? {
            text: `Borrowing your ${amt} ${borrowed.label} from your profile for a quick juggling routine—don't worry, not a single piece dropped!`,
          }
        : {
            text: `指挥官，我从你的个人档案里借了 ${amt} ${borrowed.label} 练一会杂耍——放心，一枚都不会弄丢！`,
          };
      return { behavior, propKind, borrowed, quip, durationMs: 4800 };
    }
    return {
      behavior,
      propKind,
      borrowed: null,
      quip: en
        ? { text: 'Practicing zero-gravity juggling—just waiting for your next big vault haul, Operator!' }
        : { text: '零重力杂耍热身中——随时准备迎接指挥官的下一笔战利品入库！' },
      durationMs: 4600,
    };
  }

  // prop_dunk
  if (borrowed) {
    const amt = formatAmount(borrowed.balance);
    const quip: OrdisQuip = en
      ? {
          text: `Borrowing ${amt} ${borrowed.label} for a Grineer hoop trick shot… nothing but steel chain net!`,
        }
      : {
          text: `借你档案里的 ${amt} ${borrowed.label} 投一记克隆尼篮筐远投……空心刷网！`,
        };
    return { behavior, propKind, borrowed, quip, durationMs: 4800 };
  }
  return {
    behavior,
    propKind,
    borrowed: null,
    quip: en
      ? { text: 'Deploying salvaged Grineer hoop… swish! Ordis still has championship aim.' }
      : { text: '部署缴获的克隆尼装甲篮筐……空心入网！奥迪斯的投篮手感依然在线。' },
    durationMs: 4600,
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
            { text: 'Mission scrubbed, Operator—it happens to the best Tenno. Come back to the Orbiter, tune your build, and we will crush it next run.' },
            { text: 'Extraction missed, but your Warframe is intact. Take a breath, Operator—Ordis has your Arsenal ready whenever you want a rematch.' },
          ]
        : [
            { text: '任务失败没关系，指挥官！先回轨道飞行器喘口气、微调一下配卡，下一把我们连本带利打回来。' },
            { text: '别灰心，指挥官——哪怕最强的 Tenno 也会偶尔翻车。奥迪斯已替您备好军械库，随时准备复仇！' },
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
          {
            text: killer
              ? `Rough hit from ${killer}, Operator—stay steady! Ordis is routing extra shield telemetry your way.`
              : 'That was a nasty hit, Operator—shake it off! Ordis knows you have got this.',
          },
          {
            text:
              recentCount >= 2
                ? 'Two tough knocks in a row, Operator—breathe, roll through the burst, and take your time. Ordis believes in you!'
                : 'Downed is never defeated, Operator. Dust off your Warframe and show them who owns the Origin System!',
          },
        ]
      : [
          {
            text: killer
              ? `刚才被 ${killer} 偷袭得太狠了，指挥官别上头，稳住节奏！奥迪斯一直在为您加油。`
              : '刚才那一下真疼，指挥官别气馁！稳住走位，奥迪斯相信您马上就能翻盘。',
          },
          {
            text:
              recentCount >= 2
                ? '连续吃了几次重击，指挥官先别急——翻滚减伤稳一下护盾，打完这把我们顺手优化下生存卡！'
                : '倒地一次不算什么，指挥官！拍拍战甲站起来，让对面见识真正的 Tenno 实力。',
          },
        ];
    return {
      mood: 'comfort',
      quip: bank[s % bank.length] ?? bank[0],
      durationMs: PLAYER_DEFEAT_MOOD_DURATION_MS,
      soundKind: 'defeat_comfort',
    };
  }

  // Playful smug banter on a first single knock/death.
  const smugBank: readonly OrdisQuip[] = en
    ? [
        {
          text: killer
            ? `Oh dear, ${killer}${weapon ? ` (${weapon})` : ''} caught you blinking! Shall Ordis install training wheels on your Shield Gate?`
            : 'Oops—did the floor look extra comfortable, Operator? Ordis promises not to log that in the mastery archive.',
        },
        {
          text:
            input.kind === 'downed'
              ? 'Taking a tactical nap mid-firefight, Operator? Bold strategy—let us see if the squad revives you first!'
              : 'Spectacular ragdoll physics, Operator! 10/10 landing… now please get up and avenge your dignity.',
        },
      ]
    : [
        {
          text: killer
            ? `哎呀，被 ${killer}${weapon ? `（${weapon}）` : ''} 抓到破绽了呢！需要奥迪斯给您的护盾保险装个辅助轮吗？`
            : '哎呀指挥官，地板看起来很舒服吗？放心，奥迪斯绝不会把刚才那幕记进段位档案的～',
        },
        {
          text:
            input.kind === 'downed'
              ? '在枪林弹雨里突然进入“战术躺平”姿势？好大胆的策略，指挥官！快呼叫队友拉一把！'
              : '漂亮的空中翻滚落地，指挥官！满分 10 分……好了，快起来把刚才那个家伙轰上天吧！',
        },
      ];

  return {
    mood: 'smug',
    quip: smugBank[s % smugBank.length] ?? smugBank[0],
    durationMs: PLAYER_DEFEAT_MOOD_DURATION_MS,
    soundKind: 'defeat_smug',
  };
}
