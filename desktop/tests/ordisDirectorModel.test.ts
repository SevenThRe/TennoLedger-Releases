import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDirectorCueFromToolArgs,
  compileSemanticEmotionCue,
  deriveDirectorCueFromToolResult,
  extractAllOrdisDirectorTags,
  extractOrdisDirectorTags,
  parseOrdisDirectorCue,
  shouldEnableOrdisPerformTool,
  splitStreamedDirectorPrefix,
} from '../src/ordisDirectorModel.ts';
import { buildLayeredSystemPrompt } from '../src/assistant/promptModel.ts';
import { COHESIVE_TOOL_NAMES, ON_DEMAND_TOOL_SCHEMAS } from '../src/assistant/toolSchemas.ts';
import { KUVA_ITEM_ID } from '../src/ordisReactionModel.ts';

test('buildDirectorCueFromToolArgs builds single and multi-beat custom sequences with safe clamping', () => {
  const empty = buildDirectorCueFromToolArgs({});
  assert.equal(empty, null);

  const single = buildDirectorCueFromToolArgs({
    mood: 'smug',
    action: 'prop_dunk',
    prop: 'platinum',
    caption: 'Nice trade, Operator!',
  });
  assert.ok(single);
  assert.equal(single.source, 'tool');
  assert.equal(single.steps.length, 1);
  assert.equal(single.steps[0].mood, 'smug');
  assert.equal(single.steps[0].action, 'prop_dunk');
  assert.equal(single.steps[0].propKind, 0);
  assert.equal(single.caption, 'Nice trade, Operator!');

  const multi = buildDirectorCueFromToolArgs({
    sequence: [
      { mood: 'curious', turnX: -2.5, lookY: -0.4, blink: true, durationMs: 420 },
      { action: 'screen_bonk', diveTilt: 1.9, durationMs: 2100 },
      { mood: 'comfort', turnX: 0, lookY: 0.3, sound: 'defeat_comfort', durationMs: 1200 },
    ],
  });
  assert.ok(multi);
  assert.equal(multi.steps.length, 3);
  assert.equal(multi.steps[0].turnX, -1);
  assert.equal(multi.steps[0].blink, true);
  assert.equal(multi.steps[1].diveTilt, 1);
  assert.equal(multi.steps[2].sound, 'defeat_comfort');
});

