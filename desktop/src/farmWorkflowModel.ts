import {pendingCrafts,type PendingOutput} from './pendingCrafts.ts';
import {isInventoryAvailable,type DemandCatalog} from './resourceDemand.ts';
import {planResources,type ResourceRecipe} from './resourcePlan.ts';
import type {Relic} from './relicModel.ts';
import {mergeRelicAliases,relicOwned} from './relicAliases.ts';
import {translateStaticDropLocationZh} from './dropLocation.ts';
import type {PlannerMod} from './modPlannerModel.ts';
import {classifyModVariant,isObtainableMod} from './modVariantModel.ts';

export type WorkflowItemMeta = {
  id: string;
  name: string;
  zh?: string;
  category: string;
  prime?: boolean;
  maxRank?: number;
  masteryReq?: number;
  rarity?: string;
  mod?: { rarity?: string; wikiaThumbnail?: string };
};

export type WorkflowSnapshot = {
  complete?: boolean;
  missingOwnedGroups?: string[] | null;
  counts?: Record<string, number>;
  upgradeCountsByRank?: Readonly<Record<string, Readonly<Record<string, number>> | null>> | null;
  pendingRecipes?: Record<string, number> | null;
  favorites?: string[];
  ranks?: Record<string, number>;
  masteryRank?: number | null;
  credits?: number | null;
  masteryAccount?: { ranksComplete?: boolean } | null;
};

export type WorkflowDetailDrop = {
  location: string;
  chance: number;
  type?: string;
};

export type WorkflowItemDetail = {
  description?: string;
  drops?: readonly WorkflowDetailDrop[];
};

export type WorkflowStationKind = 'prep' | 'planet' | 'relic' | 'resurgence' | 'vaulted' | 'activity';

export type WorkflowRelicEra = 'Lith' | 'Meso' | 'Neo' | 'Axi' | 'Requiem' | 'Vanguard';

export type WorkflowLiveKind = 'fissure' | 'invasion' | 'bounty' | 'baro' | 'resurgence';

export type WorkflowLiveMeta = {
  nodeRaw?: string;
  progressPercent?: number | null;
  expiry?: string | null;
  steelPath?: boolean;
  tier?: string | null;
  faction?: string;
};

export type WorkflowBountyDeck = {
  syndicate: string;
  tierLabelZh?: string;
  tierLabelEn?: string;
  rotation?: string | null;
  rewards?: readonly { itemId?: string; chance?: number | null }[];
};

export type WorkflowBountyCatalogLike = {
  decks?: Readonly<Record<string, WorkflowBountyDeck>>;
};

export type WorkflowLiveFissure = {
  nodeId?: string;
  node: string;
  planet: string;
  missionType: string;
  tier: string;
  steelPath: boolean;
  voidStorm?: boolean;
  expiry: string;
};

export type WorkflowLiveInvasion = {
  node: string;
  planet: string;
  missionType: string;
  faction: string;
  progressPercent: number | null;
  rewardItemIds: readonly string[];
};

export type WorkflowLiveBountyReward = {
  syndicate: string;
  planetKey: string;
  tierLabelEn: string;
  tierLabelZh: string;
  rotation?: string | null;
  expiry?: string | null;
};

export type WorkflowLiveWorldInput = {
  resurgenceRelicPrices?: ReadonlyMap<string, number>;
  activeFissures?: readonly WorkflowLiveFissure[];
  activeInvasions?: readonly WorkflowLiveInvasion[];
  activeBountyRewards?: ReadonlyMap<string, readonly WorkflowLiveBountyReward[]>;
  baroManifestItemIds?: ReadonlySet<string>;
};

export type WorkflowSourceOption = {
  stationKey: string;
  stationKind: WorkflowStationKind;
  planetKey: string | null;
  stationNameEn: string;
  stationNameZh: string;
  nodeRaw: string;
  nodeRawZh?: string | null;
  rotation: string | null;
  chance: number | null;
  isPlanetPool: boolean;
  relicName: string | null;
  relicEra?: WorkflowRelicEra | null;
  relicOwnedCount: number | null;
  ayaPrice?: number | null;
  liveKind?: WorkflowLiveKind | null;
  liveMeta?: WorkflowLiveMeta | null;
};

export type WorkflowTargetFilter =
  | 'normal-frame'
  | 'prime-frame'
  | 'weapon'
  | 'companion'
  | 'mod'
  | 'resource';

export type WorkflowCatalogEntry = {
  id: string;
  name: string;
  zh?: string;
  category: string;
  prime: boolean;
  filterGroup: WorkflowTargetFilter;
  craftable: boolean;
  owned: boolean;
  mastered: boolean;
  pending: boolean;
  favorite: boolean;
  known: boolean;
  ownedCount: number | null;
  hasStarChartDrops: boolean;
};

export type WorkflowStopMission = {
  key: string;
  nodeRaw: string;
  nodeRawZh?: string | null;
  rotation: string | null;
  isPlanetPool: boolean;
  itemIds: string[];
  bestChance: number | null;
  relicName: string | null;
  relicEra?: WorkflowRelicEra | null;
  relicOwnedCount: number | null;
  ayaPrice?: number | null;
  liveKind?: WorkflowLiveKind | null;
  liveMeta?: WorkflowLiveMeta | null;
};

export type WorkflowStopNode = {
  id: string;
  stationKey: string;
  kind: WorkflowStationKind;
  planetKey: string | null;
  nameEn: string;
  nameZh: string;
  missions: WorkflowStopMission[];
  itemIds: string[];
  goalIds: string[];
  checkedCount: number;
  allChecked: boolean;
};

export type WorkflowNeedKind = 'blueprint' | 'resource' | 'mod' | 'component';

export type WorkflowNeedFilter = 'all' | 'hide-common' | 'blueprints';

export const COMMON_RESOURCE_IDS: ReadonlySet<string> = new Set([
  '/Lotus/Types/Items/MiscItems/AlloyPlate',
  '/Lotus/Types/Items/MiscItems/Ferrite',
  '/Lotus/Types/Items/MiscItems/Salvage',
  '/Lotus/Types/Items/MiscItems/Nanospores',
  '/Lotus/Types/Items/MiscItems/Rubedo',
  '/Lotus/Types/Items/MiscItems/Circuits',
]);

export type WorkflowNeedNode = {
  id: string;
  itemId: string;
  kind: WorkflowNeedKind;
  needed: number;
  owned: number;
  pending: number;
  missing: number;
  known: boolean;
  checked: boolean;
  assignedStationKey: string;
  assignedSource: WorkflowSourceOption;
  alternatives: WorkflowSourceOption[];
  isOverridden: boolean;
  usedByGoalIds: string[];
  demandByGoal: Record<string, number>;
};

export type WorkflowGoalNode = {
  id: string;
  itemId: string;
  category: string;
  prime: boolean;
  craftable: boolean;
  owned: number;
  pending: number;
  quantity: number;
  missingNeedIds: string[];
  hiddenMissingCount: number;
  totalParts: number;
  readyParts: number;
  done: boolean;
  waiting: boolean;
  known: boolean;
};

export type WorkflowEdge = {
  id: string;
  from: string;
  to: string;
  kind: 'stop-need' | 'need-goal';
  label: string;
  chance: number | null;
  quantity: number | null;
};

export type WorkflowNodeBox = {
  id: string;
  column: 0 | 1 | 2;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type WorkflowResult = {
  inventoryKnown: boolean;
  creditsNeeded: number;
  creditsOwned: number | null;
  creditsMissing: number;
  stops: WorkflowStopNode[];
  needs: WorkflowNeedNode[];
  goals: WorkflowGoalNode[];
  edges: WorkflowEdge[];
  layout: {
    width: number;
    height: number;
    boxes: Record<string, WorkflowNodeBox>;
  };
};

type PlanetDef = {
  key: string;
  en: string;
  zh: string;
  aliases: readonly string[];
};

export const PLANET_DEFS: readonly PlanetDef[] = [
  { key: 'Earth', en: 'Earth', zh: '地球', aliases: ['earth', '地球', 'plains of eidolon', '夜灵平野', 'cetus', '希图斯'] },
  { key: 'Venus', en: 'Venus', zh: '金星', aliases: ['venus', '金星', 'orb vallis', '奥布山谷', 'fortuna', '福尔图娜'] },
  { key: 'Mercury', en: 'Mercury', zh: '水星', aliases: ['mercury', '水星'] },
  { key: 'Mars', en: 'Mars', zh: '火星', aliases: ['mars', '火星'] },
  { key: 'Phobos', en: 'Phobos', zh: '火卫一', aliases: ['phobos', '火卫一'] },
  { key: 'Deimos', en: 'Deimos', zh: '火卫二', aliases: ['deimos', '火卫二', 'cambion drift', '魔胎之境', 'necralisk', '殁世幽都', 'derelict'] },
  { key: 'Ceres', en: 'Ceres', zh: '谷神星', aliases: ['ceres', '谷神星'] },
  { key: 'Jupiter', en: 'Jupiter', zh: '木星', aliases: ['jupiter', '木星'] },
  { key: 'Europa', en: 'Europa', zh: '木卫二', aliases: ['europa', '木卫二'] },
  { key: 'Saturn', en: 'Saturn', zh: '土星', aliases: ['saturn', '土星'] },
  { key: 'Uranus', en: 'Uranus', zh: '天王星', aliases: ['uranus', '天王星'] },
  { key: 'Neptune', en: 'Neptune', zh: '海王星', aliases: ['neptune', '海王星'] },
  { key: 'Pluto', en: 'Pluto', zh: '冥王星', aliases: ['pluto', '冥王星'] },
  { key: 'Sedna', en: 'Sedna', zh: '赛德娜', aliases: ['sedna', '赛德娜'] },
  { key: 'Eris', en: 'Eris', zh: '阋神星', aliases: ['eris', '阋神星'] },
  { key: 'Void', en: 'Void', zh: '虚空', aliases: ['void', '虚空'] },
  { key: 'Lua', en: 'Lua', zh: '月球', aliases: ['lua', '月球'] },
  { key: 'Kuva Fortress', en: 'Kuva Fortress', zh: '赤毒要塞', aliases: ['kuva fortress', '赤毒要塞'] },
  { key: 'Zariman', en: 'Zariman', zh: '扎里曼', aliases: ['zariman', '扎里曼'] },
  { key: 'Entrati Labs', en: 'Entrati Labs', zh: '英择谛实验室', aliases: ['entrati labs', '英择谛实验室', 'sanctum anatomica', '解剖圣所', 'albrecht'] },
  { key: 'Duviri', en: 'Duviri', zh: '双衍王境', aliases: ['duviri', '双衍王境', '双衍历程', "kullervo's hold", 'kullervo', 'archarbor', 'orowyrm', '库勒沃', '阿克港'] },
  { key: 'Hollvania', en: 'Hollvania', zh: '霍瓦尼亚', aliases: ['hollvania', 'höllvania', '霍瓦尼亚', '1999', 'wf1999'] },
  { key: 'Tau', en: 'Tau', zh: 'Tau 星系', aliases: ['tau', 'fornax', 'perita', '熔城', '佩里塔'] },
  { key: 'Veil', en: 'Railjack · Proxima', zh: '九重天 · 比邻星', aliases: ['veil', 'veil proxima', 'proxima', '面纱比邻星', '比邻星', 'railjack', '九重天'] },
];

const PLANET_BY_KEY = new Map(PLANET_DEFS.map(p => [p.key, p]));

const WEAPON_CATEGORIES = new Set(['primary', 'secondary', 'melee', 'archgun', 'archmelee', 'sentinelweapon', 'amp']);
const COMPANION_CATEGORIES = new Set(['archwing', 'sentinel', 'pet']);

const CONCLAVE_PATTERN = /\(conclave\)|lunaro|cephalon capture|annihilation|team annihilation/i;
const CACHE_PATTERN = /\bcaches?\b/i;

export function classifyFilterGroup(item: Pick<WorkflowItemMeta, 'id' | 'category' | 'prime'>): WorkflowTargetFilter {
  const cat = item.category.toLowerCase();
  if (item.id.includes('/EntratiMech/')) return 'companion';
  if (cat === 'warframe') return item.prime ? 'prime-frame' : 'normal-frame';
  if (WEAPON_CATEGORIES.has(cat)) return 'weapon';
  if (COMPANION_CATEGORIES.has(cat)) return 'companion';
  if (cat === 'mod' || cat === 'arcane') return 'mod';
  return 'resource';
}

export function extractPlanetsFromText(text: string): string[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  const matched: string[] = [];
  for (const def of PLANET_DEFS) {
    if (def.aliases.some(alias => {
      if (/^[a-z0-9 ]+$/.test(alias)) {
        const idx = lower.indexOf(alias);
        if (idx < 0) return false;
        const before = idx > 0 ? lower[idx - 1] : ' ';
        const after = idx + alias.length < lower.length ? lower[idx + alias.length] : ' ';
        return !/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after);
      }
      return text.includes(alias);
    })) {
      matched.push(def.key);
    }
  }
  return matched;
}

