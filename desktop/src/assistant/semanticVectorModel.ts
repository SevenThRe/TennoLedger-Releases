/**
 * Bilingual Warframe local dense semantic embedder and hybrid RRF ranker (ARCH001 pure).
 * Mirrors the Rust `semantic_embed.rs` 256-dim L2-normalized local-hybrid-v1 space
 * so browser fallback and pure unit tests perform genuine cross-lingual semantic retrieval.
 */

export const LOCAL_EMBED_MODEL_ID = 'local-hybrid-v2';
export const LOCAL_EMBED_DIM = 256;
export const DEFAULT_RRF_K = 60;
export const MAX_REMOTE_EMBED_DIM = 4096;

export type HybridMatchSource = 'hybrid' | 'vector' | 'lexical' | 'fallback';

type ConceptCluster = {
  id: string;
  terms: readonly string[];
};

const WARFRAME_CONCEPT_CLUSTERS: readonly ConceptCluster[] = [
  { id: 'relic', terms: ['relic', 'relics', 'void fissure', 'fissure', 'radshare', 'radiant', 'intact', 'lith', 'meso', 'neo', 'axi', 'omnia', '核桃', '遗物', '裂隙', '光辉', '古纪', '前纪', '中纪', '后纪', '开核', '砸核桃'] },
  { id: 'trading', terms: ['platinum', 'plat', 'trade', 'trading', 'market', 'wfm', 'warframe market', 'order', 'orders', 'sell', 'buy', 'profit', 'flip', 'listing', 'undercut', '白金', '交易', '市场', '挂单', '出货', '收货', '卖货', '买货', '攒钱', '赚白金', '赚钱', '倒卖', '行情', '价格', '均价', '估价', '压价'] },
  { id: 'riven', terms: ['riven', 'rivens', 'disposition', 'reroll', 'roll', 'rolls', 'godroll', 'unrolled', 'veiled', 'slotted', '紫卡', '裂罅', '洗卡', '极品', '词条', '倾向', '未开', '零洗', '负伤', '无伤负'] },
  { id: 'steel_path', terms: ['steel path', 'sp', 'acolyte', 'acolytes', 'steel essence', 'endurance', 'level cap', 'levelcap', '钢铁', '钢铁之路', '钢路', '追随者', '钢铁精华', '高波', '持久', '等级上限'] },
  { id: 'arbitration', terms: ['arbitration', 'arbitrations', 'arbi', 'vitus', 'vitus essence', 'galvanized', 'adaptation', 'rolling guard', '仲裁', '生息精华', '镀层', '适应', '翻滚防护'] },
  { id: 'foundry', terms: ['foundry', 'craft', 'crafting', 'blueprint', 'bp', 'chassis', 'neuroptics', 'systems', 'component', 'parts', '铸造', '铸造厂', '蓝图', '部件', '机体', '视光器', '系统', '材料', '打造'] },
  { id: 'forma_upgrade', terms: ['forma', 'umbra forma', 'aura forma', 'stance forma', 'catalyst', 'reactor', 'potato', 'exilus', 'polarity', 'polarize', '福马', '极化', '土豆', '催化剂', '反应堆', '特殊功能槽', '极性'] },
  { id: 'mastery', terms: ['mastery', 'mastery rank', 'mr', 'affinity', 'leveling', 'xp', 'sanctuary', 'eso', 'hydron', '段位', '经验', '水经验', '水武器', '水甲', '圣殿', '精英圣殿', '塞防'] },
  { id: 'eidolon', terms: ['eidolon', 'tridolon', 'teralyst', 'gantulyst', 'hydrolyst', 'cetus', 'plains', 'lure', 'amp', '三傻', '夜灵', '兆力使', '巨力使', '水力使', '希图斯', '平原', '气球', '增幅器'] },
  { id: 'endo', terms: ['endo', 'ayatan', 'sculpture', 'star', 'amber', 'cyan', 'max rank', 'fusion', '内融', '内融核心', '阿耶檀识', '雕像', '升满', '满级'] },
  { id: 'build_modding', terms: ['build', 'builds', 'mod', 'mods', 'loadout', 'loadouts', 'config', 'configuration', 'modding', '配卡', '构筑', '配置', '方案', '上卡', '卡槽', '振幅晶体'] },
  { id: 'crit', terms: ['crit', 'critical', 'crit chance', 'crit damage', 'cc', 'cd', 'red crit', 'orange crit', 'blood rush', 'galvanized scope', 'vital sense', 'point strike', '暴击', '爆伤', '暴击率', '暴击伤害', '红暴', '橙暴', '急进猛突', '双暴'] },
  { id: 'status', terms: ['status', 'status chance', 'sc', 'proc', 'procs', 'condition overload', 'galvanized aptitude', 'primer', 'priming', '触发', '触发率', '异常', '异常状态', '异况', '上异常', '挂异常'] },
  { id: 'slash', terms: ['slash', 'bleed', 'hunter munitions', 'internal bleeding', 'hemorrhage', '切割', '流血', '猎人战备', '内部出血'] },
  { id: 'viral', terms: ['viral', 'toxin cold', 'nukor', 'epitaph', '病毒', '病毒切'] },
  { id: 'corrosive', terms: ['corrosive', 'armor strip', 'strip', 'pillage', 'terrify', 'tharros', '腐蚀', '剥甲', '削甲', '减甲', '破甲'] },
  { id: 'heat', terms: ['heat', 'fire', 'burn', 'ignite', 'archon vitality', '火焰', '火伤', '燃烧', '热能'] },
  { id: 'toxin', terms: ['toxin', 'poison', 'corpus', 'shield bypass', '毒素', '毒伤', '穿盾'] },
  { id: 'electricity', terms: ['electricity', 'electric', 'shock', 'melee influence', '电击', '电伤', '近战感电', '感电'] },
  { id: 'blast', terms: ['blast', 'explosion', 'aoe', '爆炸', '范围伤'] },
  { id: 'magnetic', terms: ['magnetic', 'overguard', 'shield', '磁力', '超宏防护', '破盾'] },
  { id: 'radiation', terms: ['radiation', 'rad', 'murmur', 'alloy', '辐射'] },
  { id: 'kuva_lich', terms: ['kuva', 'lich', 'kuva lich', 'requiem', 'murmurs', 'thrall', 'parazon', '赤毒', '玄骸', '赤毒玄骸', '安魂', '灭骸之刃'] },
  { id: 'tenet_sister', terms: ['tenet', 'sister', 'sisters of parvos', 'hound', 'granum', '信条', '姐妹', '帕尔沃斯的姐妹', '猎犬'] },
  { id: 'coda', terms: ['coda', 'technocyte', '1999', 'hollvania', '终幕', '霍瓦尼亚', '科技细胞'] },
  { id: 'incarnon', terms: ['incarnon', 'genesis', 'circuit', 'duviri', 'pathos clamp', '灵化', '灵化之源', '无尽回廊', '双衍王境', '苦栓'] },
  { id: 'archon', terms: ['archon', 'archon shard', 'shard', 'shards', 'tauforged', 'crimson', 'amber', 'azure', 'topaz', 'emerald', 'violet', 'netracell', 'deep archimedea', 'eda', '执刑官', '源力石', '碎片', 'tau', '深渊', '科研', '档案室'] },
  { id: 'baro', terms: ['baro', 'baro ki teer', 'ducat', 'ducats', 'void trader', 'primed mod', '奸商', '虚空商人', '杜卡德', '杜卡', 'Prime卡', 'p卡'] },
  { id: 'aya', terms: ['aya', 'regal aya', 'resurgence', 'prime resurgence', 'varzia', 'vaulted', 'unvaulted', '阿耶', '阿耶精华', '御品阿耶', '重生', '瓦奇娅', '入库', '出库'] },
  { id: 'focus', terms: ['focus', 'zenurik', 'madurai', 'naramon', 'vazarin', 'unairu', 'operator', 'drifter', 'lens', '专精', '学派', '泽努里', '马杜莱', '纳拉蒙', '瓦扎林', '乌奈鲁', '指挥官', '漂泊者', '晶体'] },
  { id: 'warframe_pref', terms: ['warframe', 'frame', 'main', 'mains', 'favorite', 'playstyle', '战甲', '主玩', '本命', '常用甲', '流派', '偏好'] },
  { id: 'weapon_type', terms: ['weapon', 'primary', 'secondary', 'melee', 'rifle', 'shotgun', 'bow', 'pistol', 'glaive', 'gunblade', '武器', '主武器', '副武器', '近战', '步枪', '霰弹', '弓', '手枪', '战刃'] },
  { id: 'arcane', terms: ['arcane', 'arcanes', 'energize', 'molt augmented', 'merciless', 'deadhead', 'avengers', 'cascade', '赋能', '充沛', '蜕化增效', '无情', '死首', '复仇者'] },
  { id: 'helminth', terms: ['helminth', 'subsume', 'roar', 'eclipse', 'nourish', 'gloom', 'xata', 'breach surge', 'thermal sunder', '大嘴', '移植', '战吼', '黯然失色', '滋养', '阴霾'] },
  { id: 'companion', terms: ['companion', 'sentinel', 'kavat', 'smeeta', 'panzer', 'vulpaphyla', 'nautilus', 'diriga', 'verglas', 'bond', '同伴', '守护', '猫', '狐帕菲拉', '鹦鹉螺', '联结卡'] },
  { id: 'play_mode', terms: ['solo', 'squad', 'public', 'team', 'premade', 'recruit', '单刷', '单人', '组队', '野队', '车队', '固定队'] },
  { id: 'speedrun', terms: ['speedrun', 'speed', 'fast', 'capture', 'exterminate', 'rush', '速刷', '跑图', '捕获', '歼灭', '效率'] },
  { id: 'nuke_aoe', terms: ['nuke', 'map clear', 'clear', 'aoe', 'room clear', '清图', '核弹', '地图炮', '炸图'] },
  { id: 'farming_loot', terms: ['farm', 'farming', 'drop', 'drops', 'resource', 'resources', 'loot', 'booster', 'orokin cell', 'argon', 'plastids', '刷', '刷取', '掉落', '材料', '资源', '双倍', '电池', '氩结晶'] },
  { id: 'credits', terms: ['credit', 'credits', 'index', 'profit taker', 'profit-taker', 'pt', 'secura lecta', '星币', '指数', '大蜘蛛', '利润收割者', '刷钱'] },
  { id: 'standing', terms: ['standing', 'syndicate', 'bounty', 'bounties', 'reputation', 'ostron', 'solaris', 'entrati', 'holdfasts', 'cavia', 'hex', '声望', '集团', '赏金', '平原声望'] },
  { id: 'daily_weekly', terms: ['daily', 'weekly', 'sortie', 'nightwave', 'kahl', 'calendar', 'routine', 'todo', 'reminder', '日常', '周常', '突击', '电波', '待办', '提醒'] },
  { id: 'prime_set', terms: ['prime', 'prime set', 'set', 'sets', 'full set', '套装', '整套', '全套', '散件'] },
  { id: 'clan_dojo', terms: ['clan', 'dojo', 'research', 'dry dock', 'trading post', '氏族', '道场', '研究', '交易台'] },
  { id: 'railjack', terms: ['railjack', 'proxima', 'void storm', 'intrinsics', 'plex', '九重天', '航道星舰', '虚空风暴', '内源之力'] },
  { id: 'zariman', terms: ['zariman', 'void cascade', 'void flood', 'armageddon', 'thrax', 'plume', '扎里曼', '覆涌', '虚空覆涌', '虚空洪流', '羽毛'] },
  { id: 'sanctum', terms: ['sanctum', 'anatomica', 'albrecht', 'entrati', 'vocas', '圣所', '解剖圣所', '阿尔布雷希特'] },
  { id: 'defense_survival', terms: ['defense', 'survival', 'interception', 'disruption', 'excavation', 'conjunction', '防御', '生存', '拦截', '中断', '挖掘', '联结生存'] },
  { id: 'reply_style', terms: ['concise', 'brief', 'short', 'detailed', 'table', 'bullet', 'numbers', '简洁', '简短', '详细', '表格', '列数字', '直接', '少废话'] },
  { id: 'platform', terms: ['pc', 'playstation', 'ps5', 'ps4', 'xbox', 'switch', 'ios', 'mobile', 'crossplay', 'cross save', '平台', '跨平台'] },
  { id: 'price_floor', terms: ['floor', 'minimum', 'threshold', 'under', 'below', 'trash', 'junk', '最低价', '底价', '低于', '不卖', '换杜卡', '垃圾'] },
  { id: 'saryn', terms: ['saryn', 'spores', '毒妈', '孢子'] },
  { id: 'gauss', terms: ['gauss', 'mach rush', 'redline', 'thermal', '高斯', '跑男', '红线'] },
  { id: 'mesa', terms: ['mesa', 'peacemaker', 'regulators', '女枪', '枪妹', '和平使者'] },
  { id: 'volt', terms: ['volt', 'discharge', 'electric shield', '电男', '伏特'] },
  { id: 'wisp', terms: ['wisp', 'motes', 'reservoirs', '花甲', '鬼火'] },
  { id: 'wukong', terms: ['wukong', 'celestial twin', 'cloud walker', '猴子', '猴甲', '齐天大圣'] },
  { id: 'khora', terms: ['khora', 'whipclaw', 'strangledome', '猫甲', '鞭甲'] },
  { id: 'titania', terms: ['titania', 'razorwing', 'dex pixia', '蝶妹', '蝴蝶'] },
  { id: 'nekros', terms: ['nekros', 'desecrate', '摸尸', '亡灵', '死灵'] },
  { id: 'nova', terms: ['nova', 'speedva', 'slowva', 'molecular prime', '加速娃', '减速娃', '诺娃'] },
  { id: 'rhino', terms: ['rhino', 'iron skin', '牛甲', '犀牛'] },
  { id: 'revenant', terms: ['revenant', 'mesmer skin', '夜灵甲', '魂甲'] },
  { id: 'mirage', terms: ['mirage', 'hall of mirrors', 'legerdemain', '小丑', '丑甲'] },
  { id: 'octavia', terms: ['octavia', 'mallet', 'mandachord', '音妈', 'dj甲'] },
  { id: 'dante', terms: ['dante', 'noctua', 'tragedy', '但丁'] },
  { id: 'protea', terms: ['protea', 'blaze artillery', 'dispensary', '茶妹', '炮台甲'] },
  { id: 'hydroid', terms: ['hydroid', 'plunder', 'tentacle', '水男', '海盗'] },
  { id: 'harrow', terms: ['harrow', 'covenant', 'thurible', '主教', '神父'] },
  { id: 'torid', terms: ['torid', '托里德'] },
  { id: 'glaive', terms: ['glaive', 'glaive prime', '战刃'] },
  { id: 'laetum', terms: ['laetum', 'felarx', 'phenmor', '风鸣', '菲拉克斯', '凤鸣'] },
  { id: 'burston', terms: ['burston', 'strun', 'latron', 'boar', 'dual toxocyst', '布斯顿', '斯特朗', '拉特昂', '野猪', '双子毒囊'] },
  { id: 'magistar', terms: ['magistar', 'ceramic dagger', 'praedos', 'okina', '执法者', '陶瓷匕首', '双镰'] },
  { id: 'life_study_exam', terms: ['study', 'studying', 'exam', 'exams', 'final', 'finals', 'midterm', 'grade', 'grades', 'fail', 'failed', 'flunk', 'homework', 'thesis', 'paper', 'academic', 'school', 'college', 'university', 'course', 'class', 'gpa', '学业', '学习', '考试', '期末', '期末考', '期中', '挂科', '及格', '不及格', '成绩', '分数', '绩点', '论文', '作业', '毕设', '考研', '复习', '学校', '大学', '上课', '课程'] },
  { id: 'life_work_overtime', terms: ['work', 'working', 'job', 'office', 'overtime', 'deadline', 'boss', 'meeting', 'shift', 'commute', 'career', 'workload', 'burnout', '上班', '工作', '加班', '赶工', '死线', '老板', '领导', '开会', '通勤', '打工', '职场', '社畜', '项目', '出差', '下班'] },
  { id: 'life_sleep_rest', terms: ['sleep', 'sleeping', 'insomnia', 'stay up', 'all-nighter', 'late night', 'nap', 'rest', 'tired', 'exhausted', 'fatigue', 'sleepy', 'drowsy', 'bed', '睡觉', '睡眠', '失眠', '熬夜', '通宵', '晚睡', '休息', '困', '犯困', '好累', '疲惫', '累死', '精疲力尽', '补觉', '早睡'] },
  { id: 'life_mood_stress', terms: ['mood', 'sad', 'upset', 'depressed', 'down', 'anxious', 'anxiety', 'stress', 'stressed', 'pressure', 'frustrated', 'annoyed', 'happy', 'glad', 'excited', 'joy', 'cheer', 'comfort', '心情', '情绪', '难过', '伤心', '低落', '沮丧', '郁闷', '烦躁', '心烦', '焦虑', '压力', '压力大', '压力好大', '很差', '糟糕', '崩溃', '委屈', '开心', '高兴', '快乐', '兴奋', '安慰'] },
  { id: 'life_pets_family', terms: ['pet', 'pets', 'cat', 'cats', 'kitten', 'dog', 'dogs', 'puppy', 'family', 'parents', 'mom', 'dad', 'friend', 'friends', 'roommate', 'partner', '宠物', '猫', '猫咪', '小猫', '撸猫', '狗', '狗狗', '小狗', '遛狗', '家人', '父母', '爸妈', '妈妈', '爸爸', '朋友', '室友', '对象'] },
  { id: 'life_music_media', terms: ['music', 'song', 'songs', 'playlist', 'album', 'listen', 'listening', 'bgm', 'video', 'videos', 'movie', 'anime', 'stream', 'podcast', '音乐', '听歌', '歌曲', '歌单', '专辑', '旋律', '伴奏', '视频', '电影', '番剧', '动漫', '直播', '播客'] },
];

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function fnv1a32(text: string, seed = FNV_OFFSET_BASIS): number {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    hash ^= code & 0xff;
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
    if (code > 0xff) {
      hash ^= (code >>> 8) & 0xff;
      hash = Math.imul(hash, FNV_PRIME) >>> 0;
    }
  }
  return hash >>> 0;
}

