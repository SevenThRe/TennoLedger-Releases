/**
 * Shared pure-domain contracts for TennoLedger Agent-Native 2.0:
 * - Zero-wrapper same-source Code Mode Sandbox (`sandbox_exec`)
 * - Self-created & self-verified Tool Forge (`tool_forge`)
 * - Event-driven Standing Watchers (`standing_watchers`)
 * - In-App Semantic UI Tree & Actuator (`semantic_ui`)
 * - Isolated Micro-App Widget Sandbox (`WidgetSandboxSpec`)
 * - Surface-adaptive projection & Model-Elastic execution budgets
 *
 * Pure module (ARCH001: zero React/Tauri/DOM/localStorage dependencies;
 * ARCH004: zero credential-named fields on serializable records).
 */

export const ORDIS_AGENT_NATIVE_SDK_VERSION = '1.0' as const;

export const ORDIS_CUSTOM_TOOL_IPC = {
  listTools: 'ordis_custom_tool_list',
  upsertTool: 'ordis_custom_tool_upsert',
  deleteTool: 'ordis_custom_tool_delete',
  setToolFlags: 'ordis_custom_tool_set_flags',
  listWatchers: 'ordis_standing_watcher_list',
  upsertWatcher: 'ordis_standing_watcher_upsert',
  deleteWatcher: 'ordis_standing_watcher_delete',
  recordWatcherEval: 'ordis_standing_watcher_record_eval',
} as const;

export const ORDIS_AGENT_NATIVE_EVENTS = {
  customToolsUpdated: 'ordis-custom-tools-updated',
  standingWatchersUpdated: 'ordis-standing-watchers-updated',
  standingWatcherFired: 'ordis-standing-watcher-fired',
  semanticUiRpcRequest: 'ordis-semantic-ui-rpc-request',
  semanticUiRpcResponse: 'ordis-semantic-ui-rpc-response',
} as const;

export const SANDBOX_DATASET_NAMES = [
  'catalog',
  'itemDetails',
  'relics',
  'plannerMods',
  'rivenCatalog',
  'vendorCatalog',
  'inventorySets',
  'syndicates',
  'demandCatalog',
  'marketPrices',
  'tradableSlugs',
  'collection',
  'ledger',
  'worldStatus',
  'todos',
] as const;

export type SandboxDatasetName = (typeof SANDBOX_DATASET_NAMES)[number];

export type SandboxLogEntry = {
  level: 'log' | 'warn' | 'error';
  message: string;
};

export type SandboxRpcCallRecord = {
  method: string;
  durationMs: number;
  ok: boolean;
  detail?: string;
};

export type WidgetSandboxSpec = {
  id: string;
  titleZh: string;
  titleEn: string;
  subtitleZh?: string;
  subtitleEn?: string;
  html: string;
  css?: string;
  script?: string;
  initialData?: unknown;
  preferredHeight?: number;
  sourceToolName?: string;
  sourceCode?: string;
  verified?: boolean;
};

export type StagedActionRiskTier =
  | 'ui_ephemeral'
  | 'local_reversible'
  | 'external_side_effect'
  | 'destructive';

export type StagedUiOrAppAction = {
  actionId: string;
  labelZh: string;
  labelEn: string;
  riskTier: StagedActionRiskTier;
  payload: Record<string, unknown>;
  expectedStateRev?: number;
};

export type SandboxAuditTrace = {
  executedCode: string;
  cpuDurationMs: number;
  totalDurationMs: number;
  datasetsRead: SandboxDatasetName[];
  domainHelpersUsed: string[];
  rpcCalls: SandboxRpcCallRecord[];
  logs: SandboxLogEntry[];
  emittedWidgets: WidgetSandboxSpec[];
  stagedActions: StagedUiOrAppAction[];
};

export type SandboxErrorDetail = {
  name: string;
  message: string;
  line?: number;
  column?: number;
  stack?: string;
};

export type SandboxExecutionResult = {
  ok: boolean;
  value?: unknown;
  error?: SandboxErrorDetail;
  trace: SandboxAuditTrace;
};

export type ToolVerificationAssertion = {
  expectType?: 'object' | 'array' | 'number' | 'string' | 'boolean';
  requiredKeys?: readonly string[];
  minLength?: number;
  nonNull?: boolean;
  /** Optional deterministic boolean JS predicate evaluated against `(result, args)`. */
  predicateExpr?: string;
};

export type ToolVerificationCase = {
  name: string;
  args: Record<string, unknown>;
  assertions: ToolVerificationAssertion;
  /** Default true: also runs against an empty/un-synced account snapshot to guarantee null-safety. */
  checkEmptyAccountResilience?: boolean;
};

export type ToolVerificationCaseOutcome = {
  caseName: string;
  environment: 'live_context' | 'empty_account_resilience';
  passed: boolean;
  durationMs: number;
  outputPreview?: string;
  failureReason?: string;
  errorLine?: number;
};

export type ToolVerifyStatus = 'verified' | 'needs_repair' | 'unverified';

export type ToolVerificationReport = {
  passed: boolean;
  verifiedAtMs: number;
  sdkVersion: string;
  staticCheckPassed: boolean;
  staticViolations: string[];
  taintBlocked: boolean;
  caseOutcomes: ToolVerificationCaseOutcome[];
  repairGuidance?: string;
};

