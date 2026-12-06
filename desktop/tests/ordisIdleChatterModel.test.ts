import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ORDIS_CHATTER_INTERVAL_MIN,
  DEFAULT_ORDIS_MOTION_INTERVAL_MIN,
  INVENTORY_SYNC_SCAN_COOLDOWN_MS,
  ORDIS_IDLE_FREQUENCY_INTERVALS_MS,
  ORDIS_IDLE_PREFS_KEY,
  buildContextFarmNudges,
  classifyPeriodicMissionTag,
  classifySeasonChallenge,
  computeEdgeRoamTarget,
  computeVoidPortalTarget,
  createActivityCompletedScanEvent,
  defaultOrdisIdlePrefs,
  detectTelemetryScanEvent,
  extractTelemetryBaseline,
  formatOrdisWorldNotice,
  getOrdisIdleLibraryStats,
  isOrdisNotificationTakeoverActive,
  normalizeOrdisIdlePrefs,
  parseOrdisIdlePrefs,
  pickOrdisIdleChatter,
  pickVoidPortalArrivalQuip,
  resolveAutonomousMotionDelayMs,
  resolveIdleChatterDelayMs,
  resolveInnerMonologueThresholdBoost,
  resolveProactiveSpeechCooldownMs,
  serializeOrdisIdlePrefs,
  type OrdisAlertAccent,
  type OrdisIdleCategory,
  type OrdisMonitorRect,
} from '../src/ordisIdleChatterModel.ts';
import { emptyWorld } from '../src/worldModel.ts';

function isInsideSafeEdgeBand(
  petX: number,
  petY: number,
  monitor: OrdisMonitorRect,
  petSize = 68,
  marginLogical = 22,
  topOffsetLogical = 76,
): boolean {
  const scale = monitor.scaleFactor > 0 ? monitor.scaleFactor : 1;
  const petPhys = Math.round(petSize * scale);
  const marginPhys = Math.round(marginLogical * scale);
  const topOffsetPhys = Math.round(topOffsetLogical * scale);
  const minX = Math.round(monitor.x + marginPhys);
  const maxX = Math.round(monitor.x + monitor.width - petPhys - marginPhys);
  const minY = Math.round(monitor.y + topOffsetPhys);
  const maxY = Math.round(monitor.y + monitor.height - petPhys - marginPhys);

  if (petX < minX || petX > maxX || petY < minY || petY > maxY) {
    return false;
  }

  const maxBandPhys = Math.round(28 * scale);
  const nearLeft = petX - minX <= maxBandPhys;
  const nearRight = maxX - petX <= maxBandPhys;
  const nearBottom = maxY - petY <= maxBandPhys;
  return nearLeft || nearRight || nearBottom;
}

test('Ordis idle prefs handle dual interval sliders, legacy migration, and takeover check', () => {
  assert.equal(ORDIS_IDLE_PREFS_KEY, 'tennoledger.ordis-idle-chatter.v1');
  const defaults = defaultOrdisIdlePrefs();
  assert.deepEqual(defaults, {
    enabled: true,
    frequency: 'normal',
    chatterIntervalMinutes: DEFAULT_ORDIS_CHATTER_INTERVAL_MIN,
    autonomousMotion: true,
    motionIntervalMinutes: DEFAULT_ORDIS_MOTION_INTERVAL_MIN,
    takeoverNotifications: true,
  });

  assert.deepEqual(parseOrdisIdlePrefs(null), defaults);
  assert.deepEqual(parseOrdisIdlePrefs(''), defaults);
  assert.deepEqual(parseOrdisIdlePrefs('{bad-json'), defaults);
  assert.deepEqual(parseOrdisIdlePrefs('[]'), defaults);

  // Legacy schema migration: idleMotion -> autonomousMotion, maps legacy frequency -> chatterIntervalMinutes
  const migrated = parseOrdisIdlePrefs(
    JSON.stringify({
      enabled: false,
      idleMotion: false,
      frequency: 'chatty',
      categories: { puns: false, loreAndWeird: false, farmNudges: false },
    }),
  );
  assert.deepEqual(migrated, {
    enabled: false,
    frequency: 'chatty',
    chatterIntervalMinutes: 5,
    autonomousMotion: false,
    motionIntervalMinutes: DEFAULT_ORDIS_MOTION_INTERVAL_MIN,
    takeoverNotifications: true,
  });

  // Explicit autonomousMotion and slider values clamp and round-trip cleanly
  const explicit = normalizeOrdisIdlePrefs({
    idleMotion: false,
    autonomousMotion: true,
    takeoverNotifications: false,
    chatterIntervalMinutes: 40,
    motionIntervalMinutes: 12,
  });
  assert.deepEqual(explicit, {
    enabled: true,
    frequency: 'low',
    chatterIntervalMinutes: 40,
    autonomousMotion: true,
    motionIntervalMinutes: 12,
    takeoverNotifications: false,
  });
  assert.deepEqual(parseOrdisIdlePrefs(serializeOrdisIdlePrefs(explicit)), explicit);

  const clampedBounds = normalizeOrdisIdlePrefs({
    chatterIntervalMinutes: 999,
    motionIntervalMinutes: -10,
  });
  assert.equal(clampedBounds.chatterIntervalMinutes, 60);
  assert.equal(clampedBounds.motionIntervalMinutes, 1);

  const invalidFreq = parseOrdisIdlePrefs(JSON.stringify({ frequency: 'hyper-fast' }));
  assert.equal(invalidFreq.frequency, 'normal');
  assert.equal(invalidFreq.chatterIntervalMinutes, 20);

  assert.equal(isOrdisNotificationTakeoverActive({ takeoverNotifications: true }, false), true);
  assert.equal(isOrdisNotificationTakeoverActive({ takeoverNotifications: true }, true), false);
  assert.equal(isOrdisNotificationTakeoverActive({ takeoverNotifications: false }, false), false);
  assert.equal(isOrdisNotificationTakeoverActive({ takeoverNotifications: false }, true), false);
});

