import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { circuitIncarnonProgress, circuitWeaponFamilyKey } from '../src/circuitStatus.ts';
import { inventoryTradeTarget } from '../src/inventoryTrade.ts';
import { buildBulkPlan, bulkStockKey, resolveFixOrderQuantity, type BulkOrder } from '../src/marketBulkModel.ts';
import { marketCategories } from '../src/marketRankingModel.ts';
import { canCopyMarketPrice, normalizeCopyMarketPrice } from '../src/marketWorkspaceModel.ts';
import { activityDays, dateKey, dateRange, presetRange, statsChangeTotal, statsSeries } from '../src/statsModel.ts';
import {
  applyTodoScheduledResets,
  collectTriggeredTodoNotices,
  createTodoItem,
  evaluateTodoAvailability,
  stepTodoProgress,
  todoResetKeyForPolicy,
} from '../src/todoModel.ts';
import { tradeType } from '../src/tradeStatementModel.ts';
import { emptyWorld, rewardDisplayName } from '../src/worldModel.ts';

const DESKTOP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel: string) => readFileSync(path.join(DESKTOP_DIR, 'src', rel), 'utf8');
const catalogItems = JSON.parse(readFileSync(path.join(DESKTOP_DIR, 'public', 'catalog.json'), 'utf8')).items;

test('WORLD-07: BaroPanel guards non-finite Activation and Expiry before formatting ISO date', () => {
  const src = readSrc('BaroPanel.tsx');
  assert.match(src, /Number\.isFinite\(exp\)&&exp>now&&Number\.isFinite\(act\)/);
  assert.match(src, /const targetIso=Number\.isFinite\(targetMs\)\?new Date\(targetMs\)\.toISOString\(\):null;/);
  assert.doesNotMatch(src, /new Date\(time\(present\?trader\.Expiry:trader\.Activation\)\)\.toISOString\(\)/);
});

