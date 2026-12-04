use std::collections::HashMap;

pub const LOCAL_EMBED_MODEL_ID: &str = "local-hybrid-v1";
pub const LOCAL_EMBED_DIM: usize = 256;
pub const MAX_VECTOR_DIM: usize = 4096;

const LEXICAL_DIM: usize = 128;
const CONCEPT_OFFSET: usize = 128;
const LEXICAL_SUBSPACE_WEIGHT: f32 = 0.526;
const CONCEPT_SUBSPACE_WEIGHT: f32 = 0.850;

const FNV1A_OFFSET_BASIS_A: u64 = 0xcbf2_9ce4_8422_2325;
const FNV1A_OFFSET_BASIS_B: u64 = 0x8422_2325_cbf2_9ce4;
const FNV1A_PRIME: u64 = 0x0000_0100_0000_01b3;

struct ConceptCluster {
    terms: &'static [&'static str],
}

const CONCEPT_CLUSTERS: &[ConceptCluster] = &[
    // 0: relics & fissures
    ConceptCluster {
        terms: &[
            "核桃", "遗物", "虚空遗物", "裂隙", "开核桃", "砸核桃", "光辉", "精炼", "古纪",
            "前纪", "中纪", "后纪", "安魂", "relic", "relics", "fissure", "fissures", "radiant",
            "intact", "lith", "meso", "neo", "axi", "requiem", "void trace", "void traces",
        ],
    },
    // 1: platinum & profit
    ConceptCluster {
        terms: &[
            "白金", "氪金", "攒钱", "赚钱", "搬砖", "收益", "利润", "差价", "倒卖", "赚白金",
            "platinum", "plat", "pt", "profit", "profits", "earn", "money", "currency", "rich",
            "budget", "wealth",
        ],
    },
    // 2: trading & market
    ConceptCluster {
        terms: &[
            "交易", "市场", "挂单", "出货", "摆摊", "买单", "卖单", "成交", "报价", "行情",
            "估价", "涨价", "降价", "压价", "甩卖", "售出", "收购", "卖货", "买卖", "集市",
            "trade", "trades", "trading", "trader", "market", "wfm", "listing", "listings",
            "sell", "selling", "sold", "buy", "buying", "bought", "price", "pricing", "order",
            "orders", "undercut", "flip", "flipping",
        ],
    },
    // 3: riven mods
    ConceptCluster {
        terms: &[
            "紫卡", "裂罅", "裂隙卡", "洗卡", "洗紫卡", "极品", "词条", "负词条", "负伤",
            "倾向", "倾角", "紫卡倾角", "riven", "rivens", "reroll", "roll", "rolls", "godroll",
            "disposition", "unveil", "veiled", "unveiled", "stat", "stats", "negative",
        ],
    },
    // 4: steel path & endurance
    ConceptCluster {
        terms: &[
            "钢铁", "钢铁之路", "高波", "持久", "联结", "钢铁精华", "侍僧", "追随者", "小黑",
            "无尽", "steel path", "sp", "acolyte", "acolytes", "steel essence", "endurance",
            "level cap", "levelcap", "high level", "conjunction",
        ],
    },
    // 5: arbitration
    ConceptCluster {
        terms: &[
            "仲裁", "生息精华", "无人机", "仲裁者", "适配", "翻滚防护", "镀层", "arbitration",
            "arbitrations", "arbi", "arbis", "vitus", "vitus essence", "galvanized",
            "rolling guard", "adaptation",
        ],
    },
    // 6: foundry & crafting
    ConceptCluster {
        terms: &[
            "铸造", "铸造厂", "蓝图", "部件", "制作", "打造", "成品", "组装", "建造",
            "foundry", "craft", "crafting", "crafted", "blueprint", "blueprints", "bp",
            "component", "components", "parts", "claim",
        ],
    },
    // 7: forma & polarity
    ConceptCluster {
        terms: &[
            "福马", "极化", "槽位", "极性", "暗影福马", "光环福马", "姿态福马", "全能福马",
            "forma", "formas", "polarize", "polarity", "umbra forma", "aura forma", "stance forma",
            "omni forma",
        ],
    },
    // 8: mastery & affinity
    ConceptCluster {
        terms: &[
            "段位", "水经验", "经验", "升级", "满级", "刷经验", "圣殿", "精英圣殿", "塞防",
            "经验加成", "传奇段", "mastery", "mr", "mastery rank", "xp", "affinity", "leveling",
            "sanctuary", "eso", "hydron", "helene", "fodder",
        ],
    },
    // 9: eidolon & plains
    ConceptCluster {
        terms: &[
            "三傻", "夜灵", "平原", "希图斯", "兆力使", "巨力使", "水力使", "捕捉", "抓三傻",
            "增幅器", "昼夜", "eidolon", "eidolons", "tridolon", "teralyst", "gantulyst",
            "hydrolyst", "cetus", "plains", "amp", "amps", "lure", "lures",
        ],
    },
    // 10: endo & ayatan
    ConceptCluster {
        terms: &[
            "内融", "内融核心", "升满", "满级卡", "塑像", "阿耶檀", "星星", "竞技场", "塞德娜",
            "endo", "ayatan", "sculpture", "sculptures", "rathuum", "arena", "max rank",
        ],
    },
    // 11: mod & build
    ConceptCluster {
        terms: &[
            "配卡", "构筑", "装配", "配置", "搭配", "毕业配卡", "方案", "极化方案", "配装",
            "mod", "mods", "build", "builds", "loadout", "loadouts", "modding", "setup",
            "config", "configuration", "synergy",
        ],
    },
    // 12: crit
    ConceptCluster {
        terms: &[
            "暴击", "暴率", "暴伤", "红暴", "橙暴", "黄暴", "双暴", "暴击率", "暴击伤害",
            "致命一击", "crit", "critical", "cc", "cd", "crit chance", "crit damage", "red crit",
            "orange crit",
        ],
    },
    // 13: status & priming
    ConceptCluster {
        terms: &[
            "触发", "触发率", "异常", "异常状态", "叠层", "异况", "异况超量", "挂异常",
            "status", "sc", "status chance", "proc", "procs", "primer", "priming",
            "condition overload",
        ],
    },
    // 14: slash & viral
    ConceptCluster {
        terms: &[
            "切割", "病毒", "流血", "切毒", "病毒切", "猎人切", "猎人战备", "slash", "viral",
            "bleed", "hunter munitions",
        ],
    },
    // 15: corrosive & armor strip
    ConceptCluster {
        terms: &[
            "腐蚀", "剥甲", "护甲", "减甲", "全剥", "破甲", "绿石", "corrosive", "armor",
            "armour", "armor strip", "strip", "stripping", "full strip", "corrosive projection",
        ],
    },
    // 16: other elements
    ConceptCluster {
        terms: &[
            "火焰", "冰冻", "毒素", "电击", "辐射", "磁力", "爆炸", "毒气", "冲击", "穿刺",
            "heat", "cold", "toxin", "electricity", "electric", "radiation", "magnetic", "blast",
            "gas", "impact", "puncture", "elemental",
        ],
    },
    // 17: damage & multishot
    ConceptCluster {
        terms: &[
            "伤害", "输出", "秒伤", "多重", "多重射击", "攻速", "射速", "装填", "弹匣",
            "爆头", "弱点", "damage", "dps", "multishot", "ms", "fire rate", "attack speed",
            "reload", "magazine", "headshot", "weakpoint",
        ],
    },
    // 18: kuva lich
    ConceptCluster {
        terms: &[
            "赤毒", "玄骸", "赤毒玄骸", "奴仆", "密语", "安魂卡", "灭骸", "灭骸之刃",
            "赤毒武器", "幻纹", "融合", "kuva", "lich", "liches", "thrall", "murmur", "parazon",
            "ephemera", "valence",
        ],
    },
    // 19: tenet sister
    ConceptCluster {
        terms: &[
            "信条", "姐妹", "帕尔沃斯", "猎犬", "格拉努", "虚空颗粒", "信条武器", "tenet",
            "sister", "sisters", "parvos", "granum", "hound", "holokey", "holokeys",
        ],
    },
    // 20: incarnon
    ConceptCluster {
        terms: &[
            "灵化", "灵化之源", "灵化武器", "灵化进化", "灵化槽", "托里德", "伯斯顿", "拉特昂",
            "斯特朗", "陶瓷匕首", "双尾", "incarnon", "incarnons", "genesis", "evolution",
            "torid", "burston", "latron", "strun", "laetum", "phenmor", "felarx", "praedos",
            "dual toxocyst",
        ],
    },
    // 21: archon shards
    ConceptCluster {
        terms: &[
            "执刑官", "源力石", "碎片", "红石", "蓝石", "黄石", "紫石", "橙石", "绿石",
            "陶融", "执刑官猎杀", "archon", "archons", "shard", "shards", "tauforged", "crimson",
            "azure", "amber", "violet", "topaz", "emerald", "hunt",
        ],
    },
    // 22: baro & ducats
    ConceptCluster {
        terms: &[
            "奸商", "虚空商人", "杜卡德", "杜卡德金币", "铜垃圾", "银垃圾", "金垃圾", "棱晶",
            "亡魂", "破坏者", "baro", "kiteer", "ducat", "ducats", "primed", "prisma", "wraith",
            "vandal", "prime junk",
        ],
    },
    // 23: aya & prime resurgence
    ConceptCluster {
        terms: &[
            "阿耶", "阿耶精华", "皇家阿耶", "瓦奇娅", "重生", "圣装重生", "入库", "出库",
            "绝版", "aya", "regal aya", "varzia", "resurgence", "prime resurgence", "vaulted",
            "unvaulted", "vault",
        ],
    },
    // 24: focus schools
    ConceptCluster {
        terms: &[
            "专精", "晶体", "专精晶体", "专精学校", "泽努里克", "乌奈鲁", "马杜莱", "瓦扎林",
            "纳拉蒙", "指挥官技能", "focus", "lens", "zenurik", "madurai", "unairu", "vazarin",
            "naramon", "operator", "drifter", "school",
        ],
    },
    // 25: warframe & main frame
    ConceptCluster {
        terms: &[
            "战甲", "圣装战甲", "主玩", "常用战甲", "肉甲", "核弹甲", "辅助甲", "跑图甲",
            "隐身甲", "摸尸甲", "warframe", "warframes", "frame", "frames", "main", "main frame",
            "tank", "nuke", "support", "stealth", "loot frame",
        ],
    },
    // 26: primary weapons
    ConceptCluster {
        terms: &[
            "主武器", "步枪", "霰弹枪", "狙击枪", "弓箭", "射线枪", "发射器", "primary",
            "rifle", "shotgun", "sniper", "bow", "beam", "launcher", "aoe", "weapon", "weapons",
            "武器",
        ],
    },
    // 27: secondary weapons
    ConceptCluster {
        terms: &[
            "副武器", "手枪", "双枪", "副手", "secondary", "pistol", "sidearm", "akimbo",
            "kitgun", "epitaph", "nukor", "ocucor",
        ],
    },
    // 28: melee weapons
    ConceptCluster {
        terms: &[
            "近战", "近战武器", "战刃", "重击", "连击", "震地", "滑砍", "近战赋能", "melee",
            "sword", "glaive", "heavy attack", "combo", "slam", "influence", "zaw",
        ],
    },
    // 29: companions
    ConceptCluster {
        terms: &[
            "同伴", "宠物", "守护", "笑猫", "柴犬", "库狛", "库娃", "狐狸", "鹦鹉螺", "搬运者",
            "吸取", "羁绊", "companion", "companions", "sentinel", "kavat", "smeeta", "panzer",
            "vulpaphyla", "kubrow", "nautilus", "carrier", "bond", "vacuum", "fetch",
        ],
    },
    // 30: arcanes
    ConceptCluster {
        terms: &[
            "赋能", "赋能槽", "赋能分解", "融赋能", "满级赋能", "充沛", "熔火", "复仇者",
            "arcane", "arcanes", "energize", "avenger", "molt", "augmented", "dissolution",
            "vosfor", "merciless", "deadhead", "dexterity",
        ],
    },
    // 31: helminth & subsume
    ConceptCluster {
        terms: &[
            "大嘴", "赫尔敏斯", "移植", "移植技能", "喂甲", "咆哮", "暗影", "滋养", "吞噬",
            "护盾掠夺", "helminth", "subsume", "subsumed", "nourish", "roar", "eclipse", "gloom",
            "pillage", "terrify", "thermal sunder",
        ],
    },
    // 32: duviri & circuit
    ConceptCluster {
        terms: &[
            "双衍王镜", "双衍", "无尽回廊", "回廊", "苦栓", "绝灵骥", "王令", "漂泊者",
            "duviri", "circuit", "decree", "decrees", "pathos", "clamp", "clamps", "kullervo",
            "orowyrm",
        ],
    },
    // 33: zariman
    ConceptCluster {
        terms: &[
            "扎里曼", "羽化之穹", "虚空洪流", "虚空覆涌", "虚空决战", "羽毛", "虚空翎羽",
            "zariman", "holdfasts", "cascade", "flood", "armageddon", "plume", "plumes", "angel",
            "angels",
        ],
    },
    // 34: sanctum & archimedea
    ConceptCluster {
        terms: &[
            "圣所", "解剖圣所", "科维兽", "衰退室", "深层科研", "精英深层科研", "科研", "魔典",
            "喃喃者", "sanctum", "cavia", "netracell", "netracells", "deep archimedea", "eda",
            "grimoire", "albrecht",
        ],
    },
    // 35: open worlds
    ConceptCluster {
        terms: &[
            "开放世界", "地球平原", "金星平原", "火卫二", "魔胎之境", "福尔图娜", "殁世幽都",
            "赏金", "挖矿", "钓鱼", "保育", "声望", "open world", "fortuna", "orb vallis",
            "deimos", "cambion drift", "necralisk", "bounty", "bounties", "mining", "fishing",
            "conservation", "standing",
        ],
    },
    // 36: railjack
    ConceptCluster {
        terms: &[
            "九重天", "航道星舰", "星舰", "舰员", "船员", "内源之力", "虚空风暴", "舰炮",
            "railjack", "rj", "plexus", "intrinsics", "crew", "void storm",
        ],
    },
    // 37: necramech
    ConceptCluster {
        terms: &[
            "机甲", "殁世机甲", "虚空锐将", "骨寡妇", "隔离库", "necramech", "voidrig",
            "bonewidow", "isolation vault", "iso vault",
        ],
    },
    // 38: syndicates
    ConceptCluster {
        terms: &[
            "集团", "集团声望", "集团卡", "集团武器", "集团徽章", "钢铁防线", "佩兰", "红衣",
            "新世间", "syndicate", "syndicates", "augment", "augments", "medallion", "medallions",
        ],
    },
    // 39: sortie & nightwave
    ConceptCluster {
        terms: &[
            "突击", "每日突击", "警报", "入侵", "噩梦", "电波", "午夜电波", "夜间电波",
            "sortie", "sorties", "alert", "alerts", "invasion", "invasions", "nightmare",
            "nightwave", "nw",
        ],
    },
    // 40: farming & resources
    ConceptCluster {
        terms: &[
            "刷材料", "刷资源", "刷钱", "刷星币", "星币", "指数", "指数之场", "利润收割者",
            "蜘蛛", "电池", "氩结晶", "塑钢", "神经传感器", "生物质", "永冻晶矿", "掉落加成",
            "资源加成", "farm", "farming", "resource", "resources", "credits", "index",
            "profit taker", "orokin cell", "argon", "cryotic", "booster",
        ],
    },
    // 41: mission types
    ConceptCluster {
        terms: &[
            "生存", "防御", "捕获", "歼灭", "间谍", "拦截", "中断", "挖掘", "刺杀", "破坏",
            "移动防御", "叛逃", "镜像防御", "炼金", "survival", "defense", "capture",
            "exterminate", "spy", "interception", "disruption", "excavation", "assassination",
            "sabotage", "mobile defense", "mirror defense", "alchemy",
        ],
    },
    // 42: survivability & sustain
    ConceptCluster {
        terms: &[
            "生存能力", "扛伤", "减伤", "盾闸", "护盾保险", "回蓝", "续航", "回血", "治疗",
            "隐身", "无敌", "控场", "survivability", "tanky", "shield gate", "shield gating",
            "energy economy", "sustain", "healing", "crowd control", "invulnerability",
        ],
    },
    // 43: speedrun & efficiency
    ConceptCluster {
        terms: &[
            "速刷", "效率", "跑图", "移速", "冲刺", "瞬移", "极速", "挂机", "解放双手",
            "省事", "懒人", "speedrun", "fast", "efficient", "efficiency", "mobility", "speed",
            "afk", "lazy", "comfy", "chill",
        ],
    },
    // 44: solo vs squad
    ConceptCluster {
        terms: &[
            "单刷", "独狼", "组队", "野队", "车队", "招募", "氏族", "道场", "配合", "solo",
            "squad", "pub", "public", "premade", "clan", "dojo", "team", "coop", "carry",
        ],
    },
    // 45: meta & endgame
    ConceptCluster {
        terms: &[
            "终局", "毕业", "高难", "后期", "强度", "排名", "梯度", "推荐", "endgame", "meta",
            "tier", "tier list", "top", "best", "strong", "strongest", "overpowered",
        ],
    },
    // 46: newbie & progression
    ConceptCluster {
        terms: &[
            "新手", "萌新", "开荒", "推图", "星图", "主线", "系列任务", "剧情", "进阶",
            "攻略", "路线", "优先级", "newbie", "beginner", "new player", "star chart", "quest",
            "quests", "story", "progression", "guide", "roadmap", "priority",
        ],
    },
    // 47: inventory & collection
    ConceptCluster {
        terms: &[
            "库存", "仓库", "收藏", "全图鉴", "图鉴", "缺失", "拥有", "价值", "估值", "资产",
            "inventory", "collection", "owned", "missing", "unowned", "checklist", "tracker",
            "portfolio", "net worth", "valuation",
        ],
    },
    // 48: goals & todos
    ConceptCluster {
        terms: &[
            "目标", "计划", "待办", "清单", "准备", "打算", "想要", "刷取目标", "追踪", "备忘",
            "goal", "goals", "plan", "planning", "todo", "target", "aiming",
        ],
    },
    // 49: preferences & habits
    ConceptCluster {
        terms: &[
            "偏好", "习惯", "喜欢", "讨厌", "不喜欢", "风格", "口癖", "称呼", "语气", "语言",
            "简洁", "详细", "preference", "prefer", "favorite", "favourite", "like", "dislike",
            "hate", "style", "tone", "concise", "detailed", "habit", "habits",
        ],
    },
    // 50: alerts & notifications
    ConceptCluster {
        terms: &[
            "提醒", "通知", "弹窗", "播报", "忽略", "屏蔽", "静音", "语音", "音效", "声音",
            "notify", "notification", "reminder", "dismiss", "mute", "voice", "tts", "sound",
            "audio",
        ],
    },
    // 51: settings & tooling
    ConceptCluster {
        terms: &[
            "设置", "主题", "界面", "悬浮窗", "快捷键", "代理", "网络", "同步", "更新", "备份",
            "导出", "诊断", "settings", "theme", "overlay", "hud", "hotkey", "proxy", "network",
            "sync", "update", "backup", "export", "diagnostics",
        ],
    },
    // 52: pricing & market analytics
    ConceptCluster {
        terms: &[
            "定价", "调价", "最低价", "均价", "中位数", "成交量", "流动性", "热度", "波动",
            "趋势", "囤货", "抛售", "低买高卖", "strategy", "median", "average", "volume",
            "liquidity", "trend", "hoard", "dump", "margin", "spread",
        ],
    },
    // 53: popular warframes A
    ConceptCluster {
        terms: &[
            "毒妈", "萨琳", "高斯", "伏特", "电男", "圣剑", "齐天大圣", "猴子", "亡灵",
            "摸尸", "奶妈", "龙甲", "犀牛", "牛甲", "冰男", "火鸡", "saryn", "gauss", "volt",
            "excalibur", "wukong", "nekros", "trinity", "chroma", "rhino", "frost", "ember",
        ],
    },
    // 54: popular warframes B
    ConceptCluster {
        terms: &[
            "音妈", "魅影", "蝶妹", "鸟姐", "猫甲", "玻璃", "司书", "小丑", "磁妹", "蛆甲",
            "狼姐", "女枪", "花妈", "大姐头", "octavia", "mirage", "titania", "zephyr", "khora",
            "gara", "dante", "nova", "mag", "nidus", "xaku", "voruna", "revenant", "mesa", "wisp",
            "protea", "sevagoth", "jade",
        ],
    },
    // 55: popular weapons
    ConceptCluster {
        terms: &[
            "沙皇", "绝路", "格拉姆", "关刀", "病变", "守望者", "努寇", "墓指", "捕月", "雷霆",
            "冥河", "丧钟", "狂鲨", "螺钉", "zarr", "rubico", "gram", "guandao", "lesion",
            "vectis", "catchmoon", "fulmin", "nataruk", "glaive prime", "kronen", "nikana",
            "arca plasmor", "bramma",
        ],
    },
    // 56: 1999 & technocyte
    ConceptCluster {
        terms: &[
            "1999", "霍瓦尼亚", "科腐", "科腐者", "科技细胞", "原型战甲", "亚瑟", "摩托车",
            "hollvania", "hex", "coda", "technocyte", "protoframe", "arthur", "atomicycle",
            "temporal archimedea", "eta",
        ],
    },
    // 57: fashion & orbiter
    ConceptCluster {
        terms: &[
            "外观", "配色", "暖暖", "皮肤", "披饰", "护甲套", "装饰", "飞船装饰", "轨道飞行器",
            "捕获模式", "fashion", "fashionframe", "cosmetic", "skin", "syandana", "attachment",
            "orbiter", "captura", "color",
        ],
    },
    // 58: riven pricing & valuation
    ConceptCluster {
        terms: &[
            "紫卡估价", "紫卡交易", "紫卡价格", "紫卡市场", "极品紫卡", "胚子", "废卡",
            "紫卡槽", "riven price", "riven market", "trash riven", "unrolled", "riven slot",
            "riven slots",
        ],
    },
    // 59: relic sharing & drops
    ConceptCluster {
        terms: &[
            "四光", "4光", "四精", "光辉车", "单开", "刷核桃", "遗物掉落", "掉落表", "稀有",
            "银件", "金件", "铜件", "radshare", "rad", "stagger", "drop table", "rare",
            "uncommon", "common", "prime part", "prime set",
        ],
    },
    // 60: prime sets & parts
    ConceptCluster {
        terms: &[
            "圣装", "整套", "全套", "机体", "头部神经光元", "系统", "枪管", "枪机", "枪托",
            "剑刃", "握柄", "prime", "set", "chassis", "neuroptics", "systems", "barrel",
            "receiver", "stock", "blade", "handle",
        ],
    },
    // 61: factions & bane
    ConceptCluster {
        terms: &[
            "歧视卡", "派系伤害", "克隆尼", "科普斯", "感染者", "奥罗金", "堕落者", "灵煞",
            "grineer", "corpus", "infested", "orokin", "corrupted", "sentient", "bane", "faction",
            "smite", "expel", "cleanse",
        ],
    },
    // 62: ability stats & casting
    ConceptCluster {
        terms: &[
            "蓝量", "能量", "持续", "施法速度", "技能", "技能流", "核弹", "地图炮", "energy",
            "duration", "strength", "range", "casting speed", "ability", "abilities", "caster",
        ],
    },
    // 63: health & shields
    ConceptCluster {
        terms: &[
            "生命", "血量", "护盾", "过载护盾", "超宏防护", "血牛", "暗影三件套", "health",
            "hp", "shield", "shields", "overshield", "overguard", "umbra", "vitality",
            "redirection",
        ],
    },
    // 64: trading rules & limits
    ConceptCluster {
        terms: &[
            "交易次数", "交易税", "每日上限", "跨平台", "跨服", "双重验证", "trade limit",
            "daily trades", "trade tax", "crossplay", "cross save", "cross trade", "2fa",
        ],
    },
    // 65: ordis companion & memory
    ConceptCluster {
        terms: &[
            "奥迪斯", "指挥官", "陪伴", "聊天", "记忆", "心情", "情绪", "好感", "故障",
            "航海日志", "休眠", "回忆", "上次", "之前", "历史", "ordis", "chat", "memory",
            "memories", "mood", "emotion", "glitch", "ship log", "history", "recall", "remember",
            "session",
        ],
    },
];