test('resolveIdleChatterDelayMs, resolveAutonomousMotionDelayMs, and proactive cooldowns scale with sliders', () => {
  for (const freq of ['low', 'normal', 'chatty'] as const) {
    const bounds = ORDIS_IDLE_FREQUENCY_INTERVALS_MS[freq];
    assert.equal(resolveIdleChatterDelayMs(freq, 0), bounds.minMs);
    assert.equal(resolveIdleChatterDelayMs(freq, 1), bounds.maxMs);
    assert.equal(resolveIdleChatterDelayMs(freq, -5), bounds.minMs);
    assert.equal(resolveIdleChatterDelayMs(freq, 5), bounds.maxMs);
    const mid = resolveIdleChatterDelayMs(freq, 0.5);
    assert.ok(mid >= bounds.minMs && mid <= bounds.maxMs);
  }

  assert.equal(resolveIdleChatterDelayMs({ chatterIntervalMinutes: 20 }, 0), 20 * 60_000);
  assert.ok(resolveIdleChatterDelayMs({ chatterIntervalMinutes: 45 }, 0) > resolveIdleChatterDelayMs({ chatterIntervalMinutes: 20 }, 1));

  assert.equal(resolveAutonomousMotionDelayMs({ motionIntervalMinutes: 5 }, false, 0), 5 * 60_000);
  assert.ok(
    resolveAutonomousMotionDelayMs({ motionIntervalMinutes: 5 }, true, 0) >
      resolveAutonomousMotionDelayMs({ motionIntervalMinutes: 5 }, false, 0),
  );
  assert.equal(resolveAutonomousMotionDelayMs({ motionIntervalMinutes: 15 }, false, 0), 15 * 60_000);

  assert.equal(resolveProactiveSpeechCooldownMs({ chatterIntervalMinutes: 20 }), 10 * 60_000);
  assert.equal(resolveProactiveSpeechCooldownMs({ chatterIntervalMinutes: 60 }), 30 * 60_000);
  assert.ok(
    resolveInnerMonologueThresholdBoost({ chatterIntervalMinutes: 60 }) >
      resolveInnerMonologueThresholdBoost({ chatterIntervalMinutes: 5 }),
  );
});

test('local 46-line Ordis corpus weights pun/weird majority (~67%), covers all 4 categories, and avoids repeats', () => {
  const stats = getOrdisIdleLibraryStats();
  assert.equal(stats.total, 46);
  assert.ok(stats.puns >= 12);
  assert.ok(stats.weird >= 8);
  assert.ok(stats.lore >= 8);
  assert.ok(stats.farm >= 8);
  assert.equal(stats.total, stats.puns + stats.weird + stats.lore + stats.farm);

  const prefs = defaultOrdisIdlePrefs();
  const categories: readonly OrdisIdleCategory[] = ['pun', 'weird', 'lore', 'farm'];

  // Weighted 6-step default schedule hits all 4 categories within seeds 0..5
  const rotatedCats = new Set<OrdisIdleCategory>();
  const firstSixIds = new Set<string>();
  for (let seed = 0; seed < 6; seed += 1) {
    const item = pickOrdisIdleChatter({ prefs, en: false, seed });
    assert.ok(item);
    rotatedCats.add(item.category);
    firstSixIds.add(item.id);
  }
  assert.deepEqual([...rotatedCats].sort(), [...categories].sort());
  assert.equal(firstSixIds.size, 6, 'expected repeated pun/weird slots in one cycle to pick distinct lines');

  // Across 60 seeds, iconic Ordis pun + weird dominate (~60–67%) while lore & farm surface regularly
  const counts: Record<OrdisIdleCategory, number> = { pun: 0, weird: 0, lore: 0, farm: 0 };
  for (let seed = 0; seed < 60; seed += 1) {
    const item = pickOrdisIdleChatter({ prefs, en: false, seed });
    assert.ok(item);
    counts[item.category] += 1;
  }
  const punWeirdRatio = (counts.pun + counts.weird) / 60;
  assert.ok(
    punWeirdRatio >= 0.6 && punWeirdRatio <= 0.7,
    `expected pun+weird ratio in [0.60, 0.70], got ${punWeirdRatio.toFixed(3)}`,
  );
  assert.ok(counts.lore >= 8 && counts.farm >= 8, `expected lore & farm to surface regularly, got ${JSON.stringify(counts)}`);

  // Force category works for every category in both ZH and EN
  for (const category of categories) {
    for (const en of [false, true]) {
      const seen = new Set<string>();
      for (let seed = 0; seed < 12; seed += 1) {
        const picked = pickOrdisIdleChatter({ prefs, en, seed, forceCategory: category });
        assert.ok(picked);
        assert.equal(picked.category, category);
        assert.ok(picked.text.trim().length > 0);
        assert.ok(picked.durationMs >= 6400 && picked.durationMs <= 9200);
        seen.add(picked.id);
      }
      assert.ok(seen.size >= 6);
    }
  }

  // 18-ID deduplication avoids repeats while fresh lines exist across default rotation
  const recentIds: string[] = [];
  for (let i = 0; i < 18; i += 1) {
    const item = pickOrdisIdleChatter({
      prefs,
      en: false,
      recentIds,
      seed: i,
    });
    assert.ok(item);
    assert.equal(recentIds.includes(item.id), false);
    recentIds.push(item.id);
  }
});

