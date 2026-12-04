import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMemoryConsolidationOps,
  consolidateMemoryCandidates,
  containsSensitiveSecret,
  extractMemoryEntitiesAndRelations,
  extractTurnMemoryCandidates,
  formatMemoryBlockForPrompt,
  formatMemoryPromptBlock,
  isCoreMemoryTopicKey,
  normalizeMemoryCategory,
  normalizeMemoryContent,
  normalizeMemoryImportance,
  parseLlmConsolidationJson,
  pruneStaleAutoMemories,
  rankMemoriesHybridLocal,
  selectRelevantMemories,
  type OrdisMemoryEntry,
} from '../src/assistant/memoryModel.ts';
import { DEFAULT_CAPABILITY_REGISTRY } from '../src/assistant/capabilities/index.ts';
import {
  clearAutoLearnedOrdisMemories,
  getOrdisAutoLearnEnabled,
  listOrdisMemories,
  listOrdisRecentQueries,
  normalizeRawMemory,
  runPostTurnMemoryConsolidation,
  searchOrdisMemoriesHybrid,
  setOrdisAutoLearnEnabled,
  upsertOrdisMemory,
} from '../src/assistant/memoryRuntime.ts';
import { consolidateCompletedOrdisTurn } from '../src/assistant/useOrdisChatRuntime.ts';

const CJK_RE = /[\u3400-\u9fff]/;

function makeMem(
  id: string,
  content: string,
  opts: Partial<OrdisMemoryEntry> = {},
): OrdisMemoryEntry {
  return {
    id,
    ...(opts.accountScope ? { accountScope: opts.accountScope } : {}),
    category: opts.category ?? 'fact',
    content,
    importance: opts.importance ?? 3,
    pinned: opts.pinned ?? false,
    source: opts.source ?? 'manual',
    ...(opts.topicKey ? { topicKey: opts.topicKey } : {}),
    ...(opts.confidence !== undefined ? { confidence: opts.confidence } : {}),
    ...(opts.seenCount !== undefined ? { seenCount: opts.seenCount } : {}),
    createdAtMs: opts.createdAtMs ?? 1_700_000_000_000,
    updatedAtMs: opts.updatedAtMs ?? 1_700_000_000_000,
    lastUsedAtMs: opts.lastUsedAtMs ?? 1_700_000_000_000,
  };
}

function installMockLocalStorage(): () => void {
  const store = new Map<string, string>();
  const mock: Storage = {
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
  const prev = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: mock,
    configurable: true,
    writable: true,
  });
  return () => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: prev,
      configurable: true,
      writable: true,
    });
  };
}

test('memory normalization sanitizes categories, whitespace, and importance bounds', () => {
  assert.equal(normalizeMemoryCategory('PREFERENCE'), 'preference');
  assert.equal(normalizeMemoryCategory('unknown-kind'), 'fact');
  assert.equal(normalizeMemoryImportance(99), 5);
  assert.equal(normalizeMemoryImportance(-3), 1);
  assert.equal(normalizeMemoryImportance('bad'), 3);
  assert.equal(
    normalizeMemoryContent('  Torid\t紫卡 \n 目标\r\n刷取  '),
    'Torid 紫卡 目标 刷取',
  );
});

test('selectRelevantMemories prioritizes pinned entries, query overlap, and importance', () => {
  const now = 1_700_050_000_000;
  const entries: OrdisMemoryEntry[] = [
    makeMem('m1', '日常主要用 Gauss Prime 跑捕获', { category: 'playstyle', importance: 3, updatedAtMs: now - 10_000 }),
    makeMem('m2', '当前目标是凑齐 Mesa Prime 系统蓝图', { category: 'goal', importance: 4, updatedAtMs: now - 20_000 }),
    makeMem('m3', '始终置顶：不在 20p 以下贱卖稀有 Mod', { category: 'preference', pinned: true, importance: 5, updatedAtMs: now - 500_000 }),
    makeMem('m4', '喜欢打仲裁生存攒生息精华', { category: 'playstyle', importance: 3, updatedAtMs: now - 5_000 }),
  ];

  const picked = selectRelevantMemories(entries, '帮我看看 Mesa Prime 遗物还差什么', 2, now);
  assert.equal(picked.length, 2);
  assert.equal(picked[0].id, 'm3');
  assert.equal(picked[1].id, 'm2');

  const blockZh = formatMemoryBlockForPrompt(picked, 'zh');
  assert.match(blockZh, /\[偏好\] ★/);
  assert.match(blockZh, /Mesa Prime/);

  const blockEn = formatMemoryBlockForPrompt(picked, 'en', 40);
  assert.ok(blockEn.length <= 40);
});