fn fnv1a_64(seed: u64, bytes: &[u8]) -> u64 {
    let mut hash = seed;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(FNV1A_PRIME);
    }
    hash
}

fn hash_feature_signed(tag: u8, feature: &[u8]) -> (usize, f32) {
    let h1 = fnv1a_64(FNV1A_OFFSET_BASIS_A ^ u64::from(tag), feature);
    let h2 = fnv1a_64(FNV1A_OFFSET_BASIS_B ^ (u64::from(tag) << 8), feature);
    let idx = (h1 as usize) % LEXICAL_DIM;
    let sign = if (h2 & 1) == 0 { 1.0 } else { -1.0 };
    (idx, sign)
}

fn is_cjk(ch: char) -> bool {
    matches!(
        ch as u32,
        0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x3040..=0x30FF | 0xAC00..=0xD7AF
    )
}

fn stem_ascii_word(word: &str) -> &str {
    if word.len() <= 3 {
        return word;
    }
    for suffix in ["ation", "tions", "ments", "ings", "ness", "ing", "ied", "ies", "ion", "ers", "est", "ed", "es", "ly", "er"] {
        if word.len() > suffix.len() + 2 {
            if let Some(stem) = word.strip_suffix(suffix) {
                return stem;
            }
        }
    }
    if word.len() > 3 && word.ends_with('s') && !word.ends_with("ss") {
        return &word[..word.len() - 1];
    }
    word
}

