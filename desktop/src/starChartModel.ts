import type { LocationData } from './dropLocation.ts';
import {
  isRailjackLocation,
  RAILJACK_NODE_NAMES,
  type WorkflowStopMission,
  type WorkflowStopNode,
} from './farmWorkflowModel.ts';

export type StarChartPlanetKind = 'sphere' | 'void-rift' | 'zariman-tear' | 'kuva-fortress';

export type StarChartPlanetDef = {
  key: string;
  en: string;
  zh: string;
  // 3D world position on the tilted Origin System ecliptic (Sol at 0, 0, 0)
  x: number;
  y: number;
  z: number;
  // 3D world radius in Three.js units
  radius3d: number;
  kind: StarChartPlanetKind;
  textureUrl: string;
  cloudsUrl?: string;
  hasSaturnRing?: boolean;
  hasUranusRing?: boolean;
  rotationSpeed: number;
  axialTilt: number;
  atmosphereColor: string;
  atmosphereIntensity: number;
  realm: 'inner' | 'outer' | 'special';
};

export type StarChartExternalRealmDef = {
  key: 'Duviri' | 'Veil' | 'Hollvania';
  en: string;
  zh: string;
  shortEn: string;
  shortZh: string;
  iconUrl: string;
  cardArtUrl: string;
};

// 3D Origin System geometry constants (Sol at world origin 0, 0, 0)
export const STAR_CHART_3D_OVERVIEW = {
  camX: 0,
  camY: 40,
  camZ: 72,
  lookX: 0,
  lookY: 0,
  lookZ: 1.2,
  fov: 35,
} as const;

export const STAR_CHART_ORBIT_RADII_3D: readonly number[] = [10.5, 16.5, 22.8, 30.2, 37.5, 44.5];
export const STAR_CHART_RADIAL_ANGLES: readonly number[] = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

// Authentic 1:1 Origin System 3D celestial bodies (ONLY real Star Chart bodies, zero floating syndicate icons!)
export const STAR_CHART_PLANETS: readonly StarChartPlanetDef[] = [
  // 12 o'clock top
  {
    key: 'Sedna',
    en: 'Sedna',
    zh: '赛德娜',
    x: 0,
    y: 0,
    z: -30.5,
    radius3d: 1.45,
    kind: 'sphere',
    textureUrl: '/starchart/textures/sedna.webp',
    rotationSpeed: 0.055,
    axialTilt: 0.14,
    atmosphereColor: '#d96c75',
    atmosphereIntensity: 0.25,
    realm: 'outer',
  },
  // 10:30 upper-left asteroid belt
  {
    key: 'Ceres',
    en: 'Ceres',
    zh: '谷神星',
    x: -11.4,
    y: 0,
    z: -15.2,
    radius3d: 1.38,
    kind: 'sphere',
    textureUrl: '/starchart/textures/ceres.webp',
    rotationSpeed: 0.06,
    axialTilt: 0.08,
    atmosphereColor: '#c8ab7c',
    atmosphereIntensity: 0.18,
    realm: 'inner',
  },
  // 1:00 - 2:30 upper-right cluster
  {
    key: 'Deimos',
    en: 'Deimos',
    zh: '火卫二',
    x: 5.2,
    y: 0.2,
    z: -10.2,
    radius3d: 1.35,
    kind: 'sphere',
    textureUrl: '/starchart/textures/deimos.webp',
    rotationSpeed: 0.05,
    axialTilt: 0.22,
    atmosphereColor: '#e85e38',
    atmosphereIntensity: 0.42,
    realm: 'inner',
  },
  {
    key: 'Mars',
    en: 'Mars',
    zh: '火星',
    x: 12.2,
    y: 0,
    z: -13.0,
    radius3d: 1.72,
    kind: 'sphere',
    textureUrl: '/starchart/textures/mars.webp',
    rotationSpeed: 0.065,
    axialTilt: 0.44,
    atmosphereColor: '#e37748',
    atmosphereIntensity: 0.36,
    realm: 'inner',
  },
  {
    key: 'Phobos',
    en: 'Phobos',
    zh: '火卫一',
    x: 16.0,
    y: 0.3,
    z: -20.4,
    radius3d: 1.05,
    kind: 'sphere',
    textureUrl: '/starchart/textures/phobos.webp',
    rotationSpeed: 0.075,
    axialTilt: 0.12,
    atmosphereColor: '#bca086',
    atmosphereIntensity: 0.14,
    realm: 'inner',
  },
  {
    key: 'Kuva Fortress',
    en: 'Kuva Fortress',
    zh: '赤毒要塞',
    x: 25.8,
    y: 0.8,
    z: -17.4,
    radius3d: 1.85,
    kind: 'kuva-fortress',
    textureUrl: '/starchart/planets/kuva-fortress.webp',
    rotationSpeed: 0.025,
    axialTilt: 0,
    atmosphereColor: '#e04848',
    atmosphereIntensity: 0.4,
    realm: 'special',
  },
  {
    key: 'Eris',
    en: 'Eris',
    zh: '阋神星',
    x: 29.8,
    y: 0,
    z: -10.2,
    radius3d: 1.65,
    kind: 'sphere',
    textureUrl: '/starchart/textures/eris.webp',
    rotationSpeed: 0.05,
    axialTilt: 0.18,
    atmosphereColor: '#9f82d9',
    atmosphereIntensity: 0.32,
    realm: 'outer',
  },
  // 3 o'clock right horizontal meridian (Earth -> Lua -> Pluto)
  {
    key: 'Earth',
    en: 'Earth',
    zh: '地球',
    x: 15.2,
    y: 0,
    z: 0,
    radius3d: 1.85,
    kind: 'sphere',
    textureUrl: '/starchart/textures/earth.webp',
    cloudsUrl: '/starchart/textures/earth-clouds.webp',
    rotationSpeed: 0.058,
    axialTilt: 0.41,
    atmosphereColor: '#6bc4f0',
    atmosphereIntensity: 0.32,
    realm: 'inner',
  },
  {
    key: 'Lua',
    en: 'Lua',
    zh: '月球',
    x: 21.0,
    y: 0.3,
    z: 0,
    radius3d: 1.05,
    kind: 'sphere',
    textureUrl: '/starchart/textures/lua.webp',
    rotationSpeed: 0.032,
    axialTilt: 0.1,
    atmosphereColor: '#e5d49e',
    atmosphereIntensity: 0.24,
    realm: 'inner',
  },
  {
    key: 'Pluto',
    en: 'Pluto',
    zh: '冥王星',
    x: 34.4,
    y: 0,
    z: 0,
    radius3d: 1.6,
    kind: 'sphere',
    textureUrl: '/starchart/textures/pluto.webp',
    rotationSpeed: 0.045,
    axialTilt: 0.28,
    atmosphereColor: '#98c4e8',
    atmosphereIntensity: 0.28,
    realm: 'outer',
  },
  // 4:30 - 6:00 lower-right & bottom
  {
    key: 'Venus',
    en: 'Venus',
    zh: '金星',
    x: 5.4,
    y: 0,
    z: 10.6,
    radius3d: 1.55,
    kind: 'sphere',
    textureUrl: '/starchart/textures/venus.webp',
    rotationSpeed: -0.04,
    axialTilt: 0.05,
    atmosphereColor: '#f2ca82',
    atmosphereIntensity: 0.28,
    realm: 'inner',
  },
  {
    key: 'Neptune',
    en: 'Neptune',
    zh: '海王星',
    x: 24.8,
    y: 0,
    z: 16.8,
    radius3d: 1.72,
    kind: 'sphere',
    textureUrl: '/starchart/textures/neptune.webp',
    rotationSpeed: 0.07,
    axialTilt: 0.48,
    atmosphereColor: '#5b9cf5',
    atmosphereIntensity: 0.28,
    realm: 'outer',
  },
  {
    key: 'Uranus',
    en: 'Uranus',
    zh: '天王星',
    x: 0,
    y: 0,
    z: 21.8,
    radius3d: 1.62,
    kind: 'sphere',
    textureUrl: '/starchart/textures/uranus.webp',
    hasUranusRing: true,
    rotationSpeed: 0.065,
    axialTilt: 1.48,
    atmosphereColor: '#66d6ef',
    atmosphereIntensity: 0.28,
    realm: 'outer',
  },
  // 7:30 lower-left
  {
    key: 'Mercury',
    en: 'Mercury',
    zh: '水星',
    x: -7.2,
    y: 0,
    z: 6.2,
    radius3d: 1.38,
    kind: 'sphere',
    textureUrl: '/starchart/textures/mercury.webp',
    rotationSpeed: 0.04,
    axialTilt: 0.03,
    atmosphereColor: '#c4b196',
    atmosphereIntensity: 0.16,
    realm: 'inner',
  },
  {
    key: 'Saturn',
    en: 'Saturn',
    zh: '土星',
    x: -15.4,
    y: 0,
    z: 15.8,
    radius3d: 1.85,
    kind: 'sphere',
    textureUrl: '/starchart/textures/saturn.webp',
    hasSaturnRing: true,
    rotationSpeed: 0.075,
    axialTilt: 0.46,
    atmosphereColor: '#e8c484',
    atmosphereIntensity: 0.22,
    realm: 'outer',
  },
  // 9 o'clock left horizontal meridian (Jupiter -> Europa -> Void)
  {
    key: 'Jupiter',
    en: 'Jupiter',
    zh: '木星',
    x: -21.8,
    y: 0,
    z: 0,
    radius3d: 2.7,
    kind: 'sphere',
    textureUrl: '/starchart/textures/jupiter.webp',
    rotationSpeed: 0.085,
    axialTilt: 0.06,
    atmosphereColor: '#e3a568',
    atmosphereIntensity: 0.22,
    realm: 'outer',
  },
  {
    key: 'Europa',
    en: 'Europa',
    zh: '木卫二',
    x: -28.0,
    y: 0.25,
    z: 0,
    radius3d: 1.35,
    kind: 'sphere',
    textureUrl: '/starchart/textures/europa.webp',
    rotationSpeed: 0.05,
    axialTilt: 0.1,
    atmosphereColor: '#9ad4ee',
    atmosphereIntensity: 0.3,
    realm: 'outer',
  },
  {
    key: 'Void',
    en: 'Void',
    zh: '虚空',
    x: -36.2,
    y: 0,
    z: 0.4,
    radius3d: 2.55,
    kind: 'void-rift',
    textureUrl: '/starchart/planets/void.webp',
    rotationSpeed: 0,
    axialTilt: 0,
    atmosphereColor: '#cce8ff',
    atmosphereIntensity: 0.6,
    realm: 'special',
  },
  {
    key: 'Zariman',
    en: 'Zariman',
    zh: '扎里曼',
    x: -34.2,
    y: 1.0,
    z: -13.0,
    radius3d: 2.45,
    kind: 'zariman-tear',
    textureUrl: '/starchart/planets/zariman.webp',
    rotationSpeed: 0,
    axialTilt: 0,
    atmosphereColor: '#5eead4',
    atmosphereIntensity: 0.65,
    realm: 'special',
  },
];