function addSignedHashFeature(vec: Float64Array, feature: string, weight: number): void {
  const h1 = fnv1a32(feature, 0x811c9dc5);
  const h2 = fnv1a32(feature, 0x9e3779b1);
  const bucket1 = h1 % LOCAL_EMBED_DIM;
  const sign1 = (h2 & 1) === 0 ? 1 : -1;
  vec[bucket1] += sign1 * weight;

  const bucket2 = (h2 >>> 1) % LOCAL_EMBED_DIM;
  const sign2 = (h1 & 1) === 0 ? 1 : -1;
  vec[bucket2] += sign2 * weight * 0.5;
}

function stemAsciiToken(tok: string): string {
  if (tok.length <= 3) return tok;
  if (tok.endsWith('ies') && tok.length > 4) return `${tok.slice(0, -3)}y`;
  if (tok.endsWith('ing') && tok.length > 5) return tok.slice(0, -3);
  if (tok.endsWith('ed') && tok.length > 4) return tok.slice(0, -2);
  if (tok.endsWith('es') && tok.length > 4) return tok.slice(0, -2);
  if (tok.endsWith('s') && !tok.endsWith('ss') && tok.length > 3) return tok.slice(0, -1);
  return tok;
}

function isCjkChar(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff)
  );
}

function matchesClusterTerm(lower: string, term: string): boolean {
  const cleanTerm = term.toLowerCase();
  if (/^[a-z0-9\s-]+$/i.test(cleanTerm)) {
    const escaped = cleanTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(lower);
  }
  return lower.includes(cleanTerm);
}

