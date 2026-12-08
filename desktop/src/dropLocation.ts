export type LocationData = {
  nodes: Record<
    string,
    {
      name: string;
      zh: string;
      planet: string;
      planetZh: string;
      missionType?: string;
      faction?: string;
      minLevel?: number;
      maxLevel?: number;
      tileset?: string;
      nextNodes?: string[];
    }
  >;
  planets?: Record<string, string>;
};

const RELIC_ERA_ZH: Record<string, string> = {
  lith: '古纪',
  meso: '前纪',
  neo: '中纪',
  axi: '后纪',
  requiem: '安魂',
  omnia: '全能',
  vanguard: '先锋',
};

const RELIC_REFINEMENT_ZH: Record<string, string> = {
  intact: '完整',
  exceptional: '优良',
  flawless: '无暇',
  radiant: '光辉',
};

const DEFAULT_PLANETS_ZH: Record<string, string> = {
  Mercury: '水星',
  Venus: '金星',
  Earth: '地球',
  Lua: '月球',
  Mars: '火星',
  Deimos: '火卫二',
  Phobos: '火卫一',
  Ceres: '谷神星',
  Jupiter: '木星',
  Europa: '欧罗巴',
  Saturn: '土星',
  Uranus: '天王星',
  Neptune: '海王星',
  Pluto: '冥王星',
  Sedna: '赛德娜',
  Eris: '阋神星',
  Void: '虚空',
  'Kuva Fortress': '赤毒要塞',
  Zariman: '扎里曼',
  'Zariman Ten Zero': '扎里曼号',
  Duviri: '双衍王境',
  Höllvania: '霍瓦尼亚',
  Hollvania: '霍瓦尼亚',
  'Earth Proxima': '地球比邻星域',
  'Venus Proxima': '金星比邻星域',
  'Saturn Proxima': '土星比邻星域',
  'Neptune Proxima': '海王星比邻星域',
  'Pluto Proxima': '冥王星比邻星域',
  'Veil Proxima': '面纱比邻星域',
  Veil: '面纱比邻星域',
};

const EXTRA_MISSION_ZH: Record<string, string> = {
  Ascension: '扬升',
  'Shrine Defense': '神殿防御',
  'The Circuit': '无尽回廊',
  'Ascension Mode': '扬升模式',
  'Ascension Mode Steel Path': '扬升模式 · 钢铁之路',
  'Netracells & Deep Archimedea': '纺络密室与深层科研',
  Netracells: '纺络密室',
  'Deep Archimedea': '深层科研',
  'Temporal Archimedea': '时光科研',
  Normal: '普通',
  Hard: '困难',
  'Steel Path': '钢铁之路',
  Intact: '完整',
  Exceptional: '优良',
  Flawless: '无暇',
  Radiant: '光辉',
  Caches: '资源储藏箱',
  'WF1999 Bounty': '1999 赏金',
  'Narmer Bounty': '合一众赏金',
};

const BOUNTY_PHRASES: readonly [RegExp, string][] = [
  [/\bPROFIT-TAKER\s*-\s*PHASE\s*(\d+)/i, '利润收割者 · 阶段 $1'],
  [/\bPROFIT-TAKER\b/i, '利润收割者'],
  [/\bArcana Isolation Vault\b/i, '奥秘隔离库'],
  [/\bIsolation Vault\b/i, '隔离库'],
  [/\bCetus Bounty\b/i, '希图斯赏金'],
  [/\bOrb Vallis Bounty\b/i, '奥布山谷赏金'],
  [/\bCambion Drift Bounty\b/i, '魔胎之境赏金'],
  [/\bZariman Bounty\b/i, '扎里曼赏金'],
  [/\bCavia Bounty\b/i, '科维兽赏金'],
  [/\bWF1999 Bounty\b/i, '1999 赏金'],
  [/\bNarmer Bounty\b/i, '合一众赏金'],
  [/\bPlague Star\b/i, '瘟疫之星'],
  [/\bGhoul Purge\b/i, '尸鬼净化'],
  [/\bAscension Mode\b/i, '扬升模式'],
  [/\bNetracells\b/i, '纺络密室'],
  [/\bDeep Archimedea\b/i, '深层科研'],
  [/\bTemporal Archimedea\b/i, '时光科研'],
  [/\bEarth Proxima\b/i, '地球比邻星域'],
  [/\bVenus Proxima\b/i, '金星比邻星域'],
  [/\bSaturn Proxima\b/i, '土星比邻星域'],
  [/\bNeptune Proxima\b/i, '海王星比邻星域'],
  [/\bPluto Proxima\b/i, '冥王星比邻星域'],
  [/\bVeil Proxima\b/i, '面纱比邻星域'],
  [/\bNarmer\b/i, '合一众'],
  [/\bSteel Path\b/i, '钢铁之路'],
];