export function parseLocationPlanets(descZh?: string | null, descEn?: string | null): string[] {
  const planets = new Set<string>();
  if (descZh) {
    const match = descZh.match(/获取地点[:：]\s*([^\r\n]+)/);
    if (match) {
      for (const p of extractPlanetsFromText(match[1])) planets.add(p);
    }
  }
  if (planets.size === 0 && descEn) {
    const match = descEn.match(/Location:\s*([^\r\n]+)/i);
    if (match) {
      for (const p of extractPlanetsFromText(match[1])) planets.add(p);
    }
  }
  return [...planets];
}

// All 48 Warframe Railjack Proxima CrewBattleNode mission names (official drop tables omit "Proxima" for Earth/Venus/Saturn/Neptune/Pluto)
export const RAILJACK_NODE_NAMES: ReadonlySet<string> = new Set([
  'arc silver',
  'arva vector',
  'beacon shield ring',
  'bendar cluster',
  'bifrost echo',
  'brom cluster',
  'calabash',
  'enkidu ice drifts',
  'erato',
  'falling glory',
  "fenton's field",
  'flexa',
  'free flight',
  "ganalen's grave",
  'gian point',
  'h-2 cloud',
  'iota temple',
  "kasio's rest",
  'khufu envoy',
  "korm's belt",
  'kuva lich confrontation',
  'lu-yan',
  'luckless expanse',
  'lupal pass',
  "mammon's prospect",
  'mordo cluster',
  'nodo gap',
  'nsu grid',
  'nu-gua mines',
  'numina',
  'obol crossing',
  'ogal cluster',
  'orvin-haarc',
  'peregrine axis',
  'profit margin',
  'r-9 cloud',
  'ruse war field',
  'rya',
  'sambir cloud',
  "scoria's angel",
  'seven sirens',
  'sister of parvos confrontation',
  'sover strait',
  'sovereign grasp',
  'technocyte coda concert',
  'the kuva wytch',
  'vand cluster',
  'vesper strait',
]);

const RAILJACK_LOCATION_RE = /\bproxima\b|比邻星|九重天|\brailjack\b|\bvoid storm\b|\((skirmish|volatile|orphix)\)/i;

export function isRailjackLocation(rawLocation: string): boolean {
  const loc = rawLocation.trim();
  if (!loc) return false;
  if (RAILJACK_LOCATION_RE.test(loc)) return true;
  const slashIdx = loc.indexOf('/');
  const afterSlash = slashIdx >= 0 ? loc.slice(slashIdx + 1) : loc;
  const nodeBase = afterSlash
    .replace(/,\s*Rotation\s+[A-Z0-9]+\s*$/i, '')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .trim()
    .toLowerCase();
  return nodeBase.length > 0 && RAILJACK_NODE_NAMES.has(nodeBase);
}

const STANDALONE_STAR_CHART_NODES: Readonly<Record<string, { planetKey: string; nodeRaw: string }>> = {
  'jordas golem assassinate': { planetKey: 'Eris', nodeRaw: 'Eris/Jordas Golem Assassinate' },
  'jordas golem': { planetKey: 'Eris', nodeRaw: 'Eris/Jordas Golem Assassinate' },
  'j3 jordas golem': { planetKey: 'Eris', nodeRaw: 'Eris/Jordas Golem Assassinate' },
  'mutalist alad v assassinate': { planetKey: 'Eris', nodeRaw: 'Eris/Mutalist Alad V Assassinate' },
  'mutalist alad v': { planetKey: 'Eris', nodeRaw: 'Eris/Mutalist Alad V Assassinate' },
  'exploiter orb': { planetKey: 'Venus', nodeRaw: 'Venus/Orb Vallis (Exploiter Orb)' },
  'vay hek frequency triangulator': { planetKey: 'Earth', nodeRaw: 'Earth/Oro (Assassination)' },
  'orokin derelict assassinate': { planetKey: 'Deimos', nodeRaw: 'Deimos/Magnacidium (Assassination)' },
};

function parseDropPlanetAndNode(rawLocation: string): {
  planetKey: string | null;
  nodeRaw: string;
  rotation: string | null;
} {
  let loc = rawLocation.trim().replace(/\s+/g, ' ');
  let rotation: string | null = null;
  const rotMatch = loc.match(/,\s*Rotation\s+([A-Z0-9]+)\s*$/i);
  if (rotMatch) {
    rotation = rotMatch[1].toUpperCase();
    loc = loc.slice(0, rotMatch.index).trim();
  }

  // Railjack Proxima missions must always route to the Railjack external realm ('Veil'),
  // never onto Origin System planets (Earth/Venus/Saturn/Neptune/Pluto).
  if (isRailjackLocation(loc)) {
    return { planetKey: 'Veil', nodeRaw: loc, rotation };
  }

  const standaloneNode = STANDALONE_STAR_CHART_NODES[loc.toLowerCase()];
  if (standaloneNode) {
    return { planetKey: standaloneNode.planetKey, nodeRaw: standaloneNode.nodeRaw, rotation };
  }

  const slashIdx = loc.indexOf('/');
  if (slashIdx > 0) {
    const prefix = loc.slice(0, slashIdx).trim();
    const direct = PLANET_DEFS.find(
      p => p.en.toLowerCase() === prefix.toLowerCase() || p.key.toLowerCase() === prefix.toLowerCase(),
    );
    if (direct) {
      return { planetKey: direct.key, nodeRaw: loc, rotation };
    }
    const prefixMatches = extractPlanetsFromText(prefix);
    if (prefixMatches.length > 0) {
      return { planetKey: prefixMatches[0], nodeRaw: loc, rotation };
    }
  }

  const planetPrefix = loc.replace(/^Planet:\s*/i, '').trim();
  const exact = PLANET_DEFS.find(
    p => p.en.toLowerCase() === planetPrefix.toLowerCase() || p.key.toLowerCase() === planetPrefix.toLowerCase(),
  );
  if (exact) {
    return { planetKey: exact.key, nodeRaw: exact.en, rotation };
  }

  const textMatches = extractPlanetsFromText(loc);
  if (textMatches.length === 1) {
    return { planetKey: textMatches[0], nodeRaw: loc, rotation };
  }

  return { planetKey: null, nodeRaw: loc, rotation };
}

function sanitizeChance(chance: number | null | undefined): number | null {
  if (typeof chance !== 'number' || !Number.isFinite(chance) || chance <= 0 || chance > 100) return null;
  return Math.round(chance * 100) / 100;
}

export type WorkflowSourceIndex = {
  optionsByItemId: Map<string, WorkflowSourceOption[]>;
  blueprintParentMap: Map<string, string[]>;
};

const BOUNTY_SYNDICATE_HUB: Record<string, { planetKey: string; en: string; zh: string }> = {
  CetusSyndicate: { planetKey: 'Earth', en: 'Earth/Cetus Bounty', zh: '地球 / 希图斯赏金' },
  SolarisSyndicate: { planetKey: 'Venus', en: 'Venus/Orb Vallis Bounty', zh: '金星 / 福尔图娜赏金' },
  EntratiSyndicate: { planetKey: 'Deimos', en: 'Deimos/Cambion Drift Bounty', zh: '火卫二 / 魔胎之境赏金' },
  ZarimanSyndicate: { planetKey: 'Zariman', en: 'Zariman/Chrysalith Bounty', zh: '扎里曼 / 羽化之穹赏金' },
  EntratiLabSyndicate: { planetKey: 'Entrati Labs', en: 'Entrati Labs/Sanctum Bounty', zh: '英择谛实验室 / 解剖圣所赏金' },
  HexSyndicate: { planetKey: 'Hollvania', en: 'Höllvania/1999 Bounty', zh: '1999 / 霍瓦尼亚赏金' },
  TauFornaxCasino: { planetKey: 'FORNAX', en: 'Fornax/Lastbloom Lounge Bounty', zh: '熔城 / 终绽休息室赏金' },
  TauFornaxDocks: { planetKey: 'FORNAX', en: 'Fornax/Manifold 90-BF Bounty', zh: '熔城 / 万生巢 90-BF 赏金' },
  TauFornaxJunkyard: { planetKey: 'FORNAX', en: 'Fornax/Elder Rustgarden Bounty', zh: '熔城 / 长者锈园赏金' },
};

export function extractRelicEra(raw: string | null | undefined): WorkflowRelicEra | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower.startsWith('lith')) return 'Lith';
  if (lower.startsWith('meso')) return 'Meso';
  if (lower.startsWith('neo')) return 'Neo';
  if (lower.startsWith('axi')) return 'Axi';
  if (lower.startsWith('requiem')) return 'Requiem';
  if (lower.startsWith('vanguard')) return 'Vanguard';
  return null;
}

