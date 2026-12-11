import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildFarmWorkflow,
  buildWorkflowCatalog,
  buildWorkflowSourceIndex,
  classifyNonDropSource,
  collectConnectedNodeIds,
  isRailjackLocation,
  parseLocationPlanets,
  RAILJACK_NODE_NAMES,
  suggestAutoGoalIds,
  type WorkflowItemMeta,
  type WorkflowSnapshot,
} from '../src/farmWorkflowModel.ts';
import type { DemandCatalog } from '../src/resourceDemand.ts';
import {
  buildPlanetNodeMap3D,
  classifyDuviriItemGate,
  computeCursorZoomPan,
  computePlanetFocusPose3D,
  DUVIRI_ARCHARBOR_GATE,
  DUVIRI_KULLERVO_GATE,
  DUVIRI_MOOD_ORDER,
  duviriMoodProfile,
  evaluateDuviriGate,
  factionVisualProfile,
  formatSpiralDuration,
  missionIconPath,
  normalizeStarChartPlanetKey,
  planetIconPath,
  planetLevelRange,
  relicEraIconPath,
  STAR_CHART_EXTERNAL_REALMS,
  STAR_CHART_JUNCTIONS,
  STAR_CHART_PLANET_BY_KEY,
  STAR_CHART_PLANETS,
  stationIconPath,
} from '../src/starChartModel.ts';

test('parseLocationPlanets extracts Chinese and English planet pools', () => {
  assert.deepEqual(
    parseLocationPlanets('获取地点：谷神星，土星和火卫二', null),
    ['Deimos', 'Ceres', 'Saturn'],
  );
  assert.deepEqual(
    parseLocationPlanets(null, 'Ancient cell.\nLocation: Earth, Lua, and Eris'),
    ['Earth', 'Eris', 'Lua'],
  );
  assert.deepEqual(
    parseLocationPlanets('获取地点：霍瓦尼亚（1999 年）', null),
    ['Hollvania'],
  );
});

test('buildFarmWorkflow bridges Warframe component blueprints and merges shared planet materials', () => {
  const catalog: DemandCatalog = {
    ids: ['OrokinCell', 'Plastids'],
    resourceIds: ['OrokinCell', 'Plastids'],
    blueprintIds: ['EmberBP', 'EmberHelmBP', 'FrostBP', 'FrostHelmBP'],
    goalIds: ['Ember', 'Frost'],
    descriptionsZh: {
      OrokinCell: '获取地点：谷神星，土星和火卫二',
      Plastids: '获取地点：土星，火卫一和天王星',
    },
    dropSources: {
      EmberHelmComp: [{ location: 'Saturn/Tethys (Assassination)', chance: 38.72 }],
      FrostHelmComp: [{ location: 'Ceres/Exta (Assassination)', chance: 38.72 }],
      // Conclave noise must be ignored
      Plastids: [{ location: 'Neptune/Cephalon Capture (Conclave), Rotation B', chance: 12.65 }],
    },
    recipes: {
      Ember: {
        output: 1,
        credits: 25000,
        parts: [
          { itemId: 'EmberBP', quantity: 1 },
          { itemId: 'EmberHelmComp', quantity: 1 },
          { itemId: 'OrokinCell', quantity: 1 },
        ],
      },
      EmberHelmComp: {
        output: 1,
        credits: 15000,
        parts: [
          { itemId: 'EmberHelmBP', quantity: 1 },
          { itemId: 'Plastids', quantity: 200 },
        ],
      },
      Frost: {
        output: 1,
        credits: 25000,
        parts: [
          { itemId: 'FrostBP', quantity: 1 },
          { itemId: 'FrostHelmComp', quantity: 1 },
          { itemId: 'OrokinCell', quantity: 1 },
        ],
      },
      FrostHelmComp: {
        output: 1,
        credits: 15000,
        parts: [{ itemId: 'FrostHelmBP', quantity: 1 }],
      },
    },
  };

  const items = new Map<string, WorkflowItemMeta>([
    ['Ember', { id: 'Ember', name: 'Ember', zh: 'Ember', category: 'warframe', prime: false, maxRank: 30 }],
    ['Frost', { id: 'Frost', name: 'Frost', zh: 'Frost', category: 'warframe', prime: false, maxRank: 30 }],
    ['EmberBP', { id: 'EmberBP', name: 'Blueprint', category: 'component' }],
    ['EmberHelmBP', { id: 'EmberHelmBP', name: 'Ember Neuroptics Blueprint', category: 'component' }],
    ['FrostBP', { id: 'FrostBP', name: 'Blueprint', category: 'component' }],
    ['FrostHelmBP', { id: 'FrostHelmBP', name: 'Frost Neuroptics Blueprint', category: 'component' }],
    ['OrokinCell', { id: 'OrokinCell', name: 'Orokin Cell', zh: '奥罗金电池', category: 'resource' }],
    ['Plastids', { id: 'Plastids', name: 'Plastids', zh: '生物质', category: 'resource' }],
  ]);

  const snapshot: WorkflowSnapshot = {
    complete: true,
    counts: { Plastids: 50 },
    credits: 10000,
    favorites: ['Ember'],
    ranks: {},
  };

  const sourceIndex = buildWorkflowSourceIndex({
    resourceCatalog: catalog,
    itemDetails: {},
    mods: [],
    relics: [],
    snapshot,
  });

  const wf = buildFarmWorkflow({
    selectedIds: ['Ember', 'Frost'],
    resourceCatalog: catalog,
    items,
    sourceIndex,
    snapshot,
  });

  // Confirmed Market Credit main BPs go cleanly into prep:market
  const prepStop = wf.stops.find(s => s.stationKey === 'prep:market');
  assert.ok(prepStop);
  assert.deepEqual(new Set(prepStop.itemIds), new Set(['EmberBP', 'FrostBP']));

  // Plastids must auto-merge onto Saturn (where EmberHelmBP is) with shortage 150 (200 - 50)
  const plastidsNeed = wf.needs.find(n => n.itemId === 'Plastids');
  assert.ok(plastidsNeed);
  assert.equal(plastidsNeed.missing, 150);
  assert.equal(plastidsNeed.assignedStationKey, 'planet:Saturn');

  // Orokin Cell must auto-merge onto an active planet (Ceres or Saturn), NOT open a new Deimos stop
  const cellNeed = wf.needs.find(n => n.itemId === 'OrokinCell');
  assert.ok(cellNeed);
  assert.equal(cellNeed.missing, 2);
  assert.ok(['planet:Ceres', 'planet:Saturn'].includes(cellNeed.assignedStationKey));
  assert.equal(wf.stops.some(s => s.stationKey === 'planet:Deimos'), false);

  // User override switches OrokinCell to Deimos
  const overridden = buildFarmWorkflow({
    selectedIds: ['Ember', 'Frost'],
    sourceOverrides: { OrokinCell: 'planet:Deimos' },
    resourceCatalog: catalog,
    items,
    sourceIndex,
    snapshot,
  });
  assert.equal(overridden.needs.find(n => n.itemId === 'OrokinCell')?.assignedStationKey, 'planet:Deimos');
  assert.equal(overridden.stops.some(s => s.stationKey === 'planet:Deimos'), true);

  // Upstream & downstream highlighting works from a goal node
  const connected = collectConnectedNodeIds('goal:Ember', wf.edges);
  assert.ok(connected.nodes.has('need:EmberHelmBP'));
  assert.ok(connected.nodes.has('stop:planet:Saturn'));
  assert.equal(connected.nodes.has('need:FrostHelmBP'), false);

  // Catalog auto-suggestions skip owned/mastered frames
  const wfCatalog = buildWorkflowCatalog({
    resourceCatalog: catalog,
    items,
    mods: [],
    sourceIndex,
    snapshot: { ...snapshot, ranks: { Frost: 30 } },
  });
  assert.deepEqual(suggestAutoGoalIds(wfCatalog, 'normal-frames', 4), ['Ember']);

  // Blueprint-only filter hides resources, and checkedItemIds marks stop complete & updates goal progress
  const bpOnly = buildFarmWorkflow({
    selectedIds: ['Ember'],
    needFilter: 'blueprints',
    checkedItemIds: ['EmberHelmBP'],
    resourceCatalog: catalog,
    items,
    sourceIndex,
    snapshot,
  });
  assert.equal(bpOnly.needs.some(n => n.kind === 'resource'), false);
  const saturnStop = bpOnly.stops.find(s => s.stationKey === 'planet:Saturn');
  assert.ok(saturnStop);
  assert.equal(saturnStop.checkedCount, 1);
  assert.equal(saturnStop.allChecked, true);
});