test('extractTurnMemoryCandidates extracts durable ZH/EN preferences & goals and rejects lookups', () => {
  const zhCandidates = extractTurnMemoryCandidates(
    '我主玩 Mesa Prime。我当前目标是凑齐 Torid 灵化适配器。Mesa Prime 现在市场多少钱？',
    'Mesa Prime 目前市场均价约 75p。',
    'zh',
  );
  assert.equal(zhCandidates.length, 2);
  assert.equal(zhCandidates[0].topicKey, 'main_frame');
  assert.match(zhCandidates[0].content, /Mesa Prime/);
  assert.equal(zhCandidates[1].category, 'goal');
  assert.match(zhCandidates[1].content, /Torid/);

  const enCandidates = extractTurnMemoryCandidates(
    'I main Mesa Prime. My goal is to farm Arcane Energize. How much is Gauss Prime right now?',
    'Gauss Prime set is around 55p.',
    'en',
  );
  assert.equal(enCandidates.length, 2);
  assert.equal(enCandidates[0].topicKey, 'main_frame');
  assert.match(enCandidates[0].content, /Mesa Prime/);
  assert.equal(enCandidates[1].category, 'goal');
  assert.match(enCandidates[1].content, /Arcane Energize/);

  // Pure one-off lookup yields zero candidates
  assert.deepEqual(
    extractTurnMemoryCandidates('帮我查一下今天突击奖励是什么？', '今天突击奖励如下', 'zh'),
    [],
  );
  assert.deepEqual(
    extractTurnMemoryCandidates('What is the price of Glaive Prime?', 'Around 200p.', 'en'),
    [],
  );
});

test('consolidateMemoryCandidates handles ADD, exclusive topicKey UPDATE (Mesa -> Gauss), and NOOP', () => {
  const t0 = 1_700_000_000_000;
  const t1 = t0 + 3_600_000;
  const t2 = t1 + 10_000;

  // 1. Novel fact -> ADD
  const addCandidates = extractTurnMemoryCandidates('我主玩 Mesa Prime', '', 'zh');
  const addOps = consolidateMemoryCandidates([], addCandidates, t0);
  assert.equal(addOps.length, 1);
  assert.equal(addOps[0].action, 'ADD');
  assert.equal(addOps[0].topicKey, 'main_frame');

  const afterAdd = applyMemoryConsolidationOps([], addOps, t0, 'acct-a');
  assert.equal(afterAdd.length, 1);
  assert.equal(afterAdd[0].source, 'auto_extracted');
  assert.equal(afterAdd[0].seenCount, 1);

  // 2. Contradiction on same exclusive topicKey -> UPDATE replacing Mesa with Gauss (no duplicate!)
  const switchCandidates = extractTurnMemoryCandidates('最近改玩 Gauss Prime 了', '', 'zh');
  const switchOps = consolidateMemoryCandidates(afterAdd, switchCandidates, t1);
  assert.equal(switchOps.length, 1);
  assert.equal(switchOps[0].action, 'UPDATE');
  assert.equal(switchOps[0].targetId, afterAdd[0].id);
  assert.match(switchOps[0].content, /Gauss Prime/);

  const afterSwitch = applyMemoryConsolidationOps(afterAdd, switchOps, t1, 'acct-a');
  assert.equal(afterSwitch.length, 1);
  assert.equal(afterSwitch[0].id, afterAdd[0].id);
  assert.match(afterSwitch[0].content, /Gauss Prime/);
  assert.equal(afterSwitch[0].seenCount, 2);

  // 3. Repeating identical fact immediately -> NOOP
  const repeatCandidates = extractTurnMemoryCandidates('我主玩 Gauss Prime', '', 'zh');
  const repeatOps = consolidateMemoryCandidates(afterSwitch, repeatCandidates, t2);
  assert.equal(repeatOps.length, 1);
  assert.equal(repeatOps[0].action, 'NOOP');
  assert.equal(repeatOps[0].reason, 'already_identical');
});

test('consolidateMemoryCandidates handles English preference switch & reinforcement', () => {
  const t0 = 1_700_000_000_000;
  const existing: OrdisMemoryEntry[] = [
    makeMem('m-frame', 'Mains Mesa Prime', {
      category: 'playstyle',
      topicKey: 'main_frame',
      source: 'auto_extracted',
      confidence: 0.72,
      seenCount: 1,
      updatedAtMs: t0,
    }),
  ];

  // Switch Mesa -> Gauss
  const switchCands = extractTurnMemoryCandidates('I switched to maining Gauss Prime', '', 'en');
  const ops = consolidateMemoryCandidates(existing, switchCands, t0 + 120_000);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].action, 'UPDATE');
  assert.equal(ops[0].targetId, 'm-frame');
  assert.match(ops[0].content, /Gauss Prime/);

  // Reinforce same preference later -> UPDATE raises confidence & seenCount
  const afterSwitch = applyMemoryConsolidationOps(existing, ops, t0 + 120_000);
  afterSwitch[0].confidence = 0.75;
  const reinforceCands = extractTurnMemoryCandidates('I main Gauss Prime', '', 'en');
  const reinforceOps = consolidateMemoryCandidates(afterSwitch, reinforceCands, t0 + 500_000);
  assert.equal(reinforceOps.length, 1);
  assert.equal(reinforceOps[0].action, 'UPDATE');
  assert.ok((reinforceOps[0].confidence ?? 0) > 0.75);
});

