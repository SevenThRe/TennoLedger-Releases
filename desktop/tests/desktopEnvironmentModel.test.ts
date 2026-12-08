import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendCompanionUtterance,
  detectClipboardCompanionHint,
  evaluateAfkPresenceTransition,
  parseDesktopEnvironmentPrefs,
  serializeDesktopEnvironmentPrefs,
} from '../src/desktopEnvironmentModel.ts';
import {
  evaluateInnerMonologueCandidate,
  extractSearchTerms,
} from '../src/ordisInnerMonologueModel.ts';
import { generateProactiveOrdisLine } from '../src/ordisInnerMonologueRuntime.ts';
import { evaluateInterruptibility } from '../src/ordisInterruptibilityModel.ts';
import { defaultAssistantConfig } from '../src/assistantConfigModel.ts';

test('parseDesktopEnvironmentPrefs and serializeDesktopEnvironmentPrefs round-trip 4 grouped switches cleanly', () => {
  const def = parseDesktopEnvironmentPrefs(null, 'warframe_only');
  assert.equal(def.windowAndPresence, true);
  assert.equal(def.mediaAndBeatSync, false);
  assert.equal(def.visionConsent, 'warframe_only');
  assert.equal(def.clipboardAssist, false);

  const custom = {
    windowAndPresence: false,
    mediaAndBeatSync: true,
    visionConsent: 'active_window' as const,
    clipboardAssist: true,
  };
  const roundTripped = parseDesktopEnvironmentPrefs(serializeDesktopEnvironmentPrefs(custom));
  assert.deepEqual(roundTripped, custom);
});

test('appendCompanionUtterance deduplicates rapid repeats within 15s and bounds ring size', () => {
  let list = appendCompanionUtterance([], {
    id: 'u1',
    kind: 'foundry',
    text: '  铸造厂完工：Wisp Prime  ',
    atMs: 10_000,
  });
  assert.equal(list.length, 1);
  assert.equal(list[0].text, '铸造厂完工：Wisp Prime');

  list = appendCompanionUtterance(list, {
    id: 'u2',
    kind: 'foundry',
    text: '铸造厂完工：Wisp Prime',
    atMs: 18_000,
  });
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'u2');

  for (let i = 0; i < 10; i += 1) {
    list = appendCompanionUtterance(
      list,
      { id: `extra-${i}`, kind: 'pun', text: `Line ${i}`, atMs: 40_000 + i * 20_000 },
      8,
    );
  }
  assert.equal(list.length, 8);
});

test('evaluateAfkPresenceTransition enters calm doze at >=5m OS idle and triggers welcome-back only after >=15m AFK', () => {
  const t0 = 1_700_000_000_000;
  const active = evaluateAfkPresenceTransition({
    prevIsAfk: false,
    prevAfkStartedAtMs: null,
    osIdleMs: 120_000,
    nowMs: t0,
  });
  assert.equal(active.isAfk, false);
  assert.equal(active.shouldDoze, false);
  assert.equal(active.returnedAfterMs, null);

  const dozing = evaluateAfkPresenceTransition({
    prevIsAfk: false,
    prevAfkStartedAtMs: null,
    osIdleMs: 6 * 60_000,
    nowMs: t0 + 6 * 60_000,
  });
  assert.equal(dozing.isAfk, true);
  assert.equal(dozing.shouldDoze, true);
  assert.equal(dozing.afkStartedAtMs, t0);

  const shortReturn = evaluateAfkPresenceTransition({
    prevIsAfk: true,
    prevAfkStartedAtMs: dozing.afkStartedAtMs,
    osIdleMs: 500,
    nowMs: t0 + 8 * 60_000,
  });
  assert.equal(shortReturn.isAfk, false);
  assert.equal(shortReturn.shouldDoze, false);
  assert.equal(shortReturn.returnedAfterMs, null);

  const longReturn = evaluateAfkPresenceTransition({
    prevIsAfk: true,
    prevAfkStartedAtMs: dozing.afkStartedAtMs,
    osIdleMs: 400,
    nowMs: t0 + 20 * 60_000,
  });
  assert.equal(longReturn.isAfk, false);
  assert.equal(longReturn.shouldDoze, false);
  assert.equal(longReturn.returnedAfterMs, 20 * 60_000);

  const delayedPollReturn = evaluateAfkPresenceTransition({
    prevIsAfk: true,
    prevAfkStartedAtMs: dozing.afkStartedAtMs,
    osIdleMs: 16_000,
    nowMs: t0 + 20 * 60_000,
  });
  assert.equal(delayedPollReturn.isAfk, false);
  assert.equal(delayedPollReturn.returnedAfterMs, 20 * 60_000);
});