test('starChartModel 3D topology deduplicates rotations and isolates planet resource pools', () => {
  assert.equal(STAR_CHART_PLANETS.length, 19);
  assert.equal(STAR_CHART_EXTERNAL_REALMS.length, 3);
  assert.equal(normalizeStarChartPlanetKey('Entrati Labs'), 'Deimos');
  for (const [a, b] of STAR_CHART_JUNCTIONS) {
    assert.ok(STAR_CHART_PLANET_BY_KEY.has(a), `Missing junction planet ${a}`);
    assert.ok(STAR_CHART_PLANET_BY_KEY.has(b), `Missing junction planet ${b}`);
  }

  const map = buildPlanetNodeMap3D({
    planetKey: 'Earth',
    stops: [
      {
        id: 'stop:planet:Earth',
        stationKey: 'planet:Earth',
        kind: 'planet',
        planetKey: 'Earth',
        nameEn: 'Earth',
        nameZh: '地球',
        missions: [
          {
            key: 'cetus-a',
            nodeRaw: 'Earth/Cetus (Level 50 - 70 Cetus Bounty)',
            rotation: 'A',
            isPlanetPool: false,
            itemIds: ['CalibanChassisBP'],
            bestChance: 8.1,
            relicName: null,
            relicOwnedCount: null,
          },
          {
            key: 'cetus-b',
            nodeRaw: 'Earth/Cetus (Level 50 - 70 Cetus Bounty)',
            rotation: 'B',
            isPlanetPool: false,
            itemIds: ['CalibanSystemsBP'],
            bestChance: 8.1,
            relicName: null,
            relicOwnedCount: null,
          },
          {
            key: 'earth-pool',
            nodeRaw: 'Earth',
            rotation: null,
            isPlanetPool: true,
            itemIds: ['Neurodes'],
            bestChance: null,
            relicName: null,
            relicOwnedCount: null,
          },
        ],
        itemIds: ['CalibanChassisBP', 'CalibanSystemsBP', 'Neurodes'],
        goalIds: ['Caliban'],
        checkedCount: 0,
        allChecked: false,
      },
    ],
    worldNodes: {
      nodes: {
        SolNode228: { name: 'Plains Of Eidolon', zh: '夜灵平野', planet: 'Earth', planetZh: '地球', missionType: 'Free Roam', minLevel: 10, maxLevel: 30 },
        SolNode24: { name: 'Oro', zh: 'Oro', planet: 'Earth', planetZh: '地球', missionType: 'Assassination', minLevel: 5, maxLevel: 7, nextNodes: ['SolNode26'] },
        SolNode26: { name: 'Lith', zh: 'Lith', planet: 'Earth', planetZh: '地球', missionType: 'Defense', minLevel: 1, maxLevel: 3 },
      },
    },
    checkedSet: new Set(),
  });

  const active = map.nodes.filter(n => n.active);
  const ambient = map.nodes.filter(n => !n.active && n.kind !== 'junction');
  const junctions = map.nodes.filter(n => n.kind === 'junction');
  // Cetus Rot A & Rot B collapse into ONE single real Cetus node!
  assert.equal(active.length, 1);
  assert.equal(active[0].kind, 'landscape');
  assert.deepEqual(active[0].rotations, ['A', 'B']);
  assert.equal(active[0].itemIds.length, 2);
  // Planet resource pool does NOT spawn a fake node on the globe!
  assert.deepEqual(map.planetPoolItemIds, ['Neurodes']);
  assert.equal(ambient.length, 2);
  assert.ok(junctions.some(j => j.targetPlanetKey === 'Mars'));
  assert.ok(junctions.some(j => j.targetPlanetKey === 'Venus'));
  assert.ok(map.edges.length >= 4);
});