fn extract_ascii_tokens(lower: &str) -> Vec<&str> {
    let mut tokens = Vec::new();
    let bytes = lower.as_bytes();
    let mut start: Option<usize> = None;
    for (i, &b) in bytes.iter().enumerate() {
        let is_word = b.is_ascii_alphanumeric() || b == b'\'';
        if is_word {
            if start.is_none() {
                start = Some(i);
            }
        } else if let Some(s) = start.take() {
            let tok = lower[s..i].trim_matches('\'');
            if !tok.is_empty() {
                tokens.push(tok);
            }
        }
    }
    if let Some(s) = start {
        let tok = lower[s..].trim_matches('\'');
        if !tok.is_empty() {
            tokens.push(tok);
        }
    }
    tokens
}

fn contains_ascii_phrase(lower: &str, phrase: &str) -> bool {
    let bytes = lower.as_bytes();
    let p_len = phrase.len();
    if p_len == 0 || p_len > bytes.len() {
        return false;
    }
    let mut offset = 0usize;
    while let Some(pos) = lower[offset..].find(phrase) {
        let abs = offset + pos;
        let left_ok = abs == 0 || !bytes[abs - 1].is_ascii_alphanumeric();
        let right_idx = abs + p_len;
        let right_ok = right_idx == bytes.len() || !bytes[right_idx].is_ascii_alphanumeric();
        if left_ok && right_ok {
            return true;
        }
        offset = abs + 1;
    }
    false
}