export function l2Norm(vector: readonly number[]): number {
  let maxAbs = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const val = vector[i];
    if (Number.isFinite(val)) {
      const abs = Math.abs(val);
      if (abs > maxAbs) maxAbs = abs;
    }
  }
  if (maxAbs === 0) return 0;
  let scaledSumSq = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const val = vector[i];
    if (Number.isFinite(val)) {
      const s = val / maxAbs;
      scaledSumSq += s * s;
    }
  }
  return maxAbs * Math.sqrt(scaledSumSq);
}

export function normalizeVector(vector: readonly number[]): number[] {
  let maxAbs = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const val = vector[i];
    if (Number.isFinite(val)) {
      const abs = Math.abs(val);
      if (abs > maxAbs) maxAbs = abs;
    }
  }
  if (maxAbs === 0) {
    return vector.map(() => 0);
  }
  let scaledSumSq = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const val = vector[i];
    if (Number.isFinite(val)) {
      const s = val / maxAbs;
      scaledSumSq += s * s;
    }
  }
  const scaledNorm = Math.sqrt(scaledSumSq);
  const norm = maxAbs * scaledNorm;
  if (!Number.isFinite(scaledNorm) || scaledNorm <= 0 || norm <= 1e-12) {
    return vector.map(() => 0);
  }
  return vector.map(v => (Number.isFinite(v) ? Math.fround((v / maxAbs) / scaledNorm) : 0));
}