// Authentic Top-Right Warframe Navigation Mode Switchers (NOT floating in space!)
export const STAR_CHART_EXTERNAL_REALMS: readonly StarChartExternalRealmDef[] = [
  {
    key: 'Duviri',
    en: 'Duviri',
    zh: '双衍王境',
    shortEn: 'Duviri',
    shortZh: '双衍王境',
    iconUrl: '/starchart/planets/duviri.webp',
    cardArtUrl: '/starchart/nav-duviri.webp',
  },
  {
    key: 'Veil',
    en: 'Railjack · Proxima',
    zh: '九重天 · 比邻星',
    shortEn: 'Railjack',
    shortZh: '九重天',
    iconUrl: '/starchart/planets/veil.webp',
    cardArtUrl: '/starchart/nav-railjack.webp',
  },
  {
    key: 'Hollvania',
    en: '1999 · Höllvania',
    zh: '1999 · 霍瓦尼亚',
    shortEn: '1999',
    shortZh: '1999',
    iconUrl: '/syndicates/HexSyndicate.png',
    cardArtUrl: '/syndicates/HexSyndicate.png',
  },
];

export const STAR_CHART_PLANET_BY_KEY = new Map(STAR_CHART_PLANETS.map(p => [p.key, p]));

export function normalizeStarChartPlanetKey(planetKey: string | null): string | null {
  if (!planetKey) return null;
  // In Warframe, Sanctum Anatomica / Entrati Labs / Dark Refractory live inside Deimos, Zariman Ten Zero maps to Zariman, Eris Mortem to Eris, FORNAX/Perita to Tau
  if (planetKey === 'Entrati Labs' || planetKey === 'Dark Refractory, Deimos') return 'Deimos';
  if (planetKey === 'Zariman Ten Zero') return 'Zariman';
  if (planetKey === 'Eris Mortem') return 'Eris';
  if (planetKey === 'FORNAX' || planetKey === 'Fornax' || planetKey === 'Perita') return 'Tau';
  return planetKey;
}

// Canonical Warframe Star Chart Junction connections
export const STAR_CHART_JUNCTIONS: readonly (readonly [string, string])[] = [
  ['Earth', 'Venus'],
  ['Venus', 'Mercury'],
  ['Earth', 'Lua'],
  ['Earth', 'Mars'],
  ['Mars', 'Phobos'],
  ['Mars', 'Deimos'],
  ['Mars', 'Ceres'],
  ['Ceres', 'Jupiter'],
  ['Jupiter', 'Europa'],
  ['Jupiter', 'Saturn'],
  ['Saturn', 'Uranus'],
  ['Uranus', 'Neptune'],
  ['Neptune', 'Pluto'],
  ['Pluto', 'Eris'],
  ['Pluto', 'Sedna'],
  ['Phobos', 'Void'],
  ['Europa', 'Void'],
  ['Neptune', 'Void'],
  ['Sedna', 'Void'],
  ['Earth', 'Zariman'],
  ['Sedna', 'Kuva Fortress'],
];

export type Camera3DPose = {
  camX: number;
  camY: number;
  camZ: number;
  lookX: number;
  lookY: number;
  lookZ: number;
};

/**
 * Computes the exact 3D camera pose when flying into a clicked planet so the rotating
 * 3D planet fills ~52% of the viewport height (exact StarChartEarthU32.jpg framing).
 */
export function computePlanetFocusPose3D(
  planet: StarChartPlanetDef,
  inspectorPinned: boolean,
): Camera3DPose {
  const fovRad = (STAR_CHART_3D_OVERVIEW.fov * Math.PI) / 180;
  // Distance so 2*radius occupies ~60% of viewport vertical height (matching real game frame_037 & frame_096):
  const dist = planet.radius3d / (0.6 * Math.tan(fovRad / 2));
  const camYOffset = planet.radius3d * 0.24;
  const camZOffset = Math.sqrt(Math.max(1, dist * dist - camYOffset * camYOffset));
  // Gently shift look target slightly right when a mission card is pinned on the right so globe stays centered-left
  const xShift = inspectorPinned ? planet.radius3d * 0.58 : 0;
  return {
    camX: planet.x + xShift,
    camY: planet.y + camYOffset,
    camZ: planet.z + camZOffset,
    lookX: planet.x + xShift,
    lookY: planet.y,
    lookZ: planet.z,
  };
}

export const STAR_CHART_PAN_LIMIT_X = 38;
export const STAR_CHART_PAN_LIMIT_Z = 28;

