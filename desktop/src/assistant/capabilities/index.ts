/**
 * Canonical assembly of TennoLedger's declarative Ordis CapabilityRegistry.
 * Adding a new capability requires adding ONE descriptor here (or registering it on a registry instance).
 * Pure module (zero React/Tauri/DOM/localStorage dependencies).
 */
import {
  createCapabilityRegistry,
  type CapabilityRegistry,
  type OrdisCapabilityDescriptor,
} from '../capabilityRegistryModel.ts';
import {
  AGENT_NATIVE_CAPABILITY_DESCRIPTORS,
  delegateSubtaskSchema,
  sandboxExecSchema,
  semanticUiSchema,
  toolForgeSchema,
} from './agentNativeCapabilitiesModel.ts';
import {
  APP_AND_COMPANION_CAPABILITY_DESCRIPTORS,
  appControlSchema,
  inspectGameScreenSchema,
  manageAlertsAndSnipersSchema,
  manageArbitrationsSchema,
  manageGoalsSchema,
  manageMemorySchema,
  manageTodosSchema,
  ordisPerformSchema,
  ordisPerformStepSchema,
  proposeAppActionsSchema,
  searchPastSessionsSchema,
} from './appAndCompanionCapabilitiesModel.ts';
import {
  CORE_CAPABILITY_DESCRIPTORS,
  dispatchCanonicalToolWithSchema,
  mapCanonicalArgs,
  planFarmingAndMasterySchema,
  planRelicsAndEconomySchema,
  queryAccountSchema,
  queryWorldSchema,
  resolveWikiSchema,
  searchCatalogSchema,
  webSearchSchema,
  type CanonicalToolName,
} from './coreCapabilitiesModel.ts';
import {
  MARKET_AND_BUILD_CAPABILITY_DESCRIPTORS,
  compareRivenRollsSchema,
  manageLoadoutsSchema,
  marketReadSchema,
  prepareMissingPurchasesSchema,
  proposeBuildLoadoutSchema,
  proposeMarketOrdersSchema,
} from './marketAndBuildCapabilitiesModel.ts';

export const BUILTIN_CAPABILITY_DESCRIPTORS: readonly OrdisCapabilityDescriptor<any, any>[] = [
  ...CORE_CAPABILITY_DESCRIPTORS,
  ...MARKET_AND_BUILD_CAPABILITY_DESCRIPTORS,
  ...APP_AND_COMPANION_CAPABILITY_DESCRIPTORS,
  ...AGENT_NATIVE_CAPABILITY_DESCRIPTORS,
];

export function createDefaultCapabilityRegistry(): CapabilityRegistry {
  return createCapabilityRegistry(BUILTIN_CAPABILITY_DESCRIPTORS);
}

export const DEFAULT_CAPABILITY_REGISTRY: CapabilityRegistry = createDefaultCapabilityRegistry();

export {
  appControlSchema,
  compareRivenRollsSchema,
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
  searchCatalogSchema,
  searchPastSessionsSchema,
  sandboxExecSchema,
  toolForgeSchema,
  semanticUiSchema,
  delegateSubtaskSchema,
  webSearchSchema,
  type CanonicalToolName,
};
