/**
 * Golden Eval runner for Ordis AI Copilot.
 * Usage:
 *   - Mock mode (CI / offline sanity check of all 35 cases & tool schemas):
 *       node --experimental-strip-types tests/evals/run-evals.ts --mock
 *   - Live model mode (benchmark any configured provider/model):
 *       EVAL_PRESET=deepseek EVAL_MODEL=deepseek-chat EVAL_API_KEY=sk-... \
 *       node --experimental-strip-types tests/evals/run-evals.ts --live
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyPresetToConfig,
  defaultAssistantConfig,
  type AssistantPresetId,
} from '../../src/assistantConfigModel.ts';
import {
  runAssistantTurnStream,
  type AssistantChatMessage,
  type AssistantStepTrace,
} from '../../src/assistantClient.ts';
import {
  resolveBuildLoadout,
  resolveProposalToDraft,
  type RawBuildProposalInput,
} from '../../src/assistant/loadoutModel.ts';
import {
  CANONICAL_COHESIVE_TOOL_NAMES,
  COHESIVE_TOOL_SCHEMAS,
  dispatchCohesiveTool,
  type CanonicalCohesiveToolName,
  type CohesiveToolName,
} from '../../src/assistant/toolSchemas.ts';
import {
  createDeterministicEvalContext,
  scoreEvalCase,
  type EvalCase,
  type EvalCaseScore,
} from './scorer.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const casesPath = path.join(__dirname, 'cases.json');
const cases = JSON.parse(fs.readFileSync(casesPath, 'utf-8')) as EvalCase[];

const isLive = process.argv.includes('--live');

const CANONICAL_TOOL_SET = new Set<string>(CANONICAL_COHESIVE_TOOL_NAMES);

function isCanonicalCohesiveTool(name: CohesiveToolName): name is CanonicalCohesiveToolName {
  return CANONICAL_TOOL_SET.has(name);
}

function buildLoadoutSampleArgs(evalCase: EvalCase): Record<string, unknown> {
  if (evalCase.id === 'loadout-warframe-28') {
    return {
      equipmentQuery: 'Saryn Prime',
      title: '剧毒之触 Prime 钢铁配卡',
      auraOrStance: { name: '短暂喘息', rank: 5, slotPolarity: 'zenurik' },
      mods: [
        { name: '延伸', rank: 5 },
        { name: '盲怒', rank: 10, slotPolarity: 'madurai' },
      ],
    };
  }
  if (evalCase.id === 'loadout-companion-30') {
    return {
      equipmentQuery: 'Nautilus Prime',
      title: '鹦鹉螺 Prime 10 槽守护配卡',
      mods: [
        { name: '歧管羁绊', rank: 5 },
        { name: '封锁', rank: 5 },
        { name: '吸取', rank: 5 },
      ],
    };
  }
  const en = evalCase.lang === 'en';
  return {
    equipmentQuery: en ? 'Torid' : '托里德',
    title: en ? 'Torid Incarnon Build' : '托里德灵化配卡',
    mods: [
      { name: en ? 'Galvanized Chamber' : '镀层膛室', rank: 10, slotPolarity: 'madurai' },
      { name: en ? 'Vital Sense' : '弱点感应', rank: 5 },
    ],
    arcanes: [{ name: en ? 'Primary Merciless' : '主要·死首', rank: 5 }],
  };
}

function verifyMockLoadoutResolution(
  evalCase: EvalCase,
  matchedEquipment: unknown,
  resolved: ReturnType<typeof resolveBuildLoadout>,
): string | null {
  if (!matchedEquipment) return 'Equipment did not match deterministic catalog';
  if (!resolved.inventoryKnown) return 'Expected deterministic inventoryKnown=true';
  if (resolved.summary.unresolvedCount > 0) {
    return `Unexpected unresolved slots: ${resolved.summary.unresolvedCount}`;
  }
  if (resolved.summary.totalEquipped <= 0) return 'Expected at least 1 equipped slot';
  if (resolved.capacityTotal < 60) return `Unexpected capacityTotal=${resolved.capacityTotal}`;

  if (evalCase.id === 'loadout-warframe-28') {
    if (resolved.templateId !== 'warframe') return `Expected warframe template, got ${resolved.templateId}`;
    if (resolved.capacityBonus <= 0) return 'Expected Aura capacityBonus > 0';
    if (resolved.summary.ownedReadyCount < 1) return 'Expected owned_ready mod in Warframe loadout';
    if (resolved.summary.underleveledCount < 1 || resolved.summary.totalEndoNeeded <= 0) {
      return 'Expected owned_underleveled mod with Endo delta in Warframe loadout';
    }
    if (resolved.summary.missingTradableCount < 1) return 'Expected missing_tradable mod in Warframe loadout';
    return null;
  }

  if (evalCase.id === 'loadout-companion-30') {
    if (resolved.templateId !== 'companion') return `Expected companion template, got ${resolved.templateId}`;
    if (resolved.slots.length !== 10) return `Expected 10 sentinel slots, got ${resolved.slots.length}`;
    if (resolved.summary.ownedReadyCount < 1) return 'Expected owned_ready mod in Companion loadout';
    if (resolved.summary.missingTradableCount < 1) return 'Expected missing_tradable mod in Companion loadout';
    if (resolved.summary.missingUntradableCount < 1) return 'Expected missing_untradable mod in Companion loadout';
    return null;
  }

  if (resolved.templateId !== 'gun') return `Expected gun template, got ${resolved.templateId}`;
  if (resolved.summary.ownedReadyCount < 1) return 'Expected owned_ready mod in Weapon loadout';
  if (resolved.summary.missingTradableCount < 2) return 'Expected missing_tradable mod + arcane in Weapon loadout';
  if (resolved.summary.estimatedMissingPlatinum <= 0) return 'Expected positive estimatedMissingPlatinum';
  return null;
}

async function runMockSuite(): Promise<EvalCaseScore[]> {
  const ctx = createDeterministicEvalContext();
  const tradableSlugSet = new Set(Object.values(ctx.tradableSlugs ?? {}).map(s => s.toLowerCase()));
  const scores: EvalCaseScore[] = [];

  for (const c of cases) {
    const started = Date.now();
    const firstSeq = c.expectedToolsAny[0] ?? [];
    const steps: AssistantStepTrace[] = [];

    for (let i = 0; i < firstSeq.length; i++) {
      const toolName = firstSeq[i] as CohesiveToolName;
      const sampleArgs: Record<string, unknown> = { ...(c.expectedArgsMatch ?? {}) };
      if (toolName === 'search_catalog' && !sampleArgs.queries) sampleArgs.queries = ['Rubico Prime'];
      if (toolName === 'query_account' && !sampleArgs.section) sampleArgs.section = 'balances';
      if (toolName === 'query_world' && !sampleArgs.section) sampleArgs.section = 'daily_brief';
      if (toolName === 'plan_farming_and_mastery' && !sampleArgs.goalType) sampleArgs.goalType = 'farming_route';
      if (toolName === 'plan_relics_and_economy' && !sampleArgs.analysisType) sampleArgs.analysisType = 'aya_exchange';
      if (toolName === 'market_read' && !sampleArgs.kind) sampleArgs.kind = 'book';
      if (toolName === 'market_read' && sampleArgs.kind === 'book' && !sampleArgs.query) sampleArgs.query = 'Rubico Prime';
      if (toolName === 'propose_market_orders') {
        sampleArgs.operations = [{ kind: 'update', orderId: 'ord-1', platinum: 80 }];
      }
      if (toolName === 'manage_todos') {
        if (!sampleArgs.action) sampleArgs.action = 'list';
        if (sampleArgs.action === 'add' && !sampleArgs.title) sampleArgs.title = '今日三傻 10 连';
      }
      if (toolName === 'app_control') {
        if (!sampleArgs.kind) sampleArgs.kind = 'navigate';
        if (sampleArgs.kind === 'favorite' && !sampleArgs.queries) sampleArgs.queries = ['Rubico Prime'];
        if (sampleArgs.kind === 'navigate' && !sampleArgs.page) sampleArgs.page = 'market';
      }
      if (toolName === 'resolve_wiki' && !sampleArgs.query) sampleArgs.query = 'Rubico Prime';
      if (toolName === 'web_search') {
        if (!sampleArgs.query) sampleArgs.query = c.prompt.slice(0, 120);
        if (!sampleArgs.siteFocus) sampleArgs.siteFocus = 'builds';
        if (!sampleArgs.maxResults) sampleArgs.maxResults = 5;
        if (!sampleArgs.lang) sampleArgs.lang = c.lang;
      }
      if (toolName === 'propose_build_loadout') {
        Object.assign(sampleArgs, buildLoadoutSampleArgs(c));
      }
      if (toolName === 'prepare_missing_purchases') {
        sampleArgs.title = c.lang === 'en' ? 'Missing Loadout Purchases' : '托里德缺卡采购清单';
        sampleArgs.items = [
          { name: '镀层膛室', slug: 'galvanized_chamber', rankMode: 'r0' },
          { name: '主要·死首', slug: 'primary_merciless', rankMode: 'r0' },
        ];
      }
      if (toolName === 'manage_loadouts') {
        if (!sampleArgs.action) sampleArgs.action = 'list';
        if (sampleArgs.action === 'compare' && !sampleArgs.loadoutIds) {
          sampleArgs.loadoutIds = ['loadout-torid-1', 'loadout-saryn-2'];
        }
      }

      const t0 = Date.now();
      if (isCanonicalCohesiveTool(toolName)) {
        const schema = COHESIVE_TOOL_SCHEMAS[toolName];
        const parsed = schema.safeParse(sampleArgs);
        const dispatched = await dispatchCohesiveTool(ctx, toolName, sampleArgs);
        const payloadBytes = JSON.stringify(dispatched.result).length;
        steps.push({
          stepIndex: i + 1,
          toolName,
          summary: toolName,
          argsPreview: JSON.stringify(sampleArgs).slice(0, 500),
          args: { ...sampleArgs },
          originalBytes: payloadBytes,
          compactedBytes: payloadBytes,
          truncatedForModel: false,
          durationMs: Math.max(1, Date.now() - t0),
          ok: parsed.success,
          ...(!parsed.success ? { error: `Invalid parameter: ${parsed.error.message}` } : {}),
        });
      } else if (toolName === 'propose_build_loadout') {
        const parsed = COHESIVE_TOOL_SCHEMAS.propose_build_loadout.safeParse(sampleArgs);
        let ok = parsed.success;
        let error: string | undefined = parsed.success
          ? undefined
          : `Invalid parameter: ${parsed.error.message}`;
        let payload: unknown = { ok: false };

        if (parsed.success) {
          const proposed = resolveProposalToDraft(ctx.catalog, parsed.data as RawBuildProposalInput);
          const resolved = resolveBuildLoadout({
            draft: proposed.draft,
            catalog: ctx.catalog,
            inventory: ctx.inventory,
            plannerMods: ctx.plannerMods,
            tradableSlugs: ctx.tradableSlugs,
            marketPrices: ctx.marketPrices,
            itemDetails: ctx.itemDetails,
            en: c.lang === 'en',
          });
          const failure = verifyMockLoadoutResolution(c, proposed.matchedEquipment, resolved);
          if (failure) {
            ok = false;
            error = `Eval assertion failed: ${failure}`;
          }
          payload = {
            ok,
            templateId: resolved.templateId,
            capacity: `${resolved.capacityUsed}/${resolved.capacityTotal}`,
            summary: resolved.summary,
          };
        }

        const payloadBytes = JSON.stringify(payload).length;
        steps.push({
          stepIndex: i + 1,
          toolName,
          summary: toolName,
          argsPreview: JSON.stringify(sampleArgs).slice(0, 500),
          args: { ...sampleArgs },
          originalBytes: payloadBytes,
          compactedBytes: payloadBytes,
          truncatedForModel: false,
          durationMs: Math.max(1, Date.now() - t0),
          ok,
          ...(error ? { error } : {}),
        });
      } else if (toolName === 'prepare_missing_purchases') {
        const parsed = COHESIVE_TOOL_SCHEMAS.prepare_missing_purchases.safeParse(sampleArgs);
        let ok = parsed.success;
        let error: string | undefined = parsed.success
          ? undefined
          : `Invalid parameter: ${parsed.error.message}`;
        let payload: unknown = { ok: false };

        if (parsed.success) {
          const unresolvedSlugs = parsed.data.items
            .map(it => it.slug?.trim().toLowerCase() ?? '')
            .filter(slug => !slug || !tradableSlugSet.has(slug));
          if (unresolvedSlugs.length > 0) {
            ok = false;
            error = `Eval assertion failed: Missing tradableSlugs for [${unresolvedSlugs.join(', ')}]`;
          }
          payload = { ok, validatedOffline: true, itemCount: parsed.data.items.length };
        }

        const payloadBytes = JSON.stringify(payload).length;
        steps.push({
          stepIndex: i + 1,
          toolName,
          summary: toolName,
          argsPreview: JSON.stringify(sampleArgs).slice(0, 500),
          args: { ...sampleArgs },
          originalBytes: payloadBytes,
          compactedBytes: payloadBytes,
          truncatedForModel: false,
          durationMs: Math.max(1, Date.now() - t0),
          ok,
          ...(error ? { error } : {}),
        });
      } else if (toolName === 'manage_loadouts') {
        const parsed = COHESIVE_TOOL_SCHEMAS.manage_loadouts.safeParse(sampleArgs);
        const payload = parsed.success
          ? {
              ok: true,
              validatedOffline: true,
              action: parsed.data.action,
              ...(parsed.data.query ? { query: parsed.data.query } : {}),
              ...(parsed.data.loadoutIds ? { loadoutIds: parsed.data.loadoutIds } : {}),
            }
          : { ok: false };
        const payloadBytes = JSON.stringify(payload).length;
        steps.push({
          stepIndex: i + 1,
          toolName,
          summary: toolName,
          argsPreview: JSON.stringify(sampleArgs).slice(0, 500),
          args: { ...sampleArgs },
          originalBytes: payloadBytes,
          compactedBytes: payloadBytes,
          truncatedForModel: false,
          durationMs: Math.max(1, Date.now() - t0),
          ok: parsed.success,
          ...(!parsed.success ? { error: `Invalid parameter: ${parsed.error.message}` } : {}),
        });
      } else if (toolName === 'web_search') {
        const parsed = COHESIVE_TOOL_SCHEMAS.web_search.safeParse(sampleArgs);
        const payload = parsed.success
          ? {
              ok: true,
              validatedOffline: true,
              query: parsed.data.query,
              siteFocus: parsed.data.siteFocus ?? 'builds',
            }
          : { ok: false };
        const payloadBytes = JSON.stringify(payload).length;
        steps.push({
          stepIndex: i + 1,
          toolName,
          summary: toolName,
          argsPreview: JSON.stringify(sampleArgs).slice(0, 500),
          args: { ...sampleArgs },
          originalBytes: payloadBytes,
          compactedBytes: payloadBytes,
          truncatedForModel: false,
          durationMs: Math.max(1, Date.now() - t0),
          ok: parsed.success,
          ...(!parsed.success ? { error: `Invalid parameter: ${parsed.error.message}` } : {}),
        });
      } else {
        steps.push({
          stepIndex: i + 1,
          toolName,
          summary: toolName,
          argsPreview: JSON.stringify(sampleArgs).slice(0, 500),
          args: { ...sampleArgs },
          originalBytes: 0,
          compactedBytes: 0,
          truncatedForModel: false,
          durationMs: Math.max(1, Date.now() - t0),
          ok: false,
          error: `Eval assertion failed: Unknown mock eval tool "${String(toolName)}"`,
        });
      }
    }

    scores.push(scoreEvalCase(c, steps, Math.max(1, Date.now() - started), 0));
  }
  return scores;
}

async function runLiveSuite(): Promise<EvalCaseScore[]> {
  const preset = (process.env.EVAL_PRESET || 'deepseek') as AssistantPresetId;
  const baseCfg = applyPresetToConfig(defaultAssistantConfig(), preset);
  const config = {
    ...baseCfg,
    ...(process.env.EVAL_BASE_URL ? { baseUrl: process.env.EVAL_BASE_URL } : {}),
    ...(process.env.EVAL_MODEL ? { model: process.env.EVAL_MODEL } : {}),
  };
  const apiKey = process.env.EVAL_API_KEY || '';
  const ctx = createDeterministicEvalContext();
  const scores: EvalCaseScore[] = [];

  for (const c of cases) {
    const started = Date.now();
    try {
      const messages: AssistantChatMessage[] = c.priorMemoryPrompt
        ? [
            {
              role: 'user',
              content: c.lang === 'en' ? 'Show my previous loadout context.' : '查看刚才的配卡上下文。',
            },
            {
              role: 'assistant',
              content: `${c.lang === 'en' ? 'Previous context recorded.' : '已记录上一轮配卡与物品上下文。'}\n\n${c.priorMemoryPrompt}`,
            },
            { role: 'user', content: c.prompt },
          ]
        : [{ role: 'user', content: c.prompt }];

      const res = await runAssistantTurnStream({
        config,
        hasSavedKey: false,
        inlineApiKey: apiKey,
        lang: c.lang,
        persona: 'ordis',
        ambient: c.ambient
          ? {
              page: c.ambient.page as never,
              subView: c.ambient.subView,
              inventorySync: { synced: true, complete: true },
            }
          : undefined,
        messages,
        ctx,
      });
      const totalTokens = (res.telemetry.inputTokens ?? 0) + (res.telemetry.outputTokens ?? 0);
      scores.push(
        scoreEvalCase(c, res.telemetry.steps, res.telemetry.totalDurationMs, totalTokens, res.text),
      );
    } catch (err) {
      scores.push({
        id: c.id,
        category: c.category,
        routingPass: false,
        schemaFirstTryPass: false,
        stepBudgetPass: false,
        overallPass: false,
        calledTools: [],
        stepCount: 0,
        durationMs: Math.max(1, Date.now() - started),
        tokens: 0,
        notes: [err instanceof Error ? err.message : String(err)],
      });
    }
  }
  return scores;
}

const results = isLive ? await runLiveSuite() : await runMockSuite();
const passed = results.filter(r => r.overallPass).length;
const total = results.length;

console.log(`\n=== Ordis Golden Eval (${isLive ? 'LIVE' : 'MOCK'}) : ${passed}/${total} passed ===`);
for (const r of results) {
  const icon = r.overallPass ? 'PASS' : 'FAIL';
  console.log(
    `[${icon}] ${r.id} (${r.category}) tools=[${r.calledTools.join(',')}] ${r.durationMs}ms${r.tokens ? ` ${r.tokens}tok` : ''}${r.notes.length ? ` :: ${r.notes.join(' | ')}` : ''}`,
  );
}

if (passed < total) {
  process.exit(1);
}