export function buildWorkflowSourceIndex(input: {
  resourceCatalog: DemandCatalog | null;
  itemDetails: Readonly<Record<string, WorkflowItemDetail>>;
  mods: readonly PlannerMod[];
  relics: readonly Relic[];
  snapshot: WorkflowSnapshot | null;
  bountyCatalog?: WorkflowBountyCatalogLike | null;
  liveWorld?: WorkflowLiveWorldInput | null;
  translateLocation?: (raw: string) => string;
}): WorkflowSourceIndex {
  const { resourceCatalog, itemDetails, mods, relics, snapshot, bountyCatalog, liveWorld, translateLocation } = input;
  const toZhLocation = (raw: string) => {
    const translated = translateLocation ? translateLocation(raw) : raw;
    return translated !== raw ? translated : translateStaticDropLocationZh(raw);
  };
  const recipes = resourceCatalog?.recipes ?? {};
  const blueprintIds = new Set(resourceCatalog?.blueprintIds ?? []);
  const resourceIds = new Set(resourceCatalog?.resourceIds ?? resourceCatalog?.ids ?? []);

  const blueprintParentMap = new Map<string, string[]>();
  for (const [parentId, recipe] of Object.entries(recipes)) {
    for (const part of recipe.parts ?? []) {
      if (blueprintIds.has(part.itemId) || part.itemId.endsWith('Blueprint')) {
        const list = blueprintParentMap.get(part.itemId) ?? [];
        if (!list.includes(parentId)) list.push(parentId);
        blueprintParentMap.set(part.itemId, list);
      }
    }
  }

  const rawDropsById = new Map<string, { location: string; chance: number | null; rotation?: string | null }[]>();
  const addRawDrop = (id: string, location: string, chance: number | null, rotation?: string | null) => {
    if (!location || !location.trim() || CONCLAVE_PATTERN.test(location)) return;
    const list = rawDropsById.get(id) ?? [];
    list.push({ location, chance: sanitizeChance(chance), rotation: rotation ?? null });
    rawDropsById.set(id, list);
  };

  for (const [id, drops] of Object.entries(resourceCatalog?.dropSources ?? {})) {
    for (const d of drops) addRawDrop(id, d.location, d.chance, d.rotation);
  }
  for (const [id, detail] of Object.entries(itemDetails)) {
    for (const d of detail.drops ?? []) addRawDrop(id, d.location, d.chance, null);
  }
  for (const mod of mods) {
    if (!isObtainableMod(mod)) continue;
    for (const src of mod.sources ?? []) addRawDrop(mod.id, src.location, src.chance, src.rotation);
  }

  // Index static Open-World & 1999 Bounty decks from bounty-catalog.json
  const bountyOptionsById = new Map<
    string,
    { planetKey: string; nodeRaw: string; nodeRawZh: string; rotation: string | null; chance: number | null }[]
  >();
  for (const deck of Object.values(bountyCatalog?.decks ?? {})) {
    const hub = BOUNTY_SYNDICATE_HUB[deck.syndicate];
    if (!hub) continue;
    const tierEn = deck.tierLabelEn ? `${hub.en} (${deck.tierLabelEn})` : hub.en;
    const tierZh = deck.tierLabelZh ? `${hub.zh} · ${deck.tierLabelZh}` : hub.zh;
    const rot = deck.rotation ? deck.rotation.trim().toUpperCase() : null;
    for (const rw of deck.rewards ?? []) {
      if (!rw.itemId) continue;
      const list = bountyOptionsById.get(rw.itemId) ?? [];
      list.push({
        planetKey: hub.planetKey,
        nodeRaw: tierEn,
        nodeRawZh: tierZh,
        rotation: rot,
        chance: sanitizeChance(rw.chance),
      });
      bountyOptionsById.set(rw.itemId, list);
    }
  }

  // Index live Invasions by reward itemId
  const liveInvasionsById = new Map<string, WorkflowLiveInvasion[]>();
  for (const inv of liveWorld?.activeInvasions ?? []) {
    for (const rwId of inv.rewardItemIds) {
      const list = liveInvasionsById.get(rwId) ?? [];
      list.push(inv);
      liveInvasionsById.set(rwId, list);
    }
  }

  const mergedRelics = mergeRelicAliases(relics);
  const relicsByReward = new Map<string, Relic[]>();
  for (const relic of mergedRelics) {
    for (const rw of relic.rewards) {
      const list = relicsByReward.get(rw.id) ?? [];
      list.push(relic);
      relicsByReward.set(rw.id, list);
    }
  }

  const allCandidateIds = new Set<string>([
    ...rawDropsById.keys(),
    ...bountyOptionsById.keys(),
    ...liveInvasionsById.keys(),
    ...(liveWorld?.activeBountyRewards?.keys() ?? []),
    ...(liveWorld?.baroManifestItemIds ?? []),
    ...blueprintParentMap.keys(),
    ...Object.keys(resourceCatalog?.descriptionsZh ?? {}),
    ...Object.keys(itemDetails),
    ...relicsByReward.keys(),
  ]);

  const optionsByItemId = new Map<string, WorkflowSourceOption[]>();

  for (const id of allCandidateIds) {
    const byStation = new Map<string, WorkflowSourceOption>();
    const upsertOption = (opt: WorkflowSourceOption) => {
      const prev = byStation.get(opt.stationKey);
      if (!prev) {
        byStation.set(opt.stationKey, opt);
        return;
      }
      // Prefer live world events (active invasion / active bounty / live fissure / Baro) over static entries
      const optLive = Boolean(opt.liveKind);
      const prevLive = Boolean(prev.liveKind);
      if (optLive !== prevLive) {
        if (optLive) byStation.set(opt.stationKey, opt);
        return;
      }
      // Prefer concrete mission drop over generic planet pool on the same planet
      if (prev.isPlanetPool && !opt.isPlanetPool) {
        byStation.set(opt.stationKey, opt);
        return;
      }
      if (!prev.isPlanetPool && opt.isPlanetPool) return;
      const optOwned = opt.relicOwnedCount ?? 0;
      const prevOwned = prev.relicOwnedCount ?? 0;
      if (optOwned !== prevOwned) {
        if (optOwned > prevOwned) byStation.set(opt.stationKey, opt);
        return;
      }
      const optChance = opt.chance ?? -1;
      const prevChance = prev.chance ?? -1;
      if (optChance !== prevChance) {
        if (optChance > prevChance) byStation.set(opt.stationKey, opt);
        return;
      }
      if (opt.nodeRaw.localeCompare(prev.nodeRaw) < 0) {
        byStation.set(opt.stationKey, opt);
      }
    };

    const relatedIds = [id, ...(blueprintParentMap.get(id) ?? [])];

    // 0a. Live Invasions (high-priority real-time planet nodes)
    for (const checkId of relatedIds) {
      for (const inv of liveInvasionsById.get(checkId) ?? []) {
        const parsedPlanet = parseDropPlanetAndNode(inv.planet).planetKey;
        const def = parsedPlanet ? PLANET_BY_KEY.get(parsedPlanet) : null;
        if (!def) continue;
        const nodeLabel = `${inv.planet}/${inv.node} (${inv.missionType})`;
        upsertOption({
          stationKey: `planet:${def.key}`,
          stationKind: 'planet',
          planetKey: def.key,
          stationNameEn: def.en,
          stationNameZh: def.zh,
          nodeRaw: nodeLabel,
          nodeRawZh: `${def.zh} / ${inv.node}`,
          rotation: null,
          chance: 100,
          isPlanetPool: false,
          relicName: null,
          relicOwnedCount: null,
          liveKind: 'invasion',
          liveMeta: {
            nodeRaw: nodeLabel,
            progressPercent: inv.progressPercent,
            faction: inv.faction,
          },
        });
      }
    }

    // 0b. Live Open-World Bounties (active rotation right now)
    for (const checkId of relatedIds) {
      for (const b of liveWorld?.activeBountyRewards?.get(checkId) ?? []) {
        const def = PLANET_BY_KEY.get(b.planetKey);
        if (!def) continue;
        const hub = BOUNTY_SYNDICATE_HUB[b.syndicate];
        upsertOption({
          stationKey: `planet:${def.key}`,
          stationKind: 'planet',
          planetKey: def.key,
          stationNameEn: def.en,
          stationNameZh: def.zh,
          nodeRaw: hub ? `${hub.en} (${b.tierLabelEn})` : `${def.en} (${b.tierLabelEn})`,
          nodeRawZh: hub ? `${hub.zh} · ${b.tierLabelZh}` : `${def.zh} · ${b.tierLabelZh}`,
          rotation: b.rotation ?? null,
          chance: null,
          isPlanetPool: false,
          relicName: null,
          relicOwnedCount: null,
          liveKind: 'bounty',
          liveMeta: { expiry: b.expiry ?? null },
        });
      }
    }

    // 0c. Live Baro Ki'Teer manifest
    if (relatedIds.some(cid => liveWorld?.baroManifestItemIds?.has(cid))) {
      upsertOption({
        stationKey: 'prep:baro',
        stationKind: 'prep',
        planetKey: null,
        stationNameEn: "Baro Ki'Teer",
        stationNameZh: '虚空商人',
        nodeRaw: "Baro Ki'Teer (In Stock)",
        nodeRawZh: '虚空商人 · 当期在售',
        rotation: null,
        chance: 100,
        isPlanetPool: false,
        relicName: null,
        relicOwnedCount: null,
        liveKind: 'baro',
      });
    }

    // 1. Planet resource pools from descriptions
    const planetPools = parseLocationPlanets(
      resourceCatalog?.descriptionsZh?.[id],
      itemDetails[id]?.description,
    );
    const hasPlanetPool = planetPools.length > 0;
    for (const planetKey of planetPools) {
      const def = PLANET_BY_KEY.get(planetKey);
      if (!def) continue;
      upsertOption({
        stationKey: `planet:${def.key}`,
        stationKind: 'planet',
        planetKey: def.key,
        stationNameEn: def.en,
        stationNameZh: def.zh,
        nodeRaw: def.en,
        rotation: null,
        chance: null,
        isPlanetPool: true,
        relicName: null,
        relicOwnedCount: null,
      });
    }

    // 2. Direct drops + bridged parent component drops for blueprints + static bounty decks
    const directDrops = rawDropsById.get(id) ?? [];
    const bridgedDrops: { location: string; chance: number | null; rotation?: string | null }[] = [...directDrops];
    if (bridgedDrops.length === 0) {
      for (const parentId of blueprintParentMap.get(id) ?? []) {
        for (const d of rawDropsById.get(parentId) ?? []) {
          bridgedDrops.push(d);
        }
      }
    }

    const isBasicResource = resourceIds.has(id);
    for (const drop of bridgedDrops) {
      if (/\brelic\b/i.test(drop.location)) continue;
      if (isBasicResource && hasPlanetPool) continue;
      if (CACHE_PATTERN.test(drop.location) && hasPlanetPool) continue;
      const parsed = parseDropPlanetAndNode(drop.location);
      const rotation = drop.rotation?.trim().toUpperCase() || parsed.rotation;
      if (parsed.planetKey) {
        const def = PLANET_BY_KEY.get(parsed.planetKey)!;
        upsertOption({
          stationKey: `planet:${def.key}`,
          stationKind: 'planet',
          planetKey: def.key,
          stationNameEn: def.en,
          stationNameZh: def.zh,
          nodeRaw: parsed.nodeRaw,
          rotation,
          chance: drop.chance,
          isPlanetPool: false,
          relicName: null,
          relicOwnedCount: null,
        });
      } else {
        if (/^in-game missions\s*\/\s*vendor offerings$/i.test(parsed.nodeRaw)) continue;
        const actKey = `activity:${parsed.nodeRaw.toLowerCase()}`;
        upsertOption({
          stationKey: actKey,
          stationKind: 'activity',
          planetKey: null,
          stationNameEn: parsed.nodeRaw,
          stationNameZh: toZhLocation(parsed.nodeRaw),
          nodeRaw: parsed.nodeRaw,
          rotation,
          chance: drop.chance,
          isPlanetPool: false,
          relicName: null,
          relicOwnedCount: null,
        });
      }
    }

    // 2b. Static Bounty Catalog fallback (covers 1999 Antivirus MODs, Zariman, Sanctum, Cetus/Fortuna/Deimos)
    if (!isBasicResource || !hasPlanetPool) {
      for (const checkId of relatedIds) {
        for (const bo of bountyOptionsById.get(checkId) ?? []) {
          const def = PLANET_BY_KEY.get(bo.planetKey);
          if (!def) continue;
          upsertOption({
            stationKey: `planet:${def.key}`,
            stationKind: 'planet',
            planetKey: def.key,
            stationNameEn: def.en,
            stationNameZh: def.zh,
            nodeRaw: bo.nodeRaw,
            nodeRawZh: bo.nodeRawZh,
            rotation: bo.rotation,
            chance: bo.chance,
            isPlanetPool: false,
            relicName: null,
            relicOwnedCount: null,
          });
        }
      }
    }

    // 3. Relics (Owned + Live Fissure -> Unvaulted Planets -> Prime Resurgence Aya -> Vaulted Prime)
    const rewardCheckIds = new Set<string>(relatedIds);
    const familySeen = new Map<
      string,
      {
        base: string;
        era: WorkflowRelicEra | null;
        owned: number;
        chance: number | null;
        vaulted: boolean | null;
        ayaPrice: number | null;
        drops: readonly { location: string; chance: number }[];
      }
    >();
    const countedRelics = new Set<string>();
    const resurgencePrices = liveWorld?.resurgenceRelicPrices;
    for (const checkId of rewardCheckIds) {
      for (const relic of relicsByReward.get(checkId) ?? []) {
        const alreadyCounted = countedRelics.has(relic.id);
        countedRelics.add(relic.id);
        const ownedVal = alreadyCounted
          ? 0
          : snapshot && snapshot.counts
            ? relicOwned({ counts: snapshot.counts, complete: Boolean(snapshot.complete) }, relic) ?? 0
            : 0;
        const rwChance = relic.rewards.find(r => r.id === checkId)?.chance ?? null;
        const ayaMatch =
          resurgencePrices?.get(relic.id) ??
          resurgencePrices?.get(relic.base.toLowerCase()) ??
          null;
        const era = extractRelicEra(relic.era || relic.base);
        const prev = familySeen.get(relic.base);
        if (!prev) {
          familySeen.set(relic.base, {
            base: relic.base,
            era,
            owned: ownedVal,
            chance: relic.refinement === 'Intact' ? sanitizeChance(rwChance) : null,
            vaulted: relic.vaulted,
            ayaPrice: ayaMatch,
            drops: relic.drops ?? [],
          });
        } else {
          prev.owned += ownedVal;
          if (relic.refinement === 'Intact' && rwChance != null) {
            prev.chance = sanitizeChance(rwChance);
          }
          if (ayaMatch !== null && (prev.ayaPrice === null || ayaMatch < prev.ayaPrice)) {
            prev.ayaPrice = ayaMatch;
          }
          if (prev.vaulted !== false && relic.vaulted === false) {
            prev.vaulted = false;
          }
          if (!prev.drops.length && relic.drops?.length) {
            prev.drops = relic.drops;
          }
        }
      }
    }

    const isBetterOwnedRelic = (
      a: { base: string; owned: number; chance: number | null },
      b: { base: string; owned: number; chance: number | null },
    ): boolean => {
      const ac = a.chance ?? -1;
      const bc = b.chance ?? -1;
      if (ac !== bc) return ac > bc;
      if (a.owned !== b.owned) return a.owned > b.owned;
      return a.base.localeCompare(b.base) < 0;
    };

    let bestOwnedRelic: { base: string; era: WorkflowRelicEra | null; owned: number; chance: number | null } | null = null;
    let bestResurgenceRelic: { base: string; era: WorkflowRelicEra | null; ayaPrice: number; chance: number | null } | null = null;
    let bestVaultedRelic: { base: string; era: WorkflowRelicEra | null; chance: number | null } | null = null;
    let hasUnvaultedDrop = false;

    for (const fam of familySeen.values()) {
      if (fam.owned > 0) {
        if (!bestOwnedRelic || isBetterOwnedRelic(fam, bestOwnedRelic)) {
          bestOwnedRelic = fam;
        }
      }
      if (fam.vaulted === false && fam.drops.length > 0) {
        for (const d of fam.drops) {
          if (CONCLAVE_PATTERN.test(d.location)) continue;
          const parsed = parseDropPlanetAndNode(d.location);
          if (parsed.planetKey) {
            hasUnvaultedDrop = true;
            const def = PLANET_BY_KEY.get(parsed.planetKey)!;
            upsertOption({
              stationKey: `planet:${def.key}`,
              stationKind: 'planet',
              planetKey: def.key,
              stationNameEn: def.en,
              stationNameZh: def.zh,
              nodeRaw: parsed.nodeRaw,
              rotation: parsed.rotation,
              chance: sanitizeChance(d.chance),
              isPlanetPool: false,
              relicName: `${fam.base} Relic`,
              relicEra: fam.era,
              relicOwnedCount: fam.owned,
            });
          }
        }
      } else if (fam.ayaPrice !== null) {
        if (
          !bestResurgenceRelic ||
          (fam.chance ?? -1) > (bestResurgenceRelic.chance ?? -1) ||
          ((fam.chance ?? -1) === (bestResurgenceRelic.chance ?? -1) && fam.ayaPrice < bestResurgenceRelic.ayaPrice)
        ) {
          bestResurgenceRelic = {
            base: fam.base,
            era: fam.era,
            ayaPrice: fam.ayaPrice,
            chance: fam.chance,
          };
        }
      } else if (fam.vaulted === true) {
        if (!bestVaultedRelic || (fam.chance ?? -1) > (bestVaultedRelic.chance ?? -1)) {
          bestVaultedRelic = { base: fam.base, era: fam.era, chance: fam.chance };
        }
      }
    }

    if (bestOwnedRelic) {
      const matchedFissure = bestOwnedRelic.era
        ? (liveWorld?.activeFissures ?? []).find(
            f =>
              !f.voidStorm &&
              f.tier.toLowerCase() === bestOwnedRelic!.era!.toLowerCase(),
          ) ??
          (liveWorld?.activeFissures ?? []).find(
            f => f.tier.toLowerCase() === bestOwnedRelic!.era!.toLowerCase(),
          )
        : undefined;
      upsertOption({
        stationKey: 'relic:owned',
        stationKind: 'relic',
        planetKey: matchedFissure ? parseDropPlanetAndNode(matchedFissure.planet).planetKey : null,
        stationNameEn: 'Void Fissure (Owned Relics)',
        stationNameZh: '虚空裂缝 (已有遗物)',
        nodeRaw: `${bestOwnedRelic.base} Relic`,
        rotation: null,
        chance: bestOwnedRelic.chance,
        isPlanetPool: false,
        relicName: `${bestOwnedRelic.base} Relic`,
        relicEra: bestOwnedRelic.era,
        relicOwnedCount: bestOwnedRelic.owned,
        liveKind: matchedFissure ? 'fissure' : null,
        liveMeta: matchedFissure
          ? {
              nodeRaw: `${matchedFissure.planet}/${matchedFissure.node} (${matchedFissure.missionType})`,
              tier: matchedFissure.tier,
              steelPath: matchedFissure.steelPath,
              expiry: matchedFissure.expiry,
            }
          : null,
      });
    }

    if (bestResurgenceRelic) {
      const relicRaw = `${bestResurgenceRelic.base} Relic`;
      upsertOption({
        stationKey: 'resurgence:aya',
        stationKind: 'resurgence',
        planetKey: null,
        stationNameEn: 'Prime Resurgence (Varzia)',
        stationNameZh: 'Prime 重生 · 瓦奇娅',
        nodeRaw: relicRaw,
        nodeRawZh: toZhLocation(relicRaw),
        rotation: null,
        chance: bestResurgenceRelic.chance,
        isPlanetPool: false,
        relicName: relicRaw,
        relicEra: bestResurgenceRelic.era,
        relicOwnedCount: 0,
        ayaPrice: bestResurgenceRelic.ayaPrice,
        liveKind: 'resurgence',
      });
    }

    if (!bestOwnedRelic && !hasUnvaultedDrop && !bestResurgenceRelic && bestVaultedRelic && byStation.size === 0) {
      const relicRaw = `${bestVaultedRelic.base} Relic`;
      upsertOption({
        stationKey: 'vaulted:prime',
        stationKind: 'vaulted',
        planetKey: null,
        stationNameEn: 'Vaulted Prime',
        stationNameZh: '已入库 Prime',
        nodeRaw: 'Player Trade / Prime Resurgence',
        nodeRawZh: '交易 / 等待重生',
        rotation: null,
        chance: bestVaultedRelic.chance,
        isPlanetPool: false,
        relicName: relicRaw,
        relicEra: bestVaultedRelic.era,
        relicOwnedCount: 0,
      });
    }

    if (byStation.size > 0) {
      const sorted = [...byStation.values()].sort((a, b) => {
        const rank = (o: WorkflowSourceOption): number => {
          if (o.stationKind === 'relic') return 0;
          if (o.stationKind === 'resurgence') return 1;
          if (o.liveKind === 'invasion' || o.liveKind === 'bounty' || o.liveKind === 'baro') return 2;
          if (o.stationKind === 'vaulted') return 5;
          return o.isPlanetPool ? 4 : 3;
        };
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb) return ra - rb;
        return (b.chance ?? -1) - (a.chance ?? -1) || a.stationNameEn.localeCompare(b.stationNameEn);
      });
      optionsByItemId.set(id, sorted);
    }
  }

  return { optionsByItemId, blueprintParentMap };
}