test('3D star chart focus camera frames planet cleanly and shifts when briefing card pins', () => {
  const earth = STAR_CHART_PLANET_BY_KEY.get('Earth')!;
  const centered = computePlanetFocusPose3D(earth, false);
  const pinned = computePlanetFocusPose3D(earth, true);
  assert.equal(centered.lookX, earth.x);
  assert.ok(centered.camZ > earth.z + earth.radius3d * 2);
  assert.ok(pinned.lookX > centered.lookX);

  assert.equal(missionIconPath('assassination', 'Venus/Fossa (Assassination)'), '/reference/bounties/mission-assassination.png');
  assert.equal(missionIconPath('mission', 'Survival'), '/reference/bounties/mission-survival.png');

  // Faction visual profile matches Warframe vulnerabilities
  const grineer = factionVisualProfile('Grineer', 'Earth', 'GrineerForestTileset');
  assert.equal(grineer.factionLabel, 'GRINEER');
  assert.deepEqual(grineer.recommendedDamage.map(d => d.key), ['impact', 'corrosive']);
  const corpus = factionVisualProfile('Corpus', 'Venus', 'CorpusOutpostTileset');
  assert.equal(corpus.factionLabel, 'CORPUS');
  assert.deepEqual(corpus.recommendedDamage.map(d => d.key), ['puncture', 'magnetic']);
});

test('classifyNonDropSource separates Market main BPs, Dojo Labs, Vendors, and Quests accurately', () => {
  assert.equal(classifyNonDropSource('/Lotus/Types/Recipes/WarframeRecipes/AshBlueprint', 'blueprint').stationKey, 'prep:market');
  assert.equal(classifyNonDropSource('/Lotus/Types/Recipes/WarframeRecipes/VOLTHelmetComponent', 'component').stationKey, 'prep:dojo');
  assert.equal(classifyNonDropSource('/Lotus/Types/Recipes/WarframeRecipes/PacifistChassisComponent', 'component').stationKey, 'prep:vendor');
  assert.equal(classifyNonDropSource('/Lotus/Types/Recipes/WarframeRecipes/ChromaChassisComponent', 'component').stationKey, 'prep:quest');
  assert.equal(classifyNonDropSource('/Lotus/Types/Recipes/WarframeRecipes/GrendelChassisComponent', 'component').stationKey, 'prep:arbitration');
  const unknownPart = classifyNonDropSource('/Lotus/Types/Recipes/WarframeRecipes/UnknownChassisComponent', 'component');
  assert.notEqual(unknownPart.stationKey, 'prep:market');
  assert.equal(unknownPart.stationNameZh.includes('商城'), false);
});

test('buildWorkflowSourceIndex skips relic strings in raw itemDetails drops so Primes never spawn bogus activity stops', () => {
  const catalog = {
    ids: [],
    resourceIds: [],
    blueprintIds: ['BratonPrimeBP'],
    goalIds: ['BratonPrime'],
    descriptionsZh: {},
    dropSources: {},
    recipes: {
      BratonPrime: {
        output: 1,
        parts: [{ itemId: 'BratonPrimeBP', quantity: 1 }],
      },
    },
  };
  const items = new Map([
    ['BratonPrime', { id: 'BratonPrime', name: 'Braton Prime', zh: '布莱顿 Prime', category: 'primary' }],
    ['BratonPrimeBP', { id: 'BratonPrimeBP', name: 'Blueprint', zh: '蓝图', category: 'component' }],
  ]);
  const itemDetails = {
    BratonPrimeBP: {
      drops: [{ location: 'Axi C9 Relic', chance: 25.33 }],
    },
  };
  const relics = [
    {
      id: 'AxiC9Intact',
      name: 'Axi C9 Intact',
      base: 'Axi C9',
      era: 'Axi',
      refinement: 'Intact',
      vaulted: false,
      rewards: [{ id: 'BratonPrimeBP', name: 'Braton Prime Blueprint', chance: 25.33 }],
      drops: [{ location: 'Lua/Apollo (Disruption), Rotation B', chance: 14.29 }],
    },
  ];
  const snapshot = { counts: {}, ranks: {}, favorites: [], complete: true };
  const sourceIndex = buildWorkflowSourceIndex({
    resourceCatalog: catalog,
    itemDetails,
    mods: [],
    relics,
    snapshot,
  });
  const wf = buildFarmWorkflow({
    selectedIds: ['BratonPrime'],
    resourceCatalog: catalog,
    items,
    sourceIndex,
    snapshot,
  });
  assert.equal(wf.stops.some(s => /\brelic\b/i.test(s.nameEn) && s.kind === 'activity'), false);
  assert.equal(wf.stops.some(s => s.planetKey === 'Lua'), true);
});

