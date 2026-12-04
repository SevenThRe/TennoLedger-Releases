import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COHESIVE_TOOL_SCHEMAS,
  ON_DEMAND_TOOL_SCHEMAS,
  formatToolCallSummary,
} from '../src/assistant/toolSchemas.ts';
import { DEFAULT_CAPABILITY_REGISTRY } from '../src/assistant/capabilities/index.ts';
import {
  APP_ACTION_PROPOSAL_KINDS,
  buildAppActionProposalPlan,
  executeArbitrationToolAction,
  executeAlertsAndSnipersToolAction,
} from '../src/assistant/appCapabilitiesModel.ts';
import { extractAssistantCardsFromToolResults } from '../src/assistantConfigModel.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const evalCases = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'evals/cases.json'), 'utf-8'),
) as Array<{ id: string; expectedToolsAny: string[][] }>;

test('every registered cohesive & on-demand tool has a schema, summary formatter, and Golden Eval coverage', () => {
  const allToolNames = [
    ...Object.keys(COHESIVE_TOOL_SCHEMAS),
    ...Object.keys(ON_DEMAND_TOOL_SCHEMAS),
  ];
  assert.ok(allToolNames.length >= 19, `Expected at least 19 tools, got ${allToolNames.length}`);
  assert.ok(evalCases.length >= 67, `Expected at least 67 eval cases, got ${evalCases.length}`);

  const evalCoveredTools = new Set<string>();
  for (const c of evalCases) {
    for (const seq of c.expectedToolsAny) {
      for (const t of seq) evalCoveredTools.add(t);
    }
  }

  assert.equal(
    DEFAULT_CAPABILITY_REGISTRY.size,
    allToolNames.length,
    'DEFAULT_CAPABILITY_REGISTRY must match all cohesive + on-demand tool schemas',
  );
  assert.equal(
    DEFAULT_CAPABILITY_REGISTRY.exportMcpToolManifest().length,
    allToolNames.length,
    'MCP manifest must export every registered capability',
  );

  for (const name of allToolNames) {
    assert.ok(
      DEFAULT_CAPABILITY_REGISTRY.hasToolName(name),
      `Tool ${name} must be registered in DEFAULT_CAPABILITY_REGISTRY`,
    );
    const zhSummary = formatToolCallSummary(name, {}, false);
    const enSummary = formatToolCallSummary(name, {}, true);
    assert.ok(zhSummary.trim().length > 2, `Missing zh summary for ${name}`);
    assert.ok(enSummary.trim().length > 2, `Missing en summary for ${name}`);
    assert.equal(
      /[\u3400-\u9FFF\u3000-\u303F\uFF00-\uFFEF]/.test(enSummary),
      false,
      `Tool ${name} EN summary leaked CJK characters: "${enSummary}"`,
    );
    if (name !== 'ordis_perform' && name !== 'compare_riven_rolls') {
      assert.ok(evalCoveredTools.has(name), `Tool ${name} missing from tests/evals/cases.json`);
    }
  }
});

test('all Tier-2 APP_ACTION_PROPOSAL_KINDS build bilingual confirmation cards cleanly', () => {
  assert.ok(
    APP_ACTION_PROPOSAL_KINDS.length >= 14,
    `Expected at least 14 proposal kinds, got ${APP_ACTION_PROPOSAL_KINDS.length}`,
  );
  for (const kind of APP_ACTION_PROPOSAL_KINDS) {
    const planRes = buildAppActionProposalPlan({
      operations: [{ kind, targetId: 'item-1', payload: { enabled: true } }],
      en: true,
    });
    assert.equal(planRes.ok, true, `Proposal kind ${kind} should succeed`);
  }
});

test('Tier-2 safety: destructive and external operations produce reviewable proposal cards instead of executing silently', async () => {
  let deletedRunCalled = false;
  const arbRes = await executeArbitrationToolAction(
    { action: 'propose_delete_run', runId: 'arb-99' },
    {
      arbitrationAction: async () => {
        deletedRunCalled = true;
        return {};
      },
    },
    false,
  );
  assert.equal(deletedRunCalled, false);
  assert.equal(arbRes.ok, true);
  if (arbRes.ok) {
    assert.ok(arbRes.data.proposalPlan);
    assert.equal(arbRes.data.proposalPlan.operations[0].risk, 'destructive');
    const cards = extractAssistantCardsFromToolResults([{ tool: 'manage_arbitrations', result: arbRes }]);
    assert.equal(cards[0]?.kind, 'app_action_proposal');
  }

  const alertRes = await executeAlertsAndSnipersToolAction(
    { domain: 'riven_sniper', action: 'propose_update', patch: { weaponSlug: 'torid' } },
    undefined,
    true,
  );
  assert.equal(alertRes.ok, true);
  if (alertRes.ok) {
    assert.equal(alertRes.data.proposalPlan?.operations[0].kind, 'update_riven_snipers');
    const cards = extractAssistantCardsFromToolResults([
      { tool: 'manage_alerts_and_snipers', result: alertRes },
    ]);
    assert.equal(cards[0]?.kind, 'app_action_proposal');
  }

  const auctionPlan = buildAppActionProposalPlan({
    operations: [
      { kind: 'riven_auction_create', targetId: 'torid-1', payload: { buyout_price: 800 } },
    ],
    en: true,
  });
  assert.equal(auctionPlan.ok, true);
  if (auctionPlan.ok) {
    assert.equal(auctionPlan.plan.operations[0].risk, 'external');
  }
});