const DOJO_TENNO_LAB_PREFIXES = [
  'Banshee',
  'Nezha',
  'VOLT',
  'Volt',
  'Wukong',
  'Tengu',
  'DemolitionArchwing',
  'StealthArchwing',
  'SupportArchwing',
];
const DOJO_DAGATH_PREFIXES = ['Dagath'];
const DOJO_VENTKIDS_PART_RE = /^Yareli(Helmet|Chassis|Systems)(Blueprint|Component)$/i;

const MARKET_WARFRAME_MAIN_BPS = new Set([
  'AshBlueprint',
  'SentientBlueprint',
  'EmberBlueprint',
  'EmberBP',
  'AnimaAnimusBlueprint',
  'ExcaliburBlueprint',
  'FrostBlueprint',
  'FrostBP',
  'GaussBlueprint',
  'GrendelBlueprint',
  'HydroidBlueprint',
  'LOKIBlueprint',
  'LokiBlueprint',
  'MagBlueprint',
  'GunslingerBlueprint',
  'NecroBlueprint',
  'NovaBlueprint',
  'NyxBlueprint',
  'PaladinBlueprint',
  'RhinoBlueprint',
  'SarynBlueprint',
  'TrinityBlueprint',
  'BerserkerBlueprint',
]);

const QUEST_SIMARIS_PATTERNS: readonly { re: RegExp; en: string; zh: string }[] = [
  { re: /^Chroma(Helmet|Chassis|Systems)(Blueprint|Component)$/i, en: 'Planetary Junctions / Simaris', zh: '星球接合点 / 中枢西玛里斯' },
  { re: /^ChromaBlueprint$/i, en: 'The New Strange Quest / Simaris', zh: '新疑谜团任务 / 中枢西玛里斯' },
  { re: /^BrawlerBlueprint$/i, en: 'The Jordas Precept / Simaris', zh: 'Jordas 枢律任务 / 中枢西玛里斯' },
  { re: /^ExcaliburUmbra/i, en: 'The Sacrifice Quest', zh: '牺牲系列任务' },
  { re: /^GlassBlueprint$/i, en: "Saya's Vigil Quest / Simaris", zh: '萨娅的守夜任务 / 中枢西玛里斯' },
  { re: /^GarudaBlueprint$/i, en: 'Vox Solaris Quest / Simaris', zh: '索拉里斯之声任务 / 中枢西玛里斯' },
  { re: /^PriestBlueprint$/i, en: 'Chains of Harrow Quest / Simaris', zh: 'Harrow 的枷锁任务 / 中枢西玛里斯' },
  { re: /^Mummy(Blueprint|(Helmet|Chassis|Systems)(Blueprint|Component))$/i, en: 'Sands of Inaros Quest / Simaris', zh: 'Inaros 之沙任务 / 中枢西玛里斯' },
  { re: /^Magician(Blueprint|(Helmet|Chassis|Systems)(Blueprint|Component))$/i, en: 'The Limbo Theorem Quest / Simaris', zh: 'Limbo 定理任务 / 中枢西玛里斯' },
  { re: /^Harlequin(Blueprint|(Helmet|Chassis|Systems)(Blueprint|Component))$/i, en: 'Hidden Messages Quest / Simaris', zh: '隐藏的信息任务 / 中枢西玛里斯' },
  { re: /^NidusBlueprint$/i, en: 'The Glast Gambit Quest / Simaris', zh: 'Glast 的千钧一发任务 / 中枢西玛里斯' },
  { re: /^(OctaviaBlueprint|BardQuestSequencer)/i, en: "Octavia's Anthem Quest / Simaris", zh: 'Octavia 的赞歌任务 / 中枢西玛里斯' },
  { re: /^StandardArchwing/i, en: 'The Archwing Quest / Simaris', zh: 'Archwing 任务 / 中枢西玛里斯' },
  { re: /^ProteaBlueprint$/i, en: 'The Deadlock Protocol / Simaris', zh: '僵局协议任务 / 中枢西玛里斯' },
  { re: /^RevenantBlueprint$/i, en: 'Mask of the Revenant / Simaris', zh: 'Revenant 的面具任务 / 中枢西玛里斯' },
  { re: /^WraithBlueprint$/i, en: 'Call of the Tempestarii / Simaris', zh: '风暴的呼唤任务 / 中枢西玛里斯' },
  { re: /^Fairy(Blueprint|(Helmet|Chassis|Systems)(Blueprint|Component))$/i, en: 'The Silver Grove Quest / Simaris', zh: '落银树庭任务 / 中枢西玛里斯' },
  { re: /^BrokenFrameBlueprint$/i, en: 'Heart of Deimos Quest / Simaris', zh: '惊惧之心任务 / 中枢西玛里斯' },
  { re: /^YareliBlueprint$/i, en: 'The Waverider Quest / Simaris', zh: '驭浪者任务 / 中枢西玛里斯' },
];

