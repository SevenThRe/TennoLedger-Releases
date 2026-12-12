import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceDucatsKioskCursor,
  buildDucatsPlan,
  buildWmDucatsIndex,
  computeBaroDeficit,
  computeCompleteSetReserves,
  createDucatsKioskSession,
  defaultDucatsOptions,
  formatKioskSearchTerm,
  readDucatsOptions,
  reconcileDucatsKioskWithCounts,
  summarizeDucatsKioskSession,
  type DucatsCandidateInput,
} from '../src/ducatsCalculatorModel.ts';

test('buildWmDucatsIndex maps WM item IDs to gameRef and slug with global rank', () => {
  const index = buildWmDucatsIndex(
    {
      previous_hour: [
        {
          item: 'id-low',
          ducats: 15,
          wa_price: 3.5,
          median: 3,
          ducats_per_platinum_wa: 4.28,
          ducats_per_platinum: 5,
          volume: 40,
          datetime: '2026-12-12T10:00:00Z',
        },
        {
          item: 'id-high',
          ducats: 100,
          wa_price: 8,
          median: 8,
          ducats_per_platinum_wa: 12.5,
          ducats_per_platinum: 12.5,
          volume: 25,
          datetime: '2026-12-12T10:00:00Z',
        },
      ],
    },
    [
      { id: 'id-low', slug: 'braton_prime_bp', gameRef: '/Lotus/StoreItems/Types/Recipes/BratonPrimeBp' },
      { id: 'id-high', slug: 'rhino_prime_bp', gameRef: '/Lotus/Types/Recipes/RhinoPrimeBp' },
    ],
    'hour',
  );

  const high = index.byGameRef.get('/Lotus/Types/Recipes/RhinoPrimeBp');
  const low = index.byGameRef.get('/Lotus/Types/Recipes/BratonPrimeBp');
  assert.ok(high);
  assert.ok(low);
  assert.equal(high.wmRank, 1);
  assert.equal(low.wmRank, 2);
  assert.equal(index.bySlug.get('braton_prime_bp')?.ducats, 15);
  assert.equal(index.latestDatetime, '2026-12-12T10:00:00Z');
});

test('computeCompleteSetReserves protects parts belonging to complete owned sets', () => {
  const reserves = computeCompleteSetReserves(
    [
      {
        parts: [
          { itemId: 'p1', quantity: 1 },
          { itemId: 'p2', quantity: 2 },
        ],
      },
    ],
    { p1: 3, p2: 4 },
  );
  assert.equal(reserves.get('p1'), 2);
  assert.equal(reserves.get('p2'), 4);
});

test('buildDucatsPlan prioritizes highest ducats/plat and respects crafting, listed, favorite, and price cap reserves', () => {
  const wmIndex = buildWmDucatsIndex(
    {
      previous_hour: [
        { item: 'w1', ducats: 45, wa_price: 3, ducats_per_platinum_wa: 15, volume: 60 },
        { item: 'w2', ducats: 100, wa_price: 10, ducats_per_platinum_wa: 10, volume: 30 },
        { item: 'w3', ducats: 100, wa_price: 45, ducats_per_platinum_wa: 2.22, volume: 20 },
      ],
    },
    [
      { id: 'w1', slug: 'part_best', gameRef: '/Lotus/PartBest' },
      { id: 'w2', slug: 'part_good', gameRef: '/Lotus/PartGood' },
      { id: 'w3', slug: 'part_expensive', gameRef: '/Lotus/PartExpensive' },
    ],
    'hour',
  );

  const candidates: DucatsCandidateInput[] = [
    {
      id: '/Lotus/PartExpensive',
      name: '昂贵部件',
      englishName: 'Expensive Part',
      slug: 'part_expensive',
      parentId: null,
      owned: 2,
      ducats: 100,
      vaulted: true,
      favorite: false,
      keepForCrafting: 0,
      listedForSale: 0,
      completeSetReserve: 0,
      localPrice: 45,
    },
    {
      id: '/Lotus/PartBest',
      name: '最佳部件',
      englishName: 'Best Part',
      slug: 'part_best',
      parentId: null,
      owned: 5,
      ducats: 45,
      vaulted: false,
      favorite: false,
      keepForCrafting: 1,
      listedForSale: 1,
      completeSetReserve: 0,
      localPrice: 4,
    },
    {
      id: '/Lotus/PartGood',
      name: '优质部件',
      englishName: 'Good Part',
      slug: 'part_good',
      parentId: null,
      owned: 2,
      ducats: 100,
      vaulted: false,
      favorite: false,
      keepForCrafting: 0,
      listedForSale: 0,
      completeSetReserve: 0,
      localPrice: 12,
    },
  ];

  const plan = buildDucatsPlan(candidates, wmIndex, {
    ...defaultDucatsOptions,
    maxUnitPlat: 20,
    targetDucats: 200,
  });

  assert.equal(plan.rows[0].id, '/Lotus/PartBest');
  assert.equal(plan.rows[0].reserved, 2);
  assert.equal(plan.rows[0].sellable, 3);
  assert.equal(plan.rows[1].id, '/Lotus/PartGood');
  assert.equal(plan.rows[2].id, '/Lotus/PartExpensive');
  assert.equal(plan.rows[2].blockedByPriceCap, true);
  assert.equal(plan.rows[2].planQty, 0);

  assert.equal(plan.rows[0].planQty, 3);
  assert.equal(plan.rows[1].planQty, 1);
  assert.equal(plan.planDucats, 235);
  assert.equal(plan.targetReached, true);
  assert.equal(plan.targetShortfall, 0);
});

