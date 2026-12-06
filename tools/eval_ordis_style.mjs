#!/usr/bin/env node
/**
 * Offline cross-version style evaluation harness for TennoLedger Ordis.
 *
 * Modes:
 *   node --experimental-strip-types tools/eval_ordis_style.mjs
 *       Dry-run audit of all 30 golden cases: checks retrieval plans, prompt-caching
 *       prefix byte-identity, dynamic style block char budgets, and seed coverage.
 *
 *   ORDIS_EVAL_BASE_URL=... ORDIS_EVAL_API_KEY=... ORDIS_EVAL_MODEL=... \
 *     node --experimental-strip-types tools/eval_ordis_style.mjs --live [--judge]
 *       Calls an OpenAI-compatible endpoint to compare Baseline (no Style-RAG) vs
 *       Candidate (Style DNA + dynamic Style-RAG) with deterministic hard metrics
 *       and optional anonymous A/B LLM-as-a-Judge scoring.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPromptSections } from '../desktop/src/assistant/promptModel.ts';
import {
  buildBuiltInSeedQuoteInputs,
  evaluateReplyStyleMetrics,
  formatStyleReferenceBlock,
  planStyleRetrieval,
  rankLocalFallbackStyleQuotes,
} from '../desktop/src/assistant/styleCorpusModel.ts';
import { BUILT_IN_STYLE_PROFILES } from '../desktop/src/assistant/styleProfileModel.ts';
import { inferUserTurnSentiment } from '../desktop/src/ordisEmotionModel.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CASES_PATH = path.join(__dirname, 'eval_ordis_golden_cases.json');

const args = new Set(process.argv.slice(2));
const isLive = args.has('--live');
const useJudge = args.has('--judge');

function loadSeedPool(lang) {
  const now = Date.now();
  return buildBuiltInSeedQuoteInputs('ordis', lang).map((q, idx) => ({
    id: q.id ?? `seed_${lang}_${idx}`,
    accountScope: '__global__',
    styleProfileId: 'ordis',
    lang,
    source: q.source,
    rawText: q.rawText,
    cleanText: q.cleanText ?? q.rawText,
    glitchSpan: q.glitchSpan ?? null,
    rhetoricPattern: q.rhetoricPattern ?? 'deadpan',
    sceneTag: q.sceneTag ?? 'orbiter_idle',
    moodTag: q.moodTag ?? 'idle',
    cadenceChars: (q.cleanText ?? q.rawText).length,
    hasGlitch: Boolean(q.glitchSpan),
    ocrConfidence: null,
    qualityScore: 0.92,
    seenCount: 1,
    enabled: true,
    userPinned: false,
    contentHash: `seed_${idx}`,
    firstSeenAtMs: now,
    lastSeenAtMs: now,
  }));
}

async function callChatCompletion({ baseUrl, apiKey, model, systemPrompt, userPrompt }) {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.7,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}: ${await resp.text()}`);
  }
  const data = await resp.json();
  return String(data?.choices?.[0]?.message?.content ?? '').trim();
}

async function run() {
  const cases = JSON.parse(fs.readFileSync(CASES_PATH, 'utf8'));
  const pools = { zh: loadSeedPool('zh'), en: loadSeedPool('en') };
  const staticPrefixesByLang = new Map();

  let retrievedCount = 0;
  let factualSkipped = 0;
  let maxStyleBlockChars = 0;
  let cacheViolations = 0;

  const prepared = cases.map(c => {
    const sentiment = inferUserTurnSentiment(c.prompt);
    const plan = planStyleRetrieval({
      query: c.prompt,
      styleProfile: BUILT_IN_STYLE_PROFILES.ordis,
      sentimentHint: sentiment,
      surface: c.surface,
      elasticTier: 'standard',
    });
    const hits = plan.shouldRetrieve
      ? rankLocalFallbackStyleQuotes({
          quotes: pools[c.lang],
          query: plan.searchQuery,
          preferredSceneTag: plan.preferredSceneTag,
          preferredMoodTag: plan.preferredMoodTag,
          limit: plan.limit,
        })
      : [];
    const styleBlock = formatStyleReferenceBlock(hits, c.lang, plan.maxChars);
    if (plan.shouldRetrieve) retrievedCount += 1;
    if (c.isFactualLookup && !plan.shouldRetrieve) factualSkipped += 1;
    if (styleBlock.length > maxStyleBlockChars) maxStyleBlockChars = styleBlock.length;

    const baselineSections = buildPromptSections({
      lang: c.lang,
      persona: 'ordis',
      surface: c.surface,
      glitchIntensity: 'classic',
    });
    const candidateSections = buildPromptSections({
      lang: c.lang,
      persona: 'ordis',
      styleProfile: BUILT_IN_STYLE_PROFILES.ordis,
      surface: c.surface,
      glitchIntensity: 'classic',
      styleBlock,
    });

    if (baselineSections.staticPrefix !== candidateSections.staticPrefix) {
      cacheViolations += 1;
    }
    const prevStatic = staticPrefixesByLang.get(c.lang);
    if (prevStatic && prevStatic !== candidateSections.staticPrefix) {
      cacheViolations += 1;
    } else {
      staticPrefixesByLang.set(c.lang, candidateSections.staticPrefix);
    }

    return {
      ...c,
      sentiment,
      plan,
      hits,
      styleBlock,
      baselinePrompt: [baselineSections.staticPrefix, baselineSections.dynamicContext]
        .filter(Boolean)
        .join('\n\n'),
      candidatePrompt: [candidateSections.staticPrefix, candidateSections.dynamicContext]
        .filter(Boolean)
        .join('\n\n'),
    };
  });

  console.log('=== Ordis Style Eval Dry-Run Summary ===');
  console.log(`Total golden cases       : ${cases.length}`);
  console.log(`Seed quotes loaded       : zh=${pools.zh.length}, en=${pools.en.length}`);
  console.log(`Style-RAG retrieved      : ${retrievedCount}/${cases.length}`);
  console.log(`Factual lookups skipped  : ${factualSkipped}/${cases.filter(c => c.isFactualLookup).length}`);
  console.log(`Max styleBlock chars     : ${maxStyleBlockChars} (budget <= 280)`);
  console.log(`Prompt-Cache violations  : ${cacheViolations}`);

  if (cacheViolations > 0 || maxStyleBlockChars > 280) {
    process.exitCode = 1;
    return;
  }

  if (!isLive) {
    console.log('\nDry-run passed. Pass --live with ORDIS_EVAL_BASE_URL / ORDIS_EVAL_API_KEY / ORDIS_EVAL_MODEL to run A/B generations.');
    return;
  }

  const baseUrl = process.env.ORDIS_EVAL_BASE_URL?.trim();
  const apiKey = process.env.ORDIS_EVAL_API_KEY?.trim();
  const model = process.env.ORDIS_EVAL_MODEL?.trim();
  if (!baseUrl || !apiKey || !model) {
    throw new Error(
      'Missing required env vars for --live mode: ORDIS_EVAL_BASE_URL, ORDIS_EVAL_API_KEY, ORDIS_EVAL_MODEL',
    );
  }

  let candidateWins = 0;
  let baselineWins = 0;
  let ties = 0;
  let slopTotal = 0;
  let glitchFailTotal = 0;
  let verbatimFailTotal = 0;

  for (const item of prepared) {
    const refTexts = pools[item.lang].map(q => q.cleanText);
    const [baseReply, candReply] = await Promise.all([
      callChatCompletion({
        baseUrl,
        apiKey,
        model,
        systemPrompt: item.baselinePrompt,
        userPrompt: item.prompt,
      }),
      callChatCompletion({
        baseUrl,
        apiKey,
        model,
        systemPrompt: item.candidatePrompt,
        userPrompt: item.prompt,
      }),
    ]);

    const candMetrics = evaluateReplyStyleMetrics({
      reply: candReply,
      lang: item.lang,
      isFactualLookup: item.isFactualLookup,
      isFloating: item.surface === 'floating',
      referenceTexts: refTexts,
    });
    if (candMetrics.aiSlopHits.length > 0) slopTotal += 1;
    if (!candMetrics.glitchDisciplineOk) glitchFailTotal += 1;
    if (candMetrics.maxNgramOverlap >= 0.25) verbatimFailTotal += 1;

    let verdict = 'n/a';
    if (useJudge) {
      const swap = item.id.charCodeAt(item.id.length - 1) % 2 === 1;
      const first = swap ? candReply : baseReply;
      const second = swap ? baseReply : candReply;
      const judgePrompt = [
        'You are evaluating two Warframe Cephalon Ordis assistant replies (A and B).',
        'Prefer the reply that sounds authentically like Ordis (protective, dry-witted, restrained glitching, zero generic AI filler) while keeping factual utility intact.',
        `User prompt: ${item.prompt}`,
        `Reply A: ${first}`,
        `Reply B: ${second}`,
        'Answer with ONLY one token: A, B, or TIE.',
      ].join('\n');
      const rawJudge = await callChatCompletion({
        baseUrl,
        apiKey,
        model,
        systemPrompt: 'Strict A/B style judge. Output only A, B, or TIE.',
        userPrompt: judgePrompt,
      });
      const pick = rawJudge.toUpperCase().trim().slice(0, 3);
      if (pick === 'TIE') {
        ties += 1;
        verdict = 'TIE';
      } else if ((pick.startsWith('A') && swap) || (pick.startsWith('B') && !swap)) {
        candidateWins += 1;
        verdict = 'CANDIDATE';
      } else {
        baselineWins += 1;
        verdict = 'BASELINE';
      }
    }

    console.log(
      `[${item.id}] slop=${candMetrics.aiSlopHits.length} glitchOk=${candMetrics.glitchDisciplineOk} copy=${candMetrics.maxNgramOverlap} judge=${verdict}`,
    );
  }

  console.log('\n=== Live Candidate Hard Metrics ===');
  console.log(`AI-slop replies      : ${slopTotal}/${prepared.length}`);
  console.log(`Glitch violations    : ${glitchFailTotal}/${prepared.length}`);
  console.log(`Verbatim copy warns  : ${verbatimFailTotal}/${prepared.length}`);
  if (useJudge) {
    const decided = candidateWins + baselineWins;
    const winRate = decided > 0 ? ((candidateWins / decided) * 100).toFixed(1) : '0.0';
    console.log(`Judge A/B            : candidate=${candidateWins}, baseline=${baselineWins}, ties=${ties} (winRate=${winRate}%)`);
  }
}

run().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