test('computeCursorZoomPan shifts pan to anchor cursor world point and recenters on zoom-out', () => {
  const zoomedIn = computeCursorZoomPan({
    currentPanX: 0,
    currentPanZ: 0,
    worldBeforeX: 14,
    worldBeforeZ: -8,
    worldAfterX: 11.5,
    worldAfterZ: -6.5,
    nextZoom: 0.85,
    zoomingOut: false,
  });
  assert.equal(zoomedIn.panX, 2.5);
  assert.equal(zoomedIn.panZ, -1.5);

  const clamped = computeCursorZoomPan({
    currentPanX: 35,
    currentPanZ: -25,
    worldBeforeX: 20,
    worldBeforeZ: -10,
    worldAfterX: 0,
    worldAfterZ: 0,
    nextZoom: 0.5,
    zoomingOut: false,
  });
  assert.equal(clamped.panX, 38);
  assert.equal(clamped.panZ, -28);

  const recentered = computeCursorZoomPan({
    currentPanX: 12,
    currentPanZ: -8,
    worldBeforeX: 0,
    worldBeforeZ: 0,
    worldAfterX: 0,
    worldAfterZ: 0,
    nextZoom: 1.36,
    zoomingOut: true,
  });
  assert.ok(recentered.panX < 12 && recentered.panX > 0);
  assert.ok(recentered.panZ > -8 && recentered.panZ < 0);
});

test('planetLevelRange computes real Warframe enemy level bounds while skipping junctions and relays', () => {
  const data = {
    nodes: {
      SolNode1: { name: 'Cassini', zh: 'Cassini', planet: 'Saturn', planetZh: '土星', missionType: 'Capture', minLevel: 21, maxLevel: 23 },
      SolNode2: { name: 'Helene', zh: 'Helene', planet: 'Saturn', planetZh: '土星', missionType: 'Defense', minLevel: 21, maxLevel: 26 },
      SolNode3: { name: 'Kronia Relay', zh: 'Kronia 中继站', planet: 'Saturn', planetZh: '土星', missionType: 'Relay', minLevel: 0, maxLevel: 0 },
      SolNode4: { name: 'Uranus Junction', zh: '天王星接合点', planet: 'Saturn', planetZh: '土星', missionType: 'MT_JUNCTION', minLevel: 1, maxLevel: 1 },
      CrewBattleNode535: { name: 'Vand Cluster', zh: 'Vand Cluster', planet: 'Saturn', planetZh: '土星', missionType: 'Skirmish', minLevel: 65, maxLevel: 70 },
      SolNode5: { name: 'Saturn Proxima', zh: '土星比邻星域', planet: 'Saturn Proxima', planetZh: '土星比邻星域', missionType: 'Skirmish', minLevel: 35, maxLevel: 42 },
    },
  };
  assert.deepEqual(planetLevelRange('Saturn', data), { minLevel: 21, maxLevel: 26 });
  assert.equal(planetLevelRange('Mercury', data), null);
});