export type CustomOrdisToolRecord = {
  id: string;
  accountScope: string;
  toolName: string;
  titleZh: string;
  titleEn: string;
  description: string;
  inputSchemaJson: string;
  sandboxCode: string;
  verificationCasesJson: string;
  sdkVersion: string;
  version: number;
  enabled: boolean;
  pinnedToPalette: boolean;
  createdByModel: string;
  lastVerifyStatus: ToolVerifyStatus;
  lastVerifyReportJson: string;
  lastVerifiedAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
};

export type CustomOrdisToolUpsertInput = {
  id: string;
  toolName: string;
  titleZh: string;
  titleEn: string;
  description: string;
  inputSchemaJson: string;
  sandboxCode: string;
  verificationCasesJson: string;
  sdkVersion: string;
  version: number;
  enabled: boolean;
  pinnedToPalette: boolean;
  createdByModel: string;
  lastVerifyStatus: ToolVerifyStatus;
  lastVerifyReportJson: string;
  lastVerifiedAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
};

export const STANDING_WATCHER_EVENT_KINDS = [
  'world_tick',
  'inventory_sync',
  'market_tick',
  'ledger_sync',
  'arbitration_tick',
] as const;

export type StandingWatcherEventKind = (typeof STANDING_WATCHER_EVENT_KINDS)[number];

export type StandingWatcherEvaluationValue = {
  matched: boolean;
  titleZh?: string;
  titleEn?: string;
  summaryZh?: string;
  summaryEn?: string;
  suggestedFollowUpPrompt?: string;
  notifyDesktop?: boolean;
  data?: unknown;
};

export type OrdisStandingWatcherRecord = {
  id: string;
  accountScope: string;
  watcherName: string;
  titleZh: string;
  titleEn: string;
  description: string;
  triggerEventsJson: string;
  conditionCode: string;
  verificationCasesJson: string;
  cooldownMs: number;
  enabled: boolean;
  sdkVersion: string;
  createdByModel: string;
  lastVerifyStatus: ToolVerifyStatus;
  lastEvaluatedAtMs: number;
  lastTriggeredAtMs: number;
  lastTriggerSummary: string;
  createdAtMs: number;
  updatedAtMs: number;
};

export type OrdisStandingWatcherUpsertInput = {
  id: string;
  watcherName: string;
  titleZh: string;
  titleEn: string;
  description: string;
  triggerEventsJson: string;
  conditionCode: string;
  verificationCasesJson: string;
  cooldownMs: number;
  enabled: boolean;
  sdkVersion: string;
  createdByModel: string;
  lastVerifyStatus: ToolVerifyStatus;
  lastEvaluatedAtMs: number;
  lastTriggeredAtMs: number;
  lastTriggerSummary: string;
  createdAtMs: number;
  updatedAtMs: number;
};

export type SemanticUiControlRole =
  | 'button'
  | 'tab'
  | 'input'
  | 'select'
  | 'checkbox'
  | 'slider'
  | 'link'
  | 'card_action';

export type SemanticUiNode = {
  uid: string;
  role: SemanticUiControlRole;
  label: string;
  value?: string | boolean | number;
  selected?: boolean;
  disabled?: boolean;
  section?: string;
};

export type SemanticUiTablePreview = {
  caption?: string;
  headers: string[];
  sampleRows: string[][];
};

export type SemanticUiSnapshot = {
  stateRev: number;
  accountScope: string;
  activePage: string;
  activeSubView?: string;
  openModals: string[];
  headings: string[];
  controls: SemanticUiNode[];
  tablesPreview: SemanticUiTablePreview[];
  capturedAtMs: number;
};

export type SemanticUiBlockedReason =
  | 'security_denylist'
  | 'state_rev_conflict'
  | 'missing_expected_state_rev'
  | 'main_window_ui_unavailable'
  | 'account_scope_mismatch'
  | 'game_fullscreen_focus_guard'
  | 'element_not_found'
  | 'disabled'
  | 'invalid_action';

export type SemanticUiActRequest = {
  action: 'click' | 'fill' | 'select' | 'toggle' | 'navigate';
  targetUid?: string;
  labelMatch?: string;
  value?: string | boolean | number;
  route?: { page: string; view?: string };
  expectedStateRev?: number;
  expectedAccountScope?: string;
};

export type SemanticUiUndoPatch = {
  targetUid: string;
  previousValue: string | boolean | number;
  createdAtMs: number;
  stateRevAfter: number;
};

export type SemanticUiActResult = {
  ok: boolean;
  blockedReason?: SemanticUiBlockedReason;
  summaryZh: string;
  summaryEn: string;
  nextSnapshot?: SemanticUiSnapshot;
  undoPatch?: SemanticUiUndoPatch;
};

export type ActivePresentationSurface =
  | 'desktop_drawer'
  | 'floating_companion'
  | 'ingame_voice_hud';

export type SurfaceAdaptiveProjection = {
  surface: ActivePresentationSurface;
  spokenDigest: string;
  hudBannerText?: string;
  deferHeavyModalsUntilOutOfCombat: boolean;
  allowInteractiveWidget: boolean;
};
