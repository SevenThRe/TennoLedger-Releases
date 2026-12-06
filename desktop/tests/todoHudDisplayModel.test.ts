import assert from 'node:assert/strict';
import test from 'node:test';
import type { TodayQuickAction } from '../src/routineModel.ts';
import {
  formatCompactNumber,
  pickOrdisPeekTodos,
  resolveRoutineActionVisual,
  resolveTodoTriggerIcon,
  splitTodoTitle,
  stripDuplicateTriggerPrefix,
} from '../src/todoHudDisplayModel.ts';
import type { EvaluatedTodo, TodoItem } from '../src/todoModel.ts';

function makeEval(
  overrides: Partial<TodoItem>,
  evalOverrides: Partial<EvaluatedTodo['eval']> = {},
): EvaluatedTodo {
  return {
    todo: {
      id: overrides.id ?? 't-1',
      title: overrides.title ?? 'Goal',
      category: overrides.category ?? 'custom',
      priority: overrides.priority ?? 0,
      current: overrides.current ?? 0,
      target: overrides.target ?? 1,
      completed: overrides.completed ?? false,
      resetPolicy: overrides.resetPolicy ?? 'none',
      notifyEnabled: false,
      source: 'user',
      trigger: overrides.trigger ?? { kind: 'always' },
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      ...overrides,
    },
    eval: {
      status: 'ready',
      isTriggeredWindow: false,
      windowKey: null,
      badgeZh: '随时',
      badgeEn: 'Anytime',
      detailZh: '',
      detailEn: '',
      expiresAt: null,
      countdownZh: null,
      countdownEn: null,
      ...evalOverrides,
    },
  };
}

test('splitTodoTitle and stripDuplicateTriggerPrefix eliminate redundant trigger prefixes', () => {
  assert.deepEqual(splitTodoTitle('双衍王境·喜悦 (拱形港幽幽鹰/刷逐心)'), {
    primary: '双衍王境·喜悦',
    subtitle: '拱形港幽幽鹰/刷逐心',
  });
  assert.deepEqual(splitTodoTitle('后纪 挖掘（钢铁）'), {
    primary: '后纪 挖掘',
    subtitle: '钢铁',
  });
  assert.deepEqual(splitTodoTitle('每日突击'), {
    primary: '每日突击',
    subtitle: null,
  });

  assert.equal(stripDuplicateTriggerPrefix('双衍王境·喜悦', '双衍王境·喜悦'), null);
  assert.equal(stripDuplicateTriggerPrefix('夜灵平野 · 夜晚', '双衍王境·喜悦'), '夜灵平野 · 夜晚');
});

test('resolveTodoTriggerIcon maps real Warframe UI assets including Steel Path sub-badges', () => {
  assert.deepEqual(
    resolveTodoTriggerIcon({ kind: 'cycle', cycleId: 'duviri', targetState: 'joy' }),
    { primary: '/reference/ui/duviriExperience.png' },
  );
  assert.deepEqual(
    resolveTodoTriggerIcon({ kind: 'fissure', tier: 'Axi', steelPath: true }),
    {
      primary: '/reference/ui/fissure-tier-axi.png',
      subBadge: '/reference/ui/SteelEssence.webp',
    },
  );
  assert.deepEqual(resolveTodoTriggerIcon({ kind: 'arbitration' }), {
    primary: '/reference/ui/Elitium.png',
  });
});

test('resolveRoutineActionVisual transforms dense routine prose into graphical indicators', () => {
  assert.equal(formatCompactNumber(120_208), '120.2k');
  assert.equal(formatCompactNumber(1_250_000), '1.3m');

  const fissureAction: TodayQuickAction = {
    id: 'fissure:1',
    kind: 'fissure',
    titleZh: '古纪 挖掘（钢铁）',
    titleEn: 'Lith Excavation (Steel Path)',
    subtitleZh: '战皇区 · 毕业装备缺 100,654 永冻 · 优先挖掘开遗物',
    subtitleEn: 'Everest · Need 100,654 Cryotic',
    badgeZh: '缺永冻优先',
    badgeEn: 'Cryotic',
    todoTemplate: { title: '古纪 挖掘（钢铁）', trigger: { kind: 'always' } },
  };
  const fVis = resolveRoutineActionVisual(fissureAction, { cryoticDeficit: 100_654, en: false });
  assert.equal(fVis.icon, '/reference/ui/fissure-tier-lith.png');
  assert.equal(fVis.subBadge, '/reference/ui/SteelEssence.webp');
  assert.equal(fVis.primaryTitle, '古纪 挖掘');
  assert.equal(fVis.subtitle, '钢铁');
  assert.equal(fVis.metricText, '战皇区 · 永冻 -100.7k');

  const netraAction: TodayQuickAction = {
    id: 'weekly:netracells',
    kind: 'routine',
    titleZh: '衰退室 / 搜索脉冲',
    titleEn: 'Netracells',
    subtitleZh: '已用 0 / 5，剩余 5 次脉冲',
    subtitleEn: '0 / 5 used',
    badgeZh: '每周未做',
    badgeEn: 'Weekly',
    todoTemplate: { title: '衰退室 / 搜索脉冲', trigger: { kind: 'always' }, resetPolicy: 'weekly' },
  };
  const nVis = resolveRoutineActionVisual(netraAction, {
    task: {
      id: 'weekly:netracells',
      period: 'weekly',
      titleZh: '衰退室 / 搜索脉冲',
      titleEn: 'Netracells',
      summaryZh: '',
      summaryEn: '',
      status: 'in_progress',
      current: 2,
      target: 5,
      source: 'inventory',
      resetAt: '',
      resetKey: '',
      countdownText: '3d',
      priority: 98,
      todoTemplate: { title: '衰退室 / 搜索脉冲', trigger: { kind: 'always' } },
    },
  });
  assert.equal(nVis.visualKind, 'pips');
  assert.equal(nVis.current, 2);
  assert.equal(nVis.target, 5);
  assert.equal(nVis.metricText, '2/5');
});

test('pickOrdisPeekTodos prioritizes live triggered windows and caps at 3', () => {
  const list: EvaluatedTodo[] = [
    makeEval({ id: 'live-1', title: 'Window 1' }, { status: 'ready', isTriggeredWindow: true }),
    makeEval({ id: 'live-2', title: 'Window 2' }, { status: 'ready', isTriggeredWindow: true }),
    makeEval({ id: 'live-3', title: 'Window 3' }, { status: 'ready', isTriggeredWindow: true }),
    makeEval({ id: 'live-4', title: 'Window 4' }, { status: 'ready', isTriggeredWindow: true }),
    makeEval({ id: 'any-1', title: 'Anytime 1' }, { status: 'ready', isTriggeredWindow: false }),
    makeEval({ id: 'done-1', title: 'Completed', completed: true }, { status: 'completed' }),
  ];

  const picked = pickOrdisPeekTodos(list, 3);
  assert.equal(picked.items.length, 3);
  assert.equal(picked.totalActiveCount, 4);
  assert.deepEqual(
    picked.items.map(e => e.todo.id),
    ['live-1', 'live-2', 'live-3'],
  );
});
