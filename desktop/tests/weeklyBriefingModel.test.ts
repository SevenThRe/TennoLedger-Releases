import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildArchonBriefing,
  buildConquestBriefings,
  buildNightwaveRows,
  buildSteelPathBriefing,
  formatShortRefreshCountdown,
  formatWeeklyDateRange,
  selectAcrithisWeeklyOffers,
} from '../src/weeklyBriefingModel.ts';
import { currencyIds } from '../src/vendorCatalogModel.ts';

test('buildArchonBriefing localizes boss, shard, missions, and nodes', () => {
  const briefing = buildArchonBriefing(
    {
      id: 'archon-1',
      activation: '2026-12-14T00:00:00Z',
      expiry: '2026-12-21T00:00:00Z',
      boss: 'SORTIE_BOSS_BOREAL',
      missions: [
        { node: 'SolNode39', missionType: 'MT_MOBILE_DEFENSE' },
        { node: 'SolNode79', missionType: 'MT_TERRITORY' },
        { node: 'SolNode24', missionType: 'MT_ASSASSINATION' },
      ],
    },
    {
      SolNode39: { name: 'Everest', zh: 'Everest', planet: 'Earth', planetZh: '地球' },
      SolNode79: { name: 'Cambria', zh: 'Cambria', planet: 'Earth', planetZh: '地球' },
      SolNode24: { name: 'Oro', zh: 'Oro', planet: 'Earth', planetZh: '地球' },
    },
    false,
  );
  assert.ok(briefing);
  assert.equal(briefing.bossName, '诡文枭主');
  assert.equal(briefing.shardName, '蔚蓝源力石');
  assert.equal(briefing.missions.length, 3);
  assert.deepEqual(briefing.missions[0], {
    missionType: '移动防御',
    nodeLabel: 'Everest',
    planetLabel: '地球',
  });
  assert.equal(briefing.missions[1].missionType, '拦截');
  assert.equal(briefing.missions[2].missionType, '刺杀');
});

test('buildConquestBriefings extracts Deep and Temporal Archimedea missions, factions, and variables', () => {
  const now = Date.parse('2026-12-19T02:00:00Z');
  const { deep, temporal } = buildConquestBriefings(
    [
      {
        kind: 'CT_LAB',
        activation: '2026-12-14T00:00:00Z',
        expiry: '2026-12-21T00:00:00Z',
        missionTypes: ['MT_DEFENSE', 'MT_ALCHEMY', 'MT_ARTIFACT'],
        missions: [
          { missionType: 'MT_DEFENSE', faction: 'FC_MITW' },
          { missionType: 'MT_ALCHEMY', faction: 'FC_MITW' },
          { missionType: 'MT_ARTIFACT', faction: 'FC_MITW' },
        ],
        variables: ['Undersupplied', 'AntiGuard', 'Starvation', 'Framecurse'],
      },
      {
        kind: 'CT_HEX',
        activation: '2026-12-14T00:00:00Z',
        expiry: '2026-12-21T00:00:00Z',
        missionTypes: ['MT_ENDLESS_CAPTURE', 'MT_EXTERMINATION', 'MT_ASSASSINATION'],
        missions: [
          { missionType: 'MT_ENDLESS_CAPTURE', faction: 'FC_TECHROT' },
          { missionType: 'MT_EXTERMINATION', faction: 'FC_TECHROT' },
          { missionType: 'MT_ASSASSINATION', faction: 'FC_SCALDRA' },
        ],
        variables: ['Withering', 'Framecurse', 'ChannelDrain', 'ComboCountChance'],
      },
    ],
    now,
    false,
  );
  assert.ok(deep);
  assert.equal(deep.title, '深层科研');
  assert.deepEqual(
    deep.missions.map(m => `${m.missionType}/${m.faction}`),
    ['镜像防御/低语者', '元素转换/低语者', '中断/低语者'],
  );
  assert.deepEqual(deep.variables, ['补给短缺', '超宏衰减', '弹药亏空', '咒甲减益']);

  assert.ok(temporal);
  assert.equal(temporal.title, '时光科研');
  assert.deepEqual(
    temporal.missions.map(m => `${m.missionType}/${m.faction}`),
    ['传承种收割/科腐者', '歼灭/科腐者', '刺杀/炽蛇军'],
  );
  assert.deepEqual(temporal.variables, ['无法治愈', '咒甲减益', '贪婪导引', '钝重兵刃']);
});

