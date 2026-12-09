import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFarmWorkflow,
  buildWorkflowCatalog,
  buildWorkflowSourceIndex,
  classifyNonDropSource,
  collectConnectedNodeIds,
  parseLocationPlanets,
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
  planetLevelRange,
  STAR_CHART_EXTERNAL_REALMS,
  STAR_CHART_JUNCTIONS,
  STAR_CHART_PLANET_BY_KEY,
  STAR_CHART_PLANETS,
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
        SolNode228: { name: 'Plains Of Eidolon', zh: '夜灵平野', planet: 'Earth', planetZh: '地球', missionType: 'Free Roam' },
        SolNode24: { name: 'Oro', zh: 'Oro', planet: 'Earth', planetZh: '地球', missionType: 'Assassination', nextNodes: ['SolNode26'] },
        SolNode26: { name: 'Lith', zh: 'Lith', planet: 'Earth', planetZh: '地球', missionType: 'Defense' },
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
