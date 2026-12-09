import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  formatArbitrationEventLabel,
  localizeArbitrationQualityNote,
  runSourceLabel,
  runStatus,
} from '../src/arbitrationRunModel.ts';
import {
  BOUNTY_FARMING_RECOMMENDATIONS,
  findBountyJobRecommendation,
  listSyndicateTierOptions,
  resolveBountyRewardIcon,
} from '../src/bountyModel.ts';
import { buildTodayRecommendation } from '../src/routineModel.ts';
import { resolveRoutineActionVisual } from '../src/todoHudDisplayModel.ts';
import {
  collectTriggeredTodoNotices,
  createTodoItem,
  evaluateTodoAvailability,
  sanitizeTodoTrigger,
} from '../src/todoModel.ts';

const DESKTOP_DIR = path.resolve(import.meta.dirname, '..');
const PUB_DIR = path.join(DESKTOP_DIR, 'public');
const SRC_DIR = path.join(DESKTOP_DIR, 'src');

const readJson = <T = any>(rel: string): T =>
  JSON.parse(fs.readFileSync(path.join(PUB_DIR, rel), 'utf8')) as T;
const readSrc = (rel: string): string =>
  fs.readFileSync(path.join(SRC_DIR, rel), 'utf8');

const FALLBACK_WORLD_SNAPSHOT = {
  fissures: [
    {
      id: 'fissure:ukko',
      kind: 'fissure',
      nodeId: 'SolNode402',
      node: '乌科',
      planet: 'Void',
      missionType: 'Capture',
      faction: 'Orokin',
      tier: 'Neo',
      steelPath: false,
      voidStorm: false,
      activation: '2026-11-21T14:30:00Z',
      expiry: '2026-11-21T16:30:00Z',
      rewards: [],
      rating: null,
      predicted: false,
    },
  ],
  arbitrations: [
    {
      id: 'arb:tycho',
      kind: 'arbitration',
      nodeId: 'SolNode305',
      node: 'Tycho',
      planet: 'Lua',
      missionType: 'Survival',
      faction: 'Grineer',
      tier: null,
      steelPath: false,
      voidStorm: false,
      activation: '2026-11-21T15:00:00Z',
      expiry: '2026-11-21T16:00:00Z',
      rewards: [],
      rating: 'B',
      predicted: false,
    },
  ],
  rewardMissions: [
    {
      id: 'alert:exilus',
      source: 'alert',
      nodeId: 'SolNode131',
      node: '塞德娜',
      planet: 'Ceres',
      missionType: 'Defense',
      faction: 'Grineer',
      activation: '2026-11-21T14:00:00Z',
      expiry: '2026-11-21T17:00:00Z',
      completed: false,
      rewards: [
        {
          id: '/Lotus/Types/Items/MiscItems/UtilityUnlocker',
          name: 'Warframe特殊功能槽连接器',
          count: 1,
          category: 'exilus',
        },
      ],
    },
    {
      id: 'invasion:research',
      source: 'invasion',
      nodeId: 'SolNode149',
      node: 'Casta',
      planet: 'Ceres',
      missionType: 'Defense',
      faction: 'Grineer',
      activation: '2026-11-21T14:00:00Z',
      expiry: null,
      completed: false,
      rewards: [
        {
          id: '/Lotus/Types/Items/Research/EnergyComponent',
          name: '电磁力场装置',
          count: 3,
          category: 'other',
        },
        {
          id: '/Lotus/Types/Items/Research/BioComponent',
          name: '突变原聚合物',
          count: 3,
          category: 'other',
        },
        {
          id: '/Lotus/Types/Items/Research/ChemComponent',
          name: '爆燃喷射器',
          count: 3,
          category: 'other',
        },
      ],
    },
  ],
};

const worldSnapshot = fs.existsSync(path.join(PUB_DIR, 'qa/world-snapshot.json'))
  ? readJson<any>('qa/world-snapshot.json')
  : FALLBACK_WORLD_SNAPSHOT;
const bountyCatalog = readJson<any>('bounty-catalog.json');
const worldNodes = readJson<{ nodes: Record<string, any> }>('world-nodes.json').nodes;

