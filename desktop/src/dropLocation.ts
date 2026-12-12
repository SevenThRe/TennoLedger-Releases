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
  'Eris Mortem': '阋神星',
  Void: '虚空',
  'Kuva Fortress': '赤毒要塞',
  Zariman: '扎里曼',
  'Zariman Ten Zero': '扎里曼号',
  Duviri: '双衍王境',
  Höllvania: '霍瓦尼亚',
  Hollvania: '霍瓦尼亚',
  FORNAX: '熔城',
  Fornax: '熔城',
  Perita: '佩里塔',
  Tau: 'Tau 星系',
  'Earth Proxima': '地球比邻星域',
  'Venus Proxima': '金星比邻星域',
  'Saturn Proxima': '土星比邻星域',
  'Neptune Proxima': '海王星比邻星域',
  'Pluto Proxima': '冥王星比邻星域',
  'Veil Proxima': '面纱比邻星域',
  Veil: '面纱比邻星域',
};

const EXTRA_MISSION_ZH: Record<string, string> = {
  Extermination: '歼灭',
  Exterminate: '歼灭',
  Capture: '捕获',
  Defense: '防御',
  'Mirror Defense': '镜像防御',
  'Mobile Defense': '移动防御',
  'Stage Defense': '舞台防御',
  Survival: '生存',
  Excavation: '挖掘',
  Interception: '拦截',
  Spy: '间谍',
  Rescue: '救援',
  Sabotage: '破坏',
  'Orokin Sabotage': '奥罗金破坏',
  'Hive Sabotage': '清巢破坏',
  Assassination: '刺杀',
  'Exploiter Orb': '剥削者圆蛛',
  Disruption: '中断',
  Alchemy: '炼金',
  Skirmish: '前哨战',
  Volatile: '易变',
  Orphix: '奥影',
  Assault: '强袭',
  Hijack: '劫持',
  Hive: '清巢',
  'Infested Salvage': '清巢回收',
  Defection: '叛逃',
  'Void Flood': '虚空洪流',
  'Void Cascade': '虚空覆涌',
  'Void Armageddon': '虚空大决战',
  Arena: '竞技场',
  Rush: '追击',
  Pursuit: '追捕',
  'Free Roam': '自由漫游',
  'Legacyte Harvest': '传承种收割',
  'Hell-Scrub': '地狱清扫',
  'Sanctuary Onslaught': '圣殿突袭',
  'Elite Sanctuary Onslaught': '精英圣殿突袭',
  Conclave: '武形秘仪',
  Relay: '中继站',
  Junction: '接合点',
  Descent: '下潜',
  Faceoff: '对决',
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
  'Deepmines Bounty': '深矿赏金',
  'Narmer Bounty': '合一众赏金',
  'Entrati Lab Bounty': '英择谛实验室赏金',
  'Ghoul Bounty': '尸鬼赏金',
  'Antivirus Bounty': '杀毒赏金',
  Racket: '黑产',
  Mayhem: '作乱',
  Convoy: '护送',
  'Tau War': 'Tau 战争',
};

const NODE_FALLBACK_ZH: Record<string, string> = {
  "Albrecht's Laboratories": '阿尔布雷希特的实验室',
  'Antivirus Bounty': '杀毒赏金',
  'Exterminate: Scaldra': '歼灭：炽蛇军',
  'Exterminate: Techrot': '歼灭：科腐者',
  'Hell-Scrub: Scaldra': '地狱清扫：炽蛇军',
  'Hell-Scrub: Techrot': '地狱清扫：科腐者',
  'Cephalon Capture': '夺取中枢',
  'Variant Cephalon Capture': '变体夺取中枢',
  Cetus: '希图斯',
  Fortuna: '福尔图娜',
  'Orb Vallis': '奥布山谷',
  'Cambion Drift': '魔胎之境',
  'Sanctum Anatomica': '解剖圣所',
  'Chrysalith': '羽化之穹',
};