fn normalize_slice(slice: &mut [f32]) -> bool {
    let norm = l2_norm(slice);
    if norm <= 1e-12 {
        return false;
    }
    for v in slice.iter_mut() {
        *v /= norm;
    }
    true
}

pub fn embed_local_text(text: &str) -> Vec<f32> {
    let mut out = vec![0.0_f32; LOCAL_EMBED_DIM];
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return out;
    }

    let lower = trimmed.to_lowercase();
    let ascii_tokens = extract_ascii_tokens(&lower);
    let mut token_set: HashMap<&str, usize> = HashMap::new();
    let mut stem_set: HashMap<&str, usize> = HashMap::new();

    for &tok in &ascii_tokens {
        *token_set.entry(tok).or_insert(0) += 1;
        let stem = stem_ascii_word(tok);
        *stem_set.entry(stem).or_insert(0) += 1;
    }

    // Subspace A [0..128]: bilingual lexical signed feature hashing
    for (&tok, &count) in &token_set {
        let tf = 1.0 + (count as f32 - 1.0).min(3.0) * 0.25;
        let stem = stem_ascii_word(tok);
        let (idx, sign) = hash_feature_signed(1, stem.as_bytes());
        out[idx] += sign * 1.5 * tf;

        if tok.len() >= 3 {
            let b = tok.as_bytes();
            for win in b.windows(3) {
                let (t_idx, t_sign) = hash_feature_signed(2, win);
                out[t_idx] += t_sign * 0.55;
            }
        }
    }

    let mut cjk_run: Vec<char> = Vec::new();
    let flush_cjk = |run: &mut Vec<char>, vec: &mut [f32]| {
        if run.is_empty() {
            return;
        }
        let mut buf = [0u8; 8];
        for &ch in run.iter() {
            let s = ch.encode_utf8(&mut buf[..4]);
            let (idx, sign) = hash_feature_signed(3, s.as_bytes());
            vec[idx] += sign * 0.7;
        }
        for pair in run.windows(2) {
            let mut key = String::with_capacity(8);
            key.push(pair[0]);
            key.push(pair[1]);
            let (idx, sign) = hash_feature_signed(4, key.as_bytes());
            vec[idx] += sign * 1.4;
        }
        run.clear();
    };

    for ch in lower.chars() {
        if is_cjk(ch) {
            cjk_run.push(ch);
        } else {
            flush_cjk(&mut cjk_run, &mut out[..LEXICAL_DIM]);
        }
    }
    flush_cjk(&mut cjk_run, &mut out[..LEXICAL_DIM]);

    // Subspace B [128..256]: curated Warframe bilingual concept-cluster projection
    let mut any_concept = false;
    for (cluster_idx, cluster) in CONCEPT_CLUSTERS.iter().enumerate() {
        let dim = CONCEPT_OFFSET + cluster_idx;
        if dim >= LOCAL_EMBED_DIM {
            break;
        }
        let mut hits = 0u32;
        for &term in cluster.terms {
            let matched = if term.is_ascii() {
                if term.contains(' ') {
                    contains_ascii_phrase(&lower, term)
                } else {
                    let term_stem = stem_ascii_word(term);
                    token_set.contains_key(term)
                        || (term.len() >= 4 && stem_set.contains_key(term_stem))
                }
            } else {
                lower.contains(term)
            };
            if matched {
                hits += 1;
            }
        }
        if hits > 0 {
            any_concept = true;
            out[dim] = 1.0 + (hits.saturating_sub(1).min(3) as f32) * 0.25;
        }
    }

    let has_lexical = normalize_slice(&mut out[..LEXICAL_DIM]);
    let has_concept = any_concept && normalize_slice(&mut out[CONCEPT_OFFSET..]);

    if has_lexical && has_concept {
        for v in &mut out[..LEXICAL_DIM] {
            *v *= LEXICAL_SUBSPACE_WEIGHT;
        }
        for v in &mut out[CONCEPT_OFFSET..] {
            *v *= CONCEPT_SUBSPACE_WEIGHT;
        }
    }

    normalize_slice(&mut out);
    out
}

