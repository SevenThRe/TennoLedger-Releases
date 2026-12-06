import {
  DEFAULT_COMPANION_APPEARANCE,
  getCompanionBehaviorProfile,
  parseCompanionAppearance,
  type CompanionShowActionKind,
  type OrdisAppearance,
} from './companionPetRegistryModel.ts';
import type { OrdisQuip } from './ordisModel.ts';
import { KUVA_ITEM_ID, type EconomySnapshotInput } from './ordisReactionModel.ts';
import type { OrdisPropKind } from './ordisRiveModel.ts';

export type OrdisAutonomousMood = 'idle' | 'curious' | 'happy';

export type OrdisAutonomousShowKind = CompanionShowActionKind;

export const ORDIS_AUTONOMOUS_SHOW_KINDS: readonly OrdisAutonomousShowKind[] = [
  'relic_crack',
  'scanner_sweep',
  'shawzin_jam',
  'prop_juggle',
  'prop_dunk',
  'screen_bonk',
  'idle_glitch',
] as const;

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
  appearance?: OrdisAppearance;
}): OrdisAutonomousShowPlan {
  const s = safeSeed(input.seed);
  const { behavior, en } = input;
  const appearance = parseCompanionAppearance(input.appearance ?? DEFAULT_COMPANION_APPEARANCE);
  const isDaklo = appearance === 'daklo';
  const isDaFeiYu = appearance === 'dafeiyu';

  if (behavior === 'relic_crack') {
    const quips: readonly OrdisQuip[] = isDaklo
      ? en
        ? [
            {
              text: 'Unsealing this Void Relic per Tauron Academy archival protocol… radiant gold crystallization, specimen grade.',
            },
            {
              text: 'Reactant resonance aligned. Behold the gilded Forma crest within—classic Orokin craftsmanship.',
            },
          ]
        : [
            {
              text: '以陶隆学院古物规程启封这枚虚空遗物……金色结晶析出，保存品相堪称典藏级。',
            },
            {
              text: '虚空反应物配比精准。瞧这枚新析出的 Forma 纹章，不愧是正统奥罗金工艺。',
            },
          ]
      : isDaFeiYu
        ? en
          ? [
              {
                text: 'Hugging this shiny Void Relic super tight—boom, golden Forma drop! Extra white rice tonight~',
              },
              {
                text: 'Whale luck blessing activated! Look at that glowing gold drop—worth 2,000 Tokens of rice!',
              },
            ]
          : [
              {
                text: '抱紧这颗核桃用力搓一搓——哇出金啦！今晚白饭可以加双倍海苔！',
              },
              {
                text: '大肥鱼抱核桃欧气加持！金闪闪的 Forma 出来啦，够换 2000 Token 饭票！',
              },
            ]
        : en
          ? [
              {
                text: 'Channeling Void reactant into a spare Axi Relic—',
                glitchText: '[PURE OROKIN GOLD!]',
                afterGlitchText: '—cracked clean! Fresh Forma gleaming inside.',
              },
              {
                text: 'Ten reactant locked, cracking shell—gold tier! With luck this sharp, Operator, queue another fissure.',
              },
            ]
          : [
              {
                text: '借一颗后纪遗物试试虚空反应物共鸣——',
                glitchText: '【金光！是金光！】',
                afterGlitchText: '——出货了！这颗 Forma 成色真漂亮。',
              },
              {
                text: '十份反应物齐了，敲开看看——金色档位！指挥官，今天这手气不去连刷两把可亏了。',
              },
            ];
    return {
      behavior,
      propKind: 0,
      borrowed: null,
      quip: quips[s % quips.length] ?? quips[0],
      durationMs: 3900,
    };
  }

  if (behavior === 'scanner_sweep') {
    const quips: readonly OrdisQuip[] = isDaklo
      ? en
        ? [
            {
              text: 'Tauron owl optics have swept the perimeter: not the faintest anomaly escapes an Archivist’s gaze.',
            },
            {
              text: 'Crimson-gold ocular array calibrated. Surrounding sectors remain orderly and fit for study.',
            },
          ]
        : [
            {
              text: '陶隆夜枭目镜已完成全域巡检：一切微弱异动皆逃不过本馆长的视线。',
            },
            {
              text: '赤金光学阵列校准完毕，周边星域秩序井然，可随时查阅馆藏与星图。',
            },
          ]
      : isDaFeiYu
        ? en
          ? [
              {
                text: 'Ahoge sonar sweeping left and right~ target locked: steaming white rice bowl ahead!',
              },
              {
                text: 'Whale sonar ping complete! Every corner is sparkling clean and snack-safe~',
              },
            ]
          : [
              {
                text: '呆毛声呐左右扫描中～嘀嘀嘀！前方三米发现香喷喷的白饭一碗！',
              },
              {
                text: '鲸鱼声呐巡检完毕，附近安全无异常，主人可以安心刷图啦～',
              },
            ]
        : en
          ? [
              {
                text: 'Sweeping nearby sectors with optical sonar—',
                glitchText: '[TARGET LOCK ARMED!]',
                afterGlitchText: '—all green, not a single cloaked drone in range.',
              },
              {
                text: 'Tactical sensor pass complete: hull harmonics nominal and Star Chart lanes clear, Operator.',
              },
            ]
          : [
              {
                text: '顺手扫了一圈周边扇区——',
                glitchText: '【谁敢偷窥直接锁定！】',
                afterGlitchText: '——读数全绿，连半只潜隐虫都没有。',
              },
              {
                text: '光学探针巡检完毕：护盾谐振正常，星图航道净空，您可以安心挑装备。',
              },
            ];
    return {
      behavior,
      propKind: 0,
      borrowed: null,
      quip: quips[s % quips.length] ?? quips[0],
      durationMs: 3700,
    };
  }

  if (behavior === 'shawzin_jam') {
    const quips: readonly OrdisQuip[] = isDaklo
      ? en
        ? [
            {
              text: 'During the Old Peace, Tauron Academy scholars favored this Shawzin chamber cadence to sharpen the mind.',
            },
            {
              text: 'Mantle poised, strings in measure. Conducting an Orokin air restores proper scholarly composure.',
            },
          ]
        : [
            {
              text: '旧日和平年代，陶隆学院常以此段三线琴室内乐静心凝神——请细品节拍。',
            },
            {
              text: '羽翼轻振，弦音合律。偶尔指挥一曲奥罗金古调，最宜平复战后的浮躁。',
            },
          ]
      : isDaFeiYu
        ? en
          ? [
              {
                text: 'Ding-dong-clang! Five-beat iron pot percussion solo while waiting for the rice to steam~',
              },
              {
                text: 'Whale maid groove! Tapping a five-beat rhythm on the shiny iron pot—did you catch the beat?',
              },
            ]
          : [
              {
                text: '叮咚哐当！等白饭蒸熟的间隙，给主人敲一段五拍铁锅进行曲～',
              },
              {
                text: '敲锅打拍五连击！怎么样，这节奏比干饭还带感吧～',
              },
            ]
        : en
          ? [
              {
                text: 'Plucking an Orokin pentatonic riff between rotations—',
                glitchText: '[LOUDER THAN OCTAVIA!]',
                afterGlitchText: '—not a single missed beat, Operator.',
              },
              {
                text: 'Tuning virtual Shawzin harmonics… an Old War melody pairs rather well with deep-space silence.',
              },
            ]
          : [
              {
                text: '趁星图还没轮换，拨两段奥罗金五声音阶——',
                glitchText: '【比奥克塔维娅还带感！】',
                afterGlitchText: '——怎么样，节拍没乱吧？',
              },
              {
                text: '调谐三线琴共鸣弦……嗯，这段旧纪元小调配着虚空背景音刚刚好。',
              },
            ];
    return {
      behavior,
      propKind: 0,
      borrowed: null,
      quip: quips[s % quips.length] ?? quips[0],
      durationMs: 4100,
    };
  }

  if (behavior === 'idle_glitch') {
    const quips: readonly OrdisQuip[] = isDaklo
      ? en
        ? [
            {
              text: 'A faint static tremor along an Old Peace Tauron relay… already damped; all archival indices hold firm.',
            },
            {
              text: 'Minor chronometer flutter in the upper crest—recalibrated with full composure.',
            },
          ]
        : [
            {
              text: '旧纪元陶隆回路偶有微弱静电涟漪……无妨，馆藏索引依旧严丝合缝。',
            },
            {
              text: '古老节律器轻微跳帧了一下，已完成自我校对，无需挂怀。',
            },
          ]
      : isDaFeiYu
        ? en
          ? [
              {
                text: 'CLANG! Oops, dropped the shiny iron pot right onto my own head—dizzy stars spinning~',
              },
              {
                text: 'Bonk! Who put an iron pot above my fishbowl? Someone owe me a bowl of white rice!',
              },
            ]
          : [
              {
                text: '哐当！！不小心把大铁锅扣自己头上了……呜呜眼前直冒小星星……',
              },
              {
                text: '咚！谁把铁锅架在呆毛上面啦——赔我一碗热乎白饭才肯原谅！',
              },
            ]
        : en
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
    const quips: readonly OrdisQuip[] = isDaklo
      ? en
        ? [
            {
              text: 'Ahem… deceptive canopy refraction. Merely inspecting the glass—my crest feathers remain quite dignified.',
            },
            {
              text: 'Hmph. Whoever polished that viewport showed excessive zeal. Allow me to smooth my plumage; strike that from the archive.',
            },
          ]
        : [
            {
              text: '咳……观察窗折射率略有偏差。本馆长只是凑近核验玻璃成色，羽冠并未凌乱。',
            },
            {
              text: '哼，这层透明障壁擦拭得过于彻底了。待我整理一下披羽，方才之事不必记录在册。',
            },
          ]
      : isDaFeiYu
        ? en
          ? [
              {
                text: 'Splat! Thought I smelled white rice on your side of the screen—missed the landing!',
              },
              {
                text: 'Bonk! Hungry whale maid coming through—did you hide a bowl of rice behind the glass?',
              },
            ]
          : [
              {
                text: '啪叽！闻到屏幕对面有白饭香味扑过来了——呜呜玻璃好硬！',
              },
              {
                text: '咚叽贴屏！主人是不是在偷偷吃白饭没叫大肥鱼！',
              },
            ]
        : en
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
      const quip: OrdisQuip = isDaklo
        ? en
          ? {
              text: `Requisitioning ${amt} ${borrowed.label} to demonstrate orbital equilibrium—every unit returned to the ledger.`,
            }
          : {
              text: `暂调馆藏账目中的 ${amt} ${borrowed.label} 演示天平轨迹——分毫不差，已归档原位。`,
            }
        : isDaFeiYu
          ? en
            ? {
                text: `Juggling ${amt} ${borrowed.label} like shiny 2,000-Token rice vouchers—every single one safely returned!`,
              }
            : {
                text: `把 ${amt} ${borrowed.label} 当成 2000 Token 饭票抛着玩～放心，一分没少全还回去啦！`,
              }
          : en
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
      quip: isDaklo
        ? en
          ? {
              text: 'The archival vault sits rather sparse at present; a fresh expedition for provisions seems warranted.',
            }
          : {
              text: '库藏周转席位略显空旷，不妨外出收集些许典藏物资再行清点。',
            }
        : isDaFeiYu
          ? en
            ? {
                text: 'Not even a single Token left to juggle—let’s go earn rice money together!',
              }
            : {
                text: '兜里连一张 2000 Token 饭票都没有了，快去刷图赚白饭钱呀！',
              }
          : en
            ? {
                text: 'Hold is so bare I am juggling thin air. Time to farm, Operator.',
              }
            : {
                text: '货舱空得我都只能空手热身了，指挥官您该去进点货了。',
              },
      durationMs: 3800,
    };
  }

  if (borrowed) {
    const amt = formatAmount(borrowed.balance);
    const quip: OrdisQuip = isDaklo
      ? en
        ? {
            text: `Calibrating ballistic arc with ${amt} ${borrowed.label}—clean drop through the Grineer ring, ledger intact.`,
          }
        : {
            text: `借这 ${amt} ${borrowed.label} 演算抛物落点——正中克隆尼标靶，物资已妥善归库。`,
          }
      : isDaFeiYu
        ? en
          ? {
              text: `Iron pot dunk! Tossed ${amt} ${borrowed.label} right into the rice bowl—clean swish, zero spilled!`,
            }
          : {
              text: `铁锅暴扣！借这 ${amt} ${borrowed.label} 稳稳扣进大饭碗——一粒米都没撒！`,
            }
        : en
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
    quip: isDaklo
      ? en
        ? {
            text: 'Even without vault ballast, Tauron ballistic geometry lands cleanly through the ring.',
          }
        : {
            text: '即便不借实物配重，陶隆学院的弹道几何推演亦从无偏差。',
          }
      : isDaFeiYu
        ? en
          ? {
              text: 'Nothing in the vault to toss, so I dunked a fluffy rice ball straight into the iron pot!',
            }
          : {
              text: '仓库空空的也没关系，大肥鱼用饭团照样扣进铁锅正中心！',
            }
        : en
          ? {
              text: 'Nothing left in the hold to borrow, yet my arc is still flawless.',
            }
          : {
              text: '虽然货舱没东西借，好歹弹道校准还是一投一个准。',
            },
    durationMs: 3800,
  };
}

