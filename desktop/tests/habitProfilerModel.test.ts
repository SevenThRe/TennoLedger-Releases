import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalHabitProfile,
  deriveWorkflowActionsFromToolRuns,
  type LocalHabitTelemetryInput,
} from '../src/assistant/habitProfilerModel.ts';

const CJK_RE = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

test('buildLocalHabitProfile handles empty and undefined telemetry gracefully', () => {
  const emptyEn = buildLocalHabitProfile({}, 'en');
  assert.deepEqual(emptyEn.signals, []);
  assert.equal(emptyEn.promptBlock, '');
  assert.equal(emptyEn.charCount, 0);

  const nullZh = buildLocalHabitProfile(null, 'zh');
  assert.deepEqual(nullZh.signals, []);
  assert.equal(nullZh.promptBlock, '');
  assert.equal(nullZh.charCount, 0);
});

test('buildLocalHabitProfile distills trades, loadouts, todos, favorites, and recurring queries', () => {
  const telemetry: LocalHabitTelemetryInput = {
    recentTrades: [
      { side: 'sale', platinum: 220, category: 'Riven', name: 'Torid Visican' },
      { side: 'sale', platinum: 180, category: 'Riven', name: 'Glaive Critaata' },
      { side: 'sale', platinum: 160, category: 'Prime Set', name: 'Mesa Prime Set' },
      { side: 'purchase', platinum: 45, category: 'Mod', name: 'Bite' },
    ],
    loadouts: [
      {
        equipmentId: '/Lotus/Powersuits/Runner/GaussPrime',
        equipmentName: 'Gauss Prime',
        title: 'Steel Path Thermal Sunder Speedrun',
        tags: ['Steel Path', 'Speedrun'],
      },
      {
        equipmentId: '/Lotus/Powersuits/Runner/GaussPrime',
        equipmentName: 'Gauss Prime',
        title: 'Steel Path Endurance',
        tags: ['Steel Path'],
      },
      {
        equipmentId: '/Lotus/Powersuits/Cowgirl/MesaPrime',
        equipmentName: 'Mesa Prime',
        title: 'Arbitration Regulator',
      },
    ],
    todos: [
      { title: 'Cetus Night Tridolon', category: 'eidolon', completed: false },
      { title: 'S-Tier Arbitration', category: 'arbitration', completed: false },
      { title: 'Completed relic run', category: 'relic', completed: true },
    ],
    favorites: [
      '/Lotus/Powersuits/Runner/GaussPrime',
      '/Lotus/Powersuits/Cowgirl/MesaPrime',
      '/Lotus/Weapons/Tenno/Rifle/Torid',
    ],
    recentQueries: [
      'Check price of Torid Riven on wfm',
      'What is the plat value for this Riven roll?',
      'Best Steel Path build for Gauss Prime',
      'Compare Gauss Prime loadout mods',
    ],
  };

  const zhProfile = buildLocalHabitProfile(telemetry, 'zh', 320);
  assert.ok(zhProfile.signals.length >= 4);
  assert.match(zhProfile.promptBlock, /^\[本地习惯画像\]/);
  assert.ok(zhProfile.charCount <= 320);
  assert.equal(zhProfile.charCount, zhProfile.promptBlock.length);
  assert.ok(zhProfile.signals.some(s => s.key === 'trade_style' && s.labelZh.includes('出货变现为主')));
  assert.ok(zhProfile.signals.some(s => s.key === 'loadout_focus' && s.labelZh.includes('Gauss Prime')));
  assert.ok(zhProfile.signals.some(s => s.key === 'active_todo_focus' && s.evidenceCount === 2));

  const enProfile = buildLocalHabitProfile(telemetry, 'en', 320);
  assert.ok(enProfile.signals.length >= 4);
  assert.match(enProfile.promptBlock, /^\[Local Habit Profile\]/);
  assert.ok(enProfile.charCount <= 320);
  assert.equal(enProfile.charCount, enProfile.promptBlock.length);
  assert.equal(CJK_RE.test(enProfile.promptBlock), false);
  for (const sig of enProfile.signals) {
    assert.equal(CJK_RE.test(sig.labelEn), false, `Signal ${sig.key} labelEn leaked CJK: ${sig.labelEn}`);
  }
});

test('buildLocalHabitProfile strictly enforces maxChars ceiling across tight budgets', () => {
  const telemetry: LocalHabitTelemetryInput = {
    recentTrades: [
      { side: 'purchase', platinum: 15, category: 'Relic', name: 'Axi V10' },
      { side: 'purchase', platinum: 20, category: 'Relic', name: 'Meso N16' },
      { side: 'purchase', platinum: 18, category: 'Relic', name: 'Neo G7' },
    ],
    loadouts: [
      { equipmentName: 'Titania Prime', title: 'Void Capture Speedrun', tags: ['Speedrun'] },
      { equipmentName: 'Saryn Prime', title: 'Steel Path Nuke', tags: ['Steel Path', 'Nuke'] },
    ],
    todos: [
      { title: 'Farm Aya bounties', category: 'bounty', completed: false },
      { title: 'Open Axi relics', category: 'relic', completed: false },
    ],
    favorites: [
      { id: '/Lotus/Types/Game/Projections/T4VoidProjection', name: 'Axi V10', category: 'Relic' },
      { id: '/Lotus/Types/Game/Projections/T3VoidProjection', name: 'Neo G7', category: 'Relic' },
    ],
    recentQueries: [
      'Best Aya relic to buy from Varzia',
      'Axi V10 radshare plat profit',
    ],
  };

  for (const cap of [320, 180, 120, 75, 24]) {
    const profileEn = buildLocalHabitProfile(telemetry, 'en', cap);
    assert.ok(profileEn.promptBlock.length <= cap, `EN exceeded cap ${cap}: ${profileEn.promptBlock.length}`);
    assert.equal(profileEn.charCount, profileEn.promptBlock.length);
    assert.equal(CJK_RE.test(profileEn.promptBlock), false);

    const profileZh = buildLocalHabitProfile(telemetry, 'zh', cap);
    assert.ok(profileZh.promptBlock.length <= cap, `ZH exceeded cap ${cap}: ${profileZh.promptBlock.length}`);
    assert.equal(profileZh.charCount, profileZh.promptBlock.length);
  }
});