test('all idle chatter, lore, farm, arrival, and scan lines maintain authentic Ordis voice with zero banned slang or fourth-wall copy', () => {
  const prefs = defaultOrdisIdlePrefs();
  const bannedSubstrings = [
    '中枢碎片密档',
    '北京时间',
    '光车',
    '遗物概率档案',
    '伤害力学笔记',
    '精通段位提示',
    '水一波',
    '白嫖',
    '稳赚白金的小活儿',
    '相当香',
    '紧急福利警报',
    '战术提醒',
    '星图雷达命中',
    '趁热去刷一波',
    '温馨提示',
    '提醒一下',
    '完全不挡您的主视野',
    '安全屏幕边缘',
    '紧盯星图与账本动态',
    '指挥官威武',
    '账本已全部归档完毕',
    '蓝土豆',
    '金土豆',
    '核桃',
    'TennoLedger inventory',
    'Heads-up:',
    'Friendly reminder:',
    '00:00 UTC',
    '13:00 UTC',
  ];

  const assertAuthentic = (label: string, combinedText: string) => {
    for (const banned of bannedSubstrings) {
      assert.equal(
        combinedText.includes(banned),
        false,
        `${label} contained banned term "${banned}": ${combinedText}`,
      );
    }
  };

  // Check all 46 static lines across all 4 categories in both ZH & EN, plus lore glitch density
  const categories: readonly OrdisIdleCategory[] = ['pun', 'weird', 'lore', 'farm'];
  let loreGlitchCountZh = 0;
  let loreGlitchCountEn = 0;

  for (const category of categories) {
    for (const en of [false, true]) {
      const seen = new Map<string, string>();
      for (let seed = 0; seed < 20; seed += 1) {
        const item = pickOrdisIdleChatter({ prefs, en, seed, forceCategory: category });
        assert.ok(item);
        const full = `${item.text}${item.glitchText ?? ''}${item.afterGlitchText ?? ''}`;
        assertAuthentic(`${category}/${en ? 'en' : 'zh'}/${item.id}`, full);
        if (!seen.has(item.id)) {
          seen.set(item.id, full);
          if (category === 'lore' && item.glitchText) {
            if (en) loreGlitchCountEn += 1;
            else loreGlitchCountZh += 1;
          }
          if (item.id === 'lore-ordan-origin') {
            assert.ok(item.glitchText, 'lore-ordan-origin must trigger a suppressed memory glitch');
            assert.equal(item.heavyGlitch, true);
            assert.equal(full.includes('在成为奥迪斯之前，他'), false);
          }
        }
      }
    }
  }
  assert.ok(loreGlitchCountZh >= 4, `expected >= 4 glitched ZH lore lines, got ${loreGlitchCountZh}`);
  assert.ok(loreGlitchCountEn >= 4, `expected >= 4 glitched EN lore lines, got ${loreGlitchCountEn}`);

  // Check all 6 Void portal arrival lines in both ZH & EN, requiring >= 3 glitched lines
  for (const en of [false, true]) {
    let arrivalGlitches = 0;
    const seen = new Set<string>();
    for (let seed = 0; seed < 6; seed += 1) {
      const quip = pickVoidPortalArrivalQuip(en, seed);
      const full = `${quip.text}${quip.glitchText ?? ''}${quip.afterGlitchText ?? ''}`;
      assertAuthentic(`void-arrival/${en ? 'en' : 'zh'}/${quip.id}`, full);
      if (!seen.has(quip.id)) {
        seen.add(quip.id);
        if (quip.glitchText) arrivalGlitches += 1;
      }
    }
    assert.equal(seen.size, 6);
    assert.ok(arrivalGlitches >= 3, `expected >= 3 glitched arrival lines (${en ? 'en' : 'zh'}), got ${arrivalGlitches}`);
  }

  // Check live context farm nudges and telemetry scan events in both ZH & EN
  const nowMs = Date.parse('2026-12-02T12:00:00Z');
  const activation = new Date(nowMs - 600_000).toISOString();
  const expiry = new Date(nowMs + 3_600_000).toISOString();
  const world = emptyWorld();
  world.voidTraders = [
    {
      Activation: { $date: { $numberLong: String(nowMs - 600_000) } },
      Expiry: { $date: { $numberLong: String(nowMs + 3_600_000) } },
      Node: 'Larunda Relay (Mercury)',
    },
  ];
  world.arbitrations = [
    {
      id: 'arb-voice',
      kind: 'arbitration',
      nodeId: 'SolNode1',
      node: 'Casta (Ceres)',
      planet: 'Ceres',
      missionType: 'Defense',
      faction: 'Grineer',
      steelPath: false,
      activation,
      expiry,
      rewards: [],
      rating: 'S',
      predicted: false,
    },
  ];
  world.rewardMissions = [
    {
      id: 'inv-voice',
      kind: 'invasion',
      nodeId: 'SolNode2',
      node: 'Helene (Saturn)',
      planet: 'Saturn',
      missionType: 'Defense',
      activation,
      expiry,
      side: 'attacker',
      faction: 'Grineer',
      progressPercent: 45,
      requiredCompletions: 3,
      eventTarget: null,
      rewards: [
        {
          id: '/Lotus/Types/Recipes/Components/OrokinCatalystBlueprint',
          name: 'Orokin Catalyst Blueprint',
          quantity: 1,
          category: 'catalyst',
        },
      ],
    },
  ];
  world.cycles = [
    { id: 'cetusCycle', name: 'Cetus', state: 'night', nextState: 'day', expiry },
  ];
  world.fissures = [
    {
      id: 'fis-voice',
      kind: 'fissure',
      nodeId: 'SolNode3',
      node: 'Tuvul Commons (Zariman)',
      planet: 'Zariman',
      missionType: 'Void Cascade',
      faction: 'Grineer',
      tier: 'Omnia',
      steelPath: true,
      activation,
      expiry,
      rewards: [],
      predicted: false,
    },
  ];

  const base = extractTelemetryBaseline('acc-voice', {
    capturedAt: '2026-12-02T10:00:00Z',
    counts: { '/Lotus/ItemA': 10, '/Lotus/Types/Items/MiscItems/AlloyPlate': 100 },
    activity: {
      capturedAt: '2026-12-02T10:00:00Z',
      completedSorties: [],
      lastSortieRewardAt: null,
      periodicCompletions: [],
      entratiVaultCount: 0,
      conquestCompleted: [],
      completedSeasonChallenges: [],
      calendarCompletedChallengeDay: 0,
      endlessXp: [],
    },
  });
  assert.ok(base);

  for (const en of [false, true]) {
    const nudges = buildContextFarmNudges(
      {
        world,
        collection: { pendingRecipes: { '/Lotus/RecipeA': 1 } },
        todoSummary: { triggeredNowCount: 2, readyNowCount: 2 },
        nowMs,
      },
      en,
    );
    assert.equal(nudges.length, 7);
    for (const nudge of nudges) {
      assertAuthentic(
        `ctx-farm/${en ? 'en' : 'zh'}/${nudge.id}`,
        `${nudge.text}${nudge.glitchText ?? ''}${nudge.afterGlitchText ?? ''}`,
      );
    }

    const scanVariants = [
      detectTelemetryScanEvent({
        prev: base,
        next: { ...base, capturedAt: '2026-12-02T10:05:00Z', calendarChallengeDay: 1 },
        lastInventoryScanAtMs: 0,
        nowMs,
        en,
      }).event,
      detectTelemetryScanEvent({
        prev: base,
        next: { ...base, capturedAt: '2026-12-02T10:05:00Z', itemCount: 14, discreteCounts: { '/Lotus/ItemA': 14 } },
        lastInventoryScanAtMs: 0,
        nowMs,
        en,
        seed: 0,
      }).event,
      detectTelemetryScanEvent({
        prev: base,
        next: {
          ...base,
          capturedAt: '2026-12-02T10:05:00Z',
          resourceCounts: { '/Lotus/Types/Items/MiscItems/AlloyPlate': 500 },
        },
        lastInventoryScanAtMs: 0,
        nowMs,
        en,
        seed: 1,
      }).event,
      detectTelemetryScanEvent({
        prev: base,
        next: {
          ...base,
          capturedAt: '2026-12-02T10:05:00Z',
          itemCount: 6,
          discreteCounts: { '/Lotus/ItemA': 6 },
        },
        lastInventoryScanAtMs: 0,
        nowMs,
        en,
        seed: 0,
      }).event,
      createActivityCompletedScanEvent({ kind: 'sortie', stage: 2 }, en),
      createActivityCompletedScanEvent({ kind: 'sortie', stage: 3 }, en),
      createActivityCompletedScanEvent({ kind: 'hardDaily', tag: 'HardDaily1' }, en),
    ];
    for (const ev of scanVariants) {
      assert.ok(ev);
      assertAuthentic(
        `telemetry/${en ? 'en' : 'zh'}/${ev.id}`,
        `${ev.text}${ev.glitchText ?? ''}${ev.afterGlitchText ?? ''}`,
      );
    }
  }
});