test('R2-WORLD-01: runSourceLabel maps Rust live-ee-log / import-ee-log / offline-replay sources cleanly', () => {
  assert.equal(runSourceLabel('live-ee-log', false), '实时采集');
  assert.equal(runSourceLabel('live-ee-log', true), 'Live');
  assert.equal(runSourceLabel('import-ee-log', false), '日志导入');
  assert.equal(runSourceLabel('import-ee-log', true), 'Imported');
  assert.equal(runSourceLabel('offline-replay', false), '离线回放');
  assert.equal(runSourceLabel('offline-replay', true), 'Offline replay');
  assert.equal(runSourceLabel('live', true), 'Live');
  assert.equal(runSourceLabel('import', false), '日志导入');
});

test('R2-WORLD-02: localizeArbitrationQualityNote translates all 7 Rust Chinese notes and formatArbitrationEventLabel localizes zh-CN end events', () => {
  const rustQualityNotes = [
    '日志单行超限，已跳过',
    '半途开始采集，缺少任务起点',
    '日志超过五分钟没有事件',
    '房主迁移，统计可能不完整',
    '波次记录达到上限',
    '缺少首波起点',
    '采样数量达到上限',
  ];
  for (const note of rustQualityNotes) {
    const enText = localizeArbitrationQualityNote(note, true);
    assert.ok(enText.length > 0);
    assert.doesNotMatch(enText, /[\u4e00-\u9fff]/, `Note "${note}" leaked Chinese in EN: ${enText}`);
    assert.equal(localizeArbitrationQualityNote(note, false), note);
  }

  assert.equal(formatArbitrationEventLabel({ kind: 'end', label: 'completed' }, false), runStatus('completed', false));
  assert.equal(formatArbitrationEventLabel({ kind: 'end', label: 'aborted' }, false), '已中止');
  assert.equal(formatArbitrationEventLabel({ kind: 'end', label: 'completed' }, true), 'Completed');
  assert.equal(formatArbitrationEventLabel({ kind: 'reward', label: 'Reward' }, true), 'Reward rotation');
  assert.equal(formatArbitrationEventLabel({ kind: 'reward', label: 'Reward 3' }, true), 'Reward rotation 3');
});

test('R2-WORLD-03: ArbitrationReport resets intervalMetric on run.id change and guards drones metric with droneTelemetry', () => {
  const src = readSrc('ArbitrationReport.tsx');
  assert.match(src, /setIntervalMetric\('duration'\)/);
  assert.match(src, /const effectiveIntervalMetric\b/);
  assert.match(src, /value=\{effectiveIntervalMetric\}/);
});

test('R2-WORLD-04: todoHudDisplayModel parses zh-CN remaining standing with space after 剩余', () => {
  const now = Date.parse('2026-10-20T12:00:00Z');
  const rec = buildTodayRecommendation({
    inventory: {
      capturedAt: '2026-10-20T10:00:00Z',
      masteryRank: 20,
      standing: {
        capturedAt: '2026-10-20T10:00:00Z',
        dailyCap: 26000,
        dailyRemaining: { DailyAffiliation: 26000, DailyAffiliationCetus: 19000 },
        affiliations: [
          { tag: 'ArbitersSyndicate', standing: 10000, title: 3 },
          { tag: 'CetusSyndicate', standing: 10000, title: 3 },
        ],
      },
    },
    catalog: [],
    world: null,
    syndicates: [
      { tag: 'ArbitersSyndicate', name: 'Arbiters of Hexis', zh: '均衡仲裁者', group: 'pledge', dailyKey: 'DailyAffiliation', titles: [] },
      { tag: 'CetusSyndicate', name: 'Ostron', zh: '欧斯托隆', group: 'openWorld', dailyKey: 'DailyAffiliationCetus', titles: [] },
    ],
    prefs: {
      fissureSource: 'smart',
      includeNormal: true,
      includeSteelPath: true,
      includeVoidStorm: false,
      autoExcavationForCryotic: true,
      boostSubscribedFissures: true,
      preferredFastModes: ['Capture', 'Extermination'],
      includeDailyInSummary: true,
      includeWeeklyInSummary: true,
    },
    now,
    en: false,
  });

  const action = rec.quickActions.find(a => a.id === 'daily:standing')!;
  const task = rec.tasks.find(t => t.id === 'daily:standing')!;
  assert.equal(resolveRoutineActionVisual(action, { task, en: true }).metricText, '2p · 45k');
  assert.equal(resolveRoutineActionVisual(action, { task, en: false }).metricText, '2池 · 45k');
});