export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let maxA = 0;
  let maxB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    if (!Number.isFinite(va) || !Number.isFinite(vb)) continue;
    const absA = Math.abs(va);
    const absB = Math.abs(vb);
    if (absA > maxA) maxA = absA;
    if (absB > maxB) maxB = absB;
  }
  if (maxA === 0 || maxB === 0) return 0;
  let dot = 0;
  let scaledSqA = 0;
  let scaledSqB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i];
    const vb = b[i];
    if (!Number.isFinite(va) || !Number.isFinite(vb)) continue;
    const sa = va / maxA;
    const sb = vb / maxB;
    dot += sa * sb;
    scaledSqA += sa * sa;
    scaledSqB += sb * sb;
  }
  const scaledNormA = Math.sqrt(scaledSqA);
  const scaledNormB = Math.sqrt(scaledSqB);
  const normA = maxA * scaledNormA;
  const normB = maxB * scaledNormB;
  if (normA <= 1e-12 || normB <= 1e-12) return 0;
  const denom = scaledNormA * scaledNormB;
  if (!Number.isFinite(denom) || denom <= 0) return 0;
  const sim = dot / denom;
  if (!Number.isFinite(sim)) return 0;
  return Math.max(-1, Math.min(1, sim));
}

export function rrfFuse(
  lexicalRank: number | null | undefined,
  vectorRank: number | null | undefined,
  k = DEFAULT_RRF_K,
): number {
  const safeK = typeof k === 'number' && Number.isFinite(k) ? Math.max(1, k) : DEFAULT_RRF_K;
  let score = 0;
  if (typeof lexicalRank === 'number' && Number.isFinite(lexicalRank) && lexicalRank > 0) {
    score += 1 / (safeK + lexicalRank);
  }
  if (typeof vectorRank === 'number' && Number.isFinite(vectorRank) && vectorRank > 0) {
    score += 1 / (safeK + vectorRank);
  }
  return Number.isFinite(score) ? score : 0;
}