test('pickVoidPortalArrivalQuip returns crisp bilingual Void-jump remarks', () => {
  for (const en of [false, true]) {
    const ids = new Set<string>();
    for (let seed = 0; seed < 8; seed += 1) {
      const quip = pickVoidPortalArrivalQuip(en, seed);
      assert.ok(quip.id.startsWith('void-arrival-'));
      assert.ok(quip.text.trim().length > 0);
      assert.ok(quip.durationMs >= 4800 && quip.durationMs <= 7600);
      ids.add(quip.id);
    }
    assert.ok(ids.size >= 4, `expected at least 4 unique arrival quips, got ${ids.size}`);
  }
});

test('buildContextFarmNudges generates live Star Chart, Foundry, and Todo nudges without API keys', () => {
  const nowMs = Date.parse('2026-12-02T12:00:00Z');
  const activation = new Date(nowMs - 600_000).toISOString();
  const expiry = new Date(nowMs + 3_600_000).toISOString();

  const world = emptyWorld();
  world.voidTraders = [
    {
      Activation: { $date: { $numberLong: String(nowMs - 600_000) } },
      Expiry: { $date: { $numberLong: String(nowMs + 3_600_000) } },
      Node: 'Larunda Relay (Mercury)',
    },
  ];
  world.arbitrations = [
    {
      id: 'arb-1',
      kind: 'arbitration',
      nodeId: 'SolNode1',
      node: 'Casta (Ceres)',
      planet: 'Ceres',
      missionType: 'Defense',
      faction: 'Grineer',
      steelPath: false,
      activation,
      expiry,
      rewards: [],
      rating: 'S',
      predicted: false,
    },
  ];
  world.rewardMissions = [
    {
      id: 'inv-1',
      kind: 'invasion',
      nodeId: 'SolNode2',
      node: 'Helene (Saturn)',
      planet: 'Saturn',
      missionType: 'Defense',
      activation,
      expiry,
      side: 'attacker',
      faction: 'Grineer',
      progressPercent: 45,
      requiredCompletions: 3,
      eventTarget: null,
      rewards: [
        {
          id: '/Lotus/Types/Recipes/Components/OrokinCatalystBlueprint',
          name: 'Orokin Catalyst Blueprint',
          quantity: 1,
          category: 'catalyst',
        },
      ],
    },
  ];
  world.cycles = [
    {
      id: 'cetusCycle',
      name: 'Cetus',
      state: 'night',
      nextState: 'day',
      expiry,
    },
  ];
  world.fissures = [
    {
      id: 'fis-1',
      kind: 'fissure',
      nodeId: 'SolNode3',
      node: 'Tuvul Commons (Zariman)',
      planet: 'Zariman',
      missionType: 'Void Cascade',
      faction: 'Grineer',
      tier: 'Omnia',
      steelPath: true,
      activation,
      expiry,
      rewards: [],
      predicted: false,
    },
  ];

  const nudgesZh = buildContextFarmNudges(
    {
      world,
      collection: {
        pendingRecipes: { '/Lotus/Types/Recipes/Weapons/Foo': 1, '/Lotus/Types/Recipes/Weapons/Bar': 1 },
      },
      todoSummary: { triggeredNowCount: 2, readyNowCount: 3 },
      nowMs,
    },
    false,
  );

  assert.ok(nudgesZh.some(n => n.id.startsWith('ctx-baro-') && n.glitchText));
  assert.ok(nudgesZh.some(n => n.id === 'ctx-arb-arb-1' && n.text.includes('Casta')));
  assert.ok(nudgesZh.some(n => n.id === 'ctx-reward-inv-1' && n.text.includes('奥罗金催化剂')));
  assert.ok(nudgesZh.some(n => n.id === 'ctx-cetus-night' && n.text.includes('夜灵')));
  assert.ok(nudgesZh.some(n => n.id === 'ctx-fissure-fis-1' && n.text.includes('全能')));
  assert.ok(nudgesZh.some(n => n.id === 'ctx-foundry-2' && n.text.includes('2')));
  assert.ok(nudgesZh.some(n => n.id === 'ctx-todo-2' && n.actionKind === 'todo'));

  const pickedLive = pickOrdisIdleChatter({
    prefs: defaultOrdisIdlePrefs(),
    en: false,
    context: { world, nowMs },
    seed: 0,
    forceCategory: 'farm',
  });
  assert.ok(pickedLive?.id.startsWith('ctx-'));

  // Default weighted rotation (seed 5 hits the first farm slot) also surfaces live context nudges
  const pickedLiveDefault = pickOrdisIdleChatter({
    prefs: defaultOrdisIdlePrefs(),
    en: false,
    context: { world, nowMs },
    seed: 5,
  });
  assert.equal(pickedLiveDefault?.category, 'farm');
  assert.ok(pickedLiveDefault?.id.startsWith('ctx-'));
});