pub fn encode_f32_le(v: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(v.len() * 4);
    for &x in v {
        out.extend_from_slice(&x.to_le_bytes());
    }
    out
}

pub fn decode_f32_le(bytes: &[u8]) -> Vec<f32> {
    let count = bytes.len() / 4;
    let mut out = Vec::with_capacity(count);
    for chunk in bytes.chunks_exact(4) {
        out.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
    }
    out
}

pub fn l2_norm(v: &[f32]) -> f32 {
    let sum_sq: f64 = v.iter().map(|&x| f64::from(x) * f64::from(x)).sum();
    (sum_sq.sqrt()) as f32
}

pub fn cosine_similarity(a: &[f32], b: &[f32]) -> f32 {
    if a.is_empty() || a.len() != b.len() {
        return 0.0;
    }
    let mut dot = 0.0_f64;
    let mut norm_a = 0.0_f64;
    let mut norm_b = 0.0_f64;
    for (&x, &y) in a.iter().zip(b.iter()) {
        let fx = f64::from(x);
        let fy = f64::from(y);
        dot += fx * fy;
        norm_a += fx * fx;
        norm_b += fy * fy;
    }
    let denom = norm_a.sqrt() * norm_b.sqrt();
    if denom <= 1e-12 || !denom.is_finite() {
        return 0.0;
    }
    let sim = (dot / denom).clamp(-1.0, 1.0);
    if sim.is_finite() {
        sim as f32
    } else {
        0.0
    }
}