const BOUNTY_PHRASES: readonly [RegExp, string][] = [
  [/\bPROFIT-TAKER\s*-\s*PHASE\s*(\d+)/i, '利润收割者 · 阶段 $1'],
  [/\bPROFIT-TAKER\b/i, '利润收割者'],
  [/\bArcana Isolation Vault\b/i, '奥秘隔离库'],
  [/\bIsolation Vault\b/i, '隔离库'],
  [/\bEntrati Lab Bounty\b/i, '英择谛实验室赏金'],
  [/\bGhoul Bounty\b/i, '尸鬼赏金'],
  [/\bAntivirus Bounty\b/i, '杀毒赏金'],
  [/\bCetus Bounty\b/i, '希图斯赏金'],
  [/\bOrb Vallis Bounty\b/i, '奥布山谷赏金'],
  [/\bDeepmines Bounty\b/i, '深矿赏金'],
  [/\bCambion Drift Bounty\b/i, '魔胎之境赏金'],
  [/\bZariman Bounty\b/i, '扎里曼赏金'],
  [/\bCavia Bounty\b/i, '科维兽赏金'],
  [/\bWF1999 Bounty\b/i, '1999 赏金'],
  [/\bFornax Bounty\b/i, '熔城赏金'],
  [/\bPerita Bounty\b/i, '佩里塔赏金'],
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
  'Requiem Eterna': '安魂永恒',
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
  'Jordas Golem Assassinate': 'Jordas 魔像 刺杀',
  'Jordas Golem': 'Jordas 魔像',
  'Zealoid Prelate': '狂热主教',
  'Mutalist Alad V Assassinate': '异融 Alad V 刺杀',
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
  'Operation: Orphix Venom': '行动代号：奥影之毒',
  'Fomorian Sabotage': '巨人战舰破坏',
  'Galleon Of Ghouls': '尸鬼帆船战舰',
  'The Descendia: Roathe': '下潜：罗阿特',
  'The Icebind: Crested Frozen Chests': '冰封之地：冰霜冠宝箱',
  'The Icebind: Frozen Chests': '冰封之地：冰霜宝箱',
  'Nokko: Corporate Restructuring Rewards': '深矿：企业重组奖励',
  'Nokko: Critter Liberation Rewards': '深矿：小动物解放奖励',
  'Nokko: Weed The Gardens Rewards': '深矿：花园除草奖励',
  'Operational Supply, Neutral': '行动补给（中立）',
  'Operational Supply, Collaborator': '行动补给（协作者）',
  'Operational Supply, Champion': '行动补给（拥护者）',
  'Operational Supply, Adherent': '行动补给（追随者）',
  'Conclave, Mistral': '武形秘仪 · 寒风',
  'Conclave, Whirlwind': '武形秘仪 · 旋风',
  'Conclave, Tempest': '武形秘仪 · 暴风',
  'Conclave, Hurricane': '武形秘仪 · 飓风',
  'Conclave, Typhoon': '武形秘仪 · 台风',
  Arbitrations: '仲裁',
  Sorties: '突击',
  'Archimedean Itzam': '科研官伊扎姆',
  'Anarch Capsarii': '无序者战地医官',
  'Techrot Motherboard Cluster': '科腐者主板集群',
  'Techrot Babau': '科腐者巴鲍',
  'Techrot Galliflex': '科腐者加利弗莱克斯',
  'Techrot Volatile Galliflex': '科腐者易爆加利弗莱克斯',
  'Techrot Matmas': '科腐者玛特马斯',
  'Techrot Skuzzi': '科腐者斯库齐',
  'Techrot Scaart': '科腐者斯卡特',
  'Techrot Obsolyte': '科腐者过时体',
  'Techrot Miasmite': '科腐者瘴气螨',
  'Scaldra Barbican': '炽蛇军堡垒兵',
  'Scaldra Dedicant': '炽蛇军奉献者',
  'Scaldra Eradicator': '炽蛇军铲除者',
  'Scaldra Jaeger': '炽蛇军猎兵',
  'Scaldra Flayer': '炽蛇军剥皮者',
  'Scaldra Screamer': '炽蛇军尖啸者',
  'Scaldra Ti-92': '炽蛇军 Ti-92',
  'Scaldra Harbinger': '炽蛇军先驱',
  'Zanuka Hunter': 'Zanuka 猎手',
  Razorback: '利刃豺狼',
  Jackal: '豺狼',
  'Captain Vor': 'Vor 上尉',
  'Janus Captain Vor': '双面 Vor 上尉',
  'Corrupted Vor': '堕落 Vor',
  'Kela De Thaym': 'Kela De Thaym 统领',
  'Vay Hek Frequency Triangulator': 'Vay Hek 频率三角仪',
  'Councilor Vay Hek': 'Vay Hek 委员',
  'Vay Hek Terra Frame': 'Vay Hek 大地机甲',
  'General Sargas Ruk': 'Sargas Ruk 将军',
  'Lieutenant Lech Kril': 'Lech Kril 中尉',
  'Ambulas': 'Ambulas 机甲',
  'The Sergeant': '中士',
  'Raptor': '猛禽',
  'Lynx': '山猫',
  'Shadow Stalker': '暗影追猎者',
  'Protector Stalker': '守护追猎者',
  Stalker: '追猎者',
  Hunhow: '魂豪 (Hunhow)',
  Erra: '埃拉 (Erra)',
  Kavat: '库娃',
  Kubrow: '库狛',
  Tamm: '塔姆羊',
  Carrypod: '运输舱',
  Omnipak: '全能补给箱',
  'Polished Storage Crate': '抛光储藏箱',
  'Faceoff: Squad VS Squad (Winner)': '对决：小队对抗（胜方）',
  Gyrix: '吉里克斯',
  Ionyx: '艾奥尼克斯',
  Angst: '焦虑（追随者）',
  Malice: '怨恨（追随者）',
  Mania: '躁狂（追随者）',
  Misery: '痛苦（追随者）',
  Torment: '折磨（追随者）',
  Violence: '暴力（追随者）',
  'H-09 Apex': 'H-09 顶点战车',
  'H-09 Efervon Tank': 'H-09 埃弗冯战车',
  'In-Game Missions / Vendor Offerings': '游戏内任务 / 商店兑换',
  'Perita / Tau Missions': '佩里塔 / Tau 星系任务',
  'Tau / Fornax': 'Tau 星系 / 熔城',
  'Tau / Perita': 'Tau 星系 / 佩里塔',
  'Tau / High Moon': 'Tau 星系 / 高月',
  'Road to Tau Event': '奔赴 Tau 星系活动',
  'Zariman / Entropic Eximus': '扎里曼 / 熵之卓越者',
  'Yuvan Peak / The Icebind': '青春峰顶 / 冰封之地',
  "Maroo's Bazaar (Weekly Ayatan Treasure Hunt)": 'Maroo 市集（每周阿耶檀识寻宝）',
  'Star Chart Storage Containers & Lockers': '星图储藏箱与储物柜',
  'Relays (Prime Part Kiosk Exchange)': '中继站（虚空杜卡德金币终端）',
  'Disruption (Conduit Reward)': '中断任务（导管奖励）',
  'Eight Claw / Pontis Tower Missions': '八爪 / 蓬蒂斯塔任务',
  "Jack O'Naut": '南瓜巨兽',
  'Another Betrayer': '又一个背叛者（赏金）',
  'Family Reunion': '家庭团聚（赏金）',
  'Hot Mess': '一团糟（赏金）',
  Sunkiller: '弑日者（赏金）',
  'Table For Two': '双人餐桌（赏金）',
  'The Aftermath': '余波（赏金）',
  "Time's Up": '时间到（赏金）',
  Ratel: '蜜獾',
  Courier: '信使',
  Vena: '维纳',
  'Cannon Battery': '炮台',
  'Corpus Cargo Ship': 'Corpus 货船',
  'Corpus Mining Turret': 'Corpus 采矿炮塔',
  Guardsman: '近卫兵',
  'Elementa Arcocanid': '元素弧犬',
  'Ravenous Golden Maw': '贪婪黄金喉兽',
  'J3 Jordas Golem': 'J3 Jordas 魔像',
  'The Anatomizer': '解剖者',
  Chroma: 'Chroma（任务）',
  'Jade Mockery': '翠玉嘲弄者',
  'Lyon Allard': '里昂·阿拉德',
  'Marie Leroux': '玛丽·勒鲁',
  'Comet Shard': '彗星碎片',
  Turret: '炮塔',
  Phorid: 'Phorid（感染体首领）',
  'Latrox Une': '拉特罗克斯·乌内',
  Optio: '百夫长副官',
  Datalyst: '数据使',
  Ryoku: '绿流',
  Primm: '普里姆',
  'Verd-Ie': '维尔迪',
  Sikula: '西库拉',
  'Orphid Husks': '蛇蜕外壳',
  'Undying Flyer': '不死飞虫',
  Sprag: '斯普拉格',
  "Ven'Kra Tel": '文克拉·特尔',
  'Zealot Baptizer': '狂热洗礼者',
  'Zealot Proselytizer': '狂热传道者',
  Carabus: '步甲无人机',
  Nemes: '涅墨西斯无人机',
  'Rathuum Broadcaster': '拉图姆播音员',
  'Darek Draga': '达雷克潜水兵',
  Draga: '潜水兵',
  'Shock Draga': '电击潜水兵',
  'Lt Lech Kril': 'Lech Kril 中尉',
  'Tyl Regor': 'Tyl Regor（天王星首领）',
  'Alad V': 'Alad V（木星首领）',
  Artificer: '工匠',
  Ogma: '奥格玛',
  Frigate: '护卫舰',
  'Jarka Lar': '雅尔卡·拉尔',
  'Nightwatch Reaver': '夜巡掠夺者',
  'Rogg-417': '罗格-417',
  'The Fragmented Suzerain': '碎裂宗主',
  Zeplen: '齐柏林发生器',
  Corvette: '轻型护卫舰',
  Latcher: '附着雷',
  '002-Er': '002-ER（指数经纪人）',
  'Armis Ulta': '阿米斯·乌尔塔（指数经纪人）',
  Auditor: '审计员（指数经纪人）',
  Azoth: '阿佐特（指数经纪人）',
  'Derim Zahn': '德里姆·赞（指数经纪人）',
  'Dru Pesfor': '德鲁·佩斯福（指数经纪人）',
  'Jad Teran': '贾德·特兰（指数经纪人）',
  'Jen Dro': '珍·德罗（指数经纪人）',
  'Lockjaw & Sol': '洛克乔与索尔（指数经纪人）',
  'M-W.A.M.': 'M-W.A.M.（指数经纪人）',
  'Nako Xol': '纳科·索尔（指数经纪人）',
  'Pelna Cade': '佩尔纳·凯德（指数经纪人）',
  'Rana Del': '拉纳·德尔（指数经纪人）',
  'Tia Mayn': '蒂亚·梅恩（指数经纪人）',
  'Ved Xol': '维德·索尔（指数经纪人）',
  'Equisitus Hoard': '珍藏宝库',
  Hemocyte: '血胞体',
  "Enter Nihil's Oubliette": '进入 Nihil 的密牢',
  Lephantis: 'Lephantis（火卫二首领）',
  Splintrix: '裂片机',
  'Operational Supply, Defender': '行动补给（保卫者）',
  'Mocking Whisper': '嘲弄低语',
  'Scathing Whisper': '尖刻低语',
  'Shik Tal': '三霸 · Shik Tal',
  'Vem Tabook': '三霸 · Vem Tabook',
  Leekter: '三霸 · Leekter',
  Garv: '加尔夫',
  'The Xoris': '驱魔之刃任务',
  'Archon Amar': '执刑官阿马尔',
  'Archon Boreal': '执刑官玻瑞尔',
  'Archon Nira': '执刑官妮拉',
  'Kuva Lich Agor Rok': '赤毒玄骸 · Agor Rok',
  'Kuva Guardian': '赤毒守卫',
  'Kuva Jester': '赤毒弄臣',
  'Arbitration Shield Drone': '仲裁护盾无人机',
  'Volatile Runner': '易爆奔跑者',
  'Orokin Storage Container': '奥罗金储藏箱',
  'Rare Orokin Storage Container': '稀有奥罗金储藏箱',
  'Reinforced Orokin Storage Container': '强化奥罗金储藏箱',
  'Common Corpus Storage Container': '常见 Corpus 储藏箱',
  'Uncommon Corpus Storage Container': '罕见 Corpus 储藏箱',
  'Rare Corpus Storage Container': '稀有 Corpus 储藏箱',
  'Reinforced Corpus Storage Container': '强化 Corpus 储藏箱',
  'Common Grineer Storage Container': '常见 Grineer 储藏箱',
  'Uncommon Grineer Storage Container': '罕见 Grineer 储藏箱',
  'Rare Grineer Storage Container': '稀有 Grineer 储藏箱',
  'Reinforced Grineer Storage Container': '强化 Grineer 储藏箱',
  'Forgotten Grineer Storage Container': '被遗忘的 Grineer 储藏箱',
  'Survival Storage Container': '生存储藏箱',
  'Dusty Storage Container': '积尘储藏箱',
  'Storage Container': '储藏箱',
};