test('computeEdgeRoamTarget cruises safely on edge bands, avoids center and titlebar across DPI & monitors', () => {
  const monitors: readonly OrdisMonitorRect[] = [
    { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1 },
    { x: -2560, y: 0, width: 2560, height: 1400, scaleFactor: 1.5 },
  ];

  for (const monitor of monitors) {
    const scale = monitor.scaleFactor;
    const petPhys = Math.round(68 * scale);
    const marginPhys = Math.round(22 * scale);
    const topOffsetPhys = Math.round(76 * scale);
    const starts = [
      // bottom-right corner
      { petX: monitor.x + monitor.width - petPhys - marginPhys, petY: monitor.y + monitor.height - petPhys - marginPhys },
      // mid-left edge
      { petX: monitor.x + marginPhys, petY: monitor.y + Math.round(monitor.height * 0.5) },
      // bottom-center edge
      { petX: monitor.x + Math.round(monitor.width * 0.5), petY: monitor.y + monitor.height - petPhys - marginPhys },
      // user dragged near screen center -> should pull onto nearest edge band, never stay in center
      { petX: monitor.x + Math.round(monitor.width * 0.5), petY: monitor.y + Math.round(monitor.height * 0.5) },
    ];

    for (const start of starts) {
      for (let seed = 0; seed < 16; seed += 1) {
        const target = computeEdgeRoamTarget({
          petX: start.petX,
          petY: start.petY,
          monitor,
          petSize: 68,
          marginLogical: 22,
          topOffsetLogical: 76,
          seed,
        });
        assert.ok(target, `expected edge roam target on monitor ${monitor.width}x${monitor.height}`);
        assert.ok(
          target.petY >= monitor.y + topOffsetPhys,
          `target.petY=${target.petY} violated topOffsetPhys=${monitor.y + topOffsetPhys}`,
        );
        assert.equal(
          isInsideSafeEdgeBand(target.petX, target.petY, monitor, 68, 22, 76),
          true,
          `target (${target.petX}, ${target.petY}) landed outside safe edge band`,
        );
        assert.ok(target.facing === 'left' || target.facing === 'right');
      }
    }
  }

  // Tiny/invalid monitor gracefully returns null
  assert.equal(
    computeEdgeRoamTarget({
      petX: 0,
      petY: 0,
      monitor: { x: 0, y: 0, width: 80, height: 80, scaleFactor: 1 },
    }),
    null,
  );
});

test('computeVoidPortalTarget jumps to far safe edge anchor (>= 38% diagonal) on the same monitor', () => {
  const monitors: readonly OrdisMonitorRect[] = [
    { x: 0, y: 0, width: 1920, height: 1040, scaleFactor: 1 },
    { x: 1920, y: 0, width: 3840, height: 2100, scaleFactor: 2 },
  ];

  for (const monitor of monitors) {
    const scale = monitor.scaleFactor;
    const petPhys = Math.round(68 * scale);
    const marginPhys = Math.round(22 * scale);
    const diag = Math.hypot(monitor.width, monitor.height);
    const minJumpDist = diag * 0.38;

    const startX = monitor.x + monitor.width - petPhys - marginPhys;
    const startY = monitor.y + monitor.height - petPhys - marginPhys;

    const landed = new Set<string>();
    for (let seed = 0; seed < 24; seed += 1) {
      const target = computeVoidPortalTarget({
        petX: startX,
        petY: startY,
        monitor,
        petSize: 68,
        marginLogical: 22,
        topOffsetLogical: 76,
        seed,
      });
      assert.ok(target);
      assert.equal(
        isInsideSafeEdgeBand(target.petX, target.petY, monitor, 68, 22, 76),
        true,
        `portal target (${target.petX}, ${target.petY}) left safe edge band`,
      );
      const dist = Math.hypot(target.petX - startX, target.petY - startY);
      assert.ok(
        dist >= minJumpDist - 1,
        `portal jump dist ${dist.toFixed(1)} < 38% diagonal ${minJumpDist.toFixed(1)}`,
      );
      landed.add(`${Math.round(target.petX / 100)}:${Math.round(target.petY / 100)}`);
    }
    assert.ok(landed.size >= 3, 'expected Void portal to reach multiple far edge anchors');
  }

  assert.equal(
    computeVoidPortalTarget({
      petX: 0,
      petY: 0,
      monitor: { x: 0, y: 0, width: 0, height: 0, scaleFactor: 1 },
    }),
    null,
  );
});