pub fn rrf_fuse(lexical_rank: Option<usize>, vector_rank: Option<usize>, k: f32) -> f32 {
    let safe_k = if k.is_finite() && k > 0.0 { k } else { 60.0 };
    let mut score = 0.0_f32;
    if let Some(rank) = lexical_rank {
        score += 1.0 / (safe_k + (rank as f32) + 1.0);
    }
    if let Some(rank) = vector_rank {
        score += 1.0 / (safe_k + (rank as f32) + 1.0);
    }
    score
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embed_dim_norm_and_round_trip() {
        assert!(CONCEPT_CLUSTERS.len() >= 60);
        assert!(CONCEPT_OFFSET + CONCEPT_CLUSTERS.len() <= LOCAL_EMBED_DIM);

        let empty = embed_local_text("   ");
        assert_eq!(empty.len(), LOCAL_EMBED_DIM);
        assert_eq!(l2_norm(&empty), 0.0);

        let v = embed_local_text("Torid Incarnon steel path build");
        assert_eq!(v.len(), LOCAL_EMBED_DIM);
        assert!((l2_norm(&v) - 1.0).abs() < 1e-5);

        let encoded = encode_f32_le(&v);
        assert_eq!(encoded.len(), LOCAL_EMBED_DIM * 4);
        let decoded = decode_f32_le(&encoded);
        assert_eq!(decoded, v);
    }

    #[test]
    fn bilingual_zero_overlap_semantic_paraphrases_score_high() {
        let pairs = [
            ("核桃", "遗物"),
            ("核桃", "relic"),
            ("遗物", "void fissure radiant"),
            ("暴击配卡", "crit build"),
            ("我想攒钱卖货", "platinum trading profit"),
            ("洗紫卡极品词条", "reroll riven godroll stats"),
            ("钢铁生存剥甲", "steel path survival armor strip"),
            ("三傻夜灵赋能", "eidolon tridolon arcane"),
            ("大嘴移植滋养", "helminth subsume nourish"),
            ("奸商杜卡德金币", "baro kiteer ducats"),
            ("阿耶圣装重生", "aya prime resurgence"),
        ];

        for (a, b) in pairs {
            let va = embed_local_text(a);
            let vb = embed_local_text(b);
            let sim = cosine_similarity(&va, &vb);
            assert!(
                sim > 0.35,
                "expected cosine({a:?}, {b:?}) > 0.35, got {sim:.4}"
            );
        }

        let unrelated = cosine_similarity(
            &embed_local_text("三傻夜灵捕捉增幅器"),
            &embed_local_text("九重天航道星舰内源之力"),
        );
        assert!(
            unrelated < 0.20,
            "expected unrelated similarity < 0.20, got {unrelated:.4}"
        );
    }

    #[test]
    fn rrf_fuse_ranks_hybrid_above_single_signal() {
        let both = rrf_fuse(Some(1), Some(1), 60.0);
        let lex_only = rrf_fuse(Some(1), None, 60.0);
        let vec_only = rrf_fuse(None, Some(1), 60.0);
        let worse = rrf_fuse(Some(5), None, 60.0);
        let none = rrf_fuse(None, None, 60.0);

        assert!(both > lex_only);
        assert!((lex_only - vec_only).abs() < 1e-6);
        assert!(lex_only > worse);
        assert_eq!(none, 0.0);
    }
}