test('target allocator minimizes platinum cost on the final gap and supports manual overrides', () => {
  const wmIndex = buildWmDucatsIndex(
    {
      previous_hour: [
        { item: 'w1', ducats: 45, wa_price: 3, ducats_per_platinum_wa: 15, volume: 60 },
        { item: 'w2', ducats: 100, wa_price: 8, ducats_per_platinum_wa: 12.5, volume: 30 },
        { item: 'w3', ducats: 15, wa_price: 1.5, ducats_per_platinum_wa: 10, volume: 80 },
      ],
    },
    [
      { id: 'w1', slug: 'p45', gameRef: '/Lotus/P45' },
      { id: 'w2', slug: 'p100', gameRef: '/Lotus/P100' },
      { id: 'w3', slug: 'p15', gameRef: '/Lotus/P15' },
    ],
    'hour',
  );

  const candidates: DucatsCandidateInput[] = [
    {
      id: '/Lotus/P45',
      name: 'P45 中文',
      englishName: 'P45 EN',
      slug: 'p45',
      parentId: null,
      owned: 2,
      ducats: 45,
      vaulted: false,
      favorite: false,
      keepForCrafting: 0,
      listedForSale: 0,
      completeSetReserve: 0,
      localPrice: 3,
    },
    {
      id: '/Lotus/P100',
      name: 'P100 中文',
      englishName: 'P100 EN',
      slug: 'p100',
      parentId: null,
      owned: 2,
      ducats: 100,
      vaulted: false,
      favorite: false,
      keepForCrafting: 0,
      listedForSale: 0,
      completeSetReserve: 0,
      localPrice: 8,
    },
    {
      id: '/Lotus/P15',
      name: 'P15 中文',
      englishName: 'P15 EN',
      slug: 'p15',
      parentId: null,
      owned: 3,
      ducats: 15,
      vaulted: false,
      favorite: false,
      keepForCrafting: 0,
      listedForSale: 0,
      completeSetReserve: 0,
      localPrice: 1.5,
    },
  ];

  const plan = buildDucatsPlan(candidates, wmIndex, {
    ...defaultDucatsOptions,
    targetDucats: 100,
  });
  const byId = new Map(plan.rows.map((r) => [r.id, r]));
  assert.equal(byId.get('/Lotus/P45')?.planQty, 2);
  assert.equal(byId.get('/Lotus/P15')?.planQty, 1);
  assert.equal(byId.get('/Lotus/P100')?.planQty, 0);
  assert.equal(plan.planDucats, 105);

  const edited = buildDucatsPlan(
    candidates,
    wmIndex,
    { ...defaultDucatsOptions, targetDucats: 100 },
    { '/Lotus/P100': 1 },
  );
  const editedP100 = edited.rows.find((r) => r.id === '/Lotus/P100')!;
  assert.equal(editedP100.planQty, 1);
  assert.equal(editedP100.manualOverride, true);
});