test('telemetry scan detection fires immediately for weekly/daily completions and throttles inventory sync', () => {
  assert.equal(INVENTORY_SYNC_SCAN_COOLDOWN_MS, 1_200_000);
  assert.equal(extractTelemetryBaseline('acc-1', null), null);
  assert.equal(extractTelemetryBaseline('acc-1', {}), null);

  const base = extractTelemetryBaseline('acc-1', {
    capturedAt: '2026-12-02T10:00:00Z',
    counts: { '/Lotus/ItemA': 10, '/Lotus/ItemB': 5 },
    activity: {
      capturedAt: '2026-12-02T10:00:00Z',
      completedSorties: [],
      lastSortieRewardAt: null,
      periodicCompletions: [],
      entratiVaultCount: 1,
      conquestCompleted: [],
      completedSeasonChallenges: ['nw-1'],
      calendarCompletedChallengeDay: 2,
      endlessXp: [{ category: 'EXC_NORMAL', earn: 1000, claim: 0, tierCount: 10, completedTiers: 2 }],
    },
  });
  assert.ok(base);
  assert.equal(base.itemCount, 15);
  assert.equal(base.entratiVaultCount, 1);
  assert.equal(base.endlessXpTotal, 1000);

  // First snapshot (prev=null) and account scope change never fire false scans
  assert.deepEqual(
    detectTelemetryScanEvent({
      prev: null,
      next: base,
      lastInventoryScanAtMs: 0,
      nowMs: 1_000_000,
      en: false,
    }),
    { event: null, didInventoryScan: false },
  );

  const otherScope = { ...base, scope: 'acc-2', entratiVaultCount: 3 };
  assert.deepEqual(
    detectTelemetryScanEvent({
      prev: base,
      next: otherScope,
      lastInventoryScanAtMs: 0,
      nowMs: 1_000_000,
      en: false,
    }),
    { event: null, didInventoryScan: false },
  );

  // Weekly completion bypasses 3-min cooldown AND economy suppression
  const netracellDone = { ...base, capturedAt: '2026-12-02T10:00:30Z', entratiVaultCount: 2 };
  const weeklyRes = detectTelemetryScanEvent({
    prev: base,
    next: netracellDone,
    lastInventoryScanAtMs: 999_000,
    nowMs: 1_000_000,
    en: false,
    suppressedByEconomyReaction: true,
  });
  assert.equal(weeklyRes.event?.reason, 'weekly_complete');
  assert.equal(weeklyRes.didInventoryScan, false);

  // Daily sortie completion bypasses 3-min cooldown
  const sortieDone = {
    ...base,
    capturedAt: '2026-12-02T10:01:00Z',
    sortieCount: 1,
    lastSortieRewardAt: '2026-12-02T10:01:00Z',
  };
  const dailyRes = detectTelemetryScanEvent({
    prev: base,
    next: sortieDone,
    lastInventoryScanAtMs: 999_000,
    nowMs: 1_000_000,
    en: true,
  });
  assert.equal(dailyRes.event?.reason, 'daily_complete');
  assert.equal(dailyRes.didInventoryScan, false);
  assert.ok(dailyRes.event?.glitchText);

  // Inventory sync respects 3-minute cooldown & economy suppression
  const invChanged = { ...base, capturedAt: '2026-12-02T10:02:00Z', itemCount: 20 };
  assert.deepEqual(
    detectTelemetryScanEvent({
      prev: base,
      next: invChanged,
      lastInventoryScanAtMs: 1_000_000,
      nowMs: 1_000_000 + INVENTORY_SYNC_SCAN_COOLDOWN_MS - 1,
      en: false,
    }),
    { event: null, didInventoryScan: false },
  );

  assert.deepEqual(
    detectTelemetryScanEvent({
      prev: base,
      next: invChanged,
      lastInventoryScanAtMs: 1_000_000,
      nowMs: 1_000_000 + INVENTORY_SYNC_SCAN_COOLDOWN_MS + 1000,
      en: false,
      suppressedByEconomyReaction: true,
    }),
    { event: null, didInventoryScan: false },
  );

  const invOk = detectTelemetryScanEvent({
    prev: base,
    next: invChanged,
    lastInventoryScanAtMs: 1_000_000,
    nowMs: 1_000_000 + INVENTORY_SYNC_SCAN_COOLDOWN_MS,
    en: false,
    seed: 0,
  });
  assert.equal(invOk.event?.reason, 'inventory_sync');
  assert.equal(invOk.didInventoryScan, true);
  assert.ok(invOk.event?.text.includes('收获满满'));
  assert.doesNotMatch(invOk.event?.text ?? '', /\d/);

  const invOkEn = detectTelemetryScanEvent({
    prev: base,
    next: invChanged,
    lastInventoryScanAtMs: 1_000_000,
    nowMs: 1_000_000 + INVENTORY_SYNC_SCAN_COOLDOWN_MS,
    en: true,
    seed: 0,
  });
  assert.equal(invOkEn.event?.reason, 'inventory_sync');
  assert.match(invOkEn.event?.text ?? '', /haul|Pockets full/i);
  assert.doesNotMatch(invOkEn.event?.text ?? '', /\d/);

  // Live game-activity-completed event formatting
  const stage2 = createActivityCompletedScanEvent({ kind: 'sortie', stage: 2 }, false);
  assert.equal(stage2?.reason, 'daily_complete');
  assert.ok(stage2?.text.includes('2/3'));

  const stage3 = createActivityCompletedScanEvent({ kind: 'sortie', stage: 3 }, true);
  assert.equal(stage3?.reason, 'daily_complete');
  assert.ok(stage3?.glitchText);

  const hardDaily = createActivityCompletedScanEvent({ kind: 'hardDaily', tag: 'HardDaily7' }, false);
  assert.equal(hardDaily?.reason, 'daily_complete');
  assert.ok(hardDaily?.text.includes('钢铁'));

  assert.equal(createActivityCompletedScanEvent({ kind: 'unknown' }, false), null);
});