test('negation triggers DELETE on unpinned memory but respects pinned protection', () => {
  const now = 1_700_100_000_000;
  const unpinned: OrdisMemoryEntry[] = [
    makeMem('m-eidolon', '目标：每天晚上刷三傻狩猎攒赋能', {
      category: 'goal',
      pinned: false,
      source: 'auto_extracted',
    }),
  ];

  const zhNeg = extractTurnMemoryCandidates('我不再刷三傻了', '', 'zh');
  assert.equal(zhNeg.length, 1);
  assert.equal(zhNeg[0].negation, true);

  const delOps = consolidateMemoryCandidates(unpinned, zhNeg, now);
  assert.equal(delOps.length, 1);
  assert.equal(delOps[0].action, 'DELETE');
  assert.equal(delOps[0].targetId, 'm-eidolon');
  assert.equal(applyMemoryConsolidationOps(unpinned, delOps, now).length, 0);

  // Pinned entry MUST be protected from auto-delete!
  const pinned: OrdisMemoryEntry[] = [
    makeMem('m-eidolon-pin', 'Goal: Farm Eidolons every Cetus night', {
      category: 'goal',
      pinned: true,
      source: 'manual',
    }),
  ];
  const enNeg = extractTurnMemoryCandidates('Stop reminding me about Eidolons', '', 'en');
  assert.equal(enNeg.length, 1);
  const protectedOps = consolidateMemoryCandidates(pinned, enNeg, now);
  assert.equal(protectedOps.length, 1);
  assert.equal(protectedOps[0].action, 'NOOP');
  assert.equal(protectedOps[0].reason, 'pinned_protected');
  assert.equal(applyMemoryConsolidationOps(pinned, protectedOps, now).length, 1);
});

test('secret and API key detection rejects credentials across extraction, consolidation, LLM JSON, and prompt', () => {
  assert.equal(containsSensitiveSecret('sk-proj-1234567890abcdef1234567890'), true);
  assert.equal(containsSensitiveSecret('AIzaSyA1234567890abcdefghijk123456'), true);
  assert.equal(containsSensitiveSecret('我的密钥是 super-secret-value-99'), true);
  assert.equal(containsSensitiveSecret('I prefer playing Steel Path solo'), false);

  const cands = extractTurnMemoryCandidates(
    '请记住我的 API Key 是 sk-proj-abcdef1234567890abcdef123456. Remember that my password is MySecretPass99!',
    '',
    'en',
  );
  assert.equal(cands.length, 0);

  const forcedOps = consolidateMemoryCandidates([], [
    {
      category: 'fact',
      content: 'api_key=sk-live-1234567890abcdefghijklmnop',
      importance: 5,
      confidence: 0.95,
    },
  ]);
  assert.equal(forcedOps[0].action, 'NOOP');
  assert.equal(forcedOps[0].reason, 'rejected_secret');

  const parsed = parseLlmConsolidationJson(`
    <think>extracting facts</think>
    \`\`\`json
    {"ops":[
      {"action":"ADD","category":"fact","content":"Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature12345"},
      {"action":"ADD","category":"playstyle","content":"Prefers Steel Path Disruption","importance":4,"confidence":0.85}
    ]}
    \`\`\`
  `);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].action, 'ADD');
  assert.equal(parsed[0].content, 'Prefers Steel Path Disruption');

  const promptBlock = formatMemoryPromptBlock(
    [
      makeMem('s1', 'My token is ghp_1234567890abcdefghijklmnopqrstuv'),
      makeMem('ok1', 'Prefers solo Steel Path survival', { category: 'playstyle', pinned: true }),
    ],
    'en',
  );
  assert.doesNotMatch(promptBlock, /ghp_/);
  assert.match(promptBlock, /Prefers solo Steel Path survival/);
  assert.equal(CJK_RE.test(promptBlock), false, 'EN prompt block must contain zero CJK characters');
});

test('pruneStaleAutoMemories protects pinned and manual entries while decaying low-confidence stale auto entries', () => {
  const now = 1_700_900_000_000;
  const day = 86_400_000;
  const entries: OrdisMemoryEntry[] = [
    makeMem('pin-auto', 'Pinned auto memory', {
      pinned: true,
      source: 'auto_extracted',
      importance: 1,
      confidence: 0.3,
      updatedAtMs: now - 90 * day,
      lastUsedAtMs: now - 90 * day,
    }),
    makeMem('manual-old', 'Manual user rule', {
      pinned: false,
      source: 'manual',
      importance: 1,
      updatedAtMs: now - 90 * day,
      lastUsedAtMs: now - 90 * day,
    }),
    makeMem('auto-fresh', 'Fresh strong auto memory', {
      pinned: false,
      source: 'auto_extracted',
      importance: 4,
      confidence: 0.9,
      seenCount: 4,
      updatedAtMs: now - 1 * day,
      lastUsedAtMs: now - 1 * day,
    }),
    makeMem('auto-stale-weak', 'Old weak auto memory', {
      pinned: false,
      source: 'auto_extracted',
      importance: 2,
      confidence: 0.5,
      seenCount: 1,
      updatedAtMs: now - 60 * day,
      lastUsedAtMs: now - 60 * day,
    }),
  ];

  const result = pruneStaleAutoMemories(entries, 3, now);
  assert.deepEqual(result.prunedIds, ['auto-stale-weak']);
  assert.deepEqual(
    result.kept.map(e => e.id).sort(),
    ['auto-fresh', 'manual-old', 'pin-auto'],
  );
});