test('kiosk session advances cursor, emits search terms, and auto-reconciles live inventory drops', () => {
  const wmIndex = buildWmDucatsIndex({}, [], 'hour');
  const candidates: DucatsCandidateInput[] = [
    {
      id: '/Lotus/A',
      name: 'Sevagoth Prime 机体 蓝图',
      englishName: 'Sevagoth Prime Chassis Blueprint',
      slug: 'sevagoth_prime_chassis_blueprint',
      parentId: null,
      owned: 4,
      ducats: 100,
      vaulted: false,
      favorite: false,
      keepForCrafting: 0,
      listedForSale: 0,
      completeSetReserve: 0,
      localPrice: 10,
    },
    {
      id: '/Lotus/B',
      name: 'Valkyr Prime 机体 蓝图',
      englishName: 'Valkyr Prime Chassis Blueprint',
      slug: 'valkyr_prime_chassis_blueprint',
      parentId: null,
      owned: 3,
      ducats: 100,
      vaulted: false,
      favorite: false,
      keepForCrafting: 0,
      listedForSale: 0,
      completeSetReserve: 0,
      localPrice: 20,
    },
  ];
  const plan = buildDucatsPlan(candidates, wmIndex, {
    ...defaultDucatsOptions,
    targetDucats: 500,
  });
  const session0 = createDucatsKioskSession(plan, new Map(), 'zh', 's1', '2026-12-12T12:00:00Z');
  assert.equal(session0.items.length, 2);
  assert.equal(session0.items[0].planQty, 4);
  assert.equal(session0.items[1].planQty, 1);
  assert.equal(
    formatKioskSearchTerm(session0.items[0].name, session0.items[0].englishName, 'en'),
    'Sevagoth Prime Chassis Blueprint',
  );

  // Advance step 1 -> marks item 0 done and returns item 1 search term in zh
  const step1 = advanceDucatsKioskCursor(session0, true);
  assert.equal(step1.session.items[0].done, true);
  assert.equal(step1.session.cursor, 1);
  assert.equal(step1.nextSearchTerm, 'Valkyr Prime 机体 蓝图');

  // Auto-reconcile from live inventory when item 0 drops from 4 -> 0 (sold 4)
  const rec = reconcileDucatsKioskWithCounts(session0, { '/Lotus/A': 0, '/Lotus/B': 3 });
  assert.equal(rec.changed, true);
  assert.equal(rec.session.items[0].done, true);
  assert.equal(rec.session.cursor, 1);
  assert.equal(rec.nextSearchTerm, 'Valkyr Prime 机体 蓝图');

  const summary = summarizeDucatsKioskSession(rec.session);
  assert.equal(summary.doneItems, 1);
  assert.equal(summary.allDone, false);
});

test('computeBaroDeficit calculates exact missing ducats from selected unowned Baro items', () => {
  const items = [
    {
      key: 'm1',
      itemId: '/Lotus/Upgrades/Mods/PrimedContinuity',
      name: '持久力 Prime',
      ducatsCost: 350,
      creditsCost: 100000,
      ownedCount: 0,
      owned: false,
    },
    {
      key: 'w1',
      itemId: '/Lotus/Weapons/PrismaGorgon',
      name: '棱晶 戈尔戈',
      ducatsCost: 600,
      creditsCost: 50000,
      ownedCount: 1,
      owned: true,
    },
    {
      key: 'm2',
      itemId: '/Lotus/Upgrades/Mods/PrimedFlow',
      name: '川流不息 Prime',
      ducatsCost: 350,
      creditsCost: 110000,
      ownedCount: 0,
      owned: false,
    },
  ];
  const deficit = computeBaroDeficit(items, new Set(['m1', 'm2']), 200);
  assert.equal(deficit.unownedCount, 2);
  assert.equal(deficit.selectedCount, 2);
  assert.equal(deficit.selectedDucats, 700);
  assert.equal(deficit.currentDucats, 200);
  assert.equal(deficit.deficitDucats, 500);
});

test('readDucatsOptions sanitizes invalid persisted values', () => {
  const opts = readDucatsOptions(JSON.stringify({ window: 'bad', minKeep: 99, maxUnitPlat: -5, sort: 'nope' }));
  assert.equal(opts.window, 'hour');
  assert.equal(opts.minKeep, 0);
  assert.equal(opts.maxUnitPlat, null);
  assert.equal(opts.sort, 'recommended');
});