test('inventory telemetry scan excludes bulk stackable resources (Alloy Plate, Nano Spores, etc.) from discrete item count', () => {
  const before = extractTelemetryBaseline('acc-1', {
    capturedAt: '2026-12-03T10:00:00Z',
    counts: {
      '/Lotus/Types/Items/MiscItems/AlloyPlate': 100_000,
      '/Lotus/Types/Items/MiscItems/Nanospores': 80_000,
      '/Lotus/Types/Gameplay/Zariman/Resources/ZarimanMiscItemA': 25,
      '/Lotus/Types/Recipes/WarframeRecipes/PriestChassisBlueprint': 4,
      '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod': 10,
    },
  });
  assert.ok(before);
  // Only discrete items (Harrow Chassis + Serration) count toward itemCount, not 180,025 bulk resources!
  assert.equal(before.itemCount, 14);

  // Mission drops +1200 Alloy Plate, +900 Nano Spores, +1 Harrow Chassis, +2 Mods
  const afterLoot = extractTelemetryBaseline('acc-1', {
    capturedAt: '2026-12-03T10:05:00Z',
    counts: {
      '/Lotus/Types/Items/MiscItems/AlloyPlate': 101_200,
      '/Lotus/Types/Items/MiscItems/Nanospores': 80_900,
      '/Lotus/Types/Gameplay/Zariman/Resources/ZarimanMiscItemA': 30,
      '/Lotus/Types/Recipes/WarframeRecipes/PriestChassisBlueprint': 5,
      '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod': 12,
    },
  });
  assert.ok(afterLoot);
  assert.equal(afterLoot.itemCount, 17);

  for (let seed = 0; seed < 4; seed += 1) {
    const lootScanZh = detectTelemetryScanEvent({
      prev: before,
      next: afterLoot,
      lastInventoryScanAtMs: 1_000_000,
      nowMs: 1_000_000 + INVENTORY_SYNC_SCAN_COOLDOWN_MS,
      en: false,
      seed,
    });
    assert.equal(lootScanZh.event?.reason, 'inventory_sync');
    assert.match(lootScanZh.event?.text ?? '', /收获满满|满载而归|大丰收/);
    assert.doesNotMatch(lootScanZh.event?.text ?? '', /\d|\+/);

    const lootScanEn = detectTelemetryScanEvent({
      prev: before,
      next: afterLoot,
      lastInventoryScanAtMs: 1_000_000,
      nowMs: 1_000_000 + INVENTORY_SYNC_SCAN_COOLDOWN_MS,
      en: true,
      seed,
    });
    assert.equal(lootScanEn.event?.reason, 'inventory_sync');
    assert.match(lootScanEn.event?.text ?? '', /haul|Pockets full/i);
    assert.doesNotMatch(lootScanEn.event?.text ?? '', /\d|\+/);
  }

  const afterResourcesOnly = extractTelemetryBaseline('acc-1', {
    capturedAt: '2026-12-03T10:10:00Z',
    counts: {
      '/Lotus/Types/Items/MiscItems/AlloyPlate': 101_200,
      '/Lotus/Types/Items/MiscItems/Nanospores': 80_900,
      '/Lotus/Types/Gameplay/Zariman/Resources/ZarimanMiscItemA': 25,
      '/Lotus/Types/Recipes/WarframeRecipes/PriestChassisBlueprint': 4,
      '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod': 10,
    },
  });
  const resourceOnlyScan = detectTelemetryScanEvent({
    prev: before,
    next: afterResourcesOnly,
    lastInventoryScanAtMs: 1_000_000,
    nowMs: 1_000_000 + INVENTORY_SYNC_SCAN_COOLDOWN_MS,
    en: false,
    seed: 0,
  });
  assert.equal(resourceOnlyScan.event?.reason, 'inventory_sync');
  assert.match(resourceOnlyScan.event?.text ?? '', /收获满满|满载而归|大丰收/);
  assert.doesNotMatch(resourceOnlyScan.event?.text ?? '', /\d|类材料/);

  // Pure item/resource removal syncs use neutral cargo-check copy and never claim a loot haul
  const afterRemovalOnly = extractTelemetryBaseline('acc-1', {
    capturedAt: '2026-12-03T10:15:00Z',
    counts: {
      '/Lotus/Types/Items/MiscItems/AlloyPlate': 95_000,
      '/Lotus/Types/Items/MiscItems/Nanospores': 80_000,
      '/Lotus/Types/Gameplay/Zariman/Resources/ZarimanMiscItemA': 25,
      '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod': 8,
    },
  });
  for (let seed = 0; seed < 2; seed += 1) {
    const removalZh = detectTelemetryScanEvent({
      prev: before,
      next: afterRemovalOnly,
      lastInventoryScanAtMs: 1_000_000,
      nowMs: 1_000_000 + INVENTORY_SYNC_SCAN_COOLDOWN_MS,
      en: false,
      seed,
    });
    assert.equal(removalZh.event?.reason, 'inventory_sync');
    assert.match(removalZh.event?.text ?? '', /货舱刚对完账|例行清点完毕/);
    assert.doesNotMatch(removalZh.event?.text ?? '', /收获满满|满载而归|大丰收|\d/);

    const removalEn = detectTelemetryScanEvent({
      prev: before,
      next: afterRemovalOnly,
      lastInventoryScanAtMs: 1_000_000,
      nowMs: 1_000_000 + INVENTORY_SYNC_SCAN_COOLDOWN_MS,
      en: true,
      seed,
    });
    assert.equal(removalEn.event?.reason, 'inventory_sync');
    assert.match(removalEn.event?.text ?? '', /Hold synced|Routine cargo check/);
    assert.doesNotMatch(removalEn.event?.text ?? '', /haul|Pockets full|\d/i);
  }

  // Initial empty-to-full hydration never falsely triggers loot-haul copy
  const emptyStart = extractTelemetryBaseline('acc-1', {
    capturedAt: '2026-12-03T09:55:00Z',
    counts: {},
  });
  const hydratedScan = detectTelemetryScanEvent({
    prev: emptyStart,
    next: before,
    lastInventoryScanAtMs: 1_000_000,
    nowMs: 1_000_000 + INVENTORY_SYNC_SCAN_COOLDOWN_MS,
    en: false,
    seed: 0,
  });
  assert.equal(hydratedScan.event?.reason, 'inventory_sync');
  assert.doesNotMatch(hydratedScan.event?.text ?? '', /收获满满|满载而归|大丰收/);

  // Identical counts with updated capturedAt produce no false scan
  const unchanged = extractTelemetryBaseline('acc-1', {
    capturedAt: '2026-12-03T10:20:00Z',
    counts: {
      '/Lotus/Types/Items/MiscItems/AlloyPlate': 100_000,
      '/Lotus/Types/Items/MiscItems/Nanospores': 80_000,
      '/Lotus/Types/Gameplay/Zariman/Resources/ZarimanMiscItemA': 25,
      '/Lotus/Types/Recipes/WarframeRecipes/PriestChassisBlueprint': 4,
      '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod': 10,
    },
  });
  assert.deepEqual(
    detectTelemetryScanEvent({
      prev: before,
      next: unchanged,
      lastInventoryScanAtMs: 1_000_000,
      nowMs: 1_000_000 + INVENTORY_SYNC_SCAN_COOLDOWN_MS,
      en: false,
    }),
    { event: null, didInventoryScan: false },
  );
});

test('formatOrdisWorldNotice maps every WorldNotice kind to crisp tags, accents, and clickability', () => {
  const cases: ReadonlyArray<{
    kind: string;
    expectedAccent: OrdisAlertAccent;
    expectedClickable: boolean;
  }> = [
    { kind: 'fissure', expectedAccent: 'fissure', expectedClickable: true },
    { kind: 'arbitration', expectedAccent: 'arbitration', expectedClickable: true },
    { kind: 'bounty', expectedAccent: 'bounty', expectedClickable: true },
    { kind: 'reward', expectedAccent: 'reward', expectedClickable: true },
    { kind: 'alert', expectedAccent: 'reward', expectedClickable: true },
    { kind: 'cycle', expectedAccent: 'cycle', expectedClickable: true },
    { kind: 'riven-monitor', expectedAccent: 'riven', expectedClickable: true },
    { kind: 'conversation', expectedAccent: 'conversation', expectedClickable: true },
    { kind: 'test', expectedAccent: 'default', expectedClickable: false },
  ];

  for (const c of cases) {
    for (const en of [false, true]) {
      const formatted = formatOrdisWorldNotice(
        {
          id: `notice-${c.kind}`,
          kind: c.kind,
          title: 'Alert Title',
          body: 'Alert Body',
          createdAt: '2026-12-02T12:00:00Z',
        },
        en,
      );
      assert.equal(formatted.id, `notice-${c.kind}`);
      assert.equal(formatted.kind, c.kind);
      assert.equal(formatted.accent, c.expectedAccent);
      assert.equal(formatted.clickable, c.expectedClickable);
      assert.ok(formatted.tag.trim().length > 0);
      assert.equal(formatted.title, 'Alert Title');
      assert.ok(formatted.body === 'Alert Body');
      assert.ok(formatted.durationMs >= 7200 && formatted.durationMs <= 11500);
    }
  }
});