test('EN mode strips CJK completely even when raw telemetry inputs contain Chinese text', () => {
  const mixedTelemetry: LocalHabitTelemetryInput = {
    recentTrades: [
      { side: 'sale', platinum: 95, category: '紫卡', name: '托里德紫卡' },
      { side: 'sale', platinum: 110, category: '紫卡', name: '战刃紫卡' },
    ],
    loadouts: [
      {
        equipmentId: '/Lotus/Powersuits/Runner/GaussPrime',
        equipmentName: '高斯 Prime / Gauss Prime',
        title: '钢铁之路极速配卡',
      },
    ],
    todos: [
      { title: '今日三傻狩猎', category: 'eidolon', completed: false },
      { title: '高价值仲裁刷生息精华', category: 'arbitration', completed: false },
    ],
    favorites: [
      { id: '/Lotus/Upgrades/Mods/Rifle/WeaponDamageAmountMod', zh: '膛线', category: '振幅晶体' },
      { id: '/Lotus/Upgrades/Mods/Warframe/DualStat/CorruptedPowerStrengthMod', zh: '盲怒', category: '振幅晶体' },
    ],
    recentQueries: [
      '今天托里德紫卡多少钱',
      '帮我看看赤毒紫卡行情',
    ],
  };

  const enProfile = buildLocalHabitProfile(mixedTelemetry, 'en', 320);
  assert.ok(enProfile.signals.length >= 4);
  assert.ok(enProfile.promptBlock.length > 0);
  assert.equal(
    CJK_RE.test(enProfile.promptBlock),
    false,
    `EN promptBlock leaked CJK: ${enProfile.promptBlock}`,
  );
  for (const sig of enProfile.signals) {
    assert.equal(
      CJK_RE.test(sig.labelEn),
      false,
      `Signal ${sig.key} labelEn leaked CJK: ${sig.labelEn}`,
    );
  }
});

test('buildLocalHabitProfile deduplicates identical queries so a single query is never double-counted', () => {
  const duplicatedSingleQuery: LocalHabitTelemetryInput = {
    recentQueries: [
      'Check price of Torid Riven on wfm',
      '  check price of torid riven on wfm  ',
      'Check price of Torid Riven on wfm',
    ],
  };
  const profile = buildLocalHabitProfile(duplicatedSingleQuery, 'en', 320);
  assert.equal(
    profile.signals.some(s => s.key === 'query_domains'),
    false,
    'A single duplicated query must not trigger a recurring query domain signal',
  );

  const distinctQueries: LocalHabitTelemetryInput = {
    recentQueries: [
      'Check price of Torid Riven on wfm',
      'What is the plat value for Glaive Prime?',
    ],
  };
  const profileDistinct = buildLocalHabitProfile(distinctQueries, 'en', 320);
  assert.equal(
    profileDistinct.signals.some(s => s.key === 'query_domains'),
    true,
    'Two distinct market queries should produce a query_domains signal',
  );
});

test('deriveWorkflowActionsFromToolRuns maps real tool runs into procedural workflow signals', () => {
  const samples = deriveWorkflowActionsFromToolRuns([
    { tool: 'compare_riven_rolls', args: { weapon: 'Torid' } },
    { tool: 'compare_riven_rolls', args: { weapon: 'Glaive Prime' } },
    { tool: 'compare_riven_rolls', args: { weapon: 'Burston Prime' } },
    { tool: 'market_read', args: { mode: 'undercuts' } },
    { tool: 'propose_market_orders', args: { operations: [{ strategy: 'undercut' }] } },
    { tool: 'market_read', args: { kind: 'undercuts' } },
  ]);

  const rivenSample = samples.find(s => s.action === 'riven_roll_compare');
  const undercutSample = samples.find(s => s.action === 'wfm_undercut');
  assert.equal(rivenSample?.count, 3);
  assert.equal(undercutSample?.count, 3);

  const profileZh = buildLocalHabitProfile({ workflowActions: samples }, 'zh', 360);
  assert.equal(
    profileZh.proceduralSignals.some(p => p.topicKey === 'proc:workflow_riven_compare'),
    true,
  );
  assert.equal(
    profileZh.proceduralSignals.some(p => p.topicKey === 'proc:workflow_undercut'),
    true,
  );
  assert.match(profileZh.promptBlock, /紫卡流程|挂单习惯/);

  const profileEn = buildLocalHabitProfile({ workflowActions: samples }, 'en', 360);
  assert.equal(CJK_RE.test(profileEn.promptBlock), false);
});
