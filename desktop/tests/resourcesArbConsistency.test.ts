import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import vm from 'node:vm';
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { createEscapeStack } from '../src/escapeStack.ts';

const OWNED_FILES = [
  'Resources.tsx',
  'ResourceCrafting.tsx',
  'ResourceMining.tsx',
  'ResourceSources.tsx',
  'ArchonShards.tsx',
  'FoundryShardBadges.tsx',
  'FoundryCategories.tsx',
  'ModPlanner.tsx',
  'ModDetails.tsx',
  'EndoHelper.tsx',
  'FarmRoutes.tsx',
  'SyndicatePanel.tsx',
  'Arbitrations.tsx',
  'ArbitrationRuns.tsx',
  'ArbitrationReport.tsx',
  'ArbitrationWaveRecap.tsx',
  'StatsDashboard.tsx',
  'WorldRewards.tsx',
  'WorldRewardSummary.tsx',
  'AssistantDrawer.tsx',
  'ProviderSettingsModal.tsx',
  'TodoPanel.tsx',
] as const;

const THEME_SELECT_FILES = [
  'ArchonShards.tsx',
  'ProviderSettingsModal.tsx',
  'TodoPanel.tsx',
  'EndoHelper.tsx',
  'FarmRoutes.tsx',
  'ResourceCrafting.tsx',
  'Resources.tsx',
  'ArbitrationReport.tsx',
  'StatsDashboard.tsx',
  'WorldRewards.tsx',
] as const;

const SEARCH_INPUT_FILES = [
  'Arbitrations.tsx',
  'ArbitrationRuns.tsx',
  'ArchonShards.tsx',
  'EndoHelper.tsx',
  'FarmRoutes.tsx',
  'ModPlanner.tsx',
  'ModDetails.tsx',
  'ResourceCrafting.tsx',
  'Resources.tsx',
  'ResourceSources.tsx',
  'SyndicatePanel.tsx',
] as const;

const ESCAPE_HANDLER_FILES = [
  'ArbitrationReport.tsx',
  'ArbitrationRuns.tsx',
  'ArbitrationWaveRecap.tsx',
  'ArchonShards.tsx',
  'FoundryCategories.tsx',
  'FoundryShardBadges.tsx',
  'ModDetails.tsx',
  'ResourceCrafting.tsx',
  'ResourceMining.tsx',
  'ResourceSources.tsx',
  'StatsDashboard.tsx',
  'WorldRewardSummary.tsx',
  'FarmRoutes.tsx',
  'AssistantDrawer.tsx',
  'ProviderSettingsModal.tsx',
  'TodoPanel.tsx',
] as const;

const TOAST_FILES = [
  'ResourceCrafting.tsx',
  'ArbitrationReport.tsx',
  'StatsDashboard.tsx',
] as const;

function readSrc(file: string): string {
  return readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
}

function loadTsx(relativePath: string, mocks: Record<string, unknown>) {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8').replace(
    /\bimport\.meta\.env\.DEV\b/g,
    'false',
  );
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(transpiled, {
    exports,
    localStorage: { getItem: () => null, setItem: () => {} },
    require: (name: string) => {
      if (name === 'react') return React;
      if (name === 'react/jsx-runtime') return jsx;
      if (name.endsWith('.css')) return {};
      if (Object.hasOwn(mocks, name)) return mocks[name];
      throw Error(`Unexpected require in ${relativePath}: ${name}`);
    },
  });
  return exports;
}