test('R2-WORLD-05: todoModel produces locale-pure node, planet, and reward strings in EN and zh-CN', () => {
  const snapNow = Date.parse('2026-11-21T15:01:00Z');
  const iso = new Date(snapNow).toISOString();

  const fisTodo = createTodoItem({ title: 'Neo Fissure', trigger: { kind: 'fissure' }, notifyEnabled: true }, 0, iso);
  const rewTodo = createTodoItem({ title: 'Exilus Alert', trigger: { kind: 'reward_mission', rewardCategory: 'exilus' }, notifyEnabled: true }, 1, iso);
  const arbTodo = createTodoItem({ title: 'Any Arb', trigger: { kind: 'arbitration' }, notifyEnabled: true }, 2, iso);

  for (const ctx of [undefined, { worldNodes }]) {
    const fisEval = evaluateTodoAvailability(fisTodo, worldSnapshot, snapNow, true, ctx);
    const rewEval = evaluateTodoAvailability(rewTodo, worldSnapshot, snapNow, true, ctx);
    const arbEval = evaluateTodoAvailability(arbTodo, worldSnapshot, snapNow, false, ctx);
    const enNotices = collectTriggeredTodoNotices([fisTodo, rewTodo], worldSnapshot, new Set(), snapNow, true, ctx);

    assert.equal(fisEval.status, 'ready');
    assert.equal(rewEval.status, 'ready');
    assert.equal(arbEval.status, 'ready');

    assert.doesNotMatch(fisEval.detailEn, /[\u4e00-\u9fff]/);
    assert.doesNotMatch(rewEval.detailEn, /[\u4e00-\u9fff]/);
    assert.equal(enNotices.some(n => /[\u4e00-\u9fff]/.test(n.body)), false);
    assert.doesNotMatch(fisEval.detailZh, /\(Void\)/);
    assert.doesNotMatch(rewEval.detailZh, /\(Ceres\)/);
    assert.doesNotMatch(arbEval.detailZh, /\(Lua\)/);
  }
});

test('R2-WORLD-06: evaluateRewardMissionTrigger matches English reward queries against live world-snapshot', () => {
  const snapNow = Date.parse('2026-11-21T15:01:00Z');
  const iso = new Date(snapNow).toISOString();
  const queries = ['Exilus', 'Fieldron', 'Mutagen Mass', 'Detonite Injector'];

  for (const q of queries) {
    const todo = createTodoItem({ title: q, trigger: { kind: 'reward_mission', rewardCategory: 'any', query: q } }, 0, iso);
    assert.equal(evaluateTodoAvailability(todo, worldSnapshot, snapNow, true).status, 'ready', `Expected "${q}" to match`);
  }
});