test('Duviri mood profiles map all 5 spirals to distinct assets and accurately gate Kullervo and Cinta', () => {
  for (const mood of DUVIRI_MOOD_ORDER) {
    const p = duviriMoodProfile(mood);
    assert.equal(p.key, mood);
    assert.equal(p.buttonArtUrl, `/starchart/nav-duviri-${mood}.webp`);
    assert.equal(p.bannerUrl, `/starchart/banners/duviri-${mood}.webp`);
  }

  // Kullervo's Hold: Anger / Sorrow / Fear only; Archarbor (Cinta): Joy / Envy / Sorrow only
  assert.equal(duviriMoodProfile('joy').kullervoAvailable, false);
  assert.equal(duviriMoodProfile('joy').archarborAvailable, true);
  assert.equal(duviriMoodProfile('anger').kullervoAvailable, true);
  assert.equal(duviriMoodProfile('anger').archarborAvailable, false);
  assert.equal(duviriMoodProfile('sorrow').kullervoAvailable, true);
  assert.equal(duviriMoodProfile('sorrow').archarborAvailable, true);

  // Item gate classification
  assert.equal(classifyDuviriItemGate('/Lotus/Types/Recipes/WarframeRecipes/PaxDuviricusBlueprint')?.gateKey, 'kullervo');
  assert.equal(classifyDuviriItemGate('/Lotus/Types/Gameplay/Duviri/Resource/DuviriKullervoDropItem')?.gateKey, 'kullervo');
  assert.equal(classifyDuviriItemGate('/Lotus/Types/Recipes/Weapons/DaxDuviriAsymmetricalLongBowPlayerWeaponBlueprint')?.gateKey, 'archarbor');
  assert.equal(classifyDuviriItemGate('/Lotus/Types/Gameplay/Duviri/Resource/DuviriPuzzleItem')?.gateKey, 'archarbor');
  assert.equal(classifyDuviriItemGate('/Lotus/Types/Gameplay/Duviri/Resource/DuviriDragonDropItem'), null);

  // Countdown evaluation: during Joy with 30m left, next spiral is Anger -> Kullervo opens in 30m!
  const now = 1_750_000_000_000;
  const expiry30m = new Date(now + 30 * 60_000).toISOString();
  const kInJoy = evaluateDuviriGate(DUVIRI_KULLERVO_GATE, 'joy', expiry30m, now);
  assert.equal(kInJoy.availableNow, false);
  assert.equal(kInJoy.nextOpenMood, 'anger');
  assert.equal(kInJoy.waitMs, 30 * 60_000);
  assert.equal(formatSpiralDuration(kInJoy.waitMs, false), '30分');

  // During Fear with 45m left, next spiral is Joy -> Archarbor (Cinta) opens in 45m!
  const expiry45m = new Date(now + 45 * 60_000).toISOString();
  const cInFear = evaluateDuviriGate(DUVIRI_ARCHARBOR_GATE, 'fear', expiry45m, now);
  assert.equal(cInFear.availableNow, false);
  assert.equal(cInFear.nextOpenMood, 'joy');
  assert.equal(cInFear.waitMs, 45 * 60_000);

  // Non-drop source routing puts Kullervo, Cinta, and Pathos Clamps directly into Duviri
  assert.equal(classifyNonDropSource('/Lotus/Types/Recipes/WarframeRecipes/PaxDuviricusBlueprint', 'blueprint').planetKey, 'Duviri');
  assert.equal(classifyNonDropSource('/Lotus/Types/Recipes/Weapons/DaxDuviriAsymmetricalLongBowPlayerWeaponBlueprint', 'blueprint').planetKey, 'Duviri');
  assert.equal(classifyNonDropSource('/Lotus/Types/Gameplay/Duviri/Resource/DuviriDragonDropItem', 'resource').planetKey, 'Duviri');
});

