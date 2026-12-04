import test from 'node:test';
import assert from 'node:assert/strict';
import { createAppCapabilitiesHooks } from '../src/assistant/appHooksRuntime.ts';
import { RivenMonitorEngine, rivenMonitorScope } from '../src/rivenMonitorModel.ts';

function withMockWindowAndStorage<T>(
  fn: (env: { store: Map<string, string>; events: string[] }) => Promise<T> | T,
): Promise<T> {
  const store = new Map<string, string>();
  const events: string[] = [];
  const mockStorage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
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
  } as Storage;

  const mockWindow = {
    dispatchEvent(ev: Event) {
      events.push(ev.type);
      return true;
    },
  } as unknown as Window;

  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  const prevWindow = (globalThis as { window?: Window }).window;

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

  return Promise.resolve()
    .then(() => fn({ store, events }))
    .finally(() => {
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
        delete (globalThis as { window?: Window }).window;
      } else {
        Object.defineProperty(globalThis, 'window', {
          value: prevWindow,
          configurable: true,
          writable: true,
        });
      }
    });
}

test('alertsAction and update_alert_subscriptions read world.subscriptions and preserve existing settings', async () => {
  const existingSubscriptions = {
    fissures: [{ tier: 'Omnia', steelPath: true }],
    arbitrations: [{ faction: 'Infested' }],
    cycles: [{ id: 'cetus', state: 'night' }],
    rewards: [{ item: 'Forma' }],
    bounties: [{ syndicate: 'Ostrons', reward: 'Aya' }],
    delivery: { desktop: true, webhookEnabled: true },
  };
  let savedPayload: Record<string, unknown> | null = null;

  const hooks = createAppCapabilitiesHooks({
    accountScope: 'acct-v1-test',
    forceNative: true,
    invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      if (cmd === 'world_status') {
        return { subscriptions: existingSubscriptions } as T;
      }
      if (cmd === 'world_set_subscriptions') {
        savedPayload = (args?.settings ?? null) as Record<string, unknown> | null;
        return {} as T;
      }
      throw new Error(`Unexpected command: ${cmd}`);
    },
  });

  const listed = (await hooks.alertsAction!({
    domain: 'world_subscriptions',
    action: 'list',
  })) as { domain: string; subscriptions: unknown };
  assert.equal(listed.domain, 'world_subscriptions');
  assert.deepEqual(listed.subscriptions, existingSubscriptions);

  const res = await hooks.executeAppProposalOp!({
    opId: 'op-1',
    kind: 'update_alert_subscriptions',
    risk: 'config',
    label: 'Update alerts',
    summary: 'Add cycle alert',
    payload: {
      domain: 'world_subscriptions',
      patch: { cycles: [{ id: 'cetus', state: 'night' }, { id: 'cambion', state: 'fass' }] },
    },
    warnings: [],
  });

  assert.equal(res.ok, true);
  assert.ok(savedPayload, 'world_set_subscriptions must be invoked');
  assert.deepEqual(savedPayload!.fissures, existingSubscriptions.fissures);
  assert.deepEqual(savedPayload!.arbitrations, existingSubscriptions.arbitrations);
  assert.deepEqual(savedPayload!.bounties, existingSubscriptions.bounties);
  assert.deepEqual(savedPayload!.delivery, existingSubscriptions.delivery);
  assert.deepEqual(savedPayload!.cycles, [
    { id: 'cetus', state: 'night' },
    { id: 'cambion', state: 'fass' },
  ]);
});

test('update_alert_subscriptions fails closed when world.subscriptions is missing or invalid', async () => {
  let setCalled = false;
  const hooks = createAppCapabilitiesHooks({
    accountScope: 'acct-v1-test',
    forceNative: true,
    invokeImpl: async <T>(cmd: string): Promise<T> => {
      if (cmd === 'world_status') {
        return { stale: false } as T;
      }
      if (cmd === 'world_set_subscriptions') {
        setCalled = true;
        return {} as T;
      }
      throw new Error(`Unexpected command: ${cmd}`);
    },
  });

  const res = await hooks.executeAppProposalOp!({
    opId: 'op-fail-closed',
    kind: 'update_alert_subscriptions',
    risk: 'config',
    label: 'Update alerts',
    summary: 'Patch',
    payload: { domain: 'world_subscriptions', patch: { cycles: [] } },
    warnings: [],
  });

  assert.equal(res.ok, false);
  assert.equal(setCalled, false, 'Must NEVER invoke world_set_subscriptions when existing subscriptions cannot be read');
});