const COMPOSED_PHRASES_ZH: readonly [RegExp, string][] = [
  [/\bStorage Container\b/gi, '储藏箱'],
  [/\bHeavy Gunner\b/gi, '重型机枪手'],
  [/\bShield Lancer\b/gi, '盾牌枪兵'],
  [/\bDrahk Master\b/gi, '爪喀驯兽师'],
  [/\bHyekka Master\b/gi, '鬣猫驯兽师'],
  [/\bPower Carrier\b/gi, '电池搬运者'],
  [/\bProd Crewman\b/gi, '电击棒船员'],
  [/\bSniper Crewman\b/gi, '狙击手船员'],
  [/\bNullifier Crewman\b/gi, '虚能船员'],
  [/\bDetron Crewman\b/gi, '德特昂船员'],
  [/\bShockwave Moa\b/gi, '震荡恐鸟'],
  [/\bRailgun Moa\b/gi, '磁轨炮恐鸟'],
  [/\bAnti Moa\b/gi, '反物质恐鸟'],
  [/\bFusion Moa\b/gi, '融合恐鸟'],
  [/\bDera Moa\b/gi, '德拉恐鸟'],
  [/\bDisc Moa\b/gi, '圆盘恐鸟'],
  [/\bGeminex Moa\b/gi, '双子恐鸟'],
  [/\bGlaxion Moa\b/gi, '冷冻光束恐鸟'],
  [/\bStropha Moa\b/gi, '斯特罗法恐鸟'],
  [/\bOxium Osprey\b/gi, '奥席金属鱼鹰'],
  [/\bShield Osprey\b/gi, '护盾鱼鹰'],
  [/\bMine Osprey\b/gi, '地雷鱼鹰'],
  [/\bLeech Osprey\b/gi, '吸血鱼鹰'],
  [/\bSapping Osprey\b/gi, '清道夫鱼鹰'],
  [/\bScavenger Drone\b/gi, '清道夫无人机'],
  [/\bAttack Drone\b/gi, '攻击无人机'],
  [/\bTendril Drone\b/gi, '触须无人机'],
  [/\bSensor Regulator\b/gi, '感应调整者'],
  [/\bAncient Healer\b/gi, '远古治愈者'],
  [/\bAncient Disruptor\b/gi, '远古干扰者'],
  [/\bAncient Toxic\b/gi, '远古剧毒者'],
  [/\bBrood Mother\b/gi, '母巢'],
  [/\bThumper Doma\b/gi, '重击者朵玛'],
  [/\bThumper Bull\b/gi, '重击者公牛'],
  [/\bGokstad Officer\b/gi, '戈克斯塔德军官'],
  [/\bGokstad Pilot\b/gi, '戈克斯塔德驾驶员'],
  [/\bGranum Crown\b/gi, '格拉努硬币'],
  [/\bNightmare Missions\b/gi, '噩梦任务'],
  [/\bMissions\b/gi, '任务'],
  [/\bRewards\b/gi, '奖励'],
  [/\bTarget\b/gi, '目标'],
  [/\bCaches?\b/gi, '储藏箱'],
  [/\bChests?\b/gi, '宝箱'],
];