test('buildWorkflowSourceIndex handles Aya Resurgence, Vaulted Primes, Live Fissures, Invasions, Bounties, and full MOD classification', () => {
  const catalog = {
    ids: [],
    resourceIds: ['Fieldron'],
    blueprintIds: ['FrostPrimeBP', 'NovaPrimeBP', 'OwnedPrimeBP'],
    goalIds: ['FrostPrime', 'NovaPrime', 'OwnedPrime'],
    descriptionsZh: {},
    dropSources: {},
    recipes: {
      FrostPrime: { output: 1, parts: [{ itemId: 'FrostPrimeBP', quantity: 1 }] },
      NovaPrime: { output: 1, parts: [{ itemId: 'NovaPrimeBP', quantity: 1 }] },
      OwnedPrime: { output: 1, parts: [{ itemId: 'OwnedPrimeBP', quantity: 1 }] },
    },
  };
  const items = new Map([
    ['FrostPrime', { id: 'FrostPrime', name: 'Frost Prime', zh: 'Frost Prime', category: 'warframe', prime: true }],
    ['FrostPrimeBP', { id: 'FrostPrimeBP', name: 'Blueprint', zh: '蓝图', category: 'component' }],
    ['NovaPrime', { id: 'NovaPrime', name: 'Nova Prime', zh: 'Nova Prime', category: 'warframe', prime: true }],
    ['NovaPrimeBP', { id: 'NovaPrimeBP', name: 'Blueprint', zh: '蓝图', category: 'component' }],
    ['OwnedPrime', { id: 'OwnedPrime', name: 'Owned Prime', zh: 'Owned Prime', category: 'warframe', prime: true }],
    ['OwnedPrimeBP', { id: 'OwnedPrimeBP', name: 'Blueprint', zh: '蓝图', category: 'component' }],
    ['Fieldron', { id: 'Fieldron', name: 'Fieldron', zh: '能量电池', category: 'resource' }],
    ['AntivirusMod', { id: 'AntivirusMod', name: 'ByteRyte', zh: '字节卫士', category: 'mod' }],
  ]);
  const relics = [
    {
      id: '/Lotus/Types/Game/Projections/FrostResurgenceRelic',
      name: 'Meso F4 Intact',
      base: 'Meso F4',
      era: 'Meso',
      refinement: 'Intact',
      vaulted: true,
      rewards: [{ id: 'FrostPrimeBP', name: 'Frost Prime Blueprint', chance: 11 }],
      drops: [],
    },
    {
      id: '/Lotus/Types/Game/Projections/NovaVaultedRelic',
      name: 'Axi N6 Intact',
      base: 'Axi N6',
      era: 'Axi',
      refinement: 'Intact',
      vaulted: true,
      rewards: [{ id: 'NovaPrimeBP', name: 'Nova Prime Blueprint', chance: 25.33 }],
      drops: [],
    },
    {
      id: '/Lotus/Types/Game/Projections/OwnedAxiRelic',
      name: 'Axi O1 Intact',
      base: 'Axi O1',
      era: 'Axi',
      refinement: 'Intact',
      vaulted: true,
      rewards: [{ id: 'OwnedPrimeBP', name: 'Owned Prime Blueprint', chance: 25.33 }],
      drops: [],
    },
  ];
  const bountyCatalog = {
    decks: {
      HexDeck: {
        syndicate: 'HexSyndicate',
        tierLabelEn: 'Technocyte Coda',
        tierLabelZh: '科技细胞终结者',
        rotation: 'A',
        rewards: [{ itemId: 'AntivirusMod', chance: 12.5 }],
      },
    },
  };
  const liveWorld = {
    resurgenceRelicPrices: new Map([['/Lotus/Types/Game/Projections/FrostResurgenceRelic', 1]]),
    activeFissures: [
      { node: 'E Prime', planet: 'Earth', missionType: 'Extermination', tier: 'Axi', steelPath: false, expiry: '2099-01-01T00:00:00Z' },
    ],
    activeInvasions: [
      { node: 'Cassini', planet: 'Saturn', missionType: 'Capture', faction: 'Grineer', progressPercent: 48, rewardItemIds: ['Fieldron'] },
    ],
    activeBountyRewards: new Map([
      ['AntivirusMod', [{ syndicate: 'HexSyndicate', planetKey: 'Hollvania', tierLabelEn: 'Technocyte Coda', tierLabelZh: '科技细胞终结者', rotation: 'A' }]],
    ]),
  };
  const snapshot = {
    counts: { '/Lotus/Types/Game/Projections/OwnedAxiRelic': 3 },
    ranks: {},
    favorites: [],
    complete: true,
  };

  const srcIdx = buildWorkflowSourceIndex({
    resourceCatalog: catalog,
    itemDetails: {},
    mods: [],
    relics,
    snapshot,
    bountyCatalog,
    liveWorld,
  });

  // 1. Prime Resurgence Aya route (no extra Aya farming planet generated!)
  const wfFrost = buildFarmWorkflow({ selectedIds: ['FrostPrime'], resourceCatalog: catalog, items, sourceIndex: srcIdx, snapshot });
  assert.equal(wfFrost.needs[0].assignedSource.stationKey, 'resurgence:aya');
  assert.equal(wfFrost.needs[0].assignedSource.ayaPrice, 1);
  assert.equal(wfFrost.stops.some(s => s.kind === 'planet'), false);

  // 2. Truly vaulted Prime routes honestly to vaulted:prime (never prep:special)
  const wfNova = buildFarmWorkflow({ selectedIds: ['NovaPrime'], resourceCatalog: catalog, items, sourceIndex: srcIdx, snapshot });
  assert.equal(wfNova.needs[0].assignedSource.stationKey, 'vaulted:prime');

  // 3. Owned Relic attaches live Void Fissure and highlights node in buildPlanetNodeMap3D
  const wfOwned = buildFarmWorkflow({ selectedIds: ['OwnedPrime'], resourceCatalog: catalog, items, sourceIndex: srcIdx, snapshot });
  assert.equal(wfOwned.needs[0].assignedSource.stationKey, 'relic:owned');
  assert.equal(wfOwned.needs[0].assignedSource.liveKind, 'fissure');
  const earthMap = buildPlanetNodeMap3D({
    planetKey: 'Earth',
    stops: [],
    worldNodes: {
      nodes: {
        SolNode27: { name: 'E Prime', zh: 'E Prime', planet: 'Earth', planetZh: '地球', missionType: 'Extermination', faction: 'Grineer', minLevel: 1, maxLevel: 3 },
      },
    },
    checkedSet: new Set(),
    liveFissures: [
      {
        node: 'E Prime',
        planet: 'Earth',
        missionType: 'Extermination',
        tier: 'Axi',
        steelPath: false,
        expiry: '2099-01-01T00:00:00Z',
        relicNames: ['Axi O1 Relic'],
        itemIds: ['OwnedPrimeBP'],
      },
    ],
  });
  const fissureNode = earthMap.nodes.find(n => n.liveFissure);
  assert.ok(fissureNode);
  assert.equal(fissureNode.kind, 'relic');
  assert.equal(fissureNode.active, true);

  // 4. Live Invasion & Live 1999 Bounty
  const wfInv = buildFarmWorkflow({ selectedIds: ['Fieldron', 'AntivirusMod'], resourceCatalog: catalog, items, sourceIndex: srcIdx, snapshot, needFilter: 'all' });
  const fieldronNeed = wfInv.needs.find(n => n.itemId === 'Fieldron');
  const antivirusNeed = wfInv.needs.find(n => n.itemId === 'AntivirusMod');
  assert.equal(fieldronNeed?.assignedSource.planetKey, 'Saturn');
  assert.equal(fieldronNeed?.assignedSource.liveKind, 'invasion');
  assert.equal(antivirusNeed?.assignedSource.planetKey, 'Hollvania');
  assert.equal(antivirusNeed?.assignedSource.liveKind, 'bounty');

  // 5. Non-drop classification & icons
  assert.equal(classifyNonDropSource('/Lotus/Types/Recipes/Weapons/DeraVandalBlueprint', 'blueprint').stationKey, 'prep:invasion');
  assert.equal(classifyNonDropSource('/Lotus/Types/Recipes/Weapons/WeaponParts/KarakWraithBarrel', 'component').stationKey, 'prep:invasion');
  assert.equal(classifyNonDropSource('/Lotus/Upgrades/Mods/Rifle/WeaponFireIterationsSPMod', 'mod').stationKey, 'prep:arbitration');
  assert.equal(classifyNonDropSource('/Lotus/Upgrades/Mods/Railjack/Gunnery/CrewShipMod', 'mod').planetKey, 'Veil');
  assert.equal(classifyNonDropSource('/Lotus/Powersuits/Volt/VoltAugmentCard', 'mod').stationKey, 'prep:syndicate');
  assert.equal(classifyNonDropSource('/Lotus/Upgrades/Mods/Expert/PrimedFlowMod', 'mod').stationKey, 'prep:baro');
  assert.equal(classifyNonDropSource('/Lotus/Types/Recipes/Archwing/DemolitionArchwingChassisBlueprint', 'blueprint').stationKey, 'prep:dojo');
  assert.equal(relicEraIconPath('Axi A21 Relic'), '/reference/relics/RelicAxiA.png');
  assert.equal(stationIconPath('resurgence:aya'), '/reference/ui/aya.webp');
  assert.equal(stationIconPath('relic:owned', 'fissure'), '/starchart/nodes/fissure.png');
  assert.equal(planetIconPath('Earth'), '/starchart/planets/earth.webp');
  assert.equal(planetIconPath('Entrati Labs'), '/starchart/planets/deimos.webp');
  assert.equal(planetIconPath('Hollvania'), '/syndicates/HexSyndicate.png');

  // 6. Target Pool MOD catalog includes Arbitration/Baro/Syndicate MODs without drop-sources entries
  const modCatalogItems = new Map<string, WorkflowItemMeta>([
    ['/Lotus/Upgrades/Mods/Rifle/WeaponFireIterationsSPMod', { id: '/Lotus/Upgrades/Mods/Rifle/WeaponFireIterationsSPMod', name: 'Galvanized Chamber', zh: '镀层 分裂膛室', category: 'mod' }],
    ['/Lotus/Upgrades/Mods/Expert/PrimedFlowMod', { id: '/Lotus/Upgrades/Mods/Expert/PrimedFlowMod', name: 'Primed Flow', zh: '川流不息 Prime', category: 'mod' }],
  ]);
  const wfCatalog = buildWorkflowCatalog({
    resourceCatalog: null,
    items: modCatalogItems,
    mods: [
      { id: '/Lotus/Upgrades/Mods/Rifle/WeaponFireIterationsSPMod', rarity: 'RARE' },
      { id: '/Lotus/Upgrades/Mods/Expert/PrimedFlowMod', rarity: 'LEGENDARY' },
    ],
    sourceIndex: srcIdx,
    snapshot,
  });
  assert.ok(wfCatalog.some(e => e.id === '/Lotus/Upgrades/Mods/Rifle/WeaponFireIterationsSPMod'));
  assert.ok(wfCatalog.some(e => e.id === '/Lotus/Upgrades/Mods/Expert/PrimedFlowMod'));
});