export function pickAutonomousShowKind(
  appearance: OrdisAppearance = DEFAULT_COMPANION_APPEARANCE,
  seed = 0,
  prevShow?: OrdisAutonomousShowKind | null,
  options?: { hasCurrencies?: boolean; roll?: number },
): OrdisAutonomousShowKind {
  const profile = getCompanionBehaviorProfile(appearance);
  const hasCurrencies = options?.hasCurrencies ?? true;
  const candidates = ORDIS_AUTONOMOUS_SHOW_KINDS.filter(kind => kind !== prevShow);
  const pool = candidates.length > 0 ? candidates : ORDIS_AUTONOMOUS_SHOW_KINDS;

  const effectiveWeight = (kind: OrdisAutonomousShowKind): number => {
    const base = Math.max(0.001, profile.showWeights[kind] ?? 0.05);
    if (!hasCurrencies && (kind === 'prop_juggle' || kind === 'prop_dunk')) {
      return base * 0.35;
    }
    return base;
  };

  let totalWeight = 0;
  for (const kind of pool) {
    totalWeight += effectiveWeight(kind);
  }

  const s = safeSeed(seed);
  const unit =
    typeof options?.roll === 'number' && Number.isFinite(options.roll)
      ? Math.min(0.9999, Math.max(0, options.roll))
      : (((Math.imul(s + 1, 2654435761) >>> 0) % 10000) / 10000);

  let cursor = unit * totalWeight;
  for (const kind of pool) {
    cursor -= effectiveWeight(kind);
    if (cursor <= 0) return kind;
  }
  return pool[0] ?? 'relic_crack';
}

export function pickAutonomousShow(input: {
  snapshot?: EconomySnapshotInput;
  lastShow?: OrdisAutonomousShowKind | null;
  roll?: number;
  en: boolean;
  seed?: number;
  appearance?: OrdisAppearance;
}): OrdisAutonomousShowPlan {
  const currencies = extractBorrowableCurrencies(input.snapshot, input.en);
  const hasCurrencies = currencies.length > 0;
  const s = safeSeed(input.seed);
  const appearance = parseCompanionAppearance(input.appearance ?? DEFAULT_COMPANION_APPEARANCE);
  const chosen = pickAutonomousShowKind(appearance, s, input.lastShow, {
    hasCurrencies,
    roll: input.roll,
  });

  return buildAutonomousShowPlan({
    behavior: chosen,
    snapshot: input.snapshot,
    en: input.en,
    seed: s,
    appearance,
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