const VENDOR_PATTERNS: readonly { re: RegExp; en: string; zh: string }[] = [
  { re: /^Pacifist(Blueprint|(Helmet|Chassis|Systems)(Blueprint|Component))$/i, en: 'Fortuna · Vox Solaris (Little Duck)', zh: '福尔图娜 · 索拉里斯之声 (小鸭)' },
  { re: /^IronframeBlueprint$/i, en: 'Fortuna · Vox Solaris (Little Duck)', zh: '福尔图娜 · 索拉里斯之声 (小鸭)' },
  { re: /^Trapper(Blueprint|(Helmet|Chassis|Systems)(Blueprint|Component))$/i, en: 'Nightwave Cred Offerings', zh: '午夜电波声望商店' },
  { re: /^Styanax(Blueprint|(Helmet|Chassis|Systems)(Blueprint|Component))$/i, en: "Kahl's Garrison (Chipper)", zh: '卡尔驻军 (奇普)' },
  { re: /^(ThanotechBlueprint|NecromechBlueprint)$/i, en: 'Deimos · Necraloid', zh: '火卫二 · 殁世械灵' },
  { re: /^ConcreteFrameBlueprint$/i, en: 'Deimos · Cavia (Bird 3) / Quest', zh: '火卫二 · 科维兽 (鸟三) / 任务' },
  { re: /^Cyte09Blueprint$/i, en: 'Höllvania · The Hex (Amir) / Quest', zh: '霍瓦尼亚 · 六人组 (阿米尔) / 任务' },
  { re: /^ChoirBlueprint$/i, en: 'Larunda Relay · Ordis / Quest', zh: '拉伦达中继站 · Ordis / 任务' },
];

const COMPONENT_SUFFIX_RE =
  /(Chassis|Helmet|Neuroptics|Systems|Barrel|Receiver|Stock|Blade|Handle|Hilt|Gauntlet|Head|Link|Grip|String|Limb|Guard|Pouch|Stars|Disc|Ornament|Boot|Band|Buckle|Carapace|Cerebrum|Harness|Wings|WeaponPod|Engine|Casing)(Blueprint|Component)?$/i;