test('Origin System planets exclude all Railjack Proxima, PvP, defunct SC2.0, and duplicate Event/Relay nodes', () => {
  const worldNodes = JSON.parse(
    readFileSync(new URL('../public/world-nodes.json', import.meta.url), 'utf8'),
  );

  // 1. Bare & Proxima Railjack drops route strictly to planet:Veil (Railjack), never Origin planets
  const rjSamples = [
    'Venus/Falling Glory (Defense), Rotation A',
    'Earth/Sover Strait (Skirmish)',
    "Saturn/Kasio's Rest (Skirmish)",
    'Neptune/Arva Vector (Caches), Rotation A',
    'Pluto/Seven Sirens (Extermination)',
    'Venus Proxima/Falling Glory (Defense)',
    'Void Storm (Veil Proxima)',
  ];
  for (const loc of rjSamples) {
    assert.equal(isRailjackLocation(loc), true, `expected Railjack location: ${loc}`);
  }
  assert.equal(isRailjackLocation('Venus/Fossa (Assassination)'), false);
  assert.equal(isRailjackLocation('Uranus/Ur (Disruption)'), false);

  const rjSrcIdx = buildWorkflowSourceIndex({
    resourceCatalog: null,
    itemDetails: {
      AshSystemsBP: { drops: [{ location: 'Venus/Falling Glory (Defense), Rotation A', chance: 11.1 }] },
      NautilusBP: { drops: [{ location: 'Neptune/Arva Vector (Caches), Rotation A', chance: 6.06 }] },
      FossaPart: { drops: [{ location: 'Venus/Fossa (Assassination)', chance: 38.72 }] },
    },
    mods: [],
    relics: [],
    snapshot: null,
  });
  assert.equal(rjSrcIdx.optionsByItemId.get('AshSystemsBP')?.[0]?.planetKey, 'Veil');
  assert.equal(rjSrcIdx.optionsByItemId.get('NautilusBP')?.[0]?.planetKey, 'Veil');
  assert.equal(rjSrcIdx.optionsByItemId.get('FossaPart')?.[0]?.planetKey, 'Venus');

  // 2. Audit every single one of the 18 Origin System planets against shipped world-nodes.json
  const defunctNodes = new Set(['vesper', 'phithale', 'tikoloshe', 'sporid']);
  for (const planet of STAR_CHART_PLANETS) {
    const map = buildPlanetNodeMap3D({
      planetKey: planet.key,
      stops: [],
      worldNodes,
      checkedSet: new Set(),
    });
    const surfaceNodes = map.nodes.filter(n => n.kind !== 'junction');
    assert.ok(surfaceNodes.length > 0, `${planet.key} should have real Origin surface nodes`);
    const seenNames = new Set<string>();
    for (const node of surfaceNodes) {
      assert.ok(!node.solId?.startsWith('CrewBattleNode'), `${planet.key} leaked Railjack node ${node.solId}`);
      assert.ok(!node.solId?.startsWith('PvpNode'), `${planet.key} leaked PvP node ${node.solId}`);
      assert.ok(!node.solId?.endsWith('Junction'), `${planet.key} leaked Junction as surface node ${node.solId}`);
      if (node.solId?.startsWith('EventNode')) {
        assert.equal(node.solId, 'EventNode763', `${planet.key} leaked non-Index EventNode ${node.solId}`);
      }
      const shortName = node.nameRaw.split('/').pop()!.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
      assert.ok(!RAILJACK_NODE_NAMES.has(shortName), `${planet.key} leaked Railjack node name ${node.nameRaw}`);
      assert.ok(!defunctNodes.has(shortName), `${planet.key} leaked defunct Star Chart 2.0 node ${node.nameRaw}`);
      assert.ok(!seenNames.has(shortName), `${planet.key} has duplicate node ${node.nameRaw}`);
      seenNames.add(shortName);
    }
  }
});

