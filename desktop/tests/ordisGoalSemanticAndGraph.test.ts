import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMarketSniperSellerBrief,
  createOrdisGoalId,
  evaluateGoalAgainstLiveData,
  serializeGoalTarget,
  type OrdisGoalRecord,
} from '../src/ordisGoalModel.ts';
import {
  CUSTOM_GOAL_LLM_THROTTLE_MS,
  evaluateAndNotifyActiveGoals,
  upsertOrdisGoal,
} from '../src/assistant/goalRuntime.ts';
import {
  ORDIS_UI_SPOTLIGHT_EVENT,
  resolveOrdisSpotlightSelector,
} from '../src/assistant/appCapabilitiesModel.ts';
import { createAppCapabilitiesHooks } from '../src/assistant/appHooksRuntime.ts';
import { DEFAULT_CAPABILITY_REGISTRY } from '../src/assistant/capabilities/index.ts';
import { createDeterministicEvalContext } from './evals/scorer.ts';

const CJK_RE = /[\u4e00-\u9fff]/;

function installMockStorageAndWindow(): {
  events: Array<{ type: string; detail: unknown }>;
  restore: () => void;
} {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };

  const events: Array<{ type: string; detail: unknown }> = [];
  const listeners = new Map<string, Set<(evt: Event) => void>>();
  const mockWindow = {
    location: { search: '', hash: '' },
    addEventListener(type: string, fn: (evt: Event) => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (evt: Event) => void) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt: Event) {
      const detail = (evt as CustomEvent).detail;
      events.push({ type: evt.type, detail });
      for (const fn of listeners.get(evt.type) ?? []) {
        fn(evt);
      }
      return !evt.defaultPrevented;
    },
  };

  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  const prevWindow = (globalThis as { window?: unknown }).window;

  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });

  return {
    events,
    restore: () => {
      if (prevStorage === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        Object.defineProperty(globalThis, 'localStorage', {
          value: prevStorage,
          configurable: true,
          writable: true,
        });
      }
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        Object.defineProperty(globalThis, 'window', {
          value: prevWindow,
          configurable: true,
          writable: true,
        });
      }
    },
  };
}