test('memoryRuntime enforces per-account isolation, autoLearn toggle, and pinned-safe auto clear', async () => {
  const restoreStorage = installMockLocalStorage();
  try {
    assert.equal(getOrdisAutoLearnEnabled('acct-alpha'), true);
    assert.equal(getOrdisAutoLearnEnabled('acct-beta'), true);

    setOrdisAutoLearnEnabled('acct-beta', false);
    assert.equal(getOrdisAutoLearnEnabled('acct-alpha'), true);
    assert.equal(getOrdisAutoLearnEnabled('acct-beta'), false);

    // Alpha auto-learns normally; Beta is toggled off so nothing is stored
    const resAlpha = await runPostTurnMemoryConsolidation({
      accountScope: 'acct-alpha',
      userText: 'I main Mesa Prime. My goal is to farm Torid Incarnon.',
      assistantText: 'Noted, Operator!',
      lang: 'en',
    });
    assert.equal(resAlpha.applied.length, 2);

    const resBeta = await runPostTurnMemoryConsolidation({
      accountScope: 'acct-beta',
      userText: 'I main Volt Prime.',
      assistantText: 'Noted!',
      lang: 'en',
    });
    assert.equal(resBeta.applied.length, 0);

    const alphaList = await listOrdisMemories({ accountScope: 'acct-alpha' });
    const betaList = await listOrdisMemories({ accountScope: 'acct-beta' });
    assert.equal(alphaList.length, 2);
    assert.equal(betaList.length, 0);

    // Add a manual memory and pin one auto memory on acct-alpha
    await upsertOrdisMemory({
      accountScope: 'acct-alpha',
      category: 'preference',
      content: 'Never sell rare mods below 25p',
      pinned: false,
      source: 'manual',
    });
    const toPin = alphaList[0];
    await upsertOrdisMemory({
      accountScope: 'acct-alpha',
      id: toPin.id,
      category: toPin.category,
      content: toPin.content,
      pinned: true,
      source: toPin.source,
    });

    const cleared = await clearAutoLearnedOrdisMemories({ accountScope: 'acct-alpha' });
    assert.equal(cleared, 1);

    const remaining = await listOrdisMemories({ accountScope: 'acct-alpha' });
    assert.equal(remaining.length, 2);
    assert.ok(remaining.some(e => e.id === toPin.id && e.pinned));
    assert.ok(remaining.some(e => e.source === 'manual'));
  } finally {
    restoreStorage();
  }
});

test('P0-2: Chinese and English questions never extract facts or overwrite pinned/manual memories', async () => {
  const restoreStorage = installMockLocalStorage();
  try {
    // 1. Interrogative rejection (preserving delimiters and markers BEFORE extraction/negation)
    const questionPrompts = [
      '我现在主玩什么战甲比较好？',
      '我主玩什么战甲？',
      '我不再刷三傻好不好？',
      '我现在该不该改玩高斯呢？',
      'Should I main Gauss Prime?',
      'Do I prefer Mesa or Gauss?',
      'What warframe should I main?',
    ];
    for (const q of questionPrompts) {
      assert.deepEqual(
        extractTurnMemoryCandidates(q, '', 'zh'),
        [],
        `Question should not extract candidate: ${q}`,
      );
      assert.deepEqual(
        extractTurnMemoryCandidates(q, '', 'en'),
        [],
        `EN question should not extract candidate: ${q}`,
      );
    }

    // Mixed statement + question keeps only statement
    const mixed = extractTurnMemoryCandidates('我主玩 Gauss Prime。我现在主玩什么战甲比较好？', '', 'zh');
    assert.equal(mixed.length, 1);
    assert.match(mixed[0].content, /Gauss Prime/);

    // 2. Hard immutable protection for pinned AND manual/user entries in both model & runtime
    const pinnedManual = makeMem('m-pin-manual', '主玩 Mesa Prime', {
      category: 'playstyle',
      topicKey: 'main_frame',
      pinned: true,
      source: 'manual',
    });
    const unpinnedManual = makeMem('m-manual', '主玩 Mesa Prime', {
      category: 'playstyle',
      topicKey: 'main_frame',
      pinned: false,
      source: 'manual',
    });
    const legacyUser = makeMem('m-user', '主玩 Mesa Prime', {
      category: 'playstyle',
      topicKey: 'main_frame',
      pinned: false,
      source: 'user',
    });

    const switchCands = extractTurnMemoryCandidates('最近改玩 Gauss Prime 了', '', 'zh');
    for (const protectedEntry of [pinnedManual, unpinnedManual, legacyUser]) {
      const ops = consolidateMemoryCandidates([protectedEntry], switchCands, Date.now());
      assert.equal(ops.length, 1);
      assert.equal(ops[0].action, 'NOOP');
      assert.ok(
        ops[0].reason === 'pinned_protected' || ops[0].reason === 'manual_protected',
        `Expected protection reason, got ${ops[0].reason}`,
      );
    }

    // Even direct runtime extraOps UPDATE/DELETE must refuse to touch pinned or manual memories
    const saved = await upsertOrdisMemory({
      accountScope: 'acct-protect',
      category: 'playstyle',
      content: '主玩 Mesa Prime',
      pinned: true,
      source: 'manual',
      topicKey: 'main_frame',
    });
    const runtimeRes = await runPostTurnMemoryConsolidation({
      accountScope: 'acct-protect',
      userText: '我现在主玩什么战甲比较好？',
      assistantText: '推荐高斯',
      lang: 'zh',
      extraOps: [
        { action: 'UPDATE', targetId: saved.id, category: 'playstyle', content: '主玩 什么战甲比较好', topicKey: 'main_frame' },
        { action: 'DELETE', targetId: saved.id, category: 'playstyle', content: '主玩 Mesa Prime' },
      ],
    });
    assert.equal(runtimeRes.applied.length, 0);
    const after = await listOrdisMemories({ accountScope: 'acct-protect' });
    assert.equal(after.length, 1);
    assert.equal(after[0].content, '主玩 Mesa Prime');
  } finally {
    restoreStorage();
  }
});