test('readRivenComps maps WFM slugs via alecaRivenTag into 3-key attrs and 6-key filters matching Rust riven_similar', async () => {
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const hooks = createAppCapabilitiesHooks({
    accountScope: 'acct-v1-test',
    forceNative: true,
    invokeImpl: async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      calls.push({ cmd, args });
      if (cmd === 'riven_similar') return [] as T;
      if (cmd === 'riven_history') return { points: [] } as T;
      throw new Error(`Unexpected command: ${cmd}`);
    },
  });

  // Gun riven with positive, negative, duplicate, and unknown slugs
  await hooks.readRivenComps!({
    weaponSlug: 'torid',
    positiveStats: ['critical_chance', 'critical_damage', 'base_damage_/_melee_damage', 'unknown_stat_xyz', 'critical_chance'],
    negativeStats: ['zoom'],
  });

  const gunSimilar = calls.find(c => c.cmd === 'riven_similar');
  assert.ok(gunSimilar?.args);
  assert.equal(gunSimilar!.args!.weaponSlug, 'torid');
  assert.deepEqual(gunSimilar!.args!.attrs, [
    { name: 'WeaponCritChanceMod', positive: true, required: true },
    { name: 'WeaponCritDamageMod', positive: true, required: true },
    { name: 'WeaponDamageAmountMod', positive: true, required: true },
    { name: 'WeaponZoomFovMod', positive: false, required: true },
  ]);
  for (const attr of gunSimilar!.args!.attrs as Record<string, unknown>[]) {
    assert.equal(Object.keys(attr).length, 3);
  }
  assert.deepEqual(gunSimilar!.args!.filters, {
    minPrice: 0,
    maxPrice: 10_000_000,
    minSimilarity: 0,
    minRerolls: 0,
    maxRerolls: 10_000_000,
    negativeRequired: true,
  });
  assert.equal(Object.keys(gunSimilar!.args!.filters as Record<string, unknown>).length, 6);

  // Melee riven detects melee-only stat and uses WeaponMeleeDamageMod
  calls.length = 0;
  await hooks.readRivenComps!({
    weaponSlug: 'glaive',
    positiveStats: ['base_damage_/_melee_damage', 'range'],
    negativeStats: ['not_a_real_stat'],
  });
  const meleeSimilar = calls.find(c => c.cmd === 'riven_similar');
  assert.deepEqual(meleeSimilar!.args!.attrs, [
    { name: 'WeaponMeleeDamageMod', positive: true, required: true },
    { name: 'WeaponMeleeRangeIncMod', positive: true, required: true },
  ]);
  assert.equal((meleeSimilar!.args!.filters as { negativeRequired: boolean }).negativeRequired, false);
});