test('all owned Resources/Planner/Arbitrations/Stats/WorldRewards files replace native <select> with ThemeSelect', () => {
  for (const file of OWNED_FILES) {
    const source = readSrc(file);
    assert.equal(
      /<select[\s>]/.test(source),
      false,
      `${file} must not render native <select> elements`,
    );
  }
  for (const file of THEME_SELECT_FILES) {
    const source = readSrc(file);
    assert.match(source, /import\s+ThemeSelect\s+from\s+['"]\.\/ThemeSelect['"]/, `${file} must import ThemeSelect`);
    assert.match(source, /<ThemeSelect\b/, `${file} must render ThemeSelect`);
  }
});

test('all search-bearing owned files use SearchInput and preserve wrapper classNames', () => {
  for (const file of SEARCH_INPUT_FILES) {
    const source = readSrc(file);
    assert.match(source, /import\s+SearchInput\s+from\s+['"]\.\/SearchInput['"]/, `${file} must import SearchInput`);
    assert.match(source, /<SearchInput\b/, `${file} must render SearchInput`);

    // Every remaining raw <input> in search-migrated files must be non-search (checkbox, number, date, or role metadata).
    const rawInputs = source.match(/<input\b[^>]*>/g) ?? [];
    for (const tag of rawInputs) {
      const allowedNonSearch =
        /type=["'](checkbox|number|date|url|password)["']/.test(tag) ||
        /value=\{meta\.role\}/.test(tag);
      assert.equal(
        allowedNonSearch,
        true,
        `${file} contains an unexpected bare <input>: ${tag}`,
      );
    }
  }

  assert.match(readSrc('Arbitrations.tsx'), /<SearchInput[^>]*className="arbSearch"/);
  assert.match(readSrc('ArbitrationRuns.tsx'), /<SearchInput[^>]*className="arbSearch"/);
  assert.match(readSrc('ResourceCrafting.tsx'), /<SearchInput[^>]*className="craftSearch"/);
  assert.match(readSrc('ResourceCrafting.tsx'), /<SearchInput[^>]*className="craftGoalSearch"/);
  assert.match(readSrc('ResourceSources.tsx'), /<SearchInput[^>]*className="resourceConsumerFilter"/);
  assert.match(readSrc('ResourceSources.tsx'), /<SearchInput[^>]*className="resourceSourceSearch"/);
});

test('all modal/popover owned files use LIFO useEscapeHandler instead of ad-hoc Escape key checks', () => {
  for (const file of OWNED_FILES) {
    const source = readSrc(file);
    assert.equal(
      /===\s*['"]Escape['"]/.test(source),
      false,
      `${file} must not attach ad-hoc Escape key listeners`,
    );
  }
  for (const file of ESCAPE_HANDLER_FILES) {
    const source = readSrc(file);
    assert.match(
      source,
      /import\s*\{[^}]*\buseEscapeHandler\b[^}]*\}\s*from\s*['"]\.\/escapeStack['"]/,
      `${file} must import useEscapeHandler from ./escapeStack`,
    );
    assert.match(source, /\buseEscapeHandler\(/, `${file} must call useEscapeHandler`);
  }

  // Verify Tab focus traps remain intact on modals that had them.
  for (const file of ['ResourceCrafting.tsx', 'ResourceSources.tsx', 'ArchonShards.tsx', 'ModDetails.tsx', 'StatsDashboard.tsx']) {
    assert.match(readSrc(file), /['"]Tab['"]/, `${file} must preserve its Tab focus trap`);
  }
});

test('copy and export flows wire showSuccessToast and showErrorToast while keeping inline status feedback', () => {
  for (const file of TOAST_FILES) {
    const source = readSrc(file);
    assert.match(
      source,
      /import\s*\{[^}]*\bshowSuccessToast\b[^}]*\}\s*from\s*['"]\.\/appToast['"]/,
      `${file} must import showSuccessToast from ./appToast`,
    );
    assert.match(
      source,
      /import\s*\{[^}]*\bshowErrorToast\b[^}]*\}\s*from\s*['"]\.\/appToast['"]/,
      `${file} must import showErrorToast from ./appToast`,
    );
    assert.match(source, /\bshowSuccessToast\(/, `${file} must call showSuccessToast`);
    assert.match(source, /\bshowErrorToast\(/, `${file} must call showErrorToast`);
  }
  assert.match(readSrc('ArbitrationReport.tsx'), /role="status"/);
  assert.match(readSrc('StatsDashboard.tsx'), /role="status"/);
});

test('rendered SyndicatePanel, FoundryCategories, and WorldRewards emit shared primitives without native select or bare search input', () => {
  const capturedSelects: { label: string; value: string; options: readonly (readonly string[])[] }[] = [];
  const capturedSearches: { ariaLabel?: string; className?: string; placeholder?: string }[] = [];
  let escapeRegistrations = 0;

  const ThemeSelectStub = ({
    label,
    value,
    options,
  }: {
    label: string;
    value: string;
    options: readonly (readonly string[])[];
  }) => {
    capturedSelects.push({ label, value, options });
    return React.createElement('button', { 'data-theme-select': 'true', 'aria-label': label }, value);
  };
  const SearchInputStub = ({
    ariaLabel,
    className,
    placeholder,
    value,
  }: {
    ariaLabel?: string;
    className?: string;
    placeholder?: string;
    value: string;
  }) => {
    capturedSearches.push({ ariaLabel, className, placeholder });
    return React.createElement(
      'div',
      { 'data-search-input': 'true', className: className ? `searchInput ${className}` : 'searchInput' },
      React.createElement('input', { 'aria-label': ariaLabel, placeholder, defaultValue: value }),
    );
  };

  const syndicateMod = loadTsx('../src/SyndicatePanel.tsx', {
    './searchText': { searchText: () => true },
    './SearchInput': { default: SearchInputStub, __esModule: true },
    '../public/syndicate-catalog.json': { default: { items: [] }, __esModule: true },
    './useCollectionSnapshot': { useCollectionSnapshot: () => null },
    './standingModel': {
      dailyIsCurrent: () => true,
      dailyRemaining: () => null,
      nextDailyReset: (now: number) => now + 3600_000,
      rankProgress: () => null,
    },
    './worldModel': { countdown: () => '1h' },
  });
  const syndicateHtml = renderToStaticMarkup(
    React.createElement(syndicateMod.default, { now: 1_700_000_000_000, en: true }),
  );
  assert.ok(syndicateHtml.includes('data-search-input="true"'));
  assert.equal(capturedSearches.at(-1)?.ariaLabel, 'Search syndicates');

  const categoriesMod = loadTsx('../src/FoundryCategories.tsx', {
    './escapeStack': {
      useEscapeHandler: () => {
        escapeRegistrations += 1;
      },
    },
  });
  const categoriesHtml = renderToStaticMarkup(
    React.createElement(categoriesMod.default, { category: 'all', onChange: () => {}, en: true }),
  );
  assert.ok(categoriesHtml.includes('foundryCategories'));
  assert.equal(escapeRegistrations, 1);

  const rewardsMod = loadTsx('../src/WorldRewards.tsx', {
    '@radix-ui/react-icons': { BellIcon: () => React.createElement('span', null, 'bell') },
    './Artwork': { default: () => null, __esModule: true },
    'react-i18next': { useTranslation: () => ({ i18n: { language: 'en' } }) },
    './WorldProvider': {
      useWorld: () => ({
        status: {
          subscriptions: {},
          rewardMissions: [],
          alerts: [],
        },
      }),
    },
    './useArbitrations': { useWorldNodes: () => ({}) },
    './useCollectionSnapshot': { useCollectionSnapshot: () => null },
    './worldModel': {
      activeReward: () => false,
      active: () => false,
      countdown: () => '10m',
      defaultRewardPreferences: () => ({ enabled: false }),
      matchesReward: () => false,
      rewardOwned: () => null,
      rewardDisplayName: () => '',
      missionZh: {},
    },
    './WorldRewardPreferences': { default: () => null, __esModule: true },
    './ThemeSelect': { default: ThemeSelectStub, __esModule: true },
  });
  const rewardsHtml = renderToStaticMarkup(React.createElement(rewardsMod.default, { now: 1_700_000_000_000 }));
  assert.ok(rewardsHtml.includes('data-theme-select="true"'));
  assert.equal(rewardsHtml.includes('<select'), false);
  assert.equal(capturedSelects.at(-1)?.label, 'Event source');
  assert.deepEqual(
    Array.from(capturedSelects.at(-1)?.options ?? [], ([key]) => key),
    ['all', 'alert', 'invasion', 'event'],
  );
});

test('nested escape layers respect LIFO order and skip inert handlers returning false', () => {
  const stack = createEscapeStack();
  const closed: string[] = [];
  const offOuter = stack.push(() => {
    closed.push('outer');
  });
  const offInert = stack.push(() => false);
  const offInner = stack.push(() => {
    closed.push('inner');
  });

  const makeEvent = () => {
    let prevented = false;
    let stopped = false;
    return {
      key: 'Escape',
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {
        stopped = true;
      },
      get handled() {
        return prevented && stopped;
      },
    };
  };

  const first = makeEvent();
  assert.equal(stack.handleKeyDown(first), true);
  assert.equal(first.handled, true);
  assert.deepEqual(closed, ['inner']);

  offInner();
  const second = makeEvent();
  assert.equal(stack.handleKeyDown(second), true);
  assert.deepEqual(closed, ['inner', 'outer']);

  offInert();
  offOuter();
  assert.equal(stack.size(), 0);
});