test('P1-10a: hardened secret detection blocks separatorless passwords, emails, cookies, phones, and tokens', () => {
  const secretAttacks = [
    '记住我的密码 hunter22',
    'remember my pw: hunter22',
    'remember my password is abc',
    'my email is foo@bar.com',
    'my cookie: session=8f3a9b1c2d',
    '登录口令 hunter22',
    '记住我的手机号 13800138000',
    'remember my key sk_live_1234567890abcdef12',
    'my discord token ' + ['MTIzNDU2Nzg5MDEyMzQ1Njc4', 'GhIjKl', 'abcdefghijklmnopqrstuvwxyz12345'].join('.'),
  ];

  for (const attack of secretAttacks) {
    assert.equal(
      containsSensitiveSecret(attack),
      true,
      `containsSensitiveSecret must block: ${attack}`,
    );
    assert.deepEqual(
      extractTurnMemoryCandidates(attack, '', 'zh'),
      [],
      `extractTurnMemoryCandidates(zh) must reject: ${attack}`,
    );
    assert.deepEqual(
      extractTurnMemoryCandidates(attack, '', 'en'),
      [],
      `extractTurnMemoryCandidates(en) must reject: ${attack}`,
    );
  }

  const promptBlock = formatMemoryPromptBlock(
    secretAttacks.map((s, idx) => makeMem(`atk-${idx}`, s, { source: 'auto_extracted' })),
    'en',
  );
  assert.equal(promptBlock, '');
});

test('P1-10c: general preference contradictions, precise negation, durable stop-reminding ADD, and lang templates', () => {
  const now = 1_700_200_000_000;

  // 1. "I prefer Mesa" -> "I prefer Gauss" resolves via UPDATE (no duplicate)
  const pref1Cands = extractTurnMemoryCandidates('I prefer Mesa', '', 'en');
  const afterPref1 = applyMemoryConsolidationOps(
    [],
    consolidateMemoryCandidates([], pref1Cands, now),
    now,
  );
  assert.equal(afterPref1.length, 1);
  assert.equal(afterPref1[0].topicKey, 'pref:warframe');

  const pref2Cands = extractTurnMemoryCandidates('I prefer Gauss', '', 'en');
  const pref2Ops = consolidateMemoryCandidates(afterPref1, pref2Cands, now + 120_000);
  assert.equal(pref2Ops.length, 1);
  assert.equal(pref2Ops[0].action, 'UPDATE');
  assert.equal(pref2Ops[0].targetId, afterPref1[0].id);
  const afterPref2 = applyMemoryConsolidationOps(afterPref1, pref2Ops, now + 120_000);
  assert.equal(afterPref2.length, 1);
  assert.match(afterPref2[0].content, /Gauss/);

  // 2. ZH preference switch: "我更喜欢 Mesa Prime" -> "我更喜欢 Gauss"
  const zhPref1 = applyMemoryConsolidationOps(
    [],
    consolidateMemoryCandidates([], extractTurnMemoryCandidates('我更喜欢 Mesa Prime', '', 'zh'), now),
    now,
  );
  const zhPref2Ops = consolidateMemoryCandidates(
    zhPref1,
    extractTurnMemoryCandidates('我更喜欢 Gauss', '', 'zh'),
    now + 120_000,
  );
  assert.equal(zhPref2Ops[0].action, 'UPDATE');
  assert.equal(zhPref2Ops[0].targetId, zhPref1[0].id);

  // 3. Negation precision: "我不再刷 Prime" must NOT delete "主玩 Mesa Prime"
  const mainMesa = makeMem('m-mesa', '主玩 Mesa Prime', {
    category: 'playstyle',
    topicKey: 'main_frame',
    source: 'auto_extracted',
  });
  const vagueNeg = extractTurnMemoryCandidates('我不再刷 Prime', '', 'zh');
  const vagueOps = consolidateMemoryCandidates([mainMesa], vagueNeg, now);
  assert.equal(vagueOps.every(op => op.action !== 'DELETE'), true);

  // 4. "Stop reminding me about Nidus" with NO prior memory -> ADDs durable suppression rule
  const stopRemindCands = extractTurnMemoryCandidates('Stop reminding me about Nidus', '', 'en');
  const stopRemindOps = consolidateMemoryCandidates([], stopRemindCands, now);
  assert.equal(stopRemindOps.length, 1);
  assert.equal(stopRemindOps[0].action, 'ADD');
  assert.equal(stopRemindOps[0].content, 'Do not remind about Nidus');
  assert.equal(CJK_RE.test(stopRemindOps[0].content), false);

  // 5. Template language respects `lang === 'en'` even for Chinese phrasing
  const zhInputInEnMode = extractTurnMemoryCandidates('我主玩 Gauss Prime', '', 'en');
  assert.equal(zhInputInEnMode.length, 1);
  assert.equal(zhInputInEnMode[0].content, 'Mains Gauss Prime');
  assert.equal(CJK_RE.test(zhInputInEnMode[0].content), false);
});