export function computeCursorZoomPan(input: {
  currentPanX: number;
  currentPanZ: number;
  worldBeforeX: number;
  worldBeforeZ: number;
  worldAfterX: number;
  worldAfterZ: number;
  nextZoom: number;
  zoomingOut: boolean;
}): { panX: number; panZ: number } {
  let panX = input.currentPanX + (input.worldBeforeX - input.worldAfterX);
  let panZ = input.currentPanZ + (input.worldBeforeZ - input.worldAfterZ);

  if (input.zoomingOut && input.nextZoom >= 1.02) {
    const recenter = Math.min(1, (input.nextZoom - 1.02) / 0.34);
    const keep = 1 - recenter * 0.55;
    panX *= keep;
    panZ *= keep;
  }

  return {
    panX: Math.max(-STAR_CHART_PAN_LIMIT_X, Math.min(STAR_CHART_PAN_LIMIT_X, panX)),
    panZ: Math.max(-STAR_CHART_PAN_LIMIT_Z, Math.min(STAR_CHART_PAN_LIMIT_Z, panZ)),
  };
}

export function planetLevelRange(
  planetKey: string,
  worldNodes: LocationData | null,
): { minLevel: number; maxLevel: number } | null {
  if (!worldNodes?.nodes) return null;
  const regularMins: number[] = [];
  const regularMaxes: number[] = [];
  const allMins: number[] = [];
  const allMaxes: number[] = [];

  for (const [nodeId, entry] of Object.entries(worldNodes.nodes)) {
    if (
      nodeId.startsWith('CrewBattleNode') ||
      nodeId.startsWith('PvpNode') ||
      nodeId.startsWith('ClanNode')
    ) {
      continue;
    }
    const p = entry.planet || '';
    const matches =
      p === planetKey ||
      (planetKey === 'Zariman' && p === 'Zariman Ten Zero') ||
      (planetKey === 'Deimos' && (p === 'Entrati Labs' || p === 'Dark Refractory, Deimos')) ||
      (planetKey === 'Eris' && p === 'Eris Mortem') ||
      (planetKey === 'Tau' && (p === 'FORNAX' || p === 'Fornax' || p === 'Perita'));
    if (!matches) continue;
    const mType = entry.missionType ?? '';
    if (
      mType === 'MT_JUNCTION' ||
      mType === 'MT_PVP' ||
      mType === 'MT_HUB' ||
      mType === 'Junction' ||
      mType === 'Relay' ||
      mType === 'Free Roam' ||
      mType === 'Skirmish' ||
      mType === 'Ancient Retribution'
    ) {
      continue;
    }
    const lo = entry.minLevel;
    const hi = entry.maxLevel;
    if (typeof lo !== 'number' || typeof hi !== 'number' || lo <= 0 || hi < lo) continue;
    allMins.push(lo);
    allMaxes.push(hi);
    if (lo <= 65 && hi <= 80) {
      regularMins.push(lo);
      regularMaxes.push(hi);
    }
  }

  if (regularMins.length > 0) {
    return {
      minLevel: Math.min(...regularMins),
      maxLevel: Math.max(...regularMaxes),
    };
  }
  if (allMins.length > 0) {
    return {
      minLevel: Math.min(...allMins),
      maxLevel: Math.max(...allMaxes),
    };
  }
  return null;
}

export type PlanetNodeKind =
  | 'assassination'
  | 'bounty'
  | 'railjack'
  | 'mission'
  | 'relic'
  | 'ambient'
  | 'junction'
  | 'relay'
  | 'landscape';

export type NodeMissionDetail = {
  key: string;
  nodeRaw: string;
  rotation: string | null;
  chance: number | null;
  itemIds: string[];
};

export type PlanetLiveFissureMeta = {
  tier: string;
  missionType: string;
  steelPath: boolean;
  expiry: string;
  relicNames: string[];
  itemIds: string[];
};

export type PlanetLiveInvasionMeta = {
  faction: string;
  progressPercent: number | null;
};

export type PlanetMapNode3D = {
  id: string;
  solId?: string;
  // 3D local position relative to the planet center (in multiples of planet.radius3d)
  lx: number;
  ly: number;
  lz: number;
  active: boolean;
  kind: PlanetNodeKind;
  nameRaw: string;
  missionType?: string;
  faction?: string;
  minLevel?: number;
  maxLevel?: number;
  tileset?: string;
  targetPlanetKey?: string;
  subMissions: NodeMissionDetail[];
  bestChance: number | null;
  rotations: string[];
  itemIds: string[];
  checkedCount: number;
  allChecked: boolean;
  relicNames?: string[];
  liveFissure?: PlanetLiveFissureMeta | null;
  liveInvasion?: PlanetLiveInvasionMeta | null;
};

export type DamageTipIcon = {
  key: string;
  iconUrl: string;
  en: string;
  zh: string;
};

export type FactionVisualProfile = {
  factionKey:
    | 'grineer'
    | 'corpus'
    | 'infested'
    | 'orokin'
    | 'murmur'
    | 'tenno'
    | 'sentient'
    | 'crossfire'
    | 'duviri'
    | 'scaldra'
    | 'techrot'
    | 'anarch';
  factionLabel: string;
  emblemUrl: string;
  bannerUrl: string;
  recommendedDamage: readonly DamageTipIcon[];
};

const DMG_ICON: Record<string, DamageTipIcon> = {
  impact: { key: 'impact', iconUrl: '/starchart/damage/impact.png', en: 'Impact', zh: '冲击' },
  puncture: { key: 'puncture', iconUrl: '/starchart/damage/puncture.png', en: 'Puncture', zh: '穿刺' },
  slash: { key: 'slash', iconUrl: '/starchart/damage/slash.png', en: 'Slash', zh: '切割' },
  heat: { key: 'heat', iconUrl: '/starchart/damage/heat.png', en: 'Heat', zh: '火焰' },
  cold: { key: 'cold', iconUrl: '/starchart/damage/cold.png', en: 'Cold', zh: '冰冻' },
  electricity: { key: 'electricity', iconUrl: '/starchart/damage/electricity.png', en: 'Electricity', zh: '电击' },
  toxin: { key: 'toxin', iconUrl: '/starchart/damage/toxin.png', en: 'Toxin', zh: '毒素' },
  corrosive: { key: 'corrosive', iconUrl: '/starchart/damage/corrosive.png', en: 'Corrosive', zh: '腐蚀' },
  viral: { key: 'viral', iconUrl: '/starchart/damage/viral.png', en: 'Viral', zh: '病毒' },
  magnetic: { key: 'magnetic', iconUrl: '/starchart/damage/magnetic.png', en: 'Magnetic', zh: '磁力' },
  radiation: { key: 'radiation', iconUrl: '/starchart/damage/radiation.png', en: 'Radiation', zh: '辐射' },
  blast: { key: 'blast', iconUrl: '/starchart/damage/blast.png', en: 'Blast', zh: '爆炸' },
  gas: { key: 'gas', iconUrl: '/starchart/damage/gas.png', en: 'Gas', zh: '毒气' },
};

