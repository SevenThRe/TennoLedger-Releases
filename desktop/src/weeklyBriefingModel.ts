import {
  missionLabelZh,
  type ConquestInfo,
  type NightwaveInfo,
  type SortieInfo,
} from './worldModel.ts';
import {
  currencyIds,
  steelRotation,
  steelWeek,
  vendorExpired,
  type VendorOffer,
  type VendorSnapshot,
} from './vendorCatalogModel.ts';
import { worldResetTimes } from './worldRailModel.ts';
import type { RoutineWorldNodeMap } from './routineModel.ts';

export type NightwaveChallengeCatalogEntry = {
  titleZh: string;
  titleEn: string;
  descZh: string;
  descEn: string;
  standing: number;
  requiredCount: number;
};

export type NightwaveChallengeCatalog = Readonly<Record<string, NightwaveChallengeCatalogEntry>>;

export type NightwaveBriefingRow = {
  id: string;
  challenge: string;
  standing: number;
  tier: 'daily' | 'weekly' | 'elite';
  label: string;
  title: string;
  expiry: string;
  completed: boolean;
};

export type ArchonBossMeta = {
  key: string;
  bossZh: string;
  bossEn: string;
  shardZh: string;
  shardEn: string;
  shardColor: 'red' | 'blue' | 'yellow';
  shardItemId: string;
  accentHex: string;
};

export const ARCHON_BOSS_META: Readonly<Record<string, ArchonBossMeta>> = {
  SORTIE_BOSS_BOREAL: {
    key: 'SORTIE_BOSS_BOREAL',
    bossZh: '诡文枭主',
    bossEn: 'Archon Boreal',
    shardZh: '蔚蓝源力石',
    shardEn: 'Azure Archon Shard',
    shardColor: 'blue',
    shardItemId: '/Lotus/Types/Gameplay/NarmerSorties/ArchonCrystalBoreal',
    accentHex: '#5cb8ff',
  },
  SORTIE_BOSS_AMAR: {
    key: 'SORTIE_BOSS_AMAR',
    bossZh: '欺谋狼主',
    bossEn: 'Archon Amar',
    shardZh: '深红源力石',
    shardEn: 'Crimson Archon Shard',
    shardColor: 'red',
    shardItemId: '/Lotus/Types/Gameplay/NarmerSorties/ArchonCrystalAmar',
    accentHex: '#ef6b6b',
  },
  SORTIE_BOSS_NIRA: {
    key: 'SORTIE_BOSS_NIRA',
    bossZh: '混沌蛇主',
    bossEn: 'Archon Nira',
    shardZh: '琥珀源力石',
    shardEn: 'Amber Archon Shard',
    shardColor: 'yellow',
    shardItemId: '/Lotus/Types/Gameplay/NarmerSorties/ArchonCrystalNira',
    accentHex: '#f0be52',
  },
};

export const VALENCE_RECOMMEND_THRESHOLD = 52.8;

const MT_CODE_TO_EN: Readonly<Record<string, string>> = {
  MT_SURVIVAL: 'Survival',
  MT_DEFENSE: 'Defense',
  MT_MOBILE_DEFENSE: 'Mobile Defense',
  MT_EXTERMINATION: 'Extermination',
  MT_CAPTURE: 'Capture',
  MT_RESCUE: 'Rescue',
  MT_SABOTAGE: 'Sabotage',
  MT_SPY: 'Spy',
  MT_TERRITORY: 'Interception',
  MT_EXCAVATE: 'Excavation',
  MT_ASSASSINATION: 'Assassination',
  MT_HIVE: 'Hive',
  MT_INTEL: 'Spy',
  MT_COUNTER_INTEL: 'Deception',
  MT_HIJACK: 'Hijack',
  MT_EVACUATION: 'Defection',
  MT_ARTIFACT: 'Disruption',
  MT_ALCHEMY: 'Alchemy',
  MT_CORRUPTION: 'Void Flood',
  MT_VOID_CASCADE: 'Void Cascade',
  MT_ARMAGEDDON: 'Void Armageddon',
  MT_ASSAULT: 'Assault',
  MT_PURSUIT: 'Pursuit',
  MT_RACE: 'Rush',
  MT_ENDLESS_CAPTURE: 'Legacyte Harvest',
  MT_ENDLESS_DUVIRI: 'The Circuit',
  MT_SHRINE_DEFENSE: 'Shrine Defense',
  MT_ASCENSION: 'Ascension',
};