test('all static idle chatter and portal arrival ZH lines stay crisp within brevity budget', () => {
  const prefs = defaultOrdisIdlePrefs();
  for (const category of ['pun', 'weird', 'lore', 'farm'] as const) {
    for (let seed = 0; seed < 20; seed += 1) {
      const item = pickOrdisIdleChatter({ prefs, en: false, seed, forceCategory: category });
      assert.ok(item);
      const full = `${item.text}${item.glitchText ?? ''}${item.afterGlitchText ?? ''}`;
      assert.ok(
        full.length <= 52,
        `expected crisp ZH idle line (<= 52 chars) for ${item.id}, got ${full.length}: ${full}`,
      );
    }
  }
  for (let seed = 0; seed < 6; seed += 1) {
    const quip = pickVoidPortalArrivalQuip(false, seed);
    const full = `${quip.text}${quip.glitchText ?? ''}${quip.afterGlitchText ?? ''}`;
    assert.ok(
      full.length <= 42,
      `expected crisp ZH arrival line (<= 42 chars) for ${quip.id}, got ${full.length}: ${full}`,
    );
  }
});

test('dafeiyu idle chatter and portal arrival quips stay concise with zero Ordis leakage', () => {
  const prefs = defaultOrdisIdlePrefs();
  const ordisLeakRe = /\b(?:Ordis|Cephalon|Operator)\b|奥迪斯|中枢|指挥官/i;
  for (const category of ['pun', 'weird', 'lore', 'farm'] as const) {
    for (const en of [false, true]) {
      for (let seed = 0; seed < 4; seed += 1) {
        const item = pickOrdisIdleChatter({
          prefs,
          en,
          seed,
          forceCategory: category,
          appearance: 'dafeiyu',
        });
        assert.ok(item);
        assert.equal(item.glitchText, undefined);
        assert.doesNotMatch(item.text, ordisLeakRe);
        if (!en) {
          assert.ok(item.text.length <= 52, `expected <= 52 ZH chars for ${item.id}, got ${item.text.length}`);
        }
      }
    }
  }
  for (const en of [false, true]) {
    for (let seed = 0; seed < 2; seed += 1) {
      const arrival = pickVoidPortalArrivalQuip(en, seed, 'dafeiyu');
      assert.equal(arrival.glitchText, undefined);
      assert.doesNotMatch(arrival.text, ordisLeakRe);
      if (!en) {
        assert.ok(arrival.text.length <= 42);
      }
    }
  }
});

test('daily Nightmare, HardDaily, and daily Nightwave completions never trigger false weekly_complete scans', () => {
  assert.equal(classifyPeriodicMissionTag('NightmareNode1'), 'daily');
  assert.equal(classifyPeriodicMissionTag('HardDaily7'), 'daily');
  assert.equal(classifyPeriodicMissionTag('AlertMission3'), 'daily');
  assert.equal(classifyPeriodicMissionTag('TreasureHuntB'), 'weekly');
  assert.equal(classifyPeriodicMissionTag('HelpClem'), 'weekly');
  assert.equal(classifyPeriodicMissionTag('SomeUnknownTag'), 'other');
  assert.equal(classifySeasonChallenge('/Lotus/Types/Challenges/Seasons/Daily/DailyKill'), 'daily');
  assert.equal(classifySeasonChallenge('SeasonDailySwatter'), 'daily');
  assert.equal(
    classifySeasonChallenge('/Lotus/Types/Challenges/Seasons/Weekly/SeasonWeeklyCompleteNightmareMissions'),
    'weekly',
  );

  const nowMs = Date.parse('2026-12-03T12:00:00Z');
  const prev = extractTelemetryBaseline('acc-daily-vs-weekly', {
    capturedAt: '2026-12-03T11:50:00Z',
    counts: { '/Lotus/ItemA': 5 },
    activity: {
      capturedAt: '2026-12-03T11:50:00Z',
      periodicCompletions: [],
      completedSeasonChallenges: [],
      completedSeasonChallengeIds: [],
    },
  });
  assert.ok(prev);

  // Completing a daily Nightmare alert or HardDaily must never emit weekly_complete
  const afterDailyNightmare = extractTelemetryBaseline('acc-daily-vs-weekly', {
    capturedAt: '2026-12-03T11:55:00Z',
    counts: { '/Lotus/ItemA': 5 },
    activity: {
      capturedAt: '2026-12-03T11:55:00Z',
      periodicCompletions: [
        { tag: 'NightmareNode7', completedAt: '2026-12-03T11:54:00Z' },
        { tag: 'HardDaily3', completedAt: '2026-12-03T11:54:30Z' },
      ],
      completedSeasonChallenges: ['/Lotus/Types/Challenges/Seasons/Daily/DailyKill'],
      completedSeasonChallengeIds: ['693c1f0000000000000000a1'],
    },
  });
  assert.ok(afterDailyNightmare);
  const nightmareRes = detectTelemetryScanEvent({
    prev,
    next: afterDailyNightmare,
    lastInventoryScanAtMs: 0,
    nowMs,
    en: false,
  });
  assert.notEqual(nightmareRes.event?.reason, 'weekly_complete');
  assert.equal(nightmareRes.event?.reason, 'daily_complete');

  // Completing a genuinely weekly periodic task (TreasureHunt / HelpClem) does fire weekly_complete
  const afterMaroo = extractTelemetryBaseline('acc-daily-vs-weekly', {
    capturedAt: '2026-12-03T12:00:00Z',
    counts: { '/Lotus/ItemA': 5 },
    activity: {
      capturedAt: '2026-12-03T12:00:00Z',
      periodicCompletions: [
        { tag: 'NightmareNode7', completedAt: '2026-12-03T11:54:00Z' },
        { tag: 'TreasureHuntB', completedAt: '2026-12-03T11:59:00Z' },
      ],
      completedSeasonChallenges: ['/Lotus/Types/Challenges/Seasons/Daily/DailyKill'],
      completedSeasonChallengeIds: ['693c1f0000000000000000a1'],
    },
  });
  const marooRes = detectTelemetryScanEvent({
    prev: afterDailyNightmare,
    next: afterMaroo,
    lastInventoryScanAtMs: 0,
    nowMs,
    en: false,
  });
  assert.equal(marooRes.event?.reason, 'weekly_complete');
});