test('detectClipboardCompanionHint detects WFM whispers and build snippets while rejecting secrets', () => {
  const buy = detectClipboardCompanionHint(
    '/w TennoPrime Hi! I want to buy: "Glaive Prime Set" for 260 platinum. (warframe.market)',
  );
  assert.ok(buy);
  assert.equal(buy.kind, 'wfm_whisper');
  assert.equal(buy.itemName, 'Glaive Prime Set');
  assert.equal(buy.platinum, 260);
  assert.equal(buy.player, 'TennoPrime');

  const build = detectClipboardCompanionHint(
    'Galvanized Chamber, Critical Delay, Vital Sense, Primed Cryo Rounds, Malignant Force, Hunter Munitions',
  );
  assert.ok(build);
  assert.equal(build.kind, 'build_snippet');

  const secret = detectClipboardCompanionHint(
    '/w Tenno Hi! I want to buy: "Item" for 50 platinum sk-proj1234567890abcdefghijkl',
  );
  assert.equal(secret, null);
});

test('Inner Monologue CJK bigrams match unspaced Chinese memories and LLM output splits glitch spans cleanly', async () => {
  const nowMs = 1_700_000_000_000;
  const cand = {
    id: 'c-zh-1',
    kind: 'foundry_ready' as const,
    priority: 'normal' as const,
    title: '铸造厂完工',
    detail: '毒妈机体已经打造完毕',
    createdAtMs: nowMs,
  };
  const terms = extractSearchTerms(cand);
  assert.ok(terms.includes('毒妈'));
  assert.ok(terms.includes('机体'));

  const verdict = evaluateInnerMonologueCandidate({
    candidate: cand,
    interruptibility: evaluateInterruptibility({
      desktop: null,
      missionPhase: 'orbiter',
      priority: 'normal',
      userBusyInUi: false,
    }),
    memories: [
      {
        id: 'mem-saryn',
        category: 'playstyle',
        content: '指挥官目前主玩毒妈刷钢铁之路',
        importance: 4,
        pinned: false,
        source: 'manual',
        createdAtMs: nowMs - 5000,
        updatedAtMs: nowMs - 5000,
        lastUsedAtMs: nowMs - 5000,
      },
    ],
    nowMs,
  });
  assert.equal(verdict.matchedMemory?.id, 'mem-saryn');

  const realized = await generateProactiveOrdisLine({
    candidate: cand,
    lang: 'zh',
    config: {
      ...defaultAssistantConfig(),
      proactiveLlmEnabled: true,
      fastModelId: 'deepseek-chat',
    },
    hasSavedKey: true,
    inlineApiKey: 'test-key-xyz',
    generateTextImpl: (async () => ({
      text: '铸造厂叮的一声——【总算不用看半成品积灰了】——毒妈机体请签收！',
    })) as never,
  });
  assert.equal(realized.usedLlm, true);
  assert.equal(realized.quip.text, '铸造厂叮的一声——');
  assert.equal(realized.quip.glitchText, '【总算不用看半成品积灰了】');
  assert.equal(realized.quip.afterGlitchText, '——毒妈机体请签收！');
});