export function isValidEmbeddingVector(vector: unknown): vector is number[] {
  if (!Array.isArray(vector) || vector.length === 0 || vector.length > MAX_REMOTE_EMBED_DIM) {
    return false;
  }
  let hasNonZero = false;
  for (let i = 0; i < vector.length; i += 1) {
    const val = vector[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) return false;
    if (Math.abs(val) > 1e-12) hasNonZero = true;
  }
  return hasNonZero;
}

export function embedLocalText(text: string): number[] {
  const vec = new Float64Array(LOCAL_EMBED_DIM);
  const clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) return Array.from(vec);
  const lower = clean.toLowerCase();

  // 1. Bilingual Warframe concept-cluster projections (high weight so zero-overlap synonyms align strongly)
  for (const cluster of WARFRAME_CONCEPT_CLUSTERS) {
    let hits = 0;
    for (const term of cluster.terms) {
      if (matchesClusterTerm(lower, term)) {
        hits += 1;
      }
    }
    if (hits > 0) {
      const weight = 3.2 + Math.min(1.6, (hits - 1) * 0.45);
      addSignedHashFeature(vec, `concept:${cluster.id}:a`, weight);
      addSignedHashFeature(vec, `concept:${cluster.id}:b`, weight * 0.85);
      addSignedHashFeature(vec, `concept:${cluster.id}:c`, weight * 0.7);
    }
  }

  // 2. ASCII/Latin words, stems, and char trigrams
  const latinMatches = lower.match(/[a-z0-9][a-z0-9_-]*/g) ?? [];
  const seenLatin = new Set<string>();
  for (const rawTok of latinMatches) {
    if (rawTok.length < 2) continue;
    const stem = stemAsciiToken(rawTok);
    const weight = seenLatin.has(stem) ? 0.35 : 1.0;
    seenLatin.add(stem);
    addSignedHashFeature(vec, `w:${stem}`, weight);
    if (stem.length >= 4 && stem.length <= 16) {
      const padded = `^${stem}$`;
      for (let i = 0; i <= padded.length - 3; i += 1) {
        addSignedHashFeature(vec, `tri:${padded.slice(i, i + 3)}`, 0.25);
      }
    }
  }

  // 3. CJK unigrams and bigrams
  let cjkRun = '';
  const flushCjk = () => {
    if (!cjkRun) return;
    for (let i = 0; i < cjkRun.length; i += 1) {
      addSignedHashFeature(vec, `c1:${cjkRun[i]}`, 0.45);
      if (i + 1 < cjkRun.length) {
        addSignedHashFeature(vec, `c2:${cjkRun.slice(i, i + 2)}`, 1.05);
      }
    }
    cjkRun = '';
  };

  for (let i = 0; i < lower.length; i += 1) {
    if (isCjkChar(lower.charCodeAt(i))) {
      cjkRun += lower[i];
    } else {
      flushCjk();
    }
  }
  flushCjk();

  return normalizeVector(Array.from(vec));
}

function extractLexicalTerms(text: string): string[] {
  const lower = text.toLowerCase();
  const out = new Set<string>();
  const latin = lower.match(/[a-z0-9][a-z0-9_-]*/g) ?? [];
  for (const tok of latin) {
    if (tok.length >= 2) {
      out.add(tok);
      out.add(stemAsciiToken(tok));
    }
  }
  let cjkRun = '';
  const flush = () => {
    if (!cjkRun) return;
    if (cjkRun.length === 1) {
      out.add(cjkRun);
    } else {
      out.add(cjkRun);
      for (let i = 0; i + 1 < cjkRun.length; i += 1) {
        out.add(cjkRun.slice(i, i + 2));
      }
    }
    cjkRun = '';
  };
  for (let i = 0; i < lower.length; i += 1) {
    if (isCjkChar(lower.charCodeAt(i))) cjkRun += lower[i];
    else flush();
  }
  flush();
  return [...out].slice(0, 48);
}

function computeLexicalScore(haystack: string, query: string, terms: readonly string[]): number {
  const h = haystack.toLowerCase();
  const q = query.trim().toLowerCase();
  if (!q || !h) return 0;
  let score = 0;
  if (q.length >= 2 && h.includes(q)) {
    score += 3.0;
  }
  for (const term of terms) {
    if (term.length >= 2 && h.includes(term)) {
      score += term.length >= 4 ? 1.2 : 0.85;
    }
  }
  return score;
}

export function isMemoryExpired(
  entry: { validUntilMs?: number | null },
  nowMs = Date.now(),
): boolean {
  return (
    typeof entry.validUntilMs === 'number' &&
    Number.isFinite(entry.validUntilMs) &&
    entry.validUntilMs <= nowMs
  );
}

