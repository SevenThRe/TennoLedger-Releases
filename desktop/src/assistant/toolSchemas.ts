/**
 * Canonical cohesive Zod tool schemas & dispatch helpers for Ordis AI Copilot.
 * Derived directly from the declarative `DEFAULT_CAPABILITY_REGISTRY` single source of truth
 * so tool names, schemas, descriptions, prompt summaries, and live call summaries never drift.
 * Zero React/Tauri/DOM dependencies (ARCH001 pure model).
 */
import type { AssistantExtendedToolResponse } from '../assistantConfigModel.ts';
import type {
  AssistantContext,
  AssistantToolHooks,
  AssistantToolName,
  AssistantToolResponse,
} from '../assistantModel.ts';
import type { CapabilityRegistry } from './capabilityRegistryModel.ts';
import {
  DEFAULT_CAPABILITY_REGISTRY,
  appControlSchema,
  compareRivenRollsSchema,
  delegateSubtaskSchema,
  dispatchCanonicalToolWithSchema,
  inspectGameScreenSchema,
  manageAlertsAndSnipersSchema,
  manageArbitrationsSchema,
  manageGoalsSchema,
  manageLoadoutsSchema,
  manageMemorySchema,
  manageTodosSchema,
  mapCanonicalArgs,
  marketReadSchema,
  ordisPerformSchema,
  ordisPerformStepSchema,
  planFarmingAndMasterySchema,
  planRelicsAndEconomySchema,
  prepareMissingPurchasesSchema,
  proposeAppActionsSchema,
  proposeBuildLoadoutSchema,
  proposeMarketOrdersSchema,
  queryAccountSchema,
  queryWorldSchema,
  resolveWikiSchema,
  sandboxExecSchema,
  searchCatalogSchema,
  searchPastSessionsSchema,
  semanticUiSchema,
  toolForgeSchema,
  webSearchSchema,
} from './capabilities/index.ts';

export const CANONICAL_COHESIVE_TOOL_NAMES = [
  'search_catalog',
  'query_account',
  'query_world',
  'plan_farming_and_mastery',
  'plan_relics_and_economy',
  'market_read',
  'propose_market_orders',
  'manage_todos',
  'app_control',
  'resolve_wiki',
] as const;

export type CanonicalCohesiveToolName = (typeof CANONICAL_COHESIVE_TOOL_NAMES)[number];

export type CohesiveToolSchemaMap = {
  search_catalog: typeof searchCatalogSchema;
  query_account: typeof queryAccountSchema;
  query_world: typeof queryWorldSchema;
  plan_farming_and_mastery: typeof planFarmingAndMasterySchema;
  plan_relics_and_economy: typeof planRelicsAndEconomySchema;
  market_read: typeof marketReadSchema;
  propose_market_orders: typeof proposeMarketOrdersSchema;
  manage_todos: typeof manageTodosSchema;
  app_control: typeof appControlSchema;
  resolve_wiki: typeof resolveWikiSchema;
  web_search: typeof webSearchSchema;
  propose_build_loadout: typeof proposeBuildLoadoutSchema;
  prepare_missing_purchases: typeof prepareMissingPurchasesSchema;
  manage_loadouts: typeof manageLoadoutsSchema;
  manage_arbitrations: typeof manageArbitrationsSchema;
  manage_alerts_and_snipers: typeof manageAlertsAndSnipersSchema;
  propose_app_actions: typeof proposeAppActionsSchema;
  manage_memory: typeof manageMemorySchema;
  manage_goals: typeof manageGoalsSchema;
  search_past_sessions: typeof searchPastSessionsSchema;
  inspect_game_screen: typeof inspectGameScreenSchema;
  compare_riven_rolls: typeof compareRivenRollsSchema;
  sandbox_exec: typeof sandboxExecSchema;
  tool_forge: typeof toolForgeSchema;
  semantic_ui: typeof semanticUiSchema;
  delegate_subtask: typeof delegateSubtaskSchema;
};

export type CohesiveToolName = keyof CohesiveToolSchemaMap;