export function factionVisualProfile(
  faction?: string,
  planetKey?: string,
  tileset?: string,
): FactionVisualProfile {
  const f = (faction ?? '').toLowerCase();
  const p = (planetKey ?? '').toLowerCase();
  const t = (tileset ?? '').toLowerCase();

  if (f.includes('tenno')) {
    return {
      factionKey: 'tenno',
      factionLabel: 'TENNO',
      emblemUrl: '/reference/ui/tenno.webp',
      bannerUrl: '/starchart/banners/orokin.webp',
      recommendedDamage: [],
    };
  }

  if (f.includes('murmur') || t.includes('entrati') || t.includes('lab')) {
    return {
      factionKey: 'murmur',
      factionLabel: 'THE MURMUR',
      emblemUrl: '/starchart/factions/murmur.png',
      bannerUrl: '/starchart/banners/deimos.webp',
      recommendedDamage: [DMG_ICON.electricity, DMG_ICON.radiation],
    };
  }

  if (f.includes('crossfire')) {
    return {
      factionKey: 'crossfire',
      factionLabel: p === 'zariman' ? 'ZARIMAN · CROSSFIRE' : 'CROSSFIRE',
      emblemUrl: p === 'zariman' ? '/syndicates/ZarimanSyndicate.png' : '/starchart/factions/orokin.svg',
      bannerUrl: '/starchart/banners/orokin.webp',
      recommendedDamage: [DMG_ICON.corrosive, DMG_ICON.magnetic],
    };
  }

  if (f.includes('sentient')) {
    return {
      factionKey: 'sentient',
      factionLabel: 'SENTIENT',
      emblemUrl: '/starchart/factions/orokin.svg',
      bannerUrl: '/starchart/banners/lua.webp',
      recommendedDamage: [DMG_ICON.corrosive, DMG_ICON.cold],
    };
  }

  if (f.includes('duviri') || (!f && p === 'duviri')) {
    return {
      factionKey: 'duviri',
      factionLabel: 'DUVIRI',
      emblemUrl: '/reference/ui/duviriExperience.png',
      bannerUrl: '/starchart/banners/orokin.webp',
      recommendedDamage: [DMG_ICON.viral, DMG_ICON.slash],
    };
  }

  if (f.includes('scaldra')) {
    return {
      factionKey: 'scaldra',
      factionLabel: 'SCALDRA',
      emblemUrl: '/starchart/factions/grineer.svg',
      bannerUrl: '/starchart/banners/grineer-forest.webp',
      recommendedDamage: [DMG_ICON.corrosive, DMG_ICON.gas],
    };
  }

  if (f.includes('techrot')) {
    return {
      factionKey: 'techrot',
      factionLabel: 'TECHROT',
      emblemUrl: '/starchart/factions/infested.svg',
      bannerUrl: '/starchart/banners/infested.webp',
      recommendedDamage: [DMG_ICON.gas, DMG_ICON.magnetic],
    };
  }

  if (f.includes('anarch')) {
    return {
      factionKey: 'anarch',
      factionLabel: 'ANARCH',
      emblemUrl: '/starchart/factions/murmur.png',
      bannerUrl: '/starchart/banners/deimos.webp',
      recommendedDamage: [DMG_ICON.electricity, DMG_ICON.radiation],
    };
  }

  if (f.includes('corpus') || (!f && (p === 'venus' || p === 'jupiter' || p === 'europa' || p === 'neptune' || p === 'pluto' || p === 'phobos'))) {
    const bannerUrl = t.includes('ship') || p === 'phobos' || p === 'neptune' || p === 'pluto'
      ? '/starchart/banners/corpus-ship.webp'
      : '/starchart/banners/corpus.webp';
    return {
      factionKey: 'corpus',
      factionLabel: 'CORPUS',
      emblemUrl: '/starchart/factions/corpus.svg',
      bannerUrl,
      recommendedDamage: [DMG_ICON.puncture, DMG_ICON.magnetic],
    };
  }

  if (f.includes('infest') || (!f && (p === 'deimos' || p === 'eris'))) {
    const isDeimos = p === 'deimos' || t.includes('deimos');
    return {
      factionKey: 'infested',
      factionLabel: isDeimos ? 'INFESTED · DEIMOS' : 'INFESTED',
      emblemUrl: '/starchart/factions/infested.svg',
      bannerUrl: isDeimos ? '/starchart/banners/deimos.webp' : '/starchart/banners/infested.webp',
      recommendedDamage: isDeimos ? [DMG_ICON.blast, DMG_ICON.gas] : [DMG_ICON.slash, DMG_ICON.heat],
    };
  }

  if (f.includes('orokin') || f.includes('corrupt') || (!f && (p === 'void' || p === 'lua' || p === 'zariman'))) {
    return {
      factionKey: 'orokin',
      factionLabel: 'OROKIN',
      emblemUrl: '/starchart/factions/orokin.svg',
      bannerUrl: p === 'lua' ? '/starchart/banners/lua.webp' : '/starchart/banners/orokin.webp',
      recommendedDamage: [DMG_ICON.puncture, DMG_ICON.viral],
    };
  }

  const bannerUrl =
    p === 'kuva fortress' || t.includes('kuva')
      ? '/starchart/banners/kuva.webp'
      : p === 'earth' || t.includes('forest')
        ? '/starchart/banners/grineer-forest.webp'
        : '/starchart/banners/grineer.webp';

  return {
    factionKey: 'grineer',
    factionLabel: p === 'kuva fortress' ? 'KUVA GRINEER' : 'GRINEER',
    emblemUrl: '/starchart/factions/grineer.svg',
    bannerUrl,
    recommendedDamage: [DMG_ICON.impact, DMG_ICON.corrosive],
  };
}

export type DuviriMoodKey = 'fear' | 'joy' | 'anger' | 'envy' | 'sorrow';

export const DUVIRI_MOOD_ORDER: readonly DuviriMoodKey[] = ['fear', 'joy', 'anger', 'envy', 'sorrow'];

export type DuviriMoodProfile = {
  key: DuviriMoodKey;
  zh: string;
  en: string;
  courtierZh: string;
  courtierEn: string;
  accentColor: string;
  buttonArtUrl: string;
  bannerUrl: string;
  damageIcon: DamageTipIcon;
  kullervoAvailable: boolean;
  archarborAvailable: boolean;
};

const DUVIRI_MOOD_PROFILES: Record<DuviriMoodKey, DuviriMoodProfile> = {
  joy: {
    key: 'joy',
    zh: '喜悦',
    en: 'Joy',
    courtierZh: '玛蒂拉',
    courtierEn: 'Mathila',
    accentColor: '#e8c86e',
    buttonArtUrl: '/starchart/nav-duviri-joy.webp',
    bannerUrl: '/starchart/banners/duviri-joy.webp',
    damageIcon: DMG_ICON.radiation,
    kullervoAvailable: false,
    archarborAvailable: true,
  },
  anger: {
    key: 'anger',
    zh: '愤怒',
    en: 'Anger',
    courtierZh: '洛顿',
    courtierEn: 'Lodun',
    accentColor: '#e86848',
    buttonArtUrl: '/starchart/nav-duviri-anger.webp',
    bannerUrl: '/starchart/banners/duviri-anger.webp',
    damageIcon: DMG_ICON.heat,
    kullervoAvailable: true,
    archarborAvailable: false,
  },
  envy: {
    key: 'envy',
    zh: '嫉妒',
    en: 'Envy',
    courtierZh: '邦巴斯汀',
    courtierEn: 'Bombastine',
    accentColor: '#76c864',
    buttonArtUrl: '/starchart/nav-duviri-envy.webp',
    bannerUrl: '/starchart/banners/duviri-envy.webp',
    damageIcon: DMG_ICON.toxin,
    kullervoAvailable: false,
    archarborAvailable: true,
  },
  sorrow: {
    key: 'sorrow',
    zh: '悲伤',
    en: 'Sorrow',
    courtierZh: '露西妮亚',
    courtierEn: 'Luscinia',
    accentColor: '#9eb4c4',
    buttonArtUrl: '/starchart/nav-duviri-sorrow.webp',
    bannerUrl: '/starchart/banners/duviri-sorrow.webp',
    damageIcon: DMG_ICON.cold,
    kullervoAvailable: true,
    archarborAvailable: true,
  },
  fear: {
    key: 'fear',
    zh: '恐惧',
    en: 'Fear',
    courtierZh: '赛瑟尔',
    courtierEn: 'Sythel',
    accentColor: '#5ec8e8',
    buttonArtUrl: '/starchart/nav-duviri-fear.webp',
    bannerUrl: '/starchart/banners/duviri-fear.webp',
    damageIcon: DMG_ICON.electricity,
    kullervoAvailable: true,
    archarborAvailable: false,
  },
};

export function normalizeDuviriMood(mood: string): DuviriMoodKey {
  const m = mood.toLowerCase();
  if (m === 'joy' || m === 'anger' || m === 'envy' || m === 'sorrow' || m === 'fear') return m;
  return 'fear';
}

export function duviriMoodProfile(mood: string): DuviriMoodProfile {
  return DUVIRI_MOOD_PROFILES[normalizeDuviriMood(mood)];
}