const FACTION_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  FC_GRINEER: { zh: 'Grineer', en: 'Grineer' },
  FC_CORPUS: { zh: 'Corpus', en: 'Corpus' },
  FC_INFESTATION: { zh: '感染者', en: 'Infested' },
  FC_OROKIN: { zh: '堕落者', en: 'Corrupted' },
  FC_SENTIENT: { zh: 'Sentient', en: 'Sentient' },
  FC_NARMER: { zh: '合一众', en: 'Narmer' },
  FC_MITW: { zh: '低语者', en: 'The Murmur' },
  FC_SCALDRA: { zh: '炽蛇军', en: 'Scaldra' },
  FC_TECHROT: { zh: '科腐者', en: 'Techrot' },
  FC_DUVIRI: { zh: '双衍王境', en: 'Duviri' },
  'The Murmur': { zh: '低语者', en: 'The Murmur' },
  Scaldra: { zh: '炽蛇军', en: 'Scaldra' },
  Techrot: { zh: '科腐者', en: 'Techrot' },
  Infested: { zh: '感染者', en: 'Infested' },
  Orokin: { zh: '堕落者', en: 'Orokin' },
  Corrupted: { zh: '堕落者', en: 'Corrupted' },
  Narmer: { zh: '合一众', en: 'Narmer' },
};

const CONQUEST_VARIABLE_LABELS: Readonly<Record<string, { zh: string; en: string }>> = {
  Undersupplied: { zh: '补给短缺', en: 'Ammo Deficit' },
  MaxAmmo: { zh: '补给短缺', en: 'Ammo Deficit' },
  AntiGuard: { zh: '超宏衰减', en: 'Overguard Loss' },
  Starvation: { zh: '弹药亏空', en: 'Ammo Starvation' },
  Framecurse: { zh: '咒甲减益', en: 'Framecurse' },
  Withering: { zh: '无法治愈', en: 'Incurable' },
  ChannelDrain: { zh: '贪婪导引', en: 'Energy Drain' },
  EnergyExhaustion: { zh: '能量枯竭', en: 'Energy Exhaustion' },
  ComboCountChance: { zh: '钝重兵刃', en: 'Dull Blades' },
  GearEmbargo: { zh: '携带物禁令', en: 'Gear Embargo' },
  Powerless: { zh: '技能封锁', en: 'Powerless' },
  Knifestep: { zh: '刀锋步伐', en: 'Knifestep' },
  TransferenceDistortion: { zh: '传识干扰', en: 'Transference Distortion' },
  SecondaryWounds: { zh: '二次创伤', en: 'Secondary Wounds' },
  LethargicShields: { zh: '迟缓护盾', en: 'Lethargic Shields' },
  AbbreviatedAbilities: { zh: '技能缩短', en: 'Abbreviated Abilities' },
  ExposureCurse: { zh: '暴露诅咒', en: 'Exposure Curse' },
  Sapping: { zh: '能量虹吸', en: 'Sapping' },
  VampiricLimbs: { zh: '嗜血肢体', en: 'Vampiric Limbs' },
  Hypersensitive: { zh: '高度敏感', en: 'Hypersensitive' },
  VoidBurden: { zh: '虚空重负', en: 'Void Burden' },
  ShieldDelay: { zh: '护盾延迟', en: 'Shield Delay' },
  NoOperator: { zh: '禁用指挥官', en: 'No Operator' },
  OverwhelmingOdds: { zh: '寡不敌众', en: 'Overwhelming Odds' },
  Decaying: { zh: '生命衰减', en: 'Decaying' },
  Vampiric: { zh: '嗜血侵蚀', en: 'Vampiric' },
};