export type HybridRankableMemory = {
  id: string;
  category: string;
  content: string;
  importance: number;
  pinned: boolean;
  topicKey?: string;
  confidence?: number;
  seenCount?: number;
  recallCount?: number;
  validUntilMs?: number | null;
  updatedAtMs: number;
  lastUsedAtMs: number;
};

export type LocalHybridMemoryHit<T extends HybridRankableMemory = HybridRankableMemory> = {
  record: T;
  hybridScore: number;
  lexicalRank: number | null;
  vectorScore: number;
  matchSource: HybridMatchSource;
};

export function rankMemoriesHybridLocal<T extends HybridRankableMemory>(
  entries: readonly T[],
  query: string,
  options?: {
    limit?: number;
    includeExpired?: boolean;
    nowMs?: number;
    queryVector?: readonly number[];
    vectorsById?: ReadonlyMap<string, readonly number[]>;
  },
): LocalHybridMemoryHit<T>[] {
  const nowMs =
    typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const rawLimit =
    typeof options?.limit === 'number' && Number.isFinite(options.limit) ? options.limit : 12;
  const limit = Math.max(1, Math.min(200, Math.floor(rawLimit)));
  const includeExpired = Boolean(options?.includeExpired);
  const active = includeExpired
    ? [...entries]
    : entries.filter(entry => !isMemoryExpired(entry, nowMs));
  if (active.length === 0) return [];

  const cleanQuery = query.trim();
  const queryTerms = cleanQuery ? extractLexicalTerms(cleanQuery) : [];
  const customQueryVec =
    options?.queryVector && isValidEmbeddingVector(options.queryVector)
      ? normalizeVector(options.queryVector)
      : null;
  const localQueryVec = cleanQuery ? embedLocalText(cleanQuery) : null;
  const queryVec = cleanQuery ? (customQueryVec ?? localQueryVec) : null;

  const lexicalScored: { id: string; score: number }[] = [];
  const vectorScored: { id: string; score: number }[] = [];
  const vectorScoreById = new Map<string, number>();

  for (const entry of active) {
    const text = `${entry.category} ${entry.topicKey ?? ''} ${entry.content}`;
    if (cleanQuery) {
      const lex = computeLexicalScore(text, cleanQuery, queryTerms);
      if (lex > 0) {
        lexicalScored.push({ id: entry.id, score: lex });
      }
      if (queryVec) {
        const storedVec = options?.vectorsById?.get(entry.id);
        let sim = 0;
        if (storedVec && storedVec.length === queryVec.length) {
          sim = Math.max(0, cosineSimilarity(queryVec, storedVec));
        } else if (!customQueryVec && localQueryVec) {
          sim = Math.max(0, cosineSimilarity(localQueryVec, embedLocalText(text)));
        } else if (localQueryVec) {
          sim = Math.max(0, cosineSimilarity(localQueryVec, embedLocalText(text))) * 0.85;
        }
        vectorScoreById.set(entry.id, sim);
        if (sim >= 0.08) {
          vectorScored.push({ id: entry.id, score: sim });
        }
      }
    }
  }

  lexicalScored.sort((a, b) => b.score - a.score);
  vectorScored.sort((a, b) => b.score - a.score);

  const lexicalRankMap = new Map<string, number>();
  lexicalScored.forEach((item, idx) => lexicalRankMap.set(item.id, idx + 1));

  const vectorRankMap = new Map<string, number>();
  vectorScored.forEach((item, idx) => vectorRankMap.set(item.id, idx + 1));

  const hits: LocalHybridMemoryHit<T>[] = active.map(entry => {
    const lexicalRank = lexicalRankMap.get(entry.id) ?? null;
    const vectorRank = vectorRankMap.get(entry.id) ?? null;
    const vectorScore = vectorScoreById.get(entry.id) ?? 0;

    const rrf = cleanQuery ? rrfFuse(lexicalRank, vectorRank, DEFAULT_RRF_K) * 100 : 0;
    const semanticDirect = (Number.isFinite(vectorScore) ? vectorScore : 0) * 3.0;
    const pinnedBoost = entry.pinned ? 1.8 : 0;
    const coreBoost =
      entry.topicKey === 'core:persona' || entry.topicKey === 'core:operator_bond' ? 1.2 : 0;
    const safeImportance =
      typeof entry.importance === 'number' && Number.isFinite(entry.importance)
        ? entry.importance
        : 3;
    const safeConfidence =
      typeof entry.confidence === 'number' && Number.isFinite(entry.confidence)
        ? entry.confidence
        : 0.75;
    const safeSeenCount =
      typeof entry.seenCount === 'number' && Number.isFinite(entry.seenCount)
        ? entry.seenCount
        : 1;
    const safeRecallCount =
      typeof entry.recallCount === 'number' && Number.isFinite(entry.recallCount)
        ? entry.recallCount
        : 0;
    const safeUpdatedAtMs =
      typeof entry.updatedAtMs === 'number' && Number.isFinite(entry.updatedAtMs)
        ? entry.updatedAtMs
        : 0;
    const importanceBoost = Math.max(1, Math.min(5, safeImportance)) * 0.22;
    const confidenceBoost = Math.max(0, Math.min(1, safeConfidence)) * 0.35;
    const seenBoost = Math.min(5, Math.max(0, safeSeenCount - 1)) * 0.08;
    const recallBoost = Math.min(6, Math.max(0, safeRecallCount)) * 0.05;
    const ageDays = Math.max(0, (nowMs - safeUpdatedAtMs) / 86_400_000);
    const recencyBoost = Math.max(0, 0.4 - ageDays * 0.012);

    const rawScore =
      rrf +
      semanticDirect +
      pinnedBoost +
      coreBoost +
      importanceBoost +
      confidenceBoost +
      seenBoost +
      recallBoost +
      recencyBoost;
    const hybridScore = Number.isFinite(rawScore) ? Math.round(rawScore * 10000) / 10000 : 0;

    let matchSource: HybridMatchSource = 'fallback';
    if (lexicalRank !== null && vectorRank !== null) matchSource = 'hybrid';
    else if (vectorRank !== null) matchSource = 'vector';
    else if (lexicalRank !== null) matchSource = 'lexical';

    return {
      record: entry,
      hybridScore,
      lexicalRank,
      vectorScore: Number.isFinite(vectorScore) ? Math.round(vectorScore * 10000) / 10000 : 0,
      matchSource,
    };
  });

  hits.sort((a, b) => {
    if (b.hybridScore !== a.hybridScore) return b.hybridScore - a.hybridScore;
    if (a.record.pinned !== b.record.pinned) return a.record.pinned ? -1 : 1;
    const aUpdated = Number.isFinite(a.record.updatedAtMs) ? a.record.updatedAtMs : 0;
    const bUpdated = Number.isFinite(b.record.updatedAtMs) ? b.record.updatedAtMs : 0;
    return bUpdated - aUpdated;
  });

  return hits.slice(0, limit);
}