test('R2-WORLD-07: Bounties Overview shows Aya Fast Farm banners across Cetus, Deimos, and Orb Vallis', () => {
  const entratiRec = BOUNTY_FARMING_RECOMMENDATIONS.find(r => r.syndicate === 'EntratiSyndicate')!;
  const solarisRec = BOUNTY_FARMING_RECOMMENDATIONS.find(r => r.syndicate === 'SolarisSyndicate')!;
  assert.ok(entratiRec && solarisRec);

  const makeJob = (rec: typeof entratiRec) => ({
    id: `job-${rec.id}`,
    syndicate: rec.syndicate,
    jobType: rec.jobType,
    titleZh: rec.titleZh,
    titleEn: rec.titleEn,
    tierKey: 'tier5',
    tierIndex: 5,
    tierLabelZh: '赏金 5',
    tierLabelEn: 'Tier 5',
    isSteelPath: false,
    isNarmer: false,
    isVault: false,
    minLevel: 40,
    maxLevel: 60,
    activation: '2026-11-21T13:37:05Z',
    expiry: '2026-11-21T16:07:04Z',
    rewards: [{ itemId: '/Lotus/Types/Items/MiscItems/SchismKey', zh: '阿耶精华', en: 'Aya', quantity: 1, rarity: 'uncommon' as const, chance: 25, finalChance: 50, category: 'aya' as const }],
  });
  assert.equal(findBountyJobRecommendation(makeJob(entratiRec))?.id, entratiRec.id);
  assert.equal(findBountyJobRecommendation(makeJob(solarisRec))?.id, solarisRec.id);

  const src = readSrc('Bounties.tsx');
  assert.doesNotMatch(src, /const\s+ayaFastJobs\s*=\s*syn\.tag\s*===\s*['"]CetusSyndicate['"]/);
});

test('R2-WORLD-08: TodoPanel preserves any-tier arbitration trigger on edit and includes tier D', () => {
  const src = readSrc('TodoPanel.tsx');
  assert.match(src, /arbTiers:\s*trigger\.tiers\s*\?\s*\[\.\.\.trigger\.tiers\]\s*:\s*\[\]/);
  assert.match(src, /\['S',\s*'A',\s*'B',\s*'C',\s*'D'\]/);
});

test('R2-WORLD-09: sanitizeTodoTrigger is idempotent for bounty_reward with syndicateTag:"all" and empty query', () => {
  const pass1 = sanitizeTodoTrigger({ kind: 'bounty_reward', query: '', syndicateTag: 'all' });
  const pass2 = sanitizeTodoTrigger(pass1);
  assert.deepEqual(pass1, { kind: 'always' });
  assert.deepEqual(pass2, { kind: 'always' });
});

test('R2-WORLD-10: listSyndicateTierOptions includes steelPath for syndicateTag==="all" even with empty live bounties', () => {
  const allTiers = listSyndicateTierOptions(bountyCatalog, [], 'all').map(t => t.tierKey);
  assert.ok(allTiers.includes('steelPath'));
});

test('R2-WORLD-11, R2-WORLD-12 & R2-WORLD-15: WorldPanel fissureAll highlight, ArbitrationMini client drones, and ArbitrationRuns scope busy reset', () => {
  assert.match(readSrc('WorldPanel.tsx'), /Boolean\(preferences\.fissureAll\)\s*\|\|\s*preferences\.fissureRules\.some/);
  assert.match(readSrc('ArbitrationMini.tsx'), /run\.droneTelemetry\s*\?/);
  assert.match(readSrc('ArbitrationRuns.tsx'), /setError\(''\);setBusy\(false\);/);
});

test('R2-WORLD-13: resolveBountyRewardIcon uses effectiveCategory for blueprint fallback when category is item', () => {
  const icon = resolveBountyRewardIcon(
    { itemId: '/Lotus/Types/Recipes/WarframeRecipes/GaraChassisBlueprint', en: 'Gara Chassis Blueprint', category: 'item' },
    {},
  );
  assert.deepEqual(icon, { src: '/reference/ui/build.png', isModCard: false, isBlueprintArt: true });
});

test('R2-WORLD-14: buildTodayRecommendation keeps fissure titleZh/titleEn and headlineZh/headlineEn locale-pure', () => {
  const snapNow = Date.parse('2026-11-21T15:01:00Z');
  const prefs = {
    fissureSource: 'smart' as const,
    includeNormal: true,
    includeSteelPath: true,
    includeVoidStorm: false,
    autoExcavationForCryotic: true,
    boostSubscribedFissures: true,
    preferredFastModes: ['Capture', 'Extermination', 'Interception'],
    includeDailyInSummary: false,
    includeWeeklyInSummary: false,
  };

  const recEn = buildTodayRecommendation({ inventory: null, catalog: [], world: worldSnapshot, prefs, now: snapNow, en: true });
  const recZh = buildTodayRecommendation({ inventory: null, catalog: [], world: worldSnapshot, prefs, now: snapNow, en: false });

  const qaEn = recEn.quickActions.find(a => a.kind === 'fissure')!;
  const qaZh = recZh.quickActions.find(a => a.kind === 'fissure')!;
  assert.equal(qaEn.titleZh, qaZh.titleZh);
  assert.equal(qaZh.titleEn, qaEn.titleEn);
  assert.equal(recEn.headlineZh, recZh.headlineZh);
  assert.equal(recZh.headlineEn, recEn.headlineEn);
});