const STANDALONE_ZH: Record<string, string> = {
  'Elite Sanctuary Onslaught': '精英圣殿突袭',
  'Sanctuary Onslaught': '圣殿突袭',
  'Deep Archimedea': '深层科研',
  'Temporal Archimedea': '时光科研',
  'Zariman Ten Zero': '扎里曼号',
  Höllvania: '霍瓦尼亚',
  Hollvania: '霍瓦尼亚',
  'Void Storm': '虚空风暴',
  'Entrati Netracell Coffer': '英择谛纺络密室宝箱',
  'Exploiter Orb': '剥削者圆蛛',
  'Profit-Taker': '利润收割者',
  'Phorid Assassination': 'Phorid 刺杀',
  'Derelict Vault': '奥罗金遗迹宝库',
  'Duviri Murmur Invasion Rewards': '双衍王境低语者入侵奖励',
  'Duviri Static Undercroft Portal': '双衍王境地穴传送门',
  'Duviri Full Experience': '双衍王境完整体验',
  'Duviri Circuit': '双衍王境无尽回廊',
  'Hallowed Flame Endurance Caches': '圣火耐力储藏箱',
  'Hallowed Flame Mission Caches': '圣火任务储藏箱',
  'Sister Of Parvos': '帕尔沃斯的姐妹',
  'Extended Granum Void': '进阶格拉努虚空',
  'Nightmare Granum Void': '噩梦格拉努虚空',
  'Granum Void': '格拉努虚空',
  'Steel Path Incursions': '钢铁之路入侵',
  'Kuva Siphon': '赤毒虹吸器',
  'Kuva Flood': '赤毒洪潮',
  'Eidolon Teralyst': '夜灵兆力使',
  'Eidolon Gantulyst': '夜灵巨力使',
  'Eidolon Hydrolyst': '夜灵水力使',
  Ropalolyst: '罗帕洛尔斯特',
  'Jordas Golem': 'Jordas 魔像',
  'Zealoid Prelate': '狂热主教',
  'Mutalist Alad V': '异融 Alad V',
  'Wolf of Saturn Six': '土星六号之狼',
  'Narmer Cache': '合一众储藏箱',
  'Mite Raknoid': '微螨蛛形机',
  'Scyto Raknoid': '赛托蛛形机',
  'Kyta Raknoid': '凯塔蛛形机',
  'Coolant Raknoid': '冷却液蛛形机',
  'Thermic Raknoid': '热能蛛形机',
  'Asteroid Raknoid': '小行星蛛形机',
  'Aurax Atloc Raknoid': '傲金阿特洛克蛛形机',
  'Scrofa Joro Raknoid': '斯克罗法络新妇蛛形机',
  'Scrofa Lythrum Raknoid': '斯克罗法千屈菜蛛形机',
  'Scrofa Mite Raknoid': '斯克罗法微螨蛛形机',
  'Scrofa Latro Raknoid': '斯克罗法强盗蛛形机',
  'Syzygy Mite Raknoid': '朔望微螨蛛形机',
  'Narmer Scyto Raknoid': '合一众赛托蛛形机',
  'Narmer Raknoid': '合一众蛛形机',
  'Narmer Mite': '合一众微螨蛛形机',
  'Narmer Thumper Doma': '合一众重击者朵玛',
  'Narmer Thumper Bull': '合一众重击者公牛',
  'Narmer Thumper': '合一众重击者',
  'Narmer Oxium Osprey': '合一众奥席金属鱼鹰',
  'Narmer Heavy Gunner': '合一众重型机枪手',
  'Narmer Gunner Warden': '合一众机枪典狱长',
  'Narmer Bombard': '合一众轰击者',
  'Narmer Elite Lancer': '合一众精英枪兵',
  'Narmer Shield Lancer': '合一众盾牌枪兵',
  'Narmer Lancer': '合一众枪兵',
  'Narmer Trooper': '合一众骑兵',
  'Narmer Elite Crewman': '合一众精英船员',
  'Narmer Prod Crewman': '合一众电击棒船员',
  'Narmer Sniper Crewman': '合一众狙击手船员',
  'Narmer Nullifier Crewman': '合一众虚能船员',
  'Narmer Detron Crewman': '合一众德特昂船员',
  'Narmer Crewman Warden': '合一众船员典狱长',
  'Narmer Crewman': '合一众船员',
  'Narmer Corpus Tech': '合一众 Corpus 技师',
  'Narmer Tech': '合一众技师',
  'Narmer Machinist': '合一众机械师',
  'Narmer Butcher': '合一众屠夫',
  'Narmer Flameblade': '合一众烈焰刀客',
  'Narmer Powerfist': '合一众重拳手',
  'Narmer Scorpion': '合一众天蝎',
  'Narmer Napalm': '合一众火焰轰击者',
  'Narmer Scorch': '合一众怒焚者',
  'Narmer Seeker': '合一众追踪者',
  'Narmer Ballista': '合一众弩炮',
  'Narmer Hellion': '合一众恶徒',
  'Narmer Commander': '合一众指挥官',
  'Narmer Shield Osprey': '合一众护盾鱼鹰',
  'Narmer Mine Osprey': '合一众地雷鱼鹰',
  'Narmer Leech Osprey': '合一众吸血鱼鹰',
  'Narmer Sapping Osprey': '合一众清道夫鱼鹰',
  'Narmer Osprey': '合一众鱼鹰',
  'Narmer Shockwave Moa': '合一众震荡恐鸟',
  'Narmer Dera Moa': '合一众德拉恐鸟',
  'Narmer Disc Moa': '合一众圆盘恐鸟',
  'Narmer Geminex Moa': '合一众双子恐鸟',
  'Narmer Glaxion Moa': '合一众冷冻光束恐鸟',
  'Narmer Coildrive': '合一众线圈滚轮',
  'Narmer Power Carrier': '合一众电池搬运者',
  'Narmer Scavenger Drone': '合一众清道夫无人机',
  'Narmer Observation Drone': '合一众侦察无人机',
  'Narmer Sensolyst Drone': '合一众感应无人机',
  'Narmer Regulator': '合一众调整者',
  'Narmer Detron Ranger': '合一众德特昂突击队员',
  'Narmer Elite Ranger': '合一众精英突击队员',
  'Narmer Nullifier Ranger': '合一众虚能突击队员',
  'Narmer Sniper Ranger': '合一众狙击突击队员',
  'Narmer Tech Ranger': '合一众技师突击队员',
  'Narmer Jailer': '合一众狱卒',
  'Narmer Demolisher Bailiff': '合一众爆破使执达吏',
  'Narmer Demolisher Expired': '合一众爆破使',
  'Narmer Demolisher Gunner': '合一众爆破使机枪手',
};