test('extractOrdisDirectorTags and splitStreamedDirectorPrefix strip tags cleanly without leaking partial prefixes', () => {
  // Mid-stream partial control prefix must stay hidden until closing bracket arrives.
  const partial = splitStreamedDirectorPrefix('[ordis:mood=sm');
  assert.equal(partial.pendingTag, true);
  assert.equal(partial.visibleText, '');
  assert.equal(partial.cue, null);

  // Completed prefix strips cleanly and yields parsed cue.
  const done = splitStreamedDirectorPrefix(
    '[ordis:mood=smug,action=prop_dunk,prop=kuva,turnX=0.6] 指挥官，这笔赤毒真不错！',
  );
  assert.equal(done.pendingTag, false);
  assert.equal(done.visibleText, '指挥官，这笔赤毒真不错！');
  assert.ok(done.cue);
  assert.equal(done.cue.steps[0].mood, 'smug');
  assert.equal(done.cue.steps[0].action, 'prop_dunk');
  assert.equal(done.cue.steps[0].propKind, 3);
  assert.equal(done.cue.steps[0].turnX, 0.6);

  // Normal bracketed text is never withheld or stripped.
  const normal = splitStreamedDirectorPrefix('[Note] 正常文本');
  assert.equal(normal.pendingTag, false);
  assert.equal(normal.visibleText, '[Note] 正常文本');
  assert.equal(normal.cue, null);

  const extracted = extractOrdisDirectorTags('[ordis:action=bonk] 哎呀撞到了！');
  assert.equal(extracted.cleanText, '哎呀撞到了！');
  assert.equal(extracted.cue?.steps[0].action, 'screen_bonk');

  // Case-insensitive tags never leak
  const upperEm = extractOrdisDirectorTags('[EM:happy] 指挥官好！');
  assert.equal(upperEm.cleanText, '指挥官好！');
  assert.equal(upperEm.cue?.steps[0].mood, 'happy');
  assert.equal(upperEm.cue?.steps[0].action, undefined);
  assert.equal(upperEm.cue?.steps[0].sound, undefined);

  const upperOrdis = extractOrdisDirectorTags('[ORDIS:mood=smug] 一切正常。');
  assert.equal(upperOrdis.cleanText, '一切正常。');
  assert.equal(upperOrdis.cue?.steps[0].mood, 'smug');

  // Mid-turn trailing unclosed [em: / [ordis: tags are held back without flashing raw syntax
  const midTurnEm = splitStreamedDirectorPrefix('第一步已完成。[em:hap');
  assert.equal(midTurnEm.pendingTag, true);
  assert.equal(midTurnEm.visibleText, '第一步已完成。');
  assert.equal(midTurnEm.cue, null);

  const midTurnSecondTag = splitStreamedDirectorPrefix('[em:happy] 第一段完成。[ordis:mood=sm');
  assert.equal(midTurnSecondTag.pendingTag, true);
  assert.equal(midTurnSecondTag.visibleText, '第一段完成。');
  assert.equal(midTurnSecondTag.cue?.steps[0].mood, 'happy');

  const midTurnNormalBracket = splitStreamedDirectorPrefix('正常文本 [Note');
  assert.equal(midTurnNormalBracket.pendingTag, false);
  assert.equal(midTurnNormalBracket.visibleText, '正常文本 [Note');

  const multiClause = extractOrdisDirectorTags(
    '[em:curious] 正在扫描货舱…… [em:glitch] 发现异常信号！ [em:happy] 原来是全套 Prime！',
  );
  assert.equal(
    multiClause.cleanText,
    '正在扫描货舱…… 发现异常信号！ 原来是全套 Prime！',
  );
  assert.ok(multiClause.cue);
  assert.equal(multiClause.cue.steps.length, 3);
  assert.equal(multiClause.cue.steps[0].mood, 'curious');
  assert.equal(multiClause.cue.steps[1].action, 'idle_glitch');
  assert.equal(multiClause.cue.steps[2].mood, 'happy');

  const allExtracted = extractAllOrdisDirectorTags(
    '[em:smug] 第一句。[ordis:action=bonk] 第二句。[em:comfort] 第三句。',
  );
  assert.equal(allExtracted.cues.length, 3);
  assert.equal(allExtracted.steps.length, 3);
  assert.equal(allExtracted.clauseTags[0].textOffset, 0);
  assert.ok(allExtracted.clauseTags[1].textOffset > 0);
  assert.ok(allExtracted.clauseTags[2].textOffset > allExtracted.clauseTags[1].textOffset);
});

test('ON_DEMAND_TOOL_SCHEMAS.ordis_perform stays out of permanent COHESIVE_TOOL_NAMES and round-trips choreography', () => {
  assert.ok(COHESIVE_TOOL_NAMES.length >= 18);
  assert.equal((COHESIVE_TOOL_NAMES as readonly string[]).includes('ordis_perform'), false);

  const parsed = ON_DEMAND_TOOL_SCHEMAS.ordis_perform.safeParse({
    sequence: [
      { mood: 'curious', turnX: -0.8, lookY: -0.3, blink: true, durationMs: 450 },
      { mood: 'happy', action: 'prop_juggle', prop: 'endo', durationMs: 2500 },
    ],
    caption: 'Watch this!',
  });
  assert.equal(parsed.success, true);

  const cue = buildDirectorCueFromToolArgs(parsed.success ? parsed.data : null);
  assert.ok(cue);
  const rehydrated = parseOrdisDirectorCue(JSON.parse(JSON.stringify(cue)));
  assert.ok(rehydrated);
  assert.equal(rehydrated.steps.length, 2);
  assert.equal(rehydrated.steps[1].propKind, 2);
});

test('Layer 1 compact [em:...] tag strips cleanly mid-stream and compiles real currency showoff choreography', () => {
  const partial = splitStreamedDirectorPrefix('[em:sho');
  assert.equal(partial.pendingTag, true);
  assert.equal(partial.visibleText, '');

  const done = splitStreamedDirectorPrefix('[em:showoff] 指挥官，仓库里白金和赤毒都很充足！', {
    snapshot: { counts: { [KUVA_ITEM_ID]: 9000 } },
    seed: 0,
  });
  assert.equal(done.pendingTag, false);
  assert.equal(done.visibleText, '指挥官，仓库里白金和赤毒都很充足！');
  assert.ok(done.cue);
  assert.equal(done.cue.steps[0].propKind, 3);
  assert.equal(done.cue.steps[0].action, 'prop_dunk');

  const comfort = compileSemanticEmotionCue('comfort');
  assert.equal(comfort.steps[0].mood, 'comfort');
  assert.equal(comfort.steps[0].sound, undefined);
});