const COMPOSED_TOKENS_ZH: Readonly<Record<string, string>> = {
  // Prefixes / variants
  kuva: '赤毒',
  terra: '大地',
  vapos: '瓦博斯',
  juno: '朱诺',
  tusk: '巨牙',
  drekar: '德雷卡',
  frontier: '前线',
  arid: '干旱',
  corrupted: '堕落',
  mutalist: '异融',
  amalgam: '融合',
  narmer: '合一众',
  scaldra: '炽蛇军',
  techrot: '科腐者',
  anarch: '无序者',
  ghoul: '尸鬼',
  demolisher: '爆破使',
  demolyst: '爆破使',
  elite: '精英',
  exo: '外域',
  kosma: '星际',
  gyre: '回旋',
  orm: '奥姆',
  taro: '塔罗',
  axio: '阿克西奥',
  vorac: '沃拉克',
  aurax: '傲金',
  scrofa: '斯克罗法',
  syzygy: '朔望',
  anu: '阿努',
  rogue: '叛逃',
  deimos: '火卫二',
  shadow: '暗影',
  protector: '守护',
  decaying: '衰败',
  volatile: '易爆',
  toxic: '剧毒',
  nauseous: '恶臭',
  electric: '电击',
  lobber: '投掷',
  common: '常见',
  uncommon: '罕见',
  rare: '稀有',
  reinforced: '强化',
  forgotten: '遗忘',
  dusty: '积尘',
  survival: '生存',
  commandeered: '被征用的',
  bladeswarm: '刃群',
  bloodfrenzy: '血狂',
  infested: '感染',
  orokin: '奥罗金',
  alpha: '首领',
  expired: '残躯',
  // Units
  lancer: '枪兵',
  trooper: '骑兵',
  bombard: '轰击者',
  napalm: '火焰轰击者',
  scorch: '怒焚者',
  butcher: '屠夫',
  flameblade: '烈焰刀客',
  powerfist: '重拳手',
  scorpion: '天蝎',
  ballista: '弩炮',
  seeker: '追踪者',
  hellion: '恶徒',
  eviscerator: '开膛者',
  commander: '指挥官',
  captain: '舰长',
  warden: '典狱长',
  bailiff: '执达吏',
  manic: '狂躁者',
  nox: '毒化者',
  drahk: '爪喀',
  hyekka: '鬣猫',
  jester: '弄臣',
  guardian: '守卫',
  thumper: '重击者',
  dargyn: '轻艇',
  outrider: '先驱',
  flak: '高炮艇',
  cutter: '切割艇',
  taktis: '战术艇',
  gokstad: '戈克斯塔德',
  ramsled: '撞击艇',
  roller: '滚子',
  regulator: '调整者',
  crewman: '船员',
  tech: '技师',
  machinist: '机械师',
  trencher: '掘壕工',
  jailer: '狱卒',
  ranger: '突击队员',
  comba: '康巴',
  scrambus: '扰频者',
  bursa: '金流恐鸟',
  moa: '恐鸟',
  osprey: '鱼鹰',
  drone: '无人机',
  gox: '戈克斯',
  harpi: '哈比',
  weaver: '织网艇',
  basilisk: '蛇怪艇',
  raptor: '猛禽',
  hyena: '鬣狗',
  jackal: '豺狼',
  coildrive: '线圈滚轮',
  carrier: '搬运者',
  engineer: '工程师',
  raider: '劫掠者',
  pilot: '驾驶员',
  director: '主管',
  ancient: '远古者',
  charger: '疾冲者',
  runner: '奔跑者',
  leaper: '跃击者',
  crawler: '爬行者',
  boiler: '痈裂者',
  juggernaut: '巨兽',
  thrasher: '鞭笞者',
  maggot: '蛆虫',
  therid: '猎手',
  carnis: '肉食虫',
  jugulus: '喉蛭',
  saxum: '巨岩虫',
  conculyst: '震荡使',
  battalyst: '武装使',
  aerolyst: '空袭使',
  symbilyst: '共生使',
  ortholyst: '重炮使',
  summulyst: '召唤使',
  typholyst: '风暴使',
  brachiolyst: '臂刃使',
  choralyst: '咏唱使',
  vomvalyst: '轰击使',
  mimic: '拟态者',
  specter: '魅影',
  sentry: '哨戒炮',
  dreg: '浮渣艇',
  gunner: '机枪手',
  sniper: '狙击手',
  nullifier: '虚能者',
  shield: '护盾',
  heavy: '重型',
  rictus: '裂口',
  auger: '钻掘者',
  devourer: '吞噬者',
  membroid: '膜体',
  heqet: '赫凯特',
  satyr: '萨提尔',
  carver: '切割者',
  diploid: '双倍体',
  numon: '努蒙',
  vambac: '万巴克',
  zerca: '泽尔卡',
  container: '储藏箱',
  archon: '执刑官',
  conclave: '武形秘仪',
  raknoid: '蛛形机',
  // Common modifiers / descriptors
  blite: '疫病',
  glacik: '冰霜',
  lektro: '电击',
  pyr: '烈焰',
  eximus: '卓越者',
  warden2: '典狱长',
  stalker: '追猎者',
  lich: '玄骸',
  sister: '姐妹',
  broker: '经纪人',
  executioner: '行刑者',
  acolyte: '追随者',
  thrax: '凶魂',
  centurion: '百夫长',
  legatus: '军团长',
  hollow: '空洞',
  vein: '脉络',
  culverin: '长蛇炮',
  necramech: '殁世机甲',
  voidrig: '虚空锐将',
  bonewidow: '骨寡妇',
  rogue2: '叛逃',
  severed: '断肢',
  lumbering: '蹒跚',
  fragment: '碎片',
  anastomus: '连体',
  mitochondria: '线粒体',
  dax: '禁卫',
  equitem: '骑兵',
  gladius: '剑士',
  malleus: '锤手',
  arcus: '弓手',
  herald: '传令官',
  wyrm: '巨龙',
  undercroft: '地穴',
  duviri: '双衍王境',
  zariman: '扎里曼',
  entrati: '英择谛',
  murmur: '低语者',
  grineer: 'Grineer',
  corpus: 'Corpus',
};