const STEEL_REWARD_ARTWORK: Readonly<Record<string, { itemId?: string; icon?: string }>> = {
  'Umbra Forma': { itemId: '/Lotus/Types/Recipes/Components/FormaUmbraBlueprint' },
  Kuva: { itemId: '/Lotus/Types/Items/MiscItems/Kuva' },
  'Kitgun Riven': { icon: '/reference/ui/rivenIcon.png' },
  Forma: { itemId: '/Lotus/Types/Items/MiscItems/Forma' },
  'Zaw Riven': { icon: '/reference/ui/rivenIcon.png' },
  Endo: { icon: '/reference/ui/endo.png' },
  'Rifle Riven': { icon: '/reference/ui/rivenIcon.png' },
  'Shotgun Riven': { icon: '/reference/ui/rivenIcon.png' },
};

export function formatWeeklyDateRange(now: number, en: boolean): string {
  const resets = worldResetTimes(now);
  const weekEnd = resets.weekly;
  const weekStart = weekEnd - 7 * 24 * 60 * 60 * 1000;
  const startDate = new Date(weekStart);
  const endDate = new Date(weekEnd);
  if (en) {
    const fmt = (d: Date) =>
      d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${fmt(startDate)} – ${fmt(endDate)}`;
  }
  const fmtZh = (d: Date) => `${d.getMonth() + 1}月${d.getDate()}日`;
  return `${fmtZh(startDate)} 至 ${fmtZh(endDate)}`;
}

export function formatShortRefreshCountdown(
  expiryIso: string | null | undefined,
  now: number,
  en: boolean,
): string {
  if (!expiryIso) return '';
  const expiryMs = Date.parse(expiryIso);
  if (!Number.isFinite(expiryMs)) return '';
  const diffSec = Math.max(0, Math.floor((expiryMs - now) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) {
    return en ? `Resets in ${days}d ${hours}h` : `${days}天${hours}时后刷新`;
  }
  if (hours > 0) {
    return en ? `Resets in ${hours}h ${mins}m` : `${hours}时${mins}分后刷新`;
  }
  return en ? `Resets in ${mins}m` : `${mins}分后刷新`;
}

export function localizeWorldMissionType(
  raw: string,
  en: boolean,
  conquestKind?: string,
): string {
  const trimmed = raw.trim();
  if (!trimmed) return en ? 'Unknown' : '未知';

  if (conquestKind === 'CT_LAB') {
    if (trimmed === 'MT_DEFENSE' || trimmed === 'Defense' || trimmed === 'DualDefense') {
      return en ? 'Mirror Defense' : '镜像防御';
    }
    if (trimmed === 'MT_ALCHEMY' || trimmed === 'Alchemy') {
      return en ? 'Alchemy' : '元素转换';
    }
    if (trimmed === 'MT_ARTIFACT' || trimmed === 'Disruption' || trimmed === 'Artifact') {
      return en ? 'Disruption' : '中断';
    }
  }
  if (conquestKind === 'CT_HEX') {
    if (trimmed === 'MT_ENDLESS_CAPTURE' || trimmed === 'EndlessCapture') {
      return en ? 'Legacyte Harvest' : '传承种收割';
    }
    if (trimmed === 'MT_SURVIVAL' || trimmed === 'Survival') {
      return en ? 'Hell-Scrub' : '地狱清扫';
    }
    if (trimmed === 'MT_DEFENSE' || trimmed === 'Defense') {
      return en ? 'Stage Defense' : '舞台防御';
    }
  }

  const enName = MT_CODE_TO_EN[trimmed] ?? trimmed.replace(/^MT_/, '').replace(/_/g, ' ');
  if (en) return enName;
  return missionLabelZh(enName);
}

export function localizeWorldFaction(raw: string | undefined | null, en: boolean): string {
  if (!raw) return '';
  const entry = FACTION_LABELS[raw];
  if (entry) return en ? entry.en : entry.zh;
  return raw.replace(/^FC_/, '');
}

export function localizeConquestVariable(code: string, en: boolean): string {
  const entry = CONQUEST_VARIABLE_LABELS[code];
  if (entry) return en ? entry.en : entry.zh;
  return code
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
}

export type ArchonMissionRow = {
  missionType: string;
  nodeLabel: string;
  planetLabel: string;
};

export type ArchonBriefing = {
  bossName: string;
  shardName: string;
  shardItemId: string;
  shardColor: 'red' | 'blue' | 'yellow';
  accentHex: string;
  expiry: string;
  missions: ArchonMissionRow[];
};

export function buildArchonBriefing(
  archon: SortieInfo | null | undefined,
  nodes: RoutineWorldNodeMap | undefined,
  en: boolean,
): ArchonBriefing | null {
  if (!archon) return null;
  const meta = ARCHON_BOSS_META[archon.boss] ?? {
    key: archon.boss,
    bossZh: archon.boss.replace(/^SORTIE_BOSS_/, ''),
    bossEn: archon.boss.replace(/^SORTIE_BOSS_/, ''),
    shardZh: '执刑官源力石',
    shardEn: 'Archon Shard',
    shardColor: 'blue' as const,
    shardItemId: '/Lotus/Types/Gameplay/NarmerSorties/ArchonCrystalBoreal',
    accentHex: '#5cb8ff',
  };
  const missions: ArchonMissionRow[] = archon.missions.map(m => {
    const nodeInfo = nodes?.[m.node];
    const nodeLabel = (en ? nodeInfo?.name : nodeInfo?.zh) || nodeInfo?.name || m.node;
    const planetLabel = (en ? nodeInfo?.planet : nodeInfo?.planetZh) || nodeInfo?.planet || '';
    return {
      missionType: localizeWorldMissionType(m.missionType, en),
      nodeLabel,
      planetLabel,
    };
  });
  return {
    bossName: en ? meta.bossEn : meta.bossZh,
    shardName: en ? meta.shardEn : meta.shardZh,
    shardItemId: meta.shardItemId,
    shardColor: meta.shardColor,
    accentHex: meta.accentHex,
    expiry: archon.expiry,
    missions,
  };
}

export type SteelPathBriefing = {
  rewardName: string;
  nextRewardName: string;
  cost: number;
  expiry: string;
  itemId?: string;
  icon?: string;
};

export function buildSteelPathBriefing(now: number, en: boolean): SteelPathBriefing {
  const week = steelWeek(now);
  const reward = steelRotation[week.index];
  const next = steelRotation[(week.index + 1) % steelRotation.length];
  const art = STEEL_REWARD_ARTWORK[reward.match] ?? { icon: '/reference/ui/SteelEssence.webp' };
  return {
    rewardName: en ? reward.name : reward.zh,
    nextRewardName: en ? next.name : next.zh,
    cost: reward.cost,
    expiry: week.expiry,
    itemId: art.itemId,
    icon: art.icon,
  };
}

export type ConquestBriefing = {
  kind: 'CT_LAB' | 'CT_HEX';
  title: string;
  expiry: string;
  missions: { missionType: string; faction: string }[];
  variables: string[];
};

export function buildConquestBriefings(
  conquests: readonly ConquestInfo[] | undefined,
  now: number,
  en: boolean,
): { deep: ConquestBriefing | null; temporal: ConquestBriefing | null } {
  const pick = (kind: 'CT_LAB' | 'CT_HEX'): ConquestBriefing | null => {
    const list = (conquests ?? []).filter(c => c.kind === kind);
    const active = list.find(c => Date.parse(c.expiry) > now) ?? list[0];
    if (!active) return null;
    const missions =
      active.missions && active.missions.length > 0
        ? active.missions.map(m => ({
            missionType: localizeWorldMissionType(m.missionType, en, kind),
            faction: localizeWorldFaction(m.faction, en),
          }))
        : active.missionTypes.map(mt => ({
            missionType: localizeWorldMissionType(mt, en, kind),
            faction:
              kind === 'CT_LAB'
                ? localizeWorldFaction('FC_MITW', en)
                : localizeWorldFaction('FC_SCALDRA', en),
          }));
    const variables = (active.variables ?? []).map(v => localizeConquestVariable(v, en));
    return {
      kind,
      title:
        kind === 'CT_LAB'
          ? en
            ? 'Deep Archimedea'
            : '深层科研'
          : en
            ? 'Temporal Archimedea'
            : '时光科研',
      expiry: active.expiry,
      missions,
      variables,
    };
  };
  return {
    deep: pick('CT_LAB'),
    temporal: pick('CT_HEX'),
  };
}

export function buildNightwaveRows(
  nightwave: NightwaveInfo | null | undefined,
  catalog: NightwaveChallengeCatalog | undefined,
  completedIds: ReadonlySet<string> | undefined,
  completedTags: ReadonlySet<string> | undefined,
  now: number,
  en: boolean,
): { expiry: string | null; weekly: NightwaveBriefingRow[]; daily: NightwaveBriefingRow[] } {
  if (!nightwave || !nightwave.activeChallenges.length) {
    return { expiry: null, weekly: [], daily: [] };
  }
  const active = nightwave.activeChallenges.filter(c => {
    const exp = Date.parse(c.expiry);
    return !Number.isFinite(exp) || exp > now;
  });
  const weekly: NightwaveBriefingRow[] = [];
  const daily: NightwaveBriefingRow[] = [];
  let weeklyExpiry: string | null = null;

  for (const c of active) {
    const meta = catalog?.[c.challenge];
    const isHard = /\/WeeklyHard\//i.test(c.challenge);
    const isDaily = c.daily || /\/Daily\//i.test(c.challenge);
    const standing = meta?.standing || (isDaily ? 1000 : isHard ? 7000 : 4500);
    const tier: 'daily' | 'weekly' | 'elite' = isDaily
      ? 'daily'
      : standing >= 7000 || isHard
        ? 'elite'
        : 'weekly';
    const fallbackName = (c.challenge.split('/').at(-1) ?? c.challenge)
      .replace(/^Season(?:Daily|WeeklyHard|Weekly)/, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .trim();
    const title = (en ? meta?.titleEn : meta?.titleZh) || fallbackName;
    const desc = (en ? meta?.descEn : meta?.descZh) || '';
    const cleanDesc = desc.replace(/[。.]$/, '');
    const label = cleanDesc || title;
    const completed = Boolean(
      completedIds?.has(c.id) || completedTags?.has(c.challenge),
    );
    const row: NightwaveBriefingRow = {
      id: c.id,
      challenge: c.challenge,
      standing,
      tier,
      label,
      title,
      expiry: c.expiry,
      completed,
    };
    if (tier === 'daily') {
      daily.push(row);
    } else {
      weekly.push(row);
      if (!weeklyExpiry) weeklyExpiry = c.expiry;
    }
  }

  // Sort weekly: 4500 first, then 7000 elite (matches screenshot cadence)
  weekly.sort((a, b) => a.standing - b.standing || a.label.localeCompare(b.label));

  return {
    expiry: weeklyExpiry ?? active[0]?.expiry ?? nightwave.expiry,
    weekly,
    daily,
  };
}

export function selectAcrithisWeeklyOffers(
  vendor: VendorSnapshot | undefined,
  now: number,
): { offers: VendorOffer[]; expiry: string | null; expired: boolean } {
  if (!vendor || !vendor.offers.length) {
    return { offers: [], expiry: null, expired: false };
  }
  const expired = vendorExpired(vendor, now);
  const clampOffers = vendor.offers.filter(o =>
    o.prices.some(p => p.itemId === currencyIds.pathosClamp),
  );
  // Prioritize weekly high-value items (Catalyst, Reactor, Exilus, Kuva, Forma, Riven, Arcane)
  const priorityScore = (id: string): number => {
    if (/Catalyst/i.test(id)) return 1;
    if (/Reactor/i.test(id)) return 2;
    if (/UtilityUnlocker/i.test(id)) return 3;
    if (/Kuva/i.test(id)) return 4;
    if (/Forma/i.test(id)) return 5;
    if (/Riven|RandomMod/i.test(id)) return 6;
    if (/Arcane/i.test(id)) return 7;
    return 10;
  };
  const sorted = [...clampOffers].sort(
    (a, b) => priorityScore(a.itemId) - priorityScore(b.itemId),
  );
  return {
    offers: sorted,
    expiry: vendor.expiry,
    expired,
  };
}