test('riven_sniper routes list/update through RivenMonitorEngine without touching myframe.riven.wanted', async () => {
  await withMockWindowAndStorage(async ({ store, events }) => {
    const finderDraft = JSON.stringify({ weaponSlug: 'rubico', required: ['multishot'] });
    store.set('myframe.riven.wanted', finderDraft);

    const monitor = new RivenMonitorEngine(
      globalThis.localStorage,
      async () => [],
      () => {
        globalThis.window.dispatchEvent(new Event('myframe-riven-monitor-changed'));
      },
    );

    const hooks = createAppCapabilitiesHooks({
      accountScope: 'acct-v1-test',
      forceNative: true,
      getRivenMonitorEngine: () => monitor,
    });

    // Unsigned-in market session -> update fails closed
    const failRes = await hooks.executeAppProposalOp!({
      opId: 'op-sniper-0',
      kind: 'update_riven_snipers',
      risk: 'config',
      targetId: 'riven_sniper',
      label: 'Update sniper',
      summary: 'Add Torid sniper',
      payload: {
        domain: 'riven_sniper',
        patch: { id: 'sniper-torid', name: 'Torid CC CD', weaponSlug: 'torid', required: ['critical_chance'], maxPrice: 600 },
      },
      warnings: [],
    });
    assert.equal(failRes.ok, false);
    assert.equal(store.get('myframe.riven.wanted'), finderDraft);

    // Sign in scope
    const scope = rivenMonitorScope('TennoOne', 'pc')!;
    monitor.setScope(scope);
    events.length = 0;

    // Save rule via update_riven_snipers
    const addRes = await hooks.executeAppProposalOp!({
      opId: 'op-sniper-1',
      kind: 'update_riven_snipers',
      risk: 'config',
      targetId: 'riven_sniper',
      label: 'Update sniper',
      summary: 'Add Torid sniper',
      payload: {
        domain: 'riven_sniper',
        patch: {
          id: 'sniper-torid',
          name: 'Torid CC CD',
          weaponSlug: 'torid',
          required: ['critical_chance', 'critical_damage'],
          maxPrice: 600,
          intervalSeconds: 180,
          notifySystem: true,
        },
      },
      warnings: [],
    });
    assert.equal(addRes.ok, true);
    assert.ok(events.includes('myframe-riven-monitor-changed'));
    assert.equal(store.get('myframe.riven.wanted'), finderDraft, 'Riven Finder draft key must stay untouched');
    assert.ok(store.has(`myframe.riven.monitor.v1:${scope}`), 'Must persist to scoped monitor storage key');

    // List reads from RivenMonitorEngine
    const listed = (await hooks.alertsAction!({
      domain: 'riven_sniper',
      action: 'list',
    })) as { configs: Array<{ id: string; enabled: boolean; wanted: { weaponSlug: string; maxPrice: number | null } }> };
    assert.equal(listed.configs.length, 1);
    assert.equal(listed.configs[0].id, 'sniper-torid');
    assert.equal(listed.configs[0].enabled, true);
    assert.equal(listed.configs[0].wanted.weaponSlug, 'torid');
    assert.equal(listed.configs[0].wanted.maxPrice, 600);

    // Toggle rule
    const toggleRes = await hooks.executeAppProposalOp!({
      opId: 'op-sniper-2',
      kind: 'update_riven_snipers',
      risk: 'config',
      targetId: 'riven_sniper',
      label: 'Toggle sniper',
      summary: 'Pause Torid sniper',
      payload: { domain: 'riven_sniper', patch: { action: 'toggle', id: 'sniper-torid' } },
      warnings: [],
    });
    assert.equal(toggleRes.ok, true);
    assert.equal(monitor.getSnapshot().data.configs[0].enabled, false);

    // Remove rule
    const removeRes = await hooks.executeAppProposalOp!({
      opId: 'op-sniper-3',
      kind: 'update_riven_snipers',
      risk: 'config',
      targetId: 'riven_sniper',
      label: 'Remove sniper',
      summary: 'Delete Torid sniper',
      payload: { domain: 'riven_sniper', patch: { action: 'remove', id: 'sniper-torid' } },
      warnings: [],
    });
    assert.equal(removeRes.ok, true);
    assert.equal(monitor.getSnapshot().data.configs.length, 0);
    assert.equal(store.get('myframe.riven.wanted'), finderDraft);
  });
});

test('confirm_trade dispatches trades-updated and switchAccount dispatches full account/collection/trades events', async () => {
  await withMockWindowAndStorage(async ({ events }) => {
    const hooks = createAppCapabilitiesHooks({
      accountScope: 'acct-v1-a',
      forceNative: true,
      invokeImpl: async <T>(cmd: string): Promise<T> => {
        if (cmd === 'confirm_trade') return {} as T;
        if (cmd === 'select_account') return { ok: true } as T;
        throw new Error(`Unexpected command: ${cmd}`);
      },
    });

    const tradeRes = await hooks.executeAppProposalOp!({
      opId: 'op-trade-1',
      kind: 'confirm_trade',
      risk: 'config',
      label: 'Confirm trade',
      summary: 'Record sale',
      payload: { trade: { platinum: 120 } },
      warnings: [],
    });
    assert.equal(tradeRes.ok, true);
    assert.deepEqual(events, ['trades-updated']);

    events.length = 0;
    const switchRes = await hooks.switchAccount!('acct-v1-b');
    assert.equal(switchRes.switchedTo, 'acct-v1-b');
    assert.deepEqual(events, [
      'myframe-account-changed',
      'myframe-collection-updated',
      'trades-updated',
    ]);
  });
});
