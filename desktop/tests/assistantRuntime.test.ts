import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLiveAssistantContext,
  createTauriAssistantHooks,
  type AssistantStaticData,
} from '../src/assistantRuntime.ts';
import {
  executeMarketOrderPlan,
  fetchAssistantMarketSession,
  fetchAssistantWfmMyOrders,
} from '../src/assistantMarketRuntime.ts';
import type { MarketOrderActionPlan } from '../src/assistantMarketModel.ts';

function emptyStaticData(): AssistantStaticData {
  return {
    catalog: [{ id: '/Lotus/Test/Item', name: 'Test Item', zh: '测试物品', category: 'Warframes' }],
    officialWikis: {},
    farmCatalog: [],
    itemDetails: {},
    relics: [],
    masterySources: null,
    marketPrices: { test_item: 50, '/Lotus/Test/Item': 50 },
    tradableSlugs: { '/Lotus/Test/Item': 'test_item' },
    inventorySets: [],
    syndicates: [],
    plannerMods: [],
    demandCatalog: null,
    rivenCatalog: null,
    vendorCatalog: [],
  };
}

test('createTauriAssistantHooks validates Wiki URLs, navigation, favorites, and market trade events', async () => {
  const opened: Array<{ url: string; target?: string; features?: string }> = [];
  const dispatched: Array<{ type: string; detail: unknown }> = [];
  const navigated: unknown[] = [];

  const prevWindow = globalThis.window;
  const fakeWindow = Object.assign(new EventTarget(), {
    open(url: string, target?: string, features?: string) {
      opened.push({ url, target, features });
      return null;
    },
  });
  fakeWindow.addEventListener('myframe-open-market', evt => {
    dispatched.push({ type: evt.type, detail: (evt as CustomEvent).detail });
  });
  Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true });

  try {
    const hooks = createTauriAssistantHooks({
      accountScope: 'acc-1',
      onNavigate: target => navigated.push(target),
    });

    await assert.rejects(() => hooks.openWikiUrl('javascript:alert(1)'), /unsupported or untrusted/i);
    await assert.rejects(() => hooks.openWikiUrl('https://evil.example.com/wiki/Ash'), /unsupported or untrusted/i);

    await hooks.openWikiUrl('https://wiki.warframe.com/w/Ash');
    assert.equal(opened.length, 1);
    assert.equal(opened[0].url, 'https://wiki.warframe.com/w/Ash');
    assert.equal(opened[0].target, '_blank');
    assert.equal(opened[0].features, 'noopener,noreferrer');

    await assert.rejects(() => hooks.setFavorite('/Lotus/Test/Item', true), /桌面客户端/);

    await hooks.navigateApp({ page: 'market', search: 'Ash' });
    assert.deepEqual(navigated, [{ page: 'market', search: 'Ash' }]);

    await assert.rejects(
      () => hooks.openMarketTrade({ id: '', slug: '', name: '', englishName: '' }),
      /Invalid Warframe\.market trade target/,
    );

    await hooks.openMarketTrade({
      id: '/Lotus/Test/Item',
      slug: 'ash_prime_set',
      name: 'Ash Prime 蓝图',
      englishName: 'Ash Prime Set',
    });
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].type, 'myframe-open-market');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
    }
  }
});

test('buildLiveAssistantContext merges live market rows immutably and handles null snapshots', () => {
  const staticData = emptyStaticData();
  const ctxNull = buildLiveAssistantContext(staticData, null, null, 'zh');
  assert.equal(ctxNull.inventory, null);
  assert.equal(ctxNull.marketPrices.test_item, 50);

  const ctxLive = buildLiveAssistantContext(
    staticData,
    {
      complete: true,
      counts: { '/Lotus/Test/Item': 2 },
      favorites: ['/Lotus/Test/Item'],
      ranks: {},
      helminth: [],
      incarnon: [],
      masteryRank: 30,
      credits: 1_000_000,
    },
    null,
    'en',
    [
      { slug: 'Test_Item', gameRef: '/Lotus/Test/Item', unitPrice: 85 },
      { slug: 'bad_zero', unitPrice: 0 },
    ],
  );
  assert.equal(ctxLive.inventory?.masteryRank, 30);
  assert.equal(ctxLive.marketPrices.test_item, 85);
  assert.equal(ctxLive.marketPrices['/Lotus/Test/Item'], 85);
  assert.equal(ctxLive.marketPrices.bad_zero, undefined);
  // Original staticData.marketPrices must remain unmutated
  assert.equal(staticData.marketPrices.test_item, 50);
});

test('assistantMarketRuntime enforces non-native and session guards cleanly', async () => {
  const session = await fetchAssistantMarketSession();
  assert.deepEqual(session, { connected: false, platform: 'pc' });

  await assert.rejects(
    () => fetchAssistantWfmMyOrders({ connected: false, platform: 'pc' }),
    /尚未登录/,
  );
  await assert.rejects(
    () => fetchAssistantWfmMyOrders({ connected: true, verified: false, accountId: 'acc-1', platform: 'pc' }),
    /尚未完成游戏内验证/,
  );

  const dummyPlan: MarketOrderActionPlan = {
    planId: 'p1',
    createdAt: '2026-11-01T00:00:00Z',
    accountId: 'acc-1',
    ingameName: 'Tenno',
    platform: 'pc',
    sessionGeneration: 1,
    summaryZh: '测试',
    summaryEn: 'Test',
    operations: [],
  };
  await assert.rejects(
    () => executeMarketOrderPlan(dummyPlan, []),
    /桌面客户端/,
  );
});