export type DuviriSpiralGate = {
  gateKey: 'kullervo' | 'archarbor';
  allowedMoods: readonly DuviriMoodKey[];
  islandZh: string;
  islandEn: string;
  noteZh: string;
  noteEn: string;
};

export const DUVIRI_KULLERVO_GATE: DuviriSpiralGate = {
  gateKey: 'kullervo',
  allowedMoods: ['anger', 'sorrow', 'fear'],
  islandZh: '库勒沃的牢房',
  islandEn: "Kullervo's Hold",
  noteZh: '仅愤怒 / 悲伤 / 恐惧心旋出现',
  noteEn: 'Anger / Sorrow / Fear spirals only',
};

export const DUVIRI_ARCHARBOR_GATE: DuviriSpiralGate = {
  gateKey: 'archarbor',
  allowedMoods: ['joy', 'envy', 'sorrow'],
  islandZh: '阿克港谜题岛',
  islandEn: 'Archarbor Puzzle',
  noteZh: '阿克港仅喜悦 / 嫉妒 / 悲伤出现',
  noteEn: 'Archarbor spawns in Joy / Envy / Sorrow',
};

export function classifyDuviriItemGate(itemId: string, nodeRaw = ''): DuviriSpiralGate | null {
  const leaf = itemId.split('/').at(-1) ?? itemId;
  if (
    /^PaxDuviricus/i.test(leaf) ||
    /^DuviriKullervoDropItem$/i.test(leaf) ||
    /kullervo/i.test(nodeRaw)
  ) {
    return DUVIRI_KULLERVO_GATE;
  }
  if (
    /^DaxDuviriAsymmetricalLongBow/i.test(leaf) ||
    /^DuviriPuzzleItem$/i.test(leaf) ||
    /archarbor|enigma/i.test(nodeRaw)
  ) {
    return DUVIRI_ARCHARBOR_GATE;
  }
  return null;
}

export type DuviriGateStatus = {
  gate: DuviriSpiralGate;
  availableNow: boolean;
  waitMs: number;
  nextOpenMood: DuviriMoodKey;
};

const DUVIRI_STEP_MS = 7200000;

export function evaluateDuviriGate(
  gate: DuviriSpiralGate,
  currentMood: DuviriMoodKey,
  expiryIso: string,
  nowMs: number,
): DuviriGateStatus {
  if (gate.allowedMoods.includes(currentMood)) {
    return {
      gate,
      availableNow: true,
      waitMs: 0,
      nextOpenMood: currentMood,
    };
  }
  const curIdx = DUVIRI_MOOD_ORDER.indexOf(currentMood);
  const remCurrent = Math.max(0, new Date(expiryIso).getTime() - nowMs);
  for (let step = 1; step <= DUVIRI_MOOD_ORDER.length; step++) {
    const candidate = DUVIRI_MOOD_ORDER[(curIdx + step) % DUVIRI_MOOD_ORDER.length];
    if (gate.allowedMoods.includes(candidate)) {
      return {
        gate,
        availableNow: false,
        waitMs: remCurrent + (step - 1) * DUVIRI_STEP_MS,
        nextOpenMood: candidate,
      };
    }
  }
  return {
    gate,
    availableNow: false,
    waitMs: remCurrent,
    nextOpenMood: gate.allowedMoods[0],
  };
}

export function formatSpiralDuration(ms: number, en: boolean): string {
  const totalMin = Math.max(0, Math.ceil(ms / 60000));
  if (totalMin < 1) return en ? '<1m' : '<1分';
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h <= 0) return en ? `${m}m` : `${m}分`;
  if (m === 0) return en ? `${h}h` : `${h}小时`;
  return en ? `${h}h ${m}m` : `${h}小时${m}分`;
}

export type PlanetMapEdge3D = {
  id: string;
  from: string;
  to: string;
  active: boolean;
  junction?: boolean;
};

export type PlanetNodeMap3D = {
  planetKey: string;
  nodes: PlanetMapNode3D[];
  edges: PlanetMapEdge3D[];
  // Planet-wide resource drops shown via Warframe's bottom-right Resource Drones drawer (NOT fake space nodes!)
  planetPoolItemIds: string[];
};

const PLANET_ICON_BY_KEY: Record<string, string> = {
  Mercury: '/starchart/planets/mercury.webp',
  Venus: '/starchart/planets/venus.webp',
  Earth: '/starchart/planets/earth.webp',
  Lua: '/starchart/planets/lua.webp',
  Mars: '/starchart/planets/mars.webp',
  Phobos: '/starchart/planets/phobos.webp',
  Deimos: '/starchart/planets/deimos.webp',
  'Entrati Labs': '/starchart/planets/deimos.webp',
  Ceres: '/starchart/planets/ceres.webp',
  Jupiter: '/starchart/planets/jupiter.webp',
  Europa: '/starchart/planets/europa.webp',
  Saturn: '/starchart/planets/saturn.webp',
  Uranus: '/starchart/planets/uranus.webp',
  Neptune: '/starchart/planets/neptune.webp',
  Pluto: '/starchart/planets/pluto.webp',
  Sedna: '/starchart/planets/sedna.webp',
  Eris: '/starchart/planets/eris.webp',
  Void: '/starchart/planets/void.webp',
  'Kuva Fortress': '/starchart/planets/kuva-fortress.webp',
  Zariman: '/starchart/planets/zariman.webp',
  Duviri: '/starchart/planets/duviri.webp',
  Veil: '/starchart/planets/veil.webp',
  Hollvania: '/syndicates/HexSyndicate.png',
};

export function planetIconPath(planetKey: string | null | undefined): string | null {
  if (!planetKey) return null;
  return PLANET_ICON_BY_KEY[planetKey] ?? null;
}

export function relicEraIconPath(eraOrName: string | null | undefined): string {
  const lower = (eraOrName ?? '').toLowerCase();
  if (lower.startsWith('lith')) return '/reference/relics/RelicLithA.png';
  if (lower.startsWith('meso')) return '/reference/relics/RelicMesoA.png';
  if (lower.startsWith('neo')) return '/reference/relics/RelicNeoA.png';
  if (lower.startsWith('axi')) return '/reference/relics/RelicAxiA.png';
  if (lower.startsWith('requiem') || lower.startsWith('vanguard')) return '/reference/relics/RelicImmortalA.png';
  return '/reference/ui/fissure.webp';
}

export function stationIconPath(stationKey: string, liveKind?: string | null): string {
  if (stationKey === 'resurgence:aya' || liveKind === 'resurgence') return '/reference/ui/aya.webp';
  if (stationKey === 'relic:owned' || liveKind === 'fissure') return '/starchart/nodes/fissure.png';
  if (stationKey === 'vaulted:prime') return '/reference/ui/prime.png';
  if (stationKey === 'prep:invasion' || liveKind === 'invasion') return '/reference/ui/warning.png';
  if (liveKind === 'bounty') return '/reference/bounties/bounty.png';
  if (stationKey === 'prep:market' || stationKey === 'prep:weapon-bp') return '/reference/ui/market.png';
  if (stationKey === 'prep:dojo') return '/reference/ui/build.png';
  if (stationKey === 'prep:arbitration') return '/reference/ui/SteelEssence.webp';
  if (stationKey === 'prep:baro' || liveKind === 'baro') return '/reference/ui/ducats.png';
  if (stationKey === 'prep:syndicate' || stationKey === 'prep:vendor') return '/reference/ui/standing.svg';
  if (stationKey === 'prep:quest') return '/reference/ui/book.png';
  if (stationKey === 'prep:companion') return '/reference/ui/companion.png';
  if (stationKey === 'prep:pvp') return '/reference/ui/miscGame.png';
  return '/reference/ui/miscGame.png';
}