export type HybridRankableSession = {
  id: string;
  title: string;
  updatedAtMs: number;
  messages: readonly { role: string; content: string }[];
};

export type LocalHybridSessionHit = {
  sessionId: string;
  title: string;
  updatedAtMs: number;
  messageCount: number;
  snippet: string;
  hybridScore: number;
  vectorScore: number;
  matchSource: HybridMatchSource;
};

export function extractRelevantSessionSnippet(
  messages: readonly { role: string; content: string }[],
  query: string,
  maxChars = 240,
): string {
  if (!Array.isArray(messages) || messages.length === 0) return '';
  const terms = extractLexicalTerms(query);
  const queryVec = query.trim() ? embedLocalText(query) : null;

  let bestMsg = messages[messages.length - 1];
  let bestScore = -1;

  for (const msg of messages) {
    const content = typeof msg.content === 'string' ? msg.content.trim() : '';
    if (!content) continue;
    const lex = computeLexicalScore(content, query, terms);
    const vec = queryVec ? cosineSimilarity(queryVec, embedLocalText(content.slice(0, 600))) : 0;
    const score = lex * 2 + vec * 3;
    if (score > bestScore) {
      bestScore = score;
      bestMsg = msg;
    }
  }

  const raw = (bestMsg?.content ?? '').replace(/\s+/g, ' ').trim();
  if (raw.length <= maxChars) return raw;

  const lower = raw.toLowerCase();
  let matchIdx = -1;
  for (const term of terms) {
    if (term.length < 2) continue;
    const idx = lower.indexOf(term);
    if (idx >= 0 && (matchIdx < 0 || idx < matchIdx)) {
      matchIdx = idx;
    }
  }
  if (matchIdx < 0) return `${raw.slice(0, maxChars - 1).trimEnd()}…`;
  const start = Math.max(0, matchIdx - Math.floor(maxChars * 0.3));
  const slice = raw.slice(start, start + maxChars - 2).trim();
  return `${start > 0 ? '…' : ''}${slice}${start + maxChars - 2 < raw.length ? '…' : ''}`;
}

export function rankSessionsHybridLocal(
  sessions: readonly HybridRankableSession[],
  query: string,
  options?: {
    limit?: number;
    queryVector?: readonly number[];
    vectorsById?: ReadonlyMap<string, readonly number[]>;
  },
): LocalHybridSessionHit[] {
  const rawLimit =
    typeof options?.limit === 'number' && Number.isFinite(options.limit) ? options.limit : 6;
  const limit = Math.max(1, Math.min(50, Math.floor(rawLimit)));
  const cleanQuery = query.trim();
  if (!cleanQuery || sessions.length === 0) return [];

  const terms = extractLexicalTerms(cleanQuery);
  const localQueryVec = embedLocalText(cleanQuery);
  const customQueryVec =
    options?.queryVector &&
    options?.vectorsById &&
    options.vectorsById.size > 0 &&
    isValidEmbeddingVector(options.queryVector)
      ? normalizeVector(options.queryVector)
      : null;

  const lexicalScored: { id: string; score: number }[] = [];
  const vectorScored: { id: string; score: number }[] = [];
  const vecMap = new Map<string, number>();

  for (const sess of sessions) {
    const body = `${sess.title}\n${sess.messages
      .map(m => m.content)
      .join('\n')
      .slice(0, 4000)}`;
    const lex = computeLexicalScore(body, cleanQuery, terms);
    if (lex > 0) lexicalScored.push({ id: sess.id, score: lex });
    const storedVec = customQueryVec ? options?.vectorsById?.get(sess.id) : undefined;
    const sim =
      customQueryVec && storedVec && storedVec.length === customQueryVec.length
        ? Math.max(0, cosineSimilarity(customQueryVec, storedVec))
        : Math.max(0, cosineSimilarity(localQueryVec, embedLocalText(body)));
    vecMap.set(sess.id, sim);
    if (sim >= 0.12) vectorScored.push({ id: sess.id, score: sim });
  }

  lexicalScored.sort((a, b) => b.score - a.score);
  vectorScored.sort((a, b) => b.score - a.score);

  const lexRank = new Map<string, number>();
  lexicalScored.forEach((x, idx) => lexRank.set(x.id, idx + 1));
  const vecRank = new Map<string, number>();
  vectorScored.forEach((x, idx) => vecRank.set(x.id, idx + 1));

  const hits: LocalHybridSessionHit[] = [];
  for (const sess of sessions) {
    const lr = lexRank.get(sess.id) ?? null;
    const vr = vecRank.get(sess.id) ?? null;
    const vectorScore = vecMap.get(sess.id) ?? 0;
    if (lr === null && vr === null) continue;

    const rrf = rrfFuse(lr, vr, DEFAULT_RRF_K) * 100;
    const hybridScore = Math.round((rrf + vectorScore * 3.0) * 10000) / 10000;
    const matchSource: HybridMatchSource =
      lr !== null && vr !== null ? 'hybrid' : vr !== null ? 'vector' : 'lexical';

    hits.push({
      sessionId: sess.id,
      title: sess.title,
      updatedAtMs: sess.updatedAtMs,
      messageCount: sess.messages.length,
      snippet: extractRelevantSessionSnippet(sess.messages, cleanQuery, 240),
      hybridScore,
      vectorScore: Math.round(vectorScore * 10000) / 10000,
      matchSource,
    });
  }

  hits.sort((a, b) => {
    if (b.hybridScore !== a.hybridScore) return b.hybridScore - a.hybridScore;
    const aUpdated = Number.isFinite(a.updatedAtMs) ? a.updatedAtMs : 0;
    const bUpdated = Number.isFinite(b.updatedAtMs) ? b.updatedAtMs : 0;
    return bUpdated - aUpdated;
  });
  return hits.slice(0, limit);
}