test('Layer 2 deriveDirectorCueFromToolResult maps business tool results deterministically at zero token cost', () => {
  const undercut = deriveDirectorCueFromToolResult('market_read', {
    ok: true,
    data: { undercutCount: 2 },
  });
  assert.equal(undercut?.steps[0].action, 'alert_pulse');

  const completeLoadout = deriveDirectorCueFromToolResult('propose_build_loadout', {
    ok: true,
    data: { summary: { missingCount: 0 } },
  });
  assert.equal(completeLoadout?.steps[0].mood, 'happy');
  assert.equal(completeLoadout?.steps[0].action, 'spin_joy');

  const missingMany = deriveDirectorCueFromToolResult('propose_build_loadout', {
    ok: true,
    data: { summary: { missingCount: 5 } },
  });
  assert.equal(missingMany?.steps[0].mood, 'comfort');

  const richVault = deriveDirectorCueFromToolResult('plan_relics_and_economy', {
    ok: true,
    data: { totalEstimatedPlatinum: 1200 },
  });
  assert.equal(richVault?.steps[0].action, 'prop_juggle');
  assert.equal(richVault?.steps[0].propKind, 0);

  // Real nested fullResult.data shapes
  const nestedUndercut = deriveDirectorCueFromToolResult('market_read', {
    ok: true,
    data: { kind: 'my_orders', result: { analysis: { undercutCount: 3 } } },
  });
  assert.equal(nestedUndercut?.steps[0].action, 'alert_pulse');

  const nestedReadyLoadout = deriveDirectorCueFromToolResult('propose_build_loadout', {
    ok: true,
    data: { loadout: { summary: { missingTradableCount: 0, missingUntradableCount: 0 } } },
  });
  assert.equal(nestedReadyLoadout?.steps[0].mood, 'happy');
  assert.equal(nestedReadyLoadout?.steps[0].action, 'spin_joy');

  const nestedMissingLoadout = deriveDirectorCueFromToolResult('propose_build_loadout', {
    ok: true,
    data: { loadout: { summary: { missingTradableCount: 3, missingUntradableCount: 2 } } },
  });
  assert.equal(nestedMissingLoadout?.steps[0].mood, 'comfort');

  const nestedAya = deriveDirectorCueFromToolResult('plan_relics_and_economy', {
    ok: true,
    data: { domain: 'aya_exchange', result: { bestTotalEstimatedPlatinum: 640 } },
  });
  assert.equal(nestedAya?.steps[0].action, 'prop_juggle');
  assert.equal(nestedAya?.steps[0].propKind, 0);

  const nestedInvVal = deriveDirectorCueFromToolResult('plan_relics_and_economy', {
    ok: true,
    data: { domain: 'inventory_value', result: { estimatedLiquidPlatinum: { completeSetsTotal: 920 } } },
  });
  assert.equal(nestedInvVal?.steps[0].action, 'prop_juggle');
  assert.equal(nestedInvVal?.steps[0].propKind, 0);
});

test('Layer 3 progressive disclosure omits ordis_perform on normal queries and enables it on explicit performance intent', () => {
  assert.equal(shouldEnableOrdisPerformTool('帮我查一下绝路 Prime 现在多少钱'), false);
  assert.equal(shouldEnableOrdisPerformTool('今天仲裁有什么好刷的'), false);
  assert.equal(shouldEnableOrdisPerformTool('Ordis 给我表演个克隆尼投篮'), true);
  assert.equal(shouldEnableOrdisPerformTool('撞一下屏幕然后歪头眨眼'), true);
  assert.equal(shouldEnableOrdisPerformTool('Can you juggle some platinum for me?'), true);

  const normalPrompt = buildLayeredSystemPrompt({ lang: 'zh', persona: 'ordis' });
  assert.equal(normalPrompt.includes('ordis_perform'), false);
  assert.equal(normalPrompt.includes('[em:happy|smug|comfort|curious]'), true);

  const concisePrompt = buildLayeredSystemPrompt({ lang: 'zh', persona: 'concise' });
  assert.equal(concisePrompt.includes('[em:'), false);

  const performPrompt = buildLayeredSystemPrompt({
    lang: 'zh',
    persona: 'ordis',
    enableOrdisPerform: true,
  });
  assert.equal(performPrompt.includes('ordis_perform'), true);
});