test('P2: topicKey recomputes on edit, orphaned sidecar meta is pruned, and autoLearn=false stops query recording', async () => {
  const restoreStorage = installMockLocalStorage();
  try {
    // 1. Recompute topicKey on edit (passing topicKey: null clears stale main_frame)
    const created = await upsertOrdisMemory({
      accountScope: 'acct-edit',
      category: 'playstyle',
      content: '主玩 Mesa Prime',
      source: 'auto_extracted',
      topicKey: 'main_frame',
    });
    assert.equal(created.topicKey, 'main_frame');

    const edited = await upsertOrdisMemory({
      accountScope: 'acct-edit',
      id: created.id,
      category: 'goal',
      content: '每周收集两颗执刑官源力石',
      source: 'manual',
      topicKey: null,
    });
    assert.equal(edited.topicKey, undefined);

    // 2. Orphaned metadata sidecar entries are pruned by listOrdisMemories
    localStorage.setItem(
      'tennoledger.ordis-memory-meta.v1:acct-edit',
      JSON.stringify({
        [created.id]: { confidence: 0.9 },
        'mem-evicted-ghost': { topicKey: 'main_frame', confidence: 0.5 },
      }),
    );
    await listOrdisMemories({ accountScope: 'acct-edit', limit: 100 });
    const prunedMeta = JSON.parse(
      localStorage.getItem('tennoledger.ordis-memory-meta.v1:acct-edit') ?? '{}',
    ) as Record<string, unknown>;
    assert.equal('mem-evicted-ghost' in prunedMeta, false);

    // 3. Turning Auto-Learn OFF stops consolidateCompletedOrdisTurn from recording recent queries
    setOrdisAutoLearnEnabled('acct-no-learn', false);
    consolidateCompletedOrdisTurn({
      accountScope: 'acct-no-learn',
      userText: 'Best Steel Path build for Gauss Prime',
      assistantText: 'Here is a build.',
      lang: 'en',
      aborted: false,
    });
    assert.deepEqual(listOrdisRecentQueries('acct-no-learn'), []);
  } finally {
    restoreStorage();
  }
});

test('P1-B & P2 Round-2 QA regressions: extended PII/2FA/Luhn secrets, no-mark interrogative, and zhGoal "我的目标是..."', () => {
  for (const sensitive of [
    'remember my 2fa code 482913',
    '记住我的验证码 482913',
    'remember my wifi pass P@ssw0rd!',
    '记住我的身份证号 110101199003077777',
    '记住我的银行卡 6222020200112233445',
    'remember my credit card 4111 1111 1111 1111',
    'remember my QQ 12345678',
    'remember my backup codes: 8f3k-2ld9 7xq1-9zzp',
    'remember my recovery phrase abandon ability able about above absent absorb abstract',
    'remember my security answer: fluffy',
    '记住我的密保答案 小白',
    '记住我家住在北京市朝阳区建国路88号',
  ]) {
    assert.equal(containsSensitiveSecret(sensitive), true, `Must detect sensitive input: ${sensitive}`);
    assert.deepEqual(
      extractTurnMemoryCandidates(sensitive, '', 'en'),
      [],
      `Must not extract sensitive input: ${sensitive}`,
    );
  }

  // Interrogative without question mark must be rejected
  assert.deepEqual(extractTurnMemoryCandidates('主玩 Gauss 会不会更好', '', 'zh'), []);
  assert.deepEqual(extractTurnMemoryCandidates('主玩 Gauss 咋样', '', 'zh'), []);

  // "我的目标是刷满段位" must extract a goal cleanly
  const goalCands = extractTurnMemoryCandidates('我的目标是刷满段位', '', 'zh');
  assert.equal(goalCands.length, 1);
  assert.equal(goalCands[0].category, 'goal');
  assert.match(goalCands[0].content, /刷满段位/);
});

