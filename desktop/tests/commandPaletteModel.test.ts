import test from 'node:test';
import assert from 'node:assert/strict';
import { queryCommandPalette, type PaletteCatalogItem } from '../src/commandPaletteModel.ts';

const sampleCatalog: PaletteCatalogItem[] = [
  { id: '/Lotus/Powersuits/Wisp/Wisp', name: 'Wisp', zh: 'Wisp', category: 'warframe', prime: false },
  { id: '/Lotus/Powersuits/Wisp/WispPrime', name: 'Wisp Prime', zh: 'Wisp Prime', category: 'warframe', prime: true },
  { id: '/Lotus/Powersuits/Excalibur/Excalibur', name: 'Excalibur', zh: '圣剑', category: 'warframe', prime: false },
  { id: '/Lotus/Types/Items/MiscItems/OrokinCell', name: 'Orokin Cell', zh: '奥罗金电池', category: 'resource', prime: false },
];

test('empty query returns quick actions and top pages without dumping 5000 catalog rows', () => {
  const results = queryCommandPalette('', sampleCatalog);
  assert.ok(results.some((r) => r.kind === 'action'));
  assert.ok(results.some((r) => r.kind === 'page'));
  assert.equal(results.some((r) => r.kind === 'item'), false);
});

test('supports Chinese, English, and Pinyin search across pages, actions, and catalog items', () => {
  const byPinyin = queryCommandPalette('shengjian', sampleCatalog);
  assert.ok(byPinyin.some((r) => r.kind === 'item' && r.item.id.endsWith('/Excalibur')));

  const byZh = queryCommandPalette('精通', sampleCatalog);
  assert.ok(byZh.some((r) => r.kind === 'page' && r.target.page === 'mastery'));

  const byExact = queryCommandPalette('Wisp', sampleCatalog);
  const firstItem = byExact.find((r) => r.kind === 'item');
  assert.equal(firstItem?.kind, 'item');
  assert.equal(firstItem.item.name, 'Wisp');
});

test('respects statsTabEnabled flag and caps item results cleanly', () => {
  const hiddenStats = queryCommandPalette('资产', sampleCatalog, { statsTabEnabled: false });
  assert.equal(
    hiddenStats.some((r) => r.kind === 'page' && r.target.page === 'overview'),
    false,
  );
  const capped = queryCommandPalette('w', sampleCatalog, { maxItems: 1 });
  assert.equal(capped.filter((r) => r.kind === 'item').length, 1);
});

test('surfaces recent pages/items on empty query when recentIds are provided and exposes new actions', () => {
  const withRecents = queryCommandPalette('', sampleCatalog, {
    recentIds: ['item:/Lotus/Powersuits/Wisp/WispPrime', 'page:bounties'],
  });
  assert.equal(withRecents[0].id, 'item:/Lotus/Powersuits/Wisp/WispPrime');
  assert.equal(withRecents[1].id, 'page:bounties');

  const notifAction = queryCommandPalette('通知历史', sampleCatalog);
  assert.ok(notifAction.some((r) => r.kind === 'action' && r.id === 'open-notifications'));

  const arbLiveAction = queryCommandPalette('置顶小窗', sampleCatalog);
  assert.ok(arbLiveAction.some((r) => r.kind === 'action' && r.id === 'open-arb-live'));
});
