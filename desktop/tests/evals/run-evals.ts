/**
 * Golden Eval runner for Ordis AI Copilot.
 * Usage:
 *   - Mock mode (CI / offline sanity check of all 25 cases & tool schemas):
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
import { runAssistantTurnStream, type AssistantStepTrace } from '../../src/assistantClient.ts';
import {
  COHESIVE_TOOL_SCHEMAS,
  dispatchCohesiveTool,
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

async function runMockSuite(): Promise<EvalCaseScore[]> {
  const ctx = createDeterministicEvalContext();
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

      const schema = COHESIVE_TOOL_SCHEMAS[toolName];
      const parsed = schema.safeParse(sampleArgs);
      const t0 = Date.now();
      const dispatched = await dispatchCohesiveTool(ctx, toolName, sampleArgs);
      steps.push({
        stepIndex: i + 1,
        toolName,
        summary: toolName,
        argsPreview: JSON.stringify(sampleArgs),
        originalBytes: JSON.stringify(dispatched.result).length,
        compactedBytes: JSON.stringify(dispatched.result).length,
        truncatedForModel: false,
        durationMs: Math.max(1, Date.now() - t0),
        ok: parsed.success,
        ...(!parsed.success ? { error: `Invalid parameter: ${parsed.error.message}` } : {}),
      });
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
        messages: [{ role: 'user', content: c.prompt }],
        ctx,
      });
      const totalTokens = (res.telemetry.inputTokens ?? 0) + (res.telemetry.outputTokens ?? 0);
      scores.push(scoreEvalCase(c, res.telemetry.steps, res.telemetry.totalDurationMs, totalTokens));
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