export type HybridRankableEpisode = {
  id: string;
  kind: string;
  title: string;
  summary: string;
  entities: readonly string[];
  importance: number;
  occurredAtMs: number;
};

export type LocalHybridEpisodeHit<T extends HybridRankableEpisode = HybridRankableEpisode> = {
  episode: T;
  hybridScore: number;
  vectorScore: number;
  matchSource: HybridMatchSource;
};

export function rankEpisodesHybridLocal<T extends HybridRankableEpisode>(
  episodes: readonly T[],
  query: string,
  options?: { limit?: number; nowMs?: number },
): LocalHybridEpisodeHit<T>[] {
  const rawLimit =
    typeof options?.limit === 'number' && Number.isFinite(options.limit) ? options.limit : 6;
  const limit = Math.max(1, Math.min(50, Math.floor(rawLimit)));
  const nowMs =
    typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
      ? options.nowMs
      : Date.now();
  const cleanQuery = query.trim();
  if (episodes.length === 0) return [];

  const terms = cleanQuery ? extractLexicalTerms(cleanQuery) : [];
  const queryVec = cleanQuery ? embedLocalText(cleanQuery) : null;

  const lexicalScored: { id: string; score: number }[] = [];
  const vectorScored: { id: string; score: number }[] = [];
  const vecMap = new Map<string, number>();

  for (const ep of episodes) {
    const text = `${ep.kind} ${ep.title} ${ep.summary} ${ep.entities.join(' ')}`;
    if (cleanQuery) {
      const lex = computeLexicalScore(text, cleanQuery, terms);
      if (lex > 0) lexicalScored.push({ id: ep.id, score: lex });
      if (queryVec) {
        const sim = Math.max(0, cosineSimilarity(queryVec, embedLocalText(text)));
        vecMap.set(ep.id, sim);
        if (sim >= 0.1) vectorScored.push({ id: ep.id, score: sim });
      }
    }
  }

  lexicalScored.sort((a, b) => b.score - a.score);
  vectorScored.sort((a, b) => b.score - a.score);

  const lexRank = new Map<string, number>();
  lexicalScored.forEach((x, idx) => lexRank.set(x.id, idx + 1));
  const vecRank = new Map<string, number>();
  vectorScored.forEach((x, idx) => vecRank.set(x.id, idx + 1));

  const hits: LocalHybridEpisodeHit<T>[] = episodes.map(ep => {
    const lr = lexRank.get(ep.id) ?? null;
    const vr = vecRank.get(ep.id) ?? null;
    const vectorScore = vecMap.get(ep.id) ?? 0;
    const rrf = cleanQuery ? rrfFuse(lr, vr, DEFAULT_RRF_K) * 100 : 0;
    const safeOccurredAtMs =
      typeof ep.occurredAtMs === 'number' && Number.isFinite(ep.occurredAtMs)
        ? ep.occurredAtMs
        : 0;
    const safeImportance =
      typeof ep.importance === 'number' && Number.isFinite(ep.importance) ? ep.importance : 3;
    const ageDays = Math.max(0, (nowMs - safeOccurredAtMs) / 86_400_000);
    const recencyBoost = Math.max(0, 0.5 - ageDays * 0.03);
    const importanceBoost = Math.max(1, Math.min(5, safeImportance)) * 0.15;
    const rawScore = rrf + vectorScore * 3.0 + recencyBoost + importanceBoost;
    const hybridScore = Number.isFinite(rawScore) ? Math.round(rawScore * 10000) / 10000 : 0;
    const matchSource: HybridMatchSource =
      lr !== null && vr !== null
        ? 'hybrid'
        : vr !== null
          ? 'vector'
          : lr !== null
            ? 'lexical'
            : 'fallback';
    return {
      episode: ep,
      hybridScore,
      vectorScore: Math.round(vectorScore * 10000) / 10000,
      matchSource,
    };
  });

  hits.sort((a, b) => b.hybridScore - a.hybridScore || b.episode.occurredAtMs - a.episode.occurredAtMs);
  return hits.slice(0, limit);
}
