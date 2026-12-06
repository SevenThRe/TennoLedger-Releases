import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TodayQuickAction, TodayRecommendation } from '../src/routineModel.ts';
import * as todoHudDisplayModel from '../src/todoHudDisplayModel.ts';
import type { TodoItem } from '../src/todoModel.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(__dirname, '../src');

function readSrc(relPath: string): string {
  return readFileSync(path.join(srcDir, relPath), 'utf8');
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function extractCssBlocks(css: string, selectorPrefix: string): string[] {
  const blocks: string[] = [];
  const regex = new RegExp(`([^\\{\\}]*${selectorPrefix}[^\\{\\}]*)\\{([^\\}]*)\\}`, 'g');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(css)) !== null) {
    blocks.push(match[0]);
  }
  return blocks;
}

function loadTsx(
  relPath: string,
  mocks: Record<string, unknown>,
  storageValues: Record<string, string> = {},
): Record<string, unknown> {
  const source = readSrc(relPath).replace(/\bimport\.meta\.env\.DEV\b/g, 'false');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;

  const exportsObj: Record<string, unknown> = {};
  const iconStub = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (prop === '__esModule') return true;
        return () => React.createElement('span', { 'data-icon': String(prop) });
      },
    },
  );

  vm.runInNewContext(transpiled, {
    exports: exportsObj,
    localStorage: {
      getItem: (key: string) => (Object.hasOwn(storageValues, key) ? storageValues[key] : null),
      setItem: (key: string, val: string) => {
        storageValues[key] = val;
      },
      removeItem: (key: string) => {
        delete storageValues[key];
      },
    },
    require: (name: string) => {
      if (name === 'react') return React;
      if (name === 'react/jsx-runtime') return jsx;
      if (name === 'react-dom') return { createPortal: (node: React.ReactNode) => node };
      if (name === 'lucide-react') return iconStub;
      if (name.endsWith('.css')) return {};
      if (Object.hasOwn(mocks, name)) return mocks[name];
      throw new Error(`Unexpected require in ${relPath}: ${name}`);
    },
  });
  return exportsObj;
}

function makeQuickAction(
  id: string,
  kind: TodayQuickAction['kind'],
  titleZh: string,
  subtitleZh: string,
  resetPolicy: 'none' | 'daily' | 'weekly',
  routineKey?: string,
): TodayQuickAction {
  return {
    id,
    kind,
    titleZh,
    titleEn: titleZh,
    subtitleZh,
    subtitleEn: subtitleZh,
    badgeZh: kind === 'fissure' ? '推荐裂缝' : resetPolicy === 'weekly' ? '每周未做' : '每日未做',
    badgeEn: kind === 'fissure' ? 'Fissure' : resetPolicy === 'weekly' ? 'Weekly' : 'Daily',
    todoTemplate: {
      title: titleZh,
      category: kind === 'fissure' ? 'relic' : 'daily',
      target: 1,
      resetPolicy,
      notifyEnabled: false,
      ...(routineKey ? { routineKey } : {}),
      trigger: { kind: 'always' },
    },
  };
}

function makeRecommendation(overrides: Partial<TodayRecommendation> = {}): TodayRecommendation {
  return {
    headlineZh: '今日建议：清日常（每日突击、集团每日声望）；毕业缺 105,255 永冻；周常优先「衰退室」。',
    headlineEn: "Today's plan: Clear dailies; Farm Excavation for 105,255 Cryotic; Finish weeklies.",
    cryotic: {
      known: true,
      owned: 4745,
      totalNeeded: 110000,
      deficit: 105255,
      insufficient: true,
      remainingGearCount: 6,
      topItems: [],
    },
    fissures: {
      strategy: 'cryotic_excavation',
      cryoticExcavationActive: true,
      noExcavationAvailable: false,
      items: [],
    },
    tasks: [],
    unfinishedDailyCount: 2,
    unfinishedWeeklyCount: 2,
    quickActions: [
      makeQuickAction('fissure:1', 'fissure', '后纪 挖掘（钢铁）', '赫拉 · 缺 105,255 永冻优先挖掘', 'none'),
      makeQuickAction('daily:sortie', 'routine', '每日突击', '进度 0 / 3 阶段', 'daily', 'daily:sortie'),
      makeQuickAction('weekly:netracells', 'routine', '衰退室 / 搜索脉冲', '已用 0 / 5，剩余 5 次脉冲', 'weekly', 'weekly:netracells'),
      makeQuickAction('daily:standing', 'routine', '集团每日声望', '3 个声望池未满', 'daily', 'daily:standing'),
      makeQuickAction('weekly:archon', 'routine', '执刑官猎杀', '进度 0 / 3 阶段', 'weekly', 'weekly:archon'),
    ],
    ...overrides,
  };
}