function translateComposedEntityZh(raw: string): string {
  if (/[\u4e00-\u9fff]/.test(raw) || raw.includes('/')) return raw;
  let out = raw;
  let matched = false;
  for (const [pattern, replacement] of COMPOSED_PHRASES_ZH) {
    const next = out.replace(pattern, replacement);
    if (next !== out) {
      out = next;
      matched = true;
    }
  }
  const tokens = out.split(/\s+/);
  let tokenMatches = 0;
  const translated = tokens.map(tok => {
    const clean = tok.replace(/^[^A-Za-z0-9-]+|[^A-Za-z0-9-]+$/g, '');
    const lower = clean.toLowerCase();
    if (lower && Object.hasOwn(COMPOSED_TOKENS_ZH, lower)) {
      const zh = COMPOSED_TOKENS_ZH[lower];
      if (/[\u4e00-\u9fff]/.test(zh)) tokenMatches++;
      return tok.replace(clean, zh);
    }
    return tok;
  });
  if (!matched && tokenMatches === 0) return raw;
  return translated
    .join(' ')
    .replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2')
    .replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2');
}

const STANDALONE_ENTRIES = Object.entries(STANDALONE_ZH).sort((a, b) => b[0].length - a[0].length);
const STANDALONE_LOWER = new Map<string, string>(
  STANDALONE_ENTRIES.map(([eng, zh]) => [eng.toLowerCase(), zh]),
);