export function missionIconPath(kind: PlanetNodeKind, rawOrType: string): string | null {
  if (kind === 'relic') return '/reference/ui/fissure.webp';
  if (kind === 'assassination') return '/reference/bounties/mission-assassination.png';
  const lower = rawOrType.toLowerCase();
  if (lower.includes('assassination') || lower.includes('assassinate')) return '/reference/bounties/mission-assassination.png';
  if (lower.includes('void cascade')) return '/reference/bounties/mission-void-cascade.png';
  if (lower.includes('void flood')) return '/reference/bounties/mission-void-flood.png';
  if (lower.includes('void armageddon')) return '/reference/bounties/mission-void-armageddon.png';
  if (lower.includes('mirror defense')) return '/reference/bounties/mission-mirror-defense.png';
  if (lower.includes('mobile defense')) return '/reference/bounties/mission-mobile-defense.png';
  if (lower.includes('defense')) return '/reference/bounties/mission-defense.png';
  if (lower.includes('survival')) return '/reference/bounties/mission-survival.png';
  if (lower.includes('disruption')) return '/reference/bounties/mission-disruption.png';
  if (lower.includes('exterminat')) return '/reference/bounties/mission-extermination.png';
  if (lower.includes('capture')) return '/reference/bounties/mission-capture.png';
  if (lower.includes('spy')) return '/reference/bounties/mission-spy.png';
  if (lower.includes('alchemy')) return '/reference/bounties/mission-alchemy.png';
  if (lower.includes('hell-scrub')) return '/reference/bounties/mission-hell-scrub.png';
  if (lower.includes('legacyte')) return '/reference/bounties/mission-legacyte-harvest.png';
  return null;
}

/**
 * Extracts canonical mission node base name so multiple rotations / bounty tiers on the
 * same real in-game location (e.g. Cetus Bounty Rot A/B/C) collapse into ONE real node!
 */
export function canonicalMissionBaseKey(nodeRaw: string): { baseLower: string; displayRaw: string } {
  const afterSlash = nodeRaw.includes('/') ? nodeRaw.split('/').slice(1).join('/') : nodeRaw;
  const lower = afterSlash.toLowerCase();
  if (lower.includes('cetus') || lower.includes('plains of eidolon')) {
    return { baseLower: 'cetus', displayRaw: 'Earth/Cetus' };
  }
  if (lower.includes('orb vallis') || lower.includes('profit-taker') || lower.includes('fortuna')) {
    return { baseLower: 'orb vallis', displayRaw: 'Venus/Orb Vallis' };
  }
  if (lower.includes('cambion drift') || lower.includes('isolation vault') || lower.includes('necralisk')) {
    return { baseLower: 'cambion drift', displayRaw: 'Deimos/Cambion Drift' };
  }
  if (lower.includes('sanctum anatomica') || lower.includes('cavia') || lower.includes('entrati') || lower.includes('sanctum')) {
    return { baseLower: 'sanctum anatomica', displayRaw: 'Deimos/Sanctum Anatomica' };
  }
  if (lower.includes('chrysalith') || lower.includes('zariman bounty')) {
    return { baseLower: 'chrysalith', displayRaw: 'Zariman/Chrysalith' };
  }
  const stripped = afterSlash.replace(/\s*\([^)]*\)\s*/g, '').trim();
  return { baseLower: stripped.toLowerCase(), displayRaw: nodeRaw };
}