export function classifyNonDropSource(
  itemId: string,
  kind: 'blueprint' | 'component' | 'resource' | 'mod',
  meta?: { name?: string; rarity?: string },
): WorkflowSourceOption {
  const leaf = itemId.split('/').at(-1) ?? itemId;

  // 1. Confirmed In-Game Market Credit main blueprints (Warframes)
  if (MARKET_WARFRAME_MAIN_BPS.has(leaf)) {
    return {
      stationKey: 'prep:market',
      stationKind: 'prep',
      planetKey: null,
      stationNameEn: 'In-Game Market (Credit BP)',
      stationNameZh: '游戏内商城 · 星币总图',
      nodeRaw: 'Market Credit Blueprint',
      nodeRawZh: '商城星币购买总图',
      rotation: null,
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }

  // 2. Clan Dojo Lab research (Tenno Lab / Dagath's Hollow / Ventkids' Bash Lab)
  if (DOJO_TENNO_LAB_PREFIXES.some(p => leaf.startsWith(p) && /(Blueprint|Component)$/i.test(leaf))) {
    return {
      stationKey: 'prep:dojo',
      stationKind: 'prep',
      planetKey: null,
      stationNameEn: 'Clan Dojo Research Labs',
      stationNameZh: '氏族道场实验室',
      nodeRaw: 'Tenno Lab',
      nodeRawZh: 'Tenno 实验室',
      rotation: null,
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }
  if (DOJO_DAGATH_PREFIXES.some(p => leaf.startsWith(p) && /(Blueprint|Component)$/i.test(leaf))) {
    return {
      stationKey: 'prep:dojo',
      stationKind: 'prep',
      planetKey: null,
      stationNameEn: 'Clan Dojo Research Labs',
      stationNameZh: '氏族道场实验室',
      nodeRaw: "Dagath's Hollow",
      nodeRawZh: '达加斯之窟',
      rotation: null,
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }
  if (DOJO_VENTKIDS_PART_RE.test(leaf)) {
    return {
      stationKey: 'prep:dojo',
      stationKind: 'prep',
      planetKey: null,
      stationNameEn: 'Clan Dojo Research Labs',
      stationNameZh: '氏族道场实验室',
      nodeRaw: "Ventkids' Bash Lab",
      nodeRawZh: '通风小子实验室',
      rotation: null,
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }

  // 3. Arbitration Locator missions (Grendel parts)
  if (/^Grendel(Chassis|Helmet|Systems)(Blueprint|Component)$/i.test(leaf)) {
    return {
      stationKey: 'prep:arbitration',
      stationKind: 'prep',
      planetKey: null,
      stationNameEn: 'Arbitration Locator Missions',
      stationNameZh: '仲裁定位器任务 (欧罗巴)',
      nodeRaw: 'Arbitration Honors Locator',
      nodeRawZh: '仲裁商店定位器',
      rotation: null,
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }

  // 3b. Duviri Spiral-gated equipment & resources (Kullervo/Rauta, Cinta, Pathos Clamps, Duviri flora)
  if (/^PaxDuviricus/i.test(leaf) || /^DuviriKullervoDropItem$/i.test(leaf)) {
    return {
      stationKey: 'planet:Duviri',
      stationKind: 'planet',
      planetKey: 'Duviri',
      stationNameEn: 'Duviri',
      stationNameZh: '双衍王境',
      nodeRaw: "Duviri · Kullervo's Hold (Acrithis)",
      nodeRawZh: '双衍王境 · 库勒沃的牢房 (亚克里斯)',
      rotation: null,
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }
  if (/^DaxDuviriAsymmetricalLongBow/i.test(leaf)) {
    return {
      stationKey: 'planet:Duviri',
      stationKind: 'planet',
      planetKey: 'Duviri',
      stationNameEn: 'Duviri',
      stationNameZh: '双衍王境',
      nodeRaw: 'Duviri · Enigma Puzzles (Archarbor)',
      nodeRawZh: '双衍王境 · 奥理谜题 (阿克港)',
      rotation: null,
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }
  if (/^DuviriDragonDropItem$/i.test(leaf)) {
    return {
      stationKey: 'planet:Duviri',
      stationKind: 'planet',
      planetKey: 'Duviri',
      stationNameEn: 'Duviri',
      stationNameZh: '双衍王境',
      nodeRaw: 'Duviri · Orowyrm',
      nodeRawZh: '双衍王境 · 奥罗金巨龙',
      rotation: null,
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }
  if (
    itemId.includes('/Gameplay/Duviri/') ||
    /^DaxDuviri(MaceShield|TwoHandedKatana|Polearm|Hammer|Katana)/i.test(leaf) ||
    /^DuviriDualSwords/i.test(leaf)
  ) {
    return {
      stationKey: 'planet:Duviri',
      stationKind: 'planet',
      planetKey: 'Duviri',
      stationNameEn: 'Duviri',
      stationNameZh: '双衍王境',
      nodeRaw: 'Duviri · Landscape / Acrithis',
      nodeRawZh: '双衍王境 · 探索 / 亚克里斯',
      rotation: null,
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }

  // 3c. Invasion rotation weapon blueprints & parts (Dera Vandal, Karak/Latron/Strun/Twin Vipers Wraith, Snipetron Vandal, Sheev)
  if (/^(DeraVandal|KarakWraith|LatronWraith|StrunWraith|SnipetronVandal|TwinVipersWraith|Sheev|MacheteWraith)/i.test(leaf)) {
    return {
      stationKey: 'prep:invasion',
      stationKind: 'prep',
      planetKey: null,
      stationNameEn: 'Invasion Rotation',
      stationNameZh: '入侵轮换',
      nodeRaw: 'Invasion Missions',
      nodeRawZh: '入侵任务轮换',
      rotation: null,
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }

  // 4. Syndicate / Hub Vendors (Vox Solaris, Nightwave, Kahl, Necraloid, Cavia, Hex)
  for (const vp of VENDOR_PATTERNS) {
    if (vp.re.test(leaf)) {
      return {
        stationKey: 'prep:vendor',
        stationKind: 'prep',
        planetKey: null,
        stationNameEn: 'Syndicate / Hub Vendors',
        stationNameZh: '集团 / 专属商店',
        nodeRaw: vp.en,
        nodeRawZh: vp.zh,
        rotation: null,
        chance: null,
        isPlanetPool: false,
        relicName: null,
        relicOwnedCount: null,
      };
    }
  }

  // 5. Quest / Junction / Cephalon Simaris
  for (const qp of QUEST_SIMARIS_PATTERNS) {
    if (qp.re.test(leaf)) {
      return {
        stationKey: 'prep:quest',
        stationKind: 'prep',
        planetKey: null,
        stationNameEn: 'Quest / Junction / Simaris',
        stationNameZh: '系列任务 / 接合点 / 西玛里斯',
        nodeRaw: qp.en,
        nodeRawZh: qp.zh,
        rotation: null,
        chance: null,
        isPlanetPool: false,
        relicName: null,
        relicOwnedCount: null,
      };
    }
  }

  // 6. Specific known mission-table omissions (Ivara main BP, Khora main BP)
  if (/^RangerBlueprint$/i.test(leaf)) {
    return {
      stationKey: 'prep:special',
      stationKind: 'prep',
      planetKey: null,
      stationNameEn: 'Special Mission / Acquisition',
      stationNameZh: '特殊玩法 / 指定获取',
      nodeRaw: 'Tier 3 Spy Missions (Rot C)',
      nodeRawZh: '三阶间谍任务 (轮次 C)',
      rotation: 'C',
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }
  if (/^KhoraBlueprint$/i.test(leaf)) {
    return {
      stationKey: 'prep:special',
      stationKind: 'prep',
      planetKey: null,
      stationNameEn: 'Special Mission / Acquisition',
      stationNameZh: '特殊玩法 / 指定获取',
      nodeRaw: 'Sanctuary Onslaught (Rot C)',
      nodeRawZh: '普通圣殿突袭 (轮次 C)',
      rotation: 'C',
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }

  // 7. Non-Prime weapon / companion main blueprints (never Warframe parts or sub-components)
  const isWeaponMainBp =
    kind === 'blueprint' &&
    /Blueprint$/i.test(leaf) &&
    !/Prime/i.test(leaf) &&
    !/WarframeRecipes/i.test(itemId) &&
    !COMPONENT_SUFFIX_RE.test(leaf);
  if (isWeaponMainBp) {
    return {
      stationKey: 'prep:weapon-bp',
      stationKind: 'prep',
      planetKey: null,
      stationNameEn: 'Weapon Blueprint (Market / Dojo)',
      stationNameZh: '武器总图 (商城或道场)',
      nodeRaw: 'Market / Clan Dojo Lab',
      nodeRawZh: '商城星币或氏族道场复制',
      rotation: null,
      chance: null,
      isPlanetPool: false,
      relicName: null,
      relicOwnedCount: null,
    };
  }

  // 7.5 MODs without Star Chart drop tables (PvP, Legacy/Flawed, Galvanized, Railjack, Syndicate Augments, Baro/Primed, Companions)
  if (kind === 'mod') {
    const modVariant = classifyModVariant({ id: itemId, name: meta?.name, rarity: meta?.rarity });
    if (modVariant === 'flawed') {
      return {
        stationKey: 'prep:legacy',
        stationKind: 'prep',
        planetKey: null,
        stationNameEn: 'Flawed / Retired MODs',
        stationNameZh: '瑕 / 旧版 MOD',
        nodeRaw: 'Iron Wake (Retired)',
        nodeRawZh: '铁醒（旧版）',
        rotation: null,
        chance: null,
        isPlanetPool: false,
        relicName: null,
        relicOwnedCount: null,
      };
    }
    if (modVariant === 'legacy') {
      return {
        stationKey: 'prep:legacy',
        stationKind: 'prep',
        planetKey: null,
        stationNameEn: 'Legacy MOD Variant',
        stationNameZh: '旧版内部变体',
        nodeRaw: 'Retired Variant',
        nodeRawZh: '已绝版变体',
        rotation: null,
        chance: null,
        isPlanetPool: false,
        relicName: null,
        relicOwnedCount: null,
      };
    }
    if (/PvP/i.test(itemId)) {
      return {
        stationKey: 'prep:pvp',
        stationKind: 'prep',
        planetKey: null,
        stationNameEn: 'Conclave',
        stationNameZh: '武形秘仪',
        nodeRaw: 'Conclave Offerings',
        nodeRawZh: '武形秘仪声望',
        rotation: null,
        chance: null,
        isPlanetPool: false,
        relicName: null,
        relicOwnedCount: null,
      };
    }
    if (/SPMod$/i.test(leaf) || /Galvanized/i.test(itemId)) {
      return {
        stationKey: 'prep:arbitration',
        stationKind: 'prep',
        planetKey: null,
        stationNameEn: 'Arbitration Honors',
        stationNameZh: '仲裁商店',
        nodeRaw: 'Arbitration Honors (20 Vitus Essence)',
        nodeRawZh: '仲裁商店 · 20 生息精华',
        rotation: null,
        chance: null,
        isPlanetPool: false,
        relicName: null,
        relicOwnedCount: null,
      };
    }
    if (/Railjack|CrewShip/i.test(itemId)) {
      return {
        stationKey: 'planet:Veil',
        stationKind: 'planet',
        planetKey: 'Veil',
        stationNameEn: 'Veil Proxima',
        stationNameZh: '面纱比邻星',
        nodeRaw: 'Railjack · Proxima Missions',
        nodeRawZh: '九重天 · 比邻星任务',
        rotation: null,
        chance: null,
        isPlanetPool: false,
        relicName: null,
        relicOwnedCount: null,
      };
    }
    if (/(?:Augment|DisablePassiveMod)/i.test(leaf)) {
      return {
        stationKey: 'prep:syndicate',
        stationKind: 'prep',
        planetKey: null,
        stationNameEn: 'Pledge Syndicates',
        stationNameZh: '集团声望',
        nodeRaw: 'Syndicate Offerings (25,000 Standing)',
        nodeRawZh: '集团声望兑换 · 25,000',
        rotation: null,
        chance: null,
        isPlanetPool: false,
        relicName: null,
        relicOwnedCount: null,
      };
    }
    if (/\/Expert\/|Primed/i.test(itemId)) {
      return {
        stationKey: 'prep:baro',
        stationKind: 'prep',
        planetKey: null,
        stationNameEn: "Baro Ki'Teer",
        stationNameZh: '虚空商人',
        nodeRaw: "Baro Ki'Teer / Player Trade",
        nodeRawZh: '虚空商人 / 交易',
        rotation: null,
        chance: null,
        isPlanetPool: false,
        relicName: null,
        relicOwnedCount: null,
      };
    }
    if (/\/Pets\//i.test(itemId)) {
      return {
        stationKey: 'prep:companion',
        stationKind: 'prep',
        planetKey: null,
        stationNameEn: 'Conservation / Companion',
        stationNameZh: '保育兑换 / 同伴孵化',
        nodeRaw: 'Conservation Vendor / Incubator',
        nodeRawZh: '保育商人 / 孵化器',
        rotation: null,
        chance: null,
        isPlanetPool: false,
        relicName: null,
        relicOwnedCount: null,
      };
    }
  }

  // 8. Honest fallback for uncataloged components, vendor items, or event rewards
  return {
    stationKey: 'prep:special',
    stationKind: 'prep',
    planetKey: null,
    stationNameEn: 'Special Acquisition',
    stationNameZh: '其他指定途径',
    nodeRaw: 'Syndicate / Quest / Special Event',
    nodeRawZh: '声望兑换 / 特殊任务 / 活动',
    rotation: null,
    chance: null,
    isPlanetPool: false,
    relicName: null,
    relicOwnedCount: null,
  };
}

export function buildWorkflowCatalog(input: {
  resourceCatalog: DemandCatalog | null;
  items: ReadonlyMap<string, WorkflowItemMeta>;
  mods: readonly PlannerMod[];
  sourceIndex: WorkflowSourceIndex;
  snapshot: WorkflowSnapshot | null;
}): WorkflowCatalogEntry[] {
  const { resourceCatalog, items, mods, sourceIndex, snapshot } = input;
  const counts = snapshot?.counts ?? {};
  const ranks = snapshot?.ranks ?? {};
  const favorites = new Set(snapshot?.favorites ?? []);
  const invKnown = isInventoryAvailable(snapshot);
  const prepared = resourceCatalog
    ? pendingCrafts(
        resourceCatalog.recipes,
        new Set(resourceCatalog.blueprintIds),
        snapshot?.pendingRecipes,
        counts,
        resourceCatalog.pendingRecipeOutputs,
      )
    : null;
  const pendingOutputs: Record<string, number> = prepared?.outputs ?? {};

  const entries: WorkflowCatalogEntry[] = [];
  const seen = new Set<string>();

  const goalIds = resourceCatalog?.goalIds ?? [];
  const recipes = resourceCatalog?.recipes ?? {};

  // 1. Craftable equipment goals (Warframes, Weapons, Companions, Archwings)
  for (const id of goalIds) {
    const meta = items.get(id);
    if (!meta || seen.has(id)) continue;
    seen.add(id);
    const ownedCount = typeof counts[id] === 'number' ? counts[id] : invKnown ? 0 : null;
    const owned = (ownedCount ?? 0) > 0;
    const pending = (pendingOutputs[id] ?? 0) > 0;
    const mastered = (meta.maxRank ?? 0) > 0 && (ranks[id] ?? 0) >= (meta.maxRank ?? 0);

    // Check if any part / sub-blueprint of this equipment has real star-chart drops
    let hasStarChartDrops = false;
    const recipe = recipes[id];
    if (recipe) {
      for (const part of recipe.parts) {
        const opts = sourceIndex.optionsByItemId.get(part.itemId);
        if (opts?.some(o => o.stationKind === 'planet' && !o.isPlanetPool)) {
          hasStarChartDrops = true;
          break;
        }
        const sub = recipes[part.itemId];
        if (sub) {
          for (const sp of sub.parts) {
            const subOpts = sourceIndex.optionsByItemId.get(sp.itemId);
            if (subOpts?.some(o => o.stationKind === 'planet' && !o.isPlanetPool)) {
              hasStarChartDrops = true;
              break;
            }
          }
        }
        if (hasStarChartDrops) break;
      }
    }

    entries.push({
      id,
      name: meta.name,
      zh: meta.zh,
      category: meta.category,
      prime: Boolean(meta.prime),
      filterGroup: classifyFilterGroup(meta),
      craftable: true,
      owned,
      mastered,
      pending,
      favorite: favorites.has(id),
      known: invKnown,
      ownedCount,
      hasStarChartDrops,
    });
  }

  // 2. Resources
  for (const id of resourceCatalog?.resourceIds ?? resourceCatalog?.ids ?? []) {
    if (seen.has(id)) continue;
    const meta = items.get(id);
    if (!meta) continue;
    const opts = sourceIndex.optionsByItemId.get(id);
    if (!opts?.length) continue;
    seen.add(id);
    const ownedCount = typeof counts[id] === 'number' ? counts[id] : invKnown ? 0 : null;
    entries.push({
      id,
      name: meta.name,
      zh: meta.zh,
      category: 'resource',
      prime: false,
      filterGroup: 'resource',
      craftable: false,
      owned: (ownedCount ?? 0) > 0,
      mastered: false,
      pending: false,
      favorite: favorites.has(id),
      known: invKnown,
      ownedCount,
      hasStarChartDrops: opts.some(o => o.stationKind === 'planet'),
    });
  }

  // 3. Obtainable Mods with known drop locations or actionable non-drop sources
  for (const mod of mods) {
    if (seen.has(mod.id)) continue;
    const meta = items.get(mod.id);
    if (!isObtainableMod({ id: mod.id, name: meta?.name, rarity: mod.rarity, hidden: mod.hidden })) continue;
    const opts = sourceIndex.optionsByItemId.get(mod.id);
    const classified = opts?.length ? null : classifyNonDropSource(mod.id, 'mod');
    if (
      !opts?.length &&
      (!classified ||
        classified.stationKey === 'prep:special' ||
        classified.stationKey === 'prep:legacy' ||
        classified.stationKey === 'prep:pvp')
    ) {
      continue;
    }
    seen.add(mod.id);
    const rankMap = snapshot?.upgradeCountsByRank?.[mod.id];
    let modCount: number | null = null;
    if (rankMap && typeof rankMap === 'object') {
      modCount = Object.values(rankMap).reduce((sum, v) => sum + (typeof v === 'number' && v > 0 ? v : 0), 0);
    } else if (snapshot?.upgradeCountsByRank != null) {
      modCount = counts[mod.id] ?? 0;
    } else if (typeof counts[mod.id] === 'number') {
      modCount = counts[mod.id];
    } else if (invKnown) {
      modCount = 0;
    }
    entries.push({
      id: mod.id,
      name: meta?.name ?? mod.id.split('/').at(-1) ?? mod.id,
      zh: meta?.zh,
      category: 'mod',
      prime: false,
      filterGroup: 'mod',
      craftable: false,
      owned: (modCount ?? 0) > 0,
      mastered: false,
      pending: false,
      favorite: favorites.has(mod.id),
      known: modCount !== null,
      ownedCount: modCount,
      hasStarChartDrops: Boolean(opts?.some(o => o.stationKind === 'planet') || classified?.stationKind === 'planet'),
    });
  }

  return entries.sort((a, b) => a.name.localeCompare(b.name));
}

export function suggestAutoGoalIds(
  catalogEntries: readonly WorkflowCatalogEntry[],
  mode: 'favorites' | 'normal-frames' | 'weapons',
  limit = 4,
): string[] {
  if (mode === 'favorites') {
    return catalogEntries
      .filter(e => e.favorite && !(e.craftable && (e.owned || e.mastered)))
      .slice(0, limit)
      .map(e => e.id);
  }
  if (mode === 'normal-frames') {
    const candidates = catalogEntries.filter(
      e => e.filterGroup === 'normal-frame' && !e.owned && !e.mastered && !e.pending,
    );
    const ranked = [...candidates].sort(
      (a, b) => Number(b.hasStarChartDrops) - Number(a.hasStarChartDrops) || a.name.localeCompare(b.name),
    );
    return ranked.slice(0, limit).map(e => e.id);
  }
  const weaponCandidates = catalogEntries.filter(
    e => e.filterGroup === 'weapon' && !e.owned && !e.mastered && !e.pending,
  );
  const ranked = [...weaponCandidates].sort(
    (a, b) => Number(b.hasStarChartDrops) - Number(a.hasStarChartDrops) || a.name.localeCompare(b.name),
  );
  return ranked.slice(0, limit).map(e => e.id);
}

export function buildFarmWorkflow(input: {
  selectedIds: readonly string[];
  directQuantities?: Readonly<Record<string, number>>;
  sourceOverrides?: Readonly<Record<string, string>>;
  stopOrder?: readonly string[];
  checkedItemIds?: readonly string[];
  needFilter?: WorkflowNeedFilter;
  resourceCatalog: DemandCatalog | null;
  items: ReadonlyMap<string, WorkflowItemMeta>;
  sourceIndex: WorkflowSourceIndex;
  snapshot: WorkflowSnapshot | null;
}): WorkflowResult {
  const {
    selectedIds,
    directQuantities = {},
    sourceOverrides = {},
    stopOrder = [],
    checkedItemIds = [],
    needFilter = 'all',
    resourceCatalog,
    items,
    sourceIndex,
    snapshot,
  } = input;

  const checkedSet = new Set(checkedItemIds);

  const uniqueSelected = [...new Set(selectedIds)].filter(Boolean);
  const recipes: Record<string, ResourceRecipe> = resourceCatalog?.recipes ?? {};
  const blueprintIds = new Set(resourceCatalog?.blueprintIds ?? []);
  const resourceIds = new Set(resourceCatalog?.resourceIds ?? resourceCatalog?.ids ?? []);
  const counts = snapshot?.counts ?? {};
  const invKnown = isInventoryAvailable(snapshot);

  const prepared = resourceCatalog
    ? pendingCrafts(
        recipes,
        blueprintIds,
        snapshot?.pendingRecipes,
        counts,
        resourceCatalog.pendingRecipeOutputs as Record<string, PendingOutput> | undefined,
      )
    : { stock: { ...counts }, outputs: {} as Record<string, number>, queueCaptured: false, ambiguous: [] as string[] };

  const stockWithCredits: Record<string, number> = invKnown
    ? {
        ...prepared.stock,
        credits: snapshot?.credits ?? 0,
      }
    : {};

  const craftGoals: { itemId: string; quantity: number }[] = [];
  const directGoals: { itemId: string; quantity: number }[] = [];

  for (const id of uniqueSelected) {
    if (recipes[id] && !resourceIds.has(id)) {
      craftGoals.push({ itemId: id, quantity: 1 });
    } else {
      const qty = Math.max(1, Math.floor(directQuantities[id] ?? 1));
      directGoals.push({ itemId: id, quantity: qty });
    }
  }

  const planned = planResources(
    craftGoals,
    recipes,
    stockWithCredits,
    invKnown ? prepared.outputs : {},
    true,
    resourceIds,
  );

  // Build missing need map from planned requirements + direct goals
  type NeedAcc = {
    itemId: string;
    kind: WorkflowNeedKind;
    needed: number;
    owned: number;
    pending: number;
    missing: number;
    known: boolean;
    usedByGoalIds: Set<string>;
    demandByGoal: Record<string, number>;
  };

  const needMap = new Map<string, NeedAcc>();
  let creditsNeeded = 0;
  let creditsMissing = 0;

  for (const [reqId, req] of Object.entries(planned.requirements)) {
    if (reqId === 'credits') {
      creditsNeeded = req.needed;
      creditsMissing = req.missing;
      continue;
    }
    if (req.missing <= 0) continue;
    const kind: WorkflowNeedKind = blueprintIds.has(reqId) || reqId.endsWith('Blueprint')
      ? 'blueprint'
      : resourceIds.has(reqId)
        ? 'resource'
        : 'component';
    needMap.set(reqId, {
      itemId: reqId,
      kind,
      needed: req.needed,
      owned: req.owned,
      pending: req.pending,
      missing: req.missing,
      known: invKnown,
      usedByGoalIds: new Set(req.usedBy),
      demandByGoal: { ...(req.demandByGoal ?? {}) },
    });
  }

  // Merge direct goals (MODs or manual resources)
  const directGoalStatus = new Map<string, { owned: number; quantity: number; missing: number; known: boolean }>();
  for (const dg of directGoals) {
    const meta = items.get(dg.itemId);
    const isMod = meta?.category === 'mod' || meta?.category === 'arcane';
    let owned = 0;
    let known = invKnown;
    if (isMod && snapshot?.upgradeCountsByRank) {
      const rm = snapshot.upgradeCountsByRank[dg.itemId];
      if (rm && typeof rm === 'object') {
        owned = Object.values(rm).reduce((s, v) => s + (typeof v === 'number' && v > 0 ? v : 0), 0);
        known = true;
      } else {
        owned = counts[dg.itemId] ?? 0;
        known = true;
      }
    } else if (typeof counts[dg.itemId] === 'number') {
      owned = counts[dg.itemId];
      known = true;
    }
    const prev = needMap.get(dg.itemId);
    const plannedReq = planned.requirements[dg.itemId];
    if (prev) {
      prev.needed += dg.quantity;
      const available = prev.owned + prev.pending;
      prev.missing = prev.known ? Math.max(0, prev.needed - available) : prev.needed;
      prev.usedByGoalIds.add(dg.itemId);
      prev.demandByGoal[dg.itemId] = (prev.demandByGoal[dg.itemId] ?? 0) + dg.quantity;
      directGoalStatus.set(dg.itemId, { owned: prev.owned, quantity: dg.quantity, missing: prev.missing, known: prev.known });
    } else if (plannedReq && plannedReq.needed > 0) {
      const combinedNeeded = plannedReq.needed + dg.quantity;
      const available = plannedReq.owned + plannedReq.pending;
      const combinedMissing = known ? Math.max(0, combinedNeeded - available) : combinedNeeded;
      directGoalStatus.set(dg.itemId, { owned: plannedReq.owned, quantity: dg.quantity, missing: combinedMissing, known });
      if (combinedMissing > 0) {
        const kind: WorkflowNeedKind = blueprintIds.has(dg.itemId) || dg.itemId.endsWith('Blueprint')
          ? 'blueprint'
          : isMod
            ? 'mod'
            : resourceIds.has(dg.itemId)
              ? 'resource'
              : 'component';
        needMap.set(dg.itemId, {
          itemId: dg.itemId,
          kind,
          needed: combinedNeeded,
          owned: plannedReq.owned,
          pending: plannedReq.pending,
          missing: combinedMissing,
          known,
          usedByGoalIds: new Set([...plannedReq.usedBy, dg.itemId]),
          demandByGoal: { ...(plannedReq.demandByGoal ?? {}), [dg.itemId]: dg.quantity },
        });
      }
    } else {
      const missing = known ? Math.max(0, dg.quantity - owned) : dg.quantity;
      directGoalStatus.set(dg.itemId, { owned, quantity: dg.quantity, missing, known });
      if (missing <= 0) continue;
      needMap.set(dg.itemId, {
        itemId: dg.itemId,
        kind: isMod ? 'mod' : 'resource',
        needed: dg.quantity,
        owned,
        pending: 0,
        missing,
        known,
        usedByGoalIds: new Set([dg.itemId]),
        demandByGoal: { [dg.itemId]: dg.quantity },
      });
    }
  }

  // Apply need visibility filter (keeping explicit direct goals visible)
  const directGoalSet = new Set(directGoals.map(g => g.itemId));
  const hiddenMissingByGoal = new Map<string, number>();
  if (needFilter !== 'all') {
    for (const [id, acc] of [...needMap.entries()]) {
      if (directGoalSet.has(id)) continue;
      if (
        (needFilter === 'blueprints' && acc.kind === 'resource') ||
        (needFilter === 'hide-common' && COMMON_RESOURCE_IDS.has(id))
      ) {
        needMap.delete(id);
        for (const gid of acc.usedByGoalIds) {
          hiddenMissingByGoal.set(gid, (hiddenMissingByGoal.get(gid) ?? 0) + 1);
        }
      }
    }
  }

  // Resolve candidate stations for each missing need
  const candidatesByNeed = new Map<string, WorkflowSourceOption[]>();
  for (const acc of needMap.values()) {
    const opts = sourceIndex.optionsByItemId.get(acc.itemId);
    if (opts && opts.length > 0) {
      candidatesByNeed.set(acc.itemId, opts);
    } else {
      const itemMeta = items.get(acc.itemId);
      candidatesByNeed.set(acc.itemId, [
        classifyNonDropSource(acc.itemId, acc.kind, {
          name: itemMeta?.name,
          rarity: itemMeta?.rarity ?? itemMeta?.mod?.rarity,
        }),
      ]);
    }
  }

  // Smart overlap station assignment
  const assignedByNeed = new Map<string, WorkflowSourceOption>();
  const activeStations = new Set<string>();

  // Pass 1: user overrides
  for (const acc of needMap.values()) {
    const overrideKey = sourceOverrides[acc.itemId];
    if (!overrideKey) continue;
    const opts = candidatesByNeed.get(acc.itemId) ?? [];
    const hit = opts.find(o => o.stationKey === overrideKey);
    if (hit) {
      assignedByNeed.set(acc.itemId, hit);
      activeStations.add(hit.stationKey);
    }
  }

  // Pass 2: single-source items & owned-relic items lock in first
  for (const acc of needMap.values()) {
    if (assignedByNeed.has(acc.itemId)) continue;
    const opts = candidatesByNeed.get(acc.itemId) ?? [];
    if (opts.length === 1) {
      assignedByNeed.set(acc.itemId, opts[0]);
      activeStations.add(opts[0].stationKey);
    } else if (opts[0]?.stationKind === 'relic' && (opts[0].relicOwnedCount ?? 0) > 0) {
      assignedByNeed.set(acc.itemId, opts[0]);
      activeStations.add(opts[0].stationKey);
    }
  }

  // Pass 3: attach multi-source needs to already-active stations (e.g. Orokin Cell -> Saturn where Ember Boss is)
  const unassigned: string[] = [];
  for (const acc of needMap.values()) {
    if (assignedByNeed.has(acc.itemId)) continue;
    const opts = candidatesByNeed.get(acc.itemId) ?? [];
    const activeMatches = opts.filter(o => activeStations.has(o.stationKey));
    if (activeMatches.length > 0) {
      // Pick the active station with best drop chance (or first planet)
      const best = activeMatches[0];
      assignedByNeed.set(acc.itemId, best);
    } else {
      unassigned.push(acc.itemId);
    }
  }

  // Pass 4: greedy set-cover for remaining unassigned multi-planet needs
  const remaining = new Set(unassigned);
  while (remaining.size > 0) {
    const coverage = new Map<string, { count: number; score: number }>();
    for (const itemId of remaining) {
      for (const opt of candidatesByNeed.get(itemId) ?? []) {
        const entry = coverage.get(opt.stationKey) ?? { count: 0, score: 0 };
        entry.count += 1;
        entry.score += opt.isPlanetPool ? 10 : 12 + (opt.chance ?? 0) / 100;
        coverage.set(opt.stationKey, entry);
      }
    }
    let bestKey = '';
    let bestCount = -1;
    let bestScore = -1;
    for (const [key, stat] of coverage) {
      if (stat.count > bestCount || (stat.count === bestCount && stat.score > bestScore)) {
        bestKey = key;
        bestCount = stat.count;
        bestScore = stat.score;
      }
    }
    if (!bestKey) break;
    activeStations.add(bestKey);
    for (const itemId of [...remaining]) {
      const hit = (candidatesByNeed.get(itemId) ?? []).find(o => o.stationKey === bestKey);
      if (hit) {
        assignedByNeed.set(itemId, hit);
        remaining.delete(itemId);
      }
    }
  }

  // Build Need nodes
  const needs: WorkflowNeedNode[] = [];
  for (const acc of needMap.values()) {
    const alternatives = candidatesByNeed.get(acc.itemId) ?? [];
    const itemMeta = items.get(acc.itemId);
    const assigned =
      assignedByNeed.get(acc.itemId) ??
      alternatives[0] ??
      classifyNonDropSource(acc.itemId, acc.kind, {
        name: itemMeta?.name,
        rarity: itemMeta?.rarity ?? itemMeta?.mod?.rarity,
      });
    const isOverridden = Boolean(sourceOverrides[acc.itemId] && sourceOverrides[acc.itemId] === assigned.stationKey);
    needs.push({
      id: `need:${acc.itemId}`,
      itemId: acc.itemId,
      kind: acc.kind,
      needed: acc.needed,
      owned: acc.owned,
      pending: acc.pending,
      missing: acc.missing,
      known: acc.known,
      checked: checkedSet.has(acc.itemId),
      assignedStationKey: assigned.stationKey,
      assignedSource: assigned,
      alternatives: alternatives.slice(0, 8),
      isOverridden,
      usedByGoalIds: [...acc.usedByGoalIds],
      demandByGoal: acc.demandByGoal,
    });
  }

  // Aggregate Stop nodes by stationKey
  const stopMap = new Map<
    string,
    {
      stationKey: string;
      kind: WorkflowStationKind;
      planetKey: string | null;
      nameEn: string;
      nameZh: string;
      missions: Map<string, WorkflowStopMission>;
      itemIds: Set<string>;
      goalIds: Set<string>;
    }
  >();

  for (const need of needs) {
    const src = need.assignedSource;
    let stop = stopMap.get(src.stationKey);
    if (!stop) {
      stop = {
        stationKey: src.stationKey,
        kind: src.stationKind,
        planetKey: src.planetKey,
        nameEn: src.stationNameEn,
        nameZh: src.stationNameZh,
        missions: new Map(),
        itemIds: new Set(),
        goalIds: new Set(),
      };
      stopMap.set(src.stationKey, stop);
    }
    stop.itemIds.add(need.itemId);
    for (const gid of need.usedByGoalIds) stop.goalIds.add(gid);

    const missionKey = src.isPlanetPool
      ? 'planet-pool'
      : `${src.nodeRaw.toLowerCase()}|${src.rotation ?? ''}|${src.relicName ?? ''}|${src.liveKind ?? ''}`;
    let mission = stop.missions.get(missionKey);
    if (!mission) {
      mission = {
        key: missionKey,
        nodeRaw: src.nodeRaw,
        nodeRawZh: src.nodeRawZh ?? null,
        rotation: src.rotation,
        isPlanetPool: src.isPlanetPool,
        itemIds: [],
        bestChance: src.chance,
        relicName: src.relicName,
        relicEra: src.relicEra ?? null,
        relicOwnedCount: src.relicOwnedCount,
        ayaPrice: src.ayaPrice ?? null,
        liveKind: src.liveKind ?? null,
        liveMeta: src.liveMeta ?? null,
      };
      stop.missions.set(missionKey, mission);
    }
    if (!mission.itemIds.includes(need.itemId)) mission.itemIds.push(need.itemId);
    if (src.chance !== null && (mission.bestChance === null || src.chance > mission.bestChance)) {
      mission.bestChance = src.chance;
    }
  }

  const orderIndex = new Map(stopOrder.map((k, i) => [k, i]));
  const kindRank: Record<WorkflowStationKind, number> = {
    resurgence: 0,
    relic: 1,
    planet: 2,
    prep: 3,
    activity: 4,
    vaulted: 5,
  };
  const prepRank: Record<string, number> = {
    'prep:market': 0,
    'prep:dojo': 1,
    'prep:arbitration': 2,
    'prep:baro': 3,
    'prep:syndicate': 4,
    'prep:vendor': 5,
    'prep:invasion': 6,
    'prep:quest': 7,
    'prep:companion': 8,
    'prep:weapon-bp': 9,
    'prep:special': 10,
    'prep:pvp': 11,
    'prep:legacy': 12,
  };

  const stops: WorkflowStopNode[] = [...stopMap.values()]
    .map(s => {
      const itemIds = [...s.itemIds];
      const checkedCount = itemIds.filter(id => checkedSet.has(id)).length;
      return {
        id: `stop:${s.stationKey}`,
        stationKey: s.stationKey,
        kind: s.kind,
        planetKey: s.planetKey,
        nameEn: s.nameEn,
        nameZh: s.nameZh,
        missions: [...s.missions.values()].sort(
          (a, b) => Number(a.isPlanetPool) - Number(b.isPlanetPool) || b.itemIds.length - a.itemIds.length || a.nodeRaw.localeCompare(b.nodeRaw),
        ),
        itemIds,
        goalIds: [...s.goalIds],
        checkedCount,
        allChecked: itemIds.length > 0 && checkedCount === itemIds.length,
      };
    })
    .sort((a, b) => {
      const oa = orderIndex.get(a.stationKey);
      const ob = orderIndex.get(b.stationKey);
      if (oa !== undefined && ob !== undefined) return oa - ob;
      if (oa !== undefined) return -1;
      if (ob !== undefined) return 1;
      return (
        kindRank[a.kind] - kindRank[b.kind] ||
        (a.kind === 'prep' && b.kind === 'prep'
          ? (prepRank[a.stationKey] ?? 99) - (prepRank[b.stationKey] ?? 99)
          : 0) ||
        b.itemIds.length - a.itemIds.length ||
        a.nameEn.localeCompare(b.nameEn)
      );
    });

  // Sort needs by connected stop order to minimize edge crossings
  const stopRank = new Map(stops.map((s, i) => [s.stationKey, i]));
  needs.sort(
    (a, b) =>
      (stopRank.get(a.assignedStationKey) ?? 999) - (stopRank.get(b.assignedStationKey) ?? 999) ||
      Number(a.kind === 'resource') - Number(b.kind === 'resource') ||
      b.usedByGoalIds.length - a.usedByGoalIds.length ||
      a.itemId.localeCompare(b.itemId),
  );

  // Build Goal nodes
  const plannedByGoalId = new Map(planned.goals.map(g => [g.itemId, g]));
  const goals: WorkflowGoalNode[] = [];

  for (const id of uniqueSelected) {
    const meta = items.get(id);
    const pg = plannedByGoalId.get(id);
    const dg = directGoalStatus.get(id);
    const missingNeedIds = needs
      .filter(n => n.usedByGoalIds.includes(id) && !n.checked)
      .map(n => n.id);

    if (pg) {
      const totalParts = Math.max(1, recipes[id]?.parts.length ?? 1);
      const missingDirect = recipes[id]?.parts.filter(p => {
        if (needMap.has(p.itemId) && !checkedSet.has(p.itemId)) return true;
        const sub = recipes[p.itemId];
        if (sub && sub.parts.some(sp => needMap.has(sp.itemId) && !checkedSet.has(sp.itemId))) return true;
        return false;
      }).length ?? missingNeedIds.length;
      const allMaterialsReady = invKnown && !pg.unknown && pg.missing.length === 0 && !pg.waiting;
      const done =
        (invKnown && pg.owned >= pg.quantity) ||
        allMaterialsReady ||
        (missingNeedIds.length === 0 && needs.some(n => n.usedByGoalIds.includes(id)));
      const readyParts = done ? totalParts : Math.max(0, totalParts - missingDirect);
      goals.push({
        id: `goal:${id}`,
        itemId: id,
        category: meta?.category ?? 'item',
        prime: Boolean(meta?.prime),
        craftable: true,
        owned: pg.owned,
        pending: pg.pending,
        quantity: pg.quantity,
        missingNeedIds,
        hiddenMissingCount: hiddenMissingByGoal.get(id) ?? 0,
        totalParts,
        readyParts,
        done,
        waiting: pg.waiting && !done,
        known: !pg.unknown,
      });
    } else if (dg) {
      goals.push({
        id: `goal:${id}`,
        itemId: id,
        category: meta?.category ?? 'resource',
        prime: false,
        craftable: false,
        owned: dg.owned,
        pending: 0,
        quantity: dg.quantity,
        missingNeedIds,
        hiddenMissingCount: hiddenMissingByGoal.get(id) ?? 0,
        totalParts: 1,
        readyParts: dg.missing === 0 ? 1 : 0,
        done: dg.known && dg.missing === 0,
        waiting: false,
        known: dg.known,
      });
    }
  }

  // Order goals by average connected need index to reduce crossings
  const needIndex = new Map(needs.map((n, i) => [n.id, i]));
  const avgNeedIndex = (g: WorkflowGoalNode) => {
    if (!g.missingNeedIds.length) return 9999;
    const sum = g.missingNeedIds.reduce((acc, nid) => acc + (needIndex.get(nid) ?? 0), 0);
    return sum / g.missingNeedIds.length;
  };
  goals.sort((a, b) => avgNeedIndex(a) - avgNeedIndex(b) || a.itemId.localeCompare(b.itemId));

  // Build Edges
  const edges: WorkflowEdge[] = [];
  for (const need of needs) {
    const src = need.assignedSource;
    edges.push({
      id: `edge:stop:${need.assignedStationKey}->${need.id}`,
      from: `stop:${need.assignedStationKey}`,
      to: need.id,
      kind: 'stop-need',
      label: src.chance !== null ? `${src.chance}%` : src.isPlanetPool ? '' : '',
      chance: src.chance,
      quantity: null,
    });
    for (const goalItemId of need.usedByGoalIds) {
      const qty = need.demandByGoal[goalItemId] ?? need.missing;
      edges.push({
        id: `edge:${need.id}->goal:${goalItemId}`,
        from: need.id,
        to: `goal:${goalItemId}`,
        kind: 'need-goal',
        label: qty > 1 ? `×${qty}` : '',
        chance: null,
        quantity: qty,
      });
    }
  }

  // Deterministic layout calculation
  const layout = computeWorkflowLayout(stops, needs, goals);

  return {
    inventoryKnown: invKnown,
    creditsNeeded,
    creditsOwned: snapshot?.credits ?? null,
    creditsMissing,
    stops,
    needs,
    goals,
    edges,
    layout,
  };
}

function estimateStopHeight(stop: WorkflowStopNode): number {
  const missionRows = Math.min(4, Math.max(1, stop.missions.length));
  return 38 + missionRows * 22 + 8;
}

function estimateNeedHeight(need: WorkflowNeedNode): number {
  const hasSwitcher = need.alternatives.length > 1;
  return hasSwitcher ? 68 : 44;
}

function estimateGoalHeight(): number {
  return 58;
}

export function computeWorkflowLayout(
  stops: readonly WorkflowStopNode[],
  needs: readonly WorkflowNeedNode[],
  goals: readonly WorkflowGoalNode[],
): WorkflowResult['layout'] {
  const colX = [24, 390, 744] as const;
  const colW = [282, 268, 228] as const;
  const topPad = 40;
  const gapY = 8;

  const boxes: Record<string, WorkflowNodeBox> = {};

  const placeColumn = <T extends { id: string }>(
    list: readonly T[],
    col: 0 | 1 | 2,
    heightOf: (item: T) => number,
  ) => {
    let y = topPad;
    for (const item of list) {
      const h = heightOf(item);
      boxes[item.id] = { id: item.id, column: col, x: colX[col], y, width: colW[col], height: h };
      y += h + gapY;
    }
    return y;
  };

  const h0 = placeColumn(stops, 0, estimateStopHeight);
  const h1 = placeColumn(needs, 1, estimateNeedHeight);
  const h2 = placeColumn(goals, 2, estimateGoalHeight);

  const maxH = Math.max(h0, h1, h2, 320);

  return {
    width: colX[2] + colW[2] + 28,
    height: maxH + 24,
    boxes,
  };
}

export function collectConnectedNodeIds(
  rootId: string | null,
  edges: readonly WorkflowEdge[],
): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set<string>();
  const edgeIds = new Set<string>();
  if (!rootId) return { nodes, edges: edgeIds };
  nodes.add(rootId);

  const upQueue = [rootId];
  while (upQueue.length > 0) {
    const curr = upQueue.shift()!;
    for (const e of edges) {
      if (e.to === curr) {
        edgeIds.add(e.id);
        if (!nodes.has(e.from)) {
          nodes.add(e.from);
          upQueue.push(e.from);
        }
      }
    }
  }

  const downQueue = [rootId];
  while (downQueue.length > 0) {
    const curr = downQueue.shift()!;
    for (const e of edges) {
      if (e.from === curr) {
        edgeIds.add(e.id);
        if (!nodes.has(e.to)) {
          nodes.add(e.to);
          downQueue.push(e.to);
        }
      }
    }
  }

  return { nodes, edges: edgeIds };
}

export function projectStopsForFocusedGoal(
  stops: readonly WorkflowStopNode[],
  needByItemId: ReadonlyMap<string, WorkflowNeedNode>,
  focusedGoalId: string | null,
): WorkflowStopNode[] {
  if (!focusedGoalId) return [...stops];
  const out: WorkflowStopNode[] = [];
  for (const stop of stops) {
    if (!stop.goalIds.includes(focusedGoalId)) continue;
    const itemIds = stop.itemIds.filter(id => needByItemId.get(id)?.usedByGoalIds.includes(focusedGoalId));
    if (itemIds.length === 0) continue;
    const itemSet = new Set(itemIds);
    const missions = stop.missions
      .map(m => {
        const filtered = m.itemIds.filter(id => itemSet.has(id));
        return filtered.length > 0 ? { ...m, itemIds: filtered } : null;
      })
      .filter((m): m is WorkflowStopMission => m !== null);
    const checkedCount = itemIds.filter(id => needByItemId.get(id)?.checked).length;
    out.push({
      ...stop,
      itemIds,
      missions,
      goalIds: [focusedGoalId],
      checkedCount,
      allChecked: checkedCount === itemIds.length,
    });
  }
  return out;
}

export function swapVisibleStopOrder(
  allFarmKeys: readonly string[],
  stationKey: string,
  delta: -1 | 1,
  visibleKeys?: readonly string[],
): string[] | null {
  const keys = [...allFarmKeys];
  const idx = keys.indexOf(stationKey);
  if (idx < 0) return null;
  let swapIdx = idx + delta;
  if (visibleKeys && visibleKeys.length > 0) {
    const visIdx = visibleKeys.indexOf(stationKey);
    const visSwapIdx = visIdx + delta;
    if (visIdx < 0 || visSwapIdx < 0 || visSwapIdx >= visibleKeys.length) return null;
    swapIdx = keys.indexOf(visibleKeys[visSwapIdx]);
  }
  if (swapIdx < 0 || swapIdx >= keys.length || swapIdx === idx) return null;
  [keys[idx], keys[swapIdx]] = [keys[swapIdx], keys[idx]];
  return keys;
}