export type OnDemandToolSchemaMap = {
  ordis_perform: typeof ordisPerformSchema;
};

export type OnDemandToolName = keyof OnDemandToolSchemaMap;

/** Derived directly from `DEFAULT_CAPABILITY_REGISTRY` (always-on capabilities). */
export const COHESIVE_TOOL_NAMES = DEFAULT_CAPABILITY_REGISTRY.list({
  includeOnDemand: false,
}).map(d => d.toolName) as readonly CohesiveToolName[];

/** Derived directly from `DEFAULT_CAPABILITY_REGISTRY` (on-demand capabilities). */
export const ON_DEMAND_TOOL_NAMES = DEFAULT_CAPABILITY_REGISTRY.list({
  includeOnDemand: true,
})
  .filter(d => d.alwaysOn === false)
  .map(d => d.toolName) as readonly OnDemandToolName[];

/** Derived directly from `DEFAULT_CAPABILITY_REGISTRY` (always-on Zod schemas). */
export const COHESIVE_TOOL_SCHEMAS = Object.fromEntries(
  DEFAULT_CAPABILITY_REGISTRY.list({ includeOnDemand: false }).map(d => [d.toolName, d.inputSchema]),
) as CohesiveToolSchemaMap;

/** Derived directly from `DEFAULT_CAPABILITY_REGISTRY` (on-demand Zod schemas). */
export const ON_DEMAND_TOOL_SCHEMAS = Object.fromEntries(
  DEFAULT_CAPABILITY_REGISTRY.list({ includeOnDemand: true })
    .filter(d => d.alwaysOn === false)
    .map(d => [d.toolName, d.inputSchema]),
) as OnDemandToolSchemaMap;

export {
  searchCatalogSchema,
  queryAccountSchema,
  queryWorldSchema,
  planFarmingAndMasterySchema,
  planRelicsAndEconomySchema,
  marketReadSchema,
  proposeMarketOrdersSchema,
  manageTodosSchema,
  appControlSchema,
  resolveWikiSchema,
  webSearchSchema,
  proposeBuildLoadoutSchema,
  prepareMissingPurchasesSchema,
  manageLoadoutsSchema,
  compareRivenRollsSchema,
  ordisPerformStepSchema,
  ordisPerformSchema,
  manageArbitrationsSchema,
  manageAlertsAndSnipersSchema,
  proposeAppActionsSchema,
  manageMemorySchema,
  manageGoalsSchema,
  searchPastSessionsSchema,
  inspectGameScreenSchema,
  sandboxExecSchema,
  toolForgeSchema,
  semanticUiSchema,
  delegateSubtaskSchema,
};

/**
 * Translates a cohesive tool call into the underlying canonical TennoLedger engine call,
 * preserving full compatibility with `extractAssistantCardsFromToolResults` and all deterministic tests.
 */
export function mapCohesiveToolToCanonical(
  toolName: CanonicalCohesiveToolName,
  rawArgs: Record<string, unknown>,
): { canonicalTool: AssistantToolName; canonicalArgs: Record<string, unknown> } {
  return mapCanonicalArgs(toolName, rawArgs);
}

export async function dispatchCohesiveTool(
  ctx: AssistantContext,
  toolName: CanonicalCohesiveToolName,
  args: unknown,
  hooks?: AssistantToolHooks,
): Promise<{
  canonicalTool: AssistantToolName;
  canonicalArgs: Record<string, unknown>;
  result: AssistantToolResponse | AssistantExtendedToolResponse;
}> {
  return dispatchCanonicalToolWithSchema(
    ctx,
    toolName,
    COHESIVE_TOOL_SCHEMAS[toolName],
    args,
    hooks,
  );
}

/**
 * Generates a human-friendly live progress label for a tool call including key arguments,
 * delegating directly to the declarative `CapabilityRegistry` single source of truth.
 */
export function formatToolCallSummary(
  toolName: string,
  args: unknown,
  en: boolean,
  registry: CapabilityRegistry = DEFAULT_CAPABILITY_REGISTRY,
): string {
  return registry.formatToolCallSummary(toolName, args, en);
}