function makeCustomGoal(
  id: string,
  title: string,
  target: Record<string, unknown> = {},
): OrdisGoalRecord {
  const now = 1_710_000_000_000;
  return {
    id: id || createOrdisGoalId(now),
    title,
    goalType: 'custom',
    targetJson: serializeGoalTarget(target),
    status: 'active',
    progressSummary: '',
    lastCheckedMs: 0,
    lastNotifiedMs: 0,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

test('evaluateGoalAgainstLiveData evaluates semantic custom currency/MR goals (>= and <=)', () => {
  const now = 1_710_050_000_000;
  const collection = {
    masteryRank: 30,
    platinum: 2150,
    credits: 6_500_000,
    endo: 45_000,
    ducats: 1800,
    aya: 24,
  };

  const savePlat = evaluateGoalAgainstLiveData(makeCustomGoal('g-plat', '攒够 2000 白金'), {
    collection,
    nowMs: now,
  });
  assert.equal(savePlat.matched, true);
  assert.equal(savePlat.triggered, true);
  assert.equal(savePlat.completed, true);
  assert.equal(savePlat.shouldNotify, true);
  assert.equal(CJK_RE.test(savePlat.progressSummaryEn), false);

  const lowPlatWarn = evaluateGoalAgainstLiveData(
    makeCustomGoal('g-low-plat', 'Alert me when Platinum drops below 500p'),
    { collection: { platinum: 320 }, nowMs: now },
  );
  assert.equal(lowPlatWarn.matched, true);
  assert.equal(lowPlatWarn.triggered, true);
  assert.equal(lowPlatWarn.completed, false);

  const endoGoal = evaluateGoalAgainstLiveData(makeCustomGoal('g-endo', 'Save 40k Endo for Primed mods'), {
    collection,
    nowMs: now,
  });
  assert.equal(endoGoal.triggered, true);
  assert.equal(endoGoal.targetValue, 40_000);

  const creditsGoal = evaluateGoalAgainstLiveData(makeCustomGoal('g-cred', '攒到 500万星币'), {
    collection,
    nowMs: now,
  });
  assert.equal(creditsGoal.triggered, true);
  assert.equal(creditsGoal.targetValue, 5_000_000);

  const ducatsGoal = evaluateGoalAgainstLiveData(makeCustomGoal('g-ducats', '攒 2000 杜卡德等奸商'), {
    collection,
    nowMs: now,
  });
  assert.equal(ducatsGoal.matched, true);
  assert.equal(ducatsGoal.triggered, false);

  const ayaGoal = evaluateGoalAgainstLiveData(makeCustomGoal('g-aya', '攒够 20 阿耶'), {
    collection,
    nowMs: now,
  });
  assert.equal(ayaGoal.triggered, true);

  const mrGoal = evaluateGoalAgainstLiveData(makeCustomGoal('g-mr', '升到段位 30'), {
    collection,
    nowMs: now,
  });
  assert.equal(mrGoal.triggered, true);
  assert.equal(mrGoal.completed, true);
});

test('evaluateGoalAgainstLiveData evaluates custom live worldSummary and market item price triggers', () => {
  const now = 1_710_060_000_000;

  const cetusDay = evaluateGoalAgainstLiveData(makeCustomGoal('g-cetus', '希图斯入夜提醒我'), {
    worldSummary: { cetusState: 'day' },
    nowMs: now,
  });
  assert.equal(cetusDay.matched, true);
  assert.equal(cetusDay.triggered, false);

  const cetusNight = evaluateGoalAgainstLiveData(makeCustomGoal('g-cetus', '希图斯入夜提醒我'), {
    worldSummary: { cetusState: 'night' },
    nowMs: now,
  });
  assert.equal(cetusNight.matched, true);
  assert.equal(cetusNight.triggered, true);
  assert.equal(cetusNight.shouldNotify, true);

  const baroHit = evaluateGoalAgainstLiveData(makeCustomGoal('g-baro', '虚空商人巴罗来的时候提醒我'), {
    worldSummary: { baroActive: true },
    nowMs: now,
  });
  assert.equal(baroHit.triggered, true);

  const arbHit = evaluateGoalAgainstLiveData(makeCustomGoal('g-arb', '有 S级仲裁 通知我'), {
    worldSummary: { arbitrationTier: 'S', arbitrationNode: 'Seimeni (Ceres)' },
    nowMs: now,
  });
  assert.equal(arbHit.triggered, true);

  const arbMiss = evaluateGoalAgainstLiveData(makeCustomGoal('g-arb', '有 S级仲裁 通知我'), {
    worldSummary: { arbitrationTier: 'C', arbitrationNode: 'Hydron' },
    nowMs: now,
  });
  assert.equal(arbMiss.triggered, false);

  const customPriceHit = evaluateGoalAgainstLiveData(
    makeCustomGoal('g-wisp-price', 'Wisp Prime 套装跌到 65p 以下提醒我'),
    {
      marketRows: [
        {
          slug: 'wisp_prime_set',
          i18n: {
            en: { name: 'Wisp Prime Set' },
            'zh-hans': { name: 'Wisp Prime 套装' },
          },
          sellMin: 58,
          avg48h: 68,
        },
      ],
      nowMs: now,
    },
  );
  assert.equal(customPriceHit.matched, true);
  assert.equal(customPriceHit.triggered, true);
  assert.equal(customPriceHit.currentValue, 58);
  assert.equal(customPriceHit.targetValue, 65);
});

test('buildMarketSniperSellerBrief filters offline & >=1.5x overpriced traps, sorts by Plat then reputation/ingame, and builds whisper', () => {
  const brief = buildMarketSniperSellerBrief({
    itemName: 'Wisp Prime Set',
    maxPlat: 70,
    referencePrice: 40,
    orders: [
      { ingameName: 'OfflineCheapest', platinum: 30, quantity: 1, status: 'offline', reputation: 99 },
      { ingameName: 'ScamTrap', platinum: 65, quantity: 1, status: 'ingame', reputation: 50 }, // 65 / 40 = 1.625x >= 1.5x -> rejected!
      { ingameName: 'LowRepSeller', platinum: 45, quantity: 1, status: 'online', reputation: 2 },
      { ingameName: 'TrustedTenno', platinum: 45, quantity: 2, status: 'ingame', reputation: 48 },
      { ingameName: 'HigherPriceTenno', platinum: 50, quantity: 1, status: 'ingame', reputation: 120 },
    ],
  });

  assert.equal(brief.matched, true);
  assert.equal(brief.offlineExcludedCount, 1);
  assert.equal(brief.overpricedRejectedCount, 1);
  assert.ok(brief.bestSeller);
  assert.equal(brief.bestSeller.ingameName, 'TrustedTenno');
  assert.equal(brief.bestSeller.platinum, 45);
  assert.equal(
    brief.whisper,
    '/w TrustedTenno Hi! I want to buy: "Wisp Prime Set" for 45 platinum. (warframe.market)',
  );
  assert.equal(CJK_RE.test(brief.summaryEn), false);
});

test('goalRuntime passes worldSummary and enforces 15-minute throttle on customGoalEvaluatorLlm', async () => {
  const env = installMockStorageAndWindow();
  try {
    const scope = 'acct-goal-llm';
    const worldGoal = await upsertOrdisGoal({
      accountScope: scope,
      title: 'Cetus night Eidolon reminder',
      goalType: 'custom',
    });
    const complexGoal = await upsertOrdisGoal({
      accountScope: scope,
      title: 'Remind me once my Eidolon kit looks ready for solo 5x3',
      goalType: 'custom',
    });

    let llmCalls = 0;
    const t0 = 1_710_100_000_000;

    // 1st check at t0: worldGoal triggers deterministically; complexGoal calls LLM once (returns false)
    const run1 = await evaluateAndNotifyActiveGoals({
      accountScope: scope,
      worldSummary: { cetusState: 'night' },
      lang: 'en',
      nowMs: t0,
      customGoalEvaluatorLlm: async goals => {
        llmCalls += 1;
        assert.equal(goals.length, 1);
        assert.equal(goals[0].id, complexGoal.id);
        return {
          [complexGoal.id]: {
            triggered: false,
            summaryZh: '配卡尚未齐备',
            summaryEn: 'Kit still missing Rank 5 Arcane Nullifier',
          },
        };
      },
    });
    assert.equal(llmCalls, 1);
    assert.equal(run1.triggered.length, 1);
    assert.equal(run1.triggered[0].goal.id, worldGoal.id);

    // 2nd check 5 minutes later (< 15 min throttle): LLM must NOT be called again
    await evaluateAndNotifyActiveGoals({
      accountScope: scope,
      worldSummary: { cetusState: 'day' },
      lang: 'en',
      nowMs: t0 + 5 * 60_000,
      customGoalEvaluatorLlm: async () => {
        llmCalls += 1;
        return {};
      },
    });
    assert.equal(llmCalls, 1);

    // 3rd check after 15-minute throttle expires: LLM runs and triggers completion
    const run3 = await evaluateAndNotifyActiveGoals({
      accountScope: scope,
      worldSummary: { cetusState: 'day' },
      lang: 'en',
      nowMs: t0 + CUSTOM_GOAL_LLM_THROTTLE_MS + 1_000,
      customGoalEvaluatorLlm: async () => {
        llmCalls += 1;
        return {
          [complexGoal.id]: {
            triggered: true,
            completed: true,
            summaryZh: '5x3 装备已齐备！',
            summaryEn: 'Solo 5x3 kit is fully ready!',
          },
        };
      },
    });
    assert.equal(llmCalls, 2);
    assert.equal(run3.triggered.length, 1);
    assert.equal(run3.triggered[0].goal.id, complexGoal.id);
    assert.equal(run3.triggered[0].goal.status, 'completed');
  } finally {
    env.restore();
  }
});

test('core.resolve_wiki enriches articleSummary & articleSections and app_control dispatches ORDIS_UI_SPOTLIGHT_EVENT', async () => {
  const env = installMockStorageAndWindow();
  try {
    const invokeCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    const capHooks = createAppCapabilitiesHooks({
      accountScope: 'acct-ui',
      forceNative: true,
      invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
        invokeCalls.push({ cmd, args });
        if (cmd === 'fetch_wiki_article_summary') {
          return {
            url: String(args?.url ?? ''),
            title: 'Condition Overload',
            summary: 'Condition Overload grants +80% melee damage per unique status type affecting the target.',
            sections: ['Mechanics', 'Notes'],
            sourceHost: 'wiki.warframe.com',
          } as T;
        }
        return {} as T;
      },
      emitImpl: async () => {},
    });

    const evalCtx = createDeterministicEvalContext();
    const wikiDesc = DEFAULT_CAPABILITY_REGISTRY.getByToolName('resolve_wiki')!;
    const firstCatalogItem = evalCtx.catalog[0];
    const wikiRes = await wikiDesc.execute!(
      {
        assistantCtx: evalCtx,
        lang: 'en',
        en: true,
        hooks: { capabilities: capHooks },
      },
      {
        ...(firstCatalogItem ? { itemId: firstCatalogItem.id } : { query: 'Mesa Prime' }),
        lang: 'en',
        includeSummary: true,
      },
    );
    assert.equal(wikiRes.fullResult.ok, true);
    if (wikiRes.fullResult.ok) {
      const data = wikiRes.fullResult.data as Record<string, unknown>;
      assert.match(String(data.articleSummary ?? ''), /Condition Overload/);
      assert.deepEqual(data.articleSections, ['Mechanics', 'Notes']);
    }
    assert.ok(invokeCalls.some(c => c.cmd === 'fetch_wiki_article_summary'));

    // Visual UI Spotlight Co-Pilot via highlight_ui and navigate + spotlightTarget
    assert.equal(
      resolveOrdisSpotlightSelector('sync-btn'),
      '[data-ordis-target="sync-btn"], [data-page="sync-btn"], #sync-btn',
    );
    const appControlDesc = DEFAULT_CAPABILITY_REGISTRY.getByToolName('app_control')!;
    let navigatedPage = '';
    const spotRes = await appControlDesc.execute!(
      {
        assistantCtx: evalCtx,
        lang: 'en',
        en: true,
        hooks: {
          capabilities: capHooks,
          navigateApp: ({ page }) => {
            navigatedPage = page;
          },
        },
      },
      {
        kind: 'highlight_ui',
        page: 'market',
        spotlightTarget: 'sync-orders-btn',
        spotlightLabel: 'Click here to sync WFM listings',
      },
    );
    assert.equal(spotRes.fullResult.ok, true);
    assert.equal(navigatedPage, 'market');
    const spotlightEvt = env.events.find(e => e.type === ORDIS_UI_SPOTLIGHT_EVENT);
    assert.ok(spotlightEvt);
    const detail = spotlightEvt.detail as Record<string, unknown>;
    assert.equal(detail.page, 'market');
    assert.equal(detail.durationMs, 6500);
    assert.equal(detail.labelEn, 'Click here to sync WFM listings');
    assert.match(String(detail.targetSelector), /data-ordis-target="sync-orders-btn"/);

    // Navigate with embedded spotlightTarget also triggers spotlight event
    env.events.length = 0;
    const navSpotRes = await appControlDesc.execute!(
      {
        assistantCtx: evalCtx,
        lang: 'en',
        en: true,
        hooks: {
          capabilities: capHooks,
          navigateApp: ({ page }) => {
            navigatedPage = page;
          },
        },
      },
      {
        kind: 'navigate',
        page: 'rivens',
        spotlightTarget: '[data-ordis-target="riven-grade-filter"]',
        spotlightLabel: 'Filter S-grade Rivens here',
      },
    );
    assert.equal(navSpotRes.fullResult.ok, true);
    assert.equal(navigatedPage, 'rivens');
    assert.ok(env.events.some(e => e.type === ORDIS_UI_SPOTLIGHT_EVENT));
  } finally {
    env.restore();
  }
});