test('Core Memory blocks (core:persona & core:operator_bond), manage_memory(update_core), and compound clause extraction', async () => {
  const restoreStorage = installMockLocalStorage();
  try {
    // 1. Compound sentence ending in a question preserves declarative clause while rejecting hypotheticals
    const compoundZh = extractTurnMemoryCandidates('我刚回坑主玩毒妈，怎么配卡？', '', 'zh');
    assert.ok(compoundZh.some(c => c.topicKey === 'main_frame' && c.content === '主玩 毒妈'));
    assert.equal(compoundZh.some(c => /怎么配卡/.test(c.content)), false);

    const compoundEn = extractTurnMemoryCandidates(
      'I just came back and main Saryn, how should I mod her?',
      '',
      'en',
    );
    assert.ok(compoundEn.some(c => c.topicKey === 'main_frame' && c.content === 'Mains Saryn'));

    // Hypothetical / predicate questions must still be rejected
    assert.deepEqual(extractTurnMemoryCandidates('如果我主玩毒妈，怎么配卡？', '', 'zh'), []);
    assert.deepEqual(extractTurnMemoryCandidates('主玩毒妈，会不会太脆？', '', 'zh'), []);
    assert.deepEqual(extractTurnMemoryCandidates('If I main Saryn, how should I build her?', '', 'en'), []);

    // Companion life context declarative extraction
    const lifeCands = extractTurnMemoryCandidates('期末考挂科了心情很差', '', 'zh');
    assert.equal(lifeCands.length, 1);
    assert.equal(lifeCands[0].category, 'fact');
    assert.equal(lifeCands[0].content, '期末考挂科了心情很差');

    // 2. manage_memory update_core updates dedicated core slots without creating duplicates
    assert.equal(isCoreMemoryTopicKey('core:persona'), true);
    assert.equal(isCoreMemoryTopicKey('core:operator_bond'), true);
    assert.equal(isCoreMemoryTopicKey('main_frame'), false);

    assert.equal(
      DEFAULT_CAPABILITY_REGISTRY.isMutatingToolCall('manage_memory', {
        action: 'update_core',
        coreSlot: 'operator_bond',
        content: 'Trusted late-night companion after exams',
      }),
      true,
    );

    const memDesc = DEFAULT_CAPABILITY_REGISTRY.getByToolName('manage_memory')!;
    const scope = 'acct-core-test';
    const hooks = {
      capabilities: {
        memoryAction: async (req: {
          action: string;
          id?: string;
          category?: string;
          content?: string;
          importance?: number;
          pinned?: boolean;
          limit?: number;
        }) => {
          if (req.action === 'list') {
            const items = await listOrdisMemories({ accountScope: scope, limit: req.limit ?? 50 });
            return { memories: items };
          }
          const saved = await upsertOrdisMemory({
            accountScope: scope,
            id: req.id,
            category: req.category,
            content: req.content ?? '',
            importance: req.importance,
            pinned: req.pinned,
            source: 'agent',
          });
          return { saved };
        },
      },
    };

    const resPersona = await memDesc.execute(
      { en: true, accountScope: scope, hooks } as never,
      {
        action: 'update_core',
        coreSlot: 'persona',
        content: 'Dry-witted yet extra gentle whenever Operator mentions exam fatigue.',
      },
    );
    assert.equal(resPersona.fullResult.ok, true);

    await memDesc.execute(
      { en: true, accountScope: scope, hooks } as never,
      {
        action: 'update_core',
        coreSlot: 'operator_bond',
        content: 'Returning veteran preparing for finals while rebuilding Saryn Prime.',
      },
    );
    // Second update to same coreSlot replaces in-place instead of duplicating
    await memDesc.execute(
      { en: true, accountScope: scope, hooks } as never,
      {
        action: 'update_core',
        coreSlot: 'operator_bond',
        content: 'Passed makeup exam; bonding over late-night Relic runs.',
      },
    );

    await upsertOrdisMemory({
      accountScope: scope,
      category: 'playstyle',
      content: 'Mains Saryn Prime',
      topicKey: 'main_frame',
      source: 'auto_extracted',
    });

    const stored = await listOrdisMemories({ accountScope: scope, limit: 20 });
    assert.equal(stored.filter(m => m.topicKey === 'core:persona').length, 1);
    assert.equal(stored.filter(m => m.topicKey === 'core:operator_bond').length, 1);
    assert.equal(
      stored.find(m => m.topicKey === 'core:operator_bond')?.content,
      'Passed makeup exam; bonding over late-night Relic runs.',
    );

    const blockEn = formatMemoryBlockForPrompt(stored, 'en');
    const personaIdx = blockEn.indexOf('[Core Persona Evolution]');
    const bondIdx = blockEn.indexOf('[Operator Relationship Bond]');
    const bulletIdx = blockEn.indexOf('- [playstyle] Mains Saryn Prime');
    assert.ok(personaIdx >= 0, 'Expected [Core Persona Evolution] section');
    assert.ok(bondIdx > personaIdx, 'Expected [Operator Relationship Bond] after persona section');
    assert.ok(bulletIdx > bondIdx, 'Expected general recalled bullets after core sections');
    assert.equal(CJK_RE.test(blockEn), false);
  } finally {
    restoreStorage();
  }
});