function makeTodoStub(overrides: Partial<TodoItem>): TodoItem {
  return {
    id: 'todo-1',
    title: 'Sample',
    category: 'daily',
    current: 0,
    target: 1,
    completed: false,
    resetPolicy: 'daily',
    notifyEnabled: false,
    source: 'user',
    order: 0,
    trigger: { kind: 'always' },
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('TodoHud and TodoPanel source invariants cap picks at 3, drop dense headline wall, and keep add/dedup logic', () => {
  const hudTsx = readSrc('TodoHud.tsx');
  const panelTsx = readSrc('TodoPanel.tsx');

  assert.match(hudTsx, /HUD_MAX_ROUTINE_PICKS\s*=\s*3/);
  assert.match(hudTsx, /routineRec\.quickActions\.slice\(0,\s*HUD_MAX_ROUTINE_PICKS\)/);
  assert.doesNotMatch(hudTsx, /headlineZh|headlineEn/);
  assert.doesNotMatch(hudTsx, /todoHudRoutineLine|todoHudRoutineChips/);
  assert.match(hudTsx, /computeHudHeight\s*\([\s\S]*?prefs\.routineOpen,\s*visibleRoutineActions\.length,\s*hiddenRoutineCount\s*>\s*0/);
  assert.match(hudTsx, /todosState\.addTodo\(action\.todoTemplate\)/);
  assert.match(hudTsx, /existingRoutineKeys\.has\(/);
  assert.match(hudTsx, /existingTodoTitles\.has\(/);

  assert.match(panelTsx, /MAX_PANEL_ROUTINE_PICKS\s*=\s*3/);
  assert.match(panelTsx, /recommendation\.quickActions\.slice\(0,\s*MAX_PANEL_ROUTINE_PICKS\)/);
  assert.doesNotMatch(panelTsx, /headlineZh|headlineEn/);
  assert.doesNotMatch(panelTsx, /todoRoutineOneLiner|todoRoutineChips/);
  assert.match(panelTsx, /recommendation\.cryotic\.insufficient/);
  assert.match(panelTsx, /todosState\.addTodo\(action\.todoTemplate\)/);
  assert.match(panelTsx, /existingRoutineKeys\.has\(/);
  assert.match(panelTsx, /existingTodoTitles\.has\(/);
});

test('todoHud.css and todoPanel.css do not clip routine picks with flex-wrap: nowrap + overflow-x: auto', () => {
  const hudCss = stripCssComments(readSrc('todoHud.css'));
  const panelCss = stripCssComments(readSrc('todoPanel.css'));

  assert.doesNotMatch(hudCss, /\.todoHudRoutineChips\b/);
  assert.doesNotMatch(hudCss, /\.todoHudRoutineLine\b/);
  assert.doesNotMatch(panelCss, /\.todoRoutineChips\b/);
  assert.doesNotMatch(panelCss, /\.todoRoutineOneLiner\b/);

  for (const block of extractCssBlocks(hudCss, '\\.todoHudRoutine')) {
    const hasClippedStrip = /flex-wrap\s*:\s*nowrap/i.test(block) && /overflow-x\s*:\s*auto/i.test(block);
    assert.equal(hasClippedStrip, false, `todoHud.css routine block must not clip horizontally: ${block}`);
    assert.doesNotMatch(block, /overflow-x\s*:\s*auto/i, `todoHud.css routine block must not scroll horizontally: ${block}`);
  }

  for (const block of extractCssBlocks(panelCss, '\\.todoRoutine')) {
    const hasClippedStrip = /flex-wrap\s*:\s*nowrap/i.test(block) && /overflow-x\s*:\s*auto/i.test(block);
    assert.equal(hasClippedStrip, false, `todoPanel.css routine block must not clip horizontally: ${block}`);
    assert.doesNotMatch(block, /overflow-x\s*:\s*auto/i, `todoPanel.css routine block must not scroll horizontally: ${block}`);
  }

  assert.match(hudCss, /\.todoHudRoutineBody\s*\{[^}]*padding\s*:\s*6px 10px 9px/i);
  assert.match(hudCss, /\.todoHudRoutineBody\s*\{[^}]*gap\s*:\s*6px/i);
  assert.match(hudCss, /\.todoHudRoutineRow\s*\{/);
  assert.match(panelCss, /\.todoRoutineList\s*\{[^}]*flex-direction\s*:\s*column/i);
  assert.match(panelCss, /\.todoRoutineRow\s*\{/);
});

test('TodoHud computeHudHeight scales dynamically with visible routine picks and overflow link', () => {
  const mod = loadTsx('TodoHud.tsx', {
    '@tauri-apps/api/core': { invoke: async () => {} },
    '@tauri-apps/api/event': { emit: async () => {} },
    '@tauri-apps/api/window': {
      availableMonitors: async () => [],
      getCurrentWindow: () => ({}),
      LogicalSize: class {},
      PhysicalPosition: class {},
    },
    'react-i18next': { useTranslation: () => ({ i18n: { language: 'zh-CN' } }) },
    './AccountProvider': { useAccounts: () => ({ scope: 'default' }) },
    './api': { native: false },
    './arbitrationWindowModel': { restoreMiniPosition: () => null },
    './todoHudDisplayModel': todoHudDisplayModel,
    './todoRuntime': { hideTodoHud: async () => {}, subscribeTodoHudState: () => () => {} },
    './useRoutineAdvisor': { useRoutineAdvisor: () => ({ recommendation: makeRecommendation() }) },
    './useTodos': {
      useTodos: () => ({
        todos: [],
        sortedForHud: [],
        counts: { readyNowCount: 0, triggeredNowCount: 0 },
        nowMs: Date.now(),
        addTodo: () => makeTodoStub({}),
        stepTodo: () => {},
        toggleTodo: () => {},
        removeTodo: () => {},
      }),
    },
  });

  const computeHudHeight = mod.computeHudHeight as (
    collapsed: boolean,
    spotlightCount: number,
    drawerCount: number,
    waitingOpen: boolean,
    routineOpen: boolean,
    visibleRoutineCount?: number,
    hasRoutineOverflow?: boolean,
  ) => number;

  assert.equal(computeHudHeight(true, 3, 2, true, true, 3, true), 44);

  const closedH = computeHudHeight(false, 0, 0, false, false, 3, true);
  const openEmptyH = computeHudHeight(false, 0, 0, false, true, 0, false);
  const open1H = computeHudHeight(false, 0, 0, false, true, 1, false);
  const open2H = computeHudHeight(false, 0, 0, false, true, 2, false);
  const open3H = computeHudHeight(false, 0, 0, false, true, 3, false);
  const open3OverflowH = computeHudHeight(false, 0, 0, false, true, 3, true);
  const open5ClampedH = computeHudHeight(false, 0, 0, false, true, 5, true);

  assert.ok(openEmptyH > closedH, 'open empty routine should be taller than collapsed strip');
  assert.ok(open1H > openEmptyH, '1 pick should be taller than empty note');
  assert.ok(open2H > open1H, '2 picks should be taller than 1 pick');
  assert.ok(open3H > open2H, '3 picks should be taller than 2 picks');
  assert.ok(open3OverflowH > open3H, 'overflow link should add vertical height');
  assert.equal(open5ClampedH, open3OverflowH, 'visible pick height must clamp at 3');
  assert.ok(computeHudHeight(false, 4, 5, true, true, 3, true) <= 560, 'HUD height must stay within max cap');
});

test('TodoHud renders at most 3 compact pick rows without headline wall, preserves dedup, and handles empty states', () => {
  const renderHud = (rec: TodayRecommendation, todos: TodoItem[] = []) => {
    const mod = loadTsx(
      'TodoHud.tsx',
      {
        '@tauri-apps/api/core': { invoke: async () => {} },
        '@tauri-apps/api/event': { emit: async () => {} },
        '@tauri-apps/api/window': {
          availableMonitors: async () => [],
          getCurrentWindow: () => ({}),
          LogicalSize: class {},
          PhysicalPosition: class {},
        },
        'react-i18next': { useTranslation: () => ({ i18n: { language: 'zh-CN' } }) },
        './AccountProvider': { useAccounts: () => ({ scope: 'default' }) },
        './api': { native: false },
        './arbitrationWindowModel': { restoreMiniPosition: () => null },
        './todoHudDisplayModel': todoHudDisplayModel,
        './todoRuntime': { hideTodoHud: async () => {}, subscribeTodoHudState: () => () => {} },
        './useRoutineAdvisor': { useRoutineAdvisor: () => ({ recommendation: rec }) },
        './useTodos': {
          useTodos: () => ({
            todos,
            sortedForHud: [],
            counts: { readyNowCount: 0, triggeredNowCount: 0 },
            nowMs: Date.now(),
            addTodo: () => makeTodoStub({}),
            stepTodo: () => {},
            toggleTodo: () => {},
            removeTodo: () => {},
          }),
        },
      },
      {
        'tennoledger.todo-hud.state.v1': JSON.stringify({
          pinned: true,
          collapsed: false,
          waitingOpen: false,
          routineOpen: true,
          opacityIdx: 0,
        }),
      },
    );
    const TodoHudComponent = mod.default as React.ComponentType;
    return renderToStaticMarkup(React.createElement(TodoHudComponent));
  };

  const fullRec = makeRecommendation();
  const html = renderHud(fullRec, [
    makeTodoStub({ id: 't-sortie', title: '别的标题', routineKey: 'daily:sortie' }),
    makeTodoStub({ id: 't-fissure', title: '后纪 挖掘（钢铁）' }),
  ]);

  const rowMatches = html.match(/class="todoHudRoutineRow(?:\s|")/g) ?? [];
  assert.equal(rowMatches.length, 3, 'HUD must render at most 3 routine rows');
  assert.equal(html.includes(fullRec.headlineZh), false, 'HUD must not render dense headlineZh paragraph');
  assert.doesNotMatch(html, /class="todoHudRoutineTag\b/);
  assert.ok(html.includes('/reference/ui/fissure-tier-axi.png'));
  assert.ok(html.includes('/reference/ui/SteelEssence.webp'));
  assert.ok(html.includes('/reference/ui/Sortie_b.webp'));
  assert.ok(html.includes('/reference/ui/archonShards.svg'));
  assert.ok(html.includes('todoHudPip'));
  assert.ok(html.includes('0/5'));
  assert.ok(html.includes('永冻 -105.3k'));
  assert.ok(html.includes('还有 2 项 · 打开日常页 →'));
  assert.equal(html.includes('集团每日声望'), false, '4th pick must be hidden behind overflow link');
  assert.equal((html.match(/todoHudRoutineAddBtn is-added/g) ?? []).length, 2, 'dedup by routineKey and title');

  const clearedHtml = renderHud(
    makeRecommendation({
      quickActions: [],
      unfinishedDailyCount: 0,
      unfinishedWeeklyCount: 0,
      tasks: [
        {
          id: 'daily:sortie',
          period: 'daily',
          titleZh: '每日突击',
          titleEn: 'Daily Sortie',
          summaryZh: '已完成',
          summaryEn: 'Done',
          status: 'done',
          current: 3,
          target: 3,
          source: 'inventory',
          resetAt: '2026-01-02T00:00:00.000Z',
          resetKey: '2026-01-01',
          countdownText: '1h',
          priority: 95,
          todoTemplate: { title: '每日突击', trigger: { kind: 'always' } },
        },
      ],
    }),
  );
  assert.ok(clearedHtml.includes('今日日常与周常已清完'));

  const unsyncedHtml = renderHud(
    makeRecommendation({
      quickActions: [],
      unfinishedDailyCount: 0,
      unfinishedWeeklyCount: 0,
      tasks: [],
    }),
  );
  assert.ok(unsyncedHtml.includes('同步库存后生成今日推荐'));
});

test('TodoPanel renders breathable 3-pick vertical list with Cryotic pill, Full Routine button, and dedup', () => {
  const MotionPass = ({ children, className }: { children?: React.ReactNode; className?: string }) =>
    React.createElement('div', { className }, children);
  const MotionBtn = ({
    children,
    className,
    type = 'button',
  }: {
    children?: React.ReactNode;
    className?: string;
    type?: 'button' | 'submit' | 'reset';
  }) => React.createElement('button', { type, className }, children);
  const MotionSpan = ({ children, className }: { children?: React.ReactNode; className?: string }) =>
    React.createElement('span', { className }, children);

  const renderPanel = (rec: TodayRecommendation, todos: TodoItem[] = []) => {
    const mod = loadTsx(
      'TodoPanel.tsx',
      {
        '@dnd-kit/core': {
          closestCenter: () => {},
          DndContext: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
          DragOverlay: () => null,
          KeyboardSensor: class {},
          PointerSensor: class {},
          useSensor: () => ({}),
          useSensors: () => [],
        },
        '@dnd-kit/sortable': {
          SortableContext: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
          sortableKeyboardCoordinates: () => ({ x: 0, y: 0 }),
          useSortable: () => ({
            attributes: {},
            listeners: {},
            setNodeRef: () => {},
            transform: null,
            transition: undefined,
            isDragging: false,
          }),
          verticalListSortingStrategy: {},
        },
        '@dnd-kit/utilities': { CSS: { Transform: { toString: () => '' } } },
        'motion/react': {
          AnimatePresence: ({ children }: { children?: React.ReactNode }) =>
            React.createElement(React.Fragment, null, children),
          m: { div: MotionPass, button: MotionBtn, span: MotionSpan, path: () => null },
        },
        './appToast': { showSuccessToast: () => {} },
        './motionModel': {
          MOTION_DURATIONS: { t2Enter: 0.2 },
          MOTION_EASE: { outExpo: [0.16, 1, 0.3, 1] },
          MOTION_SPRINGS: { tactile: { type: 'spring' } },
        },
        './MotionProvider': {
          popoverMotionProps: () => ({}),
          TabPill: () => null,
          useMotion: () => ({ reduced: false }),
        },
        './todoModel': {
          TODO_CYCLE_IDS: ['cetus'],
          TODO_CYCLE_LABELS: { cetus: { zh: '希图斯', en: 'Cetus' } },
          TODO_CYCLE_STATES: { cetus: ['night', 'day'] },
        },
        './escapeStack': { useEscapeHandler: () => {} },
        './useRoutineAdvisor': { useRoutineAdvisor: () => ({ recommendation: rec }) },
        './ThemeSelect': { default: () => null, __esModule: true },
      },
      { 'tennoledger.todoRoutineOpen.v1': 'true' },
    );

    const TodoPanelComponent = mod.default as React.ComponentType<Record<string, unknown>>;
    return renderToStaticMarkup(
      React.createElement(TodoPanelComponent, {
        en: false,
        onNavigate: () => {},
        todosState: {
          todos,
          evaluatedTodos: [],
          sortedForHud: [],
          counts: { totalCount: todos.length, readyNowCount: 0, triggeredNowCount: 0, waitingCount: 0, completedCount: 0 },
          nowMs: Date.now(),
          error: '',
          addTodo: () => makeTodoStub({}),
          updateTodo: () => {},
          removeTodo: () => {},
          toggleTodo: () => {},
          stepTodo: () => {},
          reorderTodoList: () => {},
          clearCompleted: () => {},
        },
      }),
    );
  };

  const rec = makeRecommendation();
  const html = renderPanel(rec, [
    makeTodoStub({ id: 't-sortie', title: '每日突击', routineKey: 'daily:sortie' }),
  ]);

  const rowMatches = html.match(/class="todoRoutineRow(?:\s|")/g) ?? [];
  assert.equal(rowMatches.length, 3, 'TodoPanel must render at most 3 routine rows');
  assert.equal(html.includes(rec.headlineZh), false, 'TodoPanel must not render dense headlineZh paragraph');
  assert.ok(html.includes('缺 105,255 永冻'), 'Cryotic deficit pill should render in header when insufficient');
  assert.ok(html.includes('全部日常 →'), 'Full Routine button should remain accessible');
  assert.ok(html.includes('已加入'));
  assert.ok(html.includes('加入'));
  assert.equal(html.includes('集团每日声望'), false, '4th pick must not overflow the compact panel list');

  const emptyHtml = renderPanel(
    makeRecommendation({
      quickActions: [],
      unfinishedDailyCount: 0,
      unfinishedWeeklyCount: 0,
      tasks: [],
      cryotic: {
        known: true,
        owned: 50000,
        totalNeeded: 10000,
        deficit: 0,
        insufficient: false,
        remainingGearCount: 0,
        topItems: [],
      },
    }),
  );
  assert.ok(emptyHtml.includes('同步库存后生成今日推荐'));
  assert.equal(emptyHtml.includes('todoRoutineCryoticPill'), false);
});