function classifyMissionKind(nodeRaw: string, isRelic: boolean): PlanetNodeKind {
  if (isRelic) return 'relic';
  const raw = nodeRaw.toLowerCase();
  if (raw.includes('assassination') || raw.includes('assassinate')) return 'assassination';
  if (
    raw.includes('bounty') ||
    raw.includes('profit-taker') ||
    raw.includes('isolation vault') ||
    raw.includes('cetus') ||
    raw.includes('orb vallis') ||
    raw.includes('cambion drift') ||
    raw.includes('plains of eidolon')
  ) {
    return 'landscape';
  }
  if (raw.includes('skirmish') || raw.includes('volatile') || raw.includes('orphix') || raw.includes('proxima')) {
    return 'railjack';
  }
  return 'mission';
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

// Convert (latDeg, lonDeg) on the front-facing hemisphere into local 3D coordinates hugging the sphere surface
function sphericalSurfacePos(latDeg: number, lonDeg: number, radialMult = 1.03): { lx: number; ly: number; lz: number } {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  return {
    lx: Math.cos(lat) * Math.sin(lon) * radialMult,
    ly: Math.sin(lat) * radialMult,
    lz: Math.cos(lat) * Math.cos(lon) * radialMult,
  };
}

// Well-spaced authentic Warframe globe surface slots (lat, lon in degrees) matching StarChartEarthU32.jpg
const SURFACE_SLOTS: readonly (readonly [number, number])[] = [
  [26, -34],   // upper-left globe face (like Mariana / Cetus)
  [24, 28],    // upper-right globe face (like Eurasia / Plains)
  [-24, -36],  // lower-left globe face (like Lith / Cambria)
  [-20, 34],   // lower-right globe face (like Tikal / Oro)
  [4, -8],     // center face (like Mantle)
  [44, 2],     // high north face
  [-42, 4],    // south face
  [6, 48],     // mid-right rim (like Cervantes / Everest)
  [8, -50],    // mid-left rim (like E Prime)
  [-36, 46],   // south-east rim (like Pacific)
  [38, -44],   // north-west rim (like Strata Relay)
  [-6, 22],    // inner-right face
  [-8, -28],   // inner-left face
];

export type PlanetLiveFissureInput = {
  nodeId?: string;
  node: string;
  planet: string;
  missionType: string;
  tier: string;
  steelPath: boolean;
  expiry: string;
  relicNames: string[];
  itemIds: string[];
};

export function isOriginStarChartWorldNode(
  id: string,
  entry: {
    planet?: string;
    name?: string;
    missionType?: string;
    minLevel?: number;
    maxLevel?: number;
  },
): boolean {
  if (id.startsWith('CrewBattleNode')) return false;
  if (id.startsWith('PvpNode')) return false;
  if (id.endsWith('Junction')) return false;
  if (id.startsWith('EventNode') && id !== 'EventNode763') return false;
  const p = entry.planet || '';
  if (/\bproxima\b/i.test(p)) return false;
  const name = (entry.name || '').trim();
  if (!name || /^SolNode\d+$/i.test(name)) return false;
  if (RAILJACK_NODE_NAMES.has(name.toLowerCase())) return false;
  const mType = entry.missionType ?? '';
  if (
    mType === 'Ancient Retribution' ||
    mType === 'Unknown' ||
    mType === 'Conclave' ||
    mType === 'MT_JUNCTION' ||
    mType === 'Junction' ||
    mType === 'Skirmish' ||
    mType === 'Volatile' ||
    mType === 'Orphix'
  ) {
    return false;
  }
  // Exclude defunct Star Chart 2.0 SolNodes removed from the live map (no level range and not a hub/relay)
  if (
    id.startsWith('SolNode') &&
    entry.minLevel == null &&
    entry.maxLevel == null &&
    mType !== 'Relay' &&
    mType !== 'MT_PVP'
  ) {
    return false;
  }
  return true;
}

const SOL_MISSION_TYPE_MAP: Readonly<Record<string, string>> = {
  MT_ASSASSINATION: 'Assassination',
  MT_ARENA: 'Arena',
  MT_LANDSCAPE: 'Free Roam',
  MT_OFFERING: 'Shrine Defense',
  MT_ENDLESS_CAPTURE: 'Legacyte Harvest',
  MT_ENDLESS_EXTERMINATION: 'Sanctuary Onslaught',
  MT_PVPVE: 'Faceoff',
  MT_DESCENT: 'Descent',
  MT_PVP: 'Relay',
};

function normalizeSolMissionType(raw?: string): string {
  if (!raw) return '';
  return SOL_MISSION_TYPE_MAP[raw] ?? raw;
}

export function buildPlanetNodeMap3D(input: {
  planetKey: string;
  stops: readonly WorkflowStopNode[];
  worldNodes: LocationData | null;
  checkedSet: ReadonlySet<string>;
  liveFissures?: readonly PlanetLiveFissureInput[];
}): PlanetNodeMap3D {
  const { planetKey, stops, worldNodes, checkedSet, liveFissures = [] } = input;
  const planetDef = STAR_CHART_PLANET_BY_KEY.get(planetKey);

  const nodes: PlanetMapNode3D[] = [];
  const edges: PlanetMapEdge3D[] = [];
  const planetPoolSet = new Set<string>();

  // 1. Collect all real Origin System missions on this planet (merging Deimos + Entrati Labs) & separate planet resource pools
  const rawMissions: WorkflowStopMission[] = [];
  for (const s of stops) {
    for (const m of s.missions) {
      if (m.isPlanetPool) {
        for (const id of m.itemIds) planetPoolSet.add(id);
      } else if (!isRailjackLocation(m.nodeRaw)) {
        rawMissions.push(m);
      }
    }
  }

  // Deduplicate missions sharing the same real Star Chart node (e.g. Cetus Rot A/B/C -> ONE single Cetus node!)
  const mergedByBase = new Map<
    string,
    {
      baseLower: string;
      displayRaw: string;
      isRelic: boolean;
      subMissions: NodeMissionDetail[];
      itemIdSet: Set<string>;
      relicNameSet: Set<string>;
      rotations: Set<string>;
      bestChance: number | null;
      liveInvasion: PlanetLiveInvasionMeta | null;
    }
  >();

  for (const m of rawMissions) {
    const { baseLower, displayRaw } = canonicalMissionBaseKey(m.nodeRaw);
    let grp = mergedByBase.get(baseLower);
    if (!grp) {
      grp = {
        baseLower,
        displayRaw,
        isRelic: Boolean(m.relicName),
        subMissions: [],
        itemIdSet: new Set<string>(),
        relicNameSet: new Set<string>(),
        rotations: new Set<string>(),
        bestChance: m.bestChance,
        liveInvasion: null,
      };
      mergedByBase.set(baseLower, grp);
    }
    grp.subMissions.push({
      key: m.key,
      nodeRaw: m.nodeRaw,
      rotation: m.rotation,
      chance: m.bestChance,
      itemIds: m.itemIds,
    });
    for (const id of m.itemIds) grp.itemIdSet.add(id);
    if (m.relicName) grp.relicNameSet.add(m.relicName);
    if (m.rotation) grp.rotations.add(m.rotation);
    if (m.bestChance !== null && (grp.bestChance === null || m.bestChance > grp.bestChance)) {
      grp.bestChance = m.bestChance;
    }
    if (m.liveKind === 'invasion' && !grp.liveInvasion) {
      grp.liveInvasion = {
        faction: m.liveMeta?.faction ?? '',
        progressPercent: m.liveMeta?.progressPercent ?? null,
      };
    }
  }

  // 2. Load real SolNodes for this planet from world-nodes.json
  const planetSolRecords: {
    id: string;
    name: string;
    lower: string;
    missionType: string;
    faction: string;
    minLevel?: number;
    maxLevel?: number;
    tileset?: string;
    nextNodes: string[];
  }[] = [];

  if (worldNodes?.nodes) {
    // Prefer canonical *HUB entries before legacy SolNode duplicates (e.g. VenusHUB over SolNode239)
    const sortedEntries = Object.entries(worldNodes.nodes).sort(([aId], [bId]) => {
      const aHub = /hub/i.test(aId) ? 0 : 1;
      const bHub = /hub/i.test(bId) ? 0 : 1;
      return aHub - bHub;
    });
    const seen = new Set<string>();
    for (const [id, entry] of sortedEntries) {
      if (!isOriginStarChartWorldNode(id, entry)) continue;
      const p = entry.planet || '';
      const matchesPlanet =
        p === planetKey ||
        (planetKey === 'Zariman' && p === 'Zariman Ten Zero') ||
        (planetKey === 'Deimos' && (p === 'Entrati Labs' || p === 'Dark Refractory, Deimos')) ||
        (planetKey === 'Eris' && p === 'Eris Mortem') ||
        (planetKey === 'Tau' && (p === 'FORNAX' || p === 'Fornax' || p === 'Perita'));
      if (!matchesPlanet) continue;
      const mType = normalizeSolMissionType(entry.missionType);
      const lower = entry.name.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      planetSolRecords.push({
        id,
        name: mType ? `${entry.planet}/${entry.name} (${mType})` : `${entry.planet}/${entry.name}`,
        lower,
        missionType: mType,
        faction: entry.faction ?? '',
        minLevel: entry.minLevel,
        maxLevel: entry.maxLevel,
        tileset: entry.tileset,
        nextNodes: entry.nextNodes ?? [],
      });
    }
  }
  const solByLower = new Map(planetSolRecords.map(r => [r.lower, r]));

  const usedSlotIndices = new Set<number>();
  const allocSlot = (seed: string): { lx: number; ly: number; lz: number } => {
    for (let i = 0; i < SURFACE_SLOTS.length; i++) {
      if (!usedSlotIndices.has(i)) {
        usedSlotIndices.add(i);
        const [lat, lon] = SURFACE_SLOTS[i];
        const h = hashString(seed);
        const dLat = ((h % 7) - 3) * 1.1;
        const dLon = (((h >> 3) % 7) - 3) * 1.2;
        return sphericalSurfacePos(lat + dLat, lon + dLon, 1.04);
      }
    }
    const idx = usedSlotIndices.size;
    usedSlotIndices.add(idx);
    const angle = (idx * 2.39996) % (Math.PI * 2);
    return sphericalSurfacePos(Math.sin(angle) * 44, Math.cos(angle) * 54, 1.06);
  };

  // Place deduplicated active farming nodes onto real surface slots
  const activeLowers = new Set<string>();
  const activeNodeByLower = new Map<string, PlanetMapNode3D>();
  for (const grp of mergedByBase.values()) {
    activeLowers.add(grp.baseLower);
    if (grp.baseLower === 'cetus') activeLowers.add('plains of eidolon');
    const solMatch =
      solByLower.get(grp.baseLower) ??
      (grp.baseLower === 'cetus' ? solByLower.get('plains of eidolon') : undefined);
    const pos = allocSlot(grp.baseLower);
    const itemIds = [...grp.itemIdSet];
    const checkedCount = itemIds.filter(id => checkedSet.has(id)).length;
    const node: PlanetMapNode3D = {
      id: `m:${grp.baseLower}`,
      solId: solMatch?.id,
      ...pos,
      active: true,
      kind: classifyMissionKind(grp.displayRaw, grp.isRelic),
      nameRaw: grp.displayRaw,
      missionType: solMatch?.missionType,
      faction: solMatch?.faction,
      minLevel: solMatch?.minLevel,
      maxLevel: solMatch?.maxLevel,
      tileset: solMatch?.tileset,
      subMissions: grp.subMissions,
      bestChance: grp.bestChance,
      rotations: [...grp.rotations].sort(),
      itemIds,
      checkedCount,
      allChecked: itemIds.length > 0 && checkedCount === itemIds.length,
      relicNames: [...grp.relicNameSet],
      liveInvasion: grp.liveInvasion,
    };
    nodes.push(node);
    activeNodeByLower.set(grp.baseLower, node);
  }

  // Overlay live matching Void Fissures onto this planet so fissure nodes switch to official fissure icon & highlight!
  for (const fissure of liveFissures) {
    if (isRailjackLocation(`${fissure.planet}/${fissure.node}`)) continue;
    if (normalizeStarChartPlanetKey(fissure.planet) !== planetKey) continue;
    const fLower = canonicalMissionBaseKey(
      (fissure.nodeId && worldNodes?.nodes?.[fissure.nodeId]?.name) || fissure.node,
    ).baseLower;
    if (!fLower) continue;
    const existing = activeNodeByLower.get(fLower);
    const liveMeta: PlanetLiveFissureMeta = {
      tier: fissure.tier,
      missionType: fissure.missionType,
      steelPath: fissure.steelPath,
      expiry: fissure.expiry,
      relicNames: fissure.relicNames,
      itemIds: fissure.itemIds,
    };
    if (existing) {
      existing.kind = 'relic';
      existing.liveFissure = liveMeta;
      const mergedItems = new Set([...existing.itemIds, ...fissure.itemIds]);
      existing.itemIds = [...mergedItems];
      existing.checkedCount = existing.itemIds.filter(id => checkedSet.has(id)).length;
      existing.allChecked = existing.itemIds.length > 0 && existing.checkedCount === existing.itemIds.length;
      const mergedRelics = new Set([...(existing.relicNames ?? []), ...fissure.relicNames]);
      existing.relicNames = [...mergedRelics];
    } else {
      activeLowers.add(fLower);
      const solMatch = solByLower.get(fLower);
      const pos = allocSlot(`fissure:${fLower}`);
      const itemIds = [...new Set(fissure.itemIds)];
      const checkedCount = itemIds.filter(id => checkedSet.has(id)).length;
      const fNode: PlanetMapNode3D = {
        id: `fissure:${fLower}`,
        solId: solMatch?.id,
        ...pos,
        active: true,
        kind: 'relic',
        nameRaw: `${fissure.planet}/${fissure.node} (${fissure.missionType})`,
        missionType: fissure.missionType || solMatch?.missionType,
        faction: solMatch?.faction,
        minLevel: solMatch?.minLevel,
        maxLevel: solMatch?.maxLevel,
        tileset: solMatch?.tileset,
        subMissions: [],
        bestChance: null,
        rotations: [],
        itemIds,
        checkedCount,
        allChecked: itemIds.length > 0 && checkedCount === itemIds.length,
        relicNames: fissure.relicNames,
        liveFissure: liveMeta,
      };
      nodes.push(fNode);
      activeNodeByLower.set(fLower, fNode);
    }
  }

  // Place real ambient Star Chart nodes (up to 12 total surface nodes so the globe matches StarChartEarthU32.jpg!)
  const maxSurfaceNodes = 12;
  const ambientCandidates = planetSolRecords
    .filter(r => !activeLowers.has(r.lower))
    .sort((a, b) => {
      const prio = (mt: string) =>
        mt === 'Free Roam' ? 3 : mt === 'Assassination' ? 2 : mt === 'Relay' ? 2 : 0;
      return prio(b.missionType) - prio(a.missionType);
    })
    .slice(0, Math.max(0, maxSurfaceNodes - nodes.length));

  for (const amb of ambientCandidates) {
    const pos = allocSlot(amb.id);
    const kind: PlanetNodeKind =
      amb.missionType === 'Free Roam'
        ? 'landscape'
        : amb.missionType === 'Relay'
          ? 'relay'
          : amb.missionType === 'Assassination'
            ? 'assassination'
            : 'ambient';
    nodes.push({
      id: `amb:${amb.id}`,
      solId: amb.id,
      ...pos,
      active: false,
      kind,
      nameRaw: amb.name,
      missionType: amb.missionType,
      faction: amb.faction,
      minLevel: amb.minLevel,
      maxLevel: amb.maxLevel,
      tileset: amb.tileset,
      subMissions: [],
      bestChance: null,
      rotations: [],
      itemIds: [],
      checkedCount: 0,
      allChecked: false,
    });
  }

  // 3. Place canonical TO <PLANET> Junction Gates cleanly orbiting outside the sphere along their 3D direction
  if (planetDef) {
    const neighbors: StarChartPlanetDef[] = [];
    for (const [a, b] of STAR_CHART_JUNCTIONS) {
      const otherKey = a === planetKey ? b : b === planetKey ? a : null;
      if (!otherKey) continue;
      const other = STAR_CHART_PLANET_BY_KEY.get(otherKey);
      if (other && !neighbors.some(n => n.key === other.key)) {
        neighbors.push(other);
      }
    }
    const usedAngles: number[] = [];
    for (const neighbor of neighbors.slice(0, 4)) {
      // Map 3D ecliptic (dx, -dz) to screen-plane orbital angle around the zoomed planet
      let angle = Math.atan2(-(neighbor.z - planetDef.z), neighbor.x - planetDef.x);
      // Avoid sitting dead-top at 90° where the wide-tracked Planet Heading floats
      for (let attempt = 0; attempt < 6; attempt++) {
        const nearTop = Math.abs(Math.cos(angle)) < 0.25 && Math.sin(angle) > 0.7;
        const nearExisting = usedAngles.some(a => Math.abs(Math.atan2(Math.sin(angle - a), Math.cos(angle - a))) < 0.52);
        if (!nearTop && !nearExisting) break;
        angle += attempt % 2 === 0 ? 0.36 : -0.42;
      }
      usedAngles.push(angle);
      nodes.push({
        id: `junc:${neighbor.key}`,
        lx: Math.cos(angle) * 1.56,
        ly: Math.sin(angle) * 1.38,
        lz: 0.12,
        active: false,
        kind: 'junction',
        nameRaw: neighbor.en,
        targetPlanetKey: neighbor.key,
        subMissions: [],
        bestChance: null,
        rotations: [],
        itemIds: [],
        checkedCount: 0,
        allChecked: false,
      });
    }
  }

  // 4. Connect surface nodes using real ExportRegions nextNodes + clean MST bridging
  const surfaceNodes = nodes.filter(n => n.kind !== 'junction');
  const junctionNodes = nodes.filter(n => n.kind === 'junction');
  const nodeBySolId = new Map(surfaceNodes.filter(n => n.solId).map(n => [n.solId!, n]));
  const edgeKeys = new Set<string>();
  const dsu = new Map(surfaceNodes.map(n => [n.id, n.id]));
  const find = (id: string): string => {
    let cur = id;
    while (dsu.get(cur) !== cur) cur = dsu.get(cur)!;
    return cur;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) dsu.set(ra, rb);
  };
  const dist3 = (a: PlanetMapNode3D, b: PlanetMapNode3D) =>
    Math.hypot(a.lx - b.lx, a.ly - b.ly, a.lz - b.lz);

  const addEdge = (u: PlanetMapNode3D, v: PlanetMapNode3D, junction = false) => {
    const k = u.id < v.id ? `${u.id}|${v.id}` : `${v.id}|${u.id}`;
    if (edgeKeys.has(k)) return;
    edgeKeys.add(k);
    edges.push({
      id: `e:${k}`,
      from: u.id,
      to: v.id,
      active: u.active && v.active,
      junction,
    });
    if (!junction) union(u.id, v.id);
  };

  for (const rec of planetSolRecords) {
    const u = nodeBySolId.get(rec.id);
    if (!u) continue;
    for (const nextId of rec.nextNodes) {
      const v = nodeBySolId.get(nextId);
      if (v && v.id !== u.id) addEdge(u, v, false);
    }
  }

  if (surfaceNodes.length > 1) {
    let guard = 0;
    while (guard++ < surfaceNodes.length * 2) {
      const roots = new Set(surfaceNodes.map(n => find(n.id)));
      if (roots.size <= 1) break;
      let bestU: PlanetMapNode3D | null = null;
      let bestV: PlanetMapNode3D | null = null;
      let bestD = Infinity;
      for (let i = 0; i < surfaceNodes.length; i++) {
        for (let j = i + 1; j < surfaceNodes.length; j++) {
          const u = surfaceNodes[i];
          const v = surfaceNodes[j];
          if (find(u.id) === find(v.id)) continue;
          const d = dist3(u, v);
          if (d < bestD) {
            bestD = d;
            bestU = u;
            bestV = v;
          }
        }
      }
      if (!bestU || !bestV) break;
      addEdge(bestU, bestV, false);
    }
  }

  for (const junc of junctionNodes) {
    if (!surfaceNodes.length) break;
    let nearest = surfaceNodes[0];
    let bestD = Infinity;
    for (const s of surfaceNodes) {
      const d = dist3(junc, s);
      if (d < bestD) {
        bestD = d;
        nearest = s;
      }
    }
    addEdge(nearest, junc, true);
  }

  return {
    planetKey,
    nodes,
    edges,
    planetPoolItemIds: [...planetPoolSet],
  };
}