const STANDALONE_ENTRIES = Object.entries(STANDALONE_ZH).sort((a, b) => b[0].length - a[0].length);
const STANDALONE_LOWER = new Map<string, string>(
  STANDALONE_ENTRIES.map(([eng, zh]) => [eng.toLowerCase(), zh]),
);

const RELIC_LABEL_RE =
  /^(Lith|Meso|Neo|Axi|Requiem|Omnia|Vanguard)\s+([A-Z0-9]+)\s+Relic(?:\s*\((Intact|Exceptional|Flawless|Radiant)\))?$/i;

function translateRelicLabel(raw: string): string | null {
  const m = raw.trim().match(RELIC_LABEL_RE);
  if (!m) return null;
  const [, era, code, refinement] = m;
  const eraZh = RELIC_ERA_ZH[era.toLowerCase()];
  if (!eraZh) return null;
  const base = `${eraZh} ${code.toUpperCase()} 遗物`;
  if (!refinement) return base;
  const refZh = RELIC_REFINEMENT_ZH[refinement.toLowerCase()] ?? refinement;
  return `${base} (${refZh})`;
}

function translateMissionTag(
  raw: string,
  missionZh: Record<string, string>,
  planets: Record<string, string>,
): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  if (missionZh[trimmed]) return missionZh[trimmed];
  if (EXTRA_MISSION_ZH[trimmed]) return EXTRA_MISSION_ZH[trimmed];
  if (planets[trimmed]) return planets[trimmed];
  if (DEFAULT_PLANETS_ZH[trimmed]) return DEFAULT_PLANETS_ZH[trimmed];

  const levelMatch = trimmed.match(/^Level\s+(\d+)\s*-\s*(\d+)(?:\s+(.+))?$/i);
  if (levelMatch) {
    const [, low, high, rest] = levelMatch;
    const range = low === high ? `等级 ${low}` : `等级 ${low}-${high}`;
    if (!rest) return range;
    let body = rest.trim();
    if (missionZh[body]) return `${range} ${missionZh[body]}`;
    if (EXTRA_MISSION_ZH[body]) return `${range} ${EXTRA_MISSION_ZH[body]}`;
    for (const [pattern, replacement] of BOUNTY_PHRASES) {
      body = body.replace(pattern, replacement);
    }
    return `${range} ${body}`;
  }

  let out = trimmed;
  for (const [pattern, replacement] of BOUNTY_PHRASES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/** Match complete planet/node pairs, never translate a same-named node on another planet. */
export function dropLocationTranslator(data: LocationData, en = false, missionZh: Record<string, string> = {}) {
  const nodes = new Map<string, Set<string>>();
  const planets = { ...DEFAULT_PLANETS_ZH, ...(data.planets ?? {}) };

  const addNode = (planet: string, name: string, zh: string) => {
    const key = `${planet}/${name}`;
    const values = nodes.get(key) ?? new Set<string>();
    values.add(zh);
    nodes.set(key, values);
  };

  for (const n of Object.values(data.nodes)) {
    if (!n.zh || n.zh.includes('\uFFFD')) continue;
    addNode(n.planet, n.name, n.zh);
    if (n.planet.endsWith(' Proxima')) {
      addNode(n.planet.slice(0, -' Proxima'.length), n.name, n.zh);
    }
  }

  return (source: string) => {
    if (en) return source;
    const trimmed = source.trim();
    const relicZh = translateRelicLabel(trimmed);
    if (relicZh) return relicZh;

    const exactStandalone = STANDALONE_LOWER.get(trimmed.toLowerCase());
    if (exactStandalone) return exactStandalone;

    let value = source;
    const lowerVal = value.toLowerCase();
    for (const [eng, zh] of STANDALONE_ENTRIES) {
      if (lowerVal.startsWith(eng.toLowerCase())) {
        const nextChar = value[eng.length];
        if (!nextChar || /[\s(,/:-]/.test(nextChar)) {
          value = zh + value.slice(eng.length);
          break;
        }
      }
    }

    value = value.replace(/^Planet:\s*(.+)$/i, (_, p: string) => planets[p.trim()] ?? p.trim());
    value = value.replace(/^([^/()]+)\/([^(),]+)(.*)$/, (_, planet: string, node: string, tail: string) => {
      const nodeTrim = node.trim();
      const tierMatch = nodeTrim.match(/^Endless:\s*Tier\s+(\d+)$/i);
      const names = nodes.get(`${planet}/${nodeTrim}`);
      const zh = tierMatch
        ? `无尽回廊：第 ${tierMatch[1]} 阶`
        : names?.size === 1
          ? [...names][0]
          : nodeTrim;
      return `${planets[planet] ?? planet}/${zh}${node.endsWith(' ') ? ' ' : ''}${tail}`;
    });
    value = value.replace(/\(([^()]*)\)/g, (_, mission: string) => `(${translateMissionTag(mission, missionZh, planets)})`);
    return value.replace(/, Rotation ([A-Z0-9]+)\b/gi, ', 轮次 $1');
  };
}

let cachedStaticZhTranslator: ((source: string) => string) | null = null;

export function translateStaticDropLocationZh(source: string): string {
  if (!cachedStaticZhTranslator) {
    cachedStaticZhTranslator = dropLocationTranslator({ nodes: {} }, false, {});
  }
  return cachedStaticZhTranslator(source);
}