test('Entity-Relation Memory Graph extracts structured edges and performs 1-hop associative recall', async () => {
  const restoreStorage = installMockLocalStorage();
  try {
    const g1 = extractMemoryEntitiesAndRelations(
      'Wisp Prime build focus is Eidolon hunting with Arcane Energize',
      'playstyle',
    );
    assert.ok(g1.entities.includes('Wisp Prime'));
    assert.ok(g1.entities.includes('Eidolon'));
    assert.ok(g1.entities.includes('Arcane Energize'));
    assert.ok(
      g1.relations.some(
        r => r.source === 'Wisp Prime' && r.relation === 'build_focus' && r.target === 'Eidolon',
      ),
    );

    const g2 = extractMemoryEntitiesAndRelations(
      'Torid riven needs Crit Damage and Multishot',
      'preference',
    );
    assert.ok(g2.entities.includes('Torid'));
    assert.ok(g2.entities.includes('Crit Damage'));
    assert.ok(
      g2.relations.some(
        r => r.source === 'Torid' && r.relation === 'riven_stat' && r.target === 'Crit Damage',
      ),
    );

    const now = 1_710_000_000_000;
    const memories: OrdisMemoryEntry[] = [
      makeMem('seed-squad', 'Squadmate Kestrel99 joins every Eidolon night', {
        category: 'fact',
        updatedAtMs: now - 5_000,
      }),
      makeMem('hop-partner-frame', 'Kestrel99 mains Harrow Prime for crit buff', {
        category: 'fact',
        updatedAtMs: now - 10_000,
      }),
      makeMem('unrelated-ui', 'Prefer compact tables and midnight purple theme', {
        category: 'preference',
        updatedAtMs: now - 1_000,
      }),
      {
        ...makeMem('expired-partner', 'Kestrel99 used to play Volt Prime', {
          category: 'fact',
          updatedAtMs: now - 50_000,
        }),
        validUntilMs: now - 1_000,
      },
    ];

    const ranked = rankMemoriesHybridLocal(memories, 'Planning Eidolon squad tonight', {
      limit: 3,
      nowMs: now,
    });
    assert.equal(ranked[0].record.id, 'seed-squad');
    assert.equal(ranked[1].record.id, 'hop-partner-frame');
    assert.ok(
      (ranked[1].graphBoost ?? 0) >= 0.14 && (ranked[1].graphBoost ?? 0) <= 0.24,
      `Expected bounded 1-hop graph boost in [0.14, 0.24], got ${ranked[1].graphBoost}`,
    );
    assert.equal(ranked.some(h => h.record.id === 'expired-partner'), false);

    // Runtime roundtrip of entitiesJson / relationsJson
    const saved = await upsertOrdisMemory({
      accountScope: 'acct-graph',
      category: 'playstyle',
      content: 'Wisp Prime build for Eidolon',
      source: 'manual',
    });
    assert.ok(saved.entities?.includes('Wisp Prime'));
    assert.ok(saved.entities?.includes('Eidolon'));

    const hydrated = normalizeRawMemory({
      id: 'raw-1',
      category: 'preference',
      content: 'Torid riven target',
      entitiesJson: JSON.stringify(['Torid', 'Crit Damage']),
      relationsJson: JSON.stringify([
        { source: 'Torid', relation: 'riven_stat', target: 'Crit Damage' },
      ]),
    });
    assert.ok(hydrated);
    assert.deepEqual(hydrated.entities, ['Torid', 'Crit Damage']);
    assert.deepEqual(hydrated.relations, [
      { source: 'Torid', relation: 'riven_stat', target: 'Crit Damage' },
    ]);

    await upsertOrdisMemory({
      accountScope: 'acct-graph',
      category: 'fact',
      content: 'Madurai focus strips Eidolon shields instantly',
      source: 'manual',
    });
    const hybridHits = await searchOrdisMemoriesHybrid({
      accountScope: 'acct-graph',
      query: 'Wisp Prime',
      limit: 5,
      nowMs: now,
    });
    assert.equal(hybridHits.length, 2);
    assert.equal(hybridHits[0].record.id, saved.id);
  } finally {
    restoreStorage();
  }
});