test('buildNightwaveRows sorts weekly 4500 before elite 7000 and marks completed acts', () => {
  const now = Date.parse('2026-12-19T02:00:00Z');
  const res = buildNightwaveRows(
    {
      season: 9,
      activation: '2026-12-01T00:00:00Z',
      expiry: '2027-03-01T00:00:00Z',
      activeChallenges: [
        {
          id: 'nw-elite',
          challenge: '/Lotus/Types/Challenges/Seasons/WeeklyHard/SeasonWeeklyHardFastCapture',
          activation: '2026-12-14T00:00:00Z',
          expiry: '2026-12-21T00:00:00Z',
          daily: false,
        },
        {
          id: 'nw-weekly',
          challenge: '/Lotus/Types/Challenges/Seasons/Weekly/SeasonWeeklySimarisScan',
          activation: '2026-12-14T00:00:00Z',
          expiry: '2026-12-21T00:00:00Z',
          daily: false,
        },
      ],
    },
    {
      '/Lotus/Types/Challenges/Seasons/WeeklyHard/SeasonWeeklyHardFastCapture': {
        titleZh: '极速战士',
        titleEn: 'Speedster',
        descZh: '在 90 秒内完成一个捕获任务',
        descEn: 'Finish a Capture mission in less than 90 seconds',
        standing: 7000,
        requiredCount: 1,
      },
      '/Lotus/Types/Challenges/Seasons/Weekly/SeasonWeeklySimarisScan': {
        titleZh: '圣殿研究者',
        titleEn: 'Sanctuary Researcher',
        descZh: '完成 3 个中枢 Simaris 的扫描。',
        descEn: 'Complete 3 Scans for Cephalon Simaris.',
        standing: 4500,
        requiredCount: 3,
      },
    },
    new Set(['nw-weekly']),
    new Set(),
    now,
    false,
  );

  assert.equal(res.weekly.length, 2);
  assert.equal(res.weekly[0].standing, 4500);
  assert.equal(res.weekly[0].label, '完成 3 个中枢 Simaris 的扫描');
  assert.equal(res.weekly[0].completed, true);
  assert.equal(res.weekly[1].standing, 7000);
  assert.equal(res.weekly[1].completed, false);
});

test('selectAcrithisWeeklyOffers filters Pathos Clamp items and sorts by priority', () => {
  const now = Date.parse('2026-12-19T02:00:00Z');
  const res = selectAcrithisWeeklyOffers(
    {
      id: 'acrithis',
      capturedAt: '2026-12-19T01:00:00Z',
      expiry: '2026-12-21T00:00:00Z',
      error: null,
      offers: [
        {
          itemId: '/Lotus/Types/Items/MiscItems/Ferrite',
          expiry: '2026-12-20T00:00:00Z',
          quantity: 1000,
          prices: [{ itemId: '/Lotus/Types/Gameplay/Duviri/Resource/DuviriPlantItemA', quantity: 20 }],
          purchaseLimit: 1,
          element: null,
          bonusPercent: null,
        },
        {
          itemId: '/Lotus/Types/Recipes/Components/FormaBlueprint',
          expiry: '2026-12-21T00:00:00Z',
          quantity: 1,
          prices: [{ itemId: currencyIds.pathosClamp, quantity: 10 }],
          purchaseLimit: 1,
          element: null,
          bonusPercent: null,
        },
        {
          itemId: '/Lotus/Types/Recipes/Components/OrokinCatalystBlueprint',
          expiry: '2026-12-21T00:00:00Z',
          quantity: 1,
          prices: [{ itemId: currencyIds.pathosClamp, quantity: 20 }],
          purchaseLimit: 1,
          element: null,
          bonusPercent: null,
        },
      ],
    },
    now,
  );
  assert.equal(res.expired, false);
  assert.equal(res.offers.length, 2);
  assert.equal(res.offers[0].itemId, '/Lotus/Types/Recipes/Components/OrokinCatalystBlueprint');
  assert.equal(res.offers[1].itemId, '/Lotus/Types/Recipes/Components/FormaBlueprint');
});

test('buildSteelPathBriefing and format helpers return non-empty bilingual values', () => {
  const now = Date.parse('2026-12-19T02:00:00Z');
  const spZh = buildSteelPathBriefing(now, false);
  const spEn = buildSteelPathBriefing(now, true);
  assert.ok(spZh.rewardName.length > 0 && spZh.cost > 0);
  assert.ok(spEn.rewardName.length > 0);
  assert.match(formatWeeklyDateRange(now, false), /\d+月\d+日 至 \d+月\d+日/);
  assert.match(formatShortRefreshCountdown('2026-12-21T00:00:00Z', now, false), /1天22时后刷新/);
});