const RELIC_LABEL_RE =
  /^(Lith|Meso|Neo|Axi|Requiem|Omnia|Vanguard)\s+([A-Z0-9]+)\s+Relic(?:\s*\((Intact|Exceptional|Flawless|Radiant)\))?$/i;

const RELIC_BASE_RE =
  /^(Lith|Meso|Neo|Axi|Requiem|Omnia|Vanguard)\s+([A-Z0-9]+)(\s+Relic)?$/i;

export function localizeRelicBase(base: string, en = false): string {
  if (en) return base;
  const m = base.trim().match(RELIC_BASE_RE);
  if (!m) return base;
  const [, era, code, relicWord] = m;
  const eraZh = RELIC_ERA_ZH[era.toLowerCase()];
  if (!eraZh) return base;
  return relicWord ? `${eraZh} ${code.toUpperCase()} 遗物` : `${eraZh} ${code.toUpperCase()}`;
}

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
          : Object.hasOwn(NODE_FALLBACK_ZH, nodeTrim)
            ? NODE_FALLBACK_ZH[nodeTrim]
            : nodeTrim;
      return `${planets[planet] ?? planet}/${zh}${node.endsWith(' ') ? ' ' : ''}${tail}`;
    });
    value = value.replace(/\(([^()]*)\)/g, (_, mission: string) => `(${translateMissionTag(mission, missionZh, planets)})`);
    value = value.replace(/, Rotation ([A-Z0-9]+)\b/gi, ', 轮次 $1');
    if (!/[\u4e00-\u9fff]/.test(value)) {
      value = translateComposedEntityZh(value);
    } else if (!value.includes('/')) {
      // Translate leading English prefix before a translated parenthetical like "(等级 51-75)"
      const parenIdx = value.indexOf('(');
      if (parenIdx > 0) {
        const head = value.slice(0, parenIdx).trim();
        if (head && !/[\u4e00-\u9fff]/.test(head)) {
          const headZh = STANDALONE_LOWER.get(head.toLowerCase()) ?? translateComposedEntityZh(head);
          if (headZh !== head) {
            value = `${headZh} ${value.slice(parenIdx)}`;
          }
        }
      }
    }
    return value;
  };
}

let cachedStaticZhTranslator: ((source: string) => string) | null = null;

export function translateStaticDropLocationZh(source: string): string {
  if (!cachedStaticZhTranslator) {
    cachedStaticZhTranslator = dropLocationTranslator({ nodes: {} }, false, {});
  }
  return cachedStaticZhTranslator(source);
}