test('WORLD-08 & UI-12: WorldRewardSummary ignores ThemeSelect portal clicks and localizes matched rewards', () => {
  const src = readSrc('WorldRewardSummary.tsx');
  assert.match(src, /e\.target instanceof Element&&e\.target\.closest\('\.themeSelectMenu'\)/);
  assert.match(src, /row\.rewards\.filter\(reward=>matchesReward\(reward,prefs\)\)/);
  assert.match(src, /rewardDisplayName\(reward,/);

  const exilus = {
    id: '/Lotus/Types/Recipes/Components/UtilityUnlockerBlueprint',
    name: '特殊功能槽连接器蓝图',
    category: 'exilus' as const,
  };
  assert.equal(rewardDisplayName(exilus, undefined, [], true), 'Exilus Adapter Blueprint');
  assert.equal(rewardDisplayName(exilus, undefined, [], false), '特殊功能槽连接器蓝图');
});

test('WORLD-09: expired non-Duviri cycle does not trigger ready status or notifications', () => {
  const now = Date.parse('2026-12-08T12:00:00.000Z');
  const world = {
    ...emptyWorld(),
    cycles: [
      {
        id: 'cetus',
        name: '希图斯',
        state: 'night',
        nextState: 'day',
        expiry: '2026-12-08T10:00:00.000Z',
      },
    ],
  };
  const todo = createTodoItem(
    { title: '三傻', notifyEnabled: true, trigger: { kind: 'cycle', cycleId: 'cetus', targetState: 'night' } },
    0,
    '2026-12-08T08:00:00.000Z',
  );
  const ev = evaluateTodoAvailability(todo, world, now, true);
  assert.equal(ev.status, 'waiting');
  assert.equal(ev.isTriggeredWindow, false);
  assert.equal(ev.countdownEn, null);
  assert.equal(collectTriggeredTodoNotices([todo], world, new Set(), now, true).length, 0);
});

test('WORLD-10: useTodos recomputes lastResetKey on resetPolicy change and scheduled reset guards key format', () => {
  const src = readSrc('useTodos.ts');
  assert.match(src, /patch\.resetPolicy !== undefined && patch\.resetPolicy !== item\.resetPolicy/);
  assert.match(src, /todoResetKeyForPolicy\(nextResetPolicy, now\)/);

  const createdMs = Date.parse('2026-12-08T10:00:00.000Z');
  const daily = stepTodoProgress(
    createTodoItem({ title: '三傻', target: 5, resetPolicy: 'daily' }, 0, new Date(createdMs).toISOString()),
    3,
    new Date(createdMs + 10_000).toISOString(),
  );
  const edited = { ...daily, resetPolicy: 'weekly' as const, updatedAt: new Date(createdMs + 20_000).toISOString() };
  const afterTick = applyTodoScheduledResets([edited], createdMs + 80_000);
  assert.equal(afterTick.todos[0].current, 3);
  assert.equal(afterTick.todos[0].lastResetKey, todoResetKeyForPolicy('weekly', createdMs + 80_000));
});

test('WORLD-11: Dex Furis is excluded from Furis Incarnon family while Dex Sybaris stays sybaris', () => {
  assert.equal(circuitWeaponFamilyKey('Dex Furis'), 'dexfuris');
  assert.equal(circuitWeaponFamilyKey('Dex Sybaris'), 'sybaris');
  const dexFuris = catalogItems.find((i: any) => i.name === 'Dex Furis');
  assert.ok(dexFuris);
  const progress = circuitIncarnonProgress(
    { counts: { [dexFuris.id]: 1 }, ranks: { [dexFuris.id]: 30 }, incarnon: [] },
    'Furis',
    catalogItems,
    null,
    Date.now(),
    true,
  );
  assert.equal(progress.weaponOwned, false);
  assert.equal(progress.tone, 'none');
  assert.equal(progress.variants.some(v => v.name === 'Dex Furis'), false);
});

test('MKT-09: StatsDashboard and statsModel compute Change summary on default All-time range', () => {
  const points = [
    { ts: '2026-10-20T12:00:00Z', plat: 100 },
    { ts: '2026-10-21T12:00:00Z', plat: 250 },
    { ts: '2026-10-22T12:00:00Z', plat: 600 },
  ];
  const days = activityDays(points, [], []);
  const suggested = presetRange(days.map(d => ({ ts: new Date(d.time).toISOString() })), 0, Date.parse('2026-10-22T18:00:00Z'));
  const range = dateRange(dateKey(suggested.start), dateKey(suggested.end))!;
  const series = statsSeries(points, days, 'plat', range, 'change');
  assert.equal(statsChangeTotal(series), 500);
  assert.match(readSrc('StatsDashboard.tsx'), /statsChangeTotal\(series\)/);
});

test('MKT-10: all Primed Mods in catalog classify as mod in tradeStatementModel and marketRankingModel', () => {
  const primedMods = catalogItems.filter((i: any) => i.category === 'mod' && /^Primed\b/.test(i.name));
  assert.ok(primedMods.length >= 50);
  const catalogMap = new Map<string, any>(primedMods.map((m: any) => [m.id, m]));
  const modNames = new Set<string>(primedMods.map((m: any) => m.name));
  for (const mod of primedMods) {
    assert.equal(
      tradeType(
        { id: 't', ts: '2026-10-24T00:00:00Z', itemId: mod.id, name: mod.name, side: 'sale', platinum: 100, quantity: 1, partner: 'P', category: '' },
        catalogMap,
      ),
      'mod',
    );
  }
  const cats = marketCategories(
    primedMods.map((m: any) => ({ slug: m.name.toLowerCase().replace(/\s+/g, '_'), i18n: { en: { name: m.name } }, unitPrice: 10, volume: 1, totalValue: 10 })),
    'totalValue',
    modNames,
  );
  assert.deepEqual(cats, [{ type: 'mod', value: primedMods.length * 10 }]);
});

test('MKT-11: inventoryTradeTarget accepts all valid WFM subtypes and Market forwards defaults.extras', () => {
  const subtypes = [
    'intact', 'exceptional', 'flawless', 'radiant',
    'blueprint', 'crafted', 'small', 'medium', 'large',
    'regular', 'atragraph', 'basic', 'adorned', 'magnificent',
    'unrevealed', 'revealed',
  ];
  for (const subtype of subtypes) {
    const parsed = inventoryTradeTarget({ id: 'x', slug: 'test_item', name: '测试', englishName: 'Test Item', subtype });
    assert.equal(parsed?.subtype, subtype);
  }
  for (const bad of ['', '../bad', 'BAD', 'has space', 'a'.repeat(33)]) {
    assert.equal(inventoryTradeTarget({ id: 'x', slug: 'test_item', name: '测试', englishName: 'Test Item', subtype: bad }), null);
  }
  assert.match(readSrc('Market.tsx'), /openInventoryTrade\(\{\.\.\.defaults\.extras,/);
});

test('MKT-12: StatsSharing validates before saving token and clears token on failure and unmount', () => {
  const src = readSrc('StatsSharing.tsx');
  assert.match(src, /const result=await raw\('list',\{adminToken:trimmedToken\|\|null\}\)/);
  assert.match(src, /if\(native&&trimmedUrl\)void invoke\('stats_share_clear_token',\{url:trimmedUrl\}\)/);
  assert.match(src, /activeUrlRef\.current='';session\.current\.disconnect\(\);if\(native&&targetUrl\)void invoke\('stats_share_clear_token'/);
  assert.match(src, /disconnect:\(\)=>clear\(\)/);
});

test('MKT-13: canCopyMarketPrice accepts positive finite fractional prices rounding to valid WFM integers', () => {
  assert.equal(normalizeCopyMarketPrice(2.5), 3);
  assert.equal(normalizeCopyMarketPrice(0.2), 1);
  assert.equal(normalizeCopyMarketPrice(800000.6), null);
  assert.equal(canCopyMarketPrice(2.5, 4), true);
  assert.equal(canCopyMarketPrice(3.6, 4), false);
  assert.equal(canCopyMarketPrice(0, 4), false);
  assert.equal(canCopyMarketPrice(NaN, 4), false);
  assert.equal(canCopyMarketPrice(800001, 4), false);
});

test('MKT-14: bulk fix and single-order fix share stock across pack sizes and respect perTrade minimum', () => {
  const orderA: BulkOrder = { id: 'o-pack1', itemId: 'item-1', type: 'sell', platinum: 10, quantity: 8, perTrade: 1, visible: true };
  const orderB: BulkOrder = { id: 'o-pack5', itemId: 'item-1', type: 'sell', platinum: 45, quantity: 5, perTrade: 5, visible: true };
  assert.equal(bulkStockKey(orderA), bulkStockKey(orderB));
  const plan = buildBulkPlan('fix', [orderA, orderB], [orderA, orderB], { accountId: 'acc', platform: 'pc' }, {
    id: 'p1',
    createdAt: '2026-12-08T00:00:00Z',
    label: o => o.id,
    owned: new Map([['o-pack1', 10], ['o-pack5', 10]]),
  });
  assert.equal(plan.items[0].action, null);
  assert.equal(plan.items[1].action, 'delete');
  assert.equal(resolveFixOrderQuantity(orderB, 3, [orderB]), 0);
  assert.equal(resolveFixOrderQuantity(orderB, 10, [orderA, orderB]), 0);
  assert.match(readSrc('Market.tsx'), /resolveFixOrderQuantity\(target as any,amount,rowsRef\.current as any\)/);
});