test('Atlas (Jordas Golem) and Mesa (Mutalist Alad V) route to Eris boss nodes on the 3D Star Chart', () => {
  const worldNodes = JSON.parse(
    readFileSync(new URL('../public/world-nodes.json', import.meta.url), 'utf8'),
  );
  const srcIdx = buildWorkflowSourceIndex({
    resourceCatalog: null,
    itemDetails: {
      '/Lotus/Types/Recipes/WarframeRecipes/BrawlerHelmetComponent': {
        drops: [{ location: 'Jordas Golem Assassinate, Rotation C', chance: 38.72 }],
      },
      '/Lotus/Types/Recipes/WarframeRecipes/GunslingerHelmetComponent': {
        drops: [{ location: 'Mutalist Alad V Assassinate, Rotation C', chance: 38.72 }],
      },
      '/Lotus/Types/Recipes/WarframeRecipes/IronframeChassisComponent': {
        drops: [{ location: 'Exploiter Orb', chance: 38.72 }],
      },
    },
    mods: [],
    relics: [],
    snapshot: null,
  });

  const atlasOpt = srcIdx.optionsByItemId.get('/Lotus/Types/Recipes/WarframeRecipes/BrawlerHelmetComponent')?.[0];
  assert.ok(atlasOpt);
  assert.equal(atlasOpt.stationKey, 'planet:Eris');
  assert.equal(atlasOpt.planetKey, 'Eris');
  assert.equal(atlasOpt.nodeRaw, 'Eris/Jordas Golem Assassinate');
  assert.equal(atlasOpt.rotation, 'C');

  const mesaOpt = srcIdx.optionsByItemId.get('/Lotus/Types/Recipes/WarframeRecipes/GunslingerHelmetComponent')?.[0];
  assert.ok(mesaOpt);
  assert.equal(mesaOpt.stationKey, 'planet:Eris');
  assert.equal(mesaOpt.nodeRaw, 'Eris/Mutalist Alad V Assassinate');

  const hildrynOpt = srcIdx.optionsByItemId.get('/Lotus/Types/Recipes/WarframeRecipes/IronframeChassisComponent')?.[0];
  assert.ok(hildrynOpt);
  assert.equal(hildrynOpt.stationKey, 'planet:Venus');

  const erisMap = buildPlanetNodeMap3D({
    planetKey: 'Eris',
    stops: [
      {
        id: 'stop:planet:Eris',
        stationKey: 'planet:Eris',
        kind: 'planet',
        planetKey: 'Eris',
        nameEn: 'Eris',
        nameZh: '阋神星',
        missions: [
          {
            key: 'eris-jordas',
            nodeRaw: 'Eris/Jordas Golem Assassinate',
            rotation: 'C',
            isPlanetPool: false,
            itemIds: ['/Lotus/Types/Recipes/WarframeRecipes/BrawlerHelmetBlueprint'],
            bestChance: 38.72,
            relicName: null,
            relicOwnedCount: null,
          },
        ],
        itemIds: ['/Lotus/Types/Recipes/WarframeRecipes/BrawlerHelmetBlueprint'],
        goalIds: ['/Lotus/Powersuits/Brawler/Brawler'],
        checkedCount: 0,
        allChecked: false,
      },
    ],
    worldNodes,
    checkedSet: new Set(),
  });

  const jordasNode = erisMap.nodes.find(n => n.solId === 'SolNode701');
  assert.ok(jordasNode, 'Eris should match SolNode701 for Jordas Golem Assassinate');
  assert.equal(jordasNode.active, true);
  assert.equal(jordasNode.kind, 'assassination');
  assert.equal(jordasNode.missionType, 'Assassination');
  assert.equal(jordasNode.minLevel, 32);
  assert.equal(jordasNode.maxLevel, 34);
  assert.equal(
    missionIconPath(jordasNode.kind, jordasNode.nameRaw),
    '/reference/bounties/mission-assassination.png',
  );
});
